// SPDX-License-Identifier: SUL-1.0
// Guard module "plan-spec-state-v2-transitions" (layer 1), split out of plan-spec-state-v2.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { readAuthoritySeal } from "./authority-seal-reader.mjs";
import { PLANNING_ENTRY_PACKAGES, validateContinuityState } from "./continuity-state.mjs";
import { INVALIDATION_REASONS, PLAN_CANCELLATION_HISTORY_SCHEMA, PLAN_CANCELLATION_SCHEMA, PLAN_INVALIDATION_SCHEMA, PLAN_MIXED_STATE_RECOVERY_SCHEMA, PLAN_SUBMISSION_SCHEMA, PREVIOUS_CURRENT_APPROVAL_SCHEMA, PROFILES, REOPEN_UNSUBMITTED_BINDING_REASON, SHA256, V7_CURRENT_APPROVAL_SCHEMA, appendPhaseHistory, currentStateMatches, currentSubmission, derivePlanLifecycle, equalCanonical, fail, isCanonicalIso, isNonBlankString, isPlainObject, isRepositoryPath, sha256CanonicalJson, validActiveFeature, validAuthority, validCurrentPlanApproval, validDesignWorkflowApproval, validPlanCancellation, validPlanInvalidation, validPlanMixedStateRecovery, validPlanSubmission, validPreviousCurrentPlanApproval, validV2Approval } from "./plan-spec-state-v2-schema.mjs";

function exactTransitionState(state, expectedStateSha256) {
  if (!currentStateMatches(state, expectedStateSha256)) return fail("PLAN-LIFECYCLE-STATE-STALE");
  const lifecycle = derivePlanLifecycle(state);
  return lifecycle.ok ? { ok: true, lifecycle } : fail(lifecycle.code);
}

