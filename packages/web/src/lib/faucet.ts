/**
 * Greenroom's own devnet faucet: one click sends a visitor's wallet 20 test USDC, so nobody has to leave the page.
 *
 * The money comes from a separate wallet that holds only devnet test money and is filled by hand at Circle's
 * faucet (scripts/faucet-wallet.mjs). Its key is the Worker secret FAUCET_KEYPAIR and never reaches the browser.
 * The mint is fixed to Circle's devnet USDC, which exists on no other cluster.
 *
 * What keeps it from being emptied: one gift per wallet a day, a few per network and forty for everybody together,
 * and nothing for a wallet that already has enough. The ledger of who got what lives in one Durable Object on Cloudflare (`Faucet` in
 * src/worker.ts), and in memory in the Next.js route for local development. Runtime-neutral, like the two relays.
 */
import { Buffer } from "buffer";
import {
  ComputeBudgetProgram, Connection, Keypair, PublicKey, SendTransactionError, SystemProgram, Transaction, TransactionInstruction,
} from "@solana/web3.js";
import { headers, type SponsorEnv } from "./capstone-sponsor";

export type FaucetEnv = SponsorEnv & {
  /** JSON array of the faucet wallet's 64 secret-key bytes. */
  FAUCET_KEYPAIR?: string;
  /** Test USDC per visitor, 20 unless set. */
  FAUCET_USDC?: string;
};

/** What the ledger needs from its storage. A Durable Object's `state.storage` fits. */
export type Ledger = {
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<boolean>;
  list<T>(options: { prefix: string }): Promise<Map<string, T>>;
};

export type FaucetCode = "off" | "empty" | "wallet" | "enough" | "today" | "network" | "wait" | "failed";
export type FaucetAnswer =
  | { status: 200 | 202; body: { signature: string; amount: number; pending: boolean } }
  | { status: 400 | 409 | 429 | 502 | 503; body: { code: FaucetCode; error: string } };

const MINT = new PublicKey("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");
const TOKEN_PROGRAM = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const ATA_PROGRAM = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
export const DAY = 24 * 60 * 60 * 1000;
const PER_NETWORK = 5;
const PER_DAY = 40;
const EVERYBODY = "net:everybody";
const ENOUGH = 18_000_000n; // the dearest tour borrows 18 USDC
const MIN_LAMPORTS = 5_000_000; // opening a new visitor's USDC account takes up to 0.002 SOL, the network fee next to nothing
const WAIT_MS = 30_000;
const POLL_MS = 1_500;
const CALL_MS = 10_000; // a node that says nothing for this long will not answer
const LATE_BLOCKS = 30; // nodes disagree a little about the block height: only call a transfer expired well after its last block
const STATUS_FRESH_MS = 20_000;
const STUCK_MS = 2 * 60_000; // a gift that never got as far as a signature because the server stopped; a running one gets there within 40 seconds

/** One gift. Written down before the money leaves, so a second click cannot send it twice. */
type Gift = { at: number; net: string; signature?: string; until?: number; landed?: boolean };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const usdc = (units: bigint) => String(Number(units) / 1e6);
const tokenAccount = (owner: PublicKey) =>
  PublicKey.findProgramAddressSync([owner.toBuffer(), TOKEN_PROGRAM.toBuffer(), MINT.toBuffer()], ATA_PROGRAM)[0];
/** An SPL token account keeps its amount as a u64 at byte 64. */
const balanceOf = (account: { data: Buffer } | null | undefined) => account && account.data.length >= 72 ? account.data.readBigUInt64LE(64) : 0n;
const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
/** A signature as Solana writes it. It is needed before the first send, so a lost answer can still be looked up. */
function base58(bytes: Uint8Array) {
  let text = "";
  for (let value = BigInt(`0x${Buffer.from(bytes).toString("hex")}`); value > 0n; value /= 58n) text = ALPHABET[Number(value % 58n)] + text;
  for (let i = 0; i < bytes.length && bytes[i] === 0; i++) text = `1${text}`;
  return text;
}
const no = (status: 400 | 409 | 429 | 502 | 503, code: FaucetCode, error: string): FaucetAnswer => ({ status, body: { code, error } });

const OFF = no(503, "off", "Our faucet is switched off right now.");
const EMPTY = no(503, "empty", "Our faucet is empty right now.");
const SILENT = no(502, "failed", "Solana devnet did not answer. Nothing was sent. Try again in a minute.");
const NOT_A_WALLET = no(400, "wallet", "That is not a Solana wallet address.");

type Setup = { wallet: Keypair; connection: Connection; amount: bigint };

