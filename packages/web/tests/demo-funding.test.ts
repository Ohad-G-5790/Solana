import assert from "node:assert/strict";
import { test } from "node:test";
import { utils } from "@anchor-lang/core";
import { Keypair, PublicKey, type Connection, type Transaction } from "@solana/web3.js";
import { capstoneProgramId, capstoneTokenProgram, configPda, type CapstoneWallet } from "../src/lib/capstone-chain";
import { hasLeftovers, runDemo } from "../src/lib/capstone-demo";
import { fetchWithin } from "../src/lib/fetch-within";

// The one transaction the visitor's wallet pays for: it must never be paid twice, and its keys never get lost.
const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => void store.set(key, value),
  removeItem: (key: string) => void store.delete(key),
};
/** The escrow's public settings on devnet (CLjS…62qWE). */
const CONFIG = Buffer.from("iq7ju++UASw7RCyzkSFX8TqTPQE0KC0DK1/+zQGi2/G3eQYI3wAupwdN6jN1UJOF61dCrdPp0mqo+IyAEj1WflZaleUmu6/LNIWzu7nevesKQpXiZZCILK74XsKQDbWCtnGefH948C0=", "base64");
const LATE = "failed to send transaction: Transaction simulation failed: Blockhash not found";

type Send = "lands" | "lands, answer lost" | "too late" | "lands slowly";
/** A devnet for one visitor. `sends` says what becomes of each send; whatever the cast sends afterwards stops the run. */
async function play(sends: Send[], person: ("approves" | "declines")[]) {
  store.clear();
  const visitor = Keypair.generate(), asks: string[] = [], done: string[] = [], funded = new Map<string, "processed" | "confirmed">();
  let height = 1_000, polls = 0, band = "";
  const usdc = Buffer.alloc(165);
  usdc.writeBigUInt64LE(50_000_000n, 64);
  const chain = {
    getAccountInfo: async (key: PublicKey) => (key.equals(configPda())
      ? { data: CONFIG, owner: capstoneProgramId, lamports: 1, executable: false }
      : { data: usdc, owner: capstoneTokenProgram, lamports: 1, executable: false }),
    getBalance: async (key: PublicKey) => (key.equals(visitor.publicKey) ? 5e9 : key.toBase58() === band && funded.size ? 40_000_000 : 0),
    getLatestBlockhash: async () => ({ blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: height + 150 }),
    getBlockHeight: async () => height,
    sendRawTransaction: async (raw: Uint8Array) => {
      const signature = utils.bytes.bs58.encode(raw.subarray(1, 65)), fate = sends.shift();
      if (!fate) throw new Error("the cast's first step: far enough");
      if (fate === "too late") {
        height += 200;
        throw new Error(LATE);
      }
      funded.set(signature, fate === "lands slowly" ? "processed" : "confirmed");
      if (fate === "lands, answer lost") throw new TypeError("failed to fetch");
      return signature;
    },
    getSignatureStatuses: async ([signature]: string[]) => {
      if (funded.get(signature) === "processed") {
        height += 40; // the blocks go by while it waits for its votes
        if (++polls > 10) funded.set(signature, "confirmed");
      }
      const confirmationStatus = funded.get(signature);
      return { value: [confirmationStatus ? { slot: 7, err: null, confirmationStatus } : null] };
    },
  };
  const wallet = {
    publicKey: visitor.publicKey,
    signTransaction: async (tx: Transaction) => {
      if (person.shift() !== "approves") throw new Error("User rejected the request.");
      tx.sign(visitor);
      return tx;
    },
  } as CapstoneWallet;
  const end = await runDemo(wallet, {
    step: (id, { status }) => { if (status === "done") done.push(id); }, show() {}, sending() {}, wallets: (cast) => { band = cast.band; }, approve: (ask) => { if (ask) asks.push(ask); },
  }, chain as unknown as Connection).then(() => "done", (error: Error) => error.message);
  return { asks, done, funded: funded.size, end, keysKept: await hasLeftovers(visitor.publicKey) };
}

test("a funding transaction whose answer got lost is not asked for again", async () => {
  const run = await play(["lands, answer lost", "too late"], ["approves", "approves"]);
  assert.deepEqual(run.asks, ["first"]);
  assert.equal(run.funded, 1);
  assert.deepEqual(run.done, ["fund"]); // and the show goes on from there
  assert.equal(run.keysKept, true);
});

test("an approval that came too late is asked for again, and the money moves once", async () => {
  const run = await play(["too late", "lands"], ["approves", "approves"]);
  assert.deepEqual(run.asks, ["first", "again"]);
  assert.deepEqual(run.done, ["fund"]);
  assert.equal(run.funded, 1);
  assert.equal(run.keysKept, true);
});

test("declining the second time keeps the keys of what was signed before", async () => {
  const run = await play(["too late"], ["approves", "declines"]);
  assert.match(run.end, /nothing was sent/);
  assert.equal(run.funded, 0);
  assert.equal(run.keysKept, true);
});

test("declining at once leaves nothing behind", async () => {
  const run = await play([], ["declines"]);
  assert.match(run.end, /nothing was sent/);
  assert.equal(run.keysKept, false);
});

test("a transaction that waits for its votes is not called late", async () => {
  const run = await play(["lands slowly"], ["approves", "approves"]);
  assert.deepEqual(run.asks, ["first"]);
  assert.deepEqual(run.done, ["fund"]);
  assert.equal(run.funded, 1);
});

test("a request without an answer ends by itself", async (t) => {
  t.mock.method(globalThis, "fetch", (_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
    init.signal!.addEventListener("abort", () => reject(init.signal!.reason));
  }));
  const keepAlive = setTimeout(() => {}, 5_000); // Node does not wait for the signal's own timer
  await assert.rejects(fetchWithin("https://devnet.invalid", {}, 50), /network timeout/);
  clearTimeout(keepAlive);
});