export function submitPlan({
  state,
  expectedStateSha256,
  poGateAuthority,
  profile,
  profileSha256,
  by,
  at,
}) {
  const checked = exactTransitionState(state, expectedStateSha256);
  if (!checked.ok) return checked;
  if (checked.lifecycle.status !== "draft" || state.activeFeature.phase !== "design") {
    return fail("PLAN-SUBMIT-STATE-INVALID");
  }
  if (!validAuthority(poGateAuthority)
    || poGateAuthority.planPath !== state.activeFeature.planPath
    || !PROFILES.has(profile)
    || !SHA256.test(profileSha256 ?? "")
    || !isNonBlankString(by)
    || !isCanonicalIso(at)) return fail("PLAN-SUBMIT-REQUEST-INVALID");
  const continuity = state.continuity;
  if (!validateContinuityState(continuity, state.activeFeature.id).ok) {
    return fail("PLAN-SUBMIT-CONTINUITY-INVALID");
  }
  if (continuity.revision >= Number.MAX_SAFE_INTEGER
    || continuity.queueHead === null
    || continuity.queueHead.dispatch !== null
    || continuity.blocker !== null
    || continuity.acknowledgedFinal !== null
    || continuity.authority.result !== null
    || continuity.recovery !== null
    || continuity.decisionTxn !== null
    || continuity.closeTransition != null) {
    return fail("PLAN-SUBMIT-CONTINUITY-BUSY");
  }
  // A signed continuity-authority revision (recorded via the dedicated
  // revision path, never via this writer) can rebind continuity.authority to
  // a document *other* than the one this ordinary, unsigned submission's own
  // PO-gate view derives. Content-digest drift on the SAME document is the
  // routine, expected shape of an ordinary resubmission and is never gated
  // here; a PATH mismatch means the currently recorded binding was moved by
  // something other than this submission and must never be silently
  // overwritten -- fail closed and name which side of the binding conflicts.
  if (continuity.authority.prd.path !== poGateAuthority.planPath) {
    return fail("PLAN-SUBMIT-AUTHORITY-PRD-CONFLICT");
  }
  if (continuity.authority.spec.path !== poGateAuthority.specPath) {
    return fail("PLAN-SUBMIT-AUTHORITY-SPEC-CONFLICT");
  }
  const submission = {
    schema: PLAN_SUBMISSION_SCHEMA,
    featureId: state.activeFeature.id,
    planPath: poGateAuthority.planPath,
    planSha256: poGateAuthority.planSha256,
    specPath: poGateAuthority.specPath,
    specSha256: poGateAuthority.specSha256,
    profile,
    profileSha256,
    submittedBy: by,
    submittedAt: at,
  };
  const retainedApproval = state.planApproval;
  if (retainedApproval !== undefined
    && (!(validCurrentPlanApproval(retainedApproval) || validPreviousCurrentPlanApproval(retainedApproval))
      || !validPlanSubmission(state.planSubmission)
      || retainedApproval.submissionSha256 !== sha256CanonicalJson(state.planSubmission)
      || !validPlanInvalidation(state.planInvalidation)
      || state.planInvalidation.invalidatedSubmissionSha256 !== sha256CanonicalJson(state.planSubmission)
      || state.planInvalidation.invalidatedApprovalSha256 !== sha256CanonicalJson(retainedApproval))) {
    return fail("PLAN-SUBMIT-RETAINED-APPROVAL-UNBOUND");
  }
  // Late binding: a DRAFT package binds no digest at the submission. The submission itself records the PRD/Spec digests
  // (`planSubmission`), and the plan approval is the seal (prepare-seal, approve-plan). A sealed or unmarked package re-binds as before.
  const draft = readAuthoritySeal(continuity.authority).status === "draft";
  const next = {
    ...state,
    planApproved: false,
    planSubmission: submission,
    continuity: {
      ...continuity,
      revision: continuity.revision + 1,
      authority: draft ? continuity.authority : {
        prd: { path: poGateAuthority.planPath, sha256: poGateAuthority.planSha256 },
        spec: { path: poGateAuthority.specPath, sha256: poGateAuthority.specSha256 },
        result: null,
      },
      nativeContinuation: null,
      resume: {
        mode: "immediate",
        sourceRevision: continuity.revision + 1,
        reasonCode: "active-turn",
      },
    },
  };
  if (retainedApproval !== undefined) {
    delete next.planApproval;
  }
  delete next.planPresentation;
  delete next.planApprovalBriefing;
  delete next.planApprovalAttribution;
  delete next.miniPlanApproval;
  if (!validateContinuityState(next.continuity, state.activeFeature.id).ok) {
    return fail("PLAN-SUBMIT-CONTINUITY-POSTIMAGE");
  }
  return {
    ok: true,
    replay: false,
    state: next,
    submission,
    planSubmissionSha256: sha256CanonicalJson(submission),
  };
}

/**
 * Withdraw exactly one still-current, unapproved submission.  The receipt is
 * retained as historic, typed evidence while every live pre-approval adjunct
 * is removed.  A second call is a true zero-write replay only when it names
 * the same persisted receipt; a later submission may retain that history but
 * is never cancellable through the old receipt.
 */
