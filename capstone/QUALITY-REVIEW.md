# Independent Greenroom quality review

**Decision.** The standalone escrow earns **9.02/10** and is suitable for local developer testing. The full approved scope earns **7.96/10** and does not meet the **8.8/10** release gate. The live professional-payment rail remains the hard blocker.

## Update, 6 December 2026

The decision and scores in this review are the original scoring snapshot. They have not been re-run. This is what changed after that snapshot:

- **Devnet deployment.** On 5 December the escrow was deployed and initialized on devnet as program `GWbtjdfjKuSt22xNEiXg91F3gTey4UTMzTKeo3JLnytp` (SBPF v3). It uses Circle's devnet USDC. The greenroomtours.com `/capstone` page reads and writes this program. The sponsor relay runs in the site's Cloudflare Worker. On 6 December a ticket purchase went through the live relay: `xrd4u13jnR5rRxvSApeMGs1vnm1sKni6y7VmcTekJBUFsnfEA9PP7snaa8MoVJvYvTqaVuGtQrcGMtbQTSL2sEU`. The processing wallet paid the network fee and the buyer's SOL balance did not change.
- **Continuous integration.** `.github/workflows/capstone.yml` builds the program from a clean checkout on every change. It runs the LiteSVM acceptance suite, which passes **48/48**, including the Berlin 28 March 2027 time-zone test. It also runs the Rust unit tests (**7/7**). This replaces the separate clean-rebuild job listed under Rebuild evidence.
- **Professional payments.** The Helius adapter is no longer the planned rail. `private-payments/confidential-usdc` pays professionals with Token-2022 confidential transfers of a private USDC backed 1:1 by USDC. A transfer fee of 100%, capped at 0.01 USDC, is withheld from the recipient and encrypted to Greenroom. Six LiteSVM tests generate and verify real zero-knowledge proofs for CREW-004 to CREW-008, and they pass in CI.
- **Still open.** The live payment gate below is still not met. Devnet has the ZK ElGamal proof program switched off, so no live-cluster evidence exists. Funding the private balance and withdrawing to USDC are public, so bands fund with lump sums that are not payment amounts. The site keeps professional payments unavailable, with no public fallback.

## Scores

| Category | Weight | Escrow | Full scope |
| --- | ---: | ---: | ---: |
| Approved behavior and traceability | 25% | 9.0 | 7.8 |
| Signer, mint, PDA and account authorization | 20% | 9.4 | 8.9 |
| Financial invariants and repeat protection | 20% | 9.2 | 7.8 |
| Runtime tests and simulation | 20% | 9.0 | 7.1 |
| Rust, Anchor and client code quality | 10% | 8.5 | 8.5 |
| Reproducible handoff | 5% | 8.0 | 8.0 |
| **Weighted result** | **100%** | **9.02** | **7.96** |

The escrow score covers the Anchor program and the small calendar and scanner helpers. It includes a real validator smoke check and compiled-program simulation. The full score also evaluates the separate professional payment path. The scores use the fixed weights in QC-RUBRIC.md.

## Review rounds

1. **Legacy baseline · 3.05/10.** The program took native SOL ticket payments, allowed an independent refund-beneficiary argument, and exposed extra payees. Seven host tests passed, with no approved instruction-level behavior proved. The old deployment ID was an unsafe target for incompatible account and instruction updates.
2. **First new candidate · 6.48/10 provisional full scope.** Static review found that checkout and scan funding did not bind the intended sponsor, scan omitted the sponsor signer, and Anchor duplicate-mutable-account checks could reject a buyer’s single USDC account. Professional-payment review found stale lock files after process crash and an insufficiently verified final failure receipt. Earlier smoke runners could hang after the validator exited.
3. **Correction and independent rerun.** The sponsor is configured and checked, a single buyer token source funds both principal and fee, supported shared accounts have explicit duplicate constraints, and the course package uses a fresh program identity. The APP-01 prototype now keeps encrypted records in durable SQLite, uses a crash-released lock and stable attempt references, and reconciles failures by reference. The smoke runner now polls signature status and exits cleanly.
4. **Final evidence at scoring.** I independently ran the Ubuntu LiteSVM and Node aggregate suite. **47/47 passed**, including sponsored purchases, exact attendance boundaries, account substitution, two generated conservation sequences, and **17** private workflow tests with a provider double. The final dedicated boundary suite also passed **3/3**, including a processor creating a missing venue token account and settling the full 37.50 USDC venue payment in the same transaction. Rust 1.89.0 host tests passed **7/7**, and strict Clippy passed. A real Ubuntu local-validator run executed a signed `register_band` transaction and verified its stored account. The transaction signature was `4D9RbrNvc78aTDgaPSUfLDZz7FNyjhPpP66ZpAPcGv3fhVedr8u1MsVEpBV4HThiUdWf6WGbhCW5chjm6EqXjdST`. The real validator check establishes deployment, RPC, signing and state-write behavior. The full escrow lifecycle ran in compiled LiteSVM.

## Remaining work

- **Live payment gate.** CREW-004, CREW-005 and CREW-008 require a real private USDC transfer, a 0.01 USDC recipient fee collected exactly once, and no public inference of the payment amount through the transfer, funding, withdrawal or public balances. Helius documents public funding/withdrawal amounts and an automatic public fallback when private receipt is unavailable. The adapter refuses live payment rather than using that fallback. The workflow tests verify the adapter contract and local state, not the live provider. No score threshold can replace that evidence.
- **Scenario fidelity.** The current evidence uses related assertions grouped into journeys. The exact rounding illustration in PAY-006 is covered directly by Rust arithmetic and settlement flows exercise different balances. The last-seat test serializes signed conflicting transactions under LiteSVM rather than submitting them in parallel via RPC. Some booking, fee and cleanup requirements have code review and grouped assertions rather than a standalone execution matching every approved fixture. Do not equate 47 passing test cases with literal execution of every acceptance example.
- **Rebuild evidence.** The ZIP package was inspected for its contents and program isolation. No wallet or program keypair is included. The clean extraction and rebuild job is being tracked separately from this scoring snapshot. See the handoff verification when it is complete.
