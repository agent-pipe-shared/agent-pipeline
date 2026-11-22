#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { parseYaml } from "./plugins/pipeline-core/lib/yaml-lite.mjs";
import { validateAgainstSchema } from "./plugins/pipeline-core/lib/schema-lite.mjs";
import { loadManifest, loadPolicyLock, resolveHumanFacingLanguage, validateManifest } from "./plugins/pipeline-core/lib/manifest.mjs";
import { validatePipelineUserV2 } from "./plugins/pipeline-core/lib/runner-profiles-v2.mjs";
import { planRuntimeProjectionV2, readRuntimeProjectionV2Baselines } from "./plugins/pipeline-core/lib/runtime-projection-v2.mjs";
import { validatePipelineUserV3 } from "./plugins/pipeline-core/lib/runner-profiles-v3.mjs";
import { planRuntimeProjectionV3, readRuntimeProjectionV3Baselines } from "./plugins/pipeline-core/lib/runtime-projection-v3.mjs";
import { inspectProjectOnboardingV3 } from "./plugins/pipeline-core/lib/project-onboarding-v3.mjs";
import { validateV3BootstrapAuthority } from "./plugins/pipeline-core/scripts/v3-bootstrap-authority.mjs";
import { runToolchainPreflight } from "./plugins/pipeline-core/scripts/toolchain-preflight.mjs";
import { projectClaudeRouteInputs, validateDirectRouting } from "./plugins/pipeline-core/lib/routing-projection.mjs";
import { LEGACY_CALIBRATION, LEGACY_MANIFEST, NEUTRAL_CALIBRATION, NEUTRAL_MANIFEST, resolveAuthorityArtifactPath, resolveProjectAuthorityPaths } from "./plugins/pipeline-core/lib/project-authority.mjs";
import { ADVISOR_EXPORT_CONFIGURATION_COMMAND, ADVISOR_EXPORT_DISCLOSURE, CURRENT_MIGRATED_AGENTS_ADAPTER, PIPELINE_START_AUTHORITY, RUNNER_PROFILE_V3_MIGRATION_COMMAND, answersFromParsed, applyAutonomyPreset, compilePipelineJson, compileSettingsJson, decideCompileAction, extractRecordedHash, generateAgyHooks, inspectAgentsAdapter, loadUserYamlSafe, normalizeLang, renderAdvisorExportConsent, renderAdvisorExportStatus, renderToolchainSetupReport, renderUserYaml, resolveWarnDisposition, safeSpawn, shortHash, v3MigrationRequiredMessage, validateHumanFacingLanguage, writeAdvisorExportConsentAtomic } from "./plugins/pipeline-core/lib/setup-support-part-1.mjs";
import { publishPoGateProfileReceipt, renderPipelineYaml } from "./plugins/pipeline-core/lib/setup-support-part-2.mjs";

export { ADVISOR_EXPORT_CONFIGURATION_COMMAND, ADVISOR_EXPORT_DISABLED_STATUS, ADVISOR_EXPORT_DISCLOSURE, ADVISOR_EXPORT_ENABLED_STATUS, CURRENT_MIGRATED_AGENTS_ADAPTER, CURRENT_MIGRATED_AGENTS_ADAPTER_BLOB, CURRENT_MIGRATED_AGENTS_DIRTY_TRANSITION, GENERATED_MARKER_PREFIX, HUMAN_FACING_LANGUAGES, LEGACY_AGENTS_ADAPTER, MIGRATED_AGENTS_ADAPTER, MIGRATED_AGENTS_ADAPTER_BLOB, MIGRATED_AGENTS_ADAPTER_VERSIONS, MIGRATED_AGENTS_DIRTY_TRANSITION, PIPELINE_START_AUTHORITY, RUNNER_PROFILE_V2_MIGRATION_COMMAND, RUNNER_PROFILE_V3_MIGRATION_COMMAND, answersFromParsed, applyAboPreset, applyAutonomyPreset, buildDefaultAnswers, classifyAgentsAdapter, compilePipelineJson, compileSettingsJson, decideCompileAction, extractRecordedHash, generateAgyHooks, generatedMarker, inspectAgentsAdapter, loadUserYamlSafe, normalizeLang, renderAdvisorExportConsent, renderAdvisorExportStatus, renderDirectRoutingYaml, renderModelRoutingYaml, renderToolchainSetupReport, renderUserYaml, resolveRoutingAnswers, resolveWarnDisposition, shortHash, v2MigrationRequiredMessage, v3MigrationRequiredMessage, validateHumanFacingLanguage } from "./plugins/pipeline-core/lib/setup-support-part-1.mjs";
export { publishPoGateProfileReceipt, renderDirectRoutingProjectionsYaml, renderPipelineYaml } from "./plugins/pipeline-core/lib/setup-support-part-2.mjs";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));

export const ROOT_DIR = SCRIPT_DIR; // setup.mjs lives at the export root -- resolve relative

// to the SCRIPT's own location, not `process.cwd()`, so it stays correct no matter where the
// collegue invokes `node setup.mjs` from (PRD §6/§7: "runs anywhere").

const USER_YAML_PATH = join(ROOT_DIR, "pipeline.user.yaml");

const USER_SCHEMA_PATH = join(ROOT_DIR, "pipeline.user.schema.json");

const SETTINGS_JSON_PATH = join(ROOT_DIR, ".claude", "settings.json");

