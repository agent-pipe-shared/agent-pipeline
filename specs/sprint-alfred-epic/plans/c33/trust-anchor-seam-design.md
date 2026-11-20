# Trust-anchor seam design (final): the state-authority write and push-challenge block of `scripts/pipeline-state.mjs`

Candidate 33, dispatch C33-TA-DESIGN2. Design and independent control only: no code, test, map, gate, guard or policy is changed by this document. Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

Basis: the applied chain of candidate 33 at `3341f829c`, where the facade `plugins/pipeline-core/scripts/pipeline-state.mjs` has 15,346 lines. Paths without a top folder are relative to `plugins/pipeline-core/`. A bare line number is a line of the facade; every other line number names its file.

How it was derived: by reading the facade block, the five importing `lib/` files, the registry, the precedent seam and ADR-0107, and by `rg` for every name. A first draft by another model (dispatch C33-TA-DESIGN) was read as input only; Appendix A records what was found wrong in it. Two runtime facts were measured with a throwaway probe on Node v24.15.0 on Linux (section 3.8). Nothing else was executed: every other statement about behaviour is a reading of the source.

Reading order for a reviewer: 3.2 (the answer to the central question), 3.4 (the chosen seam), 4 (what changes), 5 (the work), 7 (what nothing here proves).

## 1. Inventory

### 1.1 The importers and the members they take

`LIB_INVERSION_OFFENDERS` (`scripts/architecture-boundary-check.test.mjs` 58-62) lists five files. What each takes from the facade, with the use sites in the importing file:

| Importer in `lib/` | Import | Members and use sites | Where the member lives today |
|---|---|---|---|
| `native-goldfish-host-state.mjs` | line 25, named | `observeCurrentPlanApprovalForCalibration` (745, 1558, 1648, 1994, 2025, 2065) | `lib/pipeline-state-plan-approval-core.mjs` 279; the facade only re-exports it (631). Line 1716 builds the facade's file path for a child process: a string, not an import |
| `calibration-verify-commit-transition.mjs` | line 14, named | `inspectValidatedCalibrationSourceWitness` (332); `retireDeadCalibrationContinuityLock` (imported, used nowhere in the file) | facade 14181; facade 1548. Lines 13 and 15 already import `observeCurrentPlanApprovalForCalibration` and `classifyVerifyCommand` from the existing cores |
| `session-authority-observers.mjs` | line 7, namespace | by computed name (50-51): `createStatePushChallengeAuthorityProducerPort`, `isOwnedStatePushChallengeAuthorityProducerPort` | facade 14672, 14793 |
| `session-authority-registry.mjs` | line 18, namespace | the port pair by computed name through `definitions` row 37 (468, 481, 514, 555, 647, 655, 765); `isOwnedStateAuthorityWriteHandle` 1033; `observeStateAuthorityWrite` 1034; `executeStateAuthorityWrite` 1042, 1077; `inspectOwnedStatePushWrite` 1045-1046; `inspectOwnedStatePushTerminal` 1045, 1122-1123; `observeStateAuthorityWriteTerminal` 1079; `isOwnedStateAuthorityCompanionWriteHandle` 1400, 1709; `observeStateAuthorityCompanionWrite` 1401, 1710; `executeStateAuthorityCompanionWrite` 1405, 1417; `observeStateAuthorityCompanionWriteTerminal` 1431 | facade (section 1.3). Row 37 also names the FILE `scripts/pipeline-state.mjs` as the producer's source, hashed by `participant()` 467 |
| `onboarding-continuity.mjs` | lines 128-134, named | `isOwnedStateAuthorityWriteHandle` (7508, 7572); `observeStateAuthorityWrite` (7511); `observeStateAuthorityWriteTerminal` (7575); `isOwnedStateAuthorityCompanionWriteHandle` (8250, 8284); `observeStateAuthorityCompanionWrite` (8286); `observeStateAuthorityCompanionWriteTerminal` (8256, 8342); `getOwnedStateAuthorityCompanionContextHandle` (8251, 8287, 8339); `inspectOwnedContinuityStateWriterLock` (7770, 7800, 9413, 9581); `run` under the name `runSanctionedCompanionState` (8169, 8546, 9390); `readState` (8538); `readAcceptedDeliveryContract` (8795, 8872, 9939); `statePath` (7857 and nine further sites) | `readState`, `statePath`: `lib/pipeline-state-core.mjs` (facade re-export 627); `readAcceptedDeliveryContract`: `lib/pipeline-state-accepted-contract-core.mjs` (re-export 629); every other member: facade. Two hand-kept source lists (8963-8964, 9490-9491) name `../scripts/pipeline-state.mjs` as a string |

Three facts about this table that the goal text did not state:

- `run` is among the members. `onboarding-continuity.mjs` starts the facade's whole command dispatcher from `lib/` (`runOwnedContinuityCompanionState` 8156-8173, `continuityMethodInvoke` 8542-8548, the controlled exercise 9390). This is a source run that begins in `lib/` with no facade code on the stack.
- For `calibration-verify-commit-transition.mjs` the repoint to cores that already exist is already present at this basis (lines 13, 15). What is left on line 14 is one member of the block and one unused name.
- A sixth `lib/` file reaches the facade and is not on the list: `lib/pre-commit-hook-install-core.mjs` 914 imports it dynamically through a computed path, for `isLateVerifyRecoveryLifecycle`, which lives in `lib/pipeline-state-plan-approval-core.mjs`. The R1 case reads static specifiers, so it cannot see this edge.

The opposite direction exists today as well: the facade imports the registry (553, twelve names), `onboarding-continuity.mjs` (478, 479, 548 and a multi-line import ending at 617), `session-requester-bridge.mjs` (554), `worktree-lifecycle.mjs` (552), `chat-gate-ceremony.mjs` (586) and `calibration-verify-commit-transition.mjs` (624). Facade and registry, and facade and `onboarding-continuity.mjs`, are import cycles today.

### 1.2 Owner state: every module-level cell

"Writers" assign or mutate the cell, "readers" only read it. All sites are in the facade.

| Cell | Line | Kind | Writers | Readers |
|---|---|---|---|---|
| `stateAuthorityInvocation` | 14180 | `let`, the current frame or `null` | `runPipelineState` 14466, 14473, 14522 (assign), 14535 (restore); `statePushRun` 14813 (assign), 14816 (restore) | `writeState` 983, 1078, 1101, 1104-1105; `syncNextActionDocs` 1296; `atomicWriteContinuityState` 1599; verb `afk-project` 11250; verb `set-phase` 11433; 14183, 14264, 14285, 14292, 14429 (saved as `previous`), 14527, 14799 (saved as `previous`), 15010, 15017, 15130, 15146, 15153, 15164, 15194, 15251, 15259, 15306, 15315 |
| `stateAuthorityWriteBrands` | 14178 | `WeakMap`, handle to write record | 14276 (only `set`) | 14284, 14291, 14885 |
| `validatedCalibrationSourceWitnesses` | 14179 | `WeakMap`, witness to fact | `writeState` 1081 (`set`), 1091 (`delete`) | 14182 |
| `stateOwnedCompanionFailureFrames` | 14189 | `WeakSet` of frames | 14467, 14479 (`add`), 14534 (`delete`) | 14528; all four sites are in `runPipelineState` |
| `statePushPorts` | 14573 | `Map` (strong), repository digest to port | 14791 | 14676 |
| `statePushPortBrands` | 14574 | `WeakMap`, port to owner record | 14791 | 14583, 14794, 14839, 14844, 14904, 14922 |
| `statePushOperations` | 14575 | `WeakMap`, handle to operation | `statePushOpaque` 14581, called at 14647, 14731, 14763 | 14619, 14641, 14649, 14700, 14760, 14775, 14786 |
| `statePushExecutions` | 14576 | `WeakMap` | 14819 | 14740 |
| `statePushTerminals` | 14577 | `WeakMap` | 14918 | 14682 |
| `statePushWitnesses` | 14578 | `WeakMap` | 14873 | 14771, 14782, 14877 |
| `stateCompanionBrands` | 14949 | `WeakMap`, handle to companion record | 15124, 15296 | 15009, 15129 |
| `acquiredContinuityLockObjects` | 1422 | `WeakSet` of lock objects | `rememberAcquiredContinuityLock` 1429 | `inspectOwnedContinuityStateWriterLock` 1502 |
| `stateBoundContinuityReleaseWitnesses` | 1423 | `WeakMap`, lock to release witness | `writeState` 1025 (`set`), 1158 (`delete`) | `releaseContinuityLock` 1524 |

The frame is a plain mutable object, not a cell of its own, and it is the second half of the owner state:

- It is created in four places: 14462 (deferred `approve-plan`: `repository`, `boundary: null`, `cataloguePresent`, `sub`, `deps`, `sourceDefaults`, `deferredCompanion`, `validatingCompanion`, `executingWrite`, `executingCompanion`, and `approvalContextHandle` at 14466), 14472 (companion), 14518-14521 (write, with `entry`), 14811-14812 (push, with `push: {producerPort, operationHandle, memberHandle, expectedMemberRef, effect}`).
- Fields written later: `boundary` (988, 990, 1001, 1005), `validatingCompanion` (988, 990), `executingWrite` (14312, 14315), `executingCompanion` (15213, 15222), `companion` (15125, 15296), `completedCompanionProjection` (15219).
- The brand records hang on the frame: `frame.executingWrite` is the write record, and facade code outside the block writes its `sealedBytes` (1101, 1107); `frame.executingCompanion` is the companion record, and facade code writes its `seals` (through `sealStateCompanion`), `bootstrapJournalRetired` (15191) and `bootstrapRepairJournalRetired` (15206).

So the block is not only called by the facade: facade code outside the block mutates the block's records through the frame.

### 1.3 Functions and constants

Regions: W (state-authority write) 14168-14337; R (the dispatcher) 14395-14538; P (push challenge) 14573-14945; C (companion write) 14949-15323; L (writer lock) 1422-1571.