export function cancelSubmittedPlan({
  state,
  expectedStateSha256,
  expectedSubmissionSha256,
  by,
  at,
}) {
  if (!currentStateMatches(state, expectedStateSha256)) return fail("PLAN-CANCEL-STATE-STALE");
  if (!validActiveFeature(state?.activeFeature)
    || !SHA256.test(expectedSubmissionSha256 ?? "")
    || !isNonBlankString(by)
    || !isCanonicalIso(at)) return fail("PLAN-CANCEL-REQUEST-INVALID");
  let cancellation = {
    schema: PLAN_CANCELLATION_SCHEMA,
    featureId: state.activeFeature.id,
    submissionSha256: expectedSubmissionSha256,
    cancelledBy: by,
    cancelledAt: at,
  };
  const checked = exactTransitionState(state, expectedStateSha256);
  if (!checked.ok) return checked;
  if (state.planCancellation !== undefined) {
    const exactReplay = validPlanCancellation(state.planCancellation)
      && ["featureId", "submissionSha256", "cancelledBy", "cancelledAt"].every(key => state.planCancellation[key] === cancellation[key])
      && checked.lifecycle.status === "draft"
      && state.planSubmission === undefined
      && state.planApproval === undefined
      && state.planPresentation === undefined
      && state.planApprovalBriefing === undefined
      && state.miniPlanApproval === undefined
      && state.planApproved === false;
    if (exactReplay) return { ok: true, replay: true, state, cancellation: state.planCancellation };
    // Historic receipts cannot cancel a newer submission, but they must not
    // strand its own exact cancellation. Replays only name the latest receipt.
    if (checked.lifecycle.status === "draft" || state.planCancellation.submissionSha256 === expectedSubmissionSha256) {
      return fail("PLAN-CANCEL-ALREADY-CANCELLED");
    }
  }
  if (checked.lifecycle.status !== "awaiting-approval" || state.activeFeature.phase !== "design") {
    return fail("PLAN-CANCEL-STATE-INVALID");
  }
  if (checked.lifecycle.submissionSha256 !== expectedSubmissionSha256) {
    return fail("PLAN-CANCEL-SUBMISSION-STALE");
  }
  if (state.planApproved !== false || state.planApproval !== undefined) {
    return fail("PLAN-CANCEL-STATE-INVALID");
  }
  const continuity = state.continuity;
  if (!validateContinuityState(continuity, state.activeFeature.id).ok
    || continuity.revision >= Number.MAX_SAFE_INTEGER) {
    return fail("PLAN-CANCEL-CONTINUITY-INVALID");
  }
  if (state.planCancellation !== undefined) {
    cancellation = { ...cancellation, schema: PLAN_CANCELLATION_HISTORY_SCHEMA,
      previousCancellation: structuredClone(state.planCancellation) };
    if (!validPlanCancellation(cancellation)) return fail("PLAN-CANCEL-HISTORY-LIMIT");
  }
  const next = {
    ...state,
    planApproved: false,
    planCancellation: cancellation,
    continuity: {
      ...continuity,
      revision: continuity.revision + 1,
      nativeContinuation: null,
      resume: {
        mode: "immediate",
        sourceRevision: continuity.revision + 1,
        reasonCode: "active-turn",
      },
    },
  };
  delete next.planSubmission;
  delete next.planApproval;
  delete next.planPresentation;
  delete next.planApprovalBriefing;
  delete next.miniPlanApproval;
  if (!validateContinuityState(next.continuity, state.activeFeature.id).ok) {
    return fail("PLAN-CANCEL-CONTINUITY-POSTIMAGE");
  }
  return { ok: true, replay: false, state: next, cancellation };
}

/**
 * Retire the exact B9.1 mixed record: one current successor submission plus
 * a retained, invalidated historical v4 approval. This remains separate from
 * the ordinary cancellation, which still rejects any retained approval.
 */
