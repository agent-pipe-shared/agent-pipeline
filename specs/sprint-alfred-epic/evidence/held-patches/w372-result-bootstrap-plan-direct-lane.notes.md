# w372 - the read-only reconciliation-pending plan of continuity-result-bootstrap-plan takes the direct lane (candidate 33, slice C33-GFS2, analysis section D slice S2)

Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

Base: 1b2d5e31a5d84edc49a79262c4b66c5894789577. Clone: `scratch/agent-out/w372/clone` (production commit 75ba8e115, suite commit a013d3f5b on top; the patch is the diff of base to a013d3f5b, two files, see "The proof case is in the patch").

## What

One file, `plugins/pipeline-core/scripts/pipeline-state.mjs`, two additions and no removal:

1. A new function `resultBootstrapPlanIsReadOnlyPending(dir, argv, deps)` (placed directly above `runResultBootstrapCommand`). It answers true only when the call would print the read-only `pipeline.continuity-result-reconcile-pending.v1` answer of the existing branch of `runResultBootstrapCommand`: `argv` is exactly the verb (no caller binding), State reads `ok` with `continuity.authority.result` an object (the Result is already bound), `buildResultBootstrapPlan` is not ok, and `resultBootstrapCompletion` returns `state: "reconciliation-pending"` with a `preview.status` other than `legacy-repair-preview`. It is total: the body is in a `try`, and any throw or doubt returns false.
2. One line in `runPipelineState`, placed after the `approve-push` block and before `if (STATE_COMPANION_ENTRIES.has(sub))`: `if (sub === "continuity-result-bootstrap-plan" && resultBootstrapPlanIsReadOnlyPending(dir, argv, deps)) return runStateSource(argv,deps);`. It runs ahead of every `withSessionAuthorityBoundary` call, so a registry owner route that is down cannot refuse it.

`runStateSource` then executes the existing, unchanged branch of `runResultBootstrapCommand`; the printed bytes come from the same code as on the owner route.

## Why

Analysis `specs/sprint-alfred-epic/plans/c33/greenfield-blockers-analysis-2026-11-20.md`, rows 3 and 4, sections B to D (S2). The reconcile plan digest `feature-package-reconcile` requires (`--plan-sha256`) is printed only by `continuity-result-bootstrap-plan`; on a project with a session-authority catalogue that entry is a companion entry and ran only on the owner route, whose live-operation match (`continuitySharedStatePrivateOperation`) fails on the greenfield host. Once the Result is bound, the entry only reads and prints `mutated: false`, so the dependency on the registry owner was not needed for that answer.

## Not changed (the PO's drift constraint)

- `-apply` (`continuity-result-bootstrap-apply`) and every other companion write entry take the same route as before.
- The plan of an UNBOUND Result (`buildResultBootstrapPlan` ok) takes the owner route as before: the new function returns false for it.
- The legacy repair preview, a call with a caller binding, an unreadable or malformed State, and any throw keep the owner route.
- No new status, writer, mirrored copy, schema, refusal, flag or exported name. No gate, signature, push approval or Critic evidence is touched. The in-flight refusal (`refuseWhileStateOperationInFlight`) is deliberately NOT applied to this lane: the lane is a read and must survive the condition "an armed member is in flight".
- `lib/guard-maintenance-window.mjs`, the threat model, `architecture/*`, `project/*`: untouched.
- Protected path: `plugins/pipeline-core/scripts/pipeline-state.mjs` is guard-owned source (kernel list); the PO applies this patch as the human operator.
- Order check of the dispatch: the new line is before the `STATE_COMPANION_ENTRIES` branch, so on a project WITHOUT a catalogue the call also reaches `runStateSource` as it did (that branch returned `runStateSource` for it), with identical output.

## Proof (clone, base 1b2d5e31a)

Case added to the existing registered suite `plugins/pipeline-core/scripts/pipeline-state-result-bootstrap.test.mjs` (the suite that covers `continuity-result-bootstrap-plan`; it is not a TP-5 path: TP-5 names `harness/scripts/pipeline-state.test.mjs`, which does not mention the verb): `C33-GFS2: with the Result bound in State a catalogue project prints the reconciliation-pending plan on the direct lane, byte for byte the owner-route answer, with no owner and while a State operation is in flight`.

RED against the original code (before the production edit): the plain call on a catalogue project with a bound Result refused with `SDC-AUTHORITY-UNAVAILABLE: companion-owning-lifecycle-context-required` (exit 2 against the expected 0); `node scratch/agent-out/test-in.mjs scratch/agent-out/w372/clone plugins/pipeline-core/scripts/pipeline-state-result-bootstrap.test.mjs --name "C33-GFS2"`: 1 test, 0 pass, 1 fail, exit 1. GREEN after: the same command, 1 test, 1 pass, 0 fail, exit 0.

