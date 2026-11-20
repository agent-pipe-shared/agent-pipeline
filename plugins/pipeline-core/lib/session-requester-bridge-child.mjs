// SPDX-License-Identifier: SUL-1.0
// Guard module "session-requester-bridge-child" (layer 1), split out of session-requester-bridge.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readSync, readdirSync, realpathSync, writeSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { performance } from "node:perf_hooks";
import { Socket } from "node:net";
import { canonical } from "./po-approval-proof.mjs";
import { observeLinuxProcess, hostDigest as processArgvDigest } from "./codex-host-process-journal.mjs";
import * as managedRequesterOwner from "./codex-host-process-journal.mjs";
import { assertDarwinInheritedRequesterSocket } from "./darwin-native-process-observer.mjs";
import { ID, MAX, SHA, TIMEOUT, active, checkRequester, children, createRequesterTransport, createSourceOwnedChildRuntimePort, createSourceOwnedDescriptorHandle, currentProcess, descriptor, digest, ensureNamespace, exact, executableBytesSha256, fail, faultScope, hash, identity, inspectSourceOwnedDescriptorHandle, invocations, managedOwnerPorts, managedRequesterSource, object, observeInvocation, observePosixProcess, opaque, ownedChildren, ports, powerControllerModule, privateDirectory, processIdentity, publish, readPrivate, repository, repositoryHash, requesters, sameOrigin, sameProcess, sameRepository, transports, unavailable, usedChannels } from "./session-requester-bridge-core.mjs";

const powerChildCaptures=new WeakMap(), childOriginExchanges=new WeakMap();

const powerControllerCaptures=new Set();

export function captureSourceOwnedChildInvocation({repository:input,currentInvocationHandle,child,spawnRequest},runtimePort) {
  const r=repository(input),parent=invocations.get(currentInvocationHandle);observeInvocation(currentInvocationHandle,runtimePort);
  if(!ownedChildren.has(child)||!parent||!sameRepository(r,parent.repository))fail();
  const observed=observePosixProcess(child.pid);
  if(!observed||observed.parentPid!==process.pid||observed.executable!==realpathSync(spawnRequest.executablePath)
    ||observed.argvSha256!==processArgvDigest([spawnRequest.executablePath,...spawnRequest.args]))fail();
  const capture=powerChildCaptures.get(child);
  const source={schema:capture?.schema??'pipeline.controlled-requester-child-invocation.v1',repositorySha256:repositoryHash(r),
    parentInvocationSha256:parent.invocationBindingSha256,process:observed,spawnRequest,
    ...(capture?{powerControllerModule:capture.powerControllerModule,parentRequesterBindingRef:capture.parentRequesterBindingRef}:{})};
  const sourceRef=publish(r,join(ensureNamespace(r),'invocations','child-'+randomBytes(12).toString('hex')+'.json'),source);
  const childInvocationHandle=opaque(children,{repository:r,parent,runtimePort,child,process:observed,sourceRef,
    invocationBindingSha256:digest(source),closed:false,spawnRequest,powerCapture:capture});
  if(capture)powerControllerCaptures.add(children.get(childInvocationHandle));
  return {childInvocationHandle,sourceRef};
}

const ORIGIN_KEYS=['schema','repositorySha256','sourceRef','invocationBindingSha256','controllerIdentity',
  'operationBindingSha256','association','memberRefSha256','requesterBindingSha256','childSourceRef',
  'childInvocationBindingSha256','childIdentity','assurance'];

function originalRequesterSubject(entry,assurance) {
  const d=descriptor(entry.repository,entry.descriptorHandle);
  return {sessionId:d.sessionId,descriptorSha256:d.descriptorSha256,ownerNonceSha256:d.ownerNonceSha256,
    transportRef:{...entry.bindingRef},assurance};
}

function assertChildProducer(entry,powerModule) {
  const i=invocations.get(entry.currentInvocationHandle);if(!i)fail();
  observeInvocation(entry.currentInvocationHandle,entry.runtimePort);
  if(i.producerId==='controlled-unit-method'){
    const source=JSON.parse(readPrivate(entry.repository,i.sourceRef));
    if(i.assurance!=='controlled-unit-method'||!exact(source,['schema','repositorySha256','process','assurance','fixtureRoot','eventId'])
      ||source.schema!=='pipeline.controlled-requester-invocation.v1'||source.assurance!=='controlled-unit-method'
      ||source.repositorySha256!==repositoryHash(entry.repository)||digest(source)!==i.invocationBindingSha256
      ||!sameProcess(source.process,currentProcess(i.process)))fail();
    return;
  }
  if(i.producerId!=='managed-codex'||!powerModule||!i.managedInvocationHandle)fail();
  managedOwnerPorts();
  // The actual owning inspector must prove current task/member eligibility;
  // no serialized producer label or physical scan can substitute its handle.
  managedRequesterSource(entry.repository,i.managedInvocationHandle);
}

