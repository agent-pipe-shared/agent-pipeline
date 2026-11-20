// SPDX-License-Identifier: SUL-1.0
// Guard module "session-requester-bridge-core" (layer 0), split out of session-requester-bridge.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomBytes } from "node:crypto";
import { closeSync, constants, existsSync, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { canonical } from "./po-approval-proof.mjs";
import { discoverRepository, loadSessionDescriptor } from "./worktree-lifecycle.mjs";
import { sameProcess as sameLinuxProcess } from "./codex-host-process-journal.mjs";
import * as managedRequesterOwner from "./codex-host-process-journal.mjs";
import { sameNativeDarwinProcess } from "./darwin-native-process-observer.mjs";
import { observeNativePlatformProcess } from "./native-platform-process-observer.mjs";
import * as windowsRequesterRuntime from "./windows-requester-runtime.mjs";
import { observeNativeWindowsProcess, sameNativeWindowsProcess } from "./windows-native-process-observer.mjs";
import { readWindowsAuthoritySourceModule, readWindowsOwnedAuthorityFile, observeWindowsAuthorityAncestor } from "./windows-owned-authority-backend.mjs";

export const SHA = /^[a-f0-9]{64}$/u, ID = /^[A-Za-z0-9][A-Za-z0-9._-]{2,79}$/u;

export const MAX = 16384, TIMEOUT = 2000;

export const descriptors = new WeakMap(), invocations = new WeakMap(), ports = new WeakMap();

export const requesters = new WeakMap(), children = new WeakMap(), transports = new WeakMap(), faults = new WeakMap();

export const active = new AsyncLocalStorage(), faultScope = new AsyncLocalStorage();

export const usedChannels = new Set(), ownedChildren = new WeakSet();

export const unavailable = () => ({ status: 'unavailable', code: 'SDC-REQUESTER-UNAVAILABLE' });

export const hash = b => createHash('sha256').update(b).digest('hex');

export const digest = v => hash(canonical(v));

export const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);

export const exact = (v, keys) => object(v) && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v,k));

export const opaque = (map, value) => { const h=Object.freeze({}); map.set(h,value); return h; };

export function fail(code='SDC-REQUESTER-UNAVAILABLE',reason='requester prerequisite') {
  const e=new Error(reason);e.name='SessionAuthorityError';e.code=code;e.reason=reason;throw e;
}

export function repository(input) {
  if (!object(input) || typeof input.primaryRoot !== 'string' || typeof input.commonDir !== 'string') fail('SDC-ROOT');
  const actual=discoverRepository(input.primaryRoot);
  if (actual.primaryRoot!==input.primaryRoot || actual.commonDir!==input.commonDir) fail('SDC-ROOT');
  return input;
}

export const repositoryHash = r => digest({primaryRoot:r.primaryRoot,commonDir:r.commonDir});

export function sameRepository(a,b) { return a.primaryRoot===b.primaryRoot && a.commonDir===b.commonDir; }

function pathFor(r,path) {
  if (typeof path!=='string' || !path.startsWith('.git/') || path.includes('\\') || path.split('/').some(p=>p===''||p==='.'||p==='..')) fail('SDC-PRIVATE-PATH');
  const absolute=resolve(r.commonDir,path.slice(5));
  let cursor=r.commonDir;
  for (const part of relative(r.commonDir,absolute).split(sep)) {
    cursor=join(cursor,part);
    const s=lstatSync(cursor);
    if(s.isSymbolicLink() || realpathSync(cursor)!==cursor)fail('SDC-PRIVATE-PATH');
  }
  return absolute;
}

export function observePosixProcess(pid){return observeNativePlatformProcess(pid);}

export function sameProcess(a,b){return process.platform==='darwin'?sameNativeDarwinProcess(a,b):sameLinuxProcess(a,b);}

export function privateDirectory(path) {
  const s=lstatSync(path);
  if(!s.isDirectory()||s.isSymbolicLink()||realpathSync(path)!==path
    ||!['linux','darwin'].includes(process.platform)||s.uid!==process.getuid()||(s.mode&0o077)!==0)fail('SDC-PRIVATE-PATH');
}

