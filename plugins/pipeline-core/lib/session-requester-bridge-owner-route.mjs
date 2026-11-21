// SPDX-License-Identifier: SUL-1.0
// Guard module "session-requester-bridge-owner-route" (layer 2), split out of session-requester-bridge.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { randomBytes } from "node:crypto";
import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { startSessionDescriptor } from "./worktree-lifecycle.mjs";
import * as retiredDescriptorOwner from "./worktree-lifecycle.mjs";
import * as continuityVerificationIssuer from "./onboarding-continuity.mjs";
import { observeNativeWindowsProcess, sameNativeWindowsProcess } from "./windows-native-process-observer.mjs";
import { parseStrictJson } from "./governance-event.mjs";
import { derivePlanLifecycle as deriveApprovedControllerPlanLifecycle } from "./plan-spec-state-v2.mjs";
import { readAcceptedDeliveryContract as readApprovedControllerAcceptedContract } from "./pipeline-state-accepted-contract-core.mjs";
import { COORDINATOR_PHASES as ownerRouteCoordinatorPhases, readCloseCoordinator as readOwnerRouteCloseCoordinator } from "./publication-close-journal-core.mjs";
import { ID, MAX, active, bindSourceOwnedRequesterInvocation, createSourceOwnedDescriptorHandle, digest, ensureNamespace, hash, invocations, observePosixProcess, opaque, osvExact, osvFail, osvObservedProcess, osvSame, osvSameProcess, osvWindowsBoundary, osvWindowsRead, ports, publish, readPrivate, repository, repositoryHash, requesters, runtimePortFor, sameProcess, sameRepository, withSourceOwnedAuthorityContext } from "./session-requester-bridge-core.mjs";
import { osvPhysical, osvPhysicalRef, osvProgram, ownerRouteExpectedArgv, ownerRouteRootArgumentMatches } from "./session-requester-bridge-continuity.mjs";

// Initial approved Controller custody is a Source event, never a portable grant.
const approvedControllerRuntimes=new Map();

function approvedControllerCourse(rootDir,currentStatePath=null){
  let observed;
  if(currentStatePath===null)observed=continuityVerificationIssuer.observeSessionCleanupState(rootDir);
  else{
    // The existing I03 bind owns a temporary private-binding/State publication
    // interval. Recheck real approval bytes here; I03 retains its own private
    // tuple/member CAS, rather than recursively inspecting that interval.
    const before=osvPhysicalRef(currentStatePath),bytes=readFileSync(currentStatePath);
    if(hash(bytes)!==before.sha256)osvFail('OSV-INPUT-DRIFT');
    osvSame(before,osvPhysicalRef(currentStatePath));
    observed={path:currentStatePath,state:parseStrictJson(bytes),stateSha256:before.sha256};
  }
  const state=observed.state;
  if((currentStatePath===null&&(!observed.neutral||observed.mode!=='active'||observed.orphanBinding))||state?.schema!=='pipeline.state.v0'||state?.planApproved!==true
    ||!state.activeFeature||typeof state.activeFeature.id!=='string')osvFail('OSV-COURSE-UNAVAILABLE');
  const submission=state.planSubmission;
  if(!submission||typeof submission.planPath!=='string'||typeof submission.specPath!=='string')osvFail('OSV-COURSE-UNAVAILABLE');
  const paths=[submission.planPath,submission.specPath];
  const refs=paths.map(path=>{if(typeof path!=='string'||isAbsolute(path)||path.includes('\\')||path.split('/').some(p=>!p||p==='.'||p==='..'))osvFail('OSV-COURSE-UNAVAILABLE');return osvPhysicalRef(resolve(rootDir,path));});
  const lifecycle=deriveApprovedControllerPlanLifecycle(state,{planSha256:refs[0].sha256,specSha256:refs[1].sha256});
  if(!lifecycle.ok||lifecycle.approvalCurrent!==true||!['approved','implementing'].includes(lifecycle.status))osvFail('OSV-COURSE-UNAVAILABLE');
  const accepted=state.planApproval?.acceptedContract;
  if(accepted){const read=readApprovedControllerAcceptedContract({dir:rootDir,envelopePath:accepted.path});
    if(!read.ok||read.envelopeSha256!==accepted.sha256)osvFail('OSV-COURSE-UNAVAILABLE');
    refs.push(osvPhysicalRef(resolve(rootDir,accepted.path)));}
  const selectedStateRef=osvPhysicalRef(observed.path);
  // Reobserve the real state reader after physical capture; no caller JSON is accepted.
  if(currentStatePath===null){const again=continuityVerificationIssuer.observeSessionCleanupState(rootDir);
    if(digest(again.state)!==digest(state)||again.path!==observed.path||again.revision!==observed.revision)osvFail('OSV-INPUT-DRIFT');}
  refs.forEach(osvPhysical);osvPhysical(selectedStateRef);
  return {observed,selectedStateRef,refs,course:{featureId:state.activeFeature.id,approvalSha256:digest({approval:state.planApproval,submission,revocation:state.planRevocation??null,refs})}};
}

