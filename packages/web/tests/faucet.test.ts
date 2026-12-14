import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { utils } from "@anchor-lang/core";
import { Connection, Keypair, PublicKey, SendTransactionError, Transaction } from "@solana/web3.js";
import { faucetRoute, giveUsdc, networkOf, sweepLedger, type FaucetEnv, type Ledger } from "../src/lib/faucet";
import { offer, type Gift, type Usdc } from "../src/lib/gift";
import worker, { Faucet } from "../src/worker";

const origin = "https://greenroom.example.com";
const DAY = 24 * 60 * 60 * 1000;

function memory() {
  const book = new Map<string, unknown>();
  const ledger: Ledger = {
    get: async <T>(key: string) => structuredClone(book.get(key)) as T | undefined,
    put: async (key, value) => void book.set(key, structuredClone(value)),
    delete: async (key) => book.delete(key),
    list: async <T>({ prefix }: { prefix: string }) => new Map([...book].filter(([key]) => key.startsWith(prefix)) as [string, T][]),
  };
  return { book, ledger };
}

/** A devnet that only knows what the faucet asks it. */
function devnet(t: TestContext, options: { visitor?: number; refuse?: boolean; lose?: boolean; fails?: boolean } = {}) {
  const chain = { usdc: 100, sol: 1, visitor: options.visitor ?? 0, height: 100, lose: !!options.lose, down: false, hang: null as Promise<void> | null, stall: null as Promise<void> | null };
  const sent = new Map<string, Transaction>();
  const calls: string[] = [];
  const account = (lamports: number, data = Buffer.alloc(0)) => ({ lamports, data, owner: PublicKey.default, executable: false });
  const token = (amount: number) => {
    const data = Buffer.alloc(165);
    data.writeBigUInt64LE(BigInt(Math.round(amount * 1e6)), 64);
    return account(2_039_280, data);
  };
  const context = { slot: 1 };
  const answer = (name: string, work: (...args: never[]) => unknown) => {
    const before = Object.getOwnPropertyDescriptor(Connection.prototype, name);
    const value = async (...args: never[]) => {
      calls.push(name);
      await new Promise((resolve) => setImmediate(resolve)); // a real node takes a moment, and others get their turn
      if (chain.down) throw TypeError("fetch failed");
      if (name === "getLatestBlockhash") await chain.hang;
      if (name === "getMultipleAccountsInfo") await chain.stall;
      return work(...args);
    };
    // some of these are set in web3.js's constructor: the empty setter keeps ours
    Object.defineProperty(Connection.prototype, name, { configurable: true, get: () => value, set: () => {} });
    t.after(() => {
      if (before) Object.defineProperty(Connection.prototype, name, before);
      else Reflect.deleteProperty(Connection.prototype, name);
    });
  };
  answer("getMultipleAccountsInfo", () => [account(chain.sol * 1e9), token(chain.usdc), chain.visitor ? token(chain.visitor) : null]);
  answer("getLatestBlockhash", () => ({ blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: chain.height + 150 }));
  answer("getBlockHeight", () => chain.height);
  answer("sendRawTransaction", (raw: Buffer) => {
    if (options.refuse) throw new SendTransactionError({ action: "simulate", signature: "", transactionMessage: "custom program error: 0x1", logs: [] });
    const tx = Transaction.from(raw);
    const signature = utils.bytes.bs58.encode(tx.signature!);
    if (!chain.lose) sent.set(signature, tx);
    return signature;
  });
  answer("getSignatureStatuses", (signatures: string[]) => ({
    context,
    value: signatures.map((s) => (sent.has(s) ? { slot: 1, confirmations: 1, err: options.fails ? { InstructionError: [3, { Custom: 1 }] } : null, confirmationStatus: "confirmed" } : null)),
  }));
  t.mock.method(console, "error", () => {});
  return { chain, sent, calls };
}

const faucet = Keypair.generate();
const env = (patch: FaucetEnv = {}): FaucetEnv => ({
  FAUCET_KEYPAIR: JSON.stringify([...faucet.secretKey]), CAPSTONE_SPONSOR_RPC_URL: "http://127.0.0.1:8899", CAPSTONE_SPONSOR_ORIGIN: origin, ...patch,
});
const visitor = () => Keypair.generate().publicKey.toBase58();
const code = (answer: { body: object }) => (answer.body as { code?: string }).code;

