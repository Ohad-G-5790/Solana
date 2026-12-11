import { createCipheriv, createDecipheriv, randomBytes, createHash, createHmac } from 'node:crypto';
import { mkdir, chmod, open, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const RECIPIENT_FEE = 10_000n;

/** An encrypted local prototype store. Keep the 32-byte key outside the release. */
export class EncryptedObligationStore {
  constructor(directory, key) {
    if (!Buffer.isBuffer(key) || key.length !== 32) throw new Error('Invalid storage key');
    this.directory = directory;
    this.key = Buffer.from(key);
  }

  path(id) {
    return join(this.directory, this.recordKey(id) + '.json.enc');
  }

  recordKey(id) {
    return createHash('sha256').update(id).digest('hex');
  }

  reference(id, attempt) {
    return createHmac('sha256', this.key).update(JSON.stringify(['greenroom-professional-v1', id, attempt])).digest('hex');
  }

  async database() {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const path = join(this.directory, 'obligations.records.sqlite');
    const database = new DatabaseSync(path);
    try {
      database.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = DELETE; PRAGMA synchronous = EXTRA');
      database.exec('CREATE TABLE IF NOT EXISTS obligations (id TEXT PRIMARY KEY, encrypted TEXT NOT NULL)');
      await chmod(path, 0o600);
      if (process.platform !== 'win32') {
        const directory = await open(this.directory, 'r');
        try { await directory.sync(); } finally { await directory.close(); }
      }
      return database;
    } catch (error) {
      database.close();
      throw error;
    }
  }

  async withLock(id, action) {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    // SQLite's process-owned write lock is released by the OS after a crash.
    // The encrypted record stays separate so Pending persists before submission.
    const database = new DatabaseSync(this.path(id) + '.lock.sqlite');
    let acquired = false;
    try {
      database.exec('PRAGMA busy_timeout = 0');
      try {
        database.exec('BEGIN IMMEDIATE');
        acquired = true;
      } catch (error) {
        if (error.errcode === 5 || error.errcode === 6) throw new Error('Obligation busy');
        throw error;
      }
      return await action();
    } finally {
      if (acquired) database.exec('ROLLBACK');
      database.close();
    }
  }

  async read(id) {
    const database = await this.database();
    let row;
    try { row = database.prepare('SELECT encrypted FROM obligations WHERE id = ?').get(this.recordKey(id)); }
    finally { database.close(); }
    let encoded = row?.encrypted;
    // Read pre-release file records so upgrading the prototype preserves pending attempts.
    if (!encoded) {
      try { encoded = await readFile(this.path(id), 'utf8'); }
      catch (error) { if (error.code === 'ENOENT') return null; throw error; }
    }
    const data = JSON.parse(encoded);
    const decipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(data.iv, 'base64'));
    decipher.setAAD(Buffer.from(id));
    decipher.setAuthTag(Buffer.from(data.tag, 'base64'));
    const plaintext = Buffer.concat([decipher.update(Buffer.from(data.body, 'base64')), decipher.final()]);
    return JSON.parse(plaintext.toString('utf8'));
  }

  async write(id, record) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(Buffer.from(id));
    const body = Buffer.concat([cipher.update(JSON.stringify(record)), cipher.final()]);
    const data = JSON.stringify({ iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), body: body.toString('base64') });
    const database = await this.database();
    try {
      database.exec('BEGIN IMMEDIATE');
      database.prepare('INSERT INTO obligations(id, encrypted) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET encrypted = excluded.encrypted').run(this.recordKey(id), data);
      database.exec('COMMIT');
    } finally { database.close(); }
  }
}

/** Authentication must verify the caller's wallet signature before returning its address. */
export class ProfessionalPayments {
  constructor({ store, provider, authenticate, mint, feeRecipient, now = Date.now }) {
    this.store = store;
    this.provider = provider;
    this.authenticate = authenticate;
    this.mint = mint;
    this.feeRecipient = feeRecipient;
    this.now = now;
  }

