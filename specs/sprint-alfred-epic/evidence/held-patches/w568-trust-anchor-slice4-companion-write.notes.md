# w568 — trust-anchor slice 4: the companion write moves into the owner core; the port gains mintCompanion, ownedCompanion and sealCompanion (candidate 33, ADR-0108, design D-B)

Stacked on the candidate 33 chain; base is clone commit d6249c548 (trust-anchor slice 3 on the applied chain). It does not apply to a plain checkout of main, so its check file reports the apply case as skipped.
Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.
Design: `specs/sprint-alfred-epic/plans/c33/trust-anchor-seam-design.md` (sections 1, 3, 4, 5 "Rules that hold for every slice", "Slice 4" and "Control slice C4", 7). PO decisions of 2026-11-20: option A and design D-B.

This cut is trust-anchor kernel code that no Critic has read. The control slice C4 of the design reads it next; slice 5 does not land before C4 is green.

The patch spans two clone commits: the move together with the two carried items (9e05b9cb0), and a separate optimisation commit (dee4d319b) that only touches code this slice wrote or moved. The cases for the move and the carried items were written first and run RED in one run, so they landed in one commit. The numbers below describe the whole patch unless a commit is named.

## What changed (the move)

- `lib/pipeline-state-authority-core.mjs` (the owner core): 324 lines, was 50 (295 added, 21 removed). No new file, so no kernel-list entry, no threat-model line and no registry row change; `DYNAMIC_IMPORT_EDGES` is untouched (no dynamic import).
  - New imports, all `node:` or siblings in `lib/`: `node:fs`, `node:path`, `pipeline-state-accepted-contract-core.mjs` (`sha256Bytes`), `plan-spec-state-v2.mjs` (`sha256CanonicalJson`), `session-authority-registry.mjs` (`withSessionAuthorityBoundary`), `onboarding-continuity.mjs` (the two context functions), `worktree-lifecycle.mjs` (`inspectSignedDescriptorCustodyRepository`).
  - Moved from the facade, line for line (the check file compares every removed facade line): `stateCompanionBrands`, the four entry sets with their comment, `stateCompanionImage`, `ownedStateCompanion`, `isOwnedStateAuthorityCompanionWriteHandle`, `getOwnedStateAuthorityCompanionContextHandle`, `observeStateAuthorityCompanionWrite`, `sealStateCompanion`, `executeStateAuthorityCompanionWrite`, `observeStateAuthorityCompanionWriteTerminal`, and the stateless helpers `stateAuthorityFailure`, `stateRepositoryDigest`, `refuseWhileStateOperationInFlight`, `stateCataloguePresent`, `statePushEqual`. The only changes inside moved bodies: three reads of the cell are by name again (`stateAuthorityInvocation`, where the facade read it through the port), and the executor takes `runStateSource` and `syncNextActionDocs` from the registered functions in one added line.
  - The mint parts of `prepareStateCompanion` and `executeValidatedStateCompanion`: the guard lines, the refusal of a repeated effect, the preimage reads, the record and the brand-map write. In the move commit they were two private functions; the optimisation commit made them one (see its section). The guard lines stand in the owner core unchanged.
  - Public names (sixteen, all function declarations, pinned in N1): the open, the calibration inspector, the five companion functions, the five stateless helpers, `stateCompanionImage`, and three predicates over the entry sets (`isStateCompanionEntry`, `isStateDirectWithoutOwningContextEntry`, `isStateCompanionResultSelectedOnlyEntry`). The sets, the brand map, the mint and its guards, the record reader and the seal are not public.
- The owner port has seven methods (pinned in N6, in the source case and in the check file): `current`, `install`, `bindCalibrationWitness`, `dropCalibrationWitness`, and new `mintCompanion(frame, plan)`, `ownedCompanion(handle)`, `sealCompanion(scope, path, bytes)`.
  - `mintCompanion`: a plan that carries `publishValidated` is the validated approve-plan write and takes that guard; any other plan is a source entry and takes the other two. The guards run in the order the old function ran them, and only then the mint calls `plan.effects()`, the facade's planner. It reads every preimage itself: `{...effect, preimage: <its own read>, postimage: null}`, so a planned effect cannot carry an image.
  - `ownedCompanion` is `ownedStateCompanion`, for the one caller that stays in the facade (the `afk-project` adapter). `sealCompanion` is `sealStateCompanion`; it still refuses an undeclared and a repeated effect.
