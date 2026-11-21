// SPDX-License-Identifier: SUL-1.0
// Guard module "project-onboarding-v3-recovery-core" (layer 1), split out of project-onboarding-v3.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { inspectRunnerProfileMigrationV3, renderCanonicalV3Manifest } from "./runner-profile-migration-v3.mjs";
import { validatePipelineUserV3 } from "./runner-profiles-v3.mjs";
import { loadManifest, validateManifest } from "./manifest.mjs";
import { parseYaml } from "./yaml-lite.mjs";
import { planRuntimeProjectionV3 } from "./runtime-projection-v3.mjs";
import { AUTHENTICATED_MANIFEST_REPAIRS, MANIFEST_REPAIR_PLAN_SCHEMA, MANIFEST_REPAIR_SCHEMA, MIGRATION_SCRIPT, ONBOARDING_SCRIPT, REINSTALL_PLAN_SCHEMA, RESTART_EXPECTED_STATUSES, SCHEMA, SOURCE, SOURCE_RECOVERY_SCHEMA, commandAction, decodeUtf8Strict, deps, describe, diagnostic, directoryIdentity, freshBaselines, lifecycleArgv, lifecycleDiagnostic, observeUninstalledState, readBoundPhysicalFile, runtimePaths, safePath, safeRoot, sha256, stable } from "./project-onboarding-v3-core.mjs";

export function manifestParentIdentity(root, fs) {
  const parent = safePath(root, ".claude", fs);
  if (!fs.existsSync(parent)) throw new Error("manifest parent is absent");
  const info = fs.lstatSync(parent);
  return directoryIdentity(info);
}

function manifestPlanDigest(plan) {
  return sha256(JSON.stringify(stable({
    root: plan.root, source: plan.source, target: plan.target, generated: plan.generated,
    preservation: plan.preservation, parent: plan.parent,
  })));
}

/** Plan an absent-target-only manifest repair. This function never writes. */
export function planProjectOnboardingManifestRepair({ rootDir = process.cwd(), deps: overrides = {} } = {}) {
  const fs = deps(overrides); let root;
  try { root = safeRoot(rootDir, fs); } catch (error) {
    return { schema: MANIFEST_REPAIR_SCHEMA, status: "unrepairable", root: null, diagnostics: [diagnostic("$.root", "unsafe_root", error.message, "use the exact physical project root")] };
  }
  let sourcePath; let targetPath;
  try {
    sourcePath = safePath(root, SOURCE, fs); targetPath = safePath(root, ".claude/pipeline.yaml", fs);
  } catch (error) {
    return { schema: MANIFEST_REPAIR_SCHEMA, status: "unrepairable", root, diagnostics: [diagnostic("$.root", "unsafe_path", error.message, "repair symbolic links in the project path")] };
  }
  let sourceBytes;
  try { sourceBytes = fs.readFileSync(sourcePath, "utf8"); } catch (error) {
    return { schema: MANIFEST_REPAIR_SCHEMA, status: "unrepairable", root, diagnostics: [diagnostic("$.source", "source_missing", error.message, "repair through the source owner")] };
  }
  const migrated = inspectRunnerProfileMigrationV3({ rootDir: root, deps: fs });
  if (migrated.status !== "ready" || migrated.sourceKind !== "v3" || !sourceEnablesCodex(root, fs)) {
    return { schema: MANIFEST_REPAIR_SCHEMA, status: "unrepairable", root, diagnostics: [diagnostic("$.source", "source_invalid", "pipeline.user.yaml is not a current Codex V3 source", "repair the source through its owning workflow")] };
  }
  let targetInfo = null; try { targetInfo = fs.lstatSync(targetPath); } catch {}
  if (targetInfo) return { schema: MANIFEST_REPAIR_SCHEMA, status: "unrepairable", root, diagnostics: [diagnostic("$.target", "target_present", "the manifest target already exists and will not be replaced", "remove it through its owning workflow")] };
  let parent;
  try { parent = manifestParentIdentity(root, fs); } catch (error) { return { schema: MANIFEST_REPAIR_SCHEMA, status: "unrepairable", root, diagnostics: [diagnostic("$.target.parent", "parent_invalid", error.message, "repair the physical .claude directory")] }; }
  const canonical = renderCanonicalV3Manifest({ rootDir: root, deps: fs });
  if (canonical.status !== "ready") return { schema: MANIFEST_REPAIR_SCHEMA, status: "unrepairable", root, diagnostics: canonical.diagnostics ?? [] };
  const plan = {
    schema: MANIFEST_REPAIR_SCHEMA, status: "ready", root,
    source: { path: SOURCE, sha256: sha256(sourceBytes), byteLength: Buffer.byteLength(sourceBytes, "utf8") },
    target: { path: ".claude/pipeline.yaml", status: "absent", sha256: null, byteLength: 0 },
    generated: { sha256: canonical.sha256, byteLength: canonical.byteLength },
    preservation: "absent-target-only", parent, planSha256: null, nextAction: null,
    diagnostics: [],
  };
  plan.planSha256 = manifestPlanDigest(plan);
  plan.nextAction = commandAction([ONBOARDING_SCRIPT, "apply-manifest-repair", "--root", root, "--plan-sha256", plan.planSha256, "--activate"], true, true, MANIFEST_REPAIR_SCHEMA, ["ready"]);
  return plan;
}

