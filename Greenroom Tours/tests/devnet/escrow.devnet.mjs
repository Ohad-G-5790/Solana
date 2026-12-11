// Acceptance tests against the escrow deployed on Solana devnet.
//
// Every instruction runs against program GWbtjdfjKuSt22xNEiXg91F3gTey4UTMzTKeo3JLnytp with Circle's devnet USDC.
// Devnet's clock cannot be moved and shows are booked at least three months ahead. So check-in, confirmation,
// finalization, settlement and proposal expiry are tested here only for their refusals before the deadline.
// Their success paths run in the LiteSVM suite (npm test), which sets the clock.
//
// Run from Greenroom Tours/:
//   GREENROOM_DEVNET_FUNDER=<keypair with devnet SOL and USDC> \
//   GREENROOM_PROCESSOR_KEYPAIR=<the configured processing wallet> npm run test:devnet
// Optional: GREENROOM_DEVNET_RPC (default https://api.devnet.solana.com).
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import anchor from "@anchor-lang/core";
import {
  Connection, Keypair, PublicKey, SystemProgram, Transaction, VersionedTransaction,
} from "@solana/web3.js";
import {
  MINT_SIZE, TOKEN_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, createCloseAccountInstruction,
  createInitializeMint2Instruction, createMintToInstruction, createTransferCheckedInstruction, getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { instruction } from "../instruction.mjs";
import { prepareCalendar, timeZoneForVenue } from "../../client/calendar.mjs";

const { BN, BorshAccountsCoder, BorshInstructionCoder } = anchor;
const DEVNET_USDC = new PublicKey("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");
const LOADER = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
const system_program = SystemProgram.programId;

const idlPath = process.env.GREENROOM_IDL ?? new URL("../../../packages/web/src/idl/capstone.json", import.meta.url);
const idl = JSON.parse(readFileSync(idlPath, "utf8"));
const program = { idl, programId: new PublicKey(idl.address), instructions: new BorshInstructionCoder(idl) };
const coder = new BorshAccountsCoder(idl);
// The public devnet RPC rate-limits bursts and load-balances across nodes that can lag a few slots behind.
// Requests are spaced out and retried quietly, and reads wait for the slot of the last confirmed transaction.
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let nextRequestAt = 0;
async function rpcFetch(url, init) {
  for (let attempt = 0; ; attempt++) {
    const now = Date.now(), wait = Math.max(0, nextRequestAt - now);
    nextRequestAt = Math.max(now, nextRequestAt) + 150;
    if (wait) await sleep(wait);
    const response = await fetch(url, init);
    if (response.status !== 429 || attempt === 10) return response;
    await sleep(500 * 2 ** Math.min(attempt, 4));
  }
}
const connection = new Connection(process.env.GREENROOM_DEVNET_RPC ?? "https://api.devnet.solana.com", { commitment: "confirmed", disableRetryOnRateLimit: true, fetch: rpcFetch });
async function patiently(call) {
  for (let attempt = 0; ; attempt++) {
    try { return await call(); } catch (error) {
      if (!/Minimum context slot|fetch failed|ECONNRESET|socket hang up/.test(String(error?.message ?? error)) || attempt === 40) throw error;
      await sleep(400);
    }
  }
}

const ix = (name, args, accounts) => instruction(program, name, args, accounts);
const bn = value => new BN(value.toString());
const u32 = value => { const data = Buffer.alloc(4); data.writeUInt32LE(value); return data; };
const pda = (...seeds) => PublicKey.findProgramAddressSync(
  seeds.map(seed => typeof seed === "string" ? Buffer.from(seed) : seed instanceof PublicKey ? seed.toBuffer() : seed), program.programId)[0];
const keypair = name => {
  const path = process.env[name];
  if (!path) throw new Error(`Set ${name} to a keypair file (see the header of this test file).`);
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(path, "utf8"))));
};
const ata = (owner, mint = DEVNET_USDC) => getAssociatedTokenAddressSync(mint, owner.publicKey ?? owner);
const lifecycle = show => Object.keys(show.lifecycle)[0].toLowerCase();
const ymd = date => Number(date.toISOString().slice(0, 10).replaceAll("-", ""));

