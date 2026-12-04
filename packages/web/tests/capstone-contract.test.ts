import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { Connection, Keypair, Transaction } from "@solana/web3.js";
import {
  bn, buildShowAction, capstoneProgramId, decodePartial, encodePartial,
  showLifecycle, verifyCancelTransaction, type CapstoneConfig,
  type CapstoneShowRow, type ShowAction,
} from "../src/lib/capstone-chain";
import { POST } from "../src/app/api/capstone/sponsor/route";

const origin = "https://greenroom.example.com";

function fixture() {
  const keys = () => Keypair.generate();
  const pubkey = () => keys().publicKey;
  const band = keys(), venue = keys(), buyer = keys(), door = keys(), processor = keys();
  const config: CapstoneConfig = { mint: pubkey(), greenroom: pubkey(), processor: processor.publicKey };
  const time = bn(1_800_000_000);
  const show: CapstoneShowRow = {
    publicKey: pubkey(),
    account: {
      tour: pubkey(), band_profile: pubkey(), venue_profile: pubkey(), band: band.publicKey,
      venue: venue.publicKey, door_staff: door.publicKey, show_date: 20270103, venue_time_zone: "Europe/Berlin",
      proposed_at: time, expires_at: time, booking_cutoff: time, target_cutoff: time, online_close: time,
      show_start: time, show_end: time, finalize_at: time, price: bn(1_000_000), capacity: 100, venue_bps: 3000,
      sold: 60, scanned: 0, collected: bn(60_000_000), outstanding: bn(60_000_000), disbursed: bn(0),
      band_confirmed: false, venue_confirmed: false, scan_budget_funded: true, scan_remaining: bn(1_000_000),
      scan_rent_payer: processor.publicKey, vault_closed: false, lifecycle: { SalesConfirmed: {} },
    },
  };
  return { band, venue, buyer, door, processor, config, show, pubkey };
}

type Fixture = ReturnType<typeof fixture>;

function sponsored(f: Fixture, action: ShowAction, wallet: Keypair) {
  const ix = buildShowAction(f.config, f.show, wallet.publicKey, action, {
    buyer: f.buyer.publicKey, quantity: 1, purchaseIndex: 0, ticketIndex: 0,
  });
  const tx = new Transaction({
    feePayer: f.processor.publicKey, blockhash: f.pubkey().toBase58(), lastValidBlockHeight: 200,
  }).add(ix);
  return tx;
}

function request(transaction: string) {
  return new Request(origin + "/api/capstone/sponsor", {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ transaction }),
  });
}

function relay(t: TestContext, f: Fixture) {
  const environment = {
    CAPSTONE_SPONSOR_KEYPAIR: JSON.stringify([...f.processor.secretKey]),
    CAPSTONE_SPONSOR_RPC_URL: "http://127.0.0.1:8899",
    NEXT_PUBLIC_CAPSTONE_PROGRAM_ID: capstoneProgramId.toBase58(),
    CAPSTONE_SPONSOR_ORIGIN: origin,
    CAPSTONE_SPONSOR_MAX_PER_HOUR: "250",
  };
  for (const [key, value] of Object.entries(environment)) {
    const old = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (old === undefined) delete process.env[key];
      else process.env[key] = old;
    });
  }
  return t.mock.method(Connection.prototype, "sendRawTransaction", async (bytes: Buffer) => {
    const tx = Transaction.from(bytes);
    assert(tx.verifySignatures());
    assert(tx.feePayer?.equals(f.processor.publicKey));
    return "mock-confirmation-signature";
  });
}

for (const [action, signer] of [
  ["buy_ticket", "buyer"], ["fund_scan_budget", "venue"], ["record_check_in", "door"],
] as const) {
  test(`sponsor accepts a browser ${action} and attaches its signature`, async (t) => {
    const f = fixture();
    const rpc = relay(t, f);
    const tx = sponsored(f, action, f[signer]);
    tx.partialSign(f[signer]);
    const response = await POST(request(encodePartial(tx)));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { signature: "mock-confirmation-signature" });
    assert.equal(rpc.mock.callCount(), 1);
  });
}

test("sponsor rejects a transaction containing a second instruction", async (t) => {
  const f = fixture();
  const rpc = relay(t, f);
  const tx = sponsored(f, "buy_ticket", f.buyer);
  tx.add(tx.instructions[0]);
  tx.partialSign(f.buyer);
  const response = await POST(request(encodePartial(tx)));
  assert.equal(response.status, 400);
  assert.equal(rpc.mock.callCount(), 0);
});

test("sponsor rejects an invalid signature in the buyer slot", async (t) => {
  const f = fixture();
  const rpc = relay(t, f);
  const tx = sponsored(f, "buy_ticket", f.buyer);
  tx.addSignature(f.buyer.publicKey, Buffer.alloc(64, 7));
  const packet = tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64");
  const response = await POST(request(packet));
  assert.equal(response.status, 400);
  assert.equal(rpc.mock.callCount(), 0);
});

test("the browser builds each escrow action using the generated program ABI", () => {
  const f = fixture();
  assert.equal(showLifecycle(f.show.account), "sales_confirmed");
  const actions: ShowAction[] = [
    "accept_show", "reject_show", "expire_show", "buy_ticket", "check_threshold", "cancel_show",
    "confirm_played", "record_check_in", "finalize_show", "refund_ticket", "settle_show", "close_vault",
    "close_purchase", "fund_scan_budget",
  ];
  for (const action of actions) {
    const ix = buildShowAction(f.config, f.show, f.band.publicKey, action, {
      buyer: f.buyer.publicKey, doorStaff: f.door.publicKey, quantity: 1, purchaseIndex: 0,
      ticketIndex: 0, storagePayer: f.processor.publicKey,
    });
    assert(ix.programId.equals(capstoneProgramId));
    assert(ix.data.length >= 8);
    assert(ix.keys.length > 0);
  }
});

test("mutual cancellation accepts a valid organizer payload for the same show only", () => {
  const f = fixture();
  const ix = buildShowAction(f.config, f.show, f.band.publicKey, "cancel_show");
  const draft = new Transaction({
    feePayer: f.band.publicKey, blockhash: f.pubkey().toBase58(), lastValidBlockHeight: 200,
  }).add(ix);
  draft.partialSign(f.band);
  const recovered = decodePartial(encodePartial(draft));
  verifyCancelTransaction(f.config, f.show, recovered);
  assert.throws(() => verifyCancelTransaction(f.config, { ...f.show, publicKey: f.pubkey() }, recovered));
  draft.add(ix);
  draft.partialSign(f.band);
  assert.throws(() => verifyCancelTransaction(f.config, f.show, decodePartial(encodePartial(draft))));
});
