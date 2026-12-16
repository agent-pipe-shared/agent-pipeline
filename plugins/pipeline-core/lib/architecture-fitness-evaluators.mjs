// SPDX-License-Identifier: SUL-1.0
/**
 * Architecture fitness, part 1 of 2: the outcome constants, the model and baseline store, the ratchet and the evaluators of property
 * classes 1 to 7 (module identity to navigation currency), moved here byte-identically from scripts/architecture-fitness.mjs (candidate 33, layering slice C33-L3AR3) so that lib files no longer import the script; the script imports from the two parts, re-exports every name it exported before and keeps the CLI.
 * Part 2 is architecture-fitness-core.mjs, which imports this file (no cycle).
 */
import fs from "node:fs";
import path from "node:path";
import { pathMatchesPattern, resolveModuleForPath } from "./architecture-module-inventory.mjs";
import { isAuthorityCarryExtensionPath, isRecordOnlyPath } from "./record-only-paths.mjs";
import { DEFAULT_ROOT, SCHEMA_ARCHITECTURE_BASELINE } from "./architecture-fitness-baseline.mjs";
import { DESIGN_REVIEW_RECEIPT_MAX_BYTES, DESIGN_REVIEW_RECEIPT_SCHEMA } from "./design-review-receipt.mjs";

export const SCHEMA_FITNESS_EVIDENCE = "pipeline.fitness-evidence.v1";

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

// C73 G6 AG8: the Pipeline's own configuration files (the user and manifest settings at the root, the calibration and policy files directly under project/) are
// no product source, so a project that declares no module for them gets no unowned finding. Only these names: product source under project/ is still reported.
const PIPELINE_CONFIG_PATH = /^(?:pipeline(?:\.user)?\.ya?ml|project\/[^/]+\.(?:json|ya?ml))$/u;

// C87-W4 / C91-5b: Pipeline-generated metadata, audit, evidence, telemetry, governance, .claude/.codex/.agent-pipeline, and root VCS/scanner ignore dotfiles belong to no product module.
const PIPELINE_METADATA_PATH = /^(?:audit-bundles\/|evidence\/|telemetry\/|backlog\/|architecture\/|docs\/contracts\/|\.(?:claude|codex|agent-pipeline)\/|specs\/[^/]+\/evidence\/|\.(?:gitignore|gitattributes|gitleaksignore)$)/u;

// C75 O1 T-AG8 (PO tile): a specs/ file a Pipeline writer produces is Pipeline-owned in class 1. Derived from the writers, not a glob: the record-only set already holds lifecycle.json,
// result.md and everything under evidence/; the other non-prose files Pipeline writers produce there are the Critic review unit, slice-queue, and release-lifecycle. A hand-written spec file (plan.json has no Pipeline writer) stays counted.
const PIPELINE_WRITTEN_SPECS_PATH = /^specs\/[^/]+\/(?:design\/critic-review-unit|(?:slice-queue|release-lifecycle))\.json$/u;

// C75 N2 T-AG8: the design review receipts scripts/design-review-receipt.mjs writes (flag wx) go to a --out path the caller names, so no fixed name exists to derive; the writer's own schema stamp
// decides, read from the file (at most the receipt's size bound). A .json under specs/<feature>/ with another schema, an unreadable or oversized one stays counted. lifecycle.json is already a
// record-only path; specs/<feature>/threat-model.json has no Pipeline writer (po-human-approval.mjs only reads it) and stays counted.
const SPECS_JSON_PATH = /^specs\/[^/]+\/(?:[^/]+\/)*[^/]+\.json$/u;
function isDesignReviewReceiptFile(rootDir, p) {
  if (!SPECS_JSON_PATH.test(p)) return false;
  try {
    const full = path.join(rootDir, p);
    const stat = fs.lstatSync(full);
    if (!stat.isFile() || stat.size > DESIGN_REVIEW_RECEIPT_MAX_BYTES) return false;
    return JSON.parse(fs.readFileSync(full, "utf8"))?.schema === DESIGN_REVIEW_RECEIPT_SCHEMA;
  } catch { return false; }
}

/**
 * Class 1: Module Identity & Ownership
 */
