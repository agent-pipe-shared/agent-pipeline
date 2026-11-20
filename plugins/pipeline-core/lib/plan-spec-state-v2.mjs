// SPDX-License-Identifier: SUL-1.0

/**
 * Pure HAW-0 state transitions for binding an existing approval to its Spec
 * and for recording a bound revocation. The pipeline-state writer owns locks,
 * filesystem I/O and command routing; this module owns only closed values.
 */
import { createHash } from "node:crypto";
import { readAuthoritySeal } from "./authority-seal-reader.mjs";
import { validateContinuityState } from "./continuity-state.mjs";
import { validateDesignApprovalBinding } from "./design-approval-binding.mjs";
// The schema constants, validators and lifecycle derivation, and the submit/cancel/approve/seal/reopen/retire/enter
// transitions, live in the plan-spec-state-v2-*.mjs part files; this path stays the facade and re-exports every name
// they exported.
import { APPROVAL_SCHEMA, HUMAN_APPROVAL_SCHEMA, REVOCATION_SCHEMA, SHA256, STATE_SCHEMA, appendPhaseHistory, currentStateMatches, derivePlanLifecycle, equalCanonical, fail, hasExactKeys, isCanonicalIso, isNonBlankString, isPlainObject, matchingAuthority, matchingRevocation, sha256CanonicalJson, validCurrentPlanApproval, validHumanDecisionReference, validLegacyApproval, validPlanSubmission, validPreviousCurrentPlanApproval, validStateForAuthority, validV2Approval, validV2Revocation, validV3Approval } from "./plan-spec-state-v2-schema.mjs";
export { CURRENT_APPROVAL_SCHEMA, PLAN_CANCELLATION_HISTORY_MAX_BYTES, PLAN_CANCELLATION_HISTORY_MAX_RECEIPTS, PLAN_CANCELLATION_HISTORY_SCHEMA, PLAN_CANCELLATION_SCHEMA, PLAN_INVALIDATION_SCHEMA, PLAN_LIFECYCLE_STATUSES, PLAN_MIXED_STATE_RECOVERY_SCHEMA, PLAN_SUBMISSION_SCHEMA, RETAINED_APPROVAL_SCHEMA, appendPhaseHistory, canonicalJson, derivePlanLifecycle, sha256CanonicalJson, validCurrentPlanApproval, validPlanCancellation, validPlanInvalidation, validPlanMixedStateRecovery, validPlanSubmission, validPreviousCurrentPlanApproval } from "./plan-spec-state-v2-schema.mjs";
export { approveSubmittedPlan, cancelMixedPlanState, cancelSubmittedPlan, enterPlanImplementation, reopenPlanDesign, retireEnrollmentPlan, sealCurrentPlanApproval, submitPlan } from "./plan-spec-state-v2-transitions.mjs";

export const LEGACY_V2_REVOCATION_RECOVERY_SCHEMA = "pipeline.plan-legacy-v2-revocation-recovery.v1";
export const LEGACY_V2_REVOCATION_RECOVERY_CLASS = "legacy-v2-revocation-implementation-to-design";
const LEGACY_V2_RECOVERY_KEYS = [
  "schema",
  "recoveryClass",
  "recoveredBy",
  "recoveredAt",
  "preimageSha256",
];
// The historical V2 writer predates submissions/invalidation.  These are the
// only stable State envelope fields it could carry alongside the defective
// approval/revocation pair.  New or unrecognised fields are not passive here:
// accepting one could overwrite a later recovery receipt or reinterpret a
// newer State shape as this narrow historical case.
const LEGACY_V2_RECOVERY_STATE_KEYS = new Set([
  "schema",
  "activeFeature",
  "planApproved",
  "planApproval",
  "planRevocation",
  "continuity",
  "updatedAt",
  "closedFeatures",
  "pushApproval",
  "deployApprovals",
]);

function validLegacyV2RevocationRecovery(value) {
  return hasExactKeys(value, LEGACY_V2_RECOVERY_KEYS)
    && value.schema === LEGACY_V2_REVOCATION_RECOVERY_SCHEMA
    && value.recoveryClass === LEGACY_V2_REVOCATION_RECOVERY_CLASS
    && isNonBlankString(value.recoveredBy)
    && isCanonicalIso(value.recoveredAt)
    && SHA256.test(value.preimageSha256);
}

