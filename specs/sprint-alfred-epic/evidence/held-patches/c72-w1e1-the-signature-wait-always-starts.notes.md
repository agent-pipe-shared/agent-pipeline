# c72-w1e1 — the agent's wait for a PO signature always starts (candidate 72, slice W1-E1, PO tile B10)

Base: the applied chain at `76c3679a0f21ab01eb6cc46b9703238b03066f7e`. Binding: AC-264 is the closest existing accepted criterion (fresh bounded attempt); the PRD and the Spec are unchanged.
Root cause (intake rows B10, D1, C33 and the section "PO tiles, round 1"): in a Windows Claude run the agent started the background `proof-wait` before its reply carrying the signing command was in the transcript.
The guard refused (`GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN`), the agent printed the command and ended its turn with no running wait, and the PO had to type "done". PO decision: the guard keeps proving that the PO saw
the command in chat text; it is not widened to tool results or script output (the existing tool-result-only pins are untouched).

## What it changes

1. `lib/guard/po-commands.mjs`: the NOT-SHOWN repair now says: put the exact signing command in your reply text, issue the IDENTICAL wait command again at once, in the same turn, before ending it, and never end the turn without a running wait. The older wording (final repeat, no tool call after it) stays.
2. `lib/signed-proof-wait.mjs` `awaitSignatureFields` (the one helper behind the design, acceptance, close and push signature steps, so `push-prepare`, `finish-feature` and `pipeline-state-c34-6` all print it) adds `signAndWaitPair`: the signing command and the exact background wait for that proof as one block to copy; `afterSigning` ends with the re-issue rule.
   `scripts/push-init.mjs` `humanGate` names the pair and the re-issue rule.
3. New Claude Stop hook `hooks/proof-wait-stop-check.mjs` (one new `Stop` entry in `hooks/hooks.json`; the existing entries are byte-identical). It uses the transcript reader of the wait guard (`pendingSigningWithoutWait` in `po-commands.mjs`): a `sign-intent` command in assistant TEXT
   (request or intent digest form) for a proof that is not on disk, with no `proof-wait.mjs --proof <that proof>` tool call after it and no `"status":"proof-present"` result, blocks the stop with the exact wait command. Once per pending proof (marker `.claude/.proof-wait-stop-<session>.json`
   written before the block is emitted), never when `stop_hook_active` is true, never without a session id, a readable transcript or a writable marker, and only in a repository under Pipeline governance (`observeGovernanceScope`, like the sibling Stop hooks). A tool result or tool_use input never counts as "shown".
   The sanctioned turn shape (text, background wait, the same text again as the final text) is not pending: only a `"status":"proof-present"` result closes a ceremony, and a wait whose tool result is an error or a guard refusal does not count as started (the D1 shape: refused wait, then the end of the turn). The request/digest tokens are read from the resolved copy-safe rendering (POSIX variable lines and PowerShell `$CMD +=` lines), pinned by a case built from the real `poNowSentence(boundedCopySafeCommand(...))` on both platforms.
4. Windows: `proofReferenceKind` / `observeProofFile` / `waitForSignedProof` normalise a backslash to a slash (a drive-letter path ending in `proof-<64 hex>.json` is a key-directory reference), `proofReferenceProblem` gives the reason, and the `PROOF-WAIT-ARGS` refusal names it (empty, too long, control character, dot segment, absolute without `proof-<64 hex>.json`, relative not below `scratch/`, bad scratch name).
   `parseProofWaitCommandTarget` normalises the path and, for the PowerShell tool, parses with the Windows dialect (the POSIX dialect drops the backslash), so such a wait is judged instead of skipped. A `--proof` value that is still no proof reference (for example a backslash path read by the POSIX dialect of the Bash tool, which would reach the script unjudged) is no longer skipped: it is refused with `GUARD-PROOF-WAIT-PROOF-UNREADABLE`, the reason named and "forward slashes" as the repair.
   A proof-wait without `--root` is refused with `GUARD-PROOF-WAIT-ROOT-MISSING` naming the flag, on all three runners.
5. C33: `readOpenDecisionsForPo` lists a design approval request as "presented, not signed yet" only while there is an active feature and the presentation's `submissionSha256` is the current `planSubmission`'s digest (and no approval binding exists). A booked request (feature closed, or a newer submission) is no longer relayed.

