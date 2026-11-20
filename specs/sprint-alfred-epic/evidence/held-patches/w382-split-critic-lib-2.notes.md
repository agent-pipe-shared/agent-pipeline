# w382 - layering slice critic part 2: the last two lib edges to `check-critic-skip-coverage.mjs` close (candidate 33, slice C33-L3CR2, plan rows B.4 / B.5 / D.2)

Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

Status: complete for the two scripts of this slice. `critic-generic-batch.mjs` and `historical-fresh-review-admission.mjs` no longer import
`scripts/check-critic-skip-coverage.mjs`; no non-test file directly in `lib/` imports either of the two scripts any more.

## What

Base: the stacked candidate 33 clone (chains B, C, D, E and the w381 patch applied) at 73568a0b0. The patch is a diff of one clone commit
against that base. It does NOT apply to the repository HEAD (`git apply --check` exit 1 on `critic-generic-batch.mjs`, which the chain
patches change): this is the stacked-base situation described for w381, not a defect; the check file reports that case as skipped.

Behaviour-preserving. No export name, signature or CLI behaviour changes; no new schema, status, writer, mirrored copy or test file.

### Moves (byte-identical, cut by line range from the base text; no rewriting)

| New file | Lines | Moved from | Holds |
|---|---|---|---|
| `lib/critic-runner-manifest-parity.mjs` | 45 | `scripts/check-runner-manifest-parity.mjs` lines 5-44 | `checkRunnerManifestParity` |
| `lib/critic-skip-coverage-range.mjs` | 241 | `scripts/check-critic-skip-coverage.mjs` lines 22-247 | `RUNNER_MANIFESTS`, `gitBlobBytes`, `signedImportFailure`, `manifestValue`, `validateStampOnlyRange`, `createLocalDispatchEvidenceBinding`, `evaluateSignedQualityImportReviewAdmission`, `evaluateSignedQualityImportReviewAdmissionCore`, `observeHistoricalFreshReviewTargetAuthority` |

- `scripts/check-runner-manifest-parity.mjs` is now one re-export line (`export { checkRunnerManifestParity } from "../lib/critic-runner-manifest-parity.mjs"`).
- `scripts/check-critic-skip-coverage.mjs` re-exports the three public names (`createLocalDispatchEvidenceBinding`,
  `evaluateSignedQualityImportReviewAdmission`, `observeHistoricalFreshReviewTargetAuthority`) from the new lib file; every other line,
  including the unused imports and the import of `./check-runner-manifest-parity.mjs` (pruning would rewrite untouched text), is unchanged.
  `evaluateSignedQualityImportReviewAdmissionCore`, `validateStampOnlyRange` and the other helpers were never exported and stay private to the new file.
- Importers repointed (import path only): `lib/critic-generic-batch.mjs` line 16 and `lib/historical-fresh-review-admission.mjs` line 8 now import from `./critic-skip-coverage-range.mjs`.

Only the import header is new text. The lib file imports `review-economy`, `critic-skip-decision`, `dispatch-record`, `commit-message-policy`,
`signed-quality-package`, `review-admission-read` and the new parity file. `historicalFreshReviewCaptureFacts` and `historicalFreshReviewPacketBinding`
are taken from `review-admission-read.mjs` (where `historical-fresh-review-admission.mjs` re-exports them from) so the new file does not import
`historical-fresh-review-admission.mjs`. No import of `scripts/` or `hooks/`. Direct cycles: none (none of its direct imports imports it; the former
direct cycle historical-fresh-review-admission -> script -> historical-fresh-review-admission is gone). Transitive: a throwaway static closure
(lib files only, not following `scripts/` or `hooks/`; the guard-split-map graph command was not run) shows that `critic-skip-coverage-range.mjs` reaches
`critic-generic-batch.mjs` through `review-admission-read.mjs` -> `critic-course-admission.mjs` -> `critic-generic-batch.mjs`, which imports the new file. That
strongly connected group is not new: before this patch the same loop ran generic-batch -> script -> `review-admission-read.mjs` -> `critic-course-admission.mjs`
-> generic-batch, and w381 already put `review-admission-read.mjs` behind `critic-packet-checkout.mjs`. The new file only joins the group; breaking the
group is a separate design item, outside this slice. The parity file imports only `node:fs` and `node:path`.

## Why

Plan `specs/sprint-alfred-epic/plans/architecture-remediation-plan-2026-11-20.md` B.4, B.5, D.2: non-test files directly in `lib/` must not
import `scripts/`. w381 left these two edges open because the helper lived in a script outside its write scope.

