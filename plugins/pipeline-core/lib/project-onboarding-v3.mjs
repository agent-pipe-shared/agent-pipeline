// SPDX-License-Identifier: SUL-1.0

import { randomBytes } from "node:crypto";
import { CONSUMER_VERIFY_ADAPTER } from "./consumer-verify.mjs";
import { CONSUMER_VERSION_INITIAL } from "./consumer-release.mjs";
import { initialGreenfieldAgentEntryTarget, initialGreenfieldDecisionRecordTargets, initialGreenfieldMapTargets, initialGreenfieldProjectDocTargets } from "./architecture-map-scaffold.mjs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isSuccessfulSpawn } from "./successful-spawn.mjs";
import { applyOnboardingContinuityRepair, planOnboardingContinuityRepair, readOnboardingIntakeCheckpoint } from "./onboarding-continuity.mjs";
import { intakeGitAuthor, PROJECT_ONBOARDING_INITIAL_ANSWERS_RECEIPT_SCHEMA } from "./project-onboarding-v3-author-identity.mjs";
import { applyRunnerProfileMigrationV3, inspectRunnerProfileMigrationV3, planRunnerProfileMigrationV3, renderCanonicalV3Manifest } from "./runner-profile-migration-v3.mjs";
import { validatePipelineUserV3 } from "./runner-profiles-v3.mjs";
import { loadManifest, validateManifest } from "./manifest.mjs";
import { parseYaml } from "./yaml-lite.mjs";
import { planRuntimeProjectionV3 } from "./runtime-projection-v3.mjs";
import { prepareRuntimeRestartBinding, persistRestartBarrier, removeRestartBarrierCas, requiresNativeRuntimeReadback } from "./codex-onboarding-runtime.mjs";
import { NEUTRAL_CALIBRATION, NEUTRAL_MANIFEST } from "./project-authority.mjs";
import { CRITICAL_HUMAN_PROOF_POLICY_PATH } from "./critical-human-proof-policy.mjs";
import { ONBOARDING_ATTRIBUTES_PATH, ONBOARDING_BACKLOG_README_PATH, ONBOARDING_IGNORE_PATH, ONBOARDING_LICENSES_PATH, ONBOARDING_PROOF_POLICY_PATH, ONBOARDING_README_PATH, ONBOARDING_SOURCE_PATH, ONBOARDING_TELEMETRY_COSTS_PATH, ONBOARDING_VERIFY_ADAPTER_PATH, ONBOARDING_VERSION_PATH } from "./onboarding-scaffold-paths.mjs";
import { clearConsentMarker } from "./onboarding-consent-marker.mjs";
import { readGovernanceEnrollmentRetirement, governanceEnrollmentRecoveryAction, observeGovernanceScope, planGovernanceScopeDecision, applyGovernanceScopeDecision } from "./governance-scope.mjs";
import { MANIFEST_REPAIR_SCHEMA, ONBOARDING_SCRIPT, REINSTALL_PLAN_SCHEMA, SCHEMA, SOURCE, SOURCE_RECOVERY_SCHEMA, commandAction, deps, describe, diagnostic, directoryIdentity, fileIdentity, freshBaselines, lifecycleArgv, lifecycleDiagnostic, readBoundPhysicalFile, safePath, safeRoot, sameIdentity, sha256, stable } from "./project-onboarding-v3-core.mjs";
import { manifestParentIdentity, planProjectOnboardingManifestRepair } from "./project-onboarding-v3-recovery-core.mjs";
import { AUTHENTICATED, INTAKE_COORDINATOR_STATUSES, PARTIAL_AUTHORITY_PLAN_SCHEMA, PLAN_SCHEMA, PROJECT_ATTRIBUTES_SEED, PROJECT_IGNORE_SEED, PROJECT_TELEMETRY_COSTS_SEED, REINSTALL_AFTER_UNINSTALL, SHA256_RE, freshIntent, planProjectPartialAuthorityAdoption, reinstallProjectionBaselines, renderYaml, replaceFileBytes, requireRunner } from "./project-onboarding-v3-c34-1.mjs";
import { buildReinstallAfterUninstall, fsyncDirectory, greenfieldScaffoldDecision, greenfieldScaffoldDiagnostics, ownsPublishedOutput, planProjectOnboardingReinstall, probeSelectedRuntimeTargets, runnerPermissionsReadback, sameDirectoryIdentity, withRunnerPermissionsReadback } from "./project-onboarding-v3-c34-2.mjs";
import { gitCapability, legacyInspection, lifecycleResult, requireProjectOnboardingLifecycleStatus, runtimeFailureResult, runtimeTargetReadOnlyResult } from "./project-onboarding-v3-c34-3.mjs";
import { PROJECT_ONBOARDING_BASE_RESULT_KEYS, collectOperatorContinuityAuthorityAction, intakeConsentAction, lifecyclePlanDigest } from "./project-onboarding-v3-c34-4.mjs";
import { designToImplementationHandoverAction, ensureTargetParents, firstRestartBoundPlanDigest, firstRestartIntakeBoundary, rollback, sourceRecoveryCategory } from "./project-onboarding-v3-c34-5.mjs";
import { applyProjectOnboardingV3 } from "./project-onboarding-v3-c34-6.mjs";
import { ENROLLMENT_GIT_CREATION_SCHEMA, v4Inspection } from "./project-onboarding-v3-c34-7.mjs";
import { ENROLLMENT_GIT_PLANS, enrollmentGitBarrier, enrollmentGitCreationRefusal, enrollmentGitRetainedSnapshot, planEnrollmentGitCreation, publishEnrollmentGitBarrier, publishEnrollmentGitRemovalMarker, withAllPendingOnboardingAsksAttached, withEnrollmentGitCreationLock, withPendingOnboardingAsksOnNextActionOnly } from "./project-onboarding-v3-c34-8.mjs";

export { PROJECT_ONBOARDING_INITIAL_ANSWERS_RECEIPT_PATH, PROJECT_ONBOARDING_VERIFY_COMMAND_PLACEHOLDER, planProjectPartialAuthorityAdoption } from "./project-onboarding-v3-c34-1.mjs";
export { CLEANUP_RECOVERY_DEFERRED_MESSAGE, GREENFIELD_WALK_BOUNDS, PROJECT_ONBOARDING_READY_ONLY_RESULT_KEYS, RUNNER_PERMISSIONS_TARGET, classifyGreenfieldWalk, expectedPipelineScriptsRunnerAllowlistEntries, freshCalibrationBytes, pipelineScriptsRunnerAllowlistEntries, planProjectOnboardingReinstall, runnerPermissionCarryforwardAction } from "./project-onboarding-v3-c34-2.mjs";
export { CLEANUP_RECOVERY_DEFERRED_GUIDANCE, PROJECT_ONBOARDING_LIFECYCLE_STATUSES, READY_RESULT_WARNING_CODES, foreignDescriptorResidueWarning, legacyStateEmptyLeftoverWarning, partialCleanupRecoveryResultCore, renderProjectOnboardingAction, requireProjectOnboardingLifecycleStatus, shellWord } from "./project-onboarding-v3-c34-3.mjs";
export { ADVISOR_EXPORT_FOLDED_GUIDANCE, INITIAL_ROUND_INTAKE_CONSENT_CLAUDE_GUIDANCE, INITIAL_ROUND_INTAKE_CONSENT_GUIDANCE, INITIAL_ROUND_INTAKE_CONSENT_MATERIAL_GUIDANCE, PO_AUTHORITY_REBIND_UNAVAILABLE_DIAGNOSTICS, PROJECT_ONBOARDING_BASE_RESULT_KEYS, REMOTE_PUSH_PLANNED_GUIDANCE, REMOTE_PUSH_PLANNED_QUESTION, applyProjectOnboardingIntakeCapture, boundedOpaqueCopyCommand, intakeCaptureAction, variableBoundCopyCommand } from "./project-onboarding-v3-c34-4.mjs";
export { withFieldsAtOnce } from "./project-onboarding-v3-c34-5.mjs";
export { applyProjectOnboardingV3 } from "./project-onboarding-v3-c34-6.mjs";
export { ENROLLMENT_GIT_CREATION_SCHEMA, applyProjectOnboardingManifestRepairV4 } from "./project-onboarding-v3-c34-7.mjs";
export { applyProjectOnboardingKickoffPromotionV4, applyProjectOnboardingKickoffV4, applyProjectRemoteAdoptionV4, planEnrollmentGitCreation, planProjectOnboardingKickoffPromotionV4, planProjectOnboardingKickoffV4, planProjectRemoteAdoptionV4, withReaskRefusals } from "./project-onboarding-v3-c34-8.mjs";
export { freshCriticalHumanProofPolicyBytes, freshGateChapter, freshManifestBytes, freshSettingsJsonBytes, observeLocalTrustAnchorPointer } from "./project-onboarding-v3-core.mjs";
export { planProjectOnboardingManifestRepair, planProjectOnboardingManifestRepairV4, planProjectOnboardingSourceRecoveryV4 } from "./project-onboarding-v3-recovery-core.mjs";
export { EVIDENCE_LINGUIST_ATTRIBUTE_LINES, appendEvidenceLinguistAttributes } from "./onboarding-scaffold-paths.mjs";

