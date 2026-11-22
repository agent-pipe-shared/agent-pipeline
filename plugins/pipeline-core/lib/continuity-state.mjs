// SPDX-License-Identifier: SUL-1.0

import { normalizeContinuityHostObservation } from "./continuity-host-adapter.mjs";
import { decideFailureAction, sha256Canonical } from "./review-economy.mjs";
import { buildRunnerNativeContinuationRequest, materializeRunnerNativeContinuation, materializeRunnerNativeTerminal, planNativeGoalTransition, projectRunnerNativeProgress, recordRunnerNativeAdditiveInput } from "./runner-native-continuation.mjs";
import { readAuthoritySeal } from "./authority-seal-reader.mjs";
import { ACK_KEYS, ARTIFACT_KEYS, AUTHORITY_KEYS, CAS_KEYS, CLOSE_BEGIN_REQUEST_KEYS, CLOSE_COMPLETE_REQUEST_KEYS, CLOSE_DELIVERY_REQUEST_KEYS, CLOSE_MUTATION_REQUEST_KEYS, CLOSE_READBACK_REQUEST_KEYS, CLOSE_VERIFY_REQUEST_KEYS, COURSE_BRIEF_REQUEST_KEYS, COURSE_DECISION_APPLY_KEYS, COURSE_DECISION_CLEAR_KEYS, DECISION_APPLY_KEYS, DECISION_CLEAR_KEYS, DECISION_KEYS, DECISION_RECEIPT_KEYS, FAILURE_DISPOSITION_REQUEST_KEYS, FAILURE_EVIDENCE_KEYS, FAILURE_FAILOVER_ADMISSION_KEYS, FINAL_REQUEST_KEYS, LEGACY_ADOPTION, MAX_STATE_BYTES, RESULT_CLOSE_BIND_KEYS, ROOT_KEYS, SESSION_CLEANUP_BIND_KEYS, SESSION_CLEANUP_KEYS, SESSION_CLEANUP_RELEASE_KEYS, adapterAck, allowedKeys, closeIntentMatches, closeReplay, digest, exactKeys, gitOid, interruptRetainsWork, isObject, observationIsSupersededOrigin, refreshNativeContinuation, replaceCloseResult, result, retainsCourseDisposition, retryBudgetOf, safeId, safeInteger, safePath, sameAcknowledgement, sameAuthorityDigests, sameDecisionTxn, sameIdentity, sameJson, sealedDigests, unsealedRefusal, validAcknowledgedFinal, validArtifact, validBlocker, validCapacity, validCloseIntent, validCloseTransition, validCloseVerify, validDecisionTxn, validDraftArtifact, validIdentity, validNativeContinuationBinding, validQueueHead, validRecovery, validResultReplacement, validResultRetirements, validResume, validRetryBudget, validRuntime } from "./continuity-state-support.mjs";

export { CONTINUITY_STATE_CODES, CONTINUITY_STATE_MAX_BYTES, LEGACY_CONTINUITY_ADOPTION, PLANNING_ENTRY_PACKAGES, normalizeContinuityCapacity, queueHeadLag } from "./continuity-state-support.mjs";

function validDraftAuthority(value) {
  // Only the exact marker `false` makes a draft; `true`, a string or null are not a shape of this schema. The shared reader
  // owns the verdict on the paths, the local checks close what it leaves open (extra keys, a null plan).
  return value.sealed === false
    && allowedKeys(value, AUTHORITY_KEYS, ["prd", "spec", "result", "sealed"])
    && readAuthoritySeal(value).status === "draft"
    && validDraftArtifact(value.prd)
    && validDraftArtifact(value.spec)
    && (value.result === null || validDraftArtifact(value.result))
    && (value.plan === undefined || validDraftArtifact(value.plan));
}

function validAuthority(value) {
  if (isObject(value) && Object.hasOwn(value, "sealed")) return validDraftAuthority(value);
  return allowedKeys(value, AUTHORITY_KEYS, ["prd", "spec", "result"])
    && validArtifact(value.prd)
    && validArtifact(value.spec)
    && (value.result === null || validArtifact(value.result))
    && (value.plan === undefined || validArtifact(value.plan));
}

/** Validate one bounded continuity object. */
export function validateContinuityState(value, activeFeatureId = undefined) {
  if (!allowedKeys(value, ROOT_KEYS, [...ROOT_KEYS].filter((key) => !["closeTransition", "nativeContinuation", "retryBudget", "resultRetirements"].includes(key)))
    || !validResultRetirements(value.resultRetirements)
    || value.schema !== "pipeline.continuity.v0"
    || !safeId(value.featureId)
    || !safeInteger(value.revision)
    || (activeFeatureId !== undefined && value.featureId !== activeFeatureId)
    || !validRuntime(value.runtime)
    || !validAuthority(value.authority)
    || (value.queueHead === null) === (value.blocker === null)
    || (value.queueHead !== null && !validQueueHead(value.queueHead, value))
    || (value.blocker !== null && !validBlocker(value.blocker, value))
    || !validRetryBudget(value.retryBudget, value)
    || !validAcknowledgedFinal(value.acknowledgedFinal, value)
    || !validResume(value.resume, value.revision)
    || !validRecovery(value.recovery, value)
    || !validDecisionTxn(value.decisionTxn, value.revision)
    || !validCapacity(value.capacity)
    || !validCloseTransition(value.closeTransition, value)
    || !validNativeContinuationBinding(value.nativeContinuation, value)) {
    return { ok: false, code: "CS-INVALID" };
  }
  let bytes;
  try {
    bytes = Buffer.byteLength(JSON.stringify(value), "utf8");
  } catch {
    return { ok: false, code: "CS-INVALID" };
  }
  if (bytes > MAX_STATE_BYTES) return { ok: false, code: "CS-STATE-BUDGET" };
  return { ok: true, code: "CS-VALID" };
}

/** Return whether a validated state is currently eligible for dispatch. */
export function continuityDispatchAllowed(value, activeFeatureId = undefined) {
  const valid = validateContinuityState(value, activeFeatureId);
  if (!valid.ok) return { ok: false, code: valid.code, allowed: false };
  // A bound but not yet approved package stays locked: no dispatch before the seal, and the refusal names its exits.
  const unsealed = unsealedRefusal(value);
  // A valid but not dispatchable state is ok:true, allowed:false (as CS-BLOCKED and CS-DECISION-PENDING): ok:false would read as an invalid state and could swallow the exits.
  if (unsealed !== null) return { ok: true, code: unsealed.code, allowed: false, exits: unsealed.exits, reason: unsealed.reason };
  if (value.decisionTxn !== null) return { ok: true, code: "CS-DECISION-PENDING", allowed: false };
  if (value.blocker !== null) return { ok: true, code: "CS-BLOCKED", allowed: false };
  return value.queueHead.nextAction === "dispatch" && value.queueHead.dispatch === null
    ? { ok: true, code: "CS-DISPATCHABLE", allowed: true }
    : { ok: true, code: "CS-NOT-DISPATCH-ACTION", allowed: false };
}

