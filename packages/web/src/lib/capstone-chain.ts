import { BN, BorshAccountsCoder, BorshInstructionCoder, type Idl } from "@anchor-lang/core";
import {
  Connection,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  type AccountMeta,
  type BlockhashWithExpiryBlockHeight,
  type VersionedTransaction,
} from "@solana/web3.js";
import { Buffer } from "buffer";
import rawIdl from "@/idl/capstone.json";
import { BASE_PATH, RPC_URL } from "./config";
import { SiteConnection } from "./site-connection";

const idl = rawIdl as Idl;
const accountCoder = new BorshAccountsCoder(idl);
const instructionCoder = new BorshInstructionCoder(idl);

export const capstoneProgramId = new PublicKey(process.env.NEXT_PUBLIC_CAPSTONE_PROGRAM_ID || idl.address);
/** A build that names its own RPC for the escrow (a local validator, say) reads only that one. */
export const capstoneConnection: Connection = process.env.NEXT_PUBLIC_CAPSTONE_RPC_URL
  ? new Connection(process.env.NEXT_PUBLIC_CAPSTONE_RPC_URL, "confirmed")
  : new SiteConnection(RPC_URL);
export const capstoneTokenProgram = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const associatedTokenProgram = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
// A Node build serves the relay itself. A static build at a domain root is the Cloudflare
// Worker for greenroomtours.com, which serves the relay at the same path (src/worker.ts).
// A static build under a base path (GitHub Pages) has no relay unless the build names one.
export const sponsorUrl = process.env.NEXT_PUBLIC_CAPSTONE_SPONSOR_URL ||
  (process.env.NEXT_PUBLIC_STATIC === "1" && BASE_PATH ? "" : `${BASE_PATH}/api/capstone/sponsor`);

export type CapstoneConfig = { mint: PublicKey; greenroom: PublicKey; processor: PublicKey };
export type CapstoneBand = { authority: PublicKey; name: string; genre: string; tours_created: number };
export type CapstoneVenue = {
  authority: PublicKey; name: string; city: string; lat_e6: number; lng_e6: number; capacity: number; time_zone: string;
};
export type CapstoneLifecycle = "proposed" | "on_sale" | "sales_confirmed" | "played" | "cancelled" | "settled";
export type CapstoneShow = {
  tour: PublicKey; band_profile: PublicKey; venue_profile: PublicKey;
  band: PublicKey; venue: PublicKey; door_staff: PublicKey;
  show_date: number; venue_time_zone: string; proposed_at: BN; expires_at: BN;
  booking_cutoff: BN; target_cutoff: BN; online_close: BN; show_start: BN; show_end: BN; finalize_at: BN;
  price: BN; capacity: number; venue_bps: number; sold: number; scanned: number;
  collected: BN; outstanding: BN; disbursed: BN;
  band_confirmed: boolean; venue_confirmed: boolean;
  scan_budget_funded: boolean; scan_remaining: BN; scan_rent_payer: PublicKey;
  vault_closed: boolean; lifecycle: Record<string, unknown>;
};
export type CapstoneShowRow = { publicKey: PublicKey; account: CapstoneShow };
export type CapstonePurchase = {
  show: PublicKey; buyer: PublicKey; storage_payer: PublicKey; total_bought: number;
  entries: { quantity: number; principal: BN; scan_mask: number; refunded: boolean }[];
};
export interface CapstoneWallet {
  publicKey: PublicKey;
  signTransaction<T extends Transaction | VersionedTransaction>(tx: T): Promise<T>;
}
export type ShowAction = "accept_show" | "reject_show" | "expire_show" | "buy_ticket" | "check_threshold" |
  "cancel_show" | "confirm_played" | "record_check_in" | "finalize_show" | "refund_ticket" |
  "settle_show" | "close_vault" | "close_purchase" | "fund_scan_budget";
export type ShowActionArgs = {
  quantity?: number; buyer?: PublicKey; purchaseIndex?: number; ticketIndex?: number;
  doorStaff?: PublicKey; storagePayer?: PublicKey;
};

type AccountAddress = PublicKey | null;
type Accounts = Readonly<Record<string, AccountAddress>>;
type InstructionAccounts = {
  name: string; signer?: boolean; writable?: boolean; optional?: boolean; address?: string; accounts?: InstructionAccounts[];
};

