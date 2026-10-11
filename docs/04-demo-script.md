# Demo video script (under 3 minutes)

Record at 1080p, dark desktop, the dashboard full screen, terminal only when noted. Devnet.

## 0:00 – 0:20 Hook
"Booking a tour is months of emails between a band, a booker and thirty venues, and the band carries the risk of empty rooms. Greenroom gives every band, venue, fan and crew member an AI agent, and puts the deal on Solana."

Visual: the main page (`/`): "Your tour, booked by agents. Approved by you." and the sample route of eight shows.

## 0:20 – 0:40 What it does
"The band's agent gets a brief: November, Central Europe, eight shows, we draw four hundred. It talks to venue agents, plans a route, and opens ticket sales. Fans pay into an escrow per show. Hit fifty percent by the deadline and the show is on; miss it and everyone is refunded automatically."

Visual: architecture slide (docs/05-architecture.md diagram) for 8 seconds, then back to the dashboard.

## 0:40 – 2:20 Live demo
Book your own tour live (steps 1–3), then show the rest of a tour's life on a tour that has already run: devnet sales take 40 minutes and the keeper moves shows every 10 minutes, so book one in advance and use the demo band (`/demo`, a real devnet tour) for steps 5–7.

1. Main page (`/`): point at **Explore as a band** and **Explore as a venue**, then **Connect your wallet** with Phantom on devnet; your dashboard opens (a new wallet first answers "artist or venue?" on `/setup`) (10 s).
2. **Create your tour** (`/tour/new`): four answers (people a night, ticket price, first city, how long). **Plan my tour**: the venue offers are worked out in the browser and the route draws on the map with dates, drive per leg and the drive home. Move one stop with ↑ ↓; days and drives update. Show the money: what a full house leaves the band after the venues' share and the 10% Greenroom fee, half the tickets to go ahead, refunds if a show misses (25 s).
3. **Book this tour**: the wallet asks once and creates the tour and every show on devnet. Cut to the tour booked in advance: its venues signed `accept_show` (open one show's explorer link), and while a show is on sale its page sells you a ticket from Phantom (15 s).
4. Terminal: the agents negotiate among themselves (`npm run demo:devnet -- --band-keypair <file> --band-name ... --genre indie --draw 400 --home-city Berlin`, pre-started so offers are already arriving): "Lido: indie fits our programme, draw 400 vs capacity 600, no history so we ask a higher share. Offer: up to 400 tickets, 35% to the venue…" (10 s).
5. Demo band (`/demo`): progress bars at the 50% line; narrate "every ticket is a transaction into the show's vault". Hannover and Nuremberg fell short and turned Cancelled; the **Agent feed** shows the refunds landing, and **Reorganize the tour** offers ways to keep those dates (15 s).
6. Played cities: crew hired as payees; at settlement the vault split band / venue / crew in one transaction. **Funds** shows the payouts and the withdraw to a Solana wallet; the **Band record** shows the track record (15 s).
7. **Explore as a venue** (`/venue-demo`): the same tour from a venue's side: its agent's inbox, its nights, and its share paid at settlement (10 s).

## 2:20 – 2:50 Technical highlight
"Everything the agents agree on is enforced by one Anchor program: the threshold, the deadline, the split. The cranks are permissionless, so anyone can trigger a refund or a settlement, and they can only send money where the deal already says it goes. The agents' brain is pluggable: a deterministic planner always runs, and Claude refines decisions when a key is present, with every answer validated before a transaction is built."

Visual: `programs/greenroom/src/instructions/settle_show.rs` for 10 s, then the QA report with the score.

## 2:50 – 3:00 Close
"Greenroom: tours that book themselves, with the deal on-chain. Repo and devnet demo in the submission."
