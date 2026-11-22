# Candidate 34 plan: architecture split (2026-11-21)

Status: completed in Candidate 34 build chain (2026-11-22). All 12 pre-wave functional/governance items and all 56 over-bound non-test modules are split at or under the 1,000-line bound (`0` `over-line-bound` files remaining, all 40 `over-line-bound` boundary-policy exceptions retired, `0` `forbidden-dependency` findings). It builds on
[`architecture-remediation-plan-2026-11-20.md`](architecture-remediation-plan-2026-11-20.md) (the remediation plan), whose rules D.2, the
corrections T18/T19 (D.3, D.4), the facade policy D-5 and the release wording D.6/D-7 apply unchanged; this plan does not repeat them.
Findings of the PO's parallel greenfield tests are added to section G as they arrive.

## A. Goal and scope

**Goal:** every non-test file of this repository at or under the line bound (1,000), with every boundary-policy exception lowered to the new
size after each cut and deleted once the file is under the bound.

**Scope rule (PO 2026-11-21, "die ausnahmen sind aber kein grund sie nicht zu optimieren"):** the target set is row 1 of
`node scripts/arch-release-numbers.mjs .` (every over-bound file, excepted or not), NOT the finding list of the boundary check. An exception
only records a high-water mark; it is never a reason to leave a file out.

**Measured at HEAD `7d064bf81` (2026-11-21):**

| Number | Value | Command |
|---|---|---|
| non-test files over the bound / their lines | 56 / 119,845 | `node scripts/arch-release-numbers.mjs .` row 1 |
| files past their accepted ratchet | 25 | row 2 |
| exceptions (all / over-line) | 43 / 40 | row 3 |
| over-bound files with no exception at all | 16 | boundary check findings without "past its accepted" |
| lib/lib-guard imports of scripts and hooks | 0 | row 4 (layering restored in 33) |
| unowned paths / forbidden dependencies | 0 / 0 | rows 6, 7 |
| modules map / fitness model | 10 / 9 | row 8 (no check compares them; T2 remainder) |

The boundary check is red today (exit 1, 41 findings: 25 past-ratchet, 16 without exception). Ending that red is the first measurable result
of 34; the bound itself is the end state.

## B. The full target list (56 files)

Status: `past(N)` = over its accepted `maxLines` N (a finding); `none` = no exception (a finding); `within(N)` = under its exception (not a
finding, still in scope). Route: **P** = protected or guard-owned (protected-route PO session; confirm with `repair-map.mjs` per D.2), **K** =
listed in `NEVER_LIFTABLE_KERNEL_PATHS` or importing into it (kernel list and threat-model case GMWKC03 per T18), **C** = public contract in
the map (wave-end map commit), **-** = ordinary clone-slice route. Routes marked (?) are not yet confirmed and are the first step of the slice.

