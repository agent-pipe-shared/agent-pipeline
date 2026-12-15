---
schema: pipeline.backlog-item.v1
id: pipeline.candidate-assurance-matrix-strict-regulated-and-gitlab-mr
type: workflow-improvement
owner: pipeline
status: open
created: 2026-12-15
source: "Post-0.7 product-fit and market comparison against Candidate 111 multi-runner greenfield analyses (PO instruction, 2026-12-15: capture as post-0.7 backlog items, nothing for 0.7.0)"
sprint: none
done_when: manual
---

# Surface a unified candidate assurance matrix with a fail-closed strict-regulated profile and GitLab MR parity

## Description

Today, runner- and host-dependent assurance boundaries are reported in separate places: readiness receipts report `reviewerObservation` (e.g., `unobserved` on runners without native subagent observation hooks), Critic reports note whether OS-level read-only isolation was asserted, preflight reports `observationGovernance` (`not-applicable` in consumer repos), and security snapshots record per-scanner applicability. Furthermore, signed merge execution (`pr-merge-executor.mjs`, ADR-0131) covers only GitHub (`gh`) and not GitLab (`glab`), even though GitLab Ultimate is a primary platform in regulated European enterprises.

Regulated adopters need one unified, fail-closed assurance view per candidate and forge parity for GitLab.

## Triggering situation

Post-0.7 market and product-fit review on 2026-12-15 highlighting (a) fragmented assurance claims across readiness, Critic, and consumer preflight in Candidate 111, and (b) GitLab Duo + Ultimate as the closest enterprise platform benchmark.

## Affected artifact

- `plugins/pipeline-core/scripts/audit-pack.mjs` and `plugins/pipeline-core/scripts/finish-feature.mjs`
- `plugins/pipeline-core/scripts/pipeline-start-preflight.mjs`
- `plugins/pipeline-core/scripts/pr-merge-executor.mjs` (and new GitLab MR executor counterpart)
- `docs/adr/0131-pr-flow-signed-pr-merge-executor.md` and `docs/runner-support.md`

## Proposal

1. Emit a unified machine-readable `candidateAssuranceMatrix` per candidate covering five distinct dimensions: observed runtime role/model, Critic host/OS isolation level, project-specific export/DLP boundary enforcement, scanner applicability/coverage, and human signer authority (single vs. multi-signer).
2. Add an optional `strict-regulated` governance profile that fails closed with a typed reason code whenever a required assurance dimension is `unobserved`, `not-applicable`, or `functional-only` on the active runner, backed by a negative fake-data test matrix.
3. Add a closed GitLab Merge Request executor (`glab`) matching ADR-0131's signed GitHub PR-merge boundary so GitLab-hosted enterprises get the same candidate-bound merge flow.

## Triage

- **Decision:** deferred — post-0.7.0 (Track B / v0.9 enterprise target; PO instruction, 2026-12-15).
- **Rationale:** Essential for regulated banking/enterprise pilots and GitLab parity after 0.7.0 delivery and Track A integrations are complete.
- **Date:** 2026-12-15
