// SPDX-License-Identifier: SUL-1.0

/**
 * Shared implementation-entry predicate for the architecture contract.
 *
 * This is deliberately read-only. Adoption authority answers whether a
 * scoped disposition exists; module inventory, fitness model, baseline, and
 * fitness evaluation answer whether the physical architecture evidence is
 * actually present and valid. One cannot substitute for the other.
 */
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import {
  checkPlanningAdoptionDisposition,
  generateAdoptionProposal,
  resolveAdoptionState,
} from "./architecture-adoption-state.mjs";
import { evaluateNavigationCurrency } from "./architecture-fitness-evaluators.mjs";
import { evaluateArchitectureFitness } from "./architecture-fitness-core.mjs";
import { inspectArchitectureReentryPointer, loadMapBundle, resolveModuleForPath } from "./architecture-module-inventory.mjs";
import { readCheckpointArchitectureDebt } from "./checkpoint-push-audit.mjs";
import { inspectArchitectureDesign } from "./architecture-design.mjs";
import { withClass9RequiredScope } from "./architecture-adoption-authority.mjs";
import { loadPhysicalArchitectureMap } from "./architecture-effective-decisions.mjs";
import { inspectArchitectureDecisionContinuity } from "./architecture-decision-continuity.mjs";

export const ARCHITECTURE_ENTRY_SCHEMA = "pipeline.architecture-entry-readiness.v1";
export const ARCHITECTURE_ENTRY_SCOPE = "architecture/map/";
const PRE_APPROVAL_DRAFT_DESIGN_CODES = new Set([
  "ARCHITECTURE-DESIGN-APPROVAL-REQUIRED",
  "ARCHITECTURE-DESIGN-APPROVAL-STALE",
  "ARCHITECTURE-DESIGN-AUTHORITY-NOT-SEALED",
  "ARCHITECTURE-DESIGN-CONTINUITY-STALE",
  "ARCHITECTURE-DESIGN-PACKAGE-REQUIRED",
  "DWP-FINAL-APPROVAL-STATE",
  "DWP-FINAL-APPROVAL-PRESENTATION",
  "DAA-PO-APPROVAL-INVALID",
  "DAA-DESIGN-APPROVAL-BINDING-DRIFT",
]);

/** The single definition of which planning-surface paths are architecture contracts (library and guard share it). */
/** The outcomes that decide a blocked planning fitness: everything except the report-only ones, and only finding/unavailable/unknown/unsupported. */
export function blockingFitnessOutcomes(outcomes, reportOnly = []) {
  const skipped = new Set(Array.isArray(reportOnly) ? reportOnly : []);
  return (Array.isArray(outcomes) ? outcomes : [])
    .filter((outcome) => !skipped.has(outcome) && outcome?.outcome !== "pass" && outcome?.outcome !== "excepted")
    .map((outcome) => ({
      classId: outcome.classId,
      propertyId: typeof outcome.propertyId === "string" ? outcome.propertyId : null,
      outcome: outcome.outcome,
      violations: (Array.isArray(outcome.violations) ? outcome.violations : []).slice(0, 5).map((violation) => {
        const text = typeof violation === "string" ? violation : JSON.stringify(violation);
        return text.length > 300 ? `${text.slice(0, 300)}...` : text;
      }),
    }));
}
/**
 * Class 9 (profile drift) is a repository state, not a property of the PRD: the accepted adoption snapshot differs from the current
 * profile and module snapshot, so every feature plan of the repository stays blocked until the adoption authority is renewed.
 */
export const PROFILE_DRIFT_REPAIR = "profile drift is a state of this repository, not of the PRD: the accepted architecture adoption snapshot differs from the current profile and module snapshot, so no plan can pass until the adoption authority is renewed. Read it with architecture-adoption.mjs status --root <root>, then renew it with architecture-adoption.mjs prepare and apply (the apply step carries the PO's signature)";
export function describeBlockingOutcome(outcome) {
  const first = outcome.violations[0];
  return `class ${outcome.classId}${outcome.propertyId ? ` (${outcome.propertyId})` : ""} ${outcome.outcome}${first ? `: ${first}` : ""}${outcome.classId === 9 ? `; ${PROFILE_DRIFT_REPAIR}` : ""}`;
}

export function architectureTouchedContracts(paths) {
  return (Array.isArray(paths) ? paths : []).filter((candidate) => /^(architecture\/|docs\/adr\/|schemas\/)/u.test(candidate));
}

const ARCHITECTURE_ADOPTION_SCRIPT = fileURLToPath(new URL("../scripts/architecture-adoption.mjs", import.meta.url));
const DEFAULT_PLAN_PATH_ROOTS = Object.freeze([
  ".claude", ".github", "app", "architecture", "backlog", "bin", "config", "docs", "governance",
  "harness", "lib", "plugins", "policies", "project", "roles", "schemas", "scripts",
  "specs", "src", "templates", "test", "tests",
]);
const SAFE_PLAN_ROOT_SEGMENT = /^[A-Za-z0-9._-]+$/u;
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

function collectPlanPathRootSegments(rawPaths, target) {
  for (const raw of Array.isArray(rawPaths) ? rawPaths : []) {
    if (typeof raw !== "string") continue;
    const normalized = raw.trim().replace(/\\/gu, "/").replace(/^\.\/+/u, "");
    const first = normalized.split("/")[0] ?? "";
    if (first !== "" && first !== "." && first !== ".." && SAFE_PLAN_ROOT_SEGMENT.test(first)) {
      target.add(first);
    }
  }
}

function discoverPlanPathRoots(root, read, extraScopes = []) {
  const roots = new Set(DEFAULT_PLAN_PATH_ROOTS);
  collectPlanPathRootSegments(extraScopes, roots);
  // C44 (Antigravity Windows UE finding): include real module/adoption roots (e.g. Source/, Tools/, Content/, Documentation/)
  // from the repository's own architecture artifacts instead of restricting PRDs to hardcoded lowercase JS/Node folders.
  try {
    const model = JSON.parse(read(resolve(root, "architecture/fitness-model.json"), "utf8"));
    for (const mod of Array.isArray(model?.modules) ? model.modules : []) {
      collectPlanPathRootSegments(mod?.ownedPaths, roots);
      collectPlanPathRootSegments(mod?.publicContracts, roots);
      collectPlanPathRootSegments(mod?.verificationEntryPoints, roots);
    }
  } catch { /* absent or unreadable fitness model */ }
  try {
    const adoption = JSON.parse(read(resolve(root, "architecture/adoption-state.json"), "utf8"));
    const scope = Array.isArray(adoption?.scope) ? adoption.scope : (typeof adoption?.scope === "string" ? [adoption.scope] : []);
    collectPlanPathRootSegments(scope, roots);
  } catch { /* absent or unreadable adoption state */ }
  try {
    const inventory = JSON.parse(read(resolve(root, "architecture/map/inventory.json"), "utf8"));
    for (const mod of Array.isArray(inventory?.modules) ? inventory.modules : []) {
      collectPlanPathRootSegments(mod?.ownedPaths, roots);
      collectPlanPathRootSegments(mod?.publicContracts, roots);
    }
  } catch { /* absent or unreadable inventory */ }
  if (read === readFileSync) {
    try {
      const map = loadMapBundle(root);
      for (const mod of Array.isArray(map?.modules) ? map.modules : []) {
        collectPlanPathRootSegments(mod?.ownedPaths, roots);
        collectPlanPathRootSegments(mod?.publicContracts, roots);
      }
    } catch { /* absent or unreadable map bundle */ }
  }
  return [...roots].sort((a, b) => b.length - a.length || (a < b ? -1 : a > b ? 1 : 0));
}