function compareAndSwap(current, request, activeFeatureId, {
  allowAcknowledgementChange = false,
  allowDecisionChange = false,
  allowResultAuthorityChange = false,
  allowCloseTransitionChange = false,
  allowNativeContinuationChange = false,
} = {}) {
  const before = validateContinuityState(current, activeFeatureId);
  if (!before.ok || !exactKeys(request, CAS_KEYS) || !safeInteger(request.expectedRevision)) {
    return result(false, before.ok ? "CS-REQUEST" : before.code);
  }
  if (request.expectedRevision !== current.revision) return result(false, "CS-STALE");
  if (current.revision === Number.MAX_SAFE_INTEGER) return result(false, "CS-REVISION-OVERFLOW");
  if (!isObject(request.next)
    || request.next.featureId !== current.featureId
    || request.next.revision !== current.revision + 1) return result(false, "CS-REVISION");
  const after = validateContinuityState(request.next, activeFeatureId);
  if (!after.ok) return result(false, after.code);
  if (!allowCloseTransitionChange
    && !sameJson(current.closeTransition ?? null, request.next.closeTransition ?? null)) {
    return result(false, "CS-PROTECTED-CLOSE-TRANSITION");
  }
  if (!allowNativeContinuationChange && !sameJson(current.nativeContinuation ?? null, request.next.nativeContinuation ?? null)) {
    return result(false, "CS-PROTECTED-NATIVE-CONTINUATION");
  }
  if (!sameJson(current.runtime, request.next.runtime)
    || !sameJson(current.authority.prd, request.next.authority.prd)
    || !sameJson(current.authority.spec, request.next.authority.spec)
    || current.authority.result?.path !== request.next.authority.result?.path
    || (!allowResultAuthorityChange && !sameJson(current.authority.result, request.next.authority.result))) {
    return result(false, "CS-PROTECTED-AUTHORITY");
  }
  if (!interruptRetainsWork(current, request.next)) return result(false, "CS-INTERRUPT-DRIFT");
  if (!retainsCourseDisposition(current, request.next)) return result(false, "CS-COURSE-DISPOSITION-PROTECTED");
  if (!allowAcknowledgementChange
    && !sameAcknowledgement(current.acknowledgedFinal, request.next.acknowledgedFinal)) {
    return result(false, "CS-PROTECTED-ACK");
  }
  if (!allowDecisionChange && !sameDecisionTxn(current.decisionTxn, request.next.decisionTxn)) {
    return result(false, "CS-PROTECTED-DECISION");
  }
  const currentRetryBudget = retryBudgetOf(current);
  const nextRetryBudget = retryBudgetOf(request.next);
  if (currentRetryBudget.productRetryCount !== nextRetryBudget.productRetryCount
    || currentRetryBudget.environmentRerouteCount !== nextRetryBudget.environmentRerouteCount) {
    return result(false, "CS-PROTECTED-RETRY-COUNTERS");
  }
  return result(true, "CS-CAS-APPLIED", structuredClone(request.next), true);
}

/** Validate a pure compare-and-swap proposal; performs no I/O. */
export function compareAndSwapContinuity(current, request, activeFeatureId = undefined) {
  return compareAndSwap(current, request, activeFeatureId);
}

/**
 * Consume one digest-bound failure observation and derive the only permitted
 * retry/reroute state transition through review-economy.  Callers provide no
 * action, queue, counter, or blocker: accepting any of those would turn this
 * writer into a second policy implementation.
 */
export function applyContinuityFailureDisposition(current, request, activeFeatureId = undefined) {
  const before = validateContinuityState(current, activeFeatureId);
  if (!before.ok || !exactKeys(request, FAILURE_DISPOSITION_REQUEST_KEYS)
    || !safeInteger(request.expectedRevision) || !digest(request.evidenceSha256)
    || !exactKeys(request.evidence, FAILURE_EVIDENCE_KEYS)) {
    return result(false, before.ok ? "CS-FAILURE-DISPOSITION-REQUEST" : before.code);
  }
  if (request.expectedRevision !== current.revision) return result(false, "CS-STALE");
  if (current.revision === Number.MAX_SAFE_INTEGER) return result(false, "CS-REVISION-OVERFLOW");
  if (current.queueHead === null || current.queueHead.dispatch === null || current.blocker !== null) {
    return result(false, "CS-FAILURE-DISPOSITION-PREIMAGE");
  }
  const evidence = request.evidence;
  let observedDigest;
  try { observedDigest = sha256Canonical(evidence); } catch { return result(false, "CS-FAILURE-EVIDENCE"); }
  if (observedDigest !== request.evidenceSha256
    || evidence.schema !== "pipeline.continuity-failure-evidence.v1"
    || !validIdentity(evidence.identity)
    || !sameIdentity(evidence.identity, current.queueHead.dispatch)
    || evidence.identity.queueRevision !== current.revision
    || !Array.isArray(evidence.priorFailureSignatures)
    || evidence.priorFailureSignatures.some((value) => !digest(value))
    || new Set(evidence.priorFailureSignatures).size !== evidence.priorFailureSignatures.length
    || (evidence.failoverAdmission !== null && !exactKeys(evidence.failoverAdmission, FAILURE_FAILOVER_ADMISSION_KEYS))) {
    return result(false, "CS-FAILURE-EVIDENCE");
  }

  const queue = current.queueHead;
  const decision = decideFailureAction({
    failure: evidence.failure,
    classificationEvidence: evidence.classificationEvidence,
    counters: {
      productRetryCount: queue.productRetryCount,
      environmentRerouteCount: queue.environmentRerouteCount,
    },
    priorFailureSignatures: evidence.priorFailureSignatures,
    recoveredOriginChain: current.recovery !== null,
    failoverAdmission: evidence.failoverAdmission,
  });
  if (!decision.ok) return result(false, "CS-FAILURE-EVIDENCE");
  if (decision.action === "product-retry" && queue.productRetryCount !== 0) {
    return result(false, "CS-PRODUCT-RETRY-BUDGET");
  }
  if (decision.action === "environment-failover") {
    // Review-economy is policy-only. Continuity has no trusted persisted host
    // attestation reader or route consumer yet, so this cannot authorize work.
    return result(false, "CS-ENVIRONMENT-REROUTE-UNAVAILABLE");
  }
  if (decision.action !== "product-retry") {
    return result(false, decision.code === "RE-PRODUCT-BUDGET-EXHAUSTED"
      ? "CS-PRODUCT-RETRY-BUDGET"
      : queue.environmentRerouteCount === 1 && evidence.failure?.faultDomain === "execution-environment"
        ? "CS-ENVIRONMENT-REROUTE-BUDGET"
        : "CS-FAILURE-EVIDENCE-UNRECOGNIZED");
  }

  const next = structuredClone(current);
  next.revision += 1;
  next.resume = { mode: "immediate", sourceRevision: next.revision, reasonCode: "active-turn" };
  next.queueHead.dispatch = null;
  next.queueHead.nextAction = "dispatch";
  next.queueHead.productRetryCount = decision.nextProductRetryCount;
  next.retryBudget = {
    productRetryCount: decision.nextProductRetryCount,
    environmentRerouteCount: queue.environmentRerouteCount,
  };
  const after = validateContinuityState(next, activeFeatureId);
  return after.ok
    ? result(true, "CS-PRODUCT-RETRY-ADMITTED", next, true)
    : result(false, after.code);
}

