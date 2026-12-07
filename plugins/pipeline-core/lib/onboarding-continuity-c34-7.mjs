// SPDX-License-Identifier: SUL-1.0
// Guard module "onboarding-continuity-c34-7" (layer 6), split out of onboarding-continuity.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { stagingDesignNeedsAuthoring } from "./design-authoring.mjs";
import { existsSync, lstatSync, readdirSync, readFileSync, rmdirSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { validateContinuityState } from "./continuity-state.mjs";
import { resolveOnboardingIntakeScope } from "./codex-onboarding-runtime.mjs";
import { PRD_ACKNOWLEDGEMENT_MARKER } from "./po-gate-authority.mjs";
import { readHumanApprovalMode } from "./critical-human-proof-policy.mjs";
import { inSealScope } from "./authority-seal-reader.mjs";
import { SHA256_RE, authorityPaths, canonicalIsoTimestamp, canonicalJson, canonicalSha256, defaultGitSpawn, exactKeys, expectedStateBytes, fail, fsyncDirectory, isObject, observeOptionalProjectFile, physicalRoot, readPhysicalFile, safeRelativePath, sha256 } from "./onboarding-continuity-support.mjs";
import { promotedPrivateCleanupBinding, readPrivateCleanupBinding } from "./onboarding-continuity-session-cleanup-private.mjs";
import { DEFAULT_ONBOARDING_SCRIPT, HISTORY_BASENAME, KICKOFF_HISTORY_SCHEMA, KICKOFF_PROMOTION_PLAN_SCHEMA, PROMOTION_PLAN_KEYS, PROMOTION_PROFILES, PROMOTION_TARGET_KEYS, observeDetailed, validateHistory } from "./onboarding-continuity-c34-1.mjs";
import { promotionAuthority, promotionBinds } from "./onboarding-continuity-c34-2.mjs";
import { INTAKE_CHECKPOINT_EVIDENCE_DIRNAME, expectedHistoryBytes, kickoffLanguage, promotionHandoverContent } from "./onboarding-continuity-c34-5.mjs";
import { INTAKE_CHECKPOINT_SCHEMA, INTAKE_LANGUAGES, INTAKE_PROFILES, PROMOTION_FOLDER_SAFE_ID_INTERNAL, applyAction, initialContinuity, intakePathsForDirectory, promotionApplyAction, promotionArtifacts, promotionBinding, promotionInput, readIntakeCheckpointRaw, recognisedKickoff, replayHandoverTarget, validIntakeConsent, validIntakeGitAuthor } from "./onboarding-continuity-c34-6.mjs";

export function validatePromotionPlan(plan) {
  // Wave 4 onboarding coordinator, step 5 (design SSc.3): `plan.kickoff === null`
  // marks a coordinator-sourced binding -- no kickoff predecessor exists by
  // construction (SS0). This is an ADDITIVE alternative to the existing
  // kickoff-sourced shape below, never a replacement or a loosening of it.
  const coordinatorSourced = isObject(plan) && plan.kickoff === null;
  if (!exactKeys(plan, PROMOTION_PLAN_KEYS) || plan.schema !== KICKOFF_PROMOTION_PLAN_SCHEMA
    || !new Set(["local", "host-managed"]).has(plan.repositoryCapability)
    || !isAbsolute(plan.onboardingScript ?? "") || !SHA256_RE.test(plan.planSha256 ?? "")
    || !SHA256_RE.test(plan.transactionSha256 ?? "")
    || typeof plan.runner !== "string" || plan.runner.length === 0
    || !exactKeys(plan.feature, new Set(["id", "planPath"]))
    || !exactKeys(plan.authority, new Set(["prd", "spec", "designInput", "poLanguage"]))
    || !(plan.authority.poLanguage === null || /^[a-z]{2}$/u.test(plan.authority.poLanguage))
    || !exactKeys(plan.authority.prd, new Set(["path", "sha256"]))
    || !exactKeys(plan.authority.spec, new Set(["path", "sha256"]))
    || !exactKeys(plan.authority.designInput, new Set(["path", "sha256"]))
    || !(coordinatorSourced
      || exactKeys(plan.kickoff, new Set(["featureId", "transactionSha256", "stateSha256", "historySha256", "revision"])))
    // `handover` and `cleanupBinding` are each independently optional for a
    // kickoff-sourced plan (a promotion applied before either existed replays
    // without it); a coordinator-sourced plan always carries a handover target
    // (SSc.3: the binding IS the first write) and NEVER a cleanupBinding target
    // (no prior kickoff session-cleanup binding exists to promote).
    || !isObject(plan.targets)
    || plan.targets.state === undefined || plan.targets.history === undefined
    || Object.keys(plan.targets).some((key) => !["state", "history", "handover", "cleanupBinding"].includes(key))
    || (coordinatorSourced && plan.targets.handover === undefined)
    || (coordinatorSourced && plan.targets.cleanupBinding !== undefined)
    || !exactKeys(plan.targets.state, PROMOTION_TARGET_KEYS.state)
    || !exactKeys(plan.targets.history, PROMOTION_TARGET_KEYS.history)
    || (plan.targets.handover !== undefined && (!exactKeys(plan.targets.handover, PROMOTION_TARGET_KEYS.handover)
      || typeof plan.targets.handover.content !== "string" || plan.targets.handover.content.length === 0
      || !SHA256_RE.test(plan.targets.handover.afterSha256 ?? "")
      // An ABSENT handover is a legitimate preimage -- a project whose calibration
      // names a handover the kickoff never wrote -- so `null` is admitted here and
      // nowhere else. Any other non-digest value is a malformed plan. A
      // coordinator-sourced plan's handover is ALWAYS absent-before (no other
      // shape is reachable under the absent-pristine precondition, SSc.3).
      || !(plan.targets.handover.beforeSha256 === null || SHA256_RE.test(plan.targets.handover.beforeSha256 ?? ""))
      || (coordinatorSourced && plan.targets.handover.beforeSha256 !== null)
      || sha256(Buffer.from(plan.targets.handover.content, "utf8")) !== plan.targets.handover.afterSha256))
    || (plan.targets.cleanupBinding !== undefined && !exactKeys(plan.targets.cleanupBinding, PROMOTION_TARGET_KEYS.cleanupBinding))
    // A coordinator-sourced plan's state/history targets have no preimage at all
    // (the four CAS targets are absent, SSc.3) -- `beforeSha256: null` marks that,
    // in place of the kickoff-sourced shape's real prior-commit digest.
    || (coordinatorSourced && (plan.targets.state.beforeSha256 !== null || plan.targets.history.beforeSha256 !== null))
    || (!coordinatorSourced && !(SHA256_RE.test(plan.targets.state.beforeSha256 ?? "") && SHA256_RE.test(plan.targets.history.beforeSha256 ?? "")))) {
    fail("KICKOFF-PROMOTION-PLAN", "promotion plan is not closed and valid");
  }
  if (plan.targets.handover !== undefined) {
    // Same containment rules the kickoff applies to its own handover target, and
    // the same collision refusal: a handover that resolves onto the state or the
    // calibration would let this transaction overwrite its own authority.
    safeRelativePath(plan.targets.handover.path, "configured handover");
    const selectedPaths = authorityPaths(physicalRoot(plan.root));
    if ([selectedPaths.state, selectedPaths.calibration, plan.authority.prd.path, plan.authority.spec.path,
      plan.authority.designInput.path].includes(plan.targets.handover.path)
      || plan.targets.handover.path === ".git" || plan.targets.handover.path.startsWith(".git/")) {
      fail("KICKOFF-PROMOTION-PLAN", "promotion handover target collides with a bound artifact");
    }
  }
  const input = promotionInput({
    profile: plan.profile, featureId: plan.feature.id, planPath: plan.feature.planPath,
    prdPath: plan.authority.prd.path, specPath: plan.authority.spec.path,
    designInputPath: plan.authority.designInput.path,
  });
  const root = physicalRoot(plan.root);
  const selected = authorityPaths(root);
  if (root !== plan.root || plan.targets.state.path !== selected.state
    || plan.targets.history.path !== HISTORY_BASENAME) {
    fail("KICKOFF-PROMOTION-PLAN", "promotion plan bindings are invalid");
  }
  if (coordinatorSourced) {
    if (![plan.authority.prd.sha256, plan.authority.spec.sha256, plan.authority.designInput.sha256,
      plan.targets.state.afterSha256, plan.targets.history.afterSha256].every((value) => SHA256_RE.test(value ?? ""))) {
      fail("KICKOFF-PROMOTION-PLAN", "coordinator-sourced promotion plan bindings are invalid");
    }
  } else if (![plan.authority.prd.sha256, plan.authority.spec.sha256, plan.authority.designInput.sha256, plan.kickoff.transactionSha256,
    plan.kickoff.stateSha256, plan.kickoff.historySha256, plan.targets.state.beforeSha256,
    plan.targets.state.afterSha256, plan.targets.history.beforeSha256, plan.targets.history.afterSha256]
    .every((value) => SHA256_RE.test(value ?? ""))) {
    fail("KICKOFF-PROMOTION-PLAN", "promotion plan bindings are invalid");
  }
  const state = plan.targets.state.value;
  const stateKeys = new Set(["schema", "activeFeature", "planApproved", "continuity"]);
  if (state.bootstrapAcknowledgementRequired !== undefined) stateKeys.add("bootstrapAcknowledgementRequired");
  if (!exactKeys(state, stateKeys)) {
    fail("KICKOFF-PROMOTION-PLAN", "promotion state postimage is invalid");
  }
  if (state.schema !== "pipeline.state.v0" || state.activeFeature.id !== input.featureId
    || state.activeFeature.planPath !== input.planPath || state.activeFeature.phase !== "design"
    || state.planApproved !== false || state.continuity.featureId !== input.featureId
    || state.continuity.authority.prd.path !== input.prdPath
    || !promotionBinds(state.continuity, input.profile, "prd", input.prdPath, plan.authority.prd.sha256)
    || state.continuity.authority.spec.path !== input.specPath
    || !promotionBinds(state.continuity, input.profile, "spec", input.specPath, plan.authority.spec.sha256)
    || !(state.bootstrapAcknowledgementRequired === undefined || state.bootstrapAcknowledgementRequired === true)
    || !validateContinuityState(state.continuity, input.featureId).ok) {
    fail("KICKOFF-PROMOTION-PLAN", "promotion continuity postimage is invalid");
  }
  if (coordinatorSourced) {
    if (state.continuity.revision !== 0 || state.continuity.resume.mode !== "resume-on-next-turn"
      || state.continuity.resume.sourceRevision !== 0) {
      fail("KICKOFF-PROMOTION-PLAN", "coordinator-sourced continuity postimage is invalid");
    }
  } else if (!Number.isSafeInteger(plan.kickoff.revision)
    || ![0, 1].includes(plan.kickoff.revision)
    || state.continuity.revision !== plan.kickoff.revision + 1
    || state.continuity.resume.sourceRevision !== state.continuity.revision) {
    fail("KICKOFF-PROMOTION-PLAN", "promotion continuity postimage is invalid");
  }
  validateHistory(plan.targets.history.value);
  const history = plan.targets.history.value.transactions;
  if (coordinatorSourced) {
    if (history.length !== 1 || history[0].kind !== "bootstrap-binding"
      || history[0].transactionSha256 !== plan.transactionSha256
      || history[0].profile !== plan.profile
      || history[0].featureId !== input.featureId
      || history[0].planPath !== input.planPath
      || history[0].specPath !== input.specPath
      || history[0].prdSha256 !== plan.authority.prd.sha256
      || history[0].specSha256 !== plan.authority.spec.sha256
      || history[0].designInputPath !== input.designInputPath
      || history[0].designInputSha256 !== plan.authority.designInput.sha256
      || history[0].afterStateSha256 !== plan.targets.state.afterSha256) {
      fail("KICKOFF-PROMOTION-PLAN", "coordinator-sourced promotion history postimage is invalid");
    }
  } else if (history.length !== 2 || history[1].kind !== "kickoff-promotion"
    || plan.kickoff.stateSha256 !== plan.targets.state.beforeSha256
    || plan.kickoff.historySha256 !== plan.targets.history.beforeSha256
    || history[0].transactionSha256 !== plan.kickoff.transactionSha256
    || history[1].previousTransactionSha256 !== plan.kickoff.transactionSha256
    || history[1].kickoffFeatureId !== plan.kickoff.featureId
    || history[1].profile !== plan.profile
    || history[1].transactionSha256 !== plan.transactionSha256
    || history[1].featureId !== input.featureId
    || history[1].planPath !== input.planPath
    || history[1].specPath !== input.specPath
    || history[1].prdSha256 !== plan.authority.prd.sha256
    || history[1].specSha256 !== plan.authority.spec.sha256
    || history[1].designInputPath !== input.designInputPath
    || history[1].designInputSha256 !== plan.authority.designInput.sha256
    || history[1].beforeStateSha256 !== plan.targets.state.beforeSha256
    || history[1].afterStateSha256 !== plan.targets.state.afterSha256) {
    fail("KICKOFF-PROMOTION-PLAN", "promotion history postimage is invalid");
  }
  if (!coordinatorSourced) {
    const cleanupBinding = plan.targets.cleanupBinding ?? null;
    if ((plan.kickoff.revision === 1) !== (cleanupBinding !== null)
      || (cleanupBinding !== null && (!SHA256_RE.test(cleanupBinding.beforeSha256)
        || !SHA256_RE.test(cleanupBinding.afterSha256)
        || canonicalJson(history[1].cleanupBinding) !== canonicalJson(cleanupBinding)))) {
      fail("KICKOFF-PROMOTION-PLAN", "promotion private cleanup binding target is invalid");
    }
  }
  const stateBytes = expectedStateBytes(state);
  const historyBytes = expectedHistoryBytes(plan.targets.history.value);
  if (sha256(stateBytes) !== plan.targets.state.afterSha256 || sha256(historyBytes) !== plan.targets.history.afterSha256) {
    fail("KICKOFF-PROMOTION-PLAN", "promotion postimage digest is invalid");
  }
  if (!coordinatorSourced) {
    const kickoffHistoryBytes = expectedHistoryBytes({
      schema: KICKOFF_HISTORY_SCHEMA,
      transactions: [history[0]],
    });
    if (sha256(kickoffHistoryBytes) !== plan.targets.history.beforeSha256) {
      fail("KICKOFF-PROMOTION-PLAN", "promotion kickoff history binding is invalid");
    }
  }
  const expectedApplyAction = promotionApplyAction(
    plan.onboardingScript, plan.root, input.profile, input.featureId, input.planPath,
    input.prdPath, input.specPath, input.designInputPath, plan.planSha256, plan.runner, coordinatorSourced,
  );
  if (canonicalSha256(promotionBinding(plan)) !== plan.planSha256
    || canonicalJson(plan.applyAction) !== canonicalJson(expectedApplyAction)
    // `nextAction` is the same command object, published under the name the
    // generic guided driver reads (NVA-F-PROMOTIONACTION) -- validated the
    // same way `applyAction` already is: a plan whose `nextAction` disagrees
    // with its own re-derived apply action is refused.
    || canonicalJson(plan.nextAction) !== canonicalJson(expectedApplyAction)) {
    fail("KICKOFF-PROMOTION-PLAN", "promotion action binding is invalid");
  }
  return {
    input, stateBytes, historyBytes,
    handoverBytes: plan.targets.handover === undefined
      ? null
      : Buffer.from(plan.targets.handover.content, "utf8"),
  };
}

// Wave 4 onboarding coordinator, step 5 (design SSc.3/SSa.5 point 5). Builds the
// "coordinator-sourced, no kickoff predecessor" plan variant: no recognisedKickoff
// seed exists (SS0 -- the coordinator never writes a provisional kickoff at all),
// so the four CAS targets (state/history/handover; cleanupBinding never applies)
// are ABSENT rather than equal to a recognised kickoff's postimage. Mirrors
// buildOnboardingKickoffPlan's own "nothing exists yet" precondition
// (absent-pristine) and initialContinuity() helper -- the same "birth" shape,
// reused rather than re-derived, applied here to the promotion transaction's
// shape instead of the kickoff transaction's.
function buildCoordinatorSourcedPromotionPlan({
  input, observed, profile, runner, repositoryCapability, onboardingScript, allowAppliedReplay,
  spawn = defaultGitSpawn, deps = {},
}) {
  const replay = allowAppliedReplay && observed.continuity.status === "valid";
  if (observed.continuity.status !== "absent-pristine" && !replay) {
    fail("KICKOFF-PROMOTION-NOT-PRISTINE", "coordinator-sourced binding is permitted only for absent-pristine continuity");
  }
  if (replay) {
    const entries = observed.history?.transactions;
    const entry = entries?.at(-1);
    const authority = promotionArtifacts(observed.root, input, { checkMarkers: false });
    if (entries?.length !== 1 || entry?.kind !== "bootstrap-binding"
      || entry.profile !== input.profile || entry.featureId !== input.featureId
      || entry.planPath !== input.planPath || entry.specPath !== input.specPath
      || entry.prdSha256 !== authority.prd.sha256
      || entry.specSha256 !== authority.spec.sha256 || entry.designInputPath !== input.designInputPath
      || entry.designInputSha256 !== authority.designInput.sha256 || entry.afterStateSha256 !== observed.stateObservation.sha256
      || observed.state?.activeFeature?.id !== input.featureId || observed.state?.activeFeature?.planPath !== input.planPath
      || observed.state?.continuity?.featureId !== input.featureId
      || !promotionBinds(observed.state?.continuity, input.profile, "prd", input.prdPath, authority.prd.sha256)
      || !promotionBinds(observed.state?.continuity, input.profile, "spec", input.specPath, authority.spec.sha256)) {
      fail("KICKOFF-PROMOTION-REPLAY", "coordinator-sourced binding replay does not match the exact completed postimage");
    }
    const binding = {
      schema: KICKOFF_PROMOTION_PLAN_SCHEMA, root: observed.root, repositoryCapability, profile: input.profile,
      feature: { id: input.featureId, planPath: input.planPath }, authority,
      kickoff: null,
      targets: {
        state: { path: authorityPaths(observed.root).state, beforeSha256: null, afterSha256: observed.stateObservation.sha256, value: observed.state },
        history: { path: HISTORY_BASENAME, beforeSha256: null, afterSha256: observed.historyObservation.sha256, value: observed.history },
        handover: replayHandoverTarget(entry, input, authority),
      },
      transactionSha256: entry.transactionSha256, onboardingScript, runner,
    };
    const planSha256 = canonicalSha256(binding);
    const applyAction = promotionApplyAction(onboardingScript, observed.root, input.profile, input.featureId, input.planPath, input.prdPath, input.specPath, input.designInputPath, planSha256, runner, true);
    const plan = {
      ...binding, planSha256, applyAction, nextAction: applyAction,
    };
    validatePromotionPlan(plan);
    return plan;
  }
  // NVA-R-STAGINGACK: computed only when admission is actually being decided
  // (checkMarkers true, i.e. NOT allowAppliedReplay) -- the replay branch
  // above never reaches here, and applyOnboardingBootstrapBind's own
  // allowAppliedReplay: true reconstruction already skips marker admission
  // entirely (checkMarkers false), exactly as before this change.
  // Epic/feature onboarding defers the PO decision until the complete v2
  // design-workflow package has Advisor and readiness evidence. Requiring a
  // separately signed PRD marker here would create a second PO approval before
  // the design course. Mini/legacy profiles retain the established marker.
  const checkMarkers = !allowAppliedReplay;
  let miniSignatureFinalPackage = false;
  if (input.profile === "mini") {
    try {
      const approval = (deps?.readHumanApprovalMode ?? readHumanApprovalMode)(observed.root, { spawn });
      miniSignatureFinalPackage = approval?.mode !== "chat";
    } catch {
      miniSignatureFinalPackage = true;
    }
  }
  const checkAcknowledgement = !new Set(["epic", "feature"]).has(input.profile) && !miniSignatureFinalPackage;
  const authority = promotionArtifacts(observed.root, input, { checkMarkers, checkAcknowledgement });
  // Generated scaffold bytes remain editable until the actual design is authored.
  // This also runs during apply's fresh plan reconstruction before any write.
  if (stagingDesignNeedsAuthoring(
    readFileSync(join(observed.root, authority.prd.path), "utf8"),
    readFileSync(join(observed.root, authority.spec.path), "utf8"))) {
    fail("BOOTSTRAP-BIND-DESIGN-AUTHORING-REQUIRED", "author the generated PRD and Spec before binding their bytes");
  }
  const featureId = input.featureId;
  // NVA-R1-LANGWIRE: a coordinator-sourced binding has no kickoff predecessor to
  // inherit an operator-facing default from (plan.kickoff === null; unlike the
  // kickoff-sourced sibling branch's `{...next.continuity.runtime, ...}` merge
  // below), so the humanFacingLanguage seed here mirrors the standalone kickoff
  // planner's own documented fallback (kickoffLanguage(): "no configured PO
  // language to preserve yet -- retain the historical canonical English seed").
  // The identical {de,en}-vs-else split the sibling branch already applies is
  // then layered on top, so a non-{de,en} PRD po-language marker lands in
  // documentLanguage instead of forcing an invalid humanFacingLanguage value.
  // Before this, initialContinuity's `language: authority.poLanguage` wrote a
  // non-{de,en} marker (e.g. "fr") straight into humanFacingLanguage, which
  // validateContinuityState rejects -- making the coordinator-sourced PLAN
  // itself unbuildable (KICKOFF-PROMOTION-PLAN) for a content-language-only PRD,
  // confirmed live with a repro before this fix.
  const continuity = initialContinuity({
    featureId, prdPath: authority.prd.path, prdSha256: authority.prd.sha256,
    specPath: authority.spec.path, specSha256: authority.spec.sha256,
    language: kickoffLanguage(observed.root),
  });
  // Late binding step 5: a package in the EL-19 scope leaves the bootstrap bind as the unsealed draft, exactly like the kickoff-sourced
  // promotion; a package outside the scope keeps the bound digests of initialContinuity byte for byte.
  if (inSealScope(input.profile)) continuity.authority = promotionAuthority(input.profile, authority);
  if (new Set(["de", "en"]).has(authority.poLanguage)) {
    continuity.runtime = { ...continuity.runtime, humanFacingLanguage: authority.poLanguage };
  } else if (authority.poLanguage !== null) {
    continuity.runtime = { ...continuity.runtime, documentLanguage: authority.poLanguage };
  }
  const next = {
    schema: "pipeline.state.v0",
    activeFeature: { id: featureId, planPath: input.planPath, phase: "design" },
    planApproved: false,
    continuity,
  };
  // Every coordinator-sourced PRD now carries the policy-selected
  // acknowledgement marker before promotion.  Persist that requirement so a
  // later plan approval can never silently downgrade to `--by` attribution.
  const acknowledgement = observeBootstrapBindAcknowledgement({
    rootDir: observed.root, repositoryCapability, spawn,
  });
  if (acknowledgement.acknowledged === true && !new Set(["epic", "feature", "mini"]).has(input.profile)) {
    next.bootstrapAcknowledgementRequired = true;
  }
  const valid = validateContinuityState(next.continuity, featureId);
  if (!valid.ok) fail("KICKOFF-PROMOTION-PLAN", `coordinator-sourced continuity was rejected (${valid.code})`);
  const afterStateSha256 = sha256(expectedStateBytes(next));
  const handoverContentBytes = promotionHandoverContent({
    featureId, prdPath: authority.prd.path, specPath: authority.spec.path,
    designInputPath: authority.designInput.path, profile: input.profile,
    hasKickoffPredecessor: false,
  });
  const handoverTarget = {
    path: observed.handoverPath,
    beforeSha256: null,
    afterSha256: sha256(Buffer.from(handoverContentBytes, "utf8")),
    content: handoverContentBytes,
  };
  const transaction = {
    schema: "pipeline.codex-onboarding-bootstrap-binding-transaction.v1",
    root: observed.root, repositoryCapability, profile: input.profile, feature: { id: featureId, planPath: input.planPath },
    afterStateSha256,
    prdSha256: authority.prd.sha256, specPath: authority.spec.path, specSha256: authority.spec.sha256,
    designInputPath: authority.designInput.path, designInputSha256: authority.designInput.sha256,
    handover: { path: handoverTarget.path, beforeSha256: handoverTarget.beforeSha256, afterSha256: handoverTarget.afterSha256 },
  };
  const transactionSha256 = canonicalSha256(transaction);
  const history = {
    schema: KICKOFF_HISTORY_SCHEMA,
    transactions: [{
      kind: "bootstrap-binding", transactionSha256,
      profile: input.profile, featureId, planPath: input.planPath, specPath: input.specPath,
      prdSha256: authority.prd.sha256, specSha256: authority.spec.sha256,
      designInputPath: authority.designInput.path, designInputSha256: authority.designInput.sha256,
      afterStateSha256,
      handover: { path: handoverTarget.path, beforeSha256: handoverTarget.beforeSha256, afterSha256: handoverTarget.afterSha256 },
    }],
  };
  const binding = {
    schema: KICKOFF_PROMOTION_PLAN_SCHEMA, root: observed.root, repositoryCapability, profile: input.profile,
    feature: { id: featureId, planPath: input.planPath }, authority,
    kickoff: null,
    targets: {
      state: { path: authorityPaths(observed.root).state, beforeSha256: null, afterSha256: afterStateSha256, value: next },
      history: { path: HISTORY_BASENAME, beforeSha256: null, afterSha256: sha256(expectedHistoryBytes(history)), value: history },
      handover: handoverTarget,
    },
    transactionSha256, onboardingScript, runner,
  };
  const planSha256 = canonicalSha256(binding);
  const applyAction = promotionApplyAction(onboardingScript, observed.root, input.profile, featureId, input.planPath, input.prdPath, input.specPath, input.designInputPath, planSha256, runner, true);
  const plan = {
    ...binding, planSha256, applyAction, nextAction: applyAction,
  };
  validatePromotionPlan(plan);
  return plan;
}

// D170: the feature package registrar binds specs/<featureId>/, so a promote
// plan under a folder it could never register is refused here, at plan time.
// A flat specs/ layout is left untouched.
function assertRegistrablePromotionFolder(specPath) {
  const dir = dirname(specPath);
  if (dir === "specs") return;
  const segments = dir.split("/");
  if (segments.length === 2 && segments[0] === "specs" && PROMOTION_FOLDER_SAFE_ID_INTERNAL.test(segments[1])) return;
  const hyphenated = segments.length === 2 && segments[0] === "specs" ? segments[1].replaceAll("_", "-") : "";
  const hint = hyphenated && PROMOTION_FOLDER_SAFE_ID_INTERNAL.test(hyphenated) ? ` Use specs/${hyphenated} instead.` : "";
  fail("KICKOFF-PROMOTION-FOLDER",
    `design package directory ${dir} cannot be registered: it must be directly under specs/ and use lowercase letters, digits and single hyphens only, because the feature package registrar binds specs/<featureId>/.${hint}`);
}

export function buildKickoffPromotionPlan({
  rootDir, profile, featureId, planPath, prdPath, specPath, designInputPath,
  runner = "codex",
  repositoryCapability = "local", onboardingScript = DEFAULT_ONBOARDING_SCRIPT,
  spawn = defaultGitSpawn, allowAppliedReplay = false, coordinatorSourced = false, deps = {},
} = {}) {
  if (!isAbsolute(onboardingScript)) fail("KICKOFF-PROMOTION-PLAN", "onboarding script must be absolute");
  const input = promotionInput({ profile, featureId, planPath, prdPath, specPath, designInputPath });
  assertRegistrablePromotionFolder(input.specPath ?? specPath);
  const observed = observeDetailed({ rootDir, repositoryCapability, spawn });
  if (coordinatorSourced) {
    return buildCoordinatorSourcedPromotionPlan({
      input, observed, profile: input.profile, runner, repositoryCapability, onboardingScript, allowAppliedReplay, spawn, deps,
    });
  }
  // A generated coordinator checkpoint is a one-way routing boundary.  The
  // legacy kickoff-promotion ceremony has an attended-chat profile prompt of
  // its own and therefore cannot stand in for the configured shared
  // signature acknowledgement.  Without this check an agent could discard an
  // incomplete coordinator state, hand-write the marker, and re-enter through
  // `kickoff promote plan` -- exactly the Claude/Antigravity bypass observed
  // in greenfield testing.  Completed legacy-promotion replay remains
  // readable; only a NEW legacy promotion is refused.
  if (!allowAppliedReplay) {
    const checkpoint = readOnboardingIntakeCheckpoint({ rootDir: observed.root, repositoryCapability, spawn });
    if (checkpoint.status === "present" && checkpoint.value.transactionState === "generated") {
      fail("KICKOFF-PROMOTION-COORDINATOR-REQUIRED",
        "a generated onboarding checkpoint requires the configured bootstrap acknowledgement and bind route; kickoff promotion cannot replace its human-approval ceremony");
    }
  }
  if (observed.continuity.status !== "valid") fail("KICKOFF-PROMOTION-STATE", "promotion requires valid continuity");
  const kickoff = recognisedKickoff(observed, spawn);
  if (kickoff === null && allowAppliedReplay) {
    const entries = observed.history?.transactions;
    const entry = entries?.at(-1);
    // Reconstructing what an already-applied promotion's plan looked like is
    // never a new admission decision -- the PRD was admitted once, at its own
    // plan time, and that decision is not re-litigated by replaying history.
    const authority = promotionArtifacts(observed.root, input, { checkMarkers: false });
    if (entries?.length !== 2 || entry?.kind !== "kickoff-promotion"
      || entry.profile !== input.profile || entry.featureId !== input.featureId
      || entry.planPath !== input.planPath || entry.specPath !== input.specPath
      || entry.prdSha256 !== authority.prd.sha256
      || entry.specSha256 !== authority.spec.sha256 || entry.designInputPath !== input.designInputPath
      || entry.designInputSha256 !== authority.designInput.sha256 || entry.afterStateSha256 !== observed.stateObservation.sha256
      || observed.state?.activeFeature?.id !== input.featureId || observed.state?.activeFeature?.planPath !== input.planPath
      || observed.state?.continuity?.featureId !== input.featureId
      || !promotionBinds(observed.state?.continuity, input.profile, "prd", input.prdPath, authority.prd.sha256)
      || !promotionBinds(observed.state?.continuity, input.profile, "spec", input.specPath, authority.spec.sha256)) {
      fail("KICKOFF-PROMOTION-REPLAY", "promotion replay does not match the exact completed postimage");
    }
    const historyBefore = { schema: KICKOFF_HISTORY_SCHEMA, transactions: [entries[0]] };
    const cleanupBinding = entry.cleanupBinding === undefined ? null : readPrivateCleanupBinding(observed.root, { spawn });
    if ((entry.cleanupBinding === undefined && observed.state.continuity.revision === 2 && observed.privateBinding !== null)
      || (entry.cleanupBinding !== undefined && (cleanupBinding.binding === null
        || cleanupBinding.binding.featureId !== input.featureId
        || cleanupBinding.sha256 !== entry.cleanupBinding.afterSha256))) {
      fail("KICKOFF-PROMOTION-REPLAY", "promotion private cleanup binding does not match the exact completed postimage");
    }
    const binding = {
      schema: KICKOFF_PROMOTION_PLAN_SCHEMA, root: observed.root, repositoryCapability, profile: input.profile,
      feature: { id: input.featureId, planPath: input.planPath }, authority,
      kickoff: {
        featureId: entry.kickoffFeatureId,
        transactionSha256: entries[0].transactionSha256,
        stateSha256: entry.beforeStateSha256,
        historySha256: sha256(expectedHistoryBytes(historyBefore)),
        revision: observed.state.continuity.revision - 1,
      },
      targets: {
        state: { path: authorityPaths(observed.root).state, beforeSha256: entry.beforeStateSha256, afterSha256: observed.stateObservation.sha256, value: observed.state },
        history: { path: HISTORY_BASENAME, beforeSha256: sha256(expectedHistoryBytes(historyBefore)), afterSha256: observed.historyObservation.sha256, value: observed.history },
        // Keyed off the recorded transaction, exactly like `cleanupBinding` beside
        // it, and for the same reason: a promotion applied before the handover
        // target existed recorded no handover, and reconstructing one for it would
        // change its plan digest and make its own replay fail. Only a promotion
        // that actually wrote a handover replays with one.
        ...(entry.handover === undefined ? {} : { handover: replayHandoverTarget(entry, input, authority) }),
        ...(entry.cleanupBinding === undefined ? {} : { cleanupBinding: structuredClone(entry.cleanupBinding) }),
      },
      transactionSha256: entry.transactionSha256, onboardingScript,
      runner,
    };
    const planSha256 = canonicalSha256(binding);
    const applyAction = promotionApplyAction(onboardingScript, observed.root, input.profile, input.featureId, input.planPath, input.prdPath, input.specPath, input.designInputPath, planSha256, runner);
    const plan = { ...binding, planSha256, applyAction, nextAction: applyAction };
    validatePromotionPlan(plan);
    return plan;
  }
  if (kickoff === null) {
    fail("KICKOFF-PROMOTION-NOT-SEED", "promotion requires the exact unapproved kickoff seed");
  }
  // This branch is shared by genuine plan-building (allowAppliedReplay false,
  // the plan-time admission decision Piece 1 exists to make) and by
  // reconstructing an apply-time comparison plan for a promotion that has not
  // happened yet (allowAppliedReplay true). Only the former is an admission
  // decision; the latter must compare against current bytes without
  // re-deciding admissibility, so a drifted Spec is reported as a stale plan
  // (KICKOFF-PROMOTION-PLAN-DIGEST, compared next in applyOnboardingKickoffPromotion)
  // rather than as a PRD defect that invites editing an already-bound PRD.
  const authority = promotionArtifacts(observed.root, input, { checkMarkers: !allowAppliedReplay });
  const beforeStateSha256 = observed.stateObservation.sha256;
  const beforeHistorySha256 = observed.historyObservation.sha256;
  const next = structuredClone(kickoff.state);
  next.activeFeature = { id: input.featureId, planPath: input.planPath, phase: "design" };
  next.planApproved = false;
  next.continuity.featureId = input.featureId;
  next.continuity.revision = kickoff.revision + 1;
  next.continuity.authority = promotionAuthority(input.profile, authority);
  next.continuity.queueHead = {
    packageId: "kickoff-promotion", actionId: "review-work", nextAction: "review",
    productRetryCount: 0, environmentRerouteCount: 0, dispatch: null,
  };
  next.continuity.blocker = null;
  next.continuity.acknowledgedFinal = null;
  next.continuity.resume = {
    mode: "immediate",
    sourceRevision: next.continuity.revision,
    reasonCode: "active-turn",
  };
  next.continuity.recovery = null;
  next.continuity.decisionTxn = null;
  // THE PROMOTION IS THE TRANSACTION THAT LEARNS THE ANSWER. `kickoffLanguage()`
  // deliberately freezes the historical English seed, because at kickoff time no
  // portable source exists yet -- so a PO who answers "German" after the kickoff
  // has their answer land in the PROMOTED PRD's marker, which this transaction
  // binds, while `continuity.runtime` still carried the pre-answer default. One
  // transaction then emitted a PRD saying `de` and a state saying `en`, observed
  // in the PO's 2026-08-09 Claude greenfield run alongside a `pipeline.user.yaml`
  // and a `project/pipeline.yaml` that both already said `de`.
  //
  // The stored value being wrong is worse than a rendering being wrong: it is what
  // `planApproval.poGateAuthority.humanFacing` is later derived from, so a PO who
  // answered German was headed for an approval ceremony in English -- and it is
  // the near end of the chain whose far end refused `submit-plan` with
  // PO-GATE-PRD-LANGUAGE-MISMATCH in that same run.
  if (new Set(["de", "en"]).has(authority.poLanguage)) {
    next.continuity.runtime = { ...next.continuity.runtime, humanFacingLanguage: authority.poLanguage };
  } else if (authority.poLanguage !== null) {
    next.continuity.runtime = { ...next.continuity.runtime, documentLanguage: authority.poLanguage };
  }
  if (!validateContinuityState(next.continuity, input.featureId).ok) {
    fail("KICKOFF-PROMOTION-PLAN", "promotion continuity transition is invalid");
  }
  const afterStateSha256 = sha256(expectedStateBytes(next));
  const cleanupBindingAfterBytes = kickoff.cleanupBinding === null
    ? null
    : promotedPrivateCleanupBinding(kickoff.cleanupBinding, input.featureId);
  const cleanupBindingTarget = cleanupBindingAfterBytes === null
    ? null
    : {
      beforeSha256: kickoff.cleanupBinding.sha256,
      afterSha256: sha256(cleanupBindingAfterBytes),
    };
  // The handover the promotion writes over the kickoff's. `null` before-digest is
  // an absent file, which the apply path treats exactly as the kickoff's own
  // handover target does. The content is a pure function of the plan's own inputs,
  // so the replay branch above can reconstruct it byte for byte from the recorded
  // transaction without storing prose in the history.
  const handoverContentBytes = promotionHandoverContent({
    featureId: input.featureId, prdPath: authority.prd.path, specPath: authority.spec.path,
    designInputPath: authority.designInput.path, profile: input.profile,
    hasKickoffPredecessor: true,
  });
  const handoverTarget = {
    path: observed.handoverPath,
    beforeSha256: observed.handoverObservation.sha256,
    afterSha256: sha256(Buffer.from(handoverContentBytes, "utf8")),
    content: handoverContentBytes,
  };
  const transaction = {
    schema: "pipeline.codex-onboarding-kickoff-promotion-transaction.v1",
    root: observed.root, repositoryCapability, profile: input.profile, feature: { id: input.featureId, planPath: input.planPath },
    kickoffTransactionSha256: kickoff.transactionSha256, beforeStateSha256, afterStateSha256,
    prdSha256: authority.prd.sha256, specPath: authority.spec.path, specSha256: authority.spec.sha256,
    designInputPath: authority.designInput.path, designInputSha256: authority.designInput.sha256,
    handover: { path: handoverTarget.path, beforeSha256: handoverTarget.beforeSha256, afterSha256: handoverTarget.afterSha256 },
  };
  const transactionSha256 = canonicalSha256(transaction);
  const history = {
    schema: KICKOFF_HISTORY_SCHEMA,
    transactions: [...kickoff.history.transactions, {
      kind: "kickoff-promotion", transactionSha256, previousTransactionSha256: kickoff.transactionSha256, kickoffFeatureId: kickoff.state.activeFeature.id,
      profile: input.profile, featureId: input.featureId, planPath: input.planPath,
      specPath: input.specPath,
      prdSha256: authority.prd.sha256, specSha256: authority.spec.sha256,
      designInputPath: authority.designInput.path, designInputSha256: authority.designInput.sha256,
      beforeStateSha256, afterStateSha256,
      handover: { path: handoverTarget.path, beforeSha256: handoverTarget.beforeSha256, afterSha256: handoverTarget.afterSha256 },
      ...(cleanupBindingTarget === null ? {} : { cleanupBinding: cleanupBindingTarget }),
    }],
  };
  const binding = {
    schema: KICKOFF_PROMOTION_PLAN_SCHEMA, root: observed.root, repositoryCapability, profile: input.profile,
    feature: { id: input.featureId, planPath: input.planPath }, authority,
    kickoff: {
      featureId: kickoff.state.activeFeature.id,
      transactionSha256: kickoff.transactionSha256,
      stateSha256: beforeStateSha256,
      historySha256: beforeHistorySha256,
      revision: kickoff.revision,
    },
    targets: {
      state: { path: authorityPaths(observed.root).state, beforeSha256: beforeStateSha256, afterSha256: afterStateSha256, value: next },
      history: { path: HISTORY_BASENAME, beforeSha256: beforeHistorySha256, afterSha256: sha256(expectedHistoryBytes(history)), value: history },
      handover: handoverTarget,
      ...(cleanupBindingTarget === null ? {} : { cleanupBinding: cleanupBindingTarget }),
    },
    transactionSha256, onboardingScript,
    runner,
  };
  const planSha256 = canonicalSha256(binding);
  const applyAction = promotionApplyAction(onboardingScript, observed.root, input.profile, input.featureId, input.planPath, input.prdPath, input.specPath, input.designInputPath, planSha256, runner);
  const plan = {
    ...binding, planSha256, applyAction, nextAction: applyAction,
  };
  validatePromotionPlan(plan);
  return plan;
}

export function planOnboardingKickoffPromotion(options = {}) {
  return buildKickoffPromotionPlan(options);
}

export function reconstructOnboardingKickoffPromotionPlan(options = {}) {
  return buildKickoffPromotionPlan({ ...options, allowAppliedReplay: true });
}

function sameDirectoryIdentity(record) {
  try {
    const info = lstatSync(record.path);
    return info.isDirectory() && !info.isSymbolicLink()
      && String(info.dev) === record.dev && String(info.ino) === record.ino;
  } catch { return false; }
}

export function rollbackCreatedDirectories(records) {
  const failures = [];
  for (const record of [...records].reverse()) {
    try {
      if (!existsSync(record.path)) continue;
      if (!sameDirectoryIdentity(record) || readdirSync(record.path).length !== 0) {
        throw new Error("created kickoff directory changed before rollback");
      }
      rmdirSync(record.path);
      fsyncDirectory(dirname(record.path));
    } catch (error) { failures.push(error); }
  }
  if (failures.length) fail("KICKOFF-ROLLBACK-INDETERMINATE", "kickoff directory rollback disposition is indeterminate");
}

export function currentTarget(path, expectedSha256) {
  if (!existsSync(path)) return { status: "absent", sha256: null };
  const raw = readPhysicalFile(path, "kickoff target");
  const actual = sha256(raw);
  return { status: actual === expectedSha256 ? "exact" : "conflict", sha256: actual };
}

export const INTAKE_CONSENT_APPLY_SCHEMA = "pipeline.onboarding-intake-consent-apply.v1";

export const INTAKE_CAPTURE_APPLY_SCHEMA = "pipeline.onboarding-intake-capture-apply.v1";

export const INTAKE_DESIGN_QUESTIONS_APPLY_SCHEMA = "pipeline.onboarding-intake-design-questions-apply.v1";

export const INTAKE_CHECKPOINT_LOCK_SCHEMA = "pipeline.onboarding-intake-checkpoint-lock.v1";

const INTAKE_TRANSACTION_STATES = new Set([
  "collecting", "design-questions-pending", "ready-to-generate", "generated", "bound",
]);

function validIntakeValues(value) {
  return exactKeys(value, new Set(["gitAuthor", "language", "profile"]))
    && validIntakeGitAuthor(value.gitAuthor)
    && (value.language === null || INTAKE_LANGUAGES.has(value.language))
    && (value.profile === null || INTAKE_PROFILES.has(value.profile));
}

// ALF-C-P19-09B: an entry captured from a host chat-turn reference additionally carries
// `captureReference` {referenceSchema, referenceSha256, captureId}; entries from files/inline text
// (and checkpoints written before this field existed) omit it and stay valid.
function validIntakeCaptureReferenceBinding(binding) {
  return exactKeys(binding, new Set(["referenceSchema", "referenceSha256", "captureId"]))
    && typeof binding.referenceSchema === "string" && binding.referenceSchema.length > 0
    && SHA256_RE.test(binding.referenceSha256)
    && (binding.captureId === null || /^[a-f0-9]{48}$/u.test(binding.captureId));
}

function validIntakeMaterialInputEntry(entry) {
  const { captureReference, ...rest } = entry ?? {};
  if (entry !== null && typeof entry === "object" && Object.hasOwn(entry, "captureReference")
    && !validIntakeCaptureReferenceBinding(captureReference)) return false;
  return exactKeys(rest, new Set(["sha256", "evidencePath", "byteLength", "receivedAt"]))
    && SHA256_RE.test(entry.sha256)
    && entry.evidencePath === `${INTAKE_CHECKPOINT_EVIDENCE_DIRNAME}/${entry.sha256}.txt`
    && Number.isSafeInteger(entry.byteLength) && entry.byteLength >= 0
    && canonicalIsoTimestamp(entry.receivedAt);
}

export function validIntakeDesignQuestionEntry(entry) {
  return exactKeys(entry, new Set(["question", "answer", "answeredAt"]))
    && typeof entry.question === "string" && entry.question.trim().length > 0
    && typeof entry.answer === "string" && entry.answer.trim().length > 0
    && canonicalIsoTimestamp(entry.answeredAt);
}

function validIntakeGenerated(value) {
  return value === null || (exactKeys(value, new Set(["designInputSha256", "prdSha256", "specSha256", "generatedAt"]))
    && SHA256_RE.test(value.designInputSha256) && SHA256_RE.test(value.prdSha256)
    && SHA256_RE.test(value.specSha256) && canonicalIsoTimestamp(value.generatedAt));
}

export function validateIntakeCheckpoint(root, value) {
  if (!exactKeys(value, new Set([
    "schema", "root", "revision", "createdAt", "updatedAt", "consent", "values",
    "materialInput", "designQuestions", "transactionState", "generated", "contentSha256",
    ...(Object.hasOwn(value, "retiredEnrollmentGenerationSha256") ? ["retiredEnrollmentGenerationSha256"] : []),
  ])) || (Object.hasOwn(value, "retiredEnrollmentGenerationSha256") && !SHA256_RE.test(value.retiredEnrollmentGenerationSha256))) return false;
  if (value.schema !== INTAKE_CHECKPOINT_SCHEMA || value.root !== root) return false;
  if (!Number.isSafeInteger(value.revision) || value.revision < 0) return false;
  if (!canonicalIsoTimestamp(value.createdAt) || !canonicalIsoTimestamp(value.updatedAt)) return false;
  if (!validIntakeConsent(value.consent) || !validIntakeValues(value.values)) return false;
  if (!Array.isArray(value.materialInput) || !value.materialInput.every(validIntakeMaterialInputEntry)) return false;
  if (value.designQuestions !== null && (!Array.isArray(value.designQuestions)
    || !value.designQuestions.every(validIntakeDesignQuestionEntry)
    || (value.designQuestions.length === 0 && !["ready-to-generate", "generated", "bound"].includes(value.transactionState)))) return false;
  if (!INTAKE_TRANSACTION_STATES.has(value.transactionState)) return false;
  if (!validIntakeGenerated(value.generated)) return false;
  if (!SHA256_RE.test(value.contentSha256)) return false;
  const { contentSha256, ...unsigned } = value;
  return canonicalSha256(unsigned) === contentSha256;
}

function findPriorScopedIntakePaths(root, legacyDirectory, currentDirectory) {
  const scopesDir = join(legacyDirectory, "scopes");
  if (!existsSync(scopesDir)) return null;
  let scopesStat;
  try { scopesStat = lstatSync(scopesDir); } catch { return null; }
  if (scopesStat.isSymbolicLink() || !scopesStat.isDirectory()) return null;
  if (process.platform !== "win32" && (scopesStat.mode & 0o777) !== 0o700) return null;
  let entries;
  try { entries = readdirSync(scopesDir).sort(); } catch { return null; }
  const matches = [];
  for (const entry of entries) {
    if (!SHA256_RE.test(entry)) continue;
    const candidateDir = join(scopesDir, entry);
    if (candidateDir === currentDirectory) continue;
    let stat;
    try { stat = lstatSync(candidateDir); } catch { continue; }
    if (stat.isSymbolicLink() || !stat.isDirectory()) continue;
    if (process.platform !== "win32" && (stat.mode & 0o777) !== 0o700) continue;
    const candidate = intakePathsForDirectory(root, candidateDir);
    const observed = readIntakeCheckpointRaw(candidate.checkpoint);
    if (observed.status !== "present") continue;
    if (observed.value?.root !== root) continue;
    if (!validateIntakeCheckpoint(root, observed.value)) {
      fail("INTAKE-CHECKPOINT-MALFORMED", "prior scoped intake checkpoint is malformed");
    }
    matches.push(candidate);
  }
  if (matches.length > 1) {
    fail("INTAKE-CHECKPOINT-AMBIGUOUS", "multiple scoped intake checkpoints match this repository root");
  }
  return matches.length === 1 ? matches[0] : null;
}

export function resolveIntakeCheckpointPaths({rootDir,repositoryCapability='local',spawn=defaultGitSpawn,create=false,forceScoped=false}={}) {
 const root=physicalRoot(rootDir),selected=resolveOnboardingIntakeScope(root,repositoryCapability,{create:false,spawn});
 const scoped=intakePathsForDirectory(root,selected.directory),legacy=intakePathsForDirectory(root,selected.legacyDirectory);
 const current=readIntakeCheckpointRaw(scoped.checkpoint);
 if(current.status==='present'){if(!validateIntakeCheckpoint(root,current.value))fail('INTAKE-CHECKPOINT-MALFORMED','selected intake is malformed');return scoped;}
 const priorScoped=findPriorScopedIntakePaths(root,selected.legacyDirectory,selected.directory);
 if(priorScoped!==null)return priorScoped;
 const prior=readIntakeCheckpointRaw(legacy.checkpoint);
 if(prior.status==='present'){
  if(!validateIntakeCheckpoint(prior.value?.root,prior.value))fail('INTAKE-CHECKPOINT-MALFORMED','legacy intake is unresolved');
  if(prior.value.root===root&&!forceScoped)return legacy;
 }
 if(create)resolveOnboardingIntakeScope(root,repositoryCapability,{create:true,spawn});return scoped;
}

export function readOnboardingIntakeCheckpoint({
  rootDir, repositoryCapability = "local", spawn = defaultGitSpawn,
} = {}) {
  const paths = resolveIntakeCheckpointPaths({ rootDir, repositoryCapability, spawn, create: false });
  const observed = readIntakeCheckpointRaw(paths.checkpoint);
  if (observed.status === "present" && !validateIntakeCheckpoint(paths.root, observed.value)) {
    fail("INTAKE-CHECKPOINT-MALFORMED", "intake checkpoint is malformed");
  }
  return { paths, ...observed };
}

// NVA-INTAKESPECS-1 (PO decision 2026-08-27). The generated design package is written
// straight into `specs/<featureId>/` -- the location ADR-0045 and roles/elephant.md already
// name -- instead of a separate `project/.onboarding-staging/` holding area.
//
// The holding area was not merely a misplaced directory. It created a second, parallel notion
// of "the design documents", which produced three defects at once, all observed live on
// 2026-08-27: the plan-approval route bound the pre-authority draft AS the authority while
// its own banner said it must not be (backlog:
// 2026-08-27-plan-approval-binds-a-staging-draft-as-project-authority.md); GS-15 then had to
// protect that directory from the very agent whose job was to author it, which deadlocked the
// greenfield happy path until NVA-GS15-1 stood the rule down again; and a promotion step
// existed on one route and not the other, so which route a project took decided whether the
// PRD/Spec quality bar applied at all. Writing to the real location from the start removes the
// distinction instead of adding a guard against getting it wrong.
export function intakeDesignDirname(featureId) {
  return `specs/${featureId}`;
}

// Stable across every regeneration: createdAt is written once by
// defaultIntakeCheckpoint() and never rewritten by any mutation (SSa.1/SSa.2),
// so re-deriving the same checkpoint at any later revision always yields the
// same featureId -- staging never accumulates orphaned prd_<old-id>.md files
// as later captures/answers change the checkpoint's other fields. Design SSb
// names "prd_<id>.md" without resolving where <id> comes from; this
// derivation is the implementation-time design choice that resolves it
// (reported as a deviation, per the briefing's stop-condition guidance).
export function deriveIntakeFeatureId(checkpoint) {
  return `onboarding-${sha256(Buffer.from(checkpoint.createdAt, "utf8")).slice(0, 12)}`;
}

// Wave 4 onboarding coordinator, step 5 (design SSa.5 point 5, SSc.3,
// NVA-W5-COORD-STEP5-1). `bootstrap-bind-plan`/`bootstrap-bind-apply`: a thin
// adapter over planOnboardingKickoffPromotion/applyOnboardingKickoffPromotion
// (SS0's central choice -- the binder is reused near-verbatim, never
// reimplemented). Every input (profile/featureId/planPath/prdPath/specPath/
// designInputPath) is DERIVED from the already-durable intake checkpoint and
// its step-4-generated staging paths -- never caller-supplied -- so the CLI
// surface is `--root [--runner] [--plan-sha256] [--activate]` only, mirroring
// intake-generate-plan/apply's own precedent rather than kickoff-promote's
// wider --profile/--id/--*-path flag set.
export function resolveBootstrapBindInputs({ rootDir, repositoryCapability = "local", spawn = defaultGitSpawn } = {}) {
  const observed = readOnboardingIntakeCheckpoint({ rootDir, repositoryCapability, spawn });
  if (observed.status !== "present") {
    fail("BOOTSTRAP-BIND-PRECONDITION", "coordinator-sourced binding requires an existing intake checkpoint, and none is readable from here. If onboarding already recorded one, this boundary cannot see it (a sandbox has no access to the private checkpoint): run this same command at the boundary its executionBoundary names. Otherwise complete the intake steps first.");
  }
  const checkpoint = observed.value;
  if (checkpoint.transactionState !== "generated") {
    fail("BOOTSTRAP-BIND-PRECONDITION", "coordinator-sourced binding requires transactionState generated (run intake-generate-apply first)");
  }
  if (!PROMOTION_PROFILES.has(checkpoint.values.profile)) {
    fail("BOOTSTRAP-BIND-PRECONDITION", "coordinator-sourced binding requires a profile already recorded on the checkpoint; run: node plugins/pipeline-core/scripts/project-onboarding-v3.mjs intake-consent-apply --root <project-dir> --granted --profile <epic|feature|mini> --activate");
  }
  const featureId = deriveIntakeFeatureId(checkpoint);
  const designDirectory = intakeDesignDirname(featureId);
  const prdPath = `${designDirectory}/prd_${featureId}.md`;
  const specPath = `${designDirectory}/spec.md`;
  const designInputPath = `${designDirectory}/design-input.md`;
  return {
    root: observed.paths.root, profile: checkpoint.values.profile, featureId,
    planPath: prdPath, prdPath, specPath, designInputPath,
  };
}

// NVA-D-ACKASK (backlog:
// 2026-08-28-the-guided-init-ends-in-an-error-where-it-should-ask-the-po.md):
// buildKickoffPromotionPlan()'s KICKOFF-PROMOTION-PRD-ACKNOWLEDGEMENT-MARKER-MISSING
// refusal is the correct fail-closed floor for a caller that runs
// bootstrap-bind-plan directly, but a caller following v4Inspection's own
// nextAction protocol (project-onboarding-v3.mjs) needs to know BEFORE
// naming that command whether it can succeed -- the same reason every other
// human decision in that protocol arrives as a `collect-input` action instead
// of a raw refusal. This is the read-only observation that decides it: is the
// marker present, and if not, what artifact identity (path + digest) should
// the resulting ask name. It writes nothing, and must never be extended to --
// the marker is the PO's own act; po-gate-authority.mjs's own
// ACKNOWLEDGEMENT_REPAIR text draws exactly this line for the still-freely-
// editable, pre-bind case this observes.
export function observeBootstrapBindAcknowledgement({
  rootDir, repositoryCapability = "local", spawn = defaultGitSpawn,
} = {}) {
  const resolved = resolveBootstrapBindInputs({ rootDir, repositoryCapability, spawn });
  const prd = observeOptionalProjectFile(resolved.root, resolved.prdPath, "promotion PRD");
  if (prd.status !== "present") {
    fail("BOOTSTRAP-BIND-PRECONDITION", "coordinator-sourced binding requires an existing staging PRD; run: node plugins/pipeline-core/scripts/project-onboarding-v3.mjs intake-generate-apply --root <project-dir> --plan-sha256 <sha256> --activate");
  }
  const spec = observeOptionalProjectFile(resolved.root, resolved.specPath, "promotion specification");
  if (spec.status !== "present") {
    fail("BOOTSTRAP-BIND-PRECONDITION", "coordinator-sourced binding requires an existing staging specification; run: node plugins/pipeline-core/scripts/project-onboarding-v3.mjs intake-generate-apply --root <project-dir> --plan-sha256 <sha256> --activate");
  }
  const acknowledged = [...prd.raw.toString("utf8").matchAll(PRD_ACKNOWLEDGEMENT_MARKER)].length === 1;
  return {
    acknowledged,
    // Kept as an explicit false for old callers that read the field.  A
    // generated draft is no longer exempt: the acknowledgement binds the
    // exact design artefacts that may enter implementation.
    exempt: false,
    prd: { path: resolved.prdPath, sha256: prd.sha256 },
    spec: { path: resolved.specPath, sha256: spec.sha256 },
  };
}
