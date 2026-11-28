# c69-i8 — the commit-msg hook install suite removes the temporary repositories it creates (candidate 69)

Applies after the held patch c69c (it edits the same suite): the patch is the delta between the chain state with c69c and the result, so `git apply --check` against a checkout without c69c is expected to fail. Criterion binding: AC-239 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it changes

- `plugins/pipeline-core/scripts/commit-msg-hook-install.test.mjs` only. Every directory made by `freshRepo()` and by the shim-path case is recorded in `FIXTURE_DIRS` when it is created and removed in one `after()` hook with `rmSync(dir, { recursive: true, force: true, maxRetries: 3 })`.
- The missing-policy case copies the plugin into `<fixture>/.git/`, so it is removed with its fixture repository (the largest leftover, about 74 MB each).
- With `PIPELINE_KEEP_TEST_HOMES=1` nothing is removed (the diagnosis convention of `docs/operating-tools.md`).
- No assertion or case changes. The frozen plugin copy and the typed-refusal `workDir` keep their own removal.

## Why

One run of the suite left about 1 GB of `commit-msg-hook-*` directories in the OS temp folder, which filled the 16 GB tmpfs on 2026-11-28.

## Measurements (clone of the chain state with c69c, TMPDIR set to an empty directory, one run each)

| Run | Suite result | Entries left in TMPDIR | of which `commit-msg-hook-*` |
|---|---|---|---|
| Before (base commit) | 40 of 40 pass | 35 | 34 (plus the shim-path directory) |
| After | 40 of 40 pass | 0 | 0 |
| After, `PIPELINE_KEEP_TEST_HOMES=1` | 40 of 40 pass | 35 | 34 (kept) |

## Not changed / not proven

- No other suite that leaves fixtures behind was touched. The full Verify run was not made.
- The patch check (`...check.test.mjs`) asserts only that the patch exists and touches the one file; it does not apply it.
