// SPDX-License-Identifier: SUL-1.0
// Guard module "project-onboarding-v3-c34-7" (layer 6), split out of project-onboarding-v3.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { randomBytes } from "node:crypto";
import { basename, dirname, join, resolve } from "node:path";
import { classifyOnboardingContinuity, planOnboardingSessionCleanupPrivatization } from "./onboarding-continuity.mjs";
import { unresolvedAuthorIdentityKeys, withAuthorPrefill } from "./project-onboarding-v3-author-identity.mjs";
import { inspectRunnerProfileMigrationV3, planRunnerProfileMigrationV3 } from "./runner-profile-migration-v3.mjs";
import { loadManifest } from "./manifest.mjs";
import { readCurrentRuntimeReadback, readRestartBarrier, requiresNativeRuntimeReadback, runtimeRestartBindingCurrent } from "./codex-onboarding-runtime.mjs";
import { validateV3BootstrapAuthority } from "./v3-bootstrap-authority-core.mjs";
import { planProjectAuthorityMigration, planProjectAuthoritySessionCleanupRecovery, inspectProjectAuthorityProvenance, PROJECT_AUTHORITY_VENDOR_SYNC_SCHEMA, SELF_HEALABLE_VENDOR_PROVENANCE_CODES, readProjectAuthority } from "./project-authority.mjs";
import { AUTHENTICATED_MANIFEST_REPAIRS, MANIFEST_REPAIR_PLAN_SCHEMA, MIGRATION_SCRIPT, ONBOARDING_SCRIPT, REINSTALL_PLAN_SCHEMA, SCHEMA, SOURCE, SOURCE_RECOVERY_SCHEMA, commandAction, deps, fileIdentity, lifecycleArgv, lifecycleDiagnostic, observeUninstalledState, readBoundPhysicalFile, runtimePaths, safePath, sameIdentity, sha256, stable } from "./project-onboarding-v3-core.mjs";
import { manifestRepairBinding, planProjectOnboardingManifestRepairV4, sourceEnablesRunner } from "./project-onboarding-v3-recovery-core.mjs";
import { PARTIAL_AUTHORITY_PLAN_SCHEMA, PROJECT_AUTHORITY_MIGRATION_WRITER, SESSION_CLEANUP_SCRIPT, physicalTreeSnapshot, planProjectPartialAuthorityAdoption, requireRunner } from "./project-onboarding-v3-c34-1.mjs";
import { boundDirectoryEntry, openBoundDirectory, ownsPublishedOutput, probeSelectedRuntimeTargets, quarantineManifestPublication, sameDirectoryIdentity, sameFileObject, selectedRuntimeTargetParents, syncBoundDirectory } from "./project-onboarding-v3-c34-2.mjs";
import { emptyContinuity, emptyRuntime, legacyInspection, lifecycleResult, observeRepositoryCapability, partialCleanupRecoveryResult, persistedHostManagedLayout, pluginManagedAdmissionDriftResult, pluginManagedCodexRuntime, runtimeFailureResult, runtimeTargetReadOnlyResult, unavailableRepository } from "./project-onboarding-v3-c34-3.mjs";
import { restartAction } from "./project-onboarding-v3-c34-4.mjs";
import { PORTABLE_APPLY_IDENTITY_ASK_STATUSES, collectAuthorIdentityAction, firstRestartIntakeBoundary, remoteAdoptionDiagnostic, repositoryFailureResult } from "./project-onboarding-v3-c34-5.mjs";
import { afterRuntimeLifecycleResult, runRemoteGit } from "./project-onboarding-v3-c34-6.mjs";

