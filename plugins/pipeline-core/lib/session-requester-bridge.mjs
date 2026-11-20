// SPDX-License-Identifier: SUL-1.0
/** Source-method requester capabilities; serialized observations never issue handles. */

import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { canonical } from "./po-approval-proof.mjs";
import { startSessionDescriptor } from "./worktree-lifecycle.mjs";
import * as retiredDescriptorOwner from "./worktree-lifecycle.mjs";
import { sameNativeWindowsProcess } from "./windows-native-process-observer.mjs";
import { createWindowsOwnedAuthorityDirectory, inspectWindowsOwnedAuthorityPath } from "./windows-owned-authority-backend.mjs";
import { ID, bindSourceOwnedRequesterInvocation, children, createSourceOwnedDescriptorHandle, currentProcess, descriptors, digest, ensureNamespace, exact, fail, invocations, managedRequesterSource, observeInvocation, observePosixProcess, opaque, osvObservedProcess, osvSameProcess, ports, privateDirectory, processIdentity, publish, readPrivate, repository, repositoryHash, requesters, runtimePortFor, sameProcess, sameRepository, unavailable, withSourceOwnedAuthorityContext } from "./session-requester-bridge-core.mjs";

export { bindSourceOwnedRequesterInvocation, createRequesterTransport, createRequesterTransportMethodFault, createSignedCleanupRequesterObserver, createSourceOwnedChildRuntimePort, createSourceOwnedDescriptorHandle, inspectSourceOwnedCurrentAuthorityContext, inspectSourceOwnedDescriptorHandle, inspectSourceOwnedRequesterInvocation, readSourceOwnedAuthorityContext, withRequesterTransportMethodFault, withSourceOwnedAuthorityContext } from "./session-requester-bridge-core.mjs";
export { captureSourceOwnedChildInvocation, inspectSourceOwnedRequesterChildInvocation, inspectSourceOwnedRequesterChildOriginExchange, observeSourceOwnedSessionPowerControllerChild, readRequesterTransport, readSourceOwnedSessionPowerControllerStartupAcknowledgement, spawnRequesterChild, spawnSessionPowerControllerChild } from "./session-requester-bridge-child.mjs";
export { consumeSourceOwnedContinuityVerificationExchange, consumeSourceOwnedContinuityVerificationExecutorExchange, finalizeSourceOwnedContinuityVerificationExecutorExchange, finishSourceOwnedContinuityVerificationGuardExchange, inspectSourceOwnedContinuityVerificationChildOriginExchange, inspectSourceOwnedContinuityVerificationExchange, inspectSourceOwnedContinuityVerificationExecutorContext, inspectSourceOwnedContinuityVerificationGuardContext, inspectSourceOwnedContinuityVerificationParentOriginExchange, inspectSourceOwnedContinuityVerificationRequesterFloor, ownerRouteExpectedArgv, ownerRouteRootArgumentMatches, spawnSourceOwnedContinuityVerificationChild, windowsSameArgvPath } from "./session-requester-bridge-continuity.mjs";
export { createSourceOwnedApprovedControllerRequesterRuntime, createSourceOwnedContinuityOwnerRouteRequesterRuntime, inspectSourceOwnedApprovedControllerCourse, inspectSourceOwnedContinuityOwnerRouteCourse, inspectSourceOwnedContinuityOwnerRouteInvocation, isSourceOwnedContinuityOwnerRouteRequester, ownerRouteProcessStatus } from "./session-requester-bridge-owner-route.mjs";

