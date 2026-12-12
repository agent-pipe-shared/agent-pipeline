// SPDX-License-Identifier: SUL-1.0

import { randomBytes } from "node:crypto";
import { isCurrentSourceOwnedAfkProjectionAttempt } from "./afk-transaction-host.mjs";
import * as continuityExerciseCustody from "./afk-isolated-repository-custody.mjs";
import { realpathSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { derivePlanLifecycle } from "./plan-spec-state-v2.mjs";
import { readAuthoritySeal } from "./authority-seal-reader.mjs";
import { inspectSourceOwnedCurrentAuthorityContext, inspectSourceOwnedContinuityVerificationRequesterFloor, spawnSourceOwnedContinuityVerificationChild, inspectSourceOwnedContinuityVerificationExchange } from "./session-requester-bridge.mjs";
import { withSessionAuthorityBoundary, inspectSourceOwnedSessionAuthorityCompanionRefresh, executeSourceOwnedControlledContinuityTicketProbe, inspectSourceOwnedSessionAuthorityMember } from "./session-authority-registry.mjs";
import { inspectOwnedContinuityStateWriterLock } from "./pipeline-state-authority-lock-core.mjs";
import { statePath as statePathForMethod } from "./pipeline-state-core.mjs";
import { readAcceptedDeliveryContract as readSanctionedAcceptedContract } from "./pipeline-state-accepted-contract-core.mjs";
import { OWNED_VERIFICATION_CODES, ownedVerificationFail, ownedVerificationExact, ownedVerificationDigest, ownedVerificationFreeze, ownedVerificationSameProcess, readOwnedVerificationPhysicalFile, recheckOwnedVerificationPhysicalRefs, readOwnedVerificationRegistration, collectOwnedVerificationSourceModules, inspectSourceOwnedTaskVerificationPreparation } from "./owned-continuity-verification.mjs";
import { SHA256_RE, canonicalSha256, continuityAuthorityEqual, continuityAuthorityRepository, exactKeys, fail, sha256 } from "./onboarding-continuity-support.mjs";
import { continuityAuthorityCheckJournals, continuityAuthorityCurrent, continuityAuthorityExecutions, continuityAuthorityFact, continuityAuthorityOperation, continuityAuthorityOperations, continuityAuthorityPrivateRef, continuityCompanionContextScope, continuityCompanionContexts, continuityCompanionWitnesses } from "./onboarding-continuity-c34-2.mjs";
import { continuityAuthorityDirectBindings, continuityAuthoritySnapshot, continuityCompanionConservedFacts, continuityCompanionEffectImage, continuitySharedStateRecord } from "./onboarding-continuity-c34-3.mjs";
import { continuityAfkInvocationScope, continuityAuthorityPorts, continuityVerificationCaptured, controlledAfkExerciseCodes, controlledAfkExerciseCurrent, controlledAfkExerciseOrigin, controlledAfkExercisePorts, controlledAfkExerciseScope, controlledAfkExerciseSnapshot, ocControlCallbacks } from "./onboarding-continuity-c34-4.mjs";
import { createOnboardingContinuityAuthorityProducerPort } from "./onboarding-continuity-c34-5.mjs";
import { controlledContinuityCurrent, controlledContinuityExercisePorts, controlledContinuityExerciseScope, controlledContinuityImages, controlledContinuityLockCases } from "./onboarding-continuity-c34-11.mjs";

export { BOOTSTRAP_ACKNOWLEDGEMENT_APPLY_SCHEMA, BOOTSTRAP_ACKNOWLEDGEMENT_PLAN_SCHEMA, BOOTSTRAP_ACKNOWLEDGEMENT_RECEIPT_SCHEMA, BOOTSTRAP_ACKNOWLEDGEMENT_REQUEST_SCHEMA, CONTINUITY_REPAIR_APPLY_SCHEMA, CONTINUITY_REPAIR_DIAGNOSIS_SCHEMA, CONTINUITY_REPAIR_PLAN_SCHEMA, KICKOFF_APPLY_SCHEMA, KICKOFF_FAULT_STAGES, KICKOFF_GOAL_MAX_BYTES, KICKOFF_HISTORY_SCHEMA, KICKOFF_PLAN_SCHEMA, KICKOFF_PROMOTION_APPLY_SCHEMA, KICKOFF_PROMOTION_CLEANUP_RECOVERY_APPLY_SCHEMA, KICKOFF_PROMOTION_CLEANUP_RECOVERY_PLAN_SCHEMA, KICKOFF_PROMOTION_PLAN_SCHEMA, detectClosedEvidenceDrift, inactiveLifecycleTransitionTimestamp, readPromotionDesignInputCapture } from "./onboarding-continuity-c34-1.mjs";
export { applyOnboardingContinuityRepair, classifyOnboardingContinuity, continuityStateEntryRefusalReason, explainContinuityUnavailable, planOnboardingContinuityRepair } from "./onboarding-continuity-c34-2.mjs";
export { continuityAdvanceRefusalReason, continuityAssertStateWriteIdentity, continuityLegacyHandleAcrossAdvance, continuityOperationRefusalReason, continuitySharedStateLogicalLegacyKey, onboardingContinuityReleasedSettledImage, readOnboardingContinuityMemberBoundStateSha256, readOnboardingContinuityReleasedSettledImage } from "./onboarding-continuity-c34-3.mjs";
export { releaseOnboardingSessionCleanup, validateKickoffLanguage } from "./onboarding-continuity-c34-4.mjs";
export { INTAKE_CHECKPOINT_BASENAME, INTAKE_CHECKPOINT_EVIDENCE_DIRNAME, bindEphemeralPrivateCleanup, bindOnboardingSessionCleanup, createOnboardingContinuityAuthorityProducerPort, inspectPublicHandoverDuty, nextActionSection, replaceNextActionSection, syncStateMdNextAction, validateKickoffGoal } from "./onboarding-continuity-c34-5.mjs";
export { INTAKE_CHECKPOINT_SCHEMA, planOnboardingKickoff, reconstructOnboardingKickoffPlan, updatePublicHandoverDuty } from "./onboarding-continuity-c34-6.mjs";
export { INTAKE_CAPTURE_APPLY_SCHEMA, INTAKE_CONSENT_APPLY_SCHEMA, INTAKE_DESIGN_QUESTIONS_APPLY_SCHEMA, intakeDesignDirname, observeBootstrapBindAcknowledgement, planOnboardingKickoffPromotion, readOnboardingIntakeCheckpoint, reconstructOnboardingKickoffPromotionPlan, resolveIntakeCheckpointPaths } from "./onboarding-continuity-c34-7.mjs";
export { INTAKE_CAPTURE_REFERENCE_LIFETIME_MS, INTAKE_CAPTURE_REFERENCE_SKEW_MS, INTAKE_FEATURE_ID_PATTERN, INTAKE_GENERATE_APPLY_SCHEMA, INTAKE_GENERATE_PLAN_SCHEMA, INTAKE_STAGING_DIRNAME, applyOnboardingIntakeCapture, applyOnboardingIntakeConsent, applyOnboardingIntakeDesignQuestions, assertIntakeCaptureReferenceLifetime, observeOnboardingEnrollmentHistory, readOnboardingIntakeMaterialInput } from "./onboarding-continuity-c34-8.mjs";
export { applyDesignInputRecapture, applyOnboardingIntakeGenerate, applyOnboardingIntakeSpecMarker, intakePrivateIdentifierFindings, planDesignInputRecapture, planOnboardingBootstrapBind, planOnboardingIntakeGenerate, planOnboardingIntakeSpecMarker } from "./onboarding-continuity-c34-9.mjs";
export { applyOnboardingBootstrapAcknowledgement, applyOnboardingBootstrapBind, applyOnboardingKickoffPromotion, isOwnedOnboardingContinuityAuthorityProducerPort, observeEnrollmentRetirementIntake, observeOnboardingBootstrapAcknowledgementSignature, observeOnboardingBootstrapPlanApproval, planOnboardingBootstrapAcknowledgement, planOnboardingBootstrapAcknowledgementChat } from "./onboarding-continuity-c34-10.mjs";
export { applyOnboardingKickoff, applyOnboardingKickoffPromotionCleanupRecovery, assertOnboardingContinuityStateWriterLockWitness, bindOnboardingContinuityStateWriterLockWitness, clearOnboardingContinuityStateWriterLockWitness, executeOnboardingContinuityOwnerRouteEntry, isOwnedOnboardingContinuityCompanionContextHandle, planOnboardingKickoffPromotionCleanupRecovery, prepareOnboardingContinuityAuthorityParent, readSourceOwnedOnboardingAfkAdmission, readSourceOwnedOnboardingAfkProjectionForState, readSourceOwnedOnboardingContinuityCompanionContext, releaseDeadContinuityOwnerRouteBinding, retireEnrollmentIntake, retireFinishedContinuityOwnerRouteDescriptors, settleSourceOwnedOnboardingAfkProjection, withEnrollmentRetirementIntakeLock } from "./onboarding-continuity-c34-11.mjs";
export { completeControlledMethodContinuityDispatchPreparation, inspectControlledMethodContinuityCarrierContext, inspectControlledMethodContinuityDispatchPreparation, prepareControlledMethodContinuityArtifacts } from "./onboarding-continuity-c34-12.mjs";
export { KickoffError, STATE_REPAIR_RECORD_SCHEMA, continuityAuthorityRepository } from "./onboarding-continuity-support.mjs";
export { PRIVATE_SESSION_CLEANUP_BINDING_SCHEMA, PRIVATE_SESSION_CLEANUP_ORPHAN_RELEASE_RECEIPT_SCHEMA, PRIVATE_SESSION_CLEANUP_PRIVATIZATION_AUDIT_SCHEMA, PRIVATE_SESSION_CLEANUP_PRIVATIZATION_CONFIRMATION_SCHEMA, PRIVATE_SESSION_CLEANUP_RELEASE_QUARANTINE_SCHEMA, PRIVATE_SESSION_CLEANUP_RELEASE_RECEIPT_SCHEMA, SESSION_CLEANUP_BIND_SCHEMA, SESSION_CLEANUP_ORPHAN_RELEASE_PLAN_SCHEMA, SESSION_CLEANUP_PRIVATIZATION_APPLY_SCHEMA, SESSION_CLEANUP_PRIVATIZATION_CONFIRMATION_SCHEMA, SESSION_CLEANUP_PRIVATIZATION_PLAN_SCHEMA, SESSION_CLEANUP_RELEASE_PROOF_SCHEMA, SESSION_CLEANUP_RELEASE_RECEIPT_SCHEMA } from "./onboarding-continuity-session-cleanup-private.mjs";
export { applyOnboardingSessionCleanupPrivatization, confirmOnboardingSessionCleanupPrivatization, observeSessionCleanupState, planOnboardingSessionCleanupPrivatization, quarantineClosedPrivateCleanupReleaseReceipt, readOnboardingSessionCleanupBinding } from "./onboarding-continuity-session-cleanup.mjs";
export { applyOrphanSessionCleanupBindingRelease, finishOrphanSessionCleanupBindingRelease, planOrphanSessionCleanupBindingRelease, releaseOrphanSessionCleanupBinding } from "./onboarding-continuity-session-cleanup-orphan.mjs";
export { previewOnboardingSessionCleanupRelease, recordClosedOnboardingSessionCleanupRelease, releaseOnboardingSessionCleanupInternal } from "./onboarding-continuity-session-cleanup-release.mjs";

/** Exits the active companion AsyncLocalStorage scope so post-approval nested enter-implementation runs cleanly. */
export function exitContinuityCompanionScope(callback) {
  return continuityCompanionContextScope.exit(callback);
}

// Source: SAFE_ID in lib/feature-package-registration.mjs (kept equal by a test).
const PROMOTION_FOLDER_SAFE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

const _authoritySealFacadePin = readAuthoritySeal;

const controlledAfkExerciseIds=new Set(['replay-settled-admission','run-companion-without-own-context',
  'interrupt-after-host-settled','interrupt-after-state-rename']);

function controlledAfkExerciseRefuse(error) {
  fail(controlledAfkExerciseCodes.has(error?.code)?error.code:'SDC-AUTHORITY-UNAVAILABLE',
    'controlled AFK exercise context unavailable');
}

function controlledAfkExerciseSourceContext() {
  return ['onboarding-continuity.mjs','afk-transaction-host.mjs','afk-ledger.mjs',
    'session-requester-bridge.mjs','../scripts/pipeline-state.mjs','pipeline-state-authority-owner-slot.mjs','pipeline-state-authority-core.mjs','pipeline-state-authority-lock-core.mjs'].map(name=>{
      const path=fileURLToPath(new URL(name,import.meta.url));
      return continuityAuthorityFact(path,'controlled-afk-exercise-source',{pathSha256:canonicalSha256(path)});
    });
}

export function observeSourceOwnedControlledMethodAfkHostCheckpoint(input) {
  const value=controlledAfkExerciseCurrent();
  if(!value||value.exercise!=='interrupt-after-host-settled')return;
  if(!exactKeys(input,new Set(['admissionHandle']))||value.admissionRow?.admissionHandle!==input.admissionHandle
      ||continuityAfkInvocationScope.getStore()!==value.admissionRow
      ||!isCurrentSourceOwnedAfkProjectionAttempt({admissionHandle:input.admissionHandle,
        repository:value.repository,activationId:value.request.activationId})||value.reachedStage!==null)
    fail('SDC-AUTHORITY-CAS','controlled AFK host checkpoint ownership changed');
  value.reachedStage='after-host-observation-before-projection';
  fail('SDC-AUTHORITY-HELD','controlled method interruption after actual host settlement');
}

export function observeSourceOwnedControlledMethodAfkStateRename(input) {
  const value=controlledAfkExerciseCurrent();
  if(!value||value.exercise!=='interrupt-after-state-rename')return;
  const row=value.admissionRow,contextHandle=continuityCompanionContextScope.getStore();
  const context=contextHandle&&continuityCompanionContexts.get(contextHandle);
  if(!exactKeys(input,new Set(['rootDir','target','lock','bytes']))||!row||row.closed
      ||continuityAfkInvocationScope.getStore()!==row||row.phase!=='projecting'||!row.projectionRead
      ||row.projectionContextHandle!==contextHandle||!context||context.operation!==value.operation
      ||context.executionHandle!==value.request.executionHandle||context.entry!=='afk-project'
      ||input.rootDir!==value.repository.primaryRoot||input.target!==statePathForMethod(input.rootDir)
      ||!Buffer.isBuffer(input.bytes)||!inspectOwnedContinuityStateWriterLock({dir:input.rootDir,lock:input.lock})
      ||value.reachedStage!==null)
    fail('SDC-AUTHORITY-CAS','controlled AFK renamed State ownership changed');
  const effect={scope:'repository',path:relative(input.rootDir,input.target).split(sep).join('/'),preimage:null,postimage:null};
  const image=continuityCompanionEffectImage(value.repository,effect);
  if(!image||image.sha256!==sha256(input.bytes)||image.size!==input.bytes.length
      ||!continuityAuthorityEqual(image,continuityCompanionEffectImage(value.repository,effect)))
    fail('SDC-AUTHORITY-CAS','controlled AFK actual renamed State bytes changed');
  value.renamedStateObservation=Object.freeze({state:image,operation:value.operation,
    executionHandle:value.request.executionHandle,row,contextHandle,memberRef:structuredClone(value.operation.expectedMemberRef)});
  value.reachedStage='after-atomic-State-rename-before-directory-sync';
  fail('SDC-AUTHORITY-HELD','controlled method interruption after actual State rename');
}

export function createSourceOwnedControlledMethodAfkExercisePort(input,runtimePort) {
  try {
    if(!exactKeys(input,new Set(['repository','currentInvocationHandle','fixtureRoot']))
        ||typeof input.fixtureRoot!=='string'||controlledAfkExerciseScope.getStore())
      fail('SDC-AUTHORITY-UNAVAILABLE','unsupported controlled AFK exercise factory');
    const value={repository:continuityAuthorityRepository(input.repository),
      currentInvocationHandle:input.currentInvocationHandle,fixtureRoot:input.fixtureRoot,runtimePort,
      used:false,closed:false,request:null,operation:null,data:null,admissionRow:null,reachedStage:null,
      before:null,after:null,originalResult:null,exerciseResult:null,snapshotError:null,
      ledgerObservationAnchor:null,renamedStateObservation:null};
    const origin=controlledAfkExerciseOrigin(value);value.origin=origin.observed;value.modules=origin.modules;
    const port=Object.freeze({execute(args){
      try {
        if(controlledAfkExercisePorts.get(port)!==value||value.used||value.closed)
          fail('SDC-AUTHORITY-UNAVAILABLE','controlled AFK exercise port already used');
        value.used=true;
        if(!exactKeys(args,new Set(['request','exercise']))||!controlledAfkExerciseIds.has(args.exercise)
            ||!exactKeys(args.request,new Set(['operationHandle','executionHandle','expectedMemberRef','expectedStateSha256','kind','activationId','input'])))
          fail('SDC-AUTHORITY-UNAVAILABLE','unsupported controlled AFK exercise request');
        controlledAfkExerciseOrigin(value);
        const producerPort=createOnboardingContinuityAuthorityProducerPort({repository:value.repository});
        const data=continuityAuthorityPorts.get(producerPort),operation=continuityAuthorityOperation(data,args.request.operationHandle);
        if(operation.legacy||operation.phase!=='armed'||operation.companionExecuting
            ||operation.requesterHandle!==value.origin.requesterHandle
            ||operation.executionHandle!==args.request.executionHandle
            ||continuityAuthorityExecutions.get(args.request.executionHandle)?.operation!==operation
            ||!continuityAuthorityEqual(operation.expectedMemberRef,args.request.expectedMemberRef)
            ||! /^[a-f0-9]{64}$/u.test(args.request.expectedStateSha256??'')
            ||! /^[a-f0-9]{32}$/u.test(args.request.activationId??'')
            ||!['activate','entry','review'].includes(args.request.kind))
          fail('SDC-AUTHORITY-CAS','controlled AFK actual owning request changed');
        const physical=continuityAuthoritySnapshot(value.repository);
        if(physical.observed.stateSha256!==args.request.expectedStateSha256||!physical.observed.sessionCleanup||physical.observed.orphanBinding)
          fail('SDC-AUTHORITY-CAS','controlled AFK State preimage changed');
        continuityAuthorityCurrent(data,operation.requesterHandle);continuityAuthorityCheckJournals(operation);
        value.operation=operation;value.data=data;value.request=args.request;value.exercise=args.exercise;
        if(value.exercise!=='replay-settled-admission')value.before=controlledAfkExerciseSnapshot(value);
        const result=controlledAfkExerciseScope.run(value,()=>producerPort.executeAfkTransaction(args.request));
        value.originalResult=result;
        if(value.exercise!=='replay-settled-admission'){value.exerciseResult=result;value.after=controlledAfkExerciseSnapshot(value);}
      } catch(error) {controlledAfkExerciseRefuse(error);}
      finally {value.closed=true;controlledAfkExercisePorts.delete(port);}
      const privateScopeClosed=controlledAfkExerciseScope.getStore()!==value
        &&(!value.admissionRow||value.admissionRow.closed===true);
      return Object.freeze({schema:'pipeline.afk-method-exercise-observation.v1',exerciseId:value.exercise,
        originalInvocationBindingSha256:value.origin.invocationBindingSha256,
        operationBindingSha256:value.operation.bindingSha256,sourceContextSha256:canonicalSha256(value.modules),
        reachedStage:value.reachedStage,before:value.before,after:value.after,
        originalResult:value.originalResult,exerciseResult:value.exerciseResult,privateScopeClosed});
    }});
    value.port=port;controlledAfkExercisePorts.set(port,value);return port;
  } catch(error) {controlledAfkExerciseRefuse(error);}
}

const controlledContinuityExerciseOwners=new WeakMap();

const controlledContinuityExerciseProbes=new WeakMap();

const controlledContinuityReferenceWrites=new WeakMap();

const controlledContinuityTicketCases=new Set(['AFTICKET001','AFTICKET002','AFTICKET003','AFTICKET004']);

const controlledContinuityRequestKeys=new Set(['operationHandle','executionHandle','expectedMemberRef','expectedStateSha256','entry','argv']);

function controlledContinuityModules() {
  return ['onboarding-continuity.mjs','session-authority-registry.mjs','session-requester-bridge.mjs',
    '../scripts/pipeline-state.mjs','pipeline-state-authority-owner-slot.mjs','pipeline-state-authority-core.mjs','pipeline-state-authority-lock-core.mjs','afk-isolated-repository-custody.mjs'].map(name=>{
      const path=fileURLToPath(new URL(name,import.meta.url));
      return continuityAuthorityFact(path,'controlled-continuity-exercise-source',{pathSha256:canonicalSha256(path)});
    });
}

export function inspectSourceOwnedControlledContinuityExerciseCustodyClaim(input) {
  if(!exactKeys(input,new Set(['exerciseOwnerHandle','repository'])))return null;
  const value=input.exerciseOwnerHandle&&controlledContinuityExerciseOwners.get(input.exerciseOwnerHandle);
  if(!value||value.ownerHandle!==input.exerciseOwnerHandle||value.closed
      ||controlledContinuityExerciseScope.getStore()!==value
      ||!['claiming','settling'].includes(value.custodyPhase)
      ||input.repository?.primaryRoot!==value.repository.primaryRoot
      ||input.repository?.commonDir!==value.repository.commonDir)return null;
  controlledContinuityCurrent(value);
  return Object.freeze({repository:Object.freeze({...value.repository}),exerciseId:value.caseId,
    phase:value.custodyPhase,custodyRefSha256:value.custody.custodySourceRef.receiptSha256,
    sourceContextSha256:canonicalSha256(value.controlModules),
    invocationBindingSha256:value.origin.invocationBindingSha256,
    operationBindingSha256:value.operation.bindingSha256});
}

// Authenticate the genuine publication phase without reopening the obsolete
// predecessor through the ordinary State context getter. No ref is adopted.
function controlledContinuityAuthenticateRefresh(value,owned,stage,witness) {
  const beforeRefresh=stage==='after-live-companion-tickets-before-owner-refresh';
  if(!['after-live-companion-tickets-before-owner-refresh','after-owner-refresh-before-final-inventory'].includes(stage)
      ||!owned||continuityCompanionWitnesses.get(witness)!==owned
      ||owned.stage!==(beforeRefresh?'verified':'refreshed')
      ||owned.value!==continuityCompanionContexts.get(owned.contextHandle)
      ||owned.contextHandle!==continuityCompanionContextScope.getStore()
      ||owned.value.operation!==value.operation||owned.value.executionHandle!==value.request.executionHandle
      ||owned.data!==value.data||owned.port!==value.producerPort||!owned.terminal
      ||value.operation.companionExecuting!==true)
    fail('SDC-AUTHORITY-CAS','controlled companion private refresh phase changed');
  const ticket=inspectSourceOwnedSessionAuthorityCompanionRefresh({boundary:owned.boundary,
    producerPort:owned.port,companionWriteHandle:owned.handle,ownerWitness:witness});
  const changed=new Set();
  for(const change of ticket.members){
    const matches=owned.live.filter(item=>continuityAuthorityEqual(item.memberRef,change.previousMemberRef));
    if(matches.length!==1||changed.has(matches[0]))
      fail('SDC-AUTHORITY-CAS','controlled companion refresh predecessor changed');
    const item=matches[0],records=ticket.memberRecords.filter(record=>continuityAuthorityEqual(record.memberRef,change.memberRef));
    if(records.length!==1||change.memberId!==item.record.memberId||change.memberGeneration!==item.record.memberGeneration
        ||!continuityAuthorityEqual(item.operation.expectedMemberRef,beforeRefresh?item.memberRef:change.memberRef))
      fail('SDC-AUTHORITY-CAS','controlled companion private member pin changed');
    const actual=records[0];
    if(!continuityAuthorityEqual(actual.producerRef,ticket.producerRef)
        ||!continuityAuthorityEqual(actual.catalogueRef,ticket.catalogueRef)
        ||!continuityAuthorityEqual(continuitySharedStateRecord(owned.data,change.memberRef),actual.record)
        ||actual.releaseRef!==null||actual.releaseRecord!==null)
      fail('SDC-AUTHORITY-CAS','controlled companion physical successor changed');
    const {sourceFacts,revision,updatedAt,...identity}=actual.record;
    const {sourceFacts:priorFacts,revision:priorRevision,updatedAt:priorUpdatedAt,...priorIdentity}=item.record;
    if(revision!==priorRevision+1||!continuityAuthorityEqual(identity,priorIdentity)
        ||(item.operation===value.operation&&!continuityAuthorityEqual(owned.value.expectedMemberRef,
          beforeRefresh?item.memberRef:change.memberRef)))
      fail('SDC-AUTHORITY-CAS','controlled companion successor identity changed');
    continuityCompanionConservedFacts(priorFacts,sourceFacts,owned.terminal.effects);
    changed.add(item);
  }
  for(const item of owned.live)if(!changed.has(item)
      &&(!continuityAuthorityEqual(item.operation.expectedMemberRef,item.memberRef)
        ||!continuityAuthorityEqual(continuitySharedStateRecord(owned.data,item.memberRef),item.record)))
    fail('SDC-AUTHORITY-CAS','controlled companion unchanged member changed');
  for(const item of owned.historical)if(!item.releaseRef||!item.releaseRecord
      ||!continuityAuthorityEqual(continuitySharedStateRecord(owned.data,item.memberRef),item.record)
      ||!continuityAuthorityEqual(continuitySharedStateRecord(owned.data,item.releaseRef),item.releaseRecord))
    fail('SDC-AUTHORITY-CAS','controlled companion historical release changed');
}

export function inspectSourceOwnedControlledContinuityTicketProbe(input) {
  if(!exactKeys(input,new Set(['probeHandle','boundary','companionWriteHandle','ownerWitness','repository','stage'])))return null;
  const probe=input.probeHandle&&controlledContinuityExerciseProbes.get(input.probeHandle);
  if(!probe||probe.closed||probe.boundary!==input.boundary||probe.handle!==input.companionWriteHandle
      ||probe.witness!==input.ownerWitness||probe.stage!==input.stage
      ||!continuityAuthorityEqual(probe.value.repository,input.repository))return null;
  const value=controlledContinuityCurrent(probe.value),owned=continuityCompanionWitnesses.get(probe.witness);
  if(!value.claimed||value.stage!==probe.stage||!owned||owned.value.operation!==value.operation
      ||owned.data!==value.data||owned.port!==value.producerPort||owned.handle!==probe.handle
      ||owned.boundary!==probe.boundary||owned.contextHandle!==continuityCompanionContextScope.getStore()
      ||owned.value.executionHandle!==value.request.executionHandle
      ||value.operation.companionExecuting!==true)
    fail('SDC-AUTHORITY-CAS','controlled companion probe ownership changed');
  controlledContinuityAuthenticateRefresh(value,owned,probe.stage,probe.witness);
  return Object.freeze({caseId:value.caseId,producerPort:value.producerPort,
    referenceWriteHandle:value.referenceWriteHandle??null,
    successorReservationOperationHandle:value.successorReservationOperationHandle??null,
    operationBindingSha256:value.operation.bindingSha256,association:value.operation.association});
}

export function observeSourceOwnedControlledContinuityCompanionCheckpoint(input) {
  const value=controlledContinuityExerciseScope.getStore();
  if(!value||controlledContinuityLockCases.has(value.caseId))return;
  if(!exactKeys(input,new Set(['boundary','companionWriteHandle','ownerWitness','stage'])))
    fail('SDC-AUTHORITY-UNAVAILABLE','controlled companion checkpoint closed shape');
  const required=value.caseId==='AFTICKET003'?'after-owner-refresh-before-final-inventory'
    :'after-live-companion-tickets-before-owner-refresh';
  if(input.stage!==required)return;
  controlledContinuityCurrent(value);
  const owned=continuityCompanionWitnesses.get(input.ownerWitness);
  if(value.stage!==null||!value.claimed||!owned||owned.data!==value.data||owned.port!==value.producerPort
      ||owned.value.operation!==value.operation||owned.handle!==input.companionWriteHandle
      ||owned.boundary!==input.boundary||owned.value.executionHandle!==value.request.executionHandle
      ||owned.contextHandle!==continuityCompanionContextScope.getStore()
      ||value.operation.companionExecuting!==true
      ||(input.stage==='after-live-companion-tickets-before-owner-refresh'&&owned.stage!=='verified')
      ||(input.stage==='after-owner-refresh-before-final-inventory'&&owned.stage!=='refreshed'))
    fail('SDC-AUTHORITY-CAS','controlled companion actual checkpoint changed');
  controlledContinuityAuthenticateRefresh(value,owned,input.stage,input.ownerWitness);
  value.stage=input.stage;
  if(value.caseId==='capture-companion-reference'){
    value.capturedWriteHandle=owned.handle;return;
  }
  const probeHandle=Object.freeze({}),probe={value,handle:owned.handle,witness:input.ownerWitness,
    boundary:input.boundary,stage:input.stage,closed:false};
  controlledContinuityExerciseProbes.set(probeHandle,probe);
  try{
    const observed=executeSourceOwnedControlledContinuityTicketProbe({probeHandle});
    value.before=observed.before;value.afterFault=observed.afterFault;
    value.probeResult=observed.probeResult;
    if(observed.targetRef)value.targetPath=join(value.repository.commonDir,observed.targetRef.path.slice(5));
  }finally{probe.closed=true;controlledContinuityExerciseProbes.delete(probeHandle);}
}

function controlledContinuityAdmission(value,request) {
  if(!exactKeys(request,controlledContinuityRequestKeys)||request.entry!=='approve-plan'
      ||!Array.isArray(request.argv)||request.argv[0]!=='approve-plan'||request.argv.length>128
      ||request.argv.some(arg=>typeof arg!=='string'||arg.length>8192)
      ||! /^[a-f0-9]{64}$/u.test(request.expectedStateSha256??''))
    fail('SDC-AUTHORITY-UNAVAILABLE','controlled approval request closed shape');
  controlledAfkExerciseOrigin(value);
  if(!continuityAuthorityEqual(value.controlModules,ocControlCallbacks.continuity()))
    fail('SDC-AUTHORITY-CAS','controlled approval module custody changed');
  const operation=continuityAuthorityOperation(value.data,request.operationHandle);
  if(operation.legacy||operation.phase!=='armed'||operation.companionExecuting
      ||operation.requesterHandle!==value.origin.requesterHandle||operation.executionHandle!==request.executionHandle
      ||continuityAuthorityExecutions.get(request.executionHandle)?.operation!==operation
      ||!continuityAuthorityEqual(operation.expectedMemberRef,request.expectedMemberRef))
    fail('SDC-AUTHORITY-CAS','controlled approval original operation changed');
  continuityAuthorityCurrent(value.data,operation.requesterHandle);continuityAuthorityCheckJournals(operation);
  const state=continuityAuthoritySnapshot(value.repository);
  if(state.observed.stateSha256!==request.expectedStateSha256||!state.observed.sessionCleanup||state.observed.orphanBinding)
    fail('SDC-AUTHORITY-CAS','controlled approval actual State preimage changed');
  const member=continuityAuthorityPrivateRef(value.repository,join(value.repository.commonDir,request.expectedMemberRef.path.slice(5)));
  if(!continuityAuthorityEqual(member,request.expectedMemberRef))
    fail('SDC-AUTHORITY-CAS','controlled approval actual member changed');
  value.request=request;value.operation=operation;
}

function controlledContinuityClaim(value) {
  value.ownerHandle=Object.freeze({});controlledContinuityExerciseOwners.set(value.ownerHandle,value);
  value.custodyPhase='claiming';
  const claimed=continuityExerciseCustody.claimSourceOwnedDisposableAfkRepositoryExercise({
    repositoryCustodyHandle:value.repositoryCustodyHandle,exerciseOwnerHandle:value.ownerHandle});
  if(claimed?.status!=='claimed'||claimed.lifecycle!=='exercise-claimed'
      ||claimed.exerciseId!==value.caseId||claimed.invocationBindingSha256!==value.origin.invocationBindingSha256
      ||claimed.operationBindingSha256!==value.operation.bindingSha256
      ||claimed.custodySourceRef?.receiptSha256!==value.custody.custodySourceRef.receiptSha256
      ||claimed.repository?.primaryRoot!==value.repository.primaryRoot
      ||claimed.repository?.commonDir!==value.repository.commonDir)
    fail('SDC-AUTHORITY-UNAVAILABLE','controlled approval custody claim unavailable');
  value.claimed=true;value.custodyPhase='executing';
}

function controlledContinuitySettle(value) {
  value.privateScopeClosed=false;
  try{
    if(value.claimed){
      value.custodyPhase='settling';
      const settled=continuityExerciseCustody.settleSourceOwnedDisposableAfkRepositoryExercise({
        repositoryCustodyHandle:value.repositoryCustodyHandle,exerciseOwnerHandle:value.ownerHandle});
      const keys=settled&&Object.keys(settled).sort();
      const held=continuityAuthorityEqual(keys,['lifecycle','status'])&&settled.status==='held'&&settled.lifecycle==='held';
      const completed=settled?.status==='settled'&&settled.lifecycle==='completed-with-evidence'
        &&settled.exerciseId===value.caseId&&settled.invocationBindingSha256===value.origin.invocationBindingSha256
        &&settled.operationBindingSha256===value.operation.bindingSha256
        &&settled.custodySourceRef?.receiptSha256===value.custody.custodySourceRef.receiptSha256;
      value.privateScopeClosed=held||completed;
    }
  }catch{value.privateScopeClosed=false;}
  finally{
    value.custodyPhase='closed';value.closed=true;
    if(value.ownerHandle)controlledContinuityExerciseOwners.delete(value.ownerHandle);
    controlledContinuityExercisePorts.delete(value.port);
  }
}

function controlledContinuityExecute(value,args,kind) {
  if(controlledContinuityExercisePorts.get(value.port)!==value||value.used||value.closed
      ||controlledContinuityExerciseScope.getStore())
    fail('SDC-AUTHORITY-UNAVAILABLE','controlled continuity port already used');
  value.used=true;
  const keys=kind==='lock'?new Set(['request','caseId']):kind==='capture'?new Set(['request'])
    :new Set(['request','caseId','referenceOperationHandle','successorReservationOperationHandle']);
  if(!exactKeys(args,keys)||(kind==='lock'&&!controlledContinuityLockCases.has(args.caseId))
      ||(kind==='ticket'&&!controlledContinuityTicketCases.has(args.caseId)))
    fail('SDC-AUTHORITY-UNAVAILABLE','controlled continuity exercise closed shape');
  controlledContinuityAdmission(value,args.request);
  value.caseId=kind==='capture'?'capture-companion-reference':args.caseId;
  if(kind==='ticket'){
    if(value.caseId!=='AFTICKET002'&&args.referenceOperationHandle!==null
        ||value.caseId!=='AFTICKET003'&&args.successorReservationOperationHandle!==null)
      fail('SDC-AUTHORITY-UNAVAILABLE','controlled companion unused selector');
    if(value.caseId==='AFTICKET002'){
      const reference=controlledContinuityReferenceWrites.get(args.referenceOperationHandle);
      if(!reference||reference.operation.operationHandle!==args.referenceOperationHandle
          ||continuityAuthorityOperations.get(args.referenceOperationHandle)!==reference.operation
          ||reference.operation.data!==reference.data||reference.operation===value.operation
          ||reference.repository.primaryRoot===value.repository.primaryRoot
          ||reference.repository.commonDir===value.repository.commonDir
          ||reference.sourceContextSha256!==canonicalSha256(value.controlModules))
        fail('SDC-AUTHORITY-CAS','controlled companion actual prior reference unavailable');
      value.referenceWriteHandle=reference.handle;
    }
    if(value.caseId==='AFTICKET003'){
      const successor=continuityAuthorityOperation(value.data,args.successorReservationOperationHandle);
      if(successor===value.operation||successor.legacy||successor.phase!=='reserved'
          ||successor.requesterHandle!==value.origin.requesterHandle||successor.executionHandle)
        fail('SDC-AUTHORITY-CAS','controlled companion actual pre-bind preparation unavailable');
      value.successorReservationOperationHandle=args.successorReservationOperationHandle;
    }
  }
  return controlledContinuityExerciseScope.run(value,()=>{
    try{
      controlledContinuityClaim(value);
      value.originalResult=value.producerPort.executeCompanionOperation(args.request);
      if(value.originalResult&&typeof value.originalResult.then==='function')
        fail('SDC-AUTHORITY-UNAVAILABLE','controlled companion asynchronous original result');
      if(value.targetPath)value.after=controlledContinuityImages(value);
      if(kind==='capture'&&value.capturedWriteHandle&&value.originalResult?.status==='completed'
          &&value.originalResult.exitCode===0){
        controlledContinuityReferenceWrites.set(args.request.operationHandle,{operation:value.operation,data:value.data,
          handle:value.capturedWriteHandle,repository:{...value.repository},sourceContextSha256:canonicalSha256(value.controlModules)});
        value.referenceCaptured=true;
      }
    }finally{controlledContinuitySettle(value);}
    if(kind==='capture')return Object.freeze({originalResult:value.originalResult,captured:value.referenceCaptured===true});
    return Object.freeze({schema:'pipeline.continuity-method-control-observation.v1',caseId:value.caseId,
      stage:value.stage,invocationBindingSha256:value.origin.invocationBindingSha256,
      operationBindingSha256:value.operation.bindingSha256,custodySourceSha256:value.custody.custodySourceRef.receiptSha256,
      sourceContextSha256:canonicalSha256(value.controlModules),before:value.before,afterFault:value.afterFault,
      after:value.after,originalResult:value.originalResult,probeResult:value.probeResult,privateScopeClosed:value.privateScopeClosed});
  });
}

export function createSourceOwnedControlledContinuityExercisePort(input,runtimePort) {
  try{
    if(!exactKeys(input,new Set(['producerPort','currentInvocationHandle','fixtureRoot','repositoryCustodyHandle']))
        ||controlledContinuityExerciseScope.getStore()||typeof input.fixtureRoot!=='string')
      fail('SDC-AUTHORITY-UNAVAILABLE','controlled continuity factory closed shape');
    const data=continuityAuthorityPorts.get(input.producerPort);
    if(!data)fail('SDC-AUTHORITY-UNAVAILABLE','controlled continuity genuine port required');
    const custody=continuityExerciseCustody.inspectSourceOwnedDisposableAfkRepository({repositoryCustodyHandle:input.repositoryCustodyHandle});
    const repository=continuityAuthorityRepository(data.repository);
    if(custody?.status!=='owned'||!['created','inspected'].includes(custody.lifecycle)
        ||custody.repository?.primaryRoot!==repository.primaryRoot||custody.repository?.commonDir!==repository.commonDir
        ||! /^[a-f0-9]{64}$/u.test(custody.custodySourceRef?.receiptSha256??''))
      fail('SDC-AUTHORITY-UNAVAILABLE','controlled continuity Source-created root custody required');
    const value={data,producerPort:input.producerPort,repository,custody,
      repositoryCustodyHandle:input.repositoryCustodyHandle,currentInvocationHandle:input.currentInvocationHandle,
      fixtureRoot:input.fixtureRoot,runtimePort,used:false,closed:false,claimed:false,caseId:null,stage:null,
      request:null,operation:null,ownerHandle:null,custodyPhase:null,targetPath:null,auxiliaryPath:null,
      before:null,afterFault:null,after:null,originalResult:null,probeResult:null,privateScopeClosed:false};
    const origin=controlledAfkExerciseOrigin(value);value.origin=origin.observed;value.modules=origin.modules;
    value.controlModules=ocControlCallbacks.continuity();
    const port=Object.freeze({
      executeApprovalLockCase:args=>controlledContinuityExecute(value,args,'lock'),
      captureCompanionReference:args=>controlledContinuityExecute(value,args,'capture'),
      executeCompanionTicketCase:args=>controlledContinuityExecute(value,args,'ticket'),
    });
    value.port=port;controlledContinuityExercisePorts.set(port,value);return port;
  }catch(error){controlledAfkExerciseRefuse(error);}
}

// Source-owned production verification custody. Bind only captures; it adds no bind prerequisite.
const continuityVerificationOwners=new WeakMap();

const continuityVerificationAssociations=new WeakMap();

const continuityVerificationAttempts=new WeakMap();

const continuityVerificationPortStates=new WeakMap();

const CONTINUITY_VERIFICATION_TTL=120000;

function continuityVerificationUnavailable(code){return Object.freeze({status:'unavailable',code});}

function continuityVerificationCode(error,fallback='OSV-OWNER-UNAVAILABLE'){
  return OWNED_VERIFICATION_CODES.includes(error?.code)?error.code:fallback;
}

function continuityVerificationFloorEqual(a,b){
  if(!ownedVerificationSameProcess(a?.controllerIdentity,b?.controllerIdentity))return false;
  const strip=value=>Object.fromEntries(Object.entries(value).filter(([key])=>key!=='controllerIdentity'));
  return continuityAuthorityEqual(strip(a),strip(b));
}

function continuityVerificationInvocationProcess(actual,original){
  if(process.platform==='win32')return actual?.platform==='win32'&&original?.pid===actual.pid
    &&original.startIdentitySha256===ownedVerificationDigest({start:actual.start,bootIdentity:actual.bootIdentity});
  return actual&&!['Z','X'].includes(actual.state)&&original?.pid===actual.pid
    &&original.startIdentitySha256===ownedVerificationDigest({start:actual.start,bootSha256:actual.bootSha256});
}

function continuityVerificationOwnerRead(owned,runtimePort){
  const {repository,port,data,prepared,executed}=owned;
  if(continuityAuthorityPorts.get(port)!==data||data.repository!==repository&& !continuityAuthorityEqual(data.repository,repository))
    ownedVerificationFail('OSV-OWNER-UNAVAILABLE');
  const operation=continuityAuthorityOperation(data,prepared.operationHandle);
  if(operation.legacy||operation.phase!=='armed'||operation.companionExecuting
    ||operation.executionHandle!==executed.executionHandle||continuityAuthorityExecutions.get(executed.executionHandle)?.operation!==operation
    ||continuityVerificationCaptured.get(prepared.operationHandle)!==owned)ownedVerificationFail('OSV-OWNER-UNAVAILABLE');
  const active=inspectSourceOwnedCurrentAuthorityContext({repository});
  if(active.status!=='bound'||active.runtimePort!==runtimePort||active.requesterHandle!==operation.requesterHandle
    ||!active.currentInvocationHandle||active.assurance==='controlled-unit-method')ownedVerificationFail('OSV-OWNER-UNAVAILABLE');
  const requester=continuityAuthorityCurrent(data,operation.requesterHandle);
  if(requester.assurance==='controlled-unit-method'||!continuityAuthorityEqual(operation.association.target,
    {sessionId:requester.sessionId,descriptorSha256:requester.descriptorSha256,ownerNonceSha256:requester.ownerNonceSha256}))ownedVerificationFail('OSV-OWNER-UNAVAILABLE');
  continuityAuthorityCheckJournals(operation);
  const snapshot=continuityAuthoritySnapshot(repository),state=snapshot.observed.state,lifecycle=derivePlanLifecycle(state);
  if(!snapshot.observed.neutral||snapshot.observed.mode!=='active'||snapshot.observed.orphanBinding||snapshot.release.status!=='absent'
    ||!continuityAuthorityEqual(snapshot.observed.sessionCleanup,{sessionId:requester.sessionId,descriptorSha256:requester.descriptorSha256})
    ||!lifecycle.ok||lifecycle.approvalCurrent!==true||!['approved','implementing'].includes(lifecycle.status)||state.planApproved!==true)
    ownedVerificationFail('OSV-COURSE-UNAVAILABLE');
  const approvalRefs=[readOwnedVerificationPhysicalFile(resolve(repository.primaryRoot,state.activeFeature.planPath),{root:repository.primaryRoot}).ref];
  const acceptedRef=state.planApproval?.acceptedContract;
  // Use the existing accepted-policy reader; no additional signature or METHOD requirement.
  if(acceptedRef){const accepted=readSanctionedAcceptedContract({dir:repository.primaryRoot,envelopePath:acceptedRef.path});
    if(!accepted.ok||accepted.envelopeSha256!==acceptedRef.sha256)ownedVerificationFail('OSV-COURSE-UNAVAILABLE');
    approvalRefs.push(readOwnedVerificationPhysicalFile(resolve(repository.primaryRoot,acceptedRef.path),{root:repository.primaryRoot}).ref);}
  const member=withSessionAuthorityBoundary({repository},boundary=>inspectSourceOwnedSessionAuthorityMember({boundary,
    producerPort:port,memberHandle:operation.memberHandle,operationHandle:prepared.operationHandle,expectedMemberRef:operation.expectedMemberRef}));
  const requesterFloor=inspectSourceOwnedContinuityVerificationRequesterFloor({repository,requesterHandle:operation.requesterHandle,
    currentInvocationHandle:active.currentInvocationHandle,runtimePort});
  if(!continuityAuthorityEqual(requesterFloor.repository,repository)||!continuityAuthorityEqual(requesterFloor.currentRequester,active.currentRequester)
    ||requesterFloor.invocationBindingSha256!==active.invocationBindingSha256
    ||!continuityVerificationInvocationProcess(requesterFloor.controllerIdentity,active.controllerIdentity))ownedVerificationFail('OSV-OWNER-UNAVAILABLE');
  return {repository,operation,active,requester,requesterFloor,member,snapshot,approvalRefs,
    selectedStateRef:readOwnedVerificationPhysicalFile(snapshot.observed.path,{root:repository.primaryRoot}).ref,
    course:{featureId:state.activeFeature.id,planPath:state.activeFeature.planPath,lifecycle:lifecycle.status,
      approvalSha256:ownedVerificationDigest({approval:state.planApproval,submission:state.planSubmission,revocation:state.planRevocation??null,
        lifecycle,continuity:state.continuity,approvalRefs})}};
}

export function acquireSourceOwnedContinuityVerificationOwner(input){
  if(!ownedVerificationExact(input,['runtimePort']))return continuityVerificationUnavailable('OSV-OWNER-UNAVAILABLE');
  let found=null;for(const owned of continuityAuthorityDirectBindings.values()){
    try{const current=continuityVerificationOwnerRead(owned,input.runtimePort);if(found)return continuityVerificationUnavailable('OSV-OWNER-UNAVAILABLE');found={owned,current};}catch{}
  }
  if(!found)return continuityVerificationUnavailable('OSV-OWNER-UNAVAILABLE');
  const ownerHandle=Object.freeze({});continuityVerificationOwners.set(ownerHandle,{owned:found.owned,runtimePort:input.runtimePort});
  return Object.freeze({status:'acquired',ownerHandle});
}

export function inspectSourceOwnedContinuityVerificationOwner(input){
  if(!ownedVerificationExact(input,['ownerHandle','runtimePort']))return continuityVerificationUnavailable('OSV-OWNER-UNAVAILABLE');
  try{const row=continuityVerificationOwners.get(input.ownerHandle);if(!row||row.runtimePort!==input.runtimePort)ownedVerificationFail('OSV-OWNER-UNAVAILABLE');
    const c=continuityVerificationOwnerRead(row.owned,input.runtimePort);
    return Object.freeze({status:'current',repository:c.repository,course:ownedVerificationFreeze(c.course),
      issuer:Object.freeze({producerPort:row.owned.port,operationHandle:c.operation.operationHandle,executionHandle:c.operation.executionHandle,
        memberHandle:c.operation.memberHandle,expectedMemberRef:structuredClone(c.operation.expectedMemberRef)})});
  }catch(error){return continuityVerificationUnavailable(continuityVerificationCode(error));}
}

export function registerSourceOwnedCourseVerificationAssociation(input){
  if(!ownedVerificationExact(input,['ownerHandle','runtimePort','taskPreparationHandle']))ownedVerificationFail('OSV-ASSOCIATION-UNAVAILABLE');
  const owner=continuityVerificationOwners.get(input.ownerHandle);if(!owner||owner.runtimePort!==input.runtimePort)ownedVerificationFail('OSV-OWNER-UNAVAILABLE');
  const current=continuityVerificationOwnerRead(owner.owned,input.runtimePort);
  const event=inspectSourceOwnedTaskVerificationPreparation(input);
  if(!continuityAuthorityEqual(event.course,current.course))ownedVerificationFail('OSV-INPUT-DRIFT');
  let associations=continuityVerificationAssociations.get(current.operation);if(!associations){associations=new Map();continuityVerificationAssociations.set(current.operation,associations);}
  const suiteId=event.registered.selectedSuite.name;if(associations.has(suiteId)||associations.size>=128)ownedVerificationFail('OSV-ASSOCIATION-UNAVAILABLE');
  const association={ownerHandle:input.ownerHandle,runtimePort:input.runtimePort,event,course:current.course,operation:current.operation,
    stateRef:current.selectedStateRef,requesterFloor:current.requesterFloor};
  association.sha256=ownedVerificationDigest({event,course:current.course,member:current.member,requesterFloor:current.requesterFloor});
  associations.set(suiteId,association);
  return Object.freeze({status:'registered',suiteId,associationSha256:association.sha256});
}

function continuityVerificationAssociationRead(owned,runtimePort,suiteId){
  const current=continuityVerificationOwnerRead(owned,runtimePort),association=continuityVerificationAssociations.get(current.operation)?.get(suiteId);
  if(!association||association.runtimePort!==runtimePort||association.operation!==current.operation)ownedVerificationFail('OSV-ASSOCIATION-UNAVAILABLE');
  const registered=readOwnedVerificationRegistration(current.repository,suiteId);
  if(!continuityAuthorityEqual(registered,association.event.registered)||!continuityAuthorityEqual(current.course,association.course)
    ||!continuityAuthorityEqual(current.selectedStateRef,association.stateRef)
    ||!continuityVerificationFloorEqual(current.requesterFloor,association.requesterFloor))ownedVerificationFail('OSV-INPUT-DRIFT');
  recheckOwnedVerificationPhysicalRefs(association.event.closure);
  return {current,association,registered};
}

function continuityVerificationBinding(owned,runtimePort,suiteId){
  const {current:c,association:a,registered:r}=continuityVerificationAssociationRead(owned,runtimePort,suiteId);
  const moduleRoot=resolve(dirname(fileURLToPath(new URL("./onboarding-continuity.mjs", import.meta.url))),'..');
  const executable=readOwnedVerificationPhysicalFile(realpathSync(process.execPath),{maxBytes:256*1024*1024}).ref;
  const fixed=(path,args)=>({module:readOwnedVerificationPhysicalFile(path).ref,executable,
    argv:[...process.execArgv,path,...args],cwd:c.repository.primaryRoot});
  const executor=fixed(join(moduleRoot,'scripts','owned-continuity-verification.mjs'),['--consume-owned-verification','--channel-fd','4']);
  const guard=fixed(join(moduleRoot,'hooks','guard-lifecycle-ready.mjs'),['--runner','codex','--consume-owned-verification-guard','--channel-fd','4']);
  const quote=s=>"'"+String(s).replaceAll("'",process.platform==='win32'?"''":"'\\''")+"'";
  const command=(process.platform==='win32'?'& ':'')+[executable.path,...executor.argv].map(quote).join(' ');
  const sourceClosure=[...a.event.closure];
  // Bind the issuer and authentic channel/executor Source as well as the suite's own static closure.
  const moduleSources=collectOwnedVerificationSourceModules({primaryRoot:resolve(moduleRoot,'..','..')},[fileURLToPath(new URL("./onboarding-continuity.mjs", import.meta.url)),join(moduleRoot,'lib','owned-continuity-verification.mjs'),
    join(moduleRoot,'lib','session-requester-bridge.mjs'),join(moduleRoot,'lib','codex-host-process-journal.mjs'),
    join(moduleRoot,'lib','session-authority-registry.mjs'),join(moduleRoot,'scripts','pipeline-state.mjs'),
    join(moduleRoot,'scripts','verify-journal.mjs'),guard.module.path,executor.module.path]);
  for(const ref of moduleSources)if(!sourceClosure.some(item=>item.path===ref.path))sourceClosure.push(ref);
  sourceClosure.sort((x,y)=>x.path.localeCompare(y.path));
  const course={...c.course,taskRegistrationSha256:a.event.taskRegistrationSha256};
  const binding={schema:'pipeline.owned-continuity-verification.binding.v1',repository:c.repository,candidate:r.candidate,
    requester:structuredClone(c.active.currentRequester),invocation:{sourceRef:c.active.sourceRef,invocationBindingSha256:c.active.invocationBindingSha256,
      controllerIdentity:c.requesterFloor.controllerIdentity,assurance:c.active.assurance},requesterFloor:c.requesterFloor,
    course,courseSha256:ownedVerificationDigest(course),selectedStateRef:c.selectedStateRef,approvalRefs:c.approvalRefs,
    member:c.member,registration:r.registration,associationSha256:a.sha256,suiteSha256:ownedVerificationDigest({suite:r.selectedSuite,closure:a.event.closure,candidateBlobs:a.event.candidateBlobs}),
    selectedSuite:r.selectedSuite,sourceClosure,guard,executor,command,commandSha256:sha256(command),
    journalInputs:{gitCommonDir:c.repository.commonDir,repoRoot:c.repository.primaryRoot,candidate:r.candidate,suites:[r.selectedSuite],
      policyInputs:{courseSha256:ownedVerificationDigest(course),associationSha256:a.sha256,closureSha256:ownedVerificationDigest(sourceClosure),
        registrationSha256:r.registration.physicalRef.sha256,attemptNonce:randomBytes(32).toString('hex')}}};
  return ownedVerificationFreeze(binding);
}

export function createSourceOwnedContinuityVerificationPort(input,runtimePort){
  if(!ownedVerificationExact(input,['producerPort','operationHandle','executionHandle','memberHandle','expectedMemberRef']))ownedVerificationFail('OSV-OWNER-UNAVAILABLE');
  const owned=continuityVerificationCaptured.get(input.operationHandle);if(!owned||owned.port!==input.producerPort)ownedVerificationFail('OSV-OWNER-UNAVAILABLE');
  const current=continuityVerificationOwnerRead(owned,runtimePort);
  if(current.operation.executionHandle!==input.executionHandle||current.operation.memberHandle!==input.memberHandle
    ||!continuityAuthorityEqual(current.operation.expectedMemberRef,input.expectedMemberRef))ownedVerificationFail('OSV-OWNER-UNAVAILABLE');
  const port=Object.freeze({async execute(request){
    if(!ownedVerificationExact(request,['suiteId'])||typeof request.suiteId!=='string')return continuityVerificationUnavailable('OSV-ASSOCIATION-UNAVAILABLE');
    const state=continuityVerificationPortStates.get(port);if(state.used)return continuityVerificationUnavailable('OSV-REPLAY');state.used=true;
    let handle;try{const binding=continuityVerificationBinding(owned,runtimePort,request.suiteId);handle=Object.freeze({});
      continuityVerificationAttempts.set(handle,{owned,runtimePort,suiteId:request.suiteId,binding,bindingSha256:ownedVerificationDigest(binding),
        deadline:performance.now()+CONTINUITY_VERIFICATION_TTL,state:'pending',claimedChallenge:null,executorChallenge:null,result:null});
      // All physical Registry callbacks have returned before this real asynchronous child course.
      const result=await spawnSourceOwnedContinuityVerificationChild({verificationAttemptHandle:handle},runtimePort);
      const attempt=continuityVerificationAttempts.get(handle);
      if(attempt.state==='expired'||(!['succeeded','failed'].includes(attempt.state)&&performance.now()>=attempt.deadline)){
        attempt.state='expired';return continuityVerificationUnavailable('OSV-EXPIRED');}
      if(!['succeeded','failed'].includes(attempt.state)){
        attempt.state='failed';return continuityVerificationUnavailable('OSV-TERMINAL-UNAVAILABLE');}
      return attempt.result??result;
    }catch(error){if(handle){const attempt=continuityVerificationAttempts.get(handle);
      if(attempt&&(attempt.state==='expired'||(!['succeeded','failed'].includes(attempt.state)&&performance.now()>=attempt.deadline))){
        attempt.state='expired';return continuityVerificationUnavailable('OSV-EXPIRED');}
      if(attempt&&!['succeeded','failed','expired'].includes(attempt.state))attempt.state='failed';}
      return continuityVerificationUnavailable(continuityVerificationCode(error,'OSV-VERIFY-FAILED'));}
  }});continuityVerificationPortStates.set(port,{used:false});return port;
}

function continuityVerificationAttemptRead(input){
  if(!ownedVerificationExact(input,['verificationAttemptHandle','runtimePort']))ownedVerificationFail('OSV-OWNER-UNAVAILABLE');
  const a=continuityVerificationAttempts.get(input.verificationAttemptHandle);
  if(!a||a.runtimePort!==input.runtimePort||!['pending','claimed','running'].includes(a.state))ownedVerificationFail('OSV-REPLAY');
  if(performance.now()>=a.deadline){a.state='expired';ownedVerificationFail('OSV-EXPIRED');}
  const {current,registered}=continuityVerificationAssociationRead(a.owned,a.runtimePort,a.suiteId);
  if(!continuityAuthorityEqual(current.member,a.binding.member)||!continuityAuthorityEqual(current.selectedStateRef,a.binding.selectedStateRef)
    ||!continuityVerificationFloorEqual(current.requesterFloor,a.binding.requesterFloor)||!continuityAuthorityEqual(registered.candidate,a.binding.candidate))ownedVerificationFail('OSV-INPUT-DRIFT');
  recheckOwnedVerificationPhysicalRefs([...a.binding.sourceClosure,a.binding.selectedStateRef,...a.binding.approvalRefs,a.binding.registration.physicalRef,
    a.binding.executor.executable,a.binding.requesterFloor.program.executable,a.binding.requesterFloor.program.module]);return a;
}

export function inspectSourceOwnedContinuityVerificationAttempt(input){
  try{const a=continuityVerificationAttemptRead(input);return Object.freeze({status:'current',state:a.state,bindingSha256:a.bindingSha256,
    binding:a.binding,deadlineRemainingMs:Math.max(1,Math.floor(a.deadline-performance.now()))});}
  catch(error){const a=continuityVerificationAttempts.get(input?.verificationAttemptHandle);
    if(a&&a.runtimePort===input?.runtimePort&&['pending','claimed','running'].includes(a.state))a.state='failed';
    return continuityVerificationUnavailable(continuityVerificationCode(error));}
}

function continuityVerificationExchange(input,phase){
  const handleKey=phase==='guard-challenge'?'guardExchangeHandle':phase==='executor-challenge'?'executorExchangeHandle':'terminalExchangeHandle';
  if(!ownedVerificationExact(input,['verificationAttemptHandle','runtimePort',handleKey]))ownedVerificationFail('OSV-EXCHANGE-UNAVAILABLE');
  const a=continuityVerificationAttemptRead({verificationAttemptHandle:input.verificationAttemptHandle,runtimePort:input.runtimePort});
  const e=inspectSourceOwnedContinuityVerificationExchange({exchangeHandle:input[handleKey]});
  const failedTerminal=phase==='terminal'&&e.terminal?.journal===null;
  const kind=failedTerminal?e.kind:(phase==='guard-challenge'?'guard':'executor');
  if(!['guard','executor'].includes(kind))ownedVerificationFail('OSV-EXCHANGE-UNAVAILABLE');
  const selected=kind==='guard'?a.binding.guard:a.binding.executor;
  if(e.verificationAttemptHandle!==input.verificationAttemptHandle||e.runtimePort!==input.runtimePort||e.phase!==phase
    ||e.kind!==kind||e.bindingSha256!==a.bindingSha256
    ||!SHA256_RE.test(e.challengeSha256??'')||!ownedVerificationSameProcess(a.binding.invocation.controllerIdentity,e.controllerIdentity)
    ||!continuityAuthorityEqual(e.executable,selected.executable)||!continuityAuthorityEqual(e.argv,selected.argv)
    ||e.cwd!==selected.cwd||e.commandSha256!==a.binding.commandSha256)ownedVerificationFail('OSV-EXCHANGE-UNAVAILABLE');
  return {a,e};
}

export function claimSourceOwnedContinuityVerificationAttempt(input){
  try{const {a,e}=continuityVerificationExchange(input,'guard-challenge');if(a.state!=='pending')ownedVerificationFail('OSV-REPLAY');
    a.state='claimed';a.claimedChallenge=e.challengeSha256;return Object.freeze({status:'claimed',bindingSha256:a.bindingSha256});
  }catch(error){const a=continuityVerificationAttempts.get(input?.verificationAttemptHandle);
    if(a&&a.runtimePort===input?.runtimePort&&a.state==='pending')a.state='failed';
    return continuityVerificationUnavailable(continuityVerificationCode(error,'OSV-EXCHANGE-UNAVAILABLE'));}
}

export function startSourceOwnedContinuityVerificationAttempt(input){
  try{const {a,e}=continuityVerificationExchange(input,'executor-challenge');if(a.state!=='claimed'||e.challengeSha256===a.claimedChallenge)ownedVerificationFail('OSV-REPLAY');
    a.state='running';a.executorChallenge=e.challengeSha256;return Object.freeze({status:'running',bindingSha256:a.bindingSha256});
  }catch(error){const a=continuityVerificationAttempts.get(input?.verificationAttemptHandle);
    if(a&&a.runtimePort===input?.runtimePort&&a.state==='claimed')a.state='failed';
    return continuityVerificationUnavailable(continuityVerificationCode(error,'OSV-EXCHANGE-UNAVAILABLE'));}
}

export function completeSourceOwnedContinuityVerificationAttempt(input){
  let a;try{const observed=continuityVerificationExchange(input,'terminal');a=observed.a;const e=observed.e;
    if(e.terminal?.journal===null){
      if(!['pending','claimed','running'].includes(a.state))ownedVerificationFail('OSV-REPLAY');
      a.state='failed';a.result=Object.freeze({status:'failed',code:'OSV-VERIFY-FAILED',terminal:structuredClone(e.terminal)});return a.result;
    }
    if(a.state!=='running'||e.challengeSha256!==a.executorChallenge||!e.terminal)ownedVerificationFail('OSV-TERMINAL-UNAVAILABLE');
    const terminal=e.terminal;
    const journal=terminal.journal;
    const ok=terminal.outerClose?.closeObserved===true&&terminal.outerClose?.code===0
      &&terminal.outerClose?.signal===null&&terminal.outerClose?.errorCode===null
      &&continuityAuthorityEqual(terminal.outerClose.childIdentity,e.childIdentity)
      &&journal?.terminal?.status==='passed'&&journal?.steps?.length===1
      &&journal.dispatchedSuiteCount===1&&journal.steps[0].exitCode===0&&journal.steps[0].reused===false
      &&continuityAuthorityEqual(journal.candidate??journal.manifest?.candidate,a.binding.candidate);
    a.state=ok?'succeeded':'failed';a.result=Object.freeze({status:a.state,code:ok?null:'OSV-VERIFY-FAILED',terminal:structuredClone(terminal)});return a.result;
  }catch(error){a??=continuityVerificationAttempts.get(input?.verificationAttemptHandle);if(a&&a.runtimePort===input?.runtimePort&&!['succeeded','failed','expired'].includes(a.state))a.state='failed';
    return continuityVerificationUnavailable(continuityVerificationCode(error,'OSV-TERMINAL-UNAVAILABLE'));}
}

if (true) { ocControlCallbacks.afk = controlledAfkExerciseSourceContext; ocControlCallbacks.continuity = controlledContinuityModules; }
