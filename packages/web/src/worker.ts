/**
 * Cloudflare Worker for greenroomtours.com (wrangler.jsonc, Worker "solana").
 * Serves the static export from packages/web/out and answers three dynamic
 * routes: the capstone sponsorship relay at /api/capstone/sponsor, the devnet
 * RPC relay the capstone demo page reads Solana through at /api/capstone/rpc,
 * and the test-USDC faucet at /api/faucet.
 * The processing-wallet key is the Worker secret CAPSTONE_SPONSOR_KEYPAIR, the
 * faucet wallet's key is FAUCET_KEYPAIR; all three use the keyed devnet RPC in
 * CAPSTONE_SPONSOR_RPC_URL.
 */
import { rpcRelay } from "./lib/capstone-rpc";
import { sponsorOptions, sponsorStatus, sponsorSubmit } from "./lib/capstone-sponsor";
import { DAY, faucetRoute, giveUsdc, sweepLedger, type FaucetAnswer, type FaucetEnv, type Ledger } from "./lib/faucet";

type Namespace = { idFromName(name: string): unknown; get(id: unknown): { fetch(request: Request): Promise<Response> } };
type Env = FaucetEnv & { ASSETS: { fetch(request: Request): Promise<Response> }; FAUCET?: Namespace };

const ROUTE = "/api/capstone/sponsor";
const RPC_ROUTE = "/api/capstone/rpc";
const FAUCET_ROUTE = "/api/faucet";

/**
 * The faucet's ledger: one Durable Object for the whole site, so the limits hold whichever Cloudflare machine a
 * visitor reaches. An alarm deletes every entry a day after it was written.
 */
export class Faucet {
  constructor(
    private readonly state: { storage: Ledger & { getAlarm(): Promise<number | null>; setAlarm(at: number): Promise<void> } },
    private readonly env: Env,
  ) {}

  async fetch(request: Request): Promise<Response> {
    const { wallet, ip } = (await request.json()) as { wallet: string; ip: string };
    // before anything is written down, so that it is deleted even if this machine stops half-way
    if ((await this.state.storage.getAlarm()) === null) await this.state.storage.setAlarm(Date.now() + DAY);
    return Response.json(await giveUsdc(this.env, this.state.storage, wallet, ip));
  }

  async alarm() {
    const next = await sweepLedger(this.state.storage);
    if (next !== null) await this.state.storage.setAlarm(next);
  }
}

async function give(namespace: Namespace, wallet: string, ip: string): Promise<FaucetAnswer> {
  const ledger = namespace.get(namespace.idFromName("greenroom"));
  const response = await ledger.fetch(new Request("https://faucet.internal/", { method: "POST", body: JSON.stringify({ wallet, ip }) }));
  return (await response.json()) as FaucetAnswer;
}

const worker = {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === RPC_ROUTE || pathname === `${RPC_ROUTE}/`) return rpcRelay(request, env);
    if (pathname === FAUCET_ROUTE || pathname === `${FAUCET_ROUTE}/`) {
      const { FAUCET: ledger } = env; // a branch preview has none, and no faucet
      return faucetRoute(request, env, ledger ? (wallet, ip) => give(ledger, wallet, ip) : null);
    }
    if (pathname === ROUTE || pathname === `${ROUTE}/`) {
      if (request.method === "OPTIONS") return sponsorOptions(request, env);
      if (request.method === "GET") return sponsorStatus(request, env);
      if (request.method === "POST") return sponsorSubmit(request, env);
      return new Response(null, { status: 405, headers: { Allow: "GET, POST, OPTIONS" } });
    }
    return env.ASSETS.fetch(request);
  },
};

export default worker;
