// SPDX-License-Identifier: SUL-1.0
/**
 * Mini-profile express plan preparation, automatic architecture derivation/inheritance/merging,
 * and enter-implementation dirty-tree commit splitting (ADR-0130 Decisions 3 & 4).
 */
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDocumentOwnedPath, modulesWithoutAdmissibleCheck, parseArchitectureDesign } from "./architecture-design.mjs";
import { diagnoseAdditiveExtensionFailure, isDesignReceiptSupersededByAdoption, miniInheritanceScopeCovers } from "./architecture-design-followup.mjs";
import { initialGreenfieldMapTargets } from "./architecture-map-scaffold.mjs";
import { loadMapBundle, resolveModuleForPath } from "./architecture-module-inventory.mjs";
import { readConsumerVerifyConfiguration } from "./consumer-verify.mjs";
import { renderPoTerminalCommand } from "./copy-safe-command.mjs";
import { readHumanApprovalMode } from "./critical-human-proof-policy.mjs";
import { featureIdProblem } from "./feature-id.mjs";
import { readState } from "./pipeline-state-core.mjs";
import { buildMiniPlanApprovalRequest } from "./pipeline-state-plan-approval-core.mjs";
import { inspectPlanDeliveryHandoff } from "./plan-handoff-readiness.mjs";
import { PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER, PO_GATE_PRD_LANGUAGE_MARKER } from "./po-gate-authority-read.mjs";
import { signaturePurposeForRepo } from "./po-human-approval-core.mjs";
import { pushThreatModelRefusalText, pushThreatModelVerdict } from "./push-threat-model-gate.mjs";
import { awaitSignatureFields } from "./signed-proof-wait.mjs";
import { isStage0CommitExemptPath, isStage0WriterOutputPath } from "./stage0-commit-footprint.mjs";
import { spawnSyncClosed } from "./sync-process.mjs";
import { writerCommitSteps } from "./writer-commit-capability.mjs";
import { parseYaml } from "./yaml-lite.mjs";

export const MINI_PLAN_INPUT_SCHEMA = "pipeline.mini-plan-input.v1";
export const MINI_PLAN_PREPARED_SCHEMA = "pipeline.mini-plan-prepared.v1";

