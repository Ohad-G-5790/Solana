# Greenroom Anchor escrow

Course workspace for the approved USDC ticket escrow used by the Greenroom Capstone web experience. It includes the Anchor source, locked dependencies, deterministic Solana transaction tests, a local validator smoke test, and the independent review rubric. Build it at a fresh program address. The separate [Devnet guide](DEPLOY.md) covers deployment and initialization.

**Status** The escrow passed independent local QA. Professional payments run on Token-2022 confidential transfers with real zero-knowledge proofs in LiteSVM ([private-payments](private-payments/README.md)). They stay disabled live because devnet has the ZK proof program switched off. See [QUALITY-REVIEW.md](QUALITY-REVIEW.md) and [TEST-EVIDENCE.md](TEST-EVIDENCE.md).

For demo day, follow [DEMO.md](DEMO.md).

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

```sh
npm run build:program
npm test
npm run test:validator
```

The build script creates or reuses the local program keypair, synchronizes the program ID, and rebuilds the binary and IDL. Set `GREENROOM_ANCHOR` and `GREENROOM_CARGO_BUILD_SBF` if the intended binaries are outside PATH. The script selects v1.57 by default. No wallet or program keypair is shipped. Initialize a new deployment with its upgrade authority, verified USDC mint, Greenroom recipient wallet, and designated SOL processing-wallet signer. The configured Greenroom USDC account is its canonical associated token account.

## How to read results

- The compiled program tests use local six-decimal SPL tokens. They cover booking, sales, attendance decisions, transaction signers, refunds, settlement, cleanup, and generated conservation scenarios.
- The calendar client derives a venue’s time zone from geographic coordinates. The program validates the signed timestamp math against the zone stored on the registered venue. The organizers must review the offsets and times before signing.
- Sponsored purchases, scan-budget funding and check-in require the configured processing-wallet signer. In the client transaction, assign that wallet as the Solana fee payer. The USDC action fee is a separate transfer, except when taken directly from refund principal or the scan budget.
- The professional-payment workflow is separate. Its storage, authorization, privacy guard and reconciliation tests use a provider test double. The confidential payment itself (private USDC backed 1:1 by USDC, Token-2022 `TransferWithFee`, the encrypted 0.01 fee) is tested in LiteSVM under `private-payments/confidential-usdc`. The included Helius adapter fails closed. Do not treat any of these tests as live-cluster coverage.
- Dependency advisories from the pinned test stack may appear during npm installation. The runtime dependency audit was clean. The test tools are for local testing.