/** Apply a controller-produced runner-native continuation projection. */
export function applyRunnerNativeContinuation(current, request, activeFeatureId = undefined) {
  const applied = compareAndSwap(current, request, activeFeatureId, { allowNativeContinuationChange: true });
  if (!applied.ok) return applied;
  return { ...applied, continuation: structuredClone(request.next.nativeContinuation ?? null) };
}

/** Runner-native continuation controller; adapter remains the caller's authority. */
export async function reconcileRunnerNativeContinuation({ continuity, activeFeature, continuationId, runner, acceptance = [], evidence = [], event, additiveInput = null, adapter } = {}) {
  if (typeof adapter !== "function" || !isObject(activeFeature) || !safeId(activeFeature.id) || !safeId(continuationId)
    || !validateContinuityState(continuity, activeFeature.id).ok) return { ok: false, code: "RNC-CONTROLLER-INPUT" };
  const current = continuity.nativeContinuation ?? null;
  if (additiveInput !== null) {
    if (current === null) return { ok: false, code: "RNC-CONTROLLER-INPUT" };
    const added = recordRunnerNativeAdditiveInput({ continuation: current, input: additiveInput });
    if (!added.ok) return { ok: false, code: added.code };
    const next = structuredClone(continuity); next.revision += 1; next.nativeContinuation = added.continuation;
    return { ok: true, code: added.code, action: "none", expectedRevision: continuity.revision, next, continuation: next.nativeContinuation };
  }
  if (!isObject(event) || !safeId(event.kind) || !safeInteger(event.atRevision) || event.atRevision !== continuity.revision) return { ok: false, code: "RNC-CONTROLLER-EVENT" };
  if (current === null) {
    const progress = projectRunnerNativeProgress({ continuity, acceptance, evidence });
    if (!progress.ok) return { ok: false, code: progress.code };
    // `activeFeature` is the persisted State object and carries its planPath.
    // The native-goal record intentionally exposes only its bounded identity.
    const subjectFeature = { id: activeFeature.id, phase: activeFeature.phase };
    const request = buildRunnerNativeContinuationRequest({ continuationId, activeFeature: subjectFeature, continuity, runner, acceptance, evidence, progress: progress.progress });
    if (!request.ok) return { ok: false, code: request.code };
    const adapterResult = await adapter({ action: "set", generation: 0, subject: request.request.subject, objective: request.request.objective });
    const materialized = materializeRunnerNativeContinuation({ request, generation: 0, adapterResult, observedAt: adapterResult?.readback?.observedAt, reasonCode: event.kind });
    if (!materialized.ok) return { ok: false, code: materialized.code };
    const next = structuredClone(continuity); next.revision += 1; next.nativeContinuation = materialized.continuation;
    return { ok: true, code: "RNC-SET", action: "set", expectedRevision: continuity.revision, next, continuation: next.nativeContinuation };
  }
  const transition = planNativeGoalTransition({ continuation: current, event });
  if (!transition.ok) return { ok: false, code: transition.code };
  if (transition.action === "none") {
    // A retained generation is not a licence to trust a historical readback.
    // The adapter performs a matching get, does not duplicate a matching set,
    // and refuses to overwrite a different active user-controlled goal.
    if (current.status === "active" && ["activate", "resume", "compact-reentry"].includes(event.kind)) {
      const adapterResult = await adapter({ action: "set", generation: current.generation.number, subject: current.subject, objective: current.objective });
      const refreshed = refreshNativeContinuation(current, event, adapterResult);
      if (!refreshed.ok) return { ok: false, code: refreshed.code };
      const next = structuredClone(continuity); next.revision += 1; next.nativeContinuation = refreshed.continuation;
      return { ok: true, code: refreshed.code, action: "set", expectedRevision: continuity.revision, next, continuation: next.nativeContinuation };
    }
    return { ok: true, code: transition.code, action: "none", expectedRevision: continuity.revision, next: structuredClone(continuity), continuation: structuredClone(current) };
  }
  if (transition.action === "set") {
    const adapterResult = await adapter({ action: "set", generation: transition.generation, subject: current.subject, objective: current.objective });
    const resumed = refreshNativeContinuation(current, event, adapterResult, transition.reasonCode, event.evidenceSha256, event.poDecisionReceipt);
    if (!resumed.ok) return { ok: false, code: resumed.code };
    const next = structuredClone(continuity); next.revision += 1; next.nativeContinuation = resumed.continuation;
    return { ok: true, code: transition.code, action: "set", expectedRevision: continuity.revision, next, continuation: next.nativeContinuation };
  }
  const adapterResult = await adapter({ action: transition.action, generation: current.generation.number, subject: current.subject, objective: current.objective });
  const terminal = materializeRunnerNativeTerminal({ continuation: current, transition, event, adapterResult });
  if (!terminal.ok) return { ok: false, code: terminal.code };
  const next = structuredClone(continuity); next.revision += 1; next.nativeContinuation = terminal.continuation;
  return { ok: true, code: terminal.code, action: transition.action, expectedRevision: continuity.revision, next, continuation: next.nativeContinuation };
}

/**
 * Bind the one private cleanup descriptor used by this continuity lifecycle.
 *
 * This is deliberately narrower than generic CAS: only an absent/null cleanup
 * tuple may become one exact descriptor binding. Existing bindings are never
 * replaced, and a state with an admitted dispatch cannot have its revision
 * changed underneath that dispatch identity.
 */