test("a gift is one transfer of exactly 20 devnet USDC to the visitor", async (t) => {
  const { sent } = devnet(t);
  const { ledger } = memory();
  const wallet = visitor();
  const answer = await giveUsdc(env(), ledger, wallet, "1.1.1.1");
  assert.equal(answer.status, 200);
  assert.equal((answer.body as { amount: number }).amount, 20);
  assert.equal(sent.size, 1);
  const [[signature, tx]] = [...sent];
  assert.equal((answer.body as { signature: string }).signature, signature);
  assert.ok(tx.verifySignatures());
  assert.ok(tx.feePayer!.equals(faucet.publicKey));
  const [open, transfer] = tx.instructions.slice(-2);
  assert.equal(open.keys[2].pubkey.toBase58(), wallet);
  assert.equal(transfer.data.readUInt8(0), 12);
  assert.equal(transfer.data.readBigUInt64LE(1), 20_000_000n);
  assert.equal(transfer.keys[1].pubkey.toBase58(), "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");
  assert.ok(transfer.keys[2].pubkey.equals(open.keys[1].pubkey));
});

test("ten clicks at once pay once, and the next one that day is refused", async (t) => {
  const { sent } = devnet(t);
  const { ledger } = memory();
  const wallet = visitor();
  const answers = await Promise.all(Array.from({ length: 10 }, () => giveUsdc(env(), ledger, wallet, "1.1.1.1")));
  assert.equal(answers.filter((a) => a.status === 200).length, 1);
  assert.equal(sent.size, 1);
  assert.equal(code(await giveUsdc(env(), ledger, wallet, "2.2.2.2")), "today");
  assert.equal(sent.size, 1);
});

test("five wallets per network a day, however fast they come", async (t) => {
  const { sent } = devnet(t);
  const { ledger } = memory();
  const answers = await Promise.all(Array.from({ length: 12 }, () => giveUsdc(env(), ledger, visitor(), "2001:db8:1:2::" + Math.floor(Math.random() * 9999))));
  assert.equal(answers.filter((a) => a.status === 200).length, 5);
  assert.ok(answers.filter((a) => a.status !== 200).every((a) => code(a) === "network"));
  assert.equal(sent.size, 5);
  assert.equal((await giveUsdc(env(), ledger, visitor(), "3.3.3.3")).status, 200);
});

test("a wallet that has enough, an empty faucet and a missing key send nothing and cost no turn", async (t) => {
  const { chain, sent } = devnet(t, { visitor: 24 });
  const { ledger, book } = memory();
  const wallet = visitor();
  assert.equal(code(await giveUsdc(env(), ledger, wallet, "1.1.1.1")), "enough");
  chain.visitor = 3;
  chain.usdc = 19.99;
  assert.equal(code(await giveUsdc(env(), ledger, wallet, "1.1.1.1")), "empty");
  chain.usdc = 100;
  chain.sol = 0.001;
  assert.equal(code(await giveUsdc(env(), ledger, wallet, "1.1.1.1")), "empty");
  assert.equal(code(await giveUsdc(env({ FAUCET_KEYPAIR: "" }), ledger, wallet, "1.1.1.1")), "off");
  assert.equal(code(await giveUsdc(env({ FAUCET_KEYPAIR: "[1,2]" }), ledger, wallet, "1.1.1.1")), "off");
  assert.equal(sent.size, 0);
  assert.deepEqual([...book.keys()], ["salt"]);
  chain.sol = 1;
  assert.equal((await giveUsdc(env(), ledger, wallet, "1.1.1.1")).status, 200);
});

test("only a real wallet address, and never the faucet itself", async (t) => {
  const { calls } = devnet(t);
  const { ledger } = memory();
  const [notAWallet] = PublicKey.findProgramAddressSync([Buffer.from("x")], faucet.publicKey);
  for (const address of ["", "hello", 7, null, "1".repeat(99), notAWallet.toBase58(), faucet.publicKey.toBase58()]) {
    assert.equal(code(await giveUsdc(env(), ledger, address, "1.1.1.1")), "wallet");
  }
  assert.equal(calls.length, 0);
});

test("a refused or failed transfer gives the visitor the turn back", async (t) => {
  for (const options of [{ refuse: true }, { fails: true }]) {
    await t.test(JSON.stringify(options), async (inner) => {
      devnet(inner, options);
      const { ledger, book } = memory();
      assert.equal(code(await giveUsdc(env(), ledger, visitor(), "1.1.1.1")), "failed");
      assert.deepEqual([...book.keys()], ["salt"]);
    });
  }
});