/**
 * Resolve where the compiled calibration (pipeline.json-shaped) and manifest
 * (pipeline.yaml-shaped) runtime targets belong (ADR-0053). Defers entirely
 * to the project-authority resolver instead of a hardcoded legacy path:
 *
 * - `ready` (neutral or legacy): honored as-is. A legacy-tier project keeps
 *   its compiled files in `.claude/` -- running setup never silently
 *   migrates a consumer to the neutral tier -- and a neutral-tier project's
 *   compiled files land in `project/`.
 * - `missing` (per the resolver, no *manifest* -- pipeline.yaml -- exists at
 *   either tier yet): the resolver keys this status off the manifest only
 *   (`readLayer`/`authority()` in project-authority.mjs), so it does not by
 *   itself distinguish a genuinely pristine project from a project that
 *   already has a legacy *calibration* (`.claude/pipeline.json`) but never
 *   adopted the optional manifest (CLAUDE.md documents the manifest as
 *   "optional, additive" -- a legacy consumer that skipped it is the
 *   expected case, not an exotic one). Seeding such a project at the neutral
 *   tier would orphan that live, still-read `.claude/pipeline.json` -- the
 *   exact drift class this ADR's Context section exists to prevent -- so a
 *   present legacy calibration file keeps this project on the legacy tier;
 *   the neutral tier is used only when no legacy calibration exists either,
 *   i.e. the project is genuinely pristine. Covered by dedicated tests.
 * - any other resolver status (`unsafe`, `migration-required`, `mixed`,
 *   `invalid-root`, `invalid`): the on-disk authority state is already
 *   ambiguous or broken. This generator does not attempt to repair that
 *   itself and keeps the previously established legacy target rather than
 *   guessing which tier the operator intended.
 */
export function resolveCompiledRuntimeTargets(rootDir = ROOT_DIR) {
  const resolved = resolveProjectAuthorityPaths({ rootDir });
  if (resolved.status === "ready") {
    return {
      source: resolved.source,
      calibrationPath: join(rootDir, resolved.calibration),
      manifestPath: join(rootDir, resolved.manifest),
    };
  }
  if (resolved.status === "missing") {
    if (existsSync(join(rootDir, LEGACY_CALIBRATION))) {
      return {
        source: "legacy",
        calibrationPath: join(rootDir, LEGACY_CALIBRATION),
        manifestPath: join(rootDir, LEGACY_MANIFEST),
      };
    }
    return {
      source: "neutral",
      calibrationPath: join(rootDir, NEUTRAL_CALIBRATION),
      manifestPath: join(rootDir, NEUTRAL_MANIFEST),
    };
  }
  return {
    source: "legacy",
    calibrationPath: join(rootDir, LEGACY_CALIBRATION),
    manifestPath: join(rootDir, LEGACY_MANIFEST),
  };
}

/**
 * Validate the v2 source and verify that its declared I2-owned runtime
 * projections are already current.  This is deliberately read-only: I3 owns
 * explicit activation, while the legacy setup compiler must never regenerate
 * a v1 source or overwrite a v2-owned projection.
 */
export function validateV2SourceAndRuntime(intent, rootDir = ROOT_DIR) {
  const source = "pipeline.user.yaml";
  const intentValidation = validatePipelineUserV2(intent, { source });
  if (!intentValidation.ok) {
    return { ok: false, reason: "invalid-v2-source", diagnostics: intentValidation.errors };
  }
  let projection;
  try {
    projection = planRuntimeProjectionV2(intent, {
      source,
      baselines: readRuntimeProjectionV2Baselines(rootDir),
    });
  } catch (error) {
    return { ok: false, reason: "v2-runtime-unreadable", diagnostics: [{ path: "$.runtime", code: "baseline_read", message: error.message }] };
  }
  if (projection.status !== "ready") {
    return { ok: false, reason: "invalid-v2-runtime", diagnostics: projection.diagnostics ?? [] };
  }
  const staleTargets = projection.targets.filter((target) => target.changed).map((target) => target.path);
  if (staleTargets.length > 0) {
    return { ok: false, reason: "v2-runtime-drift", diagnostics: staleTargets.map((path) => ({
      path,
      code: "runtime_projection_drift",
      message: "the declared v2 runtime projection is not current",
      repair: "run the explicit runner-profile migration apply command with activation",
    })) };
  }
  return { ok: true, diagnostics: [] };
}

/** Read back the complete generated V3 manifest, including optional document Policy state. */
export function validateV3ManifestReadback(rootDir = ROOT_DIR, deps = {}) {
  const result = (deps.loadManifest ?? loadManifest)(rootDir);
  if (result.status === "ok") return { ok: true, diagnostics: [] };
  return {
    ok: false,
    reason: "invalid-v3-manifest",
    diagnostics: [{
      path: "$.runtime.manifest",
      code: "manifest_readback",
      message: "the compiled V3 manifest, document Policy, or document runtime projection is invalid",
      repair: "repair the public source/runtime mismatch before setup or activation",
    }],
  };
}

/** Read-only V3 source and runtime convergence check used by normal setup. */
export function validateV3SourceAndRuntime(intent, rootDir = ROOT_DIR) {
  const source = "pipeline.user.yaml";
  const intentValidation = validatePipelineUserV3(intent, { source });
  if (!intentValidation.ok) return { ok: false, reason: "invalid-v3-source", diagnostics: intentValidation.errors };
  let projection;
  try {
    projection = planRuntimeProjectionV3(intent, { source, baselines: readRuntimeProjectionV3Baselines(rootDir) });
  } catch (error) {
    return { ok: false, reason: "v3-runtime-unreadable", diagnostics: [{ path: "$.runtime", code: "baseline_read", message: error.message }] };
  }
  if (projection.status !== "ready") return { ok: false, reason: "invalid-v3-runtime", diagnostics: projection.diagnostics ?? [] };
  const staleTargets = projection.targets.filter((target) => target.changed).map((target) => target.path);
  if (staleTargets.length > 0) {
    return { ok: false, reason: "v3-runtime-drift", diagnostics: staleTargets.map((path) => ({
      path,
      code: "runtime_projection_drift",
      message: "the declared V3 runtime projection is not current",
      repair: "run the explicit V3 runner-profile migration apply command with activation",
    })) };
  }
  const manifestReadback = validateV3ManifestReadback(rootDir);
  if (!manifestReadback.ok) return manifestReadback;
  return { ok: true, diagnostics: [] };
}

