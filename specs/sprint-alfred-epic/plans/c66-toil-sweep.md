# C66 toil sweep: greenfield 070_10 beyond the official findings

Three read-only scouts read each greenfield report in full (Claude, Codex, Antigravity runs) and compared
it against F1-F37, sinks S1-S10 and WP-1..WP-12 of `c66-greenfield-timesinks-plan.md`. T31-T34b come from
this build session. Code locations below are scout locations, not audits: every slice carries a
"premise not reproduced" stop.

## PO tiles (2026-11-25/26)

- T5: probe the native Critic route early; when the fallback is needed, its acknowledgement is folded
  into the design signature and asked again only if the route changes.
- T20: a delivery briefed test-first without RED proof is listed at the close and named by the Critic
  rubric; no new gate.
- T17/T28: generated output is declared per package: it is not a dirty baseline, one build-last step
  regenerates it, and the Elephant builds no product output.
- T11: a stage-0 commit without a committed test stays allowed and is listed at the close (warning).
- T4: Codex onboarding ships allow rules for read-only Pipeline scripts only; writes, signatures and
  pushes stay escalated; the sandbox stays strict.
- T7: a follow-up commit whose product tree (the calibration product set: source, tests, config) is
  byte-identical reuses the Verify; docs, handover, backlog and evidence changes do not invalidate it.
  This deliberately widens WP-9 decision 1 for that one case.
- T16: the Goldfish start budget follows the briefed estimate (x1.2, at least the tier default, at most
  the host turn limit minus a reserve); a grant may add up to 80 per call.
- WP-9 open half: the Critic diagnostic may be derived from a Verify receipt of the same commit, tree and
  exact command, labelled `verify-receipt-derived`; any drift runs the suite as before.

## Items

| T | item | route |
|---|---|---|
| T1 | main-session admin is the token sink (54-58 % of cache-read); audit chain 17 of 39 commits | per-bucket token measure (admin, content, product) in the usage ledger as the WP-10 acceptance number; one-call register-and-commit |
| T2 | Critic reviewer count did not follow the diff | built in CD1 |
| T3 | design-phase ceremony around each readiness round | built in DR (one call writes and stages receipt and answers) |
| T4 | Codex sandbox reviewer escalations (255 events, about 22.6 M tokens) | Codex allow rules for read-only scripts (tile) |
| T5 | Critic fallback signature surfaced about 1.9 h into the run | early probe plus acknowledgement in the design binding (tile) |
| T6 | evidence repair chain before the Critic | register-candidate precheck beside CD3 |
| T7 | follow-up commit after close repeats the Verify | tree-identical reuse (tile) |
| T8 | Codex Goldfish spawn lacks `fork_turns: none` | small fix |
| T9 | Codex resume leaves the restart barrier open | resume reports the barrier and the exact launcher |
| T10 | proof-wait has no pending-decisions overview | one summary line |
| T11 | stage-0 regression test stayed in scratch | close lists stage-0 commits without a test (tile) |
| T12 | usage ledger fails on large Codex rollouts and counts inherited parent lines | ledger fix |
| T13 | here-doc scratch JSON write refused as cross-repo mutation | refusal names the Write tool |
| T15 | absolute working directories in security diagnostics | normalise to repo-relative |
| T16 | Goldfish turn budget too small | budget from estimate (tile) |
| T17 | shared generated output serialised disjoint corrections | declared generated paths (tile) |
| T18 | close and push agent time not broken down | per-bucket ledger measure |
| T19 | repeated shell-grammar refusals | repeat refusals print the matching admitted shapes; template points at the briefing block |
| T20 | missing RED proof unflagged | close list plus Critic rubric (tile) |
| T21 | readiness review missed request coverage and spec self-contradiction | two reviewer questions |
| T22 | audit bundle lacks released Critic rounds | bundle `released-rounds.json` |
| T23 | security plan catalog-unavailable; skipped tools shown as not applicable | verdict wording |
| T24 | refusals without repair (SDC-AUTHORITY-UNAVAILABLE, CRITICAL-PROOF-EXTERNAL-PATH, DRC-OUT-PARENT-MISSING, ONESHOT-VERIFY-RED) | message fixes |
| T25 | no default test timeout in briefed node test commands; Antigravity notify hint | briefing build |
| T26 | unfilled template placeholders reached plan submission | placeholder lint |
| T27 | wave barrier instead of dependency-ready scheduling (about 2 min) | build (PO 2026-11-26 "der ganze Toil muss raus"): the queue hands out each slice as soon as its own dependencies landed |
| T29 | pending manual verification not tracked | close writes it with the open minors |
| T30 | plan-approval proof relay by the PO | verify only |
| T31 | orphan binding release refuses without naming how to obtain the digest | refusal names the route |
| T32 | read-only `git apply --stat` classified as mutating | classifier admits the read-only forms |
| T33 | host commit refused NATIVE-HOST-COMMIT-PATH-MISMATCH on the transient untracked onboarding-consent lock that a concurrent reader created during the stop window (cause of most failed host commits in this build) | admission excludes exactly that writer's lock; an inspection with no marker takes no lock (slice TK) |
| T34 | DBG-RULESET-LOCK-HELD on a registry lock whose owner is dead, four times in one night, each cleared only by a manual heal | the briefing build retires a provably dead-owner lock itself through the heal retirement (slice TL) |
| T34b | the Goldfish stop hook holds the registry lock across the whole `git commit` (more than 280 s observed): parallel builds and host commits refuse while it runs, and a hook killed at its timeout leaves the dead lock of T34 | design decision (the lock is the source mutex of the concurrent commit) |
