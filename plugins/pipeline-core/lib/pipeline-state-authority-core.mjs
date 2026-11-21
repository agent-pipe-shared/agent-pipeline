// SPDX-License-Identifier: SUL-1.0
// ADR-0108 (candidate 33, trust-anchor slices 2, 4 and 5): the owner core of the state-authority write seam.
//
// What it holds: the invocation cell (the frame of the State command that is running, or null), the calibration witness map, the
// companion brand map with the companion write (its mint, its record reader, its seal, its observers and its executor), the four
// companion entry sets, the write brand map with the State write (its entry table, its image reader, its mint, its record reader, its
// observers and its executor), the push challenge with its six registries and its run, the opened owner port and the three functions
// of the facade that the open registered. Each is a private binding of this file. No public function hands one out: the entry sets
// and the entry table are read through predicates, a companion record reaches the holder of the owner port alone, and the registered
// functions are called here and returned by nothing. All of it moved here from scripts/pipeline-state.mjs (the facade) together with
// the functions that read it.
//
// Who writes them: the holder of the owner port. The port opens only for the owner key, which the leaf owner slot hands to the
// facade's one load-time claim. So the facade keeps the one assigner of the cell that stays with it (its dispatcher; the push run, the
// other assigner, stands here and assigns the cell by name), plans the effects of a companion write, and reaches the cell, the two
// mints, the seal, the push source and its own companion record through the port instead of by name. The port is created at the first
// admitted open, never while this file loads, and its method list is closed at nine.
//
// Until slice 6 this file loads the registry and the continuity owner, which still load the facade: the three stand in one cycle, as
// the facade did with both before. That is safe while no module calls into the cycle, or reads a const or let of it, as it loads;
// every public name of this file is a function declaration.
//
// scripts/architecture-boundary-check.test.mjs pins the method list and the public surface (N1, N3, N5, N6) and reads this file as
// text, comments included: it publishes function declarations only and loads nothing above lib/.
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { isStateAuthorityOwnerKey } from "./pipeline-state-authority-owner-slot.mjs";
import { sha256Bytes } from "./pipeline-state-accepted-contract-core.mjs";
import { sha256CanonicalJson } from "./plan-spec-state-v2.mjs";
import { inspectSourceOwnedSessionAuthorityCompanionRefresh, inspectSourceOwnedSessionAuthorityMember, inspectSourceOwnedSessionAuthorityMemberRecord, inspectSourceOwnedSessionAuthorityProducerRecord, inspectSourceOwnedSessionAuthorityStateRefresh, recoverSessionAuthorityMember, reserveSessionAuthorityMember, withSessionAuthorityBoundary } from "./session-authority-registry.mjs";
import { isOwnedOnboardingContinuityCompanionContextHandle, readSourceOwnedOnboardingContinuityCompanionContext } from "./onboarding-continuity.mjs";
import { inspectSignedDescriptorCustodyRepository } from "./worktree-lifecycle.mjs";
import { canonicalJson, isBlank, parseExactFlags, statePath } from "./pipeline-state-core.mjs";
import { calibrationApprovalFile, defaultGitCandidate } from "./pipeline-state-plan-approval-core.mjs";
import { criticalProofWaiverFor } from "./critical-human-proof-policy.mjs";
import { createSignedCleanupRequesterObserver, readSourceOwnedAuthorityContext } from "./session-requester-bridge.mjs";

const validatedCalibrationSourceWitnesses = new WeakMap();
let stateAuthorityInvocation = null;
export function inspectValidatedCalibrationSourceWitness(witness) {
  const fact = validatedCalibrationSourceWitnesses.get(witness);
  if (!fact || fact.sourceWrite !== stateAuthorityInvocation?.executingWrite
    || fact.sourceWrite.entry !== "state.set-phase-with-calibration"
    || !fact.sourceWrite.frame?.boundary) return null;
  return Object.freeze({rootDir:fact.rootDir,statePreSha256:fact.statePreSha256,
    statePostSha256:fact.statePostSha256,sourceBoundary:fact.sourceWrite.frame.boundary});
}