| # | File | Lines | Status | Route | Wave |
|---|---|---|---|---|---|
| 1 | `plugins/pipeline-core/scripts/pipeline-state.mjs` | 14,442 | past(13850) | P, K | 1 (cut map C.1) |
| 2 | `plugins/pipeline-core/lib/onboarding-continuity.mjs` | 10,121 | within(12365) | K | 1 (cut map C.2) |
| 3 | `plugins/pipeline-core/lib/project-onboarding-v3.mjs` | 7,336 | within(7807) | - (?) | 1 (cut map C.3) |
| 4 | `plugins/pipeline-core/lib/human-guard-override.mjs` | 7,057 | past(6840) | P, K | 1, last (cut map C.4) |
| 5 | `plugins/pipeline-core/lib/session-cleanup-recovery.mjs` | 3,166 | past(3161) | - (?) | 2 |
| 6 | `plugins/pipeline-core/scripts/po-human-approval.mjs` | 3,071 | past(2960) | P | 3 |
| 7 | `plugins/pipeline-core/hooks/guard-push.mjs` | 3,020 | past(2814) | P, C | 3 |
| 8 | `plugins/pipeline-core/scripts/codex-critic-isolation.mjs` | 2,577 | within(2577) | - | 2 |
| 9 | `plugins/pipeline-core/lib/native-goldfish-host-state.mjs` | 2,526 | past(1614) | C | 2 |
| 10 | `plugins/pipeline-core/lib/guard-maintenance-window.mjs` | 2,350 | past(2087) | P, K | 1, with C.4 S1 (it grows by the kernel entries) |
| 11 | `plugins/pipeline-core/scripts/codex-critic-host.mjs` | 2,166 | past(2157) | - | 2 |
| 12 | `plugins/pipeline-core/scripts/onboarding-init.mjs` | 1,975 | past(1800) | - (?) | 2 |
| 13 | `setup.mjs` | 1,921 | within(1921) | - | 4 |
| 14 | `plugins/pipeline-core/hooks/guard-dispatch-budget.mjs` | 1,892 | within(2101) | P | 3 |
| 15 | `plugins/pipeline-core/lib/governance-event-store.mjs` | 1,891 | within(1891) | - | 2 |
| 16 | `plugins/pipeline-core/lib/guard/shell-grammar.mjs` | 1,890 | past(1586) | P | 3 |
| 17 | `plugins/pipeline-core/lib/backlog-state.mjs` | 1,793 | past(1786) | - | 2 |
| 18 | `plugins/pipeline-core/lib/session-authority-registry.mjs` | 1,793 | past(1428) | C | 2 |
| 19 | `plugins/pipeline-core/scripts/dispatch-briefing.mjs` | 1,751 | none | - | 2 |
| 20 | `harness/scripts/apply-pending-protected-edits.mjs` | 1,690 | within(1690) | P (?) | 3 |
| 21 | `plugins/pipeline-core/lib/review-admission-read.mjs` | 1,654 | none | - | 2 |
| 22 | `plugins/pipeline-core/scripts/security-scan.mjs` | 1,604 | past(1211) | - | 2 |
| 23 | `plugins/pipeline-core/scripts/close-coordinator.mjs` | 1,582 | none | - | 2 |
| 24 | `plugins/pipeline-core/lib/continuity-state.mjs` | 1,562 | past(1491) | - (?) | 2 |
| 25 | `plugins/pipeline-core/hooks/guard-git.mjs` | 1,557 | past(1507) | P | 3 |
| 26 | `plugins/pipeline-core/lib/git-cmd.mjs` | 1,463 | within(1463) | P (?) | 3 |
| 27 | `plugins/pipeline-core/lib/local-worker-supervisor.mjs` | 1,437 | past(1434) | - | 4 |
| 28 | `plugins/pipeline-core/scripts/verify-journal.mjs` | 1,435 | past(1368) | - | 4 |
| 29 | `plugins/pipeline-core/scripts/runner-transcript-recovery.mjs` | 1,427 | none | - | 4 |
| 30 | `plugins/pipeline-core/lib/guard/command-catalogue.mjs` | 1,421 | none | P | 3 |
| 31 | `plugins/pipeline-core/scripts/check-backlog-state.mjs` | 1,353 | within(1353) | - | 4 |
| 32 | `plugins/pipeline-core/scripts/usage-ledger.mjs` | 1,348 | none | - | 4 |
| 33 | `plugins/pipeline-core/hooks/antigravity-pretool-guard.mjs` | 1,314 | past(1106) | P | 3 |
| 34 | `plugins/pipeline-core/lib/runner-profile-migration-v3.mjs` | 1,312 | past(1295) | - | 4 (after C.3: it imports back from the v3 facade) |
| 35 | `plugins/pipeline-core/lib/model-family-host-store.mjs` | 1,287 | past(1280) | - | 4 |
| 36 | `plugins/pipeline-core/lib/protected-test-paths.mjs` | 1,276 | past(1149) | P | 3 |
| 37 | `plugins/pipeline-core/scripts/codex-host-repository-init.mjs` | 1,246 | within(1246) | - | 4 |
| 38 | `plugins/pipeline-core/lib/feature-package-registration.mjs` | 1,226 | none | - | 4 |
| 39 | `harness/scripts/verify.mjs` | 1,215 | past(1206) | P | 3 |
| 40 | `plugins/pipeline-core/lib/critic-course-admission.mjs` | 1,213 | none | - | 4 |
| 41 | `plugins/pipeline-core/lib/pre-commit-hook-install-core.mjs` | 1,192 | none | P (?) | 3 |
| 42 | `plugins/pipeline-core/hooks/guard-dispatch.mjs` | 1,178 | past(1063) | P | 3 |
| 43 | `plugins/pipeline-core/lib/wsl-ipc-compatibility.mjs` | 1,134 | within(1134) | - | 4 |
| 44 | `plugins/pipeline-core/scripts/finish-feature.mjs` | 1,134 | none | - | 4 |
| 45 | `plugins/pipeline-core/lib/runner-profile-migration-v2.mjs` | 1,133 | within(1133) | - | 4 |
| 46 | `plugins/pipeline-core/scripts/session-critic-finalizer.mjs` | 1,132 | none | - | 4 |
| 47 | `plugins/pipeline-core/lib/po-gate-authority-read.mjs` | 1,119 | none | - | 4 |
| 48 | `plugins/pipeline-core/scripts/push-prepare.mjs` | 1,117 | none | - (?) | 4 |
| 49 | `plugins/pipeline-core/scripts/project-onboarding-v3.mjs` | 1,076 | within(1159) | - | 4 (after C.3) |
| 50 | `plugins/pipeline-core/lib/execution-lane-credential.mjs` | 1,068 | within(1068) | - | 4 |
| 51 | `plugins/pipeline-core/lib/slice-queue.mjs` | 1,063 | past(1042) | - | 4 |
| 52 | `plugins/pipeline-core/scripts/codex-isolated-critic-contract.mjs` | 1,048 | within(1048) | - | 4 |
| 53 | `plugins/pipeline-core/scripts/critic-dispatch-preflight.mjs` | 1,040 | none | - | 4 |
| 54 | `plugins/pipeline-core/lib/critic-generic-batch.mjs` | 1,026 | none | - | 4 |
| 55 | `plugins/pipeline-core/lib/review-economy.mjs` | 1,020 | none | - | 4 |
| 56 | `harness/scripts/guard-split-map.mjs` | 1,005 | past(1001) | - | 0 (the extractor itself; trim it first) |

