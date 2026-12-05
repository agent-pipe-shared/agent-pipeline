# c78-w3-agy-telemetry-lock: Antigravity PLANNER_RESPONSE token aggregation in --run, transient ruleset-lock retry, shell positive-list & brain timeline admission

Criterion binding: AC-264 (C78 W3-1; Antigravity 070_17 greenfield findings AGY17-4, AGY17-5, AGY17-6, AGY17-8). Stacked on C78 Wave 1 + Wave 2 (`c78-w1-win-ps-timeout.patch`, `c78-w1-claude-opus-xhigh.patch`, `c78-w2-audit-ledger-honesty.patch`, `c78-w2-codex-route-wait-critic.patch`, `c78-w2-close-state-mini.patch` over `3a3fd0b8cade5dec53efe3e5e6eef2284c63bd31`).

## What

- **AGY17-4 (`plugins/pipeline-core/scripts/runner-transcript-recovery.mjs`)**: Updated `antigravityUsage(records)` so that after scanning `turn.completed` rows, when `turns.length === 0`, it also scans `PLANNER_RESPONSE` step records (`row?.type === "PLANNER_RESPONSE"`), mapping `input_tokens`, `cache_read_tokens` (as `cached_input_tokens`), and `output_tokens` through `observedCounters` and returning `summedUsage("antigravity-planner-response", stepTurns)`. `turn.completed` precedence stays intact; `runner-transcript-recovery.mjs` grows by only 7 lines (983 -> 990 lines, <= 1000).
- **AGY17-5 (`plugins/pipeline-core/scripts/dispatch-briefing-support-2.mjs`)**: When `observationFault === "SDC-LOCK-HELD"` and `deps.softRefusals === undefined`, retries `observeOnce()` up to 4 times with `pause(50)` between attempts while `now() - waitStartedMs < waitLimitMs()` before refusing `DBG-RULESET-LOCK-HELD`. Read-only probe mode (`softRefusals !== undefined`) keeps single-pass refusal without sleeping.
- **AGY17-6 (`plugins/pipeline-core/lib/dispatch-briefing-build.mjs`)**: Added the compact cross-platform shell rule line directly after `GRAMMAR_DENIAL_REMEDY_SHORT[2]` in `admittedShellShapesBlock()`:
  `Windows/POSIX shell rule: run one simple command per tool call (no ';', '&&', '|', or 'node -e'); run tests directly with 'node --test <file>' and edit files only with native write/edit tools.`
- **AGY17-8 (`plugins/pipeline-core/lib/guard/command-catalogue-core.mjs`)**: Added `safeAntigravityBrainTranscriptPath(value, root)` and wired it into `sanctionedUsageLedgerRunArgs(args, root)` for `--timeline <path> [--json]` and `--row [label] --antigravity-transcript <path> [--model <name>]` so exact Antigravity brain transcript paths (`<home>/.gemini/antigravity*/brain/<uuid>/.system_generated/logs/transcript.jsonl`, both POSIX slash and Windows drive-letter forward/backslash forms without `.`, `..`, control characters, or credential roots) are admitted even when `notReady` is set after compaction. `--codex-rollout` remains confined to `safeContainedLedgerPath`.
- **Tests**: Added AGY17-4 cases in `runner-transcript-recovery-hosts.test.mjs` and `usage-ledger.test.mjs` (`C75-C --run (antigravity)` verifying `data.total.tokens`, `roles.main.tokens`, `roles.critic.tokens`, and `antigravity-child-sessions-not-recorded`), AGY17-5 and AGY17-6 cases in `dispatch-briefing.test.mjs`, and AGY17-8 cases in `devplan-shell-sanctioned-recovery.test.mjs`.

## Deliberately not changed

- `plugins/pipeline-core/lib/guard/command-catalogue.mjs`, `plugins/pipeline-core/lib/guard-maintenance-window.mjs`, `plugins/pipeline-core/lib/passive-read-policy.mjs`, and `plugins/pipeline-core/scripts/usage-ledger.mjs` (existing imports/callers and kernel paths already cover the changes).
- Protected test files (`TP-1`..`TP-13`), `architecture/boundary-policy.json`, and `architecture/contract-bypasses.json`.

## Verification

- Clone `scratch/clones/c78-w3-telem` (W1+W2 base `c64bf37b60b909cfca6c3d22af304101232c8d53` + W3-1 `0e15daf37b969a0f4db252c0df02c1cfbf228d0e`):
  - `runner-transcript-recovery-hosts.test.mjs`: 15/15 passed
  - `usage-ledger.test.mjs`: 78/78 passed
  - `dispatch-briefing.test.mjs`: 293/293 passed
  - `devplan-shell-sanctioned-recovery.test.mjs`: 73/73 passed
  - `guard-maintenance-window-kernel-closure.test.mjs`: `GMWKC01`..`10` 11/11 passed
  - `c73-guard-follow-ups.test.mjs`: 20/20 passed
  - `post-sitting-checks.mjs`: 10/10 GREEN (`architecture-boundary`: no findings)
- Modified production line counts in clone: `runner-transcript-recovery.mjs` 990 lines, `dispatch-briefing-support-2.mjs` 778 lines, `dispatch-briefing-build.mjs` 858 lines, `command-catalogue-core.mjs` 810 lines (all <= 1000).