// Behavioural seam for the criterion-bound AC-174 pin: the handover decision is exercised through the
// real function with the module's existing `fs.inspectArchitectureDesign` injection, not by reading source text.
export { designToImplementationHandoverAction };

export { PROJECT_ONBOARDING_INITIAL_ANSWERS_RECEIPT_SCHEMA, intakeGitAuthor };

export function applyProjectPartialAuthorityAdoption({ rootDir = process.cwd(), profile = null, source = null, runner, planSha256, activate = false, deps: overrides = {} } = {}) {
  requireRunner(runner, "applyProjectPartialAuthorityAdoption");
  const fs = deps(overrides);
  if (!activate || !SHA256_RE.test(planSha256 ?? "")) return { schema: PARTIAL_AUTHORITY_PLAN_SCHEMA, status: "activation-required", diagnostics: [diagnostic("$.activate", "activation_required", "apply requires explicit activation", "review the digest-bound plan and pass --activate")] };
  const plan = planProjectPartialAuthorityAdoption({ rootDir, profile, source, runner, deps: fs });
  if (plan.status !== "ready" || plan.planSha256 !== planSha256) return { schema: PARTIAL_AUTHORITY_PLAN_SCHEMA, status: "invalid-plan", root: plan.root, diagnostics: [diagnostic("$.planSha256", "plan_digest_mismatch", "the supplied plan digest is not current", "run the read-only partial-authority plan again")] };
  const root = plan.root; const created = []; const createdDirectories = [];
  try {
    const intent = freshIntent(runner, fs); const baselines = freshBaselines(intent, { rootDir: root, fs });
    const bytes = new Map([[SOURCE, renderYaml(intent)], [".claude/pipeline.yaml", baselines[".claude/pipeline.yaml"].bytes], [NEUTRAL_MANIFEST, baselines[NEUTRAL_MANIFEST].bytes], [CRITICAL_HUMAN_PROOF_POLICY_PATH, baselines[CRITICAL_HUMAN_PROOF_POLICY_PATH].bytes]]);
    for (const target of plan.targets) {
      const path = safePath(root, target.path, fs);
      if (fs.existsSync(path)) throw new Error(`target appeared during activation: ${target.path}`);
      ensureTargetParents(root, path, createdDirectories, fs);
      fs.writeFileSync(path, bytes.get(target.path), { encoding: "utf8", flag: "wx", mode: 0o600 });
      const identity = fileIdentity(fs.lstatSync(path)); if (!identity) throw new Error(`created target identity is unavailable: ${target.path}`);
      // The digest is recorded from the bytes actually written, not re-read
      // from disk: `rollback()` deletes only what still IS these bytes, and a
      // re-read could adopt foreign content as this transaction's own
      // (NVA-B-ROUNDL-F4).
      created.push({ path, identity, sha256: sha256(bytes.get(target.path)) });
    }
    const after = inspectProjectOnboardingV3({ rootDir: root, deps: fs, runner });
    return { schema: PARTIAL_AUTHORITY_PLAN_SCHEMA, status: "applied", root, changes: plan.targets.map((target) => target.path), postInspection: after };
  } catch (error) {
    const failures = rollback(root, created, createdDirectories, null, null, false, fs);
    return { schema: PARTIAL_AUTHORITY_PLAN_SCHEMA, status: failures.length ? "rollback-failed" : "rolled-back", root, diagnostics: [diagnostic("$.transaction", failures.length ? "rollback_failed" : "apply_failed", error.message, "repair the root and run the typed plan again")] };
  }
}

function applyReinstallAfterUninstall(built, fs, runner) {
  const { plan, writes, restores } = built; const root = plan.root;
  const written = []; const created = [];
  let governanceReenrolled = false;
  try {
    for (const write of writes) {
      const path = safePath(root, write.path, fs);
      if (write.existed === false) {
        if (fs.existsSync(path)) throw new Error(`preimage appeared: ${write.path}`);
        fs.mkdirSync(dirname(path), { recursive: true });
        fs.writeFileSync(path, write.afterBytes, { encoding: "utf8", flag: "wx", mode: write.mode });
        created.push(path);
      } else {
        if (sha256(readBoundPhysicalFile(path, fs)) !== write.beforeSha256) throw new Error(`preimage changed: ${write.path}`);
        replaceFileBytes(fs, path, write.afterBytes, write.mode); written.push({ path, previous: write.beforeBytes, mode: write.mode });
      }
    }
    // Read back: the files on disk must now be a fixpoint of the source under the same generator.
    const settled = planRuntimeProjectionV3(built.intent, { source: SOURCE, baselines: reinstallProjectionBaselines(root, built.intent, fs) });
    if (settled.status !== "ready" || settled.targets.some((target) => target.changed && writes.some((write) => write.path === target.path))) throw new Error("the regenerated files are not a fixpoint of the source");
    // Re-enroll governance from explicit-project-uninstall declined -> active BEFORE restoring
    // retained pipeline-state.json so enrollmentHistory does not treat the restored closedFeatures state as unretired history.
    let beforeScope = null;
    try { beforeScope = observeGovernanceScope({ rootDir: root }); } catch { beforeScope = null; }
    if (beforeScope?.state === "declined") {
      const decision = planGovernanceScopeDecision({ rootDir: root, decision: "enroll", by: "explicit-reinstall-after-uninstall" });
      const afterScope = applyGovernanceScopeDecision(decision, { activate: true, planSha256: decision.planSha256 });
      if (afterScope.state === "active") {
        governanceReenrolled = true;
      } else {
        let retired = null;
        try { retired = readGovernanceEnrollmentRetirement({ rootDir: root }); } catch { retired = null; }
        if (retired?.phase !== "pending") throw new Error(`governance re-enrollment failed (state=${afterScope.state})`);
      }
    }
    for (const restore of restores) {
      const path = safePath(root, restore.path, fs);
      fs.mkdirSync(dirname(path), { recursive: true });
      fs.writeFileSync(path, restore.bytes, { flag: "wx", mode: restore.mode }); created.push(path);
    }
  } catch (error) {
    const failures = [];
    if (governanceReenrolled) {
      try {
        const revert = planGovernanceScopeDecision({ rootDir: root, decision: "decline", by: "explicit-project-uninstall" });
        applyGovernanceScopeDecision(revert, { activate: true, planSha256: revert.planSha256 });
      } catch (rollbackError) { failures.push(rollbackError); }
    }
    for (const path of created.reverse()) try { fs.unlinkSync(path); } catch (rollbackError) { failures.push(rollbackError); }
    for (const entryWritten of written.reverse()) try { replaceFileBytes(fs, entryWritten.path, entryWritten.previous, entryWritten.mode); } catch (rollbackError) { failures.push(rollbackError); }
    return { schema: REINSTALL_PLAN_SCHEMA, case: REINSTALL_AFTER_UNINSTALL, status: failures.length ? "rollback-failed" : "rolled-back", root, diagnostics: [diagnostic("$.transaction", failures.length ? "reinstall_rollback_failed" : "reinstall_apply_failed", error.message, "inspect the project files named above before retrying")] };
  }
  const result = { schema: REINSTALL_PLAN_SCHEMA, case: REINSTALL_AFTER_UNINSTALL, status: "applied", root, uninstall: plan.uninstall, changes: writes.map((write) => write.path), restoredState: restores.map((restore) => ({ path: restore.path, sha256: restore.sha256 })), retainedState: plan.retainedState };
  if (typeof runner === "string" && runner.length > 0) {
    // The hooks, runner permissions and enrollment the uninstall also removed follow through the ordinary lifecycle:
    // the observation below names the controlling action that comes next.
    const postInspection = inspectProjectOnboardingV3({ rootDir: root, deps: fs, intent: "onboarding", runner });
    return { ...result, postInspection, nextAction: postInspection.nextAction ?? null };
  }
  return result;
}

