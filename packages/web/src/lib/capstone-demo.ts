/**
 * The capstone "Play" demo: one show, run end to end on Solana devnet with real transactions.
 *
 * The presenter's wallet approves one transaction that funds four temporary wallets made in the
 * browser (band, venue and two fans). Those wallets then sign every step themselves: profiles,
 * the proposal, acceptance, two sponsored ticket purchases (the fans hold no SOL), the sales
 * target, scan-budget funding, a mutual cancellation, refunds and cleanup. At the end everything
 * left in the temporary wallets goes back to the presenter. Steps that need the show date
 * (door scans, confirmations, payouts) cannot run on devnet before then and are shown as locked.
 *
 * The temporary keys are kept in this browser's storage until their funds are returned, so a run
 * that stops halfway can still be swept back.
 */
import { utils } from "@anchor-lang/core";
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";
import { Buffer } from "buffer";
import rawIdl from "@/idl/capstone.json";
import { prepareCalendar, timeZoneForVenue } from "@/components/CapstoneCalendar";
import { tempWallets } from "./temp-wallets";
import {
  actionFeeAccounts, ata, bn, buildShowAction, capstoneConfig, capstoneInstruction, capstonePurchase, capstoneShow,
  capstoneTokenProgram, encodePartial, makeAtaInstruction, pda, showLifecycle, sponsorUrl, u32,
  type CapstoneConfig, type CapstoneLifecycle, type CapstoneShow, type CapstoneShowRow, type CapstoneWallet,
} from "./capstone-chain";
import { RELAY_PATH, RPC_URL } from "./config";
import { fetchWithin } from "./fetch-within";

export const DEMO_PRICE = 1_000_000n; // 1.00 USDC
export const DEMO_CAPACITY = 5;
export const DEMO_TARGET = Math.ceil(DEMO_CAPACITY * 0.6); // 3 tickets
const FEE = 10_000n;
const FUNDING = {
  bandLamports: 40_000_000, // profiles, tour, show and vault storage, plus network fees
  venueLamports: 20_000_000,
  band: 100_000n, // six 0.01 USDC action fees, with room to spare
  venue: 100_000n, // acceptance fee, the 0.05 USDC scan budget and its fee
  fanA: 2n * DEMO_PRICE + FEE, // two tickets
  fanB: DEMO_PRICE + FEE, // one ticket
};
export const DEMO_NEEDS = {
  lamports: 100_000_000, // 0.1 SOL
  usdc: FUNDING.band + FUNDING.venue + FUNDING.fanA + FUNDING.fanB + 30_000n, // 3.25 USDC
};
const STORE = "greenroom-capstone-demo";
const USDC_DECIMALS = 6;

export type DemoRole = "band" | "venue" | "fanA" | "fanB";
export type DemoKeys = Record<DemoRole, Keypair>;
export type DemoStepId =
  | "fund" | "band" | "venue" | "tour" | "propose" | "accept" | "buyA" | "buyB"
  | "target" | "scan" | "locked" | "cancel" | "refund" | "cleanup" | "return";
export type DemoStatus = "waiting" | "running" | "done" | "locked" | "failed";
export type DemoStep = {
  id: DemoStepId; title: string; who: string; explain: string;
  status: DemoStatus; detail?: string; signature?: string;
};
export type DemoSnapshot = {
  show: string; state: CapstoneLifecycle; sold: number; capacity: number; target: number;
  held: bigint; scanBudget: bigint; showDate: number; timeZone: string;
};
export type DemoReport = {
  step(id: DemoStepId, patch: Partial<DemoStep>): void;
  show(snapshot: DemoSnapshot): void;
  wallets(addresses: Record<DemoRole, string>): void;
  /** The wallet is asked to approve ("again": the first approval came too late to count); null once it answered. */
  approve(ask: "first" | "again" | null): void;
  /** The approval is there, and the money is on its way. */
  sending(): void;
};