// ---- devnet transaction helpers ----
let lastSlot = 0;
async function signed(instructions, feePayer, signers) {
  const { blockhash, lastValidBlockHeight } = await patiently(() => connection.getLatestBlockhash("confirmed"));
  const tx = new Transaction({ feePayer: feePayer.publicKey, blockhash, lastValidBlockHeight }).add(...[instructions].flat());
  tx.sign(...new Map([feePayer, ...signers].map(signer => [signer.publicKey.toBase58(), signer])).values());
  return { tx, lastValidBlockHeight };
}
/** Sends with preflight, polls until confirmed and fails the test on any error. */
async function send(instructions, feePayer, signers = []) {
  const { tx, lastValidBlockHeight } = await signed(instructions, feePayer, signers);
  const signature = await patiently(() => connection.sendRawTransaction(tx.serialize(), { preflightCommitment: "confirmed", minContextSlot: lastSlot }));
  for (let poll = 0; ; poll++) {
    const { value: [status] } = await patiently(() => connection.getSignatureStatuses([signature]));
    assert.equal(status?.err ?? null, null, `${signature} failed: ${JSON.stringify(status?.err)}`);
    if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") {
      lastSlot = Math.max(lastSlot, status.slot);
      return signature;
    }
    if (poll % 10 === 9 && await patiently(() => connection.getBlockHeight("confirmed")) > lastValidBlockHeight) throw new Error(`${signature} expired before confirmation`);
    await sleep(500);
  }
}
/** Executes the signed transaction on devnet without committing it and expects the program to refuse it. */
async function refused(instructions, feePayer, signers, expected) {
  assert(expected instanceof RegExp, "every refusal names the error it expects");
  const { tx } = await signed(instructions, feePayer, signers);
  const { value } = await patiently(() => connection.simulateTransaction(VersionedTransaction.deserialize(tx.serialize()), { sigVerify: true, commitment: "confirmed", minContextSlot: lastSlot }));
  const logs = (value.logs ?? []).join("\n");
  assert.notEqual(value.err, null, "devnet accepted a transaction the program must refuse");
  assert.match(logs, expected, `expected ${expected}, got ${JSON.stringify(value.err)}\n${logs}`);
}
const read = address => patiently(() => connection.getAccountInfo(address, { commitment: "confirmed", minContextSlot: lastSlot }));
async function account(address, name) {
  const info = await read(address);
  assert(info, `missing ${name} ${address.toBase58()}`);
  assert(info.owner.equals(program.programId), `${name} has the wrong owner`);
  return coder.decode(name, info.data);
}
const usdc = async address => { const info = await read(address); return info ? info.data.readBigUInt64LE(64) : 0n; };
const lamports = async wallet => (await read(wallet.publicKey))?.lamports ?? 0;

// ---- shared state for the run ----
let config, processor, funder, greenroomTokens;
const configPda = pda("config");
const band = Keypair.generate(), venue = Keypair.generate(), otherVenue = Keypair.generate();
const buyer = Keypair.generate(), secondBuyer = Keypair.generate(), runner = Keypair.generate(), door = Keypair.generate();
const wallets = { band, venue, otherVenue, buyer, secondBuyer, runner };
const bandProfile = pda("band", band.publicKey), venueProfile = pda("venue", venue.publicKey), otherProfile = pda("venue", otherVenue.publicKey);
const tour = pda("tour", bandProfile, u32(0));
const PRICE = 20_000n; // 0.02 USDC: the smallest price above the 0.01 USDC action fee in whole cents
const FEE = 10_000n;
const CAPACITY = 2; // target = ceil(60% of 2) = 2 tickets
const dateIn = days => ymd(new Date(Date.now() + days * 86_400_000));
const showDate = dateIn(150);
const calendar = prepareCalendar(showDate, "Europe/Berlin", null);
const show = pda("show", tour, venueProfile, u32(showDate)), vault = pda("vault", show), scanVault = pda("scan_budget", show);
const fee = wallet => ({
  "fee.fee_payer": wallet.publicKey, "fee.config": configPda, "fee.mint": DEVNET_USDC,
  "fee.fee_source": ata(wallet), "fee.fee_destination": greenroomTokens,
});
const terms = (date, changes = {}) => ({
  show_date: date, venue_time_zone: "Europe/Berlin", online_minute: null, utc_offsets: prepareCalendar(date, "Europe/Berlin", null).utcOffsets,
  price: bn(PRICE), capacity: CAPACITY, band_bps: 6000, venue_bps: 3000, ...changes,
});
const propose = (venueProfileAddress, date, changes) => {
  const target = pda("show", tour, venueProfileAddress, u32(date));
  return {
    show: target, vault: pda("vault", target),
    ix: ix("propose_show", { terms: terms(date, changes) }, {
      band: band.publicKey, band_profile: bandProfile, venue_profile: venueProfileAddress, tour,
      pair_cooldown: pda("cooldown", bandProfile, venueProfileAddress), show: target, ...fee(band), mint: DEVNET_USDC,
      token_program: TOKEN_PROGRAM_ID, vault: pda("vault", target), system_program,
    }),
  };
};
const buy = (wallet, quantity, overrides = {}) => ix("buy_ticket", { quantity }, {
  buyer: wallet.publicKey, processor: processor.publicKey, show, ...fee(wallet), vault,
  purchase: pda("ticket", show, wallet.publicKey), system_program, ...overrides,
});
const act = (name, signer = runner) => ix(name, {}, { show, ...fee(signer) });

