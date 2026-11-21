fix(close): a residual-accepted Critic round resolves carried earlier findings after a reviewed product correction (ADR-0111, C34-G3)

compileRegisteredCriticReviewLineage marks carried findings fixed only when
receipt.reviewPass is true, because no PO residual acceptance exists yet at
finalize time and lineage records are immutable. When the latest reviewed
round's own open findings are completely covered by a verified PO residual
acceptance, readLapsedCriticFindings now resolves carried earlier findings
once at least one reviewed round after their origin round changed a product
correction path (or an applied Spec addendum names them), while keeping
spec-only or unaccepted courses open. loadResidualAcceptanceDeps also falls
back to .claude/pipeline-state.json on legacy-tier projects, and finish-
feature distinguishes an absent acceptance from one that no longer verifies.

AI-Assisted: true
Dispatch: stage-0 (elephant)