export function applyProjectOnboardingManifestRepairV4({
  rootDir = process.cwd(),
  runner,
  planSha256,
  activate = false,
  deps: overrides = {},
} = {}) {
  requireRunner(runner, "applyProjectOnboardingManifestRepairV4");
  const fs = deps(overrides);
  if (activate !== true || !/^[a-f0-9]{64}$/u.test(planSha256 ?? "")) {
    return v4Inspection(rootDir, fs, "onboarding", runner);
  }
  const plan = planProjectOnboardingManifestRepairV4({ rootDir, deps: fs, runner });
  const authenticated = AUTHENTICATED_MANIFEST_REPAIRS.get(plan);
  if (plan.status !== "ready"
    || plan.planSha256 !== planSha256
    || sha256(JSON.stringify(stable(manifestRepairBinding(plan)))) !== planSha256
    || !authenticated
    || authenticated.signature !== JSON.stringify(plan)) {
    return v4Inspection(rootDir, fs, "onboarding", runner);
  }
  let source;
  let parent;
  let temporary;
  let boundTarget;
  let fd;
  let temporaryIdentity = null;
  let publicationIdentity = null;
  let committed = false;
  let postCommitFailure = null;
  try {
    const target = safePath(plan.root, plan.target.path, fs);
    source = safePath(plan.root, plan.source.path, fs);
    parent = openBoundDirectory(dirname(target), fs);
    const temporaryName = `.pipeline-manifest-repair-${plan.planSha256.slice(0, 24)}-${randomBytes(8).toString("hex")}.tmp`;
    temporary = boundDirectoryEntry(parent, temporaryName, fs);
    boundTarget = boundDirectoryEntry(parent, basename(target), fs);
    fd = fs.openSync(
      temporary,
      fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW ?? 0),
      0o600,
    );
    temporaryIdentity = fileIdentity(fs.fstatSync(fd));
    if (!temporaryIdentity) throw new Error("manifest temporary identity is unavailable");
    fs.writeFileSync(fd, authenticated.afterBytes);
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    if (!sameIdentity(temporaryIdentity, temporary, fs)
      || !sameDirectoryIdentity(parent.identity, parent.path, fs)) {
      throw new Error("manifest publication topology changed");
    }
    const currentSource = readBoundPhysicalFile(source, fs);
    if (sha256(currentSource) !== plan.source.sha256) throw new Error("source preimage changed after planning");
    fs.linkSync(temporary, boundTarget);
    committed = true;
    publicationIdentity = temporaryIdentity;
    if (!sameFileObject(temporaryIdentity, temporary, fs)
      || !sameFileObject(temporaryIdentity, boundTarget, fs)) {
      postCommitFailure = {
        code: "manifest_repair_target_changed_after_commit",
        message: "the atomically published manifest changed identity before readback",
        repair: "stop and restore the generated manifest through its owning workflow before any readiness claim",
      };
      throw new Error("manifest target changed during publication");
    }
    if (!sameDirectoryIdentity(parent.identity, parent.path, fs)) {
      postCommitFailure = {
        code: "manifest_repair_parent_changed_after_commit",
        message: "the pinned manifest parent changed after atomic publication",
        repair: "stop and restore the canonical physical .claude directory before any readiness claim",
      };
      throw new Error("manifest parent changed during publication");
    }
    const sourceAfter = readBoundPhysicalFile(source, fs);
    if (sha256(sourceAfter) !== plan.source.sha256) {
      postCommitFailure = {
        code: "manifest_repair_source_changed_after_commit",
        message: "the V3 source changed during atomic manifest publication",
        repair: "stop and create a new source-bound repair plan before any readiness claim",
      };
      throw new Error("source changed during manifest publication");
    }
    if (fs.fsyncDirectory) fs.fsyncDirectory(parent.path);
    else syncBoundDirectory(parent, fs);
    const durableSource = readBoundPhysicalFile(source, fs);
    if (sha256(durableSource) !== plan.source.sha256) {
      postCommitFailure = {
        code: "manifest_repair_source_changed_after_commit",
        message: "the V3 source changed during manifest durability confirmation",
        repair: "stop and create a new source-bound repair plan before any readiness claim",
      };
      throw new Error("source changed during manifest durability confirmation");
    }
    if (!sameDirectoryIdentity(parent.identity, parent.path, fs)) {
      postCommitFailure = {
        code: "manifest_repair_parent_changed_after_commit",
        message: "the pinned manifest parent changed during durability confirmation",
        repair: "stop and restore the canonical physical .claude directory before any readiness claim",
      };
      throw new Error("manifest parent changed during durability confirmation");
    }
    if (!sameFileObject(publicationIdentity, boundTarget, fs)) {
      postCommitFailure = {
        code: "manifest_repair_target_changed_after_commit",
        message: "the published manifest changed identity during durability confirmation",
        repair: "stop and restore the generated manifest through its owning workflow before any readiness claim",
      };
      throw new Error("manifest target changed during durability confirmation");
    }
    fs.unlinkSync(temporary);
    temporaryIdentity = null;
    if (fs.fsyncDirectory) fs.fsyncDirectory(parent.path);
    else syncBoundDirectory(parent, fs);
    const finalSource = readBoundPhysicalFile(source, fs);
    if (sha256(finalSource) !== plan.source.sha256) {
      postCommitFailure = {
        code: "manifest_repair_source_changed_after_commit",
        message: "the V3 source changed before final manifest readback",
        repair: "stop and create a new source-bound repair plan before any readiness claim",
      };
      throw new Error("source changed before final manifest readback");
    }
    if (!sameDirectoryIdentity(parent.identity, parent.path, fs)) {
      postCommitFailure = {
        code: "manifest_repair_parent_changed_after_commit",
        message: "the pinned manifest parent changed before final readback",
        repair: "stop and restore the canonical physical .claude directory before any readiness claim",
      };
      throw new Error("manifest parent changed before final readback");
    }
    if (!sameFileObject(publicationIdentity, boundTarget, fs)) {
      postCommitFailure = {
        code: "manifest_repair_target_changed_after_commit",
        message: "the published manifest changed identity before final readback",
        repair: "stop and restore the generated manifest through its owning workflow before any readiness claim",
      };
      throw new Error("manifest target changed before final readback");
    }
  } catch {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch {}
    }
    try {
      // NVA-B-ROUNDL-F4: `sameIdentity` alone cannot authorize this delete --
      // under inode reuse it is precisely what matches foreign content that
      // replaced our temporary. The temporary's bytes are known exactly
      // (`authenticated.afterBytes`, the same bytes written to it above), so
      // ownership is decided on content; anything else is left in place.
      if (temporaryIdentity && temporary
        && ownsPublishedOutput(temporaryIdentity, sha256(authenticated.afterBytes), temporary, fs)) {
        fs.unlinkSync(temporary);
      }
    } catch {}
    if (committed) {
      let quarantined = true;
      if (postCommitFailure) {
        quarantined = quarantineManifestPublication(parent, boundTarget, publicationIdentity, plan.planSha256, fs);
      }
      const observed = v4Inspection(rootDir, fs, "onboarding", runner);
      const failure = postCommitFailure && quarantined ? postCommitFailure : postCommitFailure ? {
        code: "manifest_repair_rollback_incomplete",
        message: "publication drift occurred and the exact manifest postimage could not be quarantined",
        repair: "stop and inspect the physical manifest target before any readiness claim",
      } : {
        code: "manifest_repair_durability_unavailable",
        message: "the manifest postimage was published but directory durability could not be confirmed",
        repair: "stop and re-observe the physical project before any readiness claim",
      };
      return lifecycleResult({
        status: "partial",
        root: observed.root,
        runner: observed.runner,
        intent: observed.intent,
        repository: observed.repository,
        runtime: observed.runtime,
        continuity: observed.continuity,
        appServer: observed.appServer,
        diagnostics: [lifecycleDiagnostic(
          "$.manifest",
          failure.code,
          failure.message,
          failure.repair,
        )],
      });
    }
    return v4Inspection(rootDir, fs, "onboarding", runner);
  } finally {
    try { if (parent) fs.closeSync(parent.fd); } catch {}
  }
  return v4Inspection(rootDir, fs, "onboarding", runner);
}

