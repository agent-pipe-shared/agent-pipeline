// SPDX-License-Identifier: SUL-1.0
// Guard module "native-goldfish-host-state-part-3" (layer 2), split out of native-goldfish-host-state.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { nativeManagedDigest, nativeManagedFault, nativeManagedCurrentOwner, readNativeManagedInventory } from "./native-managed-authority-support.mjs";
import { withSessionAuthorityBoundary, refreshSourceOwnedDispatchAuthorityMember, inspectSourceOwnedSessionAuthorityProducerRecord, inspectSourceOwnedSessionAuthorityMemberRecord, healSessionAuthorityDrift } from "./session-authority-registry.mjs";
import { planSettledPending } from "./settled-pending-plan.mjs";
import { inspectSignedDescriptorCustodyRepository } from "./worktree-lifecycle.mjs";
import { mkdirSync, realpathSync, renameSync, lstatSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, relative, resolve } from "node:path";
import { agyHostGitEnvironment } from "./agy-host-commit-admission.mjs";
import { isOwnRedEvidencePath } from "./dispatch-briefing-build.mjs";
import { createAgyFamilyDispatchAuthorityProducerPort } from "./agy-session-dispatch.mjs";
import { readAgyAuthorityInventory } from "./agy-host-observed-store.mjs";
import { parseStrictJson } from "./governance-event.mjs";
import { observeCurrentPlanApprovalForCalibration } from "./pipeline-state-plan-approval-core.mjs";
import { isMaintenanceDelivery } from "./native-goldfish-host-return.mjs";
import { maintenanceScopeRefusal } from "./maintenance-delivery.mjs";
import { sliceQueueLocation, readSliceQueueSource, writeWorkingQueue } from "./slice-queue-location.mjs";
import { SLICE_QUEUE_MAX_BYTES, checkCancelClass, validateSliceQueue, normalizeScope, scopesOverlap } from "./slice-queue.mjs";
import { DISPATCH_RECORD_SCHEMA, coveringPath, declaredCommits, declaredPaths, isNoDeliveryOutcome, isSafeTaskId, isTerminalOutcome } from "./dispatch-record.mjs";
import { fileURLToPath } from "node:url";
import { ID, INTEGRATED_ASIDE_SUFFIX, NATIVE_TERMINAL_SIBLING_RACES, SHA, SLICE_QUEUE_SCRIPT, cancelClassArg, cancelClassTeaching, createNativeGoldfishAuthorityProducerPort, deliveryBinding, digest, effectiveNativePendingState, exact, integratedAsideDirectory, nativeAuthorityOwner, nativeAuthorityScan, nativeScopeAmendments, orphanReservationRepair, recoverNativeAuthorityOperation, resolveGovernedItemQueue, retryWhileSessionAuthorityLockHeld, writeExclusive } from "./native-goldfish-host-state-part-1.mjs";
import { agyReservationNamesSlice, governedCheckHandles, itemCheckSnapshot, nativeAuthorityScanCurrent, ownerFault, readNativeReservedItemScopes, readOrchestratorCommitIntegratedSlices, readSettledItemSliceIds, reservationFault, scanOrchestratorCommitIntegration, sessionAuthorityRegistryAbsent, writeGovernedQueue } from "./native-goldfish-host-state-part-2.mjs";

// C75 I (T-S7; draft ADR "a wave status derived from commits may release dependent slices"): when the session-authority registry cannot be read (fault classes c to e),
// the commit evidence still says which slices landed. A slice counts as integrated from it only when ALL of three conditions hold: (1) its check sources and their dependencies are
// unchanged between the integrating commit and the candidate (and the working tree), (2) a terminal dispatch record of that dispatch covers every path of the integrating commit,
// (3) the caller marks the result derived (nativeRegistry "unreadable", the label below). This only reads: no member is released, no integration record is written, no reservation is cleared.
export const DERIVED_DELIVERY_LABEL='delivered (derived from commits)';
const deriveGit=(root,args)=>spawnSync('git',['--literal-pathspecs','-C',root,...args],{env:agyHostGitEnvironment(),shell:false,timeout:30000,maxBuffer:16*1024*1024,encoding:'utf8',stdio:['ignore','pipe','pipe']});

