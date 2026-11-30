// SPDX-License-Identifier: SUL-1.0
// Guard module "session-authority-registry-part-2" (layer 1), split out of session-authority-registry.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { canonical } from "./po-approval-proof.mjs";
import { withSignedDescriptorCustodyManifestLock, withOwnedSessionDescriptorClosureLock } from "./worktree-lifecycle.mjs";
import { inspectSourceOwnedDescriptorHandle, inspectSourceOwnedRetiredOwnerTerminalContext } from "./session-requester-bridge.mjs";
import * as onboarding from "./onboarding-continuity.mjs";
import * as state from "./pipeline-state-authority-core.mjs";
import { HEAL_IN_FLIGHT, KINDS, PRUNED_PRODUCERS, REPAIR_SCRIPT, ROOT, SESSION_AUTHORITY_SETTLED_MEMBERS_KEPT, association, boundary, boundaryBrands, boundaryContext, boundaryPorts, cataloguePath, definitions, digest, equal, exact, fail, freeze, generation, hash, healDrift, inspectSessionAuthorityLock, memberBrands, memberPath, memberships, moveFile, moveRegistryAside, operation, planningBaseline, portsFor, privateDirectories, producerPath, projection, pruneSettledMembers, publish, readRaw, readRecord, readRef, ref, refreshCertificates, releasePath, repoDigest, repository, retainUnindexed, safePath, saveProducer, schema, sha, sortedRefs, sourceFacts, stage, stateRead, syncDirectory, target, unavailable, validateRelease, withSessionAuthorityBoundary } from "./session-authority-registry-part-1.mjs";

export function withSessionAuthorityReadScope({repository:input,generationOf=null},callback){
  const repo=repository(input);if(typeof callback!=='function')fail('SDC-AUTHORITY-UNAVAILABLE','invalid-read-scope-callback');
  const read=generationOf??(()=>digest(readRecord(repo,cataloguePath).ref));
  const before=read(),token=Object.freeze({}),data={repository:repo,token,readOnly:true};
  boundaryBrands.set(token,data);
  let result;
  try{result=boundaryContext.run(data,()=>{const value=callback(token);if(value&&typeof value.then==='function')fail('SDC-AUTHORITY-UNAVAILABLE','asynchronous-read-scope');return value;});}
  finally{boundaryBrands.delete(token);}
  const after=read();if(after!==before)fail('SDC-AUTHORITY-CAS','read-generation-drift');
  return {result,generation:after};
}

/** D52 (2): the strict read every boundary operation performs, done read-only and without the boundary.
 * Returns the typed refusal instead of throwing, for the repair's diagnosis. */
export function inspectSessionAuthorityRegistryRead({repository:input}={}){
  try{
    const repo=repository(input);
    if(!existsSync(safePath(repo,cataloguePath)))return freeze({status:'absent'});
    const read=()=>stateRead(repo,portsFor(repo,definitions.map(def=>({producerId:def[0],port:def[1][`create${def[2]}AuthorityProducerPort`]({repository:repo})}))));
    // C67-TN2 (toil T37): a lock whose owner is PROVABLY gone (the registry's own judge: no such process, a zombie, another boot, a reused pid) no longer refuses this
    // read-only inspect. The registry is read under the read scope (no lock taken, nothing written, nothing retired: heal or the next boundary entry retires it) and the
    // result names the dead-owner lock with the heal route. A live or unjudgeable owner's lock still refuses exactly as before.
    const lock=inspectSessionAuthorityLock({repository:repo});
    if(lock.status==='held'&&lock.owner==='dead'){
      withSessionAuthorityReadScope({repository:repo},read);
      return freeze({status:'readable',lock:freeze({status:'held',owner:'dead',pid:lock.pid,ageSeconds:lock.ageSeconds,repair:`the registry lock's owner (${lock.pid===null?'an owner it does not record':`pid ${lock.pid}`}) is gone and the lock is left in place by this read-only inspect; the next boundary entry retires it, or run: node ${REPAIR_SCRIPT} heal --root ${repo.primaryRoot}`})});
    }
    read();
    return freeze({status:'readable'});
  }catch(error){return freeze({status:'refused',code:error?.code??null,reason:String(error?.reason??error?.message??'').slice(0,240)});}
}

/** D52 (2), last resort: the whole registry is retained under session-authority-abandoned on the caller's word
 * that no Goldfish or other authority operation runs; nothing is deleted. The next governed dispatch
 * initializes it fresh (D44). `onEntered` runs once the boundary is held, for a lock-retry caller. */
export function moveSessionAuthorityRegistryAside({repository:input,reason,onEntered}={}){
  if(typeof reason!=='string'||!reason.trim()||reason.length>500||/[\u0000-\u001f\u007f]/u.test(reason))fail('SDC-AUTHORITY-UNAVAILABLE','move-aside-reason');
  return withSessionAuthorityBoundary({repository:input},token=>{
    if(typeof onEntered==='function')onEntered();
    const repo=boundary(token);
    if(readdirSync(safePath(repo,ROOT)).every(name=>name==='registry.lock'))return freeze({status:'absent',aside:null});
    const aside=`agent-pipeline/session-authority-abandoned/${new Date().toISOString().replace(/[^0-9]/g,'')}-${randomBytes(4).toString('hex')}-repair-move-aside`;
    moveRegistryAside(repo,aside);
    try{writeFileSync(safePath(repo,`${aside}/repair.json`),canonical({schema:'pipeline.session-authority-repair-move-aside.v1',reason:reason.trim(),movedAt:new Date().toISOString()}),{mode:0o600,flag:'wx'});}catch{}
    return freeze({status:'moved-aside',aside});
  });
}

/** The repair's heal verb: the heal every boundary runs, but a marker or save failure is thrown, not swallowed, and
 * the registry is read back strictly afterwards (Critic F8). */
export function healSessionAuthorityDrift({boundary:token}={}){
  const repo=boundary(token);
  if(!existsSync(safePath(repo,cataloguePath)))return freeze({status:'absent',healed:[]});
  const state=stateRead(repo,portsFor(repo,definitions.map(def=>({producerId:def[0],port:def[1][`create${def[2]}AuthorityProducerPort`]({repository:repo})}))),{reconcile:false});
  const healed=healDrift(repo,state).map(row=>({producerId:row.producerId,namespaces:row.namespaces}));
  return freeze({...inspectSessionAuthorityRegistryRead({repository:repo}),healed});
}