export function ensureNamespace(r) {
  if(process.platform==='win32'){windowsRequesterRuntime.ensureWindowsRequesterNamespace(osvWindowsStorage(r));return join(r.commonDir,'agent-pipeline','run','session-requesters');}
  let cursor=r.commonDir;
  for(const part of ['agent-pipeline','run','session-requesters']) {
    cursor=join(cursor,part);
    if(!existsSync(cursor))mkdirSync(cursor,{mode:0o700});
    const s=lstatSync(cursor);
    if(!s.isDirectory()||s.isSymbolicLink()||realpathSync(cursor)!==cursor||s.uid!==process.getuid()
      ||(s.mode&0o022)!==0)fail('SDC-PRIVATE-PATH');
    if(part==='session-requesters')privateDirectory(cursor);
  }
  for(const child of ['transports','invocations']) {
    const path=join(cursor,child);if(!existsSync(path))mkdirSync(path,{mode:0o700});privateDirectory(path);
  }
  return cursor;
}

export function identity(s) {return {dev:s.dev,ino:s.ino,mode:s.mode,nlink:s.nlink,size:s.size,mtimeMs:s.mtimeMs,ctimeMs:s.ctimeMs};}

export function readPrivate(r,ref) {
  if(process.platform==='win32')return osvWindowsPrivate(r,ref).bytes;
  if(!exact(ref,['path','sha256','size'])||!SHA.test(ref.sha256)||!Number.isSafeInteger(ref.size)||ref.size<0||ref.size>MAX)fail('SDC-PRIVATE-PATH');
  const path=pathFor(r,ref.path),before=lstatSync(path);
  if(!before.isFile()||before.isSymbolicLink()||before.nlink!==1||before.uid!==process.getuid()||(before.mode&0o077)!==0||before.size>MAX)fail('SDC-PRIVATE-PATH');
  const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);
  let bytes;
  try {if(canonical(identity(fstatSync(fd)))!==canonical(identity(before)))fail('SDC-PRIVATE-PATH');bytes=readFileSync(fd);
    if(canonical(identity(fstatSync(fd)))!==canonical(identity(before)))fail('SDC-PRIVATE-PATH');}
  finally {closeSync(fd);}
  if(canonical(identity(lstatSync(path)))!==canonical(identity(before))||bytes.length!==ref.size||hash(bytes)!==ref.sha256)fail('SDC-AUTHORITY-CAS');
  return bytes;
}