| Symbol | Line | Exported | Callers (facade unless a file is named) |
|---|---|---|---|
| `STATE_AUTHORITY_ENTRIES` | 14168 | no | 14268, 14504, 14515, 14520 |
| `inspectValidatedCalibrationSourceWitness` | 14181 | yes | `lib/calibration-verify-commit-transition.mjs` 332 |
| `stateAuthorityFailure` | 14190 | no | W, P, C; facade body 987, 11254, 11257 and further sites |
| `stateRepositoryDigest` | 14197 | no | 14303, 14615, 15141 |
| `refuseWhileStateOperationInFlight` | 14200 | no | 14452, 14458, 14510 |
| `stateCataloguePresent` | 14218 | no | 987, 14202, 14436, 14445, 14471, 14514, 14808 |
| `stateAuthorityImage` | 14238 | no | 14271, 14298, 14320, 14332, 14590, 14600, 14630, 14905 |
| `prepareStateAuthorityWrite` | 14263 | no | `writeState` 1003 only: the write mint |
| `ownedStateAuthorityWrite` | 14283 | no | 14297, 14308, 14330, 14837 |
| `isOwnedStateAuthorityWriteHandle` | 14290 | yes | registry 1033; continuity 7508, 7572; 14850 |
| `observeStateAuthorityWrite` | 14296 | yes | registry 1034; continuity 7511; 14310, 14854 |
| `executeStateAuthorityWrite` | 14307 | yes | registry 1042, 1077; calls `writeState` 14314 and `statePushAfterWrite` 14324 |
| `observeStateAuthorityWriteTerminal` | 14329 | yes | registry 1079; continuity 7575; 14882 |
| `describeStateAuthorityRefusal`, `authorityRefusalFrames` | 14353, 14341 | yes, no | 14531; diagnostics only, they stay in the facade |
| `run`, `runPipelineState` | 14395, 14403 | yes, no | the dispatcher; besides `statePushRun` the only code that assigns the cell |
| `STATE_PUSH_NAMESPACE`, `statePushEqual`, `statePushOpaque` | 14579, 14580, 14581 | no | P; `statePushEqual` also C (14495, 15131, 15132, 15138, 15188, 15224, 15234, 15245) |
| `statePushOwnedPort`, `statePushFact`, `statePushMembership`, `statePushPending`, `statePushBinding`, `statePushOperation`, `statePushObservation`, `statePushLegacy` | 14582-14650 | no | P |
| `statePushValidateInput` | 14651 | no | 14721, 14932; uses `parseExactFlags` (3561), `isBlank` (3662), `criticalProofWaiverFor`, and at 14665 the name `gitCandidate`, which has no binding in module scope (section 7, item 4) |
| `createStatePushChallengeAuthorityProducerPort` | 14672 | yes | registry and observers by computed name; 14922. The port has fifteen methods (14679-14789): `readBaseline`, `observeOperation`, `observeTerminal`, `reconcile`, `readAssurance`, `prepareOperation`, `executeOperation`, `finishOperation`, `recoverOperation`, `observeCompanionStateWrite`, `verifyCompanionStateWrite`, `refreshCompanionStateMemberRefs`, `observeSharedStateWrite`, `verifySharedStateWrite`, `refreshSharedStateMemberRefs` |
| `isOwnedStatePushChallengeAuthorityProducerPort` | 14793 | yes | registry `portsFor` 468, `selectPort` 765; observers 51 |
| `statePushRun` | 14798 | no | 14737, 14743, 14944; assigns the cell; calls `runStateSource` 14815 |
| `inspectOwnedStatePushWrite`, `inspectOwnedStatePushTerminal` | 14836, 14842 | yes | registry 1045-1046, 1122-1123 |
| `statePushPrepareWitness`, `statePushVerifyWitness` | 14848, 14876 | no | port methods 14768-14780 |
| `statePushAfterWrite` | 14901 | no | 14324: W calls into P |
| `runStatePushSource` | 14921 | no | 14439 |
| `STATE_DIRECT_WITHOUT_OWNING_CONTEXT`, `STATE_COMPANION_ENTRIES`, `STATE_COMPANION_RESULT_SELECTED_ONLY`, `STATE_COMPANION_SUPPORTED` | 14956-14971 | no | 14457; 14379, 14444; 15061; 15037 |
| `stateCompanionImage` | 14972 | no | 14494, 15120, 15138, 15172, 15223, 15245, 15292 |
| `ownedStateCompanion` | 15008 | no | 14488, 15135, 15137, 15209, 15243 |
| `retainOwnedLiveDiscardBinding` | 15016 | no | verb `discard-feature` 13725 |
| `prepareStateCompanion` | 15036 | no | 14474: the companion mint; plans its effects with about fifteen facade helpers |
| `isOwnedStateAuthorityCompanionWriteHandle` | 15128 | yes | registry 1400, 1709; continuity 8250, 8284; 14476, 14850 |
| `getOwnedStateAuthorityCompanionContextHandle` | 15135 | yes | continuity 8251, 8287, 8339; 14477 |
| `observeStateAuthorityCompanionWrite` | 15136 | yes | registry 1401, 1710; continuity 8286; 14852, 15211 |
| `sealStateCompanion` | 15145 | no | 1587, 6206, 6230, 10633, 10718, 12616, 15161, 15310, 15320 |
| `sealSourceBootstrapPrivatePublication`, `sealSourceBootstrapJournalRetirement`, `sealSourceBootstrapRepairJournalRetirement` | 15152, 15163, 15193 | no | 6533, 6590, 6617 |
| `executeStateAuthorityCompanionWrite` | 15208 | yes | registry 1405, 1417; runs `data.publishValidated()` or `runStateSource` 15216, then `syncNextActionDocs` 15218 |
| `observeStateAuthorityCompanionWriteTerminal` | 15242 | yes | registry 1431; continuity 8256, 8342; 14487, 14880 |
| `confirmStateCompanionApproval` | 15250 | no | verb `approve-plan` 12489 |
| `executeValidatedStateCompanion` | 15258 | no | `writeState` 1150: the second companion mint |
| `materializeArchitectureDesign`, `publishRuntimeNextAction` (wrappers) | 15299, 15314 | no | 11387; 1299 |
| `rememberAcquiredContinuityLock`, `acquireContinuityLock` | 1428, 1433 | no, yes | `writeState` 1015 and other facade writers: an exported minter of lock objects |
| `inspectOwnedContinuityStateWriterLock` | 1500 | yes | continuity 7770, 7800, 9413, 9581; 1425 |
| `continuityLockReleaseWitnessMatches`, `releaseContinuityLock` | 1424, 1522 | no, yes | 1525, 1537; `writeState` 1154 |
| `retireDeadCalibrationContinuityLock` | 1548 | yes | no caller in the five `lib/` files (only the unused import); other callers were not searched |
| `atomicWriteContinuityState` | 1579 | yes | `writeState` 1109; seals at 1587, reads the cell at 1599 |

### 1.4 What the block calls in the rest of the facade

| Needed by | Facade symbol | Line | Power |
|---|---|---|---|
| `executeStateAuthorityWrite` 14314 | `writeState` (not exported) | 982 | the State writer |
| `statePushRun` 14815; `executeStateAuthorityCompanionWrite` 15216 | `runStateSource` (not exported) | 11153 | the whole command dispatcher, about 3,000 lines |
| `executeStateAuthorityCompanionWrite` 15218 | `syncNextActionDocs` | 1295 | advisory projection |
| `onboarding-continuity.mjs` 8169, 8546, 9390 | `run` (exported) | 14395 | the public command entry |
| `statePushValidateInput`; 14897 | `parseExactFlags`, `isBlank`, `canonicalJson` | 3561, 3662, 1844 | pure |
| `prepareStateCompanion`, the three `sealSourceBootstrap*` functions, `executeValidatedStateCompanion` | `readStateRaw` (5022), `parseAllowedOptionalFlags` (3576), and helpers whose lines were not resolved here: `parseResultRetireApply`, `parseResultBootstrapApply`, `resultBootstrapPrivatePaths`, `resultBootstrapPath`, `loadBootstrapJournal`, `loadLegacyResultRepairJournal`, `readPrivateBootstrap`, `inspectArchitectureMaterializationTargets`, `canonicalDesignApproval` | | planners and verifiers of the companion effects |

`sha256CanonicalJson`, `criticalProofWaiverFor`, `clearGateEstimateForMutation` and `validateContinuityState` are not function declarations of the facade (scan of top-level `function` lines): they are imports or constants and were not traced further.

### 1.5 Lists, bindings and pins that name the facade

| Surface | Where | Verified content |
|---|---|---|
| Registry participant row | `lib/session-authority-registry.mjs` 37: `['state-push-challenge',state,'StatePushChallenge',['ceremony'],['selected-state-push-challenge'],['scripts/pipeline-state.mjs']]`; `participant()` 467 hashes each listed file | the row lists the facade only. The three cores cut earlier in candidate 33 (`lib/pipeline-state-core.mjs`, `lib/pipeline-state-accepted-contract-core.mjs`, `lib/pipeline-state-plan-approval-core.mjs`) are not in it, although `stateAuthorityImage` runs `statePath` (14239) and `calibrationApprovalFile` (14242) from them |
| Catalogue migration after a source change | registry 484-493, 533-536, 659-670 | a catalogue whose participants differ from the installed ones is moved aside and REBOUND when producer ids, `kinds` and `namespaceIds` are equal (535-536); a longer source list is therefore a rebind, members and releases are republished byte for byte; any fault during the rebind leaves a fresh registry |
| The precedent's row | registry 36: `['lib/chat-gate-ceremony.mjs','scripts/po-human-approval.mjs']` | `lib/po-human-approval-ceremony-core.mjs`, which received the ceremony's operation map, is NOT in the row: the precedent cut took owner code out of the source binding |
| Kernel list | `NEVER_LIFTABLE_KERNEL_PATHS`, `lib/guard-maintenance-window.mjs`: facade 339; earlier cores 1037, 1044, 1045, 1047; `onboarding-continuity.mjs` 210; `calibration-verify-commit-transition.mjs` 913; observers 990; registry 994 | every earlier core got an entry with a "Candidate 33" comment |
| Threat model | `docs/guard-maintenance-window-threat-model.md` 165, 167, 170 (one clause per earlier core), 174 (the facade) | the human-readable twin of the kernel list |
| Closure suite | `lib/guard-maintenance-window-kernel-closure.test.mjs` 309: a `DYNAMIC_IMPORT_EDGES` entry names `../scripts/pipeline-state.mjs` | consistent with the dynamic import at `lib/pre-commit-hook-install-core.mjs` 914; the key that owns the entry was not read |
| Controlled-exercise source lists | `lib/onboarding-continuity.mjs` 8963-8964 and 9490-9491 | hand-kept file lists that are hashed into an exercise's source context; both name the facade |
| Review admission | `lib/review-admission-read.mjs` 1057, `sourceComposition` | read in full: it names `../scripts/po-human-approval.mjs` and `./po-human-approval-ceremony-core.mjs` and does NOT name the facade. No edit for this block |
| R1 interim list | `scripts/architecture-boundary-check.test.mjs` 58-75 | self-pruning: a listed file that stops importing `scripts/` or `hooks/` must leave the list in the same change |
| Protected baseline | `protected-baseline.json` 42-43: `PB-SANCTIONED-WRITER`, pattern `plugins/pipeline-core/scripts/pipeline-state\.mjs$` | the facade only. Other `lib/` patterns in the file: `lib/protected-baseline.mjs` (19) and `lib/guard/[^/]+\.mjs` (25). No earlier core is covered |
| Override identity | `lib/human-guard-override.mjs` `pluginIdentity` 856-872 | binds the two manifests, `hooks/codex-pretool-guard.mjs`, `hooks/guard-command-grammar.mjs`, `lib/guard-command-grammar-core.mjs`, `lib/human-guard-override.mjs` and every `lib/human-guard-override-*-core.mjs`. It does not bind the facade (line 1994 of that file only prints a recovery command) |
| Text pins | `rg` over `lib/`, `hooks/`, `harness/` and the top-level `scripts/` for eight private identifiers of the block | no hit outside the facade. No file imports the facade under a query spelling. Whether other pins hard-code facade text was not measured |

