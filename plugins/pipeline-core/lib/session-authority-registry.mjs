// SPDX-License-Identifier: SUL-1.0

import { AsyncLocalStorage } from "node:async_hooks";
import { constants, closeSync, fstatSync, fsyncSync, lstatSync, openSync, readFileSync, readdirSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { canonical } from "./po-approval-proof.mjs";
import * as onboarding from "./onboarding-continuity.mjs";
import * as hgo from "./human-guard-override.mjs";
import * as state from "./pipeline-state-authority-core.mjs";
import * as windowsAuthority from "./windows-owned-authority-backend.mjs";
import * as domainTransitionOwner from "./session-authority-domain-owner.mjs";
import { parseStrictJson as parseDomainTransitionJson } from "./governance-event.mjs";
import { ID, LOCK_PATH, ROOT, SESSION_AUTHORITY_LIMITS, acquireRegistryLock, association, boundary, boundaryBrands, boundaryContext, boundaryPorts, cataloguePath, definitions, digest, equal, exact, fail, freeze, generation, hash, id, isWin, legacyControlContext, memberPath, memberships, nativeLockRemove, nativeSourceRead, operation, owned, participant, projection, publish, readRaw, readRecord, readRef, ref, refreshCertificates, releaseSessionAuthorityLock as rawReleaseSessionAuthorityLock, repoDigest, repository, safePath, saveProducer, sessionAuthorityRefusalRepair as rawSessionAuthorityRefusalRepair, sha, sourceFacts, stage, stateRead, syncDirectory, withSessionAuthorityBoundary as rawWithSessionAuthorityBoundary } from "./session-authority-registry-part-1.mjs";
import { advanceOwnedSessionAuthorityMember, healSessionAuthorityDrift as rawHealSessionAuthorityDrift, inspectSourceOwnedSessionAuthorityMember, memberFor, migrateSourceUpdatedSessionAuthorityRegistry as rawMigrateSourceUpdatedSessionAuthorityRegistry, moveSessionAuthorityRegistryAside as rawMoveSessionAuthorityRegistryAside, pruneSettledSessionAuthorityMembers as rawPruneSettledSessionAuthorityMembers, releaseSessionAuthorityMember, reserveSessionAuthorityMember, retireSettledSessionAuthorityMembers as rawRetireSettledSessionAuthorityMembers, retiredRegistryAdmission, retiredRegistryDescriptorGuard, retiredRegistryObservation, retiredRegistryScopes, selectPort, stateIncidenceNamespaces, stateWriteEntries, stateWriteRefreshTickets } from "./session-authority-registry-part-2.mjs";

export { SESSION_AUTHORITY_EVENT_STAGES, SESSION_AUTHORITY_LIMITS, SESSION_AUTHORITY_LOCK_WAIT_MS, SESSION_AUTHORITY_RETIRED_LOCKS_KEPT, SESSION_AUTHORITY_SETTLED_MEMBERS_KEPT, captureSessionAuthorityPublications, createSessionAuthorityMethodStageObserver, inspectSessionAuthorityLock, installedSourceSha256, isActiveSourceOwnedSessionAuthorityBoundary, judgeSessionAuthorityLockOwner, readSessionAuthorityGeneration, readSessionAuthorityPublications, registryLockRepairText, sessionAuthorityLockOwner, setSessionAuthorityRegistryTestSeam, statListedRegistryEntry, syncRegistryDirectory, withSessionAuthorityMethodStages } from "./session-authority-registry-part-1.mjs";
export { executeSourceOwnedSessionAuthorityPlanning, initializeSessionAuthorityRegistry, inspectSessionAuthorityRegistryRead, inspectSourceOwnedNativeDispatchPendingRecord, inspectSourceOwnedSessionAuthorityMember, inspectSourceOwnedSessionAuthorityMemberRecord, inspectSourceOwnedSessionAuthorityMemberRecords, inspectSourceOwnedSessionAuthorityProducerRecord, inspectSourceOwnedSessionAuthorityStateRefresh, readSessionAuthoritySnapshot, recoverAbandonedSessionAuthorityMember, recoverSessionAuthorityMember, registerSessionAuthorityTarget, releaseLostSessionAuthorityMember, releaseSessionAuthorityMember, reserveSessionAuthorityMember, withSessionAuthorityReadScope } from "./session-authority-registry-part-2.mjs";

const SANDBOX_LOCK_ERRNOS = new Set(["EPERM", "EROFS", "EACCES"]);
const LOCK_CREATE_SANDBOX_PATTERN = /^registry-lock-create-failed:\s*(EPERM|EROFS|EACCES)\b/u;
const lockMountRepairText = (errno) => `${errno} on .git/agent-pipeline/session-authority/ indicates a read-only sandbox mount, not a repository defect; rerun this exact command with host/unsandboxed permissions`;
function attachLockSandboxRepair(error) {
  if (!error || typeof error !== "object") return error;
  if (error.code === "SDC-AUTHORITY-UNAVAILABLE") {
    const match = LOCK_CREATE_SANDBOX_PATTERN.exec(String(error.reason ?? ""));
    if (match && typeof error.repair !== "string") error.repair = lockMountRepairText(match[1]);
    return error;
  }
  if (typeof error.code === "string" && SANDBOX_LOCK_ERRNOS.has(error.code) && error.name !== "SessionAuthorityError") {
    const reason = `registry-lock-create-failed: ${error.code} (no lock is held; read-only sandbox mount on .git/agent-pipeline/session-authority/)`;
    const wrapped = new Error(reason, { cause: error });
    wrapped.name = "SessionAuthorityError";
    wrapped.code = "SDC-AUTHORITY-UNAVAILABLE";
    wrapped.reason = reason;
    wrapped.repair = lockMountRepairText(error.code);
    return wrapped;
  }
  return error;
}
export function sessionAuthorityRefusalRepair(code, reason, root) {
  if (code === "SDC-AUTHORITY-UNAVAILABLE") {
    const match = LOCK_CREATE_SANDBOX_PATTERN.exec(String(reason ?? ""));
    if (match) return lockMountRepairText(match[1]);
  }
  return rawSessionAuthorityRefusalRepair(code, reason, root);
}
export function withSessionAuthorityBoundary(input, callback) { try { return rawWithSessionAuthorityBoundary(input, callback); } catch (error) { throw attachLockSandboxRepair(error); } }
export function releaseSessionAuthorityLock(input) { try { return rawReleaseSessionAuthorityLock(input); } catch (error) { throw attachLockSandboxRepair(error); } }
export function healSessionAuthorityDrift(input) { try { return rawHealSessionAuthorityDrift(input); } catch (error) { throw attachLockSandboxRepair(error); } }
export function migrateSourceUpdatedSessionAuthorityRegistry(input) { try { return rawMigrateSourceUpdatedSessionAuthorityRegistry(input); } catch (error) { throw attachLockSandboxRepair(error); } }
export function moveSessionAuthorityRegistryAside(input) { try { return rawMoveSessionAuthorityRegistryAside(input); } catch (error) { throw attachLockSandboxRepair(error); } }
export function pruneSettledSessionAuthorityMembers(input, keep) { try { return rawPruneSettledSessionAuthorityMembers(input, keep); } catch (error) { throw attachLockSandboxRepair(error); } }
export function retireSettledSessionAuthorityMembers(input) { try { return rawRetireSettledSessionAuthorityMembers(input); } catch (error) { throw attachLockSandboxRepair(error); } }

function stateImage(image) {
  exact(image,['sha256','size','identity','semanticSha256'],'state-image');
  sourceFacts([{namespaceId:'selected-state',pathSha256:'0'.repeat(64),...image}],['selected-state']);
  return image;
}

function stateImageOf(fact) { const {sha256,size,identity,semanticSha256}=fact;return {sha256,size,identity,semanticSha256}; }

function stateSourceInventory(row,selectedPathSha256,push=null) {
  const value=row.port.readBaseline();
  exact(value,['memberships','legacyOperations'],'state-owner-baseline');
  memberships(value.memberships,row.participant);
  if(!Array.isArray(value.legacyOperations)||value.legacyOperations.length>4096)fail('SDC-AUTHORITY-UNAVAILABLE','state-owner-legacy-bound');
  const legacy=value.legacyOperations.map(h=>operation(row.port,h,row.participant));
  const legacyProjection=legacy.map(o=>{
    const projected={...o,sourceFacts:o.sourceFacts.filter(f=>f.pathSha256!==selectedPathSha256)};
    // Only the actual selected owning operation can change phase in this named
    // transaction. Identity and every other authority field remain compared.
    if(push&&row.port===push.producerPort&&o.bindingSha256===push.before.bindingSha256
      &&equal(o.association,push.before.association)&&equal(o.kinds,push.before.kinds))projected.phase=push.before.phase;
    return projected;
  }).map(canonical).sort();
  return {memberships:value.memberships,legacyOperationsSha256:digest(legacyProjection)};
}

function stateNonselectedConserved(before,after,pathSha256,p) {
  memberships(after,p);
  for(const prior of before){
    const next=after.find(m=>m.namespaceId===prior.namespaceId);
    if(!next||next.rootSha256!==prior.rootSha256)fail('SDC-AUTHORITY-CAS','state-namespace-root-drift');
    const a=prior.sourceFacts.filter(f=>f.pathSha256!==pathSha256),b=next.sourceFacts.filter(f=>f.pathSha256!==pathSha256);
    if(!equal(a,b))fail('SDC-AUTHORITY-CAS','state-nonselected-source-effects');
    if(!prior.sourceFacts.some(f=>f.pathSha256===pathSha256)&&!equal(prior,next))fail('SDC-AUTHORITY-CAS','state-unaffected-membership-effects');
  }
}

function stateRegistryUnchanged(before,after) {
  if(!equal(before.catalogue.ref,after.catalogue.ref)||before.rows.some((r,i)=>!equal(r.record.ref,after.rows[i].record.ref)||!equal(r.members.map(m=>({ref:m.ref,release:m.release?.ref??null})),after.rows[i].members.map(m=>({ref:m.ref,release:m.release?.ref??null})))))fail('SDC-AUTHORITY-CAS','state-writer-registry-effects');
}

function stateSelectedFacts(values,pathSha256,image,namespace) {
  for(const f of values.filter(f=>f.pathSha256===pathSha256))if(f.namespaceId!==namespace||!equal(stateImageOf(f),image))fail('SDC-AUTHORITY-CAS','state-selected-source-binding');
}

function stateVerifyOwner(row,handle,witness,inventory,plan,terminal,push=null) {
  const observation=row.port.verifySharedStateWrite(handle,witness);
  exact(observation,['memberships','memberObservations','legacyOperationsSha256'],'state-owner-witness');
  memberships(observation.memberships,row.participant);sha(observation.legacyOperationsSha256);
  if(!equal(observation.memberships,inventory.memberships)||observation.legacyOperationsSha256!==inventory.legacyOperationsSha256)fail('SDC-AUTHORITY-CAS','state-owner-witness-inventory');
  if(!Array.isArray(observation.memberObservations)||observation.memberObservations.length>4096)fail('SDC-AUTHORITY-UNAVAILABLE','state-member-observation-bound');
  const live=row.members.filter(m=>m.value.phase!=='released');
  if(observation.memberObservations.length!==live.length)fail('SDC-AUTHORITY-CAS','state-member-observation-closure');
  const seen=new Set();
  for(const o of observation.memberObservations){
    exact(o,['memberRef','association','kinds','phase','bindingSha256','sourceFacts'],'state-member-observation');ref(o.memberRef);
    if(seen.has(o.memberRef.path))fail('SDC-AUTHORITY-CAS','state-duplicate-member-observation');seen.add(o.memberRef.path);
    const old=live.find(m=>equal(m.ref,o.memberRef));
    const ownPush=push&&row.port===push.producerPort&&old&&old.value.memberId===push.memberId&&old.value.memberGeneration===push.memberGeneration;
    const expectedPhase=ownPush?push.after.phase:old?.value.phase;
    if(!old||!equal(o.association,old.value.association)||!equal(o.kinds,old.value.kinds)||o.phase!==expectedPhase||o.bindingSha256!==old.value.bindingSha256)fail('SDC-AUTHORITY-CAS','state-member-identity-effects');
    if(ownPush&&!equal(o,{memberRef:old.ref,...push.after}))fail('SDC-AUTHORITY-CAS','state-push-fresh-owner-observation');
    sourceFacts(o.sourceFacts,row.participant.namespaceIds);
    if(!equal(old.value.sourceFacts.filter(f=>f.pathSha256!==plan.selectedPathSha256),o.sourceFacts.filter(f=>f.pathSha256!==plan.selectedPathSha256)))fail('SDC-AUTHORITY-CAS','state-member-nonselected-effects');
    const oldSelected=old.value.sourceFacts.filter(f=>f.pathSha256===plan.selectedPathSha256),newSelected=o.sourceFacts.filter(f=>f.pathSha256===plan.selectedPathSha256);
    if(!equal(oldSelected.map(f=>f.namespaceId),newSelected.map(f=>f.namespaceId)))fail('SDC-AUTHORITY-CAS','state-member-selected-incidence');
    stateSelectedFacts(o.sourceFacts,plan.selectedPathSha256,terminal.postimage,stateIncidenceNamespaces[row.participant.producerId]);
  }
  return observation;
}

/** Common-first exact selected-file mutation; no observer, callback or wire fact can mint its handle. */
export function executeSourceOwnedSessionAuthorityStateWrite(input) {
  exact(input,['boundary','stateWriteHandle'],'state-write-input');
  const {boundary:token,stateWriteHandle:handle}=input,repo=boundary(token);retiredRegistryAdmission(repo,'state-write');
  for(const name of ['isOwnedStateAuthorityWriteHandle','observeStateAuthorityWrite','executeStateAuthorityWrite','observeStateAuthorityWriteTerminal'])if(typeof state[name]!=='function')fail('SDC-AUTHORITY-UNAVAILABLE','state-writer-method-missing');
  if(state.isOwnedStateAuthorityWriteHandle(handle,{repository:repo})!==true)fail('SDC-AUTHORITY-UNAVAILABLE','unowned-state-write-handle');
  const plan=state.observeStateAuthorityWrite(handle);
  exact(plan,['entry','repositorySha256','selectedPathSha256','preimage','affectedProducerIds'],'state-write-observation');
  const namedPushEntries={'state.approve-push.challenge':'challenge','state.approve-push.confirmation':'confirmation'};
  const namedEffect=namedPushEntries[plan.entry]??null;
  if((!stateWriteEntries.has(plan.entry)&&!namedEffect)||plan.repositorySha256!==repoDigest(repo))fail('SDC-AUTHORITY-CAS','state-write-entry-binding');
  sha(plan.selectedPathSha256);stateImage(plan.preimage);
  if(!Array.isArray(plan.affectedProducerIds)||new Set(plan.affectedProducerIds).size!==plan.affectedProducerIds.length)fail('SDC-AUTHORITY-UNAVAILABLE','state-owner-incidence-shape');
  // Absence is observed here, under the actual common lock, before factories.
  try{lstatSync(safePath(repo,cataloguePath));}catch(error){if(error.code==='ENOENT')return state.executeStateAuthorityWrite(handle);throw error;}
  const pairs=boundaryPorts(token);let before,push=null;
  if(namedEffect){
    if(typeof state.inspectOwnedStatePushWrite!=='function'||(namedEffect==='confirmation'&&typeof state.inspectOwnedStatePushTerminal!=='function'))fail('SDC-AUTHORITY-UNAVAILABLE','state-push-owner-inspector-missing');
    const own=state.inspectOwnedStatePushWrite(handle,{repository:repo});
    exact(own,['producerPort','operationHandle','memberHandle','expectedMemberRef','effect'],'state-push-source-context');
    if(own.effect!==namedEffect)fail('SDC-AUTHORITY-CAS','state-push-entry-effect');
    const selected=selectPort(repo,token,own.producerPort);
    if(selected.pairs[selected.index].participant.producerId!=='state-push-challenge'||selected.pairs.some((p,i)=>p.port!==pairs[i].port))fail('SDC-AUTHORITY-CAS','state-push-own-port');
    before=stateRead(repo,pairs);
    const joined=inspectSourceOwnedSessionAuthorityMember({boundary:token,producerPort:own.producerPort,operationHandle:own.operationHandle,memberHandle:own.memberHandle,expectedMemberRef:own.expectedMemberRef});
    const old=before.rows[selected.index].members.find(m=>equal(m.ref,own.expectedMemberRef));
    if(!old||joined.memberId!==old.value.memberId||joined.memberGeneration!==old.value.memberGeneration
      ||(namedEffect==='challenge'?old.value.phase!=='reserved':!['armed','running'].includes(old.value.phase)))fail('SDC-AUTHORITY-CAS','state-push-initial-phase');
    push={...own,memberId:old.value.memberId,memberGeneration:old.value.memberGeneration,before:{association:old.value.association,kinds:old.value.kinds,phase:old.value.phase,bindingSha256:old.value.bindingSha256,sourceFacts:old.value.sourceFacts},after:null};
  }
  if(!before)before=stateRead(repo,pairs);
  const pre=before.rows.map(r=>stateSourceInventory(r,plan.selectedPathSha256,push));
  for(let i=0;i<pre.length;i++)if(!equal(pre[i].memberships,before.rows[i].record.value.baseline))fail('SDC-AUTHORITY-CAS','state-preexisting-inventory-drift');
  const affected=[];
  for(let i=0;i<before.rows.length;i++){
    const row=before.rows[i],facts=pre[i].memberships.flatMap(m=>m.sourceFacts),liveFacts=row.members.filter(m=>m.value.phase!=='released').flatMap(m=>m.value.sourceFacts);
    if(![...facts,...liveFacts].some(f=>f.pathSha256===plan.selectedPathSha256))continue;
    const namespace=stateIncidenceNamespaces[row.participant.producerId];
    if(!namespace)fail('SDC-AUTHORITY-UNAVAILABLE','state-unknown-overlapping-owner');
    stateSelectedFacts([...facts,...liveFacts],plan.selectedPathSha256,plan.preimage,namespace);
    for(const method of ['observeSharedStateWrite','verifySharedStateWrite','refreshSharedStateMemberRefs'])if(typeof row.port[method]!=='function')fail('SDC-AUTHORITY-UNAVAILABLE',`${row.participant.producerId}:state-witness-method-missing`);
    affected.push(i);
  }
  if(!equal(affected.map(i=>before.rows[i].participant.producerId).sort(),[...plan.affectedProducerIds].sort()))fail('SDC-AUTHORITY-CAS','state-owner-incidence-disagreement');
  const witnesses=new Map();
  for(const i of affected){const row=before.rows[i],w=row.port.observeSharedStateWrite(handle,freeze({boundary:token,producerRecord:structuredClone(row.record.value),memberRecords:row.members.map(m=>structuredClone(m.value)),releaseRecords:row.members.filter(m=>m.release).map(m=>structuredClone(m.release.value))}));if(!w||typeof w!=='object'||stateWriteRefreshTickets.has(w)||[...witnesses.values()].includes(w))fail('SDC-AUTHORITY-UNAVAILABLE','state-owner-witness-unavailable');witnesses.set(i,w);}
  // Reobserve all12 after owner preparation, before the original transition.
  const finalPre=stateRead(repo,pairs);stateRegistryUnchanged(before,finalPre);
  if(finalPre.rows.some((r,i)=>!equal(stateSourceInventory(r,plan.selectedPathSha256,push),pre[i])))fail('SDC-AUTHORITY-CAS','state-preparation-effects');
  const result=state.executeStateAuthorityWrite(handle);
  if(result&&typeof result.then==='function')fail('SDC-AUTHORITY-UNAVAILABLE','state-asynchronous-writer');
  const terminal=state.observeStateAuthorityWriteTerminal(handle);
  exact(terminal,['entry','selectedPathSha256','preimage','postimage','result'],'state-write-terminal');stateImage(terminal.preimage);stateImage(terminal.postimage);
  if(terminal.entry!==plan.entry||terminal.selectedPathSha256!==plan.selectedPathSha256||!equal(terminal.preimage,plan.preimage)||!(Object.is(terminal.result,result)||(result!==undefined&&terminal.result!==undefined&&equal(terminal.result,result))))fail('SDC-AUTHORITY-CAS','state-terminal-binding');
  const after=stateRead(repo,pairs,{reconcile:false});stateRegistryUnchanged(before,after);
  if(push){
    const p=before.rows.find(r=>r.port===push.producerPort).participant;
    push.after=operation(push.producerPort,push.operationHandle,p);
    const expectedPhase=push.effect==='challenge'?'armed':'terminal-observed';
    if(push.after.phase!==expectedPhase||!equal(push.after.association,push.before.association)||!equal(push.after.kinds,push.before.kinds)||push.after.bindingSha256!==push.before.bindingSha256)fail('SDC-AUTHORITY-CAS','state-push-terminal-phase');
  }
  const post=after.rows.map(r=>stateSourceInventory(r,plan.selectedPathSha256,push)),verified=new Map();
  for(let i=0;i<post.length;i++){
    const row=before.rows[i];
    if(pre[i].legacyOperationsSha256!==post[i].legacyOperationsSha256)fail('SDC-AUTHORITY-CAS','state-legacy-operation-effects');
    if(!affected.includes(i)){if(!equal(pre[i],post[i]))fail('SDC-AUTHORITY-CAS','state-foreign-producer-effects');continue;}
    stateNonselectedConserved(pre[i].memberships,post[i].memberships,plan.selectedPathSha256,row.participant);
    const selected=post[i].memberships.flatMap(m=>m.sourceFacts).filter(f=>f.pathSha256===plan.selectedPathSha256);
    if(selected.length!==pre[i].memberships.flatMap(m=>m.sourceFacts).filter(f=>f.pathSha256===plan.selectedPathSha256).length)fail('SDC-AUTHORITY-CAS','state-selected-file-disappeared');
    stateSelectedFacts(selected,plan.selectedPathSha256,terminal.postimage,stateIncidenceNamespaces[row.participant.producerId]);
    verified.set(i,stateVerifyOwner(row,handle,witnesses.get(i),post[i],plan,terminal,push));
  }
  if(equal(terminal.preimage,terminal.postimage)&&!push){
    if(post.some((v,i)=>!equal(v,pre[i]))||[...verified].some(([i,v])=>v.memberObservations.some(o=>!equal(o.sourceFacts,before.rows[i].members.find(m=>equal(m.ref,o.memberRef)).value.sourceFacts))))fail('SDC-AUTHORITY-CAS','state-refused-writer-effects');
    stateRead(repo,pairs);return result;
  }
  const fresh=stateRead(repo,pairs,{reconcile:false});stateRegistryUnchanged(before,fresh);
  if(fresh.rows.some((r,i)=>!equal(stateSourceInventory(r,plan.selectedPathSha256,push),post[i])))fail('SDC-AUTHORITY-CAS','state-final-source-drift');
  const handoffs=new Map();
  try{
    for(const i of affected){
      const row=after.rows[i],observation=verified.get(i),changes=[];
      for(const o of observation.memberObservations){const member=row.members.find(m=>equal(m.ref,o.memberRef));if(equal(member.value.sourceFacts,o.sourceFacts)&&member.value.phase===o.phase)continue;const oldRef=member.ref,next={...member.value,phase:o.phase,sourceFacts:structuredClone(o.sourceFacts),revision:generation(member.value.revision+1),updatedAt:new Date().toISOString()};member.ref=publish(repo,memberPath(next),next,oldRef);member.value=next;changes.push({previousMemberRef:oldRef,memberRef:member.ref,memberId:next.memberId,memberGeneration:next.memberGeneration});}
      saveProducer(repo,after,i,{...row.record.value,baseline:structuredClone(post[i].memberships),members:row.members.map(m=>({memberId:m.value.memberId,memberGeneration:m.value.memberGeneration,memberRef:m.ref})),lastTransitionSha256:digest({entry:plan.entry,selectedPathSha256:plan.selectedPathSha256,preimage:terminal.preimage,postimage:terminal.postimage,members:changes})});
      handoffs.set(i,changes);
    }
    // Seal all tickets against the same actual publication prefix; each owner
    // can inspect only its own private witness, never a caller ref collection.
    for(const i of affected)stateWriteRefreshTickets.set(witnesses.get(i),{token,port:after.rows[i].port,handle,repositorySha256:repoDigest(repo),pairs,index:i,producerRef:after.rows[i].record.ref,catalogueRef:after.catalogue.ref,members:handoffs.get(i)});
    for(const i of affected){const returned=after.rows[i].port.refreshSharedStateMemberRefs(handle,witnesses.get(i),{boundary:token});if(returned&&typeof returned.then==='function')fail('SDC-AUTHORITY-UNAVAILABLE','state-asynchronous-ref-refresh');}
    const reconciled=stateRead(repo,pairs);
    if(reconciled.rows.some((r,i)=>!equal(stateSourceInventory(r,plan.selectedPathSha256,push),post[i])))fail('SDC-AUTHORITY-CAS','state-ref-refresh-source-effects');
    refreshCertificates(repo,reconciled);stateRead(repo,pairs);
    if(push?.effect==='confirmation'){
      if(typeof state.inspectOwnedStatePushTerminal!=='function')fail('SDC-AUTHORITY-HELD','state-push-terminal-inspector-missing');
      const terminalHandle=state.inspectOwnedStatePushTerminal(handle,{repository:repo});
      const current=stateRead(repo,pairs),ownRow=current.rows.find(r=>r.port===push.producerPort),ownMember=ownRow.members.find(m=>m.value.memberId===push.memberId&&m.value.memberGeneration===push.memberGeneration);
      if(!ownMember||ownMember.value.phase!=='terminal-observed')fail('SDC-AUTHORITY-HELD','state-push-terminal-member');
      releaseSessionAuthorityMember({boundary:token,producerPort:push.producerPort,memberHandle:push.memberHandle,expectedMemberRef:ownMember.ref,terminalHandle});
      stateRead(repo,pairs);
    }
    return result;
  }finally{for(const witness of witnesses.values())stateWriteRefreshTickets.delete(witness);}
}

function legacyControlTopology(input) {
  exact(input,['primaryRoot','commonDir'],'legacy-control');
  if(typeof input.primaryRoot!=='string'||typeof input.commonDir!=='string')fail('SDC-ROOT','legacy-control-paths');
  const root=realpathSync(resolve(input.primaryRoot)),rootInfo=lstatSync(root);
  if(!rootInfo.isDirectory()||rootInfo.isSymbolicLink())fail('SDC-ROOT','legacy-control-root');
  const control=resolve(root,'.git'),info=lstatSync(control);let gitDir;
  if(info.isDirectory()&&!info.isSymbolicLink())gitDir=realpathSync(control);
  else if(info.isFile()&&!info.isSymbolicLink()&&info.nlink===1){
    const before=readFileSync(control,'utf8'),match=before.match(/^gitdir:\s*(.+?)\s*$/mu);
    if(!match||match[1].includes('\0'))fail('SDC-ROOT','legacy-gitdir-declaration');
    const location=resolve(root,match[1]),stat=lstatSync(location);
    if(!stat.isDirectory()||stat.isSymbolicLink())fail('SDC-ROOT','legacy-gitdir-directory');
    gitDir=realpathSync(location);
    const after=lstatSync(control);
    if(info.dev!==after.dev||info.ino!==after.ino||info.mode!==after.mode||before!==readFileSync(control,'utf8'))fail('SDC-AUTHORITY-CAS','legacy-gitdir-drift');
  }else fail('SDC-ROOT','legacy-control-path');
  let common=gitDir;const commonFile=resolve(gitDir,'commondir');let commonStat;
  try{commonStat=lstatSync(commonFile);}catch(error){if(error.code!=='ENOENT')throw error;}
  if(commonStat){
    const stat=commonStat;
    if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1)fail('SDC-ROOT','legacy-commondir-file');
    const bytes=readFileSync(commonFile,'utf8'),raw=bytes.trim();
    if(!raw||raw.includes('\0'))fail('SDC-ROOT','legacy-commondir-declaration');
    const location=resolve(gitDir,raw),physical=lstatSync(location);
    if(!physical.isDirectory()||physical.isSymbolicLink())fail('SDC-ROOT','legacy-common-directory');
    common=realpathSync(location);const after=lstatSync(commonFile);
    if(stat.dev!==after.dev||stat.ino!==after.ino||stat.mode!==after.mode||bytes!==readFileSync(commonFile,'utf8'))fail('SDC-AUTHORITY-CAS','legacy-commondir-drift');
  }
  if(resolve(input.primaryRoot)!==root||resolve(input.commonDir)!==common||realpathSync(input.commonDir)!==common)fail('SDC-ROOT','legacy-control-cas');
  return freeze({primaryRoot:root,commonDir:common});
}