export const DEMO_PLAN: Omit<DemoStep, "status">[] = [
  { id: "fund", title: "Fund the cast", who: "Your wallet",
    explain: "You approve one transaction. It gives a temporary band, venue and two fans a little devnet SOL and USDC." },
  { id: "band", title: "Band signs up", who: "Band", explain: "The band registers its profile on-chain." },
  { id: "venue", title: "Venue signs up", who: "Venue",
    explain: "A Berlin venue registers. Its coordinates set its time zone, Europe/Berlin." },
  { id: "tour", title: "Band plans a tour", who: "Band", explain: "The tour sets the dates the band can be booked." },
  { id: "propose", title: "Band proposes a show", who: "Band",
    explain: "Five tickets at 1.00 USDC, about five months ahead. The program checks the booking cutoff in Berlin time." },
  { id: "accept", title: "Venue accepts", who: "Venue", explain: "The terms are locked and ticket sales open." },
  { id: "buyA", title: "Fan 1 buys two tickets", who: "Fan 1",
    explain: "2.00 USDC goes into the show's escrow vault, plus the 0.01 USDC fee. Greenroom pays the network fee: the fan has no SOL." },
  { id: "buyB", title: "Fan 2 buys one ticket", who: "Fan 2", explain: "Three of five tickets are now sold." },
  { id: "target", title: "Sales target reached", who: "Band",
    explain: "60% of capacity, rounded up, is three tickets. The show is confirmed, and the money stays in escrow." },
  { id: "scan", title: "Venue funds door scans", who: "Venue",
    explain: "The venue prepays 0.01 USDC per ticket of capacity for check-ins at the door." },
  { id: "locked", title: "Show night and payouts", who: "Door staff, band and venue",
    explain: "Check-ins, confirmations and payouts open on the show date, which devnet cannot reach yet. The recorded test suite covers them." },
  { id: "cancel", title: "Band and venue cancel together", who: "Band + venue",
    explain: "For the demo, both organizers sign one cancellation so every fan gets their money back." },
  { id: "refund", title: "Fans are refunded", who: "Anyone",
    explain: "Each purchase comes back from escrow, minus the fixed 0.01 USDC fee." },
  { id: "cleanup", title: "Escrow closes", who: "Anyone",
    explain: "Purchase records and the vault close. The unused scan budget returns to the venue." },
  { id: "return", title: "Return what's left", who: "Temporary wallets",
    explain: "All remaining SOL and USDC goes back to your wallet." },
];

/** Whether a wallet's USDC is enough for what the page is about to do. */
export type Usdc = "enough" | "missing" | "unknown";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const usdc = (value: bigint) => `${(Number(value) / 1e6).toFixed(2)} USDC`;
const errors = new Map((rawIdl as { errors?: { code: number; msg?: string; name: string }[] }).errors?.map((e) => [e.code, e.msg || e.name]) ?? []);

export const PUBLIC_RPC = process.env.NEXT_PUBLIC_CAPSTONE_RPC_URL || RPC_URL;

const GAP_MS = 90; // public devnet allows about 100 requests per 10 seconds per address
/** Nobody answered for this long: whoever asked says so, instead of leaving the visitor in front of a still page. */
const PATIENCE_MS = 20_000;
/** One request gets this long. A send that took longer may still have landed: the same bytes again do no harm. */
const ANSWER_MS = 8_000;
const BUSY = "Solana devnet is busy right now. Wait a minute, then try again.";
const isBusy = (error: unknown) => /429|Too many requests|rate limit|timeout|fetch|network|Minimum context slot|ECONNRESET|socket/i.test(message(error));

/**
 * Two ways to devnet: the site's relay, and the public endpoint while the relay is missing or busy. One that says
 * "too many requests" is left alone for as long as it asks, because knocking again only makes it wait longer.
 */
function twoWayFetch(relay: string): typeof fetch {
  let ways = [relay, PUBLIC_RPC].filter(Boolean).map((url) => ({ url, nextAt: 0, restUntil: 0 }));
  return async (_input, init) => {
    const began = Date.now();
    let response: Response | null = null, problem: unknown;
    for (;;) {
      const now = Date.now(), way = ways.find(({ restUntil }) => restUntil <= now);
      const wait = way ? 0 : Math.min(...ways.map(({ restUntil }) => restUntil)) - now;
      if (now + wait - began > PATIENCE_MS) {
        if (response) return response;
        throw problem;
      }
      if (!way) {
        await sleep(wait);
        continue;
      }
      const start = Math.max(now, way.nextAt);
      way.nextAt = start + GAP_MS;
      if (start > now) await sleep(start - now);
      try {
        response = await fetchWithin(way.url, init, ANSWER_MS);
      } catch (error) {
        problem = error;
        way.restUntil = Date.now() + 2_000;
        continue;
      }
      if (way.url === relay && [403, 404, 405, 503].includes(response.status)) {
        ways = ways.filter((other) => other !== way); // this build has no relay
        continue;
      }
      if (response.status !== 429 && response.status < 500) return response;
      // the public endpoint asks for ten seconds, in a header that other sites cannot read
      way.restUntil = Date.now() + (Number(response.headers.get("retry-after")) || (way.url === relay ? 3 : 10)) * 1_000;
    }
  };
}

