// SPDX-License-Identifier: SUL-1.0
// Guard module "continuity-state-support" (layer 0), split out of continuity-state.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { computeRunnerNativeContinuationDigest, materializeRunnerNativeContinuation, validateRunnerNativeContinuation } from "./runner-native-continuation.mjs";
import { requireSealedAuthority } from "./authority-seal-reader.mjs";

export const ROOT_KEYS = new Set([
  "schema", "featureId", "revision", "runtime", "authority", "queueHead", "blocker",
  "acknowledgedFinal", "resume", "recovery", "decisionTxn", "capacity",
  "closeTransition",
  "nativeContinuation",
  "retryBudget",
  "resultRetirements",
]);

// C28 (AC-108): the history of Results a declined acceptance retired, newest last. Bounded; the declined feature is corrected, not retired again and again.
const RESULT_RETIREMENT_KEYS = new Set(["path", "sha256", "retiredAt", "reason", "declineRecord"]);

const MAX_RESULT_RETIREMENTS = 16;

const RUNTIME_KEYS = new Set(["humanFacingLanguage", "activeDuty", "sessionCleanup", "documentLanguage"]);

export const SESSION_CLEANUP_KEYS = new Set(["sessionId", "descriptorSha256"]);

export const ARTIFACT_KEYS = new Set(["path", "sha256"]);

const DRAFT_ARTIFACT_KEYS = new Set(["path"]);

// Late binding (docs/adr/draft-late-binding-of-prd-and-spec-at-the-approval.md): `sealed: false` marks a draft, whose
// entries carry a path and no digest. A state without the marker is a sealed package, which is today's behaviour.
export const AUTHORITY_KEYS = new Set(["prd", "spec", "result", "plan", "sealed"]);

const QUEUE_KEYS = new Set([
  "packageId", "actionId", "nextAction", "productRetryCount",
  "environmentRerouteCount", "dispatch",
]);

const RETRY_BUDGET_KEYS = new Set(["productRetryCount", "environmentRerouteCount"]);

const IDENTITY_KEYS = new Set([
  "featureId", "queueRevision", "packageId", "actionId", "dispatchId",
  "attemptId", "authorityDigests", "routeRequestSha256", "mayDelegate",
]);

const IDENTITY_AUTHORITY_KEYS = new Set(["prdSha256", "specSha256", "resultSha256"]);

const BLOCKER_KEYS = new Set(["type", "signature", "resumeCondition", "decisionBrief"]);

const RESUME_CONDITION_KEYS = new Set(["kind", "evidenceSha256"]);

const BRIEF_KEYS = new Set(["decisionBriefId", "decisionBriefSha256", "resultPath"]);

export const ACK_KEYS = new Set(["identity", "resultDigest", "finalOutcome", "integratedRevision"]);

const RESUME_KEYS = new Set(["mode", "sourceRevision", "reasonCode"]);

const RECOVERY_KEYS = new Set([
  "originLaneId", "originDispatchId", "originAttemptId", "environmentEvidenceSha256",
  "sameLaneRetryProhibited", "fallbackStatus", "fallbackLaneId", "fallbackDispatchId",
  "narrowingContractSha256", "originProductRetryCount", "resultDigest", "count",
]);

export const DECISION_KEYS = new Set([
  "idempotencyKey", "briefSha256", "intentSha256", "selectedOptionId",
  "preSelectionRevision", "selectedRevision", "dispatchableRevision", "phase",
]);

const LEGACY_CAPACITY_KEYS = new Set([
  "concurrencyLimit", "reservedCriticSlots", "reservedRecoverySlots", "fallbackPolicy",
]);

const SHARED_CAPACITY_KEYS = new Set([
  "concurrencyLimit", "allocation", "fallbackPolicy",
]);

const CLOSE_TRANSITION_KEYS = new Set([
  "intentId", "expectedRevision", "authorityDigests", "graphSha256",
  "packageBindingsSha256", "resultDigest", "receiptId", "receiptSha256",
  "candidateCommit", "candidateTree", "stage1Verify", "phase", "finalVerify", "delivery",
]);

const CLOSE_INTENT_KEYS = new Set([
  "intentId", "expectedRevision", "authorityDigests", "graphSha256",
  "packageBindingsSha256", "receiptId", "receiptSha256",
  "candidateCommit", "candidateTree", "stage1Verify",
]);

const CLOSE_VERIFY_KEYS = new Set(["commandSha256", "resultSha256", "candidateCommit", "candidateTree"]);

