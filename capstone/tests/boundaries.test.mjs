import { test } from "node:test";
import assert from "node:assert/strict";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { SystemProgram } from "@solana/web3.js";
import { fixture, bn } from "./fixture.mjs";
const utc = text => Date.parse(text) / 1000;
const token = (f, wallet) => f.tokens.get(wallet.publicKey.toBase58());
const lifecycle = (f, show) => Object.keys(f.sim.account(show, "EscrowShow").lifecycle)[0].toLowerCase();

test("BOOK/SALE: invalid prices, capacity, payout shares, and wrong fee destinations fail atomically", async () => {
  const f = await fixture();
  for (const changes of [{ price: bn(10_000) }, { capacity: 0 }, { capacity: 101 }, { band_bps: 6001 }]) f.sim.expectFailure(f.propose(20270103, changes).result, "Terms");
  const a = f.propose(); f.sim.expectSuccess(a.result); f.sim.expectSuccess(f.accept(a.show));
  const before = f.sim.tokenBalance(token(f, f.stranger));
  const ix = f.ix("check_threshold", {}, { show: a.show, ...f.fee(f.stranger), "fee.fee_destination": token(f, f.stranger) });
  f.sim.expectFailure(f.sim.send(ix, f.processor, [f.stranger]));
  assert.equal(f.sim.tokenBalance(token(f, f.stranger)), before);
});

test("SALE: last-seat serialization and default online sales cutoff", async () => {
  const f = await fixture(), { sim } = f;
  const a = f.propose(20270103, { capacity: 2 }); sim.expectSuccess(a.result); sim.expectSuccess(f.accept(a.show));
  const one = f.buyer(), two = f.buyer(), three = f.buyer();
  sim.expectSuccess(f.buy(a.show, a.vault, one, 1).result);
  sim.expectSuccess(f.buy(a.show, a.vault, two, 1).result);
  sim.expectFailure(f.buy(a.show, a.vault, three, 1).result, "Quantity");
  assert.equal(f.sim.account(a.show, "EscrowShow").sold, 2);
  sim.expectSuccess(f.process("check_threshold", a.show));
  sim.setTime(utc("2027-01-03T14:00:00Z"));
  sim.expectFailure(f.buy(a.show, a.vault, three, 1).result, "Time");
});

for (const [scanned, bandConfirms, venueConfirms, expected] of [
  [5, true, true, "cancelled"], [6, true, true, "played"], [70, true, true, "played"],
  [70, true, false, "cancelled"], [71, false, true, "played"], [71, true, false, "played"], [71, false, false, "cancelled"],
]) {
  test(`OUT: ${scanned}/100 scans, band=${bandConfirms}, venue=${venueConfirms} yields ${expected}`, async () => {
    const f = await fixture(), { sim } = f;
    const a = f.propose(); sim.expectSuccess(a.result); sim.expectSuccess(f.accept(a.show));
    const purchases = [];
    for (let i = 0; i < 10; i++) { const buyer = f.buyer(); const purchase = f.buy(a.show, a.vault, buyer, 10); sim.expectSuccess(purchase.result); purchases.push(purchase.purchase); }
    sim.expectSuccess(f.process("check_threshold", a.show));
    sim.expectSuccess(sim.send(f.ix("fund_scan_budget", {}, { venue: f.venue.publicKey, processor: f.processor.publicKey, show: a.show, ...f.fee(f.venue), venue_tokens: token(f, f.venue), mint: f.mint, token_program: TOKEN_PROGRAM_ID, scan_vault: a.scanVault, system_program: SystemProgram.programId }), f.processor, [f.venue]));
    sim.setTime(utc("2027-01-02T23:00:00Z"));
    for (let i = 0; i < scanned; i++) {
      sim.expectSuccess(sim.send(f.ix("record_check_in", { purchase_index: 0, ticket_index: i % 10 }, { door_staff: f.door.publicKey, processor: f.processor.publicKey, show: a.show, purchase: purchases[Math.floor(i / 10)], config: f.config, mint: f.mint, scan_vault: a.scanVault, greenroom_tokens: token(f, f.greenroom), token_program: TOKEN_PROGRAM_ID }), f.processor, [f.door]));
    }
    sim.setTime(utc("2027-01-03T23:00:00Z"));
    for (const organizer of [...(bandConfirms ? [f.band] : []), ...(venueConfirms ? [f.venue] : [])]) sim.expectSuccess(sim.send(f.ix("confirm_played", {}, { organizer: organizer.publicKey, show: a.show, ...f.fee(organizer) }), f.processor, [organizer]));
    sim.setTime(utc("2027-01-05T23:00:00Z")); sim.expectSuccess(f.process("finalize_show", a.show));
    assert.equal(lifecycle(f, a.show), expected);
    assert.equal(sim.tokenBalance(a.scanVault), 1_000_000n - BigInt(scanned) * 10_000n);
  });
}

test("TGT: capacity 101 requires 61 completed tickets and refuses sale 61 at the deadline", async () => {
  const f = await fixture({ venueCapacity: 101 }), { sim } = f;
  const a = f.propose(20270103, { capacity: 101 }); sim.expectSuccess(a.result); sim.expectSuccess(f.accept(a.show));
  for (let i = 0; i < 6; i++) sim.expectSuccess(f.buy(a.show, a.vault, f.buyer(), 10).result);
  sim.expectFailure(f.process("check_threshold", a.show), "Time");
  sim.setTime(utc("2026-11-03T23:00:00Z"));
  sim.expectFailure(f.buy(a.show, a.vault, f.buyer(), 1).result, "Time");
  sim.expectSuccess(f.process("check_threshold", a.show)); assert.equal(lifecycle(f, a.show), "cancelled");
});

test("SALE: organizers can agree to 17:00 and sales stop exactly at the custom cutoff", async () => {
  const f = await fixture(), { sim } = f;
  const a = f.propose(20270103, { capacity: 10, online_minute: 17 * 60 }); sim.expectSuccess(a.result); sim.expectSuccess(f.accept(a.show));
  sim.expectSuccess(f.buy(a.show, a.vault, f.buyer(), 6).result); sim.expectSuccess(f.process("check_threshold", a.show));
  const buyer = f.buyer();
  sim.setTime(utc("2027-01-03T15:59:59Z")); sim.expectSuccess(f.buy(a.show, a.vault, buyer, 1).result);
  sim.setTime(utc("2027-01-03T16:00:00Z")); sim.expectFailure(f.buy(a.show, a.vault, buyer, 1).result, "Time");
  assert.equal(f.sim.account(a.show, "EscrowShow").sold, 7);
});
