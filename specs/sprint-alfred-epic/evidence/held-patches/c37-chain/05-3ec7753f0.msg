feat(pipeline-core): enforce diff-only gates in design and reader review

Add prepare-dispatch design-review and reader-review verbs with generator-stamped
readiness-reviewer briefings (DBG-DESIGN-REVIEW-NOT-GENERATED), refuse question IDs
as blockers (DRR-QUESTION-NOT-BLOCKING) and out-of-diff delta findings
(DRR-DELTA-FINDING-OUTSIDE-DIFF) in design-review-receipt, and extend
check-doc-reader-binding with --delta-snapshot single-stage Round-2 delta closure
and RDB-DELTA-UNCHANGED-DOC enforcement.

AI-Assisted: true
Dispatch: stage-0 (elephant)