export function applyProjectOnboardingReinstall({ rootDir = process.cwd(), planSha256, activate = false, runner = null, deps: overrides = {} } = {}) {
  const fs = deps(overrides);
  if (!activate || !SHA256_RE.test(planSha256 ?? "")) return { schema: REINSTALL_PLAN_SCHEMA, status: "activation-required" };
  const plan = planProjectOnboardingReinstall({ rootDir, deps: fs });
  if (plan.status !== "ready" || plan.planSha256 !== planSha256) return { schema: REINSTALL_PLAN_SCHEMA, status: "invalid-plan", root: plan.root };
  if (plan.case === REINSTALL_AFTER_UNINSTALL) {
    const built = buildReinstallAfterUninstall(plan.root, fs);
    if (built === null || built.plan.status !== "ready" || built.plan.planSha256 !== planSha256) return { schema: REINSTALL_PLAN_SCHEMA, status: "invalid-plan", root: plan.root };
    return applyReinstallAfterUninstall(built, fs, runner);
  }
  const archive = join(plan.commonDir, "agent-pipeline", "reinstall-quarantine", planSha256);
  const moved = [];
  try {
    fs.mkdirSync(archive, { recursive: true, mode: 0o700 });
    for (const target of plan.targets) {
      const source = safePath(plan.root, target.path, fs); const bytes = readBoundPhysicalFile(source, fs);
      if (sha256(bytes) !== target.before.sha256) throw new Error(`preimage changed: ${target.path}`);
      const destination = join(archive, target.path.replaceAll("/", "__"));
      if (fs.existsSync(destination)) throw new Error(`quarantine collision: ${target.path}`);
      fs.renameSync(source, destination); moved.push({ source, destination });
    }
    fs.writeFileSync(join(archive, "receipt.json"), `${JSON.stringify({ schema: REINSTALL_PLAN_SCHEMA, planSha256, targets: plan.targets })}\n`, { encoding: "utf8", flag: "wx", mode: 0o600 });
    return { schema: REINSTALL_PLAN_SCHEMA, status: "applied", root: plan.root, quarantine: { status: "private", planSha256 }, changes: plan.targets.map((target) => target.path) };
  } catch (error) {
    const failures = [];
    for (const entry of moved.reverse()) try { if (!fs.existsSync(entry.source) && fs.existsSync(entry.destination)) fs.renameSync(entry.destination, entry.source); } catch (rollbackError) { failures.push(rollbackError); }
    return { schema: REINSTALL_PLAN_SCHEMA, status: failures.length ? "rollback-failed" : "rolled-back", root: plan.root, diagnostics: [diagnostic("$.transaction", failures.length ? "reinstall_rollback_failed" : "reinstall_apply_failed", error.message, "inspect the private quarantine before retrying")] };
  }
}

// A seeded verify command that FAILS until a human replaces it, and says what
// to replace and where. See the comment on the calibration baseline below.
const UNCONFIGURED_VERIFY = "node -e \"console.error('pipeline: the verify contract of this project is not configured. Replace the verify command in project/pipeline.json with the real verification command for this project (for example its test suite), then run verify again.'); process.exit(1)\"";

// pipeline.ready-gate-keys-derived-from-producer: exported so a consumer's
// own accepted-key check (project-onboarding-ready-gate.mjs) can ask this
// module what shape its one shared v4 envelope builder actually returns,
// instead of hand-typing a duplicate list that silently drifts behind it --
// twice, confirmed live (backlog:
// pipeline.ready-gate-hand-maintained-shape-mirror). Calling the real
// builder above with harmless placeholder arguments and reading its own key
// set back is derivation, not restatement: any key added to or removed from
// `lifecycleResult`'s object literal above changes this automatically, with
// no second list to keep in sync.
export { lifecycleResult as buildProjectOnboardingLifecycleResult };

/** Read-only diagnosis of a V4 source transition. */
export function planProjectOnboardingSourceRecovery({ rootDir = process.cwd(), runner, deps: overrides = {} } = {}) {
  requireRunner(runner, "planProjectOnboardingSourceRecovery");
  const fs = deps(overrides);
  let root = null; let sourceSha256 = null; let sourceKind = null; let migrationPlan = null;
  try {
    root = safeRoot(rootDir, fs);
    const sourcePath = safePath(root, SOURCE, fs);
    if (fs.existsSync(sourcePath)) {
      const bytes = fs.readFileSync(sourcePath);
      sourceSha256 = sha256(bytes);
      const migrated = inspectRunnerProfileMigrationV3({ rootDir: root, deps: fs });
      if (migrated.status === "ready") {
        sourceKind = migrated.sourceKind;
        migrationPlan = planRunnerProfileMigrationV3({
          rootDir: root,
          deps: fs,
          initializeMissingRuntimeForSlimV3: true,
        });
      } else if (migrated.status === "recovery-required") {
        migrationPlan = migrated;
      }
    }
  } catch { /* diagnosis remains terminal and side-effect free */ }
  let inspected;
  try { inspected = inspectProjectOnboardingV3({ rootDir, deps: fs, intent: "onboarding", runner }); }
  catch (error) { inspected = { status: "unsafe", diagnostics: [diagnostic("$.root", "source_unavailable", error.message, "repair the physical root")] }; }
  const category = sourceRecoveryCategory(inspected, sourceKind, migrationPlan);
  const terminal = ["invalid-authority", "unsupported-source-transition", "unavailable-evidence"].includes(category);
  const action = terminal ? null : commandAction([ONBOARDING_SCRIPT, "inspect", "--root", root ?? resolve(rootDir), "--intent", "onboarding"], false, false, SCHEMA, [SCHEMA]);
  const plan = { schema: SOURCE_RECOVERY_SCHEMA, status: terminal ? "unrepairable" : "ready", root, category, sourceSha256, nextAction: action, diagnostics: inspected.diagnostics ?? [] };
  return plan;
}