function approvedControllerProgram(rootDir){
  const controller=osvObservedProcess(process.pid),program=osvProgram(controller);
  const module=fileURLToPath(new URL('../scripts/owning-verification-controller.mjs',import.meta.url));
  const args=process.argv.slice(2);
  const taskSource=process.platform==='win32'&&typeof args[5]==='string'?args[5].replaceAll('/','\\'):args[5];
  if(program.module.path!==module||program.cwd!==rootDir||args.length!==6||args[0]!=='--root'||!ownerRouteRootArgumentMatches({argument:args[1],root:rootDir})
    ||args[2]!=='--suite'||!ID.test(args[3])||args[4]!=='--task-source'||!isAbsolute(taskSource)||resolve(taskSource)!==taskSource)osvFail('OSV-OWNER-UNAVAILABLE');
  // The ordinary task-content input selects no authority; retain its genuine physical image.
  const taskSourceRef=osvPhysicalRef(taskSource);
  if(relative(rootDir,taskSource).startsWith('..'+sep)||relative(rootDir,taskSource)==='..'||isAbsolute(relative(rootDir,taskSource)))osvFail('OSV-OWNER-UNAVAILABLE');
  osvSame(program.argv,ownerRouteExpectedArgv({argv0:process.argv0,execArgv:process.execArgv,module,args,observedArgv:program.argv}));
  return {controller,program,taskSourceRef,suiteId:args[3]};
}

