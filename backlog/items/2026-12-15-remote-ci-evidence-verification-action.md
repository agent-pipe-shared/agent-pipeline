---
schema: pipeline.backlog-item.v1
id: pipeline.remote-ci-evidence-verification-action
type: workflow-improvement
owner: pipeline
status: open
created: 2026-12-15
source: "Post-0.7 product-fit and market comparison against Candidate 111 multi-runner greenfield analyses (PO instruction, 2026-12-15: capture as post-0.7 backlog items, nothing for 0.7.0)"
sprint: none
done_when: manual
---

# Ship reusable server-side CI verification actions for GitHub Actions and GitLab CI

## Description

Local PreToolUse hooks and Git hooks live on the developer workstation and cannot enforce their own presence against a bypassed local environment. Regulated teams already rely on server-side branch protection (GitHub Rulesets, GitLab Merge Request Approval Policies) as their non-bypassable enforcement boundary.

Providing a first-class, reusable CI verification action/template lets consumer repositories verify Agent-Pipeline evidence server-side before a pull or merge request can land, connecting the local agent-execution governance chain directly to the hosting platform's merge gate without trying to replace platform governance.

## Triggering situation

Post-0.7 market and product-fit review on 2026-12-15 comparing Agent-Pipeline against GitLab Duo Agent Platform, GitHub Copilot Cloud Agent + Rulesets, and Kosli. Extends the conceptual boundary recorded in `backlog/items/2026-08-28-remote-side-enforcement-is-the-last-instance.md` from documentation/policy guidance into a shippable server-side check.

## Affected artifact

- New reusable GitHub Action / workflow template and GitLab CI template (post-0.7)
- `plugins/pipeline-core/scripts/audit-pack.mjs` and `plugins/pipeline-core/scripts/check-critic-bound-verify.mjs`
- `docs/push-release-flow.md` and `docs/enforcement.md`

## Proposal

Deliver a reusable server-side verification workflow (GitHub Action first, GitLab CI template alongside or immediately following) that inspects a PR/MR head commit and verifies:

1. Candidate commit/tree binding across the Feature Package manifest, Verify receipt, Critic receipt (or valid low-risk mini skip), and security scan snapshot.
2. Cryptographic signature verification of required human approval proofs against the repository's committed `project/critical-human-proof.json` `trustAnchors[]`.
3. Non-zero exit with a concise machine-readable status summary when evidence is missing, stale, or inconsistent, so platform rulesets block merge server-side.

## Triage

- **Decision:** deferred — post-0.7.0 (Track A / v0.8 target; PO instruction, 2026-12-15).
- **Rationale:** Keep 0.7.0 strictly focused on frictionless local multi-runner delivery before adding server-side platform integrations.
- **Date:** 2026-12-15