export function cancelMixedPlanState({
  state,
  expectedStateSha256,
  expectedSubmissionSha256,
  expectedApprovalSha256,
  expectedInvalidationSha256,
  by,
  at,
  reason,
}) {
  if (!currentStateMatches(state, expectedStateSha256)) return fail("PLAN-MIXED-CANCEL-STATE-STALE");
  if (!validActiveFeature(state?.activeFeature)
    || !SHA256.test(expectedSubmissionSha256 ?? "")
    || !SHA256.test(expectedApprovalSha256 ?? "")
    || !SHA256.test(expectedInvalidationSha256 ?? "")
    || !isNonBlankString(by)
    || !isCanonicalIso(at)
    || !isNonBlankString(reason)) return fail("PLAN-MIXED-CANCEL-REQUEST-INVALID");
  const recovery = {
    schema: PLAN_MIXED_STATE_RECOVERY_SCHEMA,
    featureId: state.activeFeature.id,
    submissionSha256: expectedSubmissionSha256,
    approvalSha256: expectedApprovalSha256,
    invalidationSha256: expectedInvalidationSha256,
    recoveredBy: by,
    recoveredAt: at,
    reason,
  };
  if (state.planMixedStateRecovery !== undefined) {
    const exactReplay = validPlanMixedStateRecovery(state.planMixedStateRecovery)
      && equalCanonical(state.planMixedStateRecovery, recovery)
      && state.activeFeature.phase === "design"
      && state.planApproved === false
      && state.planSubmission === undefined
      && state.planApproval === undefined
      && state.planPresentation === undefined
      && state.planApprovalBriefing === undefined
      && state.miniPlanApproval === undefined
      && validPlanInvalidation(state.planInvalidation)
      && state.planInvalidation.featureId === state.activeFeature.id
      && sha256CanonicalJson(state.planInvalidation) === expectedInvalidationSha256
      && validateContinuityState(state.continuity, state.activeFeature.id).ok;
    if (exactReplay) return { ok: true, replay: true, state, recovery };
    return fail("PLAN-MIXED-CANCEL-ALREADY-RECOVERED");
  }
  if (state.activeFeature.phase !== "design" || state.planApproved !== false) {
    return fail("PLAN-MIXED-CANCEL-STATE-INVALID");
  }
  const submission = state.planSubmission;
  const approval = state.planApproval;
  const invalidation = state.planInvalidation;
  if (!validPlanSubmission(submission)
    || submission.featureId !== state.activeFeature.id
    || submission.planPath !== state.activeFeature.planPath
    || !(validCurrentPlanApproval(approval) || validPreviousCurrentPlanApproval(approval))
    || approval.poGateAuthority.planPath !== state.activeFeature.planPath
    || !validPlanInvalidation(invalidation)
    || invalidation.featureId !== state.activeFeature.id
    || invalidation.invalidatedApprovalSha256 !== sha256CanonicalJson(approval)
    || approval.submissionSha256 === sha256CanonicalJson(submission)
    || invalidation.invalidatedSubmissionSha256 === sha256CanonicalJson(submission)) {
    return fail("PLAN-MIXED-CANCEL-STATE-INVALID");
  }
  if (sha256CanonicalJson(submission) !== expectedSubmissionSha256) {
    return fail("PLAN-MIXED-CANCEL-SUBMISSION-STALE");
  }
  if (sha256CanonicalJson(approval) !== expectedApprovalSha256) {
    return fail("PLAN-MIXED-CANCEL-APPROVAL-STALE");
  }
  if (sha256CanonicalJson(invalidation) !== expectedInvalidationSha256) {
    return fail("PLAN-MIXED-CANCEL-INVALIDATION-STALE");
  }
  const continuity = state.continuity;
  if (!validateContinuityState(continuity, state.activeFeature.id).ok
    || continuity.revision >= Number.MAX_SAFE_INTEGER) {
    return fail("PLAN-MIXED-CANCEL-CONTINUITY-INVALID");
  }
  const next = {
    ...state,
    planApproved: false,
    planMixedStateRecovery: recovery,
    continuity: {
      ...continuity,
      revision: continuity.revision + 1,
      nativeContinuation: null,
      resume: {
        mode: "immediate",
        sourceRevision: continuity.revision + 1,
        reasonCode: "active-turn",
      },
    },
  };
  delete next.planSubmission;
  delete next.planApproval;
  delete next.planPresentation;
  delete next.planApprovalBriefing;
  delete next.miniPlanApproval;
  if (!validateContinuityState(next.continuity, state.activeFeature.id).ok) {
    return fail("PLAN-MIXED-CANCEL-CONTINUITY-POSTIMAGE");
  }
  return { ok: true, replay: false, state: next, recovery };
}

