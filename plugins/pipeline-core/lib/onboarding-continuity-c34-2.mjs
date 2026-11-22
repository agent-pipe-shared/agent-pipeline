// SPDX-License-Identifier: SUL-1.0
// Guard module "onboarding-continuity-c34-2" (layer 1), split out of onboarding-continuity.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { createHash, randomUUID } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, renameSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { projectReadContinuityStatus } from "./continuity-status.mjs";
import { validateContinuityState } from "./continuity-state.mjs";
import { inSealScope, readAuthoritySeal, requireSealedAuthority } from "./authority-seal-reader.mjs";
import { readSourceOwnedAuthorityContext, createSignedCleanupRequesterObserver, inspectSourceOwnedRetiredOwnerTerminalContext } from "./session-requester-bridge.mjs";
import { inspectOwnedContinuityStateWriterLock } from "./pipeline-state-authority-lock-core.mjs";
import { AsyncLocalStorage } from "node:async_hooks";
import { KickoffError, SAFE_FEATURE_ID, SHA256_RE, STATE_REPAIR_RECORD_SCHEMA, absoluteProjectPath, acquireLock, canonicalSha256, continuityAuthorityEqual, defaultGitSpawn, exactKeys, expectedStateBytes, fail, fsyncDirectory, isObject, observeOptionalProjectFile, releaseLock, safeRelativePath, sha256, unlinkOwned, validStateRepairRecords, writeExclusiveSynced } from "./onboarding-continuity-support.mjs";
import { assertPrivateCleanupFile } from "./onboarding-continuity-session-cleanup-private.mjs";
import { CONTINUITY_REPAIR_APPLY_SCHEMA, CONTINUITY_REPAIR_PLAN_SCHEMA, HISTORY_BASENAME, POST_CLOSE_AUDIT_DRIFT_CODE, continuityAuthorityWriterContext, observeDetailed } from "./onboarding-continuity-c34-1.mjs";

/** Classify exactly absent-pristine|valid|damaged|unavailable without writing. */
export function classifyOnboardingContinuity(options = {}) {
  return observeDetailed(options).continuity;
}

const BOUND_DOCUMENT_DRIFT_CODES = Object.freeze([
  "KICKOFF-PROMOTION-AUTHORITY-DRIFT",
  "KICKOFF-PROMOTION-EVIDENCE-DRIFT",
]);

/**
 * Read-only companion to classifyOnboardingContinuity: when the observation is
 * `unavailable` because a bound PRD, Spec or design input no longer matches its recorded
 * digest, return that closed cause code; return null for every other case (including a
 * state that observes fine). The cause travels beside `continuity`, never inside it, so
 * the digest-bound and pinned `continuity` shape stays byte-identical. A typed command
 * lifts this state (`submit-plan` rebinds, `authority-restore restore` returns the
 * approved bytes), so callers must not word it as a dead end.
 */
export function explainContinuityUnavailable(options = {}) {
  const observed = observeDetailed(options);
  const code = observed.error?.code;
  return observed.continuity.status === "unavailable" && BOUND_DOCUMENT_DRIFT_CODES.includes(code) ? code : null;
}

function repairArtifact(root, path, label) {
  const safe = safeRelativePath(path, label);
  const observed = observeOptionalProjectFile(root, safe, label);
  if (observed.status !== "present") {
    fail("CONTINUITY-REPAIR-UNSUPPORTED", `${label} is absent`);
  }
  return { path: safe, sha256: observed.sha256 };
}