function fixedPowerCapture(c) {
  if(!c||c.closed||!c.powerCapture||!ownedChildren.has(c.child)||!c.powerCapture.lifetime.live)fail();
  const capture=c.powerCapture,e=requesters.get(capture.requesterHandle);
  if(!e||e.runtimePort!==c.runtimePort||e.currentInvocationHandle!==capture.currentInvocationHandle
    ||!sameRepository(e.repository,c.repository)||canonical(e.bindingRef)!==canonical(capture.parentRequesterBindingRef))fail();
  checkRequester(e);currentProcess(c.process);currentProcess(c.parent.process);
  const module=powerControllerModule();if(canonical(module)!==canonical(capture.powerControllerModule))fail();
  const source=JSON.parse(readPrivate(c.repository,c.sourceRef));
  if(!exact(source,['schema','repositorySha256','parentInvocationSha256','process','spawnRequest','powerControllerModule','parentRequesterBindingRef'])
    ||source.schema!==capture.schema||source.repositorySha256!==repositoryHash(c.repository)
    ||source.parentInvocationSha256!==c.parent.invocationBindingSha256||!sameProcess(source.process,c.process)
    ||canonical(source.powerControllerModule)!==canonical(module)||canonical(source.parentRequesterBindingRef)!==canonical(e.bindingRef)
    ||canonical(source.spawnRequest)!==canonical(c.spawnRequest)||digest(source)!==c.invocationBindingSha256)fail();
  return {capture,e,module};
}

export function inspectSourceOwnedRequesterChildInvocation(input) {
  if(!exact(input,['repository','childInvocationHandle','runtimePort']))fail();
  const r=repository(input.repository),c=children.get(input.childInvocationHandle);
  if(!c||c.runtimePort!==input.runtimePort||!sameRepository(c.repository,r))fail();
  const {e,module}=fixedPowerCapture(c),observed=observeInvocation(e.currentInvocationHandle,e.runtimePort);
  return Object.freeze({repository:r,controllerIdentity:Object.freeze({...currentProcess(c.parent.process)}),
    childIdentity:Object.freeze({...currentProcess(c.process)}),childInvocationBindingSha256:c.invocationBindingSha256,
    childSourceRef:Object.freeze({...c.sourceRef}),spawnRequest:Object.freeze(structuredClone(c.spawnRequest)),
    powerControllerModule:Object.freeze(structuredClone(module)),descriptor:Object.freeze(inspectSourceOwnedDescriptorHandle({repository:r,descriptorHandle:e.descriptorHandle})),
    currentRequester:Object.freeze(originalRequesterSubject(e,observed.assurance)),requesterBindingRef:Object.freeze({...e.bindingRef})});
}

const STARTUP_ACK_KEYS=['schema','type','activationNonce','adapterId','platform','hostBootId',
  'controllerPid','controllerStart','controllerExecutableSha256','childPid','childStart','childExecutableSha256','handleId','startedAt'];

const ACK_TIMEOUT=5000;

function powerProcessProjection(process,deadline) {
  const observed=currentProcess(process),boot=readFileSync('/proc/sys/kernel/random/boot_id','utf8').trim().toLowerCase();
  if(!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u.test(boot)||hash(boot)!==observed.bootSha256)fail();
  const executableSha256=executableBytesSha256(observed.executable,deadline);currentProcess(observed);
  return {pid:observed.pid,start:'linux:'+boot+':'+observed.start,executableSha256,hostBootId:'linux:'+boot};
}

function controllerSelector(value,c,deadline) {
  if(!exact(value,['pid','start','executableSha256'])||!Number.isSafeInteger(value.pid)||value.pid<1
    ||typeof value.start!=='string'||!SHA.test(value.executableSha256))fail();
  const actual=powerProcessProjection(c.process,deadline);
  if(value.pid!==actual.pid||value.start!==actual.start||value.executableSha256!==actual.executableSha256)fail();return actual;
}

function capturedPowerController(r,selector,runtimePort,deadline) {
  let matched=null;
  for(const c of powerControllerCaptures){if(c.closed||!sameRepository(c.repository,r)||c.process.pid!==selector?.pid
      ||(runtimePort!==undefined&&c.runtimePort!==runtimePort))continue;
    fixedPowerCapture(c);controllerSelector(selector,c,deadline);if(matched)fail();matched=c;}
  if(!matched)fail();return matched;
}