export function bindContinuitySessionCleanup(current, request, activeFeatureId = undefined) {
  const before = validateContinuityState(current, activeFeatureId);
  if (!before.ok || !exactKeys(request, SESSION_CLEANUP_BIND_KEYS)
    || !safeInteger(request.expectedRevision)
    || !exactKeys(request.sessionCleanup, SESSION_CLEANUP_KEYS)
    || !safeId(request.sessionCleanup.sessionId)
    || !digest(request.sessionCleanup.descriptorSha256)) {
    return result(false, before.ok ? "CS-SESSION-CLEANUP-REQUEST" : before.code);
  }
  if (request.expectedRevision !== current.revision) return result(false, "CS-STALE");
  if (current.runtime.sessionCleanup !== undefined && current.runtime.sessionCleanup !== null) {
    return sameJson(current.runtime.sessionCleanup, request.sessionCleanup)
      ? result(true, "CS-SESSION-CLEANUP-ALREADY-BOUND", structuredClone(current), false)
      : result(false, "CS-SESSION-CLEANUP-PROTECTED");
  }
  if (current.queueHead?.dispatch !== null || current.decisionTxn !== null || current.closeTransition != null) {
    return result(false, "CS-SESSION-CLEANUP-TOO-LATE");
  }
  const next = structuredClone(current);
  next.revision += 1;
  next.runtime.sessionCleanup = structuredClone(request.sessionCleanup);
  const after = validateContinuityState(next, activeFeatureId);
  return after.ok
    ? result(true, "CS-SESSION-CLEANUP-BOUND", next, true)
    : result(false, after.code);
}

/**
 * Release the exact cleanup binding after the I/O layer has proved closure.
 * This pure transition deliberately accepts no boolean "force" flag and never
 * clears a different descriptor or changes an admitted dispatch identity.
 */
export function releaseContinuitySessionCleanup(current, request, activeFeatureId = undefined) {
  const before = validateContinuityState(current, activeFeatureId);
  if (!before.ok || !exactKeys(request, SESSION_CLEANUP_RELEASE_KEYS)
    || !safeInteger(request.expectedRevision)
    || !exactKeys(request.sessionCleanup, SESSION_CLEANUP_KEYS)
    || !safeId(request.sessionCleanup.sessionId)
    || !digest(request.sessionCleanup.descriptorSha256)) {
    return result(false, before.ok ? "CS-SESSION-CLEANUP-RELEASE-REQUEST" : before.code);
  }
  if (request.expectedRevision !== current.revision) return result(false, "CS-STALE");
  if (current.runtime.sessionCleanup === undefined || current.runtime.sessionCleanup === null) {
    return result(true, "CS-SESSION-CLEANUP-ALREADY-RELEASED", structuredClone(current), false);
  }
  if (!sameJson(current.runtime.sessionCleanup, request.sessionCleanup)) {
    return result(false, "CS-SESSION-CLEANUP-PROTECTED");
  }
  if (current.queueHead?.dispatch !== null || current.decisionTxn !== null || current.closeTransition != null) {
    return result(false, "CS-SESSION-CLEANUP-RELEASE-TOO-LATE");
  }
  const next = structuredClone(current);
  next.revision += 1;
  next.runtime.sessionCleanup = null;
  const after = validateContinuityState(next, activeFeatureId);
  return after.ok
    ? result(true, "CS-SESSION-CLEANUP-RELEASED", next, true)
    : result(false, after.code);
}

/**
 * Bind one already-written Result and make an idle review head close-ready.
 *
 * Result bytes and the project approval are I/O-layer concerns.  This pure
 * transition owns only the closed continuity mutation surface: one revision,
 * a Result authority (newly bound or already bootstrap-bound), review -> close,
 * and the immediate resume marker. Exact committed replay is a zero-write
 * success.
 */
export function bindContinuityResultForClose(current, request, activeFeatureId = undefined) {
  const before = validateContinuityState(current, activeFeatureId);
  if (!before.ok || !exactKeys(request, RESULT_CLOSE_BIND_KEYS)
    || !safeInteger(request.expectedRevision) || !validArtifact(request.result)) {
    return result(false, before.ok ? "CS-RESULT-CLOSE-REQUEST" : before.code);
  }
  const unsealed = unsealedRefusal(current);
  if (unsealed !== null) return unsealed;
  const idle = current.queueHead !== null
    && current.queueHead.dispatch === null
    && current.queueHead.productRetryCount === 0
    && current.queueHead.environmentRerouteCount === 0
    && current.blocker === null
    && current.recovery === null
    && current.decisionTxn === null
    && current.closeTransition == null;
  if (!idle) return result(false, "CS-RESULT-CLOSE-PREIMAGE");

  const replayResume = {
    mode: "immediate",
    sourceRevision: request.expectedRevision + 1,
    reasonCode: "active-turn",
  };
  if (current.authority.result !== null) {
    if (!sameJson(current.authority.result, request.result)) {
      return result(false, "CS-RESULT-CLOSE-CONFLICT");
    }
    if (current.revision === request.expectedRevision + 1
      && current.queueHead.nextAction === "close"
      && sameJson(current.resume, replayResume)) {
      return result(true, "CS-RESULT-CLOSE-REPLAY", structuredClone(current), false);
    }
    if (request.expectedRevision !== current.revision || current.queueHead.nextAction !== "review") {
      return result(false, "CS-RESULT-CLOSE-CONFLICT");
    }
  }
  if (request.expectedRevision !== current.revision) return result(false, "CS-STALE");
  if (current.queueHead.nextAction !== "review") return result(false, "CS-RESULT-CLOSE-PREIMAGE");

  const next = structuredClone(current);
  next.revision += 1;
  if (next.authority.result === null) next.authority.result = structuredClone(request.result);
  next.queueHead.nextAction = "close";
  next.resume = {
    mode: "immediate",
    sourceRevision: next.revision,
    reasonCode: "active-turn",
  };
  const after = validateContinuityState(next, activeFeatureId);
  if (!after.ok) return result(false, after.code);
  const scoped = next.revision === current.revision + 1
    && sameJson(next.runtime, current.runtime)
    && sameJson(next.authority.prd, current.authority.prd)
    && sameJson(next.authority.spec, current.authority.spec)
    && sameJson(next.acknowledgedFinal, current.acknowledgedFinal)
    && next.queueHead.packageId === current.queueHead.packageId
    && next.queueHead.actionId === current.queueHead.actionId
    && next.queueHead.productRetryCount === current.queueHead.productRetryCount
    && next.queueHead.environmentRerouteCount === current.queueHead.environmentRerouteCount
    && sameJson(next.queueHead.dispatch, current.queueHead.dispatch)
    && sameJson(next.blocker, current.blocker)
    && sameJson(next.recovery, current.recovery)
    && sameJson(next.decisionTxn, current.decisionTxn)
    && sameJson(next.capacity, current.capacity)
    && sameJson(next.closeTransition, current.closeTransition);
  return scoped
    ? result(true, "CS-RESULT-CLOSE-APPLIED", next, true)
    : result(false, "CS-RESULT-CLOSE-SCOPE");
}

