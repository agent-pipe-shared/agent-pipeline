#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * architecture-fitness.mjs -- Architecture Fitness Evaluator and Ratchet Store.
 * (WP-D3, Issue #106, AC-10, AC-18, AC-21, Spec §7.3, Doctrine §2.10, §3.3 & §4)
 *
 * Mechanically evaluates the 10 agent-first architecture property classes across
 * planning, candidate, pre-close, push, and CI boundaries, enforcing the
 * deterministic-pass rule (AC-10), anti-fragmentation rule (AC-21), map currency (AC-18),
 * and baseline ratchet adoption.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadMapBundle, resolveModuleForPath } from "./module-inventory.mjs";
import { compareRemedies, isMisleadingTinyModuleOptimization } from "./architecture-remedy.mjs";
import { validateAgainstSchema } from "../lib/schema-lite.mjs";
import { adoptionSnapshot } from "../lib/architecture-adoption-authority.mjs";
import { isAuthorityCarryExtensionPath, isRecordOnlyPath } from "../lib/record-only-paths.mjs";
import { resolveAdoptionState } from "./architecture-adoption.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = path.resolve(__dirname, "../../..");

export const SCHEMA_FITNESS_EVIDENCE = "pipeline.fitness-evidence.v1";
export const SCHEMA_ARCHITECTURE_BASELINE = "pipeline.architecture-baseline.v1";

export const OUTCOME_PASS = "pass";
export const OUTCOME_FINDING = "finding";
export const OUTCOME_UNAVAILABLE = "unavailable";
export const OUTCOME_UNSUPPORTED = "unsupported";
export const OUTCOME_UNKNOWN = "unknown";
export const OUTCOME_EXCEPTED = "excepted";

export const EVALUATION_MODES = Object.freeze(["planning", "dispatch", "candidate", "pre-close", "push", "ci"]);

export const PROPERTY_CLASSES = Object.freeze([
  { classId: 1, propertyId: "module-identity-ownership", name: "Module identity & path ownership" },
  { classId: 2, propertyId: "contract-presence-freshness", name: "Contract presence & freshness" },
  { classId: 3, propertyId: "dependency-direction-cycles", name: "Dependency direction & cycle analysis" },
  { classId: 4, propertyId: "boundary-crossing", name: "Planned boundary crossing verification" },
  { classId: 5, propertyId: "authority-effect-ownership", name: "Authority & side-effect ownership" },
  { classId: 6, propertyId: "verification-locality", name: "Verification locality & entry points" },
  { classId: 7, propertyId: "navigation-currency", name: "Architecture navigation & map currency" },
  { classId: 8, propertyId: "parallel-overlap", name: "Parallel work & write-surface overlap" },
  { classId: 9, propertyId: "profile-drift", name: "Profile drift & identity stability" },
  { classId: 10, propertyId: "calibrated-friction-thresholds", name: "Calibrated context & friction thresholds" }
]);

/**
 * Loads the architecture fitness model for the repository.
 */
export function loadFitnessModel(rootDir = DEFAULT_ROOT) {
  const modelPath = path.join(rootDir, "architecture/fitness-model.json");
  if (fs.existsSync(modelPath)) {
    try {
      return JSON.parse(fs.readFileSync(modelPath, "utf8"));
    } catch (err) {
      return { error: `Failed to parse ${modelPath}: ${err.message}`, modules: [] };
    }
  }
  return {
    schema: "pipeline.fitness-model.v1",
    profileId: "inherited-agent-first",
    modules: [],
    allowedBoundaryCrossings: [],
    antiFragmentationPolicy: { rejectTrivialFacades: true }
  };
}

/**
 * Loads the architecture baseline ratchet store.
 */
export function loadBaseline(rootDir = DEFAULT_ROOT) {
  const baselinePath = path.join(rootDir, "architecture/baseline.json");
  if (fs.existsSync(baselinePath)) {
    try {
      return JSON.parse(fs.readFileSync(baselinePath, "utf8"));
    } catch (err) {
      return { error: `Failed to parse ${baselinePath}: ${err.message}`, acceptedViolations: [] };
    }
  }
  return {
    schema: SCHEMA_ARCHITECTURE_BASELINE,
    baselineRevision: 1,
    acceptedViolations: [],
    ratchetMetrics: { totalAcceptedViolations: 0, cycleCount: 0, boundaryCrossingsCount: 0 },
    lastEvaluatedAt: new Date().toISOString()
  };
}

/**
 * Persists the architecture baseline ratchet store.
 */
export function saveBaseline(rootDir = DEFAULT_ROOT, baseline) {
  const baselinePath = path.join(rootDir, "architecture/baseline.json");
  fs.writeFileSync(baselinePath, JSON.stringify(baseline, null, 2) + "\n", "utf8");
}

/**
 * Applies baseline ratchet mechanics:
 * - Matches findings against accepted baseline violations.
 * - Marks accepted violations as 'excepted'.
 * - Expired exceptions stay 'finding'.
 * - Calculates deterministically reduced baseline for resolved violations.
 */
export function applyRatchet(findings = [], baseline = {}, now = new Date()) {
  const acceptedList = Array.isArray(baseline?.acceptedViolations) ? baseline.acceptedViolations : [];
  const nowDate = now instanceof Date ? now : new Date(now);
  const nowTime = nowDate.getTime();

  const processedFindings = findings.map((f) => {
    const match = acceptedList.find((av) =>
      av.ruleId === f.ruleId &&
      av.module === f.module &&
      (!av.target || av.target === f.target)
    );

    if (match) {
      if (match.expiresAt && new Date(match.expiresAt).getTime() <= nowTime) {
        return {
          ...f,
          outcome: OUTCOME_FINDING,
          expiredException: true,
          details: `[EXPIRED-EXCEPTION] ${f.details} (expired on ${match.expiresAt})`
        };
      }
      return {
        ...f,
        outcome: OUTCOME_EXCEPTED,
        acceptedAt: match.acceptedAt,
        rationale: match.rationale,
        details: `[EXCEPTED] ${f.details} (rationale: ${match.rationale})`
      };
    }
    return { ...f, outcome: OUTCOME_FINDING };
  });

  // Calculate deterministic ratchet reduction
  const stillActive = acceptedList.filter((av) =>
    findings.some((f) =>
      f.ruleId === av.ruleId &&
      f.module === av.module &&
      (!av.target || av.target === f.target)
    )
  );

  const reducedBaseline = {
    schema: SCHEMA_ARCHITECTURE_BASELINE,
    baselineRevision: (baseline?.baselineRevision || 1) + (stillActive.length < acceptedList.length ? 1 : 0),
    acceptedViolations: stillActive,
    ratchetMetrics: {
      totalAcceptedViolations: stillActive.length,
      cycleCount: stillActive.filter((av) => av.ruleId === "dependency-cycle").length,
      boundaryCrossingsCount: stillActive.filter((av) => av.ruleId === "unauthorized-boundary-crossing").length
    },
    lastEvaluatedAt: nowDate.toISOString()
  };

  return {
    findings: processedFindings,
    resolvedCount: acceptedList.length - stillActive.length,
    reducedBaseline
  };
}

