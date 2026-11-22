// SPDX-License-Identifier: SUL-1.0
// Guard module "onboarding-continuity-c34-4" (layer 3), split out of onboarding-continuity.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { executeSourceOwnedAfkHostTransaction } from "./afk-transaction-host.mjs";
import { parseAfkLedgerGeneration, createAfkLedgerAuthorityProducerPort } from "./afk-ledger.mjs";
import { observeAfkGitAuthority } from "./afk-git-adapter.mjs";
import { closeSync, constants, fsyncSync, lstatSync, openSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { observeOwnedSessionDescriptorOwnerHandle, observeOwnedSessionDescriptorClosureHandle, inspectOwnedSessionDescriptorClosure, inspectSignedDescriptorCustodyRepository } from "./worktree-lifecycle.mjs";
import { inspectSourceOwnedCurrentAuthorityContext, inspectSourceOwnedRequesterInvocation, withSourceOwnedRetiredOwnerTerminalContext } from "./session-requester-bridge.mjs";
import { withSessionAuthorityBoundary, advanceSessionAuthorityMember, releaseSessionAuthorityMember, inspectSourceOwnedSessionAuthorityProducerRecord, inspectSourceOwnedSessionAuthorityMemberRecord, advanceSourceOwnedRetiredSessionAuthorityMember, inspectSourceOwnedRetiredSessionAuthorityMember } from "./session-authority-registry.mjs";
import { statePath as statePathForMethod } from "./pipeline-state-core.mjs";
import { runSanctionedPipelineState } from "./pipeline-state-authority-owner-slot.mjs";
import { AsyncLocalStorage } from "node:async_hooks";
import { canonicalJson, canonicalSha256, continuityAuthorityEqual, continuityAuthorityRepository, exactKeys, fail, sha256 } from "./onboarding-continuity-support.mjs";
import { DEFAULT_SESSION_CLEANUP_SCRIPT, assertPrivateCleanupFile, privateCleanupPaths } from "./onboarding-continuity-session-cleanup-private.mjs";
import { releaseOnboardingSessionCleanupInternal } from "./onboarding-continuity-session-cleanup-release.mjs";
import { CONTINUITY_COMPANION_ENTRIES, continuityAuthorityCheckJournals, continuityAuthorityCurrent, continuityAuthorityExecutions, continuityAuthorityFact, continuityAuthorityInternalWriter, continuityAuthorityOperation, continuityAuthorityOperations, continuityAuthorityPrivateRef, continuityCompanionContextScope, continuityCompanionContexts, continuityCompanionCurrent, continuityReadRetiredOwner, continuityRetainedOwnerInvocations, continuityRetiredOwnerScope } from "./onboarding-continuity-c34-2.mjs";
import { continuityAfkAdmissions, continuityAuthorityDirectBindings, continuityAuthorityHandle, continuityAuthoritySnapshot, continuityAuthorityTerminals, continuityAuthorityUnavailable, continuityAuthorityWriterRun, continuityCompanionEffectImage, continuitySharedStateLogicalLegacyKey, continuitySharedStateRecord } from "./onboarding-continuity-c34-3.mjs";

/**
 * Validate one explicit kickoff language answer. Mirrors `validateKickoffGoal`
 * below: an explicit, structurally-required kickoff input gets its own
 * validator rather than an inline enum check, so a caller that passes a
 * malformed value fails here instead of silently corrupting the PRD language
 * marker or `continuity.runtime.humanFacingLanguage`.
 */
export function validateKickoffLanguage(language) {
  if (!["de", "en"].includes(language)) {
    fail("KICKOFF-LANGUAGE-INVALID", "language must be de or en");
  }
  return language;
}

export function projectGoal(goal) {
  return goal.split("\n").map((line) => `> ${line}`).join("\n");
}

export function nextActionBlock(bodyLines) {
  return ["## Next action", "", ...bodyLines, ""].join("\n");
}

export const NEXT_ACTION_BLOCK_END = "<!-- pipeline:next-action:end -->";

export const ocControlCallbacks = { afk: null, continuity: null };

// Source-owned basic continuity authority. Controlled transitions requiring an
// accepted plan, consumed review and audited close are separate prerequisites.
export const continuityAuthorityPorts = new WeakMap();

export function continuityAuthorityJournal(operation,stage,value) {
  const paths = privateCleanupPaths(operation.data.repository.primaryRoot);
  const path = join(paths.directory,`continuity-authority-${stage}-${operation.id}.json`);
  const body = {schema:'pipeline.continuity-authority-observation.v1',stage,
    repositorySha256:canonicalSha256({primaryRoot:operation.data.repository.primaryRoot,commonDir:operation.data.repository.commonDir}),bindingSha256:operation.bindingSha256,
    association:operation.association,source:value};
  const fd = openSync(path,constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,0o600);
  try { writeFileSync(fd,canonicalJson(body)); fsyncSync(fd); } finally { closeSync(fd); }
  const ref = continuityAuthorityPrivateRef(operation.data.repository,path);
  operation.journalRefs.push(ref);
  return ref;
}

export function continuityAuthorityFinish(data,port,{operationHandle,executionHandle,entry,input,expectedMemberRef}) {
      try {
        const operation = continuityAuthorityOperation(data,operationHandle);
        if (continuityAuthorityExecutions.get(executionHandle)?.operation !== operation
            || operation.executionHandle !== executionHandle || operation.phase !== 'armed'
            || entry !== 'release' || !exactKeys(input,new Set(['expectedStateSha256','expectedRevision'])))
          fail('SDC-AUTHORITY-CAS','continuity terminal origin or entry');
        continuityAuthorityCurrent(data,operation.requesterHandle);
        return withSessionAuthorityBoundary({repository:data.repository},boundary=>{
          const retired=continuityRetiredOwnerScope.getStore()?.entry==='release';
          const currentMember=(retired?inspectSourceOwnedRetiredSessionAuthorityMember:advanceSessionAuthorityMember)({boundary,producerPort:port,memberHandle:operation.memberHandle,expectedMemberRef,operationHandle});
          operation.expectedMemberRef=currentMember.memberRef;
          const tuple = {sessionId:operation.association.target.sessionId,descriptorSha256:operation.association.target.descriptorSha256};
          const ownerResult = continuityAuthorityWriterRun(operation,'release',()=>releaseOnboardingSessionCleanup({rootDir:data.repository.primaryRoot,...input,sessionCleanup:tuple}));
          operation.terminalOwnerResult = ownerResult;
          const snapshot = continuityAuthoritySnapshot(data.repository);
          if (snapshot.observed.sessionCleanup !== null || snapshot.observed.orphanBinding)
            fail('SDC-AUTHORITY-HELD','continuity writer retained binding');
          continuityAuthorityJournal(operation,'terminal',{ownerResult,stateSha256:snapshot.observed.stateSha256});
          operation.phase = 'terminal-observed';
          const terminalHandle = continuityAuthorityHandle(continuityAuthorityTerminals,
            {operation,memberships:continuityAuthoritySnapshot(data.repository).memberships});
          const terminalMember=(retired?advanceSourceOwnedRetiredSessionAuthorityMember:advanceSessionAuthorityMember)({boundary,producerPort:port,memberHandle:operation.memberHandle,expectedMemberRef,operationHandle});
          operation.expectedMemberRef=terminalMember.memberRef;
          return {status:'observed',terminalHandle,sourceRefs:[...operation.journalRefs]};
        });
      } catch (error) { return continuityAuthorityUnavailable('continuity-finish',error); }
}

export function continuityAuthorityDirectKey(repository,tuple) {
  return canonicalSha256({primaryRoot:repository.primaryRoot,commonDir:repository.commonDir,tuple});
}

export function continuityAuthorityReadMemberRef(repository,original) {
  if(!original||typeof original.path!=='string'||!original.path.startsWith('.git/agent-pipeline/session-authority/members/onboarding-continuity/'))
    fail('SDC-AUTHORITY-CAS','continuity member path');
  return continuityAuthorityPrivateRef(repository,join(repository.commonDir,original.path.slice(5)));
}

export function releaseOnboardingSessionCleanup(request={}) {
  if(continuityAuthorityInternalWriter(request,'release'))return releaseOnboardingSessionCleanupInternal(request);
  const repository=continuityAuthorityRepository(inspectSignedDescriptorCustodyRepository(request.rootDir));
  const owned=continuityAuthorityDirectBindings.get(continuityAuthorityDirectKey(repository,request.sessionCleanup));
  if(!owned||!continuityAuthorityEqual(repository,owned.repository))
    fail('SDC-AUTHORITY-UNAVAILABLE',`continuity owning execution recovery required before release; read the typed recovery with node ${DEFAULT_SESSION_CLEANUP_SCRIPT} plan-recovery --repo ${repository.primaryRoot} and run the action it names`);
  const memberRef=continuityAuthorityReadMemberRef(repository,owned.reserved.memberRef),operation=continuityAuthorityOperations.get(owned.prepared.operationHandle);
  const finish=()=>continuityAuthorityFinish(owned.data,owned.port,{operationHandle:owned.prepared.operationHandle,
    executionHandle:owned.executed.executionHandle,entry:'release',
    input:{expectedStateSha256:request.expectedStateSha256,expectedRevision:request.expectedRevision},expectedMemberRef:memberRef});
  const retired=inspectOwnedSessionDescriptorClosure({repository,target:operation.association.target}).assurance==='physical-owner-retirement';
  const terminal=retired?runOwnedContinuityRetiredTerminal(operation,'release',finish):finish();
  if(terminal.status!=='observed')fail(terminal.code,`continuity owning release failed; read the typed recovery with node ${DEFAULT_SESSION_CLEANUP_SCRIPT} plan-recovery --repo ${repository.primaryRoot} and run the action it names`);
  withSessionAuthorityBoundary({repository},boundary=>releaseSessionAuthorityMember({boundary,producerPort:owned.port,
    memberHandle:owned.reserved.memberHandle,expectedMemberRef:continuityAuthorityReadMemberRef(repository,memberRef),
    terminalHandle:terminal.terminalHandle}));
  continuityAuthorityDirectBindings.delete(continuityAuthorityDirectKey(repository,request.sessionCleanup));
  return operation.terminalOwnerResult;
}

// The real bind writer has already created this tuple under its owning source
// operation. Join that actual lifetime rather than inventing a second legacy
// operation for the same newly written private binding.
export function continuityJoinActualBoundCleanupOwner(operation,executionHandle) {
  const data=operation.data;
  if (operation.legacy || operation.phase!=='armed'
      || continuityAuthorityOperations.get(operation.operationHandle)!==operation
      || continuityAuthorityExecutions.get(executionHandle)?.operation!==operation
      || operation.executionHandle!==executionHandle)
    fail('SDC-AUTHORITY-CAS','actual continuity bind execution required');
  const requester=continuityAuthorityCurrent(data,operation.requesterHandle);
  const target=operation.association.target;
  if (operation.association.state!=='bound'
      || !continuityAuthorityEqual(target,{sessionId:requester.sessionId,
        descriptorSha256:requester.descriptorSha256,ownerNonceSha256:requester.ownerNonceSha256}))
    fail('SDC-AUTHORITY-CAS','actual continuity bind requester changed');
  continuityAuthorityCheckJournals(operation);
  const snapshot=continuityAuthoritySnapshot(data.repository);
  const tuple={sessionId:target.sessionId,descriptorSha256:target.descriptorSha256};
  if (!continuityAuthorityEqual(snapshot.observed.sessionCleanup,tuple)
      || !snapshot.observed.neutral || snapshot.observed.mode!=='active'
      || snapshot.observed.orphanBinding || snapshot.release.status!=='absent')
    fail('SDC-AUTHORITY-CAS','actual private continuity bind readback required');
  const member=continuitySharedStateRecord(data,operation.expectedMemberRef);
  if (operation.memberPath!==operation.expectedMemberRef.path
      || member.producerId!=='onboarding-continuity'
      || !['reserved','armed'].includes(member.phase)
      || member.bindingSha256!==operation.bindingSha256
      || !continuityAuthorityEqual(member.kinds,['continuity'])
      || !continuityAuthorityEqual(member.association,operation.association))
    fail('SDC-AUTHORITY-CAS','actual original continuity member required');
  const key=continuitySharedStateLogicalLegacyKey(data,snapshot,tuple);
  const prior=data.legacy.get(key);
  if (prior && prior!==operation.operationHandle)
    fail('SDC-AUTHORITY-CAS','existing continuity legacy lifetime differs');
  if (!prior && data.legacy.size>=4096)
    fail('SDC-AUTHORITY-UNAVAILABLE','continuity legacy lifetime bound');
  data.legacy.set(key,operation.operationHandle);
}

export const continuityAfkInvocationScope = new AsyncLocalStorage();

export const continuityAfkAdmissionByOperation = new WeakMap();

export const continuityAfkProjectionForState = new WeakMap();

export function continuityAfkCurrent(row) {
  if (!row || row.closed || continuityAfkInvocationScope.getStore()!==row
      || continuityAfkAdmissions.get(row.admissionHandle)!==row
      || continuityAfkAdmissionByOperation.get(row.operation)!==row
      || row.operation.data!==row.data || row.operation.operationHandle!==row.operationHandle
      || row.operation.executionHandle!==row.executionHandle || row.operation.phase!=='armed'
      || canonicalSha256(row.input)!==row.inputSha256
      || continuityAuthorityExecutions.get(row.executionHandle)?.operation!==row.operation)
    fail('SDC-AUTHORITY-CAS','AFK owning operation changed');
  continuityAuthorityCurrent(row.data,row.operation.requesterHandle);
  continuityAuthorityCheckJournals(row.operation);
  const memberRef=row.stateMemberRef??row.expectedMemberRef;
  if(!continuityAuthorityEqual(row.operation.expectedMemberRef,memberRef))
    fail('SDC-AUTHORITY-CAS','AFK owning member reference changed');
  const memberPath=join(row.data.repository.commonDir,memberRef.path.slice(5));
  if(!continuityAuthorityEqual(memberRef,continuityAuthorityPrivateRef(row.data.repository,memberPath)))
    fail('SDC-AUTHORITY-CAS','AFK owning member physical image changed');
  const member=JSON.parse(assertPrivateCleanupFile(memberPath,'AFK owning member'));
  const observed=row.port.observeOperation(row.operationHandle);
  if(member.producerId!=='onboarding-continuity'||member.phase!=='armed'
      ||member.bindingSha256!==observed.bindingSha256
      ||!continuityAuthorityEqual(member.association,observed.association)
      ||!continuityAuthorityEqual(member.kinds,observed.kinds)
      ||!continuityAuthorityEqual(member.sourceFacts,observed.sourceFacts))
    fail('SDC-AUTHORITY-CAS','AFK owning member record changed');
  let currentState;
  try {
    continuityAuthoritySnapshot(row.data.repository);
    const statePath=relative(row.data.repository.primaryRoot,statePathForMethod(row.data.repository.primaryRoot)).split(sep).join('/');
    currentState=continuityCompanionEffectImage(row.data.repository,{scope:'repository',path:statePath,preimage:null,postimage:null});
  } catch(error) {
    row.stateDisposition=row.stateAttempted?'durability-unknown':'indeterminate';
    throw error;
  }
  if(continuityAuthorityEqual(currentState,row.statePreimage)) row.stateDisposition='unchanged';
  else if(row.statePostimage&&continuityAuthorityEqual(currentState,row.statePostimage)) row.stateDisposition='committed';
  else {
    row.stateDisposition=row.stateAttempted?'durability-unknown':'indeterminate';
    fail('SDC-AUTHORITY-CAS','AFK selected State physical image changed');
  }
  return row;
}

export function continuityExecuteAfkTransaction(data,port,request) {
  let row,originalHostFailure=null;
  try {
    if(!exactKeys(request,new Set(['operationHandle','executionHandle','expectedMemberRef','expectedStateSha256','kind','activationId','input']))
        ||!['activate','entry','review'].includes(request.kind)||! /^[a-f0-9]{32}$/u.test(request.activationId??'')
        ||! /^[a-f0-9]{64}$/u.test(request.expectedStateSha256??'')||!request.expectedMemberRef
        ||!request.input||typeof request.input!=='object'||Array.isArray(request.input))
      fail('SDC-AUTHORITY-UNAVAILABLE','unsupported AFK owning transaction request');
    const operation=continuityAuthorityOperation(data,request.operationHandle);
    if(operation.legacy||operation.phase!=='armed'||operation.companionExecuting===true
        ||operation.executionHandle!==request.executionHandle
        ||continuityAuthorityExecutions.get(request.executionHandle)?.operation!==operation
        ||!continuityAuthorityEqual(operation.expectedMemberRef,request.expectedMemberRef))
      fail('SDC-AUTHORITY-CAS','AFK original owning execution changed');
    const inputKeys={activate:new Set(['receipt','recordedAt']),entry:new Set(['request','proposal','recordedAt']),
      review:new Set(['reviewInput'])}[request.kind];
    if(!exactKeys(request.input,inputKeys)) fail('SDC-AUTHORITY-UNAVAILABLE','unsupported AFK transaction input');
    const activationMismatch=(request.kind==='activate'&&request.input.receipt?.activationId!==request.activationId)
      ||(request.kind==='entry'&&request.input.request?.activationId!==request.activationId)
      ||(request.kind==='review'&&request.input.reviewInput?.activationId!==undefined
        &&request.input.reviewInput.activationId!==request.activationId);
    if(activationMismatch)
      fail('SDC-AUTHORITY-CAS','AFK transaction activation binding changed');
    const snapshot=continuityAuthoritySnapshot(data.repository);
    if(snapshot.observed.stateSha256!==request.expectedStateSha256||snapshot.observed.sessionCleanup===null
        ||snapshot.observed.orphanBinding)
      fail('SDC-AUTHORITY-CAS','AFK selected State or owner binding changed');
    continuityAuthorityCurrent(data,operation.requesterHandle);
    continuityAuthorityCheckJournals(operation);
    const memberPath=join(data.repository.commonDir,request.expectedMemberRef.path.slice(5));
    if(!continuityAuthorityEqual(operation.expectedMemberRef,continuityAuthorityPrivateRef(data.repository,memberPath)))
      fail('SDC-AUTHORITY-CAS','AFK owning member preimage changed');
    const statePath=relative(data.repository.primaryRoot,statePathForMethod(data.repository.primaryRoot)).split(sep).join('/');
    const statePreimage=continuityCompanionEffectImage(data.repository,{scope:'repository',path:statePath,preimage:null,postimage:null});
    if(!statePreimage||statePreimage.sha256!==request.expectedStateSha256)
      fail('SDC-AUTHORITY-CAS','AFK selected State physical preimage changed');
    row={data,port,operation,operationHandle:request.operationHandle,executionHandle:request.executionHandle,
      expectedMemberRef:structuredClone(request.expectedMemberRef),expectedStateSha256:request.expectedStateSha256,
      statePreimage,
      kind:request.kind,activationId:request.activationId,input:structuredClone(request.input),inputSha256:canonicalSha256(request.input),
      phase:'prepared',attempted:false,hostInvoked:false,stateAttempted:false,stateDisposition:'unchanged',closed:false};
    row.admissionHandle=Object.freeze({});
    continuityAfkAdmissions.set(row.admissionHandle,row);
    continuityAfkAdmissionByOperation.set(operation,row);
    bindControlledAfkExerciseAdmission(row);
    return continuityAfkInvocationScope.run(row,()=>{
      try {
        row.hostInvoked=true;
        const result=executeSourceOwnedAfkHostTransaction({admissionHandle:row.admissionHandle});
        if(result?.status==='unavailable'&&Object.isFrozen(result)
            &&exactKeys(result,new Set(['status','code','attempted','hostEffects','stateDisposition']))
            &&controlledAfkExerciseCodes.has(result.code)&&typeof result.attempted==='boolean'
            &&['none','retained','unknown'].includes(result.hostEffects)
            &&['unchanged','committed','durability-unknown','indeterminate'].includes(result.stateDisposition))
          originalHostFailure=result;
        continuityAfkCurrent(row);
        if(result?.status==='completed'&&exactKeys(result,new Set(['status','kind','hostResult','statePreimage','statePostimage','memberRef','assurance']))
            &&result.kind===row.kind&&result.statePreimage?.sha256===row.expectedStateSha256
            &&result.statePostimage?.sha256&&result.memberRef?.path&&typeof result.assurance==='string'
            &&result.hostResult&&typeof result.hostResult==='object') {
          controlledAfkExerciseReplay(row,result);
          return result;
        }
        if(result?.status==='unavailable'&&exactKeys(result,new Set(['status','code','attempted','hostEffects','stateDisposition']))
            &&typeof result.code==='string'&&typeof result.attempted==='boolean'
            &&['none','retained','unknown'].includes(result.hostEffects)
            &&['unchanged','committed','durability-unknown','indeterminate'].includes(result.stateDisposition))
          return result;
        return Object.freeze({status:'unavailable',code:'SDC-AUTHORITY-HELD',attempted:true,
          hostEffects:'unknown',stateDisposition:row.stateDisposition});
      } catch(error) {
        let observedHostEffects=row.hostInvoked?'unknown':'none';
        let observedStateDisposition=row.stateDisposition;
        if(originalHostFailure)try {
          // Preserve only a Source-observed failed prefix, never admission or success.
          if(row.closed||!row.hostInvoked||continuityRetiredOwnerScope.getStore()
              ||continuityAfkInvocationScope.getStore()!==row
              ||continuityAfkAdmissions.get(row.admissionHandle)!==row
              ||continuityAfkAdmissionByOperation.get(operation)!==row
              ||continuityAuthorityPorts.get(port)!==data||row.port!==port||row.data!==data
              ||row.operation!==operation||continuityAuthorityOperations.get(request.operationHandle)!==operation
              ||row.operationHandle!==request.operationHandle||operation.operationHandle!==request.operationHandle
              ||row.executionHandle!==request.executionHandle||operation.executionHandle!==request.executionHandle
              ||continuityAuthorityExecutions.get(request.executionHandle)?.operation!==operation
              ||operation.data!==data||operation.legacy||operation.phase!=='armed'
              ||row.kind!==request.kind||row.activationId!==request.activationId
              ||row.inputSha256!==canonicalSha256(request.input)||row.inputSha256!==canonicalSha256(row.input)
              ||!continuityAuthorityEqual(row.expectedMemberRef,request.expectedMemberRef)
              ||!continuityAuthorityEqual(operation.expectedMemberRef,row.expectedMemberRef))
            fail('SDC-AUTHORITY-CAS','AFK failed prefix ownership changed');
          continuityAuthorityRepository(data.repository);
          const requester=continuityAuthorityCurrent(data,operation.requesterHandle);
          continuityAuthorityCheckJournals(operation);
          const path=join(data.repository.commonDir,row.expectedMemberRef.path.slice(5));
          if(!continuityAuthorityEqual(row.expectedMemberRef,continuityAuthorityPrivateRef(data.repository,path)))
            fail('SDC-AUTHORITY-CAS','AFK failed prefix member changed');
          continuityAuthorityRepository(data.repository);
          continuityAuthorityCheckJournals(operation);
          if(!continuityAuthorityEqual(requester,continuityAuthorityCurrent(data,operation.requesterHandle))
              ||!continuityAuthorityEqual(row.expectedMemberRef,continuityAuthorityPrivateRef(data.repository,path)))
            fail('SDC-AUTHORITY-CAS','AFK failed prefix readback changed');
          observedHostEffects=originalHostFailure.hostEffects;
          if(row.stateAttempted===true&&row.statePostimage===undefined&&row.stateMemberRef===undefined
              &&['durability-unknown','indeterminate'].includes(originalHostFailure.stateDisposition))
            observedStateDisposition=originalHostFailure.stateDisposition;
        } catch { /* Unowned or unstable evidence retains the original unknown fallback. */ }
        return Object.freeze({status:'unavailable',code:['SDC-AUTHORITY-UNAVAILABLE','SDC-AUTHORITY-CAS','SDC-AUTHORITY-HELD','SDC-PRIVATE-PATH','SDC-LOCK-HELD'].includes(error?.code)?error.code:'SDC-AUTHORITY-HELD',attempted:row.hostInvoked,
          hostEffects:observedHostEffects,stateDisposition:observedStateDisposition});
      } finally {
        row.closed=true; continuityAfkAdmissionByOperation.delete(operation);
      }
    });
  } catch(error) {
    return Object.freeze({status:'unavailable',code:['SDC-AUTHORITY-UNAVAILABLE','SDC-AUTHORITY-CAS','SDC-AUTHORITY-HELD','SDC-PRIVATE-PATH','SDC-LOCK-HELD'].includes(error?.code)?error.code:'SDC-AUTHORITY-UNAVAILABLE',attempted:false,
      hostEffects:'none',stateDisposition:'indeterminate'});
  }
}

// Called only by the owning port's closed named operation, never exported as a
// general callback factory. The original State run performs all real gates.
export function runOwnedContinuityCompanionState(operation,executionHandle,entry,argv,expectedStateSha256) {
  if (!CONTINUITY_COMPANION_ENTRIES.has(entry) || !Array.isArray(argv)
      || entry!==argv[0]
      || argv.some(value=>typeof value!=='string'))
    fail('SDC-AUTHORITY-UNAVAILABLE','unsupported owning continuity companion entry');
  const contextHandle=Object.freeze({});
  const value={contextHandle,operation,executionHandle,entry,expectedStateSha256,
    expectedMemberRef:structuredClone(operation.expectedMemberRef)};
  continuityCompanionContexts.set(contextHandle,value);
  const execute=()=>continuityCompanionContextScope.run(contextHandle,()=>{
    continuityCompanionCurrent(value,{repository:operation.data.repository,entry});
    const exercise=controlledAfkExerciseCompanion(operation,executionHandle,entry,argv);
    if(exercise)return exercise.result;
    return runSanctionedPipelineState(argv,{dir:operation.data.repository.primaryRoot});
  });
  return entry==='close-feature'
    ? runOwnedContinuityRetiredTerminal(operation,entry,execute) : execute();
}

export function retainContinuityControlledOwnerInvocation(operation) {
  const observed=inspectSourceOwnedCurrentAuthorityContext({repository:operation.data.repository});
  if(observed.status!=='bound'||observed.requesterHandle!==operation.requesterHandle)
    fail('SDC-AUTHORITY-UNAVAILABLE','continuity original invocation unavailable');
  if(observed.assurance!=='controlled-unit-method')return;
  if(!observed.currentInvocationHandle||!observed.runtimePort
      ||!continuityAuthorityEqual(operation.association.target,{
        sessionId:observed.currentRequester.sessionId,
        descriptorSha256:observed.currentRequester.descriptorSha256,
        ownerNonceSha256:observed.currentRequester.ownerNonceSha256}))
    fail('SDC-AUTHORITY-CAS','continuity local owner invocation changed');
  const ownerHandle=observeOwnedSessionDescriptorOwnerHandle({repository:operation.data.repository,
    target:operation.association.target});
  continuityRetainedOwnerInvocations.set(operation,Object.freeze({
    currentInvocationHandle:observed.currentInvocationHandle,runtimePort:observed.runtimePort,
    ownerHandle,sourceRef:observed.sourceRef,invocationBindingSha256:observed.invocationBindingSha256,
    currentRequester:observed.currentRequester}));
}

function runOwnedContinuityRetiredTerminal(operation,entry,callback) {
  if(!['close-feature','release-owned-transition','release'].includes(entry)
      ||typeof callback!=='function'||continuityRetiredOwnerScope.getStore()
      ||continuityAuthorityOperations.get(operation.operationHandle)!==operation
      ||operation.phase!=='armed'||operation.legacy)
    fail('SDC-AUTHORITY-UNAVAILABLE','unsupported continuity owning terminal route');
  const retained=continuityRetainedOwnerInvocations.get(operation);
  if(!retained)fail('SDC-AUTHORITY-UNAVAILABLE','continuity original local invocation unavailable');
  const repository=continuityAuthorityRepository(operation.data.repository);
  if(observeOwnedSessionDescriptorOwnerHandle({repository,target:operation.association.target})!==retained.ownerHandle)
    fail('SDC-AUTHORITY-CAS','continuity descriptor owning capability changed');
  const closureHandle=observeOwnedSessionDescriptorClosureHandle({repository,
    target:operation.association.target,ownerHandle:retained.ownerHandle});
  return withSourceOwnedRetiredOwnerTerminalContext({repository,
    currentInvocationHandle:retained.currentInvocationHandle,runtimePort:retained.runtimePort,
    ownerHandle:retained.ownerHandle,closureHandle},()=>continuityRetiredOwnerScope.run({operation,entry},()=>{
      continuityReadRetiredOwner(operation);continuityAuthorityCheckJournals(operation);
      const result=callback();
      if(result&&typeof result.then==='function')fail('SDC-AUTHORITY-UNAVAILABLE','asynchronous owning terminal callback');
      continuityReadRetiredOwner(operation);continuityAuthorityCheckJournals(operation);return result;
    }));
}

// Controlled method exercise only. The original production request is unchanged.
export const controlledAfkExercisePorts=new WeakMap();

export const controlledAfkExerciseScope=new AsyncLocalStorage();

export const controlledAfkExerciseCodes=new Set(['SDC-AUTHORITY-UNAVAILABLE','SDC-AUTHORITY-CAS',
  'SDC-AUTHORITY-HELD','SDC-PRIVATE-PATH','SDC-LOCK-HELD']);

export function controlledAfkExerciseOrigin(value) {
  const repository=continuityAuthorityRepository(value.repository);
  const observed=inspectSourceOwnedRequesterInvocation({repository,
    currentInvocationHandle:value.currentInvocationHandle,runtimePort:value.runtimePort});
  const active=inspectSourceOwnedCurrentAuthorityContext({repository});
  if(observed.status!=='bound'||active.status!=='bound'||observed.assurance!=='controlled-unit-method'
      ||active.assurance!=='controlled-unit-method'||active.currentInvocationHandle!==value.currentInvocationHandle
      ||active.runtimePort!==value.runtimePort||active.requesterHandle!==observed.requesterHandle
      ||active.descriptorHandle!==observed.descriptorHandle
      ||!continuityAuthorityEqual(active.sourceRef,observed.sourceRef)
      ||active.invocationBindingSha256!==observed.invocationBindingSha256
      ||!continuityAuthorityEqual(active.controllerIdentity,observed.controllerIdentity)
      ||!continuityAuthorityEqual(active.currentRequester,observed.currentRequester))
    fail('SDC-AUTHORITY-CAS','controlled AFK original invocation changed');
  const ref=observed.sourceRef;
  if(!ref||typeof ref.path!=='string'||!ref.path.startsWith('.git/agent-pipeline/'))
    fail('SDC-PRIVATE-PATH','controlled AFK invocation source path');
  const path=join(repository.commonDir,ref.path.slice(5));
  if(!continuityAuthorityEqual(ref,continuityAuthorityPrivateRef(repository,path)))
    fail('SDC-AUTHORITY-CAS','controlled AFK origin source ref changed');
  const source=JSON.parse(assertPrivateCleanupFile(path,'controlled AFK origin'));
  if(!exactKeys(source,new Set(['schema','repositorySha256','process','assurance','fixtureRoot','eventId']))
      ||source.schema!=='pipeline.controlled-requester-invocation.v1'
      ||source.repositorySha256!==canonicalSha256({primaryRoot:repository.primaryRoot,commonDir:repository.commonDir})
      ||source.assurance!=='controlled-unit-method'||source.fixtureRoot!==value.fixtureRoot
      ||source.process?.pid!==process.pid||! /^[a-f0-9]{32}$/u.test(source.eventId??'')
      ||canonicalSha256(source)!==observed.invocationBindingSha256
      ||dirname(value.fixtureRoot)!==join(repository.commonDir,'agent-pipeline','controlled-method-fixtures')
      ||realpathSync(value.fixtureRoot)!==value.fixtureRoot
      ||!continuityAuthorityEqual(ref,continuityAuthorityPrivateRef(repository,path)))
    fail('SDC-AUTHORITY-CAS','controlled AFK Source origin changed');
  const directory=lstatSync(value.fixtureRoot);
  if(!directory.isDirectory()||directory.isSymbolicLink()||(directory.mode&0o077)!==0
      ||typeof process.getuid!=='function'||directory.uid!==process.getuid())
    fail('SDC-PRIVATE-PATH','controlled AFK fixture directory custody');
  if(value.origin&&(observed.requesterHandle!==value.origin.requesterHandle
      ||observed.descriptorHandle!==value.origin.descriptorHandle
      ||observed.invocationBindingSha256!==value.origin.invocationBindingSha256
      ||!continuityAuthorityEqual(observed.sourceRef,value.origin.sourceRef)
      ||!continuityAuthorityEqual(observed.controllerIdentity,value.origin.controllerIdentity)
      ||!continuityAuthorityEqual(observed.currentRequester,value.origin.currentRequester)))
    fail('SDC-AUTHORITY-CAS','controlled AFK retained requester changed');
  const modules=ocControlCallbacks.afk();
  if(value.modules&&!continuityAuthorityEqual(modules,value.modules))
    fail('SDC-AUTHORITY-CAS','controlled AFK exercise module context changed');
  return {observed,modules};
}

export function controlledAfkExerciseCurrent() {
  const value=controlledAfkExerciseScope.getStore();
  if(!value)return null;
  if(value.closed||controlledAfkExercisePorts.get(value.port)!==value)
    fail('SDC-AUTHORITY-CAS','controlled AFK exercise scope closed');
  controlledAfkExerciseOrigin(value);
  if(value.operation&&(continuityAuthorityOperations.get(value.operation.operationHandle)!==value.operation
      ||continuityAuthorityExecutions.get(value.request.executionHandle)?.operation!==value.operation
      ||value.operation.executionHandle!==value.request.executionHandle
      ||value.operation.data!==value.data||value.operation.requesterHandle!==value.origin.requesterHandle
      ||value.operation.legacy||value.operation.phase!=='armed'))
    fail('SDC-AUTHORITY-CAS','controlled AFK original operation changed');
  return value;
}

function controlledAfkExerciseDirectory(repository,path) {
  let current=repository.commonDir;
  const components=relative(current,path).split(sep);
  if(components.some(part=>!part||part==='.'||part==='..')||isAbsolute(relative(current,path)))
    fail('SDC-PRIVATE-PATH','controlled AFK readback directory outside common root');
  for(const part of components){
    current=join(current,part);let info;
    try{info=lstatSync(current);}catch(error){
      if(error?.code!=='ENOENT')throw error;
      const parent=dirname(current),before=lstatSync(parent),names=readdirSync(parent).sort();
      try{lstatSync(current);fail('SDC-AUTHORITY-CAS','controlled AFK absent directory appeared');}
      catch(second){if(second?.code!=='ENOENT')throw second;}
      const after=lstatSync(parent);
      if(before.dev!==after.dev||before.ino!==after.ino||before.mode!==after.mode
          ||!continuityAuthorityEqual(names,readdirSync(parent).sort()))
        fail('SDC-AUTHORITY-CAS','controlled AFK absence parent changed');
      return null;
    }
    if(!info.isDirectory()||info.isSymbolicLink()||(info.mode&0o077)!==0
        ||typeof process.getuid!=='function'||info.uid!==process.getuid()||realpathSync(current)!==current)
      fail('SDC-PRIVATE-PATH','controlled AFK readback directory custody');
  }
  const info=lstatSync(path),names=readdirSync(path).sort();
  if(names.length>4096)fail('SDC-AUTHORITY-UNAVAILABLE','controlled AFK readback entry bound');
  return {identity:{dev:String(info.dev),ino:String(info.ino),mode:info.mode,nlink:info.nlink},names};
}

// This is a private physical observation of an already authenticated interrupted
// course. It never reconciles, creates a producer, or admits a writer.
function controlledAfkPhysicalRequire(condition) {
  if(!condition)fail('SDC-AUTHORITY-CAS','controlled AFK physical record unresolved');
}

function controlledAfkPhysicalClosed(value,keys) {
  controlledAfkPhysicalRequire(exactKeys(value,new Set(keys)));
  return value;
}

function controlledAfkPhysicalDigest(value) {
  controlledAfkPhysicalRequire(typeof value==='string'&&/^[a-f0-9]{64}$/u.test(value));
}

function controlledAfkPhysicalGeneration(value) {
  controlledAfkPhysicalRequire(Number.isSafeInteger(value)&&value>0);
}

function controlledAfkPhysicalId(value) {
  controlledAfkPhysicalRequire(typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]{2,79}$/u.test(value));
}