## Proof (clone `scratch/agent-out/c33/clone`, base 73568a0b0)

1. Export surface, base snapshot versus clone, one throwaway script, each module in its OWN fresh node process. Printed output, quoted:

   ```
   OK   scripts/check-critic-skip-coverage.mjs: 18 exports (13 functions, 5 other) identical names, typeof, name, length, source/value
   OK   scripts/check-runner-manifest-parity.mjs: 1 exports (1 functions, 0 other) identical names, typeof, name, length, source/value
   OK   lib/critic-generic-batch.mjs: 19 exports (14 functions, 5 other) identical names, typeof, name, length, source/value
   OK   lib/historical-fresh-review-admission.mjs: 10 exports (9 functions, 1 other) identical names, typeof, name, length, source/value
   OK   lib/review-admission-read.mjs: 91 exports (68 functions, 23 other) identical names, typeof, name, length, source/value
   ALL IDENTICAL
   ```
   (`DEFAULT_ROOT`, a path computed from the module location, is normalised to a placeholder; function comparison includes `toString()`.)
2. Boundary check on the clone (`architecture-boundary-check.mjs --root <clone> --json`, counts only): AFTER measured in this dispatch: 124 violations,
   28 excepted, 2,406 source files. BEFORE was NOT re-measured here (a run on a git-less base copy reported 0 source files and is not a baseline); the
   figures 124 / 28 / 2,404 are the w381 result recorded for the same base commit. Counts not higher; the two new files are owned by `pipeline-core`, no
   finding. By rule after:
   over-line-bound 46, unowned-path 78 (unchanged). The new files are 44 and 241 lines.
