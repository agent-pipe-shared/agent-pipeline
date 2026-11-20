// SPDX-License-Identifier: SUL-1.0
// Guard module "session-requester-bridge-support" (layer 0), split out of session-requester-bridge.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, realpathSync, writeSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { performance } from "node:perf_hooks";
import { Socket } from "node:net";
import { fileURLToPath } from "node:url";
import { canonical } from "./po-approval-proof.mjs";
import { discoverRepository, loadSessionDescriptor } from "./worktree-lifecycle.mjs";
import { sameProcess as sameLinuxProcess } from "./codex-host-process-journal.mjs";
import * as managedRequesterOwner from "./codex-host-process-journal.mjs";
import { sameNativeDarwinProcess, assertDarwinInheritedRequesterSocket } from "./darwin-native-process-observer.mjs";
import { observeNativePlatformProcess } from "./native-platform-process-observer.mjs";
import * as windowsRequesterRuntime from "./windows-requester-runtime.mjs";
import { observeNativeWindowsProcess, sameNativeWindowsProcess } from "./windows-native-process-observer.mjs";
import { parseStrictJson } from "./governance-event.mjs";

export const SHA = /^[a-f0-9]{64}$/u, ID = /^[A-Za-z0-9][A-Za-z0-9._-]{2,79}$/u;

export const MAX = 16384, TIMEOUT = 2000;

export const descriptors = new WeakMap(), invocations = new WeakMap(), ports = new WeakMap();

export const requesters = new WeakMap(), children = new WeakMap(), transports = new WeakMap(), faults = new WeakMap();

export const active = new AsyncLocalStorage(), faultScope = new AsyncLocalStorage();

export const usedChannels = new Set(), ownedChildren = new WeakSet();

export const powerChildCaptures=new WeakMap(), childOriginExchanges=new WeakMap();

export const powerControllerCaptures=new Set();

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

