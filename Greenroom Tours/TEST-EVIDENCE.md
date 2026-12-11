# Acceptance evidence

Run the aggregate suite with `npm test` and the real local-validator check with `npm run test:validator`. The LiteSVM suite submits signed transactions to the actual compiled SBF binary, with the on-chain Clock set explicitly. Each group combines related positive and refusal cases. This table describes tested coverage rather than counting a test for every sentence.

The release checks below counted 47 aggregate tests. The Berlin daylight-saving test was added later. The aggregate is now 48, all passing in the `capstone` workflow (run 48137066151 on 8 December 2026). The suite on the deployed devnet program is described in the [README](README.md#passing-on-devnet).

| Approved requirement family | Implementation | Evidence |
| --- | --- | --- |
| BOOK-001–015 | IX-01–04, canonical PairCooldown, immutable Show record | Booking cutoff, invalid terms, proposal expiry, venue approval, decline and pair cooldown in the booking, security and boundaries tests. |
| SALE-001–015 | IX-05, buyer Purchase PDA, separate ticket vault | Zero-SOL buyer, separate purchase sessions, total buyer limit, last seat, payment mint, default and custom online cutoffs, and USDC balance assertions. |
| TGT-001–003 | IX-06, fixed 60% minimum | Early threshold refusal below target, achieved target, deadline cancellation, and whole-ticket rounding for a 101-seat show. |
| OUT-001–010 | IX-07, IX-08, IX-10 | Mutual cancel, organizer confirmations, exact confirmation/finalization cutoff, and attendance matrix for 5%, 6%, 70% and 71%. |
| SCAN-001–008 | IX-09, IX-15, scan-budget vault | Wrong signer and wrong show rejection, duplicate scan, boundary times, fee deduction, budget funding and sponsoring, and scanner status helper. |
| REF-001–005 | IX-11 | Permissionless refund, buyer/processor balances, repeat refusal, and outcome exclusivity in acceptance and generated transactions. |
| PAY-001–007 | IX-12 | Permissionless payout, independently validated destinations, exact integer rounding unit test, public settlement balances, frozen-destination rollback. |
| OPS-001–010 | IX-03, IX-04, IX-11–15 and ActionFee | Atomic refusal, fees and rent, escrow liability guard, optional creation of a destination account by the submitting client, vault cleanup and scan-budget return. |
| RULE-001–004 | IX-05, IX-09, IX-11–13 | Two seeded, generated purchase/scan sequences, completing one with refunds and one with settlement. Invariants checked after successful and refused transactions. |
| CREW-001–008 | APP-01 | Fixed-amount obligations, access checks, no public fallback, insufficient funds, fee receipt, process-crash recovery and idempotency tested locally with a provider test double. Live confidential transfer and end-to-end privacy through funding/withdrawal remain blocked. |

The separate validator smoke test executes a signed `register_band` transaction and checks the account is owned by the compiled program. It is an RPC and deployment smoke test. The complete escrow scenarios run in LiteSVM.


## Handoff verification

A fresh extraction passed the locked Node install, all 47 aggregate tests, and the real WSL Solana validator smoke test. Host Rust 1.89.0 passed 7 unit tests. Strict Clippy and formatting passed. The archive was checked for integrity and matches the extracted release files byte for byte. It contains no local keypairs, environment files, private-payment databases, or dependency directories.

The source also rebuilt under Ubuntu with Anchor CLI 1.1.2, Rust 1.89.0 and Solana platform-tools v1.57. The build generated a fresh program address and IDL. All 47 aggregate tests and the local-validator smoke test passed again against that rebuilt binary.

The integrated workspace extends the real validator smoke to the deployment initializer. It starts an upgradeable local program with an ephemeral authority, initializes a six-decimal SPL Token mint, verifies that preflight leaves the config address untouched, and checks the confirmed configuration and an idempotent rerun.
