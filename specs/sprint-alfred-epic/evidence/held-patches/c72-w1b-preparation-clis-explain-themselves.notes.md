# c72-w1b — the dispatch preparation CLIs explain themselves (candidate 72, slice W1-B)

Developed and tested in a shared clone of the applied chain at 76c3679a0f21ab01eb6cc46b9703238b03066f7e (clone-slice route). Criterion binding: AC-264 is the closest existing accepted criterion
(fresh bounded attempt); the PRD and the Spec are unchanged. Only text, help output and printed commands change; no check admits or refuses anything it did not before.

## What it changes

- Uniform help (intake B5): `module-slice-proposal.mjs --help|-h` and `commit-pipeline-owned.mjs --help|-h` print the usage on stdout, exit 0 and run nothing (the usage used to appear only inside a refusal). `--help` with other arguments is still an ordinary usage refusal. `prepare-dispatch.mjs` and `slice-queue.mjs` already had it and are only covered by the new test.
- Refusal values (B5, C43): `runPrepareDispatch` appends `valid values: --flag: ...` to a PREP-ARGUMENT refusal for each flag the reason names that has a known vocabulary (`--route-id`, `--adapter`, `--provider`, `--model-id`, `--effort`, `--agent-type`, `--candidate`, `--package`, ...). It is done in `prepare-dispatch.mjs` so the refusals built in `critic-round-cli.mjs` (a file of another slice) also carry it.
- Printed rerun (R2): the ready Critic preparation prints `next.rerun` (`executable`, `argv`) carrying `--task-id <resolved id>` when the preflight resolved the task id; none while the id is still a placeholder (no id is guessed).
- Model in the printed Agent call (DISPATCH-MODEL-MISSING): `critic-fill` prints `next.model` (the MODEL_ID it filled), `critic-pointer` the model its filled briefing names (`Requested route: <id> at <effort>`), `design-review` the `--model-id` (or a placeholder that says to pass it). The goldfish Agent call already carried `model` (from `dispatch-briefing.mjs`); `lib/dispatch-model-enforcement.mjs` is untouched.
- B6: `slice-queue wave` with ready slices that the vertical-slice gate holds back answered "no ready slice" (code SQW-NO-READY) next to an empty wave. It now answers `SQW-ALL-HELD`, names the held slices and the gate's next step, and does not say "Nothing is ready" (`emptyWaveAnswer`, exported). The serial-depth override is unchanged.
- B12: `codex-native-dispatch-prepare.mjs` adds one line `briefingDeliveryNote` whenever it delivers full text without the by-reference switch: it names `PIPELINE_CODEX_BRIEFING_BY_REFERENCE=supported`. The default is unchanged; `prepare-dispatch goldfish` on Codex passes the line through in `next`.
- C39: `capture-evidence.mjs` starts a sibling process that prints `capture-evidence: still running after N s` on stderr every 60 s (`PIPELINE_CAPTURE_HEARTBEAT_SECONDS` shortens it, used by the test); it ends with the capture or when the CLI process is gone. The 600 s default timeout is unchanged.
- C43: `land-wave.mjs` given `--manifest` refuses naming `--wave <manifest file>` (and does not also report `--wave` as missing).

## RED first (quoted from the clone, before the first production edit)

- cli-help: `module-slice-proposal.mjs --help: actual 2, expected 0`; Codex note: `actual 'undefined', expected 'string'`.
- prepare-dispatch: `--route-id: session-critic in --route-id, --adapter, --provider are required on claude` (assertion false); `TypeError: Cannot read properties of undefined (reading 'argv')` (no `next.rerun`); `critic-fill: the MODEL_ID it filled: actual undefined, expected 'claude-opus-4-1'`.
- slice-queue: `TypeError: queueCli.emptyWaveAnswer is not a function`.
- land-wave: `unknown flag --manifest; unexpected argument scratch/w.json; --wave is required` (no `--wave <manifest file>`).
- capture-evidence: the still-running assertion false (no heartbeat line).

## Checks (clone, one suite at a time, final state)

- prepare-dispatch.test.mjs 76/76, slice-queue.test.mjs 39/39, module-slice-proposal.test.mjs 19/19, commit-pipeline-owned.test.mjs 23/23, land-wave.test.mjs 18/18, cli-help.test.mjs 3/3, capture-evidence.test.mjs 58/58.

## Not changed / not proven

- B6 root cause: the reproduction is the held-by-gate empty wave (the only path where runnable slices and an empty wave meet in the queue state shape); the wave verb itself cannot be driven with a fake gate through the CLI, so the case is on the pure `emptyWaveAnswer`. If the field run had another cause, it is not proven fixed.
- `consume without --session-id` (C43) lives in `resume-hint.mjs` (outside this slice); its current message already says that any non-empty id the caller chooses once is accepted, so nothing was changed.
- `critic-round-cli.mjs` copies only `subagent_type` and `prompt` of the fill result into its `spawn` entries: the `model` must be added there (follow-up, another slice's file). `session-critic-finalizer` and the request template default were not touched (B21).
- A new suite file (`cli-help.test.mjs`) needs registration in `harness/verify-suites.json`; `slice-queue.test.mjs` grew from 38 to 39 cases and needs its case-completion row updated. Both belong to the reconcile slice.
- `prepare-dispatch.test.mjs` is above 1000 lines already (1306 before, 1341 after).
- The full Verify run was not made.
