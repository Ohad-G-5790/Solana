/**
 * Gets a tour simulation's transactions onto devnet: many at a time, over two endpoints, with one subscription
 * that hears about them all. `tour-sim-run.ts` decides what to send; nothing here knows about shows or tickets.
 */
import { utils } from "@anchor-lang/core";
import { ComputeBudgetProgram, Connection, Transaction, type Keypair, type PublicKey, type TransactionInstruction } from "@solana/web3.js";
import { Buffer } from "buffer";
import { PUBLIC_RPC } from "./capstone-demo";
import { RELAY_PATH } from "./config";
import { fetchWithin } from "./fetch-within";

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
export const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

interface Lane { url: string; gap: number; statusGap: number; sendGap: number; nextRead: number; nextSend: number; failures: number }

type Turn = "nextSend" | "nextRead";
/** An unreachable endpoint is tried for this long; whoever asked decides what comes next. */
const TRY_FOR_MS = 45_000;

/**
 * Asks Helius through the site's relay, and the public endpoint whenever the relay has no room: a whole tour is more
 * than a free RPC plan takes. In ten seconds, public devnet takes 20
 * transactions and 10 status checks (its x-ratelimit headers say so); free RPC plans take about one transaction a
 * second. An endpoint that answers "too many requests" is left alone for as long as it asks, because knocking
 * again only makes it wait longer.
 */
function lanesFetch(relay: string): typeof fetch {
  let lanes: Lane[] = [{ url: PUBLIC_RPC, gap: 200, statusGap: 1_100, sendGap: 600, nextRead: 0, nextSend: 0, failures: 0 }];
  if (relay) lanes.unshift({ url: relay, gap: 200, statusGap: 1_100, sendGap: 1_250, nextRead: 0, nextSend: 0, failures: 0 });
  // first come, first served: whoever is next takes the first endpoint in the list that is free
  const line: Record<Turn, Promise<unknown>> = { nextSend: Promise.resolve(), nextRead: Promise.resolve() };
  const claim = (turn: Turn, gapOf: (lane: Lane) => number): Promise<Lane> => {
    const mine = line[turn].then(async () => {
      for (;;) {
        const now = Date.now(), lane = lanes.find((one) => one[turn] <= now);
        if (lane) {
          lane[turn] = now + gapOf(lane);
          return lane;
        }
        await sleep(Math.min(...lanes.map((one) => one[turn] - now), 200));
      }
    });
    line[turn] = mine;
    return mine;
  };
  return async (_input, init) => {
    // sends and reads queue separately, so a batch of purchases never holds up the reads that depend on them
    const call = typeof init?.body === "string" ? init.body : "", turn: Turn = call.includes('"sendTransaction"') ? "nextSend" : "nextRead";
    const gapOf = (lane: Lane) => (turn === "nextSend" ? lane.sendGap : call.includes('"getSignatureStatuses"') ? lane.statusGap : lane.gap);
    for (let attempt = 0, began = Date.now(); ; attempt++) {
      const lane = await claim(turn, gapOf);
      let response: Response | null = null;
      try {
        response = await fetchWithin(lane.url, init, 12_000);
      } catch (error) {
        if (attempt >= 12 || Date.now() - began > TRY_FOR_MS) throw error;
      }
      if (response && lane.url === relay && [403, 404, 405, 503].includes(response.status)) {
        lanes = lanes.filter((other) => other !== lane); // this build has no relay
        continue;
      }
      if (response && ((response.status !== 429 && response.status < 500) || attempt >= 12)) {
        if (response.ok) lane.failures = 0;
        return response;
      }
      // a busy endpoint says how long to wait; a broken one is asked less and less often
      lane.failures = response?.status === 429 ? 0 : Math.min(lane.failures + 1, 5);
      // and one that refused a transaction gets them a little more slowly from now on
      if (response?.status === 429 && turn === "nextSend") lane.sendGap = Math.min(lane.sendGap * 1.15, 2_500);
      const pause = Date.now() + (Number(response?.headers.get("retry-after")) || 2 ** Math.max(1, lane.failures)) * 1_000 + 250;
      lane.nextRead = Math.max(lane.nextRead, pause);
      lane.nextSend = Math.max(lane.nextSend, pause);
    }
  };
}

