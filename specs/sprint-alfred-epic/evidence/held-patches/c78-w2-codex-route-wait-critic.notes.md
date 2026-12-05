# c78-w2-codex-route-wait-critic — Codex wait_agent guard, route pre-check & loss recovery, testFirst warning, Critic auto-evidence & input-path parity (AC-264)

Stacked on C78 Wave 1 (`c78-w1-win-ps-timeout.patch` + `c78-w1-claude-opus-xhigh.patch`) over base `9398eb98d5fa1759140d3aa36bc8589a8ead1ba3`; also applies cleanly on `9398eb98d` (`git apply --check` exit 0).

## What it changes

- `plugins/pipeline-core/lib/parallel-wave-gate.mjs` (339 lines):
  - `evaluateCodexWaitTimeout(toolInput = {}, options = {})` refuses omitted/null `timeout_ms` with `CODEX-WAIT-TIMEOUT-TOO-SHORT` instructing `timeout_ms: 240000` when `options.requireExplicit === true` or `options.activeWorkers > 0`, while preserving `{ ok: true }` when no workers are active.
  - Exports `countActiveCodexWorkers({ projectRoot, commonDir })` counting live bound Codex Goldfish workers (excluding terminal/recorded/authority-terminal entries) and open Codex Critic packets (admitted or wave-launched, excluding consumed/released/resulted/source-returned). Also excludes `authority-terminal-*.json` in `readLiveCodexGoldfishSliceIds()`.
- `plugins/pipeline-core/hooks/codex-pretool-guard.mjs` (986 lines, <= 1000):
  - On `wait_agent`, computes `activeLiveWorkers = countActiveCodexWorkers({ projectRoot, commonDir })` and calls `evaluateCodexWaitTimeout(input?.tool_input ?? {}, { requireExplicit: activeLiveWorkers > 0, activeWorkers: activeLiveWorkers })`.
- `plugins/pipeline-core/scripts/codex-native-dispatch-prepare.mjs` (261 lines):
  - Adds `routeReadiness` (`role`, `isolation: "worktree-or-disjoint-scope"`, `allowedPathsCount`, `routeFilePresent: true`, `lossRecovery` instruction) to the `prepared` output (`GF17-2`).
- `plugins/pipeline-core/scripts/prepare-dispatch.mjs` (968 lines, <= 1000):
  - Adds compact `roleTransport: { runner, agentType, readMode }` to both `prepareGoldfishDispatch` and `prepareDesignReviewDispatch` (`GF17-6`).
  - In `prepareCriticDispatch`, when `input.auto === true` and `label === null`, separates preflight-admitted evidence (`pipeline.critic-diagnostic-evidence.v1`, or `pipeline.verify-evidence.v0` with `mode === "critic"`) from supplementary auto-discovered evidence (e.g. `security-scan*.json`, `security-triage*.json`, candidate-mode `verify-latest.json`) and passes the supplementary paths to `buildCriticBriefingFiles`.
- `plugins/pipeline-core/lib/native-goldfish-host-finalizer.mjs` (989 lines, <= 995):
  - When `observation.final.outcome === "succeeded"` and `testFirstEvidence` is `"absent"` or `"red-harness-error"`, adds `testFirstWarning: "RED test-first evidence was absent or failed in the test harness; review before Critic"` to the finalizer return (`authored-commit-recorded` and `no-op-recorded`) without altering the persisted `dispatch-record-*.json` (`GF17-10`).
- `plugins/pipeline-core/lib/critic-round.mjs` (462 lines) & `plugins/pipeline-core/lib/critic-briefing-build.mjs` (448 lines):
  - Expands `collectCandidateEvidencePaths` in `deriveAutoRoundInputs` to discover candidate-bound verify/test-suite and security evidence under `specs/<feature>/evidence/` and `evidence/` (`verify-latest.json`, `full-test-suite.json`, `security-scan*.json`, `security-triage*.json`) in sorted deterministic order, deduplicated, capped at 8 files (`GF17-5`).
  - Threads optional `supplementaryEvidence = []` through `renderCriticBriefings` -> `renderBody` / `renderEnvelope` so auto-discovered security evidence appears in the Critic briefing without breaking `critic-dispatch-preflight.mjs`'s `CDP-EVIDENCE-SCHEMA` contract.
- `plugins/pipeline-core/agents/critic.md` & `plugins/pipeline-core/agents/readiness-reviewer.md`:
  - Adds **Input-path parity** check item verifying identical validation (MIME, schema, size, signature) across every entry path for the same data type (`GF17-5`).
- Tests updated/added:
  - `plugins/pipeline-core/lib/critic-split.test.mjs`, `plugins/pipeline-core/hooks/codex-pretool-guard.test.mjs` (`totalChecks` 56 -> 57), `plugins/pipeline-core/hooks/guard-dispatch-native-worker.test.mjs` (`GDW05b` `routeReadiness`; `allowedPathsCount` adjusted 1 -> 2 after RED to match `generatedCodexFixture`'s 2 `allowedPaths`), `plugins/pipeline-core/lib/native-goldfish-host-finalizer.test.mjs` (`NGHF89`), `plugins/pipeline-core/lib/critic-round.test.mjs` (`GF17-5`), `plugins/pipeline-core/scripts/prepare-dispatch.test.mjs` (`GF17-6`, `GF17-5`).

## Verification (in scratch clone `scratch/clones/c78-w2-codex`)

- RED before production edits: `evidence/c78-w2-codex-route-wait-red-evidence.txt` (exit 1; 159 pass, 8 fail across the new assertions).
- `plugins/pipeline-core/hooks/codex-pretool-guard.test.mjs`: 57/57 passed, exit 0.
- `plugins/pipeline-core/lib/critic-split.test.mjs`: 28/28 passed, exit 0.
- `plugins/pipeline-core/scripts/prepare-dispatch.test.mjs`: 98/98 passed, exit 0.
- `plugins/pipeline-core/lib/critic-round.test.mjs`: 25/25 passed, exit 0.
- `plugins/pipeline-core/lib/native-goldfish-host-finalizer.test.mjs`: 109/109 passed, exit 0.
- `plugins/pipeline-core/hooks/guard-dispatch-native-worker.test.mjs`: 15/15 passed, exit 0.
- `plugins/pipeline-core/lib/critic-briefing-build.test.mjs`: 33/33 passed, exit 0.
- `plugins/pipeline-core/lib/design-authoring.test.mjs`: 6/6 passed, exit 0.
- `plugins/pipeline-core/scripts/pipeline-state.test.mjs`: passed, exit 0.
- `plugins/pipeline-core/lib/guard-maintenance-window-kernel-closure.test.mjs`: 11/11 passed (`GMWKC01`–`GMWKC10`), exit 0.
- `plugins/pipeline-core/lib/c73-wiring-follow-ups.test.mjs`: 13/13 passed, exit 0.
- `cli-help.test.mjs` + `opus-critic-only-batched-for-architecture-and-security.test.mjs` + `acceptance-criteria-are-examined-as-whole-user-journeys.test.mjs`: 40/40 passed, exit 0.
- `scripts/post-sitting-checks.mjs`: 10 of 10 checks GREEN, exit 0.

## Deliberately not changed

- `plugins/pipeline-core/scripts/critic-dispatch-preflight.mjs` (keeps `CDP-EVIDENCE-SCHEMA` pinning explicit `--evidence` to verify/diagnostic schemas).
- `plugins/pipeline-core/reader-inputs/`, `harness/config/verify-case-completion-augmentations.v1.json`, and all protected test paths (`TP-1`..`TP-13`).