function sourceEnablesCodex(root, fs) {
  try {
    const parsed = parseYaml(fs.readFileSync(safePath(root, SOURCE, fs), "utf8"));
    return Array.isArray(parsed?.runners?.enabled)
      && parsed.runners.enabled.includes("codex");
  } catch { return false; }
}

/**
 * General, runner-aware form of `sourceEnablesCodex`. Used only where the
 * caller's own invoking runner (not always "codex") controls admission; the
 * Codex-specific helper above stays untouched for its own existing call
 * sites. (`selectedRunnerIsCodex`, the second Codex-specific helper this
 * comment used to name, was deleted by NVA-MANIFESTRUNNER-1 -- its two call
 * sites now use this function instead.)
 */
export function sourceEnablesRunner(root, fs, runner) {
  try {
    const parsed = parseYaml(fs.readFileSync(safePath(root, SOURCE, fs), "utf8"));
    return Array.isArray(parsed?.runners?.enabled)
      && parsed.runners.enabled.includes(runner);
  } catch { return false; }
}

function sourceRecoveryResult({
  status,
  root,
  category,
  sourceSha256 = null,
  nextAction = null,
  diagnostics = [],
}) {
  return {
    schema: SOURCE_RECOVERY_SCHEMA,
    status,
    root: root ?? null,
    category,
    sourceSha256,
    nextAction,
    diagnostics,
  };
}

// Repair-route metadata attached to every "unrepairable" diagnostic this
// planner returns (NVA-SOURCERECOVERY-1, corrected by NVA-RECOVERYDEADEND-1).
// `repairCommand` states explicitly, in typed form, that no automated repair
// route applies here and what the human must decide, so a session that
// reaches this diagnostic is never left to improvise a remedy the way the
// originating incident documents happened once already (a session that
// fabricated an unrelated "missing identity block" diagnosis and pointed at
// a pre-v3 sibling file). It also never names `plan-source-recovery` itself
// as an available next command: this planner is invoked from exactly one
// place, the `plan-source-recovery` subcommand
// (plugins/pipeline-core/scripts/project-onboarding-v3.mjs), so a diagnostic
// that named it as its own repair would be pointing at its own producer --
// the exact dead-end NVA-RECOVERYDEADEND-1 removed. The original
// `message`/`guidance` text on each diagnostic is never replaced by this --
// only paired with it.
const NO_AUTOMATED_REPAIR_ROUTE_REASON = "no_automated_repair_route";

function noAutomatedRepairRoute(guidance) {
  return { available: false, reason: NO_AUTOMATED_REPAIR_ROUTE_REASON, guidance };
}

/**
 * Diagnose only the source-owning boundary. This read-only planner must end
 * either in one exact sanctioned workflow or an explicit terminal
 * disposition; it never edits or guesses source authority.
 */