/** Fixed production entry only; no session/PID/origin/dependency issuer inputs. */
export function createSourceOwnedApprovedControllerRequesterRuntime(input){
  osvExact(input,['rootDir']);
  if(typeof input.rootDir!=='string'||!isAbsolute(input.rootDir)||resolve(input.rootDir)!==input.rootDir)osvFail('OSV-OWNER-UNAVAILABLE');
  const r=retiredDescriptorOwner.inspectSignedDescriptorCustodyRepository(input.rootDir);
  if(r.primaryRoot!==input.rootDir||approvedControllerRuntimes.has(repositoryHash(r)))osvFail('OSV-REPLAY');
  const capture=approvedControllerProgram(r.primaryRoot),approved=approvedControllerCourse(r.primaryRoot);
  if(approved.observed.sessionCleanup!==null)osvFail('OSV-OWNER-UNAVAILABLE');
  const key=repositoryHash(r),lifetime={live:true};approvedControllerRuntimes.set(key,lifetime);
  let runtimePort;
  try{
    // All checks precede the unchanged Source-owned descriptor producer.
    const started=startSessionDescriptor(r.primaryRoot,{sessionId:'controller-'+randomBytes(12).toString('hex')});
    const descriptorHandle=createSourceOwnedDescriptorHandle({repository:r,sessionId:started.sessionId,expectedDescriptorSha256:started.descriptorSha256,ownerNonceFile:null});
    const source={schema:'pipeline.approved-owning-controller-invocation.v1',repositorySha256:key,process:capture.controller,
      program:capture.program,taskSourceRef:capture.taskSourceRef,suiteId:capture.suiteId,course:approved.course,
      approvalRefs:approved.refs,initialStateRef:approved.selectedStateRef,assurance:'physical-readback',eventId:randomBytes(16).toString('hex')};
    const sourceRef=publish(r,join(ensureNamespace(r),'invocations','controller-'+randomBytes(12).toString('hex')+'.json'),source);
    runtimePort=runtimePortFor({repository:r,disposed:false,children:new Set()});
    const recheck=()=>{
      if(!lifetime.live)osvFail('OSV-OWNER-UNAVAILABLE');
      const freshProgram=approvedControllerProgram(r.primaryRoot),freshCourse=approvedControllerCourse(r.primaryRoot,approved.selectedStateRef.path);
      if(!osvSameProcess(capture.controller,freshProgram.controller))osvFail('OSV-OWNER-UNAVAILABLE');
      osvSame(capture.program,freshProgram.program);osvSame(capture.taskSourceRef,freshProgram.taskSourceRef);
      osvSame(approved.course,freshCourse.course);osvSame(approved.refs,freshCourse.refs);readPrivate(r,sourceRef);
    };
    const currentInvocationHandle=opaque(invocations,{repository:r,process:capture.controller,sourceRef,
      invocationBindingSha256:digest(source),producerId:'approved-owning-controller',assurance:'physical-readback',port:runtimePort,sourceOwnerRecheck:recheck});
    const bound=bindSourceOwnedRequesterInvocation({repository:r,descriptorHandle,currentInvocationHandle},runtimePort);
    return Object.freeze({descriptorHandle,currentInvocationHandle,runtimePort,...bound,
      sessionCleanup:Object.freeze({sessionId:started.sessionId,descriptorSha256:started.descriptorSha256}),
      expectedStateSha256:approved.selectedStateRef.sha256,expectedRevision:approved.observed.revision,
      run:callback=>withSourceOwnedAuthorityContext({requesterHandle:bound.requesterHandle,runtimePort},callback),
      dispose:async()=>{lifetime.live=false;const port=ports.get(runtimePort);port.disposed=true;
        // Expiry never releases descriptor/history or a still-held Registry member.
        return {status:[...port.children].some(child=>!child.closed)?'held':'closed',sourceRefs:[sourceRef,bound.bindingRef]};}});
  }catch(error){lifetime.live=false;if(runtimePort)ports.get(runtimePort).disposed=true;throw error;}
}

/** Read-only current-course facts for preflight; never an enrollment grant. */
export function inspectSourceOwnedApprovedControllerCourse(input){
  osvExact(input,['rootDir']);
  if(typeof input.rootDir!=='string'||!isAbsolute(input.rootDir)||resolve(input.rootDir)!==input.rootDir)osvFail('OSV-OWNER-UNAVAILABLE');
  const repository=retiredDescriptorOwner.inspectSignedDescriptorCustodyRepository(input.rootDir);
  if(repository.primaryRoot!==input.rootDir)osvFail('OSV-OWNER-UNAVAILABLE');
  const approved=approvedControllerCourse(repository.primaryRoot);
  if(approved.observed.sessionCleanup!==null)osvFail('OSV-OWNER-UNAVAILABLE');
  osvSame(repository,retiredDescriptorOwner.inspectSignedDescriptorCustodyRepository(input.rootDir));
  // These freshly observed values carry no private handle or mutation brand.
  const freeze=value=>{if(value&&typeof value==='object'){Object.values(value).forEach(freeze);Object.freeze(value);}return value;};
  return freeze({status:'current',repository,course:approved.course,selectedStateRef:approved.selectedStateRef,
    approvalRefs:approved.refs,expectedStateSha256:approved.selectedStateRef.sha256,
    expectedRevision:approved.observed.revision,sessionCleanup:null});
}