- The open is `openStateAuthorityOwnerPort(key, callbacks)` and checks in the design's order: the shape of the second argument (a plain object with exactly the data properties `runStateSource` and `syncNextActionDocs`, each a function; else `PS-AUTHORITY-OWNER-INVALID`), the key (`PS-AUTHORITY-OWNER-FOREIGN`), set-once (the same two functions get the same port, another function in either place is `PS-AUTHORITY-OWNER-CONFLICT`). `writeState` joins the shape in slice 5.
- `scripts/pipeline-state.mjs` (the facade): 38 lines added, 230 removed (14,949 lines, was 15,141).
  - One named import and one named re-export of the owner core. The facade passes on the five companion functions it published before and the calibration inspector; they are the core's own function objects (N3, N5).
  - The accessor opens the port with the key and `{ runStateSource, syncNextActionDocs }`.
  - Stays in the facade: `prepareStateCompanion` and `executeValidatedStateCompanion` (each now mints through the port and hands its planner over as a function: `planStateCompanionEffects`, `planValidatedStateCompanionEffects` hold the unchanged planning lines), `retainOwnedLiveDiscardBinding`, the three `sealSourceBootstrap*` verifiers, `confirmStateCompanionApproval`, the two wrappers. The nine seal sites call `sealCompanion` on the port; the `afk-project` adapter calls `ownedCompanion`; the three uses of an entry set call a predicate.
  - The dispatcher, the frames and `run` are unchanged except for the carried item below.

## The two carried items

- (a) From control slice C2. The dispatcher read the cell before its `try`, so on a facade instance whose claim was refused `PS-AUTHORITY-OWNER-UNREGISTERED` left `run` as a thrown error. The read now stands inside the `try`, and the `finally` puts a frame back only when that read answered (`previous !== undefined`; `current()` answers a frame or `null`). The refusal itself is untouched (same code, same reason, same cause); it is printed by `describeStateAuthorityRefusal` and `run` returns 2. On the canonical facade nothing changes: the read is still the first statement that runs. Failure class: every route that is not a read verb passes that one read; the new case drives `set-feature`, `set-phase`, `submit-plan`, `approve-push` and `configure-verify`.
- (b) From control slice C3. The first hand-kept source list of `lib/onboarding-continuity.mjs` (the controlled AFK exercise) names `pipeline-state-authority-lock-core.mjs`. One line; a new case reads both lists.

## The key and the registered functions (how it was checked)

By reading the diff, and pinned as text where a pin is possible:

- The key still has one holder, the facade's claim record, and one use, the first argument of the open. The callbacks object is a fresh literal of two function declarations of the facade; the key is not in it. The source case still requires that no statement after the accessor names the claim record and that every mention of the accessor calls a port method at once (now seven).
- The owner core names `key` in the signature of the open and in `isStateAuthorityOwnerKey(key)` and nowhere else (searched); it stores the two functions, not the key.
- The registered functions are named by the open (register, compare) and by the executor (call) and by nothing else, and no `return` names them (source case, with a mutation). They are called with `(argv of the record, the frame's dependencies plus dir)` and `(primary root, validated State)`. What `runStateSource` or the validated publication returns goes to the registry as the executor's result, the path it took when the executor stood in the facade; what `syncNextActionDocs` returns is dropped.
- A planner's answer is taken as an effect list and, for a source entry, the materialization inventory. Both planners build `{scope, path}` literals; the one caller-supplied value among them, `capture.path` of `options.sourceCompanionCapture`, is compared with a string by `!==` before it is used, as before.
- `ownedCompanion` hands the record to the port holder; its one caller reads `seals` and returns `0`.

No new facade export exists, and no changed one returns a value it did not return before.

## The cases (all in `scripts/architecture-boundary-check.test.mjs`)

RED first: the nine changed or new cases were run against the original code before the first production edit and all nine failed, 61 others passed (`evidence/C33-TA-S4-red-evidence.txt`).