function legacyCatalogue(repo) {
  try{
    const stat=lstatSync(safePath(repo,cataloguePath));owned(stat,false,isWin()?safePath(repo,cataloguePath):null);
    // A present catalogue is not a legacy absence claim. Its canonical bytes
    // must be readable before the caller can take its normal all12 route.
    readRecord(repo,cataloguePath);return 'present';
  }catch(error){if(error.code!=='ENOENT')throw error;}
  // Missing catalogue with registry payloads is an interrupted/deleted registry.
  const root=safePath(repo,ROOT);let entries;
  try{owned(lstatSync(root),true,root);entries=readdirSync(root);}catch(error){if(error.code==='ENOENT')return 'absent';throw error;}
  for(const name of entries){
    if(name==='registry.lock')continue;
    if(!['producers','members','releases','targets'].includes(name))fail('SDC-AUTHORITY-HELD','legacy-partial-registry');
    const dir=safePath(repo,`${ROOT}/${name}`);owned(lstatSync(dir),true,dir);
    if(readdirSync(dir).length)fail('SDC-AUTHORITY-HELD','legacy-retained-registry');
  }
  return 'absent';
}

export function executeSourceOwnedLegacySessionAuthorityOperation(input,operationHandle) {
  const repo=legacyControlTopology(input);
  if(typeof hgo.isOwnedHumanGuardLegacyAuthorityOperation!=='function'||typeof hgo.executeOwnedHumanGuardLegacyAuthorityOperation!=='function'||hgo.isOwnedHumanGuardLegacyAuthorityOperation(operationHandle,repo)!==true)fail('SDC-AUTHORITY-UNAVAILABLE','legacy-operation-owner');
  if(retiredRegistryScopes.getStore())fail('SDC-AUTHORITY-HELD','retired-no-legacy-operation');
  const full=boundaryContext.getStore();
  if(full)retiredRegistryAdmission(full.repository,'legacy-operation');
  if(full){
    if(full.repository.primaryRoot!==repo.primaryRoot||full.repository.commonDir!==repo.commonDir)fail('SDC-ROOT','legacy-nested-full-root');
    boundary(full.token);
    if(legacyCatalogue(repo)!=='present')fail('SDC-AUTHORITY-HELD','legacy-full-catalogue-missing');
    return freeze({status:'catalogue-present'});
  }
  // Resolve and seal the physical declarations, not only their resulting tuple.
  // Directory timestamps/link counts can change during lawful namespace writes.
  const controlSnapshot=()=>{
    const observe=(path,optional=false)=>{
      let before;try{before=lstatSync(path);}catch(error){if(optional&&error.code==='ENOENT')return null;throw error;}
      if(before.isSymbolicLink()||(!before.isDirectory()&&!before.isFile())||(before.isFile()&&before.nlink!==1))fail('SDC-ROOT','legacy-control-identity');
      const bytes=before.isFile()?readFileSync(path):null,after=lstatSync(path);
      const identity=s=>({dev:String(s.dev),ino:String(s.ino),mode:s.mode,...(s.isFile()?{nlink:s.nlink}: {})});
      if(!equal(identity(before),identity(after))||(bytes&&!bytes.equals(readFileSync(path))))fail('SDC-AUTHORITY-CAS','legacy-control-observation-drift');
      const nativeObservation=isWin()?(bytes?nativeSourceRead(path,SESSION_AUTHORITY_LIMITS.maxSourceEntryBytes):windowsAuthority.observeWindowsAuthorityAncestor({path})):null;
      if(bytes&&nativeObservation&&!bytes.equals(nativeObservation.bytes))fail('SDC-AUTHORITY-CAS','legacy-native-control-drift');
      return {path,identity:identity(after),sha256:bytes?hash(bytes):null,size:bytes?bytes.length:null,...(nativeObservation?{nativeFacts:nativeObservation.nativeFacts}:{})};
    };
    const control=resolve(repo.primaryRoot,'.git'),declaration=observe(control);
    const gitDir=lstatSync(control).isDirectory()?realpathSync(control):realpathSync(resolve(repo.primaryRoot,readFileSync(control,'utf8').match(/^gitdir:\s*(.+?)\s*$/mu)[1]));
    return {declaration,gitDirectory:observe(gitDir),commonDeclaration:observe(resolve(gitDir,'commondir'),true),commonDirectory:observe(repo.commonDir)};
  };
  const physicalControl=controlSnapshot();
  // Nested source operations share the same real lock's uncertain-effect flag.
  const nested=legacyControlContext.getStore(),custody=nested?.custody??{retain:false};
  const postimage=()=>{if(!equal(legacyControlTopology(input),repo)||!equal(controlSnapshot(),physicalControl)||legacyCatalogue(repo)!=='absent')fail('SDC-AUTHORITY-CAS','legacy-operation-postimage');};
  const run=()=>{
    if(!equal(legacyControlTopology(input),repo)||!equal(controlSnapshot(),physicalControl))fail('SDC-AUTHORITY-CAS','legacy-layout-preimage');
    if(legacyCatalogue(repo)==='present')return freeze({status:'catalogue-present'});
    if(hgo.isOwnedHumanGuardLegacyAuthorityOperation(operationHandle,repo)!==true)fail('SDC-AUTHORITY-CAS','legacy-operation-preimage');
    let result;
    try{result=hgo.executeOwnedHumanGuardLegacyAuthorityOperation(operationHandle);}catch(error){
      // A normal rejected writer with conserved physical control still cleans
      // up. An observed changed/unreadable post-prefix remains owned and held.
      try{postimage();}catch{custody.retain=true;}
      throw error;
    }
    if(result&&typeof result.then==='function'){custody.retain=true;fail('SDC-AUTHORITY-UNAVAILABLE','legacy-asynchronous-operation');}
    try{postimage();}catch(error){custody.retain=true;throw error;}
    return {status:'legacy-completed',result};
  };
  if(nested){
    if(!equal(nested.repo,repo)||!equal(readRaw(repo,`${ROOT}/registry.lock`).ref,nested.lock))fail('SDC-LOCK-HELD','legacy-nested-lock');
    return run();
  }
  let abs, nativeLock;
  const lockPath=LOCK_PATH;
  try{({abs,nativeLock}=acquireRegistryLock(repo,'pipeline.session-authority-legacy-lock.v2','legacy-registry-lock-held'));}catch(error){throw attachLockSandboxRepair(error);}
  const lock=readRaw(repo,lockPath).ref;
  try{return legacyControlContext.run({repo,lock,custody,...(isWin()?{nativeWitnesses:new Map([[abs,nativeLock.nativeFacts]])}:{})},run);}finally{
    if(!equal(readRaw(repo,lockPath).ref,lock))fail('SDC-LOCK-HELD','legacy-lock-ownership-changed');
    if(!custody.retain){if(isWin())nativeLockRemove(abs,lock,nativeLock);else{unlinkSync(abs);syncDirectory(dirname(abs));}}
  }
}