Files 27 to 56 are each one extraction of 20 to 450 lines; files 5 to 26 need two or three parts each. Their seams are found by the slice's own
first step (`guard-split-map.mjs list` plus the importer and pin survey of D.2); no cut map exists for them yet (D.4 rows 6 to 12 of the
remediation plan give names-only seams for several).

## C. Cut maps of the four large files

Each map was produced read-only by a scout on 2026-11-21 (line numbers at HEAD `700f40539`, sizes are estimates ±30 lines, call graphs
sampled by `rg`, not machine-checked). The first step of every slice re-measures with `guard-split-map.mjs list` and stops on a mismatch.

### C.1 `scripts/pipeline-state.mjs` (14,442 lines)

**Shape.** 18 groups; the verbs are `case` bodies inside ONE function (`runStateSource`, lines 10920 to 13922), not top-level functions. A
moved case becomes `function runXCase(ctx)` over the preamble bindings (`dir, now, gitHead, gitCandidate, poGateAuthority, sub, rest, flags,
existing, base, deps`); no case uses raw `argv`, `break` or fall-through, every case returns.

**Facade floor (G0, about 1,700 to 2,100 lines).** Pinned by `scripts/architecture-boundary-check.test.mjs`: the owner claim
(`claimStateAuthorityOwner`, one call site, line 640), the per-method `stateAuthorityPort()` counts (mintCompanion 2, sealCompanion 9,
install 4/3/1, mintWrite 1, runPushSource 1), `stateOwnedCompanionFailureFrames` and `stateBoundContinuityReleaseWitnesses` declared once in
the facade; `lib/pipeline-state-authority-owner-slot.mjs:94` admits the claim only from `scripts/pipeline-state.mjs`. Staying in the facade:
`writeState`, the lock and atomic writers, the bootstrap writers, the dispatcher prelude and tail, `run`, `main`, and the three cases that call
`stateAuthorityPort()` (afk-project, set-phase, approve-plan). **The facade stays above 1,000 lines unless those pins are re-cut**: decision
D34-2.

**Parts (lib/, named `pipeline-state-*.mjs`, never `pipeline-state-authority-*` — that prefix makes test N4 demand a registry row):**

| Part | Content | Lines | Needs |
|---|---|---|---|
| `-util-core` | pure helpers, recovery bridge, governance-gate marker | 330 | none |
| `-result-core` | continuity request/result readers, result bootstrap observers | 740 | util |
| `-proof-publication` | publication, critical-proof cluster | 630 | util, result |
| `-profile-core` | plan profile and actor helpers, `resolvePoRebindRunner`, design-signature observer | 305 | util |
| `-continuity-txn` | final-integration, course transactions, lifecycle events | 865 | util, result |
| `-inspect` | `buildInspectNextAction`, inspect case | 560 | profile, verify-setup |
| `-verify-setup` | gate estimate, calibration verify, late verify, four safe cases | 530 | util, profile |
| `-result-maint` | legacy adoption, result-rebind, -retire, case-migration | 660 | result |
| `-revision-close` | authority revision, result-close | 867 | result |
| `-result-bootstrap` | bootstrap incl. `reconcileSigningRoute` | 700 | result, proof |
| `-po-plan`, `-po-commands` | PO-authority plan builders and commands | 820 + 840 | profile |
| `-feature-package-read`, `-feature-package-write` | feature-package | 480 + 600 | proof, bootstrap |
| `-ack-deploy` | acknowledgement approvals, deploy | 680 | proof |
| `-plan-support`, `-plan-cases` | plan approval support and its cases | 515 + 690 | profile, proof |
| `-approve-plan` | approve/revoke/bind/legacy-v2 family | 560 | plan-support, proof |
| `-push` | approve-push, push threat model, push subject | 450 | proof |
| `-close` | close-feature, discard-feature | 430 | result, proof |
| `-misc` | public handover, rebind-approval, enrollment retirement | 210 | |

