# c78-w2-audit-ledger-honesty: Runner-correct pluginVersion, honest audit/ledger completeness, feature index & read-only usage-ledger admission

Criterion binding: AC-264 (C78 W2-1; Codex 070_17 greenfield findings GF17-1, GF17-4b, GF17-7). Stacked on C78 Wave 1 (`c78-w1-win-ps-timeout.patch` + `c78-w1-claude-opus-xhigh.patch` over `9398eb98d5fa1759140d3aa36bc8589a8ead1ba3`).

## What

- **GF17-1a (`plugins/pipeline-core/lib/audit-bundle.mjs`)**: Updated `ramPluginVersion(runner = null)` to read `../.codex-plugin/plugin.json` for `codex`, `../plugin.json` for `antigravity`, and `../.claude-plugin/plugin.json` otherwise (falling back cleanly to `../.claude-plugin/plugin.json`). Passed `runFacts?.runner ?? null` at `runAuditManifestForBuild` while keeping `pluginVersion` `null` inside `ramAssemble` when explicitly omitted.
- **GF17-1b (`plugins/pipeline-core/lib/audit-bundle.mjs`, `plugins/pipeline-core/lib/usage-ledger-core.mjs`)**:
  - In `ramAssemble`, merged `"child-tokens-unobserved"` (any role `!== "elephant"` with `unobserved !== null`), `"phase-timings-unobserved"` (any phase with `netAgentMs === null`), and `"readiness-model-unobserved"` (`readiness` role with `model === null`) into `ledger.incompleteReasons` (sorted, deduplicated) and downgraded `ledger.completeness` to `"partial"` whenever any reason is present.
  - In `buildRunSummary`, added `"child-tokens-unobserved"` and downgraded `completeness` to `"partial"` when child units lack token counters or when child roles/observed dispatches are declared with 0 child token sessions.
- **GF17-7 (`plugins/pipeline-core/lib/audit-bundle.mjs`)**: Exported `buildFeatureAuditIndex(manifest)` returning a compact, deterministic `pipeline.feature-audit-index.v1` JSON object (`featureId`, `candidate`, `runner`, `pluginVersion`, `manifestSha256`, `completeness`, `incompleteReasons`, `receiptsByKind`, `rolesSummary`, `publication`).
- **GF17-4b (`plugins/pipeline-core/lib/guard/command-catalogue-core.mjs`)**: Extended `sanctionedUsageLedgerRunArgs(args, root)` to admit read-only `--timeline <contained-file> [--json]` and `--row [label] --codex-rollout|--antigravity-transcript <contained-file> [--model <name>]` with strict containment, traversal (`..`), control-character, and safe-label checks while keeping modes mutually exclusive.
- **Tests**: Added GF17-1a, GF17-1b, GF17-7, and GF17-4b cases in `run-audit-manifest.test.mjs`, `usage-ledger.test.mjs`, and `devplan-shell-sanctioned-recovery.test.mjs`, and updated `RAM3` in `run-audit-manifest.test.mjs` for the merged `incompleteReasons` (GF17-1).

## Deliberately not changed

- `plugins/pipeline-core/lib/run-audit-manifest.mjs`, `plugins/pipeline-core/lib/feature-close-audit-executor.mjs`, `plugins/pipeline-core/scripts/usage-ledger.mjs`, and `plugins/pipeline-core/lib/guard/command-catalogue.mjs` (callers already route through the updated exports without changing imports or kernel closure).
- Protected test files (`TP-1`..`TP-13`), `architecture/boundary-policy.json`, and `plugins/pipeline-core/lib/guard-maintenance-window.mjs`.

## Verification

- Clone `scratch/clones/c78-w2-audit` (W1 base + W2-1): `run-audit-manifest.test.mjs` (28/28), `audit-bundle.test.mjs` (74/74), `usage-ledger.test.mjs` (78/78), `devplan-shell-sanctioned-recovery.test.mjs` (72/72), `c73-guard-follow-ups.test.mjs` (20/20), `guard-maintenance-window-kernel-closure.test.mjs` (`GMWKC01`..`10` 11/11), and `post-sitting-checks.mjs` (10/10 GREEN, `architecture-boundary` 0 findings) all passed.
- Line counts in clone: `audit-bundle.mjs` 959 lines (<= 1000), `usage-ledger-core.mjs` 942 lines (<= 1000), `command-catalogue-core.mjs` 786 lines (<= 1000).
- `c78-w2-audit-ledger-honesty.patch` applies cleanly to `9398eb98d` (`git apply --check` exit 0) and passes `c78-w2-audit-ledger-honesty.check.test.mjs`.
