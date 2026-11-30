# c73 G9b: the PreToolUse dispatcher loads every guard lazily and reports its latency; the address repair prints bounded lines

Delta on the c73-int2 head 0ca53a8dd (it edits files the earlier C73 slices and the c73-int2 chain touched), so it does NOT apply to the repository root until c73-int2 head 0ca53a8dd is applied first.
Order: c73-int2 head 0ca53a8dd, then this patch (`apply --check` on the c73-int2 clone: exit 0). The criterion binding is AC-264, the closest existing accepted criterion; the PRD and the Spec are unchanged.
Intake rows: B13/D2 (hook latency, dispatcher base cost), B15 (address repair plan of about 1.1 MB), B11 (see "Not changed").

## What it changes

- `hooks/pretool-guard-table.mjs` no longer imports any guard file. The five rows that were wired by static import (`dispatch-budget`, `lifecycle-ready`, `handover-size`, `slicing`, `advisor-prohibition`) now name their `module`, the `exportName` of
  the evaluator the guard already exports, and an `adapt` function (the parse rule of the old wrapper, line for line, around that export). Nothing else in a row moved: ids, order, timeouts, stand-down flags, `mustRun`, arguments.
- `hooks/pretool-dispatch.mjs` loads the evaluator of a row through its one existing computed `import()` (same text, so the kernel closure declaration still matches; no new dynamic import site), takes `row.exportName` when given and applies `row.adapt`.
  A module that cannot be loaded degrades that one guard to exit 1, as for the nine rows that were already lazy.
- Latency per runner: with `PIPELINE_HOOK_LATENCY_FILE` set, the dispatcher process appends one line per call `{schema: "pipeline.hook-latency.v1", hook, runner, tool, exitCode, totalMs, chainMs}` (`totalMs` from process start, `chainMs` the guard chain).
  Opt-in, a diagnostic only; a failed write changes nothing. `scripts/hook-bench.mjs` times the hooks from outside; this is the same number from inside. The dispatcher is started only by the Claude manifest (`hooks.json`, `--runner claude`),
  so in practice the line records `claude`; the Codex and Antigravity adapters run their own guard entries and write no such line (not covered here, a follow-up for the adapter owners). The `runner` field is the value of `--runner`, or null.
- The first-use import of a guard module now happens inside the guard chain, so its time counts toward the family deadline (before: before the chain started). The deadline is the sum of the declared timeouts, tens of seconds against tens of milliseconds.
- `lib/session-power-address-repair.mjs` and its CLI: the printed plan line is held to 4096 bytes whatever the entries hold (the first entries are dropped, longer list first; counts and digest always stay), and a typed refusal prints a list in its details
  as `<key>Count` plus `first<Key>` (`summarizeAddressRefusal`). The refusals after a long move (`ARR-MOVE-FAILED`, `ARR-READBACK-FAILED`) carried every moved slot name.
  The file with the full plan or result now goes to the working directory's `scratch/` when that is a real directory (an agent in that project can read it there; `fullFileBase`), else to the private temp directory as before; `.claude/` is not used.

## Cases (red first)

- `hooks/pretool-dispatch-latency.test.mjs` (new): LAT-1 runs the real dispatcher per tool class under a module-resolve trace and asserts no guard file of a row the tool does not name is loaded (red before: a SendMessage call loaded all five other evaluators and the dispatch guard; the loop stops at the first failing class);
  LAT-2 the latency line per runner (red before: no file); LAT-3 a loose regression bound per class (10 x a bare node start + 1500 ms) that prints one line per class and, with a count argument or `PIPELINE_LATENCY_RUNS`, times that many calls.
- `hooks/pretool-dispatch.parity.test.mjs` PTD-59 (new case): no static import of any guard file in the dispatcher or the table; the five rows name their module. The 78 earlier cases are unchanged and green (79 of 79).
- `lib/session-power-address-repair.test.mjs` (five new cases): the measurement of the plan, the 4096-byte bound with long paths, the refusal summary, the location of the full file, the CLI wiring. Only the location case and
  the refusal-summary case were seen red before the change (missing function); the measurement case passes on the C72 base by design (it records the finding), and the long-path case was written with its fixture corrected once (a path component past
  255 bytes gives ENAMETOOLONG, which keeps the slot, so the fixture uses several 200-byte components).

## Measurements (this machine: Linux under WSL2, node 24, 50 calls per class, enrolled fixture repository, median in ms; bare node start 17 ms)

| tool class | before | after |
|---|---|---|
| SendMessage | 258 | 225 |
| TodoWrite | 266 | 236 |
| WebFetch | 266 | 229 |
| Read | 303 | 298 |
| Bash | 303 | 304 |
| Edit | 588 | 592 |

- Lazy loading saves about 30 ms on the light classes (about 12 %) and nothing measurable on Read, Bash and Edit: those load the lifecycle guard, which was loaded anyway, and the gain per skipped module is small next to what remains.
- The remaining time is not in the dispatcher: for SendMessage the self-reported guard chain is 193 of 217 ms. One probe (`import` of `lib/governance-scope.mjs` alone: 187 ms; the observation itself 38 ms cold, 13 ms warm; the budget guard and the worktree guard
  4 ms and 2 ms on top) puts almost all of it in the import graph of `governance-scope.mjs`, which every call with a stand-down row pays once. That module is outside this slice (G10a owns `governance-scope.mjs`; its home read at module load
  is a different finding, and whether it explains any of the 187 ms is not measured). `TodoWrite`, `Task` and `Agent` still load `guard-dispatch.mjs`, because `guard-slicing.mjs` imports it statically.
  The 550 ms measured in C72 was on Windows; this table says nothing about Windows, which still needs a run of `hook-bench.mjs --dispatch` and of the latency test there.
- B15 measured first: a plan of 4097 slots (97 kept, 4000 absent repositories) is above 500 kB in the test, and `candidates` plus `entries` are more than 95 % of it. C72 already prints counts and the first five entries with a file for the full plan;
  what stayed unbounded was the refusal details and a line with long repository paths.
## Not changed

- B11 (the heal hint names the targeted repair before the registry-wide heal) is NOT delivered. The slice map points at `scripts/repair-map.mjs` (section G9b, unchanged), but that file holds no heal hint. The hint texts are `sessionAuthorityRefusalRepair` (lines 435 and 437) and `registryLockRepairText` (line 422)
  in `lib/session-authority-registry-part-1.mjs`, outside this write scope; `repair-map.test.mjs` only reads them. Follow-up for a slice that owns that file.
- `docs/enforcement.md` carries the sha256 of the table file (line 153); the derived refresh after applying this patch regenerates it (`harness/scripts/generate-enforcement-doc.mjs`). The new test file is not in `harness/verify-suites.json` (a protected path); it needs registration.
- No guard file, no `lib/guard/*`, no verdict: the dispatcher decides only when to load a guard module. The kernel closure test and `hooks.json` are untouched.

## Not proven

- `guard-maintenance-window-kernel-closure.test.mjs` is red with and without this patch (GMWKC01: `scripts/onboarding-consent-mark.mjs` contains a dynamic import the scanner cannot classify; same single violation at c73-int2 head 0ca53a8dd). This patch adds none.
- The latency test needs `module.registerHooks` (node 22.15 or newer; it skips otherwise) and was run on Linux only. The full Verify was not run.