function updateMembership(repo,state,index,m,memberRef){const row=state.rows[index];const prior=row.members.find(x=>x.value.memberId===m.memberId&&x.value.memberGeneration===m.memberGeneration);const next={value:m,ref:memberRef,release:m.releaseRef?readRef(repo,m.releaseRef):null};if(prior)row.members.splice(row.members.indexOf(prior),1,next);else row.members.push(next);const value={...row.record.value,members:row.members.map(x=>({memberId:x.value.memberId,memberGeneration:x.value.memberGeneration,memberRef:x.ref})),lastTransitionSha256:digest({memberRef,releaseRef:m.releaseRef})};value.baseline=memberships(row.port.reconcile({producerRecord:freeze(structuredClone(value)),memberRecords:freeze(row.members.map(x=>x.value)),releaseRecords:freeze(row.members.filter(x=>x.release).map(x=>x.release.value))}),row.participant);saveProducer(repo,state,index,value);refreshCertificates(repo,state);return {memberRef,producerRef:row.record.ref,catalogueRef:state.catalogue.ref};}

/** C19I-W238: the prune as a verb for a held boundary: reads the registry strictly, then archives settled native-goldfish members beyond the newest `keep`. */
export function pruneSettledSessionAuthorityMembers({boundary:token,keep=SESSION_AUTHORITY_SETTLED_MEMBERS_KEPT}={}){
  const repo=boundary(token);
  if(retiredRegistryScopes.getStore())fail('SDC-AUTHORITY-HELD','retired-terminal-entry-only');
  const pairs=boundaryPorts(token),index=pairs.findIndex(p=>PRUNED_PRODUCERS.includes(p.participant.producerId));
  if(index<0)return freeze({status:'nothing-to-prune',pruned:[]});
  return pruneSettledMembers(repo,stateRead(repo,pairs),index,keep);
}

/** PF-52: enter and leave one registry boundary, which migrates a catalogue left by another plugin version. */
export function migrateSourceUpdatedSessionAuthorityRegistry({repository:input}){return withSessionAuthorityBoundary({repository:input},()=>null);}

export function initializeSessionAuthorityRegistry({repository:input},ports){try{return withSessionAuthorityBoundary({repository:input},token=>{const repo=boundary(token);retiredRegistryAdmission(repo,'initialize');const pairs=portsFor(repo,ports);boundaryBrands.get(token).ports=pairs;if(existsSync(safePath(repo,cataloguePath))){const state=stateRead(repo,pairs);return freeze({status:'already-initialized',code:null,catalogueRef:state.catalogue.ref});}onboarding.prepareOnboardingContinuityAuthorityParent({repository:repo});const participants=pairs.map(p=>p.participant),participantSetSha256=digest(participants);
  // Critic F2: every producer is read and validated before anything is published, so a later producer's fault no longer leaves earlier records behind.
  const planned=pairs.map(pair=>{const baseline=pair.port.readBaseline();exact(baseline,['memberships','legacyOperations'],'baseline');memberships(baseline.memberships,pair.participant);if(!Array.isArray(baseline.legacyOperations)||baseline.legacyOperations.length>4096)fail('SDC-AUTHORITY-UNAVAILABLE',Array.isArray(baseline.legacyOperations)?`legacy-operation-bound-4096: ${baseline.legacyOperations.length} legacy operations exceed the bound; prune settled ones with session-authority-repair retire-settled-members`:'legacy-operation-bound-4096: the legacy operations are not a list');return {pair,baseline,observed:baseline.legacyOperations.map(handle=>operation(pair.port,handle,pair.participant))};});
  // A catalogue-less registry indexes nothing and so holds no authority: fragments of an interrupted initialization are moved aside (retained, never deleted).
  const fragments=['producers','members','releases','targets'].filter(name=>existsSync(safePath(repo,`${ROOT}/${name}`)));
  if(fragments.length){const aside=`agent-pipeline/session-authority-abandoned/${new Date().toISOString().replace(/[^0-9]/g,'')}-${randomBytes(4).toString('hex')}`;privateDirectories(repo,`${aside}/marker`);for(const name of fragments)moveFile(safePath(repo,`${ROOT}/${name}`),safePath(repo,`${aside}/${name}`));syncDirectory(safePath(repo,ROOT));}
  const producers=planned.map(({pair,baseline,observed:operations})=>{const members=[];for(const observed of operations){const now=new Date().toISOString();const member={schema:schema('member'),repositorySha256:repoDigest(repo),producerId:pair.participant.producerId,memberId:`member-${randomBytes(16).toString('hex')}`,memberGeneration:1,revision:1,...observed,createdAt:now,updatedAt:now,releaseRef:null};const memberRef=publish(repo,memberPath(member),member);members.push({memberId:member.memberId,memberGeneration:1,memberRef});}const value={schema:schema('producer'),repositorySha256:repoDigest(repo),producerId:pair.participant.producerId,generation:1,participantSetSha256,sourceSha256:pair.participant.sourceSha256,baseline:baseline.memberships,members,targetCertificates:[],lastTransitionSha256:digest({baseline:baseline.memberships,members})};return {producerId:value.producerId,producerRef:publish(repo,producerPath(value.producerId),value),producerGeneration:1};});const value={schema:schema('catalogue'),repositorySha256:repoDigest(repo),generation:1,participantSetSha256,participants,producers};const catalogueRef=publish(repo,cataloguePath,value);
  // PF-53: a fresh registry that does not read back is moved aside (retained) instead of leaving a catalogue nothing can read.
  try{stateRead(repo,pairs);}catch(error){moveRegistryAside(repo,`agent-pipeline/session-authority-abandoned/${new Date().toISOString().replace(/[^0-9]/g,'')}-${randomBytes(4).toString('hex')}-initialization-failed`);throw error;}
  return freeze({status:'initialized',code:null,catalogueRef});});}catch(error){return freeze({status:'unavailable',code:'SDC-AUTHORITY-UNAVAILABLE',catalogueRef:null,reason:typeof error?.reason==='string'?`${error.code??'error'}: ${error.reason}`.slice(0,200):String(error?.code??'error')});}}

export function registerSessionAuthorityTarget({boundary:token,descriptorHandle},ports){const repo=boundary(token);retiredRegistryAdmission(repo,'register-target');const t=target(inspectSourceOwnedDescriptorHandle({repository:repo,descriptorHandle}));const pairs=portsFor(repo,ports);boundaryBrands.get(token).ports=pairs;return withSignedDescriptorCustodyManifestLock(repo.primaryRoot,t.sessionId,()=>{const current=target(inspectSourceOwnedDescriptorHandle({repository:repo,descriptorHandle}));if(!equal(t,current))fail('SDC-DESCRIPTOR-CAS','target-descriptor-changed');const state=stateRead(repo,pairs);refreshCertificates(repo,state,t);return freeze({target:t,certificateRefs:state.rows.map(row=>row.certificates.find(c=>equal(c.value.target,t)).ref)});});}

