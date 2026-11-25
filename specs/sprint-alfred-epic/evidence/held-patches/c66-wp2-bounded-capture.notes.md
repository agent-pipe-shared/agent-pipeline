# c66-wp2 — bounded evidence capture in the Goldfish CLI, unbounded core (C66 WP-2)

Apply order: this patch is a delta on top of the already delivered held patch c66b (the clone base 1de2dc0d7 contains c66b). It does NOT apply to a checkout that lacks c66b; apply c66b first, then this patch.
Criterion binding: AC-175 is the closest existing accepted criterion (a fresh bounded attempt under its unchanged Spec text). The PRD and the Spec are unchanged.
PO decision 2026-11-25 (twice confirmed): the core stays unbounded, the CLI default is 600 s, Full Verify and pre-Critic suites are never cut.

## What it changes

- `lib/capture-evidence-core.mjs`: the 180 s core default (commit 9eefac5d0) is removed. `spawnEvidenceCommand` and `captureEvidence` take no bound unless the caller passes `timeoutMs`, so `lib/critic-diagnostic-producer.mjs` (which passes none) stays unbounded and is untouched.
- A bounded spawn runs the child in its own process group on POSIX (`detached`) and uses `SIGKILL`. On `ETIMEDOUT` the whole tree is ended: `process.kill(-pid, "SIGKILL")` on POSIX, `taskkill /T /F /PID` on Windows. Best effort, never throws.
- On timeout `captureEvidence` no longer throws and writes nothing: it writes the evidence artifact with the partial stdout/stderr (stderr ends with a `CAPTURE-TIMEOUT:` note, exit code field `1`) and returns `{ exitCode: 1, out, timedOut: true, timeoutMs }`.
- `scripts/capture-evidence.mjs`: `DEFAULT_CAPTURE_TIMEOUT_MS = 600_000` now lives here (still exported), `resolveCliTimeoutMs(parsed)` applies it when `--timeout` is absent, an explicit `--timeout <seconds>` wins, and the accepted maximum rises from 3600 to 14400. On timeout the CLI exits 1 and prints one stderr line starting `CAPTURE-TIMEOUT` naming the (redacted) command, the bound and the partial artifact path.

## Tests (all in `scripts/capture-evidence.test.mjs`, no new file)

- RED before the first production edit: `node scratch/agent-out/test-in.mjs scratch/agent-out/c66-wp2 plugins/pipeline-core/scripts/capture-evidence.test.mjs` exited 1 (`resolveCliTimeoutMs` not exported). The RED output stayed in the clone.
- GREEN: same command, 57 of 57 pass, exit 0. `critic-diagnostic-evidence.test.mjs`: 39 of 39 pass, exit 0.
- New cases: core timeout writes partial output and reports `timedOut`; core passes no `timeout` to the spawn by default; CLI default 600 s / explicit wins / 14400 accepted and 14401 refused; CLI timeout exits non-zero with one `CAPTURE-TIMEOUT` line and keeps the partial artifact; a timeout kills a grandchild process (POSIX).
- Two existing C55 cases were changed with justification, not weakened away: the old case asserted "throws, writes no artifact on ETIMEDOUT", which is exactly the behaviour the PO decision and the plan (WP-2: evidence written with partial output) replace; it became the partial-artifact case above. The `--timeout` range case moved its upper rejection from 3601 to 14401 because the accepted maximum is now 14400 s.

## Not changed / not proven

- Full Verify, `verify.mjs`, other producers and the PRD/Spec are unchanged; no Verify suite is cut.
- The Windows `taskkill /T` path is exercised only by code review and the portable stub path, not on a native Windows host; the process-tree test is skipped on Windows.
- A grandchild that deliberately leaves its process group (setsid) escapes the POSIX group kill.
- The full Verify run was not made.
