// SPDX-License-Identifier: SUL-1.0
// FB3-PF-54 first stage (D56 (1)): the map checked over the whole tracked tree. Each case builds a
// real Git fixture and drives the real loader, so a rule is proved against what `git ls-files` lists.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  BOUNDARY_POLICY_PATH,
  BOUNDARY_POLICY_SCHEMA,
  DEFAULT_LINE_BOUND,
  checkArchitectureBoundaries,
  exitCodeForBoundaryCheck,
  extractScriptSources,
  measureArchitecture,
  owningModules,
  previewArchitectureBoundaries,
} from "./architecture-boundary-check.mjs";
import { extractJsImports } from "./architecture-fitness.mjs";

const SCRIPT = fileURLToPath(new URL("./architecture-boundary-check.mjs", import.meta.url));
const roots = [];
after(() => { for (const root of roots) rmSync(root, { recursive: true, force: true }); });

function concept(id, ownedPaths, allowedDependencies = [], entryPoints = [], contracts = []) {
  const list = (values) => (values.length ? `\n${values.map((value) => `  - ${value}`).join("\n")}` : " []");
  return `---\ntype: Governed Module\nid: ${id}\nresponsibility: ${id} module\nnonResponsibilities: []\nownedPaths:${list(ownedPaths)}\npublicContracts:${list(contracts)}\nallowedDependencies:${list(allowedDependencies)}\nauthorityEffects: []\nverificationEntryPoints:${list(entryPoints)}\nadrReferences: []\n---\n\n# ${id}\n`;
}

function fixture({ modules = { app: ["src/app/**"], lib: ["src/lib/**"] }, deps = { app: ["lib"] }, entries = {}, contracts = {}, files = {}, policy = null, map = true } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "arch-boundary-"));
  roots.push(root);
  const write = (rel, text) => { mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); writeFileSync(path.join(root, rel), text); };
  if (map) {
    write("architecture/map/index.md", "# Map\n");
    for (const [id, owned] of Object.entries(modules)) write(`architecture/map/${id}.md`, concept(id, owned, deps[id] ?? [], entries[id] ?? [], contracts[id] ?? []));
  }
  for (const [rel, text] of Object.entries(files)) write(rel, text);
  if (policy) write(BOUNDARY_POLICY_PATH, JSON.stringify(policy));
  const git = (...args) => assert.equal(spawnSync("git", args, { cwd: root, encoding: "utf8" }).status, 0, args.join(" "));
  git("init", "-q");
  git("add", "-A");
  return root;
}

const lines = (count) => `${Array.from({ length: count }, (_unused, index) => `// ${index}`).join("\n")}\n`;
const rules = (result) => result.violations.map((violation) => [violation.rule, violation.file, violation.target ?? null]);

// R1 (candidate 33, architecture remediation plan B.5): the layering of this plugin is inverted in 56 lib files that import code from
// scripts/ or hooks/. The list below only SHRINKS. A new offender fails this case (move the shared code into lib/ instead), and a listed file
// that no longer imports scripts/ or hooks/ must be deleted from the list, so the list is a self-pruning copy of a live fact and is removed
// when the declared module graph enforces the layer order. Files directly in lib/ only; tests, fixtures and test helpers are not counted.
const LIB_INVERSION_OFFENDERS = Object.freeze([
  "analysis-run.mjs", "answered-intake-values.mjs", "architecture-adoption-authority.mjs", "architecture-adoption-orientation.mjs",
  "architecture-design.mjs", "architecture-effective-decisions.mjs", "architecture-entry-readiness.mjs", "calibration-verify-commit-transition.mjs",
  "chat-gate-ceremony.mjs", "close-authorship-record.mjs", "close-chain-guide.mjs", "codex-native-critic-tools.mjs",
  "codex-onboarding-app-server.mjs", "commit-worktree-dependencies.mjs", "critic-accepted-contract.mjs", "critic-course-admission.mjs",
  "critic-diagnostic-producer.mjs", "critic-evidence-carry.mjs", "critic-generic-batch.mjs", "critic-lifecycle-admission.mjs",
  "critic-review-lineage.mjs", "critic-verify-lifecycle.mjs", "critic-verify-readiness.mjs", "current-session-artifact-export.mjs",
  "design-readiness-host-evidence.mjs", "dispatch-briefing-route-record.mjs", "dispatch-budget-launch-observation.mjs", "doc-reader-plan-scope.mjs",
  "evidence-carry-forward-reader.mjs", "feature-close-audit-executor.mjs", "feature-package-registration.mjs", "gate-definition-changes.mjs",
  "historical-fresh-review-admission.mjs", "human-guard-override.mjs", "human-terminal-action-catalog.mjs", "maintenance-delivery.mjs",
  "native-critic-export-admission.mjs", "native-goldfish-host-finalizer.mjs", "native-goldfish-host-state.mjs", "onboarding-continuity.mjs",
  "portable-agy-authorship-export.mjs", "project-onboarding-ready-gate.mjs", "project-onboarding-v3.mjs", "protected-test-paths.mjs",
  "publication-readback-stop.mjs", "read-command-diagnosis.mjs", "rebase-authority.mjs", "rebind-approval.mjs", "rigor-lifecycle.mjs",
  "sandboxed-readonly-duty.mjs", "session-authority-observers.mjs", "session-authority-registry.mjs", "session-power-owned-lifecycle.mjs",
  "session-requester-bridge-owner-route.mjs", "transfer-classification.mjs", "writer-commit-capability.mjs",
]);