**Hazards.** (a) Writers are injected through a lazily bound factory kept in the facade (precedents: `closedEvidenceRepair` at 10743,
`runConfigureVerifyReplace` at 10123); a module-level register in lib would be shared with the second facade instance test N3 loads.
(b) About 55 `import.meta.url` sites change meaning under lib/: inject `writerPath` or use `../scripts/…` URLs. (c) Only two names are
defined in scripts: `runToolchainPreflight` (already injectable via `deps.toolchainPreflight`) and `criticalScratchArtifactPaths`
(`scripts/po-human-approval.mjs:932`): both must be injected or lowered to lib before the parts that use them move. (d) Text pins on the
facade: `lib/pins/three-runner-happy-path-with-two-po-approvals.test.mjs:629-648`, `scripts/generate-runbook.test.mjs:209/231`,
`scripts/pipeline-state.test.mjs:4047`, `lib/design-workflow-package-route.test.mjs:160`,
`lib/pins/role-route-preflight-with-self-dispatch-fallback.test.mjs:632`,
`lib/pins/revised-native-design-cannot-reach-a-new-advisor-course.test.mjs:285`,
`lib/pins/greenfield-design-course-cost-and-proportionality.test.mjs:55` (a lower bound: the search matched same-line reads only).
(e) Every new file joins `NEVER_LIFTABLE_KERNEL_PATHS` (GMWKC01) and the threat-model text (GMWKC03). Not checked: whether the
`state-push-challenge` source row (`lib/session-authority-registry.mjs:37`) must list parts that hold code its producer runs; the path lists at
`lib/onboarding-continuity.mjs:8965/9492`. (f) Shipped-module byte pin: every module at least 4 KiB under 1 MiB (the facade is 932,085 bytes
today; splitting only helps).

**Slices.** S1 util + profile + result (1,375), S2 proof + continuity-txn (1,495), S3 result-maint + result-bootstrap (1,360), S4
revision-close + feature-package-read (1,350), S5 feature-package-write + ack-deploy (1,280), S6 po-plan + po-commands (1,660), S7 inspect +
verify-setup + misc (1,300), S8 plan-support + plan-cases + push (1,650), S9 approve-plan + close (990). Protected (`PB-SANCTIONED-WRITER`):
every slice is a protected-route session; serial.

**Tests per group** (the slice runs these plus every importing suite, D.2): core `scripts/pipeline-state.test.mjs`,
`scripts/architecture-boundary-check.test.mjs`, `scripts/pipeline-state-observer-conformance.test.mjs`; continuity
`scripts/pipeline-state-lifecycle-event.test.mjs`; publication `scripts/close-coordinator.test.mjs`, `scripts/critical-human-proof-gate.test.mjs`;
inspect `scripts/pipeline-state-inspect*.test.mjs`; verify `scripts/pipeline-state-late-verify.test.mjs`,
`scripts/pipeline-state-calibration-recovery.test.mjs`; result maintenance `scripts/pipeline-state-result-rebind.test.mjs`,
`-result-case-migration`, `-revocation`; bootstrap `scripts/pipeline-state-result-bootstrap.test.mjs`, `scripts/d3-signed-reconcile-commit.test.mjs`;
PO authority `scripts/rebind-approval.test.mjs`, `scripts/pipeline-state-rebind-runner.test.mjs`; feature package
`scripts/pipeline-state-rebind-mutable.test.mjs`, `scripts/register-feature-package-readback.test.mjs`; plan `scripts/design-approval-route.e2e.test.mjs`,
`scripts/pipeline-state-reopen-design.test.mjs`; push `scripts/pipeline-state-push-anchor.test.mjs`,
`scripts/pipeline-state-approve-push-argv-closure.test.mjs`, `scripts/push-prepare.test.mjs`; close `scripts/pipeline-state-discard-feature.test.mjs`,
`scripts/finish-feature.test.mjs`. Not mapped: `set-gate-estimate`, `update-public-handover`, `result-retire` (no dedicated suite found).

### C.2 `lib/onboarding-continuity.mjs` (10,121 lines)

**Precedent.** The facade already re-exports five parts (`-support` and four `-session-cleanup*`); new parts are named
`onboarding-continuity-*.mjs` and sit above them.

**Parts (each at most about 950 lines).** Onboarding side: `-common` (constants, `SimulatedKickoffCrash`, `KICKOFF_FAULT_STAGES`, shared
filesystem helpers, 330), `-drift` (closed-evidence drift, 330), `-classify` (observe and classify, 716), `-repair` (240), `-handover`
(Next action and public duty, 390), `-kickoff-plan` (680), `-promotion-plan` (495), `-promotion-build` (410), `-intake-checkpoint`
(checkpoint and retirement, 710), `-intake-generate` (generate and recapture, 710), `-bootstrap` (bootstrap and spec marker, 820),
`-kickoff-apply` (385), `-promotion-apply` (421). Authority side: `-authority-core` (lines 6698-6930 plus the retired-owner block 8890-8952 and
EVERY module-level WeakMap/WeakSet/AsyncLocalStorage, defined once, 380), `-authority-port` (370), `-shared-state` (350), `-companion` (430),
`-afk` (346), `-afk-exercise` (530, split from `-afk` so they form no cycle), `-method-prepare` (420), `-exercise` (640). Facade about 250
lines of explicit named re-exports.