export function createControlledMethodRuntimeFixture(input) {
  if(!exact(input,['repository','fixtureRoot','sessionId'])||!ID.test(input.sessionId))fail();
  const r=repository(input.repository),base=join(r.commonDir,'agent-pipeline/controlled-method-fixtures');
  if(typeof input.fixtureRoot!=='string'||dirname(input.fixtureRoot)!==base||!ID.test(relative(base,input.fixtureRoot))||existsSync(input.fixtureRoot))fail();
  ensureNamespace(r); // Reject an aliased shared ancestor before fixture creation.
  let controlledWindowsDirectories=null;
  if(process.platform==='win32'){
    if(!existsSync(base))createWindowsOwnedAuthorityDirectory({path:base});
    const baseFacts=inspectWindowsOwnedAuthorityPath({path:base,directory:true});
    createWindowsOwnedAuthorityDirectory({path:input.fixtureRoot});
    const fixtureFacts=inspectWindowsOwnedAuthorityPath({path:input.fixtureRoot,directory:true});
    controlledWindowsDirectories=[{path:base,facts:baseFacts},{path:input.fixtureRoot,facts:fixtureFacts}];
  }else{
    if(!existsSync(base))mkdirSync(base,{recursive:true,mode:0o700});privateDirectory(base);
    mkdirSync(input.fixtureRoot,{mode:0o700});privateDirectory(input.fixtureRoot);
  }
  const started=startSessionDescriptor(r.primaryRoot,{sessionId:input.sessionId});
  const descriptorHandle=createSourceOwnedDescriptorHandle({repository:r,sessionId:started.sessionId,expectedDescriptorSha256:started.descriptorSha256,ownerNonceFile:null});
  const actual=process.platform==='win32'?osvObservedProcess(process.pid):observePosixProcess(process.pid),source={schema:'pipeline.controlled-requester-invocation.v1',repositorySha256:repositoryHash(r),
    process:actual,assurance:'controlled-unit-method',fixtureRoot:input.fixtureRoot,eventId:randomBytes(16).toString('hex')};processIdentity(actual);
  const sourceRef=publish(r,join(ensureNamespace(r),'invocations','current-'+randomBytes(12).toString('hex')+'.json'),source);
  const runtimePort=runtimePortFor({repository:r,disposed:false,children:new Set()});
  const currentInvocationHandle=opaque(invocations,{repository:r,process:actual,sourceRef,invocationBindingSha256:digest(source),
    producerId:'controlled-unit-method',assurance:'controlled-unit-method',port:runtimePort,
    ...(controlledWindowsDirectories?{sourceOwnerRecheck:()=>{
      const current=osvObservedProcess(process.pid);
      if(!sameNativeWindowsProcess(actual,current))fail('SDC-AUTHORITY-CAS');
      for(const expected of controlledWindowsDirectories){
        const observed=inspectWindowsOwnedAuthorityPath({path:expected.path,directory:true});
        if(expected.facts.nativeFacts!==observed.nativeFacts
          ||expected.facts.nativeFactsSha256!==observed.nativeFactsSha256
          ||expected.facts.helperSha256!==observed.helperSha256)fail('SDC-AUTHORITY-CAS');
      }
    }}:{})});
  const bound=bindSourceOwnedRequesterInvocation({repository:r,descriptorHandle,currentInvocationHandle},runtimePort);
  return {descriptorHandle,currentInvocationHandle,runtimePort,...bound,
    run:callback=>withSourceOwnedAuthorityContext({requesterHandle:bound.requesterHandle,runtimePort},callback),
    captureHookEvent:()=>unavailable(),
    adoptChild:({childInvocationHandle})=>{const c=children.get(childInvocationHandle);if(!c||c.runtimePort!==runtimePort||c.closed)fail();currentProcess(c.process);return childInvocationHandle;},
    attachTerminal:()=>unavailable(),
    dispose:async()=>{const p=ports.get(runtimePort),refs=[bound.bindingRef,sourceRef];let held=false;
      for(const c of p.children){if(!c.closed){try{currentProcess(c.process);c.child.kill('SIGTERM');await c.terminal;}catch{held=true;}}}
      // Requester disposal does not release authority registry members or descriptor history.
      p.disposed=true;return {status:held?'held':'closed',sourceRefs:refs};},
  };
}

