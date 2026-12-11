import { test } from "node:test";
import assert from "node:assert/strict";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { SystemProgram } from "@solana/web3.js";
import { fixture } from "./fixture.mjs";
import { prepareCalendar, timeZoneForVenue } from "../client/calendar.mjs";

const utc = text => Date.parse(text) / 1000;
const lifecycle = (f, show) => Object.keys(f.sim.account(show, "EscrowShow").lifecycle)[0].toLowerCase();
const token = (f, wallet) => f.tokens.get(wallet.publicKey.toBase58());

// The requirements' time-zone integration test, reproduced as written: a venue registered in Berlin,
// a show on Sunday 28 March 2027 (the day Berlin moves to summer time). The app selects Europe/Berlin
// from the venue's location and computes the cutoff as Wednesday 31 March 00:00 Berlin time, which is
// Tuesday 30 March 22:00 UTC. With qualifying scans and a confirmation, finalization is refused at
// 21:59:59 UTC and succeeds at 22:00:00 UTC.
test("Time-zone integration: Berlin show on 28 March 2027 finalizes at 22:00:00 UTC on 30 March, not a second earlier", async () => {
  const f = await fixture(); const { sim } = f;
  const zone = timeZoneForVenue(52_520_000, 13_405_000);
  assert.equal(zone, "Europe/Berlin");
  const calendar = prepareCalendar(20270328, zone);
  assert.equal(calendar.finalizeAt, utc("2027-03-30T22:00:00Z"));
  assert.equal(calendar.showStart, utc("2027-03-27T23:00:00Z"));
  assert.equal(calendar.showEnd, utc("2027-03-28T22:00:00Z"));

  const a = f.propose(20270328, { capacity: 10, venue_time_zone: zone, utc_offsets: calendar.utcOffsets });
  sim.expectSuccess(a.result);
  assert.equal(f.sim.account(a.show, "EscrowShow").finalize_at.toNumber(), calendar.finalizeAt);
  sim.expectSuccess(f.accept(a.show));
  const buyer = f.buyer(); const purchase = f.buy(a.show, a.vault, buyer, 10); sim.expectSuccess(purchase.result);
  sim.expectSuccess(f.process("check_threshold", a.show));
  sim.expectSuccess(sim.send(f.ix("fund_scan_budget", {}, { venue: f.venue.publicKey, processor: f.processor.publicKey, show: a.show, ...f.fee(f.venue), venue_tokens: token(f, f.venue), mint: f.mint, token_program: TOKEN_PROGRAM_ID, scan_vault: a.scanVault, system_program: SystemProgram.programId }), f.processor, [f.venue]));

  const scanAccounts = { door_staff: f.door.publicKey, processor: f.processor.publicKey, show: a.show, purchase: purchase.purchase, config: f.config, mint: f.mint, scan_vault: a.scanVault, greenroom_tokens: token(f, f.greenroom), token_program: TOKEN_PROGRAM_ID };
  sim.setTime(calendar.showStart);
  for (let i = 0; i < 8; i++) sim.expectSuccess(sim.send(f.ix("record_check_in", { purchase_index: 0, ticket_index: i }, scanAccounts), f.processor, [f.door]));
  sim.setTime(calendar.showEnd);
  sim.expectSuccess(sim.send(f.ix("confirm_played", {}, { organizer: f.band.publicKey, show: a.show, ...f.fee(f.band) }), f.processor, [f.band]));

  sim.setTime(utc("2027-03-30T21:59:59Z"));
  sim.expectFailure(f.process("finalize_show", a.show), "Time");
  assert.equal(lifecycle(f, a.show), "salesconfirmed");
  sim.setTime(utc("2027-03-30T22:00:00Z"));
  sim.expectSuccess(f.process("finalize_show", a.show));
  assert.equal(lifecycle(f, a.show), "played");
});