let shared: Connection | null = null;
/** One for the whole page, so that it remembers which way is busy. */
export function demoConnection(): Connection {
  if (shared) return shared;
  const relay = RELAY_PATH && typeof window !== "undefined" ? new URL(RELAY_PATH, window.location.origin).href : "";
  const connection = new Connection(relay || PUBLIC_RPC, {
    commitment: "confirmed", disableRetryOnRateLimit: true, fetch: twoWayFetch(relay),
  });
  if (typeof window !== "undefined") shared = connection;
  return connection;
}

const configs = new WeakMap<Connection, CapstoneConfig>();
/** The escrow config. It never changes, so it is read once: Play must get to the wallet's window quickly. */
async function readConfig(connection: Connection): Promise<CapstoneConfig | null> {
  const known = configs.get(connection);
  if (known) return known;
  try {
    const config = await capstoneConfig(connection);
    if (config) configs.set(connection, config);
    return config;
  } catch (error) {
    throw new Error(isBusy(error) ? BUSY : message(error));
  }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function describe(err: unknown): string {
  const custom = (err as { InstructionError?: [number, { Custom?: number }] })?.InstructionError?.[1]?.Custom;
  if (typeof custom === "number" && errors.has(custom)) return `The program refused this step: ${errors.get(custom)}.`;
  return `The transaction failed: ${JSON.stringify(err)}`;
}

/** Preflight failures that a lagging RPC node causes. The transaction was not sent, so a fresh one is safe. */
const lagging = (error: unknown) =>
  /Blockhash not found|expired before confirmation|Attempt to debit an account|AccountNotFound|AccountNotInitialized|could not find account|0xbc4|refused this action/i
    .test(message(error));

export function transferChecked(source: PublicKey, mint: PublicKey, destination: PublicKey, owner: PublicKey, amount: bigint) {
  const data = Buffer.alloc(10);
  data.writeUInt8(12, 0);
  data.writeBigUInt64LE(amount, 1);
  data.writeUInt8(USDC_DECIMALS, 9);
  return new TransactionInstruction({
    programId: capstoneTokenProgram, data,
    keys: [
      { pubkey: source, isSigner: false, isWritable: true },
      { pubkey: mint, isSigner: false, isWritable: false },
      { pubkey: destination, isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: true, isWritable: false },
    ],
  });
}

export function closeTokenAccount(account: PublicKey, destination: PublicKey, owner: PublicKey) {
  return new TransactionInstruction({
    programId: capstoneTokenProgram, data: Buffer.from([9]),
    keys: [
      { pubkey: account, isSigner: false, isWritable: true },
      { pubkey: destination, isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: true, isWritable: false },
    ],
  });
}

/** Blocks past a transaction's last one before it counts as gone, so a node that lags behind cannot fool the page. */
const SPARE_BLOCKS = 12;
/** A transaction is in or gone long before this. If devnet itself stands still, the page says so and keeps the keys. */
const GIVE_UP_MS = 180_000;

class Chain {
  private lastSlot = 0;
  constructor(readonly connection: Connection, readonly config: CapstoneConfig) {}

  async patiently<T>(call: () => Promise<T>): Promise<T> {
    for (let attempt = 0, began = Date.now(); ; attempt++) {
      try {
        return await call();
      } catch (error) {
        if (!isBusy(error)) throw error;
        if (attempt >= 30 || Date.now() - began > 45_000) throw new Error(BUSY);
        await sleep(500);
      }
    }
  }

  blockhash() {
    return this.patiently(() => this.connection.getLatestBlockhash({ commitment: "confirmed", minContextSlot: this.lastSlot }));
  }

  /** Resending identical bytes is harmless, so network errors retry the same transaction. */
  async submit(raw: Buffer | Uint8Array): Promise<string> {
    try {
      return await this.patiently(() => this.connection.sendRawTransaction(raw, {
        preflightCommitment: "confirmed", minContextSlot: this.lastSlot, maxRetries: 3,
      }));
    } catch (error) {
      // an earlier try landed although its answer got lost: its signature is the first one in the bytes
      if (/already been processed/i.test(message(error))) return utils.bytes.bs58.encode(raw.subarray(1, 65));
      throw error;
    }
  }

  /** It can never land any more, and it did not: the chain is past its last block by a few, and does not know it. */
  private async tooLate(signature: string, lastValidBlockHeight: number): Promise<boolean> {
    if (await this.patiently(() => this.connection.getBlockHeight("confirmed")) <= lastValidBlockHeight + SPARE_BLOCKS) return false;
    const { value: [known] } = await this.patiently(() => this.connection.getSignatureStatuses([signature], { searchTransactionHistory: true }));
    return !known;
  }

  /**
   * Sends what the wallet signed. Null: the approval came too late and the money did not move, so the wallet can be
   * asked again. `arrived` looks for the money itself: a lost answer must never be taken for a lost transaction.
   */
  async land(raw: Buffer | Uint8Array, lastValidBlockHeight: number, arrived: () => Promise<boolean>): Promise<string | null> {
    const signature = utils.bytes.bs58.encode(raw.subarray(1, 65)); // the first one in the bytes
    for (const began = Date.now(); Date.now() - began < GIVE_UP_MS;) {
      try {
        return await this.confirm(await this.submit(raw), lastValidBlockHeight);
      } catch (error) {
        if (!/Blockhash not found|expired before confirmation/i.test(message(error))) throw error;
        // too old, or too new for the node that was asked; or an earlier try landed and only its answer got lost
        if (await arrived()) return signature;
        if (await this.tooLate(signature, lastValidBlockHeight)) return await arrived() ? signature : null;
        await sleep(1000);
      }
    }
    throw new Error(BUSY);
  }

  async confirm(signature: string, lastValidBlockHeight: number): Promise<string> {
    const began = Date.now();
    for (let poll = 0; Date.now() - began < GIVE_UP_MS; poll++) {
      const { value: [status] } = await this.patiently(() => this.connection.getSignatureStatuses([signature]));
      if (status?.err) throw new Error(describe(status.err));
      if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") {
        this.lastSlot = Math.max(this.lastSlot, status.slot);
        return signature;
      }
      if (!status && poll % 8 === 7 && await this.tooLate(signature, lastValidBlockHeight)) {
        throw new Error(`${signature} expired before confirmation`);
      }
      await sleep(700);
    }
    throw new Error(BUSY);
  }

  /** Signs with every keypair (the first pays the network fee) and waits for confirmation. */
  async send(instructions: TransactionInstruction[], signers: Keypair[]): Promise<string> {
    for (let attempt = 0; ; attempt++) {
      const { blockhash, lastValidBlockHeight } = await this.blockhash();
      const tx = new Transaction({ feePayer: signers[0].publicKey, blockhash, lastValidBlockHeight }).add(...instructions);
      tx.sign(...signers);
      try {
        return await this.confirm(await this.submit(tx.serialize()), lastValidBlockHeight);
      } catch (error) {
        if (attempt >= 3 || !lagging(error)) throw error;
        await sleep(1000);
      }
    }
  }

  /** Greenroom's processing wallet co-signs and pays the network fee through the site's relay. */
  async sponsored(instruction: TransactionInstruction, signer: Keypair, landed: () => Promise<boolean>): Promise<string | undefined> {
    if (!sponsorUrl) throw new Error("This build has no sponsor relay.");
    for (let attempt = 0; ; attempt++) {
      const { blockhash, lastValidBlockHeight } = await this.blockhash();
      const tx = new Transaction({ feePayer: this.config.processor, blockhash, lastValidBlockHeight }).add(instruction);
      tx.partialSign(signer);
      try {
        const response = await fetchWithin(sponsorUrl, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ transaction: encodePartial(tx) }),
        }, 30_000);
        const outcome = await response.json().catch(() => ({})) as { signature?: string; error?: string };
        if (!response.ok || !outcome.signature) throw new Error(outcome.error ?? "The sponsor relay is unavailable.");
        return await this.confirm(outcome.signature, lastValidBlockHeight);
      } catch (error) {
        if (await landed()) return undefined;
        if (attempt >= 3 || !lagging(error)) throw isBusy(error) ? new Error(BUSY) : error;
        await sleep(1500);
      }
    }
  }

  /** Reads the show until it reflects the last step (a lagging node can return an older copy). */
  async show(address: PublicKey, ready: (show: CapstoneShow) => boolean): Promise<CapstoneShowRow> {
    for (let attempt = 0; attempt < 40; attempt++) {
      const account = await this.patiently(() => capstoneShow(address, this.connection));
      if (account && ready(account)) return { publicKey: address, account };
      await sleep(600);
    }
    throw new Error("The show account did not update in time. Devnet may be slow; try again.");
  }

  async tokenBalance(account: PublicKey): Promise<bigint> {
    const info = await this.patiently(() => this.connection.getAccountInfo(account, { commitment: "confirmed", minContextSlot: this.lastSlot }));
    return info && info.data.length >= 72 ? Buffer.from(info.data).readBigUInt64LE(64) : 0n;
  }

  lamports(owner: PublicKey) {
    return this.patiently(() => this.connection.getBalance(owner, { commitment: "confirmed", minContextSlot: this.lastSlot }));
  }
}