function isCodexReadOnlyGitSandbox(root, runner, repository, fs) {
  if (runner !== "codex" || repository?.status !== "host-managed") return false;
  if (repository.gitVersion === null) return true;
  try {
    const gitPath = join(root, ".git");
    if (!fs.existsSync(gitPath)) return false;
    fs.accessSync(gitPath, fs.constants.W_OK);
    return false;
  } catch {
    return true;
  }
}

function partialAuthorityResult({ root, runner, intent, repository, fs, existingLabel }) {
  // This is an internal, read-only-caller inspection of a partial state, run
  // as the same runner that is inspecting -- never a second identity.
  const partialPlan = planProjectPartialAuthorityAdoption({ rootDir: root, runner, deps: fs });
  const reparable = partialPlan.status === "selection-required";
  const baseGuidance = reparable
    ? "run the typed partial-authority planner and bind an explicit PO selection"
    : `inspect the ${existingLabel}source and generated targets`;
  const guidance = isCodexReadOnlyGitSandbox(root, runner, repository, fs)
    ? `${baseGuidance}; on Codex, .git is mounted read-only inside the workspace sandbox — rerun at the host boundary with sandbox_permissions: "require_escalated"`
    : baseGuidance;
  return lifecycleResult({
    status: "partial",
    root,
    runner,
    intent,
    repository,
    runtime: emptyRuntime(),
    nextAction: reparable ? commandAction(lifecycleArgv([ONBOARDING_SCRIPT, "plan-partial-authority", "--root", root], runner, intent), false, false, PARTIAL_AUTHORITY_PLAN_SCHEMA, ["selection-required", "ready"]) : null,
    diagnostics: [lifecycleDiagnostic("$.authority", "partial_authority", existingLabel === "existing " ? "the project has an incomplete Pipeline authority" : "the Pipeline authority is incomplete", guidance)],
  });
}

export function v4Inspection(rootDir, fs, intent = "onboarding", runner) {
  return firstRestartIntakeBoundary(v4InspectionWithoutFirstIntakeBoundary(rootDir, fs, intent, runner), fs);
}

