# c71-i2 — the repository is inspected once per process, the governed item queue is prepared once and both liveness checks run in one Node process (ADR-0127 Decision 1, part 2)

Applies after the applied and stamped candidate 70, the first candidate 71 slices and ADRs, and C71-A, B2, C, F, F2, F3, G, G2, H, H2, I, J, K, L, M, N, O and O2 (the patch is a delta on them: it does not apply to a checkout that lacks them; `apply --check` was run against the C71 integration clone and gave exit 0, against the real repository it is expected to give exit 1 until they are applied; the new suite `lib/hook-phase-cost.test.mjs` exists only after C71-I). Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged. No verdict, code, message or order of checks changes.

## What it changes (8 files)

| File | Change |
|---|---|
| `lib/worktree-lifecycle-support.mjs` | `discoverRepository` (the one function behind every repository inspection: `rev-parse --git-common-dir`, `rev-parse --show-object-format`, `worktree list --porcelain -z`) is answered from a per-process memo. Invalidation below. 998 lines. |
| `lib/native-goldfish-host-state.mjs` | `prepareNativeGoldfishHostState` takes an optional `preparedQueue` `{ root, itemDelivery, candidate, writeScope, result }` and uses `result` only when every part is the one it parsed from the prompt (see "Queue prepared once"). |
| `hooks/guard-dispatch.mjs` | Keeps the result of its own `prepareGovernedItemQueue` and hands it over; starts ONE liveness process for both checks. 976 lines (was 978). |
| `hooks/guard-dispatch-host-support.mjs` | `LIVENESS_UNJUDGED_TEXT` (the two advisories of a liveness process that ended without printing and neither 0 nor 2). |
| `scripts/dispatch-record-liveness.mjs` | `--second-writer <ids> --scope-overlap stdin` together: both verdicts in one run. |
| `lib/hook-phase-cost.test.mjs` | HPC3 changed, HPC6 extended, HPC7 to HPC11 new (below). |
| `lib/native-goldfish-host-state.test.mjs` | One case, `NGHSI2A`. |
| `harness/verify-suites.json` | Registers `hook-phase-cost-tests` (C71-I could not). |

### Repository inspection (item 1)

The briefing placed `inspectSignedDescriptorCustodyRepository` in the support file; its topology already has a memo (`worktree-lifecycle-custody.mjs`), and it is not where the 42 inspections come from. The measured source is `discoverRepository` itself (`governance-scope.mjs:98`, `claude-hook-session-owner`, `pipeline-state-plan-approval-core` and others call it directly), so the memo sits there; the custody memo is unchanged.

Key: the physical start path plus `GIT_CEILING_DIRECTORIES`. A hit returns a copy (a caller that changes the rows cannot change the memo). **The memo is dropped, never served, when:**

1. the caller passes `options.fresh === true` (the inspection is read again and the memo refreshed), or injects its own `spawn` or `env` (a test or a probe sees the real calls; such a call neither reads nor writes the memo);
2. this process runs through `runGit` any git command that is not on the read-only list (`rev-parse status cat-file show ls-files ls-tree diff log for-each-ref merge-base show-ref rev-list describe`, `worktree list`): every worktree add, remove, prune, move, repair, lock, checkout, commit or config write clears the whole memo before it runs. `forgetRepositoryInspections()` is exported for a caller that changes the repository some other way;
3. a file git reads for the answer differs from what the memo saw. Checked on EVERY hit, a few `lstat` and small reads against three spawns: the identity of `config`, `packed-refs` and `worktrees/`; for every registered linked worktree its `gitdir`, `commondir` and `locked` text; the text of the primary HEAD and of every linked HEAD and of the loose ref each names; the identity of every listed worktree path; the `.git`/`HEAD` entries of every directory from the start up to the primary root (a repository created below a memoized start changes git's upward search); and that the common directory and primary root are still the physical directories seen. This covers a change by another process, a commit (the rows carry each worktree's HEAD and branch) and a registry heal that changed the worktree set. A heal that only writes under `agent-pipeline/` of the common directory changes nothing the inspection reports, so it needs no drop;
4. anything is unreadable, unexpected or outside the primary root: no memo is stored, and a stored one that cannot be re-checked is dropped (fail closed: inspect again).

Not done: a hook is not told when a registry heal runs (the heal paths are outside this write scope); rule 3 is what covers it.

### Queue prepared once (item 2)

