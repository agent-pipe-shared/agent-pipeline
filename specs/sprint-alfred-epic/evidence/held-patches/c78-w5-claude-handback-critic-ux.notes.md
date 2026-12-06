# c78-w5-claude-handback-critic-ux — SubagentHandback 32 MiB cap + detail tag, Critic preflight `recommendedAgentType`, and `usage-ledger` Wait classes `idle (>10m)` display

Apply order: developed and verified stacked on candidate `cbb043d5dae8` + `c78-chain/01-c6ce418b2.patch` through `08-cb6dd3181.patch` + `c78-w4-split-delta-economy.patch` + `c78-w4-land-wave-red-3a.patch` + `c78-w4b-critic-routing-neon-carbon.patch` + `c78-w4b-agy-integrate-preserve-polish.patch` (because `usage-ledger.test.mjs` stacks on W1–W4, it is checked by patch structure rather than applying directly to unstacked `cbb043d5dae8`). Touches only:
- `plugins/pipeline-core/lib/native-goldfish-host-finalizer.mjs` (990 lines <= 1000)
- `plugins/pipeline-core/lib/pins/claude-background-goldfish-is-host-committed-at-subagent-stop.test.mjs`
- `plugins/pipeline-core/scripts/critic-dispatch-preflight.mjs` (999 lines <= 1000)
- `plugins/pipeline-core/scripts/critic-dispatch-preflight.test.mjs`
- `plugins/pipeline-core/lib/usage-ledger-core.mjs` (943 lines <= 1000)
- `plugins/pipeline-core/scripts/usage-ledger.test.mjs`

Criterion binding: AC-264 (`specs/sprint-alfred-epic/spec.md`).

## Cause

Three reliability and UX defects observed in Claude 070_17 greenfield (`PROJECT`):

1. **CLD17-2a**: `SUBAGENT_HANDBACK_MAX_BYTES` in `native-goldfish-host-finalizer.mjs` was `8 * 1024 * 1024` (8 MiB), causing large browser/UI Goldfish subagent transcripts to fail with an untagged `NGHR-CLAUDE-STOP-HANDBACK-UNSAFE`.
2. **CLD17-1**: `preflightCriticDispatchWithAdmitRequest` in `critic-dispatch-preflight.mjs` only hinted the model tier inside `admitRequest.route.modelTier`, so orchestrators dispatched `critic-high-risk` without a touched signed critical zone (refused as `DISPATCH-CRITIC-HIGH-RISK-NO-ZONE`).
3. **CLD17-7**: `buildTimeline` / `renderTimeline` in `usage-ledger-core.mjs` omitted `counting?.idleMs` (>10m gaps excluded from `netMs` and `humanWaitMs`) from `waitClasses` and the `Wait classes:` line, obscuring why `grossMs` exceeded `netMs + humanWaitMs`.

## Delivered

- `plugins/pipeline-core/lib/native-goldfish-host-finalizer.mjs`:
  - Raised `SUBAGENT_HANDBACK_MAX_BYTES` from `8 * 1024 * 1024` to `32 * 1024 * 1024`.
  - Changed `unsafe` in `readSubagentHandbackMessage` to `(detail) => ({ ok: false, code: SUBAGENT_HANDBACK_UNSAFE, detail })` with typed tags `'invalid-path'`, `'symlink'`, `'realpath-mismatch'`, `'too-large'`, `'io-error'`, and `'json-parse-error'`, keeping all fail-closed security refusals intact.
  - Wrapped string `handback.detail` as `{ reason: handback.detail }` in `observeClaudeSubagentStop` so `sanitizeStopFailureDetail` retains the cause in `stop-failure-*.json` diagnostics.
- `plugins/pipeline-core/lib/pins/claude-background-goldfish-is-host-committed-at-subagent-stop.test.mjs`: updated oversized fixture to `33 * 1024 * 1024` and added `(xii-b) CLD17-2a` verifying ~9 MiB handback succeeds end-to-end and >32 MiB / unsafe inputs fail with typed `detail` tags.
- `plugins/pipeline-core/scripts/critic-dispatch-preflight.mjs`: added `recommendedAgentType` (`'critic-high-risk'` vs `'critic'`) and `agentTypeGuidance` to `packet-ready` output in `preflightCriticDispatchWithAdmitRequest`.
- `plugins/pipeline-core/scripts/critic-dispatch-preflight.test.mjs`: restated QG-04 additive printed-field destructuring in `CDPF039`/`CDPF112`/`CDPF121` and added `CLD17-1` test covering normal vs touched critical-zone guidance.
- `plugins/pipeline-core/lib/usage-ledger-core.mjs`: added `idleMs: counting?.idleMs ?? null` to `waitClasses` and rendered `| idle (>10m) <secs>` on `Wait classes:` when defined.
- `plugins/pipeline-core/scripts/usage-ledger.test.mjs`: updated `Object.keys(data.waitClasses)` schema assertion (`idleMs` added) and added `CLD17-7` test verifying `waitClasses.idleMs` and `| idle (>10m)` rendering.

## Not changed

- `plugins/pipeline-core/lib/usage-counting-rule.mjs`, `plugins/pipeline-core/hooks/native-goldfish-host.mjs`, `semgrep/pipeline.yml`, protected test files, and `reader-inputs/` mirrors.

## Checks (in stacked clone `scratch/clones/c78-w5-ux` and worktree root)

- RED (before production edits): `evidence/c78-w5-claude-handback-critic-ux-red-evidence.txt` — `3` failed (`(xii-b) CLD17-2a`, `CDPF153 CLD17-1`, `CLD17-7`), exit code `1`.
- `claude-background-goldfish-is-host-committed-at-subagent-stop.test.mjs`: `20/20` pass (`0` fail, `0` skipped), exit code `0`.
- `critic-dispatch-preflight.test.mjs`: `153/153` pass (`0` fail, `0` skipped), exit code `0`.
- `usage-ledger.test.mjs`: `79/79` pass (`0` fail, `0` skipped), exit code `0`.
- `native-goldfish-host-finalizer.test.mjs`: `109/109` pass (`0` fail, `0` skipped), exit code `0`.
- `guard-maintenance-window-kernel-closure.test.mjs`: `11 passed, 0 failed` (`GMWKC01`–`GMWKC10`), exit code `0`.
- `post-sitting-checks.mjs`: `10 of 10 checks GREEN`, exit code `0`.
- `specs/sprint-alfred-epic/evidence/held-patches/c78-w5-claude-handback-critic-ux.check.test.mjs`: verified on final worktree state.
