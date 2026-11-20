# w473 - the lib files that import the guard-dispatch hooks stop doing so (candidate 33, slice C33-L2DP1, plan B.4 row "hooks-to-lib: guard-dispatch-budget (4), guard-dispatch (1)")

Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

targeted delivery: blocked (checkpoint). The `guard-dispatch-budget.mjs` half is done and measured. The `guard-dispatch.mjs` half is NOT done:
the fixed extractor refuses that file, and the briefing names that as a stop condition (see "Open 1"). One case of the check file (case 5) is red
for exactly that reason and stays red until the second half lands.

## What

Base `56cac5ed3` (chain L not applied in the real repository). One new file, one hook residue, one repointed importer.

| Piece | Where | Lines |
|---|---|---|
| New `plugins/pipeline-core/lib/guard-dispatch-budget-core.mjs` | the closure of `readOwnedDispatchBudgetLaunchObservation` | 272 |
| `plugins/pipeline-core/hooks/guard-dispatch-budget.mjs` | the moved ranges are gone; one import line and one re-export line added | 2,251 -> 1,993 |
| `plugins/pipeline-core/lib/dispatch-budget-launch-observation.mjs` | import path `../hooks/guard-dispatch-budget.mjs` -> `./guard-dispatch-budget-core.mjs` | 1 line |

Moved byte-identically (base line numbers of the hook): 451-473 `resolveGitCommonDir`; 1645-1696 `dispatchBudgetCallerIdentity` with its doc comment;
1769-1797 `normalizedAgentType`, `resolveParentDispatchToolUseId`; 1991-2127 the CRT035 owner registry (`launchOwners`, `activeUnitLaunchOwner`), the
`launch*` snapshot helpers and `readOwnedDispatchBudgetLaunchObservation`; 2135-2148 `launchSync`, `launchActivate`. The only changes inside the
moved text are a leading `export ` on the names the hook residue still uses (below). The hook imports from the new file and re-exports the three
names it exported before that live there (`readOwnedDispatchBudgetLaunchObservation`, `resolveGitCommonDir`, `resolveParentDispatchToolUseId`).

Why this set and not just the one function: `readOwnedDispatchBudgetLaunchObservation` reads the private registry `launchOwners` and the
`activeUnitLaunchOwner` binding through `launchCurrent`, and calls `resolveParentDispatchToolUseId`, `dispatchBudgetCallerIdentity`,
`resolveGitCommonDir` and the snapshot helpers. `activeUnitLaunchOwner` is a reassigned `let`: its reader (`launchCurrent`) and its writer
(`launchActivate`) must live in one module, so the writer moved too. `createControlledDispatchBudgetLaunchOwner` stays in the hook (it calls
`evaluateDispatchBudgetGuard`); it now imports the registry and the helpers it uses.

## Why

Plan B.4: non-test lib files import hook code, which inverts the layering (lib must not import hooks). After the move
`lib/dispatch-budget-launch-observation.mjs` imports only a lib file. The new file imports `./dispatch-budget-binding.mjs`,
`./dispatch-budget-core.mjs` and node built-ins; neither lib file imports it back, so there is no cycle.

## Newly importable names (risk for the Coordinator to decide; not a behaviour change)