The guard's `prepareGovernedItemQueue` result is kept and passed as `preparedQueue`. `prepareNativeGoldfishHostState` uses it only when the same physical root, the same candidate commit and tree, the same item delivery briefing (digest) and the same write scope as the prompt's binding hold and the result is a `required` queue; any mismatch, a malformed argument or a non-`required` result prepares again (fail closed). The reused result carries no `written`: the row's restore belongs to the caller that wrote it (the guard's exit hook), which rolls back exactly once as before. A second preparation would also have published a fresh inode of the unchanged queue.

### Liveness in one process (item 3)

`dispatch-record-liveness.mjs --root R --second-writer <ids> --scope-overlap stdin`: the second-writer verdict is written first; when it refuses (exit 2) the run ends with 2 and the scope-overlap check does not run (the old guard killed the child it had already started); otherwise the scope-overlap verdict follows and its exit code is the run's. stderr is the concatenation of the two old runs in the old order. Both modes alone are unchanged. The guard starts one process (timeout 60 s, the sum of the two 30 s bounds, one process) and, when it ended without output and not with 0 or 2, writes both unjudged advisories (the two texts and their order unchanged; before, a partial print of one of the two processes suppressed only its own text). Read-only and fail-open as before.

## Measurement (Linux, WSL; the fixture of C71-I's `HOOK_PHASE_COST_REPORT`)

| | Before | After |
|---|---|---|
| Guard, repository inspections (`--show-object-format` rows from the lifecycle support) | 42 | 3 (governance scope, the one liveness process, the session owner) |
| Guard, `worktree list` of the lifecycle support | 42 | 3 |
| Guard, git calls started in the native preparation's own queue preparation | 54 | 0 |
| Guard, liveness processes | 2 | 1 |
| Guard, spawns in all (git) | 218 (216) | 69 (68) |
| Guard, wall time to `prepare-done` (process ms, one run each) | 1619 | 1395 and 1329 (two runs) |
| Unmarked SubagentStop, inspections | 2 | 1 |
| Unmarked SubagentStop, spawns | 8 | 5 |

The wall time is a fraction of the Windows one (ADR-0127: medians 38 s and 28 s; a spawn costs several times more there); the counts carry over. Not re-counted: the committing stop (39 inspections before): it runs the same `discoverRepository`, but only the unmarked stop has a count assertion; the pin suite `claude-background-goldfish-is-host-committed-at-subagent-stop` (19 of 19) exercises the committing one end to end.

## Tests

`lib/hook-phase-cost.test.mjs` (now 10 cases, registered as `hook-phase-cost-tests`; it uses `node:test` `test()`, no case registry of its own):

- `HPC3` (changed on purpose, justification: it pinned C71-I's two-process design, "two children, the second starts before the first exits"; this slice replaces that design, so the case now pins what it protected and the new count): one liveness process, started asynchronously, carrying `--second-writer` before `--scope-overlap`.
- `HPC6` (one assertion added, none weakened): an unmarked stop inspects the repository at most once.
- `HPC7`: at most 4 repository inspections and 4 lifecycle `worktree list` calls per guard run (was 42).
- `HPC8`: no git call starts at the native preparation's own `prepareGovernedItemQueue(` line, while the probe sees the guard's.
- `HPC10`: the memo in a real child process with a spawn log: first inspection 1, repeats 0, `fresh` 1, a worktree added by another process 1 and seen, added and removed through `runGit` 1 each and seen, a commit 1 and the row's HEAD follows, the caller's copy does not change the memo.
- `HPC11`: the combined liveness run gives the stderr and exit code of the two single runs in the old order, for an overlap (2), a disjoint set (0) and unusable input (0), and a malformed value stays an advisory.
- `NGHSI2A` in `native-goldfish-host-state.test.mjs` (suite `native-goldfish-host-state-tests`, case id added; the case-completion row `harness/config/verify-case-completion-augmentations.v1.json` needs `NGHSI2A` listed, that file is outside this write scope): a bound prepared queue leaves the queue file's inode alone; another candidate, item delivery, write scope, root, a non-`required` result and a malformed argument each prepare again and record the same delivery.

RED, before any production edit (clone, `test-in.mjs`, exit 1, tests 10 pass 4 fail 6; each on a count assertion): HPC3 "the guard starts 2 liveness processes, expected one"; HPC6 "a stop inspects the repository at most once, inspected 2 times"; HPC7 "the guard inspected the repository 42 times, expected at most 4"; HPC8 "the native preparation prepared the queue again (54 git calls)"; HPC10 "the first inspection reads the repository, a repeat is answered from the memo: actual [1,2,1], expected [1,0,0]"; HPC11 "--scope-overlap takes exactly the value stdin and cannot be combined" (the combined run was refused). `NGHSI2A` was written after the production edit (it needs the new argument) and passes only with it.

## Finalizer suite: red in the slice clone because of the CLONE's stale `project/pipeline.yaml`, not because of this patch

Result with the two critic lines temporarily set to the integration clone's values (slice clone with the patch, `test-in.mjs --test-timeout=900000`): `native-goldfish-host-finalizer.test.mjs` tests 91, pass 91, fail 0, exit 0 (base clone: 91 of 91). The temporary change was reverted; the slice clone is clean at its committed HEAD. In a checkout whose `project/pipeline.yaml` is current the suite is green with the patch. Final bytes (slice clone HEAD, clean): `hook-phase-cost.test.mjs` 10 of 10, `native-goldfish-host-state.test.mjs` 98 of 98 (with NGHSI2A), `native-goldfish-host-finalizer.test.mjs` 91 of 91 (with the temporary manifest correction above), check test 2 of 2; `claude-background-goldfish-is-host-committed-at-subagent-stop` 19 of 19 ran before the last size-only trim of `worktree-lifecycle-support.mjs`, which the state and finalizer runs cover on the final bytes.

Cause (measured): the slice clone's tracked `project/pipeline.yaml` (blob at the base commit) has `critic: model: opus / effort: medium`, while the integration clone's working copy has `critic: model: sonnet-5 / effort: high`, which is what the projection of `pipeline.user.yaml` expects (`dbg` script: expected line 97 `sonnet-5` against manifest `opus`). With the stale manifest the clone root's governance state is `unverifiable-active`, and `itemFixture` (fixture root below the clone's own `scratch/`, resolved to the enclosing clone) fails in `applyDecision` with `GS-ACTIVE-UNVERIFIABLE`. With the two critic lines changed in the slice clone (temporary, reverted, not part of the patch) the root observes `active` and the suite passes the 35-second point it failed at before. The patch changes neither file. This is the "stale registry hash" family the briefing named for the finalizer and state suites; the integration clone carries an uncommitted correction. Earlier text of this section, kept for the record:

### (earlier text) `lib/native-goldfish-host-finalizer.test.mjs` is red in the slice clone and green at the base

Base clone (64d0955a0, `test-in.mjs --test-timeout=600000`): tests 91, pass 91, fail 0, exit 0. Slice clone (same file, with and WITHOUT the inspection memo, which was switched off for one run): file-level failure after about 35 s, `Error: GS-ACTIVE-UNVERIFIABLE` from `governance-scope.mjs:323` (`applyDecision`) called by `itemFixture` (`native-goldfish-host-finalizer.test.mjs:183`); the fixture root is an empty directory below the clone's own `scratch/`, so governance resolves it to the ENCLOSING clone, and the clone root's own state is `unverifiable-active` in the slice clone and `active` at the base (a script that calls `createGovernanceScopeController().observe` on each clone root printed exactly that; both have the same `RUNNER_PROFILES_V3_REGISTRY_SHA256`; kind `legacy-v3-owned-projection` in both: the clone's `project/pipeline.yaml` is compared with the projection of `pipeline.user.yaml`). Bisect so far: not the memo, not the `harness/verify-suites.json` entry (removed for one run, still `unverifiable-active`). Not yet bisected: which of the other changed files the projection or the manifest depends on (the clone's tracked bytes of `project/pipeline.yaml` and `pipeline.user.yaml` are identical to the base). Next step: restore each of the five production files from the base one at a time and rerun the 2-second observe script; the file that flips the state back to `active` is the dependency, and the patch must then not change it or the change must be made in a way that keeps the projection equal. The other targeted suites below are green or red-at-base.

## Not changed / not proven

- `worktree-lifecycle-custody.mjs` (its own topology memo), `governance-scope.mjs`, the registry heal paths, `po-gate-authority-read.mjs` (its own `worktree list`, 8 of the guard's remaining spawns) and `pipeline-state-plan-approval-core.mjs` (repeated reads) are outside the write scope and untouched.
- The memo is per process: a guard run is one process, so the first inspection of every hook run is still read. Between the discovery and the witness read (both synchronous in one process) another process could change the repository; the next hit would then see the changed files.
- No Windows measurement; the Linux wall times are one run each. The 42 to 3 reduction was measured on the guard fixture, not on a Windows hook.
- The committing stop is not re-counted (see Measurement).
- No full Verify run. `hooks/guard-dispatch.test.mjs` has 26 failing cases (GD01..GD04, GD06..GD08, GD24, GD25, GD30, GD49..GD52, GD55..GD61, GD75, GD91..GD94) with `DISPATCH-ROUTING-SOURCE-FALLBACK` / missing Critic route, identical ids and counts (69 of 95) on the base clone, so red at the base (C71-F4's routing area), not caused here.