function setup(env: FaucetEnv): Setup | null {
  if (!env.FAUCET_KEYPAIR || !env.CAPSTONE_SPONSOR_RPC_URL) return null;
  try {
    const secret: unknown = JSON.parse(env.FAUCET_KEYPAIR);
    const amount = Number(env.FAUCET_USDC ?? 20);
    if (!Array.isArray(secret) || secret.length !== 64 || !(amount > 0 && amount <= 100)) return null;
    return {
      wallet: Keypair.fromSecretKey(Uint8Array.from(secret)),
      connection: new Connection(env.CAPSTONE_SPONSOR_RPC_URL, {
        commitment: "confirmed", disableRetryOnRateLimit: true, fetch: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(CALL_MS) }),
      }),
      amount: BigInt(Math.round(amount * 1e6)),
    };
  } catch {
    return null; // a broken key: the page falls back to Circle's faucet, and nothing about the key is logged
  }
}

/** Home routers and phones get a whole IPv6 /64, so that block counts as one network. */
export function networkOf(ip: string): string {
  if (!ip.includes(":")) return ip;
  const [head, tail = ""] = ip.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = ip.includes("::") ? [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right] : left;
  return groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, "").toLowerCase()).join(":");
}

/** The ledger never holds an IP address, only a hash of it with a random salt that stays in the ledger. */
async function networkKey(ledger: Ledger, ip: string) {
  let salt = await ledger.get<string>("salt");
  if (!salt) {
    salt = crypto.randomUUID();
    await ledger.put("salt", salt);
  }
  const hash = await crypto.subtle.digest("SHA-256", Buffer.from(`${salt}|${networkOf(ip)}`));
  return `net:${Buffer.from(hash).toString("hex").slice(0, 32)}`;
}

/** Forgets everything older than a day. Returns when the next entry is due, or null when nothing is left. */
export function sweepLedger(ledger: Ledger, now = Date.now()): Promise<number | null> {
  return inTurn(() => sweep(ledger, now));
}

async function sweep(ledger: Ledger, now: number) {
  let next: number | null = null;
  const keep = (at: number) => { next = Math.min(next ?? Infinity, at + DAY); };
  for (const [key, gift] of await ledger.list<Gift>({ prefix: "wallet:" })) {
    if (now - gift.at >= DAY) await ledger.delete(key);
    else keep(gift.at);
  }
  for (const [key, times] of await ledger.list<number[]>({ prefix: "net:" })) {
    const recent = times.filter((at) => now - at < DAY);
    if (!recent.length) await ledger.delete(key);
    else {
      if (recent.length < times.length) await ledger.put(key, recent);
      keep(recent[0]);
    }
  }
  return next;
}

// Looking something up in the ledger and writing it down must not mix with another visitor's turn.
let turn: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const mine = turn.then(work, work);
  turn = mine.catch(() => {});
  return mine;
}

const same = (a: Gift | undefined, b: Gift) => a?.at === b.at && a.signature === b.signature;

/** Takes a gift back out of the ledger: nothing was sent, so the visitor may ask again. */
function release(ledger: Ledger, key: string, gift: Gift) {
  return inTurn(async () => {
    if (!same(await ledger.get<Gift>(key), gift)) return;
    await ledger.delete(key);
    for (const name of [gift.net, EVERYBODY]) {
      const times = [...((await ledger.get<number[]>(name)) ?? [])];
      const index = times.indexOf(gift.at);
      if (index >= 0) times.splice(index, 1);
      if (times.length) await ledger.put(name, times);
      else await ledger.delete(name);
    }
  });
}