export function approveSubmittedPlan({
  state,
  expectedStateSha256,
  expectedSubmissionSha256,
  poGateAuthority,
  profileSha256,
  by,
  at,
  designAdvisorAdmissionSha256 = null,
  designWorkflowPackagePath = null,
  designWorkflowPackageSha256 = null,
  designWorkflowApproval = null,
}) {
  const checked = exactTransitionState(state, expectedStateSha256);
  if (!checked.ok) return checked;
  if (checked.lifecycle.status !== "awaiting-approval"
    || checked.lifecycle.submissionSha256 !== expectedSubmissionSha256
    || !validAuthority(poGateAuthority)
    || !SHA256.test(profileSha256 ?? "")
    || !isNonBlankString(by)
    || (designAdvisorAdmissionSha256 !== null && !SHA256.test(designAdvisorAdmissionSha256))
    || !((designWorkflowPackagePath === null && designWorkflowPackageSha256 === null)
      || (isRepositoryPath(designWorkflowPackagePath) && SHA256.test(designWorkflowPackageSha256 ?? "")))
    || !((designWorkflowPackagePath === null && designWorkflowApproval === null)
      || (designWorkflowPackagePath !== null && validDesignWorkflowApproval(designWorkflowApproval, designWorkflowPackageSha256)))
    || !isCanonicalIso(at)) return fail("PLAN-APPROVE-REQUEST-INVALID");
  const submission = state.planSubmission;
  if (submission.profileSha256 !== profileSha256
    || submission.planPath !== poGateAuthority.planPath
    || submission.planSha256 !== poGateAuthority.planSha256
    || submission.specPath !== poGateAuthority.specPath
    || submission.specSha256 !== poGateAuthority.specSha256) return fail("PLAN-APPROVE-AUTHORITY-STALE");
  if ((submission.profile === "mini") !== (designWorkflowPackagePath === null && designWorkflowPackageSha256 === null)) {
    return fail("PLAN-APPROVE-DESIGN-WORKFLOW-PROFILE-INVALID");
  }
  // Still writes v7: the v8 writer (designApproval) belongs to the approve-plan
  // route slice. validCurrentPlanApproval no longer accepts this record; it is
  // read back through validPreviousCurrentPlanApproval.
  const approval = {
    schema: V7_CURRENT_APPROVAL_SCHEMA,
    approvedBy: by,
    approvedAt: at,
    submissionSha256: expectedSubmissionSha256,
    profileSha256,
    poGateAuthority,
    priorInvalidationSha256: state.planInvalidation === undefined
      ? null
      : sha256CanonicalJson(state.planInvalidation),
    designAdvisorAdmissionSha256,
    designWorkflowPackagePath,
    designWorkflowPackageSha256,
    designWorkflowApproval,
  };
  const next = { ...state, planApproved: true, planApproval: approval };
  // A renewed exact approval supersedes any retained historical revocation.
  // Keeping that stale record would produce an impossible mixed state
  // (approved current authority plus revoked prior authority) and leave the
  // sanctioned reopen -> submit -> approve recovery path permanently blocked.
  delete next.planRevocation;
  return {
    ok: true,
    replay: false,
    state: next,
    approval,
  };
}

/**
 * One deterministic compatibility writer for a current v3 approval that
 * follows retained invalidation audit.  It preserves the PO approval itself;
 * only the current-approval schema and its closed audit seal are renewed.
 */
export function sealCurrentPlanApproval({ state, expectedStateSha256 }) {
  if (!currentStateMatches(state, expectedStateSha256)) return fail("PLAN-LIFECYCLE-STATE-STALE");
  if (!validActiveFeature(state?.activeFeature) || state.planApproved !== true) {
    return fail("PLAN-APPROVAL-SEAL-STATE-INVALID");
  }
  if (!validPlanInvalidation(state.planInvalidation)) return fail("PLAN-APPROVAL-SEAL-INVALIDATION-REQUIRED");
  const approval = state.planApproval;
  if (!validPreviousCurrentPlanApproval(approval) || approval.schema !== PREVIOUS_CURRENT_APPROVAL_SCHEMA || approval.priorInvalidationSha256 !== null) {
    return fail("PLAN-APPROVAL-SEAL-V4-REQUIRED");
  }
  const submission = currentSubmission(state, {});
  const authority = approval.poGateAuthority;
  if (submission === null
    || !new Set(["design", "implementation"]).has(state.activeFeature.phase)
    || approval.submissionSha256 !== sha256CanonicalJson(submission)
    || approval.profileSha256 !== submission.profileSha256
    || authority.planPath !== submission.planPath
    || authority.planSha256 !== submission.planSha256
    || authority.specPath !== submission.specPath
    || authority.specSha256 !== submission.specSha256) {
    return fail("PLAN-APPROVAL-SEAL-STATE-INVALID");
  }
  const sealed = {
    ...approval,
    priorInvalidationSha256: sha256CanonicalJson(state.planInvalidation),
  };
  return {
    ok: true,
    replay: false,
    state: { ...state, planApproval: sealed },
    approval: sealed,
  };
}