**Hazards.** (a) Identity registries exist exactly once (authority hub 6698-6701, 7119, 7327, 7693-7702, 8176-8177, 8470, 8890-8891; exercise
locals 8953, 9482-9486, 9892-9896); the capped maps at 7328 and 8471 are used before their declaration inside function bodies, keep that.
(b) `SimulatedKickoffCrash` is checked by `instanceof`: one class definition. (c) An existing lazy cycle with session-authority-registry,
afk-ledger, afk-transaction-host, controlled-continuity-method-dispatch, owned-continuity-verification and others: no part may call an imported
function at top level. (d) `session-authority-registry.mjs` looks up `isOwnedOnboardingContinuityAuthorityProducerPort` and
`createOnboardingContinuityAuthorityProducerPort` on the namespace: both stay facade exports. (e) Source digest: `session-authority-registry.mjs:34`
binds `sourceSha256` to the single facade path; moved authority code must be added (a PF-52 catalogue migration). (f) Hard-coded source
module lists at 8964, 9491, 10010 and `afk-ledger.mjs:635` must name the parts. (g) Kernel: the facade is in `NEVER_LIFTABLE_KERNEL_PATHS`
(`guard-maintenance-window.mjs:210-217`); every part joins it and GMWKC03; the entry at 347-351 (two computed dynamic imports from the
method-prepare group) is re-keyed to that part. (h) Text pins: `onboarding-continuity.test.mjs:4935` (PROMOTION_FOLDER_SAFE_ID),
`authority-seal-readers.test.mjs:215`, `calibration-verify-commit-transition.test.mjs:85`. (i) **Under-tested:** controlled method, exercise and
verification have no direct suite; pin cases are added to registered suites before S10.

**Slices.** S0 kernel list, threat-model case, pin helpers; S1 drift/classify/repair and shared helpers (1,500); S2 handover and kickoff plan
(1,020); S3 promotion plan and build (900); S4 intake checkpoint and retirement (710); S5 intake generate (710); S6 bootstrap (820); S7 kickoff
and promotion apply (800); S8 authority core, port, shared state with all maps, registry source list, identity tests (1,100); S9 companion,
afk, afk-exercise (1,300); S10 method-prepare, exercise, verification, re-keyed kernel entry and source lists (1,060). Kernel-listed: each
slice is a protected-route session (T18).

### C.3 `lib/project-onboarding-v3.mjs` (7,336 lines)

**Parts (`project-onboarding-v3-*.mjs`, bottom-up; existing `-core`, `-recovery-core`, `-author-identity` stay below).** L1: `-common` (330),
`-physical` (350), `-render` (260, pure), `-authority-readers` (110), `-runner-permissions` (215), `-lifecycle-result` (270),
`-enrollment-git` (107). L2: `-intake-actions` (430), `-ask-collectors` (650), `-root-classification` (345), `-cleanup-recovery` (360),
`-po-authority` (480), `-repository-capability` (240). L3: `-ready-result` (635, one 619-line function), `-ask-attachers` (240), `-inspect`
(700, incl. the 575-line `v4Inspection`, which needs an internal named export). L4: `-plan-apply-v3` (230), `-adoption-reinstall-remote` (550),
`-manifest-repair` (340), `-lifecycle-driver` (280), `-kickoff` (165). Facade about 120 lines; it keeps
`export { designToImplementationHandoverAction }` and `export { lifecycleResult as buildProjectOnboardingLifecycleResult }`.

**Floor.** Two single functions (`readyLifecycleResult` 3437-4055, `v4Inspection` 4614-5187) cannot be cut by pure moves; their files land at
640 to 700 lines, under the bound. No function-level decomposition is needed.

**Hazards.** (a) No imports from scripts or hooks; the scripts references are runtime path strings via `new URL("../scripts/X", …)`, valid
only while parts sit directly in `lib/`. (b) Module state is two WeakMaps, each inside one group: `AUTHENTICATED` stays in `-plan-apply-v3`,
`ENROLLMENT_GIT_PLANS` in `-enrollment-git`. (c) Import-time evaluation fixes the order authority-readers, runner-permissions,
lifecycle-result: line 3206 calls `lifecycleResult` at load; any cycle there is a TDZ error. (d) Existing cycle:
`runner-profile-migration-v3.mjs` imports `freshCalibrationBytes`/`freshManifestBytes`/`freshSettingsJsonBytes` back from the facade (inside
functions): keep the shape or repoint to `-root-classification`. (e) No part imports the facade. (f) Text pins, all fixed by ONE shared test
helper that reads the facade plus all parts concatenated (inspect before plan), landed in S0: `onboarding-init.test.mjs:2636`,
`project-onboarding-ready-gate.test.mjs:593/693/1219`, `project-onboarding-v3.test.mjs:3547`,
`pins/reconnect-sandbox-empty-child-output-breaks-bootstrap.test.mjs:87`, `pins/retirement-reader-masks-typed-unsafe-layout-inspection.test.mjs:84`,
`pins/approved-lifecycle-state-refuses-its-own-recovery-and-backlog-writes.test.mjs:47`. (g) Registration: `harness/scripts/self-verify-selection.mjs:110`
lists the file by path (add the parts); the boundary-policy exception (7807) is lowered per slice and deleted at the end. Kernel and protected
status: not found by the scout; confirmed by the S0 precondition (`repair-map.mjs`, kernel-closure suite).