// Companion writes are owned original State publications, not callback grants.
// These frames exist only at the two genuine companion publication checkpoints.
// They accept no caller callback, ticket constructor, boundary grant or writer.
const controlledContinuityCheckpointScope=new AsyncLocalStorage();

function controlledContinuityCheckpoint(repo,token,handle,pairs,affected,witnesses,after,stage) {
  const index=affected.find(i=>after.rows[i].participant.producerId==='onboarding-continuity');
  if(index===undefined||typeof onboarding.observeSourceOwnedControlledContinuityCompanionCheckpoint!=='function')return;
  const ownerWitness=witnesses.get(index),ticket=companionRefreshTickets.get(ownerWitness);
  const frame={repo,token,handle,pairs,index,ownerWitness,ticket,stage,used:false};
  return controlledContinuityCheckpointScope.run(frame,()=>{
    const returned=onboarding.observeSourceOwnedControlledContinuityCompanionCheckpoint({
      boundary:token,companionWriteHandle:handle,ownerWitness,stage});
    if(returned&&typeof returned.then==='function')fail('SDC-AUTHORITY-HELD','controlled-companion-asynchronous-checkpoint');
    return returned;
  });
}

function controlledContinuityRecordImage(repo,value) {
  const read=readRef(repo,value),path=safePath(repo,value.path.slice(5)),stat=lstatSync(path);
  return {path:value.path,sha256:read.ref.sha256,size:read.ref.size,
    identity:{dev:String(stat.dev),ino:String(stat.ino),mode:stat.mode,nlink:stat.nlink}};
}

