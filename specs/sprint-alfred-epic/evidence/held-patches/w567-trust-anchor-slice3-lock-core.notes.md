# w567 — trust-anchor slice 3: the writer-lock cluster moves into lib/pipeline-state-authority-lock-core.mjs (candidate 33, ADR-0108, design D-B)

Stacked on the candidate 33 chain; base is clone commit 088f2fdbb (trust-anchor slice 2 on the applied chain). It does not apply to a plain checkout of main, so its check file reports the apply case as skipped.
Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.
Design: `specs/sprint-alfred-epic/plans/c33/trust-anchor-seam-design.md` (sections 4 "T18", 5 "Rules that hold for every slice", "Slice 3" and "Control slice C3"). PO decisions of 2026-11-20: option A and design D-B.

This cut is trust-anchor kernel code that no Critic has read. The control slice C3 of the design reads it next; slice 4 does not land before C3 is green. The patch is two clone commits: the move (a0c4a4a42, no optimisation, as the briefing asks) and a test-only commit (4bb8b33da) that adds the closed list of the ten bound names to the boundary suite.

## What changed

- New `lib/pipeline-state-authority-lock-core.mjs` (235 lines). It imports `node:fs`, `node:crypto`, `node:path` and three existing lib cores (`pipeline-state-core.mjs`: `projectDir`, `statePath`; `pipeline-state-plan-approval-core.mjs`: `calibrationApprovalFile`; `plan-spec-state-v2.mjs`: `sha256CanonicalJson`), nothing from `scripts/` or `hooks/`, and has no dynamic import. It holds, in the facade's order and byte for byte (the check file takes each contiguous run of removed facade lines and requires it to be one contiguous text of the core, line for line and in order, up to the `export` keyword; blank lines included):
  - the constants `CONTINUITY_LOCK_SCHEMA_ID`, `CONTINUITY_LOCK_STALE_MS`, `LOCK_TOKEN_RE`, `LEGACY_WRITER_LOCK_TOKEN` (all four exported);
  - `stateDirectory`, `continuityLockPath`, `lockRecoveryPath`, `canonicalLockRecord`, `parseLockRecord`, `replaceFdContents`, `safeUnlink`, `syncDirectory`, `publishExclusiveRecord`, the two recovery-guard functions;
  - the lock set `acquiredContinuityLockObjects`, its one writer `rememberAcquiredContinuityLock` (not exported), `acquireContinuityLock` and its one reader, `inspectOwnedContinuityStateWriterLock`. The set, the writer and the reader are in the same file; nothing in the file returns the set.
  - Exports (twelve, pinned): the four constants, `acquireContinuityLock`, `continuityLockPath`, `inspectOwnedContinuityStateWriterLock`, `parseLockRecord`, `replaceFdContents`, `safeUnlink`, `stateDirectory`, `syncDirectory`. Neither the set, nor its writer, nor `lockRecoveryPath`, `publishExclusiveRecord` or a recovery guard is exported.
- `scripts/pipeline-state.mjs` (the facade): 218 lines removed, 3 added (the import statement, the re-export statement and the changed crypto import).
  - One named import binds what the facade calls: `LEGACY_WRITER_LOCK_TOKEN`, `LOCK_TOKEN_RE`, `acquireContinuityLock`, `continuityLockPath`, `inspectOwnedContinuityStateWriterLock`, `parseLockRecord`, `replaceFdContents`, `safeUnlink`, `stateDirectory`, `syncDirectory`. One separate `export { ... } from` passes on exactly the five lock names the facade exported before: `CONTINUITY_LOCK_SCHEMA_ID` (which `harness/scripts/pipeline-state.test.mjs` imports by name, through `harness/scripts/pipeline-state.mjs`), `CONTINUITY_LOCK_STALE_MS`, `acquireContinuityLock`, `continuityLockPath`, `inspectOwnedContinuityStateWriterLock`. Both statements stand before the claim statement.
  - Stays in the facade, untouched: `retireDeadCalibrationContinuityLock`, `stateBoundContinuityReleaseWitnesses`, `continuityLockReleaseWitnessMatches`, `releaseContinuityLock`, `assertContinuityLockOwned`, `atomicWriteContinuityState`. The release path still tests the release witness before and after it reads the lock file; it now reaches `parseLockRecord` and the inspector through the import.
  - `randomUUID` leaves the facade's crypto import: its one user moved.
- Companions: a `NEVER_LIFTABLE_KERNEL_PATHS` entry in `lib/guard-maintenance-window.mjs` and one named clause in `docs/guard-maintenance-window-threat-model.md`; the file in the row `state-push-challenge` of `lib/session-authority-registry.mjs` (producer id, kinds and namespace ids unchanged, so an existing catalogue is rebound, not replaced); the second hand-kept source list of `lib/onboarding-continuity.mjs` (the controlled lock exercises `APLOCK003` to `APLOCK008` use the inspector). No dynamic import was added, so `DYNAMIC_IMPORT_EDGES` is untouched.
- `scripts/architecture-boundary-check.test.mjs`: see the next section.

## The cases