export function applyProjectOnboardingManifestRepair({ rootDir = process.cwd(), runner, planSha256, activate = false, deps: overrides = {} } = {}) {
  requireRunner(runner, "applyProjectOnboardingManifestRepair");
  if (!activate) return { schema: MANIFEST_REPAIR_SCHEMA, status: "activation-required", diagnostics: [diagnostic("$.activate", "activation_required", "apply requires explicit activation", "review the plan and pass --activate")] };
  const fs = deps(overrides); const plan = planProjectOnboardingManifestRepair({ rootDir, deps: fs });
  if (plan.status !== "ready" || plan.planSha256 !== planSha256) return { schema: MANIFEST_REPAIR_SCHEMA, status: "invalid-plan", root: plan.root, diagnostics: [diagnostic("$.planSha256", "plan_digest_mismatch", "the supplied plan digest is not current", "run plan-manifest-repair again")] };
  const root = safeRoot(rootDir, fs); const target = safePath(root, ".claude/pipeline.yaml", fs); const parentPath = dirname(target);
  let temp = null; let tempIdentity = null; let tempSha256 = null;
  let published = null; let publishedIdentity = null;
  try {
    const sourceNow = fs.readFileSync(safePath(root, SOURCE, fs), "utf8");
    if (sha256(sourceNow) !== plan.source.sha256) throw new Error("source bytes changed since planning");
    if (fs.existsSync(target)) throw new Error("manifest target appeared before publication");
    const parentNow = manifestParentIdentity(root, fs);
    if (JSON.stringify(parentNow) !== JSON.stringify(plan.parent)) throw new Error("manifest target parent changed since planning");
    temp = join(parentPath, `.pipeline-manifest-repair-${randomBytes(12).toString("hex")}.tmp`);
    const canonical = renderCanonicalV3Manifest({ rootDir: root, deps: fs });
    if (canonical.status !== "ready" || canonical.sha256 !== plan.generated.sha256) throw new Error("generated manifest changed since planning");
    const generated = canonical.bytes;
    fs.writeFileSync(temp, generated, { encoding: "utf8", flag: "wx", mode: 0o600 });
    // NVA-B-ROUNDN F-B: bind the temporary the moment it exists. `generated` is
    // the exact byte string just written to it, so the rollback below can decide
    // its delete on content instead of on the path alone.
    tempIdentity = fileIdentity(fs.lstatSync(temp));
    if (!tempIdentity) throw new Error("manifest temporary identity is unavailable");
    tempSha256 = sha256(generated);
    const tempFd = fs.openSync(temp, "r");
    try { fs.fsyncSync(tempFd); } finally { fs.closeSync(tempFd); }
    fs.fsyncDirectory?.(parentPath);
    fs.linkSync(temp, target);
    // NVA-B-UNLINK-1: assigned the instant the target is live, not after the
    // temporary's own removal succeeds. A throwing `unlinkSync(temp)` below
    // must not leave the catch believing nothing was published while the
    // target is in fact live at `target` -- the defect this binds shut.
    published = target;
    fs.unlinkSync(temp);
    temp = null;
    publishedIdentity = fileIdentity(fs.lstatSync(target));
    if (!publishedIdentity) throw new Error("published manifest identity unavailable");
    if (sha256(fs.readFileSync(safePath(root, SOURCE, fs), "utf8")) !== plan.source.sha256) throw new Error("source bytes changed after publication");
    if (JSON.stringify(manifestParentIdentity(root, fs)) !== JSON.stringify(plan.parent)) throw new Error("manifest target parent changed after publication");
    if (!sameIdentity(publishedIdentity, target, fs)) throw new Error("manifest target identity changed after publication");
    const readback = loadManifest(root);
    if (readback.status !== "ok") throw new Error("post-apply manifest readback was not valid");
    const inspection = (fs.inspectProjectOnboardingV3 ?? inspectProjectOnboardingV3)({ rootDir: root, deps: fs, intent: "bootstrap", runner });
    if (inspection.status !== "ready") throw new Error("post-apply V4 readback was not ready");
    return { schema: MANIFEST_REPAIR_SCHEMA, status: "ready", root, planSha256, readback: { schema: SCHEMA, status: inspection.status, manifestSha256: sha256(generated) }, diagnostics: inspection.diagnostics ?? [] };
  } catch (error) {
    // NVA-B-ROUNDN F-B: this delete used to be decided by nothing at all -- not
    // content, not even identity -- while the line below it already bound its
    // own. Identity alone would not have been enough either: under inode reuse
    // it is exactly what matches the file that replaced our temporary (see
    // `ownsPublishedOutput()`'s docblock). The temporary's bytes are known
    // exactly, so ownership is decided on content; anything else is foreign and
    // is left in place.
    if (temp && tempIdentity && tempSha256) { try { if (ownsPublishedOutput(tempIdentity, tempSha256, temp, fs)) fs.unlinkSync(temp); } catch {} }
    if (published && publishedIdentity) { try { if (ownsPublishedOutput(publishedIdentity, plan.generated.sha256, published, fs)) fs.unlinkSync(published); } catch {} }
    // NVA-B-UNLINK-1: a throwing `unlinkSync(temp)` right above (immediately
    // after a successful `linkSync`) leaves `published` set but
    // `publishedIdentity` unavailable -- nlink is still 2 while the temporary
    // stays linked, so `ownsPublishedOutput()` above correctly refuses to
    // delete it (that refusal is the existing content-bound delete discipline,
    // untouched). What must not stay hardcoded is the status: it is read off
    // the target's own current bytes rather than assumed from merely having
    // reached this catch. Only when the target no longer holds this
    // transaction's own generated content is "rolled-back" true.
    let stillPublished = false;
    if (published) {
      try {
        stillPublished = fs.existsSync(published) && sha256(fs.readFileSync(published, "utf8")) === plan.generated.sha256;
      } catch { stillPublished = false; }
    }
    return {
      schema: MANIFEST_REPAIR_SCHEMA,
      status: stillPublished ? "rollback-failed" : "rolled-back",
      root,
      diagnostics: [diagnostic(
        "$.transaction",
        stillPublished ? "rollback_failed" : "apply_failed",
        stillPublished ? `${error.message} (the manifest target is still published; rollback could not confirm removal)` : error.message,
        stillPublished ? "inspect the published manifest target directly before any readiness claim" : "repair the target and replan",
      )],
    };
  }
}

/**
 * PHX-WP-ONBOARDING-CONSENT-LOCK: the onboarding-consent marker's one
 * genuine-completion call site. `intent === "session"` is the exact intent
 * guard-lifecycle-ready.mjs's `requireProjectOnboardingReady` uses to gate
 * real Write/Edit and Bash/PowerShell admission, so a `ready` result here,
 * for that intent, IS this codebase's own existing definition of "onboarding
 * actually complete" -- regardless of which apply/recovery path produced it.
 * Clearing is best-effort and never allowed to affect this function's own
 * return value: a marker that fails to clear simply stays blocking, which is
 * safe for the marker's purpose (never a bypass), and inspect() itself must
 * stay a reliable read no matter what the marker's filesystem state is.
 */
