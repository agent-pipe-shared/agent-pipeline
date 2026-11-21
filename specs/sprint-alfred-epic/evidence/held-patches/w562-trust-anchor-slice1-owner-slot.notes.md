# w562 — trust-anchor slice 1: the leaf owner slot of the state-authority write seam (candidate 33, ADR-0108, design D-B)

Stacked on the candidate 33 chain; base is clone commit d40f51389 (the applied chain). It does not apply to a plain checkout of main, so its check file reports the apply case as skipped.
Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.
Design: `specs/sprint-alfred-epic/plans/c33/trust-anchor-seam-design.md` (sections 3.4, 3.5, 5 "Slice 1", 6). PO decisions of 2026-11-20: option A and design D-B.

This cut is trust-anchor kernel code that no Critic has read. The control slice C1 of the design reads it next; slice 2 does not land before C1 is green.

## What changed

- New leaf `lib/pipeline-state-authority-owner-slot.mjs` (121 lines, no import statement). It exports exactly `claimStateAuthorityOwner`, `isStateAuthorityOwnerKey` and `runSanctionedPipelineState`. The claim checks in this order: the shape (a plain object whose one own key is the data property `run`, holding a function; else `PS-AUTHORITY-OWNER-INVALID`), the caller (the file of the first frame above the claim must equal the facade's module address, computed inside the function from the slot's own `import.meta.url` and `../scripts/pipeline-state.mjs`; no frame or any other file is `PS-AUTHORITY-OWNER-FOREIGN`), then set-once (the same function again returns the same key, another function is `PS-AUTHORITY-OWNER-CONFLICT`). The frame is read with `Error.captureStackTrace` under a local `Error.prepareStackTrace` and a local `Error.stackTraceLimit`; both are put back in `finally`, and a property that was absent is deleted again rather than set to `undefined`. A failure anywhere in that read (an assignment that throws, no frame, a property that cannot be put back) is the typed FOREIGN refusal, never a raw error. `runSanctionedPipelineState(argv, deps)` calls the registered `run` with the same arguments, or refuses with `PS-AUTHORITY-OWNER-UNREGISTERED`. Every refusal is an `Error` named `StateAuthorityOwnerError` with a `code` and the fixed `reason` of that code.
- `scripts/pipeline-state.mjs` (the facade): one import and ONE top-level statement directly after the import block, before the direct-run call: `const stateAuthorityOwnerClaim = (() => { try { ...claimStateAuthorityOwner({ run })... } catch (error) { ... } })();`. It keeps the key in a module-private frozen record, remembers a refusal and cannot throw at load. Nothing else in the facade changes (8 added lines, none removed).
- `lib/onboarding-continuity.mjs`: `run` leaves the facade import; the three call sites call `runSanctionedPipelineState` with the same arguments (the changed lines differ by the function name alone); both hand-kept source lists gain the slot. Its other facade imports stay until slice 6, so the facade still loads in every process and no behaviour changes. The line count of the file is unchanged.
- `lib/session-authority-registry.mjs`: the source list of the `state-push-challenge` row gains the slot AND the three cores cut earlier in candidate 33 (`lib/pipeline-state-core.mjs`, `lib/pipeline-state-accepted-contract-core.mjs`, `lib/pipeline-state-plan-approval-core.mjs`), in one change. Producer id, kinds and namespace ids are untouched, so an existing catalogue is rebound, not replaced.
- Kernel companions: a `NEVER_LIFTABLE_KERNEL_PATHS` entry for the slot in `lib/guard-maintenance-window.mjs` and its named line in `docs/guard-maintenance-window-threat-model.md`.
- `docs/adr/0108-state-authority-write-seam-between-facade-and-cores.md` (status accepted, 2026-11-20, PO decision D-B named) and its row in `docs/adr/README.md`. The text is the draft of design section 6; only the heading levels, the date line, the status line and the two links differ.
- `scripts/architecture-boundary-check.test.mjs`: the cases N1 to N6 of design 3.5, a source case of N2 and the case "the claim has exactly one non-test call site, in the facade". Every case that needs a fresh module graph runs in a child process.

## The cases in their slice 1 form

The design writes N1 to N6 for the finished seam. Steps that name a module of a later slice (the owner port, the owner core, the lock core, the registry form of N1) are not written. What stands in for them now:

