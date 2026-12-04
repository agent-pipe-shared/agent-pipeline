# c75-q — test fixtures that submit an epic or feature plan carry a current design review receipt (candidate 75, GW-12 follow-up)

Applies on the C75 chain like any other held patch (`git apply --check` on the real HEAD: exit 0). Criterion binding: AC-264 is the closest existing accepted criterion (fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged. Test files only: no production file changed, `submit-plan`'s refusal is neither weakened, stubbed nor bypassed, and no fixture changed its submission class (every one still submits `--profile feature`).

## What the patch does

Shared helper (new, the one place): `plugins/pipeline-core/lib/design-review-receipt-test-support.mjs`, `writeCurrentDesignReviewReceipt({ root, featureId, prdPath, specPath, round, previous })`. It writes the library's own receipt bytes (`createDesignReviewReceipt`) over the PRD and Spec bytes currently on disk, next to the PRD as `design-review-<round>.receipt.json`, which is where `designReviewSubmitRefusal` looks. A fixture calls it after its last PRD/Spec byte change.

| Suite | Cause (read from the failing assertion) | Change |
|---|---|---|
| `hooks/design-course-command-admission.test.mjs` | 17 of 17 `PLAN-SUBMIT-REVIEW-MISSING` at the exported `fixture()` | `fixture()` writes a current receipt before its `submit-plan` |
| `lib/pins/catalogue-admit-prescribed-lifecycle-verbs.test.mjs` | 33 of 35 `PLAN-SUBMIT-REVIEW-MISSING`, its own local copy of `fixture()` | same one call |
| `scripts/pipeline-state-rebind-runner.test.mjs` | 4 of 18, `generatorSubmitFixture` | same one call (the `mini` case is untouched) |
| `scripts/pipeline-state-observer-conformance.test.mjs` | 2 of 18, the two feature-profile submit cases | one call in each (the `mini` cases are untouched) |
| `lib/plan-authority-staging-guard.test.mjs` | 1 of 11, the set-feature then submit-plan case | the receipt is written before the sources are committed and committed with them |
| `lib/pins/design-phase-d64-criterion-parser-and-sanitized-review-chain.test.mjs` | 4 of 14, `submittedRoot` met the missing receipt before the criterion check the cases examine | one call in `submittedRoot` |
| `lib/pins/approval-bound-design-package-lives-in-an-ignored-directory.test.mjs` | 1 of 16, see "Restated" | case restated |
| `lib/pins/design-course-run-v2-refuses-its-own-documented-routes.test.mjs` (A10) | 1 of 10, it uses `hooks/design-course-command-admission.test.mjs` `fixture("feature")` | no edit of its own: green through the shared fixture |
| `lib/pins/lifecycle-coordination-commands-refused-as-implementation-writes.test.mjs` | 1 of 35, same shared fixture | no edit of its own: green through the shared fixture |
| `lib/project-onboarding-v3.test.mjs` | 3 cases `PLAN-SUBMIT-REVIEW-MISSING` (kickoff authority, kickoff language, promotion language), each a `submit-plan` right after the architecture design fixture with no receipt | a local helper `writeCurrentReceiptForActiveFeature` (feature id and paths read from State, then the shared helper) called after the last PRD/Spec byte change, before `submit-plan`; no case added |

## project-onboarding-v3.test.mjs against the base clone

Run alone, `--private-tmp --private-home`, one run at a time. Base clone `scratch/clones/c75` (HEAD `ba4cf8341`, the base before the C75 packages): 1/1 file level, exit 0, no case red. So the suite was NOT red at that base (the briefing expected it to be). Chain clone before the patch: file red. Cases that differ from the base (all 8 red cases):

| Case | Cause | In this patch |
|---|---|---|
| a real fresh local kickoff is immediately a valid canonical PO authority | GW-12 | fixed |
| kickoff choosing a language different from the portable-seed default ... | GW-12 | fixed |
| promoting a PRD whose language differs from kickoff's own answer ... | GW-12 | fixed |
| the public onboarding handover is executable ... codex / claude / antigravity (3 cases) | `present-plan` refused with 2 open points, both `SEC-CLOSE-SCANNER-NOT-EXECUTED` (gitleaks and semgrep `binary_missing`) | NOT GW-12, not fixed: green when the run keeps the machine's real HOME (scanners found), red only under `--private-home` |
| NVA-R40-PROJDRIFT | same two scanner open points at `present-plan` | NOT GW-12, not fixed, same condition |
| the seeded dev-plan gate refuses implementation before approval and admits it after | same two scanner open points at `present-plan` (read with a temporary probe, reverted) | NOT GW-12, not fixed, same condition |
| the fixture's own security-scan.mjs call graph ... (SECGATE-2) | `Cannot find module .../scripts/toolchain-preflight.mjs` imported by `scripts/security-scan-cli-support.mjs`: a C75 package added that import and the case's hand-kept `COPY_MAP` (about line 6201) does not copy it (and possibly its own closure) | NOT GW-12, not fixed; red with and without `--private-home` |

After the patch: with the machine's real HOME only SECGATE-2 is red (1 case of the file; every GW-12 case and the five scanner-dependent cases pass). Under `--private-home` (what Verify's workers use) the five scanner cases and SECGATE-2 stay red. The scanner cause needs a decision outside this patch: the fixtures inject neither a scanner-ready dependency nor an exception file for the `security-scanners` entry check (`beforeSignatureEntryGate`, `scripts/pipeline-state-c34-12.mjs`, check id `security-scanners`, reading `securityScannerEntryCheck`).

