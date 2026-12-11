import { rpcRelay } from "@/lib/capstone-rpc";
import type { SponsorEnv } from "@/lib/capstone-sponsor";

export const runtime = "nodejs";

// The checks live in lib/capstone-rpc.ts, shared with the Cloudflare Worker (src/worker.ts).
const env = () => process.env as SponsorEnv;

export function OPTIONS(request: Request) {
  return rpcRelay(request, env());
}

export function POST(request: Request) {
  return rpcRelay(request, env());
}
