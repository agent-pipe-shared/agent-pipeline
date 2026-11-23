---
schema: pipeline.backlog-item.v1
id: pipeline.model-role-confirmation-prompt-obscures-required-digest
type: workflow-improvement
owner: pipeline
status: closed
created: 2026-09-28
source: "Attended PO model-role bootstrap: noninteractive Codex shell could not confirm; subsequent terminal input Confirm was rejected; exact displayed digest succeeded and installed bootstrap reused all seven receipts."
sprint: alfred
done_when: manual
closed_at: 2026-11-23
closure_repository: self
closure_commit: c4cd785a502499279fd7c16177eec27a04a01708
closure_evidence: plugins/pipeline-core/lib/pins/model-role-confirmation-prompt-obscures-required-digest.test.mjs
---

# Make model-role confirmation usable on the first attempt

`model-role-bootstrap.mjs` prints the complete JSON readback and asks
`Confirm the displayed mapping digest:`. A human entering `Confirm`, as in
other Pipeline ceremonies, receives NOT-CONFIRMED. The prompt does not show
the expected value next to the input or explain that a 64-character digest
must be copied. A noninteractive Codex shell returns confirmation-required
without offering a concrete attended route for the current session.

The actual ceremony ultimately succeeded. The installed bootstrap then
returned REUSED with seven receipts and the identical confirmed digest.
This is a usability improvement, not evidence that confirmation was bypassed
or that receipt verification failed.

## Acceptance

- Show the expected input clearly at the prompt and explain rejection without
  burying the next step in a large JSON payload.
- A noninteractive result offers a supported attended-terminal route bound to
  the actual observed session, with no invented session or agent confirmation.
- Keep confirmation bound to the exact displayed mapping digest; changed
  proposals cannot consume a previous confirmation.
- Preserve unchanged-mapping receipt reuse and the independently valid V3
  fallback; optional mapping confirmation creates no plan-approval gate.
- Cover interactive success, understandable wrong input, noninteractive
  guidance and unchanged reuse in targeted transport tests.

## Triage

- **Decision:** Strong toil reduction within the existing 0.7 bootstrap scope.
- **Assignment:** Model-role bootstrap CLI and its entry guidance.
- **Date:** 2026-09-28.

## Source progress

The Source bootstrap now prints the exact digest beside the prompt, explains
wrong input, and renders an attended action bound to the observed session,
loaded executable/script, root and runner. Codex/Claude session transfer
requires an attended terminal and refuses conflicting ambient identities;
Antigravity retains native hook observation. It never confirms a mapping
on the agent's behalf.

All 16 targeted cases passed with real completion-FD receipts in
`scratch/0.7-model-confirmation-ux-20260928/verification.json`; the original
ten case bodies are preserved. Bootstrap Source SHA:
`76c41f1d7962b0c824ace4ac63e394e265201c0173a49161bbce9dc0054871ec`.
Combined Verify, independent Critic and installed attended acceptance remain
pending. This progress does not close the item or qualify the final candidate.

### Blocker analysis 2026-10-22

Read-only survey of the open clauses that the delivery remeasure assigned to native-host, verify-wsl, po-decision or po-signature (evidence: `specs/sprint-alfred-epic/evidence/blocker-analysis-2026-10-22/`). Status key: LINUX-RUN and WINDOWS-INTEROP-RUN are runs an agent can do from the WSL host; HOST-SESSION-NEEDED, PO-DECISION and PO-SIGNATURE are not agent work.

- **HOST-SESSION-NEEDED** — Installed attended acceptance of the confirmation prompt on a real Codex or Claude terminal (item says it remains pending)
  An attended human must run the installed model-role-bootstrap in a real Codex or Claude terminal and type the displayed digest; observed: the prompt shows the expected digest, wrong input is explained, REUSED with seven receipts. An agent must never confirm on the human's behalf.
- **LINUX-RUN** — Combined Full Verify including this pin on the WSL run is not stated as complete
  Run lib/pins/model-role-confirmation-prompt-obscures-required-digest.test.mjs (the 16 targeted cases) serially via node scratch/run-in.mjs on Linux; a complete Full Verify including it, with a recorded exit 0, closes the clause.
