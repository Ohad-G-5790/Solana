export const RPC_URL = process.env.NEXT_PUBLIC_RPC_URL ?? "https://api.devnet.solana.com";
export const PROGRAM_ID = process.env.NEXT_PUBLIC_PROGRAM_ID ?? "4KSaYomRjbnijK1yAELZEGFMPsoPE6u7unY2T6mASUT8";
export const CLUSTER = process.env.NEXT_PUBLIC_CLUSTER ?? (/127\.0\.0\.1|localhost/.test(RPC_URL) ? "localnet" : "devnet");
/** How often pages re-read chain state: public RPCs rate-limit, a local validator does not. */
export const POLL_MS = CLUSTER === "localnet" ? 4000 : 15_000;
/** Prefix for fetches and links when the site is served under a sub-path (GitHub project pages). */
/**
 * The demo clock: one tour day is this many seconds between show dates on
 * chain (the agents and the browser booking both use it), so the dashboard can
 * turn dates back into "Day 3".
 */
export const DEMO_DAY_SEC = 2;
/** Devnet play money: a euro of ticket price is 10,000 lamports, so simulated fans can afford whole tours. */
export const LAMPORTS_PER_EURO = 10_000;
/** On devnet a show sells a sample of the room: one on-chain ticket stands for this many fans. */
export const FANS_PER_TICKET = 20;
/** The region the dashboard writes on tours it books; tells them apart from agent-booked tours. */
export const APP_REGION = "Greenroom app";
/** Ticket sales of a dashboard booking run this long before each show's deadline. */
export const SALES_SEC = 40 * 60;
/**
 * Where the email sign-ups go: the Google Sheet's Apps Script web app
 * (scripts/signup-sheet.gs). A build can point it elsewhere with
 * NEXT_PUBLIC_SIGNUP_URL; only an explicitly empty value hides the forms.
 * Cloudflare's own build of greenroomtours.com gets no NEXT_PUBLIC_*
 * settings, so the production values are the defaults here.
 */
export const SIGNUP_URL = process.env.NEXT_PUBLIC_SIGNUP_URL ?? "https://script.google.com/macros/s/AKfycbzA2vwWOATCPKEMqpTcOjjEcKwOm6aiWfSRMFGj7r7VIoSqpueM6YbcHJ_hPVHnkFlF/exec";
export const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
/**
 * The site's RPC relay (lib/capstone-rpc.ts): the Worker at greenroomtours.com, or the Next.js route in a Node
 * build. A static build under a base path (GitHub Pages) has none and reads the public endpoint.
 */
export const RELAY_PATH = process.env.NEXT_PUBLIC_STATIC === "1" && BASE_PATH ? "" : `${BASE_PATH}/api/capstone/rpc`;
/**
 * Where the 10% platform fee of every booked show goes (a payee paid at
 * settlement): Greenroom's wallet, the one the owner gave. A build can point
 * it elsewhere with NEXT_PUBLIC_PLATFORM_WALLET (repository variable
 * GREENROOM_PLATFORM_WALLET); only an explicitly empty value books shows
 * without the fee. The default matters: Cloudflare's own build of
 * greenroomtours.com gets no NEXT_PUBLIC_* settings.
 */
export const PLATFORM_WALLET = process.env.NEXT_PUBLIC_PLATFORM_WALLET ?? "VWmCwdcsueHfRemR2jKfxCvBTfzzr1R7aQpZrkN112a";

/** Free devnet money: Circle's faucet gives 20 test USDC per request, Solana's gives test SOL. */
export const USDC_FAUCET = "https://faucet.circle.com/";
/** Solana's faucet opens with the address filled in. */
export const solFaucet = (address?: string) => `https://faucet.solana.com/${address ? `?walletAddress=${address}&amount=1` : ""}`;

export function explorerUrl(kind: "address" | "tx", value: string): string {
  const base = `https://explorer.solana.com/${kind}/${value}`;
  if (CLUSTER === "localnet") return `${base}?cluster=custom&customUrl=${encodeURIComponent(RPC_URL)}`;
  if (CLUSTER === "mainnet") return base;
  return `${base}?cluster=${CLUSTER}`;
}
