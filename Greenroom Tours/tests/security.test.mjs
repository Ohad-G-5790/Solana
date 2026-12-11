import { test } from "node:test";
import assert from "node:assert/strict";
import { TOKEN_PROGRAM_ID, createFreezeAccountInstruction } from "@solana/spl-token";
import { SystemProgram } from "@solana/web3.js";
import { fixture } from "./fixture.mjs";
const utc = text => Date.parse(text) / 1000;
const token = (f, wallet) => f.tokens.get(wallet.publicKey.toBase58());
const showState = (f, show) => f.sim.account(show, "EscrowShow");

test("BOOK: decline, canonical pair cooldown, proposal expiration and booking cutoff", async () => {
  const f = await fixture(), { sim } = f;
  const first = f.propose(); sim.expectSuccess(first.result);
  const second = f.propose(20270104); sim.expectSuccess(second.result);
  const rejectedAt = Number(sim.svm.getClock().unixTimestamp);
  const proposal = { "proposal.show": first.show, "proposal.band": f.band.publicKey, ...Object.fromEntries(Object.entries(f.fee(f.venue)).map(([key,value]) => [`proposal.${key}`,value])), "proposal.vault": first.vault, "proposal.band_tokens": token(f, f.band), venue: f.venue.publicKey, pair_cooldown: f.pairCooldown, system_program: SystemProgram.programId };
  sim.expectSuccess(sim.send(f.ix("reject_show", {}, proposal), f.processor, [f.venue]));
  assert(!sim.svm.getAccount(first.show.toBase58()).exists);
  assert.equal(sim.account(f.pairCooldown, "PairCooldown").blocked_until.toNumber(), rejectedAt + 14 * 86400);
  sim.expectFailure(f.accept(second.show), "Cooldown");
  sim.expectFailure(f.propose(20270105).result, "Cooldown");
  sim.setTime(rejectedAt + 14 * 86400 - 1); sim.expectFailure(f.propose(20270105).result, "Cooldown");
  sim.setTime(rejectedAt + 14 * 86400); sim.expectSuccess(f.propose(20270105).result);
  const expiry = showState(f, second.show).expires_at.toNumber();
  sim.setTime(expiry); sim.expectFailure(f.accept(second.show), "Time");
  const expiring = { show: second.show, band: f.band.publicKey, ...f.fee(f.stranger), vault: second.vault, band_tokens: token(f, f.band) };
  sim.setTime(expiry - 1); sim.expectFailure(sim.send(f.ix("expire_show", {}, expiring), f.processor, [f.stranger]), "Time");
  sim.setTime(expiry); sim.expectSuccess(sim.send(f.ix("expire_show", {}, expiring), f.processor, [f.stranger]));
  assert(!sim.svm.getAccount(second.show.toBase58()).exists);
  sim.setTime(utc("2026-10-02T22:00:00Z")); sim.expectFailure(f.propose().result, "Time");
});

test("OUT: one organizer cannot cancel, early and repeated confirmations fail, and low attendance refunds", async () => {
  const f = await fixture(), { sim } = f;
  const a = f.propose(20270103, { capacity: 10 }); sim.expectSuccess(a.result); sim.expectSuccess(f.accept(a.show));
  const buyer = f.buyer(); sim.expectSuccess(f.buy(a.show, a.vault, buyer, 6).result); sim.expectSuccess(f.process("check_threshold", a.show));
  const confirm = signer => sim.send(f.ix("confirm_played", {}, { organizer: signer.publicKey, show: a.show, ...f.fee(signer) }), f.processor, [signer]);
  sim.setTime(utc("2027-01-03T22:59:59Z")); sim.expectFailure(confirm(f.band), "Time");
  sim.setTime(utc("2027-01-03T23:00:00Z")); sim.expectFailure(confirm(f.stranger), "Unauthorized");
  sim.expectSuccess(confirm(f.band)); sim.expectFailure(confirm(f.band), "State"); sim.expectSuccess(confirm(f.venue));
  sim.setTime(utc("2027-01-05T23:00:00Z")); sim.expectFailure(confirm(f.venue), "Time");
  sim.expectSuccess(f.process("finalize_show", a.show));
  assert("cancelled" in showState(f, a.show).lifecycle || "Cancelled" in showState(f, a.show).lifecycle);
  sim.expectFailure(f.process("finalize_show", a.show), "State");
  sim.expectFailure(sim.send(f.ix("settle_show", {}, { show: a.show, ...f.fee(f.stranger), vault: a.vault, band_tokens: token(f, f.band), venue_tokens: token(f, f.venue) }), f.processor, [f.stranger]), "State");
});

test("OPS: unsuccessful payment is atomic and zero fee funds block purchases", async () => {
  const f = await fixture(), { sim } = f;
  const a = f.propose(); sim.expectSuccess(a.result); sim.expectSuccess(f.accept(a.show));
  const buyer = f.buyer(12_500_000n); const feeBefore = sim.tokenBalance(token(f, f.greenroom));
  sim.expectFailure(f.buy(a.show, a.vault, buyer, 1).result);
  assert.equal(sim.tokenBalance(token(f, buyer)), 12_500_000n);
  assert.equal(sim.tokenBalance(token(f, f.greenroom)), feeBefore);
  assert.equal(sim.tokenBalance(a.vault), 0n);
  assert.equal(showState(f, a.show).sold, 0);
  const funded = f.buyer();
  sim.expectSuccess(sim.send(createFreezeAccountInstruction(token(f, funded), f.mint, f.processor.publicKey), f.processor));
  const balance = sim.tokenBalance(token(f, funded));
  sim.expectFailure(f.buy(a.show, a.vault, funded, 1).result);
  assert.equal(sim.tokenBalance(token(f, funded)), balance);
  assert.equal(sim.tokenBalance(token(f, f.greenroom)), feeBefore);
});

test("OUT: mutual cancellation requires both recorded parties and ends at show-day midnight", async () => {
  const f = await fixture(), { sim } = f;
  const a = f.propose(); sim.expectSuccess(a.result); sim.expectSuccess(f.accept(a.show));
  const cancel = (venue = f.venue) => sim.send(f.ix("cancel_show", {}, { band: f.band.publicKey, venue: venue.publicKey, show: a.show, ...f.fee(f.stranger) }), f.processor, [f.band, venue, f.stranger]);
  sim.expectFailure(cancel(f.stranger));
  assert("OnSale" in showState(f, a.show).lifecycle || "onSale" in showState(f, a.show).lifecycle);
  sim.setTime(utc("2027-01-03T22:59:59Z")); sim.expectSuccess(cancel());
  sim.expectFailure(cancel(), "State");
  sim.setTime(1_788_000_000);
  const b = f.propose(20270104); sim.expectSuccess(b.result); sim.expectSuccess(f.accept(b.show));
  sim.setTime(utc("2027-01-04T23:00:00Z"));
  sim.expectFailure(sim.send(f.ix("cancel_show", {}, { band: f.band.publicKey, venue: f.venue.publicKey, show: b.show, ...f.fee(f.stranger) }), f.processor, [f.band, f.venue, f.stranger]), "Time");
});