export function executeSourceOwnedControlledContinuityTicketProbe(input) {
  exact(input,['probeHandle'],'controlled-companion-probe');
  const frame=controlledContinuityCheckpointScope.getStore();
  if(!frame||frame.used||boundary(frame.token)!==frame.repo||!frame.ticket
      ||companionRefreshTickets.get(frame.ownerWitness)!==frame.ticket
      ||frame.ticket.token!==frame.token||frame.ticket.handle!==frame.handle
      ||frame.ticket.index!==frame.index||frame.ticket.pairs!==frame.pairs
      ||frame.ticket.repositorySha256!==repoDigest(frame.repo))
    fail('SDC-AUTHORITY-UNAVAILABLE','controlled-companion-private-checkpoint-required');
  const inspected=onboarding.inspectSourceOwnedControlledContinuityTicketProbe({probeHandle:input.probeHandle,
    boundary:frame.token,companionWriteHandle:frame.handle,ownerWitness:frame.ownerWitness,
    repository:frame.repo,stage:frame.stage});
  if(!inspected||inspected.producerPort!==frame.ticket.port
      ||!['AFTICKET001','AFTICKET002','AFTICKET003','AFTICKET004'].includes(inspected.caseId))
    fail('SDC-AUTHORITY-UNAVAILABLE','controlled-companion-source-intent-required');
  frame.used=true;
  const original={boundary:frame.token,producerPort:frame.ticket.port,
    companionWriteHandle:frame.handle,ownerWitness:frame.ownerWitness};
  // Authenticate the original real ticket and complete physical Registry closure.
  const observed=inspectSourceOwnedSessionAuthorityCompanionRefresh(original);
  let before=null,afterFault=null,targetRef=null,probeInput=original;
  if(inspected.caseId==='AFTICKET001'){
    const other=frame.pairs.find(pair=>pair.participant.producerId==='chat-gate');
    if(!other||other.port===frame.ticket.port)fail('SDC-AUTHORITY-UNAVAILABLE','controlled-companion-chat-port-missing');
    probeInput={...original,producerPort:other.port};
  }else if(inspected.caseId==='AFTICKET002'){
    if(!inspected.referenceWriteHandle||inspected.referenceWriteHandle===frame.handle)
      fail('SDC-AUTHORITY-UNAVAILABLE','controlled-companion-reference-handle-missing');
    probeInput={...original,companionWriteHandle:inspected.referenceWriteHandle};
  }else if(inspected.caseId==='AFTICKET003'){
    if(frame.stage!=='after-owner-refresh-before-final-inventory'||!inspected.successorReservationOperationHandle)
      fail('SDC-AUTHORITY-UNAVAILABLE','controlled-companion-reservation-stage-missing');
    before=controlledContinuityRecordImage(frame.repo,observed.catalogueRef);
    // Real Source-created pre-bind operation; original reservation gates and write.
    const reserved=reserveSessionAuthorityMember({boundary:frame.token,producerPort:frame.ticket.port,
      association:inspected.association,operationHandle:inspected.successorReservationOperationHandle});
    afterFault=controlledContinuityRecordImage(frame.repo,reserved.catalogueRef);
  }else{
    if(frame.stage!=='after-live-companion-tickets-before-owner-refresh')
      fail('SDC-AUTHORITY-UNAVAILABLE','controlled-companion-member-fault-stage');
    const matching=observed.memberRecords.filter(record=>record.record.bindingSha256===inspected.operationBindingSha256
      &&equal(record.record.association,inspected.association)&&record.releaseRef===null
      &&record.releaseRecord===null&&record.record.phase==='armed');
    if(matching.length!==1)fail('SDC-AUTHORITY-CAS','controlled-companion-own-successor-missing');
    targetRef=matching[0].memberRef;before=controlledContinuityRecordImage(frame.repo,targetRef);
    const path=safePath(frame.repo,targetRef.path.slice(5));
    if(isWin())fail('SDC-AUTHORITY-UNAVAILABLE','windows-method-append-unavailable');
    const fd=openSync(path,constants.O_RDWR|constants.O_APPEND|constants.O_NOFOLLOW);
    try{
      const opened=fstatSync(fd);owned(opened);
      if(String(opened.dev)!==before.identity.dev||String(opened.ino)!==before.identity.ino
          ||opened.mode!==before.identity.mode||hash(readFileSync(fd))!==before.sha256
          ||!equal(readRaw(frame.repo,targetRef.path.slice(5)).ref,targetRef))
        fail('SDC-AUTHORITY-CAS','controlled-companion-successor-inode-drift');
      writeFileSync(fd,Buffer.from(' '));fsyncSync(fd);
      const after=fstatSync(fd),actual=lstatSync(path),bytes=readFileSync(path);
      if(opened.dev!==after.dev||opened.ino!==after.ino||after.dev!==actual.dev||after.ino!==actual.ino
          ||actual.mode!==opened.mode||actual.nlink!==1||bytes.length!==before.size+1)
        fail('SDC-AUTHORITY-CAS','controlled-companion-successor-fault-race');
      afterFault={path:targetRef.path,sha256:hash(bytes),size:bytes.length,
        identity:{dev:String(actual.dev),ino:String(actual.ino),mode:actual.mode,nlink:actual.nlink}};
    }finally{closeSync(fd);}
  }
  let probeResult;
  try{probeResult=inspectSourceOwnedSessionAuthorityCompanionRefresh(probeInput);}
  catch(error){
    if(error?.name!=='SessionAuthorityError'||typeof error.code!=='string')throw error;
    probeResult=Object.freeze({name:error.name,code:error.code});
  }
  // An unexpected admitted result is retained so the independent negative fails.
  return freeze({before,afterFault,targetRef,probeResult});
}

const companionRefreshTickets=new WeakMap();

const companionEntries=new Set(['discard-feature','set-feature','continuity-init','submit-plan','present-plan','approve-plan','materialize-architecture','continuity-result-bootstrap-plan','continuity-result-bootstrap-apply','continuity-result-rebind-plan','continuity-result-rebind-apply','continuity-result-retire-plan','continuity-result-retire-apply','continuity-result-close-plan','continuity-result-close-apply','close-feature','afk-project']);

function companionEffectImage(repo,effect) {
  exact(effect,['scope','path','preimage','postimage'],'companion-effect');
  if(!['repository','common'].includes(effect.scope)||typeof effect.path!=='string'||isAbsolute(effect.path)||effect.path.includes('\\')||effect.path.split('/').some(p=>!p||p==='.'||p==='..')||(effect.scope==='repository'&&effect.path.split('/')[0]==='.git'))fail('SDC-PRIVATE-PATH','companion-effect-path');
  const root=effect.scope==='common'?repo.commonDir:repo.primaryRoot;
  if(realpathSync(root)!==root)fail('SDC-ROOT','companion-effect-root');
  let cursor=root;
  for(const part of effect.path.split('/')){cursor=resolve(cursor,part);let stat;try{stat=lstatSync(cursor);}catch(error){if(error.code==='ENOENT')return null;throw error;}if(stat.isSymbolicLink())fail('SDC-PRIVATE-PATH','companion-effect-symlink');if(cursor!==resolve(root,effect.path)&&!stat.isDirectory())fail('SDC-PRIVATE-PATH','companion-effect-parent');}
  const before=lstatSync(cursor);
  const identity=s=>({dev:String(s.dev),ino:String(s.ino),mode:s.mode,nlink:s.nlink});
  const safe=s=>{if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1||(typeof process.getuid==='function'&&s.uid!==process.getuid())||s.size>SESSION_AUTHORITY_LIMITS.maxSourceTotalBytes)fail('SDC-PRIVATE-PATH','companion-effect-file');};
  if(isWin()){
    const observed=nativeSourceRead(cursor,SESSION_AUTHORITY_LIMITS.maxSourceTotalBytes,effect.scope==='common'),bytes=observed.bytes;
    if(!equal(identity(before),identity(observed.stat)))fail('SDC-AUTHORITY-CAS','companion-effect-race');
    let semanticSha256=hash(bytes);try{const text=bytes.toString('utf8');if(Buffer.from(text).equals(bytes))semanticSha256=digest(JSON.parse(text));}catch{}
    return {sha256:hash(bytes),size:bytes.length,identity:identity(observed.stat),semanticSha256};
  }
  safe(before);let fd;
  try{fd=openSync(cursor,constants.O_RDONLY|constants.O_NOFOLLOW);const opened=fstatSync(fd);safe(opened);const bytes=readFileSync(fd),after=lstatSync(cursor);safe(after);if(!equal(identity(before),identity(opened))||!equal(identity(opened),identity(after))||bytes.length!==after.size||hash(bytes)!==hash(readFileSync(cursor)))fail('SDC-AUTHORITY-CAS','companion-effect-race');let semanticSha256=hash(bytes);try{const text=bytes.toString('utf8');if(Buffer.from(text).equals(bytes))semanticSha256=digest(JSON.parse(text));}catch{}return {sha256:hash(bytes),size:bytes.length,identity:identity(after),semanticSha256};}finally{if(fd!==undefined)closeSync(fd);}
}

function companionValidateImage(image){if(image!==null)stateImage(image);}

function companionFactMatches(fact,images){return images.some(image=>image!==null&&equal(stateImageOf(fact),image));}

function companionInventory(row,images){
  const baseline=row.port.readBaseline();exact(baseline,['memberships','legacyOperations'],'companion-baseline');memberships(baseline.memberships,row.participant);
  if(!Array.isArray(baseline.legacyOperations)||baseline.legacyOperations.length>SESSION_AUTHORITY_LIMITS.maxNamespaceEntries)fail('SDC-AUTHORITY-UNAVAILABLE','companion-legacy-bound');
  const legacy=baseline.legacyOperations.map(h=>operation(row.port,h,row.participant)).map(o=>({...o,sourceFacts:o.sourceFacts.filter(f=>!companionFactMatches(f,images))})).map(canonical).sort();
  return {memberships:baseline.memberships,legacyOperationsSha256:digest(legacy)};
}

function companionConserveFacts(before,after,preimages,postimages){if(!equal(before.filter(f=>!companionFactMatches(f,preimages)),after.filter(f=>!companionFactMatches(f,postimages))))fail('SDC-AUTHORITY-CAS','companion-unscoped-source-effects');}

