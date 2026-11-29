# c71-d — the usage ledger counts an open AskUserQuestion as human wait (candidate 71, finding W11)

Applies only AFTER the applied and stamped candidate 70: it edits the same files as the candidate 70 held patch, so it is a delta on that state (it does not apply to the pre-70 checkout; `apply --check` against the integration clone of the applied chain exits 0).
Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it adds

- `lib/usage-ledger-core.mjs`, Claude transcripts: the interval from an `AskUserQuestion` tool call to its tool result becomes a `question-window` event (only when both timestamps exist and the result is not earlier than the call).
- The question windows are merged with the (already merged) signature windows and clipped to the agent turns the same way. What the union adds to the signature windows is the new `questionWaitMs`: a moment inside both a proof-wait and an open question is counted once, as signature wait. Signature wait and the between-turn wait are counted exactly as before.
- `humanWaitMs` includes `questionWaitMs`; `netRunMs` (turns minus waits) subtracts it. `netMs` follows through `humanWaitMs`.
- `questionWaitMs` is an added top-level field of the timeline JSON (`null` for the older Antigravity turn format that records no tool result), so `totals` and `waitClasses` keep their pinned closed shape. The text view shows it on the `Wait classes:` line next to the signature wait (`question wait <s>`).

## Checks

- Suite `plugins/pipeline-core/scripts/usage-ledger.test.mjs`, new cases `C71-D-1` (485-minute open question: question wait 29100 s, signature wait 0, net run 20 s) and `C71-D-2` (question overlapping a proof-wait is not double counted: signature 180 s, question 420 s, human 600 s; a run without a question reports 0). 53 of 53 pass.
- RED before the production edit: both cases failed on `questionWaitMs` being `undefined` (missing behavior, not harness), exit 1.
- The suite file already existed, so no registration is needed; the suite's case-completion row must list `C71-D-1` and `C71-D-2`.

## Not changed / not proven

- Codex and Antigravity: the core parses no question tool name for either format (it pairs only proof-wait calls by command text), so no name was added; their open questions are still counted as before. A follow-up needs the real tool names from a measured transcript.
- The Claude fixture is synthetic; no real overnight transcript was re-measured. No Critic review, full Verify or PO acceptance was run.
- `scripts/usage-ledger.mjs` needed no change.