**Slices.** S0 concatenated-source helper and repointed pins (no code moves); S1 common, render, physical, enrollment-git (1,050); S2
authority-readers, runner-permissions, lifecycle-result, root-classification, cleanup-recovery (1,300); S3 repository-capability,
intake-actions, ask-collectors (1,320); S4 po-authority, ready-result, ask-attachers (1,355); S5 inspect, plan-apply-v3 (930); S6
manifest-repair, adoption-reinstall-remote, lifecycle-driver, kickoff (1,330). Optional after S1: repoint `copy-safe-command.mjs` and
`human-terminal-action-instance.mjs` to `-render` (they load 7k lines for two helpers).

### C.4 `lib/human-guard-override.mjs` (7,057 lines)

**Parts (names MUST match `/^human-guard-override-[a-z0-9-]+-core\.mjs$/`).** The plugin identity (`policySha256`) digests the facade plus
every `human-guard-override-*-core.mjs`; a part named otherwise silently drops out of the identity (`-patch-core` is the precedent).
`-base-core` (410), `-observation-core` (575), `-eligibility-core` (710), `-denial-core` (755), `-audit-core` (840), `-store-core` (430),
`-authority-state-core` (490), `-authority-port-core` (540), `-intake-plan-core` (680), `-authorize-core` (745), `-consume-core` (340),
`-reconcile-core` (110), `-briefed-core` (270). Facade 150 to 250 lines.

**Hazards.** (a) Module state lives in ONE part (`-authority-state-core`): the WeakMaps and the Map at 5909-5952, the two AsyncLocalStorage
instances (5915, 5918), and `let hgoSweepBoundsLifted` (6148), which becomes an accessor (e.g. `runWithSweepBoundsLifted`). (b) A new
function-body cycle (port calls authorize/briefed/consume, those call the publication functions): safe only with no top-level use of a
peer, which the slice proves. (c) **Plugin identity drift:** the first slice changes `policySha256`, which voids every in-flight request,
plan, capability and PO signing command (HGO-PLUGIN-DRIFT): run it with no override pending. (d) Registry participant source path
(`session-authority-registry.mjs:35`) lists only the facade: add every part (one-time PF-52 migration). (e) Kernel list
(`guard-maintenance-window.mjs:206`, precedent at :1044) and GMWKC03 (`docs/guard-maintenance-window-threat-model.md:164`).
(f) `guard-maintenance-window.mjs` is itself past its cap (2,350 over 2,087): it is split in the same series (target list row 10), never
bumped. (g) Source readers: `scripts/repair-map.mjs:70-78` searches `function eligibility(` in the facade (production code: repoint to
`-eligibility-core`); protected pins `pins/signed-descriptor-custody-handles-an-unborn-repository.test.mjs:51-53` and
`pins/signature-ceremony-requires-operator-work-and-breaks.test.mjs:380`; `human-guard-override.test.mjs:3548-3572` copies a facade-only list
for the drift test (add a case for drift in a part). (h) `harness/scripts/check-consumer-safe-paths.mjs:353` per-file allowlist: an entry for
`-observation-core`. (i) The boundary-policy entry (maxLines 6840, expiry 2026-11-30) is lowered per slice.

**Slices.** S1 base + observation with every one-time edit (registry, kernel, doc, policy, consumer-safe paths, pins) (1,050); S2
eligibility + denial, repoint `repair-map.mjs` (1,350); S3 audit + store (1,150); S4 authority-state + authority-port (1,040); S5 intake-plan +
authorize (1,430); S6 consume + reconcile + briefed, facade about 200 lines (830). Guard-adjacent: protected-route, deep tier, scheduled last
of wave 1 (remediation plan D.4 row 5). The Critic path T1 named there is suspended by the PO for now; the slice records that it ran without it.

## D. Waves and parallelism

| Wave | Content | Parallel |
|---|---|---|
| 0 | trim `guard-split-map.mjs` (1,005 to under 1,000, it is the extractor); S0 slices of C.2 and C.3 (pin helpers, kernel-list scaffolding) | the two S0 in parallel (disjoint test files) |
| 1 | C.3 S1-S6 (unprotected) ‖ C.2 S1-S10 (kernel, protected-route) ‖ C.1 S1-S9 (protected-route) ; then C.4 S1-S6 with row 10 | one series per file is serial; C.3 runs beside one protected-route series; the PO runs at most one protected-route session at a time (D-8) |
| 2 | target rows 5, 8, 9, 11, 12, 15, 17-19, 21-24 (unprotected, 1,400 to 3,200 lines) | mutually parallel where write scopes are disjoint; contracts (9, 18) need the wave-end map commit |
| 3 | protected and guard files: rows 6, 7, 14, 16, 20, 25, 26, 30, 33, 36, 39, 41, 42 | serial protected-route sessions |
| 4 | rows 13, 27-29, 31, 32, 34, 35, 37, 38, 40, 43-55 (one extraction each) | broadly parallel, batched three to five per Goldfish |
| E | exception batches after each wave: lower every touched `maxLines` to the new size, delete entries of files now under the bound | one GS-16 commit per wave (signature or acknowledgement) |