/**
 * Validate a raw host final through the adapter and atomically propose its
 * acknowledgement plus next head/blocker. Result/state persistence is later
 * writer work; every rejection returns state:null and mutated:false.
 */
export function integrateContinuityFinal(current, request, activeFeatureId = undefined) {
  const before = validateContinuityState(current, activeFeatureId);
  if (!before.ok || !exactKeys(request, FINAL_REQUEST_KEYS) || !safeInteger(request.expectedRevision)) {
    return result(false, before.ok ? "CS-REQUEST" : before.code);
  }
  if (request.expectedRevision !== current.revision) return result(false, "CS-STALE");
  if (current.acknowledgedFinal !== null
    && isObject(request.observation?.identity)
    && sameIdentity(current.acknowledgedFinal.identity, request.observation.identity)) {
    const replay = normalizeContinuityHostObservation({
      expected: current.acknowledgedFinal.identity,
      observation: request.observation,
      priorAcknowledgement: adapterAck(current.acknowledgedFinal),
    });
    return replay.code === "CHA-DUPLICATE-FINAL"
      ? result(true, "CS-DUPLICATE-FINAL")
      : result(false, "CS-FINAL-REJECTED");
  }
  if (current.queueHead === null || current.queueHead.dispatch === null) return result(false, "CS-NO-DISPATCH");
  if (observationIsSupersededOrigin(current, request.observation)) {
    return result(true, "CS-SUPERSEDED-ORIGIN-FINAL");
  }
  const normalized = normalizeContinuityHostObservation({
    expected: current.queueHead.dispatch,
    observation: request.observation,
    // A prior acknowledgement belongs to the preceding dispatch. Exact replay
    // of that identity is handled above; carrying it into the active dispatch
    // would make every legitimate sequential final look like an identity clash.
    priorAcknowledgement: null,
  });
  const passiveCodes = new Map([
    ["CHA-RUNNING", "CS-RUNNING"],
    ["CHA-COMPLETED-UNDELIVERED", "CS-COMPLETED-UNDELIVERED"],
    ["CHA-HOST-FAILED", "CS-HOST-FAILED"],
    ["CHA-DUPLICATE-FINAL", "CS-DUPLICATE-FINAL"],
  ]);
  if (passiveCodes.has(normalized.code)) return result(true, passiveCodes.get(normalized.code));
  if (normalized.code !== "CHA-FINAL-READY") return result(false, "CS-FINAL-REJECTED");

  if (!isObject(request.next)) return result(false, "CS-REQUEST");
  // Final integration owns only the acknowledgement, Result digest and the six
  // semantic next-transition fields.  The caller must not smuggle mutations of
  // feature/runtime/PRD/Spec or authority paths through the otherwise-valid CAS.
  if (request.next.featureId !== current.featureId
    || !sameJson(request.next.runtime, current.runtime)
    || !sameJson(request.next.authority?.prd, current.authority.prd)
    || !sameJson(request.next.authority?.spec, current.authority.spec)
    || request.next.authority?.result?.path !== current.authority.result?.path) {
    return result(false, "CS-PROTECTED-FINAL-FIELDS");
  }
  const expectedAck = request.next.acknowledgedFinal;
  if (!exactKeys(expectedAck, ACK_KEYS)
    || !validIdentity(expectedAck.identity)
    || !sameIdentity(expectedAck.identity, request.observation.identity)
    || expectedAck.resultDigest !== normalized.resultDigest
    || expectedAck.finalOutcome !== normalized.finalOutcome
    || expectedAck.integratedRevision !== current.revision + 1
    || (normalized.finalOutcome === "failed" && request.next.blocker === null)) {
    return result(false, "CS-ACK-MISMATCH");
  }
  const cas = compareAndSwap(current, {
    expectedRevision: request.expectedRevision,
    next: request.next,
  }, activeFeatureId, { allowAcknowledgementChange: true, allowResultAuthorityChange: true });
  return cas.ok ? result(true, "CS-FINAL-INTEGRATED", cas.state, true) : cas;
}

/** Install the dispatch-blocking state-applied decision marker exactly once. */
export function applyDecisionSelection(current, request, activeFeatureId = undefined) {
  const before = validateContinuityState(current, activeFeatureId);
  if (!before.ok || !exactKeys(request, DECISION_APPLY_KEYS) || !safeInteger(request.expectedRevision)) {
    return result(false, before.ok ? "CS-REQUEST" : before.code);
  }
  if (current.decisionTxn !== null) {
    const sameTxn = exactKeys(request.decisionTxn, DECISION_KEYS)
      && [...DECISION_KEYS].every((key) => current.decisionTxn[key] === request.decisionTxn[key]);
    return request.expectedRevision === current.revision && sameTxn
      ? result(true, "CS-DECISION-REPLAY")
      : result(false, "CS-DECISION-CONFLICT");
  }
  if (request.expectedRevision !== current.revision || current.blocker === null) return result(false, "CS-STALE");
  if (!validDecisionTxn(request.decisionTxn, current.revision + 1)
    || request.decisionTxn.preSelectionRevision !== current.revision
    || current.blocker.decisionBrief === null
    || current.blocker.decisionBrief.decisionBriefSha256 !== request.decisionTxn.briefSha256
    || (request.queueHead === null) === (request.blocker === null)
    || !validResume(request.resume, current.revision + 1)) return result(false, "CS-DECISION-INVALID");

  const next = structuredClone(current);
  next.revision += 1;
  next.queueHead = request.queueHead;
  next.blocker = request.blocker;
  next.resume = request.resume;
  next.decisionTxn = request.decisionTxn;
  return compareAndSwap(current, { expectedRevision: request.expectedRevision, next }, activeFeatureId, {
    allowDecisionChange: true,
  });
}

/**
 * Apply the State half of a Result-first close intent. The caller persists the
 * deterministic Result intent before invoking this pure CAS proposal. Replays
 * are accepted both before and after State acknowledgement; no cross-file
 * atomicity is claimed.
 */
