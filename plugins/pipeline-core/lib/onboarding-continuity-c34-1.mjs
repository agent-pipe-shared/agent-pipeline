// SPDX-License-Identifier: SUL-1.0
// Guard module "onboarding-continuity-c34-1" (layer 0), split out of onboarding-continuity.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { existsSync, lstatSync } from "node:fs";
import { join } from "node:path";
import { projectReadContinuityStatus } from "./continuity-status.mjs";
import { assessWindowsPrivatePath } from "./windows-private-state.mjs";
import { NEUTRAL_CALIBRATION, NEUTRAL_STATE } from "./project-authority.mjs";
import { AsyncLocalStorage } from "node:async_hooks";
import { HERE, KickoffError, SAFE_FEATURE_ID, SHA256_RE, authorityPaths, canonicalIsoTimestamp, closedEntryStaticShape, defaultGitSpawn, exactKeys, fail, isObject, observeOptionalProjectFile, physicalRoot, readPhysicalFile, resolvePrivate, safeRelativePath, sha256, validClosedTransitionState, validDesignTransitionState, validDiscardedFeatureEntry, validDiscardedTransitionState, validStateRepairRecords, validateClosedArtifact } from "./onboarding-continuity-support.mjs";

export const KICKOFF_PLAN_SCHEMA = "pipeline.codex-onboarding-kickoff-plan.v1";

export const KICKOFF_HISTORY_SCHEMA = "pipeline.codex-onboarding-continuity-history.v1";

export const KICKOFF_APPLY_SCHEMA = "pipeline.codex-onboarding-kickoff-apply.v1";

export const KICKOFF_PROMOTION_PLAN_SCHEMA = "pipeline.codex-onboarding-kickoff-promotion-plan.v1";

export const KICKOFF_PROMOTION_APPLY_SCHEMA = "pipeline.codex-onboarding-kickoff-promotion-apply.v1";

export const KICKOFF_GOAL_MAX_BYTES = 160;

export const CONTINUITY_REPAIR_PLAN_SCHEMA = "pipeline.codex-onboarding-continuity-repair-plan.v1";

export const CONTINUITY_REPAIR_APPLY_SCHEMA = "pipeline.codex-onboarding-continuity-repair-apply.v1";

export const CONTINUITY_REPAIR_DIAGNOSIS_SCHEMA = "pipeline.continuity-repair-diagnosis.v1";

export const KICKOFF_PROMOTION_CLEANUP_RECOVERY_PLAN_SCHEMA = "pipeline.kickoff-promotion-cleanup-recovery-plan.v1";

export const KICKOFF_PROMOTION_CLEANUP_RECOVERY_APPLY_SCHEMA = "pipeline.kickoff-promotion-cleanup-recovery-apply.v1";

// A generated PRD which has subsequently been authored is no longer eligible
// for the generator exemption.  This is the runner-neutral, detached-proof
// route that records the PO's judgement without asking them to edit markup.
export const BOOTSTRAP_ACKNOWLEDGEMENT_PLAN_SCHEMA = "pipeline.bootstrap-plan-acknowledgement-plan.v1";

export const BOOTSTRAP_ACKNOWLEDGEMENT_APPLY_SCHEMA = "pipeline.bootstrap-plan-acknowledgement-apply.v1";

export const BOOTSTRAP_ACKNOWLEDGEMENT_REQUEST_SCHEMA = "pipeline.bootstrap-plan-acknowledgement-request.v1";

// The acknowledgement marker is only an artefact transition.  This receipt is
// the durable bridge from the one human decision over the staging PRD/spec to
// the later, mechanically separate submit/present/approve-plan sequence.
// Without it a signature-mode project either asked the PO twice or quietly
// fell back to an unauthenticated `--by` approval.
export const BOOTSTRAP_ACKNOWLEDGEMENT_RECEIPT_SCHEMA = "pipeline.bootstrap-plan-acknowledgement-receipt.v1";

export const DEFAULT_ONBOARDING_SCRIPT = join(HERE, "..", "scripts", "project-onboarding-v3.mjs");

const STATE_RELATIVE_PATH = NEUTRAL_STATE;

const CALIBRATION_RELATIVE_PATH = NEUTRAL_CALIBRATION;

export const HISTORY_BASENAME = "continuity-history.json";

export const DESIGN_INPUT_RECAPTURE_KIND = "design-input-recapture";

export const DESIGN_INPUT_RECAPTURE_PLAN_SCHEMA = "pipeline.design-input-recapture-plan.v1";

export const DESIGN_INPUT_RECAPTURE_APPLY_SCHEMA = "pipeline.design-input-recapture-apply.v1";

// NVA-H-LASTBUILDERS: same `applyAction`/`nextAction` sibling convention as
// `PROMOTION_PLAN_KEYS` above and `intakeGenerateApplyAction` below -- the
// generic guided driver reads ONLY `nextAction`, never `applyAction`, so a
// goal-bound kickoff plan that carries a real apply command under the wrong
// name still stalls the driver dead. `nextAction` is attached AFTER
// `planSha256` is computed and is deliberately NOT part of `planBinding()`,
// so publishing it changes no plan digest.
export const PLAN_KEYS = new Set([
  "schema", "root", "repositoryCapability", "goal", "goalSha256", "language", "calibration",
  "targets", "transactionSha256", "onboardingScript", "runner", "planSha256", "applyAction",
  "nextAction",
]);