test("a transfer nobody saw arrive is never paid twice, and is paid again once it has expired", async (t) => {
  const { chain, sent } = devnet(t, { lose: true });
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_800_000_000_000 });
  const { ledger } = memory();
  const wallet = visitor();
  const ticking = async <T>(work: Promise<T>) => {
    let done = false;
    void work.finally(() => { done = true; });
    while (!done) {
      for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
      t.mock.timers.tick(1_500);
    }
    return work;
  };
  const first = await ticking(giveUsdc(env(), ledger, wallet, "1.1.1.1"));
  assert.equal(first.status, 202);
  assert.equal(code(await giveUsdc(env(), ledger, wallet, "1.1.1.1")), "wait");
  chain.down = true; // not knowing is no reason to pay twice
  assert.equal(code(await ticking(giveUsdc(env(), ledger, wallet, "1.1.1.1"))), "wait");
  chain.down = false;
  chain.height = 999; // the first transfer can no longer land
  chain.lose = false;
  assert.equal((await ticking(giveUsdc(env(), ledger, wallet, "1.1.1.1"))).status, 200);
  assert.equal(sent.size, 1);
});

test("the ledger keeps no IP address and forgets everything after a day", async (t) => {
  devnet(t);
  const { ledger, book } = memory();
  await giveUsdc(env(), ledger, visitor(), "203.0.113.77");
  assert.ok(!JSON.stringify([...book]).includes("203.0.113"));
  const next = await sweepLedger(ledger);
  assert.ok(next && next > Date.now() + DAY - 60_000);
  assert.equal(await sweepLedger(ledger, Date.now() + DAY + 1), null);
  assert.deepEqual([...book.keys()], ["salt"]);
});

test("a click that hung for minutes is not paid when a later one has taken its place", async (t) => {
  const { chain, sent } = devnet(t);
  t.mock.timers.enable({ apis: ["Date"], now: 1_800_000_000_000 });
  const { ledger, book } = memory();
  const wallet = visitor();
  let answerNow = () => {};
  chain.hang = new Promise((resolve) => { answerNow = resolve; });
  const slow = giveUsdc(env(), ledger, wallet, "1.1.1.1");
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.setTime(1_800_000_000_000 + 3 * 60_000);
  const later = giveUsdc(env(), ledger, wallet, "1.1.1.1");
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
  answerNow();
  const answers = await Promise.all([slow, later]);
  assert.deepEqual(answers.map((a) => a.status), [409, 200]);
  assert.equal(sent.size, 1);
  assert.equal((book.get([...book.keys()].find((key) => /^net:[0-9a-f]/.test(key))!) as number[]).length, 1);
});

test("forty gifts a day for everybody together", async (t) => {
  const { sent } = devnet(t);
  const { ledger } = memory();
  const answers = await Promise.all(Array.from({ length: 45 }, (_, i) => giveUsdc(env(), ledger, visitor(), `10.0.0.${i}`)));
  assert.equal(answers.filter((a) => a.status === 200).length, 40);
  assert.equal(sent.size, 40);
});

test("the Worker: the clean-up is planned before anything is stored, and without a ledger the faucet is off", async (t) => {
  const { sent } = devnet(t);
  const { ledger, book } = memory();
  let alarm: number | null = null;
  const storage = { ...ledger, getAlarm: async () => alarm, setAlarm: async (at: number) => { assert.equal(book.size, 0); alarm = at; } };
  const object = new Faucet({ storage }, env() as never);
  const namespace = { idFromName: (name: string) => name, get: () => object };
  const site = { ...env(), ASSETS: { fetch: async () => new Response("page") } };
  const ask = (use: object, init?: RequestInit) => worker.fetch(new Request(`${origin}/api/faucet`, init), { ...site, ...use } as never);
  const post = { method: "POST", headers: { origin }, body: JSON.stringify({ wallet: visitor() }) };
  assert.deepEqual(await (await ask({})).json(), { available: false, amount: 0 });
  assert.equal((await ask({}, post)).status, 503);
  assert.deepEqual(await (await ask({ FAUCET: namespace })).json(), { available: true, amount: 20 });
  assert.equal((await ask({ FAUCET: namespace }, post)).status, 200);
  assert.equal(sent.size, 1);
  assert.ok(alarm! > Date.now() + DAY - 60_000);
  assert.equal((await ask({ FAUCET: namespace }, post)).status, 429);
});

