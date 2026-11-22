// SPDX-License-Identifier: SUL-1.0
// Guard module "onboarding-continuity-c34-6" (layer 5), split out of onboarding-continuity.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import { projectReadContinuityStatus } from "./continuity-status.mjs";
import { validateContinuityState } from "./continuity-state.mjs";
import { parseArchitectureDesign } from "./architecture-design.mjs";
import { readState as readSanctionedState } from "./continuity-status-core.mjs";
import { PRD_ACKNOWLEDGEMENT_MARKER, PRD_LANGUAGE_MARKER, TECHNICAL_SPEC_MARKER } from "./po-gate-authority.mjs";
import { KickoffError, SAFE_FEATURE_ID, SHA256_RE, authorityPaths, canonicalIsoTimestamp, canonicalJson, canonicalSha256, defaultGitSpawn, exactKeys, expectedStateBytes, fail, isObject, observeOptionalProjectFile, physicalRoot, readPhysicalFile, safeRelativePath, sha256 } from "./onboarding-continuity-support.mjs";
import { readPrivateCleanupBinding } from "./onboarding-continuity-session-cleanup-private.mjs";
import { DEFAULT_ONBOARDING_SCRIPT, HISTORY_BASENAME, KICKOFF_HISTORY_SCHEMA, KICKOFF_PLAN_SCHEMA, KICKOFF_PROMOTION_APPLY_SCHEMA, PLAN_KEYS, PROMOTION_DESIGN_INPUT_BASENAME, PROMOTION_FEATURE_ID_DOWNSTREAM, PROMOTION_PRD_BASENAME, PROMOTION_PROFILES, PROMOTION_SPEC_BASENAME, TARGET_KEYS, observeDetailed, validateHistory } from "./onboarding-continuity-c34-1.mjs";
import { boundAuthorityDigests, classifyOnboardingContinuity } from "./onboarding-continuity-c34-2.mjs";
import { validateKickoffLanguage } from "./onboarding-continuity-c34-4.mjs";
import { INTAKE_CHECKPOINT_BASENAME, INTAKE_CHECKPOINT_EVIDENCE_DIRNAME, expectedHistoryBytes, handoverContent, initialAuthorityPaths, initialPrdContent, initialSpecContent, inspectPublicHandoverDuty, kickoffLanguage, promotionHandoverContent, stripPublicPhaseMarkers, syncStateMdNextAction, validateKickoffGoal } from "./onboarding-continuity-c34-5.mjs";

/** Explicit agent action. The runtime's private projection never calls this. */
export function updatePublicHandoverDuty(dir, state) {
  const before = inspectPublicHandoverDuty(dir, state);
  if (before.status === "unavailable") return before;
  if (before.status === "current") return before;
  const sync = syncStateMdNextAction(dir, state, { apply: true, ownBlock: true });
  if (!sync.ok) return inspectPublicHandoverDuty(dir, state);
  const path = join(dir, before.path);
  let markdown;
  try { markdown = readFileSync(path, "utf8"); }
  catch { return inspectPublicHandoverDuty(dir, state); }
  const feature = state?.activeFeature;
  const marker = feature && typeof feature.id === "string" && typeof feature.phase === "string"
    ? `**Lifecycle phase:** feature \`${feature.id}\` · phase \`${feature.phase}\``
    : "**Lifecycle phase:** no active feature";
  const lines = stripPublicPhaseMarkers(markdown).split("\n");
  const heading = lines.findIndex(line => line.trim() === "## Next action");
  if (heading < 0) return inspectPublicHandoverDuty(dir, state);
  const insertion = lines[heading + 1] === "" ? heading + 2 : heading + 1;
  lines.splice(insertion, 0, marker, "");
  try { writeFileSync(path, lines.join("\n"), "utf8"); }
  catch { return inspectPublicHandoverDuty(dir, state); }
  return inspectPublicHandoverDuty(dir, state);
}

/**
 * Rebuild an applied promotion's handover target from its recorded transaction.
 *
 * The content is never stored in the history -- it is a pure function of the
 * promotion's own inputs, all of which the entry already names. Reconstructing it
 * and checking the digest is therefore a real verification, not a restatement: if
 * the rebuilt bytes do not hash to what the transaction recorded, the entry and
 * the content generator disagree and the replay must fail rather than hand back a
 * plan whose target does not describe what was written.
 */
export function replayHandoverTarget(entry, input, authority) {
  const content = promotionHandoverContent({
    featureId: input.featureId, prdPath: authority.prd.path, specPath: authority.spec.path,
    designInputPath: authority.designInput.path, profile: input.profile,
    hasKickoffPredecessor: entry.kind === "kickoff-promotion",
  });
  if (sha256(Buffer.from(content, "utf8")) !== entry.handover?.afterSha256) {
    fail("KICKOFF-PROMOTION-REPLAY", "promotion handover does not match the exact completed postimage");
  }
  return {
    path: entry.handover.path,
    beforeSha256: entry.handover.beforeSha256,
    afterSha256: entry.handover.afterSha256,
    content,
  };
}

