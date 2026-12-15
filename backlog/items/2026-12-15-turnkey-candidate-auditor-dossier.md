---
schema: pipeline.backlog-item.v1
id: pipeline.turnkey-candidate-auditor-dossier
type: workflow-improvement
owner: pipeline
status: open
created: 2026-12-15
source: "Post-0.7 product-fit and market comparison against Candidate 111 multi-runner greenfield analyses (PO instruction, 2026-12-15: capture as post-0.7 backlog items, nothing for 0.7.0)"
sprint: none
done_when: manual
---

# Generate a turnkey single-projection candidate auditor dossier at feature close

## Description

Although Agent-Pipeline already ships `audit-index.mjs`, `audit-pack.mjs`, `audit-bundle.mjs`, and `evidence-viewer.mjs`, consumer-repo audits still require assembling scattered files across `specs/<feature>/`, `evidence/`, `project/`, and private publication readbacks, and tracked `docs/state.md` can display a stale pre-push status next to a valid private push readback.

For regulated teams, cutting audit preparation time from hours to minutes is the primary economic justification for adopting the pipeline. Feature close should produce a single, secret-free, offline-verifiable auditor dossier by default without manual policy-pack plumbing.

## Triggering situation

Post-0.7 market and product-fit review on 2026-12-15 based on Candidate 111 greenfield analyses, where reconstructing the audit trail across files and verifying publication status required substantial manual effort. Complements `backlog/items/2026-11-01-feature-close-audit-has-no-policy-pack-for-a-consumer.md`.

## Affected artifact

- `plugins/pipeline-core/scripts/audit-index.mjs`
- `plugins/pipeline-core/scripts/audit-pack.mjs`
- `plugins/pipeline-core/scripts/finish-feature.mjs`
- `plugins/pipeline-core/scripts/evidence-viewer.mjs`
- `docs/audit-and-evidence.md`

## Proposal

Extend consumer feature close and post-push readback to emit a single deterministic, secret-free candidate auditor dossier (machine-readable JSON index + human-readable offline Markdown/HTML summary) derived from one canonical projection:

1. Include candidate commit/tree hashes, design approval, Verify receipt, security snapshot, Critic disposition, acceptance record, overrides (scoped strictly to the active feature window), and publication readback status.
2. Render an explicit per-acceptance-criterion evidence class (`domain-test`, `desktop-browser`, `manual-device`, or `open`) so static browser smoke checks are never conflated with end-to-end or physical device verification.
3. Support an offline replay/verification command that flags any discrepancy between committed artifacts, local state, and remote publication readback.

## Triage

- **Decision:** deferred — post-0.7.0 (Track A / v0.8 target; PO instruction, 2026-12-15).
- **Rationale:** Packaging and auditor ergonomics belong immediately after 0.7.0 once the core close path is stable across all three runners.
- **Date:** 2026-12-15
