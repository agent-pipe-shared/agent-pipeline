#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
// pipeline-state.mjs -- sanctioned writer for .claude/pipeline-state.json (schema pipeline.state.v0).

import { closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync, writeSync } from "node:fs";
import { createAcceptedDeliveryContractEnvelope } from "../lib/critic-accepted-contract.mjs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";
import { createDesignApprovalBinding, createDesignApprovalRequest } from "../lib/design-approval-binding.mjs";
import { inspectDesignDecisionBindingsDraft, inspectApprovedDesignDecisionBindings, readApprovedDesignDecisionBindingsHandle } from "../lib/design-decision-bindings.mjs";
import { canonical as canonicalDesignApproval } from "../lib/po-approval-proof.mjs";
import { fileURLToPath } from "node:url";
import { validateContinuityState } from "../lib/continuity-state.mjs";
import { validatePoGateProfileForRepository } from "../lib/po-gate-authority.mjs";
import { inspectArchitectureMaterializationTargets, architectureCommitStep, materializeArchitectureDesign as materializeArchitectureDesignSource } from "../lib/architecture-design.mjs";
import { publishRuntimeNextAction as publishRuntimeNextActionSource } from "../lib/runtime-handover-projection.mjs";
import { derivePlanLifecycle, sha256CanonicalJson } from "../lib/plan-spec-state-v2.mjs";
import { withWriterCommitCapability } from "../lib/writer-commit-capability.mjs";
import { clearGateEstimateForMutation } from "../lib/gate-estimate.mjs";
import { NEUTRAL_STATE, validatePortablePipelineState } from "../lib/project-authority.mjs";
import { inspectSignedDescriptorCustodyRepository } from "../lib/worktree-lifecycle.mjs";
import { withSessionAuthorityBoundary, isActiveSourceOwnedSessionAuthorityBoundary, executeSourceOwnedSessionAuthorityStateWrite, executeSourceOwnedSessionAuthorityCompanionWrite, executeSourceOwnedRetiredSessionAuthorityCloseWrite } from "../lib/session-authority-registry.mjs";
import { criticalProofWaiverFor } from "../lib/critical-human-proof-policy.mjs";
import { requireAttendedChatGateConfirmation, runRegisteredAttendedChatGateConfirmation } from "../lib/chat-gate-ceremony.mjs";
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { KickoffError as OnboardingContinuityKickoffError, readSourceOwnedOnboardingContinuityCompanionContext, isOwnedOnboardingContinuityCompanionContextHandle, bindOnboardingContinuityStateWriterLockWitness, assertOnboardingContinuityStateWriterLockWitness, clearOnboardingContinuityStateWriterLockWitness, nextActionSection, readSourceOwnedOnboardingAfkProjectionForState, observeSourceOwnedControlledMethodAfkStateRename, syncStateMdNextAction } from "../lib/onboarding-continuity.mjs";
import { SCHEMA_ID, canonicalJson, isBlank, parseExactFlags, projectDir, readState, statePath } from "../lib/pipeline-state-core.mjs";
import { acceptedContractFile, checkPoGateAuthority, physicalRebindFile, sha256Bytes } from "../lib/pipeline-state-accepted-contract-core.mjs";
import { SHA256_RE, defaultGitCandidate, defaultGitHead, designWorkflowGitCandidate, readDesignApprovalInputs, readPhysicalScratchJson } from "../lib/pipeline-state-plan-approval-core.mjs";
import { claimStateAuthorityOwner } from "../lib/pipeline-state-authority-owner-slot.mjs";
import { getOwnedStateAuthorityCompanionContextHandle, isOwnedStateAuthorityCompanionWriteHandle, isStateAuthorityEntry, isStateCompanionEntry, isStateCompanionResultSelectedOnlyEntry, isStateDirectWithoutOwningContextEntry, observeStateAuthorityCompanionWriteTerminal, openStateAuthorityOwnerPort, refuseWhileStateOperationInFlight, stateAuthorityEntryFor, stateAuthorityFailure, stateCataloguePresent, stateCompanionImage, statePushEqual } from "../lib/pipeline-state-authority-core.mjs";
import { hardenWindowsPrivateFile } from "../lib/windows-private-state.mjs";
import { LEGACY_WRITER_LOCK_TOKEN, LOCK_TOKEN_RE, acquireContinuityLock, continuityLockPath, inspectOwnedContinuityStateWriterLock, parseLockRecord, replaceFdContents, safeUnlink, stateDirectory, syncDirectory } from "../lib/pipeline-state-authority-lock-core.mjs";
import { CONTINUITY_SUBCOMMANDS, PIPELINE_STATE_COMMANDS, PUBLICATION_SUBCOMMANDS, exactObjectKeys, psFacadeOps, readStateRaw } from "./pipeline-state-c34-1.mjs";
import { assertContinuityLockOwned, sameJson, statePhaseProjectionMarker, syncStatePhaseMarker } from "./pipeline-state-c34-2.mjs";
import { parseAllowedOptionalFlags, parseFlags, runContinuityCommand, runPublicationCommand } from "./pipeline-state-c34-4.mjs";
import { runLegacyAdoptionCommand, runResultRebindCommand } from "./pipeline-state-c34-5.mjs";
import { parseResultRetireApply, resultBootstrapPath, runResultCaseMigrationCommand, runResultRetireCommand } from "./pipeline-state-c34-6.mjs";
import { AUTHORITY_REVISION_SUBCOMMANDS, observeCanonicalResultBootstrap, runAuthorityRevisionCommand, sameBootstrapResultPreimage } from "./pipeline-state-c34-7.mjs";
import { parseResultBootstrapApply, resultBootstrapPlanIsReadOnlyPending, resultBootstrapPrivatePaths, runResultBootstrapCommand, runResultCloseCommand } from "./pipeline-state-c34-8.mjs";
import { FEATURE_PACKAGE_READ_SUBCOMMANDS } from "./pipeline-state-c34-9.mjs";
import { FEATURE_PACKAGE_REBIND_MUTABLE_SUBCOMMAND, runFeaturePackageRebindMutableCommand, runPoAuthorityAcknowledgeCommand, runPoAuthorityDecisionCommand, runPoAuthorityRebindCommand } from "./pipeline-state-c34-10.mjs";
import { FEATURE_PACKAGE_WRITE_SUBCOMMANDS, runFeaturePackageReadCommand, runFeaturePackageWriteCommand } from "./pipeline-state-c34-11.mjs";
import { designApprovalRequestIsSuperseded, enrollmentJournal, runClosedEvidenceRepinCommand, runClosedEvidenceRestoreCommand } from "./pipeline-state-c34-12.mjs";
import { STATE_AUTHORITY_OWNER_CLAIM_WHY, WRITER_COMMIT_COMMANDS, authorityRefusalFrames, criticFallbackAckForPresentation, handleStateVerb_0, handleStateVerb_2, handleStateVerb_24, handleStateVerb_3, handleStateVerb_4, handleStateVerb_6, handleStateVerb_7, handleStateVerb_8, runEnrollmentRetirement, writeAuthorityTrace } from "./pipeline-state-c34-13.mjs";
import { authorityRepairCommands, ignoredLockfileWarning, handleStateVerb_10, handleStateVerb_11, handleStateVerb_12, handleStateVerb_25, handleStateVerb_26, handleStateVerb_5, handleStateVerb_9 } from "./pipeline-state-c34-14.mjs";
import { handleStateVerb_13, handleStateVerb_14, handleStateVerb_15, handleStateVerb_16, handleStateVerb_17, handleStateVerb_18, handleStateVerb_19, handleStateVerb_20, handleStateVerb_21, handleStateVerb_27, handleStateVerb_28, handleStateVerb_30, handleStateVerb_32 } from "./pipeline-state-c34-15.mjs";
import { handleStateVerb_22, handleStateVerb_23, handleStateVerb_29, handleStateVerb_31, handleStateVerb_33, handleStateVerb_34, handleStateVerb_37, handleStateVerb_38, handleStateVerb_39, handleStateVerb_40 } from "./pipeline-state-c34-16.mjs";
export { ARCHITECTURE_IMPACT_VALUES, RECOVERY_BRIDGE_DECISION_SCHEMA, RECOVERY_BRIDGE_ISSUANCE_CUTOFF, recoveryBridgeDecisionDigest, validateRecoveryBridgeDecision } from "./pipeline-state-c34-1.mjs";
export { statePhaseProjectionMarker } from "./pipeline-state-c34-2.mjs";
export { buildLateVerifyRecoveryAction, externalPathIsOutsideRoot } from "./pipeline-state-c34-4.mjs";
export { resolvePoRebindRunner } from "./pipeline-state-c34-5.mjs";
export { mergeAuthorityRevisionReceipt, reconcileSigningRoute } from "./pipeline-state-c34-7.mjs";
export { PO_ACK_APPLY_CONFIRMATION_TOKEN, diagnoseResultCloseBinding } from "./pipeline-state-c34-8.mjs";
export { criticalProofRefusalHint, defaultFeaturePackageReconcileApproval } from "./pipeline-state-c34-11.mjs";
export { PLAN_AUTHORITY_PRD_FRAMING_CODE, designApprovalRequestIsSuperseded, findPrdFramingPlaceholder, reconstructPlanApprovalBriefing } from "./pipeline-state-c34-12.mjs";
export { WRITER_COMMIT_COMMANDS, buildAuthorityTrace, syncPublicCurrentState } from "./pipeline-state-c34-13.mjs";
export { SCHEMA_ID, classifyVerifyCommand, projectDir, readState, statePath } from "../lib/pipeline-state-core.mjs";
export { checkPoGateAuthority, readAcceptedDeliveryContract } from "../lib/pipeline-state-accepted-contract-core.mjs";
export { isLateVerifyRecoveryLifecycle, observeCurrentPlanApprovalForCalibration } from "../lib/pipeline-state-plan-approval-core.mjs";
export { createStatePushChallengeAuthorityProducerPort, executeStateAuthorityCompanionWrite, executeStateAuthorityWrite, getOwnedStateAuthorityCompanionContextHandle, inspectOwnedStatePushTerminal, inspectOwnedStatePushWrite, inspectValidatedCalibrationSourceWitness, isOwnedStateAuthorityCompanionWriteHandle, isOwnedStateAuthorityWriteHandle, isOwnedStatePushChallengeAuthorityProducerPort, observeStateAuthorityCompanionWrite, observeStateAuthorityCompanionWriteTerminal, observeStateAuthorityWrite, observeStateAuthorityWriteTerminal } from "../lib/pipeline-state-authority-core.mjs";
export { CONTINUITY_LOCK_SCHEMA_ID, CONTINUITY_LOCK_STALE_MS, acquireContinuityLock, continuityLockPath, inspectOwnedContinuityStateWriterLock } from "../lib/pipeline-state-authority-lock-core.mjs";
export { CLOSED_EVIDENCE_REPAIR_SCHEMA } from "../lib/closed-evidence-repair.mjs";
const stateAuthorityOwnerClaim = (() => {
  try { return Object.freeze({ key: claimStateAuthorityOwner({ run }), refusal: null }); }
  catch (error) { return Object.freeze({ key: null, refusal: error }); }
})();
function stateAuthorityPort() {
  if (stateAuthorityOwnerClaim.key !== null) return openStateAuthorityOwnerPort(stateAuthorityOwnerClaim.key, { runStateSource, syncNextActionDocs, writeState });
  throw Object.assign(new Error("state-authority-owner-unregistered", { cause: stateAuthorityOwnerClaim.refusal }),
    { name: "StateAuthorityOwnerError", code: "PS-AUTHORITY-OWNER-UNREGISTERED", reason: "state-authority-owner-unregistered" });
}
function autoRegisterFeaturePackage(dir) {
  const script = fileURLToPath(new URL("./register-feature-package.mjs", import.meta.url));
  const run = spawnSync(process.execPath, [script, "--root", resolve(dir)], { cwd: resolve(dir), encoding: "utf8", shell: false, timeout: 120000, maxBuffer: 16 * 1024 * 1024 });
  let printed = null;
  try { printed = JSON.parse(String(run.stdout ?? "").trim()); } catch { printed = null; }
  if (!printed || typeof printed.status !== "string") {
    return { status: "unavailable", code: run.error?.code ?? `exit-${run.status}`, commitPaths: [],
      repair: `node ${script} --root ${resolve(dir)} (then commit the commitPaths it prints)` };
  }
  const commitPaths = Array.isArray(printed.commitPaths) ? printed.commitPaths.filter((path) => typeof path === "string") : [];
  return { status: printed.status, code: printed.code ?? null, manifestPath: printed.manifestPath ?? null, commitPaths,
    ...(printed.status === "refused" ? { repair: `node ${script} --root ${resolve(dir)} names the missing artifact or conflict (${printed.code ?? "FPR"})` } : {}) };
}
function writeState(dir, state, expectedState, options = {}) {
  const frame = stateAuthorityPort().current();
  if(frame?.deferredCompanion && !frame.validatingCompanion) {
    if(!frame.sourceDefaults || options.reuseLock || options.afterCommit) return {ok:false,committed:false,code:"SDC-AUTHORITY-UNAVAILABLE"};
    return withSessionAuthorityBoundary({repository:frame.repository},boundary=>{
      if(!stateCataloguePresent(frame.repository)) stateAuthorityFailure("SDC-AUTHORITY-CAS","companion-catalogue-disappeared");
      const previousBoundary=frame.boundary;frame.boundary=boundary;frame.validatingCompanion=true;
      try { return writeState(dir,state,expectedState,options); }
      finally { frame.validatingCompanion=false;frame.boundary=previousBoundary; }
    });
  }
  if ((frame?.cataloguePresent || frame?.entry === "state.set-phase-with-calibration")
    && !frame.executingWrite && !frame.executingCompanion && !frame.validatingCompanion) {
    const entry = frame.push ? `state.approve-push.${frame.push.effect}` : frame.entry;
    if (!entry || !frame.sourceDefaults || options.reuseLock
      || (options.afterValidation && entry !== "state.set-phase-with-calibration") || options.afterCommit) {
      return {ok:false,committed:false,code:"SDC-AUTHORITY-UNAVAILABLE"};
    }
    const publish = boundary => {
      const previousBoundary=frame.boundary;frame.boundary=boundary;
      try {
        const handle=stateAuthorityPort().mintWrite(frame,entry,dir,state,expectedState,options);
        return executeSourceOwnedSessionAuthorityStateWrite({boundary,stateWriteHandle:handle});
      } finally { frame.boundary=previousBoundary; }
    };
    return frame.push ? withSessionAuthorityBoundary({repository:frame.repository},publish) : publish(frame.boundary);
  }
  const reusedLock = options.reuseLock;
  const lock = reusedLock ?? acquireContinuityLock(dir, LEGACY_WRITER_LOCK_TOKEN,
    frame?.entry === "state.set-phase-with-calibration" ? {ownerPid:process.pid} : {});
  if (!lock.ok) return { ok: false, committed: false, code: lock.code };
  let stateLockWitness = null;
  let externalMutation = false;
  try {
    if (frame?.deferredCompanion && frame.validatingCompanion && frame.sub === "approve-plan" && !reusedLock) {
      stateLockWitness = bindOnboardingContinuityStateWriterLockWitness({
        repository: frame.repository, contextHandle: frame.approvalContextHandle, boundary: frame.boundary, dir, lock: Object.freeze(lock),
      });
      stateBoundContinuityReleaseWitnesses.set(lock,Object.freeze({dir,fact:stateLockWitness.lockFact}));
      assertOnboardingContinuityStateWriterLockWitness(stateLockWitness);
    }
    const observed = readState(dir);
    const observedBase = observed.status === "ok" ? observed.state : observed.status === "absent" ? { schema: SCHEMA_ID } : null;
    if (observedBase === null || JSON.stringify(observedBase) !== JSON.stringify(expectedState)) {
      return { ok: false, committed: false, code: "PS-STATE-STALE" };
    }
    let nextState = state;
    let transition;
    if (options.transition) {
      try {
        transition = options.transition(observedBase);
      } catch (err) {
        return { ok: false, committed: false, code: typeof err?.message === "string" && /^[A-Z][A-Z0-9-]{2,64}$/u.test(err.message) ? err.message : "PS-STATE-TRANSITION" };
      }
      if (!transition?.ok) return { ok: false, committed: false, code: transition?.code ?? "PS-STATE-TRANSITION" };
      nextState = transition.state;
    }
    if (options.beforeCommit) {
      let gate;
      try {
        gate = options.beforeCommit();
      } catch {
        return { ok: false, committed: false, code: "PS-BEFORE-COMMIT" };
      }
      if (!gate?.ok) return { ok: false, committed: false, code: gate?.code ?? "PS-BEFORE-COMMIT" };
    }
    if (statePath(dir) === join(dir, NEUTRAL_STATE)) {
      const portability = validatePortablePipelineState(nextState);
      if (!portability.ok) return { ok: false, committed: false, code: portability.code };
    }
    if (nextState.continuity !== undefined) {
      const valid = validateContinuityState(nextState.continuity, nextState.activeFeature?.id);
      const expectedRevision = expectedState.continuity?.revision;
      const revisionCurrent = expectedRevision === undefined
        || nextState.continuity.revision === expectedRevision;
      const revisionAdvancedOnce = options.allowContinuityAdvance === true
        && Number.isSafeInteger(expectedRevision)
        && nextState.continuity.revision === expectedRevision + 1;
      if (!valid.ok
        || (!revisionCurrent && !revisionAdvancedOnce)) {
        return { ok: false, committed: false, code: "PS-STATE-CONTINUITY" };
      }
    }
    let afterValidationRollback = null;
    const publishValidated = () => {
      if (options.afterValidation) {
        const sourceWitness = Object.freeze({});
        const sourceWrite = stateAuthorityPort().current()?.executingWrite;
        if (sourceWrite?.entry === "state.set-phase-with-calibration") {
          const postState = options.preserveGateEstimate === true ? nextState : clearGateEstimateForMutation(nextState);
          stateAuthorityPort().bindCalibrationWitness(sourceWitness, {
            sourceWrite, rootDir:dir, statePreSha256:sha256Bytes(sourceWrite.preBytes),
            statePostSha256:sha256Bytes(Buffer.from(`${JSON.stringify(postState, null, 2)}\n`)),
          });
        }
        let gate;
        try {
          gate = options.afterValidation({ state: clearGateEstimateForMutation(nextState), sourceWitness, lock });
        } catch {
          return { ok: false, committed: false, code: "PS-AFTER-VALIDATION" };
        } finally { stateAuthorityPort().dropCalibrationWitness(sourceWitness); }
        if (!gate?.ok) return {
          ok: false,
          committed: false,
          code: gate?.code ?? "PS-AFTER-VALIDATION",
          externalMutation: gate?.externalMutation === true,
        };
        externalMutation = gate.externalMutation === true;
        afterValidationRollback = typeof gate.rollback === "function" ? gate.rollback : null;
      }
      if (transition?.replay) {
        const replayed = stateAuthorityPort().current()?.executingWrite;
        if (replayed) replayed.sealedBytes = replayed.preBytes;
        return { ok: true, committed: true, code: "PS-STATE-REPLAY", replay: true, transition };
      }
      const handle = stateAuthorityPort().current()?.executingWrite;
      if (handle) {
        const postState = options.preserveGateEstimate === true ? nextState : clearGateEstimateForMutation(nextState);
        handle.sealedBytes = Buffer.from(`${JSON.stringify(postState, null, 2)}\n`);
      }
      const written = atomicWriteContinuityState(dir, nextState, lock, {
        preserveGateEstimate: options.preserveGateEstimate === true,
      });
      if (!written.ok && written.committed !== true) afterValidationRollback?.(); // all or nothing: what afterValidation published goes when the State write is refused before commit
      if (written.ok && options.requirePhysicalReadback === true) {
        const expectedPostimage = options.preserveGateEstimate === true
          ? nextState
          : clearGateEstimateForMutation(nextState);
        let readback;
        try { readback = (options.physicalReadback ?? readState)(dir); }
        catch { readback = null; }
        if (readback?.status !== "ok"
          || JSON.stringify(readback.state) !== JSON.stringify(expectedPostimage)) {
          const failed = { ok: false, committed: true, code: "PS-STATE-POSTIMAGE-READBACK" };
          return transition === undefined ? failed : { ...failed, transition };
        }
      }
      let afterCommit;
      if (written.ok && options.afterCommit) {
        try {
          afterCommit = options.afterCommit({
            state: options.preserveGateEstimate === true
              ? nextState
              : clearGateEstimateForMutation(nextState),
          });
        } catch (error) {
          afterCommit = {
            ok: false,
            status: "failed",
            code: typeof error?.code === "string" ? error.code : "PS-AFTER-COMMIT",
            privateCommitted: error?.committed === true,
          };
        }
        if (!afterCommit?.ok) {
          const failed = { ok: false, committed: true, code: afterCommit?.code ?? "PS-AFTER-COMMIT", afterCommit };
          return transition === undefined ? failed : { ...failed, transition };
        }
      }
      if (afterCommit !== undefined) written.afterCommit = afterCommit;
      const result = externalMutation && !written.ok ? { ...written, externalMutation: true } : written;
      return transition === undefined ? result : { ...result, transition };
    };
    if(frame?.deferredCompanion) return executeValidatedStateCompanion(frame,dir,nextState,options,publishValidated);
    return publishValidated();
  } finally {
    try {
      if (!reusedLock) releaseContinuityLock(lock);
    } finally {
      try {
        if (stateLockWitness) clearOnboardingContinuityStateWriterLockWitness(stateLockWitness);
      } finally { stateBoundContinuityReleaseWitnesses.delete(lock); }
    }
  }
}
function syncNextActionDocs(dir, state) {
  if(stateAuthorityPort().current()?.completedCompanionProjection === sha256CanonicalJson(state)) return;
  const projected = publishRuntimeNextAction({ rootDir: dir, state,
    sectionText: statePhaseProjectionMarker(state) + "\n\n" + nextActionSection(state) });
  if (projected.code !== "RUNTIME-HANDOVER-NON-GIT") return;
  try { syncStateMdNextAction(dir, state); } catch {}
  try { syncStatePhaseMarker(dir, state); } catch {}
}
const stateBoundContinuityReleaseWitnesses = new WeakMap();
function continuityLockReleaseWitnessMatches(lock,witness) {
  const current=inspectOwnedContinuityStateWriterLock({dir:witness.dir,lock});
  return current!==null&&sha256CanonicalJson(current)===sha256CanonicalJson(witness.fact);
}
export function releaseContinuityLock(lock) {
  if (!lock?.ok) return { ok: false, code: "PS-CONTINUITY-LOCK-OWNERSHIP" };
  const releaseWitness=stateBoundContinuityReleaseWitnesses.get(lock);
  if(releaseWitness&&!continuityLockReleaseWitnessMatches(lock,releaseWitness))
    return { ok: false, code: "PS-CONTINUITY-LOCK-OWNERSHIP" };
  let current;
  try {
    current = parseLockRecord(readFileSync(lock.path, "utf8"));
  } catch {
    return { ok: false, code: "PS-CONTINUITY-LOCK-OWNERSHIP" };
  }
  if (!current || current.token !== lock.token || current.ownerNonce !== lock.ownerNonce) {
    return { ok: false, code: "PS-CONTINUITY-LOCK-OWNERSHIP" };
  }
  try {
    if(releaseWitness&&!continuityLockReleaseWitnessMatches(lock,releaseWitness))
      return { ok: false, code: "PS-CONTINUITY-LOCK-OWNERSHIP" };
    unlinkSync(lock.path);
    return { ok: true, code: "PS-CONTINUITY-UNLOCKED" };
  } catch {
    return { ok: false, code: "PS-CONTINUITY-LOCK-IO" };
  }
}
export function retireDeadCalibrationContinuityLock({dir,ownerPid,sourceBoundary} = {}) {
  if (!isActiveSourceOwnedSessionAuthorityBoundary({boundary:sourceBoundary,rootDir:dir})) return false;
  const path = continuityLockPath(dir);
  let before;
  try { before = lstatSync(path); }
  catch (error) { return error?.code === "ENOENT"; }
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 || before.size > 4096) return false;
  let raw;
  try { raw = readFileSync(path,"utf8"); } catch { return false; }
  const record = parseLockRecord(raw);
  if (!record || record.token !== LEGACY_WRITER_LOCK_TOKEN
    || !Number.isSafeInteger(record.ownerPid) || record.ownerPid < 1
    || (ownerPid !== undefined && record.ownerPid !== ownerPid)) return false;
  try { process.kill(record.ownerPid,0); return false; }
  catch (error) { if (error?.code !== "ESRCH") return false; }
  try {
    const after = lstatSync(path);
    if (after.dev !== before.dev || after.ino !== before.ino || after.mode !== before.mode
      || after.nlink !== before.nlink || after.size !== before.size
      || readFileSync(path,"utf8") !== raw) return false;
    unlinkSync(path);
    return true;
  } catch { return false; }
}
function stateFileIsPrivate(harden, target) { try { return harden(target)?.status === "secure"; } catch { return false; } }
export function atomicWriteContinuityState(dir, state, lock, deps = {}) {
  const target = statePath(dir);
  const tmp = `${target}.tmp.${lock.ownerNonce}`;
  const stateToWrite = deps.preserveGateEstimate === true ? state : clearGateEstimateForMutation(state);
  const text = JSON.stringify(stateToWrite, null, 2) + "\n";
  stateAuthorityPort().sealCompanion("repository",relative(realpathSync(dir),target).split(sep).join("/"),Buffer.from(text));
  let fd;
  let renamed = false;
  try {
    if (!assertContinuityLockOwned(lock)) return { ok: false, code: "PS-CONTINUITY-LOCK-OWNERSHIP" };
    fd = openSync(tmp, "wx", 0o600);
    (deps.replaceStateFdContents ?? replaceFdContents)(fd, text);
    closeSync(fd);
    fd = undefined;
    if (!assertContinuityLockOwned(lock)) return { ok: false, code: "PS-CONTINUITY-LOCK-OWNERSHIP" };
    (deps.renameSync ?? renameSync)(tmp, target);
    renamed = true;
    // C72 W4-E3 (C59): the rename keeps the temporary file's inherited ACL, so on Windows the state file itself is hardened here and the write fails closed (committed, not secure) unless it is owner-only.
    if ((deps.statePlatform ?? process.platform) === "win32" && !stateFileIsPrivate(deps.hardenStateFile ?? hardenWindowsPrivateFile, target)) return { ok: false, committed: true, code: "PS-CONTINUITY-COMMITTED-PRIVATE-STATE-NOT-SECURE" };
    const frame=stateAuthorityPort().current();
    if(frame?.sub === "afk-project" && frame.sourceDefaults && frame.executingCompanion
        && !Object.hasOwn(deps,"renameSync") && !Object.hasOwn(deps,"replaceStateFdContents")
        && !Object.hasOwn(deps,"syncDirectory"))
      observeSourceOwnedControlledMethodAfkStateRename({rootDir:realpathSync(dir),target,lock,bytes:Buffer.from(text)});
    const synced = deps.syncDirectory?.(stateDirectory(dir)) ?? syncDirectory(stateDirectory(dir));
    if (!synced.ok) {
      return { ok: false, committed: true, code: "PS-CONTINUITY-COMMITTED-DURABILITY-UNKNOWN" };
    }
    return { ok: true, committed: true, code: "PS-CONTINUITY-WRITTEN", directorySyncSupported: synced.supported };
  } catch {
    try {
      if (readFileSync(target, "utf8") === text) {
        return { ok: false, committed: true, code: "PS-CONTINUITY-COMMITTED-DURABILITY-UNKNOWN" };
      }
    } catch { /* disposition remains unknown */ }
    return renamed
      ? { ok: false, committed: null, code: "PS-CONTINUITY-COMMIT-INDETERMINATE" }
      : { ok: false, committed: false, code: "PS-CONTINUITY-WRITE-IO" };
  } finally {
    if (fd !== undefined) closeSync(fd);
    if (!renamed) safeUnlink(tmp);
  }
}
function atomicAppendResultBootstrap(result, bytes, lock, deps = {}) {
  const tmp = `${result.absolute}.tmp.${lock.ownerNonce}`;
  let fd;
  try {
    const before = observeCanonicalResultBootstrap(result.root, result.path);
    if (!sameBootstrapResultPreimage(before, result)) return { ok: false, code: "PS-RESULT-BOOTSTRAP-RESULT-PATH" };
    fd = openSync(tmp, "wx", 0o600);
    (deps.replaceResultFdContents ?? replaceFdContents)(fd, bytes);
    fsyncSync(fd);
    closeSync(fd); fd = undefined;
    const rechecked = observeCanonicalResultBootstrap(result.root, result.path);
    if (!sameBootstrapResultPreimage(rechecked, result)) return { ok: false, code: "PS-RESULT-BOOTSTRAP-RESULT-RACE" };
    stateAuthorityPort().sealCompanion("repository",result.path,bytes);
    (deps.renameResultSync ?? renameSync)(tmp, result.absolute);
    const synced = deps.syncResultDirectory?.(result.parent) ?? syncDirectory(result.parent);
    const observed = physicalRebindFile(result.root, result.path);
    return synced.ok && observed !== null && observed.bytes.equals(bytes)
      ? { ok: true, code: "PS-RESULT-BOOTSTRAP-RESULT-WRITTEN" }
      : { ok: false, code: "PS-RESULT-BOOTSTRAP-RESULT-READBACK" };
  } catch { return { ok: false, code: "PS-RESULT-BOOTSTRAP-RESULT-IO" }; }
  finally { if (fd !== undefined) closeSync(fd); safeUnlink(tmp); }
}
function atomicRepairLegacyResult(result, oldBytes, newBytes, lock, deps = {}) {
  const tmp = `${result.absolute}.tmp.${lock.ownerNonce}`;
  let fd;
  try {
    const before = physicalRebindFile(result.root, result.path);
    if (before === null || !before.bytes.equals(oldBytes) || !sameJson(before.identity, result.identity))
      return { ok: false, code: "PS-RESULT-LEGACY-REPAIR-RACE" };
    fd = openSync(tmp, "wx", 0o600);
    (deps.replaceResultFdContents ?? replaceFdContents)(fd, newBytes);
    fsyncSync(fd); closeSync(fd); fd = undefined;
    const rechecked = physicalRebindFile(result.root, result.path);
    if (rechecked === null || !rechecked.bytes.equals(oldBytes) || !sameJson(rechecked.identity, result.identity))
      return { ok: false, code: "PS-RESULT-LEGACY-REPAIR-RACE" };
    stateAuthorityPort().sealCompanion("repository", result.path, newBytes);
    (deps.renameResultSync ?? renameSync)(tmp, result.absolute);
    const synced = deps.syncResultDirectory?.(result.parent) ?? syncDirectory(result.parent);
    const observed = physicalRebindFile(result.root, result.path);
    return synced.ok && observed !== null && observed.bytes.equals(newBytes)
      ? { ok: true } : { ok: false, code: "PS-RESULT-LEGACY-REPAIR-READBACK" };
  } catch { return { ok: false, code: "PS-RESULT-LEGACY-REPAIR-IO" }; }
  finally { if (fd !== undefined) closeSync(fd); safeUnlink(tmp); }
}
function persistAcceptedContractEnvelope({dir,path,sha256,envelope}) {
  let created = false, fd;
  try {
    const root = realpathSync(resolve(dir));
    if (path !== "specs/" + envelope.featureId + "/evidence/accepted-delivery-contract-" + sha256 + ".json") throw Error("capture path mismatch");
    const made = createAcceptedDeliveryContractEnvelope(Object.fromEntries(Object.entries(envelope).filter(([key])=>key !== "schema")));
    if (!made.ok || made.sha256 !== sha256) throw Error("capture digest mismatch");
    let cursor = root;
    for (const part of path.split("/").slice(0,-1)) {
      cursor = join(cursor,part);
      if (!existsSync(cursor)) mkdirSync(cursor,{mode:0o700});
      const stat = lstatSync(cursor);
      if (!stat.isDirectory() || stat.isSymbolicLink() || realpathSync(cursor) !== cursor) throw Error("unsafe capture parent");
    }
    const target = join(root,path), bytes = Buffer.from(canonicalDesignApproval(envelope));
    stateAuthorityPort().sealCompanion("repository",path,bytes);
    if (!existsSync(target)) {
      fd = openSync(target,"wx",0o444); created = true;
      writeFileSync(fd,bytes); fsyncSync(fd); closeSync(fd); fd = undefined;
      if (process.platform !== "win32") { const directory = openSync(dirname(target),"r"); try { fsyncSync(directory); } finally { closeSync(directory); } }
    }
    if (!acceptedContractFile(dir,path).equals(bytes)) throw Error("capture readback mismatch");
    return {ok:true,path,sha256,externalMutation:created};
  } catch (error) { if (process.env.PIPELINE_DEBUG_CAPTURE === "1") console.error("capture failure:", error); return {ok:false,code:"CAC-CAPTURE-READBACK",externalMutation:created}; }
  finally { if (fd !== undefined) closeSync(fd); }
}
function writeDesignWorkflowApprovalRequest(dir, request) {
  const root = realpathSync(resolve(dir));
  const scratch = join(root, "scratch");
  try {
    if (!existsSync(scratch)) mkdirSync(scratch, { mode: 0o700 });
    const directory = lstatSync(scratch);
    if (!directory.isDirectory() || directory.isSymbolicLink() || realpathSync(scratch) !== scratch) return { ok: false, code: "DWP-REQUEST-SCRATCH-UNSAFE" };
    const name = request.schema === "pipeline.design-approval-request.v1"
      ? `design-approval-request-${request.bindingSha256}.json`
      : `design-workflow-approval-request-${request.packageSha256}.json`;
    const target = join(scratch, name);
    const bytes = Buffer.from(`${JSON.stringify(request, null, 2)}\n`, "utf8");
    stateAuthorityPort().sealCompanion("repository",relative(root,target).split(sep).join("/"),bytes);
    if (existsSync(target)) {
      const stat = lstatSync(target);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || realpathSync(target) !== target
        || !readFileSync(target).equals(bytes)) {
        const superseded = stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1 && designApprovalRequestIsSuperseded(readFileSync(target), request);
        return { ok: false, code: "DWP-REQUEST-EXISTS-DRIFT", path: `scratch/${name}`, message: superseded
          ? `scratch/${name} is the request of an earlier present-plan for this same design at another commit: the request binds the commit it was presented at, and a commit since then changed it, so that copy is stale and is never overwritten. Repair: move or delete that one file (it is only a scratch copy of the request), then run the same command again, and make no further commit between that present-plan and the signature.`
          : `scratch/${name} already exists with different content or is not a plain single-link file; it is bound to this request digest and is never overwritten. Repair: move or delete that one file (it is only a scratch copy of the request), then run the same command again.` };
      }
      return { ok: true, path: `scratch/${name}`, replay: true };
    }
    let fd;
    try {
      fd = openSync(target, "wx", 0o600);
      let offset = 0;
      while (offset < bytes.length) offset += writeSync(fd, bytes, offset, bytes.length - offset);
      fsyncSync(fd);
      closeSync(fd); fd = undefined;
      if (!syncDirectory(scratch).ok || !lstatSync(target).isFile() || !readFileSync(target).equals(bytes)) {
        return { ok: false, code: "DWP-REQUEST-READBACK" };
      }
      return { ok: true, path: `scratch/${name}`, replay: false };
    } finally { if (fd !== undefined) closeSync(fd); }
  } catch { return { ok: false, code: "DWP-REQUEST-WRITE" }; }
}
function runStateSource(argv = process.argv.slice(2), deps = {}) {
  const [sub, ...rest] = argv, now = deps.now ?? (() => new Date().toISOString()), gitHead = deps.gitHead ?? defaultGitHead, gitCandidate = deps.gitCandidate ?? defaultGitCandidate;
  const poGateAuthority = deps.poGateAuthority ?? ((request) => checkPoGateAuthority(request, deps)); let dir = deps.dir ?? projectDir();
  if (sub === "inspect") for (let i = 0, seenRoot = false, seenFull = false; i < rest.length; i += 1) {
    if (rest[i] === "--full-output" && !seenFull) { seenFull = true; continue; }
    if (rest[i] === "--root" && !seenRoot && typeof rest[i + 1] === "string" && !isBlank(rest[i + 1]) && !rest[i + 1].startsWith("--")) { seenRoot = true; dir = resolve(rest[++i]); continue; }
    console.error(`Error: inspect accepts only optional --root <dir> and --full-output (invalid "${rest[i]}").`); return 2;
  }
  const flags = parseFlags(rest);
  if (sub === "retire-enrollment" || sub === "activate-enrollment") return runEnrollmentRetirement(sub, rest);
  if (sub === "inspect-enrollment-retirement") {
    const exact = parseExactFlags(rest, new Set(["root"]));
    if (!exact.ok || Object.keys(exact.value).length !== 1) return 2;
    try { console.log(JSON.stringify({ schema: "pipeline.enrollment-retirement-inspection.v1", journal: enrollmentJournal(resolve(exact.value.root)).value })); return 0; } catch { return 2; }
  }
  if (sub === "po-authority-rebind-plan" || sub === "po-authority-rebind-apply") {
    return runPoAuthorityRebindCommand(sub, rest, {
      ...deps,
      dir,
      now,
      poGateAuthority,
      poGateProfile: deps.poGateProfile ?? ((request) => validatePoGateProfileForRepository(request)),
    });
  }
  if (sub === "po-authority-acknowledge-plan" || sub === "po-authority-acknowledge-apply") {
    return runPoAuthorityAcknowledgeCommand(sub, rest, {
      ...deps,
      dir,
      now,
      poGateAuthority,
      poGateProfile: deps.poGateProfile ?? ((request) => validatePoGateProfileForRepository(request)),
    });
  }
  if (new Set(["po-authority-decision-plan", "po-authority-decision-select", "po-authority-decision-apply"]).has(sub)) {
    return runPoAuthorityDecisionCommand(sub, rest, {
      ...deps,
      dir,
      now,
      poGateAuthority,
      poGateProfile: deps.poGateProfile ?? ((request) => validatePoGateProfileForRepository(request)),
    });
  }
  if (sub === "continuity-adoption-plan" || sub === "continuity-adoption-apply") {
    return runLegacyAdoptionCommand(sub, flags, { ...deps, dir, now });
  }
  if (sub === "continuity-result-close-plan" || sub === "continuity-result-close-apply") {
    return runResultCloseCommand(sub, rest, { ...deps, dir, now });
  }
  if (sub === "continuity-result-bootstrap-plan" || sub === "continuity-result-bootstrap-apply") {
    return runResultBootstrapCommand(sub, rest, { ...deps, dir, now });
  }
  if (sub === "continuity-result-rebind-plan" || sub === "continuity-result-rebind-apply") {
    return runResultRebindCommand(sub, rest, { ...deps, dir, now });
  }
  if (sub === "continuity-result-retire-plan" || sub === "continuity-result-retire-apply") {
    return runResultRetireCommand(sub, rest, { ...deps, dir, now, gitCandidate });
  }
  if (sub === "continuity-result-case-migration-plan" || sub === "continuity-result-case-migration-apply") {
    return runResultCaseMigrationCommand(sub, rest, { ...deps, dir, now });
  }
  if (sub === "closed-evidence-restore-plan" || sub === "closed-evidence-restore-apply") {
    return runClosedEvidenceRestoreCommand(sub, rest, { ...deps, dir, now });
  }
  if (sub === "closed-evidence-repin-plan" || sub === "closed-evidence-repin-apply") {
    return runClosedEvidenceRepinCommand(sub, rest, { ...deps, dir, now });
  }
  if (AUTHORITY_REVISION_SUBCOMMANDS.has(sub)) {
    return runAuthorityRevisionCommand(sub, rest, { ...deps, dir, now, gitCandidate });
  }
  if (CONTINUITY_SUBCOMMANDS.has(sub)) return runContinuityCommand(sub, flags, { ...deps, dir, now });
  if (PUBLICATION_SUBCOMMANDS.has(sub)) return runPublicationCommand(sub, flags, { ...deps, dir, now });
  if (FEATURE_PACKAGE_READ_SUBCOMMANDS.has(sub)) return runFeaturePackageReadCommand(sub, rest);
  if (sub === FEATURE_PACKAGE_REBIND_MUTABLE_SUBCOMMAND) return runFeaturePackageRebindMutableCommand(rest);
  if (FEATURE_PACKAGE_WRITE_SUBCOMMANDS.has(sub)) return runFeaturePackageWriteCommand(sub, rest, { ...deps, dir, now });
  const existing = readState(dir);
  if (existing.status === "malformed") {
    console.error(`Error: existing state file is invalid (${existing.error}) -- aborting WITHOUT changes.`);
    console.error(`File: ${statePath(dir)}`);
    console.error(`Fix the file manually (or deliberately delete it) before pipeline-state.mjs writes again.`);
    return 2;
  }
  const base = existing.status === "ok" ? existing.state : { schema: SCHEMA_ID };
  const sCtx = { argv, deps, dir, now, gitHead, gitCandidate, poGateAuthority, sub, rest, flags, existing, base, getSourceBoundary: () => stateAuthorityPort().current()?.boundary, sealRetainedCompanion: (p, b) => stateAuthorityPort().sealCompanion("repository", p, b) };
  switch (sub) {
    case "afk-project": {
      const parsed=parseAllowedOptionalFlags(rest,new Set(["activation-id","ledger-head-sha256"]));
      const activationId=parsed.ok?parsed.value["activation-id"]:null;
      const ledgerHeadSha256=parsed.ok?parsed.value["ledger-head-sha256"]:null;
      const frame=stateAuthorityPort().current();
      if(!parsed.ok||Object.keys(parsed.value).length!==2||! /^[a-f0-9]{32}$/u.test(activationId??'')
          ||! /^[a-f0-9]{64}$/u.test(ledgerHeadSha256??'')||!frame||frame.sub!=="afk-project"
          ||!frame.boundary||!frame.sourceDefaults||!frame.executingCompanion)
        stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE","afk-projection-owning-state-context-required");
      const contextHandle=readSourceOwnedOnboardingContinuityCompanionContext({repository:frame.repository,entry:"afk-project"});
      if(!contextHandle||!isOwnedOnboardingContinuityCompanionContextHandle(contextHandle,{repository:frame.repository,entry:"afk-project"}))
        stateAuthorityFailure("SDC-AUTHORITY-CAS","afk-projection-owning-companion-changed");
      const projection=readSourceOwnedOnboardingAfkProjectionForState({repository:frame.repository,entry:"afk-project"});
      if(!projection||projection.schema!=="pipeline.afk-projection.v1"||projection.activationId!==activationId
          ||projection.ledgerHeadSha256!==ledgerHeadSha256
          ||!exactObjectKeys(projection,["schema","activationId","status","ledgerSequence","ledgerHeadSha256","privateRefOid","updatedAt"])
          ||!new Set(["active","complete"]).has(projection.status)||!Number.isSafeInteger(projection.ledgerSequence)
          ||projection.ledgerSequence<1||! /^[a-f0-9]{64}$/u.test(projection.ledgerHeadSha256)
          ||! /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/u.test(projection.privateRefOid)
          ||typeof projection.updatedAt!=="string"||!Number.isFinite(Date.parse(projection.updatedAt)))
        stateAuthorityFailure("SDC-AUTHORITY-CAS","afk-projection-source-binding-changed");
      const next=clearGateEstimateForMutation({...base,afk:projection});
      return writeState(dir,next,base);
    }
    case "set-feature": { return handleStateVerb_0(sCtx); }
    case "materialize-architecture": { return handleStateVerb_1(sCtx); }
    case "set-phase": { // C72 W3-P2 (B20): entering implementation warns once, never blocks, when a lockfile the project needs is gitignored
      const code = handleStateVerb_2(sCtx);
      const warning = code === 0 && argv.some((arg) => arg === "implementation" || arg === "--phase=implementation") ? ignoredLockfileWarning(dir) : null;
      if (warning) console.log(warning);
      return code;
    }
    case "recover-verify-transition": { return handleStateVerb_3(sCtx); }
    case "configure-verify": { return handleStateVerb_4(sCtx); }
    case "submit-plan": { return handleStateVerb_5(sCtx); }
    case "cancel-submitted-plan": { return handleStateVerb_6(sCtx); }
    case "cancel-mixed-plan-state": { return handleStateVerb_7(sCtx); }
    case "present-plan": { return handleStateVerb_8(sCtx); }
    case "reopen-design": { return handleStateVerb_9(sCtx); }
    case "seal-plan-approval": { return handleStateVerb_10(sCtx); }
    case "set-gate-estimate": { return handleStateVerb_11(sCtx); }
    case "approve-plan": { return handleStateVerb_12(sCtx); }
    case "plan-legacy-v2-revocation-recovery": { return handleStateVerb_13(sCtx); }
    case "apply-legacy-v2-revocation-recovery": { return handleStateVerb_14(sCtx); }
    case "revoke-plan": { return handleStateVerb_15(sCtx); }
    case "bind-plan-spec": { return handleStateVerb_16(sCtx); }
    case "approve-push": { return handleStateVerb_17(sCtx); }
    case "prepare-seal": { return handleStateVerb_18(sCtx); }
    case "recapture-design-input": { return handleStateVerb_19(sCtx); }
    case "materialize-push-threat-model": { return handleStateVerb_20(sCtx); }
    case "prepare-push-subject": { return handleStateVerb_21(sCtx); }
    case "close-feature": { return handleStateVerb_22(sCtx); }
    case "discard-feature": { return handleStateVerb_23(sCtx); }
    case "approve-residual-acceptance": { return handleStateVerb_24(sCtx); }
    case "approve-critic-acknowledgement": { return handleStateVerb_25(sCtx); }
    case "approve-spec-addendum": { return handleStateVerb_26(sCtx); }
    case "approve-gate-change-acknowledgement": { return handleStateVerb_27(sCtx); }
    case "approve-maintenance-red-check": { return handleStateVerb_28(sCtx); }
    case "approve-deploy": { return handleStateVerb_29(sCtx); }
    case "consume-deploy": { return handleStateVerb_30(sCtx); }
    case "clear-deploy": { return handleStateVerb_31(sCtx); }
    case "update-public-handover": { return handleStateVerb_32(sCtx); }
    case "inspect": { return handleStateVerb_33(sCtx); }
    case "rebind-approval": { return handleStateVerb_34(sCtx); }
    case "render-signing-request": { return handleStateVerb_38(sCtx); }
    case "enter-implementation": { return handleStateVerb_39(sCtx); }
    case "prepare-mini-plan": { return handleStateVerb_40(sCtx); }
    case "--help":
    case "-h":
    case "help": { return handleStateVerb_37(sCtx); }
    default: {
      console.error(
        `Error: unknown command "${sub ?? ""}". Allowed: ${PIPELINE_STATE_COMMANDS.join(", ")}. Run "--help" for usage.`,
      );
      return 2;
    }
  }
}
const isDirectRun = (() => {
  try {
    return isDirectInvocation(import.meta.url);
  } catch {
    return false;
  }
})();
const stateOwnedCompanionFailureFrames = new WeakSet();
export function describeStateAuthorityRefusal(error, { elapsedMs = 0, dir = ".", sub, inspect } = {}) {
  const repairCommands = authorityRepairCommands(dir, { inspect }); // C72 B11: quoted for the runner's shell, heal hint only when inspect names something
  const repairInspect = repairCommands.inspect;
  const code = typeof error?.code === "string" ? error.code : "SDC-AUTHORITY-UNAVAILABLE";
  const elapsedText = ` Elapsed: ${Math.max(0, Math.trunc(Number(elapsedMs) || 0))} ms.`;
  let reasonText = "";
  let causeText = "";
  if (typeof error?.reason === "string") reasonText = `: ${error.reason.slice(0, 240)}`;
  else if (error instanceof Error) {
    const message = String(error.message ?? "").replace(/\r\n|\r|\n/gu, " ").slice(0, 240);
    const frames = authorityRefusalFrames(error);
    causeText = `; cause: untyped ${String(error.name ?? "Error")}: ${message}${frames.length > 0 ? `; at ${frames.join(", ")}` : ""}`;
  } else causeText = `; cause: untyped ${typeof error}`;
  if (sub === "approve-push" && error?.reason === "state-push-source-requester") {
    return `Error: State authority route unavailable (${code}${reasonText}); no success is reported, no approval was recorded. ` +
      "Cause: in chat mode (gates.push_approval is \"chat\") with the session-authority catalogue present in this repository, so a push approval must run through the State push producer route, which needs a requester bound by the host runner; a plain shell binds none. " +
      "Repair: approve through the signature route, which stays commit-bound while a catalogue exists: set gates.push_approval to \"signature\" in pipeline.user.yaml, then run " +
      "`node plugins/pipeline-core/scripts/pipeline-state.mjs approve-push --by <name> --remote <remote> --destination <ref> --proof-request <file> --proof-authority <file> --proof <file>` " +
      `from ${dir}; the step-by-step flow is docs/push-release-flow.md. To check that the registry itself is healthy: ${repairInspect}${elapsedText}`;
  }
  if (error?.reason === "companion-owning-lifecycle-context-required" && /^continuity-result-(bootstrap|close)-(plan|apply)$/u.test(String(sub))) {
    return `Error: State authority route unavailable (${code}${reasonText})${causeText}; no success is reported, nothing was written. Cause: this project has a session-authority catalogue, so ${sub} runs only on the owner route, under a Close lifecycle at checkpointed. Repair: when closing a feature, run finish-feature.mjs: it opens that lifecycle and names each command. By hand: node ${fileURLToPath(new URL("./continuity-owner-route.mjs", import.meta.url))} run --root ${dir} --lifecycle <id> -- ${sub} <the same flags>.${elapsedText}`;
  }
  if (error?.reason === "companion-owning-lifecycle-context-required" && isStateCompanionEntry(String(sub))) {
    return `Error: State authority route unavailable (${code}${reasonText})${causeText}; no success is reported, nothing was written. Cause: this project has a session-authority catalogue, so ${sub} needs an owning lifecycle context, and a plain shell call has none. The registry is healthy: inspect names nothing here, and reading plugin sources will not find a route. Stop and report this code to the human.${elapsedText}`;
  }
  if (error?.reason === "WIN-AUTH-OPEN") {
    return `Error: State authority route unavailable (${code}${reasonText})${causeText}; no success is reported. Repair: run ${repairInspect}. When its next list is empty this was a short file-access conflict: repeat the same command once. If it is refused again, the windowsAuthorityReadiness.causes field of the preflight names the folder.${elapsedText}`;
  }
  if (typeof error?.reason === "string" && /^registry-lock-create-failed:\s*(?:EPERM|EROFS|EACCES)\b/u.test(error.reason)) { return `Error: State authority route unavailable (${code}: ${error.reason.slice(0, 400)}); no success is reported, nothing was written. Repair: do NOT run session-authority-repair.mjs heal (no lock is held; .git is read-only inside the sandbox). Re-run this exact command at the host boundary (e.g. sandbox_permissions: "require_escalated" in Codex) or make the repository's .git directory writable.${elapsedText}`; }
  if (/^PS-AUTHORITY-OWNER-(?:INVALID|FOREIGN|CONFLICT|UNREGISTERED)$/u.test(code)) {
    return `Error: State authority route unavailable (${code}${reasonText}); no success is reported, nothing was written. ${stateAuthorityOwnerRefusalCauseAndRepair(error)}${elapsedText}`;
  }
  // C66 T24a: a member left armed by a cut-off dispatch holds the route for ever; the routine heal clears it and is an agent step once no Goldfish runs.
  const healNoGoldfish = repairCommands.heal;
  if (repairCommands.nothingFound) return `Error: State authority route unavailable (${code}${reasonText})${causeText}; no success is reported. Repair: ${repairInspect} finds nothing that blocks this route, so it was a short file-access conflict: repeat the same command once. If it is refused again, run that inspect again and report its output.${elapsedText}`;
  return `Error: State authority route unavailable (${code}${reasonText})${causeText}; no success is reported. Repair: ${repairInspect} names the cause and the command that clears it. When no Goldfish runs (an agent step, no human needed): ${healNoGoldfish} (only when no Goldfish runs; the registry is retained aside, nothing is deleted).${elapsedText}`;
}
function stateAuthorityOwnerRefusalCauseAndRepair(error) {
  const cause = error.code === "PS-AUTHORITY-OWNER-UNREGISTERED" ? (typeof error.cause?.code === "string" ? error.cause.code : "not-loaded") : error.code;
  const entry = fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url));
  if (!Object.hasOwn(STATE_AUTHORITY_OWNER_CLAIM_WHY, cause)) {
    return `Cause: ${cause}: the State writer (scripts/pipeline-state.mjs) never loaded in this process, so no owner is registered for a State route. ` +
      `Repair: run the State route through its sanctioned entry, \`node ${entry} <command> [flags]\` (\`node ${entry} --help\` lists the commands), or through the owner route the command belongs to; do not call the lib/ modules of the State writer directly. Nothing was written.`;
  }
  return `Cause: ${cause}: ${STATE_AUTHORITY_OWNER_CLAIM_WHY[cause]}, so this plugin installation or runtime loaded the State writer in an unsupported way (a second copy, a custom loader or preload) and it takes no State route. ` +
    "Repair: refresh the plugin installation with `claude plugin update pipeline-core@agent-pipeline-local --scope user` (the Claude local-marketplace install; other installs and the steps: docs/claude-local-plugin-development.md, \"Update an existing local build\"), restart the session, and run the command again without a second copy, a custom loader or preload. Nothing was written.";
}
// C72 W4-E3 (C57): one flag name per concept. Every printed approve command spells the request file `--proof-request`; the sign-intent spelling `--request` is still accepted, read as that name and answered with one pointer line.
function canonicalProofRequestFlag(argv) {
  if (!argv.includes("--request") || argv.includes("--proof-request") || !(argv.includes("--proof-authority") || argv.includes("--proof"))) return argv;
  console.error("--request is read as --proof-request (the name every approve command prints); use --proof-request next time.");
  return argv.map((arg) => (arg === "--request" ? "--proof-request" : arg));
}
export function run(argv = process.argv.slice(2), deps = {}) {
  argv = canonicalProofRequestFlag(argv);
  const sub = argv[0];
  if (!WRITER_COMMIT_COMMANDS.has(sub)) return runPipelineState(argv, deps);
  if (argv.slice(1).some((arg) => arg === "--help" || arg === "-h")) return runPipelineState(argv, deps);
  const rootDir = deps.dir ?? projectDir();
  return withWriterCommitCapability({ rootDir, writer: `pipeline-state.mjs ${sub}`, rerun: `node ${fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url))} ${argv.map((arg) => (/^[\w./:=@+-]+$/u.test(arg) ? arg : JSON.stringify(arg))).join(" ")}` }, () => runPipelineState(argv, deps));
}
function runPipelineState(argv, deps) {
  const sub = argv[0];
  if ((PIPELINE_STATE_COMMANDS.includes(sub) || sub === "configure-verify") && sub !== "rebind-approval" && argv.slice(1).some((arg) => arg === "--help" || arg === "-h")) {
    console.log(`Usage: node pipeline-state.mjs ${sub} [flags]\n"${sub} --help" never runs the command. ${sub} validates its own flags and names what it needs when one is missing.${sub === "prepare-mini-plan" ? '\nRequired: --by <name> --input <scratch/file.json> (schema "pipeline.mini-plan-input.v1"; criteria[].evidence must be .test.(m|c)?js or command:<id>).' : ""}\nAll commands: ${PIPELINE_STATE_COMMANDS.join(", ")}.`);
    return 0;
  }
  const runStartedAt = Date.now();
  let traceOutcome = "ok";
  if (sub === "inspect-enrollment-retirement") {
    const exact = parseExactFlags(argv.slice(1), new Set(["root"]));
    if (!exact.ok || Object.keys(exact.value).length !== 1) return 2;
    try {
      const root = resolve(exact.value.root);
      return runStateSource(argv, { ...deps, dir: root });
    } catch { return 2; }
  }
  if (["inspect","enter-implementation","prepare-mini-plan","help","-h","--help"].includes(sub)) return runStateSource(argv,deps);
  const dir = deps.dir ?? projectDir();
  let previous;
  let owningFailureFrame = null;
  try {
    previous = stateAuthorityPort().current();
    const repository = inspectSignedDescriptorCustodyRepository(dir);
    if (sub === "configure-verify") return withSessionAuthorityBoundary({repository}, boundary =>
      runStateSource(argv,{...deps,sourceBoundary:boundary}));
    if(sub === "approve-push") {
      const present=withSessionAuthorityBoundary({repository},()=>stateCataloguePresent(repository));
      if(!present) return runStateSource(argv,deps);
      if(!Object.keys(deps).every(key=>key === "dir" || key === "now")) stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE","state-push-injected-route");
      if(criticalProofWaiverFor(dir,"push").waived===true) return stateAuthorityPort().runPushSource(argv,repository); // K52 (PO, Option A; D53 extension): only a waived (chat) push takes the producer route; signature mode falls through to the PF-54 in-flight gate below and the legacy route, whose detached proof stays bound to the exact commit, remote and destination.
    }
    if (sub === "continuity-result-bootstrap-plan" && resultBootstrapPlanIsReadOnlyPending(dir, argv, deps)) return runStateSource(argv,deps);
    if (isStateCompanionEntry(sub)) {
      const cataloguePresent=withSessionAuthorityBoundary({repository},()=>stateCataloguePresent(repository));
      if(!cataloguePresent) return runStateSource(argv,deps);
      if(sub === "close-feature" && argv.includes("--coordinator-lifecycle")
          && readSourceOwnedOnboardingContinuityCompanionContext({repository,entry:sub}) === null) {
        refuseWhileStateOperationInFlight(repository);
        return runStateSource(argv,deps);
      }
      if(isStateDirectWithoutOwningContextEntry(sub) && readSourceOwnedOnboardingContinuityCompanionContext({repository,entry:sub}) === null) {
        refuseWhileStateOperationInFlight(repository);
        return runStateSource(argv,deps);
      }
      if(sub === "approve-plan") {
        const frame={repository,boundary:null,cataloguePresent,sub,deps,sourceDefaults:Object.keys(deps).every(key=>key === "dir" || key === "now"),deferredCompanion:true,validatingCompanion:false,executingWrite:null,executingCompanion:null};
        if(!frame.sourceDefaults) stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE","companion-injected-approval-route");
        const contextHandle=readSourceOwnedOnboardingContinuityCompanionContext({repository,entry:sub});
        if(!contextHandle || !isOwnedOnboardingContinuityCompanionContextHandle(contextHandle,{repository,entry:sub})) stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE","companion-approval-owning-context-required");
        frame.approvalContextHandle=contextHandle;stateAuthorityPort().install(frame);
        stateOwnedCompanionFailureFrames.add(frame);owningFailureFrame=frame;
        return runStateSource(argv,deps);
      }
      return withSessionAuthorityBoundary({repository}, boundary => {
        if(!stateCataloguePresent(repository)) stateAuthorityFailure("SDC-AUTHORITY-CAS","companion-catalogue-disappeared");
        const frame={repository,boundary,cataloguePresent,sub,deps,sourceDefaults:Object.keys(deps).every(key=>key === "dir" || key === "now"),executingWrite:null,executingCompanion:null};
        stateAuthorityPort().install(frame);
        const handle=prepareStateCompanion(frame,argv);
        if(sub === "afk-project") {
          if(!isOwnedStateAuthorityCompanionWriteHandle(handle,{repository})
              || getOwnedStateAuthorityCompanionContextHandle(handle)!==readSourceOwnedOnboardingContinuityCompanionContext({repository,entry:sub}))
            stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE","afk-projection-owning-state-handle-required");
          stateOwnedCompanionFailureFrames.add(frame);owningFailureFrame=frame;
        }
        const result = sub === "close-feature"
          ? executeSourceOwnedRetiredSessionAuthorityCloseWrite({boundary,companionWriteHandle:handle})
          : executeSourceOwnedSessionAuthorityCompanionWrite({boundary,companionWriteHandle:handle});
        if(sub === "afk-project") {
          const terminal=observeStateAuthorityCompanionWriteTerminal(handle);
          const data=stateAuthorityPort().ownedCompanion(handle),effect=terminal.effects[0];
          const selectedPath=relative(repository.primaryRoot,statePath(repository.primaryRoot)).split(sep).join("/");
          if(result?.ok!==true || result.committed!==true || result.code!=="PS-CONTINUITY-WRITTEN"
              || terminal.result!==result || terminal.entry!==sub || terminal.effects.length!==1
              || effect.scope!=="repository" || effect.path!==selectedPath)
            stateAuthorityFailure("SDC-AUTHORITY-HELD","afk-projection-success-terminal-required");
          const seal=data.seals.get("repository/"+selectedPath),actual=stateCompanionImage(repository,effect);
          if(!Buffer.isBuffer(seal) || !actual.bytes?.equals(seal) || !statePushEqual(actual.image,effect.postimage))
            stateAuthorityFailure("SDC-AUTHORITY-HELD","afk-projection-success-readback-required");
          return 0;
        }
        return result;
      });
    }
    if (!isStateAuthorityEntry(sub)) {
      refuseWhileStateOperationInFlight(repository);
      return runStateSource(argv,deps);
    }
    return withSessionAuthorityBoundary({repository}, boundary => {
      const cataloguePresent = stateCataloguePresent(repository);
      if (cataloguePresent && !isStateAuthorityEntry(sub)) {
        stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE", "state-outer-companion-route-not-adopted");
      }
      const frame = {repository,boundary,cataloguePresent,sub,
        entry:sub === "set-phase" && argv.includes("--verify-command")
          ? "state.set-phase-with-calibration" : stateAuthorityEntryFor(sub),
        sourceDefaults:Object.keys(deps).every(key => key === "dir" || key === "now"),executingWrite:null};
      stateAuthorityPort().install(frame);
      return runStateSource(argv,deps);
    });
  } catch (error) {
    traceOutcome = "refused";
    if(owningFailureFrame!==null&&stateAuthorityPort().current()===owningFailureFrame
        &&stateOwnedCompanionFailureFrames.has(owningFailureFrame)
        &&(error?.name==="SessionAuthorityError"||error instanceof OnboardingContinuityKickoffError))throw error;
    console.error(describeStateAuthorityRefusal(error, { elapsedMs: Date.now() - runStartedAt, dir, sub }));
    return 2;
  } finally {
    if(owningFailureFrame!==null)stateOwnedCompanionFailureFrames.delete(owningFailureFrame);
    if (previous !== undefined) stateAuthorityPort().install(previous);
    if (process.env.PIPELINE_AUTHORITY_TRACE === "1") writeAuthorityTrace(Date.now() - runStartedAt, traceOutcome);
  }
}
function prepareStateCompanion(frame, argv) {
  return stateAuthorityPort().mintCompanion(frame,{argv,effects:()=>planStateCompanionEffects(frame,argv)});
}
function planStateCompanionEffects(frame, argv) {
  const projectionRootSha256 = sha256Bytes(Buffer.from(frame.repository.primaryRoot));
  let materialization = null;
  let sourceEffects;
  if(frame.sub === "materialize-architecture") {
    materialization=inspectArchitectureMaterializationTargets(frame.repository.primaryRoot);
    if(!materialization.ok || !Array.isArray(materialization.sealedTargets)) {
      stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE","companion-materialization-source-inventory-unavailable");
    }
    const targets=materialization.sealedTargets;
    sourceEffects=targets.map(target=>({scope:"repository",path:target.path}));
    materialization={targets};
  } else {
    sourceEffects=[
      {scope:"repository",path:relative(frame.repository.primaryRoot,statePath(frame.repository.primaryRoot)).split(sep).join("/")},
      {scope:"common",path:`agent-pipeline/handover-projections/${projectionRootSha256}.json`},
    ];
  }
  if(isStateCompanionResultSelectedOnlyEntry(frame.sub) || frame.sub === "continuity-init" || frame.sub === "afk-project") {
    sourceEffects=sourceEffects.filter(effect=>effect.scope === "repository");
  }
  if(frame.sub === "continuity-result-retire-apply") {
    const retire=parseResultRetireApply(argv.slice(1));
    if(!retire || !physicalRebindFile(frame.repository.primaryRoot,retire.resultPath)) {
      stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE","companion-retire-original-source-scope-unavailable");
    }
    const declared=readStateRaw(frame.repository.primaryRoot);
    const prdPath=declared.status === "ok" ? declared.state.continuity?.authority?.prd?.path : null;
    const manifestPath=typeof prdPath === "string" ? `${dirname(prdPath).split(sep).join("/")}/lifecycle.json` : null;
    sourceEffects=[sourceEffects[0],{scope:"repository",path:retire.resultPath},
      ...(manifestPath !== null && physicalRebindFile(frame.repository.primaryRoot,manifestPath) !== null ? [{scope:"repository",path:manifestPath}] : [])];
  }
  if(frame.sub === "continuity-result-bootstrap-apply") {
    const apply=parseResultBootstrapApply(argv.slice(1));
    const source=readStateRaw(frame.repository.primaryRoot);
    const paths=resultBootstrapPrivatePaths(frame.repository.primaryRoot);
    const resultPath=source.status === "ok"
      ? resultBootstrapPath(frame.repository.primaryRoot,source.state.continuity?.authority?.prd?.path,source.state.activeFeature?.id) : null;
    if(!apply || !paths || paths.root !== frame.repository.commonDir || !resultPath
      || !physicalRebindFile(frame.repository.primaryRoot,resultPath)) {
      stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE","companion-bootstrap-original-source-scope-unavailable");
    }
    sourceEffects=[sourceEffects[0],{scope:"repository",path:resultPath},
      {scope:"common",path:"agent-pipeline/result-bootstrap/key"},
      {scope:"common",path:"agent-pipeline/result-bootstrap/journal"},
      {scope:"common",path:"agent-pipeline/result-bootstrap/legacy-repair-journal"}];
  }
  if(frame.sub === "present-plan") {
    const source=readState(frame.repository.primaryRoot);
    if(source.status !== "ok") stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE","companion-presentation-state-unavailable");
    const submitted=source.state.planSubmission,lifecycle=derivePlanLifecycle(source.state);
    if(!lifecycle.ok || lifecycle.status !== "awaiting-approval") stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE","companion-presentation-submission-unavailable");
    const reviewPaths=[],presentationArgv=[];
    const rest=argv.slice(1);
    for(let index=0;index<rest.length;index++) {
      if(rest[index] === "--review-receipt" && typeof rest[index+1] === "string" && !rest[index+1].startsWith("--")) reviewPaths.push(rest[++index]);
      else presentationArgv.push(rest[index]);
    }
    const flags=parseAllowedOptionalFlags(presentationArgv,new Set(["by"]));
    if(!flags.ok || isBlank(flags.value.by)) stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE","companion-presentation-original-grammar");
    if(["epic","feature"].includes(submitted?.profile)) {
      const inputs=readDesignApprovalInputs(frame.repository.primaryRoot,submitted,reviewPaths);
      if(!inputs.ok) stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE","companion-presentation-original-receipts");
      const decisionDraft=inspectDesignDecisionBindingsDraft({rootDir:frame.repository.primaryRoot,sources:inputs.currentSources});
      if(!decisionDraft.ok) stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE","companion-presentation-decision-binding");
      const binding=createDesignApprovalBinding({featureId:submitted.featureId,receipts:inputs.receipts,currentSources:inputs.currentSources,...criticFallbackAckForPresentation({})});
      if(!binding.ok) stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE","companion-presentation-original-binding");
      const request=createDesignApprovalRequest({binding:binding.binding,candidate:designWorkflowGitCandidate(frame.repository.primaryRoot,{})});
      if(!request.ok) stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE","companion-presentation-original-request");
      sourceEffects.push({scope:"repository",path:`scratch/design-approval-request-${request.request.bindingSha256}.json`});
    } else if(reviewPaths.length) stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE","companion-mini-review-receipt-refused");
  }
  return {sourceEffects,materialization};
}
function sealSourceBootstrapPrivatePublication(path,bytes,replace) {
  const data=stateAuthorityPort().current()?.executingCompanion;
  if(!data)return;
  if(data.entry !== "continuity-result-bootstrap-apply" || replace)
    stateAuthorityFailure("SDC-AUTHORITY-CAS","companion-bootstrap-private-source-entry");
  const relativePath=relative(data.repository.commonDir,path).split(sep).join("/");
  if(!["agent-pipeline/result-bootstrap/key","agent-pipeline/result-bootstrap/journal","agent-pipeline/result-bootstrap/legacy-repair-journal"].includes(relativePath)
    || resolve(data.repository.commonDir,relativePath)!==path)
    stateAuthorityFailure("SDC-AUTHORITY-CAS","companion-bootstrap-private-source-path");
  stateAuthorityPort().sealCompanion("common",relativePath,bytes);
}
function confirmStateCompanionApproval(input) {
  const frame=stateAuthorityPort().current();
  if(frame?.deferredCompanion) {
    if(frame.boundary || frame.sub !== "approve-plan") stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE","companion-prompt-held-common-lock");
    return runRegisteredAttendedChatGateConfirmation({repository:frame.repository,summaryLines:input.summaryLines,expected:input.expected});
  }
  return requireAttendedChatGateConfirmation(input);
}
function executeValidatedStateCompanion(frame,dir,nextState,options,publishValidated) {
  const handle=stateAuthorityPort().mintCompanion(frame,{dir,publishValidated,validatedState:nextState,effects:()=>planValidatedStateCompanionEffects(frame,dir,nextState,options)});
  return executeSourceOwnedSessionAuthorityCompanionWrite({boundary:frame.boundary,companionWriteHandle:handle});
}
function planValidatedStateCompanionEffects(frame,dir,nextState,options) {
  const projectionRootSha256=sha256Bytes(Buffer.from(frame.repository.primaryRoot));
  const paths=[{scope:"repository",path:relative(frame.repository.primaryRoot,statePath(dir)).split(sep).join("/")},
    {scope:"common",path:`agent-pipeline/handover-projections/${projectionRootSha256}.json`}];
  const capture=options.sourceCompanionCapture?.();
  if(capture) {
    const bytes=Buffer.from(canonicalDesignApproval(capture.envelope));
    if(capture.ok !== true || capture.path !== `specs/${capture.envelope.featureId}/evidence/accepted-delivery-contract-${capture.sha256}.json`
      || sha256Bytes(bytes)!==capture.sha256) stateAuthorityFailure("SDC-AUTHORITY-CAS","companion-original-capture-binding");
    paths.push({scope:"repository",path:capture.path});
  }
  // C72 W2-P B29: the chosen ADR drafts the signed design binds are effects of this one approval, declared here and sealed where they are published.
  for(const target of options.sourceCompanionMaterialization?.()?.targets ?? []) paths.push({scope:"repository",path:target.path});
  if(frame.sub === "approve-plan" && nextState.planApproval?.designApprovalBinding) {
    const designBinding=nextState.planApproval.designApprovalBinding;
    const decisionDraft=inspectDesignDecisionBindingsDraft({rootDir:frame.repository.primaryRoot,sources:designBinding.sources});
    if(!decisionDraft.ok) stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE","companion-approval-decision-binding");
    if(decisionDraft.required && decisionDraft.disclosure?.modelPolicy) {
      const requestPath=nextState.planPresentation?.designApprovalRequestPath;
      const requestFile=physicalRebindFile(frame.repository.primaryRoot,requestPath);
      const request=requestFile ? readPhysicalScratchJson(frame.repository.primaryRoot,requestPath) : null;
      if(!request || canonicalDesignApproval(request.binding)!==canonicalDesignApproval(designBinding)
        || !Array.isArray(request.binding.reviewReceipts))
        stateAuthorityFailure("SDC-AUTHORITY-CAS","companion-approval-request-binding");
      paths.push({scope:"repository",path:`project/design-approval-evidence/${requestFile.sha256}.json`});
      for(const receipt of request.binding.reviewReceipts) {
        if(!SHA256_RE.test(receipt.sha256 ?? "")) stateAuthorityFailure("SDC-AUTHORITY-CAS","companion-approval-receipt-reference");
        paths.push({scope:"repository",path:`project/design-approval-evidence/${receipt.sha256}.json`});
      }
      paths.push({scope:"repository",path:"project/aggregate-design-model-policy-reference.json"});
    }
  }
  return {sourceEffects:[...new Map(paths.map(effect=>[effect.scope+"/"+effect.path,effect])).values()]};
}
function materializeArchitectureDesign(rootDir,options) {
  const aggregate=inspectApprovedDesignDecisionBindings({rootDir,area:'architecture'});
  if(!aggregate.ok) return {ok:false,status:'refused',code:aggregate.code};
  if(aggregate.required) {
    const current=readApprovedDesignDecisionBindingsHandle(aggregate.handle);
    if(!current.ok) return {ok:false,status:'refused',code:current.code};
  }
  const data=stateAuthorityPort().current()?.executingCompanion;
  if(data) {
    if(data.entry !== "materialize-architecture" || realpathSync(rootDir)!==data.repository.primaryRoot
      || !data.materialization) stateAuthorityFailure("SDC-AUTHORITY-CAS","companion-materializer-source-entry");
    for(const target of data.materialization.targets) stateAuthorityPort().sealCompanion("repository",target.path,target.bytes);
  }
  return materializeArchitectureDesignSource(rootDir,options);
}
function publishRuntimeNextAction(input) {
  const data = stateAuthorityPort().current()?.executingCompanion;
  if (data) {
    if (realpathSync(input.rootDir) !== data.repository.primaryRoot) stateAuthorityFailure("SDC-AUTHORITY-CAS", "companion-projection-root");
    const record = {schema:"pipeline.runtime-next-action-projection.v1",rootSha256:data.projectionRootSha256,
      stateSha256:sha256Bytes(Buffer.from(JSON.stringify(input.state))),sectionText:input.sectionText,authority:"advisory-only"};
    stateAuthorityPort().sealCompanion("common",`agent-pipeline/handover-projections/${data.projectionRootSha256}.json`,Buffer.from(JSON.stringify(record,null,2)+"\n"));
  }
  return publishRuntimeNextActionSource(input);
}
function _psFacadeBindOps() { return [LOCK_TOKEN_RE, canonicalJson, isBlank, parseExactFlags, Object.assign(psFacadeOps, { writeState, syncNextActionDocs, releaseContinuityLock, continuityLockReleaseWitnessMatches, retireDeadCalibrationContinuityLock, atomicWriteContinuityState, atomicAppendResultBootstrap, atomicRepairLegacyResult, persistAcceptedContractEnvelope, writeDesignWorkflowApprovalRequest, sealSourceBootstrapPrivatePublication, materializeArchitectureDesign, publishRuntimeNextAction, confirmStateCompanionApproval, runStateSource, runPipelineState, run, describeStateAuthorityRefusal, stateAuthorityOwnerRefusalCauseAndRepair, prepareStateCompanion, planStateCompanionEffects, executeValidatedStateCompanion, planValidatedStateCompanionEffects, currentPortFrame: () => stateAuthorityPort().current() })]; }
if (true) { _psFacadeBindOps(); }
if (isDirectRun) {
  process.exit(run());
}
function handleStateVerb_1(sCtx) {
  const { argv, deps, dir, now, gitHead, gitCandidate, poGateAuthority, sub, rest, flags, existing, base } = sCtx;
  {
      if (rest.length !== 0) { console.error("materialize-architecture accepts no arguments"); return 2; }
      const lock = acquireContinuityLock(dir, "architecture-design-materialization");
      if (!lock.ok) { console.error(JSON.stringify(lock)); return 2; }
      let result;
      try {
        result = psFacadeOps.materializeArchitectureDesign(dir, { lock, gitCandidate: deps.gitCandidate,
          trustedAdvisorExecutablePath: deps.trustedAdvisorExecutablePath,
          verifyReadinessExecution: deps.verifyDesignReadinessHostExecution });
      } finally { psFacadeOps.releaseContinuityLock(lock); }
      const materialized = result.ok && result.status === "materialized";
      const featurePackage = materialized ? (deps.registerFeaturePackageAfterArchitecture ?? autoRegisterFeaturePackage)(dir) : null;
      const commitStep = materialized ? architectureCommitStep(dir, [...(result.referencePath ? [result.referencePath] : []), ...(featurePackage?.commitPaths ?? [])]) : null;
      console.log(JSON.stringify({ schema: "pipeline.architecture-design-materialization.v1", status: result.status,
        code: result.code ?? null, receipt: result.receipt ?? null, ...(featurePackage ? { featurePackage } : {}), ...(commitStep?.commitStep ? commitStep : {}) }));
      return materialized ? 0 : 2;
    }
}
