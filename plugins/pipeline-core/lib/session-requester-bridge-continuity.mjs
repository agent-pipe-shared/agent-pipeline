// SPDX-License-Identifier: SUL-1.0
// Guard module "session-requester-bridge-continuity" (layer 1), split out of session-requester-bridge.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { Socket } from "node:net";
import { fileURLToPath } from "node:url";
import { canonical } from "./po-approval-proof.mjs";
import { hostDigest as processArgvDigest } from "./codex-host-process-journal.mjs";
import * as managedRequesterOwner from "./codex-host-process-journal.mjs";
import { sameNativeDarwinProcess, assertDarwinInheritedRequesterSocket } from "./darwin-native-process-observer.mjs";
import * as continuityVerificationIssuer from "./onboarding-continuity.mjs";
import * as windowsRequesterRuntime from "./windows-requester-runtime.mjs";
import { inspectWindowsAuthoritySourceImage } from "./windows-owned-authority-backend.mjs";
import { parseStrictJson } from "./governance-event.mjs";
import { validateVerifySuiteReceipt } from "./verify-resume.mjs";
import { validateVerifyCaseCompletionPolicy, validateVerifyCaseCompletionAttestation, verifyCaseCompletionPolicySha256 } from "./verify-case-completion-receipt.mjs";
import { OSV_CODES, SHA, TIMEOUT, active, binding, checkRequester, currentProcess, digest, ensureNamespace, executableBytesSha256, hash, identity, inspectSourceOwnedCurrentAuthorityContext, invocations, object, observePosixProcess, opaque, osvExact, osvFail, osvObservedProcess, osvSame, osvSameProcess, osvWindowsPrivate, osvWindowsRead, osvWindowsStorage, ownedChildren, publish, readPrivate, repository, requesters, sameProcess, sameRepository, usedChannels } from "./session-requester-bridge-core.mjs";

function observedPosixCwd(observed){return process.platform==='darwin'?currentProcess(observed).cwd:realpathSync('/proc/'+observed.pid+'/cwd');}

function observedPosixArgv(observed){
  if(process.platform==='darwin')return [...currentProcess(observed).argv];
  const bytes=readFileSync('/proc/'+observed.pid+'/cmdline');if(bytes.length>65536)osvFail('OSV-INPUT-DRIFT');
  const argv=new TextDecoder('utf-8',{fatal:true}).decode(bytes).split('\0');
  if(argv.pop()!=='')osvFail('OSV-INPUT-DRIFT');return argv;
}

// Inert Source fragment; not application-ready and never imported by author.
// This transport core is composed into the requester only after the issuer's
// original operation/member physical-floor ABI is closed.
const OSV_WIRE_MAX=4*1024*1024, OSV_FRAME_LIMIT=20, OSV_TTL_MAX=120000;

const osvAttempts=new WeakMap(), osvExchanges=new WeakMap(), osvChildContexts=new WeakMap();

function osvSameFloor(a,b){
  if(!osvSameProcess(a.controllerIdentity,b.controllerIdentity))osvFail('OSV-INPUT-DRIFT');
  const strip=value=>Object.fromEntries(Object.entries(value).filter(([key])=>key!=='controllerIdentity'));
  osvSame(strip(a),strip(b));
}

function osvDeadline(remaining){
  if(!Number.isSafeInteger(remaining)||remaining<1||remaining>OSV_TTL_MAX)osvFail('OSV-EXPIRED');
  return performance.now()+remaining;
}

function osvRemaining(deadline){const n=Math.floor(deadline-performance.now());if(n<1)osvFail('OSV-EXPIRED');return n;}

