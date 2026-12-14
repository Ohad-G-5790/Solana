# Deploy the Greenroom capstone

The integrated `/capstone` page uses the USDC escrow in the separate `Greenroom Tours/` workspace. The original tour and demo pages use the existing SOL program and deployment. Use a new address for the capstone program because the account and instruction layouts differ.

## Set up the devnet program

Build and initialize the new deployment using [the capstone deployment guide](../Greenroom%20Tours/DEPLOY.md). Provide a six-decimal devnet USDC mint, Greenroom's receiving wallet and its associated token account, and a dedicated processing wallet. Give the processing wallet only the SOL budget needed for the test. The browser and sponsorship relay must use the same cluster and program address.

## Run or deploy the Node web server

1. Set these **public build variables** before `npm run build -w @greenroom/web`.

   | Name | Value |
   | --- | --- |
   | `NEXT_PUBLIC_CAPSTONE_PROGRAM_ID` | Fresh, initialized capstone program address |
   | `NEXT_PUBLIC_CAPSTONE_RPC_URL` | Browser-visible devnet RPC URL |
   | `NEXT_PUBLIC_CAPSTONE_SPONSOR_URL` | `/api/capstone/sponsor` for the integrated Node server |

2. Install with `npm ci`. Start the node server with `npm run start -w @greenroom/web` after building. You can also build a container with `docker build -f Dockerfile.capstone --build-arg NEXT_PUBLIC_CAPSTONE_PROGRAM_ID=ADDRESS --build-arg NEXT_PUBLIC_CAPSTONE_RPC_URL=https://api.devnet.solana.com -t greenroom-capstone .`.
3. Inject these **server runtime variables** through your host's secret and environment settings. The relay uses a per-process quota. For a controlled devnet rollout, run one instance with a limited dedicated wallet. A public rollout needs persistent shared quotas and admission controls for sponsored requests. The origin allowlist controls browser access; it does not authenticate callers.

   | Name | Value |
   | --- | --- |
   | `CAPSTONE_SPONSOR_KEYPAIR` | JSON array of 64 bytes for the configured processing wallet. Keep server-side. |
   | `CAPSTONE_SPONSOR_RPC_URL` | Server RPC URL for the same cluster |
   | `CAPSTONE_SPONSOR_ORIGIN` | Exact public site origin, such as `https://greenroom.example.com` |
   | `CAPSTONE_SPONSOR_MAX_PER_HOUR` | Optional per-instance submission ceiling, default 250 |

For local Node testing, put the public variables and server settings in `packages/web/.env.local` and run `npm run dev -w @greenroom/web`. Set the allowed origin to `http://localhost:3000` when using that URL.

## Static Cloudflare and GitHub Pages

Set repository variables `GREENROOM_CAPSTONE_PROGRAM_ID`, `GREENROOM_CAPSTONE_RPC_URL` and `GREENROOM_CAPSTONE_SPONSOR_URL` before rebuilding. The sponsor URL must be an absolute HTTPS endpoint on a separately hosted Node server. Configure its allowed origin to your actual static-site origin. The static export itself contains no signing secrets.

### greenroomtours.com (Cloudflare Worker "solana")

The live deployment needs no separate Node server. The Worker that serves the static export (`wrangler.jsonc`, entry `packages/web/src/worker.ts`) also answers `/api/capstone/sponsor` with the same checks as the Node route (`packages/web/src/lib/capstone-sponsor.ts`). A static build at the domain root points the page at that path by default, and the program address comes from the bundled IDL, so the Cloudflare build needs no `NEXT_PUBLIC_CAPSTONE_*` settings.

| Setting | Where | Value |
| --- | --- | --- |
| `CAPSTONE_SPONSOR_KEYPAIR` | Worker secret: `npx wrangler secret put CAPSTONE_SPONSOR_KEYPAIR` | JSON array of the processing wallet's 64 bytes |
| `CAPSTONE_SPONSOR_RPC_URL` | Worker secret: `npx wrangler secret put CAPSTONE_SPONSOR_RPC_URL` | Devnet RPC URL with its API key (for example Helius). The public `api.devnet.solana.com` answers Workers with "Your IP or provider is blocked from this endpoint". Every page reads and sends through it first (`/api/capstone/rpc`); the public endpoint is the backup. |
| `CAPSTONE_SPONSOR_ORIGIN`, `CAPSTONE_SPONSOR_MAX_PER_HOUR` | `vars` in `wrangler.jsonc` | `https://greenroomtours.com`, 250 |