export function inspectProjectOnboardingV3({ rootDir = process.cwd(), deps: overrides = {}, intent = "onboarding", runner } = {}) {
  requireRunner(runner, "inspectProjectOnboardingV3");
  const fs = deps(overrides);
  // NVA-V13-ASKWINDOW: an onboarding ask whose condition is still true used
  // to surface ONLY through the single `apply-portable-seed` call that
  // happened to publish it -- every other reader of this function, including
  // an ordinary `inspect`, saw the raw v4Inspection() with no ask attached,
  // even when the underlying condition (a missing author identity, an
  // unconfigured verify command, ...) was still true. See
  // `withPendingOnboardingAsksOnNextActionOnly()`'s own comment for why this
  // merges only into `nextAction.pendingAsks` rather than reusing the
  // apply-portable-seed path's raw per-field side channels.
  const result = withRunnerPermissionsReadback(
    withPendingOnboardingAsksOnNextActionOnly(v4Inspection(rootDir, fs, intent, runner), fs),
    fs,
  );
  // A rejected physical layout has no admitted enrollment owner to inspect.
  if (result.root === null || result.status === "unsafe") return result;
  const enrollmentResult=Object.fromEntries(PROJECT_ONBOARDING_BASE_RESULT_KEYS.map(key=>[key,result[key]]));
  let retired;try{retired = readGovernanceEnrollmentRetirement({rootDir: result.root ?? rootDir});}catch(error){
    if(error.code==="GS-RETIREMENT-READBACK-EMPTY"){
      const root=result.root??rootDir;
      return {...enrollmentResult,status:requireProjectOnboardingLifecycleStatus("enrollment-history-recovery-required"),
        diagnostics:[...result.diagnostics,diagnostic("$.enrollmentRetirement",error.code,"the read-only retirement writer returned no host readback","repeat the exact inspection at the host boundary; do not assume enrollment history is absent")],
        nextAction:{kind:"external-operator",executable:process.execPath,
          argv:[fileURLToPath(new URL("../scripts/project-onboarding-v3.mjs",import.meta.url)),"inspect","--root",root,"--intent",intent,"--runner",runner],
          executionBoundary:"host-authorized-wsl",mutation:false,requiresConfirmation:false,
          expected:{schema:SCHEMA,statuses:["enrollment-history-recovery-required","ready","partial","intake-required","enrollment-retirement-required","enrollment-activation-required"]},
          guidance:"Run this exact read-only inspection at the host boundary. A blank nested-process readback cannot prove that enrollment history is absent; do not approve, activate, or skip a gate from this result."}};
    }
    if(!["GS-NONGIT-RETAINED-HISTORY","GS-HOST-MANAGED-RETAINED-HISTORY"].includes(error.code))throw error;
    return {...enrollmentResult,status:requireProjectOnboardingLifecycleStatus("enrollment-history-recovery-required"),nextAction:governanceEnrollmentRecoveryAction({rootDir:result.root??rootDir,runner})};
  }
  if (retired !== null && retired.phase !== "active") {
    const checkpoint = readOnboardingIntakeCheckpoint({rootDir: result.root ?? rootDir});
    if (retired.phase !== "pending") return {...enrollmentResult, status: requireProjectOnboardingLifecycleStatus("enrollment-retirement-required"), nextAction: {kind: "command", executable: process.execPath, argv: [fileURLToPath(new URL("../scripts/pipeline-state.mjs", import.meta.url)), "retire-enrollment", "--root", retired.root, "--scope-key", retired.scopeKey, "--barrier-sha256", retired.barrierSha256, "--by", retired.by],mutation:true,requiresConfirmation:true,expected:{schema:"pipeline.enrollment-retirement-result.v1",statuses:["retired"]}}};
    if (checkpoint.value?.retiredEnrollmentGenerationSha256 !== retired.generationSha256 || checkpoint.value.consent === null) return {...enrollmentResult, status: requireProjectOnboardingLifecycleStatus("intake-required"), nextAction: intakeConsentAction(result.root ?? rootDir, runner, checkpoint, [], null)};
    if (result.status === "ready") return {...enrollmentResult,status:requireProjectOnboardingLifecycleStatus("enrollment-activation-required"),nextAction:{kind:"command",executable:process.execPath,argv:[fileURLToPath(new URL("../scripts/pipeline-state.mjs",import.meta.url)),"activate-enrollment","--root",retired.root,"--scope-key",retired.scopeKey,"--barrier-sha256",retired.barrierSha256,"--by",retired.by],mutation:true,requiresConfirmation:true,expected:{schema:"pipeline.enrollment-retirement-result.v1",statuses:["active"]}}};
  }
  if (intent === "session" && result?.status === "ready") {
    try {
      clearConsentMarker({ rootDir: result.root ?? rootDir, reason: "onboarding-complete" });
    } catch {
      // Never let a marker-clear failure surface through inspect()'s contract.
    }
  }
  return result;
}

export function planProjectOnboardingV3({ rootDir = process.cwd(), deps: overrides = {}, runner } = {}) {
  const fs = deps(overrides); const inspected = legacyInspection(rootDir, fs);
  if (!["fresh", "fresh-host-managed", "existing-unmanaged"].includes(inspected.status)) return { schema: PLAN_SCHEMA, status: inspected.status, root: inspected.root, diagnostics: inspected.diagnostics, targets: [], greenfieldScaffold: greenfieldScaffoldDecision(inspected.status, inspected.root, fs), requiresExplicitActivation: true };
  const hostManaged = inspected.status === "fresh-host-managed";
  const git = hostManaged ? { ok: true, version: null } : gitCapability(fs, inspected.root);
  if (!git.ok) return { schema: PLAN_SCHEMA, status: "unsupported", root: inspected.root, diagnostics: [diagnostic("$.git", "git_initial_branch_unsupported", git.reason, "install Git 2.28 or newer before activation")], targets: [], requiresExplicitActivation: true };
  const intent = freshIntent(runner, fs); const validation = validatePipelineUserV3(intent);
  if (!validation.ok) return { schema: PLAN_SCHEMA, status: "invalid-authority", root: inspected.root, diagnostics: validation.errors, targets: [], requiresExplicitActivation: true };
  const baselines = freshBaselines(intent, { rootDir: inspected.root, hostManaged, fs });
  const manifest = validateManifest(parseYaml(baselines[NEUTRAL_MANIFEST].bytes), { rootDir: inspected.root });
  if (manifest.status !== "ok") return { schema: PLAN_SCHEMA, status: "invalid-projection", root: inspected.root, diagnostics: manifest.errors, targets: [], requiresExplicitActivation: true };
  // Only when the project has none. The apply below is create-only (`flag: "wx"`,
  // and it throws on a target that appeared during activation), so a project that
  // already owns a `.gitignore` is never touched -- it simply gets no such target.
  const seedsProjectIgnore = !(inspected.entries ?? []).includes(".gitignore");
  const seedsProjectAttributes = !(inspected.entries ?? []).includes(".gitattributes");
  // G20-42: the consumer release is a version tag, so the project carries a tracked VERSION from its first commit. Create-only like the ignore
  // seed: a project that already owns a VERSION keeps it, and an already-onboarded one gets it from `release-preflight-cli.mjs --init-version`.
  const seedsProjectVersion = !(inspected.entries ?? []).includes("VERSION");
  // C42 (Bank-Audit trail): create-only zero-dependency third-party-licenses.json seed so license-check runs cleanly without SKIPPED warnings.
  const seedsProjectLicenses = !(inspected.entries ?? []).some((name) => /^third-party-licenses\.json$/iu.test(name));
  // C92-A2 (greenfield run P2 #13): create-only telemetry/costs.md header seed so greenfield feature close does not hit telemetryEmpty.
  const seedsProjectTelemetry = !(inspected.entries ?? []).some((name) => /^telemetry$/iu.test(name));
  // Both scaffold producers answer only to a fresh classification. An `existing-unmanaged`
  // root that the bounded walk proves code-free is presented to them as `fresh`, so the
  // bytes stay identical to what the PRD gate and the design inspection compare against.
  const greenfieldScaffold = greenfieldScaffoldDecision(inspected.status, inspected.root, fs);
  const greenfieldFromWalk = inspected.status === "existing-unmanaged" && greenfieldScaffold.status === "planned";
  const scaffoldClassification = greenfieldFromWalk ? "fresh" : inspected.status;
  const agentEntry = initialGreenfieldAgentEntryTarget(scaffoldClassification);
  // C31 L5: the README and backlog skeletons are create-only and must never fail the apply (a `wx` collision rolls the whole onboarding back).
  // Any root README (any case, any extension) or backlog entry is the project's own, and the match is case-insensitive for case-insensitive filesystems.
  const existingRootNames = inspected.entries ?? [];
  const projectDocs = initialGreenfieldProjectDocTargets(scaffoldClassification).filter((target) =>
    !existingRootNames.some((name) => (target.path === ONBOARDING_README_PATH ? /^readme(\..*)?$/iu : /^backlog$/iu).test(name)));
  const internal = [
    ...initialGreenfieldMapTargets(scaffoldClassification),
    ...(agentEntry ? [agentEntry] : []), ...initialGreenfieldDecisionRecordTargets(scaffoldClassification), ...projectDocs,
    // C68 D12: the scaffold names written here come from lib/onboarding-scaffold-paths.mjs, the module the stage-0 commit check reads. A name that
    // drifted from its owner's baseline key fails loudly (`baselines[path]` is undefined); the other owners are pinned equal in the hook suite.
    ...[
      NEUTRAL_CALIBRATION,
      NEUTRAL_MANIFEST,
      ONBOARDING_PROOF_POLICY_PATH,
    ].map((path) => ({ path, bytes: baselines[path].bytes })),
    { path: ONBOARDING_SOURCE_PATH, bytes: renderYaml(intent) },
    { path: ONBOARDING_VERIFY_ADAPTER_PATH, bytes: CONSUMER_VERIFY_ADAPTER },
    ...(seedsProjectIgnore ? [{ path: ONBOARDING_IGNORE_PATH, bytes: PROJECT_IGNORE_SEED }] : []),
    ...(seedsProjectAttributes ? [{ path: ONBOARDING_ATTRIBUTES_PATH, bytes: PROJECT_ATTRIBUTES_SEED }] : []),
    ...(seedsProjectLicenses ? [{ path: ONBOARDING_LICENSES_PATH, bytes: '{\n  "dependencies": []\n}\n' }] : []),
    ...(seedsProjectTelemetry ? [{ path: ONBOARDING_TELEMETRY_COSTS_PATH, bytes: PROJECT_TELEMETRY_COSTS_SEED }] : []),
    ...(seedsProjectVersion ? [{ path: ONBOARDING_VERSION_PATH, bytes: `${CONSUMER_VERSION_INITIAL}\n` }] : []),
  ].sort((left, right) => {
    // Publish the physical map before its root entry pointer. The remaining
    // scaffold retains deterministic path order; apply uses this same array.
    const priority = (item) => item.path.startsWith("architecture/map/") ? 0 : item.path === "AGENTS.md" ? 1 : 2;
    return priority(left) - priority(right) || left.path.localeCompare(right.path);
  });
  const targets = internal.map((target) => ({
    path: target.path,
    // The project entry and ignore file are not compiled V3 runtime targets.
    kind: target.path === SOURCE
      ? "source"
      : (target.path === ".gitignore" || target.path === ".gitattributes" || target.path === "VERSION" || target.path === "third-party-licenses.json"
        ? (target.path === ".gitignore" ? "project-ignore" : (target.path === "VERSION" ? "project-version" : (target.path === "third-party-licenses.json" ? "project-licenses" : "project-attributes")))
        : (target.path === "AGENTS.md" ? "project-entry" : (target.path.startsWith("docs/adr/") ? "project-decision-records"
          : (target.path === ONBOARDING_README_PATH ? "project-readme" : (target.path === ONBOARDING_BACKLOG_README_PATH ? "project-backlog"
            : (target.path === ONBOARDING_TELEMETRY_COSTS_PATH ? "project-telemetry"
              : (target.path.startsWith("project/") ? "project-authority" : "runtime"))))))),
    before: describe(null),
    after: describe(target.bytes),
    changed: true,
  }));
  const initializesGit = !hostManaged && !inspected.entries.includes(".git");
  const plan = { schema: PLAN_SCHEMA, status: "ready", root: inspected.root, state: inspected.status, intentSha256: sha256(JSON.stringify(stable(intent))), git: hostManaged ? { mode: "host-managed", initialBranch: null, version: null, initializesGit: false } : { mode: "local", initialBranch: "main", version: git.version, initializesGit }, targets, changes: targets.map((target) => target.path), greenfieldScaffold, diagnostics: greenfieldScaffoldDiagnostics(greenfieldScaffold), runnerPermissions: runnerPermissionsReadback({ root: inspected.root, runner, repository: { mode: hostManaged ? "host-managed" : "local" }, fs }), requiresExplicitActivation: true, activation: { command: "apply --activate", createsGitRepository: initializesGit, createsCommit: false } };
  AUTHENTICATED.set(plan, { signature: JSON.stringify(plan), root: inspected.root, targets: internal, state: inspected.status, initializesGit, hostManaged, runner, greenfieldFromWalk });
  return plan;
}