export function beginCloseTransition(current, request, activeFeatureId = undefined) {
  const before = validateContinuityState(current, activeFeatureId);
  if (!before.ok || !exactKeys(request, CLOSE_BEGIN_REQUEST_KEYS) || !safeInteger(request.expectedRevision)) {
    return result(false, before.ok ? "CS-REQUEST" : before.code);
  }
  const unsealed = unsealedRefusal(current);
  if (unsealed !== null) return unsealed;
  const digests = sealedDigests(current);
  if (current.closeTransition !== undefined && current.closeTransition !== null) {
    return closeIntentMatches(current.closeTransition, request.intent, request.result)
      ? result(true, "CS-CLOSE-REPLAY", structuredClone(current))
      : result(false, "CS-CLOSE-CONFLICT");
  }
  if (request.expectedRevision !== current.revision || !validCloseIntent(request.intent)
    || !validResultReplacement(current, request.result)
    || current.queueHead === null || current.queueHead.nextAction !== "close"
    || request.intent.expectedRevision !== current.revision
    || !sameAuthorityDigests(request.intent.authorityDigests, {
      prdSha256: digests.prd,
      specSha256: digests.spec,
      resultSha256: digests.result,
    })
  ) return result(false, "CS-CLOSE-INTENT-INVALID");
  const next = structuredClone(current);
  next.revision += 1;
  next.authority.result = request.result;
  next.closeTransition = {
    ...request.intent,
    resultDigest: request.result.sha256,
    phase: "state-cas",
    finalVerify: null,
    delivery: null,
  };
  const cas = compareAndSwap(current, { expectedRevision: request.expectedRevision, next }, activeFeatureId, {
    allowResultAuthorityChange: true,
    allowCloseTransitionChange: true,
  });
  return cas.ok ? result(true, "CS-CLOSE-CAS-APPLIED", cas.state, true) : cas;
}

/** Record a full verify that ran on the exact post-CAS candidate. */
export function recordCloseFinalVerify(current, request, activeFeatureId = undefined) {
  const before = validateContinuityState(current, activeFeatureId);
  if (!before.ok || !exactKeys(request, CLOSE_VERIFY_REQUEST_KEYS) || !safeInteger(request.expectedRevision)) {
    return result(false, before.ok ? "CS-REQUEST" : before.code);
  }
  const transition = current.closeTransition;
  const replay = closeReplay(current, request.expectedRevision, "verified",
    transition !== null && sameJson(transition.finalVerify, request.verify) && transition.resultDigest === request.result?.sha256);
  if (replay) return replay;
  if (request.expectedRevision !== current.revision || transition === null || transition.phase !== "state-cas"
    || !validResultReplacement(current, request.result) || !validCloseVerify(request.verify, transition)) {
    return result(false, "CS-CLOSE-VERIFY-INVALID");
  }
  const next = replaceCloseResult(current, request.result);
  next.closeTransition.phase = "verified";
  next.closeTransition.finalVerify = structuredClone(request.verify);
  const cas = compareAndSwap(current, { expectedRevision: request.expectedRevision, next }, activeFeatureId, {
    allowResultAuthorityChange: true,
    allowCloseTransitionChange: true,
  });
  return cas.ok ? result(true, "CS-CLOSE-VERIFY-RECORDED", cas.state, true) : cas;
}

/** A tracked candidate mutation invalidates final-verify evidence before delivery. */
export function recordCloseCandidateMutation(current, request, activeFeatureId = undefined) {
  const before = validateContinuityState(current, activeFeatureId);
  if (!before.ok || !exactKeys(request, CLOSE_MUTATION_REQUEST_KEYS) || !safeInteger(request.expectedRevision)) {
    return result(false, before.ok ? "CS-REQUEST" : before.code);
  }
  const transition = current.closeTransition;
  if (request.expectedRevision !== current.revision || transition === null
    || !new Set(["state-cas", "verified"]).has(transition.phase)
    || !validResultReplacement(current, request.result)
    || !gitOid(request.candidateCommit) || !gitOid(request.candidateTree)
    || (request.candidateCommit === transition.candidateCommit && request.candidateTree === transition.candidateTree)) {
    return result(false, "CS-CLOSE-MUTATION-INVALID");
  }
  const next = replaceCloseResult(current, request.result);
  next.closeTransition.candidateCommit = request.candidateCommit;
  next.closeTransition.candidateTree = request.candidateTree;
  next.closeTransition.phase = "state-cas";
  next.closeTransition.finalVerify = null;
  next.closeTransition.delivery = null;
  const cas = compareAndSwap(current, { expectedRevision: request.expectedRevision, next }, activeFeatureId, {
    allowResultAuthorityChange: true,
    allowCloseTransitionChange: true,
  });
  return cas.ok ? result(true, "CS-CLOSE-VERIFY-STALE", cas.state, true) : cas;
}

/** Delivery is permitted only after a still-exact final verify. */
export function recordCloseDelivery(current, request, activeFeatureId = undefined) {
  const before = validateContinuityState(current, activeFeatureId);
  if (!before.ok || !exactKeys(request, CLOSE_DELIVERY_REQUEST_KEYS) || !safeInteger(request.expectedRevision)) {
    return result(false, before.ok ? "CS-REQUEST" : before.code);
  }
  const transition = current.closeTransition;
  const replay = closeReplay(current, request.expectedRevision, "delivered",
    transition !== null && transition.delivery?.pushedOid === request.pushedOid && transition.resultDigest === request.result?.sha256);
  if (replay) return replay;
  if (request.expectedRevision !== current.revision || transition === null || transition.phase !== "verified"
    || !validResultReplacement(current, request.result) || request.pushedOid !== transition.candidateCommit) {
    return result(false, "CS-CLOSE-DELIVERY-BLOCKED");
  }
  const next = replaceCloseResult(current, request.result);
  next.closeTransition.phase = "delivered";
  next.closeTransition.delivery = { pushedOid: request.pushedOid, fetchedOid: null };
  const cas = compareAndSwap(current, { expectedRevision: request.expectedRevision, next }, activeFeatureId, {
    allowResultAuthorityChange: true,
    allowCloseTransitionChange: true,
  });
  return cas.ok ? result(true, "CS-CLOSE-DELIVERY-RECORDED", cas.state, true) : cas;
}

/** Record an exact OID fetch-back; the delivery tail cannot change candidate bytes. */
export function recordCloseReadback(current, request, activeFeatureId = undefined) {
  const before = validateContinuityState(current, activeFeatureId);
  if (!before.ok || !exactKeys(request, CLOSE_READBACK_REQUEST_KEYS) || !safeInteger(request.expectedRevision)) {
    return result(false, before.ok ? "CS-REQUEST" : before.code);
  }
  const transition = current.closeTransition;
  const replay = closeReplay(current, request.expectedRevision, "readback",
    transition !== null && transition.delivery?.fetchedOid === request.fetchedOid && transition.resultDigest === request.result?.sha256);
  if (replay) return replay;
  if (request.expectedRevision !== current.revision || transition === null || transition.phase !== "delivered"
    || !validResultReplacement(current, request.result) || request.fetchedOid !== transition.delivery?.pushedOid) {
    return result(false, "CS-CLOSE-READBACK-BLOCKED");
  }
  const next = replaceCloseResult(current, request.result);
  next.closeTransition.phase = "readback";
  next.closeTransition.delivery.fetchedOid = request.fetchedOid;
  const cas = compareAndSwap(current, { expectedRevision: request.expectedRevision, next }, activeFeatureId, {
    allowResultAuthorityChange: true,
    allowCloseTransitionChange: true,
  });
  return cas.ok ? result(true, "CS-CLOSE-READBACK-RECORDED", cas.state, true) : cas;
}