export function selectPort(repo,token,producerPort){const pairs=boundaryPorts(token);const index=pairs.findIndex(p=>p.port===producerPort);if(index!==-1)return {pairs,index};const found=definitions.findIndex(def=>typeof def[1][`isOwned${def[2]}AuthorityProducerPort`]==='function'&&def[1][`isOwned${def[2]}AuthorityProducerPort`](producerPort,{repository:repo})===true);if(found<0)fail('SDC-AUTHORITY-UNAVAILABLE','unowned-producer-port');pairs[found]={...pairs[found],port:producerPort};return {pairs,index:found};}

function descriptorGuard(repo,associationValue,callback){if(associationValue.state==='unbound')return callback();const t=associationValue.target;return withSignedDescriptorCustodyManifestLock(repo.primaryRoot,t.sessionId,()=>{const path=`agent-pipeline/session-descriptors/active/${t.sessionId}.json`;const read=readRaw(repo,path);const d=JSON.parse(read.bytes);if(read.ref.sha256!==t.descriptorSha256||typeof d.ownerNonce!=='string'||hash(d.ownerNonce)!==t.ownerNonceSha256)fail('SDC-DESCRIPTOR-CAS','bound-descriptor-changed');return callback();});}

export function reserveSessionAuthorityMember({boundary:token,producerPort,association:requested,operationHandle}){const repo=boundary(token);retiredRegistryAdmission(repo,'reserve');association(requested);const {pairs,index}=selectPort(repo,token,producerPort);const observed=operation(producerPort,operationHandle,pairs[index].participant);if(observed.phase!=='reserved'||!equal(observed.association,requested))fail('SDC-AUTHORITY-CAS','reservation-owner-binding');return descriptorGuard(repo,requested,()=>{const state=stateRead(repo,pairs);const now=new Date().toISOString();const m={schema:schema('member'),repositorySha256:repoDigest(repo),producerId:pairs[index].participant.producerId,memberId:`member-${randomBytes(16).toString('hex')}`,memberGeneration:generation(Math.max(0,...state.rows[index].members.map(x=>x.value.memberGeneration))+1),revision:1,...observed,createdAt:now,updatedAt:now,releaseRef:null};const memberRef=publish(repo,memberPath(m),m);let refs;try{refs=updateMembership(repo,state,index,m,memberRef);}catch(error){retainUnindexed(repo,state.rows[index],[memberPath(m)],error);throw error;}const memberHandle=Object.freeze({});memberBrands.set(memberHandle,{repositorySha256:repoDigest(repo),producerPort,operationHandle,memberId:m.memberId,memberGeneration:m.memberGeneration});stage('after-reservation-published-before-effects',m,memberRef);return freeze({memberHandle,...refs});});}

export function memberFor(repo,producerPort,memberHandle,expectedMemberRef,state,index){const brand=memberBrands.get(memberHandle);if(!brand||brand.repositorySha256!==repoDigest(repo)||brand.producerPort!==producerPort)fail('SDC-AUTHORITY-CAS','unowned-member-handle');ref(expectedMemberRef);const row=state.rows[index].members.find(x=>x.value.memberId===brand.memberId&&x.value.memberGeneration===brand.memberGeneration);if(!row||!equal(row.ref,expectedMemberRef))fail('SDC-AUTHORITY-CAS','member-preimage');return {row,brand};}

export function recoverSessionAuthorityMember({boundary:token,producerPort,operationHandle,expectedMemberRef}){const repo=boundary(token);retiredRegistryAdmission(repo,'recover');const {pairs,index}=selectPort(repo,token,producerPort);ref(expectedMemberRef);const state=stateRead(repo,pairs,{reconcile:false});const row=state.rows[index].members.find(m=>equal(m.ref,expectedMemberRef));if(!row||row.value.phase==='released')fail('SDC-AUTHORITY-CAS','recovery-member-preimage');const observed=operation(producerPort,operationHandle,pairs[index].participant);const m=row.value;if(!equal(observed.association,m.association)||observed.bindingSha256!==m.bindingSha256||!equal(observed.kinds,m.kinds)||observed.phase!==m.phase||!equal(observed.sourceFacts,m.sourceFacts))fail('SDC-AUTHORITY-CAS','recovery-owner-binding');const actual=memberships(producerPort.reconcile({producerRecord:freeze(structuredClone(state.rows[index].record.value)),memberRecords:freeze(state.rows[index].members.map(x=>x.value)),releaseRecords:freeze(state.rows[index].members.filter(x=>x.release).map(x=>x.release.value))}),pairs[index].participant);if(!equal(actual,state.rows[index].record.value.baseline))fail('SDC-AUTHORITY-CAS','recovery-namespace-drift');const memberHandle=Object.freeze({});memberBrands.set(memberHandle,{repositorySha256:repoDigest(repo),producerPort,operationHandle,memberId:m.memberId,memberGeneration:m.memberGeneration});return freeze({memberHandle,memberRef:row.ref,producerRef:state.rows[index].record.ref,catalogueRef:state.catalogue.ref});}

export function advanceOwnedSessionAuthorityMember({boundary:token,producerPort,memberHandle,expectedMemberRef,operationHandle},refreshOnly=false){const repo=boundary(token);retiredRegistryAdmission(repo,'advance-terminal');const {pairs,index}=selectPort(repo,token,producerPort);const state=stateRead(repo,pairs,{reconcile:false});const {row,brand}=memberFor(repo,producerPort,memberHandle,expectedMemberRef,state,index);if(brand.operationHandle!==operationHandle)fail('SDC-AUTHORITY-CAS','operation-handle-changed');const observed=operation(producerPort,operationHandle,pairs[index].participant);const m=row.value;if(!equal(observed.association,m.association)||observed.bindingSha256!==m.bindingSha256||!equal(observed.kinds,m.kinds)||m.phase==='released')fail('SDC-AUTHORITY-CAS','operation-binding-changed');if(refreshOnly&&(!['native-goldfish','agy-family-dispatch'].includes(pairs[index].participant.producerId)||observed.phase!==m.phase))fail('SDC-AUTHORITY-CAS','source-refresh-phase');if(equal(observed,{association:m.association,kinds:m.kinds,phase:m.phase,bindingSha256:m.bindingSha256,sourceFacts:m.sourceFacts}))return freeze({memberRef:row.ref,producerRef:state.rows[index].record.ref,catalogueRef:state.catalogue.ref});const allowed={reserved:['armed','running','terminal-observed'],armed:['running','terminal-observed'],running:['terminal-observed'],'terminal-observed':[]};if(refreshOnly){if(!['native-goldfish','agy-family-dispatch'].includes(pairs[index].participant.producerId)||observed.phase!==m.phase)fail('SDC-AUTHORITY-CAS','source-refresh-phase');}else if(!allowed[m.phase]?.includes(observed.phase))fail('SDC-AUTHORITY-CAS','invalid-member-transition');return retiredRegistryDescriptorGuard(repo,m.association,()=>{const next={...m,...observed,revision:generation(m.revision+1),updatedAt:new Date().toISOString()},priorRecord=state.rows[index].record,memberRef=publish(repo,memberPath(next),next,row.ref);let refs;try{refs=updateMembership(repo,state,index,next,memberRef);}catch(error){if(state.rows[index].record===priorRecord)try{publish(repo,memberPath(m),m,memberRef);}catch{/* leave CAS fault */}throw error;}stage('after-owner-effects-readback',next,memberRef);return freeze(refs);});}