const CLOSE_DELIVERY_KEYS = new Set(["pushedOid", "fetchedOid"]);

export const CLOSE_BEGIN_REQUEST_KEYS = new Set(["expectedRevision", "intent", "result"]);

export const CLOSE_VERIFY_REQUEST_KEYS = new Set(["expectedRevision", "result", "verify"]);

export const CLOSE_MUTATION_REQUEST_KEYS = new Set(["expectedRevision", "result", "candidateCommit", "candidateTree"]);

export const CLOSE_DELIVERY_REQUEST_KEYS = new Set(["expectedRevision", "result", "pushedOid"]);

export const CLOSE_READBACK_REQUEST_KEYS = new Set(["expectedRevision", "result", "fetchedOid"]);

export const CLOSE_COMPLETE_REQUEST_KEYS = new Set(["expectedRevision", "result"]);

export const CAS_KEYS = new Set(["expectedRevision", "next"]);

export const FAILURE_DISPOSITION_REQUEST_KEYS = new Set(["expectedRevision", "evidence", "evidenceSha256"]);

export const FAILURE_EVIDENCE_KEYS = new Set([
  "schema", "identity", "failure", "classificationEvidence", "priorFailureSignatures",
  "failoverAdmission",
]);

export const FAILURE_FAILOVER_ADMISSION_KEYS = new Set([
  "recoverySlotAvailable", "narrowRouteAvailable", "frozenBindingsMatch", "permissionsNarrowed",
  "mayDelegate", "originLaneId", "originDispatchId", "revision", "environmentEvidenceSha256",
  "narrowingContractSha256",
]);

export const SESSION_CLEANUP_BIND_KEYS = new Set(["expectedRevision", "sessionCleanup"]);

export const SESSION_CLEANUP_RELEASE_KEYS = new Set(["expectedRevision", "sessionCleanup"]);

export const RESULT_CLOSE_BIND_KEYS = new Set(["expectedRevision", "result"]);

export const FINAL_REQUEST_KEYS = new Set(["expectedRevision", "observation", "next"]);

export const DECISION_APPLY_KEYS = new Set(["expectedRevision", "decisionTxn", "queueHead", "blocker", "resume"]);

export const DECISION_CLEAR_KEYS = new Set(["expectedRevision", "receipt"]);

export const COURSE_BRIEF_REQUEST_KEYS = new Set(["expectedRevision", "result", "blocker", "resume"]);

export const COURSE_DECISION_APPLY_KEYS = new Set(["expectedRevision", "result", "decisionTxn", "queueHead", "blocker", "resume"]);

export const COURSE_DECISION_CLEAR_KEYS = new Set(["expectedRevision", "result", "receipt"]);

export const DECISION_RECEIPT_KEYS = new Set([
  "idempotencyKey", "briefSha256", "intentSha256", "selectedOptionId",
  "receiptSha256", "selectedRevision", "dispatchableRevision",
]);

const SHA256 = /^[a-f0-9]{64}$/;

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

const BLOCKER_TYPES = new Set(["authority", "security", "scope", "course", "capacity", "product", "environment", "unknown"]);

const NEXT_ACTIONS = new Set(["dispatch", "poll", "retrieve-final", "integrate-final", "review", "correct", "verify", "push", "fetch-back", "advance-package", "close"]);

const RESUME_KINDS = new Set(["po-decision", "evidence-change", "capacity-available", "authority-update", "manual"]);

const RESUME_MODES = new Set(["immediate", "resume-on-next-turn"]);

const RESUME_REASONS = new Set(["active-turn", "host-no-background-wakeup", "po-interrupt", "compact-reload", "blocker"]);

const FALLBACK_STATUSES = new Set(["fallback-pending", "running", "completed", "failed"]);

const FINAL_OUTCOMES = new Set(["succeeded", "failed"]);

const FALLBACK_POLICIES = new Set(["defer", "pre-authorized-mapped-fallback"]);

const HUMAN_FACING_LANGUAGES = new Set(["de", "en"]);

// Optional, additive: the hosted PRD/Spec document's own language, free of the
// operator-facing {de, en} lock above. Wider by design -- any lowercase
// two-letter code -- and validated independently so it can never widen
// HUMAN_FACING_LANGUAGES or the humanFacingLanguage check itself.
const DOCUMENT_LANGUAGE = /^[a-z]{2}$/;

const CLOSE_PHASES = new Set(["state-cas", "verified", "delivered", "readback", "closed"]);

