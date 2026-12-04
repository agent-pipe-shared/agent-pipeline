# c76 FV-B — the create-adr materialization and the F1 set-phase reds of the C75 Full Verify are fixed

Applies on the C76 chain (base: the applied chain plus the C76 intake commits). It changes three test files only; no product module changes. Criterion binding: AC-264 is the closest existing accepted criterion (a fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged.

## What it changes

Three Full Verify reds of the installed C75 (`fc1cf868b`) were stale fixtures and assertions, each measured to its own cause. In every case the C75 product behavior is intended and stays.

1. `signed-spec-descriptor-tests` SSD001 and `architecture-baseline-tests` 7.12, 7.13, 7.13b, 7.13c, 7.13d: one shared cause, not a missing sidecar.
   - C75 AC wired `moveMaterializedDrafts` (`lib/architecture-prospective-materialization.mjs`, called from `lib/architecture-design.mjs` in `materialize-architecture`): after the accepted `NNNN-<slug>` record exists, `docs/adr/draft-<slug>.md` and `.json` move byte for byte to `docs/adr/materialized/draft-<slug>.*` (finding V10 of the Claude greenfield). The signed-source readers already fall back to `materializedDraftPath(path)`, so the signed digests still bind the same bytes.
   - The two tests read the old physical path after `materialize-architecture` (`ENOENT ... docs/adr/draft-method-egm.json` / `.md`), the very ENOENT of the Full Verify. The draft pair is not "no longer written": it is written by create-adr and then moved by the materializer, as designed (`architecture-prospective-materialization.test.mjs` APM022-029 pin the move itself).
   - `plugins/pipeline-core/lib/signed-spec-descriptor.test.mjs`: a helper `signedBytes` reads a signed companion at its physical path, else at `materializedDraftPath(path)`; SSD001 uses it for both the before and the after measure. The measure (the signed bytes are unchanged by materialization) is kept, not weakened.
   - `plugins/pipeline-core/scripts/architecture-baseline.test.mjs` (`fixtureWalk`, shared by 7.12-7.13d): "the signed proposal is never rewritten" now compares the exact signed bytes at the moved path and also asserts that the old `docs/adr/draft-*` path is gone. That second assertion is new and pins the V10 outcome inside the create-adr walk.
2. `pipeline-state-tests` PS14c, PS14f, PS14h (F1-integration), `harness/scripts/pipeline-state.test.mjs`.
   - The full stderr of `set-phase implementation` lists the two open points: `SEC-CLOSE-SCANNER-NOT-EXECUTED` for gitleaks and for semgrep (`binary_missing`). C75 GW-17 made the entry check read an absent scanner entry as enabled for a blocking security gate (`manifestWithCloseScannerDefaults`), the way the close reads it; the F1 fixture manifest declares `gates.security: blocking` with no scanner block, so it now needs both tools. The Full Verify runs with an empty `HOME`, so no scanner is installed there. PS14f and PS14h follow (the phase stays `design`).
   - The product is right (PO 2026-11-16: a missing scanner stops the plan gate and the implementation entry). The case measures that `set-phase` persists `activeFeature.phase`, not the scanner chain, which `security-close-chain-is-hard-per-calibration` pins. The fixture manifest now declares `gates.security: mode: off`, the documented opt-out, with a comment naming the reason; the F1 result no longer depends on the tools installed on the machine.
3. `pipeline-state-tests` HL-2 and HL-3 (the human-legible briefing block), same file; red at the base too, not named in the briefing, found while reading the full failure list of the suite.
   - `submit-plan --profile feature` refuses `PLAN-SUBMIT-REVIEW-MISSING` since C75 Q (GW-12) unless a design review receipt of the feature exists over the current PRD and Spec bytes. The block never wrote one. It now calls the existing `writeCurrentDesignReviewReceipt` (`lib/design-review-receipt-test-support.mjs`, the helper the other submit-plan fixtures use) after its final sources are on disk, immediately before the real `submit-plan`. The refusal is not stubbed.

No new test case ids; the case lists of the three suites do not grow (case-completion rows need no refresh).

## Test-first record

RED observed on the clone base: SSD001 (`ENOENT ... draft-method-egm.json`, captured in `evidence/C76-FV-B-...-red-evidence.txt`), architecture-baseline 5 of 45 failing (7.12, 7.13, 7.13b, 7.13c, 7.13d, `ENOENT ... draft-method-egm.md`), pipeline-state PS14c, PS14f, PS14h (the `set-phase implementation refused: 2 open points` stderr above) and HL-2, HL-3 (`PLAN-SUBMIT-REVIEW-MISSING`). GREEN after the change, each run alone with `test-in.mjs --private-tmp --private-home`: signed-spec-descriptor 6 of 6, architecture-baseline 45 of 45, pipeline-state 1 of 1 (the file prints no per-case line when green).

## Not changed / not proven

- No product code changed: the move of the draft pair, the scanner default of GW-17 and the review-receipt precondition are intended C75 behavior.
- `plugins/pipeline-core/lib/architecture-prospective-materialization.fixture.mjs` is untouched (it writes the draft pair for the signed sources, which is correct; the readers adapt).
- Other suites that read `docs/adr/draft-*` after a materialization (`architecture-close-disposition.test.mjs`, `pins/approve-plan-materializes-the-chosen-adrs.test.mjs`) were not part of the three reds and were not run here.
- The full Verify was not run.
- The `pipeline-state.test.mjs` fixture opts the security gate out; it does not run a scanner. A project that must pass the F1 path on a machine with the tools is not exercised.
