// SPDX-License-Identifier: SUL-1.0
/**
 * C34-F5b (ADR-0114): parallel Correction Goldfish ownership check.
 *
 * One fresh Correction Goldfish owns a batch's Critic findings by default. Parallel Correction
 * Goldfish are admitted only when every finding in each slice is local to one architecture module
 * and architecture ownership separates the modules (no multi-module slice, no unowned/ambiguous
 * path, and no overlap with any sibling module's ownedPaths or running dispatch's module).
 */
import path from "node:path";
import { loadMapBundle, pathMatchesPattern } from "./architecture-module-inventory.mjs";
import { readPrdModules } from "./module-dispatch-scope.mjs";
import { scopesOverlap } from "./slice-queue.mjs";

const TEST_DIRS = new Set(["test", "tests", "__tests__", "spec"]);
const isTestPath = (file) => /\.(?:test|spec)\.[^./]+$/u.test(file) || /_test\.[^./]+$/u.test(file)
  || /(?:^|\/)test_[^/]+$/u.test(file) || file.split("/").slice(0, -1).some((seg) => TEST_DIRS.has(seg));
const testStem = (file) => path.posix.basename(file).replace(/\.[^./]+$/u, "").replace(/\.(?:test|spec)$/u, "").replace(/_test$/u, "").replace(/^test_/u, "");

function directOwners(relPath, modules) {
  let best = -1;
  let owners = [];
  for (const mod of modules) {
    let len = -1;
    for (const pattern of mod.ownedPaths ?? []) {
      if (pathMatchesPattern(relPath, pattern)) len = Math.max(len, pattern.length);
    }
    if (len < 0) continue;
    if (len > best) { best = len; owners = [mod]; }
    else if (len === best && !owners.some((entry) => entry.id === mod.id)) owners.push(mod);
  }
  return owners;
}

function ownersForScopePath(relPath, modules, sourceStemModules) {
  const direct = directOwners(relPath, modules);
  if (direct.length > 0 || !isTestPath(relPath)) return direct;
  const declared = modules.filter((mod) => (mod.verificationEntryPoints ?? []).includes(relPath));
  if (declared.length > 0) return declared;
  const stem = testStem(relPath);
  const dirs = relPath.split("/").slice(0, -1);
  const ids = new Set(modules.filter((mod) => mod.id === stem || dirs.includes(mod.id)).map((mod) => mod.id));
  for (const id of sourceStemModules.get(stem) ?? []) ids.add(id);
  return modules.filter((mod) => ids.has(mod.id));
}

function resolveArchitectureModules(root, { modulePlan, loadMap = loadMapBundle, readPrd = readPrdModules }) {
  if (typeof modulePlan === "string" && modulePlan !== "") {
    const prd = readPrd(root, modulePlan);
    if (!prd.ok) return { ok: false, code: prd.code, message: prd.message };
    return { ok: true, modules: prd.modules };
  }
  try {
    const bundle = loadMap(root);
    if (bundle?.indexFileExists && bundle.ok && Array.isArray(bundle.modules)) {
      return { ok: true, modules: bundle.modules };
    }
  } catch { /* handled below */ }
  return { ok: true, modules: [] };
}

export function validateParallelCorrectionScope({
  root,
  dispatchId,
  allowedPaths = [],
  runningDispatches = [],
  modulePlan = undefined,
  loadMap = loadMapBundle,
  readPrd = readPrdModules,
} = {}) {
  const resolved = resolveArchitectureModules(root, { modulePlan, loadMap, readPrd });
  if (!resolved.ok) return resolved;
  const { modules } = resolved;
  if (!Array.isArray(modules) || modules.length < 2) {
    return {
      ok: false,
      code: "DBG-CORRECTION-OWNERSHIP-REQUIRED",
      message: `parallel Correction Goldfish ${dispatchId} requires an architecture ownership cut of at least two modules (architecture/map or modulePlan), and none is available; repair: assign one fresh Correction Goldfish to the whole coherent batch (omit parallelCorrection / --parallel-correction), or materialize architecture/map first`,
    };
  }
  const sourceStemModules = new Map();
  for (const file of allowedPaths) {
    if (isTestPath(file)) continue;
    const owners = directOwners(file, modules);
    if (owners.length === 1) {
      const stem = testStem(file);
      sourceStemModules.set(stem, (sourceStemModules.get(stem) ?? new Set()).add(owners[0].id));
    }
  }
  const touchedModules = new Set();
  for (const file of allowedPaths) {
    const owners = ownersForScopePath(file, modules, sourceStemModules);
    if (owners.length !== 1) {
      const why = owners.length === 0 ? "belongs to no module's ownedPaths" : `is owned ambiguously by ${owners.map((m) => m.id).sort().join(" and ")}`;
      return {
        ok: false,
        code: "DBG-CORRECTION-MODULE-UNOWNED",
        message: `parallel Correction Goldfish ${dispatchId} includes ${file}, which ${why}; parallel correction is admitted only when every path belongs unambiguously to one module; repair: assign one fresh Correction Goldfish to the whole batch (omit parallelCorrection / --parallel-correction)`,
      };
    }
    touchedModules.add(owners[0].id);
  }
  if (touchedModules.size !== 1) {
    const list = [...touchedModules].sort().join(", ");
    return {
      ok: false,
      code: "DBG-CORRECTION-CROSSES-MODULES",
      message: `parallel Correction Goldfish ${dispatchId} spans multiple architecture modules (${list}); parallel correction is admitted only when every finding in the slice is local to one module and architecture ownership separates the modules (ADR-0114); repair: assign one fresh Correction Goldfish to the whole coherent batch (omit parallelCorrection / --parallel-correction), or narrow each parallel slice to one module`,
    };
  }
  const [moduleId] = touchedModules;
  const ownModule = modules.find((mod) => mod.id === moduleId);
  for (const other of modules) {
    if (other.id === moduleId) continue;
    if (scopesOverlap(allowedPaths, other.ownedPaths ?? []) || scopesOverlap(ownModule.ownedPaths ?? [], other.ownedPaths ?? [])) {
      return {
        ok: false,
        code: "DBG-CORRECTION-MODULE-OVERLAP",
        message: `parallel Correction Goldfish ${dispatchId} in module ${moduleId} shares overlapping ownedPaths with module ${other.id}; architecture ownership does not separate the modules (ADR-0114); repair: assign one fresh Correction Goldfish to the whole batch (omit parallelCorrection / --parallel-correction)`,
      };
    }
  }
  for (const entry of runningDispatches) {
    if (!entry || entry.dispatchId === dispatchId || !Array.isArray(entry.writeScope) || entry.writeScope.length === 0) continue;
    const siblingTouchesOwn = scopesOverlap(entry.writeScope, ownModule.ownedPaths ?? [])
      || entry.writeScope.some((file) => ownersForScopePath(file, modules, new Map()).some((mod) => mod.id === moduleId));
    if (siblingTouchesOwn) {
      return {
        ok: false,
        code: "DBG-CORRECTION-MODULE-OVERLAP",
        message: `parallel Correction Goldfish ${dispatchId} targets module ${moduleId}, which running dispatch ${entry.dispatchId} already touches; at most one parallel Correction Goldfish may own a module at a time (ADR-0114); repair: assign one fresh Correction Goldfish to the whole batch, or wait until ${entry.dispatchId} has a terminal dispatch record`,
      };
    }
  }
  return { ok: true, moduleId };
}
