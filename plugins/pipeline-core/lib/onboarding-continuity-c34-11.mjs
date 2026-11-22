// SPDX-License-Identifier: SUL-1.0
// Guard module "onboarding-continuity-c34-11" (layer 10), split out of onboarding-continuity.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { randomUUID } from "node:crypto";
import { readSourceOwnedAfkProjectionSettlementSelector, readSourceOwnedAfkProjectionSettlement } from "./afk-transaction-host.mjs";
import { fchmodSync, linkSync, writeSync, closeSync, constants, existsSync, fstatSync, ftruncateSync, fsyncSync, lstatSync, openSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { resolveOnboardingIntakeScope } from "./codex-onboarding-runtime.mjs";
import { observeGovernanceScope } from "./governance-scope.mjs";
import { validateRetirementJournal } from "./enrollment-retirement-coordinator.mjs";
import { NEUTRAL_STATE } from "./project-authority.mjs";
import { listActiveSessionDescriptors, loadSessionDescriptor, retireSessionDescriptor, inspectSignedDescriptorCustodyRepository } from "./worktree-lifecycle.mjs";
import { runOrphanSessionAuthorityMemberStep } from "./session-authority-orphan-member-step.mjs";
import { isSourceOwnedContinuityOwnerRouteRequester, inspectSourceOwnedContinuityOwnerRouteInvocation } from "./session-requester-bridge.mjs";
import { withSessionAuthorityBoundary } from "./session-authority-registry.mjs";
import { inspectOwnedContinuityStateWriterLock } from "./pipeline-state-authority-lock-core.mjs";
import { statePath as statePathForMethod } from "./pipeline-state-core.mjs";
import { AsyncLocalStorage } from "node:async_hooks";
import { KickoffError, SHA256_RE, absoluteProjectPath, acquireLock, authorityPaths, canonicalIsoTimestamp, canonicalJson, canonicalSha256, continuityAuthorityEqual, continuityAuthorityRepository, defaultGitSpawn, exactKeys, fail, fsyncDirectory, isObject, physicalRoot, readPhysicalFile, releaseLock, resolvePrivate, sha256, unlinkOwned, writeExclusiveSynced } from "./onboarding-continuity-support.mjs";
import { DEFAULT_SESSION_CLEANUP_SCRIPT, privateCleanupPaths, promotedPrivateCleanupBinding, readPrivateCleanupBinding, replacePromotedPrivateCleanupBinding } from "./onboarding-continuity-session-cleanup-private.mjs";
import { observeSessionCleanupState, readOnboardingSessionCleanupBinding } from "./onboarding-continuity-session-cleanup.mjs";
import { releaseOnboardingSessionCleanupInternal } from "./onboarding-continuity-session-cleanup-release.mjs";
import { HISTORY_BASENAME, KICKOFF_PROMOTION_CLEANUP_RECOVERY_APPLY_SCHEMA, KICKOFF_PROMOTION_CLEANUP_RECOVERY_PLAN_SCHEMA, SimulatedKickoffCrash, observeDetailed } from "./onboarding-continuity-c34-1.mjs";
import { continuityAuthorityExecutions, continuityAuthorityOperations, continuityCompanionContextScope, continuityCompanionContexts, continuityCompanionCurrent, continuityCompanionStateWriterLockWitnesses, promotionBinds } from "./onboarding-continuity-c34-2.mjs";
import { continuityAfkAdmissions, continuityAuthorityDirectBindings, continuityAuthoritySnapshot } from "./onboarding-continuity-c34-3.mjs";
import { continuityAfkAdmissionByOperation, continuityAfkCurrent, continuityAfkProjectionForState, continuityAuthorityDirectKey, continuityAuthorityPorts, continuityAuthorityReadMemberRef, controlledAfkExerciseOrigin, ocControlCallbacks } from "./onboarding-continuity-c34-4.mjs";
import { continuityExecuteCompanionOperation } from "./onboarding-continuity-c34-5.mjs";
import { intakePathsForDirectory, planBinding, readIntakeCheckpointRaw, validatePlan } from "./onboarding-continuity-c34-6.mjs";
import { INTAKE_CHECKPOINT_LOCK_SCHEMA, currentTarget, rollbackCreatedDirectories, validateIntakeCheckpoint } from "./onboarding-continuity-c34-7.mjs";
import { RETIREMENT_INTAKE_LOCKS, applyIntakeCheckpointMutation, defaultIntakeCheckpoint, ensurePhysicalParent, readIntakeMaterialInputChunks, writeIntakeCheckpointEvidence } from "./onboarding-continuity-c34-8.mjs";
import { CONTINUITY_OWNER_ROUTE_ENTRIES, kickoffPromotionCleanupRecoveryAction, observeEnrollmentRetirementIntake, resultFromPersisted } from "./onboarding-continuity-c34-10.mjs";

/**
 * Apply one closed plan. The public CLI reconstructs this object from the
 * separately validated goal argv element; this writer never invents or
 * recovers a goal from a digest, cache, environment variable, or file payload.
 */
export function applyOnboardingKickoff({
  plan,
  expectedPlanSha256,
  activate = false,
  deps = {},
} = {}) {
  if (activate !== true) fail("KICKOFF-ACTIVATION-REQUIRED", "kickoff apply requires explicit activation");
  if (!SHA256_RE.test(expectedPlanSha256 ?? "") || plan?.planSha256 !== expectedPlanSha256) {
    fail("KICKOFF-PLAN-DIGEST", "kickoff plan digest does not match");
  }
  const bytes = validatePlan(plan);
  if (canonicalSha256(planBinding(plan)) !== expectedPlanSha256) {
    fail("KICKOFF-PLAN-DIGEST", "kickoff plan digest does not authenticate the plan");
  }

  const privatePaths = resolvePrivate(plan.root, plan.repositoryCapability, {
    create: false,
    spawn: deps.spawn ?? defaultGitSpawn,
  });
  const paths = {
    state: absoluteProjectPath(plan.root, plan.targets.state.path, "Pipeline machine state"),
    handover: absoluteProjectPath(plan.root, plan.targets.handover.path, "configured handover"),
    prd: absoluteProjectPath(plan.root, plan.targets.prd.path, "initial PRD"),
    spec: absoluteProjectPath(plan.root, plan.targets.spec.path, "initial specification"),
    history: join(privatePaths.directory, HISTORY_BASENAME),
  };
  const token = `kickoff-${plan.planSha256.slice(0, 40)}`;
  const lockOptions = {
    nowMs: deps.nowMs ?? Date.now,
    lockStaleMs: deps.lockStaleMs ?? 30_000,
  };
  const stateLock = acquireLock(
    `${paths.state}.lock`,
    "pipeline.continuity-lock.v0",
    token,
    lockOptions,
  );
  let privateLock;
  let wroteTargets = false;
  let simulatedCrash = false;
  let rollbackAuthorized = false;
  let cleanupCreatedDirectories = false;
  const createdProjectDirectories = [];
  const createdPrivateDirectories = [];
  const temporaryRecords = {};
  const publishedRecords = {};
  const proposedBytes = {
    state: bytes.stateBytes,
    handover: bytes.handoverBytes,
    prd: bytes.prdBytes,
    spec: bytes.specBytes,
    history: bytes.historyBytes,
  };
  const proposedHashes = {
    state: plan.targets.state.afterSha256,
    handover: plan.targets.handover.afterSha256,
    prd: plan.targets.prd.afterSha256,
    spec: plan.targets.spec.afterSha256,
    history: plan.targets.history.afterSha256,
  };
  try {
    const createdPrivatePaths = resolvePrivate(plan.root, plan.repositoryCapability, {
      create: true,
      spawn: deps.spawn ?? defaultGitSpawn,
      createdDirectories: [],
      createdDirectoryRecords: createdPrivateDirectories,
    });
    if (createdPrivatePaths.directory !== privatePaths.directory) {
      fail("KICKOFF-PRIVATE-UNAVAILABLE", "private onboarding state changed during kickoff");
    }
    privateLock = acquireLock(
      join(privatePaths.directory, ".kickoff-writer.lock"),
      "pipeline.codex-onboarding-kickoff-lock.v1",
      token,
      lockOptions,
    );
    const targets = Object.fromEntries(Object.keys(paths).map((key) => [
      key,
      currentTarget(paths[key], proposedHashes[key]),
    ]));
    if (Object.values(targets).every((target) => target.status === "exact")) {
      return resultFromPersisted(plan, "replayed", false, deps.spawn ?? defaultGitSpawn);
    }
    if (Object.values(targets).some((target) => target.status === "conflict")) {
      fail("KICKOFF-CAS-DRIFT", "kickoff target preimage drifted");
    }
    const targetOrder = ["prd", "spec", "handover", "history", "state"];
    const exactCount = targetOrder.filter((key) => targets[key].status === "exact").length;
    const interruptedPrefix = targetOrder.every((key, index) => (
      index < exactCount ? targets[key].status === "exact" : targets[key].status === "absent"
    ));
    if (exactCount > 0 && (!interruptedPrefix || !stateLock.recovered || !privateLock.recovered)) {
      fail("KICKOFF-CAS-DRIFT", "kickoff target preimage drifted");
    }
    const observed = observeDetailed({
      rootDir: plan.root,
      repositoryCapability: plan.repositoryCapability,
      spawn: deps.spawn ?? defaultGitSpawn,
    });
    if (exactCount === 0 && (observed.continuity.status !== "absent-pristine"
      || observed.calibrationSha256 !== plan.calibration.sha256
      || observed.handoverPath !== plan.targets.handover.path)) {
      fail("KICKOFF-CAS-DRIFT", "kickoff continuity/calibration CAS drifted");
    }
    if (exactCount > 0 && observed.calibrationSha256 !== plan.calibration.sha256) {
      fail("KICKOFF-CAS-DRIFT", "kickoff calibration CAS drifted during recovery");
    }
    rollbackAuthorized = true;

    ensurePhysicalParent(plan.root, paths.handover, createdProjectDirectories);
    ensurePhysicalParent(plan.root, paths.prd, createdProjectDirectories);
    ensurePhysicalParent(plan.root, paths.spec, createdProjectDirectories);
    const suffixSource = (deps.randomUUID ?? randomUUID)();
    if (typeof suffixSource !== "string" || !/^[a-f0-9-]{32,64}$/iu.test(suffixSource)) {
      fail("KICKOFF-RANDOM-UNAVAILABLE", "kickoff temporary-name source is invalid");
    }
    const suffix = suffixSource.replaceAll("-", "");
    const temporary = {
      state: join(dirname(paths.state), `.${basename(paths.state)}.kickoff-${suffix}.tmp`),
      handover: join(dirname(paths.handover), `.${basename(paths.handover)}.kickoff-${suffix}.tmp`),
      prd: join(dirname(paths.prd), `.${basename(paths.prd)}.kickoff-${suffix}.tmp`),
      spec: join(dirname(paths.spec), `.${basename(paths.spec)}.kickoff-${suffix}.tmp`),
      history: join(dirname(paths.history), `.${basename(paths.history)}.kickoff-${suffix}.tmp`),
    };

    const fault = (point) => {
      if (deps.crashAt === point) throw new SimulatedKickoffCrash(point);
      (deps.fault ?? (() => {}))(point);
    };
    for (const key of ["prd", "spec", "state", "handover", "history"]) {
      if (targets[key].status === "exact") continue;
      temporaryRecords[key] = writeExclusiveSynced(
        temporary[key],
        proposedBytes[key],
        new Set(["state", "history"]).has(key) ? 0o600 : 0o644,
      );
      fault(`${key}-temp-fsync`);
    }
    for (const key of targetOrder) {
      if (targets[key].status === "exact") continue;
      if (existsSync(paths[key])) fail("KICKOFF-CAS-DRIFT", "kickoff target appeared before publication");
      renameSync(temporary[key], paths[key]);
      publishedRecords[key] = { ...temporaryRecords[key], path: paths[key] };
      wroteTargets = true;
      fault(`${key}-rename`);
      fsyncDirectory(dirname(paths[key]));
      fault(`${key}-directory-fsync`);
    }
    return resultFromPersisted(plan, "applied", true, deps.spawn ?? defaultGitSpawn);
  } catch (error) {
    if (error instanceof SimulatedKickoffCrash) {
      simulatedCrash = true;
      throw new KickoffError("KICKOFF-SIMULATED-CRASH", `simulated crash at ${error.message}`, {
        committed: wroteTargets ? null : false,
      });
    }
    cleanupCreatedDirectories = true;
    if (!rollbackAuthorized) throw error;
    let rollbackFailed = false;
    for (const key of ["state", "history", "handover", "spec", "prd"]) {
      try {
        unlinkOwned(publishedRecords[key]);
        unlinkOwned(temporaryRecords[key]);
      } catch {
        rollbackFailed = true;
      }
    }
    if (rollbackFailed) {
      fail("KICKOFF-ROLLBACK-INDETERMINATE", "kickoff rollback disposition is indeterminate", {
        committed: wroteTargets ? null : false,
      });
    }
    if (error instanceof KickoffError || /^KICKOFF-/u.test(error?.code ?? "")) throw error;
    fail("KICKOFF-WRITE-FAILED", "kickoff transaction failed before commit");
  } finally {
    if (!simulatedCrash && privateLock && !releaseLock(privateLock)) {
      // A retained lock fails the next writer closed. Never report it as a
      // successful unlock or steal it under a different plan.
    }
    if (!simulatedCrash && !releaseLock(stateLock)) {
      // Same fail-closed disposition as the private lock.
    }
    if (!simulatedCrash && cleanupCreatedDirectories) {
      rollbackCreatedDirectories([...createdPrivateDirectories, ...createdProjectDirectories]);
    }
  }
}

function kickoffPromotionCleanupRecoveryPlanCore(observed, binding, sessionCleanupScript) {
  const state = observed.state;
  const entry = observed.history?.transactions?.at(-1);
  // `buildKickoffPromotionPlan`/`validatePromotionPlan` (~line 4044,
  // "![0, 1].includes(plan.kickoff.revision)") only ever admit a kickoff at
  // revision 0 or 1, and always set the promoted state's `continuity.revision`
  // to kickoff.revision + 1 -- so a genuinely completed kickoff-promotion's own
  // state postimage can only ever land on revision 1 (the ordinary first
  // kickoff->promotion, the single most common path) or revision 2 (a
  // re-kickoff promoted a second time). A bare `!== 2` here used to accept only
  // the second of those two legitimate outcomes, silently excluding
  // revision-0->1 -- the more common case -- from ever getting an in-session
  // recovery candidate.
  const promotedRevisions = [0, 1].map((kickoffRevision) => kickoffRevision + 1);
  if (observed.continuity.status !== "valid" || observed.stateRelativePath !== NEUTRAL_STATE || binding.binding === null
    || entry?.kind !== "kickoff-promotion" || entry.cleanupBinding !== undefined
    || observed.history.transactions.length !== 2 || !promotedRevisions.includes(state?.continuity?.revision)
    || state.activeFeature?.id !== entry.featureId || state.activeFeature?.planPath !== entry.planPath
    || state.continuity.featureId !== entry.featureId || state.continuity.authority.result !== null
    || !promotionBinds(state.continuity, entry.profile, "prd", entry.planPath, entry.prdSha256)
    || !promotionBinds(state.continuity, entry.profile, "spec", entry.specPath, entry.specSha256)
    || entry.afterStateSha256 !== observed.stateObservation.sha256
    || !isObject(binding.binding.sessionCleanup)) return null;
  let beforeSha256;
  let afterSha256;
  if (binding.binding.featureId === entry.kickoffFeatureId) {
    beforeSha256 = binding.sha256;
    afterSha256 = sha256(promotedPrivateCleanupBinding(binding, entry.featureId));
  } else if (binding.binding.featureId === entry.featureId) {
    beforeSha256 = sha256(promotedPrivateCleanupBinding(binding, entry.kickoffFeatureId));
    afterSha256 = binding.sha256;
  } else return null;
  return {
    schema: KICKOFF_PROMOTION_CLEANUP_RECOVERY_PLAN_SCHEMA,
    root: observed.root,
    stateSha256: observed.stateObservation.sha256,
    historySha256: observed.historyObservation.sha256,
    revision: state.continuity.revision,
    feature: { from: entry.kickoffFeatureId, to: entry.featureId },
    binding: { beforeSha256, afterSha256 },
    sessionCleanupScript,
  };
}

export function planOnboardingKickoffPromotionCleanupRecovery({
  rootDir,
  sessionCleanupScript = DEFAULT_SESSION_CLEANUP_SCRIPT,
  spawn = defaultGitSpawn,
} = {}) {
  if (!isAbsolute(sessionCleanupScript)) fail("KICKOFF-PROMOTION-CLEANUP-RECOVERY", "cleanup recovery script must be absolute");
  const observed = observeDetailed({ rootDir, repositoryCapability: "local", spawn });
  const binding = readPrivateCleanupBinding(observed.root, { spawn });
  const core = kickoffPromotionCleanupRecoveryPlanCore(observed, binding, sessionCleanupScript);
  const featureMismatch = binding.binding !== null && observed.stateRelativePath === NEUTRAL_STATE
    && isObject(observed.state?.activeFeature) && isObject(observed.state?.continuity)
    && binding.binding.featureId !== observed.state.activeFeature.id;
  if (core === null) return {
    schema: KICKOFF_PROMOTION_CLEANUP_RECOVERY_PLAN_SCHEMA,
    status: featureMismatch
      ? "recovery-unavailable"
      : "not-applicable",
  };
  const planSha256 = canonicalSha256(core);
  // NVA-H-LASTBUILDERS: same `applyAction`/`nextAction` sibling convention as
  // the kickoff and promotion plans above -- the generic guided driver reads
  // ONLY `nextAction`, never `applyAction`, so a recovery plan reaching
  // status "ready" with a real apply command under the wrong name still
  // stalls the driver dead. Computed once and published under both names;
  // attached AFTER `planSha256` is computed and deliberately not part of
  // `core`, so publishing it changes no plan digest. The non-ready branches
  // above (`recovery-unavailable`/`not-applicable`) return before this point
  // and stay untouched -- they carry neither `applyAction` nor `nextAction`.
  const recoveryApplyAction = kickoffPromotionCleanupRecoveryAction(sessionCleanupScript, observed.root, planSha256);
  return {
    ...core,
    status: "ready",
    planSha256,
    applyAction: recoveryApplyAction,
    nextAction: recoveryApplyAction,
  };
}

export function applyOnboardingKickoffPromotionCleanupRecovery({
  rootDir,
  expectedPlanSha256,
  activate = false,
  sessionCleanupScript = DEFAULT_SESSION_CLEANUP_SCRIPT,
  deps = {},
} = {}) {
  if (activate !== true) fail("KICKOFF-PROMOTION-CLEANUP-RECOVERY", "cleanup recovery requires explicit activation");
  if (!SHA256_RE.test(expectedPlanSha256 ?? "")) fail("KICKOFF-PROMOTION-CLEANUP-RECOVERY", "cleanup recovery plan digest is invalid");
  const spawn = deps.spawn ?? defaultGitSpawn;
  const initial = planOnboardingKickoffPromotionCleanupRecovery({ rootDir, sessionCleanupScript, spawn });
  if (initial.status !== "ready" || initial.planSha256 !== expectedPlanSha256) {
    fail("KICKOFF-PROMOTION-CLEANUP-RECOVERY", "cleanup recovery preimage changed");
  }
  const privatePaths = resolvePrivate(initial.root, "local", { create: false, spawn });
  const lockOptions = { nowMs: deps.nowMs ?? Date.now, lockStaleMs: deps.lockStaleMs ?? 30_000 };
  const stateLock = acquireLock(
    `${absoluteProjectPath(initial.root, authorityPaths(initial.root).state, "Pipeline machine state")}.lock`,
    "pipeline.continuity-lock.v0",
    `kickoff-promotion-cleanup-recovery-${expectedPlanSha256.slice(0, 24)}`,
    lockOptions,
  );
  let privateLock;
  let simulatedCrash = false;
  try {
    privateLock = acquireLock(
      join(privatePaths.directory, ".kickoff-writer.lock"),
      "pipeline.codex-onboarding-kickoff-lock.v1",
      `kickoff-promotion-cleanup-recovery-${expectedPlanSha256.slice(0, 24)}`,
      lockOptions,
    );
    const current = planOnboardingKickoffPromotionCleanupRecovery({ rootDir: initial.root, sessionCleanupScript, spawn });
    if (current.status === "ready" && current.planSha256 === expectedPlanSha256) {
      const binding = readPrivateCleanupBinding(initial.root, { spawn });
      if (binding.binding !== null && binding.binding.featureId === current.feature.to
        && binding.sha256 === current.binding.afterSha256) {
        return {
          schema: KICKOFF_PROMOTION_CLEANUP_RECOVERY_APPLY_SCHEMA,
          status: "replayed",
          root: initial.root,
          planSha256: expectedPlanSha256,
          stateSha256: current.stateSha256,
          revision: current.revision,
          mutated: false,
        };
      }
      const afterBytes = promotedPrivateCleanupBinding(binding, current.feature.to);
      replacePromotedPrivateCleanupBinding(initial.root, binding, current.binding.beforeSha256, afterBytes, {
        spawn,
        suffix: (deps.randomUUID ?? randomUUID)().replaceAll("-", ""),
      });
      if (deps.crashAt === "kickoff-promotion-cleanup-recovery-binding-published") {
        simulatedCrash = true;
        throw new SimulatedKickoffCrash("kickoff-promotion-cleanup-recovery-binding-published");
      }
      const readback = readOnboardingSessionCleanupBinding({ rootDir: initial.root, spawn });
      if (readback.status !== "bound" || readback.stateSha256 !== current.stateSha256
        || readback.revision !== current.revision) {
        fail("KICKOFF-PROMOTION-CLEANUP-READBACK", "cleanup recovery readback is invalid", { committed: true });
      }
      return {
        schema: KICKOFF_PROMOTION_CLEANUP_RECOVERY_APPLY_SCHEMA,
        status: "applied",
        root: initial.root,
        planSha256: expectedPlanSha256,
        stateSha256: current.stateSha256,
        revision: current.revision,
        mutated: true,
      };
    }
    const observed = observeDetailed({ rootDir: initial.root, repositoryCapability: "local", spawn });
    const binding = readPrivateCleanupBinding(observed.root, { spawn });
    if (observed.continuity.status !== "valid" || observed.stateObservation.sha256 !== initial.stateSha256
      || observed.historyObservation.sha256 !== initial.historySha256 || binding.binding === null
      || binding.binding.featureId !== initial.feature.to || binding.sha256 !== initial.binding.afterSha256) {
      fail("KICKOFF-PROMOTION-CLEANUP-RECOVERY", "cleanup recovery postimage is invalid");
    }
    return {
      schema: KICKOFF_PROMOTION_CLEANUP_RECOVERY_APPLY_SCHEMA,
      status: "replayed",
      root: initial.root,
      planSha256: expectedPlanSha256,
      stateSha256: initial.stateSha256,
      revision: initial.revision,
      mutated: false,
    };
  } finally {
    if (!simulatedCrash && privateLock) releaseLock(privateLock);
    if (!simulatedCrash) releaseLock(stateLock);
  }
}

/** This owner retires only an exact archived checkpoint into the pending generation. */
export function retireEnrollmentIntake({rootDir,generationSha256,expectedSha256,at,capability}={}) {
 migrateOwnedRetirementIntake({rootDir,expectedSha256,capability});
 if(!SHA256_RE.test(generationSha256??'')||!(expectedSha256===null||SHA256_RE.test(expectedSha256??''))||!canonicalIsoTimestamp(at))fail('ER-INTAKE-REQUEST','invalid retirement intake request');
 const reset=defaultIntakeCheckpoint(physicalRoot(rootDir),at);
 const unsigned={...reset,retiredEnrollmentGenerationSha256:generationSha256};delete unsigned.contentSha256;
 const result=applyIntakeCheckpointMutation({rootDir,deps:{retirementOwnerLock:capability},mutate:observed=>{
  if(observed.status==='present'&&observed.value.retiredEnrollmentGenerationSha256===generationSha256){
   const expected={...unsigned,contentSha256:canonicalSha256(unsigned)};
   if(canonicalJson(observed.value)!==canonicalJson(expected))fail('ER-INTAKE-FRESH-DRIFT','fresh intake must never be cleared by retirement replay');
   return null;
  }
  if((observed.status==='absent'?null:observed.sha256)!==expectedSha256)fail('ER-INTAKE-CAS','archived intake changed');
  return unsigned;
 }});
 const readback=observeEnrollmentRetirementIntake({rootDir});
 if(readback.value?.retiredEnrollmentGenerationSha256!==generationSha256||readback.value.consent!==null)fail('ER-INTAKE-READBACK','retirement reset mismatch');
 return {sha256:readback.sha256,mutated:result.mutated};
}

/** Config lock is held by the canonical coordinator before this owner takes intake locks. */
export function withEnrollmentRetirementIntakeLock({rootDir},operation){
 const scope=observeGovernanceScope({rootDir});
 if(scope.root!==physicalRoot(rootDir))fail('ER-INTAKE-DECLINED','physical root differs');
 if(scope.state!=='declined'){const selected=resolveOnboardingIntakeScope(rootDir,'local'),path=join(selected.directory,'enrollment-retirement.json');
  const pending=existsSync(path)?JSON.parse(readPhysicalFile(path,'enrollment retirement coordinator').toString('utf8')):null;
  if(scope.state!=='active'||!validateRetirementJournal(pending)||!['pending','active'].includes(pending.phase)||pending.activeScopeSha256===null||pending.activeScopeSha256!==scope.provenance.refs[0]?.sha256)fail('ER-INTAKE-DECLINED','durable physical decline or exact activation resume is required');
 }
 const selected=resolveOnboardingIntakeScope(rootDir,'local',{create:true}),legacy=intakePathsForDirectory(selected.root,selected.legacyDirectory),current=intakePathsForDirectory(selected.root,selected.directory),held=[];
 try{
  for(const paths of [legacy,current])held.push(acquireLock(paths.lock,INTAKE_CHECKPOINT_LOCK_SCHEMA,`intake-checkpoint-${sha256(Buffer.from(paths.checkpoint,'utf8')).slice(0,32)}`,{nowMs:Date.now,lockStaleMs:30000}));
  const capability={root:selected.root,paths:current,legacyPaths:legacy,lock:held[1]};RETIREMENT_INTAKE_LOCKS.add(capability);
  try{return operation(capability);}finally{RETIREMENT_INTAKE_LOCKS.delete(capability);}
 }finally{for(const lock of held.reverse())releaseLock(lock);}
}

function migrateOwnedRetirementIntake({rootDir,expectedSha256,capability}){
 if(!RETIREMENT_INTAKE_LOCKS.has(capability)||capability.root!==physicalRoot(rootDir))fail('ER-INTAKE-LOCK','intake migration needs its sealed owner lock');
 const destination=readIntakeCheckpointRaw(capability.paths.checkpoint);
 if(destination.status==='present'){
  if(destination.sha256!==expectedSha256&&destination.value?.retiredEnrollmentGenerationSha256===undefined)fail('ER-INTAKE-MIGRATION-COLLISION','selected checkpoint differs');
  const old=readIntakeCheckpointRaw(capability.legacyPaths.checkpoint);
  if(old.status==='present'&&old.value?.root===capability.root){if(old.sha256!==expectedSha256)fail('ER-INTAKE-MIGRATION-CAS','owned legacy checkpoint drifted');unlinkSync(capability.legacyPaths.checkpoint);fsyncDirectory(capability.legacyPaths.directory);}return;
 }
 const prior=readIntakeCheckpointRaw(capability.legacyPaths.checkpoint);
 if(prior.status==='absent')return;
 if(!validateIntakeCheckpoint(prior.value?.root,prior.value))fail('ER-INTAKE-LEGACY-MALFORMED','legacy intake is malformed');
 if(prior.value.root!==capability.root)return; // Foreign consent stays in its original slot.
 if(prior.sha256!==expectedSha256)fail('ER-INTAKE-MIGRATION-CAS','owned legacy intake differs from the archived bytes');
 const bytes=readPhysicalFile(capability.legacyPaths.checkpoint,'owned legacy intake migration');
 readIntakeMaterialInputChunks(capability.legacyPaths,prior.value);
 for(const chunk of prior.value.materialInput){
  const bytes=readPhysicalFile(join(capability.legacyPaths.directory,chunk.evidencePath),'retained intake material');
  if(sha256(bytes)!==chunk.sha256||bytes.length!==chunk.byteLength)fail('ER-INTAKE-MATERIAL-CAS','material evidence differs');
  const evidence=writeIntakeCheckpointEvidence(capability.paths,bytes);
  if(!prior.value.materialInput.some(e=>e.sha256===evidence.sha256&&e.byteLength===evidence.byteLength))fail('ER-INTAKE-EVIDENCE','material byte identity changed');
 }
 if(readIntakeCheckpointRaw(capability.legacyPaths.checkpoint).sha256!==prior.sha256)fail('ER-INTAKE-MIGRATION-CAS','legacy intake changed under lock');
 const temporary=join(capability.paths.directory,'.intake-migration-'+randomUUID()+'.tmp');
 const owned=writeExclusiveSynced(temporary,bytes,0o600);
 try{
  if(existsSync(capability.paths.checkpoint))fail('ER-INTAKE-MIGRATION-COLLISION','selected checkpoint appeared');
  renameSync(temporary,capability.paths.checkpoint);fsyncDirectory(capability.paths.directory);
 }catch(e){try{unlinkOwned(owned);}catch{}throw e;}
 if(readIntakeCheckpointRaw(capability.paths.checkpoint).sha256!==prior.sha256)fail('ER-INTAKE-MIGRATION-READBACK','selected intake readback differs');
 // Legacy bytes remain retained in the archive and evidence store; only the exact owned current slot moves.
 if(readIntakeCheckpointRaw(capability.legacyPaths.checkpoint).sha256!==prior.sha256)fail('ER-INTAKE-MIGRATION-CAS','legacy intake changed before retirement');
 unlinkSync(capability.legacyPaths.checkpoint);fsyncDirectory(capability.legacyPaths.directory);
}

/** Empty private writer parent, prepared only by Registry initialization before baselines. */
export function prepareOnboardingContinuityAuthorityParent(input) {
  if (arguments.length !== 1 || !exactKeys(input, new Set(['repository'])))
    fail('SDC-AUTHORITY-UNAVAILABLE','continuity initializer parent input');
  const repository = continuityAuthorityRepository(input.repository);
  return withSessionAuthorityBoundary({repository}, () => {
    const expected = join(repository.commonDir,'agent-pipeline','onboarding');
    const before = privateCleanupPaths(repository.primaryRoot);
    if (before.directory !== expected)
      fail('SDC-PRIVATE-PATH','continuity initializer parent binding');
    // The original physical/private resolver creates directories only: no key,
    // binding, descriptor, runtime owner, selected State or authority journal.
    const after = privateCleanupPaths(repository.primaryRoot,{create:true});
    if (after.directory !== before.directory)
      fail('SDC-PRIVATE-PATH','continuity initializer parent changed');
    return Object.freeze({status:'prepared'});
  });
}

/**
 * Runs exactly one allowlisted entry through the existing port.executeCompanionOperation for the CURRENT process's direct binding
 * (the handles are process-local WeakMap capabilities, so this is the only place that can reach them). Every gate of
 * continuityExecuteCompanionOperation still runs; this adds one more: the active requester must be the owner-route issuer's.
 */
export function executeOnboardingContinuityOwnerRouteEntry(request = {}) {
  if (!exactKeys(request, new Set(['rootDir','sessionCleanup','entry','argv','expectedStateSha256'])))
    fail('COR-REQUEST','owner-route entry request is invalid');
  if (!CONTINUITY_OWNER_ROUTE_ENTRIES.has(request.entry))
    fail('COR-ENTRY-OUTSIDE-ALLOWLIST',`the owner route runs only ${[...CONTINUITY_OWNER_ROUTE_ENTRIES].join(', ')}`);
  const repository = continuityAuthorityRepository(inspectSignedDescriptorCustodyRepository(request.rootDir));
  if (!isSourceOwnedContinuityOwnerRouteRequester({repository}))
    fail('COR-REQUESTER-NOT-OWNER-ROUTE','the active requester was not issued by the continuity owner-route issuer');
  const owned = continuityAuthorityDirectBindings.get(continuityAuthorityDirectKey(repository,request.sessionCleanup));
  if (!owned || !continuityAuthorityEqual(repository,owned.repository))
    fail('SDC-AUTHORITY-UNAVAILABLE','continuity owner-route binding unavailable in this process');
  const operation = continuityAuthorityOperations.get(owned.prepared.operationHandle);
  return owned.port.executeCompanionOperation({operationHandle:owned.prepared.operationHandle,
    executionHandle:owned.executed.executionHandle,expectedMemberRef:continuityAuthorityReadMemberRef(repository,operation.expectedMemberRef),
    expectedStateSha256:request.expectedStateSha256,entry:request.entry,argv:[...request.argv]});
}

/**
 * D231 (E): releases the binding an owner-route CLI call left behind when it was killed between bind and release. Not a new
 * authority: it is the existing lost-binding sequence (descriptor retired, registry member released FIRST, binding second,
 * registry healed and read back) applied only to a session that (1) the State names as the held binding, (2) carries an
 * owner-route invocation record of this repository, and (3) whose recorded process is PROVEN dead. A live or unverifiable owner
 * is reported and left alone; any other binding (a real session, the approved controller) is `none` and stays with its own recovery.
 */
export function releaseDeadContinuityOwnerRouteBinding({ rootDir } = {}) {
  const repository = continuityAuthorityRepository(inspectSignedDescriptorCustodyRepository(rootDir));
  let observed;
  try { observed = observeSessionCleanupState(rootDir); }
  catch { return {status:'none',reason:'the selected State cannot be observed, so no owner-route binding can be classified'}; }
  const tuple = observed.sessionCleanup;
  if (tuple === null || tuple === undefined) return {status:'none',reason:'no session-cleanup binding is held'};
  const invocation = inspectSourceOwnedContinuityOwnerRouteInvocation({rootDir:repository.primaryRoot,sessionId:tuple.sessionId});
  if (invocation.status !== 'found') return {status:'none',reason:'the held binding is not an owner-route binding; the existing recovery decides it'};
  if (invocation.ownerStatus === 'live') return {status:'live',sessionId:tuple.sessionId,reason:'the owner-route process is still running; its own call releases the binding'};
  if (invocation.ownerStatus !== 'dead') return {status:'unverifiable',sessionId:tuple.sessionId,reason:'the owner-route process cannot be proven dead on this platform'};
  let loaded = null;
  try { loaded = loadSessionDescriptor(repository.primaryRoot,tuple.sessionId,{expectedDescriptorSha256:tuple.descriptorSha256}); }
  catch (error) { if (error?.code !== 'WT-SESSION-MISSING') throw error; }
  if (loaded !== null) retireSessionDescriptor(repository.primaryRoot,{sessionId:tuple.sessionId,descriptorSha256:tuple.descriptorSha256,ownerNonce:loaded.ownerNonce});
  const step = runOrphanSessionAuthorityMemberStep({repository,target:{sessionId:tuple.sessionId,descriptorSha256:tuple.descriptorSha256},
    codePrefix:'COR-ORPHAN-RELEASE',rerun:'routine-repair.mjs run heal',
    recheck:() => {
      const current = observeSessionCleanupState(rootDir);
      if (!continuityAuthorityEqual(current.sessionCleanup,tuple) || current.stateSha256 !== observed.stateSha256 || current.revision !== observed.revision)
        fail('COR-ORPHAN-RELEASE-CAS','State changed since the owner-route orphan was observed');
    },
    releaseBinding:() => {
      const released = releaseOnboardingSessionCleanupInternal({rootDir,expectedStateSha256:observed.stateSha256,expectedRevision:observed.revision,sessionCleanup:tuple});
      if (released.status !== 'released' || released.sessionCleanup !== null) fail('COR-ORPHAN-RELEASE-READBACK','the owner-route binding release did not read back as released');
    }});
  if (observeSessionCleanupState(rootDir).sessionCleanup !== null) fail('COR-ORPHAN-RELEASE-READBACK','the owner-route binding is still held after the release');
  return {status:'released',sessionId:tuple.sessionId,descriptorRetired:loaded !== null,member:step.member,registry:step.registry};
}

/**
 * C23 (Codex greenfield F25): every owner-route call starts its own controller-<random> descriptor, and nothing removed it after the call, so the closing cleanup receipt
 * counted each one as another session (closed-local refused CLOSE-CLEANUP) and the onboarding steps that need an empty listing stayed shut. Retires exactly those descriptors: an owner-route
 * invocation record names it, the State does not hold it as a binding, and its process is proven dead or is the caller that just released it (finishedSessionId). Everything else
 * stays listed. Never throws: a descriptor it could not retire stays visible to the receipt, which then says so.
 */
export function retireFinishedContinuityOwnerRouteDescriptors({ rootDir, finishedSessionId = null } = {}) {
  const retired = [];
  try {
    const repository = continuityAuthorityRepository(inspectSignedDescriptorCustodyRepository(rootDir));
    const held = observeSessionCleanupState(rootDir).sessionCleanup?.sessionId ?? null;
    for (const { sessionId, descriptorSha256 } of listActiveSessionDescriptors(repository.primaryRoot)) {
      if (!/^controller-[a-f0-9]{24}$/u.test(sessionId) || sessionId === held) continue;
      const invocation = inspectSourceOwnedContinuityOwnerRouteInvocation({rootDir:repository.primaryRoot,sessionId});
      if (invocation.status !== 'found' || (invocation.ownerStatus !== 'dead' && sessionId !== finishedSessionId)) continue;
      try {
        const {ownerNonce} = loadSessionDescriptor(repository.primaryRoot,sessionId,{expectedDescriptorSha256:descriptorSha256});
        retireSessionDescriptor(repository.primaryRoot,{sessionId,descriptorSha256,ownerNonce});
        retired.push(sessionId);
      } catch { /* stays listed, so the receipt names it */ }
    }
    return {status:'swept',retired};
  } catch (error) { return {status:'unverifiable',retired,reason:String(error?.code ?? error?.message ?? error).slice(0,200)}; }
}

export function readSourceOwnedOnboardingContinuityCompanionContext({repository,entry}) {
  const handle=continuityCompanionContextScope.getStore();
  if (!handle) return null;
  continuityCompanionCurrent(continuityCompanionContexts.get(handle),{repository,entry});
  return handle;
}

export function isOwnedOnboardingContinuityCompanionContextHandle(contextHandle,{repository,entry}) {
  try {
    continuityCompanionCurrent(continuityCompanionContexts.get(contextHandle),{repository,entry});
    return true;
  } catch { return false; }
}

export function bindOnboardingContinuityStateWriterLockWitness({repository,contextHandle,boundary,dir,lock}) {
  const value = contextHandle && continuityCompanionContexts.get(contextHandle);
  if (!value || value.entry !== 'approve-plan' || continuityCompanionContextScope.getStore() !== contextHandle
      || value.operation.companionExecuting !== true || !boundary || typeof boundary !== 'object')
    fail('SDC-AUTHORITY-UNAVAILABLE','owned approval State lock context required');
  continuityCompanionCurrent(value,{repository,entry:'approve-plan'});
  if (continuityCompanionStateWriterLockWitnesses.has(contextHandle))
    fail('SDC-AUTHORITY-CAS','approval State lock witness already bound');
  if (resolve(dir) !== repository.primaryRoot)
    fail('SDC-AUTHORITY-CAS','approval State lock root changed');
  const observed = observeSessionCleanupState(repository.primaryRoot);
  const lockFact = inspectOwnedContinuityStateWriterLock({dir:repository.primaryRoot,lock});
  if (!lockFact || lockFact.path !== `${observed.path}.lock`)
    fail('SDC-AUTHORITY-CAS','actual approval State lock unavailable');
  const witness = Object.freeze({contextHandle,repository:structuredClone(repository),boundary,lock,lockFact});
  continuityCompanionStateWriterLockWitnesses.set(contextHandle,witness);
  controlledContinuityApplyLockFault(witness);
  return witness;
}

export function assertOnboardingContinuityStateWriterLockWitness(witness) {
  const value=witness?.contextHandle&&continuityCompanionContexts.get(witness.contextHandle);
  if(!witness||!value||value.entry!=='approve-plan'
      ||continuityCompanionStateWriterLockWitnesses.get(witness.contextHandle)!==witness
      ||continuityCompanionContextScope.getStore()!==witness.contextHandle
      ||value.operation.companionExecuting!==true||!witness.boundary
      ||!continuityAuthorityEqual(value.operation.data.repository,witness.repository))
    fail('SDC-AUTHORITY-CAS','unowned approval State lock assertion');
  continuityCompanionCurrent(value,{repository:witness.repository,entry:'approve-plan'});
  // The existing observer checks the original lock image and unresolved siblings.
  // It returns no authority or snapshot across this read-only assertion boundary.
  continuityAuthoritySnapshot(witness.repository);
}

export function clearOnboardingContinuityStateWriterLockWitness(witness) {
  if (!witness || continuityCompanionStateWriterLockWitnesses.get(witness.contextHandle) !== witness)
    fail('SDC-AUTHORITY-CAS','unowned approval State lock witness cleanup');
  continuityCompanionStateWriterLockWitnesses.delete(witness.contextHandle);
}

export function readSourceOwnedOnboardingAfkAdmission({admissionHandle}) {
  const row=continuityAfkAdmissions.get(admissionHandle);
  continuityAfkCurrent(row);
  return Object.freeze({repository:row.data.repository,kind:row.kind,activationId:row.activationId,
    input:structuredClone(row.input),stateDisposition:row.stateDisposition});
}

export function readSourceOwnedOnboardingAfkProjectionForState({repository,entry}) {
  const contextHandle=continuityCompanionContextScope.getStore();
  const context=contextHandle&&continuityCompanionContexts.get(contextHandle);
  if(!context||entry!=='afk-project'||context.entry!=='afk-project'
      ||!continuityAuthorityEqual(context.operation.data.repository,repository)) return null;
  continuityCompanionCurrent(context,{repository,entry});
  const row=continuityAfkAdmissionByOperation.get(context.operation);
  if(!row||row.phase!=='projecting'||row.projectionRead||row.projectionContextHandle&&row.projectionContextHandle!==contextHandle
      ||continuityAfkProjectionForState.get(context.operation)!==row)
    fail('SDC-AUTHORITY-CAS','AFK projection is not in its private settlement scope');
  continuityAfkCurrent(row);
  row.projectionRead=true; row.projectionContextHandle=contextHandle;
  return Object.freeze(structuredClone(row.projection));
}

export function settleSourceOwnedOnboardingAfkProjection({admissionHandle}) {
  const row=continuityAfkAdmissions.get(admissionHandle);
  try {
    continuityAfkCurrent(row);
    if(row.phase!=='prepared'&&row.phase!=='host-settled')
      fail('SDC-AUTHORITY-CAS','AFK projection settlement phase changed');
    const selector=readSourceOwnedAfkProjectionSettlementSelector({admissionHandle});
    if(!selector||!continuityAuthorityEqual(selector.repository,row.data.repository)
        ||selector.activationId!==row.activationId||! /^[a-f0-9]{64}$/u.test(selector.ledgerHeadSha256??''))
      fail('SDC-AUTHORITY-CAS','AFK actual ledger settlement selector unavailable');
    const projection=readSourceOwnedAfkProjectionSettlement(selector);
    if(!projection||!exactKeys(projection,new Set(['schema','activationId','status','ledgerSequence','ledgerHeadSha256','privateRefOid','updatedAt']))
        ||projection.schema!=='pipeline.afk-projection.v1'||projection.activationId!==row.activationId
        ||projection.ledgerHeadSha256!==selector.ledgerHeadSha256)
      fail('SDC-AUTHORITY-CAS','AFK actual ledger projection unavailable');
    row.projection=Object.freeze(structuredClone(projection)); row.phase='projecting'; row.projectionRead=false;
    continuityAfkProjectionForState.set(row.operation,row);
    row.stateAttempted=true;
    const result=continuityExecuteCompanionOperation(row.data,row.port,{operationHandle:row.operationHandle,
      executionHandle:row.executionHandle,expectedMemberRef:row.operation.expectedMemberRef,
      expectedStateSha256:row.expectedStateSha256,entry:'afk-project',argv:['afk-project',
        '--activation-id',row.activationId,'--ledger-head-sha256',selector.ledgerHeadSha256]});
    if(result?.status==='completed'&&result.entry==='afk-project'&&result.exitCode===0
        &&result.statePreimage?.sha256===row.expectedStateSha256&&result.statePostimage?.sha256
        &&result.memberRef?.path) {
      row.statePostimage=structuredClone(result.statePostimage);
      row.stateMemberRef=structuredClone(result.memberRef);
      row.stateDisposition='committed';
    }
    if(result?.status!=='completed') {
      try { continuityAfkCurrent(row); } catch {}
      return Object.freeze({status:'unavailable',code:['SDC-AUTHORITY-UNAVAILABLE','SDC-AUTHORITY-CAS','SDC-AUTHORITY-HELD','SDC-PRIVATE-PATH','SDC-LOCK-HELD'].includes(result?.code)?result.code:'SDC-AUTHORITY-HELD',
        attempted:row.stateAttempted,stateDisposition:row.stateDisposition});
    }
    if(!row.projectionRead) fail('SDC-AUTHORITY-CAS','AFK State projection was not consumed');
    return result;
  } catch(error) {
    return Object.freeze({status:'unavailable',code:['SDC-AUTHORITY-UNAVAILABLE','SDC-AUTHORITY-CAS','SDC-AUTHORITY-HELD','SDC-PRIVATE-PATH','SDC-LOCK-HELD'].includes(error?.code)?error.code:'SDC-AUTHORITY-CAS',
      attempted:row?.stateAttempted===true,stateDisposition:row?.stateDisposition??'indeterminate'});
  } finally {
    if(row) {
      continuityAfkProjectionForState.delete(row.operation);
      row.projection=null; row.phase='settled';
    }
  }
}

// Synthetic controlled-method preparation uses the real ordinary producers.
// The returned observation is not authority: only this module retains its brand.
export const continuityMethodPreparations=new WeakMap();

export const continuityMethodPreparationRoots=new Map();

export const CONTINUITY_METHOD_ANCHOR='unit-descriptor-custody';

export function continuityMethodRoot(rootDir) {
  const root=resolve(rootDir);
  const st=lstatSync(root);
  if (realpathSync(root)!==root || !st.isDirectory() || st.isSymbolicLink()
      || (typeof process.getuid==='function'&&st.uid!==process.getuid()))
    fail('SDC-ROOT','controlled continuity physical root required');
  return inspectSignedDescriptorCustodyRepository(root);
}

// Fixed controlled-method controls. Production requests and authority gates are unchanged.
export const controlledContinuityExercisePorts=new WeakMap();

export const controlledContinuityExerciseScope=new AsyncLocalStorage();

export const controlledContinuityLockCases=new Set(['APLOCK003','APLOCK004','APLOCK005','APLOCK006','APLOCK007','APLOCK008']);

export function controlledContinuityCurrent(value) {
  if(!value||value.closed||controlledContinuityExercisePorts.get(value.port)!==value
      ||controlledContinuityExerciseScope.getStore()!==value
      ||continuityAuthorityPorts.get(value.producerPort)!==value.data
      ||continuityAuthorityOperations.get(value.request.operationHandle)!==value.operation
      ||continuityAuthorityExecutions.get(value.request.executionHandle)?.operation!==value.operation
      ||value.operation.data!==value.data||value.operation.executionHandle!==value.request.executionHandle
      ||value.operation.requesterHandle!==value.origin.requesterHandle||value.operation.legacy
      ||value.operation.phase!=='armed')
    fail('SDC-AUTHORITY-CAS','controlled continuity private lifetime changed');
  controlledAfkExerciseOrigin(value);
  if(!continuityAuthorityEqual(value.controlModules,ocControlCallbacks.continuity()))
    fail('SDC-AUTHORITY-CAS','controlled continuity source context changed');
  return value;
}

function controlledContinuityImage(value,path) {
  const repository=value.repository;
  const rel=relative(repository.primaryRoot,path);
  if(isAbsolute(rel)||rel.split(sep).some(part=>part==='..'||part==='.')||!rel)
    fail('SDC-PRIVATE-PATH','controlled continuity image outside root');
  let cursor=repository.primaryRoot;
  for(const part of rel.split(sep)){
    cursor=join(cursor,part);
    try{if(lstatSync(cursor).isSymbolicLink())fail('SDC-PRIVATE-PATH','controlled continuity image alias');}
    catch(error){if(error?.code==='ENOENT')return null;throw error;}
  }
  const before=lstatSync(path);
  const identity=stat=>({dev:String(stat.dev),ino:String(stat.ino),mode:stat.mode,nlink:stat.nlink});
  const safe=stat=>{if(!stat.isFile()||stat.isSymbolicLink()||stat.uid!==process.getuid()
      ||stat.size>1048576)fail('SDC-PRIVATE-PATH','controlled continuity image unsafe');};
  safe(before);const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);
  let bytes;
  try{
    const opened=fstatSync(fd);safe(opened);bytes=readFileSync(fd);
    if(!continuityAuthorityEqual(identity(before),identity(opened)))
      fail('SDC-AUTHORITY-CAS','controlled continuity image replaced');
  }finally{closeSync(fd);}
  const after=lstatSync(path);safe(after);
  if(!continuityAuthorityEqual(identity(before),identity(after))||bytes.length!==after.size
      ||sha256(bytes)!==sha256(readFileSync(path)))
    fail('SDC-AUTHORITY-CAS','controlled continuity image raced');
  return {path:rel.split(sep).join('/'),sha256:sha256(bytes),size:bytes.length,identity:identity(after)};
}

