# c70-v — the compact re-grounding names the running slices beside a stale head, the status projection labels it, and the slice-queue CLI names a missing slice id or queue (candidate 70, slice V, intake X8 and X9)

Applies after the held patch C70 waves 1 to 7 and the ADR-0056 T1 addendum (it edits the same files; it is the delta over that chain base and does NOT apply to the plain repository; `git apply --check` against the C70 integration clone exits 0). Criterion binding: AC-264 is the closest
existing accepted criterion; the PRD and the Spec are unchanged. Source: Codex greenfield 2026-11-28, triage rows X8 and X9 (both "not confirmed yet": reproduce first, change only what a fixture confirms).

## Reproduction results

X8, "after a compaction the projection showed a stale design queue head while implementation ran":

- The stale-head LABEL already existed in the hook (C28: `queueHeadLag` in `lib/continuity-state-support.mjs`, used by `resolveRegroundProjection`). Fixture (real compact hook on a real state file, feature in `implementation`, head `kickoff-promotion/promote-kickoff`, no dispatch):
  `QUEUE-HEAD-LAGGING`, `nextAction` null, no `CONTINUATION` line, state bytes unchanged. That part does not reproduce; the two cases that record it passed against the unchanged hook.
- The reported symptom reproduces once the fixture also has the running implementation slice (a slice queue plus an in-progress dispatch record, the `PIPELINE_FANOUT_CONFIG` route): the message labelled the head and printed only `Fan-out: 1 ready, 1 live, ...`, so the work in progress was named nowhere in it.
  Fix (`hooks/post-compact-reground.mjs`): when the head is lagging and at least one slice is live, one extra line `Live slices: <ids> (running implementation work; the queue head above is a stale planning entry, not the next action).` The ids are the ones the fan-out summary already derives (at most 10 shown); a current head or no live slice leaves the output byte-identical.
- A planning head that carries a live dispatch stays `current` and the projection names the dispatch (a head with a live dispatch never lags): observed correct, no change.
- Status projection (`lib/continuity-status.mjs`, the surface of `scripts/continuity-status.mjs`): the same lagging head was printed with `nextAction {state: "known", value: "review"}` and no label. Fix: `queueHeadStatus: { status: "lagging", head, phase }` from the SAME `queueHeadLag` (no second copy of the rule), absent for a current head.
  The `nextAction` shape is deliberately unchanged: `lib/interaction-continuity.mjs` (line 269) accepts only the `known` and `blocked` states and turns any other state into `IC-PROJECTION-INVALID` (mutation forbidden), so a new `nextAction` state would stop the Coordinator on every lagging state.

X9, "slice dispatch: slice id and package field missing, queue lookup reported a missing source":

- No code in the write scope prints "missing source", so the wording was not reproduced as such. Reproduced on the v1 queue path of the slice-queue CLI (`scripts/slice-queue.mjs`): (1) a verb that needs a slice id and got none (`defer`, `hold`, `cancel`, `reap`, `finish`, `depend`) answered
  `expected 1 positional argument(s), got 0` with `verb: null`: neither the missing field nor the working command; (2) an absent non-governed queue answered `slice queue file does not exist` with no repair (only `wave` carried one); (3) an unknown slice id answered `no slice X in the queue`.
  Fixes: (1) names the verb and the missing placeholder (`<id>`, `<depends-on-id>`) and carries `repair` with the working command; (2) carries a `repair` naming `--queue <path>` and `add --init-feature` (not for a governed queue, where `add` is not the creator); (3) carries `knownSliceIds` (at most 20) and the `next` command.
- NOT BUILT, not proven either way: the governed (v2 item) queue path. A v2 fixture needs an approved governed course, which was not set up in this dispatch. Candidates read but not exercised: `scripts/slice-queue.mjs` lines 316-317 (`Source integration readiness is unavailable.` with no named cause), `lib/slice-queue.mjs` line 404 (`SQ-DELIVERY` v2 delivery binding invalid, no key named),
  `scripts/slice-queue.mjs` line 212 (`An actual Source requester is required.`). Nothing about `dispatch-briefing` (`--package` JSON, DBG-* codes) was touched: outside the write scope and not shown wrong.

## Tests

RED first (against the unchanged code, from the clone), quoted:

- `scripts/slice-queue.test.mjs`: `SC35` failed `AssertionError: defer: the refusal names the verb it refused, actual: null, expected: 'defer'`; `SC36` failed `AssertionError: next: the repair creates the queue, actual: undefined`; 34 pass, 2 fail, exit 1.
- `lib/continuity-status.test.mjs` (the labelling case): failed `Expected values to be strictly deep-equal` (no lagging label); exit 1.
- `hooks/post-compact-reground.test.mjs`: PCR042 (live slice named) failed, 42 pass, 1 fail, exit 1; PCR041 and PCR043 were GREEN against the unchanged hook (they record the observed correct behaviour above).

GREEN at the final state, each run on its own through the clone helper with `--test-timeout=600000`: `scripts/slice-queue.test.mjs` 36 of 36 (new cases SC35, SC36; the corpus pin in that file raised 34 to 36); `hooks/post-compact-reground.test.mjs` 43 of 43 (new cases PCR041, PCR042, PCR043; the suite registers its cases itself, no count pin);
`lib/continuity-state.test.mjs` pass (unchanged, its file is one case); `lib/slice-queue.test.mjs` 43 of 43 (unchanged); `lib/continuity-status.test.mjs` pass (one new case inside its one file, the label); also green: `hooks/post-compact-reground.fanout.test.mjs` 5 of 5, `lib/interaction-continuity.test.mjs`, `scripts/continuity-status.test.mjs`.
No new test file; nothing to register in the Verify suite list. Case-completion: suites whose case list grew are `scripts/slice-queue.test.mjs` (SC35, SC36) and `hooks/post-compact-reground.test.mjs` (PCR041 to PCR043).

One test expectation changed after the first implementation, with the reason: the status case first expected `nextAction: {state: "lagging", value: null}`. Reading the consumer `interaction-continuity.mjs` showed that shape would turn every lagging state into `IC-PROJECTION-INVALID`, so the case now asserts the additive
`queueHeadStatus` label and the unchanged `nextAction`. The criterion is unchanged (a stale head is named, not silently offered as current).

## Not changed / not proven

- `lib/interaction-continuity.mjs` still builds its `CONTINUATION ... nextAction="review"` line from the status `nextAction` of a lagging head: the hook suppresses that line, this consumer does not. Outside the write scope (follow-up: read `queueHeadStatus` there and refuse the continuation for a lagging head, with a case beside `interaction-continuity.test.mjs`).
- The slice-queue behaviour changes beyond the symptom wording (the verb echo in a refusal, `knownSliceIds`, the unknown-id repair, the status label) rest on the fixtures named above, not on a reported byte-for-byte message; they are additive keys on refusals and projections that no consumer read before.
- Not run: the full Verify, the onboarding readback suites that call `projectReadContinuityStatus` (the key is added only for a lagging head in a non-design phase; `continuity-adoption` can adopt a feature already in implementation, so those callers are not proven to tolerate the extra key), the `dispatch-briefing` suites.
