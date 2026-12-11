# Independent Greenroom quality control

Review the exact source and ZIP candidate. Freeze its SHA-256 before scoring. Compare the candidate with the approved show escrow and private professional payment requirements.

| Category | Weight | Evidence required |
| --- | ---: | --- |
| Approved behavior and traceability | 25% | Map the approved requirement IDs to passing transaction, policy, client or live-provider assertions. Record uncovered and changed behavior. |
| Account authorization | 20% | Try incorrect signer, owner, mint, PDA, authority, destination and sponsor accounts where applicable. Verify these rejections preserve liabilities and the action fee. |
| Financial invariants | 20% | Reconcile ticket principal, scan funding, reimbursements, fees, payout rounding and rent. Verify duplicate or conflicting actions, rollback and boundary sequences. |
| Runtime tests and simulation | 20% | Run the compiled SBF suite with a controlled on-chain clock and exact boundary timestamps. Verify baseline and modified state, then exercise a local validator path when available. Run private provider verification separately. |
| Rust/Anchor implementation quality | 10% | Review state representation, account layouts, arithmetic, compute and stack warnings, maintainability, and diagnostics. Check format and lint results. |
| Reproducible handoff | 5% | Verify a clean unpack, exact tool versions, reproducible commands, test results and no bundled keys, dependencies or build caches. Verify new program identity. |

Rate each category from 1 to 10. Compute the weighted total with full precision before rounding to two decimals. A 10 requires direct passing evidence with no remaining material findings. A 9 permits minor issues with no user-visible correctness impact. A 7–8 means implementation is useful with unverified or incomplete cases. A 4–6 means multiple important gaps. A 1–3 means the category has little or no applicable verified evidence.

Approve the release only at **8.8/10 or higher** with no critical correctness issue and no missing required critical path. Keep a separate escrow-only score if useful, but do not use it as the full-scope release score. A mocked confidential payment establishes contract behavior, not a live transfer or the end-to-end privacy guarantee.

For every adverse finding, record the requirement ID, priority, file and line, observed behavior, expected behavior, evidence, and regression test. Hand those findings back to the implementer and rerun affected tests against the next candidate. Record what changed, verified fixes, residual issues and the new score.