export const bn = (value: string | number | bigint) => new BN(value.toString());
export const u32 = (value: number) => {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32LE(value, 0);
  return bytes;
};
export function pda(...seeds: (string | PublicKey | Uint8Array)[]): PublicKey {
  return PublicKey.findProgramAddressSync(seeds.map((seed) =>
    seed instanceof PublicKey ? seed.toBuffer() : typeof seed === "string" ? Buffer.from(seed) : seed,
  ), capstoneProgramId)[0];
}
export const ata = (mint: PublicKey, owner: PublicKey) =>
  PublicKey.findProgramAddressSync([owner.toBuffer(), capstoneTokenProgram.toBuffer(), mint.toBuffer()], associatedTokenProgram)[0];
export const configPda = () => pda("config");
export const bandPda = (wallet: PublicKey) => pda("band", wallet);
export const venuePda = (wallet: PublicKey) => pda("venue", wallet);
export const tourPda = (band: PublicKey, tourId: number) => pda("tour", band, u32(tourId));
export const showPda = (tour: PublicKey, venue: PublicKey, showDate: number) => pda("show", tour, venue, u32(showDate));
export const purchasePda = (show: PublicKey, buyer: PublicKey) => pda("ticket", show, buyer);
export const vaultPda = (show: PublicKey) => pda("vault", show);
export const scanVaultPda = (show: PublicKey) => pda("scan_budget", show);
export const pairCooldownPda = (band: PublicKey, venue: PublicKey) => pda("cooldown", band, venue);

export function showLifecycle(show: CapstoneShow): CapstoneLifecycle {
  const key = Object.keys(show.lifecycle)[0]?.replace(/_/g, "").toLowerCase();
  const names: CapstoneLifecycle[] = ["proposed", "on_sale", "sales_confirmed", "played", "cancelled", "settled"];
  const state = names.find((name) => name.replace(/_/g, "") === key);
  if (!state) throw new Error("Unrecognized escrow state.");
  return state;
}

async function readAccount<T>(name: string, address: PublicKey, connection: Connection): Promise<T | null> {
  const account = await connection.getAccountInfo(address, "confirmed");
  if (!account) return null;
  if (!account.owner.equals(capstoneProgramId)) throw new Error(`${name} has the wrong program owner.`);
  return accountCoder.decode<T>(name, account.data);
}
export const capstoneConfig = (connection = capstoneConnection) =>
  readAccount<CapstoneConfig>("EscrowConfig", configPda(), connection);
export const capstoneBand = (authority: PublicKey, connection = capstoneConnection) =>
  readAccount<CapstoneBand>("BandProfile", bandPda(authority), connection);
export const capstoneVenue = (authority: PublicKey, connection = capstoneConnection) =>
  readAccount<CapstoneVenue>("VenueProfile", venuePda(authority), connection);
export const capstonePurchase = (show: PublicKey, buyer: PublicKey, connection = capstoneConnection) =>
  readAccount<CapstonePurchase>("Purchase", purchasePda(show, buyer), connection);
export const capstoneShow = (show: PublicKey, connection = capstoneConnection) =>
  readAccount<CapstoneShow>("EscrowShow", show, connection);
export async function capstoneShows(connection = capstoneConnection): Promise<CapstoneShowRow[]> {
  const entries = await connection.getProgramAccounts(capstoneProgramId, {
    commitment: "confirmed",
    filters: [{ memcmp: accountCoder.memcmp("EscrowShow") }],
  });
  return entries.map(({ pubkey, account }) => ({
    publicKey: pubkey,
    account: accountCoder.decode<CapstoneShow>("EscrowShow", account.data),
  })).sort((a, b) => a.account.show_date - b.account.show_date);
}

export const capstoneInstruction = (name: string, args: Record<string, unknown>, accounts: Accounts) =>
  programInstruction({ idl, coder: instructionCoder, programId: capstoneProgramId }, name, args, accounts);

