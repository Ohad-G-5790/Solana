import assert from "node:assert/strict";
import { test } from "node:test";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { SystemProgram } from "@solana/web3.js";
import { fixture } from "./fixture.mjs";

const FEE = 10_000n;
const PRICE = 12_500_000n;
const CAPACITY = 24;
const utc = value => Date.parse(value) / 1000;

function generator(seed) {
  return limit => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed % limit;
  };
}

for (const cancel of [false, true]) {
  test(`RULE-001–004: generated purchases and scans conserve both pools (${cancel ? "refund" : "settlement"})`, async () => {
    const f = await fixture();
    const { sim } = f;
    const random = generator(cancel ? 4801 : 721);
    const token = wallet => f.tokens.get(wallet.publicKey.toBase58());
    const a = f.propose(20270103, { capacity: CAPACITY });
    sim.expectSuccess(a.result);
    sim.expectSuccess(f.accept(a.show));
    const buyers = Array.from({ length: 5 }, () => ({ wallet: f.buyer(), bought: 0, entries: [] }));
    const allTickets = [];
    let sold = 0;
    let scanned = 0;
    let disbursed = 0n;
    let scanFunded = false;
    let cleaned = false;
    const scanBudget = BigInt(CAPACITY) * FEE;
    const current = () => sim.account(a.show, "EscrowShow");
    const verify = () => {
      const row = current();
      const net = BigInt(sold) * PRICE - disbursed;
      assert.equal(row.sold, sold);
      assert.equal(row.scanned, scanned);
      assert(scanned <= sold && sold <= CAPACITY);
      assert.equal(BigInt(row.outstanding.toString()), net);
      assert.equal(BigInt(row.collected.toString()), BigInt(sold) * PRICE);
      assert.equal(BigInt(row.disbursed.toString()), disbursed);
      if (!cleaned) assert.equal(sim.tokenBalance(a.vault), net);
      const remainder = scanFunded && !cleaned ? scanBudget - BigInt(scanned) * FEE : 0n;
      assert.equal(BigInt(row.scan_remaining.toString()), remainder);
      if (scanFunded && !cleaned) assert.equal(sim.tokenBalance(a.scanVault), remainder);
    };

    for (let i = 0; i < 32; i++) {
      const buyer = buyers[random(buyers.length)];
      const quantity = 1 + random(5);
      const { result, purchase } = f.buy(a.show, a.vault, buyer.wallet, quantity);
      if (sold + quantity > CAPACITY || buyer.bought + quantity > 10) {
        sim.expectFailure(result, "Quantity");
      } else {
        sim.expectSuccess(result);
        const index = buyer.entries.length;
        buyer.purchase = purchase;
        buyer.bought += quantity;
        buyer.entries.push(quantity);
        sold += quantity;
        for (let ticket = 0; ticket < quantity; ticket++) allTickets.push({ purchase, index, ticket });
      }
      verify();
    }

    sim.expectSuccess(f.process("check_threshold", a.show));
    sim.expectSuccess(sim.send(f.ix("fund_scan_budget", {}, {
      venue: f.venue.publicKey, processor: f.processor.publicKey, show: a.show, ...f.fee(f.venue),
      venue_tokens: token(f.venue), mint: f.mint, token_program: TOKEN_PROGRAM_ID,
      scan_vault: a.scanVault, system_program: SystemProgram.programId,
    }), f.processor, [f.venue]));
    scanFunded = true;
    verify();
    sim.setTime(utc("2027-01-03T08:00:00Z"));
    const seen = new Set();
    function scan(item) {
      const { purchase, index, ticket } = item;
      const key = `${purchase}:${index}:${ticket}`;
      const result = sim.send(f.ix("record_check_in", { purchase_index: index, ticket_index: ticket }, {
        door_staff: f.door.publicKey, processor: f.processor.publicKey, show: a.show, purchase,
        config: f.config, mint: f.mint, scan_vault: a.scanVault,
        greenroom_tokens: token(f.greenroom), token_program: TOKEN_PROGRAM_ID,
      }), f.processor, [f.door]);
      if (seen.has(key)) {
        sim.expectFailure(result, "DuplicateScan");
      } else {
        sim.expectSuccess(result);
        seen.add(key);
        scanned++;
      }
      verify();
    }
    for (let i = 0; i < 18; i++) scan(allTickets[random(allTickets.length)]);
    if (!cancel) for (const ticket of allTickets) scan(ticket);
    const refund = (buyer, index) => sim.send(f.ix("refund_ticket", { purchase_index: index }, {
      processor: f.stranger.publicKey, show: a.show, purchase: buyer.purchase, config: f.config,
      mint: f.mint, vault: a.vault, buyer_tokens: token(buyer.wallet),
      processor_tokens: token(f.stranger), token_program: TOKEN_PROGRAM_ID,
    }), f.processor, [f.stranger]);
    const settle = () => sim.send(f.ix("settle_show", {}, {
      show: a.show, ...f.fee(f.stranger), vault: a.vault, band_tokens: token(f.band), venue_tokens: token(f.venue),
    }), f.processor, [f.stranger]);
    const purchasedBuyer = buyers.find(buyer => buyer.bought);
    if (cancel) {
      sim.expectSuccess(sim.send(f.ix("cancel_show", {}, {
        band: f.band.publicKey, venue: f.venue.publicKey, show: a.show, ...f.fee(f.band),
      }), f.processor, [f.band, f.venue]));
      sim.expectFailure(settle(), "State");
      for (const buyer of buyers) for (const [index, quantity] of buyer.entries.entries()) {
        sim.expectSuccess(refund(buyer, index));
        disbursed += BigInt(quantity) * PRICE;
        sim.expectFailure(refund(buyer, index), "DuplicateRefund");
        verify();
      }
    } else {
      sim.setTime(utc("2027-01-03T23:00:00Z"));
      sim.expectSuccess(sim.send(f.ix("confirm_played", {}, {
        organizer: f.band.publicKey, show: a.show, ...f.fee(f.band),
      }), f.processor, [f.band]));
      sim.setTime(utc("2027-01-05T23:00:00Z"));
      sim.expectSuccess(f.process("finalize_show", a.show));
      sim.expectFailure(refund(purchasedBuyer, 0), "State");
      sim.expectSuccess(settle());
      disbursed = BigInt(sold) * PRICE;
      sim.expectFailure(settle(), "State");
      verify();
    }

    const venueBefore = sim.tokenBalance(token(f.venue));
    sim.expectSuccess(sim.send(f.ix("close_vault", {}, {
      show: a.show, band: f.band.publicKey, ...f.fee(f.stranger), vault: a.vault,
      band_tokens: token(f.band), scan_vault: a.scanVault, venue_tokens: token(f.venue),
      scan_rent_payer: f.processor.publicKey,
    }), f.processor, [f.stranger]));
    cleaned = true;
    verify();
    assert.equal(sim.tokenBalance(token(f.venue)) - venueBefore, scanBudget - BigInt(scanned) * FEE);
    assert(!sim.svm.getAccount(a.vault.toBase58()).exists);
    assert(!sim.svm.getAccount(a.scanVault.toBase58()).exists);
  });
}