export function pathFor(r,path) {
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

export function observedPosixCwd(observed){return process.platform==='darwin'?currentProcess(observed).cwd:realpathSync('/proc/'+observed.pid+'/cwd');}

export function observedPosixArgv(observed){
  if(process.platform==='darwin')return [...currentProcess(observed).argv];
  const bytes=readFileSync('/proc/'+observed.pid+'/cmdline');if(bytes.length>65536)osvFail('OSV-INPUT-DRIFT');
  const argv=new TextDecoder('utf-8',{fatal:true}).decode(bytes).split('\0');
  if(argv.pop()!=='')osvFail('OSV-INPUT-DRIFT');return argv;
}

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

export function nextGeneration(r,sessionId) {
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

export function createRequesterTransportMethodFault({fault}) {
  if(!['capability-mismatch','second-frame','oversize'].includes(fault))fail();return opaque(faults,fault);
}

export function withRequesterTransportMethodFault({fault},callback) {
  if(!faults.has(fault)||!active.getStore()?.lifetime.live||typeof callback!=='function')fail();return faultScope.run(faults.get(fault),callback);
}

const POWER_CONTROLLER_SHA256 = 'fd9f8b837acd6b9008a40bed98b95eb40cc4c4006e8719539b92b7e8ed75921e';

const MANAGED_OWNER_PORTS=['createManagedCodexRequesterChildOrigin','observeManagedCodexRequesterChildOrigin',
  'readManagedCodexRequesterTransportOrigin','inspectManagedCodexRequesterChildOrigin'];

const ORIGIN_KEYS=['schema','repositorySha256','sourceRef','invocationBindingSha256','controllerIdentity',
  'operationBindingSha256','association','memberRefSha256','requesterBindingSha256','childSourceRef',
  'childInvocationBindingSha256','childIdentity','assurance'];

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

export function originalRequesterSubject(entry,assurance) {
  const d=descriptor(entry.repository,entry.descriptorHandle);
  return {sessionId:d.sessionId,descriptorSha256:d.descriptorSha256,ownerNonceSha256:d.ownerNonceSha256,
    transportRef:{...entry.bindingRef},assurance};
}

const STARTUP_ACK_KEYS=['schema','type','activationNonce','adapterId','platform','hostBootId',
  'controllerPid','controllerStart','controllerExecutableSha256','childPid','childStart','childExecutableSha256','handleId','startedAt'];

export const ACK_TIMEOUT=5000;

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

export function powerProcessProjection(process,deadline) {
  const observed=currentProcess(process),boot=readFileSync('/proc/sys/kernel/random/boot_id','utf8').trim().toLowerCase();
  if(!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u.test(boot)||hash(boot)!==observed.bootSha256)fail();
  const executableSha256=executableBytesSha256(observed.executable,deadline);currentProcess(observed);
  return {pid:observed.pid,start:'linux:'+boot+':'+observed.start,executableSha256,hostBootId:'linux:'+boot};
}

export function controllerSelector(value,c,deadline) {
  if(!exact(value,['pid','start','executableSha256'])||!Number.isSafeInteger(value.pid)||value.pid<1
    ||typeof value.start!=='string'||!SHA.test(value.executableSha256))fail();
  const actual=powerProcessProjection(c.process,deadline);
  if(value.pid!==actual.pid||value.start!==actual.start||value.executableSha256!==actual.executableSha256)fail();return actual;
}

// The actual Source writer emits an ordinary JSON.stringify line. Retain that
// insertion order, not sorted canonical JSON. Roundtrip parity also rejects
// duplicate (including escaped) keys without inventing a second JSON grammar.
export function decodeStartupAcknowledgement(bytes) {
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

export function readCapturedStartupLine(channel,deadline) {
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

export function inspectSourceOwnedRequesterChildOriginExchange(input) {
  if(!exact(input,['repository','exchangeHandle']))fail();
  const r=repository(input.repository),x=childOriginExchanges.get(input.exchangeHandle);
  if(!x||!x.live||!sameRepository(r,x.repository))fail();
  const value=x.observe();
  return Object.freeze({...value,phase:x.phase,challengeSha256:x.challengeSha256,capabilitySha256:x.capabilitySha256,
    transportRef:Object.freeze({...x.transportRef}),originObservation:x.originObservation===null?null:Object.freeze(structuredClone(x.originObservation))});
}

export function originObservation(value,context) {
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

export function sameOrigin(expected,observed) {
  if(!sameProcess(expected.controllerIdentity,observed.controllerIdentity)||!sameProcess(expected.childIdentity,observed.childIdentity))fail();
  const strip=value=>Object.fromEntries(Object.entries(value).filter(([key])=>!['controllerIdentity','childIdentity'].includes(key)));
  if(canonical(strip(expected))!==canonical(strip(observed)))fail();
}

export function parentChallenge(channel,deadline) {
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

export function transportChannel(fd) {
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

// Retirement observation is a separate terminal-only domain. Normal descriptor,
// requester, transport and launch predicates remain active-descriptor checks.
export const retiredOwnerTerminalContext=new AsyncLocalStorage();

// Inert Source fragment; not application-ready and never imported by author.
// This transport core is composed into the requester only after the issuer's
// original operation/member physical-floor ABI is closed.
export const OSV_WIRE_MAX=4*1024*1024, OSV_FRAME_LIMIT=20, OSV_TTL_MAX=120000;

export const OSV_CODES=new Set(['OSV-OWNER-UNAVAILABLE','OSV-COURSE-UNAVAILABLE',
  'OSV-ASSOCIATION-UNAVAILABLE','OSV-INPUT-DRIFT','OSV-EXCHANGE-UNAVAILABLE',
  'OSV-REPLAY','OSV-EXPIRED','OSV-VERIFY-FAILED','OSV-TERMINAL-UNAVAILABLE']);

export const osvAttempts=new WeakMap(), osvExchanges=new WeakMap(), osvChildContexts=new WeakMap();

export function osvFail(code='OSV-EXCHANGE-UNAVAILABLE') {
  const error=new Error('owned verification unavailable');error.name='SessionAuthorityError';
  error.code=OSV_CODES.has(code)?code:'OSV-EXCHANGE-UNAVAILABLE';throw error;
}

export function osvExact(value,keys){if(!exact(value,keys))osvFail();return value;}

export function osvSame(a,b){if(canonical(a)!==canonical(b))osvFail('OSV-INPUT-DRIFT');}

export function osvSameFloor(a,b){
  if(!osvSameProcess(a.controllerIdentity,b.controllerIdentity))osvFail('OSV-INPUT-DRIFT');
  const strip=value=>Object.fromEntries(Object.entries(value).filter(([key])=>key!=='controllerIdentity'));
  osvSame(strip(a),strip(b));
}

export function osvDeadline(remaining){
  if(!Number.isSafeInteger(remaining)||remaining<1||remaining>OSV_TTL_MAX)osvFail('OSV-EXPIRED');
  return performance.now()+remaining;
}

export function osvRemaining(deadline){const n=Math.floor(deadline-performance.now());if(n<1)osvFail('OSV-EXPIRED');return n;}

// One strict, bounded line protocol on the actual Source-created duplex pipe.
// No caller frame parser, socket factory, timing callback or successful return
// can replace the real channel. Extra bytes/frames are never silently dropped.
export function osvWire(socket,deadline,abortController=null){
  if(!socket||socket.destroyed||!socket.readable||!socket.writable)osvFail();
  let buffer=Buffer.alloc(0),readCount=0,writeCount=0,pending=null,ended=false,closedError=null,finished=false;
  const frames=[];
  const expiry=setTimeout(()=>close('OSV-EXPIRED'),osvRemaining(deadline));
  function close(code='OSV-EXCHANGE-UNAVAILABLE'){
    if(closedError||finished)return;closedError=code;ended=true;clearTimeout(expiry);
    abortController?.abort();if(pending){const {reject}=pending;pending=null;reject(Object.assign(new Error('owned verification unavailable'),{name:'SessionAuthorityError',code}));}
    socket.destroy();
  }
  function decode(bytes){
    const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes),value=JSON.parse(text);
    if(canonical(value)+'\n'!==text)osvFail();return value;
  }
  function deliver(){
    if(!pending||frames.length===0)return;const {resolve}=pending;pending=null;resolve(frames.shift());
  }
  socket.on('data',chunk=>{
    try{
      osvRemaining(deadline);if(ended||!Buffer.isBuffer(chunk))osvFail();
      buffer=Buffer.concat([buffer,chunk]);if(buffer.length>OSV_WIRE_MAX)osvFail();
      while(true){const end=buffer.indexOf(10);if(end<0)break;
        if(++readCount>OSV_FRAME_LIMIT)osvFail('OSV-REPLAY');
        const frame=decode(buffer.subarray(0,end+1));buffer=buffer.subarray(end+1);
        frames.push(frame);if(frames.length>1)osvFail('OSV-REPLAY');deliver();
      }
    }catch(error){close(OSV_CODES.has(error?.code)?error.code:'OSV-EXCHANGE-UNAVAILABLE');}
  });
  socket.once('error',()=>close());socket.once('end',()=>close());socket.once('close',()=>close());socket.resume();
  return Object.freeze({
    async read(){osvRemaining(deadline);if(closedError)osvFail(closedError);if(pending)osvFail('OSV-REPLAY');
      if(frames.length)return frames.shift();return new Promise((resolve,reject)=>{pending={resolve,reject};});},
    async write(value){
      osvRemaining(deadline);if(closedError)osvFail(closedError);if(++writeCount>OSV_FRAME_LIMIT)osvFail('OSV-REPLAY');
      const bytes=Buffer.from(canonical(value)+'\n');if(bytes.length>OSV_WIRE_MAX)osvFail();
      await new Promise((resolve,reject)=>socket.write(bytes,error=>error?reject(error):resolve()));
      osvRemaining(deadline);
    },
    check(){osvRemaining(deadline);if(closedError||ended||socket.destroyed)osvFail(closedError??'OSV-EXCHANGE-UNAVAILABLE');},
    close(){close();},
    revoke(){clearTimeout(expiry);abortController?.abort();socket.destroy();},
    finish(){if(pending||buffer.length||frames.length)osvFail('OSV-REPLAY');finished=true;clearTimeout(expiry);socket.destroy();},
  });
}

export function osvInheritedSocket(){
  if(usedChannels.has(4)||!['linux','darwin'].includes(process.platform))osvFail();usedChannels.add(4);
  const stat=fstatSync(4);if(!(stat.isFIFO()||stat.isSocket()))osvFail();
  if(process.platform==='darwin'){const socket=new Socket({fd:4,readable:true,writable:true});socket.pause();
    try{assertDarwinInheritedRequesterSocket(4);return socket;}catch(error){socket.destroy();throw error;}}
  const info=readFileSync('/proc/self/fdinfo/4','utf8'),flags=/^flags:\s+([0-7]+)$/mu.exec(info);
  if(!flags||(Number.parseInt(flags[1],8)&constants.O_NONBLOCK)===0)osvFail();
  return new Socket({fd:4,readable:true,writable:true});
}

/**
 * Native Windows greenfield: the only shell lane that admits a Pipeline script there is Git Bash, where an unquoted backslash path does not survive,
 * so a script is usually started with forward slashes, while Node resolves process.argv[1] to backslashes. One file, two spellings: a separator
 * difference is no drift, every other byte still has to match. The bytes of the file itself are authenticated separately (osvPhysicalRef).
 */
export function windowsSameArgvPath(observed,expected){
  return typeof observed==='string'&&typeof expected==='string'&&observed.replaceAll('/','\\')===expected.replaceAll('/','\\');
}

/** The argv the owner route expects, spelling its own module the way the process was really started (Windows only; POSIX stays byte-exact). */
export function ownerRouteExpectedArgv({platform=process.platform,argv0,execArgv,module,args,observedArgv}){
  const token=Array.isArray(observedArgv)?observedArgv[1+execArgv.length]:undefined;
  return [argv0,...execArgv,platform==='win32'&&windowsSameArgvPath(token,module)?token:module,...args];
}

/** The --root token against the normalized root: same separator rule, Windows only. */
export function ownerRouteRootArgumentMatches({platform=process.platform,argument,root}){
  return platform==='win32'?windowsSameArgvPath(argument,root):argument===root;
}

export function osvOriginData(c){
  return {binding:c.data.binding,bindingSha256:c.data.bindingSha256,capture:{kind:c.kind,
    controllerIdentity:c.controller,childIdentity:c.process,childSourceRef:c.sourceRef,
    childInvocationBindingSha256:c.invocationBindingSha256},
    capabilitySha256:c.data.binding.requesterFloor.bindingTransportSha256,challengeSha256:c.challengeSha256};
}

export function osvProof(secret,request,response){return digest({schema:'pipeline.owned-verification.proof.v1',secret,request,response});}

export function osvCaptureOutput(stream){
  const hasher=createHash('sha256');let bytes=0,exceeded=false;
  stream.on('data',chunk=>{bytes+=chunk.length;if(bytes>16777216)exceeded=true;hasher.update(chunk);});
  return ()=>({sha256:hasher.digest('hex'),bytes,exceeded});
}

export async function osvChildFinish(c){
  c.finished=true;c.live=false;clearTimeout(c.expiry);const x=osvExchanges.get(c.exchange);if(x)x.live=false;
  c.secret=null;await c.wire.finish();
}

export function osvRecordDigest(value,key){const {[key]:claimed,...body}=value;if(digest(body)!==claimed)osvFail('OSV-TERMINAL-UNAVAILABLE');}

export async function osvCloseChild(c,deadline){
  if(c.closed)return c.closeValue;
  const wait=ms=>new Promise(resolve=>{const timer=setTimeout(()=>resolve(null),ms);c.close.then(value=>{clearTimeout(timer);resolve(value);});});
  const remaining=Math.max(1,Math.floor(deadline-performance.now()));const value=await wait(remaining);if(value)return value;
  c.wire?.revoke();try{currentProcess(c.process);c.child.kill('SIGTERM');}catch{}
  if(await wait(750))osvFail('OSV-EXPIRED');
  try{currentProcess(c.process);c.child.kill('SIGKILL');}catch{}
  await wait(750);osvFail(c.closed?'OSV-EXPIRED':'OSV-TERMINAL-UNAVAILABLE');
}

// Windows OSV custody only. Native observations are facts, never requester grants.
const osvWindowsStores=new Map(),osvWindowsPrivateFacts=new Map();

export function osvWindowsStorage(r){
  repository(r);const key=repositoryHash(r);let handle=osvWindowsStores.get(key);
  if(!handle){handle=windowsRequesterRuntime.createWindowsRequesterStorage({repository:r});osvWindowsStores.set(key,handle);}return handle;
}

export function osvWindowsRemember(r,ref,nativeFactsSha256){
  const key=repositoryHash(r)+':'+ref.path,old=osvWindowsPrivateFacts.get(key);
  if(!SHA.test(nativeFactsSha256)||old&&(old.sha256!==ref.sha256||old.size!==ref.size||old.nativeFactsSha256!==nativeFactsSha256))osvFail('OSV-INPUT-DRIFT');
  osvWindowsPrivateFacts.set(key,{sha256:ref.sha256,size:ref.size,nativeFactsSha256});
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

export function osvWindowsSpawnCurrent(c){
  const origin=windowsRequesterRuntime.readWindowsRequesterSpawnOrigin({child:c.child});
  if(origin.pid!==c.process.pid||origin.stdioSlot!==4||origin.executable!==c.entry.executable.path
    ||origin.cwd!==c.entry.cwd||origin.modulePath!==c.entry.module.path||origin.moduleSha256!==c.entry.module.sha256
    ||origin.moduleNativeFacts!==c.entry.module.identity.nativeFacts)osvFail('OSV-INPUT-DRIFT');
  osvSame(origin.argv,c.entry.argv);if(c.windowsSpawnOrigin)osvSame(origin,c.windowsSpawnOrigin);
  const child=osvObservedProcess(c.process.pid),parent=osvObservedProcess(process.pid);
  if(!osvSameProcess(child,c.process)||!osvSameProcess(parent,c.controller)
    ||child.parentPid!==parent.pid||child.parentStart!==parent.start
    ||child.parentPrincipalSid!==parent.principalSid||child.principalSid!==parent.principalSid
    ||child.sessionId!==parent.sessionId||child.bootIdentity!==parent.bootIdentity
    ||parent.cwd!==c.entry.cwd)osvFail('OSV-INPUT-DRIFT');
  osvSame(child.argv,[c.entry.executable.path,...c.entry.argv]);
}

export function osvWindowsWire(port,deadline,controller=null){
  const expiry=setTimeout(()=>{controller?.abort();port.revoke();},osvRemaining(deadline));
  const aborted=()=>controller?.abort();port.signal.addEventListener('abort',aborted,{once:true});
  const closed=()=>{clearTimeout(expiry);port.signal.removeEventListener('abort',aborted);};
  return Object.freeze({async read(){osvRemaining(deadline);port.check();const line=await port.readLine();osvRemaining(deadline);return parseStrictJson(Buffer.from(line));},
    async write(value){osvRemaining(deadline);await port.writeLine(canonical(value));osvRemaining(deadline);},
    check(){osvRemaining(deadline);port.check();},close(){closed();port.revoke();},revoke(){closed();controller?.abort();port.revoke();},
    async finish(){await port.finish();closed();}});
}

// Initial approved Controller custody is a Source event, never a portable grant.
export const approvedControllerRuntimes=new Map();

// ---- Continuity owner route (PO decision D231, option A, 2026-11-01) --------------------------------------------------
// A second fixed production issuer, mirroring the approved-controller precedent above. A plain-terminal process may own the
// State write of exactly six Close-route entries (C28 added the retire pair of a declined acceptance), in exactly one closed script, only AFTER the Close lifecycle has started.
// Owner identity is a FRESH per-invocation descriptor (controller-<random>): neither the host session nor the hook-observed
// owner (documented as unauthenticated). The issuer admits nothing else: it reads no caller JSON, takes no session/PID input.
export const OWNER_ROUTE_ENTRIES=Object.freeze(['continuity-result-bootstrap-plan','continuity-result-bootstrap-apply','continuity-result-retire-plan','continuity-result-retire-apply','continuity-result-close-plan','continuity-result-close-apply']);

export const OWNER_ROUTE_SCHEMA='pipeline.continuity-owner-route-invocation.v1';

export const OWNER_ROUTE_PRODUCER='continuity-owner-route';

export const ownerRouteRuntimes=new Map();

export function ownerRouteRefuse(code,reason){const error=new Error(reason);error.name='SessionAuthorityError';error.code=code;error.reason=reason;throw error;}

export const ownerRouteRefusal=error=>typeof error?.code==='string'&&error.code.startsWith('COR-');

export function ownerRouteValidRoot(rootDir){
  if(typeof rootDir!=='string'||!isAbsolute(rootDir)||resolve(rootDir)!==rootDir)osvFail('OSV-OWNER-UNAVAILABLE');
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
