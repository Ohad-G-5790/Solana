# Deploy the Greenroom capstone

The integrated `/capstone` page uses the USDC escrow in the separate `capstone/` workspace. The original tour and demo pages use the existing SOL program and deployment. Use a new address for the capstone program because the account and instruction layouts differ.

## Set up the devnet program

Build and initialize the new deployment using [the capstone deployment guide](../capstone/DEPLOY.md). Provide a six-decimal devnet USDC mint, Greenroom's receiving wallet and its associated token account, and a dedicated processing wallet. Give the processing wallet only the SOL budget needed for the test. The browser and sponsorship relay must use the same cluster and program address.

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

The Cloudflare Worker uses a separate Previews Base configuration. Its Preview command runs the static export before uploading it: `npm run build:static -w @greenroom/web && npx wrangler preview`. The repository supplies the required `previews` block and a Wrangler build hook that generates missing static assets even when the branch uses the default Preview command.

## Verify the deployed configuration

Connect test wallets and verify proposal and venue acceptance, USDC checkout, sales-target evaluation, venue-funded check-in, post-show confirmation and finalization, and refund or settlement. Use a local test clock for deadline boundaries. The production-style smoke test needs an initialized deployment, funded test wallets, and a matching processing relay.

Professional payments use the separate workflow under `capstone/private-payments`. Live Helius payments remain disabled pending proof of confidentiality across funding and withdrawal and exactly-once recipient fees. The site exposes that availability status.

## Regression checks

Run the contract tests with `npm exec --workspace @greenroom/web -- tsx --test tests/capstone-contract.test.ts`. After starting a local production preview on port 3086, run `node qa/src/capstone-smoke.mjs` with Chromium installed. The browser test checks navigation, setup and configured show rendering with fixture RPC responses at mobile and desktop widths. The signed contract tests verify the browser-to-relay inputs with mocked RPC submission.
