/**
 * Cloudflare Worker for greenroomtours.com (wrangler.jsonc, Worker "solana").
 * Serves the static export from packages/web/out and answers one dynamic
 * route: the capstone sponsorship relay at /api/capstone/sponsor.
 * The processing-wallet key is the Worker secret CAPSTONE_SPONSOR_KEYPAIR.
 */
import { sponsorOptions, sponsorStatus, sponsorSubmit, type SponsorEnv } from "./lib/capstone-sponsor";

type Env = SponsorEnv & { ASSETS: { fetch(request: Request): Promise<Response> } };

const ROUTE = "/api/capstone/sponsor";

const worker = {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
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