export function publish(r,path,value) {
  if(process.platform==='win32'){
    const result=windowsRequesterRuntime.publishWindowsRequesterPrivateRecord({storage:osvWindowsStorage(r),path:'.git/'+relative(r.commonDir,path).split(sep).join('/'),value,expectedRef:null});
    osvWindowsRemember(r,result.ref,result.nativeFactsSha256);return result.ref;
  }
  const bytes=Buffer.from(canonical(value)+'\n');if(bytes.length>MAX)fail('SDC-AUTHORITY-UNAVAILABLE');
  const parent=dirname(path);privateDirectory(parent);
  const fd=openSync(path,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
  try{writeFileSync(fd,bytes);fsyncSync(fd);}finally{closeSync(fd);}
  const directory=openSync(parent,constants.O_RDONLY|constants.O_DIRECTORY);try{fsyncSync(directory);}finally{closeSync(directory);}
  const ref={path:'.git/'+relative(r.commonDir,path).split(sep).join('/'),sha256:hash(bytes),size:bytes.length};readPrivate(r,ref);return ref;
}

export function processIdentity(p) {
  if(p?.platform==='win32')return {pid:p.pid,startIdentitySha256:digest({start:p.start,bootIdentity:p.bootIdentity})};
  if(!p||['Z','X'].includes(p.state))fail();
  return {pid:p.pid,startIdentitySha256:digest({start:p.start,bootSha256:p.bootSha256})};
}

export function currentProcess(expected) {if(expected?.platform==='win32'){const observed=osvObservedProcess(expected.pid);if(!osvSameProcess(expected,observed))fail();return observed;}const observed=observePosixProcess(expected.pid);if(!sameProcess(expected,observed))fail();return observed;}

export function descriptor(r,handle) {
  const entry=descriptors.get(handle);if(!entry||!sameRepository(r,entry.repository))fail('SDC-DESCRIPTOR-CAS');
  const loaded=loadSessionDescriptor(r.primaryRoot,entry.sessionId,{expectedDescriptorSha256:entry.descriptorSha256});
  if(hash(loaded.ownerNonce)!==entry.ownerNonceSha256)fail('SDC-DESCRIPTOR-CAS');return entry;
}

export function createSourceOwnedDescriptorHandle(input) {
  if(!exact(input,['repository','sessionId','expectedDescriptorSha256','ownerNonceFile'])||input.ownerNonceFile!==null
    ||!ID.test(input.sessionId)||!SHA.test(input.expectedDescriptorSha256))fail('SDC-DESCRIPTOR-CAS');
  const r=repository(input.repository),loaded=loadSessionDescriptor(r.primaryRoot,input.sessionId,{expectedDescriptorSha256:input.expectedDescriptorSha256});
  return opaque(descriptors,{repository:r,sessionId:loaded.sessionId,descriptorSha256:loaded.descriptorSha256,ownerNonceSha256:hash(loaded.ownerNonce)});
}

/** Internal read-only registry join, never an invocation or native credential. */
export function inspectSourceOwnedDescriptorHandle({repository:input,descriptorHandle}) {
  const d=descriptor(repository(input),descriptorHandle);
  return Object.freeze({sessionId:d.sessionId,descriptorSha256:d.descriptorSha256,ownerNonceSha256:d.ownerNonceSha256});
}

export function observeInvocation(handle,port) {
  const p=ports.get(port),i=invocations.get(handle);
  if(!p||!i||i.port!==port||p.disposed||!sameRepository(p.repository,i.repository))fail();
  if(i.sourceOwnerRecheck)i.sourceOwnerRecheck();
  currentProcess(i.process);readPrivate(i.repository,i.sourceRef);
  return {producerId:i.producerId,invocationBindingSha256:i.invocationBindingSha256,sourceRef:i.sourceRef,
    controllerIdentity:processIdentity(i.process),assurance:i.assurance};
}

export function runtimePortFor(state) {
  let port;
  port=Object.freeze({
    observeCurrentInvocation:handle=>{try{return observeInvocation(handle,port);}catch{return unavailable();}},
    observeChildInvocation:handle=>{try{
      const child=children.get(handle);if(!child||child.runtimePort!==port||child.closed)fail();
      currentProcess(child.process);readPrivate(child.repository,child.sourceRef);
      return {invocationBindingSha256:child.invocationBindingSha256,sourceRef:child.sourceRef,childIdentity:processIdentity(child.process)};
    }catch{return unavailable();}},
    recheckCurrentBinding:({requesterHandle,bindingRef,transportRef})=>{try{
      const e=requesters.get(requesterHandle);if(!e||e.runtimePort!==port||canonical(bindingRef)!==canonical(e.bindingRef)
        ||canonical(transportRef)!==canonical(e.transportRef))fail();checkRequester(e);
      if(e.child)return {invocationBindingSha256:e.child.transport.childInvocationBindingSha256,
        sourceRef:e.child.sourceRef,childIdentity:processIdentity(e.child.process)};
      return observeInvocation(e.currentInvocationHandle,port);
    }catch{return unavailable();}},
  });
  ports.set(port,state);return port;
}

function nextGeneration(r,sessionId) {
  const root=ensureNamespace(r);let max=0;
  for(const name of readdirSync(root))if(name.startsWith(sessionId+'.')){
    const m=new RegExp('^'+sessionId.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\.([1-9][0-9]*)\\.json$','u').exec(name);
    if(!m||!Number.isSafeInteger(Number(m[1])))fail('SDC-AUTHORITY-CAS');max=Math.max(max,Number(m[1]));
  }
  if(!Number.isSafeInteger(max+1))fail('SDC-AUTHORITY-CAS');return max+1;
}

export function binding(r,d,invocation,transportSha256,generation) {
  return {schema:'pipeline.session-requester-binding.v1',repositorySha256:repositoryHash(r),sessionId:d.sessionId,
    descriptorSha256:d.descriptorSha256,ownerNonceSha256:d.ownerNonceSha256,
    invocationBindingSha256:invocation.invocationBindingSha256,producerId:invocation.producerId,generation,transportSha256,
    controllerIdentity:invocation.controllerIdentity,sourceRef:invocation.sourceRef};
}

export function bindSourceOwnedRequesterInvocation(input,runtimePort) {
  if(!exact(input,['repository','descriptorHandle','currentInvocationHandle']))fail();
  const r=repository(input.repository),d=descriptor(r,input.descriptorHandle),observed=observeInvocation(input.currentInvocationHandle,runtimePort);
  const i=invocations.get(input.currentInvocationHandle);if(!sameRepository(r,i.repository))fail();
  const previous=i.requesterHandle && requesters.get(i.requesterHandle);
  if(previous){if(previous.descriptorHandle!==input.descriptorHandle)fail('SDC-DESCRIPTOR-CAS');checkRequester(previous);return {requesterHandle:i.requesterHandle,bindingRef:previous.bindingRef};}
  const capability=randomBytes(32).toString('hex'),generation=nextGeneration(r,d.sessionId);
  const value=binding(r,d,observed,hash(capability),generation);
  const bindingRef=publish(r,join(ensureNamespace(r),d.sessionId+'.'+generation+'.json'),value);
  const requesterHandle=opaque(requesters,{repository:r,descriptorHandle:input.descriptorHandle,runtimePort,
    currentInvocationHandle:input.currentInvocationHandle,bindingRef,binding:value,capability,transportRef:null});
  i.requesterHandle=requesterHandle;return {requesterHandle,bindingRef};
}

export function withSourceOwnedAuthorityContext({requesterHandle,runtimePort},callback) {
  const entry=requesters.get(requesterHandle);if(!entry||entry.runtimePort!==runtimePort||typeof callback!=='function')fail();
  checkRequester(entry);const lifetime={live:true},context=Object.freeze({requesterHandle,runtimePort,repository:entry.repository,lifetime});
  return active.run(context,()=>{try{
    const result=callback();if(result&&typeof result.then==='function')return Promise.resolve(result).finally(()=>{lifetime.live=false;});
    lifetime.live=false;return result;
  }catch(error){lifetime.live=false;throw error;}});
}

export function readSourceOwnedAuthorityContext({repository:input}) {
  const context=active.getStore();if(!context?.lifetime.live||!sameRepository(repository(input),context.repository))return unavailable();
  try{checkRequester(requesters.get(context.requesterHandle));return {status:'bound',requesterHandle:context.requesterHandle,runtimePort:context.runtimePort};}catch{return unavailable();}
}

export function checkRequester(entry) {
  if(!entry)fail();const r=repository(entry.repository),p=ports.get(entry.runtimePort);if(!p||p.disposed)fail();
  descriptor(r,entry.descriptorHandle);const bytes=readPrivate(r,entry.bindingRef),value=JSON.parse(bytes);
  if(canonical(value)!==canonical(entry.binding))fail();readPrivate(r,value.sourceRef);
  if(entry.child){
    const c=entry.child;currentProcess(c.process);currentProcess(c.parent);
    const transport=JSON.parse(readPrivate(r,entry.transportRef));
    if(canonical(transport)!==canonical(c.transport))fail();
    if(c.powerModule){readPrivate(r,c.sourceRef);if(canonical(powerControllerModule())!==canonical(c.powerModule))fail();}
    if(c.managedOriginHandle){managedOwnerPorts();const fresh=managedRequesterOwner.inspectManagedCodexRequesterChildOrigin({repository:r,originHandle:c.managedOriginHandle});
      sameOrigin(c.originObservation,fresh);}
  }else{
    const observed=observeInvocation(entry.currentInvocationHandle,entry.runtimePort);
    if(observed.invocationBindingSha256!==value.invocationBindingSha256||canonical(observed.controllerIdentity)!==canonical(value.controllerIdentity))fail();
  }
  return value;
}

export function createSignedCleanupRequesterObserver({repository:input,requesterHandle}) {
  return ({repository:requested}) => {try {
    const r=repository(input);if(!sameRepository(r,repository(requested)))fail();
    const entry=requesters.get(requesterHandle);if(!entry||!sameRepository(r,entry.repository))fail();
    if(!entry.child&&(!active.getStore()?.lifetime.live||active.getStore()?.requesterHandle!==requesterHandle))fail();
    const b=checkRequester(entry);
    return {status:'bound',requester:{sessionId:b.sessionId,descriptorSha256:b.descriptorSha256,
      ownerNonceSha256:b.ownerNonceSha256,transportRef:entry.transportRef??entry.bindingRef,
      assurance:entry.child?entry.child.assurance:invocations.get(entry.currentInvocationHandle).assurance}};
  }catch{return unavailable();}};
}

export function createSourceOwnedChildRuntimePort({repository:input}) {
  const r=repository(input),actual=observePosixProcess(process.pid);
  return runtimePortFor({repository:r,process:actual,childReader:true,disposed:false});
}

export function createRequesterTransport({requesterHandle,childInvocationHandle},runtimePort) {
  const e=requesters.get(requesterHandle),c=children.get(childInvocationHandle);if(!e||!c||c.runtimePort!==runtimePort
    ||e.runtimePort!==runtimePort||!sameRepository(e.repository,c.repository)||c.closed||c.transportHandle)fail();
  checkRequester(e);currentProcess(c.process);readPrivate(c.repository,c.sourceRef);
  if(c.parent!==invocations.get(e.currentInvocationHandle))fail();
  const r=e.repository,d=descriptor(r,e.descriptorHandle),observed=observeInvocation(e.currentInvocationHandle,runtimePort);
  const capability=randomBytes(32).toString('hex'),transportSha256=hash(capability),generation=nextGeneration(r,d.sessionId);
  const b=binding(r,d,observed,transportSha256,generation);
  const bindingRef=publish(r,join(ensureNamespace(r),d.sessionId+'.'+generation+'.json'),b);
  const transport={schema:'pipeline.session-requester-transport.v1',repositorySha256:repositoryHash(r),bindingRef,
    transportSha256,childInvocationBindingSha256:c.invocationBindingSha256,childIdentity:processIdentity(c.process),
    producerId:observed.producerId,generation};
  const transportRef=publish(r,join(ensureNamespace(r),'transports','transport-'+randomBytes(12).toString('hex')+'.json'),transport);
  const h=opaque(transports,{repository:r,capability,transportRef,transport,child:c,used:false});c.transportHandle=h;return h;
}

export function createRequesterTransportMethodFault({fault}) {
  if(!['capability-mismatch','second-frame','oversize'].includes(fault))fail();return opaque(faults,fault);
}

export function withRequesterTransportMethodFault({fault},callback) {
  if(!faults.has(fault)||!active.getStore()?.lifetime.live||typeof callback!=='function')fail();return faultScope.run(faults.get(fault),callback);
}

const POWER_CONTROLLER_SHA256 = 'fd9f8b837acd6b9008a40bed98b95eb40cc4c4006e8719539b92b7e8ed75921e';

const MANAGED_OWNER_PORTS=['createManagedCodexRequesterChildOrigin','observeManagedCodexRequesterChildOrigin',
  'readManagedCodexRequesterTransportOrigin','inspectManagedCodexRequesterChildOrigin'];

export function managedOwnerPorts() {
  if(MANAGED_OWNER_PORTS.some(name=>typeof managedRequesterOwner[name]!=='function'))fail('SDC-REQUESTER-UNAVAILABLE','managed-child-owner-port');
}

export function powerControllerModule() {
  const path=fileURLToPath(new URL('../scripts/session-power-controller.mjs',import.meta.url)),before=lstatSync(path);
  if(!before.isFile()||before.isSymbolicLink()||realpathSync(path)!==path||before.size>65536||(before.mode&0o022)!==0)fail();
  const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);let bytes;
  try{if(canonical(identity(fstatSync(fd)))!==canonical(identity(before)))fail();bytes=readFileSync(fd);
    if(canonical(identity(fstatSync(fd)))!==canonical(identity(before)))fail();}finally{closeSync(fd);}
  if(canonical(identity(lstatSync(path)))!==canonical(identity(before))||hash(bytes)!==POWER_CONTROLLER_SHA256)fail();
  return {path,sha256:POWER_CONTROLLER_SHA256,identity:identity(before)};
}

export function executableBytesSha256(path,deadline) {
  const before=lstatSync(path);if(!before.isFile()||before.isSymbolicLink()||realpathSync(path)!==path)fail();
  const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW),hasher=createHash('sha256');let size=0;
  try{if(canonical(identity(before))!==canonical(identity(fstatSync(fd))))fail();
    const buffer=Buffer.alloc(65536);while(true){if(performance.now()>deadline)fail();const n=readSync(fd,buffer,0,buffer.length,null);
      if(n===0)break;size+=n;if(size>before.size)fail();hasher.update(buffer.subarray(0,n));}
    if(size!==before.size||canonical(identity(before))!==canonical(identity(fstatSync(fd))))fail();
  }finally{closeSync(fd);}
  if(canonical(identity(before))!==canonical(identity(lstatSync(path))))fail();return hasher.digest('hex');
}

