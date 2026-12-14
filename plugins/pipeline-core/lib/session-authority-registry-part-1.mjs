// SPDX-License-Identifier: SUL-1.0
// Guard module "session-authority-registry-part-1" (layer 0), split out of session-authority-registry.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomBytes } from "node:crypto";
import { constants, closeSync, existsSync, fstatSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { hostname } from "node:os";
import { canonical } from "./po-approval-proof.mjs";
import { observeLinuxProcess } from "./native-platform-process-observer.mjs";
import { observeWindowsProcessIdentity } from "./windows-process-identity.mjs";
import { assertAdmissionDeadline, noteRegistryClosure } from "./admission-deadline.mjs";
import { createSourceDigestMemo, defaultSourceDigestMemoFile, sourceIdentity } from "./source-digest-memo.mjs";
import { inspectSignedDescriptorCustodyRepository, withCustodyTopologyScope } from "./worktree-lifecycle.mjs";
import * as onboarding from "./onboarding-continuity.mjs";
import * as hgo from "./human-guard-override.mjs";
import * as chat from "./chat-gate-ceremony.mjs";
import * as state from "./pipeline-state-authority-core.mjs";
import * as native from "./native-goldfish-host-state.mjs";
import * as codex from "./codex-host-process-journal.mjs";
import * as consent from "./agy-session-authority.mjs";
import * as agy from "./agy-session-dispatch.mjs";
import * as model from "./model-family-host-store.mjs";
import * as afk from "./afk-ledger.mjs";
import * as power from "./session-power.mjs";
import * as worker from "./local-worker-supervisor.mjs";
import * as windowsAuthority from "./windows-owned-authority-backend.mjs";

export const SESSION_AUTHORITY_LIMITS = Object.freeze({ maxParticipants:12,maxNamespaceEntries:4096,maxRecordBytes:1048576,maxSourceEntryBytes:1048576,maxJournalEntryBytes:67108864,maxSourceTotalBytes:16777216,maxDirectoryDepth:6,maxModelFamilyReceipts:4096,maxNativePendingBytes:131072,maxNativeRequestBytes:7340032,maxRequesterBindingBytes:16384,maxTransportFrameBytes:16384,transportReadTimeoutMs:2000 });

export const SESSION_AUTHORITY_EVENT_STAGES = Object.freeze(['after-reservation-published-before-effects','after-owner-effects-readback','after-terminal-readback-before-release','after-release-published-before-member-update','after-member-release-published']);

export const KINDS = Object.freeze(['continuity','override','ceremony','dispatch','armed-capability']);

// The human-guard-override append-only journals grow with every denial (PF-51): own bound, outside the total.
const JOURNAL_NAMESPACES = Object.freeze(['audit','command-offers']);

export const definitions = [
  ['onboarding-continuity',onboarding,'OnboardingContinuity',['continuity'],['selected-state','cleanup-binding','cleanup-release'],['lib/onboarding-continuity.mjs','lib/onboarding-continuity-c34-1.mjs','lib/onboarding-continuity-c34-2.mjs','lib/onboarding-continuity-c34-3.mjs','lib/onboarding-continuity-c34-4.mjs','lib/onboarding-continuity-c34-5.mjs','lib/onboarding-continuity-c34-6.mjs','lib/onboarding-continuity-c34-7.mjs','lib/onboarding-continuity-c34-8.mjs','lib/onboarding-continuity-c34-9.mjs','lib/onboarding-continuity-c34-10.mjs','lib/onboarding-continuity-c34-11.mjs','lib/onboarding-continuity-c34-12.mjs']],
  ['human-guard-override',hgo,'HumanGuardOverride',['override','armed-capability'],['requests','plans','capabilities','briefed-authorizations','locks','audit','command-offers'],['lib/human-guard-override.mjs','lib/human-guard-override-c34-1-core.mjs','lib/human-guard-override-c34-2-core.mjs','lib/human-guard-override-c34-3-core.mjs','lib/human-guard-override-c34-4-core.mjs','lib/human-guard-override-c34-5-core.mjs','lib/human-guard-override-c34-6-core.mjs','lib/human-guard-override-c34-7-core.mjs','lib/human-guard-override-c34-8-core.mjs']],
  ['chat-gate',chat,'ChatGate',['ceremony'],['registered-ceremony-lifetimes'],['lib/chat-gate-ceremony.mjs','scripts/po-human-approval.mjs','scripts/po-human-approval-part-1.mjs','scripts/po-human-approval-part-2.mjs','scripts/po-human-approval-part-3.mjs']],
  ['state-push-challenge',state,'StatePushChallenge',['ceremony'],['selected-state-push-challenge'],['scripts/pipeline-state.mjs','scripts/pipeline-state-c34-1.mjs','scripts/pipeline-state-c34-2.mjs','scripts/pipeline-state-c34-3.mjs','scripts/pipeline-state-c34-4.mjs','scripts/pipeline-state-c34-5.mjs','scripts/pipeline-state-c34-6.mjs','scripts/pipeline-state-c34-7.mjs','scripts/pipeline-state-c34-8.mjs','scripts/pipeline-state-c34-9.mjs','scripts/pipeline-state-c34-10.mjs','scripts/pipeline-state-c34-11.mjs','scripts/pipeline-state-c34-12.mjs','scripts/pipeline-state-c34-13.mjs','scripts/pipeline-state-c34-14.mjs','scripts/pipeline-state-c34-15.mjs','scripts/pipeline-state-c34-16.mjs','lib/pipeline-state-authority-owner-slot.mjs','lib/pipeline-state-authority-core.mjs','lib/pipeline-state-authority-lock-core.mjs','lib/pipeline-state-core.mjs','lib/pipeline-state-accepted-contract-core.mjs','lib/pipeline-state-plan-approval-core.mjs']],
  ['native-goldfish',native,'NativeGoldfish',['dispatch'],['native-goldfish-host-commit'],['lib/native-goldfish-host-state.mjs','lib/native-goldfish-host-state-part-1.mjs','lib/native-goldfish-host-state-part-2.mjs','lib/native-goldfish-host-state-part-3.mjs','lib/native-goldfish-host-finalizer.mjs','lib/codex-onboarding-runtime.mjs','lib/native-managed-authority-support.mjs','lib/session-authority-domain-owner.mjs']],
  ['managed-codex',codex,'ManagedCodex',['dispatch'],['design-readiness-processes','advisor-processes'],['lib/codex-host-process-journal.mjs','lib/codex-host-process-supervisor.mjs','lib/native-managed-authority-support.mjs','lib/session-authority-domain-owner.mjs']],
  ['agy-session-consent',consent,'AgySessionConsent',['armed-capability'],['agy-session-consent','agy-session-consent-revocations'],['lib/agy-session-authority.mjs']],
  ['agy-family-dispatch',agy,'AgyFamilyDispatch',['dispatch','armed-capability'],['agy-host-observed','registered-opaque-context-lifetimes'],['lib/agy-session-dispatch.mjs','lib/agy-host-observed-store.mjs']],
  ['model-family-host',model,'ModelFamilyHost',['armed-capability'],['activation','generation-pointer','generations','receipts','writer-lock','registered-native-context-lifetimes'],['lib/model-family-host-store.mjs','lib/model-family-host-store-core.mjs','lib/model-family-runtime-host.mjs','lib/model-family-invocation.mjs','lib/session-authority-domain-owner.mjs']],
  ['afk-ledger',afk,'AfkLedger',['armed-capability'],['registered-activations','activation-generations','writer-recovery-locks'],['lib/afk-ledger.mjs','lib/afk-transaction-host.mjs','lib/session-authority-domain-owner.mjs']],
  ['session-power',power,'SessionPower',['armed-capability'],['session-power-records','session-power-locks'],['lib/session-power.mjs','lib/session-authority-domain-owner.mjs']],
  ['local-worker-supervisor',worker,'LocalWorkerSupervisor',['dispatch','armed-capability'],['registered-external-state-roots','supervisor-state','supervisor-lifecycle'],['lib/local-worker-supervisor.mjs','lib/local-worker-supervisor-core.mjs','lib/local-supervisor-state.mjs','lib/session-authority-domain-owner.mjs']],
];

export const boundaryBrands=new WeakMap(), memberBrands=new WeakMap(), stageBrands=new WeakSet();

export const boundaryContext=new AsyncLocalStorage(), stageContext=new AsyncLocalStorage();

// Only the private publisher appends receipts; callers retain an opaque capture.
const publicationScope=new AsyncLocalStorage(),publicationCaptures=new WeakMap();

export async function captureSessionAuthorityPublications({repository:input,owner},effect){
  const repo=repository(input),handle=Object.freeze(Object.create(null));
  if(!owner||typeof owner!=='object'||typeof effect!=='function'||publicationScope.getStore())fail('SDC-AUTHORITY-UNAVAILABLE','publication-capture-context');
  const held={repo,owner,events:[],closed:false,complete:false};publicationCaptures.set(handle,held);
  try{const result=await publicationScope.run(held,effect);held.complete=true;return Object.freeze({result,handle});}finally{held.closed=true;}
}

export function readSessionAuthorityPublications(handle,{repository:input,owner}={}){
  const held=publicationCaptures.get(handle);
  if(!held?.closed||!held.complete||held.owner!==owner||!equal(held.repo,repository(input)))fail('SDC-AUTHORITY-UNAVAILABLE','original-publication-capture-required');
  return freeze(held.events.map(({boundary,custody,...event})=>structuredClone(event)));
}

function publicationImage(repo,path){
  try{const read=readRaw(repo,path),stat=lstatSync(safePath(repo,path));return {type:'file',mode:stat.mode&0o777,bytes:read.ref.size,sha256:read.ref.sha256};}
  catch(error){if(error.code==='ENOENT')return null;throw error;}
}

export function publish(repo,path,value,expected=null){
  dropClosureMemo();
  const held=publicationScope.getStore();
  const originalBoundary=boundaryContext.getStore();
  if(held&&(!equal(repo,held.repo)||held.closed||!originalBoundary||!boundaryBrands.has(originalBoundary.token)))fail('SDC-AUTHORITY-UNAVAILABLE','publication-capture-boundary');
  if(held&&held.events.length>=SESSION_AUTHORITY_LIMITS.maxNamespaceEntries)fail('SDC-AUTHORITY-UNAVAILABLE','publication-capture-bound');
  let checked=null;
  const result=publishOriginal(repo,path,value,expected,held?image=>{checked=image;}:null);
  if(held){
    const {preimage:before,postimage:after}=checked,bytes=Buffer.from(canonical(value));
    if(after.sha256!==hash(bytes)||after.bytes!==bytes.length||after.mode!==0o600||(before?before.sha256!==expected?.sha256||before.bytes!==expected?.size:expected!==null))fail('SDC-AUTHORITY-CAS','publication-postimage');
    held.events.push({repositorySha256:repoDigest(repo),path:safePath(repo,path),preimage:freeze(structuredClone(before)),postimage:freeze(structuredClone(after)),expectedRef:freeze(structuredClone(expected)),boundary:originalBoundary.token,producerId:value.producerId??null,custody:checked});
  }
  return result;
}

export const ROOT='agent-pipeline/session-authority';

// C19I-W238: process.platform decided every Windows branch of this registry, so none ran off Windows. A test names the platform here and the
// backend's own fake spawn answers, which runs the Windows branches (and counts their native calls) on Linux. Only an explicit import sets
// it; nothing in production does. Setting it also forgets every per-process memo, as a new process would.
let testSeam={platform:undefined,sourceDigestMemoFile:undefined};

export const isWin=()=>(testSeam.platform??process.platform)==='win32';

export function setSessionAuthorityRegistryTestSeam(seam){testSeam={platform:seam?.platform,sourceDigestMemoFile:seam?.sourceDigestMemoFile,onPlanningBaseline:seam?.onPlanningBaseline,pruneFault:seam?.pruneFault,rename:seam?.rename,unlink:seam?.unlink};sourceDigestMemo.clear();sourceDigestPersisted=null;installedParticipantsMemo=null;entryHealed.clear();}

// C19J-W243: every rename and unlink of the registry's own files goes through the seam, so a test can make one fail the way Windows does (EPERM/EBUSY
// when another process holds the file open). A move of a leftover or of a retained record is retried a few times on those codes, which are transient.
const ABANDONED='agent-pipeline/session-authority-abandoned';

const FS_TRANSIENT=new Set(['EPERM','EBUSY','EACCES']);

const renameFile=(from,to)=>(testSeam.rename??renameSync)(from,to);

const unlinkFile=path=>{dropClosureMemo();return (testSeam.unlink??unlinkSync)(path);};

export function moveFile(from,to){dropClosureMemo();for(let attempt=0;;attempt+=1){try{return renameFile(from,to);}catch(error){if(attempt>=4||!FS_TRANSIENT.has(error?.code))throw error;lockSleep(25*(attempt+1));}}}

export const SHA=/^[a-f0-9]{64}$/, ID=/^[A-Za-z0-9][A-Za-z0-9._-]{2,79}$/;

export const hash=bytes=>createHash('sha256').update(bytes).digest('hex');

export const digest=value=>hash(canonical(value));

export const equal=(a,b)=>canonical(a)===canonical(b);

export const freeze=value=>{if(value&&typeof value==='object'){for(const v of Object.values(value))freeze(v);Object.freeze(value);}return value;};

export const fail=(code,reason)=>{const error=new Error(reason);error.name='SessionAuthorityError';error.code=code;error.reason=reason;const repair=sessionAuthorityRefusalRepair(code,reason,refusalRoot());if(repair!==null)error.repair=repair;throw error;};

function refusalRoot(){try{return boundaryContext.getStore()?.repository?.primaryRoot??legacyControlContext.getStore()?.repo?.primaryRoot;}catch{return undefined;}}

export const unavailable=(producer,reason)=>freeze({status:'unavailable',code:'SDC-AUTHORITY-UNAVAILABLE',producer,reason});

export function exact(value,keys,label){if(!value||typeof value!=='object'||Array.isArray(value)||![Object.prototype,null].includes(Object.getPrototypeOf(value))||!equal(Object.keys(value).sort(),[...keys].sort()))fail('SDC-AUTHORITY-UNAVAILABLE',`${label}:closed-shape`);return value;}

export function sha(value){if(typeof value!=='string'||!SHA.test(value))fail('SDC-AUTHORITY-UNAVAILABLE','invalid-digest');return value;}

export function id(value){if(typeof value!=='string'||!ID.test(value))fail('SDC-AUTHORITY-UNAVAILABLE','invalid-identifier');return value;}

export function generation(value){if(!Number.isSafeInteger(value)||value<1)fail('SDC-AUTHORITY-CAS','invalid-generation');return value;}

export function target(value){exact(value,['sessionId','descriptorSha256','ownerNonceSha256'],'target');id(value.sessionId);sha(value.descriptorSha256);sha(value.ownerNonceSha256);return value;}

export function association(value){exact(value,['state','target'],'association');if(value.state==='bound')target(value.target);else if(value.state!=='unbound'||value.target!==null)fail('SDC-AUTHORITY-UNAVAILABLE','invalid-association');return value;}

export function ref(value){exact(value,['path','sha256','size'],'ref');sha(value.sha256);if(!Number.isSafeInteger(value.size)||value.size<0||!/^\.git\/agent-pipeline\//.test(value.path)||value.path.split('/').some(p=>!p||p==='.'||p==='..')||value.path.includes('\\'))fail('SDC-PRIVATE-PATH','invalid-reference');return value;}

export function repository(value){exact(value,['primaryRoot','commonDir','candidate'],'repository');const observed=inspectSignedDescriptorCustodyRepository(value.primaryRoot);if(!equal(value,observed))fail('SDC-ROOT','repository-binding-changed');return freeze(observed);}

export const repoDigest=repo=>digest({primaryRoot:repo.primaryRoot,commonDir:repo.commonDir});

export function safePath(repo,path){if(typeof path!=='string'||isAbsolute(path)||path.split('/').some(p=>!p||p==='.'||p==='..')||path.includes('\\'))fail('SDC-PRIVATE-PATH','unsafe-private-path');const result=resolve(repo.commonDir,path);if(!result.startsWith(`${repo.commonDir}${sep}`))fail('SDC-PRIVATE-PATH','outside-common-directory');let cursor=repo.commonDir;for(const part of path.split('/')){cursor=resolve(cursor,part);if(existsSync(cursor)&&lstatSync(cursor).isSymbolicLink())fail('SDC-PRIVATE-PATH','symlink-component');}return result;}

// Native observations are private physical CAS witnesses, never owner brands.
const windowsRecordFacts=new WeakMap();

const witnessKey=(path)=>isWin()?String(path).replace(/\//gu,'\\').toLowerCase():path;

function nativeWitness(path,observation,replace=false){
  const context=boundaryContext.getStore()??legacyControlContext.getStore();
  const witnesses=context?.nativeWitnesses;
  const key=witnessKey(path);
  if(witnesses){const previous=witnesses.get(key);if(!replace&&previous!==undefined&&previous!==observation.nativeFacts)fail('SDC-AUTHORITY-CAS','windows-native-identity-drift');witnesses.set(key,observation.nativeFacts);}
  return observation;
}

// C19I-W238 O7: a path this boundary already observed natively (a record it read, the lock it created, a record it published) has a witness;
// the closure walk does not ask the native helper about it a second time. A file the boundary never observed has none and is inspected.
function hasNativeWitness(path){const context=boundaryContext.getStore()??legacyControlContext.getStore();return context?.nativeWitnesses?.has(witnessKey(path))===true;}

function retainNativePublication(){
  const current=boundaryContext.getStore();if(current)current.retainDomainTransition=true;
  const legacy=legacyControlContext.getStore();if(legacy)legacy.custody.retain=true;
}

function nativePublish(repo,path,abs,bytes,expected){
  const original=expected===null?null:windowsRecordFacts.get(expected);
  if(expected!==null&&!original)fail('SDC-AUTHORITY-CAS','windows-publication-witness-missing');
  const prior=expected===null?null:readRaw(repo,path);
  if(prior&&!equal(prior.ref,expected))fail('SDC-AUTHORITY-CAS','publication-preimage-changed');
  if(prior&&windowsRecordFacts.get(prior.ref)?.nativeFacts!==original.nativeFacts)fail('SDC-AUTHORITY-CAS','windows-publication-identity-changed');
  let committed=false;
  try{
    const observed=windowsAuthority.publishWindowsOwnedAuthorityFile({path:abs,bytes,expectedSha256:expected?.sha256??null,expectedFacts:original?.nativeFacts??null});
    committed=observed.committed;nativeWitness(abs,observed,true);
    const read=readRaw(repo,path);if(read.ref.sha256!==hash(bytes)||windowsRecordFacts.get(read.ref)?.nativeFacts!==observed.nativeFacts)fail('SDC-AUTHORITY-CAS','publication-readback');
    return freeze(read.ref);
  }catch(error){if(committed||Object.getOwnPropertyDescriptor(error,'committed')?.value===true)retainNativePublication();else discardHelperTemps(repo,path,bytes);throw error;}
}

function nativePrivateRead(repo,path){
  const abs=safePath(repo,path),observed=nativeWitness(abs,windowsAuthority.readWindowsOwnedAuthorityFile({path:abs,maxBytes:SESSION_AUTHORITY_LIMITS.maxRecordBytes}));
  const value={bytes:observed.bytes,ref:{path:`.git/${path}`,sha256:hash(observed.bytes),size:observed.bytes.length}};
  windowsRecordFacts.set(value.ref,observed);return value;
}

function nativeLockCreate(abs,bytes){return windowsAuthority.createWindowsOwnedAuthorityExclusiveFile({path:abs,bytes});}

export function nativeLockRemove(abs,lock,original){
  if(!original||original.nativeFacts==='removed')fail('SDC-LOCK-HELD','windows-lock-witness-missing');
  windowsAuthority.removeWindowsOwnedAuthorityFile({path:abs,expectedSha256:lock.sha256,expectedFacts:original.nativeFacts});
}

export function nativeSourceRead(path,maxBytes,privateRecord=false){
  const before=lstatSync(path),read=privateRecord?windowsAuthority.readWindowsOwnedAuthorityFile:windowsAuthority.readWindowsAuthoritySourceModule;
  const observed=read({path,maxBytes:Math.min(maxBytes,1048576)}),after=lstatSync(path);
  if(before.dev!==after.dev||before.ino!==after.ino||before.mode!==after.mode||after.nlink!==1||observed.bytes.length!==after.size)fail('SDC-AUTHORITY-CAS','windows-source-identity-drift');
  nativeWitness(path,observed);return {bytes:observed.bytes,stat:after,nativeFacts:observed.nativeFacts};
}

export function owned(stat,directory=false,path=null){if(isWin()){if(typeof path!=='string')fail('SDC-PRIVATE-PATH','windows-owned-path-required');const observation=windowsAuthority.inspectWindowsOwnedAuthorityPath({path,directory});return directory?observation:nativeWitness(path,observation);}if(stat.isSymbolicLink()||(directory?!stat.isDirectory():!stat.isFile())||(!directory&&stat.nlink!==1)||(stat.mode&0o077)!==0||(typeof process.getuid==='function'&&stat.uid!==process.getuid()))fail('SDC-PRIVATE-PATH','private-ownership');}

export function readRaw(repo,path){if(isWin()){lstatSync(safePath(repo,path));return nativePrivateRead(repo,path);}const abs=safePath(repo,path);let fd;try{const before=lstatSync(abs);owned(before);if(before.size>SESSION_AUTHORITY_LIMITS.maxRecordBytes)fail('SDC-AUTHORITY-UNAVAILABLE','oversized-record');fd=openSync(abs,constants.O_RDONLY|constants.O_NOFOLLOW);const opened=fstatSync(fd);owned(opened);const bytes=readFileSync(fd);const after=lstatSync(abs);if(before.dev!==opened.dev||before.ino!==opened.ino||opened.dev!==after.dev||opened.ino!==after.ino||before.mode!==after.mode||bytes.length!==after.size||!equal(hash(bytes),hash(readFileSync(abs))))fail('SDC-AUTHORITY-CAS','physical-record-drift');return {bytes,ref:{path:`.git/${path}`,sha256:hash(bytes),size:bytes.length}};}finally{if(fd!==undefined)closeSync(fd);}}

export function readRecord(repo,path){const read=readRaw(repo,path);try{const value=JSON.parse(read.bytes.toString('utf8'));if(canonical(value)!==read.bytes.toString('utf8'))fail('SDC-AUTHORITY-UNAVAILABLE','noncanonical-record-json');return {...read,value};}catch{fail('SDC-AUTHORITY-UNAVAILABLE','invalid-record-json');}}

export function readRef(repo,value){assertAdmissionDeadline();ref(value);const read=readRecord(repo,value.path.slice(5));if(!equal(read.ref,value))fail('SDC-AUTHORITY-CAS','reference-preimage-changed');return read;}

export function privateDirectories(repo,path){if(isWin()){let cursor=repo.commonDir;for(const part of dirname(path).split('/')){cursor=resolve(cursor,part);if(!existsSync(cursor))windowsAuthority.createWindowsOwnedAuthorityDirectory({path:cursor});windowsAuthority.inspectWindowsOwnedAuthorityPath({path:cursor,directory:true});}return;}let cursor=repo.commonDir;for(const part of dirname(path).split('/')){cursor=resolve(cursor,part);if(!existsSync(cursor))mkdirSync(cursor,{mode:0o700});owned(lstatSync(cursor),true);}}

// Directory fsync. On win32 the platform may refuse it (EPERM and siblings); that counts as a succeeded write and is
// reported as a bounded warning field instead of being thrown. Platform and fs port are injectable for tests.
const WIN32_DIRECTORY_FSYNC_TOLERATED=Object.freeze(['EPERM','EINVAL','EISDIR','EACCES','ENOTSUP']);

export function syncRegistryDirectory(path,{platform=process.platform,fs:port={openSync,fsyncSync,closeSync}}={}){
  let fd;
  try{fd=port.openSync(path,constants.O_RDONLY);port.fsyncSync(fd);return {durability:'synced'};}
  catch(error){if(platform!=='win32'||!WIN32_DIRECTORY_FSYNC_TOLERATED.includes(error?.code))throw error;return {durability:'unsupported',syncErrorCode:error.code};}
  finally{if(fd!==undefined)port.closeSync(fd);}
}

export function syncDirectory(path){return syncRegistryDirectory(path);}

// C19J-W243: a record or temp file a writer published (or began to) under ROOT and could not index must not stay where the closure walk meets it:
// it is moved into an aside outside ROOT (retained, never deleted), the move retried on a transient Windows code. A leftover that still cannot
// be moved is never kept silently: the refusal names it, so `inspect` and the repair tools can.
function retainLeftovers(repo,paths,cause){
  const aside=`${ABANDONED}/${new Date().toISOString().replace(/[^0-9]/g,'')}-${randomBytes(4).toString('hex')}-unindexed-record`,kept=[];let moved=0;
  const witnesses=(boundaryContext.getStore()??legacyControlContext.getStore())?.nativeWitnesses;
  for(const path of paths){
    const abs=safePath(repo,path);
    try{lstatSync(abs);}catch(error){if(error?.code==='ENOENT')continue;kept.push(`${path.slice(ROOT.length+1)} (${error?.code??'error'})`);continue;}
    try{const to=`${aside}/${path.slice(ROOT.length+1)}`;privateDirectories(repo,to);moveFile(abs,safePath(repo,to));witnesses?.delete(witnessKey(abs));moved+=1;}
    catch(error){kept.push(`${path.slice(ROOT.length+1)} (${error?.code??'error'})`);}
  }
  if(kept.length)fail('SDC-AUTHORITY-UNAVAILABLE',`unindexed-record-retained: ${kept.join(', ')} could not be moved aside; ${cause}`.slice(0,480));
  if(moved)try{writeFileSync(safePath(repo,`${aside}/leftover.json`),canonical({schema:'pipeline.session-authority-unindexed-record.v1',cause:String(cause).slice(0,240),movedAt:new Date().toISOString()}),{mode:0o600,flag:'wx'});}catch{/* the records are already moved */}
  return aside;
}

/** A temp file of this writer's own failed publication: removed, or (when it cannot be) retained aside. */
function discardTemp(repo,path){try{unlinkFile(safePath(repo,path));}catch(error){if(error?.code==='ENOENT')return;retainLeftovers(repo,[path],`a publish temp could not be removed (${error?.code??'error'})`);}}

/** The helper writes `.authority-<guid>.tmp` beside its target and may keep it when it loses (a lost exclusive create, a refused replace): a temp holding exactly this attempt's bytes is this attempt's. */
function discardHelperTemps(repo,path,bytes){
  if(!isWin())return;
  const dir=dirname(path),digest=hash(bytes);let names;
  try{names=readdirSync(safePath(repo,dir)).filter(name=>/^\.authority-[0-9a-f]{32}\.tmp$/.test(name));}catch{return;}
  for(const name of names){let same=false;try{same=hash(readFileSync(safePath(repo,`${dir}/${name}`)))===digest;}catch{same=false;}if(same)discardTemp(repo,`${dir}/${name}`);}
}

/** Of the records a failed operation published at new paths, those the producer record on disk does not index are leftovers. */
export function retainUnindexed(repo,row,paths,error){
  const indexed=new Set([...row.record.value.members.map(e=>e.memberRef.path),...row.record.value.targetCertificates.map(e=>e.certificateRef.path)]);
  const orphans=paths.filter(path=>!indexed.has(`.git/${path}`));
  if(orphans.length)retainLeftovers(repo,orphans,`${error?.reason??error?.code??'a publication'} failed after the record was published`);
}

function publishOriginal(repo,path,value,expected=null,record=null){
  safePath(repo,path);privateDirectories(repo,path);const abs=safePath(repo,path),bytes=Buffer.from(canonical(value));
  if(bytes.length>SESSION_AUTHORITY_LIMITS.maxRecordBytes)fail('SDC-AUTHORITY-UNAVAILABLE','oversized-publication');
  let preimage=null;
  function check(reason){
    if(expected===null){if(existsSync(abs))fail('SDC-AUTHORITY-CAS',reason);}
    else{
      const read=readRaw(repo,path);
      if(!equal(read.ref,expected))fail('SDC-AUTHORITY-CAS',reason);
      preimage={type:'file',mode:lstatSync(abs).mode&0o777,bytes:read.ref.size,sha256:read.ref.sha256};
    }
  }
  check('publication-preimage-changed');
  if(isWin()){
    const result=nativePublish(repo,path,abs,bytes,expected);
    if(record)record({preimage,postimage:publicationImage(repo,path),originalExpectedRef:expected,originalPostimageRef:result});
    return result;
  }
  const temp=`${path}.tmp-${randomBytes(16).toString('hex')}`,tempAbs=safePath(repo,temp);
  let fd=openSync(tempAbs,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
  try{
    try{writeFileSync(fd,bytes);fsyncSync(fd);}finally{closeSync(fd);}
    check('publication-race');renameFile(tempAbs,abs);
  }catch(error){discardTemp(repo,temp);throw error;}
  syncDirectory(dirname(abs));
  const read=readRaw(repo,path);if(read.ref.sha256!==hash(bytes))fail('SDC-AUTHORITY-CAS','publication-readback');
  if(record)record({preimage,postimage:{type:'file',mode:lstatSync(abs).mode&0o777,bytes:read.ref.size,sha256:read.ref.sha256},originalExpectedRef:expected,originalPostimageRef:read.ref});
  return freeze(read.ref);
}

export function createSessionAuthorityMethodStageObserver({onStage}){if(typeof onStage!=='function')fail('SDC-AUTHORITY-UNAVAILABLE','invalid-stage-observer');const value=Object.freeze({onStage});stageBrands.add(value);return value;}

export function withSessionAuthorityMethodStages({observer},callback){if(!stageBrands.has(observer)||typeof callback!=='function')fail('SDC-AUTHORITY-UNAVAILABLE','unbranded-stage-observer');return stageContext.run(observer,callback);}

export function stage(name,record,memberRef,releaseRef=null){const observer=stageContext.getStore();if(observer)observer.onStage(freeze({stage:name,producerId:record.producerId,memberId:record.memberId,memberGeneration:record.memberGeneration,memberRef,releaseRef}));}

// FB3-PF-55: the registry lock names its owner. A lock outlives its holder when the holder is killed
// (a hook at its host timeout) or when a failed domain transition retains it; before, no one could
// tell such a lock from a live one, and every repair needed the lock it was meant to repair. A lock
// whose owner is provably gone is retired (moved aside, never deleted) on the next entry. A lock
// whose owner cannot be judged refuses and names `release-lock`; a live one names `wait`.
export const LOCK_PATH=`${ROOT}/registry.lock`;

export const REPAIR_SCRIPT=fileURLToPath(new URL('../scripts/session-authority-repair.mjs',import.meta.url));

const hostSha256=()=>hash(hostname());

// W2-R2 (AC-127, C2-P1-WIN-ORPHAN): on Windows the owner names its process start (`win32-<ticks>`), so a later reader can tell a
// reused pid from the owner. An owner whose start cannot be observed records no process and stays unjudgeable.
export function sessionAuthorityLockOwner({platform=process.platform,observeWindows=observeWindowsProcessIdentity}={}){
  let observed=null;if(platform==='linux'){try{observed=observeLinuxProcess(process.pid);}catch{observed=null;}}
  if(platform==='win32'){try{const found=observeWindows({pid:process.pid});if(found?.status==='present'&&typeof found.processStart==='string'&&found.processStart.startsWith('win32-'))observed={start:found.processStart,bootSha256:null};}catch{observed=null;}}
  const processFact=observed?(platform==='win32'?{start:observed.start}:{start:observed.start,bootSha256:observed.bootSha256}):null;
  return {pid:process.pid,hostSha256:hostSha256(),process:processFact,acquiredAt:new Date().toISOString()};
}

const lockOwner=()=>sessionAuthorityLockOwner();

/** live | dead | unknown. Dead only on proof: no such process, a zombie, another boot or a reused pid. */
export function judgeSessionAuthorityLockOwner(value,{observe=observeLinuxProcess,platform=process.platform,host=hostSha256(),observeWindows=observeWindowsProcessIdentity}={}){
  const owner=value?.owner;
  if(!owner||typeof owner!=='object'||!Number.isSafeInteger(owner.pid)||owner.pid<1||owner.hostSha256!==host)return 'unknown';
  if(platform==='win32'){
    // Same host only (checked above). A vanished pid is dead whatever start was recorded; a present pid is the owner only
    // when its recorded win32 start matches, and a different win32 start is a reused pid. Anything else is not proof.
    let found;try{found=observeWindows({pid:owner.pid});}catch{return 'unknown';}
    if(found?.status==='absent')return 'dead';
    if(found?.status!=='present'||typeof found.processStart!=='string'||!found.processStart.startsWith('win32-'))return 'unknown';
    const start=owner.process?.start;
    if(typeof start!=='string'||!start.startsWith('win32-'))return 'unknown';
    return found.processStart===start?'live':'dead';
  }
  if(platform!=='linux'||!owner.process||typeof owner.process.start!=='string'||typeof owner.process.bootSha256!=='string')return 'unknown';
  let observed;try{observed=observe(owner.pid);}catch{return 'unknown';}
  if(observed===null||['Z','X'].includes(observed.state))return 'dead';
  return observed.bootSha256!==owner.process.bootSha256||observed.start!==owner.process.start?'dead':'live';
}

/** The lock as a reader sees it, without taking it: absent, or its bytes, identity, owner and age. */
export function inspectSessionAuthorityLock({repository:input,judge=judgeSessionAuthorityLockOwner}={}){
  const repo=repository(input);return freeze(observeLock(repo,judge));
}

function observeLock(repo,judge=judgeSessionAuthorityLockOwner){
  const abs=safePath(repo,LOCK_PATH);let stat;
  try{stat=lstatSync(abs);}catch(error){if(error?.code==='ENOENT')return {status:'absent'};throw error;}
  let bytes=Buffer.alloc(0);
  if(stat.isFile()&&stat.size<=65536){try{bytes=readFileSync(abs);}catch(error){if(error?.code==='ENOENT')return {status:'absent'};throw error;}}
  let value=null;try{value=JSON.parse(bytes.toString('utf8'));}catch{value=null;}
  const acquiredAt=typeof value?.owner?.acquiredAt==='string'?value.owner.acquiredAt:null;
  const since=Date.parse(acquiredAt??'')||stat.mtimeMs;
  return {status:'held',owner:judge(value),pid:Number.isSafeInteger(value?.owner?.pid)?value.owner.pid:null,schema:typeof value?.schema==='string'?value.schema:null,
    acquiredAt:acquiredAt??new Date(stat.mtimeMs).toISOString(),ageSeconds:Math.max(0,Math.round((Date.now()-since)/1000)),
    sha256:hash(bytes),dev:String(stat.dev),ino:String(stat.ino)};
}

// K12: a taker of the registry lock waits for a live holder, bounded. A hook runs under a 10 s host timeout
// (hooks/hooks.json, the shortest relevant one) and still has its own work to do once it holds the lock, and
// retryWhileSessionAuthorityLockHeld (native-goldfish-host-state.mjs) already loops around this call, so the
// bound is short: a holder normally keeps the lock for milliseconds, 1.5 s covers a slow disk or a busy
// machine and leaves the hook more than 8 s for its own work.
export const SESSION_AUTHORITY_LOCK_WAIT_MS=1500;

const SESSION_AUTHORITY_LOCK_POLL_MS=50;

const lockSleep=ms=>Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,ms);

// K12: retired registry locks (`<stamp>-<hex>-registry-lock`, holding only the lock and its retire.json) are kept
// for forensics, newest SESSION_AUTHORITY_RETIRED_LOCKS_KEPT only. Observed 2026-10-21: ~70 in 1.5 days, one per
// killed hook, each identical in kind; the last 20 keep roughly the latest half-day of churn, which is what a
// forensic read of "who died holding the lock" needs, and bound the directory. Directories of any other kind
// (drift-heal, move-aside, take-over, source-update, ...) hold registry content or decisions and are never swept.
export const SESSION_AUTHORITY_RETIRED_LOCKS_KEPT=20;

function sweepRetiredLocks(repo){
  try{
    const base='agent-pipeline/session-authority-abandoned',dir=safePath(repo,base);
    const names=readdirSync(dir).filter(name=>/^\d{14,}-[0-9a-f]{8}-registry-lock$/.test(name)).sort();
    for(const name of names.slice(0,Math.max(0,names.length-SESSION_AUTHORITY_RETIRED_LOCKS_KEPT))){
      const abs=safePath(repo,`${base}/${name}`),stat=lstatSync(abs);
      if(stat.isSymbolicLink()||!stat.isDirectory())continue;
      const inner=readdirSync(abs);
      if(inner.some(file=>file!=='registry.lock'&&file!=='retire.json'))continue;
      for(const file of inner)unlinkSync(safePath(repo,`${base}/${name}/${file}`));
      rmdirSync(abs);
    }
  }catch{/* best effort: a sweep that fails leaves the forensic copies, never the lock */}
}

/** Moves exactly the observed lock aside. A lock created after it was observed is put back, never removed. */
function retireLock(repo,observed,cause,io={},report={}){
  const syncDir=io.syncDirectory??syncDirectory,renameFn=io.rename??renameSync;
  const dir=`agent-pipeline/session-authority-abandoned/${new Date().toISOString().replace(/[^0-9]/g,'')}-${randomBytes(4).toString('hex')}-registry-lock`;
  privateDirectories(repo,`${dir}/marker`);
  const lockAbs=safePath(repo,LOCK_PATH),asideAbs=safePath(repo,`${dir}/registry.lock`);
  try{renameFn(lockAbs,asideAbs);}catch(error){if(error?.code==='ENOENT')return null;throw error;}
  const moved=lstatSync(asideAbs),bytes=readFileSync(asideAbs);
  if(String(moved.dev)!==observed.dev||String(moved.ino)!==observed.ino||hash(bytes)!==observed.sha256){
    try{linkSync(asideAbs,lockAbs);unlinkSync(asideAbs);}catch{}
    fail('SDC-LOCK-HELD','registry-lock-changed-while-retiring');
  }
  // The lock is already moved aside and verified here. A directory fsync the platform refuses (Windows EPERM) no longer
  // makes the removal look like a failure; it is reported as unsupported durability.
  try{syncDir(dirname(lockAbs));report.durability='synced';}catch(error){report.durability='unsupported';report.syncErrorCode=typeof error?.code==='string'?error.code:'UNKNOWN';}
  try{writeFileSync(safePath(repo,`${dir}/retire.json`),canonical({schema:'pipeline.session-authority-lock-retirement.v1',cause,owner:observed.owner,pid:observed.pid,acquiredAt:observed.acquiredAt,retiredAt:new Date().toISOString()}),{mode:0o600,flag:'wx'});}catch{}
  sweepRetiredLocks(repo);
  return dir;
}

/** E2: the repair a held registry lock prints: the existing wait or release-lock sentence, then the one route that clears it (inspect, heal, last resort move-aside). */
export function registryLockRepairText(observed,root){
  const who=observed.pid===null||observed.pid===undefined?'an owner it does not record':`pid ${observed.pid}`;
  const waitedMs=observed.waitedMs??0;
  const routine=fileURLToPath(new URL('../scripts/routine-repair.mjs',import.meta.url));
  const head=observed.owner==='live'
    ?`the registry lock is held by a running Pipeline process (${who}, for ${observed.ageSeconds}s)${waitedMs>0?` and did not clear within the ${waitedMs}ms bounded wait; retry the operation, or wait longer`:''}. Wait for it: node ${REPAIR_SCRIPT} wait --root ${root} --timeout 120`
    :`the registry lock is held by ${who} for ${observed.ageSeconds}s, and that owner cannot be confirmed alive or gone. If no Pipeline process runs for this repository: node ${REPAIR_SCRIPT} release-lock --root ${root} --no-pipeline-running --reason "<why>"`;
  return `${head}. If it stays held although its owner has finished (for example the repair run that was just started): node ${REPAIR_SCRIPT} inspect --root ${root}, then ${targetedRepairText(root)}; only then the registry-wide repair node ${routine} run heal --root ${root} --reason "<why>", and as the last resort when no Goldfish runs node ${REPAIR_SCRIPT} move-aside --no-goldfish-running --root ${root} --reason "<why>"`;
}

/** C73 G12a (6) (B11): a stop whose host commit landed but whose registry release was lost is the usual cause of a refusal that a wait does not clear; the repair that touches only that dispatch comes
 * before any registry-wide repair: release just its member (`retire-settled-members`, which refuses a dispatch that is not settled) or land its lost record (the recovery plan). */
function targetedRepairText(root){
  const recover=fileURLToPath(new URL('../scripts/goldfish-host-commit-recover.mjs',import.meta.url));
  return `when the refusal follows a stop whose host commit already landed (its registry release was lost), repair just that dispatch first: node ${REPAIR_SCRIPT} retire-settled-members --root ${root} --reason "<why>" --dispatch-id <dispatch id> (only members of settled dispatches; the next stop also finishes such a release by itself), or for a commit whose record is missing node ${recover} plan --root ${root} --dispatch-id <dispatch id> --briefing <briefing file>`;
}

/** C30G-D3: the one recovery a registry refusal names, so a reload never leaves a dead end. Covered: the two reasons heal repairs
 * (`windows-native-identity-drift`, and `catalogue-source-closure`, a catalogue another plugin version wrote) and the HELD refusals.
 * Any other reason keeps no repair here: the namespace-drift refusal and the lock refusal carry their own (`driftRepair`,
 * `registryLockRepairText`) and an integrity fault is not healed away. A reason is named for a command only where that command really repairs it: heal re-enters the registry
 * once with fresh readings (the identity witnesses live per boundary), and move-aside is the route for a registry that holds records
 * but no catalogue (heal returns `absent` there). Every other HELD reason is a contract refusal, so it gets the read-only `inspect`. */
export function sessionAuthorityRefusalRepair(code,reason,root){
  const at=typeof root==='string'&&root!==''?root:'<repository root>';
  const verb=name=>`node ${REPAIR_SCRIPT} ${name} --root ${at}`;
  if(code==='SDC-AUTHORITY-CAS'&&reason==='windows-native-identity-drift')
    return `a registry record changed while this operation was reading it (another process, or the previous plugin version still running after a reload, replaced it). First the targeted repair, ${targetedRepairText(at)}. Then, once no Goldfish or other authority operation runs, run ${verb('heal')}: it re-enters the registry once with fresh readings and heals only a producer that has no armed or running member; then repeat the refused command. If it refuses again, ${verb('inspect')} names the exact next command`;
  if(code==='SDC-AUTHORITY-UNAVAILABLE'&&reason==='catalogue-source-closure')
    return `the registry catalogue was written by another plugin version (typical right after a plugin reload or update). Once no Goldfish or other authority operation runs, run ${verb('heal')}: it migrates the catalogue and retains the previous registry aside; then repeat the refused command. If it refuses again, ${verb('inspect')} names the exact next command`;
  if(code!=='SDC-AUTHORITY-HELD')return null;
  if(reason==='legacy-partial-registry'||reason==='legacy-retained-registry')
    return `the registry directory holds records but no catalogue (an interrupted or deleted registry). Read it with ${verb('inspect')}; once no Goldfish or other authority operation runs, put the registry aside (it is retained, never deleted, and the next governed dispatch starts it fresh): ${verb('move-aside')} --no-goldfish-running --reason "<why>"`;
  return `the registry refused this operation in its current state. Read the state with ${verb('inspect')}: it names the exact next command for every finding, or none when nothing blocks; when it names none, the refusal is a rule of the operation and not a stale state, so report the refusal code and reason`;
}

function lockHeldFault(repo,observed,reason){
  const root=repo.primaryRoot;
  const error=new Error(reason);error.name='SessionAuthorityError';error.code='SDC-LOCK-HELD';error.reason=reason;
  const waitedMs=observed.waitedMs??0;
  error.lock=freeze({owner:observed.owner,pid:observed.pid,acquiredAt:observed.acquiredAt,ageSeconds:observed.ageSeconds,waitedMs,waitBoundMs:SESSION_AUTHORITY_LOCK_WAIT_MS});
  error.repair=registryLockRepairText(observed,root);
  throw error;
}

/** Takes the registry lock, retiring a lock whose owner is provably gone; otherwise refuses naming owner, age and repair. */
export function acquireRegistryLock(repo,lockSchema,heldReason){
  try{privateDirectories(repo,LOCK_PATH);}
  catch(error){
    if(!isWin()&&error?.name!=='SessionAuthorityError'&&(error?.code==='EPERM'||error?.code==='EROFS'||error?.code==='EACCES'))
      fail('SDC-AUTHORITY-UNAVAILABLE',`registry-lock-create-failed: ${error.code} (no lock is held; read-only sandbox mount on .git/agent-pipeline/session-authority/)`);
    throw error;
  }
  const abs=safePath(repo,LOCK_PATH);
  // K12: `retired` counts retirements of a dead holder (a few at most); `races` counts lost create races; a live
  // or unjudgeable holder is waited for until SESSION_AUTHORITY_LOCK_WAIT_MS, then refused typed. An unjudgeable
  // holder is waited for too: a taker creates the file exclusively and writes its owner bytes a moment later, and
  // a reader in that gap sees an owner-less file, which is not a legacy lock.
  const started=Date.now();let retired=0,races=0;
  for(;;){
    const bytes=Buffer.from(canonical({schema:lockSchema,repositorySha256:repoDigest(repo),nonce:randomBytes(32).toString('hex'),owner:lockOwner()}));
    let fd,nativeLock;
    try{if(isWin())nativeLock=nativeLockCreate(abs,bytes);else fd=openSync(abs,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);}
    catch(error){
      discardHelperTemps(repo,LOCK_PATH,bytes);
      // C74 W2-A: a create error that is not an existing lock (read-only or sandboxed file system) is not a held lock: name the real cause.
      if(!isWin()&&error?.code!=='EEXIST')fail('SDC-AUTHORITY-UNAVAILABLE',`registry-lock-create-failed: ${String(error?.code??'unknown').replace(/[^A-Z0-9_]/g,'?').slice(0,20)} (no lock is held; the file system refused creating the registry lock, so waiting or healing does not help: check that the repository's .git directory is writable; in a sandboxed Codex run rerun the same command escalated, which the onboarding consent covers)`);
      if(retired>=2||races>=64)fail('SDC-LOCK-HELD',heldReason);
      const observed=observeLock(repo),waitedMs=Date.now()-started;
      if(observed.status==='absent'){races+=1;continue;}
      if(observed.owner==='dead'){retireLock(repo,observed,'the recorded owner process is gone');retired+=1;continue;}
      if(waitedMs<SESSION_AUTHORITY_LOCK_WAIT_MS){lockSleep(Math.min(SESSION_AUTHORITY_LOCK_POLL_MS,SESSION_AUTHORITY_LOCK_WAIT_MS-waitedMs));continue;}
      lockHeldFault(repo,{...observed,waitedMs},heldReason);
    }
    if(!isWin()){try{writeFileSync(fd,bytes);fsyncSync(fd);}finally{closeSync(fd);}}
    return {abs,nativeLock};
  }
}

/** FB3-PF-55 repair: retires a lock whose owner is not confirmed alive, on the caller's word that no Pipeline
 * process runs. It never takes the lock itself. A live owner is refused. */
export function releaseSessionAuthorityLock({repository:input,reason,judge=judgeSessionAuthorityLockOwner,io={}}={}){
  if(typeof reason!=='string'||!reason.trim()||reason.length>500||/[\u0000-\u001f\u007f]/u.test(reason))fail('SDC-AUTHORITY-UNAVAILABLE','release-lock-reason');
  const repo=repository(input),observed=observeLock(repo,judge);
  if(observed.status==='absent')return freeze({status:'absent'});
  if(observed.owner==='live')lockHeldFault(repo,observed,'registry-lock-owner-alive');
  const report={};let aside;
  try{aside=retireLock(repo,observed,`released by repair: ${reason.trim()}`,io,report);}
  catch(error){
    // A platform fault before the lock moved: report the real postcondition (retained) and a typed next action, never a rollback.
    if(error?.name==='SessionAuthorityError'||!existsSync(safePath(repo,LOCK_PATH)))throw error;
    return freeze({status:'retained',owner:observed.owner,pid:observed.pid,ageSeconds:observed.ageSeconds,
      postcondition:freeze({lock:'retained',durability:'not-attempted',errorCode:typeof error?.code==='string'?error.code:'UNKNOWN'}),
      nextAction:freeze({kind:'inspect',command:`node ${REPAIR_SCRIPT} inspect --root ${repo.primaryRoot}`})});
  }
  if(aside===null)return freeze({status:'absent'});
  const postcondition=freeze(report.durability==='synced'?{lock:'removed',durability:'synced'}:{lock:'removed',durability:'unsupported',syncErrorCode:report.syncErrorCode});
  return freeze({status:'released',aside,owner:observed.owner,pid:observed.pid,ageSeconds:observed.ageSeconds,postcondition,nextAction:freeze({kind:'none'})});
}

export function withSessionAuthorityBoundary({repository:input},callback){const repo=repository(input);if(typeof callback!=='function')fail('SDC-AUTHORITY-UNAVAILABLE','invalid-boundary-callback');const active=boundaryContext.getStore();if(active&&boundaryBrands.has(active.token)){if(!equal(active.repository,repo))fail('SDC-ROOT','nested-boundary-repository');return callback(active.token);}const path=LOCK_PATH,{abs,nativeLock}=acquireRegistryLock(repo,'pipeline.session-authority-lock.v2','registry-lock-held');const lock=readRaw(repo,path).ref;const token=Object.freeze({});const data={repository:repo,token,...(isWin()?{nativeWitnesses:new Map([[witnessKey(abs),nativeLock.nativeFacts]])}:{})};boundaryBrands.set(token,data);try{return withCustodyTopologyScope(()=>boundaryContext.run(data,()=>{data.lazyHeal=entryHeal(repo);const result=callback(token);if(result&&typeof result.then==='function')fail('SDC-AUTHORITY-UNAVAILABLE','asynchronous-boundary');return result;}));}finally{boundaryBrands.delete(token);if(!equal(readRaw(repo,path).ref,lock))fail('SDC-LOCK-HELD','registry-lock-ownership-changed');if(data.retainDomainTransition===true)fail('SDC-LOCK-HELD','domain-transition-partial-effect-retained');if(isWin())nativeLockRemove(abs,lock,nativeLock);else{unlinkSync(abs);syncDirectory(dirname(abs));}}}

// PF-86 c2: a read path WITHOUT the registry lock. The generation is the digest of the catalogue record reference (every producer or
// member change republishes it), read before and after the scan; a scan whose generation moved is refused, never returned. The
// token it hands the callback is a read-only brand for the inspect* readers; it never acquires, holds or releases the lock, and it
// performs no migration or heal. A caller that publishes under the real boundary compares the generation again before adopting.
export function readSessionAuthorityGeneration({repository:input}){const repo=repository(input);return digest(readRecord(repo,cataloguePath).ref);}

export function boundary(token){const found=boundaryBrands.get(token);if(!found||boundaryContext.getStore()?.token!==token)fail('SDC-AUTHORITY-UNAVAILABLE','expired-boundary');repository(found.repository);return found.repository;}

export function isActiveSourceOwnedSessionAuthorityBoundary({boundary:token,rootDir}={}) {
  const found=boundaryBrands.get(token);
  return !!found&&boundaryContext.getStore()?.token===token&&found.repository.primaryRoot===rootDir;
}

// A participant binds the digest of its installed source files. Reading them costs one native process start per file on win32 (about one second each),
// and the same file is shared by several producers and read again by every portsFor call, so a digest is kept per process, keyed by the file's lstat
// identity: a file whose identity, size, times or mode changed is read again, an unchanged one is not. The stat itself is still made on every call.
const sourceDigestMemo=new Map();

let sourceDigestPersisted=null;

// C19I-W238 O8: boundary entries that already ran the entry heal in this process (see withSessionAuthorityBoundary).
const entryHealed=new Set();

export function installedSourceSha256(abs,producerId,{lstat=lstatSync,read=null}={}){
  const s=lstat(abs);if(!s.isFile()||s.isSymbolicLink())fail('SDC-AUTHORITY-UNAVAILABLE',`${producerId}:source-file`);
  const key=`${s.dev}:${s.ino}:${s.size}:${s.mtimeMs}:${s.ctimeMs}:${s.mode}`,hit=sourceDigestMemo.get(abs);
  if(hit&&hit.key===key)return hit.sha256;
  // C19I-W238 O3 (ii): another process may have digested this very file, unchanged. Only the real lstat and the real read take part, so an injected one stays exact.
  const persisted=read===null&&lstat===lstatSync?persistedSourceDigests():null,identity=persisted?sourceIdentity(abs):null;
  if(persisted&&identity!==null){const stored=persisted.lookup(abs,identity);if(stored!==null){sourceDigestMemo.set(abs,{key,sha256:stored});return stored;}}
  const bytes=read?read(abs):isWin()?nativeSourceRead(abs,SESSION_AUTHORITY_LIMITS.maxSourceEntryBytes).bytes:readFileSync(abs);
  const sha256=hash(bytes);sourceDigestMemo.set(abs,{key,sha256});
  if(persisted&&identity!==null&&sourceIdentity(abs)===identity){persisted.remember(abs,identity,sha256);persisted.flush();}
  return sha256;
}

// The persisted layer is a Windows saving (a native helper start per source file); elsewhere a read costs less than trusting a file.
function persistedSourceDigests(){
  if(!isWin())return null;
  return sourceDigestPersisted??=createSourceDigestMemo({file:testSeam.sourceDigestMemoFile??defaultSourceDigestMemoFile()});
}

export function participant(def){const [producerId,,prefix,kinds,namespaceIds,paths]=def;const sourcePaths=paths.map(path=>`plugins/pipeline-core/${path}`).sort();const sources=sourcePaths.map(path=>{const abs=fileURLToPath(new URL(`../${path.slice('plugins/pipeline-core/'.length)}`,import.meta.url));return {path,sha256:installedSourceSha256(abs,producerId)};});return freeze({producerId,kinds:[...kinds],sourcePaths,sourceSha256:digest(sources),namespaceIds:[...namespaceIds]});}

export function portsFor(repo,ports){if(!Array.isArray(ports)||ports.length!==12)fail('SDC-AUTHORITY-UNAVAILABLE','complete-twelve-ports-required');return definitions.map((def,index)=>{const row=ports[index];exact(row,['producerId','port'],'participant-port');if(row.producerId!==def[0])fail('SDC-AUTHORITY-UNAVAILABLE','participant-order');const predicate=def[1][`isOwned${def[2]}AuthorityProducerPort`];if(typeof predicate!=='function'||predicate(row.port,{repository:repo})!==true)fail('SDC-AUTHORITY-UNAVAILABLE',`${def[0]}:unowned-port`);for(const method of ['readBaseline','observeOperation','observeTerminal','reconcile','readAssurance'])if(typeof row.port[method]!=='function')fail('SDC-AUTHORITY-UNAVAILABLE',`${def[0]}:missing-method`);return {port:row.port,participant:participant(def)};});}

export function sourceFacts(values,namespaces){if(!Array.isArray(values)||values.length>4096)fail('SDC-AUTHORITY-UNAVAILABLE','source-fact-bound');let total=0;for(const v of values){exact(v,['namespaceId','pathSha256','sha256','size','identity','semanticSha256'],'source-fact');if(!namespaces.includes(v.namespaceId))fail('SDC-AUTHORITY-UNAVAILABLE','unknown-namespace');sha(v.pathSha256);sha(v.sha256);sha(v.semanticSha256);exact(v.identity,['dev','ino','mode','nlink'],'source-identity');if(!/^\d+$/.test(v.identity.dev)||!/^\d+$/.test(v.identity.ino)||!Number.isSafeInteger(v.identity.mode)||v.identity.nlink!==1)fail('SDC-PRIVATE-PATH','source-identity');const journal=JOURNAL_NAMESPACES.includes(v.namespaceId),bound=v.namespaceId==='native-goldfish-host-commit'?SESSION_AUTHORITY_LIMITS.maxNativeRequestBytes:journal?SESSION_AUTHORITY_LIMITS.maxJournalEntryBytes:SESSION_AUTHORITY_LIMITS.maxSourceEntryBytes;if(!Number.isSafeInteger(v.size)||v.size<0||v.size>bound)fail('SDC-AUTHORITY-UNAVAILABLE',`source-entry-bound: a ${v.namespaceId} entry of ${v.size} bytes exceeds ${bound}`);if(!journal)total+=v.size;}if(total>SESSION_AUTHORITY_LIMITS.maxSourceTotalBytes)fail('SDC-AUTHORITY-UNAVAILABLE','source-total-bound');return values;}

export function memberships(values,p){if(!Array.isArray(values)||values.length!==p.namespaceIds.length)fail('SDC-AUTHORITY-UNAVAILABLE',`${p.producerId}:namespace-closure`);let count=0;const seen=new Set();for(const v of values){exact(v,['namespaceId','rootSha256','entrySetSha256','entryCount','sourceFacts'],'membership');if(seen.has(v.namespaceId)||!p.namespaceIds.includes(v.namespaceId))fail('SDC-AUTHORITY-UNAVAILABLE','namespace-identity');seen.add(v.namespaceId);sha(v.rootSha256);sha(v.entrySetSha256);sourceFacts(v.sourceFacts,p.namespaceIds);if(!Number.isSafeInteger(v.entryCount)||v.entryCount<0||v.entryCount!==v.sourceFacts.length)fail('SDC-AUTHORITY-UNAVAILABLE','namespace-entry-count');count+=v.entryCount;}if(count>4096)fail('SDC-AUTHORITY-UNAVAILABLE','namespace-entry-bound');return values;}

export function operation(port,handle,p){const v=port.observeOperation(handle);exact(v,['association','kinds','phase','bindingSha256','sourceFacts'],'operation');association(v.association);if(!Array.isArray(v.kinds)||!v.kinds.length||new Set(v.kinds).size!==v.kinds.length||v.kinds.some(k=>!p.kinds.includes(k))||!['reserved','armed','running','terminal-observed'].includes(v.phase))fail('SDC-AUTHORITY-UNAVAILABLE','operation-phase');sha(v.bindingSha256);sourceFacts(v.sourceFacts,p.namespaceIds);return v;}

export const cataloguePath=`${ROOT}/catalogue.json`;

export const producerPath=id=>`${ROOT}/producers/${id}.json`;

export const memberPath=m=>`${ROOT}/members/${m.producerId}/${m.memberId}.${m.memberGeneration}.json`;

export const releasePath=m=>`${ROOT}/releases/${m.producerId}/${m.memberId}.${m.memberGeneration}.json`;

const certificatePath=(producer,t,g)=>`${ROOT}/targets/${t.sessionId}/${producer}.${g}.json`;

export const schema=name=>`pipeline.session-authority-${name}.v1`;

function sameRepository(record,repo){if(record.repositorySha256!==repoDigest(repo))fail('SDC-ROOT','record-repository');}

function validateMember(m,repo,p){exact(m,['schema','repositorySha256','producerId','memberId','memberGeneration','revision','association','kinds','bindingSha256','phase','sourceFacts','createdAt','updatedAt','releaseRef'],'member');sameRepository(m,repo);if(m.schema!==schema('member')||m.producerId!==p.producerId)fail('SDC-AUTHORITY-CAS','member-domain');id(m.memberId);generation(m.memberGeneration);generation(m.revision);association(m.association);sha(m.bindingSha256);sourceFacts(m.sourceFacts,p.namespaceIds);if(!Array.isArray(m.kinds)||!m.kinds.length||m.kinds.some(k=>!p.kinds.includes(k))||new Set(m.kinds).size!==m.kinds.length||!['reserved','armed','running','terminal-observed','released'].includes(m.phase))fail('SDC-AUTHORITY-CAS','member-phase');for(const t of [m.createdAt,m.updatedAt])if(typeof t!=='string'||!Number.isFinite(Date.parse(t))||new Date(t).toISOString()!==t)fail('SDC-AUTHORITY-CAS','member-time');if(m.phase==='released')ref(m.releaseRef);else if(m.releaseRef!==null)fail('SDC-AUTHORITY-CAS','unexpected-release');return m;}

export function validateRelease(r,repo,m,p){exact(r,['schema','repositorySha256','producerId','memberId','memberGeneration','memberPreimageSha256','bindingSha256','terminal','sourceFacts','createdAt'],'release');sameRepository(r,repo);if(r.schema!==schema('release')||r.producerId!==m.producerId||r.memberId!==m.memberId||r.memberGeneration!==m.memberGeneration||r.bindingSha256!==m.bindingSha256||!['completed','cancelled','consumed','revoked','stopped','continuity-released','lost-binding-recovered'].includes(r.terminal))fail('SDC-AUTHORITY-CAS','release-domain');sha(r.memberPreimageSha256);sourceFacts(r.sourceFacts,p.namespaceIds);if(!r.sourceFacts.length||new Date(r.createdAt).toISOString()!==r.createdAt)fail('SDC-AUTHORITY-CAS','release-terminal-evidence');return r;}

function defaultPorts(repo){return definitions.map(def=>{const factory=def[1][`create${def[2]}AuthorityProducerPort`];if(typeof factory!=='function')fail('SDC-AUTHORITY-UNAVAILABLE',`${def[0]}:factory-unavailable`);return {producerId:def[0],port:factory({repository:repo})};});}

export function boundaryPorts(token){const data=boundaryBrands.get(token);return data.ports??=portsFor(data.repository,defaultPorts(data.repository));}

function closedCatalogue(c,repo,ports){exact(c,['schema','repositorySha256','generation','participantSetSha256','participants','producers'],'catalogue');sameRepository(c,repo);generation(c.generation);const expected=ports.map(p=>p.participant);if(c.schema!==schema('catalogue')||!equal(c.participants,expected)||c.participantSetSha256!==digest(expected)||!Array.isArray(c.producers)||c.producers.length!==12)fail('SDC-AUTHORITY-UNAVAILABLE','catalogue-source-closure');return c;}

// PF-52: every participant binds its producer's installed source digest, so a plugin update that
// changes a producer source leaves a catalogue that can never close again. A readable catalogue of
// this repository whose participants differ from the installed ones is migrated under the lock:
// the whole registry is moved aside (retained, never deleted) and, when the producers, kinds and
// namespaces are unchanged, its records are republished bound to the installed sources, so every
// member, release and integration keeps its phase. Members and releases carry no source digest
// and are republished byte for byte; producers, catalogue and current target certificates are
// rebound. A changed producer structure, or any fault while rebinding, leaves the registry
// catalogue-less, and the next owner initializes it fresh from every producer's own namespace,
// as in a new repository. Another repository's catalogue is left for stateRead to refuse.
let installedParticipantsMemo=null;

function installedParticipants(){return installedParticipantsMemo??=freeze(definitions.map(participant));}

export function moveRegistryAside(repo,aside){
  privateDirectories(repo,`${aside}/marker`);
  // C19J-W243: a move that faults part-way puts the entries it already moved back, so the registry is whole again instead of half-moved.
  const moved=[];
  try{for(const name of readdirSync(safePath(repo,ROOT)).sort())if(name!=='registry.lock'){moveFile(safePath(repo,`${ROOT}/${name}`),safePath(repo,`${aside}/${name}`));moved.push(name);}}
  catch(error){
    const stuck=[];for(const name of moved.reverse()){try{moveFile(safePath(repo,`${aside}/${name}`),safePath(repo,`${ROOT}/${name}`));}catch{stuck.push(name);}}
    if(stuck.length)error.notRestored=stuck;
    throw error;
  }
  syncDirectory(safePath(repo,ROOT));
}

function rebindSourceUpdatedRegistry(repo,catalogue,aside,expected){
  const prior=catalogue.participants;
  if(!Array.isArray(prior)||prior.length!==expected.length||!Array.isArray(catalogue.producers)||catalogue.producers.length!==expected.length
    ||prior.some((p,i)=>p?.producerId!==expected[i].producerId||!equal(p.kinds,expected[i].kinds)||!equal(p.namespaceIds,expected[i].namespaceIds)))return false;
  const fromAside=value=>{ref(value);const local=value.path.slice(5);if(!local.startsWith(`${ROOT}/`))fail('SDC-PRIVATE-PATH','migration-reference');const read=readRecord(repo,`${aside}${local.slice(ROOT.length)}`);if(read.ref.sha256!==value.sha256||read.ref.size!==value.size)fail('SDC-AUTHORITY-CAS','migration-reference-preimage');return read.value;};
  const republish=(value,original)=>{const written=publish(repo,original.path.slice(5),value);if(!equal(written,original))fail('SDC-AUTHORITY-CAS','migration-republish');return written;};
  const participantSetSha256=digest(expected),targets=new Map(),rows=[];
  catalogue.producers.forEach((entry,i)=>{
    if(entry?.producerId!==expected[i].producerId)fail('SDC-AUTHORITY-CAS','migration-producer-order');
    const p=fromAside(entry.producerRef);
    const members=p.members.map(e=>{const m=fromAside(e.memberRef);const memberRef=republish(m,e.memberRef);
      const release=m.releaseRef?{value:fromAside(m.releaseRef),ref:republish(fromAside(m.releaseRef),m.releaseRef)}:null;return {value:m,ref:memberRef,release};});
    for(const c of p.targetCertificates)targets.set(digest(c.target),c.target);
    const value={...p,participantSetSha256,sourceSha256:expected[i].sourceSha256,targetCertificates:[]};
    rows.push({participant:expected[i],record:{value,ref:publish(repo,producerPath(p.producerId),value)},members,certificates:[]});
  });
  const value={...catalogue,participants:expected,participantSetSha256,producers:rows.map(row=>({producerId:row.participant.producerId,producerRef:row.record.ref,producerGeneration:row.record.value.generation}))};
  const state={catalogue:{value,ref:publish(repo,cataloguePath,value)},rows};
  for(const t of targets.values())refreshCertificates(repo,state,t);
  // A version that derives a producer baseline differently would fail namespace-drift at the next
  // read, so the rebind is checked against the producers themselves; a fault falls back to fresh.
  let ports=null;
  try{ports=definitions.map(def=>({producerId:def[0],port:def[1][`create${def[2]}AuthorityProducerPort`]({repository:repo})}));}catch{ports=null;}
  // PF-55: a namespace that changed while the old version held it is healed exactly as at a boundary entry.
  if(!ports)return {healed:[]};
  const read=portsFor(repo,ports),healed=healDrift(repo,stateRead(repo,read,{reconcile:false}),null);
  stateRead(repo,read);
  return {healed};
}

// PF-55 (D51 (1), PO decision): a producer namespace that changed outside the registry no longer
// makes the registry unreadable for good. Ordinary causes are a commit, push-prepare's fold, a git
// checkout of a bound file, or an expired capability. While no bound member of that producer is
// armed or running, the live namespace becomes its new baseline, and a marker under
// session-authority-abandoned retains the prior producer record. A bound armed or running member
// keeps the strict namespace-drift refusal, because its operation was admitted on the old
// namespace. A producer whose reconcile throws is left for the operation's own read to report.
export const HEAL_IN_FLIGHT=new Set(['armed','running']);

// `cause` null: the caller already retains the prior registry (the source-update rebind), so no marker is written.
export function healDrift(repo,state,cause='a producer namespace changed outside the registry while none of its bound members was armed or running'){
  const plans=[];
  state.rows.forEach((row,i)=>{
    let current;
    try{current=memberships(row.port.reconcile({producerRecord:freeze(structuredClone(row.record.value)),memberRecords:freeze(row.members.map(m=>m.value)),releaseRecords:freeze(row.members.filter(m=>m.release).map(m=>m.release.value))}),row.participant);}catch{return;}
    if(equal(current,row.record.value.baseline))return;
    // C73 G12a (2): a bound armed or running member keeps the strict refusal, EXCEPT when the producer itself proves that the drift is explained only by dispatches that have landed their commit (the
    // port answers from the live namespace and Git; its in-flight siblings are still verified member by member by the reconcile above). Without that method, or on any doubt, nothing changes.
    if(row.members.some(m=>m.value.association.state==='bound'&&HEAL_IN_FLIGHT.has(m.value.phase))){
      let explained=false;
      try{explained=typeof row.port.driftExplainedBySettledDispatches==='function'&&row.port.driftExplainedBySettledDispatches({baseline:row.record.value.baseline,current})===true;}catch{explained=false;}
      if(!explained)return;
    }
    const namespaces=[...new Set(current.filter(n=>!row.record.value.baseline.some(b=>equal(b,n))).map(n=>n.namespaceId))];
    plans.push({index:i,current,namespaces,prior:row.record.value});
  });
  const healed=plans.map(plan=>({producerId:plan.prior.producerId,namespaces:plan.namespaces,prior:plan.prior}));
  // Critic F8: the marker retaining every prior producer record is written first; if it cannot be written, nothing
  // is healed and the operation's own read keeps the strict refusal.
  if(plans.length&&cause!==null)try{writeHealMarker(repo,healed,cause);}catch(markerError){
    const error=new Error('heal-marker-unwritable');error.name='SessionAuthorityError';error.code='SDC-AUTHORITY-UNAVAILABLE';
    error.reason=`heal-marker-unwritable (${String(markerError?.reason??markerError?.code??markerError?.message).slice(0,80)})`;
    error.repair=`the heal retains every prior producer record under ${join(repo.commonDir,'agent-pipeline/session-authority-abandoned')} before it changes a baseline, and no baseline changed; once that is a writable directory, run node ${REPAIR_SCRIPT} heal --root ${repo.primaryRoot}`;
    throw error;
  }
  for(const plan of plans)saveProducer(repo,state,plan.index,{...state.rows[plan.index].record.value,baseline:plan.current,lastTransitionSha256:digest({healedBaseline:plan.current})});
  if(plans.length)refreshCertificates(repo,state);
  return healed;
}

/** Critic F7: the strict drift refusal (a bound member in flight) names those members and the repair, not only the
 * producer. The reason stays `<producer>:namespace-drift`, which the repair's diagnosis reads. A producer whose own
 * reconcile refuses its namespace gets the same repair, under its own code and reason. */
function driftRepair(repo,producerId,members,refusal=null){
  const inFlight=members.filter(m=>m.value.association.state==='bound'&&HEAL_IN_FLIGHT.has(m.value.phase)).map(m=>`${m.value.memberId} (${m.value.phase})`);
  const held=inFlight.length?` while ${inFlight.join(', ')} ${inFlight.length===1?'is':'are'} in flight`:'';
  const cause=refusal!==null?`${producerId}'s reconcile refuses its records (${refusal})${held}`
    :`${producerId}'s namespace changed outside the registry${held?`${held}, so it is not healed`:', and no heal took it (a heal that cannot retain its marker heals nothing; heal reports why)'}`;
  return `${cause}. Run node ${REPAIR_SCRIPT} inspect --root ${repo.primaryRoot}: it names the slice that holds each reservation and the command that releases it (cancel --started once its Goldfish no longer runs); ${targetedRepairText(repo.primaryRoot)}; then the registry-wide heal`;
}

/** C19I-W238 O8: the heal every boundary entry used to run (a full stateRead and closure walk, then the callback's own) runs once per process for a
 * repository, or again after a stateRead of this process met a namespace drift. A catalogue bound to other participant sources is still migrated on
 * every entry (one catalogue read). The heal is an availability convenience: what the callback's own stateRead verifies is unchanged, and a drift it
 * meets is refused with the repair command exactly as before; the repair's heal verb stays unconditional. */
function entryHeal(repo){
  const migrated=migrateSourceUpdatedCatalogue(repo),key=repoDigest(repo);
  if(migrated){entryHealed.add(key);return false;}
  if(entryHealed.has(key))return true;
  if(healDriftedCatalogue(repo)!==null)entryHealed.add(key);
  return false;
}

/** C19I-W238 O8 re-armed: an entry that skipped its heal (true above) lets the FIRST strict read of that boundary heal on demand. A namespace rewritten
 * outside the registry (push-prepare's fold, a git checkout, an expired capability) between two entries of one process shows up as exactly the
 * `<producer>:namespace-drift` that read raises; the heal then runs once (it keeps every in-flight producer strict and writes the same marker as an
 * entry heal) and the read is repeated. No fingerprint is needed: the registry records namespaces only as hashes, so the read itself is the cheapest
 * detector, and an undrifted entry still costs nothing extra. Later reads of the boundary stay strict. */
export function stateRead(repo,ports,options={}){
  const active=options.reconcile===false?undefined:boundaryContext.getStore(),lazy=active?.lazyHeal===true&&equal(active.repository,repo);
  if(lazy)active.lazyHeal=false;
  try{return stateReadOnce(repo,ports,options);}
  catch(error){
    if(!lazy||!/:namespace-drift$/u.test(String(error?.reason??'')))throw error;
    const healed=healDriftedCatalogue(repo);
    if(!healed?.length)throw error;
    entryHealed.add(repoDigest(repo));
    return stateReadOnce(repo,ports,options);
  }
}

function driftFault(repo,producerId,members){
  entryHealed.delete(repoDigest(repo));
  const error=new Error(`${producerId}:namespace-drift`);error.name='SessionAuthorityError';error.code='SDC-AUTHORITY-CAS';error.reason=`${producerId}:namespace-drift`;
  error.repair=driftRepair(repo,producerId,members);
  throw error;
}

function writeHealMarker(repo,healed,cause){
  const dir=`agent-pipeline/session-authority-abandoned/${new Date().toISOString().replace(/[^0-9]/g,'')}-${randomBytes(4).toString('hex')}-drift-heal`;
  privateDirectories(repo,`${dir}/marker`);
  for(const row of healed)writeFileSync(safePath(repo,`${dir}/${row.producerId}.json`),canonical(row.prior),{mode:0o600,flag:'wx'});
  writeFileSync(safePath(repo,`${dir}/heal.json`),canonical({schema:'pipeline.session-authority-drift-heal.v1',cause,healed:healed.map(row=>({producerId:row.producerId,namespaces:row.namespaces})),healedAt:new Date().toISOString()}),{mode:0o600,flag:'wx'});
}

function healDriftedCatalogue(repo){
  if(!existsSync(safePath(repo,cataloguePath)))return null;
  let state;
  try{state=stateRead(repo,portsFor(repo,definitions.map(def=>({producerId:def[0],port:def[1][`create${def[2]}AuthorityProducerPort`]({repository:repo})}))),{reconcile:false});}catch{return null;}
  try{return healDrift(repo,state);}catch{return null;}
}

function migrateSourceUpdatedCatalogue(repo){
  if(!existsSync(safePath(repo,cataloguePath)))return null;
  let catalogue;try{catalogue=readRecord(repo,cataloguePath).value;}catch{return null;}
  if(!catalogue||typeof catalogue!=='object'||catalogue.schema!==schema('catalogue')||catalogue.repositorySha256!==repoDigest(repo))return null;
  const expected=installedParticipants();
  if(equal(catalogue.participants,expected)&&catalogue.participantSetSha256===digest(expected))return null;
  const old=typeof catalogue.participantSetSha256==='string'&&SHA.test(catalogue.participantSetSha256)?catalogue.participantSetSha256.slice(0,12):'unknown';
  const aside=`agent-pipeline/session-authority-abandoned/${new Date().toISOString().replace(/[^0-9]/g,'')}-${randomBytes(4).toString('hex')}-source-update-${old}`;
  moveRegistryAside(repo,aside);
  let mode='fresh',cause='the producer structure changed, so the registry starts fresh';
  try{const rebound=rebindSourceUpdatedRegistry(repo,catalogue,aside,expected);if(rebound){mode='rebound';cause=`a producer source digest changed; records rebound and read back${rebound.healed.length?`; drift healed in ${rebound.healed.map(row=>`${row.producerId} (${row.namespaces.join(', ')})`).join(', ')}`:''}`;}}
  catch(error){moveRegistryAside(repo,`${aside}-partial`);cause=`the rebind faulted (${error?.code??'error'}: ${String(error?.reason??error?.message??'').slice(0,200)}), so the registry starts fresh; the partial rebind is retained in ${aside.split('/').pop()}-partial`;}
  // Critic F9: the retained directory names what happened; forensics never depend on re-reading the old catalogue.
  try{writeFileSync(safePath(repo,`${aside}/migration.json`),canonical({schema:'pipeline.session-authority-source-migration.v1',oldParticipantSetSha256:catalogue.participantSetSha256??null,installedParticipantSetSha256:digest(expected),mode,cause,migratedAt:new Date().toISOString()}),{mode:0o600,flag:'wx'});}catch{}
  return {aside,mode};
}

/**
 * The stat of one entry the closure walk listed. The registry lock is the one entry that legitimately disappears between the directory
 * listing and its stat: a process that releases the lock removes the file while another process inspects the registry, and on Windows the
 * gap is long (every stat is a PowerShell start). A vanished lock is nobody holding it any more, so the walk skips it (null); any other
 * entry that vanished means the registry changed under the read and stays a fault. `lstat` is injectable for the test.
 */
export function statListedRegistryEntry(repo,child,lstat=lstatSync){
  try{return lstat(safePath(repo,child));}
  catch(error){if(error?.code==='ENOENT'&&child===`${ROOT}/registry.lock`)return null;throw error;}
}

/**
 * C75 AL (Claude 070_15 V7): the closure walk below checks every entry of the registry tree (owner, private path, bounds, unknown entries, the
 * unindexed historical records) and one admission reads the state several times inside ONE boundary. The result is therefore memoized on the
 * boundary's own data (never across boundaries or processes, never on disk) under a key that binds everything the walk proves: the repository,
 * what the rows index (producer, member, release and certificate refs with their digests) and the identity of every walked directory and entry
 * (dev, ino, mode, nlink, uid, size, mtime and ctime in nanoseconds, plus the sorted names). It is computed with lstat and readdir only; no
 * native observation, so a hit costs no helper start. The first walk, a walk after any key change and every refused walk run the full walk below
 * unchanged; a write through publish, moveFile or unlinkFile drops the memo. A key that cannot be computed (a bound, an unreadable entry) is no
 * key: the full walk runs and raises its own refusal.
 */
function dropClosureMemo(){const active=boundaryContext.getStore();if(active)active.closureMemo=undefined;}

function registryClosureKey(repo,state){
  try{
    const lines=[repoDigest(repo)],facts=s=>[s.dev,s.ino,s.mode,s.nlink,s.uid,s.size,s.mtimeNs,s.ctimeNs].join(':');let count=0;
    for(const row of state.rows)lines.push(digest({participant:row.participant,record:row.record.ref,members:row.members.map(m=>[m.ref,m.release?m.release.ref:null]),certificates:row.certificates.map(c=>c.ref)}));
    function scan(path,abs,depth){
      if(depth>6)throw new Error('depth');
      lines.push(`d ${path} ${facts(lstatSync(abs,{bigint:true}))}`);
      for(const name of readdirSync(abs).sort()){
        const child=`${path}/${name}`,at=resolve(abs,name);let s;
        try{s=lstatSync(at,{bigint:true});}catch(error){if(error?.code==='ENOENT'){lines.push(`g ${child}`);continue;}throw error;}
        if(++count>4096)throw new Error('entries');
        if(s.isDirectory())scan(child,at,depth+1);else lines.push(`f ${child} ${facts(s)}`);
      }
    }
    scan(ROOT,safePath(repo,ROOT),0);
    return hash(lines.join('\n'));
  }catch{return null;}
}

function registryClosure(repo,state){
  const active=boundaryContext.getStore(),scope=active&&boundaryBrands.has(active.token)&&equal(active.repository,repo)?active:undefined,key=scope?registryClosureKey(repo,state):null;
  if(key!==null&&scope.closureMemo===key){noteRegistryClosure('memo-hit');return;}
  if(scope)scope.closureMemo=undefined;
  noteRegistryClosure('walk');
  registryClosureWalk(repo,state);
  if(key!==null)scope.closureMemo=key;
}

function registryClosureWalk(repo,state){const known=new Set([cataloguePath]);for(const row of state.rows){known.add(row.record.ref.path.slice(5));for(const m of row.members){known.add(m.ref.path.slice(5));if(m.release)known.add(m.release.ref.path.slice(5));}for(const c of row.certificates)known.add(c.ref.path.slice(5));}let count=0,total=0;function walk(path,depth){if(depth>6)fail('SDC-AUTHORITY-UNAVAILABLE','registry-depth-bound');const abs=safePath(repo,path);owned(lstatSync(abs),true,abs);for(const name of readdirSync(abs).sort()){assertAdmissionDeadline();const child=`${path}/${name}`,s=statListedRegistryEntry(repo,child);if(s===null)continue;if(++count>4096)fail('SDC-AUTHORITY-UNAVAILABLE','registry-entry-bound');if(s.isDirectory()){walk(child,depth+1);continue;}if(isWin()){const native=safePath(repo,child);if(!hasNativeWitness(native))owned(s,false,native);}else owned(s,false,null);total+=s.size;if(total>16777216)fail('SDC-AUTHORITY-UNAVAILABLE','registry-total-bound');if(known.has(child))continue;if(child===`${ROOT}/registry.lock`){const active=boundaryContext.getStore();if(!active||!equal(active.repository,repo))fail('SDC-LOCK-HELD','registry-lock-held');continue;}const read=readRecord(repo,child);if(read.value.schema===schema('release')){const row=state.rows.find(r=>r.participant.producerId===read.value.producerId);const member=row?.members.find(m=>m.value.memberId===read.value.memberId&&m.value.memberGeneration===read.value.memberGeneration);if(!member||member.value.phase!=='terminal-observed'||child!==releasePath(member.value))fail('SDC-AUTHORITY-CAS','unindexed-release');validateRelease(read.value,repo,member.value,row.participant);if(read.value.memberPreimageSha256!==member.ref.sha256)fail('SDC-AUTHORITY-CAS','release-prefix-preimage');continue;}if(read.value.schema===schema('target-certificate')){const c=read.value,row=state.rows.find(r=>r.participant.producerId===c.producerId),current=row?.certificates.find(p=>equal(p.value.target,c.target));exact(c,['schema','repositorySha256','producerId','participantSetSha256','sourceSha256','target','targetGeneration','memberRefs','releaseRefs','scopeFacts','projectionSha256'],'historical-certificate');sameRepository(c,repo);target(c.target);generation(c.targetGeneration);if(!current||c.targetGeneration>=current.value.targetGeneration||child!==certificatePath(c.producerId,c.target,c.targetGeneration))fail('SDC-AUTHORITY-CAS','unindexed-certificate');const {schema:ignored,repositorySha256:ignoredRepo,targetGeneration:ignoredGeneration,projectionSha256,...projected}=c;if(digest(projected)!==projectionSha256)fail('SDC-AUTHORITY-CAS','historical-certificate-digest');continue;}const printable=value=>String(value).replace(/[^\x20-\x7e]/g,'?').slice(0,100);fail('SDC-AUTHORITY-UNAVAILABLE',`unknown-registry-entry: ${printable(child.slice(ROOT.length+1))} (schema ${typeof read.value?.schema==='string'?printable(read.value.schema):'none'})`);}}walk(ROOT,0);}

function stateReadOnce(repo,ports,{reconcile=true}={}){const catalogue=readRecord(repo,cataloguePath);closedCatalogue(catalogue.value,repo,ports);const rows=ports.map((pair,i)=>{const entry=catalogue.value.producers[i];exact(entry,['producerId','producerRef','producerGeneration'],'producer-index');if(entry.producerId!==pair.participant.producerId)fail('SDC-AUTHORITY-CAS','producer-index-order');const record=readRef(repo,entry.producerRef);const p=record.value;exact(p,['schema','repositorySha256','producerId','generation','participantSetSha256','sourceSha256','baseline','members','targetCertificates','lastTransitionSha256'],'producer');sameRepository(p,repo);generation(p.generation);sha(p.lastTransitionSha256);if(p.schema!==schema('producer')||p.producerId!==entry.producerId||p.generation!==entry.producerGeneration||p.participantSetSha256!==catalogue.value.participantSetSha256||p.sourceSha256!==pair.participant.sourceSha256||entry.producerRef.path!==`.git/${producerPath(p.producerId)}`)fail('SDC-AUTHORITY-CAS','producer-source-binding');memberships(p.baseline,pair.participant);if(!Array.isArray(p.members)||!Array.isArray(p.targetCertificates)||p.members.length>4096||p.targetCertificates.length>4096)fail('SDC-AUTHORITY-UNAVAILABLE','producer-record-bound');const members=p.members.map(e=>{exact(e,['memberId','memberGeneration','memberRef'],'member-index');const loaded=readRef(repo,e.memberRef);const m=validateMember(loaded.value,repo,pair.participant);if(m.memberId!==e.memberId||m.memberGeneration!==e.memberGeneration||e.memberRef.path!==`.git/${memberPath(m)}`)fail('SDC-AUTHORITY-CAS','member-index-binding');const release=m.releaseRef?readRef(repo,m.releaseRef):null;if(release)validateRelease(release.value,repo,m,pair.participant);return {...loaded,release};});if(new Set(members.map(m=>`${m.value.memberId}/${m.value.memberGeneration}`)).size!==members.length)fail('SDC-AUTHORITY-CAS','duplicate-member');const certificates=p.targetCertificates.map(e=>{exact(e,['target','targetGeneration','certificateRef'],'certificate-index');target(e.target);generation(e.targetGeneration);const loaded=readRef(repo,e.certificateRef),c=loaded.value;exact(c,['schema','repositorySha256','producerId','participantSetSha256','sourceSha256','target','targetGeneration','memberRefs','releaseRefs','scopeFacts','projectionSha256'],'target-certificate');sameRepository(c,repo);if(c.schema!==schema('target-certificate')||c.producerId!==p.producerId||!equal(c.target,e.target)||c.targetGeneration!==e.targetGeneration||c.participantSetSha256!==p.participantSetSha256||c.sourceSha256!==p.sourceSha256||e.certificateRef.path!==`.git/${certificatePath(p.producerId,c.target,c.targetGeneration)}`)fail('SDC-AUTHORITY-CAS','certificate-binding');for(const refs of [c.memberRefs,c.releaseRefs]){if(!Array.isArray(refs))fail('SDC-AUTHORITY-CAS','certificate-refs');refs.forEach(ref);}sourceFacts(c.scopeFacts,pair.participant.namespaceIds);const {schema:ignored,repositorySha256:ignoredRepo,targetGeneration:ignoredGen,projectionSha256,...projection}=c;if(c.projectionSha256!==digest(projection))fail('SDC-AUTHORITY-CAS','certificate-projection');return loaded;});const row={...pair,record,members,certificates};if(reconcile){let reconciled;try{reconciled=pair.port.reconcile({producerRecord:freeze(p),memberRecords:freeze(members.map(m=>m.value)),releaseRecords:freeze(members.filter(m=>m.release).map(m=>m.release.value))});}catch(error){if(error&&typeof error==='object'&&typeof error.repair!=='string')error.repair=driftRepair(repo,p.producerId,members,/drift/u.test(String(error.reason??''))?null:String(error.reason??error.message??'').slice(0,120));throw error;}const current=memberships(reconciled,pair.participant);if(!equal(current,p.baseline))driftFault(repo,p.producerId,members);}return row;});const state={catalogue,rows};registryClosure(repo,state);return state;}

export function saveProducer(repo,state,index,value){const row=state.rows[index];value.generation=generation(row.record.value.generation+1);row.record={value,ref:publish(repo,producerPath(value.producerId),value,row.record.ref)};const c={...state.catalogue.value,generation:generation(state.catalogue.value.generation+1),producers:state.catalogue.value.producers.map((e,i)=>i===index?{producerId:e.producerId,producerRef:row.record.ref,producerGeneration:value.generation}:e)};state.catalogue={value:c,ref:publish(repo,cataloguePath,c,state.catalogue.ref)};}

export function sortedRefs(values){const map=new Map(values.map(v=>[v.path,v]));if(map.size!==values.length)for(const v of values)if(!equal(map.get(v.path),v))fail('SDC-AUTHORITY-CAS','conflicting-references');return [...map.values()].sort((a,b)=>a.path.localeCompare(b.path));}

export function projection(row,t,participantSetSha256){const relevant=row.members.filter(m=>m.value.association.state==='unbound'||equal(m.value.association.target,t));const memberRefs=sortedRefs(relevant.filter(m=>m.value.phase!=='released').map(m=>m.ref));const releaseRefs=sortedRefs(relevant.filter(m=>m.release).map(m=>m.release.ref));const facts=relevant.flatMap(m=>m.value.sourceFacts);const lockFacts=row.record.value.baseline.flatMap(m=>m.sourceFacts).filter(f=>/lock/.test(f.namespaceId));for(const f of lockFacts)if(!facts.some(v=>equal(v,f)))facts.push(f);facts.sort((a,b)=>a.namespaceId.localeCompare(b.namespaceId)||a.pathSha256.localeCompare(b.pathSha256));return {target:t,producerId:row.participant.producerId,participantSetSha256,sourceSha256:row.participant.sourceSha256,memberRefs,releaseRefs,scopeFacts:facts};}

export function refreshCertificates(repo,state,extraTarget=null){const targets=new Map();for(const row of state.rows)for(const c of row.certificates)targets.set(digest(c.value.target),c.value.target);if(extraTarget)targets.set(digest(extraTarget),extraTarget);for(let i=0;i<state.rows.length;i++){const row=state.rows[i];let changed=false;const certificates=[...row.certificates],fresh=[];
    // C19J-W243: a certificate is published at a new path before the producer record indexes it; a failure in between moves it aside.
    try{for(const t of targets.values()){const projected=projection(row,t,state.catalogue.value.participantSetSha256);const prior=certificates.find(c=>equal(c.value.target,t));if(prior?.value.projectionSha256===digest(projected))continue;const generationValue=prior?generation(prior.value.targetGeneration+1):1;const value={schema:schema('target-certificate'),repositorySha256:repoDigest(repo),...projected,targetGeneration:generationValue,projectionSha256:digest(projected)};const path=certificatePath(row.participant.producerId,t,generationValue);const written={value,ref:publish(repo,path,value)};fresh.push(path);if(prior)certificates.splice(certificates.indexOf(prior),1,written);else certificates.push(written);changed=true;}if(changed){row.certificates=certificates;const value={...row.record.value,targetCertificates:certificates.map(c=>({target:c.value.target,targetGeneration:c.value.targetGeneration,certificateRef:c.ref}))};saveProducer(repo,state,i,value);}}catch(error){retainUnindexed(repo,row,fresh,error);throw error;}}}

// C19I-W238: every dispatch publishes a member and a release for the native-goldfish producer and nothing ever left the walked registry
// (27 settled reservations in the measured repository); each costs two reads in every stateRead. A member that is released, and whose
// operation therefore reconciles as terminal-observed without a member record, is settled: the newest SESSION_AUTHORITY_SETTLED_MEMBERS_KEPT
// stay indexed (a late reader of a recent release still finds it), the older ones are retained under session-authority-abandoned (their member
// and release files moved byte for byte, with the prior producer record) and leave the producer index. Unsettled members are never touched.
export const SESSION_AUTHORITY_SETTLED_MEMBERS_KEPT=16;

export const PRUNED_PRODUCERS=Object.freeze(['native-goldfish']);

export function pruneSettledMembers(repo,state,index,keep=SESSION_AUTHORITY_SETTLED_MEMBERS_KEPT,soft=false){
  const row=state.rows[index];
  if(!PRUNED_PRODUCERS.includes(row.participant.producerId)||!Number.isSafeInteger(keep)||keep<1)return freeze({status:'nothing-to-prune',pruned:[]});
  const newestFirst=(a,b)=>b.value.updatedAt.localeCompare(a.value.updatedAt)||b.value.memberGeneration-a.value.memberGeneration||a.value.memberId.localeCompare(b.value.memberId);
  const drop=row.members.filter(m=>m.value.phase==='released'&&m.release).sort(newestFirst).slice(keep);
  if(!drop.length)return freeze({status:'nothing-to-prune',pruned:[]});
  const gone=new Set(drop),remaining=row.members.filter(m=>!gone.has(m));
  const value={...row.record.value,members:remaining.map(x=>({memberId:x.value.memberId,memberGeneration:x.value.memberGeneration,memberRef:x.ref})),lastTransitionSha256:digest({pruned:drop.map(m=>m.ref.sha256)})};
  // The producer must still close over what stays: a reconcile that refuses the smaller member set, or moves the baseline, prunes nothing.
  // `soft` (the call that rides on a release) turns that refusal into "nothing pruned": the release itself already succeeded.
  let current;
  try{current=memberships(row.port.reconcile({producerRecord:freeze(structuredClone(value)),memberRecords:freeze(remaining.map(x=>x.value)),releaseRecords:freeze(remaining.filter(x=>x.release).map(x=>x.release.value))}),row.participant);}
  catch(error){if(soft)return freeze({status:'nothing-to-prune',pruned:[]});throw error;}
  if(!equal(current,row.record.value.baseline)){if(soft)return freeze({status:'nothing-to-prune',pruned:[]});fail('SDC-AUTHORITY-CAS','prune-baseline-changed');}
  const aside=`agent-pipeline/session-authority-abandoned/${new Date().toISOString().replace(/[^0-9]/g,'')}-${randomBytes(4).toString('hex')}-settled-members`;
  privateDirectories(repo,`${aside}/marker`);
  writeFileSync(safePath(repo,`${aside}/prune.json`),canonical({schema:'pipeline.session-authority-settled-prune.v1',producerId:row.participant.producerId,kept:keep,pruned:drop.map(m=>({memberId:m.value.memberId,memberGeneration:m.value.memberGeneration,memberSha256:m.ref.sha256,releaseSha256:m.release.ref.sha256})),priorProducer:row.record.value,prunedAt:new Date().toISOString()}),{mode:0o600,flag:'wx'});
  const moved=[];
  try{
    for(const m of drop)for(const from of [m.ref.path.slice(5),m.release.ref.path.slice(5)]){
      const to=`${aside}/${from.slice(ROOT.length+1)}`;privateDirectories(repo,to);
      moveFile(safePath(repo,from),safePath(repo,to));moved.push([from,to]);
    }
  }catch(error){
    for(const [from,to] of moved.reverse()){try{moveFile(safePath(repo,to),safePath(repo,from));}catch{/* the registry then fails closed on the missing record; the aside copy is intact */}}
    throw error;
  }
  for(const dir of new Set(moved.map(([from])=>dirname(from))))try{syncDirectory(safePath(repo,dir));}catch{/* best effort: the records are already moved */}
  const priorRecord=row.record,priorMembers=row.members;
  row.members=remaining;
  try{testSeam.pruneFault?.('before-publication');saveProducer(repo,state,index,value);}
  catch(error){
    // Nothing was published (the producer record in memory is the one read): it still indexes every member, so the files go back where it says they are.
    if(row.record===priorRecord){row.members=priorMembers;for(const [from,to] of moved.reverse()){try{moveFile(safePath(repo,to),safePath(repo,from));}catch{/* the registry then fails closed on the missing record; the aside copy is intact */}}}
    throw error;
  }
  testSeam.pruneFault?.('after-producer-publication');
  refreshCertificates(repo,state);
  return freeze({status:'pruned',aside,kept:keep,pruned:drop.map(m=>({memberId:m.value.memberId,memberGeneration:m.value.memberGeneration}))});
}

export function planningBaseline(row) {
  testSeam.onPlanningBaseline?.(row.participant.producerId);
  const baseline=row.port.readBaseline();
  exact(baseline,['memberships','legacyOperations'],'planning-baseline');
  memberships(baseline.memberships,row.participant);
  if(!Array.isArray(baseline.legacyOperations)||baseline.legacyOperations.length>4096)fail('SDC-AUTHORITY-UNAVAILABLE','planning-legacy-bound');
  const legacy=baseline.legacyOperations.map(handle=>operation(row.port,handle,row.participant)).map(canonical).sort();
  const reconciled=memberships(row.port.reconcile({producerRecord:freeze(structuredClone(row.record.value)),memberRecords:freeze(row.members.map(m=>structuredClone(m.value))),releaseRecords:freeze(row.members.filter(m=>m.release).map(m=>structuredClone(m.release.value)))}),row.participant);
  if(!equal(reconciled,baseline.memberships))fail('SDC-AUTHORITY-CAS','planning-owner-inventory-disagreement');
  return {memberships:baseline.memberships,legacy};
}

// No-Git compatibility serialization does not create a Repository or boundary.
export const legacyControlContext = new AsyncLocalStorage();