function exactLegacyV2RecoveryStateEnvelope(state) {
  if (!isPlainObject(state)
    || state.schema !== STATE_SCHEMA
    || !Object.keys(state).every((key) => LEGACY_V2_RECOVERY_STATE_KEYS.has(key))) return false;
  if (Object.prototype.hasOwnProperty.call(state, "updatedAt") && !isCanonicalIso(state.updatedAt)) return false;
  if (Object.prototype.hasOwnProperty.call(state, "closedFeatures") && !Array.isArray(state.closedFeatures)) return false;
  if (Object.prototype.hasOwnProperty.call(state, "pushApproval") && !isPlainObject(state.pushApproval)) return false;
  return !(Object.prototype.hasOwnProperty.call(state, "deployApprovals") && !Array.isArray(state.deployApprovals));
}

function legacyV2RevocationRecoveryPostimage(state, { by, at, preimageSha256 }) {
  const next = {
    ...state,
    planApproved: false,
    activeFeature: {
      ...state.activeFeature,
      phase: "design",
      phaseHistory: appendPhaseHistory(state.activeFeature, "design", at),
    },
    planRecovery: {
      schema: LEGACY_V2_REVOCATION_RECOVERY_SCHEMA,
      recoveryClass: LEGACY_V2_REVOCATION_RECOVERY_CLASS,
      recoveredBy: by,
      recoveredAt: at,
      preimageSha256,
    },
  };
  delete next.planApproval;
  delete next.planRevocation;
  return next;
}

/**
 * Narrow recovery for the sole historical writer defect that emitted a valid
 * V2 revocation while leaving its feature in implementation. This never
 * generalizes to arbitrary state repair: the exact legacy shape is required.
 */
export function planLegacyV2RevocationRecovery({
  state,
  expectedStateSha256,
  by,
  at,
}) {
  if (!currentStateMatches(state, expectedStateSha256)) return fail("PS-V2-LEGACY-RECOVERY-STATE-STALE");
  if (!isNonBlankString(by) || !isCanonicalIso(at)) return fail("PS-V2-LEGACY-RECOVERY-REQUEST-INVALID");

  const preimageSha256 = sha256CanonicalJson(state);
  if (
    !exactLegacyV2RecoveryStateEnvelope(state)
    ||
    state?.planSubmission !== undefined
    || state?.planInvalidation !== undefined
    || state?.planApproved !== false
    || state?.activeFeature?.phase !== "implementation"
    || !validV2Approval(state?.planApproval)
    || !validV2Revocation(state?.planRevocation)
    || !matchingRevocation(state.planRevocation, state.planApproval)
    || state.activeFeature.planPath !== state.planApproval.poGateAuthority.planPath
    || !validateContinuityState(state.continuity, state.activeFeature.id).ok
  ) return fail("PS-V2-LEGACY-RECOVERY-INELIGIBLE");

  const nextState = legacyV2RevocationRecoveryPostimage(state, { by, at, preimageSha256 });
  return {
    ok: true,
    recoveryClass: LEGACY_V2_REVOCATION_RECOVERY_CLASS,
    preimageSha256,
    postimageSha256: sha256CanonicalJson(nextState),
    state: nextState,
  };
}

/** Apply/readback verifier for the digest-bound legacy recovery plan. */
export function applyLegacyV2RevocationRecovery({
  state,
  expectedPreimageSha256,
  expectedPostimageSha256,
  by,
  at,
}) {
  if (!SHA256.test(expectedPreimageSha256 ?? "") || !SHA256.test(expectedPostimageSha256 ?? "")) {
    return fail("PS-V2-LEGACY-RECOVERY-PLAN-INVALID");
  }
  if (!isNonBlankString(by) || !isCanonicalIso(at)) return fail("PS-V2-LEGACY-RECOVERY-REQUEST-INVALID");
  if (sha256CanonicalJson(state) === expectedPostimageSha256
    && state?.planApproved === false
    && state?.activeFeature?.phase === "design"
    && state.planApproval === undefined
    && state.planRevocation === undefined
    && validLegacyV2RevocationRecovery(state.planRecovery)
    && state.planRecovery.recoveredBy === by
    && state.planRecovery.recoveredAt === at
    && state.planRecovery.preimageSha256 === expectedPreimageSha256) {
    return { ok: true, replay: true, state };
  }
  const planned = planLegacyV2RevocationRecovery({
    state,
    expectedStateSha256: expectedPreimageSha256,
    by,
    at,
  });
  if (!planned.ok) return planned;
  if (planned.postimageSha256 !== expectedPostimageSha256) return fail("PS-V2-LEGACY-RECOVERY-POSTIMAGE-STALE");
  return { ok: true, replay: false, state: planned.state };
}