What the case asserts (all in one spawned-CLI comparison of `continuity-owner-route.mjs run ... -- continuity-result-bootstrap-plan` against plain `pipeline-state.mjs continuity-result-bootstrap-plan`, State bytes read before and after each call):

- Agent-run (result-only) plan: the two stdout strings are EQUAL byte for byte (same keys, same `planSha256`); both exit 0; State bytes unchanged around both calls; no session-cleanup binding or in-flight member left by the owner route.
- PO-signed plan (a second class, `candidate-evidence.md`, also drifted): the answer carries a signing command with a wall-clock expiry (`--expires-at`, `expiresAt`), which differs between ANY two calls even on the same route. The case masks every ISO instant and compares the rest, `planSha256` included, exactly; it also asserts two owner-route calls are equal to each other under the same mask, so the mask hides nothing the lane could have changed. Raw byte equality of this plan is not attainable by construction and is not claimed.
- A fake armed member (an in-flight State operation) added to the registry: the direct call still prints the same answer and writes nothing.
- Still owner-bound: on a fresh catalogue project with an UNBOUND Result, a plain `continuity-result-bootstrap-plan` and a plain `continuity-result-bootstrap-apply` both exit 2 with `companion-owning-lifecycle-context-required` and State is unchanged; a plain apply on the bound project also exits 2 and writes nothing.

## Result block (budget checkpoint, honest state)

Held in hand: the `C33-GFS2` case RED on the original code (1 test, 0 pass, 1 fail, exit 1) and GREEN with the change (1 test, 1 pass, 0 fail, exit 0); the check file `w372-result-bootstrap-plan-direct-lane.check.test.mjs` (3 tests, 3 pass, exit 0).

Green, run alone with `node scratch/agent-out/test-in.mjs scratch/agent-out/w372/clone <file>`: `plugins/pipeline-core/scripts/pipeline-state-result-bootstrap.test.mjs` 40 tests, 40 pass, 0 fail, exit 0 (including the new case). `plugins/pipeline-core/lib/guard-maintenance-window-kernel-closure.test.mjs` run in the clone: GMWKC01 reports exactly 8 violations, the base set, all in other files (`native-goldfish-host-state.mjs` to `routine-repair.mjs`, `po-human-approval.mjs` to `critical-action-approval-card.mjs` and `human-command-render.mjs`, `push-prepare.mjs` to `human-command-render.mjs`, `toolchain-preflight.mjs` to the osv-scanner and semgrep adapters, the `routine-repair.mjs` spawn edge, `semgrep.mjs` to `security-scanner-diagnostics.mjs`); the other 10 cases pass; no violation names `pipeline-state.mjs`.

Also green, run alone: `plugins/pipeline-core/scripts/close-path-e2e.test.mjs` 9 tests, 9 pass, 0 fail, exit 0 (its owner-route plan with a bound Result, lines 492-493, takes the new lane). Not run: `plugins/pipeline-core/scripts/d3-signed-reconcile-commit.test.mjs`, `plugins/pipeline-core/scripts/finish-feature.test.mjs`, `plugins/pipeline-core/scripts/close-coordinator.test.mjs`, `plugins/pipeline-core/lib/pins/close-feature-names-reconcile-order-and-close-evidence.test.mjs`, and `harness/scripts/pipeline-state.test.mjs`.

## The proof case is in the patch (scope decision of the Coordinator)

The briefing asked for the case in the existing suite but also fixed the clone scope and the check to `pipeline-state.mjs` only. The Coordinator resolved it: the case belongs in the patch. The patch is therefore `git diff --binary <base> a013d3f5b` of the clone, two files: `plugins/pipeline-core/scripts/pipeline-state.mjs` (production commit 75ba8e115) and `plugins/pipeline-core/scripts/pipeline-state-result-bootstrap.test.mjs` (commit a013d3f5b: the `C33-GFS2` case appended at the end of the file, +76 lines, no existing line changed or removed). The check file allows exactly these two files, asserts the suite file only gains lines, and accepts the reverse apply ("tree already carries it", as w352). The suite is already registered, so no registration is needed. QG-04: no existing assertion was restated.

## Not proven

- The Windows condition (rows 2 and 4 of the analysis) is not reproduced; only that the answer needs no registry owner on this host.
- A race between the new predicate's read and the run's own read (State changing in between) would at worst make the direct run print a different read-only answer or an error; it never writes.
- Suites not run are listed in the result block. Verify, Critic review and PO acceptance are not run.