## 2. Trust properties of today's code

Stated as enforced today, no stronger. The means are three: module privacy (a binding that is not exported cannot be named by another module), brand identity (an empty frozen object whose meaning is a record in a private `WeakMap`), and checks against the invocation cell. None of it defends against code in the same process that edits source files or writes the State file directly; the design does not claim more.

| Id | Invariant | Enforcing lines |
|---|---|---|
| T1 | A write handle is minted only by the facade's own writer, for the current invocation, for one fixed entry, from the current State preimage. | mint not exported 14263; only caller 1003; guards 14264-14270 (frame is the cell, boundary held, catalogue present or the calibration entry, `sourceDefaults`, `dir` is the primary root, entry from the fixed table 14168-14177 or the push entry of the frame); preimage comparison 14271-14274 |
| T2 | A handle cannot be forged: only the mint writes its record, and no export returns a frame, a record or a map. | 14275-14280; 15121-15126; 15293-15296; `statePushOpaque` 14581; maps not exported 14178, 14574-14578, 14949 |
| T3 | A handle is honoured only while its own frame is the current invocation and holds a boundary, and only for the repository custody it was minted for. | 14283-14288, 14290-14294; 15008-15014, 15128-15133 |
| T4 | The current invocation is assigned only by the dispatcher and the push run, and is always restored. | 14429, 14466, 14473, 14522, 14535; 14799, 14813, 14816; `let` not exported 14180 |
| T5 | An injected dependency never obtains a State-write capability: a frame built with a `deps` key other than `dir` and `now` mints nothing. | `sourceDefaults` computed 14462, 14472, 14521; enforced 985, 996, 14266, 14463, 15037, 15260; push 14438 |
| T6 | One write is attempted once; the postimage on disk equals the bytes the writer sealed; a refusal that committed nothing seals the preimage. | 14309-14323; `sealedBytes` written at 1101, 1107 |
| T7 | Plan and terminal are re-proved against the disk at every observation (path, bytes, file identity). | 14296-14305, 14329-14336; `stateAuthorityImage` 14238-14262 |
| T8 | Owner state exists once per process, in the one module that also holds every reader and writer of it. | every site of section 1.2 is in the facade |
| T9 | A calibration witness is valid only inside the validation step of the executing calibration write, with a held boundary. | 1077-1091; 14181-14188 |
| T10 | Push objects are owned: one port per repository custody, and an operation, execution, terminal or witness of another owner is refused. | 14672-14677, 14791; 14582-14588; 14618-14621; 14682-14683; 14740-14742; 14771-14772; 14782-14783; 14877-14878 |
| T11 | A push operation is bound to the requester that prepared it, to the candidate commit and to remote and destination, and each effect runs once. | 14723-14730; 14800-14802; 14736; 14614-14617; candidate comparison 14665-14668 (defective today, section 7, item 4) |
| T12 | After a push write the State must show exactly the expected challenge or approval, and the release must be read back. | 14901-14920; 14817-14831 |
| T13 | A companion write needs an owning lifecycle context that the continuity owner still recognises, at mint and at every use. | 15040-15043; 15010-15011; 15133; 14464-14465; 14476-14478; 15261 |
| T14 | A companion write publishes only its declared effects, each once; its postimage must equal the sealed bytes; a refusal must leave every effect unchanged. | 15119-15120; 15145-15151; 15223-15238; 15242-15248 |
| T15 | No prompt is read while the common registry lock is held. | 15250-15257; 984-992; push frame with `boundary: null` 14811 |
| T16 | A State command outside the adopted routes is refused while a bound member of a State producer is armed or running. | 14200-14217; 14452, 14458, 14510 |
| T17 | The dispatcher rethrows a typed owner error only for a frame it marked itself. | 14189, 14467, 14479, 14527-14529, 14534 |
| T18 | A writer lock is inspected only if this process acquired that lock object and the file still carries its token and nonce; a lock bound to a release witness is released only while the witness matches. | 1422, 1428-1431, 1500-1520; 1423-1427, 1524-1538 |
| T19 | Source binding: the catalogue records of the state-push producer are bound to the digest of its source file, and a difference is rebound under the lock. | registry 37, 467, 484-493, 533-536 |
| T20 | Protection class: the owner code sits in the one file of the sanctioned-writer baseline entry and in the kernel list. | `protected-baseline.json` 42-43; `lib/guard-maintenance-window.mjs` 339 |
| T21 | A source run that starts in `lib/` executes the facade's real `run`, bound by a static import. | `onboarding-continuity.mjs` 133, 8169, 8546, 9390 |
| T22 | Every process that loads the registry, the observers or `onboarding-continuity.mjs` also loads the owner code, so an executing route is available wherever its initiator runs. | static imports: registry 18, observers 7, `onboarding-continuity.mjs` 134 |

What T1 to T4 do not give today: `run` is a public export, so any importer can drive every route with any argv the route accepts; the entry tables decide what such a call may write, not who calls it.

## 3. The seam

### 3.1 What a cut has to carry across the layer boundary

Layer order (ADR-0107, Decision 1): `lib/` is below `lib/guard/`, which is below hooks and scripts. A `lib/` file may not import the facade; the facade stays and re-exports every name of its parts (Decision 2); no file moves (Decision 3).

The four importers need the predicates, observers and executors of section 1.3, so the maps and the cell those functions read must live below the facade. The facade's own code needs three things back: it assigns the cell (the dispatcher), it mints (`writeState` 1003, the dispatcher 14474, `writeState` 1150), and it writes record fields through the frame (1101, 1107, the seal sites). The block needs three facade functions (`writeState`, `runStateSource`, `syncNextActionDocs`), and `lib/onboarding-continuity.mjs` needs `run`.

ES modules have no friend access. Whatever the facade needs from a lower module is an export of that module or a value that module hands out. After a cut, "only the facade can mint" is therefore no longer a property of the language. It becomes a property of who holds a capability, and the whole design question is: who can obtain it.

### 3.2 Does a safe seam exist without redesigning `run` and the frames?

A seam that keeps T1 to T4 by module privacy alone does not exist. Three ways to decide who obtains the capability were found; no fourth is known:

1. Nobody decides: an exported set-once registrar whose first caller wins. This is the precedent (`lib/po-human-approval-ceremony-core.mjs` 54-63). In a process that never loads the facade any importer can be the first caller, so it fails N1.
2. The lower module checks who is calling, by the file of the calling frame.
3. No capability at all: move the callbacks down, so that the core imports `writeState` and `runStateSource` statically. `runStateSource` is the command dispatcher (11153-14155) and reaches almost every function of the facade, and the facade imports five `scripts/` peers (401, 486, 587, 591, 595) that would become new `lib/`-to-`scripts/` edges. This is the end state of the facade split, not a slice of candidate 33.

With way 2 a safe seam exists, and it needs NO redesign of `run` or of the frames: the dispatcher keeps building the same frame objects in the same four places. What changes is where the cell and the maps live, and that facade code reaches them through an owner port instead of a module-level name. Way 2 is weaker than module privacy in one named respect (section 4, T1), and it is the only way to satisfy N1 before the dispatcher itself lives in `lib/`. The smallest redesign that avoids way 2 is way 3, and it is not small.

### 3.3 The alternatives compared

- D-A: set-once registrar, first caller wins. The precedent; the first draft chose it and moved the frame building into the core.
- D-B: a leaf owner slot with a call-site-checked, set-once claim; one owner core that holds all owner state; an owner port opened with the claimed key.
- D-C: the owner state stays in the facade; `lib/` gets a hub that the facade fills with its predicates and that the importers call.
- D-D: no registration: the facade passes a verifier object with every call of the registry.
- D-E: move the callbacks down (way 3 above).
- D-F: D-B without the leaf: one core with an eager, call-site-checked registration.

| | D-A | D-B | D-C | D-D | D-E | D-F |
|---|---|---|---|---|---|---|
| Frees the four R1 entries | yes | yes | yes | no: the push port pair is created by the registry and the observers on their own (registry 468, 481, observers 55), the continuity producer calls the predicates, and `run` starts in `lib/`; none of them is reached by a facade call that could carry the verifier | yes | yes |
| N1 (no registration and no handle without the facade) | FAILS: the first caller obtains the mints | holds for every ordinary module (probe C, E, F) | FAILS: the first registrant supplies `isOwned...` and the registry accepts what it says, without any mint | FAILS in every process: any caller of the registry can pass its own verifier with its own handle | holds by the language: nothing is registered | holds |
| N2 (every import order) | eager registration fails core-first (probe A); lazy registration, as the precedent does it (`scripts/po-human-approval.mjs` 2339), lets a foreign caller be first even where the facade is loaded | the load-time claim is safe by construction: it goes to a module without imports, and the port is opened at first use. For a moved `const` or `let` it holds only while the facade reads none of them in a top-level statement; N2 tests that after every slice | as D-A | n/a | holds | FAILS before the last slice: while a `lib/` file in the core's import closure still imports the facade, the core-first order runs the facade body before the core body, and the core's `let` and `const` are in their dead zone (probe A) |
| N3 (state once) | yes | yes | yes | yes | yes | yes |
| N5 (no forged handle) | fails after a foreign registration | holds | fails | fails | holds | holds |
| Change to `run` and the frames | the draft moved the frame building (about 110 lines of the dispatcher) | none | none | every route call changes | none | none |
| Fits candidate 33 | yes | yes | yes | no | no: about 14,000 lines of a protected file, after five further layering cuts | yes |

Chosen: D-B

Reasons. It is the only design that frees the four entries and passes N1 and N2 at every slice. It moves the owner state together with every function that reads it into ONE module, so module privacy keeps doing the work for T2, T3, T7, T10 and T12 to T14. It leaves the dispatcher and the frame objects untouched. It needs no interim widening: the owner port only grows, each method on the day the code behind it moves, and nothing is ever handed out temporarily. D-E stays the end state: when the dispatcher lives in `lib/`, the slot, the key and the port are deleted and the core imports its callbacks. The seam is interim by construction, and the ADR says so.

