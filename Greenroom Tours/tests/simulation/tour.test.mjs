// The tour simulation's program (`npm run build:simulation`, then `npm run test:simulation`): the same
// escrow with 0.0001 USDC fees, a 50-60% sales target per show and a fast-forward for the clock.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SystemProgram } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { bn, fixture, pda } from "../fixture.mjs";
import { root } from "../simulation.mjs";

const program = { programPath: `${root}target/simulation/greenroom.so`, idlPath: `${root}target/simulation/greenroom.json` };
const FEE = 100n, PRICE = 10_000n; // 0.0001 and 0.01 USDC
const setup = async () => {
  const f = await fixture({ venueCapacity: 150, program });
  const open = (changes = {}) => {
    const p = f.propose(20270103, { price: bn(PRICE), capacity: 150, target_bps: 5_000, ...changes });
    f.sim.expectSuccess(p.result);
    f.sim.expectSuccess(f.accept(p.show));
    return p;
  };
  const sell = (p, tickets) => {
    const fans = [];
    for (let left = tickets; left > 0; left -= 10) {
      const wallet = f.buyer(1_000_000n), quantity = Math.min(10, left);
      const { purchase, result } = f.buy(p.show, p.vault, wallet, quantity);
      f.sim.expectSuccess(result);
      fans.push({ wallet, purchase, quantity });
    }
    return fans;
  };
  const skip = (show, to, signer = f.band) => f.ix("fast_forward", { to: { [to]: {} } }, { band: signer.publicKey, show });
  return { ...f, open, sell, skip, state: (show) => f.sim.account(show, "EscrowShow"), usdc: (wallet) => f.sim.tokenBalance(f.tokens.get(wallet.publicKey.toBase58())) };
};

test("a show sets its own target between 50% and 60%", async () => {
  const f = await setup();
  for (const target_bps of [4_999, 6_001]) f.sim.expectFailure(f.propose(20270103, { price: bn(PRICE), capacity: 150, target_bps }).result, "Terms");
  const p = f.open({ target_bps: 5_667 }); // 86 of 150
  f.sell(p, 85);
  f.sim.expectFailure(f.process("check_threshold", p.show), "Time");
  f.sell(p, 1);
  f.sim.expectSuccess(f.process("check_threshold", p.show));
  assert.deepEqual(f.state(p.show).lifecycle, { SalesConfirmed: {} });
});

test("a show that misses its target is cancelled at the deadline and every fan is refunded", async () => {
  const f = await setup(), p = f.open();
  const fans = f.sell(p, 41);
  f.sim.expectFailure(f.sim.send(f.skip(p.show, "SalesDeadline", f.stranger), f.stranger), "ConstraintHasOne");
  f.sim.expectSuccess(f.sim.send([f.skip(p.show, "SalesDeadline"), f.ix("check_threshold", {}, { show: p.show, ...f.fee(f.band) })], f.band));
  assert.deepEqual(f.state(p.show).lifecycle, { Cancelled: {} });
  for (const { wallet, purchase } of fans) {
    f.sim.expectSuccess(f.sim.send(f.ix("refund_ticket", { purchase_index: 0 }, {
      processor: f.band.publicKey, show: p.show, purchase, config: f.config, mint: f.mint, vault: p.vault,
      buyer_tokens: f.tokens.get(wallet.publicKey.toBase58()), processor_tokens: f.tokens.get(f.band.publicKey.toBase58()), token_program: TOKEN_PROGRAM_ID,
    }), f.band));
    assert.equal(f.usdc(wallet), 1_000_000n - 2n * FEE); // the purchase fee and the refund fee
  }
  assert.equal(f.sim.tokenBalance(p.vault), 0n);
});

test("show night: check-ins, confirmations and the 60/30/10 payout in two transactions", async () => {
  const f = await setup(), p = f.open();
  const fans = f.sell(p, 80);
  f.sim.expectSuccess(f.process("check_threshold", p.show));
  const fee = f.fee(f.band), systems = { system_program: SystemProgram.programId, token_program: TOKEN_PROGRAM_ID, mint: f.mint, config: f.config };
  const venueTokens = f.tokens.get(f.venue.publicKey.toBase58()), bandTokens = f.tokens.get(f.band.publicKey.toBase58());
  const fund = f.ix("fund_scan_budget", {}, { ...systems, ...f.fee(f.venue), venue: f.venue.publicKey, processor: f.band.publicKey, show: p.show, venue_tokens: venueTokens, scan_vault: p.scanVault });
  const scans = fans.slice(0, 2).flatMap(({ purchase, quantity }) => Array.from({ length: quantity }, (_, ticket_index) =>
    f.ix("record_check_in", { purchase_index: 0, ticket_index }, { ...systems, door_staff: f.door.publicKey, processor: f.band.publicKey, show: p.show, purchase, scan_vault: p.scanVault, greenroom_tokens: f.tokens.get(f.greenroom.publicKey.toBase58()) })));
  const doors = f.sim.expectSuccess(f.sim.send([fund, f.skip(p.show, "ShowDay"), ...scans], f.band, [f.venue, f.door]));
  assert.equal(f.state(p.show).scanned, 20);
  const confirm = (who) => f.ix("confirm_played", {}, { organizer: who.publicKey, show: p.show, ...f.fee(who) });
  const before = [f.usdc(f.band), f.usdc(f.venue), f.usdc(f.greenroom)];
  const end = f.sim.expectSuccess(f.sim.send([
    f.skip(p.show, "ShowOver"), confirm(f.band), confirm(f.venue), f.skip(p.show, "Outcome"),
    f.ix("finalize_show", {}, { show: p.show, ...fee }),
    f.ix("settle_show", {}, { show: p.show, ...fee, vault: p.vault, band_tokens: bandTokens, venue_tokens: venueTokens }),
  ], f.band, [f.venue]));
  assert.deepEqual(f.state(p.show).lifecycle, { Settled: {} });
  const gross = 80n * PRICE;
  assert.equal(f.usdc(f.band) - before[0], gross * 6n / 10n - 3n * FEE);
  assert.equal(f.usdc(f.venue) - before[1], gross * 3n / 10n - FEE);
  assert.equal(f.usdc(f.greenroom) - before[2], gross / 10n + 4n * FEE);
  console.log("compute units: doors + 20 check-ins", doors.computeUnitsConsumed(), "| confirm, finalize, settle", end.computeUnitsConsumed());
});

test("fast-forward cannot skip the rules: no early payout, no reopening a finished show", async () => {
  const f = await setup(), p = f.open();
  f.sell(p, 80);
  f.sim.expectFailure(f.process("finalize_show", p.show), "State");
  f.sim.expectSuccess(f.process("check_threshold", p.show));
  f.sim.expectFailure(f.process("finalize_show", p.show), "Time");
  f.sim.expectSuccess(f.sim.send([f.skip(p.show, "Outcome"), f.ix("finalize_show", {}, { show: p.show, ...f.fee(f.band) })], f.band));
  assert.deepEqual(f.state(p.show).lifecycle, { Cancelled: {} }); // nobody checked in, so fans get refunds
  f.sim.expectFailure(f.sim.send(f.skip(p.show, "SalesDeadline"), f.band), "State");
});