/**
 * Atomically-ready pure transition from one exact legacy plan approval to v2.
 * Callers must apply the returned state under their existing writer lock.
 */
export function bindPlanSpecApproval({
  state,
  expectedStateSha256,
  poGateAuthority,
  expectedPlanSha256,
  expectedSpecSha256,
  by,
  at,
}) {
  if (!currentStateMatches(state, expectedStateSha256)) return fail("PS-V2-STATE-STALE");
  if (!matchingAuthority(poGateAuthority, expectedPlanSha256, expectedSpecSha256)) return fail("PS-V2-AUTHORITY-INVALID");
  if (!validStateForAuthority(state, poGateAuthority) || state.planApproved !== true) return fail("PS-V2-APPROVAL-INVALID");
  if (!isNonBlankString(by) || !isCanonicalIso(at)) return fail("PS-V2-BIND-REQUEST-INVALID");
  if (Object.prototype.hasOwnProperty.call(state, "planRevocation")) return fail("PS-V2-REVOCATION-CONFLICT");

  const approval = state.planApproval;
  if (validV2Approval(approval)) {
    if (
      !equalCanonical(approval.poGateAuthority, poGateAuthority)
      || approval.specBoundBy !== by
      || approval.specBoundAt !== at
    ) return fail("PS-V2-BIND-CONFLICT");
    return { ok: true, replay: true, state, approval };
  }
  if (!validLegacyApproval(approval)) return fail("PS-V2-LEGACY-APPROVAL-INVALID");

  const bound = {
    schema: APPROVAL_SCHEMA,
    approvedBy: approval.approvedBy,
    approvedAt: approval.approvedAt,
    specBoundBy: by,
    specBoundAt: at,
    poGateAuthority,
  };
  return {
    ok: true,
    replay: false,
    state: { ...state, planApproved: true, planApproval: bound },
    approval: bound,
  };
}

/**
 * Ledger-first v3 plan-approval transition. The mutable projection preserves
 * the exact authority reference, while a reader independently resolves it.
 * Cyborg integration point: the caller must supply a reference that was bound
 * to Cyborg's verified-human-attestation receipt at the admission boundary;
 * this pure state transition must not attempt identity verification itself.
 */
export function bindPlanSpecApprovalWithHumanDecision({
  state,
  expectedStateSha256,
  poGateAuthority,
  expectedPlanSha256,
  expectedSpecSha256,
  humanDecision,
  by,
  at,
}) {
  if (!currentStateMatches(state, expectedStateSha256)) return fail("PS-V3-STATE-STALE");
  if (!matchingAuthority(poGateAuthority, expectedPlanSha256, expectedSpecSha256)) return fail("PS-V3-AUTHORITY-INVALID");
  if (!validHumanDecisionReference(humanDecision) || humanDecision.checkpoint.repositoryFingerprint !== poGateAuthority.repositoryFingerprint) return fail("PS-V3-HUMAN-DECISION-INVALID");
  if (!validStateForAuthority(state, poGateAuthority) || state.planApproved !== true) return fail("PS-V3-APPROVAL-INVALID");
  if (!isNonBlankString(by) || !isCanonicalIso(at) || Object.prototype.hasOwnProperty.call(state, "planRevocation")) return fail("PS-V3-BIND-REQUEST-INVALID");
  const approval = state.planApproval;
  if (validV3Approval(approval)) {
    if (!equalCanonical(approval.poGateAuthority, poGateAuthority) || !equalCanonical(approval.humanDecision, humanDecision) || approval.specBoundBy !== by || approval.specBoundAt !== at) return fail("PS-V3-BIND-CONFLICT");
    return { ok: true, replay: true, state, approval };
  }
  if (!validLegacyApproval(approval) && !validV2Approval(approval)) return fail("PS-V3-LEGACY-APPROVAL-INVALID");
  const bound = {
    schema: HUMAN_APPROVAL_SCHEMA,
    approvedBy: approval.approvedBy,
    approvedAt: approval.approvedAt,
    specBoundBy: by,
    specBoundAt: at,
    poGateAuthority,
    humanDecision,
  };
  return { ok: true, replay: false, state: { ...state, planApproved: true, planApproval: bound }, approval: bound };
}