export function simConnection(): Connection {
  const relay = RELAY_PATH && typeof window !== "undefined" ? new URL(RELAY_PATH, window.location.origin).href : "";
  return new Connection(PUBLIC_RPC, { commitment: "confirmed", disableRetryOnRateLimit: true, fetch: lanesFetch(relay) });
}

/** What is known about a transaction once it has landed. */
export interface Landed { label: string; signature: string; slot: number; signers: number; instructions: [name: string, count: number][]; priority?: number }
export interface CourierHooks {
  onTx?(tx: Landed): void;
  describe?(err: unknown): string;
  /** A readable name for an instruction. */
  name?(instruction: TransactionInstruction): string;
}
/** Signed but not yet confirmed. A transaction further back in the queue is signed later, with a fresher blockhash. */
const MAX_IN_FLIGHT = 30;

type Pending = { raw: Uint8Array; lastValid: number; sent: number; sending: boolean; resolve(slot: number): void; reject(error: unknown): void };
/** No answer at all for this long, and a run gives up: its money is then returned later. */
const GIVE_UP_MS = 120_000;
const SILENCE = "Devnet has not answered for two minutes, so the tour stopped.";
const ASK_AFTER = 3_000; // the subscription usually reports within two seconds; after that, ask
const SEND_AGAIN = 7_000;
/** It never landed, and its blockhash is too old to land now. */
export class Expired extends Error {}

/** What a wallet bid on top of the base fee, in lamports. The tour itself never does. */
function priorityFee({ instructions }: Transaction): number {
  const budget = instructions.filter(({ programId }) => programId.equals(ComputeBudgetProgram.programId));
  const price = budget.find(({ data }) => data[0] === 3), limit = budget.find(({ data }) => data[0] === 2);
  if (!price) return 0;
  const units = limit ? Buffer.from(limit.data).readUInt32LE(1) : Math.min(1_400_000, 200_000 * (instructions.length - budget.length));
  return Math.ceil((Number(Buffer.from(price.data).readBigUInt64LE(1)) * units) / 1e6);
}

/** Sends transactions in parallel. Unseen ones are sent again until they land or their blockhash expires. */
export class Courier {
  private pending = new Map<string, Pending>();
  private polling = false;
  private hash: { at: number; value: Promise<{ blockhash: string; lastValidBlockHeight: number }> } | null = null;
  private slot = 0;

  constructor(
    readonly connection: Connection,
    private readonly hooks: CourierHooks = {},
  ) {}
  private describe(err: unknown) { return this.hooks.describe?.(err) ?? `A devnet transaction failed: ${JSON.stringify(err)}`; }
  private inFlight = 0;
  private waiting: (() => void)[] = [];

  private stopped = false;
  private subscription: number | null = null;
  /** Hears about every transaction that touches this wallet, so nothing has to be polled while the socket is up. */
  watch(wallet: PublicKey) {
    this.subscription = this.connection.onLogs(wallet, ({ signature, err }, { slot }) => this.settle(signature, slot, err), "confirmed");
  }
  /** A stopped run sends nothing more: its money is now somebody else's to collect. */
  stop() {
    this.stopped = true;
    this.pending.clear();
    if (this.subscription !== null) void this.connection.removeOnLogsListener(this.subscription).catch(() => { /* the socket is gone */ });
    this.subscription = null;
  }
  private heard = 0;
  private settle(signature: string, slot: number, err: unknown) {
    this.heard = Date.now();
    const entry = this.pending.get(signature);
    if (!entry) return;
    this.pending.delete(signature);
    if (err) entry.reject(new Error(this.describe(err)));
    else entry.resolve(slot);
  }

  /** A read that must reflect what was just confirmed: a node that lags behind is asked again. */
  async read<T>(call: (options: { commitment: "confirmed"; minContextSlot: number }) => Promise<T>): Promise<T> {
    for (const began = Date.now(); ;) {
      try {
        return await call({ commitment: "confirmed", minContextSlot: this.slot });
      } catch (error) {
        if (!/Minimum context slot|fetch|network|429|50\d|Too many|rate limit/i.test(message(error))) throw error;
        if (Date.now() - began > GIVE_UP_MS) throw new Error(SILENCE);
        await sleep(500);
      }
    }
  }

