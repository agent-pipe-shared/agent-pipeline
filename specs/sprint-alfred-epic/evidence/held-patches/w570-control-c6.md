# Control slice C6 (trust-anchor slice 6) — result

- Checked commits: scratch clone commits 7ac74280a (slice 6 repoint, the content of `w570-trust-anchor-slice6-last-repoint.patch`) and a5109f799 (a bare facade import in `scripts/continuity-owner-route.mjs`, the one script entry the audit found without the facade), over d0ffcf3a9.
- Checker: read-only fresh-context subagent (implement-tier model), questions of design section 5 "Control slice C6" plus the two chains the audit left untraced, hook stops, the offender list, the slice-8 edge and lib imports of scripts/ and hooks/.
- Verdict: **C6 GREEN, with one qualification** (question 1 is "partly", see below).

| Q | Verdict | Evidence (paths under plugins/pipeline-core/ unless named) |
|---|---|---|
| 1 audit attached, every entry kind counted and decided | partly | `w570-entry-point-audit.md` (committed b8a91f8cc) counts 30 hook commands, 4 other hook modules, 106 scripts, 409 tests, 164 lib files, 1 other; it decides each of the 10 entries that name a sink and the hooks as one group; the other 704 entries are counted, not listed one by one |
| 2 a non-test lib file imports scripts/ or hooks/ | no hit | the R1 scanner and a static search are empty; the dynamic imports in lib name lib or harness files; the scripts/ and hooks/ imports in lib/pre-commit-hook-install-core.mjs sit inside the generated hook template text |
| 3 slice-8 edge gone | yes | lib/pre-commit-hook-install-core.mjs imports `./pipeline-state-plan-approval-core.mjs`; "pipeline-state.mjs" appears only in a comment |
| 4 LIB_INVERSION_OFFENDERS empty, case kept | yes | scripts/architecture-boundary-check.test.mjs: `Object.freeze([])`, the case still runs; the N1 case asserts the core does not load the facade |
| 5 every executing script entry loads the facade, no hook does | yes | scripts/continuity-owner-route.mjs imports `./pipeline-state.mjs` before its sink call; `executeOnboardingContinuityOwnerRouteEntry` has no other importer; no hook imports the facade or names a sink |
| 6 untraced chains: a hook or a script reaching the sanctioned run or the push port without the facade | no path | `runSanctionedPipelineState` has three non-test callers, all inside lib/onboarding-continuity.mjs; (a) the afk-ledger settle chain reaches it only through the controlled AFK exercise port, which no hook, script or other lib file calls; the public `executeAfk*HostTransaction` never settles; (b) the onboarding bind/release starters use the authority execute/finish route, never the companion operation; the push port's executeOperation is reached only through `runPushSource`, called only by scripts/pipeline-state.mjs |
| 7 protected test file touched | no | the five changed paths match no protected-baseline pattern and no protected test path |
| 8 push port reads without the facade | report | readBaseline, observeOperation, observeTerminal, reconcile and readAssurance use neither the owner callbacks nor the owner port; the N1 registry case asserts readAssurance answers "physical-readback" without the facade; the write path needs the opened owner port |
| 9 onboarding-continuity source lists and split import | yes | both source lists keep `'../scripts/pipeline-state.mjs'` and name owner slot, owner core and lock core; the handle functions come from the owner core, the lock inspector from the lock core, readState/statePath from lib/pipeline-state-core.mjs, readAcceptedDeliveryContract from lib/pipeline-state-accepted-contract-core.mjs; registry row 37 names the three `pipeline-state-authority-*.mjs` files and the facade |

Qualification: the audit decides per sink-naming entry and counts the rest; it does not list the 704 entries that no longer reach the facade one by one. The two tracing gaps the audit named are closed by the code read of question 6.

Informational: the audit says the facade names the controlled exercise ports; no caller of them was found outside lib/onboarding-continuity.mjs (afk-transaction-host calls only the settle projection).

Not proven: no Critic has read slice 6; Full Verify, native Windows and PO acceptance pending.