function controlledAfkPhysicalRef(value,path=null) {
  controlledAfkPhysicalClosed(value,['path','sha256','size']);controlledAfkPhysicalDigest(value.sha256);
  controlledAfkPhysicalRequire(typeof value.path==='string'&&value.path.startsWith('.git/agent-pipeline/')
    &&!value.path.includes('\\')&&!value.path.split('/').some(part=>!part||part==='.'||part==='..')
    &&Number.isSafeInteger(value.size)&&value.size>=0&&(path===null||value.path===`.git/${path}`));
}

function controlledAfkPhysicalTarget(value) {
  controlledAfkPhysicalClosed(value,['sessionId','descriptorSha256','ownerNonceSha256']);
  controlledAfkPhysicalId(value.sessionId);controlledAfkPhysicalDigest(value.descriptorSha256);
  controlledAfkPhysicalDigest(value.ownerNonceSha256);
}

function controlledAfkPhysicalTime(value) {
  controlledAfkPhysicalRequire(typeof value==='string'&&Number.isFinite(Date.parse(value))
    &&new Date(value).toISOString()===value);
}

function controlledAfkPhysicalSourceFacts(values) {
  const namespaces=['registered-activations','activation-generations','writer-recovery-locks'];
  controlledAfkPhysicalRequire(Array.isArray(values)&&values.length<=4096);
  let total=0;
  for(const value of values){
    controlledAfkPhysicalClosed(value,['namespaceId','pathSha256','sha256','size','identity','semanticSha256']);
    controlledAfkPhysicalRequire(namespaces.includes(value.namespaceId));
    for(const digest of [value.pathSha256,value.sha256,value.semanticSha256])controlledAfkPhysicalDigest(digest);
    controlledAfkPhysicalClosed(value.identity,['dev','ino','mode','nlink']);
    controlledAfkPhysicalRequire(typeof value.identity.dev==='string'&&/^\d+$/u.test(value.identity.dev)
      &&typeof value.identity.ino==='string'&&/^\d+$/u.test(value.identity.ino)
      &&Number.isSafeInteger(value.identity.mode)&&value.identity.nlink===1
      &&Number.isSafeInteger(value.size)&&value.size>=0&&value.size<=1048576);
    total+=value.size;
  }
  controlledAfkPhysicalRequire(total<=16777216);
}