function snapshot(row: CapstoneShowRow): DemoSnapshot {
  const { account } = row;
  return {
    show: row.publicKey.toBase58(), state: showLifecycle(account), sold: account.sold, capacity: account.capacity,
    target: Math.ceil(account.capacity * 0.6), held: BigInt(account.outstanding.toString()),
    scanBudget: BigInt(account.scan_remaining.toString()), showDate: account.show_date, timeZone: account.venue_time_zone,
  };
}

function localTime(seconds: { toString(): string }, zone: string) {
  return new Intl.DateTimeFormat("en-GB", { timeZone: zone, dateStyle: "medium", timeStyle: "short" })
    .format(new Date(Number(seconds.toString()) * 1000));
}

function localDate(seconds: { toString(): string }, zone: string) {
  return new Intl.DateTimeFormat("en-GB", { timeZone: zone, dateStyle: "long" }).format(new Date(Number(seconds.toString()) * 1000));
}

function dateIn(days: number): number {
  const day = new Date(Date.now() + days * 86_400_000);
  return day.getUTCFullYear() * 10000 + (day.getUTCMonth() + 1) * 100 + day.getUTCDate();
}

const roles: DemoRole[] = ["band", "venue", "fanA", "fanB"];

const stopped = tempWallets<{ presenter: string; keys: Record<DemoRole, number[]> }>(STORE);

