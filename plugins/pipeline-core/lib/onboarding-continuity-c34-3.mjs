// SPDX-License-Identifier: SUL-1.0
// Guard module "onboarding-continuity-c34-3" (layer 2), split out of onboarding-continuity.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { createHash } from "node:crypto";
import { closeSync, constants, existsSync, fstatSync, lstatSync, openSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import { inspectSourceOwnedCurrentAuthorityContext } from "./session-requester-bridge.mjs";
import { inspectSourceOwnedSessionAuthorityProducerRecord, inspectSourceOwnedSessionAuthorityMemberRecord, inspectSourceOwnedSessionAuthorityStateRefresh, inspectSourceOwnedSessionAuthorityCompanionRefresh } from "./session-authority-registry.mjs";
import { isOwnedStateAuthorityWriteHandle, observeStateAuthorityWrite, observeStateAuthorityWriteTerminal, isOwnedStateAuthorityCompanionWriteHandle, observeStateAuthorityCompanionWrite, observeStateAuthorityCompanionWriteTerminal, getOwnedStateAuthorityCompanionContextHandle } from "./pipeline-state-authority-core.mjs";
import { statePath as statePathForMethod } from "./pipeline-state-core.mjs";
import { SHA256_RE, canonicalJson, canonicalSha256, continuityAuthorityEqual, continuityAuthorityRepository, exactKeys, fail, sha256 } from "./onboarding-continuity-support.mjs";
import { PRIVATE_SESSION_CLEANUP_RELEASE_RECEIPT_SCHEMA, SESSION_CLEANUP_PRIVATIZATION_AUDIT_BASENAME, SESSION_CLEANUP_PRIVATIZATION_CONFIRMATION_BASENAME, assertPrivateCleanupFile, observePrivateCleanupReleaseReceipt, privateCleanupPaths, readPrivateCleanupBinding } from "./onboarding-continuity-session-cleanup-private.mjs";
import { observeSessionCleanupState } from "./onboarding-continuity-session-cleanup.mjs";
import { continuityAuthorityWriterContext } from "./onboarding-continuity-c34-1.mjs";
import { continuityAdvancingStateEntries, continuityAuthorityAttestedPlans, continuityAuthorityCurrentStateWriterLock, continuityAuthorityFact, continuityAuthorityOperations, continuityAuthorityPrivateRef, continuityAuthoritySameStateWriterLock, continuityCompanionContextScope, continuityCompanionContexts, continuityCompanionCurrent, continuityCompanionRefRefreshObservations, continuityCompanionWitnesses, continuityStateEntryRefusalReason } from "./onboarding-continuity-c34-2.mjs";

export const continuityAuthorityTerminals = new WeakMap();

export function continuityAuthorityUnavailable(reason,error) { // D74 (K1D B): a caught error keeps its code AND message, never just the code
  return Object.freeze({status:'unavailable',code:'SDC-AUTHORITY-UNAVAILABLE',reason:error?.code?`${error.code}: ${String(error.message??'').replace(/[\u0000-\u001f]+/gu,' ').slice(0,240)}`:reason});
}

export function continuityAuthorityHandle(map, value) {
  const handle = Object.freeze({}); map.set(handle,value); return handle;
}

// Observe real absence without manufacturing storage or an owning lifetime.
// An absence is accepted only below the currently validated physical common
// directory; every existing ancestor and actual entry set is read twice.
function continuityAuthorityObservePrivateNamespace(repository,directory) {
  const common=repository.commonDir;
  if(directory!==join(common,'agent-pipeline','onboarding')
      ||realpathSync(common)!==common)
    fail('SDC-PRIVATE-PATH','continuity private namespace topology changed');
  const ancestry=[];
  function observeDirectory(path,privateMode) {
    const before=lstatSync(path);
    if(!before.isDirectory()||before.isSymbolicLink()||realpathSync(path)!==path
        ||(typeof process.getuid==='function'&&before.uid!==process.getuid())
        ||(privateMode&&process.platform!=='win32'&&(before.mode&0o077)!==0))
      fail('SDC-PRIVATE-PATH','continuity private namespace ancestor unsafe');
    const identity=stat=>({dev:String(stat.dev),ino:String(stat.ino),mode:stat.mode,
      nlink:stat.nlink,uid:stat.uid});
    // Windows does not expose the POSIX directory-open flags. Keep physical
    // lstat/realpath and repeated membership CAS there; native qualification is
    // separate from this source-only portable read policy.
    const fd=process.platform==='win32'?null:
      openSync(path,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
    let names;
    try {
      if(fd!==null&&!continuityAuthorityEqual(identity(before),identity(fstatSync(fd))))
        fail('SDC-AUTHORITY-CAS','continuity namespace ancestor replaced on open');
      names=readdirSync(path).sort();
      if(names.length>4096)
        fail('SDC-AUTHORITY-UNAVAILABLE','continuity namespace ancestor entry bound');
      if((fd!==null&&!continuityAuthorityEqual(identity(before),identity(fstatSync(fd))))
          ||!continuityAuthorityEqual(identity(before),identity(lstatSync(path)))
          ||realpathSync(path)!==path)
        fail('SDC-AUTHORITY-CAS','continuity namespace ancestor changed during read');
    }finally{if(fd!==null)closeSync(fd);}
    ancestry.push(Object.freeze({pathSha256:canonicalSha256(path),identity:Object.freeze(identity(before)),
      entrySetSha256:canonicalSha256(names),entryCount:names.length}));
    return names;
  }
  let current=common,names=observeDirectory(common,false);
  for(const component of ['agent-pipeline','onboarding']) {
    const child=join(current,component);
    let stat;
    try{stat=lstatSync(child);}catch(error){
      if(error?.code!=='ENOENT')
        fail('SDC-AUTHORITY-UNAVAILABLE','continuity namespace ancestor cannot be observed');
      if(names.includes(component))
        fail('SDC-AUTHORITY-CAS','continuity namespace disappeared after parent read');
      return Object.freeze({schema:'pipeline.continuity-private-namespace-observation.v1',
        status:'absent',pathSha256:canonicalSha256(directory),missingPathSha256:canonicalSha256(child),
        ancestry:Object.freeze(ancestry),entries:Object.freeze([])});
    }
    if(!names.includes(component)||!stat.isDirectory()||stat.isSymbolicLink())
      fail('SDC-PRIVATE-PATH','continuity namespace ancestor is aliased or not a directory');
    current=child;names=observeDirectory(current,true);
  }
  return Object.freeze({schema:'pipeline.continuity-private-namespace-observation.v1',
    status:'present',pathSha256:canonicalSha256(directory),missingPathSha256:null,
    ancestry:Object.freeze(ancestry),entries:Object.freeze(names)});
}

export function continuityAuthoritySnapshot(repository) {
  continuityAuthorityRepository(repository);
  const observed = observeSessionCleanupState(repository.primaryRoot);
  const stateLockPath = `${observed.path}.lock`;
  const stateLockExists = existsSync(stateLockPath);
  const stateLockWitness = continuityAuthorityCurrentStateWriterLock(repository, observed);
  if (stateLockExists && !stateLockWitness) fail('SDC-LOCK-HELD','continuity State lock held');
  if (!stateLockExists && stateLockWitness) fail('SDC-AUTHORITY-CAS','owned continuity State lock disappeared');
  const stateNamespaceNames = readdirSync(dirname(observed.path));
  if (stateNamespaceNames.some(name=>name.startsWith(basename(observed.path)+'.')
      && !(stateLockWitness && name === basename(stateLockPath))))
    fail('SDC-AUTHORITY-UNAVAILABLE','continuity State namespace has unresolved temporary entries');
  if (stateLockWitness && !continuityAuthoritySameStateWriterLock(repository, observed, stateLockWitness))
    fail('SDC-AUTHORITY-CAS','owned continuity State lock physical image changed');
  const paths = privateCleanupPaths(repository.primaryRoot);
  const privateRel = relative(repository.commonDir,paths.directory);
  if (!privateRel || privateRel.startsWith(`..${sep}`) || isAbsolute(privateRel))
    fail('SDC-PRIVATE-PATH','continuity private namespace outside common directory');
  const namespaceWitness=continuityAuthorityObservePrivateNamespace(repository,paths.directory);
  const first = namespaceWitness.entries;
  if (first.length > 4096) fail('SDC-AUTHORITY-UNAVAILABLE','continuity namespace entry bound');
  const binding = readPrivateCleanupBinding(repository.primaryRoot);
  const release = observePrivateCleanupReleaseReceipt(repository.primaryRoot);
  if (!['absent','valid'].includes(release.status))
    fail('SDC-AUTHORITY-UNAVAILABLE','continuity release receipt unresolved');
  if(first.length===0&&(binding.binding!==null||release.status!=='absent'
      ||observed.sessionCleanup||observed.orphanBinding))
    fail('SDC-AUTHORITY-HELD','empty continuity namespace retains declared cleanup authority');
  const selected = [continuityAuthorityFact(observed.path,'selected-state',observed.state)];
  const cleanup = [], released = [];
  const allowed = new Set([basename(paths.binding),basename(paths.key),basename(paths.releaseReceipt)]);
  const attestedPlans = continuityAuthorityAttestedPlans(paths, first);
  for (const name of first) {
    const ownJournal = /^continuity-authority-(execution|terminal)-[a-f0-9]{32}\.json$/.test(name);
    const privatization = name.startsWith(SESSION_CLEANUP_PRIVATIZATION_AUDIT_BASENAME+'.')
      || name.startsWith(SESSION_CLEANUP_PRIVATIZATION_CONFIRMATION_BASENAME+'.');
    // D73 (E): the rotated release-receipt archive (`archiveObservedPrivateCleanupReleaseReceipt`) is named by its own byte digest;
    // K80: a rotated coordinator (private-closed) receipt is named by its own `recoveryPlanSha256` (`archivePrivateCleanupReleaseReceipt`).
    const archive = /^session-cleanup-release-receipt\.([a-f0-9]{64})\.json$/.exec(name);
    if (!allowed.has(name) && !ownJournal && !privatization && !archive) {
      if (name.startsWith('session-cleanup-') || name.startsWith('continuity-authority-'))
        fail('SDC-AUTHORITY-UNAVAILABLE','unknown continuity private namespace entry');
      continue; // Other intake namespaces have their own owners.
    }
    const path = join(paths.directory,name);
    const bytes = assertPrivateCleanupFile(path,'continuity namespace entry');
    if (archive && !continuityAuthorityArchiveNamed(bytes, archive[1], attestedPlans))
      fail('SDC-AUTHORITY-UNAVAILABLE','unknown continuity private namespace entry');
    let semantic;
    if (path === paths.key) semantic = {kind:'private-mac-key',sha256:createHash('sha256').update(bytes).digest('hex')};
    else {
      try { semantic = JSON.parse(bytes.toString('utf8')); }
      catch { fail('SDC-AUTHORITY-UNAVAILABLE','continuity private entry malformed'); }
      if (ownJournal && (semantic.schema !== 'pipeline.continuity-authority-observation.v1'
          || !['execution','terminal'].includes(semantic.stage) || ![canonicalSha256({primaryRoot:repository.primaryRoot,commonDir:repository.commonDir}),canonicalSha256(repository)].includes(semantic.repositorySha256)))
        fail('SDC-AUTHORITY-CAS','continuity authority journal binding');
    }
    const namespaceId = path === paths.releaseReceipt || archive || name.startsWith('continuity-authority-terminal-')
      ? 'cleanup-release' : 'cleanup-binding';
    (namespaceId === 'cleanup-release' ? released : cleanup).push(continuityAuthorityFact(path,namespaceId,semantic));
  }
  if (!continuityAuthorityEqual(namespaceWitness,
      continuityAuthorityObservePrivateNamespace(repository,paths.directory)))
    fail('SDC-AUTHORITY-CAS','continuity namespace changed during read');
  if (stateLockWitness && !continuityAuthoritySameStateWriterLock(repository, observed, stateLockWitness))
    fail('SDC-AUTHORITY-CAS','owned continuity State lock physical image changed');
  const memberships = [['selected-state',dirname(observed.path),selected],
    ['cleanup-binding',paths.directory,cleanup],['cleanup-release',paths.directory,released]]
    .map(([namespaceId,root,facts])=>Object.freeze({namespaceId,rootSha256:canonicalSha256(root),
      entrySetSha256:canonicalSha256(facts),entryCount:facts.length,sourceFacts:Object.freeze(facts)}));
  return {observed,binding,release,paths,memberships,namespaceWitness,sourceFacts:memberships.flatMap(m=>m.sourceFacts)};
}

function continuityAuthorityArchiveNamed(bytes, name, attestedPlans) {
  const byteSha = createHash('sha256').update(bytes).digest('hex');
  if (byteSha === name) return true;
  let parsed;
  try { parsed = JSON.parse(bytes.toString('utf8')); } catch { return false; }
  if (parsed?.schema === PRIVATE_SESSION_CLEANUP_RELEASE_RECEIPT_SCHEMA && parsed.recoveryPlanSha256 === name) return true;
  return ['quarantined-private-release-receipt','conflicting-private-release-receipt']
    .some(kind => [...attestedPlans].some(recoveryPlanSha256 => canonicalSha256({kind,recoveryPlanSha256,receiptSha256:byteSha}) === name));
}

export const continuityAuthorityDirectBindings = new Map();

export function continuityAuthorityWriterRun(operation,entry,callback) {
  return continuityAuthorityWriterContext.run({operation,entry},callback);
}

/**
 * D231 (option a): the State sha256 an onboarding-continuity owner recorded in its immutable execution journal right after the bind,
 * found by the member's bindingSha256; null when no such journal exists. Read-only; the registry compares it with the release evidence.
 */
export function readOnboardingContinuityMemberBoundStateSha256({repository, bindingSha256} = {}) {
  if (!SHA256_RE.test(bindingSha256 ?? '')) return null;
  const actual = continuityAuthorityRepository(repository);
  const directory = privateCleanupPaths(actual.primaryRoot).directory;
  if (!existsSync(directory)) return null;
  for (const name of readdirSync(directory).sort()) {
    if (!/^continuity-authority-execution-[a-f0-9]{32}\.json$/u.test(name)) continue;
    try {
      const body = JSON.parse(assertPrivateCleanupFile(join(directory,name),'continuity execution journal').toString('utf8'));
      if (body?.schema === 'pipeline.continuity-authority-observation.v1' && body.stage === 'execution' && body.bindingSha256 === bindingSha256
          && SHA256_RE.test(body.source?.stateSha256 ?? '')) return body.source.stateSha256;
    } catch { /* an unreadable journal proves nothing, so it never exempts */ }
  }
  return null;
}

/**
 * The State image a released onboarding-continuity member left settled, or null when it cannot be shown. Pure; the registry and the owner side
 * decide through this one function. D231 option (a) admitted only a member that never wrote. C23 (Codex greenfield F25, PO decision 2026-11-09)
 * admits a writer too, because the Close's own route writes twice in a row (bind the Result, then the close block) and the second step was refused for good:
 * a normally released member whose own selected-state facts and release evidence all name ONE image has its writes witnessed, since its facts
 * move only through the owned refresh of its write. An image changed behind it leaves its facts and its release evidence apart. A recovered
 * binding proves nothing about a write that was cut short, so lost-binding-recovered stays limited to a member that never wrote.
 */
export function onboardingContinuityReleasedSettledImage({terminal, boundStateSha256, memberFacts, releaseFacts} = {}) {
  if (!['continuity-released','lost-binding-recovered'].includes(terminal) || typeof boundStateSha256 !== 'string') return null;
  const own = (Array.isArray(memberFacts) ? memberFacts : []).filter(fact=>fact?.namespaceId==='selected-state');
  const released = (Array.isArray(releaseFacts) ? releaseFacts : []).filter(fact=>fact?.namespaceId==='selected-state');
  if (!own.length || !released.length) return null;
  const image = released[0].sha256;
  if (typeof image !== 'string' || !released.every(fact=>fact.sha256===image) || !own.every(fact=>fact.sha256===image)) return null;
  return terminal === 'lost-binding-recovered' && image !== boundStateSha256 ? null : image;
}

/** The settled image of one released member record, read against its immutable execution journal; null on anything unreadable. */
export function readOnboardingContinuityReleasedSettledImage({repository, record, releaseRecord} = {}) {
  try {
    return onboardingContinuityReleasedSettledImage({terminal:releaseRecord?.terminal,
      boundStateSha256:readOnboardingContinuityMemberBoundStateSha256({repository,bindingSha256:record?.bindingSha256}),
      memberFacts:record?.sourceFacts, releaseFacts:releaseRecord?.sourceFacts});
  } catch { return null; }
}

// Source-owned selected-State bookkeeping. No public constructor mints a witness.
const continuitySharedStateWitnesses = new WeakMap();

// Typed refusal of an advancing entry that cannot be admitted while a session is bound. Both routes run; the text stays inside the
// 240 characters describeStateAuthorityRefusal prints of a reason. Exported for the length case.
export function continuityAdvanceRefusalReason(entry) {
  return `${entry} is not admitted: another session's binding or a bind in flight; nothing written. Repair: reopen-design --by <name>, or node <plugin-root>/scripts/session-cleanup.mjs plan-recovery --repo <root>`;
}

// The cleanup identity a State write of an advancing entry may leave behind: the prepared identity with the revision
// advanced by one and the continuity fields those writers rewrite. Everything else stays byte-equal to the prepared one.
function continuityAdvancedIdentity(identity) {
  const {continuity} = identity;
  if (!continuity || typeof continuity!=='object' || !Number.isSafeInteger(continuity.revision)
      || continuity.revision>=Number.MAX_SAFE_INTEGER || identity.revision!==continuity.revision) return null;
  const revision=continuity.revision+1;
  return {...identity,revision,continuity:{...continuity,revision,nativeContinuation:null,
    resume:{mode:'immediate',sourceRevision:revision,reasonCode:'active-turn'}}};
}

// Source: PLANNING_ENTRY_PACKAGES in lib/continuity-state-support.mjs:713 (kept inline for kernel closure).
const PLANNING_ENTRY_PACKAGES = new Set(['initial-planning', 'kickoff-promotion', 'continuity-adoption']);

// The cleanup identity a State write of state.set-phase-no-calibration may leave behind when enterPlanImplementation
// advances queueHead from a planning-entry package to implementation without changing revision or any other field.
function continuityImplementationEntryIdentity(identity) {
  const {continuity} = identity ?? {};
  if (!continuity || typeof continuity!=='object') return null;
  const head = continuity.queueHead;
  if (!head || typeof head!=='object' || head.dispatch!==null || !PLANNING_ENTRY_PACKAGES.has(head.packageId)) return null;
  return {...identity,continuity:{...continuity,queueHead:{...head,packageId:'implementation',actionId:'execute-slices',nextAction:'review'}}};
}

// The one decision of the verification about the cleanup identity: equal to the prepared one (a zero-write replay leaves it
// unchanged), except that an advancing entry may also leave the advanced identity and state.set-phase-no-calibration may
// advance a planning-entry queueHead to implementation. Exported so the refusal of every other change is exercised without a writer.
export function continuityAssertStateWriteIdentity(entry,prepared,current) {
  if (continuityAuthorityEqual(current,prepared)) return;
  if (entry==='state.set-phase-no-calibration') {
    const entered=continuityImplementationEntryIdentity(prepared);
    if (entered!==null && continuityAuthorityEqual(current,entered)) return;
  }
  const advanced=continuityAdvancingStateEntries.has(entry) ? continuityAdvancedIdentity(prepared) : null;
  if (advanced===null || !continuityAuthorityEqual(current,advanced))
    fail('SDC-AUTHORITY-CAS','continuity cleanup authority or producer identity changed');
}

function continuitySharedStateImage(fact) {
  const {sha256,size,identity,semanticSha256} = fact;
  return {sha256,size,identity,semanticSha256};
}

function continuitySharedStateSelected(snapshot,selectedPathSha256,image) {
  const selected = snapshot.sourceFacts.filter(fact=>fact.pathSha256===selectedPathSha256);
  if (selected.length!==1 || selected[0].namespaceId!=='selected-state'
      || !continuityAuthorityEqual(continuitySharedStateImage(selected[0]),image))
    fail('SDC-AUTHORITY-CAS','continuity selected-State source seal mismatch');
}

function continuitySharedStateCleanupIdentity(snapshot) {
  const observed=snapshot.observed;
  return {
    root:observed.root,path:observed.path,neutral:observed.neutral,mode:observed.mode,
    revision:observed.revision,activeFeatureId:observed.activeFeatureId,
    sessionCleanup:observed.sessionCleanup ?? null,
    orphanBinding:observed.orphanBinding ?? null,discardedEntry:observed.discardedEntry ?? null,
    releaseProof:observed.releaseProof ?? null,releaseReceipt:observed.releaseReceipt ?? null,
    released:observed.released ?? false,privateBinding:observed.privateBinding ?? null,
    continuity:observed.state.continuity ?? null,
    closedFeatures:observed.state.closedFeatures ?? null,
    discardedFeatures:observed.state.discardedFeatures ?? null,
    cleanupReleases:observed.state.cleanupReleases ?? null,
    binding:snapshot.binding,release:snapshot.release,
  };
}

function continuityLegacyKeyOf(data,tuple,cleanupIdentity,sourceFacts) {
  return canonicalSha256({repository:data.repository,tuple,cleanupIdentity,
    sourceFacts:sourceFacts.filter(fact=>fact.namespaceId!=='selected-state')});
}

export function continuitySharedStateLogicalLegacyKey(data,snapshot,tuple) {
  return continuityLegacyKeyOf(data,tuple,continuitySharedStateCleanupIdentity(snapshot),snapshot.sourceFacts);
}

// True when the binding the State holds is the one of the session that runs this write (resolved from the source-owned current
// authority context; unresolvable is not bound to it).
function continuityBoundToCurrentSession(data,tuple) {
  try {
    const current=inspectSourceOwnedCurrentAuthorityContext({repository:data.repository}).currentRequester;
    return current.sessionId===tuple.sessionId && current.descriptorSha256===tuple.descriptorSha256;
  } catch { return false; }
}

// The one re-key: the in-flight write of an advancing entry (data.pendingAdvance) left the cleanup identity at exactly the advanced
// prepared identity AND the key recomputed from the prepared identity with the current non-selected facts is still the prepared key,
// so no other fact changed. Only then the existing legacy lifetime handle follows the new key; anything else mints a different
// lifetime, which the registry's legacy-operation effects check refuses.
// Exported, with the key function, so the refusal of every other change is exercised without a writer.
export function continuityLegacyHandleAcrossAdvance(data,snapshot,tuple,key) {
  const pending=data.pendingAdvance;
  if (!pending) return undefined;
  const advanced=continuityAdvancedIdentity(pending.identity);
  if (advanced===null || !continuityAuthorityEqual(continuitySharedStateCleanupIdentity(snapshot),advanced)
      || !continuityAuthorityEqual(tuple,pending.tuple)
      || continuityLegacyKeyOf(data,tuple,pending.identity,snapshot.sourceFacts)!==pending.key)
    return undefined;
  const handle=data.legacy.get(pending.key);
  if (!handle) return undefined;
  data.legacy.set(key,handle);
  return handle;
}

function continuitySharedStateLegacyDigest(methods,pathSha256) {
  const observations=methods.readBaseline().legacyOperations.map(handle=>methods.observeOperation(handle))
    .map(observed=>({...observed,sourceFacts:observed.sourceFacts.filter(fact=>fact.pathSha256!==pathSha256)}))
    .map(canonicalJson).sort();
  return canonicalSha256(observations);
}

function continuitySharedStateNonselected(before,after,pathSha256) {
  if (before.length!==after.length) fail('SDC-AUTHORITY-CAS','continuity namespace closure changed');
  for (const prior of before) {
    const next=after.find(value=>value.namespaceId===prior.namespaceId);
    if (!next || next.rootSha256!==prior.rootSha256 || next.entryCount!==prior.entryCount
        || !continuityAuthorityEqual(prior.sourceFacts.filter(fact=>fact.pathSha256!==pathSha256),
          next.sourceFacts.filter(fact=>fact.pathSha256!==pathSha256)))
      fail('SDC-AUTHORITY-CAS','continuity nonselected namespace changed');
    if (!prior.sourceFacts.some(fact=>fact.pathSha256===pathSha256)
        && !continuityAuthorityEqual(prior,next))
      fail('SDC-AUTHORITY-CAS','continuity unaffected namespace changed');
  }
}

export function continuitySharedStateRecord(data,ref) {
  if (!continuityAuthorityEqual(ref,continuityAuthorityPrivateRef(data.repository,
      join(data.repository.commonDir,ref.path.slice(5)))))
    fail('SDC-AUTHORITY-CAS','continuity indexed record changed');
  const raw=assertPrivateCleanupFile(join(data.repository.commonDir,ref.path.slice(5)),
    'continuity indexed authority record');
  if (raw.length!==ref.size || createHash('sha256').update(raw).digest('hex')!==ref.sha256)
    fail('SDC-AUTHORITY-CAS','continuity indexed record bytes changed');
  let record;
  try { record=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw)); }
  catch { fail('SDC-AUTHORITY-CAS','continuity indexed record malformed'); }
  if (!continuityAuthorityEqual(ref,continuityAuthorityPrivateRef(data.repository,
      join(data.repository.commonDir,ref.path.slice(5)))))
    fail('SDC-AUTHORITY-CAS','continuity indexed record readback changed');
  return record;
}

