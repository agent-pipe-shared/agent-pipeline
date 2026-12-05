# c78-w3-design-companion-triage — Auto-attach design companions in design-review-receipt & admit valid security-triage-receipts in stage-0 commit footprint (AC-264)

Stacked on C78 Wave 1 + Wave 2 (`c78-w1-win-ps-timeout.patch`, `c78-w1-claude-opus-xhigh.patch`, `c78-w2-audit-ledger-honesty.patch`, `c78-w2-codex-route-wait-critic.patch`, `c78-w2-close-state-mini.patch` over base `3a3fd0b8cade5dec53efe3e5e6eef2284c63bd31`); `git apply --check` on repo HEAD exits 0 (disjoint from Wave 1 + Wave 2 files).

## What it changes

- **AGY17-2 (`plugins/pipeline-core/scripts/design-review-receipt.mjs`):**
  - Adds `discoverDesignCompanions(repoReal, request)` (using `isRepoEntry` so symlinks and paths outside the repository are ignored) when `companionPaths.length === 0`, `sourcesAtRef === null` (working tree), and `request.specPath` matches `specs/<feature>/...`.
  - Auto-attaches `specs/<feature>/design/prospective-architecture.json`, `specs/<feature>/design/design.md` (if present), and regular `.md` files under `specs/<feature>/design/architecture-drafts/` **only** when `specs/<feature>/design/prospective-architecture.json` exists (so fixtures that plant only `design.md` without `prospective-architecture.json` keep `companions: []` unchanged).
  - Deduplicates, sorts in code-unit ascending order, caps at `MAX_COMPANIONS` (64), binds them into `sources.companions`, and includes `autoAttachedCompanions` in both `createReceiptFromDisk` and the CLI JSON output whenever companions were auto-attached.
- **AGY17-7 (`plugins/pipeline-core/lib/critic-evidence-carry.mjs`, `plugins/pipeline-core/lib/stage0-commit-footprint.mjs`):**
  - Exports `SECURITY_TRIAGE_RECEIPTS_PATH` and pure byte-level `isTriageReceiptAppend(beforeBytes, afterBytes)` from `plugins/pipeline-core/lib/critic-evidence-carry.mjs` (zero new imports; `isTriageReceiptAppendEntry` preserves the existing commit-entry wrapper).
  - Factors `stagedFileAppendAdmitted` in `plugins/pipeline-core/lib/stage0-commit-footprint.mjs` and exports `stagedSecurityTriageReceiptsAdmitted(projectDir)`: inspects `git diff --cached --raw -z --no-renames --no-abbrev -- project/security-triage-receipts.json`, confirms regular non-executable mode `100644` (`A` or `M`), reads `HEAD:project/security-triage-receipts.json` (or empty on `A`) and `:project/security-triage-receipts.json`, and validates with `isTriageReceiptAppend`.
  - Excludes `project/security-triage-receipts.json` from `stage0Footprint` / `GIT-03-STAGE0-EXCEEDS-BOUND` in `stage0CommitFindings` only when `stagedSecurityTriageReceiptsAdmitted(projectDir)` returns `true` (so valid 13+ Semgrep finding receipts > 60 lines commit cleanly while malformed, rewritten, executable, or deleted changes stay refused; `isStage0ExemptPath` is untouched).
- **Tests added (in clone):**
  - `plugins/pipeline-core/scripts/design-review-receipt.test.mjs`: `AGY17-2` auto-attach and negative-control cases (`prospective-architecture.json` absent, explicit `--companion`, `--sources-at`).
  - `plugins/pipeline-core/lib/critic-evidence-carry.test.mjs`: `AGY17-7` cases for `isTriageReceiptAppend`, `stagedSecurityTriageReceiptsAdmitted`, and `stage0CommitFindings` (>60-line add/modify admission plus tampered/executable/deleted/empty-dir refusals).

## Deliberately not changed

- Protected test files (`guard-git.test.mjs`, `pipeline-state.test.mjs`, `guard-push*.test.mjs`, `harness/scripts/verify.mjs`, `harness/verify-suites.json`) and `plugins/pipeline-core/lib/guard-maintenance-window.mjs`.
- `isStage0ExemptPath` / `isStage0CommitExemptPath` (Edit-time tripwire is not widened).

## Verification (in scratch clone `scratch/clones/c78-w3-design` stacked on W1+W2)

- RED before production edits: `evidence/c78-w3-design-companion-triage-red-evidence.txt` (exit 1; 98 passed, 3 failed — only the new AGY17-2 / AGY17-7 cases).
- `plugins/pipeline-core/scripts/design-review-receipt.test.mjs`: 67 passed, 0 failed, 0 skipped (exit 0).
- `plugins/pipeline-core/lib/critic-evidence-carry.test.mjs`: 34 passed, 0 failed, 0 skipped (exit 0).
- `plugins/pipeline-core/lib/security-completeness-gate.test.mjs`: 26 passed, 0 failed, 0 skipped (exit 0).
- `plugins/pipeline-core/lib/guard-maintenance-window-kernel-closure.test.mjs`: 11 passed, 0 failed (`GMWKC01`–`GMWKC10`, exit 0).
- `plugins/pipeline-core/lib/pins/parallel-host-commits-carry-their-own-red-evidence.test.mjs`: 6 passed, 0 failed (exit 0).
- `plugins/pipeline-core/lib/design-review-receipt.test.mjs`: 87 passed, 0 failed (exit 0).
- `scripts/post-sitting-checks.mjs --root scratch/clones/c78-w3-design`: 10 of 10 checks GREEN (including `architecture-boundary: exit 0: no findings`).
- Line counts in clone: `design-review-receipt.mjs` 755 lines, `stage0-commit-footprint.mjs` 210 lines, `critic-evidence-carry.mjs` 461 lines, `critic-evidence-carry.test.mjs` 782 lines (all <= 1000; `design-review-receipt.test.mjs` 1045 lines, test-exempt in `architecture-boundary-check.mjs`).