export function sameOrigin(expected,observed) {
  if(!sameProcess(expected.controllerIdentity,observed.controllerIdentity)||!sameProcess(expected.childIdentity,observed.childIdentity))fail();
  const strip=value=>Object.fromEntries(Object.entries(value).filter(([key])=>!['controllerIdentity','childIdentity'].includes(key)));
  if(canonical(strip(expected))!==canonical(strip(observed)))fail();
}

/** Actual private invocation/requester observation. It cannot issue a handle or grant launch authority. */
export function inspectSourceOwnedRequesterInvocation(input) {
  if(!exact(input,['repository','currentInvocationHandle','runtimePort']))fail();
  const r=repository(input.repository),i=invocations.get(input.currentInvocationHandle);
  if(!i||i.port!==input.runtimePort||!sameRepository(r,i.repository))fail();
  const observed=observeInvocation(input.currentInvocationHandle,input.runtimePort);
  const entry=requesters.get(i.requesterHandle);
  if(!entry||entry.currentInvocationHandle!==input.currentInvocationHandle||entry.runtimePort!==input.runtimePort
    ||!sameRepository(r,entry.repository))fail();
  const b=checkRequester(entry),d=descriptor(r,entry.descriptorHandle);
  if(b.invocationBindingSha256!==observed.invocationBindingSha256
    ||b.sessionId!==d.sessionId||b.descriptorSha256!==d.descriptorSha256||b.ownerNonceSha256!==d.ownerNonceSha256)fail('SDC-DESCRIPTOR-CAS');
  const sourceRef=Object.freeze({...observed.sourceRef});
  const currentRequester=Object.freeze({sessionId:d.sessionId,descriptorSha256:d.descriptorSha256,
    ownerNonceSha256:d.ownerNonceSha256,transportRef:Object.freeze({...entry.transportRef??entry.bindingRef}),assurance:observed.assurance});
  return Object.freeze({status:'bound',descriptorHandle:entry.descriptorHandle,requesterHandle:i.requesterHandle,
    sourceRef,invocationBindingSha256:observed.invocationBindingSha256,assurance:observed.assurance,controllerIdentity:Object.freeze({...observed.controllerIdentity}),currentRequester});
}