The relay always accepts its own origin, so branch previews work with the same secret.

### The site's own test-USDC faucet

`/api/faucet` sends a visitor's wallet 20 devnet USDC with one click (`packages/web/src/lib/faucet.ts`). No page uses it since 14 December 2026: the USDC lines on `/capstone/demo` and `/start` open Circle's faucet directly, which is easier to follow. The wallet can stay empty.

1. Run `node scripts/faucet-wallet.mjs`. It makes a separate wallet once, saves its key outside the repository (`Greenroom-backups/faucet` next to it) and stores it as the Worker secret `FAUCET_KEYPAIR`. Without that secret the faucet is off.
2. Fill the address it prints: USDC at [faucet.circle.com](https://faucet.circle.com/) (20 per address every 2 hours, so one visit there pays for one visitor) and once 1 SOL at [faucet.solana.com](https://faucet.solana.com/). For more USDC at once, ask on Circle's Discord.
3. `node scripts/faucet-wallet.mjs --balance` shows how many visitors are still covered.

| Setting | Where | Value |
| --- | --- | --- |
| `FAUCET_KEYPAIR` | Worker secret, set by the script | JSON array of the faucet wallet's 64 bytes. Devnet test money only. |
| `FAUCET_USDC` | `vars` in `wrangler.jsonc` | Test USDC per visitor, 20 |
| `FAUCET` | Durable Object in `wrangler.jsonc`; `wrangler deploy` creates it | The ledger of the last day's gifts |

Limits: one gift per wallet a day, five wallets per network a day, forty gifts a day in all, nothing for a wallet that already has 18 USDC. These slow down someone who wants to empty it. They cannot stop a person with many networks, so keep only a few days' worth of test money in the wallet. The ledger stores the wallet address, the time, the transfer's signature and a salted hash of the network address, and deletes them after a day. A transfer is paid only while its entry is still in the ledger, and one that nobody saw arrive is looked up on chain before the wallet can ask again, so a slow devnet does not pay twice. Branch previews have no ledger and therefore no faucet.

To switch the faucet off, run `npx wrangler secret delete FAUCET_KEYPAIR --name solana`. Do not roll back or revert the deploy for that: Cloudflare does not roll back past a new Durable Object class, and removing the class needs a `deleted_classes` migration.

Devnet deployment (5 December 2026, SBPF v3, initialized): program `GWbtjdfjKuSt22xNEiXg91F3gTey4UTMzTKeo3JLnytp`, config `CLjSZFSTsmvf4Uboa5p58jA27F3dtz25JXjETh462qWE`, upgrade authority `EeV7BcabkDDZksd3sVqLeQWtMXChzANkZtKapsiyRLth`, USDC mint `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU` (Circle devnet USDC; free at faucet.circle.com), Greenroom fee wallet `VWmCwdcsueHfRemR2jKfxCvBTfzzr1R7aQpZrkN112a`, processing wallet `4Y2SvzQjVdNwQZeYSRdnUzDcifeUDbe2Xcd74R4Z7Aon`. The keypairs are kept outside the repository.

### Branch previews

The Cloudflare Worker uses a separate Previews Base configuration. Its Preview command runs the static export before uploading it: `npm run build:static -w @greenroom/web && npx wrangler preview`. The repository supplies the required `previews` block and a Wrangler build hook that generates missing static assets even when the branch uses the default Preview command.

## Verify the deployed configuration

Connect test wallets and verify proposal and venue acceptance, USDC checkout, sales-target evaluation, venue-funded check-in, post-show confirmation and finalization, and refund or settlement. Use a local test clock for deadline boundaries. The production-style smoke test needs an initialized deployment, funded test wallets, and a matching processing relay.

Professional payments use the separate workflow under `Greenroom Tours/private-payments`. The confidential method is Token-2022 confidential transfers of a private USDC backed 1:1 by USDC. It is tested in LiteSVM with real zero-knowledge proofs (`private-payments/confidential-usdc`). It cannot run on devnet while the ZK ElGamal proof program is switched off there, so the site keeps professional payments unavailable, with no public fallback.

## Regression checks

Run the contract tests with `npm exec --workspace @greenroom/web -- tsx --test tests/capstone-contract.test.ts tests/faucet.test.ts`. After starting a local production preview on port 3086, run `node qa/src/capstone-smoke.mjs` with Chromium installed. The browser test checks navigation, setup and configured show rendering with fixture RPC responses at mobile and desktop widths. The signed contract tests verify the browser-to-relay inputs with mocked RPC submission.