// One strict, bounded line protocol on the actual Source-created duplex pipe.
// No caller frame parser, socket factory, timing callback or successful return
// can replace the real channel. Extra bytes/frames are never silently dropped.
function osvWire(socket,deadline,abortController=null){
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

function osvInheritedSocket(){
  if(usedChannels.has(4)||!['linux','darwin'].includes(process.platform))osvFail();usedChannels.add(4);
  const stat=fstatSync(4);if(!(stat.isFIFO()||stat.isSocket()))osvFail();
  if(process.platform==='darwin'){const socket=new Socket({fd:4,readable:true,writable:true});socket.pause();
    try{assertDarwinInheritedRequesterSocket(4);return socket;}catch(error){socket.destroy();throw error;}}
  const info=readFileSync('/proc/self/fdinfo/4','utf8'),flags=/^flags:\s+([0-7]+)$/mu.exec(info);
  if(!flags||(Number.parseInt(flags[1],8)&constants.O_NONBLOCK)===0)osvFail();
  return new Socket({fd:4,readable:true,writable:true});
}

export function osvPhysical(ref){
  if(process.platform==='win32'){osvWindowsPhysical(ref);return;}
  osvExact(ref,['path','sha256','size','identity']);
  osvExact(ref.identity,['dev','ino','mode','uid','gid','nlink']);
  if(typeof ref.path!=='string'||!isAbsolute(ref.path)||resolve(ref.path)!==ref.path
    ||!SHA.test(ref.sha256)||!Number.isSafeInteger(ref.size)||ref.size<0||ref.size>268435456
    ||ref.identity.nlink!==1)osvFail('OSV-INPUT-DRIFT');
  let cursor=dirname(ref.path);const ancestors=[];
  while(true){const s=lstatSync(cursor);if(!s.isDirectory()||s.isSymbolicLink()||realpathSync(cursor)!==cursor
      ||(s.mode&0o022)!==0)osvFail('OSV-INPUT-DRIFT');
    ancestors.push({path:cursor,dev:s.dev,ino:s.ino,mode:s.mode,uid:s.uid,gid:s.gid});
    const parent=dirname(cursor);if(parent===cursor)break;cursor=parent;}
  const before=lstatSync(ref.path);if(!before.isFile()||before.isSymbolicLink()||realpathSync(ref.path)!==ref.path
    ||before.size!==ref.size||(before.mode&0o022)!==0
    ||Object.keys(ref.identity).some(k=>before[k]!==ref.identity[k]))osvFail('OSV-INPUT-DRIFT');
  const fd=openSync(ref.path,constants.O_RDONLY|constants.O_NOFOLLOW),hasher=createHash('sha256');
  try{
    osvSame(identity(before),identity(fstatSync(fd)));const block=Buffer.alloc(65536);let at=0;
    while(at<ref.size){const n=readSync(fd,block,0,Math.min(block.length,ref.size-at),at);if(n===0)osvFail('OSV-INPUT-DRIFT');hasher.update(block.subarray(0,n));at+=n;}
    if(readSync(fd,block,0,1,at)!==0)osvFail('OSV-INPUT-DRIFT');
    osvSame(identity(before),identity(fstatSync(fd)));osvSame(identity(before),identity(lstatSync(ref.path)));
    if(hasher.digest('hex')!==ref.sha256)osvFail('OSV-INPUT-DRIFT');
    for(const a of ancestors){const s=lstatSync(a.path);if(!s.isDirectory()||s.isSymbolicLink()||realpathSync(a.path)!==a.path
      ||['dev','ino','mode','uid','gid'].some(k=>s[k]!==a[k]))osvFail('OSV-INPUT-DRIFT');}
  }finally{closeSync(fd);}
}

function osvEntry(binding,kind){
  const entry=binding[kind],module=fileURLToPath(new URL(kind==='guard'?'../hooks/guard-lifecycle-ready.mjs':'../scripts/owned-continuity-verification.mjs',import.meta.url));
  osvExact(entry,['module','executable','argv','cwd']);osvPhysical(entry.module);osvPhysical(entry.executable);
  const tail=kind==='guard'?['--runner','codex','--consume-owned-verification-guard','--channel-fd','4']
    :['--consume-owned-verification','--channel-fd','4'];
  if(entry.module.path!==module||entry.executable.path!==realpathSync(process.execPath)||entry.cwd!==binding.repository.primaryRoot)osvFail('OSV-INPUT-DRIFT');
  osvSame(entry.argv,[...process.execArgv,module,...tail]);return entry;
}

function osvBinding(binding,expectedSha256){
  osvExact(binding,['schema','repository','candidate','requester','requesterFloor','invocation','course','courseSha256','selectedStateRef',
    'approvalRefs','member','registration','associationSha256','suiteSha256','selectedSuite','sourceClosure','guard','executor','command','commandSha256','journalInputs']);
  if(binding.schema!=='pipeline.owned-continuity-verification.binding.v1'||digest(binding)!==expectedSha256
    ||!SHA.test(expectedSha256)||!SHA.test(binding.courseSha256)||!SHA.test(binding.suiteSha256)
    ||!SHA.test(binding.associationSha256)||typeof binding.command!=='string'||hash(binding.command)!==binding.commandSha256
    ||binding.invocation.assurance==='controlled-unit-method')osvFail('OSV-INPUT-DRIFT');
  repository(binding.repository);osvExact(binding.candidate,['commit','tree']);
  if(!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(binding.candidate.commit)||binding.candidate.tree.length!==binding.candidate.commit.length
    ||!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(binding.candidate.tree))osvFail('OSV-INPUT-DRIFT');
  if(!Array.isArray(binding.sourceClosure)||binding.sourceClosure.length<1||binding.sourceClosure.length>4096
    ||new Set(binding.sourceClosure.map(ref=>ref.path)).size!==binding.sourceClosure.length)osvFail('OSV-INPUT-DRIFT');
  binding.sourceClosure.forEach(osvPhysical);osvPhysical(binding.selectedStateRef);
  if(!Array.isArray(binding.approvalRefs)||binding.approvalRefs.length>32)osvFail('OSV-INPUT-DRIFT');binding.approvalRefs.forEach(osvPhysical);
  osvEntry(binding,'guard');osvEntry(binding,'executor');
  osvExact(binding.journalInputs,['gitCommonDir','repoRoot','candidate','suites','policyInputs']);
  if(binding.journalInputs.gitCommonDir!==binding.repository.commonDir||binding.journalInputs.repoRoot!==binding.repository.primaryRoot
    ||!Array.isArray(binding.journalInputs.suites)||binding.journalInputs.suites.length!==1)osvFail('OSV-INPUT-DRIFT');
  osvSame(binding.journalInputs.candidate,binding.candidate);osvSame(binding.journalInputs.suites[0],binding.selectedSuite);
}

export function osvPhysicalRef(path){
  if(process.platform==='win32')return osvWindowsPhysicalRef(path);
  if(typeof path!=='string'||!isAbsolute(path)||resolve(path)!==path)osvFail('OSV-INPUT-DRIFT');
  const s=lstatSync(path),sha256=executableBytesSha256(path,performance.now()+TIMEOUT);
  const ref={path,sha256,size:s.size,identity:{dev:s.dev,ino:s.ino,mode:s.mode,uid:s.uid,gid:s.gid,nlink:s.nlink}};
  osvPhysical(ref);return ref;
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

export function osvProgram(actual){
  if(process.platform==='win32'){
    const fresh=osvObservedProcess(process.pid);if(!osvSameProcess(actual,fresh)||fresh.cwd!==realpathSync(process.cwd()))osvFail('OSV-INPUT-DRIFT');
    const executable=osvPhysicalRef(realpathSync(process.execPath)),module=osvPhysicalRef(process.argv[1]);
    if(executable.path!==fresh.executable||fresh.argv.length<2||!fresh.argv.some(value=>windowsSameArgvPath(value,module.path)))osvFail('OSV-INPUT-DRIFT');
    return {executable,module,argv:[...fresh.argv],cwd:fresh.cwd};
  }
  if(process.platform==='darwin'){
    const fresh=osvObservedProcess(process.pid);
    if(!sameNativeDarwinProcess(actual,fresh)||fresh.cwd!==realpathSync(process.cwd())||!isAbsolute(process.argv[1]))osvFail('OSV-INPUT-DRIFT');
    const executable=osvPhysicalRef(realpathSync(process.execPath)),module=osvPhysicalRef(process.argv[1]);
    if(executable.path!==fresh.executable||fresh.argv.length<2||!fresh.argv.includes(module.path))osvFail('OSV-INPUT-DRIFT');
    return {executable,module,argv:[...fresh.argv],cwd:fresh.cwd};
  }
  if(process.platform!=='linux')osvFail('OSV-OWNER-UNAVAILABLE');
  const bytes=readFileSync('/proc/self/cmdline');if(bytes.length>65536)osvFail('OSV-OWNER-UNAVAILABLE');
  const argv=new TextDecoder('utf-8',{fatal:true}).decode(bytes).split('\0');
  if(argv.pop()!==''||argv.length<2||processArgvDigest(argv)!==actual.argvSha256
    ||!isAbsolute(process.argv[1]))osvFail('OSV-OWNER-UNAVAILABLE');
  const cwd=realpathSync('/proc/self/cwd'),executable=osvPhysicalRef(realpathSync(process.execPath)),module=osvPhysicalRef(process.argv[1]);
  if(executable.path!==actual.executable)osvFail('OSV-INPUT-DRIFT');return {executable,module,argv,cwd};
}

/** Readonly original private requester join; this does not issue an attempt. */
export function inspectSourceOwnedContinuityVerificationRequesterFloor(input){
  osvExact(input,['repository','requesterHandle','currentInvocationHandle','runtimePort']);
  const r=repository(input.repository),context=active.getStore(),entry=requesters.get(input.requesterHandle);
  if(!context?.lifetime.live||context.requesterHandle!==input.requesterHandle||context.runtimePort!==input.runtimePort
    ||!entry||entry.runtimePort!==input.runtimePort||!sameRepository(r,entry.repository)
    ||(entry.currentInvocationHandle??null)!==input.currentInvocationHandle)osvFail('OSV-OWNER-UNAVAILABLE');
  const b=checkRequester(entry),observed=inspectSourceOwnedCurrentAuthorityContext({repository:r});
  if(observed.status!=='bound'||observed.requesterHandle!==input.requesterHandle
    ||observed.assurance==='controlled-unit-method')osvFail('OSV-OWNER-UNAVAILABLE');
  const original=entry.currentInvocationHandle?invocations.get(entry.currentInvocationHandle)?.process:entry.child?.process;
  const actual=osvObservedProcess(process.pid);if(!original||!osvSameProcess(original,actual))osvFail('OSV-OWNER-UNAVAILABLE');
  const secret=entry.capability??entry.child?.transportCapability;
  if(!SHA.test(secret)||hash(secret)!==b.transportSha256)osvFail('OSV-OWNER-UNAVAILABLE');
  const program=osvProgram(actual);if(program.cwd!==r.primaryRoot)osvFail('OSV-INPUT-DRIFT');
  if(process.platform==='win32')program.nativePrivateRefs=[entry.bindingRef,observed.sourceRef,...(entry.transportRef?[entry.transportRef]:[])].map(ref=>({ref:{...ref},nativeFactsSha256:osvWindowsPrivate(r,ref).nativeFactsSha256}));
  return Object.freeze({repository:r,currentRequester:structuredClone(observed.currentRequester),
    bindingRef:{...entry.bindingRef},transportRef:entry.transportRef===null?null:{...entry.transportRef},
    bindingTransportSha256:b.transportSha256,sourceRef:{...observed.sourceRef},
    invocationBindingSha256:observed.invocationBindingSha256,controllerIdentity:{...actual},program});
}

// Inert additive Source fragment. The issuer namespace is imported only in the
// composed product post; author checks this file with node --check only.
function osvIssuer(data){
  const context=active.getStore();
  if(!context?.lifetime.live||context!==data.context||context.runtimePort!==data.runtimePort
    ||context.requesterHandle!==data.requesterHandle)osvFail('OSV-OWNER-UNAVAILABLE');
  const actual=continuityVerificationIssuer.inspectSourceOwnedContinuityVerificationAttempt({
    verificationAttemptHandle:data.verificationAttemptHandle,runtimePort:data.runtimePort});
  if(actual?.status!=='current')osvFail(actual?.code??'OSV-OWNER-UNAVAILABLE');
  osvBinding(actual.binding,actual.bindingSha256);osvSame(actual.binding,data.binding);
  if(actual.bindingSha256!==data.bindingSha256)osvFail('OSV-INPUT-DRIFT');
  const floor=inspectSourceOwnedContinuityVerificationRequesterFloor({repository:data.binding.repository,
    requesterHandle:data.requesterHandle,currentInvocationHandle:data.entry.currentInvocationHandle??null,runtimePort:data.runtimePort});
  osvSameFloor(floor,data.binding.requesterFloor);osvRemaining(data.deadline);
  if(actual.deadlineRemainingMs<1)osvFail('OSV-EXPIRED');return actual;
}

function osvCaptureCurrent(c){
  if(!c||c.closed||!ownedChildren.has(c.child)||c.data.ended)osvFail('OSV-EXCHANGE-UNAVAILABLE');
  osvIssuer(c.data);currentProcess(c.process);currentProcess(c.controller);
  if(process.platform==='win32')osvWindowsSpawnCurrent(c);
  else if(observedPosixCwd(c.process)!==c.entry.cwd
    ||c.process.argvSha256!==processArgvDigest([c.entry.executable.path,...c.entry.argv]))osvFail('OSV-INPUT-DRIFT');
  const actual=JSON.parse(readPrivate(c.data.binding.repository,c.sourceRef));
  osvSame(actual,c.capture);osvEntry(c.data.binding,c.kind);return c;
}

function osvOriginData(c){
  return {binding:c.data.binding,bindingSha256:c.data.bindingSha256,capture:{kind:c.kind,
    controllerIdentity:c.controller,childIdentity:c.process,childSourceRef:c.sourceRef,
    childInvocationBindingSha256:c.invocationBindingSha256},
    capabilitySha256:c.data.binding.requesterFloor.bindingTransportSha256,challengeSha256:c.challengeSha256};
}

export function inspectSourceOwnedContinuityVerificationParentOriginExchange({exchangeHandle}){
  const x=osvExchanges.get(exchangeHandle);if(!x?.live||x.side!=='parent'||!SHA.test(x.child.challengeSha256))osvFail();
  return Object.freeze(osvOriginData(osvCaptureCurrent(x.child)));
}

export function inspectSourceOwnedContinuityVerificationExchange(input){
  osvExact(input,['exchangeHandle']);const x=osvExchanges.get(input.exchangeHandle);
  if(!x?.live||x.side!=='parent')osvFail();
  if(x.failure){
    const data=x.data,context=active.getStore();
    if(osvAttempts.get(data.verificationAttemptHandle)!==data||context!==data.context||!context?.lifetime.live
      ||context.runtimePort!==data.runtimePort||context.requesterHandle!==data.requesterHandle
      ||!data.failureTerminal||!SHA.test(x.challengeSha256))osvFail('OSV-OWNER-UNAVAILABLE');
    const c=x.child,entry=data.binding[x.kind];
    return Object.freeze({verificationAttemptHandle:data.verificationAttemptHandle,runtimePort:data.runtimePort,
      phase:'terminal',kind:x.kind,bindingSha256:data.bindingSha256,challengeSha256:x.challengeSha256,
      controllerIdentity:structuredClone(data.binding.requesterFloor.controllerIdentity),childIdentity:c?.process?{...c.process}:null,
      childSourceRef:c?.sourceRef?{...c.sourceRef}:null,childInvocationBindingSha256:c?.invocationBindingSha256??null,
      executable:entry.executable.path,argv:[...entry.argv],cwd:entry.cwd,commandSha256:data.binding.commandSha256,
      terminal:structuredClone(data.failureTerminal)});
  }
  const c=x.child;osvIssuer(c.data);
  if(x.phase==='terminal'){
    if(!c.closed||!c.acknowledged||!c.closeValue?.closeObserved||c.terminal===null)osvFail('OSV-TERMINAL-UNAVAILABLE');
  }else osvCaptureCurrent(c);
  return Object.freeze({verificationAttemptHandle:c.data.verificationAttemptHandle,runtimePort:c.data.runtimePort,
    phase:x.phase,kind:c.kind,bindingSha256:c.data.bindingSha256,challengeSha256:c.challengeSha256,
    controllerIdentity:{...c.controller},childIdentity:{...c.process},childSourceRef:{...c.sourceRef},
    childInvocationBindingSha256:c.invocationBindingSha256,executable:c.entry.executable.path,
    argv:[...c.entry.argv],cwd:c.entry.cwd,commandSha256:c.data.binding.commandSha256,
    terminal:x.phase==='terminal'?structuredClone(c.terminal):null});
}

function osvProof(secret,request,response){return digest({schema:'pipeline.owned-verification.proof.v1',secret,request,response});}

function osvCaptureOutput(stream){
  const hasher=createHash('sha256');let bytes=0,exceeded=false;
  stream.on('data',chunk=>{bytes+=chunk.length;if(bytes>16777216)exceeded=true;hasher.update(chunk);});
  return ()=>({sha256:hasher.digest('hex'),bytes,exceeded});
}

async function osvSpawn(data,kind){
  const observed=osvIssuer(data);const entry=osvEntry(data.binding,kind);
  const windowsTransport=process.platform==='win32'?windowsRequesterRuntime.spawnWindowsRequesterChannel({storage:osvWindowsStorage(data.binding.repository),route:kind}):null;
  const child=windowsTransport?.child??spawn(entry.executable.path,entry.argv,{cwd:entry.cwd,env:process.env,shell:false,stdio:['ignore','pipe','pipe','ignore','pipe']});
  ownedChildren.add(child);const output=osvCaptureOutput(child.stdout),errors=osvCaptureOutput(child.stderr);
  let resolveClose;const close=new Promise(resolve=>{resolveClose=resolve;});let errorCode=null;
  const c={data,kind,entry,child,closed:false,acknowledged:false,terminal:null,challengeSha256:null};data.children.push(c);
  child.once('error',error=>{errorCode=typeof error?.code==='string'?error.code:'SPAWN-ERROR';});
  child.once('close',(code,signal)=>{
    c.closed=true;c.closeValue={code,signal:signal??null,errorCode,closeObserved:true,childIdentity:c.process?{...c.process}:null};
    c.captures={stdout:output(),stderr:errors()};resolveClose(c.closeValue);
  });c.close=close;
  if(!windowsTransport)await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Object.assign(new Error('owned verification unavailable'),{code:'OSV-EXPIRED'})),Math.min(10000,osvRemaining(data.deadline)));
    child.once('spawn',()=>{clearTimeout(timer);resolve();});child.once('error',()=>{clearTimeout(timer);reject(Object.assign(new Error('owned verification unavailable'),{code:'OSV-EXCHANGE-UNAVAILABLE'}));});
  });
  c.process=osvObservedProcess(child.pid);c.controller=osvObservedProcess(process.pid);
  if(!c.process||c.process.parentPid!==process.pid||!osvSameProcess(c.controller,data.binding.requesterFloor.controllerIdentity)
    ||c.process.executable!==entry.executable.path||c.process.argvSha256!==processArgvDigest([entry.executable.path,...entry.argv]))osvFail('OSV-INPUT-DRIFT');
  if(windowsTransport){c.windowsSpawnOrigin=windowsRequesterRuntime.readWindowsRequesterSpawnOrigin({child});osvWindowsSpawnCurrent(c);}
  c.capture={schema:'pipeline.owned-continuity-verification.child.v1',kind,bindingSha256:data.bindingSha256,
    process:c.process,controllerIdentity:c.controller,spawnRequest:{executablePath:entry.executable.path,args:entry.argv,cwd:entry.cwd},
    parentRequesterBindingRef:data.binding.requesterFloor.bindingRef,
    ...(windowsTransport?{windowsSpawnOrigin:c.windowsSpawnOrigin}:{})};
  c.sourceRef=publish(data.binding.repository,join(ensureNamespace(data.binding.repository),'invocations','child-'+randomBytes(12).toString('hex')+'.json'),c.capture);
  c.invocationBindingSha256=digest(c.capture);c.wire=windowsTransport?osvWindowsWire(windowsTransport.channel,data.deadline):osvWire(child.stdio[4],data.deadline);
  c.exchange=opaque(osvExchanges,{side:'parent',live:true,child:c,phase:kind==='guard'?'guard-challenge':'executor-challenge'});
  await c.wire.write({schema:'pipeline.owned-verification.offer.v1',kind,binding:data.binding,bindingSha256:data.bindingSha256,
    capture:osvOriginData(c).capture,capability:data.secret,deadlineRemainingMs:Math.min(observed.deadlineRemainingMs,osvRemaining(data.deadline))});
  const challenge=await c.wire.read();osvExact(challenge,['schema','kind','bindingSha256','nonce']);
  if(challenge.schema!=='pipeline.owned-verification.challenge.v1'||challenge.kind!==kind||challenge.bindingSha256!==data.bindingSha256||!SHA.test(challenge.nonce))osvFail('OSV-REPLAY');
  c.challengeSha256=digest(challenge);osvCaptureCurrent(c);
  const originHandle=managedRequesterOwner.createSourceOwnedContinuityVerificationOrigin({exchangeHandle:c.exchange});
  const origin=managedRequesterOwner.observeSourceOwnedContinuityVerificationOrigin({originHandle,exchangeHandle:c.exchange});
  const transition=kind==='guard'?continuityVerificationIssuer.claimSourceOwnedContinuityVerificationAttempt({verificationAttemptHandle:data.verificationAttemptHandle,runtimePort:data.runtimePort,guardExchangeHandle:c.exchange})
    :continuityVerificationIssuer.startSourceOwnedContinuityVerificationAttempt({verificationAttemptHandle:data.verificationAttemptHandle,runtimePort:data.runtimePort,executorExchangeHandle:c.exchange});
  if(transition?.status!==(kind==='guard'?'claimed':'running')||transition.bindingSha256!==data.bindingSha256)osvFail(transition?.code??'OSV-OWNER-UNAVAILABLE');
  const response={schema:'pipeline.owned-verification.authenticated.v1',kind,bindingSha256:data.bindingSha256,nonce:challenge.nonce,
    origin,deadlineRemainingMs:Math.min(osvIssuer(data).deadlineRemainingMs,osvRemaining(data.deadline))};
  await c.wire.write({...response,proofSha256:osvProof(data.secret,challenge,response)});return c;
}

