# c73 S3-A — a shown signing command is recognised, a timed-out wait carries its command, the one-shot close names every prerequisite, the threat-model answers are checked up front

Applies AFTER `c72b-x2-a-closed-feature-residual-acceptance-binds-its-own-feature-and-its-consumption-time` (the patch is the delta `151eeb7d6..HEAD` of a chain clone that already holds it; against the bare repository it does not apply, and its check
test therefore never runs `git apply`). Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged. Source: the Claude greenfield run of 2026-11-30 (report F-1).

## Item 1 — measured cause of the six `GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN` refusals (live transcript, read by line; no transcript text is copied here)

Method: for each refusal the transcript was cut just before the refused call and the call was replayed against the clone's matcher (`claudeProofWaitVisibilityRefusal`, with the script path and `--root` of the clone substituted so the command is
recognised at all), then the records around it were read (assistant text blocks, tool uses, results, timestamps).

| # | proof kind | what the transcript shows before the call | replay against the current matcher | cause |
|---|---|---|---|---|
| 1 | design approval | the signing command and the purpose are in a text block of the SAME assistant message as the wait (records 1 s apart); the identical wait, issued 3.5 s later with no new text, was admitted | admitted | the current message was not yet readable at hook time (inferred, see "not proven") |
| 2 | acceptance | same shape: command, request and proof names all in the text block of the same message; the identical wait was admitted about 14 s later after two reads of unrelated files, still with no new text | admitted | same |
| 3-6 | push (critical) | no assistant text block at all between the push-init readback (where the command sits in a TOOL RESULT) and the four waits; only thinking blocks | refused | correct refusal: the PO never saw the command. The agent repeated the identical wait four times without printing it; the human finally pasted the proof by hand |

No token rule failed in any of the six (not the proof-kind token, not the acceptance test-list tokens, not a reset by `proof-present` or a timeout result, not an earlier turn), so the "accept the command alone / name the missing token" clause of the briefing is
not triggered: the refusal text already names the token it looked for, and that stays unchanged.

Fix (`lib/guard/po-commands.mjs`): the hook input names its own call (`tool_use_id`, passed through unchanged by `evaluate.mjs`). Until the transcript holds that id the current message is not written, so the guard now polls for it (up to about 4 s in 250 ms steps,
stopping the moment the call or the command appears) instead of refusing on a transcript that cannot show the message. Once the call is in the transcript the text before it is too, so a missing command is a real refusal and is reported at once, with the sentence that
re-issuing the same wait without new reply text cannot succeed. If the host never writes the message within the window, the refusal says so and prescribes ONE identical retry. Without an id (older host, Codex, Antigravity) the old 600 ms re-read stays byte for byte.
A wait with no signing command shown at all is still refused (cases 2 and 3 of C73 S3-A, and every existing case).

## Item 2 — proof-wait timeout

Measured: default 570 s, cap 600 s; every printed wait command carries `--timeout 570` itself. In the run the PO needed more than one window (result at 570 s, `awaiting-signature`, exit 0); the agent re-ran the wait as prescribed and the PO signed in a later window.
Not raised: the printers pass the seconds explicitly (so the default is not what runs), the 600 s cap and the 4-window rule are pinned, and a longer foreground limit gains nothing for the background wait. Instead a timed-out wait now carries `signAndWaitPair`
(the signing command and the identical wait, one block) and its repair says to show it only when the PO asks where the command is or it is no longer in view; the silent-wait rule of C29 stays. Limit: a critical mirror (push) proof has no derivable signing command
(`signCommandForProof` is null for it, by design), so its block holds the identical wait and says the signing step printed the command.

## Item 3 — one-shot close (`finish-feature.mjs`, `finish-feature-support.mjs`)

- The triage stop (`ONESHOT-SECURITY-TRIAGE-PENDING`) now carries `unmetPrerequisites` (triage receipts, then `ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED` in signature mode or `ONESHOT-ACCEPTANCE-REQUIRED` in chat mode) and a "Still unmet after this stop" sentence in its repair.
  The list is static knowledge of this stop: the acceptance request and its signing command cannot be printed in the same run, because the receipts commit moves the candidate the request binds. A prerequisite beyond these two (for example an SBOM override) is not predicted.
- Measured on the live result: the first stdout of the acceptance stop was about 10 KB and was cut by the host after `poCommand`; `awaitSignature.poNow`, three keys further down, never arrived, which is why the agent searched the details file. The compact stdout now puts `poNow`
  as a top-level key directly after `stop` and no longer prints its two copies inside `awaitSignature` (`poNow`, `signAndWaitPair`; both stay in `scratch/finish-feature-details.json`). `poCommand` (the copy-safe sign-intent block) stays on stdout and stderr.
- `finish-feature.mjs` stays below 1000 lines; the helper lives in `finish-feature-support.mjs`.

## Item 4 — push threat model (`lib/push-threat-model-materialize.mjs`)

- `normalizePushThreatModelAnswers` (used by the writer and the renderer) now refuses answers holding an email address or a home-directory path, by the rule of the pre-commit private-identifier check (`check-private-identifiers-core` `derivePatterns`: this machine's home path,
  user path and git email, plus any email shape and any POSIX home, macOS home or Windows user-profile path). An scp-style remote (`git@host:org/repo.git`) is not an email. `pushThreatModelAnswerPrivateIdentifier` returns the category and
  `PUSH_THREAT_MODEL_PRIVATE_IDENTIFIER_RULE` names the rule.
- `rewritePushThreatModelAnswers(existingText, answers)`: replaces ONLY the writer's own earlier answered block (rebuilt from its own answers it must equal what the file holds), keeps every other byte and the line endings, and returns null for an unanswered, edited or invalid file.

### Follow-ups (outside the write scope, named, not done)

- `plugins/pipeline-core/scripts/pipeline-state-c34-15.mjs` (the `materialize-push-threat-model` handler, about lines 728-745): add the typed rewrite flag that calls `rewritePushThreatModelAnswers` (today its "already exists" refusal is the only route for an answered file), and print
  `pushThreatModelAnswerPrivateIdentifier(...)` with the rule name instead of the generic "non-blank text of at most 2000 characters" text it prints for a refused set of answers (today an answer with an email exits 2 with that generic text, nothing written). A new flag probably also needs admission in
  `plugins/pipeline-core/lib/guard/sanctioned-args-scripts.mjs` (about line 478, which admits the verb with no arguments only).

## Cases (all added to existing suites, none new)

`lib/signed-proof-wait.test.mjs` C73 S3-A (1)-(4); `scripts/finish-feature.test.mjs` C73 S3-A (5), (6); `scripts/push-init.test.mjs` C73 S3-A (7), (8). No existing case was weakened, skipped or restated.

## Not changed / not proven

- Not proven: that the host writes the current message while the hook runs. The flush cause of refusals 1 and 2 is inferred (replay admitted; the identical retry admitted with no new text), not observed. If the host writes it only after the hook returns, the guard waits the 4 s window and
  then refuses with the retry sentence, as before plus a precise message. The Claude `tool_use_id` is read from the hook input as `guard-dispatch.mjs` already does; no live ceremony was run.
- The Codex and Antigravity routes (no `tool_use_id`) keep the 600 ms re-read.
- The wait default and cap are unchanged. The full Verify was not run.
