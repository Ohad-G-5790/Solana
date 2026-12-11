# Greenroom

**Tours that book themselves, with the deal on Solana.**

Live: [greenroomtours.com](https://greenroomtours.com) · [program on devnet](https://explorer.solana.com/address/4KSaYomRjbnijK1yAELZEGFMPsoPE6u7unY2T6mASUT8?cluster=devnet) · [source](https://github.com/Ohad-G-5790/Solana)

[![ci](https://github.com/Ohad-G-5790/Solana/actions/workflows/ci.yml/badge.svg)](https://github.com/Ohad-G-5790/Solana/actions/workflows/ci.yml) [![program](https://github.com/Ohad-G-5790/Solana/actions/workflows/program.yml/badge.svg)](https://github.com/Ohad-G-5790/Solana/actions/workflows/program.yml) [![pages](https://github.com/Ohad-G-5790/Solana/actions/workflows/pages.yml/badge.svg)](https://github.com/Ohad-G-5790/Solana/actions/workflows/pages.yml)

Every band, venue, fan and crew member has an AI agent. A band's agent takes a brief ("November, Central Europe, eight shows, we draw 400"), negotiates with venue agents, plans a route that makes geographic sense, asks the band to approve the venues and the route, and only then opens ticket sales months early. Fans pay into an on-chain escrow per show. Each show carries a sell-through threshold and a deadline: hit it and the show is confirmed; miss it and every fan is refunded automatically. After the show date the escrow is split between the band, the venue and the crew the band hired. No booker, no promoter, no deposit risk, and the band's settled shows become a track record that venues can verify on-chain.

Built for the Colosseum Crypto World's Fair hackathon (Solana track), October 2026.

> **Turbin3 capstone:** the capstone is the USDC show escrow in [`Greenroom Tours/`](Greenroom%20Tours/README.md), deployed on devnet as [`GWbtjdfjKuSt22xNEiXg91F3gTey4UTMzTKeo3JLnytp`](https://explorer.solana.com/address/GWbtjdfjKuSt22xNEiXg91F3gTey4UTMzTKeo3JLnytp?cluster=devnet). Its README has the program specification, architecture diagrams and the passing devnet tests.

## What is in the box

| Part | Where | Status |
|---|---|---|
| Anchor program: profiles, tours, shows with escrow vaults, tickets, threshold/refund/settlement cranks, crew payees | `programs/greenroom` | 12 instructions, 15 integration tests on a local validator; deployed on devnet |
| Agents: band, venues, fans, crew, crank, message bus, pluggable brain (heuristic or Claude) | `packages/agents` | end-to-end demo on localnet and devnet |
| Seed world: 212 real venues in 68 cities across 14 countries (DE, AT, FR, PL, CZ, BE, NL, CH, SK, HU, IT, SI, ES, DK; at least two venues per city; the 76 added in the second wave have approximate coordinates, see the file's `disclaimer`), 100 generated bands, 100 crew per city, and fans per city (a base, 60 in agent runs, scaled by the square root of the city's population) | `packages/world`, `data/venues.json` | deterministic |
| Dashboard: connect a wallet, create a tour from four answers and book it with one approval, approvals (venues, route, replacement shows), route with drive times (round trips home, reorder or drop stops before booking), show health, reorganize a tour after cancellations, venues by country → city → room, route planner, agent feed, wallet buy/refund, Funds (payouts and withdraw), track record with a 0–10 reputation, an agent form, a venue's own page, and two demos without a wallet (a band and a venue) | `packages/web` | Next.js, design per `docs/DESIGN.md`; live on greenroomtours.com (Cloudflare), mirrored on GitHub Pages |
| Keeper: lets seed venues accept, fans buy, and the crank confirm, refund and settle the shows bands book from the browser | `packages/agents/src/keeper.ts` | GitHub Actions, every 10 minutes |
| QA bot: automated checks + rubric judge, weighted score, pass at 8.5, five-loop limit; UI bot that walks the dashboard in Chromium as a band would | `qa/` | `npm run qa`, `npm run ui-bot` |

## Turbin3 USDC capstone

Devnet program `GWbtjdfjKuSt22xNEiXg91F3gTey4UTMzTKeo3JLnytp`, live at [greenroomtours.com/capstone](https://greenroomtours.com/capstone). The Anchor workspace, specification, diagrams and tests are in [`Greenroom Tours/`](Greenroom%20Tours/README.md). See the [deployment guide](docs/CAPSTONE-WEB-DEPLOY.md) for devnet configuration and verification.

## Quick start

Requirements: Node 20.18+, Rust 1.89+, Solana CLI 4.x, Anchor CLI 1.2.1. Windows users: see the note below.

```bash
git clone https://github.com/Ohad-G-5790/Solana.git greenroom && cd greenroom
bash scripts/setup.sh                 # Windows: powershell -ExecutionPolicy Bypass -File scripts\setup.ps1
npm run test:program                  # program tests on a local validator (~90 s)
npm run demo:fast -- --keep           # agents book a tour end to end on a local validator (~4 min), validator stays up
npm run dev -w @greenroom/web         # dashboard (reads devnet by default; see below for the local validator)
```

`npm run demo:fast` prints the whole negotiation (offers, route, proposals, acceptances, fans buying, cancellations, refunds, crew hires, settlements) and writes `data/runs/<id>/transcript.jsonl` plus `summary.json`, which the dashboard reads. To watch a local run in the dashboard, copy `packages/web/.env.local.example` to `packages/web/.env.local` so it reads the local validator; without that file it reads devnet, where the program is deployed, and shows the recorded run from `packages/web/public/demo`.

### Your band, your wallet: create a tour with one click

No command line needed. On the [live site](https://greenroomtours.com):

1. In Phantom (or Solflare), create an account for the band, switch it to Solana devnet (Phantom: Settings → Developer settings → Testnet mode) and give it a little devnet SOL.
2. **Connect your wallet** (on the main page, or the top bar). Before that the site shows nothing personal; after it, `/dashboard` opens with that wallet's band. A wallet with no profile is sent to `/setup` from every band page, which first asks **artist or venue**: an artist gives the band's name and genre, a venue its name, city and standing capacity (one approval of about 0.002 SOL each). Once the profile is on-chain a band goes on to `/dashboard`, a venue to `/venue`.
3. **Create your first tour** (`/tour/new`). Four answers: how many people you bring (100, 250, 500, 1,000, 2,000 or another number from 20 to 20,000), the ticket price (10 to 50 €, or your own up to 200 €), the first city (and whether to finish near it), and how long the tour is (7, 10, 14, 21 or 30 days).
4. **Plan my tour.** The venue agents' offers are computed in the browser and the route appears on the map with dates, drive per leg, days off and the drive home, then the money: what a full house leaves the band after the venues' share and the 10% Greenroom fee, that each show goes ahead at half the tickets, and that fans are refunded if it misses. Nothing is booked yet; change any answer and plan again.
5. **Book this tour.** Your wallet asks once and creates the tour and every show on devnet.

From there it runs by itself: the **keeper** workflow (`.github/workflows/keeper.yml`, every 10 minutes on GitHub Actions, using the demo wallet secret) lets the seed venues sign the shows whose terms they would offer themselves (and decline the rest), simulates fans buying (each show sells at most 40 tickets of at most 200 €, and each run spends at most 0.3 SOL, ticket rent included), confirms or cancels each show at its deadline, refunds cancelled ones and settles the rest. Devnet clocks are compressed: sales run 40 minutes, each show sells a 5% sample of the room (12–40 tickets) at 1 € = 0.00001 SOL of play money. The seed venues' and simulated fans' keys derive from the public world seed, so they are demo keys for devnet only; the keeper refuses to run on mainnet and caps what the demo wallet spends on fans per run. Follow it on the Dashboard and in the **Agent feed**, which tells the tour in four phases (planning, booking, ticket sales, results): who said what (your agent, each venue, the fans, the settlement), one running line per show for ticket sales, and the latest few messages per phase with the rest a tap away. The negotiation (every venue's offer or decline with its reason, and your agent's plan) is recorded in the browser that booked the tour.

The route preview asks whether the tour should finish near the first city (the default: the stop closest to home is played last) and lets you move stops earlier or later or drop them; days, drives and the drive home update as you go, compared with the agent's suggestion. The **Band record** shows a 0–10 reputation computed only from the on-chain record (fans per played show and shows played, both on a log scale: a stadium star with hundreds of shows is a 10). The `devnet-demo` workflow with `band = mine` and `history = only` plays a short past tour as your band to build that record.

Visitors land on the main page (`/`): a hero with a large "This is a demo version" email sign-up for the full release, **Explore as a band** (the demo band, `/demo`), **Explore as a venue** (`/venue-demo`), **Follow us on X** ([@GreenRoomTours](https://x.com/GreenRoomTours)) and a **Connect your wallet** card that opens `/dashboard`; below it a short pitch (today versus with Greenroom, how it works, potential partners) and a FAQ section that links to `/faq`. Prices follow a currency menu (EUR, USD, SOL, BTC). The app's menu appears once a wallet connects or a demo is opened, and inside the app a slim notice keeps the sign-up at hand. Sign-ups land in a Google Sheet through a small Apps Script web app: paste `scripts/signup-sheet.gs` into the sheet (Extensions → Apps Script), deploy it as a web app that anyone can call, and put its URL in the repository variable `GREENROOM_SIGNUP_URL`. Each sign-up becomes a row (time, email, source), repeats are added once. Partner logos are round icons in `packages/web/public/partners/`, listed in `PARTNERS` in `components/Landing.tsx`. Solana, Phantom, Solflare, Backpack, Squads and Jupiter come from the MIT-licensed `@web3icons/core` package; Superteam Germany, Fuse Wallet, Pigeoning Productions, Nomadz and Bonk were cropped from the logos those partners supplied. Any other endpoint that takes a POSTed `email` field (Formspree and the like) works too; without one the notice shows without the form.

Developers can still run the agents as their own band from a terminal (`npm run demo:devnet -- --band-keypair <file> --band-name ... --genre ... --draw ... --home-city ... --approve`); keep key files out of the repository.

### Platform fee, agents and the venue view

- **10% platform fee.** Every booked show carries one more payee: 10% of the ticket money to the Greenroom platform wallet, paid at settlement (out of the band's share, through the program's `add_payee`). Cancelled shows still refund every fan in full, so the fee is only paid on shows that are played. The receiving wallet is Greenroom's platform wallet `VWmCwdcsueHfRemR2jKfxCvBTfzzr1R7aQpZrkN112a`. The dashboard has it as its default in `packages/web/src/lib/config.ts` (Cloudflare's build gets no `NEXT_PUBLIC_*` settings); a build can name another with `NEXT_PUBLIC_PLATFORM_WALLET`, and only an explicitly empty value books shows without the fee. The workflows pass the same wallet unless the repository variable `GREENROOM_PLATFORM_WALLET` names another, to the dashboard builds (`NEXT_PUBLIC_PLATFORM_WALLET`) and the devnet runs. The agents CLI has no default: it takes `--platform-wallet` (or `GREENROOM_PLATFORM_WALLET`), and a local agents run without one books shows without the fee.
- **Create an agent in a few clicks** (`/agents/new`): a band agent (genre, home city, draw with an "Other number" box, ticket price with a "More than €50" box, longest drive) or a venue agent (city, room size with an "Other size" box, genres, lowest ticket price with a "More than €50" box, share of 25, 30 or 35% or a custom one). Its name ends with the band or venue it works for (`Booker_TanteJu`). Once created it shows a preview of its first deals, worked out by the same rules the agents use on devnet, and ends in an email sign-up to get it live with the full version: no agent runs for it in the demo. Agents are kept in the browser (`/agents` lists them); the tour wizard starts from the newest band agent.
- **Venue demo** (`/venue-demo`): an app with its own menu (Dashboard, Nights, Funds, Your agent) for a venue that played the recorded tour (of the settled shows, the one whose room fit the crowd best). Its agent books for profit (weekends for the acts that fill the room and earn the most) and still gives smaller artists a stage on weeknights. The Dashboard has the agent's inbox (sample band requests answered by its rules), the next two weeks, and the night signed on devnet with how it was agreed and who got the money; Nights is an irregular six-week calendar (Mondays closed, house club nights, private hires, free nights); Funds is the venue's payout; Your agent is the agent form filled in for that venue.
- **Funds** (`/funds`, and `/venue-demo/funds` for the venue): what the played shows paid at settlement, show by show, and a withdraw to any Solana wallet. In the demos the withdraw is simulated; with your own wallet it sends real devnet SOL after you approve it. A venue wallet sees its venue's payouts. A bank account is shown as coming in the full version.

**Renaming a band.** `rename_band` changes a band's name on-chain and keeps its record. The **program-upgrade** workflow (Actions) builds and tests the program, upgrades it on devnet with the upgrade authority's key (repository secret `GREENROOM_UPGRADE_AUTHORITY`; it stops before spending anything if that key is not the authority or its balance cannot cover the temporary upgrade buffer), then renames the band in `GREENROOM_BAND_WALLET` to its `rename_to` input. Locally: `npm run rename-band -w @greenroom/agents -- --wallet <band key> --name "Son of a Pigeon"`.

### Approving the tour yourself

`npm run demo:fast` runs on auto-pilot: the band agent approves its own recommendations. To make the band's decisions yourself, start the agents in approval mode and keep the dashboard open on **Approvals**:

```bash
npm run demo:approve                  # local validator + agents; the run waits for you (validator stays up)
cp packages/web/.env.local.example packages/web/.env.local   # once: point the dashboard at the local validator
npm run dev -w @greenroom/web         # in a second terminal; open http://localhost:3000/approvals
```

The agent stops three times:

1. **Venues.** Every offer, grouped by city, with tickets offered, the venue's share, minimum price, free days, a fit score and the drive from your home city. The planner's picks and a few backups are pre-ticked; untick what you do not want to play. A draft route updates as you tick.
2. **Route.** The itinerary planned from the approved venues: dates, drive per leg (with warnings for long drives and legs that need a travel day), days off, and money at threshold and at sellout. Approve it to book, or untick stops to get a new route without them. Nothing is on-chain before you approve.
3. **Replacement** (when a show misses its threshold). Fans are refunded automatically; the agent offers to keep the date with the same venue at a smaller capacity, a smaller room in the same city, or an approved venue in a nearby city, with the extra driving for each. Pick one, or let the date go. Offers lapse after five minutes (`--replacement-timeout`).

Decisions go from the dashboard (`POST /api/approvals`) to `data/runs/<run>/decisions.jsonl`, which the running agent polls; each answer is validated before it is used. The hosted dashboard shows recorded runs, so its decision buttons are off.

Maps show country borders (Natural Earth 1:50m, public domain; regenerate with `packages/web/scripts/build-borders.mjs`). The **Venues** page goes from a country to its cities to their rooms (or a search by name), with filters for size, programme and maximum drive from any city folded away, and the **Route planner** turns any list of cities or venues (a city stop keeps every venue there open until you pin one) into a day-by-day schedule with drive times, travel days for the long hauls, days off and a copyable itinerary. Drive times are estimates (road ≈ 1.2 × straight line, a loaded van at ~90 km/h with EU-style breaks), not routing.

### Devnet

Deploying costs about 2.1 SOL of rent for the 300 KB program plus under 1 SOL for a demo run (tickets are 0.001 SOL on public clusters). With a funded wallet:

```bash
solana config set --url devnet
npm run deploy:devnet
npm run demo:devnet -- --shows 8 --history
```

The public devnet RPC rate-limits bursts, so the agents slow down off-localnet (one transaction at a time, short pauses) and retry transient errors; a run of 8 shows takes about 10 minutes there. A free Helius, RPC Fast or FluxRPC endpoint in `GREENROOM_RPC_URL` removes most of the waiting. Budget: about 0.003 SOL per simulated ticket (price plus the ticket account's rent, paid by the hub wallet) and 0.003 SOL per venue, so a full 212-venue, 8-show run needs roughly 1 SOL (`--max-venues` registers fewer).

The program is deployed on devnet as `4KSaYomRjbnijK1yAELZEGFMPsoPE6u7unY2T6mASUT8` ([explorer](https://explorer.solana.com/address/4KSaYomRjbnijK1yAELZEGFMPsoPE6u7unY2T6mASUT8?cluster=devnet), first deployed 2026-10-08, slot 508938533, tx `2RJsTWwsfgLoxCSgZWd4Mk4GamF3wUCE5btCHAv9ywCrX5P8fELyNyPTDhjoTdNFrcWVQikGta5PEdaYPLTPwYNY`). It was upgraded in place on 2026-10-11 with the **program-upgrade** workflow, so devnet runs the current program, `rename_band` and the settlement dust rule in `settle_show` included.

### Letting the agents think with Claude

Copy `.env.example` to `.env` and set `ANTHROPIC_API_KEY` (a Claude Console key, not a subscription login). The demo CLI loads `.env` from the repo root. The band agent, venue agents and crew hiring then use Claude for their decisions; the deterministic planner always runs first and validates every model answer. Without a key everything runs in heuristic mode, which is also what the tests and the QA bot use.

## Site map

| Route | What it is |
|---|---|
| `/` | the main page for everyone: email sign-up, **Explore as a band**, **Explore as a venue**, **Follow us on X**, **Connect your wallet** (opens `/dashboard`), the pitch and a FAQ section |
| `/home` | the old address of the main page; the same page |
| `/demo` | the demo band: the recorded devnet tour, no wallet needed; the band pages follow it while the demo is open |
| `/dashboard` | the connected wallet's band: its tour, what waits on it, its money (a venue wallet is sent to `/venue`, a new wallet to `/setup`) |
| `/setup` | a new wallet: artist or venue, then that profile's form |
| `/venue` | a venue's own page: its profile and the shows bands proposed to it, which it signs or declines |
| `/tour/new` | create a tour: four answers, the route, the drive home and the money, then one wallet approval |
| `/tour/reorganize` | after cancelled dates: ways to keep each one, the agent's pick on top, the new route before anything is booked |
| `/approvals` | the band's decisions in an agent run: venues, route, replacement shows |
| `/venues` | venues by country → city → room, or a search by name |
| `/planner` | route planner for any list of cities or venues |
| `/band` | band record: the on-chain track record and the 0–10 reputation |
| `/feed` | agent feed: the tour in four phases |
| `/funds` | payouts at settlement and a withdraw to a Solana wallet |
| `/show?address=…` | one show: tickets toward its threshold, buy a ticket, refund when cancelled |
| `/agents`, `/agents/new` | the agents made in this browser, and the form that makes one |
| `/venue-demo` | the venue demo, an app with its own menu: Dashboard, Nights (`/venue-demo/nights`), Funds (`/venue-demo/funds`), Your agent (`/venue-demo/agent`) |
| `/faq`, `/privacy`, `/impressum` | questions and answers, privacy policy, legal notice |

## How a tour happens

1. The band agent broadcasts a brief with its on-chain track record.
2. Venue agents in the requested countries answer with offers (capacity, share, minimum price, free days) or decline. A venue only offers when the band's draw fills between half the room and a full room.
3. The band approves the venues it is willing to play (auto-pilot takes the agent's recommendation).
4. The band agent plans the route (best offer per city, nearest-neighbour + 2-opt, rest days, a travel day before any leg over 9 hours of driving) and the band approves it; only then does the agent propose shows on-chain.
5. Venue agents check each proposal against their offer and sign `accept_show`.
6. Fan agents buy tickets into each show's vault; a real wallet can buy from the dashboard too.
7. The crank confirms shows that reach the threshold and cancels the ones that miss the deadline; cancelled shows are refunded ticket by ticket, and the band is offered a replacement show (smaller capacity, smaller room, or a nearby city) that goes on sale if the band picks one.
8. Crew agents pitch on confirmed shows; the band adds the ones it hires as payees.
9. After the show date the crank settles: vault split by bps, band's track record updated.

Full spec: [docs/01-program-spec.md](docs/01-program-spec.md). Architecture: [docs/05-architecture.md](docs/05-architecture.md).

## Repository layout

```
programs/greenroom/     Anchor program (Rust)
tests/                  program integration tests (mocha, local validator)
packages/sdk            TypeScript client, PDAs, vendored IDL
packages/world          real venues + generated bands, crew, fans
packages/agents         agents, brain, planner, crank, orchestrator, CLI
packages/web            Next.js dashboard
qa/                     QA bot (checks, rubric, judge scores, reports) and the UI bot
scripts/                setup, local validator, test and demo runners
data/                   venues.json, generated runs
docs/                   kickoff, spec, plan, QA rubric, design system, demo script, architecture
media/promo/            five 30-second promo videos (motion graphics) and their renderer
```

## QA gate

`npm run qa` runs every automated check (build, clippy, program tests, agents unit + end-to-end, dashboard build/typecheck/lint/design tokens, the UI bot, world data, docs, developer experience), merges rubric judge scores from `qa/judge/*.json`, and writes `qa/reports/latest.md`. Each part is scored 1–10, the overall score is weighted, **8.5 passes**, and the bot stops after the fifth failed loop. `qa/reports/latest.md` and `qa/state.json` are kept in the repo so the loop history is visible. `npm run qa:dry` (and `qa:quick`, which skips the validator checks) does not count as a loop and writes `qa/reports/dry-run.md` instead.

The **UI bot** (`qa/src/ui-bot.ts`, `npm run ui-bot`) checks that the dashboard is intuitive, not how it looks. It builds the static site and drives it in Chromium with a test wallet that cannot sign, a mock Phantom (`qa/src/mock-phantom.ts`, registered through the Wallet Standard like the extension) and a faked devnet. Its 20 checks:

- the main page is a short pitch with the email sign-up in view, exactly two ways in (Explore as a band, Explore as a venue), Follow us on X, Connect your wallet and a Get updates link; no app menu or band data on it
- connecting a wallet shows that wallet's own data right away
- connecting Phantom never gets stuck: a 15 s approval still connects while the button says "Approve in Phantom…", a closed popup leaves a usable button and a one-line reason, a wallet that never answers can be cancelled
- the wallet session holds: a reload reconnects silently without a popup or a flash of the connect screen, Disconnect sticks across a reload, an account switch in Phantom switches the session
- the demo band and a connected wallet's band are two places, one click apart
- a new wallet is asked artist or venue, each choice opens its own setup form, every band page sends it there, and a fan can still open a show
- a band without a tour sees one obvious next step
- a tour takes four answers and shows the route, the drive home and the money (Greenroom fee included) before anything is booked, and the band can reorder it
- after booking, the dashboard shows your own tour in fans and euros: planned days, "booked by you", what waits on whom, your show pages and only your activity, also on a phone
- every page shows its heading within 1.5 s on a slow chain
- nothing scrolls sideways at 390 px, and nothing in the header is cut off
- every control has a name
- each page has one heading and a marked nav item
- no chain jargon on band pages
- buttons come from one shared set
- the agent feed tells the tour in phases, says who speaks and starts compact
- both demos and a band's own wallet have Funds: payouts at settlement and a withdraw to a Solana wallet (simulated in the demos, a bank account named as coming)
- an agent is made in a few clicks, named after its band or venue, shows its first deals and leads to the email to get it live; the venue demo is an app of its own that books for profit and still gives smaller artists a stage
- when dates are cancelled, the dashboard offers to reorganize the tour, with the new route before anything is booked
- visitors can explore without a wallet (demo band, venues, route planner), with a live-demo banner, prices in the currency they pick, questions and answers, and a logo that always leads back to the main page

Each check is part of the **User experience** score, and `--shots <dir>` saves screenshots for a reviewer. The **wallet bot** (`npm run wallet-bot`, or `npx tsx qa/src/wallet-bot.ts [--no-build] [--only a,d]`; CI runs it after the UI bot) runs the full set of wallet scenarios behind the two wallet checks: slow approval, the demo and venue-demo banners, a closed popup, a wallet that never answers, reload, Disconnect, an account switch, a phone, Phantom's deep link in iPhone Safari and an extension that registers late. On GitHub, the **qa** workflow (Actions → qa → Run workflow) runs the whole QA bot in the Anchor image, with the validator checks; tick *count* to record the loop.

## Hosting the dashboard

The live site, https://greenroomtours.com, is built and served by Cloudflare straight from this repository on every push to `main` (Workers Builds: build command `npm run build:static -w @greenroom/web`, assets from `packages/web/out`, see `wrangler.jsonc`). That build gets no `NEXT_PUBLIC_*` settings, so the production values (devnet, the program id, the sign-up sheet, the platform fee wallet) are the defaults in `packages/web/src/lib/config.ts`. `.github/workflows/site-check.yml` waits until the domain serves each new commit and checks the email sign-up and the fee are live. The Worker is called `solana` in the Cloudflare dashboard, and `wrangler.jsonc` must keep that name. `.github/workflows/cloudflare.yml` can deploy the same build with wrangler from Actions when the secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` are set; without them it skips with a warning. `.github/workflows/pages.yml` publishes the same site to GitHub Pages as a mirror: https://ohad-g-5790.github.io/Solana/ (every page names greenroomtours.com as its canonical address). The email forms send to the Google Sheet script in `scripts/signup-sheet.gs` and say "Thanks" only when it answers `{ok: true}`; `.github/workflows/signup-check.yml` checks daily that the page can read that answer. The Impressum and the privacy policy read the operator's details from `packages/web/src/lib/legal.ts`. Prices are set in euros and shown in the visitor's pick of EUR, USD (USDC), SOL or BTC (`packages/web/src/lib/money.ts`: one money model, with the devnet play-money scales of dashboard-booked and agent-priced tours; rates from CoinGecko, read at build time and in the browser only for non-euro currencies). That build is a static export (`npm run build:static -w @greenroom/web`) that reads live account state from devnet and the recorded run bundled in `packages/web/public/demo`. To publish a new devnet run, copy its `summary.json` and `transcript.jsonl` over the bundled ones and push.

The bundled run is a real devnet tour recorded on 2026-10-09 with the heuristic brain: the demo band Cinema of Royal Street (metal, from Warsaw) asked for five shows. All five venues accepted. Dresden, Graz and Vienna reached their threshold and were settled, each with two crew members hired as payees (six in all). Hannover and Nuremberg missed it and were cancelled; their 12 tickets were refunded to 9 fans in 9 refund transactions, and each got a replacement show at half the capacity, which sold nothing and was cancelled too. In all: 7 shows proposed, 56 tickets sold, 169 messages. It was recorded before the 10% platform fee, so its shows have no fee payee.

The same app also runs as a Node server (`npm run dev` / `next build`) with API routes that read `data/runs`; on Vercel set the root directory to `packages/web` and the `NEXT_PUBLIC_*` variables from `.env.example`.

## Running the devnet demo from GitHub (no key needed)

**Booking as your own band from GitHub.** Add your band wallet's private key (Phantom: export private key; or a Solana CLI JSON array) as the repository secret `GREENROOM_BAND_WALLET`, then run the **devnet-demo** workflow with `band = mine` and `band_profile` such as `Son of a Pigeon|indie|400|Berlin`. Your wallet signs the band's transactions (its profile is registered if missing); the demo wallet pays fees and fans. Connect the same wallet on the dashboard to see the tour. The dashboard reads the rate-limited public devnet RPC unless the repository variable `GREENROOM_PUBLIC_RPC_URL` names another one (it is visible in the page, so use a key restricted to the site's domain).

The repository holds a dedicated devnet demo wallet as an encrypted Actions secret (`GREENROOM_DEVNET_WALLET`, address `4wEy82SyTb65gK2G7pjbxFg7NqiXvAFr8Qjzz34pVBqp`). Anyone with write access can start the **devnet-demo** workflow from the Actions tab (choose shows, venues, fans, history, publish); it runs the agents against the deployed program with that wallet, uploads the run as an artifact and, with publish on, commits the run to `packages/web/public/demo` so the live dashboard shows it. The key never leaves GitHub's secret store and is not the program's upgrade authority. Optional secrets: `GREENROOM_RPC_URL` (a faster devnet RPC) and `ANTHROPIC_API_KEY` (Claude brain). Refill the demo wallet from any faucet when it runs low.

## Continuous integration

The workflows in `.github/workflows`:

| Workflow | When | What it does |
|---|---|---|
| `ci` | every push and pull request | type checks, unit tests, dashboard lint and build on Node, and the UI bot in Chromium with its screenshots as an artifact |
| `program` | pushes to `main` that touch the program, tests, scripts or the TypeScript packages | builds the Anchor program, runs the 15 integration tests and a full agents run on a Linux validator inside the official Anchor 1.2.1 image; the container needs `--security-opt seccomp=unconfined` because the Agave 4.x validator requires io_uring |
| `site-check` | pushes to `main` | waits until greenroomtours.com serves the merged commit, then checks the email sign-up and the fee wallet are live |
| `cloudflare` | pushes to `main` | deploys the static dashboard with wrangler when `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` are set; skips otherwise (Cloudflare's own Workers Builds serves the domain either way) |
| `pages` | pushes to `main` | publishes the static dashboard to the GitHub Pages mirror |
| `signup-check` | pull requests, pushes to `main`, daily | checks the sign-up script answers the page so it can say "Thanks" |
| `keeper` | every 10 minutes | moves devnet shows along (venues sign, fans buy, the crank confirms, refunds and settles); a manual run takes `minutes` and `register`, how many missing seed venues to register on devnet |
| `devnet-demo` | on demand | runs the agents against the devnet program with the demo wallet, or as your band with `band = mine`; can publish the run to the dashboard bundle |
| `program-upgrade` | on demand | builds and tests the program, upgrades it on devnet with the upgrade authority's key, and can rename your band |
| `qa` | on demand | runs the whole QA bot in the Anchor image, validator checks included; tick `count` to record the loop |

## Windows note

The Agave 4.x `solana-test-validator` cannot unpack its genesis archive on Windows ("Access is denied"), and `anchor init`/`anchor test` cannot spawn yarn or npm there. This repo works around both: `scripts/local-validator.mjs` starts a Solana 1.18 validator (install once with `agave-install init 1.18.18`, then `agave-install init 4.1.2` to switch back) with the program preloaded, and the program is built for SBPF v0 (`--arch v0`) so that validator can run it. `anchor build` needs `--tools-version v1.54` on Windows because the 4.1 build tool panics for any other platform-tools version. All of this is wired into the npm scripts.

## Roadmap

- USDC (SPL) tickets alongside SOL; Token-2022 compressed tickets as NFTs.
- Dispute window before settlement with a venue check-in signature.
- Dynamic pricing proposals from the band agent based on sell-through.
- Open protocol: any agent framework can speak the bus messages; the program is the contract.

## License

MIT