async function osvParentRequest(c){
  const request=await c.wire.read();osvExact(request,['schema','kind','bindingSha256','nonce','sequence','action','payload']);
  if(request.schema!=='pipeline.owned-verification.request.v1'||request.kind!==c.kind||request.bindingSha256!==c.data.bindingSha256
    ||!SHA.test(request.nonce)||request.sequence!==(c.sequence??0)+1||c.nonces?.has(request.nonce))osvFail('OSV-REPLAY');
  c.sequence=request.sequence;(c.nonces??=new Set()).add(request.nonce);
  osvCaptureCurrent(c);return request;
}

async function osvReply(c,request,payload){
  const response={schema:'pipeline.owned-verification.reply.v1',kind:c.kind,bindingSha256:c.data.bindingSha256,
    nonce:request.nonce,sequence:request.sequence,action:request.action,payload,
    deadlineRemainingMs:Math.min(osvIssuer(c.data).deadlineRemainingMs,osvRemaining(c.data.deadline))};
  await c.wire.write({...response,proofSha256:osvProof(c.data.secret,request,response)});
}

/** Source fixes both children; this accepts only the original I03 attempt. */
export async function spawnSourceOwnedContinuityVerificationChild(input,runtimePort){
  let data;
  try{
    osvExact(input,['verificationAttemptHandle']);if(osvAttempts.has(input.verificationAttemptHandle))osvFail('OSV-REPLAY');
    const context=active.getStore(),entry=context?.requesterHandle?requesters.get(context.requesterHandle):null;
    if(!context?.lifetime.live||context.runtimePort!==runtimePort||!entry||entry.runtimePort!==runtimePort)osvFail('OSV-OWNER-UNAVAILABLE');
    const observed=continuityVerificationIssuer.inspectSourceOwnedContinuityVerificationAttempt({verificationAttemptHandle:input.verificationAttemptHandle,runtimePort});
    if(observed?.status!=='current'||observed.state!=='pending')osvFail(observed?.code??'OSV-OWNER-UNAVAILABLE');
    osvBinding(observed.binding,observed.bindingSha256);
    const secret=entry.capability??entry.child?.transportCapability;
    if(!SHA.test(secret)||hash(secret)!==observed.binding.requesterFloor.bindingTransportSha256)osvFail('OSV-OWNER-UNAVAILABLE');
    data={verificationAttemptHandle:input.verificationAttemptHandle,runtimePort,requesterHandle:context.requesterHandle,
      context,entry,binding:structuredClone(observed.binding),bindingSha256:observed.bindingSha256,
      deadline:osvDeadline(observed.deadlineRemainingMs),secret,children:[],ended:false};osvAttempts.set(input.verificationAttemptHandle,data);
    const guard=await osvSpawn(data,'guard'),decisionRequest=await osvParentRequest(guard);
    if(decisionRequest.action!=='guard-decision')osvFail('OSV-REPLAY');
    const decision=osvExact(decisionRequest.payload,['exitCode','code','commandSha256']);
    if(![0,2].includes(decision.exitCode)||decision.code!==(decision.exitCode===0?'OSV-GUARD-ADMITTED':'OSV-GUARD-REFUSED')
      ||decision.commandSha256!==data.binding.commandSha256)osvFail();
    await osvReply(guard,decisionRequest,{status:'acknowledged'});guard.acknowledged=true;
    const guardClose=await osvCloseChild(guard,data.deadline);
    if(decision.exitCode!==0||guardClose.code!==0||guardClose.signal!==null||guardClose.errorCode!==null
      ||guard.captures.stdout.exceeded||guard.captures.stderr.exceeded)osvFail('OSV-VERIFY-FAILED');
    const executor=await osvSpawn(data,'executor');let journal=null;
    while(journal===null){const request=await osvParentRequest(executor);
      if(request.action==='inspect'){if(request.payload!==null)osvFail();await osvReply(executor,request,{status:'current'});}
      else if(request.action==='journal-terminal'){journal=osvReadJournal(data.binding,request.payload);await osvReply(executor,request,{status:'acknowledged'});executor.acknowledged=true;}
      else osvFail('OSV-REPLAY');
    }
    const outerClose=await osvCloseChild(executor,data.deadline);executor.terminal={journal,outerClose,captures:executor.captures};
    if(executor.captures.stdout.exceeded||executor.captures.stderr.exceeded)osvFail('OSV-TERMINAL-UNAVAILABLE');
    const x=osvExchanges.get(executor.exchange);x.phase='terminal';
    const terminal=continuityVerificationIssuer.completeSourceOwnedContinuityVerificationAttempt({
      verificationAttemptHandle:data.verificationAttemptHandle,runtimePort,terminalExchangeHandle:executor.exchange});
    if(!['succeeded','failed'].includes(terminal?.status))osvFail(terminal?.code??'OSV-TERMINAL-UNAVAILABLE');return terminal;
  }catch(error){
    const code=OSV_CODES.has(error?.code)?error.code:'OSV-EXCHANGE-UNAVAILABLE';
    if(data){const c=data.children.at(-1);if(c&&!c.closed){try{await osvCloseChild(c,performance.now());}catch{}}
      data.failureTerminal={journal:null,outerClose:c?.closeValue??null,captures:c?.captures??null,
        childCreated:Boolean(c?.process),code};
      const failure=opaque(osvExchanges,{side:'parent',live:true,failure:true,data,child:c??null,kind:c?.kind??'guard',
        phase:'terminal',challengeSha256:c?.challengeSha256??hash(randomBytes(32))});
      try{continuityVerificationIssuer.completeSourceOwnedContinuityVerificationAttempt({
        verificationAttemptHandle:data.verificationAttemptHandle,runtimePort:data.runtimePort,terminalExchangeHandle:failure});
      }catch{}finally{osvExchanges.get(failure).live=false;}
    }
    return {status:'unavailable',code,
      ...(/^WIN-AUTH-[A-Z-]{1,64}$/u.test(error?.reason??'') ? {windowsAuthorityCause:error.reason} : {})};
  }finally{
    if(data){data.ended=true;data.secret=null;
      for(const c of data.children){const x=osvExchanges.get(c.exchange);if(x)x.live=false;c.wire?.revoke();
        if(!c.closed&&c.process){try{currentProcess(c.process);c.child.kill('SIGTERM');}catch{}}
        if(!c.closed){try{await osvCloseChild(c,performance.now()+750);}catch{}}
      }
    }
  }
}

