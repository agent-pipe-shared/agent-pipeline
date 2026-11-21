# ADR-0108: State-authority write seam between facade and cores

> Agent-Pipeline · Sprint Alfred · 2026-11-20

**Status:** accepted (2026-11-20, candidate 33; PO decisions of 2026-11-20: option A, rebuild the trust anchor in candidate 33, and tile D-B, the leaf owner slot with a call-site-checked, set-once claim). Criterion binding: AC-108, the closest existing accepted criterion; the PRD and the Spec are unchanged. The decision is delivered in the slices of the design (its section 5); slice 1 files this ADR and builds the owner slot of Decision 2.

**Context source:** [`specs/sprint-alfred-epic/plans/c33/trust-anchor-seam-design.md`](../../specs/sprint-alfred-epic/plans/c33/trust-anchor-seam-design.md); [ADR-0107](0107-layer-order-facade-policy-and-test-import-rule.md) (layer order, facade policy).

## Context

ADR-0107 puts `lib/` below hooks and scripts and calls an upward import a defect. Four files directly in `lib/` (`session-authority-registry.mjs`, `session-authority-observers.mjs`, `onboarding-continuity.mjs`, `calibration-verify-commit-transition.mjs`) import `scripts/pipeline-state.mjs` for one block: the State-write and companion-write handles with their brand maps, the push-challenge producer port with its registries, the invocation cell that decides which handle is honoured, the calibration witness and the writer-lock set. The block is the trust anchor of the State write. Its guarantees rest on module privacy: the mints, the maps and the cell are not exported, and all code that touches them is in one file.

The block is not a movable unit. It calls the script's `writeState`, `runStateSource` and `syncNextActionDocs`; the script's dispatcher assigns the cell; the script's writer mints the handles and writes fields of their records; and `lib/onboarding-continuity.mjs` starts the script's `run` from `lib/`. ES modules have no friend access, so a lower module cannot keep "only the script may mint" by the language. It can only hand a capability to a caller, and it has to decide to whom.

## Decision

1. **Three files below the script, one name prefix.** `lib/pipeline-state-authority-owner-slot.mjs`, `lib/pipeline-state-authority-core.mjs` and `lib/pipeline-state-authority-lock-core.mjs`. The owner core holds every piece of owner state of the write, the companion and the push challenge together with every function that reads it. The lock core holds the lock set with its only writer and reader. The script stays the permanent facade and re-exports every moved exported name (ADR-0107, Decision 2).
2. **The owner slot is a leaf and is claimed once, by the script only.** The slot imports nothing from the plugin. `claimStateAuthorityOwner({ run })` admits one caller: the frame that calls it must belong to the script's own module file. It is set-once and returns a key. The script claims in one statement at module load and never throws from it. Because the slot has no imports, this one load-time call is safe in every import order.
3. **The owner port is opened with the key and is never exported.** `openStateAuthorityOwnerPort(key, { writeState, runStateSource, syncNextActionDocs })` is set-once and returns a frozen port with a closed method list: `current`, `install`, `mintWrite`, `mintCompanion`, `ownedCompanion`, `sealCompanion`, `bindCalibrationWitness`, `dropCalibrationWitness`, `runPushSource`. The script opens it at first use, not at load. The list is pinned by a case; a method is added only in the slice that moves the code behind it, and none is ever handed out temporarily.
4. **Four callbacks, no more.** `run` in the slot; `writeState`, `runStateSource` and `syncNextActionDocs` at the port. A pure parser or reader that moved code needs is moved into an existing core; it is never registered.
5. **Typed refusals.** `PS-AUTHORITY-OWNER-INVALID` (wrong shape), `PS-AUTHORITY-OWNER-FOREIGN` (another caller, or not the key), `PS-AUTHORITY-OWNER-CONFLICT` (a second, different registration), `PS-AUTHORITY-OWNER-UNREGISTERED` (use before registration). Each is an error named `StateAuthorityOwnerError` with a fixed `reason`. A refused claim stays strict (every non-read route refuses before any side effect, exit 2, read routes unchanged); its typed print names the cause and one runnable next step (PO tile 2026-11-21). The cause is the code of the remembered claim refusal (`INVALID`, `FOREIGN`, `CONFLICT`), or `not-loaded` when the script never loaded in the process. For the three claim refusals the repair is the plugin refresh (`claude plugin update pipeline-core@agent-pipeline-local --scope user`, then a session restart); for `not-loaded` it is the sanctioned entry `node <plugin-root>/scripts/pipeline-state.mjs <command>`. Both end with the fact that nothing was written. The text lives in the script (`describeStateAuthorityRefusal`), never in the slot, which stays a leaf.
6. **The dispatcher and the frames do not change.** The script keeps building the same frame objects in the same places and assigns the cell through `install`.
7. **Every binding follows the code.** Each file with the prefix is named in the `state-push-challenge` row of the registry from the slice that creates it, is a kernel path with its threat-model clause from its first day, and is covered by a sanctioned-writer baseline entry before the candidate is accepted. No file joins the human-guard override identity: that identity binds named files, and none of them changes.
8. **A process that never loads the script.** The push port's read methods work. Nothing can register and no handle can exist. A route that needs the script refuses with a typed code and writes nothing. A script entry that starts such a route imports the facade; a hook never does, and a hook that needs such a route needs its own decision first.
9. **The seam is interim.** When the dispatcher and `writeState` live in `lib/`, the core imports them, and the slot, the key and the port are deleted.

## Consequences

- The four files leave the interim list `LIB_INVERSION_OFFENDERS`; with the one-file cut of `native-goldfish-host-state.mjs` the list is empty.
- Module privacy of the mints and of the cell becomes a held capability. The call-site check, set-once registration, the leaf slot and the closed port are the compensating controls. The check holds against every ordinary module; it does not stop code that fabricates a call frame, which could also write the State file directly.
- Owner state still exists once, but the script writes it through the port and through the frame instead of by name.
- Each slice that edits the participant row or a listed file rebinds existing catalogues once; a released candidate is one rebind.
- After the last repoint, a process that loads the registry no longer loads the script. An executing route started there refuses where it ran before. An entry-point audit precedes that slice.
- The moved owner code is outside the sanctioned-writer baseline entry until the new entry is signed.

## What is not proven

No test shows that no path returns a frame or a record to an importer; a closed export list shows names, not reachability. The call-site check was measured on one Node version on Linux. No independent reviewer has read the owner code in either form; the control slices of the design are the only independent reading.