/** C30I-S6: the member of an operation whose owner has ended, read WITHOUT the strict reconcile (the very check a half-way operation fails, so
 * `recoverSessionAuthorityMember` cannot serve it). The caller has proven the owner gone; the handle then advances and releases the member through the
 * ordinary `advanceSessionAuthorityMember` and `releaseSessionAuthorityMember`, with their own checks. null when the binding has no unreleased member. */
export function recoverAbandonedSessionAuthorityMember({boundary:token,producerPort,operationHandle,bindingSha256}){
  const repo=boundary(token);retiredRegistryAdmission(repo,'recover-abandoned');
  const {pairs,index}=selectPort(repo,token,producerPort);sha(bindingSha256);
  const rows=stateRead(repo,pairs,{reconcile:false}).rows[index].members.filter(m=>m.value.bindingSha256===bindingSha256&&m.value.phase!=='released');
  if(rows.length>1)fail('SDC-AUTHORITY-CAS','abandoned-member-ambiguous');
  if(!rows.length)return null;
  const m=rows[0].value,memberHandle=Object.freeze({});
  memberBrands.set(memberHandle,{repositorySha256:repoDigest(repo),producerPort,operationHandle,memberId:m.memberId,memberGeneration:m.memberGeneration});
  return freeze({memberHandle,memberRef:rows[0].ref});
}

export function releaseSessionAuthorityMember({boundary:token,producerPort,memberHandle,expectedMemberRef,terminalHandle}){const repo=boundary(token);retiredRegistryAdmission(repo,'release-terminal');const {pairs,index}=selectPort(repo,token,producerPort);const state=stateRead(repo,pairs,{reconcile:false});const {row}=memberFor(repo,producerPort,memberHandle,expectedMemberRef,state,index);const m=row.value;if(m.phase!=='terminal-observed')fail('SDC-AUTHORITY-HELD','terminal-not-observed');const observed=producerPort.observeTerminal(terminalHandle);exact(observed,['terminal','sourceFacts'],'terminal');const value={schema:schema('release'),repositorySha256:repoDigest(repo),producerId:m.producerId,memberId:m.memberId,memberGeneration:m.memberGeneration,memberPreimageSha256:row.ref.sha256,bindingSha256:m.bindingSha256,...observed,createdAt:new Date().toISOString()};validateRelease(value,repo,m,pairs[index].participant);stage('after-terminal-readback-before-release',m,row.ref);const path=releasePath(m);let releaseRef;if(existsSync(safePath(repo,path))){const prior=readRecord(repo,path);validateRelease(prior.value,repo,m,pairs[index].participant);if(prior.value.memberPreimageSha256!==row.ref.sha256||prior.value.terminal!==observed.terminal||!equal(prior.value.sourceFacts,observed.sourceFacts))fail('SDC-AUTHORITY-CAS','release-prefix-changed');releaseRef=prior.ref;}else releaseRef=publish(repo,path,value);stage('after-release-published-before-member-update',m,row.ref,releaseRef);const next={...m,phase:'released',revision:generation(m.revision+1),updatedAt:new Date().toISOString(),releaseRef},priorRecord=state.rows[index].record,memberRef=publish(repo,memberPath(next),next,row.ref);let refs;try{refs=updateMembership(repo,state,index,next,memberRef);}catch(error){if(state.rows[index].record===priorRecord)try{publish(repo,memberPath(m),m,memberRef);}catch{/* leave CAS fault */}throw error;}stage('after-member-release-published',next,memberRef,releaseRef);
  // C19I-W238: a release is when a member becomes settled, so the walked registry is trimmed here, with the state already in memory.
  // The release is already published: whatever the prune meets (marker, a move, the producer publication) is its own problem, never the release's. The next release (or the explicit prune verb) retries it.
  if(!retiredRegistryScopes.getStore())try{pruneSettledMembers(repo,state,index,SESSION_AUTHORITY_SETTLED_MEMBERS_KEPT,true);}catch{/* retried by the next release */}
  return freeze({releaseRef,...refs,...(state.catalogue.ref!==refs.catalogueRef?{producerRef:state.rows[index].record.ref,catalogueRef:state.catalogue.ref}:{})});}

export function releaseLostSessionAuthorityMember({boundary:token,producerId,target:requested}){const repo=boundary(token);retiredRegistryAdmission(repo,'release-lost-binding');if(!requested||typeof requested!=='object'||typeof requested.sessionId!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(requested.sessionId)||requested.sessionId.includes('..'))fail('SDC-AUTHORITY-CAS','lost-member-target');sha(requested.descriptorSha256);const pairs=boundaryPorts(token),index=pairs.findIndex(p=>p.participant.producerId===producerId);if(index<0)fail('SDC-AUTHORITY-UNAVAILABLE','lost-member-producer');if(existsSync(safePath(repo,'agent-pipeline/session-descriptors/active/'+requested.sessionId+'.json')))fail('SDC-DESCRIPTOR-CAS','lost-member-descriptor-live');const state=stateRead(repo,pairs,{reconcile:false}),row=state.rows[index];const found=row.members.filter(x=>x.value.association.state==='bound'&&x.value.association.target.sessionId===requested.sessionId&&x.value.association.target.descriptorSha256===requested.descriptorSha256&&HEAL_IN_FLIGHT.has(x.value.phase));if(!found.length)return freeze({status:'none'});if(found.length>1){const error=new Error('lost-binding-members-ambiguous');error.name='SessionAuthorityError';error.code='SDC-AUTHORITY-CAS';error.reason='lost-binding-members-ambiguous';error.repair=found.length+' in-flight '+producerId+' members name session '+requested.sessionId+': run node '+REPAIR_SCRIPT+' inspect --root '+repo.primaryRoot+', cancel the reservations that no longer run, then rerun the recovery';throw error;}const member=found[0],m=member.value;const facts=memberships(row.port.reconcile({producerRecord:freeze(structuredClone(row.record.value)),memberRecords:freeze(row.members.map(x=>x.value)),releaseRecords:freeze(row.members.filter(x=>x.release).map(x=>x.release.value))}),row.participant).flatMap(x=>x.sourceFacts);const value={schema:schema('release'),repositorySha256:repoDigest(repo),producerId:m.producerId,memberId:m.memberId,memberGeneration:m.memberGeneration,memberPreimageSha256:member.ref.sha256,bindingSha256:m.bindingSha256,terminal:'lost-binding-recovered',sourceFacts:facts,createdAt:new Date().toISOString()};validateRelease(value,repo,m,row.participant);const releaseRef=publish(repo,releasePath(m),value),next={...m,phase:'released',revision:generation(m.revision+1),updatedAt:new Date().toISOString(),releaseRef},priorRecord=state.rows[index].record,memberRef=publish(repo,memberPath(next),next,member.ref);try{updateMembership(repo,state,index,next,memberRef);}catch(error){if(state.rows[index].record===priorRecord){try{publish(repo,memberPath(m),m,memberRef);}catch{/* leave CAS fault */}retainUnindexed(repo,row,[releasePath(m)],error);}throw error;}return freeze({status:'released',releaseRef,memberRef});}