// Inert Source fragment: actual inherited exchange only, no caller FD selector.
function osvChildPrimitive(c){
  if(process.platform==='win32')return osvWindowsChildPrimitive(c);
  if(!c?.live||c.finished||c.signal.aborted)osvFail('OSV-EXCHANGE-UNAVAILABLE');
  osvRemaining(c.deadline);c.wire.check();osvBinding(c.binding,c.bindingSha256);
  const actual=observePosixProcess(process.pid),parent=observePosixProcess(actual?.parentPid);
  if(!sameProcess(c.capture.childIdentity,actual)||!sameProcess(c.capture.controllerIdentity,parent)
    ||actual.parentPid!==parent.pid||parent.pid!==process.ppid)osvFail('OSV-OWNER-UNAVAILABLE');
  const floor=c.binding.requesterFloor;if(!sameProcess(floor.controllerIdentity,c.capture.controllerIdentity))osvFail('OSV-INPUT-DRIFT');
  osvExact(floor.program,['executable','module','argv','cwd']);osvPhysical(floor.program.executable);osvPhysical(floor.program.module);
  const argv=observedPosixArgv(parent);
  if(!argv.includes(floor.program.module.path)||floor.program.cwd!==c.binding.repository.primaryRoot
    ||observedPosixCwd(parent)!==floor.program.cwd||parent.executable!==floor.program.executable.path)osvFail('OSV-INPUT-DRIFT');
  osvSame(argv,floor.program.argv);
  const original=JSON.parse(readPrivate(c.binding.repository,floor.bindingRef));
  if(original.transportSha256!==hash(c.secret)||original.transportSha256!==floor.bindingTransportSha256)osvFail('OSV-OWNER-UNAVAILABLE');
  const entry=osvEntry(c.binding,c.kind);
  if(actual.executable!==entry.executable.path||actual.argvSha256!==processArgvDigest([entry.executable.path,...entry.argv])
    ||observedPosixCwd(actual)!==entry.cwd)osvFail('OSV-INPUT-DRIFT');
  const captured=JSON.parse(readPrivate(c.binding.repository,c.capture.childSourceRef));
  if(captured.schema!=='pipeline.owned-continuity-verification.child.v1'||captured.kind!==c.kind
    ||captured.bindingSha256!==c.bindingSha256||digest(captured)!==c.capture.childInvocationBindingSha256
    ||!sameProcess(captured.process,actual)||!sameProcess(captured.controllerIdentity,parent))osvFail('OSV-INPUT-DRIFT');
  return c;
}