/** Validates the three authorities named by the migrated pointer before any target write. */
export function validateAgentsAdapterMigrationAuthority({ runtimeManifestText, pipelineStartAuthority, operatingModelPresent, rootDir = ROOT_DIR } = {}) {
  if (typeof runtimeManifestText !== "string") return { ok: false, reason: "runtime-manifest-unreadable" };
  if (validateCompiledPipelineYaml(runtimeManifestText, rootDir).status !== "ok") return { ok: false, reason: "runtime-manifest-invalid" };
  if (!pipelineStartAuthority || pipelineStartAuthority.reference !== PIPELINE_START_AUTHORITY.reference) return { ok: false, reason: "pipeline-start-reference-mismatch" };
  if (pipelineStartAuthority.byteLength !== PIPELINE_START_AUTHORITY.byteLength || pipelineStartAuthority.sha256 !== PIPELINE_START_AUTHORITY.sha256) return { ok: false, reason: "pipeline-start-authority-mismatch" };
  if (operatingModelPresent !== true) return { ok: false, reason: "operating-model-unavailable" };
  return { ok: true };
}

/**
 * Explicit migration only. Normal setup never calls this function, never creates AGENTS.md,
 * and never examines its presence. A rejected authority or adapter state returns before write.
 */
export function migrateAgentsAdapter(rootDir = ROOT_DIR, deps = {}) {
  let runtimeManifestText;
  try {
    runtimeManifestText = deps.runtimeManifestText
      ?? readFileSync(resolveAuthorityArtifactPath("manifest", { rootDir }).path, "utf8");
  } catch {
    return { ok: false, status: "authority-failed", reason: "runtime-manifest-unreadable", writes: 0 };
  }
  const present = (path) => {
    try { return (deps.lstatSync ?? lstatSync)(path).isFile(); } catch { return false; }
  };
  const pipelineStartPath = join(rootDir, "plugins", "pipeline-core", "skills", "pipeline-start", "SKILL.md");
  let pipelineStartAuthority = deps.pipelineStartAuthority;
  if (pipelineStartAuthority === undefined) {
    try {
      const stat = (deps.lstatSync ?? lstatSync)(pipelineStartPath);
      const sha256 = safeSpawn(deps.spawn ?? spawnSync, "sha256sum", [pipelineStartPath], { cwd: rootDir }).stdout.trim().split(/\s+/)[0];
      pipelineStartAuthority = { reference: PIPELINE_START_AUTHORITY.reference, byteLength: stat.isFile() ? stat.size : null, sha256 };
    } catch {
      pipelineStartAuthority = null;
    }
  }
  const authority = validateAgentsAdapterMigrationAuthority({
    runtimeManifestText,
    pipelineStartAuthority,
    operatingModelPresent: deps.operatingModelPresent ?? present(join(rootDir, "docs", "operating-model.md")),
    rootDir,
  });
  if (!authority.ok) return { ok: false, status: "authority-failed", reason: authority.reason, writes: 0 };

  const adapter = deps.agentsAdapterState ?? inspectAgentsAdapter(rootDir, deps);
  if (adapter.status === "known-legacy") {
    (deps.writeAgentsAdapter ?? writeFileSync)(join(rootDir, "AGENTS.md"), CURRENT_MIGRATED_AGENTS_ADAPTER);
    return { ok: true, status: "migrated", writes: 1 };
  }
  if (adapter.status === "absent" || adapter.status === "migrated") return { ok: true, status: adapter.status, writes: 0 };
  return { ok: false, status: "manual-po-gate", writes: 0 };
}

/**
 * Parses and validates a generated runtime manifest through the canonical manifest authority.
 * The CLI runs this before writing pipeline.user.yaml or any compiled target, preventing a
 * malformed or semantically invalid projection from leaving a partial compile behind.
 */
export function validateCompiledPipelineYaml(text, rootDir = ROOT_DIR) {
  let manifest;
  try {
    manifest = parseYaml(text);
  } catch (error) {
    return { status: "invalid", errors: [{ reason: error.message }], warnings: [] };
  }
  const result = validateManifest(manifest, { rootDir });
  if (result.status !== "ok") return result;
  const language = resolveHumanFacingLanguage(manifest);
  if (language.ok) return result;
  return {
    ...result,
    status: "invalid",
    errors: [{ path: "language.human_facing", expected: "an explicit compiled PO-facing language", got: "missing or unsupported", reason: language.reason }],
  };
}

/**
 * Check the source/runtime projection before PO-facing authoring. Consumers
 * still derive language only from the compiled runtime value; this guard merely
 * rejects a stale or hand-edited runtime projection rather than repairing it.
 */
