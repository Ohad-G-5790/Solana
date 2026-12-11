# Confidential professional payment flow

Run the contract tests with Node 22.23.3 or newer.

```sh
node --test private-payments/payments.test.mjs
```

The APP-01 module stores fixed obligations in an AES-256-GCM encrypted local store. A verified band session creates and authorizes an obligation. Only its band and professional can read it. The provider receives the gross USDC amount, one 10,000-base-unit fee, the net amount, and an opaque attempt reference. Show references stay in encrypted local records.

Supply `authenticate(session)` from a wallet-signature authentication service. It must verify a fresh challenge bound to the session before returning a wallet address. The test fixture substitutes a verified session and simulated payment provider. A string supplied by the caller is insufficient authentication.

The band and professional have independent payment authority in the provider wallet. `provider.submit` must obtain the band's signature over the exact payment, fee recipient and private recipient. It must settle gross, net and fee atomically. `lookup(reference)` must privately verify the original operation and return a final receipt, a confirmed zero-transfer/zero-fee failure, or an unknown result. A provider must atomically deduplicate every reference. Pending operations are only reconciled. A new attempt is possible after a final unpaid result. The application persists Pending before submission and never assumes that a network timeout means the payment failed.

SQLite write locks prevent concurrent local processes from authorizing the same obligation. The OS releases a process's locks when it exits or crashes, so the next process can reconcile a durable Pending record without deleting lock files. Encrypted records commit in a separate SQLite database with rollback journaling and synchronous EXTRA durability. This completes before external submission. Parent-directory metadata is synced on POSIX. Attempt references use an HMAC of the immutable obligation ID and sequence, so restarting produces the same reference for the same attempt. Canonical decimal strings represent gross amounts in USDC base units. The test suite kills a child process holding the lock and verifies recovery without a new submission. This uses the built-in Node SQLite API (tested on Windows Node 24.18.0 and WSL Node 22.23.3). Keep the store durable and backed up, and keep the encryption key separate from releases. Deleting a record or losing its encryption key loses payment history and replay protection. Durability assumes the filesystem and storage hardware honor SQLite synchronization requests. The store supports process-crash recovery and durable commit semantics. This prototype runs on one shared local filesystem. A distributed deployment needs a transactional database with the same locking and durability guarantees.

## Token-2022 confidential USDC (tested in LiteSVM)

[`confidential-usdc/`](confidential-usdc) implements the payment itself with Token-2022 confidential transfers and zero-knowledge proofs. Circle's USDC is a classic SPL token and cannot hold confidential balances, so the `private_usdc` program issues a Token-2022 private USDC backed 1:1 by USDC in a vault. Its PDA owns the vault and is the private mint's only mint authority. `wrap_usdc` and `unwrap_usdc` convert between the two.

The private mint has three extensions, and no authority can change the fee. A transfer fee of 100% capped at 10,000 base units withholds exactly 0.01 USDC from what the professional receives. Confidential transfers keep balances and amounts as ElGamal ciphertexts. The confidential fee configuration encrypts the withheld fee to Greenroom's ElGamal key.

The band pays with Token-2022's confidential `TransferWithFee`. Five proofs are verified into context-state accounts first: ciphertext-commitment equality, transfer-amount validity, percentage with cap, fee validity, and a U256 range proof. Greenroom collects the fee with `WithdrawWithheldTokensFromAccounts` and a ciphertext-ciphertext equality proof.

| Test | Requirement |
| --- | --- |
| `crew_004_and_008_professional_receives_149_99_and_greenroom_collects_0_01` | The band pays 150.00. The professional, with no prior balance, receives 149.99. Greenroom collects 0.01 once. No transaction touches the show escrow. |
| `crew_005_venue_and_public_cannot_read_or_infer_the_amount` | Neither 150.00 nor 149.99 appears in any payment transaction, log or account. Public balances, the vault and the supply do not move. The venue's keys cannot decrypt the balance. The band, professional and Greenroom verify their amounts with their own keys. |
| `crew_006_and_008_insufficient_funds_move_nothing_and_charge_no_fee` | With 100.00 private USDC, proof generation fails before anything is sent. Nothing moves and no fee is withheld. |
| `crew_007_retrying_a_payment_pays_once_with_one_fee` | A duplicate transaction is refused (`AlreadyProcessed`). A re-signed retry is refused (`Balance mismatch`) because its proofs describe the old balance. |
| `private_usdc_is_backed_one_to_one_by_usdc` | Wrap and unwrap stay 1:1. A look-alike USDC mint and a non-owner redemption are refused. |
| `a_tampered_payment_proof_is_rejected` | One flipped bit in the fee proof fails verification. |

Run them from `confidential-usdc` (the tests need stable Rust; litesvm 0.16 does not build on 1.89):

```sh
cargo-build-sbf --tools-version v1.57 --arch v3
cargo +stable test --locked
```

The 1:1 funding and any withdrawal back to USDC are public. Fund the private balance with a lump sum that is not a payment amount. Keep received funds private, or withdraw amounts that do not match a payment. The tests show that the payment itself reveals nothing.

**Not live yet.** On 6 December 2026, devnet had the ZK ElGamal proof program switched off: the "Re-enables zk-elgamal-proof program" feature is inactive. A devnet `configure-confidential-transfer-account` passed its Token-2022 step and failed in the proof program with "invalid instruction data". Confidential transfers therefore run only in LiteSVM or on a local validator until the feature is re-enabled. The site keeps professional payments unavailable, with no public fallback (APP-01). APP-01's records, authorization and reconciliation stay in `payments.mjs`. Its provider for this method is the remaining step once a cluster runs the proof program.

## Helius qualification status

`HeliusPrivacyProvider` currently refuses payment. The Helius SDK and live integration have not been qualified. There is no public transfer fallback.

The official docs currently identify `@heliuslabs/spr` and `spr-client`. They describe confidential private transfers, private recipient registration, and public deposits and withdrawals. A normal transfer can route to a public withdrawal if the recipient has no private wallet. Matching public funding or withdrawal amounts can expose the amount of an obligation, which conflicts with the approved CREW-005 test. A provider integration therefore needs a verified end-to-end privacy design and atomic recipient-fee collection, followed by a live devnet test.

Sources read on 4 December 2026

- https://www.helius.dev/docs/privacy/sdk.md
- https://www.helius.dev/docs/privacy
- https://www.helius.dev/privacy
- https://www.helius.dev/docs/privacy/llms.txt

The documentation indexes disagree about mainnet availability. The current top-level index reports mainnet and `spr`, while the older privacy index still reports devnet and `zolana`. Confirm release endpoints and package versions directly before integration.

## Evidence and remaining work

Seventeen local tests pass on Windows and WSL. They verify fixed amounts, encrypted storage, access control, fee arithmetic, insufficient funding, concurrency, retries, persistence across object recreation, receipt validation, and refusal of public or unqualified routes. Provider simulation verifies the APP-01 control flow. The on-chain payment, privacy and fee tests for CREW-004 to 008 pass in LiteSVM with real proofs (see above). The same tests on a live cluster are pending until a cluster runs the ZK proof program. This module does not claim that live acceptance tests pass.
