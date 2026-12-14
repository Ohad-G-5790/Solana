import { RELAY_PATH, RPC_URL } from "./config";
import { fetchWithin } from "./fetch-within";

/**
 * How the pages reach devnet: Helius first, through the site's own relay (lib/capstone-rpc.ts), and the public
 * endpoint while the relay is missing or busy. The public one counts by network address, so everybody on one
 * Wi-Fi shares its limit. Requests go out at most two at a time with a short gap, and when both refuse
 * (HTTP 429) the page waits 1 s, 2 s, 4 s before trying again. A local validator gets no throttling.
 */
const LOCAL = /127\.0\.0\.1|localhost/.test(RPC_URL);
const MAX_IN_FLIGHT = LOCAL ? 16 : 2;
const GAP_MS = LOCAL ? 0 : 120;

let inFlight = 0;
let lastStart = 0;
const waiting: (() => void)[] = [];
/** ms epoch until which the RPC said "too many requests" (for the UI). */
let limitedUntil = 0;
/** ms epoch until which the relay is left alone: knocking again only makes it wait longer. */
let relayRests = 0;
const REST_SEC = 10;
/** Long enough for a full account list on slow Wi-Fi. Without an end, two silent requests hold up all later ones. */
const ANSWER_MS = 25_000;

/** Single calls that lib/capstone-rpc.ts lets through. */
const RELAYED = /^\{[^[{]*"method":"(getAccountInfo|getMultipleAccounts|getBalance|getTokenAccountBalance|getLatestBlockhash|getBlockHeight|getSignatureStatuses|sendTransaction|simulateTransaction|getMinimumBalanceForRentExemption|getSlot|getBlockTime|getSignaturesForAddress|getTransaction|getProgramAccounts)"/;

async function overRelay(init?: RequestInit): Promise<Response | null> {
  if (LOCAL || !RELAY_PATH || typeof window === "undefined" || Date.now() < relayRests || typeof init?.body !== "string" || !RELAYED.test(init.body)) return null;
  const res = await fetchWithin(RELAY_PATH, init, 8_000).catch(() => null);
  if (res?.ok) return res;
  // 400: it does not take this one call, but it is well
  if (res?.status !== 400) relayRests = Date.now() + (Number(res?.headers.get("retry-after")) || REST_SEC) * 1000;
  return null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function acquire(): Promise<void> {
  if (inFlight >= MAX_IN_FLIGHT) await new Promise<void>((r) => waiting.push(r));
  inFlight++;
  const wait = lastStart + GAP_MS - Date.now();
  lastStart = Math.max(Date.now(), lastStart + GAP_MS);
  if (wait > 0) await sleep(wait);
}

function release(): void {
  inFlight--;
  waiting.shift()?.();
}

export const politeFetch: typeof fetch = async (input, init) => {
  for (let attempt = 0; ; attempt++) {
    await acquire();
    let res: Response;
    try {
      const relayed = await overRelay(init);
      if (relayed) return relayed;
      res = await fetchWithin(input, init, ANSWER_MS);
    } finally {
      release();
    }
    if (res.status !== 429 || attempt >= 3) return res;
    const backoff = 1000 * 2 ** attempt;
    limitedUntil = Date.now() + backoff;
    await sleep(backoff);
  }
};

export function rateLimitedRecently(): boolean {
  return Date.now() < limitedUntil + 15_000;
}

export function isRateLimit(e: unknown): boolean {
  return /429|rate limit/i.test(String((e as Error)?.message ?? e));
}