// C33-GFS1: the typed reason of the refusal of continuitySharedStatePrivateOperation. `observations` holds what observeOperation
// returned for each candidate (an operation that passed the pre-filter and was observed), in order; `matched` is how many equalled
// `expected`. Only a discriminant, a field NAME and counts: never a digest, path or value. Exported for the three cases.
export function continuityOperationRefusalReason(expected,observations,matched) {
  const counts=`candidates=${observations.length} matches=${matched}`;
  if (matched>1) return `more-than-one-match; ${counts}`;
  if (observations.length===0) return `no-candidate-operation; ${counts}`;
  const field=['association','kinds','phase','bindingSha256','sourceFacts']
    .find(name=>!continuityAuthorityEqual(observations[0]?.[name],expected[name]))??'shape';
  return `observed-operation-differs-in:${field}; ${counts}`;
}

function continuitySharedStatePrivateOperation(data,methods,member,memberRef) {
  const possible=[...new Set([...data.operations,...[...data.legacy.values()]
    .map(handle=>continuityAuthorityOperations.get(handle))])];
  const expected={association:member.association,kinds:member.kinds,
    phase:member.phase,bindingSha256:member.bindingSha256,sourceFacts:member.sourceFacts};
  const observations=[];
  const matches=possible.filter(operation=>{
    if (!operation || operation.data!==data || operation.phase==='terminal-observed') return false;
    const handle=operation.operationHandle;
    if (!handle || continuityAuthorityOperations.get(handle)!==operation) return false;
    const observed=methods.observeOperation(handle);
    observations.push(observed);
    return continuityAuthorityEqual(observed,expected);
  });
  // The message and code are unchanged; the reason starts with the message text because the printed refusal shows the reason
  // INSTEAD of the message once a reason is present (describeStateAuthorityRefusal).
  if (matches.length!==1) fail('SDC-AUTHORITY-UNAVAILABLE','continuity live operation unavailable or ambiguous',
    {reason:`continuity live operation unavailable or ambiguous: ${continuityOperationRefusalReason(expected,observations,matches.length)}`});
  const operation=matches[0];
  if (operation.expectedMemberRef && !continuityAuthorityEqual(operation.expectedMemberRef,memberRef))
    fail('SDC-AUTHORITY-CAS','continuity private live member pin changed');
  if (!operation.legacy && operation.memberPath!==memberRef.path
      && !(operation.phase==='reserved' && operation.memberPath===undefined))
    fail('SDC-AUTHORITY-CAS','continuity owning member path changed');
  return operation;
}

