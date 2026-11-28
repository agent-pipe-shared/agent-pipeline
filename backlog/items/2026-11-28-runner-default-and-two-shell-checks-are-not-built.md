---
schema: pipeline.backlog-item.v1
id: pipeline.runner-default-and-two-shell-checks-are-not-built
type: workflow-improvement
owner: pipeline
status: open
created: 2026-11-28
source: "PO tile of 2026-11-28 (0.7.0 ADR reconciliation, ADR-0057): close the runner-identity row, keep the two mechanical Follow-up checks open for after 0.7.0"
sprint: none
done_when: manual
---

# The two mechanical checks of ADR-0057 are not built

## Description

[ADR-0057](../../docs/adr/0057-runner-platform-support-is-an-implementation-obligation.md) Decision 4 names properties of runner and platform support that a mechanical check should hold, and its Follow-up orders two of them by value:

1. no gate-critical path carries a literal runner default;
2. every human-copyable command carries both shell renderings.

Neither check exists. `docs/runner-platform-conformance.md` lists "No literal runner default in gate-critical paths" as review only, and `plugins/pipeline-core/scripts/check-runner-manifest-parity.mjs` checks the parity of the Critic runner manifests, which is a different property.

The runner-identity row of the same table (`RUNNER-THREAD-17`) is closed: `backlog/items/2026-08-06-onboarding-lifecycle-plan-hardcodes-the-codex-runner.md`, by re-verification. The 0.7.0 reconciliation addendum of ADR-0057 records that closure.

## Proposal

Build the literal-runner-default check first, as a Verify suite with a closed list of gate-critical paths and a typed finding per literal; then the both-shell-rendering check over the copy-command renderers. Each check lands with its own red-first test.

## Triage

Decision: deferred — after the 0.7.0 release (PO tile, 2026-11-28).
