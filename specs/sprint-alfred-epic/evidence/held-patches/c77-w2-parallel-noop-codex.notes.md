# Held Patch Notes: `c77-w2-parallel-noop-codex`

- **Dispatch**: `c77-w2-par` (Wave 2, AC-264)
- **Candidate base**: `7a9b46bc72f5eecfefb8b620022dcec631f1da8a` (tree `509f7285642987b801ff010bc9b565ac3f3117e8`)
- **Stacked on Wave 1**: `specs/sprint-alfred-epic/evidence/held-patches/c77-w1-guard-grammar-refusals.patch` (clone base commit `06260c2e318ef8d44894d24b837b4bf50fbabad3`)
- **Clone commit**: `8e2c66db2ac8cc91ca9b655974eabe35163d0fea`
- **Patch**: `specs/sprint-alfred-epic/evidence/held-patches/c77-w2-parallel-noop-codex.patch` (800 lines, `git apply --check` clean)
- **Test-first RED evidence**: `evidence/c77-w2-par-red-evidence.txt` (`NGHR21` failed RED before production edits; `NGHF`, Windows D1, and `rg -r`/`--replace` also observed failing RED before edits)
- **Sources**: ADR-0128 Decision 1 (`docs/adr/0128-candidate-77-elevated-windows-owner-ceremony-and-efficiency-decisions.md`); `specs/sprint-alfred-epic/plans/c77/intake.md` (GF16-4, GF16-5, GF16-23, GF16-32, GF16-37, Hidden Item #2)

## Changes Implemented

1. **GF16-4 (Typed no-op Goldfish return)**:
   - `plugins/pipeline-core/lib/native-goldfish-host-return.mjs`: Added optional `noOp` to `OPTIONAL_FINAL_FIELDS`. `outcome: "succeeded"` with `changedPaths: []` is admitted ONLY when `noOp === true` (and `noOp: false`, non-boolean `noOp`, `noOp` on non-`succeeded` outcomes, and `noOp` with non-empty `changedPaths` are refused). Bare `{ outcome: "succeeded", changedPaths: [] }` without `noOp: true` stays refused with `changed-paths-empty` (preserving pin `(xiv)`).
   - `plugins/pipeline-core/lib/agy-host-commit-admission.mjs`: Admits clean-tree `final.noOp === true && final.changedPaths.length === 0` (`AGY-HOST-COMMIT-NO-OP`), while keeping `AGY-HOST-COMMIT-CONSENT-PATH` when `noOp !== true` and `AGY-HOST-COMMIT-PATH-MISMATCH` when files were actually modified or left untracked.
   - `plugins/pipeline-core/lib/native-goldfish-host-finalizer.mjs`, `dispatch-record-write-core.mjs`, `native-goldfish-host-state.mjs`, `native-goldfish-host-state-part-1.mjs`, `native-goldfish-stop-outcome.mjs`, `scripts/wait-host-commit.mjs`: On verified `noOp`, skips `commitAdmittedNativeGoldfishReturn`, records a v4 `read-only-completed` dispatch record (`outcomeClassification.kind: "read-only"`, `commits: []`, `changedFiles: []`), writes `authority-terminal-<sha>.json` (`noOp: true`), releases the authority member cleanly, and handles `"no-op-recorded"` in replay detection and `wait-host-commit.mjs`.

2. **GF16-5 & ADR-0128 D1 (Parallel/stale authority cleanup & Windows private-state owner)**:
   - `plugins/pipeline-core/lib/native-goldfish-host-state-part-1.mjs`: Skips `recheckConfiguredNativeRoute(state)` in `nativeAuthorityScan` for `pending-codex-*` entries that already have `authority-terminal-<sha>.json` or whose unclaimed bind window already expired (preserving strict `NGHF04` route rechecks via `inspectSourceOwnedNativeConfiguredRoute`).
   - `plugins/pipeline-core/lib/settled-pending-plan.mjs`: `planSettledPending` now includes matching `agent-*.json` association files alongside `authority-*` siblings when retiring `pending-codex-*`, preventing orphaned `agent-*` entries from causing `native-authority-agent-unresolved`.
   - `plugins/pipeline-core/lib/windows-private-state.mjs`: Implements ADR-0128 Decision 1 in `evaluateWindowsPrivateState`, `evaluateWindowsPrivateFileUnderRoot`, `parseObservation`, `batchRowShapeOk`, `OBSERVE_SCRIPT`, and `OBSERVE_BATCH_SCRIPT`: `BUILTIN\Administrators` (`S-1-5-32-544`) is admitted as **owner** only when `isElevated === true && ownerIsElevatedAdminBuiltin === true` (absent flags fail closed); ACE rules remain strictly concrete-owner-only.
   - `plugins/pipeline-core/lib/session-authority-registry-part-1.mjs`: Normalizes Windows witness map keys (`witnessKey`) on `win32` across `nativeWitness`, `hasNativeWitness`, `retainLeftovers`, and boundary lock witness initialization.

3. **GF16-23, GF16-32, GF16-37 (Codex prepare, readiness tools, wait discipline)**:
   - `plugins/pipeline-core/scripts/codex-native-dispatch-prepare.mjs` & `lib/guard/command-catalogue-core.mjs`: Added `diagnoseCodexStartupFailure` for pre-lock unborn-HEAD (`CODEX-PREPARE-UNBORN-HEAD`) and sandbox `spawnSync` `EPERM`/`EACCES` (`CODEX-PREPARE-SANDBOX-EPERM`) diagnostics, and added coupled `--claim` support (`prepare --root <root> --briefing scratch/<briefing>.md [--claim]`) admitted in `sanctionedCodexNativeDispatchPrepareArgs`.
   - `plugins/pipeline-core/agents/readiness-reviewer.md`: Explicitly documents direct use of `Read`, `Grep`, and `Glob` (or runner-native read-only equivalents on Codex) without shell invocation.
   - `plugins/pipeline-core/templates/prompts/elephant-kickoff.md`: Added concise Codex parallel `wait_agent` discipline (`timeout_ms >= 240000`, avoid micro-polling loops).

4. **Hidden Item #2 (`rg --replace` / `-r`)**:
   - `plugins/pipeline-core/lib/guard-command-grammar-core.mjs`: Added `"-r"` and `"--replace"` to `SEARCH_VALUE` in `validateRg` (admitting empty replacement `""` specifically for `-r`/`--replace`).

## Verification Summary

All verification runs executed against the final committed clone state `8e2c66db2ac8cc91ca9b655974eabe35163d0fea` and held patch deliverables:
- `node --test specs/sprint-alfred-epic/evidence/held-patches/c77-w2-parallel-noop-codex.check.test.mjs`: `3/3` pass (`exit 0`)
- `plugins/pipeline-core/lib/native-goldfish-host-return.test.mjs`: `21/21` pass (`exit 0`)
- `plugins/pipeline-core/lib/native-goldfish-host-finalizer.test.mjs`: `108/108` pass (`exit 0`)
- `plugins/pipeline-core/lib/native-goldfish-host-parallel-admission.test.mjs`: `7/7` pass (`exit 0`)
- `plugins/pipeline-core/lib/session-authority-registry-leftover.test.mjs`: `11/11` pass (`exit 0`)
- `plugins/pipeline-core/lib/guard/denial-telemetry.test.mjs`: `15/15` pass (`exit 0`)
- Additional clone regression checks: `windows-private-state.test.mjs` (`30/30` pass, `5` skipped), `antigravity-design-phase-scripts-refused-in-draft.test.mjs` (`17/17` pass), `guard-dispatch-native-worker.test.mjs` (`15/15` pass), `claude-background-goldfish-is-host-committed-at-subagent-stop.test.mjs` (`19/19` pass), `dispatch-record-write.test.mjs` (`51/51` pass), `cli-help.test.mjs` (`3/3` pass).