// A RELEASED onboarding-continuity member does not block the next State write when the image it left settled is the image that write starts from
// (D231 option a, widened to a witnessed writer by C23; the rule and its limits: onboardingContinuityReleasedSettledImage). Every other terminal stays blocking.
function releasedMemberLeftStateSettled(repo,row,member,preimages){
  try{
    if(row.participant.producerId!=='onboarding-continuity'||!member.release)return false;
    const image=onboarding.readOnboardingContinuityReleasedSettledImage({repository:repo,record:member.value,releaseRecord:member.release.value});
    return typeof image==='string'&&member.value.sourceFacts.filter(f=>companionFactMatches(f,preimages)).every(f=>f.sha256===image);
  }catch{return false;}
}

export function inspectSourceOwnedSessionAuthorityCompanionRefresh(input){
  exact(input,['boundary','producerPort','companionWriteHandle','ownerWitness'],'companion-refresh-input');
  const {boundary:token,producerPort,companionWriteHandle:handle,ownerWitness}=input,repo=boundary(token),ticket=companionRefreshTickets.get(ownerWitness);
  if(!ticket||ticket.token!==token||ticket.port!==producerPort||ticket.handle!==handle||ticket.repositorySha256!==repoDigest(repo))fail('SDC-AUTHORITY-CAS','companion-unowned-refresh');
  const current=stateRead(repo,ticket.pairs,{reconcile:false}),row=current.rows[ticket.index];
  if(!equal(current.catalogue.ref,ticket.catalogueRef)||!equal(row.record.ref,ticket.producerRef))fail('SDC-AUTHORITY-CAS','companion-refresh-prefix-drift');
  for(const item of ticket.members)if(!row.members.some(m=>equal(m.ref,item.memberRef)&&m.value.memberId===item.memberId&&m.value.memberGeneration===item.memberGeneration))fail('SDC-AUTHORITY-CAS','companion-refresh-member-drift');
  // This private refresh ticket owns these exact already-published successors.
  // Reconciliation waits for every owner's normal ref settlement; complete
  // physical record/release/registry closure was checked by stateRead above.
  const memberRecords=ticket.members.map(item=>{
    const member=row.members.find(m=>equal(m.ref,item.memberRef)
      &&m.value.memberId===item.memberId&&m.value.memberGeneration===item.memberGeneration);
    return {memberRef:member.ref,producerRef:row.record.ref,catalogueRef:current.catalogue.ref,
      record:structuredClone(member.value),releaseRef:member.release?.ref??null,
      releaseRecord:member.release?structuredClone(member.release.value):null};
  });
  return freeze({producerRef:row.record.ref,catalogueRef:current.catalogue.ref,
    members:structuredClone(ticket.members),memberRecords});
}

export function executeSourceOwnedSessionAuthorityCompanionWrite(input){
  exact(input,['boundary','companionWriteHandle'],'companion-write-input');const {boundary:token,companionWriteHandle:handle}=input,repo=boundary(token);retiredRegistryAdmission(repo,'close-feature');
  for(const method of ['isOwnedStateAuthorityCompanionWriteHandle','observeStateAuthorityCompanionWrite','executeStateAuthorityCompanionWrite','observeStateAuthorityCompanionWriteTerminal'])if(typeof state[method]!=='function')fail('SDC-AUTHORITY-UNAVAILABLE','companion-state-method-missing');
  if(state.isOwnedStateAuthorityCompanionWriteHandle(handle,{repository:repo})!==true)fail('SDC-AUTHORITY-UNAVAILABLE','companion-unowned-state-handle');
  const plan=state.observeStateAuthorityCompanionWrite(handle);exact(plan,['entry','repositorySha256','effects','affectedProducerIds'],'companion-plan');
  if(!companionEntries.has(plan.entry)||plan.repositorySha256!==repoDigest(repo)||!Array.isArray(plan.effects)||plan.effects.length===0||plan.effects.length>SESSION_AUTHORITY_LIMITS.maxNamespaceEntries)fail('SDC-AUTHORITY-UNAVAILABLE','companion-plan-binding');
  const names=new Set();for(const effect of plan.effects){companionValidateImage(effect.preimage);if(effect.postimage!==null)fail('SDC-AUTHORITY-CAS','companion-premature-postseal');const name=effect.scope+'/'+effect.path;if(names.has(name))fail('SDC-AUTHORITY-CAS','companion-duplicate-effect');names.add(name);if(!equal(companionEffectImage(repo,effect),effect.preimage))fail('SDC-AUTHORITY-CAS','companion-preimage-drift');}
  if(!Array.isArray(plan.affectedProducerIds)||new Set(plan.affectedProducerIds).size!==plan.affectedProducerIds.length||plan.affectedProducerIds.some(id=>!['onboarding-continuity','state-push-challenge'].includes(id)))fail('SDC-AUTHORITY-UNAVAILABLE','companion-incidence-shape');
  if(legacyCatalogue(repo)==='absent')return state.executeStateAuthorityCompanionWrite(handle);
  const pairs=boundaryPorts(token),before=stateRead(repo,pairs),preimages=plan.effects.map(e=>e.preimage),pre=before.rows.map(r=>companionInventory(r,preimages));
  const affected=[];for(let i=0;i<before.rows.length;i++){
    const row=before.rows[i];if(!equal(pre[i].memberships,row.record.value.baseline))fail('SDC-AUTHORITY-CAS','companion-preexisting-drift');
    if(row.members.some(m=>m.value.phase==='released'&&m.value.sourceFacts.some(f=>companionFactMatches(f,preimages))&&!releasedMemberLeftStateSettled(repo,row,m,preimages)))fail('SDC-AUTHORITY-UNAVAILABLE','companion-historical-owner-witness-missing');
    const overlap=[...pre[i].memberships.flatMap(m=>m.sourceFacts),...row.members.filter(m=>m.value.phase!=='released').flatMap(m=>m.value.sourceFacts)].some(f=>companionFactMatches(f,preimages));
    const declared=plan.affectedProducerIds.includes(row.participant.producerId);
    if(overlap&&!declared)fail('SDC-AUTHORITY-UNAVAILABLE','companion-unknown-overlapping-owner');
    if(declared){for(const method of ['observeCompanionStateWrite','verifyCompanionStateWrite','refreshCompanionStateMemberRefs'])if(typeof row.port[method]!=='function')fail('SDC-AUTHORITY-UNAVAILABLE','companion-owner-method-missing');affected.push(i);}
  }
  const witnesses=new Map();for(const i of affected){const row=before.rows[i],w=row.port.observeCompanionStateWrite(handle,freeze({boundary:token,producerRecord:structuredClone(row.record.value),memberRecords:row.members.map(m=>structuredClone(m.value)),releaseRecords:row.members.filter(m=>m.release).map(m=>structuredClone(m.release.value))}));if(!w||typeof w!=='object'||companionRefreshTickets.has(w)||[...witnesses.values()].includes(w))fail('SDC-AUTHORITY-UNAVAILABLE','companion-owner-witness-missing');witnesses.set(i,w);}
  const last=stateRead(repo,pairs);stateRegistryUnchanged(before,last);if(last.rows.some((r,i)=>!equal(companionInventory(r,preimages),pre[i])))fail('SDC-AUTHORITY-CAS','companion-prepare-effects');for(const e of plan.effects)if(!equal(companionEffectImage(repo,e),e.preimage))fail('SDC-AUTHORITY-CAS','companion-late-preimage');
  const result=state.executeStateAuthorityCompanionWrite(handle);
  // Preserve the original outer CLI integer or atomic writer JSON object.
  // This return comes only from the already-authenticated owning handle.
  const jsonValue=(value,seen=new Set())=>{
    if(value===null||typeof value==='string'||typeof value==='boolean')return true;
    if(typeof value==='number')return Number.isFinite(value);
    if(typeof value!=='object'||seen.has(value))return false;
    if(!Array.isArray(value)&&![Object.prototype,null].includes(Object.getPrototypeOf(value)))return false;
    seen.add(value);
    const keys=Reflect.ownKeys(value);
    const valid=keys.every(key=>{if(Array.isArray(value)&&key==='length')return true;const property=Object.getOwnPropertyDescriptor(value,key);return typeof key==='string'&&property.enumerable&&Object.hasOwn(property,'value')&&jsonValue(property.value,seen);});
    seen.delete(value);return valid;
  };
  if(!Number.isInteger(result)&&(!result||Array.isArray(result)||typeof result!=='object'||!jsonValue(result)))fail('SDC-AUTHORITY-HELD','companion-writer-result');
  const terminal=state.observeStateAuthorityCompanionWriteTerminal(handle);exact(terminal,['entry','effects','result'],'companion-terminal');if(terminal.entry!==plan.entry||!jsonValue(terminal.result)||!equal(terminal.result,result)||!Array.isArray(terminal.effects)||terminal.effects.length!==plan.effects.length)fail('SDC-AUTHORITY-CAS','companion-terminal-binding');
  terminal.effects.forEach((e,i)=>{companionValidateImage(e.postimage);const p=plan.effects[i];if(e.scope!==p.scope||e.path!==p.path||!equal(e.preimage,p.preimage)||!equal(companionEffectImage(repo,e),e.postimage))fail('SDC-AUTHORITY-CAS','companion-postseal-binding');});
  const postimages=terminal.effects.map(e=>e.postimage),after=stateRead(repo,pairs,{reconcile:false});stateRegistryUnchanged(before,after);const post=after.rows.map(r=>companionInventory(r,postimages)),verified=new Map();
  for(let i=0;i<after.rows.length;i++){
    if(pre[i].legacyOperationsSha256!==post[i].legacyOperationsSha256)fail('SDC-AUTHORITY-CAS','companion-legacy-identity-effects');
    if(!affected.includes(i)){if(!equal(pre[i],post[i]))fail('SDC-AUTHORITY-CAS','companion-foreign-producer-effects');continue;}
    const row=before.rows[i];for(const old of pre[i].memberships){const next=post[i].memberships.find(m=>m.namespaceId===old.namespaceId);if(!next||next.rootSha256!==old.rootSha256)fail('SDC-AUTHORITY-CAS','companion-namespace-root');companionConserveFacts(old.sourceFacts,next.sourceFacts,preimages,postimages);}
    const observed=row.port.verifyCompanionStateWrite(handle,witnesses.get(i));exact(observed,['memberships','memberObservations','legacyOperationsSha256'],'companion-owner-verified');
    if(!equal(observed.memberships,post[i].memberships)||observed.legacyOperationsSha256!==post[i].legacyOperationsSha256||!Array.isArray(observed.memberObservations)||observed.memberObservations.length!==row.members.filter(m=>m.value.phase!=='released').length)fail('SDC-AUTHORITY-CAS','companion-owner-inventory');
    const seen=new Set();for(const o of observed.memberObservations){exact(o,['memberRef','association','kinds','phase','bindingSha256','sourceFacts'],'companion-member-observation');ref(o.memberRef);const old=row.members.find(m=>equal(m.ref,o.memberRef)&&m.value.phase!=='released');if(!old||seen.has(o.memberRef.path)||!equal(o.association,old.value.association)||!equal(o.kinds,old.value.kinds)||o.phase!==old.value.phase||o.bindingSha256!==old.value.bindingSha256)fail('SDC-AUTHORITY-CAS','companion-member-identity');seen.add(o.memberRef.path);sourceFacts(o.sourceFacts,row.participant.namespaceIds);companionConserveFacts(old.value.sourceFacts,o.sourceFacts,preimages,postimages);}
    verified.set(i,observed);
  }
  const final=stateRead(repo,pairs,{reconcile:false});stateRegistryUnchanged(before,final);if(final.rows.some((r,i)=>!equal(companionInventory(r,postimages),post[i])))fail('SDC-AUTHORITY-CAS','companion-final-source-drift');
  if(equal(preimages,postimages)){if(post.some((p,i)=>!equal(p,pre[i])))fail('SDC-AUTHORITY-CAS','companion-noeffect-drift');stateRead(repo,pairs);return result;}
  try{
    const handoffs=new Map();for(const i of affected){const row=after.rows[i],changes=[];for(const o of verified.get(i).memberObservations){const member=row.members.find(m=>equal(m.ref,o.memberRef));if(equal(member.value.sourceFacts,o.sourceFacts))continue;const oldRef=member.ref,next={...member.value,sourceFacts:structuredClone(o.sourceFacts),revision:generation(member.value.revision+1),updatedAt:new Date().toISOString()};member.ref=publish(repo,memberPath(next),next,oldRef);member.value=next;changes.push({previousMemberRef:oldRef,memberRef:member.ref,memberId:next.memberId,memberGeneration:next.memberGeneration});}saveProducer(repo,after,i,{...row.record.value,baseline:structuredClone(post[i].memberships),members:row.members.map(m=>({memberId:m.value.memberId,memberGeneration:m.value.memberGeneration,memberRef:m.ref})),lastTransitionSha256:digest({entry:plan.entry,effects:terminal.effects,members:changes})});handoffs.set(i,changes);}
    for(const i of affected)companionRefreshTickets.set(witnesses.get(i),{token,port:after.rows[i].port,handle,repositorySha256:repoDigest(repo),pairs,index:i,producerRef:after.rows[i].record.ref,catalogueRef:after.catalogue.ref,members:handoffs.get(i)});
    controlledContinuityCheckpoint(repo,token,handle,pairs,affected,witnesses,after,'after-live-companion-tickets-before-owner-refresh');
    for(const i of affected){const returned=after.rows[i].port.refreshCompanionStateMemberRefs(handle,witnesses.get(i),{boundary:token});if(returned&&typeof returned.then==='function')fail('SDC-AUTHORITY-HELD','companion-asynchronous-refresh');}
    controlledContinuityCheckpoint(repo,token,handle,pairs,affected,witnesses,after,'after-owner-refresh-before-final-inventory');
    const current=stateRead(repo,pairs);stateRegistryUnchanged(after,current);if(current.rows.some((r,i)=>!equal(companionInventory(r,postimages),post[i])))fail('SDC-AUTHORITY-CAS','companion-refresh-effects');refreshCertificates(repo,current);stateRead(repo,pairs);return result;
  }finally{for(const witness of witnesses.values())companionRefreshTickets.delete(witness);}
}

