---
schema: pipeline.backlog-item.v1
id: pipeline.a-runner-switch-mid-flight-has-no-sanctioned-route
type: workflow-improvement
owner: pipeline
status: closed
created: 2026-11-21
source: "Requirement of a consumer project's PO, relayed by its Elephant session on 2026-11-21 for plan 34: a full runner switch in the same repository on the same machine, Antigravity taking over mid-flight"
sprint: alfred
done_when: manual
closed_at: 2026-11-23
closure_repository: self
closure_commit: 66cc41df5fdb0f13841a2145098738d244bb7300
closure_evidence: plugins/pipeline-core/scripts/runner-switch.mjs
---

# A runner switch mid-flight has no sanctioned route

## Description

A consumer's Claude session held an open split Critic packet (31 of 32 entries returned) and wanted an Antigravity session in the same repository to take over. Checked on 2026-11-21 (candidate 33a):

- **What carries over:** finalize does not read the running runner; it compares the packet with the request (route, session id, model-role binding). The split merge, the PO exception route of ADR-0110 and its host ports read no runner either. The packet can therefore be finished from Antigravity with the identical request through the PO exception route (`entries` scope for the missing entry).
- **What does not:** a new Critic for the missing entry on Antigravity returns under another claimant than the packet's Claude route, so the identical request would no longer match (not measured, expected to be refused). Releasing and re-admitting the range is closed by PR-2 (`SCF-RANGE-ALREADY-ADMITTED`). No route moves an open packet, its approvals, budget grants, dispatch carriers or resume text to another runner.
- **Not measured:** whether approvals lapse when the runner changes at the same plugin state; whether `promptPointer` briefings and `dispatch-budget-grant.mjs` carry on Antigravity; what session registration, route receipts and the usage ledger need for a switch.

## Requirement

A typed, attended runner handover inside one repository: it names every open lifecycle object (open packets, approvals, grants, carriers, resume hints), says per object whether it carries over, must be re-signed or must be restarted, and says so before the switch, not at the first refusal. An open Critic packet can be handed over with its route rebound by the PO, never silently.

## Done when

The handover exists, is runner-neutral (Claude, Codex, Antigravity), and a test switches a session with an open split packet from Claude to Antigravity and finalizes it.