function buildPlanPathTokenRegex(roots) {
  const alternation = roots.map(escapeRegex).join("|");
  return new RegExp(
    `(?:^|[\\s\`"'([{])((?:(?:${alternation})\\/[A-Za-z0-9_@+./-]+)|(?:package(?:-lock)?\\.json|pnpm-lock\\.yaml|yarn-lock\\.yaml|yarn\\.lock|pipeline-manifest\\.schema\\.json|pipeline\\.user\\.schema\\.json))`,
    "gmu",
  );
}

/** C72 B14: the declared `implementationSurface` of the plan's pipeline-architecture-design block, or null when the block is absent, unreadable or lists no surface. */
function declaredImplementationSurface(source) {
  const blocks = [...String(source ?? "").matchAll(/^```pipeline-architecture-design\r?\n([\s\S]*?)^```\s*$/gmu)];
  if (blocks.length !== 1) return null;
  try {
    const surface = JSON.parse(blocks[0][1])?.implementationSurface;
    return Array.isArray(surface) && surface.length > 0 && surface.every((path) => typeof path === "string") ? [...new Set(surface)].sort() : null;
  } catch { return null; }
}

const EXCLUDED_PLAN_SECTION_RE = /^(#{1,6})\s*(?:out\s+of\s+scope|non[- ]?goals?|nicht[- ]?ziele|excluded\s+paths?)\b/iu;
const SURFACE_PLAN_SECTION_RE = /^(#{1,6})\s*(?:implementation\s+surface|owned\s+paths?|target\s+files?|changed\s+files?)\b/iu;
const HEADING_LEVEL_RE = /^(#{1,6})\s+/u;

function stripNonDesignFences(source) {
  const out = [];
  let fenceChar = null;
  let fenceLen = 0;
  let keepFence = false;
  for (const line of String(source ?? "").split(/\r?\n/u)) {
    if (fenceChar === null) {
      const open = /^\s*(```+|~~~+)\s*([^\s`~]*)/u.exec(line);
      if (open) {
        fenceChar = open[1][0];
        fenceLen = open[1].length;
        keepFence = open[2] === "pipeline-architecture-design";
        if (keepFence) out.push(line);
        continue;
      }
      out.push(line);
      continue;
    }
    const close = new RegExp(`^\\s*${escapeRegex(fenceChar)}{${fenceLen},}\\s*$`, "u");
    if (keepFence) out.push(line);
    if (close.test(line)) { fenceChar = null; fenceLen = 0; keepFence = false; }
  }
  return out.join("\n");
}

function stripExcludedPlanningSections(source) {
  const out = [];
  let inDesignFence = false;
  let skipLevel = null;
  for (const line of source.split("\n")) {
    if (/^\s*```pipeline-architecture-design\s*$/u.test(line)) { inDesignFence = true; if (skipLevel === null) out.push(line); continue; }
    if (inDesignFence) {
      if (/^\s*```\s*$/u.test(line)) inDesignFence = false;
      if (skipLevel === null) out.push(line);
      continue;
    }
    const heading = HEADING_LEVEL_RE.exec(line);
    if (heading) {
      const level = heading[1].length;
      if (skipLevel !== null && level <= skipLevel) skipLevel = null;
      if (skipLevel === null && EXCLUDED_PLAN_SECTION_RE.test(line)) { skipLevel = level; continue; }
    }
    if (skipLevel === null) out.push(line);
  }
  return out.join("\n");
}

function extractExplicitSurfaceSection(source) {
  const collected = [];
  let inDesignFence = false;
  let collectLevel = null;
  for (const line of source.split("\n")) {
    if (/^\s*```pipeline-architecture-design\s*$/u.test(line)) { inDesignFence = true; continue; }
    if (inDesignFence) { if (/^\s*```\s*$/u.test(line)) inDesignFence = false; continue; }
    const heading = HEADING_LEVEL_RE.exec(line);
    if (heading) {
      const level = heading[1].length;
      if (collectLevel !== null && level <= collectLevel) collectLevel = null;
      if (SURFACE_PLAN_SECTION_RE.test(line)) { collectLevel = level; continue; }
    }
    if (collectLevel !== null) collected.push(line);
  }
  return collected.join("\n");
}

