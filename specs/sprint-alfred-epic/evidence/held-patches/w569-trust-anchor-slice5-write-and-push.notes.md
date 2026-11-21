# w569 — trust-anchor slice 5: the push-route repair, then the State write and the push challenge move into the owner core; the owner port closes at nine methods; the observers leave the facade (candidate 33, ADR-0108, design D-B)

Stacked on the candidate 33 chain; base is clone commit de85994d5 (trust-anchor slice 4 on the applied chain). It does not apply to a plain checkout of main, so its check file reports the apply case as skipped.
Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.
Design: `specs/sprint-alfred-epic/plans/c33/trust-anchor-seam-design.md` (sections 1, 3, 4, 5 "Rules that hold for every slice", "Slice 5" and "Control slice C5", 7). PO decisions of 2026-11-20: option A and design D-B.

This cut is trust-anchor kernel code that no Critic has read. The control slice C5 of the design reads it next; slice 6 does not land before C5 is green.

The patch spans three clone commits: the repair (a570f79dc), the move (fbf95be00) and a separate optimisation commit. It touches six files: the owner core, `lib/pipeline-state-core.mjs`, the facade, `lib/session-authority-observers.mjs` and the two suites. No file is created: the owner core has 830 lines after the move (827 after the optimisation), so the push challenge was not split into a second owner file, and the registry row, the kernel list, the threat model and both onboarding source lists are unchanged.

## Step 1: the repair (clone commit a570f79dc, its own commit and its own case)

- Defect (design section 7, item 4): `statePushValidateInput`, the input check of the State push producer route, called `gitCandidate(...)`. The facade had no binding of that name in module scope; the only declaration is a constant inside `runStateSource`. Once the grammar and the waived mode had passed, the route threw `ReferenceError: gitCandidate is not defined` where it has to compare the candidate.
- Repair: one line, `defaultGitCandidate(data.repository.primaryRoot)`, the reader every other route of the file falls back to. The route has no injected reader to prefer: an injected route is refused while a catalogue exists (`state-push-injected-route`).
- Case, RED first: `scripts/pipeline-state-push-anchor.test.mjs`, block "C33-TA-S5". A governed repository with an initialized catalogue and a committed chat push gate; `prepareOperation` of the State push producer port, which checks its input before it asks for the requester. RED: 1 of 2 new cases failed with the ReferenceError (`evidence/C33-TA-S5-red-evidence.txt`, first run). GREEN: 12 of 12 in the suite.
- Failure class: a name that a function of the push block uses and its scope does not bind. The same case pins the neighbours of the defect line (a missing flag, a flag too many, another entry, another input key, signature mode: each a typed refusal that stands before the candidate line), a second attempt after the refusal, no reserved operation, a byte-identical State file, and the command entry (`approve-push` asks for the requester first, as K103 shows). After the move every moved line of the challenge and the confirmation path runs in N6 of the boundary suite (see "The cases"), which would raise such an error at run time; there the candidate comparison itself is also shown to be live (`state-push-candidate-changed` for another commit). The refused route cannot produce that refusal against a real repository, because the port re-inspects the repository first.

## Step 2: the move (clone commit fbf95be00)

- `criticalProofWaiverFor` was resolved first. It is not a facade function: `lib/critical-human-proof-policy-read.mjs` declares it, `lib/critical-human-proof-policy.mjs` passes it on, and the facade imports it from there. The owner core imports it from the same module; nothing had to move. The kernel-closure suite is green, so that module is kernel-listed already.
- `lib/pipeline-state-authority-core.mjs` (the owner core): 830 lines, was 324.
  - Moved from the facade, line for line (the check file compares every removed facade line): the comment and the table `STATE_AUTHORITY_ENTRIES`, `stateAuthorityWriteBrands`, `stateAuthorityImage`, `prepareStateAuthorityWrite` (the write mint), `ownedStateAuthorityWrite`, the four public write functions, and all of the push challenge: its six registries, `STATE_PUSH_NAMESPACE`, `statePushOpaque` to `statePushLegacy`, `statePushValidateInput`, the port factory with its fifteen methods, the port predicate, `statePushRun`, the two push inspectors, the two witness functions, `statePushAfterWrite` and `runStatePushSource`.
  - The only changes inside moved bodies: four reads of the cell are by name again (three in the write, one in the push run); the push run assigns the cell by name where it called `install` (two sites; the previous frame is still put back in a `finally`); the write executor calls the registered State writer and the push run the registered command source (one token each); and one added statement in the push run (see "Deviations", item 3).
  - New public names, all function declarations: the four write functions, the port factory and its predicate, the two push inspectors (the eight names the facade published and still passes on), and two read-only predicates over the entry table, `isStateAuthorityEntry` and `stateAuthorityEntryFor`. `stateRepositoryDigest` is private again: the facade's last use of it moved with the write. The closed list has 25 names (pinned in N1).
  - New imports, all `node:` or siblings in `lib/`: `relative`, `resolve`, `sep`; `lib/pipeline-state-core.mjs` (`statePath` and the three pure functions); `lib/pipeline-state-plan-approval-core.mjs` (`calibrationApprovalFile`, `defaultGitCandidate`); `lib/critical-human-proof-policy.mjs`; `lib/session-requester-bridge.mjs`; seven more registry functions. They stand after the imports the file had, so the load order of the modules it loaded before is unchanged; N2 is green in all seven import orders. No dynamic import, so `DYNAMIC_IMPORT_EDGES` is untouched.