The registry the hook marked "ownership is private to the guard" is now an export of a lib module, because the residue of the hook has to reach it.
Newly exported from `lib/guard-dispatch-budget-core.mjs` (all were module-private in the hook before; none is re-exported from the hook, so the
hook's own surface is unchanged): `launchOwners` (the WeakMap), `launchActivate`, `launchSync`, `launchError`, `launchFailure`, `launchHash`,
`launchCanonical`, `launchExact`, `launchPhysical`, `launchDirectoryIdentity`, `launchSame`, `launchRead`, `launchLockAbsent`, `launchSnapshot`,
`dispatchBudgetCallerIdentity`, `normalizedAgentType`. Anything that can import the lib file can now call `launchOwners.set` or `launchActivate`;
before, only code inside the hook file could. No test or harness file names `launchOwners`, `CRT035` or `activeUnitLaunchOwner` (rg over `plugins/pipeline-core`
and `harness`, only the hook itself matched). If the privacy is a requirement, the alternative is to leave the registry and its writer in the hook and give
the lib file a function-argument seam, which is a rewrite and is not byte-identical; that is a design decision, not made here.

## Proof (build clone, base `56cac5ed3`)

- Export surface, base versus result, each module in its own node process (names, typeof, function name, length, SHA-256 of the function source text,
  SHA-256 of the serialised value for constants), throwaway script in scratch: `hooks/guard-dispatch.mjs` 24 exports, `hooks/guard-dispatch-budget.mjs` 25,
  `lib/dispatch-briefing-route-record.mjs` 2, `lib/dispatch-budget-launch-observation.mjs` 1, and the three `lib/guard` importers of the budget hook
  `bootstrap-receipt.mjs` 3, `denial-telemetry.mjs` 4, `dispatch-record-lane.mjs` 16. Output: `OK` for all seven (`missing=[] extra=[] different=[]`) and the last
  line `ALL SURFACES IDENTICAL`. This covers only the names the hook exports (three of the moved declarations: `resolveGitCommonDir`,
  `resolveParentDispatchToolUseId`, `readOwnedDispatchBudgetLaunchObservation`).
- Byte identity of EVERY moved declaration, computed from the saved patch alone (throwaway script `verify-move`, scratch): of 252 non-blank lines removed from
  the hook, 249 were found in order in the new file (16 of them only after dropping a leading `export `) and the other 3 are the three lines that were already
  `export function ...` in the base (`resolveGitCommonDir`, `resolveParentDispatchToolUseId`, `readOwnedDispatchBudgetLaunchObservation`; the script only strips
  `export ` on the new-file side), each present unchanged in the new file, so 252 of 252. The hook's only added lines: 2 (the import line and the re-export line). New-file
  non-blank lines with no removed counterpart: 14 = 5 comment lines + 6 import lines (the header) + the 3 export lines above. The rg after the change finds no remaining
  reference in the hook to the moved private names `launchIdentity`, `launchCurrent` or `activeUnitLaunchOwner` (no hit), so no call-time `ReferenceError`
  from a name that moved without being imported.
- The bridge is exercised by suites: `readDispatchBudgetLaunchObservation` (the repointed `lib/dispatch-budget-launch-observation.mjs`) is called by
  `scripts/critic-dispatch-preflight.mjs:1033`, `scripts/critic-packet-preflight.mjs:488`, `scripts/session-critic-finalizer.mjs:1118` and
  `lib/critic-course-admission.mjs:1205`; `scripts/critic-dispatch-preflight.test.mjs` (125/125, green) runs the first. No suite calls
  `createControlledDispatchBudgetLaunchOwner` (rg: the name occurs only in the hook), so the registry write side (`launchOwners.set`, `launchActivate`) across the hook /
  lib-file seam is evidenced statically only (see "Not proven").
- Boundary check on the clone (`architecture-boundary-check.mjs --root <clone> --json`, field `counts`): before `sourceFiles 2437, violations 123, excepted 26`,
  after `sourceFiles 2438, violations 122, excepted 27`. Neither count went up in the violations column; the entry behind the shift between `violations` and `excepted`
  was not identified.
- rg after the change, non-test files under `lib/` that import `hooks/guard-dispatch(-budget).mjs`: `lib/guard/bootstrap-receipt.mjs:6`, `lib/guard/denial-telemetry.mjs:9`,
  `lib/guard/dispatch-record-lane.mjs:13` (all three the budget hook) and `lib/dispatch-briefing-route-record.mjs:30` (`guard-dispatch.mjs`, Open 1). The other
  files the briefing lists (`dispatch-budget-notice`, `parallel-reminder`, `dispatch-policy`, `worktree-count-check`, `dispatch-model-exception`) only name a hook in a
  comment; none imports it, and none is changed.
- The new file imports no `scripts/` or `hooks/` path (the check file's case 4 asserts it on the added lines).

## R1 entries to remove (coordinator's job; case R1 of `scripts/architecture-boundary-check.test.mjs`)

Measured by running that suite in the clone with the patch: 55 of 56 pass, R1 fails with "no longer import scripts/ or hooks/ (delete them from
LIB_INVERSION_OFFENDERS): dispatch-budget-launch-observation.mjs". That is the only entry; no file is newly added to the offenders.

## Kernel list entries needed (coordinator's job; not a stop condition)

`lib/guard-maintenance-window-kernel-closure.test.mjs` (run directly with `node --test`): 0 violations at the base (`test-in.mjs`, 1 pass), 2 with the patch,
both about the one new file (the other ten cases pass):

1. `plugins/pipeline-core/lib/guard-dispatch-budget-core.mjs` (imported by the kernel files `hooks/guard-dispatch-budget.mjs` and
   `lib/dispatch-budget-launch-observation.mjs`; it must join `NEVER_LIFTABLE_KERNEL_PATHS` in `lib/guard-maintenance-window.mjs` and be named in
   `docs/guard-maintenance-window-threat-model.md`, case GMWKC03).

## Pins that need an update

No pin is red. No test reads either hook as text (`rg` for a `readFileSync` of the hook paths in the `*.test.mjs` files of `plugins/pipeline-core` and `harness`: only
`hooks.json` and a suite file are read). One reason string is now stale, not a pin: `hooks/guard-gate-strength.test.mjs:804` (protected TP-6, `GST33_ACCEPTED_EXCEPTIONS`)
says `lib/dispatch-budget-launch-observation.mjs` "reaches hooks/guard-dispatch-budget.mjs"; after the move it reaches `lib/guard-dispatch-budget-core.mjs` instead. The walk skips
the exception by its path, which is unchanged, so GST33 stays green (`hooks/guard-gate-strength.test.mjs` 1/1, `scripts/critic-dispatch-preflight.test.mjs` D216A, in the green run above);
the one-line change for a later pass is that reason text only. The four hand-kept fixture lists (`lib/scoped-verify-registration.test.mjs`, `lib/windows-assurance-verify-registration.test.mjs`,
`harness/scripts/check-verify-suite-registration.test.mjs`, `lib/project-onboarding-v3.test.mjs` SECGATE-2) name the project-authority closure; the new file is
not in that closure and none was run or changed.

## Open (the briefed stop "the extractor cannot lex a file", section 5 of the briefing: `hooks/guard-dispatch.mjs`)

1. `guard-split-map.mjs list --source plugins/pipeline-core/hooks/guard-dispatch.mjs --base <sha>` exits 2 with
   `two top-level units share a line (offset 11572)`. Line 147 of that file holds three `const` declarations on one line (`SLICE_QUEUE_SCRIPT`,
   `LIVENESS_SCRIPT`, `BRIEFING_GENERATOR_SCRIPT`); it is the likely cause (the offset was not byte-confirmed). `list` on the budget hook worked. The briefing's stop
   condition and plan D.2 say a lexing failure is a stop, not a reason to hand-copy, so the `guard-dispatch.mjs` half was not cut.
   Ready-made cut for the successor (not applied): base lines 300-393 of `hooks/guard-dispatch.mjs` (the briefing-route block: `BRIEFING_ROUTE_SCHEMA`,
   `BRIEFING_ROUTE_ID`, `BRIEFING_ROUTE_DIGEST`, `BRIEFING_ROUTE_MAX_BYTES`, `canonicalBriefing`, `briefingSha256`, `briefingRoutePath`, `BRIEFING_ROUTE_ORIGIN_ADMISSION`,
   `buildBriefingRoute`, `evaluateBriefingRoute`) into the new `lib/guard-dispatch-core.mjs` (no such file exists). It needs `createHash` (`node:crypto`), `lstatSync`,
   `readFileSync` (`node:fs`), `join` (`node:path`) and `parseDispatchSlice` from `./dispatch-policy.mjs` (which imports no hook). The hook residue still uses
   `BRIEFING_ROUTE_ID` (lines 432) and `BRIEFING_ROUTE_MAX_BYTES` (line 511), so those two gain `export`; the hook imports the block and re-exports the seven names
   it exported (`BRIEFING_ROUTE_SCHEMA`, `canonicalBriefing`, `briefingSha256`, `briefingRoutePath`, `BRIEFING_ROUTE_ORIGIN_ADMISSION`, `buildBriefingRoute`,
   `evaluateBriefingRoute`). `lib/dispatch-briefing-route-record.mjs` then imports `./guard-dispatch-core.mjs`; that also removes the existing import cycle
   `guard-dispatch.mjs` <-> `dispatch-briefing-route-record.mjs`. The new file would be a further kernel-list entry (the hook is a kernel file).
2. Three importers of the budget hook stay, because they are directly under `lib/guard/` (protected source, `PB-GUARD-HOOKS`) and outside this slice's write list:
   `lib/guard/bootstrap-receipt.mjs:6` (`resolveGitCommonDir`, `subagentIdentity`), `lib/guard/denial-telemetry.mjs:9` and `lib/guard/dispatch-record-lane.mjs:13`
   (`resolveGitCommonDir`). `resolveGitCommonDir` now lives in `lib/guard-dispatch-budget-core.mjs`, so the exact change for a protected-source session is the one import
   line of each file: `from "../../hooks/guard-dispatch-budget.mjs"` -> `from "../guard-dispatch-budget-core.mjs"` (for `bootstrap-receipt.mjs` only the
   `resolveGitCommonDir` name; `subagentIdentity` was not moved and stays an import of the hook until it is). `subagentIdentity` was not moved: the two R1 files do not use it.
3. Verify, Critic review and PO acceptance are not run.

## Not changed

No export name, signature or behaviour of either hook; no map, boundary policy, fitness model, `harness/` file or test file; `lib/guard-maintenance-window.mjs` and the
threat-model document (the Coordinator's kernel-list job); `withCurrentDispatchBudgetLaunchContext` (a constant refusal, does not use the moved block beyond
`launchFailure`) and `createControlledDispatchBudgetLaunchOwner` stay in the hook; `subagentIdentity`, `GUARD_PLUGIN_ROOT` and the evaluator stay. Unused names left in the hook's
import lines (for example `classifyDispatchBudgetCaller`) are not pruned, to keep the diff to the move.

## Deviations from the briefing (explicit)

1. Only the budget half was delivered (Open 1).
2. The cut itself was done with a throwaway line-range script (scratch, not delivered) that reads the base blob, asserts the first line of each range, and writes the new
   file and the hook residue; the extractor was used for `list` only (it lists the budget hook). No `extract`/`check`/`graph` map was built.
3. Kernel closure: 0 violations at the base as briefed; 2 with the patch.

## Route of the hook hunk

Neither `hooks/guard-dispatch-budget.mjs` nor `hooks/guard-dispatch.mjs` matches `PB-GUARD-HOOKS` in `plugins/pipeline-core/protected-baseline.json` (that pattern names
guard-testpath, guard-git, guard-lifecycle-ready, guard-gate-strength, guard-devplan and `lib/guard/[^/]+.mjs`); both are entries of `NEVER_LIFTABLE_KERNEL_PATHS`.
The new file is in no protected pattern but joins the kernel list (above).

## Not proven

Byte identity was proven from the patch text (252 of 252 removed lines present in the new file, above), not by the extractor's `check`. The registry write side
(`launchOwners.set`, `launchActivate`, `launchSync` used by `createControlledDispatchBudgetLaunchOwner` in the hook) is not executed by any suite (no suite calls that function);
the seam is evidenced by the import list, the absence of any remaining reference to `launchIdentity`, `launchCurrent`, `activeUnitLaunchOwner` in the hook, and the load of the
hook in every suite above. `lib/dispatch-budget-launch-observation.mjs` has no same-stem suite. A suite that runs the hook as a spawned process was covered through
`guard-dispatch-budget.test.mjs` (131 cases) only.

## Suites run in the clone (one at a time, `scratch/agent-out/test-in.mjs`)

Green: `hooks/guard-dispatch-budget.test.mjs` 129 pass, 2 skipped, 0 fail; `hooks/guard-dispatch-budget-checkpoint.test.mjs` 22/22;
`hooks/guard-dispatch-budget-grant-notice.test.mjs` 16/16; `scripts/installed-bootstrap-import-closure.test.mjs` 1/1; `lib/git-hook-runtime-snapshot.test.mjs` 8/8;
`hooks/guard-dispatch.test.mjs` 95/95 (it imports `resolveGitCommonDir` from the budget hook); `lib/pins/critic-cannot-complete-a-security-review-under-the-dispatch-budget-guard.test.mjs` 8/8;
`lib/pins/dispatch-budget-lock-refuses-every-subagent-call-on-windows.test.mjs` 10/10; `lib/guard/denial-telemetry.test.mjs` 14/14; `hooks/subagent-start-receipt.test.mjs` 8/8;
`scripts/critic-dispatch-preflight.test.mjs` 125/125; `hooks/guard-gate-strength.test.mjs` 1/1.

NOT run: `lib/git-hook-runtime-snapshot-fast-verify.test.mjs`, `lib/pins/git-hook-runtime-snapshots-go-stale-after-plugin-changes.test.mjs`, `hooks/guard-lifecycle-ready.test.mjs`,
`hooks/codex-pretool-guard.test.mjs`, `hooks/antigravity-pretool-guard.test.mjs`, `hooks/hook-governance-scope.test.mjs`, `hooks/guard-gate-strength.test.mjs`,
`lib/pins/critic-scratch-notes-write-is-refused-again.test.mjs`, `lib/dispatch-record-liveness.test.mjs`, the four fixture-list suites, and the rest of the importing suites.

Red, caused by this change (reported, not repaired): `scripts/architecture-boundary-check.test.mjs` 55/56 (case R1, one entry above);
`lib/guard-maintenance-window-kernel-closure.test.mjs` GMWKC01 (2 violations, both the one new file).
Check file `w473-split-dispatch-hooks-lib.check.test.mjs`: RED before the work (patch absent: 4 failing, 1 skipped, exit 1); now 4 pass, 1 red (case 5, "the two lib files that
imported a dispatch hook no longer do": `dispatch-briefing-route-record.mjs` is not in the patch, Open 1).