export const TARGET_KEYS = {
  state: new Set(["path", "beforeSha256", "afterSha256", "value"]),
  handover: new Set(["path", "beforeSha256", "afterSha256", "content"]),
  prd: new Set(["path", "beforeSha256", "afterSha256", "content"]),
  spec: new Set(["path", "beforeSha256", "afterSha256", "content"]),
  history: new Set(["path", "beforeSha256", "afterSha256", "value"]),
};

// NVA-F-PROMOTIONACTION: same `applyAction`/`nextAction` sibling convention as
// `intakeGenerateApplyAction` below (NVA-D-PLANACTION) -- the generic guided
// driver reads ONLY `nextAction`, never `applyAction`, so a promotion plan
// that carries a real apply command under the wrong name still stalls the
// driver dead. `nextAction` is attached AFTER `planSha256` is computed and is
// deliberately NOT part of `promotionBinding()`, so publishing it changes no
// plan digest.
export const PROMOTION_PLAN_KEYS = new Set([
  "schema", "root", "repositoryCapability", "profile", "feature", "authority",
  "kickoff", "targets", "transactionSha256", "onboardingScript", "runner", "planSha256", "applyAction",
  "nextAction",
]);

export const PROMOTION_TARGET_KEYS = {
  state: new Set(["path", "beforeSha256", "afterSha256", "value"]),
  history: new Set(["path", "beforeSha256", "afterSha256", "value"]),
  // Same shape as the kickoff's own handover target, deliberately: the kickoff
  // writes this file and the promotion supersedes everything it names, so the
  // transaction that supersedes it owns updating it. Before 2026-08-09 nothing
  // did -- `onboarding-continuity.mjs` is the only writer of that path in the
  // whole plugin, and the promotion had no handover target, so both of the PO's
  // greenfield repositories ended with a canonical handover describing the
  // provisional kickoff feature whose own directory the same transaction had
  // marked SUPERSEDED.md. The bootstrap reads that file first and treats it as
  // canonical for "where am I", so a resuming session was pointed at a
  // superseded anchor by the artifact that exists to prevent exactly that.
  handover: new Set(["path", "beforeSha256", "afterSha256", "content"]),
  cleanupBinding: new Set(["beforeSha256", "afterSha256"]),
};

export const PROMOTION_PROFILES = new Set(["epic", "feature", "mini"]);

// Downstream at push/signing time (`po-human-approval.mjs`, and every
// approval/proof intent builder that takes a featureId: `po-approval-proof.mjs`,
// `critical-action-approval-request.mjs`, `threat-model-approval-request.mjs`,
// `security-authority-proof.mjs`) a feature id is re-validated against this
// exact, strictly narrower shape. `SAFE_FEATURE_ID` above is permissive
// (uppercase, `.`, `_`, `:`, up to 128 chars) and stays that way for its other
// call sites; a feature id fixed at promotion time that satisfies only the
// permissive shape can still be rejected hours later at a push ceremony. This
// additional check catches that at the one point the id is still choosable.
export const PROMOTION_FEATURE_ID_DOWNSTREAM = /^[a-z][a-z0-9-]{0,63}$/u;

// The approval subject is the PRD.  `activeFeature.planPath` is what the PO
// plan gate reads, and that gate accepts exactly one shape: a `prd_*.md` whose
// neighbouring `spec.md` it binds by digest.  Promotion therefore enforces the
// same two basenames, so a wrong document is refused where the operator can
// still act on it instead of two steps later at an unreachable gate.
export const PROMOTION_PRD_BASENAME = /^prd_[^/\\]+\.md$/u;

export const PROMOTION_SPEC_BASENAME = "spec.md";

export const PROMOTION_DESIGN_INPUT_BASENAME = "design-input.md";

// The provisional kickoff PRD and Spec are not removed at promotion: they are
// named superseded.  See publishKickoffSupersession for why annotation is the
// only retirement this transaction can offer without weakening it.
export const KICKOFF_SUPERSESSION_BASENAME = "SUPERSEDED.md";

export const KICKOFF_FAULT_STAGES = Object.freeze([
  "prd-temp-fsync",
  "spec-temp-fsync",
  "state-temp-fsync",
  "handover-temp-fsync",
  "history-temp-fsync",
  "prd-rename",
  "prd-directory-fsync",
  "spec-rename",
  "spec-directory-fsync",
  "handover-rename",
  "handover-directory-fsync",
  "history-rename",
  "history-directory-fsync",
  "state-rename",
  "state-directory-fsync",
]);

export class SimulatedKickoffCrash extends Error {}

// Keep non-lifecycle writes bound to the same fully validated inactive
// transition predicates used by continuity classification.
export function inactiveLifecycleTransitionTimestamp(root, state) {
  return validClosedTransitionState(root, state) || validDiscardedTransitionState(root, state)
    ? state.updatedAt
    : null;
}

/**
 * Diagnose the one legacy corruption shape this module can repair without
 * changing evidence: several closed features asserted one close-evidence path,
 * while the current bytes match exactly one of them. Every unrelated state
 * field and artifact must already be valid.
 */