function collectPlanTokens(text, tokenRegex) {
  const paths = new Set();
  for (const match of text.matchAll(tokenRegex)) {
    const candidate = match[1].replace(/[),.;:\]}`]+$/u, "");
    if (candidate.length > 0 && !candidate.split("/").some((part) => part === "" || part === "." || part === ".." || part.startsWith("-"))) paths.add(candidate);
  }
  return [...paths].sort();
}

export function extractPlanningSurfacePaths(rootDir, source, read = readFileSync, extraScopes = []) {
  const declared = declaredImplementationSurface(source);
  if (declared !== null) return declared;
  const root = resolve(rootDir);
  const tokenRegex = buildPlanPathTokenRegex(discoverPlanPathRoots(root, read, extraScopes));
  const cleaned = stripExcludedPlanningSections(stripNonDesignFences(source));
  const explicitSection = extractExplicitSurfaceSection(cleaned);
  if (explicitSection !== "") {
    const explicitPaths = collectPlanTokens(explicitSection, tokenRegex);
    if (explicitPaths.length > 0) return explicitPaths;
  }
  return collectPlanTokens(cleaned, tokenRegex);
}

export function deriveArchitecturePlanningSurface(rootDir, read = readFileSync, extraScopes = []) {
  const root = resolve(rootDir);
  let state;
  for (const relState of ["project/pipeline-state.json", ".claude/pipeline-state.json"]) {
    try {
      const candidate = JSON.parse(read(resolve(root, relState), "utf8"));
      if (candidate?.activeFeature?.planPath) { state = candidate; break; }
      if (!state) state = candidate;
    } catch { /* try next layout */ }
  }
  if (!state) return null;
  const planPath = state?.activeFeature?.planPath;
  if (typeof planPath !== "string" || planPath.trim() === "" || planPath.includes("\0")
    || planPath.startsWith("/") || planPath.includes("\\")
    || planPath.split("/").some((part) => part === "" || part === "." || part === "..")) return null;
  const plan = resolve(root, planPath);
  const planRelative = relative(root, plan);
  if (planRelative === "" || planRelative.startsWith(`..${sep}`) || planRelative.startsWith("..\\") || planRelative.includes("\0")) return null;
  let source;
  try { source = read(plan, "utf8"); } catch { return null; }
  const paths = extractPlanningSurfacePaths(root, source, read, extraScopes);
  return paths.length > 0 ? { planPath, paths } : null;
}

function physicalJson(root, relativePath, expectedSchema, validShape) {
  const path = resolve(root, relativePath);
  if (!existsSync(path)) return { status: "missing", path, schema: expectedSchema };
  try {
    if (!lstatSync(path).isFile()) return { status: "invalid", path, schema: expectedSchema };
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)
      || parsed.schema !== expectedSchema || (validShape && !validShape(parsed))) {
      return { status: "invalid", path, schema: expectedSchema };
    }
    return { status: "current", path, schema: expectedSchema };
  } catch {
    return { status: "unavailable", path, schema: expectedSchema };
  }
}

function proposalAction(root, inspectedDesign = null, deps = {}) {
  const design = inspectedDesign ?? (deps.inspectArchitectureDesign ?? inspectArchitectureDesign)(root);
  if (design.ok && design.status === "materialization-required") return {
    kind: "command", executable: "node",
    argv: [fileURLToPath(new URL("../scripts/pipeline-state.mjs", import.meta.url)), "materialize-architecture"],
    mutation: true, requiresConfirmation: false,
    expected: { schema: "pipeline.architecture-design-materialization.v1", statuses: ["materialized"] },
  };
  // C20 w252 (G20-5): a greenfield design cannot materialize while foreign entries sit beside the scaffold
  // (for example an adoption-state.json left by the brownfield route). Name them and the repair, never a bare code.
  if (!design.ok && design.code === "ARCHITECTURE-DESIGN-EXISTING-ESTATE") {
    const extra = [];
    try {
      for (const entry of readdirSync(resolve(root, "architecture")).sort()) if (entry !== "map") extra.push(`architecture/${entry}`);
      for (const entry of readdirSync(resolve(root, "architecture/map")).sort()) {
        if (entry !== "index.md" && entry !== "inventory.json") extra.push(`architecture/map/${entry}`);
      }
    } catch { /* the listing is guidance only */ }
    return {
      kind: "repair-required",
      code: "ARCHITECTURE-DESIGN-EXISTING-ESTATE",
      entries: extra,
      guidance: `The approved design can only materialize over the bare greenfield scaffold (architecture/map/index.md and inventory.json). Move these entries out of architecture/ (for example into scratch/, nothing is lost): ${extra.length ? extra.join(", ") : "(listing unavailable)"}. Then run: node "${fileURLToPath(new URL("../scripts/pipeline-state.mjs", import.meta.url))}" materialize-architecture. If an entry is your own committed architecture, this is not a greenfield repository: use the adoption proposal instead.`,
    };
  }
  if (!design.ok && design.status === "design-required" && typeof design.prdPath === "string") return {
    kind: "architecture-design-required",
    prdPath: design.prdPath,
    guidance: "Complete the architecture design block in this exact PO-bound PRD, then present and approve a new final design-workflow package before materialization.",
  };
  let proposal = null;
  try { proposal = generateAdoptionProposal(root); } catch { /* the primary refusal remains authoritative */ }
  return {
    kind: "collect-input",
    input: { name: "architecture-adoption-disposition", encoding: "utf8", trim: true, minBytes: 1, maxBytes: 128, singleLine: true, rejectNul: true },
    guidance: "Complete the governed architecture design before approval. A greenfield PRD includes one explicit pipeline-architecture-design package and scoped disposition in the normal PO decision. Existing repositories require the attached read-only adoption proposal and explicit PO disposition; bootstrap never invents or adopts their map.",
    designCode: design.code ?? null,
    proposal,
    proposalSchema: "pipeline.adoption-proposal.v1",
    proposalSource: ARCHITECTURE_ADOPTION_SCRIPT,
  };
}

function failure(root, code, message, artifacts, disposition, fitness = null, nextAction = null) {
  return {
    schema: ARCHITECTURE_ENTRY_SCHEMA,
    status: "blocked",
    root,
    code,
    message,
    artifacts,
    disposition,
    fitness,
    nextAction: nextAction ?? proposalAction(root),
  };
}

function checkpointDebtRepairAction(status) {
  return {
    kind: "repair-required",
    code: "ARCHITECTURE-CHECKPOINT-DEBT-REPAIR",
    path: status === "open" ? "architecture/map/" : ".git/agent-pipeline/feature-checkpoint-audit.jsonl",
    guidance: status === "open"
      ? "Update the affected architecture concept file or map index in a descendant commit, ensure the touched contract is represented, and re-run planning readiness. A checkpoint push never grants implementation authority over unresolved map debt."
      : "Restore readable checkpoint audit evidence through the sanctioned repository recovery route, then re-run planning readiness.",
  };
}

function inspectCheckpointDebt(root, map, deps) {
  // A non-Git directory cannot have received a checkpoint push. This also
  // preserves architecture inspection for uncommitted greenfield fixtures.
  if (!existsSync(resolve(root, ".git")) && !deps.readCheckpointArchitectureDebt) {
    return { status: "clear", openCount: 0, targets: [] };
  }
  let result;
  try {
    result = (deps.readCheckpointArchitectureDebt ?? readCheckpointArchitectureDebt)({ projectDir: root });
  } catch {
    return { status: "unavailable", openCount: 0, targets: [] };
  }
  if (!result?.ok || !Array.isArray(result.debt) || !Array.isArray(result.resolvedDebt)) {
    return { status: "unavailable", openCount: 0, targets: [] };
  }
  const open = result.debt.flatMap((record) => record.stalenessDebt ?? []);
  const provisional = result.resolvedDebt.flatMap((record) => record.stalenessDebt ?? []);
  if ([...open, ...provisional].some((entry) => entry?.type !== "architecture-map-stale"
    || typeof entry.contract !== "string" || typeof entry.target !== "string")) {
    return { status: "unavailable", openCount: 0, targets: [] };
  }
  const targets = [...new Set([...open, ...provisional].map((entry) => entry.target))].sort();
  if (open.length > 0) return { status: "open", openCount: open.length, targets };
  if (provisional.length > 0) {
    let currency;
    try {
      currency = (deps.evaluateNavigationCurrency ?? evaluateNavigationCurrency)({
        rootDir: root,
        inventory: map.modules,
        touchedContracts: [...new Set(provisional.map((entry) => entry.contract))],
        mode: "planning",
      });
    } catch {
      return { status: "unavailable", openCount: provisional.length, targets };
    }
    if (currency?.outcome !== "pass") return { status: "open", openCount: provisional.length, targets };
  }
  return { status: "clear", openCount: 0, targets: [] };
}

/**
 * C28e (Claude test run, PO 2026-11-13): class 9 cannot be measured for a repository adopted through an approved design package
 * (no adoption authority subject, so no accepted snapshot). It is report-only there, the same rule the greenfield-pending allowance
 * already applied at the first entry; every other unavailable class 9 still blocks.
 */
function isDesignPackageProfileDriftUnmeasured(outcome) {
  return outcome?.classId === 9 && outcome.propertyId === "profile-drift" && outcome.outcome === "unavailable"
    && outcome.details === "Valid approved-scoped authority is unavailable"
    && outcome.evidence?.status === "unavailable" && outcome.evidence?.source === "approved-design-package";
}

function projectPlanningFitness(fitness, { adoptionDisposition = null } = {}) {
  const outcomes = Array.isArray(fitness?.outcomes) ? fitness.outcomes : [];
  const expectedClasses = new Set(Array.from({ length: 10 }, (_, index) => index + 1));
  const seenClasses = new Set();
  const knownOutcomes = new Set(["pass", "finding", "excepted", "unavailable", "unsupported", "unknown"]);
  const malformed = outcomes.length !== 10 || outcomes.some((outcome) => {
    if (!Number.isInteger(outcome?.classId) || !expectedClasses.has(outcome.classId)
      || seenClasses.has(outcome.classId) || !knownOutcomes.has(outcome.outcome)) return true;
    seenClasses.add(outcome.classId);
    return false;
  });
  if (malformed || seenClasses.size !== 10) {
    return { blockingOverallStatus: "unavailable", reportOnly: [], malformed: true };
  }
  const reportOnly = outcomes.filter((outcome) => (
    outcome.classId === 10
      && outcome.outcome === "unavailable"
      && outcome.evidence?.status === "unavailable"
      && Array.isArray(outcome.evidence?.required)
      && outcome.evidence.required.includes("measured-calibration")
      && outcome.evidence.required.includes("explicit-threshold-promotion")
  ) || isDesignPackageProfileDriftUnmeasured(outcome));
  const blocking = outcomes.filter((outcome) => !reportOnly.includes(outcome));
  let blockingOverallStatus = "pass";
  if (blocking.some((outcome) => outcome.outcome === "finding")) blockingOverallStatus = "blocked";
  else if (blocking.some((outcome) => outcome.outcome === "unavailable")) blockingOverallStatus = "unavailable";
  else if (blocking.some((outcome) => outcome.outcome === "excepted")) blockingOverallStatus = "excepted";
  else if (blocking.some((outcome) => outcome.outcome === "unknown")) blockingOverallStatus = "unknown";
  else if (blocking.some((outcome) => outcome.outcome === "unsupported")) blockingOverallStatus = "unsupported";
  return { blockingOverallStatus, reportOnly, malformed: false };
}

/**
 * D165 D1: the same projection inspectArchitectureEntryReadiness uses (uncalibrated class 10 is report-only),
 * exposed unchanged so the implementation entry guard decides on the identical blocking status.
 */
export function planningFitnessBlockingStatus(fitness) {
  return projectPlanningFitness(fitness);
}

/** Expose task-scoped decisions without assigning unknown paths or promoting legacy ADRs. */
export function inspectPlanningDecisionApplicability(root, surface, now,
  { loadPhysicalMap = loadPhysicalArchitectureMap,
    inspectDecisions = inspectArchitectureDecisionContinuity } = {}) {
  const paths = Array.isArray(surface?.paths) ? surface.paths : [];
  const observedAt = now instanceof Date && Number.isFinite(now.getTime())
    ? now.toISOString() : null;
  if (observedAt === null) return { status: "unavailable", areas: [],
    unresolvedPaths: [...paths], code: "ARCH-DECISION-CLOCK-UNAVAILABLE" };
  let inventory;
  try { inventory = loadPhysicalMap(root); } catch { inventory = null; }
  if (!inventory) return { status: "unavailable", areas: [], unresolvedPaths: [...paths],
    code: "ARCH-DECISION-MODULE-INVENTORY-UNAVAILABLE" };
  const areas = new Set();
  const unresolvedPaths = [];
  for (const path of paths) {
    let owner = null;
    try { owner = typeof path === "string" ? resolveModuleForPath(path, inventory) : null; }
    catch { /* an invalid optional path is a diagnostic, not module authority */ }
    if (owner) areas.add(owner.id);
    else unresolvedPaths.push(path);
  }
  const projections = [...areas].sort().map((area) => {
    try { return inspectDecisions({ rootDir: root, area, now: observedAt }); }
    catch { return { area, status: "blocked", code: "ARCH-DECISION-SOURCE-UNAVAILABLE",
      decisions: [], findings: [], projectionSha256: null }; }
  });
  return {
    status: projections.some((item) => item.status === "blocked") ? "blocked"
      : projections.some((item) => item.status === "advisory") || unresolvedPaths.length > 0
        ? "advisory" : "ready",
    areas: projections,
    unresolvedPaths,
  };
}

/** Live on native Windows, 2026-11-10: the bare refusal sent the agent into the plugin's source to learn which finding blocked it. */
function blockedDecisionFindings(applicability) {
  const named = [...new Set(applicability.areas.filter(item => item.status === "blocked").flatMap(item => (Array.isArray(item.findings) && item.findings.length
    ? item.findings.map(entry => `${item.area}: ${entry.code}${entry.path ? ` (${entry.path})` : ""}${typeof entry.cause === "string" ? ` [${entry.cause}]` : ""}`)
    : [`${item.area}: ${item.code ?? "no finding recorded"}`])))];
  if (named.length === 0) return "";
  return ` Blocking: ${named.slice(0, 6).join("; ")}${named.length > 6 ? `; and ${named.length - 6} more` : ""}.`;
}

export function summarizePlanningDecisionApplicability(value) {
  if (!value || !Array.isArray(value.areas) || !Array.isArray(value.unresolvedPaths)) return null;
  return {
    schema: "pipeline.architecture-planning-decisions.v1",
    status: value.status,
    areas: value.areas.map((item) => ({ area: item.area, status: item.status,
      decisions: Array.isArray(item.decisions)
        ? item.decisions.map(({ id, digest: decisionSha256, path }) => ({ id, decisionSha256, path })) : [],
      findingCount: Array.isArray(item.findings) ? item.findings.length : 0 })),
    unresolvedPaths: value.unresolvedPaths,
  };
}

/**
 * Inspect the evidence required before a project enters implementation.
 * `taskScope` is intentionally optional; callers entering the shared project
 * lifecycle check the architecture-map disposition itself, while tests and
 * other readers may bind a narrower task scope explicitly.
 */
export function inspectArchitectureEntryReadiness({ rootDir = process.cwd(), taskScope = null, planningSurface = undefined, now = new Date(), preApprovalPreview = false, deps = {} } = {}) {
  const root = resolve(rootDir);
  const adoption = (deps.resolveAdoptionState ?? resolveAdoptionState)(root, now);
  const design = (deps.inspectArchitectureDesign ?? inspectArchitectureDesign)(root, taskScope);
  const hasMaterializedReceipt = existsSync(resolve(root, "architecture/design-materialization.json"));
  const isPreApprovalMaterialized = Boolean(
    preApprovalPreview
    && hasMaterializedReceipt
    && !design.ok
    && PRE_APPROVAL_DRAFT_DESIGN_CODES.has(design.code),
  );
  const disposition = design.ok && design.materializationKind !== "prospective-adr-only"
    && ["materialization-required", "materialized"].includes(design.status)
    ? { ok: true, disposition: design.disposition, scope: design.scope, authority: design.authority }
    : isPreApprovalMaterialized
      ? (deps.checkPlanningAdoptionDisposition
        ? deps.checkPlanningAdoptionDisposition(root, taskScope, now)
        : (adoption.expired || adoption.authorityError
          ? checkPlanningAdoptionDisposition(root, taskScope, now)
          : {
            ok: true,
            disposition: ["approved-scoped", "deferred", "partial"].includes(adoption.state) ? adoption.state : "approved-scoped",
            scope: adoption.scope ?? [],
            authority: adoption.closedFeature ? "approved-design-package" : "adoption-state",
          }))
      : (deps.checkPlanningAdoptionDisposition ?? checkPlanningAdoptionDisposition)(root, taskScope, now);
  const map = loadMapBundle(root);
  const reentryPointer = inspectArchitectureReentryPointer(root);
  const fitnessModel = physicalJson(root, "architecture/fitness-model.json", "pipeline.fitness-model.v1", (value) =>
    typeof value.profileId === "string"
    && Number.isInteger(value.revision) && value.revision > 0
    && Array.isArray(value.modules)
    && Array.isArray(value.allowedBoundaryCrossings)
    && value.antiFragmentationPolicy !== null
    && typeof value.antiFragmentationPolicy === "object"
    && !Array.isArray(value.antiFragmentationPolicy));
  const baseline = physicalJson(root, "architecture/baseline.json", "pipeline.architecture-baseline.v1", (value) =>
    Number.isInteger(value.baselineRevision) && value.baselineRevision > 0
    && Array.isArray(value.acceptedViolations)
    && value.ratchetMetrics !== null
    && typeof value.ratchetMetrics === "object"
    && !Array.isArray(value.ratchetMetrics)
    && ["totalAcceptedViolations", "cycleCount", "boundaryCrossingsCount"].every((key) => Number.isInteger(value.ratchetMetrics[key]) && value.ratchetMetrics[key] >= 0));
  const indexPath = resolve(root, "architecture/map/index.md");
  let indexValid = false;
  try {
    const index = readFileSync(indexPath, "utf8");
    indexValid = /^# Architecture Navigation Map Index\s*$/mu.test(index)
      && /Governed Modules/u.test(index);
  } catch { /* reported as invalid/missing below */ }
  const artifacts = {
    map: {
      status: map.ok && map.indexFileExists && indexValid ? "current" : (map.indexFileExists ? "invalid" : "missing"),
      indexFileExists: map.indexFileExists,
      indexValid,
      moduleCount: map.modules.length,
      errors: [...map.errors],
    },
    reentryPointer: { status: reentryPointer.ok ? "current" : "invalid", code: reentryPointer.code, path: "AGENTS.md" },
    fitnessModel,
    baseline,
    adoption: { state: adoption.state, coverageClass: adoption.coverageClass, confidence: adoption.confidence },
  };
  const readinessFailure = (code, message, failureArtifacts, failureDisposition, fitness = null, nextAction = null) =>
    failure(root, code, message, failureArtifacts, failureDisposition, fitness,
      nextAction ?? proposalAction(root, design, deps));

  if (hasMaterializedReceipt && !design.ok && !isPreApprovalMaterialized) {
    return readinessFailure(design.code, "The architecture design no longer matches its current PO-bound package", artifacts, disposition);
  }
  if (design.ok && design.status === "materialization-required") {
    return readinessFailure("ARCHITECTURE-MATERIALIZATION-REQUIRED",
      "The exact PO-approved architecture design is valid and awaits its fixed-target materialization action",
      artifacts, disposition);
  }
  if (!design.ok && design.code === "ARCHITECTURE-DESIGN-PACKAGE-REQUIRED" && !isPreApprovalMaterialized) {
    return readinessFailure(design.code,
      "The final package is approved; its PRD still needs the explicit architecture design block",
      artifacts, disposition);
  }
  // D162 S3: a legacy deferred adoption no longer grants entry. It must be
  // migrated to an approved-scoped adoption over the measured baseline; this
  // runs before the map checks so a deferred repository without a map gets the
  // migration, not ARCHITECTURE-MAP-MISSING.
  if (disposition.ok && disposition.disposition === "deferred") {
    const scopeEntries = Array.isArray(disposition.scope) ? disposition.scope
      : (typeof disposition.scope === "string" && disposition.scope ? [disposition.scope] : []);
    const prepareArgs = ["--root", root, "--decision", "approved-scoped"];
    for (const entry of withClass9RequiredScope(scopeEntries.map(String))) prepareArgs.push("--scope", entry);
    prepareArgs.push("--rationale", "D162 migration of a legacy deferred adoption to the measured baseline",
      "--decision-ref", "D162-migration");
    const steps = [];
    if (artifacts.map.status === "missing") {
      steps.push({ step: 1, script: "scripts/architecture-measure.mjs", args: ["--root", root, "--apply"] });
    }
    steps.push({ step: 2, script: "scripts/architecture-adoption.mjs", args: ["prepare", ...prepareArgs] });
    steps.push({ step: 3, script: "scripts/architecture-adoption.mjs",
      args: ["apply", "--root", root, "--decision", "approved-scoped", "--request", "<request-file>", "--proof", "<proof-file>"] });
    return readinessFailure("ARCHITECTURE-ADOPTION-MIGRATION-REQUIRED",
      "a legacy deferred architecture adoption must be migrated to an approved-scoped adoption over the measured baseline before implementation (D162)",
      artifacts, disposition, null, {
        kind: "migration-required",
        code: "ARCHITECTURE-ADOPTION-MIGRATION",
        steps,
        guidance: "The PO confirms step 3 through the same route as a fresh adoption.",
      });
  }
  if (!map.ok || !map.indexFileExists || !indexValid) {
    return readinessFailure(map.indexFileExists ? "ARCHITECTURE-MAP-INVALID" : "ARCHITECTURE-MAP-MISSING",
      map.indexFileExists ? "the physical architecture map is malformed or has invalid module contracts"
        : "the physical architecture map index is missing",
      artifacts, disposition);
  }
  if (fitnessModel.status !== "current") {
    return readinessFailure("ARCHITECTURE-FITNESS-MODEL-INVALID", "the physical architecture fitness model is missing, unreadable, or malformed", artifacts, disposition);
  }
  if (baseline.status !== "current") {
    return readinessFailure("ARCHITECTURE-BASELINE-INVALID", "the physical architecture baseline is missing, unreadable, or malformed", artifacts, disposition);
  }
  if (!disposition.ok) {
    return readinessFailure("ARCHITECTURE-ADOPTION-DISPOSITION-REQUIRED", disposition.error ?? "a valid scoped architecture adoption disposition is required", artifacts, disposition);
  }
  if (!reentryPointer.ok) {
    return readinessFailure(reentryPointer.code,
      "the project-owned AGENTS.md must link to architecture/map/index.md before implementation; preserve its other instructions",
      artifacts, disposition, null, {
        kind: "repair-required",
        code: "ARCHITECTURE-ENTRY-POINTER-REPAIR",
        path: "AGENTS.md",
        guidance: "Add a Markdown link to architecture/map/index.md in the physical root AGENTS.md; do not replace existing project-owned content or follow an alias. Re-run architecture entry readiness afterward.",
      });
  }

  // Checkpoint pushes are allowed to preserve interrupted work, but the next
  // planning boundary must consume their typed map debt before implementation
  // authority. The PO's adoption deferral below affects ordinary fitness
  // findings; it does not erase a debt recorded by a real checkpoint push.
  const checkpointDebt = inspectCheckpointDebt(root, map, deps);
  artifacts.checkpointDebt = checkpointDebt;
  if (checkpointDebt.status !== "clear") {
    return readinessFailure(
      checkpointDebt.status === "open" ? "ARCHITECTURE-CHECKPOINT-DEBT-OPEN" : "ARCHITECTURE-CHECKPOINT-DEBT-UNAVAILABLE",
      checkpointDebt.status === "open"
        ? "checkpoint architecture-map staleness debt remains unresolved at the next planning boundary"
        : "checkpoint architecture-map staleness debt could not be inspected",
      artifacts, disposition, null, checkpointDebtRepairAction(checkpointDebt.status));
  }

  const surface = planningSurface === undefined
    ? (design.ok && design.status === "materialized" && design.planningSurface
      ? design.planningSurface
      : deriveArchitecturePlanningSurface(root, readFileSync, Array.isArray(design.scope) ? design.scope : (Array.isArray(disposition?.scope) ? disposition.scope : [])))
    : planningSurface;
  if (surface === null) {
    return readinessFailure("ARCHITECTURE-PLAN-SURFACE-MISSING", "the active PO-bound plan has no valid declared implementation surface", artifacts, disposition, null, {
      kind: "repair-required",
      code: "ARCHITECTURE-PLAN-SURFACE-REPAIR",
      guidance: "Name concrete repository-relative file paths from the repository's declared module roots (e.g. from architecture/fitness-model.json, architecture/map/, or architecture/adoption-state.json) inside the active PRD before submitting or entering implementation.",
    });
  }
  artifacts.decisionApplicability = inspectPlanningDecisionApplicability(root, surface, now, deps);

  // Explicit adoption deferral keeps decision findings observable. Enforced
  // entry, including approved designs with pending physical surfaces, must
  // propagate a blocked dependent decision before claiming readiness.
  if (disposition.disposition !== "deferred" && artifacts.decisionApplicability.status === "blocked") {
    return readinessFailure("ARCHITECTURE-DECISION-APPLICABILITY-BLOCKED",
      "a required architecture decision for the declared implementation surface is unresolved or blocked",
      artifacts, disposition, null, {
        kind: "repair-required",
        code: "ARCHITECTURE-DECISION-APPLICABILITY-REPAIR",
        planningSurfacePaths: surface.paths,
        guidance: `Resolve the blocked area's decision findings through its owning authority, restore any required authenticated inherited source, and re-run architecture entry readiness. Preserve the original decision/source evidence; do not substitute a map, adoption approval, or fitness PASS for it.${blockedDecisionFindings(artifacts.decisionApplicability)}`,
      });
  }

  // Greenfield design may be materialized before the implementation owner writes
  // its declared contracts and tests. The approved design authorizes entry, but
  // a missing physical surface is a deferral, never a fitness PASS.
  if (design.ok && design.status === "materialized" && design.pendingPhysicalSurfaces.length > 0) return {
    schema: ARCHITECTURE_ENTRY_SCHEMA,
    status: "ready",
    root,
    code: null,
    message: "the PO-bound greenfield architecture design is materialized; physical contract and verification checks remain pending",
    artifacts,
    disposition,
    fitness: { overallStatus: "deferred", blockingOverallStatus: "deferred", source: "approved-design-package",
      planningSurface: surface, pendingPhysicalSurfaces: design.pendingPhysicalSurfaces },
    nextAction: null,
  };

  const unavailableNextAction = isPreApprovalMaterialized ? {
    kind: "repair-required",
    code: "ARCHITECTURE-FITNESS-REPAIR",
    blockingOutcomes: [],
    planningSurfacePaths: surface.paths,
    guidance: "Planning architecture fitness evaluation could not complete. Inspect the PRD planning surface, architecture/fitness-model.json, architecture/baseline.json, and architecture/map/ before submitting again.",
  } : null;
  let fitness;
  try {
    fitness = (deps.evaluateArchitectureFitness ?? evaluateArchitectureFitness)({
      rootDir: root,
      mode: "planning",
      candidatePaths: surface.paths,
      files: surface.paths,
      touchedContracts: architectureTouchedContracts(surface.paths),
      now,
    });
  } catch (error) {
    return readinessFailure("ARCHITECTURE-FITNESS-UNAVAILABLE", `architecture fitness evaluation failed: ${error.message}`, artifacts, disposition, null, unavailableNextAction);
  }
  const fitnessProjection = projectPlanningFitness(fitness, {
    adoptionDisposition: disposition.disposition,
  });
  if (fitnessProjection.malformed) {
    return readinessFailure("ARCHITECTURE-FITNESS-UNAVAILABLE", "planning architecture fitness returned an incomplete or malformed outcome set", artifacts, disposition, {
      overallStatus: fitness.overallStatus,
      blockingOverallStatus: fitnessProjection.blockingOverallStatus,
      reportOnly: [],
      summary: fitness.summary,
      planningSurface: surface,
    }, unavailableNextAction);
  }
  if (!(fitnessProjection.blockingOverallStatus === "pass" || fitnessProjection.blockingOverallStatus === "excepted")) {
    // Candidate 17: name the blocking classes and their first violations in the result, and answer with a repair action. The default
    // next action is an adoption-disposition prompt with no selectable values, which is not what blocks here.
    const blockingOutcomes = blockingFitnessOutcomes(fitness.outcomes, fitnessProjection.reportOnly);
    return readinessFailure("ARCHITECTURE-FITNESS-NOT-READY", `planning architecture fitness is ${fitnessProjection.blockingOverallStatus}`
      + (blockingOutcomes.length === 0 ? "" : `; blocking: ${blockingOutcomes.map(describeBlockingOutcome).join("; ")}`), artifacts, disposition, {
      overallStatus: fitness.overallStatus,
      blockingOverallStatus: fitnessProjection.blockingOverallStatus,
      reportOnly: fitnessProjection.reportOnly,
      blockingOutcomes,
      outcomes: fitness.outcomes,
      summary: fitness.summary,
      planningSurface: surface,
    }, {
      kind: "repair-required",
      code: "ARCHITECTURE-FITNESS-REPAIR",
      blockingOutcomes,
      planningSurfacePaths: surface.paths,
      guidance: "Planning fitness runs over the planning surface listed here: the implementationSurface of the PRD's pipeline-architecture-design block, or, when the PRD has no readable block, every path-looking token in its text (a path only mentioned in a sentence then counts too; add the block, or reword the sentence). One or more of the ten fitness classes reports a finding or is unavailable. If you are adding a new module in an already-adopted repository, do NOT hand-edit architecture/fitness-model.json (which triggers GS-17 and Class 9 overrides): instead run `architecture-adoption.mjs propose --json` to obtain `additiveDesignBlockTemplate`, declare the complete module set (existing + new) in the PRD's `pipeline-architecture-design` block, submit and PO-approve the plan, and run `pipeline-state.mjs materialize-architecture`. Otherwise fix the cause named in blockingOutcomes (the PRD path list, the fitness model, the baseline or the architecture map), then submit again. No adoption disposition is asked for here.",
    });
  }

  return {
    schema: ARCHITECTURE_ENTRY_SCHEMA,
    status: "ready",
    root,
    code: null,
    message: "physical architecture map, fitness evidence, and scoped adoption disposition are ready",
    artifacts,
    disposition,
    fitness: { overallStatus: fitness.overallStatus, blockingOverallStatus: fitnessProjection.blockingOverallStatus, reportOnly: fitnessProjection.reportOnly, outcomes: fitness.outcomes, summary: fitness.summary },
    nextAction: null,
  };
}

