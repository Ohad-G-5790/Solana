import { faucetRoute, giveUsdc, type FaucetEnv, type Ledger } from "@/lib/faucet";

export const runtime = "nodejs";

// The checks live in lib/faucet.ts, shared with the Cloudflare Worker (src/worker.ts). Here the ledger is this
// process's memory: good for local development, gone after a restart.
const book = new Map<string, unknown>();
const ledger: Ledger = {
  get: async <T>(key: string) => book.get(key) as T | undefined,
  put: async (key, value) => void book.set(key, value),
  delete: async (key) => book.delete(key),
  list: async <T>({ prefix }: { prefix: string }) => new Map([...book].filter(([key]) => key.startsWith(prefix)) as [string, T][]),
};

function answer(request: Request) {
  const env = process.env as FaucetEnv;
  return faucetRoute(request, env, (wallet, ip) => giveUsdc(env, ledger, wallet, ip));
}

export const OPTIONS = answer;
export const GET = answer;
export const POST = answer;
