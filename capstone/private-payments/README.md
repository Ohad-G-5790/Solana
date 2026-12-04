# Confidential professional payment flow

Run the contract tests with Node 22.23.3 or newer.

```sh
node --test private-payments/payments.test.mjs
```

The APP-01 module stores fixed obligations in an AES-256-GCM encrypted local store. A verified band session creates and authorizes an obligation. Only its band and professional can read it. The provider receives the gross USDC amount, one 10,000-base-unit fee, the net amount, and an opaque attempt reference. Show references stay in encrypted local records.

Supply `authenticate(session)` from a wallet-signature authentication service. It must verify a fresh challenge bound to the session before returning a wallet address. The test fixture substitutes a verified session and simulated payment provider. A string supplied by the caller is insufficient authentication.

The band and professional have independent payment authority in the provider wallet. `provider.submit` must obtain the band's signature over the exact payment, fee recipient and private recipient. It must settle gross, net and fee atomically. `lookup(reference)` must privately verify the original operation and return a final receipt, a confirmed zero-transfer/zero-fee failure, or an unknown result. A provider must atomically deduplicate every reference. Pending operations are only reconciled. A new attempt is possible after a final unpaid result. The application persists Pending before submission and never assumes that a network timeout means the payment failed.

SQLite write locks prevent concurrent local processes from authorizing the same obligation. The OS releases a process's locks when it exits or crashes, so the next process can reconcile a durable Pending record without deleting lock files. Encrypted records commit in a separate SQLite database with rollback journaling and synchronous EXTRA durability. This completes before external submission. Parent-directory metadata is synced on POSIX. Attempt references use an HMAC of the immutable obligation ID and sequence, so restarting produces the same reference for the same attempt. Canonical decimal strings represent gross amounts in USDC base units. The test suite kills a child process holding the lock and verifies recovery without a new submission. This uses the built-in Node SQLite API (tested on Windows Node 24.18.0 and WSL Node 22.23.3). Keep the store durable and backed up, and keep the encryption key separate from releases. Deleting a record or losing its encryption key loses payment history and replay protection. Durability assumes the filesystem and storage hardware honor SQLite synchronization requests. The store supports process-crash recovery and durable commit semantics. This prototype runs on one shared local filesystem. A distributed deployment needs a transactional database with the same locking and durability guarantees.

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

Seventeen local tests pass on Windows and WSL. They verify fixed amounts, encrypted storage, access control, fee arithmetic, insufficient funding, concurrency, retries, persistence across object recreation, receipt validation, and refusal of public or unqualified routes. Provider simulation verifies the APP-01 control flow. Live USDC movement and public-history privacy tests for CREW-004/005/008 are pending. This module does not claim that those live acceptance tests pass.
