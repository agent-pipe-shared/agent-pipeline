// SPDX-License-Identifier: SUL-1.0
/**
 * C37-ENFORCE-PARALLEL-FIXERS: Deterministic cross-runner enforcement against
 * multi-module monolithic Correction Goldfish (`DBG-CORRECTION-CROSS-MODULE-MONOLITH`)
 * and unjustified `goldfish-deep` Critic-fix escalations (`DBG-CORRECTION-DEEP-UNJUSTIFIED`).
 */
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import path, { join } from "node:path";
import { loadMapBundle, pathMatchesPattern } from "./architecture-module-inventory.mjs";
import { readPrdModules } from "./module-dispatch-scope.mjs";
import { scopesOverlap } from "./slice-queue.mjs";
import { extractFindingCitations } from "./critic-delta-confinement-core.mjs";

const PACKET_ID = /^[a-f0-9]{32}$/u;
const TEST_DIRS = new Set(["test", "tests", "__tests__", "spec"]);
const isTestPath = (file) => /\.(?:test|spec)\.[^./]+$/u.test(file) || /_test\.[^./]+$/u.test(file)
  || /(?:^|\/)test_[^/]+$/u.test(file) || file.split("/").slice(0, -1).some((seg) => TEST_DIRS.has(seg));
const testStem = (file) => path.posix.basename(file).replace(/\.[^./]+$/u, "").replace(/\.(?:test|spec)$/u, "").replace(/_test$/u, "").replace(/^test_/u, "");

function resolveModules(root, { modulePlan, loadMap = loadMapBundle, readPrd = readPrdModules } = {}) {
  if (typeof modulePlan === "string" && modulePlan !== "") {
    const prd = readPrd(root, modulePlan);
    if (prd?.ok && Array.isArray(prd.modules)) return prd.modules;
  }
  try {
    const bundle = loadMap(root);
    if (bundle?.indexFileExists && bundle.ok && Array.isArray(bundle.modules)) return bundle.modules;
  } catch { /* fallback below */ }
  return [];
}

function ownerModuleIds(relPath, modules) {
  let best = -1;
  let owners = [];
  for (const mod of modules) {
    let len = -1;
    for (const pattern of mod.ownedPaths ?? []) {
      if (pathMatchesPattern(relPath, pattern)) len = Math.max(len, pattern.length);
    }
    if (len < 0) continue;
    if (len > best) { best = len; owners = [mod.id]; }
    else if (len === best && !owners.includes(mod.id)) owners.push(mod.id);
  }
  if (owners.length > 0 || !isTestPath(relPath)) return owners;
  const declared = modules.filter((mod) => (mod.verificationEntryPoints ?? []).includes(relPath)).map((mod) => mod.id);
  if (declared.length > 0) return declared;
  const stem = testStem(relPath);
  const dirs = relPath.split("/").slice(0, -1);
  return modules.filter((mod) => mod.id === stem || dirs.includes(mod.id)).map((mod) => mod.id);
}

function modulesAreDisjoint(modIds, modules) {
  const selected = modules.filter((m) => modIds.includes(m.id));
  for (let i = 0; i < selected.length; i += 1) {
    for (let j = i + 1; j < selected.length; j += 1) {
      if (scopesOverlap(selected[i].ownedPaths ?? [], selected[j].ownedPaths ?? [])) return false;
    }
  }
  return true;
}

/**
 * Inspect `<commonDir>/agent-pipeline/critic-packets` for the most recent consumed Critic result:
 * returns `{ open: boolean, findings: object[] }`.
 */
export function latestConsumedCriticState(commonDir) {
  if (typeof commonDir !== "string" || commonDir === "") return { open: false, findings: [] };
  const controlRoot = join(commonDir, "agent-pipeline", "critic-packets");
  try {
    if (!existsSync(controlRoot) || !lstatSync(controlRoot).isDirectory()) return { open: false, findings: [] };
    let latest = null;
    for (const entry of readdirSync(controlRoot, { withFileTypes: true })) {
      if (!entry.isDirectory() || !PACKET_ID.test(entry.name)) continue;
      const receiptPath = join(controlRoot, entry.name, "consumed.json");
      const resultPath = join(controlRoot, entry.name, "result.json");
      if (!existsSync(receiptPath) || !existsSync(resultPath)) continue;
      const mtimeMs = lstatSync(receiptPath).mtimeMs;
      if (latest === null || mtimeMs >= latest.mtimeMs) {
        const consumed = JSON.parse(readFileSync(receiptPath, "utf8"));
        const receipt = consumed?.body ?? consumed;
        const resultRaw = JSON.parse(readFileSync(resultPath, "utf8"));
        const result = resultRaw?.body ?? resultRaw;
        latest = {
          mtimeMs,
          reviewPass: receipt?.reviewPass === true,
          findings: Array.isArray(result?.verdict?.findings) ? result.verdict.findings : [],
        };
      }
    }
    if (latest === null || latest.reviewPass) return { open: false, findings: [] };
    const blocking = latest.findings.filter((f) => f?.severity === "blocker" || f?.severity === "major");
    return { open: blocking.length > 0, findings: blocking };
  } catch {
    return { open: false, findings: [] };
  }
}

