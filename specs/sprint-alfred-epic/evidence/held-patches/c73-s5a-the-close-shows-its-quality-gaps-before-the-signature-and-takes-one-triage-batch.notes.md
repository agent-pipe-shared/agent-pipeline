# c73 S5a — the close names its report-only quality gaps before the signature, one triage call takes many findings and the acceptance limit is named up front, transient run files no longer stop the close

Applies AFTER `c73-s3-a-shown-signing-command-is-recognised-and-the-one-shot-names-every-prerequisite` (the patch is the delta `72038d892..HEAD` of a chain clone that already holds it; against the bare repository it does not apply, so its check test never runs
`git apply`). Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged. Source: the Claude and Antigravity greenfield runs of 2026-11-30 (070_15).

## What changed

1. **Report-only gaps in front of the signature.** `acceptanceQualityGaps` (`lib/close-quality-readback.mjs`) turns the three report-only signals (a dispatch briefed test-first without attested RED, a stage-0 commit without a test, the README that still carries the
   onboarding skeleton) into one line: `signing accepts: 2 slices without RED (a, b); README skeleton`. `qualityGapsOf` / `closeQualityGaps` (`lib/finish-feature-close-messages.mjs`) compute it from the existing readers. The signature stop (plain and merged) puts the line
   at the head of `awaitSignature.poNow` (the signing command stays its last lines), in the stop reason (`Report-only quality gaps, ...`) and as a `qualityGaps` key; the chat-mode question adds it to the repair. The closed-local summary starts with
   `Open quality gaps (report-only, nothing is refused): ...` and carries the same `qualityGaps` key; the three existing warnings and their keys are unchanged. Nothing is refused: no new gate, no new refusal code.
2. **Batch triage.** `security-scan.mjs --record-triage <id> [<id> ...] --decision ... --reason ...` (the flag may also repeat) records every id with one decision and reason, each as its own receipt row, by one atomic replace (`recordTriageReceipts`; `recordTriageReceipt` is
   the one-id call of it). One malformed or unknown id refuses the whole batch with the same typed code as before and names that id; nothing is written. The CLI prints one receipt line per finding, so a single id prints exactly what it printed before.
3. **The acceptance limit is named up front.** `MAX_ACCEPTED_TRIAGE_ENTRIES = 8` (`lib/security-triage-receipt.mjs`) is the one constant; the close's overflow stop reads it instead of the literal. `triageLimitSentence` (`11 findings need triage; acceptance admits at most 8
   accepted-with-reason entries: fix at least 3 of them, ...`, counting entries already standing) is printed in the scan's pending-triage lines and at the start of the repair of `ONESHOT-SECURITY-TRIAGE-PENDING`, before any recording command; it is silent while the open
   findings plus the standing dismissals fit. `--record-triage` records a receipt past the limit and warns on stderr (`triageLimitExceededSentence`); a `fixed` receipt never warns.
4. **Pipeline-owned transient run files.** Measured: the proof-wait Stop check writes its once-per-proof marker `.agent-pipeline/.proof-wait-stop-<runner>-<session>.json` (Codex, Antigravity) or `.claude/.proof-wait-stop-<session>.json` (Claude), untracked; the close writes
   `evidence/verify-candidate.json` one step before the scan. On a rerun of the acceptance call such a path counted as foreign dirt, so the close did not discard its own leftovers and the Verify judged the tree dirty. `isPipelineTransientRunFile`
   (`lib/finish-feature-close-messages.mjs`) names exactly these three shapes in one place: `isCloseHeldOutput` holds them out of the Verify's tree and gives them back byte for byte (the same lane as the Critic exports), and `cleanTreeRouteOf` lists them in their own step
   ("move exactly these out of the work tree, never commit them"), apart from foreign paths; the frozen-candidate Verify now routes a `dirty` status through the same route instead of "fix what the Verify output names and commit the fix". Anything else is still foreign: a lookalike (`.bak`, a sub-directory, another file under `.agent-pipeline/`) and a tracked change are not matched.

## Cases (added to existing suites, none new)

`scripts/finish-feature.test.mjs` "C73 S5a (1)..(3)" (10 cases); `scripts/security-scan.test.mjs` block "C73 S5a" (batch, repeated flag, refused whole batch, constant, up-front lines, warning); `lib/close-quality-readback.test.mjs` "C73 S5a" (2 cases).
`lib/security-triage-receipt.test.mjs` does not exist: the receipt module's cases live in `security-scan.test.mjs` (it imports the lib), as the existing triage cases do. No existing case was weakened, skipped or restated.

## Not changed / not proven

- `plugins/pipeline-core/lib/close-acceptance-record.mjs` (`openChecksOf`, line ~35) still cuts the signed list with the literal `.slice(0, 8)`: outside the write scope. Follow-up: import `MAX_ACCEPTED_TRIAGE_ENTRIES` there.
- The signed acceptance request, the dismissal lines and their cap are untouched; the sentence added to `poNow` is not part of any signed request.
- Not proven: a live Stop-hook marker during a real signature wait (the case writes the marker by hand into the rerun's tree). The Verify producer (`scripts/verify-evidence-producer.mjs`, `candidateIdentity`, outside the scope) exempts only its own output targets, the security
  scan files and `slice-queue.json`, so it still judges any other untracked run file as dirt. Two lanes cover the close: the acceptance rerun holds the run files out of the Verify's tree and gives them back (`discard-own-leftovers`), and the three clean-tree stops that go
  through `cleanTreeRoute` (two signing stops, the acceptance-lane Verify) plus, new here, the frozen-candidate Verify (`verify-candidate-frozen`, which used to say "commit the fix" for a dirty status) name the exact cleanup. A close Verify run by hand outside the close is not routed.
  "Measured" means: the writer of the marker was read (`hooks/proof-wait-stop-check.mjs`, both locations) and `evidence/verify-candidate.json` is written by the close (`finish-feature.mjs`, frozen step); the other writers under `.agent-pipeline/` and `.claude/` were NOT enumerated, so
  the match is deliberately limited to these three shapes. `.claude/.proof-wait-stop-*.json` was not observed on a live Claude run.
- `triageLimitSentence` counts findings still open plus dismissals already standing; it does not count the other `--open-check` entries or the earlier-accepted Critic lines that the overflow stop also counts (`finish-feature.mjs`, `dismissalOverflow`). Seven findings plus
  two open checks can therefore still reach the overflow stop after recording; that stop names the limit and the fix.
- Guard admission of the batch shape was not exercised: the CLI cases run the script directly. `lib/guard/command-catalogue.mjs` lists `security-scan.mjs` only in the help-flag table (no per-argument grammar for `--record-triage` was found), so no change there was made or judged needed.
- `scripts/architecture-fitness.test.mjs` (81 cases) is green with the new import edge `finish-feature-support.mjs` -> `lib/finish-feature-close-messages.mjs` -> `lib/close-quality-readback.mjs`; the architecture boundary check itself and the full Verify were not run (the Coordinator's integrated Verify).
- Not covered by a case: the README row of a project without any README (no gap by design, unit-tested in `close-quality-readback.test.mjs`); a quality gap on a decline (a decline needs no signature, the stop is not reached).
- One unrelated flake seen once: `security-scan.test.mjs` "close postimage CLI: a key in a generated close file stops the close" failed once and passed on the identical rerun; this change does not touch that path.
- Two cases of this patch (frozen Verify dirty route; merged and chat-mode gap line) were added after the first implementation, on review, and were not run RED first; the other ten finish-feature cases, the security-scan block and the readback cases were.