// ---- Continuity owner route (PO decision D231, option A, 2026-11-01) --------------------------------------------------
// A second fixed production issuer, mirroring the approved-controller precedent above. A plain-terminal process may own the
// State write of exactly six Close-route entries (C28 added the retire pair of a declined acceptance), in exactly one closed script, only AFTER the Close lifecycle has started.
// Owner identity is a FRESH per-invocation descriptor (controller-<random>): neither the host session nor the hook-observed
// owner (documented as unauthenticated). The issuer admits nothing else: it reads no caller JSON, takes no session/PID input.
const OWNER_ROUTE_ENTRIES=Object.freeze(['continuity-result-bootstrap-plan','continuity-result-bootstrap-apply','continuity-result-retire-plan','continuity-result-retire-apply','continuity-result-close-plan','continuity-result-close-apply']);

const OWNER_ROUTE_SCHEMA='pipeline.continuity-owner-route-invocation.v1';

const OWNER_ROUTE_PRODUCER='continuity-owner-route';

const ownerRouteRuntimes=new Map();

function ownerRouteRefuse(code,reason){const error=new Error(reason);error.name='SessionAuthorityError';error.code=code;error.reason=reason;throw error;}

const ownerRouteRefusal=error=>typeof error?.code==='string'&&error.code.startsWith('COR-');

/** The new bridge-side course predicate: reads the real selected State and the Close coordinator; admits nothing else. */
function ownerRouteCourse(rootDir,lifecycleId,currentStatePath=null){
  let observed;
  try{
    if(currentStatePath===null)observed=continuityVerificationIssuer.observeSessionCleanupState(rootDir);
    else{
      // Between bind and release the State legitimately carries the binding; recheck only real bytes, as the precedent does.
      const before=osvPhysicalRef(currentStatePath),bytes=readFileSync(currentStatePath);
      if(hash(bytes)!==before.sha256)ownerRouteRefuse('COR-STATE-UNAVAILABLE','the selected State changed while it was read');
      observed={path:currentStatePath,state:parseStrictJson(bytes),stateSha256:before.sha256};
    }
  }catch(error){if(ownerRouteRefusal(error))throw error;ownerRouteRefuse('COR-STATE-UNAVAILABLE','the selected State cannot be read ('+(error?.code??'unreadable')+')');}
  const state=observed.state;
  if(state?.schema!=='pipeline.state.v0'||!state.activeFeature||typeof state.activeFeature.id!=='string'||!state.continuity
    ||state.continuity.featureId!==state.activeFeature.id)ownerRouteRefuse('COR-STATE-UNAVAILABLE','the State has no active feature with Continuity');
  if(currentStatePath===null){
    if(observed.orphanBinding||observed.sessionCleanup!==null)ownerRouteRefuse('COR-BINDING-HELD','a session-cleanup binding is already held');
    if(!observed.neutral||observed.mode!=='active')ownerRouteRefuse('COR-STATE-UNAVAILABLE','the selected State is not the neutral active State');
  }
  let coordinator;
  try{coordinator=readOwnerRouteCloseCoordinator(retiredDescriptorOwner.inspectSignedDescriptorCustodyRepository(rootDir).commonDir,lifecycleId).coordinator;}
  catch{ownerRouteRefuse('COR-LIFECYCLE-NOT-STARTED','no Close coordinator record exists for lifecycle '+lifecycleId);}
  if(coordinator.featureId!==state.activeFeature.id||ownerRouteCoordinatorPhases.indexOf(coordinator.phase)<ownerRouteCoordinatorPhases.indexOf('checkpointed'))
    ownerRouteRefuse('COR-LIFECYCLE-NOT-STARTED','the Close lifecycle of this feature has not reached checkpointed');
  // Each of the six entries is legal only before the Close transition exists; the entry's own gates decide everything finer.
  if(state.continuity.closeTransition!==null&&state.continuity.closeTransition!==undefined)ownerRouteRefuse('COR-STATE-PHASE','the Close transition already exists, so these entries are past their phase');
  const selectedStateRef=osvPhysicalRef(observed.path);
  if(currentStatePath===null){const again=continuityVerificationIssuer.observeSessionCleanupState(rootDir);
    if(digest(again.state)!==digest(state)||again.path!==observed.path||again.revision!==observed.revision)ownerRouteRefuse('COR-STATE-UNAVAILABLE','the selected State changed while it was inspected');}
  osvPhysical(selectedStateRef);
  return {observed,selectedStateRef,course:{featureId:state.activeFeature.id,lifecycleId}};
}