function v4InspectionWithoutFirstIntakeBoundary(rootDir, fs, intent = "onboarding", runner) {
  requireRunner(runner, "v4Inspection");
  try {
    const requestedRoot = resolve(rootDir);
    const requestedInfo = fs.lstatSync(requestedRoot);
    if (requestedInfo.isSymbolicLink()) {
      return lifecycleResult({
        status: "unsafe",
        root: null,
        runner: null,
        intent,
        repository: unavailableRepository(intent),
        runtime: emptyRuntime(),
        nextAction: null,
        diagnostics: [lifecycleDiagnostic(
          "$.root",
          "root_symlink_rejected",
          "the requested project root is a symbolic link",
          "use the canonical physical project directory",
        )],
      });
    }
  } catch {
    // The repository observer below owns all other resolution/read failures.
  }
  const repository = observeRepositoryCapability(rootDir, fs, intent, intent === "onboarding");
  const repositoryFailure = repositoryFailureResult(rootDir, fs, intent, repository, runner);
  if (repositoryFailure) return repositoryFailure;
  const legacy = legacyInspection(rootDir, fs);
  const unavailable = lifecycleResult({
    status: "unsafe",
    root: legacy.root,
    runner: legacy.root ? runner : null,
    intent,
    repository,
    runtime: emptyRuntime(),
    diagnostics: [lifecycleDiagnostic("$.root", "root_resolution_failed", "the project root could not be resolved safely", "supply one real project directory")],
  });
  if (legacy.status === "unsafe") {
    // A physical root may be sound while one selected runtime parent is a
    // symlink.  Keep that distinction: the caller can safely diagnose the
    // runtime write boundary without being told that the whole project root
    // is unresolved.
    if (legacy.root && legacy.diagnostics?.some((entry) => entry?.code === "unsafe_runtime_path")) {
      return runtimeTargetReadOnlyResult({ root: legacy.root, runner, intent, repository });
    }
    return unavailable;
  }
  if (legacy.status === "fresh" || legacy.status === "fresh-host-managed") {
    return lifecycleResult({
      status: "portable-seed-required",
      root: legacy.root,
      runner,
      intent,
      repository,
      runtime: emptyRuntime(),
      nextAction: commandAction(lifecycleArgv([ONBOARDING_SCRIPT, "plan", "--root", legacy.root], runner, intent), false, false, SCHEMA, ["portable-seed-required"]),
      diagnostics: [lifecycleDiagnostic("$.source", "portable_seed_missing", "no portable V3 source and calibration seed exists", "review the portable seed plan")],
    });
  }
  if (legacy.status === "existing-unmanaged") {
    return lifecycleResult({
      status: "adoption-required",
      root: legacy.root,
      runner,
      intent,
      repository,
      runtime: emptyRuntime(),
      nextAction: commandAction(lifecycleArgv([ONBOARDING_SCRIPT, "plan", "--root", legacy.root], runner, intent), false, false, SCHEMA, ["adoption-required"]),
      diagnostics: [lifecycleDiagnostic("$.source", "adoption_required", "the local project has no Pipeline authority", "review the additive adoption plan")],
    });
  }
  if (legacy.status === "migration-required") {
    // An uninstalled project with an older V3 source must take the journal-bound reinstall route
    // (which upgrades the source and reseeds the stripped runtime targets atomically) rather than
    // runner-profile-migration-v3, which fails on the stripped baselines.
    if (observeUninstalledState(legacy.root, fs) !== null) {
      return lifecycleResult({ status: "partial", root: legacy.root, runner, intent, repository, runtime: emptyRuntime(),
        nextAction: commandAction(lifecycleArgv([ONBOARDING_SCRIPT, "plan-reinstall", "--root", legacy.root], runner, intent), false, false, REINSTALL_PLAN_SCHEMA, ["ready", "conflict", "unrepairable"]),
        diagnostics: [lifecycleDiagnostic("$.manifest", "manifest_invalid", "the generated pipeline manifest is invalid because project-uninstall stripped its owned keys", "review the journal-bound reinstall plan: plan-reinstall upgrades and regenerates it from the current source")] });
    }
    const refresh = legacy.sourceKind === "v3-refresh";
    return lifecycleResult({
      status: "migration-required",
      root: legacy.root,
      runner,
      intent,
      repository,
      runtime: emptyRuntime(),
      nextAction: commandAction(
        // `inspect` reports source classification only.  A legacy source can
        // therefore look "ready" to the generic onboarding driver while its
        // required V3 activation has never been planned or applied.  Always
        // hand the driver the real migration plan: its exact `nextAction`
        // binds the subsequent `apply --activate` transaction.
        [MIGRATION_SCRIPT, "plan", "--root", legacy.root],
        false,
        false,
        "pipeline.runner-profile-migration-plan.v3",
        ["ready", "noop"],
      ),
      diagnostics: [lifecycleDiagnostic(
        "$.source",
        refresh ? "stale_generated_projection" : "migration_required",
        refresh ? "the project has a recognized stale V3 generated registry projection" : "the project has a legacy Pipeline source",
        refresh ? "review the closed V3 refresh plan" : "inspect the V3 migration",
      )],
    });
  }
  if (legacy.status === "partial") {
    const sourcePath = legacy.root && safePath(legacy.root, SOURCE, fs);
    if (sourcePath && fs.existsSync(sourcePath)) {
      const migrated = inspectRunnerProfileMigrationV3({ rootDir: legacy.root, deps: fs });
      if (migrated.status !== "ready") {
        if (observeUninstalledState(legacy.root, fs) !== null) {
          return lifecycleResult({ status: "partial", root: legacy.root, runner, intent, repository, runtime: emptyRuntime(),
            nextAction: commandAction(lifecycleArgv([ONBOARDING_SCRIPT, "plan-reinstall", "--root", legacy.root], runner, intent), false, false, REINSTALL_PLAN_SCHEMA, ["ready", "conflict", "unrepairable"]),
            diagnostics: [lifecycleDiagnostic("$.manifest", "manifest_invalid", "the generated pipeline manifest is invalid because project-uninstall stripped its owned keys", "review the journal-bound reinstall plan: plan-reinstall upgrades and regenerates it from the current source")] });
        }
        return lifecycleResult({
          status: "invalid",
          root: legacy.root,
          runner: null,
          intent,
          repository,
          runtime: emptyRuntime(),
          nextAction: commandAction(lifecycleArgv([ONBOARDING_SCRIPT, "plan-source-recovery", "--root", legacy.root], runner, intent), false, false, SOURCE_RECOVERY_SCHEMA, ["recoverable", "unrepairable"]),
          diagnostics: [lifecycleDiagnostic("$.source", "source_invalid", "pipeline.user.yaml is not a valid V3 source", "review the closed source recovery disposition")],
        });
      }
      if (migrated.sourceKind === "v3") {
        // Admission is bound to the invoking session's own runner (ADR-0051),
        // not always Codex: a V3 source that enables only Claude is a valid
        // authority for a Claude Code session. `sourceEnablesCodex` stays
        // reserved for its own three existing call sites.
        if (!sourceEnablesRunner(legacy.root, fs, runner)) {
          return lifecycleResult({
            status: "invalid",
            root: legacy.root,
            runner,
            intent,
            repository,
            runtime: emptyRuntime(),
            nextAction: null,
            diagnostics: [lifecycleDiagnostic(
              "$.source.runners.enabled",
              "source_invalid",
              `${runner} is not enabled by the source authority`,
              `enable ${runner} through the source authority`,
            )],
          });
        }
        const manifest = loadManifest(legacy.root);
        if (manifest.status !== "ok") {
          // A project that project-uninstall stripped has a route back, bound to the uninstall journal: the manifest
          // repair below is unrepairable for it by design (the manifest is not absent, it is stripped).
          if (observeUninstalledState(legacy.root, fs) !== null) {
            return lifecycleResult({ status: "partial", root: legacy.root, runner, intent, repository, runtime: emptyRuntime(),
              nextAction: commandAction(lifecycleArgv([ONBOARDING_SCRIPT, "plan-reinstall", "--root", legacy.root], runner, intent), false, false, REINSTALL_PLAN_SCHEMA, ["ready", "conflict", "unrepairable"]),
              diagnostics: [lifecycleDiagnostic("$.manifest", "manifest_invalid", "the generated pipeline manifest is invalid because project-uninstall stripped its owned keys", "review the journal-bound reinstall plan: plan-reinstall regenerates it from the current source")] });
          }
          return lifecycleResult({ status: "partial", root: legacy.root, runner, intent, repository, runtime: emptyRuntime(),
            nextAction: commandAction(lifecycleArgv([ONBOARDING_SCRIPT, "plan-manifest-repair", "--root", legacy.root], runner, intent), false, false, MANIFEST_REPAIR_PLAN_SCHEMA, ["ready", "unrepairable"]),
            diagnostics: [lifecycleDiagnostic("$.manifest", "manifest_invalid", "the generated pipeline manifest is absent or invalid", "review the digest-bound manifest-only repair plan")] });
        }
        // Codex reserves this directory inside its sandbox. The installed
        // plugin supplies the runtime there; a consumer project must not be
        // declared broken merely because it cannot materialize hidden bytes.
        const pluginRuntime = pluginManagedCodexRuntime(legacy.root, fs);
        if (pluginRuntime) {
          if (pluginRuntime === "receipt-invalid") {
            return pluginManagedAdmissionDriftResult({
              root: legacy.root,
              runner,
              intent,
              repository,
              sourceSha256: migrated.sourceSha256,
            });
          }
          return afterRuntimeLifecycleResult({
            root: legacy.root,
            intent,
            repository,
            runner,
            runtime: {
              ...emptyRuntime(pluginRuntime === "receipt-attested"
                ? "plugin-managed"
                : "plugin-managed-unattested"),
              sourceSha256: migrated.sourceSha256 ?? null,
            },
          }, fs);
        }
        if (persistedHostManagedLayout(legacy.root, fs)) {
          return runtimeTargetReadOnlyResult({ root: legacy.root, runner, intent, repository });
        }
        try {
          selectedRuntimeTargetParents(legacy.root, fs);
        } catch {
          return runtimeTargetReadOnlyResult({ root: legacy.root, runner, intent, repository });
        }
        const runtimePlan = planRunnerProfileMigrationV3({ rootDir: legacy.root, deps: fs, initializeMissingRuntimeForSlimV3: true });
        if (runtimePlan.status === "ready") {
          const runtimeTargets = runtimePlan.targets.filter((target) => target.kind === "runtime");
          const missing = runtimeTargets.some((target) => target.before?.status === "absent");
          // A newly appeared owned Codex preimage controls before other absent
          // targets: initialization must never overwrite it under a "missing" claim.
          const driftedPresent = runtimeTargets.some((target) => target.path.startsWith(".codex/")
            && target.before?.status === "present"
            && target.before.sha256 !== target.after?.sha256);
          const initialize = missing && !driftedPresent;
          if (initialize) {
            try {
              probeSelectedRuntimeTargets(legacy.root, fs);
            } catch {
              return runtimeTargetReadOnlyResult({ root: legacy.root, runner, intent, repository });
            }
          }
          const runtime = { ...emptyRuntime(initialize ? "missing" : "projection-drift"), sourceSha256: runtimePlan.sourceSha256 ?? null };
          // NVA-W9-DRIFTREPAIR: a real continuity classification is attached
          // here (mirroring afterRuntimeLifecycleResult's own try/catch
          // pattern above) instead of the default emptyContinuity() this
          // result used to carry. The reported top-level `status` below is
          // completely unchanged -- still exactly "projection-drift"/
          // "runtime-initialization-required" for every existing caller.
          // Only `applyProjectOnboardingKickoffV4`'s own gate (this module)
          // reads `observed.continuity.status` to admit a pristine,
          // not-yet-kicked-off project through kickoff apply despite genuine
          // unrelated drift, so its own `regenerateRuntimeProjection()` call
          // (NVA-CF-ONBOARDKICKOFF: unconditional there, never gated behind
          // whether a language change also happens to occur) can repair that
          // SAME drift atomically instead of every caller being stuck reading
          // "unavailable" here forever.
          let continuity;
          try {
            continuity = (fs.classifyOnboardingContinuity ?? classifyOnboardingContinuity)({
              rootDir: legacy.root,
              repositoryCapability: repository.mode,
              spawn: fs.spawnSync,
            });
          } catch {
            continuity = emptyContinuity();
          }
          return lifecycleResult({
            status: initialize ? "runtime-initialization-required" : "projection-drift",
            root: legacy.root,
            runner,
            intent,
            repository,
            runtime,
            continuity,
            nextAction: commandAction(lifecycleArgv([ONBOARDING_SCRIPT, initialize ? "plan-runtime" : "plan-repair", "--root", legacy.root], runner, intent), false, false, SCHEMA, [initialize ? "runtime-initialization-required" : "projection-drift"]),
            diagnostics: [lifecycleDiagnostic("$.runtime", initialize ? "runtime_missing" : "projection_drift", initialize ? "required enabled-runner runtime targets are absent" : "generated runtime bytes differ from the V3 projection", "review the lifecycle runtime plan")],
          });
        }
      }
    }
    const cleanupRecovery = partialCleanupRecoveryResult({ root: legacy.root, runner, intent, repository });
    if (cleanupRecovery !== null) return cleanupRecovery;
    return partialAuthorityResult({ root: legacy.root, runner, intent, repository, fs, existingLabel: "existing " });
  }
  if (legacy.status === "ready") {
    const projectAuthority = readProjectAuthority({ rootDir: legacy.root });
    if (projectAuthority.status === "ready" && projectAuthority.source === "legacy") {
      return lifecycleResult({
        status: "migration-required",
        root: legacy.root,
        runner,
        intent,
        repository,
        runtime: emptyRuntime(),
        nextAction: commandAction(
          [PROJECT_AUTHORITY_MIGRATION_WRITER, "plan", "--root", legacy.root],
          false,
          false,
          "pipeline.project-authority.v1",
          ["ready", "noop", "recovery-required", "invalid-source"],
        ),
        diagnostics: [lifecycleDiagnostic(
          "$.authority",
          "project_authority_migration_required",
          "generic Pipeline authority still uses a runner-specific legacy directory",
          "review and apply the typed runner-neutral project-authority migration",
        )],
      });
    }
    if (projectAuthority.status !== "ready") {
      const provenance = inspectProjectAuthorityProvenance({ rootDir: legacy.root });
      const migration = planProjectAuthorityMigration({
        rootDir: legacy.root,
        provenance: provenance.status === "ready" ? provenance : undefined,
      });
      // A marketplace-installed project has no vendored plugin copy, so the
      // mixed-authority adoption path above can never plan `ready` for it: its
      // package provenance is `unavailable` and the planner refuses with
      // PA-PROVENANCE-REQUIRED.  Without this branch that project falls through
      // to `invalid` with `nextAction: null` -- a dead end.  Name the sync that
      // provisions the missing evidence; a BROKEN copy is not offered it.
      if (projectAuthority.status === "mixed"
        && migration.status === "provenance-rejected"
        && migration.code === "PA-PROVENANCE-REQUIRED"
        && provenance.status === "unavailable"
        && SELF_HEALABLE_VENDOR_PROVENANCE_CODES.includes(provenance.code)) {
        return lifecycleResult({
          status: "migration-required",
          root: legacy.root,
          runner,
          intent,
          repository,
          runtime: emptyRuntime(),
          nextAction: commandAction(
            [PROJECT_AUTHORITY_MIGRATION_WRITER, "vendor-sync", "--root", legacy.root],
            false,
            false,
            PROJECT_AUTHORITY_VENDOR_SYNC_SCHEMA,
            ["ready", "noop"],
          ),
          diagnostics: [lifecycleDiagnostic(
            "$.authority",
            "project_authority_vendor_sync_required",
            "mixed-authority adoption requires a local copy of the loaded Pipeline package as provenance, which a marketplace install does not have",
            "review and apply the typed vendored-package sync, then inspect again; it writes only the ignored local package copy",
          )],
        });
      }
      if ((projectAuthority.status === "mixed" || projectAuthority.code === "PA-LEGACY-STATE-RETIREMENT-REQUIRED")
        && migration.status === "ready") {
        return lifecycleResult({
          status: "migration-required",
          root: legacy.root,
          runner,
          intent,
          repository,
          runtime: emptyRuntime(),
          nextAction: commandAction(
            [PROJECT_AUTHORITY_MIGRATION_WRITER, "plan", "--root", legacy.root],
            false,
            false,
            "pipeline.project-authority.v1",
            ["ready"],
          ),
          diagnostics: [lifecycleDiagnostic(
            "$.authority",
            "project_authority_remote_adoption_required",
            projectAuthority.code === "PA-LEGACY-STATE-RETIREMENT-REQUIRED"
              ? "a mutable legacy lifecycle State remains beside canonical neutral authority"
              : "a remote checkout left a partial neutral authority beside a complete legacy authority",
            projectAuthority.code === "PA-LEGACY-STATE-RETIREMENT-REQUIRED"
              ? "review and apply the typed legacy-State retirement; it removes only the stale duplicate after an exact neutral-State preimage check"
              : "review the typed adoption plan; it archives neutral preimages in private Git metadata before replacing them",
          )],
        });
      }
      const cleanupRecovery = projectAuthority.code === "PA-STATE-SESSION-CLEANUP-PRIVATE"
        ? (fs.planProjectAuthoritySessionCleanupRecovery ?? planProjectAuthoritySessionCleanupRecovery)({ rootDir: legacy.root })
        : null;
      let cleanupPrivatization = null;
      if (projectAuthority.code === "PA-STATE-SESSION-CLEANUP-PRIVATE"
        && cleanupRecovery?.status !== "ready") {
        try {
          cleanupPrivatization = (
            fs.planOnboardingSessionCleanupPrivatization
            ?? planOnboardingSessionCleanupPrivatization
          )({
            rootDir: legacy.root,
            sessionCleanupScript: SESSION_CLEANUP_SCRIPT,
          });
        } catch {
          cleanupPrivatization = null;
        }
      }
      return lifecycleResult({
        status: "invalid",
        root: legacy.root,
        runner,
        intent,
        repository,
        runtime: emptyRuntime(),
        nextAction: cleanupRecovery?.status === "ready"
          ? commandAction(
            [PROJECT_AUTHORITY_MIGRATION_WRITER, "recover", "--root", legacy.root],
            false,
            false,
            "pipeline.project-authority-recovery.v1",
            ["ready", "none", "recovery-unavailable", "recovery-required"],
          )
          : cleanupPrivatization?.status === "ready"
            ? commandAction(
              [SESSION_CLEANUP_SCRIPT, "plan-privatization", "--repo", legacy.root],
              false,
              false,
              "pipeline.session-cleanup-privatization-plan.v1",
              ["ready", "noop"],
            )
            : null,
        diagnostics: [lifecycleDiagnostic(
          "$.authority",
          "project_authority_invalid",
          projectAuthority.reason ?? "runner-neutral project authority is incomplete or mixed",
          "use only the typed project-authority recovery or migration action",
        )],
      });
    }
    const authority = validateV3BootstrapAuthority({ rootDir: legacy.root, deps: fs, runner });
    if (authority.status === "ready" && authority.runtimeProjection === "plugin-managed") {
      return afterRuntimeLifecycleResult({
        root: legacy.root,
        intent,
        repository,
        runner,
        runtime: { ...emptyRuntime("plugin-managed"), sourceSha256: authority.sourceSha256 ?? null },
      }, fs);
    }
    if (authority.status === "host-init-required"
      && authority.runtimeProjection === "plugin-managed-unattested") {
      return afterRuntimeLifecycleResult({
        root: legacy.root,
        intent,
        repository,
        runner,
        runtime: {
          ...emptyRuntime("plugin-managed-unattested"),
          sourceSha256: authority.sourceSha256 ?? null,
        },
      }, fs);
    }
    if (authority.status === "projection-drift"
      && authority.runtimeProjection === "plugin-managed-invalid") {
      return pluginManagedAdmissionDriftResult({
        root: legacy.root,
        runner,
        intent,
        repository,
        sourceSha256: authority.sourceSha256,
      });
    }
    if (["projection-current", "restart-required", "ready"].includes(authority.status)
      || authority.runtimeProjection === "noop") {
      // A runner without a native runtime readback never reads the barrier's
      // declared targets (they are frozen to `.codex/*`), so the private Codex
      // restart authority is not consulted for it at all -- not even when a
      // Codex session left a pending barrier behind in a dual-runner project.
      // Gating this session on that artifact would make one runner a
      // precondition for another (ADR-0057 decision 2a). This mirrors
      // `projectionCurrent`'s own branch in `scripts/v3-bootstrap-authority.mjs`,
      // which is why `authority.status` is already `"ready"` here.
      if (!requiresNativeRuntimeReadback(runner)) {
        return afterRuntimeLifecycleResult({
          root: legacy.root,
          runner,
          intent,
          repository,
          runtime: {
            ...emptyRuntime("readback-not-applicable"),
            sourceSha256: authority.sourceSha256 ?? null,
            targetsSha256: sha256(JSON.stringify(runtimePaths())),
          },
        }, fs);
      }
      try {
        const barrier = readRestartBarrier({ rootDir: legacy.root, repositoryCapability: repository.mode, deps: fs });
        if (barrier.status === "present" && barrier.barrier.state === "restart-required") {
          if (!runtimeRestartBindingCurrent(barrier.barrier, { codexExecutable: fs.codexExecutable })) {
            return lifecycleResult({
              status: "runtime-attestation-required",
              root: legacy.root,
              runner,
              intent,
              repository,
              runtime: {
                status: "projection-current",
                sourceSha256: barrier.barrier.sourceSha256,
                targetsSha256: barrier.barrier.runtimeTargetsSha256,
                barrierSha256: barrier.rawSha256,
                readbackSha256: null,
              },
              nextAction: commandAction(
                lifecycleArgv([ONBOARDING_SCRIPT, "plan-readback", "--root", legacy.root], runner, intent),
                false,
                false,
                SCHEMA,
                ["runtime-attestation-required"],
              ),
              diagnostics: [lifecycleDiagnostic(
                "$.runtime",
                "restart_binding_drift",
                "the pending restart barrier is bound to a different Pipeline launcher, helper, or Codex executable",
                "review and apply the digest-bound readback bootstrap plan to replace the stale barrier",
              )],
            });
          }
          return lifecycleResult({
            status: "restart-required",
            root: legacy.root,
            runner,
            intent,
            repository,
            runtime: { status: "restart-required", sourceSha256: barrier.barrier.sourceSha256, targetsSha256: barrier.barrier.runtimeTargetsSha256, barrierSha256: barrier.rawSha256, readbackSha256: null },
            nextAction: restartAction(legacy.root, barrier.rawSha256, runner),
            diagnostics: [lifecycleDiagnostic("$.runtime", "restart_required", "Codex runtime targets changed and require a fresh effective-runtime readback", "confirm the one-use restart action")],
          });
        }
        if (barrier.status === "present" && barrier.barrier.state === "cleared") {
          const current = readCurrentRuntimeReadback({
            rootDir: legacy.root,
            repositoryCapability: repository.mode,
            deps: fs,
          });
          if (current.status !== "current") throw new Error("cleared runtime readback marker is absent");
          return afterRuntimeLifecycleResult({ root: legacy.root, runner, intent, repository,
            runtime: {
              status: "readback-current",
              sourceSha256: current.barrier.sourceSha256,
              targetsSha256: current.barrier.runtimeTargetsSha256,
              barrierSha256: current.barrierSha256,
              readbackSha256: current.readbackSha256,
            },
          }, fs);
        }
        if (barrier.status === "absent" && authority.status === "projection-current") {
          return lifecycleResult({
            status: "runtime-attestation-required",
            root: legacy.root,
            runner,
            intent,
            repository,
            runtime: {
              status: "projection-current",
              sourceSha256: authority.sourceSha256 ?? null,
              targetsSha256: sha256(JSON.stringify(runtimePaths())),
              barrierSha256: null,
              readbackSha256: null,
            },
            nextAction: commandAction(
              lifecycleArgv([ONBOARDING_SCRIPT, "plan-readback", "--root", legacy.root], runner, intent),
              false,
              false,
              SCHEMA,
              ["runtime-attestation-required"],
            ),
            diagnostics: [lifecycleDiagnostic(
              "$.runtime",
              "restart_required",
              "the current Codex projection has no native effective-runtime readback",
              "review and apply the digest-bound readback bootstrap plan, then restart",
            )],
          });
        }
      } catch (error) {
        return runtimeFailureResult({ root: legacy.root, runner, intent, repository }, error, {
          phase: "native-runtime-readback",
          code: "native_runtime_readback_unavailable",
          message: "private runtime readback state could not be observed safely",
          guidance: "repair the platform private-state/readback capability before retrying",
        });
      }
    }
  }
  const cleanupRecovery = partialCleanupRecoveryResult({ root: legacy.root, runner, intent, repository });
  if (cleanupRecovery !== null) return cleanupRecovery;
  return partialAuthorityResult({ root: legacy.root, runner, intent, repository, fs, existingLabel: "" });
}