const INPUT_KEYS = new Set(["schema", "featureId", "title", "problem", "paths", "tests", "criteria", "architecture"]);
const CRITERION_KEYS = new Set(["id", "text", "evidence"]);
const ARCH_KEYS = new Set(["mode", "moduleId", "defaultModuleId", "rationale", "extendModules", "addModules"]);
const EXTEND_MODULE_KEYS = new Set(["id", "addOwnedPaths", "addPublicContracts", "addVerificationEntryPoints", "addAllowedDependencies"]);
const ADD_MODULE_KEYS = new Set([
  "id", "responsibility", "nonResponsibilities", "ownedPaths", "publicContracts",
  "allowedDependencies", "authorityEffects", "verificationEntryPoints", "adrReferences", "kind",
]);
const ARCH_MODES = new Set(["auto", "inherit", "extend", "greenfield"]);
const FEATURE_ID_INPUT_RE = /^[a-z0-9][a-z0-9._-]{1,79}$/u;
const MODULE_ID_RE = /^[a-z][a-z0-9-]*$/u;
const CRITERION_ID_INPUT_RE = /^(?:AC|R)-\d+[a-z]?$/u;
const TEST_FILE_RE = /\.test\.(?:mjs|cjs|js)$/u;
const COMMAND_CHECK_RE = /^command:[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
const PLACEHOLDER_RE = /\b(?:TODO|TBD)\b|REPLACE:|\{\{[A-Z0-9_]+\}\}/iu;
const CALIBRATION_TIER_PATHS = new Set(["project/pipeline.json", ".claude/pipeline.json"]);

const sha256Hex = (text) => createHash("sha256").update(text, "utf8").digest("hex");
const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const hasOnlyKeys = (obj, allowed) => Object.keys(obj).every((k) => allowed.has(k));
const unique = (arr) => [...new Set(arr)];
const failInput = (code, message, field = null) => ({ ok: false, code, message, ...(field ? { field } : {}) });

function isBoundedRelPath(p, { allowGlob = false } = {}) {
  if (typeof p !== "string" || p.length === 0 || p.length > 240) return false;
  if (p.startsWith("/") || p.endsWith("/") || /[\\:\x00-\x1f?]/u.test(p)) return false;
  const check = allowGlob ? p.replace(/\/\*\*?$/u, "") : p;
  if (/[*]/u.test(check)) return false;
  return check.split("/").every((seg) => seg.length > 0 && seg !== "." && seg !== "..");
}

function isEvidenceRef(value) {
  return typeof value === "string" && (COMMAND_CHECK_RE.test(value) || (isBoundedRelPath(value) && TEST_FILE_RE.test(value)));
}

function coversScope(scope, name) {
  return scope.some((prefix) => name === prefix || (prefix.endsWith("/") && name.startsWith(prefix)));
}

function scopePrefixForPath(p) {
  const clean = p.replace(/\/\*\*?$/u, "").replace(/\/$/u, "");
  const slash = clean.indexOf("/");
  return slash === -1 ? clean : `${clean.slice(0, slash)}/`;
}

function ownedGlobForPath(p) {
  const slash = p.indexOf("/");
  return slash === -1 ? p : `${p.slice(0, slash)}/**`;
}

function validateArchOptions(arch) {
  if (!isPlainObject(arch) || !hasOnlyKeys(arch, ARCH_KEYS)) return failInput("MINI-PLAN-INPUT-INVALID", "architecture must be a closed object", "architecture");
  if (arch.mode !== undefined && !ARCH_MODES.has(arch.mode)) return failInput("MINI-PLAN-INPUT-INVALID", "architecture.mode must be auto, inherit, extend, or greenfield", "architecture.mode");
  for (const key of ["moduleId", "defaultModuleId"]) {
    if (arch[key] !== undefined && (typeof arch[key] !== "string" || !MODULE_ID_RE.test(arch[key]) || arch[key] === "index")) {
      return failInput("MINI-PLAN-INPUT-INVALID", `architecture.${key} must be a valid module id`, `architecture.${key}`);
    }
  }
  if (arch.rationale !== undefined && (typeof arch.rationale !== "string" || arch.rationale.trim().length === 0 || PLACEHOLDER_RE.test(arch.rationale))) {
    return failInput("MINI-PLAN-INPUT-INVALID", "architecture.rationale must be non-empty without placeholders", "architecture.rationale");
  }
  if (arch.extendModules !== undefined) {
    if (!Array.isArray(arch.extendModules)) return failInput("MINI-PLAN-INPUT-INVALID", "architecture.extendModules must be an array", "architecture.extendModules");
    for (const ext of arch.extendModules) {
      if (!isPlainObject(ext) || !hasOnlyKeys(ext, EXTEND_MODULE_KEYS) || typeof ext.id !== "string" || !MODULE_ID_RE.test(ext.id)) {
        return failInput("MINI-PLAN-INPUT-INVALID", "extendModules entries require valid id and allowed additive fields", "architecture.extendModules");
      }
      for (const pf of ["addOwnedPaths", "addPublicContracts", "addVerificationEntryPoints"]) {
        if (ext[pf] !== undefined && (!Array.isArray(ext[pf]) || ext[pf].some((p) => !isBoundedRelPath(p, { allowGlob: pf === "addOwnedPaths" })))) {
          return failInput("MINI-PLAN-INPUT-INVALID", `extendModules.${pf} must contain bounded paths`, "architecture.extendModules");
        }
      }
      if (ext.addAllowedDependencies !== undefined && (!Array.isArray(ext.addAllowedDependencies) || ext.addAllowedDependencies.some((d) => typeof d !== "string" || !MODULE_ID_RE.test(d)))) {
        return failInput("MINI-PLAN-INPUT-INVALID", "extendModules.addAllowedDependencies must contain valid module ids", "architecture.extendModules");
      }
    }
  }
  if (arch.addModules !== undefined) {
    if (!Array.isArray(arch.addModules)) return failInput("MINI-PLAN-INPUT-INVALID", "architecture.addModules must be an array", "architecture.addModules");
    for (const mod of arch.addModules) {
      if (!isPlainObject(mod) || !hasOnlyKeys(mod, ADD_MODULE_KEYS) || typeof mod.id !== "string" || !MODULE_ID_RE.test(mod.id) || mod.id === "index") {
        return failInput("MINI-PLAN-INPUT-INVALID", "addModules entries require valid module id and closed module fields", "architecture.addModules");
      }
    }
  }
  return null;
}

/** Validates closed `pipeline.mini-plan-input.v1` schema before touching files or State. */
export function validateMiniPlanInput(raw) {
  if (!isPlainObject(raw) || !hasOnlyKeys(raw, INPUT_KEYS)) return failInput("MINI-PLAN-INPUT-INVALID", "input must be a closed pipeline.mini-plan-input.v1 object");
  if (raw.schema !== MINI_PLAN_INPUT_SCHEMA) return failInput("MINI-PLAN-INPUT-INVALID", `schema must be ${MINI_PLAN_INPUT_SCHEMA}`, "schema");
  if (typeof raw.featureId !== "string" || !FEATURE_ID_INPUT_RE.test(raw.featureId)) return failInput("MINI-PLAN-INPUT-INVALID", "featureId must match /^[a-z0-9][a-z0-9._-]{1,79}$/u", "featureId");
  if (typeof raw.title !== "string" || raw.title.trim().length === 0 || raw.title.length > 160 || PLACEHOLDER_RE.test(raw.title)) {
    return failInput("MINI-PLAN-INPUT-INVALID", "title must be a non-empty <= 160 char string without TODO/TBD/REPLACE placeholders", "title");
  }
  if (typeof raw.problem !== "string" || raw.problem.trim().length === 0 || raw.problem.length > 2000 || PLACEHOLDER_RE.test(raw.problem)) {
    return failInput("MINI-PLAN-INPUT-INVALID", "problem must be a non-empty <= 2000 char string without TODO/TBD/REPLACE placeholders", "problem");
  }
  if (!Array.isArray(raw.paths) || raw.paths.length === 0 || raw.paths.some((p) => !isBoundedRelPath(p))) {
    return failInput("MINI-PLAN-INPUT-INVALID", "paths must be a non-empty array of bounded repo-relative file paths", "paths");
  }
  const tests = raw.tests ?? [];
  if (!Array.isArray(tests) || tests.some((t) => !isEvidenceRef(t))) return failInput("MINI-PLAN-INPUT-INVALID", "tests entries must be bounded .test.(m|c)?js paths or command:<id>", "tests");
  if (!Array.isArray(raw.criteria) || raw.criteria.length === 0) return failInput("MINI-PLAN-INPUT-INVALID", "criteria must be a non-empty array", "criteria");
  for (let i = 0; i < raw.criteria.length; i += 1) {
    const c = raw.criteria[i];
    if (!isPlainObject(c) || !hasOnlyKeys(c, CRITERION_KEYS)) return failInput("MINI-PLAN-INPUT-INVALID", `criteria[${i}] must contain only id, text, evidence`, `criteria[${i}]`);
    if (typeof c.id !== "string" || !CRITERION_ID_INPUT_RE.test(c.id)) return failInput("MINI-PLAN-INPUT-INVALID", `criteria[${i}].id must match /^(?:AC|R)-\\d+[a-z]?$/u`, `criteria[${i}].id`);
    if (typeof c.text !== "string" || c.text.trim().length === 0 || PLACEHOLDER_RE.test(c.text)) return failInput("MINI-PLAN-INPUT-INVALID", `criteria[${i}].text must be non-empty without placeholders`, `criteria[${i}].text`);
    if (!isEvidenceRef(c.evidence)) return failInput("MINI-PLAN-INPUT-INVALID", `criteria[${i}].evidence must be a .test.(m|c)?js path or command:<id>`, `criteria[${i}].evidence`);
  }
  const arch = raw.architecture ?? {};
  const archErr = validateArchOptions(arch);
  if (archErr !== null) return archErr;
  return { ok: true, value: { ...raw, paths: unique(raw.paths), tests: unique(tests), architecture: arch } };
}

function validateCandidateDesign(rootDir, design, planPath) {
  try {
    const parsed = parseArchitectureDesign(`\`\`\`pipeline-architecture-design\n${JSON.stringify(design, null, 2)}\n\`\`\`\n`);
    const requiredCoverage = [planPath, "architecture/map/index.md", "architecture/fitness-model.json", "architecture/baseline.json", ...parsed.implementationSurface];
    const uncovered = requiredCoverage.filter((p) => !coversScope(parsed.disposition.scope, p));
    if (uncovered.length > 0) {
      return { ok: false, code: "ARCHITECTURE-DESIGN-SCOPE-MISMATCH", message: `disposition.scope misses: ${uncovered.slice(0, 6).join(", ")}` };
    }
    let registeredCommands = false;
    try {
      const cfg = readConsumerVerifyConfiguration(rootDir);
      registeredCommands = cfg.baseline.length > 0 || cfg.areas.some((a) => a.commands.length > 0);
    } catch { registeredCommands = false; }
    const noCheck = modulesWithoutAdmissibleCheck(parsed.modules, { registeredCommands });
    if (noCheck.length > 0) {
      return { ok: false, code: "ARCHITECTURE-DESIGN-MODULE-NO-CHECK", message: `module ${noCheck[0].id} lacks an admissible check` };
    }
    return { ok: true, design };
  } catch (error) {
    return { ok: false, code: error?.message ?? "ARCHITECTURE-DESIGN-PACKAGE-INVALID", message: error?.expected ?? error?.message ?? "invalid derived design" };
  }
}

function mergeAdditiveModules({ baseModules, paths, fileTests, architecture }) {
  const modules = structuredClone(baseModules);
  for (const ext of architecture.extendModules ?? []) {
    const target = modules.find((m) => m.id === ext.id);
    if (!target) {
      return { ok: false, code: "MINI-PLAN-UNKNOWN-MODULE", message: `extendModules references unknown module "${ext.id}"` };
    }
    target.ownedPaths = unique([...target.ownedPaths, ...(ext.addOwnedPaths ?? [])]);
    target.publicContracts = unique([...target.publicContracts, ...(ext.addPublicContracts ?? [])]);
    target.verificationEntryPoints = unique([...target.verificationEntryPoints, ...(ext.addVerificationEntryPoints ?? [])]);
    target.allowedDependencies = unique([...target.allowedDependencies, ...(ext.addAllowedDependencies ?? [])]);
  }
  for (const add of architecture.addModules ?? []) {
    if (modules.some((m) => m.id === add.id)) {
      return { ok: false, code: "MINI-PLAN-DUPLICATE-MODULE", message: `addModules id "${add.id}" already exists` };
    }
    const ownedPaths = unique(add.ownedPaths ?? []);
    const contracts = unique(add.publicContracts ?? ownedPaths.filter((p) => !/[*]/u.test(p)));
    const entryPoints = unique(add.verificationEntryPoints ?? (add.kind === "documentation" ? [] : []));
    modules.push({
      id: add.id,
      responsibility: add.responsibility ?? `Module ${add.id}`,
      nonResponsibilities: add.nonResponsibilities ?? [],
      ownedPaths,
      publicContracts: contracts,
      allowedDependencies: unique(add.allowedDependencies ?? []),
      authorityEffects: add.authorityEffects ?? [],
      verificationEntryPoints: entryPoints,
      adrReferences: [],
      ...(add.kind !== undefined ? { kind: add.kind } : {}),
    });
  }
  const unowned = unique([
    ...paths.filter((p) => !p.startsWith("specs/") && !p.startsWith("architecture/") && !resolveModuleForPath(p, modules)),
    ...fileTests.filter((t) => !t.startsWith("specs/") && !t.startsWith("architecture/") && !resolveModuleForPath(t, modules) && !modules.some((m) => m.verificationEntryPoints.includes(t))),
  ]);
  if (unowned.length > 0) {
    let target = null;
    if (architecture.defaultModuleId) {
      target = modules.find((m) => m.id === architecture.defaultModuleId) ?? null;
      if (!target) {
        return { ok: false, code: "MINI-PLAN-UNKNOWN-MODULE", message: `defaultModuleId "${architecture.defaultModuleId}" does not match any module` };
      }
    } else {
      const nonDoc = modules.filter((m) => m.kind !== "documentation");
      if (nonDoc.length === 1) target = nonDoc[0];
      else if (modules.length === 1) target = modules[0];
    }
    let perPathTargets = null;
    if (!target && !architecture.defaultModuleId && unowned.every((p) => TEST_FILE_RE.test(p))) {
      const nonTestPaths = paths.filter((p) => !p.startsWith("specs/") && !p.startsWith("architecture/") && !TEST_FILE_RE.test(p));
      const owners = nonTestPaths.map((p) => resolveModuleForPath(p, modules));
      const uniqueOwners = nonTestPaths.length > 0 && owners.every((o) => o !== null) ? unique(owners) : [];
      if (uniqueOwners.length === 1) target = uniqueOwners[0];
      if (!target) {
        const topDirs = unique(unowned.map((p) => { const idx = p.indexOf("/"); return idx > 0 ? p.slice(0, idx) : null; }));
        if (topDirs.every((d) => d !== null)) {
          const matches = modules.filter((m) => topDirs.every((d) =>
            [...(m.verificationEntryPoints ?? []), ...(m.ownedPaths ?? [])].some((e) => e === d || e.startsWith(`${d}/`))));
          if (matches.length === 1) target = matches[0];
        }
      }
      if (!target && uniqueOwners.length >= 2) {
        perPathTargets = unowned.map((p) => {
          const stem = (p.split("/").pop() ?? p).replace(TEST_FILE_RE, "").toLowerCase();
          const exact = uniqueOwners.filter((m) => m.id === stem);
          if (exact.length === 1) return [p, exact[0]];
          const seg = uniqueOwners.filter((m) => stem.split(/[-_.]/u).includes(m.id));
          return [p, seg.length === 1 ? seg[0] : uniqueOwners[0]];
        });
      }
    }
    if (!target && perPathTargets === null) {
      const firstNonDoc = modules.find((m) => m.kind !== "documentation")?.id ?? modules[0]?.id ?? "app";
      const summary = modules.map((m) => `${m.id}: [${(m.ownedPaths ?? []).join(", ")}]`).join("; ");
      return {
        ok: false,
        code: "MINI-PLAN-AMBIGUOUS-MODULE-OWNERSHIP",
        unownedPaths: unowned,
        existingModules: modules.map((m) => m.id),
        message: `cannot assign unowned path(s) [${unowned.join(", ")}] across modules (${summary}); add "architecture": { "defaultModuleId": "${firstNonDoc}" } or use extendModules/addModules`,
      };
    }
    for (const [p, dest] of perPathTargets ?? unowned.map((p) => [p, target])) {
      if (!dest.ownedPaths.includes(p)) dest.ownedPaths.push(p);
      if (TEST_FILE_RE.test(p) && !dest.verificationEntryPoints.includes(p)) {
        dest.verificationEntryPoints.push(p);
      }
    }
  }
  // Ensure newly added non-doc modules have non-empty publicContracts/verificationEntryPoints when derivable from paths/tests.
  for (const add of architecture.addModules ?? []) {
    const mod = modules.find((m) => m.id === add.id);
    if (!mod) continue;
    if (mod.publicContracts.length === 0) {
      const matched = paths.filter((p) => resolveModuleForPath(p, [mod]) !== null);
      mod.publicContracts = unique(matched.length > 0 ? matched : paths.slice(0, 1));
    }
    if (mod.verificationEntryPoints.length === 0 && mod.kind !== "documentation") {
      const matchedTests = fileTests.filter((t) => resolveModuleForPath(t, [mod]) !== null);
      mod.verificationEntryPoints = unique(matchedTests.length > 0 ? matchedTests : fileTests);
    }
  }
  const extFailure = diagnoseAdditiveExtensionFailure(baseModules, modules, { allowOwnedPathsGrowth: true });
  if (extFailure !== null) {
    return { ok: false, code: "ARCHITECTURE-DESIGN-RECEIPT-STALE", field: extFailure.field, message: extFailure.expected };
  }
  return { ok: true, modules };
}

function buildMergedDesign({ rootDir, planPath, baseModules, baseScope, baseSurface, baseFitness, paths, fileTests, architecture }) {
  const mergedMods = mergeAdditiveModules({ baseModules, paths, fileTests, architecture });
  if (!mergedMods.ok) return mergedMods;
  const allModulePaths = mergedMods.modules.flatMap((m) => [...m.ownedPaths, ...m.publicContracts, ...m.verificationEntryPoints]);
  const cleanBaseScope = (baseScope ?? []).map((s) => String(s).replace(/\/\*\*?$/u, "/")).filter((s) => isBoundedRelPath(s.replace(/\/$/u, "")));
  const scope = unique([
    ...cleanBaseScope,
    planPath, "specs/", "architecture/",
    ...paths.map(scopePrefixForPath),
    ...fileTests.map(scopePrefixForPath),
    ...allModulePaths.map(scopePrefixForPath),
  ]);
  const implementationSurface = unique([...(baseSurface ?? []), ...paths].filter((p) => isBoundedRelPath(p) && !p.startsWith("specs/") && !p.startsWith("architecture/"))).sort();
  const { modules: _dropModules, ...restFitness } = baseFitness ?? {};
  const design = {
    schema: "pipeline.architecture-design.v1",
    repositoryKind: "greenfield",
    disposition: {
      decision: "approved-scoped",
      scope,
      rationale: architecture.rationale ?? "Mini-profile additive architecture evolution",
    },
    modules: mergedMods.modules,
    implementationSurface,
    fitnessModel: {
      schema: "pipeline.fitness-model.v1",
      profileId: restFitness.profileId ?? "mini-greenfield",
      revision: 1,
      allowedBoundaryCrossings: restFitness.allowedBoundaryCrossings ?? [],
      antiFragmentationPolicy: restFitness.antiFragmentationPolicy ?? { decision: "bounded" },
      ...(restFitness.sizeBudgets ? { sizeBudgets: restFitness.sizeBudgets } : {}),
    },
  };
  return validateCandidateDesign(rootDir, design, planPath);
}

/** Derives or merges `pipeline.architecture-design.v1` across greenfield, predecessor receipt, adopted, and brownfield repos. */
export function deriveMiniArchitectureDesign({ rootDir, featureId, planPath, paths, tests = [], architecture = {}, state = null }) {
  const root = resolve(rootDir);
  const fileTests = unique(tests.filter((t) => !t.startsWith("command:") && TEST_FILE_RE.test(t)));
  const mode = architecture.mode ?? "auto";
  const hasExplicitExt = (architecture.extendModules?.length ?? 0) > 0 || (architecture.addModules?.length ?? 0) > 0;
  const receiptPath = join(root, "architecture/design-materialization.json");
  const adoptionPath = join(root, "architecture/adoption-state.json");

  // Case B: closed predecessor receipt exists (unless superseded by a newer PO-signed adoption-state.json)
  if (existsSync(receiptPath)) {
    let receipt;
    try { receipt = JSON.parse(readFileSync(receiptPath, "utf8")); } catch {
      return { ok: false, code: "ARCHITECTURE-DESIGN-RECEIPT-STALE", message: "architecture/design-materialization.json is unreadable" };
    }
    const effectiveState = state ?? (() => { const s = readState(root); return s.status === "ok" ? s.state : null; })();
    if (!isDesignReceiptSupersededByAdoption(root, effectiveState, receipt)) {
      let earlier;
      try {
        const predPrd = readFileSync(join(root, receipt.planPath), "utf8");
        earlier = parseArchitectureDesign(predPrd);
      } catch {
        return { ok: false, code: "ARCHITECTURE-DESIGN-RECEIPT-STALE", message: "predecessor PRD design could not be parsed" };
      }
      const isClosedPredecessor = receipt.featureId !== featureId
        && Array.isArray(effectiveState?.closedFeatures)
        && effectiveState.closedFeatures.some((f) => f?.id === receipt.featureId);
      const allOwnedAndCovered = [...paths, ...fileTests].every((p) =>
        p.startsWith("architecture/") || (coversScope(earlier.disposition.scope, p) && (p.startsWith("specs/") || resolveModuleForPath(p, earlier.modules) !== null)));
      const inhCov = miniInheritanceScopeCovers(earlier, receipt.planPath, planPath, planPath, coversScope);
      if (mode !== "extend" && !hasExplicitExt && isClosedPredecessor && allOwnedAndCovered && inhCov.ok) {
        return { ok: true, action: "inherited", design: null };
      }
      if (mode === "inherit") {
        return { ok: false, code: "MINI-PLAN-INHERITANCE-MISMATCH", message: "mode 'inherit' requested, but paths or scope exceed closed predecessor" };
      }
      const built = buildMergedDesign({
        rootDir: root, planPath, baseModules: earlier.modules, baseScope: earlier.disposition.scope,
        baseSurface: earlier.implementationSurface, baseFitness: earlier.fitnessModel, paths, fileTests, architecture,
      });
      if (!built.ok) return built;
      return { ok: true, action: "extended-predecessor", design: built.design };
    }
  }

  // Case C: adopted repository (adoption-state.json present, no design-materialization.json)
  if (existsSync(adoptionPath)) {
    const bundle = loadMapBundle(root);
    let existingFitness = null;
    try { existingFitness = JSON.parse(readFileSync(join(root, "architecture/fitness-model.json"), "utf8")); } catch { existingFitness = null; }
    if (!bundle.ok || bundle.modules.length === 0 || !existingFitness) {
      if (mode === "extend" || hasExplicitExt) {
        return { ok: false, code: "MINI-PLAN-ADOPTED-MAP-UNAVAILABLE", message: "adopted repo requires valid architecture/map/ and architecture/fitness-model.json to extend" };
      }
      return { ok: true, action: "brownfield-none", design: null };
    }
    const existingModules = bundle.modules.map((m) => ({
      id: m.id, responsibility: m.responsibility, nonResponsibilities: m.nonResponsibilities ?? [],
      ownedPaths: m.ownedPaths ?? [], publicContracts: m.publicContracts ?? [], allowedDependencies: m.allowedDependencies ?? [],
      authorityEffects: m.authorityEffects ?? [], verificationEntryPoints: m.verificationEntryPoints ?? [],
      adrReferences: m.adrReferences ?? [], ...(m.kind === undefined ? {} : { kind: m.kind }),
    }));
    const allOwned = [...paths, ...fileTests].every((p) => p.startsWith("specs/") || p.startsWith("architecture/") || resolveModuleForPath(p, existingModules) !== null);
    if (mode !== "extend" && !hasExplicitExt && allOwned) {
      return { ok: true, action: "adopted-inherited", design: null };
    }
    if (mode === "inherit") {
      return { ok: false, code: "MINI-PLAN-INHERITANCE-MISMATCH", message: "mode 'inherit' requested, but paths exceed adopted modules" };
    }
    let adoptionState = null;
    try { adoptionState = JSON.parse(readFileSync(adoptionPath, "utf8")); } catch { adoptionState = null; }
    const adoptionScope = Array.isArray(adoptionState?.scope) ? adoptionState.scope : (typeof adoptionState?.scope === "string" ? [adoptionState.scope] : []);
    const existingContracts = existingModules.flatMap((m) => m.publicContracts.filter((p) => !/[*]/u.test(p)));
    const built = buildMergedDesign({
      rootDir: root, planPath, baseModules: existingModules, baseScope: adoptionScope,
      baseSurface: existingContracts, baseFitness: existingFitness, paths, fileTests, architecture,
    });
    if (!built.ok) return built;
    return { ok: true, action: "extended-adopted", design: built.design };
  }

  // Case A: greenfield fresh scaffold
  const scaffold = initialGreenfieldMapTargets("fresh");
  const isFreshScaffold = scaffold.every((t) => existsSync(join(root, t.path)) && readFileSync(join(root, t.path), "utf8") === t.bytes);
  if (isFreshScaffold || mode === "greenfield") {
    const allContentPaths = unique([...paths, ...fileTests]);
    const docOnly = allContentPaths.every(isDocumentOwnedPath);
    if (!docOnly && fileTests.length === 0) {
      return { ok: false, code: "MINI-PLAN-VERIFICATION-ENTRY-REQUIRED", message: "greenfield non-documentation module requires at least one .test.(m|c)?js file in tests or criteria" };
    }
    const modId = architecture.moduleId ?? "app";
    const ownedPaths = unique(allContentPaths.map(ownedGlobForPath));
    const scope = unique([planPath, "specs/", "architecture/", ...allContentPaths.map(scopePrefixForPath)]);
    const design = {
      schema: "pipeline.architecture-design.v1",
      repositoryKind: "greenfield",
      disposition: {
        decision: "approved-scoped",
        scope,
        rationale: architecture.rationale ?? `Greenfield mini-profile module scope for ${featureId}`,
      },
      modules: [{
        id: modId,
        responsibility: `Core ${modId} module for ${featureId}`,
        nonResponsibilities: [],
        ownedPaths,
        publicContracts: unique(paths).sort(),
        allowedDependencies: [],
        authorityEffects: [],
        verificationEntryPoints: docOnly ? [] : fileTests,
        adrReferences: [],
        ...(docOnly ? { kind: "documentation" } : {}),
      }],
      implementationSurface: unique(paths).sort(),
      fitnessModel: {
        schema: "pipeline.fitness-model.v1",
        profileId: "mini-greenfield",
        revision: 1,
        allowedBoundaryCrossings: [],
        antiFragmentationPolicy: { decision: "bounded" },
      },
    };
    const checked = validateCandidateDesign(root, design, planPath);
    if (!checked.ok) return checked;
    return { ok: true, action: "generated-greenfield", design: checked.design };
  }

  // Case D: brownfield without receipt or adoption-state
  return { ok: true, action: "brownfield-none", design: null };
}

function resolveHumanLanguage(dir) {
  for (const rel of ["pipeline.user.yaml", ".claude/pipeline.yaml", "project/pipeline.yaml"]) {
    try {
      const parsed = parseYaml(readFileSync(join(dir, rel), "utf8"));
      const lang = parsed?.language?.human_facing;
      if (typeof lang === "string" && /^[a-z]{2}(?:-[A-Z]{2})?$/u.test(lang)) return lang;
    } catch { /* try next */ }
  }
  return "en";
}

/** Renders a compliant `specs/<featureId>/spec.md` document for `pipeline.mini-plan-input.v1`. */
export function renderMiniSpecMarkdown(input) {
  const rows = input.criteria.map((c) => {
    const cleanText = String(c.text).replace(/\r?\n/gu, " ").replace(/\|/gu, "\\|").trim();
    return `| ${c.id} | ${cleanText} | ${c.evidence} |`;
  });
  return [
    `# ${input.title}`, "", "| Field | Value |", "| --- | --- |", "| Risk class | low |", "",
    "## Problem", "", input.problem.trim(), "",
    "## Implementation surface", "", ...input.paths.map((p) => `- \`${p}\``), "",
    "## Acceptance Criteria", "", "| # | Criterion | Evidence |", "| --- | --- | --- |", ...rows, "",
  ].join("\n");
}

function formatCompactArchitectureDesign(design) {
  const entries = Object.entries(design).map(([k, v]) => {
    if (k === "modules" && Array.isArray(v)) {
      return v.length === 0 ? '  "modules": []' : `  "modules": [\n${v.map((m) => `    ${JSON.stringify(m)}`).join(",\n")}\n  ]`;
    }
    return `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`;
  });
  return `{\n${entries.join(",\n")}\n}`;
}

/** Renders a compliant digest-bound `specs/<featureId>/prd_<featureId>.md` document. */
export function renderMiniPrdMarkdown({ input, specSha256, language = "en", design = null }) {
  const lines = [
    PO_GATE_PRD_LANGUAGE_MARKER(language), PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER,
    `<!-- technical-spec-sha256: ${specSha256} -->`, `# ${input.title}`, "",
    "## Problem", "", input.problem.trim(), "",
    "## Implementation surface", "", ...input.paths.map((p) => `- \`${p}\``), "",
  ];
  if (design !== null) lines.push("```pipeline-architecture-design", formatCompactArchitectureDesign(design), "```", "");
  return lines.join("\n");
}

function readPhysicalScratchInput(dir, inputPath) {
  try {
    if (typeof inputPath !== "string" || inputPath.length === 0) return null;
    const root = realpathSync(resolve(dir));
    const scratchRoot = join(root, "scratch");
    if (!existsSync(scratchRoot)) return null;
    const scratchStat = lstatSync(scratchRoot);
    if (!scratchStat.isDirectory() || scratchStat.isSymbolicLink() || realpathSync(scratchRoot) !== scratchRoot) return null;
    const target = isAbsolute(inputPath) ? resolve(inputPath) : resolve(root, inputPath);
    const rel = relative(scratchRoot, target);
    if (!rel || rel === "." || rel === ".." || rel.startsWith("..") || isAbsolute(rel)) return null;
    let cur = scratchRoot;
    for (const part of rel.split(/[/\\]/u)) {
      cur = join(cur, part);
      const st = lstatSync(cur);
      if (st.isSymbolicLink() || realpathSync(cur) !== cur) return null;
    }
    const fileStat = lstatSync(target);
    if (!fileStat.isFile() || fileStat.isSymbolicLink() || fileStat.nlink !== 1 || fileStat.size > 1024 * 1024) return null;
    return JSON.parse(readFileSync(target, "utf8"));
  } catch {
    return null;
  }
}

function assertNoSymlinkPath(root, relPath) {
  let cur = root;
  if (lstatSync(root).isSymbolicLink()) return false;
  for (const part of relPath.split("/")) {
    cur = join(cur, part);
    try { if (lstatSync(cur).isSymbolicLink()) return false; }
    catch (err) { if (err?.code !== "ENOENT") return false; }
  }
  return true;
}

/** Validates, generates Spec+PRD with derived architecture, and runs set-feature -> submit-plan -> present-plan. */
export function runPrepareMiniPlan({ dir, by, inputPath, deps = {}, runSubcommand }) {
  if (typeof by !== "string" || by.trim().length === 0) {
    return { ok: false, code: "MINI-PLAN-BY-REQUIRED", message: "--by <name> is required and non-empty" };
  }
  if (typeof runSubcommand !== "function") {
    return { ok: false, code: "MINI-PLAN-RUNNER-REQUIRED", message: "runSubcommand callback is required" };
  }
  const root = resolve(dir);
  const raw = readPhysicalScratchInput(root, inputPath);
  if (raw === null) {
    return { ok: false, code: "MINI-PLAN-INPUT-UNAVAILABLE", message: "input must be a readable JSON regular file strictly inside <root>/scratch/ (no symlinks)" };
  }
  const validated = validateMiniPlanInput(raw);
  if (!validated.ok) return validated;
  const input = validated.value;
  const idIssue = featureIdProblem("--id", input.featureId);
  if (idIssue) return { ok: false, code: "MINI-PLAN-INPUT-INVALID", message: idIssue, field: "featureId" };

  const existing = readState(root);
  if (existing.status === "malformed") {
    return { ok: false, code: "MINI-PLAN-STATE-MALFORMED", message: existing.error ?? "existing state is malformed" };
  }
  const state = existing.status === "ok" ? existing.state : null;
  const hadActiveFeature = Boolean(state?.activeFeature?.id);
  if (state?.activeFeature?.id) {
    if (state.activeFeature.id !== input.featureId) {
      return { ok: false, code: "MINI-PLAN-ACTIVE-FEATURE-CONFLICT", message: `active feature "${state.activeFeature.id}" differs from "${input.featureId}"` };
    }
    if (state.planApproved === true) {
      return { ok: false, code: "MINI-PLAN-ALREADY-APPROVED", message: `feature "${input.featureId}" is already approved` };
    }
  }

  const threatVerdict = pushThreatModelVerdict(root);
  const threatRefusal = pushThreatModelRefusalText(threatVerdict, "prepare-mini-plan");
  if (threatRefusal !== null) return { ok: false, code: threatVerdict.code ?? "PUSH-THREAT-MODEL-REQUIRED", message: threatRefusal };

  const specPath = `specs/${input.featureId}/spec.md`;
  const planPath = `specs/${input.featureId}/prd_${input.featureId}.md`;
  const allTests = unique([...(input.tests ?? []), ...input.criteria.map((c) => c.evidence)]);
  const derived = deriveMiniArchitectureDesign({
    rootDir: root, featureId: input.featureId, planPath, paths: input.paths, tests: allTests, architecture: input.architecture, state,
  });
  if (!derived.ok) return derived;

  const language = resolveHumanLanguage(root);
  const specMd = renderMiniSpecMarkdown(input);
  const specSha256 = sha256Hex(specMd);
  const prdMd = renderMiniPrdMarkdown({ input, specSha256, language, design: derived.design });
  const absSpec = join(root, specPath);
  const absPrd = join(root, planPath);
  if (!assertNoSymlinkPath(root, specPath) || !assertNoSymlinkPath(root, planPath)) {
    return { ok: false, code: "MINI-PLAN-SYMLINK-REFUSED", message: "refusing to write through a symlinked specs path" };
  }

  const specDir = dirname(absSpec);
  const specDirExisted = existsSync(specDir);
  const prevSpec = existsSync(absSpec) ? readFileSync(absSpec, "utf8") : null;
  const prevPrd = existsSync(absPrd) ? readFileSync(absPrd, "utf8") : null;
  const rollbackDocs = () => {
    try { if (prevSpec === null) unlinkSync(absSpec); else writeFileSync(absSpec, prevSpec, "utf8"); } catch { /* best effort */ }
    try { if (prevPrd === null) unlinkSync(absPrd); else writeFileSync(absPrd, prevPrd, "utf8"); } catch { /* best effort */ }
    if (!specDirExisted) {
      try { rmdirSync(specDir); } catch { /* best effort */ }
    }
  };

  mkdirSync(specDir, { recursive: true });
  writeFileSync(absSpec, specMd, "utf8");
  writeFileSync(absPrd, prdMd, "utf8");

  const handoff = (deps.inspectPlanDeliveryHandoff ?? inspectPlanDeliveryHandoff)({ rootDir: root, specPath, expectedSpecSha256: specSha256 });
  if (!handoff.ok) {
    rollbackDocs();
    const message = handoff.code === "PLR-HANDOFF-NO-JOURNEY"
      ? `${handoff.message} Repair: in your --input JSON, add 'Journeys: <flow>; Asserts: <effect>.' to each user-facing criteria[].text (avoid <value> placeholders), or tag non-user-facing criteria with '[not user-facing: <reason>]'.`
      : handoff.message;
    return { ok: false, code: handoff.code, message };
  }

  const runQuiet = (subArgs) => {
    const out = [];
    const origLog = console.log;
    const origErr = console.error;
    console.log = (...a) => out.push(a.join(" "));
    console.error = (...a) => out.push(a.join(" "));
    try { return { code: runSubcommand(subArgs, { ...deps, dir: root }), out: out.join("\n") }; }
    finally { console.log = origLog; console.error = origErr; }
  };

  for (const [label, subArgs] of [
    ["set-feature", ["set-feature", "--id", input.featureId, "--plan-path", planPath, "--spec-path", specPath]],
    ["submit-plan", ["submit-plan", "--by", by, "--profile", "mini"]],
    ["present-plan", ["present-plan", "--by", by]],
  ]) {
    const step = runQuiet(subArgs);
    if (step.code !== 0) {
      rollbackDocs();
      if (!hadActiveFeature && label !== "set-feature") {
        runQuiet(["discard-feature", "--by", by, "--reason", `rollback failed mini-plan ${label}`]);
      }
      return { ok: false, code: `MINI-PLAN-${label.toUpperCase()}-FAILED`, message: step.out || `${label} failed with exit ${step.code}` };
    }
  }

  const postState = readState(root);
  const submission = postState.status === "ok" ? postState.state?.planSubmission : null;
  const modeInfo = (deps.readHumanApprovalMode ?? readHumanApprovalMode)(root, { spawn: deps.spawn });
  const pipelineStateScript = fileURLToPath(new URL("../scripts/pipeline-state.mjs", import.meta.url));
  const poApproveScript = fileURLToPath(new URL("../scripts/po-human-approval.mjs", import.meta.url));

  const isSig = modeInfo?.mode === "signature" && (modeInfo?.scope === "global" || existsSync(join(root, "project", "critical-human-proof.json")));
  let requestPath = null, proofPath = null, signCommand = null, poCommand = null, awaitSignature = null, signaturePurpose = null, approveCommand, nextStep;
  if (isSig && submission) {
    const built = buildMiniPlanApprovalRequest({ dir: root, submission });
    if (!built.ok) return { ok: false, code: built.code, message: "failed to build mini-plan approval request" };
    requestPath = built.requestPath;
    proofPath = built.proofPath;
    signaturePurpose = signaturePurposeForRepo(root, "design-approval");
    const signArgv = [poApproveScript, "sign-intent", "--repo-root", root, "--request", resolve(root, requestPath)];
    const renderedSign = renderPoTerminalCommand({
      label: "PO approves mini plan",
      executable: "node",
      argv: signArgv,
      ...(deps.env === undefined ? {} : { env: deps.env }),
      ...(deps.hostPlatform === undefined ? {} : { hostPlatform: deps.hostPlatform }),
    });
    signCommand = `node ${poApproveScript} sign-intent --repo-root ${root} --request ${resolve(root, requestPath)}`;
    poCommand = renderedSign.text;
    awaitSignature = awaitSignatureFields({
      root,
      proofPath,
      signCommand: renderedSign,
      actionKind: "plan",
      ...(deps.env === undefined ? {} : { env: deps.env }),
      ...(deps.hostPlatform === undefined ? {} : { platform: deps.hostPlatform }),
    });
    approveCommand = `node ${pipelineStateScript} approve-plan --mini-plan-approval-request ${requestPath} --enter-implementation`;
    nextStep = "Hand awaitSignature.poNow (or poCommand) verbatim to the PO to produce proofPath, then run approveCommand.";
  } else {
    approveCommand = `node ${pipelineStateScript} approve-plan --by ${JSON.stringify(by)} --enter-implementation`;
    nextStep = "Obtain PO chat confirmation for the presented PRD/Spec, then run approveCommand with the PO's name.";
  }

  const hasUserFacingCriterion = input.criteria.some((c) => !/\[not user-facing:\s*(?!\{\{|<)\S[^\]]*\]/iu.test(c.text));
  const includesReadme = input.paths.some((p) => p.replace(/\\/gu, "/") === "README.md");
  const readmeAdvisory = hasUserFacingCriterion && existsSync(join(root, "README.md")) && !includesReadme
    ? "README.md exists in this repository and is omitted from paths while user-facing criteria are planned; update README.md (or add it to paths) before Critic/Close if user-facing behavior changes (non-blocking)."
    : undefined;

  let rigorDisagreementWarning;
  try {
    const stateCheck = readState(root);
    const history = Array.isArray(stateCheck?.state?.rigorHistory) ? stateCheck.state.rigorHistory : [];
    const matching = history.filter((entry) => (entry?.body?.featureId ?? entry?.featureId) === input.featureId);
    const latest = matching.length > 0 ? (matching[matching.length - 1]?.body ?? matching[matching.length - 1]) : null;
    const dis = latest?.observation?.disagreement ?? latest?.disagreement ?? null;
    if (dis !== null && typeof dis === "object" && dis.agrees === false && typeof dis.selected === "string" && typeof dis.derived === "string") {
      rigorDisagreementWarning = {
        code: "MINI-RIGOR-DISAGREEMENT",
        selected: dis.selected,
        derived: dis.derived,
        message: `Selected profile "${dis.selected}" is below the derived minimum rigor "${dis.derived}" (recorded in rigorHistory; report-only). Disclose this to the PO before signing and confirm whether to proceed under "${dis.selected}" or upgrade to "${dis.derived}".`,
      };
    }
  } catch { rigorDisagreementWarning = undefined; }

  return {
    ok: true,
    payload: {
      schema: MINI_PLAN_PREPARED_SCHEMA,
      featureId: input.featureId,
      planPath,
      specPath,
      architectureAction: derived.action,
      approvalMode: isSig ? "signature" : "chat",
      requestPath,
      proofPath,
      signCommand,
      poCommand,
      awaitSignature,
      signaturePurpose,
      approveCommand,
      nextStep,
      ...(readmeAdvisory === undefined ? {} : { readmeAdvisory }),
      ...(rigorDisagreementWarning === undefined ? {} : { rigorDisagreementWarning }),
    },
  };
}

/** Splits dirty paths of `enter-implementation` into stage-0 `nextCommit` and protected `calibrationCommit`. */
export function buildEnterImplementationCommitPlan(dirtyPaths) {
  const clean = unique((Array.isArray(dirtyPaths) ? dirtyPaths : []).filter((p) => typeof p === "string" && p.length > 0)).sort();
  const calibrationPaths = clean.filter((p) => CALIBRATION_TIER_PATHS.has(p));
  const nonCal = clean.filter((p) => !CALIBRATION_TIER_PATHS.has(p));
  const stage0Paths = nonCal.filter((p) => isStage0CommitExemptPath(p) || isStage0WriterOutputPath(p));
  const otherPaths = nonCal.filter((p) => !isStage0CommitExemptPath(p) && !isStage0WriterOutputPath(p));
  const msg = "chore(pipeline): enter implementation";
  const nextCommit = stage0Paths.length > 0
    ? { paths: stage0Paths, message: msg, dispatch: "stage-0 (elephant)", steps: writerCommitSteps(stage0Paths, msg, "stage-0 (elephant)"), ...(otherPaths.length > 0 ? { otherPaths } : {}) }
    : (otherPaths.length > 0 ? { paths: [], steps: [], otherPaths } : null);
  const calMsg = "chore: configure project verification";
  const calibrationCommit = calibrationPaths.length > 0
    ? { paths: calibrationPaths, message: calMsg, dispatch: "stage-0 (elephant)", steps: writerCommitSteps(calibrationPaths, calMsg, "stage-0 (elephant)") }
    : null;
  const commitOrder = calibrationCommit !== null
    ? (nextCommit !== null && nextCommit.paths.length > 0 ? ["calibrationCommit", "nextCommit"] : ["calibrationCommit"])
    : (nextCommit !== null && nextCommit.paths.length > 0 ? ["nextCommit"] : []);
  const orderNote = calibrationCommit !== null && nextCommit !== null && nextCommit.paths.length > 0
    ? "Commit calibrationCommit BEFORE nextCommit: set-phase --verify-command bound CVCT to HEAD, so committing project/pipeline.json first prevents a pre-commit calibration/state order conflict."
    : null;
  return { calibrationCommit, nextCommit, commitOrder, orderNote };
}

/** Auto-registers `specs/<featureId>/lifecycle.json` during `enter-implementation` when absent (fail-open for synthetic fixtures). */
export function autoRegisterPackageIfMissing({ dir, featureId, spawn = spawnSyncClosed } = {}) {
  if (typeof featureId !== "string" || featureId.trim() === "") {
    return { step: "register-feature-package", status: "skipped", reason: "missing-feature-id" };
  }
  const manifestRel = join("specs", featureId, "lifecycle.json");
  if (existsSync(join(dir, manifestRel))) {
    return { step: "register-feature-package", status: "skipped", reason: "already-present" };
  }
  const regScript = fileURLToPath(new URL("../scripts/register-feature-package.mjs", import.meta.url));
  let res;
  try {
    res = spawn(process.execPath, [regScript, "--root", dir], {
      cwd: dir, encoding: "utf8", shell: false, stdio: ["ignore", "pipe", "pipe"], timeout: 30_000,
    });
  } catch (error) {
    return { step: "register-feature-package", status: "skipped", reason: error?.code ?? "spawn-error" };
  }
  if (res?.status === 0 && existsSync(join(dir, manifestRel))) {
    return { step: "register-feature-package", status: "done" };
  }
  let code = null;
  try { code = JSON.parse(String(res?.stdout ?? "").trim())?.code ?? null; } catch { code = null; }
  return { step: "register-feature-package", status: "skipped", reason: code ?? `exit-${res?.status ?? "error"}` };
}
