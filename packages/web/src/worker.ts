/**
 * Cloudflare Worker for greenroomtours.com (wrangler.jsonc, Worker "solana").
 * Serves the static export from packages/web/out and answers two dynamic
 * routes: the capstone sponsorship relay at /api/capstone/sponsor, and the
 * devnet RPC relay the capstone demo page reads Solana through at /api/capstone/rpc.
 * The processing-wallet key is the Worker secret CAPSTONE_SPONSOR_KEYPAIR;
 * both relays use the keyed devnet RPC in CAPSTONE_SPONSOR_RPC_URL.
 */
import { rpcRelay } from "./lib/capstone-rpc";
import { sponsorOptions, sponsorStatus, sponsorSubmit, type SponsorEnv } from "./lib/capstone-sponsor";

type Env = SponsorEnv & { ASSETS: { fetch(request: Request): Promise<Response> } };

const ROUTE = "/api/capstone/sponsor";
const RPC_ROUTE = "/api/capstone/rpc";

const worker = {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === RPC_ROUTE || pathname === `${RPC_ROUTE}/`) return rpcRelay(request, env);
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