before(async () => {
  processor = keypair("GREENROOM_PROCESSOR_KEYPAIR");
  funder = keypair("GREENROOM_DEVNET_FUNDER");
  config = await account(configPda, "EscrowConfig");
  greenroomTokens = getAssociatedTokenAddressSync(config.mint, config.greenroom);
  assert(config.processor.equals(processor.publicKey), "GREENROOM_PROCESSOR_KEYPAIR is not the configured processing wallet");
  // Fresh wallets for every run. The buyers get USDC only, never SOL.
  const sol = { band: 40_000_000, venue: 10_000_000, otherVenue: 10_000_000, runner: 30_000_000 };
  const usd = { band: 50_000n, venue: 50_000n, otherVenue: 20_000n, buyer: 30_000n, secondBuyer: 30_000n, runner: 60_000n };
  for (const [name, wallet] of Object.entries(wallets)) {
    const instructions = [];
    if (sol[name]) instructions.push(SystemProgram.transfer({ fromPubkey: funder.publicKey, toPubkey: wallet.publicKey, lamports: sol[name] }));
    instructions.push(
      createAssociatedTokenAccountIdempotentInstruction(funder.publicKey, ata(wallet), wallet.publicKey, DEVNET_USDC),
      createTransferCheckedInstruction(ata(funder), DEVNET_USDC, ata(wallet), funder.publicKey, usd[name], 6),
    );
    await send(instructions, funder);
  }
});

after(async () => {
  // Return what is left to the funder. Program accounts (profiles, the tour, the declined pair's cooldown) stay on devnet.
  if (!funder) return;
  for (const wallet of Object.values(wallets)) {
    try {
      const balance = await usdc(ata(wallet));
      const instructions = [];
      if (await read(ata(wallet))) {
        if (balance) instructions.push(createTransferCheckedInstruction(ata(wallet), DEVNET_USDC, ata(funder), wallet.publicKey, balance, 6));
        instructions.push(createCloseAccountInstruction(ata(wallet), funder.publicKey, wallet.publicKey));
      }
      const left = await lamports(wallet);
      if (left) instructions.push(SystemProgram.transfer({ fromPubkey: wallet.publicKey, toPubkey: funder.publicKey, lamports: left }));
      if (instructions.length) await send(instructions, funder, [wallet]);
    } catch (error) { console.log(`# cleanup of ${wallet.publicKey.toBase58()} skipped: ${error.message}`); }
  }
});

test("initialize_escrow: the deployed config holds devnet USDC and the processing wallet, and cannot be initialized again", async t => {
  const deployed = await read(program.programId);
  assert(deployed?.executable, "program is not deployed on this cluster");
  assert(config.mint.equals(DEVNET_USDC));
  assert(config.processor.equals(processor.publicKey));
  const programData = PublicKey.findProgramAddressSync([program.programId.toBuffer()], LOADER)[0];
  await refused(ix("initialize_escrow", { greenroom: runner.publicKey, processor: runner.publicKey }, {
    authority: runner.publicKey, program_data: programData, config: configPda, mint: DEVNET_USDC, system_program,
  }), runner, [], new RegExp(`${configPda.toBase58()}, base: None } already in use`));
  t.diagnostic(`program ${program.programId.toBase58()} · show ${show.toBase58()}`);
});