// The actual Source writer emits an ordinary JSON.stringify line. Retain that
// insertion order, not sorted canonical JSON. Roundtrip parity also rejects
// duplicate (including escaped) keys without inventing a second JSON grammar.
function decodeStartupAcknowledgement(bytes) {
  if(bytes.length>MAX)fail();const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes),value=JSON.parse(text);
  if(!text.endsWith('\n')||JSON.stringify(value)+'\n'!==text||!exact(value,STARTUP_ACK_KEYS)
    ||value.schema!=='pipeline.session-power-controller-ack.v1'||value.type!=='startup-ack'
    ||value.adapterId!=='linux-systemd-inhibit-v1'||value.platform!=='linux'
    ||!SHA.test(value.activationNonce)||!SHA.test(value.handleId)
    ||!Number.isSafeInteger(value.controllerPid)||value.controllerPid<1||!Number.isSafeInteger(value.childPid)||value.childPid<1
    ||typeof value.controllerStart!=='string'||typeof value.childStart!=='string'
    ||!SHA.test(value.controllerExecutableSha256)||!SHA.test(value.childExecutableSha256)
    ||typeof value.hostBootId!=='string'||typeof value.startedAt!=='string'
    ||!/^\d{4}-\d{2}-\d{2}T/u.test(value.startedAt)||!Number.isFinite(Date.parse(value.startedAt)))fail();
  return value;
}

function readCapturedStartupLine(channel,deadline) {
  return new Promise((resolveLine,reject)=>{
    let bytes=Buffer.alloc(0),settled=false;
    const timer=setTimeout(()=>done(new Error('Power startup acknowledgement timeout')),Math.max(1,deadline-performance.now()));
    function cleanup(){clearTimeout(timer);channel.off('readable',readable);channel.off('error',error);channel.off('end',end);channel.off('close',end);channel.pause();}
    function done(error,line){if(settled)return;settled=true;cleanup();if(error)reject(error);else resolveLine(line);}
    function readable(){try{
      if(performance.now()>deadline)fail();let chunk;
      while((chunk=channel.read())!==null){bytes=Buffer.concat([bytes,chunk]);const newline=bytes.indexOf(10);
        if(newline>=0){const line=bytes.subarray(0,newline+1),remainder=bytes.subarray(newline+1);if(line.length>MAX)fail();
          if(remainder.length)channel.unshift(remainder);done(null,line);return;}
        if(bytes.length>MAX)fail();}
    }catch(error){done(error);}}
    function error(){done(new Error('Power startup acknowledgement channel'));}
    function end(){done(new Error('Power startup acknowledgement ended'));}
    channel.pause();channel.on('readable',readable);channel.once('error',error);channel.once('end',end);channel.once('close',end);readable();
  });
}

function validateCapturedStartup(c,ack,deadline,expectedInhibitor=null) {
  fixedPowerCapture(c);const controller=powerProcessProjection(c.process,deadline);
  if(ack.controllerPid!==controller.pid||ack.controllerStart!==controller.start
    ||ack.controllerExecutableSha256!==controller.executableSha256||ack.hostBootId!==controller.hostBootId)fail();
  const inhibitor=observeLinuxProcess(ack.childPid);
  if(!inhibitor||inhibitor.parentPid!==c.process.pid||(expectedInhibitor&&!sameProcess(expectedInhibitor,inhibitor)))fail();
  const actual=powerProcessProjection(inhibitor,deadline);
  if(ack.childStart!==actual.start||ack.childExecutableSha256!==actual.executableSha256||ack.hostBootId!==actual.hostBootId)fail();
  return inhibitor;
}

/** Actual private fixed-child FD3 custody only; copied acknowledgements cannot enter. */
export async function readSourceOwnedSessionPowerControllerStartupAcknowledgement(input,runtimePort) {
  let c;
  try{
    if(!exact(input,['repository','controllerIdentity']))fail();const r=repository(input.repository),deadline=performance.now()+ACK_TIMEOUT;
    c=capturedPowerController(r,input.controllerIdentity,runtimePort,deadline);
    if(c.startupAckState!==undefined||!ports.has(runtimePort)||ports.get(runtimePort).disposed)fail();
    c.startupAckState='reading';const channel=c.child.stdio[3];
    if(!channel||channel.destroyed||!channel.readable||!channel.writable)fail();
    const bytes=await readCapturedStartupLine(channel,deadline),ack=decodeStartupAcknowledgement(bytes);
    controllerSelector(input.controllerIdentity,c,deadline);
    const inhibitor=validateCapturedStartup(c,ack,deadline);
    c.startupAckCustody={ack:Object.freeze(structuredClone(ack)),inhibitor:Object.freeze({...inhibitor}),
      frameSha256:hash(bytes),channel,child:c.child,runtimePort};c.startupAckState='observed';
    return structuredClone(c.startupAckCustody.ack);
  }catch{if(c&&c.startupAckState==='reading')c.startupAckState='refused';return unavailable();}
}