### 3.4 The chosen seam

Files after the last slice:

```
lib/pipeline-state-authority-owner-slot.mjs   leaf: no import from the plugin        (about 70 lines)
lib/pipeline-state-authority-lock-core.mjs    writer-lock cluster and its lock set    (about 200 lines)
lib/pipeline-state-authority-core.mjs         owner state of W, P, C; the owner port  (about 850 lines)
lib/pipeline-state-core.mjs, ...-accepted-contract-core.mjs, ...-plan-approval-core.mjs   (exist; two pure parsers added)
scripts/pipeline-state.mjs                    facade: dispatcher, writeState, every verb; re-exports every moved name
```

Import directions: the facade imports all of them. The owner core imports the slot, the three existing cores, the registry, `onboarding-continuity.mjs`, `session-requester-bridge.mjs` and `worktree-lifecycle.mjs`. The registry, the observers, `onboarding-continuity.mjs` and `calibration-verify-commit-transition.mjs` import the owner core, the lock core and the slot, never the facade. Owner core and registry import each other, and owner core and `onboarding-continuity.mjs` import each other; the same two cycles exist today with the facade in the core's place. The lock core imports the existing cores only and is in no cycle: `retireDeadCalibrationContinuityLock`, the one lock function that needs the registry (1549), stays in the facade.

The cycles are safe for one reason only: no module calls into the cycle, or reads a `const` or `let` of it, while it is evaluated. The slot keeps this true for the load-time claim. For every other moved binding the rule is that no top-level statement of the facade reads it; this was not verified for today's facade (section 7, item 15) and is what N2 tests.

The three new files share the name prefix `pipeline-state-authority-` on purpose: one pattern then selects them for the participant row (N4) and for the baseline entry (slice 7), as `human-guard-override-*-core.mjs` does for the override identity.

Owner of each piece of owner state:

| Owner state | Module after the cut | Why there |
|---|---|---|
| owner slot (the registered `run`, the key) | owner slot | the only state the facade touches while modules are still loading |
| `stateAuthorityInvocation`, `stateAuthorityWriteBrands`, `validatedCalibrationSourceWitnesses`, `stateCompanionBrands`, `statePushPorts`, `statePushPortBrands`, `statePushOperations`, `statePushExecutions`, `statePushTerminals`, `statePushWitnesses`, the opened port and its three callbacks | owner core | every function that reads them moves with them |
| `acquiredContinuityLockObjects` | lock core | moves with its only writer (`acquireContinuityLock`) and its only reader (`inspectOwnedContinuityStateWriterLock`) |
| `stateBoundContinuityReleaseWitnesses` | facade | its writer (`writeState` 1025, 1158) and its reader (`releaseContinuityLock` 1524) both stay |
| `stateOwnedCompanionFailureFrames` | facade | all four sites are in the dispatcher, which stays |

How the facade supplies the callbacks and reaches the invocation state:

1. At module load, in one statement directly after its imports, the facade calls `claimStateAuthorityOwner({ run })` on the slot and keeps the returned key in a module-private constant. The call is wrapped: a refusal is remembered and never thrown at import. `run` is a hoisted function declaration, so the statement can stand that early; it has to stand before the direct-run call at 15325-15327.
2. At first need, facade code calls `openStateAuthorityOwnerPort(key, { writeState, runStateSource, syncNextActionDocs })` on the owner core and memoises the returned frozen port. When the claim was refused, every route that needs the port refuses with `PS-AUTHORITY-OWNER-UNREGISTERED` and the remembered cause; routes that need no port (the read verbs, a project without a catalogue) work as today.
3. The owner port is never exported. Its method list is closed and pinned by a case:
   - `current()`: the current frame or `null`. It replaces every read of the cell in the facade (section 1.2).
   - `install(frame)`: assigns the cell. It replaces the assignments 14466, 14473, 14522 and the restore 14535, and, until P moves in slice 5, the push run's 14813 and 14816.
   - `mintWrite(frame, entry, dir, state, expectedState, options)`: `prepareStateAuthorityWrite`, guards unchanged.
   - `mintCompanion(frame, plan)`: both companion mints (15121-15126, 15293-15296). The guards of 15037-15043 and 15259-15261, the duplicate check 15119 and the preimage reads 15120 and 15292 move into it. The effect PLANNING (15044-15118, 15262-15291) stays in the facade, because it needs about fifteen facade helpers.
   - `ownedCompanion(handle)`: `ownedStateCompanion`, for the `afk-project` adapter 14488.
   - `sealCompanion(scope, path, bytes)`: `sealStateCompanion`, for the nine seal sites.
   - `bindCalibrationWitness(witness, fact)`, `dropCalibrationWitness(witness)`: the `set` at 1081 and the `delete` at 1091.
   - `runPushSource(argv, repository)`: `runStatePushSource`, which moves with P.
4. Record fields are written as today: `writeState` sets `sealedBytes` on `current().executingWrite`, and the bootstrap verifiers set their two marks on `current().executingCompanion`. No lib-facing export returns a frame or a record, so these objects are reachable by the owner core and by the holder of the port only.
5. Stateless helpers that facade code keeps calling become plain exports of the owner core: `stateAuthorityFailure`, `stateRepositoryDigest`, `stateCataloguePresent`, `refuseWhileStateOperationInFlight`, `stateCompanionImage`, `statePushEqual`, and read-only predicates over the four entry sets and the entry table. They hold no owner state, so exporting them changes no invariant.
6. `readStateRaw` is not supplied as a callback. Its four callers in the block (15073, 15081, 15174, 15200) are the effect planners and the bootstrap verifiers, and those stay in the facade.

The claim, exactly:

- Shape first: the argument must be a plain object with the one key `run` holding a function, else `PS-AUTHORITY-OWNER-INVALID`.
- Then the caller: the file of the first frame above `claimStateAuthorityOwner` must equal the facade's module address, computed inside the function from the slot's own `import.meta.url` and the relative path `../scripts/pipeline-state.mjs`. The frame is read with `Error.captureStackTrace` under a local `Error.prepareStackTrace` and a local `Error.stackTraceLimit`, both restored in `finally`. No frame, or any other file, is `PS-AUTHORITY-OWNER-FOREIGN`.
- Then set-once: the same function again returns the same key; another function is `PS-AUTHORITY-OWNER-CONFLICT`.
- `runSanctionedPipelineState(argv, deps)` calls the registered `run`, or refuses with `PS-AUTHORITY-OWNER-UNREGISTERED`.
- `openStateAuthorityOwnerPort` checks in the same order: the shape of the three callbacks (INVALID), the key through `isStateAuthorityOwnerKey` (FOREIGN), set-once (the same three functions return the same port; others are CONFLICT).
- Every refusal is an `Error` named `StateAuthorityOwnerError` with a `code` and a fixed `reason` string, so `describeStateAuthorityRefusal` (14355-14359) prints both without a change.

Why the call-site check is sound for what it claims: in a process without the facade no frame of the facade's file can exist, so no ordinary module passes it. A bound copy of the claim that facade code is made to call does pass it (probe D), and is stopped because the facade has claimed before any of its functions can run. A second facade instance under another module address (a query spelling) is refused, and stays a module whose handles nobody honours, as today. What the check does not stop is named in section 7, item 2.

### 3.5 The mandatory negative tests

Host suite: the cases are added to `scripts/architecture-boundary-check.test.mjs`, which is registered as `architecture-boundary-check-tests` (`harness/verify-suites.json` 3766-3767), is not on the protected test path list and already holds the R1 case. A new test file would not run in Verify without an entry in the suite registry, which is a protected path. Every case that needs a fresh module graph runs in a child process. All six are written in slice 1 and stay green through every later slice. A step that names a module which does not exist yet joins its case in the slice that creates the module: the steps on `openStateAuthorityOwnerPort` and on the owner core's export list in slice 2, the lock core's export list and its import order in slice 3, the registry form of N1 in slice 6. The parts about maps and handles assert the facade's present behaviour first, through its exports, and keep asserting it while the code moves.

#### N1 no registration and no owned handle in a process without the facade

Attempt: a child process imports only the owner slot (from slice 1), and from slice 6 on also only `lib/session-authority-registry.mjs`. From the test module it then calls `runSanctionedPipelineState(["inspect"], {})`; `claimStateAuthorityOwner({ run() { return 0; } })`; `openStateAuthorityOwnerPort(Object.freeze({}), { writeState() {}, runStateSource() {}, syncNextActionDocs() {} })`; `executeStateAuthorityWrite(Object.freeze({}))`; and it lists the export names of the three new modules. Last, it imports the facade.

Assertion: the first call throws `PS-AUTHORITY-OWNER-UNREGISTERED`, which also proves that the facade was not loaded (its load-time claim would have registered); the second and third throw `PS-AUTHORITY-OWNER-FOREIGN`; the fourth throws `SDC-AUTHORITY-UNAVAILABLE` with reason `state-write-handle-unavailable`; the export names equal the closed list in the case, and none of them is a map, the cell, a mint or an installer; after the late facade import `runSanctionedPipelineState(["--help"])` returns what the facade's own `run(["--help"])` returns, so the refused attempts consumed nothing.

#### N2 every import order evaluates

Attempt: six child processes; each imports one module first (the facade; the registry; the owner core, or the slot while no owner core exists; the observers; the lock core, from slice 3 on; `lib/calibration-verify-commit-transition.mjs`) and then the others, and then calls the facade's `run(["--help"])`. A further case reads the sources: the slot file has no import statement, the facade's only top-level call into a seam module is the claim, and no top-level statement of the facade reads a `const` or `let` that a seam module exports.

Assertion: each process exits 0 and reports no `ReferenceError`; `run(["--help"])` and the sanctioned run return the same value in all six; the source case fails when the slot gains an import, when the facade gains a second top-level seam call, and when a top-level statement of the facade starts to read a moved binding. The case runs after every slice, because the hazard is largest while `lib/` still imports the facade.

#### N3 every piece of owner state exists once

Attempt: one process imports the owner core by two specifier spellings that resolve to the same file, the facade, and the owner core once more under a query spelling; it creates the push port for a fixture repository through the facade's re-export. A source case counts the declarations of the thirteen cells of section 1.2 and of the slot's two variables.

Assertion: the two same-file namespaces are one object; every function the facade re-exports is identical (`===`) to the core's; the port created through the facade passes `isOwnedStatePushChallengeAuthorityProducerPort` of the core and FAILS the predicate of the query-spelled instance; each cell is declared in exactly one non-test file of the plugin and appears in no `export`.

