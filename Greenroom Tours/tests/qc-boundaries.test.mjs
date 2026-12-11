import assert from "node:assert/strict";
import { test } from "node:test";
import { Keypair, SystemProgram } from "@solana/web3.js";
import {
  MINT_SIZE,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountInstruction,
  createCloseAccountInstruction,
  createFreezeAccountInstruction,
  createInitializeMint2Instruction,
  createMintToInstruction,
  createThawAccountInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { fixture, pda } from "./fixture.mjs";

const utc = text => Date.parse(text) / 1000;
const doors = utc("2027-01-02T23:00:00Z");
const confirmFrom = utc("2027-01-03T23:00:00Z");
const finalizeAt = utc("2027-01-05T23:00:00Z");
const token = (f, wallet) => f.tokens.get(wallet.publicKey.toBase58());
const state = (f, show) => f.sim.account(show, "EscrowShow");
const outcome = (f, show) => Object.keys(state(f, show).lifecycle)[0].toLowerCase();

function openShow(f, capacity, date = 20270103) {
  const { sim } = f;
  const show = f.propose(date, { capacity });
  sim.expectSuccess(show.result);
  sim.expectSuccess(f.accept(show.show));
  return show;
}

function fundAndOpenDoors(f, show) {
  const { sim } = f;
  sim.expectSuccess(f.process("check_threshold", show.show));
  const funding = {
    venue: f.venue.publicKey, processor: f.processor.publicKey, show: show.show,
    ...f.fee(f.venue), venue_tokens: token(f, f.venue), mint: f.mint,
    token_program: TOKEN_PROGRAM_ID, scan_vault: show.scanVault, system_program: SystemProgram.programId,
  };
  sim.expectSuccess(sim.send(f.ix("fund_scan_budget", {}, funding), f.processor, [f.venue]));
  sim.setTime(doors);
}

function scan(f, show, purchase, index) {
  return f.sim.send(f.ix("record_check_in", { purchase_index: 0, ticket_index: index }, {
    door_staff: f.door.publicKey, processor: f.processor.publicKey, show: show.show,
    purchase, config: f.config, mint: f.mint, scan_vault: show.scanVault,
    greenroom_tokens: token(f, f.greenroom), token_program: TOKEN_PROGRAM_ID,
  }), f.processor, [f.door]);
}

function confirm(f, show, organizers) {
  f.sim.setTime(confirmFrom);
  for (const organizer of organizers) {
    f.sim.expectSuccess(f.sim.send(f.ix("confirm_played", {}, {
      organizer: organizer.publicKey, show: show.show, ...f.fee(organizer),
    }), f.processor, [organizer]));
  }
}

test("SALE-014: a funded six-decimal alternate mint cannot pay for tickets", async () => {
  const f = await fixture();
  const { sim } = f;
  const show = openShow(f, 10);
  const buyer = f.buyer();
  const mint = Keypair.generate();
  const otherTokens = getAssociatedTokenAddressSync(mint.publicKey, buyer.publicKey);
  sim.expectSuccess(sim.send([
    SystemProgram.createAccount({
      fromPubkey: f.processor.publicKey, newAccountPubkey: mint.publicKey, space: MINT_SIZE,
      lamports: Number(sim.svm.minimumBalanceForRentExemption(BigInt(MINT_SIZE))), programId: TOKEN_PROGRAM_ID,
    }),
    createInitializeMint2Instruction(mint.publicKey, 6, f.processor.publicKey, null),
    createAssociatedTokenAccountInstruction(f.processor.publicKey, otherTokens, buyer.publicKey, mint.publicKey),
    createMintToInstruction(mint.publicKey, otherTokens, f.processor.publicKey, 20_000_000n),
  ], f.processor, [mint]));
  const purchase = pda(sim, "ticket", show.show, buyer.publicKey);
  const purchaseAccounts = {
    buyer: buyer.publicKey, processor: f.processor.publicKey, show: show.show, ...f.fee(buyer),
    "fee.fee_source": otherTokens, vault: show.vault, purchase, system_program: SystemProgram.programId,
  };
  const buy = accounts => sim.send(f.ix("buy_ticket", { quantity: 1 }, accounts), f.processor, [buyer]);
  const originalBuyer = sim.tokenBalance(token(f, buyer));
  const originalFee = sim.tokenBalance(token(f, f.greenroom));
  sim.expectFailure(buy(purchaseAccounts), "ConstraintTokenMint");
  sim.expectFailure(buy({ ...purchaseAccounts, "fee.mint": mint.publicKey }), "ConstraintHasOne");
  assert.equal(sim.tokenBalance(otherTokens), 20_000_000n);
  assert.equal(sim.tokenBalance(token(f, buyer)), originalBuyer);
  assert.equal(sim.tokenBalance(token(f, f.greenroom)), originalFee);
  assert.equal(sim.tokenBalance(show.vault), 0n);
  assert.equal(state(f, show.show).sold, 0);
  assert(!sim.svm.getAccount(purchase.toBase58()).exists);
});

test("SCAN-004/006: a purchase for another show is rejected and zero-SOL staff can record a valid scan", async () => {
  const f = await fixture();
  const { sim } = f;
  const a = openShow(f, 10);
  const b = openShow(f, 10, 20270104);
  const buyer = f.buyer();
  const correct = f.buy(a.show, a.vault, buyer, 6);
  const different = f.buy(b.show, b.vault, buyer, 1);
  sim.expectSuccess(correct.result);
  sim.expectSuccess(different.result);
  for (const signer of [f.venue, f.door]) {
    const balance = sim.svm.getBalance(signer.publicKey.toBase58());
    sim.expectSuccess(sim.send(SystemProgram.transfer({
      fromPubkey: signer.publicKey, toPubkey: f.processor.publicKey, lamports: balance,
    }), f.processor, [signer]));
  }
  fundAndOpenDoors(f, a);
  const originalFee = sim.tokenBalance(token(f, f.greenroom));
  sim.expectFailure(scan(f, a, different.purchase, 0), "ConstraintSeeds");
  assert.equal(state(f, a.show).scanned, 0);
  assert.equal(sim.tokenBalance(a.scanVault), 100_000n);
  assert.equal(sim.tokenBalance(token(f, f.greenroom)), originalFee);
  sim.expectSuccess(scan(f, a, correct.purchase, 0));
  assert.equal(state(f, a.show).scanned, 1);
  assert.equal(sim.tokenBalance(a.scanVault), 90_000n);
  assert.equal(sim.tokenBalance(token(f, f.greenroom)) - originalFee, 10_000n);
  for (const signer of [f.venue, f.door]) {
    assert.equal(sim.svm.getBalance(signer.publicKey.toBase58()) ?? 0n, 0n);
  }
});

test("PAY-003/OPS-001/002: failed payouts roll back, and sponsored token-account creation preserves the payout", async () => {
  const f = await fixture();
  const { sim } = f;
  const show = openShow(f, 10);
  const purchase = f.buy(show.show, show.vault, f.buyer(), 10);
  sim.expectSuccess(purchase.result);
  fundAndOpenDoors(f, show);
  for (let index = 0; index < 8; index += 1) sim.expectSuccess(scan(f, show, purchase.purchase, index));
  confirm(f, show, [f.venue]);
  sim.setTime(finalizeAt);
  sim.expectSuccess(f.process("finalize_show", show.show));
  assert.equal(outcome(f, show.show), "played");
  const settleIx = venueTokens => f.ix("settle_show", {}, {
    show: show.show, ...f.fee(f.stranger), vault: show.vault,
    band_tokens: token(f, f.band), venue_tokens: venueTokens,
  });
  const settle = venueTokens => sim.send(settleIx(venueTokens), f.processor, [f.stranger]);
  const balances = () => [
    token(f, f.band), token(f, f.venue), token(f, f.greenroom), token(f, f.stranger), show.vault,
  ].map(address => sim.tokenBalance(address));
  const before = balances();
  sim.expectFailure(settle(token(f, f.stranger)), "ConstraintTokenOwner");
  assert.deepEqual(balances(), before);
  const venueTokens = token(f, f.venue);
  sim.expectSuccess(sim.send(createFreezeAccountInstruction(venueTokens, f.mint, f.processor.publicKey), f.processor));
  const failure = sim.expectFailure(settle(venueTokens));
  const successes = failure.meta().logs().filter(line => line === `Program ${TOKEN_PROGRAM_ID} success`);
  assert.equal(successes.length, 2, "fee and first payout CPIs must both reach success before rollback");
  assert.deepEqual(balances(), before);
  assert.equal(outcome(f, show.show), "played");
  assert.equal(state(f, show.show).outstanding.toString(), before.at(-1).toString());
  sim.expectSuccess(sim.send([
    createThawAccountInstruction(venueTokens, f.mint, f.processor.publicKey),
    createTransferCheckedInstruction(venueTokens, f.mint, token(f, f.processor), f.venue.publicKey, before[1], 6),
    createCloseAccountInstruction(venueTokens, f.venue.publicKey, f.venue.publicKey),
  ], f.processor, [f.venue]));
  assert(!sim.svm.getAccount(venueTokens.toBase58()).exists);
  sim.expectSuccess(sim.send([
    createAssociatedTokenAccountInstruction(f.processor.publicKey, venueTokens, f.venue.publicKey, f.mint),
    settleIx(venueTokens),
  ], f.processor, [f.stranger]));
  assert.equal(outcome(f, show.show), "settled");
  assert.equal(sim.tokenBalance(show.vault), 0n);
  assert.equal(sim.tokenBalance(venueTokens), 37_500_000n);
});