/** C67-TN2 (toil T37): the member-level retire for an armed or running native-goldfish member whose dispatch the caller has proven settled (its reservation
 * integrated or cancelled). `pruneSettledMembers` drops only `released` members and no repair un-armed one, so the only exit was the whole-registry move-aside.
 * Under the held boundary, exactly the members named by id AND binding digest are released (the registry's own producer reconcile still decides: a member whose
 * pending state is still active is refused and kept); every other member is untouched. Nothing is deleted: the prior member records are written to a retained aside
 * (`<stamp>-<hex>-settled-members/retire.json`) BEFORE the first release. The registry file format is unchanged. */
export function retireSettledSessionAuthorityMembers({boundary:token,producerId,members:requested,reason}){
  const repo=boundary(token);retiredRegistryAdmission(repo,'retire-settled-members');
  if(!PRUNED_PRODUCERS.includes(producerId))fail('SDC-AUTHORITY-CAS','settled-members-producer');
  if(typeof reason!=='string'||!reason.trim()||reason.length>500||/[\u0000-\u001f\u007f]/u.test(reason))fail('SDC-AUTHORITY-UNAVAILABLE','retire-settled-reason');
  if(!Array.isArray(requested)||requested.length>256)fail('SDC-AUTHORITY-CAS','settled-members-request');
  for(const r of requested){if(!r||typeof r.memberId!=='string'||!/^[A-Za-z0-9._-]{1,128}$/u.test(r.memberId)||!['completed','cancelled',undefined].includes(r.terminal))fail('SDC-AUTHORITY-CAS','settled-members-request');sha(r.bindingSha256);}
  const pairs=boundaryPorts(token),index=pairs.findIndex(p=>p.participant.producerId===producerId);if(index<0)fail('SDC-AUTHORITY-UNAVAILABLE','settled-members-producer');
  const state=stateRead(repo,pairs,{reconcile:false}),retired=[],kept=[];
  const found=[];
  for(const r of requested){
    const member=state.rows[index].members.find(x=>x.value.memberId===r.memberId&&x.value.bindingSha256===r.bindingSha256&&x.value.association.state==='bound'&&HEAL_IN_FLIGHT.has(x.value.phase));
    if(member&&!found.some(f=>f.member===member))found.push({member,terminal:r.terminal??'completed'});else kept.push({memberId:r.memberId,reason:'no armed or running bound member with that id and binding'});
  }
  if(!found.length)return freeze({status:'none',retired:[],kept,aside:null});
  const aside=`agent-pipeline/session-authority-abandoned/${new Date().toISOString().replace(/[^0-9]/g,'')}-${randomBytes(4).toString('hex')}-settled-members`;
  privateDirectories(repo,`${aside}/marker`);
  writeFileSync(safePath(repo,`${aside}/retire.json`),canonical({schema:'pipeline.session-authority-settled-members-retire.v1',producerId,reason:reason.trim(),candidates:found.map(f=>({memberId:f.member.value.memberId,memberGeneration:f.member.value.memberGeneration,memberSha256:f.member.ref.sha256,priorMember:f.member.value})),retiredAt:new Date().toISOString()}),{mode:0o600,flag:'wx'});
  for(const {member,terminal} of found){
    const m=member.value,priorRecord=state.rows[index].record;
    const value={schema:schema('release'),repositorySha256:repoDigest(repo),producerId:m.producerId,memberId:m.memberId,memberGeneration:m.memberGeneration,memberPreimageSha256:member.ref.sha256,bindingSha256:m.bindingSha256,terminal,sourceFacts:m.sourceFacts,createdAt:new Date().toISOString()};
    validateRelease(value,repo,m,pairs[index].participant);
    const releaseRef=publish(repo,releasePath(m),value),next={...m,phase:'released',revision:generation(m.revision+1),updatedAt:new Date().toISOString(),releaseRef},memberRef=publish(repo,memberPath(next),next,member.ref);
    try{updateMembership(repo,state,index,next,memberRef);}
    catch(error){
      // A producer that refuses the smaller in-flight set (its pending state is still active) leaves the registry as it was: the member stays, named with the reason.
      if(state.rows[index].record!==priorRecord)throw error;
      try{publish(repo,memberPath(m),m,memberRef);}catch{/* leave CAS fault */}
      const row=state.rows[index],current=row.members.find(x=>x.value.memberId===m.memberId&&x.value.memberGeneration===m.memberGeneration);
      if(current)row.members.splice(row.members.indexOf(current),1,member);
      retainUnindexed(repo,row,[releasePath(m)],error);
      kept.push({memberId:m.memberId,reason:String(error?.reason??error?.message??'producer refused the release').slice(0,240)});continue;
    }
    retired.push({memberId:m.memberId,phase:m.phase,terminal});
  }
  return freeze({status:retired.length?'retired':'none',retired,kept,aside});
}

export function readSessionAuthoritySnapshot({repository:input,target:requested},ports){try{const repo=repository(input),t=target(requested),pairs=portsFor(repo,ports);const state=stateRead(repo,pairs);const certificates=state.rows.map(row=>{const c=row.certificates.find(c=>equal(c.value.target,t));if(!c||c.value.projectionSha256!==digest(projection(row,t,state.catalogue.value.participantSetSha256)))fail('SDC-AUTHORITY-CAS',`${row.participant.producerId}:stale-target-certificate`);return c;});const entries=KINDS.map(kind=>{const indexes=state.rows.map((row,i)=>row.participant.kinds.includes(kind)?i:-1).filter(i=>i>=0);const certificateRefs=sortedRefs(indexes.map(i=>certificates[i].ref)),relevantMemberRefs=sortedRefs(indexes.flatMap(i=>certificates[i].value.memberRefs)),releaseRefs=sortedRefs(indexes.flatMap(i=>certificates[i].value.releaseRefs)),scopeFacts=indexes.flatMap(i=>certificates[i].value.scopeFacts);const held=relevantMemberRefs.length>0||scopeFacts.some(f=>/lock/.test(f.namespaceId));const assurances=pairs.map(p=>p.port.readAssurance());if(assurances.some(a=>!['physical-readback','controlled-unit-method'].includes(a)))fail('SDC-AUTHORITY-UNAVAILABLE','source-assurance-unavailable');const assurance=assurances.includes('controlled-unit-method')?'controlled-unit-method':'physical-readback';return {kind,status:held?'held':releaseRefs.length?'cleared':'absent',producer:`session-authority-registry:${kind}`,sourceRefs:sortedRefs([...certificateRefs,...relevantMemberRefs,...releaseRefs]),bindingSha256:digest({target:t,certificateRefs,relevantMemberRefs,releaseRefs,scopeFacts}),assurance};});return freeze({status:'observed',catalogueRef:state.catalogue.ref,producerRefs:state.rows.map(row=>row.record.ref),entries,authoritySha256:digest(entries)});}catch{return unavailable('session-authority-registry','complete-physical-inventory-unavailable');}}