export function inspectSourceOwnedContinuityVerificationChildOriginExchange({exchangeHandle}){
  const x=osvExchanges.get(exchangeHandle);if(!x?.live||x.side!=='child')osvFail();
  const c=osvChildPrimitive(x.context);return Object.freeze({binding:c.binding,bindingSha256:c.bindingSha256,
    capture:c.capture,capabilitySha256:hash(c.secret),challengeSha256:c.challengeSha256});
}

function osvChildCurrent(c){
  osvChildPrimitive(c);
  const actual=managedRequesterOwner.inspectSourceOwnedContinuityVerificationOrigin({originHandle:c.originHandle});
  osvSame(actual,c.origin);return c;
}

async function osvConsume(kind){
  let c,wire;
  try{
    const controller=new AbortController();wire=process.platform==='win32'?osvWindowsWire(windowsRequesterRuntime.adoptInheritedWindowsRequesterChannel(),performance.now()+OSV_TTL_MAX,controller):osvWire(osvInheritedSocket(),performance.now()+OSV_TTL_MAX,controller);
    const offer=await wire.read();osvExact(offer,['schema','kind','binding','bindingSha256','capture','capability','deadlineRemainingMs']);
    if(offer.schema!=='pipeline.owned-verification.offer.v1'||offer.kind!==kind||!SHA.test(offer.capability))osvFail();
    osvExact(offer.capture,['kind','controllerIdentity','childIdentity','childSourceRef','childInvocationBindingSha256']);
    if(offer.capture.kind!==kind)osvFail();osvBinding(offer.binding,offer.bindingSha256);
    c={kind,wire,binding:offer.binding,bindingSha256:offer.bindingSha256,capture:offer.capture,
      secret:offer.capability,deadline:osvDeadline(offer.deadlineRemainingMs),signal:controller.signal,
      abortController:controller,live:true,finished:false,sequence:0,challengeSha256:null};
    c.expiry=setTimeout(()=>{controller.abort();wire.revoke();},osvRemaining(c.deadline));osvChildPrimitive(c);
    const challenge={schema:'pipeline.owned-verification.challenge.v1',kind,bindingSha256:c.bindingSha256,nonce:randomBytes(32).toString('hex')};
    c.challengeSha256=digest(challenge);await wire.write(challenge);
    const response=await wire.read();osvExact(response,['schema','kind','bindingSha256','nonce','origin','deadlineRemainingMs','proofSha256']);
    const {proofSha256,...body}=response;
    if(body.schema!=='pipeline.owned-verification.authenticated.v1'||body.kind!==kind||body.bindingSha256!==c.bindingSha256
      ||body.nonce!==challenge.nonce||proofSha256!==osvProof(c.secret,challenge,body))osvFail();
    const remaining=osvDeadline(body.deadlineRemainingMs);c.deadline=Math.min(c.deadline,remaining);
    c.exchange=opaque(osvExchanges,{side:'child',context:c,live:true});
    c.originHandle=managedRequesterOwner.readSourceOwnedContinuityVerificationOrigin({exchangeHandle:c.exchange});
    c.origin=managedRequesterOwner.inspectSourceOwnedContinuityVerificationOrigin({originHandle:c.originHandle});
    osvSame(c.origin,body.origin);osvChildCurrent(c);
    const handle=opaque(osvChildContexts,c);return kind==='guard'?{guardContextHandle:handle}:{verificationContextHandle:handle};
  }catch(error){if(c){c.live=false;clearTimeout(c.expiry);c.wire.revoke();c.secret=null;}else wire?.revoke();
    osvFail(OSV_CODES.has(error?.code)?error.code:'OSV-EXCHANGE-UNAVAILABLE');}
}

