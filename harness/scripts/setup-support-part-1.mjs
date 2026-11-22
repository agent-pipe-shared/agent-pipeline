// SPDX-License-Identifier: SUL-1.0
// Guard module "setup-support-part-1" (layer 0), split out of setup.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { closeSync, constants, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { parseYaml } from "../../plugins/pipeline-core/lib/yaml-lite.mjs";
import { validatePipelineUserV3 } from "../../plugins/pipeline-core/lib/runner-profiles-v3.mjs";
import { migrateLegacyRouting, projectClaudeRouteInputs, projectDirectRoutingDefaults, projectManifestRouting, projectPreset, routingProvenance, validateDirectRouting } from "../../plugins/pipeline-core/lib/routing-projection.mjs";

export const GENERATED_MARKER_PREFIX = "GENERATED from pipeline.user.yaml — edit there, then re-run setup";

export const HUMAN_FACING_LANGUAGES = Object.freeze(["de", "en"]);

export const RUNNER_PROFILE_V2_MIGRATION_COMMAND = "node plugins/pipeline-core/scripts/runner-profile-migration-v2.mjs";

export const RUNNER_PROFILE_V3_MIGRATION_COMMAND = "node plugins/pipeline-core/scripts/runner-profile-migration-v3.mjs";

export const ADVISOR_EXPORT_CONFIGURATION_COMMAND = "node setup.mjs --configure-advisor-export";

export const ADVISOR_EXPORT_DISCLOSURE = [
  "Advisor export is repository-scoped and enabled by default.",
  "The configured same-runner advisor receives one advisory question and the allowlisted repository candidate material needed to answer it.",
  "It does not authorize secrets, credentials, unrelated paths, raw question/answer persistence, or a runner/model substitution.",
  "Set advisor_export.consent to declined to opt out; only an explicit decline keeps Advisory off without starting a probe or child.",
].join("\n");

export const ADVISOR_EXPORT_ENABLED_STATUS = "Advisory export is enabled: the repository default applies unless consent is explicitly declined; only one advisory question and allowlisted candidate material may be exported.";

export const ADVISOR_EXPORT_DISABLED_STATUS = "Advisory is disabled: advisor export consent is explicitly declined.";

export function renderAdvisorExportStatus(advisorExport) {
  return advisorExport?.enabled === true ? ADVISOR_EXPORT_ENABLED_STATUS : ADVISOR_EXPORT_DISABLED_STATUS;
}

export function renderToolchainSetupReport(preflight) {
  if (!preflight || !Array.isArray(preflight.results)) return ["Toolchain prerequisites: unavailable (invalid preflight result)."];
  const relevant = preflight.results.filter(({ status }) => status !== "not_required");
  const lines = [`Toolchain prerequisites: ${preflight.ok ? "ready" : preflight.code}.`];
  for (const entry of relevant) {
    const version = entry.version === null ? "version n/a" : `version ${entry.version}`;
    lines.push(`  ${entry.tool}: ${entry.status} (${version})`);
    if (entry.affectedClaim) lines.push(`    Blocked claim: ${entry.affectedClaim}`);
    if (entry.installCommand) lines.push(`    Review, then run: ${entry.installCommand}`);
    else if (entry.guidance && entry.status !== "ready") lines.push(`    ${entry.guidance}`);
  }
  lines.push("  Setup did not install or modify any tool.");
  return lines;
}

/** V3 is the only setup authority after the runner-neutral advisory cutover. */
export function v3MigrationRequiredMessage(schema) {
  const source = schema === "pipeline.user.v2"
    ? "The detected pipeline.user.v2 is an accepted one-way V3 migration input."
    : schema === "pipeline.user.v1" || schema === undefined || schema === null
      ? "The detected legacy source is accepted only as a V3 migration input."
      : "pipeline.user.yaml is not a current pipeline.user.v3 authority.";
  return [
    `setup.mjs: runner-neutral advisory requires pipeline.user.v3 before setup can continue. ${source}`,
    "No source or runtime projection was written.",
    "Inspect and review the digest-only plan before explicit activation:",
    `  ${RUNNER_PROFILE_V3_MIGRATION_COMMAND} inspect --root \"$PWD\"`,
    `  ${RUNNER_PROFILE_V3_MIGRATION_COMMAND} plan --root \"$PWD\"`,
    `  ${RUNNER_PROFILE_V3_MIGRATION_COMMAND} apply --root \"$PWD\" --activate`,
  ].join("\n");
}

/**
 * P3B deliberately keeps activation outside this legacy compiler.  It must
 * not turn a v0/v1 route, especially its unresolved `terra` alias, into a
 * fresh authoritative runtime projection.  I3 validates, plans, and
 * transactionally applies the frozen v2 authority instead.
 */
