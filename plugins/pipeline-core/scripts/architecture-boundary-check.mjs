#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * architecture-boundary-check.mjs -- the architecture map, checked over the whole tracked tree.
 * (FB3-PF-54 first stage, D56 (1); backlog/items/2026-10-20-the-architecture-map-is-not-enforced.md)
 *
 * The fitness evaluator (architecture-fitness.mjs) checks only the paths a caller hands it, so a
 * Verify run with no candidate list checks no import at all. This check walks `git ls-files` itself
 * and applies three rules to every tracked source file:
 *   - `unowned-path` / `ambiguous-ownership`: the file belongs to exactly one module's `ownedPaths`
 *     (the longest matching pattern wins, as in `resolveModuleForPath`; a tie between two modules is
 *     ambiguous); a test file in no module's `ownedPaths` counts to the module it tests (derived on read, see `testOwners`);
 *   - `forbidden-dependency`: a relative import (`./`, `../`) stays inside its module or reaches a
 *     module listed in `allowedDependencies`; package and `node:` imports are not the map's concern;
 *     a TEST file's imports are not checked against `allowedDependencies` (ADR-0109, implementing ADR-0107 Decision 4),
 *     only an import that leaves the project is a finding for a test;
 *   - `over-line-bound`: the file has at most `lineBound` lines.
 * Each violation names the file, the module and the rule.
 *
 * The optional `architecture/boundary-policy.json` (`pipeline.architecture-boundary-policy.v1`)
 * sets the bound, excludes trees that hold no source of the project (`excludedPaths`, e.g.
 * recorded evidence), and lists accepted exceptions, each with a reason. A line-bound exception is
 * a ratchet, not a pass: it records `maxLines`, and a file that grows past it is a violation
 * again. `--write-policy` writes a first policy that accepts the current violations, only when
 * none exists. A project without `architecture/map` is `not-applicable`, never failed. The fitness
 * evaluator, whose outcomes the rigor lifecycle binds by digest, is not changed.
 * The policy is deliberately permanent (PO decision 2026-11-17): it has no owner and no expiry, a
 * later edit is a gate-protected change (GS-16, ADR-0096), and nothing about it ever stops a close
 * for age.
 *
 * C68-D10 (AC-239): `contract-bypass-growth` is the per-module ratchet over the contract-bypass report (lib/architecture-contract-bypass-ratchet.mjs): the counts recorded in
 * `architecture/baseline.json` may fall, never grow; `--record-contract-bypass-baseline` is the one route that writes them and it refuses to raise a count.
 *
 * Usage: node architecture-boundary-check.mjs [--root <dir>] [--json] [--write-policy | --record-contract-bypass-baseline | --preview-prd <repo-relative PRD path>]
 * `--preview-prd` (read-only, no signature) checks the tree against the PROPOSED design of a PRD before the PO signs it.
 * Exit: 0 pass or not-applicable, 1 findings or an invalid map/policy, 2 unavailable or usage.
 */

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadMapBundle, pathMatchesPattern } from "./module-inventory.mjs";
import { evaluateSizeBudgets, extractJsImports, loadFitnessModel } from "./architecture-fitness.mjs";
import { CONSUMER_VERIFY_ADAPTER_PATH } from "../lib/consumer-verify.mjs";
import { architectureVerdictLabel } from "../lib/architecture-verdict-label.mjs";
import { readPrdModules } from "../lib/module-dispatch-scope.mjs";
import { CONTRACT_BYPASS_BASELINE_PATH, evaluateContractBypassRatchet, readContractBypassBaseline, recordContractBypassBaseline } from "../lib/architecture-contract-bypass-ratchet.mjs";

export const BOUNDARY_CHECK_SCHEMA = "pipeline.architecture-boundary-check.v1";
// C72 W3-P2: the policy reader and the module-pair rule live in the library module (this file is at its line bound); the names stay exported from here.
import { BOUNDARY_POLICY_PATH, BOUNDARY_POLICY_SCHEMA, DEFAULT_LINE_BOUND, admittedModulePairs, collectLineBoundWarnings, defaultBoundaryPolicy, exactKeys, lineBoundWarningLines, modulePairKey, nonEmpty, readBoundaryPolicy } from "../lib/architecture-boundary-module-pairs.mjs";
export { BOUNDARY_POLICY_PATH, BOUNDARY_POLICY_SCHEMA, DEFAULT_LINE_BOUND, defaultBoundaryPolicy, readBoundaryPolicy };
export const BOUNDARY_RULES = Object.freeze(["unowned-path", "ambiguous-ownership", "forbidden-dependency", "over-line-bound", "contract-bypass-growth"]);
/** What a pass of this check does and does not say (Codex greenfield report): a green verdict must not read as "every dependency was seen". */
export const BOUNDARY_COVERAGE = "Checked: file ownership, file length, relative imports written in JavaScript or TypeScript files, and the local <script src> of HTML files that belong to a module. Not seen: runtime or browser globals, CSS references, scripts an inline script loads, bundler output, imports in other languages, import paths built at runtime, and whether code honours a module's contract.";
export const DEFAULT_SOURCE_EXTENSIONS = Object.freeze([
  ".js", ".mjs", ".cjs", ".jsx", ".ts", ".mts", ".cts", ".tsx", ".py", ".go", ".rs", ".java", ".kt",
  ".rb", ".cs", ".swift", ".c", ".h", ".cc", ".cpp", ".hpp", ".php", ".scala",
]);
const IMPORT_EXTENSIONS = new Set([".js", ".mjs", ".cjs", ".jsx", ".ts", ".mts", ".cts", ".tsx"]);
// C33-AFA (AC-108): the numbers below are the JUDGEMENTS of section D (D.1 files, D.2 modules, D.3 calibration) of
// specs/sprint-alfred-epic/plans/architecture-bounds-verification-2026-11-19.md. They only REPORT: nothing here blocks, DEFAULT_LINE_BOUND stays the one enforced
// file rule, and a project that measures differently replaces them (D.3). Bytes are UTF-8 bytes of the text the check already reads.
const KIB = 1024;
export const CONTEXT_COST_CLASS_ID = "context-cost";
export const CONTEXT_COST_THRESHOLDS = Object.freeze({
  sourceBytes: 32 * KIB, // D.1 hand-written source: half a read page
  testBytes: 64 * KIB, // D.1 test: one read page
  dataBytes: 64 * KIB, // D.1 data, fixtures, configuration: a hint to read by range
  conceptFileBytes: 8 * KIB, // D.1 and D.2 map concept file: a quarter of the entry cost
  mapIndexBytes: 8 * KIB, // D.1 map index
});
export const MODULE_REPORT_THRESHOLDS = Object.freeze({
  maxAllowedDependencies: 8, // D.2: at 2 KiB per interface view, 8 dependencies use half of the entry cost
  maxFilesPerDirectory: 250, // D.2: a listing at 60 bytes per path stays near a quarter of a read page
  entryCostBytes: 32 * KIB, // D.2 entry cost: half a read page
  interfaceViewBytes: 2 * KIB, // D.2 assumption: the size of one dependency's interface view
  outlierShareOfEven: 2, // D.2 module size: flagged above twice its even share ...
  outlierMinimumShare: 0.15, // ... and at least 15 per cent of the hand-written source
});
const SIZE_PERCENTILES = Object.freeze([50, 75, 90, 95, 99]); // D.3 step 1: the percentiles of the adoption measurement
const FIRST_FINDINGS_SHOWN = 10; // F change 9: the text output lists this many findings; the full list stays in the JSON
const CONTEXT_COST_LARGEST_LISTED = 20; // D.1 hand-written source: "distribution, count and the 20 largest"; bounds the JSON line, the totals stay in `open` and `counts`
const CONTEXT_ENTRIES_SHOWN = 5;
const MODULE_FLAGS_SHOWN = 5;
const MAP_INDEX_PATH = "architecture/map/index.md";

/** Every module whose longest matching pattern ties for the longest match of `relPath`. */
export function owningModules(relPath, modules) {
  let best = -1;
  let owners = [];
  for (const mod of modules) {
    let length = -1;
    for (const pattern of mod.ownedPaths ?? []) {
      if (pathMatchesPattern(relPath, pattern)) length = Math.max(length, pattern.length);
    }
    if (length < 0) continue;
    if (length > best) { best = length; owners = [mod]; }
    else if (length === best && !owners.some((owner) => owner.id === mod.id)) owners.push(mod);
  }
  return owners;
}