- N1: the closed export list of the owner core (sixteen functions); four forged companion handles are refused at the core's own functions. See "Tests re-pointed" for its new order.
- N2 (source): the closed list of names the facade binds from the owner core now holds the helpers and the companion functions it calls. A helper may be used any number of times, never in a top-level statement; three new mutations.
- N3: the brand map and the registered functions are declared once, in the owner core; all six passed-on functions are the core's own for both facade instances.
- N5: the forged handles are also refused at the owner core's own functions; an open with a wrong shape is `INVALID`, with a well-shaped object and no key `FOREIGN`.
- N6: the open's shape, foreign and conflict steps from the fixture facade, and the seven methods. Then the companion write through the opened port against the copied owner core, with stand-ins for the five lib modules it loads: each guard of both kinds of write refuses and the planner has not run; a repeated planned effect mints nothing; a forged preimage is replaced by the mint's own read; a copy of a genuine handle is refused while the genuine frame is current; the handle is honoured only while its frame is current, holds a boundary, the context is recognised and the repository is its own; the seal refuses an undeclared, a wrong-scope and a repeated effect; the executor runs the registered command source once and refuses a second attempt, an unsealed postimage and a refusal that kept an effect; the validated write runs its own publication and then the registered projection.
- Source case of control slice C2: the accessor's mentions are calls of the seven methods; `mintCompanion` twice, `ownedCompanion` once, `sealCompanion` nine times; `install` unchanged at six.
- New source case for control slice C4, a pure function with fourteen mutations: no moved name is declared in the facade and each is declared once in the owner core; no other file names the brand map, an entry set, the record reader, the seal, the registered functions or a guard function of the mint; the brand map is written by the mint alone and read by the record reader and the handle predicate alone; the mint is private and called by the port alone; it holds the preimage read; its two guard functions are called by it alone and before the planner; a planner names no image and is handed over as a function; seventeen refusal reasons stand once in the core and are thrown nowhere in the facade; the prompt guard and the deferred frame without a boundary are unchanged.
- New case for carried item (a) and new case for carried item (b).

## Tests re-pointed

None weakened; each change follows the new structure or a briefed change of behaviour.

- N1 imported the slot and the owner core and showed `UNREGISTERED` after both. From this slice until slice 6 the owner core loads the registry and the continuity owner, which still load the facade, so the import of the core now registers the facade. N1 shows "no facade, no registration" on the slot alone, then loads the core and asserts that fact (`coreLoadsFacade`) so that slice 6 has to turn it round. Its six opens without the key now pass the two callbacks and are still `FOREIGN`; six opens with a wrong shape are `INVALID`.
- N3 asserted that the refused route throws and carries `FOREIGN` as its cause. With carried item (a) the route returns 2. The cause cannot be observed through `run` any more; it is pinned as source text of the accessor in the new case.
- N5 and N6: opens without the key now pass a well-shaped callbacks object (still `FOREIGN`). The N6 fixture facade passes callbacks, and the copied owner core gets stand-ins for the lib modules it loads; the case fails when the core gains an import the fixture does not cover.
- N2 (source), N1 and N6 carry a longer title; the home of `stateCompanionBrands` in the N3 table is the owner core.

No other test file names a moved identifier except one comment in `pipeline-state-push-anchor.test.mjs`. `harness/scripts/pipeline-state.test.mjs` and `harness/verify-suites.json` were not edited.

## Optimisation (separate clone commit dee4d319b)

Only code this slice wrote or moved; behaviour, error codes, messages, export names and the port method list are identical. Line counts are against the move commit.

