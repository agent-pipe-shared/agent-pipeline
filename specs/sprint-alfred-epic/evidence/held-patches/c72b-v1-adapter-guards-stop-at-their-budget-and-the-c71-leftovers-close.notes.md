# c72b V1 — an in-process adapter guard is told to stop when its budget runs out, and the GP ssh cases run on Windows

Apply order: candidate 72 applied, then the C72b guard-run fix, then this patch (it is a delta on both and does not apply to the unpatched checkout). Source: audit gap D3 (C71 leftovers).
Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it does

- `lib/adapter-guard-evaluate.mjs` `runAdapterGuard`: before this change the budget race only stopped WAITING for an asynchronous in-process guard; the body kept running and could still write a file after the adapter had answered ETIMEDOUT.
  The body is now handed an `AbortSignal` (`ctx.signal`) that is aborted, with the ETIMEDOUT error as its reason, the moment the budget runs out (timer expiry, or a synchronous body that returned late).
  `evaluatorGuard` and `evaluatorGuardOwnScope` (nine of the twelve `IN_PROCESS` entries) forward it in the `ctx` of `evaluatePreToolUse`. The visible behaviour stays: status null, `error.code` ETIMEDOUT, the process streams restored. A run inside its budget is never aborted.
- `lib/adapter-guard-evaluate.test.mjs`, five `C72B-BUDGET` cases: for both evaluator wrappers, a fixture guard that checks the signal after its await and one that hands the signal to its awaited timer write nothing after the budget; plus one case on the signal itself (live and not aborted inside the budget, aborted with ETIMEDOUT after it).
  RED against the original code (5 of 5 fail on the missing behaviour), GREEN after.
- GP-SSH-ENV and GP-CHILD-ENV (and the two per-adapter GP-SSH-ENV cases): the fake ssh gets an `ssh.cmd` beside the POSIX file (the mechanism of `hooks/guard-push.test.mjs`; `authenticatedSshAccount` starts ssh through the shell on win32), so the cases run on Windows and none is skipped.
  `gpEnv` now replaces the PATH key whatever its case (Windows spells it `Path`; a second `PATH` key leaves the child's lookup order undefined). GP-SPAWN-ENV is a source pin that writes no fake binary, so it was never POSIX-only and is unchanged.
- Case completion (item c): `adapter-guard-evaluate.test.mjs` does not import or call `registerTestCaseCompletion`, and the checker does not classify it as a vulnerable suite (many `node:test` cases), so it needs no row. `node harness/scripts/check-verify-case-completion.mjs --root <clone>` is valid without one
  (393 entries). `harness/config/verify-case-completion.v1.json` is left as it is.

## Checks

- `adapter-guard-evaluate.test.mjs`: 78 of 78 pass, including the five new cases. `codex-pretool-guard.test.mjs` and `antigravity-pretool-guard.test.mjs` run alone (results in the dispatch report).

## Not changed / not proven

- Follow-up outside the write scope: the guards themselves do not read `ctx.signal` yet, so until they do a real guard that outlasts its budget still finishes its body; the helper's side of the contract is complete and pinned with fixture guards. The exact places (`ctx.signal?.aborted`, then return without writing), measured on the evaluator path:
  - `hooks/guard-git.mjs`: after the await at line 826 (before `applyHeldGitAuthor`) and after the await at line 844 (`admitSignedPush`, before its ledger writes).
  - `hooks/guard-gate-strength.mjs`: after the awaits at lines 254/256 before the `appendHumanGovernanceDecision` at 277, after 309/311 before `appendConsumedHumanGovernanceDecision` at 321, and before the ledger appends at 512 and 526.
  - `hooks/guard-dispatch.mjs`: after the await at line 437 and after the guard body at 765, before the exit hooks at 767 and 776.
  - `hooks/guard-git-support.mjs`: after the dynamic import at line 305, before the recorded-push authorization it loads.
  - `guard-testpath`, `guard-devplan`, `guard-el01-tripwire`, `guard-onboarding-consent-lock`, `guard-worktree-isolation` and `guard-push` have no await inside their evaluator (their `await` lines are the direct entry), so there is nothing to check there.
- The three guards that do not use the evaluator wrappers (`guard-handover-size`, `guard-slicing`, `guard-lifecycle-ready` `main`) are synchronous (the awaits of `guard-lifecycle-ready.mjs` belong to its separate Controller entry, not to `main`): they cannot be interrupted and run to their end; their budget is still only checked when they return.
- Item (b) was not shown RED, and the Windows run of the GP cases was not made here (Linux host); the shim follows the proven `guard-push.test.mjs` mechanism. Item (c) changed nothing, so it has no RED either.
- The full Verify run was not made.