function diagnoseSharedCloseEvidencePath(root, state) {
  const refused = (code, details = {}) => ({
    ...details,
    schema: CONTINUITY_REPAIR_DIAGNOSIS_SCHEMA,
    status: "refused",
    code,
  });
  if (!isObject(state)
    || state.schema !== "pipeline.state.v0"
    || state.activeFeature !== undefined
    || state.continuity !== undefined
    || state.planApproval !== undefined
    || state.planRevocation !== undefined
    || state.planApproved !== false
    || !canonicalIsoTimestamp(state.updatedAt)
    || !Array.isArray(state.closedFeatures) || state.closedFeatures.length < 2
    || new Set(state.closedFeatures.map((entry) => entry?.id)).size !== state.closedFeatures.length
    || state.closedFeatures.at(-1)?.closedAt !== state.updatedAt
    || !state.closedFeatures.every(closedEntryStaticShape)
    || !validStateRepairRecords(state)
    || (state.discardedFeatures !== undefined
      && (!Array.isArray(state.discardedFeatures)
        || !state.discardedFeatures.every((entry) => validDiscardedFeatureEntry(root, entry))))) {
    return refused("CONTINUITY-REPAIR-UNRELATED-STATE-INVALID");
  }

  const claimants = [];
  const evidenceObservations = new Map();
  for (let index = 0; index < state.closedFeatures.length; index += 1) {
    const entry = state.closedFeatures[index];
    if (entry.continuityClose === undefined) continue;
    if (!validateClosedArtifact(root, entry.continuityClose.result)) {
      return refused("CONTINUITY-REPAIR-UNRELATED-ARTIFACT-INVALID", {
        jsonPointer: `/closedFeatures/${index}/continuityClose/result`,
        featureId: entry.id,
        artifactKind: "result",
        path: entry.continuityClose.result.path,
        expectedSha256: entry.continuityClose.result.sha256,
      });
    }
    let observed;
    try {
      const path = entry.continuityClose.closeEvidence.path;
      observed = evidenceObservations.get(path);
      if (observed === undefined) {
        observed = observeOptionalProjectFile(root, path, "closed continuity evidence");
        evidenceObservations.set(path, observed);
      }
    } catch (error) {
      return refused("CONTINUITY-REPAIR-EVIDENCE-PATH-UNSAFE", {
        jsonPointer: `/closedFeatures/${index}/continuityClose/closeEvidence`,
        featureId: entry.id,
        artifactKind: "closeEvidence",
        path: entry.continuityClose.closeEvidence.path,
        causeCode: error instanceof KickoffError ? error.code : "KICKOFF-PATH-UNSAFE",
      });
    }
    if (observed.status !== "present") {
      return refused("CONTINUITY-REPAIR-EVIDENCE-MISSING", {
        jsonPointer: `/closedFeatures/${index}/continuityClose/closeEvidence`,
        featureId: entry.id,
        artifactKind: "closeEvidence",
        path: entry.continuityClose.closeEvidence.path,
        expectedSha256: entry.continuityClose.closeEvidence.sha256,
        observedSha256: null,
      });
    }
    claimants.push({
      jsonPointer: `/closedFeatures/${index}/continuityClose/closeEvidence`,
      entryIndex: index,
      featureId: entry.id,
      artifactKind: "closeEvidence",
      path: entry.continuityClose.closeEvidence.path,
      expectedSha256: entry.continuityClose.closeEvidence.sha256,
      observedSha256: observed.sha256,
      status: entry.continuityClose.closeEvidence.sha256 === observed.sha256 ? "matching" : "mismatching",
    });
  }
  const groups = new Map();
  for (const claimant of claimants) {
    const group = groups.get(claimant.path) ?? [];
    group.push(claimant);
    groups.set(claimant.path, group);
  }
  const collisionGroups = [...groups.values()].filter((group) => group.length > 1);
  if (collisionGroups.length !== 1) {
    return refused("CONTINUITY-REPAIR-SHARED-PATH-AMBIGUOUS", {
      sharedPathCount: collisionGroups.length,
    });
  }
  const selected = collisionGroups[0];
  const selectedPath = selected[0].path;
  for (const claimant of claimants) {
    if (claimant.path !== selectedPath && claimant.status !== "matching") {
      return refused("CONTINUITY-REPAIR-UNRELATED-ARTIFACT-INVALID", claimant);
    }
  }
  const matching = selected.filter((claimant) => claimant.status === "matching");
  if (matching.length !== 1) {
    return refused("CONTINUITY-REPAIR-CLAIMANT-AMBIGUOUS", {
      artifactKind: "closeEvidence",
      path: selectedPath,
      observedSha256: selected[0].observedSha256,
      claimants: selected.map(({ entryIndex: _entryIndex, ...claimant }) => claimant),
    });
  }
  return {
    schema: CONTINUITY_REPAIR_DIAGNOSIS_SCHEMA,
    status: "repairable",
    code: "CONTINUITY-SHARED-CLOSE-EVIDENCE-PATH",
    artifactKind: "closeEvidence",
    path: selectedPath,
    observedSha256: selected[0].observedSha256,
    affectedFeatureIds: selected.map((claimant) => claimant.featureId),
    claimants: selected.map(({ entryIndex: _entryIndex, ...claimant }) => claimant),
  };
}

export const POST_CLOSE_AUDIT_DRIFT_CODE = "CONTINUITY-POST-CLOSE-AUDIT-TIMESTAMP-DRIFT";

