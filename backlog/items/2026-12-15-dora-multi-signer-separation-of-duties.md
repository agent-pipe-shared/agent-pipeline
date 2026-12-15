---
schema: pipeline.backlog-item.v1
id: pipeline.dora-multi-signer-separation-of-duties
type: workflow-improvement
owner: pipeline
status: open
created: 2026-12-15
source: "Post-0.7 product-fit and market comparison against Candidate 111 multi-runner greenfield analyses (PO instruction, 2026-12-15: capture as post-0.7 backlog items, nothing for 0.7.0)"
sprint: none
done_when: manual
---

# Support role-bound multi-signer approvals and separation of duties for DORA Art. 17 compliance

## Description

Under EU DORA RTS (Delegated Regulation (EU) 2024/1774, Art. 17) and comparable regulated change-management regimes, an independent approval function is required: the person requesting or authoring a change must not be the sole approver releasing it.

While `plugins/pipeline-core/lib/critical-human-proof-policy.mjs` (`v3`) already stores multiple `trustAnchors[]` entries per repository, it does not bind keys to distinct governance roles, does not enforce `approverKey !== requesterKey`, and does not support `k-of-n` multi-signature quorums for critical zones or releases.

## Triggering situation

Post-0.7 market and product-fit review on 2026-12-15: both independent runner evaluations identified single-person approval as a primary gap for banking and insurance adoption under DORA Art. 17.

## Affected artifact

- `plugins/pipeline-core/lib/critical-human-proof-policy.mjs` and `critical-human-proof-policy-read.mjs`
- `plugins/pipeline-core/scripts/po-human-approval.mjs`
- `plugins/pipeline-core/lib/po-approval-proof.mjs`
- `plugins/pipeline-core/scripts/audit-pack.mjs`
- `docs/push-release-flow.md` and `docs/audit-and-evidence.md`

## Proposal

1. Extend `trustAnchors[]` entries with typed signer roles (e.g., `requester`, `po`, `independent-approver`, `security-approver`) and per-gate role policies.
2. Add an enforceable separation-of-duties policy check (`approver.publicKeySha256 !== requester.publicKeySha256`) and optional `k-of-n` approval quorum for critical zones, releases, or push gates.
3. Explicitly record in generated audit dossiers that AI Critic review is technical preparation only, while independent human approval is evidenced by distinct verified signer keys.

## Triage

- **Decision:** deferred — post-0.7.0 (Track B / v0.9 enterprise target; PO instruction, 2026-12-15).
- **Rationale:** Core differentiator for regulated enterprise adoption after 0.7.0 and remote CI verification are in place.
- **Date:** 2026-12-15
