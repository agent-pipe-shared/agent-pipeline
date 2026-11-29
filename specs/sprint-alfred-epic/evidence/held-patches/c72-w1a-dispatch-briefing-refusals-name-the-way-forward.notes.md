# c72-w1a — dispatch-briefing refusals name the offending field, the right flag and the way forward

Applies on the applied chain at `76c3679a0` (the clone base). Source binding: criterion AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.
Field findings: `specs/sprint-alfred-epic/plans/c72/intake-findings.md` rows B6, B25, B32, C1, C20, C21, C26, C43.

## What it changes

- B32: `DBG-PACKAGE-PATH-MISSING` ends with the exact JSON to add (`"newFiles": [<the missing files>]`, and the same files in `paths`); `DBG-PACKAGE-FIELD-MISSING` prints an example value per field (strings and lists). The `newFiles` exemption itself already existed and is unchanged.
- C1: the `node --test` directory check reads command tokens only; a token starting with `(`, `#`, `;`, `|`, `&`, a lone dash or em dash, or ending in `;`, ends the command, so prose after the test paths is never read as a directory. A real directory argument before the prose is still refused.
- B25 (message part): `DBG-RULESET-LOCK-HELD` states a holder that was live when first seen and is gone now as one fact (`first seen live and gone while this build waited`), one pid, one repair command.
- B6 (bug part): `DBG-VERTICAL-SLICE-FIRST` (refusal and warning) names the plan's slice ids and what releases the module (an integrated package outside them, with a journey criterion) plus `slice-queue.mjs wave --queue <queue file>`; `DBG-MODULE-NOT-RUNNABLE` names the releasing slice ids and the same command. No new package field.
- C20: the `DBG-SETTLED-PENDING-HEAL` warning says in one line that the build is read-only and did not heal, then prints the exact `routine-repair run heal` command (unchanged argv).
- C21: `validateItemDeliveryBriefing` returns `detail: { field, condition }` next to the unchanged `NGHR-ITEM-DELIVERY-SHAPE` code (diagnostic function runs only after the unchanged shape rules refused); `parseNativeGoldfishBriefing` carries it, and `DBG-BINDING-INVALID` prints `at <field>: <rule>` and a repair.
- C26: the default per-test timeout flag of generated briefings is `--test-timeout=120000` (was 600000). Six existing assertions that pinned the old default value were restated (lines of the C66 TC1 T25 case and one build-text assertion); no other existing case changed.
- C43: `DBG-FLAG-UNKNOWN` of build/probe says `<flag> is not a flag of <verb>` and lists the admitted flags, binding lists all of its flags; `DBG-CHECK-DOCUMENT-MODULE` (no module) gives an example with `module`, `modulePlan` and `document:`; `ARCHITECTURE-DESIGN-PATH-INVALID` of the PRD path now carries `field: planPath` and the expected form (also through the draft inspector's outer catch).
- `--help`: `--help` alone already printed the usage and exited 0 on the base (case `public --help ...` pins it). `<verb> --help` stays refused (an existing case pins exit 2); only its message now names the way forward (`dispatch-briefing.mjs --help` on its own).

## RED first (quoted from the clone run before any production edit)

- `C72 B32`: `AssertionError: the package names paths that do not exist: app/core/a.js, app/core/a.test.mjs; repair: correct each path, or list it in both "paths" and "newFiles" ...` (no exact `"newFiles": [...]` JSON).
- `C72 C1`: `node --test tests/a.test.mjs (the tests that cover the retry)` refused with `DBG-CHECK-NODE-TEST-DIRECTORY ... passes the directory tests`.
- `C72 B25`: message lacked `first seen live`.
- `C72 B6` (feature): message had no `slice-core, slice-api` and no `slice-queue.mjs wave`.
- `C72 C21` and `NGHR18`: `detail.field` was `undefined`, expected `criterionLocator.sourceSha256`.
- `C72 B-help`, `C72 C43`, `C72 C20`, `C72 C26`: old messages and `--test-timeout=600000`; `C72 C43` (architecture): `field` undefined, expected `planPath`.
All nine dispatch-briefing cases, `NGHR18` and the architecture case failed before the edits and pass after.

## Checks (clone, one suite at a time)

- `dispatch-briefing.test.mjs`: 276 of 276 pass (nine new `C72 ...` cases).
- `native-goldfish-host-return.test.mjs`: 18 of 18 pass (new case NGHR18).
- `architecture-design.test.mjs`: 42 of 42 pass (one new case).
- `c72-w1a-...check.test.mjs`: patch applies to the real HEAD and touches only the ten briefed files.

## Not changed / not proven

- B25 lock leak: neither `build` nor `probe` takes the registry lock (both only read it), so there is no lock of this command to release in a `finally`; the leaking acquirer is in the batch of `prepare-dispatch.mjs` (another slice's file) or the registry library. Only the message and repair part is delivered. Follow-up for that slice.
- C20 self-heal: build stays read-only; it says so and prints the command, it does not run `heal`.
- The shape rules of `native-goldfish-host-return.mjs` are untouched (only added `detail`); the host commit path that reads the code is unchanged.
- The `native-goldfish-host-return.test.mjs` suite grew by a case: it needs its case-completion row (follow-up). `dispatch-briefing.test.mjs` is far over 1000 lines already (existing exception).
- Full Verify not run.