// Before commit 9ed1a2800, `approve-push` (challenge and final approval) wrote
// `updatedAt: approvedAt` on an inactive State. A closed/discarded State is only valid
// while `updatedAt` equals its last lifecycle timestamp, so such a State classifies as
// damaged. The drift is admitted as that known shape only when (1) the State is otherwise
// exactly what validClosedTransitionState / validDiscardedTransitionState accept once
// `updatedAt` is restored (one unambiguous candidate), and (2) the drifted timestamp is
// provably a push-audit timestamp recorded in the State itself and later than the
// lifecycle timestamp: the push approval's `approvedAt`, a push `criticalProofConsumption`
// `consumedAt`, or, with a well-formed `pendingPushChallenge` present, a time not past
// that challenge's `expiresAt`. Any other drift stays undiagnosed (existing refusal).
function pushAuditProvenance(state, lifecycleTimestamp) {
  const drift = state.updatedAt;
  if (Date.parse(drift) <= Date.parse(lifecycleTimestamp)) return null;
  const approval = state.pushApproval?.lastApproved;
  if (isObject(approval) && approval.approvedAt === drift) return "push-approval-approved-at";
  if (Array.isArray(state.criticalProofConsumption)
    && state.criticalProofConsumption.some((entry) => isObject(entry) && entry.kind === "push" && entry.consumedAt === drift)) {
    return "push-proof-consumed-at";
  }
  const pending = state.pendingPushChallenge;
  if (isObject(pending)
    && typeof pending.code === "string" && pending.code.length > 0
    && typeof pending.forCommit === "string" && pending.forCommit.length > 0
    && typeof pending.remote === "string" && pending.remote.length > 0
    && typeof pending.destination === "string" && pending.destination.length > 0
    && canonicalIsoTimestamp(pending.expiresAt)
    && Date.parse(drift) <= Date.parse(pending.expiresAt)) return "pending-push-challenge";
  return null;
}

function diagnosePostClosePushAuditDrift(root, state, drifts) {
  if (!isObject(state)
    || state.schema !== "pipeline.state.v0"
    || drifts.length > 0
    || !canonicalIsoTimestamp(state.updatedAt)) return null;
  const candidates = [];
  const lastClosed = Array.isArray(state.closedFeatures) ? state.closedFeatures.at(-1)?.closedAt : undefined;
  const lastDiscarded = Array.isArray(state.discardedFeatures) ? state.discardedFeatures.at(-1)?.discardedAt : undefined;
  for (const [kind, timestamp, valid] of [
    ["closed", lastClosed, validClosedTransitionState],
    ["discarded", lastDiscarded, validDiscardedTransitionState],
  ]) {
    if (!canonicalIsoTimestamp(timestamp) || timestamp === state.updatedAt) continue;
    const restored = structuredClone(state);
    restored.updatedAt = timestamp;
    if (valid(root, restored)) candidates.push({ kind, timestamp });
  }
  if (candidates.length !== 1) return null;
  const provenance = pushAuditProvenance(state, candidates[0].timestamp);
  if (provenance === null) return null;
  return {
    schema: CONTINUITY_REPAIR_DIAGNOSIS_SCHEMA,
    status: "repairable",
    code: POST_CLOSE_AUDIT_DRIFT_CODE,
    lifecycle: candidates[0],
    observedUpdatedAt: state.updatedAt,
    provenance,
  };
}

function observeOptionalAbsoluteFile(path, label) {
  if (!existsSync(path)) return { status: "absent", path, raw: null, sha256: null };
  const raw = readPhysicalFile(path, label);
  return { status: "present", path, raw, sha256: sha256(raw) };
}

export function parseJsonObject(observation, label) {
  let value;
  try {
    value = JSON.parse(observation.raw.toString("utf8"));
  } catch {
    fail("KICKOFF-READ-MALFORMED", `${label} is malformed`);
  }
  if (!isObject(value)) fail("KICKOFF-READ-MALFORMED", `${label} is not a JSON object`);
  return value;
}

/**
 * Has the LIFECYCLE ITSELF sanctioned an edit to this feature's promoted design
 * package? `reopen-design` exists for exactly that, and records `planInvalidation`
 * when it does (`plan-spec-state-v2.mjs`); that record is durable across the
 * `submit-plan`/`approve-plan` that follow, so a package edited once stays
 * recognisable as edited-by-permission for the rest of the feature's life.
 *
 * Read narrowly and fail CLOSED: anything unreadable, unparseable, or not carrying
 * a plain `planInvalidation` object answers "no", which leaves the mutual promotion
 * binding below enforcing exactly as it did before. This is a read of a marker,
 * never a validation -- `validPlanInvalidation` in the state module owns that, and
 * duplicating it here would be a second source of truth for what an invalidation is.
 */
function promotedDesignReopened(stateObservation) {
  if (stateObservation?.status !== "present") return false;
  try {
    const state = JSON.parse(stateObservation.raw.toString("utf8"));
    return isObject(state) && isObject(state.planInvalidation);
  } catch {
    return false;
  }
}

/** Narrow, fail-closed read of the late-binding draft marker (`continuity.authority.sealed === false`); anything unreadable answers "no". */
function promotedDraftAuthority(stateObservation) {
  if (stateObservation?.status !== "present") return false;
  try {
    const state = JSON.parse(stateObservation.raw.toString("utf8"));
    return isObject(state) && isObject(state.continuity) && isObject(state.continuity.authority) && state.continuity.authority.sealed === false;
  } catch {
    return false;
  }
}

/**
 * The design-input capture of the latest promotion/bootstrap binding in the private history, as a typed status:
 * `{ status: "present", path, sha256 }`, `{ status: "absent" }` (no history or no capture recorded), `{ status: "drift" }` (the
 * design input no longer matches its capture: KICKOFF-PROMOTION-EVIDENCE-DRIFT) or `{ status: "unavailable", code }`.
 * Used by the seal plan as provenance (the seal refuses when the bytes differ).
 */
