# c70-r — a ratchet that keeps synchronous spawns with a stdin pipe from growing, per file (candidate 70, slice R, intake X3)

Apply order: this patch is a delta on top of the held patch C70 waves 1 to 6, slice Q and the ADR-0056 T1 addendum (clone base `ec51e5134e40`). It does NOT apply to the real checkout before those; `apply --check` against the C70 integration clone is exit 0. The check test `c70-r-sync-spawn-stdin-ratchet.check.test.mjs` therefore does not run `git apply`; it asserts that the patch exists, is not empty and touches only the three briefed files.
Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it adds

- `harness/scripts/check-sync-spawn-stdin.mjs` (header with purpose and usage): `node harness/scripts/check-sync-spawn-stdin.mjs [--root <dir>] [--baseline <file>] [--write-baseline]`. Exit 0 pass, 1 growth / new file / refused write, 2 usage or unreadable baseline.
- `harness/config/sync-spawn-stdin-baseline.json`: per file, two counts (`stdinPipe`, `nodeStdoutPipe`), recorded from the clone's own tree after slice Q (the files Q moved onto the helper are absent from it).
- `harness/scripts/check-sync-spawn-stdin.test.mjs`: 9 cases `SSR-1` to `SSR-9`.

Class 1 `stdinPipe`: a call of `spawnSync`, `execFileSync` or `execSync` bound to `node:child_process` (named import, alias, namespace or default import, `require`) whose stdin can be a pipe: no options, no `stdio`, `stdio` 'pipe'/'overlapped', `stdio[0]` 'pipe' / absent / `undefined`, an `input` option, or not statically readable (options variable, spread, shorthand or non-literal `stdio`, a non-literal `stdio[0]`). Not counted: stdin 'ignore', 'inherit' or a number; calls bound to `lib/sync-process.mjs`; calls in comments and strings; a local function of the same name.
Class 2 `nodeStdoutPipe`: any of those calls, and the helper's `spawnSyncClosed` / `execFileSyncClosed`, whose command is `process.execPath`, `process.argv[0]` or `node` (also as the head of a command string) and whose stdout can be a pipe (same readability rule), unless the call passes `outputThroughFiles: true`.
File rule (from `architecture-boundary-check.mjs` `isTestOrSupportFile`, the production-only rule of the contract-bypass ratchet): production `.mjs/.cjs/.js` under `plugins/pipeline-core/{lib,scripts,hooks}`, `harness` and `scripts`, without test files (`.test.`/`.spec.`, `_test`, `test_`, a test/tests/__tests__/spec directory), test-support files (`*.fixture.*`, `test-*-fixture.*`), a `fixtures` directory or the helper file itself.
Failure: count above the baseline, or a count above 0 in a file not in it; the message names file, lines and the spelling (use `lib/sync-process.mjs`, or pass stdin 'ignore'; for class 2 `outputThroughFiles: true` or stdout 'inherit'/'ignore'). A lower count passes with a note; `--write-baseline` records on the first run and afterwards only lowers (growth and new files are refused, exit 1, baseline unchanged for them).

## RED and GREEN (in the clone, helper `test-in.mjs`)

RED, against a stub exporting the same names with empty results, before the implementation: `tests 9, pass 1, fail 8`; e.g. `SSR-1 ... AssertionError: spawnSync("git", ["status"]); actual: 0, expected: 1` and `SSR-9 ... ENOENT` (no baseline written). Missing-behaviour assertions, not a harness error (the module existed).
GREEN: `tests 9, pass 9, fail 0`; `run-in.mjs ... check-sync-spawn-stdin.mjs --write-baseline` recorded the baseline (exit 0), the plain run printed `check-sync-spawn-stdin: pass` (exit 0).
Delivery check (real repository): see the report for its count.

## For the Elephant to register

- A Verify suite entry for the check (`node harness/scripts/check-sync-spawn-stdin.mjs`) and one for its tests (`harness/scripts/check-sync-spawn-stdin.test.mjs`), as other `*-check` / `*-tests` pairs in `harness/verify-suites.json` (a protected path; not touched here); inventory rows; architecture-map owner for the three new files; case-completion rows for `SSR-1` to `SSR-9`.
- After the baseline is recorded, each migration slice lowers it with `--write-baseline`.

## Not changed / not proven

- No call site is migrated; the baseline records the current state (see its counts).
- The scanner is a text scanner, not a parser: regex literals containing quotes, `${}` expressions inside templates, dynamic `import("node:child_process")` and a re-exported or wrapped spawn are not seen; a call whose arguments cannot be read counts (conservative), one that is never seen cannot.
- A helper call with options that are not readable counts in class 2 only.
- Not run: the Full Verify, the architecture boundary check, the inventory and case-completion gates, a run on Windows.
