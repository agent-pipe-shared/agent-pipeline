# c78-w2-close-state-mini — Close acceptance vs functional acceptance, docs/state.md sync, mini product-vs-governance split & Git author preflight (AC-264)

Stacked on C78 Wave 1 (`c78-w1-win-ps-timeout.patch`, `c78-w1-claude-opus-xhigh.patch` over base `9398eb98d5fa1759140d3aa36bc8589a8ead1ba3`); `git apply --check` on repo HEAD exits 0 (disjoint from Wave 1 files).

## What it changes

- **GF17-3 — Technical close vs functional acceptance & `docs/state.md` sync:**
  - `plugins/pipeline-core/lib/close-acceptance-record.mjs`:
    - Exports `acceptanceClosureClassification({ openChecks, acceptedOpenChecks, resolvedBacklogItems })` returning `{ technicalClose: "complete", functionalAcceptance: "complete" | "pending-manual-checks", openManualChecks, resolvedManualChecks }`.
    - Updates `renderAcceptanceSection` (adding `- Closure status: technical-close=complete; functional-acceptance=...` only when `acceptedOpenChecks` or `resolvedBacklogItems` is provided, preserving byte-identical output for all callers without them).
    - Exports `renderHandoverAcceptanceSummary` to render the closure status line and open/resolved manual checks for handover summaries.
  - `plugins/pipeline-core/lib/close-acceptance-record-read.mjs`:
    - Recognizes and re-emits the optional `- Closure status: technical-close=complete; functional-acceptance=...` line in `parseAcceptanceRecord` and `isCloseWrittenAcceptanceSection` (`CLOSURE_STATUS_LINE`).
  - `plugins/pipeline-core/scripts/reconcile-backlog-delivery.mjs`:
    - Exports `syncHandoverResolvedOpenChecks(root, resolvedItems, deps)` to update `docs/state.md` when linked backlog items transition to `done` / `closed` / `resolved`: marks matching open check lines resolved in place, flips `functional-acceptance=pending-manual-checks` to `complete` once no unresolved structured open check remains, or maintains an idempotent `<!-- pipeline:resolved-open-checks:begin -->` block while preserving CRLF/LF line endings.
- **GF17-8 — Separate product, generated, and governance counts for `mini` rigor threshold:**
  - `plugins/pipeline-core/lib/rigor-floor-core.mjs`:
    - Exports `classifyRigorPath(path)` (`"generated"` for `dist/`, `build/`, `evidence/`, `audit-bundles/`, `coverage/`, `package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`; `"governance"` for `docs/state.md`, `project/`, `specs/`, `.claude/`, `backlog/`, `architecture/`; `"product"` otherwise) and `countRigorPathClasses(paths)` (`{ product, generated, governance, total }`).
    - Evaluates `maxChangedFiles` (`PLANNED_SURFACE_EXCEEDS_THRESHOLD` and `DIFF_SIZE_EXCEEDED_THRESHOLD`) against `product` file count when path arrays are supplied, preserving all protected-surface, contract-delta, reversibility, `diffStats.lines`, and numeric-only `diffStats.files` behavior, and attaches `pathBreakdown` to the derivation result.
  - `plugins/pipeline-core/scripts/rigor-floor.mjs` & `schemas/pipeline.rigor-derivation.v1.json`:
    - Re-exports `classifyRigorPath` and `countRigorPathClasses`; adds optional `pathBreakdown` (`additionalProperties: false`) to `schemas/pipeline.rigor-derivation.v1.json`.
- **GF17-9 — Git author identity preflight:**
  - `plugins/pipeline-core/lib/project-onboarding-v3-author-identity.mjs`:
    - Exports `authorIdentityPreflight(root, fs)` checking effective `git config` (`--local`, `--global`, fallback `--get`) in one pass while rejecting empty, placeholder, and invalid email values; updates `unresolvedAuthorIdentityKeys` to accept valid configured local or global author identity without prompting unnecessarily.
  - `plugins/pipeline-core/lib/onboarding-init-first-form.mjs` & `plugins/pipeline-core/scripts/onboarding-init.mjs`:
    - Re-exports `authorIdentityPreflight` via existing `publicContracts` module `onboarding-init-first-form.mjs` (zero new architecture bypasses); `driveOnboardingInit` reports `authorIdentity: { status: "configured", source: "local" | "global" }` when configured.
- **Tests added (in clone):**
  - `plugins/pipeline-core/lib/close-acceptance-record.test.mjs`
  - `plugins/pipeline-core/scripts/reconcile-backlog-delivery.test.mjs`
  - `plugins/pipeline-core/scripts/rigor-floor.test.mjs`
  - `plugins/pipeline-core/scripts/onboarding-init-intake-author.test.mjs`

## Verification (in scratch clone stacked on Wave 1)

- RED before production edits: `evidence/c78-w2-close-state-mini-red-evidence.txt` (exit 1; 32 pass, 5 fail — only the new C78 W2-3 cases / missing exports).
- `close-acceptance-record.test.mjs`, `reconcile-backlog-delivery.test.mjs`, `rigor-floor.test.mjs`, `onboarding-init-intake-author.test.mjs`: 53 passed, 0 failed, 0 skipped (exit 0).
- `critical-action-authorization.closed-feature.test.mjs`, `accepted-candidate-follow-up.test.mjs`, `held-git-author.test.mjs`: 59 passed, 0 failed, 0 skipped (exit 0).
- `po-human-approval.test.mjs --name acceptance`: 11 passed, 0 failed, 0 skipped (exit 0).
- `onboarding-init.test.mjs`: 89 passed, 0 failed, 0 skipped (exit 0).
- `finish-feature.test.mjs`: 236 passed, 0 failed, 0 skipped (exit 0).
- `architecture-close-disposition.test.mjs`, `verify-evidence-producer.test.mjs`: 81 passed, 0 failed, 0 skipped (exit 0).
- `guard-maintenance-window-kernel-closure.test.mjs`: 11 passed, 0 failed (`GMWKC01`–`GMWKC10`, exit 0).
- `scripts/post-sitting-checks.mjs`: 10 of 10 checks GREEN (including `architecture-boundary: exit 0: no findings`), exit 0.

## Not changed / coordinator follow-ups

- `harness/config/verify-case-completion-augmentations.v1.json` and `specs/sprint-alfred-epic/design/contract-freeze.json` are not modified in this held patch; after landing, the coordinator refreshes derived/case-completion files if required.