/** Condition 1: every check path and dependency is a blob at the integrating commit, and `git diff --quiet` shows no change from it to the candidate or from the candidate to the working tree. Anything else fails closed. */
function checkerUnchangedSince({root,integrating,candidate,checks}){
  if(!Array.isArray(checks)||checks.length===0)return false;
  const paths=[...new Set(checks.flatMap(check=>[check?.path,...(Array.isArray(check?.dependencies)?check.dependencies:[])]))].sort();
  if(paths.some(path=>typeof path!=='string'||path===''||path.startsWith('-')||path.startsWith(':')||/[\u0000-\u001f]/u.test(path)))return false;
  const tree=deriveGit(root,['ls-tree','-z',integrating,'--',...paths]);
  if(tree.error||tree.status!==0)return false;
  const blobs=new Set(tree.stdout.split('\0').map(row=>/^\d+ blob [0-9a-f]+\t(.+)$/u.exec(row)?.[1]).filter(Boolean));
  if(paths.some(path=>!blobs.has(path)))return false;
  return [[integrating,candidate],[candidate]].every(revisions=>{const diff=deriveGit(root,['diff','--quiet',...revisions,'--',...paths]);return !diff.error&&diff.status===0;});
}

/** Condition 2: the dispatch record of the slice's dispatch is terminal (and an authored delivery), names this commit when it names any, declares its paths, and covers every path the commit changed. */
function terminalRecordCoversCommit({root,sliceId,commit}){
  if(!isSafeTaskId(sliceId))return false;
  let record;
  try{
    const path=join(root,'evidence',`dispatch-record-${sliceId}.json`),entry=lstatSync(path);
    if(!entry.isFile()||entry.isSymbolicLink()||entry.size<1||entry.size>2*1024*1024)return false;
    record=JSON.parse(readFileSync(path,'utf8'));
  }catch{return false;}
  if(record===null||typeof record!=='object'||Array.isArray(record)||(record.taskId!==undefined&&record.taskId!==sliceId))return false;
  if(!isTerminalOutcome(record.outcome)||isNoDeliveryOutcome(record.outcome)||(record.outcomeClassification!==undefined&&record.outcomeClassification?.kind!=='authored-commit'))return false;
  const named=declaredCommits(record),declared=declaredPaths(record);
  if(declared===null||(named!==null&&!named.some(entry=>{const sha=entry.trim().toLowerCase();return sha.length>=7&&(commit.startsWith(sha)||sha.startsWith(commit));})))return false;
  const changed=deriveGit(root,['show','--no-renames','--name-only','--format=','-z',commit]);
  if(changed.error||changed.status!==0)return false;
  const paths=changed.stdout.split('\0').filter(Boolean);
  // The one path beyond the record's claim a native host commit may carry is the dispatch's own RED evidence file (the verifier's predicate, never a blanket exemption).
  const ownEvidence=path=>record.schema===DISPATCH_RECORD_SCHEMA&&record.outcomeClassification?.kind==='authored-commit'&&['claude','codex'].includes(record.runner)&&isOwnRedEvidencePath(path,sliceId)&&!declared.includes(path);
  const claimed=paths.filter(path=>!ownEvidence(path));
  return claimed.length>0&&claimed.every(path=>coveringPath(path,declared)!==null);
}

/** The slices the commit evidence integrates under all of conditions 1 and 2 (only direct evidence: a slice superseded without a commit of its own is not derived). Pure read; never throws a git fault, it fails closed. */
export function deriveCommitIntegratedSlices({repository,governed}){
  const root=repository.primaryRoot,candidate=repository.candidate.commit;
  const scan=scanOrchestratorCommitIntegration({root,candidateCommit:candidate,slices:governed.normalized.slices});
  return [...scan.commits].filter(([sliceId,commit])=>{
    const row=governed.normalized.slices.find(item=>item.id===sliceId);
    return Boolean(row)&&checkerUnchangedSince({root,integrating:commit,candidate,checks:row.delivery?.checks})&&terminalRecordCoversCommit({root,sliceId,commit});
  }).map(([sliceId])=>sliceId);
}

/** PF-45: cancels a never-started slice of the governed item queue and releases the slices that wait on it.
 * Never started means no native dispatch state and no unreleased AGY reservation names the slice, and no
 * "Dispatch: <slice> (goldfish)" commit after its base touches its write scope. Its id is removed from every
 * dependsOn: nothing of it will be delivered, so nothing may wait on it. The shared critic and an already
 * cancelled slice are refused. */