function controlledAfkPhysicalRecord(repository,path,expectedRef,readset) {
  const absolute=join(repository.commonDir,path),directory=dirname(absolute);
  controlledAfkPhysicalRequire(path.startsWith('agent-pipeline/session-authority/')
    &&!path.includes('\\')&&!path.split('/').some(part=>!part||part==='.'||part==='..'));
  const topology=controlledAfkExerciseDirectory(repository,directory);
  controlledAfkPhysicalRequire(topology!==null);
  const initial=lstatSync(absolute);
  controlledAfkPhysicalRequire(initial.isFile()&&!initial.isSymbolicLink()&&initial.nlink===1&&initial.size<=1048576);
  const bytes=assertPrivateCleanupFile(absolute,'controlled AFK physical record');
  const parsed=JSON.parse(bytes.toString('utf8'));
  controlledAfkPhysicalRequire(bytes.length<=1048576&&bytes.toString('utf8')===canonicalJson(parsed));
  const fact=continuityAuthorityFact(absolute,'controlled-afk-physical-record',parsed);
  const ref=continuityAuthorityPrivateRef(repository,absolute);
  controlledAfkPhysicalRequire(ref.sha256===sha256(bytes)&&ref.size===bytes.length
    &&fact.sha256===ref.sha256&&fact.size===ref.size
    &&(process.platform==='win32'||(fact.identity.mode&0o777)===0o600)
    &&continuityAuthorityEqual(topology,controlledAfkExerciseDirectory(repository,directory)));
  if(expectedRef!==null){controlledAfkPhysicalRef(expectedRef,path);controlledAfkPhysicalRequire(continuityAuthorityEqual(expectedRef,ref));}
  controlledAfkPhysicalRequire(!readset.records.has(path));
  readset.total+=bytes.length;controlledAfkPhysicalRequire(readset.total<=16777216);
  readset.records.set(path,{path,parsed,fact,ref,directory,topology});
  return {record:parsed,ref};
}

