---
schema: pipeline.backlog-item.v1
id: pipeline.the-signature-command-reaches-the-po-only-after-the-blocking-wait
type: defect
owner: pipeline
status: closed
created: 2026-11-20
source: "PO observation 2026-11-20 on a live push-signature request in Claude Code, reported by the Elephant session of the other machine (hypothesis not yet confirmed against a transcript)"
sprint: alfred
done_when: manual
closed_at: 2026-11-23
closure_repository: self
closure_commit: 24a8e6a7c75b5e60ae35ca21a04e7d1938555440
closure_evidence: plugins/pipeline-core/scripts/finish-feature.test.mjs
---

# The signing command can reach the PO only after the blocking wait that depends on the signature

## Description

When the Pipeline asks the PO for a signature, the agent is told to hand over the signing command and then, in the same turn, run the blocking proof wait (`waitAction`), which returns only once the proof file exists. In Claude Code the text of a turn appears in the PO's terminal and transcript when the turn is complete, not while a tool call inside it is still blocking. The PO therefore did not see the command before the wait, and it appeared only after the wait had ended, that is after the signature had to exist. The PO reports this happens every time. A second aggravating fact: `push-prepare` prints the command in the middle of a long JSON output.

The cause is a hypothesis of the reporting session: only the late appearance in the transcript is observed. It has to be confirmed on a transcript before a fix is chosen: is a text written before a blocking tool call in the same turn shown immediately, and when is it written?

## Triggering situation

PO session 2026-11-20 on the second machine: the agent wrote the PO sentence with the command and the blocking `proof-wait` call in one turn. The PO found the command in the transcript only after the wait, and asked the agent to analyse this on the other machine.

## Affected artifact

- `plugins/pipeline-core/lib/signed-proof-wait.mjs`: the `afterSigning` instruction ("hand the PO the `poNow` sentence once, as the last thing before the wait ... run `waitAction`"), shared by every signature gate.
- Producers that extend it: `plugins/pipeline-core/scripts/push-init.mjs` (`humanGate`, `awaitSignature`), `plugins/pipeline-core/scripts/pipeline-state.mjs` (the close, acknowledgement, record and maintenance variants that rewrite the sentence), `plugins/pipeline-core/lib/verify-replacement.mjs`.
- `docs/push-release-flow.md` and `plugins/pipeline-core/skills/pipeline-start/references/push-approval.md` where the wait pattern is described.
- The bounded wait rule of `4e00417f9` (one rule for waiting on a signature, the same text in every gate) must stay consistent.

## Proposal

1. Confirm the hypothesis on a Claude Code transcript (text before a blocking tool call in the same turn: written when, shown when).
2. If confirmed, change the pattern so the command is visible before the wait starts. Options from the reporting session, in order of preference: (a) the agent ends the turn right after the command and the wait runs in the next turn or as a background call that returns at once; (b) the tool prints the command first and starts the wait only afterwards; (c) `push-prepare` prints the command last and separately, never inside the JSON. Whatever is chosen must keep the bounded wait (4 windows, then end the turn), the PO-wait accounting and the rule that a changed tree voids the prepared approval.
3. Runner-specific: Codex and Antigravity may show text earlier; the rule must not break them, and the instruction text stays one list for all gates.
4. Add a test that pins the instruction (no wait in the same turn as the command, or the command printed before the wait), and a readback in the next greenfield report.

## Triage (filled in by the Elephant of the next Pipeline session)

- **Decision:**
- **Rationale:**
- **Assignment (if accepted):**
- **Date:**