/** Mark a read-back-confirmed transition closed without permitting a delivery-tail mutation. */
export function completeCloseTransition(current, request, activeFeatureId = undefined) {
  const before = validateContinuityState(current, activeFeatureId);
  if (!before.ok || !exactKeys(request, CLOSE_COMPLETE_REQUEST_KEYS) || !safeInteger(request.expectedRevision)) {
    return result(false, before.ok ? "CS-REQUEST" : before.code);
  }
  const transition = current.closeTransition;
  const replay = closeReplay(current, request.expectedRevision, "closed",
    transition !== null && transition.resultDigest === request.result?.sha256);
  if (replay) return replay;
  if (request.expectedRevision !== current.revision || transition === null || transition.phase !== "readback"
    || !validResultReplacement(current, request.result)) return result(false, "CS-CLOSE-COMPLETE-BLOCKED");
  const next = replaceCloseResult(current, request.result);
  next.closeTransition.phase = "closed";
  const cas = compareAndSwap(current, { expectedRevision: request.expectedRevision, next }, activeFeatureId, {
    allowResultAuthorityChange: true,
    allowCloseTransitionChange: true,
  });
  return cas.ok ? result(true, "CS-CLOSE-CLOSED", cas.state, true) : cas;
}

/** Bind a Result-persisted course brief before presenting the course blocker. */
export function recordCourseDecisionBrief(current, request, activeFeatureId = undefined) {
  const before = validateContinuityState(current, activeFeatureId);
  if (!before.ok || !exactKeys(request, COURSE_BRIEF_REQUEST_KEYS) || !safeInteger(request.expectedRevision)) {
    return result(false, before.ok ? "CS-REQUEST" : before.code);
  }
  if (request.expectedRevision !== current.revision || current.queueHead === null || current.queueHead.dispatch !== null || current.blocker !== null
    || current.decisionTxn !== null || !validResultReplacement(current, request.result)) {
    return result(false, "CS-COURSE-BRIEF-STALE");
  }
  const synthetic = structuredClone(current);
  synthetic.authority.result = request.result;
  const budget = retryBudgetOf(current);
  if (current.retryBudget !== undefined || budget.productRetryCount !== 0 || budget.environmentRerouteCount !== 0) {
    synthetic.retryBudget = structuredClone(budget);
  }
  synthetic.queueHead = null;
  synthetic.blocker = request.blocker;
  synthetic.resume = request.resume;
  synthetic.revision += 1;
  if (!validBlocker(request.blocker, synthetic) || request.blocker.type !== "course"
    || request.blocker.decisionBrief === null || !validResume(request.resume, synthetic.revision)) {
    return result(false, "CS-COURSE-BRIEF-INVALID");
  }
  return compareAndSwap(current, { expectedRevision: request.expectedRevision, next: synthetic }, activeFeatureId, {
    allowResultAuthorityChange: true,
  });
}

/** Apply the write-ahead intent's selected state while advancing the Result digest. */
export function applyCourseDecisionIntent(current, request, activeFeatureId = undefined) {
  const before = validateContinuityState(current, activeFeatureId);
  if (!before.ok || !exactKeys(request, COURSE_DECISION_APPLY_KEYS) || !safeInteger(request.expectedRevision)) {
    return result(false, before.ok ? "CS-REQUEST" : before.code);
  }
  if (current.decisionTxn !== null) {
    const sameTxn = exactKeys(request.decisionTxn, DECISION_KEYS)
      && [...DECISION_KEYS].every((key) => current.decisionTxn[key] === request.decisionTxn[key]);
    return request.expectedRevision === current.revision && sameTxn
      && sameJson(current.authority.result, request.result)
      ? result(true, "CS-DECISION-REPLAY")
      : result(false, "CS-DECISION-CONFLICT");
  }
  if (request.expectedRevision !== current.revision || current.blocker === null || !validResultReplacement(current, request.result)
    || !validDecisionTxn(request.decisionTxn, current.revision + 1)
    || request.decisionTxn.preSelectionRevision !== current.revision
    || current.blocker.decisionBrief === null
    || current.blocker.decisionBrief.decisionBriefSha256 !== request.decisionTxn.briefSha256
    || (request.queueHead === null) === (request.blocker === null)
    || !validResume(request.resume, current.revision + 1)) return result(false, "CS-DECISION-INVALID");

  const next = structuredClone(current);
  next.revision += 1;
  next.authority.result = request.result;
  next.queueHead = request.queueHead;
  next.blocker = request.blocker;
  next.resume = request.resume;
  next.decisionTxn = request.decisionTxn;
  return compareAndSwap(current, { expectedRevision: request.expectedRevision, next }, activeFeatureId, {
    allowDecisionChange: true,
    allowResultAuthorityChange: true,
  });
}

/** Clear a matching durable decision receipt and make the selected state dispatchable. */
export function clearDecisionSelection(current, request, activeFeatureId = undefined) {
  const before = validateContinuityState(current, activeFeatureId);
  if (!before.ok || !exactKeys(request, DECISION_CLEAR_KEYS)
    || !safeInteger(request.expectedRevision)
    || !exactKeys(request.receipt, DECISION_RECEIPT_KEYS)) {
    return result(false, before.ok ? "CS-REQUEST" : before.code);
  }
  if (current.decisionTxn === null) return result(false, "CS-NO-DECISION-TXN");
  const txn = current.decisionTxn;
  const receipt = request.receipt;
  if (request.expectedRevision !== current.revision
    || !digest(receipt.receiptSha256)
    || receipt.idempotencyKey !== txn.idempotencyKey
    || receipt.briefSha256 !== txn.briefSha256
    || receipt.intentSha256 !== txn.intentSha256
    || receipt.selectedOptionId !== txn.selectedOptionId
    || receipt.selectedRevision !== txn.selectedRevision
    || receipt.dispatchableRevision !== txn.dispatchableRevision) return result(false, "CS-DECISION-RECEIPT-MISMATCH");

  const next = structuredClone(current);
  next.revision = txn.dispatchableRevision;
  next.decisionTxn = null;
  return compareAndSwap(current, { expectedRevision: request.expectedRevision, next }, activeFeatureId, {
    allowDecisionChange: true,
  });
}

