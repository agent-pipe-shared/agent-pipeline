# c66-wp5 — host-commit admission and the briefed RED evidence file (C66 WP-5, sinks S5 A+B, F1, F4b)

Applies after c66b (it edits the same files). It is a delta `1de2dc0d7..HEAD` of the slice clone, so it does NOT apply to the repository until c66b is applied first; `apply --check` on a clone that
carries c66b is exit 0. Criterion binding: AC-175 is the closest existing accepted criterion; the PRD and the Spec are unchanged. Status: a PROPOSAL pending one coordinator decision (next section).

## Deviation from the briefed design, and the decision it needs

The briefing asks for the evidence file to be "committed with the host commit". That is not deliverable inside the eight allowed files: the committed paths of a host commit are bound to the consent and to the claim by readers outside this
slice (`agy-host-observed-local-readback.mjs` lines 84 and 104 and `native-goldfish-host-observation.mjs` lines 99 and 131 require every committed path to be inside `allowedPaths`; `report.changedFiles` of the dispatch record is the claim).
Committing the evidence file would need a change in those files (or the evidence path added to the consent at briefing time, which is WP-3's file). This patch therefore builds the other branch of the decision: the evidence file is NOT committed
by the host; it stays untracked and the orchestrator lands it (it already lands dispatch results in its own commits). If the coordinator prefers the committed branch, the exact out-of-scope change is: add the declared evidence path to the
briefing's `allowedPaths` (WP-3) so that it is an ordinary claimed path; the diff-check exclusion in this patch already covers its trailing whitespace.

Proposed sentence for WP-3 (pending that decision, not final): "The RED evidence file is not part of the host commit: leave it untracked and do not list it in `changedPaths`; the host admission ignores that one declared file and the orchestrator lands it."

## What the patch changes (cause of F1: INFERRED)

- `lib/agy-host-commit-admission.mjs`: `declaredRedEvidencePaths(binding)` derives, on the host from the stored binding only, up to TWO literal paths: `evidence/<id>-red-evidence.txt` and, for an item delivery whose criterion source is
  `specs/<feature>/...`, `specs/<feature>/evidence/<id>-red-evidence.txt`. The assessment takes an optional `evidencePaths` (at most 2, normalized): such a file that is untracked and NOT claimed is outside the comparison (the new-untracked set
  and the preserved baseline set, so a re-dispatch may rewrite its predecessor's copy). A claimed one is an ordinary, consent-bound claim; a tracked one that changed is still an extra path; any other untracked file, another dispatch's evidence
  file and a sibling file under `evidence/` still refuse as AGY-HOST-COMMIT-PATH-MISMATCH.
- `lib/agy-host-commit-execution.mjs`: `evidencePaths` passes through both assessments; `git diff --cached --check` excludes this dispatch's `**/<taskId>-red-evidence.txt` (safe-id charset, no glob metacharacter). A source file with trailing
  whitespace and another dispatch's evidence file still refuse.
- `lib/native-goldfish-host-finalizer.mjs`: the stop passes the declared paths to every assessment and commit call. S5 change A: `checkSubagentHandbackBeforeStop` runs the same read-only assessment against the claimed `changedPaths` of a
  succeeded return of the plain-baseline route and refuses with `NATIVE-HOST-COMMIT-PATH-MISMATCH` and the bounded extra/missing paths (the hook already prints them), inside the existing three-refusal limit; drift, a git fault or any doubt allows.
- `lib/native-goldfish-host-state-part-2.mjs`: the declared evidence path(s) of an in-flight (not released) sibling are foreign paths of the concurrent plan. F4b: `itemReservationRepair` no longer says a delivered slice's host commit releases the
  reservation; it says a recorded terminal outcome does not, that integration or cancellation does, and keeps the cancel command and the trailer text.
- Tests: AHC18-AHC20 (17 to 20 cases), AHE17-AHE18 (16 to 18), NGHF50-NGHF51, NGFO09-NGFO10.

## Test-first, as it happened

- Admission and execution cases (AHC18-20, AHE17-18) were written first. I had already made the admission edit when I noticed; I reverted that one file with `git stash push` in the slice clone (a git write in the clone, not the helper tools), recorded RED, then
  `git stash pop`ped. The same was done for the finalizer file before the NGHF50 RED run. RED: AHC18 (PATH-MISMATCH) and AHC20 (BASELINE-CHANGED) failed, 18 of 20 passed; AHE17 (PATH-MISMATCH) and AHE18 (DIFF-CHECK) failed, 16 of 18 passed;
  NGHF50 failed (a hand-back claiming `src/change.mjs` beside a stray untracked file was allowed, status 0 instead of 2). AHC19 passes before and after (guards for the claimed and tracked cases).
- Changed after their first run: AHE17 asserted `status --porcelain`, which collapses an untracked directory (test defect, now `-uall`); NGHF50 first claimed a path outside the consent, which the existing shape check already refuses
  (NGHR-FINAL-SHAPE), so the case now uses a stray file and an unchanged claimed file, and the admission refuse list dropped CONSENT-PATH. NGHF51 was written with NGHF50. NGFO09 and NGFO10 have no RED run.
- No test proves that the stop or the hand-back passes `evidencePaths` end to end: the finalizer fixture's `.gitignore` hides `evidence/`, so such a case would pass vacuously.

## Step 0

The recorded detail of a real mismatch was not searched for. The cause (the unclaimed untracked evidence file is an extra path) is inferred from the source reading in the plan (S5 root cause 2) and from the RED run on the original code.

## Not changed / not proven

- Released sibling gap (named, not fixed): a sibling's evidence path stays foreign only while it is not released. A sibling that finishes first leaves its evidence file untracked; a later slice whose baseline predates it then sees "another
  dispatch's evidence file" and refuses (AHC18 asserts that refusal). If the evidence file stays untracked, the sibling's path must stay foreign after release as well; the terminal branch below the edit already does this for a released
  sibling's public files. This contradicts the plan's test sentence, so it is the coordinator's call.
- The item-governed (concurrent) route is not judged at the hand-back (needs the registry boundary under the lock); there change B and the stop-side check carry the fix. No behaviour test of change A on an item-governed Claude slice exists.
  Codex and Antigravity returns have no hand-back point.
- The sibling foreign path is pinned at the source (NGFO10), not driven through a registry fixture.
- Two derived literals are wider than "the exact briefed path": the briefing marker carries no evidence-path field and `redEvidencePath` depends on `pkg.spec`. If `pkg.spec` and the criterion locator name different features, the `specs/` file is not exempt
  (fail-closed). A `redEvidencePath` marker field (WP-3) would reduce this to one literal.
- F4b wording: the `Commit-Act: orchestrator` trailer and the word "only" come from test fixtures and are NOT verified against the integration reader. The old sentence was searched for one phrase in `plugins` and `harness` only; the NGHS44 pin
  (`Dispatch: .* (goldfish)`, in `native-goldfish-host-state.test.mjs`) is kept by the new text but that suite was NOT run.
- `lib/dispatch-briefing-build.mjs` and the hand-back refusal text in `hooks/native-goldfish-host.mjs` ("cannot repair a return it cannot read") are untouched.
- No full Verify. Suites ran one at a time in the clone: admission 20/20, execution 18/18, finalizer 63/63, fanout 10/10 (all exit 0).