export function readPromotionDesignInputCapture(options = {}) {
  const observed = observeDetailed(options);
  if (observed.error !== undefined) {
    return observed.error.code === "KICKOFF-PROMOTION-EVIDENCE-DRIFT" ? { status: "drift" } : { status: "unavailable", code: observed.error.code ?? "KICKOFF-UNAVAILABLE" };
  }
  const entries = Array.isArray(observed.history?.transactions) ? observed.history.transactions : [];
  const latest = [...entries].reverse().find((entry) => typeof entry.designInputPath === "string" && SHA256_RE.test(entry.designInputSha256 ?? ""));
  if (latest === undefined) return { status: "absent" };
  // The exact digests a recorded recapture replaced: a review of those bytes reviewed the same design input before its redaction.
  const supersededSha256 = entries.filter((entry) => entry.kind === DESIGN_INPUT_RECAPTURE_KIND && entry.designInputPath === latest.designInputPath)
    .map((entry) => entry.previousDesignInputSha256);
  return { status: "present", path: latest.designInputPath, sha256: latest.designInputSha256, ...(supersededSha256.length === 0 ? {} : { supersededSha256 }) };
}

export function validateHistory(value) {
  const kickoffEntryKeys = new Set([
    "kind", "transactionSha256", "goalSha256", "calibrationSha256",
    "stateSha256", "handoverSha256", "prdSha256", "specSha256",
  ]);
  const promotionEntryKeys = new Set([
    "kind", "transactionSha256", "previousTransactionSha256", "profile", "kickoffFeatureId", "featureId",
    "planPath", "prdSha256", "specSha256", "beforeStateSha256", "afterStateSha256",
  ]);
  const promotionEvidenceEntryKeys = new Set([
    ...promotionEntryKeys, "designInputPath", "designInputSha256",
  ]);
  // `specPath` is the second half of the PRD/Spec pair.  It is optional on the
  // record so promotions written before the pair existed stay readable; new
  // promotions always carry it (validatePromotionPlan requires it).
  // `handover` is optional on the same terms and for the same reason as
  // `cleanupBinding`: a promotion written before that target existed carries no
  // handover record, and it stays readable. New promotions always carry it.
  const promotionEntryKeySets = [promotionEntryKeys, promotionEvidenceEntryKeys]
    .flatMap((base) => [base, new Set([...base, "specPath"])])
    .flatMap((base) => [base, new Set([...base, "cleanupBinding"])])
    .flatMap((base) => [base, new Set([...base, "handover"])]);
  const safePath = (value) => {
    try { safeRelativePath(value, "promotion authority"); return true; } catch { return false; }
  };
  const validKickoff = (entry) => exactKeys(entry, kickoffEntryKeys)
    && entry.kind === "kickoff"
    && [
      "transactionSha256", "goalSha256", "calibrationSha256", "stateSha256",
      "handoverSha256", "prdSha256", "specSha256",
    ].every((key) => SHA256_RE.test(entry[key]));
  const validPromotion = (entry, previous) => promotionEntryKeySets.some((keys) => exactKeys(entry, keys))
    && entry.kind === "kickoff-promotion"
    && SHA256_RE.test(entry.transactionSha256)
    && entry.previousTransactionSha256 === previous?.transactionSha256
    && PROMOTION_PROFILES.has(entry.profile)
    && /^kickoff-[a-f0-9]{16}$/u.test(entry.kickoffFeatureId)
    && SAFE_FEATURE_ID.test(entry.featureId)
    && typeof entry.planPath === "string"
    && ["prdSha256", "specSha256", "beforeStateSha256", "afterStateSha256"]
      .every((key) => SHA256_RE.test(entry[key]))
    && (entry.specPath === undefined || (typeof entry.specPath === "string"
      && entry.specPath !== entry.planPath && safePath(entry.planPath) && safePath(entry.specPath)))
    && (entry.designInputPath === undefined || (typeof entry.designInputPath === "string"
      && SHA256_RE.test(entry.designInputSha256)
      && (() => { try { safeRelativePath(entry.designInputPath, "promotion design input"); return true; } catch { return false; } })()))
    && (entry.cleanupBinding === undefined || (exactKeys(entry.cleanupBinding, new Set(["beforeSha256", "afterSha256"]))
      && SHA256_RE.test(entry.cleanupBinding.beforeSha256) && SHA256_RE.test(entry.cleanupBinding.afterSha256)))
    // `beforeSha256` admits null: an absent handover is a legitimate preimage for a
    // project whose calibration names a file the kickoff never wrote.
    && (entry.handover === undefined || (exactKeys(entry.handover, new Set(["path", "beforeSha256", "afterSha256"]))
      && typeof entry.handover.path === "string" && safePath(entry.handover.path)
      && (entry.handover.beforeSha256 === null || SHA256_RE.test(entry.handover.beforeSha256))
      && SHA256_RE.test(entry.handover.afterSha256)));
  // Wave 4 onboarding coordinator, step 5 (specs/wave4-onboarding-coordinator/design.md
  // SSc.3/SSa.5 point 5, NVA-W5-COORD-STEP5-1). A coordinator-sourced binding has no
  // kickoff predecessor by construction (SS0): the private history it writes has exactly
  // ONE entry, of a NEW kind ("bootstrap-binding") that carries what a "kickoff-promotion"
  // entry carries minus the fields that name a predecessor (`previousTransactionSha256`,
  // `kickoffFeatureId`, `beforeStateSha256`). `specPath`/`designInputPath`/`handover` are
  // NOT optional here (unlike the promotion-entry shape's legacy-replay allowances): every
  // coordinator-sourced binding this module ever writes carries all three, so the keyset is
  // closed rather than combinatorial.
  const bootstrapBindingEntryKeys = new Set([
    "kind", "transactionSha256", "profile", "featureId", "planPath", "specPath",
    "prdSha256", "specSha256", "designInputPath", "designInputSha256", "afterStateSha256", "handover",
  ]);
  const validBootstrapBinding = (entry) => exactKeys(entry, bootstrapBindingEntryKeys)
    && entry.kind === "bootstrap-binding"
    && SHA256_RE.test(entry.transactionSha256)
    && PROMOTION_PROFILES.has(entry.profile)
    && SAFE_FEATURE_ID.test(entry.featureId)
    && typeof entry.planPath === "string" && typeof entry.specPath === "string"
    && entry.specPath !== entry.planPath && safePath(entry.planPath) && safePath(entry.specPath)
    && ["prdSha256", "specSha256", "designInputSha256", "afterStateSha256"].every((key) => SHA256_RE.test(entry[key]))
    && typeof entry.designInputPath === "string"
    && (() => { try { safeRelativePath(entry.designInputPath, "promotion design input"); return true; } catch { return false; } })()
    && exactKeys(entry.handover, new Set(["path", "beforeSha256", "afterSha256"]))
    && typeof entry.handover.path === "string" && safePath(entry.handover.path)
    // Unlike the promotion-entry shape, `beforeSha256` is NEVER a real digest here: the
    // absent-pristine precondition (SSc.3) means the configured handover cannot already exist.
    && entry.handover.beforeSha256 === null
    && SHA256_RE.test(entry.handover.afterSha256);
  // A recapture is a chained successor of the entry before it; it replaces no earlier record. A bootstrap binding stays the only
  // non-recapture entry of its history.
  const validRecapture = (entry, previous) => exactKeys(entry, new Set([
    "kind", "transactionSha256", "previousTransactionSha256", "featureId", "designInputPath", "designInputSha256", "previousDesignInputSha256",
  ]))
    && entry.kind === DESIGN_INPUT_RECAPTURE_KIND
    && SHA256_RE.test(entry.transactionSha256)
    && entry.previousTransactionSha256 === previous?.transactionSha256
    && SAFE_FEATURE_ID.test(entry.featureId)
    && typeof entry.designInputPath === "string" && safePath(entry.designInputPath)
    && SHA256_RE.test(entry.designInputSha256) && SHA256_RE.test(entry.previousDesignInputSha256)
    && entry.designInputSha256 !== entry.previousDesignInputSha256;
  if (!exactKeys(value, new Set(["schema", "transactions"]))
    || value.schema !== KICKOFF_HISTORY_SCHEMA
    || !Array.isArray(value.transactions)
    || value.transactions.length < 1
    || !(validKickoff(value.transactions[0])
      || (value.transactions.slice(1).every((entry) => entry?.kind === DESIGN_INPUT_RECAPTURE_KIND) && validBootstrapBinding(value.transactions[0])))
    || !value.transactions.slice(1).every((entry, index) => validPromotion(entry, value.transactions[index]) || validRecapture(entry, value.transactions[index]))) {
    fail("KICKOFF-HISTORY-MALFORMED", "private continuity history is malformed");
  }
  return true;
}

