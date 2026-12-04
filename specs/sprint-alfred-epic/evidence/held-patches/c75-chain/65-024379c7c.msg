feat(onboarding): C75 AN inspect names an empty legacy State leftover with its one repair

PO tile 2026-12-03 (follow-up of C75 AA). The ready gate admits a third
warning code, legacy_state_empty_leftover, whose validator checks the exact
producer output (the legacy path and the one rm repair) and that the file
is blank under root; the ready producer pushes it when the authority reads
legacyStateLeftover. inspect shows it as one advisory line and the result
stays ready; a forged entry is PORG-INVALID-OBSERVATION.

Two C75 AN cases in project-onboarding-ready-gate.test.mjs.

AI-Assisted: true
Dispatch: stage-0 (elephant)