function controlledAfkPhysicalMember(record,repository,participant) {
  controlledAfkPhysicalClosed(record,['schema','repositorySha256','producerId','memberId','memberGeneration','revision',
    'association','kinds','bindingSha256','phase','sourceFacts','createdAt','updatedAt','releaseRef']);
  controlledAfkPhysicalRequire(record.schema==='pipeline.session-authority-member.v1'
    &&record.repositorySha256===canonicalSha256({primaryRoot:repository.primaryRoot,commonDir:repository.commonDir})
    &&record.producerId===participant.producerId);
  controlledAfkPhysicalId(record.memberId);controlledAfkPhysicalGeneration(record.memberGeneration);
  controlledAfkPhysicalGeneration(record.revision);controlledAfkPhysicalDigest(record.bindingSha256);
  controlledAfkPhysicalClosed(record.association,['state','target']);
  if(record.association.state==='bound')controlledAfkPhysicalTarget(record.association.target);
  else controlledAfkPhysicalRequire(record.association.state==='unbound'&&record.association.target===null);
  controlledAfkPhysicalRequire(continuityAuthorityEqual(record.kinds,['armed-capability'])
    &&['reserved','armed','running','terminal-observed','released'].includes(record.phase));
  controlledAfkPhysicalSourceFacts(record.sourceFacts);
  controlledAfkPhysicalTime(record.createdAt);controlledAfkPhysicalTime(record.updatedAt);
  if(record.phase==='released')controlledAfkPhysicalRef(record.releaseRef,
    `agent-pipeline/session-authority/releases/afk-ledger/${record.memberId}.${record.memberGeneration}.json`);
  else controlledAfkPhysicalRequire(record.releaseRef===null);
}