/** Previous runs left temporary wallets funded for this presenter. */
export const hasLeftovers = async (presenter: PublicKey) => (await stopped.of(presenter.toBase58())).length > 0;

/**
 * Moves every USDC and SOL balance of the temporary wallets back to the presenter and closes their token accounts.
 * The band pays the network fee when it can; otherwise the presenter does, with one more approval.
 */
async function sweep(chain: Chain, presenter: CapstoneWallet, keys: DemoKeys): Promise<string | undefined> {
  const { mint } = chain.config;
  const home = ata(mint, presenter.publicKey);
  const instructions: TransactionInstruction[] = [];
  const signers = new Map<string, Keypair>();
  const accounts = await chain.patiently(() => chain.connection.getMultipleAccountsInfo(roles.map((role) => ata(mint, keys[role].publicKey)), "confirmed"));
  roles.forEach((role, index) => {
    const info = accounts[index];
    if (!info) return;
    const owner = keys[role];
    const amount = info.data.length >= 72 ? Buffer.from(info.data).readBigUInt64LE(64) : 0n;
    if (amount > 0n) instructions.push(transferChecked(ata(mint, owner.publicKey), mint, home, owner.publicKey, amount));
    instructions.push(closeTokenAccount(ata(mint, owner.publicKey), presenter.publicKey, owner.publicKey));
    signers.set(owner.publicKey.toBase58(), owner);
  });
  const sol = await Promise.all(roles.map((role) => chain.lamports(keys[role].publicKey)));
  const bandPays = sol[0] > 1_000_000;
  roles.forEach((role, index) => {
    if (index === 0 && bandPays) return; // the band's SOL moves last, minus the fee
    if (sol[index] > 0) {
      instructions.push(SystemProgram.transfer({ fromPubkey: keys[role].publicKey, toPubkey: presenter.publicKey, lamports: sol[index] }));
      signers.set(keys[role].publicKey.toBase58(), keys[role]);
    }
  });
  if (bandPays) signers.set(keys.band.publicKey.toBase58(), keys.band);
  if (!instructions.length && !bandPays) return undefined;

  const { blockhash, lastValidBlockHeight } = await chain.blockhash();
  if (bandPays) {
    const fee = 5000 * signers.size;
    const tx = new Transaction({ feePayer: keys.band.publicKey, blockhash, lastValidBlockHeight }).add(
      ...instructions,
      SystemProgram.transfer({ fromPubkey: keys.band.publicKey, toPubkey: presenter.publicKey, lamports: sol[0] - fee }),
    );
    tx.sign(keys.band, ...[...signers.values()].filter((key) => !key.publicKey.equals(keys.band.publicKey)));
    return chain.confirm(await chain.submit(tx.serialize()), lastValidBlockHeight);
  }
  const tx = new Transaction({ feePayer: presenter.publicKey, blockhash, lastValidBlockHeight }).add(...instructions);
  if (signers.size) tx.partialSign(...signers.values());
  const signed = await presenter.signTransaction(tx);
  return chain.confirm(await chain.submit(signed.serialize()), lastValidBlockHeight);
}