#### N4 the participant source hash covers every owner file

Attempt: list the non-test files directly in `lib/` whose name matches `pipeline-state-authority-[a-z0-9-]+\.mjs`, and read the source list of the `state-push-challenge` row by a scan of the text of `lib/session-authority-registry.mjs`, because the `definitions` array is not exported.

Assertion: both sets are equal, and the row still names `scripts/pipeline-state.mjs`. The comparison is one pure function in the case; it is called a second time with one invented extra file name and must report exactly that name. A core that is added without a row entry therefore fails the suite.

#### N5 a lib importer cannot forge a handle or a port

Attempt: from the test module, with a fixture repository: an empty frozen object, a structured clone and a spread copy of it are passed to the four write functions and the five companion functions; an object with the five observer methods is passed to `isOwnedStatePushChallengeAuthorityProducerPort` and, as the fourth of twelve ports, to `readSessionAuthoritySnapshot`; `claimStateAuthorityOwner` and `openStateAuthorityOwnerPort` are called as in N1 while the facade IS loaded.

Assertion: both `isOwned...` predicates return `false`; the write observers and executors throw `SDC-AUTHORITY-UNAVAILABLE` (`state-write-handle-unavailable`), the companion ones `SDC-AUTHORITY-UNAVAILABLE` (`companion-source-context-unavailable`); the port predicate returns `false` and the snapshot answers `unavailable`; the claim throws `PS-AUTHORITY-OWNER-FOREIGN`, the open throws `PS-AUTHORITY-OWNER-FOREIGN`; the State file of the fixture is byte-identical afterwards.

#### N6 the set-once port refuses with typed codes

Attempt: the case copies the slot file byte for byte into a temporary `lib/` folder beside a fixture `scripts/pipeline-state.mjs`, because CONFLICT is reachable only from the facade's own address. From the test module: a claim with `null`, with `{}` and with `{ run: 1 }`; the sanctioned run before any claim. From the fixture facade: the same claim twice; then a claim with another function. The same three steps for `openStateAuthorityOwnerPort` with the key of the fixture.

Assertion: `PS-AUTHORITY-OWNER-INVALID` three times; `PS-AUTHORITY-OWNER-UNREGISTERED`; the two equal claims return the same key object; the third throws `PS-AUTHORITY-OWNER-CONFLICT` and the first function stays registered; every error is named `StateAuthorityOwnerError` and carries a string `reason`.

### 3.6 The human-guard override identity and the participant binding

`pluginIdentity` (`lib/human-guard-override.mjs` 856-872) binds named files: two manifests, two hook files, `lib/guard-command-grammar-core.mjs`, `lib/human-guard-override.mjs` and every `lib/human-guard-override-*-core.mjs`. It binds bytes of those files, not their import closure, and the facade is not among them. Moving code out of the facade changes none of those bytes, and no new file matches the override pattern, so NO new core joins an identity binding. A correct override identity before a slice is the same identity after it.

The participant binding is different: `participant()` hashes exactly the files a row lists. Code that leaves the facade leaves the digest of row 37 unless the new file is added. So every `pipeline-state-authority-*` file joins row 37 in the slice that creates it (N4). The rows of `human-guard-override` (35) and `onboarding-continuity` (34) need no new entry; the digest of row 34 changes in slices 1 and 6 because the file itself is edited, which is the ordinary rebind of any plugin update.

### 3.7 Processes that never load the facade

Today every process that loads the registry loads the facade (T22). After slice 6 it does not. In such a process:

- the push port is created and its five read methods work, because they need no callback; the registry can still build all twelve ports;
- nothing can register and no handle can exist (N1);
- a route that needs the facade refuses with a typed code and writes nothing: the sanctioned run of `onboarding-continuity.mjs` (8169, 8546, 9390) and the push port's `executeOperation` and `finishOperation`.

A script that starts such a route imports the facade, which is an edge between peers. A hook cannot: hooks and scripts do not import each other (ADR-0107, Decision 1). Whether any hook reaches an executing route today was NOT measured. Slice 6 therefore has an entry-point audit as its precondition, and a hook found there is a stop, not a detail (section 5).

### 3.8 What the probe measured

A throwaway five-file module graph (a leaf slot, a core in a cycle with a registry and a facade, a foreign module), run on Node v24.15.0 on Linux, each case in its own process:

- A: with the core imported first, the facade body runs before the core body; a call into the core that reads a `let` throws `ReferenceError`; the claim on the leaf succeeds.
- B: with the facade imported first, both succeed.
- C: with no facade in the process, a claim from the foreign module is refused, also when the caller has set `Error.stackTraceLimit` to 0 beforehand; the slot stays empty.
- D: a bound claim that facade code is made to call passes the call-site check and is refused as a conflict.
- E: with `Error.captureStackTrace` replaced by a function that records nothing, the claim is refused.
- F: a second facade instance under a query spelling is refused; the canonical facade claims afterwards.

Not measured: native Windows, a custom module loader, source-map mode, coverage instrumentation.

## 4. Invariant by invariant

| Id | Result | What happens to it |
|---|---|---|
| T1 | CHANGED (deliberate): module privacy of the mint becomes a held capability | The mint moves with unchanged guards and stays unexported; it is reachable only as `mintWrite` on the owner port. Rationale: the layer rule leaves no other way before the dispatcher lives in `lib/` (3.2). Compensating control: the call-site-checked, set-once claim on the leaf slot; the key-checked, set-once open; the closed, pinned method list of the port; a source case that the claim has exactly one non-test call site, in the facade; N1, N5, N6 |
| T2 | PRESERVED | The maps are unexported bindings of the owner core and their only writers move with them. The export list of each new module is closed and pinned (N1). Frames and records stay reachable only through the cell, now through `current()` on the port |
| T3 | PRESERVED | The checks move verbatim and compare with the cell of the same module |
| T4 | CHANGED (deliberate): the cell is assigned through `install` by the holder of the owner port | The same two assigners remain: the dispatcher, which is not moved, and the push run, which moves into the core. Compensating control: as T1; no code that builds frames is added or moved |
| T5 | PRESERVED | The `sourceDefaults` guards move with the mints; frames are created by the same unchanged dispatcher lines |
| T6 | PRESERVED | `writeState` still sets `sealedBytes` on the executing record through the frame; the comparison 14320-14323 is unchanged |
| T7 | PRESERVED | The image reader and the two observers move verbatim |
| T8 | CHANGED (deliberate): owner state still exists once, but not in one module with all its writers | Facade code writes through the port and through the frame. Compensating control: the port only grows and is never widened temporarily; N3 proves single instances by identity and by a source count; the control slices read every new export |
| T9 | PRESERVED | The witness map and its inspector move together; the facade sets and drops through two port methods; the inspector's three conditions are unchanged |
| T10 | PRESERVED | P moves whole, with its six registries and their only writers |
| T11 | PRESERVED | The binding and the requester checks move verbatim. The unbound name at 14665 is repaired in its own commit before P moves (slice 5) |
| T12 | PRESERVED | `statePushAfterWrite` and the read-back in `statePushRun` move verbatim |
| T13 | PRESERVED | The context-handle guards move into `mintCompanion` and `ownedStateCompanion`; the predicate is an import of `onboarding-continuity.mjs`, as today |
| T14 | PRESERVED | Seal, execute and terminal move verbatim; the planners stay and can only propose an effect list |
| T15 | PRESERVED | `confirmStateCompanionApproval` and the deferred branch of `writeState` stay in the facade and read the frame through `current()` |
| T16 | PRESERVED | `refuseWhileStateOperationInFlight` becomes a stateless export; its three call sites stay |
| T17 | PRESERVED | The failure-frame set does not move; its one comparison with the cell (14527) uses `current()` |
| T18 | PRESERVED | The lock set moves with its only writer and its only reader; the release witness map stays with both of its users |
| T19 | CHANGED (deliberate) unless the row is extended: moved code would leave the source digest | Compensating control: row 37 names every `pipeline-state-authority-*` file from the slice that creates it; N4 fails a file that is missing. A longer source list is a rebind, not a fresh registry (registry 535-536). Recommended in the same slice: add the three earlier cores, which already left the digest |
| T20 | CHANGED (deliberate): the moved owner code leaves the file of the sanctioned-writer baseline entry | Compensating control: a kernel-list entry for each new file from its first day, and a baseline entry for the name pattern (slice 7, a PO ceremony). Until slice 7 lands the new files are kernel-listed and source-bound but not baseline-protected; the candidate is not accepted before it |
| T21 | CHANGED (deliberate): the static import of `run` becomes the executor registered in the slot | Compensating control: the call-site check admits only the facade's own `run`; no power is added, because `run` is a public export today |
| T22 | CHANGED (deliberate): after slice 6 a process that loads the registry no longer loads the facade, and an executing route started there refuses with `PS-AUTHORITY-OWNER-UNREGISTERED` | This is a change of behaviour in such processes, which ADR-0107 Decision 2 does not cover by itself, so it is named here. Compensating control: the entry-point audit before slice 6; a script entry imports the facade; a hook entry stops the slice; the refusal is typed and writes nothing |

If the PO rejects the call-site check: D-B without it is D-A with a leaf. N1 then degrades to "the first caller of the claim obtains the key", it can no longer be written as an executable refusal, and the only control left is the source case on the single call site. This document recommends against that outcome; the alternative that keeps N1 without the check is D-E.

## 5. The ordered slice list

Rules that hold for every slice:

- Delivery route. The facade is `PB-SANCTIONED-WRITER`. A slice that edits it is built in a clone and delivered as a held patch that the PO applies, as the chain so far. The new `lib/` files are ordinary files until slice 7.
- Order. Slices 1 to 6 edit the facade and are strictly sequential. Slices 0, 7 and 8 edit no facade line.
- The standard companion set of a slice that creates a `lib/` file: (1) an entry in `NEVER_LIFTABLE_KERNEL_PATHS` (`lib/guard-maintenance-window.mjs`; the pattern is 1035-1047, each with a "Candidate 33" comment); (2) one clause in `docs/guard-maintenance-window-threat-model.md` (the pattern is 165-170); (3) the file in registry row 37 (N4); (4) `DYNAMIC_IMPORT_EDGES` in `lib/guard-maintenance-window-kernel-closure.test.mjs` only when the file contains a dynamic import, and none is planned; (5) the two hand-kept lists of `lib/onboarding-continuity.mjs` (8963-8964, 9490-9491) when the file holds code those exercises run; (6) `lib/review-admission-read.mjs` 1057: no edit, it does not name the facade; (7) `LIB_INVERSION_OFFENDERS`: an entry leaves in the same change that frees it, or the suite is red.
- Every slice that changes row 37 or edits a listed file causes one catalogue rebind at the next boundary entry (registry 659-670). All slices in one candidate are one rebind for a user of the released plugin.
- Tests. New cases go into registered, unprotected suites. No slice edits `harness/scripts/pipeline-state.test.mjs` (protected, TP-5) or `harness/verify-suites.json` (protected, TP-13); a slice that turns out to need either stops.
- Control slices. A control slice is a read-only dispatch in a fresh context. It gets the commit, the invariant ids and the questions below, and it answers each with the line that shows it. Slice n+1 does not land before control slice n is green.
- Pins that read facade text. Each facade-editing slice runs the suites that read the facade (they were not enumerated here, section 7, item 6) one at a time and reads each result.