export function continuityObserveSharedStateWrite(data,port,methods,handle,context) {
  if (!exactKeys(context,new Set(['boundary','producerRecord','memberRecords','releaseRecords']))
      || !isOwnedStateAuthorityWriteHandle(handle,{repository:data.repository}))
    fail('SDC-AUTHORITY-UNAVAILABLE','continuity State witness requires actual source owner');
  continuityAuthorityRepository(data.repository);
  const plan=observeStateAuthorityWrite(handle);
  if (plan.repositorySha256!==canonicalSha256({primaryRoot:data.repository.primaryRoot,commonDir:data.repository.commonDir})
      || !plan.affectedProducerIds.includes('onboarding-continuity'))
    fail('SDC-AUTHORITY-UNAVAILABLE','continuity State entry not admitted');
  const entryRefusal=continuityStateEntryRefusalReason(plan.entry);
  if (entryRefusal!==null) fail('SDC-AUTHORITY-UNAVAILABLE','continuity State entry not admitted',{reason:entryRefusal});
  const producer=inspectSourceOwnedSessionAuthorityProducerRecord({boundary:context.boundary,producerPort:port});
  if (!continuityAuthorityEqual(producer.record,context.producerRecord))
    fail('SDC-AUTHORITY-CAS','continuity producer record is not current');
  const members=producer.record.members.map(index=>inspectSourceOwnedSessionAuthorityMemberRecord({
    boundary:context.boundary,producerPort:port,memberRef:index.memberRef}));
  if (!continuityAuthorityEqual(members.map(value=>value.record),context.memberRecords)
      || !continuityAuthorityEqual(members.filter(value=>value.releaseRecord!==null)
        .map(value=>value.releaseRecord),context.releaseRecords))
    fail('SDC-AUTHORITY-CAS','continuity member or release records are not current');
  const snapshot=continuityAuthoritySnapshot(data.repository);
  continuitySharedStateSelected(snapshot,plan.selectedPathSha256,plan.preimage);
  const matchesPreimage=fact=>fact?.namespaceId==='selected-state'
    && fact.pathSha256===plan.selectedPathSha256
    && continuityAuthorityEqual(continuitySharedStateImage(fact),plan.preimage);
  const historicalReleasedValid=item=>Boolean(item.releaseRef && item.releaseRecord)
    && continuityAuthorityEqual(item.record.releaseRef,item.releaseRef)
    && item.releaseRecord.producerId===item.record.producerId
    && item.releaseRecord.memberId===item.record.memberId
    && item.releaseRecord.memberGeneration===item.record.memberGeneration
    && item.releaseRecord.bindingSha256===item.record.bindingSha256
    && ['continuity-released','lost-binding-recovered'].includes(item.releaseRecord.terminal)
    && Array.isArray(item.releaseRecord.sourceFacts)
    && item.releaseRecord.sourceFacts.some(fact=>fact?.namespaceId==='selected-state')
    && (!item.record.sourceFacts.some(matchesPreimage) || continuityReleasedMemberLeftStateSettled(data,item));
  if (!snapshot.observed.neutral || snapshot.observed.mode!=='active'
      || snapshot.observed.orphanBinding || snapshot.release.status!=='absent'
      || members.some(value=>value.record.phase==='terminal-observed'
        || (value.record.phase==='released' && !historicalReleasedValid(value))))
    fail('SDC-AUTHORITY-UNAVAILABLE','continuity historical authority requires owning lifecycle transition');
  const liveMembers=members.filter(value=>value.record.phase!=='released');
  // C30I-S2B: an advancing write moves the identity that keys a bound session's legacy lifetime (continuitySharedStateLogicalLegacyKey).
  // The session that holds the binding (its bind leaves exactly one live member) is admitted: the pending advance recorded below lets
  // readBaseline follow the lifetime across exactly that advance. Refused before the write, with both routes: a binding of ANOTHER
  // session (or one that cannot be resolved), a second live member, and a live member with no binding (a bind in flight). An orphan
  // binding, a terminal-observed member, or a corrupt/unsettled released member is refused by the check above.
  const advancing=continuityAdvancingStateEntries.has(plan.entry);
  const bound=(snapshot.observed.sessionCleanup ?? null)!==null;
  if (advancing && (bound ? liveMembers.length>1 || !continuityBoundToCurrentSession(data,snapshot.observed.sessionCleanup) : liveMembers.length>0))
    fail('SDC-AUTHORITY-UNAVAILABLE','continuity State entry not admitted while a session is bound',
      {reason:continuityAdvanceRefusalReason(plan.entry)});
  if (!continuityAuthorityEqual(snapshot.memberships,producer.record.baseline))
    fail('SDC-AUTHORITY-CAS','continuity preexisting baseline drift');
  // Populate only genuine source-created legacy handles, then identify each
  // actual indexed live operation. No disk record becomes a new operation.
  methods.readBaseline();
  const historical=members.filter(value=>value.record.phase==='released').map(value=>({
    memberRef:value.memberRef,record:structuredClone(value.record),releaseRef:value.releaseRef,
    releaseRecord:structuredClone(value.releaseRecord)}));
  const live=liveMembers.map(member=>({memberRef:member.memberRef,record:structuredClone(member.record),
    operation:continuitySharedStatePrivateOperation(data,methods,member.record,member.memberRef)}));
  if (new Set(live.map(value=>value.operation)).size!==live.length)
    fail('SDC-AUTHORITY-CAS','continuity duplicate live operation incidence');
  const identity=continuitySharedStateCleanupIdentity(snapshot);
  // The lifetime of a bound session follows exactly the advance of THIS write (readBaseline); any other write clears it.
  const tuple=snapshot.observed.sessionCleanup ?? null;
  data.pendingAdvance=advancing && tuple!==null
    ? {identity,tuple,
      key:continuitySharedStateLogicalLegacyKey(data,snapshot,tuple)} : null;
  const legacyOperationsSha256=continuitySharedStateLegacyDigest(methods,plan.selectedPathSha256);
  for (const item of live) {
    item.operation.expectedMemberRef=structuredClone(item.memberRef);
    item.operation.memberPath=item.memberRef.path;
  }
  const witness=Object.freeze({});
  continuitySharedStateWitnesses.set(witness,{data,port,handle,boundary:context.boundary,
    plan:structuredClone(plan),producer,live,historical,identity,memberships:snapshot.memberships,
    legacyOperationsSha256,stage:'prepared'});
  return witness;
}

