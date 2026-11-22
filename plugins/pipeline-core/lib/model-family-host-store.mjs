// SPDX-License-Identifier: SUL-1.0

import { fileURLToPath as authorityFileURLToPath } from "node:url";
import { authorityOwnerFailure, actualAuthorityRepository as authorityActualRepository, createDomainAuthorityOwner as authorityCreateDomainOwner, scanAuthorityDomain as authorityScanDomain, classifyAuthorityLifetime as authorityClassifyLifetime, readAuthoritySourceFile as authorityReadSource, createControlledDomainTransitionObservation, beginControlledDomainTransitionObservation, finishControlledDomainTransitionObservation, readControlledDomainTransitionObservation } from "./session-authority-domain-owner.mjs";
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";
import { verifyModelFamilyAuthority, verifyAggregateDesignModelFamilyAuthority, verifyModelFamilyPinDecision } from "./model-family-authority.mjs";
import { evaluateModelFamilySelection } from "./model-family-latest-selection.mjs";
import { FRESH_MS, LOCK, MARKER, MAX_BYTES, MAX_RECEIPTS, OID, RETRIES, ROUTERS, SHA, STATE, compareVersion, createFilesystemStore, deeplyFrozen, digest, driverContexts, fail, frozenClone, frozenHandles, invocationTuple, isFresh, mapPin, modelAuthorityOwners, modelAuthorityPorts, modelControlledDrivers, modelDiagnosticControllers, modelTerminalTokens, modelWriteDiagnostics, own, receiptDigest, resolverAssignment, snapshotNativeRequest, strictObject, validAssignment, validInvocationReceipt, validKey, validTime, validateState } from "./model-family-host-store-core.mjs";

export { consumeModelFamilyHostDriverContext } from "./model-family-host-store-core.mjs";

function verifiedAuthority(inputs) {
  if (strictObject(inputs, ["kind", "handle", "predecessor"]) && inputs.kind === "aggregate-design") {
    const result = verifyAggregateDesignModelFamilyAuthority({ handle: inputs.handle, predecessor: inputs.predecessor });
    return result.ok ? { value: result.value, trustAnchors: result.trustAnchors } : fail(result.code);
  }
  if (!strictObject(inputs, ["bundle", "routeSource", "trustAnchors", "predecessor"])
    || !Array.isArray(inputs.trustAnchors) || inputs.trustAnchors.length === 0) return fail("MODEL-FAMILY-AUTHORITY-SOURCE");
  const result = verifyModelFamilyAuthority({ bundle: inputs.bundle, routeSource: inputs.routeSource,
    trustAnchors: inputs.trustAnchors, predecessor: inputs.predecessor });
  return result.ok ? { value: result.value, trustAnchors: inputs.trustAnchors } : fail(result.code);
}

function verifyPins(pinInputs, authority, trustAnchors, assignment) {
  if (!Array.isArray(pinInputs) || pinInputs.length > 256) return fail("MODEL-FAMILY-PIN-SOURCE");
  const chains = new Map();
  for (const decision of pinInputs) {
    const s = decision?.subject;
    if (!s || !ROUTERS.has(s.runner) || !Array.isArray(s.taskRoutes)) return fail("MODEL-FAMILY-PIN-SOURCE");
    const scope = JSON.stringify([s.runner, s.familyId, s.role, s.effort, [...s.taskRoutes].sort()]);
    const previousDecision = chains.get(scope) ?? null;
    const result = verifyModelFamilyPinDecision({ decision, authority, previousDecision, trustAnchors });
    if (!result.ok) return fail(result.code);
    chains.set(scope, result.value);
  }
  const matches = [...chains.values()].filter((pin) => {
    const s = pin.decision.subject;
    return s.runner === assignment.runner && s.familyId === assignment.familyId && s.role === assignment.role
      && s.effort === assignment.effort && s.taskRoutes.includes(assignment.taskRoute);
  });
  if (matches.length > 1) return fail("MODEL-FAMILY-PIN-AMBIGUOUS");
  return { ok: true, pin: matches[0] ?? null };
}

function pinStateRecord(pin, authoritySha256) {
  if (!pin) return null;
  const s = pin.decision.subject;
  return { scopeSha256: digest({ authoritySha256, runner: s.runner, familyId: s.familyId,
    role: s.role, effort: s.effort, taskRoutes: [...s.taskRoutes].sort() }),
    decisionSha256: pin.decisionSha256, revision: s.revision, state: pin.state,
    runner: s.runner, familyId: s.familyId, role: s.role, effort: s.effort,
    taskRoutes: [...s.taskRoutes].sort(), modelId: s.decision === "pin" ? s.modelId : null };
}

/**
 * `trustedSources` is wired only by a future host integration. Its callbacks
 * must read current local policy/proofs and provide an S2 discovery host plus
 * its opaque discovery handle on every call. Selection context is a separate
 * trusted-code port output; caller JSON is never promoted to discovery. The
 * readCurrentCandidate port independently reads the candidate currently being
 * prepared, never a dispatch claim or the older proof's approval candidate.
 * optional readSuccessorAuthorityInputs({predecessorAuthoritySha256}) port
 * returns only {bundle,routeSource,trustAnchors}; this controller supplies the
 * branded predecessor to S1 and repeats the read and verification under lock.
 */