/** Builds an instruction from an IDL: accounts by path, or by name where the path is not given. */
export function programInstruction(
  { idl, coder, programId }: { idl: Idl; coder: BorshInstructionCoder; programId: PublicKey },
  name: string, args: Record<string, unknown>, accounts: Accounts,
): TransactionInstruction {
  const definition = idl.instructions.find((candidate) => candidate.name === name);
  if (!definition) throw new Error(`Unknown escrow action: ${name}.`);
  const keys: AccountMeta[] = [];
  function visit(entries: InstructionAccounts[], prefix = "") {
    for (const entry of entries) {
      const path = prefix + entry.name;
      if (entry.accounts) {
        visit(entry.accounts, path + ".");
        continue;
      }
      const account = Object.hasOwn(accounts, path) ? accounts[path] : accounts[path.replace(/^proposal\./, "")] ?? accounts[entry.name];
      const optionalOmitted = entry.optional && (account === null || account === undefined);
      const pubkey = optionalOmitted ? programId : account ?? (entry.address ? new PublicKey(entry.address) : null);
      if (!pubkey) throw new Error(`Missing account ${path} for ${name}.`);
      keys.push({ pubkey, isSigner: !optionalOmitted && !!entry.signer, isWritable: !optionalOmitted && !!entry.writable });
    }
  }
  visit(definition.accounts as InstructionAccounts[]);
  return new TransactionInstruction({ programId, keys, data: coder.encode(name, args) });
}

export function actionFeeAccounts(config: CapstoneConfig, payer: PublicKey): Accounts {
  const payerAta = ata(config.mint, payer);
  const recipientAta = ata(config.mint, config.greenroom);
  if (payerAta.equals(recipientAta)) {
    throw new Error("Use a fee-paying wallet separate from Greenroom’s fee recipient.");
  }
  return {
    "fee.fee_payer": payer, "fee.config": configPda(), "fee.mint": config.mint,
    "fee.fee_source": payerAta, "fee.fee_destination": recipientAta, "fee.token_program": capstoneTokenProgram,
  };
}

function requireAccount(value: PublicKey | undefined, label: string): PublicKey {
  if (!value) throw new Error(`Enter ${label}.`);
  return value;
}
function whole(value: number | undefined, max: number, label: string): number {
  if (value === undefined || !Number.isInteger(value) || value < 0 || value > max) {
    throw new Error(`Enter a valid ${label}.`);
  }
  return value;
}

export function buildShowAction(
  config: CapstoneConfig, row: CapstoneShowRow, wallet: PublicKey, action: ShowAction, args: ShowActionArgs = {},
): TransactionInstruction {
  const { publicKey: show, account } = row;
  const { band, venue } = account;
  const bandTokens = ata(config.mint, band);
  const venueTokens = ata(config.mint, venue);
  const vault = vaultPda(show);
  const scanVault = scanVaultPda(show);
  const pairCooldown = pairCooldownPda(account.band_profile, account.venue_profile);
  const buyer = args.buyer ?? wallet;
  const purchase = purchasePda(show, buyer);
  const fee = () => actionFeeAccounts(config, wallet);
  const base = { show, config: configPda(), mint: config.mint, token_program: capstoneTokenProgram };
  switch (action) {
    case "accept_show":
      return capstoneInstruction(action, { door_staff: requireAccount(args.doorStaff, "the door staff wallet") },
        { ...fee(), venue, show, pair_cooldown: pairCooldown });
    case "reject_show":
      return capstoneInstruction(action, {}, { ...fee(), venue, show, band, vault, band_tokens: bandTokens, pair_cooldown: pairCooldown });
    case "expire_show":
      return capstoneInstruction(action, {}, { ...fee(), show, band, vault, band_tokens: bandTokens });
    case "buy_ticket":
      return capstoneInstruction(action, { quantity: whole(args.quantity, 10, "ticket quantity") },
        { ...fee(), show, buyer: wallet, processor: config.processor, vault, purchase: purchasePda(show, wallet) });
    case "check_threshold":
    case "finalize_show":
      return capstoneInstruction(action, {}, { ...fee(), show });
    case "cancel_show":
      return capstoneInstruction(action, {}, { ...fee(), band, venue, show });
    case "confirm_played":
      return capstoneInstruction(action, {}, { ...fee(), show, organizer: wallet });
    case "record_check_in":
      return capstoneInstruction(action, {
        purchase_index: whole(args.purchaseIndex, 255, "purchase index"),
        ticket_index: whole(args.ticketIndex, 65535, "ticket index"),
      }, { ...base, door_staff: account.door_staff, processor: config.processor, purchase, scan_vault: scanVault,
        greenroom_tokens: ata(config.mint, config.greenroom) });
    case "refund_ticket":
      return capstoneInstruction(action, { purchase_index: whole(args.purchaseIndex, 255, "purchase index") },
        { ...base, processor: wallet, purchase, vault, buyer_tokens: ata(config.mint, buyer), processor_tokens: ata(config.mint, wallet) });
    case "settle_show":
      return capstoneInstruction(action, {}, { ...fee(), show, vault, band_tokens: bandTokens, venue_tokens: venueTokens });
    case "close_vault":
      return capstoneInstruction(action, {}, { ...fee(), show, vault, band, band_tokens: bandTokens,
        scan_vault: account.scan_budget_funded ? scanVault : null,
        venue_tokens: account.scan_budget_funded ? venueTokens : null,
        scan_rent_payer: account.scan_budget_funded ? account.scan_rent_payer : null });
    case "close_purchase":
      return capstoneInstruction(action, {}, { ...fee(), show, purchase, storage_payer: requireAccount(args.storagePayer, "the storage payer") });
    case "fund_scan_budget":
      return capstoneInstruction(action, {}, { ...base, ...fee(), venue, processor: config.processor, venue_tokens: venueTokens, scan_vault: scanVault });
  }
}