function ownerRouteProgram(rootDir){
  const controller=osvObservedProcess(process.pid),program=osvProgram(controller);
  const module=fileURLToPath(new URL('../scripts/continuity-owner-route.mjs',import.meta.url));
  const args=process.argv.slice(2);
  // run --root <root> --lifecycle <id> -- <entry> <entry argv...>: the lifecycle id is part of the authenticated argv, so a
  // process cannot be admitted for a Close lifecycle it did not name (a directory scan cannot tell several lifecycles apart).
  if(program.module.path!==module||program.cwd!==rootDir||args.length<7||args.length>262||args[0]!=='run'||args[1]!=='--root'||!ownerRouteRootArgumentMatches({argument:args[2],root:rootDir})
    ||args[3]!=='--lifecycle'||!ID.test(args[4])||args[5]!=='--'||!OWNER_ROUTE_ENTRIES.includes(args[6])
    ||args.slice(6).some(value=>typeof value!=='string'||value.length<1||value.length>4096||/[\0\r\n]/u.test(value)))osvFail('OSV-OWNER-UNAVAILABLE');
  osvSame(program.argv,ownerRouteExpectedArgv({argv0:process.argv0,execArgv:process.execArgv,module,args,observedArgv:program.argv}));
  return {controller,program,lifecycleId:args[4],entry:args[6],entryArgvSha256:digest(args.slice(6))};
}

function ownerRouteValidRoot(rootDir){
  if(typeof rootDir!=='string'||!isAbsolute(rootDir)||resolve(rootDir)!==rootDir)osvFail('OSV-OWNER-UNAVAILABLE');
}

/** Read-only course facts with TYPED refusals for the CLI to print; arms nothing and returns no handle. */
export function inspectSourceOwnedContinuityOwnerRouteCourse(input){
  osvExact(input,['rootDir','lifecycleId']);ownerRouteValidRoot(input.rootDir);
  if(typeof input.lifecycleId!=='string'||!ID.test(input.lifecycleId))return Object.freeze({status:'refused',code:'COR-LIFECYCLE-NOT-STARTED',reason:'the lifecycle id is not valid'});
  const repository=retiredDescriptorOwner.inspectSignedDescriptorCustodyRepository(input.rootDir);
  if(repository.primaryRoot!==input.rootDir)osvFail('OSV-OWNER-UNAVAILABLE');
  try{
    const approved=ownerRouteCourse(repository.primaryRoot,input.lifecycleId);
    return Object.freeze({status:'current',course:Object.freeze({...approved.course}),expectedStateSha256:approved.selectedStateRef.sha256,expectedRevision:approved.observed.revision});
  }catch(error){if(ownerRouteRefusal(error))return Object.freeze({status:'refused',code:error.code,reason:error.reason??error.message});throw error;}
}