export function continuityVerifySharedStateWrite(data,port,methods,handle,witness) {
  const owned=continuitySharedStateWitnesses.get(witness);
  if (!owned || owned.data!==data || owned.port!==port || owned.handle!==handle
      || !['prepared','verified'].includes(owned.stage)
      || !isOwnedStateAuthorityWriteHandle(handle,{repository:data.repository}))
    fail('SDC-AUTHORITY-CAS','unowned continuity State witness');
  continuityAuthorityRepository(data.repository);
  const terminal=observeStateAuthorityWriteTerminal(handle);
  if (terminal.entry!==owned.plan.entry || terminal.selectedPathSha256!==owned.plan.selectedPathSha256
      || !continuityAuthorityEqual(terminal.preimage,owned.plan.preimage))
    fail('SDC-AUTHORITY-CAS','continuity State terminal origin mismatch');
  const snapshot=continuityAuthoritySnapshot(data.repository);
  continuitySharedStateSelected(snapshot,owned.plan.selectedPathSha256,terminal.postimage);
  continuitySharedStateNonselected(owned.memberships,snapshot.memberships,owned.plan.selectedPathSha256);
  continuityAssertStateWriteIdentity(owned.plan.entry,owned.identity,continuitySharedStateCleanupIdentity(snapshot));
  if (!continuityAuthorityEqual(continuitySharedStateRecord(data,owned.producer.producerRef),owned.producer.record))
    fail('SDC-AUTHORITY-CAS','continuity cleanup authority or producer identity changed');
  for (const item of owned.historical) {
    if (!item.releaseRef || !item.releaseRecord
        || !continuityAuthorityEqual(continuitySharedStateRecord(data,item.memberRef),item.record)
        || !continuityAuthorityEqual(continuitySharedStateRecord(data,item.releaseRef),item.releaseRecord))
      fail('SDC-AUTHORITY-CAS','continuity historical release changed');
  }
  const memberObservations=owned.live.map(item=>{
    if (!continuityAuthorityEqual(item.operation.expectedMemberRef,item.memberRef)
        || !continuityAuthorityEqual(continuitySharedStateRecord(data,item.memberRef),item.record))
      fail('SDC-AUTHORITY-CAS','continuity live member identity changed');
    const observed=methods.observeOperation(item.operation.operationHandle);
    if (!continuityAuthorityEqual({association:observed.association,kinds:observed.kinds,
        phase:observed.phase,bindingSha256:observed.bindingSha256},
      {association:item.record.association,kinds:item.record.kinds,
        phase:item.record.phase,bindingSha256:item.record.bindingSha256})
        || !continuityAuthorityEqual(observed.sourceFacts.filter(fact=>fact.pathSha256!==owned.plan.selectedPathSha256),
          item.record.sourceFacts.filter(fact=>fact.pathSha256!==owned.plan.selectedPathSha256)))
      fail('SDC-AUTHORITY-CAS','continuity original live operation changed');
    return {memberRef:item.memberRef,...observed};
  });
  const legacyOperationsSha256=continuitySharedStateLegacyDigest(methods,owned.plan.selectedPathSha256);
  data.pendingAdvance=null; // the in-flight write is over; the lifetime already follows the advance
  if (legacyOperationsSha256!==owned.legacyOperationsSha256)
    fail('SDC-AUTHORITY-CAS','continuity legacy operation identity changed');
  owned.postimage=structuredClone(terminal.postimage);owned.stage='verified';
  return {memberships:snapshot.memberships,memberObservations,legacyOperationsSha256};
}