/** Read-only owner join: validates the existing exact reservation; never mints or advances a member. */
export function inspectSourceOwnedSessionAuthorityMember(input) {
  exact(input,['boundary','producerPort','memberHandle','operationHandle','expectedMemberRef'],'member-inspection');
  const {boundary:token,producerPort,memberHandle,operationHandle,expectedMemberRef}=input;
  const repo=boundary(token);
  const {pairs,index}=selectPort(repo,token,producerPort);
  const state=stateRead(repo,pairs);
  const {row,brand}=memberFor(repo,producerPort,memberHandle,expectedMemberRef,state,index);
  if(brand.operationHandle!==operationHandle)fail('SDC-AUTHORITY-CAS','operation-handle-changed');
  const m=row.value;
  if(m.phase==='released')fail('SDC-AUTHORITY-CAS','member-already-released');
  const observed=operation(producerPort,operationHandle,pairs[index].participant);
  if(!equal(observed,{association:m.association,kinds:m.kinds,phase:m.phase,bindingSha256:m.bindingSha256,sourceFacts:m.sourceFacts}))fail('SDC-AUTHORITY-CAS','inspection-owner-binding');
  return retiredRegistryDescriptorGuard(repo,m.association,()=>{
    // Reopen the current reference inside the existing descriptor lock too.
    const current=readRef(repo,row.ref);
    if(!equal(current.value,m))fail('SDC-AUTHORITY-CAS','inspection-member-drift');
    return freeze({memberRef:row.ref,producerRef:state.rows[index].record.ref,catalogueRef:state.catalogue.ref,
      association:structuredClone(m.association),kinds:[...m.kinds],phase:m.phase,
      bindingSha256:m.bindingSha256,memberId:m.memberId,memberGeneration:m.memberGeneration});
  });
}

function planningFacts(values,p) {
  sourceFacts(values,p.namespaceIds);
  const sorted=[...values].sort((a,b)=>a.namespaceId.localeCompare(b.namespaceId)||a.pathSha256.localeCompare(b.pathSha256));
  if(new Set(sorted.map(f=>f.namespaceId+'/'+f.pathSha256)).size!==sorted.length)fail('SDC-AUTHORITY-CAS','planning-duplicate-source');
  return sorted;
}

/** HGO-owned non-arming publications only; no caller callback or rebase authority. */
export function executeSourceOwnedSessionAuthorityPlanning(input) {
  exact(input,['boundary','producerPort','planningHandle'],'planning-input');
  const {boundary:token,producerPort,planningHandle}=input,repo=boundary(token);retiredRegistryAdmission(repo,'planning');
  const {pairs,index}=selectPort(repo,token,producerPort);
  if(pairs[index].participant.producerId!=='human-guard-override')fail('SDC-AUTHORITY-UNAVAILABLE','planning-owner-not-hgo');
  for(const method of ['observePlanningOperation','executePlanningOperation','observePlanningTerminal'])if(typeof producerPort[method]!=='function')fail('SDC-AUTHORITY-UNAVAILABLE','planning-owner-method-missing');
  // Complete physical closure and all12 actual source baselines before effects.
  // C19I-W238 O9: the strict stateRead above already reconciles all 12 producers against their recorded baselines, and a refusal can only
  // have written inside the override producer's own namespace, so the baselines compared before and after are that producer's alone. The
  // catalogue and every producer record reference (below), every retained member and the closure are still compared for all 12.
  const state=stateRead(repo,pairs),row=state.rows[index],p=row.participant,before=planningBaseline(row);
  if(!equal(before.memberships,row.record.value.baseline))fail('SDC-AUTHORITY-CAS','planning-preexisting-drift');
  const plan=producerPort.observePlanningOperation(planningHandle);
  exact(plan,['entry','inputSha256','allowedNamespaces','allowedPathSha256s','sourceFacts'],'planning-operation');
  const allowedByEntry={'record-denial':['requests','audit','command-offers'],'plan-override':['plans'],'refreeze-plan':['plans','audit'],'sweep-requests':['requests','audit']};
  const allowed=allowedByEntry[plan.entry];
  if(!allowed)fail('SDC-AUTHORITY-UNAVAILABLE','planning-entry');
  sha(plan.inputSha256);
  if(!Array.isArray(plan.allowedNamespaces)||new Set(plan.allowedNamespaces).size!==plan.allowedNamespaces.length||plan.allowedNamespaces.some(ns=>!allowed.includes(ns)))fail('SDC-AUTHORITY-UNAVAILABLE','planning-namespace-scope');
  if(!Array.isArray(plan.allowedPathSha256s)||plan.allowedPathSha256s.length>64||new Set(plan.allowedPathSha256s).size!==plan.allowedPathSha256s.length)fail('SDC-AUTHORITY-UNAVAILABLE','planning-path-scope');
  plan.allowedPathSha256s.forEach(sha);
  const beforeFacts=planningFacts(before.memberships.flatMap(v=>v.sourceFacts),p);
  if(!equal(planningFacts(plan.sourceFacts,p),beforeFacts))fail('SDC-AUTHORITY-CAS','planning-source-preimage');
  // The source-owned handle executes exactly its original validated writer.
  // Any throw retains the prefix and old baseline; it is never auto-certified.
  const result=producerPort.executePlanningOperation(planningHandle);
  if(result&&typeof result.then==='function')fail('SDC-AUTHORITY-UNAVAILABLE','planning-asynchronous-writer');
  const terminal=producerPort.observePlanningTerminal(planningHandle);
  exact(terminal,['entry','inputSha256','sourceFacts','journalRefs','result'],'planning-terminal');
  if(terminal.entry!==plan.entry||terminal.inputSha256!==plan.inputSha256
    ||!(Object.is(terminal.result,result)||(result!==undefined&&terminal.result!==undefined&&equal(terminal.result,result))))fail('SDC-AUTHORITY-CAS','planning-terminal-binding');
  const afterState=stateRead(repo,pairs,{reconcile:false});
  if(!equal(afterState.catalogue.ref,state.catalogue.ref)||afterState.rows.some((r,i)=>!equal(r.record.ref,state.rows[i].record.ref)))fail('SDC-AUTHORITY-CAS','planning-registry-effects');
  const after=planningBaseline(afterState.rows[index]);
  if(!equal(after.legacy,before.legacy))fail('SDC-AUTHORITY-CAS','planning-authority-operation-effects');
  for(let i=0;i<state.rows.length;i++){
    // All retained authority members still have their original source facts;
    // producer reconcile accounts for them without inventing new generations.
    for(const member of state.rows[i].members)if(member.value.phase!=='released'){
      const matching=afterState.rows[i].members.find(m=>equal(m.ref,member.ref));
      if(!matching||!equal(matching.value,member.value))fail('SDC-AUTHORITY-CAS','planning-member-effects');
    }
  }
  for(const m of before.memberships){const observed=after.memberships.find(v=>v.namespaceId===m.namespaceId);if(!observed||observed.rootSha256!==m.rootSha256)fail('SDC-AUTHORITY-CAS','planning-namespace-root-drift');}
  const afterFacts=planningFacts(after.memberships.flatMap(v=>v.sourceFacts),p);
  if(!equal(planningFacts(terminal.sourceFacts,p),afterFacts))fail('SDC-AUTHORITY-CAS','planning-postread-disagreement');
  for(const member of row.members)if(member.value.phase!=='released')for(const fact of member.value.sourceFacts){
    const original=beforeFacts.find(f=>f.namespaceId===fact.namespaceId&&f.pathSha256===fact.pathSha256);
    const current=afterFacts.find(f=>f.namespaceId===fact.namespaceId&&f.pathSha256===fact.pathSha256);
    if(!original||!equal(original,fact)||!current||!equal(current,fact))fail('SDC-AUTHORITY-CAS','planning-retained-member-source-effects');
  }
  const permitted=f=>plan.allowedNamespaces.includes(f.namespaceId)&&plan.allowedPathSha256s.includes(f.pathSha256);
  if(!equal(beforeFacts.filter(f=>!permitted(f)),afterFacts.filter(f=>!permitted(f))))fail('SDC-AUTHORITY-CAS','planning-unintended-hgo-effects');
  if(!Array.isArray(terminal.journalRefs)||terminal.journalRefs.length===0||terminal.journalRefs.length>64)fail('SDC-AUTHORITY-UNAVAILABLE','planning-journal-bound');
  const seen=new Set();
  for(const journal of terminal.journalRefs){
    ref(journal);
    if(seen.has(journal.path)||!journal.path.startsWith('.git/agent-pipeline/human-guard-overrides/'))fail('SDC-PRIVATE-PATH','planning-journal-scope');seen.add(journal.path);
    const pathDigest=hash(journal.path.slice(5));
    const fact=afterFacts.find(f=>f.pathSha256===pathDigest&&permitted(f));
    if(!fact||fact.sha256!==journal.sha256||fact.size!==journal.size)fail('SDC-AUTHORITY-CAS','planning-journal-source');
    if(!equal(readRaw(repo,journal.path.slice(5)).ref,journal))fail('SDC-AUTHORITY-CAS','planning-journal-preimage');
  }
  // Reobserve all physical inventories after journal reads and before CAS.
  if(!equal(planningBaseline(afterState.rows[index]),after))fail('SDC-AUTHORITY-CAS','planning-final-source-drift');
  saveProducer(repo,state,index,{...row.record.value,baseline:after.memberships,lastTransitionSha256:digest({entry:plan.entry,inputSha256:plan.inputSha256,journalRefs:terminal.journalRefs,beforeSha256:digest(before.memberships),afterSha256:digest(after.memberships)})});
  refreshCertificates(repo,state);
  return result;
}