/** Sends one gift, or says why not. `ip` is the visitor's address as Cloudflare saw it. */
export async function giveUsdc(env: FaucetEnv, ledger: Ledger, address: unknown, ip: string): Promise<FaucetAnswer> {
  const faucet = setup(env);
  if (!faucet) return OFF;
  const { connection, amount, wallet } = faucet;

  let visitor: PublicKey;
  try {
    if (typeof address !== "string" || address.length > 44) throw Error("Not an address");
    visitor = new PublicKey(address);
    if (!PublicKey.isOnCurve(visitor.toBytes()) || visitor.equals(wallet.publicKey)) throw Error("Not a wallet");
  } catch {
    return NOT_A_WALLET;
  }

  const key = `wallet:${visitor.toBase58()}`;
  const today = no(429, "today", `This wallet already got its ${usdc(amount)} USDC. You can ask again tomorrow.`);
  const onItsWay = no(409, "wait", "Your USDC is already on its way. Give it a minute.");

  // An earlier gift that nobody saw arrive: ask the chain what became of it.
  const open = await ledger.get<Gift>(key);
  if (open && !open.landed && Date.now() - open.at < DAY) {
    if (!open.signature) {
      if (Date.now() - open.at < STUCK_MS) return onItsWay;
    } else {
      try {
        // the height first: a transfer that is missing after its last block has passed can no longer arrive
        const height = await connection.getBlockHeight("confirmed");
        const { value: [status] } = await connection.getSignatureStatuses([open.signature], { searchTransactionHistory: true });
        if (status && !status.err) {
          await ledger.put<Gift>(key, { ...open, landed: true });
          return today;
        }
        if (!status && height <= (open.until ?? 0) + LATE_BLOCKS) return onItsWay;
      } catch {
        return onItsWay; // not knowing is no reason to pay twice
      }
    }
    await release(ledger, key, open);
  }

  let gift: Gift = { at: Date.now(), net: await inTurn(() => networkKey(ledger, ip)) };
  const refused = await inTurn(async () => {
    const before = await ledger.get<Gift>(key);
    if (before && gift.at - before.at < DAY) return before.landed ? today : onItsWay;
    const recent = async (name: string) => ((await ledger.get<number[]>(name)) ?? []).filter((time) => gift.at - time < DAY);
    const [here, everybody] = [await recent(gift.net), await recent(EVERYBODY)];
    if (here.length >= PER_NETWORK) return no(429, "network", `${PER_NETWORK} wallets on your network already got USDC today.`);
    if (everybody.length >= PER_DAY) return no(429, "network", "Our faucet has given away all it can today.");
    await ledger.put(gift.net, [...here, gift.at]);
    await ledger.put(EVERYBODY, [...everybody, gift.at]);
    await ledger.put(key, gift);
    return null;
  });
  if (refused) return refused;
  const giveUp = async (answer: FaucetAnswer) => {
    await release(ledger, key, gift);
    return answer;
  };

  const from = tokenAccount(wallet.publicKey);
  const to = tokenAccount(visitor);
  let raw: Buffer, signature: string;
  try {
    const [lamports, ours, theirs] = await connection.getMultipleAccountsInfo([wallet.publicKey, from, to]);
    const has = balanceOf(theirs);
    if (has >= ENOUGH) return await giveUp(no(409, "enough", `Your wallet already has ${usdc(has)} USDC. That is enough for every tour.`));
    if (balanceOf(ours) < amount || (lamports?.lamports ?? 0) < MIN_LAMPORTS) return await giveUp(EMPTY);

    const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
    const tx = new Transaction({ feePayer: wallet.publicKey, blockhash, lastValidBlockHeight }).add(
      ComputeBudgetProgram.setComputeUnitLimit({ units: 100_000 }),
      ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 20_000 }),
      openAccount(wallet.publicKey, to, visitor),
      transfer(from, to, wallet.publicKey, amount),
    );
    tx.sign(wallet);
    raw = tx.serialize();
    signature = base58(tx.signature!);
    // Only the gift that is still in the ledger may be paid: if this one was slow, a later click has taken its place.
    const signed: Gift = { ...gift, signature, until: lastValidBlockHeight };
    const mine = await inTurn(async () => {
      if (!same(await ledger.get<Gift>(key), gift)) return false;
      await ledger.put(key, signed);
      return true;
    });
    if (!mine) return onItsWay;
    gift = signed;
  } catch {
    return giveUp(SILENT);
  }

  const stopAt = Date.now() + WAIT_MS;
  for (let round = 0; Date.now() < stopAt; round++) {
    try {
      // The first send is checked by the node. Later ones repeat the same bytes, which cannot pay twice.
      if (round % 4 === 0) await connection.sendRawTransaction(raw, { skipPreflight: round > 0, preflightCommitment: "confirmed", maxRetries: 2 });
    } catch (error) {
      if (round === 0 && error instanceof SendTransactionError && !/Blockhash not found/i.test(error.message)) {
        console.error("faucet: the node refused the transfer"); // Server log only.
        return giveUp(no(502, "failed", "Solana devnet refused the transfer. Nothing was sent. Try again in a minute."));
      }
    }
    await sleep(POLL_MS);
    try {
      const { value: [status] } = await connection.getSignatureStatuses([signature]);
      if (status?.err) return giveUp(no(502, "failed", "The transfer failed on Solana devnet. Try again in a minute."));
      if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") {
        await ledger.put<Gift>(key, { ...gift, landed: true });
        return { status: 200, body: { signature, amount: Number(amount) / 1e6, pending: false } };
      }
    } catch { /* a busy node: look again */ }
  }
  return { status: 202, body: { signature, amount: Number(amount) / 1e6, pending: true } };
}