const domainTransitionExecutions = new WeakMap();

const domainTransitionProducers = new Set(['native-goldfish','managed-codex','agy-family-dispatch','model-family-host','afk-ledger','session-power','local-worker-supervisor']);

const domainTransitionRowKeys = ['memberRef','operationHandle','association','kinds','phase','bindingSha256','sourceFacts'];

function domainTransitionRow(row, participant) {
  exact(row,domainTransitionRowKeys,'domain-transition-member');ref(row.memberRef);
  association(row.association);sha(row.bindingSha256);sourceFacts(row.sourceFacts,participant.namespaceIds);
  if(!Array.isArray(row.kinds)||!row.kinds.length||new Set(row.kinds).size!==row.kinds.length||row.kinds.some(k=>!participant.kinds.includes(k))
    ||!['reserved','armed','running','terminal-observed'].includes(row.phase))fail('SDC-AUTHORITY-CAS','domain-transition-member-shape');
  return row;
}

function domainTransitionOwned(handle,repo,port) {
  if(typeof domainTransitionOwner.isOwnedDomainAuthorityTransitionHandle!=='function'
    ||domainTransitionOwner.isOwnedDomainAuthorityTransitionHandle(handle,{repository:repo,producerPort:port})!==true)fail('SDC-AUTHORITY-HELD','domain-transition-private-owner-unavailable');
}

function domainTransitionScope(scope,p) {
  exact(scope,['namespaceIds','mutablePathSha256s','creations','enrollment'],'domain-transition-write-scope');
  for(const [values,label] of [[scope.namespaceIds,'namespaces'],[scope.mutablePathSha256s,'mutable-paths']]){
    if(!Array.isArray(values)||values.length>4096||new Set(values).size!==values.length)fail('SDC-AUTHORITY-UNAVAILABLE',`domain-transition-${label}-bound`);
  }
  if(!scope.namespaceIds.length||scope.namespaceIds.some(n=>!p.namespaceIds.includes(n)))fail('SDC-AUTHORITY-UNAVAILABLE','domain-transition-namespace-scope');
  scope.mutablePathSha256s.forEach(sha);
  if(!Array.isArray(scope.creations)||scope.creations.length>4096)fail('SDC-AUTHORITY-UNAVAILABLE','domain-transition-creation-bound');
  for(const c of scope.creations){exact(c,['rootPathSha256','relativePattern'],'domain-transition-creation');sha(c.rootPathSha256);
    if(typeof c.relativePattern!=='string'||c.relativePattern.length>512||!c.relativePattern.startsWith('^')||!c.relativePattern.endsWith('$'))fail('SDC-AUTHORITY-UNAVAILABLE','domain-transition-source-pattern');
    try{new RegExp(c.relativePattern,'u');}catch{fail('SDC-AUTHORITY-UNAVAILABLE','domain-transition-source-pattern');}
  }
  if(scope.enrollment!==null){const e=scope.enrollment;exact(e,['registrationPathSha256','externalRootPathSha256','externalPreimageMemberships','anchorSourceFact'],'domain-transition-enrollment');
    sha(e.registrationPathSha256);sha(e.externalRootPathSha256);sourceFacts([e.anchorSourceFact],p.namespaceIds);
    memberships(e.externalPreimageMemberships,p);
    if(!e.externalPreimageMemberships.some(m=>m.sourceFacts.some(f=>equal(f,e.anchorSourceFact))))fail('SDC-AUTHORITY-CAS','domain-transition-root-anchor-preimage');
  }
}

function domainTransitionMatch(row,member,port,p) {
  domainTransitionRow(row,p);
  if(!member||member.value.phase==='released'||!equal(row.memberRef,member.ref))fail('SDC-AUTHORITY-CAS','domain-transition-current-member');
  const {memberRef,operationHandle,...observed}=row;
  const current=operation(port,operationHandle,p);
  if(!equal(observed,current)||!equal(current,{association:member.value.association,kinds:member.value.kinds,phase:member.value.phase,bindingSha256:member.value.bindingSha256,sourceFacts:member.value.sourceFacts}))fail('SDC-AUTHORITY-HELD','domain-transition-live-pin-unavailable');
}

function domainTransitionEntry(entry,p) {
  exact(entry,['path','rootPath','relativePath','sourceFact'],'domain-transition-entry');sourceFacts([entry.sourceFact],p.namespaceIds);
  if(typeof entry.path!=='string'||typeof entry.rootPath!=='string'||typeof entry.relativePath!=='string'
    ||!isAbsolute(entry.path)||!isAbsolute(entry.rootPath)||resolve(entry.path)!==entry.path||resolve(entry.rootPath)!==entry.rootPath
    ||entry.relativePath.length>2048||entry.relativePath===''||entry.relativePath.includes('\\')||entry.relativePath.split('/').some(s=>!s||s==='.'||s==='..')
    ||relative(entry.rootPath,entry.path).split(sep).join('/')!==entry.relativePath
    ||digest(entry.path)!==entry.sourceFact.pathSha256)fail('SDC-PRIVATE-PATH','domain-transition-entry-path');
  return entry;
}

function domainTransitionPhysical(entry,p) {
  domainTransitionEntry(entry,p);
  const read=domainTransitionOwner.readAuthoritySourceFile({namespaceId:entry.sourceFact.namespaceId,filePath:entry.path,semantic:({bytes})=>({rawSha256:hash(bytes)})});
  const {semanticSha256:ignoreA,...a}=read.sourceFact,{semanticSha256:ignoreB,...b}=entry.sourceFact;
  if(!equal(a,b))fail('SDC-AUTHORITY-CAS','domain-transition-physical-postimage');return read;
}

function domainTransitionAllowed(scope,entry,wasPresent,removed=false) {
  if(!scope.namespaceIds.includes(entry.sourceFact.namespaceId))return false;
  if(scope.mutablePathSha256s.includes(entry.sourceFact.pathSha256))return true;
  if(removed||wasPresent)return false;
  if(scope.enrollment?.registrationPathSha256===entry.sourceFact.pathSha256)return true;
  if(scope.enrollment?.externalRootPathSha256===digest(entry.rootPath)
    &&scope.enrollment.externalPreimageMemberships.some(m=>m.sourceFacts.some(f=>equal(f,entry.sourceFact))))return true;
  return scope.creations.some(c=>c.rootPathSha256===digest(entry.rootPath)&&new RegExp(c.relativePattern,'u').test(entry.relativePath));
}

function domainTransitionFactMap(values) {
  const map=new Map();for(const fact of values){const key=`${fact.namespaceId}/${fact.pathSha256}`;if(map.has(key))fail('SDC-AUTHORITY-CAS','domain-transition-duplicate-source');map.set(key,fact);}return map;
}

function domainTransitionInventory(before,terminal,scope,p,repo) {
  memberships(terminal.memberships,p);
  if(!Array.isArray(terminal.changedEntries)||!Array.isArray(terminal.removedEntries)||terminal.changedEntries.length+terminal.removedEntries.length>4096)fail('SDC-AUTHORITY-UNAVAILABLE','domain-transition-entry-bound');
  const old=domainTransitionFactMap(before.flatMap(m=>m.sourceFacts)),now=domainTransitionFactMap(terminal.memberships.flatMap(m=>m.sourceFacts));
  const changed=new Map(),removed=new Map();
  for(const entry of terminal.changedEntries){domainTransitionEntry(entry,p);const key=`${entry.sourceFact.namespaceId}/${entry.sourceFact.pathSha256}`;
    if(changed.has(key)||!equal(now.get(key),entry.sourceFact)||equal(old.get(key),entry.sourceFact)||!domainTransitionAllowed(scope,entry,old.has(key)))fail('SDC-AUTHORITY-CAS','domain-transition-unadmitted-postimage');
    domainTransitionPhysical(entry,p);changed.set(key,entry);
  }
  for(const entry of terminal.removedEntries){domainTransitionEntry(entry,p);const key=`${entry.sourceFact.namespaceId}/${entry.sourceFact.pathSha256}`;
    if(removed.has(key)||!equal(old.get(key),entry.sourceFact)||now.has(key)||!domainTransitionAllowed(scope,entry,true,true))fail('SDC-AUTHORITY-CAS','domain-transition-unadmitted-removal');
    try{lstatSync(entry.path);fail('SDC-AUTHORITY-CAS','domain-transition-removed-file-present');}catch(error){if(error.code!=='ENOENT')throw error;}removed.set(key,entry);
  }
  for(const [key,fact] of old)if(!now.has(key)?!removed.has(key):!equal(now.get(key),fact)&&!changed.has(key))fail('SDC-AUTHORITY-CAS','domain-transition-unwitnessed-old-source');
  for(const [key] of now)if(!old.has(key)&&!changed.has(key))fail('SDC-AUTHORITY-CAS','domain-transition-unwitnessed-creation');
  for(let i=0;i<before.length;i++){
    if(before[i].namespaceId!==terminal.memberships[i]?.namespaceId)fail('SDC-AUTHORITY-CAS','domain-transition-namespace-order');
    if(before[i].rootSha256!==terminal.memberships[i].rootSha256&&scope.enrollment===null)fail('SDC-AUTHORITY-CAS','domain-transition-root-rebase');
    if(!scope.namespaceIds.includes(before[i].namespaceId)&&!equal(before[i],terminal.memberships[i]))fail('SDC-AUTHORITY-CAS','domain-transition-nonselected-namespace');
  }
  if(scope.enrollment!==null){const e=scope.enrollment,entry=[...changed.values()].find(v=>v.sourceFact.pathSha256===e.registrationPathSha256);
    if(!entry||old.has(`${entry.sourceFact.namespaceId}/${entry.sourceFact.pathSha256}`))fail('SDC-AUTHORITY-CAS','domain-transition-root-index-not-new');
    const registration=parseDomainTransitionJson(domainTransitionPhysical(entry,p).bytes);
    exact(registration,['schema','repositorySha256','rootPath','rootPathSha256','rootRecordSha256'],'domain-transition-root-registration');
    if(registration.schema!=='pipeline.source-owned-authority-root.v1'||registration.repositorySha256!==repoDigest(repo)||registration.rootPathSha256!==e.externalRootPathSha256
      ||typeof registration.rootPath!=='string'||!isAbsolute(registration.rootPath)||resolve(registration.rootPath)!==registration.rootPath||realpathSync(registration.rootPath)!==registration.rootPath
      ||digest(registration.rootPath)!==e.externalRootPathSha256||registration.rootRecordSha256!==e.anchorSourceFact.semanticSha256)fail('SDC-AUTHORITY-CAS','domain-transition-root-anchor');
    const rootRows=terminal.changedEntries.filter(v=>digest(v.rootPath)===e.externalRootPathSha256);
    for(const m of e.externalPreimageMemberships)for(const f of m.sourceFacts)if(!rootRows.some(v=>equal(v.sourceFact,f))&&!terminal.memberships.some(n=>n.sourceFacts.some(v=>equal(v,f))))fail('SDC-AUTHORITY-CAS','domain-transition-external-preimage-lost');
  }
}