test("register_band, rename_band, register_venue, create_tour: organizers record their profiles", async () => {
  await send(ix("register_band", { name: "Devnet test band", genre: "Test" }, { authority: band.publicKey, band_profile: bandProfile, system_program }), band);
  await send(ix("rename_band", { name: "Devnet band" }, { authority: band.publicKey, band_profile: bandProfile }), band);
  const lat_e6 = 52_520_000, lng_e6 = 13_405_000, time_zone = timeZoneForVenue(lat_e6, lng_e6);
  assert.equal(time_zone, "Europe/Berlin");
  for (const [wallet, profile, name] of [[venue, venueProfile, "Devnet venue"], [otherVenue, otherProfile, "Second venue"]]) {
    await send(ix("register_venue", { name, city: "Berlin", lat_e6, lng_e6, capacity: 50, time_zone }, { authority: wallet.publicKey, venue_profile: profile, system_program }), wallet);
  }
  await send(ix("create_tour", {
    tour_id: 0, name: "Devnet tour", region: "Europe",
    starts_at: bn(calendar.showStart - 30 * 86_400), ends_at: bn(calendar.showStart + 60 * 86_400),
  }, { band_authority: band.publicKey, band_profile: bandProfile, tour, system_program }), band);
  assert.equal((await account(bandProfile, "BandProfile")).name, "Devnet band");
  assert.equal((await account(venueProfile, "VenueProfile")).time_zone, "Europe/Berlin");
  assert.equal((await account(tour, "Tour")).tour_id, 0);
});

test("propose_show: the band proposes terms with venue-local cutoffs; a price at the 0.01 fee and a late date are refused", async () => {
  await refused(propose(venueProfile, showDate, { price: bn(FEE) }).ix, runner, [band], /Error Code: Terms/);
  await refused(propose(venueProfile, dateIn(30)).ix, runner, [band], /Error Code: Time/);
  const before = await usdc(greenroomTokens);
  await send(propose(venueProfile, showDate).ix, runner, [band]);
  const row = await account(show, "EscrowShow");
  assert.equal(lifecycle(row), "proposed");
  assert.equal(row.capacity, CAPACITY);
  assert.equal(row.price.toString(), PRICE.toString());
  assert.equal(row.booking_cutoff.toNumber(), calendar.bookingCutoff);
  assert.equal(row.target_cutoff.toNumber(), calendar.targetCutoff);
  assert.equal(row.finalize_at.toNumber(), calendar.finalizeAt);
  assert.equal(await usdc(greenroomTokens) - before, FEE);
});

test("accept_show: only the recorded venue can accept, and ticket sales open", async () => {
  const accept = signer => ix("accept_show", { door_staff: door.publicKey }, { venue: signer.publicKey, show, pair_cooldown: pda("cooldown", bandProfile, venueProfile), ...fee(signer) });
  await refused(accept(runner), runner, [], /Error Code: ConstraintHasOne/);
  await send(accept(venue), runner, [venue]);
  const row = await account(show, "EscrowShow");
  assert.equal(lifecycle(row), "onsale");
  assert(row.door_staff.equals(door.publicKey));
});

let declined, pending;
test("expire_show: an unanswered proposal cannot be expired before the venue's response deadline", async () => {
  declined = propose(otherProfile, dateIn(151));
  pending = propose(otherProfile, dateIn(152));
  await send(declined.ix, runner, [band]);
  await send(pending.ix, runner, [band]);
  const row = await account(pending.show, "EscrowShow");
  assert(row.expires_at.toNumber() > Date.now() / 1000);
  await refused(ix("expire_show", {}, { show: pending.show, band: band.publicKey, ...fee(runner), vault: pending.vault, band_tokens: ata(band) }), runner, [], /Error Code: Time/);
});

