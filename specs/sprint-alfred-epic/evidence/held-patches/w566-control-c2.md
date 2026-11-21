# Control slice C2 (trust-anchor slice 2) — result

- Checked commits: scratch clone commits 10d47fae9 (move) and 14e19335a (optimisation) over faa117309, the content of `w566-trust-anchor-slice2-owner-core.patch`.
- Checker: read-only fresh-context subagent (implement-tier model), questions of design section 5 "Control slice C2" plus the optimisation, refused-claim and key-leak questions.
- Verdict: **C2 GREEN**.

| Q | Verdict | Evidence (paths under plugins/pipeline-core/) |
|---|---|---|
| 1 facade still names the cell or the witness map | no | scripts/pipeline-state.mjs; boundary suite asserts the same |
| 2 a core export returns the cell, a frame by reference or the witness map | no | lib/pipeline-state-authority-core.mjs: inspector returns a fresh frozen object (as before); `current()` only through the keyed port |
| 3 install only where the cell was assigned before | yes | six old assignments map one to one to six install calls (three dispatcher frames, dispatcher restore, push-run frame and restore); witness set/delete became bind/drop; boundary suite pins the counts |
| 4 inspector's three conditions unchanged | yes | body byte-identical |
| 5 pinned port list equals the four methods | yes | boundary suite pin against the real core module; the port is frozen |
| 6 port opened lazily, foreign key refused | yes | one open call in the facade accessor, none at load; foreign key throws PS-AUTHORITY-OWNER-FOREIGN |
| 7 key stays module-private | yes | only the load-time claim and the accessor name it |
| 8 optimisation commit behaviour-preserving | yes | four hunks: two error constructions with identical message, name, code, reason, cause; two repeated cell reads folded into one local with no code in between |
| 9 refused claim: non-read routes refuse before any side effect | confirmed | the dispatcher reads `current()` after the read routes and before any write; read verbs still work |
| 10 calibration-verify-commit-transition left the facade; LIB_INVERSION_OFFENDERS one fewer | yes | 4 → 3 entries |
| 11 key leak through a callback | no leak found | the four exports with a deps parameter and the companion branch traced; about 150 other `(deps.x ?? f)(...)` sites not read (they cannot receive the key) |

Observations carried forward:

- After a refused claim the `PS-AUTHORITY-OWNER-UNREGISTERED` error is thrown outside the dispatcher's `try`, so it surfaces as a raw error instead of the typed refusal print with exit 2. Fail-closed, never reached on the canonical facade; to be moved inside the typed refusal path in slice 4.
- The strict reading of a refused claim (every non-read State route refuses) is wider than the design's "a project without a catalogue works as today"; a claim refused in an unmeasured environment (native Windows with a preload, permission model, custom loader) would stop every State write. Named open for the PO; native Windows is unmeasured.
- Both onboarding source lists gained the owner core already in slice 2 (the design names slice 4); its suite is green.

Not proven: no Critic has read slice 2; Full Verify and PO acceptance pending.
