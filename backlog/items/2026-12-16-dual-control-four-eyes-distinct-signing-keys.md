---
schema: pipeline.backlog-item.v1
id: pipeline.dual-control-four-eyes-distinct-signing-keys
type: security-hardening
owner: pipeline
status: open
created: 2026-12-16
source: "Candidate 112/113 Claude WSL and Antigravity Windows greenfield analyses + DORA Art. 17 market review (Block B deferred post-0.7 backlog, PO decision 2026-12-16)"
sprint: none
done_when: manual
---

# Enforce optional four-eyes / dual-control separation with distinct Ed25519 signing keys

## Description

In regulated environments (e.g., DORA RTS (EU) 2024/1774 Art. 17, BAIT/VAIT, KRITIS), change initiation and change approval/release must be performed by organizationally distinct actors. Today, a single `keyReference` in `project/critical-human-proof.json` can sign design approval, final product acceptance, push authorization, and human guard overrides for the same feature.

## Triggering situation

Highlighted in both the Candidate 111 regulatory comparison and the Candidate 112/113 greenfield audit reviews: single-operator key reuse is appropriate for solo/small teams and open alpha, but regulated enterprise teams require role-separated keys (requester vs. approver / release authority).

## Affected artifact

- `plugins/pipeline-core/lib/critical-human-proof-policy.mjs`
- `plugins/pipeline-core/lib/po-approval-proof.mjs`
- `plugins/pipeline-core/scripts/po-human-approval.mjs`
- `plugins/pipeline-core/lib/close-acceptance-record.mjs`

## Proposal

Add an opt-in `separationOfDuties` policy block in `project/critical-human-proof.json` mapping key references to roles (`requester`, `approver`, `security-reviewer`, `release-authority`) and requiring distinct `keyReference` identities across configured gate pairs (e.g. design-approval vs. acceptance/push, or guard-override vs. release). Preserve single-key ergonomics by default when `separationOfDuties` is absent.

## Triage

- **Decision:** deferred — post-0.7.0 (PO decision, 2026-12-16).
- **Rationale:** Enterprise/regulated tier capability; out of scope for 0.7.0 open alpha.
- **Date:** 2026-12-16
