---
schema: pipeline.backlog-item.v1
id: pipeline.greenfield.r2.critic-finalizer-original-independence
type: defect
owner: pipeline
status: closed
created: 2026-10-25
sprint: alfred
priority: P0
release: 0.7.0
source: "PO-supplied second Greenfield reports, consolidated under D152"
done_when: manual
closed_at: 2026-11-23
closure_repository: self
closure_commit: 66cc41df5fdb0f13841a2145098738d244bb7300
closure_evidence: plugins/pipeline-core/scripts/session-critic-finalizer.test.mjs
---

# Critic-Finalizer weist selbst verfasste Verdict-Dateien ohne Originalherkunft ab

Reported P0;0.7.0. Existing AC relation: AC-108, AC-245, AC-204. This is a regression/work outcome under existing contracts, not a PRD/Spec amendment or invented original acceptance.

## Evidence

[Consolidated finding ledger](../../specs/sprint-alfred-epic/evidence/greenfield-second-run-2026-10-25/findings.json): AGY2-H03. Reported occurrence, inferred cause and current Source qualification remain distinct.

## Acceptance

Finalization requires the genuine independent Source/host execution and original returned review; a caller-authored verdict or dispatch trailer cannot supply it. Preserve visibly weaker explicitly admitted fallback classification without inventing independent PASS.

Preserve meaningful negative controls and original evidence. Implement and qualify the actual public consumer on the candidate; synthetic method checks are not native attestation. Scheduled batch Critic, final Verify/Security and PO acceptance remain separate.