const INTERRUPT_BLOCKER_TYPES = new Set(["authority", "security", "scope"]);

export const CONTINUITY_STATE_MAX_BYTES = 8_192;

export const MAX_STATE_BYTES = CONTINUITY_STATE_MAX_BYTES;

export function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function exactKeys(value, keys) {
  if (!isObject(value)) return false;
  const actual = Object.keys(value);
  return actual.length === keys.size && actual.every((key) => keys.has(key));
}

export function allowedKeys(value, keys, requiredKeys) {
  if (!isObject(value)) return false;
  const actual = Object.keys(value);
  return actual.every((key) => keys.has(key)) && requiredKeys.every((key) => Object.hasOwn(value, key));
}

export function safeInteger(value, min = 0, max = Number.MAX_SAFE_INTEGER) {
  return Number.isSafeInteger(value) && value >= min && value <= max;
}

export function digest(value, nullable = false) {
  return (nullable && value === null) || (typeof value === "string" && SHA256.test(value));
}

export function safeId(value) {
  return typeof value === "string" && SAFE_ID.test(value);
}

export function gitOid(value) {
  return typeof value === "string" && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value);
}

export function safePath(value) {
  if (typeof value !== "string" || value.length < 1 || value.length > 240
    || value.startsWith("/") || value.includes("\\") || value.includes("\0")) return false;
  const parts = value.split("/");
  return parts.every((part) => part.length > 0 && part !== "." && part !== "..");
}

export function validArtifact(value) {
  return exactKeys(value, ARTIFACT_KEYS) && safePath(value.path) && digest(value.sha256);
}

export function validDraftArtifact(value) {
  return exactKeys(value, DRAFT_ARTIFACT_KEYS) && safePath(value.path);
}

/** The digests a state's authority binds, or null for a package that is not sealed. Every digest comparison below goes through it. */
export function sealedDigests(state) {
  const sealed = requireSealedAuthority(state.authority);
  return sealed.ok ? sealed.digests : null;
}

/** The typed refusal of a gate that needs a sealed package: it names the exits so that a draft is never a dead end. */
export function unsealedRefusal(state) {
  const sealed = requireSealedAuthority(state.authority);
  if (sealed.ok) return null;
  return { ok: false, code: "CS-UNSEALED", mutated: false, state: null, exits: sealed.exits, reason: sealed.reason };
}

export function validNativeContinuationBinding(value, state) {
  if (value === undefined || value === null) return true;
  const digests = sealedDigests(state);
  return digests !== null
    && validateRunnerNativeContinuation(value).ok
    && value.subject.featureId === state.featureId
    && value.subject.planSha256 === digests.prd
    && value.subject.specSha256 === digests.spec
    && value.subject.queueRevision <= state.revision;
}

export function validRuntime(value) {
  return allowedKeys(value, RUNTIME_KEYS, ["humanFacingLanguage", "activeDuty"])
    && HUMAN_FACING_LANGUAGES.has(value.humanFacingLanguage)
    && safeId(value.activeDuty)
    && (value.documentLanguage === undefined
      || (typeof value.documentLanguage === "string" && DOCUMENT_LANGUAGE.test(value.documentLanguage)))
    && (value.sessionCleanup === undefined || value.sessionCleanup === null || (exactKeys(value.sessionCleanup, SESSION_CLEANUP_KEYS)
      && safeId(value.sessionCleanup.sessionId)
      && digest(value.sessionCleanup.descriptorSha256)));
}

export function validIdentity(value) {
  return exactKeys(value, IDENTITY_KEYS)
    && safeId(value.featureId)
    && safeInteger(value.queueRevision)
    && [value.packageId, value.actionId, value.dispatchId, value.attemptId].every(safeId)
    && exactKeys(value.authorityDigests, IDENTITY_AUTHORITY_KEYS)
    && digest(value.authorityDigests.prdSha256)
    && digest(value.authorityDigests.specSha256)
    && digest(value.authorityDigests.resultSha256, true)
    && digest(value.routeRequestSha256)
    && value.mayDelegate === false;
}

export function sameIdentity(left, right) {
  return left.featureId === right.featureId
    && left.queueRevision === right.queueRevision
    && left.packageId === right.packageId
    && left.actionId === right.actionId
    && left.dispatchId === right.dispatchId
    && left.attemptId === right.attemptId
    && left.authorityDigests.prdSha256 === right.authorityDigests.prdSha256
    && left.authorityDigests.specSha256 === right.authorityDigests.specSha256
    && left.authorityDigests.resultSha256 === right.authorityDigests.resultSha256
    && left.routeRequestSha256 === right.routeRequestSha256
    && left.mayDelegate === right.mayDelegate;
}

