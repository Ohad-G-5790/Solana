import assert from "node:assert/strict";
import { test } from "node:test";
import { utils } from "@anchor-lang/core";
import { Keypair } from "@solana/web3.js";
import { rpcRelay } from "../src/lib/capstone-rpc";
import { PROGRAM_ID } from "../src/lib/config";
import { SiteConnection } from "../src/lib/site-connection";

// Every page asks Helius (through the site's relay) first; the public endpoint is the backup.
const PUBLIC = "https://api.devnet.solana.com", RELAY = "/api/capstone/rpc";
(globalThis as { window?: unknown }).window = {};
type Reply = Response | Error;
const ok = (result: unknown) => Response.json({ jsonrpc: "2.0", id: 1, result });
/** Answers every request, and writes down who was asked for what. */
function network(answer: (url: string, method: string, body: { params: unknown[] }) => Reply) {
  const asked: string[] = [];
  globalThis.fetch = (async (url: string, init: { body: string }) => {
    const body = JSON.parse(init.body) as { method: string; params: unknown[]; id: string };
    asked.push(`${url === RELAY ? "helius" : url === PUBLIC ? "public" : url} ${body.method}`);
    const reply = answer(url, body.method, body);
    if (reply instanceof Error) throw reply;
    return reply.ok ? Response.json({ ...((await reply.json()) as object), id: body.id }) : reply;
  }) as unknown as typeof fetch;
  return asked;
}
const key = Keypair.generate().publicKey;
const balance = (value: number) => ok({ context: { slot: 1 }, value });
const status = (confirmationStatus: string | null, err: unknown = null) =>
  ok({ context: { slot: 5 }, value: [confirmationStatus ? { slot: 5, confirmations: 1, err, confirmationStatus } : null] });

test("a page asks Helius and leaves the public endpoint alone", async () => {
  const asked = network(() => balance(7));
  assert.equal(await new SiteConnection(PUBLIC).getBalance(key), 7);
  assert.deepEqual(asked, ["helius getBalance"]);
});

test("a call the relay does not take goes to the public endpoint, and the next one to Helius again", async () => {
  const asked = network((url, method) => (url === RELAY && method === "getProgramAccounts" ? new Response("{}", { status: 400 }) : method === "getBalance" ? balance(1) : ok([])));
  const chain = new SiteConnection(PUBLIC);
  await chain.getProgramAccounts(key);
  await chain.getBalance(key);
  assert.deepEqual(asked, ["helius getProgramAccounts", "public getProgramAccounts", "helius getBalance"]);
});

test("a wait for a transaction asks Helius too, and reports what became of it", async () => {
  const answers = [status(null), status("processed"), status("confirmed")];
  const asked = network(() => answers.shift()!);
  const result = await new SiteConnection(PUBLIC).confirmTransaction("sig", "confirmed");
  assert.equal(result.value.err, null);
  assert.deepEqual(asked, Array(3).fill("helius getSignatureStatuses"));
  network(() => status("confirmed", { InstructionError: [0, { Custom: 1 }] }));
  assert.ok((await new SiteConnection(PUBLIC).confirmTransaction("sig")).value.err);
});

test("a transaction that can no longer arrive is given up", async () => {
  network((_url, method) => (method === "getBlockHeight" ? ok(1_000) : status(null)));
  await assert.rejects(new SiteConnection(PUBLIC).confirmTransaction({ signature: "sig", blockhash: "b", lastValidBlockHeight: 900 }), /block height exceeded/);
});

test("a transaction that already went through is not an error", async () => {
  const raw = Uint8Array.from([1, ...Array.from({ length: 64 }, (_, i) => i + 1), 9, 9]);
  network(() => Response.json({ jsonrpc: "2.0", error: { code: -32002, message: "Transaction simulation failed: This transaction has already been processed" } }));
  assert.equal(await new SiteConnection(PUBLIC).sendRawTransaction(raw), utils.bytes.bs58.encode(raw.subarray(1, 65)));
});

test("the relay reads whole programs only when they are Greenroom's", async () => {
  const origin = "https://greenroomtours.com", passed = network(() => ok([]));
  const call = (program: string) => rpcRelay(new Request(`${origin}${RELAY}`, {
    method: "POST", headers: { origin }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getProgramAccounts", params: [program, {}] }),
  }), { CAPSTONE_SPONSOR_RPC_URL: "https://helius.test" });
  assert.equal((await call(PROGRAM_ID)).status, 200);
  assert.equal((await call("GWbtjdfjKuSt22xNEiXg91F3gTey4UTMzTKeo3JLnytp")).status, 200);
  assert.equal((await call("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA")).status, 400);
  assert.deepEqual(passed, Array(2).fill("https://helius.test getProgramAccounts"));
});

// last: the relay is left alone for a while afterwards
test("a busy or silent Helius hands over to the public endpoint at once", async () => {
  const asked = network((url) => (url === RELAY ? new Response("{}", { status: 429, headers: { "retry-after": "1" } }) : balance(3)));
  const chain = new SiteConnection(PUBLIC);
  assert.equal(await chain.getBalance(key), 3);
  assert.equal(await chain.getBalance(key), 3);
  assert.deepEqual(asked, ["helius getBalance", "public getBalance", "public getBalance"]);
  await new Promise((resolve) => setTimeout(resolve, 1_050));
  const back = network(() => balance(4));
  assert.equal(await chain.getBalance(key), 4);
  assert.deepEqual(back, ["helius getBalance"]);
  const lost = network((url) => (url === RELAY ? new TypeError("fetch failed") : balance(5)));
  assert.equal(await chain.getBalance(key), 5);
  assert.deepEqual(lost, ["helius getBalance", "public getBalance"]);
});
