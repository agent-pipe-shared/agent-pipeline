# C70 K: one critic-round prepare/close command per runner, admitted by the gate-strength lane, documented in the coordinator course

Slice S3 of `specs/sprint-alfred-epic/plans/c70/designs/design-t4-critic-round.md`. Criterion binding: AC-264 is the closest existing accepted criterion (fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged.

## Required order

The patch is the delta `d0840cb24..HEAD` of the clone `scratch/agent-out/c70-k`, which starts on the C70 integration clone (waves 1 to 3: A, B, C, G, D, E, A3, H, I, J and their registration commits). It applies only after those are applied: `apply --check` is exit 0 on `scratch/agent-out/c70-int` and expected to exit 1 on the real HEAD before that. The check file does not run `git apply`. It needs slices E (Antigravity MODEL fill) and I (`lib/critic-round.mjs`) of that chain; it does not depend on the verdict-sidecar rename of the parallel dispatch (it uses `collectRoundVerdict`, never the file name).

## What

- `scripts/critic-round-cli.mjs` (new, 153 lines): `prepareCriticRound` and `closeCriticRound`. `prepare-dispatch.mjs` (702 -> 730 lines) parses `critic-round prepare|close`, adds help and `--print-template` entries and passes its own functions in as `host` (no import cycle).
- `prepare`: validates the flags per runner before any step; runs `prepareCriticDispatch` unchanged (its `commit-required` stop passes through, only the rerun argv is rewritten to name `critic-round prepare` with every flag); fills every briefing slot (Claude: `prepareCriticFill`, Antigravity: the `--model-id` fill of the native request, written to its request path) BEFORE the admission; fills the open request values (`sessionId` = Codex session id of the environment or `<label>-<first 8 of the packet id>`, `route.*`, `verdictPath` = `<folder>/verdict.json`, `event` null); writes the round file; admits in process through `runSessionCriticFinalizerCli(["admit", ...])`, mapped with `admitOutcome`; prints one spawn instruction per entry (Claude `Agent` + pointer prompt; Antigravity request path + the `antigravity-native-dispatch-prepare.mjs prepare` command; Codex `spawn_agent` arguments with the briefing path and its open slots) and the close command. Key sets are closed; nothing printed is a claim, a hunt list or an expectation.
- Re-run: one added optional hook in `prepareCriticDispatch` (`deps.reusePacketId(folder)`), which replaces the freshly minted packet id by the round's recorded one everywhere the printed result carries it; `sessionId` is derived from the packet id, so a re-run is identical. A same-packet replay (`already-admitted`) and the refusal naming the round's own packet are a state (`admission: "already-admitted"`), every other refusal is `stopped` at step `admit` with its own code.
- `close --folder <name>`: reads the round file; a finished round answers `finalized: true` with the recorded lineage paths (exit 0, `recordedRoundOutcome`); otherwise `collectRoundVerdict` (`--message-file` only for a Codex round, labelled caller-authored), writes the verdict where the request names it, runs `finalize` through the finalizer CLI (`--allow-caller-authored-fallback` only when passed, as token 6; `--stage` only when passed, last) and prints `commitPaths`. It never commits.
- Guard: `lib/guard/gate-strength-lane.mjs` admits `prepare-dispatch.mjs critic-round prepare` beside `critic` (same `--root` equality, same trailing `--` needle scan); comment reworded to state what the verb writes. `close` is not refused today (probed in the test). GST33 untouched and green.
- Docs: `coordinator-course.md` gets a new section G (marked added, not moved; no pinned sentence changed) with the two commands per runner and the one `ruleset-sha` sentence; `SKILL.md` gets one pointer line (21,234 -> 21,472 bytes, limit 22,500).

## Test-first

RED (clone, before the first production edit; verb unknown): `prepare-dispatch.test.mjs --test-name-pattern=C70-K`: 10 of 10 fail with missing-behaviour assertions, e.g. `AssertionError: ... the verbs are goldfish, critic, critic-fill, ... got "critic-round"  actual: 'stopped', expected: 'ready'`, exit 1. Guard RED: `C70-K-ROUND-ADMIT` failed (`GUARD-GATE-STRENGTH-SHELL` refused the admitted shape); the two smuggling cases were already refused and are regression pins.

GREEN (clone, `test-in.mjs`, one suite at a time): `prepare-dispatch.test.mjs` 67 of 67 (57 existing + 10 new); `guard-gate-strength.test.mjs` exit 0 (all checks incl. GST33, 3 new); `critic-review-scope.test.mjs` 2 of 2; the check file 2 of 2 (real repo, exit 0).

## For the Elephant to register

- New module `plugins/pipeline-core/scripts/critic-round-cli.mjs`: needs an architecture-map owner (the Critic round group of `lib/critic-round.mjs`) and an inventory row. It has no test file of its own (the write scope allowed no new file); its cases live in `prepare-dispatch.test.mjs`.
- `prepare-dispatch.test.mjs`: 57 -> 67; new case ids `C70-K critic-round prepare on Claude ...`, `... keeps its argument contract ...`, `... is idempotent ...`, `... reuses the existing critic preparation unchanged ...`, `... on Codex ...`, `... on Antigravity ...`, `C70-K critic-round close on the no-record Codex route ...`, `... stops with the collect refusal's own code ...`, `... answers a finished round ...`, `C70-K the verbs are in the help and the argument parser ...`.
- `guard-gate-strength.test.mjs` (a check runner, not node:test): new checks `C70-K-ROUND-ADMIT`, `C70-K-ROUND-SMUGGLE-TRAILING`, `C70-K-ROUND-SMUGGLE-SHAPE`.
- File length: `prepare-dispatch.test.mjs` is 1207 lines (992 before) and `guard-gate-strength.test.mjs` was already above 1000; the write scope allowed no new test file. Production files: `prepare-dispatch.mjs` 730, `critic-round-cli.mjs` 153.

## Interpretations the briefing left open (please confirm)

- Route values: only `modelTier`/`effortTier` have flags in the briefing and `routeId`, `adapter`, `provider` have a production default for Codex only; no documented source exists for Claude and Antigravity. They are therefore REQUIRED flags `--route-id --adapter --provider` there (no invented provider strings); a missing one stops before any step.
- Codex: `fillCriticBriefing` refuses the Codex `T1_ASSURANCE` slot and `lib/critic-briefing-build.mjs` is outside the scope, so on Codex the briefing keeps its open slots (named in the spawn instruction) and is filled by hand as today; the route defaults, the request, the admission, the round file and `close` are complete. Needed to finish Codex: a Codex branch in `fillCriticBriefing` for `T1_ASSURANCE` (then `prepare` can fill `MODEL_ID`, `EFFORT`, `T1_ASSURANCE` and print the message).
- `--stage`: "its stage semantics" is read as an opt-in pass-through to the finalizer (default: nothing staged, per the design's open question 5).
- `close` needs `--folder` (the prepare output prints the exact close command); `--message-file` is refused on a round whose runner is not Codex.

## Not changed

- The finalizer, `critic-round.mjs`, the template, the Source-return hook, `critic-split-merge.mjs`, `GATE_STRENGTH_SHELL_READ_ONLY_SCRIPTS`, the lifecycle catalogue (it lists the script, not verbs).
- `--partial` / `acceptPartial` for a partly returned split round is not offered by `close`.

## Not proven

- No live run of the real `admit` or `finalize` through the verb: the admission and the finalize call are injected in the tests (the argv they receive is asserted); `close` ran the real `collectRoundVerdict` over a real temporary Git repository for the message-file route only, not the record, sidecar or split routes. The preflight, briefing build and fill ran for real (stubbed steps).
- Not run: `install-agy.test.mjs` (pins the `SKILL.md` size, 21,472 of 22,500), `codex-isolated-critic-protected-preimage.test.mjs` (reads both docs), `critic-dispatch-preflight.test.mjs`, `dispatch-briefing.test.mjs`, `finish-feature.test.mjs`, `close-path-e2e.test.mjs`, `devplan-shell-sanctioned-recovery.test.mjs`, `g23-read-help.test.mjs` and any help-parity suite; no Verify. Checks were run directly with `test-in.mjs`, with no evidence file.
- Windows and hosted Antigravity/Codex runs not measured.