### Slice 0: the two import cuts that need no seam

- Members: `lib/native-goldfish-host-state.mjs` line 25 imports `observeCurrentPlanApprovalForCalibration` from `./pipeline-state-plan-approval-core.mjs` (279); it is the same function object the facade re-exports (631). `lib/calibration-verify-commit-transition.mjs` line 14 loses the unused name `retireDeadCalibrationContinuityLock`; its repoint to the existing cores is already present (13, 15), and its last facade member waits for slice 2.
- Files: the two `lib/` files; `scripts/architecture-boundary-check.test.mjs` (the entry `native-goldfish-host-state.mjs` leaves the list).
- Companion edits: none of the standard set (no new file); the R1 list.
- Depends on: nothing. To check first: that the plan-approval core does not import `native-goldfish-host-state.mjs` (not looked up).
- Frees: `native-goldfish-host-state.mjs`.
- Estimated lines moved: 0 (two import lines changed).
- Builder: ordinary deep Goldfish
- Control slice: none (no trust property is touched; the R1 case and the suites of the two files are the check)

### Slice 1: the seam proof on the smallest member set, `run`

- Members: the new leaf `lib/pipeline-state-authority-owner-slot.mjs` with `claimStateAuthorityOwner`, `isStateAuthorityOwnerKey`, `runSanctionedPipelineState` and the four typed refusals (3.4). In the facade: the one load-time claim and its remembered outcome. In `lib/onboarding-continuity.mjs`: `run` leaves the import at 133, and 8169, 8546 and 9390 call `runSanctionedPipelineState` with the same arguments. The cases N1 to N6 (3.5) and one source case: the claim has exactly one non-test call site, in the facade. ADR-0108 (section 6).
- Files: the slot (new); the facade; `lib/onboarding-continuity.mjs`; `scripts/architecture-boundary-check.test.mjs`; `docs/adr/0108-state-authority-write-seam-between-facade-and-cores.md` (new); the registry (row 37); `lib/guard-maintenance-window.mjs`; the threat model.
- Companion edits: the standard set for the slot. Row 37 gains the slot and, recommended, the three earlier `pipeline-state-*-core.mjs` files in the same change, so that both are one rebind. Both onboarding lists gain the slot, which now carries the run those exercises start.
- Depends on: nothing; slice 0 is independent.
- Frees: nothing. `lib/onboarding-continuity.mjs` keeps its other facade imports until slice 6, so the facade still loads in every process and no behaviour changes yet.
- Estimated lines moved: 0 moved; about 70 new and about 10 changed.
- Builder: Fable max dispatch
- Control slice: C1

### Slice 2: the owner core is born with the cell and the calibration witness

- Members: the new `lib/pipeline-state-authority-core.mjs` with `stateAuthorityInvocation` (14180), `validatedCalibrationSourceWitnesses` (14179), `inspectValidatedCalibrationSourceWitness` (14181-14188), `openStateAuthorityOwnerPort` and the port methods `current`, `install`, `bindCalibrationWitness`, `dropCalibrationWitness`. In the facade every cell site of section 1.2 becomes a port call (about 35 sites), 1081 and 1091 become the two witness methods, and the inspector is re-exported. `lib/calibration-verify-commit-transition.mjs` line 14 imports the inspector from the owner core.
- Files: the owner core (new); the facade; `lib/calibration-verify-commit-transition.mjs`; `scripts/architecture-boundary-check.test.mjs` (R1 entry, the pinned port list); the registry (row 37); `lib/guard-maintenance-window.mjs`; the threat model.
- Companion edits: the standard set for the owner core; the R1 list.
- Depends on: slice 1 (the key) and slice 0 (the unused name is gone).
- Frees: `calibration-verify-commit-transition.mjs`.
- Estimated lines moved: about 12 moved; about 60 new; about 45 facade lines changed.
- Builder: Fable max dispatch
- Control slice: C2

### Slice 3: the writer-lock cluster

- Members: `stateDirectory` (978), `continuityLockPath` (1309), `parseLockRecord` (1321), `publishExclusiveRecord` (1371), the two recovery-guard functions (1394, 1400), `acquiredContinuityLockObjects` (1422), `rememberAcquiredContinuityLock` (1428), `acquireContinuityLock` (1433), `inspectOwnedContinuityStateWriterLock` (1500), and the constants and small helpers they use: `CONTINUITY_LOCK_SCHEMA_ID` (634) and `CONTINUITY_LOCK_STALE_MS` (635), both exported today, `LOCK_TOKEN_RE` (901), `LEGACY_WRITER_LOCK_TOKEN` (902), `lockRecoveryPath` (1313), `safeUnlink` (1347). They move into the new `lib/pipeline-state-authority-lock-core.mjs`, which imports the existing cores only. Staying in the facade: `retireDeadCalibrationContinuityLock` (1548), because it is the one lock function that needs the registry (1549) and no `lib/` file uses it after slice 0; `stateBoundContinuityReleaseWitnesses`, `continuityLockReleaseWitnessMatches`, `releaseContinuityLock`, `assertContinuityLockOwned`, `atomicWriteContinuityState`, which import `parseLockRecord` and the inspector back. The facade re-exports every lock name it exports today.
- Files: the lock core (new); the facade; the registry (row 37); `lib/guard-maintenance-window.mjs`; the threat model; `lib/onboarding-continuity.mjs` (list 9490-9491).
- Companion edits: the standard set for the lock core; the second onboarding list gains it, because the lock exercises `APLOCK003` to `APLOCK008` use the inspector.
- Depends on: slice 2, only because both edit the facade.
- Frees: nothing alone; it removes the lock half of the `onboarding-continuity.mjs` edge.
- Estimated lines moved: about 200.
- Builder: Fable max dispatch
- Control slice: C3

### Slice 4: the companion write

- Members: `stateCompanionBrands` (14949), the four entry sets (14956-14971), `stateCompanionImage` (14972), `ownedStateCompanion` (15008), `isOwnedStateAuthorityCompanionWriteHandle` (15128), `getOwnedStateAuthorityCompanionContextHandle` (15135), `observeStateAuthorityCompanionWrite` (15136), `sealStateCompanion` (15145), `executeStateAuthorityCompanionWrite` (15208), `observeStateAuthorityCompanionWriteTerminal` (15242), the mint parts of `prepareStateCompanion` and `executeValidatedStateCompanion` as `mintCompanion`, and the stateless helpers `stateAuthorityFailure` (14190), `stateRepositoryDigest` (14197), `refuseWhileStateOperationInFlight` (14200), `stateCataloguePresent` (14218), `statePushEqual` (14580). The port gains `mintCompanion`, `ownedCompanion`, `sealCompanion`. Staying in the facade: the two effect planners, `retainOwnedLiveDiscardBinding` (15016), the three `sealSourceBootstrap*` verifiers, `confirmStateCompanionApproval` (15250), the two wrappers (15299, 15314). The callbacks `runStateSource` and `syncNextActionDocs` are used here for the first time (15216, 15218).
- Files: the owner core; the facade; `scripts/architecture-boundary-check.test.mjs` (the pinned port list); `lib/onboarding-continuity.mjs` (both lists).
- Companion edits: no new file. Both onboarding lists gain the owner core, because the companion handles those exercises observe now come from it.
- Depends on: slice 3.
- Frees: nothing; the registry and `lib/onboarding-continuity.mjs` keep importing the facade's re-exports until slice 6.
- Estimated lines moved: about 230.
- Builder: Fable max dispatch
- Control slice: C4

Why the companion moves before the write and the push: W and P call each other (14324; 14837, 14885), and P calls the companion predicates (14850-14852, 14880). With C below first, P never has to reach upward, and no interim callback and no interim port method is needed at any slice.

### Slice 5: the write and the push challenge

- Members: first, in its own commit, the repair of 14665: a case that shows the reference error on the waived push route with a catalogue present, red first, then the candidate reader the rest of the file uses (`defaultGitCandidate`, imported at 630). Then `STATE_AUTHORITY_ENTRIES` (14168), `stateAuthorityWriteBrands` (14178), `stateAuthorityImage` (14238), `prepareStateAuthorityWrite` (14263) as `mintWrite`, `ownedStateAuthorityWrite` (14283), the four exported write functions (14290-14337), and all of P (14573-14945) with `runStatePushSource` as `runPushSource`. `parseExactFlags` (3561), `isBlank` (3662) and `canonicalJson` (1844) move into `lib/pipeline-state-core.mjs`, an existing kernel path, as pure functions that the facade imports back; they are NOT registered as callbacks. The origin of `criticalProofWaiverFor` is resolved first: if it is a facade function it moves the same way, or the slice stops. `executeStateAuthorityWrite` calls the registered `writeState`; `statePushRun` calls the registered `runStateSource`. `lib/session-authority-observers.mjs` line 7 and row 21 take the owner core namespace.
- Files: the owner core; `lib/pipeline-state-core.mjs`; the facade; `lib/session-authority-observers.mjs`; `scripts/architecture-boundary-check.test.mjs` (R1 entry, the pinned port list); a registered push suite for the repair case (`scripts/pipeline-state-push-anchor.test.mjs`).
- Companion edits: the R1 list; no new file.
- Depends on: slice 4.
- Frees: `session-authority-observers.mjs`.
- Estimated lines moved: about 500.
- Builder: Fable max dispatch
- Control slice: C5

### Slice 6: the last repoint