test("reject_show: the venue declines, the proposal closes and a 14-day pair cooldown blocks new terms", async () => {
  const cooldown = pda("cooldown", bandProfile, otherProfile);
  const proposalFee = Object.fromEntries(Object.entries(fee(otherVenue)).map(([key, value]) => [`proposal.${key}`, value]));
  await send(ix("reject_show", {}, {
    venue: otherVenue.publicKey, "proposal.show": declined.show, "proposal.band": band.publicKey, ...proposalFee,
    "proposal.vault": declined.vault, "proposal.band_tokens": ata(band), pair_cooldown: cooldown, system_program,
  }), runner, [otherVenue]);
  assert.equal(await read(declined.show), null);
  const blocked = (await account(cooldown, "PairCooldown")).blocked_until.toNumber();
  assert(Math.abs(blocked - (Date.now() / 1000 + 14 * 86_400)) < 600, "cooldown is not 14 days");
  await refused(ix("accept_show", { door_staff: door.publicKey }, { venue: otherVenue.publicKey, show: pending.show, pair_cooldown: cooldown, ...fee(otherVenue) }), runner, [otherVenue], /Error Code: Cooldown/);
  await refused(propose(otherProfile, dateIn(153)).ix, runner, [band], /Error Code: Cooldown/);
});

test("buy_ticket: a buyer with no SOL pays USDC; the processing wallet pays the network fee and storage", async t => {
  const feesBefore = await usdc(greenroomTokens);
  const signature = await send(buy(buyer, 1), processor, [buyer]);
  assert.equal(await lamports(buyer), 0, "the buyer was charged SOL");
  assert.equal(await usdc(ata(buyer)), 0n, "the buyer paid more or less than price + 0.01 USDC");
  assert.equal(await usdc(vault), PRICE);
  assert.equal(await usdc(greenroomTokens) - feesBefore, FEE);
  const purchase = await account(pda("ticket", show, buyer.publicKey), "Purchase");
  assert.equal(purchase.entries.length, 1);
  assert.equal((await account(show, "EscrowShow")).sold, 1);
  t.diagnostic(`sponsored purchase ${signature}`);
});

test("check_threshold: refused below the 60% sales target before its deadline", async () => {
  await refused(act("check_threshold"), runner, [], /Error Code: Time/);
});

test("buy_ticket: zero tickets, another six-decimal mint and tickets beyond capacity are refused", async () => {
  await refused(buy(runner, 0), processor, [runner], /Error Code: Quantity/);
  const fake = Keypair.generate();
  await send([
    SystemProgram.createAccount({ fromPubkey: runner.publicKey, newAccountPubkey: fake.publicKey, space: MINT_SIZE, lamports: await patiently(() => connection.getMinimumBalanceForRentExemption(MINT_SIZE)), programId: TOKEN_PROGRAM_ID }),
    createInitializeMint2Instruction(fake.publicKey, 6, runner.publicKey, null),
    createAssociatedTokenAccountIdempotentInstruction(runner.publicKey, ata(runner, fake.publicKey), runner.publicKey, fake.publicKey),
    createMintToInstruction(fake.publicKey, ata(runner, fake.publicKey), runner.publicKey, 1_000_000n),
  ], runner, [fake]);
  await refused(buy(runner, 1, { "fee.fee_source": ata(runner, fake.publicKey) }), processor, [runner], /ConstraintTokenMint/);
  await refused(buy(runner, 1, { "fee.fee_source": ata(runner, fake.publicKey), "fee.mint": fake.publicKey }), processor, [runner], /Constraint/);
  await send(buy(secondBuyer, 1), processor, [secondBuyer]);
  assert.equal((await account(show, "EscrowShow")).sold, CAPACITY);
  await refused(buy(runner, 1), processor, [runner], /Error Code: Quantity/);
});

test("check_threshold: at 60% sold the show becomes Sales Confirmed", async () => {
  await send(act("check_threshold"), runner);
  assert.equal(lifecycle(await account(show, "EscrowShow")), "salesconfirmed");
});

const funding = signer => ix("fund_scan_budget", {}, {
  venue: signer.publicKey, processor: processor.publicKey, show, ...fee(signer), venue_tokens: ata(signer),
  mint: DEVNET_USDC, token_program: TOKEN_PROGRAM_ID, scan_vault: scanVault, system_program,
});
test("fund_scan_budget: only the venue funds capacity x 0.01 USDC, once, sponsored by the processing wallet", async () => {
  await refused(funding(runner), processor, [runner], /Error Code: ConstraintHasOne/);
  const venueBefore = await usdc(ata(venue));
  await send(funding(venue), processor, [venue]);
  assert.equal(await usdc(scanVault), BigInt(CAPACITY) * FEE);
  assert.equal(venueBefore - await usdc(ata(venue)), BigInt(CAPACITY) * FEE + FEE);
  assert((await account(show, "EscrowShow")).scan_budget_funded);
  await refused(funding(venue), processor, [venue], new RegExp(`${scanVault.toBase58()}, base: None } already in use`));
});

