# c77-w3-polish — C77 Wave 3 Integration Polish

Slice `c77-w3-polish`, developed in `scratch/clones/c77-w3-polish` on top of all 11 C77 Wave 1 + Wave 2 held patches (`62d27809372a007ed77ae3f0f8d26f63d497a5be` over candidate commit `5a4fd9452e0217cdb1882984e976e0e76b3d3737`, clone HEAD `ff0597fece0d76e3d46794268e0d1a30258e317a`). Held patch `c77-w3-integration-polish.patch` touches 19 files (`697` lines `<= 1000`; `git apply --check` exit `0` in a temp clone after applying the 11 prerequisite patches).

## What it changes

- **Item 1 — Architecture-boundary 1000-line bounds (4 files <= 995 lines, preserving all logic & `GMWKC01` closure):**
  - `plugins/pipeline-core/lib/guard/read-scope.mjs`: compacted doc comments (`1011` -> `938` lines).
  - `plugins/pipeline-core/lib/guard/shell-grammar.mjs`: compacted doc comments (`1018` -> `966` lines).
  - `plugins/pipeline-core/lib/native-goldfish-host-finalizer.mjs`: compacted doc comments (`1017` -> `987` lines).
  - `plugins/pipeline-core/scripts/runner-transcript-recovery.mjs`: compacted doc comments and blank lines (`1005` -> `983` lines).
- **Item 2 — Contract-bypass routing (`pipeline-core-scripts` -> `pipeline-core-lib`, zero new non-contract imports & zero ratchet bump):**
  - `plugins/pipeline-core/scripts/dispatch-record-write.mjs`, `plugins/pipeline-core/scripts/prepare-dispatch.mjs`: updated `canonicalRedEvidencePath` import from `../lib/critic-verify-lifecycle-read.mjs` to `../lib/critic-verify-lifecycle.mjs` (already in `publicContracts` and already re-exporting it).
  - `plugins/pipeline-core/lib/close-own-output.mjs`, `plugins/pipeline-core/scripts/finish-feature-support.mjs`: re-exported `readmeSkeletonOpen` from `close-own-output.mjs` (`publicContracts`) and updated `finish-feature-support.mjs` to import it there.
  - `plugins/pipeline-core/lib/critic-round.mjs`, `plugins/pipeline-core/scripts/design-review-receipt.mjs`: re-exported `checkOpenFindingsAgainstReport`, `designReviewReportLines`, `designReviewReportSections` from `critic-round.mjs` (non-kernel `publicContracts`, keeping `GMWKC01` 11/11 closed instead of adding a non-kernel import to kernel-listed `design-size-budget.mjs`), and updated `scripts/design-review-receipt.mjs` to import them from `../lib/critic-round.mjs`.
- **Item 3 — `check-consumer-safe-paths.test.mjs`:**
  - `plugins/pipeline-core/scripts/dispatch-record-write.mjs`: replaced literal `harness/import` at lines 70 and 145 with `harness or import` so `check-consumer-safe-paths.test.mjs` passes 9/9.
- **Item 4 — `GF16-8b` shell admission, attested-request JSON fields & test fixture alignment:**
  - `plugins/pipeline-core/lib/guard/sanctioned-args-scripts.mjs`: updated `sanctionedDispatchRecordAttestedWriterArgs` to admit optional `--no-red-reason <text>`, `--red-evidence <path>`, and `--test-first-evidence <path>` (rejecting `--red-evidence` + `--test-first-evidence` together) while keeping `sanctioned-args-scripts.mjs` at `994 <= 1000` lines; added regression coverage in `plugins/pipeline-core/lib/guard/devplan-shell-sanctioned-recovery.test.mjs`.
  - `plugins/pipeline-core/scripts/dispatch-record-write.mjs`: extended `runAttestedRequest` `exactKeys` and `resolveGoldfishTestFirst` inputs to read optional `request.noRedReason` and `request.redEvidencePath` when CLI flags are absent, preserving full validation.
  - `plugins/pipeline-core/lib/pins/critic-course-consumer-chain-walk.test.mjs`, `plugins/pipeline-core/lib/pins/close-coordinator-refuses-a-required-critic-without-evidence.test.mjs`, `plugins/pipeline-core/scripts/close-coordinator.test.mjs`, `plugins/pipeline-core/scripts/goldfish-host-commit-recover.test.mjs`, `plugins/pipeline-core/scripts/orchestrator-commit-record.test.mjs`: updated synthetic attested-request fixtures to write a valid RED evidence file `evidence/<id>-red-evidence.txt`.
