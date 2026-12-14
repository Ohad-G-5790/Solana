# Greenroom — notes for AI coding agents

Monorepo: Anchor program (`programs/greenroom`), TypeScript workspaces (`packages/sdk`, `packages/world`, `packages/agents`, `packages/web`), QA bot (`qa/`). Read `README.md` first, then `docs/01-program-spec.md` and `docs/05-architecture.md`.

## Commands (run from the repo root)

- `npm run build:program` — `anchor build --tools-version v1.54 --arch v0` + IDL sync into `packages/sdk/idl` and `packages/web/src/idl`. Always rebuild and sync after changing Rust.
- `npm run test:program` — starts a local validator with the program preloaded and runs `tests/greenroom.ts` (~90 s).
- `npm run demo:fast` — full agent run on a local validator (~4 min), auto-pilot approvals. `--keep` leaves the validator up for the dashboard.
- `npm run demo:approve` — same, but the run waits for the band's decisions on the dashboard's Approvals page.
- `npx tsx src/testing/simulate.ts [--approve] [--empty-first]` (in `packages/agents`) — dev aid: one tour on an in-memory fake chain written to `data/runs/`, for working on the dashboard without a validator. Its addresses and signatures exist on no cluster.
- Site map (full list in the README): `/` is the main page for everyone (`/home` is the same page); `/dashboard` is the connected wallet's band (`components/Dashboard.tsx`, also used by `/demo`); `/demo` the demo band (guest mode, `BandSession.guest`); `/setup` asks artist or venue; `/venue` is a venue wallet's page; `/venue-demo/*` the venue demo app (Dashboard, Nights, Funds, Your agent). Connect buttons that should open the dashboard use `ConnectAndGo`.
- `npm run dev -w @greenroom/web` — dashboard; `packages/web/.env.local` points it at localnet. Band pages need a connected wallet (`components/BandSession.tsx`); the shell loads `lib/greenroom.ts` lazily and `next.config.ts` keeps `@anchor-lang/core` server-external, because Anchor's CommonJS build cannot be bundled for server rendering.
- Agents as your own band: `--band-keypair <file> --band-name ... --genre ... --draw ... --home-city ...` (`keyfile.ts` reads JSON arrays or base58 exports). Never commit key files.
- `npm run typecheck -w <pkg>`, `npm test -w @greenroom/world`, `npm test -w @greenroom/agents`.
- `npm run qa` — the QA bot. Every run counts as a loop; `npm run qa:dry` / `qa:quick` are dry runs that do not count (they write `qa/reports/dry-run.*`). The full run with the validator checks is the `qa` workflow (Actions, `count` input).
- `npm run ui-bot` — the UI bot (`qa/src/ui-bot.ts`): builds the static dashboard, walks it in Chromium with a test wallet and a faked devnet, saves screenshots to `qa/reports/ui/` (ignored). `--no-build` reuses `packages/web/out`; `UI_BOT_CHROMIUM=/opt/pw-browsers/chromium` in the cloud sandbox. Its checks are the "ux" rubric component; keep new band-facing UI passing them.
- `npm run keeper -w @greenroom/agents -- --rpc <url> --wallet <file>` — moves devnet shows along (venue accepts, fans, crank); `.github/workflows/keeper.yml` runs it every 10 minutes. Tours are booked from the browser (`packages/web/src/lib/book.ts`); after changing seed venues, regenerate `packages/web/public/venue-profiles.json` with `npx tsx src/export-venue-profiles.ts` in `packages/agents`.
- Test-USDC faucet: `/api/faucet` (`packages/web/src/lib/faucet.ts`, ledger in the `Faucet` Durable Object of `src/worker.ts`). `node scripts/faucet-wallet.mjs` sets up its wallet and secret, `--balance` shows what is left; the owner runs it, not an agent. Details in `docs/CAPSTONE-WEB-DEPLOY.md`.
- CI: `.github/workflows/program.yml` is the Linux proof (Anchor 1.2.1 container, seccomp unconfined for io_uring); `ci.yml` is Node-only (plus the UI bot). greenroomtours.com is built and served by Cloudflare Workers Builds from `main` (Worker `solana`, `wrangler.jsonc`; production settings are the defaults in `packages/web/src/lib/config.ts`); `site-check.yml` waits for the domain to serve the merged commit; `pages.yml` publishes a GitHub Pages mirror. `program-upgrade.yml` upgrades the devnet program. `@anchor-lang/core` is CommonJS: under Node 22 ESM take `BN` from `bn.js`, not from the Anchor namespace.

## Windows specifics (this repo was built on Windows 11 without WSL)

- `anchor build` must get `--tools-version v1.54`; cargo-build-sbf 4.1.0 panics for any other platform-tools version on Windows.
- The Agave 4.x `solana-test-validator` cannot unpack its genesis archive on Windows. `scripts/local-validator.mjs` uses the Solana 1.18 release validator instead, which is why the program is built for SBPF v0.
- `anchor init` / `anchor test` cannot spawn yarn/npm on Windows; tests run through `scripts/test-program.mjs`.
- Workspace `members` must list `programs/greenroom` explicitly; the `programs/*` glob fails on Windows.
- The 1.18 validator's faucet does not work; fund wallets by transfer from the mint wallet (the tests and orchestrator already do).

## Conventions

- Instruction names are `subject_verb_object`-ish and documented in the spec; keep the state machine in `state.rs` explicit.
- Agents never let the model sign: every decision has a heuristic baseline and a `validate` step (`packages/agents/src/brain.ts`).
- Nothing goes on-chain before the band approves the route (`approvals.ts`, `approver.ts`). Modules the dashboard imports (`approvals.ts`, `alternatives.ts`, `planner.ts`, `world/src/geo.ts`) stay pure: no Node APIs.
- `npm test -w @greenroom/agents` includes `orchestrator.test.ts`, which runs whole tours on `src/testing/fake-chain.ts` (~20 s). It mirrors the spec's preconditions but is not the program; `npm run test:program` is.
- Demo clocks are compressed; on-chain timestamps are plain unix seconds.
- The dashboard follows `docs/DESIGN.md`; keep tokens in `globals.css`.
- QA gate: score each part 1–10, overall ≥ 8.5 passes, stop after the fifth failed loop (see `docs/03-qa-rubric.md`).