// NVA-R3-PRDBIND: true exactly when `continuity.authority` is bound to real
// repository documents -- the same live binding
// guard-lifecycle-ready.mjs's `boundAuthorityDocumentPath()` reads to refuse
// direct edits (GUARD-LIFECYCLE-AUTHORITY-BOUND). Every coordinator-sourced
// bind (`applyOnboardingBootstrapBind`) and every kickoff promotion write
// this; a genuinely pre-continuity legacy state (the `legacyV2Approval`
// shape reopenPlanDesign() already special-cases, and the hostile/malformed
// fixtures this module's own tests construct) does not, and this predicate
// deliberately fails closed (false) rather than guess when it cannot tell.
//
// Late binding: a draft package (`sealed: false`, paths without digests) is NOT bound and so is not locked -- there is nothing
// to release, and reopen-design stays executable (it replays as an open design). The shared reader owns the verdict.
function continuityAuthorityBound(state) {
  const seal = readAuthoritySeal(state.continuity?.authority);
  return seal.status === "sealed" && isRepositoryPath(seal.paths.prd) && isRepositoryPath(seal.paths.spec);
}

export function reopenPlanDesign({
  state,
  expectedStateSha256,
  by,
  at,
  reason = "reopen-design",
}) {
  if (!currentStateMatches(state, expectedStateSha256)) return fail("PLAN-REOPEN-STATE-STALE");
  if (!validActiveFeature(state?.activeFeature)
    || !isNonBlankString(by)
    || !isCanonicalIso(at)
    || !INVALIDATION_REASONS.has(reason)) return fail("PLAN-REOPEN-REQUEST-INVALID");
  // C28 (AC-108): a bound Implementation Result makes a reopened design a dead end (submit-plan refuses PLAN-SUBMIT-CONTINUITY-BUSY and nothing retires the binding);
  // the way back to a correction round is the decline route of the one-shot close, which retires the Result first.
  if (reason === "reopen-design" && state.continuity?.authority?.result != null) return fail("PLAN-REOPEN-RESULT-BOUND");
  const submission = state.planSubmission;
  if (!validPlanSubmission(submission)) {
    if (reason === "enrollment-retirement" && state.planSubmission === undefined) {
      const prior = state.planInvalidation;
      const approvalSha256 = state.planApproval === undefined ? null : sha256CanonicalJson(state.planApproval);
      if (validPlanInvalidation(prior) && prior.reason === reason
        && prior.featureId === state.activeFeature.id
        && prior.invalidatedApprovalSha256 === approvalSha256
        && state.activeFeature.phase === "design" && state.planApproved === false
        && state.miniPlanApproval === undefined) {
        return { ok: true, replay: true, state, invalidation: prior };
      }
      // Match exactly the canonical reader's compatibility surface. This
      // branch cannot approve, seal, migrate, or manufacture a submission.
      const lifecycle = derivePlanLifecycle(state);
      if (!lifecycle.ok || !lifecycle.approvalCurrent
        || state.planInvalidation !== undefined || state.planRevocation !== undefined) {
        return fail("PLAN-RETIRE-LEGACY-INVALID");
      }
      const invalidation = {
        schema: PLAN_INVALIDATION_SCHEMA,
        featureId: state.activeFeature.id,
        invalidatedSubmissionSha256: null,
        invalidatedApprovalSha256: approvalSha256,
        invalidatedBy: by,
        invalidatedAt: at,
        reason,
      };
      const next = {
        ...state,
        activeFeature: { ...state.activeFeature, phase: "design",
          phaseHistory: appendPhaseHistory(state.activeFeature, "design", at) },
        planApproved: false,
        planInvalidation: invalidation,
      };
      delete next.miniPlanApproval;
      return { ok: true, replay: false, invalidation, state: next };
    }
    // Pre-submission V2 approvals are a bounded compatibility state. They have
    // an authority-bound approval but no submission digest to invalidate, so a
    // V3 invalidation record cannot be truthfully manufactured. The sanctioned
    // reopen writer therefore retires that approval atomically and leaves an
    // ordinary editable design draft. Do not accept any mixed legacy state.
    const legacyV2Approval = state.planSubmission === undefined
      && state.planApproved === true
      && state.activeFeature.phase === "implementation"
      && validV2Approval(state.planApproval)
      && state.planApproval.poGateAuthority.planPath === state.activeFeature.planPath
      && state.planInvalidation === undefined
      && state.planRevocation === undefined;
    if (legacyV2Approval) {
      const next = {
        ...state,
        activeFeature: {
          ...state.activeFeature,
          phase: "design",
          phaseHistory: appendPhaseHistory(state.activeFeature, "design", at),
        },
        planApproved: false,
      };
      delete next.planApproval;
      delete next.miniPlanApproval;
      return {
        ok: true,
        replay: false,
        state: next,
        invalidation: null,
      };
    }
    // NVA-R3-PRDBIND: fifth path -- an authority-bound feature that was never
    // submitted at all. This is exactly what a coordinator-sourced
    // `applyOnboardingBootstrapBind()` bind produces (buildCoordinatorSourced-
    // PromotionPlan(), onboarding-continuity.mjs): `continuity.authority`
    // points at real PRD/Spec/design-input documents from the moment binding
    // happens, regardless of phase or of whether framing was authored first.
    // Without this branch, that state fell straight into the "already open"
    // no-op below -- ok:true, replay:true, `state` byte-identical, `planInvalidation`
    // never set -- which reports success while leaving the write-time guard's
    // only release condition (a real `planInvalidation` object,
    // guard-lifecycle-ready.mjs `boundAuthorityDocumentPath()`) unmet. Checked
    // BEFORE the no-op below because its own precondition (design phase,
    // `planApproved !== true`) is a strict superset of this one and would
    // otherwise always match first.
    if (continuityAuthorityBound(state)) {
      const alreadyReleased = validPlanInvalidation(state.planInvalidation)
        && state.planInvalidation.featureId === state.activeFeature.id
        && state.planInvalidation.reason === REOPEN_UNSUBMITTED_BINDING_REASON
        && state.planInvalidation.invalidatedSubmissionSha256 === null
        && state.planInvalidation.invalidatedApprovalSha256 === null
        && state.activeFeature.phase === "design"
        && state.planApproved !== true
        && state.miniPlanApproval === undefined;
      if (alreadyReleased) {
        return { ok: true, replay: true, state, invalidation: state.planInvalidation };
      }
      const invalidation = {
        schema: PLAN_INVALIDATION_SCHEMA,
        featureId: state.activeFeature.id,
        // Neither a submission nor an approval ever existed for this state, so
        // there is nothing truthful to hash -- unlike the real-submission path
        // below, both are null (validPlanInvalidation() accepts null on both).
        invalidatedSubmissionSha256: null,
        invalidatedApprovalSha256: null,
        invalidatedBy: by,
        invalidatedAt: at,
        reason: REOPEN_UNSUBMITTED_BINDING_REASON,
      };
      const next = {
        ...state,
        activeFeature: {
          ...state.activeFeature,
          phase: "design",
          phaseHistory: appendPhaseHistory(state.activeFeature, "design", at),
        },
        planApproved: false,
        planInvalidation: invalidation,
      };
      delete next.miniPlanApproval;
      return { ok: true, replay: false, state: next, invalidation };
    }
    if (state.activeFeature.phase === "design" && state.planApproved !== true) {
      return { ok: true, replay: true, state, invalidation: state.planInvalidation ?? null };
    }
    return fail("PLAN-REOPEN-SUBMISSION-INVALID");
  }
  const invalidation = {
    schema: PLAN_INVALIDATION_SCHEMA,
    featureId: state.activeFeature.id,
    invalidatedSubmissionSha256: sha256CanonicalJson(submission),
    invalidatedApprovalSha256: state.planApproval === undefined ? null : sha256CanonicalJson(state.planApproval),
    invalidatedBy: by,
    invalidatedAt: at,
    reason,
  };
  if (validPlanInvalidation(state.planInvalidation)
    && equalCanonical(state.planInvalidation, invalidation)
    && state.activeFeature.phase === "design"
    && state.planApproved === false
    && state.miniPlanApproval === undefined) {
    return { ok: true, replay: true, state, invalidation };
  }
  const next = {
    ...state,
    activeFeature: {
      ...state.activeFeature,
      phase: "design",
      phaseHistory: appendPhaseHistory(state.activeFeature, "design", at),
    },
    planApproved: false,
    planInvalidation: invalidation,
  };
  delete next.miniPlanApproval;
  return { ok: true, replay: false, state: next, invalidation };
}