/** No public callback issuer: only the actual managed journal's private context can enter. */
export function createManagedCodexRequesterRuntime(input) {
  if(!exact(input,['repository','invocationHandle']))fail();
  const r=repository(input.repository),source=managedRequesterSource(r,input.invocationHandle);
  const runtimePort=runtimePortFor({repository:r,disposed:false,children:new Set()});
  const currentInvocationHandle=opaque(invocations,{repository:r,process:source.controller,sourceRef:source.sourceRef,
    invocationBindingSha256:source.invocationBindingSha256,producerId:'managed-codex',assurance:source.assurance,port:runtimePort,managedInvocationHandle:input.invocationHandle,
    sourceOwnerRecheck:()=>{
      const fresh=managedRequesterSource(r,input.invocationHandle);
      if(fresh.descriptorHandle!==source.descriptorHandle||!(process.platform==='win32'?osvSameProcess(fresh.controller,source.controller):sameProcess(fresh.controller,source.controller))
        ||canonical(fresh.sourceRef)!==canonical(source.sourceRef)||fresh.invocationBindingSha256!==source.invocationBindingSha256
        ||fresh.assurance!==source.assurance)fail('SDC-REQUESTER-UNAVAILABLE','managed-source-drift');
    }});
  const bound=bindSourceOwnedRequesterInvocation({repository:r,descriptorHandle:source.descriptorHandle,currentInvocationHandle},runtimePort);
  return {descriptorHandle:source.descriptorHandle,currentInvocationHandle,runtimePort,...bound,
    run:callback=>withSourceOwnedAuthorityContext({requesterHandle:bound.requesterHandle,runtimePort},callback),
    // Closing a bridge does not terminate or clear the owning journal/registry.
    dispose:()=>{ports.get(runtimePort).disposed=true;return {status:'closed',sourceRefs:[source.sourceRef,bound.bindingRef]};}};
}

// Retirement observation is a separate terminal-only domain. Normal descriptor,
// requester, transport and launch predicates remain active-descriptor checks.
const retiredOwnerTerminalContext=new AsyncLocalStorage();

