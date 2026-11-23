---
schema: pipeline.backlog-item.v1
id: pipeline.shell-grammar-file-is-a-kernel-path-without-capability-placement
type: defect
owner: pipeline
status: closed
created: 2026-10-05
source: "RGGRAM, split out of the read-fix bundle (signed bundle commit 866be2139); Alfred session 2026-10-05."
sprint: alfred
done_when: manual
closed_at: 2026-11-23
closure_repository: self
closure_commit: f6b31c32ea2bc4df8dd4c52b347a11b6d2caf1bb
closure_evidence: plugins/pipeline-core/lib/pins/shell-grammar-file-is-a-kernel-path-without-capability-placement.test.mjs
---

# The shell-grammar file is a kernel path without a capability placement

## Description

RGGRAM: the shell-grammar file is itself a kernel path, needs a capability
placement, and has a fixture issue. It was split out of the read-fix bundle
(commit `866be2139`) and not fixed there.

## Proposal

Give the shell-grammar file a capability placement and resolve its fixture
issue, as its own work item separate from the read-target fixes.

## Triage (filled in by the Elephant of the next Pipeline session)

- **Decision:**
- **Rationale:**
- **Assignment (if accepted):**
- **Date:**

### Blocker analysis 2026-10-22

Read-only survey of the open clauses that the delivery remeasure assigned to native-host, verify-wsl, po-decision or po-signature (evidence: `specs/sprint-alfred-epic/evidence/blocker-analysis-2026-10-22/`). Status key: LINUX-RUN and WINDOWS-INTEROP-RUN are runs an agent can do from the WSL host; HOST-SESSION-NEEDED, PO-DECISION and PO-SIGNATURE are not agent work.

- **PO-DECISION** (decided: D130) — Name the fixture issue the item refers to, or declare that clause out of scope; the backlog text never says which fixture
  The item only says 'has a fixture issue' (RGGRAM split from bundle commit 866be2139) and never names it, so no agent can verify or close that part.

## Re-count 2026-10-29

The pin `plugins/pipeline-core/lib/pins/shell-grammar-file-is-a-kernel-path-without-capability-placement.test.mjs` was run once on a clean clone of HEAD `8848b7000`, after the kernel-path list changed since the earlier 8 of 8: 8 tests, 8 pass, 0 fail. The count still holds.
