#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

import assert from "node:assert/strict";
import test from "node:test";

import { bindContinuityResultForClose, queueHeadLag, reconcileRunnerNativeContinuation } from "./continuity-state.mjs";
import {
  appendPhaseHistory,
  applyLegacyV2RevocationRecovery,
  approveSubmittedPlan,
  cancelMixedPlanState,
  cancelSubmittedPlan,
  validPlanCancellation,
  derivePlanLifecycle,
  enterPlanImplementation,
  planLegacyV2RevocationRecovery,
  reopenPlanDesign,
  revokePlanV2,
  sealCurrentPlanApproval,
  sha256CanonicalJson,
  submitPlan,
} from "./plan-spec-state-v2.mjs";

const PLAN = "1".repeat(64);
const SPEC = "2".repeat(64);
const PROFILE = "3".repeat(64);
const ADVISOR = "a".repeat(64);
const DESIGN_WORKFLOW_PACKAGE_PATH = "specs/feature/evidence/design-workflow-package.json";
const DESIGN_WORKFLOW_PACKAGE_SHA256 = "b".repeat(64);
const AUTHORITY = {
  schema: "pipeline.po-gate-authority.v2",
  humanFacing: "en",
  sourceSha256: "4".repeat(64),
  runtimeSha256: "5".repeat(64),
  receiptSha256: "6".repeat(64),
  repositoryFingerprint: "7".repeat(64),
  planPath: "specs/feature/prd.md",
  planSha256: PLAN,
  specPath: "specs/feature/spec.md",
  specSha256: SPEC,
};
const NOW = "2026-07-30T20:00:00.000Z";
const LATER = "2026-07-30T20:05:00.000Z";
const REOPENED = "2026-07-30T20:10:00.000Z";
const RESUBMITTED = "2026-07-30T20:15:00.000Z";
const REAPPROVED = "2026-07-30T20:20:00.000Z";
const IMPLEMENTED = "2026-07-30T20:30:00.000Z";

function continuity(overrides = {}) {
  return {
    schema: "pipeline.continuity.v0",
    featureId: "feature",
    revision: 0,
    runtime: { humanFacingLanguage: "en", activeDuty: "Coordinator", sessionCleanup: null },
    authority: {
      prd: { path: AUTHORITY.planPath, sha256: "8".repeat(64) },
      spec: { path: AUTHORITY.specPath, sha256: "9".repeat(64) },
      result: null,
    },
    queueHead: {
      packageId: "continuity-adoption",
      actionId: "review-active-feature",
      nextAction: "review",
      productRetryCount: 0,
      environmentRerouteCount: 0,
      dispatch: null,
    },
    blocker: null,
    acknowledgedFinal: null,
    resume: { mode: "immediate", sourceRevision: 0, reasonCode: "active-turn" },
    recovery: null,
    decisionTxn: null,
    closeTransition: null,
    capacity: {
      concurrencyLimit: 4,
      reservedCriticSlots: 1,
      reservedRecoverySlots: 1,
      fallbackPolicy: "defer",
    },
    ...overrides,
  };
}

function draft() {
  return {
    schema: "pipeline.state.v0",
    activeFeature: { id: "feature", planPath: AUTHORITY.planPath, phase: "design" },
    planApproved: false,
    continuity: continuity(),
  };
}