  async create(session, agreement) {
    const actor = await this.authenticate(session);
    if (actor !== agreement.band) throw new Error('Band signature required');
    if (!agreement.id || !agreement.professional || !agreement.showReference || !agreement.band ||
        agreement.band === agreement.professional || !Number.isSafeInteger(agreement.dueAt) ||
        typeof agreement.gross !== 'string' || !/^[1-9][0-9]*$/.test(agreement.gross) || BigInt(agreement.gross) <= RECIPIENT_FEE || BigInt(agreement.gross) > 18_446_744_073_709_551_615n) {
      throw new Error('Invalid agreement');
    }
    return this.store.withLock(agreement.id, async () => {
      if (await this.store.read(agreement.id)) throw new Error('Agreement already exists');
      const record = {
        id: agreement.id, band: agreement.band, professional: agreement.professional,
        showReference: agreement.showReference, gross: agreement.gross, dueAt: agreement.dueAt,
        mint: this.mint, status: 'Unpaid', attempt: 0, privateReference: null,
      };
      await this.store.write(record.id, record);
      return this.view(record);
    });
  }

  view(record) {
    return { ...record, fee: RECIPIENT_FEE.toString(), net: (BigInt(record.gross) - RECIPIENT_FEE).toString() };
  }

  async get(session, id) {
    const actor = await this.authenticate(session);
    const record = await this.store.read(id);
    if (!record || (actor !== record.band && actor !== record.professional)) throw new Error('Access denied');
    return this.view(record);
  }

  async pay(session, id) {
    const actor = await this.authenticate(session);
    return this.store.withLock(id, async () => {
      const record = await this.store.read(id);
      if (!record || actor !== record.band) throw new Error('Band signature required');
      if (record.status === 'Paid') throw new Error('Already paid');
      if (record.dueAt > this.now()) throw new Error('Payment not due');
      // A pending reference must be reconciled before any fresh authorization.
      if (record.status === 'Pending') return this.reconcile(record);
      if (!(await this.provider.isQualified())) throw new Error('Confidential provider not qualified');
      if (!(await this.provider.hasPrivateWallet(record.professional))) throw new Error('Private receiving wallet required');
      if (BigInt(await this.provider.balance(record.band, record.mint)) < BigInt(record.gross)) return this.view(record);
      record.attempt += 1;
      record.privateReference = this.store.reference(record.id, record.attempt);
      record.status = 'Pending';
      // Persist before calling external code. A crash or uncertain submission blocks a new payment.
      await this.store.write(id, record);
      try {
        await this.provider.submit({
          session, reference: record.privateReference, band: record.band, recipient: record.professional,
          mint: record.mint, gross: record.gross, fee: RECIPIENT_FEE.toString(),
          net: (BigInt(record.gross) - RECIPIENT_FEE).toString(), feeRecipient: this.feeRecipient,
          privateOnly: true,
        });
      } catch {
        // Never infer failure from a timeout. Query the original reference below.
      }
      return this.reconcile(record);
    });
  }

  async reconcile(record) {
    let result;
    try {
      result = await this.provider.lookup(record.privateReference);
    } catch {
      return this.view(record);
    }
    if (result?.status === 'Paid') {
      const correct = result.reference === record.privateReference && result.recipient === record.professional && result.band === record.band &&
        result.mint === record.mint && result.gross === record.gross &&
        result.fee === RECIPIENT_FEE.toString() && result.feeRecipient === this.feeRecipient &&
        result.net === (BigInt(record.gross) - RECIPIENT_FEE).toString() && result.privateOnly === true;
      if (!correct) throw new Error('Payment verification failed; original reference remains pending');
      record.status = 'Paid';
    } else if (result?.status === 'Unpaid' && result.reference === record.privateReference && result.final === true && result.feeCharged === false) {
      record.status = 'Unpaid';
    }
    await this.store.write(record.id, record);
    return this.view(record);
  }
}
