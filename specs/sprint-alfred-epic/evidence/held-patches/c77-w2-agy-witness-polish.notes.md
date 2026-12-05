# c77-w2-agy — Antigravity child-write witness, prefilled push threat model, onboarding/ledger/browser polish, GF16-28 & Wave-1 pin alignment

Slice `c77-w2-agy`, developed in `scratch/clones/c77-w2-agy` on top of the 5 Wave-1 held patches (`a5b94f4025a07517391cd1d43ae1390ea3313644` over candidate commit `7a9b46bc72f5eecfefb8b620022dcec631f1da8a`, clone HEAD `1d1562992b4febcb7debca23ab46317cc6f9138f`). Held patch `c77-w2-agy-witness-polish.patch` touches 20 files (`<= 1000` lines; `git apply --check` exit 0 in a temp clone after applying the 5 Wave-1 patches).

## What it changes

- **GF16-18 (Antigravity child-write-witness journal & Critic assurance upgrade):**
  - `plugins/pipeline-core/hooks/antigravity-pretool-guard-core.mjs`, `plugins/pipeline-core/hooks/antigravity-pretool-guard.mjs`: exported `recordAntigravityChildWriteWitness` and `recordHookChildWriteWitness`, appending PII-safe JSONL records under `<gitCommonDir>/agent-pipeline/agy-child-writes/<childId>.jsonl` (fail-open) on admitted governed/attributed child `Edit`/`Write` calls.
  - `plugins/pipeline-core/lib/session-critic-finalizer-read.mjs`: exported `readAntigravityChildWriteWitness` and `evaluateAntigravityCriticAssurance`, upgrading Critic/audit assurance from `orchestrator-attested` to `host-witnessed` when corroborated by the witness journal.
  - `plugins/pipeline-core/hooks/antigravity-pretool-guard.test.mjs`: added test case #108 (`GF16-18`).
- **GF16-19 (Fact-prefilled push threat model answers):**
  - `plugins/pipeline-core/lib/push-threat-model-materialize.mjs`: exported `PUSH_THREAT_MODEL_PREFILL_TAG` and `prefillPushThreatModelAnswers`, populating the 3 fact-derived answers from repository facts (`branch`, `remotes`, `package.json` visibility, `.github/workflows/*.y*ml`), rendered by `renderPushThreatModel` and accepted cleanly by `completePushThreatModelAnswers` (while refusing edited instructions); hardened `gitLines` `spawnSync` with closed stdin (`stdio: ["ignore", "pipe", "pipe"]`).
  - `plugins/pipeline-core/lib/threat-model.test.mjs`: added `GF16-19` verification block (`40 threat-model checks`).
- **GF16-24 (Usage-ledger correlation & token/child accounting):**
  - `plugins/pipeline-core/lib/usage-ledger-core.mjs`: enriched `buildTimeline` responses with PII-safe `runId`, `turnIndex`, `dispatchId`, `candidateCommit`, and `uncachedInputTokens`; enriched `buildRunSummary` with `tokenBreakdown` (`uncachedInputTokens`, `cacheReadTokens`, `cacheWriteTokens`, `outputTokens`) and `parallelChildUsage`.
  - `plugins/pipeline-core/scripts/usage-ledger.test.mjs`: added `GF16-24` regression test.
- **GF16-25 & GF16-33 (Onboarding polish & configurable risk thresholds) + Hidden Item #5:**
  - `plugins/pipeline-core/lib/onboarding-driver-output.mjs`, `plugins/pipeline-core/lib/onboarding-init-cli-support-1.mjs`, `plugins/pipeline-core/scripts/onboarding-init.mjs`: added `formatPoOnboardingSummary`, `--delivery-target` / `--risk-thresholds` flags, `normalizeRiskReviewThresholds`, and `stdio: ["ignore", "pipe", "pipe"]` on `spawnSync`.
  - `plugins/pipeline-core/lib/onboarding-writability-probe.mjs`: wrapped `defaultWriteProbe` `unlinkSync` in `try ... finally` so capability probes clean up temporary files out of the working tree.
  - `plugins/pipeline-core/scripts/onboarding-init.test.mjs`: added `GF16-25 & GF16-33` unit test.