- The owner port is closed at nine methods (pinned in N6, in two source cases and in the check file): the seven of slices 2 and 4, `mintWrite(frame, entry, dir, state, expectedState, options)`, which is `prepareStateAuthorityWrite` with its guards unchanged, and `runPushSource(argv, repository)`, which is `runStatePushSource`.
- The open takes three functions, `{ runStateSource, syncNextActionDocs, writeState }`, with the checks of slice 4 in the same order: shape (a plain object with exactly these three data properties, each a function; else `PS-AUTHORITY-OWNER-INVALID`), key (`PS-AUTHORITY-OWNER-FOREIGN`), set-once (the same three functions get the same port, another function in any place is `PS-AUTHORITY-OWNER-CONFLICT`).
- `lib/pipeline-state-core.mjs`: `canonicalJson`, `parseExactFlags` and `isBlank` moved there line for line, as public function declarations (133 lines, was 90). The facade and the owner core bind them by name. They are not registered functions: an open with a fourth function is refused (N1, N5, N6).
- `scripts/pipeline-state.mjs` (the facade): 14,421 lines, was 14,949.
  - It passes on every name it published: the re-export of the owner core has fourteen names (six before).
  - The State writer mints through `mintWrite`; the dispatcher hands a waived push to `runPushSource` and reads the entry table through the two predicates; the accessor opens the port with the three functions. Nine names that only the moved code used left its imports of the registry and of the requester bridge; both import statements stay, so the load order is unchanged.
  - The dispatcher, its frames, `run`, `writeState` and every verb are otherwise unchanged. `stateOwnedCompanionFailureFrames` stays.
- `lib/session-authority-observers.mjs`: its `state` namespace is the owner core (one line). Its owner row `state-push-challenge` therefore resolves the factory and the predicate from the owner core. It leaves `LIB_INVERSION_OFFENDERS`: R1 is one lower (two entries left, the registry and the continuity owner, which are slice 6).

## The key, the port and the registered functions (how it was checked)

By reading the diff, and pinned as text or by a run where a pin is possible:

- The facade gained no export. The eight names it now passes on are the owner core's own function objects, for both facade instances (N3, N5).
- The key still has one holder, the facade's claim record, and one use, the first argument of the open; no statement after the accessor names the claim record, and every mention of the accessor calls one of the nine methods at once (source case). The port is neither kept nor returned.
- `writeState` is named in one new place of the facade: the object literal of the open, which is pinned as exact text. In the owner core the registered functions are named by the open (register, compare), by the two executors and by the push run (call), and no `return` names them (source case, with a mutation).
- The registered State writer is called by `executeStateAuthorityWrite` alone, once, with the four arguments of the record. Only `mintWrite` creates a record, and only the facade's writer calls `mintWrite`, with its own arguments; a caller without a genuine handle is refused before the call (N1, N5, N6). What the writer returns goes to the registry as the executor's result and into the frozen terminal, the path it took when the executor stood in the facade.
- The registered command source is called by the companion executor (slice 4) and by the push run, with the argv of the operation and `dir` alone. The argv of an operation passed the exact grammar of `statePushValidateInput` when the operation was prepared or recovered.
- No public function of the owner core returns the cell, a frame, a record, a registry or the port: the write observers answer frozen objects of digests and images, the executor the writer's result, the port factory the frozen port, the push inspectors a frozen copy of the five push fields or a terminal handle. That is a reading, not a proof (see "Not proven").

## The cases

`scripts/architecture-boundary-check.test.mjs` (71 cases, was 70). RED first: nine cases failed against the code before the move and 62 passed (`evidence/C33-TA-S5-red-evidence.txt`, second run); all 71 pass after it.