function controlledAfkPhysicalRelease(record,member,repository,participant) {
  controlledAfkPhysicalClosed(record,['schema','repositorySha256','producerId','memberId','memberGeneration',
    'memberPreimageSha256','bindingSha256','terminal','sourceFacts','createdAt']);
  controlledAfkPhysicalRequire(record.schema==='pipeline.session-authority-release.v1'
    &&record.repositorySha256===canonicalSha256({primaryRoot:repository.primaryRoot,commonDir:repository.commonDir})
    &&record.producerId===participant.producerId&&record.memberId===member.memberId
    &&record.memberGeneration===member.memberGeneration&&record.bindingSha256===member.bindingSha256
    &&['completed','cancelled','consumed','revoked','stopped','continuity-released'].includes(record.terminal));
  controlledAfkPhysicalDigest(record.memberPreimageSha256);controlledAfkPhysicalSourceFacts(record.sourceFacts);
  controlledAfkPhysicalRequire(record.sourceFacts.length>0);controlledAfkPhysicalTime(record.createdAt);
}

function controlledAfkRenamedPhysicalMembers(value,state) {
  controlledAfkExerciseOrigin(value);
  const marker=value.renamedStateObservation,anchor=value.ledgerObservationAnchor;
  const operation=value.operation,row=value.admissionRow,repository=value.repository;
  controlledAfkPhysicalRequire(value.exercise==='interrupt-after-state-rename'
    &&value.reachedStage==='after-atomic-State-rename-before-directory-sync'
    &&controlledAfkExercisePorts.get(value.port)===value&&!value.closed&&value.used
    &&marker&&anchor&&value.before&&value.originalResult?.status==='unavailable'
    &&marker.operation===operation&&marker.executionHandle===value.request.executionHandle
    &&marker.row===row&&row?.closed===true&&row.phase==='settled'
    &&continuityAfkAdmissions.get(row.admissionHandle)===row
    &&continuityAfkAdmissionByOperation.get(operation)===undefined
    &&continuityAuthorityOperations.get(value.request.operationHandle)===operation
    &&continuityAuthorityExecutions.get(value.request.executionHandle)?.operation===operation
    &&operation.data===value.data&&operation.requesterHandle===value.origin.requesterHandle
    &&operation.executionHandle===value.request.executionHandle&&!operation.legacy&&operation.phase==='armed'
    &&row.operation===operation&&row.data===value.data&&row.executionHandle===value.request.executionHandle
    &&row.inputSha256===canonicalSha256(value.request.input)&&row.projectionRead===true
    &&row.projectionContextHandle===marker.contextHandle
    &&continuityAuthorityEqual(marker.memberRef,operation.expectedMemberRef)
    &&continuityAuthorityEqual(marker.state,state));
  const root='agent-pipeline/session-authority',readset={records:new Map(),total:0};
  const common=lstatSync(repository.commonDir);
  controlledAfkPhysicalRequire(common.isDirectory()&&!common.isSymbolicLink()
    &&realpathSync(repository.commonDir)===repository.commonDir
    &&typeof process.getuid==='function'&&common.uid===process.getuid());
  const commonIdentity=stat=>({dev:String(stat.dev),ino:String(stat.ino),mode:stat.mode,nlink:stat.nlink,uid:stat.uid});
  const directories=[join(repository.commonDir,'agent-pipeline'),
    ...['','/producers','/members','/members/afk-ledger','/releases','/releases/afk-ledger']
      .map(suffix=>join(repository.commonDir,`${root}${suffix}`))];
  const topology=directories.map(path=>controlledAfkExerciseDirectory(repository,path));
  controlledAfkPhysicalRequire(topology[0]!==null&&topology[1]!==null&&topology[2]!==null);
  const catalogue=controlledAfkPhysicalRecord(repository,`${root}/catalogue.json`,null,readset).record;
  controlledAfkPhysicalClosed(catalogue,['schema','repositorySha256','generation','participantSetSha256','participants','producers']);
  const repositorySha256=canonicalSha256({primaryRoot:repository.primaryRoot,commonDir:repository.commonDir});
  controlledAfkPhysicalRequire(catalogue.schema==='pipeline.session-authority-catalogue.v1'
    &&catalogue.repositorySha256===repositorySha256);
  controlledAfkPhysicalGeneration(catalogue.generation);controlledAfkPhysicalDigest(catalogue.participantSetSha256);
  const ids=['onboarding-continuity','human-guard-override','chat-gate','state-push-challenge',
    'native-goldfish','managed-codex','agy-session-consent','agy-family-dispatch','model-family-host',
    'afk-ledger','session-power','local-worker-supervisor'];
  controlledAfkPhysicalRequire(Array.isArray(catalogue.participants)&&catalogue.participants.length===12
    &&Array.isArray(catalogue.producers)&&catalogue.producers.length===12
    &&canonicalSha256(catalogue.participants)===catalogue.participantSetSha256
    &&catalogue.participantSetSha256===anchor.record.participantSetSha256);
  for(let i=0;i<ids.length;i++){
    const participant=catalogue.participants[i],index=catalogue.producers[i];
    controlledAfkPhysicalClosed(participant,['producerId','kinds','sourcePaths','sourceSha256','namespaceIds']);
    controlledAfkPhysicalClosed(index,['producerId','producerRef','producerGeneration']);
    controlledAfkPhysicalRequire(participant.producerId===ids[i]&&index.producerId===ids[i]);
    controlledAfkPhysicalDigest(participant.sourceSha256);controlledAfkPhysicalGeneration(index.producerGeneration);
    controlledAfkPhysicalRef(index.producerRef,`${root}/producers/${ids[i]}.json`);
  }
  const participant=catalogue.participants[9],index=catalogue.producers[9];
  const sourcePaths=['plugins/pipeline-core/lib/afk-ledger.mjs','plugins/pipeline-core/lib/afk-transaction-host.mjs',
    'plugins/pipeline-core/lib/session-authority-domain-owner.mjs'];
  controlledAfkPhysicalRequire(continuityAuthorityEqual(participant.kinds,['armed-capability'])
    &&continuityAuthorityEqual(participant.namespaceIds,['registered-activations','activation-generations','writer-recovery-locks'])
    &&continuityAuthorityEqual(participant.sourcePaths,sourcePaths));
  const sources=sourcePaths.map(path=>{
    const absolute=fileURLToPath(new URL(path.slice('plugins/pipeline-core/lib/'.length),import.meta.url));
    const fact=continuityAuthorityFact(absolute,'controlled-afk-physical-source',{pathSha256:canonicalSha256(absolute)});
    return {path,absolute,fact};
  });
  controlledAfkPhysicalRequire(participant.sourceSha256===canonicalSha256(sources.map(({path,fact})=>({path,sha256:fact.sha256})))
    &&participant.sourceSha256===anchor.record.sourceSha256);
  const producer=controlledAfkPhysicalRecord(repository,`${root}/producers/afk-ledger.json`,index.producerRef,readset).record;
  controlledAfkPhysicalClosed(producer,['schema','repositorySha256','producerId','generation','participantSetSha256',
    'sourceSha256','baseline','members','targetCertificates','lastTransitionSha256']);
  controlledAfkPhysicalRequire(producer.schema==='pipeline.session-authority-producer.v1'
    &&producer.repositorySha256===repositorySha256&&producer.producerId==='afk-ledger'
    &&producer.generation===index.producerGeneration&&producer.generation>=anchor.record.generation
    &&producer.participantSetSha256===catalogue.participantSetSha256&&producer.sourceSha256===participant.sourceSha256);
  controlledAfkPhysicalGeneration(producer.generation);controlledAfkPhysicalDigest(producer.lastTransitionSha256);
  controlledAfkPhysicalRequire(Array.isArray(producer.baseline)&&producer.baseline.length===3);
  const namespaceIds=new Set();let entries=0;
  for(const membership of producer.baseline){
    controlledAfkPhysicalClosed(membership,['namespaceId','rootSha256','entrySetSha256','entryCount','sourceFacts']);
    controlledAfkPhysicalRequire(participant.namespaceIds.includes(membership.namespaceId)&&!namespaceIds.has(membership.namespaceId));
    namespaceIds.add(membership.namespaceId);controlledAfkPhysicalDigest(membership.rootSha256);
    controlledAfkPhysicalDigest(membership.entrySetSha256);controlledAfkPhysicalSourceFacts(membership.sourceFacts);
    controlledAfkPhysicalRequire(Number.isSafeInteger(membership.entryCount)&&membership.entryCount===membership.sourceFacts.length);
    entries+=membership.entryCount;
  }
  controlledAfkPhysicalRequire(entries<=4096&&Array.isArray(producer.members)&&producer.members.length<=4096
    &&Array.isArray(producer.targetCertificates)&&producer.targetCertificates.length<=4096);
  const targets=new Set();
  for(const certificate of producer.targetCertificates){
    controlledAfkPhysicalClosed(certificate,['target','targetGeneration','certificateRef']);
    controlledAfkPhysicalTarget(certificate.target);controlledAfkPhysicalGeneration(certificate.targetGeneration);
    controlledAfkPhysicalRef(certificate.certificateRef,`${root}/targets/${certificate.target.sessionId}/afk-ledger.${certificate.targetGeneration}.json`);
    const key=canonicalJson(certificate.target);controlledAfkPhysicalRequire(!targets.has(key));targets.add(key);
  }
  const memberNames=[],members=new Map(),refs=[];
  for(const memberIndex of producer.members){
    controlledAfkPhysicalClosed(memberIndex,['memberId','memberGeneration','memberRef']);
    controlledAfkPhysicalId(memberIndex.memberId);controlledAfkPhysicalGeneration(memberIndex.memberGeneration);
    const name=`${memberIndex.memberId}.${memberIndex.memberGeneration}.json`;
    controlledAfkPhysicalRequire(!members.has(name));
    const loaded=controlledAfkPhysicalRecord(repository,`${root}/members/afk-ledger/${name}`,memberIndex.memberRef,readset);
    controlledAfkPhysicalMember(loaded.record,repository,participant);
    controlledAfkPhysicalRequire(loaded.record.memberId===memberIndex.memberId
      &&loaded.record.memberGeneration===memberIndex.memberGeneration);
    memberNames.push(name);members.set(name,loaded);refs.push({...loaded.ref});
  }
  controlledAfkPhysicalRequire(continuityAuthorityEqual(topology[4]?.names??[],memberNames.sort()));
  const releaseNames=topology[6]?.names??[],releasedNames=[];
  for(const name of releaseNames){
    const member=members.get(name);controlledAfkPhysicalRequire(member!==undefined);
    const loaded=controlledAfkPhysicalRecord(repository,`${root}/releases/afk-ledger/${name}`,member.record.releaseRef,readset);
    controlledAfkPhysicalRelease(loaded.record,member.record,repository,participant);
    if(member.record.phase==='released')releasedNames.push(name);
    else controlledAfkPhysicalRequire(member.record.phase==='terminal-observed'
      &&loaded.record.memberPreimageSha256===member.ref.sha256);
  }
  controlledAfkPhysicalRequire(continuityAuthorityEqual(releasedNames.sort(),
    [...members].filter(([,row])=>row.record.phase==='released').map(([name])=>name).sort()));
  for(const observed of readset.records.values()){
    const absolute=join(repository.commonDir,observed.path);
    controlledAfkPhysicalRequire(continuityAuthorityEqual(observed.fact,
      continuityAuthorityFact(absolute,'controlled-afk-physical-record',observed.parsed))
      &&continuityAuthorityEqual(observed.ref,continuityAuthorityPrivateRef(repository,absolute))
      &&continuityAuthorityEqual(observed.topology,controlledAfkExerciseDirectory(repository,observed.directory)));
  }
  for(let i=0;i<directories.length;i++)controlledAfkPhysicalRequire(
    continuityAuthorityEqual(topology[i],controlledAfkExerciseDirectory(repository,directories[i])));
  controlledAfkPhysicalRequire(continuityAuthorityEqual(commonIdentity(common),commonIdentity(lstatSync(repository.commonDir)))
    &&realpathSync(repository.commonDir)===repository.commonDir);
  for(const source of sources)controlledAfkPhysicalRequire(continuityAuthorityEqual(source.fact,
    continuityAuthorityFact(source.absolute,'controlled-afk-physical-source',{pathSha256:canonicalSha256(source.absolute)})));
  controlledAfkExerciseOrigin(value);
  return refs;
}

