---
schema: pipeline.backlog-item.v1
id: pipeline.greenfield.r2.critic-diagnostic-evidence-carry
type: defect
owner: pipeline
status: closed
created: 2026-10-25
sprint: alfred
priority: P1
release: 0.7.0
source: "PO-supplied second Greenfield reports, consolidated under D152"
done_when: manual
closed_at: 2026-11-23
closure_repository: self
closure_commit: e7fc393b2b912e2f031c7a85b30898c669efa492
closure_evidence: plugins/pipeline-core/lib/critic-diagnostic-producer.mjs
---

# Deklarierte Diagnose-Evidenz wird vollständig und kandidatengebunden übernommen

Reported P1;0.7.0. Existing AC relation: AC-170, AC-264. This is a regression/work outcome under existing contracts, not a PRD/Spec amendment or invented original acceptance.

## Evidence

[Consolidated finding ledger](../../specs/sprint-alfred-epic/evidence/greenfield-second-run-2026-10-25/findings.json): AGY2-H06. Reported occurrence, inferred cause and current Source qualification remain distinct.

## Acceptance

Carry the registered immutable diagnostic bundle including its required non-JSON member without a broad extension whitelist; preserve exact content, candidate lineage and stale-content refusals.

Preserve meaningful negative controls and original evidence. Implement and qualify the actual public consumer on the candidate; synthetic method checks are not native attestation. Scheduled batch Critic, final Verify/Security and PO acceptance remain separate.