export function validQueueHead(value, state) {
  if (!exactKeys(value, QUEUE_KEYS)
    || !safeId(value.packageId)
    || !safeId(value.actionId)
    || !NEXT_ACTIONS.has(value.nextAction)
    || !safeInteger(value.productRetryCount, 0, 1)
    || !safeInteger(value.environmentRerouteCount, 0, 1)
    || (value.dispatch !== null && !validIdentity(value.dispatch))) return false;
  if (value.dispatch === null) return true;
  const digests = sealedDigests(state);
  return digests !== null
    && value.dispatch.featureId === state.featureId
    && value.dispatch.packageId === value.packageId
    && value.dispatch.actionId === value.actionId
    && value.dispatch.queueRevision === state.revision
    && value.dispatch.authorityDigests.prdSha256 === digests.prd
    && value.dispatch.authorityDigests.specSha256 === digests.spec
    && value.dispatch.authorityDigests.resultSha256 === digests.result;
}

export function retryBudgetOf(state) {
  if (state.retryBudget !== undefined) return state.retryBudget;
  if (state.queueHead !== null) return {
    productRetryCount: state.queueHead.productRetryCount,
    environmentRerouteCount: state.queueHead.environmentRerouteCount,
  };
  return { productRetryCount: 0, environmentRerouteCount: 0 };
}

export function validRetryBudget(value, state) {
  if (value === undefined) return true;
  if (!exactKeys(value, RETRY_BUDGET_KEYS)
    || !safeInteger(value.productRetryCount, 0, 1)
    || !safeInteger(value.environmentRerouteCount, 0, 1)) return false;
  return state.queueHead === null
    || (state.queueHead.productRetryCount === value.productRetryCount
      && state.queueHead.environmentRerouteCount === value.environmentRerouteCount);
}

function validDecisionBrief(value) {
  return value === null || (exactKeys(value, BRIEF_KEYS)
    && safeId(value.decisionBriefId)
    && digest(value.decisionBriefSha256)
    && safePath(value.resultPath));
}

export function validBlocker(value, state) {
  return exactKeys(value, BLOCKER_KEYS)
    && BLOCKER_TYPES.has(value.type)
    && safeId(value.signature)
    && exactKeys(value.resumeCondition, RESUME_CONDITION_KEYS)
    && RESUME_KINDS.has(value.resumeCondition.kind)
    && digest(value.resumeCondition.evidenceSha256, true)
    && validDecisionBrief(value.decisionBrief)
    && (value.decisionBrief === null || (value.type === "course"
      && state.authority.result !== null
      && value.decisionBrief.resultPath === state.authority.result.path));
}

export function validAcknowledgedFinal(value, state) {
  return value === null || (exactKeys(value, ACK_KEYS)
    && validIdentity(value.identity)
    && digest(value.resultDigest)
    && FINAL_OUTCOMES.has(value.finalOutcome)
    && safeInteger(value.integratedRevision)
    && value.identity.featureId === state.featureId
    && value.integratedRevision === value.identity.queueRevision + 1
    && value.integratedRevision <= state.revision);
}

export function validResume(value, revision) {
  return exactKeys(value, RESUME_KEYS)
    && RESUME_MODES.has(value.mode)
    && safeInteger(value.sourceRevision)
    && value.sourceRevision <= revision
    && RESUME_REASONS.has(value.reasonCode)
    && (value.mode !== "resume-on-next-turn" || value.reasonCode !== "active-turn");
}

export function validRecovery(value, state) {
  if (value === null) return true;
  if (!exactKeys(value, RECOVERY_KEYS)
    || ![value.originLaneId, value.originDispatchId, value.originAttemptId, value.fallbackLaneId, value.fallbackDispatchId].every(safeId)
    || value.originLaneId === value.fallbackLaneId
    || value.originDispatchId === value.fallbackDispatchId
    || !digest(value.environmentEvidenceSha256)
    || value.sameLaneRetryProhibited !== true
    || !FALLBACK_STATUSES.has(value.fallbackStatus)
    || !digest(value.narrowingContractSha256)
    || !safeInteger(value.originProductRetryCount, 0, 1)
    || !digest(value.resultDigest, true)
    || value.count !== 1) return false;
  if (state.queueHead !== null) {
    return value.fallbackStatus !== "failed"
      && state.queueHead.environmentRerouteCount === 1
      && state.queueHead.productRetryCount === value.originProductRetryCount
      && state.queueHead.dispatch !== null
      && state.queueHead.dispatch.dispatchId === value.fallbackDispatchId;
  }
  return value.fallbackStatus === "failed"
    && state.blocker !== null
    && new Set(["course", "capacity", "product", "environment"]).has(state.blocker.type);
}

