# c74 w4b — telemetry from the usage ledger, no push probing at close, a progress readback check, one correction counter

Order: this patch is a delta on the c73b-int head (169f326e5, candidate 73b). Apply c73b-int first; it does NOT apply to a checkout without it (`git apply --check` against the real HEAD alone exits 1, by design).
Criterion binding: AC-264 is the closest existing accepted criterion (fresh bounded attempt under its unchanged text). The PRD and the Spec are unchanged.

## What it adds

- C47: `lib/usage-ledger-core.mjs` exports `runSummaryOfAudit(audit, base, childCap)`, the whole-run sum of `usage-ledger --run` with the audit route injected (PII-checked, never throws). `finish-feature-support.mjs` `telemetryRunFacts(root)` reads it through that exported core (no subprocess); the one-shot close result carries `telemetryRun` (runner, sessions, tool calls, refusals, tokens, active time, completeness) when the ledger is readable and holds a session. `telemetryEmpty` (the file-hash reason for an absent `telemetry/costs.md`) stays. The seam is `deps.telemetryRunFn`.
- F:127: `lib/finish-feature-close-messages.mjs` `readPushTargetFacts` reads the current branch, its configured upstream remote and merge ref, else the one remote there is, from local git only. The closed-local result carries `pushTarget` (remote, destination, the exact `push-init.mjs` command, `probes: none`) and the message names it. `push-init.mjs --target --root <dir> [--by <name>]` answers the same from the repository's own configuration (exit 0 configured, 1 unconfigured); it runs no `--help`, repository view or `ls-remote`.
- C26/C42: the progress readback already exists (`slice-queue.mjs progress`, C72 W3-R1: launch, last activity, last dispatch-record log entry, registry checkpoint). Nothing was added; one case (SC47, in the augmentation row) pins that a finished slice leaves the running list while a running one keeps its last log entry.
- S4c: `lib/module-dispatch-scope.mjs` exports `correctionNoticeOnce` (the one notice-once rule and marker `scratch/critic-delta-notice-<slice>.json`), `CORRECTION_NOTICE_FROM_ROUND` and `fileNoticeStore(root)`. `critic-delta-round.mjs` uses it instead of its own copy; `moduleCorrectionNotice(moduleId, id, store = null)` takes an optional store and then announces a round once per slice. Both texts and their facts are unchanged.

## Checks (clone, one suite at a time)

usage-ledger 62/62, push-init 66/66, slice-queue CLI 47/47, finish-feature 226/226, module-slice-proposal 24/24, critic-delta-round 40/40. The test-first RED run (module counter case) is in `evidence/C74-W4B-...-red-evidence.txt`.

## Not changed / not proven

- `scripts/prepare-dispatch.mjs:248` still calls `moduleCorrectionNotice(module, id)` with no store, so the module notice is not yet once-per-round at that call site (that file belongs to another slice); the one-line follow-up is `moduleCorrectionNotice(parsedPackage.module, parsedPackage.id, fileNoticeStore(root))`.
- `usage-ledger.mjs --run` keeps its own loop (its PII refusal prints per-class counts); it was not rewired onto `runSummaryOfAudit`.
- A guard sanctioned-argument table may not yet admit `push-init.mjs --target`; the guard files are outside this write scope and were not checked.
- The close's telemetry digest (`telemetrySha256`) is unchanged; the ledger facts are result fields only.
- The two C26/C42 and C47 behaviours were not run against a real runner transcript store; the full Verify and Critic review were not run.