/** Closed retirement request; granting remains exclusively in approval writers. */
export function retireEnrollmentPlan({ state, expectedStateSha256, by, at }) {
  if (!currentStateMatches(state, expectedStateSha256)) return fail("PLAN-RETIRE-STATE-STALE");
  if (!isNonBlankString(by) || !isCanonicalIso(at)) return fail("PLAN-RETIRE-REQUEST-INVALID");
  const lifecycle = derivePlanLifecycle(state);
  if (!lifecycle.ok) return fail("PLAN-RETIRE-LIFECYCLE-INVALID");
  if (state.activeFeature === undefined || state.activeFeature === null) {
    // An orphan authority object is not an inactive draft.
    if (state.planApproved === true || state.planApproval !== undefined || state.planSubmission !== undefined || state.miniPlanApproval !== undefined) {
      return fail("PLAN-RETIRE-ORPHAN-AUTHORITY");
    }
    return { ok: true, replay: true, state, invalidation: null };
  }
  if (!lifecycle.approvalCurrent && !lifecycle.submissionCurrent) {
    if (state.planApproval !== undefined
      && !(validPlanInvalidation(state.planInvalidation)
        && state.planInvalidation.reason === "enrollment-retirement"
        && state.planInvalidation.invalidatedApprovalSha256 === sha256CanonicalJson(state.planApproval))) {
      return fail("PLAN-RETIRE-MALFORMED-AUTHORITY");
    }
    if (state.miniPlanApproval !== undefined) {
      const next = { ...state };
      delete next.miniPlanApproval;
      return { ok: true, replay: false, state: next, invalidation: next.planInvalidation ?? null };
    }
    return { ok: true, replay: true, state, invalidation: state.planInvalidation ?? null };
  }
  return reopenPlanDesign({ state, expectedStateSha256, by, at, reason: "enrollment-retirement" });
}