// Shared-State publication is a source-owned transaction, never a caller rebase.
export const stateWriteRefreshTickets = new WeakMap();

export const stateWriteEntries = new Set(['state.set-feature','state.cancel-submitted-plan','state.cancel-mixed-plan-state','state.reopen-design','state.seal-plan-approval','state.set-gate-estimate','state.revoke-plan','state.set-phase-no-calibration','state.set-phase-with-calibration']);

export const stateIncidenceNamespaces = {'onboarding-continuity':'selected-state','state-push-challenge':'selected-state-push-challenge'};

/** Native return linkage reads the original reservation while its actual
 * observation has been published but has not yet advanced the namespace. Only
 * an owned native operation can use this join; all member Source facts still
 * match the exact authenticated registry record. It grants no mutation. */
export function inspectSourceOwnedNativeDispatchPendingRecord(input) {
  exact(input,['boundary','producerPort','operationHandle'],'native-pending-inspection');
  const repo=boundary(input.boundary),{pairs,index}=selectPort(repo,input.boundary,input.producerPort);
  if(pairs[index].participant.producerId!=='native-goldfish')fail('SDC-AUTHORITY-CAS','native-pending-producer');
  const state=stateRead(repo,pairs,{reconcile:false}),observed=operation(input.producerPort,input.operationHandle,pairs[index].participant);
  const members=state.rows[index].members.filter(row=>row.value.bindingSha256===observed.bindingSha256);
  if(members.length!==1)fail('SDC-AUTHORITY-CAS','native-pending-member');
  const row=members[0],member=row.value;
  if(!equal(member.association,observed.association)||!equal(member.kinds,observed.kinds)||!equal(member.sourceFacts,observed.sourceFacts)
    ||member.phase!==observed.phase&&!(member.phase==='released'&&observed.phase==='terminal-observed'))fail('SDC-AUTHORITY-CAS','native-pending-operation-drift');
  return freeze({memberRef:row.ref,record:structuredClone(member)});
}

export function inspectSourceOwnedSessionAuthorityProducerRecord(input) {
  exact(input,['boundary','producerPort'],'producer-record-inspection');
  const repo=boundary(input.boundary),{pairs,index}=selectPort(repo,input.boundary,input.producerPort);
  const current=stateRead(repo,pairs);
  return freeze({producerRef:current.rows[index].record.ref,catalogueRef:current.catalogue.ref,record:structuredClone(current.rows[index].record.value)});
}

export function inspectSourceOwnedSessionAuthorityMemberRecord(input) {
  exact(input,['boundary','producerPort','memberRef'],'member-record-inspection');
  const repo=boundary(input.boundary),{pairs,index}=selectPort(repo,input.boundary,input.producerPort);
  ref(input.memberRef);
  const current=stateRead(repo,pairs),member=current.rows[index].members.find(m=>equal(m.ref,input.memberRef));
  if(!member)fail('SDC-AUTHORITY-CAS','member-record-not-current');
  return freeze({memberRef:member.ref,producerRef:current.rows[index].record.ref,catalogueRef:current.catalogue.ref,record:structuredClone(member.value),releaseRef:member.release?.ref??null,releaseRecord:member.release?structuredClone(member.release.value):null});
}

