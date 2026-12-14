/**
 * A Solana JSON-RPC relay for the site's pages: how they reach Helius.
 *
 * The public devnet endpoint rate-limits by IP address, and a shared network (a venue's Wi-Fi, a
 * demo laptop that just ran the test suite) can be refused outright. The pages therefore call
 * Solana through the site itself, which forwards to the keyed devnet RPC the sponsor relay already
 * uses (CAPSTONE_SPONSOR_RPC_URL). The key never reaches the browser.
 *
 * Only the site's own pages may call it (the sponsor relay's origin rule), and only the methods the
 * pages use are forwarded; whole-program reads only for Greenroom's own programs. Runtime-neutral (Fetch API only): it runs in the Cloudflare Worker and in
 * the Next.js route for local development.
 */
import { headers, programAddress, type SponsorEnv } from "./capstone-sponsor";
import { PROGRAM_ID } from "./config";

const METHODS = new Set([
  "getAccountInfo", "getMultipleAccounts", "getBalance", "getTokenAccountBalance", "getLatestBlockhash",
  "getBlockHeight", "getSignatureStatuses", "sendTransaction", "simulateTransaction",
  "getMinimumBalanceForRentExemption", "getSlot", "getVersion", "getGenesisHash", "getBlockTime", "getSignaturesForAddress", "getTransaction", "getProgramAccounts",
]);
const MAX_BODY = 16_384;
const MAX_BATCH = 20;
const PER_MINUTE = 900; // per Worker isolate: a demo run makes about 250 requests

let windowEnds = Date.now() + 60_000;
let used = 0;

type Call = { jsonrpc?: unknown; method?: unknown; params?: unknown };

async function readBody(request: Request): Promise<string> {
  const reader = request.body?.getReader();
  if (!reader) throw Error("Missing request body");
  const decoder = new TextDecoder();
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
    if (text.length > MAX_BODY) {
      await reader.cancel();
      throw Error("Request is too large");
    }
  }
  return text + decoder.decode();
}

export async function rpcRelay(request: Request, env: SponsorEnv): Promise<Response> {
  const cors = headers(request, env);
  if (request.method === "OPTIONS") return new Response(null, { status: cors ? 204 : 403, headers: cors ?? undefined });
  if (!cors) return Response.json({ error: "Origin is not allowed." }, { status: 403 });
  const reply = (error: string, status: number) => Response.json({ error }, { status, headers: cors });
  if (request.method !== "POST") return reply("Use POST.", 405);
  const upstream = env.CAPSTONE_SPONSOR_RPC_URL;
  if (!upstream) return reply("No devnet RPC is configured.", 503);

  const own: unknown[] = [PROGRAM_ID, programAddress(env)];
  let body: string;
  try {
    body = await readBody(request);
    const parsed: unknown = JSON.parse(body);
    const calls = (Array.isArray(parsed) ? parsed : [parsed]) as Call[];
    if (!calls.length || calls.length > MAX_BATCH) throw Error("Bad batch size");
    for (const call of calls) {
      if (!call || call.jsonrpc !== "2.0" || typeof call.method !== "string" || !METHODS.has(call.method)) {
        throw Error("Method not allowed");
      }
      if (call.method === "getProgramAccounts" && !(Array.isArray(call.params) && own.includes(call.params[0]))) throw Error("Program not allowed");
    }
  } catch {
    return reply("Not an allowed Solana RPC request.", 400);
  }

  if (Date.now() >= windowEnds) {
    windowEnds = Date.now() + 60_000;
    used = 0;
  }
  if (++used > PER_MINUTE) {
    const wait = String(Math.max(1, Math.ceil((windowEnds - Date.now()) / 1000)));
    return Response.json({ error: "Too many requests. Try again in a minute." }, { status: 429, headers: { ...cors, "Retry-After": wait } });
  }

  try {
    const response = await fetch(upstream, { method: "POST", headers: { "Content-Type": "application/json" }, body });
    const wait = response.headers.get("Retry-After");
    return new Response(response.body, {
      status: response.status,
      headers: { ...cors, "Content-Type": response.headers.get("Content-Type") ?? "application/json", ...(wait ? { "Retry-After": wait } : {}) },
    });
  } catch (error) {
    // Server log only; the upstream URL holds a key and never goes to the browser.
    console.error("capstone rpc: upstream failed", error instanceof Error ? error.name : "error");
    return reply("The devnet RPC is unreachable.", 502);
  }
}
