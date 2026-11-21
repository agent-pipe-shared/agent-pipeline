feat(critic): cover post-review administration/documentation dispatches by Critic carry-forward (ADR-0112, C34-G2)

A delivered Critic-required dispatch whose commits after a passed or PO-
residual-accepted Critic round touch only administration/documentation paths
could neither register a delta round (FPR-DELTA-NO-CORRECTION) nor bind an
ancestor-only addendum (CLOSE-CRITIC-EVIDENCE-MISSING). A read-only carry
reader (lib/critic-dispatch-carry-read.mjs) now covers such records from
the verified final round when the range carries without content changes,
states the carried count and packet id in the coverage reason, and admits
an explicit addendum on the same terms.

AI-Assisted: true
Dispatch: stage-0 (elephant)
