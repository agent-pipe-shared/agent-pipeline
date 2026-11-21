# w566 — trust-anchor slice 2: the owner core is born with the invocation cell and the calibration witness (candidate 33, ADR-0108, design D-B)

Stacked on the candidate 33 chain; base is clone commit faa117309 (trust-anchor slice 1 on the applied chain). It does not apply to a plain checkout of main, so its check file reports the apply case as skipped.
Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.
Design: `specs/sprint-alfred-epic/plans/c33/trust-anchor-seam-design.md` (sections 1.2, 3, 4, 5 "Slice 2" and "Control slice C2", 7). PO decisions of 2026-11-20: option A and design D-B.

This cut is trust-anchor kernel code that no Critic has read. The control slice C2 of the design reads it next; slice 3 does not land before C2 is green.

The patch spans two clone commits: the move (10d47fae9) and a separate optimisation commit (14e19335a) that only tidies lines this slice itself wrote or changed. The numbers below name which commit they describe.

## What changed (the move)

- New `lib/pipeline-state-authority-core.mjs` (53 lines in the move, 50 after the optimisation). It imports one name, `isStateAuthorityOwnerKey`, from the owner slot and nothing else. It holds three private bindings: the invocation cell `stateAuthorityInvocation`, the map `validatedCalibrationSourceWitnesses` and the opened port. It exports exactly two function declarations:
  - `inspectValidatedCalibrationSourceWitness(witness)`, moved from the facade byte for byte together with the two declarations above it (ten lines, same order; the check file compares them);
  - `openStateAuthorityOwnerPort(key)`: a value for which `isStateAuthorityOwnerKey` is false is refused with `PS-AUTHORITY-OWNER-FOREIGN` (an `Error` named `StateAuthorityOwnerError` with the fixed reason of that code). The port object is created at the first admitted open, never while the module loads; the same key gets the same frozen object again. Its method list is closed: `current()` answers the cell, `install(frame)` assigns it, `bindCalibrationWitness(witness, fact)` and `dropCalibrationWitness(witness)` are the `set` and the `delete` of the witness map. `install` and the two witness methods answer nothing, so no method hands out the map.