export function validatePoFacingLanguageProjection(userYamlText, runtimeYamlText, rootDir = ROOT_DIR) {
  let source;
  let runtime;
  try {
    source = parseYaml(userYamlText);
    runtime = parseYaml(runtimeYamlText);
  } catch (error) {
    return { ok: false, reason: `unreadable PO-language projection: ${error.message}` };
  }
  if (source.schema === "pipeline.user.v3") {
    const v3 = validateV3SourceAndRuntime(source, rootDir);
    if (!v3.ok) return { ok: false, reason: "pipeline.user.v3 or its declared runtime projection is invalid; run the explicit V3 migration/apply workflow before PO-facing authoring" };
  } else if (source.schema === "pipeline.user.v2") {
    const v2 = validateV2SourceAndRuntime(source, rootDir);
    if (!v2.ok) return { ok: false, reason: "pipeline.user.v2 or its declared runtime projection is invalid; run the explicit v2 migration/apply workflow before PO-facing authoring" };
  } else {
    const schema = JSON.parse(readFileSync(USER_SCHEMA_PATH, "utf8"));
    const sourceShape = validateAgainstSchema(source, schema);
    if (!sourceShape.valid) return { ok: false, reason: "pipeline.user.yaml is invalid; correct it before PO-facing authoring" };
    if (!validateDirectRouting(source.routing).ok) {
      return { ok: false, reason: "pipeline.user.yaml direct routing is invalid; correct it before PO-facing authoring" };
    }
  }
  const sourceLanguage = validateHumanFacingLanguage(source.language?.human_facing);
  if (!sourceLanguage.ok) return sourceLanguage;
  const runtimeValidation = validateCompiledPipelineYaml(runtimeYamlText, rootDir);
  if (runtimeValidation.status !== "ok") return { ok: false, reason: "compiled runtime language is invalid; re-run setup" };
  const runtimeLanguage = resolveHumanFacingLanguage(runtime);
  if (!runtimeLanguage.ok) return runtimeLanguage;
  if (sourceLanguage.value !== runtimeLanguage.value) {
    return { ok: false, reason: "compiled runtime language disagrees with validated pipeline.user.yaml; re-run setup before PO-facing authoring" };
  }
  return { ok: true, value: runtimeLanguage.value };
}

// ---- private overlay lock preflight -------------------------------------------------------------
// The ignored overlay intentionally contains only an anonymous immutable Public-Core SHA.
// Account/path mapping and credentials remain machine-local and are neither parsed nor
// projected here; the generic public marketplace binding is compiled separately.
export function validateSharedLock(lockSha, checkedOutSha) {
  if (typeof lockSha !== "string" || !/^[0-9a-f]{40}$/i.test(lockSha)) {
    return { ok: false, reason: "missing-or-malformed-shared-sha" };
  }
  if (typeof checkedOutSha !== "string" || !/^[0-9a-f]{40}$/i.test(checkedOutSha)) {
    return { ok: false, reason: "unavailable-checked-out-sha" };
  }
  if (lockSha.toLowerCase() !== checkedOutSha.toLowerCase()) {
    return { ok: false, reason: "shared-sha-mismatch" };
  }
  return { ok: true };
}

/**
 * Setup owns no resolver or source trust runtime.  It nevertheless refuses to mutate
 * a governed checkout when its fixed managed lock is not statically resolved: this is
 * the same pre-mutation boundary the deploy guard receives through manifest validation.
 */
export function validatePolicyLockPreflight(rootDir, deps = {}) {
  const result = deps.policyLockResult ?? loadPolicyLock(rootDir);
  if (result.status === "unbound" || result.status === "resolved") return { ok: true };
  if (result.lock?.mode === "advisory") return { ok: true, warning: `managed policy lock status: ${result.status}` };
  return { ok: false, reason: `managed-policy-lock-${result.status}` };
}

export function readPrivateOverlayLock(rootDir, deps = {}) {
  if (deps.lockSha !== undefined || deps.checkedOutSha !== undefined) {
    return validateSharedLock(deps.lockSha, deps.checkedOutSha);
  }
  const overlayPath = join(rootDir, ".pipeline", "private-overlay.yaml");
  let lockSha;
  try {
    const parsed = parseYaml(readFileSync(overlayPath, "utf8"));
    lockSha = parsed?.shared?.sha;
  } catch {
    return { ok: false, reason: "missing-or-malformed-shared-sha" };
  }
  const head = safeSpawn(deps.spawn ?? spawnSync, "git", ["rev-parse", "HEAD"], { cwd: rootDir });
  return validateSharedLock(lockSha, head.ok ? head.stdout.trim() : null);
}

// ---- CLI I/O layer: real filesystem, real prompts, real exit -----------------------------------
function readJsonSafe(path) {
  if (!existsSync(path)) return { existsOnDisk: false, parsedOk: true, raw: null, parsed: null };
  let raw;
  try {
    raw = readFileSync(path, "utf8");
  } catch {
    return { existsOnDisk: true, parsedOk: false, raw: null, parsed: null };
  }
  try {
    return { existsOnDisk: true, parsedOk: true, raw, parsed: JSON.parse(raw) };
  } catch {
    return { existsOnDisk: true, parsedOk: false, raw, parsed: null };
  }
}