export function continuityRefreshSharedStateMemberRefs(data,port,handle,witness,{boundary}={}) {
  const owned=continuitySharedStateWitnesses.get(witness);
  if (!owned || owned.data!==data || owned.port!==port || owned.handle!==handle
      || owned.boundary!==boundary || owned.stage!=='verified')
    fail('SDC-AUTHORITY-CAS','continuity State refresh witness unavailable');
  owned.stage='refreshing';
  const refreshed=inspectSourceOwnedSessionAuthorityStateRefresh({boundary,producerPort:port,
    stateWriteHandle:handle,ownerWitness:witness});
  const updates=refreshed.members.map(change=>{
    const item=owned.live.find(value=>continuityAuthorityEqual(value.memberRef,change.previousMemberRef));
    if (!item || item.record.memberId!==change.memberId || item.record.memberGeneration!==change.memberGeneration
        || !continuityAuthorityEqual(item.operation.expectedMemberRef,item.memberRef))
      fail('SDC-AUTHORITY-CAS','continuity refresh is not original live member');
    const actual=inspectSourceOwnedSessionAuthorityMemberRecord({boundary,producerPort:port,memberRef:change.memberRef});
    const {sourceFacts,revision,updatedAt,...identity}=actual.record;
    const {sourceFacts:priorFacts,revision:priorRevision,updatedAt:priorUpdatedAt,...priorIdentity}=item.record;
    if (actual.releaseRef!==null || actual.releaseRecord!==null
        || !continuityAuthorityEqual(identity,priorIdentity) || revision!==priorRevision+1
        || !continuityAuthorityEqual(sourceFacts.filter(fact=>fact.pathSha256!==owned.plan.selectedPathSha256),
          priorFacts.filter(fact=>fact.pathSha256!==owned.plan.selectedPathSha256)))
      fail('SDC-AUTHORITY-CAS','continuity refreshed authority identity changed');
    const selected=sourceFacts.filter(fact=>fact.pathSha256===owned.plan.selectedPathSha256);
    if (selected.length!==1 || selected[0].namespaceId!=='selected-state'
        || !continuityAuthorityEqual(continuitySharedStateImage(selected[0]),owned.postimage))
      fail('SDC-AUTHORITY-CAS','continuity refreshed selected State seal changed');
    const directs=[...continuityAuthorityDirectBindings.values()].filter(direct=>
      direct.data===data && direct.prepared.operationHandle===item.operation.operationHandle);
    for (const direct of directs) {
      if (!continuityAuthorityEqual(direct.reserved.memberRef,change.previousMemberRef))
        fail('SDC-AUTHORITY-CAS','continuity direct reservation predecessor changed');
    }
    return {item,change,directs};
  });
  if (new Set(updates.map(value=>value.item)).size!==updates.length)
    fail('SDC-AUTHORITY-CAS','continuity duplicate ref refresh');
  for (const {item,change,directs} of updates) {
    item.operation.expectedMemberRef=structuredClone(change.memberRef);
    for (const direct of directs) {
      direct.reserved={...direct.reserved,memberRef:structuredClone(change.memberRef)};
    }
  }
  owned.stage='refreshed';
}