test("record_check_in: door scans are refused before 00:00 on the venue-local show date", async () => {
  await refused(ix("record_check_in", { purchase_index: 0, ticket_index: 0 }, {
    door_staff: door.publicKey, processor: processor.publicKey, show, purchase: pda("ticket", show, buyer.publicKey),
    config: configPda, mint: DEVNET_USDC, scan_vault: scanVault, greenroom_tokens: greenroomTokens,
  }), processor, [door], /Error Code: Time/);
});

test("confirm_played: organizers cannot confirm before the show date ends", async () => {
  await refused(ix("confirm_played", {}, { organizer: band.publicKey, show, ...fee(band) }), runner, [band], /Error Code: Time/);
});

test("finalize_show: the outcome cannot be finalized before 00:00 on the third local day", async () => {
  await refused(act("finalize_show"), runner, [], /Error Code: Time/);
});

test("settle_show: payouts are refused until the show is Played", async () => {
  await refused(ix("settle_show", {}, { show, ...fee(runner), vault, band_tokens: ata(band), venue_tokens: ata(venue) }), runner, [], /Error Code: State/);
});

test("cancel_show: one organizer cannot cancel alone; band and venue together cancel before the show date", async t => {
  const cancel = second => ix("cancel_show", {}, { band: band.publicKey, venue: second.publicKey, show, ...fee(runner) });
  await refused(cancel(runner), runner, [band], /Error Code: ConstraintHasOne/);
  t.diagnostic(`mutual cancellation ${await send(cancel(venue), runner, [band, venue])}`);
  assert.equal(lifecycle(await account(show, "EscrowShow")), "cancelled");
});

test("refund_ticket: each purchase is refunded once, minus the 0.01 USDC fee", async () => {
  const refund = wallet => ix("refund_ticket", { purchase_index: 0 }, {
    processor: runner.publicKey, show, purchase: pda("ticket", show, wallet.publicKey), config: configPda, mint: DEVNET_USDC,
    vault, buyer_tokens: ata(wallet), processor_tokens: ata(runner),
  });
  for (const wallet of [buyer, secondBuyer]) {
    const runnerBefore = await usdc(ata(runner));
    await send(refund(wallet), runner);
    assert.equal(await usdc(ata(wallet)), PRICE - FEE);
    assert.equal(await usdc(ata(runner)) - runnerBefore, FEE);
  }
  await refused(refund(buyer), runner, [], /Error Code: DuplicateRefund/);
  const row = await account(show, "EscrowShow");
  assert.equal(row.outstanding.toString(), "0");
  assert.equal(row.collected.toString(), row.disbursed.toString());
  assert.equal(await usdc(vault), 0n);
});

test("close_purchase, close_vault: storage deposits and the unused scan budget go back", async () => {
  const processorBefore = await lamports(processor);
  for (const wallet of [buyer, secondBuyer]) {
    await send(ix("close_purchase", {}, { show, purchase: pda("ticket", show, wallet.publicKey), storage_payer: processor.publicKey, ...fee(runner) }), runner);
    assert.equal(await read(pda("ticket", show, wallet.publicKey)), null);
  }
  const venueBefore = await usdc(ata(venue));
  await send(ix("close_vault", {}, {
    show, band: band.publicKey, ...fee(runner), vault, band_tokens: ata(band), scan_vault: scanVault,
    venue_tokens: ata(venue), scan_rent_payer: processor.publicKey,
  }), runner);
  assert.equal(await read(vault), null);
  assert.equal(await read(scanVault), null);
  assert.equal(await usdc(ata(venue)) - venueBefore, BigInt(CAPACITY) * FEE);
  assert((await account(show, "EscrowShow")).vault_closed);
  assert(await lamports(processor) > processorBefore, "the processing wallet's storage deposits were not returned");
});