- R1: the observers left the list.
- N1: the closed export list of the owner core (25 functions); three forged write handles are refused at the core's own functions; the entry table answers through its two predicates and has no entry for a name of `Object.prototype`.
- N2 (source): the closed lists of what the facade binds and passes on; two new mutations (the entry table published, the write mint bound by name).
- N3: the write brand map and the six push registries are declared once, in the owner core; the push port made through the facade is the core's own port, and a second instance of the owner core under a query spelling does not honour it and makes its own.
- N4: the module that the observers and the registry bind as their `state` namespace is a source of the participant row; an owner entry of the row without a file is reported by name.
- N5: the forged handles at the core's own write functions and push inspectors; a forged port and a copy of the genuine port at the core's predicate; the genuine push port refuses a forged operation, terminal, execution and witness by type.
- N6, against the copied owner core with stand-ins for the nine lib modules it loads (the three pure functions stand in with their real text): the open with three functions; each of the nine guards of the write mint; a stale State; a forged copy of a genuine handle; the handle honoured only while its frame is current and holds a boundary, and re-proved against the disk; the executor runs the registered State writer once with the minted arguments, refuses a second attempt, a write that sealed nothing and a postimage that is not the sealed bytes, and returns the result of a clean refusal; the calibration entry mints without a catalogue. Then the push challenge: `runPushSource` refuses without a bound requester, arms the challenge in a first run and confirms in a second, each through the registered command source in a push frame without a boundary; the write inside is minted for that frame's effect; another requester, another candidate, a second challenge and a second run of the same operation are refused; the cell is put back after each run; an owner core instance that no facade opened makes the port and answers its read methods and refuses the run by type before anything changes.
- Source case of control slice C2: nine methods; `install` at the four sites of the dispatcher; `mintWrite` and `runPushSource` once each.
- New source case for control slice C5, a pure function with seventeen mutations: no moved name is declared in the facade and each is declared once in the owner core; no other file names a moved private name; the write mint carries the guard lines and the preimage comparison as the facade had them; the write brand map has one writer and three readers; the mint and the push source are called by their port method alone; no registry is handed out by a `return`; the executor calls the registered State writer alone and the push run the registered command source; the cell is assigned by `install` and by the push run alone, which puts the previous frame back in a `finally`; the open takes exactly the three functions and names no pure function; the pure functions are public function declarations of `lib/pipeline-state-core.mjs` and both files bind them from there; thirty refusal reasons stand in the core and are thrown nowhere in the facade; the observers take the owner core and nothing above `lib/`.

## Tests re-pointed

None weakened; each change follows the new structure.

