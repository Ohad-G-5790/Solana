import { sponsorOptions, sponsorStatus, sponsorSubmit, type SponsorEnv } from "@/lib/capstone-sponsor";

export const runtime = "nodejs";

// The checks live in lib/capstone-sponsor.ts, shared with the Cloudflare Worker (src/worker.ts).
// The environment is read on every request, as before.
const env = () => process.env as SponsorEnv;

export function OPTIONS(request: Request) {
  return sponsorOptions(request, env());
}

export function GET(request: Request) {
  return sponsorStatus(request, env());
}

export function POST(request: Request) {
  return sponsorSubmit(request, env());
}