  /** One request serves every transaction signed in the next few seconds. */
  blockhash() {
    if (!this.hash || Date.now() - this.hash.at > 12_000) {
      const value = this.read((options) => this.connection.getLatestBlockhash(options));
      value.catch(() => { this.hash = null; });
      this.hash = { at: Date.now(), value };
    }
    return this.hash.value;
  }

  /** Signs with every keypair (the first pays the network fee), sends, and waits until the cluster confirms it. */
  async send(label: string, instructions: TransactionInstruction[], signers: Keypair[]): Promise<string> {
    if (this.inFlight >= MAX_IN_FLIGHT) await new Promise<void>((resolve) => this.waiting.push(resolve));
    this.inFlight++;
    try {
      return await this.deliver(label, instructions, signers);
    } finally {
      this.inFlight--;
      this.waiting.shift()?.();
    }
  }

  private async deliver(label: string, instructions: TransactionInstruction[], signers: Keypair[]): Promise<string> {
    for (let attempt = 0; ; attempt++) {
      const { blockhash, lastValidBlockHeight } = await this.blockhash();
      if (this.stopped) await new Promise(() => { /* never: whoever waits here has stopped too */ });
      const tx = new Transaction({ feePayer: signers[0].publicKey, blockhash, lastValidBlockHeight }).add(...instructions);
      tx.sign(...signers);
      try {
        return await this.track(label, tx, lastValidBlockHeight);
      } catch (error) {
        if (!(error instanceof Expired) || attempt >= 3) throw error;
        this.hash = null; // it never landed and no longer can, so a fresh one is safe
      }
    }
  }

  /** Sends a signed transaction and waits for it. */
  async track(label: string, tx: Transaction, lastValid: number): Promise<string> {
    const raw = tx.serialize();
    const signature = utils.bytes.bs58.encode(tx.signature!);
    const landed = new Promise<number>((resolve, reject) => this.pending.set(signature, { raw, lastValid, sent: 0, sending: false, resolve, reject }));
    void this.poll();
    const slot = await landed;
    this.slot = Math.max(this.slot, slot);
    const instructions: Landed["instructions"] = [];
    for (const instruction of tx.instructions) {
      const name = this.hooks.name?.(instruction) ?? "instruction", seen = instructions.find(([other]) => other === name);
      if (seen) seen[1]++;
      else instructions.push([name, 1]);
    }
    const priority = priorityFee(tx);
    this.hooks.onTx?.({ label, signature, slot, signers: tx.signatures.length, instructions, ...(priority ? { priority } : {}) });
    return signature;
  }

  private async push(entry: Pending) {
    entry.sending = true;
    try {
      await this.connection.sendRawTransaction(entry.raw, { skipPreflight: true, maxRetries: 5 });
    } catch { /* the poll sends it again */ }
    entry.sending = false;
    entry.sent = Date.now();
  }

  private async poll() {
    if (this.polling) return;
    this.polling = true;
    this.heard = Date.now();
    let height = 0;
    for (let round = 0; this.pending.size; round++) {
      if (Date.now() - this.heard > GIVE_UP_MS) {
        for (const { reject } of this.pending.values()) reject(new Error(SILENCE));
        this.pending.clear();
        break;
      }
      for (const entry of this.pending.values()) if (!entry.sending && Date.now() - entry.sent > SEND_AGAIN) void this.push(entry);
      await sleep(400);
      const signatures = [...this.pending].filter(([, { sent }]) => sent && Date.now() - sent > ASK_AFTER).map(([signature]) => signature).slice(0, 256);
      if (!signatures.length) continue;
      try {
        const { value } = await this.connection.getSignatureStatuses(signatures);
        this.heard = Date.now();
        if (round % 12 === 11) height = await this.connection.getBlockHeight("confirmed");
        signatures.forEach((signature, index) => {
          const status = value[index];
          if (status && (status.err || status.confirmationStatus !== "processed")) this.settle(signature, status.slot, status.err);
          else if (!status && height > (this.pending.get(signature)?.lastValid ?? Infinity) + 5) {
            this.pending.get(signature)!.reject(new Expired("Devnet was too busy, and a transaction ran out of time."));
            this.pending.delete(signature);
          }
        });
      } catch { /* a busy endpoint: ask again */ }
    }
    this.polling = false;
  }
}
