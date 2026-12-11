import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { EncryptedObligationStore, ProfessionalPayments } from './payments.mjs';
import { HeliusPrivacyProvider } from './helius-provider.mjs';

// Simulates the provider contract. It supplies no evidence about live privacy.
async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'greenroom-private-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const key = randomBytes(32);
  const store = new EncryptedObligationStore(directory, key);
  const provider = {
    calls: [], result: null, funded: '150000000', registered: true, qualified: true,
    async isQualified() { return this.qualified; },
    async hasPrivateWallet() { return this.registered; },
    async balance() { return this.funded; },
    async submit(request) {
      this.calls.push(request);
      if (this.fail) throw new Error('network unavailable');
      this.result = { ...request, status: 'Paid' };
    },
    async lookup() { return this.result; },
  };
  const authenticate = async session => {
    if (!session?.verified) throw new Error('Unauthenticated');
    return session.address;
  };
  const app = new ProfessionalPayments({ store, provider, authenticate, mint: 'test-usdc', feeRecipient: 'greenroom', now: () => 1000 });
  const band = { verified: true, address: 'band' };
  const professional = { verified: true, address: 'professional' };
  const agreement = { id: 'random-private-obligation', band: 'band', professional: 'professional', showReference: 'private-show', gross: '150000000', dueAt: 999 };
  await app.create(band, agreement);
  return { app, store, provider, band, professional, agreement, directory, key };
}

test('CREW-001,002 fixed obligation is independent of show outcome', async t => {
  const f = await fixture(t);
  assert.equal((await f.app.get(f.band, f.agreement.id)).gross, '150000000');
  assert.equal((await f.app.get(f.professional, f.agreement.id)).gross, '150000000');
  assert.equal((await f.store.read(f.agreement.id)).showState, undefined);
});

test('CREW-003 only band and professional can read and disk contents are encrypted', async t => {
  const f = await fixture(t);
  await assert.rejects(f.app.get({ verified: true, address: 'venue' }, f.agreement.id), /Access denied/);
  await assert.rejects(f.app.get({ address: 'band' }, f.agreement.id), /Unauthenticated/);
  const contents = await readFile(join(f.directory, 'obligations.records.sqlite'), 'utf8');
  assert.equal(contents.includes('150000000'), false);
  assert.equal(contents.includes('private-show'), false);
  await assert.rejects(new EncryptedObligationStore(f.directory, randomBytes(32)).read(f.agreement.id));
});

test('CREW-004,005,008 provider contract verifies private gross, net and one recipient fee', async t => {
  const f = await fixture(t);
  const result = await f.app.pay(f.band, f.agreement.id);
  assert.equal(result.status, 'Paid');
  assert.equal(result.gross, '150000000');
  assert.equal(result.fee, '10000');
  assert.equal(result.net, '149990000');
  assert.equal(f.provider.calls[0].privateOnly, true);
  assert.equal(f.provider.calls[0].feeRecipient, 'greenroom');
  assert.equal(f.provider.calls[0].showReference, undefined);
});

test('CREW-006 insufficient funds leaves full obligation unpaid with zero submissions', async t => {
  const f = await fixture(t);
  f.provider.funded = '100000000';
  assert.equal((await f.app.pay(f.band, f.agreement.id)).status, 'Unpaid');
  assert.equal(f.provider.calls.length, 0);
});

test('CREW-007 unknown result reconciles original reference without resubmitting', async t => {
  const f = await fixture(t);
  f.provider.fail = true;
  const pending = await f.app.pay(f.band, f.agreement.id);
  assert.equal(pending.status, 'Pending');
  const original = f.provider.calls[0];
  f.provider.result = { ...original, status: 'Paid' };
  assert.equal((await f.app.pay(f.band, f.agreement.id)).status, 'Paid');
  assert.equal(f.provider.calls.length, 1);
  await assert.rejects(f.app.pay(f.band, f.agreement.id), /Already paid/);
});

test('unknown lookup stays pending even after process object is recreated', async t => {
  const f = await fixture(t);
  f.provider.fail = true;
  await f.app.pay(f.band, f.agreement.id);
  f.app.store = new EncryptedObligationStore(f.directory, f.key);
  assert.equal((await f.app.pay(f.band, f.agreement.id)).status, 'Pending');
  assert.equal(f.provider.calls.length, 1);
});

test('confirmed unpaid attempt can be freshly authorized and receives a new reference', async t => {
  const f = await fixture(t);
  f.provider.fail = true;
  await f.app.pay(f.band, f.agreement.id);
  const first = f.provider.calls[0].reference;
  f.provider.result = { reference: first, status: 'Unpaid', final: true, feeCharged: false };
  assert.equal((await f.app.pay(f.band, f.agreement.id)).status, 'Unpaid');
  f.provider.fail = false;
  assert.equal((await f.app.pay(f.band, f.agreement.id)).status, 'Paid');
  assert.notEqual(f.provider.calls[1].reference, first);
});

test('unregistered private recipient and unqualified provider refuse before submission', async t => {
  const f = await fixture(t);
  f.provider.registered = false;
  await assert.rejects(f.app.pay(f.band, f.agreement.id), /Private receiving wallet/);
  f.app.provider = new HeliusPrivacyProvider();
  await assert.rejects(f.app.pay(f.band, f.agreement.id), /not qualified/);
  assert.equal(f.provider.calls.length, 0);
});