export function v2MigrationRequiredMessage(schema) {
  const source = schema === "pipeline.user.v1"
    ? "The detected pipeline.user.v1 is accepted only as an I3 migration input."
    : schema === undefined || schema === null
      ? "pipeline.user.yaml is absent or unreadable."
      : "pipeline.user.yaml is not a current pipeline.user.v2 authority.";
  return [
    `setup.mjs: P3B requires pipeline.user.v2 before setup can continue. ${source}`,
    "No files were written; legacy v1 routing and its Terra alias were not compiled.",
    "Inspect and review the explicit migration before activation:",
    `  ${RUNNER_PROFILE_V2_MIGRATION_COMMAND} inspect --root \"$PWD\"`,
    `  ${RUNNER_PROFILE_V2_MIGRATION_COMMAND} plan --root \"$PWD\"`,
    `  ${RUNNER_PROFILE_V2_MIGRATION_COMMAND} apply --root \"$PWD\" --activate`,
  ].join("\n");
}

/** Patch only the optional public-safe V3 consent block. */
export function renderAdvisorExportConsent(sourceBytes, consent) {
  if (!["approved", "declined"].includes(consent)) throw new Error("advisor export consent must be approved or declined");
  const parsed = parseYaml(sourceBytes);
  const before = validatePipelineUserV3(parsed, { source: "pipeline.user.yaml" });
  if (!before.ok) throw new Error("pipeline.user.yaml must be valid pipeline.user.v3 before advisor export consent can change");
  const eol = sourceBytes.includes("\r\n") ? "\r\n" : "\n";
  const rendered = `advisor_export:${eol}  consent: ${JSON.stringify(consent)}${eol}`;
  const lines = sourceBytes.split(/(?<=\n)/u);
  let offset = 0;
  const blocks = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].replace(/[\r\n]+$/u, "");
    if (!/^advisor_export:\s*(?:#.*)?$/u.test(line)) {
      offset += lines[index].length;
      continue;
    }
    const start = offset;
    let end = sourceBytes.length;
    let cursor = offset + lines[index].length;
    for (let next = index + 1; next < lines.length; next += 1) {
      const candidate = lines[next].replace(/[\r\n]+$/u, "");
      if (candidate.length > 0 && !candidate.startsWith(" ") && !candidate.startsWith("\t")) {
        end = cursor;
        break;
      }
      cursor += lines[next].length;
    }
    blocks.push({ start, end });
    offset += lines[index].length;
  }
  if (blocks.length > 1) throw new Error("pipeline.user.yaml contains duplicate advisor_export blocks");
  const updated = blocks.length === 1
    ? `${sourceBytes.slice(0, blocks[0].start)}${rendered}${sourceBytes.slice(blocks[0].end)}`
    : `${rendered}${sourceBytes}`;
  const after = validatePipelineUserV3(parseYaml(updated), { source: "pipeline.user.yaml" });
  if (!after.ok || after.advisoryExport.consent !== consent) throw new Error("advisor export consent patch did not produce valid pipeline.user.v3 authority");
  return updated;
}