export function evaluateModuleIdentityOwnership({ rootDir, inventory, candidatePaths = [] }) {
  const violations = [];
  const checked = [];

  for (const p of candidatePaths) {
    const norm = String(p).replace(/\\/g, "/").replace(/^\.\//u, "");
    if (norm.startsWith("scratch/") || norm.startsWith(".git/") || norm.endsWith(".md") || PIPELINE_CONFIG_PATH.test(norm) || PIPELINE_METADATA_PATH.test(norm)) continue;
    // Candidate 30e (first Antigravity greenfield report, class 1 `finding` on Pipeline metadata): the Pipeline's own records (evidence, lifecycle
    // and result files, the pipeline state files, audit bundles) are no module's source; they are never a governed-module path.
    if (isRecordOnlyPath(norm) || isAuthorityCarryExtensionPath(norm) || PIPELINE_WRITTEN_SPECS_PATH.test(norm) || isDesignReviewReceiptFile(rootDir, norm)) continue;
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

/** Whether at least one file in the folder of a last-segment wildcard pattern is accepted by the shared matcher. */
function wildcardContractMatches(rootDir, pattern) {
  const cut = pattern.lastIndexOf("/");
  const dir = cut < 0 ? "" : pattern.slice(0, cut);
  try {
    return fs.readdirSync(path.join(rootDir, dir), { withFileTypes: true })
      .some((entry) => entry.isFile() && pathMatchesPattern(dir === "" ? entry.name : `${dir}/${entry.name}`, pattern));
  } catch { return false; }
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
      // C69 I1 (AC-239): a wildcard in the last path segment (`lib/critic-*`) is a glob over its folder: present when at least one file matches.
      const isWildcard = !contract.endsWith("/**") && !contract.endsWith("/*") && contract.slice(contract.lastIndexOf("/") + 1).includes("*");
      const isGlob = isWildcard || contract.endsWith("/**") || contract.endsWith("/*");
      if (contract.endsWith("/**")) {
        targetPath = contract.slice(0, -3);
      } else if (contract.endsWith("/*")) {
        targetPath = contract.slice(0, -2);
      }
      const fullPath = path.join(rootDir, targetPath);
      if (isWildcard ? !wildcardContractMatches(rootDir, contract) : !fs.existsSync(fullPath)) {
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

const CLASS3_SCRIPT_EXTS = new Set([".js", ".mjs", ".cjs", ".jsx", ".ts", ".mts", ".cts", ".tsx"]);
const CLASS3_MARKUP_EXTS = new Set([".html", ".htm"]);
const CLASS3_SCRIPT_SRC = /<script\b[^>]*?\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')/giu;
const CLASS3_SKIP_DIRS = new Set([".git", "node_modules", ".claude", ".codex", ".agent-pipeline", "specs", "audit-bundles", "evidence", "backlog", "architecture"]);
// ADR-0107 Decision 4 / ADR-0109: test and test-support files are exempt from forbidden-dependency-direction
// against allowedDependencies while still counting analyzed edges.
const CLASS3_TEST_DIRECTORIES = new Set(["test", "tests", "__tests__", "spec", "e2e"]);
const isClass3TestFile = (file) => /\.(?:test|spec)\.[^./]+$/u.test(file) || /_test\.[^./]+$/u.test(file)
  || /(?:^|\/)test_[^/]+$/u.test(file)
  || file.split("/").slice(0, -1).some((segment) => CLASS3_TEST_DIRECTORIES.has(segment));
const CLASS3_TEST_SUPPORT_NAME = /\.fixture\.[^./]+$|(?:^|\/)test-[^/]+-fixture\.[^./]+$/u;
const isClass3TestOrSupportFile = (file) => isClass3TestFile(file) || CLASS3_TEST_SUPPORT_NAME.test(file);

function extractHtmlScriptSources(text) {
  const found = [];
  for (const match of text.replace(/\u003c!--[\s\S]*?-->/gu, "").matchAll(CLASS3_SCRIPT_SRC)) {
    const raw = (match[1] ?? match[2] ?? "").trim().split(/[?#]/u)[0];
    if (raw !== "" && !raw.startsWith("/") && !/^[a-z][a-z0-9+.-]*:/iu.test(raw)) found.push(raw);
  }
  return found;
}

function discoverOwnedSourceFiles(rootDir, inventory) {
  const modules = Array.isArray(inventory) ? inventory : (inventory?.modules || []);
  const found = new Set();
  const isSource = (name) => CLASS3_SCRIPT_EXTS.has(path.extname(name)) || CLASS3_MARKUP_EXTS.has(path.extname(name));
  const walk = (absDir, relDir) => {
    let entries;
    try { entries = fs.readdirSync(absDir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (CLASS3_SKIP_DIRS.has(entry.name)) continue;
      const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(path.join(absDir, entry.name), rel);
      else if (entry.isFile() && isSource(entry.name) && resolveModuleForPath(rel, modules)) found.add(rel);
    }
  };
  for (const mod of modules) {
    for (const pattern of mod.ownedPaths || []) {
      const base = String(pattern).replace(/\\/g, "/").replace(/\/\*\*?$/, "");
      if (!base || base.includes("*")) { walk(rootDir, ""); return [...found].sort(); }
      const abs = path.join(rootDir, base);
      try {
        const st = fs.statSync(abs);
        if (st.isDirectory()) walk(abs, base);
        else if (st.isFile() && isSource(base)) found.add(base);
      } catch { /* missing path skipped */ }
    }
  }
  return [...found].sort();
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
    return ext && !CLASS3_SCRIPT_EXTS.has(ext) && !CLASS3_MARKUP_EXTS.has(ext) && ![".json", ".md"].includes(ext);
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

  // Check direct file imports (when files are given) and track edge/module coverage
  const checkViolations = files.length > 0;
  const scanFiles = files.length > 0 ? files : (candidatePaths.length > 0 ? candidatePaths : (modules.length >= 2 ? discoverOwnedSourceFiles(rootDir, inventory) : []));
  const touchedModules = new Set();
  let analyzedEdges = 0;

  for (const filePath of scanFiles) {
    const fullPath = path.isAbsolute(filePath) ? filePath : path.join(rootDir, filePath);
    let stat;
    try { stat = fs.statSync(fullPath); } catch { continue; }
    if (!stat.isFile()) continue;
    const ext = path.extname(filePath);
    const isScript = CLASS3_SCRIPT_EXTS.has(ext);
    const isMarkup = CLASS3_MARKUP_EXTS.has(ext);
    if (!isScript && !isMarkup) continue;

    const relCallerPath = path.isAbsolute(filePath) ? path.relative(rootDir, fullPath).replace(/\\/g, "/") : filePath.replace(/\\/g, "/");
    const callerMod = resolveModuleForPath(relCallerPath, inventory);
    if (!callerMod) continue;
    touchedModules.add(callerMod.id);

    const content = fs.readFileSync(fullPath, "utf8");
    const specs = isScript ? extractJsImports(content) : extractHtmlScriptSources(content);
    for (const spec of specs) {
      if (isScript && !spec.startsWith("./") && !spec.startsWith("../")) continue;
      const resolvedTarget = path.resolve(path.dirname(fullPath), spec);
      const relTarget = path.relative(rootDir, resolvedTarget).replace(/\\/g, "/");
      const targetMod = resolveModuleForPath(relTarget, inventory);
      if (targetMod) {
        analyzedEdges += 1;
        if (checkViolations && isScript && targetMod.id !== callerMod.id && !isClass3TestOrSupportFile(relCallerPath)) {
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
    if (!checkViolations && analyzedEdges > 0) break;
  }

  // CL-7 + C110-CX109-3: classic-script browser apps declare cross-module <script src> edges in owned HTML entry points
  // or inline owned source files via an owned single-file build/bundle script that may sit outside candidatePaths on a multi-module follow-up.
  if (!checkViolations && candidatePaths.length > 0 && touchedModules.size >= 2 && analyzedEdges === 0) {
    const scannedSet = new Set(scanFiles.map((p) => (path.isAbsolute(p) ? path.relative(rootDir, p) : p).replace(/\\/g, "/")));
    const allOwned = discoverOwnedSourceFiles(rootDir, inventory);
    for (const filePath of allOwned) {
      if (!CLASS3_MARKUP_EXTS.has(path.extname(filePath)) || scannedSet.has(filePath)) continue;
      const fullPath = path.join(rootDir, filePath);
      let content;
      try { content = fs.readFileSync(fullPath, "utf8"); } catch { continue; }
      for (const spec of extractHtmlScriptSources(content)) {
        const relTarget = path.relative(rootDir, path.resolve(path.dirname(fullPath), spec)).replace(/\\/g, "/");
        const targetMod = resolveModuleForPath(relTarget, inventory);
        if (targetMod && touchedModules.has(targetMod.id)) analyzedEdges += 1;
      }
      if (analyzedEdges > 0) break;
    }
    if (analyzedEdges === 0) {
      const touchedOwnedFiles = new Map();
      for (const owned of allOwned) {
        const mod = resolveModuleForPath(owned, inventory);
        if (mod && touchedModules.has(mod.id)) touchedOwnedFiles.set(owned, mod.id);
      }
      const touchedOwnedList = [...touchedOwnedFiles.entries()];
      const bundleExcluded = new Set([...scannedSet, ...allOwned]);
      const buildScripts = [];
      const addBuildScript = (rel) => {
        if (buildScripts.length >= 32 || bundleExcluded.has(rel) || !CLASS3_SCRIPT_EXTS.has(path.extname(rel))) return;
        try {
          const st = fs.lstatSync(path.join(rootDir, rel));
          if (st.isFile() && !st.isSymbolicLink()) buildScripts.push(rel);
        } catch { /* absent or unreadable */ }
      };
      for (const rootFile of ["build.mjs", "build.js", "build.cjs", "bundle.mjs", "bundle.js", "bundle.cjs"]) addBuildScript(rootFile);
      for (const dirName of ["tools", "scripts", "build", "bin"]) {
        const absDir = path.join(rootDir, dirName);
        let entries;
        try {
          const st = fs.lstatSync(absDir);
          if (!st.isDirectory() || st.isSymbolicLink()) continue;
          entries = fs.readdirSync(absDir, { withFileTypes: true });
        } catch { continue; }
        for (const entry of entries) {
          if (buildScripts.length >= 32) break;
          if (entry.isFile() && !entry.isSymbolicLink()) addBuildScript(`${dirName}/${entry.name}`);
        }
      }
      for (const filePath of [...allOwned, ...buildScripts.sort()]) {
        if (!CLASS3_SCRIPT_EXTS.has(path.extname(filePath)) || scannedSet.has(filePath)) continue;
        const callerMod = resolveModuleForPath(filePath, inventory);
        const fullPath = path.join(rootDir, filePath);
        let content;
        try { content = fs.readFileSync(fullPath, "utf8"); } catch { continue; }
        const matchedModules = new Set();
        const tryRef = (raw) => {
          const clean = raw.replace(/\\/gu, "/").replace(/^\.\//u, "");
          if (touchedOwnedFiles.has(clean)) { matchedModules.add(touchedOwnedFiles.get(clean)); return; }
          const resolved = path.relative(rootDir, path.resolve(path.dirname(fullPath), raw)).replace(/\\/gu, "/");
          if (touchedOwnedFiles.has(resolved)) { matchedModules.add(touchedOwnedFiles.get(resolved)); return; }
          if (clean.includes("/")) {
            for (const [owned, modId] of touchedOwnedList) {
              if (owned.endsWith(`/${clean}`)) matchedModules.add(modId);
            }
          }
        };
        for (const m of content.matchAll(/["'`]([^"'`\r\n]{3,240})["'`]/gu)) {
          if (m[1].includes("/") || m[1].includes("\\")) tryRef(m[1]);
        }
        for (const m of content.matchAll(/\b(?:join|resolve)\s*\(([^()\r\n]{3,240})\)/gu)) {
          const parts = [...m[1].matchAll(/["'`]([^"'`\r\n]+)["'`]/gu)].map((p) => p[1]);
          if (parts.length >= 2) tryRef(parts.join("/"));
        }
        if (matchedModules.size >= 2 || (callerMod && [...matchedModules].some((id) => id !== callerMod.id))) {
          analyzedEdges += matchedModules.size;
          break;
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

  if (touchedModules.size >= 2 && analyzedEdges === 0) {
    return {
      classId: 3,
      propertyId: "dependency-direction-cycles",
      outcome: OUTCOME_UNAVAILABLE,
      details: `0 import/script edges analyzed across ${touchedModules.size} governed modules; global/runtime coupling is not statically verifiable`,
      violations: [],
      evidence: { modulesChecked: modules.map((m) => m.id), touchedModules: [...touchedModules].sort(), analyzedEdges: 0 }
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
 * Strip JS/TS `//` line comments and `/* ... *\/` block comments while preserving newlines
 * and keeping quoted string / template-literal contents intact.
 */
function stripJsComments(source) {
  let out = "";
  let state = "code"; // "code" | "line-comment" | "block-comment" | "string"
  let stringQuote = null;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    const next = source[i + 1];
    if (state === "code") {
      if (ch === "/" && next === "/") { state = "line-comment"; out += "  "; i += 1; continue; }
      if (ch === "/" && next === "*") { state = "block-comment"; out += "  "; i += 1; continue; }
      if (ch === '"' || ch === "'" || ch === "`") { state = "string"; stringQuote = ch; out += ch; continue; }
      out += ch;
      continue;
    }
    if (state === "line-comment") {
      if (ch === "\n") { state = "code"; out += "\n"; }
      else { out += ch === "\r" ? "\r" : " "; }
      continue;
    }
    if (state === "block-comment") {
      if (ch === "*" && next === "/") { state = "code"; out += "  "; i += 1; continue; }
      out += ch === "\n" ? "\n" : ch === "\r" ? "\r" : " ";
      continue;
    }
    out += ch;
    if (ch === "\\" && next !== undefined) { out += next; i += 1; continue; }
    if (ch === stringQuote) { state = "code"; stringQuote = null; }
  }
  return out;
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

    const relPath = (path.isAbsolute(filePath) ? path.relative(rootDir, fullPath) : filePath).replace(/\\/g, "/");
    if (/(?:^|\/)[^/]+\.test\.[cm]?js$/u.test(relPath)) continue;
    const mod = resolveModuleForPath(relPath, inventory);
    if (!mod) continue;

    const content = stripJsComments(fs.readFileSync(fullPath, "utf8"));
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