function domainTransitionMembers(pre,terminal,p,scope,writer) {
  if(!Array.isArray(terminal.memberObservations)||terminal.memberObservations.length!==pre.length)fail('SDC-AUTHORITY-CAS','domain-transition-member-closure');
  const seen=new Set();
  for(const next of terminal.memberObservations){domainTransitionRow(next,p);if(seen.has(next.memberRef.path))fail('SDC-AUTHORITY-CAS','domain-transition-duplicate-member');seen.add(next.memberRef.path);
    const old=pre.find(v=>equal(v.memberRef,next.memberRef));if(!old||old.operationHandle!==next.operationHandle||!equal(old.association,next.association)||!equal(old.kinds,next.kinds)||old.bindingSha256!==next.bindingSha256)fail('SDC-AUTHORITY-CAS','domain-transition-member-identity');
    if(next.phase!==old.phase){const transitions={reserved:['armed','running','terminal-observed'],armed:['running','terminal-observed'],running:['terminal-observed'],'terminal-observed':[]};
      if(old.operationHandle!==writer.operationHandle||!transitions[old.phase]?.includes(next.phase))fail('SDC-AUTHORITY-CAS','domain-transition-retained-phase');}
    const before=domainTransitionFactMap(old.sourceFacts),after=domainTransitionFactMap(next.sourceFacts);
    for(const [key,f] of before)if(!equal(after.get(key),f)&&!scope.mutablePathSha256s.includes(f.pathSha256))fail('SDC-AUTHORITY-CAS','domain-transition-retained-nonmutable');
    for(const f of next.sourceFacts)if(!terminal.memberships.some(n=>n.sourceFacts.some(v=>equal(v,f))))fail('SDC-AUTHORITY-CAS','domain-transition-member-postsource');
  }
}

export function executeSourceOwnedSessionAuthorityDomainTransition(input) {
  exact(input,['boundary','transitionHandle'],'domain-transition-input');const repo=boundary(input.boundary);retiredRegistryAdmission(repo,'domain-transition');
  for(const name of ['isOwnedDomainAuthorityTransitionHandle','observeDomainAuthorityTransition','executeDomainAuthorityTransition','observeDomainAuthorityTransitionTerminal','refreshDomainAuthorityTransitionRefs','readAuthoritySourceFile'])if(typeof domainTransitionOwner[name]!=='function')fail('SDC-AUTHORITY-UNAVAILABLE',`domain-transition-owner-api:${name}`);
  if(domainTransitionExecutions.has(input.transitionHandle))fail('SDC-AUTHORITY-CAS','domain-transition-replay');
  const plan=domainTransitionOwner.observeDomainAuthorityTransition(input.transitionHandle);
  exact(plan,['entry','repositorySha256','producerId','producerPort','writer','retainedMembers','memberships','writeScope','sourceContextSha256'],'domain-transition-plan');
  if(!domainTransitionProducers.has(plan.producerId)||plan.repositorySha256!==repoDigest(repo))fail('SDC-ROOT','domain-transition-domain');sha(plan.sourceContextSha256);
  if(typeof plan.entry!=='string'||!ID.test(plan.entry))fail('SDC-AUTHORITY-UNAVAILABLE','domain-transition-entry');
  domainTransitionOwned(input.transitionHandle,repo,plan.producerPort);
  const {pairs,index}=selectPort(repo,input.boundary,plan.producerPort),pair=pairs[index];if(pair.participant.producerId!==plan.producerId)fail('SDC-AUTHORITY-CAS','domain-transition-port-domain');
  domainTransitionScope(plan.writeScope,pair.participant);
  const before=stateRead(repo,pairs),own=before.rows[index];memberships(plan.memberships,pair.participant);
  if(!equal(plan.memberships,own.record.value.baseline))fail('SDC-AUTHORITY-CAS','domain-transition-preimage-namespace');
  if(!Array.isArray(plan.retainedMembers)||plan.retainedMembers.length>4095)fail('SDC-AUTHORITY-UNAVAILABLE','domain-transition-retained-bound');
  const pinned=[plan.writer,...plan.retainedMembers];if(new Set(pinned.map(v=>v.memberRef?.path)).size!==pinned.length)fail('SDC-AUTHORITY-CAS','domain-transition-member-duplicate');
  for(const row of pinned)domainTransitionMatch(row,own.members.find(m=>equal(m.ref,row.memberRef)),pair.port,pair.participant);
  for(const row of before.rows)for(const member of row.members.filter(m=>m.value.phase!=='released')){
    if(member.value.sourceFacts.some(f=>plan.writeScope.mutablePathSha256s.includes(f.pathSha256))
      &&(row!==own||!pinned.some(v=>equal(v.memberRef,member.ref))))fail('SDC-AUTHORITY-HELD','domain-transition-foreign-or-lost-mutable-owner');
  }
  const snapshot={catalogueRef:before.catalogue.ref,producerRefs:before.rows.map(r=>r.record.ref),memberRefs:before.rows.flatMap(r=>r.members.map(m=>m.ref)),releaseRefs:before.rows.flatMap(r=>r.members.filter(m=>m.release).map(m=>m.release.ref))};
  const ticket={boundary:input.boundary,repo,producerPort:pair.port,index,pairs,before,plan,pinned,updates:null,complete:false};domainTransitionExecutions.set(input.transitionHandle,ticket);
  let result;
  try{
    domainTransitionOwned(input.transitionHandle,repo,pair.port);
    // D113: a thenable result is the BEGIN ticket of an asynchronous phase. Only its synchronous prefix is bound and journalled here
    // (the same inventory, member and baseline checks as any transition); the owner settles the promise through its own source-owned
    // settle step, and the registry lock is released with this boundary instead of being held across the await.
    result=domainTransitionOwner.executeDomainAuthorityTransition(input.transitionHandle);
    const terminal=domainTransitionOwner.observeDomainAuthorityTransitionTerminal(input.transitionHandle);
    exact(terminal,['entry','repositorySha256','producerId','producerPort','memberships','memberObservations','changedEntries','removedEntries','result','sourceContextSha256'],'domain-transition-terminal');
    if(terminal.entry!==plan.entry||terminal.repositorySha256!==plan.repositorySha256||terminal.producerId!==plan.producerId||terminal.producerPort!==pair.port||terminal.sourceContextSha256!==plan.sourceContextSha256||terminal.result!==result)fail('SDC-AUTHORITY-CAS','domain-transition-terminal-binding');
    repository(repo);domainTransitionOwned(input.transitionHandle,repo,pair.port);
    const physical=stateRead(repo,pairs,{reconcile:false});
    const actualSnapshot={catalogueRef:physical.catalogue.ref,producerRefs:physical.rows.map(r=>r.record.ref),memberRefs:physical.rows.flatMap(r=>r.members.map(m=>m.ref)),releaseRefs:physical.rows.flatMap(r=>r.members.filter(m=>m.release).map(m=>m.release.ref))};
    if(!equal(snapshot,actualSnapshot))fail('SDC-AUTHORITY-CAS','domain-transition-registry-concurrent-writer');
    domainTransitionInventory(plan.memberships,terminal,plan.writeScope,pair.participant,repo);domainTransitionMembers(pinned,terminal,pair.participant,plan.writeScope,plan.writer);
    for(let i=0;i<physical.rows.length;i++)if(i!==index){const row=physical.rows[i],current=memberships(row.port.reconcile({producerRecord:freeze(structuredClone(row.record.value)),memberRecords:freeze(row.members.map(m=>structuredClone(m.value))),releaseRecords:freeze(row.members.filter(m=>m.release).map(m=>structuredClone(m.release.value)))}),row.participant);if(!equal(current,row.record.value.baseline))fail('SDC-AUTHORITY-CAS','domain-transition-other-owner-drift');}
    ticket.updates=[];
    for(const observed of terminal.memberObservations){const member=physical.rows[index].members.find(m=>equal(m.ref,observed.memberRef));
      const {memberRef,operationHandle,...nextObservation}=observed;
      if(!equal(operation(pair.port,operationHandle,pair.participant),nextObservation))fail('SDC-AUTHORITY-CAS','domain-transition-postoperation');
      if(equal({association:member.value.association,kinds:member.value.kinds,phase:member.value.phase,bindingSha256:member.value.bindingSha256,sourceFacts:member.value.sourceFacts},nextObservation)){ticket.updates.push({beforeMemberRef:memberRef,memberRef});continue;}
      const next={...member.value,...nextObservation,revision:generation(member.value.revision+1),updatedAt:new Date().toISOString()};
      const updated=publish(repo,memberPath(next),next,member.ref);ticket.updates.push({beforeMemberRef:member.ref,memberRef:updated});member.value=next;member.ref=updated;
    }
    const row=physical.rows[index],value={...row.record.value,baseline:terminal.memberships,members:row.members.map(m=>({memberId:m.value.memberId,memberGeneration:m.value.memberGeneration,memberRef:m.ref})),lastTransitionSha256:digest({entry:plan.entry,sourceContextSha256:plan.sourceContextSha256,updates:ticket.updates,baseline:terminal.memberships})};
    saveProducer(repo,physical,index,value);refreshCertificates(repo,physical);
    domainTransitionOwner.refreshDomainAuthorityTransitionRefs(input.transitionHandle,{boundary:input.boundary});
    stateRead(repo,pairs);ticket.complete=true;return result;
  }catch(error){boundaryBrands.get(input.boundary).retainDomainTransition=true;throw error;}
}

export function inspectSourceOwnedSessionAuthorityDomainTransitionRefresh(input) {
  exact(input,['boundary','producerPort','transitionHandle'],'domain-transition-refresh-input');const repo=boundary(input.boundary),ticket=domainTransitionExecutions.get(input.transitionHandle);
  if(!ticket||ticket.boundary!==input.boundary||ticket.producerPort!==input.producerPort||ticket.complete||ticket.updates===null||!equal(ticket.repo,repo))fail('SDC-AUTHORITY-CAS','domain-transition-refresh-ticket');
  domainTransitionOwned(input.transitionHandle,repo,input.producerPort);
  const state=stateRead(repo,ticket.pairs,{reconcile:false}),row=state.rows[ticket.index];
  for(const update of ticket.updates){const old=ticket.before.rows[ticket.index].members.find(m=>equal(m.ref,update.beforeMemberRef)),current=row.members.find(m=>equal(m.ref,update.memberRef));
    if(!old||!current||old.value.memberId!==current.value.memberId||old.value.memberGeneration!==current.value.memberGeneration||old.value.bindingSha256!==current.value.bindingSha256||!equal(old.value.association,current.value.association)||!equal(old.value.kinds,current.value.kinds))fail('SDC-AUTHORITY-CAS','domain-transition-refresh-physical-binding');}
  return freeze({memberUpdates:structuredClone(ticket.updates)});
}