/** Actual active private context only. A transported child has no local parent invocation handle. */
export function inspectSourceOwnedCurrentAuthorityContext(input) {
  if(!exact(input,['repository']))fail();
  const r=repository(input.repository),context=active.getStore();
  if(!context?.lifetime.live||!sameRepository(r,context.repository))return unavailable();
  const entry=requesters.get(context.requesterHandle);
  if(!entry||entry.runtimePort!==context.runtimePort||!sameRepository(r,entry.repository))fail();
  if(entry.currentInvocationHandle){
    const observed=inspectSourceOwnedRequesterInvocation({repository:r,currentInvocationHandle:entry.currentInvocationHandle,runtimePort:entry.runtimePort});
    return Object.freeze({...observed,currentInvocationHandle:entry.currentInvocationHandle,runtimePort:entry.runtimePort});
  }
  if(!entry.child)fail();
  const b=checkRequester(entry),d=descriptor(r,entry.descriptorHandle),child=entry.child;
  currentProcess(child.process);readPrivate(r,child.sourceRef);
  if(b.sessionId!==d.sessionId||b.descriptorSha256!==d.descriptorSha256||b.ownerNonceSha256!==d.ownerNonceSha256)fail('SDC-DESCRIPTOR-CAS');
  return Object.freeze({status:'bound',descriptorHandle:entry.descriptorHandle,requesterHandle:context.requesterHandle,
    currentInvocationHandle:null,runtimePort:entry.runtimePort,sourceRef:Object.freeze({...child.sourceRef}),
    invocationBindingSha256:child.transport.childInvocationBindingSha256,
    controllerIdentity:Object.freeze(processIdentity(child.process)),assurance:child.assurance,
    currentRequester:Object.freeze({sessionId:d.sessionId,descriptorSha256:d.descriptorSha256,ownerNonceSha256:d.ownerNonceSha256,
      transportRef:Object.freeze({...entry.transportRef}),assurance:child.assurance})});
}