function planLifecycle(rootDir, fs, operation, intent = "onboarding", runner, operatorAuthority = null) {
  const observed = v4Inspection(rootDir, fs, intent, runner);
  if (operation === "portable") {
    if (!["portable-seed-required", "adoption-required"].includes(observed.status)) return observed;
    const plan = planProjectOnboardingV3({ rootDir, deps: fs, runner: observed.runner });
    if (plan.status !== "ready") return observed;
    // The seed plan's own statement that no greenfield scaffold will be written is
    // surfaced here, where the PO reviews the plan before the digest-bound apply.
    const scaffoldNotes = (plan.diagnostics ?? []).map((entry) => lifecycleDiagnostic(entry.path, entry.code, entry.message, entry.guidance));
    return { ...observed, ...(scaffoldNotes.length > 0 ? { diagnostics: [...(observed.diagnostics ?? []), ...scaffoldNotes] } : {}), nextAction: commandAction(lifecycleArgv([ONBOARDING_SCRIPT, "apply-portable-seed", "--root", plan.root, "--plan-sha256", lifecyclePlanDigest(plan), "--activate"], observed.runner, intent), true, true, SCHEMA, ["runtime-initialization-required", "restart-required", "kickoff-required", ...INTAKE_COORDINATOR_STATUSES]) };
  }
  if (operation === "repair" && observed.status === "continuity-damaged") {
    const plan = planOnboardingContinuityRepair({
      rootDir,
      repositoryCapability: observed.repository.mode,
      spawn: fs.spawnSync,
      operatorAuthority,
    });
    if (plan.status === "operator-authority-required") {
      // Third repair case (`onboarding-continuity.mjs`'s
      // `operatorConfirmedContinuity()`): a mature project's
      // `pipeline-state.json` is absent while its configured handover is real,
      // and nothing in the repository can name which feature it belongs to.
      // A real ask-step, not the flat `nextAction: null` every other
      // unrepairable continuity shape below still returns.
      return {
        ...observed,
        nextAction: collectOperatorContinuityAuthorityAction(),
        diagnostics: [],
      };
    }
    if (plan.status !== "ready") {
      const repairCode = plan.code ?? "CONTINUITY-REPAIR-UNSUPPORTED";
      return {
        ...observed,
        nextAction: null,
        diagnostics: [{
          ...lifecycleDiagnostic(
            "$.continuity",
            "continuity_repair_refused",
            `the damaged continuity repair was refused (${repairCode})`,
            "preserve the artifacts and use the continuity-owning workflow; do not retry plan-repair",
          ),
          repairCode,
          ...(plan.diagnosis === undefined ? {} : { diagnosis: plan.diagnosis }),
        }],
      };
    }
    return {
      ...observed,
      nextAction: commandAction(
        lifecycleArgv([ONBOARDING_SCRIPT, "apply-repair", "--root", plan.root, "--plan-sha256", plan.planSha256, "--activate"], observed.runner, intent),
        true,
        true,
        SCHEMA,
        ["ready"],
      ),
    };
  }
  if (operation === "runtime" || operation === "repair" || operation === "readback") {
    const expected = operation === "runtime"
      ? "runtime-initialization-required"
      : operation === "repair"
        ? "projection-drift"
        : "runtime-attestation-required";
    if (observed.status !== expected) return observed;
    // This is an ORDINARY consumer project's runtime initialization, never a
    // private overlay activating itself (that is a separate, dedicated call
    // path in private-overlay-activation.mjs). overlayCalibration: false keeps
    // a freshly seeded `.claude/pipeline.json` the honest consumer placeholder
    // instead of the overlay's own calibration literal.
    const plan = planRunnerProfileMigrationV3({ rootDir, deps: fs, initializeMissingRuntimeForSlimV3: operation === "runtime", overlayCalibration: false });
    if (operation === "readback" ? plan.status !== "noop" : plan.status !== "ready") return observed;
    // A runner without a native runtime readback publishes no barrier, so its
    // initialization lands on the next real step instead of `restart-required`.
    // Promising `restart-required` there would hand the caller an expectation
    // the apply can never satisfy.
    const runtimeStatuses = requiresNativeRuntimeReadback(observed.runner)
      ? ["restart-required"]
      : ["kickoff-required", ...INTAKE_COORDINATOR_STATUSES, "ready"];
    const statuses = operation === "runtime"
      ? runtimeStatuses
      : operation === "repair"
        ? ["restart-required", "kickoff-required", ...INTAKE_COORDINATOR_STATUSES, "ready"]
        : ["restart-required"];
    const applyCommand = operation === "runtime"
      ? "initialize-runtime"
      : operation === "repair"
        ? "apply-repair"
        : "apply-readback";
    return { ...observed, nextAction: commandAction(lifecycleArgv([ONBOARDING_SCRIPT, applyCommand, "--root", plan.root, "--plan-sha256", firstRestartBoundPlanDigest(plan, observed), "--activate"], observed.runner, intent), true, true, SCHEMA, statuses) };
  }
  return observed;
}

