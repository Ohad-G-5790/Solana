# Demo day script

Turbin3 gives each project under 5 minutes. The presentation must show the problem and the solution, and include a demo of the devnet tests passing. A recording is allowed. Slides are optional, at most 5. Be ready to share your screen when called.

| Time | Part |
| --- | --- |
| 0:00–0:40 | Problem and solution |
| 0:40–2:40 | Live on devnet at greenroomtours.com/capstone |
| 2:40–3:50 | Devnet tests passing |
| 3:50–4:40 | What the clock-controlled tests and the payment tests add |
| 4:40–4:50 | Close, with 10 seconds to spare |

Shows must be booked about three months ahead, and devnet's clock cannot be moved. So the live part covers booking, sales and the sales target. Check-ins, the attendance outcome, payouts and refunds after a show are proven by the test suites.

## Before demo day

1. **Switch Phantom to devnet.** In Phantom, open Settings, then Developer Settings, turn on Testnet Mode and choose Solana Devnet.
2. **Import the three demo wallets.** They own the demo show. Their key files are kept outside the repository, next to the deployment backup. Phantom imports a base58 private key. Run this from the repository root, once per file, and paste the output into Phantom under Add / Connect Wallet, then Import Private Key:

   ```sh
   node -e "console.log(require('bs58').encode(Uint8Array.from(JSON.parse(require('fs').readFileSync(process.argv[1], 'utf8')))))" PATH/TO/band.json
   ```

   | Wallet | Address | Role on stage |
   | --- | --- | --- |
   | Band | `BQJEx9PRmBFpsoapYABMBfMBHccZJDnkeN5Cce8EHWUE` | Proposed the show |
   | Venue | `9z7oUGjmAXFhYvJArjnXu7FEjNFXpYsMgSck9B6fLe2y` | Accepted the show, funds the scan budget |
   | Buyer | `Fdo5u5xmne4UNYB1ZXCfZYQoaRp5AXCuESKGqK12mnrv` | Buys the ticket that reaches the sales target |

   These are devnet test keys. Never put them in the repository.
3. **Check the buyer's balance.** On demo day the buyer pays 1.01 USDC for the ticket and 0.01 USDC to check the sales target, so 1.02 USDC per run. On 8 December it held 2.08 USDC, enough for the rehearsal and the demo. If it drops below 1.02 USDC, get free devnet USDC at faucet.circle.com (network: Solana Devnet). The buyer also needs a little devnet SOL for "Check sales target", which the processing wallet does not sponsor. It held 0.02 SOL, which is enough. The venue held 1.99 USDC, enough for two 0.05 USDC scan budgets and their fees.
4. **Leave the demo show alone.** Show `6NMfFUGZgJyvPXTqtFXCDDExYqxqSMpoaNo5feQvXKtG` (15 April 2027, Berlin, 5 tickets at 1.00 USDC) stands at 2 of 5 sold. The third sale reaches the 60% target on stage. Do not buy a ticket or press "Check sales target" before the demo.
5. **Record the devnet tests.** In a terminal, run `npm run test:devnet` from `Greenroom Tours/` (see the README for the two key-file variables) and record the screen until it passes. On Windows, Win+Alt+R records the active window with the Xbox Game Bar. Trim the waiting parts. The live run takes longer than its slot, so play the recording on stage.
6. **Rehearse on a second show.** Connect the band wallet, choose "Propose a show" and fill in:
   - venue wallet: the venue address above;
   - tour number: 1;
   - date: 22 April 2027 (any date from 2 to 29 April except 15 April, which the demo show already holds);
   - 1 ticket at 1.00 USDC, so one purchase reaches the sales target and "Check sales target" appears.

   Accept it with the venue wallet and run the live steps below on that show. That costs the buyer 1.02 USDC, the venue 0.03 USDC and the band 0.01 USDC, leaving enough for the demo. On stage, pick the demo show (`6NMfFUGZ`) in the show list. Time the whole talk once.