1. One mint instead of two (owner core). After the move the source mint and the validated mint ended in the same five steps: read every preimage, make the handle, build the record, write the brand map, set `frame.companion`. The two guard blocks now stand in two private functions that answer the context handle (`sourceCompanionContext`, `validatedCompanionContext`), line for line as the facade had them (the validated one takes `dir` again, so all three of its lines are the facade's own text up to the cell), and the five steps exist once, in `mintStateCompanion`. The brand map has one writer and the preimage read one site. Code lines 32 to 29: minus 3.
   Three things follow from the fold, none of them a change of behaviour: the validated planner answers `{sourceEffects}` like the source planner (one facade line; `materialization` defaults to `null`); the refusal of a repeated effect now stands before both kinds of plan, and it cannot fire for the validated write, whose planner removes repeats by the same key (`scope + "/" + path`) in the statement that builds its answer; every record has the same key set (`argv` is `undefined` for the validated write, `publishValidated` and `validatedState` are `undefined` for a source entry), and every reader tests these by value, none lists keys.
2. The port method `mintCompanion` passes its two arguments on; the choice between the two kinds of write is the first statement of the mint. 0 lines.
3. Comments for the fold: the block above the mint and the one above the guards, and one more line in the description of the open. Plus 3 lines.

Total: the owner core is 324 lines before and after (3 code lines fewer, 3 comment lines more); the facade is unchanged in length (two lines reworded).

Considered and left:

- Inlining `prepareStateCompanion`, now a three-line wrapper with one caller, into the dispatcher (3 lines): that dispatcher line is one of the frame-building lines the design keeps untouched.
- Handing the mint's digest of the primary root to the planners instead of computing it in both places (2 lines): it changes a planning line and adds a parameter to both planners.
- Taking only `scope` and `path` from a planned effect: a hardening, not an optimisation; it would change what an effect can carry.
- Shorter comments, which would turn item 1 into a net saving: they name the guards and the order of guard and planner, which is what C4 reads.
- Remembering the result of the open's shape check (it runs at every port use: two property reads and one small object): a second place that remembers the registered functions.
- The moved bodies of the image reader, the record reader, the seal, the observers, the executor and the helpers: left line for line, so that the check file can compare them with the facade's removed lines.

## Not changed

- The write and the push challenge (slice 5): `STATE_AUTHORITY_ENTRIES`, `stateAuthorityWriteBrands`, `stateAuthorityImage`, the four write functions, all of the push block. `stateOwnedCompanionFailureFrames` stays in the facade.
- The planning lines of both planners, the three bootstrap verifiers, `retainOwnedLiveDiscardBinding`, `confirmStateCompanionApproval`, the two wrappers: unchanged except that a seal is a port call and the validated planner's last line is a return statement.
- No renamed export, error code or message; no second copy of a function; no registrar whose first caller wins; no port method beyond the seven.
- The owner slot (its bytes and its three exports), the lock core, the registry, the kernel list, the threat model, `LIB_INVERSION_OFFENDERS` (slice 4 frees no file).
- The human-guard override identity files, `protected-baseline.json`, `harness/verify-suites.json`, `harness/scripts/pipeline-state.test.mjs` and every other protected test.
- An effect keeps any extra key a planner sets, as before; `preimage` and `postimage` are always the mint's.
- In the executor the line that takes the two registered functions stands after the attempt is marked and before the `try`. It cannot fail: a record exists only after an admitted open registered them.
- No boundary-policy exception and no ratchet.

## Deviations from the design, for C4 and the Coordinator to decide

1. `plan.effects` is a function. The design writes `mintCompanion(frame, plan)` and keeps the planning in the facade; read as "plan first, then mint" that would run the planner before the guards. Today the guards run first, and the order is visible: a plain-shell `continuity-result-bootstrap-apply` with a catalogue is refused with `companion-owning-lifecycle-context-required`, which has its own printed repair text, before its arguments are parsed. So the facade hands its planner over and the mint calls it after its guards. It is not a registered callback: the port holder passes it with each mint, and what it answers is read as an effect list. N6 pins that no refused mint ran its planner.
2. From this slice until slice 6 a process that loads the owner core loads the facade (see N1 above). The design's import directions for the owner core imply it; the design's N1 text does not say it.
3. The open registers two functions at this slice, not three: `writeState` has no caller in the core before slice 5.
4. The entry sets are not public. The design names "read-only predicates over the four entry sets"; three predicates exist, because the fourth set (`STATE_COMPANION_SUPPORTED`) is read by the mint's guard alone.
5. The typed refusals of the open are built in the owner core with the slot's fixed reason strings, because the slot's builder is private and its export list is pinned at three names.
6. The planner and the mint each compute the digest of the primary root (one pure expression): the planner for an effect path, the mint for the record, so the record's value is never a planner's.
7. The move and the two carried items are one clone commit, not two: their cases were written together and run RED in one run before the first production edit.

## Not proven

- No test shows that no path returns a frame or a record to an importer; a closed export list shows names, not reachability. `ownedCompanion` hands the record to the port holder, which is the facade.
- The stateless helpers are public names of a lib module now. `refuseWhileStateOperationInFlight` enters the registry boundary and `stateCompanionImage` reads a file below one of the two repository roots; any lib importer can call them, as it can call the registry or read a file.
- N6 runs the real owner core against stand-ins of the registry boundary, the continuity owner's context and the custody inspection. The real collaborators are exercised by the State suites, not by N6.
- The N2 rule for helpers reads lines. It does not see a call on an indented line of a top-level statement that spans lines; the import-order case is the run-time control.
- The planners were not read for what else they could put into an effect; the mint replaces `preimage` and `postimage` and keeps the rest.
- After carried item (a) the typed print names code and reason of `PS-AUTHORITY-OWNER-UNREGISTERED` but not the remembered cause of the refused claim.
- The call-site check behind the key was measured on one Node version on Linux (slice 1). The rebind of an existing catalogue after a source change of a listed file was not run against a live catalogue.
- Nothing was run on a live Claude Code, Codex or Antigravity session, and not on native Windows.
- The heavy e2e and native-host suites were not run by this dispatch; the Coordinator runs them on the integrated stack.
- The check file is a new test file and needs registration in the Verify suite list.
- Suite results are listed in the dispatch report, not here.