test("R1 no new file directly in lib/ imports scripts/ or hooks/, and a listed file that stopped doing so leaves the list", () => {
  const libDir = path.join(fileURLToPath(new URL("..", import.meta.url)), "lib");
  const found = readdirSync(libDir)
    .filter((name) => name.endsWith(".mjs") && !name.includes(".test.") && !name.includes("fixture") && !name.startsWith("test-"))
    .filter((name) => [...new Set(extractJsImports(readFileSync(path.join(libDir, name), "utf8")))].some((spec) => /^\.\.\/(scripts|hooks)\//u.test(spec)))
    .sort();
  const listed = [...LIB_INVERSION_OFFENDERS];
  const added = found.filter((name) => !listed.includes(name));
  const gone = listed.filter((name) => !found.includes(name));
  assert.deepEqual(added, [], `lib/ file(s) now import scripts/ or hooks/ (move the shared code into lib/ instead): ${added.join(", ")}`);
  assert.deepEqual(gone, [], `lib/ file(s) no longer import scripts/ or hooks/ (delete them from LIB_INVERSION_OFFENDERS): ${gone.join(", ")}`);
});

test("ABC01 a project without an architecture map is not-applicable, never failed", () => {
  const result = checkArchitectureBoundaries({ rootDir: fixture({ map: false, files: { "src/x.mjs": "export {};\n" } }) });
  assert.equal(result.status, "not-applicable");
  assert.equal(exitCodeForBoundaryCheck(result), 0);
});

test("ABC13 every verdict states what the check does not see, in the result and on the human output", () => {
  const root = fixture({ files: { "src/app/main.mjs": "export {};\n", "src/lib/x.mjs": "export {};\n" } });
  const result = checkArchitectureBoundaries({ rootDir: root });
  // QG-04 restatement (candidate 32, Codex greenfield report): the local <script src> of an HTML file is now read, so it leaves the list of what is not seen.
  assert.match(result.coverage, /the local <script src> of HTML files that belong to a module\. Not seen: runtime or browser globals, CSS references/u);
  const run = spawnSync(process.execPath, [SCRIPT, "--root", root], { encoding: "utf8" });
  assert.match(run.stdout, /Not seen: runtime or browser globals/u);
});

test("ABC02 owned files importing along allowedDependencies pass; docs and package imports are out of scope", () => {
  const root = fixture({ files: {
    "src/app/main.mjs": 'import { x } from "../lib/x.mjs";\nimport fs from "node:fs";\nimport y from "left-pad";\n',
    "src/lib/x.mjs": 'import "./y.mjs";\nexport const x = 1;\n',
    "src/lib/y.mjs": "export {};\n",
    "README.md": "not a source file\n",
  } });
  const result = checkArchitectureBoundaries({ rootDir: root });
  assert.equal(result.status, "pass", JSON.stringify(result.violations));
  assert.equal(result.counts.sourceFiles, 3);
});

test("ABC03 an unowned file, an equal-length tie and a forbidden import each name file, module and rule", () => {
  const root = fixture({
    modules: { app: ["src/app/**"], lib: ["src/lib/**"], shadow: ["src/lib/**"] },
    deps: { app: [] },
    files: {
      "tools/loose.mjs": "export {};\n",
      "src/lib/x.mjs": "export {};\n",
      "src/app/main.mjs": 'import { x } from "../lib/x.mjs";\n',
    },
  });
  const result = checkArchitectureBoundaries({ rootDir: root });
  assert.equal(result.status, "findings");
  assert.equal(exitCodeForBoundaryCheck(result), 1);
  assert.deepEqual(rules(result), [["ambiguous-ownership", "src/lib/x.mjs", null], ["unowned-path", "tools/loose.mjs", null]],
    "an import into an ambiguously owned file is reported once, as the ownership finding");
  const ambiguous = result.violations.find((violation) => violation.rule === "ambiguous-ownership");
  assert.equal(ambiguous.module, "lib, shadow");
});

test("ABC04 a forbidden import and an import that leaves the project are findings", () => {
  const root = fixture({
    deps: { app: [] },
    files: {
      "src/lib/x.mjs": 'import "../../../outside.mjs";\nexport const x = 1;\n',
      "src/app/main.mjs": 'import { x } from "../lib/x.mjs";\nconst late = await import("../lib/x.mjs");\n',
    },
  });
  const result = checkArchitectureBoundaries({ rootDir: root });
  assert.deepEqual(rules(result), [["forbidden-dependency", "src/app/main.mjs", "src/lib/x.mjs"], ["forbidden-dependency", "src/lib/x.mjs", "../outside.mjs"]]);
  assert.match(result.violations[0].detail, /module app imports src\/lib\/x\.mjs of module lib, which is not in its allowedDependencies \[\]/u);
});

test("ABC05 the longest ownership pattern wins, as resolveModuleForPath decides", () => {
  const modules = [{ id: "core", ownedPaths: ["src/**"] }, { id: "guard", ownedPaths: ["src/guard/**"] }];
  assert.deepEqual(owningModules("src/guard/a.mjs", modules).map((mod) => mod.id), ["guard"]);
  assert.deepEqual(owningModules("src/b.mjs", modules).map((mod) => mod.id), ["core"]);
  assert.deepEqual(owningModules("other/c.mjs", modules), []);
});

test("ABC06 the line bound applies by default and an exception is a ratchet at its recorded maxLines", () => {
  const big = { "src/lib/big.mjs": lines(DEFAULT_LINE_BOUND + 1) };
  const plain = checkArchitectureBoundaries({ rootDir: fixture({ files: big }) });
  assert.deepEqual(rules(plain), [["over-line-bound", "src/lib/big.mjs", null]]);
  assert.equal(plain.violations[0].lines, DEFAULT_LINE_BOUND + 1);
  assert.equal(plain.violations[0].module, "lib");

  const accept = (maxLines) => ({ schema: BOUNDARY_POLICY_SCHEMA, lineBound: DEFAULT_LINE_BOUND, exceptions: [{ rule: "over-line-bound", path: "src/lib/big.mjs", maxLines, reason: "adopted" }] });
  const held = checkArchitectureBoundaries({ rootDir: fixture({ files: big, policy: accept(DEFAULT_LINE_BOUND + 1) }) });
  assert.equal(held.status, "pass");
  assert.equal(held.counts.excepted, 1);
  const grown = checkArchitectureBoundaries({ rootDir: fixture({ files: big, policy: accept(DEFAULT_LINE_BOUND) }) });
  assert.equal(grown.status, "findings");
  assert.match(grown.violations[0].detail, /past its accepted 1000 lines/u);
});

test("ABC07 a configured bound, excluded trees, accepted dependencies and stale exceptions", () => {
  const policy = {
    schema: BOUNDARY_POLICY_SCHEMA,
    lineBound: 3,
    excludedPaths: [{ pattern: "evidence/**", reason: "recorded evidence" }],
    exceptions: [
      { rule: "forbidden-dependency", path: "src/lib/x.mjs", target: "src/app/main.mjs", reason: "known back edge" },
      { rule: "unowned-path", path: "gone.mjs", reason: "removed since" },
    ],
  };
  const root = fixture({ policy, files: {
    "src/lib/x.mjs": 'import "../app/main.mjs";\n',
    "src/app/main.mjs": "a\nb\nc\nd\n",
    "evidence/copy.mjs": "a\nb\nc\nd\ne\n",
  } });
  const result = checkArchitectureBoundaries({ rootDir: root });
  assert.deepEqual(rules(result), [["over-line-bound", "src/app/main.mjs", null]]);
  assert.equal(result.counts.excepted, 1);
  assert.deepEqual(result.staleExceptions, [{ rule: "unowned-path", path: "gone.mjs" }]);
  assert.equal(result.counts.sourceFiles, 2, "an excluded tree is not a source of the project");
});

test("ABC08 an invalid policy, an invalid map and a missing Git tree are typed, never a pass", () => {
  for (const policy of [
    { schema: BOUNDARY_POLICY_SCHEMA, extra: true },
    { schema: "other" },
    { schema: BOUNDARY_POLICY_SCHEMA, exceptions: [{ rule: "over-line-bound", path: "a.mjs", reason: "no cap" }] },
    { schema: BOUNDARY_POLICY_SCHEMA, exceptions: [{ rule: "forbidden-dependency", path: "a.mjs", reason: "" , target: "b.mjs" }] },
    { schema: BOUNDARY_POLICY_SCHEMA, excludedPaths: [{ pattern: "x/**" }] },
  ]) {
    const result = checkArchitectureBoundaries({ rootDir: fixture({ policy }) });
    assert.equal(result.status, "policy-invalid", JSON.stringify(policy));
    assert.equal(exitCodeForBoundaryCheck(result), 1);
  }
  const root = fixture({ deps: { app: ["missing"] } });
  assert.equal(checkArchitectureBoundaries({ rootDir: root }).status, "map-invalid");
  const unavailable = checkArchitectureBoundaries({ rootDir: fixture() }, { listFiles: () => null });
  assert.equal(unavailable.status, "unavailable");
  assert.equal(exitCodeForBoundaryCheck(unavailable), 2);
});

test("ABC09 the CLI writes a first policy once, accepting the current violations, then passes", () => {
  const root = fixture({ deps: { app: [] }, files: { "src/app/main.mjs": 'import "../lib/x.mjs";\n', "src/lib/x.mjs": lines(DEFAULT_LINE_BOUND + 2), "loose.mjs": "x\n" } });
  const cli = (...args) => spawnSync(process.execPath, [SCRIPT, "--root", root, ...args], { encoding: "utf8" });
  assert.equal(cli().status, 1);
  const written = cli("--write-policy");
  assert.equal(written.status, 0, written.stderr);
  const policy = JSON.parse(readFileSync(path.join(root, BOUNDARY_POLICY_PATH), "utf8"));
  assert.deepEqual(policy.exceptions.map((entry) => [entry.rule, entry.path, entry.target ?? entry.maxLines ?? null]),
    [["unowned-path", "loose.mjs", null], ["forbidden-dependency", "src/app/main.mjs", "src/lib/x.mjs"], ["over-line-bound", "src/lib/x.mjs", DEFAULT_LINE_BOUND + 2]]);
  const again = cli("--write-policy");
  assert.equal(again.status, 1);
  assert.match(again.stderr, /never overwritten/u);
  const json = cli("--json");
  assert.equal(json.status, 0, json.stdout);
  assert.equal(JSON.parse(json.stdout).status, "pass");
  assert.equal(Object.hasOwn(JSON.parse(json.stdout), "_observed"), false);
  assert.equal(cli("--bogus").status, 2);
  assert.equal(existsSync(path.join(root, BOUNDARY_POLICY_PATH)), true);
});

// G20-36 (AC-108): the map is measured against the implemented code, with the observation budgets reported per module.
test("ABC10 the measurement names the module and file of a forbidden import and reports each module's real dependencies and size", () => {
  const root = fixture({ deps: { app: [] }, files: { "src/app/main.mjs": 'import { x } from "../lib/x.mjs";\n', "src/lib/x.mjs": lines(3) } });
  const result = measureArchitecture({ rootDir: root });
  assert.equal(result.status, "findings");
  assert.equal(exitCodeForBoundaryCheck(result), 1);
  assert.deepEqual(result.violations.map((violation) => [violation.rule, violation.module, violation.file, violation.target]), [["forbidden-dependency", "app", "src/app/main.mjs", "src/lib/x.mjs"]]);
  assert.equal(result.measurement.schema, "pipeline.architecture-measurement.v1");
  // C33-AFE: with no configured sizeBudgets no number is applied (the former defaults 500 and 2,500 were never measured).
  assert.deepEqual(result.measurement.budgets, { maxFileLines: null, maxModuleLines: null, source: "default" });
  const app = result.measurement.modules.find((entry) => entry.id === "app");
  assert.deepEqual([app.measuredDependencies, app.allowedDependencies, app.sourceFiles, app.sourceLines], [["lib"], [], 1, 1]);
  assert.deepEqual(app.budget, { maxFileLines: null, maxModuleLines: null });
  assert.equal(result.measurement.modules.find((entry) => entry.id === "lib").sourceLines, 3);
  assert.equal(Object.hasOwn(result, "_observed"), false);
  assert.equal(measureArchitecture({ rootDir: fixture({ map: false, files: { "src/x.mjs": "export {};\n" } }) }).status, "not-applicable");
});

// CGF-08 / CGF-23 (AC-108): the blocking verdict names its candidate, observation date, scope and effect, and the open report-only
// classes (the size budgets) are listed next to a PASS instead of being hidden by it.
test("ABC12 the verdict carries candidate, date, scope, blocking effect and currency; open size budgets sit beside a PASS", () => {
  const model = JSON.stringify({ schema: "pipeline.fitness-model.v1", profileId: "p", revision: 1, modules: ["app", "lib"], allowedBoundaryCrossings: [], sizeBudgets: { maxFileLines: 3, maxModuleLines: 4 } });
  const root = fixture({ files: { "architecture/fitness-model.json": model, "src/app/main.mjs": 'import { x } from "../lib/x.mjs";\n', "src/lib/x.mjs": lines(5) } });
  const candidate = "a".repeat(40);
  const seams = { readCandidate: () => candidate, now: () => new Date("2026-11-09T10:00:00.000Z") };
  const measured = measureArchitecture({ rootDir: root }, seams);
  assert.equal(measured.status, "pass");
  assert.equal(measured.verdict.schema, "pipeline.architecture-verdict-label.v1");
  assert.deepEqual([measured.verdict.source, measured.verdict.verdict, measured.verdict.effect, measured.verdict.currency, measured.verdict.candidate, measured.verdict.observedAt],
    ["architecture-boundary-check", "pass", "blocking", "current", candidate, "2026-11-09T10:00:00.000Z"]);
  for (const rule of ["unowned-path", "forbidden-dependency", "over-line-bound"]) assert.ok(measured.verdict.scope.includes(rule), measured.verdict.scope);
  assert.deepEqual(measured.verdict.reportOnlyOpen, [{ classId: "size-budget", open: 2, detail: "2 over-budget entries, advisory" }]);
  // The plain check does not measure budgets, so it lists none; a candidate it cannot read leaves the verdict unobserved, never current.
  const plain = checkArchitectureBoundaries({ rootDir: root }, { readCandidate: () => null, now: seams.now });
  assert.deepEqual([plain.verdict.reportOnlyOpen, plain.verdict.candidate, plain.verdict.currency], [[], null, "unobserved"]);
  assert.equal(Object.hasOwn(measured, "_observed"), false, "the public measurement still hides the internal observation");
});

test("ABC11 budgets carried by the fitness model are reported per module and stay advisory", () => {
  const model = JSON.stringify({ schema: "pipeline.fitness-model.v1", profileId: "p", revision: 1, modules: ["app", "lib"], allowedBoundaryCrossings: [], sizeBudgets: { maxFileLines: 3, maxModuleLines: 4 } });
  const root = fixture({ files: { "architecture/fitness-model.json": model, "src/app/main.mjs": 'import { x } from "../lib/x.mjs";\n', "src/lib/x.mjs": lines(5) } });
  const result = measureArchitecture({ rootDir: root });
  assert.equal(result.status, "pass", "an over-budget file is reported, never a boundary finding");
  assert.deepEqual(result.measurement.budgets, { maxFileLines: 3, maxModuleLines: 4, source: "fitness-model" });
  const lib = result.measurement.modules.find((entry) => entry.id === "lib");
  assert.deepEqual(lib.budget, { maxFileLines: 3, maxModuleLines: 4 });
  assert.deepEqual(lib.overBudget, [{ scope: "file", path: "src/lib/x.mjs", lines: 5, budget: 3 }, { scope: "module", path: null, lines: 5, budget: 4 }]);
  assert.deepEqual(result.measurement.modules.find((entry) => entry.id === "app").overBudget, []);
});

// C33-AFE (AC-108, plan F change 3): a repository without configured sizeBudgets lists no open size-budget class, however large its files are.
test("ABC11b without configured sizeBudgets no size-budget class is open and no over-budget entry is listed", () => {
  const root = fixture({ files: { "src/app/main.mjs": lines(501), "src/lib/a.mjs": lines(900), "src/lib/b.mjs": lines(900), "src/lib/c.mjs": lines(900) } });
  const candidate = "b".repeat(40);
  const result = measureArchitecture({ rootDir: root }, { readCandidate: () => candidate, now: () => new Date("2026-11-20T10:00:00.000Z") });
  assert.equal(result.status, "pass");
  assert.deepEqual(result.verdict.reportOnlyOpen, []);
  assert.deepEqual(result.measurement.budgets, { maxFileLines: null, maxModuleLines: null, source: "default" });
  for (const mod of result.measurement.modules) assert.deepEqual(mod.overBudget, [], mod.id);
  assert.equal(result.measurement.modules.find((entry) => entry.id === "lib").sourceLines, 2700, "the size is still measured");
});

test("ABC14 the preview checks the tracked tree against the PROPOSED design, names file, module and rule, and writes nothing", () => {
  // No architecture/map exists yet (it appears only after the PO signs the design): that is exactly the state the preview is for.
  const root = fixture({ map: false, files: {
    "src/app/main.mjs": 'import { x } from "../lib/x.mjs";\n',
    "src/lib/x.mjs": "export const x = 1;\n",
    "tools/loose.mjs": "export {};\n",
  } });
  const proposal = (allowed) => ({ ok: true, modules: [{ id: "app", ownedPaths: ["src/app/**"], allowedDependencies: allowed }, { id: "lib", ownedPaths: ["src/lib/**"], allowedDependencies: [] }] });
  const before = spawnSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" }).stdout;
  const closed = previewArchitectureBoundaries({ rootDir: root, prd: "specs/f/prd.md" }, { readPrdModules: () => proposal([]) });
  assert.equal(closed.schema, "pipeline.architecture-boundary-preview.v1");
  assert.equal(closed.status, "findings");
  assert.deepEqual(rules(closed), [["forbidden-dependency", "src/app/main.mjs", "src/lib/x.mjs"], ["unowned-path", "tools/loose.mjs", null]]);
  assert.match(closed.violations[0].detail, /module app imports src\/lib\/x\.mjs of module lib, which is not in its allowedDependencies \[\]/u);
  assert.match(closed.scope, /not an approval, nothing is written, no signature is needed/u);
  assert.equal(exitCodeForBoundaryCheck(closed), 1);
  // The same tree passes once the proposed design lets app depend on lib and owns the loose file; the permission is read from the proposal, never from a map.
  const open = previewArchitectureBoundaries({ rootDir: root, prd: "specs/f/prd.md" }, { readPrdModules: () => ({ ok: true, modules: [{ id: "app", ownedPaths: ["src/app/**", "tools/**"], allowedDependencies: ["lib"] }, { id: "lib", ownedPaths: ["src/lib/**"], allowedDependencies: [] }] }) });
  assert.equal(open.status, "pass", JSON.stringify(open.violations));
  assert.equal(exitCodeForBoundaryCheck(open), 0);
  assert.equal(existsSync(path.join(root, "architecture")), false, "the preview creates no map");
  assert.equal(spawnSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" }).stdout, before, "the preview changes nothing in the tree");
});

test("ABC16 the preview reads the proposed modules from a real PRD design block and finds an import its allowedDependencies do not permit", () => {
  const module = (id, allowedDependencies) => ({ id, responsibility: `the ${id} module`, nonResponsibilities: [], ownedPaths: [`src/${id}/**`], publicContracts: [`src/${id}/index.mjs`], allowedDependencies, authorityEffects: [], verificationEntryPoints: [`tests/${id}.test.mjs`], adrReferences: [] });
  const prd = (allowedForApi) => `# PRD\n\n\`\`\`pipeline-architecture-design\n${JSON.stringify({
    schema: "pipeline.architecture-design.v1", repositoryKind: "greenfield",
    disposition: { decision: "approved-scoped", scope: ["specs/", "src/", "tests/", "architecture/"], rationale: "fixture" },
    modules: [module("core", []), module("api", allowedForApi)],
    implementationSurface: ["src/core/index.mjs", "src/api/index.mjs"],
    fitnessModel: { schema: "pipeline.fitness-model.v1", profileId: "fixture", revision: 1, allowedBoundaryCrossings: [], antiFragmentationPolicy: { minimumModuleFiles: 1 } },
  }, null, 2)}\n\`\`\`\n`;
  const root = fixture({ map: false, files: {
    "src/core/index.mjs": "export const core = 1;\n",
    "src/api/index.mjs": 'import { core } from "../core/index.mjs";\nexport const api = core;\n',
    "specs/prd.md": prd([]),
    "specs/prd-open.md": prd(["core"]),
  } });
  const closed = previewArchitectureBoundaries({ rootDir: root, prd: "specs/prd.md" });
  assert.equal(closed.status, "findings", JSON.stringify(closed));
  assert.deepEqual(rules(closed), [["forbidden-dependency", "src/api/index.mjs", "src/core/index.mjs"]]);
  assert.equal(closed.counts.modules, 2);
  const open = previewArchitectureBoundaries({ rootDir: root, prd: "specs/prd-open.md" });
  assert.equal(open.status, "pass", JSON.stringify(open));
  const cli = spawnSync(process.execPath, [SCRIPT, "--root", root, "--preview-prd", "specs/prd.md"], { encoding: "utf8" });
  assert.equal(cli.status, 1, cli.stdout + cli.stderr);
  assert.match(cli.stdout, /\[forbidden-dependency\] module api imports src\/core\/index\.mjs of module core/u);
});

test("ABC15 the preview names a PRD it cannot read as a typed refusal, never a pass, and --preview-prd excludes --write-policy", () => {
  const root = fixture({ map: false, files: { "src/app/main.mjs": "export {};\n" } });
  const missing = previewArchitectureBoundaries({ rootDir: root, prd: "specs/none/prd.md" });
  assert.equal(missing.status, "design-unavailable");
  assert.equal(missing.code, "DBG-MODULE-PLAN-UNREADABLE");
  assert.equal(exitCodeForBoundaryCheck(missing), 2);
  const cli = spawnSync(process.execPath, [SCRIPT, "--root", root, "--preview-prd", "specs/none/prd.md"], { encoding: "utf8" });
  assert.equal(cli.status, 2, cli.stdout + cli.stderr);
  assert.match(cli.stdout, /Architecture boundary PREVIEW against the proposed design of specs\/none\/prd\.md: design-unavailable/u);
  assert.match(cli.stdout, /DBG-MODULE-PLAN-UNREADABLE/u);
  const both = spawnSync(process.execPath, [SCRIPT, "--root", root, "--preview-prd", "specs/none/prd.md", "--write-policy"], { encoding: "utf8" });
  assert.equal(both.status, 2);
  assert.equal(existsSync(path.join(root, BOUNDARY_POLICY_PATH)), false, "nothing is written");
});

// C31-M3 (L2, AC-112): a test file counts to the module it tests, derived on read from what the checker sees; nothing is stored and no exception is written.
test("M3-01 a test file named after its module, inside a directory named after it, mirroring an owned file or declared as an entry point is owned by that module", () => {
  const root = fixture({
    entries: { app: ["tests/e2e/flow.test.mjs"] },
    files: {
      "src/app/main.mjs": "export {};\n", "src/lib/x.mjs": "export {};\n",
      "tests/app.test.mjs": "export {};\n", "tests/lib/x.test.mjs": "export {};\n", "tests/main.test.mjs": "export {};\n", "tests/e2e/flow.test.mjs": "export {};\n",
    },
  });
  const result = checkArchitectureBoundaries({ rootDir: root });
  assert.equal(result.status, "pass", JSON.stringify(result.violations));
  assert.equal(result.counts.sourceFiles, 6);
  assert.deepEqual([...result._measured.usage].map(([id, row]) => [id, row.files]).sort(), [["app", 4], ["lib", 2]], "each test counts to its module");
  assert.equal(existsSync(path.join(root, BOUNDARY_POLICY_PATH)), false, "no exception or policy is stored for a test");
});

test("M3-02 a test that maps to two modules stays ambiguous-ownership, a test that maps to none and a non-test file stay unowned-path", () => {
  const root = fixture({
    files: {
      "src/app/shared.mjs": "export {};\n", "src/lib/shared.mjs": "export {};\n",
      "tests/shared.test.mjs": "export {};\n", "tests/orphan.test.mjs": "export {};\n", "tools/loose.mjs": "export {};\n",
    },
  });
  const result = checkArchitectureBoundaries({ rootDir: root });
  assert.deepEqual(rules(result), [
    ["unowned-path", "tests/orphan.test.mjs", null], ["ambiguous-ownership", "tests/shared.test.mjs", null], ["unowned-path", "tools/loose.mjs", null],
  ]);
  assert.equal(result.violations.find((violation) => violation.file === "tests/shared.test.mjs").module, "app, lib");
});

test("M3-03 a derived-owned test is held to its module's allowedDependencies like any owned file", () => {
  const files = { "src/app/main.mjs": "export {};\n", "src/lib/x.mjs": "export {};\n", "tests/app.test.mjs": 'import "../src/lib/x.mjs";\n' };
  assert.equal(checkArchitectureBoundaries({ rootDir: fixture({ files }) }).status, "pass");
  const refused = checkArchitectureBoundaries({ rootDir: fixture({ deps: { app: [] }, files }) });
  assert.deepEqual(rules(refused), [["forbidden-dependency", "tests/app.test.mjs", "src/lib/x.mjs"]]);
});

// C31c (cloud review of candidate 31): a policy written before the derivation accepted these tests as `unowned-path`. It must keep covering them: no new forbidden-dependency, no new
// ambiguous-ownership, no stale exception; removing the exception hands the file to the derivation.
const unownedPolicy = (...paths) => ({ schema: BOUNDARY_POLICY_SCHEMA, lineBound: DEFAULT_LINE_BOUND, excludedPaths: [], exceptions: paths.map((file) => ({ rule: "unowned-path", path: file, reason: "accepted when the boundary check was adopted" })) });

test("M3-04 an accepted unowned-path exception keeps covering a test the derivation would now own and check", () => {
  const files = { "src/app/main.mjs": "export {};\n", "src/lib/x.mjs": "export {};\n", "tests/app.test.mjs": 'import "../src/lib/x.mjs";\n' };
  const accepted = checkArchitectureBoundaries({ rootDir: fixture({ deps: { app: [] }, files, policy: unownedPolicy("tests/app.test.mjs") }) });
  assert.equal(accepted.status, "pass", JSON.stringify(accepted.violations));
  assert.deepEqual(accepted.staleExceptions, [], "the exception is still used, never reported stale");
  assert.equal(accepted.counts.excepted, 1);
  assert.deepEqual([...accepted._measured.usage].map(([id, row]) => [id, row.files]).sort(), [["app", 1], ["lib", 1]], "an accepted unowned file is not counted to a module, as before");
  const dropped = checkArchitectureBoundaries({ rootDir: fixture({ deps: { app: [] }, files, policy: unownedPolicy() }) });
  assert.deepEqual(rules(dropped), [["forbidden-dependency", "tests/app.test.mjs", "src/lib/x.mjs"]], "without the exception the derivation applies");
});

test("M3-05 an accepted unowned-path exception also covers a test that maps to two modules, and only the paths it names", () => {
  const files = {
    "src/app/shared.mjs": "export {};\n", "src/lib/shared.mjs": "export {};\n", "tests/shared.test.mjs": "export {};\n",
    "src/app/main.mjs": "export {};\n", "tests/main.test.mjs": "export {};\n",
  };
  const accepted = checkArchitectureBoundaries({ rootDir: fixture({ files, policy: unownedPolicy("tests/shared.test.mjs") }) });
  assert.equal(accepted.status, "pass", JSON.stringify(accepted.violations));
  assert.deepEqual(accepted.staleExceptions, []);
  assert.deepEqual([...accepted._measured.usage].map(([id, row]) => [id, row.files]).sort(), [["app", 3], ["lib", 1]], "tests/main.test.mjs is not named, so it is still derived to app");
});

// C31-M3 (L11, AC-112): the baseline policy materialize-architecture writes for the non-module path classes.
const design = await import("../lib/architecture-design.mjs");
const m3Modules = (owned) => Object.entries(owned).map(([id, ownedPaths]) => ({ id, ownedPaths }));

test("M3-04 the baseline policy covers docs and static assets, never a path a module owns, and a second --write-policy changes no byte", () => {
  const policy = design.baselineBoundaryPolicy(m3Modules({ app: ["src/**", "tests/**", "docs/contract.md"] }));
  assert.equal(policy.schema, BOUNDARY_POLICY_SCHEMA);
  assert.equal(policy.lineBound, DEFAULT_LINE_BOUND);
  assert.deepEqual(policy.exceptions, []);
  assert.deepEqual(policy.excludedPaths.map((entry) => entry.pattern), ["docs/**", "public/**", "static/**", "assets/**"], "an owned document does not hide the docs class");
  const files = { "src/main.mjs": "export {};\n", "public/app.js": "export {};\n", "docs/contracts/schema.mjs": "export {};\n", "docs/adr/0001.mjs": "export {};\n" };
  const before = fixture({ modules: { app: ["src/**", "tests/**", "docs/contract.md"] }, deps: {}, files });
  assert.deepEqual(rules(checkArchitectureBoundaries({ rootDir: before })).map(([rule]) => rule), ["unowned-path", "unowned-path", "unowned-path"], "without the policy the check is red");
  const root = fixture({ modules: { app: ["src/**", "tests/**", "docs/contract.md"] }, deps: {}, files, policy });
  const covered = checkArchitectureBoundaries({ rootDir: root });
  assert.equal(covered.status, "pass", JSON.stringify(covered.violations));
  const bytes = readFileSync(path.join(root, BOUNDARY_POLICY_PATH), "utf8");
  const again = spawnSync(process.execPath, [SCRIPT, "--root", root, "--write-policy"], { encoding: "utf8" });
  assert.equal(again.status, 1);
  assert.match(again.stderr, /never overwritten/u);
  assert.equal(readFileSync(path.join(root, BOUNDARY_POLICY_PATH), "utf8"), bytes, "the manual route is a no-op over a written policy");
});

test("M3-05 a class a module owns source in is left out, and a map with no module-less class gets no policy", () => {
  const web = design.baselineBoundaryPolicy(m3Modules({ app: ["src/**"], web: ["public/**", "docs/guide.mjs"] }));
  assert.deepEqual(web.excludedPaths.map((entry) => entry.pattern), ["static/**", "assets/**"], "public/** and docs/ (an owned source file) stay checked");
  const root = fixture({ modules: { app: ["src/**"], web: ["public/**"] }, deps: {}, files: { "public/big.js": lines(DEFAULT_LINE_BOUND + 1) }, policy: web });
  assert.deepEqual(rules(checkArchitectureBoundaries({ rootDir: root })), [["over-line-bound", "public/big.js", null]], "an owned tree keeps its line bound");
  assert.equal(design.baselineBoundaryPolicy(m3Modules({ app: ["docs/**", "public/**", "static/**", "assets/**"] })), null, "nothing left to cover writes nothing");
});

// C32 (second Antigravity greenfield report, PO 2026-11-19): the direct CLI and Verify give one answer, generated output is no project source, and a test file is exempt from the hard line bound.
test("ABC17 the direct check and the Verify measurement agree on the files the Pipeline keeps in a project", () => {
  const files = { "src/app/main.mjs": "export {};\n", "project/consumer-verify.mjs": "export {};\n", ".claude/settings.mjs": "export {};\n" };
  const direct = checkArchitectureBoundaries({ rootDir: fixture({ files }) });
  assert.equal(direct.status, "pass", "the consumer Verify adapter and .claude/** belong to no module and are no finding");
  assert.equal(direct.counts.sourceFiles, 1);
  const measured = measureArchitecture({ rootDir: fixture({ files }) });
  assert.equal(measured.status, direct.status);
  assert.equal(measured.counts.sourceFiles, direct.counts.sourceFiles);
  assert.equal(measured.policy.excludedPaths, direct.policy.excludedPaths, "the same exclusions are counted once on both paths");
  assert.deepEqual(rules(checkArchitectureBoundaries({ rootDir: fixture({ files: { ...files, "other/loose.mjs": "export {};\n" } }) })), [["unowned-path", "other/loose.mjs", null]], "an ordinary unowned file is still a finding");
});

test("ABC18 a generated bundle, a minified file and everything under dist are no project source", () => {
  const big = lines(DEFAULT_LINE_BOUND * 3);
  const files = { "src/app/main.mjs": "export {};\n", "src/app/app.bundle.js": big, "src/lib/lib.min.js": big, "dist/out.js": big, "app/assets/family-hub.bundle.js": big };
  const result = checkArchitectureBoundaries({ rootDir: fixture({ files }) });
  assert.equal(result.status, "pass", JSON.stringify(rules(result)));
  assert.equal(result.counts.sourceFiles, 1, "generated output is not counted as a source of the project");
  assert.deepEqual(rules(checkArchitectureBoundaries({ rootDir: fixture({ files: { "src/app/main.mjs": big } }) })), [["over-line-bound", "src/app/main.mjs", null]], "hand-written code keeps the bound");
  assert.deepEqual(rules(checkArchitectureBoundaries({ rootDir: fixture({ files: { "src/app/bundler.mjs": big } }) })), [["over-line-bound", "src/app/bundler.mjs", null]], "a name that only contains 'bundle' is hand-written");
});

// C32 (Codex greenfield report): a classic browser app composes its modules in an HTML file, with no import statement for the check to read.
test("ABC20 the local script sources of an HTML file of a module are edges to the modules that own those scripts", () => {
  const page = (...sources) => `<!doctype html>\n<html><body>\n${sources.map((src) => `<script src="${src}"></script>`).join("\n")}\n</body></html>\n`;
  const files = { "src/app/index.html": page("../lib/x.js?v=3", "main.js"), "src/app/main.js": "export {};\n", "src/lib/x.js": "export {};\n" };
  const allowed = checkArchitectureBoundaries({ rootDir: fixture({ files }) });
  assert.equal(allowed.status, "pass", JSON.stringify(rules(allowed)));
  const measured = measureArchitecture({ rootDir: fixture({ files }) });
  assert.deepEqual(measured.measurement.modules.find((entry) => entry.id === "app").measuredDependencies, ["lib"], "the HTML edge is measured like an import");
  const forbidden = checkArchitectureBoundaries({ rootDir: fixture({ deps: { app: [] }, files }) });
  assert.deepEqual(rules(forbidden), [["forbidden-dependency", "src/app/index.html", "src/lib/x.js"]], "a query string is no part of the path");
  assert.match(forbidden.violations[0].detail, /module app loads the script src\/lib\/x\.js of module lib from src\/app\/index\.html/u);
  const excepted = checkArchitectureBoundaries({ rootDir: fixture({ deps: { app: [] }, files, policy: { schema: BOUNDARY_POLICY_SCHEMA, exceptions: [{ rule: "forbidden-dependency", path: "src/app/index.html", target: "src/lib/x.js", reason: "known" }] } }) });
  assert.equal(excepted.status, "pass");
  assert.equal(excepted.counts.excepted, 1);
});

test("ABC21 what is no project script is no edge: URLs, site-root paths, comments, inline scripts, generated bundles and an HTML file of no module", () => {
  const html = `<!-- <script src="../lib/x.js"></script> -->\n<script src="https://cdn.example/x.js"></script>\n<script src="//cdn.example/x.js"></script>\n<script src="/lib/x.js"></script>\n<script src='data:text/javascript,1'></script>\n<script>import("../lib/x.js")</script>\n<script src="../lib/x.bundle.js"></script>\n`;
  const files = { "src/app/index.html": html, "src/lib/x.js": "export {};\n", "src/lib/x.bundle.js": "export {};\n", "index.html": '<script src="src/lib/x.js"></script>\n' };
  const result = checkArchitectureBoundaries({ rootDir: fixture({ deps: { app: [] }, files }) });
  assert.equal(result.status, "pass", JSON.stringify(rules(result)));
  assert.deepEqual(extractScriptSources(html), ["../lib/x.bundle.js"], "only a local, relative, non-comment script source is read");
  assert.deepEqual(extractScriptSources("<script defer src = \"a.js#top\"></script><SCRIPT SRC='b/c.js'></SCRIPT>"), ["a.js", "b/c.js"]);
});

test("ABC19 a test file has no hard line bound, but its ownership and imports are still checked", () => {
  const big = lines(DEFAULT_LINE_BOUND + 7);
  const owned = checkArchitectureBoundaries({ rootDir: fixture({ files: { "src/lib/x.mjs": "export {};\n", "src/lib/x.test.mjs": big } }) });
  assert.equal(owned.status, "pass", "a regression test added in a correction round must not fail the line bound");
  assert.equal(owned.counts.sourceFiles, 2, "the test still counts as a source of its module");
  const unowned = checkArchitectureBoundaries({ rootDir: fixture({ files: { "src/lib/x.mjs": "export {};\n", "tests/misc.test.mjs": big } }) });
  assert.deepEqual(rules(unowned), [["unowned-path", "tests/misc.test.mjs", null]], "an unowned test is still unowned, but is not also over the bound");
  const importing = checkArchitectureBoundaries({ rootDir: fixture({ files: { "src/lib/x.mjs": "export {};\n", "src/lib/y.test.mjs": `import "../app/m.mjs";\n${big}`, "src/app/m.mjs": "export {};\n" } }) });
  assert.deepEqual(rules(importing), [["forbidden-dependency", "src/lib/y.test.mjs", "src/app/m.mjs"]], "the import rule still applies to a long test");
  assert.deepEqual(rules(checkArchitectureBoundaries({ rootDir: fixture({ files: { "src/lib/big.mjs": big } }) })), [["over-line-bound", "src/lib/big.mjs", null]], "a source file keeps the bound");
});

// C33-AFA (AC-108, architecture-bounds-verification-2026-11-19.md sections D and F, changes 1, 2, 4 and 9): bytes beside lines, percentiles, the report-only
// `context-cost` class, the module report and summary-first text. Everything here only REPORTS: no case below may change a status or an exit code.
const KIB = 1024;
const blob = (bytes) => `// ${"x".repeat(bytes - 4)}\n`; // one line of exactly `bytes` bytes, so it never meets the line bound
const nearestRank = (sorted, percent) => sorted[Math.ceil((percent * sorted.length) / 100) - 1];
const PERCENT_KEYS = { p50: 50, p75: 75, p90: 90, p95: 95, p99: 99 };

test("CTX01 bytes are reported beside lines, with the 50th, 75th, 90th, 95th, 99th percentile and the largest, for the check's own population", () => {
  const counts = Array.from({ length: 20 }, (_unused, index) => index + 1);
  const files = Object.fromEntries(counts.map((count) => [`src/lib/f${count}.mjs`, lines(count)]));
  files["src/lib/t1.test.mjs"] = lines(2);
  files["src/lib/t2.test.mjs"] = lines(4);
  files["src/lib/gen.bundle.js"] = blob(100 * KIB);
  const result = checkArchitectureBoundaries({ rootDir: fixture({ files }) });
  assert.equal(result.status, "pass");
  const written = result.sizeDistribution.handWritten;
  assert.equal(written.files, 20, "a test and a generated file are not hand-written source");
  const bytes = counts.map((count) => Buffer.byteLength(lines(count)));
  assert.equal(written.lines.total, 210);
  assert.equal(written.bytes.total, bytes.reduce((sum, value) => sum + value, 0));
  for (const [key, percent] of Object.entries(PERCENT_KEYS)) {
    assert.equal(written.lines[key], nearestRank(counts, percent), `lines ${key}`);
    assert.equal(written.bytes[key], nearestRank(bytes, percent), `bytes ${key}`);
  }
  assert.deepEqual([written.lines.max, written.bytes.max], [20, bytes[19]]);
  assert.deepEqual([result.sizeDistribution.tests.files, result.sizeDistribution.tests.lines.total, result.sizeDistribution.tests.lines.max], [2, 6, 4]);
  assert.equal(result.sizeDistribution.excludedFiles, 1, "the generated bundle is counted and excluded");
  assert.equal(result.counts.sourceFiles, 22, "the existing count is unchanged");
  const measured = measureArchitecture({ rootDir: fixture({ files }) });
  assert.deepEqual(measured.sizeDistribution, result.sizeDistribution, "the Verify measurement carries the same distribution");
});

test("CTX01b bytes are UTF-8 bytes, and a population with no hand-written file reports typed nulls", () => {
  const unicode = checkArchitectureBoundaries({ rootDir: fixture({ files: { "src/lib/uni.mjs": "// é\n" } }) });
  assert.deepEqual([unicode.sizeDistribution.handWritten.lines.total, unicode.sizeDistribution.handWritten.bytes.total], [1, 6]);
  const empty = checkArchitectureBoundaries({ rootDir: fixture({ files: {} }) });
  assert.equal(empty.sizeDistribution.handWritten.files, 0);
  assert.deepEqual([empty.sizeDistribution.handWritten.bytes.p50, empty.sizeDistribution.handWritten.bytes.max, empty.sizeDistribution.handWritten.bytes.total], [null, null, 0]);
});

test("CTX02 context-cost reports each kind over its threshold, never blocks, and is listed beside the other report-only classes", () => {
  const conceptText = `${concept("lib", ["src/lib/**"])}${"x".repeat(9 * KIB)}\n`;
  const indexText = `# Map\n${"y".repeat(9 * KIB)}\n`;
  const files = {
    "src/lib/big.mjs": blob(33 * KIB), "src/lib/edge.mjs": blob(32 * KIB), // over / exactly at the report threshold of hand-written source
    "src/lib/big.test.mjs": blob(65 * KIB), "src/lib/mid.test.mjs": blob(40 * KIB), // a test is reported only over 64 KiB
    "src/lib/gen.bundle.js": blob(200 * KIB), // generated: counted and excluded
    "src/lib/data.json": blob(70 * KIB), "src/lib/okay.json": blob(64 * KIB), "other/loose.json": blob(70 * KIB), // data: only under a module's ownedPaths, over 64 KiB
    "architecture/map/lib.md": conceptText, "architecture/map/index.md": indexText,
  };
  const root = fixture({ modules: { app: ["src/app/**"], lib: ["src/lib/**"] }, deps: {}, files });
  const seams = { readCandidate: () => "a".repeat(40), now: () => new Date("2026-11-19T10:00:00.000Z") };
  const measured = measureArchitecture({ rootDir: root }, seams);
  assert.equal(measured.status, "pass", JSON.stringify(measured.violations));
  assert.equal(exitCodeForBoundaryCheck(measured), 0);
  const cost = measured.measurement.context.contextCost;
  const expected = [
    { kind: "data", path: "src/lib/data.json", module: "lib", bytes: 70 * KIB, threshold: 64 * KIB },
    { kind: "test", path: "src/lib/big.test.mjs", module: "lib", bytes: 65 * KIB, threshold: 64 * KIB },
    { kind: "source", path: "src/lib/big.mjs", module: "lib", bytes: 33 * KIB, threshold: 32 * KIB },
    { kind: "concept-file", path: "architecture/map/lib.md", module: "lib", bytes: Buffer.byteLength(conceptText), threshold: 8 * KIB },
    { kind: "map-index", path: "architecture/map/index.md", module: null, bytes: Buffer.byteLength(indexText), threshold: 8 * KIB },
  ].sort((a, b) => b.bytes - a.bytes || a.path.localeCompare(b.path));
  assert.deepEqual(cost.entries.map(({ kind, path: file, module: owner, bytes, threshold }) => ({ kind, path: file, module: owner, bytes, threshold })), expected);
  assert.deepEqual(cost.counts, { source: 1, test: 1, data: 1, "concept-file": 1, "map-index": 1 });
  assert.deepEqual([cost.thresholds.sourceBytes, cost.thresholds.testBytes, cost.thresholds.dataBytes, cost.thresholds.conceptFileBytes, cost.thresholds.mapIndexBytes], [32 * KIB, 64 * KIB, 64 * KIB, 8 * KIB, 8 * KIB]);
  assert.equal(cost.open, 5);
  assert.deepEqual([measured.verdict.verdict, measured.verdict.effect, measured.verdict.currency], ["pass", "blocking", "current"], "a report-only class never changes the blocking verdict");
  assert.deepEqual(measured.verdict.reportOnlyOpen.map(({ classId, open }) => [classId, open]), [["context-cost", 5]]);
  assert.match(measured.verdict.reportOnlyOpen[0].detail, /5 entries over a context-cost threshold, report only/u);
  assert.deepEqual(checkArchitectureBoundaries({ rootDir: root }, seams).verdict.reportOnlyOpen, [], "the plain check measures no context cost");
  // beside the size budgets: size-budget first, context-cost second, each with its own count
  const model = JSON.stringify({ schema: "pipeline.fitness-model.v1", profileId: "p", revision: 1, modules: ["app", "lib"], allowedBoundaryCrossings: [], sizeBudgets: { maxFileLines: 1, maxModuleLines: 4 } });
  const both = measureArchitecture({ rootDir: fixture({ modules: { app: ["src/app/**"], lib: ["src/lib/**"] }, deps: {}, files: { ...files, "architecture/fitness-model.json": model, "src/lib/two.mjs": "a\nb\n" } }) }, seams);
  assert.deepEqual(both.verdict.reportOnlyOpen.map(({ classId }) => classId), ["size-budget", "context-cost"]);
  assert.equal(both.status, "pass");
});

test("CTX02b nothing over a threshold opens no class, and a tracked file that is gone from the disk is skipped, never a failure", () => {
  const files = { "src/lib/a.mjs": "export {};\n", "src/lib/data.json": blob(70 * KIB) };
  const root = fixture({ files });
  rmSync(path.join(root, "src/lib/data.json"));
  const measured = measureArchitecture({ rootDir: root });
  assert.equal(measured.status, "pass");
  assert.deepEqual(measured.verdict.reportOnlyOpen, []);
  assert.deepEqual(measured.measurement.context.contextCost.entries, []);
  assert.equal(measured.measurement.context.contextCost.open, 0);
});

test("CTX02c the JSON lists the 20 largest context-cost entries of section D.1, while the open count and the counts per kind keep the totals", () => {
  const files = Object.fromEntries(Array.from({ length: 25 }, (_unused, index) => [`src/lib/s${index}.mjs`, blob(33 * KIB + index)]));
  const cost = measureArchitecture({ rootDir: fixture({ files }) }).measurement.context.contextCost;
  assert.deepEqual([cost.open, cost.counts.source, cost.entries.length], [25, 25, 20]);
  assert.deepEqual([cost.entries[0].bytes, cost.entries[19].bytes], [33 * KIB + 24, 33 * KIB + 5], "the largest first, the smallest five dropped from the list");
});

test("CTX03 the module report gives size and share, flags an outlier only above twice its even share and 15 per cent, and never makes a finding", () => {
  const four = (a, b, c, d) => fixture({ modules: { a: ["src/a/**"], b: ["src/b/**"], c: ["src/c/**"], d: ["src/d/**"] }, deps: {}, files: {
    "src/a/x.mjs": blob(a), "src/b/x.mjs": blob(b), "src/c/x.mjs": blob(c), "src/d/x.mjs": blob(d), "src/a/x.test.mjs": blob(50 * KIB),
  } });
  const outlier = measureArchitecture({ rootDir: four(10000, 500, 500, 500) });
  assert.equal(outlier.status, "pass");
  const rows = Object.fromEntries(outlier.measurement.context.moduleReport.modules.map((row) => [row.id, row]));
  assert.deepEqual([rows.a.handWrittenFiles, rows.a.handWrittenBytes, rows.a.handWrittenLines], [1, 10000, 1], "a test file is not hand-written source");
  assert.deepEqual([rows.a.share.bytes, rows.b.share.bytes], [87, 4.3]);
  assert.deepEqual(Object.entries(rows).filter(([, row]) => row.flags.includes("size-outlier")).map(([id]) => id), ["a"]);
  assert.equal(outlier.measurement.context.moduleReport.handWrittenTotal.bytes, 11500);
  const even = measureArchitecture({ rootDir: four(4000, 2500, 2000, 1500) });
  assert.deepEqual(even.measurement.context.moduleReport.modules.filter((row) => row.flags.length > 0), [], "40 per cent of four modules is not above twice the even share");
  const single = measureArchitecture({ rootDir: fixture({ files: { "src/lib/x.mjs": blob(5000) } }) });
  assert.deepEqual(single.measurement.context.moduleReport.modules.flatMap((row) => row.flags), [], "one or two modules can never be above twice their even share");
});

test("CTX04 the module report flags more than 8 allowed dependencies, a concept file over 8 KiB and an entry cost over 32 KiB", () => {
  const ids = Array.from({ length: 9 }, (_unused, index) => `m${index + 1}`);
  const modules = { hub: ["src/hub/**"], e8: ["src/e8/**"], ...Object.fromEntries(ids.map((id) => [id, [`src/${id}/**`]])) };
  const hubConcept = `${concept("hub", ["src/hub/**"], ids)}${"x".repeat(14 * KIB)}\n`;
  const files = { "architecture/map/hub.md": hubConcept, "src/hub/x.mjs": "export {};\n", "src/e8/x.mjs": "export {};\n", ...Object.fromEntries(ids.map((id) => [`src/${id}/x.mjs`, "export {};\n"])) };
  const root = fixture({ modules, deps: { hub: ids, e8: ids.slice(0, 8) }, files });
  const measured = measureArchitecture({ rootDir: root });
  assert.equal(measured.status, "pass", JSON.stringify(measured.violations));
  const rows = Object.fromEntries(measured.measurement.context.moduleReport.modules.map((row) => [row.id, row]));
  const indexBytes = Buffer.byteLength("# Map\n");
  assert.deepEqual([rows.hub.allowedDependencies, rows.e8.allowedDependencies], [9, 8]);
  assert.equal(rows.hub.conceptFileBytes, Buffer.byteLength(hubConcept));
  assert.equal(rows.hub.entryCostBytes, indexBytes + Buffer.byteLength(hubConcept) + 9 * 2 * KIB, "index + concept file + 2 KiB per allowed dependency");
  assert.deepEqual(rows.hub.flags, ["allowed-dependencies", "concept-file-size", "entry-cost"]);
  assert.deepEqual(rows.e8.flags, [], "exactly 8 dependencies and a small concept file are not flagged");
  assert.deepEqual(measured.measurement.context.moduleReport.thresholds, { maxAllowedDependencies: 8, maxFilesPerDirectory: 250, entryCostBytes: 32 * KIB, interfaceViewBytes: 2 * KIB, outlierShareOfEven: 2, outlierMinimumShare: 0.15 });
});

test("CTX05 the module report flags more than 250 source files directly inside one directory, and names the directory", () => {
  const many = (count) => Object.fromEntries(Array.from({ length: count }, (_unused, index) => [`src/lib/n${index}.mjs`, "export {};\n"]));
  const flagged = measureArchitecture({ rootDir: fixture({ files: { ...many(251), "src/lib/deep/y.mjs": "export {};\n" } }) });
  const lib = flagged.measurement.context.moduleReport.modules.find((row) => row.id === "lib");
  assert.deepEqual([lib.largestDirectory, lib.flags], [{ path: "src/lib", files: 251 }, ["files-per-directory"]]);
  const held = measureArchitecture({ rootDir: fixture({ files: many(250) }) });
  assert.deepEqual(held.measurement.context.moduleReport.modules.find((row) => row.id === "lib").flags, []);
  assert.equal(flagged.status, "pass");
});

test("CTX06 every new JSON field is additive: the existing keys of the check and the measurement keep their names and values", () => {
  const root = fixture({ files: { "src/app/main.mjs": 'import { x } from "../lib/x.mjs";\n', "src/lib/x.mjs": lines(3) } });
  const checked = checkArchitectureBoundaries({ rootDir: root });
  assert.deepEqual(Object.keys(checked).filter((key) => key !== "sizeDistribution" && !key.startsWith("_")).sort(), ["counts", "coverage", "policy", "rules", "schema", "staleExceptions", "status", "verdict", "violations"].sort());
  assert.deepEqual(checked.counts, { sourceFiles: 2, modules: 2, violations: 0, excepted: 0 });
  assert.equal(DEFAULT_LINE_BOUND, 1000);
  const measured = measureArchitecture({ rootDir: root });
  assert.deepEqual(Object.keys(measured.measurement).filter((key) => key !== "context").sort(), ["budgets", "modules", "schema"]);
  assert.deepEqual(Object.keys(measured.measurement.modules[0]).sort(), ["allowedDependencies", "budget", "id", "measuredDependencies", "overBudget", "ownedPaths", "sourceFiles", "sourceLines"]);
  assert.equal(measured.measurement.schema, "pipeline.architecture-measurement.v1");
  assert.deepEqual(JSON.parse(JSON.stringify(measured)), measured, "the output is plain JSON");
  const big = checkArchitectureBoundaries({ rootDir: fixture({ files: { "src/lib/huge.mjs": lines(DEFAULT_LINE_BOUND + 1) } }) });
  assert.deepEqual(rules(big), [["over-line-bound", "src/lib/huge.mjs", null]], "the line bound still decides, in lines");
});

const unownedFiles = (count) => Object.fromEntries(Array.from({ length: count }, (_unused, index) => [`tools/u${String(index).padStart(2, "0")}.mjs`, "export {};\n"]));

test("CTX07 the text output gives the counts and the first findings first; the full list stays in --json", () => {
  const root = fixture({ files: unownedFiles(15) });
  const run = spawnSync(process.execPath, [SCRIPT, "--root", root], { encoding: "utf8" });
  assert.equal(run.status, 1);
  const out = run.stdout.split("\n");
  assert.match(out[0], /^Architecture boundary check: findings \(15 source files, 15 violations, 0 accepted\)$/u);
  assert.match(out[1], /^ {2}by rule: unowned-path 15$/u);
  const findings = out.filter((line) => line.startsWith("  - [unowned-path]"));
  assert.equal(findings.length, 10, "only the first findings are listed");
  assert.match(findings[0], /tools\/u00\.mjs/u);
  assert.ok(out.some((line) => /5 more findings; the full list is in --json/u.test(line)));
  assert.ok(out.findIndex((line) => line.includes("by rule")) < out.findIndex((line) => line.startsWith("  - [unowned-path]")), "the summary comes before the findings");
  assert.match(out.filter(Boolean).at(-1), /Not seen: runtime or browser globals/u, "the coverage statement stays");
  assert.ok(out.some((line) => /^ {2}hand-written source: 15 files/u.test(line)), "the size distribution is in the summary");
  const json = JSON.parse(spawnSync(process.execPath, [SCRIPT, "--root", root, "--json"], { encoding: "utf8" }).stdout);
  assert.equal(json.violations.length, 15);
  assert.equal(json.sizeDistribution.handWritten.files, 15);
});

test("CTX08 the Verify adapter keeps its JSON line and exit code, and prints the summary and the first findings to stderr", () => {
  const consumer = (root) => spawnSync(process.execPath, ["--input-type=module", "-e",
    `const check = await import(${JSON.stringify(pathToFileURL(SCRIPT).href)}); process.exitCode = check.runConsumerVerifyCheck("architecture");`], { cwd: root, encoding: "utf8" });
  const failing = consumer(fixture({ files: unownedFiles(15) }));
  assert.equal(failing.status, 1);
  const stdout = failing.stdout.trim().split("\n");
  assert.equal(stdout.length, 1, "stdout is still the one JSON line");
  const json = JSON.parse(stdout[0]);
  assert.deepEqual([json.status, json.violations.length, json.measurement.schema], ["findings", 15, "pipeline.architecture-measurement.v1"]);
  const err = failing.stderr.split("\n");
  assert.match(err[0], /^architecture check findings: 15 violations \(unowned-path 15\)/u);
  assert.equal(err.filter((line) => line.startsWith("[unowned-path]")).length, 10);
  assert.ok(err.some((line) => /5 more findings; the full list is the JSON line above/u.test(line)));
  assert.ok(err.some((line) => /fix the code or declare the module, path or dependency in architecture\/map/u.test(line)), "the repair line stays");
  const passing = consumer(fixture({ files: { "src/lib/big.mjs": blob(33 * KIB) } }));
  assert.equal(passing.status, 0, passing.stderr);
  assert.equal(JSON.parse(passing.stdout.trim()).verdict.reportOnlyOpen[0].classId, "context-cost");
  assert.match(passing.stderr, /report-only context-cost: 1 entry over a threshold/u);
});

// C33-AFB (AC-108, architecture-bounds-verification-2026-11-19.md section F row 7): a relative import of an ALLOWED dependency that reaches a file outside that module's `publicContracts` is REPORTED
// in the measurement context (`contractBypass`) and as one text line. It only reports: no status, finding, exit code, verdict class or format changes.
const bypassFiles = (imports) => ({
  "src/app/main.mjs": `${imports.map((spec, index) => `import x${index} from "${spec}";`).join("\n")}\n`,
  "src/lib/api.mjs": "export default 1;\n", "src/lib/internal.mjs": "export default 2;\n", "src/lib/more.mjs": "export default 3;\n", "src/lib/last.mjs": "export default 4;\n", "src/lib/public/open.mjs": "export default 5;\n",
});
const bypassSeams = { readCandidate: () => "a".repeat(40), now: () => new Date("2026-11-20T10:00:00.000Z") };

test("BYP01 an import of an allowed dependency's file outside its publicContracts is reported with importer, target file and target module; a contract file is not", () => {
  const root = fixture({ contracts: { lib: ["src/lib/api.mjs"] }, files: bypassFiles(["../lib/api.mjs", "../lib/internal.mjs"]) });
  const measured = measureArchitecture({ rootDir: root }, bypassSeams);
  assert.equal(measured.status, "pass", JSON.stringify(measured.violations));
  assert.deepEqual(measured.measurement.context.contractBypass, { open: 1, modules: [{ id: "app", imports: 1, examples: [{ file: "src/app/main.mjs", target: "src/lib/internal.mjs", module: "lib" }] }] });
  const onlyContracts = measureArchitecture({ rootDir: fixture({ contracts: { lib: ["src/lib/api.mjs"] }, files: bypassFiles(["../lib/api.mjs"]) }) }, bypassSeams);
  assert.deepEqual(onlyContracts.measurement.context.contractBypass, { open: 0, modules: [] }, "an import of a contract file is not reported");
});

test("BYP02 a module with no publicContracts, or with entries that match no tracked file, produces no report", () => {
  const files = bypassFiles(["../lib/internal.mjs"]);
  for (const contracts of [{}, { lib: ["src/lib/gone.mjs"] }, { lib: ["not-a-file-symbol"] }]) {
    const measured = measureArchitecture({ rootDir: fixture({ contracts, files }) }, bypassSeams);
    assert.deepEqual(measured.measurement.context.contractBypass, { open: 0, modules: [] }, JSON.stringify(contracts));
  }
});

test("BYP02b contracts that are documents or schemas (no importable file) produce no report; a mix of a document and a source file makes the source file the interface", () => {
  const files = { ...bypassFiles(["../lib/internal.mjs"]), "docs/contracts/application.md": "# contract\n" };
  const docsOnly = measureArchitecture({ rootDir: fixture({ contracts: { lib: ["docs/contracts/application.md"] }, files }) }, bypassSeams);
  assert.deepEqual(docsOnly.measurement.context.contractBypass, { open: 0, modules: [] }, "an import cannot name a document, so every import would be 'outside'");
  const mixed = measureArchitecture({ rootDir: fixture({ contracts: { lib: ["docs/contracts/application.md", "src/lib/api.mjs"] }, files }) }, bypassSeams);
  assert.deepEqual(mixed.measurement.context.contractBypass.modules.map((row) => [row.id, row.imports]), [["app", 1]]);
});

test("BYP03 a target that cannot be resolved is skipped; an extensionless target and a pattern entry resolve to the tracked file; a forbidden import is a finding, not a report", () => {
  const unresolved = measureArchitecture({ rootDir: fixture({ contracts: { lib: ["src/lib/api.mjs"] }, files: bypassFiles(["../lib/missing.mjs", "../lib/internal.mjs", "../lib/nothing"]) }) }, bypassSeams);
  assert.equal(unresolved.status, "pass");
  assert.deepEqual(unresolved.measurement.context.contractBypass.modules.map((row) => [row.id, row.imports]), [["app", 1]], "only the resolvable internal import counts");
  const resolved = measureArchitecture({ rootDir: fixture({ contracts: { lib: ["src/lib/public/**"] }, files: bypassFiles(["../lib/internal", "../lib/public/open.mjs"]) }) }, bypassSeams);
  assert.deepEqual(resolved.measurement.context.contractBypass.modules[0].examples.map((row) => row.target), ["src/lib/internal.mjs"], "an extensionless import resolves; a file under a contract pattern is a contract");
  const forbidden = measureArchitecture({ rootDir: fixture({ deps: {}, contracts: { lib: ["src/lib/api.mjs"] }, files: bypassFiles(["../lib/internal.mjs"]) }) }, bypassSeams);
  assert.deepEqual(rules(forbidden), [["forbidden-dependency", "src/app/main.mjs", "src/lib/internal.mjs"]]);
  assert.equal(forbidden.measurement.context.contractBypass.open, 0, "a dependency that is not allowed is already a finding, so it is not reported again");
});

test("BYP04 the number of imports is exact and only the first few examples are listed, in file order; two importing modules are counted apart", () => {
  const files = { ...bypassFiles(["../lib/internal.mjs", "../lib/more.mjs", "../lib/last.mjs", "../lib/api.mjs"]), "src/web/page.mjs": 'import a from "../lib/more.mjs";\n' };
  const root = fixture({ modules: { app: ["src/app/**"], lib: ["src/lib/**"], web: ["src/web/**"] }, deps: { app: ["lib"], web: ["lib"] }, contracts: { lib: ["src/lib/api.mjs"] }, files });
  const bypass = measureArchitecture({ rootDir: root }, bypassSeams).measurement.context.contractBypass;
  assert.equal(bypass.open, 4);
  assert.deepEqual(bypass.modules.map((row) => [row.id, row.imports, row.examples.length]), [["app", 3, 3], ["web", 1, 1]]);
  assert.deepEqual(bypass.modules[0].examples.map((row) => row.target), ["src/lib/internal.mjs", "src/lib/last.mjs", "src/lib/more.mjs"]);
});

test("BYP05 the report changes no status, finding, exit code, verdict class or existing key", () => {
  const withoutContracts = fixture({ files: bypassFiles(["../lib/internal.mjs", "../lib/more.mjs"]) });
  const withContracts = fixture({ contracts: { lib: ["src/lib/api.mjs"] }, files: bypassFiles(["../lib/internal.mjs", "../lib/more.mjs"]) });
  const before = measureArchitecture({ rootDir: withoutContracts }, bypassSeams);
  const after = measureArchitecture({ rootDir: withContracts }, bypassSeams);
  assert.equal(after.measurement.context.contractBypass.open, 2);
  assert.equal(exitCodeForBoundaryCheck(after), 0);
  assert.deepEqual([after.status, after.violations, after.counts, after.policy], [before.status, before.violations, before.counts, before.policy]);
  assert.deepEqual(after.verdict, before.verdict, "the stored verdict, with its reportOnlyOpen, is byte for byte what it was");
  assert.ok(!(after.verdict.reportOnlyOpen ?? []).some((entry) => /contract/u.test(entry.classId)), "not a report-only class of the verdict");
  assert.deepEqual(Object.keys(after.measurement.context).filter((key) => key !== "contractBypass").sort(), ["contextCost", "moduleReport"]);
  const failing = fixture({ deps: {}, contracts: { lib: ["src/lib/api.mjs"] }, files: bypassFiles(["../lib/internal.mjs"]) });
  assert.equal(exitCodeForBoundaryCheck(measureArchitecture({ rootDir: failing }, bypassSeams)), 1, "a blocking finding still blocks, as before");
  assert.deepEqual(Object.keys(checkArchitectureBoundaries({ rootDir: withContracts })).filter((key) => /contract/iu.test(key)), [], "the blocking check result has no new key");
});

test("BYP06 the text output and the Verify adapter print one summary line, and only when there is something to report", () => {
  const withBypass = fixture({ contracts: { lib: ["src/lib/api.mjs"] }, files: bypassFiles(["../lib/internal.mjs", "../lib/more.mjs"]) });
  const run = spawnSync(process.execPath, [SCRIPT, "--root", withBypass], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stdout);
  const summary = run.stdout.split("\n").filter((line) => line.includes("contract-bypass"));
  assert.equal(summary.length, 1);
  assert.match(summary[0], /^ {2}report-only contract-bypass: 2 imports reach a file outside the public contracts of an allowed dependency \(app 2\); first: src\/app\/main\.mjs -> src\/lib\/internal\.mjs \(lib\)$/u);
  const adapter = spawnSync(process.execPath, ["--input-type=module", "-e",
    `const check = await import(${JSON.stringify(pathToFileURL(SCRIPT).href)}); process.exitCode = check.runConsumerVerifyCheck("architecture");`], { cwd: withBypass, encoding: "utf8" });
  assert.equal(adapter.status, 0, adapter.stderr);
  assert.equal(adapter.stdout.trim().split("\n").length, 1, "stdout is still the one JSON line");
  assert.equal(adapter.stderr.split("\n").filter((line) => line.includes("contract-bypass")).length, 1);
  const quiet = spawnSync(process.execPath, [SCRIPT, "--root", fixture({ files: bypassFiles(["../lib/internal.mjs"]) })], { encoding: "utf8" });
  assert.ok(!quiet.stdout.includes("contract-bypass"), "no contracts, no line");
});

// C33-AFF (AC-108, architecture-bounds-verification-2026-11-19.md section F rows 5 and 6): two OPTIONAL files feed the REPORTS only. `architecture/check-profile.json` overrides report thresholds and marks files
// generated for the reports; `architecture/dependency-edges.json` lists module edges that are reported against allowedDependencies. Nothing blocks, a missing file changes nothing, and a malformed
// file is reported and ignored.
const PROFILE = "architecture/check-profile.json";
const EDGES = "architecture/dependency-edges.json";
const asJson = (value) => JSON.stringify(value, null, 2);
const profileOf = (rest) => ({ version: 1, ...rest });
const edgesOf = (edges) => ({ version: 1, edges });
const optionalBase = { "src/app/main.mjs": 'import x from "../lib/x.mjs";\n', "src/lib/x.mjs": "export default 1;\n" };
const contextOf = (root) => measureArchitecture({ rootDir: root }, bypassSeams).measurement.context;
const DEFAULT_COST_THRESHOLDS = { sourceBytes: 32 * KIB, testBytes: 64 * KIB, dataBytes: 64 * KIB, conceptFileBytes: 8 * KIB, mapIndexBytes: 8 * KIB };
const withWeb = (files, optional = {}) => fixture({ modules: { app: ["src/app/**"], lib: ["src/lib/**"], web: ["src/web/**"] }, deps: { app: ["lib"] }, files: { ...files, ...optional } });

test("PRF01 a valid profile overrides the report thresholds it names and no others; a missing file changes nothing, not even a key", () => {
  const files = { ...optionalBase, "src/lib/big.mjs": blob(3 * KIB), "src/web/w.mjs": "export {};\n" };
  const plain = contextOf(withWeb(files));
  assert.equal(plain.contextCost.open, 0, "3 KiB is under the built-in 32 KiB");
  assert.deepEqual(Object.keys(plain).sort(), ["contextCost", "contractBypass", "moduleReport"], "no file, no new key");
  const profile = profileOf({ thresholds: { contextCost: { sourceBytes: 2 * KIB }, moduleReport: { maxAllowedDependencies: 1 } } });
  const applied = measureArchitecture({ rootDir: withWeb({ ...files }, { [PROFILE]: asJson(profile), "architecture/map/app.md": concept("app", ["src/app/**"], ["lib", "web"]) }) }, bypassSeams);
  assert.equal(applied.status, "pass", JSON.stringify(applied.violations));
  const ctx = applied.measurement.context;
  assert.deepEqual(ctx.contextCost.thresholds, { ...DEFAULT_COST_THRESHOLDS, sourceBytes: 2 * KIB }, "only the named threshold changes");
  assert.deepEqual(ctx.contextCost.entries.map((entry) => [entry.kind, entry.path, entry.bytes, entry.threshold]), [["source", "src/lib/big.mjs", 3 * KIB, 2 * KIB]]);
  assert.equal(ctx.moduleReport.thresholds.maxAllowedDependencies, 1);
  assert.equal(ctx.moduleReport.thresholds.maxFilesPerDirectory, 250, "a threshold the file does not name keeps its built-in value");
  assert.deepEqual(ctx.moduleReport.modules.find((row) => row.id === "app").flags, ["allowed-dependencies"]);
  assert.deepEqual(ctx.checkProfile, { status: "applied", path: PROFILE, errors: [], thresholdsOverridden: 2, generatedSourceFiles: 0 });
  assert.deepEqual(Object.keys(ctx).sort(), ["checkProfile", "contextCost", "contractBypass", "moduleReport"]);
});

test("PRF02 generated patterns take files out of the two size reports only: exact path, directory (not a name prefix) and suffix; the blocking line bound still applies to them", () => {
  const files = {
    ...optionalBase, "src/lib/gen/a.mjs": blob(40 * KIB), "src/lib/schema.g.mjs": blob(40 * KIB), "src/lib/exact.mjs": blob(40 * KIB), "src/lib/real.mjs": blob(40 * KIB),
    "src/lib/generator.mjs": blob(40 * KIB), "src/lib/data/g.json": blob(70 * KIB), "src/lib/gen/long.mjs": lines(DEFAULT_LINE_BOUND + 1),
  };
  const generated = { paths: ["src/lib/exact.mjs"], directories: ["src/lib/gen", "src/lib/data/"], suffixes: [".g.mjs"] };
  const plainRoot = fixture({ files });
  const root = fixture({ files: { ...files, [PROFILE]: asJson(profileOf({ generated })) } });
  const plain = measureArchitecture({ rootDir: plainRoot }, bypassSeams);
  const measured = measureArchitecture({ rootDir: root }, bypassSeams);
  const reported = (result) => result.measurement.context.contextCost.entries.map((entry) => entry.path).sort();
  assert.deepEqual(reported(plain), ["src/lib/data/g.json", "src/lib/exact.mjs", "src/lib/gen/a.mjs", "src/lib/generator.mjs", "src/lib/real.mjs", "src/lib/schema.g.mjs"]);
  assert.deepEqual(reported(measured), ["src/lib/generator.mjs", "src/lib/real.mjs"], "a directory entry matches the directory, not a file that merely starts with its name");
  assert.equal(measured.measurement.context.moduleReport.modules.find((row) => row.id === "lib").handWrittenFiles, 3, "x, real and generator.mjs remain hand-written");
  assert.deepEqual(measured.measurement.context.checkProfile, { status: "applied", path: PROFILE, errors: [], thresholdsOverridden: 0, generatedSourceFiles: 4 });
  assert.deepEqual(rules(measured), [["over-line-bound", "src/lib/gen/long.mjs", null]], "the line bound still decides over a file the profile calls generated");
  assert.deepEqual(rules(measured), rules(plain));
  assert.equal(exitCodeForBoundaryCheck(measured), 1);
  assert.deepEqual(measured.sizeDistribution, plain.sizeDistribution, "the existing sizeDistribution key is not changed by the profile");
});

const bigFile = { ...optionalBase, "src/lib/big.mjs": blob(33 * KIB), "db/schema.sql": "select 1;\n" };
const MALFORMED_PROFILES = [
  ["not JSON, with the line", "{\n  \"version\": 1,\n  oops\n}", /not JSON at line 3/u],
  ["a syntax error on line 4 of a longer file", '{\n  "version": 1,\n  "generated": {\n    "paths": ["a.mjs" "b.mjs"]\n  }\n}', /not JSON at line 4/u],
  ["an empty file, with no line claimed", "", /not JSON \(/u],
  ["not an object", "[]", /must be an object/u],
  ["an unknown key (a new source extension cannot be added)", asJson(profileOf({ sourceExtensions: [".sql"] })), /unknown key "sourceExtensions"/u],
  ["an unknown version", asJson({ version: 2 }), /unknown version 2/u],
  ["no version", asJson({ thresholds: {} }), /version must be 1/u],
  ["a threshold of the wrong type", asJson(profileOf({ thresholds: { contextCost: { sourceBytes: "big" } } })), /thresholds\.contextCost\.sourceBytes must be a positive number/u],
  ["a negative threshold", asJson(profileOf({ thresholds: { moduleReport: { maxFilesPerDirectory: -5 } } })), /thresholds\.moduleReport\.maxFilesPerDirectory must be a positive number/u],
  ["a share above 1", asJson(profileOf({ thresholds: { moduleReport: { outlierMinimumShare: 1.5 } } })), /thresholds\.moduleReport\.outlierMinimumShare/u],
  ["an unknown threshold key", asJson(profileOf({ thresholds: { contextCost: { sourceBytez: 1 } } })), /unknown key "thresholds\.contextCost\.sourceBytez"/u],
  ["an unknown threshold group", asJson(profileOf({ thresholds: { fileLines: { x: 1 } } })), /unknown key "thresholds\.fileLines"/u],
  ["a glob in a generated path", asJson(profileOf({ generated: { paths: ["src/**/gen.mjs"] } })), /generated\.paths\[0\] must be a plain path, no glob/u],
  ["a parent segment in a directory", asJson(profileOf({ generated: { directories: ["src/../x"] } })), /generated\.directories\[0\]/u],
  ["generated.paths not a list", asJson(profileOf({ generated: { paths: "src/a.mjs" } })), /generated\.paths must be a list/u],
  ["an unknown generated key", asJson(profileOf({ generated: { globs: [] } })), /unknown key "generated\.globs"/u],
  ["a file over the size cap", `${asJson(profileOf({}))}${" ".repeat(300 * KIB)}`, /larger than 262144 bytes/u],
];

test("PRF03 a malformed, unknown-version or unknown-key profile is named with its line or key, ignored, and falls back to the built-in numbers; nothing blocks and nothing throws", () => {
  const plain = measureArchitecture({ rootDir: fixture({ files: bigFile }) }, bypassSeams);
  for (const [name, content, pattern] of MALFORMED_PROFILES) {
    const measured = measureArchitecture({ rootDir: fixture({ files: { ...bigFile, [PROFILE]: content } }) }, bypassSeams);
    const profile = measured.measurement.context.checkProfile;
    assert.equal(profile.status, "ignored", name);
    assert.equal(profile.path, PROFILE, name);
    assert.ok(profile.errors.length >= 1 && profile.errors.every((line) => line.startsWith(`${PROFILE}: `)), name);
    assert.match(profile.errors.join("\n"), pattern, name);
    if (name === "an empty file, with no line claimed") assert.ok(!/ at line /u.test(profile.errors[0]), name);
    assert.deepEqual(measured.measurement.context.contextCost, plain.measurement.context.contextCost, `${name}: the built-in thresholds apply`);
    assert.deepEqual(measured.measurement.context.moduleReport, plain.measurement.context.moduleReport, name);
    assert.deepEqual([measured.status, measured.violations, measured.counts, exitCodeForBoundaryCheck(measured)], [plain.status, plain.violations, plain.counts, 0], `${name}: nothing blocks`);
  }
});

test("EDG01 an edge that is not in the importing module's allowedDependencies is reported with its evidence file; a declared edge, a self edge and a duplicate are not", () => {
  const files = { ...optionalBase, "src/web/w.mjs": "export {};\n" };
  const edges = [
    { from: "app", to: "lib", evidence: "src/app/main.py" }, // declared
    { from: "app", to: "web", evidence: "src/app/main.py" }, { from: "app", to: "web", evidence: "src/app/main.py" }, { from: "app", to: "web", evidence: "src/app/b.py" },
    { from: "web", to: "lib", evidence: "src/web/w.py" }, { from: "web", to: "web", evidence: "src/web/w.py" }, // the second is a self edge
    { from: "app", to: "ghost", evidence: "src/app/g.py" }, { from: "ghost", to: "app", evidence: "src/app/g.py" }, // modules the map does not have
  ];
  const root = withWeb(files, { [EDGES]: asJson(edgesOf(edges)) });
  const measured = measureArchitecture({ rootDir: root }, bypassSeams);
  assert.equal(measured.status, "pass", JSON.stringify(measured.violations));
  assert.equal(exitCodeForBoundaryCheck(measured), 0);
  assert.deepEqual(measured.measurement.context.dependencyEdges, {
    status: "applied", path: EDGES, errors: [], edges: 6, declared: 1, unknownModules: 2, open: 3, modules: [{ id: "app", open: 2 }, { id: "web", open: 1 }],
    entries: [{ from: "app", to: "web", evidence: "src/app/b.py" }, { from: "app", to: "web", evidence: "src/app/main.py" }, { from: "web", to: "lib", evidence: "src/web/w.py" }],
  });
  assert.deepEqual(Object.keys(measured.measurement.context).sort(), ["contextCost", "contractBypass", "dependencyEdges", "moduleReport"]);
});

const MALFORMED_EDGES = [
  ["not JSON, with the line", "{\n  \"version\": 1,\n  oops\n}", /not JSON at line 3/u],
  ["a syntax error on line 4 of a longer file", '{\n  "version": 1,\n  "edges": [\n    { "from": "app", "to": "lib" "evidence": "x.py" }\n  ]\n}', /not JSON at line 4/u],
  ["not an object", "[]", /must be an object/u],
  ["an unknown top-level key", asJson({ ...edgesOf([]), enforce: true }), /unknown key "enforce"/u],
  ["an unknown version", asJson({ version: 3, edges: [] }), /unknown version 3/u],
  ["edges not a list", asJson({ version: 1, edges: {} }), /edges must be a list/u],
  ["an edge without evidence", asJson(edgesOf([{ from: "app", to: "lib" }])), /edges\[0\] must be \{from, to, evidence\}/u],
  ["an edge with an extra key", asJson(edgesOf([{ from: "app", to: "lib", evidence: "a.py", weight: 1 }])), /edges\[0\] must be \{from, to, evidence\}/u],
  ["a module id that is not a string", asJson(edgesOf([{ from: 1, to: "lib", evidence: "a.py" }])), /edges\[0\]\.from must be a non-empty string/u],
  ["an absolute evidence path", asJson(edgesOf([{ from: "app", to: "lib", evidence: "/etc/passwd" }])), /edges\[0\]\.evidence must be a relative path inside the project/u],
  ["an evidence path leaving the project", asJson(edgesOf([{ from: "app", to: "lib", evidence: "../x.py" }])), /edges\[0\]\.evidence must be a relative path inside the project/u],
  ["a file over the size cap", `${asJson(edgesOf([]))}${" ".repeat(300 * KIB)}`, /larger than 262144 bytes/u],
];

test("EDG02 a malformed dependency-edges file is named with its line or key and ignored; it adds no entry, blocks nothing and throws nothing", () => {
  const plain = measureArchitecture({ rootDir: fixture({ files: optionalBase }) }, bypassSeams);
  for (const [name, content, pattern] of MALFORMED_EDGES) {
    const measured = measureArchitecture({ rootDir: fixture({ files: { ...optionalBase, [EDGES]: content } }) }, bypassSeams);
    assert.deepEqual(Object.keys(measured.measurement.context.dependencyEdges).sort(), ["errors", "path", "status"], name);
    const edges = measured.measurement.context.dependencyEdges;
    assert.deepEqual([edges.status, edges.path], ["ignored", EDGES], name);
    assert.ok(edges.errors.every((line) => line.startsWith(`${EDGES}: `)), name);
    assert.match(edges.errors.join("\n"), pattern, name);
    assert.deepEqual([measured.status, measured.violations, measured.counts, exitCodeForBoundaryCheck(measured)], [plain.status, plain.violations, plain.counts, 0], `${name}: nothing blocks`);
    assert.deepEqual(measured.verdict, plain.verdict, name);
  }
});

test("EDG03 with and without both files the blocking result is byte for byte the same (status, findings, counts, policy, exit code, the verdict's blocking fields, the existing measurement keys); neither file is a verdict class or a new source file", () => {
  const failingFiles = { ...optionalBase, "src/web/w.mjs": 'import a from "../app/main.mjs";\n', "tools/loose.mjs": "export {};\n", "db/schema.sql": "select 1;\n", "src/lib/gen/g.mjs": lines(DEFAULT_LINE_BOUND + 5), "src/lib/mid.mjs": blob(3 * KIB) };
  const edges = asJson(edgesOf([{ from: "app", to: "web", evidence: "src/app/main.py" }, { from: "lib", to: "app", evidence: "src/lib/x.py" }]));
  // `neutral` changes no report number: the whole verdict and the whole text are then equal. `effective` lowers a threshold and marks a directory generated, so the existing `context-cost` class may open
  // (a printed label in `reportOnlyOpen`, read by nothing else): the blocking fields stay equal and only that class may differ.
  const variants = [
    ["neutral", { [PROFILE]: asJson(profileOf({ thresholds: { contextCost: { sourceBytes: 32 * KIB } }, generated: { directories: ["vendor/gen"] } })), [EDGES]: edges }],
    ["effective", { [PROFILE]: asJson(profileOf({ thresholds: { contextCost: { sourceBytes: KIB } }, generated: { directories: ["src/lib/gen"] } })), [EDGES]: edges }],
  ];
  for (const [variant, optional] of variants) for (const files of [{ ...optionalBase, "src/lib/mid.mjs": blob(3 * KIB) }, failingFiles]) {
    const plainRoot = withWeb(files);
    const fullRoot = withWeb(files, optional);
    const [plain, full] = [measureArchitecture({ rootDir: plainRoot }, bypassSeams), measureArchitecture({ rootDir: fullRoot }, bypassSeams)];
    for (const key of ["status", "violations", "counts", "policy", "staleExceptions", "rules", "coverage", "schema", "sizeDistribution"]) assert.deepEqual(full[key], plain[key], `${variant} ${key}`);
    assert.deepEqual({ ...full.verdict, reportOnlyOpen: null }, { ...plain.verdict, reportOnlyOpen: null }, `${variant}: the verdict's verdict, effect, currency, scope and candidate`);
    if (variant === "neutral") assert.deepEqual(full.verdict, plain.verdict, "a profile that changes no number leaves the whole verdict as it was");
    else {
      const classes = (result) => result.verdict.reportOnlyOpen.map((entry) => entry.classId);
      assert.deepEqual(classes(full).filter((id) => !classes(plain).includes(id)), ["context-cost"], "only the existing class may open, and here it does");
      assert.ok(!classes(plain).includes("context-cost"));
      assert.deepEqual(classes(plain).filter((id) => !classes(full).includes(id)), [], "no class closes");
    }
    assert.deepEqual(Object.keys(full).sort(), Object.keys(plain).sort(), "the result has no new top-level key");
    for (const key of ["budgets", "modules", "schema"]) assert.deepEqual(full.measurement[key], plain.measurement[key], `${variant} ${key}`);
    assert.equal(exitCodeForBoundaryCheck(full), exitCodeForBoundaryCheck(plain));
    assert.ok(!(full.verdict.reportOnlyOpen ?? []).some((entry) => /edge|profile/iu.test(entry.classId)), "neither report is a class of the verdict");
    assert.ok(full.measurement.context.dependencyEdges.open > 0 && full.measurement.context.checkProfile.status === "applied", "the files were read");
    const [plainCheck, fullCheck] = [checkArchitectureBoundaries({ rootDir: plainRoot }, bypassSeams), checkArchitectureBoundaries({ rootDir: fullRoot }, bypassSeams)];
    assert.deepEqual(Object.keys(fullCheck).sort(), Object.keys(plainCheck).sort(), "the blocking check result has no new key");
    assert.deepEqual([fullCheck.status, fullCheck.violations, fullCheck.counts], [plainCheck.status, plainCheck.violations, plainCheck.counts]);
    const [plainRun, fullRun] = [spawnSync(process.execPath, [SCRIPT, "--root", plainRoot], { encoding: "utf8" }), spawnSync(process.execPath, [SCRIPT, "--root", fullRoot], { encoding: "utf8" })];
    assert.equal(fullRun.status, plainRun.status, "the CLI exit code");
    const blocking = (run) => run.stdout.split("\n").filter((line) => line.startsWith("Architecture boundary check:") || line.startsWith("  by rule:") || line.startsWith("  - ["));
    assert.deepEqual(blocking(fullRun), blocking(plainRun), `${variant}: the header, the by-rule line and the findings of the text are equal`);
    if (variant === "neutral") assert.deepEqual(fullRun.stdout.split("\n").filter((line) => !/check-profile|dependency-edges/u.test(line)), plainRun.stdout.split("\n"), "the text output differs only by the new report lines");
  }
});

test("EDG04 the text output and the Verify adapter print one summary line per file that is present, naming the first edge and its evidence; a clean or absent file prints no edge line", () => {
  const edgeRoot = withWeb(optionalBase, { [EDGES]: asJson(edgesOf([{ from: "app", to: "web", evidence: "src/app/main.py" }, { from: "web", to: "lib", evidence: "src/web/w.py" }])), [PROFILE]: asJson(profileOf({ thresholds: { contextCost: { sourceBytes: 4 * KIB } } })) });
  const run = spawnSync(process.execPath, [SCRIPT, "--root", edgeRoot], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stdout);
  const edgeLines = run.stdout.split("\n").filter((line) => line.includes("dependency-edges"));
  assert.equal(edgeLines.length, 1);
  assert.match(edgeLines[0], /^ {2}report-only dependency-edges: 2 edges are not in the allowedDependencies of the importing module \(app 1, web 1\); first: app -> web, evidence src\/app\/main\.py$/u);
  assert.equal(run.stdout.split("\n").filter((line) => line.includes("check-profile")).length, 1);
  assert.match(run.stdout, /^ {2}check-profile applied: 1 threshold overridden, 0 source files marked generated for the reports$/mu);
  const adapter = spawnSync(process.execPath, ["--input-type=module", "-e", `const check = await import(${JSON.stringify(pathToFileURL(SCRIPT).href)}); process.exitCode = check.runConsumerVerifyCheck("architecture");`], { cwd: edgeRoot, encoding: "utf8" });
  assert.equal(adapter.status, 0, adapter.stderr);
  assert.equal(adapter.stdout.trim().split("\n").length, 1, "stdout is still the one JSON line");
  assert.equal(adapter.stderr.split("\n").filter((line) => line.includes("dependency-edges")).length, 1);
  const bad = spawnSync(process.execPath, [SCRIPT, "--root", fixture({ files: { ...optionalBase, [PROFILE]: "{ nope", [EDGES]: asJson({ version: 2, edges: [] }) } })], { encoding: "utf8" });
  assert.equal(bad.status, 0, bad.stdout);
  assert.match(bad.stdout, /^ {2}report-only check-profile ignored: architecture\/check-profile\.json: not JSON at line 1.*; the built-in thresholds apply$/mu);
  assert.match(bad.stdout, /^ {2}report-only dependency-edges ignored: architecture\/dependency-edges\.json: unknown version 2.*; no edge is reported$/mu);
  const clean = spawnSync(process.execPath, [SCRIPT, "--root", withWeb(optionalBase, { [EDGES]: asJson(edgesOf([{ from: "app", to: "lib", evidence: "src/app/main.py" }])) })], { encoding: "utf8" });
  assert.ok(!clean.stdout.includes("dependency-edges"), "every edge is declared: nothing to report");
  const quiet = spawnSync(process.execPath, [SCRIPT, "--root", withWeb(optionalBase)], { encoding: "utf8" });
  assert.ok(!/check-profile|dependency-edges/u.test(quiet.stdout), "no file, no line");
});

test("EDG05 the number of open edges is exact and the JSON lists only the first 20, in module and evidence order", () => {
  const ids = Array.from({ length: 25 }, (_unused, index) => `m${String(index).padStart(2, "0")}`);
  const root = fixture({ modules: { app: ["src/app/**"], ...Object.fromEntries(ids.map((id) => [id, [`src/${id}/**`]])) }, deps: {}, files: {
    "src/app/main.mjs": "export {};\n", [EDGES]: asJson(edgesOf(ids.map((id) => ({ from: "app", to: id, evidence: `src/app/${id}.py` })).reverse())),
  } });
  const edges = measureArchitecture({ rootDir: root }, bypassSeams).measurement.context.dependencyEdges;
  assert.deepEqual([edges.open, edges.edges, edges.entries.length], [25, 25, 20]);
  assert.deepEqual([edges.entries[0].to, edges.entries[19].to], ["m00", "m19"]);
});