export function createModelFamilyHostController({ rootDir, trustedSources, clock = () => Date.now(), authorityLifecycle = null } = {}) {
  const required = ["readAuthorityInputs", "readPinInputs", "readFreshDiscovery", "readCurrentCandidate", "launchDriver"];
  if (typeof rootDir !== "string" || !rootDir.startsWith("/") || !trustedSources
    || required.some((name) => typeof trustedSources[name] !== "function") || typeof clock !== "function") {
    throw new TypeError("trusted family host source boundary is incomplete");
  }
  const diagnosticScope = { active: null };
  let controller;
  const store = createFilesystemStore(rootDir, diagnosticScope);
  const nativeAdmissions = new Map();
  const nativeCapabilities = new WeakMap();

  function loadAuthority() {
    let input;
    try { input = trustedSources.readAuthorityInputs(); } catch { return fail("MODEL-FAMILY-AUTHORITY-SOURCE"); }
    return verifiedAuthority(input);
  }

  function loadSuccessorAuthority(predecessor) {
    let input;
    try { input = trustedSources.readSuccessorAuthorityInputs({
      predecessorAuthoritySha256: predecessor.authoritySha256 }); }
    catch { return fail("MODEL-FAMILY-SUCCESSOR-SOURCE"); }
    if (strictObject(input, ["kind", "handle"]) && input.kind === "aggregate-design") {
      return verifiedAuthority({ ...input, predecessor });
    }
    if (!strictObject(input, ["bundle", "routeSource", "trustAnchors"]) || !Array.isArray(input.trustAnchors)
      || input.trustAnchors.length === 0) return fail("MODEL-FAMILY-SUCCESSOR-SOURCE");
    const verified = verifyModelFamilyAuthority({ ...input, predecessor });
    return verified.ok ? { value: verified.value, trustAnchors: input.trustAnchors } : fail(verified.code);
  }

  function loadPin(authority, trustAnchors, assignment) {
    let raw;
    try { raw = trustedSources.readPinInputs(authority.authoritySha256, structuredClone(assignment)); }
    catch { return fail("MODEL-FAMILY-PIN-SOURCE"); }
    return verifyPins(raw, authority, trustAnchors, assignment);
  }

  function loadCurrentCandidate(key, assignment) {
    let candidate;
    try { candidate = trustedSources.readCurrentCandidate({ key: structuredClone(key), assignment: structuredClone(assignment) }); }
    catch { return fail("MODEL-FAMILY-CANDIDATE-SOURCE"); }
    if (!strictObject(candidate, ["candidateCommit", "candidateTree"])
      || !OID.test(candidate.candidateCommit ?? "") || !OID.test(candidate.candidateTree ?? "")
      || candidate.candidateCommit === candidate.candidateTree) return fail("MODEL-FAMILY-CANDIDATE-SHAPE");
    return { ok: true, value: Object.freeze({ candidateCommit: candidate.candidateCommit, candidateTree: candidate.candidateTree }) };
  }

  function loadPreparation(authority, assignment, key) {
    let prepared;
    try { prepared = trustedSources.readFreshDiscovery({ authoritySha256: authority.authoritySha256,
      assignment: structuredClone(assignment), key: structuredClone(key) }); }
    catch { return fail("MODEL-FAMILY-PREPARATION-SOURCE"); }
    if (!strictObject(prepared, ["discoveryHost", "discoveryHandle", "context"])
      || !prepared.discoveryHost || typeof prepared.discoveryHost.readDiscovery !== "function") {
      return fail("MODEL-FAMILY-PREPARATION-SOURCE");
    }
    let read;
    try { read = prepared.discoveryHost.readDiscovery(prepared.discoveryHandle); }
    catch { return fail("MODEL-FAMILY-PREPARATION-SOURCE"); }
    if (!strictObject(read, ["ok", "code", "value"]) || read.ok !== true
      || !deeplyFrozen(read.value) || read.value?.schema !== "pipeline.model-family-discovery.v1") {
      return fail("MODEL-FAMILY-DISCOVERY-HANDLE-REQUIRED");
    }
    const discovery = read.value;
    if (discovery.runner !== key.runner || discovery.installationBindingSha256 !== key.installationBindingSha256
      || discovery.accountBindingSha256 !== key.accountBindingSha256 || !validTime(discovery.observedAt)) {
      return fail("MODEL-FAMILY-DISCOVERY-CONTEXT-MISMATCH");
    }
    return { ok: true, value: { discovery, context: prepared.context, observedAt: discovery.observedAt } };
  }

  function prepareOnce({ key, assignment } = {}) {
    if (!validKey(key)) return fail("MODEL-FAMILY-INVOCATION-KEY");
    const heldState = store.readState();
    if (!heldState.ok) return heldState;
    const indexed = heldState.invocationEntries.find((item) => invocationTuple(item.key) === invocationTuple(key));
    if (indexed) {
      const held = indexed.receipt;
      const handle = frozenClone({ key: indexed.key, assignment: { runner: held.runner, taskRoute: held.taskRoute,
        role: held.role, effort: held.effort, familyId: held.familyId }, receipt: held,
        activation: heldState.activation, issuedAt: held.createdAt });
      frozenHandles.add(handle);
      return { ok: true, code: "MODEL-FAMILY-REPLAY", value: handle };
    }
    const loaded = loadAuthority();
    if (!loaded?.value?.authoritySha256) return loaded;
    const authority = loaded.value;
    if (!validAssignment(assignment, authority)) return fail("MODEL-FAMILY-ASSIGNMENT");
    const stateResult = heldState;
    const state = stateResult.state;
    if (state.authoritySha256 !== authority.authoritySha256) return fail("MODEL-FAMILY-AUTHORITY-SUPERSEDED");
    const candidate = loadCurrentCandidate(key, assignment);
    if (!candidate.ok) return candidate;
    const pin = loadPin(authority, loaded.trustAnchors, assignment);
    if (!pin.ok) return pin;
    const prep = loadPreparation(authority, assignment, key);
    if (!prep.ok) return prep;
    const mark = state.watermarks.find((w) => w.runner === key.runner
      && w.installationBindingSha256 === key.installationBindingSha256
      && w.accountBindingSha256 === key.accountBindingSha256 && w.familyId === assignment.familyId) ?? null;
    const pinSelection = mapPin(pin.pin, assignment);
    if (pin.pin?.state === "pinned" && !pinSelection) return fail("MODEL-FAMILY-PIN-SCOPE");
    const normalizedAssignment = resolverAssignment(authority, assignment);
    if (!normalizedAssignment) return fail("MODEL-FAMILY-ASSIGNMENT");
    const evaluated = evaluateModelFamilySelection({ assignment: normalizedAssignment,
      discovery: prep.value.discovery, watermark: mark ? { runner: key.runner,
        installationBindingSha256: key.installationBindingSha256, accountBindingSha256: key.accountBindingSha256,
        familyId: assignment.familyId, version: mark.version, admittedReceiptSha256: mark.admittedReceiptSha256 } : null,
      pinSelection, context: prep.value.context, now: new Date(clock()).toISOString() });
    if (!evaluated.ok) return fail(evaluated.code, evaluated.retryable);
    if (!isFresh(evaluated.value, clock())) return fail("MODEL-FAMILY-PREPARATION-STALE", true);
    const pinnedSha = pin.pin?.decisionSha256 ?? null;
    const recheck = () => {
      const latestAuthority = loadAuthority();
      if (!latestAuthority?.value?.authoritySha256) return latestAuthority;
      if (latestAuthority.value.authoritySha256 !== authority.authoritySha256) return fail("MODEL-FAMILY-AUTHORITY-SUPERSEDED");
      const latestState = store.readState();
      if (!latestState.ok) return latestState;
      if (latestState.state.generation !== state.generation) return fail("CONCURRENT_RESELECTION_REQUIRED", true);
      const latestPin = loadPin(latestAuthority.value, latestAuthority.trustAnchors, assignment);
      if (!latestPin.ok) return latestPin;
      if ((latestPin.pin?.decisionSha256 ?? null) !== pinnedSha) return fail("MODEL-FAMILY-PIN-SUPERSEDED", true);
      const latestPrep = loadPreparation(latestAuthority.value, assignment, key);
      if (!latestPrep.ok) return latestPrep;
      const latestMark = latestState.state.watermarks.find((w) => w.runner === key.runner
        && w.installationBindingSha256 === key.installationBindingSha256
        && w.accountBindingSha256 === key.accountBindingSha256 && w.familyId === assignment.familyId) ?? null;
      const latestPinSelection = mapPin(latestPin.pin, assignment);
      if (latestPin.pin?.state === "pinned" && !latestPinSelection) return fail("MODEL-FAMILY-PIN-SCOPE");
      const latestAssignment = resolverAssignment(latestAuthority.value, assignment);
      if (!latestAssignment) return fail("MODEL-FAMILY-ASSIGNMENT");
      const latestProposal = evaluateModelFamilySelection({ assignment: latestAssignment,
        discovery: latestPrep.value.discovery, watermark: latestMark ? { runner: key.runner,
          installationBindingSha256: key.installationBindingSha256, accountBindingSha256: key.accountBindingSha256,
          familyId: assignment.familyId, version: latestMark.version, admittedReceiptSha256: latestMark.admittedReceiptSha256 } : null,
        pinSelection: latestPinSelection, context: latestPrep.value.context, now: new Date(clock()).toISOString() });
      if (!latestProposal.ok) return fail(latestProposal.code, latestProposal.retryable);
      if (!isFresh(latestProposal.value, clock())) return fail("MODEL-FAMILY-PREPARATION-STALE", true);
      const latestCandidate = loadCurrentCandidate(key, assignment);
      if (!latestCandidate.ok) return latestCandidate;
      if (latestCandidate.value.candidateCommit !== candidate.value.candidateCommit
        || latestCandidate.value.candidateTree !== candidate.value.candidateTree) {
        return fail("MODEL-FAMILY-CANDIDATE-SUPERSEDED", true);
      }
      return { ok: true, authority: latestAuthority.value, proposal: latestProposal.value,
        candidate: latestCandidate.value,
        pinState: pinStateRecord(latestPin.pin, latestAuthority.value.authoritySha256),
        now: new Date(clock()).toISOString() };
    };
    const committed = store.commit({ expectedGeneration: state.generation, authority, assignment, key,
      proposal: evaluated.value, now: new Date(clock()).toISOString(), recheck });
    if (!committed.ok) return committed;
    const handle = frozenClone({ key, assignment: structuredClone(assignment), receipt: committed.receipt,
      activation: stateResult.activation, issuedAt: new Date(clock()).toISOString() });
    frozenHandles.add(handle);
    return { ok: true, code: committed.code, value: handle };
  }

  function prepare(input = {}) {
    if (!validKey(input.key)) return fail("MODEL-FAMILY-INVOCATION-KEY");
    const heldState = store.readState();
    if (!heldState.ok) return heldState;
    const indexed = heldState.invocationEntries.find((item) => invocationTuple(item.key) === invocationTuple(input.key));
    if (indexed) {
      const held = indexed.receipt;
      const handle = frozenClone({ key: indexed.key, assignment: { runner: held.runner, taskRoute: held.taskRoute,
        role: held.role, effort: held.effort, familyId: held.familyId }, receipt: held,
        activation: heldState.activation, issuedAt: held.createdAt });
      frozenHandles.add(handle);
      return { ok: true, code: "MODEL-FAMILY-REPLAY", value: handle };
    }
    let result;
    for (let reselection = 0; reselection <= RETRIES; reselection += 1) {
      result = prepareOnce(input);
      if (result?.code !== "CONCURRENT_RESELECTION_REQUIRED") return result;
      if (reselection < RETRIES) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5 * (reselection + 1));
    }
    return fail("CONCURRENT_RESELECTION_REQUIRED", true);
  }

  function transitionAuthority() {
    if (typeof trustedSources.readSuccessorAuthorityInputs !== "function") {
      return fail("MODEL-FAMILY-SUCCESSOR-SOURCE-UNAVAILABLE");
    }
    for (let retry = 0; retry <= RETRIES; retry += 1) {
      const state = store.readState();
      if (!state.ok) return state;
      const current = loadAuthority();
      if (!current?.value?.authoritySha256) return current;
      if (current.value.authoritySha256 !== state.state.authoritySha256) {
        return fail("MODEL-FAMILY-AUTHORITY-SOURCE-SUPERSEDED");
      }
      const successor = loadSuccessorAuthority(current.value);
      if (!successor?.value?.authoritySha256) return successor;
      if (successor.value.authoritySha256 === current.value.authoritySha256
        || successor.value.authority.subject.predecessorAuthoritySha256 !== current.value.authoritySha256) {
        return fail("MODEL-FAMILY-AUTHORITY-PREDECESSOR");
      }
      const recheck = () => {
        const latestCurrent = loadAuthority();
        if (!latestCurrent?.value?.authoritySha256) return latestCurrent;
        if (latestCurrent.value.authoritySha256 !== state.state.authoritySha256) {
          return fail("MODEL-FAMILY-AUTHORITY-SOURCE-SUPERSEDED");
        }
        const latestSuccessor = loadSuccessorAuthority(latestCurrent.value);
        if (!latestSuccessor?.value?.authoritySha256) return latestSuccessor;
        if (latestSuccessor.value.authoritySha256 !== successor.value.authoritySha256) {
          return fail("MODEL-FAMILY-SUCCESSOR-SOURCE-RACED", true);
        }
        return { ok: true, predecessor: latestCurrent.value, successor: latestSuccessor.value };
      };
      const committed = store.transitionAuthority({ expectedGeneration: state.state.generation,
        expectedAuthoritySha256: state.state.authoritySha256, successorAuthority: successor.value, recheck });
      if (committed.code === "CONCURRENT_RESELECTION_REQUIRED" && retry < RETRIES) {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5 * (retry + 1));
        continue;
      }
      return committed;
    }
    return fail("CONCURRENT_RESELECTION_REQUIRED", true);
  }

  function prelaunch({ invocation, packetBindingSha256 } = {}) {
    if (!invocation || !frozenHandles.has(invocation) || !SHA.test(packetBindingSha256 ?? "")
      || packetBindingSha256 !== invocation.receipt.packetBindingSha256) return fail("MODEL-FAMILY-PRELAUNCH-BINDING");
    const now = clock();
    const receipt = invocation.receipt;
    if (!isFresh(receipt, now) || now >= Date.parse(receipt.expiresAt)) return fail("MODEL-FAMILY-PREPARATION-STALE", true);
    const candidate = loadCurrentCandidate(invocation.key, invocation.assignment);
    if (!candidate.ok) return candidate;
    if (candidate.value.candidateCommit !== receipt.candidateCommit || candidate.value.candidateTree !== receipt.candidateTree) {
      return fail("MODEL-FAMILY-CANDIDATE-SUPERSEDED", true);
    }
    const loaded = loadAuthority();
    if (!loaded?.value?.authoritySha256 || loaded.value.authoritySha256 !== receipt.authoritySha256) return fail("MODEL-FAMILY-AUTHORITY-SUPERSEDED");
    const authority = loaded.value;
    const state = store.readState();
    if (!state.ok || state.state.authoritySha256 !== receipt.authoritySha256
      || !state.state.invocationIndex.some((entry) => entry.receiptSha256 === receipt.receiptSha256
        && invocationTuple(entry) === invocationTuple(invocation.key))) return fail("MODEL-FAMILY-STATE-SUPERSEDED", true);
    const pin = loadPin(authority, loaded.trustAnchors, invocation.assignment);
    if (!pin.ok) return pin;
    const prep = loadPreparation(authority, invocation.assignment, invocation.key);
    if (!prep.ok) return prep;
    const mark = state.state.watermarks.find((m) => m.runner === invocation.key.runner
      && m.installationBindingSha256 === invocation.key.installationBindingSha256
      && m.accountBindingSha256 === invocation.key.accountBindingSha256
      && m.familyId === invocation.assignment.familyId) ?? null;
    const normalizedAssignment = resolverAssignment(authority, invocation.assignment);
    if (!normalizedAssignment) return fail("MODEL-FAMILY-ASSIGNMENT");
    const latest = evaluateModelFamilySelection({ assignment: normalizedAssignment, discovery: prep.value.discovery, watermark: mark ? {
      runner: invocation.key.runner, installationBindingSha256: invocation.key.installationBindingSha256,
      accountBindingSha256: invocation.key.accountBindingSha256, familyId: invocation.assignment.familyId,
      version: mark.version, admittedReceiptSha256: mark.admittedReceiptSha256,
    } : null, pinSelection: mapPin(pin.pin, invocation.assignment), context: prep.value.context,
    now: new Date(clock()).toISOString() });
    if (!latest.ok || latest.value.selectedModelId !== receipt.selectedModelId
      || latest.value.discoverySha256 !== receipt.discoverySha256
      || latest.value.pinDecisionSha256 !== receipt.pinDecisionSha256
      || latest.value.releaseId !== receipt.releaseId
      || compareVersion(latest.value.version, receipt.version) !== 0
      || !isFresh(latest.value, clock())) return fail("MODEL-FAMILY-PRELAUNCH-SUPERSEDED", true);
    const attempt = frozenClone({ schema: "pipeline.model-family-prelaunch-token.v1",
      receiptSha256: receipt.receiptSha256, packetBindingSha256, selectedModelId: receipt.selectedModelId,
      expiresAt: receipt.expiresAt });
    frozenHandles.add(attempt);
    return { ok: true, code: "MODEL-FAMILY-PRELAUNCH-READY", value: attempt };
  }

  async function admitNativeRequestUnregistered({ invocation, request } = {}) {
    if (!invocation || !frozenHandles.has(invocation)) return fail("MODEL-FAMILY-PRELAUNCH-BINDING");
    if (typeof trustedSources.admitNativeRequest !== "function") return fail("MODEL-FAMILY-NATIVE-PORT-UNQUALIFIED");
    let snapshot;
    try { snapshot = snapshotNativeRequest(request); }
    catch { return fail("MODEL-FAMILY-NATIVE-REQUEST-INVALID"); }
    const receiptSha256 = invocation.receipt.receiptSha256;
    if (nativeAdmissions.has(receiptSha256)) return fail("MODEL-FAMILY-NATIVE-CAPABILITY-CONSUMED");
    const admission = { status: "pending" };
    nativeAdmissions.set(receiptSha256, admission);
    let admitted;
    try {
      admitted = await trustedSources.admitNativeRequest({ rootDir,
        invocation: frozenClone(invocation.receipt), key: frozenClone(invocation.key),
        assignment: frozenClone(invocation.assignment), request: snapshot });
    } catch { nativeAdmissions.delete(receiptSha256); return fail("MODEL-FAMILY-NATIVE-REQUEST-REFUSED"); }
    if (!admitted || admitted.ok !== true || Object.keys(admitted).some((key) => !["ok", "code"].includes(key))) {
      nativeAdmissions.delete(receiptSha256);
      return fail(admitted?.code === "MODEL-FAMILY-NATIVE-PORT-UNQUALIFIED"
        ? admitted.code : "MODEL-FAMILY-NATIVE-REQUEST-REFUSED");
    }
    const capability = Object.freeze(Object.create(null));
    admission.status = "issued";
    nativeCapabilities.set(capability, { invocation, request: snapshot, admission });
    return { ok: true, code: "MODEL-FAMILY-NATIVE-CAPABILITY", value: capability };
  }

  function launchResult(result) {
    if (!result || typeof result !== "object" || Array.isArray(result)) return fail("MODEL-FAMILY-LAUNCH-FAILED");
    const keys = Object.keys(result).sort();
    if (result.ok === true && keys.every((key) => ["ok", "code", "value"].includes(key))
      && (result.code === undefined || result.code === "MAIN_PRELAUNCH_OBSERVED")) {
      return { ok: true, code: result.code ?? "MODEL-FAMILY-LAUNCH-RETURNED", value: result.value ?? null };
    }
    const mainRefusals = ["MAIN_PRELAUNCH_UNQUALIFIED", "MAIN_PRELAUNCH_CONTEXT_REQUIRED",
      "MAIN_PRELAUNCH_REQUEST_REFUSED", "MAIN_PRELAUNCH_CONFIGURATION_REFUSED",
      "MAIN_PRELAUNCH_CONFIGURATION_MISMATCH", "MAIN_PRELAUNCH_LAUNCH_FAILED",
      "MAIN_PRELAUNCH_RECHECK_REFUSED", "MAIN_PRELAUNCH_IDENTITY_UNAVAILABLE",
      "MAIN_PRELAUNCH_IDENTITY_MISMATCH"];
    if (result.ok === false && ["MODEL-FAMILY-NATIVE-PORT-UNQUALIFIED", ...mainRefusals].includes(result.code)
      && keys.every((key) => key === "ok" || key === "code" || key === "retryable")
      && (result.retryable === undefined || typeof result.retryable === "boolean")) {
      return fail(result.code, result.retryable === true);
    }
    return fail("MODEL-FAMILY-LAUNCH-FAILED");
  }

  function launchUnregistered({ invocation, packetBindingSha256, nativeRequestCapability } = {}) {
    const native = nativeRequestCapability === undefined ? null : nativeCapabilities.get(nativeRequestCapability);
    if (nativeRequestCapability !== undefined && (!native || native.invocation !== invocation
      || native.admission.status !== "issued")) return fail("MODEL-FAMILY-NATIVE-CAPABILITY-REQUIRED");
    const checked = prelaunch({ invocation, packetBindingSha256 });
    if (!checked.ok) return checked;
    const candidate = loadCurrentCandidate(invocation.key, invocation.assignment);
    if (!candidate.ok) return candidate;
    if (candidate.value.candidateCommit !== invocation.receipt.candidateCommit
      || candidate.value.candidateTree !== invocation.receipt.candidateTree) {
      return fail("MODEL-FAMILY-CANDIDATE-SUPERSEDED", true);
    }
    if (native) native.admission.status = "consumed";
    let driverContext;
    if (native) {
      driverContext = Object.freeze(Object.create(null));
      let revalidationState = "ready";
      const revalidate = () => {
        if (revalidationState !== "ready") return fail("MODEL-FAMILY-RECHECK-CONSUMED");
        revalidationState = "consumed";
        const latest = prelaunch({ invocation, packetBindingSha256 });
        if (!latest.ok) return latest;
        const current = loadCurrentCandidate(invocation.key, invocation.assignment);
        if (!current.ok) return current;
        if (current.value.candidateCommit !== invocation.receipt.candidateCommit
          || current.value.candidateTree !== invocation.receipt.candidateTree) {
          return fail("MODEL-FAMILY-CANDIDATE-SUPERSEDED", true);
        }
        return { ok: true, code: "MODEL-FAMILY-PRELAUNCH-REVALIDATED", value: latest.value };
      };
      driverContexts.set(driverContext, { rootDir, invocation, prelaunchToken: checked.value,
        nativeRequest: native.request, revalidate, consumed: false });
    }
    let result;
    const callDriver = () => trustedSources.launchDriver({ invocation: invocation.receipt,
      prelaunchToken: checked.value, ...(native ? { nativeRequest: native.request, driverContext } : {}) });
    try {
      // K147: a native driver spawns a managed host whose journal registers its own producer member in the session-authority
      // registry. The BEGIN ticket (D113) binds only the synchronous prefix of this effect and compares a whole-registry
      // snapshot afterwards, so that nested registration must not run inside the prefix: the driver is entered one microtask
      // later, after the ticket closed, and registers under its own boundary (the lock is not held across the await).
      // A synchronous driver keeps its synchronous result (legacy callers); an async native driver already returns a promise.
      result = native && trustedSources.launchDriver?.constructor?.name === "AsyncFunction"
        ? Promise.resolve().then(callDriver) : callDriver();
    } catch { return fail("MODEL-FAMILY-LAUNCH-FAILED"); }
    try {
      if (result !== null && (typeof result === "object" || typeof result === "function")
        && typeof result.then === "function") {
        return Promise.resolve(result).then(launchResult, () => fail("MODEL-FAMILY-LAUNCH-FAILED"))
          .catch(() => fail("MODEL-FAMILY-LAUNCH-FAILED"));
      }
      return launchResult(result);
    } catch { return fail("MODEL-FAMILY-LAUNCH-FAILED"); }
  }

  const modelLaunched = new WeakMap();
  const ownedLifetime = (identity, operation) => {
    if (!authorityLifecycle || !isModelAuthorityLifecycleOwned(authorityLifecycle,rootDir)) return fail('MODEL-FAMILY-AUTHORITY-UNAVAILABLE');
    return authorityLifecycle.run(identity, operation);
  };
  const admitNativeRequest = (input) => {
    // E33: a missing native admission port is refused here, synchronously, BEFORE the authority lifecycle is entered.
    // admitNativeRequestUnregistered is async, so even its early refusal is a thenable, which the lifecycle treats as a
    // retained domain transition and leaves session-authority/registry.lock behind. The frozen-handle check keeps its
    // place ahead of the port check, as in the admission body; the in-body checks stay. The present-port path is unchanged.
    if (typeof trustedSources.admitNativeRequest !== 'function') {
      if (!input?.invocation || !frozenHandles.has(input.invocation)) return fail('MODEL-FAMILY-PRELAUNCH-BINDING');
      return fail('MODEL-FAMILY-NATIVE-PORT-UNQUALIFIED');
    }
    return ownedLifetime({receiptSha256:input?.invocation?.receipt?.receiptSha256??null,kind:'native-admission'},()=>admitNativeRequestUnregistered(input));
  };
  const launch = (input) => {if(modelLaunched.get(input?.invocation)?.closed)return fail('MODEL-FAMILY-OWNER-CONTEXT-CLOSED');return ownedLifetime({receiptSha256:input?.invocation?.receipt?.receiptSha256??null,kind:'launch'},()=>{
    const handle=authorityLifecycle.currentHandle(), result=launchUnregistered(input);
    const remember=value=>{if(input?.invocation&&frozenHandles.has(input.invocation))modelLaunched.set(input.invocation,{handle,returned:value?.ok===true,native:input.nativeRequestCapability!==undefined,closed:false});return value;};
    return result&&typeof result.then==='function'?Promise.resolve(result).then(remember):remember(result);
  });};
  function disposeInvocation({invocation}={}) {
    const held=modelLaunched.get(invocation);
    if(!held||held.closed||!held.returned||held.native||nativeAdmissions.has(invocation?.receipt?.receiptSha256))return {...fail('MODEL-FAMILY-OWNER-CONTEXT-HELD'),status:'held'};
    const token=modelMethodTerminalToken(invocation,authorityLifecycle.repository,trustedSources.launchDriver);
    if(!token)return {...fail('MODEL-FAMILY-OWNER-CONTEXT-HELD'),status:'held'};
    const proof=modelMethodTerminalRead(token,{receiptSha256:invocation.receipt.receiptSha256});
    if(!proof||!authorityLifecycle.terminal(held.handle,token))return {...fail('MODEL-FAMILY-OWNER-CONTEXT-HELD'),status:'held'};
    held.closed=true;modelControlledDrivers.get(trustedSources.launchDriver).returned.delete(invocation.receipt.receiptSha256);
    return {ok:true,status:'closed',code:'MODEL-FAMILY-INVOCATION-CLOSED',receiptSha256:invocation.receipt.receiptSha256,assurance:'controlled-unit-method',sourceRefs:proof.sourceFacts};
  }
  function prepareControlledWriteDiagnostic(input = {}) {
    if (!own(input, ["key", "assignment", "diagnosticHandle"]) || !validKey(input.key)) {
      return fail("MODEL-FAMILY-WRITE-DIAGNOSTIC-REQUIRED");
    }
    const held = modelWriteDiagnostics.get(input.diagnosticHandle);
    if (!held || held.controller !== controller || held.scope !== diagnosticScope || held.used
      || held.launchDriver !== trustedSources.launchDriver || !modelControlledDrivers.has(held.launchDriver)
      || !isModelAuthorityLifecycleOwned(authorityLifecycle, rootDir)
      || digest(authorityActualRepository(authorityLifecycle.repository)) !== held.repositorySha256) {
      return fail("MODEL-FAMILY-WRITE-DIAGNOSTIC-REQUIRED");
    }
    held.used = true;
    return ownedLifetime({ kind: 'prepare' }, () => {
      if (diagnosticScope.active !== null) return fail("MODEL-FAMILY-WRITE-DIAGNOSTIC-REQUIRED");
      diagnosticScope.active = input.diagnosticHandle;
      try { return prepare({ key: input.key, assignment: input.assignment }); }
      finally { diagnosticScope.active = null; }
    });
  }
  function prepareControlledTransitionObservation(input={}) {
    if(!own(input,["key","assignment","diagnosticHandle"])||!validKey(input.key))return fail('MODEL-FAMILY-TRANSITION-DIAGNOSTIC-REQUIRED');
    const held=modelTransitionObservations.get(input.diagnosticHandle);
    if(!held||held.used||held.controller!==controller||held.driver!==trustedSources.launchDriver||held.lifecycle!==authorityLifecycle||!modelControlledDrivers.has(held.driver)||diagnosticScope.active!==null)return fail('MODEL-FAMILY-TRANSITION-DIAGNOSTIC-REQUIRED');
    held.used=true;
    try{beginControlledDomainTransitionObservation(held.domainHandle);}catch{return fail('MODEL-FAMILY-TRANSITION-DIAGNOSTIC-REQUIRED');}
    let result;
    try{result=ownedLifetime({kind:'prepare'},()=>prepare({key:input.key,assignment:input.assignment}));return result;}
    finally{finishControlledDomainTransitionObservation(held.domainHandle,result);}
  }
  controller = Object.freeze({ activate() { return ownedLifetime({kind:'activation'},()=>{const loaded=loadAuthority();return loaded?.value?.authoritySha256?store.activate(loaded.value):loaded;}); },
    transitionAuthority:(input)=>ownedLifetime({kind:'transition'},()=>transitionAuthority(input)),
    prepare:(input)=>ownedLifetime({kind:'prepare'},()=>prepare(input)), prepareControlledWriteDiagnostic, prepareControlledTransitionObservation,
    prelaunch, admitNativeRequest, launch, disposeInvocation, readState:store.readState });
  modelDiagnosticControllers.set(controller, { scope: diagnosticScope, rootDir,
    authorityLifecycle, launchDriver: trustedSources.launchDriver });
  return controller;
}