export function observeDetailed({
  rootDir,
  repositoryCapability = "local",
  spawn = defaultGitSpawn,
  platform = process.platform,
  assessWindowsPrivate = assessWindowsPrivatePath,
} = {}) {
  const empty = {
    status: "unavailable",
    stateSha256: null,
    handoverSha256: null,
    historySha256: null,
  };
  let root;
  let stateObservation;
  let handoverObservation;
  let historyObservation;
  try {
    root = physicalRoot(rootDir);
    const selectedPaths = authorityPaths(root);
    const calibrationObservation = observeOptionalProjectFile(root, selectedPaths.calibration, "Pipeline calibration");
    if (calibrationObservation.status !== "present") return { continuity: empty };
    const calibration = parseJsonObject(calibrationObservation, "Pipeline calibration");
    // Dual-shape `calibration.handover`, matching `handover-rotation.mjs`'s
    // `resolveHandoverConfig()`: a plain string names the path directly
    // (predating ADR-0066); an ADR-0066 Decision 5 `{ path, maxBytes }` object
    // names it via `.path` (`maxBytes` is not read here -- this call site only
    // ever needed the path). Anything else (including an object without a
    // usable `.path`) still reaches `safeRelativePath()` and fails closed with
    // `KICKOFF-PATH-UNSAFE`, same as before this fix.
    const handoverValue = calibration.handover;
    const handoverPathCandidate = handoverValue
      && typeof handoverValue === "object"
      && !Array.isArray(handoverValue)
      ? handoverValue.path
      : handoverValue;
    const handoverPath = handoverValue === undefined
      ? "docs/state.md"
      : safeRelativePath(handoverPathCandidate, "configured handover");
    if ([selectedPaths.calibration, selectedPaths.state].includes(handoverPath)
      || handoverPath === ".git" || handoverPath.startsWith(".git/")) {
      fail("KICKOFF-PATH-UNSAFE", "configured handover collides with a control path");
    }

    stateObservation = observeOptionalProjectFile(root, selectedPaths.state, "Pipeline machine state");
    handoverObservation = observeOptionalProjectFile(root, handoverPath, "configured handover");
    // Fresh host-managed projects intentionally seed only project authority.
    // Before runtime activation there is no `.claude` private-state parent
    // from which to observe a history, but absent State and handover already
    // prove the only safe classification: pristine and awaiting kickoff.
    // Do not generalize this to an existing or malformed private directory.
    if (repositoryCapability === "host-managed"
      && stateObservation.status === "absent"
      && handoverObservation.status === "absent"
      && !existsSync(join(root, ".claude"))) {
      return {
        continuity: {
          status: "absent-pristine",
          stateSha256: stateObservation.sha256,
          handoverSha256: handoverObservation.sha256,
          historySha256: null,
        },
        root,
        repositoryCapability,
        calibration,
        calibrationSha256: calibrationObservation.sha256,
        handoverPath,
        stateObservation,
        handoverObservation,
        historyObservation: { status: "absent", sha256: null },
        history: null,
        privatePaths: null,
      };
    }
    const privatePaths = resolvePrivate(root, repositoryCapability, { spawn });
    if (existsSync(privatePaths.directory)) {
      // Node synthesizes `.mode` on native Windows from the read-only attribute
      // alone (group/other bits mirror the owner bits), so an exact-0700
      // comparison is meaningless there and fails closed unconditionally,
      // regardless of the directory's real security. On win32 this defers to
      // the shared native DACL/owner/reparse-point assurance instead, mirroring
      // afk-ledger.mjs:336-340.
      const directorySecure = platform === "win32"
        ? assessWindowsPrivate(privatePaths.directory).status === "secure"
        : (lstatSync(privatePaths.directory).mode & 0o777) === 0o700;
      if (!directorySecure) fail("KICKOFF-PRIVATE-UNAVAILABLE", "private onboarding state directory is not mode 0700");
    }
    const historyPath = join(privatePaths.directory, HISTORY_BASENAME);
    historyObservation = observeOptionalAbsoluteFile(historyPath, "private continuity history");

    let history = null;
    if (historyObservation.status === "present") {
      const historySecure = platform === "win32"
        ? assessWindowsPrivate(historyPath).status === "secure"
        : (lstatSync(historyPath).mode & 0o777) === 0o600;
      if (!historySecure) fail("KICKOFF-PRIVATE-UNAVAILABLE", "private continuity history is not mode 0600");
      history = parseJsonObject(historyObservation, "private continuity history");
      validateHistory(history);
      // THE BINDING BELOW IS A RECORD OF A TRANSACTION, NOT A LIVE AUTHORITY, once
      // the lifecycle has released the documents for editing. `reopen-design`
      // exists to make a submitted plan workable again; the agent then edits
      // `spec.md`, which is the one action reopening the design exists to enable,
      // and until 2026-08-09 that edit broke the mutual promotion digests, threw
      // KICKOFF-PROMOTION-AUTHORITY-DRIFT, and reached the caller as
      // `continuity: unavailable` with `nextAction: null` -- a session that could
      // not act, whose only recorded escape was putting the old bytes back (on a
      // greenfield repository with no commits, there is no `git restore` to do that
      // with). Observed live in the PO's 2026-08-09 happy-path run; filed as
      // `backlog/items/2026-08-09-reopen-design-invites-the-edit-that-ends-the-session.md`.
      //
      // The live binding for an edited package is `continuity.authority` plus
      // `planApproval.poGateAuthority`, both re-established by `submit-plan` /
      // `approve-plan` and both checked elsewhere. Enforcing the promotion record
      // forever conflates history with authority, and the conflation is what made
      // a sanctioned edit terminal. Every state the lifecycle has NOT released --
      // which is every state that never reopened its design -- keeps the check.
      const reopened = promotedDesignReopened(stateObservation);
      // A recapture moved the provenance on: the seal plan compares the current file with the latest capture (PSP-PROVENANCE), and the
      // capture it replaced no longer describes the file.
      const recapturedPaths = new Set(history.transactions.filter((entry) => entry.kind === DESIGN_INPUT_RECAPTURE_KIND).map((entry) => entry.designInputPath));
      for (const entry of history.transactions.slice(1)) {
        if (entry.kind === DESIGN_INPUT_RECAPTURE_KIND) continue;
        if (entry.designInputPath !== undefined && !reopened && !recapturedPaths.has(entry.designInputPath)) {
          const evidence = observeOptionalProjectFile(root, entry.designInputPath, "promotion design input");
          if (evidence.status !== "present" || evidence.sha256 !== entry.designInputSha256) {
            fail("KICKOFF-PROMOTION-EVIDENCE-DRIFT", "promotion design input does not match its bound evidence");
          }
        }
        // A promoted feature carries the PRD as its plan and the Spec beside
        // it, and the transaction names both digests.  The two are therefore
        // mutually bound: editing either document breaks the recorded pair,
        // exactly as editing the bound design input does.  Promotions written
        // before the pair existed carry no `specPath`; that older record is
        // read-only history and is left exactly as it was written.
        // A draft package (late binding: `continuity.authority.sealed === false`) admits PRD and Spec edits until the seal, so the
        // mutual PRD/Spec pair is not enforced for it; the design input check above stays (its capture is provenance).
        if (entry.specPath === undefined || reopened || promotedDraftAuthority(stateObservation)) continue;
        for (const [path, expected, label] of [
          [entry.planPath, entry.prdSha256, "promotion PRD"],
          [entry.specPath, entry.specSha256, "promotion specification"],
        ]) {
          const bound = observeOptionalProjectFile(root, path, label);
          if (bound.status !== "present" || bound.sha256 !== expected) {
            fail("KICKOFF-PROMOTION-AUTHORITY-DRIFT", `${label} does not match its mutual digest binding`);
          }
        }
      }
    }

    const hashes = {
      stateSha256: stateObservation.sha256,
      handoverSha256: handoverObservation.sha256,
      historySha256: historyObservation.sha256,
    };
    if (stateObservation.status === "absent") {
      const status = handoverObservation.status === "absent" && historyObservation.status === "absent"
        ? "absent-pristine"
        : "damaged";
      return {
        continuity: { status, ...hashes },
        root,
        repositoryCapability,
        calibration,
        calibrationRelativePath: selectedPaths.calibration,
        stateRelativePath: selectedPaths.state,
        calibrationSha256: calibrationObservation.sha256,
        handoverPath,
        stateObservation,
        handoverObservation,
        historyObservation,
        history,
        privatePaths,
      };
    }

    const state = parseJsonObject(stateObservation, "Pipeline machine state");
    if (state.schema !== "pipeline.state.v0") {
      fail("KICKOFF-READ-MALFORMED", "Pipeline machine state schema is malformed");
    }
    const projected = projectReadContinuityStatus({ status: "ok", state });
    const drifts = detectClosedEvidenceDrift(root, state);
    let status;
    if (!validStateRepairRecords(state)) {
      status = "damaged";
    } else if (projected.code === "CS-STATUS-ACTIVE" && projected.continuity.status === "valid") {
      status = "valid";
    } else if (projected.code === "CS-STATUS-INACTIVE"
      && (validClosedTransitionState(root, state) || validDiscardedTransitionState(root, state))) {
      status = drifts.length > 0 ? "damaged" : "valid";
    } else if (projected.code === "CS-STATUS-ACTIVE-NO-CONTINUITY" && validDesignTransitionState(state)) {
      status = "valid";
    } else if (new Set([
      "CS-STATUS-ACTIVE-NO-CONTINUITY",
      "CS-STATUS-CONTINUITY-INVALID",
      "CS-STATUS-ORPHAN-CONTINUITY",
      "CS-STATUS-ACTIVE-FEATURE-INVALID",
      "CS-STATUS-INACTIVE",
    ]).has(projected.code)) {
      status = "damaged";
    } else {
      status = "unavailable";
    }
    let diagnosis = null;
    if (status === "damaged") {
      diagnosis = diagnoseSharedCloseEvidencePath(root, state);
      if (diagnosis.status !== "repairable") {
        diagnosis = diagnosePostClosePushAuditDrift(root, state, drifts) ?? diagnosis;
      }
    }
    return {
      continuity: {
        status,
        ...hashes,
        ...(diagnosis === null ? {} : { diagnosis }),
        ...(drifts.length > 0 ? { diagnostics: drifts } : {}),
      },
      root,
      repositoryCapability,
      calibration,
      calibrationRelativePath: selectedPaths.calibration,
      stateRelativePath: selectedPaths.state,
      calibrationSha256: calibrationObservation.sha256,
      handoverPath,
      stateObservation,
      handoverObservation,
      historyObservation,
      history,
      privatePaths,
      state,
      projected,
    };
  } catch (error) {
    if (!(error instanceof KickoffError)) throw error;
    let stateSha256 = stateObservation?.sha256 ?? null;
    let handoverSha256 = handoverObservation?.sha256 ?? null;
    let historySha256 = historyObservation?.sha256 ?? null;
    if (stateObservation === undefined) {
      try {
        if (root) {
          const state = observeOptionalProjectFile(root, authorityPaths(root).state, "Pipeline machine state");
          stateSha256 = state.sha256;
        }
      } catch { /* unavailable means unobserved */ }
    }
    return {
      continuity: { status: "unavailable", stateSha256, handoverSha256, historySha256 },
      error,
    };
  }
}