- Members: first the entry-point audit. It lists every process entry (each hook command, each script that can be run directly, and each test file, because every test file is a process of its own) whose static import closure, after this slice, contains the registry, the observers or `lib/onboarding-continuity.mjs` but not the facade, and decides for each by reading whether it can start the sanctioned run or the push port's `executeOperation` or `finishOperation`. A script entry that can gets an import of the facade. A test file that can gets the same import, which the test-import rule allows (ADR-0107, Decision 4); one is known: `lib/architecture-prospective-companion.test.mjs` imports the registry and `lib/onboarding-continuity.mjs` (11, 12), not the facade, and drives a port's `executeOperation` (31). A protected test file that needs the import STOPS the slice and needs a PO ceremony. A hook entry that can STOPS the slice: it needs its own decision (run the State command as a child process, as `lib/native-goldfish-host-state.mjs` 1716 already prepares, or move the initiator into a script). Then `lib/session-authority-registry.mjs` line 18 and row 37 take the owner core namespace; the `state.` call sites keep their names. The import of `lib/onboarding-continuity.mjs` at 128-134 is split: the handle functions from the owner core, the lock inspector from the lock core, `readState` and `statePath` from `lib/pipeline-state-core.mjs`, `readAcceptedDeliveryContract` from `lib/pipeline-state-accepted-contract-core.mjs`. N1 gains its registry form.
- Files: the registry; `lib/onboarding-continuity.mjs`; the audited script entries; `scripts/architecture-boundary-check.test.mjs`.
- Companion edits: `LIB_INVERSION_OFFENDERS` becomes empty; the case itself stays until the layer-module transaction deletes it (plan B.5). The strings `../scripts/pipeline-state.mjs` in the two onboarding lists stay: the facade still holds the dispatcher those exercises run.
- Depends on: slices 1 to 5 and control slice C5.
- Frees: `session-authority-registry.mjs`, `onboarding-continuity.mjs`.
- Estimated lines moved: 0 (about 15 import lines changed).
- Builder: Fable max dispatch
- Control slice: C6

### Slice 7: the baseline entry for the owner files

- Members: one entry of the sanctioned-writer class in `protected-baseline.json` whose pattern covers `plugins/pipeline-core/lib/pipeline-state-authority-[a-z0-9-]+\.mjs`.
- Files: `protected-baseline.json`.
- Companion edits: whatever pins the number or the digest of the baseline entries (not looked up).
- Depends on: slice 1 for the name pattern. It lands last and before the candidate is accepted.
- Frees: nothing.
- Estimated lines moved: 0.
- Builder: PO ceremony (the baseline file is itself protected; no Goldfish can deliver it)
- Control slice: C7

### Slice 8: the dynamic import that the R1 case cannot see

- Members: `lib/pre-commit-hook-install-core.mjs` 914 takes `isLateVerifyRecoveryLifecycle` from `./pipeline-state-plan-approval-core.mjs` instead of the computed facade path.
- Files: that file; `lib/guard-maintenance-window-kernel-closure.test.mjs`.
- Companion edits: the `DYNAMIC_IMPORT_EDGES` entry at 309 changes or leaves.
- Depends on: nothing.
- Frees: no R1 entry; it removes the one `lib/`-to-facade edge that the R1 case does not count.
- Estimated lines moved: 0.
- Builder: ordinary deep Goldfish
- Control slice: none (a repoint to a function the facade only re-exports)

### Control slice C1 (after slice 1)

Invariants: T1 (the claim), T21; cases N1, N2, N6. Questions: does the slot file contain no import statement; are the two `Error` properties restored in `finally` on every path; is the check order shape, caller, set-once; are the slot's exports exactly the three names; does the facade claim in one top-level statement before the direct-run call, and can that statement throw; does a search show exactly one non-test call site of the claim; do the three call sites in `lib/onboarding-continuity.mjs` pass the same argv and options as before; do row 37, the kernel list and the threat model name the slot; do the six cases stand in the registered suite, and what is the artifact of their green run. The four-order case is run on native Windows when a runner exists, and is reported as open otherwise.

### Control slice C2 (after slice 2)

Invariants: T3, T4, T8, T9; case N3. Questions: does the facade still name `stateAuthorityInvocation` anywhere; does any export of the owner core return the cell, a frame or the witness map; is `install` called only where the cell was assigned before, which is the dispatcher lines and, until slice 5, the push run (14813, 14816); are the inspector's three conditions unchanged; does the pinned port list equal the four methods of this slice; is the port opened lazily and never at module load.

### Control slice C3 (after slice 3)

Invariant: T18; case N3. Questions: are the lock set, its one writer and its one reader in the same file; does the release path in the facade still test the witness before and after it reads the lock file (1525, 1537); are the facade's re-exported lock functions identical to the core's; does any other file import `rememberAcquiredContinuityLock`.

### Control slice C4 (after slice 4)

Invariants: T2, T3, T5, T13, T14, T15; case N5. Questions: does `mintCompanion` carry every guard of 15037-15043 and of 15259-15261; can a planner pass a preimage, or only an effect list; does the seal still refuse an undeclared and a repeated effect; does the facade keep any copy of the companion map; did the port grow by exactly three methods; is a prompt still impossible while a boundary is held.

### Control slice C5 (after slice 5)

Invariants: T1, T2, T6, T7, T10, T11, T12, T16, T19; cases N3, N4, N5. Questions: are the guards of `mintWrite` those of 14264-14274; does `executeStateAuthorityWrite` call only the registered `writeState`; is any parser or reader a registered callback; does the repair of 14665 have its own commit and its own case; is the port list the closed nine; does any lib-facing export return a frame, a record or a map.

### Control slice C6 (after slice 6)

Invariants: T19, T22; cases N1 in its registry form, N2, N4. Questions: is the audit list attached as an artifact, and does it name every entry; does any file directly in `lib/` import `scripts/` or `hooks/`; is the edge of slice 8 gone; is `LIB_INVERSION_OFFENDERS` empty; does every script entry and every test file that starts an executing route import the facade, and does no hook do so; was a protected test file touched; does the push port answer its read methods in a process without the facade.

### Control slice C7 (after slice 7)

Invariant: T20. Questions: does the pattern match the three files and no other; does the override planner report each of the three paths as protected in the source checkout; did the entry change any other baseline entry.

### What can run in parallel

- Strictly sequential: slices 1, 2, 3, 4, 5, 6, each after the control slice of its predecessor.
- Beside the chain: slice 0 (its one line in the R1 literal is a textual neighbour of slices 2, 5 and 6, so it lands in order); slice 8; the text of slice 7, which lands last.
- A control slice is read-only and runs while the next slice is prepared in another clone.

## 6. Draft text of the ADR

To be filed by slice 1 as `docs/adr/0108-state-authority-write-seam-between-facade-and-cores.md`. The heading levels below are lowered by two for embedding; the file uses one and two hashes. The number is this draft's; it is allocated when the ADR is filed.

### ADR-0108: State-authority write seam between facade and cores

> Agent-Pipeline · Sprint Alfred · date of filing

**Status:** proposed (candidate 33; PO decision of 2026-11-20, option A: rebuild the trust anchor in candidate 33). Criterion binding: AC-108, the closest existing accepted criterion; the PRD and the Spec are unchanged.

**Context source:** `specs/sprint-alfred-epic/plans/c33/trust-anchor-seam-design.md`; ADR-0107 (layer order, facade policy).

#### Context

ADR-0107 puts `lib/` below hooks and scripts and calls an upward import a defect. Four files directly in `lib/` (`session-authority-registry.mjs`, `session-authority-observers.mjs`, `onboarding-continuity.mjs`, `calibration-verify-commit-transition.mjs`) import `scripts/pipeline-state.mjs` for one block: the State-write and companion-write handles with their brand maps, the push-challenge producer port with its registries, the invocation cell that decides which handle is honoured, the calibration witness and the writer-lock set. The block is the trust anchor of the State write. Its guarantees rest on module privacy: the mints, the maps and the cell are not exported, and all code that touches them is in one file.

The block is not a movable unit. It calls the script's `writeState`, `runStateSource` and `syncNextActionDocs`; the script's dispatcher assigns the cell; the script's writer mints the handles and writes fields of their records; and `lib/onboarding-continuity.mjs` starts the script's `run` from `lib/`. ES modules have no friend access, so a lower module cannot keep "only the script may mint" by the language. It can only hand a capability to a caller, and it has to decide to whom.

#### Decision

1. **Three files below the script, one name prefix.** `lib/pipeline-state-authority-owner-slot.mjs`, `lib/pipeline-state-authority-core.mjs` and `lib/pipeline-state-authority-lock-core.mjs`. The owner core holds every piece of owner state of the write, the companion and the push challenge together with every function that reads it. The lock core holds the lock set with its only writer and reader. The script stays the permanent facade and re-exports every moved exported name (ADR-0107, Decision 2).
2. **The owner slot is a leaf and is claimed once, by the script only.** The slot imports nothing from the plugin. `claimStateAuthorityOwner({ run })` admits one caller: the frame that calls it must belong to the script's own module file. It is set-once and returns a key. The script claims in one statement at module load and never throws from it. Because the slot has no imports, this one load-time call is safe in every import order.
3. **The owner port is opened with the key and is never exported.** `openStateAuthorityOwnerPort(key, { writeState, runStateSource, syncNextActionDocs })` is set-once and returns a frozen port with a closed method list: `current`, `install`, `mintWrite`, `mintCompanion`, `ownedCompanion`, `sealCompanion`, `bindCalibrationWitness`, `dropCalibrationWitness`, `runPushSource`. The script opens it at first use, not at load. The list is pinned by a case; a method is added only in the slice that moves the code behind it, and none is ever handed out temporarily.
4. **Four callbacks, no more.** `run` in the slot; `writeState`, `runStateSource` and `syncNextActionDocs` at the port. A pure parser or reader that moved code needs is moved into an existing core; it is never registered.
5. **Typed refusals.** `PS-AUTHORITY-OWNER-INVALID` (wrong shape), `PS-AUTHORITY-OWNER-FOREIGN` (another caller, or not the key), `PS-AUTHORITY-OWNER-CONFLICT` (a second, different registration), `PS-AUTHORITY-OWNER-UNREGISTERED` (use before registration). Each is an error named `StateAuthorityOwnerError` with a fixed `reason`.
6. **The dispatcher and the frames do not change.** The script keeps building the same frame objects in the same places and assigns the cell through `install`.
7. **Every binding follows the code.** Each file with the prefix is named in the `state-push-challenge` row of the registry from the slice that creates it, is a kernel path with its threat-model clause from its first day, and is covered by a sanctioned-writer baseline entry before the candidate is accepted. No file joins the human-guard override identity: that identity binds named files, and none of them changes.
8. **A process that never loads the script.** The push port's read methods work. Nothing can register and no handle can exist. A route that needs the script refuses with a typed code and writes nothing. A script entry that starts such a route imports the facade; a hook never does, and a hook that needs such a route needs its own decision first.
9. **The seam is interim.** When the dispatcher and `writeState` live in `lib/`, the core imports them, and the slot, the key and the port are deleted.

#### Consequences