- RED first: the three changed or new cases (N3 with the lock set's new home, the new source case, the new run-time case) were run against the original code before the first production edit and all three failed (`evidence/C33-TA-S3-red-evidence.txt`).
- New source case "the writer-lock cluster stands in the lock core": a pure function over source text (as `seamSourceFindings` is for slices 1 and 2). It pins the lock core's imports (lib/ or `node:` only), the absence of a dynamic import, the closed export list, the lock set named exactly three times (declaration, one `add` inside the writer, one `has` inside the inspector), the writer unexported and named exactly three times, no function returning the set, no moved name declared in the facade, the facade's closed list of five re-exports, a named-import-only rule for every statement of the facade that names the lock core, and that no other non-test file of the plugin names `rememberAcquiredContinuityLock`. It also pins the ten names the facade binds from the lock core as a closed list (so the carve-out in the N2 source function weakens nothing: the lock core's import is judged by this rule instead). Eleven mutated texts must each be reported.
- New run-time case "the lock core is the one home of the lock set at run time": in a child process, the lock core's export list; the five passed-on names are the core's own function and constant objects for the canonical facade and for a query-spelled second instance; a lock acquired through the facade is known to the core's inspector (frozen fact, path equals `continuityLockPath`), a copy of it is not, and the facade's `releaseContinuityLock` still releases it; a lock acquired through the second facade instance is known to the same set.
- N3: the declared home of `acquiredContinuityLockObjects` is now the lock core (the old location of moved code).
- N2 (source): `seamSourceFindings` skips the lock core's import, because that statement is judged by the lock core rule above; the closed lists of the owner slot and owner core names are unchanged. N2 (import order): the lock core joins the import orders (seven instead of six), so one process loads the lock core first.
- N4 needs no edit: it reads the owner files from the directory and the registry row, and is green with the new entry.

## Tests re-pointed

All in `scripts/architecture-boundary-check.test.mjs`, none weakened: the home of the lock set in the N3 table, the skip in `seamSourceFindings`, the extra import order, and the new `lock` entry of the file table. No other pin or text-reading test failed in the targeted suites. `harness/scripts/pipeline-state.test.mjs` and `harness/verify-suites.json` were not edited.

## Not changed

- The release side, the ownership assertion, the atomic State write and the dead-lock retirement (they stay in the facade), the companion write, the write and the push (slices 4 and 5); the owner core, the owner slot and the port (no method added, no callback registered).
- The first hand-kept source list of `lib/onboarding-continuity.mjs` (the controlled AFK exercise). The design and the briefing name the second list only. See "Not proven".
- `LIB_INVERSION_OFFENDERS` (the lock core is no offender, and it frees none). `lib/review-admission-read.mjs` (it does not name the facade). The human-guard override identity files, `protected-baseline.json`, `harness/verify-suites.json`, `harness/scripts/pipeline-state.test.mjs`, and every other protected test.
- No optimisation, no renamed export, error code or message, no second copy of a function or constant, no setter or holder seam. No boundary-policy exception and no ratchet. The facade shrinks by 215 lines; `lib/guard-maintenance-window.mjs` grows by 2.

## Deviations from the design, for C3 and the Coordinator to decide

1. Three helpers the briefing did not list moved with the cluster because `publishExclusiveRecord` uses them and a second copy is forbidden: `canonicalLockRecord` (only used there; private), `replaceFdContents` and `syncDirectory` (the facade's atomic State write and many other facade sites still call them, so they are exported and imported back). `stateDirectory`, `safeUnlink` and `parseLockRecord` are exported for the same reason (facade callers). The alternative is to place the two shared file helpers in `lib/pipeline-state-core.mjs`, which is outside this briefing's file list.
2. The lock core exports constants (four) as well as functions. The N2 rule that "a seam module publishes function declarations only" was written for the owner slot and the owner core, which sit in an import cycle with the facade. The lock core is not subject to it; see "Not proven" for the cycle.

## Not proven

- The import graph. The lock core imports `pipeline-state-plan-approval-core.mjs` (for `calibrationApprovalFile`), which imports `onboarding-continuity.mjs`, which imports the facade, which imports the lock core. The same cycle existed through the facade's own import of the plan-approval core; it is now also reachable with the lock core as the first module loaded. The four exported constants have a dead zone while such a cycle evaluates. No module reads them at load (the facade and the inspector use them inside function bodies), and the N2 import-order case loads the lock core first in one of its seven orders, and is green. It is a reading and one measured order, not a proof for every future importer.
- The first hand-kept source list (the controlled AFK exercise) was left as the design says. That exercise starts State commands, which acquire the lock through code that now lives in the lock core, so the lock core's bytes are not in that exercise's source digest. Design rule 5 of the companion set ("the file holds code those exercises run") arguably covers it; slice 2 made that call for the owner core. Whether to add the lock core to the first list is a decision for C3.
- No test shows that no path outside the facade obtains a lock object that the set remembers: the closed export list and the source count show names, not reachability. `acquireContinuityLock` is, as before, an exported minter; its callers are unchanged. `deps` callbacks (`ownerNonce`, `nowMs`, `ownerPid`) are used as before.
- The rebind of an existing catalogue after the row change was not run against a live catalogue.
- Nothing was run on a live Claude Code, Codex or Antigravity session, and not on native Windows.
- The heavy e2e and native-host suites were not run by this dispatch; the Coordinator runs them on the integrated stack.
- The check file is a new test file and needs registration in the Verify suite list.
- Suite results are listed in the dispatch report, not here.