/** Original-parent physical observation; foreign processes cannot reconstruct custody. */
export function observeSourceOwnedSessionPowerControllerChild(input) {
  try{
    if(!exact(input,['repository','sessionId','expectedDescriptorSha256','controllerIdentity'])
      ||!ID.test(input.sessionId)||!SHA.test(input.expectedDescriptorSha256))fail();
    const r=repository(input.repository),deadline=performance.now()+ACK_TIMEOUT;
    const c=capturedPowerController(r,input.controllerIdentity,undefined,deadline),custody=c.startupAckCustody;
    if(c.startupAckState!=='observed'||!custody||custody.child!==c.child||custody.channel!==c.child.stdio[3]
      ||custody.runtimePort!==c.runtimePort)fail();
    validateCapturedStartup(c,custody.ack,deadline,custody.inhibitor);
    const {e,module}=fixedPowerCapture(c),source=observeInvocation(e.currentInvocationHandle,e.runtimePort);
    const d=inspectSourceOwnedDescriptorHandle({repository:r,descriptorHandle:e.descriptorHandle});
    if(d.sessionId!==input.sessionId||d.descriptorSha256!==input.expectedDescriptorSha256)fail();
    return Object.freeze({status:'observed',repository:r,controllerIdentity:Object.freeze({...currentProcess(c.parent.process)}),
      childIdentity:Object.freeze({...currentProcess(c.process)}),childInvocationBindingSha256:c.invocationBindingSha256,
      childSourceRef:Object.freeze({...c.sourceRef}),spawnRequest:Object.freeze(structuredClone(c.spawnRequest)),
      powerControllerModule:Object.freeze(structuredClone(module)),descriptor:Object.freeze(d),
      currentRequester:Object.freeze(originalRequesterSubject(e,source.assurance)),requesterBindingRef:Object.freeze({...e.bindingRef}),
      assurance:source.assurance,startupAcknowledgement:Object.freeze(structuredClone(custody.ack))});
  }catch{return unavailable();}
}

export function inspectSourceOwnedRequesterChildOriginExchange(input) {
  if(!exact(input,['repository','exchangeHandle']))fail();
  const r=repository(input.repository),x=childOriginExchanges.get(input.exchangeHandle);
  if(!x||!x.live||!sameRepository(r,x.repository))fail();
  const value=x.observe();
  return Object.freeze({...value,phase:x.phase,challengeSha256:x.challengeSha256,capabilitySha256:x.capabilitySha256,
    transportRef:Object.freeze({...x.transportRef}),originObservation:x.originObservation===null?null:Object.freeze(structuredClone(x.originObservation))});
}

function originObservation(value,context) {
  if(!exact(value,ORIGIN_KEYS)||value.schema!=='pipeline.managed-codex-requester-child-origin.v1'
    ||value.repositorySha256!==repositoryHash(context.repository)||!sameProcess(value.controllerIdentity,context.controllerIdentity)
    ||!sameProcess(value.childIdentity,context.childIdentity)||canonical(value.sourceRef)!==canonical(context.sourceRef)
    ||value.invocationBindingSha256!==context.invocationBindingSha256||canonical(value.childSourceRef)!==canonical(context.childSourceRef)
    ||value.childInvocationBindingSha256!==context.childInvocationBindingSha256
    ||value.requesterBindingSha256!==digest(context.currentRequester)||!SHA.test(value.operationBindingSha256)
    ||!SHA.test(value.memberRefSha256)||!object(value.association)
    ||!['controlled-unit-method','physical-readback'].includes(value.assurance)
    ||(context.currentRequester.assurance==='controlled-unit-method'&&value.assurance!=='controlled-unit-method'))fail();
  return value;
}

function parentChallenge(channel,deadline) {
  return new Promise((resolveFrame,reject)=>{
    let bytes=Buffer.alloc(0),settled=false;const timeout=setTimeout(()=>bad(),Math.max(1,deadline-performance.now()));
    function bad(){clearTimeout(timeout);if(!settled){settled=true;reject(new Error('managed requester channel'));}else channel.destroy(new Error('managed requester extra frame'));}
    channel.on('data',chunk=>{if(settled)return bad();bytes=Buffer.concat([bytes,chunk]);if(bytes.length>MAX)return bad();
      const end=bytes.indexOf(10);if(end<0)return;if(end!==bytes.length-1)return bad();
      try{const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes),value=JSON.parse(text);
        if(canonical(value)+'\n'!==text)fail();settled=true;clearTimeout(timeout);resolveFrame(value);}catch{bad();}});
    channel.once('error',bad);channel.once('end',()=>{if(!settled)bad();});
  });
}

