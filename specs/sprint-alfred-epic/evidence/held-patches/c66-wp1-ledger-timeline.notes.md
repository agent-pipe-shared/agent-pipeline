# c66-wp1 — the usage-ledger timeline classifies in-turn signature waits and agent-side stalls

Apply order: this patch is the delta on top of the held patch c66b (it edits the same files). It does NOT apply to a checkout without c66b; apply c66b first, then this one. The patch
touches only `lib/usage-ledger-core.mjs`, `scripts/usage-ledger.test.mjs` and `skills/pipeline-start/references/transcript-forensics.md` under `plugins/pipeline-core/`.
Criterion binding: AC-175 is the closest existing accepted criterion (a fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged. Plan: S9 changes A to C, WP-1.

## What it changes

- A. Signature wait by interval (Claude and Codex): a `proof-wait.mjs` call opens a window that closes at its paired result; a Claude background start closes at the completion notice naming the call, or at the next
  proof-wait call. Windows closer than 120 s merge (a polled Codex wait counts first call to last result), overlaps merge, and the window is clipped to the agent turns so a gap already counted as human wait is not counted
  twice. The payload `waitedSeconds` is the fallback only when the call is not in the file (the old fixtures keep their totals). A background start with no notice and no later proof-wait call counts nothing (not guessed).
- B. Agent-side stall: a Claude turn that started a `Task`/`Agent` call or a background command (not a proof-wait) with no recorded return leaves a between-turn gap that is `unattendedMs` (per turn `unattendedAfterMs`,
  `openChildren`), not human wait, not net. Codex and Antigravity record no child start and return: `n/a` (null).
- C. `waitClasses.netRunMs` = turn durations minus in-turn signature wait; `waitClasses.outsideTurnsMs` = time before the first human message plus after the last turn. Text gains a `Wait classes:` line.
- Added fields only: `totals` keeps its closed shape (existing exact-shape assertions untouched); new fields sit in `waitClasses` and in the human-turn rows. `netMs` keeps its formula but now also subtracts unattended time.
- The forensics reference describes the classes and says reports made with an earlier ledger must be re-read.

## Checks

RED (clone, before the production edit): `usage-ledger.test.mjs` 4 of 42 failed (signature wait 0 vs 602000; polled wait 180000 vs 310000; no `unattended` field; no `outsideTurnsMs`).
GREEN: `usage-ledger.test.mjs` 42 of 42 (4 new C66-WP1 cases). One expectation of mine was corrected before the implementation (outside turns = 300 s before + 900 s after = 1200 s, not 900 s): arithmetic, not a weakening.

## Not changed / not proven

- `netMs` is not redefined as the plan's change C describes: the Codex case in the existing suite asserts `netMs` 10000 with 1 s of pre-first-turn time, so the corrected figure is the new `netRunMs`; the older field stays for earlier forensic scripts.
- Antigravity step form has no unattended fixture: that transcript layout records no child start and return as far as the code and the existing fixtures show, so the field is `n/a` there; the plan's fixture for it was not built.
- The three corrected synthesis totals were not re-measured against the real transcripts (no real content is used). Merging windows closer than 120 s is a chosen constant, not measured.
- No new test file; the cases are in the registered `usage-ledger.test.mjs`. The full Verify was not run.
