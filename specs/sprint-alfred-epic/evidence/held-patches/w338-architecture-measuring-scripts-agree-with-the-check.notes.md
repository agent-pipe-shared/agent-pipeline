# w338 — the two architecture measuring scripts print real numbers and count lines the way the boundary check does (candidate 33, slice C33-AFM)

Source: the two defects the bounds verification (`specs/sprint-alfred-epic/plans/architecture-bounds-verification-2026-11-19.md`, passage on `arch-measure`) saw in passing.
Criterion binding: AC-108 is the closest existing accepted criterion (a fresh bounded attempt under its unchanged Spec text). The PRD and the Spec are unchanged.
Patch: `git diff --binary 941ac0a8b931c35d38399c932012cc55372cb5a5 HEAD` of the scratch clone (one commit); `git apply --check` on the real HEAD: exit 0.

## What it changes

- `scripts/arch-measure-summary.mjs`: the module line read `m.measuredFiles ?? m.files` and `m.measuredLines ?? m.lines`, fields `measureArchitecture()` does not have, so every module printed `undefined`. It now reads `sourceFiles` and `sourceLines` (the current `measurement.modules[]` shape). Nothing else in the script changed.
- `scripts/arch-measure-size.mjs`: lines were `text.split("\n").length`, one more than the check for every file ending in a newline (and 1 for an empty file). It now uses the same counting as `lineCount()` in `architecture-boundary-check.mjs` (empty file 0; a final newline ends the last line).
- New tests, plain `node:test`, temp-directory fixture, no network: `scripts/arch-measure-summary.test.mjs` (stub check with the real module shape; asserts `files 7 lines 1234`, no `undefined`) and `scripts/arch-measure-size.test.mjs` (temp git repo with files of 2, 3 and 0 lines; asserts total 5). Header comments of both scripts (purpose, usage) stay true; `docs/operating-tools.md` row 34 names no changed behaviour, so it is unchanged.

## Evidence

- RED before the fix (original scripts, new tests): summary test printed `module mod-a files undefined lines undefined`; size test printed `lines 7` instead of 5. Both exit 1.
- GREEN after: each test file 1 test, pass 1, fail 0, exit 0 (via `test-in.mjs`).
- Figures on the scratch clone after the fix: summary prints `module harness files 135 lines 48040`, `module pipeline-core files 2169 lines 768013` (the other three modules 0/0), matching the check's `sourceFiles`/`sourceLines`; size prints `non-test mjs files 1162 lines 373400 | test files 1203 lines 446597`. Before the fix the summary printed `undefined` for all of them; the size figures were higher by one line per file (about 1162 + 1203 across the two totals; the exact before figure was not re-run). The check's own `--json` was not re-run for a side-by-side comparison; the module figures come from the same `measureArchitecture()` the summary calls.

## Not changed

- The boundary check, its policy and the architecture map. The two scripts and the new test files are reported as `unowned-path` by the check until the map assigns them.
- `verify.mjs`: the two new test files are NOT registered in the Verify suite list; the Coordinator registers `scripts/arch-measure-summary.test.mjs` and `scripts/arch-measure-size.test.mjs`.
- The size script's per-bucket and import-graph logic (only the line counting changed).

## Not proven

- No comparison of the size script's line totals to the check's per-module `sourceLines` on one tree (the two measure different file sets: the size script counts tracked `.mjs` under three folders, the check its mapped source files).
- Note: the patch also contains the two new test files, so the touched set is four files, not two.