/** Returns the leftover funds of every stopped run to the presenter. `waiting`: an empty one may still receive its money. */
export async function returnLeftovers(presenter: CapstoneWallet, connection = demoConnection()): Promise<{ signature?: string; waiting: boolean }> {
  const runs = await stopped.of(presenter.publicKey.toBase58());
  if (!runs.length) return { waiting: false };
  const config = await readConfig(connection);
  if (!config) throw new Error("The escrow program is not initialized on this network.");
  let signature: string | undefined, waiting = false;
  for (const [run, saved] of runs) {
    const wallets = Object.fromEntries(roles.map((role) => [role, Keypair.fromSecretKey(Uint8Array.from(saved.keys[role]))])) as DemoKeys;
    const release = stopped.hold(run); // so nobody returns it twice
    try {
      const returned = await sweep(new Chain(connection, config), presenter, wallets);
      if (returned || !stopped.mayStillArrive(saved)) stopped.drop(run);
      else waiting = true;
      signature = returned ?? signature;
    } finally {
      await release();
    }
  }
  return { signature, waiting };
}

/** What keeps this wallet from starting the demo (null: nothing), and whether its USDC is enough. */
export async function fundingProblem(presenter: PublicKey, connection = demoConnection()): Promise<{ problem: string | null; usdc: Usdc }> {
  const config = await readConfig(connection);
  if (!config) return { problem: "The escrow program is not initialized on this network.", usdc: "unknown" };
  const chain = new Chain(connection, config);
  const [lamports, tokens] = await Promise.all([chain.lamports(presenter), chain.tokenBalance(ata(config.mint, presenter))]);
  const missing: string[] = [];
  if (lamports < DEMO_NEEDS.lamports) missing.push(`${(DEMO_NEEDS.lamports / LAMPORTS_PER_SOL).toFixed(2)} devnet SOL (it has ${(lamports / LAMPORTS_PER_SOL).toFixed(3)})`);
  if (tokens < DEMO_NEEDS.usdc) missing.push(`${usdc(DEMO_NEEDS.usdc)} on devnet (it has ${usdc(tokens)})`);
  return { problem: missing.length ? `This wallet needs at least ${missing.join(" and ")}.` : null, usdc: tokens < DEMO_NEEDS.usdc ? "missing" : "enough" };
}

/** Runs the whole show. Throws on the first failed step; leftover funds can then be returned with returnLeftovers. */
export async function runDemo(presenter: CapstoneWallet, report: DemoReport, connection = demoConnection()): Promise<void> {
  const keys: DemoKeys = { band: Keypair.generate(), venue: Keypair.generate(), fanA: Keypair.generate(), fanB: Keypair.generate() };
  const release = stopped.hold(keys.band.publicKey.toBase58());
  try {
    await playShow(presenter, report, connection, keys);
  } finally {
    await release();
  }
}