export function makeAtaInstruction(payer: PublicKey, mint: PublicKey, owner: PublicKey): TransactionInstruction {
  return new TransactionInstruction({
    programId: associatedTokenProgram,
    data: Buffer.from([1]),
    keys: [
      { pubkey: payer, isSigner: true, isWritable: true },
      { pubkey: ata(mint, owner), isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: false, isWritable: false },
      { pubkey: mint, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: capstoneTokenProgram, isSigner: false, isWritable: false },
    ],
  });
}

export async function prepareCapstone(
  wallet: CapstoneWallet, instructions: TransactionInstruction | TransactionInstruction[],
  feePayer = wallet.publicKey, connection = capstoneConnection,
): Promise<{ transaction: Transaction; expiry: BlockhashWithExpiryBlockHeight }> {
  const expiry = await connection.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer, ...expiry });
  tx.add(...(Array.isArray(instructions) ? instructions : [instructions]));
  return { transaction: await wallet.signTransaction(tx), expiry };
}
export const encodePartial = (tx: Transaction) => tx.serialize({ requireAllSignatures: false }).toString("base64");
export function decodePartial(value: string): Transaction {
  if (value.length > 2000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
    throw new Error("Invalid cancellation transaction data.");
  }
  return Transaction.from(Buffer.from(value, "base64"));
}
async function confirmSignature(connection: Connection, signature: string, expiry: BlockhashWithExpiryBlockHeight): Promise<string> {
  const result = await connection.confirmTransaction({ signature, ...expiry }, "confirmed");
  if (result.value.err) throw new Error(`Escrow transaction failed: ${JSON.stringify(result.value.err)}`);
  return signature;
}
export async function sendCapstone(
  wallet: CapstoneWallet, instructions: TransactionInstruction | TransactionInstruction[], connection = capstoneConnection,
): Promise<string> {
  const { transaction, expiry } = await prepareCapstone(wallet, instructions, wallet.publicKey, connection);
  const signature = await connection.sendRawTransaction(transaction.serialize(), { preflightCommitment: "confirmed" });
  return confirmSignature(connection, signature, expiry);
}

