fix(adr): bind the ADR-0009 decision sidecar to its amended Markdown

The 0.7.0 reconciliation addendum changed the bytes of
docs/adr/0009-session-hygiene-lifecycle.md, so the accepted sidecar's
digest no longer matched and architecture entry readiness reported
decision-sidecar-invalid-or-drifted (Full Verify c69: three red suites,
architecture-entry-readiness-tests and the brownfield entry pin among
them). Only the digest changes; id, status, scope and modules stay.

AI-Assisted: true
Dispatch: stage-0 (elephant)
