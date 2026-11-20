// SPDX-License-Identifier: SUL-1.0
// Guard module "plan-spec-state-v2-schema" (layer 0), split out of plan-spec-state-v2.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { createHash } from "node:crypto";
import { validateDesignApprovalBinding } from "./design-approval-binding.mjs";

export const APPROVAL_SCHEMA = "pipeline.plan-approval.v2";

const LEGACY_SUBMISSION_APPROVAL_SCHEMA = "pipeline.plan-approval.v3";

export const PREVIOUS_CURRENT_APPROVAL_SCHEMA = "pipeline.plan-approval.v4";

const V5_CURRENT_APPROVAL_SCHEMA = "pipeline.plan-approval.v5";

const V6_CURRENT_APPROVAL_SCHEMA = "pipeline.plan-approval.v6";

export const V7_CURRENT_APPROVAL_SCHEMA = "pipeline.plan-approval.v7";

export const CURRENT_APPROVAL_SCHEMA = "pipeline.plan-approval.v8";

export const RETAINED_APPROVAL_SCHEMA = "pipeline.plan-approval.v9";

// Schema-identifier collision, resolved additively and deliberately NOT merged:
// "pipeline.plan-approval.v3" denotes two disjoint historical record shapes.
//   - PREVIOUS_CURRENT_APPROVAL_SCHEMA (above): the submission-bound approval
//     superseded by v4; key set PREVIOUS_CURRENT_APPROVAL_KEYS. Authoritative
//     for everything submitPlan/approveSubmittedPlan/sealCurrentPlanApproval
//     write. Untouched by the restoration below.
//   - HUMAN_APPROVAL_SCHEMA (below): the ledger-first, human-decision-bound
//     approval of the spec-binding lineage, restored from 998a609 (the last
//     commit before the 75b8361 integration merge dropped it); key set
//     HUMAN_APPROVAL_KEYS. The two key sets are disjoint, so hasExactKeys keeps
//     validV3Approval and validPreviousCurrentPlanApproval mutually exclusive:
//     no record can satisfy both, and neither reader can misread the other.
export const HUMAN_APPROVAL_SCHEMA = "pipeline.plan-approval.v3";

const HUMAN_REFERENCE_SCHEMA = "pipeline.human-decision-reference.v1";

export const PLAN_SUBMISSION_SCHEMA = "pipeline.plan-submission.v1";

export const PLAN_INVALIDATION_SCHEMA = "pipeline.plan-invalidation.v1";

export const PLAN_CANCELLATION_SCHEMA = "pipeline.plan-cancellation.v1";

export const PLAN_CANCELLATION_HISTORY_SCHEMA = "pipeline.plan-cancellation.v2";

export const PLAN_CANCELLATION_HISTORY_MAX_RECEIPTS = 64;

export const PLAN_CANCELLATION_HISTORY_MAX_BYTES = 65536;

export const PLAN_MIXED_STATE_RECOVERY_SCHEMA = "pipeline.plan-mixed-state-recovery.v1";

const AUTHORITY_SCHEMA = "pipeline.po-gate-authority.v2";

export const REVOCATION_SCHEMA = "pipeline.plan-revocation.v2";

export const STATE_SCHEMA = "pipeline.state.v0";

export const SHA256 = /^[a-f0-9]{64}$/u;

const AUTHORITY_KEYS = [
  "schema",
  "humanFacing",
  "sourceSha256",
  "runtimeSha256",
  "receiptSha256",
  "repositoryFingerprint",
  "planPath",
  "planSha256",
  "specPath",
  "specSha256",
];

const APPROVAL_KEYS = [
  "schema",
  "approvedBy",
  "approvedAt",
  "specBoundBy",
  "specBoundAt",
  "poGateAuthority",
];

const HUMAN_APPROVAL_KEYS = [...APPROVAL_KEYS, "humanDecision"];

const HUMAN_REFERENCE_KEYS = ["schema", "decisionId", "decisionDigest", "candidate", "checkpoint"];

const LEGACY_APPROVAL_KEYS = ["approvedBy", "approvedAt"];

const REVOCATION_KEYS = [
  "schema",
  "planPath",
  "planSha256",
  "specPath",
  "specSha256",
  "revokedBy",
  "revokedAt",
];

const ACTIVE_FEATURE_KEYS = ["id", "planPath", "phase"];

// Purely additive: an activeFeature carrying `phaseHistory` is a superset
// shape, never a replacement -- a state file written before this field
// existed has exactly ACTIVE_FEATURE_KEYS and stays valid forever (backward
// compatibility, NVA-W4-02B). Only a writer that chooses to track history
// (this module's own transition builders) ever adds the fourth key.
const ACTIVE_FEATURE_KEYS_WITH_HISTORY = ["id", "planPath", "phase", "phaseHistory"];

const PHASE_HISTORY_ENTRY_KEYS = ["phase", "at"];

