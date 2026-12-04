# c76-fu1b — a parsed mkdir is judged by the protected-test-path rules (candidate 76, C75 AO follow-up, part 1 of FU1)

Criterion binding: AC-264 is the closest existing accepted criterion (fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged. Cut against the chain base that already holds the C76 FU1 patch (clone commit `0182a417f` = `ab6401ed8` plus FU1). The patch applies to the chain clone `scratch/clones/c76` (`git apply --check`: exit 0). It does NOT apply to a real HEAD that lacks FU1 (measured: `devplan-shell-lane.mjs` context of FU1's `md` branch missing); apply FU1 first, then this patch. The check test asserts the chain clone and falls back to the repository root only where the clone is absent (same shape as the FU1 check).

## What and why

FU1 stopped on part 1 and measured the recipe; this builds it (steps 1-5 of its section "Follow-up (1)").

- `lib/protected-test-paths-core.mjs`: new `PARSED_ONLY_WRITE_EXECUTABLES` (`mkdir`) next to `WRITE_EXECUTABLES`, which is unchanged.
- `lib/protected-test-paths.mjs`: the parsed branch treats a member of that set as a writer; the unparsed fallback still reads `WRITE_EXECUTABLES` only, so a command that merely names the word `mkdir` is no writer (the C75-AO fallback pin stays green). The operand rule for `mkdir` skips the value of `-m MODE`, `--mode MODE` and a `-pm MODE` cluster (`--mode=MODE` is one flag token), is `--`-aware as before, and marks its targets `directoryCreate: true`, so the dev-plan lane's existing `directoryCreate` branch decides the bare `scratch` root. Only `mkdir` targets carry the new key; every other target is byte-identical to before.
- `lib/guard/devplan-shell-lane.mjs`: `mkdirWriteTargets()` no longer names the POSIX `mkdir` operands a second time; it keeps `md` and `mkdir` on the PowerShell tool (its backslash / `-Path` / `-Force` reading is the FU1 behaviour and unchanged).

Cases (new, for the case-completion rows), both in `lib/protected-test-paths.test.mjs`:
- "C76-FU1b: mkdir of a protected test path is judged like touch (same rule, candidate and lane)": `mkdir`, `mkdir -p`, `mkdir -p --`, `mkdir -m 755`, `mkdir --mode 755`, `mkdir --mode=755`, `mkdir -pm 755`, `mkdir -p scratch/x <path>`, `mkdir -p <path> scratch/x` against `touch <path>`.
- "C76-FU1b: the mode value of mkdir is no target and the targets are marked as directory creation".

RED before the change (evidence file of the dispatch): both cases failed on the missing behaviour (`mkdir <protected path>` gave `undefined`; `mkdir -m 755 app` gave no target). GREEN after: lib/protected-test-paths.test.mjs 49/49.

## Deliberately NOT changed

- `mkdir` is not in `WRITE_EXECUTABLES`; no Set trick.
- `state-path-shell-write.mjs` and `rebase-authority.mjs` (other consumers of the shared extraction) are untouched; see "Not proven".
- The PowerShell tool's `mkdir` is still named by the dev-plan lane's own function AND now also by the shared extraction (two copies of the same directory); the lane's copy carries the Windows backslash reading, so it was kept rather than removed.

## Not proven

Case-completion rows are not refreshed (the coordinator does that after integration); full Verify, a Critic round and PO acceptance are not run. The consumers `state-path-shell-write.mjs` and `rebase-authority.mjs` were not run with the change beyond what the suites listed in the dispatch report cover. The Windows-only behaviour was not run on a Windows machine.