test('professional cannot initiate payment and duplicate agreement cannot replace terms', async t => {
  const f = await fixture(t);
  await assert.rejects(f.app.pay(f.professional, f.agreement.id), /Band signature/);
  await assert.rejects(f.app.create(f.band, { ...f.agreement, gross: '1' }), /Invalid agreement/);
  await assert.rejects(f.app.create(f.band, { ...f.agreement, gross: '99999999' }), /already exists/);
  assert.equal((await f.app.get(f.band, f.agreement.id)).gross, '150000000');
});

test('concurrent submissions cannot create two payments', async t => {
  const f = await fixture(t);
  const results = await Promise.allSettled([f.app.pay(f.band, f.agreement.id), f.app.pay(f.band, f.agreement.id)]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(f.provider.calls.length, 1);
});

test('incorrect receipt leaves pending and blocks a second submission', async t => {
  const f = await fixture(t);
  f.provider.submit = async request => {
    f.provider.calls.push(request);
    f.provider.result = { ...request, net: '150000000', status: 'Paid' };
  };
  await assert.rejects(f.app.pay(f.band, f.agreement.id), /verification failed/);
  assert.equal((await f.app.get(f.band, f.agreement.id)).status, 'Pending');
  await assert.rejects(f.app.pay(f.band, f.agreement.id), /verification failed/);
  assert.equal(f.provider.calls.length, 1);
});

test('mismatched final failure cannot authorize a fresh attempt', async t => {
  const f = await fixture(t);
  f.provider.fail = true;
  await f.app.pay(f.band, f.agreement.id);
  f.provider.result = { status: 'Unpaid', reference: 'some-other-attempt', final: true, feeCharged: false };
  assert.equal((await f.app.pay(f.band, f.agreement.id)).status, 'Pending');
  assert.equal((await f.app.pay(f.band, f.agreement.id)).status, 'Pending');
  assert.equal(f.provider.calls.length, 1);
});

test('crashed lock owner releases its OS lock and Pending survives recovery', async t => {
  const f = await fixture(t);
  const moduleUrl = new URL('./payments.mjs', import.meta.url).href;
  const source =
    'import { EncryptedObligationStore } from ' + JSON.stringify(moduleUrl) + ';' +
    'const store = new EncryptedObligationStore(process.argv[1], Buffer.from(process.argv[2], "hex"));' +
    'await store.withLock(process.argv[3], async () => {' +
    ' const record = await store.read(process.argv[3]);' +
    ' record.status = "Pending"; record.privateReference = "persisted-before-crash";' +
    ' await store.write(record.id, record); process.stdout.write("LOCKED\\n");' +
    ' await new Promise(() => { setInterval(() => {}, 1000); }); });';
  const child = spawn(process.execPath, ['--input-type=module', '-e', source, f.directory, f.key.toString('hex'), f.agreement.id], { stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => child.kill());
  await new Promise((resolve, reject) => {
    child.stdout.on('data', data => { if (data.toString().includes('LOCKED')) resolve(); });
    child.on('error', reject);
    child.on('exit', code => reject(new Error('Child exited before acquiring lock: ' + code)));
  });
  await assert.rejects(f.store.withLock(f.agreement.id, async () => {}), /Obligation busy/);
  const exited = once(child, 'exit');
  child.kill('SIGKILL');
  await exited;
  assert.equal((await f.app.pay(f.band, f.agreement.id)).status, 'Pending');
  assert.equal(f.provider.calls.length, 0);
});

test('gross amount accepts only canonical decimal strings in the u64 range', async t => {
  const f = await fixture(t);
  for (const gross of [150000000, 150000000n, '0150000000', '+150000000', '150.000000', '1e8', ' 150000000', '18446744073709551616']) {
    await assert.rejects(f.app.create(f.band, { ...f.agreement, id: 'invalid-' + String(gross), gross }), /Invalid agreement/);
  }
});

test('attempt reference is stable across restart and changes only for the next sequence', async t => {
  const f = await fixture(t);
  const restarted = new EncryptedObligationStore(f.directory, f.key);
  assert.equal(f.store.reference(f.agreement.id, 1), restarted.reference(f.agreement.id, 1));
  assert.notEqual(f.store.reference(f.agreement.id, 1), f.store.reference(f.agreement.id, 2));
  assert.notEqual(f.store.reference(f.agreement.id, 1), f.store.reference('another-obligation', 1));
});

test('submission sees committed Pending from a fresh store connection', async t => {
  const f = await fixture(t);
  f.provider.submit = async request => {
    const restarted = new EncryptedObligationStore(f.directory, f.key);
    const record = await restarted.read(f.agreement.id);
    assert.equal(record.status, 'Pending');
    assert.equal(record.privateReference, request.reference);
    f.provider.calls.push(request);
    f.provider.result = { ...request, status: 'Paid' };
  };
  assert.equal((await f.app.pay(f.band, f.agreement.id)).status, 'Paid');
  assert.equal(f.provider.calls.length, 1);
});

test('failed Pending persistence prevents provider submission', async t => {
  const f = await fixture(t);
  f.store.write = async () => { throw new Error('Storage unavailable'); };
  await assert.rejects(f.app.pay(f.band, f.agreement.id), /Storage unavailable/);
  assert.equal(f.provider.calls.length, 0);
  assert.equal((await f.store.read(f.agreement.id)).status, 'Unpaid');
});
