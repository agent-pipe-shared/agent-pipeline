# c75 Y — the busy-poll refusal carries its wait as a retry action, and a user-documentation change opens the browser check (candidate 75, R-21 rest, Codex report P2)

Criterion binding: AC-264 is the closest existing accepted criterion (fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged.
Base: the applied C75 chain at `85ea35d55ed457c10475697bd3812945004e2a4a` (clone `scratch/agent-out/c75-y`). The chain is NOT in the real HEAD (the C75 L2/O1 R-16 code the patch extends is absent there), so `git apply --check` against the real repository root exits 1 (briefing-vs-repo mismatch, same as C75 N1/T); against the chain clone `scratch/clones/c75b` (HEAD = the base) it exits 0, and the check test applies it there, the root only where that clone is absent. It applies to the real tree once the chain is applied.

## What

| Item | Result |
|---|---|
| `hooks/codex-pretool-guard.mjs` (`GUARD-ORCHESTRATOR-BUSY-POLL`) | Still a refusal, prose unchanged (`timeout_ms >= 240000`, "call wait_agent again"). Now one more sentence and one `pipeline.guard-retry-actions.v1` line with EXACTLY ONE action (`mutation: false`, `requiresConfirmation: false`, `executionBoundary: "separate-tool-call"`). One live worker whose pending binding DECLARES its dispatch id and whose `hostCommitWaitCommand` is known (the same function the prepare answer uses; `--after` = the pending state's `createdAtMs` as ISO, valid because any time before the stop serves): `node <plugin>/scripts/wait-host-commit.mjs --root <root> --dispatch <id> --after <iso>` (the argv shape of the prepare answer's `hostCommitWaitAction`). Otherwise (command unknown, no declared dispatch id, or several live workers): `{ tool: "wait_agent", toolInput: { timeout_ms: 240000 }, workers: [<live dispatch names>] }`; `toolInput` holds only the one field the repo's `wait_agent` calls and `evaluateCodexWaitTimeout` use (no `targets` field is evidenced anywhere in the repo), the names sit beside it. No live worker: unchanged (the refusal is never reached). |
| `lib/close-acceptance-record.mjs` | `isUserDocumentationPath`, `closeBrowserBasis` (returns `"spec"` / `"documentation"` / `null`), `featureRangeChangedPaths` (the range of `close-commit-split.mjs`, reusing `featureRangeBase` and `parseCommitPaths`); `openChecksOf` takes `browserEvidenceUnproven`. |
| `scripts/finish-feature.mjs` | `browserOpenOptions` only (still one line; imports extended; the file stays at 999 lines): the own-Spec rule is unchanged (`"spec"`); new `"documentation"` basis = the feature's range changes user documentation AND any Spec of the project requires browser-e2e or names `command:browser-smoke`. Seams `deps.listSpecFeaturesFn`, `deps.changedPathsFn` (tests). |

New cases (each named for the case-completion row):

- `hooks/codex-pretool-guard.test.mjs` (the suite's own case-count pin `totalChecks` goes 53 to 56 for these three): `C75-Y: a busy-poll refusal for one live worker with a known wait command carries exactly one typed retry action, that wait command, and keeps its prose`; `C75-Y: a busy-poll refusal whose wait command is not known, or for several live workers, carries exactly one wait_agent retry action with the 240000 floor and the live worker names beside the tool input, and a binding without a dispatch id never claims a wait command` (three sub-cases); `C75-Y: with no live worker a repeated passive probe stays admitted and prints no busy-poll refusal or retry action`.
- `lib/close-acceptance-record.test.mjs`: `C75 Y: the user-documentation classifier names README files and docs/ except ADRs; the browser-product rule needs a changed user document AND a browser Spec in the project`.
- `scripts/finish-feature.test.mjs`: `C75 Y: a user-documentation change of a browser product (an earlier Spec requires browser evidence) names the browser/device check with its owner, a ready capability included; no other change, no browser product or an unreadable state names none` (see the decision below on the ready capability).

## Why

PO tiles 2026-12-03: the busy-poll refusal names its wait only in prose, while every other guard carries a typed action; and after the reader rounds the tablet check stayed open because the item existed only for a feature whose OWN Spec is a browser Spec.

## Decisions to know

- User documentation classifier: none exists for this purpose (`administration-documentation-paths.mjs` serves the Critic carry-forward, includes backlog/evidence and deliberately excludes the root README). The briefed fallback was used: a README file anywhere, or a file under `docs/`, never under `docs/adr/`, never inside `node_modules`. `docs/contracts/**` counts as user documentation under that fallback.
- "Unless real browser evidence for this candidate exists": no reader of candidate-bound browser evidence exists. On the documentation basis the item therefore stays named even when the browser capability is `ready` (a ready capability shows the host could run a browser, not that this candidate's browser check ran). On the unchanged own-Spec basis a ready capability still drops it.
- The wait_agent action is not an executable/argv pair: wait_agent is a tool call, so it is `tool` plus `toolInput` (only `timeout_ms`), with `workers` beside it. If a consumer of the envelope reads only `executable`/`argv`, it needs this one shape added.
- "Real browser evidence" search: lib/, the plugin and harness/ hold only capability probes (`preflightBrowserEvidence`, the browser capability readback) and the browser-smoke check itself; no reader of candidate-bound browser evidence was found by those searches.
- The git range is read only when an earlier Spec is a browser Spec, so a non-browser project's close spawns nothing new.

## Not changed

- `STANDING_OPEN_CHECK` text, the acceptance question builder, the signed record and the gate logic: no new gate, the item never blocks.
- The prose of the refusal beyond one added sentence; `parallel-wave-gate.mjs` (the 240000 floor).

## Not proven

- The full Verify suite and a Critic round were not run. `lib/guard` and agent-obligations pins were not re-run beyond the three suites named in the briefing.
- The wait-host-commit action was not executed against a real running worker; its argv is pinned against the shape of the prepare answer's action in the test, not by a live run.