export function validDecisionTxn(value, revision) {
  return value === null || (exactKeys(value, DECISION_KEYS)
    && [value.idempotencyKey, value.selectedOptionId].every(safeId)
    && digest(value.briefSha256)
    && digest(value.intentSha256)
    && safeInteger(value.preSelectionRevision)
    && safeInteger(value.selectedRevision)
    && safeInteger(value.dispatchableRevision)
    && value.selectedRevision === value.preSelectionRevision + 1
    && value.dispatchableRevision === value.selectedRevision + 1
    && revision === value.selectedRevision
    && value.phase === "state-applied");
}

export function normalizeContinuityCapacity(value) {
  const legacy = exactKeys(value, LEGACY_CAPACITY_KEYS)
    && value.reservedCriticSlots === 1
    && value.reservedRecoverySlots === 1;
  const shared = exactKeys(value, SHARED_CAPACITY_KEYS)
    && value.allocation === "shared";
  if ((!legacy && !shared)
    || !safeInteger(value.concurrencyLimit, 2, 64)
    || !FALLBACK_POLICIES.has(value.fallbackPolicy)) {
    return { ok: false, code: "CS-CAPACITY-SHAPE" };
  }
  return {
    ok: true,
    capacity: {
      concurrencyLimit: value.concurrencyLimit,
      allocation: "shared",
      fallbackPolicy: value.fallbackPolicy,
    },
  };
}

export function validCapacity(value) {
  return normalizeContinuityCapacity(value).ok;
}

function validAuthorityDigests(value) {
  return exactKeys(value, IDENTITY_AUTHORITY_KEYS)
    && digest(value.prdSha256)
    && digest(value.specSha256)
    && digest(value.resultSha256, true);
}

export function sameAuthorityDigests(left, right) {
  return validAuthorityDigests(left) && validAuthorityDigests(right)
    && left.prdSha256 === right.prdSha256
    && left.specSha256 === right.specSha256
    && left.resultSha256 === right.resultSha256;
}

function validCloseIntentFields(value) {
  return isObject(value)
    && safeId(value.intentId)
    && safeInteger(value.expectedRevision)
    && validAuthorityDigests(value.authorityDigests)
    && digest(value.graphSha256)
    && digest(value.packageBindingsSha256)
    && safeId(value.receiptId)
    && digest(value.receiptSha256)
    && gitOid(value.candidateCommit)
    && gitOid(value.candidateTree)
    && validStageVerify(value.stage1Verify);
}

export function validCloseIntent(value) {
  return exactKeys(value, CLOSE_INTENT_KEYS) && validCloseIntentFields(value);
}

function validStageVerify(value) {
  return exactKeys(value, CLOSE_VERIFY_KEYS)
    && digest(value.commandSha256)
    && digest(value.resultSha256)
    && gitOid(value.candidateCommit)
    && gitOid(value.candidateTree);
}

export function validCloseVerify(value, transition) {
  return exactKeys(value, CLOSE_VERIFY_KEYS)
    && digest(value.commandSha256)
    && digest(value.resultSha256)
    && value.commandSha256 === transition.stage1Verify.commandSha256
    && value.candidateCommit === transition.candidateCommit
    && value.candidateTree === transition.candidateTree;
}

function validCloseDelivery(value) {
  return exactKeys(value, CLOSE_DELIVERY_KEYS)
    && gitOid(value.pushedOid)
    && (value.fetchedOid === null || gitOid(value.fetchedOid));
}

export function validCloseTransition(value, state) {
  if (value === undefined || value === null) return true;
  const digests = sealedDigests(state);
  if (digests === null
    || !exactKeys(value, CLOSE_TRANSITION_KEYS)
    || !validCloseIntentFields(value)
    || !CLOSE_PHASES.has(value.phase)
    || value.authorityDigests.prdSha256 !== digests.prd
    || value.authorityDigests.specSha256 !== digests.spec
    || digests.result === null
    || value.resultDigest !== digests.result
    || value.expectedRevision >= state.revision) return false;
  if (value.phase === "state-cas") return value.finalVerify === null && value.delivery === null;
  if (!validCloseVerify(value.finalVerify, value)) return false;
  if (value.phase === "verified") return value.delivery === null;
  if (!validCloseDelivery(value.delivery)) return false;
  if (value.delivery.pushedOid !== value.candidateCommit) return false;
  if (value.phase === "delivered") return value.delivery.fetchedOid === null;
  return value.delivery.fetchedOid === value.delivery.pushedOid;
}