function openAccount(payer: PublicKey, account: PublicKey, owner: PublicKey) {
  return new TransactionInstruction({
    programId: ATA_PROGRAM, data: Buffer.from([1]), // create it, or do nothing when it is there
    keys: [
      { pubkey: payer, isSigner: true, isWritable: true },
      { pubkey: account, isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: false, isWritable: false },
      { pubkey: MINT, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: TOKEN_PROGRAM, isSigner: false, isWritable: false },
    ],
  });
}

function transfer(from: PublicKey, to: PublicKey, owner: PublicKey, amount: bigint) {
  const data = Buffer.alloc(10);
  data.writeUInt8(12, 0); // TransferChecked: the mint and its six decimals are part of the instruction
  data.writeBigUInt64LE(amount, 1);
  data.writeUInt8(6, 9);
  return new TransactionInstruction({
    programId: TOKEN_PROGRAM, data,
    keys: [
      { pubkey: from, isSigner: false, isWritable: true },
      { pubkey: MINT, isSigner: false, isWritable: false },
      { pubkey: to, isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: true, isWritable: false },
    ],
  });
}

type Stock = "full" | "empty" | "silent";
let known: { wallet: string; at: number; stock: Stock } | null = null;

async function count({ wallet, connection, amount }: Setup): Promise<Stock> {
  try {
    const [lamports, ours] = await connection.getMultipleAccountsInfo([wallet.publicKey, tokenAccount(wallet.publicKey)]);
    return balanceOf(ours) >= amount && (lamports?.lamports ?? 0) >= MIN_LAMPORTS ? "full" : "empty";
  } catch {
    return "silent"; // devnet did not answer: the page offers Circle's faucet
  }
}

/**
 * Whether there is money for one more gift. One read of the chain serves everybody who asks within 20 seconds.
 * Only the finished answer is shared, never the running read: on Cloudflare a read ends with the visitor who started
 * it, and anybody else waiting for it would wait for ever.
 */
async function stock(faucet: Setup): Promise<Stock> {
  const wallet = faucet.wallet.publicKey.toBase58();
  if (known?.wallet === wallet && Date.now() - known.at < STATUS_FRESH_MS) return known.stock;
  const now = await count(faucet);
  known = { wallet, at: Date.now(), stock: now };
  return now;
}

/** A request body with one short address in it, or null. */
async function askedFor(request: Request): Promise<string | null> {
  const reader = request.body?.getReader();
  if (!reader) return null;
  let text = "";
  const decoder = new TextDecoder();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
    if (text.length > 200) {
      await reader.cancel();
      return null;
    }
  }
  try {
    const { wallet } = JSON.parse(text) as { wallet?: unknown };
    return typeof wallet === "string" ? wallet : null;
  } catch {
    return null;
  }
}

/**
 * The /api/faucet route: GET says whether there is money, POST {"wallet": "..."} sends it. `give` runs where the
 * ledger lives; without a ledger (a branch preview) it is null and the faucet is off.
 */
export async function faucetRoute(
  request: Request, env: FaucetEnv, give: ((wallet: string, ip: string) => Promise<FaucetAnswer>) | null,
): Promise<Response> {
  const cors = headers(request, env);
  const faucet = give && setup(env);
  if (request.method === "OPTIONS") return new Response(null, { status: cors ? 204 : 403, headers: cors ?? undefined });
  if (request.method === "GET") {
    if (request.headers.has("origin") && !cors) return Response.json({ available: false, amount: 0 }, { status: 403 });
    const body = faucet ? { available: (await stock(faucet)) === "full", amount: Number(faucet.amount) / 1e6 } : { available: false, amount: 0 };
    return Response.json(body, { headers: cors ?? { "Cache-Control": "no-store" } });
  }
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "GET, POST, OPTIONS" } });
  if (!cors) return Response.json({ code: "off", error: "Only the Greenroom site can use this faucet." }, { status: 403 });
  const wallet = await askedFor(request);
  let answer: FaucetAnswer;
  try {
    const left = wallet !== null && faucet ? await stock(faucet) : null;
    if (wallet === null) answer = NOT_A_WALLET;
    else if (!give || !left) answer = OFF;
    else if (left === "empty") answer = EMPTY;
    else if (left === "silent") answer = SILENT;
    else answer = await give(wallet, request.headers.get("cf-connecting-ip") ?? "local");
  } catch (error) {
    console.error("faucet: the ledger failed", error instanceof Error ? error.name : "error");
    answer = OFF;
  }
  if (answer.status === 200 || answer.status === 202) known = null; // the balance changed: look again
  return Response.json(answer.body, { status: answer.status, headers: cors });
}