/**
 * Enforce parallel module-scoped `goldfish-implementor` fixers during Critic correction rounds.
 * Returns `{ ok: true }` or `{ ok: false, code, message }`.
 */
export function evaluateCorrectionWavePolicy({
  root,
  commonDir = null,
  dispatchId = "correction",
  agentType,
  effortEscalation = undefined,
  parallelCorrection = false,
  crossModuleContractChange = false,
  allowedPaths = [],
  modulePlan = undefined,
  loadMap = loadMapBundle,
  readPrd = readPrdModules,
} = {}) {
  const resolvedCommon = commonDir ?? (typeof root === "string" && existsSync(join(root, ".git")) ? join(root, ".git") : null);
  const criticState = latestConsumedCriticState(resolvedCommon);
  const inCorrectionWave = parallelCorrection === true || criticState.open;
  if (!inCorrectionWave) return { ok: true };

  const bareAgent = String(agentType ?? "").replace(/^pipeline-core:/u, "");
  if (bareAgent === "goldfish-deep" && effortEscalation !== "MP-05") {
    return {
      ok: false,
      code: "DBG-CORRECTION-DEEP-UNJUSTIFIED",
      message: `Correction Goldfish ${dispatchId} selects goldfish-deep without an explicit architectural redesign escalation ("effortEscalation": "MP-05"). Standard Critic corrections MUST run on parallel module-scoped goldfish-implementor workers so rounds do not serialize on Opus/Deep budgets; repair: set "agentType": "goldfish-implementor" (and "parallelCorrection": true per module), or set "effortEscalation": "MP-05" if the fix genuinely redesigns a cross-module contract`,
    };
  }

  if (crossModuleContractChange === true) return { ok: true };
  const modules = resolveModules(root, { modulePlan, loadMap, readPrd });
  if (modules.length < 2) return { ok: true };

  // Check whether any path in allowedPaths is a declared publicContract of a module.
  const touchesPublicContract = allowedPaths.some((file) =>
    modules.some((mod) => (mod.publicContracts ?? []).some((pattern) => pathMatchesPattern(file, pattern))));
  if (touchesPublicContract) return { ok: true };

  // Determine how many disjoint modules have open Critic findings AND how many disjoint modules this package touches.
  const findingModules = new Set();
  for (const finding of criticState.findings) {
    for (const cite of extractFindingCitations(finding)) {
      const owners = ownerModuleIds(cite.path, modules);
      if (owners.length === 1) findingModules.add(owners[0]);
    }
  }
  const scopeModules = new Set();
  for (const file of allowedPaths) {
    const owners = ownerModuleIds(file, modules);
    if (owners.length === 1) scopeModules.add(owners[0]);
  }
  const scopeModList = [...scopeModules].sort();
  if (scopeModList.length >= 2 && modulesAreDisjoint(scopeModList, modules)
    && (parallelCorrection === true || findingModules.size >= 2)) {
    return {
      ok: false,
      code: "DBG-CORRECTION-CROSS-MODULE-MONOLITH",
      message: `Correction Goldfish ${dispatchId} spans ${scopeModList.length} disjoint architecture modules (${scopeModList.join(", ")}) while open Critic findings are separable by module (ADR-0114) and no publicContracts path is in scope; a single multi-module fixer serializes the correction wave. repair: split into ${scopeModList.length} parallel goldfish-implementor packages (${scopeModList.map((m) => `module "${m}"`).join(", ")}) with "parallelCorrection": true, or include the shared publicContracts interface file in paths`,
    };
  }
  return { ok: true };
}