export function cancelUnstartedGovernedItemSlice({root,sliceId,reason,started=false,cancelClass}={}) {
  try {
    if(typeof sliceId!=='string'||!ID.test(sliceId))return {status:'refused',code:'SQ-ITEM-CANCEL-INPUT',reason:'the slice id is not a queue slice id'};
    if(typeof reason!=='string'||!reason.trim()||reason.length>500||/[\u0000-\u001f\u007f]/u.test(reason))return {status:'refused',code:'SQ-ITEM-CANCEL-INPUT',reason:'--reason needs one line of at most 500 characters'};
    // D75: a cancel names its class; a later re-dispatch is decided from the class, not from the free-text reason. Refused before any queue read, so nothing is written.
    const classVerdict=checkCancelClass(cancelClass);
    if(!classVerdict.ok)return {status:'refused',code:classVerdict.code,reason:classVerdict.reason,repair:classVerdict.repair};
    const physical=realpathSync(resolve(root));
    const governed=resolveGovernedItemQueue({root:physical});
    if(governed.status!=='required')return governed.status==='refused'?governed:{status:'refused',code:'SQ-ITEM-CANCEL-NO-COURSE',reason:'no governed item queue exists for the approved feature'};
    const repository=inspectSignedDescriptorCustodyRepository(physical),location=sliceQueueLocation({root:physical,planDir:dirname(governed.path)});
    // C67-TN1E: the native dispatches whose reservation this cancel settled. The result names them; each one's armed registry member is retired by the CLI caller
    // (slice-queue cancel, session-authority-repair take-over), never here: this kernel file imports no routine-repair.
    const settledDispatches=new Set();
    const result=retryWhileSessionAuthorityLockHeld(entered=>withSessionAuthorityBoundary({repository},boundary=>{
      entered.value=true;settledDispatches.clear();
      // D51 (3): no bound session is required. Cancelling only releases (nothing of the slice is
      // delivered), and neither the agent's shell nor the PO's terminal ever carries a session binding.
      const source=readSliceQueueSource(location,{maxBytes:SLICE_QUEUE_MAX_BYTES}),raw=parseStrictJson(source.bytes.toString('utf8'));
      if(!validateSliceQueue(raw).ok)throw nativeManagedFault('item-course-queue-invalid');
      const row=raw.slices.find(entry=>entry.id===sliceId);
      if(!row){
        let named=null;
        try{named=readNativeManagedInventory(repository,'native-goldfish')[0].entries.find(entry=>entry.relativePath.startsWith('pending-')&&entry.value?.delivery?.sliceId===sliceId)??null;}
        catch(error){if(error?.code!=='ENOENT'&&!sessionAuthorityRegistryAbsent(error))throw error;}
        if(named===null||started!==true)return {status:'refused',code:'SQ-NOT-FOUND',reason:`no slice ${sliceId} in ${governed.path}`,...(named!==null?{repair:orphanReservationRepair(sliceId)}:{})};
        // The queue file was restored or replaced after the dispatch started: its row is gone, the dispatch state still reserves the slice, and no
        // cancel, heal or move-aside could release that. On the caller's word that no Goldfish runs for it (--started) the missing row is
        // re-created as a CANCELLED one from the dispatch state alone (never from the current plan approval, which may be stale), so the one
        // settlement definition (a cancelled row of the governed queue) releases the reservation, and the trace stays in the tracked queue file.
        const state=named.value,scope=Array.isArray(state.delivery?.writeScope)&&state.delivery.writeScope.length?state.delivery.writeScope:(state.binding?.allowedPaths??[]);
        const criterionId=state.binding?.itemDelivery?.criterionLocator?.criterionId;
        const orphanRow={id:sliceId,title:`orphan reservation of ${isSafeTaskId(criterionId)?criterionId:sliceId}`.slice(0,120),state:'cancelled',holdReason:reason.trim(),cancelClass:classVerdict.cancelClass,dependsOn:[],
          writeScope:[...scope],tier:'implementor',commitMode:'host-commit',loadClass:'light',
          delivery:{itemId:state.delivery.itemId,criteria:[isSafeTaskId(criterionId)?criterionId:sliceId],baseCommit:state.binding?.candidateCommit}};
        raw.slices.push(orphanRow);
        if(!validateSliceQueue(raw).ok)throw nativeManagedFault('item-course-orphan-row-invalid');
        writeGovernedQueue(location,source,raw);
        if(typeof state.binding?.dispatchId==='string')settledDispatches.add(state.binding.dispatchId);
        return {status:'cancelled',code:'SQ-ITEM-CANCELLED',sliceId,cancelClass:classVerdict.cancelClass,released:[],queuePath:governed.path,started:true,orphan:true,
          note:'the queue had no row for this started slice; it was re-created as cancelled from the dispatch state on the caller\'s word that no Goldfish runs for it, so its reservation no longer blocks and its write scope is no longer protected'};
      }
      if(row.state==='cancelled')return {status:'refused',code:'SQ-ITEM-CANCEL-ALREADY',reason:`slice ${sliceId} is already cancelled`};
      if(row.tier==='critic')return {status:'refused',code:'SQ-ITEM-CANCEL-CRITIC',reason:`slice ${sliceId} is the shared critic slice; it is not cancelled with this verb`};
      let native=[];
      try{native=readNativeManagedInventory(repository,'native-goldfish')[0].entries;}catch(error){if(error?.code!=='ENOENT'&&!sessionAuthorityRegistryAbsent(error))throw error;}
      if(readOrchestratorCommitIntegratedSlices({root:repository.primaryRoot,candidateCommit:repository.candidate.commit,slices:[row]}).includes(sliceId))
        return {status:'refused',code:'SQ-ITEM-CANCEL-INTEGRATED',reason:`slice ${sliceId} already has a "Dispatch: ${sliceId} (goldfish)" commit; it counts as integrated, its reservation no longer blocks, and it needs no cancel`};
      const hasNativeState=native.some(entry=>entry.relativePath.startsWith('pending-')&&entry.value?.delivery?.sliceId===sliceId);
      const hasAgyState=!hasNativeState&&agyReservationNamesSlice({repository,boundary,sliceId});
      if((hasNativeState||hasAgyState)&&started!==true)
        return {status:'refused',code:'SQ-ITEM-CANCEL-STARTED',reason:`slice ${sliceId} has ${hasNativeState?'a native dispatch state':'an unreleased AGY reservation'}, so it was started`,
          repair:`if its Goldfish still runs, let it finish through its own delivery. If it no longer runs: node ${SLICE_QUEUE_SCRIPT} cancel ${sliceId} --started --reason "<why>" ${cancelClassArg()}. ${cancelClassTeaching()}. With --started you assert that no Goldfish runs for it; its reservation then stops blocking and its write scope is no longer protected`};
      row.state='cancelled';row.holdReason=reason.trim();row.cancelClass=classVerdict.cancelClass;
      const released=[];
      for(const other of raw.slices)if((other.dependsOn??[]).includes(sliceId)){other.dependsOn=other.dependsOn.filter(id=>id!==sliceId);released.push(other.id);}
      if(!validateSliceQueue(raw).ok)throw nativeManagedFault('item-course-cancelled-queue-invalid');
      writeGovernedQueue(location,source,raw);
      for(const entry of native)if(entry.relativePath.startsWith('pending-')&&entry.value?.delivery?.sliceId===sliceId&&typeof entry.value.binding?.dispatchId==='string')settledDispatches.add(entry.value.binding.dispatchId);
      return {status:'cancelled',code:'SQ-ITEM-CANCELLED',sliceId,cancelClass:classVerdict.cancelClass,released,queuePath:governed.path,
        ...(hasNativeState||hasAgyState?{started:true,note:'a started slice was cancelled on the caller\'s word that no Goldfish runs for it; its reservation no longer blocks and its write scope is no longer protected'}:{})};
    }));
    // An AGY reservation (hasAgyState) names no native member, so it adds no id.
    if(result?.status==='cancelled'&&settledDispatches.size)result.settledDispatches=[...settledDispatches];
    return result;
  }catch(error){return {status:'refused',code:error.code??'SQ-ITEM-CANCEL-UNAVAILABLE',reason:error.reason??error.message,...(typeof error.repair==='string'?{repair:error.repair}:{})};}
}