export function enterPlanImplementation({ state, expectedStateSha256, at }) {
  const checked = exactTransitionState(state, expectedStateSha256);
  if (!checked.ok) return checked;
  if (checked.lifecycle.status !== "approved" || state.activeFeature.phase !== "design") {
    return fail("PLAN-IMPLEMENTATION-STATE-INVALID");
  }
  if (!isCanonicalIso(at)) return fail("PLAN-IMPLEMENTATION-REQUEST-INVALID");
  const head = state.continuity?.queueHead;
  const advanceHead = isPlainObject(state.continuity)
    && isPlainObject(head)
    && head.dispatch === null
    && PLANNING_ENTRY_PACKAGES.includes(head.packageId);
  return {
    ok: true,
    replay: false,
    state: {
      ...state,
      ...(advanceHead ? {
        continuity: {
          ...state.continuity,
          queueHead: {
            ...head,
            packageId: "implementation",
            actionId: "execute-slices",
            // Keep nextAction "review" (not "dispatch") so bindContinuityResultForClose preimage holds.
            nextAction: "review",
          },
        },
      } : {}),
      activeFeature: {
        ...state.activeFeature,
        phase: "implementation",
        phaseHistory: appendPhaseHistory(state.activeFeature, "implementation", at),
      },
    },
  };
}