/** Clear a receipt-backed marker while binding the Result that contains that receipt. */
export function clearCourseDecisionReceipt(current, request, activeFeatureId = undefined) {
  const before = validateContinuityState(current, activeFeatureId);
  if (!before.ok || !exactKeys(request, COURSE_DECISION_CLEAR_KEYS)
    || !safeInteger(request.expectedRevision)
    || !exactKeys(request.receipt, DECISION_RECEIPT_KEYS)) {
    return result(false, before.ok ? "CS-REQUEST" : before.code);
  }
  if (current.decisionTxn === null || !validResultReplacement(current, request.result)) return result(false, "CS-NO-DECISION-TXN");
  const txn = current.decisionTxn;
  const receipt = request.receipt;
  if (request.expectedRevision !== current.revision
    || !digest(receipt.receiptSha256)
    || receipt.idempotencyKey !== txn.idempotencyKey
    || receipt.briefSha256 !== txn.briefSha256
    || receipt.intentSha256 !== txn.intentSha256
    || receipt.selectedOptionId !== txn.selectedOptionId
    || receipt.selectedRevision !== txn.selectedRevision
    || receipt.dispatchableRevision !== txn.dispatchableRevision) return result(false, "CS-DECISION-RECEIPT-MISMATCH");
  const next = structuredClone(current);
  next.revision = txn.dispatchableRevision;
  next.authority.result = request.result;
  next.decisionTxn = null;
  return compareAndSwap(current, { expectedRevision: request.expectedRevision, next }, activeFeatureId, {
    allowDecisionChange: true,
    allowResultAuthorityChange: true,
  });
}

function legacyPreimage(current) {
  const normalized = isObject(current) && !Object.hasOwn(current, "closeTransition")
    ? { ...current, closeTransition: null } : current;
  if (!validateContinuityState(normalized, LEGACY_ADOPTION.featureId).ok) return false;
  const digests = sealedDigests(current);
  return digests !== null
    && current.featureId === LEGACY_ADOPTION.featureId
    && current.revision === LEGACY_ADOPTION.revision
    && digests.prd === LEGACY_ADOPTION.prdSha256
    && digests.spec === LEGACY_ADOPTION.specSha256
    && current.authority.result === null
    && current.queueHead.packageId === "continuity-adoption"
    && current.queueHead.actionId === "review-active-feature"
    && current.queueHead.nextAction === "review"
    && current.queueHead.productRetryCount === 0
    && current.queueHead.environmentRerouteCount === 0
    && current.queueHead.dispatch === null
    && current.blocker === null
    && current.acknowledgedFinal === null
    && current.recovery === null
    && current.decisionTxn === null
    && (current.closeTransition === null || !Object.hasOwn(current, "closeTransition"));
}

export function planLegacyContinuityAdoption(current, request = {}) {
  if (!legacyPreimage(current)) return result(false, "CS-LEGACY-PREIMAGE");
  const requestKeys = ["expectedRevision", "currentPrd", "spec", "result", "closeEvidence", "history"];
  const exactArtifact = (value) => exactKeys(value, ARTIFACT_KEYS);
  const exactHistory = (value) => exactKeys(value, new Set(["commit", "path", "sha256"]))
    && gitOid(value.commit) && safePath(value.path) && digest(value.sha256);
  if (!isObject(request) || Object.keys(request).length !== requestKeys.length
    || !requestKeys.every((key) => Object.hasOwn(request, key))
    || !exactArtifact(request.currentPrd) || !exactArtifact(request.spec)
    || !exactArtifact(request.result) || !exactArtifact(request.closeEvidence)
    || !exactHistory(request.history)
    || request.currentPrd.path !== LEGACY_ADOPTION.currentPrdPath
    || request.spec.path !== LEGACY_ADOPTION.specPath
    || request.result.path !== LEGACY_ADOPTION.resultPath
    || request.closeEvidence.path !== LEGACY_ADOPTION.closeEvidencePath
    || request.history.path !== LEGACY_ADOPTION.currentPrdPath
    || request.history.commit !== LEGACY_ADOPTION.historicalPrdCommit
    || request.history.sha256 !== LEGACY_ADOPTION.prdSha256
    || request.currentPrd.sha256 !== LEGACY_ADOPTION.currentPrdSha256
    || request.spec.sha256 !== LEGACY_ADOPTION.specSha256
    || request.result.sha256 !== LEGACY_ADOPTION.resultSha256
    || request.closeEvidence.sha256 !== LEGACY_ADOPTION.closeEvidenceSha256
    || request.expectedRevision !== LEGACY_ADOPTION.revision) {
    return result(false, "CS-LEGACY-BINDING");
  }
  return result(true, "CS-LEGACY-ADOPTION-PLAN", {
    featureId: LEGACY_ADOPTION.featureId,
    expectedRevision: LEGACY_ADOPTION.revision,
    authorityDigests: {
      historicalPrdSha256: LEGACY_ADOPTION.prdSha256,
      currentPrdSha256: LEGACY_ADOPTION.currentPrdSha256,
      specSha256: LEGACY_ADOPTION.specSha256,
      resultSha256: LEGACY_ADOPTION.resultSha256,
    },
  });
}

export function applyLegacyContinuityAdoption(current, request = {}, activeFeatureId = undefined) {
  const planned = planLegacyContinuityAdoption(current, request);
  if (!planned.ok || activeFeatureId !== undefined && activeFeatureId !== LEGACY_ADOPTION.featureId) {
    return result(false, planned.ok ? "CS-LEGACY-FEATURE" : planned.code);
  }
  const next = structuredClone(current);
  next.revision += 1;
  next.authority.prd = structuredClone(request.currentPrd);
  next.authority.result = structuredClone(request.result);
  next.queueHead.nextAction = "close";
  const after = validateContinuityState(
    Object.hasOwn(next, "closeTransition") ? next : { ...next, closeTransition: null },
    LEGACY_ADOPTION.featureId,
  );
  if (!after.ok || next.revision !== current.revision + 1
    || !sameJson(current.runtime, next.runtime) || !sameJson(current.authority.spec, next.authority.spec)
    || !sameJson(current.acknowledgedFinal, next.acknowledgedFinal)
    || next.queueHead.packageId !== current.queueHead.packageId
    || next.queueHead.actionId !== current.queueHead.actionId
    || next.queueHead.productRetryCount !== current.queueHead.productRetryCount
    || next.queueHead.environmentRerouteCount !== current.queueHead.environmentRerouteCount
    || !sameJson(current.queueHead.dispatch, next.queueHead.dispatch)
    || !sameJson(current.blocker, next.blocker) || !sameJson(current.resume, next.resume)
    || !sameJson(current.recovery, next.recovery) || !sameJson(current.decisionTxn, next.decisionTxn)
    || !sameJson(current.capacity, next.capacity) || !sameJson(current.closeTransition, next.closeTransition)
    || next.queueHead.nextAction !== "close") return result(false, after.ok ? "CS-LEGACY-SCOPE" : after.code);
  return result(true, "CS-LEGACY-ADOPTION-APPLIED", next, true);
}