export function controlledAfkExerciseSnapshot(value) {
  try {
    controlledAfkExerciseOrigin(value);
    const repository=value.repository,operation=value.operation,activationId=value.request.activationId;
    const state=continuityCompanionEffectImage(repository,{scope:'repository',
      path:relative(repository.primaryRoot,statePathForMethod(repository.primaryRoot)).split(sep).join('/'),preimage:null,postimage:null});
    const owningMemberRef=continuityAuthorityPrivateRef(repository,join(repository.commonDir,operation.expectedMemberRef.path.slice(5)));
    if(!continuityAuthorityEqual(owningMemberRef,operation.expectedMemberRef))
      fail('SDC-AUTHORITY-CAS','controlled AFK owning member readback changed');
    const directory=join(repository.commonDir,'agent-pipeline','afk',activationId,'generations');
    const before=controlledAfkExerciseDirectory(repository,directory),generations=[];let totalBytes=0;
    if(before)for(const name of before.names){
      const match=/^([0-9]{16})-([a-f0-9]{64})\.afklog$/u.exec(name);
      if(!match)fail('SDC-AUTHORITY-HELD','controlled AFK generation name unresolved');
      const path=join(directory,name),ref=continuityAuthorityPrivateRef(repository,path);
      const bytes=assertPrivateCleanupFile(path,'controlled AFK generation');
      totalBytes+=bytes.length;
      if(totalBytes>16777216||bytes.length>1048576||sha256(bytes)!==ref.sha256||bytes.length!==ref.size)
        fail('SDC-AUTHORITY-CAS','controlled AFK generation bytes changed');
      const parsed=parseAfkLedgerGeneration(bytes,activationId);
      if(!parsed.ok||parsed.sequence!==Number(match[1])||parsed.headSha256!==match[2]
          ||!continuityAuthorityEqual(ref,continuityAuthorityPrivateRef(repository,path)))
        fail('SDC-AUTHORITY-CAS','controlled AFK generation readback changed');
      generations.push({ref,parsed});
    }
    generations.sort((a,b)=>a.parsed.sequence-b.parsed.sequence);
    for(let index=1;index<generations.length;index++){
      const prior=generations[index-1].parsed,next=generations[index].parsed;
      if(prior.sequence>=next.sequence||prior.frames.some((frame,i)=>frame.recordHash!==next.frames[i]?.recordHash))
        fail('SDC-AUTHORITY-CAS','controlled AFK generation prefix changed');
    }
    if(!continuityAuthorityEqual(before,controlledAfkExerciseDirectory(repository,directory)))
      fail('SDC-AUTHORITY-CAS','controlled AFK generation namespace changed');
    const latest=generations.at(-1),ledger=latest?{activationId,sequence:latest.parsed.sequence,
      headSha256:latest.parsed.headSha256,generationRefs:generations.map(row=>({...row.ref}))}:null;
    const refName=`refs/agent-pipeline/afk/${activationId}`;
    const ref=observeAfkGitAuthority(repository.primaryRoot,refName);
    if(!ref.ok)fail('SDC-AUTHORITY-UNAVAILABLE','controlled AFK private ref unavailable');
    const privateRef=ref.refOid===null?null:{ref:refName,objectFormat:ref.objectFormat,oid:ref.refOid};
    const ledgerMemberRefs=value.renamedStateObservation!==null
      ?controlledAfkRenamedPhysicalMembers(value,state)
      :withSessionAuthorityBoundary({repository},boundary=>{
      const producerPort=createAfkLedgerAuthorityProducerPort({repository});
      const producer=inspectSourceOwnedSessionAuthorityProducerRecord({boundary,producerPort});
      if(value.exercise==='interrupt-after-state-rename'&&value.ledgerObservationAnchor===null)
        value.ledgerObservationAnchor=producer;
      return producer.record.members.map(row=>{
        const member=inspectSourceOwnedSessionAuthorityMemberRecord({boundary,producerPort,memberRef:row.memberRef});
        return {...member.memberRef};
      });
    });
    const again=observeAfkGitAuthority(repository.primaryRoot,refName);
    const afterState=continuityCompanionEffectImage(repository,{scope:'repository',
      path:relative(repository.primaryRoot,statePathForMethod(repository.primaryRoot)).split(sep).join('/'),preimage:null,postimage:null});
    if(!again.ok||!continuityAuthorityEqual(ref,again)||!continuityAuthorityEqual(state,afterState)
        ||!continuityAuthorityEqual(owningMemberRef,continuityAuthorityPrivateRef(repository,join(repository.commonDir,owningMemberRef.path.slice(5)))))
      fail('SDC-AUTHORITY-CAS','controlled AFK final physical snapshot changed');
    for(const row of generations) {
      const path=join(repository.commonDir,row.ref.path.slice(5));
      if(!continuityAuthorityEqual(row.ref,continuityAuthorityPrivateRef(repository,path))
          ||sha256(assertPrivateCleanupFile(path,'controlled AFK final generation'))!==row.ref.sha256)
        fail('SDC-AUTHORITY-CAS','controlled AFK final generation changed');
    }
    if(!continuityAuthorityEqual(before,controlledAfkExerciseDirectory(repository,directory)))
      fail('SDC-AUTHORITY-CAS','controlled AFK final generation namespace changed');
    controlledAfkExerciseOrigin(value);
    return Object.freeze({state,ledger,privateRef,owningMemberRef,ledgerMemberRefs});
  } catch(error) {value.snapshotError=controlledAfkExerciseCodes.has(error?.code)?error.code:'SDC-AUTHORITY-UNAVAILABLE';return null;}
}

