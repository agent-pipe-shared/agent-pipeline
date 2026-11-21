# w570 — trust-anchor slice 6: entry-point audit, then the session-authority registry and the continuity owner take the owner, lock and state cores instead of the facade; the lib inversion list becomes empty (candidate 33, ADR-0108, design D-B)

Stacked on the candidate 33 chain; base is clone commit d0ffcf3a9 (trust-anchor slice 5 on the applied chain). It does not apply to a plain checkout of main, so its check file reports the apply case as skipped.
Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.
Design: `specs/sprint-alfred-epic/plans/c33/trust-anchor-seam-design.md` (sections 3, 4, 5 "Rules that hold for every slice", "Slice 6" and "Control slice C6"). PO decisions of 2026-11-20: option A and design D-B.

This cut is trust-anchor kernel code that no Critic has read. The control slice C6 of the design reads it next; no later slice lands before C6 is green.

## MUST NOT LAND YET: one script entry needs the facade import and is outside this dispatch's write list

The entry-point audit (`w570-entry-point-audit.md`, the fourth deliverable) found one script entry that can start the sanctioned run and has no facade in its static closure after this slice: `plugins/pipeline-core/scripts/continuity-owner-route.mjs` (line 127 calls `executeOnboardingContinuityOwnerRouteEntry`, which runs the six `continuity-result-*` entries through `port.executeCompanionOperation`). Without a static import of `./pipeline-state.mjs` in that script, `continuity-owner-route.mjs run` in a project with a session-authority catalogue refuses with `PS-AUTHORITY-OWNER-UNREGISTERED` once this patch has landed. That file is not in the write list, so it is NOT edited here and this dispatch's targeted outcome is a checkpoint, not a delivery. The Coordinator re-briefs the one-line import; this patch must not land before it.

Also reported, not edited: `scripts/design-approval-route.e2e.test.mjs` starts the route in its own process; it has no static facade import, but `buildSubmittedFeature` (line 455) imports the facade through a computed dynamic import before any route is bound, so the claim is made. The Coordinator may add a static import as hardening.

## What changed (four files in the clone, one commit)