async function sendManagedOrigin(channel,t,captured,entry,frame,deadline) {
  managedOwnerPorts();const parent=invocations.get(entry.currentInvocationHandle);
  const owner=managedRequesterOwner.createManagedCodexRequesterChildOrigin({repository:entry.repository,
    invocationHandle:parent.managedInvocationHandle,childInvocationHandle:captured.childInvocationHandle,runtimePort:entry.runtimePort});
  channel.write(canonical(frame)+'\n');
  const challenge=await parentChallenge(channel,deadline);
  if(performance.now()>deadline||!exact(challenge,['schema','nonce','transportSha256','childInvocationBindingSha256'])
    ||challenge.schema!=='pipeline.session-requester-managed-challenge.v1'||!SHA.test(challenge.nonce)
    ||challenge.transportSha256!==t.transport.transportSha256||challenge.childInvocationBindingSha256!==t.transport.childInvocationBindingSha256)fail();
  const x={repository:entry.repository,phase:'parent-challenge',live:true,challengeSha256:digest(challenge),
    capabilitySha256:hash(t.capability),transportRef:t.transportRef,originObservation:null,
    observe:()=>inspectSourceOwnedRequesterChildInvocation({repository:entry.repository,childInvocationHandle:captured.childInvocationHandle,runtimePort:entry.runtimePort})};
  const exchangeHandle=opaque(childOriginExchanges,x);
  try{
    const data=x.observe(),observation=managedRequesterOwner.observeManagedCodexRequesterChildOrigin({repository:entry.repository,originHandle:owner,exchangeHandle});
    originObservation(observation,{...data,sourceRef:parent.sourceRef,invocationBindingSha256:parent.invocationBindingSha256});
    if(performance.now()>deadline)fail();
    const response={schema:'pipeline.session-requester-managed-response.v1',nonce:challenge.nonce,
      transportSha256:challenge.transportSha256,childInvocationBindingSha256:challenge.childInvocationBindingSha256,
      originObservation:observation,proofSha256:digest({capability:t.capability,challenge,originObservation:observation})};
    const wire=canonical(response)+'\n';if(Buffer.byteLength(wire)>MAX)fail();
    await new Promise((resolveWrite,reject)=>{const timer=setTimeout(()=>reject(new Error('managed requester response timeout')),Math.max(1,deadline-performance.now()));
      channel.once('error',reject);channel.end(wire,()=>{clearTimeout(timer);resolveWrite();});});
  }finally{x.live=false;}
}

/** No caller-controlled executable/module/argv/channel/config can select Power. */
export async function spawnSessionPowerControllerChild(input,runtimePort) {
  try{if(!exact(input,['repository','requesterHandle']))fail();const r=repository(input.repository),module=powerControllerModule();
    return await spawnRequesterChildWithChannel({repository:r,requesterHandle:input.requesterHandle,
      executablePath:realpathSync(process.execPath),args:[module.path],cwd:r.primaryRoot,channelFd:4,startupTimeoutMs:TIMEOUT},runtimePort,module);
  }catch{return unavailable();}
}

export async function spawnRequesterChild(input,runtimePort) {
  return spawnRequesterChildWithChannel(input,runtimePort);
}