// D182: the same read-only inspection for many members from ONE state read. inspectSourceOwnedSessionAuthorityMemberRecord reads
// (and reconciles) the whole registry per call, so walking 25 members cost 25 reads; this returns the identical rows, in the
// order of memberRefs, from a single read, and refuses a ref that is not current exactly as the single form does.
export function inspectSourceOwnedSessionAuthorityMemberRecords(input) {
  exact(input,['boundary','producerPort','memberRefs'],'member-records-inspection');
  if(!Array.isArray(input.memberRefs))fail('SDC-AUTHORITY-CAS','member-records-refs');
  const repo=boundary(input.boundary),{pairs,index}=selectPort(repo,input.boundary,input.producerPort);
  input.memberRefs.forEach(memberRef=>ref(memberRef));
  const current=stateRead(repo,pairs),members=current.rows[index].members;
  return freeze(input.memberRefs.map(memberRef=>{
    const member=members.find(m=>equal(m.ref,memberRef));
    if(!member)fail('SDC-AUTHORITY-CAS','member-record-not-current');
    return freeze({memberRef:member.ref,producerRef:current.rows[index].record.ref,catalogueRef:current.catalogue.ref,record:structuredClone(member.value),releaseRef:member.release?.ref??null,releaseRecord:member.release?structuredClone(member.release.value):null});
  }));
}

export function inspectSourceOwnedSessionAuthorityStateRefresh(input) {
  exact(input,['boundary','producerPort','stateWriteHandle','ownerWitness'],'state-refresh-inspection');
  const repo=boundary(input.boundary),ticket=stateWriteRefreshTickets.get(input.ownerWitness);
  if(!ticket||ticket.token!==input.boundary||ticket.port!==input.producerPort||ticket.handle!==input.stateWriteHandle||ticket.repositorySha256!==repoDigest(repo))fail('SDC-AUTHORITY-CAS','unowned-state-refresh-ticket');
  // Mid-transaction reconciliation is deferred until every owning port has
  // received its own ticket; records and complete physical closure still read.
  const current=stateRead(repo,ticket.pairs,{reconcile:false}),row=current.rows[ticket.index];
  if(!equal(current.catalogue.ref,ticket.catalogueRef)||!equal(row.record.ref,ticket.producerRef))fail('SDC-AUTHORITY-CAS','state-refresh-ticket-drift');
  for(const item of ticket.members)if(!row.members.some(m=>equal(m.ref,item.memberRef)&&m.value.memberId===item.memberId&&m.value.memberGeneration===item.memberGeneration))fail('SDC-AUTHORITY-CAS','state-refresh-member-drift');
  return freeze({producerRef:row.record.ref,catalogueRef:current.catalogue.ref,members:structuredClone(ticket.members)});
}

export const retiredRegistryScopes=new AsyncLocalStorage();

export function retiredRegistryObservation(repo){
  const observed=inspectSourceOwnedRetiredOwnerTerminalContext({repository:repo});
  if(observed.status!=='terminal-observed')return null;
  exact(observed,['status','descriptorHandle','requesterHandle','currentInvocationHandle','runtimePort','sourceRef','bindingRef','invocationBindingSha256','controllerIdentity','assurance','currentRequester','closure'],'retired-requester-observation');
  const c=observed.closure;exact(c,['status','target','descriptorRef','archiveRef','proofRef','closureRef','repository','assurance'],'retired-closure');
  if(c.status!=='closed'||c.assurance!=='physical-owner-retirement'||!equal(c.repository,repo))fail('SDC-DESCRIPTOR-CAS','retired-closure-binding');
  target(c.target);exact(observed.currentRequester,['sessionId','descriptorSha256','ownerNonceSha256','transportRef','assurance'],'retired-current-requester');
  ref(c.descriptorRef);
  const {transportRef,assurance,...requesterTarget}=observed.currentRequester;
  if(!equal(requesterTarget,c.target)||!equal(transportRef,observed.bindingRef)||assurance!==observed.assurance)fail('SDC-REQUESTER-UNAVAILABLE','retired-requester-target');
  for(const r of [observed.sourceRef,observed.bindingRef,c.archiveRef,c.proofRef,c.closureRef]){ref(r);if(!equal(readRaw(repo,r.path.slice(5)).ref,r))fail('SDC-AUTHORITY-CAS','retired-physical-source-ref');}
  const archive=readRaw(repo,c.archiveRef.path.slice(5));
  const d=JSON.parse(archive.bytes);
  if(archive.ref.sha256!==c.target.descriptorSha256||c.descriptorRef.sha256!==c.target.descriptorSha256||typeof d.ownerNonce!=='string'||hash(d.ownerNonce)!==c.target.ownerNonceSha256
    ||existsSync(safePath(repo,`agent-pipeline/session-descriptors/active/${c.target.sessionId}.json`)))fail('SDC-DESCRIPTOR-CAS','retired-archive-target');
  return observed;
}

export function retiredRegistryAdmission(repo,entry){
  const observed=retiredRegistryObservation(repo);if(observed===null)return;
  const scope=retiredRegistryScopes.getStore();
  if(!scope||scope.entry!==entry||!equal(scope.repository,repo)||!equal(scope.target,observed.closure.target)
    ||scope.requesterHandle!==observed.requesterHandle||scope.currentInvocationHandle!==observed.currentInvocationHandle)fail('SDC-AUTHORITY-HELD','retired-terminal-entry-only');
  if(scope.admitted===true)fail('SDC-AUTHORITY-HELD','retired-reentrant-write');scope.admitted=true;
}

export function retiredRegistryDescriptorGuard(repo,associationValue,callback){
  const scope=retiredRegistryScopes.getStore();if(!scope)return descriptorGuard(repo,associationValue,callback);
  if(associationValue.state!=='bound'||!equal(associationValue.target,scope.target))fail('SDC-DESCRIPTOR-CAS','retired-member-target');
  const perform=()=>{
    const before=retiredRegistryObservation(repo);if(!before||before.requesterHandle!==scope.requesterHandle)fail('SDC-DESCRIPTOR-CAS','retired-owner-expired');
    const result=callback();if(result&&typeof result.then==='function')fail('SDC-AUTHORITY-HELD','retired-asynchronous-operation');
    const after=retiredRegistryObservation(repo);if(!after||!equal(before.closure,after.closure)||before.currentInvocationHandle!==after.currentInvocationHandle)fail('SDC-DESCRIPTOR-CAS','retired-closure-postimage');return result;
  };
  if(scope.closureLocked===true)return perform();
  return withOwnedSessionDescriptorClosureLock({repository:repo,target:scope.target},()=>{
    scope.closureLocked=true;try{return perform();}finally{scope.closureLocked=false;}
  });
}
