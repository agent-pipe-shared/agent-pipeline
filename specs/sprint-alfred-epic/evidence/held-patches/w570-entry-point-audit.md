# w570 entry-point audit for trust-anchor slice 6 (candidate 33, ADR-0108, design D-B)

Written before the first edit of slice 6. Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged. Design: `specs/sprint-alfred-epic/plans/c33/trust-anchor-seam-design.md`, section 3.7 and "Slice 6". Basis: the applied chain at clone commit d0ffcf3a9 (slice 5), read in the scratch clone.

## Question

After slice 6 the registry and `lib/onboarding-continuity.mjs` no longer import the facade `plugins/pipeline-core/scripts/pipeline-state.mjs`. A process that loads either, or the observers, therefore no longer loads the facade, and the facade's load-time claim on the owner slot is not made there. In such a process `runSanctionedPipelineState` refuses with `PS-AUTHORITY-OWNER-UNREGISTERED`, and so would the push port's `executeOperation` and `finishOperation`. Which process entries can reach those routes without the facade?

## Method

- A read-only node script walked the static imports (`import ... from`, `export ... from`, bare `import "x"`; relative specifiers only) of every `.mjs`/`.js`/`.cjs` file of the clone outside `.git`, `node_modules`, `scratch` and `evidence`. It was run on the graph of the clone as it is, and on the graph with the two slice-6 edge changes applied virtually (registry: facade edge replaced by the owner core; onboarding: facade edge replaced by the owner core, the lock core, `pipeline-state-core` and the accepted-contract core). The script lives in the scratch folder of the dispatch and is not part of the product.
- The sinks were found by reading. The sanctioned run (`runSanctionedPipelineState`) is called at three places, all in `lib/onboarding-continuity.mjs`: `runOwnedContinuityCompanionState` (reached by `continuityExecuteCompanionOperation`, which is the port method `executeCompanionOperation`, by `executeOnboardingContinuityOwnerRouteEntry`, by `settleSourceOwnedOnboardingAfkProjection`), `continuityMethodInvoke` (the controlled-method exercise) and `controlledAfkExerciseCompanion`. The push port's `executeOperation` and `finishOperation` are called by `runStatePushSource` in the owner core alone (reached through the port method `runPushSource`, which only the facade holds) and by tests. The registry's own executors (`executeSourceOwnedSessionAuthorityCompanionWrite`, `executeSourceOwnedSessionAuthorityStateWrite`, `executeSourceOwnedControlledContinuityTicketProbe`) and the controlled exercise ports are named by the facade, the registry and `lib/onboarding-continuity.mjs` alone.
- A second pass scanned the TEXT of every file for those sinks (the three methods, `executeOnboardingContinuityOwnerRouteEntry`, the AFK host transactions, `runSanctionedPipelineState`, `settleSourceOwnedOnboardingAfkProjection`, the controlled exercise ports and artifact preparer, the registry executors, `createOnboardingContinuityAuthorityProducerPort`, the two owner-core executors) and kept the files whose static closure holds the registry, the observers or `lib/onboarding-continuity.mjs`.

## Counts

Entries here are all files, because every test file is its own process; a `lib/` file is counted as a file, not as an entry.

| | before slice 6 | after slice 6 |
|---|---|---|
| files whose static closure holds the registry, the observers or `lib/onboarding-continuity.mjs` | 872 | 872 |
| of them with the facade in the closure | 872 | 158 |
| of them WITHOUT the facade in the closure | 0 | 714 |

The 714 after: 30 hook commands, 4 other hook modules, 106 scripts, 409 test files, 164 `lib/` files, 1 other. The 158 that keep the facade: 17 scripts, 136 test files, 5 `lib/` files.

Of the 714, the text pass found ten files that name a sink (the table below) and no hook among them. The other 704 do not name any of the sinks scanned for. That is NOT a proof that none of them can start a route: the exported onboarding starters that lead to a sink only through the continuity port's own operations (for example `applyOnboardingKickoff`, `bindOnboardingSessionCleanup`, imported by `lib/project-onboarding-v3.mjs`, `lib/session-cleanup-recovery.mjs`, `scripts/session-cleanup.mjs`, `scripts/project-onboarding-v3.mjs`) were NOT traced to the sanctioned run, and the chain from `lib/afk-ledger.mjs` (it imports `executeSourceOwnedAfkHostEffect` and `settleSourceOwnedAfkHostProjection` from `lib/afk-transaction-host.mjs`) to `settleSourceOwnedOnboardingAfkProjection` is NOT traced. Those two items are open (see "Result").

## Entries that name a sink, and the decision for each