export function controlledContinuityImages(value) {
  if(!value.targetPath)return null;
  return {target:controlledContinuityImage(value,value.targetPath),
    auxiliary:value.auxiliaryPath?controlledContinuityImage(value,value.auxiliaryPath):null};
}

function controlledContinuityOpenCaptured(value,path,image) {
  if(!image||!continuityAuthorityEqual(controlledContinuityImage(value,path),image))
    fail('SDC-AUTHORITY-CAS','controlled continuity captured image changed');
  const fd=openSync(path,constants.O_RDWR|constants.O_NOFOLLOW),stat=fstatSync(fd);
  if(String(stat.dev)!==image.identity.dev||String(stat.ino)!==image.identity.ino
      ||stat.mode!==image.identity.mode||stat.nlink!==image.identity.nlink
      ||stat.uid!==process.getuid()||sha256(readFileSync(fd))!==image.sha256){
    closeSync(fd);fail('SDC-AUTHORITY-CAS','controlled continuity captured inode changed');
  }
  return fd;
}

function controlledContinuityApplyLockFault(witness) {
  const value=controlledContinuityExerciseScope.getStore();
  if(!value||!controlledContinuityLockCases.has(value.caseId))return;
  controlledContinuityCurrent(value);
  const context=continuityCompanionContexts.get(witness.contextHandle);
  if(value.stage!==null||!value.claimed||!context||context.operation!==value.operation
      ||context.executionHandle!==value.request.executionHandle||context.entry!=='approve-plan'
      ||continuityCompanionContextScope.getStore()!==witness.contextHandle
      ||continuityCompanionStateWriterLockWitnesses.get(witness.contextHandle)!==witness
      ||value.operation.companionExecuting!==true
      ||!continuityAuthorityEqual(witness.repository,value.repository)
      ||!continuityAuthorityEqual(inspectOwnedContinuityStateWriterLock({dir:value.repository.primaryRoot,
        lock:witness.lock}),witness.lockFact))
    fail('SDC-AUTHORITY-CAS','controlled approval witness capture changed');
  value.targetPath=witness.lockFact.path;
  if(value.targetPath!==statePathForMethod(value.repository.primaryRoot)+'.lock')
    fail('SDC-AUTHORITY-CAS','controlled approval lock target changed');
  value.auxiliaryPath=value.caseId==='APLOCK008'
    ?statePathForMethod(value.repository.primaryRoot)+'.tmp.controlled-APLOCK008'
    :['APLOCK003','APLOCK005'].includes(value.caseId)?value.targetPath+'.controlled-'+value.caseId:null;
  value.before=controlledContinuityImages(value);
  if(value.before.auxiliary!==null)fail('SDC-AUTHORITY-CAS','controlled approval fault sibling occupied');
  const image=value.before.target,bytes=readFileSync(value.targetPath);
  if(image?.sha256!==witness.lockFact.bytesSha256||image.size!==witness.lockFact.size
      ||sha256(bytes)!==image.sha256||image.identity.nlink!==1)
    fail('SDC-AUTHORITY-CAS','controlled approval original lock bytes changed');
  value.stage='after-source-lock-witness-capture';
  if(value.caseId==='APLOCK003'){
    const fd=openSync(value.auxiliaryPath,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
    try{writeFileSync(fd,bytes);fsyncSync(fd);}finally{closeSync(fd);}
    if(!continuityAuthorityEqual(controlledContinuityImage(value,value.targetPath),image))
      fail('SDC-AUTHORITY-CAS','controlled approval replacement predecessor raced');
    const replacement=controlledContinuityImage(value,value.auxiliaryPath);
    if(replacement.sha256!==image.sha256||replacement.identity.nlink!==1
        ||replacement.identity.ino===image.identity.ino)
      fail('SDC-AUTHORITY-CAS','controlled approval replacement not distinct');
    renameSync(value.auxiliaryPath,value.targetPath);
  }else if(value.caseId==='APLOCK005'){
    linkSync(value.targetPath,value.auxiliaryPath);
    const target=controlledContinuityImage(value,value.targetPath),alias=controlledContinuityImage(value,value.auxiliaryPath);
    if(target.identity.nlink!==2||alias.identity.nlink!==2||target.identity.ino!==image.identity.ino
        ||alias.identity.ino!==image.identity.ino||target.identity.dev!==alias.identity.dev
        ||target.sha256!==image.sha256||alias.sha256!==image.sha256)
      fail('SDC-AUTHORITY-CAS','controlled approval hardlink capture changed');
  }else if(value.caseId==='APLOCK008'){
    const fd=openSync(value.auxiliaryPath,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
    try{writeFileSync(fd,Buffer.from('controlled unresolved State temporary\n'));fsyncSync(fd);}finally{closeSync(fd);}
  }else{
    const fd=controlledContinuityOpenCaptured(value,value.targetPath,image);
    try{
      if(value.caseId==='APLOCK004')fchmodSync(fd,0o620);
      else{
        const record=JSON.parse(bytes.toString('utf8'));
        if(value.caseId==='APLOCK006'){
          if(typeof record.ownerNonce!=='string'||record.ownerNonce.length===0)
            fail('SDC-AUTHORITY-CAS','controlled approval original nonce absent');
          record.ownerNonce=(record.ownerNonce[0]==='0'?'1':'0')+record.ownerNonce.slice(1);
        }else record.controlledUnknownField=true;
        const output=Buffer.from(JSON.stringify(record)+'\n');
        ftruncateSync(fd,0);
        let offset=0;
        while(offset<output.length){
          const written=writeSync(fd,output,offset,output.length-offset,offset);
          if(written<1)fail('SDC-AUTHORITY-UNAVAILABLE','controlled approval fault write incomplete');
          offset+=written;
        }
      }
      fsyncSync(fd);
    }finally{closeSync(fd);}
  }
  const dirFd=openSync(dirname(value.targetPath),constants.O_RDONLY);
  try{fsyncSync(dirFd);}finally{closeSync(dirFd);}
  value.afterFault=controlledContinuityImages(value);
}