export function inspectGovernedItemDeliveryChecks({root,handle,candidate,itemDelivery}={}) {
  const held=governedCheckHandles.get(handle);
  if(!held||held.root!==realpathSync(resolve(root)))throw nativeManagedFault('item-check-handle-unowned');
  const current=itemCheckSnapshot(root,itemDelivery,candidate);
  if(nativeManagedDigest(held.evidence.candidate)!==nativeManagedDigest(candidate)||held.evidence.contractSha256!==current.contractSha256
    ||nativeManagedDigest(held.evidence.files)!==nativeManagedDigest(current.files))throw nativeManagedFault('item-check-evidence-stale');
  return structuredClone(held.evidence);
}

/** Add only original check-covered paths to the same retained item. Scope
 * publication precedes queue repair: any interrupted update holds the wider
 * reservation and requires this authenticated same-owner replay. */
export function amendNativeGoldfishItemWriteScope(input={}) {
  try {
    if(!exact(input,['root','pendingSha256','additionalPaths'])||!SHA.test(input.pendingSha256??'')||!Array.isArray(input.additionalPaths)
      ||!input.additionalPaths.length||input.additionalPaths.length>64||input.additionalPaths.some(path=>typeof path!=='string'||!normalizeScope(path).ok||/[?*{}]/u.test(path)))throw nativeManagedFault('native-item-scope-input');
    const {root,pendingSha256}=input,repository=inspectSignedDescriptorCustodyRepository(root),owner=nativeAuthorityOwner(repository),port=createNativeGoldfishAuthorityProducerPort({repository});
    return withSessionAuthorityBoundary({repository},boundary=>{
      const producer=inspectSourceOwnedSessionAuthorityProducerRecord({boundary,producerPort:port}),read=nativeAuthorityScan(owner);
      const entry=read.entries.find(row=>row.relativePath.startsWith('pending-')&&row.sourceFact.sha256===pendingSha256),operation=[...owner.operations.values()].find(row=>row.pendingSha256===pendingSha256);
      const current=nativeManagedCurrentOwner(repository);
      if(!entry?.value.binding.itemDelivery||!operation||!['armed','running'].includes(operation.phase)||current.association.state!=='bound'
        ||nativeManagedDigest(current.association)!==nativeManagedDigest(operation.association))throw ownerFault('native-item-scope-owner',{repository,operation:entry?.value.binding.itemDelivery&&['armed','running'].includes(operation?.phase)?operation:null,current,sliceId:entry?.value.delivery?.sliceId});
      const members=producer.record.members.map(row=>inspectSourceOwnedSessionAuthorityMemberRecord({boundary,producerPort:port,memberRef:row.memberRef})).filter(row=>row.record.bindingSha256===operation.bindingSha256);
      if(members.length!==1||!['armed','running'].includes(members[0].record.phase))throw nativeManagedFault('native-item-scope-released-or-foreign');
      const original=entry.value.binding.itemDelivery,checks=original.checks;
      if(input.additionalPaths.some(path=>!checks.some(check=>check.dependencies.includes(path))))throw nativeManagedFault('native-item-scope-check-contract-amendment-required');
      const governed=resolveGovernedItemQueue({root:repository.primaryRoot}),approval=observeCurrentPlanApprovalForCalibration({rootDir:repository.primaryRoot});
      const item=governed.status==='required'?governed.normalized.slices.find(row=>row.id===original.sliceId):null;
      if(!item||item.delivery.itemId!==original.itemId||approval.status!=='eligible'||item.delivery.approvalSha256!==approval.approvalSha256
        ||nativeManagedDigest(deliveryBinding(item.delivery))!==nativeManagedDigest(deliveryBinding(original))||nativeManagedDigest(item.delivery.checks)!==nativeManagedDigest(checks))throw nativeManagedFault('native-item-scope-approved-course-unavailable');
      const amendments=nativeScopeAmendments(read,entry,operation),latest=amendments.at(-1),effective=effectiveNativePendingState(read,entry);
      const allowedPaths=[...new Set([...effective.binding.allowedPaths,...effective.delivery.writeScope,...input.additionalPaths])].sort(),writeScope=[...new Set([...effective.delivery.writeScope,...input.additionalPaths])].sort();
      if(allowedPaths.length>64||writeScope.length>64)throw nativeManagedFault('native-item-scope-record-bound');
      // ADR-0097: an amendment never widens a maintenance delivery past its narrow scope.
      if(isMaintenanceDelivery(item.delivery)){const refusal=maintenanceScopeRefusal(writeScope);if(refusal)throw Object.assign(nativeManagedFault(refusal.reason),{code:refusal.code,repair:refusal.repair});}
      const unchanged=nativeManagedDigest(allowedPaths)===nativeManagedDigest([...effective.binding.allowedPaths].sort());
      const raw=structuredClone(governed.queue),rawItem=raw.slices.find(row=>row.id===original.sliceId);
      if(!unchanged&&nativeManagedDigest(item.writeScope)!==nativeManagedDigest(effective.delivery.writeScope))throw nativeManagedFault('native-item-scope-queue-recovery-required');
      const {reservations}=readNativeReservedItemScopes({repository,boundary});
      const blocking=reservations.find(row=>row.pendingSha256!==pendingSha256&&scopesOverlap(row.writeScope,writeScope));
      if(blocking)throw reservationFault('item-delivery-scope-collision',blocking.sliceId);
      const agyPort=createAgyFamilyDispatchAuthorityProducerPort({repository}),agyProducer=inspectSourceOwnedSessionAuthorityProducerRecord({boundary,producerPort:agyPort});
      const released=new Set(agyProducer.record.members.map(row=>inspectSourceOwnedSessionAuthorityMemberRecord({boundary,producerPort:agyPort,memberRef:row.memberRef}).record).filter(row=>row.phase==='released').map(row=>row.bindingSha256));
      const agy=readAgyAuthorityInventory({repository,namespaceIds:['registered-opaque-context-lifetimes']}),rank={reserved:0,armed:1,running:2,'terminal-observed':3},latestAgy=new Map();
      for(const row of agy.entries.filter(row=>row.value?.basis?.itemDelivery)){const prior=latestAgy.get(row.value.operationId);if(!prior||(rank[row.value.phase]??0)>(rank[prior.value.phase]??0)||row.value.phase===prior.value.phase&&(row.value.revision??0)>(prior.value.revision??0))latestAgy.set(row.value.operationId,row);}
      const settled=readSettledItemSliceIds({repository,boundary,governed});
      const agyBlocking=[...latestAgy.values()].find(row=>!released.has(row.value.bindingSha256)&&!settled.has(row.value.basis.itemDelivery.sliceId)&&scopesOverlap(row.value.basis.itemDelivery.writeScope,writeScope));
      if(agyBlocking)throw reservationFault('item-delivery-scope-collision',agyBlocking.value.basis.itemDelivery.sliceId);
      const location=sliceQueueLocation({root:repository.primaryRoot,planDir:dirname(governed.path)}),queueSource=readSliceQueueSource(location,{maxBytes:SLICE_QUEUE_MAX_BYTES}),queueBytes=queueSource.bytes;
      if(digest(queueBytes)!==governed.sha256)throw nativeManagedFault('native-item-scope-queue-cas');
      rawItem.writeScope=writeScope;
      if(!validateSliceQueue(raw).ok)throw nativeManagedFault('native-item-scope-queue-invalid');
      const postBytes=Buffer.from(JSON.stringify(raw,null,2)+'\n');
      if(unchanged&&nativeManagedDigest(item.writeScope)===nativeManagedDigest(effective.delivery.writeScope))return {status:'unchanged',code:'NGHS-ITEM-SCOPE-UNCHANGED',pendingSha256,memberRef:members[0].memberRef};
      // A replay may complete only the exact queued postimage already registered
      // by this original Source owner. Other queue edits require recovery.
      if(unchanged&&(!latest||digest(queueBytes)!==latest.value.queuePreimageSha256||digest(postBytes)!==latest.value.queuePostimageSha256))throw nativeManagedFault('native-item-scope-recovery-cas');
      const after=observeCurrentPlanApprovalForCalibration({rootDir:repository.primaryRoot});
      if(after.status!=='eligible'||after.stateSha256!==approval.stateSha256||after.approvalSha256!==approval.approvalSha256)throw nativeManagedFault('native-item-scope-approval-cas');
      recoverNativeAuthorityOperation({repository,owner,operation,port,boundary});
      let scopeRef=latest?.sourceFact,revision=amendments.length;
      if(!unchanged){
        revision++;
        if(revision>64)throw nativeManagedFault('native-item-scope-record-bound');
        const value={schema:'pipeline.native-goldfish-item-scope.v1',pendingSha256,bindingSha256:operation.bindingSha256,revision,previousScopeSha256:latest?.sourceFact.sha256??pendingSha256,
          allowedPaths,writeScope,queuePreimageSha256:digest(queueBytes),queuePostimageSha256:digest(postBytes)};
        scopeRef=writeExclusive(repository.commonDir,`authority-scope-${pendingSha256}-${revision}.json`,value);
        const refreshed=refreshSourceOwnedDispatchAuthorityMember({boundary,producerPort:port,memberHandle:operation.memberHandle,expectedMemberRef:operation.memberRef,operationHandle:operation.handle});operation.memberRef=refreshed.memberRef;
      }
      writeWorkingQueue(location,postBytes,queueSource,{maxBytes:SLICE_QUEUE_MAX_BYTES,casError:()=>nativeManagedFault('native-item-scope-queue-cas')});
      return {status:'amended',code:'NGHS-ITEM-SCOPE-AMENDED',pendingSha256,revision,scopeRef,memberRef:operation.memberRef,allowedPaths,writeScope};
    });
  }catch(error){return {status:'refused',code:error.code??'NGHS-ITEM-SCOPE-UNAVAILABLE',reason:error.reason??error.message,reservation:'retained',...(typeof error.repair==='string'?{repair:error.repair}:{})};}
}