const SUBMISSION_KEYS = [
  "schema",
  "featureId",
  "planPath",
  "planSha256",
  "specPath",
  "specSha256",
  "profile",
  "profileSha256",
  "submittedBy",
  "submittedAt",
];

const V7_CURRENT_APPROVAL_KEYS = [
  "schema",
  "approvedBy",
  "approvedAt",
  "submissionSha256",
  "profileSha256",
  "poGateAuthority",
  "priorInvalidationSha256",
  "designAdvisorAdmissionSha256",
  "designWorkflowPackagePath",
  "designWorkflowPackageSha256",
  "designWorkflowApproval",
];

// v8 (ADR-0085 C4): a U3 binding and its designApproval record replace the
// four v7 design fields. v7 stays readable through validPreviousCurrentPlanApproval.
const CURRENT_APPROVAL_KEYS = [
  "schema",
  "approvedBy",
  "approvedAt",
  "submissionSha256",
  "profileSha256",
  "poGateAuthority",
  "priorInvalidationSha256",
  "designApprovalBinding",
  "designApproval",
];

const V6_CURRENT_APPROVAL_KEYS = V7_CURRENT_APPROVAL_KEYS.filter((key) => key !== "designWorkflowApproval");

const V5_CURRENT_APPROVAL_KEYS = V6_CURRENT_APPROVAL_KEYS.filter((key) => !["designWorkflowPackagePath", "designWorkflowPackageSha256"].includes(key));

const PREVIOUS_CURRENT_APPROVAL_KEYS = V5_CURRENT_APPROVAL_KEYS.filter((key) => key !== "designAdvisorAdmissionSha256");

const LEGACY_SUBMISSION_APPROVAL_KEYS = PREVIOUS_CURRENT_APPROVAL_KEYS.filter((key) => key !== "priorInvalidationSha256");

const INVALIDATION_KEYS = [
  "schema",
  "featureId",
  "invalidatedSubmissionSha256",
  "invalidatedApprovalSha256",
  "invalidatedBy",
  "invalidatedAt",
  "reason",
];

const CANCELLATION_KEYS = [
  "schema",
  "featureId",
  "submissionSha256",
  "cancelledBy",
  "cancelledAt",
];

const MIXED_STATE_RECOVERY_KEYS = [
  "schema",
  "featureId",
  "submissionSha256",
  "approvalSha256",
  "invalidationSha256",
  "recoveredBy",
  "recoveredAt",
  "reason",
];

export const PROFILES = new Set(["epic", "feature", "mini"]);

const PHASES = new Set(["design", "implementation"]);

// NVA-R3-PRDBIND (backlog: 2026-08-29-prd-binding-precedes-framing-with-no-
// reopen-path-back.md): distinguishes "releasing a binding that a bind step
// froze before it was ever submitted" from the two reasons above, neither of
// which describes backing out of a submission or approval that never
// existed. See reopenPlanDesign()'s fifth path below.
export const REOPEN_UNSUBMITTED_BINDING_REASON = "pipeline.reopen-bound-unsubmitted-prd";

export const INVALIDATION_REASONS = new Set(["reopen-design", "document-drift", "enrollment-retirement", REOPEN_UNSUBMITTED_BINDING_REASON]);

export const PLAN_LIFECYCLE_STATUSES = Object.freeze([
  "draft",
  "awaiting-approval",
  "approved",
  "implementing",
]);

export function fail(code) {
  return { ok: false, code };
}

export function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

export function hasExactKeys(value, keys) {
  return isPlainObject(value)
    && Object.keys(value).length === keys.length
    && keys.every((key) => Object.prototype.hasOwnProperty.call(value, key));
}

export function isCanonicalIso(value) {
  if (typeof value !== "string") return false;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString() === value;
}

export function isNonBlankString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

export function isRepositoryPath(value) {
  if (
    typeof value !== "string"
    || value.length === 0
    || value.includes("\0")
    || value.includes("\\")
    || value.startsWith("/")
    || /^[A-Za-z]:/u.test(value)
  ) return false;
  return value.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}

const DESIGN_WORKFLOW_APPROVAL_SCHEMA = "pipeline.design-workflow-package-approval.v1";

