---
schema: pipeline.backlog-item.v1
id: pipeline.design-draft-checkpoint-push-in-signature-mode
type: requirement
owner: pipeline
status: open
created: 2026-12-13
source: "PO decision of 2026-12-13 (Candidate 103 discussion): allow an explicit, bounded design-draft checkpoint push workflow for teams that want to back up or share work-in-progress PRD/Spec/ADR drafts on a feature branch before plan approval, targeted for v0.7.1"
sprint: none
done_when: manual
---

# Allow bounded design-draft checkpoint pushes in signature mode

## Description

Today, the opt-in checkpoint-push lane (`push-init.mjs --checkpoint`) targets implementation-phase backup pushes on feature branches with a `Checkpoint-Intent` trailer, while design-phase drafts (before `planApproved: true`) have no first-class push route when teams want to back up or share a draft PRD, Spec, or ADR set on a remote branch for collaborative review.

Teams working across devices or reviewing draft specifications in a remote pull request need a narrow, opt-in checkpoint push path during the `draft` / `design` phase that preserves all existing publication boundaries: no bypass of plan approval, Verify, security scanning, Critic review, acceptance, or merge gates.

## Triggering situation

PO question and follow-up decision on 2026-12-13 during Candidate 103 preparation ("würde unsere pipeline eine arbeitsweise zu lassen, bei der man zB auch einen entwurfs stand währned des designs pushen will auf ein repo?" -> "ja vormerken für 0.7.1").

## Affected artifact

- `plugins/pipeline-core/scripts/push-init.mjs`
- `plugins/pipeline-core/scripts/push-prepare.mjs`
- `plugins/pipeline-core/lib/checkpoint-push-approval.mjs`
- `plugins/pipeline-core/hooks/guard-push.mjs`
- `docs/push-release-flow.md` and `plugins/pipeline-core/skills/pipeline-start/references/push-approval.md`

## Proposal

Design and specify an explicit design-draft checkpoint push lane (e.g., `push-init.mjs --checkpoint --design-draft` or equivalent closed opt-in policy) bound to a non-default feature/draft branch namespace (`refs/heads/feat/...` or configured draft prefix), restricted to design/doc/draft paths (or marked clearly with a `Checkpoint-Intent: design-draft` trailer), enforcing pre-push secret scanning (`gitleaks`) and attended human approval (matching `gates.push_approval`), while keeping promotion/merge/publication gates strictly unchanged.

## Triage

Decision: deferred — planned for v0.7.1 (PO decision, 2026-12-13).