export function initialContinuity({ featureId, prdPath, prdSha256, specPath, specSha256, language }) {
  return {
    schema: "pipeline.continuity.v0",
    featureId,
    revision: 0,
    runtime: {
      humanFacingLanguage: language,
      activeDuty: "Coordinator",
      sessionCleanup: null,
    },
    authority: {
      prd: { path: prdPath, sha256: prdSha256 },
      spec: { path: specPath, sha256: specSha256 },
      result: null,
    },
    queueHead: {
      packageId: "initial-planning",
      actionId: "review-goal",
      nextAction: "review",
      productRetryCount: 0,
      environmentRerouteCount: 0,
      dispatch: null,
    },
    blocker: null,
    acknowledgedFinal: null,
    resume: {
      mode: "resume-on-next-turn",
      sourceRevision: 0,
      reasonCode: "host-no-background-wakeup",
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
}

/**
 * The one construction site for a plan-bound apply action: every such action
 * re-invokes the onboarding-script CLI, verbatim, under whichever runner its
 * plan was produced for. `runner` is a required argument here, not a default,
 * so a caller that forgets to thread it through fails at construction time --
 * a hand-written argv literal copied for a new plan/apply pair cannot silently
 * inherit an omission the way `applyAction`/`promotionApplyAction` once did
 * (backlog: kickoff-apply-action-drops-the-runner-the-plan-was-made-for;
 * ADR-0051, ADR-0057 R1).
 */
function planBoundApplyAction(onboardingScript, commandArgv, optionArgv, runner, planSha256, schema, statuses = ["ready"]) {
  if (typeof runner !== "string" || runner.length === 0) {
    fail("APPLY-ACTION-RUNNER-REQUIRED", "a plan-bound apply action cannot be constructed without the runner its plan was produced under");
  }
  return {
    kind: "command",
    executable: "node",
    argv: [
      onboardingScript,
      ...commandArgv,
      ...optionArgv,
      "--runner",
      runner,
      "--plan-sha256",
      planSha256,
      "--activate",
    ],
    mutation: true,
    requiresConfirmation: true,
    expected: {
      schema,
      statuses,
    },
  };
}

export function applyAction(onboardingScript, root, goal, language, planSha256, runner) {
  return planBoundApplyAction(
    onboardingScript,
    ["kickoff", "apply"],
    ["--root", root, "--goal", goal, "--language", language],
    runner,
    planSha256,
    "pipeline.project-onboarding.v4",
  );
}

export function planBinding(plan) {
  return {
    schema: plan.schema,
    root: plan.root,
    repositoryCapability: plan.repositoryCapability,
    goal: plan.goal,
    goalSha256: plan.goalSha256,
    language: plan.language,
    calibration: plan.calibration,
    targets: plan.targets,
    transactionSha256: plan.transactionSha256,
    onboardingScript: plan.onboardingScript,
    // Part of the binding, not just the applyAction argv: two plans that
    // differ only in which runner they were produced for must not collide on
    // the same digest, or an apply reconstructed under a different runner
    // would validate against a plan it does not match (RUNNERNEUT-1).
    runner: plan.runner,
  };
}

export function validatePlan(plan) {
  const selectedAuthority = typeof plan?.root === "string"
    ? authorityPaths(plan.root)
    : { state: null, calibration: null };
  if (!exactKeys(plan, PLAN_KEYS)
    || plan.schema !== KICKOFF_PLAN_SCHEMA
    || !new Set(["local", "host-managed"]).has(plan.repositoryCapability)
    || !SHA256_RE.test(plan.goalSha256 ?? "")
    || !SHA256_RE.test(plan.transactionSha256 ?? "")
    || !SHA256_RE.test(plan.planSha256 ?? "")
    || !isAbsolute(plan.onboardingScript ?? "")
    || typeof plan.runner !== "string" || plan.runner.length === 0
    || validateKickoffGoal(plan.goal) !== plan.goal
    || sha256(Buffer.from(plan.goal, "utf8")) !== plan.goalSha256
    || !new Set(["de", "en"]).has(plan.language)
    || !exactKeys(plan.calibration, new Set(["path", "sha256"]))
    || plan.calibration.path !== selectedAuthority.calibration
    || !SHA256_RE.test(plan.calibration.sha256 ?? "")
    || !exactKeys(plan.targets, new Set(["state", "handover", "prd", "spec", "history"]))
    || !exactKeys(plan.targets.state, TARGET_KEYS.state)
    || !exactKeys(plan.targets.handover, TARGET_KEYS.handover)
    || !exactKeys(plan.targets.prd, TARGET_KEYS.prd)
    || !exactKeys(plan.targets.spec, TARGET_KEYS.spec)
    || !exactKeys(plan.targets.history, TARGET_KEYS.history)) {
    fail("KICKOFF-PLAN-INVALID", "kickoff plan is not closed and valid");
  }
  const root = physicalRoot(plan.root);
  if (root !== plan.root
    || plan.targets.state.path !== selectedAuthority.state
    || plan.targets.history.path !== HISTORY_BASENAME
    || plan.targets.state.beforeSha256 !== null
    || plan.targets.handover.beforeSha256 !== null
    || plan.targets.prd.beforeSha256 !== null
    || plan.targets.spec.beforeSha256 !== null
    || plan.targets.history.beforeSha256 !== null) {
    fail("KICKOFF-PLAN-INVALID", "kickoff plan targets or preimages are invalid");
  }
  safeRelativePath(plan.targets.handover.path, "configured handover");
  const state = plan.targets.state.value;
  if (!exactKeys(state, new Set(["schema", "activeFeature", "planApproved", "continuity"]))
    || state.schema !== "pipeline.state.v0"
    || !exactKeys(state.activeFeature, new Set(["id", "planPath", "phase"]))
    || state.activeFeature.id !== state.continuity?.featureId
    || state.activeFeature.planPath !== plan.targets.prd.path
    || state.activeFeature.phase !== "design"
    || state.planApproved !== false
    || state.continuity.authority.prd.path !== plan.targets.prd.path
    || boundAuthorityDigests(state.continuity).prd !== plan.targets.prd.afterSha256
    || state.continuity.authority.spec.path !== plan.targets.spec.path
    || boundAuthorityDigests(state.continuity).spec !== plan.targets.spec.afterSha256
    || state.continuity.authority.prd.path === plan.targets.handover.path
    || state.continuity.authority.spec.path === plan.targets.handover.path
    || !validateContinuityState(state.continuity, state.activeFeature.id).ok) {
    fail("KICKOFF-PLAN-INVALID", "proposed Pipeline state is invalid");
  }
  const canonicalPaths = initialAuthorityPaths(state.activeFeature.id);
  if (plan.targets.prd.path !== canonicalPaths.prd || plan.targets.spec.path !== canonicalPaths.spec) {
    fail("KICKOFF-PLAN-INVALID", "kickoff authority paths are not canonical");
  }
  const proposedReadback = projectReadContinuityStatus({ status: "ok", state });
  if (proposedReadback.code !== "CS-STATUS-ACTIVE" || proposedReadback.continuity.status !== "valid") {
    fail("KICKOFF-PLAN-INVALID", "proposed continuity does not pass sanctioned readback");
  }
  const stateBytes = expectedStateBytes(state);
  const handoverBytes = Buffer.from(plan.targets.handover.content, "utf8");
  const prdBytes = Buffer.from(plan.targets.prd.content, "utf8");
  const specBytes = Buffer.from(plan.targets.spec.content, "utf8");
  validateHistory(plan.targets.history.value);
  const historyBytes = expectedHistoryBytes(plan.targets.history.value);
  if (sha256(stateBytes) !== plan.targets.state.afterSha256
    || sha256(handoverBytes) !== plan.targets.handover.afterSha256
    || sha256(prdBytes) !== plan.targets.prd.afterSha256
    || sha256(specBytes) !== plan.targets.spec.afterSha256
    || sha256(historyBytes) !== plan.targets.history.afterSha256) {
    fail("KICKOFF-PLAN-INVALID", "kickoff postimage digest is invalid");
  }
  const transaction = {
    schema: "pipeline.codex-onboarding-kickoff-transaction.v1",
    root: plan.root,
    repositoryCapability: plan.repositoryCapability,
    goalSha256: plan.goalSha256,
    calibrationSha256: plan.calibration.sha256,
    prdSha256: plan.targets.prd.afterSha256,
    specSha256: plan.targets.spec.afterSha256,
    stateSha256: plan.targets.state.afterSha256,
    handoverSha256: plan.targets.handover.afterSha256,
  };
  if (canonicalSha256(transaction) !== plan.transactionSha256
    || plan.targets.history.value.transactions.length !== 1
    || canonicalJson(plan.targets.history.value.transactions[0]) !== canonicalJson({
      kind: "kickoff",
      transactionSha256: plan.transactionSha256,
      goalSha256: plan.goalSha256,
      calibrationSha256: plan.calibration.sha256,
      prdSha256: plan.targets.prd.afterSha256,
      specSha256: plan.targets.spec.afterSha256,
      stateSha256: plan.targets.state.afterSha256,
      handoverSha256: plan.targets.handover.afterSha256,
    })
    || canonicalSha256(planBinding(plan)) !== plan.planSha256) {
    fail("KICKOFF-PLAN-INVALID", "kickoff transaction binding is invalid");
  }
  const expectedKickoffApplyAction = applyAction(
    plan.onboardingScript, plan.root, plan.goal, plan.language, plan.planSha256, plan.runner,
  );
  if (canonicalJson(plan.applyAction) !== canonicalJson(expectedKickoffApplyAction)
    // `nextAction` is the same command object, published under the name the
    // generic guided driver reads (NVA-H-LASTBUILDERS) -- validated the same
    // way `applyAction` already is: a plan whose `nextAction` disagrees with
    // its own re-derived apply action is refused.
    || canonicalJson(plan.nextAction) !== canonicalJson(expectedKickoffApplyAction)) {
    fail("KICKOFF-PLAN-INVALID", "kickoff apply action is invalid");
  }
  return {
    stateBytes,
    handoverBytes,
    prdBytes,
    specBytes,
    historyBytes,
    proposedReadback,
  };
}

/**
 * Produce one deterministic plan. The observation and construction path has no
 * mkdir, lock, temporary file, or private-state write.
 */
function buildOnboardingKickoffPlan({
  rootDir,
  goal,
  language,
  runner = "codex",
  repositoryCapability = "local",
  onboardingScript = DEFAULT_ONBOARDING_SCRIPT,
  spawn = defaultGitSpawn,
  allowAppliedReplay = false,
} = {}) {
  const normalizedGoal = validateKickoffGoal(goal);
  if (!isAbsolute(onboardingScript)) fail("KICKOFF-PLAN-INVALID", "onboarding script must be absolute");
  const observed = observeDetailed({ rootDir, repositoryCapability, spawn });
  const selectedAuthority = authorityPaths(observed.root);
  const replay = allowAppliedReplay && observed.continuity.status === "valid";
  if (observed.continuity.status !== "absent-pristine" && !replay) {
    fail("KICKOFF-NOT-PRISTINE", "kickoff is permitted only for absent-pristine continuity");
  }
  const goalSha256 = sha256(Buffer.from(normalizedGoal, "utf8"));
  const featureId = `kickoff-${goalSha256.slice(0, 16)}`;
  const authority = initialAuthorityPaths(featureId);
  const authorityObservations = Object.fromEntries([
    ["prd", authority.prd, "initial PRD"],
    ["spec", authority.spec, "initial specification"],
  ].map(([key, path, label]) => [key, observeOptionalProjectFile(observed.root, path, label)]));
  if (!replay) {
    for (const [key, label] of [["prd", "initial PRD"], ["spec", "initial specification"]]) {
      if (authorityObservations[key].status !== "absent") {
      fail("KICKOFF-NOT-PRISTINE", `${label} target already exists`);
      }
    }
  }
  const resolvedLanguage = language === undefined
    ? kickoffLanguage(observed.root)
    : validateKickoffLanguage(language);
  const specContent = initialSpecContent(goalSha256, authority.prd);
  const specSha256 = sha256(Buffer.from(specContent, "utf8"));
  const prdContent = initialPrdContent(normalizedGoal, goalSha256, resolvedLanguage, specSha256);
  const prdSha256 = sha256(Buffer.from(prdContent, "utf8"));
  const content = handoverContent(
    normalizedGoal,
    featureId,
    authority.prd,
    authority.spec,
  );
  const handoverSha256 = sha256(Buffer.from(content, "utf8"));
  const continuity = initialContinuity({
    featureId,
    prdPath: authority.prd,
    prdSha256,
    specPath: authority.spec,
    specSha256,
    language: resolvedLanguage,
  });
  const state = {
    schema: "pipeline.state.v0",
    activeFeature: {
      id: featureId,
      planPath: authority.prd,
      phase: "design",
    },
    planApproved: false,
    continuity,
  };
  const valid = validateContinuityState(continuity, featureId);
  if (!valid.ok) fail("KICKOFF-PLAN-INVALID", `initial continuity was rejected (${valid.code})`);
  const stateSha256 = sha256(expectedStateBytes(state));
  const transaction = {
    schema: "pipeline.codex-onboarding-kickoff-transaction.v1",
    root: observed.root,
    repositoryCapability,
    goalSha256,
    calibrationSha256: observed.calibrationSha256,
    prdSha256,
    specSha256,
    stateSha256,
    handoverSha256,
  };
  const transactionSha256 = canonicalSha256(transaction);
  const history = {
    schema: KICKOFF_HISTORY_SCHEMA,
    transactions: [{
      kind: "kickoff",
      transactionSha256,
      goalSha256,
      calibrationSha256: observed.calibrationSha256,
      prdSha256,
      specSha256,
      stateSha256,
      handoverSha256,
    }],
  };
  const targets = {
    state: {
      path: selectedAuthority.state,
      beforeSha256: null,
      afterSha256: stateSha256,
      value: state,
    },
    handover: {
      path: observed.handoverPath,
      beforeSha256: null,
      afterSha256: handoverSha256,
      content,
    },
    prd: {
      path: authority.prd,
      beforeSha256: null,
      afterSha256: prdSha256,
      content: prdContent,
    },
    spec: {
      path: authority.spec,
      beforeSha256: null,
      afterSha256: specSha256,
      content: specContent,
    },
    history: {
      path: HISTORY_BASENAME,
      beforeSha256: null,
      afterSha256: sha256(expectedHistoryBytes(history)),
      value: history,
    },
  };
  const binding = {
    schema: KICKOFF_PLAN_SCHEMA,
    root: observed.root,
    repositoryCapability,
    goal: normalizedGoal,
    goalSha256,
    language: resolvedLanguage,
    calibration: {
      path: selectedAuthority.calibration,
      sha256: observed.calibrationSha256,
    },
    targets,
    transactionSha256,
    onboardingScript,
    runner,
  };
  const planSha256 = canonicalSha256(binding);
  const kickoffApplyAction = applyAction(
    onboardingScript, observed.root, normalizedGoal, resolvedLanguage, planSha256, runner,
  );
  const plan = {
    ...binding,
    planSha256,
    applyAction: kickoffApplyAction,
    nextAction: kickoffApplyAction,
  };
  validatePlan(plan);
  if (replay) {
    const current = {
      state: observed.stateObservation,
      handover: observed.handoverObservation,
      prd: authorityObservations.prd,
      spec: authorityObservations.spec,
      history: observed.historyObservation,
    };
    if (Object.entries(current).some(([key, observation]) => (
      observation?.status !== "present" || observation.sha256 !== plan.targets[key].afterSha256
    ))) {
      fail("KICKOFF-CAS-DRIFT", "completed kickoff does not match the reconstructed goal-bound plan");
    }
  }
  return plan;
}

export function planOnboardingKickoff(options = {}) {
  return buildOnboardingKickoffPlan(options);
}

/**
 * Reconstruct the same closed goal-bound plan for public apply. Exact completed
 * postimages are accepted solely to make a digest-identical apply replayable.
 */
export function reconstructOnboardingKickoffPlan(options = {}) {
  return buildOnboardingKickoffPlan({ ...options, allowAppliedReplay: true });
}

// `coordinatorSourced`: the bootstrap-bind-apply CLI subcommand (Wave 4 onboarding
// coordinator step 5, design SSa.5 point 5) is a single flat argv token, mirroring
// intake-generate-apply, not the compound `kickoff promote apply` form -- and it
// takes NO --profile/--id/--*-path flags, because those are all derived from the
// intake checkpoint (deriveIntakeFeatureId, INTAKE_STAGING_DIRNAME) rather than
// caller-supplied. It calls applyOnboardingKickoffPromotion() directly (bypassing
// the v4Inspection wrapper), so its expected output shape is this module's own
// KICKOFF_PROMOTION_APPLY_SCHEMA, not "pipeline.project-onboarding.v4".
export function promotionApplyAction(onboardingScript, root, profile, featureId, planPath, prdPath, specPath, designInputPath, planSha256, runner, coordinatorSourced = false) {
  if (coordinatorSourced) {
    return planBoundApplyAction(
      onboardingScript,
      ["bootstrap-bind-apply"],
      ["--root", root],
      runner,
      planSha256,
      KICKOFF_PROMOTION_APPLY_SCHEMA,
      ["applied"],
    );
  }
  return planBoundApplyAction(
    onboardingScript,
    ["kickoff", "promote", "apply"],
    [
      "--root", root, "--profile", profile, "--id", featureId, "--plan-path", planPath,
      "--prd-path", prdPath, "--spec-path", specPath, "--design-input-path", designInputPath,
    ],
    runner,
    planSha256,
    "pipeline.project-onboarding.v4",
  );
}

export function promotionBinding(plan) {
  return {
    schema: plan.schema,
    root: plan.root,
    repositoryCapability: plan.repositoryCapability,
    profile: plan.profile,
    feature: plan.feature,
    authority: plan.authority,
    kickoff: plan.kickoff,
    targets: plan.targets,
    transactionSha256: plan.transactionSha256,
    onboardingScript: plan.onboardingScript,
    // See planBinding's identical comment: a promotion plan and its apply must
    // not validate under a runner they were not produced for.
    runner: plan.runner,
  };
}

export function recognisedKickoff(observed, spawn = defaultGitSpawn) {
  const state = observed.state;
  const continuity = state?.continuity;
  const history = observed.history;
  if (!exactKeys(state, new Set(["schema", "activeFeature", "planApproved", "continuity"]))) return null;
  if (state.schema !== "pipeline.state.v0" || state.planApproved !== false
    || !exactKeys(state.activeFeature, new Set(["id", "planPath", "phase"]))) return null;
  if (!/^kickoff-[a-f0-9]{16}$/u.test(state.activeFeature.id)
    || state.activeFeature.phase !== "design"
    || !validateContinuityState(continuity, state.activeFeature.id).ok
    || continuity.runtime.sessionCleanup !== null
    || continuity.authority.result !== null
    || continuity.queueHead?.dispatch !== null
    || continuity.blocker !== null
    || continuity.acknowledgedFinal !== null
    || continuity.recovery !== null
    || continuity.decisionTxn !== null) return null;
  const authority = initialAuthorityPaths(state.activeFeature.id);
  if (state.activeFeature.planPath !== authority.prd
    || continuity.authority.prd.path !== authority.prd
    || continuity.authority.spec.path !== authority.spec) return null;
  if (!history || history.transactions?.length !== 1 || history.transactions[0]?.kind !== "kickoff") return null;
  const entry = history.transactions[0];
  const prd = observeOptionalProjectFile(observed.root, authority.prd, "initial PRD");
  const spec = observeOptionalProjectFile(observed.root, authority.spec, "initial specification");
  if (prd.status !== "present" || spec.status !== "present"
    || entry.calibrationSha256 !== observed.calibrationSha256
    || entry.handoverSha256 !== observed.handoverObservation.sha256
    || entry.prdSha256 !== boundAuthorityDigests(continuity).prd
    || entry.specSha256 !== boundAuthorityDigests(continuity).spec
    || entry.prdSha256 !== prd.sha256
    || entry.specSha256 !== spec.sha256) return null;

  let originalState = state;
  let cleanupBinding = null;
  if (continuity.revision === 1) {
    if (continuity.resume.mode !== "resume-on-next-turn"
      || continuity.resume.sourceRevision !== 0
      || continuity.resume.reasonCode !== "host-no-background-wakeup") return null;
    let privateBinding;
    try {
      cleanupBinding = readPrivateCleanupBinding(observed.root, { spawn });
      privateBinding = cleanupBinding.binding;
    } catch {
      return null;
    }
    if (privateBinding?.featureId !== state.activeFeature.id
      || !isObject(privateBinding.sessionCleanup)) return null;
    originalState = structuredClone(state);
    originalState.continuity.revision = 0;
  } else if (continuity.revision !== 0) {
    return null;
  }
  const originalStateSha256 = sha256(expectedStateBytes(originalState));
  const transaction = {
    schema: "pipeline.codex-onboarding-kickoff-transaction.v1",
    root: observed.root,
    repositoryCapability: observed.repositoryCapability,
    goalSha256: entry.goalSha256,
    calibrationSha256: entry.calibrationSha256,
    prdSha256: entry.prdSha256,
    specSha256: entry.specSha256,
    stateSha256: entry.stateSha256,
    handoverSha256: entry.handoverSha256,
  };
  if (entry.stateSha256 !== originalStateSha256
    || canonicalSha256(transaction) !== entry.transactionSha256) return null;
  return {
    state,
    originalState,
    continuity,
    history,
    revision: continuity.revision,
    transactionSha256: entry.transactionSha256,
    cleanupBinding,
  };
}

export function promotionInput({ profile, featureId, planPath, prdPath, specPath, designInputPath }) {
  if (!PROMOTION_PROFILES.has(profile)) fail("KICKOFF-PROMOTION-INPUT", "promotion profile is invalid");
  if (!SAFE_FEATURE_ID.test(featureId ?? "")) fail("KICKOFF-PROMOTION-INPUT", "promotion feature id is invalid");
  if (featureId.startsWith("kickoff-")) {
    fail("KICKOFF-PROMOTION-INPUT", "promotion feature id must not start with reserved prefix \"kickoff-\"; choose a new lowercase feature slug");
  }
  if (!PROMOTION_FEATURE_ID_DOWNSTREAM.test(featureId)) {
    fail("KICKOFF-PROMOTION-INPUT", "promotion feature id must be lowercase alphanumeric with hyphens, starting with a letter, max 64 characters -- it will later be rejected at push-approval otherwise");
  }
  for (const [value, label] of [[planPath, "plan"], [prdPath, "PRD"], [specPath, "specification"], [designInputPath, "design input"]]) {
    safeRelativePath(value, `promotion ${label}`);
  }
  // The Spec is presented beside the PRD and digest-bound to it, but it is
  // never the approval subject; equating the two is the inverted invariant and
  // keeps its own reason so the refusal stays legible.
  if (planPath === specPath) {
    fail("KICKOFF-PROMOTION-PLAN-IS-SPEC", "promotion plan is the specification, but the approval subject is the PRD");
  }
  if (planPath !== prdPath || !PROMOTION_PRD_BASENAME.test(basename(prdPath))) {
    fail("KICKOFF-PROMOTION-PLAN-NOT-PRD", "promotion plan must be exactly the promoted prd_*.md");
  }
  if (basename(specPath) !== PROMOTION_SPEC_BASENAME) {
    fail("KICKOFF-PROMOTION-SPEC-NOT-CANONICAL", "promotion specification must be the neighbouring spec.md");
  }
  if (new Set([prdPath, specPath, designInputPath]).size !== 3
    || dirname(prdPath) !== dirname(specPath) || dirname(designInputPath) !== dirname(specPath)
    || basename(designInputPath) !== PROMOTION_DESIGN_INPUT_BASENAME) {
    fail("KICKOFF-PROMOTION-INPUT", "promotion plan and authority paths are inconsistent");
  }
  return { profile, featureId, planPath, prdPath, specPath, designInputPath };
}

// checkMarkers distinguishes the two concerns this function used to conflate:
// plan-time ADMISSION (may this PRD be planned for promotion at all) versus
// apply-time IDENTITY (what are this package's current bytes). Admission
// belongs only to genuine plan-building (planOnboardingKickoffPromotion,
// checkMarkers left at its true default) -- never to reconstructing an
// existing plan from current bytes for apply-time digest comparison
// (reconstructOnboardingKickoffPromotionPlan, checkMarkers: false), because
// re-admitting against *current* bytes there can fire before the plan-digest
// comparison that should be the first refusal a drifted Spec gets. Apply
// still enforces admission unconditionally, once, in its own later call to
// this function (checkMarkers left at its true default) -- after the digest
// comparison, so a caller cannot use reconstruction's skipped admission to
// slip a marker-less PRD past this function altogether.
export function promotionArtifacts(root, input, { checkMarkers = true, checkAcknowledgement = true } = {}) {
  const prd = observeOptionalProjectFile(root, input.prdPath, "promotion PRD");
  const spec = observeOptionalProjectFile(root, input.specPath, "promotion specification");
  const designInput = observeOptionalProjectFile(root, input.designInputPath, "promotion design input");
  if (prd.status !== "present" || spec.status !== "present" || designInput.status !== "present") {
    fail("KICKOFF-PROMOTION-AUTHORITY", "promotion PRD, specification, and design input must already exist");
  }
  if ([input.prdPath, input.specPath, input.designInputPath]
    .some((path) => path.startsWith("specs/kickoff-"))) {
    fail("KICKOFF-PROMOTION-AUTHORITY", "promotion authority must not reuse kickoff artifacts");
  }
  // The PO plan gate (po-gate-authority.mjs) will refuse a promoted PRD that
  // does not already carry both markers it requires. Checking here, before
  // anything is frozen, turns what used to be a session-bricking dead end --
  // the promotion binds the PRD's bytes, so adding a marker afterward breaks
  // the very binding this function just recorded -- into a one-line refusal
  // now, while the PRD is still freely editable. The grammars are imported
  // from po-gate-authority.mjs, never re-declared, so the two checks cannot
  // drift apart.
  // Parsed on EVERY path, refused only where markers are checked. The promoted
  // PRD's marker is the transaction's own answer to "what language is this
  // project", and the state transition writes it -- so the applied-replay path,
  // which deliberately re-decides no admissibility, still has to reconstruct the
  // same value or its comparison plan would differ from the plan that was applied.
  const prdText = prd.raw.toString("utf8");
  const languageMarkers = [...prdText.matchAll(PRD_LANGUAGE_MARKER)].map((match) => match[1]);
  if (checkMarkers) {
    if (languageMarkers.length !== 1) {
      fail(
        "KICKOFF-PROMOTION-PRD-LANGUAGE-MARKER-INVALID",
        "The promoted PRD must carry the PO-gate language marker exactly once, as"
          + " <!-- po-language: xx --> on its own line, where xx is any lowercase two-letter language code;"
          + " the PO plan gate will otherwise refuse it.",
      );
    }
    const specMarkers = [...prdText.matchAll(TECHNICAL_SPEC_MARKER)].map((match) => match[1]);
    if (specMarkers.length !== 1) {
      fail(
        "KICKOFF-PROMOTION-PRD-SPEC-MARKER-MISSING",
        "The promoted PRD must carry the technical Spec marker exactly once, as"
          + ` <!-- technical-spec-sha256: ${spec.sha256} --> on its own line; the PO plan gate will otherwise refuse it.`,
      );
    }
    if (specMarkers[0] !== spec.sha256) {
      fail(
        "KICKOFF-PROMOTION-PRD-SPEC-MARKER-MISMATCH",
        "The promoted PRD technical Spec marker does not match the neighboring spec.md; it must read exactly"
          + ` <!-- technical-spec-sha256: ${spec.sha256} -->; the PO plan gate will otherwise refuse it.`,
      );
    }
    // Third marker, same admission-time reasoning as the two above (NVA-W4-2B,
    // 2026-08-08-a-promotion-freezes-a-prd-the-po-gate-will-reject.md's own
    // Direction 1/2 extended to the acknowledgement marker added later by
    // 2026-08-07-a-promoted-feature-can-never-pass-the-plan-gate.md): a
    // promoted-but-unacknowledged PRD used to hit PO-GATE-PRD-ACKNOWLEDGEMENT-MISSING
    // with no sanctioned repair route once bound (po-gate-authority.mjs's own
    // ACKNOWLEDGEMENT_REPAIR text, before NVA-W4-2B added
    // po-authority-acknowledge-plan/apply). Refusing here, before anything is
    // frozen, keeps that dead end from being reachable via promotion.
    const acknowledgementMarkers = [...prdText.matchAll(PRD_ACKNOWLEDGEMENT_MARKER)];
    // A generated draft can be expanded by the runner before it is submitted.
    // Letting the pristine generated bytes bind without an acknowledgement
    // created a gap: that later authored plan reached `approve-plan --by` even
    // under the repository's signature policy.  There is therefore no
    // generator exemption at the authority boundary.  The policy-selected
    // acknowledgement always certifies the exact PRD/Spec pair that becomes
    // bindable authority.
    if (checkAcknowledgement && acknowledgementMarkers.length !== 1) {
      let nextAction;
      try { parseArchitectureDesign(prdText); } catch (error) {
        nextAction = { kind: "architecture-design-required", mutation: false, requiresConfirmation: false,
          schema: "pipeline.architecture-design-remediation.v1", code: error.message,
          prdPath: input.prdPath, specPath: input.specPath,
          guidance: "Author and review the staging architecture design before the single PO approval." };
      }
      const refusal = new KickoffError(
        "KICKOFF-PROMOTION-PRD-ACKNOWLEDGEMENT-MARKER-MISSING",
        "The promoted PRD must carry the PO's plan acknowledgement marker exactly once, as"
          + " <!-- po-plan-acknowledged: content-sound-and-spec-consistent --> on its own line;"
          + " the PO plan gate will otherwise refuse it with no sanctioned repair route once bound.",
      );
      if (nextAction) refusal.nextAction = nextAction;
      throw refusal;
    }
  }
  return {
    prd: { path: input.prdPath, sha256: prd.sha256 },
    spec: { path: input.specPath, sha256: spec.sha256 },
    designInput: { path: input.designInputPath, sha256: designInput.sha256 },
    // The language the state transition will project. Exactly one marker is
    // admitted where markers are checked, so a single value is the only shape
    // this can take; `null` is reachable only on the applied-replay path over a
    // PRD that never carried one, and the transition below leaves the kickoff
    // value untouched for it rather than inventing a language.
    poLanguage: languageMarkers.length === 1 ? languageMarkers[0] : null,
  };
}

export function promotionResult(plan, status, mutated, spawn = defaultGitSpawn) {
  const readback = projectReadContinuityStatus(readSanctionedState(plan.root));
  if (readback.code !== "CS-STATUS-ACTIVE" || readback.continuity.status !== "valid") {
    fail("KICKOFF-PROMOTION-READBACK", "sanctioned continuity readback rejected promotion");
  }
  const continuity = classifyOnboardingContinuity({
    rootDir: plan.root,
    repositoryCapability: plan.repositoryCapability,
    spawn,
  });
  if (continuity.status !== "valid" || continuity.stateSha256 !== plan.targets.state.afterSha256
    || continuity.historySha256 !== plan.targets.history.afterSha256
    // The handover is read back like the other two, not written and forgotten.
    // `classifyOnboardingContinuity` already observes the calibrated handover on
    // every call, so this costs nothing and closes the case where the file was
    // written and then changed underneath the transaction before it committed.
    || (plan.targets.handover !== undefined && continuity.handoverSha256 !== plan.targets.handover.afterSha256)) {
    fail("KICKOFF-PROMOTION-READBACK", "promotion hashes did not validate immediately");
  }
  return {
    schema: KICKOFF_PROMOTION_APPLY_SCHEMA,
    status,
    root: plan.root,
    planSha256: plan.planSha256,
    mutated,
    continuity,
    readback,
  };
}

export const PROMOTION_FOLDER_SAFE_ID_INTERNAL = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

// ---------------------------------------------------------------------------
// Intake checkpoint (Wave 4 onboarding coordinator, steps 1-3 --
// specs/wave4-onboarding-coordinator/design.md SSa.1/SSa.2/SSa.5/SSc.1).
//
// A private, restart-resilient checkpoint that records consent, restart-
// resilient values (git author/language/profile), lossless material-input
// evidence, and the one bundled design-question round -- BEFORE any
// provisional kickoff artifact is ever written. Lives beside
// continuity-history.json/session-cleanup-binding.json under the same
// resolvePrivate() directory, reuses the SAME writeExclusiveSynced() +
// acquireLock()/releaseLock() primitives this file already uses for those
// two files -- never a new atomicity mechanism (SSc.1).
//
// Scope: steps 1-3 only (intake-consent-apply, intake-capture-apply,
// intake-design-questions-apply -- NVA-W4-COORD-1). Steps 4-6 (staging
// generation, binding, v4Inspection wiring, CLI retirement) are a
// deliberate, separate follow-up: this module never reaches
// "generated"/"bound" and never touches applyOnboardingKickoffPromotion.
// NVA-W4-COORD-1 also found design SSb's claim that no
// guard-lifecycle-ready.mjs change is needed FALSE for these mutating
// commands (sanctionedOnboardingArgs() hand-lists every mutating onboarding
// subcommand's exact argv shape; GUARDDERIVE-1's derived admission only ever
// covers `mutates: false` commands) -- the guard admission gap is a named,
// separate open item for a follow-up dispatch, not fixed here.

export const INTAKE_CHECKPOINT_SCHEMA = "pipeline.onboarding-intake-checkpoint.v1";

const INTAKE_CHECKPOINT_LOCK_BASENAME = ".intake-checkpoint.lock";

export const INTAKE_LANGUAGES = new Set(["de", "en"]);

export const INTAKE_PROFILES = new Set(["epic", "feature", "mini"]);

export function validIntakeGitAuthor(value) {
  return value === null || (exactKeys(value, new Set(["name", "email"]))
    && typeof value.name === "string" && value.name.trim().length > 0
    && typeof value.email === "string" && value.email.trim().length > 0);
}

export function validIntakeConsent(value) {
  return value === null || (exactKeys(value, new Set(["granted", "at"]))
    && value.granted === true && canonicalIsoTimestamp(value.at));
}

export function readIntakeCheckpointRaw(path) {
  if (!existsSync(path)) return { status: "absent", value: null, sha256: null };
  const raw = readPhysicalFile(path, "intake checkpoint");
  let value;
  try {
    value = JSON.parse(raw.toString("utf8"));
  } catch {
    fail("INTAKE-CHECKPOINT-MALFORMED", "intake checkpoint is malformed");
  }
  return { status: "present", value, sha256: sha256(raw) };
}

export function intakePathsForDirectory(root,directory){return {root,directory,checkpoint:join(directory,INTAKE_CHECKPOINT_BASENAME),evidenceDirectory:join(directory,INTAKE_CHECKPOINT_EVIDENCE_DIRNAME),lock:join(directory,INTAKE_CHECKPOINT_LOCK_BASENAME)};}