test("a visitor who leaves while the balance is read does not hold up the next one", { timeout: 5_000 }, async (t) => {
  const { chain } = devnet(t);
  const look = () => faucetRoute(new Request("https://worker.example/api/faucet"), env(), async () => { throw Error("not asked"); });
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 60_000 }); // nothing remembered from another test
  chain.stall = new Promise(() => {}); // on Cloudflare this read dies with the visitor and never ends
  void look();
  await new Promise((resolve) => setImmediate(resolve));
  chain.stall = null;
  assert.deepEqual(await (await look()).json(), { available: true, amount: 20 });
});

test("the pages: whoever lacks USDC has a way to get it, and nothing is called there that may not be", () => {
  const sent = (patch: object): Gift => ({ phase: "sent", amount: 20, signature: "s", pending: false, old: true, ...patch });
  const refused = (code: string, old = true): Gift => ({ phase: "refused", code, error: "No.", old });
  const codes = ["off", "empty", "wallet", "enough", "today", "network", "wait", "failed"];
  const on = { available: true, amount: 20 }, off = { available: false, amount: 0 };
  const buttons = (gift: Gift, site: typeof on, usdc: Usdc) => { const { ours, circle } = offer(gift, { ...site, usdc }); return [ours, circle && "circle"].filter(Boolean).join("+"); };
  assert.equal(buttons({ phase: "idle" }, on, "missing"), "send");
  assert.equal(buttons({ phase: "idle" }, off, "missing"), "circle");
  for (const site of [on, off]) {
    for (const gift of [sent({}), sent({ pending: true }), ...codes.map((code) => refused(code))]) {
      assert.notEqual(buttons(gift, site, "missing"), "", JSON.stringify(gift));
      assert.deepEqual(offer(gift, { ...site, usdc: "enough" }), { text: "You have enough USDC." }); // no old message once the money is there
    }
    for (const code of codes.filter((code) => code !== "enough")) assert.notEqual(buttons(refused(code, false), site, "missing"), "", code);
    // a transfer nobody saw arrive, with a balance nobody could read
    for (const usdc of ["missing", "unknown"] as const) {
      assert.equal(buttons(sent({ pending: true }), site, usdc), "again+circle");
      assert.doesNotMatch(offer(sent({ pending: true }), { ...site, usdc }).text, /in your wallet/);
    }
  }
  assert.equal(buttons(sent({}), on, "missing"), "circle"); // one gift a day
  // the balance on the page is a few seconds behind: no offer yet
  for (const gift of [sent({ old: false }), sent({ old: false, pending: true }), refused("enough", false)]) assert.equal(buttons(gift, on, "missing"), "");
});

test("networks: one IPv4 address, or one IPv6 /64", () => {
  assert.equal(networkOf("203.0.113.7"), "203.0.113.7");
  assert.equal(networkOf("2001:db8:1:2:3:4:5:6"), networkOf("2001:0DB8:1:2::9"));
  assert.equal(networkOf("2001:db8::1"), "2001:db8:0:0");
  assert.notEqual(networkOf("2001:db8:1:2::1"), networkOf("2001:db8:1:3::1"));
});

test("the route: only the site's own pages, only a small request, and the limit holds before the ledger is asked", async (t) => {
  const { chain } = devnet(t);
  let asked = 0;
  const give = async () => { asked++; return { status: 200 as const, body: { signature: "s", amount: 20, pending: false } }; };
  const post = (body: string, from: string | null = origin, use = env()) =>
    faucetRoute(new Request("https://worker.example/api/faucet", { method: "POST", body, headers: from ? { origin: from } : {} }), use, give);
  const body = JSON.stringify({ wallet: visitor() });
  assert.equal((await post(body, "https://evil.example")).status, 403);
  assert.equal((await post(body, null)).status, 403);
  assert.equal((await post("x")).status, 400);
  assert.equal((await post(JSON.stringify({ wallet: "a".repeat(5_000) }))).status, 400);
  assert.equal((await post(body, origin, env({ FAUCET_KEYPAIR: undefined }))).status, 503);
  assert.equal(asked, 0);
  const good = await post(body);
  assert.equal(good.status, 200);
  assert.equal(good.headers.get("access-control-allow-origin"), origin);
  assert.equal(asked, 1);
  chain.usdc = 1;
  const status = await faucetRoute(new Request("https://worker.example/api/faucet"), env(), give);
  assert.deepEqual(await status.json(), { available: false, amount: 20 });
  assert.equal((await post(body)).status, 503);
  assert.equal(asked, 1);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 60_000 });
  chain.down = true; // a silent devnet is not an empty faucet
  const silent = await post(body);
  assert.equal(silent.status, 502);
  assert.equal(((await silent.json()) as { code: string }).code, "failed");
});
