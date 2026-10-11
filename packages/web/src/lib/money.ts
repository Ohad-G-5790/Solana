import { FANS_PER_TICKET, LAMPORTS_PER_EURO } from "./config";

/**
 * One money model for the whole site: every amount becomes euros at full scale,
 * then shows in the currency the visitor picked (EUR, USD as USDC, SOL, BTC).
 *
 * On devnet, money is play money, and what a lamport stands for depends on who
 * set the price:
 *  - "app": tours booked in the dashboard, €1 of ticket price is LAMPORTS_PER_EURO
 *    lamports;
 *  - "agents": prices the agents set from the seed world (the recorded demo tour),
 *    where a typical €20 ticket is 0.01 devnet SOL.
 * One ticket on chain stands for FANS_PER_TICKET fans, so ticket money on chain
 * is FANS_PER_TICKET times smaller than the full-scale amount.
 */
export type Scale = "app" | "agents";
export const AGENT_LAMPORTS_PER_EURO = 500_000;

const perEuro = (scale: Scale) => (scale === "app" ? LAMPORTS_PER_EURO : AGENT_LAMPORTS_PER_EURO);
const num = (x: number | bigint | { toString(): string }) => Number(x.toString());

/**
 * Where the tour is not at hand (a venue's list of proposals), the ticket price
 * tells the two scales apart: dashboard tickets (€10 to €50) are 100,000 to
 * 500,000 lamports on chain, the agents' tickets 1,000,000 and up.
 */
export function scaleOfTicketPrice(lamports: number | bigint | { toString(): string }): Scale {
  return num(lamports) < 1_000_000 ? "app" : "agents";
}

/** A ticket price on chain: what one fan pays, in euros. */
export function ticketEuro(lamports: number | bigint | { toString(): string }, scale: Scale): number {
  return num(lamports) / perEuro(scale);
}
/** Ticket money on chain (escrow, payouts, refunds): the full-scale amount in euros. */
export function totalEuro(lamports: number | bigint | { toString(): string }, scale: Scale): number {
  return ticketEuro(lamports, scale) * FANS_PER_TICKET;
}

export type Currency = "EUR" | "USD" | "SOL" | "BTC";
export const CURRENCIES: { id: Currency; label: string; title: string }[] = [
  { id: "EUR", label: "EUR", title: "Euro" },
  { id: "USD", label: "USD", title: "US dollar (USDC, 1:1)" },
  { id: "SOL", label: "SOL", title: "Solana" },
  { id: "BTC", label: "BTC", title: "Bitcoin" },
];

/** What one unit of each currency is worth in euros, and when that was read. */
export interface Rates {
  usd: number;
  sol: number;
  btc: number;
  at: number;
}

/** CoinGecko's free price API: SOL, BTC and USDC (for the dollar) in euros. */
export const RATES_URL = "https://api.coingecko.com/api/v3/simple/price?ids=solana,bitcoin,usd-coin&vs_currencies=eur";

export function parseRates(json: unknown, at = Date.now()): Rates | null {
  const j = json as { solana?: { eur?: number }; bitcoin?: { eur?: number }; "usd-coin"?: { eur?: number } } | null;
  const sol = j?.solana?.eur;
  const btc = j?.bitcoin?.eur;
  const usd = j?.["usd-coin"]?.eur;
  return sol && btc && usd ? { sol, btc, usd, at } : null;
}

function fixed(n: number, digits: number): string {
  return n.toLocaleString("en", { minimumFractionDigits: 0, maximumFractionDigits: digits });
}

/** An amount in euros, written in the chosen currency (euros when the rates are not known). */
export function formatMoney(eur: number, currency: Currency, rates: Rates | null): string {
  const cur = currency !== "EUR" && !rates ? "EUR" : currency;
  const abs = Math.abs(eur);
  if (cur === "EUR" || cur === "USD") {
    const v = cur === "USD" ? eur / rates!.usd : eur;
    const sign = cur === "USD" ? "$" : "€";
    // whole amounts for tours, cents for a ticket price
    return `${v < 0 ? "-" : ""}${sign}${fixed(Math.abs(v), abs >= 100 ? 0 : 2)}`;
  }
  const v = eur / (cur === "SOL" ? rates!.sol : rates!.btc);
  const a = Math.abs(v);
  const text = a >= 100 ? fixed(v, 0) : a >= 1 ? fixed(v, 2) : v.toLocaleString("en", { maximumSignificantDigits: 3 });
  return `${text} ${cur}`;
}

/** Text written in euros ("tickets at €20"): the amounts in the chosen currency. */
export function moneyText(text: string, money: (eur: number) => string): string {
  return text.replace(/€(\d[\d,]*(?:\.\d+)?)/g, (_, n: string) => money(Number(n.replace(/,/g, ""))));
}