/** Offline held-receipt read: reads exactly one already-indexed invocation. */
export function readHeldModelFamilyInvocation({ rootDir, key } = {}) {
  if (!validKey(key)) return fail("MODEL-FAMILY-INVOCATION-KEY");
  try {
    const store = createFilesystemStore(rootDir);
    const state = store.readState();
    if (!state.ok) return state;
    const held = state.invocationEntries.find((entry) => invocationTuple(entry.key) === invocationTuple(key))?.receipt;
    return held ? { ok: true, code: "MODEL-FAMILY-HELD-RECEIPT", value: frozenClone(held) }
      : fail("MODEL-FAMILY-RECEIPT-UNAVAILABLE");
  } catch { return fail("MODEL-FAMILY-STORE-UNAVAILABLE"); }
}

/** Test-only fixture store seam is intentionally not exported. */
export const MODEL_FAMILY_HOST_STORE_LIMITS = Object.freeze({ freshMs: FRESH_MS, casRetries: RETRIES,
  maxBytes: MAX_BYTES, maxReceipts: MAX_RECEIPTS });

/** A bounded unit-method driver owns its completion. This never launches a host. */
export function createControlledModelFamilyHostDriver(){
  const returned=new Map();
  const launchDriver=({invocation,nativeRequest,driverContext}={})=>{if(nativeRequest!==undefined||driverContext!==undefined||!validInvocationReceipt(invocation)||!receiptDigest(invocation))return fail('MODEL-FAMILY-NATIVE-PORT-UNQUALIFIED');const key=invocation.receiptSha256;if(returned.has(key))return fail('MODEL-FAMILY-CONTROLLED-REPLAY');returned.set(key,digest(invocation));return {ok:true,code:'MAIN_PRELAUNCH_OBSERVED',value:null};};
  modelControlledDrivers.set(launchDriver,{returned});return Object.freeze({launchDriver,assurance:'controlled-unit-method'});
}

