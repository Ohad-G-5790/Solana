# Demo day script

The demo has two parts. The first runs live on devnet at greenroomtours.com/capstone. The second uses the test suite for steps a live demo cannot reach before the show date. Shows must be booked about three months ahead, so scans, confirmations, payouts and refunds for a real devnet show only become possible in April 2027.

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
3. **Top up the buyer.** On demo day the buyer pays 1.01 USDC for the ticket and 0.01 USDC to check the sales target. On 6 December it held 0.98 USDC. Get free devnet USDC at faucet.circle.com (network: Solana Devnet). The buyer also needs a little devnet SOL for "Check sales target", which the processing wallet does not sponsor. It held 0.02 SOL, which is enough. The venue held 1.99 USDC, enough for the 0.05 USDC scan budget and its fee.
4. **Leave the demo show alone.** Show `6NMfFUGZgJyvPXTqtFXCDDExYqxqSMpoaNo5feQvXKtG` (15 April 2027, Berlin, 5 tickets at 1.00 USDC) stands at 2 of 5 sold. The third sale reaches the 60% target on stage. Do not buy a ticket or press "Check sales target" before the demo.
5. **Rehearse on a second show.** Connect the band wallet, choose "Propose a show" and fill in:
   - venue wallet: the venue address above;
   - tour number: 1;
   - a date between 2 and 29 April 2027;
   - 5 tickets at 1.00 USDC.

   Accept it with the venue wallet and run the live steps below on that show. On stage, pick the demo show (`6NMfFUGZ`) in the show list.
6. **Open backup tabs.** Open the latest `capstone` run under GitHub Actions and the purchase confirmed through the live relay on 6 December: `https://explorer.solana.com/tx/xrd4u13jnR5rRxvSApeMGs1vnm1sKni6y7VmcTekJBUFsnfEA9PP7snaa8MoVJvYvTqaVuGtQrcGMtbQTSL2sEU?cluster=devnet`.

## Live on devnet (about 3 minutes)

1. **Open greenroomtours.com/capstone.** Point at the show card. Ticket money sits in a USDC escrow vault owned by the program. The sales target is 3 of 5 tickets (60%, rounded up). Every cutoff is shown in the venue's local time, and the public payout split is band 60%, venue 30%, Greenroom 10%.
2. **Buy a ticket with the buyer wallet.** Connect the buyer wallet, enter 1 ticket and press "Buy with USDC". The total is 1.01 USDC, including the 0.01 USDC action fee. Greenroom's processing wallet pays the Solana network fee, so the buyer needs no SOL. The card now shows 3 of 5 sold and 3.00 USDC held.
3. **Check the sales target.** Press "Check sales target". The show changes to "Sales target reached". The ticket money stays in escrow until the attendance outcome after the show decides between payout and refunds.
4. **Fund the scan budget with the venue wallet.** Switch Phantom to the venue wallet and press "Fund scan budget · 0.05 USDC". That's 0.01 USDC per ticket of capacity, and the processing wallet sponsors the transaction. Door scans open at 00:00 venue time on the show date.
5. **Point at what comes next.** The confirmations line and the outcome cutoff (18 April 2027, 00:00 Berlin time) show where the show goes after the concert.

## What the tests prove (about 2 minutes)

Open the latest `capstone` run under GitHub Actions. The `escrow` job builds the program from a clean checkout and runs the compiled binary in LiteSVM, where the tests set the clock to exact cutoffs. Its acceptance suite passes 48/48. Point at three tests:

- **Time zones.** "Berlin show on 28 March 2027 finalizes at 22:00:00 UTC on 30 March, not a second earlier". Finalizing is refused at 21:59:59 and succeeds at 22:00:00 across the daylight-saving change.
- **Attendance outcome.** "unique scans charge venue budget and only finalize at the local cutoff", plus the 70% and 71% boundary cases. At 5% scanned or less, buyers get refunds. Above 5% through 70%, both organizers must confirm. Above 70%, one confirmation is enough.
- **Refunds.** "target failure refunds each purchase once and reclaims sponsor rent". Each purchase is refunded once, minus the fixed 0.01 USDC fee.

The `private-usdc` job covers professional payments (REQ-CREW-004 to 008). Its six tests send a Token-2022 confidential transfer with real zero-knowledge proofs:
- the band pays 150.00 USDC;
- the professional receives 149.99;
- Greenroom collects the 0.01 fee once;
- the venue and the public cannot read or work out the amount.

Say plainly why this part is not live. Devnet has the ZK ElGamal proof program switched off, so confidential transfers cannot run there. The site therefore keeps professional payments unavailable instead of falling back to a public payment, as APP-01 requires.

## If something goes wrong on stage

- **Devnet is slow or a wallet does not connect.** Show the Explorer link from the backup tab: the processing wallet paid the fee, and the buyer's SOL balance did not change.
- **"The processing wallet is unavailable".** The relay's Worker secrets are missing or its RPC is down. Visit https://greenroomtours.com/api/capstone/sponsor: it should say `{"available":true}`.