/**
 * Pure current-approval revocation. Legacy approvals/revocations are history;
 * an exact v2, ledger-first v3, or current submission-bound approval supplies
 * the bound authority. The latter must also be current in the lifecycle.
 */
export function revokePlanV2({
  state,
  expectedStateSha256,
  expectedPlanSha256,
  expectedSpecSha256,
  by,
  at,
}) {
  if (!currentStateMatches(state, expectedStateSha256)) return fail("PS-V2-STATE-STALE");
  if (!isNonBlankString(by) || !isCanonicalIso(at)) return fail("PS-V2-REVOCATION-REQUEST-INVALID");
  const approval = state?.planApproval;
  const submissionBound = validCurrentPlanApproval(approval) || validPreviousCurrentPlanApproval(approval);
  if (!validV2Approval(approval) && !validV3Approval(approval) && !submissionBound) return fail("PS-V2-APPROVAL-INVALID");
  if (submissionBound) {
    const submission = state.planSubmission;
    if (!validPlanSubmission(submission)
      || submission.featureId !== state.activeFeature?.id
      || approval.submissionSha256 !== sha256CanonicalJson(submission)
      || approval.profileSha256 !== submission.profileSha256
      || approval.poGateAuthority.planPath !== submission.planPath
      || approval.poGateAuthority.planSha256 !== submission.planSha256
      || approval.poGateAuthority.specPath !== submission.specPath
      || approval.poGateAuthority.specSha256 !== submission.specSha256) {
      return fail("PS-V2-APPROVAL-INVALID");
    }
  }
  if (submissionBound && !Object.prototype.hasOwnProperty.call(state, "planRevocation")) {
    const lifecycle = derivePlanLifecycle(state);
    if (!lifecycle.ok || !["approved", "implementing"].includes(lifecycle.status)
      || lifecycle.approvalCurrent !== true) return fail("PS-V2-APPROVAL-INVALID");
  }
  const authority = approval.poGateAuthority;
  if (
    !matchingAuthority(authority, expectedPlanSha256, expectedSpecSha256)
    || !validStateForAuthority(state, authority)
  ) return fail("PS-V2-AUTHORITY-INVALID");

  if (Object.prototype.hasOwnProperty.call(state, "planRevocation")) {
    const revocation = state.planRevocation;
    if (
      state.planApproved !== false
      || !matchingRevocation(revocation, approval)
      || revocation.revokedBy !== by
      || revocation.revokedAt !== at
    ) return fail("PS-V2-REVOCATION-CONFLICT");
    return {
      ok: true,
      replay: true,
      state,
      revocation,
      planRevocationSha256: sha256CanonicalJson(revocation),
    };
  }
  if (state.planApproved !== true) return fail("PS-V2-APPROVAL-INVALID");

  const revocation = {
    schema: REVOCATION_SCHEMA,
    planPath: authority.planPath,
    planSha256: authority.planSha256,
    specPath: authority.specPath,
    specSha256: authority.specSha256,
    revokedBy: by,
    revokedAt: at,
  };
  return {
    ok: true,
    replay: false,
    state: {
      ...state,
      planApproved: false,
      planRevocation: revocation,
      activeFeature: {
        ...state.activeFeature,
        phase: "design",
        phaseHistory: appendPhaseHistory(state.activeFeature, "design", at),
      },
    },
    revocation,
    planRevocationSha256: sha256CanonicalJson(revocation),
  };
}