// The stateless helpers of the State routes and of the companion write. They hold no owner state; the facade keeps calling them by name.
export function stateAuthorityFailure(code, reason) {
  const error = new Error(reason);
  error.name = "SessionAuthorityError";
  error.code = code;
  error.reason = reason;
  throw error;
}
function stateRepositoryDigest(repository) {
  return sha256CanonicalJson({primaryRoot:repository.primaryRoot,commonDir:repository.commonDir});
}
export function refuseWhileStateOperationInFlight(repository) {
  withSessionAuthorityBoundary({repository}, () => {
    if (!stateCataloguePresent(repository)) return;
    let inFlight;
    try {
      const record = path => JSON.parse(readFileSync(join(repository.commonDir, path), "utf8"));
      inFlight = ["onboarding-continuity", "state-push-challenge"].some(id => {
        const path = join("agent-pipeline", "session-authority", "producers", `${id}.json`);
        if (!existsSync(join(repository.commonDir, path))) throw new Error(`${id} producer record missing`);
        return record(path).members.some(entry => {
          const member = record(String(entry.memberRef.path).replace(/^\.git\//u, ""));
          return member.association?.state === "bound" && ["armed", "running"].includes(member.phase);
        });
      });
    } catch { stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE", "state-producer-unreadable"); }
    if (inFlight) stateAuthorityFailure("SDC-AUTHORITY-HELD", "state-operation-in-flight");
  });
}
export function stateCataloguePresent(repository) {
  let cursor = repository.commonDir;
  const parts = ["agent-pipeline", "session-authority", "catalogue.json"];
  for (let index = 0; index < parts.length; index++) {
    cursor = join(cursor, parts[index]);
    let stat;
    try { stat = lstatSync(cursor); }
    catch (error) {
      if (error?.code === "ENOENT") return false;
      stateAuthorityFailure("SDC-PRIVATE-PATH", "state-catalogue-unreadable");
    }
    if (stat.isSymbolicLink() || realpathSync(cursor) !== cursor
      || (index === parts.length - 1 ? !stat.isFile() || stat.nlink !== 1 : !stat.isDirectory())
      || (typeof process.getuid === "function" && stat.uid !== process.getuid())
      || (process.platform !== "win32" && (stat.mode & 0o077) !== 0)) {
      stateAuthorityFailure("SDC-PRIVATE-PATH", "state-catalogue-unsafe");
    }
  }
  return true;
}
export function statePushEqual(a,b) { return sha256CanonicalJson(a) === sha256CanonicalJson(b); }

// Private source invocation custody; public observations cannot mint this handle.
const stateCompanionBrands = new WeakMap();
// "discard-feature" (C30c, Codex greenfield 2026-11-16): the PO's own-terminal recovery that the Critic course admission and the discard
// writer both name. A plain shell never has an owning lifecycle context, so without this entry a catalogue project refused the one route
// it prescribed (SDC-AUTHORITY-UNAVAILABLE: companion-owning-lifecycle-context-required) and a damaged course could not be ended. It
// takes the same PF-54 route (refused while a State operation is in flight); the writer re-proves --by, --reason, the active feature,
// the structurally-unsatisfiable-close condition and the cleanup-binding release, and the po-only-discard-boundary hook still keeps
// the agent from running it.
const STATE_DIRECT_WITHOUT_OWNING_CONTEXT = new Set([
  "set-feature", "continuity-init", "submit-plan", "present-plan", "approve-plan", "materialize-architecture", "discard-feature",
]);
const STATE_COMPANION_ENTRIES = new Set([
  "discard-feature", "set-feature", "continuity-init", "submit-plan", "present-plan", "afk-project",
  "approve-plan", "materialize-architecture", "continuity-result-bootstrap-plan",
  "continuity-result-bootstrap-apply", "continuity-result-rebind-plan",
  "continuity-result-rebind-apply", "continuity-result-retire-plan", "continuity-result-retire-apply",
  "continuity-result-close-plan", "continuity-result-close-apply", "close-feature",
]);
const STATE_COMPANION_RESULT_SELECTED_ONLY = new Set([
  "continuity-result-bootstrap-plan", "continuity-result-rebind-plan",
  "continuity-result-rebind-apply", "continuity-result-retire-plan", "continuity-result-retire-apply",
  "continuity-result-close-plan", "continuity-result-close-apply",
]);
const STATE_COMPANION_SUPPORTED = new Set(["set-feature","submit-plan","present-plan","materialize-architecture","continuity-init","close-feature","discard-feature","afk-project","continuity-result-bootstrap-apply",...STATE_COMPANION_RESULT_SELECTED_ONLY]);
// Read-only predicates over the entry sets, for the facade's dispatcher, planner and refusal print. The sets themselves stay private.
export function isStateCompanionEntry(sub) { return STATE_COMPANION_ENTRIES.has(sub); }
export function isStateDirectWithoutOwningContextEntry(sub) { return STATE_DIRECT_WITHOUT_OWNING_CONTEXT.has(sub); }
export function isStateCompanionResultSelectedOnlyEntry(sub) { return STATE_COMPANION_RESULT_SELECTED_ONLY.has(sub); }
export function stateCompanionImage(repository, effect) {
  const root = effect.scope === "repository" ? repository.primaryRoot : repository.commonDir;
  const parts = effect.path.split("/");
  if (!parts.length || parts.some(p => !p || p === "." || p === ".." || p.includes("\\") || p.includes("\0"))) {
    stateAuthorityFailure("SDC-PRIVATE-PATH", "companion-effect-path");
  }
  let path = root;
  for (let index = 0; index < parts.length; index++) {
    path = join(path, parts[index]);
    let stat;
    try { stat = lstatSync(path); }
    catch (error) {
      if (error?.code === "ENOENT") return {image:null,bytes:null};
      stateAuthorityFailure("SDC-PRIVATE-PATH", "companion-effect-unreadable");
    }
    if (stat.isSymbolicLink() || realpathSync(path) !== path
      || (index < parts.length - 1 ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1)
      || (typeof process.getuid === "function" && stat.uid !== process.getuid())) {
      stateAuthorityFailure("SDC-PRIVATE-PATH", "companion-effect-unsafe");
    }
  }
  const before = lstatSync(path);
  if (before.size > 4 * 1024 * 1024) stateAuthorityFailure("SDC-PRIVATE-PATH", "companion-effect-size");
  const bytes = readFileSync(path), after = lstatSync(path);
  if (before.dev !== after.dev || before.ino !== after.ino || before.mode !== after.mode
    || before.nlink !== after.nlink || before.size !== after.size || before.uid !== after.uid
    || bytes.length !== after.size) stateAuthorityFailure("SDC-AUTHORITY-CAS", "companion-effect-read-race");
  const sha256 = sha256Bytes(bytes);
  let semanticSha256 = sha256;
  const text = bytes.toString("utf8");
  if (Buffer.from(text).equals(bytes)) {
    try { semanticSha256 = sha256CanonicalJson(JSON.parse(text)); } catch { /* non-JSON binds raw bytes */ }
  }
  return {bytes,image:Object.freeze({sha256,size:bytes.length,
    identity:Object.freeze({dev:String(after.dev),ino:String(after.ino),mode:after.mode,nlink:after.nlink}),semanticSha256})};
}
function ownedStateCompanion(handle) {
  const data = stateCompanionBrands.get(handle);
  if (!data || data.frame !== stateAuthorityInvocation || !data.frame.boundary
    || !isOwnedOnboardingContinuityCompanionContextHandle(data.contextHandle,{repository:data.repository,entry:data.entry})) {
    stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE", "companion-source-context-unavailable");
  }
  return data;
}
// The guards of the two companion mints, as they stood in the facade; each answers the context handle of the write it admits.
function sourceCompanionContext(frame) {
  if (!STATE_COMPANION_SUPPORTED.has(frame.sub) || !frame.sourceDefaults) {
    stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE", "companion-entry-effect-closure-not-adopted");
  }
  const contextHandle = readSourceOwnedOnboardingContinuityCompanionContext({repository:frame.repository,entry:frame.sub});
  if (!contextHandle || !isOwnedOnboardingContinuityCompanionContextHandle(contextHandle,{repository:frame.repository,entry:frame.sub})) {
    stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE", "companion-owning-lifecycle-context-required");
  }
  return contextHandle;
}
function validatedCompanionContext(frame, dir) {
  if(frame !== stateAuthorityInvocation || frame.sub !== "approve-plan" || !frame.validatingCompanion || !frame.boundary
    || !frame.sourceDefaults || realpathSync(dir)!==frame.repository.primaryRoot
    || !isOwnedOnboardingContinuityCompanionContextHandle(frame.approvalContextHandle,{repository:frame.repository,entry:frame.sub})) stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE","companion-validated-approval-context");
  return frame.approvalContextHandle;
}
// The one companion mint. A plan that carries `publishValidated` is the validated approve-plan write and takes that guard; any other
// plan is a source entry. `plan.effects` is the facade's effect planner. It runs after the guard, where the planning stood when mint
// and planner were one function, and what it answers is read as an effect list: a repeated effect is refused, each preimage is read
// here, after the planner's own fields, and each postimage starts as null.
function mintStateCompanion(frame, plan) {
  const contextHandle = "publishValidated" in plan ? validatedCompanionContext(frame, plan.dir) : sourceCompanionContext(frame);
  const projectionRootSha256 = sha256Bytes(Buffer.from(frame.repository.primaryRoot));
  const {sourceEffects,materialization=null} = plan.effects();
  if(new Set(sourceEffects.map(effect=>effect.scope+"/"+effect.path)).size !== sourceEffects.length) stateAuthorityFailure("SDC-AUTHORITY-CAS","companion-duplicate-source-effects");
  const effects=sourceEffects.map(effect=>({...effect,preimage:stateCompanionImage(frame.repository,effect).image,postimage:null}));
  const handle = Object.freeze({});
  const data = {frame,repository:frame.repository,entry:frame.sub,argv:plan.argv && Object.freeze([...plan.argv]),contextHandle,
    effects,projectionRootSha256,materialization,seals:new Map(),attempted:false,terminal:null,publishValidated:plan.publishValidated,validatedState:plan.validatedState};
  stateCompanionBrands.set(handle,data);
  frame.companion = data;
  return handle;
}
export function isOwnedStateAuthorityCompanionWriteHandle(handle,{repository}) {
  const data = stateCompanionBrands.get(handle);
  return !!data && data.frame === stateAuthorityInvocation && !!data.frame.boundary
    && statePushEqual(data.repository,repository)
    && statePushEqual(repository,inspectSignedDescriptorCustodyRepository(repository.primaryRoot))
    && isOwnedOnboardingContinuityCompanionContextHandle(data.contextHandle,{repository,entry:data.entry}) === true;
}
export function getOwnedStateAuthorityCompanionContextHandle(handle) { return ownedStateCompanion(handle).contextHandle; }
export function observeStateAuthorityCompanionWrite(handle) {
  const data = ownedStateCompanion(handle);
  for (const effect of data.effects) if (!statePushEqual(stateCompanionImage(data.repository,effect).image,effect.preimage)) {
    stateAuthorityFailure("SDC-AUTHORITY-CAS", "companion-preimage-changed");
  }
  return Object.freeze({entry:data.entry,repositorySha256:stateRepositoryDigest(data.repository),
    effects:Object.freeze(data.effects.map(e => Object.freeze({...e}))),
    affectedProducerIds:Object.freeze(data.materialization ? [] : ["onboarding-continuity","state-push-challenge"])});
}
function sealStateCompanion(scope,path,bytes) {
  const data = stateAuthorityInvocation?.executingCompanion;
  if (!data) return;
  const effect = data.effects.find(e => e.scope === scope && e.path === path);
  if (!effect || data.seals.has(scope+"/"+path)) stateAuthorityFailure("SDC-AUTHORITY-CAS", "companion-unscoped-or-repeated-publication");
  data.seals.set(scope+"/"+path,Buffer.from(bytes));
}
export function executeStateAuthorityCompanionWrite(handle) {
  const data = ownedStateCompanion(handle);
  if (data.attempted || data.frame.executingCompanion) stateAuthorityFailure("SDC-AUTHORITY-CAS", "companion-already-attempted");
  observeStateAuthorityCompanionWrite(handle);
  data.attempted = true;
  data.frame.executingCompanion = data;
  const {runStateSource,syncNextActionDocs} = stateAuthorityOwnerCallbacks;
  let result;
  try {
    result=data.publishValidated ? data.publishValidated() : runStateSource(data.argv,{...data.frame.deps,dir:data.repository.primaryRoot});
    if(data.publishValidated && result?.ok === true) {
      syncNextActionDocs(data.repository.primaryRoot,data.validatedState);
      data.frame.completedCompanionProjection=sha256CanonicalJson(data.validatedState);
    }
  }
  finally { data.frame.executingCompanion = null; }
  const readbacks=data.effects.map(effect=>stateCompanionImage(data.repository,effect));
  const unchanged=readbacks.every((actual,index)=>statePushEqual(actual.image,data.effects[index].preimage));
  const succeeded=typeof result === "number" ? result === 0 : result?.ok === true;
  if(!succeeded && !unchanged) stateAuthorityFailure("SDC-AUTHORITY-HELD","companion-original-refusal-with-retained-effects");
  const effects = data.effects.map((effect,index) => {
    const actual=readbacks[index], seal=data.seals.get(effect.scope+"/"+effect.path);
    const authenticatedRetirement=data.entry === "continuity-result-bootstrap-apply"
      && effect.scope === "common" && (
        data.bootstrapJournalRetired === true && effect.path === "agent-pipeline/result-bootstrap/journal"
        || data.bootstrapRepairJournalRetired === true && effect.path === "agent-pipeline/result-bootstrap/legacy-repair-journal");
    if (!unchanged && (authenticatedRetirement ? actual.image !== null
      : seal ? !actual.bytes?.equals(seal) : !statePushEqual(actual.image,effect.preimage))) {
      stateAuthorityFailure("SDC-AUTHORITY-HELD", "companion-partial-or-unsealed-postimage");
    }
    return Object.freeze({...effect,postimage:actual.image});
  });
  data.terminal = Object.freeze({entry:data.entry,effects:Object.freeze(effects),result});
  return result;
}
export function observeStateAuthorityCompanionWriteTerminal(handle) {
  const data = ownedStateCompanion(handle);
  if (!data.terminal) stateAuthorityFailure("SDC-AUTHORITY-HELD", "companion-terminal-unavailable");
  for (const effect of data.terminal.effects) if (!statePushEqual(stateCompanionImage(data.repository,effect).image,effect.postimage)) {
    stateAuthorityFailure("SDC-AUTHORITY-CAS", "companion-terminal-changed");
  }
  return data.terminal;
}

// The fixed source entry owns the transform. Public run dependency seams do not
// create a State write capability. No observation evaluates a transition.
const STATE_AUTHORITY_ENTRIES = new Map([
  ["set-feature", "state.set-feature"],
  ["cancel-submitted-plan", "state.cancel-submitted-plan"],
  ["cancel-mixed-plan-state", "state.cancel-mixed-plan-state"],
  ["reopen-design", "state.reopen-design"],
  ["seal-plan-approval", "state.seal-plan-approval"],
  ["set-gate-estimate", "state.set-gate-estimate"],
  ["revoke-plan", "state.revoke-plan"],
  ["set-phase", "state.set-phase-no-calibration"],
]);
// Read-only predicates over the entry table, for the facade's dispatcher. The table itself stays private.
export function isStateAuthorityEntry(sub) { return STATE_AUTHORITY_ENTRIES.has(sub); }
export function stateAuthorityEntryFor(sub) { return STATE_AUTHORITY_ENTRIES.get(sub); }
const stateAuthorityWriteBrands = new WeakMap();
function stateAuthorityImage(repository) {
  const selected = statePath(repository.primaryRoot);
  const path = relative(repository.primaryRoot, selected).split(sep).join("/");
  const beforeStat = lstatSync(selected);
  const read = calibrationApprovalFile(repository.primaryRoot, path, {privateState:true});
  const stat = lstatSync(selected);
  if (beforeStat.dev !== stat.dev || beforeStat.ino !== stat.ino || beforeStat.mode !== stat.mode
    || beforeStat.nlink !== stat.nlink || beforeStat.size !== stat.size || beforeStat.uid !== stat.uid) {
    stateAuthorityFailure("SDC-AUTHORITY-CAS", "selected-state-physical-image-changed");
  }
  let value;
  try { value = JSON.parse(read.bytes.toString("utf8")); }
  catch { stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE", "selected-state-invalid-json"); }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE", "selected-state-invalid-object");
  }
  return {
    path:selected,
    bytes:read.bytes,
    value,
    image:Object.freeze({sha256:read.ref.sha256,size:read.bytes.length,
      identity:Object.freeze({dev:String(stat.dev),ino:String(stat.ino),mode:stat.mode,nlink:stat.nlink}),
      semanticSha256:sha256CanonicalJson(value)}),
  };
}
function prepareStateAuthorityWrite(frame, entry, dir, state, expectedState, options) {
  if (frame !== stateAuthorityInvocation || !frame.boundary
    || (!frame.cataloguePresent && entry !== "state.set-phase-with-calibration")
    || !frame.sourceDefaults || resolve(dir) !== frame.repository.primaryRoot
    || (frame.push ? frame.sub !== "approve-push" || entry !== `state.approve-push.${frame.push.effect}`
      : !STATE_AUTHORITY_ENTRIES.has(frame.sub) || entry !== frame.entry)) {
    stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE", "state-source-entry-unavailable");
  }
  const before = stateAuthorityImage(frame.repository);
  if (JSON.stringify(before.value) !== JSON.stringify(expectedState)) {
    stateAuthorityFailure("SDC-AUTHORITY-CAS", "state-source-preimage-stale");
  }
  const handle = Object.freeze({});
  stateAuthorityWriteBrands.set(handle, {
    frame, entry, repository:frame.repository, dir, state, expectedState, options,
    selectedPathSha256:sha256CanonicalJson(before.path), preimage:before.image,
    preBytes:Buffer.from(before.bytes), sealedBytes:null, attempted:false, terminal:null,
  });
  return handle;
}
function ownedStateAuthorityWrite(handle) {
  const data = stateAuthorityWriteBrands.get(handle);
  if (!data || data.frame !== stateAuthorityInvocation || !data.frame.boundary) {
    stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE", "state-write-handle-unavailable");
  }
  return data;
}
export function isOwnedStateAuthorityWriteHandle(handle, {repository}) {
  const data = stateAuthorityWriteBrands.get(handle);
  return !!data && data.frame === stateAuthorityInvocation
    && sha256CanonicalJson(data.repository) === sha256CanonicalJson(repository)
    && sha256CanonicalJson(inspectSignedDescriptorCustodyRepository(repository.primaryRoot)) === sha256CanonicalJson(repository);
}
export function observeStateAuthorityWrite(handle) {
  const data = ownedStateAuthorityWrite(handle);
  const before = stateAuthorityImage(data.repository);
  if (before.path !== statePath(data.dir) || !before.bytes.equals(data.preBytes)
    || sha256CanonicalJson(before.image) !== sha256CanonicalJson(data.preimage)) {
    stateAuthorityFailure("SDC-AUTHORITY-CAS", "state-write-preimage-changed");
  }
  return Object.freeze({entry:data.entry,repositorySha256:stateRepositoryDigest(data.repository),
    selectedPathSha256:data.selectedPathSha256,preimage:data.preimage,
    affectedProducerIds:Object.freeze(["onboarding-continuity","state-push-challenge"])});
}
export function executeStateAuthorityWrite(handle) {
  const data = ownedStateAuthorityWrite(handle);
  if (data.attempted || data.frame.executingWrite) stateAuthorityFailure("SDC-AUTHORITY-CAS", "state-write-already-attempted");
  observeStateAuthorityWrite(handle);
  data.attempted = true;
  data.frame.executingWrite = data;
  let result;
  try { result = stateAuthorityOwnerCallbacks.writeState(data.dir,data.state,data.expectedState,data.options); }
  finally { data.frame.executingWrite = null; }
  if (result?.ok === false && result.committed === false) {
    data.sealedBytes = data.preBytes;
  }
  if (!data.sealedBytes) stateAuthorityFailure("SDC-AUTHORITY-HELD", "state-write-no-valid-terminal");
  const after = stateAuthorityImage(data.repository);
  if (!after.bytes.equals(data.sealedBytes) || sha256CanonicalJson(after.path) !== data.selectedPathSha256) {
    stateAuthorityFailure("SDC-AUTHORITY-CAS", "state-write-sealed-postimage-mismatch");
  }
  statePushAfterWrite(data,result);
  data.terminal = Object.freeze({entry:data.entry,selectedPathSha256:data.selectedPathSha256,
    preimage:data.preimage,postimage:after.image,result});
  return result;
}
export function observeStateAuthorityWriteTerminal(handle) {
  const data = ownedStateAuthorityWrite(handle);
  if (!data.terminal || !data.sealedBytes) stateAuthorityFailure("SDC-AUTHORITY-HELD", "state-write-terminal-unavailable");
  const after = stateAuthorityImage(data.repository);
  if (!after.bytes.equals(data.sealedBytes) || sha256CanonicalJson(after.image) !== sha256CanonicalJson(data.terminal.postimage)) {
    stateAuthorityFailure("SDC-AUTHORITY-CAS", "state-write-terminal-changed");
  }
  return data.terminal;
}

// Source-owned State push lifetime. The opaque handles below are minted only
// after the original selected policy, candidate and exact CLI grammar are read.
const statePushPorts = new Map();
const statePushPortBrands = new WeakMap();
const statePushOperations = new WeakMap();
const statePushExecutions = new WeakMap();
const statePushTerminals = new WeakMap();
const statePushWitnesses = new WeakMap();
const STATE_PUSH_NAMESPACE = "selected-state-push-challenge";
function statePushOpaque(map,data) { const handle=Object.freeze({}); map.set(handle,data); return handle; }
function statePushOwnedPort(port) {
  const data=statePushPortBrands.get(port);
  if (!data || !statePushEqual(data.repository,inspectSignedDescriptorCustodyRepository(data.repository.primaryRoot))) {
    stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE","state-push-owner-unavailable");
  }
  return data;
}
function statePushFact(data) {
  const actual=stateAuthorityImage(data.repository);
  return Object.freeze({namespaceId:STATE_PUSH_NAMESPACE,pathSha256:sha256CanonicalJson(actual.path),...actual.image});
}
function statePushMembership(data) {
  const sourceFacts=[statePushFact(data)];
  return Object.freeze([{namespaceId:STATE_PUSH_NAMESPACE,
    rootSha256:sha256CanonicalJson({primaryRoot:data.repository.primaryRoot,commonDir:data.repository.commonDir,namespaceId:STATE_PUSH_NAMESPACE}),
    entrySetSha256:sha256CanonicalJson(sourceFacts),entryCount:1,sourceFacts:Object.freeze(sourceFacts)}]);
}
function statePushPending(data) {
  const pending=stateAuthorityImage(data.repository).value.pendingPushChallenge;
  if (pending === undefined) return null;
  if (!pending || typeof pending !== "object" || Array.isArray(pending)
    || !statePushEqual(Object.keys(pending).sort(),["code","destination","expiresAt","forCommit","remote"])
    || typeof pending.code !== "string" || !/^PO-[A-F0-9]{4}$/u.test(pending.code)
    || typeof pending.forCommit !== "string" || !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/u.test(pending.forCommit)
    || typeof pending.remote !== "string" || !/^[A-Za-z0-9._-]{1,80}$/u.test(pending.remote)
    || typeof pending.destination !== "string" || !/^refs\/heads\/[A-Za-z0-9._/-]{1,200}$/u.test(pending.destination)
    || typeof pending.expiresAt !== "string" || !Number.isFinite(Date.parse(pending.expiresAt))) {
    stateAuthorityFailure("SDC-AUTHORITY-HELD","state-push-pending-invalid");
  }
  // Expiry never retires an actual retained challenge.
  return pending;
}
function statePushBinding(data,association,tuple) {
  return sha256CanonicalJson({repositorySha256:stateRepositoryDigest(data.repository),association,
    candidateCommit:tuple.forCommit,remote:tuple.remote,destination:tuple.destination});
}
function statePushOperation(data,handle) {
  const operation=statePushOperations.get(handle);
  if (!operation || operation.owner!==data) stateAuthorityFailure("SDC-AUTHORITY-CAS","state-push-unowned-operation");
  return operation;
}
function statePushObservation(data,handle) {
  const operation=statePushOperation(data,handle),pending=statePushPending(data);
  if (["armed","running"].includes(operation.phase)
    && (!pending || !statePushEqual(pending,operation.pending))) {
    stateAuthorityFailure("SDC-AUTHORITY-CAS","state-push-challenge-changed");
  }
  if (operation.phase==="terminal-observed") {
    const actual=stateAuthorityImage(data.repository);
    if (pending || !operation.approval || !statePushEqual(actual.value.pushApproval?.lastApproved,operation.approval)) {
      stateAuthorityFailure("SDC-AUTHORITY-CAS","state-push-terminal-changed");
    }
  }
  return Object.freeze({association:operation.association,kinds:Object.freeze(["ceremony"]),phase:operation.phase,
    bindingSha256:operation.bindingSha256,sourceFacts:Object.freeze([statePushFact(data)])});
}
function statePushLegacy(data) {
  const pending=statePushPending(data);
  if (pending && ![...data.operations].some(handle=>{
    const operation=statePushOperations.get(handle);
    return operation && operation.pending && statePushEqual(operation.pending,pending);
  })) {
    const association=Object.freeze({state:"unbound",target:null});
    const operation={owner:data,association,phase:"armed",pending,tuple:pending,
      bindingSha256:statePushBinding(data,association,pending),memberHandle:null,expectedMemberRef:null};
    const handle=statePushOpaque(statePushOperations,operation); data.operations.add(handle);
  }
  return [...data.operations].filter(handle=>!statePushOperations.get(handle).released);
}
function statePushValidateInput(data,entry,input) {
  if (entry!=="approve-push" || !input || !statePushEqual(Object.keys(input),["argv"])
    || !Array.isArray(input.argv) || input.argv[0]!=="approve-push"
    || input.argv.some(value=>typeof value!=="string")) stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE","state-push-input");
  const parsed=parseExactFlags(input.argv.slice(1),new Set(["by","remote","destination"]));
  if (!parsed.ok || isBlank(parsed.value.by)
    || !/^[A-Za-z0-9._-]{1,80}$/u.test(parsed.value.remote)
    || !/^refs\/heads\/[A-Za-z0-9._/-]{1,200}$/u.test(parsed.value.destination)) {
    stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE","state-push-grammar");
  }
  const mode=criticalProofWaiverFor(data.repository.primaryRoot,"push");
  if (mode.code || mode.waived!==true || mode.waiver?.mode==="chat-attributed-unattested") {
    stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE","state-push-pending-route-not-selected");
  }
  const candidate=defaultGitCandidate(data.repository.primaryRoot);
  if (!candidate.ok || candidate.commit!==data.repository.candidate.commit || candidate.tree!==data.repository.candidate.tree) {
    stateAuthorityFailure("SDC-AUTHORITY-CAS","state-push-candidate-changed");
  }
  return {argv:[...input.argv],by:parsed.value.by,
    tuple:{forCommit:candidate.commit,remote:parsed.value.remote,destination:parsed.value.destination}};
}
// Both refresh methods of the port end here: an operation that expected a member reference the registry replaced now expects its successor.
function statePushFollowMemberRefs(data,members) {
  for(const refresh of members) for(const opHandle of data.operations) {
    const op=statePushOperations.get(opHandle);
    if(op.expectedMemberRef && statePushEqual(op.expectedMemberRef,refresh.previousMemberRef)) op.expectedMemberRef=refresh.memberRef;
  }
}
export function createStatePushChallengeAuthorityProducerPort({repository}) {
  const observed=inspectSignedDescriptorCustodyRepository(repository.primaryRoot);
  if (!statePushEqual(observed,repository)) stateAuthorityFailure("SDC-ROOT","state-push-repository");
  const key=sha256CanonicalJson(repository);
  if (statePushPorts.has(key)) { const port=statePushPorts.get(key); statePushOwnedPort(port); return port; }
  const data={repository:observed,operations:new Set(),port:null};
  const port=Object.freeze({
    readBaseline() { statePushOwnedPort(port); return Object.freeze({memberships:statePushMembership(data),legacyOperations:Object.freeze(statePushLegacy(data))}); },
    observeOperation(handle) { statePushOwnedPort(port); return statePushObservation(data,handle); },
    observeTerminal(handle) {
      statePushOwnedPort(port); const terminal=statePushTerminals.get(handle);
      if (!terminal || terminal.owner!==data) stateAuthorityFailure("SDC-AUTHORITY-CAS","state-push-unowned-terminal");
      statePushObservation(data,terminal.operationHandle);
      return Object.freeze({terminal:"consumed",sourceFacts:Object.freeze([statePushFact(data)])});
    },
    reconcile({producerRecord,memberRecords,releaseRecords}) {
      statePushOwnedPort(port);
      if (producerRecord.producerId!=="state-push-challenge" || !Array.isArray(memberRecords) || !Array.isArray(releaseRecords)) {
        stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE","state-push-reconciliation-input");
      }
      for (const member of memberRecords) {
        if (member.phase==="released") {
          // Source facts in an authenticated release remain historical snapshots.
          if (!releaseRecords.some(release=>release.memberId===member.memberId
            && release.memberGeneration===member.memberGeneration && release.bindingSha256===member.bindingSha256
            && statePushEqual(release.sourceFacts,member.sourceFacts))) stateAuthorityFailure("SDC-AUTHORITY-HELD","state-push-history-incomplete");
          continue;
        }
        const known=[...data.operations].find(handle=>!statePushOperations.get(handle).released && statePushOperations.get(handle).bindingSha256===member.bindingSha256);
        if (known && !statePushEqual(statePushObservation(data,known),{
          association:member.association,kinds:member.kinds,phase:member.phase,bindingSha256:member.bindingSha256,sourceFacts:member.sourceFacts})) {
          stateAuthorityFailure("SDC-AUTHORITY-CAS","state-push-live-member-changed");
        }
        if (!known) {
          const pending=statePushPending(data);
          if (!pending || member.phase!=="armed" || member.bindingSha256!==statePushBinding(data,member.association,pending)
            || !statePushEqual(member.sourceFacts,[statePushFact(data)])) stateAuthorityFailure("SDC-AUTHORITY-HELD","state-push-live-member-unavailable");
        }
      }
      return statePushMembership(data);
    },
    readAssurance() {
      statePushOwnedPort(port);const context=readSourceOwnedAuthorityContext({repository:data.repository});
      if(context.status!=="bound") return "physical-readback";
      const actual=createSignedCleanupRequesterObserver({repository:data.repository,requesterHandle:context.requesterHandle})({repository:data.repository});
      if(actual.status!=="bound") stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE","state-push-requester-unavailable");
      return actual.requester.assurance;
    },
    prepareOperation({requesterHandle,entry,input}) {
      statePushOwnedPort(port);const validated=statePushValidateInput(data,entry,input);
      if(statePushPending(data)) stateAuthorityFailure("SDC-AUTHORITY-HELD","state-push-existing-challenge");
      const context=readSourceOwnedAuthorityContext({repository:data.repository});
      if(context.status!=="bound" || context.requesterHandle!==requesterHandle) stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE","state-push-requester-context");
      const actual=createSignedCleanupRequesterObserver({repository:data.repository,requesterHandle})({repository:data.repository});
      if(actual.status!=="bound") stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE","state-push-requester-binding");
      const {sessionId,descriptorSha256,ownerNonceSha256}=actual.requester;
      const association=Object.freeze({state:"bound",target:Object.freeze({sessionId,descriptorSha256,ownerNonceSha256})});
      const operation={owner:data,...validated,association,requesterHandle,phase:"reserved",pending:null,
        bindingSha256:statePushBinding(data,association,validated.tuple),memberHandle:null,expectedMemberRef:null};
      const operationHandle=statePushOpaque(statePushOperations,operation);data.operations.add(operationHandle);
      return Object.freeze({status:"prepared",operationHandle});
    },
    executeOperation({operationHandle,memberHandle,expectedMemberRef}) {
      statePushOwnedPort(port);const operation=statePushOperation(data,operationHandle);
      if(operation.phase!=="reserved" || operation.attempted) stateAuthorityFailure("SDC-AUTHORITY-CAS","state-push-already-attempted");
      return statePushRun(data,operationHandle,memberHandle,expectedMemberRef,"challenge");
    },
    finishOperation({operationHandle,executionHandle,entry,input,expectedMemberRef}) {
      statePushOwnedPort(port);const operation=statePushOperation(data,operationHandle),execution=statePushExecutions.get(executionHandle);
      if(entry!=="confirm-push" || !execution || execution.operationHandle!==operationHandle
        || operation.phase!=="armed" || !statePushEqual(input,{argv:operation.argv})) stateAuthorityFailure("SDC-AUTHORITY-CAS","state-push-finish-input");
      return statePushRun(data,operationHandle,operation.memberHandle,expectedMemberRef,"confirmation");
    },
    recoverOperation({memberRef}) {
      statePushOwnedPort(port);
      return withSessionAuthorityBoundary({repository:data.repository},boundary=>{
        const actual=inspectSourceOwnedSessionAuthorityMemberRecord({boundary,producerPort:port,memberRef}),m=actual.record;
        const pending=statePushPending(data);
        if(m.phase!=="armed" || !pending || m.bindingSha256!==statePushBinding(data,m.association,pending)
          || !statePushEqual(m.sourceFacts,[statePushFact(data)])) stateAuthorityFailure("SDC-AUTHORITY-HELD","state-push-recovery-unavailable");
        const context=readSourceOwnedAuthorityContext({repository:data.repository});
        if(context.status!=="bound") stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE","state-push-recovery-requester");
        const observed=createSignedCleanupRequesterObserver({repository:data.repository,requesterHandle:context.requesterHandle})({repository:data.repository});
        const {sessionId,descriptorSha256,ownerNonceSha256}=observed.requester??{};
        if(observed.status!=="bound" || !statePushEqual(m.association,{state:"bound",target:{sessionId,descriptorSha256,ownerNonceSha256}})) stateAuthorityFailure("SDC-AUTHORITY-CAS","state-push-recovery-owner");
        // Replace only this source-created provisional unbound observation after
        // the actual registry read-only inspector and current owner have joined.
        for(const oldHandle of data.operations) {
          const old=statePushOperations.get(oldHandle);
          if(old.association.state==="unbound" && old.pending && statePushEqual(old.pending,pending)) data.operations.delete(oldHandle);
        }
        const operationHandle=statePushOpaque(statePushOperations,{owner:data,association:m.association,phase:"armed",pending,tuple:pending,
          bindingSha256:m.bindingSha256,requesterHandle:context.requesterHandle,expectedMemberRef:memberRef,memberHandle:null});
        data.operations.add(operationHandle);return Object.freeze({status:"recovered",operationHandle});
      });
    },
    observeCompanionStateWrite(handle,context) { return statePushPrepareWitness(data,handle,context,true); },
    verifyCompanionStateWrite(handle,witness) { return statePushVerifyWitness(data,handle,witness); },
    refreshCompanionStateMemberRefs(handle,witness,{boundary}) {
      const owned=statePushWitnesses.get(witness);
      if(!owned || !owned.companion || owned.owner!==data || owned.handle!==handle || owned.boundary!==boundary) stateAuthorityFailure("SDC-AUTHORITY-CAS","state-push-companion-ref-witness");
      statePushFollowMemberRefs(data,inspectSourceOwnedSessionAuthorityCompanionRefresh({boundary,producerPort:port,companionWriteHandle:handle,ownerWitness:witness}).members);
    },
    observeSharedStateWrite(handle,context) { return statePushPrepareWitness(data,handle,context); },
    verifySharedStateWrite(handle,witness) { return statePushVerifyWitness(data,handle,witness); },
    refreshSharedStateMemberRefs(handle,witness,{boundary}) {
      const owned=statePushWitnesses.get(witness);
      if(!owned || owned.owner!==data || owned.handle!==handle || owned.boundary!==boundary) stateAuthorityFailure("SDC-AUTHORITY-CAS","state-push-ref-witness");
      statePushFollowMemberRefs(data,inspectSourceOwnedSessionAuthorityStateRefresh({boundary,producerPort:port,stateWriteHandle:handle,ownerWitness:witness}).members);
    },
  });
  data.port=port;statePushPortBrands.set(port,data);statePushPorts.set(key,port);return port;
}
export function isOwnedStatePushChallengeAuthorityProducerPort(port,{repository}) {
  const data=statePushPortBrands.get(port);
  return !!data && statePushEqual(data.repository,repository)
    && statePushEqual(repository,inspectSignedDescriptorCustodyRepository(repository.primaryRoot));
}
function statePushRun(data,operationHandle,memberHandle,expectedMemberRef,effect) {
  const operation=statePushOperation(data,operationHandle),previous=stateAuthorityInvocation;
  // The command source this run calls is the function the facade registered at its first open. A process without one is refused here, before anything changes.
  if(stateAuthorityOwnerCallbacks===null) throw ownerRefusal("PS-AUTHORITY-OWNER-UNREGISTERED","state-authority-owner-unregistered",
    "state-authority-owner-unregistered (not-loaded): the State writer never loaded in this process, so no owner is registered for the push run. Run the State route through its sanctioned entry, node <plugin-root>/scripts/pipeline-state.mjs <command> [flags] (--help lists the commands). Nothing was written.");
  const context=readSourceOwnedAuthorityContext({repository:data.repository});
  if(context.status!=="bound" || context.requesterHandle!==operation.requesterHandle) stateAuthorityFailure("SDC-AUTHORITY-CAS","state-push-execution-requester");
  if(effect==="confirmation" && operation.confirmationAttempted) stateAuthorityFailure("SDC-AUTHORITY-HELD","state-push-confirmation-already-attempted");
  // No common lock is held while the original attended confirmation reads.
  const status=withSessionAuthorityBoundary({repository:data.repository},boundary=>{
    const member=inspectSourceOwnedSessionAuthorityMember({boundary,producerPort:data.port,operationHandle,memberHandle,expectedMemberRef});
    operation.memberId=member.memberId;operation.memberGeneration=member.memberGeneration;
    operation.memberHandle=memberHandle;operation.expectedMemberRef=expectedMemberRef;
    return stateCataloguePresent(data.repository);
  });
  if(!status) stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE","state-push-catalogue-required");
  const frame={repository:data.repository,boundary:null,cataloguePresent:true,sub:"approve-push",sourceDefaults:true,
    executingWrite:null,push:{producerPort:data.port,operationHandle,memberHandle,expectedMemberRef,effect}};
  stateAuthorityInvocation=frame;operation.attempted=true;
  if(effect==="confirmation") operation.confirmationAttempted=true;
  let result;try { result=stateAuthorityOwnerCallbacks.runStateSource(operation.argv,{dir:data.repository.primaryRoot}); }
  finally { stateAuthorityInvocation=previous; }
  if(effect==="challenge") {
    if(result!==1 || operation.phase!=="armed") stateAuthorityFailure("SDC-AUTHORITY-HELD","state-push-challenge-not-armed");
    const executionHandle=statePushOpaque(statePushExecutions,{operationHandle});
    return Object.freeze({status:"executed",executionHandle});
  }
  if(result!==0 || operation.phase!=="terminal-observed" || !operation.terminalHandle) stateAuthorityFailure("SDC-AUTHORITY-HELD","state-push-confirmation-not-terminal");
  withSessionAuthorityBoundary({repository:data.repository},boundary=>{
    const producer=inspectSourceOwnedSessionAuthorityProducerRecord({boundary,producerPort:data.port});
    const released=producer.record.members.map(index=>inspectSourceOwnedSessionAuthorityMemberRecord({boundary,producerPort:data.port,memberRef:index.memberRef}))
      .filter(item=>item.record.memberId===operation.memberId && item.record.memberGeneration===operation.memberGeneration
        && item.record.bindingSha256===operation.bindingSha256 && item.record.phase==="released"
        && item.releaseRef && item.releaseRecord && item.releaseRecord.terminal==="consumed");
    if(released.length!==1) stateAuthorityFailure("SDC-AUTHORITY-HELD","state-push-release-not-read-back");
    operation.released=true;
  });
  return Object.freeze({status:"observed",terminalHandle:operation.terminalHandle,
    sourceRefs:Object.freeze([{path:relative(data.repository.primaryRoot,statePath(data.repository.primaryRoot)).split(sep).join("/"),
      sha256:statePushFact(data).sha256,size:statePushFact(data).size}])});
}
export function inspectOwnedStatePushWrite(handle,{repository}) {
  const data=ownedStateAuthorityWrite(handle),push=data.frame.push;
  if(!push || !statePushEqual(data.repository,repository)) stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE","state-push-write-unowned");
  statePushOwnedPort(push.producerPort);statePushOperation(statePushPortBrands.get(push.producerPort),push.operationHandle);
  return Object.freeze({...push});
}
export function inspectOwnedStatePushTerminal(handle,{repository}) {
  const push=inspectOwnedStatePushWrite(handle,{repository});
  const operation=statePushOperation(statePushPortBrands.get(push.producerPort),push.operationHandle);
  if(push.effect!=="confirmation" || !operation.terminalHandle) stateAuthorityFailure("SDC-AUTHORITY-HELD","state-push-terminal-unavailable");
  return operation.terminalHandle;
}
function statePushPrepareWitness(data,handle,context,companion=false) {
  statePushOwnedPort(data.port);
  if(!(companion ? isOwnedStateAuthorityCompanionWriteHandle(handle,{repository:data.repository}) : isOwnedStateAuthorityWriteHandle(handle,{repository:data.repository}))) stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE","state-push-write-witness-unowned");
  const fact=statePushFact(data);
  const effect=companion ? observeStateAuthorityCompanionWrite(handle).effects.find(e=>e.scope === "repository" && join(data.repository.primaryRoot,e.path) === statePath(data.repository.primaryRoot)) : null;
  if(companion && !effect) stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE","state-push-companion-selected-effect");
  const observation=companion ? {selectedPathSha256:fact.pathSha256,preimage:effect.preimage} : observeStateAuthorityWrite(handle);
  if(observation.selectedPathSha256!==fact.pathSha256 || !statePushEqual(observation.preimage,{
    sha256:fact.sha256,size:fact.size,identity:fact.identity,semanticSha256:fact.semanticSha256})) stateAuthorityFailure("SDC-AUTHORITY-CAS","state-push-witness-preimage");
  if(!context || !context.boundary || context.producerRecord.producerId!=="state-push-challenge"
    || !Array.isArray(context.memberRecords) || !Array.isArray(context.releaseRecords)) stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE","state-push-witness-context");
  const live=[];
  for(const member of context.memberRecords) {
    if(member.phase==="released") {
      if(!context.releaseRecords.some(release=>release.memberId===member.memberId && release.memberGeneration===member.memberGeneration
        && release.bindingSha256===member.bindingSha256 && statePushEqual(release.sourceFacts,member.sourceFacts))) stateAuthorityFailure("SDC-AUTHORITY-HELD","state-push-history-incomplete");
      continue;
    }
    if(!statePushEqual(member.sourceFacts,[fact])) stateAuthorityFailure("SDC-AUTHORITY-CAS","state-push-witness-member-preimage");
    const indexed=context.producerRecord.members.find(item=>item.memberId===member.memberId && item.memberGeneration===member.memberGeneration);
    if(!indexed) stateAuthorityFailure("SDC-AUTHORITY-CAS","state-push-witness-member-index");
    live.push({memberRef:indexed.memberRef,association:member.association,kinds:member.kinds,phase:member.phase,
      bindingSha256:member.bindingSha256,sourceFacts:member.sourceFacts});
  }
  const legacy=statePushLegacy(data).map(op=>statePushObservation(data,op));
  return statePushOpaque(statePushWitnesses,{owner:data,handle,boundary:context.boundary,live,legacy,companion,
    selectedPathSha256:fact.pathSha256,preimage:observation.preimage});
}
function statePushVerifyWitness(data,handle,witness) {
  const before=statePushWitnesses.get(witness);
  if(!before || before.owner!==data || before.handle!==handle) stateAuthorityFailure("SDC-AUTHORITY-CAS","state-push-witness-unowned");
  const fact=statePushFact(data);
  const effect=before.companion ? observeStateAuthorityCompanionWriteTerminal(handle).effects.find(e=>e.scope === "repository" && join(data.repository.primaryRoot,e.path) === statePath(data.repository.primaryRoot)) : null;
  if(before.companion && !effect) stateAuthorityFailure("SDC-AUTHORITY-CAS","state-push-companion-terminal-effect");
  const terminal=before.companion ? {selectedPathSha256:fact.pathSha256,preimage:effect.preimage,postimage:effect.postimage} : observeStateAuthorityWriteTerminal(handle);
  if(!statePushEqual(terminal.preimage,before.preimage) || terminal.selectedPathSha256!==before.selectedPathSha256
    || terminal.postimage.sha256!==fact.sha256) stateAuthorityFailure("SDC-AUTHORITY-CAS","state-push-witness-postimage");
  const push=before.companion ? null : stateAuthorityWriteBrands.get(handle).frame.push;
  const memberObservations=before.live.map(member=>{
    const op=push && statePushOperation(data,push.operationHandle);
    const phase=op && op.bindingSha256===member.bindingSha256 ? op.phase : member.phase;
    return Object.freeze({...member,phase,sourceFacts:Object.freeze([fact])});
  });
  const legacy=statePushLegacy(data).map(op=>statePushObservation(data,op)).map(value=>{
    const initial=before.legacy.find(item=>item.bindingSha256===value.bindingSha256
      && statePushEqual(item.association,value.association) && statePushEqual(item.kinds,value.kinds));
    if(!initial) stateAuthorityFailure("SDC-AUTHORITY-CAS","state-push-witness-new-operation");
    const phase=push && statePushOperation(data,push.operationHandle).bindingSha256===value.bindingSha256 ? initial.phase : value.phase;
    return {...value,phase,sourceFacts:value.sourceFacts.filter(item=>item.pathSha256!==before.selectedPathSha256)};
  }).map(value=>canonicalJson(value)).sort();
  return Object.freeze({memberships:statePushMembership(data),memberObservations:Object.freeze(memberObservations),
    legacyOperationsSha256:sha256CanonicalJson(legacy)});
}
function statePushAfterWrite(data,result) {
  const push=data.frame.push;
  if(!push || result?.ok!==true || result.committed!==true) return;
  const owner=statePushPortBrands.get(push.producerPort),operation=statePushOperation(owner,push.operationHandle);
  const actual=stateAuthorityImage(owner.repository),pending=statePushPending(owner);
  if(push.effect==="challenge") {
    if(operation.phase!=="reserved" || !pending || pending.forCommit!==operation.tuple.forCommit
      || pending.remote!==operation.tuple.remote || pending.destination!==operation.tuple.destination) stateAuthorityFailure("SDC-AUTHORITY-CAS","state-push-challenge-postimage");
    operation.pending=pending;operation.phase="armed";
  } else {
    const approval=actual.value.pushApproval?.lastApproved;
    if(operation.phase!=="armed" || pending || !approval || approval.forCommit!==operation.tuple.forCommit
      || approval.remote!==operation.tuple.remote || approval.destination!==operation.tuple.destination
      || approval.criticalProof!==null || !approval.criticalProofWaiver || approval.criticalProofWaiver.mode==="chat-attributed-unattested") {
      stateAuthorityFailure("SDC-AUTHORITY-CAS","state-push-confirmation-postimage");
    }
    operation.approval=approval;operation.phase="terminal-observed";
    operation.terminalHandle=statePushOpaque(statePushTerminals,{owner,operationHandle:push.operationHandle});
  }
}
function runStatePushSource(argv,repository) {
  const port=createStatePushChallengeAuthorityProducerPort({repository}),data=statePushPortBrands.get(port);
  const context=readSourceOwnedAuthorityContext({repository});
  if(context.status!=="bound") stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE","state-push-source-requester");
  if(!statePushPending(data)) {
    const prepared=port.prepareOperation({requesterHandle:context.requesterHandle,entry:"approve-push",input:{argv}});
    const reservation=withSessionAuthorityBoundary({repository},boundary=>reserveSessionAuthorityMember({boundary,producerPort:port,
      association:port.observeOperation(prepared.operationHandle).association,operationHandle:prepared.operationHandle}));
    port.executeOperation({operationHandle:prepared.operationHandle,memberHandle:reservation.memberHandle,expectedMemberRef:reservation.memberRef});
    return 1;
  }
  const validated=statePushValidateInput(data,"approve-push",{argv});
  const operationHandle=withSessionAuthorityBoundary({repository},boundary=>{
    const producer=inspectSourceOwnedSessionAuthorityProducerRecord({boundary,producerPort:port});
    const candidates=producer.record.members.map(index=>inspectSourceOwnedSessionAuthorityMemberRecord({boundary,producerPort:port,memberRef:index.memberRef}))
      .filter(item=>item.record.phase==="armed" && item.record.bindingSha256===statePushBinding(data,item.record.association,validated.tuple));
    if(candidates.length!==1) stateAuthorityFailure("SDC-AUTHORITY-HELD","state-push-current-member-ambiguous");
    const actual=candidates[0],recovered=port.recoverOperation({memberRef:actual.memberRef});
    const op=statePushOperation(data,recovered.operationHandle);op.argv=validated.argv;op.by=validated.by;
    const member=recoverSessionAuthorityMember({boundary,producerPort:port,operationHandle:recovered.operationHandle,expectedMemberRef:actual.memberRef});
    op.memberHandle=member.memberHandle;op.expectedMemberRef=member.memberRef;return recovered.operationHandle;
  });
  const operation=statePushOperation(data,operationHandle);
  statePushRun(data,operationHandle,operation.memberHandle,operation.expectedMemberRef,"confirmation");return 0;
}

// The opened port. It leaves this file only as the return value of an admitted open.
let stateAuthorityOwnerPort = null;
// The three functions of the facade that the moved code runs: its command source (a companion write and the push run), its advisory
// projection (a validated companion write) and its State writer (the write executor). The first admitted open registers them and nothing
// replaces them. No function hands them out: the two executors and the push run above call them and the open compares them.
let stateAuthorityOwnerCallbacks = null;

/** A typed refusal of the open: an Error named StateAuthorityOwnerError with a `code` and the fixed `reason` the owner slot gives that code. */
function ownerRefusal(code, reason, message = reason) {
  return Object.assign(new Error(message), { name: "StateAuthorityOwnerError", code, reason });
}

const OWNER_CALLBACK_NAMES = Object.freeze(["runStateSource", "syncNextActionDocs", "writeState"]);
/** The three functions of a plain object whose own keys are exactly the data properties `runStateSource`, `syncNextActionDocs` and `writeState`, or null. */
function ownerCallbacksOf(candidate) {
  try {
    if (candidate === null || typeof candidate !== "object") return null;
    const prototype = Object.getPrototypeOf(candidate);
    if ((prototype !== Object.prototype && prototype !== null) || Reflect.ownKeys(candidate).length !== OWNER_CALLBACK_NAMES.length) return null;
    const supplied = Object.fromEntries(OWNER_CALLBACK_NAMES.map((name) => [name, Object.getOwnPropertyDescriptor(candidate, name)?.value]));
    return OWNER_CALLBACK_NAMES.every((name) => typeof supplied[name] === "function") ? supplied : null;
  } catch {
    return null;
  }
}

/**
 * Opens the owner port for the holder of the owner key and for nobody else. Checked in this order: the shape of the second argument
 * (a plain object with exactly the three functions `runStateSource`, `syncNextActionDocs` and `writeState`), the key, set-once (the
 * same three functions get the same frozen object again, another function in any place is a conflict). Every refusal is typed.
 * `current` answers the cell. `install` assigns it: the facade's dispatcher installs a frame and puts back the one it found (the push
 * run stands in this file). `bindCalibrationWitness` and `dropCalibrationWitness` are the set and the delete around the validation step of a
 * calibration write. `mintCompanion` is the companion mint: a plan that carries `publishValidated` takes the guard of the validated
 * approve-plan write, any other plan the guards of a source entry. `ownedCompanion` answers the record of an owned handle, for the
 * facade's afk-project adapter.
 * `sealCompanion` records the bytes of one declared effect of the executing companion write. `install`, the two witness methods and
 * `sealCompanion` answer nothing. `mintWrite` is the write mint, for the facade's State writer alone. `runPushSource` runs the push
 * challenge of a waived approve-push and answers its exit code. The method list is closed at these nine.
 */
export function openStateAuthorityOwnerPort(key, callbacks) {
  const supplied = ownerCallbacksOf(callbacks);
  if (supplied === null) throw ownerRefusal("PS-AUTHORITY-OWNER-INVALID", "state-authority-owner-shape");
  if (!isStateAuthorityOwnerKey(key)) throw ownerRefusal("PS-AUTHORITY-OWNER-FOREIGN", "state-authority-owner-foreign-caller");
  if (stateAuthorityOwnerCallbacks === null) {
    stateAuthorityOwnerCallbacks = Object.freeze(supplied);
    stateAuthorityOwnerPort = Object.freeze({
      current() { return stateAuthorityInvocation; },
      install(frame) { stateAuthorityInvocation = frame; },
      bindCalibrationWitness(witness, fact) { validatedCalibrationSourceWitnesses.set(witness, fact); },
      dropCalibrationWitness(witness) { validatedCalibrationSourceWitnesses.delete(witness); },
      mintCompanion(frame, plan) { return mintStateCompanion(frame, plan); },
      ownedCompanion(handle) { return ownedStateCompanion(handle); },
      sealCompanion(scope, path, bytes) { sealStateCompanion(scope, path, bytes); },
      mintWrite(frame, entry, dir, state, expectedState, options) { return prepareStateAuthorityWrite(frame, entry, dir, state, expectedState, options); },
      runPushSource(argv, repository) { return runStatePushSource(argv, repository); },
    });
  } else if (OWNER_CALLBACK_NAMES.some((name) => supplied[name] !== stateAuthorityOwnerCallbacks[name])) {
    throw ownerRefusal("PS-AUTHORITY-OWNER-CONFLICT", "state-authority-owner-already-claimed");
  }
  return stateAuthorityOwnerPort;
}
