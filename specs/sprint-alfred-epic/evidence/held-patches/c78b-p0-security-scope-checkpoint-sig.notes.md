# c78b-p0 — fail-closed governance-scope on V3 registry skew / standing-approved and signature-mode enforcement in `push-init --checkpoint`

Applies directly on HEAD `c6e5afdcbc54720b89eac1f52805a527ee225511` (`git apply --check` exit 0).
The criterion binding is AC-264; the PRD and Spec are unchanged.

## What it fixes

1. **`plugins/pipeline-core/lib/governance-scope.mjs` (571 lines, `NEVER_LIFTABLE_KERNEL_PATHS`)**:
   - Extracted `firstValidManifest(ctx, budget)` checking `project/pipeline.yaml` first, else `.claude/pipeline.yaml` (schema-validated via `validateAgainstSchema(m, loadSchema())`).
   - Updated `legacyPair(ctx, budget)` to check manifest (`project/pipeline.yaml` else `.claude/pipeline.yaml`) and calibration (`project/pipeline.json` else `.claude/pipeline.json`) independently so both same-tier and split-tier (`project/pipeline.json` + `.claude/pipeline.yaml`) configurations qualify, and accept `['gated', 'full', 'standing-approved'].includes(c.autonomy)`.
   - Updated `legacyObservation(ctx, budget)` so when `pipeline.user.yaml` exists and fails `validatePipelineUserV3(intent).ok` (e.g. `core_registry_sha256` skew / `frozen_mapping`), it checks `legacyPair` first (`state: 'unverifiable-active'`) and, if `legacyPair` is null, checks `firstValidManifest` — returning `{ state: 'unverifiable-active', kind: 'legacy-v3-intent', refs: [pipeline.user.yaml, manifestPath] }` (`requiresEnforcement: true`) instead of disarming to `{ state: 'inactive', kind: 'untrusted-config', refs: [] }`. A foreign repo with only a fabricated or skewed `pipeline.user.yaml` and no valid `pipeline.yaml`/`pipeline.json` remains `inactive` (`requiresEnforcement: false`).

2. **`plugins/pipeline-core/scripts/push-init.mjs` (962 lines, `NEVER_LIFTABLE_KERNEL_PATHS`)**:
   - Imported `checkpointApprovalMode`, `checkCheckpointPushApproval`, `classifyCheckpointPorcelain` from `../lib/checkpoint-push-approval.mjs`, `criticalProofWaiverFor` from `../lib/critical-human-proof-policy.mjs`, and `readState` from `./pipeline-state.mjs`.
   - Updated `driveCheckpointPushInit(...)` (and forwarded `prepareDeps`, `pushPrepareReport` from `drivePushInitCore`):
     - Resolves `checkpointWaiver` via `waiverFor(root, "push")` (errors caught -> `null`, failing closed to `"signature"`) and computes `approvalMode = checkpointApprovalMode({ pushGate, waiver: checkpointWaiver })`.
     - Uses raw untrimmed `git status --porcelain` with `classifyCheckpointPorcelain` in `working-tree-clean`, tolerating the single dirty ` M <state>` record only in `signature` mode.
     - In `chat` / `standing` mode, preserves `outcome: "checkpoint-ready"` with `gitPushLine`.
     - In `signature` mode after base checks pass: checks `checkCheckpointPushApproval({ projectDir: root, anchorDir: root, state, candidate: { commit, tree }, remote, destination, now })`. When `approval.ok === true`, returns `outcome: "checkpoint-ready"`, `lane: "feature-checkpoint"`, `humanApproval: "signature"`, `approvalBound: true`, and `gitPushLine`. Otherwise delegates to `pushPrepareReport(["--by", by, "--remote", remote, "--destination", destination, "--checkpoint"], { dir: root, ...prepareDeps }, { profile: "feature-checkpoint", sourceRef, foldPendingApprovalWrite: false })` and returns `outcome: "error"`, `outcome: "precondition-unmet"`, or `outcome: "signature-required"` (shared `buildSignatureRequiredFields(prepare)`, never emitting top-level `gitPushLine`).

3. **Architecture & case-completion metadata**:
   - Added `plugins/pipeline-core/lib/checkpoint-push-approval.mjs` and `plugins/pipeline-core/lib/critical-human-proof-policy.mjs` to `publicContracts` in `architecture/map/pipeline-core-lib.md` and regenerated `architecture/map/overview.html` (`generate-architecture-overview.mjs --write`) so `architecture-contract-bypass-ratchet` stays untouched and `post-sitting-checks` + `module-inventory.test.mjs` stay green.
   - Extended `governance-scope-tests` in `harness/config/verify-case-completion-augmentations.v1.json` from `RC14C030` to `RC14C033` via `check-verify-case-completion.mjs --sync-augmentations --since c6e5afdcb`.

## Tests & Checks (in `scratch/clones/c78b-p0`)

- RED before production edits: `governance-scope.test.mjs` + `push-init.test.mjs` failed on `RC14C031`, `RC14C032`, `C78b-P0-2a`, `C78b-P0-2b` (`105 pass, 4 fail, exit 1`).
- GREEN after edits:
  - `governance-scope.test.mjs` + `push-init.test.mjs`: 109 pass, 0 fail.
  - `pipeline-hooks-act-in-repositories-that-never-opted-in.test.mjs` + `feature-branch-push-admitted-without-signature-approval.test.mjs` + `guard-push-checkpoint-approval.test.mjs`: 31 pass, 0 fail.
  - `push-prepare.test.mjs` + `check-verify-case-completion.test.mjs`: 150 pass, 0 fail.
  - `guard-maintenance-window-kernel-closure.test.mjs` (`GMWKC01`): 11 pass, 0 fail.
  - `module-inventory.test.mjs` + `architecture-boundary-check.test.mjs`: 134 pass, 0 fail.
  - `post-sitting-checks.mjs`: 10 of 10 GREEN.

## Not changed

- Protected test files (`pipeline-state.test.mjs`, `guard-push*.test.mjs`, `guard-git.test.mjs`), `architecture-contract-bypass-ratchet`, `reader-inputs/`, `doc-reader-documentation-snapshot.mjs`, and `harness/verify-suites.json` untouched.
- Full integrated `node harness/scripts/verify.mjs` was not run (coordinator owner).