/** Fixed production entry only; no session/PID/origin/dependency issuer inputs. */
export function createSourceOwnedContinuityOwnerRouteRequesterRuntime(input){
  osvExact(input,['rootDir']);ownerRouteValidRoot(input.rootDir);
  const r=retiredDescriptorOwner.inspectSignedDescriptorCustodyRepository(input.rootDir);
  if(r.primaryRoot!==input.rootDir||ownerRouteRuntimes.has(repositoryHash(r)))osvFail('OSV-REPLAY');
  const capture=ownerRouteProgram(r.primaryRoot);
  const course=(path=null)=>{try{return ownerRouteCourse(r.primaryRoot,capture.lifecycleId,path);}catch(error){if(ownerRouteRefusal(error))osvFail('OSV-COURSE-UNAVAILABLE');throw error;}};
  const approved=course();
  if(approved.observed.sessionCleanup!==null)osvFail('OSV-OWNER-UNAVAILABLE');
  const key=repositoryHash(r),lifetime={live:true};ownerRouteRuntimes.set(key,lifetime);
  let runtimePort;
  try{
    const started=startSessionDescriptor(r.primaryRoot,{sessionId:'controller-'+randomBytes(12).toString('hex')});
    const descriptorHandle=createSourceOwnedDescriptorHandle({repository:r,sessionId:started.sessionId,expectedDescriptorSha256:started.descriptorSha256,ownerNonceFile:null});
    const source={schema:OWNER_ROUTE_SCHEMA,repositorySha256:key,sessionId:started.sessionId,process:capture.controller,program:capture.program,
      lifecycleId:capture.lifecycleId,entry:capture.entry,entryArgvSha256:capture.entryArgvSha256,course:approved.course,initialStateRef:approved.selectedStateRef,
      assurance:'physical-readback',eventId:randomBytes(16).toString('hex')};
    const sourceRef=publish(r,join(ensureNamespace(r),'invocations','owner-route-'+randomBytes(12).toString('hex')+'.json'),source);
    runtimePort=runtimePortFor({repository:r,disposed:false,children:new Set()});
    const recheck=()=>{
      if(!lifetime.live)osvFail('OSV-OWNER-UNAVAILABLE');
      const freshProgram=ownerRouteProgram(r.primaryRoot),freshCourse=course(approved.selectedStateRef.path);
      if(!osvSameProcess(capture.controller,freshProgram.controller))osvFail('OSV-OWNER-UNAVAILABLE');
      osvSame(capture.program,freshProgram.program);osvSame(approved.course,freshCourse.course);readPrivate(r,sourceRef);
    };
    const currentInvocationHandle=opaque(invocations,{repository:r,process:capture.controller,sourceRef,
      invocationBindingSha256:digest(source),producerId:OWNER_ROUTE_PRODUCER,assurance:'physical-readback',port:runtimePort,sourceOwnerRecheck:recheck});
    const bound=bindSourceOwnedRequesterInvocation({repository:r,descriptorHandle,currentInvocationHandle},runtimePort);
    return Object.freeze({descriptorHandle,currentInvocationHandle,runtimePort,...bound,
      sessionCleanup:Object.freeze({sessionId:started.sessionId,descriptorSha256:started.descriptorSha256}),
      entry:capture.entry,entryArgv:Object.freeze(process.argv.slice(8)),
      expectedStateSha256:approved.selectedStateRef.sha256,expectedRevision:approved.observed.revision,
      run:callback=>withSourceOwnedAuthorityContext({requesterHandle:bound.requesterHandle,runtimePort},callback),
      dispose:async()=>{lifetime.live=false;const port=ports.get(runtimePort);port.disposed=true;
        // Expiry never releases descriptor/history or a still-held Registry member.
        return {status:[...port.children].some(child=>!child.closed)?'held':'closed',sourceRefs:[sourceRef,bound.bindingRef]};}});
  }catch(error){lifetime.live=false;if(runtimePort)ports.get(runtimePort).disposed=true;throw error;}
}