- `lib/session-authority-registry.mjs`: line 18, `import * as state from './pipeline-state-authority-core.mjs'` (was `'../scripts/pipeline-state.mjs'`). The `state.` call sites keep their names; every member they use (the four write functions, the five companion functions, the two push inspectors, the port pair by computed name) is an export of the owner core, checked against its closed export list. The participant row `state-push-challenge` takes the owner core as its namespace through that one import; its source list is untouched and still names `scripts/pipeline-state.mjs` and every `pipeline-state-authority-*` file (N4). The observers' row already named the owner core since slice 5 (`lib/session-authority-observers.mjs` imports it), so no further row change was needed there.
- `lib/onboarding-continuity.mjs`: the one facade import is split into four. The seven handle functions come from `./pipeline-state-authority-core.mjs`; `inspectOwnedContinuityStateWriterLock` from `./pipeline-state-authority-lock-core.mjs`; `readState` and `statePath` from `./pipeline-state-core.mjs`; `readAcceptedDeliveryContract` from `./pipeline-state-accepted-contract-core.mjs`. The three local aliases (`readSanctionedPlanState`, `readSanctionedAcceptedContract`, `statePathForMethod`) are kept. (`continuity-status-core.mjs` also exports a `readState`; the one from `pipeline-state-core.mjs` is the facade's, as the design table names.) The strings `'../scripts/pipeline-state.mjs'` in the two onboarding source lists stay, because the facade still holds the dispatcher those exercises run.
- `scripts/architecture-boundary-check.test.mjs` (72 cases, was 71): `LIB_INVERSION_OFFENDERS` is `Object.freeze([])` (the case stays; it is deleted by the layer-module transaction). N1 gains its registry form (design 3.5): one child process each loads only the registry, only the observers and only the continuity owner, then the slot and the owner core, and shows: the sanctioned run refuses `PS-AUTHORITY-OWNER-UNREGISTERED`, a claim and an open refuse `PS-AUTHORITY-OWNER-FOREIGN`, a forged write handle and a forged companion handle refuse typed, the export lists of the slot and the owner core are the closed lists, the push port is made and answers `readAssurance` ("physical-readback") without the facade and a forged port is not owned, and after a late facade import the sanctioned run returns what the facade's own run returns.
- `lib/architecture-prospective-companion.test.mjs`: one bare `import '../scripts/pipeline-state.mjs'` after its imports (ADR-0107 Decision 4 lets a test import a script). Its closure already reached the facade through its fixture `architecture-prospective-materialization.fixture.mjs`, so the line is a guard against a later change of that fixture, not a repair. The briefing asked for it.

## Tests re-pointed

None weakened; each change follows the new structure.

- N1 asserted `coreLoadsFacade === true` (loading the owner core loads the facade through the registry and the continuity owner). The slice-5 notes say slice 6 turns that round: it now asserts `false`, with a message, because neither the registry nor the continuity owner loads the facade any more.
- R1's list is empty, as the briefing asks.

## Entry-point audit, summary (full text in `w570-entry-point-audit.md`)

- 872 files (every test file is its own process) have the registry, the observers or the continuity owner in their static closure; all 872 reached the facade before this slice, 158 still do after it and 714 do not (30 hook commands, 4 other hook modules, 106 scripts, 409 test files, 164 lib files, 1 other).
- Ten files name a route sink; four of them have the facade in the closure already. The decisions: `scripts/continuity-owner-route.mjs` CAN START and needs the import (reported, above); `design-approval-route.e2e.test.mjs` can start and loads the facade dynamically; `lib/architecture-prospective-companion.test.mjs` can start and already reached the facade through its fixture; `scripts/afk-activation.mjs` and `scripts/afk-claude-host.mjs` cannot start a route by a direct run (`refreshProjection` is not injected, the host transaction refuses); `lib/chat-gate-ceremony.mjs` calls its own port; `architecture-boundary-check.test.mjs` runs children.
- Hooks: none names a sink; no stop. Protected test file needing the import: none.

## Not changed

- The facade, the owner core, the lock core, the slot, the kernel list, the threat model, `protected-baseline.json`, the human-guard override identity files, `harness/verify-suites.json` and `harness/scripts/pipeline-state.test.mjs`.
- `scripts/continuity-owner-route.mjs` and `scripts/design-approval-route.e2e.test.mjs` (see above).
- No hook gained a facade import; no new lib file; no `DYNAMIC_IMPORT_EDGES` entry; no boundary-policy exception; no ratchet raised.
- Registry row 37 source list: unchanged on purpose (N4 asserts it still names the facade).
- No renamed export, error code or message; no port method.

## Deviations from the design, for C6 and the Coordinator to decide

1. The design expected `lib/architecture-prospective-companion.test.mjs` to lack the facade; its fixture imports it. The bare import was added anyway because the briefing asks for it.
2. A script entry outside the write list needs the facade import (above): the slice delivers its own four files and stops for that script.
3. The audit is a reading plus a text scan of named sinks over static imports; see "Not proven".

## Not proven

- The audit lists starters it knew by name; a route reached through a name it did not list, or through a computed property, was not found. The chain from `lib/afk-ledger.mjs` through `afk-transaction-host.mjs` to `settleSourceOwnedOnboardingAfkProjection` was read only as far as the entries that call the host transactions; the other exported starters that `lib/project-onboarding-v3.mjs`, `lib/session-cleanup-recovery.mjs`, `scripts/session-cleanup.mjs` and `scripts/project-onboarding-v3.mjs` import (the onboarding apply and bind functions) were not traced to the sanctioned run; they run through the continuity port's own operations, which need an owning requester.
- The audit's static closures do not see a computed dynamic import. Five files import the facade by a literal dynamic `import()`; one test (above) by a computed one; `lib/pre-commit-hook-install-core.mjs` by a computed path (slice 8).
- N1 in its registry form runs on one platform and one Node version; native Windows was not run.
- The rebind of an existing catalogue after the byte change of the registry and the continuity owner was not run against a live catalogue (the row's source list did not change, but two of its files' bytes did).
- The heavy e2e and native-host suites were not run by this dispatch; the Coordinator runs them on the integrated stack.
- The check file is a new test file and needs registration in the Verify suite list.
- Suite results are listed in the dispatch report, not here.
