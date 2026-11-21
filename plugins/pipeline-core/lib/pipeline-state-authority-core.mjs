// SPDX-License-Identifier: SUL-1.0
// ADR-0108 (candidate 33, trust-anchor slices 2 and 4): the owner core of the state-authority write seam.
//
// What it holds: the invocation cell (the frame of the State command that is running, or null), the calibration witness map, the
// companion brand map with the companion write (its mint, its record reader, its seal, its observers and its executor), the four
// companion entry sets, the opened owner port and the two functions of the facade that the open registered. Each is a private binding
// of this file. No public function hands one out: the entry sets are read through predicates, a companion record reaches the holder
// of the owner port alone, and the registered functions are called here and returned by nothing. All of it moved here from
// scripts/pipeline-state.mjs (the facade) together with the functions that read it.
//
// Who writes them: the holder of the owner port. The port opens only for the owner key, which the leaf owner slot hands to the
// facade's one load-time claim. So the facade keeps the two assigners of the cell it had (its dispatcher and its push run), plans the
// effects of a companion write, and reaches the cell, the mint, the seal and its own companion record through the port instead of by
// name. The port is created at the first admitted open, never while this file loads, and its method list is closed: a method joins in
// the slice that moves the code behind it.
//
// Until slice 6 this file loads the registry and the continuity owner, which still load the facade: the three stand in one cycle, as
// the facade did with both before. That is safe while no module calls into the cycle, or reads a const or let of it, as it loads;
// every public name of this file is a function declaration.
//
// scripts/architecture-boundary-check.test.mjs pins the method list and the public surface (N1, N3, N5, N6) and reads this file as
// text, comments included: it publishes function declarations only and loads nothing above lib/.
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { isStateAuthorityOwnerKey } from "./pipeline-state-authority-owner-slot.mjs";
import { sha256Bytes } from "./pipeline-state-accepted-contract-core.mjs";
import { sha256CanonicalJson } from "./plan-spec-state-v2.mjs";
import { withSessionAuthorityBoundary } from "./session-authority-registry.mjs";
import { isOwnedOnboardingContinuityCompanionContextHandle, readSourceOwnedOnboardingContinuityCompanionContext } from "./onboarding-continuity.mjs";
import { inspectSignedDescriptorCustodyRepository } from "./worktree-lifecycle.mjs";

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
export function stateRepositoryDigest(repository) {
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

// The opened port. It leaves this file only as the return value of an admitted open.
let stateAuthorityOwnerPort = null;
// The two functions of the facade that a companion write runs: its command source and its advisory projection. The first admitted open
// registers them and nothing replaces them. No function hands them out: the executor above calls them and the open compares them.
let stateAuthorityOwnerCallbacks = null;

/** A typed refusal of the open: an Error named StateAuthorityOwnerError with a `code` and the fixed `reason` the owner slot gives that code. */
function ownerRefusal(code, reason) {
  return Object.assign(new Error(reason), { name: "StateAuthorityOwnerError", code, reason });
}

/** The two functions of a plain object whose own keys are exactly the data properties `runStateSource` and `syncNextActionDocs`, or null. */
function ownerCallbacksOf(candidate) {
  try {
    if (candidate === null || typeof candidate !== "object") return null;
    const prototype = Object.getPrototypeOf(candidate);
    if ((prototype !== Object.prototype && prototype !== null) || Reflect.ownKeys(candidate).length !== 2) return null;
    const runStateSource = Object.getOwnPropertyDescriptor(candidate, "runStateSource")?.value;
    const syncNextActionDocs = Object.getOwnPropertyDescriptor(candidate, "syncNextActionDocs")?.value;
    return typeof runStateSource === "function" && typeof syncNextActionDocs === "function" ? { runStateSource, syncNextActionDocs } : null;
  } catch {
    return null;
  }
}

/**
 * Opens the owner port for the holder of the owner key and for nobody else. Checked in this order: the shape of the second argument
 * (a plain object with exactly the two functions `runStateSource` and `syncNextActionDocs`), the key, set-once (the same two functions
 * get the same frozen object again, another function in either place is a conflict). Every refusal is typed.
 * `current` answers the cell. `install` assigns it: the facade's dispatcher and push run install a frame and put back the one they
 * found. `bindCalibrationWitness` and `dropCalibrationWitness` are the set and the delete around the validation step of a
 * calibration write. `mintCompanion` is the companion mint: a plan that carries `publishValidated` takes the guard of the validated
 * approve-plan write, any other plan the guards of a source entry. `ownedCompanion` answers the record of an owned handle, for the
 * facade's afk-project adapter.
 * `sealCompanion` records the bytes of one declared effect of the executing companion write. `install`, the two witness methods and
 * `sealCompanion` answer nothing.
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
    });
  } else if (supplied.runStateSource !== stateAuthorityOwnerCallbacks.runStateSource || supplied.syncNextActionDocs !== stateAuthorityOwnerCallbacks.syncNextActionDocs) {
    throw ownerRefusal("PS-AUTHORITY-OWNER-CONFLICT", "state-authority-owner-already-claimed");
  }
  return stateAuthorityOwnerPort;
}
