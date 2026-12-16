---
schema: pipeline.backlog-item.v1
id: pipeline.auto-proof-wait-and-readonly-scratch-harness-mode
type: workflow-improvement
owner: pipeline
status: open
created: 2026-12-16
source: "Candidate 112/113 Claude WSL and Antigravity Windows greenfield analyses (Block B deferred post-0.7 backlog, PO decision 2026-12-16)"
sprint: none
done_when: manual
---

# Auto `proof-wait` re-check on next turn, read-only scratch-harness mode, and `mini` architecture-map maintenance

## Description

Three workflow ergonomics improvements surfaced during Candidate 112/113 multi-runner testing:

1. **Auto `proof-wait` re-check:** When a background `signed-proof-wait` times out or returns before the PO finishes signing, the next user turn ("signiert") still requires manual re-invocation of status/apply commands rather than automatically polling the pending request receipt.
2. **Read-only scratch-harness mode:** Diagnostic analysis scripts under `scratch/*.mjs` can trip `GUARD-DEVPLAN-SCRATCH-SCRIPT-PRODUCT-WRITE` on benign regex or bracket syntax even when they never touch product paths; an explicit read-only mode (or AST/import-based write check) would eliminate false refusals without weakening write confinement.
3. **`mini` architecture-map maintenance:** Follow-up `mini` features that introduce a new source file inside an existing module currently keep the original architecture map static unless the PO reopens design; a lightweight map-currency sync for additive `mini` files would prevent map drift across multi-feature projects.

## Triggering situation

Observed across `Rune_claude_070_112` (WSL) and `Rune_agy_070_112` (Windows) transcripts and reports during design signing waits, post-run diagnostic scripting, and Run 2 `mini` follow-up features.

## Affected artifact

- `plugins/pipeline-core/lib/signed-proof-wait.mjs`
- `plugins/pipeline-core/lib/guard/scratch-script-write-scan.mjs`
- `plugins/pipeline-core/lib/mini-express-plan.mjs`
- `plugins/pipeline-core/scripts/pipeline-state.mjs`

## Proposal

Address the three workflow enhancements in dedicated post-0.7.0 slices:
1. Check any open pending signature request automatically at session resume / post-wait turn entry.
2. Distinguish read-only `scratch/` diagnostic scripts (importing only read APIs) from mutating scripts in `scratch-script-write-scan.mjs`.
3. Provide an additive, hash-verified map refresh step for `mini` features that add files within existing module boundaries.

## Triage

- **Decision:** deferred — post-0.7.0 (PO decision, 2026-12-16).
- **Rationale:** Ergonomics enhancements for v0.8+; 0.7.0 focuses on eliminating hard blockers and runtime/throughput regressions.
- **Date:** 2026-12-16