Wave 1 order follows the PO request: the four large files first. C.3 starts the run because it is unprotected and proves the pin-helper
pattern; C.1 follows as the first protected series; C.4 runs last (guard-adjacent, identity drift).

## E. Slice rules added to remediation plan D.2

1. **Exceptions follow every cut.** Each slice's DoD lowers its file's `maxLines` to the new line count in the same chain (one GS-16 batch per
   wave, section D row E), and deletes the entry when the file is at or under 1,000. A new part never receives an exception.
2. **One state owner.** Every WeakMap, WeakSet, Map registry, AsyncLocalStorage and module-level `let` is moved into exactly one part and
   exported through an accessor; a slice that would duplicate one stops.
3. **Text pins first.** A slice that moves text read by a source-text test repoints that test (or adds the concatenated-source helper) in the
   same chain, before the move; a protected test path (TP list) needs the protected-test route.
4. **Kernel bookkeeping.** For a kernel-listed facade, every new part is added to `NEVER_LIFTABLE_KERNEL_PATHS` and to the GMWKC03 text, and
   the four hand-kept fixture lists of T19 are extended, in the same chain.
5. **Registry source paths.** Moving code that a session-authority-registry participant digests (`sourceSha256` path lists) adds the part to
   that list; the PF-52 catalogue migration runs once per series, in its first slice.
6. **Naming.** Parts carry the facade's stem; HGO parts end in `-core.mjs`; pipeline-state parts avoid the `pipeline-state-authority-` prefix.
7. **Pure moves only**, byte-identical by `guard-split-map.mjs extract/check`; a function that is too large (C.1 runStateSource, C.3's two
   floors) is handled by wrapping, never by rewriting its body in the same slice.
8. **Route.** Unprotected slices: clone-slice route, Goldfish (implement tier; deep tier for the HGO and guard files), held chain, the PO
   applies. Protected and kernel slices: protected-route PO session per remediation plan D.8. Critics stay suspended until the PO lifts that
   (2026-11-21); the slice report names the review as pending.

## F. Decisions for the PO (decided 2026-11-21)

| Id | Decision | Recommendation / PO Resolution (2026-11-21) |
|---|---|---|
| D34-1 | Order of wave 1: C.3 first (unprotected), then C.1, C.2, C.4 | **Approved (Option A):** C.3 proves the pin helper without a PO session, followed by C.1, C.2 and C.4 |
| D34-2 | The pipeline-state facade floor (about 1,700 to 2,100 lines) is held by pins in `architecture-boundary-check.test.mjs` (owner claim, port call counts). Re-cut those pins so the owner claim and port calls can live in one `-owner` part (facade under 1,000), or accept one excepted facade | **Approved (Option A):** re-cut in a final slice S10 onto one dedicated `-owner` part so `scripts/pipeline-state.mjs` also finishes under 1,000 lines with 0 remaining exceptions |
| D34-3 | Protected-route sessions: one per series, about 9 (C.1) + 10 (C.2) + 6 (C.4) + wave 3 | **Approved (Option A):** batch two pure-move slices of the same file per protected-route PO session |
| D34-4 | Exception batches: one GS-16 commit per wave | **Approved (Option A):** one GS-16 commit per wave lowering or deleting touched `maxLines` entries |
| D34-6 | Critic model and effort tiered by path class (product code with access, login, media or database on the design tier; pure tests and scaffolds lighter), peer finding PR-6 | **Approved (Option A, deferred):** keep uniform Critic assurance until PR-2 and PR-3 cost effects are measured; any tiering requires a dedicated ADR |
| D34-5 | The HGO policy entry and `architecture/adoption-state.json` both carry 2026-11-30 review/expiry dates (remediation plan D-6) | **Approved (Option A):** renew `adoption-state.json` review date via `architecture-adoption.mjs` before 2026-11-30 independent of the splits, until C.4 deletes the HGO exception |

## G. Greenfield findings (PO tests in parallel, 2026-11-21)

- **Antigravity greenfield run (`backlog/items/2026-11-21-antigravity-greenfield-findings-for-candidate-34.md`):**
  - Shipped in interim **candidate 33b** (`71b00e842`): `F1`/`F1b` (copy-safe acceptance, SBOM and PO-exception signing blocks), `F3` (line bounds in Goldfish DoD checks), `F4b` (worktree-root absolute path rule in Antigravity Goldfish briefings), `F6` (`push-init` remote v1 security scan check and `existsSync` SSH key check), and `S1`–`S10`.
  - Scheduled in **candidate 34** before wave 1: `F2` (closed-feature artefacts permanently write-protected; product-code edits with no active feature admitted with a warning), `F4a` (Gemini 4 routing + `tierOf` + registry-pin migration), `F5b` (parallel Correction Goldfish along disjoint modules), raw dispatch evidence in local audit bundles + parallel worktree authorship in `agy-native-integrate.mjs`, signature purpose disclosures across all signing emitters, and sanctioned mid-flight runner handover.