function modelMethodTerminalToken(invocation,repository,launchDriver){
  if(!invocation||!frozenHandles.has(invocation))return null;
  const driver=modelControlledDrivers.get(launchDriver);if(!driver||driver.returned.get(invocation.receipt.receiptSha256)!==digest(invocation.receipt))return null;
  const token=Object.freeze({});modelTerminalTokens.set(token,{invocation,repository,launchDriver});return token;
}

function modelMethodTerminalRead(token,identity){
  const held=modelTerminalTokens.get(token);if(!held||!frozenHandles.has(held.invocation)||!validKey(held.invocation.key)||identity?.receiptSha256!==held.invocation.receipt.receiptSha256)return null;
  const driver=modelControlledDrivers.get(held.launchDriver);if(!driver||driver.returned.get(identity.receiptSha256)!==digest(held.invocation.receipt))return null;
  const read=authorityReadSource({namespaceId:'receipts',filePath:join(held.repository.commonDir,'agent-pipeline','model-family-host','receipts',digest(held.invocation.key)+'.json'),semantic:({value})=>{if(!validInvocationReceipt(value)||receiptDigest(value)!==identity.receiptSha256||digest(value)!==digest(held.invocation.receipt))authorityOwnerFailure('model-family-host:terminal-receipt-drift');return value;}});
  return {terminal:'completed',sourceFacts:[read.sourceFact]};
}