export function managedRequesterSource(r,handle) {
  if(typeof managedRequesterOwner.isOwnedManagedCodexInvocationContext!=='function'
    ||typeof managedRequesterOwner.inspectManagedCodexInvocationContext!=='function'
    ||managedRequesterOwner.isOwnedManagedCodexInvocationContext(handle,{repository:r})!==true)fail('SDC-REQUESTER-UNAVAILABLE','managed-owner-context');
  const source=managedRequesterOwner.inspectManagedCodexInvocationContext({repository:r,invocationHandle:handle});
  if(!exact(source,['repository','controller','sourceRef','invocationBindingSha256','descriptorHandle','producerId','assurance'])
    ||!sameRepository(repository(source.repository),r)||source.producerId!=='managed-codex'||!source.descriptorHandle
    ||!SHA.test(source.invocationBindingSha256)||!['controlled-unit-method','physical-readback','native-bound'].includes(source.assurance))fail('SDC-REQUESTER-UNAVAILABLE','managed-source-observation');
  descriptor(r,source.descriptorHandle);currentProcess(source.controller);readPrivate(r,source.sourceRef);
  if(source.assurance!=='controlled-unit-method')managedOwnerPorts();
  return {...source,assurance:source.assurance==='controlled-unit-method'?'controlled-unit-method':'physical-readback'};
}