function establishedContinuity(state, observed) {
  const authority = state.planApproval?.poGateAuthority;
  if (state.planApproved !== true
    || !isObject(authority)
    || !new Set([
      "pipeline.po-gate-authority-evidence.v1",
      "pipeline.po-gate-authority.v2",
    ]).has(authority.schema)
    || !new Set(["de", "en"]).has(authority.humanFacing)
    || typeof authority.planPath !== "string"
    || typeof authority.specPath !== "string") {
    fail("CONTINUITY-REPAIR-UNSUPPORTED", "legacy state has no established PO authority");
  }
  const prd = repairArtifact(observed.root, authority.planPath, "approved PRD");
  const spec = repairArtifact(observed.root, authority.specPath, "approved specification");
  const continuity = {
    schema: "pipeline.continuity.v0",
    featureId: state.activeFeature.id,
    revision: 0,
    runtime: {
      humanFacingLanguage: authority.humanFacing,
      activeDuty: "Coordinator",
      sessionCleanup: null,
    },
    authority: {
      prd,
      spec,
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
    resume: {
      mode: "immediate",
      sourceRevision: 0,
      reasonCode: "active-turn",
    },
    recovery: null,
    decisionTxn: null,
    capacity: {
      concurrencyLimit: 4,
      reservedCriticSlots: 1,
      reservedRecoverySlots: 1,
      fallbackPolicy: "defer",
    },
  };
  if (!validateContinuityState(continuity, state.activeFeature.id).ok) {
    fail("CONTINUITY-REPAIR-UNSUPPORTED", "legacy continuity adoption is invalid");
  }
  return {
    reason: "adopt-established-state",
    state: { ...state, continuity },
    authority: { prd, spec },
  };
}

/**
 * Validate the operator's own claim -- never derived, only checked -- that a
 * mature project's absent `pipeline-state.json` belongs to feature `featureId`
 * whose approved PRD lives at `planPath`/`prdPath` (the two must agree; the same
 * invariant `promotionInput()` enforces for kickoff promotion, "the approval
 * subject is the PRD") and whose neighbouring specification lives at `specPath`.
 * This function performs shape checks only; existence and digest binding are the
 * caller's job (`repairArtifact()`, exactly as `establishedContinuity()` uses it).
 */
function validateOperatorContinuityAuthority(operatorAuthority) {
  if (!isObject(operatorAuthority)
    || !exactKeys(operatorAuthority, new Set(["featureId", "planPath", "prdPath", "specPath", "language"]))) {
    fail("CONTINUITY-REPAIR-OPERATOR-AUTHORITY-INVALID", "operator-confirmed authority is not a closed shape");
  }
  const { featureId, planPath, prdPath, specPath, language } = operatorAuthority;
  if (!SAFE_FEATURE_ID.test(featureId ?? "")) {
    fail("CONTINUITY-REPAIR-OPERATOR-AUTHORITY-INVALID", "operator-confirmed feature id is invalid");
  }
  if (!new Set(["de", "en"]).has(language)) {
    fail("CONTINUITY-REPAIR-OPERATOR-AUTHORITY-INVALID", "operator-confirmed human-facing language must be de or en");
  }
  for (const [value, label] of [[planPath, "plan"], [prdPath, "PRD"], [specPath, "specification"]]) {
    safeRelativePath(value, `operator-confirmed ${label}`);
  }
  if (planPath !== prdPath) {
    fail("CONTINUITY-REPAIR-OPERATOR-AUTHORITY-INVALID", "operator-confirmed plan path must be exactly the PRD path");
  }
  if (planPath === specPath) {
    fail("CONTINUITY-REPAIR-OPERATOR-AUTHORITY-INVALID", "operator-confirmed plan is the specification, but the approval subject is the PRD");
  }
  return { featureId, planPath, specPath, language };
}

/**
 * The third repair case: `pipeline-state.json` itself is absent (never the two
 * cases above, which both require a PRESENT, merely-inconsistent state), while
 * the project's configured handover is real -- the exact shape of a mature
 * project mid-migration to V4, or one whose state file was lost outside this
 * tool's own transactions. Nothing here is inferred from repository content:
 * every one of featureId/planPath/prdPath/specPath/language is the operator's
 * own claim, captured by the caller through the `collect-input` ask this
 * function's caller (`planOnboardingContinuityRepair`) surfaces when
 * `operatorAuthority` is not yet supplied. Once supplied, the claim is
 * independently checked -- shape here, existence and digest binding via
 * `repairArtifact()`, exactly as `establishedContinuity()` checks its own
 * PO-gate-authority claim -- and finally reproved by the same sanctioned
 * readback every other repair case above already runs itself through, via the
 * closing `validateContinuityState`/`projectReadContinuityStatus` pair, before
 * this proposal is ever returned as a `status: "ready"` plan.
 */
function operatorConfirmedContinuity(observed, operatorAuthority) {
  const input = validateOperatorContinuityAuthority(operatorAuthority);
  const prd = repairArtifact(observed.root, input.planPath, "operator-confirmed PRD");
  const spec = repairArtifact(observed.root, input.specPath, "operator-confirmed specification");
  const continuity = {
    schema: "pipeline.continuity.v0",
    featureId: input.featureId,
    revision: 0,
    runtime: {
      humanFacingLanguage: input.language,
      activeDuty: "Coordinator",
      sessionCleanup: null,
    },
    authority: {
      sealed: false,
      prd: { path: prd.path },
      spec: { path: spec.path },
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
    resume: {
      mode: "immediate",
      sourceRevision: 0,
      reasonCode: "active-turn",
    },
    recovery: null,
    decisionTxn: null,
    capacity: {
      concurrencyLimit: 4,
      reservedCriticSlots: 1,
      reservedRecoverySlots: 1,
      fallbackPolicy: "defer",
    },
  };
  if (!validateContinuityState(continuity, input.featureId).ok) {
    fail("CONTINUITY-REPAIR-UNSUPPORTED", "operator-confirmed continuity adoption is invalid");
  }
  // Deliberately re-enters the design phase rather than claiming an existing
  // PO-approval this operator input never evidenced: `establishedContinuity()`
  // requires a `planApproval.poGateAuthority` record already present in the
  // (present) state it repairs, which by construction cannot exist here --
  // `pipeline-state.json` itself is absent. Asserting `planApproved: true`
  // without that evidence would be exactly the fabrication this repair case is
  // forbidden from committing, so the synthesized state mirrors a fresh
  // kickoff's own resting point (`phase: "design"`, `planApproved: false`)
  // instead, and leaves re-approval to submit-plan/approve-plan.
  const state = {
    schema: "pipeline.state.v0",
    activeFeature: {
      id: input.featureId,
      planPath: input.planPath,
      phase: "design",
    },
    planApproved: false,
    continuity,
  };
  const readback = projectReadContinuityStatus({ status: "ok", state });
  if (readback.code !== "CS-STATUS-ACTIVE" || readback.continuity.status !== "valid") {
    fail("CONTINUITY-REPAIR-UNSUPPORTED", "operator-confirmed state does not pass sanctioned readback");
  }
  return {
    reason: "adopt-operator-confirmed-authority",
    state,
    authority: { prd, spec },
  };
}

/**
 * Late binding: the digests `continuity.authority` binds, read through the shared seal reader. `{}` for a draft or an authority
 * without a valid shape, so a comparison against a digest is false -- a draft never matches a sealed bind, a replay or a history
 * entry, and the callers refuse or report "no candidate" exactly as for any other mismatch.
 */
export function boundAuthorityDigests(continuity) {
  const seal = readAuthoritySeal(continuity?.authority);
  return seal.status === "sealed" ? seal.digests : {};
}

/**
 * Late binding, the bind at the end of onboarding (build step 5). A package in the EL-19 scope (every profile but `mini`, the one
 * shared predicate) leaves the promotion as the UNSEALED DRAFT -- `sealed: false`, the paths and no digest -- because the PRD and the
 * Spec stay editable until the plan approval seals them. Every other package keeps today's bind of the digests, byte for byte.
 * The digests of the promotion time stay in the promotion plan and in the private history as provenance.
 */
export function promotionAuthority(profile, authority) {
  if (!inSealScope(profile)) return { prd: authority.prd, spec: authority.spec, result: null };
  return { sealed: false, prd: { path: authority.prd.path }, spec: { path: authority.spec.path }, result: null };
}

/**
 * Does the continuity authority of a promoted state bind `sha256` for `role`? For a package outside the scope the state binds the
 * digest itself. For a package in the scope the state must be the draft of exactly this path (the digest is held by the plan and
 * the history, not by the state); a sealed shape never matches a draft promotion, and a draft never matches a digest promotion.
 */
export function promotionBinds(continuity, profile, role, path, sha256) {
  const seal = readAuthoritySeal(continuity?.authority);
  if (inSealScope(profile)) return seal.status === "draft" && seal.paths[role] === path;
  return seal.status === "sealed" && seal.digests[role] === sha256;
}

function normalizedContinuity(state, observed) {
  const current = state.continuity;
  if (!isObject(current)
    || current.resume?.mode !== "resume-on-next-turn"
    || current.resume?.reasonCode !== "active-turn") {
    fail("CONTINUITY-REPAIR-UNSUPPORTED", "damaged continuity has no bounded normalization");
  }
  const next = structuredClone(state);
  next.continuity.resume.mode = "immediate";
  if (!validateContinuityState(next.continuity, next.activeFeature?.id).ok) {
    fail("CONTINUITY-REPAIR-UNSUPPORTED", "damaged continuity has additional invalid fields");
  }
  // A repair that compares the observed bytes to the bound digests has nothing to compare for a draft: refuse, with the exits.
  const sealed = requireSealedAuthority(next.continuity.authority);
  if (!sealed.ok) {
    fail("CONTINUITY-REPAIR-UNSUPPORTED", `${sealed.reason} (typed exits: ${sealed.exits.join(", ")})`);
  }
  const prd = repairArtifact(observed.root, next.continuity.authority.prd.path, "continuity PRD");
  const spec = repairArtifact(observed.root, next.continuity.authority.spec.path, "continuity specification");
  if (prd.sha256 !== sealed.digests.prd
    || spec.sha256 !== sealed.digests.spec) {
    fail("CONTINUITY-REPAIR-UNSUPPORTED", "continuity authority bytes do not match state");
  }
  if (observed.historyObservation.status !== "present") {
    fail("CONTINUITY-REPAIR-UNSUPPORTED", "kickoff continuity history is absent");
  }
  return {
    reason: "normalize-active-resume",
    state: next,
    authority: { prd, spec },
  };
}

function repairedSharedCloseEvidenceState(state, observed, diagnosis) {
  if (diagnosis?.status !== "repairable"
    || diagnosis.code !== "CONTINUITY-SHARED-CLOSE-EVIDENCE-PATH") {
    fail("CONTINUITY-REPAIR-DIAGNOSIS-INVALID", "shared close-evidence diagnosis is not repairable");
  }
  const matching = diagnosis.claimants.filter((claimant) => claimant.status === "matching");
  const mismatching = diagnosis.claimants.filter((claimant) => claimant.status === "mismatching");
  if (matching.length !== 1 || mismatching.length < 1) {
    fail("CONTINUITY-REPAIR-CLAIMANT-AMBIGUOUS", "shared close-evidence claimant set is ambiguous");
  }
  const next = structuredClone(state);
  const mismatchingPointers = new Set(mismatching.map((claimant) => claimant.jsonPointer));
  for (let index = 0; index < next.closedFeatures.length; index += 1) {
    if (mismatchingPointers.has(`/closedFeatures/${index}/continuityClose/closeEvidence`)) {
      delete next.closedFeatures[index].continuityClose;
    }
  }
  const record = {
    schema: STATE_REPAIR_RECORD_SCHEMA,
    reason: "shared-close-evidence-path",
    // Planning and applying must recompute byte-identically without accepting
    // an unbound clock value. The damaged State's own canonical timestamp is
    // therefore the provenance timestamp carried into this immutable record;
    // it is deliberately not represented as the repair's wall-clock time.
    sourceUpdatedAt: state.updatedAt,
    planSha256: "0".repeat(64),
    stateBeforeSha256: observed.stateObservation.sha256,
    evidence: {
      artifactKind: "closeEvidence",
      path: diagnosis.path,
      observedSha256: diagnosis.observedSha256,
    },
    preservedClaimant: {
      featureId: matching[0].featureId,
      jsonPointer: matching[0].jsonPointer,
      expectedSha256: matching[0].expectedSha256,
    },
    quarantinedAssertions: mismatching.map((claimant) => ({
      featureId: claimant.featureId,
      jsonPointer: claimant.jsonPointer,
      formerAssertion: structuredClone(state.closedFeatures.find((entry) => entry.id === claimant.featureId)?.continuityClose),
    })),
    affectedFeatureIds: [matching[0].featureId, ...mismatching.map((claimant) => claimant.featureId)],
  };
  next.stateRepairs = [...(next.stateRepairs ?? []), record];
  if (!validStateRepairRecords(next)) {
    fail("CONTINUITY-REPAIR-AUDIT-CONFLICT", "proposed continuity repair conflicts with recorded claimant bindings");
  }
  return {
    reason: "repair-shared-close-evidence-path",
    state: next,
    authority: null,
    diagnosis,
  };
}

function repairedPostClosePushAuditDrift(state, diagnosis) {
  if (diagnosis?.status !== "repairable" || diagnosis.code !== POST_CLOSE_AUDIT_DRIFT_CODE
    || state.updatedAt !== diagnosis.observedUpdatedAt) {
    fail("CONTINUITY-REPAIR-DIAGNOSIS-INVALID", "post-close audit drift diagnosis is not repairable");
  }
  // Only `updatedAt` changes: the push approval / challenge records are the audit
  // trail being preserved, so they are carried over byte-equal.
  const next = structuredClone(state);
  next.updatedAt = diagnosis.lifecycle.timestamp;
  return {
    reason: "repair-post-close-audit-timestamp-drift",
    state: next,
    authority: null,
    diagnosis,
  };
}

function continuityRepairBinding(plan) {
  const binding = {
    schema: plan.schema,
    root: plan.root,
    repositoryCapability: plan.repositoryCapability,
    reason: plan.reason,
    calibration: plan.calibration,
    handover: plan.handover,
    history: plan.history,
    authority: plan.authority,
    target: plan.target,
    ...(plan.diagnosis === undefined ? {} : { diagnosis: plan.diagnosis }),
  };
  if (plan.reason === "repair-shared-close-evidence-path") {
    binding.target = structuredClone(plan.target);
    const records = binding.target.value.stateRepairs;
    records.at(-1).planSha256 = "0".repeat(64);
    binding.target.afterSha256 = sha256(expectedStateBytes(binding.target.value));
  }
  return binding;
}

/**
 * Plan five bounded repairs:
 * - restore the lifecycle `updatedAt` of an inactive State a pre-9ed1a2800 `approve-push`
 *   left drifted to a push-audit timestamp (the State itself must prove the drift);
 * - quarantine mismatching assertions on one shared close-evidence path;
 * - normalize the invalid resume-on-next-turn/active-turn pair;
 * - add continuity to an established pre-continuity state carrying PO authority; or
 * - adopt operator-confirmed authority for a mature project whose
 *   `pipeline-state.json` is absent while its configured handover is real. This
 *   third case is never resolved automatically: absent `operatorAuthority` yields
 *   `status: "operator-authority-required"` instead of a plan, so the caller can
 *   surface a `collect-input` ask rather than the flat "unsupported" dead end
 *   every other unrepairable shape still returns.
 *
 * Arbitrary malformed state, authority drift, and missing kickoff history are
 * never re-signed by this compatibility path.
 */
export function planOnboardingContinuityRepair({
  rootDir,
  repositoryCapability = "local",
  spawn = defaultGitSpawn,
  operatorAuthority = null,
} = {}) {
  let observed;
  try {
    observed = observeDetailed({ rootDir, repositoryCapability, spawn });
    if (observed.continuity.status !== "damaged" || observed.handoverObservation?.status !== "present") {
      return {
        schema: CONTINUITY_REPAIR_PLAN_SCHEMA,
        status: "unsupported",
        ...(observed.error?.code === undefined ? {} : { code: observed.error.code }),
      };
    }
    let proposed;
    if (observed.stateObservation?.status === "absent") {
      if (operatorAuthority === null) {
        return { schema: CONTINUITY_REPAIR_PLAN_SCHEMA, status: "operator-authority-required" };
      }
      proposed = operatorConfirmedContinuity(observed, operatorAuthority);
    } else if (observed.stateObservation?.status !== "present") {
      return { schema: CONTINUITY_REPAIR_PLAN_SCHEMA, status: "unsupported" };
    } else if (!validStateRepairRecords(observed.state)) {
      return {
        schema: CONTINUITY_REPAIR_PLAN_SCHEMA,
        status: "unsupported",
        code: "CONTINUITY-REPAIR-UNRELATED-STATE-INVALID",
        diagnosis: observed.continuity.diagnosis,
      };
    } else if (observed.continuity.diagnosis?.status === "repairable"
      && observed.continuity.diagnosis.code === POST_CLOSE_AUDIT_DRIFT_CODE) {
      proposed = repairedPostClosePushAuditDrift(observed.state, observed.continuity.diagnosis);
    } else if (observed.continuity.diagnosis?.status === "repairable") {
      proposed = repairedSharedCloseEvidenceState(observed.state, observed, observed.continuity.diagnosis);
    } else if (observed.projected?.code === "CS-STATUS-CONTINUITY-INVALID") {
      proposed = normalizedContinuity(observed.state, observed);
    } else if (observed.projected?.code === "CS-STATUS-ACTIVE-NO-CONTINUITY"
      && observed.historyObservation.status === "absent") {
      proposed = establishedContinuity(observed.state, observed);
    } else {
      return {
        schema: CONTINUITY_REPAIR_PLAN_SCHEMA,
        status: "unsupported",
        ...(observed.continuity.diagnosis?.code === undefined ? {} : {
          code: observed.continuity.diagnosis.code,
          diagnosis: observed.continuity.diagnosis,
        }),
      };
    }
    const stateBytes = expectedStateBytes(proposed.state);
    const binding = {
      schema: CONTINUITY_REPAIR_PLAN_SCHEMA,
      root: observed.root,
      repositoryCapability,
      reason: proposed.reason,
      calibration: {
        path: observed.calibrationRelativePath,
        sha256: observed.calibrationSha256,
      },
      handover: {
        path: observed.handoverPath,
        sha256: observed.handoverObservation.sha256,
      },
      history: {
        path: HISTORY_BASENAME,
        sha256: observed.historyObservation.sha256,
      },
      authority: proposed.authority,
      target: {
        path: observed.stateRelativePath,
        beforeSha256: observed.stateObservation.sha256,
        afterSha256: sha256(stateBytes),
        value: proposed.state,
      },
      ...(proposed.diagnosis === undefined ? {} : { diagnosis: proposed.diagnosis }),
    };
    const planSha256 = canonicalSha256(binding);
    if (proposed.reason === "repair-shared-close-evidence-path") {
      binding.target.value.stateRepairs.at(-1).planSha256 = planSha256;
      binding.target.afterSha256 = sha256(expectedStateBytes(binding.target.value));
    }
    return {
      ...binding,
      status: "ready",
      planSha256,
    };
  } catch (error) {
    if (error instanceof KickoffError) {
      return {
        schema: CONTINUITY_REPAIR_PLAN_SCHEMA,
        status: "unsupported",
        code: error.code,
      };
    }
    throw error;
  }
}

/**
 * Apply one state-only continuity repair under the existing State writer lock.
 * Kickoff history is an immutable precondition and is never rewritten here.
 */
export function applyOnboardingContinuityRepair({
  rootDir,
  repositoryCapability = "local",
  expectedPlanSha256,
  activate = false,
  operatorAuthority = null,
  deps = {},
} = {}) {
  if (activate !== true) {
    fail("CONTINUITY-REPAIR-ACTIVATION-REQUIRED", "continuity repair requires explicit activation");
  }
  const spawn = deps.spawn ?? defaultGitSpawn;
  const plan = planOnboardingContinuityRepair({ rootDir, repositoryCapability, spawn, operatorAuthority });
  if (plan.status !== "ready"
    || !SHA256_RE.test(expectedPlanSha256 ?? "")
    || plan.planSha256 !== expectedPlanSha256
    || canonicalSha256(continuityRepairBinding(plan)) !== expectedPlanSha256) {
    fail("CONTINUITY-REPAIR-PLAN-DIGEST", "continuity repair plan digest does not match");
  }
  const statePath = absoluteProjectPath(plan.root, plan.target.path, "Pipeline machine state");
  const token = `continuity-repair-${plan.planSha256.slice(0, 32)}`;
  const lock = acquireLock(
    `${statePath}.lock`,
    "pipeline.continuity-lock.v0",
    token,
    {
      nowMs: deps.nowMs ?? Date.now,
      lockStaleMs: deps.lockStaleMs ?? 30_000,
    },
  );
  let temporaryRecord;
  let committed = false;
  try {
    if (typeof deps.beforeCasRecheck === "function") deps.beforeCasRecheck(plan);
    const current = planOnboardingContinuityRepair({ rootDir, repositoryCapability, spawn, operatorAuthority });
    if (current.status !== "ready" || current.planSha256 !== plan.planSha256) {
      fail("CONTINUITY-REPAIR-CAS-DRIFT", "continuity repair preimage changed");
    }
    const suffixSource = (deps.randomUUID ?? randomUUID)();
    if (typeof suffixSource !== "string" || !/^[a-f0-9-]{32,64}$/iu.test(suffixSource)) {
      fail("CONTINUITY-REPAIR-RANDOM-UNAVAILABLE", "continuity repair temporary-name source is invalid");
    }
    const temporary = join(
      dirname(statePath),
      `.${basename(statePath)}.continuity-repair-${suffixSource.replaceAll("-", "")}.tmp`,
    );
    const stateBytes = expectedStateBytes(plan.target.value);
    temporaryRecord = writeExclusiveSynced(temporary, stateBytes, 0o600);
    if (typeof deps.beforeStateReplace === "function") deps.beforeStateReplace(plan);
    // Recheck the complete binding after temporary-file preparation, including
    // evidence and physical path safety. A State-only hash would miss evidence
    // drift between the first CAS check and the replacement.
    const beforeReplace = planOnboardingContinuityRepair({ rootDir, repositoryCapability, spawn, operatorAuthority });
    if (beforeReplace.status !== "ready" || beforeReplace.planSha256 !== plan.planSha256) {
      fail("CONTINUITY-REPAIR-CAS-DRIFT", "continuity repair preimage changed before replacement");
    }
    renameSync(temporary, statePath);
    temporaryRecord = null;
    committed = true;
    fsyncDirectory(dirname(statePath));
    if (typeof deps.beforeReadback === "function") deps.beforeReadback(plan);
    const continuity = classifyOnboardingContinuity({
      rootDir: plan.root,
      repositoryCapability,
      spawn,
    });
    if (continuity.status !== "valid"
      || continuity.stateSha256 !== plan.target.afterSha256
      || continuity.handoverSha256 !== plan.handover.sha256
      || continuity.historySha256 !== plan.history.sha256) {
      fail("CONTINUITY-REPAIR-READBACK-INVALID", "continuity repair readback is invalid", {
        committed: true,
      });
    }
    return {
      schema: CONTINUITY_REPAIR_APPLY_SCHEMA,
      status: "applied",
      root: plan.root,
      reason: plan.reason,
      planSha256: plan.planSha256,
      continuity,
    };
  } catch (error) {
    if (!committed && temporaryRecord) {
      try { unlinkOwned(temporaryRecord); } catch {}
    }
    if (error instanceof KickoffError) {
      fail(error.code, error.message, { committed: committed || error.committed });
    }
    fail("CONTINUITY-REPAIR-WRITE-FAILED", "continuity repair failed", { committed });
  } finally {
    releaseLock(lock);
  }
}

export const continuityAuthorityOperations = new WeakMap();

export const continuityAuthorityExecutions = new WeakMap();

export function continuityAuthorityFact(path, namespaceId, semantic) {
  const before = lstatSync(path);
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1
      || before.size > 1048576 || (typeof process.getuid === 'function' && before.uid !== process.getuid()))
    fail('SDC-AUTHORITY-UNAVAILABLE','continuity source file unsafe');
  const fd = openSync(path,constants.O_RDONLY | constants.O_NOFOLLOW);
  let bytes;
  try {
    const opened = fstatSync(fd); bytes = readFileSync(fd);
    if (opened.dev !== before.dev || opened.ino !== before.ino || opened.mode !== before.mode)
      fail('SDC-AUTHORITY-CAS','continuity source replaced');
  } finally { closeSync(fd); }
  const after = lstatSync(path);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  if (before.dev !== after.dev || before.ino !== after.ino || before.mode !== after.mode
      || bytes.length !== after.size || sha256 !== createHash('sha256').update(readFileSync(path)).digest('hex'))
    fail('SDC-AUTHORITY-CAS','continuity source changed');
  return Object.freeze({namespaceId,pathSha256:canonicalSha256(path),sha256,size:bytes.length,
    identity:Object.freeze({dev:String(after.dev),ino:String(after.ino),mode:after.mode,nlink:1}),
    semanticSha256:canonicalSha256(semantic)});
}

export function continuityAuthorityPrivateRef(repository,path) {
  const rel = relative(repository.commonDir,path).split(sep).join('/');
  if (!rel.startsWith('agent-pipeline/') || rel.split('/').some(p=>!p || p==='.' || p==='..'))
    fail('SDC-PRIVATE-PATH','continuity reference outside common directory');
  const bytes = assertPrivateCleanupFile(path,'continuity authority source');
  return Object.freeze({path:`.git/${rel}`,sha256:createHash('sha256').update(bytes).digest('hex'),size:bytes.length});
}

// K80: recovery-plan hashes that the current receipt/marker and the rotated archives themselves carry. A rotated receipt is named
// by its own byte digest (orphan), by its own `recoveryPlanSha256` (coordinator receipt), or by a hash over one of these plan
// hashes and its byte digest (quarantined / conflicting archives, `quarantineClosedPrivateCleanupReleaseReceipt` and the
// `privateReceiptRecoverySha256` rotation of `recordClosedOnboardingSessionCleanupRelease`).
export function continuityAuthorityAttestedPlans(paths, names) {
  const plans = new Set();
  for (const name of names) {
    if (name !== basename(paths.releaseReceipt) && !/^session-cleanup-release-receipt\.[a-f0-9]{64}\.json$/.test(name)) continue;
    try { const plan = JSON.parse(assertPrivateCleanupFile(join(paths.directory,name),'continuity namespace entry').toString('utf8'))?.recoveryPlanSha256; if (SHA256_RE.test(plan ?? '')) plans.add(plan); }
    catch { /* an unreadable entry is refused by the admission loop with its own typed code */ }
  }
  return plans;
}

export function continuityAuthorityCurrent(data,requesterHandle) {
  const terminal=continuityRetiredOwnerScope.getStore();
  if(terminal){
    if(terminal.operation.data!==data||terminal.operation.requesterHandle!==requesterHandle)
      fail('SDC-AUTHORITY-CAS','foreign continuity terminal requester');
    return continuityReadRetiredOwner(terminal.operation);
  }
  const context = readSourceOwnedAuthorityContext({repository:data.repository});
  if (context.status !== 'bound' || context.requesterHandle !== requesterHandle)
    fail('SDC-AUTHORITY-UNAVAILABLE','continuity current requester unavailable');
  const read = createSignedCleanupRequesterObserver({repository:data.repository,requesterHandle});
  const actual = read({repository:data.repository});
  if (actual.status !== 'bound') fail('SDC-AUTHORITY-UNAVAILABLE','continuity requester readback unavailable');
  return actual.requester;
}

export function continuityAuthorityOperation(data,handle) {
  const operation = continuityAuthorityOperations.get(handle);
  if (!operation || operation.data !== data) fail('SDC-AUTHORITY-CAS','unowned continuity operation');
  return operation;
}

export function continuityAuthorityCheckJournals(operation) {
  for (const expected of operation.journalRefs) {
    const path = join(operation.data.repository.commonDir,expected.path.slice(5));
    if (!continuityAuthorityEqual(expected,continuityAuthorityPrivateRef(operation.data.repository,path)))
      fail('SDC-AUTHORITY-CAS','continuity immutable journal changed');
  }
}

export function continuityAuthorityInternalWriter(request,entry) {
  const active=continuityAuthorityWriterContext.getStore();
  if(!active)return null;
  const operation=active.operation;
  if(active.entry!==entry||operation.legacy||!operation.operationHandle
      ||continuityAuthorityOperations.get(operation.operationHandle)!==operation
      ||resolve(request.rootDir)!==operation.data.repository.primaryRoot
      ||!continuityAuthorityEqual(request.sessionCleanup,{sessionId:operation.association.target.sessionId,
        descriptorSha256:operation.association.target.descriptorSha256}))
    fail('SDC-AUTHORITY-CAS','continuity source writer context mismatch');
  continuityAuthorityCurrent(operation.data,operation.requesterHandle);
  return active;
}

export const continuityAuthorityPortCache = new Map();

const continuitySharedStateEntries = new Set([
  'state.reopen-design','state.seal-plan-approval','state.set-gate-estimate',
  'state.revoke-plan','state.set-phase-no-calibration',
]);

// The two State writes that advance the continuity revision by exactly one (C30F-G1B, AC-108): their writers pass
// allowContinuityAdvance and move continuity.revision to revision + 1, null continuity.nativeContinuation and rewrite
// continuity.resume (plan-spec-state-v2.mjs cancelSubmittedPlan / cancelMixedPlanState). They are admitted, but the
// verification (continuityVerifySharedStateWrite) accepts exactly that advance for them and nothing else; the entries above
// keep the exact identity equality.
export const continuityAdvancingStateEntries = new Set(['state.cancel-submitted-plan','state.cancel-mixed-plan-state']);

// The entries that stay refused on purpose (C30F-G1, AC-108), read from the code, not reproduced:
//  - state.set-feature: replaces the whole continuity object.
//  - state.set-phase-with-calibration: also writes the calibration companion through the afterValidation route, whose
//    effects this observation does not model.
// The reason names the repair this module prints for an owning execution. The text stays inside the 240 characters
// describeStateAuthorityRefusal prints; the entry list is not repeated (seven admitted names do not fit).
// Returns null for an admitted entry, otherwise the typed reason. Exported: the two refused entries cannot be driven through the
// CLI (set-feature refuses on an active continuity before its writer, set-phase with a calibration refuses on the calibration tiers).
export function continuityStateEntryRefusalReason(entry) {
  return continuitySharedStateEntries.has(entry) || continuityAdvancingStateEntries.has(entry) ? null
    : `${entry} is not admitted; nothing written. Repair: node <plugin-root>/scripts/session-cleanup.mjs plan-recovery --repo <root>`;
}

// A companion request is routed only from the actual I03 constructor's owning
// operation. A context object supplied by a caller never enters this WeakMap.
export const continuityCompanionContexts = new WeakMap();

export const continuityCompanionContextScope = new AsyncLocalStorage();

export const continuityCompanionStateWriterLockWitnesses = new WeakMap();

// Only the authentic synchronous member-ref refresh may populate this map.
// The actual context key never leaves its owning Source and is cleared finally.
export const continuityCompanionRefRefreshObservations = new WeakMap();

export const CONTINUITY_COMPANION_ENTRIES = new Set([
  'discard-feature','set-feature','continuity-init','submit-plan','present-plan',
  'afk-project',
  'approve-plan','materialize-architecture','continuity-result-bootstrap-plan',
  'continuity-result-bootstrap-apply','continuity-result-rebind-plan',
  'continuity-result-rebind-apply','continuity-result-retire-plan','continuity-result-retire-apply',
  'continuity-result-close-plan','continuity-result-close-apply',
  'close-feature',
]);

export function continuityCompanionCurrent(value,{repository,entry},refreshObservation=null) {
  if (!value || value.entry !== entry || !CONTINUITY_COMPANION_ENTRIES.has(entry)
      || !continuityAuthorityEqual(value.operation.data.repository,repository)
      || continuityCompanionContextScope.getStore() !== value.contextHandle)
    fail('SDC-AUTHORITY-UNAVAILABLE','unowned continuity companion context');
  const operation=continuityAuthorityOperation(value.operation.data,value.operation.operationHandle);
  if (operation !== value.operation || operation.phase !== 'armed'
      || continuityAuthorityExecutions.get(value.executionHandle)?.operation !== operation
      || operation.executionHandle !== value.executionHandle
      || !continuityAuthorityEqual(operation.expectedMemberRef,value.expectedMemberRef))
    fail('SDC-AUTHORITY-CAS','continuity companion original owner changed');
  continuityAuthorityCurrent(operation.data,operation.requesterHandle);
  continuityAuthorityCheckJournals(operation);
  let physicalMemberRef=value.expectedMemberRef;
  if (refreshObservation !== null) {
    const owned=continuityCompanionWitnesses.get(refreshObservation.witness);
    const lockWitness=continuityCompanionStateWriterLockWitnesses.get(value.contextHandle);
    if (continuityCompanionRefRefreshObservations.get(value.contextHandle)!==refreshObservation
        || !owned || owned.stage!=='refreshing' || owned.value!==value
        || owned.data!==operation.data || owned.data!==refreshObservation.data
        || owned.port!==refreshObservation.port || owned.handle!==refreshObservation.handle
        || owned.boundary!==refreshObservation.boundary || owned.contextHandle!==value.contextHandle
        || refreshObservation.contextHandle!==value.contextHandle || refreshObservation.value!==value
        || refreshObservation.operation!==operation || operation.companionExecuting!==true
        || entry!=='approve-plan' || !lockWitness || lockWitness.contextHandle!==value.contextHandle
        || lockWitness.boundary!==owned.boundary || !continuityAuthorityEqual(lockWitness.repository,repository)
        || !continuityAuthorityEqual(refreshObservation.previousMemberRef,value.expectedMemberRef)
        || !continuityAuthorityEqual(refreshObservation.previousMemberRef,operation.expectedMemberRef)
        || refreshObservation.memberRef.path!==refreshObservation.previousMemberRef.path)
      fail('SDC-AUTHORITY-CAS','unowned continuity member refresh observation');
    physicalMemberRef=refreshObservation.memberRef;
  }
  const path=join(repository.commonDir,physicalMemberRef.path.slice(5));
  if (!continuityAuthorityEqual(physicalMemberRef,continuityAuthorityPrivateRef(repository,path)))
    fail('SDC-AUTHORITY-CAS','continuity companion original member changed');
  const member=JSON.parse(assertPrivateCleanupFile(path,'continuity companion member'));
  if (member.producerId !== 'onboarding-continuity' || member.phase !== operation.phase
      || member.bindingSha256 !== operation.bindingSha256
      || !continuityAuthorityEqual(member.association,operation.association))
    fail('SDC-AUTHORITY-CAS','continuity companion member ownership changed');
  return value;
}

export function continuityAuthoritySameStateWriterLock(repository, observed, witness) {
  const fact = inspectOwnedContinuityStateWriterLock({dir:repository.primaryRoot,lock:witness.lock});
  return fact !== null && fact.path === `${observed.path}.lock`
    && continuityAuthorityEqual(fact,witness.lockFact);
}

export function continuityAuthorityCurrentStateWriterLock(repository, observed) {
  const contextHandle = continuityCompanionContextScope.getStore();
  const value = contextHandle && continuityCompanionContexts.get(contextHandle);
  if (!value || value.entry !== 'approve-plan') return null;
  continuityCompanionCurrent(value,{repository,entry:'approve-plan'},
    continuityCompanionRefRefreshObservations.get(contextHandle)??null);
  if (value.operation.companionExecuting !== true) return null;
  const witness = continuityCompanionStateWriterLockWitnesses.get(contextHandle);
  if (!witness || witness.contextHandle !== contextHandle || !continuityAuthorityEqual(witness.repository,repository)) return null;
  if (!continuityAuthoritySameStateWriterLock(repository,observed,witness))
    fail('SDC-AUTHORITY-CAS','owned continuity State lock physical image changed');
  return witness;
}

export const continuityCompanionWitnesses=new WeakMap();

// Only the original controlled local preparation retains an invocation. No
// caller record or stale descriptor can create this private terminal join.
export const continuityRetainedOwnerInvocations = new WeakMap();

export const continuityRetiredOwnerScope = new AsyncLocalStorage();

export function continuityReadRetiredOwner(operation) {
  const scope=continuityRetiredOwnerScope.getStore();
  if(!scope||scope.operation!==operation
      ||!['close-feature','release-owned-transition','release'].includes(scope.entry))
    fail('SDC-AUTHORITY-UNAVAILABLE','continuity owning terminal scope required');
  const retained=continuityRetainedOwnerInvocations.get(operation);
  if(!retained)fail('SDC-AUTHORITY-UNAVAILABLE','continuity original local owner was not retained');
  const observed=inspectSourceOwnedRetiredOwnerTerminalContext({repository:operation.data.repository});
  if(observed.status!=='terminal-observed'||observed.requesterHandle!==operation.requesterHandle
      ||observed.currentInvocationHandle!==retained.currentInvocationHandle
      ||observed.runtimePort!==retained.runtimePort||observed.assurance!=='controlled-unit-method'
      ||!continuityAuthorityEqual(observed.sourceRef,retained.sourceRef)
      ||observed.invocationBindingSha256!==retained.invocationBindingSha256
      ||!continuityAuthorityEqual(observed.currentRequester,retained.currentRequester)
      ||!continuityAuthorityEqual(observed.closure.target,operation.association.target)
      ||observed.closure.assurance!=='physical-owner-retirement')
    fail('SDC-AUTHORITY-CAS','continuity retired original invocation changed');
  return observed.currentRequester;
}