function retiredRegistryRun(input,entry,callback){
  if(retiredRegistryScopes.getStore())fail('SDC-AUTHORITY-HELD','retired-nested-operation');
  const repo=boundary(input.boundary),observed=retiredRegistryObservation(repo);if(!observed)fail('SDC-REQUESTER-UNAVAILABLE','retired-owner-context-required');
  const scope={entry,repository:repo,target:observed.closure.target,requesterHandle:observed.requesterHandle,currentInvocationHandle:observed.currentInvocationHandle};
  return retiredRegistryScopes.run(scope,()=>{
    if(entry==='close-feature'||entry==='release-terminal')return retiredRegistryDescriptorGuard(repo,{state:'bound',target:scope.target},()=>callback(repo,scope));
    const result=callback(repo,scope),after=retiredRegistryObservation(repo);
    if(!after||!equal(observed.closure,after.closure)||after.currentInvocationHandle!==scope.currentInvocationHandle)fail('SDC-DESCRIPTOR-CAS','retired-readback-context');return result;
  });
}

function retiredRegistryMember(input,repo,scope,{terminal=false}={}){
  const {pairs,index}=selectPort(repo,input.boundary,input.producerPort);
  if(pairs[index].participant.producerId!=='onboarding-continuity')fail('SDC-AUTHORITY-HELD','retired-owner-producer');
  const current=stateRead(repo,pairs,{reconcile:false}),{row,brand}=memberFor(repo,input.producerPort,input.memberHandle,input.expectedMemberRef,current,index);
  if(row.value.association.state!=='bound'||!equal(row.value.association.target,scope.target)||row.value.phase==='released')fail('SDC-DESCRIPTOR-CAS','retired-own-current-member');
  if(input.operationHandle!==undefined&&brand.operationHandle!==input.operationHandle)fail('SDC-AUTHORITY-CAS','retired-own-operation');
  if(terminal&&row.value.phase!=='terminal-observed')fail('SDC-AUTHORITY-HELD','retired-terminal-not-observed');
  return {row,brand,p:pairs[index].participant};
}

export function advanceSourceOwnedRetiredSessionAuthorityMember(input){
  exact(input,['boundary','producerPort','memberHandle','expectedMemberRef','operationHandle'],'retired-advance-input');
  return retiredRegistryRun(input,'advance-terminal',(repo,scope)=>{
    const {p}=retiredRegistryMember(input,repo,scope),observed=operation(input.producerPort,input.operationHandle,p);
    if(observed.phase!=='terminal-observed')fail('SDC-AUTHORITY-HELD','retired-only-terminal-advance');
    return advanceSessionAuthorityMember(input);
  });
}

export function releaseSourceOwnedRetiredSessionAuthorityMember(input){
  exact(input,['boundary','producerPort','memberHandle','expectedMemberRef','terminalHandle'],'retired-release-input');
  return retiredRegistryRun(input,'release-terminal',(repo,scope)=>{retiredRegistryMember(input,repo,scope,{terminal:true});return releaseSessionAuthorityMember(input);});
}

export function inspectSourceOwnedRetiredSessionAuthorityMember(input){
  exact(input,['boundary','producerPort','memberHandle','operationHandle','expectedMemberRef'],'retired-member-inspection');
  return retiredRegistryRun(input,'inspect-terminal',(repo,scope)=>{retiredRegistryMember(input,repo,scope);return inspectSourceOwnedSessionAuthorityMember(input);});
}

export function executeSourceOwnedRetiredSessionAuthorityCloseWrite(input){
  exact(input,['boundary','companionWriteHandle'],'retired-close-input');
  return retiredRegistryRun(input,'close-feature',(repo)=>{
    if(typeof state.isOwnedStateAuthorityCompanionWriteHandle!=='function'||state.isOwnedStateAuthorityCompanionWriteHandle(input.companionWriteHandle,{repository:repo})!==true)fail('SDC-AUTHORITY-HELD','retired-own-close-handle');
    const plan=state.observeStateAuthorityCompanionWrite(input.companionWriteHandle);
    if(plan.entry!=='close-feature')fail('SDC-AUTHORITY-HELD','retired-only-close-feature');
    return executeSourceOwnedSessionAuthorityCompanionWrite(input);
  });
}

// Fixed diagnostic read/probes, not a boundary/token or writer admission API.
function controlledModelTransitionInput(input) {
  exact(input,['boundary','transitionHandle','observationHandle'],'controlled-model-transition-input');
  const repo=boundary(input.boundary),ticket=domainTransitionExecutions.get(input.transitionHandle);
  if(!ticket||ticket.boundary!==input.boundary||ticket.plan.producerId!=='model-family-host'||!equal(ticket.repo,repo)
    ||domainTransitionOwner.isOwnedControlledDomainTransitionObservation(input.observationHandle,{repository:repo,transitionHandle:input.transitionHandle,boundary:input.boundary})!==true)fail('SDC-AUTHORITY-UNAVAILABLE','controlled-model-transition-unowned');
  return {repo,ticket};
}

function controlledModelPhysicalSnapshot(repo,ticket) {
  const actual=stateRead(repo,ticket.pairs,{reconcile:false});
  return digest({catalogue:actual.catalogue.ref,rows:actual.rows.map(row=>({producer:row.record.ref,members:row.members.map(member=>({member:member.ref,release:member.release?.ref??null}))}))});
}

export function readSourceOwnedControlledModelTransitionSnapshot(input) {
  const {repo,ticket}=controlledModelTransitionInput(input);
  return controlledModelPhysicalSnapshot(repo,ticket);
}

export function observeSourceOwnedControlledModelTransitionRefresh(input) {
  const {repo,ticket}=controlledModelTransitionInput(input);
  if(ticket.complete||ticket.updates===null)fail('SDC-AUTHORITY-UNAVAILABLE','controlled-model-refresh-stage-unavailable');
  const alternate=ticket.pairs.find(pair=>pair.port!==ticket.producerPort);
  if(!alternate)return null;
  const before=controlledModelPhysicalSnapshot(repo,ticket);let row=null;
  try {inspectSourceOwnedSessionAuthorityDomainTransitionRefresh({boundary:input.boundary,producerPort:alternate.port,transitionHandle:input.transitionHandle});}
  catch(error){if(error?.name==='SessionAuthorityError'&&error.code==='SDC-AUTHORITY-CAS'&&error.reason==='domain-transition-refresh-ticket')row={id:'wrong-port',stage:'private-ticket-validation-or-refresh',outcome:'refused',errorName:error.name,code:error.code,reason:error.reason};}
  if(!row||before!==controlledModelPhysicalSnapshot(repo,ticket))return null;
  return Object.freeze(row);
}

// Source-owned early veto only; no authority adoption or writer grant.
export function assertSourceOwnedDomainAuthorityMutablePreflight(input) {
  exact(input,['boundary','producerPort','preflightHandle'],'domain-mutable-preflight-input');
  const repo=boundary(input.boundary);retiredRegistryAdmission(repo,'domain-transition');
  const definition=definitions.find(def=>def[0]==='model-family-host');
  if(!definition||typeof definition[1].isOwnedModelFamilyHostAuthorityProducerPort!=='function'
    ||definition[1].isOwnedModelFamilyHostAuthorityProducerPort(input.producerPort,{repository:repo})!==true
    ||domainTransitionOwner.isOwnedDomainAuthorityMutablePreflightHandle?.(input.preflightHandle,{repository:repo,producerPort:input.producerPort})!==true)fail('SDC-AUTHORITY-UNAVAILABLE','domain-mutable-preflight-unowned');
  const plan=domainTransitionOwner.observeDomainAuthorityMutablePreflight(input.preflightHandle);
  exact(plan,['entry','repositorySha256','producerId','producerPort','mutablePathSha256s','ownedMembers','sourceContextSha256'],'domain-mutable-preflight-plan');
  if(plan.entry!=='pipeline.domain-authority-mutable-preflight.v1'||plan.producerId!=='model-family-host'||plan.repositorySha256!==repoDigest(repo)||plan.producerPort!==input.producerPort)fail('SDC-ROOT','domain-mutable-preflight-binding');
  sha(plan.sourceContextSha256);
  if(!Array.isArray(plan.mutablePathSha256s)||plan.mutablePathSha256s.length>4096||new Set(plan.mutablePathSha256s).size!==plan.mutablePathSha256s.length
    ||!Array.isArray(plan.ownedMembers)||plan.ownedMembers.length>4096)fail('SDC-AUTHORITY-UNAVAILABLE','domain-mutable-preflight-bound');
  plan.mutablePathSha256s.forEach(sha);
  try{readRaw(repo,cataloguePath);}catch(error){if(error?.code==='ENOENT')return;throw error;}
  // These are physical participant descriptors, never fake runtime ports.
  const pairs=definitions.map(def=>({participant:participant(def)}));
  const before=stateRead(repo,pairs,{reconcile:false}),own=before.rows.find(row=>row.participant.producerId===plan.producerId);
  if(!own)fail('SDC-AUTHORITY-UNAVAILABLE','domain-mutable-preflight-producer');
  const modelBaseline=input.producerPort.readBaseline();
  exact(modelBaseline,['memberships','legacyOperations'],'domain-mutable-preflight-model-baseline');
  memberships(modelBaseline.memberships,own.participant);
  if(!Array.isArray(modelBaseline.legacyOperations)||modelBaseline.legacyOperations.length>4096
    ||!equal(modelBaseline.memberships,own.record.value.baseline))fail('SDC-AUTHORITY-CAS','domain-mutable-preflight-model-namespace');
  if(new Set(plan.ownedMembers.map(row=>row.memberRef?.path)).size!==plan.ownedMembers.length)fail('SDC-AUTHORITY-CAS','domain-mutable-preflight-duplicate');
  for(const observed of plan.ownedMembers){
    domainTransitionRow(observed,own.participant);
    const member=own.members.find(row=>equal(row.ref,observed.memberRef));
    if(!member||member.value.phase==='released')fail('SDC-AUTHORITY-CAS','domain-mutable-preflight-live-preimage');
    const {memberRef,operationHandle,...projection}=observed;
    if(!equal(operation(input.producerPort,operationHandle,own.participant),projection)
      ||!equal(projection,{association:member.value.association,kinds:member.value.kinds,phase:member.value.phase,bindingSha256:member.value.bindingSha256,sourceFacts:member.value.sourceFacts}))fail('SDC-AUTHORITY-CAS','domain-mutable-preflight-live-binding');
  }
  const overlap=before.rows.some(row=>row.members.some(member=>member.value.phase!=='released'
    &&member.value.sourceFacts.some(fact=>plan.mutablePathSha256s.includes(fact.pathSha256))
    &&(row!==own||!plan.ownedMembers.some(observed=>equal(observed.memberRef,member.ref)))));
  const snapshot=state=>({catalogueRef:state.catalogue.ref,producerRefs:state.rows.map(row=>row.record.ref),memberRefs:state.rows.flatMap(row=>row.members.map(member=>member.ref)),releaseRefs:state.rows.flatMap(row=>row.members.filter(member=>member.release).map(member=>member.release.ref))});
  if(!equal(snapshot(before),snapshot(stateRead(repo,pairs,{reconcile:false}))))fail('SDC-AUTHORITY-CAS','domain-mutable-preflight-physical-drift');
  const repeated=input.producerPort.readBaseline();
  exact(repeated,['memberships','legacyOperations'],'domain-mutable-preflight-model-baseline');memberships(repeated.memberships,own.participant);
  if(!Array.isArray(repeated.legacyOperations)||repeated.legacyOperations.length>4096||!equal(repeated.memberships,modelBaseline.memberships))fail('SDC-AUTHORITY-CAS','domain-mutable-preflight-model-drift');
  if(overlap)fail('SDC-AUTHORITY-HELD','domain-transition-foreign-or-lost-mutable-owner');
  // No admission result: the caller must still execute every ordinary gate.
}

// Only the two owning dispatch producers can refresh retained source facts.
// Operation and member handles are branded by their existing Source owners.
export function advanceSessionAuthorityMember(input){return advanceOwnedSessionAuthorityMember(input);}

export function refreshSourceOwnedDispatchAuthorityMember(input){return advanceOwnedSessionAuthorityMember(input,true);}