/** Closed set of codes `greenfieldPendingFitnessAllowance` can return; one per reason. */
export const GREENFIELD_PENDING_FITNESS_CODES = Object.freeze({
  ALLOWED: "PENDING-FITNESS-ALLOWED",
  MALFORMED: "PENDING-FITNESS-INPUT-MALFORMED",
  NOT_READY: "PENDING-FITNESS-READINESS-NOT-READY",
  NOT_DESIGN_PACKAGE: "PENDING-FITNESS-NOT-DESIGN-PACKAGE",
  NOT_DEFERRED: "PENDING-FITNESS-NOT-DEFERRED",
  NO_PENDING_SURFACES: "PENDING-FITNESS-NO-PENDING-SURFACES",
  OTHER_CLASS: "PENDING-FITNESS-OTHER-CLASS",
  TARGET_NOT_PENDING: "PENDING-FITNESS-TARGET-NOT-PENDING",
  UNEXPECTED_RULE: "PENDING-FITNESS-UNEXPECTED-RULE",
  NAVIGATION_UNPROVEN: "PENDING-FITNESS-NAVIGATION-UNPROVEN",
});

// The two evaluator classes whose findings can be caused by a surface that the approved design declares but its
// implementation owner has not written yet, with the only rules that mean "absent or empty" (exactly what
// `pendingPhysicalSurfaces` measures in lib/architecture-design.mjs). `unreadable-*` is a defect, not absence.
const PENDING_SURFACE_CLASSES = new Map([
  [2, { propertyId: "contract-presence-freshness", rules: new Set(["missing-contract", "stale-contract"]) }],
  [6, { propertyId: "verification-locality", rules: new Set(["missing-verification-entry-point", "empty-verification-entry-point"]) }],
]);