## Checks (clone `scratch/agent-out/c72-w1e1`, `test-in.mjs`)

- RED first (before any production edit): `lib/signed-proof-wait.test.mjs` 0 of 5 pass (missing-behaviour assertions: no "put the exact signing command in your reply text", no `signAndWaitPair`, `proofReferenceKind` of a backslash scratch path null, backslash wait not judged, a booked request still listed);
  `hooks/proof-wait-stop-check.test.mjs` 0 of 5 pass (the hook file does not exist yet, so every spawn exits 1 with module-not-found: a missing-behaviour red, not a harness error in the test).
- GREEN on the final state: `lib/signed-proof-wait.test.mjs` 5 of 5, `hooks/proof-wait-stop-check.test.mjs` 8 of 8, `scripts/push-init.test.mjs` 57 of 57, `scripts/po-human-approval.test.mjs` 272 of 272 (run with `--private-tmp`), `lib/pins/three-runner-happy-path-with-two-po-approvals.test.mjs` 39 pass 0 fail 1 skipped,
  neighbours `hooks/hooks-manifest-shape.test.mjs` 1 of 1 and `hooks/stop-fanout.test.mjs` 24 of 24; `hooks/guard-lifecycle-ready.test.mjs` 458 tests, 455 pass, 0 fail, 3 skipped (run alone, with `--private-tmp`).
- RED outside the write scope, caused by the new hook: `hooks/hook-governance-scope.test.mjs` case RC03C008 ("all current runner hook commands are automatically enumerated"): its `runtime` list on line 19 must gain `proof-wait-stop-check.mjs` (follow-up, one word in one list).
- The delivery check `…check.test.mjs`: patch exists, `git apply --check` exit 0 against the repository, touches only the briefed files.

## Existing pins touched

- `scripts/po-human-approval.test.mjs`: the fixture `C67_STATE` (cases C67TI2-2 and C67TI2-3) gained `activeFeature`, `planSubmission` and the presentation's `submissionSha256`, because the cases assert the open-decision listing of a presented design request and C33 defines "open" as current presentation of an active feature. The assertions themselves are unchanged and still pass; the old fixture was a State no real feature produces.
- `hooks/guard-lifecycle-ready.test.mjs`: one added assertion beside the NOT-SHOWN pin (the new repair wording). No existing assertion changed.

## Not changed / not proven

- Codex and Antigravity: the Stop check is Claude only. Codex runs its Stop event through `hooks/codex-hooks.json` and Antigravity through `hooks/antigravity-stop-hook.mjs`; registering an equivalent there (and reading their transcript shapes in `pendingSigningWithoutWait`) is a follow-up outside this slice's files. The ROOT-MISSING and re-issue wording apply to all three runners.
- `authorize-critical` / `approve-critical` signing commands (critical mirrors) are not recognised by the Stop check: their proof name cannot be derived from the command text. Other printers that build their own signing sentences without `awaitSignatureFields` (`pipeline-state-c34-11/12/13.mjs`, `human-guard-override-c34-6-core.mjs`) belong to other slices and are unchanged.
- `push-init` still ends a timed-out wait as `PROOF-WAIT-TIMEOUT` with a failing exit (intake row B10: "exits 0 with awaiting-signature"); that part was not among the briefed deliverables and is not changed.
- Follow-ups for registration: the two new suites (`lib/signed-proof-wait.test.mjs`, `hooks/proof-wait-stop-check.test.mjs`) need `harness/verify-suites.json` and the capability inventory; the case lists of `po-human-approval.test.mjs` and `guard-lifecycle-ready.test.mjs` did not grow in count (no case-completion row change), and the hook manifest shape pins were not required to change.
- Not run: the full Verify; a live Windows or live Claude Stop ceremony (the hook's block shape `{"decision":"block","reason":…}` follows the existing `stop-suggest.mjs` continuation and is proven by spawned-process cases, not by a live host).
- `po-human-approval.test.mjs` cases of the sign-readiness probe (`R7-6b`, `C21F`, `NVA-SWEEP-F2`, the Agy and Critic export disclosures, `NVA-BL-74`) fail intermittently when the clone is run with the default `/tmp` TMPDIR (a different small set each run, each green alone); with `test-in.mjs --private-tmp` the suite is 272 of 272.