function modelAuthorityOwner(repository) {
  const repo=authorityActualRepository(repository),key=JSON.stringify(repo);
  if(modelAuthorityOwners.has(key))return modelAuthorityOwners.get(key);
  const namespaces=['activation','generation-pointer','generations','receipts','writer-lock','registered-native-context-lifetimes'];
  const scan=()=>authorityScanDomain({rootPath:join(repo.commonDir,'agent-pipeline','model-family-host'),namespaceIds:namespaces,classifyEntry(entry){
    const {relativePath:p,value}=entry;
    if(/^authority-lifetimes\/[a-f0-9]{64}\.json$/.test(p))return authorityClassifyLifetime(entry,'model-family-host',namespaces[5],repo);
    if(p===MARKER&&strictObject(value,['schema','activationId','authoritySha256','createdAt'])&&value.schema==='pipeline.model-family-host-activation.v1'&&SHA.test(value.activationId??'')&&SHA.test(value.authoritySha256??'')&&validTime(value.createdAt))return {namespaceId:namespaces[0],active:true,semantic:value};
    if(p===STATE&&strictObject(value,['schema','generation','stateFile','stateSha256'])&&value.schema==='pipeline.model-family-host-state-pointer.v1'&&Number.isSafeInteger(value.generation)&&value.generation>=0&&SHA.test(value.stateSha256??'')&&value.stateFile===`generation-${value.generation}-${value.stateSha256}.json`)return {namespaceId:namespaces[1],active:false,semantic:value};
    if(/^generation-\d+-[a-f0-9]{64}\.json$/.test(p)&&validateState(value)&&p===`generation-${value.generation}-${digest(value)}.json`)return {namespaceId:namespaces[2],active:false,semantic:value};
    if(/^receipts\/[a-f0-9]{64}\.json$/.test(p)&&validInvocationReceipt(value)&&receiptDigest(value))return {namespaceId:namespaces[3],active:false,semantic:value};
    if(p===LOCK)return {namespaceId:namespaces[4],active:true,semantic:{unresolvedWriterLock:true,bytesSha256:createHash('sha256').update(entry.bytes).digest('hex')}};
    authorityOwnerFailure('model-family-host:unknown-or-invalid-entry');
  }});
  // A host must explicitly prove terminal disposal; a verified result alone is insufficient.
  const owner=authorityCreateDomainOwner({repository:repo,producerId:'model-family-host',kinds:['armed-capability'],namespaceIds:namespaces,scan,transitionScope(){const rootPath=join(repo.commonDir,'agent-pipeline','model-family-host');return {mutablePaths:[MARKER,STATE,LOCK].map(p=>join(rootPath,p)),creations:[{rootPath,relativePattern:'^(?:activation\\.json|current\\.json|generation-[0-9]+-[a-f0-9]{64}\\.json|receipts/[a-f0-9]{64}\\.json|\\.writer\\.lock)$'}]};},terminalObservation:modelMethodTerminalRead,sourceModulePaths:[import.meta.url,...['model-family-runtime-host.mjs','model-family-invocation.mjs','session-authority-domain-owner.mjs','session-authority-registry.mjs'].map(p=>new URL(p,import.meta.url).href)].map(authorityFileURLToPath)});
  modelAuthorityOwners.set(key,owner);modelAuthorityPorts.set(owner.port,repo);return owner;
}

