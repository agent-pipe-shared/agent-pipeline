# C75 O1 (T-AG8, R-16 wiring, R-8 pin) — Pipeline-written specs files are pipeline-owned in fitness class 1, the browser open item reaches the close, the greenfield-route pin names the pipeline-owned commit

Binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.
Base: the C75 build clone at 16ecb5ee3a3c07e9827dd0011adf01d05d011c11 (candidate 74 plus the C75 chain and packages A, B, C, D, E1, E2, F, G, I, J, K, L1, L2). Clone commit b61132a85.

## What it adds

- **T-AG8** (`lib/architecture-fitness-evaluators.mjs`, class 1): the skip next to `isRecordOnlyPath` also skips `specs/<feature>/design/critic-review-unit.json`, the one non-prose file under `specs/` a Pipeline writer produces that the record-only set did not already hold (writer: `lib/feature-package-registration-support.mjs`, `criticReviewUnitPath`; `lifecycle.json`, `result.md` and everything under `evidence/` were already skipped). The pattern is local to the evaluator on purpose: `lib/record-only-paths.mjs` also decides what a push may carry, and this tile does not widen that. A hand-written spec file stays counted.
- **R-16 wiring** (`scripts/finish-feature.mjs`): the three `openChecksOf` calls (the asked list, the merged-offer list, the decline record) now pass `{ browserProduct, browserCapabilityState, owner }` from one helper `browserOpenOptions`. A browser product is a Spec (`specs/<feature>/spec.md`) that requires `browser-e2e` evidence or names the reserved `command:browser-smoke` check (the same test the plan hand-off uses); the state is the cached `observeBrowserCapability` readback (no browser is launched at a close); the owner is the close's `--by`. Any fault yields no option, so an open item never blocks. Injection points for tests: `deps.readSpecFn(root, featureId)`, `deps.browserCapability({ rootDir })`.
- **R-8 pin** (`lib/architecture-public-greenfield-route.test.mjs`, G20-36): restated in place under QG-04, R-8 named. It now asserts the `commit-pipeline-owned.mjs --root <root> --agent` command and that neither the hand `git add` / `git commit -F` route nor the stage-0/design trailer text is in the step. The now unused `stage0Footprint` import is removed.

## RED then GREEN

- Added assertions to existing cases only for the fitness suite ("Class 1: the Pipeline's own records ... (C30E)"); the existing `specs/f/plan.json` pin is kept (see below). One new case id: "C75 O1 R-16: a browser product without the browser capability names the browser/device check ..." in `scripts/finish-feature.test.mjs` (the suite that covers the acceptance question; 226 -> 227 cases). It needs a case-completion row if that list is pinned.
- RED on the unchanged code (kept in the clone): fitness `expected 'pass', actual 'finding'` for `specs/f/design/critic-review-unit.json`; finish-feature R-16 case: the question named only the standing check; greenfield G20-36: `did not match /git add -- .*architecture\/design-materialization\.json/` (red at the base too, since C75 L2).
- GREEN: `architecture-fitness.test.mjs` 82/82; `finish-feature.test.mjs` 227/227; `architecture-public-greenfield-route.test.mjs` 11/11; `close-acceptance-record.test.mjs` 3/3; the check file 3/3.
- `finish-feature.mjs` is exactly 999 lines (`wc -l`; the two new imports share one line to stay inside the 1000-line pins in the same suite).

## Not changed / not proven

- **plan.json stays counted (deviation from the tile wording).** No Pipeline writer of `specs/<feature>/plan.json` exists in `plugins/pipeline-core/lib`, `scripts` or `harness/scripts` (only `scratch/seal-plan.json`, `resume-plan.json`, and the hand-written `plan.md`). The briefing says to derive the list from the writers, not to guess, so `plan.json` is not skipped and its pin is untouched. Review receipts under `specs/<feature>/review/` and `threat-model.json` were read only by Pipeline code in the files searched; no writer was found in the budget, so they are not skipped either. If the PO wants them owned, name the writer or widen on purpose.
- The R-16 line is recomputed at each run of the close from the live capability state; a capability that changes between the question and the signed rerun changes the open-check list the request binds (a signed request would then mismatch and be re-asked). Not exercised by a test.
- The signed (merged) offer uses `mergedChecks`, covered by the same helper but without its own case; the chat question is the asserted path.
- No full Verify run; no Critic review; no pins under `lib/pins/` touched.