export const continuityAfkAdmissions = new WeakMap();

export const continuityCompanionMemberRefSettlements=new WeakMap();

function continuityCompanionPhysicalPath(repository,effect) {
  if (!exactKeys(effect,new Set(['scope','path','preimage','postimage']))
      || !['repository','common'].includes(effect.scope) || typeof effect.path!=='string'
      || isAbsolute(effect.path) || effect.path.includes('\\')
      || effect.path.split('/').some(part=>!part||part==='.'||part==='..')
      || (effect.scope==='repository'&&effect.path.split('/')[0]==='.git'))
    fail('SDC-PRIVATE-PATH','invalid continuity companion effect');
  const root=effect.scope==='common'?repository.commonDir:repository.primaryRoot;
  let cursor=root;
  if (realpathSync(root)!==root) fail('SDC-ROOT','continuity companion root changed');
  for (const part of effect.path.split('/')) {
    cursor=join(cursor,part);
    if (!existsSync(cursor)) continue;
    const stat=lstatSync(cursor);
    if (stat.isSymbolicLink()) fail('SDC-PRIVATE-PATH','continuity companion source alias');
  }
  return cursor;
}

export function continuityCompanionEffectImage(repository,effect) {
  const path=continuityCompanionPhysicalPath(repository,effect);
  if (!existsSync(path)) return null;
  const before=lstatSync(path);
  if (!before.isFile() || before.isSymbolicLink() || before.nlink!==1
      || before.size>16777216 || (typeof process.getuid==='function'&&before.uid!==process.getuid()))
    fail('SDC-PRIVATE-PATH','unsafe continuity companion source');
  const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);
  let bytes;
  try {
    const opened=fstatSync(fd);
    if (opened.dev!==before.dev || opened.ino!==before.ino || opened.mode!==before.mode || opened.nlink!==1)
      fail('SDC-AUTHORITY-CAS','continuity companion opened source changed');
    bytes=readFileSync(fd);
  } finally { closeSync(fd); }
  const after=lstatSync(path),rawSha=createHash('sha256').update(bytes).digest('hex');
  if (after.dev!==before.dev || after.ino!==before.ino || after.mode!==before.mode
      || after.nlink!==1 || bytes.length!==after.size
      || rawSha!==createHash('sha256').update(readFileSync(path)).digest('hex'))
    fail('SDC-AUTHORITY-CAS','continuity companion source raced');
  let semanticSha256=rawSha;
  try { const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes); semanticSha256=canonicalSha256(JSON.parse(text)); } catch {}
  return {sha256:rawSha,size:bytes.length,identity:{dev:String(after.dev),ino:String(after.ino),mode:after.mode,nlink:1},semanticSha256};
}

function continuityCompanionFactMatched(fact,effects,imageKey) {
  return effects.some(effect=>effect[imageKey]!==null
    && continuityAuthorityEqual(continuitySharedStateImage(fact),effect[imageKey]));
}

function continuityCompanionLegacyDigest(methods,effects,imageKey) {
  const observations=methods.readBaseline().legacyOperations.map(handle=>methods.observeOperation(handle))
    .map(value=>({...value,sourceFacts:value.sourceFacts.filter(fact=>!continuityCompanionFactMatched(fact,effects,imageKey))}))
    .map(canonicalJson).sort();
  return canonicalSha256(observations);
}

export function continuityCompanionConservedFacts(before,after,effects) {
  if (!continuityAuthorityEqual(before.filter(fact=>!continuityCompanionFactMatched(fact,effects,'preimage')),
      after.filter(fact=>!continuityCompanionFactMatched(fact,effects,'postimage'))))
    fail('SDC-AUTHORITY-CAS','unscoped continuity companion effects');
}

function continuityCompanionAssertOriginalBinding(value,snapshot) {
  const target=value.operation.association.target;
  const tuple=snapshot.binding.binding?.sessionCleanup;
  if (!snapshot.observed.neutral || !tuple
      || !continuityAuthorityEqual(tuple,{sessionId:target.sessionId,descriptorSha256:target.descriptorSha256})
      || snapshot.binding.binding.featureId!==value.originalBinding.featureId
      || snapshot.binding.binding.schema!==value.originalBinding.schema
      || snapshot.release.status!=='absent')
    fail('SDC-AUTHORITY-CAS','original continuity private binding changed');
}

