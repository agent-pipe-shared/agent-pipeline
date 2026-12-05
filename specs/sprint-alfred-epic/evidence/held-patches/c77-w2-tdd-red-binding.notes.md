# c77-w2-tdd — Auto-bind canonical RED evidence, enforce RED or --no-red-reason at record, single RED path & candidate-drift decoupling

Base commit: `7a9b46bc72f5eecfefb8b620022dcec631f1da8a` (`apply --check` on repo: exit 0).
Criterion binding: `AC-264` (ADR-0128 Decision 5 / Decision 6, `specs/sprint-alfred-epic/plans/c77/intake.md` GF16-8a, GF16-8b, GF16-22).

## What it changes

- **Single canonical RED path (`GF16-22`):** `canonicalRedEvidencePath(dispatchId)` (`evidence/${dispatchId}-red-evidence.txt`, null for invalid/unsafe ids) is defined in `plugins/pipeline-core/lib/critic-verify-lifecycle-read.mjs`, re-exported by `plugins/pipeline-core/lib/critic-verify-lifecycle.mjs`, and reused/re-exported by `plugins/pipeline-core/scripts/prepare-dispatch.mjs` (which also emits `redEvidencePath` when `package.id` is valid) and `plugins/pipeline-core/scripts/dispatch-record-write.mjs`.
- **Auto-bind canonical RED evidence (`GF16-8a`):** `plugins/pipeline-core/scripts/dispatch-record-write.mjs` (`runAttestedRequest` and `--request` when `--dispatch-id` / test-first flags are passed) probes `canonicalRedEvidencePath(dispatchId)` and `specs/<feature>/evidence/<dispatchId>-red-evidence.txt` (when feature is known via `--feature` or `block.itemDelivery.criterionLocator.sourcePath`) when no explicit `--test-first-evidence` / `--red-evidence` is supplied. A regular, non-symlink, non-empty file inside the repository with a non-zero exit marker and no harness error is classified `attested` and bound into `log[0].note` and the returned receipt (`testFirstEvidence: "attested"`, `testFirstEvidencePath`).
- **Enforce RED or `--no-red-reason` & harness-error classification (`GF16-8b`):** Adds `--no-red-reason <text>` (min 8 non-space characters, single line, no private absolute paths), `--dispatch-id`, `--test-first-evidence`, `--red-evidence`, and `--feature` to `parseArgs`. Missing/invalid/zero-exit/harness-error RED without `--no-red-reason` is refused with `DRW-TEST-FIRST-REQUIRED`, naming both admitted routes (`evidence/<id>-red-evidence.txt` via `capture-evidence.mjs` OR `--no-red-reason "<reason>"`). `classifyRedEvidenceFile` classifies `SyntaxError` / `ERR_MODULE_NOT_FOUND` / `require is not defined` (without `AssertionError` / `ERR_ASSERTION`) as `red-harness-error`, surfaced in the `DRW-TEST-FIRST-REQUIRED` refusal.
- **Decouple evidence/state-only commits from product candidate drift (`GF16-22`):** `isEvidenceOrStateOnlyPath(path)` and `candidateProductDrifted({ repoRoot, candidateCommit, headCommit })` in `plugins/pipeline-core/lib/critic-verify-lifecycle-read.mjs` (re-exported by `critic-verify-lifecycle.mjs`) treat follow-up commits touching only `evidence/**`, `specs/**/evidence/**`, or `docs/state.md` (regular non-executable files) as non-drifted (`drifted: false, evidenceOnly: true`). `recordCriticVerifyLifecycle` and `readCriticVerifyLifecycle` use this when `repoRoot` is supplied without `featureId`, while preserving all existing `CVL-CARRY-CONTENT-CHANGED` veto tests in `inspectConsumedCriticEvidenceCarryForward`.

## Checks (clone, one suite at a time)

- RED capture (`evidence/c77-w2-tdd-red-evidence.txt`) on `dispatch-record-write.test.mjs` before production edits: tests 56, pass 50, fail 6 (DRW27 + DRW52..DRW56).
- GREEN in clone (`scratch/clones/c77-w2-tdd`):
  - `plugins/pipeline-core/scripts/dispatch-record-write.test.mjs`: tests 56, pass 56, fail 0, skipped 0.
  - `plugins/pipeline-core/scripts/prepare-dispatch.test.mjs`: tests 95, pass 95, fail 0, skipped 0.
  - `plugins/pipeline-core/lib/critic-verify-lifecycle.test.mjs`: tests 36, pass 36, fail 0, skipped 0.

## Updated legacy fixtures

- In `plugins/pipeline-core/scripts/dispatch-record-write.test.mjs`, `cliFixture()` writes a canonical failing RED artifact (`evidence/<id>-red-evidence.txt`) by default (`withRed = true`, disabled via `withRed: false` in the new refusal tests), and DRW27 checks `persisted.log[0].note` includes both `"tool-use count and worker model not observed"` and `testFirstEvidence: attested`. All security/contract tests (`writeDispatchRecord` DRW01..DRW15, inode pinning, symlink checks, `record-attestation-*`, `W6-OM`) are untouched.

## Deliberately not changed / outside scope

- `plugins/pipeline-core/lib/guard/sanctioned-args-scripts.mjs` (sibling/guard slice) still admits only 4-arg `--repo-root` + `--attested-request` in the shell guard; `--no-red-reason` and `--red-evidence` on `--attested-request` await guard alignment if invoked via shell.
- Pin tests outside write scope (`critic-course-consumer-chain-walk.test.mjs`, `close-coordinator-refuses-a-required-critic-without-evidence.test.mjs`) call `dispatch-record-write.mjs --attested-request` without RED or `--no-red-reason` and were not edited or run; full `node harness/scripts/verify.mjs` is left to the Coordinator.
- `plugins/pipeline-core/lib/dispatch-briefing-build.mjs` keeps `ownRedEvidencePath` unchanged to avoid expanding `dispatch-briefing.mjs --help` import closure.
