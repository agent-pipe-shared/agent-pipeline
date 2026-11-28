# Design note T4: one Critic round command per runner (`prepare-dispatch.mjs critic-round prepare|close`)

Read-only scout, 2026-11-28 (Explore, sonnet). Unverified by the Elephant beyond the cited lines; paths under `plugins/pipeline-core/`; `cli-support` = `scripts/session-critic-finalizer-cli-support.mjs`.

## Today (shared steps 1-3, 7-8)
1. `prepare-dispatch.mjs critic` (`:213`; `--label` evidence then `commit-required` `:226-243`; preflight, briefings, `scratch/session-critic-finalization-request.json` `:246-264`). Every preflight run mints a fresh `packetId` (`critic-dispatch-preflight.mjs:720`).
2. Hand-fill request placeholders (`sessionId`, six `route.*`, `verdictPath`, `event`; `critic-dispatch-preflight.mjs:719-738`).
3. `session-critic-finalizer.mjs admit` (`:187`).
4. Hand-over per runner: Claude `critic-fill` + pointer; AGY fill `<FILL MODEL>` in `next.agyNativeRequests` (`prepare-dispatch.mjs:284-305`), `antigravity-native-dispatch-prepare.mjs prepare` (`:83`), `invoke_subagent`; Codex sandbox preflight + `codex-critic-launch-route.mjs` + `spawn_agent` (`prepare-dispatch.mjs:311-347`).
5. Source return by stop/PreToolUse hook (`lib/critic-source-return.mjs:131,290`); verdict JSON written by hand (`skills/critic-review/SKILL.md:78`).
6. Split only: `critic-split-merge.mjs` (`prepare-dispatch.mjs:336` prints the `--child` form unconditionally).
7. `session-critic-finalizer.mjs finalize [--stage]` (`:372`, `:739-757`), lineage committed by the coordinator (`:335-356`).

## Proposal
State file `scratch/critic-briefing/<folder>/round.json` (packetId, request, briefings, runner) makes both phases idempotent.
- `critic-round prepare`: `critic` flags + `--model-id --effort --session-label [--agent-type]`; reuses `prepareCriticDispatch` (incl. `commit-required`); defaults the request (generated `sessionId`, `verdictPath` `<folder>/verdict.json`, Codex `admitRequestDefaults` `:320-330`); fills every slot via `fillCriticBriefing` (`lib/critic-briefing-build.mjs:267`, extended with an AGY `MODEL` slot); admits in process; prints one spawn call per entry per runner.
- `critic-round close`: collect (private journal or `--message-file`), split rounds via `--packet` (`critic-split-merge.mjs:40-53`), `finalizeSessionCriticReview` with `--stage` semantics, prints lineage `commitPaths`, never commits; `--allow-caller-authored-fallback` stays opt-in.
Template, stamp and refs-only input unchanged (`critic-briefing-build.mjs:34-38`, `:289`).

## Frictions absorbed
- G4: `MODEL` slot (same token rule as `MODEL_ID`) + AGY envelope branch; safe because `envelopeCanonicalText` ignores `model:` lines (`:27-31`). `ruleset-sha` is today DEFINED as `candidateCommit` (`critic-dispatch-preflight.mjs:483`) and bound (`lib/critic-packet-preflight.mjs:233,329`; `session-critic-finalizer.mjs:264,445,319`): moving it to a plugin snapshot changes a bound value (open question).
- G5: `SCF-SPLIT-MERGE-MISMATCH` raised in `cli-support:218`; `--child` skips `settleSplitReturns` (`critic-split-merge.mjs:131-139` vs `:53`); `close` always uses `--packet`; `:336` and `:218` texts name `--packet <id>`.
- G7: the diagnostic runs inside the verb (`prepare-dispatch.mjs:234`); extend `prepareDispatchCriticCommandAdmission` (`gate-strength-lane.mjs:342-374`, `:347`) to `critic-round prepare`, keeping the `--root` equality (`:364-365`) and trailing-command needle scan (`:366-372`); `GATE_STRENGTH_SHELL_READ_ONLY_SCRIPTS` (`:225-233`) untouched; reword comment `:334-336`.
- X10: non-split Source return stores only `verdictSha256` (`critic-source-return.mjs:366-367`); the hook writes a 0600 exclusive sidecar `source-return-verdict.json`; `collect` re-checks its sha; without a record, `--message-file` parsed by `extractCriticVerdict` (`:83-96`), labelled caller-authored.
- Re-run: reuse packetId from `round.json`; map `SCF-RANGE-ALREADY-ADMITTED` to status `already-admitted` + next step; `close` after a finished round returns the recorded lineage (`recordedRoundOutcome` `:362`).

## Guard
Only one more exact argv shape in `gate-strength-lane.mjs:342`; the verb writes no `GATE_STRENGTH_PATHS` member (`lib/guard-gate-strength-core.mjs:24-120`); GST33 import closure of the preflight (`critic-dispatch-preflight.mjs:4-24`) stays write-free (new writer code in `prepare-dispatch.mjs` and a new lib the preflight does not import). Lifecycle catalogue (`lib/guard/command-catalogue.mjs:105-120`, `:348`) not checked.

## Slices
- S1 fill and request fixes (G4, G5 hint): `lib/critic-briefing-build.mjs`, `scripts/prepare-dispatch.mjs` (`:336`, AGY request via `promptFile`), `cli-support` `:218`; tests `lib/critic-briefing-build.test.mjs`, `scripts/prepare-dispatch.test.mjs` (Codex refusal assertion near `:566`), `scripts/antigravity-native-dispatch-prepare.test.mjs`, `scripts/session-critic-finalizer.test.mjs`.
- S2 verdict persistence and collect (X10, G5, re-run): `lib/critic-source-return.mjs`, new `lib/critic-round.mjs`, export in `scripts/critic-split-merge.mjs`; tests new `lib/critic-round.test.mjs`, `scripts/critic-split-merge.test.mjs`, a hook-path sidecar test.
- S3 verb, guard, docs: `scripts/prepare-dispatch.mjs` (verb, `SINGLE_FLAGS` `:508`, verb lists `:635`, `:669`, help), `lib/guard/gate-strength-lane.mjs`, `skills/critic-review/references/coordinator-course.md`, `SKILL.md`; tests `hooks/guard-gate-strength.test.mjs` (admit + smuggling cases, GST33 unchanged), `scripts/prepare-dispatch.test.mjs`, `g23-read-help.test.mjs`; check pins in `skills/critic-review/critic-review-scope.test.mjs` first.

## Open questions (Elephant defaults in brackets)
1. Claude/AGY route values: flags or routing registry [routing registry when present, flags override]. 2. `ruleset-sha` to plugin snapshot [NO in C70: it is a bound value; fix only the AGY display/report wording; separate ADR later]. 3. `--message-file` parse for the no-record Codex case [yes, labelled caller-authored]. 4. Codex sandbox preflight inside `prepare` [keep as printed pre-step in C70]. 5. `close` stages lineage paths [no, prints them; commit stays the coordinator's act].