- N1: the child imports only the slot. The step on `executeStateAuthorityWrite` runs after the late facade import, through the facade's export, because no lower module holds that function yet. The sanctioned run is called before any facade function, which shows that the claim ran at load.
- N2: five import orders (facade, registry, slot, observers, `calibration-verify-commit-transition.mjs`); the lock-core order joins in slice 3. The source case is one pure function over source text, called again on six mutated texts (the slot gains a static and a dynamic import and an exported constant; the facade gains a second claim, a second seam binding read at top level, and a wholesale re-export). It has no parser: at slice 1 the facade binds exactly one seam name and uses it exactly once, which needs none. The slice that lets the facade bind a second seam name has to extend that function and decide where the name may be used; until then the case fails closed.
- N3: the slot under two spellings of the same file (one namespace), the slot and the facade once more under a query spelling (other instances: the query-spelled slot holds no registration, the second facade loads without throwing and its predicate does not honour a push port of the canonical facade), and a source count of the thirteen cells of design 1.2 plus the slot's two variables (each declared once, in the named file, in no export).
- N4: as designed, plus the three earlier cores and the existence of every listed file.
- N5: as designed for the nine handle functions, the port predicate and the claim. The snapshot step runs on Linux only, because the recipe for twelve real ports is the one of the registry suites, which run it on Linux only. Measured while writing: the snapshot answers `unavailable` with one fixed reason for every failure, so its answer cannot show that the forged port is the cause. The case therefore adds a control on the same fixture: the registry's initialisation is refused with `state-push-challenge:unowned-port` for the forged fourth port and then initialises with the twelve genuine ports.
- N6: as designed, on a byte copy of the slot beside a fixture facade. It also repeats probes D (a bound claim that facade code is made to call is a CONFLICT), E (a replaced `Error.captureStackTrace` that records nothing refuses even the facade's claim) and F (a query-spelled facade instance is FOREIGN), and it asserts that the two `Error` properties are as they were after the invalid, the foreign and the successful path, for a caller-set formatter with limit 0 and for an absent formatter.

Two cases were corrected after the first green attempt; neither asserts less than before. N5 first matched the snapshot's reason against the port name, which the registry never prints (see above); the control replaces it. N6 reset the two `Error` properties by hand to "absent" and 10, but on the Node used here a fresh process already carries an own `Error.prepareStackTrace` function, so the case now saves and puts back what it found. The slot's own behaviour did not change for either.

## Tests re-pointed

None. No pin or text-reading test named the old location or form of changed code in a way that failed.

## Not changed

- No owner state moves in this slice. The owner core, the lock core and the owner port do not exist; `openStateAuthorityOwnerPort` is not written.
- The dispatcher, `run`, `writeState` and every other line of the facade.
- `LIB_INVERSION_OFFENDERS`: `lib/onboarding-continuity.mjs` keeps its other facade imports, so no entry leaves.
- `lib/guard-maintenance-window-kernel-closure.test.mjs`: no dynamic import was added, so no `DYNAMIC_IMPORT_EDGES` entry.
- The human-guard override identity files, `protected-baseline.json`, `harness/verify-suites.json`, `harness/scripts/pipeline-state.test.mjs` and every other protected test.
- Two cases that are red at the base clone stay red and were not touched; their files are outside the write list. `scripts/repair-map.test.mjs` AC-9 reads the facade text for the refusal code `CAC-REGISTRATION-INVALID`, which an earlier cut of this candidate moved into `lib/pipeline-state-accepted-contract-core.mjs`: a pin that names the old location of moved code, to be re-pointed by its own dispatch. `lib/pins/revised-native-design-cannot-reach-a-new-advisor-course.test.mjs` case (iii) answers `recovery-required` (`SDC-AUTHORITY-UNAVAILABLE`) in its managed host fixture. Both fail identically with and without this patch. Case (iii) was measured under the shared temp folder only and was not retried with an owner-only one, so it may be a property of the run environment rather than a defect: the 39 session-cleanup cases that failed the same way under the shared folder (`domain-ancestor-unsafe`, also at the base) all pass with the owner-only folder.
- No boundary-policy exception and no ratchet. The facade (already above its accepted size at the base) grows by 8 lines and `lib/guard-maintenance-window.mjs` (also already above) by 2.

## Not proven

- The call-site check was measured on one Node version on Linux. Not measured: native Windows (where Verify composes a preload into `NODE_OPTIONS`), a run under the permission model (the Tier-B suites), a custom module loader, source-map mode, coverage instrumentation.
- The check does not stop code that fabricates a frame with a chosen file name through `node:vm` (design 7, item 2), nor a replaced `Error.captureStackTrace` or a replaced `URL` that fabricates the frame or the address it is compared with. Probe E and N6 measure only a replacement that records nothing. Such code can also write the State file directly.
- A repeated claim with the registered function returns the key to its caller. A bound claim carrying the facade's public `run`, which facade code is made to call, therefore returns the key INTO that facade frame (with another function it is a CONFLICT, which N6 shows). Whether any exported facade function hands a callback's return value back to its caller was not audited. It matters from slice 2 on, where the key opens the owner port and the port is opened at first use, not at load. Reported for C1 and for the builder of slice 2.
- No test shows that no path returns a frame or a record to an importer; a closed export list shows names, not reachability.
- The N2 source rule reads text. It cannot tell a top-level statement from a nested one; at slice 1 it does not have to.
- Nothing was run on a live Claude Code, Codex or Antigravity session.
- The check file is a new test file and needs registration in the Verify suite list.
- Suite results are listed in the dispatch report, not here.