export function validDesignWorkflowApproval(value, packageSha256) {
  if (!hasExactKeys(value, ["schema", "mode", "approvedBy", "approvedAt", "packageSha256", "intentSha256", "proofSha256", "proof", ...(Object.hasOwn(value ?? {}, "advisorException") ? ["advisorException"] : [])])
    || value.schema !== DESIGN_WORKFLOW_APPROVAL_SCHEMA
    || !new Set(["signature", "chat"]).has(value.mode)
    || !isNonBlankString(value.approvedBy) || !isCanonicalIso(value.approvedAt)
    || !SHA256.test(value.packageSha256 ?? "") || value.packageSha256 !== packageSha256) return false;
  if (Object.hasOwn(value, "advisorException")) {
    const e = value.advisorException;
    if (!hasExactKeys(e, ["kind", "oneTime", "packageSha256", "courseId", "initialContextSha256", "failureEvidenceSha256", "rationale"])
      || e.kind !== "advisor-unavailable" || e.oneTime !== true || e.packageSha256 !== packageSha256
      || !isNonBlankString(e.courseId) || !SHA256.test(e.initialContextSha256 ?? "") || !SHA256.test(e.failureEvidenceSha256 ?? "")
      || !isNonBlankString(e.rationale) || e.rationale.length > 4096) return false;
  }
  if (value.mode === "chat") return value.intentSha256 === null && value.proofSha256 === null && value.proof === null;
  const proof = value.proof;
  return SHA256.test(value.intentSha256 ?? "") && SHA256.test(value.proofSha256 ?? "")
    && hasExactKeys(proof, ["schema", "intentSha256", "keyReference", "publicKey", "signatureBase64"])
    && proof.schema === "pipeline.po-approval-proof.v1" && proof.intentSha256 === value.intentSha256
    && isNonBlankString(proof.keyReference) && isNonBlankString(proof.publicKey) && isNonBlankString(proof.signatureBase64);
}

// ADR-0085 C4 (contract P1, amendment a2): the v8 designApproval record is one
// closed key set with a mode-conditional proof. Both modes bind the same
// bindingSha256 and a NON-null intentSha256. A chat record is attribution only
// (proofSha256 and proof null); a signature record carries its proof, whose
// intentSha256 equals the record's. proofSha256 is deliberately not bound to
// the canonical proof here (the proof is verified against the trust anchor by
// the route that writes it), and the record's approvedBy is not required to
// equal the plan approval's approvedBy.
const DESIGN_APPROVAL_SCHEMA = "pipeline.design-approval.v1";

const DESIGN_APPROVAL_KEYS = ["schema", "mode", "approvedBy", "approvedAt", "bindingSha256", "intentSha256", "proofSha256", "proof"];

function validDesignApproval(value) {
  if (!hasExactKeys(value, DESIGN_APPROVAL_KEYS)
    || value.schema !== DESIGN_APPROVAL_SCHEMA
    || !isNonBlankString(value.approvedBy) || !isCanonicalIso(value.approvedAt)
    || !SHA256.test(value.bindingSha256 ?? "") || !SHA256.test(value.intentSha256 ?? "")) return false;
  if (value.mode === "chat") return value.proofSha256 === null && value.proof === null;
  if (value.mode !== "signature") return false;
  const proof = value.proof;
  return SHA256.test(value.proofSha256 ?? "")
    && hasExactKeys(proof, ["schema", "intentSha256", "keyReference", "publicKey", "signatureBase64"])
    && proof.schema === "pipeline.po-approval-proof.v1" && proof.intentSha256 === value.intentSha256
    && isNonBlankString(proof.keyReference) && isNonBlankString(proof.publicKey) && isNonBlankString(proof.signatureBase64);
}

export function equalCanonical(left, right) {
  try {
    return canonicalJson(left) === canonicalJson(right);
  } catch {
    return false;
  }
}