export const OSV_CODES=new Set(['OSV-OWNER-UNAVAILABLE','OSV-COURSE-UNAVAILABLE',
  'OSV-ASSOCIATION-UNAVAILABLE','OSV-INPUT-DRIFT','OSV-EXCHANGE-UNAVAILABLE',
  'OSV-REPLAY','OSV-EXPIRED','OSV-VERIFY-FAILED','OSV-TERMINAL-UNAVAILABLE']);

export function osvFail(code='OSV-EXCHANGE-UNAVAILABLE') {
  const error=new Error('owned verification unavailable');error.name='SessionAuthorityError';
  error.code=OSV_CODES.has(code)?code:'OSV-EXCHANGE-UNAVAILABLE';throw error;
}

export function osvExact(value,keys){if(!exact(value,keys))osvFail();return value;}

export function osvSame(a,b){if(canonical(a)!==canonical(b))osvFail('OSV-INPUT-DRIFT');}

// Windows OSV custody only. Native observations are facts, never requester grants.
const osvWindowsStores=new Map(),osvWindowsPrivateFacts=new Map();

export function osvWindowsStorage(r){
  repository(r);const key=repositoryHash(r);let handle=osvWindowsStores.get(key);
  if(!handle){handle=windowsRequesterRuntime.createWindowsRequesterStorage({repository:r});osvWindowsStores.set(key,handle);}return handle;
}