/** C29 K-38 (Glossover, parallel run 2026-11-14): the stop's integration ran once, so a sibling stop writing the registry at the same moment
 * (SDC-AUTHORITY-CAS, a held lock, or one of the sibling races the terminal release already retries) left a delivered item "integration refused".
 * Those refusals are now repeated on a fresh boundary, as the terminal release does: at least NATIVE_BOUNDARY_REBIND_LIMIT rounds and further
 * rounds while the retry budget lasts, with a growing pause capped at one second. Every other refusal, and the last one, is returned.
 * SDC-AUTHORITY-CAS also carries structural refusals (a broken binding, a duplicate member, a drifted namespace) that a fresh boundary cannot
 * cure, and which of its reasons a sibling stop can cause on this path is not measured (the live K-38 refusal recorded no reason). So the named
 * race reasons get the whole budget, while any other SDC-AUTHORITY-CAS gets only the fixed NATIVE_BOUNDARY_REBIND_LIMIT rounds (a few seconds)
 * and is then returned. `deadlineMs` is a hard end the caller owns (the stop hook passes what is left of its own host timeout); no round starts
 * after it, the minimum round count included. */
export const NATIVE_INTEGRATION_RACE_REFUSALS=Object.freeze({
  'SDC-LOCK-HELD':Object.freeze(['registry-lock-held']),
  'SDC-AUTHORITY-CAS':Object.freeze(['reference-preimage-changed','publication-preimage-changed','read-generation-drift','release-prefix-changed','member-record-not-current','domain-transition-registry-concurrent-writer']),
});

