# Greenroom Tours: USDC show escrow on Solana

Turbin3 Builders capstone. One concert, two signed parties (band and venue) and one escrow, all in USDC.

**The problem.** Independent bands and venues book shows on trust. Fans pay up front, but if a show is cancelled or never happens, getting the money back depends on whoever holds it. The band and venue also argue about whether the show sold enough to go ahead and whether it actually took place.

**The solution.** A Solana program holds every ticket payment in a USDC vault owned by the show. Sales open only after the band proposes terms and the venue accepts them. Sixty days before the show, the program checks a fixed sales target of 60% of capacity. After the show, door check-ins and organizer confirmations decide the outcome. The program then pays the band, the venue and Greenroom, or refunds every buyer the price minus a fixed 0.01 USDC fee. Greenroom's processing wallet pays the Solana network fees for ticket purchases, so fans need only USDC.

## Devnet deployment

| | Address |
| --- | --- |
| **Program ID** | [`GWbtjdfjKuSt22xNEiXg91F3gTey4UTMzTKeo3JLnytp`](https://explorer.solana.com/address/GWbtjdfjKuSt22xNEiXg91F3gTey4UTMzTKeo3JLnytp?cluster=devnet) |
| Escrow config (PDA `config`) | `CLjSZFSTsmvf4Uboa5p58jA27F3dtz25JXjETh462qWE` |
| USDC mint (Circle devnet USDC) | `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU` |
| Greenroom fee wallet | `VWmCwdcsueHfRemR2jKfxCvBTfzzr1R7aQpZrkN112a` |
| Processing wallet (sponsors network fees) | `4Y2SvzQjVdNwQZeYSRdnUzDcifeUDbe2Xcd74R4Z7Aon` |
| Upgrade authority | `EeV7BcabkDDZksd3sVqLeQWtMXChzANkZtKapsiyRLth` |

Frontend: [greenroomtours.com/capstone](https://greenroomtours.com/capstone). It connects a wallet, reads every show from the program and sends all instructions. The sponsor relay runs in the same Cloudflare Worker (`packages/web/src/worker.ts`). The program is built for SBPF v3 with platform tools v1.57, because devnet accepts only SBPF v3. [DEPLOY.md](DEPLOY.md) covers deployment and initialization.

## Tests

### Passing on devnet

![The devnet test suite passing against the deployed program: 18 of 18](docs/devnet-tests.png)

Run on 8 December 2026: **18/18 pass** in 1 minute 56 seconds. Two of its transactions on Explorer: [a sponsored purchase](https://explorer.solana.com/tx/sWnYsyirAMGF5smxdJnhkLNf7oN5thAZKRP2KXdrBZ8ZqxcQe87GWimPYogSWeMFmbft7LuyNo7WCCbdT1ac6BC?cluster=devnet) and [the mutual cancellation](https://explorer.solana.com/tx/5D6Jc5ozHUgrtgg3XgqkbDfjak2FVbExb2MRzo8MV58PHUGFQjjabMsYQDQJ9y34Vqv53MYjMUCBv9mQERu8aGZP?cluster=devnet). The bigint line at the top is a harmless warning from a dependency that falls back to pure JavaScript.

`npm run test:devnet` ([tests/devnet/escrow.devnet.mjs](tests/devnet/escrow.devnet.mjs)) runs against the deployed program with Circle's devnet USDC. Each run creates fresh band, venue, buyer and submitter wallets and funds them from a test wallet. The buyers get USDC only, never SOL. At the end the run returns what is left to that test wallet.

```sh
cd capstone && npm ci --ignore-scripts
GREENROOM_DEVNET_FUNDER=path/to/funder.json \
GREENROOM_PROCESSOR_KEYPAIR=path/to/processing-wallet.json \
npm run test:devnet
```

The funder needs a little devnet SOL and about 0.3 devnet USDC (free at faucet.circle.com). The processing wallet must be the configured one, because it co-signs sponsored purchases and scan-budget funding. `GREENROOM_DEVNET_RPC` overrides the RPC URL.

All 20 instructions run on devnet:
- **Fourteen succeed end to end:** profiles, proposal, decline and cooldown, acceptance, sponsored purchases, the sales target, scan-budget funding, mutual cancellation, refunds and cleanup.
- **`initialize_escrow`** ran once at deployment. The suite checks the stored config and that a second initialization is refused.
- **The other five** are covered below. Rejected cases are executed by devnet and must fail with the expected error. These include a price at the fee, a late booking, the wrong signer, another mint, zero tickets, sold-out sales and a duplicate refund. Devnet's clock cannot be moved, and shows are booked at least three months ahead. So check-in, confirmation, finalization, settlement and proposal expiry are tested on devnet only for refusal before their deadlines.

### Full lifecycle with a controlled clock (LiteSVM)

`npm test` runs the compiled SBF binary in LiteSVM and sets the on-chain clock to the exact second of each cutoff. It covers check-ins, the attendance rule, finalization, payouts and refunds. Results: **48/48** pass, including the requirements' Berlin 28 March 2027 time-zone test, plus **7/7** Rust unit tests. The [`capstone` workflow](../.github/workflows/capstone.yml) runs both on every change.

### Confidential professional payments

`private-payments/confidential-usdc` pays session players and crew with Token-2022 confidential transfers. Six LiteSVM tests generate and verify real zero-knowledge proofs, and they pass in CI. See [Professional payments](#professional-payments).

## Program specification

### Actors

| Actor | Can do |
| --- | --- |
| Band | Registers, creates tours, proposes show terms, confirms the show was played, and cancels together with the venue |
| Venue | Registers with coordinates and capacity, accepts or declines proposals, names door staff, funds the scan budget, confirms, and cancels together with the band |
| Buyer | Buys tickets with USDC and receives refunds to the same wallet |
| Door staff | Records check-ins for one show |
| Processing wallet | Co-signs and pays SOL for purchases, scan funding and check-ins |
| Anyone | Checks the sales target, finalizes, settles, refunds and closes accounts once the rules allow it |

### Rules

- **Money.** All ticket payments, balances, refunds and payouts are in the configured USDC mint, with six decimals. Every successful action costs a fixed 0.01 USDC. A refund returns the price minus 0.01 USDC, once per purchase. The scan budget is capacity × 0.01 USDC.
- **Sales target.** The target is 60% of capacity, rounded up. A show that reaches it can be confirmed at once. A show that misses it by the target cutoff is cancelled and refunded.
- **Venue-local time.** All cutoffs are computed in the venue's IANA time zone, with daylight saving resolved for each date:

  | Cutoff | When |
  | --- | --- |
  | Booking cutoff | 00:00 on the same day three months before the show |
  | Proposal expiry | 7 days after proposing, or the booking cutoff if that comes sooner |
  | Target cutoff | 00:00, 60 days before the show |
  | Online sales close | 15:00 on the show date, unless agreed otherwise |
  | Scans open | 00:00 on the show date |
  | Outcome | From 00:00 on the third day after the show date |

- **Attendance.** At 5% scanned or less, buyers are refunded. Above 5% through 70%, both band and venue must confirm. Above 70%, one confirmation is enough. A missing confirmation at the deadline means refunds.
- **Payout.** Greenroom takes 10%. The band and venue shares are agreed in the terms and add up to 90%.
- **Booking.** A declined proposal blocks the same band and venue pair for 14 days. Terms cannot change after acceptance. Each buyer can hold at most 10 tickets per show.

### Accounts

| Account | Seeds | Holds |
| --- | --- | --- |
| `EscrowConfig` | `"config"` | USDC mint, Greenroom wallet, processing wallet |
| `BandProfile` | `"band"`, band wallet | Name, genre, counters |
| `VenueProfile` | `"venue"`, venue wallet | Name, city, coordinates, capacity, time zone |
| `Tour` | `"tour"`, band profile, tour ID (u32 LE) | Date window for proposals |
| `EscrowShow` | `"show"`, tour, venue profile, show date (u32 LE, YYYYMMDD) | Terms, cutoffs, counters, confirmations, lifecycle |
| Ticket vault (token account) | `"vault"`, show | Ticket principal in USDC, owned by the show PDA |
| Scan budget (token account) | `"scan_budget"`, show | The venue's prepaid check-in budget |
| `Purchase` | `"ticket"`, show, buyer | Each purchase's quantity, principal, scanned tickets and refund status |
| `PairCooldown` | `"cooldown"`, band profile, venue profile | When a declined pair may propose again |

### Instructions

| Instruction | Signed by | Allowed when | Effect | Devnet test |
| --- | --- | --- | --- | --- |
| `initialize_escrow` | Upgrade authority | Once | Stores the mint, Greenroom wallet and processing wallet | Config checked, replay refused |
| `register_band`, `rename_band` | Band | Any time | Band profile | Runs |
| `register_venue` | Venue | Any time | Venue profile with time zone | Runs |
| `create_tour` | Band | Any time | Tour date window | Runs |
| `propose_show` | Band | Before the booking cutoff, not in cooldown | Show in Proposed state, empty vault | Runs, bad terms refused |
| `accept_show` | Venue | Proposed, before expiry | On sale, door staff recorded | Runs, wrong signer refused |
| `reject_show` | Venue | Proposed, before expiry | Proposal closed, 14-day cooldown | Runs, cooldown enforced |
| `expire_show` | Anyone | After expiry | Proposal closed | Refused before expiry |
| `buy_ticket` | Buyer + processing wallet | On sale, before the target and online cutoffs, within capacity | Price × quantity into the vault | Runs, bad buys refused |
| `check_threshold` | Anyone | On sale, target reached or target cutoff passed | Sales Confirmed or Cancelled | Runs, early check refused |
| `fund_scan_budget` | Venue + processing wallet | Sales Confirmed, before the show, once | Capacity × 0.01 USDC into the scan budget | Runs, repeat refused |
| `record_check_in` | Door staff + processing wallet | Sales Confirmed, from scans opening until the outcome | Each ticket counted once, 0.01 USDC from the budget | Refused before the show date |
| `confirm_played` | Band or venue | After the show date, before the outcome | Records the confirmation | Refused before the show ends |
| `finalize_show` | Anyone | From the outcome time | Played or Cancelled by the attendance rule | Refused before the outcome time |
| `cancel_show` | Band + venue | On sale or Sales Confirmed, before the show date ends | Cancelled | Runs, one signer refused |
| `refund_ticket` | Anyone (receives the 0.01 USDC) | Cancelled | Price minus 0.01 USDC to the buyer, once | Runs, duplicate refused |
| `settle_show` | Anyone | Played | Band, venue and Greenroom shares | Refused before Played |
| `close_purchase` | Anyone | Settled, or Cancelled and refunded | Purchase rent back to whoever paid it | Runs |
| `close_vault` | Anyone | Cancelled or Settled, nothing outstanding | Vaults closed, unused scan budget to the venue | Runs |

Errors: `Unauthorized`, `State`, `Time`, `Terms`, `Cooldown`, `Quantity`, `TicketIndex`, `DuplicateScan`, `DuplicateRefund`, `Outstanding`, `Account`, `Math`, `TextLength`, `InvalidDates`, `WrongTourId`, `InvalidCapacity`, `ScanBudget`.

## Architecture

```mermaid
flowchart LR
  subgraph Site["greenroomtours.com (Cloudflare Worker)"]
    Page["/capstone page"]
    Relay["Sponsor relay<br/>/api/capstone/sponsor"]
  end
  Wallet["Wallet<br/>band, venue, buyer, door staff"]
  Program["greenroom escrow program<br/>GWbt…"]
  Page -- "builds instructions" --> Wallet
  Wallet -- "signed transactions" --> Program
  Wallet -- "buy, fund scan budget, check-in<br/>(partly signed)" --> Relay
  Relay -- "processing wallet co-signs<br/>and pays SOL" --> Program
  Program --> Config[("EscrowConfig")]
  Program --> Show[("EscrowShow")]
  Show --> Vault[("USDC ticket vault")]
  Show --> Scan[("Scan budget")]
  Show --> Purchase[("Purchase per buyer")]
  Program -- "0.01 USDC fees, 10% share" --> Fees[("Greenroom USDC account")]
  Program -- "SPL Token transfers" --> USDC[["Circle devnet USDC"]]
```

```mermaid
stateDiagram-v2
  [*] --> Proposed: propose_show (band)
  Proposed --> [*]: reject_show (venue) or expire_show
  Proposed --> OnSale: accept_show (venue)
  OnSale --> SalesConfirmed: check_threshold, 60% sold
  OnSale --> Cancelled: check_threshold, under 60% at the target cutoff
  OnSale --> Cancelled: cancel_show (band and venue)
  SalesConfirmed --> Cancelled: cancel_show before the show date ends
  SalesConfirmed --> Played: finalize_show, attendance rule met
  SalesConfirmed --> Cancelled: finalize_show, rule not met
  Played --> Settled: settle_show
  Cancelled --> [*]: refund_ticket per purchase, then close_purchase and close_vault
  Settled --> [*]: close_purchase and close_vault
```

```mermaid
sequenceDiagram
  participant Buyer as Buyer wallet
  participant Page as /capstone page
  participant Relay as Sponsor relay
  participant Program as Escrow program
  Page->>Page: build buy_ticket with the processing wallet as fee payer
  Page->>Buyer: request signature
  Buyer-->>Page: buyer signature
  Page->>Relay: partly signed transaction
  Relay->>Relay: allow only this program and its three sponsored actions
  Relay->>Program: add the processing wallet's signature and submit
  Program->>Program: price × quantity to the vault, 0.01 USDC to Greenroom
  Program-->>Page: confirmed, and the buyer spent no SOL
```

## Professional payments

Bands pay session players and crew a fixed USDC amount outside the ticket escrow. Only the band and that professional may see the amount. [private-payments](private-payments/README.md) has two parts:
- an encrypted record and authorization workflow;
- a `private_usdc` program that wraps USDC 1:1 into a Token-2022 mint with confidential transfers.

The band pays with `TransferWithFee`. Five zero-knowledge proofs are verified on-chain. A 0.01 USDC fee is withheld from the professional and encrypted to Greenroom. Devnet currently has the ZK ElGamal proof program switched off. So these payments are tested in LiteSVM and stay unavailable on the site, with no public fallback.

## Build and test locally

Use Linux or WSL with Node 22.23.3 or later. Run the following from the `capstone` directory:

```sh
npm ci --ignore-scripts
npm run build:program
npm test
npm run test:validator
cargo +1.89.0 test --locked --lib
```

The JavaScript suites execute the locally compiled SBF binary in LiteSVM and set the Clock sysvar directly. The validator smoke test starts a temporary local ledger and uses an ephemeral wallet and local funds. Set `GREENROOM_VALIDATOR` to the path to your `solana-test-validator` binary if it is outside PATH.

## Build from source

Use Anchor CLI 1.1.2, Rust 1.89.0, and a Solana SBF build tool with platform tools v1.57. The Anchor program uses Anchor Lang and Anchor SPL 1.1.2. The simulator tests read the current program ID from the generated IDL.

The build script creates or reuses the local program keypair, synchronizes the program ID, and rebuilds the binary and IDL. Set `GREENROOM_ANCHOR` and `GREENROOM_CARGO_BUILD_SBF` if the intended binaries are outside PATH. The script selects v1.57 by default. No wallet or program keypair is shipped. Initialize a new deployment with its upgrade authority, verified USDC mint, Greenroom recipient wallet, and designated SOL processing-wallet signer. The configured Greenroom USDC account is its canonical associated token account.

## How to read results

- The compiled program tests use local six-decimal SPL tokens. They cover booking, sales, attendance decisions, transaction signers, refunds, settlement, cleanup, and generated conservation scenarios.
- The calendar client derives a venue’s time zone from geographic coordinates. The program validates the signed timestamp math against the zone stored on the registered venue. The organizers must review the offsets and times before signing.
- Sponsored purchases, scan-budget funding and check-in require the configured processing-wallet signer. In the client transaction, assign that wallet as the Solana fee payer. The USDC action fee is a separate transfer, except when taken directly from refund principal or the scan budget.
- The professional-payment workflow is separate. Its storage, authorization, privacy guard and reconciliation tests use a provider test double. The confidential payment itself (private USDC backed 1:1 by USDC, Token-2022 `TransferWithFee`, the encrypted 0.01 fee) is tested in LiteSVM under `private-payments/confidential-usdc`. The included Helius adapter fails closed.
- Dependency advisories from the pinned test stack may appear during npm installation. The runtime dependency audit was clean. The test tools are for local testing.

## More

- [DEMO.md](DEMO.md): demo-day script
- [QUALITY-REVIEW.md](QUALITY-REVIEW.md) and [TEST-EVIDENCE.md](TEST-EVIDENCE.md): independent review and test evidence
- [QC-RUBRIC.md](QC-RUBRIC.md): review rubric