function osvWindowsRemember(r,ref,nativeFactsSha256){
  const key=repositoryHash(r)+':'+ref.path,old=osvWindowsPrivateFacts.get(key);
  if(!SHA.test(nativeFactsSha256)||old&&(old.sha256!==ref.sha256||old.size!==ref.size||old.nativeFactsSha256!==nativeFactsSha256))osvFail('OSV-INPUT-DRIFT');
  osvWindowsPrivateFacts.set(key,{sha256:ref.sha256,size:ref.size,nativeFactsSha256});
}

export function osvWindowsPrivate(r,ref){
  osvExact(ref,['path','sha256','size']);
  if(typeof ref.path!=='string'||!ref.path.startsWith('.git/agent-pipeline/')||ref.path.includes('\\')
    ||ref.path.split('/').some(part=>!part||part==='.'||part==='..')||!SHA.test(ref.sha256)
    ||!Number.isSafeInteger(ref.size)||ref.size<0||ref.size>MAX)osvFail('OSV-INPUT-DRIFT');
  // Existing managed task sources are outside the requester adapter's fixed
  // namespace. Read them through the same native private-file backend rather
  // than widening adapter publication/removal routes or fabricating a ref.
  // The repository root bounds the human-controlled ancestors above it (PO decision 2026-10-17); only a private file that
  // lexically lies inside r.primaryRoot gets that boundary, every other path keeps every strict check.
  const file=join(r.commonDir,ref.path.slice(5));
  const result=ref.path.startsWith('.git/agent-pipeline/run/session-requesters/')
    ?windowsRequesterRuntime.readWindowsRequesterPrivateRef({storage:osvWindowsStorage(r),ref})
    :osvWindowsRead(file,MAX,true,osvWindowsBoundary(file,r.primaryRoot));
  if(result.bytes.length!==ref.size||hash(result.bytes)!==ref.sha256)osvFail('OSV-INPUT-DRIFT');
  osvWindowsRemember(r,ref,result.nativeFactsSha256);return result;
}

export function osvObservedProcess(pid){
  if(process.platform!=='win32')return observePosixProcess(pid);
  const result=observeNativeWindowsProcess({pid});if(result.status!=='present')osvFail('OSV-OWNER-UNAVAILABLE');return result.process;
}

export function osvSameProcess(a,b){
  if(process.platform!=='win32')return sameProcess(a,b);
  // Foreign cwd is explicitly unavailable. Check own cwd separately and join
  // foreign cwd ONLY to the genuine adapter's original Source spawn record.
  return a?.platform==='win32'&&b?.platform==='win32'
    &&sameNativeWindowsProcess({...a,cwd:null},{...b,cwd:null});
}

// Directories strictly above the repository root are human-controlled: observed and hashed, never refused. Returns root
// only when path lexically lies strictly inside it (case-insensitive, backslash-delimited); otherwise null keeps strict.
export function osvWindowsBoundary(path,root){
  if(typeof path!=='string'||typeof root!=='string')return null;
  const base=root.replace(/\\+$/u,'');
  return path.length>base.length&&path.toLowerCase().startsWith(base.toLowerCase()+'\\')?root:null;
}

function osvWindowsAncestors(path,boundaryRoot=null){
  const rows=[];let cursor=dirname(path);while(true){const native=observeWindowsAuthorityAncestor(boundaryRoot?{path:cursor,boundaryRoot}:{path:cursor});
    rows.push({path:cursor,nativeFacts:native.nativeFacts,nativeFactsSha256:native.nativeFactsSha256,helperSha256:native.helperSha256});
    const parent=dirname(cursor);if(parent===cursor)break;cursor=parent;}return rows;
}

export function osvWindowsRead(path,maxBytes,privateFile=false,boundaryRoot=null){
  if(typeof path!=='string'||!isAbsolute(path)||resolve(path)!==path||path.startsWith('\\\\'))osvFail('OSV-INPUT-DRIFT');
  const before=osvWindowsAncestors(path,boundaryRoot);
  const result=privateFile?readWindowsOwnedAuthorityFile({path,maxBytes:Math.min(maxBytes,1048576)}):readWindowsAuthoritySourceModule({path,maxBytes:Math.min(maxBytes,1048576)});
  osvSame(before,osvWindowsAncestors(path,boundaryRoot));return result;
}