function retiredOwnerTerminalObservation(data){
  const r=repository(data.repository);
  if(!data.live)fail('SDC-REQUESTER-UNAVAILABLE','retired-terminal-context-expired');
  const i=invocations.get(data.currentInvocationHandle),entry=requesters.get(data.requesterHandle),p=ports.get(data.runtimePort);
  if(!i||!entry||!p||p.disposed||entry.child||i.port!==data.runtimePort||i.requesterHandle!==data.requesterHandle||entry.currentInvocationHandle!==data.currentInvocationHandle||entry.runtimePort!==data.runtimePort||!sameRepository(i.repository,r)||!sameRepository(entry.repository,r))fail('SDC-REQUESTER-UNAVAILABLE','retired-terminal-original-invocation');
  const d=descriptors.get(entry.descriptorHandle);
  if(!d||!sameRepository(d.repository,r)||entry.descriptorHandle!==data.descriptorHandle)fail('SDC-DESCRIPTOR-CAS','retired-terminal-original-descriptor');
  const target={sessionId:d.sessionId,descriptorSha256:d.descriptorSha256,ownerNonceSha256:d.ownerNonceSha256};
  for(const name of ['observeOwnedSessionDescriptorOwnerHandle','observeOwnedSessionDescriptorClosureHandle','inspectOwnedSessionDescriptorClosureHandle'])if(typeof retiredDescriptorOwner[name]!=='function')fail('SDC-REQUESTER-UNAVAILABLE','retired-terminal-owner-port-missing');
  if(retiredDescriptorOwner.observeOwnedSessionDescriptorOwnerHandle({repository:r,target})!==data.ownerHandle||retiredDescriptorOwner.observeOwnedSessionDescriptorClosureHandle({repository:r,target,ownerHandle:data.ownerHandle})!==data.closureHandle)fail('SDC-DESCRIPTOR-CAS','retired-terminal-owner-association');
  const closure=retiredDescriptorOwner.inspectOwnedSessionDescriptorClosureHandle(data.closureHandle,{repository:r,target});
  if(!exact(closure,['status','target','descriptorRef','archiveRef','proofRef','closureRef','repository','assurance'])||closure.status!=='closed'||closure.assurance!=='physical-owner-retirement'||canonical(closure.target)!==canonical(target)||canonical(closure.repository)!==canonical(r)||closure.descriptorRef.sha256!==d.descriptorSha256)fail('SDC-DESCRIPTOR-CAS','retired-terminal-closure-readback');
  // No replacement invocation or binding is created. Every read observes the
  // original private source and the same executing process incarnation.
  const observed=observeInvocation(data.currentInvocationHandle,data.runtimePort),actual=observePosixProcess(process.pid);
  if(!sameProcess(i.process,actual))fail('SDC-REQUESTER-UNAVAILABLE','retired-terminal-current-process');
  const value=JSON.parse(readPrivate(r,entry.bindingRef));
  if(canonical(value)!==canonical(entry.binding)||value.sessionId!==target.sessionId||value.descriptorSha256!==target.descriptorSha256||value.ownerNonceSha256!==target.ownerNonceSha256||value.invocationBindingSha256!==observed.invocationBindingSha256||canonical(value.controllerIdentity)!==canonical(observed.controllerIdentity)||canonical(value.sourceRef)!==canonical(observed.sourceRef))fail('SDC-AUTHORITY-CAS','retired-terminal-binding-readback');
  readPrivate(r,value.sourceRef);
  return Object.freeze({status:'terminal-observed',descriptorHandle:entry.descriptorHandle,requesterHandle:data.requesterHandle,currentInvocationHandle:data.currentInvocationHandle,runtimePort:data.runtimePort,
    sourceRef:Object.freeze({...observed.sourceRef}),bindingRef:Object.freeze({...entry.bindingRef}),invocationBindingSha256:observed.invocationBindingSha256,controllerIdentity:Object.freeze({...observed.controllerIdentity}),assurance:observed.assurance,
    currentRequester:Object.freeze({...target,transportRef:Object.freeze({...entry.bindingRef}),assurance:observed.assurance}),
    closure:Object.freeze(structuredClone(closure))});
}

export function withSourceOwnedRetiredOwnerTerminalContext(input,callback){
  if(!exact(input,['repository','currentInvocationHandle','runtimePort','ownerHandle','closureHandle'])||typeof callback!=='function')fail('SDC-REQUESTER-UNAVAILABLE','retired-terminal-input');
  const r=repository(input.repository),i=invocations.get(input.currentInvocationHandle),entry=i&&requesters.get(i.requesterHandle);
  if(!entry||entry.runtimePort!==input.runtimePort||retiredOwnerTerminalContext.getStore())fail('SDC-REQUESTER-UNAVAILABLE','retired-terminal-original-context');
  const data={...input,repository:r,requesterHandle:i.requesterHandle,descriptorHandle:entry.descriptorHandle,live:true};
  retiredOwnerTerminalObservation(data);
  return retiredOwnerTerminalContext.run(data,()=>{try{const result=callback();if(result&&typeof result.then==='function')fail('SDC-REQUESTER-UNAVAILABLE','retired-terminal-asynchronous-callback');retiredOwnerTerminalObservation(data);return result;}finally{data.live=false;}});
}

export function inspectSourceOwnedRetiredOwnerTerminalContext(input){
  if(!exact(input,['repository']))fail('SDC-REQUESTER-UNAVAILABLE','retired-terminal-inspection');
  const data=retiredOwnerTerminalContext.getStore();if(!data||!sameRepository(repository(input.repository),data.repository))return unavailable();
  return retiredOwnerTerminalObservation(data);
}