| File | Kind | Facade in closure after the slice | What it starts | Decision |
|---|---|---|---|---|
| `scripts/continuity-owner-route.mjs` | script, run directly (`run`, `release-orphan`) | no | line 127 calls `executeOnboardingContinuityOwnerRouteEntry`, which calls `port.executeCompanionOperation` and, inside it, the sanctioned run for the six `continuity-result-*` entries. The script holds the facade path only as a string for a refusal message | CAN START. It needs an import of the facade. The file is outside the write list of this slice: reported, not edited. STOP for this entry; the Coordinator re-briefs |
| `scripts/design-approval-route.e2e.test.mjs` | test | no (static) | `bindRouteOwner` calls `port.executeOperation` and `ownedCli` calls `port.executeCompanionOperation` of the continuity port, which runs the sanctioned run | CAN START, and the facade IS loaded: `buildSubmittedFeature` (line 455) does `stateModule ??= await import(pathToFileURL(CLI).href)` before any `bindRouteOwner`, and `ownedCli` reads `stateModule.statePath`. The load registers the claim. No edit; a static import would be an optional hardening outside the write list |
| `lib/architecture-prospective-companion.test.mjs` | test | YES, through its fixture `lib/architecture-prospective-materialization.fixture.mjs` (a static import of the facade) | drives a port's `executeOperation` (line 31) | CAN START; the facade is in its closure and loads before the first call (the fixture is its sixth import, the registry its twelfth). The design expected a missing import here; the fixture already supplies it. The patch adds one explicit bare import of the facade anyway, as the briefing asks; it only guards against a later change of the fixture |
| `scripts/afk-activation.mjs` | script, run directly (`activate`) | no | `executeAfkActivationHostTransaction`, which refuses with `AFK-PROJECTION-WRITER-UNAVAILABLE` unless the caller injects `refreshProjection` (`requireProjectionWriter`); a direct run injects nothing | CANNOT START by a direct run; a caller that injects the writer is a test or a host process that owns its own loading. No import |
| `scripts/afk-claude-host.mjs` | script, run directly | no | `executeAfkEntryHostTransaction`, same guard | CANNOT START by a direct run. No import |
| `lib/chat-gate-ceremony.mjs` | lib | no | calls `finishOperation` of its own chat-gate port | not the push port, not the sanctioned run. Nothing to do |
| `scripts/architecture-boundary-check.test.mjs` | test (in the write list) | no | the test process only reads sources and spawns child processes; the children import the slot, the registry or the facade as each case needs | does not start a route in its own process. No facade import; the N1 registry form is a child process that imports only the registry |
| `lib/afk-transaction-host.test.mjs`, `scripts/pipeline-state-result-bootstrap.test.mjs`, `scripts/signing-disclosure-sweep/state-owner.fixture.mjs` | test, test, fixture | YES | route sinks named | facade already in the static closure. Nothing to do |

Hook entries: none of the 34 hook files names a sink. The two hooks that import `lib/onboarding-continuity.mjs` directly (`hooks/guard-push.mjs` mentions it in a comment only; `hooks/codex-session-start-hint.mjs` imports `readOnboardingIntakeCheckpoint` and `readOnboardingIntakeMaterialInput`) import read functions, not starters. The other hooks reach the three modules only through `lib/human-guard-override.mjs`, `lib/chat-gate-ceremony.mjs` and the observers, which hold their own ports. A hook is not a facade import candidate (ADR-0107, Decision 1), and none needs one: no STOP.

## Reading: the exported starters and who imports them

By `rg` over `plugins/`, `harness/` and the top-level `scripts/` (non-test files unless said):

- `executeOnboardingContinuityOwnerRouteEntry`: `scripts/continuity-owner-route.mjs` only (and one test that asserts it exists and is refused).
- `executeAfk*HostTransaction`: `scripts/afk-activation.mjs`, `scripts/afk-claude-host.mjs`.
- `settleSourceOwnedOnboardingAfkProjection`, `createSourceOwnedControlled{Continuity,MethodAfk}ExercisePort`, `prepareControlledMethodContinuityArtifacts`, the registry's three executors: the facade, `lib/onboarding-continuity.mjs`, `lib/afk-transaction-host.mjs`, `lib/controlled-continuity-method-dispatch.mjs` and the registry; the last two take preparation functions only.
- `.executeOperation(` and `.finishOperation(` of the push port: the owner core's `runStatePushSource`; tests; the other hits are the chat-gate and override ports.

## Dynamic edges the static pass cannot see

Five files import the facade through a literal dynamic `import()`: `scripts/design-course-session.mjs`, `scripts/dispatch-briefing.mjs`, `scripts/pipeline-state.test.mjs`, `scripts/generate-runbook.test.mjs`, `scripts/d3-signed-reconcile-commit.test.mjs`. The computed dynamic import of `scripts/design-approval-route.e2e.test.mjs` (line 455) is the one above. `lib/pre-commit-hook-install-core.mjs` reaches the facade by a computed path (slice 8). Static closures of those files were counted without these edges.

## Result

- Stop for a hook: none found among the sinks scanned; the two open tracing items above (onboarding apply/bind starters, the afk-ledger chain) are NOT closed, so "no hook can start a route" is a reading with those two gaps named, not a closed finding.
- `scripts/design-approval-route.e2e.test.mjs` starts the route in its own process, loads the facade by a computed dynamic import first: reported, not edited; the Coordinator decides on a static import.
- Protected test file that needs the import: none.
- Script entry that needs the facade import: `plugins/pipeline-core/scripts/continuity-owner-route.mjs` (outside the write list: the Coordinator re-briefs; until its import exists, `continuity-owner-route.mjs run` in a catalogue project refuses with `PS-AUTHORITY-OWNER-UNREGISTERED` after slice 6 lands).
- Test file in the write list that needs the import: none (`lib/architecture-prospective-companion.test.mjs` already has the facade in its closure through its fixture).

The lists above are a reading plus a text scan, not a proof: a starter reached through a name the scan did not list, or through a computed property, was not found.