export async function consumeSourceOwnedContinuityVerificationExchange(){if(arguments.length!==0)osvFail();return osvConsume('guard');}

export async function consumeSourceOwnedContinuityVerificationExecutorExchange(){if(arguments.length!==0)osvFail();return osvConsume('executor');}

function osvChildHandle(input,key,kind){osvExact(input,[key]);const c=osvChildContexts.get(input[key]);if(c?.kind!==kind)osvFail();return osvChildCurrent(c);}

export function inspectSourceOwnedContinuityVerificationGuardContext(input){
  const c=osvChildHandle(input,'guardContextHandle','guard'),b=c.binding;
  return Object.freeze({repository:b.repository.primaryRoot,executable:b.executor.executable.path,argv:[...b.executor.argv],
    cwd:b.executor.cwd,command:b.command,commandSha256:b.commandSha256,bindingSha256:c.bindingSha256,
    candidateCommit:b.candidate.commit,candidateTree:b.candidate.tree,courseSha256:b.courseSha256,suiteSha256:b.suiteSha256});
}

async function osvChildRequest(c,action,payload){
  if(c.pending)osvFail('OSV-REPLAY');c.pending=true;
  try{osvChildCurrent(c);const request={schema:'pipeline.owned-verification.request.v1',kind:c.kind,
      bindingSha256:c.bindingSha256,nonce:randomBytes(32).toString('hex'),sequence:++c.sequence,action,payload};
    await c.wire.write(request);const response=await c.wire.read();
    osvExact(response,['schema','kind','bindingSha256','nonce','sequence','action','payload','deadlineRemainingMs','proofSha256']);
    const {proofSha256,...body}=response;
    if(body.schema!=='pipeline.owned-verification.reply.v1'||body.kind!==c.kind||body.bindingSha256!==c.bindingSha256
      ||body.nonce!==request.nonce||body.sequence!==request.sequence||body.action!==action
      ||proofSha256!==osvProof(c.secret,request,body))osvFail();
    c.deadline=Math.min(c.deadline,osvDeadline(body.deadlineRemainingMs));osvChildCurrent(c);return body.payload;
  }finally{c.pending=false;}
}

async function osvChildFinish(c){
  c.finished=true;c.live=false;clearTimeout(c.expiry);const x=osvExchanges.get(c.exchange);if(x)x.live=false;
  c.secret=null;await c.wire.finish();
}

export async function finishSourceOwnedContinuityVerificationGuardExchange(input){
  osvExact(input,['guardContextHandle','decision']);const c=osvChildHandle({guardContextHandle:input.guardContextHandle},'guardContextHandle','guard');
  const decision=osvExact(input.decision,['exitCode','code','commandSha256']);
  if(![0,2].includes(decision.exitCode)||decision.code!==(decision.exitCode===0?'OSV-GUARD-ADMITTED':'OSV-GUARD-REFUSED')
    ||decision.commandSha256!==c.binding.commandSha256)osvFail();
  const reply=await osvChildRequest(c,'guard-decision',decision);osvSame(reply,{status:'acknowledged'});await osvChildFinish(c);return reply;
}

export async function inspectSourceOwnedContinuityVerificationExecutorContext(input){
  const c=osvChildHandle(input,'verificationContextHandle','executor');
  const reply=await osvChildRequest(c,'inspect',null);osvSame(reply,{status:'current'});
  return Object.freeze({bindingSha256:c.bindingSha256,binding:structuredClone(c.binding),signal:c.signal});
}

export async function finalizeSourceOwnedContinuityVerificationExecutorExchange(input){
  osvExact(input,['verificationContextHandle','terminal']);
  const c=osvChildHandle({verificationContextHandle:input.verificationContextHandle},'verificationContextHandle','executor'),actual=input.terminal;
  if(!object(actual)||typeof actual.runId!=='string'||typeof actual.runDir!=='string'||!SHA.test(actual.policySha256)
    ||!Array.isArray(actual.steps)||actual.steps.length>1)osvFail('OSV-TERMINAL-UNAVAILABLE');
  const projection={runId:actual.runId,runDir:actual.runDir,policySha256:actual.policySha256,
    terminal:actual.terminal??null,status:actual.status??null,interruption:actual.interruption??null,steps:actual.steps};
  const reply=await osvChildRequest(c,'journal-terminal',projection);osvSame(reply,{status:'acknowledged'});
  await osvChildFinish(c);return reply;
}

// Inert Source fragment. Real durable journal readback is required before ACK;
// the child's claimed status or an alive acknowledgment cannot prove completion.
function osvEvidence(path,maxBytes=4*1024*1024,json=true){
  if(process.platform==='win32')return osvWindowsEvidence(path,maxBytes,json);
  if(typeof path!=='string'||!isAbsolute(path)||resolve(path)!==path)osvFail('OSV-TERMINAL-UNAVAILABLE');
  let cursor=dirname(path);while(true){const s=lstatSync(cursor);if(!s.isDirectory()||s.isSymbolicLink()
      ||realpathSync(cursor)!==cursor||(s.mode&0o022)!==0)osvFail('OSV-TERMINAL-UNAVAILABLE');
    const parent=dirname(cursor);if(parent===cursor)break;cursor=parent;}
  const before=lstatSync(path);if(!before.isFile()||before.isSymbolicLink()||before.nlink!==1
    ||before.uid!==process.getuid()||(before.mode&0o077)!==0||before.size>maxBytes||realpathSync(path)!==path)osvFail('OSV-TERMINAL-UNAVAILABLE');
  const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);let bytes;
  try{osvSame(identity(before),identity(fstatSync(fd)));bytes=Buffer.alloc(before.size);let at=0;
    while(at<bytes.length){const n=readSync(fd,bytes,at,bytes.length-at,at);if(n===0)osvFail('OSV-TERMINAL-UNAVAILABLE');at+=n;}
    if(readSync(fd,Buffer.alloc(1),0,1,at)!==0)osvFail('OSV-TERMINAL-UNAVAILABLE');
    osvSame(identity(before),identity(fstatSync(fd)));osvSame(identity(before),identity(lstatSync(path)));
  }finally{closeSync(fd);}
  const ref={path,sha256:hash(bytes),size:bytes.length,identity:identity(before)};
  return {ref,value:json?parseStrictJson(bytes):null,bytes:json?null:bytes};
}