const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

// The two `unavailable` shapes a design-package greenfield tree always produces. These are the same shapes
// `projectPlanningFitness` already treats as report-only (class 10 uncalibrated; class 9 without an adoption
// snapshot, which a design package never carries); they are not findings and are not pending-caused.
function isReportOnlyUnavailable(outcome) {
  if (outcome.outcome !== "unavailable" || outcome.evidence?.status !== "unavailable") return false;
  if (outcome.classId === 10 && outcome.propertyId === "calibrated-friction-thresholds") {
    return Array.isArray(outcome.evidence.required)
      && outcome.evidence.required.includes("measured-calibration")
      && outcome.evidence.required.includes("explicit-threshold-promotion");
  }
  return outcome.classId === 9 && outcome.propertyId === "profile-drift"
    && outcome.details === "Valid approved-scoped authority is unavailable";
}

function decideGreenfieldPendingFitness(input) {
  const codes = GREENFIELD_PENDING_FITNESS_CODES;
  const deny = (code) => ({ allowed: false, code });
  const readiness = input?.readiness;
  const fitness = input?.fitness;
  if (!isPlainObject(readiness) || !isPlainObject(fitness) || !Array.isArray(fitness.outcomes)) return deny(codes.MALFORMED);
  const outcomes = fitness.outcomes;
  if (outcomes.some((row) => !isPlainObject(row) || !Number.isInteger(row.classId) || typeof row.propertyId !== "string"
    || typeof row.outcome !== "string" || (row.violations !== undefined && !Array.isArray(row.violations)))) return deny(codes.MALFORMED);
  if (readiness.status !== "ready") return deny(codes.NOT_READY);
  const entry = readiness.fitness;
  if (!isPlainObject(entry)) return deny(codes.MALFORMED);
  if (entry.source !== "approved-design-package") return deny(codes.NOT_DESIGN_PACKAGE);
  if (entry.overallStatus !== "deferred") return deny(codes.NOT_DEFERRED);
  const pending = entry.pendingPhysicalSurfaces;
  if (!Array.isArray(pending) || pending.some((name) => typeof name !== "string" || name === "")) return deny(codes.MALFORMED);
  if (pending.length === 0) return deny(codes.NO_PENDING_SURFACES);
  const pendingSet = new Set(pending);
  for (const row of outcomes) {
    if (row.outcome === "pass" || isReportOnlyUnavailable(row)) continue;
    if (row.outcome !== "finding") return deny(codes.OTHER_CLASS);
    if (row.classId === 7 && row.propertyId === "navigation-currency") return deny(codes.NAVIGATION_UNPROVEN);
    const kind = PENDING_SURFACE_CLASSES.get(row.classId);
    if (kind === undefined || kind.propertyId !== row.propertyId) return deny(codes.OTHER_CLASS);
    const violations = row.violations ?? [];
    if (violations.length === 0) return deny(codes.TARGET_NOT_PENDING);
    for (const violation of violations) {
      if (!isPlainObject(violation) || typeof violation.target !== "string" || !pendingSet.has(violation.target)) {
        return deny(codes.TARGET_NOT_PENDING);
      }
      if (!kind.rules.has(violation.ruleId)) return deny(codes.UNEXPECTED_RULE);
    }
  }
  return { allowed: true, code: codes.ALLOWED, pendingPhysicalSurfaces: [...pending] };
}

