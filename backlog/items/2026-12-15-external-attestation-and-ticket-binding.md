---
schema: pipeline.backlog-item.v1
id: pipeline.external-attestation-and-ticket-binding
type: workflow-improvement
owner: pipeline
status: open
created: 2026-12-15
source: "Post-0.7 product-fit and market comparison against Candidate 111 multi-runner greenfield analyses (PO instruction, 2026-12-15: capture as post-0.7 backlog items, nothing for 0.7.0)"
sprint: none
done_when: manual
---

# Bind external change-ticket references and emit standard attestation exports for Kosli, GitHub, and ITSM

## Description

Regulated enterprises already operate change-management systems (Jira Service Management, ServiceNow, GitHub Issues) and immutable external evidence stores or attestation pipelines (Kosli, GitHub Artifact Attestations, GitLab Compliance, SIEMs). Agent-Pipeline should not attempt to replace those systems; instead, it should act as the upstream pre-merge evidence producer that feeds them cleanly.

Today, feature intents have no first-class external change-ticket field and `governance-export.mjs` / `audit-pack.mjs` do not emit an industry-standard in-toto / SLSA-compatible attestation statement ready for ingestion by external evidence stores.

## Triggering situation

Post-0.7 market and product-fit review on 2026-12-15 comparing Agent-Pipeline against Kosli, Harness, Jira Service Management, and GitHub Artifact Attestations.

## Affected artifact

- `plugins/pipeline-core/scripts/governance-export.mjs`
- `plugins/pipeline-core/scripts/audit-pack.mjs`
- `plugins/pipeline-core/scripts/pipeline-state.mjs` and feature metadata schema
- `docs/governance-event-export.md` and `docs/audit-and-evidence.md`

## Proposal

1. Add an optional, validated `changeTicketRef` field (e.g., ITSM ticket ID or issue reference) to feature registration and approval intents so every downstream receipt and audit dossier links back to the organization's change record.
2. Add a sanitized, secret-free in-toto / SLSA-compatible attestation projection to `audit-pack.mjs` / `governance-export.mjs` that maps candidate commit/tree, Verify, security, Critic, and human approval digests into a standard envelope ingestible by Kosli, GitHub Artifact Attestations, GitLab compliance pipelines, or SIEM/ITSM webhooks.
3. Keep export strictly one-way and non-authoritative (preserving the existing boundary in `docs/governance-event-export.md`).

## Triage

- **Decision:** deferred — post-0.7.0 (Track A / v0.8 target; PO instruction, 2026-12-15).
- **Rationale:** Positions Agent-Pipeline as an interoperable upstream evidence producer for existing enterprise platforms after 0.7.0 ships.
- **Date:** 2026-12-15
