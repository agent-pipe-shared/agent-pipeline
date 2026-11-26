# c67 TS2 — the signing sentence is repeated as the final text of the turn, and a hook shows a pending signature's poNow to the PO (candidate 67)

Applies on the applied chain at the head of candidate 66x (base `390c4f822`); it touches nothing the other held patches of candidate 67 touch beyond the nine files listed under "Changed files". Source: T39 of
`specs/sprint-alfred-epic/plans/c66-toil-sweep.md` and the backlog item "the signature command reaches the PO only after the blocking wait". PO report 2026-11-27 on the installed 66x: in Claude Code the signing output
is still swallowed. Criterion binding: AC-175 is the closest existing accepted criterion (a fresh bounded attempt under its unchanged text); the PRD and the Spec are unchanged.

## Why

The remote and desktop views fold the text that precedes a tool call together with it; only the final text of a turn is reliably shown. Until now the turn ended on the background `waitAction` call, so the sentence
that carried the signing command was folded away. The Claude guard (`GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN`) correctly refuses a wait before an earlier assistant text holds the command, so the order "wait first, sentence last"
is not available; the guard stays as it is.

## What it changes

Two layers.

1. Instruction. `awaitSignatureFields().afterSigning` (`lib/signed-proof-wait.mjs`) keeps today's order (the poNow sentence first, then `waitAction` as a background call) and adds: once the background call has started,
   write the same poNow sentence, including its command lines, once more as the final text of the message, with no tool call after it, and end the turn. That second copy is the only permitted repeat; "no repeated signing
   command between waits" still holds for every later window. The opening, the "PO sees only message text" sentence, the Order sentence, the bounded wait (four windows, `PROOF_WAIT_GIVE_UP`), the po-wait accounting and the
   `silently` rule are unchanged, and the fragment `then read the next step from the same inspect readback` is byte-identical (the two callers that rewrite it are not edited). The repair text of the two refusals in
   `lib/guard/po-commands.mjs` (text only, no decision logic) and `skills/pipeline-start/references/push-approval.md` carry the same final-repeat rule.
2. Relay-independent display, Claude only. The existing PostToolUse hook `hooks/claude-task-output-scope-posttool.mjs` (already wired for Bash and PowerShell; `hooks.json` is not edited) now also prints one
   `{"systemMessage": "..."}` object when a Bash/PowerShell result's stdout is JSON (or ends in a JSON object) with a non-empty string `poNow` beside a `waitAction` object, at the top level or one object level down
   (`awaitSignature`, `humanGate`). The text is the fixed lead `Signature needed - run this command in your own terminal:`, a newline and the poNow sentence verbatim, at most 4000 characters. The task-output scope record
   is written first and exactly as before; the hook never blocks and exits 0; any parse failure, an oversized stdout (over 1,000,000 characters) or a different tool is a silent no-op. The systemMessage shape is the one
   `stop-suggest.mjs` already emits.

## Changed files

`lib/signed-proof-wait.mjs`, `lib/guard/po-commands.mjs`, `skills/pipeline-start/references/push-approval.md`, `hooks/claude-task-output-scope-posttool.mjs` (all under `plugins/pipeline-core/`), plus the tests
`hooks/claude-task-output-scope-posttool.test.mjs` (case count 2 to 7, including one case built from the real `awaitSignatureFields` output printed the way push-init and the inspect readback print it) and
`lib/pins/three-runner-happy-path-with-two-po-approvals.test.mjs` (two new cases, one of them also asserting that the new turn shape stays admitted by the proof-wait guard: text, background start, the same text again,
timeout, retried wait; and that a completed ceremony's final repeat does not admit the next ceremony's wait; one existing assertion restated in place, see below).
That pin file was already 1194 lines at the base (over the 1000-line bound) and is now about 1252; the boundary policy lists no exception for it, so the Coordinator checks the ratchet.

## Checks (run in the slice clone, one suite at a time)

- RED before the first production edit: hook suite 6 cases, 3 failed (`CTPH003`, `CTPH005`, `CTPH006`, `Unexpected end of JSON input` from the empty hook output); the two new three-runner cases failed with
  `the instruction names: once more as the final text of the message` and `the repair names the final repeat`.
- GREEN: hook suite 7/7; three-runner pin 40 tests, 39 pass, 0 fail, 1 typed skip (the per-runner host proof, unchanged); `push-init.test.mjs` 49/49; `push-prepare.test.mjs` 102/102;
  `pipeline-state.test.mjs` 1/1; `po-human-approval.test.mjs` 253/253; `push-approval-doc-names-the-transport-credential-route.test.mjs` 5/5; `push-release-flow-docs-contract.test.mjs` 11/11;
  `pipeline-start-v3.test.mjs` 9/9; `generate-elephant-role-prohibitions.test.mjs` 13/13; `hook-governance-scope.test.mjs` 9/9. The counts are quoted from the printed runner output; no machine-written evidence file was made.
- Producer depth: every real producer of the `awaitSignatureFields` shape prints it at the top level or one object level down (push-init `awaitSignature`, push-prepare `report` fields, the inspect readback's `nextAction`,
  finish-feature extras); a producer nested deeper would stay silent in the hook, and the instruction layer still applies.
- The guard refusal pins (C47 and C66 F13 cases) pass unchanged; the refusal codes and decisions are the same.
- `c67-ts2-signing-command-ends-the-turn.check.test.mjs` 3/3: the patch exists, `git apply --check` against the repository root exits 0, and it touches only the listed files.

## Restated in place

One existing assertion changed because the old wording is gone: the C29-C9 pin on `afterSigning` (three-runner pin) required `make the sentence the last text of this message, start waitAction right after it as a
background shell call ... then read the next step ...`. It now requires `make the sentence the last text before the wait and start waitAction right after it as a background shell call ... once more as the final text of
the message ... then read the next step from the same inspect readback. A runner without such a wake`. The push-init, push-prepare and pipeline-state pins assert other text and needed no change. One new case
had a capital `Once` at a sentence start; its regex became case-insensitive (spelling, not weaker).

## Not changed / not proven

- Not changed: `GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN` and `GUARD-PROOF-WAIT-FOREGROUND` decision logic, `hooks.json`, `scripts/pipeline-state-c34-12.mjs`, `lib/verify-replacement.mjs`, the push-init, push-prepare and
  pipeline-state tests.
- The cause is not confirmed on a transcript (this runner has no trusted transcript source). Layer 2 exists so that visibility no longer depends on the agent's relay or turn order.
- Not proven in a live Claude Code run: whether the final-text repeat is shown, and whether the hook's systemMessage appears in the chat view. PO readback: in the next local signing test, the command shows in the chat view
  (as the hook line, the final text, or both).
- The 4000-character cap cuts a longer sentence at the limit without a marker (a copy-safe command is far shorter in practice).
- The hook shows the sentence on every matching shell result, so a push-init result that is re-printed shows it again; a repeated display is cosmetic.
- The full Verify run was not made (Coordinator owner). The hook test is registered already; no new test file is added besides the briefed check file.