async function playShow(presenter: CapstoneWallet, report: DemoReport, connection: Connection, keys: DemoKeys): Promise<void> {
  const config = await readConfig(connection);
  if (!config) throw new Error("The escrow program is not initialized on this network.");
  const chain = new Chain(connection, config);
  const { mint } = config;
  const { band, venue, fanA, fanB } = keys, run = band.publicKey.toBase58();
  report.wallets(Object.fromEntries(roles.map((role) => [role, keys[role].publicKey.toBase58()])) as Record<DemoRole, string>);

  const step = async (id: DemoStepId, work: () => Promise<{ signature?: string; detail?: string } | void>) => {
    report.step(id, { status: "running" });
    try {
      const result = await work();
      report.step(id, { status: "done", ...(result ?? {}) });
    } catch (error) {
      report.step(id, { status: "failed", detail: message(error) });
      throw error;
    }
  };

  const system_program = SystemProgram.programId;
  const bandProfile = pda("band", band.publicKey);
  const venueProfile = pda("venue", venue.publicKey);
  const tour = pda("tour", bandProfile, u32(0));
  const lat_e6 = 52_520_000, lng_e6 = 13_405_000;
  const timeZone = timeZoneForVenue(lat_e6, lng_e6);
  const showDate = dateIn(150);
  const calendar = prepareCalendar(showDate, timeZone, null);
  const show = pda("show", tour, venueProfile, u32(showDate));
  let row: CapstoneShowRow | undefined;
  const refresh = async (ready: (show: CapstoneShow) => boolean) => {
    row = await chain.show(show, ready);
    report.show(snapshot(row));
    return row;
  };

  await step("fund", async () => {
    let latest: Awaited<ReturnType<Chain["blockhash"]>> | null;
    const [{ problem }, first] = await Promise.all([fundingProblem(presenter.publicKey, connection), chain.blockhash()]);
    if (problem) throw new Error(problem);
    latest = first;
    stopped.keep(run, { presenter: presenter.publicKey.toBase58(), keys: Object.fromEntries(roles.map((role) => [role, Array.from(keys[role].secretKey)])) as Record<DemoRole, number[]> });
    const source = ata(mint, presenter.publicKey);
    const instructions = [
      SystemProgram.transfer({ fromPubkey: presenter.publicKey, toPubkey: band.publicKey, lamports: FUNDING.bandLamports }),
      SystemProgram.transfer({ fromPubkey: presenter.publicKey, toPubkey: venue.publicKey, lamports: FUNDING.venueLamports }),
      ...roles.map((role) => makeAtaInstruction(presenter.publicKey, mint, keys[role].publicKey)),
      ...roles.map((role) => transferChecked(source, mint, ata(mint, keys[role].publicKey), presenter.publicKey, FUNDING[role])),
    ];
    let signature: string | null = null;
    for (let asked = 0; !signature; asked++) {
      const { blockhash, lastValidBlockHeight } = latest ?? await chain.blockhash();
      latest = null;
      const tx = new Transaction({ feePayer: presenter.publicKey, blockhash, lastValidBlockHeight }).add(...instructions);
      let signed: Transaction;
      report.approve(asked ? "again" : "first");
      try {
        signed = await presenter.signTransaction(tx);
      } catch (error) {
        if (!asked) stopped.drop(run); // once something was signed, its keys stay: "Return leftover funds" clears them
        throw new Error(/reject|declin|denied|cancel|closed/i.test(message(error))
          ? "You closed the wallet's window, so nothing was sent. Play again when you are ready."
          : `The wallet did not approve the transaction. ${message(error)}`);
      } finally {
        report.approve(null);
      }
      report.sending();
      signature = await chain.land(signed.serialize(), lastValidBlockHeight, async () => await chain.lamports(band.publicKey) > 0);
      if (!signature && asked >= 2) throw new Error("The approval reached devnet too late, so nothing was sent. Play again and approve within a minute.");
    }
    const total = FUNDING.band + FUNDING.venue + FUNDING.fanA + FUNDING.fanB;
    return { signature, detail: `0.06 SOL and ${usdc(total)} sent. The fans got USDC only, no SOL.` };
  });

  await step("band", async () => ({
    signature: await chain.send([capstoneInstruction("register_band", { name: "Greenroom Demo Band", genre: "Indie" },
      { authority: band.publicKey, band_profile: bandProfile, system_program })], [band]),
    detail: "Greenroom Demo Band · Indie",
  }));

  await step("venue", async () => ({
    signature: await chain.send([capstoneInstruction("register_venue", {
      name: "Greenroom Demo Hall", city: "Berlin", lat_e6, lng_e6, capacity: 300, time_zone: timeZone,
    }, { authority: venue.publicKey, venue_profile: venueProfile, system_program })], [venue]),
    detail: `Greenroom Demo Hall · Berlin · ${timeZone}`,
  }));

  await step("tour", async () => ({
    signature: await chain.send([capstoneInstruction("create_tour", {
      tour_id: 0, name: "Demo tour", region: "Europe",
      starts_at: bn(calendar.showStart - 30 * 86_400), ends_at: bn(calendar.showStart + 60 * 86_400),
    }, { band_authority: band.publicKey, band_profile: bandProfile, tour, system_program })], [band]),
  }));

  await step("propose", async () => {
    const signature = await chain.send([capstoneInstruction("propose_show", { terms: {
      show_date: showDate, venue_time_zone: timeZone, online_minute: null, utc_offsets: calendar.utcOffsets,
      price: bn(DEMO_PRICE), capacity: DEMO_CAPACITY, venue_bps: 3000, band_bps: 6000,
    } }, {
      band: band.publicKey, band_profile: bandProfile, venue_profile: venueProfile, tour, show,
      ...actionFeeAccounts(config, band.publicKey), pair_cooldown: pda("cooldown", bandProfile, venueProfile),
      mint, token_program: capstoneTokenProgram, vault: pda("vault", show), system_program,
    })], [band]);
    const current = await refresh((s) => showLifecycle(s) === "proposed");
    return { signature, detail: `Show on ${localDate(current.account.show_start, timeZone)} · bookings close ${localTime(current.account.booking_cutoff, timeZone)} Berlin time` };
  });

  await step("accept", async () => {
    const signature = await chain.send([buildShowAction(config, row!, venue.publicKey, "accept_show", { doorStaff: venue.publicKey })], [venue]);
    await refresh((s) => showLifecycle(s) === "on_sale");
    return { signature, detail: "On sale · split: band 60%, venue 30%, Greenroom 10%" };
  });

  const buy = async (fan: Keypair, quantity: number, soldAfter: number) => {
    const signature = await chain.sponsored(
      buildShowAction(config, row!, fan.publicKey, "buy_ticket", { quantity }), fan,
      async () => ((await capstoneShow(show, connection))?.sold ?? 0) >= soldAfter,
    );
    const current = await refresh((s) => s.sold >= soldAfter);
    const sol = await chain.lamports(fan.publicKey);
    return {
      signature,
      detail: `Paid ${usdc(BigInt(quantity) * DEMO_PRICE + FEE)} · fan's SOL balance: ${sol / LAMPORTS_PER_SOL} · ${usdc(BigInt(current.account.outstanding.toString()))} in escrow`,
    };
  };
  await step("buyA", () => buy(fanA, 2, 2));
  await step("buyB", () => buy(fanB, 1, 3));

  await step("target", async () => {
    const signature = await chain.send([buildShowAction(config, row!, band.publicKey, "check_threshold")], [band]);
    await refresh((s) => showLifecycle(s) === "sales_confirmed");
    return { signature, detail: `${DEMO_TARGET} of ${DEMO_CAPACITY} sold · Sales target reached` };
  });

  await step("scan", async () => {
    const signature = await chain.sponsored(
      buildShowAction(config, row!, venue.publicKey, "fund_scan_budget"), venue,
      async () => !!(await capstoneShow(show, connection))?.scan_budget_funded,
    );
    const current = await refresh((s) => s.scan_budget_funded);
    return { signature, detail: `${usdc(BigInt(current.account.scan_remaining.toString()))} scan budget · Greenroom paid the network fee` };
  });

  report.step("locked", {
    status: "locked",
    detail: `Door scans open ${localTime(row!.account.show_start, timeZone)}; the outcome and payouts from ${localTime(row!.account.finalize_at, timeZone)} (Berlin time).`,
  });

  await step("cancel", async () => {
    const signature = await chain.send([buildShowAction(config, row!, band.publicKey, "cancel_show")], [band, venue]);
    await refresh((s) => showLifecycle(s) === "cancelled");
    return { signature, detail: "Both signatures in one transaction · Cancelled" };
  });

  await step("refund", async () => {
    const signature = await chain.send([fanA, fanB].map((fan) =>
      buildShowAction(config, row!, band.publicKey, "refund_ticket", { buyer: fan.publicKey, purchaseIndex: 0 })), [band]);
    await refresh((s) => s.outstanding.toString() === "0");
    const [a, b] = await Promise.all([fanA, fanB].map((fan) => chain.tokenBalance(ata(mint, fan.publicKey))));
    return { signature, detail: `Fan 1 got ${usdc(a)} back, fan 2 got ${usdc(b)} · 0.00 USDC left in escrow` };
  });

  await step("cleanup", async () => {
    const purchases = await Promise.all([fanA, fanB].map(async (fan) => {
      const purchase = await chain.patiently(() => capstonePurchase(show, fan.publicKey, connection));
      return buildShowAction(config, row!, band.publicKey, "close_purchase", {
        buyer: fan.publicKey, storagePayer: purchase?.storage_payer ?? config.processor,
      });
    }));
    const signature = await chain.send([...purchases, buildShowAction(config, row!, band.publicKey, "close_vault")], [band]);
    await refresh((s) => s.vault_closed);
    return { signature, detail: "Vault and scan budget closed · storage deposits returned" };
  });

  await step("return", async () => {
    const before = await chain.tokenBalance(ata(mint, presenter.publicKey));
    const signature = await sweep(chain, presenter, keys);
    stopped.drop(run);
    const after = await chain.tokenBalance(ata(mint, presenter.publicKey));
    return { signature, detail: `${usdc(after - before)} back in your wallet, plus the leftover SOL` };
  });
}
