feat(architecture): C75 AI materialize-architecture moves the signed ADR drafts in its own commit

Follow-up of C75 AC (Claude Windows greenfield 070_15 V10). The
materialization calls moveMaterializedDrafts for the approved prospective
decisions; the pipeline-owned writer commit carries the docs/adr/draft-*
deletions and the docs/adr/materialized/* additions as pairs. The signed
companion readers (design-decision-bindings, guard-devplan-policy, the
accepted-contract reader, the plan-approval observation) read the moved copy
when the draft path is absent; every digest check is unchanged.

Cases APM025-029 and two commit-pipeline-owned cases; APM001 and APM021
restated under QG-04.

AI-Assisted: true
Dispatch: stage-0 (elephant)