## Restated (QG-04 written justification)

`approval-bound-design-package-lives-in-an-ignored-directory.test.mjs`, "[entry gate] submit-plan refuses an uncommitted PRD or Spec and names the path; another package file does not block it" (title unchanged, no case id added): the case edited the Spec after its review and asserted the uncommitted-source refusal `PLAN-SUBMIT-UNCOMMITTED`. Since GW-12 the changed Spec is refused one step earlier, as `PLAN-SUBMIT-REVIEW-STALE` (same cause: a Spec that changed after its review). The case now asserts that stale refusal first (non-zero, State unchanged), then writes a round-2 receipt over the changed bytes (the changed Spec is reviewed, still uncommitted) and asserts the original `PLAN-SUBMIT-UNCOMMITTED` naming the Spec path and the unchanged State, exactly as before. Nothing in the original assertions was weakened or dropped.

## Not changed

- No production file. A red of another cause was not fixed (see the project-onboarding-v3 row for its quoted differences against the base).
- `scripts/pipeline-state.test.mjs` keeps its own receipt helper (`writeDesignReviewReceiptFixture`, written by C75 G); the new shared helper is for the suites in this patch. Merging the two is a later tidy-up, not needed for green.
- `lib/pins/design-course-run-v2-refuses-its-own-documented-routes.test.mjs` and `lib/pins/lifecycle-coordination-commands-refused-as-implementation-writes.test.mjs` have no hunk: the shared `fixture()` they import is fixed once at its cause.
- The new helper file has no case, so no case-completion row is needed and no new test file is added to Verify. The helper is a plugin `lib/` module that only tests import; a boundary-map entry may be needed if the boundary check lists unowned `lib/` files (not run here).

## Not proven

- Only the suites above were run, each alone in the clone with a private TMPDIR and HOME. Other suites that reach a real feature `submit-plan` (the C75 G "not proven" list) were not run by this patch.
- Foreground runs that passed 180 s were moved to the background by the harness (`catalogue-admit-prescribed-lifecycle-verbs`, and every `project-onboarding-v3` run, about 13 minutes each because the file runs its 12 shards serially in two chunks, `--name` does not narrow it); each was allowed to finish and its result read before the next started.
- The three GW-12 onboarding cases were proven green only in the run that keeps the real HOME; under `--private-home` the same cases pass too (they are not in its failing list), the remaining reds there are the other-cause ones above.
- RED test-first record: `evidence/C75-Q-TEST-FIXTURES-SUBMIT-THEIR-PLAN-WITH-A-CURRENT-DESIGN-REVIEW-RECEIPT-red-evidence.txt` holds the RED run of `design-course-command-admission` (17 of 17 failed, all `PLAN-SUBMIT-REVIEW-MISSING`, a missing-behaviour assertion). The wrapper exit code in it is 0 because `test-in.mjs` itself always exits 0 and prints the inner `exit 1`; no non-zero exit code is claimed.
- The briefing says both that the check test applies the patch to the real HEAD (check description, DoD) and that it applies it to the chain clone `scratch/clones/c75b`. The check test follows the repository-root form (like the C75 G check test); `save-patch` printed `apply --check on repo: exit 0`.
- `test-in.mjs` prints `exit N` of the inner `node --test`, but its own exit status is 0, so a capture wrapper reports exit 0 for a red run. Results below are the printed counts.