function applyLifecycle(rootDir, fs, operation, planSha256, activate, intent = "onboarding", runner, operatorAuthority = null) {
  if (!activate || typeof planSha256 !== "string" || !/^[a-f0-9]{64}$/u.test(planSha256)) return v4Inspection(rootDir, fs, intent, runner);
  if (operation === "portable") {
    // The apply-side plan must be recomputed under the SAME identity the plan
    // digest was produced with, or the digests never match and the apply is a
    // silent no-op that loops the caller back to adoption-required.
    const plan = planProjectOnboardingV3({ rootDir, deps: fs, runner: v4Inspection(rootDir, fs, intent, runner).runner });
    if (plan.status !== "ready" || lifecyclePlanDigest(plan) !== planSha256) return withAllPendingOnboardingAsksAttached(v4Inspection(rootDir, fs, intent, runner), fs);
    const applied = applyProjectOnboardingV3(plan, { rootDir, activate: true, deps: fs });
    // A failed transaction is an outcome, not an inspection hint. In
    // particular, re-inspecting after rollback would advertise the same seed
    // plan and cause automatic drivers to repeat the failed mutation.
    if (applied.status !== "applied") return applied;
    return withAllPendingOnboardingAsksAttached(v4Inspection(rootDir, fs, intent, runner), fs);
  }
  const beforeApply = v4Inspection(rootDir, fs, intent, runner);
  if (operation === "repair" && beforeApply.status === "continuity-damaged") {
    const plan = planOnboardingContinuityRepair({
      rootDir,
      repositoryCapability: beforeApply.repository.mode,
      spawn: fs.spawnSync,
      operatorAuthority,
    });
    if (plan.status !== "ready" || plan.planSha256 !== planSha256) {
      return {
        ...beforeApply,
        nextAction: null,
        repairRefusal: {
          code: plan.code ?? "CONTINUITY-REPAIR-PLAN-DIGEST",
          message: "continuity repair plan is unavailable or its digest changed; inspect and plan again",
          committed: false,
        },
      };
    }
    try {
      applyOnboardingContinuityRepair({
        rootDir,
        repositoryCapability: beforeApply.repository.mode,
        expectedPlanSha256: planSha256,
        activate: true,
        operatorAuthority,
        deps: { spawn: fs.spawnSync },
      });
    } catch (error) {
      const observed = v4Inspection(rootDir, fs, intent, runner);
      return {
        ...observed,
        // A committed write can still fail durability/readback. A later
        // inspection being ready must never turn that failed apply into CLI
        // success or offer an unrelated mutation as its next action.
        status: "recovery-required",
        nextAction: null,
        repairRefusal: {
          code: typeof error?.code === "string" ? error.code : "CONTINUITY-REPAIR-WRITE-FAILED",
          message: String(error?.message ?? "continuity repair failed"),
          committed: error?.committed === true,
        },
      };
    }
    return v4Inspection(rootDir, fs, intent, runner);
  }
  const expectedBeforeApply = operation === "runtime"
    ? "runtime-initialization-required"
    : operation === "repair"
      ? "projection-drift"
      : "runtime-attestation-required";
  if (beforeApply.status !== expectedBeforeApply) return beforeApply;
  if (operation !== "readback") {
    try {
      probeSelectedRuntimeTargets(beforeApply.root, fs);
    } catch {
      return runtimeTargetReadOnlyResult(beforeApply);
    }
  }
  // Same caller as planLifecycle() above: an ordinary consumer project's
  // runtime apply, not a private overlay activation. See its comment.
  const plan = planRunnerProfileMigrationV3({ rootDir, deps: fs, initializeMissingRuntimeForSlimV3: operation === "runtime", overlayCalibration: false });
  const expectedPlanStatus = operation === "readback" ? "noop" : "ready";
  if (plan.status !== expectedPlanStatus || firstRestartBoundPlanDigest(plan, beforeApply) !== planSha256) return v4Inspection(rootDir, fs, intent, runner);
  const runtimeTargets = plan.targets.filter((target) => target.kind === "runtime" && target.path.startsWith(".codex/")).map((target) => ({
    path: target.path, beforeSha256: target.before.sha256, afterSha256: target.after.sha256,
  })).sort((left, right) => left.path.localeCompare(right.path));
  // The barrier declares `.codex/*` targets only and is cleared only by a
  // ticket proving a fresh Codex process re-read them. For a runner without a
  // native runtime readback neither half is reachable, so publishing one would
  // strand the project behind an unclearable gate -- and binding it would even
  // make a Codex executable a hard precondition for that runner's onboarding
  // (ADR-0057 decision 2a). Nothing here is skipped for the Codex path: its
  // binding, its digests and its durable-before-mutation ordering are
  // untouched below.
  const barrierRequired = requiresNativeRuntimeReadback(beforeApply.runner);
  let persisted = null;
  if (barrierRequired) {
    let binding;
    try {
      binding = (fs.prepareRuntimeRestartBinding ?? prepareRuntimeRestartBinding)({
        rootDir: plan.root,
        sourceSha256: plan.sourceSha256,
        runtimeTargets,
        codexExecutable: fs.codexExecutable,
      });
    } catch (error) {
      return runtimeFailureResult(beforeApply, error, {
        phase: "runtime-executable-binding",
        code: "runtime_executable_binding_failed",
        message: "the trusted Codex runtime executable could not be bound",
        guidance: "repair executable discovery and retry the unchanged digest-bound plan",
      });
    }
    try {
      // The barrier is durable before the target transaction begins. A crash in
      // either direction therefore blocks rather than claiming a loaded runtime.
      const materialReadback = firstRestartIntakeBoundary(beforeApply, fs);
      if (materialReadback.status !== beforeApply.status) return materialReadback;
      if (JSON.stringify(materialReadback.runtime.firstRestartIntake ?? null) !== JSON.stringify(beforeApply.runtime.firstRestartIntake ?? null)) {
        return {...materialReadback, status: "recovery-required", nextAction: null,
          diagnostics: [lifecycleDiagnostic("$.continuity", "first_restart_material_plan_drift",
            "intake changed after runtime planning and before restart-barrier publication", "inspect and use a fresh digest-bound runtime plan")]};
      }
      persisted = (fs.persistRestartBarrier ?? persistRestartBarrier)({
        rootDir: plan.root,
        repositoryCapability: beforeApply.repository.mode,
        binding,
        deps: fs,
      });
    } catch (error) {
      return runtimeFailureResult(beforeApply, error, {
        phase: "restart-barrier-persist",
        code: "restart_barrier_publication_failed",
        message: "the restart barrier could not be published before runtime mutation",
        guidance: "repair private restart-state persistence before retrying",
      });
    }
  }
  if (operation === "readback") return v4Inspection(rootDir, fs, intent, runner);
  const applied = applyRunnerProfileMigrationV3(plan, { rootDir, activate: true, deps: fs });
  if (applied.status !== "applied" && persisted?.written) {
    try {
      (fs.removeRestartBarrierCas ?? removeRestartBarrierCas)({
        rootDir: plan.root,
        repositoryCapability: beforeApply.repository.mode,
        expectedRawSha256: persisted.rawSha256,
        deps: fs,
      });
      for (const directory of [...(persisted.createdDirectories ?? [])].reverse()) {
        if (!fs.existsSync(directory)) continue;
        const info = fs.lstatSync(directory);
        if (!info.isDirectory() || info.isSymbolicLink()) throw new Error("private runtime directory changed before rollback");
        fs.rmdirSync(directory);
        fsyncDirectory(dirname(directory), fs);
      }
    } catch {
      return runtimeFailureResult(beforeApply, null, {
        phase: "runtime-target-transaction",
        code: "exact_rollback_failed",
        message: "failed runtime activation could not restore its exact restart-state preimage",
        guidance: "inspect the typed private restart state before retrying",
      });
    }
  }
  if (applied.status !== "applied" && applied.failureClass === "runtime-target-read-only") {
    return runtimeTargetReadOnlyResult(beforeApply);
  }
  if (applied.status !== "applied") {
    return runtimeFailureResult(beforeApply, null, {
      phase: "runtime-target-transaction",
      code: "runtime_target_mutation_failed",
      message: "the runtime target transaction failed after durable barrier publication",
      guidance: "repair the target transaction failure and retry from the observed barrier state",
    });
  }
  return v4Inspection(rootDir, fs, intent, runner);
}