export function observeRemoteBranch(fs, root, remote, ref) {
  let stdout;
  try { stdout = runRemoteGit(fs, root, ["ls-remote", "--refs", remote, ref]); }
  catch (error) {
    return { status: "remote-unavailable", diagnostics: [remoteAdoptionDiagnostic("remote_unavailable", error.message, "make the stated remote/ref available through the selected read-only Git transport")] };
  }
  const rows = stdout.trim().split(/\r?\n/u).filter(Boolean);
  if (rows.length !== 1) {
    return { status: "remote-ref-unavailable", diagnostics: [remoteAdoptionDiagnostic("remote_ref_unavailable", "the stated remote did not return exactly one branch ref", "confirm the exact existing refs/heads branch before adopting it")] };
  }
  const match = rows[0].match(/^([0-9a-f]{40}|[0-9a-f]{64})\t([^\t\r\n]+)$/u);
  if (!match || match[2] !== ref) {
    return { status: "remote-ref-unavailable", diagnostics: [remoteAdoptionDiagnostic("remote_ref_mismatch", "the remote response was not the exact requested branch ref", "retry only with the intended remote and refs/heads branch")] };
  }
  return { status: "ready", oid: match[1], diagnostics: [] };
}

export function remoteAdoptionPlanDigest(plan) {
  return sha256(JSON.stringify(stable({
    root: plan.root,
    remote: plan.remote,
    ref: plan.ref,
    branch: plan.branch,
    revision: plan.revision,
    target: plan.target,
  })));
}