async function applyCompileDecision({ label, path, existingState, wantedText, sourceHash, interactive, rl, force = false }) {
  const recordedHash = extractRecordedHash(existingState.raw);
  const decision = decideCompileAction({
    existsOnDisk: existingState.existsOnDisk,
    parsedOk: existingState.parsedOk,
    existingRaw: existingState.raw,
    wantedText,
    recordedHash,
    currentSourceHash: sourceHash,
  });

  if (decision.action === "skip") {
    console.log(`  ${label}: already up to date (unchanged).`);
    return { wrote: false, decision };
  }
  if (decision.action === "write") {
    writeFileSync(path, wantedText);
    console.log(`  ${label}: compiled (${decision.reason}).`);
    return { wrote: true, decision };
  }

  // decision.action === "warn"
  const reasonText =
    decision.reason === "unparseable"
      ? "the existing file is not valid JSON/YAML -- please check it by hand"
      : "hand-edit drift detected (file diverges from the last compile, although pipeline.user.yaml has not changed since)";
  console.warn(`  WARNING ${label}: ${reasonText}.`);

  const disposition = resolveWarnDisposition({ force, interactive: interactive && !!rl });
  if (disposition === "write-forced") {
    console.warn(`  WARNING ${label}: --force/--yes set -- overwriting the hand-edited file WITHOUT confirmation.`);
    writeFileSync(path, wantedText);
    console.log(`  ${label}: overwritten (--force).`);
    return { wrote: true, decision };
  }
  if (disposition === "prompt") {
    const answer = (await rl.question(`  Overwrite ${label} anyway? [y/N] `)).trim().toLowerCase();
    if (["y", "yes", "j", "ja"].includes(answer)) {
      writeFileSync(path, wantedText);
      console.log(`  ${label}: overwritten (confirmation received).`);
      return { wrote: true, decision };
    }
  }
  console.warn(`  ${label}: NOT overwritten -- please reconcile manually.`);
  return { wrote: false, decision };
}

async function promptDirectRouting(rl, previous) {
  const edit = (await rl.question("Edit direct role/worktype routes now? [y/N] ")).trim().toLowerCase();
  const routing = structuredClone(previous);
  if (!['y', 'yes', 'j', 'ja'].includes(edit)) return routing;
  const routes = [];
  for (const [profile, worktype] of Object.entries(routing.worktypes)) {
    for (const phase of ["design_phase", "execution_phase", "advisor"]) {
      if (worktype[phase] !== "off") routes.push([`worktype ${profile}/${phase}`, worktype, phase]);
    }
  }
  for (const [duty, route] of Object.entries(routing.duties)) routes.push([`duty ${duty}`, routing.duties, duty]);
  for (const [label, parent, key] of routes) {
    const route = parent[key];
    const kind = (await rl.question(`${label} selector kind [alias/model-id] (${route.selector.kind}): `)).trim();
    const value = (await rl.question(`${label} selector value (${route.selector.value}): `)).trim();
    const effort = (await rl.question(`${label} effort [low/medium/high/xhigh/max] (${route.effort}): `)).trim();
    const unavailability = (await rl.question(`${label} when unavailable [defer/mapped-fallback] (${route.unavailability}): `)).trim();
    parent[key] = {
      ...route,
      selector: { kind: kind || route.selector.kind, value: value || route.selector.value },
      effort: effort || route.effort,
      unavailability: unavailability || route.unavailability,
    };
  }
  return routing;
}

async function promptAnswers(rl, previous) {
  console.log("\n=== Agent-Pipeline Setup ===\n");

  const runtimeIn = (await rl.question(`Runtime? [claude-code/other] (${previous.agent_runtime}) `)).trim();
  const agent_runtime = runtimeIn === "other" ? "other" : runtimeIn === "" ? previous.agent_runtime : "claude-code";
  if (agent_runtime === "other") {
    console.log(
      "  Note: 'other' means portable methodology without full hook/gate enforcement -- see docs/runtime-boundary.md.",
    );
  }

  const intentIn = (await rl.question(`Setup intent [consumer/maintainer] (${previous.setup.intent === "unconfigured" ? "consumer" : previous.setup.intent}): `)).trim();
  const intent = intentIn === "maintainer" ? "maintainer" : intentIn === "consumer" ? "consumer" : previous.setup.intent === "unconfigured" ? "consumer" : previous.setup.intent;

  const humanIn = (await rl.question(`Language -- human-facing (commits/reviews/new docs) [de/en] (${previous.language.human_facing}): `)).trim();
  const agentIn = (await rl.question(`Language -- agent-facing (roles/guardrails/skills) [de/en] (${previous.language.agent_facing}): `)).trim();

  const autonomyIn = (
    await rl.question(
      `Autonomy preset -- press Enter to KEEP your current autonomy setting, or type conservative/autonomous to re-pick a preset (overwrites it): `,
    )
  ).trim().toLowerCase();
  const routing = await promptDirectRouting(rl, previous.routing);
  const { worktypes, models } = projectClaudeRouteInputs(routing);
  const autonomy = autonomyIn === "" ? previous.autonomy : applyAutonomyPreset(autonomyIn);

  return {
    schema: "pipeline.user.v1",
    setup: { intent },
    language: { human_facing: humanIn ? normalizeLang(humanIn) : previous.language.human_facing, agent_facing: agentIn ? normalizeLang(agentIn) : previous.language.agent_facing },
    agent_runtime,
    routing,
    worktypes,
    models,
    autonomy,
    gates: previous.gates,
    // release: carried over unchanged (no prompt asks about it -- ADR-0033/0034 is opt-in via a
    // hand-edited pipeline.user.yaml, never via this interactive flow); only present at all when
    // `previous` (answersFromParsed of the existing file) already had one.
    ...(previous.release !== undefined ? { release: previous.release } : {}),
  };
}

function printNextSteps() {
  console.log(`
Setup complete.

Next steps:
  1. The generic public marketplace binding was compiled into .claude/settings.json.
     Install pipeline-core at project scope.
  2. Start a new Claude Code session -- the bootstrap check runs automatically
     (/pipeline-core:pipeline-start).
  3. Try a first run in the "quick" profile (details: SETUP.md).
  4. pipeline.user.yaml is adjustable any time -- re-run \`node setup.mjs\` afterwards.
  5. Before your first big feature: a quick look at docs/design/README.md pays
     off (optional design pre-stage, self-service brainstorming guide).
  6. Keep the plugin current -- project scope is the only supported
     install/update scope (an extra user-scope install becomes a stale
     second copy, never a shortcut); refresh with, always in this order:
       claude plugin marketplace update agent-pipeline
       claude plugin update pipeline-core@agent-pipeline --scope project
       /reload-plugins
     (details: docs/adr/0001-distribution-plugin-marketplace.md, addendum)

Details: SETUP.md (main entry point), docs/usage.md (day to day).
`);
}