function osvRecordDigest(value,key){const {[key]:claimed,...body}=value;if(digest(body)!==claimed)osvFail('OSV-TERMINAL-UNAVAILABLE');}

function osvReadJournal(binding,projection){
  osvExact(projection,['runId','runDir','policySha256','terminal','status','interruption','steps']);
  if(!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(projection.runId)||!SHA.test(projection.policySha256)
    ||projection.runDir!==join(binding.repository.commonDir,'agent-pipeline','verify','runs',projection.runId)
    ||!Array.isArray(projection.steps)||projection.steps.length>1)osvFail('OSV-TERMINAL-UNAVAILABLE');
  const runDir=projection.runDir,manifest=osvEvidence(join(runDir,'manifest.json'));
  if(manifest.value.schema!=='pipeline.verify-run-manifest.v1'||manifest.value.runId!==projection.runId
    ||manifest.value.policySha256!==projection.policySha256||manifest.value.suites?.length!==1)osvFail('OSV-TERMINAL-UNAVAILABLE');
  osvRecordDigest(manifest.value,'manifestSha256');osvSame(manifest.value.candidate,binding.candidate);
  const selected=binding.selectedSuite,registered=manifest.value.suites[0];
  if(registered.id!==selected.name)osvFail('OSV-TERMINAL-UNAVAILABLE');
  osvSame(registered.caseCompletion,selected.caseCompletion??null);
  const progress=osvEvidence(join(runDir,'progress.jsonl'),16777216,false);
  const lines=new TextDecoder('utf-8',{fatal:true}).decode(progress.bytes);
  if(!lines.endsWith('\n'))osvFail('OSV-TERMINAL-UNAVAILABLE');
  const events=lines.slice(0,-1).split('\n').map(line=>parseStrictJson(Buffer.from(line)));
  if(events.length>4096||events.some(e=>e.runId!==projection.runId||e.suite!==selected.name))osvFail('OSV-TERMINAL-UNAVAILABLE');
  for(const event of events)osvSame(event.candidate,binding.candidate);
  if(projection.status==='interrupted'){
    if(projection.terminal!==null||projection.interruption===null)osvFail('OSV-TERMINAL-UNAVAILABLE');
    const interruption=osvEvidence(join(runDir,'interruption.json'));osvSame(interruption.value,projection.interruption);
    osvRecordDigest(interruption.value,'interruptionSha256');osvSame(interruption.value.candidate,binding.candidate);
    if(interruption.value.schema!=='pipeline.verify-run-interruption.v1'||interruption.value.runId!==projection.runId
      ||interruption.value.policySha256!==projection.policySha256||interruption.value.terminal!==null)osvFail('OSV-TERMINAL-UNAVAILABLE');
    return {runId:projection.runId,runDir,policySha256:projection.policySha256,candidate:binding.candidate,
      terminal:null,status:'interrupted',interruption:interruption.value,steps:projection.steps,
      dispatchedSuiteCount:interruption.value.dispatchedSuiteCount,refs:[manifest.ref,progress.ref,interruption.ref],caseCompletion:null};
  }
  if(projection.status!==null||projection.interruption!==null||projection.terminal===null)osvFail('OSV-TERMINAL-UNAVAILABLE');
  const terminal=osvEvidence(join(runDir,'terminal.json')),plan=osvEvidence(join(runDir,'resume-plan.json'));
  osvSame(terminal.value,projection.terminal);osvRecordDigest(terminal.value,'terminalSha256');osvRecordDigest(plan.value,'planSha256');
  if(terminal.value.schema!=='pipeline.verify-run-terminal.v1'||terminal.value.runId!==projection.runId
    ||terminal.value.policySha256!==projection.policySha256||terminal.value.planSha256!==plan.value.planSha256
    ||terminal.value.journalSha256!==progress.ref.sha256||!['passed','failed'].includes(terminal.value.status))osvFail('OSV-TERMINAL-UNAVAILABLE');
  osvSame(terminal.value.candidate,binding.candidate);osvSame(plan.value.candidate,binding.candidate);
  if(plan.value.reusable?.length!==0||plan.value.rerun?.length!==1||plan.value.rerun[0]!==selected.name)osvFail('OSV-TERMINAL-UNAVAILABLE');
  const receipt=osvEvidence(join(runDir,'receipts',hash(selected.name)+'.json'));
  const checked=validateVerifySuiteReceipt(receipt.value);if(checked.ok!==true)osvFail('OSV-TERMINAL-UNAVAILABLE');
  const r=receipt.value;
  if(r.runId!==projection.runId||r.suite!==selected.name||r.policySha256!==projection.policySha256
    ||r.implementationSha256!==registered.implementationSha256||r.environmentContractSha256!==registered.environmentContractSha256
    ||!Array.isArray(terminal.value.receipts)||terminal.value.receipts.length!==1||terminal.value.receipts[0]!==r.receiptSha256)osvFail('OSV-TERMINAL-UNAVAILABLE');
  osvSame(r.inputs,registered.inputs);osvSame(r.candidate,binding.candidate);
  if(!validateVerifyCaseCompletionPolicy(selected.caseCompletion)||!validateVerifyCaseCompletionAttestation(r.caseCompletion)
    ||r.caseCompletion.policySha256!==verifyCaseCompletionPolicySha256(selected.caseCompletion)
    ||r.caseCompletion.declaredCount!==selected.caseCompletion.caseIds.length
    ||r.caseCompletion.caseSetSha256!==digest(selected.caseCompletion.caseIds))osvFail('OSV-TERMINAL-UNAVAILABLE');
  const log=osvEvidence(join(runDir,'logs',hash(selected.name)+'.log'),16777216,false);
  if(r.log.path!=='logs/'+hash(selected.name)+'.log'||r.log.fileSha256!==log.ref.sha256||r.log.byteLength!==log.ref.size)osvFail('OSV-TERMINAL-UNAVAILABLE');
  const started=events.filter(e=>e.state==='started'),completed=events.filter(e=>e.state==='completed');
  if(started.length!==1||completed.length!==1||events.some(e=>e.state==='reused')
    ||completed[0].receiptSha256!==r.receiptSha256||projection.steps.length!==1)osvFail('OSV-TERMINAL-UNAVAILABLE');
  const step=osvExact(projection.steps[0],['name','exitCode','receiptSha256','reused','durationMs']);
  if(step.name!==selected.name||step.exitCode!==r.exitCode||step.receiptSha256!==r.receiptSha256||step.reused!==false
    ||!Number.isFinite(step.durationMs)||step.durationMs<0
    ||terminal.value.status!==(r.exitCode===0?'passed':'failed'))osvFail('OSV-TERMINAL-UNAVAILABLE');
  // Reopen every readback after reading all files; a replacement or byte drift
  // during assembly cannot be hidden by a separately successful receipt read.
  for(const evidence of [manifest,progress,terminal,plan,receipt,log]){
    const again=osvEvidence(evidence.ref.path,evidence.ref.path.endsWith('.log')||evidence.ref.path.endsWith('.jsonl')?16777216:4*1024*1024,false);
    osvSame(again.ref,evidence.ref);
  }
  return {runId:projection.runId,runDir,policySha256:projection.policySha256,candidate:binding.candidate,
    terminal:terminal.value,status:null,interruption:null,steps:projection.steps,dispatchedSuiteCount:started.length,
    refs:[manifest.ref,progress.ref,terminal.ref,plan.ref,receipt.ref,log.ref],caseCompletion:r.caseCompletion};
}