function trackedFiles(rootDir) {
  const result = spawnSync("git", ["ls-files", "-z"], { cwd: rootDir, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (result.status !== 0) return null;
  return result.stdout.split("\0").filter(Boolean);
}

function lineCount(text) {
  if (text.length === 0) return 0;
  const breaks = text.split("\n").length - 1;
  return text.endsWith("\n") ? breaks : breaks + 1;
}

const exceptionKey = (rule, file, target = null) => JSON.stringify([rule, file, target]);
const order = (a, b) => a.file.localeCompare(b.file) || a.rule.localeCompare(b.rule) || String(a.target ?? "").localeCompare(String(b.target ?? ""));

// C31-M3 (L2, AC-112) + C103-S5 (ADR-0126): a test file in no module's ownedPaths counts to the module it tests when it maps to exactly one module (via verificationEntryPoints, stem/dir name, or mirrored stem).
// Cross-module or multi-module tests (0 or >1 derived modules) are exempt from unowned-path and derived ambiguous-ownership unless listed in keepUnowned (legacy unowned-path exceptions); explicit ownedPaths overlap stays ambiguous.
const TEST_DIRECTORIES = new Set(["test", "tests", "__tests__", "spec", "e2e"]);
const isTestFile = (file) => /\.(?:test|spec)\.[^./]+$/u.test(file) || /_test\.[^./]+$/u.test(file) || /(?:^|\/)test_[^/]+$/u.test(file)
  || file.split("/").slice(0, -1).some((segment) => TEST_DIRECTORIES.has(segment));
const isRootToolingConfig = (file) => !file.includes("/")
  && (/^[A-Za-z0-9._-]+\.config\.[cm]?[jt]s$/u.test(file) || /^\.(?:eslint|prettier|stylelint|commitlint)rc\.[cm]?js$/u.test(file));
// C33-O1 (ADR-0107 Decision 4, ADR-0109): a test file's relative imports are not checked against `allowedDependencies` (see `observe`), and a test-support file (`*.fixture.<ext>`, `test-*-fixture.<ext>`) is a test file for that
// import rule and for the hard line bound ONLY: ownership derivation, the mirrored-stem table and the size reports keep reading `isTestFile`, so nothing else about such a file changes. The imports of a test still count
// for ownership, the size reports and the edge graph; an import that leaves the project stays a finding for a test as for any file.
const TEST_SUPPORT_NAME = /\.fixture\.[^./]+$|(?:^|\/)test-[^/]+-fixture\.[^./]+$/u;
const isTestOrSupportFile = (file) => isTestFile(file) || TEST_SUPPORT_NAME.test(file);
// C32 (second Antigravity greenfield report, PO 2026-11-19): a generated file is not project source. A single-file offline bundle of 3375 lines forced a compaction dispatch that squeezed it to 166 lines to pass the bound, and a test
// file that grew past the bound after a Critic's regression test forced a whole extra correction and review round. A bundle (`*.bundle.js`), a minified file (`*.min.js`) and everything under `dist/` are generated output and
// belong to no module's size, ownership or import checks; the bound applies to hand-written code, and a test file is exempt from the hard line bound (its ownership and imports leaving the project are still checked, and the report-only size
// budgets of the fitness model still list it).
const GENERATED_ARTIFACT = /\.(?:bundle|min)\.[cm]?jsx?$/u;
const isGeneratedArtifact = (file) => GENERATED_ARTIFACT.test(file) || file.split("/").slice(0, -1).includes("dist");
const testStem = (file) => path.posix.basename(file).replace(/\.[^./]+$/u, "").replace(/\.(?:test|spec)$/u, "").replace(/_test$/u, "").replace(/^test_/u, "");

function testOwners(file, modules, mirrored) {
  const declared = modules.filter((mod) => (mod.verificationEntryPoints ?? []).includes(file));
  if (declared.length > 0) return declared;
  const stem = testStem(file);
  const directories = file.split("/").slice(0, -1);
  const named = new Set(modules.filter((mod) => mod.id === stem || directories.includes(mod.id)).map((mod) => mod.id));
  for (const id of mirrored.get(stem) ?? []) named.add(id);
  return modules.filter((mod) => named.has(mod.id));
}

/**
 * All raw violations of the tree, before exceptions. `keepUnowned` is the set of paths an accepted `unowned-path` exception already covers: a test file in it keeps the reading it had
 * when that exception was written (no module, so no import check and no ambiguity), because deriving an owner for it would turn an accepted tree into new violations no exception covers
 * (C31c, cloud review of candidate 31). The exception stays used, so it is never reported stale; dropping it hands the file to the derivation.
 */
function observe(root, modules, policy, listed, readFile, extensions, keepUnowned = new Set(), modulePairs = new Set()) {
  const excluded = (file) => isGeneratedArtifact(file) || policy.excludedPaths.some((entry) => pathMatchesPattern(file, entry.pattern));
  const isCompositionRoot = (file) => (policy.compositionRoots ?? []).some((entry) => pathMatchesPattern(file, entry.pattern));
  const sources = listed.filter((file) => extensions.has(path.extname(file)) && !excluded(file)).sort();
  const violations = [];
  const usage = new Map(); // module id -> { files, lines } of its source files
  const rows = []; // C33-AFA: one { file, module, lines, bytes, test } per source file that was read, for the size and context-cost reports
  const edges = new Map(); // module id -> Set of module ids its source files really import (allowed or not)
  const reaches = []; // C33-AFB: one { file, module, target, targetModule } per relative import of an ALLOWED dependency, for the contract-bypass report; only recorded here, read in `contractBypassReport`
  const globalAccesses = []; // C71-E: one { file, module, root, property, write } per member access of a shared global object
  const mirrored = new Map(); // stem -> Set of module ids owning a non-test source file of that stem
  let analyzedEdges = 0;
  for (const file of sources) {
    if (isTestFile(file)) continue;
    const owners = owningModules(file, modules);
    if (owners.length !== 1) continue;
    const stem = testStem(file);
    mirrored.set(stem, (mirrored.get(stem) ?? new Set()).add(owners[0].id));
  }
  for (const file of sources) {
    let owners = owningModules(file, modules);
    const tested = owners.length === 0 && isTestFile(file) && !keepUnowned.has(file) ? testOwners(file, modules, mirrored) : [];
    if (tested.length === 1) {
      owners = tested;
    } else if (owners.length === 0 && ((!isTestFile(file) && !isRootToolingConfig(file)) || keepUnowned.has(file))) {
      violations.push({ file, module: null, rule: "unowned-path", detail: `${file} is in no module's ownedPaths` });
    } else if (owners.length > 1) {
      const ids = owners.map((owner) => owner.id).sort();
      violations.push({ file, module: ids.join(", "), rule: "ambiguous-ownership", detail: `${file} is owned equally by ${ids.join(" and ")}` });
    }
    let text;
    try { text = readFile(path.join(root, file)); } catch { continue; }
    const lines = lineCount(text);
    rows.push({ file, module: owners.length === 1 ? owners[0].id : null, lines, bytes: Buffer.byteLength(text, "utf8"), test: isTestFile(file) });
    if (owners.length === 1) {
      const row = usage.get(owners[0].id) ?? { files: 0, lines: 0 };
      usage.set(owners[0].id, { files: row.files + 1, lines: row.lines + lines });
    }
    if (lines > policy.lineBound && !isTestOrSupportFile(file)) {
      violations.push({ file, module: owners.length === 1 ? owners[0].id : null, rule: "over-line-bound", lines,
        detail: `${file} has ${lines} lines, over the bound of ${policy.lineBound}` });
    }
    if ((owners.length !== 1 && !isTestFile(file) && !isRootToolingConfig(file)) || !IMPORT_EXTENSIONS.has(path.extname(file))) continue;
    const caller = owners.length === 1 ? owners[0] : null;
    if (caller && !isTestOrSupportFile(file)) for (const access of extractGlobalAccesses(text)) globalAccesses.push({ file, module: caller.id, ...access });
    const allowed = caller?.allowedDependencies ?? [];
    for (const spec of new Set(extractJsImports(text))) {
      if (!spec.startsWith("./") && !spec.startsWith("../")) continue;
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), spec));
      if (target.startsWith("../")) {
        violations.push({ file, module: caller?.id ?? null, rule: "forbidden-dependency", target, detail: `${file} imports ${spec}, outside the project` });
        continue;
      }
      if (!caller) continue;
      const targetOwners = owningModules(target, modules);
      if (targetOwners.length === 1) analyzedEdges += 1;
      if (targetOwners.length !== 1 || targetOwners[0].id === caller.id) continue;
      if (!edges.has(caller.id)) edges.set(caller.id, new Set());
      edges.get(caller.id).add(targetOwners[0].id);
      if (allowed.includes(targetOwners[0].id)) { reaches.push({ file, module: caller.id, target, targetModule: targetOwners[0].id }); continue; }
      if (modulePairs.has(modulePairKey(caller.id, targetOwners[0].id))) continue; // C72 W3-P2 (B7): a module pair of the active approved design
      if (isTestOrSupportFile(file)) continue; // C33-O1: a test's import of another module is an edge of the graph (recorded above), not a dependency finding
      if (isCompositionRoot(file)) continue; // GF16-2 (ADR-0128 D4): composition roots declared in accepted ADRs may compose cross-module imports
      violations.push({ file, module: caller.id, rule: "forbidden-dependency", target,
        detail: `module ${caller.id} imports ${target} of module ${targetOwners[0].id}, which is not in its allowedDependencies [${allowed.join(", ")}]` });
    }
  }
  // C32 (Codex greenfield report): a classic browser app composes its modules in an HTML file with <script src>, not with imports, so the import rule above never saw its edges. An HTML file that
  // belongs to exactly one module is read the same way: each local script it loads that lies in another module is an edge, and a forbidden one is a finding at the HTML file.
  for (const file of listed.filter((entry) => MARKUP_EXTENSIONS.has(path.extname(entry)) && !excluded(entry)).sort()) {
    const owners = owningModules(file, modules);
    if (owners.length !== 1) continue;
    let text;
    try { text = readFile(path.join(root, file)); } catch { continue; }
    const caller = owners[0];
    const allowed = caller.allowedDependencies ?? [];
    for (const spec of new Set(extractScriptSources(text))) {
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), spec));
      if (target.startsWith("../") || isGeneratedArtifact(target)) continue;
      const targetOwners = owningModules(target, modules);
      if (targetOwners.length === 1) analyzedEdges += 1;
      if (targetOwners.length !== 1 || targetOwners[0].id === caller.id) continue;
      if (!edges.has(caller.id)) edges.set(caller.id, new Set());
      edges.get(caller.id).add(targetOwners[0].id);
      if (allowed.includes(targetOwners[0].id) || modulePairs.has(modulePairKey(caller.id, targetOwners[0].id)) || isCompositionRoot(file)) continue;
      violations.push({ file, module: caller.id, rule: "forbidden-dependency", target,
        detail: `module ${caller.id} loads the script ${target} of module ${targetOwners[0].id} from ${file}, which is not in its allowedDependencies [${allowed.join(", ")}]` });
    }
  }
  const excludedSources = listed.filter((file) => extensions.has(path.extname(file)) && excluded(file)).length;
  return { sources, violations: violations.sort(order), usage, edges, analyzedEdges, reaches, rows, excluded, excludedSources, sharedGlobals: sharedGlobalReport(globalAccesses) };
}