export function parseArgv(argv) {
  return {
    defaults: argv.includes("--defaults"),
    help: argv.includes("--help") || argv.includes("-h"),
    force: argv.includes("--force") || argv.includes("--yes"),
    migrateAgentsAdapter: argv.includes("--migrate-agents-adapter"),
    publishPoProfile: argv.includes("--publish-po-profile"),
    configureAdvisorExport: argv.includes("--configure-advisor-export"),
  };
}

export async function run(argv = process.argv.slice(2), deps = {}) {
  const rootDir = deps.rootDir ?? ROOT_DIR;
  const userYamlPath = join(rootDir, "pipeline.user.yaml");
  const opts = parseArgv(argv);
  // CLI edge: setup.mjs is invoked directly by a session with no --runner flag
  // of its own. The one signal this process can observe is which runner is
  // executing it (CLAUDECODE is set by every Claude Code session, main and
  // subagent); reused rather than re-derived, the same convention already
  // resolved by pipeline-start-preflight.mjs and by the project-onboarding-v3
  // CLI. This is correct only at this entry point -- a library helper below
  // must never guess the same thing about a project it does not observe.
  const env = deps.env ?? process.env;
  const runner = env.CLAUDECODE === "1" ? "claude" : (env.ANTIGRAVITY_AGENT === "1" || env.AI_AGENT === "antigravity") ? "antigravity" : "codex";
  if (opts.help) {
    console.log(
      `Usage: node setup.mjs [--defaults] [--configure-advisor-export] [--publish-po-profile] [--migrate-agents-adapter] [--help]
  (no flags)     verify the current pipeline.user.v3 and V3-owned projections
  --defaults     same read-only V3 verification for CI/automation
  --configure-advisor-export
                 show the repository export disclosure, ask with default decline,
                 and atomically record approved/declined in pipeline.user.yaml
  --publish-po-profile  publish only the canonical primary PO-language receipt;
                 no runner/profile migration or runtime rewrite
  --migrate-agents-adapter  explicit, optional migration of the one recognized public legacy adapter
  --help         this text

Legacy v0/v1/v2 sources are never compiled. Review and activate their one-way V3 migration with:
  ${RUNNER_PROFILE_V3_MIGRATION_COMMAND} inspect --root "$PWD"
  ${RUNNER_PROFILE_V3_MIGRATION_COMMAND} plan --root "$PWD"
  ${RUNNER_PROFILE_V3_MIGRATION_COMMAND} apply --root "$PWD" --activate`,
    );
    return 0;
  }
  if (opts.migrateAgentsAdapter) {
    if (opts.defaults || opts.force || opts.publishPoProfile || opts.configureAdvisorExport || argv.length !== 1) {
      console.error("setup.mjs: --migrate-agents-adapter is a standalone explicit command; no files were written.");
      return 1;
    }
    const result = migrateAgentsAdapter(rootDir, deps);
    console.log(`AGENTS adapter migration: ${result.status}.`);
    return result.ok ? 0 : 2;
  }
  if (opts.publishPoProfile) {
    if (opts.defaults || opts.force || opts.configureAdvisorExport || argv.length !== 1) {
      console.error("setup.mjs: --publish-po-profile is a standalone explicit command; no profile or route was written.");
      return 1;
    }
    let userYamlText;
    let runtimeYamlText;
    try {
      userYamlText = readFileSync(userYamlPath, "utf8");
      runtimeYamlText = readFileSync(resolveAuthorityArtifactPath("manifest", { rootDir }).path, "utf8");
    } catch {
      console.error("setup.mjs: canonical primary PO-language source/runtime is unreadable; no receipt was written.");
      return 2;
    }
    const publish = (deps.publishPoGateProfileReceipt ?? publishPoGateProfileReceipt)({
      rootDir,
      userYamlText,
      runtimeYamlText,
      updatedAt: (deps.now ?? (() => new Date().toISOString()))(),
    }, deps);
    if (!publish.ok) {
      console.error(`setup.mjs: ${publish.code} (${publish.reason}); no profile, route or PRD was copied or rewritten.`);
      return 2;
    }
    console.log(`Repository-scoped PO profile receipt published for language ${publish.humanFacing}.`);
    return 0;
  }
  if (opts.force) {
    console.error("setup.mjs: --force/--yes cannot authorize a V3 authority write; use the explicit V3 apply --activate workflow.");
    return 2;
  }

  const { raw: existingUserYamlRaw, parsed: existingUserYamlParsed } = loadUserYamlSafe(userYamlPath);
  const hasV3Source = existingUserYamlRaw !== null && existingUserYamlParsed?.schema === "pipeline.user.v3";
  const needsV1Migration = existingUserYamlRaw !== null && existingUserYamlParsed?.schema !== "pipeline.user.v1";
  if (!hasV3Source) {
    const lifecycle = (deps.inspectProjectOnboardingV3 ?? inspectProjectOnboardingV3)({ rootDir, intent: "onboarding", runner });
    if (lifecycle.nextAction?.kind === "command") console.error("setup.mjs: governed onboarding requires its next typed recovery action; rerun pipeline-start to obtain it.");
    else console.error("setup.mjs: governed onboarding has no automatic repair available in this environment.");
    console.error(v3MigrationRequiredMessage(existingUserYamlParsed?.schema));
    return 2;
  }
  if (existingUserYamlParsed?.runners?.default === "codex") {
    const bootstrapAuthority = (deps.validateV3BootstrapAuthority ?? validateV3BootstrapAuthority)({ rootDir });
    if (bootstrapAuthority?.status !== "ready") {
      const lifecycle = (deps.inspectProjectOnboardingV3 ?? inspectProjectOnboardingV3)({ rootDir, intent: "onboarding", runner });
      if (lifecycle.nextAction?.kind === "command") console.error("setup.mjs: governed onboarding requires its next typed recovery action; rerun pipeline-start to obtain it.");
      else console.error("setup.mjs: governed onboarding has no automatic repair available in this environment.");
      console.error("setup.mjs: a projection-only V3 result is not operational readiness; current native Codex runtime readback is required.");
      return 2;
    }
  }
  if (opts.configureAdvisorExport) {
    if (opts.defaults || opts.force || argv.length !== 1) {
      console.error("setup.mjs: --configure-advisor-export is a standalone explicit command; no files were written.");
      return 1;
    }
    const validateV3 = deps.validateV3SourceAndRuntime ?? validateV3SourceAndRuntime;
    const v3 = validateV3(existingUserYamlParsed, rootDir);
    if (!v3.ok) {
      console.error(`setup.mjs: pipeline.user.v3 is not ready (${v3.reason}); advisor export consent was not changed.`);
      return 1;
    }
    console.log(ADVISOR_EXPORT_DISCLOSURE);
    let answer = deps.advisorExportConsentAnswer;
    if (answer === undefined) {
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      try { answer = await rl.question("Disable advisor export for this repository? [y/N] "); }
      finally { rl.close(); }
    }
    const normalized = String(answer ?? "").trim().toLowerCase();
    const consent = ["y", "yes", "j", "ja", "declined"].includes(normalized) ? "declined" : "approved";
    try {
      const updated = renderAdvisorExportConsent(existingUserYamlRaw, consent);
      (deps.writeAdvisorExportConsentAtomic ?? writeAdvisorExportConsentAtomic)(userYamlPath, updated);
    } catch (error) {
      console.error(`setup.mjs: advisor export consent was not recorded (${error.message}).`);
      return 1;
    }
    console.log(`Advisor export consent recorded as ${consent}.`);
    return 0;
  }
  if (existingUserYamlRaw !== null) {
    const sourceLanguage = validateHumanFacingLanguage(existingUserYamlParsed?.language?.human_facing);
    if (!sourceLanguage.ok) {
      console.error(`setup.mjs: ${sourceLanguage.reason}; correct pipeline.user.yaml before compiling.`);
      return 1;
    }
    const validateV3 = deps.validateV3SourceAndRuntime ?? validateV3SourceAndRuntime;
    const v3 = validateV3(existingUserYamlParsed, rootDir);
    if (!v3.ok) {
      console.error(`setup.mjs: pipeline.user.v3 is not ready (${v3.reason}); no files were written.`);
      for (const diagnostic of v3.diagnostics) console.error(`  ${diagnostic.path}: ${diagnostic.message}`);
      return 1;
    }
    console.log("pipeline.user.v3 and its runner-neutral advisory runtime projections are current; setup performed no writes.");
    const advisorExport = validatePipelineUserV3(existingUserYamlParsed, { source: "pipeline.user.yaml" }).advisoryExport;
    if (!advisorExport.enabled) {
      console.log(renderAdvisorExportStatus(advisorExport));
      console.log(`To review the disclosure and configure consent, run:\n  ${ADVISOR_EXPORT_CONFIGURATION_COMMAND}`);
    } else {
      console.log(renderAdvisorExportStatus(advisorExport));
    }
    let toolchain;
    try {
      toolchain = (deps.runToolchainPreflight ?? runToolchainPreflight)({ rootDir });
    } catch (error) {
      console.error(`setup.mjs: toolchain preflight failed (${error.message}); no tool was installed.`);
      return 2;
    }
    for (const line of renderToolchainSetupReport(toolchain)) console.log(line);
    return toolchain.exitCode;
    if (existingUserYamlParsed?.schema === "pipeline.user.v1") {
      const sourceSchema = JSON.parse(readFileSync(USER_SCHEMA_PATH, "utf8"));
      const sourceShape = validateAgainstSchema(existingUserYamlParsed, sourceSchema);
      const sourceRouting = validateDirectRouting(existingUserYamlParsed.routing);
      if (!sourceShape.valid || !sourceRouting.ok) {
        console.error("setup.mjs: pipeline.user.v1 is invalid; correct it before compiling. No files were written.");
        return 1;
      }
    }
  }
  const previous = answersFromParsed(existingUserYamlParsed, defaults);

  let rl = null;
  let answers;
  if (opts.defaults) {
    // Non-interactive setup has no environment-derived inputs: it writes deterministic public
    // defaults only. Account and machine mapping is intentionally out of scope.
    const routing = needsV1Migration ? previous.routing : defaults.routing;
    answers = {
      ...defaults,
      routing,
      ...projectClaudeRouteInputs(routing),
      setup: defaults.setup,
      // release: carried over from the existing pipeline.user.yaml, if any -- `--defaults`
      // resets the five interactive answers, never a hand-edited release: section (ADR-0033/0034).
      ...(previous.release !== undefined ? { release: previous.release } : {}),
    };
  } else {
    rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
      answers = await promptAnswers(rl, previous);
    } catch (err) {
      rl.close();
      console.error(`setup.mjs: interactive prompt failed (${err.message}). Try \`node setup.mjs --defaults\`.`);
      return 1;
    }
  }

  const userYamlText = renderUserYaml(answers);
  const compiledLanguage = validateHumanFacingLanguage(answers.language?.human_facing);
  if (!compiledLanguage.ok) {
    if (rl) rl.close();
    console.error(`setup.mjs: ${compiledLanguage.reason}; no files were written.`);
    return 1;
  }
  let parsedForValidation;
  try {
    parsedForValidation = parseYaml(userYamlText);
  } catch (err) {
    if (rl) rl.close();
    console.error(`setup.mjs: internal error -- generated pipeline.user.yaml failed to parse: ${err.message}`);
    return 1;
  }
  const schema = JSON.parse(readFileSync(USER_SCHEMA_PATH, "utf8"));
  const { valid, errors } = validateAgainstSchema(parsedForValidation, schema);
  const directRouting = validateDirectRouting(answers.routing);
  if (!valid || !directRouting.ok) {
    if (rl) rl.close();
    console.error("setup.mjs: internal error -- generated pipeline.user.yaml failed schema validation:");
    for (const e of errors) console.error(`  ${e}`);
    for (const e of directRouting.errors ?? []) console.error(`  routing: ${e}`);
    return 1;
  }

  const sourceHash = shortHash(userYamlText);
  const renderPipelineYamlFn = deps.renderPipelineYamlFn ?? renderPipelineYaml;
  const pipelineYamlWanted = renderPipelineYamlFn(answers, sourceHash);
  const manifestPreflight = validateCompiledPipelineYaml(pipelineYamlWanted, rootDir);
  const compiledTargets = (deps.resolveCompiledRuntimeTargets ?? resolveCompiledRuntimeTargets)(rootDir);
  const settingsJsonPath = join(rootDir, ".claude", "settings.json");
  const pipelineJsonPath = compiledTargets.calibrationPath;
  const pipelineYamlPath = compiledTargets.manifestPath;
  if (manifestPreflight.status !== "ok") {
    if (rl) rl.close();
    console.error(`setup.mjs: generated ${relative(rootDir, pipelineYamlPath)} failed canonical validation; no files were written:`);
    for (const error of manifestPreflight.errors) {
      console.error(`  ${error.reason ?? error.message ?? `${error.path}: expected ${error.expected}, got ${error.got}`}`);
    }
    return 1;
  }

  const policyLockPreflight = validatePolicyLockPreflight(rootDir, deps);
  if (!policyLockPreflight.ok) {
    if (rl) rl.close();
    console.error(`setup.mjs: managed policy lock failed (${policyLockPreflight.reason}); no files were written.`);
    return 1;
  }
  if (policyLockPreflight.warning) console.warn(`setup.mjs: WARNING ${policyLockPreflight.warning}.`);

  const lockPreflight = readPrivateOverlayLock(rootDir, deps);
  if (!lockPreflight.ok) {
    if (rl) rl.close();
    console.error(`setup.mjs: private-overlay Shared-SHA lock failed (${lockPreflight.reason}); no files were written.`);
    return 1;
  }

  if (existingUserYamlRaw !== userYamlText) {
    if (needsV1Migration) console.log("Migration preview: pipeline.user.v0 -> pipeline.user.v1 direct routes (Claude projection preserved; Codex aliases remain receipt-bound).");
    writeFileSync(userYamlPath, userYamlText);
    console.log("pipeline.user.yaml written.");
  } else {
    console.log("pipeline.user.yaml already up to date (unchanged).");
  }

  const interactive = !opts.defaults;

  console.log("\nCompiling runtime configs:");

  const settingsState = readJsonSafe(settingsJsonPath);
  const settingsWanted = JSON.stringify(compileSettingsJson(settingsState.parsed, answers, sourceHash), null, 2) + "\n";
  await applyCompileDecision({
    label: relative(rootDir, settingsJsonPath),
    path: settingsJsonPath,
    existingState: settingsState,
    wantedText: settingsWanted,
    sourceHash,
    interactive,
    rl,
    force: opts.force,
  });

  const pipelineJsonState = readJsonSafe(pipelineJsonPath);
  const pipelineJsonWanted = JSON.stringify(compilePipelineJson(pipelineJsonState.parsed, answers, sourceHash), null, 2) + "\n";
  await applyCompileDecision({
    label: relative(rootDir, pipelineJsonPath),
    path: pipelineJsonPath,
    existingState: pipelineJsonState,
    wantedText: pipelineJsonWanted,
    sourceHash,
    interactive,
    rl,
    force: opts.force,
  });

  const pipelineYamlExists = existsSync(pipelineYamlPath);
  const pipelineYamlRaw = pipelineYamlExists ? readFileSync(pipelineYamlPath, "utf8") : null;
  await applyCompileDecision({
    label: relative(rootDir, pipelineYamlPath),
    path: pipelineYamlPath,
    existingState: { existsOnDisk: pipelineYamlExists, parsedOk: true, raw: pipelineYamlRaw, parsed: null },
    wantedText: pipelineYamlWanted,
    sourceHash,
    interactive,
    rl,
    force: opts.force,
  });

  if (runner === "antigravity") {
    const agyHooksPath = join(rootDir, ".agents", "hooks.json");
    if (!existsSync(join(rootDir, ".agents"))) mkdirSync(join(rootDir, ".agents"), { recursive: true });
    writeFileSync(agyHooksPath, generateAgyHooks(rootDir));
    console.log("  .agents/hooks.json: compiled (Antigravity active).");
  }

  if (rl) rl.close();
  printNextSteps();
  return 0;
}

// Only auto-run when executed directly (`node setup.mjs`), never on import (setup.test.mjs
// imports the exported functions above without triggering the real CLI/exit) -- same
// Windows-safe pathToFileURL comparison used throughout this plugin (e.g.
// post-compact-reground.mjs, staleness-check.mjs).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run().then((code) => process.exit(code));
}
