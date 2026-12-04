# c75-ag — the close telemetry, `usage-ledger --run` and `--timeline` count refusals, tool calls and net time by one rule (candidate 75)

Closest existing accepted criterion: AC-264 (Spec unchanged, PRD unchanged). Claude 070_15 report V5, PO tile 2026-12-03. Applies after the C75 chain, against the chain clone (the patch is cut against the applied chain, not the real HEAD).

## What it adds (rule `c75-ag-v1`)

- New `lib/usage-counting-rule.mjs`: `countingFacts(format, mainRecords, childRecordSets, { childFile })`, one pass per format (Claude, Codex, Antigravity brain steps). It returns `toolCalls`, `guardRefusals`, `scriptStops`,
  `refusalsByCode`, `netMs`, `humanWaitMs`, `idleMs`, `wallMs`, a `children` block and `countingRule: "c75-ag-v1"`.
  - Tool calls: once by id (Claude tool_use id, Codex call_id, Antigravity step index). A record re-emitted after a compaction names an id seen before and is skipped; a repeated result is skipped too.
  - Refusals, two labelled counts and no unlabelled sum: `guardRefusals` (guard denial `BLOCKED (<hook>): <CODE>`, and in a Claude error result the older `BLOCKED <CODE>`) and `scriptStops` (typed `{"status":"refused"|"blocked","code":...}`).
    Only these exact forms count, so a code-shaped word of a message never does (the existing audit privacy case stays green). A result counts once by its call id, also when its call lies outside the file read.
  - Net time: the runner-comparison rule (report.md, Method, Definitions) over ONE merged event list of the main transcript and its subagent transcripts: waits on the human (turn end, question, approval prompt, a blocking
    proof-wait call and its polling, a proof-wait payload's waited seconds) and gaps over 10 minutes are excluded; a long autonomous stretch counts as work. Reimplemented in lib; nothing is imported from scripts/greenfield-watch.
- `lib/usage-ledger-core.mjs`: defines `COUNTING_RULE`, `COUNTING_IDLE_GAP_MS`, `COUNTING_RULE_TEXT` and exports `REFUSAL_CODE_RE`, `HOOK_DENIAL_RE`, `TYPED_REFUSAL_RE`, `timelineProofWaitMs` (so it imports nothing new: it is in the
  maintenance-window kernel closure). `buildTimeline` takes the facts as its last argument; `totals` is now `{grossMs, humanWaitMs, signatureWaitMs, netMs, guardRefusals, scriptStops, toolCalls, humanTurns}` plus top-level `countingRule`;
  `runUnitsOfDigest` reads `summary.counting` (units carry `guardRefusals`/`scriptStops`, `activeMs` = the rule's net time); `buildRunSummary` names `countingRule` and sums both counts; both renderers print the two labels and a `Counting rule:` line.
- `scripts/usage-ledger.mjs`: `--timeline` computes the facts and merges a Claude main file's `subagents/*.jsonl`. `scripts/runner-transcript-recovery.mjs`: the audit digest summary carries `counting`, computed from the raw records and the child record sets that are in hand there.
- `scripts/finish-feature-support.mjs` `telemetryRunFacts` only: returns `countingRule`, `guardRefusals`, `scriptStops` (no `refusals`).

## New cases in `usage-ledger.test.mjs` (case-completion row needs these names)

- `C75-AG a compaction copy (same message id, same tool_use id, same result) is counted once in --timeline, --run and the close facts`
- `C75-AG a guard refusal and a script stop are counted apart under the same two names, with the same numbers, in --timeline, --run and the close facts`
- `C75-AG a 30,000 s autonomous turn followed by a 15 h wait for the human is about 30,000 s of net time and the wait is human wait`
- `C75-AG --run active time equals the --timeline net time on one transcript with a subagent, as one merged timeline`
- `C75-AG a signature wait and a turn end are not net time in either reader, and the polling that follows a blocking wait stays human wait`
- `C75-AG a code-shaped word in an error message, and a denial quoted in a result that is no error, are no refusal in any reader`
- `C75-AG every reader names the counting rule version c75-ag-v1, in its text and its JSON`
- `C75-AG (codex) a repeated call id and its repeated output count once; a typed stop and a guard denial are counted apart in --timeline and --run`

## Restated existing cases (QG-04; each carries a comment in the test, the figures are the rule's)

The unlabelled `refusals` is gone and net time and human wait follow the rule. Restated: the `--timeline` Claude TOTAL line and JSON totals, the compact-summary totals, the Codex provenance totals (the fixture has no
`task_complete`, so no wait is detected), the Codex and Antigravity TOTAL regexes, the closed `totals` key list helper, three C66-WP1 cases (background proof-wait: human wait 670 s, net 20 s; polled Codex proof-wait: 410 s;
trailing meta row: 900 s human wait), the `--run` Claude case (active 70 s on the merged timeline; the two labelled counts) and the run-summary unit case (fed counting facts; a digest without them has no split and names no rule).

## Checks (clone, commit f0711c0)

- `usage-ledger.test.mjs` 74 of 74; `runner-transcript-recovery.test.mjs` 26 of 26; `finish-feature.test.mjs --name W4b` 2 of 2; `guard-maintenance-window-kernel-closure.test.mjs` 1 of 1. The check test of this patch: 3 of 3 against the chain clone.
- Not run: the architecture and registration checks, the case-completion refresh, full Verify.

## Not changed / not proven

- The new lib module needs an architecture-map assignment (`architecture/map/pipeline-core-lib.md`); left to the coordinator. It is imported by scripts only, so the kernel list is unchanged.
- `auditDigest`/`auditRow` (lib/runner-transcript-recovery-cli-support.mjs, out of scope) keep their own `refusalsByCode` and `toolCallCount`; they are used only for a digest without counting facts.
- `waitClasses.netRunMs` (the per-turn view) and `signatureWaitMs` (the window view) stay in `--timeline` and can differ from `netMs`/`humanWaitMs`. Child session rows in `--run` stay `n/a`; their counts are in the facts' `children` block only.
- Synthetic fixtures only: no real transcript was read.