export function planProjectOnboardingSourceRecoveryV4({
  rootDir = process.cwd(),
  deps: overrides = {},
  // Echoed, never inferred (ADR-0051/ADR-0057 R1): a recovery result that does not
  // say which runner observed it cannot be consumed as identity-bound evidence, and
  // its own emitted actions would silently fall back to the literal default.
  runner = null,
  intent = null,
} = {}) {
  const fs = deps(overrides);
  let root;
  try {
    root = safeRoot(rootDir, fs);
  } catch {
    return sourceRecoveryResult({
      status: "unrepairable",
      root: null,
      category: "unavailable-evidence",
      diagnostics: [{
        ...lifecycleDiagnostic(
          "$.root",
          "source_evidence_unavailable",
          "the source root cannot be observed safely",
          "restore read access to the canonical physical project root",
        ),
        repairCommand: noAutomatedRepairRoute(
          "no automated repair route applies: this planner cannot resolve the project root at all, so it cannot even re-triage; a human must restore read access to the canonical physical project root before any command here can run",
        ),
      }],
    });
  }
  const inspected = inspectRunnerProfileMigrationV3({ rootDir: root, deps: fs });
  if (inspected.status === "recovery-required") {
    return sourceRecoveryResult({
      status: "recoverable",
      root,
      category: "unavailable-evidence",
      nextAction: commandAction(
        [MIGRATION_SCRIPT, "apply", "--root", root, "--activate"],
        true,
        true,
        "pipeline.runner-profile-migration-plan.v3",
        ["ready", "noop", "applied"],
      ),
      diagnostics: [lifecycleDiagnostic(
        "$.source",
        "source_transaction_recovery_required",
        "a pending V3 transaction prevents current source evidence",
        "deliver the migration recovery preview and explicitly activate the existing bounded recovery workflow",
      )],
    });
  }
  if (inspected.status !== "ready") {
    return sourceRecoveryResult({
      status: "unrepairable",
      root,
      category: "invalid-authority",
      diagnostics: [{
        ...lifecycleDiagnostic(
          "$.source",
          "source_authority_unrepairable",
          "the source is not one recognized authority that Public Core can reconstruct safely",
          "restore or correct pipeline.user.yaml through its external source-owning workflow",
        ),
        repairCommand: noAutomatedRepairRoute(
          "no automated repair route applies: this diagnostic is produced by the same read-only re-triage that would otherwise be offered as its own repair command, so naming it again would only send the reader in a circle; correct pipeline.user.yaml directly, using the validation diagnostics listed alongside this one for the specific reason it failed, through its external source-owning workflow",
        ),
        // NVA-RECOVERYDEADEND-1: the underlying validation diagnostics/errors
        // already present on `inspected` (from `inspectRunnerProfileMigrationV3`,
        // status "invalid-root" or "invalid-source") -- the actual reason the
        // source was not recognized, so a reader is not left to guess it.
        underlyingDiagnostics: inspected.diagnostics,
      }],
    });
  }
  if (inspected.sourceKind === "v3-refresh") {
    return sourceRecoveryResult({
      status: "recoverable",
      root,
      category: "stale-generated-projection",
      sourceSha256: inspected.sourceSha256,
      nextAction: commandAction(
        [MIGRATION_SCRIPT, "plan", "--root", root],
        false,
        false,
        "pipeline.runner-profile-migration-plan.v3",
        ["ready", "noop"],
      ),
      diagnostics: [lifecycleDiagnostic(
        "$.source",
        "source_projection_refresh_available",
        "the source is a recognized older V3 generated registry projection",
        "review the closed migration plan before explicit activation",
      )],
    });
  }
  if (["v0", "v1", "v2"].includes(inspected.sourceKind)) {
    return sourceRecoveryResult({
      status: "recoverable",
      root,
      category: "unsupported-source-transition",
      sourceSha256: inspected.sourceSha256,
      nextAction: commandAction(
        [MIGRATION_SCRIPT, "inspect", "--root", root],
        false,
        false,
        "pipeline.runner-profile-migration-inspect.v3",
        ["ready"],
      ),
      diagnostics: [lifecycleDiagnostic(
        "$.source",
        "legacy_source_transition_required",
        "the source is a recognized legacy authority",
        "continue only through the explicit V3 migration workflow",
      )],
    });
  }
  // Admission is bound to the invoking session's own runner (ADR-0051), not
  // always Codex: a V3 source that enables only Claude is a valid authority
  // for a Claude Code session. `selectedRunnerIsCodex` is superseded here.
  if (!sourceEnablesRunner(root, fs, runner)) {
    return sourceRecoveryResult({
      status: "unrepairable",
      root,
      category: "unsupported-source-transition",
      sourceSha256: inspected.sourceSha256,
      diagnostics: [{
        ...lifecycleDiagnostic(
          "$.source.runners.enabled",
          "source_runner_transition_unsupported",
          "this V3 source does not enable the invoking session's own runner",
          "enable this runner in the source's authority, or switch to a runner it already enables; this recovery planner will not rewrite it",
        ),
        repairCommand: noAutomatedRepairRoute(
          "no automated repair route applies: enabling a runner in the source's authority is a decision only a human makes -- this planner will not rewrite it; once the source enables the invoking runner, rerun plan-source-recovery to re-triage",
        ),
      }],
    });
  }
  // The source is current, but a project that project-uninstall stripped is not: name the route back instead of sending the
  // caller to the inspection that sent it here.
  if (observeUninstalledState(root, fs) !== null) {
    return sourceRecoveryResult({
      status: "unrepairable",
      root,
      category: "current-authority",
      sourceSha256: inspected.sourceSha256,
      nextAction: commandAction(lifecycleArgv([ONBOARDING_SCRIPT, "plan-reinstall", "--root", root], runner, intent ?? "onboarding"), false, false, REINSTALL_PLAN_SCHEMA, ["ready", "conflict", "unrepairable"]),
      diagnostics: [{
        ...lifecycleDiagnostic(
          "$.source",
          "source_is_current",
          "the V3 source is current; the project was stripped by project-uninstall",
          "run plan-reinstall, which regenerates the stripped projections from this source",
        ),
        repairCommand: { available: true, reason: "project_uninstalled", guidance: "run the journal-bound reinstall plan (plan-reinstall) and apply it" },
      }],
    });
  }
  return sourceRecoveryResult({
    status: "unrepairable",
    root,
    category: "current-authority",
    sourceSha256: inspected.sourceSha256,
    diagnostics: [{
      ...lifecycleDiagnostic(
        "$.source",
        "source_is_current",
        "the V3 source is current and is not the controlling recovery failure",
        "rerun the V4 lifecycle inspection and follow its controlling action",
      ),
      repairCommand: noAutomatedRepairRoute(
        "no automated repair route applies here: the source itself is not broken, so no source-recovery command is the fix; rerun the V4 lifecycle inspection (plan-source-recovery's own caller) and follow whatever controlling action it names instead",
      ),
    }],
  });
}