/** 'race' (a named sibling race: whole budget), 'unclassified-cas' (any other SDC-AUTHORITY-CAS: fixed rounds only) or null (returned at once). */
export function integrationRefusalRetryClass(result){
  if(result?.status!=='refused')return null;
  if((NATIVE_INTEGRATION_RACE_REFUSALS[result.code]??[]).includes(result.reason)||NATIVE_TERMINAL_SIBLING_RACES.includes(result.reason))return 'race';
  return result.code==='SDC-AUTHORITY-CAS'?'unclassified-cas':null;
}

/** C73 G12a (5): the in-flight sibling dispatch (a pending state with an item delivery and no terminal record yet) whose write scope holds `path`, or null. The dependency-readiness read compares
 * an integrated item's check files in the working tree with the commit; a difference inside the scope of a dispatch that is still running is that dispatch's own uncommitted edit, not a weakened checker.
 * A lock-free read of the private files; any fault, and a path no running sibling owns, answer null (the checker-changed refusal then stays as it was). */
export function inFlightSiblingOwningPath(root,path){
  try{
    const {read}=nativeAuthorityScanCurrent(root);
    for(const entry of read.entries.filter(row=>row.relativePath.startsWith('pending-')&&row.value.delivery)){
      if(read.entries.some(row=>row.relativePath===`authority-terminal-${entry.sourceFact.sha256}.json`))continue;
      const scope=effectiveNativePendingState(read,entry).delivery.writeScope;
      if(Array.isArray(scope)&&scopesOverlap(scope,[path]))return {sliceId:entry.value.delivery.sliceId,dispatchId:entry.value.binding.dispatchId};
    }
  }catch{/* unknown: no sibling is named */}
  return null;
}