export async function sendShowAction(
  wallet: CapstoneWallet, config: CapstoneConfig, row: CapstoneShowRow, action: ShowAction,
  args: ShowActionArgs = {}, connection = capstoneConnection,
): Promise<string> {
  const ix = buildShowAction(config, row, wallet.publicKey, action, args);
  if (action === "buy_ticket" || action === "record_check_in" || action === "fund_scan_budget") {
    const { transaction, expiry } = await prepareCapstone(wallet, ix, config.processor, connection);
    if (wallet.publicKey.equals(config.processor) && transaction.verifySignatures()) {
      const signature = await connection.sendRawTransaction(transaction.serialize(), { preflightCommitment: "confirmed" });
      return confirmSignature(connection, signature, expiry);
    }
    if (!sponsorUrl) throw new Error("Sponsored checkout and check-in are unavailable on this build.");
    const response = await fetch(sponsorUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ transaction: encodePartial(transaction) }),
    });
    let outcome: { signature?: string; error?: string };
    try {
      outcome = await response.json() as typeof outcome;
    } catch {
      throw new Error("The sponsored transaction service is unavailable.");
    }
    if (!response.ok || !outcome.signature) throw new Error(outcome.error ?? "The sponsored transaction was refused.");
    return confirmSignature(connection, outcome.signature, expiry);
  }

  const { band, venue, scan_budget_funded } = row.account;
  let recipients: PublicKey[] = [];
  switch (action) {
    case "expire_show": case "reject_show": recipients = [band]; break;
    case "close_vault": recipients = scan_budget_funded ? [band, venue] : [band]; break;
    case "settle_show": recipients = [band, venue]; break;
    case "refund_ticket": recipients = [args.buyer ?? wallet.publicKey, wallet.publicKey]; break;
  }
  const unique = [...new Map(recipients.map((owner) => [owner.toBase58(), owner])).values()];
  const accounts = unique.length
    ? await connection.getMultipleAccountsInfo(unique.map((owner) => ata(config.mint, owner)), "confirmed")
    : [];
  const create = unique.flatMap((owner, index) => accounts[index] ? [] : [makeAtaInstruction(wallet.publicKey, config.mint, owner)]);
  return sendCapstone(wallet, [...create, ix], connection);
}

export function verifyCancelTransaction(config: CapstoneConfig, row: CapstoneShowRow, tx: Transaction): void {
  const payer = tx.feePayer;
  const { band, venue } = row.account;
  if (!payer || !tx.recentBlockhash || (!payer.equals(band) && !payer.equals(venue)) || tx.instructions.length !== 1) {
    throw new Error("The cancellation transaction has an unexpected fee payer or action.");
  }
  const expected = buildShowAction(config, row, payer, "cancel_show");
  // Compare compiled messages to account for Solana unifying flags on repeated accounts.
  const allowed = new Transaction({ feePayer: payer, blockhash: tx.recentBlockhash, lastValidBlockHeight: 0 }).add(expected);
  if (!tx.serializeMessage().equals(allowed.serializeMessage()) || !tx.verifySignatures(false)) {
    throw new Error("The signed payload does not match this show’s cancellation terms.");
  }
  const signedByPayer = tx.signatures.some(({ publicKey, signature }) => publicKey.equals(payer) && signature !== null);
  if (!signedByPayer) throw new Error("The organizer who pays the fee must sign the cancellation first.");
}

export async function finishCancelTransaction(
  config: CapstoneConfig, row: CapstoneShowRow, wallet: CapstoneWallet, tx: Transaction, connection = capstoneConnection,
): Promise<string> {
  verifyCancelTransaction(config, row, tx);
  if ((!wallet.publicKey.equals(row.account.band) && !wallet.publicKey.equals(row.account.venue)) || wallet.publicKey.equals(tx.feePayer!)) {
    throw new Error("The other named organizer must sign this cancellation.");
  }
  if (!(await connection.isBlockhashValid(tx.recentBlockhash!, { commitment: "confirmed" })).value) {
    throw new Error("This cancellation request expired. Ask the other organizer to send a new one.");
  }
  const signed = await wallet.signTransaction(tx);
  const signature = await connection.sendRawTransaction(signed.serialize(), { preflightCommitment: "confirmed" });
  // This wallet imported a partial transaction, so the exact last valid height is unknown.
  for (let attempt = 0; attempt < 30; attempt++) {
    const status = (await connection.getSignatureStatuses([signature])).value[0];
    if (status?.err) throw new Error(`Cancellation failed: ${JSON.stringify(status.err)}`);
    if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") return signature;
    await new Promise((resolve) => setTimeout(resolve, 750));
  }
  throw new Error(`Cancellation submitted. Check confirmation before retrying: ${signature}`);
}