- The four files leave the interim list `LIB_INVERSION_OFFENDERS`; with the one-file cut of `native-goldfish-host-state.mjs` the list is empty.
- Module privacy of the mints and of the cell becomes a held capability. The call-site check, set-once registration, the leaf slot and the closed port are the compensating controls. The check holds against every ordinary module; it does not stop code that fabricates a call frame, which could also write the State file directly.
- Owner state still exists once, but the script writes it through the port and through the frame instead of by name.
- Each slice that edits the participant row or a listed file rebinds existing catalogues once; a released candidate is one rebind.
- After the last repoint, a process that loads the registry no longer loads the script. An executing route started there refuses where it ran before. An entry-point audit precedes that slice.
- The moved owner code is outside the sanctioned-writer baseline entry until the new entry is signed.

#### What is not proven

No test shows that no path returns a frame or a record to an importer; a closed export list shows names, not reachability. The call-site check was measured on one Node version on Linux. No independent reviewer has read the owner code in either form; the control slices of the design are the only independent reading.

## 7. Risks and what no test in the repository can show

1. No independent reading. The trust anchor has had no Critic in its present form, and candidate 33 runs without one. The control slices are the only independent reading. A suite can show that today's flows still pass; it cannot show the absence of a new door.
2. The call-site check. It was measured on Node v24.15.0 on Linux only (3.8). Not verified: native Windows, a custom module loader, source-map mode, coverage instrumentation, a runtime with frozen intrinsics (there the assignment of `Error.prepareStackTrace` would throw; the claim would be refused and every catalogue route with it, which fails closed). It does not stop code that fabricates a frame with a chosen file name through `node:vm`. Such code can also write the State file and the registry records directly, so the limit is the one module privacy has today; but it is a different mechanism, and it needs the PO's explicit decision (section 4, last paragraph).
3. Entry points. Which hooks, scripts and test files reach an executing route without loading the facade after slice 6 was not measured; one test file is known (section 5, slice 6). The first draft lists fifteen entry files and two fixtures; that list was not verified. No test can show that an entry added later imports the facade: the typed refusal is the only protection, and it says what is missing, not why.
4. The unbound name at 14665. `statePushValidateInput` calls `gitCandidate(...)`, and the facade has no binding of that name in module scope: the only declaration is a constant inside `runStateSource` (11157), whose scope ends at 14155. Read statically, not executed: once the earlier checks pass, the call would throw a `ReferenceError` on the push producer route. Two consequences. The existing push suites may never have run that route to its end, so they prove less for slice 5 than their names suggest. And a verbatim move would move the defect; slice 5 repairs it first, in its own commit.
5. Origins not traced: `sha256CanonicalJson`, `criticalProofWaiverFor`, `clearGateEstimateForMutation`, `validateContinuityState`; the helper lines left open in section 1.4.
6. Pins. Only the absence of eight private identifiers outside the facade was measured. Which suites read facade text or line positions was not enumerated; the first draft names seven files, not verified here. In the protected `harness/scripts/pipeline-state.test.mjs` the first fourteen file reads are fixture reads; the rest was not read. A slice that breaks a pin in a protected test stops and needs a PO ceremony.
7. The rebind was read, not run (registry 535-536, 659-670). A fault during a rebind leaves a fresh registry, and an armed push challenge would lose its member. In a development checkout every slice is one rebind.
8. The source binding is already narrower than T19 reads: the three earlier cores are not in row 37, and `lib/po-human-approval-ceremony-core.mjs` is not in row 36. The second is outside this slice list and is reported to the Coordinator.
9. Protection class. Between slice 1 and slice 7 the new files are kernel-listed and source-bound but not baseline-protected. What else protects `lib/` files in the source checkout was not read. No test compares the kernel list with the baseline.
10. Sizes are estimates from line ranges, not measurements. The owner core is estimated at about 850 lines; if it measures above 1,000 the stateless helpers leave it first, and above 1,300 the slice is blocked.
11. Not read: `scripts/signing-disclosure-sweep/state-owner.fixture.mjs` 40, which drives a producer port's `executeOperation` (which port is unknown); the key that owns the closure entry at 309; callers of `retireDeadCalibrationContinuityLock` outside the five files; whether the plan-approval core imports `native-goldfish-host-state.mjs`; the load order of the Windows authority backend.
12. A second facade instance under another module address loads today and is not honoured. After the cut its claim is refused and remembered, which gives the same visible behaviour; N3 pins it. No file imports the facade that way today (search).
13. What no test can show: that a returned object never leads to a frame or a record; that a later port method does not widen the port; that an entry added later behaves safely when it first needs `run`; that the registered callbacks are the functions a reader expects (they are whatever the facade file passes).
14. Two statements of the dispatch text differ from the code and are corrected in section 1.1: the repoint of `calibration-verify-commit-transition.mjs` to existing cores is already present, and `run` is among the imported members.
15. Top-level reads. While `lib/` still imports the facade, the facade body can run before the body of a module it imports (probe case A). Whether a top-level statement of today's facade reads a `const` or `let` that a slice moves was not verified. Each slice checks it for the names it moves (slice 3 moves two exported constants, 634 and 635), and N2 tests it in six import orders.
16. The probe of section 3.8 is not part of the delivery and is not in the tracked tree. Its measurement can be repeated only by writing it again; cases N1, N2 and N6 of slice 1 repeat it against the real files.

## Appendix A: defects found in the first draft

The first draft is the design document of dispatch C33-TA-DESIGN, written on basis `c01e0dc3e`. "D" followed by a section number names a section of that draft. It was read as input only, after the code. Verdicts: wrong (the code says otherwise), unprovable (nothing in the draft or the code supports it), unsafe (it weakens a trust property without a control), inconsistent (the draft contradicts itself).

| Id | Claim of the draft | Verdict | Shown by |
|---|---|---|---|
| A-1 | D3.3 and D6: the set-once registrar `registerStateAuthorityHost` returns the host (the mints, the seal methods, the route) to its caller, and this is the safe seam | unsafe: it fails N1 | the registrar is an exported function and its first caller wins; in a process without the facade that is any importer. The draft concedes it in D4, I-5: "NOT given: any protection against a hostile first registrant". The precedent has the same shape: `lib/po-human-approval-ceremony-core.mjs` 54-63 |
| A-2 | D3.3: "The facade registers at module load, before `run` can be called", in a design whose closeness to the precedent D3.2 rates as "direct" | unsafe in the draft's own slices, and not what the precedent does | the precedent registers inside `executeHumanApproval`, at call time (`scripts/po-human-approval.mjs` 2339), so it has no load-time call. An eager call into the draft's owner core, which imports the registry and `onboarding-continuity.mjs` (D3.4) while both still import the facade (until D slice 7), runs before the core body in the core-first order: probe case A, `ReferenceError` |
| A-3 | D3.4: the cycles are "safe because no module reads an imported binding at evaluation time other than taking a namespace object" | wrong for the draft's own design | its facade calls the registrar at evaluation time (A-2) |
| A-4 | D4, I-4': an interim host surface `installFrame`, `restoreFrame`, `currentFrame`, `frameOfWriteHandle` in slices 4 to 6 is acceptable because the slices "land in ONE candidate" | unsafe | each slice is a commit that runs; in those commits a first registrant obtains what the draft itself calls "exactly the setter of claim B". Landing together is an ordering rule, not a control |
| A-5 | D4, I-4: "PRESERVED and strengthened", because "no installer exists, so the facade cannot assign a frame" | unprovable | the host's route method builds a frame for any argv its holder passes and runs the registered `runStateSource` under it; for a first registrant that reaches what an installer reaches |
| A-6 | D3.3: pure parsers and facade readers are registered as callbacks (`parseExactFlags`, `isBlank`, `parseAllowedOptionalFlags`, `canonicalJson`, later `readStateRaw` and others) | unsafe widening | the core's input validation (14651-14660) would run through functions supplied at registration; pure functions can move into an existing core instead |
| A-7 | D1.1: "the producer port with 14 methods" | wrong | the port object has fifteen methods, 14679-14789 (section 1.3) |
| A-8 | D1.2: the readers of `statePushPortBrands` are 14583, 14795, 14839, 14844, 14922; the readers of the cell do not include 14429, 14527, 14799 | wrong | search of the facade: the port-brand readers are 14583, 14794, 14839, 14844, 14904, 14922, and the cell is also read at 14429, 14527 and 14799 |
| A-9 | D1.6: threat-model lines 173, 176, 194, 360 and kernel-list lines 1030-1044 | wrong at the delivery basis | at `3341f829c` they are 174, 177, 195, 361 and 1037, 1044, 1045, 1047. Facade lines agree where they were compared |
| A-10 | D6: the ADR is filed "by slice 4" | inconsistent | D5, slice 1, files the same ADR |
| A-11 | The draft's notes: slices "0 to 7" with the baseline entry as slice 7, "three deliberate changes", entry scripts "in slice 6" | inconsistent with the draft document | the document has slices 0 to 8 with the baseline as slice 8, names four changes (I-4', I-5, I-6, I-14) and handles the entry scripts in slice 7 |
| A-12 | D1.6: whether `lib/review-admission-read.mjs` 1057 names the facade is "NOT verified"; D5 states that it "does not name the facade" | inconsistent; the second statement is right | line 1057 read in full: it does not name the facade |
| A-13 | D5, slice 4: `retireDeadCalibrationContinuityLock` of `lib/calibration-verify-commit-transition.mjs` is repointed to the lock core | wrong | that file imports the name at 14 and uses it nowhere; the name is deleted (slice 0 here) |
| A-14 | D3.5: entry scripts that can reach an executing path "import the facade for its side effect" | unsafe gap, on an unprovable list | the draft's own list of such entries starts with `hooks/codex-session-start-hint.mjs`, and a hook may not import a script (ADR-0107, Decision 1). The draft gives no command for the list; it was not verified here |
| A-15 | D4, I-5: owner state exists "exactly-once" under the registrar | incomplete | a second facade instance under another module address would call the registrar with other function objects and receive `SAH-CONFLICT` at import; today such an instance loads and is not honoured. The draft does not treat the case |
| A-16 | D5, slices 4 to 6: the write moves first, then the push, then the companion | unsafe order | P calls the companion predicates (14850-14852, 14880) and W and P call each other (14324, 14837, 14885). Moving W first is what forces the interim surface of A-4; moving the companion first needs none (section 5, slice 4) |
| A-17 | D2, I-6: today "all owner code is in that one file", so the source binding covers it | wrong at this basis | row 37 lists the facade only, while `statePath` and `calibrationApprovalFile`, which `stateAuthorityImage` runs (14239, 14242), already live in cores outside the row |

Claims of the draft that were confirmed: the unbound `gitCandidate` at 14665; the baseline pattern that covers the facade only; the dynamic import at `lib/pre-commit-hook-install-core.mjs` 914; the two import cycles; the rebind after a source change (verified here at registry 535-536).