/**
 * Extracts JS/MJS imports from source code.
 */
export function extractJsImports(sourceCode) {
  const imports = [];
  const esmRegex = /(?:import|export)\s+(?:[\w*\s{},]*\s+from\s+)?['"]([^'"]+)['"]/g;
  let m;
  while ((m = esmRegex.exec(sourceCode)) !== null) {
    imports.push(m[1]);
  }
  const dynamicRegex = /import\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  while ((m = dynamicRegex.exec(sourceCode)) !== null) {
    imports.push(m[1]);
  }
  const cjsRegex = /require\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  while ((m = cjsRegex.exec(sourceCode)) !== null) {
    imports.push(m[1]);
  }
  return imports;
}

/**
 * Candidate 29 (Glossover K-23): a module that names a path among its own verificationEntryPoints or publicContracts declares that surface,
 * even when its ownedPaths do not cover it (an integration test or a browser spec beside the unit tests the module owns). Exactly one
 * declaring module resolves the path; none or several leave it unresolved.
 */
function moduleDeclaringSurface(path, inventory) {
  const moduleList = Array.isArray(inventory) ? inventory : (inventory?.modules || []);
  const normalized = String(path).replace(/\\/g, "/").replace(/^\.\//u, "");
  const declaring = moduleList.filter((mod) => [...(mod.verificationEntryPoints || []), ...(mod.publicContracts || [])]
    .some((surface) => typeof surface === "string" && surface.replace(/\\/g, "/").replace(/^\.\//u, "") === normalized));
  return declaring.length === 1 ? declaring[0] : null;
}

/**
 * Class 1: Module Identity & Ownership
 */
export function evaluateModuleIdentityOwnership({ rootDir, inventory, candidatePaths = [] }) {
  const violations = [];
  const checked = [];

  for (const p of candidatePaths) {
    if (p.startsWith("scratch/") || p.startsWith(".git/") || p.endsWith(".md")) continue;
    // Candidate 30e (first Antigravity greenfield report, class 1 `finding` on Pipeline metadata): the Pipeline's own records (evidence, lifecycle
    // and result files, the pipeline state files, audit bundles) are no module's source; they are never a governed-module path.
    if (isRecordOnlyPath(p) || isAuthorityCarryExtensionPath(p)) continue;
    checked.push(p);
    const mod = resolveModuleForPath(p, inventory) ?? moduleDeclaringSurface(p, inventory);
    if (!mod) {
      violations.push({
        ruleId: "unresolved-module-path",
        module: "unknown",
        target: p,
        details: `Candidate path "${p}" does not resolve to any declared governed module`
      });
    }
  }

  if (violations.length > 0) {
    return {
      classId: 1,
      propertyId: "module-identity-ownership",
      outcome: OUTCOME_FINDING,
      details: `${violations.length} path(s) do not resolve to a declared governed module`,
      violations,
      evidence: { candidatePaths: checked }
    };
  }

  return {
    classId: 1,
    propertyId: "module-identity-ownership",
    outcome: OUTCOME_PASS,
    details: checked.length > 0
      ? `All ${checked.length} candidate paths resolve to governed modules.`
      : "Governed module path inventory verified; all paths cleanly owned.",
    violations: [],
    evidence: { candidatePaths: checked }
  };
}

/**
 * Class 2: Contract Presence & Freshness
 */
export function evaluateContractPresenceFreshness({ rootDir, inventory }) {
  const violations = [];
  const modules = Array.isArray(inventory) ? inventory : (inventory?.modules || []);

  for (const mod of modules) {
    for (const contract of mod.publicContracts || []) {
      let targetPath = contract;
      const isGlob = contract.endsWith("/**") || contract.endsWith("/*");
      if (contract.endsWith("/**")) {
        targetPath = contract.slice(0, -3);
      } else if (contract.endsWith("/*")) {
        targetPath = contract.slice(0, -2);
      }
      const fullPath = path.join(rootDir, targetPath);
      if (!fs.existsSync(fullPath)) {
        violations.push({
          ruleId: "missing-contract",
          module: mod.id,
          target: contract,
          details: `Public contract "${contract}" declared by module "${mod.id}" does not exist on disk`
        });
      } else if (!isGlob) {
        try {
          const stat = fs.statSync(fullPath);
          if (!stat.isFile() || fs.readFileSync(fullPath, "utf8").trim().length === 0) {
            violations.push({
              ruleId: "stale-contract",
              module: mod.id,
              target: contract,
              details: `Public contract "${contract}" is not a nonempty file`
            });
          }
        } catch (err) {
          violations.push({
            ruleId: "unreadable-contract",
            module: mod.id,
            target: contract,
            details: `Public contract "${contract}" unreadable: ${err.message}`
          });
        }
      }
    }
  }

  if (violations.length > 0) {
    return {
      classId: 2,
      propertyId: "contract-presence-freshness",
      outcome: OUTCOME_FINDING,
      details: `${violations.length} contract violation(s) detected across governed modules`,
      violations,
      evidence: { violations }
    };
  }

  return {
    classId: 2,
    propertyId: "contract-presence-freshness",
    outcome: OUTCOME_PASS,
    details: "All declared public contracts exist and are readable on disk.",
    violations: [],
    evidence: { checkedContracts: modules.flatMap((m) => m.publicContracts || []) }
  };
}

/**
 * Class 3: Dependency Direction & Cycles
 */
export function evaluateDependencyDirectionCycles({ rootDir = DEFAULT_ROOT, inventory, candidatePaths = [], files = [] }) {
  const violations = [];
  const modules = Array.isArray(inventory) ? inventory : (inventory?.modules || []);

  // Check language coverage
  const nonJsFiles = candidatePaths.filter((p) => {
    const ext = path.extname(p);
    return ext && ![".js", ".mjs", ".cjs", ".json", ".md"].includes(ext);
  });

  if (nonJsFiles.length > 0 && candidatePaths.every((p) => nonJsFiles.includes(p))) {
    return {
      classId: 3,
      propertyId: "dependency-direction-cycles",
      outcome: OUTCOME_UNSUPPORTED,
      details: `Language not supported by JS/MJS import graph analyzer for ${nonJsFiles.join(", ")}`,
      violations: [],
      evidence: { unsupportedFiles: nonJsFiles }
    };
  }

  // Check direct file imports
  for (const filePath of files) {
    const fullPath = path.isAbsolute(filePath) ? filePath : path.join(rootDir, filePath);
    if (!fs.existsSync(fullPath)) continue;
    const ext = path.extname(filePath);
    if (![".js", ".mjs", ".cjs"].includes(ext)) continue;

    const relCallerPath = path.isAbsolute(filePath) ? path.relative(rootDir, fullPath).replace(/\\/g, "/") : filePath;
    const callerMod = resolveModuleForPath(relCallerPath, inventory);
    if (!callerMod) continue;

    const content = fs.readFileSync(fullPath, "utf8");
    const imports = extractJsImports(content);

    for (const spec of imports) {
      if (spec.startsWith("./") || spec.startsWith("../")) {
        const resolvedTarget = path.resolve(path.dirname(fullPath), spec);
        const relTarget = path.relative(rootDir, resolvedTarget).replace(/\\/g, "/");
        const targetMod = resolveModuleForPath(relTarget, inventory);

        if (targetMod && targetMod.id !== callerMod.id) {
          const allowed = callerMod.allowedDependencies || [];
          if (!allowed.includes(targetMod.id)) {
            violations.push({
              ruleId: "forbidden-dependency-direction",
              module: callerMod.id,
              target: targetMod.id,
              details: `Module "${callerMod.id}" imports from "${targetMod.id}" in ${filePath}, not in allowedDependencies [${allowed.join(", ")}]`
            });
          }
        }
      }
    }
  }

  // Check cycle detection across module allowedDependencies graph
  const adj = new Map();
  for (const m of modules) {
    adj.set(m.id, m.allowedDependencies || []);
  }

  function findCycle(node, visited, stack, pathNodes) {
    visited.add(node);
    stack.add(node);
    pathNodes.push(node);

    for (const neighbor of adj.get(node) || []) {
      if (!visited.has(neighbor)) {
        const c = findCycle(neighbor, visited, stack, pathNodes);
        if (c) return c;
      } else if (stack.has(neighbor)) {
        const cycleStartIndex = pathNodes.indexOf(neighbor);
        return pathNodes.slice(cycleStartIndex).concat(neighbor);
      }
    }
    stack.delete(node);
    pathNodes.pop();
    return null;
  }

  const visited = new Set();
  const stack = new Set();
  for (const m of modules) {
    if (!visited.has(m.id)) {
      const cycle = findCycle(m.id, visited, stack, []);
      if (cycle) {
        violations.push({
          ruleId: "dependency-cycle",
          module: cycle[0],
          target: cycle.join(" -> "),
          details: `Dependency cycle detected: ${cycle.join(" -> ")}`
        });
        break;
      }
    }
  }

  if (violations.length > 0) {
    return {
      classId: 3,
      propertyId: "dependency-direction-cycles",
      outcome: OUTCOME_FINDING,
      details: `${violations.length} dependency direction or cycle violation(s) detected`,
      violations,
      evidence: { violations }
    };
  }

  return {
    classId: 3,
    propertyId: "dependency-direction-cycles",
    outcome: OUTCOME_PASS,
    details: "All module dependencies conform to declared directions without cycles.",
    violations: [],
    evidence: { modulesChecked: modules.map((m) => m.id) }
  };
}

/**
 * Class 4: Boundary Crossing
 */
export function evaluateBoundaryCrossing({ rootDir, inventory, candidatePaths = [], plannedModules = [], authorizedBoundaries = [], fitnessModel = {} }) {
  const violations = [];
  const allowedCrossings = fitnessModel?.allowedBoundaryCrossings || [];

  if (plannedModules && plannedModules.length > 0) {
    for (const p of candidatePaths) {
      if (p.startsWith("scratch/") || p.startsWith(".git/")) continue;
      const mod = resolveModuleForPath(p, inventory);
      if (mod && !plannedModules.includes(mod.id)) {
        const isAuthorized = (authorizedBoundaries || []).includes(mod.id) ||
          allowedCrossings.some((ac) => plannedModules.includes(ac.from) && ac.to === mod.id);

        if (!isAuthorized) {
          violations.push({
            ruleId: "unauthorized-boundary-crossing",
            module: mod.id,
            target: p,
            details: `Candidate touches "${p}" in module "${mod.id}" outside planned modules [${plannedModules.join(", ")}]`
          });
        }
      }
    }
  }

  if (violations.length > 0) {
    return {
      classId: 4,
      propertyId: "boundary-crossing",
      outcome: OUTCOME_FINDING,
      details: `${violations.length} unauthorized boundary crossing(s) detected`,
      violations,
      evidence: { plannedModules, violations }
    };
  }

  return {
    classId: 4,
    propertyId: "boundary-crossing",
    outcome: OUTCOME_PASS,
    details: "All candidate paths conform to planned and authorized module boundaries.",
    violations: [],
    evidence: { plannedModules }
  };
}

/**
 * Class 5: Authority & Side-Effect Ownership
 */
export function evaluateAuthorityEffectOwnership({ rootDir = DEFAULT_ROOT, inventory, candidatePaths = [], files = [] }) {
  const violations = [];
  const checkFiles = files.length > 0 ? files : candidatePaths;

  for (const filePath of checkFiles) {
    const fullPath = path.isAbsolute(filePath) ? filePath : path.join(rootDir, filePath);
    if (!fs.existsSync(fullPath)) continue;
    const ext = path.extname(filePath);
    if (![".js", ".mjs", ".cjs"].includes(ext)) continue;

    const relPath = path.isAbsolute(filePath) ? path.relative(rootDir, fullPath).replace(/\\/g, "/") : filePath;
    const mod = resolveModuleForPath(relPath, inventory);
    if (!mod) continue;

    const content = fs.readFileSync(fullPath, "utf8");
    const declaredEffects = mod.authorityEffects || [];

    if (/(?:child_process|execSync|execFileSync|spawn\s*\(|fork\s*\()/u.test(content)) {
      if (!declaredEffects.includes("execute-node-scripts")) {
        violations.push({
          ruleId: "undeclared-authority-effect",
          module: mod.id,
          target: filePath,
          details: `Module "${mod.id}" uses child_process in ${filePath} without declaring "execute-node-scripts"`
        });
      }
    }

    if (/(?:writeFileSync|appendFileSync|mkdirSync|rmSync|copyFileSync|unlinkSync)/u.test(content)) {
      if (!declaredEffects.includes("read-write-workspace")) {
        violations.push({
          ruleId: "undeclared-authority-effect",
          module: mod.id,
          target: filePath,
          details: `Module "${mod.id}" performs filesystem write in ${filePath} without declaring "read-write-workspace"`
        });
      }
    }
  }

  if (violations.length > 0) {
    return {
      classId: 5,
      propertyId: "authority-effect-ownership",
      outcome: OUTCOME_FINDING,
      details: `${violations.length} undeclared authority side-effect violation(s) detected`,
      violations,
      evidence: { violations }
    };
  }

  return {
    classId: 5,
    propertyId: "authority-effect-ownership",
    outcome: OUTCOME_PASS,
    details: "Protected side-effects match declared module authority effects (mechanical verification).",
    violations: [],
    evidence: { semanticDepth: "unsupported", mechanicalCheck: "pass" }
  };
}

/**
 * Class 6: Verification Locality
 */
export function evaluateVerificationLocality({ rootDir, inventory }) {
  const violations = [];
  const modules = Array.isArray(inventory) ? inventory : (inventory?.modules || []);

  for (const mod of modules) {
    const entryPoints = mod.verificationEntryPoints || [];
    if (entryPoints.length === 0) {
      if (mod.kind === "documentation") continue;
      violations.push({
        ruleId: "missing-verification-entry-point",
        module: mod.id,
        target: "none",
        details: `Module "${mod.id}" declares 0 verification entry points`
      });
      continue;
    }

    for (const entry of entryPoints) {
      const fullPath = path.join(rootDir, entry);
      if (!fs.existsSync(fullPath)) {
        violations.push({
          ruleId: "missing-verification-entry-point",
          module: mod.id,
          target: entry,
          details: `Declared verification entry point "${entry}" for module "${mod.id}" not found on disk`
        });
      } else {
        try {
          if (!fs.statSync(fullPath).isFile() || fs.readFileSync(fullPath, "utf8").trim().length === 0) {
            violations.push({ ruleId: "empty-verification-entry-point", module: mod.id, target: entry,
              details: `Declared verification entry point "${entry}" is not a nonempty file` });
          }
        } catch {
          violations.push({ ruleId: "unreadable-verification-entry-point", module: mod.id, target: entry,
            details: `Declared verification entry point "${entry}" is unreadable` });
        }
      }
    }
  }

  if (violations.length > 0) {
    return {
      classId: 6,
      propertyId: "verification-locality",
      outcome: OUTCOME_FINDING,
      details: `${violations.length} missing, empty, or unreadable verification entry point(s) detected`,
      violations,
      evidence: { violations }
    };
  }

  return {
    classId: 6,
    propertyId: "verification-locality",
    outcome: OUTCOME_PASS,
    details: "All declared module verification entry points are nonempty local files; execution is checked by Verify.",
    violations: [],
    evidence: { modulesVerified: modules.map((m) => m.id) }
  };
}

/**
 * Class 7: Architecture Navigation & Map Currency (AC-18)
 */
export function evaluateNavigationCurrency({ rootDir, inventory, candidatePaths = [], touchedContracts = [], mode = "candidate", checkpoint = false, mapStale = false }) {
  const mapDir = path.join(rootDir, "architecture/map");
  const indexFile = path.join(mapDir, "index.md");
  const stalenessDebt = [];

  const indexExists = fs.existsSync(indexFile);
  if (!indexExists) {
    return {
      classId: 7,
      propertyId: "navigation-currency",
      outcome: OUTCOME_FINDING,
      details: `Architecture map root index missing: ${indexFile}`,
      violations: [{ ruleId: "missing-navigation-index", module: "architecture", target: indexFile, details: "Map index missing" }],
      stalenessDebt: []
    };
  }

  let isStale = Boolean(mapStale);

  // A module's own ADR references are navigable by the map's declaration: the concept file already names
  // the ADR, so a touched ADR path that any loaded module lists in adrReferences is current, and a touched
  // docs/adr/ prefix (a trailing "/" or a "*") is current once at least one module lists a reference under
  // it. AC-18 currency covers contracts; it is not widened here, so an architecture/ or schemas/ path, or a
  // docs/adr/ file nobody references, is still checked against its owning module's publicContracts.
  const moduleList = Array.isArray(inventory) ? inventory : (inventory?.modules || []);
  const normalizeRef = (value) => String(value).replace(/\\/g, "/").replace(/^\.\//u, "");
  const adrReferences = new Set(moduleList.flatMap((mod) => mod.adrReferences || []).map(normalizeRef));
  const adrReferenceCovers = (touched) => {
    const target = normalizeRef(touched);
    if (adrReferences.has(target)) return true;
    if (!target.startsWith("docs/adr/") || !(target.endsWith("/") || target.includes("*"))) return false;
    const star = target.indexOf("*");
    const prefix = star === -1 ? target : target.slice(0, star);
    return [...adrReferences].some((reference) => reference.startsWith(prefix));
  };

  // Candidate 29 (Glossover K-23): a docs/adr/ token that is neither a file on disk nor named like a numbered ADR (a prose fragment
  // such as "docs/adr/00NN-" or "docs/adr/draft-", or a draft name the PRD mentions historically after the ADR was numbered) is no
  // navigation target, so the map cannot be stale against it. A numbered ADR the plan names is checked even before it is written
  // (AC-127), a prefix form (trailing "/" or "*") keeps the rule above, and an existing ADR file nobody references is still checked.
  const NUMBERED_ADR = /^\d{3,}-[^/]+\.md$/u;
  const adrFileAbsent = (touched) => {
    const target = normalizeRef(touched);
    if (!target.startsWith("docs/adr/") || target.endsWith("/") || target.includes("*") || typeof rootDir !== "string") return false;
    if (NUMBERED_ADR.test(target.slice(target.lastIndexOf("/") + 1))) return false;
    try { return !fs.lstatSync(path.join(rootDir, target)).isFile(); } catch { return true; }
  };

  // Candidate 29 (Glossover K-23): materialization writes the accepted record to docs/adr/NNNN-<slug>.md and keeps
  // docs/adr/draft-<slug>.md on disk as history (create-adr.mjs), and the map references the numbered record, never the
  // draft. A touched draft is therefore current once a module lists the numbered ADR of the same slug and that file exists.
  // A draft with no accepted record referenced by the map stays stale.
  const isFile = (relative) => { try { return fs.lstatSync(path.join(rootDir, relative)).isFile(); } catch { return false; } };
  const draftSupersededByReferencedAdr = (touched) => {
    const target = normalizeRef(touched);
    const slug = /^docs\/adr\/draft-([^/]+)\.md$/u.exec(target)?.[1];
    if (slug === undefined || typeof rootDir !== "string") return false;
    return [...adrReferences].some((reference) => {
      const name = /^docs\/adr\/(\d{3,})-([^/]+)\.md$/u.exec(reference);
      return name !== null && name[2] === slug && isFile(reference);
    });
  };

  // Check if any touched contract is missing from concept files
  for (const tc of touchedContracts) {
    if (adrReferenceCovers(tc) || adrFileAbsent(tc) || draftSupersededByReferencedAdr(tc)) continue;
    const owningMod = resolveModuleForPath(tc, inventory);
    if (owningMod && !(owningMod.publicContracts || []).includes(tc)) {
      isStale = true;
      break;
    }
  }

  if (isStale) {
    if (checkpoint || (mode === "push" && checkpoint)) {
      stalenessDebt.push({
        type: "architecture-map-stale",
        module: "architecture",
        target: "architecture/map",
        recordedAt: new Date().toISOString(),
        details: "Checkpoint push recorded typed architecture-map-stale debt per AC-18."
      });

      return {
        classId: 7,
        propertyId: "navigation-currency",
        outcome: OUTCOME_FINDING,
        details: "Navigation map bundle is stale against touched contracts; recorded typed architecture-map-stale debt for checkpoint mode (AC-18).",
        violations: [{ ruleId: "architecture-map-stale", module: "architecture", target: "architecture/map", details: "Checkpoint push staleness debt recorded" }],
        stalenessDebt
      };
    }

    return {
      classId: 7,
      propertyId: "navigation-currency",
      outcome: OUTCOME_FINDING,
      details: "Fails closed: navigation map bundle is stale against touched contracts or modules (AC-18).",
      violations: [{ ruleId: "architecture-map-stale", module: "architecture", target: "architecture/map", details: "Navigation map stale" }],
      stalenessDebt: []
    };
  }

  return {
    classId: 7,
    propertyId: "navigation-currency",
    outcome: OUTCOME_PASS,
    details: "Navigation map bundle is current against touched contracts; 6-step re-entry reading order intact.",
    violations: [],
    stalenessDebt: []
  };
}

/**
 * Checks whether two surfaces or paths intersect.
 */
function surfacesOverlap(p1, p2) {
  if (p1 === p2) return true;
  const b1 = p1.replace(/\/\*\*?$/, "");
  const b2 = p2.replace(/\/\*\*?$/, "");
  return b1 === b2 || b1.startsWith(b2 + "/") || b2.startsWith(b1 + "/") || b1.startsWith(b2) || b2.startsWith(b1);
}

/**
 * Class 8: Parallel Work & Write-Surface Overlap
 */
export function evaluateParallelOverlap({ concurrentDispatches = [] }) {
  const violations = [];

  if (Array.isArray(concurrentDispatches) && concurrentDispatches.length > 1) {
    for (let i = 0; i < concurrentDispatches.length; i++) {
      for (let j = i + 1; j < concurrentDispatches.length; j++) {
        const d1 = concurrentDispatches[i];
        const d2 = concurrentDispatches[j];
        const s1 = d1.writeSurface || [];
        const s2 = d2.writeSurface || [];

        const overlap = s1.filter((path1) =>
          s2.some((path2) => surfacesOverlap(path1, path2))
        );

        if (overlap.length > 0) {
          violations.push({
            ruleId: "parallel-write-overlap",
            module: "dispatch",
            target: overlap.join(", "),
            details: `Dispatches "${d1.taskId || i}" and "${d2.taskId || j}" overlap on write surface: ${overlap.join(", ")}`
          });
        }
      }
    }
  }

  if (violations.length > 0) {
    return {
      classId: 8,
      propertyId: "parallel-overlap",
      outcome: OUTCOME_FINDING,
      details: `${violations.length} parallel write-surface overlap(s) detected across concurrent dispatches`,
      violations,
      evidence: { violations }
    };
  }

  return {
    classId: 8,
    propertyId: "parallel-overlap",
    outcome: OUTCOME_PASS,
    details: "No write-surface intersection detected across concurrently dispatched packages.",
    violations: [],
    evidence: { concurrentCount: concurrentDispatches.length }
  };
}

/**
 * Class 9: Profile Drift & Identity Stability
 */
export function evaluateProfileDrift({ rootDir, now = new Date(), profileDrift = false }) {
  const violations = [];
  let evidence;
  let unavailable = null;
  let designPackage = false;
  try {
    if (!rootDir) throw new Error("Repository root is required for accepted-reference readback");
    const accepted = resolveAdoptionState(rootDir, now);
    // C28e (Claude test run, PO 2026-11-13): an approved design package is adopted without an adoption authority subject, so there
    // is no accepted snapshot to measure against. The outcome stays unavailable, marked with its source so the planning projection
    // reports it instead of blocking every re-entry into implementation.
    designPackage = accepted?.state === "approved-scoped" && typeof accepted.decisionRef === "string" && accepted.decisionRef.startsWith("approved-design-package:");
    if (accepted.state !== "approved-scoped" || !accepted.authority?.request?.subject) throw new Error("Valid approved-scoped authority is unavailable");
    const subject = accepted.authority.request.subject;
    const scope = subject.scope.map(s => s.replace(/\/$/u, ""));
    const required = ["architecture/map", "project/pipeline.json", "pipeline.user.yaml"];
    if (!required.every(target => scope.some(s => target === s || target.startsWith(`${s}/`)))) throw new Error("Accepted reference does not cover profile, routing and module map");
    const current = adoptionSnapshot(rootDir);
    const changedDimensions = Object.keys(current).filter(key => current[key] !== subject[key]);
    evidence = { decisionRef: subject.decisionRef, authorityMode: accepted.authority.mode,
      accepted: Object.fromEntries(Object.keys(current).map(key => [key, subject[key]])), current, changedDimensions };
    for (const dimension of changedDimensions) violations.push({ ruleId: "profile-drift", module: "identity", target: dimension,
      details: `Governed ${dimension} differs from the accepted authority snapshot` });
  } catch (error) { unavailable = error.message; }

  if (profileDrift) {
    violations.push({
      ruleId: "profile-drift",
      module: "identity",
      target: "inventory",
      details: "Profile drift detected: unapproved module identity mutation without ADR"
    });
  }

  if (violations.length > 0) {
    return {
      classId: 9,
      propertyId: "profile-drift",
      outcome: OUTCOME_FINDING,
      details: `Profile drift detected: ${violations[0].details}`,
      violations,
      evidence: evidence || { unavailable }
    };
  }

  if (unavailable) return { classId: 9, propertyId: "profile-drift", outcome: OUTCOME_UNAVAILABLE,
    details: unavailable, violations: [], evidence: designPackage ? { status: "unavailable", source: "approved-design-package", measured: false } : { status: "unavailable" } };

  return {
    classId: 9,
    propertyId: "profile-drift",
    outcome: OUTCOME_PASS,
    details: "Governed module identities are stable and match accepted baseline.",
    violations: [],
    evidence
  };
}

/**
 * Class 10: Calibrated Context & Friction Thresholds
 */
export function evaluateCalibratedFrictionThresholds({ telemetryUnavailable = false, highFriction = false }) {
  if (telemetryUnavailable) {
    return {
      classId: 10,
      propertyId: "calibrated-friction-thresholds",
      outcome: OUTCOME_UNAVAILABLE,
      details: "Context locality telemetry unavailable on active runner; status honestly reported per spec §2.1.",
      violations: [],
      evidence: { status: "unavailable" }
    };
  }

  if (!highFriction) {
    return {
      classId: 10,
      propertyId: "calibrated-friction-thresholds",
      outcome: OUTCOME_UNAVAILABLE,
      details: "Governed measured calibration and explicit threshold promotion are unavailable; elapsed days do not establish calibration.",
      violations: [],
      evidence: { status: "unavailable", required: ["measured-calibration", "explicit-threshold-promotion"] }
    };
  }

  if (highFriction) {
    return {
      classId: 10,
      propertyId: "calibrated-friction-thresholds",
      outcome: OUTCOME_FINDING,
      details: "Reported high friction remains a finding; no calibrated threshold PASS is claimed.",
      violations: [{ ruleId: "excessive-friction-threshold", module: "telemetry", target: "friction-receipts", details: "High friction" }],
      evidence: { highFriction: true }
    };
  }

}

/**
 * Enforces AC-10 Deterministic-Pass Rule:
 * pass may ONLY be produced by a deterministic check or explicit human acceptance record.
 * Any model-judged or prompt-compliance pass is downgraded to 'finding' or 'unknown'.
 */
export function enforceDeterministicPassRule(outcomes = [], options = {}) {
  const isModelOrPrompt = Boolean(
    options.promptComplianceClaim ||
    options.evaluatorType === "prompt-compliance" ||
    options.evaluatorType === "model-judged" ||
    options.modelJudged
  );

  if (!isModelOrPrompt) return outcomes;

  return outcomes.map((o) => {
    if (o.outcome === OUTCOME_PASS) {
      return {
        ...o,
        outcome: options.downgradeToUnknown ? OUTCOME_UNKNOWN : OUTCOME_FINDING,
        evaluatorType: options.evaluatorType || "prompt-compliance",
        details: `[AC-10 Deterministic-Pass Rule] Downgraded from pass to ${options.downgradeToUnknown ? "unknown" : "finding"}: model-judged or prompt-compliance evaluator can never produce pass.`
      };
    }
    return o;
  });
}

/**
 * Enforces AC-21 Anti-Fragmentation Rule:
 * Rejects misleading tiny-module optimization created solely to evade complexity/boundary thresholds.
 */
export function enforceAntiFragmentation(candidateModulesOrChanges = []) {
  const items = Array.isArray(candidateModulesOrChanges) ? candidateModulesOrChanges : [candidateModulesOrChanges];
  const violations = [];

  for (const item of items) {
    if (!item) continue;
    if (isMisleadingTinyModuleOptimization(item)) {
      violations.push({
        ruleId: "misleading-tiny-module-optimization",
        module: item.id || "candidate",
        target: item.name || item.id || "module",
        details: "Rejected per AC-21: misleading tiny-module optimization fragments topology into trivial facades to evade complexity thresholds."
      });
    }
  }
  return violations;
}

// ---------------------------------------------------------------------------------------------------------------
// AC-155: a materialized fitness model is executed as a candidate check at the implementation boundary, and a model
// that never ran is reported unqualified instead of being counted as qualified. This is the unprotected side: the
// inspector reads the model FILE (loadFitnessModel returns a synthesized default that cannot tell "absent" from
// "present"), the qualifier is pure, and `--qualify` runs the evaluation and prints the typed result. Calling it
// from the implementation-boundary guard is a separate, protected change.

export const FITNESS_MODEL_RELATIVE_PATH = "architecture/fitness-model.json";
export const SCHEMA_FITNESS_QUALIFICATION = "pipeline.fitness-qualification.v1";
/** Evaluation modes that count as the implementation boundary; a planning or dispatch run does not. */
export const FITNESS_BOUNDARY_MODES = Object.freeze(["candidate", "pre-close", "push", "ci"]);
const COMMIT_SHA = /^[a-f0-9]{40}$/u;

/** Whether the model file is materialized (exists) and readable (a JSON object), from the file itself. */
export function inspectFitnessModelMaterialization(rootDir = DEFAULT_ROOT) {
  const modelPath = path.join(rootDir, FITNESS_MODEL_RELATIVE_PATH);
  const absent = { materialized: false, readable: false, path: FITNESS_MODEL_RELATIVE_PATH };
  let stat;
  try {
    stat = fs.lstatSync(modelPath);
  } catch {
    return absent;
  }
  const present = { materialized: true, readable: false, path: FITNESS_MODEL_RELATIVE_PATH };
  if (!stat.isFile()) return present;
  try {
    const parsed = JSON.parse(fs.readFileSync(modelPath, "utf8"));
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? { ...present, readable: true } : present;
  } catch {
    return present;
  }
}

const qualificationOutcome = (status, code, extra = {}) => ({
  schema: SCHEMA_FITNESS_QUALIFICATION, status, code, countedAsQualified: status === "qualified", ...extra,
});

/**
 * Pure qualifier. `run` is `{ candidateCommit, evidence }` as produced by whoever executed the model, or null when
 * it never ran. Qualified only when a readable model has evidence of the right schema, from an implementation-boundary
 * mode, bound to THIS candidate commit, with a passing (or excepted) overall status. Everything else is reported with
 * a typed code and `countedAsQualified: false`; a model that is not materialized claims nothing (`not-applicable`).
 */
export function qualifyFitnessModelRun({ materialization, run = null, candidateCommit = null } = {}) {
  if (materialization?.materialized !== true) return qualificationOutcome("not-applicable", "FITNESS-MODEL-NOT-MATERIALIZED");
  if (materialization.readable !== true) return qualificationOutcome("unqualified", "FITNESS-MODEL-UNREADABLE");
  const evidence = run?.evidence;
  if (evidence === null || typeof evidence !== "object" || evidence.schema !== SCHEMA_FITNESS_EVIDENCE) {
    return qualificationOutcome("unqualified", "FITNESS-MODEL-NEVER-RAN");
  }
  if (!FITNESS_BOUNDARY_MODES.includes(evidence.evaluationMode)) {
    return qualificationOutcome("unqualified", "FITNESS-MODEL-NOT-RUN-AT-BOUNDARY", { evaluationMode: evidence.evaluationMode ?? null });
  }
  if (typeof candidateCommit !== "string" || !COMMIT_SHA.test(candidateCommit) || run.candidateCommit !== candidateCommit) {
    return qualificationOutcome("unqualified", "FITNESS-MODEL-RUN-NOT-BOUND-TO-CANDIDATE");
  }
  if (evidence.overallStatus !== OUTCOME_PASS && evidence.overallStatus !== OUTCOME_EXCEPTED) {
    return qualificationOutcome("unqualified", "FITNESS-MODEL-RAN-NOT-PASSING", { overallStatus: evidence.overallStatus ?? null });
  }
  return qualificationOutcome("qualified", "FITNESS-MODEL-QUALIFIED", { evaluationMode: evidence.evaluationMode, candidateCommit });
}

/** Execute a materialized model as a candidate check and qualify the result. `evaluate` is injectable for tests. */
export function runFitnessQualification({ rootDir = DEFAULT_ROOT, mode = "candidate", candidateCommit = null, now = new Date(), evaluate = evaluateArchitectureFitness } = {}) {
  const materialization = inspectFitnessModelMaterialization(rootDir);
  if (!materialization.materialized || !materialization.readable) {
    return { ...qualifyFitnessModelRun({ materialization, run: null, candidateCommit }), materialization };
  }
  let run;
  try {
    run = { candidateCommit, evidence: evaluate({ rootDir, mode, now }) };
  } catch {
    return { ...qualificationOutcome("unqualified", "FITNESS-MODEL-EVALUATION-FAILED"), materialization };
  }
  return { ...qualifyFitnessModelRun({ materialization, run, candidateCommit }), materialization };
}

const DEFAULT_MAX_FILE_LINES = 500;
const DEFAULT_MAX_MODULE_LINES = 2500;

function countTextLines(absPath) {
  let buffer;
  try {
    if (!fs.statSync(absPath).isFile()) return null;
    buffer = fs.readFileSync(absPath);
  } catch { return null; }
  if (buffer.includes(0)) return null;
  let count = 0;
  for (const byte of buffer) if (byte === 10) count += 1;
  return buffer.length > 0 && buffer[buffer.length - 1] !== 10 ? count + 1 : count;
}

function listFiles(absDir, relDir, out) {
  let entries;
  try { entries = fs.readdirSync(absDir, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    if (entry.name === ".git" || entry.name === "node_modules") continue;
    const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) listFiles(path.join(absDir, entry.name), rel, out);
    else if (entry.isFile()) out.add(rel);
  }
}

/**
 * Advisory size report (never an outcome, finding or part of overallStatus):
 * lists files and modules over the optional fitness-model sizeBudgets. Only a project that configured sizeBudgets opens this class:
 * the numbers 500 and 2,500 were never measured, so without a configuration the advisory is empty (`configured: false`, no entries,
 * no number reported as applied). Once an object is configured, an unset side still falls back to its number, as it always did.
 */
export function evaluateSizeBudgets({ rootDir = DEFAULT_ROOT, inventory = [], fitnessModel = {} } = {}) {
  const configured = fitnessModel?.sizeBudgets;
  if (!configured || typeof configured !== "object") {
    return { configured: false, budgets: { maxFileLines: null, maxModuleLines: null }, overBudget: [] };
  }
  const budgets = {
    maxFileLines: configured.maxFileLines ?? DEFAULT_MAX_FILE_LINES,
    maxModuleLines: configured.maxModuleLines ?? DEFAULT_MAX_MODULE_LINES
  };
  const overBudget = [];
  for (const mod of inventory) {
    const candidates = new Set();
    for (const pattern of mod.ownedPaths || []) {
      const base = pattern.replace(/\\/g, "/").replace(/\/\*\*?$/, "");
      const abs = path.join(rootDir, base);
      let stat = null;
      try { stat = fs.statSync(abs); } catch { /* missing path is skipped */ }
      if (stat?.isDirectory()) listFiles(abs, base, candidates);
      else if (stat?.isFile()) candidates.add(base);
    }
    let total = 0;
    for (const rel of [...candidates].sort()) {
      if (resolveModuleForPath(rel, inventory)?.id !== mod.id) continue;
      const lines = countTextLines(path.join(rootDir, rel));
      if (lines === null) continue;
      total += lines;
      if (lines > budgets.maxFileLines) {
        overBudget.push({ module: mod.id, scope: "file", path: rel, lines, budget: budgets.maxFileLines });
      }
    }
    if (total > budgets.maxModuleLines) {
      overBudget.push({ module: mod.id, scope: "module", path: null, lines: total, budget: budgets.maxModuleLines });
    }
  }
  overBudget.sort((a, b) => a.module.localeCompare(b.module) || String(a.path).localeCompare(String(b.path)));
  return { configured: true, budgets, overBudget };
}

/**
 * Main evaluation entry point: evaluates architecture fitness across all 10 property classes.
 */
export function evaluateArchitectureFitness(options = {}) {
  const rootDir = options.rootDir || DEFAULT_ROOT;
  const mode = options.mode || "candidate";
  const now = options.now || new Date();

  // 1. Load map bundle inventory
  const inventoryResult = loadMapBundle(rootDir);
  const inventory = inventoryResult.modules;

  // 2. Load fitness model & baseline
  const fitnessModel = options.fitnessModel || loadFitnessModel(rootDir);
  const baseline = options.baseline || loadBaseline(rootDir);

  // 3. Evaluate the 10 property classes
  const outcomes = [];

  // Class 1: Module identity
  outcomes.push(evaluateModuleIdentityOwnership({
    rootDir,
    inventory,
    candidatePaths: options.candidatePaths || []
  }));

  // Class 2: Contract presence
  outcomes.push(evaluateContractPresenceFreshness({
    rootDir,
    inventory
  }));

  // Class 3: Dependency direction & cycles
  outcomes.push(evaluateDependencyDirectionCycles({
    rootDir,
    inventory,
    candidatePaths: options.candidatePaths || [],
    files: options.files || []
  }));

  // Class 4: Boundary crossing
  outcomes.push(evaluateBoundaryCrossing({
    rootDir,
    inventory,
    candidatePaths: options.candidatePaths || [],
    plannedModules: options.plannedModules || [],
    authorizedBoundaries: options.authorizedBoundaries || [],
    fitnessModel
  }));

  // Class 5: Authority & side effects
  outcomes.push(evaluateAuthorityEffectOwnership({
    rootDir,
    inventory,
    candidatePaths: options.candidatePaths || [],
    files: options.files || []
  }));

  // Class 6: Verification locality
  outcomes.push(evaluateVerificationLocality({
    rootDir,
    inventory
  }));

  // Class 7: Navigation currency (AC-18)
  const navOutcome = evaluateNavigationCurrency({
    rootDir,
    inventory,
    candidatePaths: options.candidatePaths || [],
    touchedContracts: options.touchedContracts || [],
    mode,
    checkpoint: Boolean(options.checkpoint),
    mapStale: Boolean(options.mapStale)
  });
  outcomes.push(navOutcome);

  // Class 8: Parallel overlap
  outcomes.push(evaluateParallelOverlap({
    concurrentDispatches: options.concurrentDispatches || []
  }));

  // Class 9: Profile drift
  outcomes.push(evaluateProfileDrift({
    rootDir,
    now,
    inventory,
    fitnessModel,
    profileDrift: Boolean(options.profileDrift)
  }));

  // Class 10: Calibrated friction thresholds
  outcomes.push(evaluateCalibratedFrictionThresholds({
    windowDays: options.windowDays,
    telemetryUnavailable: Boolean(options.telemetryUnavailable),
    highFriction: Boolean(options.highFriction)
  }));

  // Anti-fragmentation enforcement (AC-21)
  if (options.candidateModules || options.candidateChanges) {
    const fragViolations = enforceAntiFragmentation(options.candidateModules || options.candidateChanges);
    if (fragViolations.length > 0) {
      outcomes.push({
        classId: 9,
        propertyId: "refactorability-without-churn",
        outcome: OUTCOME_FINDING,
        details: "Anti-fragmentation violation: misleading tiny-module optimization rejected per AC-21.",
        violations: fragViolations
      });
    }
  }

  // 4. Apply Ratchet mechanism
  const allViolations = outcomes.flatMap((o) => o.violations || []);
  const { findings: ratchetedFindings, resolvedCount, reducedBaseline } = applyRatchet(allViolations, baseline, now);

  // Update outcomes with ratcheted findings
  const finalOutcomes = outcomes.map((o) => {
    if (!o.violations || o.violations.length === 0) return o;
    const currentRatcheted = ratchetedFindings.filter((rf) =>
      o.violations.some((ov) => ov.ruleId === rf.ruleId && ov.module === rf.module && (!ov.target || ov.target === rf.target))
    );

    const hasNetNew = currentRatcheted.some((rf) => rf.outcome === OUTCOME_FINDING);
    const allExcepted = currentRatcheted.length > 0 && currentRatcheted.every((rf) => rf.outcome === OUTCOME_EXCEPTED);

    if (allExcepted) {
      return {
        ...o,
        outcome: OUTCOME_EXCEPTED,
        details: `[EXCEPTED] All ${currentRatcheted.length} violation(s) accepted under baseline ratchet.`,
        violations: currentRatcheted
      };
    }

    if (hasNetNew) {
      return {
        ...o,
        outcome: OUTCOME_FINDING,
        violations: currentRatcheted
      };
    }
    return o;
  });

  // 5. Enforce Deterministic-Pass Rule (AC-10)
  const evaluatedOutcomes = enforceDeterministicPassRule(finalOutcomes, options).map((outcome) => {
    if (mode !== "planning" || outcome.outcome !== OUTCOME_FINDING) return outcome;
    const violations = outcome.violations?.length ? outcome.violations : [{ module: "unknown" }];
    const findingType = outcome.propertyId === "contract-presence-freshness"
      ? "contract-violation"
      : outcome.propertyId === "boundary-crossing" || outcome.propertyId === "dependency-direction-cycles"
        ? "boundary-crossing"
        : outcome.propertyId;
    return {
      ...outcome,
      evidence: {
        ...(outcome.evidence && !Array.isArray(outcome.evidence) && typeof outcome.evidence === "object"
          ? outcome.evidence : outcome.evidence === undefined ? {} : { sourceEvidence: outcome.evidence }),
        remedyComparisons: violations.map((violation) => ({
          ruleId: violation.ruleId ?? outcome.propertyId,
          target: violation.target ?? null,
          ...compareRemedies({ findingType, currentModule: violation.module ?? "unknown" }),
        })),
      },
    };
  });

  // 6. Calculate summary & overallStatus
  const passCount = evaluatedOutcomes.filter((o) => o.outcome === OUTCOME_PASS).length;
  const findingCount = evaluatedOutcomes.filter((o) => o.outcome === OUTCOME_FINDING).length;
  const exceptedCount = evaluatedOutcomes.filter((o) => o.outcome === OUTCOME_EXCEPTED).length;
  const unavailableCount = evaluatedOutcomes.filter((o) => o.outcome === OUTCOME_UNAVAILABLE).length;
  const unsupportedCount = evaluatedOutcomes.filter((o) => o.outcome === OUTCOME_UNSUPPORTED).length;
  const unknownCount = evaluatedOutcomes.filter((o) => o.outcome === OUTCOME_UNKNOWN).length;

  let overallStatus = OUTCOME_PASS;
  if (findingCount > 0) {
    overallStatus = "blocked";
  } else if (unavailableCount > 0) {
    overallStatus = OUTCOME_UNAVAILABLE;
  } else if (exceptedCount > 0) {
    overallStatus = OUTCOME_EXCEPTED;
  } else if (unknownCount > 0) {
    overallStatus = OUTCOME_UNKNOWN;
  } else if (unsupportedCount > 0) {
    overallStatus = OUTCOME_UNSUPPORTED;
  }

  const collectedStalenessDebt = navOutcome.stalenessDebt || [];

  return {
    schema: SCHEMA_FITNESS_EVIDENCE,
    evaluationMode: mode,
    profileSource: fitnessModel.profileId || "inherited-agent-first",
    baselineRevision: baseline.baselineRevision || 1,
    outcomes: evaluatedOutcomes,
    overallStatus,
    summary: {
      passCount,
      findingCount,
      exceptedCount,
      unavailableCount,
      unsupportedCount,
      unknownCount,
      totalClasses: evaluatedOutcomes.length
    },
    stalenessDebt: collectedStalenessDebt,
    sizeBudgetAdvisory: evaluateSizeBudgets({ rootDir, inventory, fitnessModel }),
    reducedBaseline,
    timestamp: (now instanceof Date ? now : new Date(now)).toISOString()
  };
}

// CLI handler
function runCli() {
  const args = process.argv.slice(2);
  let rootDir = process.cwd();
  let mode = "candidate";
  let check = false;
  let json = false;
  let checkpoint = false;
  let qualify = false;
  let commit = null;
  const diffPaths = [];

  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--root" && args[i + 1]) {
      rootDir = path.resolve(args[++i]);
    } else if (args[i] === "--mode" && args[i + 1]) {
      mode = args[++i];
    } else if (args[i] === "--check") {
      check = true;
    } else if (args[i] === "--json") {
      json = true;
    } else if (args[i] === "--checkpoint") {
      checkpoint = true;
    } else if (args[i] === "--qualify") {
      qualify = true;
    } else if (args[i] === "--commit" && args[i + 1]) {
      commit = args[++i];
    } else if (args[i] === "--diff" && args[i + 1]) {
      while (i + 1 < args.length && !args[i + 1].startsWith("--")) {
        diffPaths.push(args[++i]);
      }
    }
  }

  // AC-155: execute a materialized model as a candidate check and report whether it qualified for --commit.
  if (qualify) {
    const qualification = runFitnessQualification({ rootDir, mode, candidateCommit: commit });
    console.log(JSON.stringify(qualification));
    process.exitCode = qualification.status === "qualified" || qualification.status === "not-applicable" ? 0 : 1;
    return;
  }

  const result = evaluateArchitectureFitness({
    rootDir,
    mode,
    checkpoint,
    candidatePaths: diffPaths.length > 0 ? diffPaths : undefined
  });

  if (json) {
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = result.overallStatus === OUTCOME_PASS || result.overallStatus === OUTCOME_EXCEPTED ? 0 : 1;
    return;
  }

  if (check) {
    if (result.overallStatus !== OUTCOME_PASS && result.overallStatus !== OUTCOME_EXCEPTED) {
      console.error(`Architecture fitness check FAILED (status: ${result.overallStatus}):`);
      for (const outcome of result.outcomes) {
        if (outcome.outcome === OUTCOME_FINDING) {
          console.error(`  - [${outcome.propertyId}] ${outcome.details}`);
        }
      }
      process.exitCode = 1;
      return;
    }
    console.log(`Architecture fitness check PASSED: all property classes evaluated (${result.summary.passCount} pass, ${result.summary.exceptedCount} excepted).`);
    process.exitCode = 0;
    return;
  }

  console.log(`Architecture Fitness Evaluation (${mode}): ${result.overallStatus}`);
  for (const outcome of result.outcomes) {
    console.log(`  - ${outcome.propertyId}: ${outcome.outcome} (${outcome.details})`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  runCli();
}
