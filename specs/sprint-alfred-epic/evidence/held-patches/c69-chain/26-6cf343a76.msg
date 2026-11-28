docs(adr): record what the 0.7.0 review found, settled by the PO tiles of 2026-11-28 (ADR-0006, ADR-0016, ADR-0043, ADR-0057)

- ADR-0016 and ADR-0006: the bundled 2026-08-31 re-review and the
  GH-T1-GH-T7 observation duty are dropped; both decisions stand
  without a review date. The trigger-table rows say so.
- ADR-0043: the -<runner> branch suffix is required only when two
  candidate runners build the same Sprint; a single-runner Sprint uses
  feat/sprint-<slug>.
- ADR-0057: the runner-identity row is closed; the two mechanical
  Follow-up checks are tracked in a new open backlog item for after
  0.7.0 (sprint: none, triage deferred).

AI-Assisted: true
Dispatch: stage-0 (elephant)