export function continuityRefreshCompanionKnownOwnerAlias(data,snapshot) {
  const contextHandle=continuityCompanionContextScope.getStore();
  const value=continuityCompanionContexts.get(contextHandle);
  if (!value || value.operation.data!==data || !value.companionWriteHandle) return;
  continuityCompanionCurrent(value,{repository:data.repository,entry:value.entry});
  const handle=value.companionWriteHandle;
  if (!isOwnedStateAuthorityCompanionWriteHandle(handle,{repository:data.repository})
      || getOwnedStateAuthorityCompanionContextHandle(handle)!==contextHandle)
    fail('SDC-AUTHORITY-CAS','unowned continuity companion source seal');
  const changed=value.companionPlan.effects.some(effect=>
    !continuityAuthorityEqual(continuityCompanionEffectImage(data.repository,effect),effect.preimage));
  if (!changed) return; // No physical effect: the actual original alias remains exact.
  const terminal=observeStateAuthorityCompanionWriteTerminal(handle);
  if (terminal.entry!==value.entry || !continuityCompanionResultValue(terminal.result)
      || terminal.effects.length!==value.companionPlan.effects.length)
    fail('SDC-AUTHORITY-CAS','continuity companion terminal mismatch');
  terminal.effects.forEach((effect,index)=>{
    const prior=value.companionPlan.effects[index];
    if (effect.scope!==prior.scope || effect.path!==prior.path
        || !continuityAuthorityEqual(effect.preimage,prior.preimage)
        || !continuityAuthorityEqual(continuityCompanionEffectImage(data.repository,effect),effect.postimage))
      fail('SDC-AUTHORITY-CAS','continuity companion terminal image mismatch');
  });
  continuityCompanionAssertOriginalBinding(value,snapshot);
  continuityCompanionConservedFacts(value.originalSourceFacts,snapshot.sourceFacts,terminal.effects);
  const tuple=snapshot.binding.binding.sessionCleanup;
  const key=continuitySharedStateLogicalLegacyKey(data,snapshot,tuple);
  const prior=data.legacy.get(key);
  if (prior && prior!==value.operation.operationHandle)
    fail('SDC-AUTHORITY-CAS','continuity companion legacy lifetime conflict');
  if (!prior && data.legacy.size>=4096)
    fail('SDC-AUTHORITY-UNAVAILABLE','continuity companion lifetime bound');
  data.legacy.set(key,value.operation.operationHandle);
}

// The owner-side twin of the registry's check: the same predicate, onboardingContinuityReleasedSettledImage.
function continuityReleasedMemberLeftStateSettled(data,item) {
  return typeof readOnboardingContinuityReleasedSettledImage({repository:data.repository,record:item.record,releaseRecord:item.releaseRecord})==='string';
}

export function continuityObserveCompanionStateWrite(data,port,methods,handle,context) {
  if (!exactKeys(context,new Set(['boundary','producerRecord','memberRecords','releaseRecords']))
      || !isOwnedStateAuthorityCompanionWriteHandle(handle,{repository:data.repository}))
    fail('SDC-AUTHORITY-UNAVAILABLE','genuine continuity companion source required');
  const plan=observeStateAuthorityCompanionWrite(handle);
  const contextHandle=getOwnedStateAuthorityCompanionContextHandle(handle);
  const value=continuityCompanionCurrent(continuityCompanionContexts.get(contextHandle),
    {repository:data.repository,entry:plan.entry});
  if (value.operation.data!==data || plan.repositorySha256!==canonicalSha256({primaryRoot:data.repository.primaryRoot,commonDir:data.repository.commonDir})
      || !plan.affectedProducerIds.includes('onboarding-continuity')
      || !Array.isArray(plan.effects) || !plan.effects.length || plan.effects.length>4096)
    fail('SDC-AUTHORITY-CAS','continuity companion owner incidence mismatch');
  // Revalidate the requested State image at the original Common boundary,
  // after any attended approval prompt and before the actual sealed effect.
  const requestedStateEffect={scope:'repository',path:relative(data.repository.primaryRoot,statePathForMethod(data.repository.primaryRoot)).split(sep).join('/'),
    preimage:null,postimage:null};
  const requestedStateImage=continuityCompanionEffectImage(data.repository,requestedStateEffect);
  if (!requestedStateImage || requestedStateImage.sha256!==value.expectedStateSha256)
    fail('SDC-AUTHORITY-CAS','continuity companion requested State preimage changed');
  const producer=inspectSourceOwnedSessionAuthorityProducerRecord({boundary:context.boundary,producerPort:port});
  const members=producer.record.members.map(index=>inspectSourceOwnedSessionAuthorityMemberRecord({
    boundary:context.boundary,producerPort:port,memberRef:index.memberRef}));
  if (!continuityAuthorityEqual(producer.record,context.producerRecord)
      || !continuityAuthorityEqual(members.map(item=>item.record),context.memberRecords)
      || !continuityAuthorityEqual(members.filter(item=>item.releaseRecord!==null).map(item=>item.releaseRecord),context.releaseRecords)
      || members.some(item=>item.record.phase==='terminal-observed'
        || (item.record.phase==='released'&&item.record.sourceFacts.some(fact=>continuityCompanionFactMatched(fact,plan.effects,'preimage'))
          &&!continuityReleasedMemberLeftStateSettled(data,item))))
    fail('SDC-AUTHORITY-CAS','continuity companion record authentication failed');
  const snapshot=continuityAuthoritySnapshot(data.repository);
  if (!continuityAuthorityEqual(snapshot.memberships,producer.record.baseline))
    fail('SDC-AUTHORITY-CAS','continuity companion preexisting baseline drift');
  plan.effects.forEach(effect=>{
    if (effect.postimage!==null || !continuityAuthorityEqual(continuityCompanionEffectImage(data.repository,effect),effect.preimage))
      fail('SDC-AUTHORITY-CAS','continuity companion preimage changed');
  });
  value.originalBinding=structuredClone(snapshot.binding.binding);
  value.originalSourceFacts=structuredClone(snapshot.sourceFacts);
  continuityCompanionAssertOriginalBinding(value,snapshot);
  const historical=members.filter(item=>item.record.phase==='released').map(item=>({
    memberRef:item.memberRef,record:structuredClone(item.record),releaseRef:item.releaseRef,
    releaseRecord:structuredClone(item.releaseRecord)}));
  const live=members.filter(item=>item.record.phase!=='released').map(item=>({memberRef:item.memberRef,record:structuredClone(item.record),
    operation:continuitySharedStatePrivateOperation(data,methods,item.record,item.memberRef)}));
  if (live.filter(item=>item.operation===value.operation).length!==1)
    fail('SDC-AUTHORITY-CAS','continuity companion original member unavailable');
  value.companionWriteHandle=handle;value.companionPlan=structuredClone(plan);
  const witness=Object.freeze({});
  continuityCompanionWitnesses.set(witness,{data,port,handle,contextHandle,value,boundary:context.boundary,
    plan:structuredClone(plan),producer,live,historical,stage:'prepared',
    legacyOperationsSha256:continuityCompanionLegacyDigest(methods,plan.effects,'preimage')});
  return witness;
}

