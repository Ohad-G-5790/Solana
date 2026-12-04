import { Buffer } from "node:buffer";
import { Connection, Keypair, PublicKey, Transaction } from "@solana/web3.js";
import idl from "@/idl/capstone.json";

export const runtime = "nodejs";

const operations = new Map([
  ["buy_ticket", { length: 10, actor: "buyer" }],
  ["fund_scan_budget", { length: 8, actor: "venue" }],
  ["record_check_in", { length: 11, actor: "door_staff" }],
]);

type Meta = { name: string; signer?: boolean; accounts?: Meta[]; address?: string };
const flatten = (accounts: Meta[]): Meta[] => accounts.flatMap(account => account.accounts ? flatten(account.accounts) : [account]);

// This process has a hard submission ceiling. Use a single instance and a dedicated
// wallet with a capped SOL balance. A multi-instance relay needs a shared quota.
const period = 60 * 60 * 1000;
let resetsAt = Date.now() + period;
let attempts = 0;
const actorAttempts = new Map<string, number>();
const inFlight = new Set<string>();

function headers(request: Request) {
  const origin = request.headers.get("origin");
  const allowed = (process.env.CAPSTONE_SPONSOR_ORIGIN ?? "").split(",").map(value => value.trim());
  return origin && allowed.includes(origin) ? {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Vary": "Origin",
    "Cache-Control": "no-store",
  } : null;
}

export function OPTIONS(request: Request) {
  const cors = headers(request);
  return new Response(null, { status: cors ? 204 : 403, headers: cors ?? undefined });
}

export function GET(request: Request) {
  const cors = headers(request);
  if (request.headers.has("origin") && !cors) {
    return Response.json({ available: false }, { status: 403 });
  }
  const available = Boolean(process.env.CAPSTONE_SPONSOR_KEYPAIR &&
    process.env.CAPSTONE_SPONSOR_RPC_URL && process.env.NEXT_PUBLIC_CAPSTONE_PROGRAM_ID &&
    process.env.CAPSTONE_SPONSOR_ORIGIN);
  return Response.json({ available }, { headers: cors ?? { "Cache-Control": "no-store" } });
}

async function smallBody(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) throw Error("Missing request body");
  let length = 0;
  const chunks: Uint8Array[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > 4096) {
      await reader.cancel();
      throw Error("Request is too large");
    }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as { transaction?: unknown };
}

export async function POST(request: Request) {
  const cors = headers(request);
  if (!cors) return Response.json({ error: "Origin is not configured for sponsorship." }, { status: 403 });
  const reply = (error: string, status: number) => Response.json({ error }, { status, headers: cors });
  const keyJson = process.env.CAPSTONE_SPONSOR_KEYPAIR;
  const rpc = process.env.CAPSTONE_SPONSOR_RPC_URL;
  const programId = process.env.NEXT_PUBLIC_CAPSTONE_PROGRAM_ID;
  if (!keyJson || !rpc || !programId) return reply("The processing wallet is not configured.", 503);

  let sponsor: Keypair;
  let program: PublicKey;
  try {
    const secret: unknown = JSON.parse(keyJson);
    if (!Array.isArray(secret) || secret.length !== 64 ||
        !secret.every(byte => Number.isInteger(byte) && byte >= 0 && byte <= 255)) {
      throw Error("Invalid sponsor key");
    }
    sponsor = Keypair.fromSecretKey(Uint8Array.from(secret));
    program = new PublicKey(programId);
  } catch {
    return reply("The processing wallet configuration is invalid.", 503);
  }

  let tx: Transaction;
  let user: PublicKey;
  let isScan = false;
  try {
    const body = await smallBody(request);
    if (typeof body.transaction !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(body.transaction)) {
      throw Error("Invalid transaction encoding");
    }
    const raw = Buffer.from(body.transaction, "base64");
    if (raw.length > 1232) throw Error("Transaction is too large");
    tx = Transaction.from(raw);
    const [ix] = tx.instructions;
    if (tx.instructions.length !== 1 || !ix.programId.equals(program) ||
        !tx.feePayer?.equals(sponsor.publicKey)) throw Error("Wrong program, fee payer, or instruction count");
    const definition = idl.instructions.find(candidate =>
      operations.has(candidate.name) && Buffer.from(candidate.discriminator).equals(ix.data.subarray(0, 8)));
    const operation = definition && operations.get(definition.name);
    if (!definition || !operation || ix.data.length !== operation.length) throw Error("Unsupported instruction");
    isScan = definition.name === "record_check_in";
    const metas = flatten(definition.accounts);
    if (metas.length !== ix.keys.length) throw Error("Unexpected account count");
    const actor = ix.keys[metas.findIndex(meta => meta.name === operation.actor)];
    user = actor.pubkey;
    if (!actor.isSigner || user.equals(sponsor.publicKey)) throw Error("Invalid wallet signer");
    for (const [index, meta] of metas.entries()) {
      const account = ix.keys[index];
      const isSponsor = account.pubkey.equals(sponsor.publicKey);
      if (isSponsor !== (meta.name === "processor")) throw Error("Sponsor reused in another role");
      if (Boolean(meta.signer) !== account.isSigner) throw Error("Unexpected signer");
      if (meta.signer && !isSponsor && !account.pubkey.equals(user)) throw Error("Unexpected wallet");
      if (meta.address && !account.pubkey.equals(new PublicKey(meta.address))) throw Error("Unexpected account address");
    }
    if (tx.signatures.length !== 2 || !tx.verifySignatures(false) ||
        !tx.signatures.find(signature => signature.publicKey.equals(user))?.signature ||
        tx.signatures[0].signature) throw Error("Expected one valid wallet signature");
  } catch {
    return reply("The request is not a valid sponsored Greenroom transaction.", 400);
  }

  if (Date.now() >= resetsAt) {
    attempts = 0;
    actorAttempts.clear();
    resetsAt = Date.now() + period;
  }
  const wallet = user.toBase58();
  const max = Number(process.env.CAPSTONE_SPONSOR_MAX_PER_HOUR ?? 250);
  if (!Number.isInteger(max) || max < 1 || max > 10000) return reply("The sponsorship limit is invalid.", 503);
  const perActor = actorAttempts.get(wallet) ?? 0;
  if (attempts >= max || (!isScan && perActor >= 12)) return reply("The sponsorship limit was reached. Try again later.", 429);
  const fingerprint = tx.serializeMessage().toString("base64");
  if (inFlight.has(fingerprint)) return reply("This transaction is already being submitted.", 409);
  inFlight.add(fingerprint);
  attempts++;
  actorAttempts.set(wallet, perActor + 1);
  try {
    tx.partialSign(sponsor);
    const connection = new Connection(rpc, "confirmed");
    const signature = await connection.sendRawTransaction(tx.serialize(), {
      skipPreflight: false, preflightCommitment: "confirmed", maxRetries: 2,
    });
    return Response.json({ signature }, { headers: cors });
  } catch {
    return reply("The network refused this action. Refresh the show and check the wallet balances before retrying.", 422);
  } finally {
    inFlight.delete(fingerprint);
  }
}
