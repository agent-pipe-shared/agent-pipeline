# Held Patch Notes: `c77-w1-guard-grammar-refusals`

- **Dispatch**: `c77-w1-guard` (Wave 1, AC-264)
- **Candidate base**: `b1fcdcd5d892196ff3fc0c5787995698f3d48800` (tree `9abe6bc1776f787697cfec5ce6a86d382443fc8d`)
- **Clone commit**: `1e8c05d4d3dcb075d1d2f6c7081ec0f3c1a23fb6`
- **Patch**: `specs/sprint-alfred-epic/evidence/held-patches/c77-w1-guard-grammar-refusals.patch` (981 lines, `git apply --check` clean against base)
- **Test-first RED evidence**: `evidence/c77-w1-guard-red-evidence.txt` (5/5 `C77-W1-GUARD` tests failed RED before production edits)
- **Sources**: ADR-0128 Decisions 3 & 7; `specs/sprint-alfred-epic/plans/c77/intake.md` (GF16-10, GF16-14 Parts 1–3, GF16-36)

## Changes Implemented

1. **GF16-14 Part 1 (`plugins/pipeline-core/lib/guard/gate-strength-lane.mjs`, `shell-grammar-core-1.mjs`)**:
   - Exported `isDeniedGitReadOption` from `shell-grammar-core-1.mjs` and added `isPureReadShellCommand` (`isPureReadSingleOrPipeline`, `isPureReadOnlySegment`) in `gate-strength-lane.mjs`.
   - `gateStrengthShellRefusal()` returns `null` for pure read-only shell commands (`cat`, `head`, `tail`, `wc`, `rg`, `grep`, `git show`/`diff`/`log`/`status`, `ls`, `stat`, `sha256sum`, `file`, `nl`, `shasum`, and bounded read pipelines) even when their argument names a gate/config file (`boundary-policy.json`, `verify-suites.json`, `hooks.json`, etc.).
   - Mutating commands (`sed -i`, `rm`, `mv`, `cp`, redirects to files, `tee`, `git checkout`, inline `node -e` / `python3 -c`, etc.) remain refused.
2. **GF16-14 Part 2 (`shell-grammar.mjs`, `shell-grammar-core-2.mjs`, `read-scope.mjs`, `po-commands.mjs`)**:
   - Added `isNullDeviceOutputRedirect(redirect, windows)` for `>`/`1>`/`2>` targeting `/dev/null` (plus `nul` on `windows-direct`).
   - Admitted up to 2 null-device output redirects on accepted read-only commands in `shell-grammar-core-2.mjs`, `shell-grammar.mjs`, `read-scope.mjs`, and `po-commands.mjs` (`isForbiddenCrossRepositoryMutation` returns `false`), while keeping file redirects, append (`>> /dev/null`), and non-read commands (`echo`, `printf`, `rm`) strictly refused.
   - Admitted bounded byte-slice reads `head -c <N>` and `tail -c <N>` (`1..500`, matching `-n`) in `shell-grammar.mjs` and `read-scope.mjs` (`singleReadTargetOperand` restricted to valid `1..500` counts so out-of-range counts return `GUARD-READ-COMMAND-UNSUPPORTED`).
3. **GF16-10 (`grammar-denials-core.mjs`, `grammar-denials.mjs`, `denial-route.mjs`, `powershell-dialect.mjs`)**:
   - Added `GRAMMAR_DENIAL_REMEDY_COMPACT` and routed `denial-route.mjs` (`blocked()`) first grammar refusals through it instead of dumping the full listing (`~700–1150 B` with code, `Rejected element:`, repair line, primary examples, `1..500` bound note, and `templates/prompts/agent-obligations.md §1` pointer).
   - Compacted `powerShellRefusal` in `powershell-dialect.mjs` to keep the refusal code, `Working example:`, 1-line `Repair:` with `templates/prompts/agent-obligations.md §1` pointer, and `retryActions` envelope; aligned `powerShellRepeatTrim`.
4. **GF16-14 Part 3 (`hooks/guard-git.mjs`) & GF16-36 (`lib/guard/read-scope.mjs`)**:
   - Added `countCommitMessageFlags(command)` in `hooks/guard-git.mjs`; when `GIT-03-DISPATCH-MISSING` fires with >1 `-m` flag, appends `Hint: multiple -m flags insert blank lines that split trailers; pass --trailer "AI-Assisted: true" --trailer "Dispatch: ..." or -F <file>.`
   - Updated `readToolScopeVerdict()` in `lib/guard/read-scope.mjs` so `GUARD-READ-TARGET` for `.claude/pipeline-state.json` or `project/pipeline-state.json` appends a concise repair naming `pipeline-state.mjs inspect`.

## QG-04 Test Restatements

Updated non-protected test assertions that pinned the pre-ADR-0128 full grammar dump or pre-GF16-14 `head -c` denial (none in protected `TP-1..TP-13` paths):
- `plugins/pipeline-core/lib/guard/denial-telemetry.test.mjs`
- `plugins/pipeline-core/lib/guard/g23-read-help.test.mjs`
- `plugins/pipeline-core/lib/guard/po-only-discard-boundary.test.mjs` (`head -c 12 absent.txt` -> `head -c 700 absent.txt`; note: `PODB008` line 106 Antigravity exit `0` vs `2` assertion is a pre-existing failure from commit `0084fc7d0`, AGY-1525-2, left untouched)
- `plugins/pipeline-core/lib/pins/grammar-listing-once-per-context-window.test.mjs`
- `plugins/pipeline-core/lib/pins/shell-reads-and-refusals-fit-the-shell.test.mjs`
- `plugins/pipeline-core/lib/powershell-bash-guard-parity.test.mjs`
- `plugins/pipeline-core/hooks/guard-lifecycle-ready.test.mjs`

## Verification

- `plugins/pipeline-core/lib/guard/denial-telemetry.test.mjs`: `14/14` pass (`exit 0`)
- `plugins/pipeline-core/hooks/guard-lifecycle-ready.test.mjs` (pre-layout compaction): `477/480` pass, `0` fail, `3` skipped (`exit 0`); post-compaction `--name C77-W1-GUARD`: `5/5` pass (`exit 0`)
- `plugins/pipeline-core/hooks/guard-gate-strength.test.mjs`: `1/1` pass (`exit 0`)
- `grammar-denials-core.test.mjs` + `g23-read-help.test.mjs` + `grammar-listing-once-per-context-window.test.mjs` + `powershell-bash-guard-parity.test.mjs`: `34/34` pass (`exit 0`)
- `guard-split-contract.test.mjs` + `devplan-shell-sanctioned-recovery.test.mjs`: `76/76` pass (`exit 0`)
- `guard-git.test.mjs` + `dispatch-briefing.test.mjs` + `advertised-git-to-head-pipeline-is-refused.test.mjs` + `generate-agent-obligations.test.mjs`: `518/518` pass (`exit 0`)
- Full repository `verify` suite: not run (clone-slice verification only).