- N3 asserted that the second facade instance does not honour the port of the first (`twin: false`). The push registries now exist once, in the owner core, and every facade instance passes on the core's own functions, so the second facade instance answers as the core does. The case now asserts the design's own form of N3: the core's predicate honours the port, the predicate of a query-spelled core instance does not.
- Source case of C2: `install` was pinned at six sites (three dispatcher frames, the push run's frame, two restores). The push run moved, so the facade has four.
- Source case of C4: the registered functions may be named by the write executor and by the push run as well.
- N1, N5, N6: opens pass three functions. A shape that was invalid because it carried `writeState` is replaced by one with a fourth function and by the two functions of slice 4 alone.
- The N6 fixture facade registers a State writer, and the fixture stands in for four more lib modules.
- One rule of the new C5 case was corrected after its first run against the moved code: it reported `return statePushOpaque(statePushWitnesses,{...})`, an unchanged line that returns the handle its private minter makes, as a hand-out of the registry. The rule now excepts a registry that is the argument of that minter. The criterion is unchanged (no function returns a registry), and both mutations that hand a registry out still fail the case.

No other test file names a moved private identifier. `harness/scripts/pipeline-state.test.mjs` and `harness/verify-suites.json` were not edited.

## Step 3: the optimisation (the third clone commit, separate from the move)

Only code this slice wrote or moved; behaviour, error codes, messages, export names and the nine-method port list are identical. Line counts are against the move commit.

1. The shape check and the conflict check of the open named each registered function three times. They now read one closed list, `OWNER_CALLBACK_NAMES`: the descriptors are read in the same order, the answer is an object with the same three keys in the same order, and the conflict check compares the same three pairs. Owner core: minus 2 lines.
2. Both refresh methods of the push port ended in the same four-line loop over the registry's answer. The loop stands once, in the private function `statePushFollowMemberRefs`, and each method passes the member list of its own inspection. The witness check of each method is unchanged and still runs first. Owner core: minus 1 line.

Total: the owner core has 827 lines (830 after the move). The facade and `lib/pipeline-state-core.mjs` are unchanged by this commit.

Considered and left:

- One function for both refresh methods (about 6 lines): their witness checks differ in one condition and in the refusal reason, and no suite runs either method with a live push member.
- One predicate for the condition "a released member has its release record", which stands in `reconcile` and in the witness: it costs 2 lines more than it saves, and no suite runs that branch.
- One read of the State image for the two `statePushFact` calls in the result of the push run: it changes how often the file is read.
- `statePushEqual` in place of the digest comparisons of the write functions: no line saved, and the lines would no longer equal the facade's.
- One predicate instead of two for the entry table: it changes three dispatcher lines for one export less.
- Every other moved body: left line for line, so that the check file and control slice C5 can compare it with the facade's removed lines.

## Not changed

- Slice 6: the registry still imports the facade, its participant row is untouched, and `lib/onboarding-continuity.mjs` is untouched. The owner core still loads both, so a process that loads the owner core still loads the facade (N1 asserts that fact so that slice 6 has to turn it round).
- The dispatcher's frames, `run`, `describeStateAuthorityRefusal`, `stateOwnedCompanionFailureFrames`, the companion planners and verifiers. One comment in the facade's approve-push verb still names `statePushAfterWrite`.
- No renamed export, error code or message; no second copy of a function; no registrar whose first caller wins; no port method beyond the nine; no parser or reader is a registered function.
- The owner slot, the lock core, the registry, the kernel list, the threat model, `protected-baseline.json`, the human-guard override identity files, `harness/verify-suites.json`, `harness/scripts/pipeline-state.test.mjs` and every other protected test.
- No boundary-policy exception and no ratchet.

## Deviations from the design, for C5 and the Coordinator to decide

1. No second owner file. The briefing allows a push core if the owner core would exceed 1,000 lines; it has 827.
2. `stateRepositoryDigest` left the public names of the owner core. The design lists it among the helpers the facade keeps calling; after this slice the facade does not call it.
3. One added statement in the push run: when no admitted open has registered the functions, it throws `PS-AUTHORITY-OWNER-UNREGISTERED` (`state-authority-owner-unregistered`), at the place where it read the cell through the facade's accessor before, which refused in the same way after a refused claim. Design 3.7 names this refusal for a process without the facade. In a process with the facade it cannot fire on a production route: the only callers of this port's `executeOperation` and of the push run are in `runStatePushSource`, which is reached through `runPushSource`, and the open that hands out that method has registered the functions. The search behind that statement (`.executeOperation(`, `.finishOperation(`, `.prepareOperation(`, `.recoverOperation(` in the non-test files of the plugin's `lib/`, `hooks/` and `scripts/`, of `harness/` and of the top-level `scripts/`) ran on the repository checkout, which holds the same push block as the clone's base, not on the clone; its other hits are ports of other producers.
4. Two read-only predicates for the entry table (membership and the entry of a verb), not one.
5. The step-1 case reaches the defect line through `prepareOperation` of the producer port, not through `run`: a shell binds no requester, and the command entry asks for the requester before it checks its input.
6. The second facade instance of N3 now answers as the owner core does (see "Tests re-pointed"). No file imports the facade under a second address.
7. Two files of the participant row changed their bytes (`lib/pipeline-state-authority-core.mjs`, `lib/pipeline-state-core.mjs`) besides the facade; the row itself did not change. That is the ordinary rebind of a plugin update.

## Not proven

- No test shows that no path returns a frame or a record to an importer; a closed export list shows names, not reachability. What the registered State writer returns was not read for every route of `writeState`.
- No suite runs the push route to its end against the real registry: that needs a requester bound by a host process. N6 runs the real moved code against stand-ins of the registry, the requester bridge, the waiver, the candidate reader and the State file reader, on one platform. The witness functions, `reconcile`, `recoverOperation` with a foreign owner and both refresh methods with a live push member are not run by N6.
- The step-1 case shows that the candidate is read and compared; the refusal for a changed candidate is shown in N6 with a stand-in reader, not against a real repository.
- The rebind of an existing catalogue after the byte change of two row sources was not run against a live catalogue.
- Nothing was run on a live Claude Code, Codex or Antigravity session, and not on native Windows. The call-site check behind the key was measured on one Node version on Linux (slice 1).
- The heavy e2e and native-host suites were not run by this dispatch; the Coordinator runs them on the integrated stack.
- The check file is a new test file and needs registration in the Verify suite list.
- Suite results are listed in the dispatch report, not here.