export function result(ok, code, state = null, mutated = false) {
  return { ok, code, mutated, state };
}

export function validResultRetirements(value) {
  return value === undefined || (Array.isArray(value) && value.length <= MAX_RESULT_RETIREMENTS && value.every((entry) => exactKeys(entry, RESULT_RETIREMENT_KEYS)
    && safePath(entry.path) && digest(entry.sha256) && typeof entry.retiredAt === "string" && Number.isFinite(Date.parse(entry.retiredAt))
    && entry.reason === "declined-acceptance" && validArtifact(entry.declineRecord)));
}

export function sameAcknowledgement(left, right) {
  if (left === null || right === null) return left === right;
  return sameIdentity(left.identity, right.identity)
    && left.resultDigest === right.resultDigest
    && left.finalOutcome === right.finalOutcome
    && left.integratedRevision === right.integratedRevision;
}

export function sameDecisionTxn(left, right) {
  if (left === null || right === null) return left === right;
  return exactKeys(left, DECISION_KEYS)
    && exactKeys(right, DECISION_KEYS)
    && [...DECISION_KEYS].every((key) => left[key] === right[key]);
}

export function sameJson(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

export function interruptRetainsWork(current, next) {
  if (next.resume.reasonCode !== "po-interrupt") return true;
  const createsTypedBlocker = current.queueHead !== null
    && current.blocker === null
    && next.queueHead === null
    && next.blocker !== null
    && INTERRUPT_BLOCKER_TYPES.has(next.blocker.type);
  const workRetained = createsTypedBlocker
    || (sameJson(current.queueHead, next.queueHead) && sameJson(current.blocker, next.blocker));
  return workRetained
    && sameJson(current.acknowledgedFinal, next.acknowledgedFinal)
    && sameJson(current.recovery, next.recovery)
    && sameJson(current.decisionTxn, next.decisionTxn)
    && sameJson(current.capacity, next.capacity);
}

/* A selected stop/defer is Result-owned, but State carries this bounded
 * disposition projection so generic CAS cannot auto-resume it.  A separately
 * authorized transition must use a dedicated command, never the generic writer. */
export function retainsCourseDisposition(current, next) {
  const blocker = current.blocker;
  if (blocker === null || blocker.type !== "course"
    || !/^(?:stop|defer)-[a-f0-9]{32}$/.test(blocker.signature)) return true;
  return next.queueHead === null && sameJson(next.blocker, blocker);
}

export function refreshNativeContinuation(current, event, adapterResult, reasonCode = "active-goal-retained", reasonEvidenceSha256 = null, resolution = null) {
  if (!validateRunnerNativeContinuation(current).ok) return { ok: false, code: "RNC-SCHEMA", continuation: null };
  const request = {
    ok: true,
    request: {
      continuationId: current.continuationId,
      subject: structuredClone(current.subject),
      objective: structuredClone(current.objective),
      acceptance: structuredClone(current.acceptance),
      evidence: structuredClone(current.evidence),
      progress: structuredClone(current.progress),
      runner: structuredClone(current.runner),
    },
  };
  const retainedResolution = resolution ?? current.resolution;
  const materialized = materializeRunnerNativeContinuation({
    request,
    generation: current.generation.number,
    adapterResult,
    observedAt: adapterResult?.readback?.observedAt,
    reasonCode: retainedResolution !== null && resolution === null ? current.reason.code : reasonCode,
    reasonEvidenceSha256: reasonEvidenceSha256 ?? current.reason.evidenceSha256,
    resolution: retainedResolution,
  });
  if (!materialized.ok) return materialized;
  const continuation = materialized.continuation;
  if (continuation.status !== "active") {
    continuation.terminal = { ...continuation.terminal, atRevision: event.atRevision };
    continuation.recordSha256 = computeRunnerNativeContinuationDigest(continuation);
  }
  return validateRunnerNativeContinuation(continuation).ok
    ? { ok: true, code: "RNC-REFRESH", continuation }
    : { ok: false, code: "RNC-SCHEMA", continuation: null };
}

export function adapterAck(acknowledgedFinal) {
  if (acknowledgedFinal === null) return null;
  return {
    identity: acknowledgedFinal.identity,
    resultDigest: acknowledgedFinal.resultDigest,
    finalOutcome: acknowledgedFinal.finalOutcome,
  };
}

export function observationIsSupersededOrigin(current, observation) {
  return current.recovery !== null
    && isObject(observation)
    && isObject(observation.identity)
    && observation.identity.dispatchId === current.recovery.originDispatchId
    && observation.identity.attemptId === current.recovery.originAttemptId;
}

export function validResultReplacement(current, result) {
  return current.authority.result !== null
    && validArtifact(result)
    && result.path === current.authority.result.path
    && result.sha256 !== current.authority.result.sha256;
}

export function closeIntentMatches(transition, intent, resultArtifact) {
  return transition !== null
    && validCloseIntent(intent)
    && transition.intentId === intent.intentId
    && transition.expectedRevision === intent.expectedRevision
    && sameAuthorityDigests(transition.authorityDigests, intent.authorityDigests)
    && transition.graphSha256 === intent.graphSha256
    && transition.packageBindingsSha256 === intent.packageBindingsSha256
    && transition.receiptId === intent.receiptId
    && transition.receiptSha256 === intent.receiptSha256
    && transition.candidateCommit === intent.candidateCommit
    && transition.candidateTree === intent.candidateTree
    && sameJson(transition.stage1Verify, intent.stage1Verify)
    && transition.resultDigest === resultArtifact?.sha256;
}

export function closeReplay(current, expectedRevision, phase, matches) {
  return matches && current.closeTransition?.phase === phase
    && (expectedRevision === current.revision || expectedRevision === current.closeTransition.expectedRevision)
    ? result(true, "CS-CLOSE-REPLAY", structuredClone(current))
    : null;
}

export function replaceCloseResult(current, resultArtifact) {
  const next = structuredClone(current);
  next.revision += 1;
  next.authority.result = resultArtifact;
  next.closeTransition.resultDigest = resultArtifact.sha256;
  return next;
}

// AC-047-27: the sole legacy continuity adoption transition.  This is
// intentionally separate from the generic CAS path so ordinary callers cannot
// widen authority or adopt an arbitrary Result.
export const LEGACY_ADOPTION = Object.freeze({
  featureId: "codex-onboarding-0.4.5",
  revision: 3,
  prdSha256: "9825ca78a3765dc71ee2793ef9f84f2eaf998bf297086d869be3562d792cdb94",
  specSha256: "5a95aa55b393a88e0d7ab1a8006957fc04d80bcae24399b40f3ffa8e4eb3cf70",
  currentPrdSha256: "217eff325fffa5d82d5d49f31883c426dca74c42879aaae0a70da87be8e492ae",
  resultSha256: "ceed30ddce48d921f2afbbb44d02a3fe5301302ad07fab3f41dfbc149f657b73",
  currentPrdPath: "specs/2026-07-25-codex-onboarding-0.4.5/prd_codex-onboarding-0.4.5.md",
  specPath: "specs/2026-07-25-codex-onboarding-0.4.5/spec.md",
  resultPath: "specs/2026-07-25-codex-onboarding-0.4.5/result.md",
  historicalPrdCommit: "7a62a4ef9febba844cf5be8a659177b37c6a5da5",
  closeEvidencePath: "specs/2026-07-25-codex-onboarding-0.4.5/legacy-continuity-close-evidence.md",
  closeEvidenceSha256: "8fe8c79f464e2a3f93f2e300fb6e74cccf6791f5920f4a857597f516d97917a1",
  releaseTag: "v0.4.6",
  releaseCommit: "9d1b3dc108eb77629ace5b82002120f5539abd8d",
  releaseTree: "282a8b5c5b0581e042985bfb373a66be0eb2d08b",
  releaseTagObject: "78359ae1ba7e0194111e531c060db615e4994e40",
});

export const LEGACY_CONTINUITY_ADOPTION = LEGACY_ADOPTION;

export const CONTINUITY_STATE_CODES = Object.freeze([
  "CS-RESULT-CLOSE-REQUEST", "CS-RESULT-CLOSE-PREIMAGE",
  "CS-RESULT-CLOSE-CONFLICT", "CS-RESULT-CLOSE-REPLAY",
  "CS-RESULT-CLOSE-APPLIED", "CS-RESULT-CLOSE-SCOPE",
  "CS-LEGACY-PREIMAGE", "CS-LEGACY-BINDING", "CS-LEGACY-FEATURE", "CS-LEGACY-SCOPE",
  "CS-LEGACY-ADOPTION-PLAN", "CS-LEGACY-ADOPTION-APPLIED",
  "CS-INVALID", "CS-STATE-BUDGET", "CS-VALID", "CS-REQUEST", "CS-STALE",
  "CS-FAILURE-DISPOSITION-REQUEST", "CS-FAILURE-DISPOSITION-PREIMAGE",
  "CS-FAILURE-EVIDENCE", "CS-FAILURE-EVIDENCE-UNRECOGNIZED",
  "CS-PRODUCT-RETRY-BUDGET", "CS-ENVIRONMENT-REROUTE-BUDGET",
  "CS-PRODUCT-RETRY-ADMITTED", "CS-ENVIRONMENT-REROUTE-UNAVAILABLE",
  "CS-SESSION-CLEANUP-REQUEST", "CS-SESSION-CLEANUP-ALREADY-BOUND",
  "CS-SESSION-CLEANUP-PROTECTED", "CS-SESSION-CLEANUP-TOO-LATE",
  "CS-SESSION-CLEANUP-BOUND",
  "CS-SESSION-CLEANUP-RELEASE-REQUEST", "CS-SESSION-CLEANUP-ALREADY-RELEASED",
  "CS-SESSION-CLEANUP-RELEASE-TOO-LATE", "CS-SESSION-CLEANUP-RELEASED",
  "CS-REVISION-OVERFLOW", "CS-REVISION", "CS-CAS-APPLIED", "CS-NO-DISPATCH",
  "CS-SUPERSEDED-ORIGIN-FINAL", "CS-RUNNING", "CS-COMPLETED-UNDELIVERED",
  "CS-HOST-FAILED", "CS-DUPLICATE-FINAL", "CS-FINAL-REJECTED",
  "CS-ACK-MISMATCH", "CS-FINAL-INTEGRATED", "CS-DECISION-PENDING", "CS-BLOCKED", "CS-NOT-DISPATCH-ACTION",
  "CS-DISPATCHABLE", "CS-DECISION-REPLAY", "CS-DECISION-CONFLICT",
  "CS-DECISION-INVALID", "CS-NO-DECISION-TXN", "CS-DECISION-RECEIPT-MISMATCH", "CS-PROTECTED-ACK", "CS-PROTECTED-DECISION",
  "CS-COURSE-BRIEF-STALE", "CS-COURSE-BRIEF-INVALID",
  "CS-COURSE-DISPOSITION-PROTECTED",
  "CS-PROTECTED-FINAL-FIELDS",
  "CS-PROTECTED-AUTHORITY",
  "CS-PROTECTED-RETRY-COUNTERS",
  "CS-PROTECTED-CLOSE-TRANSITION",
  "CS-INTERRUPT-DRIFT",
  "CS-CLOSE-REPLAY", "CS-CLOSE-CONFLICT", "CS-CLOSE-INTENT-INVALID",
  "CS-CLOSE-CAS-APPLIED", "CS-CLOSE-VERIFY-INVALID", "CS-CLOSE-VERIFY-RECORDED",
  "CS-CLOSE-MUTATION-INVALID", "CS-CLOSE-VERIFY-STALE", "CS-CLOSE-DELIVERY-BLOCKED",
  "CS-CLOSE-DELIVERY-RECORDED", "CS-CLOSE-READBACK-BLOCKED",
  "CS-CLOSE-READBACK-RECORDED", "CS-CLOSE-COMPLETE-BLOCKED", "CS-CLOSE-CLOSED",
]);

// C28 (AC-108, WSL run): the three heads the Pipeline itself creates when it opens a feature (onboarding, kickoff promotion, adoption) are planning entries. No transition advances them on plan
// approval, so one can legitimately lag once the feature has left design. A reader labels such a head instead of presenting it as the next action; a head with a live dispatch never lags.
export const PLANNING_ENTRY_PACKAGES = Object.freeze(["initial-planning", "kickoff-promotion", "continuity-adoption"]);

export function queueHeadLag(continuity, phase) {
  const head = continuity?.queueHead;
  if (head === null || typeof head !== "object" || typeof phase !== "string" || phase === "design" || head.dispatch !== null) return null;
  return PLANNING_ENTRY_PACKAGES.includes(head.packageId) ? { status: "lagging", packageId: head.packageId, actionId: head.actionId, phase } : null;
}