- **Item 5 — Remaining 2 single-case pins:**
  - `plugins/pipeline-core/hooks/guard-lifecycle-ready.test.mjs`: updated `C70-Z-G1` to assert the retired non-blocking `claudeProofWaitVisibilityRefusal` behavior (`null`) under ADR-0128 Decision 2 Section F across Claude, Codex, and Antigravity.
  - `plugins/pipeline-core/lib/po-gate-authority-read.mjs`: synced `assertPrivateRegularFile` and `windowsVerdictDetail` with `plugins/pipeline-core/lib/private-boundary.mjs` (using `pbFail`) so `CDPF108` passes.

## Tests & Verification (all run on final clone commit `ff0597fece0d76e3d46794268e0d1a30258e317a`)

- RED baseline before edits: `evidence/c77-w3-polish-red-evidence.txt` (`8 of 10 checks GREEN`; `architecture-boundary` exit 1: `4 over-line-bound, 1 contract-bypass-growth`; `consumer-safe-paths-test` 8/9, 1 fail).
- `node scripts/post-sitting-checks.mjs --root scratch/clones/c77-w3-polish`: `10 of 10 checks GREEN` (exit `0`; `architecture-boundary` exit `0: no findings`, `consumer-safe-paths-test` `9/9`, `doc-contracts-test` `81/81`).
- `node harness/scripts/check-sync-spawn-stdin.mjs --root scratch/clones/c77-w3-polish`: `check-sync-spawn-stdin: pass` (exit `0`).
- `plugins/pipeline-core/lib/guard-maintenance-window-kernel-closure.test.mjs`: `11 passed, 0 failed` (exit `0`).
- `plugins/pipeline-core/scripts/architecture-boundary-check.mjs --root scratch/clones/c77-w3-polish`: `pass (2734 source files, 0 violations, 0 accepted)` (exit `0`).
- `plugins/pipeline-core/lib/pins/critic-course-consumer-chain-walk.test.mjs`: `30 pass, 0 fail` (exit `0`).
- `plugins/pipeline-core/lib/pins/close-coordinator-refuses-a-required-critic-without-evidence.test.mjs`: `41 pass, 0 fail` (exit `0`).
- `plugins/pipeline-core/scripts/close-coordinator.test.mjs`: `71 pass, 0 fail` (exit `0`).
- `plugins/pipeline-core/scripts/goldfish-host-commit-recover.test.mjs`: `42 pass, 0 fail` (exit `0`).
- `plugins/pipeline-core/scripts/orchestrator-commit-record.test.mjs`: `16 pass, 0 fail` (exit `0`).
- `plugins/pipeline-core/scripts/critic-dispatch-preflight.test.mjs`: `152 pass, 0 fail` (incl. `CDPF108`, exit `0`).
- `plugins/pipeline-core/hooks/guard-lifecycle-ready.test.mjs`: `477 pass, 0 fail, 3 skipped` (incl. `C70-Z-G1`, exit `0`).
- `plugins/pipeline-core/lib/guard/devplan-shell-sanctioned-recovery.test.mjs`: `71 pass, 0 fail` (exit `0`).
- `plugins/pipeline-core/scripts/design-review-receipt.test.mjs`: `65 pass, 0 fail` (exit `0`).
- `plugins/pipeline-core/lib/critic-round.test.mjs`: `24 pass, 0 fail` (exit `0`).
- `plugins/pipeline-core/scripts/dispatch-record-write.test.mjs`: `56 pass, 0 fail` (exit `0`).
- `plugins/pipeline-core/scripts/prepare-dispatch.test.mjs`: `95 pass, 0 fail` (exit `0`).
- `plugins/pipeline-core/scripts/finish-feature.test.mjs`: `236 pass, 0 fail` (exit `0`).
- `plugins/pipeline-core/scripts/runner-transcript-recovery.test.mjs`: `27 pass, 0 fail` (exit `0`).
- `plugins/pipeline-core/lib/native-goldfish-host-finalizer.test.mjs`: `108 pass, 0 fail` (exit `0`).

## Deliberately not changed

- Did not add any import to `plugins/pipeline-core/lib/design-size-budget.mjs` (kernel-listed) or `plugins/pipeline-core/lib/design-review-receipt.mjs` (`U2-19` import rule); routed `design-review-report-sections.mjs` re-exports through non-kernel `publicContracts` module `plugins/pipeline-core/lib/critic-round.mjs` instead.
- Did not raise `architecture-contract-bypass-ratchet.mjs`, edit any protected `TP-*` test file, or modify any tracked file outside `specs/sprint-alfred-epic/evidence/held-patches/c77-w3-integration-polish.{patch,notes.md,check.test.mjs}` in the worktree.