- `scripts/pipeline-state.mjs` (the facade), 48 lines added and 44 removed in the move (46 and 44 after the optimisation):
  - one import (`openStateAuthorityOwnerPort`) and one re-export (`inspectValidatedCalibrationSourceWitness`), both before the claim statement;
  - one unexported function `stateAuthorityPort()` directly after the claim. It opens the port with the claimed key at each use and returns it; the facade keeps the port in no variable. After a refused claim it throws `PS-AUTHORITY-OWNER-UNREGISTERED` (`StateAuthorityOwnerError`) with the remembered refusal as its `cause`;
  - the ten moved lines are gone;
  - every read of the cell that stays in the facade (28 reads on 26 lines; the twenty-ninth was the inspector's own and moved with it) is `stateAuthorityPort().current()`; the six assignments are `stateAuthorityPort().install(...)`: the three dispatcher frames, the dispatcher's restore in its `finally`, the push run's frame and the push run's restore in its `finally`; the two witness sites in `writeState` are the two witness methods. In the move the replacement is textual, one for one: no statement was reordered and no frame is built in another place.
- `lib/calibration-verify-commit-transition.mjs`: its one import from `../scripts/pipeline-state.mjs` now names `./pipeline-state-authority-core.mjs`. The file imports nothing from `scripts/` any more and leaves `LIB_INVERSION_OFFENDERS`, which drops from four entries to three.
- `lib/session-authority-registry.mjs`: the source list of the `state-push-challenge` row gains the owner core. Producer id, kinds and namespace ids are untouched, so an existing catalogue is rebound, not replaced.
- Kernel companions: a `NEVER_LIFTABLE_KERNEL_PATHS` entry for the owner core in `lib/guard-maintenance-window.mjs` and its named line in `docs/guard-maintenance-window-threat-model.md`. No dynamic import was added, so `DYNAMIC_IMPORT_EDGES` is untouched.
- `lib/onboarding-continuity.mjs`: both hand-kept source lists gain the owner core (one line each, the line count is unchanged). See "Deviations", item 3.
- `scripts/architecture-boundary-check.test.mjs`: see the next section.

## The cases in their slice 2 form

- R1: the list loses `calibration-verify-commit-transition.mjs` (three entries left).
- N1: the child imports the slot and the owner core, never the facade. It pins the closed export list of the owner core (two functions), refuses six opens without the key with `PS-AUTHORITY-OWNER-FOREIGN` (one of them in the design's form, with a callbacks object as second argument), and refuses one more after the late facade import. The sanctioned run is still `UNREGISTERED` after both modules loaded, which shows that the owner core does not load the facade.
- N2: six import orders (the owner core first joins the five of slice 1). The source function was extended, as slice 1 announced for the slice that binds a second seam name: the facade binds exactly `claimStateAuthorityOwner` and `openStateAuthorityOwnerPort`, each used once outside its import; the open stands inside a function declaration, on an indented line; the facade re-exports exactly `inspectValidatedCalibrationSourceWitness` and names it nowhere else; the owner core publishes function declarations only, imports only siblings in `lib/` or `node:` modules and has no dynamic import. Twelve mutated texts must each be reported, among them: the facade opens the port in a top-level statement, the facade re-exports the open, the owner core imports the facade, the owner core exports a cell.
- N3: the owner core is one namespace under two spellings of its file and another instance under a query spelling; the inspector the facade re-exports is the core's own function, also for the query-spelled second facade. The source count names `lib/pipeline-state-authority-core.mjs` as the one home of the two moved cells and of the opened port. New, for design 3.4 item 2: the second facade instance, whose claim was refused, answers a read verb as the canonical one does, and its `set-feature` route throws `PS-AUTHORITY-OWNER-UNREGISTERED` with `PS-AUTHORITY-OWNER-FOREIGN` as the cause and writes no State file.
- N4: unchanged; it fails without the row entry for the new file.
- N5: with the facade loaded, six opens without the key are `PS-AUTHORITY-OWNER-FOREIGN` and three forged witnesses are no witness.
- N6: the slot and the owner core are copied byte for byte beside the fixture facade. Seven opens without the key from the facade's own address are refused. The claimed key opens one frozen plain object, the same object again from the fixture and from the test module, with exactly the methods `bindCalibrationWitness`, `current`, `dropCalibrationWitness`, `install`. Through that port the case shows T9: the inspector answers a frozen fact for the bound witness, and `null` for an unknown witness, for another entry, without a boundary, when the write is not the executing one, when the frame is not the current one, and after the drop. The open takes the key alone at this slice, so the design's shape and conflict steps of the open have nothing to test yet; they join with the first registered callback (slice 4).
- New source case for the questions of control slice C2: the facade names neither moved cell; the open has one call site outside tests; the accessor is declared once and every other mention of it calls one of the four port methods at once (so the port is never stored, passed on or returned); `install` occurs six times, four with `frame` and two with `previous`, each restore directly in a `finally` block; the claim record is named by no statement after the accessor and neither name is exported; in the owner core the witness map is named four times (declaration, one `get`, one `set`, one `delete`), nothing returns it, and the cell is returned by `current()` alone.

RED first: the eight changed or new cases were run against the original code before the first production edit and all eight failed (`evidence/C33-TA-S2-red-evidence.txt`).

## Tests re-pointed

All in `scripts/architecture-boundary-check.test.mjs`, none weakened:

- N3 named `scripts/pipeline-state.mjs` as the declaring file of `stateAuthorityInvocation` and `validatedCalibrationSourceWitnesses`; it now names the owner core (the old location of moved code).
- The R1 list (see above) and the N2 source function (see above; its three slice 1 mutations for the facade are kept and still fail for the same reason).
- N1 and "N2 (source)" carry a longer title; N1 to N6 keep every assertion they had.

No other pin or text-reading test failed in the targeted suites; the e2e, the native-host and the pins suites were not run by this dispatch. A search of the stack for the three moved names finds, besides the files of this slice, only three archived records of the checkpoint of 2026-10-12 under `specs/` (a postimage copy of the facade and two JSON records); they were left as they are.

## Optimisation (separate clone commit 14e19335a)

Only lines this slice wrote or changed; behaviour, error codes, messages, export names and the port method list are identical. Line savings are against the move commit.

1. `writeState`, replay seal: one statement read the cell three times (test, target, value). It reads it once into a local. Nothing can run between the three reads: they are property reads on the facade's own frame and record. Plus 1 line, two port calls fewer.
2. `writeState`, sealed bytes: the `if` and the first statement of its block each read the cell. One read stands before the `if`. The two reads were adjacent. 0 lines, one port call fewer.
3. Facade accessor: the `UNREGISTERED` refusal is built in one `Object.assign` expression instead of four statements. Same message, cause, name, code and reason, as own properties in the same order. Minus 3 lines.
4. Owner core, the open: the same for the `FOREIGN` refusal. Minus 3 lines.

Total: 5 lines fewer (facade 2, owner core 3). Net effect of the slice on the facade: plus 2 lines.

Considered and left: reading the cell once at the top of `writeState` and reusing that frame at the seal sites (caller-supplied callbacks run in between); one read above the replay test for both seal sites (the test reads a property of an object a callback produced); a memo of the port in the facade (it would be a second place that holds the capability); a helper for the six `current()?.executingCompanion` reads (a new function for a one-line expression, and those sites would no longer be direct port-method calls, which the source case pins).

## Not changed

- The dispatcher, the frames, `run` and every other statement of the facade: in the move the changed lines differ from the lines they replace by the port call alone; the optimisation changes two statements of `writeState` as listed.
- The writer lock, the companion write, the write and the push (slices 3 to 5). `stateAuthorityWriteBrands`, the push registries, `stateCompanionBrands`, the lock set and `stateOwnedCompanionFailureFrames` stay in the facade.
- The owner slot: its three exports and its bytes. The refusal of the open is built in the owner core and the refusal of the accessor in the facade, each in the one place that throws it, because the slot's builder is private and its export list is pinned.
- No port method beyond the four; no callback is registered at this slice (the design's `writeState`, `runStateSource` and `syncNextActionDocs` join in slices 4 and 5).
- `LIB_INVERSION_OFFENDERS` keeps `onboarding-continuity.mjs`, `session-authority-observers.mjs` and `session-authority-registry.mjs`.
- The human-guard override identity files, `protected-baseline.json`, `harness/verify-suites.json`, `harness/scripts/pipeline-state.test.mjs` and every other protected test.
- `scripts/repair-map.test.mjs` AC-9 (red at the base, reads the facade for a code an earlier cut moved): not touched, the file is outside this slice.
- No boundary-policy exception and no ratchet. The facade, already above its accepted size at the base, grows by 2 lines; `lib/guard-maintenance-window.mjs` grows by 2.

## Deviations from the design, for C2 and the Coordinator to decide

1. A refused claim. Design 3.4 item 2 says that a route which needs the port refuses with `PS-AUTHORITY-OWNER-UNREGISTERED` and the remembered cause, and that the read verbs and a project without a catalogue work as today. The code cannot give all of it: the dispatcher saves the cell before every route that is not a read verb, `writeState` reads it in its first statement, and the dispatcher installs a frame for the eight authority entries with or without a catalogue. Two readings were possible:
   - strict (built): every cell site is a port call, so on a facade instance whose claim was refused every route except the read verbs refuses, before any side effect. The refusal leaves `run` as a thrown error, because the save of the previous frame stands before the dispatcher's `try`, as before; it is not printed through `describeStateAuthorityRefusal`. N3 pins this reading.
   - lenient (not built): after a refused claim a read of the cell answers `null` without the port, and only `install` and the witness bind refuse. Routes that install no frame would then work as today, also with a catalogue present; the eight authority entries would still refuse, also without a catalogue, so the design sentence would not hold in full either. It needs a second code path at every read, at both restores and at the witness drop.
   On the canonical facade the claim succeeds and no route changes under either reading.
2. No memo in the facade. Design 3.4 item 2 says the facade memoises the port. Here the owner core alone keeps it and the facade opens it with the key at each use, so the facade holds the key in one frozen record and the port nowhere.
3. Both hand-kept source lists of `lib/onboarding-continuity.mjs` gain the owner core in this slice. The design's slice 2 does not list that file and names the addition for slice 4. It is done here because rule 5 of the design's companion set applies from this slice on: the controlled exercises start State commands, and every such command now reads and assigns the cell through code of the owner core. The file is on the briefing's clone list. Slice 4 finds the entry present. `onboarding-continuity.test.mjs` is green with it.

## Not proven

- No test shows that no path returns a frame or a record to an importer; a closed export list shows names, not reachability. `current()` hands the frame to the holder of the port, which is the facade; what the facade's own exports then return is unchanged by this slice and was not audited.
- The key. A repeated claim with the registered function returns the key to the calling facade frame (slice 1, C1 residual), and from this slice on the key opens the port, so a value a caller-supplied callback returns must never be handed back by a facade export. This slice adds no statement that stores the key or the port on an object or returns either; the source case pins that as text. What was read here: the four exported functions that take a `deps` parameter (`acquireContinuityLock`, `atomicWriteContinuityState`, `reconcileSigningRoute`, `defaultFeaturePackageReconcileApproval`) at their callback sites. None returns a callback's value by reference; the first returns `ownerNonce` only after `LOCK_TOKEN_RE.test`, which the key passes only if `Object.prototype.toString` was replaced (the C1 residual). Still open for C2: the 45 `deps.x(` sites inside functions that are not exported and are reached from `run`; the spelling `(deps.x ?? fallback)(...)`, which that count does not include; callbacks under other parameter names (for example `options.transition`, whose value `writeState` hands back as `transition` once its `ok` is truthy); and the dispatcher's companion branch, which returns the registry's result out of `run`. The key is an empty frozen object, so a site that requires a field of the callback's value before it returns anything does not hand it back; that is an observation, not a proof.
- The call-site check behind the key was measured on one Node version on Linux (slice 1). If a claim is refused in an unmeasured environment (native Windows with a preload, the permission model, a custom loader, source-map mode, coverage), every State route of that process except the read verbs now refuses with `PS-AUTHORITY-OWNER-UNREGISTERED`, where after slice 1 only the sanctioned run from `lib/` did. That fails closed, and it is a wider effect than slice 1 had.
- The rebind of an existing catalogue after the row change was not run against a live catalogue.
- Nothing was run on a live Claude Code, Codex or Antigravity session, and not on native Windows.
- The heavy e2e and native-host suites were not run by this dispatch; the Coordinator runs them on the integrated stack.
- The check file is a new test file and needs registration in the Verify suite list.
- Suite results are listed in the dispatch report, not here.