7. **Open backup tabs.** Open:
   - the capstone README on GitHub, which has the devnet test screenshot;
   - the latest `capstone` run under GitHub Actions;
   - the purchase confirmed through the live relay on 6 December: `https://explorer.solana.com/tx/xrd4u13jnR5rRxvSApeMGs1vnm1sKni6y7VmcTekJBUFsnfEA9PP7snaa8MoVJvYvTqaVuGtQrcGMtbQTSL2sEU?cluster=devnet`.

## Problem and solution (40 seconds)

Independent bands and venues book on trust. Fans pay up front and hope the money comes back if the show falls through. Greenroom puts every ticket payment in a USDC escrow on Solana. Sales open only when band and venue agree on the terms. A fixed 60% sales target decides whether the show goes ahead. After the show, door check-ins and the organizers' confirmations decide between payouts and refunds. Fans buy tickets with USDC alone, without SOL.

## Live on devnet (2 minutes)

1. **Open greenroomtours.com/capstone.** Point at the show card. Ticket money sits in a USDC escrow vault owned by the program. The sales target is 3 of 5 tickets (60%, rounded up). Every cutoff is shown in the venue's local time, and the public payout split is band 60%, venue 30%, Greenroom 10%.
2. **Buy a ticket with the buyer wallet.** Connect the buyer wallet, enter 1 ticket and press "Buy with USDC". The total is 1.01 USDC, including the 0.01 USDC action fee. Greenroom's processing wallet pays the Solana network fee, so the buyer needs no SOL. The card now shows 3 of 5 sold and 3.00 USDC held.
3. **Check the sales target.** Press "Check sales target". The show changes to "Sales target reached". The ticket money stays in escrow until the attendance outcome after the show decides between payout and refunds.
4. **Fund the scan budget with the venue wallet.** Switch Phantom to the venue wallet and press "Fund scan budget · 0.05 USDC". That's 0.01 USDC per ticket of capacity, and the processing wallet sponsors the transaction. Door scans open at 00:00 venue time on the show date.

## Devnet tests passing (70 seconds)

Play the recording of `npm run test:devnet`. Say what it does while it plays:
- It runs against the deployed program `GWbt…` with Circle's devnet USDC, using fresh wallets.
- Fourteen instructions succeed on devnet. Initialization and five later-stage instructions (expiry, check-in, confirmation, finalization, settlement) are checked by refusal, because devnet's clock cannot be moved. Every refusal must match a named program error: wrong signer, another mint, sold out, duplicate refund, early finalization.
- The buyers hold no SOL at all; the processing wallet pays for them.
- It ends with a cancellation, two refunds of each purchase minus 0.01 USDC, and cleanup.

## What the other tests add (50 seconds)

- **Time-controlled lifecycle.** The `escrow` CI job passes 48/48. Its program tests run the compiled binary in LiteSVM, with the clock set to the exact second of each cutoff. The rest test the calendar and scanner clients and the payment workflow. The requirements' Berlin daylight-saving test refuses finalization at 21:59:59 UTC on 30 March 2027 and accepts it at 22:00:00. The attendance tests cover 70% and 71% scanned.
- **Confidential professional payments.** The `private-usdc` job sends a Token-2022 confidential transfer with real zero-knowledge proofs:
  - the band pays 150.00 USDC;
  - the professional receives 149.99;
  - Greenroom collects the 0.01 fee once;
  - the venue and the public cannot read or work out the amount.

  Say plainly that devnet has the ZK ElGamal proof program switched off. The site therefore keeps professional payments unavailable instead of falling back to a public payment.

## If something goes wrong on stage

- **Devnet is slow or a wallet does not connect.** Show the Explorer link from the backup tab: the processing wallet paid the fee, and the buyer's SOL balance did not change.
- **"The processing wallet is unavailable".** The relay's Worker secrets are missing. Visit https://greenroomtours.com/api/capstone/sponsor: it should say `{"available":true}`. That only shows the secrets are set; it does not test the RPC.
- **"The network refused this action".** Devnet's RPC is failing or behind. Wait a few seconds and try once more, then switch to the Explorer backup tab.
- **Out of time.** Skip the scan-budget step and go straight to the recording.