export function ownedWorktreeSnapshot(root, fs) {
  const rows = [];
  for (const name of fs.readdirSync(root).sort()) {
    if ([".git", ".codex", ".agents"].includes(name)) continue;
    const path = join(root, name);
    const info = fs.lstatSync(path);
    if (info.isSymbolicLink()) throw new Error("remote checkout produced a symbolic link");
    if (info.isDirectory()) rows.push(...physicalTreeSnapshot(path, fs).map((row) => ({ ...row, path: row.path ? `${name}/${row.path}` : name })));
    else if (info.isFile() && info.nlink === 1) rows.push({ path: name, kind: "file", dev: String(info.dev), ino: String(info.ino), sha256: sha256(fs.readFileSync(path)) });
    else throw new Error("remote checkout produced an unsafe worktree entry");
  }
  return rows;
}

export function withPendingAuthorIdentityAsk(observed, fs) {
  if (observed.repository?.mode !== "local") return observed;
  if (!PORTABLE_APPLY_IDENTITY_ASK_STATUSES.includes(observed.status)) return observed;
  const missing = unresolvedAuthorIdentityKeys(observed.root, false, fs);
  if (missing.length === 0) return observed;
  // Reuses the exact, already-tested ask-step shape `applyProjectOnboardingV3()`
  // returns directly (AUTHORID-1). Its `expected: { schema: PLAN_SCHEMA,
  // statuses: ["applied"] }` describes the direct library call's own contract,
  // not this envelope's `pipeline.project-onboarding.v4` status -- left as-is
  // rather than rebuilt for this embedding, since it is still an accurate,
  // self-contained description of what fulfilling the ask itself resolves to.
  return { ...observed, authorIdentityAction: withAuthorPrefill(collectAuthorIdentityAction(missing), observed.root, fs) };
}

export const ENROLLMENT_GIT_CREATION_SCHEMA='pipeline.enrollment-git-creation.v1';