export function createModelFamilyHostAuthorityProducerPort({repository}){return modelAuthorityOwner(repository).port;}

export function isOwnedModelFamilyHostAuthorityProducerPort(port,{repository}){try{return JSON.stringify(modelAuthorityPorts.get(port))===JSON.stringify(authorityActualRepository(repository));}catch{return false;}}

export function createModelFamilyHostAuthorityLifecycle({repository}){return modelAuthorityOwner(repository);}

function isModelAuthorityLifecycleOwned(owner,rootDir){return [...modelAuthorityOwners.values()].includes(owner)&&join(owner.repository.commonDir,'agent-pipeline')===resolve(rootDir);}

export function disposeModelFamilyHostDriverContext(context) {
  const held=driverContexts.get(context);
  // Existing native driver contexts have no qualified owner terminal port. The
  // source-owned controlled method above is separate and never accepts this brand.
  return {...fail(held?'MODEL-FAMILY-OWNER-CONTEXT-HELD':'MODEL-FAMILY-CONTEXT-TERMINAL-UNAVAILABLE'),status:'held'};
}

export function createControlledModelFamilyWriteDiagnostic(input = {}) {
  if (!own(input, ["controller", "launchDriver", "point"])
    || input.point !== "after-new-receipt-before-generation") {
    throw new TypeError("closed controlled model write diagnostic required");
  }
  const paired = modelDiagnosticControllers.get(input.controller);
  if (!paired || paired.launchDriver !== input.launchDriver || !modelControlledDrivers.has(input.launchDriver)
    || !isModelAuthorityLifecycleOwned(paired.authorityLifecycle, paired.rootDir)) {
    throw new TypeError("genuine controlled controller and driver pairing required");
  }
  const handle = Object.freeze(Object.create(null));
  modelWriteDiagnostics.set(handle, { controller: input.controller, scope: paired.scope,
    launchDriver: input.launchDriver, repositorySha256: digest(authorityActualRepository(paired.authorityLifecycle.repository)),
    used: false, interrupted: false });
  return handle;
}