/** Retires the integrated pending state with its authority records and agent association (moved aside and retained, never deleted) and moves the
 * registry baseline in the same boundary. Kept, with the reason and the repair, whenever a sibling could still need the files or a reader would lose a fact. */
export function retireIntegratedNativePending({repository,owner,boundary,operation,pendingSha256}){
  const repair=`node ${fileURLToPath(new URL('../scripts/routine-repair.mjs',import.meta.url))} run settled-pending-aside --root ${repository.primaryRoot} --reason "<why>"`;
  const kept=reason=>({status:'kept',reason,repair});
  const dir=join(repository.commonDir,'agent-pipeline/run/native-goldfish-host-commit');
  const moved=[];let aside=null;
  const putBack=()=>{for(const file of moved.splice(0).reverse()){try{renameSync(join(aside,file),join(dir,file));}catch{/* the retained copy is intact; heal names the rest */}}};
  try{
    const read=nativeAuthorityScan(owner),entry=read.entries.find(row=>row.relativePath.startsWith('pending-')&&row.sourceFact.sha256===pendingSha256);
    if(!entry)return kept('the pending state is not on disk');
    const terminalOf=row=>read.entries.find(other=>other.relativePath===`authority-terminal-${row.sourceFact.sha256}.json`);
    const others=read.entries.filter(row=>row.relativePath.startsWith('pending-')&&row!==entry);
    // A dispatch that is not terminal is in flight, and a sibling's lineage proof (terminal record, receipt, public terminal files) may name this one.
    const open=others.filter(row=>!terminalOf(row));
    if(open.length)return kept(`${open.length} other dispatch(es) are still in flight (a pending state without a terminal record), so this pending state is kept for their lineage and their registry baseline`);
    // Only a receipt that a sibling still on disk names as its terminal observation counts (the receipt of a retired sibling stays behind and proves nothing).
    if(others.some(row=>{const receipt=read.entries.find(other=>other.sourceFact.sha256===terminalOf(row).value.observationSha256);return Array.isArray(receipt?.value?.foreignCommits)&&receipt.value.foreignCommits.some(proof=>proof?.pendingSha256===pendingSha256);}))return kept('a sibling receipt names this pending state as its lineage proof');
    // The integration record is read by dependency admission; it leaves only when commit evidence derives the same fact (Dispatch: <slice> (goldfish)).
    const governed=resolveGovernedItemQueue({root:repository.primaryRoot}),sliceId=entry.value.delivery?.sliceId;
    if(governed.status!=='required'||!readOrchestratorCommitIntegratedSlices({root:repository.primaryRoot,candidateCommit:repository.candidate.commit,slices:governed.normalized.slices}).includes(sliceId))return kept('commit evidence (a commit with the trailer Dispatch: <slice> (goldfish)) does not prove the slice integrated, so the integration record stays the only record of it');
    const plan=planSettledPending({pendingDir:dir,reservations:[{pending:entry.relativePath,status:'ok',settled:'integrated',dispatchId:entry.value.binding?.dispatchId??null,sliceId,commit:null}]});
    if(plan.kept.length||plan.retire.length!==1)return kept(plan.kept[0]?.reason??'the pending state could not be planned for retirement');
    const files=[plan.retire[0].name,...plan.retire[0].siblings,...read.entries.filter(row=>row.relativePath.startsWith('agent-')&&row.value?.pendingFile===entry.relativePath).map(row=>row.relativePath)];
    const name=`${new Date().toISOString().replace(/[^0-9]/gu,'')}-${pendingSha256.slice(0,12)}${INTEGRATED_ASIDE_SUFFIX}`;
    aside=join(integratedAsideDirectory(repository),name);
    mkdirSync(aside,{recursive:true,mode:0o700});
    for(const file of files){renameSync(join(dir,file),join(aside,file));moved.push(file);}
    // The registry baseline moves in this same boundary: nothing of this producer is in flight (checked above), so the heal re-anchors exactly this retirement.
    // The scan inside it drops the operation of the retired pending state, because the retained aside proves the retirement.
    const healed=healSessionAuthorityDrift({boundary});
    if(healed.status!=='readable'){putBack();return kept(`the registry baseline could not be moved with the retirement (${healed.code??healed.status}); the files were put back`);}
    return {status:'retired',aside:name,files:files.length};
  }catch(error){
    putBack();
    return kept(`the retirement was not completed (${String(error?.reason??error?.message??error).slice(0,160)}); files moved so far were put back`);
  }
}

