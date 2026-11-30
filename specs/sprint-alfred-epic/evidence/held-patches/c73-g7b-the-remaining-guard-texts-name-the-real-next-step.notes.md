# c73-g7b — not-ready lane width, bare `git config` hint, guard split layer

Applies AFTER the c73-int2 head 50844bb5a (it is the delta 50844bb5a..HEAD of the slice clone; it does not apply to the real checkout before that; `apply --check` on the c73-int2 clone is exit 0, on the real checkout it is exit 1 until 50844bb5a is applied).
Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it adds

- (6) Lane width. `lib/guard/lifecycle-gate.mjs` asks `isSanctionedLifecycleCommand(..., { notReady: true })` in the not-ready branch; `lib/guard/command-catalogue.mjs` then skips `sanctionedPrepareDispatchRoundArgs` for `prepare-dispatch.mjs wave` and `critic-round prepare --delta` and keeps the `design-review` shape and every other script as before. A ready session is unchanged.
  `lib/guard/c73-guard-follow-ups.test.mjs` C73GF009 is flipped: wave and delta exit 2 in a not-ready session, the read-only `usage-ledger --run` and `design-review` stay admitted. The case now builds a really governed fixture (git repository, enrolled and active): the G7a fixture was an unenrolled folder, which the guard admits whole, so its "ready" assertion proved nothing.
- (2) Bare `git config` (no key): `bareGitConfigReadHint` names `git config --get <key>` (with the example `git config --get user.name`, only when the grammar admits that read). The one-key hint of S2 is unchanged; a write-shaped form (key plus value) gets no read hint. New case C73GF010.
- (7) GSC02: `harness/guard-split-map.json` puts `denial-telemetry` on layer 14 (was 15) with a decision line. Its own imports are all lower layers; its importers are `powershell-dialect` (15) and `evaluate` (18). No import and no module moved; the contract test is untouched. `guard-split-contract.test.mjs` 6/6 (was 5/6, GSC02 red at base).
- RED first: C73GF009 (wave, not ready: actual 0, expected 2) and C73GF010 (no key: no hint) were red against the unchanged code in the governed fixture; green after the change.

## Already delivered at the base (verified in the clone, skipped)

- (8) S12: `lib/guard/write-scope.mjs` consent text already says a decline is followed by native work and that an enrolled folder refuses the decline record (do not retry, run the preflight).
- (9) S8: `sanctionedSessionCleanupArgs` admits `--root` as the alias of `--repo` (sanctioned-args-scripts.mjs ~276-278).
- (10) S7: `sanctionedTranscriptRecoveryArgs` admits `audit` (~204-215); `sanctionedLandWaveArgs` admits `--dispatch <id>` 1..50 times (command-catalogue.mjs ~51-64).
- (11) S2: `-N` / `--no-line-number` are in `SEARCH_BOOLEAN`; the pinned case is restated as RCD36 in `read-command-diagnosis.test.mjs` (it names ROPT021 of `read-option-operands.test.mjs` as flipped by C73 R1).

## Not changed / follow-ups (named, not guessed)

- (1) apply_patch with an absolute path inside the root: NOT reproducible in the lifecycle guard. `evaluateLifecycleReadyGuard` with `apply_patch` and `*** Update File: <abs in-root path>` exits 0 (an outside path too: `apply_patch` is not in `WRITE_TOOLS`, the Codex adapter `hooks/codex-pretool-guard.mjs` translates it). The refusal an agent saw therefore comes from the adapter or the legacy `guard-apply-patch.mjs` (both outside the write scope); `verdict.mjs` and `evaluate.mjs` are untouched. Follow-up: measure there, name the in-root relative path in that refusal.
- (3) resume-hint `consume`/`query` without `--session-id`: the script itself refuses (`scripts/resume-hint.mjs` ~83-85: `requires --session-id <id>`); nothing derives an id, so a catalogue admission without the flag would only admit a call that fails. Needs a change of `scripts/resume-hint.mjs` (outside the write scope) first; catalogue row unchanged.
- (4) C6 parse error and the override plan: the text "No human override route is offered ... the guard attempted to plan one" comes from `humanGuardRouteUnavailableReason` (`lib/human-guard-override-c34-5-core.mjs:401`) called by `overrideRoute` in `lib/guard/denial-route.mjs:195-272`, neither in the write scope. The files named for C6 (`human-guard-override-c34-3-core.mjs`, `guard-handoff-offer.mjs`) hold the external-operator routes, not the grammar plan. Measured once on the real checkout with a `;` command: the plan step failed with SDC-LOCK-HELD and printed the noise line. Follow-up: skip the plan (or the headline) for a grammar code the planner reports as `HGO-NONOVERRIDABLE-GRAMMAR`.
- (5) B7: not reproduced as a gate-strength-lane defect. `gate-strength-lane.mjs` already treats `boundary-policy.json` as a gate-strength path and has its own hint (~206). The coverage audit names B7 as "boundary-policy in Spec/Critic scope", which is not a guard file. Follow-up for the Coordinator: re-read the original B7 finding.
- `powershell-dialect.mjs` line 75 and 259 call `isSanctionedLifecycleCommand` without `notReady`; the PowerShell lane keeps its own readiness handling and was not narrowed here.
- `usage-ledger --run` stays admitted before readiness (read-only).
- `lib/guard/command-catalogue.mjs` grew by one line (stays under 1000).
- Not proven: Full Verify, and suites quoting the not-ready text of `wave`/`delta` (a search of the test files found only script and pin tests that mention the verbs, no guard test pinning their not-ready admission; the `hooks/guard-lifecycle-ready.test.mjs` run is in the report).
- `c73-guard-follow-ups.test.mjs` NEEDS REGISTRATION in the Verify suite list by the Coordinator (G7a follow-up, unchanged).