function submitted(state = draft(), authority = AUTHORITY, at = NOW, profile = "feature") {
  const result = submitPlan({
    state,
    expectedStateSha256: sha256CanonicalJson(state),
    poGateAuthority: authority,
    profile,
    profileSha256: PROFILE,
    by: "Coordinator",
    at,
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  return result.state;
}

function approved(state = submitted(), authority = AUTHORITY, at = LATER) {
  const lifecycle = derivePlanLifecycle(state);
  const result = approveSubmittedPlan({
    state,
    expectedStateSha256: sha256CanonicalJson(state),
    expectedSubmissionSha256: lifecycle.submissionSha256,
    poGateAuthority: authority,
    profileSha256: PROFILE,
    by: "PO",
    at,
    designAdvisorAdmissionSha256: state.planSubmission.profile === "mini" ? null : ADVISOR,
    designWorkflowPackagePath: state.planSubmission.profile === "mini" ? null : DESIGN_WORKFLOW_PACKAGE_PATH,
    designWorkflowPackageSha256: state.planSubmission.profile === "mini" ? null : DESIGN_WORKFLOW_PACKAGE_SHA256,
    designWorkflowApproval: state.planSubmission.profile === "mini" ? null : {
      schema: "pipeline.design-workflow-package-approval.v1",
      mode: "signature",
      approvedBy: "verified:test-key",
      approvedAt: at,
      packageSha256: DESIGN_WORKFLOW_PACKAGE_SHA256,
      intentSha256: "e".repeat(64),
      proofSha256: "f".repeat(64),
      proof: {
        schema: "pipeline.po-approval-proof.v1",
        intentSha256: "e".repeat(64),
        keyReference: "test-key",
        publicKey: "test-public-key",
        signatureBase64: "dGVzdA==",
      },
    },
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  return result.state;
}

function mixedPlanState() {
  const state = submitted();
  const approval = {
    schema: "pipeline.plan-approval.v4",
    approvedBy: "PO",
    approvedAt: LATER,
    submissionSha256: "a".repeat(64),
    profileSha256: "b".repeat(64),
    poGateAuthority: {
      ...AUTHORITY,
      planSha256: "c".repeat(64),
      specSha256: "d".repeat(64),
    },
    priorInvalidationSha256: null,
  };
  return {
    ...state,
    planApproval: approval,
    planInvalidation: {
      schema: "pipeline.plan-invalidation.v1",
      featureId: "feature",
      invalidatedSubmissionSha256: "e".repeat(64),
      invalidatedApprovalSha256: sha256CanonicalJson(approval),
      invalidatedBy: "PO",
      invalidatedAt: REOPENED,
      reason: "reopen-design",
    },
    planPresentation: { schema: "fixture", value: "presentation" },
    planApprovalBriefing: { schema: "fixture", value: "briefing" },
  };
}

function mixedPlanRequest(state, overrides = {}) {
  return {
    state,
    expectedStateSha256: sha256CanonicalJson(state),
    expectedSubmissionSha256: sha256CanonicalJson(state.planSubmission),
    expectedApprovalSha256: sha256CanonicalJson(state.planApproval),
    expectedInvalidationSha256: sha256CanonicalJson(state.planInvalidation),
    by: "PO",
    at: IMPLEMENTED,
    reason: "Retire invalidated approval and successor submission",
    ...overrides,
  };
}

test("closed lifecycle derives draft, awaiting-approval, approved, and implementing", () => {
  const initial = draft();
  assert.equal(derivePlanLifecycle(initial).status, "draft");
  const awaiting = submitted(initial);
  assert.equal(derivePlanLifecycle(awaiting).status, "awaiting-approval");
  const accepted = approved(awaiting);
  assert.equal(derivePlanLifecycle(accepted).status, "approved");

  const exceptionState = structuredClone(accepted);
  exceptionState.planApproval.designWorkflowApproval.advisorException = {
    kind: "advisor-unavailable", oneTime: true, packageSha256: DESIGN_WORKFLOW_PACKAGE_SHA256,
    courseId: "dac-genuine-failure", initialContextSha256: "a".repeat(64), failureEvidenceSha256: "b".repeat(64),
    rationale: "The exact final PO decision includes the recorded Advisor-only exception.",
  };
  assert.equal(derivePlanLifecycle(exceptionState).status, "approved");
  const mismatchedException = structuredClone(exceptionState);
  mismatchedException.planApproval.designWorkflowApproval.advisorException.packageSha256 = "0".repeat(64);
  assert.equal(derivePlanLifecycle(mismatchedException).ok, false);
  const repeatedException = structuredClone(exceptionState);
  repeatedException.planApproval.designWorkflowApproval.advisorException.oneTime = false;
  assert.equal(derivePlanLifecycle(repeatedException).ok, false);
  const implementation = enterPlanImplementation({
    state: accepted,
    expectedStateSha256: sha256CanonicalJson(accepted),
    at: IMPLEMENTED,
  });
  assert.equal(implementation.ok, true, JSON.stringify(implementation));
  assert.equal(derivePlanLifecycle(implementation.state).status, "implementing");
  assert.deepEqual(Object.keys(implementation.state.activeFeature).sort(), ["id", "phase", "phaseHistory", "planPath"]);
  assert.deepEqual(implementation.state.activeFeature.phaseHistory, [{ phase: "implementation", at: IMPLEMENTED }]);
});

test("submission atomically rebinds Continuity authority before approval and implementation", () => {
  for (const profile of ["epic", "feature", "mini"]) {
    const initial = draft();
    const awaiting = submitted(initial, AUTHORITY, NOW, profile);
    assert.equal(awaiting.planSubmission.profile, profile);
    assert.equal(awaiting.continuity.revision, 1);
    assert.deepEqual(awaiting.continuity.authority, {
      prd: { path: AUTHORITY.planPath, sha256: AUTHORITY.planSha256 },
      spec: { path: AUTHORITY.specPath, sha256: AUTHORITY.specSha256 },
      result: null,
    });
    assert.deepEqual(awaiting.continuity.resume, {
      mode: "immediate",
      sourceRevision: 1,
      reasonCode: "active-turn",
    });
    const accepted = approved(awaiting);
    const implementation = enterPlanImplementation({
      state: accepted,
      expectedStateSha256: sha256CanonicalJson(accepted),
      at: IMPLEMENTED,
    });
    assert.equal(implementation.ok, true, JSON.stringify(implementation));
    assert.deepEqual(implementation.state.continuity, {
      ...awaiting.continuity,
      queueHead: {
        ...awaiting.continuity.queueHead,
        packageId: "implementation",
        actionId: "execute-slices",
        nextAction: "review",
      },
    });
    assert.equal(derivePlanLifecycle(implementation.state).status, "implementing");
  }
});

test("NVA-G19: an exact unapproved submission can be cancelled once, then historically retained", () => {
  const awaiting = submitted();
  const submissionSha256 = sha256CanonicalJson(awaiting.planSubmission);
  const result = cancelSubmittedPlan({
    state: awaiting,
    expectedStateSha256: sha256CanonicalJson(awaiting),
    expectedSubmissionSha256: submissionSha256,
    by: "PO",
    at: REOPENED,
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.replay, false);
  assert.deepEqual(result.cancellation, {
    schema: "pipeline.plan-cancellation.v1",
    featureId: "feature",
    submissionSha256,
    cancelledBy: "PO",
    cancelledAt: REOPENED,
  });
  assert.equal(result.state.planApproved, false);
  assert.equal(result.state.planSubmission, undefined);
  assert.equal(result.state.planApproval, undefined);
  assert.equal(result.state.planPresentation, undefined);
  assert.equal(result.state.planApprovalBriefing, undefined);
  assert.equal(result.state.continuity.revision, awaiting.continuity.revision + 1);
  assert.equal(derivePlanLifecycle(result.state).status, "draft");

  const replay = cancelSubmittedPlan({
    state: result.state,
    expectedStateSha256: sha256CanonicalJson(result.state),
    expectedSubmissionSha256: submissionSha256,
    by: "PO",
    at: REOPENED,
  });
  assert.equal(replay.ok, true, JSON.stringify(replay));
  assert.equal(replay.replay, true);
  assert.equal(replay.state, result.state);

  const successor = submitted(result.state, AUTHORITY, RESUBMITTED);
  assert.deepEqual(successor.planCancellation, result.cancellation);
  const approvedSuccessor = approved(successor, AUTHORITY, REAPPROVED);
  assert.equal(derivePlanLifecycle(approvedSuccessor).status, "approved");
  assert.deepEqual(approvedSuccessor.planCancellation, result.cancellation);
});

test("NVA-G19: cancellation rejects stale, malformed, approved, foreign, and already-cancelled requests", () => {
  const awaiting = submitted();
  const digest = sha256CanonicalJson(awaiting.planSubmission);
  const invalidRequests = [
    { state: awaiting, expectedStateSha256: "f".repeat(64), expectedSubmissionSha256: digest, by: "PO", at: REOPENED, code: "PLAN-CANCEL-STATE-STALE" },
    { state: awaiting, expectedStateSha256: sha256CanonicalJson(awaiting), expectedSubmissionSha256: "bad", by: "PO", at: REOPENED, code: "PLAN-CANCEL-REQUEST-INVALID" },
    { state: approved(awaiting), expectedStateSha256: sha256CanonicalJson(approved(awaiting)), expectedSubmissionSha256: digest, by: "PO", at: REOPENED, code: "PLAN-CANCEL-STATE-INVALID" },
    { state: awaiting, expectedStateSha256: sha256CanonicalJson(awaiting), expectedSubmissionSha256: "a".repeat(64), by: "PO", at: REOPENED, code: "PLAN-CANCEL-SUBMISSION-STALE" },
  ];
  for (const request of invalidRequests) {
    const result = cancelSubmittedPlan(request);
    assert.equal(result.ok, false, JSON.stringify(result));
    assert.equal(result.code, request.code);
  }
  const foreignReceipt = {
    ...awaiting,
    planCancellation: {
      schema: "pipeline.plan-cancellation.v1",
      featureId: "another-feature",
      submissionSha256: digest,
      cancelledBy: "PO",
      cancelledAt: REOPENED,
    },
  };
  assert.equal(derivePlanLifecycle(foreignReceipt).ok, false,
    "a cancellation receipt must be bound to the active feature");
  const cancelled = cancelSubmittedPlan({
    state: awaiting,
    expectedStateSha256: sha256CanonicalJson(awaiting),
    expectedSubmissionSha256: digest,
    by: "PO",
    at: REOPENED,
  }).state;
  for (const request of [
    { expectedSubmissionSha256: digest, by: "Other", at: REOPENED },
    { expectedSubmissionSha256: digest, by: "PO", at: REAPPROVED },
    { expectedSubmissionSha256: "a".repeat(64), by: "PO", at: REOPENED },
  ]) {
    const result = cancelSubmittedPlan({ state: cancelled, expectedStateSha256: sha256CanonicalJson(cancelled), ...request });
    assert.equal(result.ok, false, JSON.stringify(result));
    assert.equal(result.code, "PLAN-CANCEL-ALREADY-CANCELLED");
  }
});

test("B9.1 cancels the exact mixed state, preserves invalidation, and replays without a write", () => {
  const state = mixedPlanState();
  const request = mixedPlanRequest(state);
  const result = cancelMixedPlanState(request);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.replay, false);
  assert.deepEqual(result.recovery, {
    schema: "pipeline.plan-mixed-state-recovery.v1",
    featureId: "feature",
    submissionSha256: request.expectedSubmissionSha256,
    approvalSha256: request.expectedApprovalSha256,
    invalidationSha256: request.expectedInvalidationSha256,
    recoveredBy: "PO",
    recoveredAt: IMPLEMENTED,
    reason: request.reason,
  });
  assert.deepEqual(result.state.planInvalidation, state.planInvalidation);
  assert.equal(result.state.planApproved, false);
  assert.equal(result.state.activeFeature.phase, "design");
  for (const key of ["planSubmission", "planApproval", "planPresentation", "planApprovalBriefing"]) {
    assert.equal(result.state[key], undefined);
  }
  assert.equal(result.state.continuity.revision, state.continuity.revision + 1);
  assert.equal(derivePlanLifecycle(result.state).status, "draft");

  const replay = cancelMixedPlanState({
    ...request,
    state: result.state,
    expectedStateSha256: sha256CanonicalJson(result.state),
  });
  assert.equal(replay.ok, true, JSON.stringify(replay));
  assert.equal(replay.replay, true);
  assert.equal(replay.state, result.state);

  const successor = submitted(result.state, AUTHORITY, RESUBMITTED);
  assert.deepEqual(successor.planMixedStateRecovery, result.recovery);
  assert.equal(derivePlanLifecycle(successor).status, "awaiting-approval");
});

test("B9.1 refuses ordinary cancellation, current records, and a forged retained receipt", () => {
  const state = mixedPlanState();
  const ordinary = cancelSubmittedPlan({
    state,
    expectedStateSha256: sha256CanonicalJson(state),
    expectedSubmissionSha256: sha256CanonicalJson(state.planSubmission),
    by: "PO",
    at: IMPLEMENTED,
  });
  assert.equal(ordinary.code, "PLAN-CANCEL-STATE-INVALID");

  const currentApproval = structuredClone(state);
  currentApproval.planApproval.submissionSha256 = sha256CanonicalJson(currentApproval.planSubmission);
  currentApproval.planInvalidation.invalidatedApprovalSha256 = sha256CanonicalJson(currentApproval.planApproval);
  assert.equal(cancelMixedPlanState(mixedPlanRequest(currentApproval)).code, "PLAN-MIXED-CANCEL-STATE-INVALID");

  const currentInvalidation = structuredClone(state);
  currentInvalidation.planInvalidation.invalidatedSubmissionSha256 = sha256CanonicalJson(currentInvalidation.planSubmission);
  assert.equal(cancelMixedPlanState(mixedPlanRequest(currentInvalidation)).code, "PLAN-MIXED-CANCEL-STATE-INVALID");

  const wrongApproval = structuredClone(state);
  wrongApproval.planInvalidation.invalidatedApprovalSha256 = "f".repeat(64);
  assert.equal(cancelMixedPlanState(mixedPlanRequest(wrongApproval)).code, "PLAN-MIXED-CANCEL-STATE-INVALID");

  const recovered = cancelMixedPlanState(mixedPlanRequest(state)).state;
  const forged = structuredClone(recovered);
  forged.planMixedStateRecovery.extra = true;
  assert.equal(derivePlanLifecycle(forged).code, "PLAN-LIFECYCLE-MIXED-RECOVERY-INVALID");
  assert.equal(cancelMixedPlanState({
    ...mixedPlanRequest(state),
    state: forged,
    expectedStateSha256: sha256CanonicalJson(forged),
  }).code, "PLAN-MIXED-CANCEL-ALREADY-RECOVERED");
});

test("B9.1 binds all three record digests and exact recovery attribution", () => {
  const state = mixedPlanState();
  const request = mixedPlanRequest(state);
  for (const [field, code] of [
    ["expectedSubmissionSha256", "PLAN-MIXED-CANCEL-SUBMISSION-STALE"],
    ["expectedApprovalSha256", "PLAN-MIXED-CANCEL-APPROVAL-STALE"],
    ["expectedInvalidationSha256", "PLAN-MIXED-CANCEL-INVALIDATION-STALE"],
  ]) {
    const result = cancelMixedPlanState({ ...request, [field]: "f".repeat(64) });
    assert.equal(result.code, code, JSON.stringify(result));
  }
  const recovered = cancelMixedPlanState(request).state;
  for (const change of [
    { by: "Other" },
    { at: REAPPROVED },
    { reason: "Competing reason" },
    { expectedSubmissionSha256: "f".repeat(64) },
    { expectedApprovalSha256: "f".repeat(64) },
    { expectedInvalidationSha256: "f".repeat(64) },
  ]) {
    const result = cancelMixedPlanState({
      ...request,
      state: recovered,
      expectedStateSha256: sha256CanonicalJson(recovered),
      ...change,
    });
    assert.equal(result.code, "PLAN-MIXED-CANCEL-ALREADY-RECOVERED", JSON.stringify(result));
  }
});

test("submission fails closed for malformed, busy, overflow, path, and State-CAS inputs", () => {
  const valid = draft();
  const identity = {
    featureId: "feature",
    queueRevision: 0,
    packageId: valid.continuity.queueHead.packageId,
    actionId: valid.continuity.queueHead.actionId,
    dispatchId: "dispatch-01",
    attemptId: "attempt-01",
    authorityDigests: {
      prdSha256: valid.continuity.authority.prd.sha256,
      specSha256: valid.continuity.authority.spec.sha256,
      resultSha256: null,
    },
    routeRequestSha256: "a".repeat(64),
    mayDelegate: false,
  };
  const cases = [
    [
      {
        ...valid,
        continuity: {
          ...valid.continuity,
          runtime: { ...valid.continuity.runtime, activeDuty: "../bad" },
        },
      },
      "PLAN-SUBMIT-CONTINUITY-INVALID",
    ],
    [
      {
        ...valid,
        continuity: {
          ...valid.continuity,
          queueHead: {
            ...valid.continuity.queueHead,
            nextAction: "poll",
            dispatch: identity,
          },
        },
      },
      "PLAN-SUBMIT-CONTINUITY-BUSY",
    ],
    [
      {
        ...valid,
        continuity: {
          ...valid.continuity,
          queueHead: null,
          blocker: {
            type: "authority",
            signature: "authority-update-required",
            resumeCondition: { kind: "authority-update", evidenceSha256: null },
            decisionBrief: null,
          },
          resume: { mode: "resume-on-next-turn", sourceRevision: 0, reasonCode: "blocker" },
        },
      },
      "PLAN-SUBMIT-CONTINUITY-BUSY",
    ],
    [
      {
        ...valid,
        continuity: {
          ...valid.continuity,
          revision: Number.MAX_SAFE_INTEGER,
          resume: {
            mode: "immediate",
            sourceRevision: Number.MAX_SAFE_INTEGER,
            reasonCode: "active-turn",
          },
        },
      },
      "PLAN-SUBMIT-CONTINUITY-BUSY",
    ],
  ];
  for (const [state, code] of cases) {
    const result = submitPlan({
      state,
      expectedStateSha256: sha256CanonicalJson(state),
      poGateAuthority: AUTHORITY,
      profile: "feature",
      profileSha256: PROFILE,
      by: "Coordinator",
      at: NOW,
    });
    assert.equal(result.ok, false);
    assert.equal(result.code, code);
  }

  const pathDrift = submitPlan({
    state: valid,
    expectedStateSha256: sha256CanonicalJson(valid),
    poGateAuthority: { ...AUTHORITY, planPath: "specs/other/prd.md" },
    profile: "feature",
    profileSha256: PROFILE,
    by: "Coordinator",
    at: NOW,
  });
  assert.equal(pathDrift.code, "PLAN-SUBMIT-REQUEST-INVALID");

  const stale = submitPlan({
    state: valid,
    expectedStateSha256: "f".repeat(64),
    poGateAuthority: AUTHORITY,
    profile: "feature",
    profileSha256: PROFILE,
    by: "Coordinator",
    at: NOW,
  });
  assert.equal(stale.code, "PLAN-LIFECYCLE-STATE-STALE");
});

test("submission fails closed when a signed authority revision's binding conflicts with the gate's derived pair, and succeeds unconditionally on the ordinary matching-path case", () => {
  // A signed continuity-authority revision (recorded via the dedicated
  // revision path, never via submitPlan) rebound the PRD side of the binding
  // to a document other than the one this ordinary, unsigned submission's own
  // PO-gate view derives. That is not this submission's decision to overwrite.
  const prdRevised = draft();
  prdRevised.continuity = continuity({
    authority: {
      prd: { path: "specs/feature/prd-v2.md", sha256: "8".repeat(64) },
      spec: { path: AUTHORITY.specPath, sha256: "9".repeat(64) },
      result: null,
    },
  });
  const prdConflict = submitPlan({
    state: prdRevised,
    expectedStateSha256: sha256CanonicalJson(prdRevised),
    poGateAuthority: AUTHORITY,
    profile: "feature",
    profileSha256: PROFILE,
    by: "Coordinator",
    at: NOW,
  });
  assert.equal(prdConflict.ok, false);
  assert.equal(prdConflict.code, "PLAN-SUBMIT-AUTHORITY-PRD-CONFLICT");

  // Same shape, but the signed revision moved the Spec side of the binding.
  const specRevised = draft();
  specRevised.continuity = continuity({
    authority: {
      prd: { path: AUTHORITY.planPath, sha256: "8".repeat(64) },
      spec: { path: "specs/feature/spec-v2.md", sha256: "9".repeat(64) },
      result: null,
    },
  });
  const specConflict = submitPlan({
    state: specRevised,
    expectedStateSha256: sha256CanonicalJson(specRevised),
    poGateAuthority: AUTHORITY,
    profile: "feature",
    profileSha256: PROFILE,
    by: "Coordinator",
    at: NOW,
  });
  assert.equal(specConflict.ok, false);
  assert.equal(specConflict.code, "PLAN-SUBMIT-AUTHORITY-SPEC-CONFLICT");

  // The ordinary, routine case: the recorded binding's paths already match
  // the gate's derived pair (`continuity()`'s default fixture pairs each
  // path with a *different* sha256, i.e. content-digest drift on the same
  // document) -- this must succeed unconditionally, never gated.
  const ordinary = submitted(draft());
  assert.deepEqual(ordinary.continuity.authority, {
    prd: { path: AUTHORITY.planPath, sha256: AUTHORITY.planSha256 },
    spec: { path: AUTHORITY.specPath, sha256: AUTHORITY.specSha256 },
    result: null,
  });
});

test("V2 revocation atomically returns the feature to design and the exact legacy mixed postimage recovers", () => {
  const approval = {
    schema: "pipeline.plan-approval.v2",
    approvedBy: "PO",
    approvedAt: NOW,
    specBoundBy: "PO",
    specBoundAt: NOW,
    poGateAuthority: AUTHORITY,
  };
  const original = {
    schema: "pipeline.state.v0",
    activeFeature: { id: "feature", planPath: AUTHORITY.planPath, phase: "implementation" },
    planApproved: true,
    planApproval: approval,
    continuity: continuity(),
  };
  const revocation = revokePlanV2({
    state: original,
    expectedStateSha256: sha256CanonicalJson(original),
    expectedPlanSha256: PLAN,
    expectedSpecSha256: SPEC,
    by: "PO",
    at: LATER,
  });
  assert.equal(revocation.ok, true, JSON.stringify(revocation));
  assert.equal(revocation.state.activeFeature.phase, "design");
  assert.deepEqual(revocation.state.activeFeature.phaseHistory, [{ phase: "design", at: LATER }]);

  const legacyMixed = {
    ...revocation.state,
    activeFeature: { ...revocation.state.activeFeature, phase: "implementation" },
  };
  const planned = planLegacyV2RevocationRecovery({
    state: legacyMixed,
    expectedStateSha256: sha256CanonicalJson(legacyMixed),
    by: "Phoenix PO",
    at: REOPENED,
  });
  assert.equal(planned.ok, true, JSON.stringify(planned));
  assert.equal(planned.state.activeFeature.phase, "design");
  assert.deepEqual(planned.state.activeFeature.phaseHistory, [
    { phase: "design", at: LATER },
    { phase: "design", at: REOPENED },
  ]);
  assert.equal(planned.state.planApproval, undefined);
  assert.equal(planned.state.planRevocation, undefined);
  assert.deepEqual(planned.state.continuity, legacyMixed.continuity);
  assert.equal(derivePlanLifecycle(planned.state).status, "draft");

  const applied = applyLegacyV2RevocationRecovery({
    state: legacyMixed,
    expectedPreimageSha256: planned.preimageSha256,
    expectedPostimageSha256: planned.postimageSha256,
    by: "Phoenix PO",
    at: REOPENED,
  });
  assert.equal(applied.ok, true, JSON.stringify(applied));
  assert.equal(applied.replay, false);
  const replay = applyLegacyV2RevocationRecovery({
    state: applied.state,
    expectedPreimageSha256: planned.preimageSha256,
    expectedPostimageSha256: planned.postimageSha256,
    by: "Phoenix PO",
    at: REOPENED,
  });
  assert.equal(replay.ok, true, JSON.stringify(replay));
  assert.equal(replay.replay, true);
  assert.equal(planLegacyV2RevocationRecovery({
    state: { ...legacyMixed, planSubmission: {} },
    expectedStateSha256: sha256CanonicalJson({ ...legacyMixed, planSubmission: {} }),
    by: "Phoenix PO",
    at: REOPENED,
  }).code, "PS-V2-LEGACY-RECOVERY-INELIGIBLE");
  for (const state of [
    { ...legacyMixed, planRecovery: { schema: "unrelated" } },
    { ...legacyMixed, unrecognisedFutureState: true },
    { ...legacyMixed, updatedAt: "not-an-iso-time" },
  ]) {
    assert.equal(planLegacyV2RevocationRecovery({
      state,
      expectedStateSha256: sha256CanonicalJson(state),
      by: "Phoenix PO",
      at: REOPENED,
    }).code, "PS-V2-LEGACY-RECOVERY-INELIGIBLE");
  }
});

test("current v6 approval can be revoked and replayed, but a forged submission binding cannot", () => {
  const accepted = approved();
  assert.equal(accepted.planApproval.schema, "pipeline.plan-approval.v7");
  const request = {
    state: accepted,
    expectedStateSha256: sha256CanonicalJson(accepted),
    expectedPlanSha256: PLAN,
    expectedSpecSha256: SPEC,
    by: "PO",
    at: REOPENED,
  };
  const revoked = revokePlanV2(request);
  assert.equal(revoked.ok, true, JSON.stringify(revoked));
  assert.equal(revoked.state.planApproved, false);
  assert.equal(revoked.state.activeFeature.phase, "design");
  const implementation = enterPlanImplementation({ state: accepted, expectedStateSha256: sha256CanonicalJson(accepted), at: IMPLEMENTED });
  assert.equal(implementation.ok, true, JSON.stringify(implementation));
  const implementationRevoked = revokePlanV2({
    ...request, state: implementation.state, expectedStateSha256: sha256CanonicalJson(implementation.state),
  });
  assert.equal(implementationRevoked.ok, true, JSON.stringify(implementationRevoked));
  assert.equal(implementationRevoked.state.activeFeature.phase, "design");
  const replay = revokePlanV2({ ...request, state: revoked.state, expectedStateSha256: sha256CanonicalJson(revoked.state) });
  assert.equal(replay.ok, true, JSON.stringify(replay));
  assert.equal(replay.replay, true);
  const forged = { ...accepted, planApproval: { ...accepted.planApproval, submissionSha256: "f".repeat(64) } };
  const denied = revokePlanV2({ ...request, state: forged, expectedStateSha256: sha256CanonicalJson(forged) });
  assert.equal(denied.ok, false);
  assert.equal(denied.code, "PS-V2-APPROVAL-INVALID");
  const forgedReplay = { ...revoked.state, planApproval: { ...revoked.state.planApproval, submissionSha256: "f".repeat(64) } };
  const replayDenied = revokePlanV2({ ...request, state: forgedReplay, expectedStateSha256: sha256CanonicalJson(forgedReplay) });
  assert.equal(replayDenied.ok, false);
  assert.equal(replayDenied.code, "PS-V2-APPROVAL-INVALID");
});

test("repeated draft edits remain writable while edit-after-submit requires reopen", () => {
  const initial = draft();
  assert.equal(derivePlanLifecycle(initial, { planSha256: "8".repeat(64), specSha256: "9".repeat(64) }).status, "draft");
  const awaiting = submitted(initial);
  const drifted = derivePlanLifecycle(awaiting, {
    planSha256: "8".repeat(64),
    specSha256: SPEC,
    profileSha256: PROFILE,
  });
  assert.equal(drifted.status, "draft");
  assert.equal(drifted.code, "PLAN-LIFECYCLE-DIGEST-DRIFT");
  assert.equal(drifted.nextAction, "reopen-design");
  const staleApproval = derivePlanLifecycle(approved(awaiting), {
    planSha256: "8".repeat(64),
    specSha256: SPEC,
    profileSha256: PROFILE,
  });
  assert.equal(staleApproval.ok, false);
  assert.equal(staleApproval.nextAction, "reopen-design");
});

test("reopen invalidates exact authority and permits repeated edits before exact reapproval", () => {
  const firstApproval = approved();
  const reopened = reopenPlanDesign({
    state: firstApproval,
    expectedStateSha256: sha256CanonicalJson(firstApproval),
    by: "PO",
    at: REOPENED,
  });
  assert.equal(reopened.ok, true);
  assert.equal(derivePlanLifecycle(reopened.state).status, "draft");
  assert.equal(reopened.state.planApproved, false);
  assert.equal(reopened.state.planInvalidation.invalidatedSubmissionSha256, sha256CanonicalJson(firstApproval.planSubmission));
  assert.equal(reopened.state.planInvalidation.invalidatedApprovalSha256, sha256CanonicalJson(firstApproval.planApproval));
  assert.equal(derivePlanLifecycle(reopened.state, {
    planSha256: "a".repeat(64),
    specSha256: "b".repeat(64),
  }).status, "draft");

  const changedAuthority = {
    ...AUTHORITY,
    planSha256: "a".repeat(64),
    specSha256: "b".repeat(64),
  };
  const secondSubmission = submitted(reopened.state, changedAuthority, RESUBMITTED);
  const withHistoricalRevocation = {
    ...secondSubmission,
    planRevocation: {
      schema: "pipeline.plan-revocation.v2",
      planPath: AUTHORITY.planPath,
      planSha256: AUTHORITY.planSha256,
      specPath: AUTHORITY.specPath,
      specSha256: AUTHORITY.specSha256,
      revokedBy: "PO",
      revokedAt: REOPENED,
    },
  };
  assert.equal(derivePlanLifecycle(withHistoricalRevocation).status, "awaiting-approval");
  const secondApproval = approved(withHistoricalRevocation, changedAuthority, REAPPROVED);
  assert.equal(derivePlanLifecycle(secondApproval, {
    planSha256: changedAuthority.planSha256,
    specSha256: changedAuthority.specSha256,
    profileSha256: PROFILE,
  }).status, "approved");
  assert.notEqual(secondApproval.planApproval.submissionSha256, firstApproval.planApproval.submissionSha256);
  assert.equal(secondApproval.planRevocation, undefined);
});

test("resubmission clears a native continuation bound to the preceding authority", async () => {
  const accepted = approved();
  const implementation = enterPlanImplementation({
    state: accepted,
    expectedStateSha256: sha256CanonicalJson(accepted),
    at: IMPLEMENTED,
  });
  assert.equal(implementation.ok, true);
  const activated = await reconcileRunnerNativeContinuation({
    continuity: implementation.state.continuity,
    activeFeature: implementation.state.activeFeature,
    continuationId: "nova-replan",
    runner: { runnerId: "codex", adapterVersion: "v2", capability: "available" },
    event: { kind: "activate", atRevision: implementation.state.continuity.revision },
    adapter: async () => ({
      ok: true,
      code: "CGH-ACTIVE",
      status: "active",
      readback: {
        goalIdSha256: "f".repeat(64),
        generation: 0,
        observedAt: REOPENED,
        status: "active",
      },
    }),
  });
  assert.equal(activated.ok, true, JSON.stringify(activated));
  const running = { ...implementation.state, continuity: activated.next };
  const reopened = reopenPlanDesign({
    state: running,
    expectedStateSha256: sha256CanonicalJson(running),
    by: "PO",
    at: REOPENED,
  });
  assert.equal(reopened.ok, true, JSON.stringify(reopened));
  const resubmitted = submitPlan({
    state: reopened.state,
    expectedStateSha256: sha256CanonicalJson(reopened.state),
    poGateAuthority: { ...AUTHORITY, planSha256: "a".repeat(64), specSha256: "b".repeat(64) },
    profile: "feature",
    profileSha256: PROFILE,
    by: "Coordinator",
    at: RESUBMITTED,
  });
  assert.equal(resubmitted.ok, true, JSON.stringify(resubmitted));
  assert.equal(resubmitted.state.continuity.nativeContinuation, null);
  assert.equal(resubmitted.state.planApproval, undefined);
  assert.equal(resubmitted.state.planPresentation, undefined);
  assert.equal(resubmitted.state.planApprovalBriefing, undefined);
  assert.deepEqual(resubmitted.state.planInvalidation, reopened.state.planInvalidation);
  assert.equal(derivePlanLifecycle(resubmitted.state).status, "awaiting-approval");

  const mismatched = { ...reopened.state, planInvalidation: {
    ...reopened.state.planInvalidation, invalidatedApprovalSha256: "0".repeat(64),
  } };
  const refused = submitPlan({
    state: mismatched,
    expectedStateSha256: sha256CanonicalJson(mismatched),
    poGateAuthority: { ...AUTHORITY, planSha256: "a".repeat(64), specSha256: "b".repeat(64) },
    profile: "feature",
    profileSha256: PROFILE,
    by: "Coordinator",
    at: RESUBMITTED,
  });
  assert.equal(refused.ok, false);
  assert.equal(refused.code, "PLAN-SUBMIT-RETAINED-APPROVAL-UNBOUND");
});

test("restart/resume is deterministic and hostile or contradictory states fail closed", () => {
  const state = approved();
  const serialized = JSON.parse(JSON.stringify(state));
  assert.deepEqual(derivePlanLifecycle(serialized), derivePlanLifecycle(state));
  for (const hostile of [
    { ...state, activeFeature: { ...state.activeFeature, extra: true } },
    { ...state, planSubmission: { ...state.planSubmission, profile: "full" } },
    { ...state, planInvalidation: { schema: "pipeline.plan-invalidation.v1" } },
    { ...state, planApproved: false },
  ]) {
    assert.equal(derivePlanLifecycle(hostile).ok, false);
  }
});

test("legacy approval derives approved or implementing until its next sanctioned write", () => {
  const legacy = {
    schema: "pipeline.state.v0",
    activeFeature: { id: "feature", planPath: AUTHORITY.planPath, phase: "design" },
    planApproved: true,
    planApproval: { approvedBy: "PO", approvedAt: NOW },
  };
  assert.equal(derivePlanLifecycle(legacy).status, "approved");
  legacy.activeFeature.phase = "implementation";
  assert.equal(derivePlanLifecycle(legacy).status, "implementing");
});

test("reopen-design retires a pre-submission V2 approval as a profile-independent draft", () => {
  for (const profile of ["epic", "feature", "mini"]) {
    // V2 states predate V3 submission/profile evidence. In particular, no
    // profile is present in the state, so every modern profile takes this same
    // closed compatibility transition.
    const legacy = {
      schema: "pipeline.state.v0",
      activeFeature: { id: `${profile}-legacy`, planPath: AUTHORITY.planPath, phase: "implementation" },
      planApproved: true,
      planApproval: {
        schema: "pipeline.plan-approval.v2",
        approvedBy: "PO",
        approvedAt: NOW,
        specBoundBy: "PO",
        specBoundAt: LATER,
        poGateAuthority: AUTHORITY,
      },
    };
    const reopened = reopenPlanDesign({
      state: legacy,
      expectedStateSha256: sha256CanonicalJson(legacy),
      by: "PO",
      at: REOPENED,
    });
    assert.equal(reopened.ok, true, `${profile}: ${JSON.stringify(reopened)}`);
    assert.equal(reopened.replay, false);
    assert.equal(reopened.invalidation, null);
    assert.equal(reopened.state.activeFeature.phase, "design");
    assert.deepEqual(reopened.state.activeFeature.phaseHistory, [{ phase: "design", at: REOPENED }]);
    assert.equal(reopened.state.planApproved, false);
    assert.equal(Object.hasOwn(reopened.state, "planSubmission"), false);
    assert.equal(Object.hasOwn(reopened.state, "planApproval"), false);
    assert.equal(Object.hasOwn(reopened.state, "planInvalidation"), false);
    assert.equal(derivePlanLifecycle(reopened.state).status, "draft");

    const replay = reopenPlanDesign({
      state: reopened.state,
      expectedStateSha256: sha256CanonicalJson(reopened.state),
      by: "PO",
      at: REAPPROVED,
    });
    assert.equal(replay.ok, true);
    assert.equal(replay.replay, true);
    assert.equal(replay.state, reopened.state);
  }
});

test("reopen-design fails closed for drifted or inconsistent pre-submission V2 states", () => {
  const legacy = {
    schema: "pipeline.state.v0",
    activeFeature: { id: "legacy", planPath: AUTHORITY.planPath, phase: "implementation" },
    planApproved: true,
    planApproval: {
      schema: "pipeline.plan-approval.v2",
      approvedBy: "PO",
      approvedAt: NOW,
      specBoundBy: "PO",
      specBoundAt: LATER,
      poGateAuthority: AUTHORITY,
    },
  };
  const drifted = {
    ...legacy,
    activeFeature: { ...legacy.activeFeature, planPath: "specs/other/prd.md" },
  };
  const inconsistent = { ...legacy, planInvalidation: {
    schema: "pipeline.plan-invalidation.v1",
    featureId: legacy.activeFeature.id,
    invalidatedSubmissionSha256: "8".repeat(64),
    invalidatedApprovalSha256: null,
    invalidatedBy: "PO",
    invalidatedAt: REOPENED,
    reason: "reopen-design",
  } };
  for (const state of [drifted, inconsistent]) {
    const result = reopenPlanDesign({
      state,
      expectedStateSha256: sha256CanonicalJson(state),
      by: "PO",
      at: REOPENED,
    });
    assert.equal(result.ok, false);
    assert.equal(result.code, "PLAN-REOPEN-SUBMISSION-INVALID");
  }
  const stale = reopenPlanDesign({
    state: legacy,
    expectedStateSha256: sha256CanonicalJson({ ...legacy, planApproved: false }),
    by: "PO",
    at: REOPENED,
  });
  assert.equal(stale.ok, false);
  assert.equal(stale.code, "PLAN-REOPEN-STATE-STALE");
});

test("AC-047-149/150: successor approvals seal fresh invalidation audit and v3 migration is closed", () => {
  const first = approved();
  const firstReopen = reopenPlanDesign({ state: first, expectedStateSha256: sha256CanonicalJson(first), by: "PO", at: REOPENED });
  assert.equal(firstReopen.ok, true);
  const successorSubmission = submitted(firstReopen.state, AUTHORITY, RESUBMITTED);
  const successor = approved(successorSubmission, AUTHORITY, REAPPROVED);
  const priorInvalidationSha256 = sha256CanonicalJson(firstReopen.invalidation);
  assert.equal(successor.planApproval.schema, "pipeline.plan-approval.v7");
  assert.equal(successor.planApproval.priorInvalidationSha256, priorInvalidationSha256);
  assert.equal(derivePlanLifecycle(successor).status, "approved");

  const missingSeal = { ...successor, planApproval: { ...successor.planApproval } };
  delete missingSeal.planApproval.priorInvalidationSha256;
  assert.equal(derivePlanLifecycle(missingSeal).ok, false);
  const wrongSeal = { ...successor, planApproval: { ...successor.planApproval, priorInvalidationSha256: "f".repeat(64) } };
  assert.equal(derivePlanLifecycle(wrongSeal).ok, false);

  const v4WithAudit = { ...successor, planApproval: { ...successor.planApproval, schema: "pipeline.plan-approval.v4" } };
  delete v4WithAudit.planApproval.designAdvisorAdmissionSha256;
  delete v4WithAudit.planApproval.designWorkflowPackagePath;
  delete v4WithAudit.planApproval.designWorkflowPackageSha256;
  delete v4WithAudit.planApproval.designWorkflowApproval;
  v4WithAudit.planApproval.priorInvalidationSha256 = null;
  assert.equal(derivePlanLifecycle(v4WithAudit).ok, false);
  const sealed = sealCurrentPlanApproval({ state: v4WithAudit, expectedStateSha256: sha256CanonicalJson(v4WithAudit) });
  assert.equal(sealed.ok, true, JSON.stringify(sealed));
  assert.equal(sealed.state.planApproval.approvedBy, "PO");
  assert.equal(sealed.state.planApproval.priorInvalidationSha256, priorInvalidationSha256);
  assert.equal(derivePlanLifecycle(sealed.state).status, "approved");

  const v3WithoutAudit = { ...first, planApproval: { ...first.planApproval, schema: "pipeline.plan-approval.v3" } };
  delete v3WithoutAudit.planApproval.priorInvalidationSha256;
  delete v3WithoutAudit.planApproval.designAdvisorAdmissionSha256;
  delete v3WithoutAudit.planApproval.designWorkflowPackagePath;
  delete v3WithoutAudit.planApproval.designWorkflowPackageSha256;
  delete v3WithoutAudit.planApproval.designWorkflowApproval;
  assert.equal(derivePlanLifecycle(v3WithoutAudit).status, "approved");

  const secondAt = "2026-07-30T20:25:00.000Z";
  const secondReopen = reopenPlanDesign({ state: successor, expectedStateSha256: sha256CanonicalJson(successor), by: "PO", at: secondAt });
  assert.equal(secondReopen.ok, true);
  assert.equal(secondReopen.replay, false);
  assert.equal(secondReopen.invalidation.invalidatedAt, secondAt);
  assert.notEqual(secondReopen.invalidation.invalidatedSubmissionSha256, firstReopen.invalidation.invalidatedSubmissionSha256);
  assert.equal(secondReopen.invalidation.invalidatedApprovalSha256, sha256CanonicalJson(successor.planApproval));
});

test("new approval requires a design-workflow package exactly for epic and feature profiles", () => {
  const feature = submitted();
  const lifecycle = derivePlanLifecycle(feature);
  const missing = approveSubmittedPlan({
    state: feature,
    expectedStateSha256: sha256CanonicalJson(feature),
    expectedSubmissionSha256: lifecycle.submissionSha256,
    poGateAuthority: AUTHORITY,
    profileSha256: PROFILE,
    by: "PO",
    at: LATER,
  });
  assert.equal(missing.ok, false);
  assert.equal(missing.code, "PLAN-APPROVE-DESIGN-WORKFLOW-PROFILE-INVALID");

  const accepted = approved(feature);
  assert.equal(accepted.planApproval.designAdvisorAdmissionSha256, ADVISOR);
  assert.equal(accepted.planApproval.designWorkflowPackagePath, DESIGN_WORKFLOW_PACKAGE_PATH);
  assert.equal(accepted.planApproval.designWorkflowPackageSha256, DESIGN_WORKFLOW_PACKAGE_SHA256);
  assert.equal(derivePlanLifecycle(accepted).status, "approved");

  const mini = submitted(draft(), AUTHORITY, NOW, "mini");
  const miniLifecycle = derivePlanLifecycle(mini);
  const miniAccepted = approveSubmittedPlan({
    state: mini,
    expectedStateSha256: sha256CanonicalJson(mini),
    expectedSubmissionSha256: miniLifecycle.submissionSha256,
    poGateAuthority: AUTHORITY,
    profileSha256: PROFILE,
    by: "PO",
    at: LATER,
    designAdvisorAdmissionSha256: null,
    designWorkflowPackagePath: null,
    designWorkflowPackageSha256: null,
  });
  assert.equal(miniAccepted.ok, true, JSON.stringify(miniAccepted));
  assert.equal(miniAccepted.approval.designAdvisorAdmissionSha256, null);
  assert.equal(miniAccepted.approval.designWorkflowPackagePath, null);
  assert.equal(miniAccepted.approval.designWorkflowPackageSha256, null);
});

test("appendPhaseHistory is purely additive and order-preserving", () => {
  assert.deepEqual(
    appendPhaseHistory({ id: "feature", planPath: AUTHORITY.planPath, phase: "design" }, "implementation", NOW),
    [{ phase: "implementation", at: NOW }],
  );
  const withHistory = {
    id: "feature",
    planPath: AUTHORITY.planPath,
    phase: "implementation",
    phaseHistory: [{ phase: "implementation", at: NOW }],
  };
  assert.deepEqual(appendPhaseHistory(withHistory, "design", LATER), [
    { phase: "implementation", at: NOW },
    { phase: "design", at: LATER },
  ]);
});

test("NVA-W4-02B: phase transitions accumulate phaseHistory, and an activeFeature with no phaseHistory still validates", () => {
  // Old-shape activeFeature (no `phaseHistory` key at all) predates this
  // field and must stay a valid draft state forever -- nothing here
  // backfills or requires history for a feature created before this change.
  const oldShapeDraft = draft();
  assert.equal(Object.hasOwn(oldShapeDraft.activeFeature, "phaseHistory"), false);
  assert.equal(derivePlanLifecycle(oldShapeDraft).status, "draft");

  // Submission/approval never touch activeFeature, so it stays old-shape
  // right up to the first actual phase transition.
  const accepted = approved();
  assert.equal(Object.hasOwn(accepted.activeFeature, "phaseHistory"), false);

  const implementation = enterPlanImplementation({
    state: accepted,
    expectedStateSha256: sha256CanonicalJson(accepted),
    at: IMPLEMENTED,
  });
  assert.equal(implementation.ok, true, JSON.stringify(implementation));
  assert.deepEqual(implementation.state.activeFeature.phaseHistory, [{ phase: "implementation", at: IMPLEMENTED }]);
  assert.equal(derivePlanLifecycle(implementation.state).status, "implementing");

  // A second transition (reopen back to design) appends rather than replaces.
  const reopened = reopenPlanDesign({
    state: implementation.state,
    expectedStateSha256: sha256CanonicalJson(implementation.state),
    by: "PO",
    at: REOPENED,
  });
  assert.equal(reopened.ok, true, JSON.stringify(reopened));
  assert.deepEqual(reopened.state.activeFeature.phaseHistory, [
    { phase: "implementation", at: IMPLEMENTED },
    { phase: "design", at: REOPENED },
  ]);
  assert.equal(derivePlanLifecycle(reopened.state).status, "draft");

  // A malformed phaseHistory entry (unknown phase) fails the state closed
  // rather than being silently accepted.
  const malformedPhase = {
    ...reopened.state,
    activeFeature: {
      ...reopened.state.activeFeature,
      phaseHistory: [{ phase: "not-a-real-phase", at: REOPENED }],
    },
  };
  assert.equal(derivePlanLifecycle(malformedPhase).ok, false);

  // A malformed phaseHistory entry (non-canonical timestamp) also fails closed.
  const malformedAt = {
    ...reopened.state,
    activeFeature: {
      ...reopened.state.activeFeature,
      phaseHistory: [{ phase: "design", at: "not-an-iso-time" }],
    },
  };
  assert.equal(derivePlanLifecycle(malformedAt).ok, false);

  // A phaseHistory that isn't even an array also fails closed.
  const malformedShape = {
    ...reopened.state,
    activeFeature: { ...reopened.state.activeFeature, phaseHistory: "not-an-array" },
  };
  assert.equal(derivePlanLifecycle(malformedShape).ok, false);
});

// NVA-R3-PRDBIND (backlog:
// 2026-08-29-prd-binding-precedes-framing-with-no-reopen-path-back.md):
// `draft()` is exactly the shape `buildCoordinatorSourcedPromotionPlan()`
// (onboarding-continuity.mjs) writes for a fresh `applyOnboardingBootstrapBind()`
// bind -- an authority-bound feature, phase "design", `planApproved: false`, with
// no `planSubmission`/`planApproval`/`planInvalidation` key at all, because
// binding a PRD is not itself a submission. Before this fix, `reopenPlanDesign()`
// treated this shape as "already open, nothing to do" and returned the state
// byte-identical with `invalidation: null` -- but the write-time guard's only
// release condition (guard-lifecycle-ready.mjs `boundAuthorityDocumentPath()`) is
// a real `planInvalidation` object, so a session landing here from a session order
// that bound before framing had no sanctioned way back to an editable document.
test("NVA-R3-PRDBIND: reopen-design releases a bootstrap-bind-apply feature that was bound before it was ever submitted", () => {
  const bound = draft();
  assert.equal(derivePlanLifecycle(bound).status, "draft");

  const reopened = reopenPlanDesign({
    state: bound,
    expectedStateSha256: sha256CanonicalJson(bound),
    by: "PO",
    at: REOPENED,
  });
  assert.equal(reopened.ok, true, JSON.stringify(reopened));
  assert.equal(reopened.replay, false);
  assert.notEqual(reopened.invalidation, null);
  assert.equal(reopened.invalidation.reason, "pipeline.reopen-bound-unsubmitted-prd");
  assert.equal(reopened.invalidation.invalidatedSubmissionSha256, null);
  assert.equal(reopened.invalidation.invalidatedApprovalSha256, null);
  assert.equal(reopened.invalidation.featureId, bound.activeFeature.id);
  assert.notEqual(reopened.state, bound);
  assert.equal(reopened.state.planInvalidation, reopened.invalidation);
  assert.equal(reopened.state.activeFeature.phase, "design");
  assert.equal(reopened.state.planApproved, false);
  assert.equal(derivePlanLifecycle(reopened.state).status, "draft");

  // Idempotent: calling reopen-design again on the already-released state
  // replays rather than manufacturing a second invalidation record.
  const replay = reopenPlanDesign({
    state: reopened.state,
    expectedStateSha256: sha256CanonicalJson(reopened.state),
    by: "PO",
    at: "2026-07-30T20:12:00.000Z",
  });
  assert.equal(replay.ok, true, JSON.stringify(replay));
  assert.equal(replay.replay, true);
  assert.equal(replay.state, reopened.state);

  // The released document is now genuinely editable through the ordinary
  // sanctioned route: submit-plan works against it exactly as it would
  // against any other freshly reopened draft.
  const resubmitted = submitted(reopened.state, AUTHORITY, RESUBMITTED);
  assert.equal(derivePlanLifecycle(resubmitted).status, "awaiting-approval");
});

// NVA-CF-MINORPUSH: a null invalidatedSubmissionSha256 is only truthful for
// reopenPlanDesign()'s bound-unsubmitted-binding path
// (reason === REOPEN_UNSUBMITTED_BINDING_REASON, "pipeline.reopen-bound-unsubmitted-prd"),
// which never had a real submission to hash. Every other reason
// ("reopen-design", "document-drift") always writes over a real prior
// submission, so a null hash there is a forged/incomplete record, not a
// legitimate one -- validPlanInvalidation() must reject it even though the
// reason itself is otherwise a member of the allowed set.
test("NVA-CF-MINORPUSH: a null invalidatedSubmissionSha256 is rejected for reasons other than the unsubmitted-binding one", () => {
  const state = submitted();
  const forged = {
    ...state,
    planInvalidation: {
      schema: "pipeline.plan-invalidation.v1",
      featureId: state.activeFeature.id,
      invalidatedSubmissionSha256: null,
      invalidatedApprovalSha256: null,
      invalidatedBy: "PO",
      invalidatedAt: REOPENED,
      reason: "reopen-design",
    },
  };
  const lifecycle = derivePlanLifecycle(forged);
  assert.equal(lifecycle.ok, false);
  assert.equal(lifecycle.code, "PLAN-LIFECYCLE-INVALIDATION-INVALID");

  // The exact same shape IS accepted when the reason is the genuine
  // bound-unsubmitted-binding one -- proving the rejection above is about
  // the reason coupling, not about null in general.
  const legitimate = {
    ...state,
    planInvalidation: {
      ...forged.planInvalidation,
      reason: "pipeline.reopen-bound-unsubmitted-prd",
    },
  };
  assert.notEqual(derivePlanLifecycle(legitimate).code, "PLAN-LIFECYCLE-INVALIDATION-INVALID");
});

test("Cancellation receipt for an older submission cannot strand the exact current successor",()=>{
  const first=submitted(),firstSha=sha256CanonicalJson(first.planSubmission),cancelled=cancelSubmittedPlan({state:first,expectedStateSha256:sha256CanonicalJson(first),expectedSubmissionSha256:firstSha,by:"PO",at:REOPENED});assert.equal(cancelled.ok,true);
  const next=submitted(cancelled.state,AUTHORITY,RESUBMITTED),nextSha=sha256CanonicalJson(next.planSubmission);assert.notEqual(nextSha,firstSha);const oldReceipt=structuredClone(next.planCancellation);
  const result=cancelSubmittedPlan({state:next,expectedStateSha256:sha256CanonicalJson(next),expectedSubmissionSha256:nextSha,by:"PO",at:REAPPROVED});assert.equal(result.ok,true,JSON.stringify(result));assert.equal(result.replay,false);assert.equal(result.cancellation.schema,"pipeline.plan-cancellation.v2");assert.equal(result.cancellation.submissionSha256,nextSha);assert.deepEqual(result.cancellation.previousCancellation,oldReceipt);assert.deepEqual(next.planCancellation,oldReceipt);assert.equal(result.state.planSubmission,undefined);assert.equal(derivePlanLifecycle(result.state).status,"draft");assert.equal(validPlanCancellation(result.cancellation),true);
  const replay=cancelSubmittedPlan({state:result.state,expectedStateSha256:sha256CanonicalJson(result.state),expectedSubmissionSha256:nextSha,by:"PO",at:REAPPROVED});assert.equal(replay.ok,true);assert.equal(replay.replay,true);assert.equal(replay.state,result.state);assert.equal(replay.cancellation,result.state.planCancellation);
  const oldReplay=cancelSubmittedPlan({state:result.state,expectedStateSha256:sha256CanonicalJson(result.state),expectedSubmissionSha256:firstSha,by:"PO",at:REOPENED});assert.equal(oldReplay.ok,false);assert.equal(oldReplay.code,"PLAN-CANCEL-ALREADY-CANCELLED");
  const third=submitted(result.state,AUTHORITY,IMPLEMENTED);const thirdResult=cancelSubmittedPlan({state:third,expectedStateSha256:sha256CanonicalJson(third),expectedSubmissionSha256:sha256CanonicalJson(third.planSubmission),by:"PO",at:"2026-07-30T20:35:00.000Z"});assert.equal(thirdResult.ok,true);assert.deepEqual(thirdResult.cancellation.previousCancellation,result.cancellation);assert.deepEqual(thirdResult.cancellation.previousCancellation.previousCancellation,oldReceipt);
});
test("Historic cancellation never cancels stale, approved or foreign current submissions",()=>{
 const first=submitted(),firstSha=sha256CanonicalJson(first.planSubmission),cancelled=cancelSubmittedPlan({state:first,expectedStateSha256:sha256CanonicalJson(first),expectedSubmissionSha256:firstSha,by:"PO",at:REOPENED}).state,next=submitted(cancelled,AUTHORITY,RESUBMITTED),before=sha256CanonicalJson(next);
 for(const [state,submissionSha,code]of [[next,firstSha,"PLAN-CANCEL-ALREADY-CANCELLED"],[next,"f".repeat(64),"PLAN-CANCEL-SUBMISSION-STALE"],[approved(next,AUTHORITY,REAPPROVED),sha256CanonicalJson(next.planSubmission),"PLAN-CANCEL-STATE-INVALID"]]){const result=cancelSubmittedPlan({state,expectedStateSha256:sha256CanonicalJson(state),expectedSubmissionSha256:submissionSha,by:"PO",at:IMPLEMENTED});assert.equal(result.ok,false);assert.equal(result.code,code);}
 assert.equal(sha256CanonicalJson(next),before);assert.equal(derivePlanLifecycle({...next,planCancellation:{...next.planCancellation,featureId:"foreign"}}).ok,false);
});
test("Cancellation history schema remains closed, bounded, feature-bound and preserves every prior fact",()=>{
 const old={schema:"pipeline.plan-cancellation.v1",featureId:"feature",submissionSha256:"a".repeat(64),cancelledBy:"PO",cancelledAt:REOPENED},current={...old,schema:"pipeline.plan-cancellation.v2",submissionSha256:"b".repeat(64),cancelledAt:REAPPROVED,previousCancellation:old};assert.equal(validPlanCancellation(old),true);assert.equal(validPlanCancellation(current),true);
 for(const mutate of [v=>{v.unexpected=true;},v=>{v.previousCancellation.featureId="foreign";},v=>{v.previousCancellation.unexpected=true;},v=>{v.previousCancellation.submissionSha256=v.submissionSha256;},v=>{v.previousCancellation.cancelledAt=IMPLEMENTED;},v=>{v.previousCancellation=null;},v=>{v.cancelledBy="x".repeat(65537);}]){const value=structuredClone(current);mutate(value);assert.equal(validPlanCancellation(value),false);}
 let history={...old,submissionSha256:"1".padStart(64,"0")};for(let i=2;i<=64;i++)history={...old,schema:"pipeline.plan-cancellation.v2",submissionSha256:i.toString(16).padStart(64,"0"),previousCancellation:history};assert.equal(validPlanCancellation(history),true);
 const before={...draft(),planCancellation:history},next=submitted(before,AUTHORITY,RESUBMITTED),digest=sha256CanonicalJson(next),result=cancelSubmittedPlan({state:next,expectedStateSha256:digest,expectedSubmissionSha256:sha256CanonicalJson(next.planSubmission),by:"PO",at:REAPPROVED});assert.equal(result.ok,false);assert.equal(result.code,"PLAN-CANCEL-HISTORY-LIMIT");assert.equal(sha256CanonicalJson(next),digest);assert.deepEqual(next.planCancellation,history);
});

test("C81-13: enterPlanImplementation advances idle planning queueHead keeping nextAction review and leaves non-planning/dispatched/absent untouched", () => {
  const baseAccepted = approved();
  for (const [packageId, actionId, nextAction] of [
    ["initial-planning", "review-goal", "review"],
    ["kickoff-promotion", "promote-kickoff", "dispatch"],
    ["continuity-adoption", "review-active-feature", "review"],
  ]) {
    const state = {
      ...baseAccepted,
      continuity: {
        ...baseAccepted.continuity,
        queueHead: { ...baseAccepted.continuity.queueHead, packageId, actionId, nextAction, dispatch: null },
      },
    };
    const res = enterPlanImplementation({ state, expectedStateSha256: sha256CanonicalJson(state), at: IMPLEMENTED });
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.deepEqual(res.state.continuity.queueHead, {
      ...state.continuity.queueHead,
      packageId: "implementation",
      actionId: "execute-slices",
      nextAction: "review",
    });
    assert.equal(queueHeadLag(res.state.continuity, "implementation"), null);
    const closeBind = bindContinuityResultForClose(
      res.state.continuity,
      { expectedRevision: res.state.continuity.revision, result: { path: "specs/feature/Result.md", sha256: "d".repeat(64) } },
      "feature",
    );
    assert.equal(closeBind.ok, true, JSON.stringify(closeBind));
    assert.equal(closeBind.code, "CS-RESULT-CLOSE-APPLIED");
  }

  const noContinuity = structuredClone(baseAccepted);
  delete noContinuity.continuity;
  const resNoContinuity = enterPlanImplementation({ state: noContinuity, expectedStateSha256: sha256CanonicalJson(noContinuity), at: IMPLEMENTED });
  assert.equal(resNoContinuity.ok, true);
  assert.equal(Object.hasOwn(resNoContinuity.state, "continuity"), false);

  for (const queueHead of [
    null,
    { ...baseAccepted.continuity.queueHead, packageId: "initial-planning", dispatch: { dispatchId: "d-1" } },
    { ...baseAccepted.continuity.queueHead, packageId: "implementation", actionId: "custom-action", nextAction: "dispatch", dispatch: null },
  ]) {
    const state = { ...baseAccepted, continuity: { ...baseAccepted.continuity, queueHead } };
    const res = enterPlanImplementation({ state, expectedStateSha256: sha256CanonicalJson(state), at: IMPLEMENTED });
    assert.equal(res.ok, true);
    assert.deepEqual(res.state.continuity, state.continuity);
  }
});
