---
schema: pipeline.backlog-item.v1
id: pipeline.external-immutable-audit-evidence-store-and-versioned-records
type: security-hardening
owner: pipeline
status: open
created: 2026-12-16
source: "Candidate 112/113 Claude WSL and Antigravity Windows greenfield analyses (Block B deferred post-0.7 backlog, PO decision 2026-12-16)"
sprint: none
done_when: manual
---

# External immutable audit-evidence store and versioned dispatch/RED/GREEN records

## Description

Currently, machine-generated dispatch records, RED/GREEN test proofs, and local `evidence/` outputs live inside the working repository or local `.git/agent-pipeline/` state, where an actor with local write access or repository admin privileges can alter history or discard local raw evidence, and `audit-bundle` manifests are unsigned unless paired with an external store.

## Triggering situation

Identified in both `Rune_claude_070_112` and `Rune_agy_070_112` audit-bundle assurance reviews as a primary gap for financial/KRITIS buyers comparing Agent-Pipeline against dedicated immutable change-evidence stores (e.g., Kosli).

## Affected artifact

- `plugins/pipeline-core/lib/audit-bundle.mjs`
- `plugins/pipeline-core/lib/run-audit-manifest.mjs`
- `plugins/pipeline-core/lib/audit-store-resolve.mjs`
- `plugins/pipeline-core/scripts/publication-readback.mjs`

## Proposal

1. Support append-only external evidence sinks (S3 Object Lock / OCI registry / signed Git transparency log) via a pluggable transport adapter behind `audit-store-resolve.mjs`.
2. Version and hash-chain RED/GREEN test logs, dispatch records, and signed bundle manifests into the external sink at close and post-push readback so auditor replay does not depend on local `.git/` or ignored `local-raw/` files.

## Triage

- **Decision:** deferred — post-0.7.0 (PO decision, 2026-12-16).
- **Rationale:** Enterprise compliance feature; not needed for 0.7.0 local-first open alpha.
- **Date:** 2026-12-16
