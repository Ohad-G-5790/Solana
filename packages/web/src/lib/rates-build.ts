import { parseRates, RATES_URL, type Rates } from "./money";

/**
 * Exchange rates read once while the site is built, so a visitor who picks
 * USD, SOL or BTC sees amounts at once (the browser refreshes them when they
 * are old). No network at build time: none, and the browser reads them.
 */
export async function buildRates(): Promise<Rates | null> {
  try {
    const r = await fetch(RATES_URL, { signal: AbortSignal.timeout(5000), cache: "force-cache" });
    return r.ok ? parseRates(await r.json()) : null;
  } catch {
    return null;
  }
}