3. `rg` over non-test lib files for `check-critic-skip-coverage` and `check-runner-manifest-parity`: no import remains. What remains, not imports, stays:
   `lib/guard/command-catalogue.mjs` line 714 (a list of script names), `lib/review-admission-read.mjs` line 1057 (a list of source paths whose bytes are hashed;
   see "Not proven"), comments in `review-admission-read.mjs` and `critic-course-admission.mjs`, and the kernel list in `lib/guard-maintenance-window.mjs`
   (path strings, Coordinator's file).
4. Check test of this patch (`w382-split-critic-lib-2.check.test.mjs`, 6 cases) was RED before the work (5 of 6 failing, patch absent, exit 1, the apply case reported as skipped) and is GREEN after (5 pass, 1 skipped, exit 0). It is a new test file and is not registered in the Verify suite list.

## Kernel list entries needed (coordinator's job after the hand-back, not a stop condition)

`scripts/check-critic-skip-coverage.mjs`, `scripts/check-runner-manifest-parity.mjs`, `lib/critic-generic-batch.mjs` and
`lib/historical-fresh-review-admission.mjs` are entries of `NEVER_LIFTABLE_KERNEL_PATHS`, so two new files must join the list (and be named in
`docs/guard-maintenance-window-threat-model.md`, case GMWKC03):

1. `plugins/pipeline-core/lib/critic-skip-coverage-range.mjs`;
2. `plugins/pipeline-core/lib/critic-runner-manifest-parity.mjs`.

`lib/guard-maintenance-window-kernel-closure.test.mjs` GMWKC01 in the clone with this patch: 17 violations = the 8 base violations (routine-repair x2,
critical-action-approval-card, human-command-render x2, security-adapters x2, security-scanner-diagnostics, all in other files) + the 4 of w381
(`critic-session-result.mjs` x2, `critic-packet-checkout.mjs` x2) + 5 of this patch: `check-critic-skip-coverage.mjs`, `critic-generic-batch.mjs` and
`historical-fresh-review-admission.mjs` import `critic-skip-coverage-range.mjs`; `check-runner-manifest-parity.mjs` and `critic-skip-coverage-range.mjs`
import `critic-runner-manifest-parity.mjs`. The other ten cases pass.

## Result block: suites run in the clone (one at a time, `scratch/agent-out/test-in.mjs`)

Counts are the runner's own summary; for the suites marked (file) the summary reports the file as one test. All green unless stated.
Same-stem and touched: `scripts/check-runner-manifest-parity.test.mjs` 1 (file); `scripts/check-critic-skip-coverage.test.mjs` 61/61;
`lib/critic-generic-batch.test.mjs` 41/41. `historical-fresh-review-admission.mjs` has no same-stem suite.
Closure and snapshot: `scripts/installed-bootstrap-import-closure.test.mjs` 1 (file); `lib/git-hook-runtime-snapshot.test.mjs` 8/8.
Importing suites (9 of the 12 allowed): `scripts/close-coordinator-audit-lifecycle.test.mjs` 19/19; `scripts/dispatch-record-write.test.mjs` 47/47;
`scripts/critic-packet-preflight.test.mjs` 20/20; `lib/critic-course-admission.test.mjs` 110/110; `scripts/verify-evidence-producer.test.mjs` 63/63;
`lib/pins/close-coordinator-refuses-a-required-critic-without-evidence.test.mjs` 37/37; `lib/portable-agy-authorship-export.test.mjs` 5/5;
`lib/pins/consumer-approved-plan-reaches-the-first-item-host-commit.test.mjs` 9/9; `scripts/critic-dispatch-preflight.test.mjs` 124 of 125 (see RED).
Fixture lists: `lib/scoped-verify-registration.test.mjs`, `lib/windows-assurance-verify-registration.test.mjs` and
`harness/scripts/check-verify-suite-registration.test.mjs` 1 (file) each; the new files need no entry there.

RED, reported not repaired (outside the write scope, test files are not edited):

- `lib/guard-maintenance-window-kernel-closure.test.mjs` GMWKC01: 17 violations, see "Kernel list entries needed" (two new files to list); the other ten cases pass.
- `scripts/architecture-boundary-check.test.mjs` case R1 (55 of 56 pass): the nine files that no longer import a script must leave `LIB_INVERSION_OFFENDERS`:
  `close-authorship-record.mjs`, `critic-generic-batch.mjs`, `critic-lifecycle-admission.mjs`, `critic-review-lineage.mjs`, `critic-verify-lifecycle.mjs`,
  `critic-verify-readiness.mjs`, `feature-package-registration.mjs`, `historical-fresh-review-admission.mjs`, `native-critic-export-admission.mjs`
  (seven from w381, `critic-generic-batch.mjs` and `historical-fresh-review-admission.mjs` from this patch).
- `scripts/critic-dispatch-preflight.test.mjs` CDPF102 ("drift pin ... copied into po-gate-authority-read equal their originals"): fails with
  `lib/plan-spec-state-v2.mjs: isPlainObject not found`. It reads `lib/plan-spec-state-v2.mjs` as text, which the earlier stacked chain D split into part files. Not caused
  by this patch: the same single case fails identically on an unmodified copy of the base (73568a0b0) in this dispatch. The other 124 cases pass.

Not run: `lib/project-onboarding-v3.test.mjs` (SECGATE-2 fixture list), `scripts/session-critic-finalizer.test.mjs`, `lib/git-hook-runtime-snapshot-fast-verify.test.mjs`,
the remaining `lib/pins/*` suites that import critic modules, `scripts/codex-critic-host.test.mjs`, the Coordinator's full set.

## Not changed

No export name, signature or behaviour; no `architecture/*`, `project/*`, `harness/*`, `guard-maintenance-window.mjs`, threat-model doc, test file,
map, boundary policy or fitness model. The w381 patch and notes are unchanged. Unused imports in the two scripts stay.

## Not proven / open

- Verify, Critic review and PO acceptance are not run.
- COVERAGE GAP (exact change needed, outside the write scope): `lib/review-admission-read.mjs` line 1057 (the function that builds
  `sourceCompositionSha256` for the historical fresh review policy revision) hashes the bytes of a fixed list of source files, among them
  `../scripts/check-critic-skip-coverage.mjs`. This patch moves 226 lines of that script (the signed-import range check and the target observer) into
  `lib/critic-skip-coverage-range.mjs` and `lib/critic-runner-manifest-parity.mjs`, which are not on the list: an edit of the moved code no longer changes
  that hash. The hash value changes once by design (the script's bytes changed). The change that keeps the binding: add
  `./critic-skip-coverage-range.mjs` and `./critic-runner-manifest-parity.mjs` to that list. The same question applies to w381's `critic-packet-checkout.mjs`
  (moved out of `critic-packet-preflight.mjs`, which is also on the list). No suite that pins the hash value was found or run.
- `lib/project-onboarding-v3.test.mjs` (SECGATE-2 fixture list) was not run, but `rg` over it for `critic-generic-batch`, `historical-fresh-review-admission`,
  `review-admission-read`, `critic-skip-coverage` and `critic-packet-checkout` finds nothing: the new files need no entry there.
- A leftover copy of the base used for the proof script lives in the untracked `scratch/c33-l3cr2/base`; it carries no deliverable.