// C71-E / C85-W1 (AC-264): a browser app can couple its modules through a property of a shared global object, which no import shows. Detection is static and bounded: `root.name` of the four
// roots below, a plain or compound assignment (including chained member/bracket targets) is a write and every other member access a read; no data flow, no aliasing.
const GLOBAL_ACCESS = /(?<![\w$.])(window|globalThis|self|document)\s*\.\s*([A-Za-z_$][\w$]*)((?:\s*\.\s*[A-Za-z_$][\w$]*|\s*\[(?:[^[\]\n]|\[[^\]\n]*\])*\])*\s*(?:[-+*/%&|^]|\*\*|<<|>>>?|&&|\|\||\?\?)?=(?![=>]))?/gu;
export function extractGlobalAccesses(text) {
  const clean = text.replace(/\/\*[\s\S]*?\*\//gu, " ").replace(/^\s*\/\/.*$/gmu, "");
  return [...clean.matchAll(GLOBAL_ACCESS)].map((match) => ({ root: match[1], property: match[2], write: match[3] !== undefined }));
}
/** The properties one module's file writes and a file of another module reads, sorted; a property only one module touches is not listed. */
function sharedGlobalReport(accesses) {
  const byKey = new Map();
  for (const { file, module, root, property, write } of accesses) {
    const row = byKey.get(`${root}.${property}`) ?? { root, property, writers: new Map(), readers: new Map() };
    (write ? row.writers : row.readers).set(file, module);
    byKey.set(`${root}.${property}`, row);
  }
  const shared = [];
  for (const row of byKey.values()) {
    const coupled = [...row.writers].some(([, writer]) => [...row.readers].some(([, reader]) => reader !== writer));
    if (!coupled) continue;
    shared.push({ root: row.root, property: row.property, writers: [...row.writers.keys()].sort(), readers: [...row.readers.keys()].sort() });
  }
  return shared.sort((a, b) => `${a.root}.${a.property}`.localeCompare(`${b.root}.${b.property}`));
}

const MARKUP_EXTENSIONS = new Set([".html", ".htm"]);
const SCRIPT_SRC = /<script\b[^>]*?\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')/giu;
/** The local, relative script sources of an HTML text: comments are ignored; an absolute URL, a protocol-relative or site-root path, a data URI, a query and a fragment are not part of a project path. */
export function extractScriptSources(text) {
  const found = [];
  for (const match of text.replace(new RegExp("\\x3c!--[\\s\\S]*?--\\x3e", "gu"), "").matchAll(SCRIPT_SRC)) {
    const raw = (match[1] ?? match[2] ?? "").trim().split(/[?#]/u)[0];
    if (raw === "" || raw.startsWith("/") || /^[a-z][a-z0-9+.-]*:/iu.test(raw)) continue;
    found.push(raw);
  }
  return found;
}

// C33-AFA (AC-108; F changes 1, 2 and 4): the size reports. Pure functions over the rows `observe` already read, plus one guarded `statSync` per non-source file in `contextReportOrNull`;
// nothing below runs in the blocking path, none can change a status or an exit code, and a file that cannot be sized is skipped, never a failure.
const sum = (values) => values.reduce((total, value) => total + value, 0);
const percentOf = (value, whole) => (whole === 0 ? 0 : Math.round((value / whole) * 1000) / 10);
const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;

/** Nearest-rank percentile of an ascending list; integer arithmetic so that 90 of 20 is exactly the 18th value. */
const percentile = (sorted, percent) => (sorted.length === 0 ? null : sorted[Math.ceil((percent * sorted.length) / 100) - 1]);

function valueStats(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return { total: sum(sorted), ...Object.fromEntries(SIZE_PERCENTILES.map((percent) => [`p${percent}`, percentile(sorted, percent)])), max: sorted.length === 0 ? null : sorted[sorted.length - 1] };
}

const populationStats = (rows) => ({ files: rows.length, lines: valueStats(rows.map((row) => row.lines)), bytes: valueStats(rows.map((row) => row.bytes)) });

/** F change 1: lines and bytes of the check's own population, hand-written source and tests apart; generated and excluded source files are only counted (D.1). */
const sizeDistribution = (rows, excludedFiles) => ({ handWritten: populationStats(rows.filter((row) => !row.test)), tests: populationStats(rows.filter((row) => row.test)), excludedFiles });

const guardedSize = (abs) => { try { return statSync(abs).size; } catch { return null; } };

function mapFileSizes(root, modules) {
  return { index: guardedSize(path.join(root, MAP_INDEX_PATH)), concept: new Map(modules.map((mod) => [mod.id, typeof mod.conceptFilePath === "string" ? guardedSize(mod.conceptFilePath) : null])) };
}

const byBytesThenPath = (a, b) => b.bytes - a.bytes || a.path.localeCompare(b.path);

/** F change 2, D.1: every file over the report threshold of its kind. Source and test sizes come from the rows; data, fixtures and the map files are sized by one guarded stat. */
function contextCost(root, measured, sizes, limits = CONTEXT_COST_THRESHOLDS) {
  const entries = [];
  for (const row of measured.rows) {
    const threshold = row.test ? limits.testBytes : limits.sourceBytes;
    if (row.bytes > threshold) entries.push({ kind: row.test ? "test" : "source", path: row.file, module: row.module, lines: row.lines, bytes: row.bytes, threshold });
  }
  for (const file of measured.listed) {
    if (measured.extensions.has(path.extname(file)) || file.startsWith("architecture/map/") || measured.excluded(file)) continue;
    const owners = owningModules(file, measured.modules);
    if (owners.length === 0) continue;
    const bytes = guardedSize(path.join(root, file));
    if (bytes !== null && bytes > limits.dataBytes) entries.push({ kind: "data", path: file, module: owners.map((owner) => owner.id).sort().join(", "), lines: null, bytes, threshold: limits.dataBytes });
  }
  for (const mod of measured.modules) {
    const bytes = sizes.concept.get(mod.id) ?? null;
    if (bytes !== null && bytes > limits.conceptFileBytes) entries.push({ kind: "concept-file", path: path.relative(root, mod.conceptFilePath).split(path.sep).join("/"), module: mod.id, lines: null, bytes, threshold: limits.conceptFileBytes });
  }
  if (sizes.index !== null && sizes.index > limits.mapIndexBytes) entries.push({ kind: "map-index", path: MAP_INDEX_PATH, module: null, lines: null, bytes: sizes.index, threshold: limits.mapIndexBytes });
  entries.sort(byBytesThenPath);
  const counts = Object.fromEntries(["source", "test", "data", "concept-file", "map-index"].map((kind) => [kind, entries.filter((entry) => entry.kind === kind).length]));
  return { classId: CONTEXT_COST_CLASS_ID, thresholds: { ...limits }, open: entries.length, counts, entries: entries.slice(0, CONTEXT_COST_LARGEST_LISTED) };
}

/** F change 4, D.2: size and share of the hand-written source, fan-out, source files per directory, concept-file size and the estimated entry cost of each module, with the flags of D.2. */
function moduleReport(modules, rows, sizes, limits = MODULE_REPORT_THRESHOLDS, conceptFileLimit = CONTEXT_COST_THRESHOLDS.conceptFileBytes) {
  const written = rows.filter((row) => !row.test);
  const total = { files: written.length, lines: sum(written.map((row) => row.lines)), bytes: sum(written.map((row) => row.bytes)) };
  return {
    thresholds: { ...limits },
    handWrittenTotal: total,
    modules: modules.map((mod) => {
      const mine = rows.filter((row) => row.module === mod.id);
      const own = mine.filter((row) => !row.test);
      const handWritten = { files: own.length, lines: sum(own.map((row) => row.lines)), bytes: sum(own.map((row) => row.bytes)) };
      const directories = new Map();
      for (const row of mine) directories.set(path.posix.dirname(row.file), (directories.get(path.posix.dirname(row.file)) ?? 0) + 1);
      const [largest] = [...directories].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
      const allowedDependencies = (mod.allowedDependencies ?? []).length;
      const conceptFileBytes = sizes.concept.get(mod.id) ?? null;
      const entryCostBytes = (sizes.index ?? 0) + (conceptFileBytes ?? 0) + allowedDependencies * limits.interfaceViewBytes;
      const byteShare = total.bytes === 0 ? 0 : handWritten.bytes / total.bytes;
      const flags = [
        allowedDependencies > limits.maxAllowedDependencies ? "allowed-dependencies" : null,
        largest !== undefined && largest[1] > limits.maxFilesPerDirectory ? "files-per-directory" : null,
        conceptFileBytes !== null && conceptFileBytes > conceptFileLimit ? "concept-file-size" : null,
        entryCostBytes > limits.entryCostBytes ? "entry-cost" : null,
        byteShare > limits.outlierShareOfEven / modules.length && byteShare >= limits.outlierMinimumShare ? "size-outlier" : null,
      ].filter(Boolean);
      return {
        id: mod.id, handWrittenFiles: handWritten.files, handWrittenLines: handWritten.lines, handWrittenBytes: handWritten.bytes,
        share: { lines: percentOf(handWritten.lines, total.lines), bytes: percentOf(handWritten.bytes, total.bytes) },
        allowedDependencies, conceptFileBytes, entryCostBytes,
        largestDirectory: largest === undefined ? null : { path: largest[0], files: largest[1] }, flags,
      };
    }),
  };
}

// C33-AFB (AC-108; section F row 7): the check enforces only that the importing module may depend on the target module, so any file of an allowed module may be imported. This REPORTS the relative imports
// (the ones `observe` resolves; a bare package specifier stays unseen) of an allowed dependency whose target file is not one of that module's `publicContracts`. It adds no rule, no exit code and no verdict class.
const CONTRACT_BYPASS_EXAMPLES_SHOWN = 3; // F row 7: the first few imports per importing module that the JSON lists; the count stays exact
const CONTRACT_BYPASS_MODULES_IN_TEXT = 5; // F row 7: the importing modules named on the one text line
const RESOLVE_SUFFIXES = Object.freeze([...IMPORT_EXTENSIONS].flatMap((extension) => [extension, `/index${extension}`]));

/** The tracked file an import path names (as written, with an extension, or a directory index), or null: an unresolved target is skipped, never an error. */
const trackedTarget = (target, tracked) => (tracked.has(target) ? target : RESOLVE_SUFFIXES.map((suffix) => `${target}${suffix}`).find((candidate) => tracked.has(candidate)) ?? null);

/**
 * F row 7: per importing module, how many of its imports of an allowed dependency reach a file outside that dependency's `publicContracts`, and the first few. A dependency whose contracts
 * are empty, or match no tracked file, has no interface to bypass and is never reported (not every import as "outside"). Test files count in the report: a contract is the interface for them as well.
 * `productionOnly` (the count the ratchet and its record route read, C68-D14, PO tile 2026-11-27, ADR-0109) leaves out the imports of a test or test-support file, by the same predicate as the import rule.
 */
function contractBypassReport(measured, productionOnly = false) {
  const tracked = new Set(measured.listed);
  const contractFiles = new Map(); // module id -> Set of tracked files its publicContracts entries match
  for (const mod of measured.modules) {
    const entries = (mod.publicContracts ?? []).filter((entry) => typeof entry === "string");
    const matched = entries.length === 0 ? [] : measured.listed.filter((file) => entries.some((entry) => pathMatchesPattern(file, entry)));
    // A contract that no import could name (a design skeleton's `docs/contracts/application.md`, a schema) is not an interface of imports: such a module has none to bypass and is not reported.
    contractFiles.set(mod.id, new Set(matched.some((file) => IMPORT_EXTENSIONS.has(path.extname(file))) ? matched : []));
  }
  const found = new Map(); // importing module id -> Map of "file\0target" -> example, so a file that imports one target twice counts once
  for (const reach of measured.reaches ?? []) {
    if (productionOnly && isTestOrSupportFile(reach.file)) continue;
    const contracts = contractFiles.get(reach.targetModule);
    const file = trackedTarget(reach.target, tracked);
    if (!contracts || contracts.size === 0 || file === null || contracts.has(file)) continue;
    if (!found.has(reach.module)) found.set(reach.module, new Map());
    found.get(reach.module).set(`${reach.file}\0${file}`, { file: reach.file, target: file, module: reach.targetModule });
  }
  const modules = [...found].sort((a, b) => a[0].localeCompare(b[0])).map(([id, examples]) => {
    const all = [...examples.values()].sort((a, b) => a.file.localeCompare(b.file) || a.target.localeCompare(b.target));
    return { id, imports: all.length, examples: all.slice(0, CONTRACT_BYPASS_EXAMPLES_SHOWN) };
  });
  return { open: sum(modules.map((row) => row.imports)), modules };
}

// C33-AFF (AC-108; section F rows 5 and 6): two OPTIONAL files feed the REPORTS only. `architecture/check-profile.json` (row 5) overrides the report thresholds above and marks files as generated for the two
// size reports; `architecture/dependency-edges.json` (row 6), written by the project's own tool, lists module edges that are reported against `allowedDependencies`. Both are read only by
// `contextReportOrNull`, never by `checkArchitectureBoundaries`, so no status, finding, exit code, verdict class, source population or format can depend on them. A missing file changes nothing (no key at all); a
// malformed, oversized, unknown-version or unknown-key file is named with its line or key and ignored as a whole; a reader never throws. An older plugin does not read either file.
export const CHECK_PROFILE_PATH = "architecture/check-profile.json";
export const DEPENDENCY_EDGES_PATH = "architecture/dependency-edges.json";
const OPTIONAL_FILE_VERSION = 1; // F rows 5 and 6: the one format version this plugin reads
const OPTIONAL_FILE_MAX_BYTES = 256 * KIB; // F rows 5 and 6: a larger file is reported and ignored, so a damaged file cannot cost a run
const OPTIONAL_FILE_ERRORS_LISTED = 10; // F rows 5 and 6: errors named in the report
const GENERATED_LIST_MAX = 500; // F row 5: entries per generated-path list
const DEPENDENCY_EDGES_LISTED = 20; // F row 6: open edges the JSON lists; the count stays exact (D.1 lists the 20 largest as well)
const DEPENDENCY_EDGE_MODULES_IN_TEXT = 5; // F row 6: importing modules named on the one text line
const THRESHOLD_GROUPS = Object.freeze({ contextCost: CONTEXT_COST_THRESHOLDS, moduleReport: MODULE_REPORT_THRESHOLDS });
const GENERATED_LISTS = Object.freeze(["paths", "directories", "suffixes"]);

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const ignoredFile = (relPath, errors) => ({ status: "ignored", path: relPath, errors: errors.slice(0, OPTIONAL_FILE_ERRORS_LISTED).map((line) => `${relPath}: ${line}`) });
const isPlainRelativePath = (value) => nonEmpty(value) && !value.startsWith("/") && !value.includes("\\") && !/^[a-z]:/iu.test(value) && !/(?:^|\/)\.{1,2}(?:\/|$)/u.test(value);

/** The line of a JSON syntax error: Node names it (`line 3 column 3`) or gives a character position; without either (an empty or cut-off text) no line is claimed, only the message. */
function jsonErrorLine(text, error) {
  const message = String(error?.message ?? error);
  const named = /\(line (\d+) column \d+\)/u.exec(message);
  const position = /position (\d+)/u.exec(message);
  if (named) return Number(named[1]);
  return position ? text.slice(0, Number(position[1])).split("\n").length : null;
}

/** `{status: "absent"}`, `{status: "read", path, value}` or `{status: "ignored", path, errors}`; never throws. */
function readOptionalJson(root, relPath) {
  try {
    const file = path.join(root, relPath);
    if (!existsSync(file)) return { status: "absent" };
    const stat = statSync(file);
    if (!stat.isFile()) return ignoredFile(relPath, ["is not a regular file"]);
    if (stat.size > OPTIONAL_FILE_MAX_BYTES) return ignoredFile(relPath, [`larger than ${OPTIONAL_FILE_MAX_BYTES} bytes`]);
    const text = readFileSync(file, "utf8");
    let value;
    try { value = JSON.parse(text); } catch (error) {
      const line = jsonErrorLine(text, error);
      return ignoredFile(relPath, [`not JSON${line === null ? "" : ` at line ${line}`} (${error.message})`]);
    }
    return isRecord(value) ? { status: "read", path: relPath, value } : ignoredFile(relPath, ["must be an object"]);
  } catch (error) { return ignoredFile(relPath, [`cannot be read (${error?.code ?? "error"})`]); }
}

function closedKeyErrors(value, allowed, prefix, errors) {
  for (const key of Object.keys(value)) if (!allowed.includes(key)) errors.push(`unknown key "${prefix}${key}"`);
}

function versionErrors(value, errors) {
  if (value.version === OPTIONAL_FILE_VERSION) return;
  errors.push(Number.isInteger(value.version) ? `unknown version ${value.version} (this plugin reads version ${OPTIONAL_FILE_VERSION})` : `version must be ${OPTIONAL_FILE_VERSION}`);
}

function generatedEntryProblem(list, entry) {
  if (!nonEmpty(entry)) return "must be a non-empty string";
  if (/[*?[\]{}]/u.test(entry)) return "must be a plain path, no glob";
  if (list === "suffixes") return entry.includes("/") ? "must not contain a slash" : null;
  return isPlainRelativePath(entry) ? null : "must be a relative path inside the project";
}

/** F row 5: reads the optional profile; `{status: "read", path, limits, generated, overridden}` when valid, `{status: "ignored", ...}` when not, `{status: "absent"}` when missing. */
export function readCheckProfile(rootDir) {
  const read = readOptionalJson(rootDir, CHECK_PROFILE_PATH);
  if (read.status !== "read") return read;
  const { value } = read;
  const errors = [];
  closedKeyErrors(value, ["version", "thresholds", "generated"], "", errors);
  versionErrors(value, errors);
  const limits = { contextCost: {}, moduleReport: {} };
  let overridden = 0;
  if (value.thresholds !== undefined && !isRecord(value.thresholds)) errors.push("thresholds must be an object");
  else if (value.thresholds !== undefined) {
    closedKeyErrors(value.thresholds, Object.keys(THRESHOLD_GROUPS), "thresholds.", errors);
    for (const [group, defaults] of Object.entries(THRESHOLD_GROUPS)) {
      const given = value.thresholds[group];
      if (given === undefined) continue;
      if (!isRecord(given)) { errors.push(`thresholds.${group} must be an object`); continue; }
      closedKeyErrors(given, Object.keys(defaults), `thresholds.${group}.`, errors);
      for (const [key, number] of Object.entries(given)) {
        if (!Object.hasOwn(defaults, key)) continue;
        if (typeof number !== "number" || !Number.isFinite(number) || number <= 0 || (key === "outlierMinimumShare" && number > 1)) errors.push(`thresholds.${group}.${key} must be a positive number${key === "outlierMinimumShare" ? " not above 1" : ""}`);
        else { limits[group][key] = number; overridden += 1; }
      }
    }
  }
  const generated = { paths: [], directories: [], suffixes: [] };
  if (value.generated !== undefined && !isRecord(value.generated)) errors.push("generated must be an object");
  else if (value.generated !== undefined) {
    closedKeyErrors(value.generated, GENERATED_LISTS, "generated.", errors);
    for (const list of GENERATED_LISTS) {
      const entries = value.generated[list];
      if (entries === undefined) continue;
      if (!Array.isArray(entries) || entries.length > GENERATED_LIST_MAX) { errors.push(`generated.${list} must be a list of at most ${GENERATED_LIST_MAX} entries`); continue; }
      entries.forEach((entry, index) => {
        const problem = generatedEntryProblem(list, entry);
        if (problem) errors.push(`generated.${list}[${index}] ${problem}`);
        else generated[list].push(list === "directories" ? entry.replace(/\/+$/u, "") : entry);
      });
    }
  }
  return errors.length > 0 ? ignoredFile(CHECK_PROFILE_PATH, errors) : { status: "read", path: CHECK_PROFILE_PATH, limits, generated, overridden };
}

/** F row 5: a file is generated when it is a listed path, lies under a listed directory (a whole path segment, not a name prefix) or ends with a listed suffix. */
function generatedMatcher(generated) {
  const paths = new Set(generated.paths);
  const directories = generated.directories.map((entry) => `${entry}/`);
  return (file) => paths.has(file) || directories.some((entry) => file.startsWith(entry)) || generated.suffixes.some((suffix) => file.endsWith(suffix));
}

/** F row 6: reads the optional edge list `{version, edges: [{from, to, evidence}]}`; `from` is the importing module, `to` the module it uses, `evidence` one file of the importer. */
export function readDependencyEdges(rootDir) {
  const read = readOptionalJson(rootDir, DEPENDENCY_EDGES_PATH);
  if (read.status !== "read") return read;
  const { value } = read;
  const errors = [];
  closedKeyErrors(value, ["version", "edges"], "", errors);
  versionErrors(value, errors);
  const edges = [];
  if (!Array.isArray(value.edges)) errors.push("edges must be a list");
  else {
    value.edges.forEach((entry, index) => {
      if (!exactKeys(entry, ["from", "to", "evidence"])) { errors.push(`edges[${index}] must be {from, to, evidence}`); return; }
      const before = errors.length;
      for (const key of ["from", "to"]) if (!nonEmpty(entry[key])) errors.push(`edges[${index}].${key} must be a non-empty string`);
      if (!isPlainRelativePath(entry.evidence)) errors.push(`edges[${index}].evidence must be a relative path inside the project`);
      if (errors.length === before) edges.push({ from: entry.from, to: entry.to, evidence: entry.evidence });
    });
  }
  return errors.length > 0 ? ignoredFile(DEPENDENCY_EDGES_PATH, errors) : { status: "read", path: DEPENDENCY_EDGES_PATH, edges };
}

/** F row 6: the distinct edges between two different modules that are NOT in the importing module's allowedDependencies, each with its evidence file; an edge naming a module the map lacks is only counted. */
function dependencyEdgesReport(read, modules) {
  if (read.status === "ignored") return { status: "ignored", path: read.path, errors: read.errors };
  const byId = new Map(modules.map((mod) => [mod.id, mod]));
  const seen = new Set();
  const open = [];
  let declared = 0;
  let unknownModules = 0;
  for (const edge of read.edges) {
    const key = JSON.stringify([edge.from, edge.to, edge.evidence]);
    if (edge.from === edge.to || seen.has(key)) continue;
    seen.add(key);
    const caller = byId.get(edge.from);
    if (!caller || !byId.has(edge.to)) unknownModules += 1;
    else if ((caller.allowedDependencies ?? []).includes(edge.to)) declared += 1;
    else open.push(edge);
  }
  open.sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to) || a.evidence.localeCompare(b.evidence));
  const perModule = new Map();
  for (const edge of open) perModule.set(edge.from, (perModule.get(edge.from) ?? 0) + 1);
  return { status: "applied", path: read.path, errors: [], edges: seen.size, declared, unknownModules, open: open.length,
    modules: [...perModule].map(([id, count]) => ({ id, open: count })), entries: open.slice(0, DEPENDENCY_EDGES_LISTED) };
}

const guardedRead = (relPath, read) => { try { return read(); } catch { return ignoredFile(relPath, ["cannot be applied"]); } };

/** The context report of a measured check, or null when it cannot be built: a report never fails a run. */
function contextReportOrNull(root, measured) {
  if (!measured) return null;
  try {
    const profile = guardedRead(CHECK_PROFILE_PATH, () => readCheckProfile(root));
    const edges = guardedRead(DEPENDENCY_EDGES_PATH, () => readDependencyEdges(root));
    const applied = profile.status === "read";
    const isGenerated = applied ? generatedMatcher(profile.generated) : () => false;
    const view = applied ? { ...measured, rows: measured.rows.filter((row) => !isGenerated(row.file)), excluded: (file) => measured.excluded(file) || isGenerated(file) } : measured;
    const contextLimits = { ...CONTEXT_COST_THRESHOLDS, ...(applied ? profile.limits.contextCost : {}) };
    const moduleLimits = { ...MODULE_REPORT_THRESHOLDS, ...(applied ? profile.limits.moduleReport : {}) };
    const sizes = mapFileSizes(root, measured.modules);
    return {
      contextCost: contextCost(root, view, sizes, contextLimits),
      moduleReport: moduleReport(measured.modules, view.rows, sizes, moduleLimits, contextLimits.conceptFileBytes),
      contractBypass: contractBypassReport(measured),
      ...(profile.status === "absent" ? {} : { checkProfile: applied
        ? { status: "applied", path: profile.path, errors: [], thresholdsOverridden: profile.overridden, generatedSourceFiles: measured.rows.length - view.rows.length }
        : { status: "ignored", path: profile.path, errors: profile.errors } }),
      ...(edges.status === "absent" ? {} : { dependencyEdges: dependencyEdgesReport(edges, measured.modules) }),
    };
  } catch { return null; }
}

// F change 9: the text for people. Counts and the first findings come first; the full list stays in the JSON.
const ruleTally = (violations) => BOUNDARY_RULES.map((rule) => [rule, violations.filter((violation) => violation.rule === rule).length]).filter(([, count]) => count > 0).map(([rule, count]) => `${rule} ${count}`).join(", ");

function findingLines(violations, { indent, bullet, moreHint }) {
  const shown = violations.slice(0, FIRST_FINDINGS_SHOWN).map((violation) => `${indent}${bullet}[${violation.rule}] ${violation.detail}`);
  const more = violations.length - shown.length;
  return more > 0 ? [...shown, `${indent}... and ${plural(more, "more finding", "more findings")}; ${moreHint}`] : shown;
}

function distributionLines(distribution, indent) {
  const stats = (values) => ["p50", "p75", "p90", "p95", "p99", "max"].map((key) => `${key} ${values[key]}`).join(", ");
  return [["hand-written source", distribution?.handWritten], ["tests", distribution?.tests]].filter(([, population]) => population?.files > 0)
    .map(([name, population]) => `${indent}${name}: ${plural(population.files, "file", "files")}; lines ${stats(population.lines)}; bytes ${stats(population.bytes)}`);
}

function contextSummaryLines(report, indent) {
  if (!report) return [];
  const { contextCost: cost, moduleReport: modules } = report;
  const lines = [];
  if (cost.open > 0) {
    const kinds = Object.entries(cost.counts).filter(([, count]) => count > 0).map(([kind, count]) => `${kind} ${count}`).join(", ");
    lines.push(`${indent}report-only ${CONTEXT_COST_CLASS_ID}: ${plural(cost.open, "entry", "entries")} over a threshold (${kinds})`);
    for (const entry of cost.entries.slice(0, CONTEXT_ENTRIES_SHOWN)) lines.push(`${indent}  ${entry.kind} ${entry.path}: ${entry.bytes} bytes, over ${entry.threshold}`);
    if (cost.open > CONTEXT_ENTRIES_SHOWN) lines.push(`${indent}  ... and ${cost.open - CONTEXT_ENTRIES_SHOWN} more; the JSON lists the ${CONTEXT_COST_LARGEST_LISTED} largest`);
  }
  const flagged = modules.modules.filter((row) => row.flags.length > 0);
  for (const row of flagged.slice(0, MODULE_FLAGS_SHOWN)) lines.push(`${indent}report-only module ${row.id}: ${row.flags.join(", ")} (${row.share.bytes} per cent of the hand-written source)`);
  if (flagged.length > MODULE_FLAGS_SHOWN) lines.push(`${indent}... and ${flagged.length - MODULE_FLAGS_SHOWN} more flagged modules in the JSON`);
  const bypass = report.contractBypass;
  if (bypass?.open > 0) {
    const named = bypass.modules.slice(0, CONTRACT_BYPASS_MODULES_IN_TEXT).map((row) => `${row.id} ${row.imports}`).join(", ");
    const more = bypass.modules.length > CONTRACT_BYPASS_MODULES_IN_TEXT ? `, and ${bypass.modules.length - CONTRACT_BYPASS_MODULES_IN_TEXT} more modules in the JSON` : "";
    const [first] = bypass.modules[0].examples;
    lines.push(`${indent}report-only contract-bypass: ${plural(bypass.open, "import reaches", "imports reach")} a file outside the public contracts of an allowed dependency (${named}${more}); first: ${first.file} -> ${first.target} (${first.module})`);
  }
  // C33-AFF (section F rows 5 and 6): one line per optional file that is present; nothing when a file is absent.
  const firstError = (file) => `${file.errors[0]}${file.errors.length > 1 ? ` (and ${file.errors.length - 1} more in the JSON)` : ""}`;
  const profile = report.checkProfile;
  if (profile?.status === "ignored") lines.push(`${indent}report-only check-profile ignored: ${firstError(profile)}; the built-in thresholds apply`);
  else if (profile) lines.push(`${indent}check-profile applied: ${plural(profile.thresholdsOverridden, "threshold", "thresholds")} overridden, ${plural(profile.generatedSourceFiles, "source file", "source files")} marked generated for the reports`);
  const edges = report.dependencyEdges;
  if (edges?.status === "ignored") lines.push(`${indent}report-only dependency-edges ignored: ${firstError(edges)}; no edge is reported`);
  else if (edges?.open > 0) {
    const named = edges.modules.slice(0, DEPENDENCY_EDGE_MODULES_IN_TEXT).map((row) => `${row.id} ${row.open}`).join(", ");
    const more = edges.modules.length > DEPENDENCY_EDGE_MODULES_IN_TEXT ? `, and ${edges.modules.length - DEPENDENCY_EDGE_MODULES_IN_TEXT} more modules in the JSON` : "";
    const [first] = edges.entries;
    lines.push(`${indent}report-only dependency-edges: ${plural(edges.open, "edge is", "edges are")} not in the allowedDependencies of the importing module (${named}${more}); first: ${first.from} -> ${first.to}, evidence ${first.evidence}`);
  }
  return lines;
}

function headCandidate(rootDir) {
  const result = spawnSync("git", ["rev-parse", "HEAD"], { cwd: rootDir, encoding: "utf8" });
  const commit = result.status === 0 ? result.stdout.trim() : "";
  return /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/u.test(commit) ? commit : null;
}

function boundaryVerdictLabel(rootDir, status, deps, reportOnlyOpen = []) {
  let candidate = null;
  try { candidate = (deps.readCandidate ?? headCandidate)(rootDir) ?? null; } catch { candidate = null; }
  return architectureVerdictLabel({
    source: "architecture-boundary-check", verdict: status, candidate, observedAt: (deps.now ? deps.now() : new Date()).toISOString(),
    scope: `boundary rules ${BOUNDARY_RULES.join(", ")}; tracked tree against architecture/map`, effect: "blocking",
    currency: candidate === null ? "unobserved" : "current", reportOnlyOpen,
  });
}

/**
 * Checks the tracked tree against the map. `deps.listFiles(rootDir)`, `deps.readFile(abs)`, `deps.readCandidate(rootDir)` and
 * `deps.now()` are injectable for tests.
 */
export function checkArchitectureBoundaries({ rootDir = process.cwd(), sourceExtensions = DEFAULT_SOURCE_EXTENSIONS } = {}, deps = {}) {
  const root = path.resolve(rootDir);
  const base = { schema: BOUNDARY_CHECK_SCHEMA, rules: BOUNDARY_RULES, coverage: BOUNDARY_COVERAGE };
  if (!existsSync(path.join(root, "architecture/map"))) {
    return { ...base, status: "not-applicable", reason: "no architecture/map in this project", violations: [] };
  }
  const bundle = loadMapBundle(root);
  if (!bundle.ok) return { ...base, status: "map-invalid", errors: bundle.errors, violations: [] };
  const policyRead = (deps.readPolicy ?? readBoundaryPolicy)(root);
  if (!policyRead.ok) return { ...base, status: "policy-invalid", errors: policyRead.errors, violations: [] };
  // C32: the files the Pipeline itself keeps in a consumer project belong to no module for the direct CLI call exactly as for Verify, so both give one answer (they differed before).
  const policy = { ...policyRead.policy, excludedPaths: [...policyRead.policy.excludedPaths, ...MANAGED_EXCLUSIONS] };
  const listed = (deps.listFiles ?? trackedFiles)(root);
  if (listed === null) return { ...base, status: "unavailable", reason: "git ls-files failed; the check needs a Git work tree", violations: [] };
  const readFile = deps.readFile ?? ((abs) => readFileSync(abs, "utf8"));
  const keepUnowned = new Set(policy.exceptions.filter((entry) => entry.rule === "unowned-path").map((entry) => entry.path));
  const extensions = new Set(sourceExtensions);
  const { sources, violations: observed, usage, edges, analyzedEdges, reaches, rows, excluded, excludedSources, sharedGlobals } = observe(root, bundle.modules, policy, listed, readFile, extensions, keepUnowned, admittedModulePairs(policy, root, deps.activeDesign));

  const { violations, excepted, used } = applyAcceptedExceptions(observed, policy);
  // C68-D10 step B (AC-239): the per-module ratchet over the contract-bypass report below. A project that recorded no baseline is not checked; growth, or a baseline edited by hand, is a finding on the baseline file
  // and no policy exception covers it (a ratchet lowers by the record route, it is never excepted).
  const bypassBaseline = readContractBypassBaseline(root);
  if (bypassBaseline.status !== "not-recorded") {
    const ratchet = evaluateContractBypassRatchet(contractBypassReport({ listed, modules: bundle.modules, reaches }, true), bypassBaseline);
    for (const row of ratchet.growth) {
      violations.push({ file: CONTRACT_BYPASS_BASELINE_PATH, module: row.module, rule: "contract-bypass-growth",
        detail: `module ${row.module} grew from its recorded ${row.recorded} to ${row.current} imports past the public contracts of an allowed dependency; import the contract file, or add the file to the dependency's publicContracts, rather than raise the ratchet` });
    }
    for (const error of ratchet.errors ?? []) violations.push({ file: CONTRACT_BYPASS_BASELINE_PATH, module: null, rule: "contract-bypass-growth", detail: error });
  }
  // An exception no violation used any more (fixed, removed, or now under the bound) can be dropped; never a failure.
  const staleExceptions = policy.exceptions
    .filter((entry) => !used.has(exceptionKey(entry.rule, entry.path, entry.target ?? null)))
    .map((entry) => ({ rule: entry.rule, path: entry.path, ...(entry.target ? { target: entry.target } : {}) }));
  // C71-E (W12) + C93-W2-5 (GAP-11): modules coupled through a shared global, or >=2 modules with declared dependencies and 0 analyzed edges, are unverified (exit 0); real findings stay `findings`.
  const zeroEdges = usage.size >= 2 && analyzedEdges === 0;
  const zeroEdgesUnverified = zeroEdges && bundle.modules.some((mod) => Array.isArray(mod.allowedDependencies) && mod.allowedDependencies.length > 0);
  const status = violations.length ? "findings" : (sharedGlobals.length || zeroEdgesUnverified) ? "unverified" : "pass";
  const zeroEdgesDetail = zeroEdgesUnverified ? `0 import/script edges analyzed across ${usage.size} modules with declared dependencies` : null;
  const unconfirmedDetails = [
    ...(sharedGlobals.length > 0 ? [`${plural(sharedGlobals.length, "unverified shared-global coupling edge", "unverified shared-global coupling edges")} not covered by static import checks`] : []),
    ...(zeroEdgesDetail ? [zeroEdgesDetail] : []),
  ];
  const unconfirmedOpen = unconfirmedDetails.length > 0
    ? [{ classId: "unconfirmed-boundary-edge", open: sharedGlobals.length + (zeroEdgesUnverified ? 1 : 0), detail: unconfirmedDetails.join("; ") }]
    : [];
  const openItems = [
    ...unconfirmedEdgeOpenItems(sharedGlobals),
    ...(zeroEdgesDetail ? [{ kind: "unconfirmed-boundary-edge", edge: "zero-analyzed-edges", detail: zeroEdgesDetail, confirmedBy: UNCONFIRMED_EDGE_CONFIRMED_BY }] : []),
  ];
  const lineBoundWarnings = collectLineBoundWarnings(rows.filter((row) => !isTestOrSupportFile(row.file)), policy.lineBound);
  return {
    ...base,
    status,
    ...(zeroEdges ? { edgeCoverage: "zero-edges-unverified" } : {}),
    ...(sharedGlobals.length ? { sharedGlobals } : {}),
    ...(openItems.length ? { openItems } : {}),
    ...(lineBoundWarnings.length ? { lineBoundWarnings } : {}),
    // CGF-08/CGF-23: this check blocks, over the tracked tree at one candidate. A candidate it cannot read leaves the verdict unobserved,
    // never "current". measureArchitecture adds the open report-only classes (the size budgets) beside it.
    verdict: boundaryVerdictLabel(root, status, deps, unconfirmedOpen),
    policy: { lineBound: policy.lineBound, excludedPaths: policy.excludedPaths.length, exceptions: policy.exceptions.length, source: policy.source },
    counts: { sourceFiles: sources.length, modules: bundle.modules.length, violations: violations.length, excepted },
    sizeDistribution: sizeDistribution(rows, excludedSources), // C33-AFA, additive and report only
    violations,
    staleExceptions,
    _observed: observed,
    _measured: { modules: bundle.modules, usage, edges, reaches, rows, listed, excluded, extensions },
  };
}

// C72 (Antigravity existing-repository report): the accepted exceptions of the boundary policy, applied by the check AND by the present-plan preview, so
// both give one verdict over one tree. An accepted over-line-bound entry passes only within its maxLines; past it, and every violation with no entry, stays a finding.
function applyAcceptedExceptions(observed, policy) {
  const accepted = new Map(policy.exceptions.map((entry) => [exceptionKey(entry.rule, entry.path, entry.target ?? null), entry]));
  const used = new Set();
  const violations = [];
  let excepted = 0;
  for (const violation of observed) {
    const key = exceptionKey(violation.rule, violation.file, violation.rule === "forbidden-dependency" ? violation.target : null);
    const entry = accepted.get(key);
    if (entry && (violation.rule !== "over-line-bound" || violation.lines <= entry.maxLines)) { used.add(key); excepted += 1; continue; }
    if (entry) {
      used.add(key);
      violations.push({ ...violation, detail: `${violation.detail}, and past its accepted ${entry.maxLines} lines in ${BOUNDARY_POLICY_PATH}; split it rather than raise the ratchet` });
      continue;
    }
    violations.push({ ...violation, detail: `${violation.detail}; fix it, or accept it in ${BOUNDARY_POLICY_PATH} exceptions with a reason` });
  }
  return { violations, excepted, used };
}

export const BOUNDARY_PREVIEW_SCHEMA = "pipeline.architecture-boundary-preview.v1";

/**
 * C28 (Windows greenfield run, backlog: 2026-11-11-no-read-only-preview-of-the-architecture-check-before-the-design-signature): the tracked tree checked against the PROPOSED
 * architecture design of a PRD, before the PO signs it. The real check reads the map, which exists only after the signature, so a session had to rebuild the guard's rule by hand to
 * know whether a design change would be enough, and every wrong guess cost a signature round. This uses the very same observation (`observe`: ownership, forbidden dependency, line bound)
 * with the modules of the PRD's design block, writes nothing and needs no signature. It is a preview, never an approval. C72: the accepted exceptions of the policy apply exactly as in
 * the check (an accepted, unchanged ratchet entry blocked present-plan forever in an adopted repository: no draft may shrink a rolled-out migration); `counts.observed` keeps the raw number.
 * A design block that is present but invalid is reported with its field (`design-invalid`), so present-plan refuses it before the signature instead of materialize after it.
 * `deps.readPrdModules(root, prd)`, `deps.readPolicy`, `deps.listFiles` and `deps.readFile` are injectable for tests.
 */
export function previewArchitectureBoundaries({ rootDir = process.cwd(), prd, sourceExtensions = DEFAULT_SOURCE_EXTENSIONS } = {}, deps = {}) {
  const root = path.resolve(rootDir);
  const base = { schema: BOUNDARY_PREVIEW_SCHEMA, rules: BOUNDARY_RULES, coverage: BOUNDARY_COVERAGE, scope: "preview against the PROPOSED architecture design of the PRD: not an approval, nothing is written, no signature is needed", prd: typeof prd === "string" ? prd : null };
  const design = (deps.readPrdModules ?? readPrdModules)(root, prd);
  if (design?.ok !== true || !Array.isArray(design.modules)) {
    const invalid = typeof design?.code === "string" && design.code.startsWith("ARCHITECTURE-DESIGN-") && design.code !== "ARCHITECTURE-DESIGN-PACKAGE-REQUIRED";
    const named = invalid ? { ...(design.field ? { field: design.field } : {}), ...(design.expected ? { expected: design.expected } : {}), ...(design.rejectedValue !== undefined ? { rejectedValue: design.rejectedValue } : {}) } : {};
    return { ...base, status: invalid ? "design-invalid" : "design-unavailable", code: design?.code ?? "PREVIEW-DESIGN-UNAVAILABLE", message: design?.message ?? "the PRD holds no readable architecture design block", ...named, violations: [] };
  }
  const policyRead = (deps.readPolicy ?? readBoundaryPolicy)(root);
  if (!policyRead.ok) return { ...base, status: "policy-invalid", errors: policyRead.errors, violations: [] };
  const policy = { ...policyRead.policy, excludedPaths: [...policyRead.policy.excludedPaths, ...MANAGED_EXCLUSIONS] };
  const listed = (deps.listFiles ?? trackedFiles)(root);
  if (listed === null) return { ...base, status: "unavailable", reason: "git ls-files failed; the preview needs a Git work tree", violations: [] };
  const readFile = deps.readFile ?? ((abs) => readFileSync(abs, "utf8"));
  const keepUnowned = new Set(policy.exceptions.filter((entry) => entry.rule === "unowned-path").map((entry) => entry.path));
  const { sources, violations: observed } = observe(root, design.modules, policy, listed, readFile, new Set(sourceExtensions), keepUnowned);
  const { violations, excepted } = applyAcceptedExceptions(observed, policy);
  return { ...base, status: violations.length ? "findings" : "pass", counts: { sourceFiles: sources.length, modules: design.modules.length, violations: violations.length, excepted, observed: observed.length }, violations };
}

// G20-36 (AC-108): what the Verify path measures on top of the check -- the real cross-module imports and the size of every
// module, next to the observation budgets. Files the Pipeline itself keeps in a consumer project belong to no module.
export const ARCHITECTURE_MEASUREMENT_SCHEMA = "pipeline.architecture-measurement.v1";
const MANAGED_EXCLUSIONS = Object.freeze([
  { pattern: CONSUMER_VERIFY_ADAPTER_PATH, reason: "the Pipeline's consumer Verify adapter, not project source" },
  { pattern: ".claude/**", reason: "Pipeline runtime files, not project source" },
]);

export function measureArchitecture({ rootDir = process.cwd(), sourceExtensions = DEFAULT_SOURCE_EXTENSIONS } = {}, deps = {}) {
  // The managed exclusions are applied by the check itself since C32; Verify and the direct call share them.
  const result = checkArchitectureBoundaries({ rootDir, sourceExtensions }, deps);
  const measured = result._measured;
  const publicOut = publicResult(result);
  if (!measured) return publicOut;
  const root = path.resolve(rootDir);
  const fitnessModel = loadFitnessModel(root);
  const advisory = evaluateSizeBudgets({ rootDir: root, inventory: measured.modules, fitnessModel });
  const bySize = (a, b) => (a.scope === b.scope ? 0 : a.scope === "file" ? -1 : 1) || String(a.path).localeCompare(String(b.path));
  const budget = { maxFileLines: advisory.budgets.maxFileLines, maxModuleLines: advisory.budgets.maxModuleLines };
  // CGF-23: the over-budget entries are an open report-only class; list them next to the (possibly passing) blocking verdict.
  const openBudgets = advisory.overBudget.length;
  // C33-AFA (AC-108, F change 2): `context-cost` is a second report-only class beside it. The label already validates and prints any class; the boundary verdict is read back only by the
  // Verify output's architecture projection (verify-evidence-producer.mjs), which prints it as text beside the gate and never as the gate.
  const context = contextReportOrNull(root, measured);
  const openContext = context?.contextCost.open ?? 0;
  const reportOnlyOpen = [
    ...(publicOut.verdict?.reportOnlyOpen ?? []),
    ...(openBudgets === 0 ? [] : [{ classId: "size-budget", open: openBudgets, detail: `${openBudgets} over-budget entries, advisory` }]),
    ...(openContext === 0 ? [] : [{ classId: CONTEXT_COST_CLASS_ID, open: openContext, detail: `${plural(openContext, "entry", "entries")} over a context-cost threshold, report only` }]),
  ];
  const verdict = reportOnlyOpen.length === 0 ? publicOut.verdict : architectureVerdictLabel({ ...publicOut.verdict, reportOnlyOpen });
  return {
    ...publicOut,
    verdict,
    measurement: {
      schema: ARCHITECTURE_MEASUREMENT_SCHEMA,
      budgets: { ...budget, source: fitnessModel?.sizeBudgets && typeof fitnessModel.sizeBudgets === "object" ? "fitness-model" : "default" },
      modules: measured.modules.map((mod) => ({
        id: mod.id,
        ownedPaths: mod.ownedPaths ?? [],
        sourceFiles: measured.usage.get(mod.id)?.files ?? 0,
        sourceLines: measured.usage.get(mod.id)?.lines ?? 0,
        measuredDependencies: [...(measured.edges.get(mod.id) ?? [])].sort(),
        allowedDependencies: [...(mod.allowedDependencies ?? [])].sort(),
        budget,
        overBudget: advisory.overBudget.filter((entry) => entry.module === mod.id).map(({ scope, path: file, lines, budget: limit }) => ({ scope, path: file, lines, budget: limit })).sort(bySize),
      })),
      context, // C33-AFA, additive and report only: { contextCost, moduleReport }, or null when it could not be built
    },
  };
}

/** A first policy that accepts every current violation, ready to be committed and then ratcheted down. */
export function proposeBoundaryPolicy(result, { lineBound = DEFAULT_LINE_BOUND, excludedPaths = [], reason } = {}) {
  const why = reason ?? "accepted when the boundary check was adopted; fix it and remove this entry";
  return {
    schema: BOUNDARY_POLICY_SCHEMA,
    lineBound,
    excludedPaths,
    exceptions: (result._observed ?? []).map((violation) => ({
      rule: violation.rule,
      path: violation.file,
      ...(violation.rule === "forbidden-dependency" ? { target: violation.target } : {}),
      ...(violation.rule === "over-line-bound" ? { maxLines: violation.lines } : {}),
      reason: violation.rule === "forbidden-dependency" ? `${why}; a dependency the design intends is declared in the signed design's allowedDependencies, a later unplanned one needs the signed override (ADR-0096)` : why, // C72 B7
    })),
  };
}

// C75 L2 R-18 (PO tile 2026-12-02): an edge no import shows stays unconfirmed, and it is a NAMED open item for the Verify result and the acceptance, never a block.
export const UNCONFIRMED_EDGE_CONFIRMED_BY = "a static import between the two modules (so this check sees the edge) or a contract test that exercises the property from both sides";
function unconfirmedEdgeOpenItems(sharedGlobals) {
  return sharedGlobals.map((row) => ({ kind: "unconfirmed-boundary-edge", edge: `${row.root}.${row.property}`, writers: row.writers, readers: row.readers, confirmedBy: UNCONFIRMED_EDGE_CONFIRMED_BY }));
}

/** C71-E: one line per property two modules share through a global object; the status is `unverified` (exit 0) when that is all there is. C75 L2 R-18: each line is an open item that names what would confirm it. */
function sharedGlobalLines(result, indent) {
  return (result.sharedGlobals ?? []).map((row) => `${indent}unverified coupling: ${row.root}.${row.property} is written in ${row.writers.join(", ")} and read in ${row.readers.join(", ")}; no import shows it, so this check cannot verify the boundary; this is an open item, not a block: confirm it with ${UNCONFIRMED_EDGE_CONFIRMED_BY}`);
}

export function exitCodeForBoundaryCheck(result) {
  if (result.status === "pass" || result.status === "not-applicable" || result.status === "unverified") return 0;
  if (result.status === "unavailable" || result.status === "design-unavailable" || result.status === "design-invalid") return 2;
  return 1;
}

function publicResult(result) {
  const { _observed, _measured, ...rest } = result;
  return rest;
}

// G20-36 (AC-108): the dispatcher the generated Verify adapter imports for the `baseline-architecture` suite (the producer passes this
// module's URL; no kernel file imports it). Every real cross-module import and every file outside the module that owns it is a finding with
// its module and file; the observation budgets are reported per module (advisory). A project without an architecture map is not applicable.
export function runConsumerVerifyCheck(check) {
  if (check !== "architecture") { console.error(`unknown architecture Verify check: ${check}`); return 1; }
  const result = measureArchitecture({ rootDir: process.cwd() });
  console.log(JSON.stringify(result));
  // F change 9: the counts first, then the first findings; the JSON line above holds the full list and is unchanged.
  const violations = result.violations ?? [];
  if (violations.length > 0) console.error(`architecture check ${result.status}: ${plural(violations.length, "violation", "violations")} (${ruleTally(violations)})`);
  for (const line of findingLines(violations, { indent: "", bullet: "", moreHint: "the full list is the JSON line above" })) console.error(line);
  for (const line of contextSummaryLines(result.measurement?.context, "")) console.error(line);
  for (const line of result.errors ?? []) console.error(line);
  for (const line of sharedGlobalLines(result, "")) console.error(line);
  for (const line of lineBoundWarningLines(result.lineBoundWarnings, "")) console.error(line);
  if (result.edgeCoverage === "zero-edges-unverified") {
    const activeModules = result.measurement.modules.filter((m) => m.sourceFiles > 0).length;
    console.error(`warning: 0 import/script edges analyzed across ${activeModules} modules; global/runtime wiring was NOT verified`);
  }
  if (result.reason && result.status !== "not-applicable") console.error(result.reason);
  const code = exitCodeForBoundaryCheck(result);
  if (code !== 0) {
    console.error(`architecture check ${result.status}: fix the code or declare the module, path or dependency in architecture/map; an existing, accepted state is recorded once with: node ${fileURLToPath(import.meta.url)} --root . --write-policy`);
  }
  return code === 0 ? 0 : 1;
}

function runCli(argv) {
  let rootDir = process.cwd();
  let json = false;
  let writePolicy = false;
  let previewPrd = null;
  let recordBypass = false;
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--root" && argv[index + 1]) rootDir = argv[++index];
    else if (argv[index] === "--json") json = true;
    else if (argv[index] === "--write-policy") writePolicy = true;
    else if (argv[index] === "--record-contract-bypass-baseline") recordBypass = true;
    else if (argv[index] === "--preview-prd" && argv[index + 1]) previewPrd = argv[++index];
    else {
      process.stderr.write("usage: architecture-boundary-check.mjs [--root <dir>] [--json] [--write-policy | --record-contract-bypass-baseline | --preview-prd <repo-relative PRD path>]\n");
      return 2;
    }
  }
  if (recordBypass) {
    if (writePolicy || previewPrd !== null) { process.stderr.write("--record-contract-bypass-baseline writes only the contract-bypass baseline and excludes --write-policy and --preview-prd\n"); return 2; }
    const observed = checkArchitectureBoundaries({ rootDir });
    if (!observed._measured) { process.stderr.write(`no baseline recorded: the check is ${observed.status}\n`); return exitCodeForBoundaryCheck(observed) || 1; }
    const recorded = recordContractBypassBaseline(path.resolve(rootDir), contractBypassReport(observed._measured, true));
    if (!recorded.ok) { process.stderr.write(`no baseline recorded: ${recorded.reason}\n`); return 1; }
    process.stdout.write(`${recorded.status === "written" ? "recorded" : "kept"} ${CONTRACT_BYPASS_BASELINE_PATH} contract-bypass counts: ${JSON.stringify(recorded.counts)}\n`);
    return 0;
  }
  if (previewPrd !== null) {
    if (writePolicy) { process.stderr.write("--preview-prd writes nothing and excludes --write-policy\n"); return 2; }
    const preview = previewArchitectureBoundaries({ rootDir, prd: previewPrd });
    if (json) process.stdout.write(`${JSON.stringify(preview, null, 2)}\n`);
    else {
      process.stdout.write(`Architecture boundary PREVIEW against the proposed design of ${previewPrd}: ${preview.status}${preview.counts ? ` (${preview.counts.sourceFiles} source files, ${preview.counts.modules} modules, ${preview.counts.violations} violations)` : ""}\n`);
      process.stdout.write(`  ${preview.scope}\n`);
      if (preview.message) process.stdout.write(`  - ${preview.code}: ${preview.message}\n`);
      for (const line of preview.errors ?? []) process.stdout.write(`  - ${line}\n`);
      if (preview.reason) process.stdout.write(`  - ${preview.reason}\n`);
      for (const line of findingLines(preview.violations, { indent: "  ", bullet: "- ", moreHint: "the full list is in --json" })) process.stdout.write(`${line}\n`);
      process.stdout.write(`  ${BOUNDARY_COVERAGE}\n`);
    }
    return exitCodeForBoundaryCheck(preview);
  }
  if (writePolicy) {
    const target = path.join(path.resolve(rootDir), BOUNDARY_POLICY_PATH);
    if (existsSync(target)) {
      process.stderr.write(`${BOUNDARY_POLICY_PATH} exists; edit it, it is never overwritten\n`);
      return 1;
    }
    const observed = checkArchitectureBoundaries({ rootDir }, { readPolicy: () => ({ ok: true, policy: defaultBoundaryPolicy() }) });
    if (!Array.isArray(observed._observed)) {
      process.stderr.write(`no policy written: the check is ${observed.status}\n`);
      return exitCodeForBoundaryCheck(observed) || 1;
    }
    writeFileSync(target, `${JSON.stringify(proposeBoundaryPolicy(observed), null, 2)}\n`, { flag: "wx" });
    process.stdout.write(`wrote ${BOUNDARY_POLICY_PATH} accepting ${observed._observed.length} current violation(s); commit it, then remove entries as they are fixed\n`);
    return 0;
  }
  const result = checkArchitectureBoundaries({ rootDir });
  if (json) process.stdout.write(`${JSON.stringify(publicResult(result), null, 2)}\n`);
  else {
    process.stdout.write(`Architecture boundary check: ${result.status}${result.counts ? ` (${result.counts.sourceFiles} source files, ${result.counts.violations} violations, ${result.counts.excepted} accepted)` : ""}\n`);
    // F change 9: the counts first, then the first findings, then the size and report-only summary; the full list stays in --json.
    if (result.violations.length > 0) process.stdout.write(`  by rule: ${ruleTally(result.violations)}\n`);
    for (const line of result.errors ?? []) process.stdout.write(`  - ${line}\n`);
    if (result.reason) process.stdout.write(`  - ${result.reason}\n`);
    for (const line of sharedGlobalLines(result, "  ")) process.stdout.write(`${line}\n`);
    for (const line of lineBoundWarningLines(result.lineBoundWarnings, "  ")) process.stdout.write(`${line}\n`);
    const text = [
      ...findingLines(result.violations, { indent: "  ", bullet: "- ", moreHint: "the full list is in --json" }),
      ...distributionLines(result.sizeDistribution, "  "),
      ...contextSummaryLines(contextReportOrNull(path.resolve(rootDir), result._measured), "  "),
    ];
    for (const line of text) process.stdout.write(`${line}\n`);
    if (result.edgeCoverage === "zero-edges-unverified") {
      process.stdout.write(`  warning: 0 import/script edges analyzed across ${result._measured.usage.size} modules; global/runtime wiring was NOT verified\n`);
    }
    process.stdout.write(`  ${BOUNDARY_COVERAGE}\n`);
  }
  return exitCodeForBoundaryCheck(result);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  process.exitCode = runCli(process.argv.slice(2));
}