async function osvCloseChild(c,deadline){
  if(c.closed)return c.closeValue;
  const wait=ms=>new Promise(resolve=>{const timer=setTimeout(()=>resolve(null),ms);c.close.then(value=>{clearTimeout(timer);resolve(value);});});
  const remaining=Math.max(1,Math.floor(deadline-performance.now()));const value=await wait(remaining);if(value)return value;
  c.wire?.revoke();try{currentProcess(c.process);c.child.kill('SIGTERM');}catch{}
  if(await wait(750))osvFail('OSV-EXPIRED');
  try{currentProcess(c.process);c.child.kill('SIGKILL');}catch{}
  await wait(750);osvFail(c.closed?'OSV-EXPIRED':'OSV-TERMINAL-UNAVAILABLE');
}

function osvWindowsPhysicalRef(path){
  if(path===realpathSync(process.execPath)){
    const observed=inspectWindowsAuthoritySourceImage({path});
    return {path,sha256:observed.sha256,size:observed.size,identity:{platform:'win32',nativeFacts:observed.nativeFacts,nativeFactsSha256:observed.nativeFactsSha256,helperSha256:observed.helperSha256}};
  }
  const observed=osvWindowsRead(path,1048576);
  return {path,sha256:hash(observed.bytes),size:observed.bytes.length,identity:{platform:'win32',nativeFacts:observed.nativeFacts,nativeFactsSha256:observed.nativeFactsSha256,helperSha256:observed.helperSha256}};
}

function osvWindowsPhysical(ref){
  osvExact(ref,['path','sha256','size','identity']);osvExact(ref.identity,['platform','nativeFacts','nativeFactsSha256','helperSha256']);
  if(ref.identity.platform!=='win32'||!SHA.test(ref.sha256)||!Number.isSafeInteger(ref.size)||ref.size<0)osvFail('OSV-INPUT-DRIFT');
  if(ref.path===realpathSync(process.execPath)){
    const image=inspectWindowsAuthoritySourceImage({path:ref.path});
    if(image.size!==ref.size||image.sha256!==ref.sha256)osvFail('OSV-INPUT-DRIFT');
    osvSame(ref.identity,{platform:'win32',nativeFacts:image.nativeFacts,nativeFactsSha256:image.nativeFactsSha256,helperSha256:image.helperSha256});return;
  }
  if(ref.size>1048576)osvFail('OSV-INPUT-DRIFT');const observed=osvWindowsRead(ref.path,ref.size);
  if(observed.bytes.length!==ref.size||hash(observed.bytes)!==ref.sha256)osvFail('OSV-INPUT-DRIFT');
  osvSame(ref.identity,{platform:'win32',nativeFacts:observed.nativeFacts,nativeFactsSha256:observed.nativeFactsSha256,helperSha256:observed.helperSha256});
}

function osvWindowsSpawnCurrent(c){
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

function osvWindowsWire(port,deadline,controller=null){
  const expiry=setTimeout(()=>{controller?.abort();port.revoke();},osvRemaining(deadline));
  const aborted=()=>controller?.abort();port.signal.addEventListener('abort',aborted,{once:true});
  const closed=()=>{clearTimeout(expiry);port.signal.removeEventListener('abort',aborted);};
  return Object.freeze({async read(){osvRemaining(deadline);port.check();const line=await port.readLine();osvRemaining(deadline);return parseStrictJson(Buffer.from(line));},
    async write(value){osvRemaining(deadline);await port.writeLine(canonical(value));osvRemaining(deadline);},
    check(){osvRemaining(deadline);port.check();},close(){closed();port.revoke();},revoke(){closed();controller?.abort();port.revoke();},
    async finish(){await port.finish();closed();}});
}

function osvWindowsChildPrimitive(c){
  if(!c?.live||c.finished||c.signal.aborted)osvFail();osvRemaining(c.deadline);c.wire.check();osvBinding(c.binding,c.bindingSha256);
  const actual=osvObservedProcess(process.pid),parent=osvObservedProcess(actual.parentPid),floor=c.binding.requesterFloor;
  if(!osvSameProcess(c.capture.childIdentity,actual)||!osvSameProcess(c.capture.controllerIdentity,parent)
    ||!osvSameProcess(floor.controllerIdentity,parent)||actual.parentPid!==process.ppid
    ||actual.parentStart!==parent.start||actual.parentPrincipalSid!==parent.principalSid
    ||actual.principalSid!==parent.principalSid||actual.sessionId!==parent.sessionId||actual.bootIdentity!==parent.bootIdentity)osvFail('OSV-OWNER-UNAVAILABLE');
  osvExact(floor.program,['executable','module','argv','cwd','nativePrivateRefs']);osvPhysical(floor.program.executable);osvPhysical(floor.program.module);
  osvSame(parent.argv,floor.program.argv);
  if(parent.executable!==floor.program.executable.path||floor.program.cwd!==c.binding.repository.primaryRoot)osvFail('OSV-INPUT-DRIFT');
  if(!Array.isArray(floor.program.nativePrivateRefs)||floor.program.nativePrivateRefs.length<2||floor.program.nativePrivateRefs.length>3)osvFail('OSV-INPUT-DRIFT');
  const expected=[floor.bindingRef,floor.sourceRef,...(floor.transportRef?[floor.transportRef]:[])];
  for(let i=0;i<expected.length;i++){const row=floor.program.nativePrivateRefs[i];osvExact(row,['ref','nativeFactsSha256']);osvSame(row.ref,expected[i]);
    if(osvWindowsPrivate(c.binding.repository,row.ref).nativeFactsSha256!==row.nativeFactsSha256)osvFail('OSV-INPUT-DRIFT');}
  const original=JSON.parse(readPrivate(c.binding.repository,floor.bindingRef));
  if(original.transportSha256!==hash(c.secret)||original.transportSha256!==floor.bindingTransportSha256)osvFail('OSV-OWNER-UNAVAILABLE');
  const entry=osvEntry(c.binding,c.kind),captured=JSON.parse(readPrivate(c.binding.repository,c.capture.childSourceRef));
  if(actual.executable!==entry.executable.path||actual.cwd!==entry.cwd||captured.schema!=='pipeline.owned-continuity-verification.child.v1'
    ||captured.kind!==c.kind||captured.bindingSha256!==c.bindingSha256||digest(captured)!==c.capture.childInvocationBindingSha256
    ||!osvSameProcess(captured.process,actual)||!osvSameProcess(captured.controllerIdentity,parent))osvFail('OSV-INPUT-DRIFT');
  osvSame(actual.argv,[entry.executable.path,...entry.argv]);
  const spawn=captured.windowsSpawnOrigin;osvExact(spawn,['pid','executable','argv','cwd','modulePath','moduleSha256','moduleNativeFacts','stdioSlot']);
  if(spawn.pid!==actual.pid||spawn.executable!==entry.executable.path||spawn.cwd!==entry.cwd||spawn.cwd!==floor.program.cwd
    ||spawn.modulePath!==entry.module.path||spawn.moduleSha256!==entry.module.sha256
    ||spawn.moduleNativeFacts!==entry.module.identity.nativeFacts||spawn.stdioSlot!==4)osvFail('OSV-INPUT-DRIFT');
  osvSame(spawn.argv,entry.argv);return c;
}

function osvWindowsEvidence(path,maxBytes,json){
  const result=osvWindowsRead(path,maxBytes,true),bytes=result.bytes;
  return {ref:{path,sha256:hash(bytes),size:bytes.length,identity:{platform:'win32',nativeFacts:result.nativeFacts,nativeFactsSha256:result.nativeFactsSha256,helperSha256:result.helperSha256}},value:json?parseStrictJson(bytes):null,bytes:json?null:bytes};
}