export function detectClosedEvidenceDrift(root, state) {
  if (!isObject(state) || !Array.isArray(state.closedFeatures)) return [];
  const drifts = [];
  for (let index = 0; index < state.closedFeatures.length; index += 1) {
    const entry = state.closedFeatures[index];
    if (!isObject(entry) || entry.continuityClose === undefined) continue;
    const close = entry.continuityClose;
    if (isObject(close.result) && typeof close.result.path === "string") {
      let observed;
      try {
        observed = observeOptionalProjectFile(root, close.result.path, "closed continuity artifact");
      } catch {
        observed = { status: "missing", sha256: null };
      }
      if (observed.status !== "present" || observed.sha256 !== close.result.sha256) {
        drifts.push({
          code: "CLOSED-EVIDENCE-DRIFT",
          featureId: entry.id,
          artifact: close.result.path,
          path: close.result.path,
          artifactKind: "result",
          expectedSha256: close.result.sha256,
          observedSha256: observed.status === "present" ? observed.sha256 : null,
          status: observed.status === "present" ? "modified" : "missing",
        });
      }
    }
    if (isObject(close.closeEvidence) && typeof close.closeEvidence.path === "string") {
      let observed;
      try {
        observed = observeOptionalProjectFile(root, close.closeEvidence.path, "closed continuity evidence");
      } catch {
        observed = { status: "missing", sha256: null };
      }
      if (observed.status !== "present" || observed.sha256 !== close.closeEvidence.sha256) {
        drifts.push({
          code: "CLOSED-EVIDENCE-DRIFT",
          featureId: entry.id,
          artifact: close.closeEvidence.path,
          path: close.closeEvidence.path,
          artifactKind: "closeEvidence",
          expectedSha256: close.closeEvidence.sha256,
          observedSha256: observed.status === "present" ? observed.sha256 : null,
          status: observed.status === "present" ? "modified" : "missing",
        });
      }
    }
  }
  return drifts;
}

// Existing synchronous writer entrypoints participate in the same owning
// reservation/effect implementation as the async producer interface.
export const continuityAuthorityWriterContext = new AsyncLocalStorage();