/** Repository canonical JSON: recursive lexical keys and JSON scalar bytes. */
export function canonicalJson(value) {
  if (value === null || typeof value === "boolean" || typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) throw new TypeError("canonical JSON accepts safe integers only");
    return String(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (!isPlainObject(value)) throw new TypeError("canonical JSON accepts plain JSON values only");
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
}

export function sha256CanonicalJson(value) {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

export function validAuthority(value) {
  return hasExactKeys(value, AUTHORITY_KEYS)
    && value.schema === AUTHORITY_SCHEMA
    && (value.humanFacing === "de" || value.humanFacing === "en")
    && SHA256.test(value.sourceSha256)
    && SHA256.test(value.runtimeSha256)
    && SHA256.test(value.receiptSha256)
    && SHA256.test(value.repositoryFingerprint)
    && isRepositoryPath(value.planPath)
    && SHA256.test(value.planSha256)
    && isRepositoryPath(value.specPath)
    && SHA256.test(value.specSha256);
}

export function validLegacyApproval(value) {
  return hasExactKeys(value, LEGACY_APPROVAL_KEYS)
    && isNonBlankString(value.approvedBy)
    && isCanonicalIso(value.approvedAt);
}

export function validV2Approval(value) {
  return hasExactKeys(value, APPROVAL_KEYS)
    && value.schema === APPROVAL_SCHEMA
    && isNonBlankString(value.approvedBy)
    && isCanonicalIso(value.approvedAt)
    && isNonBlankString(value.specBoundBy)
    && isCanonicalIso(value.specBoundAt)
    && validAuthority(value.poGateAuthority);
}

function validPhaseHistoryEntry(value) {
  return hasExactKeys(value, PHASE_HISTORY_ENTRY_KEYS)
    && PHASES.has(value.phase)
    && isCanonicalIso(value.at);
}

function validPhaseHistory(value) {
  return Array.isArray(value) && value.every(validPhaseHistoryEntry);
}

export function validHumanDecisionReference(value) {
  return hasExactKeys(value, HUMAN_REFERENCE_KEYS)
    && value.schema === HUMAN_REFERENCE_SCHEMA
    && typeof value.decisionId === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(value.decisionId)
    && SHA256.test(value.decisionDigest)
    && hasExactKeys(value.candidate, ["commit", "tree"])
    && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(value.candidate.commit)
    && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(value.candidate.tree)
    && hasExactKeys(value.checkpoint, ["repositoryFingerprint", "streamId", "sequence", "eventDigest", "candidateCommit", "candidateTree"])
    && SHA256.test(value.checkpoint.repositoryFingerprint)
    && value.checkpoint.streamId === "human"
    && Number.isSafeInteger(value.checkpoint.sequence) && value.checkpoint.sequence > 0
    && SHA256.test(value.checkpoint.eventDigest)
    && value.checkpoint.candidateCommit === value.candidate.commit
    && value.checkpoint.candidateTree === value.candidate.tree;
}

export function validV3Approval(value) {
  return hasExactKeys(value, HUMAN_APPROVAL_KEYS)
    && value.schema === HUMAN_APPROVAL_SCHEMA
    && isNonBlankString(value.approvedBy)
    && isCanonicalIso(value.approvedAt)
    && isNonBlankString(value.specBoundBy)
    && isCanonicalIso(value.specBoundAt)
    && validAuthority(value.poGateAuthority)
    && validHumanDecisionReference(value.humanDecision)
    && value.humanDecision.checkpoint.repositoryFingerprint === value.poGateAuthority.repositoryFingerprint;
}

export function validActiveFeature(value) {
  if (!isPlainObject(value)) return false;
  const hasHistory = Object.prototype.hasOwnProperty.call(value, "phaseHistory");
  const keys = hasHistory ? ACTIVE_FEATURE_KEYS_WITH_HISTORY : ACTIVE_FEATURE_KEYS;
  return hasExactKeys(value, keys)
    && isNonBlankString(value.id)
    && isRepositoryPath(value.planPath)
    && PHASES.has(value.phase)
    && (!hasHistory || validPhaseHistory(value.phaseHistory));
}

/**
 * Append one timestamped `{phase, at}` entry to an activeFeature's phase
 * history. Purely additive and order-preserving: a pre-existing activeFeature
 * without `phaseHistory` starts a fresh array rather than failing -- there is
 * no bootstrap requirement to backfill history for a feature created before
 * this field existed.
 */
export function appendPhaseHistory(activeFeature, phase, at) {
  const priorHistory = Array.isArray(activeFeature?.phaseHistory) ? activeFeature.phaseHistory : [];
  return [...priorHistory, { phase, at }];
}

export function validPlanSubmission(value) {
  return hasExactKeys(value, SUBMISSION_KEYS)
    && value.schema === PLAN_SUBMISSION_SCHEMA
    && isNonBlankString(value.featureId)
    && isRepositoryPath(value.planPath)
    && SHA256.test(value.planSha256)
    && isRepositoryPath(value.specPath)
    && SHA256.test(value.specSha256)
    && PROFILES.has(value.profile)
    && SHA256.test(value.profileSha256)
    && isNonBlankString(value.submittedBy)
    && isCanonicalIso(value.submittedAt);
}

export function validCurrentPlanApproval(value) {
  return ((hasExactKeys(value, CURRENT_APPROVAL_KEYS) && value.schema === CURRENT_APPROVAL_SCHEMA)
      || (hasExactKeys(value, [...CURRENT_APPROVAL_KEYS, "acceptedContract"]) && value.schema === RETAINED_APPROVAL_SCHEMA
        && hasExactKeys(value.acceptedContract, ["schema", "path", "sha256"])
        && value.acceptedContract.schema === "pipeline.accepted-delivery-contract-reference.v1"
        && SHA256.test(value.acceptedContract.sha256)
        && /^specs\/[A-Za-z0-9_-]+\/evidence\/accepted-delivery-contract-[a-f0-9]{64}\.json$/u.test(value.acceptedContract.path)
        && value.acceptedContract.path.endsWith("accepted-delivery-contract-" + value.acceptedContract.sha256 + ".json")))
    && isNonBlankString(value.approvedBy)
    && isCanonicalIso(value.approvedAt)
    && SHA256.test(value.submissionSha256)
    && SHA256.test(value.profileSha256)
    && (value.priorInvalidationSha256 === null || SHA256.test(value.priorInvalidationSha256))
    && validDesignApprovalPair(value.designApprovalBinding, value.designApproval)
    && validAuthority(value.poGateAuthority);
}

function validDesignApprovalPair(binding, approval) {
  // Mini has neither design object; a half-null pair is never a stored envelope.
  if (binding === null || approval === null) return binding === null && approval === null;
  if (!validDesignApproval(approval)) return false;
  const checked = validateDesignApprovalBinding(binding);
  return checked.ok && checked.bindingSha256 === approval.bindingSha256;
}

export function validPreviousCurrentPlanApproval(value) {
  const shared = isNonBlankString(value?.approvedBy)
    && isCanonicalIso(value?.approvedAt)
    && SHA256.test(value?.submissionSha256 ?? "")
    && SHA256.test(value?.profileSha256 ?? "")
    && validAuthority(value?.poGateAuthority);
  return shared && ((hasExactKeys(value, V7_CURRENT_APPROVAL_KEYS)
      && value.schema === V7_CURRENT_APPROVAL_SCHEMA
      && (value.priorInvalidationSha256 === null || SHA256.test(value.priorInvalidationSha256))
      && (value.designAdvisorAdmissionSha256 === null || SHA256.test(value.designAdvisorAdmissionSha256))
      && ((value.designWorkflowPackagePath === null && value.designWorkflowPackageSha256 === null)
        || (isRepositoryPath(value.designWorkflowPackagePath) && SHA256.test(value.designWorkflowPackageSha256 ?? "")))
      && ((value.designWorkflowPackagePath === null && value.designWorkflowApproval === null)
        || (value.designWorkflowPackagePath !== null
          && validDesignWorkflowApproval(value.designWorkflowApproval, value.designWorkflowPackageSha256))))
    || (hasExactKeys(value, V6_CURRENT_APPROVAL_KEYS)
      && value.schema === V6_CURRENT_APPROVAL_SCHEMA
      && (value.priorInvalidationSha256 === null || SHA256.test(value.priorInvalidationSha256))
      && (value.designAdvisorAdmissionSha256 === null || SHA256.test(value.designAdvisorAdmissionSha256))
      && ((value.designWorkflowPackagePath === null && value.designWorkflowPackageSha256 === null)
        || (isRepositoryPath(value.designWorkflowPackagePath) && SHA256.test(value.designWorkflowPackageSha256 ?? ""))))
    || (hasExactKeys(value, V5_CURRENT_APPROVAL_KEYS)
      && value.schema === V5_CURRENT_APPROVAL_SCHEMA
      && (value.priorInvalidationSha256 === null || SHA256.test(value.priorInvalidationSha256))
      && (value.designAdvisorAdmissionSha256 === null || SHA256.test(value.designAdvisorAdmissionSha256)))
    || (hasExactKeys(value, PREVIOUS_CURRENT_APPROVAL_KEYS)
      && value.schema === PREVIOUS_CURRENT_APPROVAL_SCHEMA
      && (value.priorInvalidationSha256 === null || SHA256.test(value.priorInvalidationSha256)))
    || (hasExactKeys(value, LEGACY_SUBMISSION_APPROVAL_KEYS)
      && value.schema === LEGACY_SUBMISSION_APPROVAL_SCHEMA))
}

export function validPlanInvalidation(value) {
  return hasExactKeys(value, INVALIDATION_KEYS)
    && value.schema === PLAN_INVALIDATION_SCHEMA
    && isNonBlankString(value.featureId)
    // NVA-R3-PRDBIND: invalidatedSubmissionSha256 is nullable ONLY for the
    // bound-unsubmitted-binding reason (reopenPlanDesign()'s fifth path),
    // which has no real submission to hash. Every other writer (a real prior
    // submission, reopenPlanDesign()'s main path) always supplies a real
    // hash for this field -- coupling the null acceptance to the reason is
    // what keeps this predicate from accepting a null submission hash under
    // "reopen-design"/"document-drift", where a real submission always
    // exists and a null would be a forged/incomplete record, not a
    // legitimate one.
    && (value.invalidatedSubmissionSha256 === null
      ? (value.reason === REOPEN_UNSUBMITTED_BINDING_REASON
        || (value.reason === "enrollment-retirement" && SHA256.test(value.invalidatedApprovalSha256 ?? "")))
      : SHA256.test(value.invalidatedSubmissionSha256))
    && (value.invalidatedApprovalSha256 === null || SHA256.test(value.invalidatedApprovalSha256))
    && isNonBlankString(value.invalidatedBy)
    && isCanonicalIso(value.invalidatedAt)
    && INVALIDATION_REASONS.has(value.reason);
}

/**
 * A cancellation is historical evidence, never an approval substitute.  It
 * deliberately contains the exact submission digest the PO withdrew and no
 * mutable document/authority object that a later submission could overwrite.
 */
export function validPlanCancellation(value) {
  const validBase = receipt => isNonBlankString(receipt.featureId)
    && SHA256.test(receipt.submissionSha256) && isNonBlankString(receipt.cancelledBy)
    && isCanonicalIso(receipt.cancelledAt);
  if (hasExactKeys(value, CANCELLATION_KEYS) && value.schema === PLAN_CANCELLATION_SCHEMA) return validBase(value);
  try {
    if (JSON.stringify(value).length > PLAN_CANCELLATION_HISTORY_MAX_BYTES
      || Buffer.byteLength(JSON.stringify(value), "utf8") > PLAN_CANCELLATION_HISTORY_MAX_BYTES) return false;
    const seen = new Set(); let current = value, count = 0, newerAt = null;
    while (current !== null) {
      if (++count > PLAN_CANCELLATION_HISTORY_MAX_RECEIPTS || !isPlainObject(current)
        || !validBase(current) || current.featureId !== value.featureId
        || seen.has(current.submissionSha256) || (newerAt !== null && Date.parse(current.cancelledAt) > newerAt)) return false;
      seen.add(current.submissionSha256); newerAt = Date.parse(current.cancelledAt);
      if (current.schema === PLAN_CANCELLATION_SCHEMA) return hasExactKeys(current, CANCELLATION_KEYS);
      if (current.schema !== PLAN_CANCELLATION_HISTORY_SCHEMA
        || !hasExactKeys(current, [...CANCELLATION_KEYS, "previousCancellation"])
        || !isPlainObject(current.previousCancellation)) return false;
      current = current.previousCancellation;
    }
    return false;
  } catch { return false; }
}

/**
 * Audit receipt for the one narrow historical mixed-state recovery. The
 * three digests bind the complete observed records, and attribution is part
 * of the exact replay identity.
 */
export function validPlanMixedStateRecovery(value) {
  return hasExactKeys(value, MIXED_STATE_RECOVERY_KEYS)
    && value.schema === PLAN_MIXED_STATE_RECOVERY_SCHEMA
    && isNonBlankString(value.featureId)
    && SHA256.test(value.submissionSha256)
    && SHA256.test(value.approvalSha256)
    && SHA256.test(value.invalidationSha256)
    && isNonBlankString(value.recoveredBy)
    && isCanonicalIso(value.recoveredAt)
    && isNonBlankString(value.reason);
}

function submissionMatchesObservation(submission, observation = {}) {
  return (observation.planSha256 === undefined || observation.planSha256 === submission.planSha256)
    && (observation.specSha256 === undefined || observation.specSha256 === submission.specSha256)
    && (observation.profileSha256 === undefined || observation.profileSha256 === submission.profileSha256);
}

export function currentSubmission(state, observation) {
  const submission = state.planSubmission;
  if (!validPlanSubmission(submission)
    || submission.featureId !== state.activeFeature.id
    || submission.planPath !== state.activeFeature.planPath) return null;
  const invalidation = state.planInvalidation;
  if (invalidation !== undefined) {
    if (!validPlanInvalidation(invalidation) || invalidation.featureId !== state.activeFeature.id) return null;
    if (invalidation.invalidatedSubmissionSha256 === sha256CanonicalJson(submission)) return null;
  }
  return submissionMatchesObservation(submission, observation) ? submission : null;
}

function currentApproval(state, submission, observation) {
  const approval = state.planApproval;
  // Retirement only removes authority. A retained historical object cannot
  // become current again merely because planApproved is copied or toggled.
  if (approval !== undefined && validPlanInvalidation(state.planInvalidation)
    && state.planInvalidation.reason === "enrollment-retirement"
    && state.planInvalidation.invalidatedApprovalSha256 === sha256CanonicalJson(approval)) return null;
  if (submission !== null && (validCurrentPlanApproval(approval) || validPreviousCurrentPlanApproval(approval))) {
    const authority = approval.poGateAuthority;
    const invalidation = state.planInvalidation;
    const requiredSeal = invalidation === undefined ? null : sha256CanonicalJson(invalidation);
    const advisorBindingMatchesProfile = (approval.schema === CURRENT_APPROVAL_SCHEMA || approval.schema === RETAINED_APPROVAL_SCHEMA)
      ? (submission.profile === "mini"
        ? approval.designApproval === null
        : validDesignApproval(approval.designApproval))
      : approval.schema === V7_CURRENT_APPROVAL_SCHEMA
      ? (submission.profile === "mini"
        ? approval.designWorkflowPackagePath === null && approval.designWorkflowPackageSha256 === null && approval.designWorkflowApproval === null
        : isRepositoryPath(approval.designWorkflowPackagePath) && SHA256.test(approval.designWorkflowPackageSha256 ?? "")
          && validDesignWorkflowApproval(approval.designWorkflowApproval, approval.designWorkflowPackageSha256))
      : approval.schema === V6_CURRENT_APPROVAL_SCHEMA
        ? (submission.profile === "mini"
          ? approval.designWorkflowPackagePath === null && approval.designWorkflowPackageSha256 === null
          : isRepositoryPath(approval.designWorkflowPackagePath) && SHA256.test(approval.designWorkflowPackageSha256 ?? ""))
      : approval.schema === V5_CURRENT_APPROVAL_SCHEMA
        ? (submission.profile === "mini"
          ? approval.designAdvisorAdmissionSha256 === null
          : SHA256.test(approval.designAdvisorAdmissionSha256 ?? ""))
        : true;
    const sealed = (approval.schema === CURRENT_APPROVAL_SCHEMA || approval.schema === RETAINED_APPROVAL_SCHEMA || approval.schema === V7_CURRENT_APPROVAL_SCHEMA
      || approval.schema === V6_CURRENT_APPROVAL_SCHEMA || approval.schema === V5_CURRENT_APPROVAL_SCHEMA
      || approval.schema === PREVIOUS_CURRENT_APPROVAL_SCHEMA)
      ? approval.priorInvalidationSha256 === requiredSeal
      : invalidation === undefined;
    return approval.submissionSha256 === sha256CanonicalJson(submission)
      && approval.profileSha256 === submission.profileSha256
      && authority.planPath === submission.planPath
      && authority.planSha256 === submission.planSha256
      && authority.specPath === submission.specPath
      && authority.specSha256 === submission.specSha256
      && submissionMatchesObservation(submission, observation)
      && advisorBindingMatchesProfile
      && sealed
      ? approval
      : null;
  }
  // Compatibility states had no explicit submission. Their exact approval
  // remains current until the next sanctioned lifecycle write.
  if (state.planSubmission === undefined && state.planApproved === true) {
    // Collision resolution, read side: the restored human-decision-bound v3
    // approval has exactly the standing of the v2 spec-bound one -- same closed
    // authority, plus a ledger reference. Without this widening a freshly
    // written v3 approval would read back as no approval at all
    // (PLAN-LIFECYCLE-APPROVAL-STALE), which is worse than not restoring the
    // writer. Strictly additive: this compatibility branch is only reached when
    // state.planSubmission is undefined, so no submission-bound path changes.
    if (validV2Approval(approval) || validV3Approval(approval)) {
      const authority = approval.poGateAuthority;
      if (authority.planPath !== state.activeFeature.planPath) return null;
      if (observation.planSha256 !== undefined && observation.planSha256 !== authority.planSha256) return null;
      if (observation.specSha256 !== undefined && observation.specSha256 !== authority.specSha256) return null;
      return approval;
    }
    if (validLegacyApproval(approval)) return approval;
  }
  return null;
}

/**
 * One closed lifecycle projection shared by every State reader. Callers that
 * can observe repository bytes pass their current digests; any drift then
 * immediately removes approval/implementation authority and names the sole
 * sanctioned recovery action.
 */
export function derivePlanLifecycle(state, observation = {}) {
  if (!isPlainObject(state) || state.schema !== STATE_SCHEMA) {
    return { ok: false, code: "PLAN-LIFECYCLE-STATE-INVALID", status: null, phase: null, nextAction: null };
  }
  if (state.activeFeature === undefined || state.activeFeature === null) {
    return { ok: true, code: "PLAN-LIFECYCLE-INACTIVE", status: null, phase: null, nextAction: null };
  }
  if (!validActiveFeature(state.activeFeature)) {
    return { ok: false, code: "PLAN-LIFECYCLE-FEATURE-INVALID", status: null, phase: null, nextAction: null };
  }
  if (state.planSubmission !== undefined && !validPlanSubmission(state.planSubmission)) {
    return { ok: false, code: "PLAN-LIFECYCLE-SUBMISSION-INVALID", status: null, phase: state.activeFeature.phase, nextAction: null };
  }
  if (state.planInvalidation !== undefined && !validPlanInvalidation(state.planInvalidation)) {
    return { ok: false, code: "PLAN-LIFECYCLE-INVALIDATION-INVALID", status: null, phase: state.activeFeature.phase, nextAction: null };
  }
  if (state.planCancellation !== undefined
    && (!validPlanCancellation(state.planCancellation)
      || state.planCancellation.featureId !== state.activeFeature.id)) {
    return { ok: false, code: "PLAN-LIFECYCLE-CANCELLATION-INVALID", status: null, phase: state.activeFeature.phase, nextAction: null };
  }
  if (state.planMixedStateRecovery !== undefined
    && (!validPlanMixedStateRecovery(state.planMixedStateRecovery)
      || state.planMixedStateRecovery.featureId !== state.activeFeature.id)) {
    return { ok: false, code: "PLAN-LIFECYCLE-MIXED-RECOVERY-INVALID", status: null, phase: state.activeFeature.phase, nextAction: null };
  }
  if (state.planSubmission === undefined
    && state.planApproved === false
    && validV2Approval(state.planApproval)
    && !(validPlanInvalidation(state.planInvalidation)
      && state.planInvalidation.reason === "enrollment-retirement"
      && state.planInvalidation.featureId === state.activeFeature.id
      && state.planInvalidation.invalidatedApprovalSha256 === sha256CanonicalJson(state.planApproval))
    && (!validV2Revocation(state.planRevocation)
      || !matchingRevocation(state.planRevocation, state.planApproval))) {
    return {
      ok: false,
      code: "PLAN-LIFECYCLE-LEGACY-REVOCATION-INVALID",
      status: null,
      phase: state.activeFeature.phase,
      nextAction: null,
    };
  }
  const submission = currentSubmission(state, observation);
  const approval = currentApproval(state, submission, observation);
  const observedDrift = validPlanSubmission(state.planSubmission)
    && !submissionMatchesObservation(state.planSubmission, observation);
  const invalidated = validPlanSubmission(state.planSubmission)
    && state.planSubmission.featureId === state.activeFeature.id
    && state.planSubmission.planPath === state.activeFeature.planPath
    && validPlanInvalidation(state.planInvalidation)
    && state.planInvalidation.featureId === state.activeFeature.id
    && state.planInvalidation.invalidatedSubmissionSha256 === sha256CanonicalJson(state.planSubmission);
  let status;
  if (submission === null && approval === null) status = "draft";
  else if (submission === null) status = state.activeFeature.phase === "implementation" ? "implementing" : "approved";
  else if (approval === null) status = "awaiting-approval";
  else status = state.activeFeature.phase === "implementation" ? "implementing" : "approved";
  if (approval !== null && state.planApproved !== true) {
    return {
      ok: false,
      code: "PLAN-LIFECYCLE-APPROVAL-CONTRADICTORY",
      status,
      phase: state.activeFeature.phase,
      nextAction: "reopen-design",
      submissionCurrent: submission !== null,
      approvalCurrent: false,
    };
  }
  if (state.activeFeature.phase === "implementation" && status !== "implementing") {
    return {
      ok: false,
      code: observedDrift ? "PLAN-LIFECYCLE-DIGEST-DRIFT" : "PLAN-LIFECYCLE-IMPLEMENTATION-UNAUTHORIZED",
      status,
      phase: state.activeFeature.phase,
      nextAction: "reopen-design",
      submissionCurrent: submission !== null,
      approvalCurrent: false,
    };
  }
  if (state.planApproved === true && approval === null) {
    return {
      ok: false,
      code: observedDrift ? "PLAN-LIFECYCLE-DIGEST-DRIFT" : "PLAN-LIFECYCLE-APPROVAL-STALE",
      status,
      phase: state.activeFeature.phase,
      nextAction: "reopen-design",
      submissionCurrent: submission !== null,
      approvalCurrent: false,
    };
  }
  return {
    ok: true,
    code: observedDrift ? "PLAN-LIFECYCLE-DIGEST-DRIFT"
      : invalidated ? "PLAN-LIFECYCLE-INVALIDATED"
        : "PLAN-LIFECYCLE-CURRENT",
    status,
    phase: state.activeFeature.phase,
    nextAction: observedDrift && !invalidated ? "reopen-design" : null,
    submissionCurrent: submission !== null,
    approvalCurrent: approval !== null,
    submissionSha256: submission === null ? null : sha256CanonicalJson(submission),
    approvalSha256: approval === null ? null : sha256CanonicalJson(approval),
  };
}

export function validV2Revocation(value) {
  return hasExactKeys(value, REVOCATION_KEYS)
    && value.schema === REVOCATION_SCHEMA
    && isRepositoryPath(value.planPath)
    && SHA256.test(value.planSha256)
    && isRepositoryPath(value.specPath)
    && SHA256.test(value.specSha256)
    && isNonBlankString(value.revokedBy)
    && isCanonicalIso(value.revokedAt);
}

export function validStateForAuthority(state, authority) {
  return isPlainObject(state)
    && state.schema === STATE_SCHEMA
    && isPlainObject(state.activeFeature)
    && isNonBlankString(state.activeFeature.id)
    && state.activeFeature.planPath === authority.planPath;
}

export function currentStateMatches(state, expectedStateSha256) {
  if (!SHA256.test(expectedStateSha256)) return false;
  try {
    return sha256CanonicalJson(state) === expectedStateSha256;
  } catch {
    return false;
  }
}

export function matchingAuthority(authority, expectedPlanSha256, expectedSpecSha256) {
  return validAuthority(authority)
    && SHA256.test(expectedPlanSha256)
    && SHA256.test(expectedSpecSha256)
    && authority.planSha256 === expectedPlanSha256
    && authority.specSha256 === expectedSpecSha256;
}

export function matchingRevocation(revocation, approval) {
  return validV2Revocation(revocation)
    && revocation.planPath === approval.poGateAuthority.planPath
    && revocation.planSha256 === approval.poGateAuthority.planSha256
    && revocation.specPath === approval.poGateAuthority.specPath
    && revocation.specSha256 === approval.poGateAuthority.specSha256;
}