- **Codex greenfield run & Antigravity bootstrap (`backlog/items/2026-11-21-codex-greenfield-close-blockers-and-antigravity-preflight-plugin-root.md`):**
  - Shipped in interim **candidate 33b**: `G1` (verified private residual-acceptance reader in `finish-feature.mjs`), `G2` / `ADR-0112` (post-review administration/documentation dispatches covered by Critic carry-forward), `G3` / `ADR-0111` (carried earlier findings resolved under PO-accepted terminal round after reviewed product correction).
  - Scheduled in **candidate 34** before wave 1: `G4` (explicit Codex Critic launch guidance and `codexCriticLaunch` metadata in `prepare-dispatch.mjs critic`), `A1` (checkout-invoked `pipeline-start-preflight.mjs` on Antigravity never emits a gitless runner-view `install-agy.mjs` repair), `C34-RES` (post-close `RESIDUAL-PROOF-STATE-AUTHORITY` resolved via `closedFeatures` ancestor authority + exact cause code surfaced in `CVL-CRITIC-FAILED`), `C34-DELTA` / `ADR-0116` (Re-Critic delta boundary below copy marker, delta-scoped `AC_IDS`, and auto-stripped dispatch records in `prepare-dispatch.mjs critic`), and `C34-EL01` (deterministic PreToolUse `ADR-0101` Stage-0 <=3 files / <=60 lines enforcement across Claude, Codex and Antigravity + `guard-dispatch` branch isolation & liveness O(1) queue cache).

**Peer-project Critic round report (2026-11-21, round 2b: 32 entries, build 700f405, six fresh re-runs and seven grants or repairs).**
PO demand: exactly one full Critic round per candidate, then diff checks only.

| Id | Finding | Disposition |
|---|---|---|
| PR-1 | Briefing contradicts itself: the Rationale (MP-07) line names the registered route effort (max), the EFFORT slot was filled with high; every Critic reports a briefing violation and the merge refuses its pass (CSM-CHILD-MISSING), so a re-run with the same briefing loops | **fixed** `8ce9129ae`: the fill step refuses a mismatching EFFORT (CBB-FILL-EFFORT-MISMATCH) and names the effort to pass or the route to change |
| PR-2 | A second full round over the same range is possible (four full runs over one range); prepare-dispatch and the preflight each open a new packet | **fixed** `1ea5ee542` (33a): admit refuses a second packet over a range an open or released round of the same course holds |
| PR-3 | The base tool budget per entry (59 to 84) is not sized by the entry's files and lines; entries ended without a verdict at NO-GRANT-HEADROOM, and a repair grant failed at headroom 0 | **fixed** `a7359e4d3`, `26e41fa43`, `7ad12eb2a` (33a): split sizes each part at 3 reads per file, accepts unfenced Verdict JSON headings, and reserves one repair resume above the grant ceiling |
| PR-4 | No command re-prints the promptPointer of an already filled briefing; the peer rebuilt it from the file | **fixed** `d56569da1` (33a): `prepare-dispatch.mjs critic-pointer --briefing <final>` verifies the marker and re-prints the pointer |
| PR-5 | A metadata-only effort remark in `briefing_violations` voids `pass: true` | open after PR-1: with the contradiction refused at fill, decide whether a separate verdict field is still needed (no schema change without that evidence) |
| PR-6 | One model and effort for every entry, including pure test and scaffold parts | PO decision (D34-6): tier by path class only if the route admits it |

**Full Verify of candidate 33 (c33r, 2026-11-21), carried into 34:** `native-goldfish-host-stop-pair-tests` case NGSP9D (simultaneous stop
pair, second stop ends `recovery-required` with `SDC-AUTHORITY-CAS reference-preimage-changed` at `authority-terminal-release`) failed in the
run and once alone on the real checkout (97 s), then passed alone (8.7 s). It is the known livelock item NGSP7/NGSP9D (backlog, commit
`d07c3cc33`, candidate 29d), now also seen without load: fix the livelock in 34 before the native-goldfish-host-state split (target row 9).

## H. Not checked

- Whether `harness/scripts/project-onboarding-v3.mjs` and `lib/project-onboarding-v3.mjs` are kernel-listed or guard-owned (C.3 S0 precondition).
- The full set of text-reading tests for C.1 (the search found same-line reads only).
- Symbol-level call graphs of the interiors of all four files (sampled by name, not machine-checked).
- The protected status of rows marked (?) in section B.
- How the boundary check's `staleExceptions` output treats an exception whose file is now under the bound (the reason rule E.1 deletes it in
  the same wave rather than leaving it).