function bindControlledAfkExerciseAdmission(row) {
  const value=controlledAfkExerciseCurrent();if(!value)return;
  if(value.admissionRow||row.operation!==value.operation||row.data!==value.data
      ||row.executionHandle!==value.request.executionHandle||row.activationId!==value.request.activationId
      ||row.kind!==value.request.kind||row.inputSha256!==canonicalSha256(value.request.input))
    fail('SDC-AUTHORITY-CAS','controlled AFK admission ownership changed');
  value.admissionRow=row;
}

function controlledAfkExerciseReplay(row,result) {
  const value=controlledAfkExerciseCurrent();
  if(!value||value.exercise!=='replay-settled-admission')return;
  if(value.admissionRow!==row||row.closed||value.reachedStage!==null)
    fail('SDC-AUTHORITY-CAS','controlled AFK replay ownership changed');
  value.reachedStage='after-first-host-settlement';value.before=controlledAfkExerciseSnapshot(value);
  value.exerciseResult=executeSourceOwnedAfkHostTransaction({admissionHandle:row.admissionHandle});
  value.after=controlledAfkExerciseSnapshot(value);
}

function controlledAfkExerciseCompanion(operation,executionHandle,entry,argv) {
  const value=controlledAfkExerciseCurrent();
  if(!value||value.exercise!=='run-companion-without-own-context'||entry!=='afk-project')return null;
  const row=value.admissionRow,contextHandle=continuityCompanionContextScope.getStore();
  const context=contextHandle&&continuityCompanionContexts.get(contextHandle);
  if(!row||row.closed||row.operation!==operation||row.executionHandle!==executionHandle
      ||continuityAfkInvocationScope.getStore()!==row||row.phase!=='projecting'
      ||continuityAfkProjectionForState.get(operation)!==row
      ||!context||context.operation!==operation||context.executionHandle!==executionHandle
      ||context.entry!==entry||value.reachedStage!==null)
    fail('SDC-AUTHORITY-CAS','controlled AFK companion ownership changed');
  value.reachedStage='inside-fixed-companion-without-context';
  return {result:continuityCompanionContextScope.exit(()=>runSanctionedPipelineState(argv,{dir:operation.data.repository.primaryRoot}))};
}

export const continuityVerificationCaptured=new WeakMap();

export function captureContinuityVerificationOwner(owned){
  // Inert custody only: no ready/approved/suite predicate can regress the original bind.
  continuityVerificationCaptured.set(owned.prepared.operationHandle,owned);
}