export function writeAdvisorExportConsentAtomic(path, bytes) {
  const info = lstatSync(path);
  if (!info.isFile() || info.isSymbolicLink()) throw new Error("pipeline.user.yaml must be a regular project-local file");
  const temporary = `${path}.advisor-export-${process.pid}-${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, bytes, { encoding: "utf8", flag: "wx", mode: info.mode & 0o777 });
    const descriptor = openSync(temporary, constants.O_RDONLY);
    try { fsyncSync(descriptor); } finally { closeSync(descriptor); }
    renameSync(temporary, path);
    fsyncDirectory(dirname(path));
  } catch (error) {
    try { if (existsSync(temporary)) unlinkSync(temporary); } catch {}
    throw error;
  }
}

// AGENTS.md is deliberately outside normal setup.  These constants identify only the
// one public legacy adapter that this repository shipped; unknown files are never read
// as text, copied, logged, or overwritten.
export const LEGACY_AGENTS_ADAPTER = Object.freeze({
  byteLength: 3510,
  gitBlob: "ede2f138fd199d2789f24e5f46ce1875ff1c2c10",
});

export const MIGRATED_AGENTS_ADAPTER = `# Agent-Pipeline optional runtime adapter

This file is a pointer, not a second ruleset.

At an actual session start or runtime re-entry, invoke
\`pipeline-core:pipeline-start\`. It is the required methodological entry and
loads the calibrated runtime authorities. Do not repeat it for an ordinary new
task, user message, tool result, commit, test, PO response, or active-goal
continuation within the same ready session.

Authorities: runtime manifest \`.claude/pipeline.yaml\` and Operating Model
\`docs/operating-model.md\`. Follow their re-entry rule.

For Codex and other non-Claude runtimes this is methodology-only. It claims no
Claude hooks, foreign tool or agent integration, model binding, or global host
enforcement.
`;

export const MIGRATED_AGENTS_ADAPTER_BLOB = "12edfb699af33d3bd688f6449870ecef0c6947ba";

export const PIPELINE_START_AUTHORITY = Object.freeze({
  reference: "pipeline-core:pipeline-start",
  byteLength: 33583,
  sha256: "78d141525a90f7ff97c4e34489b2f180531d3b77f0fa1480fcf323842a1e4335",
});

export const MIGRATED_AGENTS_DIRTY_TRANSITION = Object.freeze({ additions: 9, deletions: 62 });

// Adapter v2 extends the v1 runtime pointer with the AC-23 navigation entrypoint.
// Keep v1 exported and recognized: consumer projects may have completed the documented
// v1 migration before the architecture-map bundle was introduced.
export const CURRENT_MIGRATED_AGENTS_ADAPTER = `${MIGRATED_AGENTS_ADAPTER}
## Architecture Map & Navigation Bundle (AC-23)

The architecture of this repository is navigated through the machine-readable OKF v0.1 map bundle at [architecture/map/index.md](architecture/map/index.md).

Fresh sessions and task briefings follow the strict 6-step re-entry reading order (Doctrine §3.2):
1. \`AGENTS.md\` — entry point, conventions, and architecture map pointer
2. \`architecture/map/index.md\` — root map and inventory index
3. Concept files of the modules touched by the task (\`architecture/map/<module>.md\`)
4. Compiled decision summary (\`project/architecture-decisions.compiled.json\` or ADRs)
5. Lifecycle state / bootstrap (\`pipeline-core:pipeline-start\`)
6. Owned implementation surface
`;

export const CURRENT_MIGRATED_AGENTS_ADAPTER_BLOB = "5228bd1a4fb718c259a75e39631b779af9e68bf6";

export const CURRENT_MIGRATED_AGENTS_DIRTY_TRANSITION = Object.freeze({ additions: 21, deletions: 59 });

export const MIGRATED_AGENTS_ADAPTER_VERSIONS = Object.freeze([
  Object.freeze({
    version: "v1-runtime-pointer",
    text: MIGRATED_AGENTS_ADAPTER,
    byteLength: Buffer.byteLength(MIGRATED_AGENTS_ADAPTER),
    gitBlob: MIGRATED_AGENTS_ADAPTER_BLOB,
    dirtyTransition: MIGRATED_AGENTS_DIRTY_TRANSITION,
  }),
  Object.freeze({
    version: "v2-architecture-map",
    text: CURRENT_MIGRATED_AGENTS_ADAPTER,
    byteLength: Buffer.byteLength(CURRENT_MIGRATED_AGENTS_ADAPTER),
    gitBlob: CURRENT_MIGRATED_AGENTS_ADAPTER_BLOB,
    dirtyTransition: CURRENT_MIGRATED_AGENTS_DIRTY_TRANSITION,
  }),
]);

// ---- legacy v1 default answers (migration/test compatibility only) ----------------------------
export function buildDefaultAnswers() {
  const directRouting = projectDirectRoutingDefaults();
  const legacyProjection = projectClaudeRouteInputs(directRouting);
  return {
    schema: "pipeline.user.v1",
    setup: { intent: "unconfigured" },
    language: { human_facing: "en", agent_facing: "en" },
    agent_runtime: "claude-code",
    // `routing` is the sole editable v1 source. These two values are derived
    // compatibility projections for the still-stable Claude manifest only.
    routing: directRouting,
    ...legacyProjection,
    autonomy: { push_policy: "gated", branch_model: "feature-branch", wip_limit: 3 },
    gates: { dev_plan: "blocking", push: "blocking", security: "blocking", claude_md_max_lines: 200 },
  };
}

export function safeSpawn(spawn, command, args, opts = {}) {
  try {
    const res = spawn(command, args, { encoding: "utf8", windowsHide: true, ...opts });
    if (!res || res.error || res.status !== 0) return { ok: false, stdout: "" };
    return { ok: true, stdout: res.stdout ?? "" };
  } catch {
    return { ok: false, stdout: "" };
  }
}

// ---- optional AGENTS adapter migration ----------------------------------------------------------
// This boundary accepts only public-safe file metadata plus a detached digest result.  It never
// decodes, parses, retains, copies, or prints an unknown AGENTS.md body.
export function classifyAgentsAdapter({ exists, isFile = false, byteLength, gitBlob, isClean = false, worktreeBlob, additions, deletions } = {}) {
  if (!exists) return { status: "absent", mutable: false };
  if (!isFile || !Number.isInteger(byteLength)) return { status: "manual-po-gate", mutable: false };
  if (isClean && byteLength === LEGACY_AGENTS_ADAPTER.byteLength && gitBlob === LEGACY_AGENTS_ADAPTER.gitBlob) {
    return { status: "known-legacy", mutable: true };
  }
  const canonical = MIGRATED_AGENTS_ADAPTER_VERSIONS.find((variant) => (
    byteLength === variant.byteLength && gitBlob === variant.gitBlob
  ));
  if (isClean && canonical) return { status: "migrated", mutable: false, version: canonical.version };
  // A successful write is intentionally not staged by setup.  Recognize only a
  // documented legacy→canonical-version transition; no other dirty state is admissible.
  const inFlight = !isClean && gitBlob === LEGACY_AGENTS_ADAPTER.gitBlob
    ? MIGRATED_AGENTS_ADAPTER_VERSIONS.find((variant) => (
      byteLength === variant.byteLength &&
      worktreeBlob === variant.gitBlob &&
      additions === variant.dirtyTransition.additions &&
      deletions === variant.dirtyTransition.deletions
    ))
    : null;
  if (inFlight) return { status: "migrated", mutable: false, version: inFlight.version };
  return { status: "manual-po-gate", mutable: false };
}

export function inspectAgentsAdapter(rootDir, deps = {}) {
  const path = join(rootDir, "AGENTS.md");
  const exists = deps.existsSync ?? existsSync;
  if (!exists(path)) return classifyAgentsAdapter({ exists: false });
  let stat;
  try {
    stat = (deps.lstatSync ?? lstatSync)(path);
  } catch {
    return { status: "manual-po-gate", mutable: false };
  }
  if (!stat.isFile()) return classifyAgentsAdapter({ exists: true, isFile: false });
  const byteLength = stat.size;
  // Do not invoke any content helper. A known public Git blob plus clean working-tree
  // metadata is the fixed integrity proof; every other same-size file is manual/PO-only.
  if (![LEGACY_AGENTS_ADAPTER.byteLength, ...MIGRATED_AGENTS_ADAPTER_VERSIONS.map((variant) => variant.byteLength)].includes(byteLength)) {
    return classifyAgentsAdapter({ exists: true, isFile: true, byteLength });
  }
  const gitState = deps.agentsAdapterGitState
    ? deps.agentsAdapterGitState(path)
    : (() => {
        const spawn = deps.spawn ?? spawnSync;
        const index = safeSpawn(spawn, "git", ["ls-files", "--stage", "--", "AGENTS.md"], { cwd: rootDir }).stdout.trim();
        const blob = /^100\d+\s+([0-9a-f]{40})\s+\d+\tAGENTS\.md$/i.exec(index)?.[1] ?? null;
        let isClean = false;
        try { isClean = spawn("git", ["diff", "--quiet", "--", "AGENTS.md"], { cwd: rootDir }).status === 0; } catch { /* manual gate below */ }
        if (isClean || blob !== LEGACY_AGENTS_ADAPTER.gitBlob) return { gitBlob: blob, isClean };
        const numstat = safeSpawn(spawn, "git", ["diff", "--numstat", "--", "AGENTS.md"], { cwd: rootDir }).stdout.trim();
        const diff = /^(\d+)\t(\d+)\tAGENTS\.md$/.exec(numstat);
        const dirtyTransition = diff && MIGRATED_AGENTS_ADAPTER_VERSIONS.find((variant) => (
          byteLength === variant.byteLength &&
          Number(diff[1]) === variant.dirtyTransition.additions &&
          Number(diff[2]) === variant.dirtyTransition.deletions
        ));
        if (!dirtyTransition) return { gitBlob: blob, isClean };
        const worktreeBlob = safeSpawn(spawn, "git", ["hash-object", "--", "AGENTS.md"], { cwd: rootDir }).stdout.trim();
        return { gitBlob: blob, isClean, worktreeBlob, additions: Number(diff[1]), deletions: Number(diff[2]) };
      })();
  return classifyAgentsAdapter({
    exists: true,
    isFile: true,
    byteLength,
    gitBlob: gitState?.gitBlob,
    isClean: gitState?.isClean === true,
    worktreeBlob: gitState?.worktreeBlob,
    additions: gitState?.additions,
    deletions: gitState?.deletions,
  });
}

// ---- legacy-v0 migration / autonomy helpers (pure) ----------------------------------------------
/**
 * Legacy-v0 migration compatibility only. Interactive setup never calls this
 * function and never asks a subscription question.
 */
export function applyAboPreset(tier) {
  return projectPreset(tier === "pro" ? "pro" : "max", "claude");
}

/** @param {string} preset - "autonom"/"autonomous" or anything else ("conservative") */
export function applyAutonomyPreset(preset) {
  const p = String(preset ?? "").toLowerCase();
  if (p.startsWith("autonom")) return { push_policy: "standing-approved", branch_model: "direct-main", wip_limit: 3 };
  return { push_policy: "gated", branch_model: "feature-branch", wip_limit: 3 };
}

/**
 * Legacy-v0 test/migration compatibility for the former subscription preset
 * flow. New configuration and interactive setup use only v1 direct routes.
 */
export function resolveRoutingAnswers(aboIn, autonomyIn, previous) {
  let worktypes;
  let models;
  if (aboIn === "") {
    worktypes = {
      design: { ...previous.worktypes.design },
      feature: { ...previous.worktypes.feature },
      mini: { ...previous.worktypes.mini },
    };
    models = { ...previous.models };
  } else {
    ({ worktypes, models } = applyAboPreset(aboIn));
  }

  let autonomy;
  if (autonomyIn === "") {
    autonomy = previous.autonomy;
  } else {
    autonomy = applyAutonomyPreset(autonomyIn);
    if (autonomyIn.startsWith("autonom")) worktypes.feature.advisor = "opus";
  }

  return { worktypes, models, autonomy };
}

export function normalizeLang(value) {
  return HUMAN_FACING_LANGUAGES.includes(value) ? value : null;
}

/**
 * The source profile is the only authority for a runtime PO-facing language.
 * A missing, empty, or unsupported source value must never be repaired by a
 * default: that would emit an unreliable compiled authority.
 */
export function validateHumanFacingLanguage(value) {
  return HUMAN_FACING_LANGUAGES.includes(value)
    ? { ok: true, value }
    : { ok: false, reason: "language.human_facing must be an explicit supported value (de or en)" };
}

function renderDirectRoute(lines, indent, route) {
  lines.push(`${indent}runner: ${route.runner}`);
  lines.push(`${indent}selector:`);
  lines.push(`${indent}  kind: ${route.selector.kind}`);
  lines.push(`${indent}  value: ${route.selector.value}`);
  lines.push(`${indent}effort: ${route.effort}`);
  lines.push(`${indent}unavailability: ${route.unavailability}`);
  lines.push(`${indent}evidenceRequirement: ${route.evidenceRequirement}`);
}

/** Render the single editable v1 routing authority. */
export function renderDirectRoutingYaml(routing) {
  const checked = validateDirectRouting(routing);
  if (!checked.ok) throw new Error(`invalid direct routing: ${checked.errors.join(", ")}`);
  const lines = ["routing:", "  worktypes:"];
  for (const [profile, worktype] of Object.entries(routing.worktypes)) {
    lines.push(`    ${profile}:`);
    for (const phase of ["design_phase", "execution_phase", "advisor"]) {
      const route = worktype[phase];
      if (route === "off") lines.push(`      ${phase}: "off"`);
      else {
        lines.push(`      ${phase}:`);
        renderDirectRoute(lines, "        ", route);
      }
    }
  }
  lines.push("  duties:");
  for (const [duty, route] of Object.entries(routing.duties)) {
    lines.push(`    ${duty}:`);
    renderDirectRoute(lines, "      ", route);
  }
  return lines.join("\n");
}

// ---- pipeline.user.yaml: render + parse + validate ---------------------------------------------
/** Renders the FULL commented pipeline.user.yaml text for a given answers object. Deterministic:
 * same answers -> byte-identical text (idempotency, see file header). */
export function renderUserYaml(answers) {
  const a = answers;
  return `# pipeline.user.yaml — your personal Pipeline profile.
# The ONE file that makes the Pipeline "yours". The methodology core stays generic.
#
# Change it → re-run \`node setup.mjs\` (recompiles the runtime configs:
# .claude/settings.json plus the calibration/manifest pair at whichever tier is
# authoritative -- ADR-0053). This file is
# the SOURCE of intent — the compiled files are runtime-canonical and each
# carries a "GENERATED from pipeline.user.yaml" header; hand-edits THERE are detected
# as drift on the next \`setup.mjs\` run and overwritten only after confirmation
# (layer model).
#
# This is the committed TEMPLATE state with conservative but working defaults
# (a new colleague starts safe AND immediately functional). The SessionStart hook
# \`setup-check.mjs\` recognizes this unconfigured state. Personal coordinates and
# credentials belong only in ignored machine-local mapping, never in Public Core.

schema: ${a.schema}

setup:
  intent: ${a.setup.intent}                  # unconfigured | consumer | maintainer

language:
  human_facing: ${a.language.human_facing}                  # what the Pipeline PRODUCES: commits, reviews, new docs (de|en)
  agent_facing: ${a.language.agent_facing}                  # roles/guardrails/skills (recommended: en)
  # Note: the SHIPPED documentation is de (human) / en (agent).

agent_runtime: ${a.agent_runtime}          # claude-code (full enforcement) | other (methodology only → docs/runtime-boundary.md)

# Direct v1 route source. Every enabled duty/worktype names its runner surface,
# selector, effort, unavailability policy and required dispatch evidence. The
# generated Claude modelRouting and provider-neutral runnerRoutes are projections,
# never second editable authorities. Codex Terra aliases remain unresolved until
# a host/CLI route receipt observes a concrete model ID.
${renderDirectRoutingYaml(a.routing)}

autonomy:
  push_policy: ${a.autonomy.push_policy}                # gated | standing-approved
  branch_model: ${a.autonomy.branch_model}      # feature-branch | direct-main
  wip_limit: ${a.autonomy.wip_limit}

gates:
  dev_plan: ${a.gates.dev_plan}                # blocking | warn | off
  push: ${a.gates.push}
  security: ${a.gates.security}
  claude_md_max_lines: ${a.gates.claude_md_max_lines}

# OPTIONAL — omit entirely for zero added behavior (anti-bloat guarantee, ADR-0033/0034).
# Release/Promotion phase (optional SDLC tail phase): uncomment and adapt only for a project
# that actually deploys; see docs/deploy/README.md for the full guide. Two-environment
# vercel-preview/vercel-prod starter shape (fields ground-truthed in
# plugins/pipeline-core/scripts/pipeline-manifest.schema.json's \`release\` property):
#
# release:
#   environments:
#     test:
#       adapter: vercel-preview       # must reference a declared adapter (integrity check)
#       healthcheck: <command-or-workflow-ref>
#       rollback: <procedure-ref>     # MANDATORY per environment
#     prod:
#       adapter: vercel-prod
#       healthcheck: <command-or-workflow-ref>
#       rollback: <procedure-ref>
#       promotion: human-gate         # fixed value in v1
#   adapters:
#     vercel-preview:
#       executor: ci                  # ci | local -- the swappable driver
#       deploy: <workflow-ref>        # test-env deploy (merge-triggered), no release refs
#       credentials: oidc             # oidc | ci-secret | external -- never inline values
#     vercel-prod:
#       executor: ci
#       trigger:
#         refs:
#           - refs/tags/v*            # ci executor: release-triggering ref patterns
#       deploy: <workflow-ref>        # local executor: a command reference instead
#       credentials: oidc

# -----------------------------------------------------------------------------------------
# Advanced/autonomous example (NOT active — for orientation only; setup.mjs writes these
# values automatically when you choose "Autonomous" for the autonomy preset):
#
# autonomy:
#   push_policy:  standing-approved
#   branch_model: direct-main
#   wip_limit: 3
# -----------------------------------------------------------------------------------------
`;
}

/** Safe parse: returns the parsed object, or null on any read/parse/shape problem (fail-open). */
export function loadUserYamlSafe(path) {
  let raw;
  try {
    raw = readFileSync(path, "utf8");
  } catch {
    return { raw: null, parsed: null };
  }
  try {
    const parsed = parseYaml(raw);
    return { raw, parsed: parsed && typeof parsed === "object" ? parsed : null };
  } catch {
    return { raw, parsed: null };
  }
}

/** Merges a (possibly partial/invalid) previously-parsed user.yaml object over the defaults, so
 * re-running interactively pre-fills prompts with the user's own last answers where present. */
export function answersFromParsed(parsed, defaults = buildDefaultAnswers()) {
  if (!parsed || typeof parsed !== "object") return defaults;
  const d = defaults;
  const g = (obj, key, fallback) => (obj && typeof obj === "object" && obj[key] !== undefined ? obj[key] : fallback);
  // v0 had separate editable worktypes/models. Convert it once in memory to
  // the v1 sole source; setup validates the complete rendered v1 before any
  // source/runtime write. A v1 document remains structurally intact here so a
  // malformed source cannot be silently repaired by defaults.
  const routing = parsed.schema === "pipeline.user.v1" && parsed.routing && typeof parsed.routing === "object"
    ? parsed.routing
    : migrateLegacyRouting(parsed.worktypes, parsed.models);
  let legacyProjection;
  try {
    legacyProjection = projectClaudeRouteInputs(routing);
  } catch {
    legacyProjection = { worktypes: d.worktypes, models: d.models };
  }
  return {
    schema: "pipeline.user.v1",
    setup: { ...d.setup, ...(parsed.setup && typeof parsed.setup === "object" ? parsed.setup : {}) },
    language: { ...d.language, ...(parsed.language && typeof parsed.language === "object" ? parsed.language : {}) },
    agent_runtime: g(parsed, "agent_runtime", d.agent_runtime),
    routing,
    ...legacyProjection,
    autonomy: { ...d.autonomy, ...(parsed.autonomy ?? {}) },
    gates: { ...d.gates, ...(parsed.gates ?? {}) },
    // release: OPTIONAL passthrough only (ADR-0033/0034) -- no default, no merge-over-defaults
    // (there IS no default shape to merge over). Present in `parsed` only when a project
    // hand-edited pipeline.user.yaml to uncomment/fill in its own `release:` section; absent
    // otherwise, which is what keeps renderPipelineYaml()'s compiled output release-free
    // (anti-bloat guarantee) on every repo that never touches this.
    ...(parsed.release && typeof parsed.release === "object" ? { release: parsed.release } : {}),
  };
}

// ---- hashing + generated-marker helpers ---------------------------------------------------------
export function shortHash(text) {
  return createHash("sha256").update(text, "utf8").digest("hex").slice(0, 16);
}

export function generatedMarker(sourceHash) {
  return `${GENERATED_MARKER_PREFIX} (sourceHash: ${sourceHash})`;
}

export function extractRecordedHash(text) {
  if (typeof text !== "string") return null;
  const m = text.match(/sourceHash:\s*([0-9a-f]+)/);
  return m ? m[1] : null;
}

// ---- drift decision (pure) -----------------------------------------------------------------------
/**
 * @param {{existsOnDisk: boolean, parsedOk: boolean, existingRaw: string|null,
 *   wantedText: string, recordedHash: string|null, currentSourceHash: string}} args
 * @returns {{action: "write"|"skip"|"warn", reason: string}}
 */
export function decideCompileAction({ existsOnDisk, parsedOk, existingRaw, wantedText, recordedHash, currentSourceHash }) {
  if (!existsOnDisk) return { action: "write", reason: "initial" };
  if (!parsedOk) return { action: "warn", reason: "unparseable" };
  if (existingRaw === wantedText) return { action: "skip", reason: "up-to-date" };
  if (recordedHash === null) return { action: "write", reason: "baseline" };
  if (recordedHash !== currentSourceHash) return { action: "write", reason: "source-changed" };
  return { action: "warn", reason: "drift" };
}

/**
 * Pure resolution of what happens when `decideCompileAction()` returns "warn" (hand-edit
 * drift, or an existing file that failed to parse), given `--force`/`--yes` and whether the
 * run is interactive. Does no I/O and no prompting itself -- `applyCompileDecision()` uses
 * the returned disposition to decide whether to write immediately, prompt the user, or
 * refuse. `force` always wins over `interactive`: a forced run never blocks on a prompt.
 * @param {{force: boolean, interactive: boolean}} args
 * @returns {"write-forced"|"prompt"|"refuse"}
 */
export function resolveWarnDisposition({ force, interactive }) {
  if (force) return "write-forced";
  if (interactive) return "prompt";
  return "refuse";
}

// ---- compile targets (pure builders; I/O happens in the caller) ---------------------------------
/** @param {object|null} existing - previously-parsed settings.json, or null if absent/corrupt */
export function generateAgyHooks(rootDir) {
  const hooksDir = join(rootDir, ".agents");
  if (!existsSync(hooksDir)) mkdirSync(hooksDir, { recursive: true });
  const pluginRoot = "plugins/pipeline-core";
  const agyHooks = {
    $comment: "Antigravity hooks projection (Wave 3). Strictly maps Antigravity tools (run_command, write_to_file, replace_file_content, invoke_subagent) to the exact same guards as Claude Code.",
    hooks: {
      PreToolUse: [
        {
          matcher: "invoke_subagent",
          hooks: [{ type: "command", command: `node "${pluginRoot}/hooks/guard-dispatch.mjs"`, timeout: 10 }]
        },
        {
          matcher: "run_command",
          hooks: [
            { type: "command", command: `node "${pluginRoot}/hooks/guard-lifecycle-ready.mjs" --runner antigravity` },
            { type: "command", command: `node "${pluginRoot}/hooks/guard-git.mjs"`, timeout: 10 },
            { type: "command", command: `node "${pluginRoot}/hooks/guard-push.mjs"`, timeout: 10 }
          ]
        },
        {
          matcher: "write_to_file|replace_file_content",
          hooks: [
            { type: "command", command: `node "${pluginRoot}/hooks/guard-lifecycle-ready.mjs" --runner antigravity` },
            { type: "command", command: `node "${pluginRoot}/hooks/guard-gate-strength.mjs"` },
            { type: "command", command: `node "${pluginRoot}/hooks/guard-testpath.mjs"`, timeout: 10 },
            { type: "command", command: `node "${pluginRoot}/hooks/guard-devplan.mjs"`, timeout: 10 },
            { type: "command", command: `node "${pluginRoot}/hooks/guard-handover-size.mjs"`, timeout: 10 }
          ]
        }
      ],
      Stop: [
        {
          hooks: [
            { type: "command", command: `node "${pluginRoot}/hooks/stop-suggest.mjs"`, timeout: 10 }
          ]
        }
      ],
      SessionStart: [
        {
          matcher: "startup|resume|clear",
          hooks: [
            { type: "command", command: `node "${pluginRoot}/hooks/staleness-check.mjs"`, timeout: 15 },
            { type: "command", command: `node "${pluginRoot}/hooks/setup-check.mjs"`, timeout: 10 },
            { type: "command", command: `node "${pluginRoot}/hooks/codex-session-start-hint.mjs"`, timeout: 3 }
          ]
        },
        {
          matcher: "compact",
          hooks: [
            { type: "command", command: `node "${pluginRoot}/hooks/post-compact-reground.mjs"`, timeout: 10 }
          ]
        }
      ]
    }
  };
  return JSON.stringify(agyHooks, null, 2) + "\n";
}

export function compileSettingsJson(existing, answers, sourceHash) {
  const base =
    existing && typeof existing === "object"
      ? { ...existing }
      : {
          statusLine: { type: "command", command: "node plugins/pipeline-core/scripts/statusline-context.mjs" },
          // Standing push-approval is opt-in only (ADR-0017: no bleed-over into projects that
          // keep push gated) -- mirrors the same condition renderPipelineYaml() uses below.
          ...(answers.autonomy.push_policy === "standing-approved"
            ? { permissions: { allow: ["Bash(git push*)", "PowerShell(git push*)"] } }
            : {}),
          extraKnownMarketplaces: {
            "agent-pipeline": {
              source: { source: "github", repo: "agent-pipe-shared/agent-pipeline" },
            },
          },
          enabledPlugins: { "pipeline-core@agent-pipeline": true },
        };
  // The generic public marketplace binding is part of the staleness contract. It has no
  // owner-specific or private coordinates; unrelated caller entries remain untouched.
  const marketplaces =
    base.extraKnownMarketplaces && typeof base.extraKnownMarketplaces === "object"
      ? { ...base.extraKnownMarketplaces }
      : {};
  marketplaces["agent-pipeline"] = {
    source: { source: "github", repo: "agent-pipe-shared/agent-pipeline" },
  };
  base.extraKnownMarketplaces = marketplaces;
  base.$generated = generatedMarker(sourceHash);
  return base;
}

/** @param {object|null} existing - previously-parsed pipeline.json, or null if absent/corrupt */
export function compilePipelineJson(existing, answers, sourceHash) {
  const base =
    existing && typeof existing === "object"
      ? { ...existing }
      : {
          project: "pipeline-project",
          verify: "node harness/scripts/verify.mjs",
          handover: "docs/state.md",
          verification: "docs+tests",
          worktree: "optional",
          stakes: "unclassified",
          constraints: [],
          ritualExtensions: {},
        };
  base.autonomy = answers.autonomy.push_policy;
  base.branchModel = answers.autonomy.branch_model;
  base.wipLimit = answers.autonomy.wip_limit;
  base.claudeMdMaxLines = answers.gates.claude_md_max_lines;
  base.$generated = generatedMarker(sourceHash);
  return base;
}

/** Fully regenerated from a fixed template on every compile (see file header "COMPILE MODEL"). */
/** Renders the compiled `release:` section for the runtime manifest -- ONLY called with a
 * present object by renderPipelineYaml() below (ADR-0033/0034 anti-bloat guarantee: an absent
 * `release` in pipeline.user.yaml means the compiled manifest carries no release: section at
 * all, zero behavior change). Targeted serializer for the known release shape
 * (pipeline-manifest.schema.json's `release` property / pipeline.user.schema.json's mirror) --
 * not a generic YAML stringifier (this repo has no YAML serializer dependency, only the
 * yaml-lite PARSER, see file header imports). Returns "" on anything not a present object. */
export function renderReleaseSection(release) {
  if (!release || typeof release !== "object") return "";
  const lines = ["", "release:"];
  const environments = release.environments && typeof release.environments === "object" ? release.environments : {};
  const envKeys = Object.keys(environments);
  if (envKeys.length > 0) lines.push("  environments:");
  for (const key of envKeys) {
    const env = environments[key] ?? {};
    lines.push(`    ${key}:`);
    if (env.adapter !== undefined) lines.push(`      adapter: ${env.adapter}`);
    if (env.target !== undefined) lines.push(`      target: ${env.target}`);
    if (env.healthcheck !== undefined) lines.push(`      healthcheck: ${env.healthcheck}`);
    if (env.rollback !== undefined) lines.push(`      rollback: ${env.rollback}`);
    if (env.promotion !== undefined) lines.push(`      promotion: ${env.promotion}`);
  }
  const adapters = release.adapters && typeof release.adapters === "object" ? release.adapters : {};
  const adapterKeys = Object.keys(adapters);
  if (adapterKeys.length > 0) lines.push("  adapters:");
  for (const key of adapterKeys) {
    const ad = adapters[key] ?? {};
    lines.push(`    ${key}:`);
    if (ad.executor !== undefined) lines.push(`      executor: ${ad.executor}`);
    if (ad.trigger && Array.isArray(ad.trigger.refs)) {
      lines.push("      trigger:");
      lines.push("        refs:");
      for (const ref of ad.trigger.refs) lines.push(`          - ${ref}`);
    }
    if (ad.command !== undefined) lines.push(`      command: ${ad.command}`);
    if (ad.deploy !== undefined) lines.push(`      deploy: ${ad.deploy}`);
    if (ad.credentials !== undefined) lines.push(`      credentials: ${ad.credentials}`);
  }
  return lines.join("\n") + "\n";
}

export function renderModelRoutingYaml(worktypes, models) {
  const routing = projectManifestRouting(worktypes, models);
  const lines = [
    "modelRouting:",
    `  # Generated projection: ${routingProvenance("claude")} source=pipeline.user.yaml.`,
    "  # Do not edit this block as an independent routing authority.",
  ];
  for (const [role, assignment] of Object.entries(routing)) {
    lines.push(`  ${role}:`);
    lines.push(`    model: ${assignment.model}`);
    lines.push(`    effort: ${assignment.effort}`);
  }
  return lines.join("\n");
}

export function ensurePhysicalPrivateDirectory(commonDir, relativeDirectory) {
  let cursor = realpathSync(commonDir);
  for (const component of relativeDirectory.split(/[\\/]/u).filter(Boolean)) {
    cursor = join(cursor, component);
    if (!existsSync(cursor)) mkdirSync(cursor, { mode: 0o700 });
    const info = lstatSync(cursor);
    if (!info.isDirectory() || info.isSymbolicLink() || realpathSync(cursor) !== cursor) {
      throw new Error("unsafe local receipt directory");
    }
  }
  return cursor;
}

export function fsyncDirectory(path) {
  const descriptor = openSync(path, constants.O_RDONLY);
  try {
    fsyncSync(descriptor);
  } catch (error) {
    // Windows has no directory-handle fsync semantics: opening a directory read-only and
    // syncing it fails closed with EPERM/EINVAL/etc even though the prior file rename/fsync
    // already durably committed the data. Treat directory sync as best-effort on win32 only;
    // regular-file fsync elsewhere in this module remains hard on every platform.
    if (process.platform !== "win32" || !["EPERM", "EINVAL", "EISDIR", "EACCES", "ENOTSUP"].includes(error.code)) {
      throw error;
    }
  } finally {
    closeSync(descriptor);
  }
}
