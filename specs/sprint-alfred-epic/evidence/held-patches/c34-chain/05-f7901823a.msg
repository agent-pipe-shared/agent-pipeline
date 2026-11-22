feat(guard): write-protect closed-feature artifacts and warn on no-feature product edits (ADR-0113, C34-F2)

- Permanently block edits to a closed feature's PRD, spec.md, and acceptance
  files in both hooks/guard-devplan.mjs and lib/guard-devplan-policy.mjs
  (GUARD-CLOSED-FEATURE-ARTIFACT), while keeping the close commit itself
  unblocked.
- Admit product-code edits when no activeFeature is set with a warning naming
  feature start or mini (GUARD-DEVPLAN-NO-ACTIVE-FEATURE), while keeping
  between-feature handover, docs, backlog, and draft specs silent.
- Record ADR-0113 and register it in docs/adr/README.md and
  governance/observation-doc-governance.json.

AI-Assisted: true
Dispatch: stage-0 (elephant)