async function spawnRequesterChildWithChannel(input,runtimePort,powerModule=null) {
  let child, observedChild;const deadline=performance.now()+TIMEOUT;
  try {
    if(!exact(input,['repository','requesterHandle','executablePath','args','cwd','channelFd','startupTimeoutMs'])
      ||input.channelFd!==4||!Number.isSafeInteger(input.startupTimeoutMs)||input.startupTimeoutMs<1
      ||input.startupTimeoutMs>10000||!Array.isArray(input.args)||input.args.some(a=>typeof a!=='string'||a.includes('\0')))fail();
    const r=repository(input.repository),e=requesters.get(input.requesterHandle);if(!e||e.runtimePort!==runtimePort
      ||!active.getStore()?.lifetime.live||active.getStore()?.requesterHandle!==input.requesterHandle||!sameRepository(r,e.repository))fail();checkRequester(e);assertChildProducer(e,powerModule);
    if(powerModule&&canonical(powerControllerModule())!==canonical(powerModule))fail();
    for(const path of [input.executablePath,input.cwd])if(typeof path!=='string'||!isAbsolute(path)||realpathSync(path)!==path||lstatSync(path).isSymbolicLink())fail();
    if(!lstatSync(input.executablePath).isFile()||!lstatSync(input.cwd).isDirectory()
      ||!(input.cwd===r.primaryRoot||input.cwd.startsWith(r.primaryRoot+sep)))fail();
    child=spawn(input.executablePath,input.args,{cwd:input.cwd,env:process.env,shell:false,stdio:['ignore','pipe','pipe',powerModule?'pipe':'ignore','pipe']});
    ownedChildren.add(child);
    if(powerModule){const context=active.getStore(),i=invocations.get(e.currentInvocationHandle);
      powerChildCaptures.set(child,{requesterHandle:input.requesterHandle,currentInvocationHandle:e.currentInvocationHandle,
        lifetime:context.lifetime,powerControllerModule:powerModule,parentRequesterBindingRef:{...e.bindingRef},
        schema:i.producerId==='managed-codex'?'pipeline.managed-requester-child-invocation.v1':'pipeline.controlled-power-requester-child-invocation.v1'});}
    let terminalResolve;const terminal=new Promise(resolve=>{terminalResolve=resolve;});
    let spawnError=null;child.on('error',e=>{spawnError=e;});child.once('close',(code,signal)=>terminalResolve({code,signal,spawnError}));
    await new Promise((resolve,reject)=>{const timeout=setTimeout(()=>reject(new Error('requester child startup timeout')),input.startupTimeoutMs);
      child.once('spawn',()=>{clearTimeout(timeout);resolve();});child.once('error',error=>{clearTimeout(timeout);reject(error);});});
    observedChild=observePosixProcess(child.pid);processIdentity(observedChild);
    const captured=captureSourceOwnedChildInvocation({repository:r,currentInvocationHandle:e.currentInvocationHandle,child,
      spawnRequest:{executablePath:input.executablePath,args:input.args,cwd:input.cwd}},runtimePort);
    if(powerModule&&canonical(powerControllerModule())!==canonical(powerModule))fail();
    const h=createRequesterTransport({requesterHandle:input.requesterHandle,childInvocationHandle:captured.childInvocationHandle},runtimePort),t=transports.get(h);
    let frame={schema:'pipeline.session-requester-transport-frame.v1',transportRef:t.transportRef,capability:t.capability};
    let wire=canonical(frame)+'\n';const fault=faultScope.getStore();
    if(fault){if(invocations.get(e.currentInvocationHandle).assurance!=='controlled-unit-method')fail();
      if(fault==='capability-mismatch')wire=canonical({...frame,capability:randomBytes(32).toString('hex')})+'\n';
      if(fault==='second-frame')wire+=wire;if(fault==='oversize')wire+=' '.repeat(MAX+1);}
    if(invocations.get(e.currentInvocationHandle).producerId==='managed-codex'){
      if(fault)fail();await sendManagedOrigin(child.stdio[4],t,captured,e,frame,deadline);
    }else await new Promise((resolve,reject)=>{child.stdio[4].once('error',reject);child.stdio[4].end(wire,resolve);});
    t.used=true;t.capability=null;
    const c=children.get(captured.childInvocationHandle);c.terminal=terminal;terminal.then(()=>{c.closed=true;powerControllerCaptures.delete(c);});
    const p=ports.get(runtimePort);p.children.add(c);
    return {status:'spawned',child,childInvocationHandle:captured.childInvocationHandle,transportRef:t.transportRef,terminal,
      close:async()=>{if(!c.closed){currentProcess(c.process);child.kill('SIGTERM');}return terminal;}};
  }catch{if(child&&observedChild&&child.exitCode===null&&child.signalCode===null){try{currentProcess(observedChild);child.kill('SIGTERM');}catch{}}
    return unavailable();}
}

function transportChannel(fd) {
  if(!Number.isInteger(fd)||fd<3||fd>31||usedChannels.has(fd))fail();usedChannels.add(fd);
  const stat=fstatSync(fd);if(!(stat.isFIFO()||stat.isSocket()))fail();
  const socket=new Socket({fd,readable:true,writable:true});socket.pause();
  let pending=Buffer.alloc(0);const deadline=performance.now()+TIMEOUT;
  try{if(process.platform==='darwin'){assertDarwinInheritedRequesterSocket(fd);}else{const info=readFileSync('/proc/self/fdinfo/'+fd,'utf8'),flags=/^flags:\s+([0-7]+)$/mu.exec(info);
    if(!flags||(Number.parseInt(flags[1],8)&constants.O_NONBLOCK)===0)fail();}
  }catch(error){socket.destroy();throw error;}
  function check(){if(performance.now()>deadline)fail();}
  function readChunk(){check();const bytes=Buffer.alloc(2048);let n;
    try{n=readSync(fd,bytes,0,bytes.length,null);}catch(e){if(e.code!=='EAGAIN'&&e.code!=='EWOULDBLOCK')throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,2);return null;}
    return bytes.subarray(0,n);}
  return {close:()=>socket.destroy(),
    readLine(){while(true){check();const end=pending.indexOf(10);if(end>=0){const line=pending.subarray(0,end+1);pending=pending.subarray(end+1);
        if(line.length>MAX)fail();const text=new TextDecoder('utf-8',{fatal:true}).decode(line),value=JSON.parse(text);
        if(canonical(value)+'\n'!==text)fail();return value;}
      if(pending.length>MAX)fail();const part=readChunk();if(part===null)continue;if(part.length===0)fail();pending=Buffer.concat([pending,part]);}},
    writeLine(value){const bytes=Buffer.from(canonical(value)+'\n');if(bytes.length>MAX)fail();let at=0;
      while(at<bytes.length){check();try{const n=writeSync(fd,bytes,at,bytes.length-at,null);if(n<=0)fail();at+=n;}
        catch(e){if(e.code!=='EAGAIN'&&e.code!=='EWOULDBLOCK')throw e;Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,2);}}},
    requireEnd(){if(pending.length!==0)fail();while(true){const part=readChunk();if(part===null)continue;if(part.length!==0)fail();return;}}
  };
}