export function planProjectOnboardingLifecycleV4({ rootDir = process.cwd(), deps: overrides = {}, operation = "portable", intent = "onboarding", runner, operatorAuthority = null } = {}) {
  const fs = deps(overrides);
  return withRunnerPermissionsReadback(planLifecycle(rootDir, fs, operation, intent, runner, operatorAuthority), fs);
}

export function applyProjectOnboardingLifecycleV4({ rootDir = process.cwd(), deps: overrides = {}, operation = "portable", planSha256, activate = false, intent = "onboarding", runner, operatorAuthority = null } = {}) {
  const fs = deps(overrides);
  return withRunnerPermissionsReadback(applyLifecycle(rootDir, fs, operation, planSha256, activate, intent, runner, operatorAuthority), fs);
}

export function applyEnrollmentGitCreation({plan,planSha256,requestCreateGit=false,activate=false}={}){
 const known=ENROLLMENT_GIT_PLANS.get(plan);if(!known||activate!==true||requestCreateGit!==true||planSha256!==plan.planSha256||sha256(JSON.stringify(known.unsigned))!==plan.planSha256)return enrollmentGitCreationRefusal(plan?.root??null,'ER-GIT-EXPLICIT-REQUEST');
 const {root,fs}=known;let created=false,barrier;
 const current=planEnrollmentGitCreation({rootDir:root,runner:plan.runner,deps:fs});if(current.status!=='planned'||current.plan.planSha256!==planSha256)return enrollmentGitCreationRefusal(root,'ER-GIT-CAS');
 try{return withEnrollmentGitCreationLock(root,planSha256,fs,()=>{
 try{
  barrier=enrollmentGitBarrier(root,fs);
  if(barrier.value===null){if(JSON.stringify(enrollmentGitRetainedSnapshot(root,fs))!==JSON.stringify(plan.retained))throw Error('ER-GIT-CAS');barrier=publishEnrollmentGitBarrier(root,barrier,{schema:'pipeline.enrollment-git-creation-barrier.v1',root,rootIdentity:plan.rootIdentity,plan,phase:'requested',gitIdentity:null},fs);}
  if(barrier.value.plan.planSha256!==planSha256)throw Error('ER-GIT-BARRIER-CAS');
  publishEnrollmentGitRemovalMarker(root,barrier.value,fs);
  // The existing sanctioned scope owner publishes the durable removal barrier
  // before Git creation; no state/consent/intake mutation is performed here.
  if(!fs.existsSync(join(root,'.git'))){
  if(fs.enrollmentDecline)fs.enrollmentDecline(root);
  else{const decline=planGovernanceScopeDecision({rootDir:root,decision:'decline',by:'explicit-enrollment-git-creation'});applyGovernanceScopeDecision(decline,{activate:true,planSha256:decline.planSha256});}
  const declined=(fs.enrollmentObserve??observeGovernanceScope)({rootDir:root});if(declined.state!=='declined'||declined.root!==root||declined.repositoryKind!=='non-git')throw Error('ER-GIT-DECLINE-READBACK');
  if(!sameDirectoryIdentity(plan.rootIdentity,root,fs)||fs.existsSync(join(root,'.git'))||JSON.stringify(enrollmentGitRetainedSnapshot(root,fs))!==JSON.stringify(plan.retained)||JSON.stringify(fs.readdirSync(root).filter(name=>name!=='.agent-pipeline'||plan.entries.includes(name)).sort())!==JSON.stringify(plan.entries))throw Error('ER-GIT-CAS');
  const initialized=fs.spawnSync('git',['init','--initial-branch=main'],{cwd:root,encoding:'utf8'});if(!isSuccessfulSpawn(initialized))throw Error('ER-GIT-CREATION-FAILED');created=true;
  }
  const control=join(root,'.git'),gitIdentity=directoryIdentity(fs.lstatSync(control));if(!gitIdentity||fs.realpathSync(control)!==control||!sameDirectoryIdentity(plan.rootIdentity,root,fs))throw Error('ER-GIT-PRESERVATION-READBACK');
  if(barrier.value.gitIdentity!==null&&!sameDirectoryIdentity(barrier.value.gitIdentity,control,fs))throw Error('ER-GIT-CONTROL-CAS');
  const topology=fs.spawnSync('git',['rev-parse','--show-toplevel'],{cwd:root,encoding:'utf8'}),common=fs.spawnSync('git',['rev-parse','--path-format=absolute','--git-common-dir'],{cwd:root,encoding:'utf8'});if(!isSuccessfulSpawn(topology)||!isSuccessfulSpawn(common)||String(topology.stdout).trim()!==root||String(common.stdout).trim()!==control)throw Error('ER-GIT-LOCAL-TOPOLOGY');
  if(barrier.value.phase==='requested'){if(JSON.stringify(enrollmentGitRetainedSnapshot(root,fs))!==JSON.stringify(plan.retained))throw Error('ER-GIT-PRESERVATION-READBACK');barrier=publishEnrollmentGitBarrier(root,barrier,{...barrier.value,phase:'created',gitIdentity},fs);}
  // Establish this selected Git scope's own decline, then invoke the canonical
  // enrollment coordinator. Its private State writer remains separately gated.
  if(fs.enrollmentPrepare)fs.enrollmentPrepare(root);
  else{
   const observed=observeGovernanceScope({rootDir:root});
   if(observed.state!=='active'){
    if(observed.state!=='declined'||observed.provenance.kind!=='explicit-local-decision'){const decline=planGovernanceScopeDecision({rootDir:root,decision:'decline',by:'explicit-enrollment-git-creation'});applyGovernanceScopeDecision(decline,{activate:true,planSha256:decline.planSha256});}
    const enroll=planGovernanceScopeDecision({rootDir:root,decision:'enroll',by:'explicit-enrollment-git-creation'});applyGovernanceScopeDecision(enroll,{activate:true,planSha256:enroll.planSha256});
   }
  }
  barrier=publishEnrollmentGitBarrier(root,barrier,{...barrier.value,phase:'retired'},fs);
  // Capture creation identity before returning. Retirement itself remains an
  // explicit next action under the selected Git scope's sanctioned owner.
  ENROLLMENT_GIT_PLANS.delete(plan);
  return {schema:ENROLLMENT_GIT_CREATION_SCHEMA,status:'created',root,code:null,plan:null,nextAction:{kind:'command',executable:process.execPath,argv:lifecycleArgv([fileURLToPath(new URL('../scripts/project-onboarding-v3.mjs',import.meta.url)),'inspect','--root',root],plan.runner),mutation:false,requiresConfirmation:false,expected:{schema:SCHEMA,statuses:['enrollment-retirement-required','intake-required','ready','partial','continuity-damaged','bootstrap-binding-required']}}};
 }catch(error){return {...enrollmentGitCreationRefusal(root,error.code??error.message),code:(created?'ER-GIT-CREATED-RECOVERY:':'')+(error.code??error.message)};}
 });}catch(error){return enrollmentGitCreationRefusal(root,error.code??error.message);}
}