export function continuityVerifyCompanionStateWrite(data,port,methods,handle,witness) {
  const owned=continuityCompanionWitnesses.get(witness);
  if (!owned || owned.data!==data || owned.port!==port || owned.handle!==handle
      || !['prepared','verified'].includes(owned.stage)
      || getOwnedStateAuthorityCompanionContextHandle(handle)!==owned.contextHandle)
    fail('SDC-AUTHORITY-CAS','unowned continuity companion witness');
  continuityCompanionCurrent(owned.value,{repository:data.repository,entry:owned.plan.entry});
  const terminal=observeStateAuthorityCompanionWriteTerminal(handle);
  const snapshot=continuityAuthoritySnapshot(data.repository);
  continuityRefreshCompanionKnownOwnerAlias(data,snapshot);
  continuityCompanionAssertOriginalBinding(owned.value,snapshot);
  if (!continuityAuthorityEqual(continuitySharedStateRecord(data,owned.producer.producerRef),owned.producer.record))
    fail('SDC-AUTHORITY-CAS','continuity companion producer changed');
  for (const item of owned.historical) {
    if (!item.releaseRef || !item.releaseRecord
        || !continuityAuthorityEqual(continuitySharedStateRecord(data,item.memberRef),item.record)
        || !continuityAuthorityEqual(continuitySharedStateRecord(data,item.releaseRef),item.releaseRecord))
      fail('SDC-AUTHORITY-CAS','continuity companion historical release changed');
  }
  const memberObservations=owned.live.map(item=>{
    if (!continuityAuthorityEqual(item.operation.expectedMemberRef,item.memberRef)
        || !continuityAuthorityEqual(continuitySharedStateRecord(data,item.memberRef),item.record))
      fail('SDC-AUTHORITY-CAS','continuity companion original member changed');
    const observed=methods.observeOperation(item.operation.operationHandle);
    if (!continuityAuthorityEqual({association:observed.association,kinds:observed.kinds,phase:observed.phase,bindingSha256:observed.bindingSha256},
        {association:item.record.association,kinds:item.record.kinds,phase:item.record.phase,bindingSha256:item.record.bindingSha256}))
      fail('SDC-AUTHORITY-CAS','continuity companion original operation changed');
    continuityCompanionConservedFacts(item.record.sourceFacts,observed.sourceFacts,terminal.effects);
    return {memberRef:item.memberRef,...observed};
  });
  const legacyOperationsSha256=continuityCompanionLegacyDigest(methods,terminal.effects,'postimage');
  if (legacyOperationsSha256!==owned.legacyOperationsSha256)
    fail('SDC-AUTHORITY-CAS','continuity companion legacy identity changed');
  owned.terminal=structuredClone(terminal);owned.stage='verified';
  return {memberships:snapshot.memberships,memberObservations,legacyOperationsSha256};
}

export function continuityRefreshCompanionStateMemberRefs(data,port,handle,witness,{boundary}={}) {
  const owned=continuityCompanionWitnesses.get(witness);
  if (!owned || owned.data!==data || owned.port!==port || owned.handle!==handle
      || owned.boundary!==boundary || owned.stage!=='verified')
    fail('SDC-AUTHORITY-CAS','unowned continuity companion refresh');
  owned.stage='refreshing';
  const ticket=inspectSourceOwnedSessionAuthorityCompanionRefresh({boundary,producerPort:port,
    companionWriteHandle:handle,ownerWitness:witness});
  const updates=ticket.members.map(change=>{
    const item=owned.live.find(row=>continuityAuthorityEqual(row.memberRef,change.previousMemberRef));
    if (!item || item.record.memberId!==change.memberId || item.record.memberGeneration!==change.memberGeneration
        || !continuityAuthorityEqual(item.operation.expectedMemberRef,item.memberRef))
      fail('SDC-AUTHORITY-CAS','continuity companion refresh predecessor mismatch');
    // The genuine refresh ticket binds the successor before owner reconciliation.
    // Reopen that exact ticket ref without adopting any ref from current disk.
    const matching=ticket.memberRecords.filter(record=>
      continuityAuthorityEqual(record.memberRef,change.memberRef));
    if (matching.length!==1)
      fail('SDC-AUTHORITY-CAS','continuity companion refresh successor unavailable');
    const actual=matching[0];
    if (!continuityAuthorityEqual(actual.producerRef,ticket.producerRef)
        || !continuityAuthorityEqual(actual.catalogueRef,ticket.catalogueRef)
        || !continuityAuthorityEqual(continuitySharedStateRecord(data,change.memberRef),actual.record))
      fail('SDC-AUTHORITY-CAS','continuity companion refresh successor changed');
    const {sourceFacts,revision,updatedAt,...identity}=actual.record;
    const {sourceFacts:priorFacts,revision:priorRevision,updatedAt:priorUpdatedAt,...priorIdentity}=item.record;
    if (actual.releaseRef!==null || actual.releaseRecord!==null || revision!==priorRevision+1
        || !continuityAuthorityEqual(identity,priorIdentity))
      fail('SDC-AUTHORITY-CAS','continuity companion refreshed member identity mismatch');
    continuityCompanionConservedFacts(priorFacts,sourceFacts,owned.terminal.effects);
    const directs=[...continuityAuthorityDirectBindings.values()].filter(direct=>
      direct.data===data&&direct.prepared.operationHandle===item.operation.operationHandle);
    for (const direct of directs) {
      if (!continuityAuthorityEqual(direct.reserved.memberRef,change.previousMemberRef))
        fail('SDC-AUTHORITY-CAS','continuity companion direct predecessor mismatch');
    }
    return {item,change,directs,sourceFacts};
  });
  if (new Set(updates.map(value=>value.item)).size!==updates.length)
    fail('SDC-AUTHORITY-CAS','duplicate continuity companion refresh');
  // Registry has published these exact authenticated successors. Keep the
  // original pins until normal settlement, but validate that publication
  // during the current approval owner's genuine State-lock observation.
  const ownUpdate=updates.find(update=>update.item.operation===owned.value.operation);
  const observation=ownUpdate && owned.value.entry==='approve-plan' ? Object.freeze({
    data,port,handle,witness,boundary,contextHandle:owned.contextHandle,value:owned.value,
    operation:owned.value.operation,previousMemberRef:structuredClone(ownUpdate.change.previousMemberRef),
    memberRef:structuredClone(ownUpdate.change.memberRef),
  }) : null;
  if (observation) {
    if (continuityCompanionRefRefreshObservations.has(owned.contextHandle))
      fail('SDC-AUTHORITY-CAS','continuity member refresh observation already active');
    continuityCompanionRefRefreshObservations.set(owned.contextHandle,observation);
  }
  try {
    for (const {item,sourceFacts} of updates) {
      const observed=port.observeOperation(item.operation.operationHandle);
      if (!continuityAuthorityEqual(observed.sourceFacts,sourceFacts))
        fail('SDC-AUTHORITY-CAS','continuity companion refreshed physical facts mismatch');
    }
  } finally {
    if (observation) continuityCompanionRefRefreshObservations.delete(owned.contextHandle);
  }
  for (const {item,change,directs} of updates) {
    if (item.operation===owned.value.operation) {
      const priorSettlement=continuityCompanionMemberRefSettlements.get(item.operation);
      if (priorSettlement && !continuityAuthorityEqual(priorSettlement.memberRef,change.previousMemberRef))
        fail('SDC-AUTHORITY-CAS','continuity companion refresh chain changed');
      continuityCompanionMemberRefSettlements.set(item.operation,Object.freeze({
        operation:item.operation,
        operationHandle:item.operation.operationHandle,
        executionHandle:owned.value.executionHandle,
        contextHandle:owned.contextHandle,
        contextValue:owned.value,
        handle,
        witness,
        previousMemberRef:structuredClone(priorSettlement?.previousMemberRef??change.previousMemberRef),
        memberRef:structuredClone(change.memberRef),
        boundary:owned.boundary,
      }));
    }
    item.operation.expectedMemberRef=structuredClone(change.memberRef);
    for (const direct of directs) {
      direct.reserved={...direct.reserved,memberRef:structuredClone(change.memberRef)};
    }
    if (item.operation===owned.value.operation) owned.value.expectedMemberRef=structuredClone(change.memberRef);
  }
  owned.stage='refreshed';
}

function continuityCompanionResultValue(value) {
  if (Number.isInteger(value)) return true;
  if (!value || typeof value!=="object" || Array.isArray(value)) return false;
  try { return continuityAuthorityEqual(value,JSON.parse(canonicalJson(value))); } catch { return false; }
}
