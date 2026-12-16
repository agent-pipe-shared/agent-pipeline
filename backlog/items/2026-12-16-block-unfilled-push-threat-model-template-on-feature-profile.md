---
schema: pipeline.backlog-item.v1
id: pipeline.block-unfilled-push-threat-model-template-on-feature-profile
type: security-hardening
owner: pipeline
status: open
created: 2026-12-16
source: "Candidate 112/113 Claude WSL and Antigravity Windows greenfield analyses (Block B deferred post-0.7 backlog, PO decision 2026-12-16)"
sprint: none
done_when: manual
---

# Block unfilled `project/push-threat-model.md` template starting at `feature` profile

## Description

`project/push-threat-model.md` is seeded with a skeleton template during onboarding, and `push-init` binds its SHA-256 into the signed push authorization. However, an agent can currently push a `feature` or `epic` delivery while `project/push-threat-model.md` still contains generic template placeholders rather than project-specific assets, trust boundaries, and threat mitigations.

## Triggering situation

Observed in both `Rune_claude_070_112` and `Rune_agy_070_112` audit reports: the push threat model file existed and hashed cleanly, yet remained largely boilerplate without triggering a blocking pre-push refusal on `feature`/`epic` profiles.

## Affected artifact

- `plugins/pipeline-core/lib/push-threat-model-gate.mjs`
- `plugins/pipeline-core/lib/push-threat-model-materialize.mjs`
- `plugins/pipeline-core/scripts/push-prepare.mjs`

## Proposal

Add a deterministic placeholder/skeleton check in `push-threat-model-gate.mjs` that blocks `push-prepare` / `push-init` on `feature` and `epic` profiles (keeping `mini` advisory-only) when `project/push-threat-model.md` still contains template placeholder markers or lacks project-specific threat entries, with a clear repair pointing to the exact sections to fill before signing.

## Triage

- **Decision:** deferred — post-0.7.0 (PO decision, 2026-12-16).
- **Rationale:** Tightening push gates requires calibrating existing consumer fixtures and onboarding flows after 0.7.0 stabilization.
- **Date:** 2026-12-16