// Same-process genuine controlled pair correspondence; no native authority.
const modelTransitionCounterparts=new WeakMap(),modelTransitionObservations=new WeakMap();

function controlledModelPair(controller,launchDriver,lifecycle) {
  const record=modelDiagnosticControllers.get(controller);
  if(!record||record.launchDriver!==launchDriver||!modelControlledDrivers.has(launchDriver)||record.authorityLifecycle!==lifecycle||!isModelAuthorityLifecycleOwned(lifecycle,record.rootDir))throw new TypeError('genuine controlled Model controller driver lifecycle required');
  const repository=authorityActualRepository(lifecycle.repository);
  return {controller,launchDriver,lifecycle,record,repository};
}

export function registerControlledModelFamilyTransitionObservationCounterpart(input={}) {
  if(!own(input,['controller','launchDriver','lifecycle','counterpartController','counterpartLaunchDriver','counterpartLifecycle']))throw new TypeError('closed Model counterpart enrollment required');
  const primary=controlledModelPair(input.controller,input.launchDriver,input.lifecycle),counterpart=controlledModelPair(input.counterpartController,input.counterpartLaunchDriver,input.counterpartLifecycle);
  if(modelTransitionCounterparts.has(primary.controller)||primary.repository.primaryRoot===counterpart.repository.primaryRoot||primary.repository.commonDir===counterpart.repository.commonDir)throw new TypeError('distinct once-enrolled Model counterpart required');
  modelTransitionCounterparts.set(primary.controller,counterpart);
}

export function createControlledModelFamilyTransitionObservation(input={}) {
  if(!own(input,['controller','launchDriver','lifecycle']))throw new TypeError('closed Model observation factory required');
  const primary=controlledModelPair(input.controller,input.launchDriver,input.lifecycle),counterpart=modelTransitionCounterparts.get(primary.controller);
  if(!counterpart)throw new TypeError('genuine Model counterpart enrollment required');
  const secondary=controlledModelPair(counterpart.controller,counterpart.launchDriver,counterpart.lifecycle);
  if(primary.repository.primaryRoot===secondary.repository.primaryRoot||primary.repository.commonDir===secondary.repository.commonDir)throw new TypeError('distinct Model repositories required');
  const domainHandle=createControlledDomainTransitionObservation({owner:primary.lifecycle,counterpartOwner:secondary.lifecycle});
  const handle=Object.freeze(Object.create(null));modelTransitionObservations.set(handle,{controller:primary.controller,driver:primary.launchDriver,lifecycle:primary.lifecycle,domainHandle,used:false});return handle;
}

export function readControlledTransitionObservation(handle) {
  const held=modelTransitionObservations.get(handle);if(!held)return null;
  return readControlledDomainTransitionObservation(held.domainHandle);
}