function matchingChildSource(r,sha256,actual) {
  const root=join(r.commonDir,'agent-pipeline/run/session-requesters/invocations');privateDirectory(root);
  const names=readdirSync(root);if(names.length>4096)fail();let matched=null,ref=null;
  for(const name of names){if(!/^child-[a-f0-9]{24}\.json$/u.test(name))continue;
    const path=join(root,name),s=lstatSync(path);if(s.isSymbolicLink()||!s.isFile()||s.nlink!==1||s.uid!==process.getuid()||(s.mode&0o077)!==0||s.size>MAX)fail();
    const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);let bytes;
    try{if(canonical(identity(s))!==canonical(identity(fstatSync(fd))))fail();bytes=readFileSync(fd);
      if(canonical(identity(s))!==canonical(identity(fstatSync(fd))))fail();}finally{closeSync(fd);}
    if(canonical(identity(s))!==canonical(identity(lstatSync(path))))fail();
    if(digest(JSON.parse(bytes))!==sha256)continue;if(matched)fail();
    ref={path:'.git/'+relative(r.commonDir,path).split(sep).join('/'),sha256:hash(bytes),size:bytes.length};matched=JSON.parse(readPrivate(r,ref));
  }
  if(!matched||!sameProcess(matched.process,actual))fail();return {matched,ref};
}

function childPowerReadback(r,matched,ref,b,t,actual,parent,descriptorHandle,assurance) {
  const module=powerControllerModule(),keys=['schema','repositorySha256','parentInvocationSha256','process','spawnRequest','powerControllerModule','parentRequesterBindingRef'];
  if(!exact(matched,keys)||!['pipeline.controlled-power-requester-child-invocation.v1','pipeline.managed-requester-child-invocation.v1'].includes(matched.schema)
    ||canonical(matched.powerControllerModule)!==canonical(module)||!exact(matched.spawnRequest,['executablePath','args','cwd'])
    ||matched.spawnRequest.executablePath!==realpathSync(process.execPath)||matched.spawnRequest.cwd!==r.primaryRoot
    ||canonical(matched.spawnRequest.args)!==canonical([module.path]))fail();
  const original=JSON.parse(readPrivate(r,matched.parentRequesterBindingRef));
  const bindingKeys=['schema','repositorySha256','sessionId','descriptorSha256','ownerNonceSha256','invocationBindingSha256','producerId','generation','transportSha256','controllerIdentity','sourceRef'];
  if(!exact(original,bindingKeys)||original.schema!=='pipeline.session-requester-binding.v1'
    ||['repositorySha256','sessionId','descriptorSha256','ownerNonceSha256','invocationBindingSha256','producerId','controllerIdentity','sourceRef'].some(key=>canonical(original[key])!==canonical(b[key])))fail();
  const d=descriptor(r,descriptorHandle);
  const currentRequester={sessionId:d.sessionId,descriptorSha256:d.descriptorSha256,ownerNonceSha256:d.ownerNonceSha256,
    transportRef:{...matched.parentRequesterBindingRef},assurance};
  return {repository:r,controllerIdentity:currentProcess(parent),childIdentity:currentProcess(actual),childInvocationBindingSha256:t.childInvocationBindingSha256,
    childSourceRef:{...ref},spawnRequest:structuredClone(matched.spawnRequest),powerControllerModule:module,
    descriptor:inspectSourceOwnedDescriptorHandle({repository:r,descriptorHandle}),currentRequester,requesterBindingRef:{...matched.parentRequesterBindingRef}};
}