/** True only when `rel` is a repository-relative existing non-symlink directory inside `root`. */
export function isExistingRepoDirectory(root, rel) {
  if (typeof root !== "string" || typeof rel !== "string" || rel === "" || rel.startsWith("/") || rel.includes("\\")) return false;
  try {
    const target = resolve(root, rel);
    const within = relative(root, target);
    if (!within || within.startsWith("..")) return false;
    const info = lstatSync(target);
    return !info.isSymbolicLink() && info.isDirectory();
  } catch {
    return false;
  }
}

/** True when `path` is literally in `queueScope` or lies beneath an existing non-symlink directory entry in `queueScope`. */
export function scopeEntryCoversPath(root, queueScope, path) {
  if (!Array.isArray(queueScope) || typeof path !== "string") return false;
  return queueScope.includes(path) || queueScope.some((entry) => typeof entry === "string" && path.startsWith(`${entry}/`) && isExistingRepoDirectory(root, entry));
}

/** True when `allowedPaths` refines every existing directory entry in `queueScope` to exact file(s) under it while preserving all non-directory entries and adding nothing outside. */
export function isDirectoryScopeRefinement(root, queueScope, allowedPaths) {
  const no = { refined: false, directories: [] };
  if (typeof root !== "string" || !Array.isArray(queueScope) || !Array.isArray(allowedPaths) || queueScope.length === 0 || allowedPaths.length === 0) return no;
  const directories = queueScope.filter((entry) => typeof entry === "string" && isExistingRepoDirectory(root, entry));
  if (directories.length === 0) return no;
  if (!directories.every((dir) => !allowedPaths.includes(dir))) return no;
  const files = queueScope.filter((entry) => !directories.includes(entry));
  if (!files.every((file) => allowedPaths.includes(file))) return no;
  if (!allowedPaths.every((path) => typeof path === "string" && (files.includes(path) || directories.some((dir) => path.startsWith(`${dir}/`))))) return no;
  if (!directories.every((dir) => allowedPaths.some((path) => path.startsWith(`${dir}/`)))) return no;
  return { refined: true, directories };
}