/**
 * Pure decision: may a greenfield tree whose only missing surfaces are its own planned contracts and
 * verification entry points enter implementation although the planning-mode fitness evaluator is not green?
 *
 * Why it exists. After approve-plan and a successful materialize-architecture, `inspectArchitectureEntryReadiness`
 * answers `ready` with `fitness: { overallStatus: "deferred", source: "approved-design-package",
 * pendingPhysicalSurfaces }` (a deferral, never a fitness PASS). The guard's planning-mode evaluator, however,
 * reports every declared-but-unwritten entry point (class 6) and contract (class 2) as a finding, and test files
 * cannot be written before implementation is entered. The guard's only readiness-based allowance requires the
 * adoption disposition `deferred`; this tree's disposition is `approved-scoped`.
 *
 * Inputs (both already computed by the caller; nothing is read, nothing is thrown):
 * - `readiness`: the result of `inspectArchitectureEntryReadiness({ rootDir, taskScope })`.
 * - `fitness`:   the result of `evaluateArchitectureFitness` in planning mode for the same root (the guard's own
 *                `architectureFitnessAuthorityVerdict` result).
 *
 * Returns `{ allowed: true, code, pendingPhysicalSurfaces }` ONLY when ALL hold:
 * 1. readiness `status === "ready"`, `fitness.source === "approved-design-package"`,
 *    `fitness.overallStatus === "deferred"` and `fitness.pendingPhysicalSurfaces` is non-empty; and
 * 2. every non-`pass` evaluator outcome is either
 *    - a `finding` of class 6 `verification-locality` (rules missing/empty-verification-entry-point) or class 2
 *      `contract-presence-freshness` (rules missing/stale-contract) whose every `violations[].target` is exactly one of
 *      the pending surfaces, or
 *    - one of the two known report-only `unavailable` shapes: class 10 uncalibrated friction thresholds and class 9
 *      profile drift without an adoption snapshot (the shapes `projectPlanningFitness` already treats as report-only).
 * Otherwise `{ allowed: false, code }`, one distinct `GREENFIELD_PENDING_FITNESS_CODES` value per reason.
 *
 * What is matched on: `outcome.classId` + `outcome.propertyId` (both must agree), `violation.ruleId` and
 * `violation.target`. Class 2 targets are the declared contract string and class 6 targets the declared entry
 * path; `"none"` (a module declaring zero entry points) is never pending and so always denies. The predicate
 * deliberately does not read `evidence.remedyComparisons`, which planning mode appends.
 *
 * Class 7 `navigation-currency` is NEVER allowed: its violation is a constant `{ ruleId: "architecture-map-stale",
 * target: "architecture/map" }` (scripts/architecture-fitness.mjs evaluateNavigationCurrency) and does not name the
 * stale touched contract, so "each stale contract is itself pending" cannot be proven from these inputs. A real
 * pending-only tree does not trigger it (its touched contracts are already in the owning module's
 * `publicContracts`); a tree that does trigger it has genuine map staleness. Allowing it would require the
 * evaluator to name the contract, which is outside this function.
 *
 * SINGLE INTENDED CALL SITE (protected change, mechanical): `architectureFitnessAuthorityVerdict` in
 * lib/guard/entry-gates.mjs, next to the existing deferred-adoption allowance, inside the same try block and
 * after `const scope = ...` is validated. The existing allowance is conditioned on `adoption.disposition ===
 * "deferred"`; this one must sit OUTSIDE that condition because a design-package tree is `approved-scoped`:
 *
 *   // import { greenfieldPendingFitnessAllowance, inspectArchitectureEntryReadiness } from this module (one directory up from guard/);
 *   // the module specifier is not spelled out here: a copy-graph walker that reads import text would take it for a real import.
 *   const pendingEntry = (dependencies.inspectArchitectureEntryReadinessFn ?? inspectArchitectureEntryReadiness)({
 *     rootDir: root,
 *     taskScope: scope,
 *   });
 *   if (greenfieldPendingFitnessAllowance({ readiness: pendingEntry, fitness }).allowed) return null;
 *
 * i.e. three statements, placed immediately after the `if (adoption?.ok === true && adoption.disposition ===
 * "deferred") { ... }` block and still inside `if (typeof scope === "string" && scope.trim() !== "")`, with the
 * `fitness` variable already computed above (the guard's own planning-mode result, identical to the inputs the pin
 * lib/pins/greenfield-implementation-entry-with-pending-verification-surfaces.test.mjs uses). Any throw is caught by
 * the existing `catch { /* unchanged denial below *\/ }`, so a failure keeps the denial.
 *
 * The call must stay INSIDE the guard's standing `fitness.overallStatus !== "unavailable" && !== "unknown"` condition
 * (entry-gates ~172-175); do not relax it. Consequence, stated so it is not mistaken for end-to-end admission: a tree
 * whose evaluator yields only report-only unavailable classes (no class 2/6 finding, so overallStatus `unavailable`)
 * is allowed by THIS predicate but is still denied by that standing policy. The case this unblocks is the one with a
 * planned entry point missing: a class 6 finding makes overallStatus `blocked`, which reaches the call.
 */
export function greenfieldPendingFitnessAllowance(input) {
  try {
    return decideGreenfieldPendingFitness(input);
  } catch {
    return { allowed: false, code: GREENFIELD_PENDING_FITNESS_CODES.MALFORMED };
  }
}