export function readRequesterTransport({repository:input,fd},runtimePort=createSourceOwnedChildRuntimePort({repository:input})) {
  let channel;
  try{
    const r=repository(input),p=ports.get(runtimePort);if(!p||!p.childReader||p.disposed||!sameRepository(r,p.repository))fail();
    const actual=currentProcess(p.process);channel=transportChannel(fd);const frame=channel.readLine();
    if(!exact(frame,['schema','transportRef','capability'])||frame.schema!=='pipeline.session-requester-transport-frame.v1'||!SHA.test(frame.capability))fail();
    const t=JSON.parse(readPrivate(r,frame.transportRef));
    if(!exact(t,['schema','repositorySha256','bindingRef','transportSha256','childInvocationBindingSha256','childIdentity','producerId','generation'])
      ||t.schema!=='pipeline.session-requester-transport.v1'||t.repositorySha256!==repositoryHash(r)||hash(frame.capability)!==t.transportSha256
      ||canonical(t.childIdentity)!==canonical(processIdentity(actual)))fail();
    const b=JSON.parse(readPrivate(r,t.bindingRef));
    const keys=['schema','repositorySha256','sessionId','descriptorSha256','ownerNonceSha256','invocationBindingSha256','producerId','generation','transportSha256','controllerIdentity','sourceRef'];
    if(!exact(b,keys)||b.schema!=='pipeline.session-requester-binding.v1'||b.repositorySha256!==repositoryHash(r)
      ||b.transportSha256!==t.transportSha256||b.generation!==t.generation||b.producerId!==t.producerId)fail();
    const origin=JSON.parse(readPrivate(r,b.sourceRef)),parent=observePosixProcess(actual.parentPid);
    if(!parent||canonical(processIdentity(parent))!==canonical(b.controllerIdentity))fail();
    const {matched,ref}=matchingChildSource(r,t.childInvocationBindingSha256,actual);
    if(matched.parentInvocationSha256!==b.invocationBindingSha256||matched.repositorySha256!==repositoryHash(r))fail();
    const descriptorHandle=createSourceOwnedDescriptorHandle({repository:r,sessionId:b.sessionId,expectedDescriptorSha256:b.descriptorSha256,ownerNonceFile:null});
    if(descriptor(r,descriptorHandle).ownerNonceSha256!==b.ownerNonceSha256)fail();
    let assurance,managedOriginHandle=null,observation=null;
    if(b.producerId==='controlled-unit-method'){
      channel.requireEnd();
      if(!sameProcess(origin.process,parent)||origin.repositorySha256!==repositoryHash(r)||digest(origin)!==b.invocationBindingSha256||origin.assurance!=='controlled-unit-method')fail();
      assurance='controlled-unit-method';
      if(matched.schema==='pipeline.controlled-power-requester-child-invocation.v1')childPowerReadback(r,matched,ref,b,t,actual,parent,descriptorHandle,assurance);
      else if(matched.schema!=='pipeline.controlled-requester-child-invocation.v1')fail();
    }else{
      if(b.producerId!=='managed-codex'||matched.schema!=='pipeline.managed-requester-child-invocation.v1')fail();managedOwnerPorts();
      // No managed label grants anything. The real parent owns the secret and
      // its journal proves the original source digest/task/member association.
      const challenge={schema:'pipeline.session-requester-managed-challenge.v1',nonce:randomBytes(32).toString('hex'),
        transportSha256:t.transportSha256,childInvocationBindingSha256:t.childInvocationBindingSha256};
      childPowerReadback(r,matched,ref,b,t,actual,parent,descriptorHandle,'physical-readback');
      channel.writeLine(challenge);const response=channel.readLine();channel.requireEnd();
      if(!exact(response,['schema','nonce','transportSha256','childInvocationBindingSha256','originObservation','proofSha256'])
        ||response.schema!=='pipeline.session-requester-managed-response.v1'||response.nonce!==challenge.nonce
        ||response.transportSha256!==challenge.transportSha256||response.childInvocationBindingSha256!==challenge.childInvocationBindingSha256
        ||response.proofSha256!==digest({capability:frame.capability,challenge,originObservation:response.originObservation}))fail();
      assurance=response.originObservation?.assurance;
      if(!['controlled-unit-method','physical-readback'].includes(assurance))fail();
      const observe=()=>childPowerReadback(r,matched,ref,b,t,currentProcess(actual),currentProcess(parent),descriptorHandle,assurance);
      const data=observe();observation=originObservation(response.originObservation,{...data,sourceRef:b.sourceRef,invocationBindingSha256:b.invocationBindingSha256});
      const x={repository:r,phase:'child-completed',live:true,challengeSha256:digest(challenge),capabilitySha256:hash(frame.capability),
        transportRef:frame.transportRef,originObservation:observation,observe};
      const exchangeHandle=opaque(childOriginExchanges,x);
      try{managedOriginHandle=managedRequesterOwner.readManagedCodexRequesterTransportOrigin({repository:r,sourceRef:b.sourceRef,
        invocationBindingSha256:b.invocationBindingSha256,controllerIdentity:parent,exchangeHandle});
        sameOrigin(observation,managedRequesterOwner.inspectManagedCodexRequesterChildOrigin({repository:r,originHandle:managedOriginHandle}));
      }finally{x.live=false;}
    }
    const requesterHandle=opaque(requesters,{repository:r,descriptorHandle,runtimePort,bindingRef:t.bindingRef,binding:b,transportRef:frame.transportRef,
      child:{process:actual,parent,transport:t,assurance,sourceRef:ref,managedOriginHandle,originObservation:observation,transportCapability:frame.capability,
        powerModule:matched.schema==='pipeline.controlled-requester-child-invocation.v1'?null:powerControllerModule()}});
    checkRequester(requesters.get(requesterHandle));return {status:'bound',requesterHandle};
  }catch{return unavailable();}finally{channel?.close();}
}