export function manifestRepairBinding(plan) {
  return {
    schema: plan.schema,
    root: plan.root,
    source: plan.source,
    target: plan.target,
  };
}

function manifestRepairResult({
  status,
  root,
  source = null,
  target = null,
  planSha256 = null,
  applyAction = null,
  diagnostics = [],
}) {
  return {
    schema: MANIFEST_REPAIR_PLAN_SCHEMA,
    status,
    root: root ?? null,
    source,
    target,
    planSha256,
    applyAction,
    diagnostics,
  };
}

export function currentRuntimeBaselines(root, intent, fs) {
  const baselines = freshBaselines(intent, { rootDir: root, fs });
  for (const relative of runtimePaths()) {
    const target = safePath(root, relative, fs);
    if (!fs.existsSync(target)) continue;
    const bytes = readBoundPhysicalFile(target, fs);
    baselines[relative] = {
      status: "present",
      bytes: decodeUtf8Strict(bytes, `runtime target ${relative}`),
    };
  }
  return baselines;
}

/**
 * Plan one generated-manifest repair. Only an absent target is reconstructable
 * by this writer. Every existing target returns a terminal disposition and
 * remains under its owning workflow.
 */
export function planProjectOnboardingManifestRepairV4({
  rootDir = process.cwd(),
  deps: overrides = {},
  // Echoed, never inferred (ADR-0051/ADR-0057 R1). Named sessionIntent because this
  // function already binds `intent` to the PARSED pipeline.user.yaml; the two are
  // different concepts and must not share a name.
  runner = null,
  sessionIntent = null,
} = {}) {
  const fs = deps(overrides);
  let root;
  try {
    root = safeRoot(rootDir, fs);
  } catch {
    return manifestRepairResult({
      status: "unrepairable",
      root: null,
      diagnostics: [lifecycleDiagnostic(
        "$.root",
        "manifest_repair_root_unavailable",
        "the project root cannot be observed safely",
        "restore the canonical physical root before retrying",
      )],
    });
  }
  const inspection = inspectRunnerProfileMigrationV3({ rootDir: root, deps: fs });
  // Admission is bound to the invoking session's own runner (ADR-0051), not
  // always Codex: a V3 source that enables only Claude is a valid authority
  // for a Claude Code session. `selectedRunnerIsCodex` is superseded here.
  if (inspection.status !== "ready" || inspection.sourceKind !== "v3" || !sourceEnablesRunner(root, fs, runner)) {
    return manifestRepairResult({
      status: "unrepairable",
      root,
      diagnostics: [lifecycleDiagnostic(
        "$.source",
        "manifest_repair_source_not_current",
        "manifest repair requires one current V3 source that enables the invoking session's own runner",
        "complete the source-owning recovery workflow first",
      )],
    });
  }
  // The portable seed establishes `project/pipeline.yaml` as the sole
  // authority.  A missing runtime projection may be reconstructed below, but
  // this writer must never treat that as permission to mask or replace a
  // malformed canonical project manifest.
  const canonicalManifest = loadManifest(root);
  if (canonicalManifest.status !== "ok" && !canonicalManifest.repair?.available && observeUninstalledState(root, fs) !== null) {
    // Not an owner-repair dead end: project-uninstall stripped the owned keys and its journal knows how to put them back.
    return {
      ...manifestRepairResult({
        status: "unrepairable",
        root,
        source: { path: SOURCE, sha256: inspection.sourceSha256 },
        diagnostics: [lifecycleDiagnostic(
          "$.authority.manifest",
          "canonical_manifest_stripped_by_uninstall",
          "the canonical project manifest is invalid because project-uninstall stripped its owned keys",
          "run plan-reinstall (node plugins/pipeline-core/scripts/project-onboarding-v3.mjs plan-reinstall --root <project-dir>); it regenerates the manifest from the current source",
        )],
      }),
      nextAction: commandAction(lifecycleArgv([ONBOARDING_SCRIPT, "plan-reinstall", "--root", root], runner, sessionIntent ?? "onboarding"), false, false, REINSTALL_PLAN_SCHEMA, ["ready", "conflict", "unrepairable"]),
    };
  }
  if (canonicalManifest.status !== "ok") {
    // A schema-less-but-otherwise-valid canonical manifest (backlog:
    // a-schema-less-project-pipeline-yaml-has-no-known-repair-path) is a normalizing repair,
    // not an owner-repair dead end -- loadManifest() surfaces that via `.repair`, and this
    // diagnostic must say so, never fall back to the generic "absent or invalid" code that
    // gives an operator no actionable next step for this specific, safely-detectable class.
    const manifestDiagnostic = canonicalManifest.repair?.available
      ? lifecycleDiagnostic(
        "$.authority.manifest",
        "canonical_manifest_schema_missing_repairable",
        "the canonical project manifest is missing the required top-level 'schema: pipeline.manifest.v0' field, but every other field validates",
        "normalize project/pipeline.yaml by adding 'schema: pipeline.manifest.v0' as a top-level key (loadManifest(..., { selfHeal: true }) confirms this is sufficient); apply the normalization through project/pipeline.yaml's owning authority workflow, then repair the runtime projection again",
      )
      : lifecycleDiagnostic(
        "$.authority.manifest",
        "canonical_manifest_requires_owner_repair",
        "the canonical project manifest is absent or invalid",
        "no command rewrites an existing invalid project/pipeline.yaml: edit it by hand, then re-check it with: node plugins/pipeline-core/scripts/project-onboarding-v3.mjs plan-manifest-repair --root <project-dir>; a manifest that project-uninstall stripped is regenerated by: node plugins/pipeline-core/scripts/project-onboarding-v3.mjs plan-reinstall --root <project-dir>",
      );
    return manifestRepairResult({
      status: "unrepairable",
      root,
      source: { path: SOURCE, sha256: inspection.sourceSha256 },
      diagnostics: [manifestDiagnostic],
    });
  }
  let intent;
  let projection;
  let sourceBytes;
  try {
    const sourcePath = safePath(root, SOURCE, fs);
    sourceBytes = readBoundPhysicalFile(sourcePath, fs);
    if (sha256(sourceBytes) !== inspection.sourceSha256) throw new Error("source changed after migration inspection");
    intent = parseYaml(decodeUtf8Strict(sourceBytes, SOURCE));
    const validation = validatePipelineUserV3(intent, { source: SOURCE });
    if (!validation.ok) throw new Error("source validation changed during manifest planning");
    projection = planRuntimeProjectionV3(intent, {
      source: SOURCE,
      baselines: currentRuntimeBaselines(root, intent, fs),
    });
    const sourceAfter = readBoundPhysicalFile(sourcePath, fs);
    if (sourceAfter.compare(sourceBytes) !== 0 || sha256(sourceAfter) !== inspection.sourceSha256) {
      throw new Error("source changed during manifest planning");
    }
  } catch {
    return manifestRepairResult({
      status: "unrepairable",
      root,
      source: { path: SOURCE, sha256: inspection.sourceSha256 },
      diagnostics: [lifecycleDiagnostic(
        "$.manifest",
        "manifest_unowned_bytes_unpreservable",
        "the existing manifest bytes cannot be projected while preserving unowned content",
        "repair the YAML syntax or restore the generated file from a trusted source, then plan again",
      )],
    });
  }
  if (projection.status !== "ready") {
    return manifestRepairResult({
      status: "unrepairable",
      root,
      source: { path: SOURCE, sha256: inspection.sourceSha256 },
      diagnostics: [lifecycleDiagnostic(
        "$.manifest",
        "manifest_unowned_bytes_unpreservable",
        "the manifest projection is not safely reconstructable",
        "repair the invalid unowned content through its owning workflow",
      )],
    });
  }
  const projected = projection.targets.find((entry) => entry.path === ".claude/pipeline.yaml");
  if (!projected || projected.after?.status !== "present" || typeof projected.after.bytes !== "string") {
    return manifestRepairResult({
      status: "unrepairable",
      root,
      source: { path: SOURCE, sha256: inspection.sourceSha256 },
      diagnostics: [lifecycleDiagnostic(
        "$.manifest",
        "manifest_projection_unavailable",
        "the V3 renderer produced no complete manifest target",
        "repair the runtime ownership manifest before retrying",
      )],
    });
  }
  let projectedManifest;
  try {
    projectedManifest = validateManifest(parseYaml(projected.after.bytes), { rootDir: root });
  } catch {
    projectedManifest = { status: "invalid" };
  }
  if (projectedManifest.status !== "ok") {
    return manifestRepairResult({
      status: "unrepairable",
      root,
      source: { path: SOURCE, sha256: inspection.sourceSha256 },
      diagnostics: [lifecycleDiagnostic(
        "$.manifest",
        "manifest_postimage_invalid",
        "the byte-preserving projection does not produce a valid manifest",
        "restore the unowned manifest structure through its owning workflow",
      )],
    });
  }
  const targetPath = safePath(root, ".claude/pipeline.yaml", fs);
  const beforeBytes = readBoundPhysicalFile(targetPath, fs, { optional: true });
  if (beforeBytes !== null) {
    return manifestRepairResult({
      status: "unrepairable",
      root,
      source: { path: SOURCE, sha256: inspection.sourceSha256 },
      diagnostics: [lifecycleDiagnostic(
        "$.manifest",
        "manifest_existing_target_requires_owner_repair",
        "an existing manifest cannot be replaced with an atomic no-replace publication",
        "repair or remove the generated manifest through its owning workflow, then create a new digest-bound plan",
      )],
    });
  }
  const afterBytes = Buffer.from(projected.after.bytes, "utf8");
  const binding = {
    schema: MANIFEST_REPAIR_PLAN_SCHEMA,
    root,
    source: { path: SOURCE, sha256: inspection.sourceSha256 },
    target: {
      path: ".claude/pipeline.yaml",
      before: describe(beforeBytes),
      after: describe(afterBytes),
      preservation: "absent-target-only",
    },
  };
  const planSha256 = sha256(JSON.stringify(stable(binding)));
  const plan = manifestRepairResult({
    ...binding,
    status: "ready",
    planSha256,
    applyAction: commandAction(
      [ONBOARDING_SCRIPT, "apply-manifest-repair", "--root", root, "--plan-sha256", planSha256, "--activate"],
      true,
      true,
      SCHEMA,
      RESTART_EXPECTED_STATUSES,
    ),
  });
  AUTHENTICATED_MANIFEST_REPAIRS.set(plan, {
    signature: JSON.stringify(plan),
    afterBytes,
  });
  return plan;
}