- **GF16-39 (Browser evidence preflight report & undeclared Playwright scan):**
  - `plugins/pipeline-core/scripts/browser-evidence-preflight.mjs`: exported `detectUndeclaredPlaywrightImports` and `renderUnavailableBrowserReport`, added `--emit-unavailable <report-path>` handling, surfaced `undeclaredPlaywrightImports`/`undeclaredPlaywrightWarning` on preflight responses, and set `stdio: ["ignore", "pipe", "pipe"]` on `probePlaywrightBrowser`.
  - `plugins/pipeline-core/scripts/browser-evidence-preflight.test.mjs`: added 2 `GF16-39` tests and updated `completionCases.length !== 13`.
- **GF16-28, C76 AN & Wave-1 pin alignment:**
  - `plugins/pipeline-core/lib/guard/po-only-discard-boundary.test.mjs`: aligned `PODB008` with `AGY-1525-2` (`status === 0`, JSON `decision: "deny"`), added `PODB011` (`GF16-28` throwaway repo `.claude/settings.json`, `.git/hooks/*`, `git commit --no-verify` across Claude/Antigravity/Codex), and `PODB012` (`C76-AN` `legacy_state_empty_leftover` warning).
  - `plugins/pipeline-core/scripts/push-prepare.test.mjs`, `plugins/pipeline-core/scripts/push-init.test.mjs`, `plugins/pipeline-core/lib/pins/c75-af-wait-order-adr-decisions-and-status-line-eta.test.mjs`, `plugins/pipeline-core/lib/pins/three-runner-happy-path-with-two-po-approvals.test.mjs`: aligned legacy proof-wait assertions with `ADR-0128 Decision 2` (`c77-w1-drop-proof-wait.patch`).

## Tests & Verification (all run on final clone commit `1d1562992b4febcb7debca23ab46317cc6f9138f`)

- RED baseline before production edits: `evidence/c77-w2-agy-red-evidence.txt` (`91 tests: 87 pass, 4 fail`).
- `plugins/pipeline-core/lib/threat-model.test.mjs`: 1/1 pass (`0` fail, `0` skipped, exit `0`).
- `plugins/pipeline-core/scripts/browser-evidence-preflight.test.mjs`: 13/13 pass (`0` fail, `0` skipped, exit `0`).
- `plugins/pipeline-core/scripts/push-prepare.test.mjs` + `plugins/pipeline-core/scripts/push-init.test.mjs`: 188/188 pass (`0` fail, `0` skipped, exit `0`).
- `plugins/pipeline-core/lib/guard/po-only-discard-boundary.test.mjs` + `plugins/pipeline-core/lib/pins/c75-af-wait-order-adr-decisions-and-status-line-eta.test.mjs` + `plugins/pipeline-core/lib/pins/three-runner-happy-path-with-two-po-approvals.test.mjs`: 58 pass, 0 fail, 1 skipped (59 total, exit `0`; 1 pre-existing skipped test).
- `plugins/pipeline-core/scripts/usage-ledger.test.mjs`: 77/77 pass (`0` fail, `0` skipped, exit `0`).
- `plugins/pipeline-core/scripts/onboarding-init.test.mjs --name GF16-25`: 1/1 pass (`0` fail, `0` skipped, exit `0`; full matrix suite not run).
- `plugins/pipeline-core/hooks/antigravity-pretool-guard.test.mjs`: `All 108 antigravity-pretool-guard tests passed.`, exit `0`.

## Deliberately not changed

- No edits to `pipeline-state-inspect-*.test.mjs`, `pipeline-state.test.mjs` (TP-5), `guard-push*.test.mjs`, `guard-git.test.mjs`, `docs/adr/`, or sibling-owned files (`project-onboarding-v3*.mjs`, `finish-feature.mjs`, `session-end-audit*.mjs`).
