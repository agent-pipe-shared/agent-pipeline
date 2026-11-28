# c69-i2b — the doc reconciliation check prints its whole report and a readable line per ADR over a release range (candidate 69, item I2B)

Applies ONLY on top of the held patch `c69` and then `c69-i2` (the clone base is the repository plus those patches). It does not apply to the repository HEAD alone: apply `c69`, then `c69-i2`, then this patch (`git apply --check` was run against the integration clone `scratch/agent-out/c69-int`, exit 0; against the bare repository it fails by design).
Criterion binding: AC-175 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What

Measured on the integration clone after c69-i2: over the 14945-file range the report was cut off after about 246 KB, mid-line, and the closing `Doc reconciliation check failed: N finding(s)` line never arrived. Cause: the CLI block called `console.error` for every finding and then `process.exit(2)`, which ends the process before a large write to an OS pipe has drained. Separately the `UNRECONCILED-ADR` finding listed every implicated changed path (thousands for ADR-0045).

Changes (`harness/scripts/check-doc-reconciliation.mjs`):

| Item | Status | Change |
| --- | --- | --- |
| 1 CLI never cuts its report | done | the CLI block sets `process.exitCode` and returns on every path (usage error 2, success 0, findings 2) instead of calling `process.exit`. Exit codes unchanged. |
| 2 at most 10 paths per finding | done | new constant `MAX_PRINTED_PATHS = 10`; a finding names the first 10 implicated paths (order as before), then `and <n> more (<total> changed path(s) in all)` when there are more. Code, ADR file and line and the rest of the message are unchanged. Findings are plain strings and no caller outside the test file reads the path list (searched `plugins/`, `harness/`), so no `paths` field was added. |
| 3 tests | done | in `check-doc-reconciliation.test.mjs`: (a) a report above 1 MiB (2400 ADRs, each with an orphan glob of about 450 characters, so 2400 `ORPHAN-GOVERNS-GLOB` findings) read from a shell-made OS pipe by a reader that starts 1 s late: every finding complete and the closing summary line present; (b) a finding over 25 paths prints exactly 10, `and 15 more` and the total 25; (c) a finding over exactly 10 paths prints all and no `and <n> more`. A small `checkAsync` helper next to `check` runs the async case. |

Fixture note: a pipe created by Node's own `spawn`/`spawnSync` does not reproduce the cut (measured: the old code delivered the whole report there), so the test lets `sh` create the pipe (`2>&1 >/dev/null | (sleep 1; cat)`); that is a plain 64 KiB OS pipe and reproduces it. The case needs a POSIX `sh`. Runtime of the whole test file about 70 s (the 2400-ADR fixture dominates).

## RED before the implementation (clone, original code)

24 earlier cases ok, then `AssertionError: expected 2400 complete findings, got 2288` (case a, a missing-behaviour assertion). Two earlier RED attempts with a Node-made pipe did not fail (see fixture note); the path-count cases failed on the original code with `actual: 25, expected: 10`.

## GREEN

`node scratch/agent-out/test-in.mjs scratch/agent-out/c69-i2b --test-timeout=600000 harness/scripts/check-doc-reconciliation.test.mjs`: tests 1, pass 1, fail 0, exit 0 (the file is one node test that runs all its cases, including the three new ones).
`node --test --test-timeout=600000 specs/sprint-alfred-epic/evidence/held-patches/c69-i2b-doc-reconciliation-full-report.check.test.mjs` is the delivery check.

## Not changed / not proven

- No other file was touched; which findings are reported and the exit codes are unchanged. The line count of `check-doc-reconciliation.mjs` stays well below 1000.
- The check was not run against the real v0.6.3..HEAD range.
- The Windows pipe behaviour is not exercised (the new case needs `sh`).
- Verify and PO acceptance remain with the Coordinator.
