---
schema: pipeline.backlog-item.v1
id: pipeline.lean-feature-route-and-compact-approval-ux
type: workflow-improvement
owner: pipeline
status: open
created: 2026-12-15
source: "Post-0.7 product-fit and market comparison against Candidate 111 multi-runner greenfield analyses (PO instruction, 2026-12-15: capture as post-0.7 backlog items, nothing for 0.7.0)"
sprint: none
done_when: manual
---

# Introduce a lean feature route and compact PO approval presentation to reduce delivery overhead

## Description

Candidate 111 greenfield benchmarks show a wide economic gap between profiles: the `mini` profile completed a verified, signed, pushed change in roughly 11.5 minutes net (comparable to native delivery), whereas the full `feature` profile carried significant wall-clock and token overhead driven by multi-round late Critic loops, verbose multi-shell terminal approval blocks, and rigid full-ceremony defaults.

To make the economic break-even compelling for everyday team use without weakening auditability on high-risk work, the pipeline needs a leaner standard `feature` path and lower-friction human approval presentation.

## Triggering situation

Post-0.7 market and product-fit review on 2026-12-15 evaluating Candidate 111 runtime/token telemetry and PO UX observations across Claude Code and Codex.

## Affected artifact

- `plugins/pipeline-core/lib/critical-action-approval-card.mjs`
- `plugins/pipeline-core/lib/copy-safe-command.mjs`
- `plugins/pipeline-core/templates/prompts/` (design, vertical-slice, and Critic delta templates)
- `docs/operating-model.md` and `docs/usage.md`

## Proposal

1. Render a compact, localized PO approval card showing separated decision effects, a single copy-safe signing command tailored to the detected host shell (with alternate-shell and technical hash details collapsed/secondary), while keeping proof polling and consumption automatic.
2. Promote early interface-invariant regression checks at the vertical-slice milestone so shared contract defects are caught before broad implementation waves and multi-round late Critic churn.
3. Design a risk-tiered `feature-lean` calibration (between `mini` and full `feature`) that keeps mandatory signed design/acceptance/push bindings and candidate-bound Verify while escalating to multi-slice Critic splits only on declared risk triggers.

## Triage

- **Decision:** deferred — post-0.7.0 (Track A / v0.8 target; PO instruction, 2026-12-15).
- **Rationale:** Systematic runtime and UX streamlining builds on top of the stabilized 0.7.0 baseline and should be evaluated with brownfield/compliance pilot metrics.
- **Date:** 2026-12-15