/** True only while the active requester context was issued by the owner-route issuer above (a fixture requester never is). */
export function isSourceOwnedContinuityOwnerRouteRequester(input){
  osvExact(input,['repository']);
  const r=repository(input.repository),context=active.getStore();
  if(!context?.lifetime.live||!sameRepository(r,context.repository))return false;
  const entry=requesters.get(context.requesterHandle),invocation=entry?.currentInvocationHandle?invocations.get(entry.currentInvocationHandle):null;
  return Boolean(invocation&&invocation.producerId===OWNER_ROUTE_PRODUCER&&invocation.assurance==='physical-readback');
}

/**
 * dead only on proof, live only on a matching identity, unknown otherwise. E2: on Windows the answer used to be
 * unconditionally unknown, so a lock whose owner (this session's own finished child) was gone never classified as stale.
 * The platform, the observer and the identity comparison are injected so the Windows branch runs on any machine.
 */
export function ownerRouteProcessStatus(recorded,{platform=process.platform,observeWindows=observeNativeWindowsProcess,same=sameNativeWindowsProcess}={}){
  try{
    if(platform==='win32'){
      if(recorded?.platform!=='win32'||!Number.isSafeInteger(recorded.pid))return 'unknown';
      const found=observeWindows({pid:recorded.pid});
      if(found?.status==='absent')return 'dead';
      if(found?.status!=='present'||!found.process)return 'unknown';
      return same({...recorded,cwd:null},{...found.process,cwd:null})?'live':'dead';
    }
    const observed=observePosixProcess(recorded.pid);
    if(observed===null||['Z','X'].includes(observed.state))return 'dead';
    if(observed.start!==recorded.start||observed.bootSha256!==recorded.bootSha256)return 'dead';
    return sameProcess(recorded,observed)?'live':'unknown';
  }catch{return 'unknown';}
}

/** Read-only: the owner-route invocation record of one cleanup session, with the proven liveness of its process (dead only on proof). */
// C21D: a POSIX owner and mode check here threw on Windows (no process.getuid), so a killed owner-route call read as "no owner-route binding" and heal could never release it.
export function inspectSourceOwnedContinuityOwnerRouteInvocation(input,{platform=process.platform,readWindows=(path,r)=>osvWindowsRead(path,MAX,true,osvWindowsBoundary(path,r.primaryRoot)).bytes,processStatus=ownerRouteProcessStatus}={}){
  osvExact(input,['rootDir','sessionId']);ownerRouteValidRoot(input.rootDir);
  if(typeof input.sessionId!=='string'||!ID.test(input.sessionId))return Object.freeze({status:'absent'});
  const repository=retiredDescriptorOwner.inspectSignedDescriptorCustodyRepository(input.rootDir);
  const directory=join(repository.commonDir,'agent-pipeline','run','session-requesters','invocations');
  if(!existsSync(directory))return Object.freeze({status:'absent'});
  for(const name of readdirSync(directory).sort()){
    if(!/^owner-route-[a-f0-9]{24}\.json$/u.test(name))continue;
    const path=join(directory,name);
    let value;
    try{
      if(platform==='win32')value=parseStrictJson(readWindows(path,repository));
      else{
        const before=lstatSync(path);
        if(!before.isFile()||before.isSymbolicLink()||before.nlink!==1||before.uid!==process.getuid()||(before.mode&0o077)!==0||before.size>MAX)continue;
        value=parseStrictJson(readFileSync(path));
      }
    }catch{continue;}
    if(value?.schema!==OWNER_ROUTE_SCHEMA||value.sessionId!==input.sessionId||value.repositorySha256!==repositoryHash(repository)
      ||!Number.isSafeInteger(value.process?.pid))continue;
    return Object.freeze({status:'found',sessionId:value.sessionId,lifecycleId:value.lifecycleId,entry:value.entry,ownerStatus:processStatus(value.process)});
  }
  return Object.freeze({status:'absent'});
}
