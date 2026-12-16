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
  extractGlobalAccesses,
  extractScriptSources,
  measureArchitecture,
  owningModules,
  previewArchitectureBoundaries,
  proposeBoundaryPolicy,
} from "./architecture-boundary-check.mjs";
import { extractJsImports } from "./architecture-fitness.mjs";
import { loadMapBundle } from "./module-inventory.mjs";
import { CONTRACT_BYPASS_BASELINE_PATH, contractBypassBaselineFields } from "../lib/architecture-contract-bypass-ratchet.mjs";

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

// T2-01 (candidate 33, architecture remediation plan B.5 Final, map transaction T2): the layer order of this plugin (ADR-0107) is the declared
// module graph itself (pipeline-core-lib below pipeline-core-guard below the peers pipeline-core-hooks and pipeline-core-scripts), enforced by the
// forbidden-dependency rule of the check over the live tree. This case replaces the interim shrink-only offender list of the plan (R1).
// A test file's import is not a dependency finding (ADR-0109), so the finding list is the non-test imports.
test("T2-01 the live tree has no forbidden-dependency finding: the declared layer graph holds for every non-test file", () => {
  const result = checkArchitectureBoundaries({ rootDir: fileURLToPath(new URL("../../..", import.meta.url)) });
  assert.notEqual(result.status, "not-applicable", "the live tree has a map");
  const forbidden = result.violations.filter((violation) => violation.rule === "forbidden-dependency").map((violation) => `${violation.file} -> ${violation.target}`);
  assert.deepEqual(forbidden, [], `upward or undeclared import(s); move the shared code down into the plugin library instead of declaring a dependency: ${forbidden.join(", ")}`);
});

test("C72-B7 --write-policy names the design route and the signed override on a forbidden-dependency exception, and leaves every other reason as it was", () => {
  const proposed = proposeBoundaryPolicy({ _observed: [{ rule: "forbidden-dependency", file: "pwa/a.js", target: "core/b.js" }, { rule: "unowned-path", file: "c.js" }] });
  const [dependency, unowned] = proposed.exceptions;
  assert.match(dependency.reason, /declared in the signed design's allowedDependencies/u);
  assert.match(dependency.reason, /signed override \(ADR-0096\)/u);
  assert.equal(unowned.reason, "accepted when the boundary check was adopted; fix it and remove this entry");
});

// C72 W3-P2 (B7, module keying): the entry a design-approval writes is {from, to, origin, designDigest}; the check admits an import by the owning modules of the importing and the imported file,
// only for an entry bound to the ACTIVE approved design and only for a pair that design declares. `deps.activeDesign(root)` is the injectable reader of that design ({ digest, pairs }).
const DIGEST = "a".repeat(64);
const pairEntry = (extra = {}) => ({ from: "app", to: "lib", origin: "design-approval", designDigest: DIGEST, ...extra });
const pairPolicy = (modulePairs, exceptions = []) => ({ schema: BOUNDARY_POLICY_SCHEMA, lineBound: DEFAULT_LINE_BOUND, excludedPaths: [], exceptions, modulePairs });
const pairFiles = { "src/app/main.mjs": 'import { x } from "../lib/x.mjs";\n', "src/lib/x.mjs": "export const x = 1;\n", "src/lib/other.mjs": "export const o = 1;\n" };
const active = (digest = DIGEST, pairs = [{ from: "app", to: "lib" }]) => ({ activeDesign: () => ({ digest, pairs }) });
const pairRun = (policy, deps) => checkArchitectureBoundaries({ rootDir: fixture({ deps: {}, files: pairFiles, policy }) }, deps);

test("C72-W3P2 a module pair of the active approved design admits a file import by module ownership, for every file of the importing module", () => {
  const root = fixture({ deps: {}, files: { ...pairFiles, "src/app/second.mjs": 'import "../lib/other.mjs";\n' }, policy: pairPolicy([pairEntry()]) });
  const result = checkArchitectureBoundaries({ rootDir: root }, active());
  assert.equal(result.status, "pass", JSON.stringify(result.violations));
  assert.deepEqual(rules(result), []);
});

test("C72-W3P2 a module pair entry bound to another design (stale) is ignored and a file-keyed exception keeps working beside it", () => {
  const stale = pairRun(pairPolicy([pairEntry({ designDigest: "b".repeat(64) })]), active());
  assert.deepEqual(rules(stale), [["forbidden-dependency", "src/app/main.mjs", "src/lib/x.mjs"]]);
  const both = pairRun(pairPolicy([pairEntry({ designDigest: "b".repeat(64) })], [{ rule: "forbidden-dependency", path: "src/app/main.mjs", target: "src/lib/x.mjs", reason: "signed override" }]), active());
  assert.equal(both.status, "pass", "the file-keyed exception admits it as before");
});

test("C72-W3P2 an entry the active design does not declare, a reversed pair and a missing active design admit nothing", () => {
  const entry = pairPolicy([pairEntry()]);
  assert.deepEqual(rules(pairRun(entry, active(DIGEST, []))), [["forbidden-dependency", "src/app/main.mjs", "src/lib/x.mjs"]]);
  assert.deepEqual(rules(pairRun(pairPolicy([pairEntry({ from: "lib", to: "app" })]), active(DIGEST, [{ from: "lib", to: "app" }]))), [["forbidden-dependency", "src/app/main.mjs", "src/lib/x.mjs"]]);
  assert.deepEqual(rules(pairRun(entry, { activeDesign: () => null })), [["forbidden-dependency", "src/app/main.mjs", "src/lib/x.mjs"]]);
  assert.deepEqual(rules(pairRun(entry, { activeDesign: () => { throw new Error("unreadable"); } })), [["forbidden-dependency", "src/app/main.mjs", "src/lib/x.mjs"]]);
});

test("C72-W3P2 the local <script src> of an HTML file is admitted by the same module pair", () => {
  const root = fixture({ deps: {}, files: { "src/app/index.html": '<script src="../lib/x.js"></script>\n', "src/lib/x.js": "export {};\n" }, policy: pairPolicy([pairEntry()]) });
  assert.equal(checkArchitectureBoundaries({ rootDir: root }, active()).status, "pass");
  const refused = checkArchitectureBoundaries({ rootDir: fixture({ deps: {}, files: { "src/app/index.html": '<script src="../lib/x.js"></script>\n', "src/lib/x.js": "export {};\n" } }) }, active());
  assert.equal(refused.violations.length, 1);
});

test("C72-W3P2 a malformed module pair entry makes the policy invalid with the entry named", () => {
  for (const bad of [{ from: "app", to: "lib" }, pairEntry({ origin: "hand-written" }), pairEntry({ designDigest: "nope" }), pairEntry({ extra: 1 }), "app->lib"]) {
    const result = pairRun(pairPolicy([bad]), active());
    assert.equal(result.status, "policy-invalid", JSON.stringify(bad));
    assert.match(result.errors.join("\n"), /modulePairs\[0\]/u);
  }
  assert.equal(pairRun({ ...pairPolicy([]), modulePairs: "x" }, active()).status, "policy-invalid");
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
  const root = fixture({ deps: {}, files: { "src/app/main.mjs": lines(501), "src/lib/a.mjs": lines(900), "src/lib/b.mjs": lines(900), "src/lib/c.mjs": lines(900) } });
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

test("ABC16B the preview applies the accepted exceptions of the policy like the check: within its ratchet a pass, past it and any new violation a finding (C72 adopted-repository deadlock)", () => {
  const root = fixture({ map: false, files: {
    "src/app/main.mjs": 'import { x } from "../lib/x.mjs";\n',
    "src/app/migration.mjs": "export const a = 1;\nexport const b = 2;\nexport const c = 3;\nexport const d = 4;\nexport const e = 5;\n",
    "src/lib/x.mjs": "export const x = 1;\n",
  } });
  const modules = (allowed) => ({ ok: true, modules: [{ id: "app", ownedPaths: ["src/app/**"], allowedDependencies: allowed }, { id: "lib", ownedPaths: ["src/lib/**"], allowedDependencies: [] }] });
  const policy = (maxLines) => () => ({ ok: true, policy: { lineBound: 3, excludedPaths: [], source: BOUNDARY_POLICY_PATH, exceptions: [{ rule: "over-line-bound", path: "src/app/migration.mjs", maxLines, reason: "a rolled-out migration is never split" }] } });
  const accepted = previewArchitectureBoundaries({ rootDir: root, prd: "specs/f/prd.md" }, { readPrdModules: () => modules(["lib"]), readPolicy: policy(5) });
  assert.equal(accepted.status, "pass", JSON.stringify(accepted.violations));
  assert.equal(accepted.counts.excepted, 1);
  assert.equal(accepted.counts.observed, 1, "the raw finding is still counted");
  const pastRatchet = previewArchitectureBoundaries({ rootDir: root, prd: "specs/f/prd.md" }, { readPrdModules: () => modules(["lib"]), readPolicy: policy(4) });
  assert.equal(pastRatchet.status, "findings");
  assert.deepEqual(rules(pastRatchet), [["over-line-bound", "src/app/migration.mjs", null]]);
  assert.match(pastRatchet.violations[0].detail, /past its accepted 4 lines/u);
  const newDependency = previewArchitectureBoundaries({ rootDir: root, prd: "specs/f/prd.md" }, { readPrdModules: () => modules([]), readPolicy: policy(5) });
  assert.equal(newDependency.status, "findings");
  assert.deepEqual(rules(newDependency), [["forbidden-dependency", "src/app/main.mjs", "src/lib/x.mjs"]], "a violation with no accepted entry still refuses");
});

test("ABC16C a design block that is present but invalid is design-invalid with its field before any signature, never a silent design-unavailable (C72)", () => {
  const root = fixture({ map: false, files: { "src/app/main.mjs": "export {};\n" } });
  const invalid = previewArchitectureBoundaries({ rootDir: root, prd: "specs/f/prd.md" }, { readPrdModules: () => ({ ok: false, code: "ARCHITECTURE-DESIGN-PACKAGE-INVALID", message: "not valid", field: "repositoryKind", expected: "\"greenfield\"", rejectedValue: "existing" }) });
  assert.equal(invalid.status, "design-invalid");
  assert.equal(invalid.field, "repositoryKind");
  assert.equal(invalid.rejectedValue, "existing");
  assert.equal(exitCodeForBoundaryCheck(invalid), 2);
  const absent = previewArchitectureBoundaries({ rootDir: root, prd: "specs/f/prd.md" }, { readPrdModules: () => ({ ok: false, code: "ARCHITECTURE-DESIGN-PACKAGE-REQUIRED", message: "no block" }) });
  assert.equal(absent.status, "design-unavailable", "a PRD with no design block stays undecided, as before");
});

test("ABC16D a real PRD design block with repositoryKind existing or fitnessModel.revision 2 names that field in the preview (C72)", () => {
  const module = (id) => ({ id, responsibility: `the ${id} module`, nonResponsibilities: [], ownedPaths: [`src/${id}/**`], publicContracts: [`src/${id}/index.mjs`], allowedDependencies: [], authorityEffects: [], verificationEntryPoints: [`tests/${id}.test.mjs`], adrReferences: [] });
  const prd = (repositoryKind, revision) => `# PRD\n\n\`\`\`pipeline-architecture-design\n${JSON.stringify({
    schema: "pipeline.architecture-design.v1", repositoryKind,
    disposition: { decision: "approved-scoped", scope: ["specs/", "src/"], rationale: "fixture" },
    modules: [module("core")], implementationSurface: ["src/core/index.mjs"],
    fitnessModel: { schema: "pipeline.fitness-model.v1", profileId: "fixture", revision, allowedBoundaryCrossings: [], antiFragmentationPolicy: { minimumModuleFiles: 1 } },
  }, null, 2)}\n\`\`\`\n`;
  const root = fixture({ map: false, files: { "src/core/index.mjs": "export {};\n", "specs/existing.md": prd("existing", 1), "specs/revision.md": prd("greenfield", 2) } });
  const kind = previewArchitectureBoundaries({ rootDir: root, prd: "specs/existing.md" });
  assert.equal(kind.status, "design-invalid", JSON.stringify(kind));
  assert.equal(kind.field, "repositoryKind");
  assert.equal(kind.rejectedValue, "existing");
  const revision = previewArchitectureBoundaries({ rootDir: root, prd: "specs/revision.md" });
  assert.equal(revision.status, "design-invalid", JSON.stringify(revision));
  assert.equal(revision.field, "fitnessModel.revision");
  assert.equal(revision.rejectedValue, "2");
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
    deps: {},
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

// QG-04/07 update (C103-S5, ADR-0126 / C102 live blocker): cross-module and multi-module tests in no ownedPaths no longer emit unowned-path or derived ambiguous-ownership; non-test unowned files stay strict.
test("M3-02 a test that maps to two modules or none is exempt from derived ambiguous-ownership and unowned-path, while a non-test file stays unowned-path", () => {
  const root = fixture({
    files: {
      "src/app/shared.mjs": "export {};\n", "src/lib/shared.mjs": "export {};\n",
      "tests/shared.test.mjs": "export {};\n", "tests/orphan.test.mjs": "export {};\n", "tools/loose.mjs": "export {};\n",
    },
  });
  const result = checkArchitectureBoundaries({ rootDir: root });
  assert.deepEqual(rules(result), [["unowned-path", "tools/loose.mjs", null]]);
});

test("M3-03 a derived-owned test counts to its module and its import is an edge; since C33-O1 (ADR-0109) it is no dependency finding, while the same import from a source file is", () => {
  const files = { "src/app/main.mjs": "export {};\n", "src/lib/x.mjs": "export {};\n", "tests/app.test.mjs": 'import "../src/lib/x.mjs";\n' };
  assert.equal(checkArchitectureBoundaries({ rootDir: fixture({ files }) }).status, "pass");
  const loosened = checkArchitectureBoundaries({ rootDir: fixture({ deps: { app: [] }, files }) });
  assert.deepEqual(rules(loosened), [], "the test's import of a module its owner does not declare is not a finding (ADR-0107 Decision 4)");
  assert.deepEqual([...loosened._measured.edges.get("app") ?? []], ["lib"], "the owned test still contributes its edge to the graph");
  assert.equal(loosened._measured.usage.get("app").files, 2, "the derived owner counts the test");
  const source = checkArchitectureBoundaries({ rootDir: fixture({ deps: { app: [] }, files: { "src/app/main.mjs": 'import "../lib/x.mjs";\n', "src/lib/x.mjs": "export {};\n" } }) });
  assert.deepEqual(rules(source), [["forbidden-dependency", "src/app/main.mjs", "src/lib/x.mjs"]], "the same import from a source file is still refused");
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
  assert.equal(dropped.status, "pass", "without the exception the derivation applies: the test is owned by app, and since C33-O1 (ADR-0109) its import is no finding");
  assert.equal(dropped._measured.usage.get("app").files, 2, "the derived owner counts the test once the exception is dropped");
});

test("M3-05 an accepted unowned-path exception also covers a test that maps to two modules, and only the paths it names", () => {
  const files = {
    "src/app/shared.mjs": "export {};\n", "src/lib/shared.mjs": "export {};\n", "tests/shared.test.mjs": "export {};\n",
    "src/app/main.mjs": "export {};\n", "tests/main.test.mjs": "export {};\n",
  };
  const accepted = checkArchitectureBoundaries({ rootDir: fixture({ deps: {}, files, policy: unownedPolicy("tests/shared.test.mjs") }) });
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
  // QG-04/07 update (C103-S5, ADR-0126 / C102 live blocker): unowned cross-module test is exempt from unowned-path as well as over-line-bound.
  const unowned = checkArchitectureBoundaries({ rootDir: fixture({ files: { "src/lib/x.mjs": "export {};\n", "tests/misc.test.mjs": big } }) });
  assert.deepEqual(rules(unowned), [], "an unowned cross-module test is exempt from unowned-path and over-line-bound");
  const importing = checkArchitectureBoundaries({ rootDir: fixture({ files: { "src/lib/x.mjs": "export {};\n", "src/lib/y.test.mjs": `import "../app/m.mjs";\n${big}`, "src/app/m.mjs": "export {};\n" } }) });
  assert.deepEqual(rules(importing), [], "since C33-O1 (ADR-0109) a long test's upward import is no finding either, and the long test is not over the bound");
  const leaving = checkArchitectureBoundaries({ rootDir: fixture({ files: { "src/lib/x.mjs": "export {};\n", "src/lib/y.test.mjs": `import "../../../outside.mjs";\n${big}` } }) });
  assert.deepEqual(rules(leaving), [["forbidden-dependency", "src/lib/y.test.mjs", "../outside.mjs"]], "an import that leaves the project is still a finding for a long test");
  assert.deepEqual(rules(checkArchitectureBoundaries({ rootDir: fixture({ files: { "src/lib/big.mjs": big } }) })), [["over-line-bound", "src/lib/big.mjs", null]], "a source file keeps the bound");
});

// C33-O1 (AC-108, ADR-0107 Decision 4 / ADR-0109): a test file's relative imports are not checked against `allowedDependencies`; they still count for ownership, size reports and the edge graph.
// An import that leaves the project stays a finding, and test-support names (*.fixture.<ext>, test-*-fixture.<ext>) are test files for this rule and for the line-bound exemption.
const UP = { "src/app/m.mjs": "export {};\n", "src/lib/x.mjs": "export {};\n" }; // lib has no allowedDependencies, so an import from lib to app is an upward edge

test("O1-01 an upward import from a test file is no finding; the same import from a non-test file still is", () => {
  const test = checkArchitectureBoundaries({ rootDir: fixture({ files: { ...UP, "src/lib/x.test.mjs": 'import "../app/m.mjs";\n' } }) });
  assert.equal(test.status, "pass", JSON.stringify(test.violations));
  assert.deepEqual(rules(test), []);
  assert.deepEqual([...test._measured.edges.get("lib") ?? []], ["app"], "the test import still counts as an edge of the graph");
  assert.equal(test.counts.sourceFiles, 3, "the test still counts as a source of its module");
  assert.deepEqual(test._measured.rows.filter((row) => row.test).map((row) => [row.file, row.module]), [["src/lib/x.test.mjs", "lib"]], "the test is still owned and size-reported");
  const source = checkArchitectureBoundaries({ rootDir: fixture({ files: { ...UP, "src/lib/y.mjs": 'import "../app/m.mjs";\n' } }) });
  assert.deepEqual(rules(source), [["forbidden-dependency", "src/lib/y.mjs", "src/app/m.mjs"]], "a non-test file is held to allowedDependencies as before");
});

test("O1-02 test-support names are test files: no dependency finding, no hard line bound, still owned and size-reported", () => {
  const big = lines(DEFAULT_LINE_BOUND + 7);
  const supports = ["src/lib/x.fixture.mjs", "src/lib/test-y-fixture.mjs"];
  const result = checkArchitectureBoundaries({ rootDir: fixture({ files: { ...UP, ...Object.fromEntries(supports.map((name) => [name, `import "../app/m.mjs";\n${big}`])) } }) });
  assert.equal(result.status, "pass", JSON.stringify(result.violations));
  assert.deepEqual(result._measured.rows.filter((row) => supports.includes(row.file)).map((row) => [row.file, row.module, row.test]).sort(), supports.map((name) => [name, "lib", false]).sort(), "still owned and counted; the size reports read them as before (the briefing keeps sizes identical)");
  const others = ["src/lib/my-fixture.mjs", "src/lib/fixture.mjs", "src/lib/fixtures.mjs", "src/lib/test-y.mjs", "src/lib/test-fixture.mjs", "src/lib/y.fixture.d/z.mjs"];
  const kept = checkArchitectureBoundaries({ rootDir: fixture({ files: { ...UP, ...Object.fromEntries(others.map((name) => [name, `import "${name.split("/").length > 3 ? "../../app/m.mjs" : "../app/m.mjs"}";\n${big}`])) } }) });
  assert.deepEqual(rules(kept).map(([rule, file]) => `${rule} ${file}`).sort(), others.flatMap((name) => [`forbidden-dependency ${name}`, `over-line-bound ${name}`]).sort(), "a name that only resembles a test-support name stays a source file");
});

test("O1-03 a test import that leaves the project is still a finding, for a test file and a test-support file", () => {
  const files = { ...UP, "src/lib/x.test.mjs": 'import "../../../elsewhere.mjs";\n', "src/lib/x.fixture.mjs": 'import "../../../elsewhere.mjs";\n' };
  const result = checkArchitectureBoundaries({ rootDir: fixture({ files }) });
  assert.deepEqual(rules(result), [["forbidden-dependency", "src/lib/x.fixture.mjs", "../elsewhere.mjs"], ["forbidden-dependency", "src/lib/x.test.mjs", "../elsewhere.mjs"]]);
  assert.match(result.violations[0].detail, /outside the project/u);
});

// QG-04/07 update (C103-S5, ADR-0126 / C102 live blocker): derived multi-module test is exempt from derived ambiguous-ownership.
test("O1-04 a derived-owned test and a test of two modules: the import is not a finding and derived multi-module tests are exempt", () => {
  const files = { ...UP, "tests/lib.test.mjs": 'import "../src/app/m.mjs";\n', "tests/shared.test.mjs": 'import "../src/app/m.mjs";\n', "src/app/shared.mjs": "export {};\n", "src/lib/shared.mjs": "export {};\n" };
  assert.deepEqual(rules(checkArchitectureBoundaries({ rootDir: fixture({ files }) })), [], "derived multi-module test ownership and its cross-module import produce no finding");
});

test("O1-06 a test-support name changes nothing else: an owned one still mirrors its stem for a test, an unowned one is still unowned", () => {
  const mirrored = checkArchitectureBoundaries({ rootDir: fixture({ files: { "src/lib/x.fixture.mjs": "export {};\n", "tests/x.fixture.test.mjs": "export {};\n" } }) });
  assert.equal(mirrored.status, "pass", JSON.stringify(mirrored.violations));
  assert.equal(mirrored._measured.usage.get("lib").files, 2, "the test of the fixture-named source still derives its owner from the mirrored stem");
  assert.deepEqual(rules(checkArchitectureBoundaries({ rootDir: fixture({ files: { "src/lib/x.mjs": "export {};\n", "tools/y.fixture.mjs": "export {};\n" } }) })), [["unowned-path", "tools/y.fixture.mjs", null]], "an unowned test-support file stays an unowned-path finding");
});

// C103-S5 (AC-264, ADR-0126 Wave-1 / C102 live blocker): cross-module E2E tests (e.g. tests/thin-slice.test.mjs) belong to no single module and must not emit unowned-path or derived ambiguous-ownership, while out-of-repo import escape and non-test unowned-path stay enforced.
test("C103-S5 cross-module E2E test produces 0 violations, out-of-repo escape produces forbidden-dependency, and non-test loose file keeps unowned-path", () => {
  const baseFiles = { "src/app/main.mjs": 'import "../lib/x.mjs";\n', "src/lib/x.mjs": "export {};\n" };
  const e2e = checkArchitectureBoundaries({ rootDir: fixture({ files: { ...baseFiles, "tests/thin-slice.test.mjs": 'import "../src/app/main.mjs";\nimport "../src/lib/x.mjs";\n' } }) });
  assert.equal(e2e.status, "pass", JSON.stringify(e2e.violations));
  assert.deepEqual(rules(e2e), [], "cross-module test produces 0 violations");

  const escape = checkArchitectureBoundaries({ rootDir: fixture({ files: { ...baseFiles, "tests/thin-slice.test.mjs": `${"import"} "../../../../outside.mjs";\n` } }) });
  assert.deepEqual(rules(escape), [["forbidden-dependency", "tests/thin-slice.test.mjs", "../../../outside.mjs"]], "out-of-repo import escape stays forbidden-dependency even with module: null");
  assert.equal(escape.violations[0].module, null);
  assert.match(escape.violations[0].detail, /outside the project/u);

  const loose = checkArchitectureBoundaries({ rootDir: fixture({ files: { ...baseFiles, "tools/loose.mjs": "export {};\n" } }) });
  assert.deepEqual(rules(loose), [["unowned-path", "tools/loose.mjs", null]], "non-test source file keeps strict unowned-path");
});

test("O1-05 a consumer tree without test files reports exactly what it reported before", () => {
  const root = fixture({ deps: { app: [] }, files: { "src/app/main.mjs": 'import "../lib/x.mjs";\n', "src/lib/x.mjs": lines(DEFAULT_LINE_BOUND + 2), "loose.mjs": "x\n" } });
  const result = checkArchitectureBoundaries({ rootDir: root }, { readCandidate: () => null, now: () => new Date(0) });
  const suffix = "; fix it, or accept it in architecture/boundary-policy.json exceptions with a reason";
  assert.deepEqual(result.violations, [
    { file: "loose.mjs", module: null, rule: "unowned-path", detail: `loose.mjs is in no module's ownedPaths${suffix}` },
    { file: "src/app/main.mjs", module: "app", rule: "forbidden-dependency", target: "src/lib/x.mjs", detail: `module app imports src/lib/x.mjs of module lib, which is not in its allowedDependencies []${suffix}` },
    { file: "src/lib/x.mjs", module: "lib", rule: "over-line-bound", lines: DEFAULT_LINE_BOUND + 2, detail: `src/lib/x.mjs has ${DEFAULT_LINE_BOUND + 2} lines, over the bound of ${DEFAULT_LINE_BOUND}${suffix}` },
  ]);
  assert.equal(result.status, "findings");
  assert.deepEqual(result.counts, { sourceFiles: 3, modules: 2, violations: 3, excepted: 0 });
  assert.deepEqual([...result._measured.edges].map(([id, to]) => [id, [...to]]), [["app", ["lib"]]]);
  assert.deepEqual(result._measured.rows.map((row) => row.test), [false, false, false]);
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
  const files = { "architecture/map/hub.md": hubConcept, "src/hub/x.mjs": 'import "../m1/x.mjs";\n', "src/e8/x.mjs": "export {};\n", ...Object.fromEntries(ids.map((id) => [`src/${id}/x.mjs`, "export {};\n"])) };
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

// C68-D10 step B (AC-239): the per-module ratchet over that report. A recorded count per importing module (architecture/baseline.json) may fall or stay; growth is a blocking finding of the check.
const ratchetBaseline = (counts) => JSON.stringify({ schema: "pipeline.architecture-baseline.v1", baselineRevision: 1, acceptedViolations: [], ratchetMetrics: { totalAcceptedViolations: 0, cycleCount: 0, boundaryCrossingsCount: 0, ...contractBypassBaselineFields(counts) }, lastEvaluatedAt: "2026-11-27T00:00:00Z" });
const ratchetFixture = (recordedCounts, imports) => fixture({ contracts: { lib: ["src/lib/api.mjs"] }, files: { ...bypassFiles(imports), ...(recordedCounts === null ? {} : { [CONTRACT_BYPASS_BASELINE_PATH]: ratchetBaseline(recordedCounts) }) } });

test("BYP07 a module whose contract-bypass count grew past the recorded baseline is a blocking finding on the baseline file; an equal or a lower count passes", () => {
  const grown = checkArchitectureBoundaries({ rootDir: ratchetFixture({ app: 1 }, ["../lib/internal.mjs", "../lib/more.mjs"]) });
  assert.equal(grown.status, "findings");
  assert.deepEqual(rules(grown), [["contract-bypass-growth", CONTRACT_BYPASS_BASELINE_PATH, null]]);
  assert.equal(grown.violations[0].module, "app");
  assert.match(grown.violations[0].detail, /app.*1.*2/u);
  assert.equal(exitCodeForBoundaryCheck(grown), 1);
  for (const imports of [["../lib/internal.mjs"], ["../lib/api.mjs"]]) {
    const held = checkArchitectureBoundaries({ rootDir: ratchetFixture({ app: 1 }, imports) });
    assert.equal(held.status, "pass", JSON.stringify(held.violations));
  }
});

test("BYP08 no recorded baseline, no check: a project without the recorded counts passes however many imports bypass a contract, and the result has no new key", () => {
  const root = ratchetFixture(null, ["../lib/internal.mjs", "../lib/more.mjs", "../lib/last.mjs"]);
  const result = checkArchitectureBoundaries({ rootDir: root });
  assert.equal(result.status, "pass");
  assert.deepEqual(Object.keys(result).filter((key) => /contract|ratchet/iu.test(key)), []);
});

test("BYP09 a hand-edited recorded baseline fails the check as a finding on the baseline file, never a pass", () => {
  const edited = JSON.parse(ratchetBaseline({ app: 1 }));
  edited.ratchetMetrics.contractBypassByModule.app = 50; // raised by hand, digest left as recorded
  const root = fixture({ contracts: { lib: ["src/lib/api.mjs"] }, files: { ...bypassFiles(["../lib/internal.mjs"]), [CONTRACT_BYPASS_BASELINE_PATH]: JSON.stringify(edited) } });
  const result = checkArchitectureBoundaries({ rootDir: root });
  assert.equal(result.status, "findings");
  assert.deepEqual(rules(result), [["contract-bypass-growth", CONTRACT_BYPASS_BASELINE_PATH, null]]);
  assert.match(result.violations[0].detail, /digest|edited|invalid/iu);
});

test("BYP10 the sanctioned record route writes the baseline once, refuses to raise it, and the Verify adapter goes red on growth", () => {
  const root = ratchetFixture(null, ["../lib/internal.mjs"]);
  writeFileSync(path.join(root, CONTRACT_BYPASS_BASELINE_PATH), JSON.stringify({ schema: "pipeline.architecture-baseline.v1", baselineRevision: 1, acceptedViolations: [], ratchetMetrics: { totalAcceptedViolations: 0, cycleCount: 0, boundaryCrossingsCount: 0 }, lastEvaluatedAt: "2026-11-27T00:00:00Z" }));
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, "--root", root, ...args], { cwd: root, encoding: "utf8" });
  const record = run("--record-contract-bypass-baseline");
  assert.equal(record.status, 0, record.stderr + record.stdout);
  assert.deepEqual(JSON.parse(readFileSync(path.join(root, CONTRACT_BYPASS_BASELINE_PATH), "utf8")).ratchetMetrics.contractBypassByModule, { app: 1 });
  assert.equal(run().status, 0, "the recorded state passes");
  writeFileSync(path.join(root, "src/app/main.mjs"), 'import a from "../lib/internal.mjs";\nimport b from "../lib/more.mjs";\n');
  spawnSync("git", ["add", "-A"], { cwd: root });
  const bytes = readFileSync(path.join(root, CONTRACT_BYPASS_BASELINE_PATH), "utf8");
  const refused = run("--record-contract-bypass-baseline");
  assert.equal(refused.status, 1, "growth is never recorded");
  assert.match(refused.stderr, /app/u);
  assert.equal(readFileSync(path.join(root, CONTRACT_BYPASS_BASELINE_PATH), "utf8"), bytes, "a refused record writes nothing");
  assert.equal(run().status, 1, "the check goes red on growth");
  assert.equal(run("--record-contract-bypass-baseline", "--write-policy").status, 2, "the record route excludes the other writing modes");
});

// C68-D14 item 1 (AC-239, PO tile 2026-11-27, ADR-0109): only an import from a PRODUCTION file can trip the ratchet. A test file's import (and a test-support file's, the same predicate as the import rule) stays in the report-only
// `contractBypass` report, listed and counted there, but is no longer counted toward the recorded baseline.
const testBypassFiles = { "src/app/main.test.mjs": 'import a from "../lib/more.mjs";\n', "src/app/support.fixture.mjs": 'import a from "../lib/last.mjs";\n', "src/app/__tests__/deep.mjs": 'import a from "../../lib/more.mjs";\n' };

test("BYP11 a new bypass from a test file does not fail the ratchet and a new one from a production file does; the report still lists both", () => {
  const recorded = { [CONTRACT_BYPASS_BASELINE_PATH]: ratchetBaseline({ app: 1 }) };
  const withTests = fixture({ contracts: { lib: ["src/lib/api.mjs"] }, files: { ...bypassFiles(["../lib/internal.mjs"]), ...recorded, ...testBypassFiles } });
  const held = checkArchitectureBoundaries({ rootDir: withTests });
  assert.equal(held.status, "pass", JSON.stringify(held.violations));
  assert.equal(exitCodeForBoundaryCheck(held), 0);
  const report = measureArchitecture({ rootDir: withTests }, bypassSeams).measurement.context.contractBypass;
  assert.deepEqual([report.open, report.modules.map((row) => [row.id, row.imports])], [4, [["app", 4]]], "the report-only count still lists the test and the test-support imports");
  assert.deepEqual(report.modules[0].examples.map((row) => row.file), ["src/app/__tests__/deep.mjs", "src/app/main.mjs", "src/app/main.test.mjs"], "the first examples are in file order, tests among them");
  const grown = checkArchitectureBoundaries({ rootDir: fixture({ contracts: { lib: ["src/lib/api.mjs"] }, files: { ...bypassFiles(["../lib/internal.mjs"]), ...recorded, ...testBypassFiles, "src/app/second.mjs": 'import b from "../lib/more.mjs";\n' } }) });
  assert.equal(grown.status, "findings");
  assert.deepEqual(rules(grown), [["contract-bypass-growth", CONTRACT_BYPASS_BASELINE_PATH, null]]);
  assert.match(grown.violations[0].detail, /app.*1.*2/u, "recorded 1, now 2 production imports: the three test imports are not in the count");
});

test("BYP12 the record route records the production count only, and a baseline recorded before tests were left out can only fall to it", () => {
  const root = fixture({ contracts: { lib: ["src/lib/api.mjs"] }, files: { ...bypassFiles(["../lib/internal.mjs"]), ...testBypassFiles } });
  writeFileSync(path.join(root, CONTRACT_BYPASS_BASELINE_PATH), JSON.stringify({ schema: "pipeline.architecture-baseline.v1", baselineRevision: 1, acceptedViolations: [], ratchetMetrics: { totalAcceptedViolations: 0, cycleCount: 0, boundaryCrossingsCount: 0, ...contractBypassBaselineFields({ app: 4 }) }, lastEvaluatedAt: "2026-11-27T00:00:00Z" }));
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, "--root", root, ...args], { cwd: root, encoding: "utf8" });
  assert.equal(run().status, 0, "a baseline that still counts tests is above the production count: it passes");
  const record = run("--record-contract-bypass-baseline");
  assert.equal(record.status, 0, record.stderr + record.stdout);
  assert.deepEqual(JSON.parse(readFileSync(path.join(root, CONTRACT_BYPASS_BASELINE_PATH), "utf8")).ratchetMetrics.contractBypassByModule, { app: 1 }, "lowered to the production count");
  assert.equal(run().status, 0);
});

// C68-D14 item 3 (AC-239): a name-prefix ownership pattern is read by the check like every other reader of ownedPaths (resolveModuleForPath, the fitness evaluator).
test("OWN-WC a module owning a name-prefix pattern beside the directory module owns exactly those files; an equal-length tie is an ambiguous-ownership finding", () => {
  const files = {
    "src/lib/critic-a.mjs": 'import u from "./util.mjs";\nexport default u;\n', "src/lib/critic-a.test.mjs": 'import a from "./critic-a.mjs";\nexport default a;\n', "src/lib/util.mjs": "export default 1;\n",
    "src/app/main.mjs": 'import c from "../lib/critic-a.mjs";\nimport u from "../lib/util.mjs";\nexport default [c, u];\n',
  };
  const modules = { app: ["src/app/**"], lib: ["src/lib/*"], critic: ["src/lib/critic-*"] };
  const deps = { app: ["lib", "critic"], critic: ["lib"] };
  const owned = fixture({ modules, deps, files });
  const result = checkArchitectureBoundaries({ rootDir: owned });
  assert.equal(result.status, "pass", JSON.stringify(result.violations));
  const loaded = measureArchitecture({ rootDir: owned }, bypassSeams).measurement.modules;
  assert.deepEqual(Object.fromEntries(loaded.map((row) => [row.id, row.sourceFiles])), { app: 1, critic: 2, lib: 1 });
  const upward = checkArchitectureBoundaries({ rootDir: fixture({ modules, deps, files: { ...files, "src/lib/util.mjs": 'import c from "./critic-a.mjs";\nexport default c;\n' } }) });
  assert.deepEqual(rules(upward), [["forbidden-dependency", "src/lib/util.mjs", "src/lib/critic-a.mjs"]], "the directory module may not import the prefix module it does not declare");
  const tie = checkArchitectureBoundaries({ rootDir: fixture({ modules: { ...modules, other: ["src/lib/critic-*"] }, deps, files }) });
  assert.deepEqual(rules(tie).filter(([rule]) => rule === "ambiguous-ownership").map(([, file]) => file), ["src/lib/critic-a.mjs", "src/lib/critic-a.test.mjs"]);
});

// C68-D14 item 2 (AC-239; PO tile 2026-11-27): a hook reaches the denial predicate through a public contract of the plugin library, never through a split chunk (ADR-0107 Decision 2: the facade path is the contract, a chunk is not).
test("BYP13 the Codex guard imports the denial predicate from the footer contract file, which the plugin library publishes, not from a split chunk", () => {
  const live = fileURLToPath(new URL("../../..", import.meta.url));
  const source = readFileSync(path.join(live, "plugins/pipeline-core/hooks/codex-pretool-guard.mjs"), "utf8");
  assert.ok(/import \{ denialsDeclareNoOverride \} from "\.\.\/lib\/human-guard-override-denial-footer\.mjs";/u.test(source), "the hook imports the predicate from the footer contract file");
  assert.ok(!/human-guard-override-c34-2-core/u.test(source), "the hook names no split chunk");
  const contract = readFileSync(path.join(live, "plugins/pipeline-core/lib/human-guard-override-denial-footer.mjs"), "utf8");
  assert.ok(/export \{ denialsDeclareNoOverride \} from "\.\/human-guard-override-c34-2-core\.mjs";/u.test(contract), "the contract file re-exports the one name");
  const lib = loadMapBundle(live).modules.find((mod) => mod.id === "pipeline-core-lib");
  assert.ok(lib.publicContracts.includes("plugins/pipeline-core/lib/human-guard-override-denial-footer.mjs"), "published as a contract of pipeline-core-lib");
  assert.ok(!lib.publicContracts.some((entry) => /c34-\d+-core/u.test(entry)), "no split chunk is declared a contract");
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

// ADR-0108 (candidate 33, trust-anchor slice 1): the mandatory negative cases N1 to N6 of the state-authority write seam
// (specs/sprint-alfred-epic/plans/c33/trust-anchor-seam-design.md, section 3.5) and the source case on the single claim site.
// Slice 4 form: the seam modules are the leaf owner slot, the lock core and the owner core, which holds the invocation cell, the
// calibration witness, the companion write and the owner port with its seven methods. The open of the port takes the key and the two
// functions of the facade that a companion write runs, so its shape and conflict steps are tested from this slice on. From this slice
// until slice 6 the owner core loads the registry and the continuity owner, which still load the facade, so N1 shows "no facade, no
// registration" on the slot alone; the registry form of N1 joins in slice 6. A case that needs a fresh module graph runs in a child
// process. The parts about handles, maps and ports assert what the facade does today, through its exports, and keep asserting it
// while the code moves.
const PLUGIN_DIR = fileURLToPath(new URL("..", import.meta.url));
const SEAM_FILES = Object.freeze({
  slot: "lib/pipeline-state-authority-owner-slot.mjs", core: "lib/pipeline-state-authority-core.mjs", lock: "lib/pipeline-state-authority-lock-core.mjs", facade: "scripts/pipeline-state.mjs", registry: "lib/session-authority-registry.mjs",
  observers: "lib/session-authority-observers.mjs", calibration: "lib/calibration-verify-commit-transition.mjs", worktree: "lib/worktree-lifecycle.mjs",
  governance: "lib/governance-scope.mjs", courseFixture: "lib/test-item-approved-course-fixture.mjs", continuity: "lib/onboarding-continuity.mjs",
});
const seamPath = (name) => path.join(PLUGIN_DIR, ...SEAM_FILES[name].split("/"));
const OWNER_REFUSAL = Object.freeze({ invalid: "PS-AUTHORITY-OWNER-INVALID", foreign: "PS-AUTHORITY-OWNER-FOREIGN", conflict: "PS-AUTHORITY-OWNER-CONFLICT", unregistered: "PS-AUTHORITY-OWNER-UNREGISTERED" });
// What every child script starts with: `url` (the module addresses) is prepended by seamChild.
const SEAM_CHILD_PRELUDE = `
const quiet = (fn) => { const saved = { log: console.log, error: console.error, warn: console.warn }; console.log = console.error = console.warn = () => {}; try { return fn(); } finally { Object.assign(console, saved); } };
const refusal = (fn) => { try { return { returned: fn() }; } catch (error) { return { name: error?.name ?? null, code: error?.code ?? null, reason: error?.reason ?? null, message: String(error?.message ?? error).slice(0, 200) }; } };
const report = (value) => process.stdout.write("\\nSEAM-RESULT " + JSON.stringify(value) + "\\n");
const gitFixture = async (label) => {
  const { mkdirSync, mkdtempSync, writeFileSync } = await import("node:fs");
  const { spawnSync } = await import("node:child_process");
  const { join } = await import("node:path");
  const { devNull } = await import("node:os");
  const { nativeContractFixtureParent } = await import(url.courseFixture);
  const parent = nativeContractFixtureParent();
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  const root = mkdtempSync(join(parent, label));
  const git = (...args) => { const run = spawnSync("git", args, { encoding: "utf8" }); if (run.status !== 0) throw new Error("git " + args.join(" ") + ": " + run.stderr); };
  git("init", "-q", "-b", "main", root);
  for (const [name, value] of [["user.name", "Fixture"], ["user.email", "fixture@example.invalid"], ["commit.gpgsign", "false"], ["core.hooksPath", devNull]]) git("-C", root, "config", name, value);
  writeFileSync(join(root, "README.md"), "fixture\\n");
  writeFileSync(join(root, "pipeline.user.yaml"), 'schema: "pipeline.user.v3"\\ngates:\\n  push_approval: "signature"\\n');
  git("-C", root, "add", "README.md", "pipeline.user.yaml");
  git("-C", root, "commit", "-q", "-m", "fixture");
  return root;
};
`;

/** Runs one module script in a fresh process, so in a fresh module graph, and returns the JSON it reports on its marked line. */
function seamChild(body, urls = Object.fromEntries(Object.keys(SEAM_FILES).map((name) => [name, pathToFileURL(seamPath(name)).href]))) {
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", `const url = ${JSON.stringify(urls)};${SEAM_CHILD_PRELUDE}${body}`], { cwd: PLUGIN_DIR, encoding: "utf8", maxBuffer: 1 << 26, timeout: 180_000 });
  assert.equal(run.status, 0, `the child process failed (exit ${run.status}, signal ${run.signal}): ${String(run.stderr).slice(-1500)}`);
  const line = run.stdout.split("\n").reverse().find((entry) => entry.startsWith("SEAM-RESULT "));
  assert.ok(line, `the child process reported nothing: ${run.stdout.slice(-400)}`);
  return { result: JSON.parse(line.slice("SEAM-RESULT ".length)), stderr: run.stderr };
}

function assertOwnerRefusal(actual, code, label) {
  assert.deepEqual([actual.code, actual.name, typeof actual.reason], [code, "StateAuthorityOwnerError", "string"], `${label}: ${JSON.stringify(actual)}`);
  assert.ok(actual.reason.length > 0, `${label}: the reason is a fixed, non-empty string`);
}

let pluginSourceCache = null;
/** Every non-test .mjs file of the plugin as [path relative to the plugin, text]. */
function pluginSources() {
  pluginSourceCache ??= readdirSync(PLUGIN_DIR, { recursive: true })
    .map((entry) => String(entry).split(path.sep).join("/"))
    .filter((file) => file.endsWith(".mjs") && !file.includes(".test.") && !file.split("/").includes("node_modules"))
    .sort()
    .map((file) => [file, readFileSync(path.join(PLUGIN_DIR, ...file.split("/")), "utf8")]);
  return pluginSourceCache;
}

// The three functions the open of the owner port registers (slice 5 added writeState). Child scripts inline this text.
const OWNER_CALLBACKS = "{ runStateSource() {}, syncNextActionDocs() {}, writeState() {} }";
// The closed method list of the owner port: four methods of slice 2, three of slice 4, two of slice 5. The port is closed at these nine.
const OWNER_PORT_METHODS = Object.freeze(["bindCalibrationWitness", "current", "dropCalibrationWitness", "install", "mintCompanion", "mintWrite", "ownedCompanion", "runPushSource", "sealCompanion"]);
// The closed export list of the owner core at this slice: the open, the calibration inspector, the five companion functions the
// registry and the continuity owner call, the stateless helpers the facade keeps calling, and three read-only predicates over the
// companion entry sets. The sets themselves, the brand map, the two mints, the record reader and the seal are not among them.
const OWNER_CORE_EXPORTS = Object.freeze(["executeStateAuthorityCompanionWrite", "getOwnedStateAuthorityCompanionContextHandle", "inspectValidatedCalibrationSourceWitness",
  "isOwnedStateAuthorityCompanionWriteHandle", "isStateCompanionEntry", "isStateCompanionResultSelectedOnlyEntry", "isStateDirectWithoutOwningContextEntry",
  "observeStateAuthorityCompanionWrite", "observeStateAuthorityCompanionWriteTerminal", "openStateAuthorityOwnerPort", "refuseWhileStateOperationInFlight",
  "stateAuthorityFailure", "stateCataloguePresent", "stateCompanionImage", "statePushEqual",
  // Slice 5: the four write functions and the four push functions the registry and the observers call, and two read-only predicates over
  // the entry table. The digest of the repository pair is private again: the facade's last use of it moved here with the write.
  "isOwnedStateAuthorityWriteHandle", "observeStateAuthorityWrite", "executeStateAuthorityWrite", "observeStateAuthorityWriteTerminal", "createStatePushChallengeAuthorityProducerPort",
  "isOwnedStatePushChallengeAuthorityProducerPort", "inspectOwnedStatePushWrite", "inspectOwnedStatePushTerminal", "isStateAuthorityEntry", "stateAuthorityEntryFor"]);
// The four companion functions that take a handle alone (the fifth, the predicate, also takes the repository).
const COMPANION_HANDLE_FUNCTIONS = Object.freeze(["getOwnedStateAuthorityCompanionContextHandle", "observeStateAuthorityCompanionWrite", "executeStateAuthorityCompanionWrite", "observeStateAuthorityCompanionWriteTerminal"]);
// What the facade binds from the owner core besides the open (closed): the stateless helpers and the companion functions it calls
// itself. Each is a function declaration of the owner core, so binding it reads no dead zone. Calling one while the modules load
// could (the entry sets and the brand map are consts of the core), so none is named in a top-level statement of the facade.
const OWNER_CORE_FACADE_HELPERS = Object.freeze(["getOwnedStateAuthorityCompanionContextHandle", "isOwnedStateAuthorityCompanionWriteHandle", "isStateAuthorityEntry", "isStateCompanionEntry", "isStateCompanionResultSelectedOnlyEntry",
  "isStateDirectWithoutOwningContextEntry", "observeStateAuthorityCompanionWriteTerminal", "refuseWhileStateOperationInFlight", "stateAuthorityEntryFor", "stateAuthorityFailure",
  "stateCataloguePresent", "stateCompanionImage", "statePushEqual"]);
// What the facade passes on from the owner core (closed): the calibration inspector and the five companion functions it published before the move.
const OWNER_CORE_FACADE_REEXPORTS = Object.freeze(["executeStateAuthorityCompanionWrite", "getOwnedStateAuthorityCompanionContextHandle", "inspectValidatedCalibrationSourceWitness",
  "isOwnedStateAuthorityCompanionWriteHandle", "observeStateAuthorityCompanionWrite", "observeStateAuthorityCompanionWriteTerminal",
  // Slice 5: the four write functions and the four push functions. Every name the facade published before a move it still publishes.
  "isOwnedStateAuthorityWriteHandle", "observeStateAuthorityWrite", "executeStateAuthorityWrite", "observeStateAuthorityWriteTerminal",
  "createStatePushChallengeAuthorityProducerPort", "isOwnedStatePushChallengeAuthorityProducerPort", "inspectOwnedStatePushWrite", "inspectOwnedStatePushTerminal"]);
// The three write functions that take a handle alone (the fourth, the predicate, also takes the repository).
const WRITE_HANDLE_FUNCTIONS = Object.freeze(["observeStateAuthorityWrite", "executeStateAuthorityWrite", "observeStateAuthorityWriteTerminal"]);

test("N1 a process without the facade can neither run nor claim, the owner port opens for no value that is not the owner key, and a late facade import still registers", () => {
  const { result } = seamChild(`
const slot = await import(url.slot);
const names = Object.keys(slot).sort();
const out = { exports: names, kinds: names.map((name) => typeof slot[name]) };
out.before = refusal(() => slot.runSanctionedPipelineState(["inspect"], {}));
out.claim = refusal(() => slot.claimStateAuthorityOwner({ run() { return 0; } }));
out.keys = [undefined, null, {}, Object.freeze({}), slot].map((value) => slot.isStateAuthorityOwnerKey(value));
out.stillBefore = refusal(() => slot.runSanctionedPipelineState(["--help"]));
// Slices 4 and 5: the owner core loads the registry and the continuity owner, and both still load the facade (until slice 6).
const core = await import(url.core);
const coreNames = Object.keys(core).sort();
out.coreExports = coreNames;
out.coreKinds = coreNames.map((name) => typeof core[name]);
out.coreLoadsFacade = typeof quiet(() => refusal(() => slot.runSanctionedPipelineState(["--help"])).returned) === "number";
const callbacks = ${OWNER_CALLBACKS};
out.open = [Object.freeze({}), {}, undefined, null, slot, core].map((value) => refusal(() => core.openStateAuthorityOwnerPort(value, callbacks)));
out.openShape = [[Object.freeze({})], [undefined, null], [null, {}], [slot, { ...callbacks, parseExactFlags() {} }], [core, { runStateSource() {}, syncNextActionDocs() {} }], [{}, { runStateSource: 1, syncNextActionDocs() {}, writeState() {} }]].map((args) => refusal(() => core.openStateAuthorityOwnerPort(...args)));
out.forgedCoreWrite = ${JSON.stringify(WRITE_HANDLE_FUNCTIONS)}.map((name) => refusal(() => core[name](Object.freeze({}))));
out.ownedWrite = core.isOwnedStateAuthorityWriteHandle(Object.freeze({}), { repository: { primaryRoot: "nowhere", commonDir: "nowhere" } });
out.entryTable = [core.isStateAuthorityEntry("set-feature"), core.isStateAuthorityEntry("approve-push"), core.stateAuthorityEntryFor("set-phase"), core.stateAuthorityEntryFor("constructor") ?? null];
out.witness = core.inspectValidatedCalibrationSourceWitness(Object.freeze({}));
out.forgedCompanion = ${JSON.stringify(COMPANION_HANDLE_FUNCTIONS)}.map((name) => refusal(() => core[name](Object.freeze({}))));
out.ownedCompanion = refusal(() => core.isOwnedStateAuthorityCompanionWriteHandle(Object.freeze({}), { repository: { primaryRoot: "nowhere", commonDir: "nowhere" } })).returned;
const facade = await import(url.facade);
out.sanctioned = quiet(() => slot.runSanctionedPipelineState(["--help"]));
out.own = quiet(() => facade.run(["--help"]));
out.forgedWrite = refusal(() => facade.executeStateAuthorityWrite(Object.freeze({})));
out.claimAfter = refusal(() => slot.claimStateAuthorityOwner({ run: facade.run }));
out.openAfter = refusal(() => core.openStateAuthorityOwnerPort(Object.freeze({}), callbacks));
report(out);`);
  assert.deepEqual(result.exports, ["claimStateAuthorityOwner", "isStateAuthorityOwnerKey", "runSanctionedPipelineState"], "the closed export list of the slot");
  assert.deepEqual(result.kinds, ["function", "function", "function"], "no export is a map, the cell, the key, a mint or an installer");
  assert.deepEqual(result.coreExports, [...OWNER_CORE_EXPORTS].sort(), "the closed export list of the owner core");
  assert.deepEqual(result.coreKinds, result.coreExports.map(() => "function"), "no export of the owner core is the cell, a frame, a map, an entry set, the port, a mint, the seal or an installer");
  assertOwnerRefusal(result.before, OWNER_REFUSAL.unregistered, "the sanctioned run in a process that loaded the slot and never the facade (its load-time claim would have registered)");
  assertOwnerRefusal(result.claim, OWNER_REFUSAL.foreign, "a claim from a module that is not the facade");
  assert.equal(result.coreLoadsFacade, false, "slice 6: the owner core loads the registry and the continuity owner, and neither loads the facade any more, so a process that holds the slot and the owner core has no registered run (slices 4 and 5 asserted the opposite)");
  assert.equal(result.open.length, 6);
  for (const refused of result.open) assertOwnerRefusal(refused, OWNER_REFUSAL.foreign, "an open of the owner port with the three callbacks and without the owner key");
  assert.equal(result.openShape.length, 6);
  for (const refused of result.openShape) assertOwnerRefusal(refused, OWNER_REFUSAL.invalid, "an open whose second argument is not exactly the three callbacks (the shape is checked before the key): a fourth function, the two of slice 4 alone, a value that is no function");
  assert.equal(result.witness, null, "a forged witness is no validated calibration witness");
  assert.equal(result.forgedCompanion.length, 4);
  for (const refused of result.forgedCompanion) assert.deepEqual([refused.code, refused.reason], ["SDC-AUTHORITY-UNAVAILABLE", "companion-source-context-unavailable"], `a forged companion handle at the owner core: ${JSON.stringify(refused)}`);
  assert.equal(result.ownedCompanion, false, "a forged companion handle is not owned");
  assert.equal(result.forgedCoreWrite.length, 3);
  for (const refused of result.forgedCoreWrite) assert.deepEqual([refused.code, refused.reason], ["SDC-AUTHORITY-UNAVAILABLE", "state-write-handle-unavailable"], `a forged write handle at the owner core: ${JSON.stringify(refused)}`);
  assert.equal(result.ownedWrite, false, "a forged write handle is not owned");
  assert.deepEqual(result.entryTable, [true, false, "state.set-phase-no-calibration", null], "the entry table is read through two predicates: a verb of the table, a verb outside it, the entry of a verb, and no entry for a name of Object.prototype");
  assertOwnerRefusal(result.openAfter, OWNER_REFUSAL.foreign, "an open of the owner port without the owner key, once the facade is loaded");
  assert.deepEqual(result.keys, [false, false, false, false, false], "nothing is the owner key before a claim");
  assertOwnerRefusal(result.stillBefore, OWNER_REFUSAL.unregistered, "the refused claim registered nothing");
  assert.equal(typeof result.own, "number");
  assert.equal(result.sanctioned, result.own, "after the late facade import the sanctioned run returns what the facade's own run returns: the refused attempts consumed nothing, and the facade claimed at load, before any of its functions was called");
  assert.deepEqual([result.forgedWrite.code, result.forgedWrite.reason], ["SDC-AUTHORITY-UNAVAILABLE", "state-write-handle-unavailable"], JSON.stringify(result.forgedWrite));
  assertOwnerRefusal(result.claimAfter, OWNER_REFUSAL.foreign, "a foreign claim with the facade's public run, once the facade is loaded, obtains no key");
});

test("N1 (registry form, slice 6) a process that loads only the registry, the observers or the continuity owner has no registered run, no claim and no open, can still make the push port and read from it, and a late facade import registers", () => {
  const entries = ["registry", "observers", "continuity"];
  for (const first of entries) {
    const { result } = seamChild(`
const first = await import(url[${JSON.stringify(first)}]);
const slot = await import(url.slot);
const core = await import(url.core);
const out = { first: Object.keys(first).length > 0 };
out.before = refusal(() => slot.runSanctionedPipelineState(["inspect"], {}));
out.claim = refusal(() => slot.claimStateAuthorityOwner({ run() { return 0; } }));
out.open = refusal(() => core.openStateAuthorityOwnerPort(Object.freeze({}), ${OWNER_CALLBACKS}));
out.write = refusal(() => core.executeStateAuthorityWrite(Object.freeze({})));
out.companion = refusal(() => core.executeStateAuthorityCompanionWrite(Object.freeze({})));
out.exports = [Object.keys(slot).sort(), Object.keys(core).sort()];
const { inspectSignedDescriptorCustodyRepository } = await import(url.worktree);
const root = await gitFixture("seam-n1-registry-");
try {
  const repository = inspectSignedDescriptorCustodyRepository(root);
  const port = core.createStatePushChallengeAuthorityProducerPort({ repository });
  out.port = { owned: core.isOwnedStatePushChallengeAuthorityProducerPort(port, { repository }), assurance: refusal(() => port.readAssurance()).returned ?? null,
    forged: core.isOwnedStatePushChallengeAuthorityProducerPort(Object.freeze({ readAssurance() {} }), { repository }) };
} finally { (await import("node:fs")).rmSync(root, { recursive: true, force: true }); }
const facade = await import(url.facade);
out.sanctioned = quiet(() => slot.runSanctionedPipelineState(["--help"]));
out.own = quiet(() => facade.run(["--help"]));
report(out);`);
    assert.equal(result.first, true, first);
    assertOwnerRefusal(result.before, OWNER_REFUSAL.unregistered, `${first} only: the sanctioned run has no registered run (the facade was not loaded)`);
    assertOwnerRefusal(result.claim, OWNER_REFUSAL.foreign, `${first} only: a claim from a module that is not the facade`);
    assertOwnerRefusal(result.open, OWNER_REFUSAL.foreign, `${first} only: an open of the owner port without the owner key`);
    assert.deepEqual([result.write.code, result.write.reason], ["SDC-AUTHORITY-UNAVAILABLE", "state-write-handle-unavailable"], `${first} only: a forged write handle: ${JSON.stringify(result.write)}`);
    assert.deepEqual([result.companion.code, result.companion.reason], ["SDC-AUTHORITY-UNAVAILABLE", "companion-source-context-unavailable"], `${first} only: a forged companion handle: ${JSON.stringify(result.companion)}`);
    assert.deepEqual(result.exports, [["claimStateAuthorityOwner", "isStateAuthorityOwnerKey", "runSanctionedPipelineState"], [...OWNER_CORE_EXPORTS].sort()], `${first} only: the closed export lists of the slot and of the owner core`);
    assert.deepEqual(result.port, { owned: true, assurance: "physical-readback", forged: false }, `${first} only: the push port is made and answers a read method without the facade, and a forged port is not owned`);
    assert.equal(typeof result.own, "number", first);
    assert.equal(result.sanctioned, result.own, `${first} only: after the late facade import the sanctioned run returns what the facade's own run returns; the refused attempts consumed nothing`);
  }
});

const SEAM_IMPORT_ORDER = Object.freeze(["facade", "registry", "core", "lock", "slot", "observers", "calibration"]);

test("N2 every import order evaluates, and the facade's run and the sanctioned run agree in each", () => {
  const values = [];
  for (const first of SEAM_IMPORT_ORDER) {
    const order = [first, ...SEAM_IMPORT_ORDER.filter((name) => name !== first)];
    const { result, stderr } = seamChild(`
const loaded = {};
for (const name of ${JSON.stringify(order)}) loaded[name] = await import(url[name]);
report({ own: quiet(() => loaded.facade.run(["--help"])), sanctioned: quiet(() => loaded.slot.runSanctionedPipelineState(["--help"])) });`);
    assert.doesNotMatch(stderr, /ReferenceError/u, `${first} first`);
    assert.equal(typeof result.own, "number", `${first} first`);
    assert.equal(result.sanctioned, result.own, `${first} first: the sanctioned run returns what the facade's run returns`);
    values.push(result.own);
  }
  assert.deepEqual(values, values.map(() => values[0]), "the same value in every import order");
});

/**
 * The N2 source rule as one pure function over source text; an empty list is a pass. The text is read as text, so a comment counts.
 * `allowed` is the closed list of names the facade binds from a seam module (lib/pipeline-state-authority-*.mjs) and `reexported` the
 * closed list it passes on from one without binding it. A bound name is used exactly once outside its import: the claim in the one
 * load-time statement (N1 shows that this use runs at load), the open of the owner port inside a function declaration, so at first
 * use and never at load (a top-level call can run before the owner core's own body once the core stands in an import cycle). A
 * passed-on name is named nowhere else in the facade. A seam module publishes function declarations only, so no importer can read a
 * binding in its dead zone, and the owner core loads nothing above lib/. A slice that lets the facade bind another seam name extends
 * the lists and has to decide here where that name may be used. Slice 4 decided it for `helpers`, the stateless functions and the
 * companion functions the facade calls by name: any number of uses, none of them in a top-level statement. That rule reads lines: a
 * use stands on an indented line or on the line of a function declaration. It does not see a use on an indented line of a top-level
 * statement that spans lines; the import-order case (N2) is the run-time control for what such a call would break.
 */
function seamSourceFindings({ slot, core, facade, allowed = ["claimStateAuthorityOwner", "openStateAuthorityOwnerPort"], helpers = OWNER_CORE_FACADE_HELPERS, reexported = OWNER_CORE_FACADE_REEXPORTS }) {
  const findings = [];
  if (extractJsImports(slot).length > 0 || /\bimport\b(?!\s*\.\s*meta\b)/u.test(slot) || /\brequire\s*\(|createRequire|getBuiltinModule|process\s*\.\s*binding/u.test(slot)) findings.push("the slot loads another module");
  for (const [label, text] of [["slot", slot], ["owner core", core]]) {
    for (const [line] of text.matchAll(/\bexport\b[^\n]*/gu)) if (!/^export function [A-Za-z]+\(/u.test(line)) findings.push(`the ${label} exports something other than a function declaration: ${line.trim().slice(0, 80)}`);
  }
  for (const spec of extractJsImports(core)) if (!/^(?:\.\/[A-Za-z0-9.-]+\.mjs|node:[a-z_/]+)$/u.test(spec)) findings.push(`the owner core imports from outside lib/: ${spec}`);
  if (/\bimport\s*\(|\brequire\s*\(|createRequire|getBuiltinModule|process\s*\.\s*binding/u.test(core)) findings.push("the owner core loads a module outside its static imports");
  const bound = [];
  const passed = [];
  for (const match of facade.matchAll(/["']([^"'\n]*pipeline-state-authority-[^"'\n]*)["']/gu)) {
    if (/pipeline-state-authority-lock-core\.mjs$/u.test(match[1])) continue; // the writer-lock cluster has its own rule: lockCoreFindings
    const start = Math.max(facade.lastIndexOf("\nimport ", match.index), facade.lastIndexOf("\nexport ", match.index)) + 1;
    const end = match.index + match[0].length;
    const named = /^(import|export)\s*\{([^}]*)\}\s*from\s*["']\.\.\/lib\/pipeline-state-authority-[a-z0-9-]+\.mjs["']$/u.exec(facade.slice(start, end));
    if (!named) { findings.push(`the facade names a seam module outside a named import or a named re-export: ${facade.slice(Math.max(start, end - 160), end).trim()}`); continue; }
    (named[1] === "import" ? bound : passed).push({ start, end, names: named[2].split(",").map((entry) => entry.trim().split(/\s+as\s+/u).pop()).filter(Boolean) });
  }
  const names = bound.flatMap((entry) => entry.names).sort();
  const closed = [...allowed, ...helpers].sort();
  if (JSON.stringify(names) !== JSON.stringify(closed)) findings.push(`the facade binds ${JSON.stringify(names)} from seam modules; the closed list is ${JSON.stringify(closed)}`);
  const passedNames = passed.flatMap((entry) => entry.names).sort();
  if (JSON.stringify(passedNames) !== JSON.stringify([...reexported].sort())) findings.push(`the facade re-exports ${JSON.stringify(passedNames)} from seam modules; the closed list is ${JSON.stringify([...reexported].sort())}`);
  let rest = facade;
  for (const entry of [...bound, ...passed].sort((a, b) => b.start - a.start)) rest = rest.slice(0, entry.start) + rest.slice(entry.end);
  for (const name of [...allowed, ...reexported.filter((entry) => !helpers.includes(entry))]) {
    const uses = [...rest.matchAll(new RegExp(`(?<![\\w$])${name}(?![\\w$])`, "gu"))].length;
    const admitted = allowed.includes(name) ? 1 : 0;
    if (uses !== admitted) findings.push(`${name} occurs ${uses} times in the facade outside its import or re-export; admitted: ${admitted} (the load-time claim, the one open inside a function)`);
  }
  for (const name of helpers) {
    const sites = [...rest.matchAll(new RegExp(`(?<![\\w$])${name}(?![\\w$])`, "gu"))];
    if (sites.length === 0) findings.push(`${name} is bound from the owner core and never used in the facade`);
    const loose = sites.map((site) => rest.slice(rest.lastIndexOf("\n", site.index) + 1, site.index)).find((line) => !/^[ \t]/u.test(line) && !/^(?:export )?(?:async )?function [A-Za-z]/u.test(line));
    if (loose !== undefined) findings.push(`${name} is named in a top-level statement of the facade, where a call could run before the owner core's own body: ${loose.slice(0, 80)}`);
  }
  const open = /(?<![\w$])openStateAuthorityOwnerPort\(/u.exec(rest);
  if (!open) findings.push("the facade does not open the owner port");
  else {
    const opener = [...rest.slice(0, open.index).matchAll(/^[A-Za-z][^\n]*$/gmu)].pop()?.[0] ?? "";
    const line = rest.slice(rest.lastIndexOf("\n", open.index) + 1, open.index);
    if (!/^function [A-Za-z]+\(\) \{$/u.test(opener) || !/^[ \t]+/u.test(line)) findings.push(`the owner port is not opened inside a function declaration, so it could be opened at load: ${opener.slice(0, 80)}`);
  }
  const claim = /(?<![\w$])claimStateAuthorityOwner\(\{\s*run\s*\}\)/u.exec(rest);
  if (!claim) findings.push("the facade does not claim with exactly { run }");
  else {
    const opener = [...rest.slice(0, claim.index).matchAll(/^[A-Za-z][^\n]*$/gmu)].pop()?.[0] ?? "";
    if (!/^const [A-Za-z]+ = /u.test(opener)) findings.push(`the claim does not stand in a top-level const statement: ${opener.slice(0, 80)}`);
    if (/^import\b/mu.test(rest.slice(claim.index))) findings.push("an import statement follows the claim; the claim stands directly after the imports");
    const directRun = rest.indexOf("if (isDirectRun)");
    if (directRun < claim.index) findings.push("the claim does not stand before the direct-run call");
  }
  return findings;
}

test("N2 (source) the slot is a leaf, the owner core stays in lib/, and the facade calls into the seam modules at load for the one claim only: the one open and every helper stand inside a function", () => {
  const slot = readFileSync(seamPath("slot"), "utf8");
  const core = readFileSync(seamPath("core"), "utf8");
  const facade = readFileSync(seamPath("facade"), "utf8");
  assert.deepEqual(seamSourceFindings({ slot, core, facade }), []);
  const fails = (mutated, pattern, label) => assert.ok(seamSourceFindings({ slot, core, facade, ...mutated }).some((finding) => pattern.test(finding)), label);
  fails({ slot: `${slot}\nimport "node:fs";\n` }, /the slot loads another module/u, "the slot gains an import");
  fails({ slot: `${slot}\nconst late = await import("node:fs");\n` }, /the slot loads another module/u, "the slot gains a dynamic import");
  fails({ slot: `${slot}\nexport const movedCell = new WeakMap();\n` }, /the slot exports something other than a function declaration/u, "the slot exports a binding that has a dead zone");
  fails({ core: `${core}\nexport const movedCell = new WeakMap();\n` }, /the owner core exports something other than a function declaration/u, "the owner core exports a cell, which also has a dead zone");
  fails({ core: `${core}\nimport { run } from "../scripts/pipeline-state.mjs";\n` }, /the owner core imports from outside lib/u, "the owner core imports the facade");
  fails({ core: `${core}\nconst late = await import("./session-authority-registry.mjs");\n` }, /outside its static imports/u, "the owner core gains a dynamic import");
  fails({ facade: `${facade}\nclaimStateAuthorityOwner({ run });\n` }, /occurs 2 times/u, "the facade gains a second seam call");
  fails({ facade: `${facade}\nconst eager = openStateAuthorityOwnerPort(null);\n` }, /openStateAuthorityOwnerPort occurs 2 times/u, "the facade opens the owner port a second time, in a top-level statement");
  const accessor = "function stateAuthorityPort() {";
  assert.equal(facade.split(accessor).length - 1, 1, "the facade declares its one port accessor");
  fails({ facade: facade.replace(accessor, "const stateAuthorityPortAtLoad = (() => {") }, /not opened inside a function declaration/u, "the one open of the owner port moves into a top-level statement");
  fails({ facade: `${facade}\nimport { movedCell } from "../lib/pipeline-state-authority-core.mjs";\nconst copy = movedCell;\n` }, /the facade binds/u, "a top-level statement of the facade reads a moved binding");
  fails({ facade: `${facade}\nexport { openStateAuthorityOwnerPort } from "../lib/pipeline-state-authority-core.mjs";\n` }, /the facade re-exports/u, "the facade publishes the open of the owner port");
  fails({ facade: `${facade}\nexport * from "../lib/pipeline-state-authority-core.mjs";\n` }, /outside a named import/u, "the facade re-exports a seam module wholesale");
  fails({ facade: `${facade}\nconst eager = stateCataloguePresent({});\n` }, /stateCataloguePresent is named in a top-level statement/u, "a top-level statement of the facade calls a helper of the owner core");
  fails({ facade: `${facade}\nexport { stateAuthorityFailure } from "../lib/pipeline-state-authority-core.mjs";\n` }, /the facade re-exports/u, "the facade publishes a helper it only binds");
  fails({ core: `${core}\nexport const STATE_COMPANION_ENTRIES = new Set();\n` }, /the owner core exports something other than a function declaration/u, "the owner core publishes an entry set, which any importer could change");
  fails({ core: `${core}\nexport const STATE_AUTHORITY_ENTRIES = new Map();\n` }, /the owner core exports something other than a function declaration/u, "the owner core publishes the entry table, which any importer could change");
  fails({ facade: `${facade}\nimport { prepareStateAuthorityWrite } from "../lib/pipeline-state-authority-core.mjs";\n` }, /the facade binds/u, "the facade binds the write mint by name");
});

// The thirteen cells of the design's section 1.2, the slot's two variables, the opened owner port and the three functions it registered, each with the one file that declares it today.
const OWNER_STATE_CELLS = Object.freeze({
  stateAuthorityInvocation: "lib/pipeline-state-authority-core.mjs", stateAuthorityWriteBrands: "lib/pipeline-state-authority-core.mjs", validatedCalibrationSourceWitnesses: "lib/pipeline-state-authority-core.mjs",
  stateOwnedCompanionFailureFrames: "scripts/pipeline-state.mjs", statePushPorts: "lib/pipeline-state-authority-core.mjs", statePushPortBrands: "lib/pipeline-state-authority-core.mjs",
  statePushOperations: "lib/pipeline-state-authority-core.mjs", statePushExecutions: "lib/pipeline-state-authority-core.mjs", statePushTerminals: "lib/pipeline-state-authority-core.mjs",
  statePushWitnesses: "lib/pipeline-state-authority-core.mjs", stateCompanionBrands: "lib/pipeline-state-authority-core.mjs", acquiredContinuityLockObjects: "lib/pipeline-state-authority-lock-core.mjs",
  stateBoundContinuityReleaseWitnesses: "scripts/pipeline-state.mjs", stateAuthorityOwnerRun: "lib/pipeline-state-authority-owner-slot.mjs", stateAuthorityOwnerKey: "lib/pipeline-state-authority-owner-slot.mjs",
  stateAuthorityOwnerPort: "lib/pipeline-state-authority-core.mjs", stateAuthorityOwnerCallbacks: "lib/pipeline-state-authority-core.mjs",
});

test("N3 every piece of owner state exists once: one instance per module address, one declaration per cell, no export", () => {
  const { result } = seamChild(`
const { rmSync } = await import("node:fs");
const one = await import(url.slot);
const two = await import(url.slot.replace("/lib/", "/lib/../lib/"));
const core = await import(url.core);
const coreTwo = await import(url.core.replace("/lib/", "/lib/../lib/"));
const facade = await import(url.facade);
const strange = await import(url.slot + "?instance=second");
const coreStrange = await import(url.core + "?instance=second");
const twin = await import(url.facade + "?instance=second");
const { inspectSignedDescriptorCustodyRepository } = await import(url.worktree);
const out = { oneNamespace: one === two, anotherSlot: strange !== one, anotherFacade: twin !== facade && twin.run !== facade.run };
const passedOn = ${JSON.stringify(OWNER_CORE_FACADE_REEXPORTS)};
out.core = { oneNamespace: core === coreTwo, another: coreStrange !== core && passedOn.every((name) => coreStrange[name] !== core[name]),
  reexport: passedOn.every((name) => typeof core[name] === "function" && facade[name] === core[name]), twinReexport: passedOn.every((name) => twin[name] === core[name]) };
out.own = quiet(() => facade.run(["--help"]));
out.canonical = quiet(() => one.runSanctionedPipelineState(["--help"]));
out.strange = refusal(() => strange.runSanctionedPipelineState(["--help"]));
const root = await gitFixture("seam-n3-");
try {
  const repository = inspectSignedDescriptorCustodyRepository(root);
  const port = facade.createStatePushChallengeAuthorityProducerPort({ repository });
  out.port = { own: facade.isOwnedStatePushChallengeAuthorityProducerPort(port, { repository }), core: core.isOwnedStatePushChallengeAuthorityProducerPort(port, { repository }),
    strange: coreStrange.isOwnedStatePushChallengeAuthorityProducerPort(port, { repository }), twin: twin.isOwnedStatePushChallengeAuthorityProducerPort(port, { repository }),
    once: facade.createStatePushChallengeAuthorityProducerPort({ repository }) === port && twin.createStatePushChallengeAuthorityProducerPort({ repository }) === port && core.createStatePushChallengeAuthorityProducerPort({ repository }) === port,
    another: coreStrange.createStatePushChallengeAuthorityProducerPort({ repository }) !== port };
  out.twinRead = quiet(() => twin.run(["--help"]));
  out.twinRoute = refusal(() => quiet(() => twin.run(["set-feature", "--id", "seam-n3"], { dir: root })));
  out.twinWrote = (await import("node:fs")).existsSync(twin.statePath(root));
} finally { rmSync(root, { recursive: true, force: true }); }
report(out);`);
  assert.equal(result.oneNamespace, true, "two specifier spellings of the same file are one namespace object");
  assert.deepEqual([result.anotherSlot, result.anotherFacade], [true, true], "a query spelling is another module instance");
  assert.deepEqual(result.core, { oneNamespace: true, another: true, reexport: true, twinReexport: true },
    "the owner core is one namespace under two spellings of its file and another instance under a query spelling; every function the facade passes on is the core's own, also for the second facade instance");
  assert.equal(typeof result.own, "number");
  assert.equal(result.canonical, result.own, "the second facade instance loads (its claim is refused and remembered, never thrown) and the canonical registration is untouched");
  assertOwnerRefusal(result.strange, OWNER_REFUSAL.unregistered, "the query-spelled slot instance holds no registration: the registered run exists once");
  // Slice 5: the push registries live once, in the owner core. The port made through the facade is the core's own port, every facade
  // instance passes on the core's own functions (so the second facade instance now answers as the core does), and a second instance of
  // the owner core, under a query spelling, knows nothing of it and makes a port of its own.
  assert.deepEqual(result.port, { own: true, core: true, strange: false, twin: true, once: true, another: true },
    "the push port created through the facade is owned by the one owner core: the core's own predicate honours it, the predicate of a query-spelled core instance does not");
  // Design 3.4, item 2: after a refused claim a route that needs the owner port refuses with the remembered refusal as its cause, and a read verb works.
  assert.equal(result.twinRead, result.own, "a read verb of the second facade instance needs no owner port");
  assert.deepEqual(result.twinRoute, { returned: 2 }, "a State route of the second facade instance, whose claim was refused, reaches no owner state: it is refused with exit 2 (the print and the remembered cause: the case on a refused claim below)");
  assert.equal(result.twinWrote, false, "the refused route wrote no State file");
  for (const [cell, home] of Object.entries(OWNER_STATE_CELLS)) {
    const naming = pluginSources().filter(([, text]) => text.includes(cell));
    const declared = naming.flatMap(([file, text]) => [...text.matchAll(new RegExp(`\\b(?:const|let|var)\\s+${cell}\\b`, "gu"))].map(() => file));
    assert.deepEqual(declared, [home], `${cell} is declared exactly once, in ${home}`);
    const exported = naming.filter(([, text]) => new RegExp(`\\bexport\\s+(?:const|let|var)\\s+${cell}\\b|\\bexport\\s*\\{[^}]*\\b${cell}\\b[^}]*\\}`, "u").test(text)).map(([file]) => file);
    assert.deepEqual(exported, [], `${cell} appears in no export`);
  }
});

/** N4 as one pure function: the owner files the row does not name, and the owner entries of the row that have no file. */
function ownerSourceBinding(ownerFiles, rowSources) {
  const entries = rowSources.filter((entry) => /^lib\/pipeline-state-authority-[a-z0-9-]+\.mjs$/u.test(entry));
  return { missing: ownerFiles.filter((file) => !rowSources.includes(file)), stale: entries.filter((entry) => !ownerFiles.includes(entry)) };
}

test("N4 the participant source hash of the state-push producer covers every owner file", () => {
  const ownerFiles = readdirSync(path.join(PLUGIN_DIR, "lib")).filter((name) => /^pipeline-state-authority-[a-z0-9-]+\.mjs$/u.test(name) && !name.includes(".test.")).map((name) => `lib/${name}`).sort();
  const registryCombined = [readFileSync(seamPath("registry"), "utf8"), readFileSync(path.join(PLUGIN_DIR, "lib", "session-authority-registry-part-1.mjs"), "utf8")].join("\n");
  const row = /^\s*\['state-push-challenge',[^\n]*\[([^\]\n]*)\]\],?\s*$/mu.exec(registryCombined);
  assert.ok(row, "the state-push-challenge row is one line of the definitions array and ends in its source list");
  const rowSources = [...row[1].matchAll(/'([^']+)'/gu)].map((match) => match[1]);
  assert.deepEqual(ownerSourceBinding(ownerFiles, rowSources), { missing: [], stale: [] });
  assert.deepEqual(ownerSourceBinding([...ownerFiles, "lib/pipeline-state-authority-invented-core.mjs"], rowSources), { missing: ["lib/pipeline-state-authority-invented-core.mjs"], stale: [] },
    "an owner file that is added without a row entry is reported by name");
  assert.ok(ownerFiles.includes("lib/pipeline-state-authority-owner-slot.mjs"), "the owner slot exists");
  // The facade stays in the row, and the three cores cut earlier in candidate 33 join it: stateAuthorityImage runs statePath and calibrationApprovalFile from them.
  for (const source of ["scripts/pipeline-state.mjs", "lib/pipeline-state-core.mjs", "lib/pipeline-state-accepted-contract-core.mjs", "lib/pipeline-state-plan-approval-core.mjs"]) assert.ok(rowSources.includes(source), `the row names ${source}`);
  for (const source of rowSources) assert.ok(existsSync(path.join(PLUGIN_DIR, ...source.split("/"))), `${source} of the row exists`);
  // Slice 5: whatever module a consumer in lib/ takes the producer's factory and predicate from (its `state` namespace) is a source of the
  // row, so the code behind the port is in the digest. The observers take the owner core; the registry takes the facade until slice 6.
  const stateNamespace = (name) => /^import \* as state from ['"]([^'"]+)['"];$/mu.exec(readFileSync(seamPath(name), "utf8"))?.[1] ?? null;
  assert.equal(stateNamespace("observers"), "./pipeline-state-authority-core.mjs", "the observers take the State push producer from the owner core");
  for (const consumer of ["observers", "registry"]) assert.ok(rowSources.includes(path.posix.join("lib", stateNamespace(consumer) ?? "")), `the module that ${consumer} binds as its state namespace is a source of the row: ${stateNamespace(consumer)}`);
  assert.deepEqual(ownerSourceBinding(ownerFiles.filter((file) => file !== "lib/pipeline-state-authority-core.mjs"), rowSources), { missing: [], stale: ["lib/pipeline-state-authority-core.mjs"] },
    "an owner entry of the row that has no file is reported by name");
});

test("N5 a lib importer cannot forge a handle, a port or a claim", () => {
  const { result } = seamChild(`
const { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } = await import("node:fs");
const { dirname, join } = await import("node:path");
const facade = await import(url.facade);
const slot = await import(url.slot);
const registry = await import(url.registry);
const observers = await import(url.observers);
const { inspectSignedDescriptorCustodyRepository } = await import(url.worktree);
const linux = process.platform === "linux";
const out = { linux };
const root = await gitFixture("seam-n5-");
try {
  if (linux) {
    const { createGovernanceScopeController } = await import(url.governance);
    const { prepareApprovedItemCourseFixture } = await import(url.courseFixture);
    const controller = createGovernanceScopeController({ hostStateRoot: join(root, "fixture-host") });
    const plan = controller.planDecision({ rootDir: root, decision: "enroll", by: "fixture explicit course" });
    controller.applyDecision(plan, { activate: true, planSha256: plan.planSha256 });
    prepareApprovedItemCourseFixture({ root });
  }
  const repository = inspectSignedDescriptorCustodyRepository(root);
  const stateFile = facade.statePath(root);
  if (!existsSync(stateFile)) { mkdirSync(dirname(stateFile), { recursive: true }); writeFileSync(stateFile, JSON.stringify({ schema: facade.SCHEMA_ID }) + "\\n"); }
  const before = readFileSync(stateFile);
  const frozen = Object.freeze({});
  const handles = { frozen, clone: structuredClone(frozen), spread: { ...frozen } };
  out.handles = Object.fromEntries(Object.entries(handles).map(([label, handle]) => [label, {
    ownedWrite: facade.isOwnedStateAuthorityWriteHandle(handle, { repository }),
    write: [facade.observeStateAuthorityWrite, facade.executeStateAuthorityWrite, facade.observeStateAuthorityWriteTerminal].map((fn) => refusal(() => fn(handle))),
    ownedCompanion: facade.isOwnedStateAuthorityCompanionWriteHandle(handle, { repository }),
    companion: [facade.getOwnedStateAuthorityCompanionContextHandle, facade.observeStateAuthorityCompanionWrite, facade.executeStateAuthorityCompanionWrite, facade.observeStateAuthorityCompanionWriteTerminal].map((fn) => refusal(() => fn(handle))),
  }]));
  const forgedPort = { readBaseline() {}, observeOperation() {}, observeTerminal() {}, reconcile() {}, readAssurance() {} };
  out.port = facade.isOwnedStatePushChallengeAuthorityProducerPort(forgedPort, { repository });
  if (linux) {
    const genuine = observers.createSessionAuthorityParticipantPorts({ repository });
    const ports = [...genuine];
    out.fourth = ports[3].producerId;
    ports[3] = Object.freeze({ producerId: ports[3].producerId, port: forgedPort });
    out.snapshot = refusal(() => registry.readSessionAuthoritySnapshot({ repository, target: { sessionId: "a".repeat(32), descriptorSha256: "b".repeat(64), ownerNonceSha256: "c".repeat(64) } }, ports));
    out.forgedInitialize = refusal(() => registry.initializeSessionAuthorityRegistry({ repository }, ports));
    out.initialized = registry.initializeSessionAuthorityRegistry({ repository }, genuine).status;
  }
  out.claims = [{ run() { return 0; } }, { run: facade.run }].map((candidate) => refusal(() => slot.claimStateAuthorityOwner(candidate)));
  const core = await import(url.core);
  // Slice 4: the same forged handles at the owner core's own functions, which a lib importer reaches directly once slice 6 has landed.
  out.coreHandles = Object.fromEntries(Object.entries(handles).map(([label, handle]) => [label, { owned: core.isOwnedStateAuthorityCompanionWriteHandle(handle, { repository }),
    companion: ${JSON.stringify(COMPANION_HANDLE_FUNCTIONS)}.map((name) => refusal(() => core[name](handle))),
    ownedWrite: core.isOwnedStateAuthorityWriteHandle(handle, { repository }), write: ${JSON.stringify(WRITE_HANDLE_FUNCTIONS)}.map((name) => refusal(() => core[name](handle))),
    push: [core.inspectOwnedStatePushWrite, core.inspectOwnedStatePushTerminal].map((fn) => refusal(() => fn(handle, { repository }))) }]));
  // Slice 5, T10: the genuine push port of this repository refuses an operation, a terminal, an execution and a witness it does not own.
  const genuinePush = core.createStatePushChallengeAuthorityProducerPort({ repository });
  out.corePort = [core.isOwnedStatePushChallengeAuthorityProducerPort(forgedPort, { repository }), core.isOwnedStatePushChallengeAuthorityProducerPort({ ...genuinePush }, { repository }),
    core.isOwnedStatePushChallengeAuthorityProducerPort(genuinePush, { repository }), facade.createStatePushChallengeAuthorityProducerPort({ repository }) === genuinePush];
  out.forgedPush = [() => genuinePush.observeOperation(frozen), () => genuinePush.observeTerminal(frozen), () => genuinePush.executeOperation({ operationHandle: frozen, memberHandle: frozen, expectedMemberRef: null }),
    () => genuinePush.finishOperation({ operationHandle: frozen, executionHandle: frozen, entry: "confirm-push", input: {}, expectedMemberRef: null }), () => genuinePush.verifySharedStateWrite(frozen, frozen),
    () => genuinePush.observeSharedStateWrite(frozen, {}), () => genuinePush.refreshSharedStateMemberRefs(frozen, frozen, { boundary: frozen })].map((attempt) => { const refused = refusal(attempt); return [refused.code, refused.reason]; });
  out.passedOn = ${JSON.stringify(OWNER_CORE_FACADE_REEXPORTS)}.every((name) => typeof core[name] === "function" && facade[name] === core[name]);
  out.opens = [frozen, handles.clone, forgedPort, facade.run, slot, undefined].map((value) => refusal(() => core.openStateAuthorityOwnerPort(value, ${OWNER_CALLBACKS})));
  out.opensShape = [[frozen], [frozen, { runStateSource() {}, syncNextActionDocs() {} }], [frozen, { writeState() {}, runStateSource() {}, syncNextActionDocs() {}, canonicalJson() {} }], [undefined, forgedPort]].map((args) => refusal(() => core.openStateAuthorityOwnerPort(...args)));
  out.witnesses = [frozen, handles.clone, forgedPort].map((value) => core.inspectValidatedCalibrationSourceWitness(value));
  out.keys = [frozen, handles.clone, forgedPort, facade.run].map((value) => slot.isStateAuthorityOwnerKey(value));
  out.sanctioned = quiet(() => slot.runSanctionedPipelineState(["--help"])) === quiet(() => facade.run(["--help"]));
  out.stateUnchanged = readFileSync(stateFile).equals(before);
} finally { rmSync(root, { recursive: true, force: true }); }
report(out);`);
  assert.deepEqual(Object.keys(result.handles), ["frozen", "clone", "spread"]);
  for (const [label, entry] of Object.entries(result.handles)) {
    assert.deepEqual([entry.ownedWrite, entry.ownedCompanion], [false, false], `${label}: both isOwned predicates`);
    assert.equal(entry.write.length, 3);
    for (const refused of entry.write) assert.deepEqual([refused.code, refused.reason], ["SDC-AUTHORITY-UNAVAILABLE", "state-write-handle-unavailable"], `${label}: ${JSON.stringify(refused)}`);
    assert.equal(entry.companion.length, 4);
    for (const refused of entry.companion) assert.deepEqual([refused.code, refused.reason], ["SDC-AUTHORITY-UNAVAILABLE", "companion-source-context-unavailable"], `${label}: ${JSON.stringify(refused)}`);
  }
  assert.equal(result.port, false, "an object with the five observer methods is not an owned push port");
  // The recipe for twelve real ports is the one of the registry suites, which run it on Linux only.
  if (result.linux) {
    assert.equal(result.fourth, "state-push-challenge");
    assert.equal(result.snapshot.returned?.status, "unavailable", `the snapshot answers unavailable for a forged fourth port: ${JSON.stringify(result.snapshot)}`);
    // The snapshot answer names no cause (measured: it is the same for every failure), so the registry's initialisation is the control:
    // with the forged fourth port it is refused for exactly that port, and the same call with the twelve genuine ports then initialises.
    assert.notEqual(result.forgedInitialize.returned?.status, "initialized", JSON.stringify(result.forgedInitialize));
    assert.match(JSON.stringify(result.forgedInitialize), /state-push-challenge:unowned-port/u);
    assert.equal(result.initialized, "initialized", "the refused attempts consumed nothing: the genuine ports initialise the same fixture");
  }
  assert.equal(result.claims.length, 2);
  for (const refused of result.claims) assertOwnerRefusal(refused, OWNER_REFUSAL.foreign, "a claim from a module that is not the facade, while the facade is loaded");
  assert.equal(result.opens.length, 6);
  for (const refused of result.opens) assertOwnerRefusal(refused, OWNER_REFUSAL.foreign, "an open of the owner port without the owner key, while the facade is loaded");
  assert.equal(result.opensShape.length, 4);
  for (const refused of result.opensShape) assertOwnerRefusal(refused, OWNER_REFUSAL.invalid, "an open whose second argument is not exactly the three callbacks, while the facade is loaded");
  assert.deepEqual(Object.keys(result.coreHandles), ["frozen", "clone", "spread"]);
  for (const [label, entry] of Object.entries(result.coreHandles)) {
    assert.equal(entry.owned, false, `${label}: the owner core's own predicate`);
    assert.equal(entry.companion.length, 4);
    for (const refused of entry.companion) assert.deepEqual([refused.code, refused.reason], ["SDC-AUTHORITY-UNAVAILABLE", "companion-source-context-unavailable"], `${label} at the owner core: ${JSON.stringify(refused)}`);
    assert.equal(entry.ownedWrite, false, `${label}: the owner core's own write predicate`);
    assert.deepEqual([entry.write.length, entry.push.length], [3, 2]);
    for (const refused of [...entry.write, ...entry.push]) assert.deepEqual([refused.code, refused.reason], ["SDC-AUTHORITY-UNAVAILABLE", "state-write-handle-unavailable"], `${label} at the owner core's write and push functions: ${JSON.stringify(refused)}`);
  }
  assert.deepEqual(result.corePort, [false, false, true, true], "at the owner core an object with the observer methods and a copy of the genuine port are no owned push port; the genuine port is, and it is the port the facade hands out");
  assert.deepEqual(result.forgedPush, [["SDC-AUTHORITY-CAS", "state-push-unowned-operation"], ["SDC-AUTHORITY-CAS", "state-push-unowned-terminal"], ["SDC-AUTHORITY-CAS", "state-push-unowned-operation"],
    ["SDC-AUTHORITY-CAS", "state-push-unowned-operation"], ["SDC-AUTHORITY-CAS", "state-push-witness-unowned"], ["SDC-AUTHORITY-UNAVAILABLE", "state-push-write-witness-unowned"], ["SDC-AUTHORITY-CAS", "state-push-ref-witness"]],
    "the genuine push port refuses a forged operation, terminal, execution and witness by type");
  assert.equal(result.passedOn, true, "every function the facade passes on is the owner core's own function");
  assert.deepEqual(result.witnesses, [null, null, null], "no forged value is a validated calibration witness");
  assert.deepEqual(result.keys, [false, false, false, false], "no forged value is the owner key");
  assert.equal(result.sanctioned, true, "the refused attempts left the registration as it was");
  assert.equal(result.stateUnchanged, true, "the State file of the fixture is byte-identical afterwards");
});

// The owner core's collaborators in lib/, as stand-ins beside the copied core (N6): the registry boundary, the continuity owner's
// context and the custody inspection answer what the child script sets on globalThis.seamFixture; the two digests are real.
const OWNER_CORE_FIXTURE_LIBS = Object.freeze({
  "pipeline-state-accepted-contract-core.mjs": ['import { createHash } from "node:crypto";', 'export function sha256Bytes(bytes) { return createHash("sha256").update(bytes).digest("hex"); }', ""].join("\n"),
  "plan-spec-state-v2.mjs": ['import { createHash } from "node:crypto";',
    'const canonical = (value) => Array.isArray(value) ? value.map(canonical) : value !== null && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])])) : value;',
    'export function sha256CanonicalJson(value) { return createHash("sha256").update(String(JSON.stringify(canonical(value)))).digest("hex"); }', ""].join("\n"),
  "session-authority-registry.mjs": ["export function withSessionAuthorityBoundary(input, body) { return body(globalThis.seamFixture.boundary); }",
    ...["reserveSessionAuthorityMember", "recoverSessionAuthorityMember", "inspectSourceOwnedSessionAuthorityMember", "inspectSourceOwnedSessionAuthorityMemberRecord", "inspectSourceOwnedSessionAuthorityProducerRecord",
      "inspectSourceOwnedSessionAuthorityCompanionRefresh", "inspectSourceOwnedSessionAuthorityStateRefresh"].map((name) => `export function ${name}(input) { return globalThis.seamFixture.registry("${name}", input); }`), ""].join("\n"),
  // Slice 5: the State path (the case appends the real text of the three pure functions), the State file reader, the candidate reader, the waiver and the requester bridge.
  "pipeline-state-core.mjs": ['import { join } from "node:path";', 'export function statePath(dir) { return join(dir, "state.json"); }', ""].join("\n"),
  "pipeline-state-plan-approval-core.mjs": ['import { createHash } from "node:crypto";', 'import { readFileSync } from "node:fs";', 'import { join } from "node:path";',
    'export function calibrationApprovalFile(root, file) { const bytes = readFileSync(join(root, file)); return { bytes, ref: { sha256: createHash("sha256").update(bytes).digest("hex") } }; }',
    "export function defaultGitCandidate() { return globalThis.seamFixture.candidate; }", ""].join("\n"),
  "critical-human-proof-policy.mjs": ["export function criticalProofWaiverFor() { return globalThis.seamFixture.waiver; }", ""].join("\n"),
  "session-requester-bridge.mjs": ["export function readSourceOwnedAuthorityContext() { return globalThis.seamFixture.requester; }",
    "export function createSignedCleanupRequesterObserver() { return () => globalThis.seamFixture.observed; }", ""].join("\n"),
  "onboarding-continuity.mjs": ["export function readSourceOwnedOnboardingContinuityCompanionContext() { return globalThis.seamFixture.offered; }",
    "export function isOwnedOnboardingContinuityCompanionContextHandle(handle) { return handle !== null && handle === globalThis.seamFixture.context; }", ""].join("\n"),
  "worktree-lifecycle.mjs": ["export function inspectSignedDescriptorCustodyRepository() { return globalThis.seamFixture.repository; }", ""].join("\n"),
});

test("N6 the set-once claim and the set-once open refuse with typed codes, leave the two Error properties as they were, and the opened port carries the companion write, the State write and the push challenge with every guard", () => {
  // CONFLICT is reachable only from the facade's own address, and the owner port opens only for a claimed key, so the slot and the
  // owner core are copied byte for byte beside a fixture facade.
  const dir = mkdtempSync(path.join(os.tmpdir(), "seam-n6-"));
  roots.push(dir);
  for (const folder of ["lib", "scripts", "repo", "repo/common"]) mkdirSync(path.join(dir, folder));
  for (const name of ["slot", "core"]) writeFileSync(path.join(dir, "lib", path.basename(seamPath(name))), readFileSync(seamPath(name)));
  const collaborators = [...new Set(extractJsImports(readFileSync(seamPath("core"), "utf8")))].filter((spec) => spec.startsWith("./") && spec !== `./${path.basename(seamPath("slot"))}`).map((spec) => spec.slice(2)).sort();
  assert.deepEqual(collaborators, Object.keys(OWNER_CORE_FIXTURE_LIBS).sort(), "the fixture stands in for every lib module the owner core loads besides the slot; a slice that adds one extends the fixture");
  // The three pure functions that slice 5 moved into lib/pipeline-state-core.mjs stand in the fixture with their real text: they need nothing else of that file.
  const stateCore = readFileSync(path.join(PLUGIN_DIR, "lib", "pipeline-state-core.mjs"), "utf8");
  const pure = ["parseExactFlags", "isBlank", "canonicalJson"].map((name) => {
    const start = stateCore.indexOf(`\nexport function ${name}(`);
    assert.ok(start >= 0, `lib/pipeline-state-core.mjs publishes the pure function ${name}`);
    return stateCore.slice(start + 1, stateCore.indexOf("\n}\n", start) + 3);
  });
  for (const [name, text] of Object.entries(OWNER_CORE_FIXTURE_LIBS)) writeFileSync(path.join(dir, "lib", name), name === "pipeline-state-core.mjs" ? `${text}${pure.join("")}` : text);
  writeFileSync(path.join(dir, "scripts", "pipeline-state.mjs"), [
    'import { claimStateAuthorityOwner } from "../lib/pipeline-state-authority-owner-slot.mjs";',
    'import { openStateAuthorityOwnerPort } from "../lib/pipeline-state-authority-core.mjs";',
    'export function run(argv) { return ["first", ...argv]; }',
    'export function other() { return "other"; }',
    "export const ran = [];",
    'export function runStateSource(argv, deps) { ran.push(["runStateSource", argv, Object.keys(deps).sort().join()]); return globalThis.seamFixture.source(argv, deps); }',
    'export function syncNextActionDocs(root, state) { ran.push(["syncNextActionDocs", root, state]); }',
    "export const claim = (candidate) => claimStateAuthorityOwner(candidate);",
    "export const invoke = (callback) => callback();",
    'export function writeState(dir, state, expectedState, options) { ran.push(["writeState", dir, "state"]); return globalThis.seamFixture.write(dir, state, expectedState, options); }',
    "export const open = (key, callbacks = { runStateSource, syncNextActionDocs, writeState }) => openStateAuthorityOwnerPort(key, callbacks);",
    "",
  ].join("\n"));
  const urls = Object.fromEntries([["slot", "lib", path.basename(seamPath("slot"))], ["core", "lib", path.basename(seamPath("core"))], ["facade", "scripts", "pipeline-state.mjs"]].map(([name, ...parts]) => [name, pathToFileURL(path.join(dir, ...parts)).href]));
  urls.repo = path.join(dir, "repo");
  const { result } = seamChild(`
const errorState = () => JSON.stringify([Object.hasOwn(Error, "prepareStackTrace"), typeof Error.prepareStackTrace, Object.getOwnPropertyDescriptor(Error, "stackTraceLimit")]);
const slot = await import(url.slot);
const out = { state: [errorState()] };
out.invalid = [null, {}, { run: 1 }, [], { run() {}, extra: 1 }, Object.create({ run() {} })].map((value) => refusal(() => slot.claimStateAuthorityOwner(value)));
out.before = refusal(() => slot.runSanctionedPipelineState(["x"]));
out.state.push(errorState());
const twin = await import(url.facade + "?instance=second");
out.twin = refusal(() => twin.claim({ run: twin.run }));
const fixture = await import(url.facade);
out.foreign = refusal(() => slot.claimStateAuthorityOwner({ run: fixture.run }));
out.state.push(errorState());
const asFound = [Object.hasOwn(Error, "prepareStackTrace"), Error.prepareStackTrace, Error.stackTraceLimit];
const custom = () => "custom";
Error.prepareStackTrace = custom;
Error.stackTraceLimit = 0;
out.foreignWithoutFrames = refusal(() => slot.claimStateAuthorityOwner({ run: fixture.run }));
const first = fixture.claim({ run: fixture.run });
out.customKept = Error.prepareStackTrace === custom && Error.stackTraceLimit === 0;
delete Error.prepareStackTrace;
Error.stackTraceLimit = 3;
out.foreignWithoutFormatter = refusal(() => slot.claimStateAuthorityOwner({ run: fixture.run }));
const second = fixture.claim({ run: fixture.run });
out.absentKept = !Object.hasOwn(Error, "prepareStackTrace") && Error.stackTraceLimit === 3;
if (asFound[0]) Error.prepareStackTrace = asFound[1];
Error.stackTraceLimit = asFound[2];
out.asFoundKept = Object.hasOwn(Error, "prepareStackTrace") === asFound[0] && Error.prepareStackTrace === asFound[1];
out.state.push(errorState());
out.sameKey = first === second && typeof first === "object" && first !== null && Object.isFrozen(first);
out.keys = [first, {}, Object.freeze({}), fixture.run].map((value) => slot.isStateAuthorityOwnerKey(value));
out.conflict = refusal(() => fixture.claim({ run: fixture.other }));
out.bound = refusal(() => fixture.invoke(slot.claimStateAuthorityOwner.bind(null, { run: fixture.other })));
out.registered = slot.runSanctionedPipelineState(["x"]);
const capture = Error.captureStackTrace;
Error.captureStackTrace = () => {};
try { out.blind = refusal(() => fixture.claim({ run: fixture.run })); } finally { Error.captureStackTrace = capture; }
out.state.push(errorState());
const core = await import(url.core);
out.openForeign = [undefined, null, {}, Object.freeze({}), fixture.run, slot, core].map((value) => refusal(() => fixture.open(value, ${OWNER_CALLBACKS})));
out.openInvalid = [[first], [first, null], [first, {}], [first, { runStateSource: 1, syncNextActionDocs() {}, writeState() {} }], [first, { runStateSource() {}, syncNextActionDocs() {} }],
  [first, { runStateSource() {}, syncNextActionDocs() {}, writeState() {}, parseExactFlags() {} }], [first, Object.create({ runStateSource() {}, syncNextActionDocs() {}, writeState() {} })],
  [first, { get runStateSource() { return () => 1; }, syncNextActionDocs() {}, writeState() {} }], [undefined, null]].map((args) => refusal(() => core.openStateAuthorityOwnerPort(...args)));
const port = fixture.open(first);
const registered = { runStateSource: fixture.runStateSource, syncNextActionDocs: fixture.syncNextActionDocs, writeState: fixture.writeState };
out.openConflict = [{ ...registered, runStateSource: fixture.other }, { ...registered, syncNextActionDocs: fixture.other }, { ...registered, writeState: fixture.other }, ${OWNER_CALLBACKS}].map((callbacks) => refusal(() => fixture.open(first, callbacks)));
out.openKept = fixture.open(first) === port;
out.port = { same: fixture.open(first) === port && core.openStateAuthorityOwnerPort(first, { ...registered }) === port, frozen: Object.isFrozen(port), plain: Object.getPrototypeOf(port) === Object.prototype,
  methods: Reflect.ownKeys(port).map(String).sort(), kinds: Reflect.ownKeys(port).map((name) => typeof port[name]) };
const boundary = Object.freeze({});
const frame = { boundary, executingWrite: null };
const write = { entry: "state.set-phase-with-calibration", frame };
frame.executingWrite = write;
const witness = Object.freeze({});
const seen = () => core.inspectValidatedCalibrationSourceWitness(witness);
out.cell = [port.current()];
out.returns = [port.install(frame), port.bindCalibrationWitness(witness, { sourceWrite: write, rootDir: "fixture-root", statePreSha256: "a".repeat(64), statePostSha256: "b".repeat(64) })].map((value) => value === undefined);
out.cell.push(port.current() === frame);
const valid = seen();
out.witness = { valid: valid !== null && Object.isFrozen(valid) && valid.sourceBoundary === boundary ? { ...valid, sourceBoundary: "the boundary of the frame" } : valid };
out.witness.unknown = core.inspectValidatedCalibrationSourceWitness(Object.freeze({}));
write.entry = "state.set-feature"; out.witness.otherEntry = seen(); write.entry = "state.set-phase-with-calibration";
frame.boundary = null; out.witness.noBoundary = seen(); frame.boundary = boundary;
frame.executingWrite = null; out.witness.notExecuting = seen(); frame.executingWrite = write;
port.install(null); out.witness.notCurrent = seen(); out.cell.push(port.current()); port.install(frame);
out.witness.again = seen() !== null;
out.returns.push(port.dropCalibrationWitness(witness) === undefined);
out.witness.dropped = seen();
port.install(null);
out.cell.push(port.current());
// The companion write through the opened port (slice 4), against the copied owner core. The registry boundary, the continuity
// owner's context and the custody inspection are the fixture's stand-ins; the files and their images are real.
const { readFileSync, realpathSync, writeFileSync } = await import("node:fs");
const { join } = await import("node:path");
const { createHash } = await import("node:crypto");
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const primaryRoot = realpathSync(url.repo);
const repository = { primaryRoot, commonDir: join(primaryRoot, "common") };
const stateFile = join(primaryRoot, "state.json");
writeFileSync(stateFile, "one\\n");
const context = Object.freeze({});
const held = Object.freeze({});
globalThis.seamFixture = { boundary: held, context, offered: context, repository, source: () => 1 };
let planned = 0;
const effectsOf = (list) => () => { planned += 1; return { sourceEffects: list, materialization: null }; };
const declared = [{ scope: "repository", path: "state.json", preimage: "forged", postimage: "forged" }, { scope: "common", path: "note.json" }];
const sourceFrame = (extra = {}) => ({ repository, boundary: held, cataloguePresent: true, sub: "set-feature", deps: {}, sourceDefaults: true, executingWrite: null, executingCompanion: null, ...extra });
const mintRefused = (tried, plan, arrange = () => {}) => { port.install(tried); arrange(); try { return refusal(() => port.mintCompanion(tried, plan)); } finally { globalThis.seamFixture.offered = context; port.install(null); } };
out.mintGuards = [
  mintRefused(sourceFrame({ sub: "approve-plan" }), { argv: ["approve-plan"], effects: effectsOf(declared) }),
  mintRefused(sourceFrame({ sourceDefaults: false }), { argv: ["set-feature"], effects: effectsOf(declared) }),
  mintRefused(sourceFrame(), { argv: ["set-feature"], effects: effectsOf(declared) }, () => { globalThis.seamFixture.offered = null; }),
  mintRefused(sourceFrame(), { argv: ["set-feature"], effects: effectsOf(declared) }, () => { globalThis.seamFixture.offered = Object.freeze({}); }),
].map((refused) => [refused.code, refused.reason]);
out.plannedBeforeGuards = planned;
out.duplicate = mintRefused(sourceFrame(), { argv: ["set-feature"], effects: effectsOf([declared[1], { ...declared[1] }]) });
out.plannedByDuplicate = planned;
const frame4 = sourceFrame();
port.install(frame4);
const argv = ["set-feature", "--id", "seam"];
const handle = port.mintCompanion(frame4, { argv, effects: effectsOf(declared) });
const record = port.ownedCompanion(handle);
const observed = core.observeStateAuthorityCompanionWrite(handle);
out.minted = { handle: Object.isFrozen(handle) && Reflect.ownKeys(handle).length === 0, owned: core.isOwnedStateAuthorityCompanionWriteHandle(handle, { repository }),
  context: core.getOwnedStateAuthorityCompanionContextHandle(handle) === context, record: record.frame === frame4 && frame4.companion === record && record.entry === "set-feature",
  argv: record.argv !== argv && Object.isFrozen(record.argv) && record.argv.join(" ") === argv.join(" "),
  preimages: observed.effects.map((effect) => effect.preimage === null ? null : effect.preimage.sha256), postimages: observed.effects.map((effect) => effect.postimage),
  disk: sha(readFileSync(stateFile)), frozen: Object.isFrozen(observed) && Object.isFrozen(observed.effects) && observed.effects.every((effect) => Object.isFrozen(effect)), producers: observed.affectedProducerIds };
out.forgedWhileCurrent = [{ ...handle }, structuredClone(handle), Object.freeze({})].map((forged) => [core.isOwnedStateAuthorityCompanionWriteHandle(forged, { repository }), refusal(() => core.observeStateAuthorityCompanionWrite(forged)).reason]);
const honoured = () => [core.isOwnedStateAuthorityCompanionWriteHandle(handle, { repository }), refusal(() => port.ownedCompanion(handle)).reason ?? "owned"];
out.honoured = { now: honoured() };
port.install(null); out.honoured.notCurrent = honoured(); port.install(frame4);
frame4.boundary = null; out.honoured.noBoundary = honoured(); frame4.boundary = held;
globalThis.seamFixture.context = Object.freeze({}); out.honoured.contextGone = honoured(); globalThis.seamFixture.context = context;
out.honoured.otherRepository = core.isOwnedStateAuthorityCompanionWriteHandle(handle, { repository: { primaryRoot, commonDir: join(primaryRoot, "elsewhere") } });
out.honoured.again = honoured();
out.sealOutside = [port.sealCompanion("repository", "state.json", Buffer.from("x")) === undefined, record.seals.size];
const next = Buffer.from("two\\n");
globalThis.seamFixture.source = (ranArgv, deps) => {
  out.inside = { argv: ranArgv === record.argv, dir: deps.dir === primaryRoot, executing: port.current().executingCompanion === record };
  out.inside.undeclared = refusal(() => port.sealCompanion("repository", "other.json", next)).reason;
  out.inside.wrongScope = refusal(() => port.sealCompanion("common", "state.json", next)).reason;
  writeFileSync(stateFile, next);
  out.inside.sealed = port.sealCompanion("repository", "state.json", next) === undefined;
  out.inside.repeated = refusal(() => port.sealCompanion("repository", "state.json", next)).reason;
  out.inside.reentered = refusal(() => core.executeStateAuthorityCompanionWrite(handle)).reason;
  return 0;
};
out.executed = core.executeStateAuthorityCompanionWrite(handle);
const terminal = core.observeStateAuthorityCompanionWriteTerminal(handle);
out.terminal = { result: terminal.result, entry: terminal.entry, postimages: terminal.effects.map((effect) => effect.postimage === null ? null : effect.postimage.sha256), expected: sha(next),
  frozen: Object.isFrozen(terminal) && Object.isFrozen(terminal.effects), notExecuting: frame4.executingCompanion === null, again: refusal(() => core.executeStateAuthorityCompanionWrite(handle)).reason };
writeFileSync(stateFile, "three\\n");
out.terminal.changed = refusal(() => core.observeStateAuthorityCompanionWriteTerminal(handle)).reason;
out.ran = fixture.ran.map((entry) => entry[0] + ":" + entry[2]);
const attempt = (source) => { const tried = sourceFrame(); port.install(tried); const minted = port.mintCompanion(tried, { argv, effects: effectsOf([declared[0]]) }); globalThis.seamFixture.source = source; try { return refusal(() => core.executeStateAuthorityCompanionWrite(minted)); } finally { port.install(null); } };
out.unsealed = attempt(() => { writeFileSync(stateFile, "four\\n"); return 0; }).reason;
out.retained = attempt(() => { writeFileSync(stateFile, "five\\n"); return 1; }).reason;
out.refusedClean = attempt(() => 1).returned;
const published = Buffer.from("six\\n");
const validatedState = { phase: "implementation" };
const validatedFrame = { repository, boundary: held, cataloguePresent: true, sub: "approve-plan", deps: {}, sourceDefaults: true, deferredCompanion: true, validatingCompanion: true, executingWrite: null, executingCompanion: null, approvalContextHandle: context };
const validatedPlan = (extra = {}) => ({ dir: primaryRoot, publishValidated: () => { writeFileSync(stateFile, published); port.sealCompanion("repository", "state.json", published); return { ok: true }; }, validatedState,
  effects: () => { planned += 1; return { sourceEffects: [{ scope: "repository", path: "state.json", preimage: "forged" }] }; }, ...extra });
const validatedRefused = (change, plan = validatedPlan(), current = true) => { const tried = { ...validatedFrame, ...change }; port.install(current ? tried : null); try { return refusal(() => port.mintCompanion(tried, plan)).reason; } finally { port.install(null); } };
planned = 0;
out.validatedGuards = [validatedRefused({}, validatedPlan(), false), validatedRefused({ sub: "set-feature" }), validatedRefused({ validatingCompanion: false }), validatedRefused({ boundary: null }), validatedRefused({ sourceDefaults: false }),
  validatedRefused({}, validatedPlan({ dir: repository.commonDir })), validatedRefused({ approvalContextHandle: Object.freeze({}) })];
out.plannedBeforeValidatedGuards = planned;
port.install(validatedFrame);
const validatedHandle = port.mintCompanion(validatedFrame, validatedPlan());
const ranBefore = fixture.ran.length;
const validatedResult = core.executeStateAuthorityCompanionWrite(validatedHandle);
out.validated = { context: core.getOwnedStateAuthorityCompanionContextHandle(validatedHandle) === context, result: validatedResult, ran: fixture.ran.slice(ranBefore).map((entry) => entry[0]),
  synced: fixture.ran.at(-1)[1] === primaryRoot && fixture.ran.at(-1)[2] === validatedState, projection: typeof validatedFrame.completedCompanionProjection === "string" && validatedFrame.completedCompanionProjection.length === 64,
  postimage: core.observeStateAuthorityCompanionWriteTerminal(validatedHandle).effects[0].postimage.sha256 === sha(published) };
port.install(null);
// The State write through the opened port (slice 5, control slice C5), against the copied owner core. The State path, the State file
// reader, the candidate reader, the waiver, the requester bridge and the registry are the fixture's stand-ins; files, images and digests are real.
const { chmodSync, mkdirSync } = await import("node:fs");
const stateBytes = (value) => Buffer.from(JSON.stringify(value) + "\\n");
const expected = { schema: "fixture", n: 1 };
const nextState = { schema: "fixture", n: 2 };
writeFileSync(stateFile, stateBytes(expected));
const writeFrame = (extra = {}) => ({ repository, boundary: held, cataloguePresent: true, sub: "set-feature", entry: "state.set-feature", sourceDefaults: true, executingWrite: null, ...extra });
const writeRefused = (tried, { entry = tried.entry, current = true, dir = primaryRoot, expectedState = expected } = {}) => {
  port.install(current ? tried : null);
  try { const refused = refusal(() => port.mintWrite(tried, entry, dir, nextState, expectedState, {})); return [refused.code, refused.reason]; } finally { port.install(null); }
};
out.writeGuards = [writeRefused(writeFrame(), { current: false }), writeRefused(writeFrame({ boundary: null })), writeRefused(writeFrame({ cataloguePresent: false })), writeRefused(writeFrame({ sourceDefaults: false })),
  writeRefused(writeFrame(), { dir: repository.commonDir }), writeRefused(writeFrame({ sub: "approve-plan", entry: "state.approve-plan" })), writeRefused(writeFrame(), { entry: "state.revoke-plan" }),
  writeRefused(writeFrame({ push: { effect: "challenge" } }), { entry: "state.approve-push.challenge" }), writeRefused(writeFrame({ sub: "approve-push", push: { effect: "challenge" } }), { entry: "state.approve-push.confirmation" })];
out.writeStale = writeRefused(writeFrame(), { expectedState: { schema: "fixture", n: 0 } });
const frame5 = writeFrame();
port.install(frame5);
const writeOptions = { marker: true };
const writeHandle = port.mintWrite(frame5, "state.set-feature", primaryRoot, nextState, expected, writeOptions);
const seenWrite = core.observeStateAuthorityWrite(writeHandle);
out.writeMinted = { handle: Object.isFrozen(writeHandle) && Reflect.ownKeys(writeHandle).length === 0, owned: core.isOwnedStateAuthorityWriteHandle(writeHandle, { repository }), frozen: Object.isFrozen(seenWrite),
  keys: Object.keys(seenWrite).sort().join(), entry: seenWrite.entry, preimage: seenWrite.preimage.sha256 === sha(readFileSync(stateFile)), producers: seenWrite.affectedProducerIds, frameKeys: Object.keys(frame5).sort().join() };
out.writeForged = [{ ...writeHandle }, structuredClone(writeHandle), Object.freeze({})].map((forged) => [core.isOwnedStateAuthorityWriteHandle(forged, { repository }), refusal(() => core.observeStateAuthorityWrite(forged)).reason]);
const writeHonoured = () => [core.isOwnedStateAuthorityWriteHandle(writeHandle, { repository }), refusal(() => core.observeStateAuthorityWrite(writeHandle)).reason ?? "owned"];
out.writeHonoured = { now: writeHonoured() };
port.install(null); out.writeHonoured.notCurrent = writeHonoured(); port.install(frame5);
frame5.boundary = null; out.writeHonoured.noBoundary = writeHonoured(); frame5.boundary = held;
out.writeHonoured.otherRepository = core.isOwnedStateAuthorityWriteHandle(writeHandle, { repository: { primaryRoot, commonDir: join(primaryRoot, "elsewhere") } });
writeFileSync(stateFile, stateBytes({ schema: "fixture", n: 9 })); out.writeHonoured.preimageChanged = writeHonoured(); writeFileSync(stateFile, stateBytes(expected));
out.writeHonoured.again = writeHonoured();
const written = stateBytes(nextState);
globalThis.seamFixture.write = (dir, state, expectedState, options) => {
  const record = port.current().executingWrite;
  out.writeInside = { args: dir === primaryRoot && state === nextState && expectedState === expected && options === writeOptions, executing: record !== null && record.frame === frame5 && record.entry === "state.set-feature" && record.sealedBytes === null,
    reentered: refusal(() => core.executeStateAuthorityWrite(writeHandle)).reason };
  writeFileSync(stateFile, written);
  record.sealedBytes = written;
  return { ok: true, committed: true };
};
const ranBeforeWrite = fixture.ran.length;
const writeResult = core.executeStateAuthorityWrite(writeHandle);
const writeTerminal = core.observeStateAuthorityWriteTerminal(writeHandle);
out.writeExecuted = { result: writeResult, ran: fixture.ran.slice(ranBeforeWrite).map((entry) => entry[0]), notExecuting: frame5.executingWrite === null, frozen: Object.isFrozen(writeTerminal), same: writeTerminal.result === writeResult,
  entry: writeTerminal.entry, postimage: writeTerminal.postimage.sha256 === sha(written), preimage: writeTerminal.preimage.sha256 === seenWrite.preimage.sha256, again: refusal(() => core.executeStateAuthorityWrite(writeHandle)).reason };
writeFileSync(stateFile, stateBytes({ schema: "fixture", n: 3 }));
out.writeExecuted.changed = refusal(() => core.observeStateAuthorityWriteTerminal(writeHandle)).reason;
const writeAttempt = (write) => {
  writeFileSync(stateFile, stateBytes(expected));
  const tried = writeFrame();
  port.install(tried);
  const minted = port.mintWrite(tried, "state.set-feature", primaryRoot, nextState, expected, {});
  globalThis.seamFixture.write = write;
  try { const attempted = refusal(() => core.executeStateAuthorityWrite(minted)); return attempted.reason ?? attempted.returned; } finally { port.install(null); }
};
out.writeUnsealed = writeAttempt(() => { writeFileSync(stateFile, written); return { ok: true, committed: true }; });
out.writeMismatch = writeAttempt(() => { writeFileSync(stateFile, written); port.current().executingWrite.sealedBytes = stateBytes({ other: 1 }); return { ok: true, committed: true }; });
out.writeRefusedClean = writeAttempt(() => ({ ok: false, committed: false, code: "FIXTURE-REFUSED" }));
const calibrationFrame = writeFrame({ cataloguePresent: false, sub: "set-phase", entry: "state.set-phase-with-calibration" });
writeFileSync(stateFile, stateBytes(expected));
port.install(calibrationFrame);
out.writeCalibration = core.isOwnedStateAuthorityWriteHandle(port.mintWrite(calibrationFrame, "state.set-phase-with-calibration", primaryRoot, nextState, expected, {}), { repository });
port.install(null);
// The push challenge through the opened port (slice 5): runPushSource drives the moved producer route to its armed challenge and, in a
// second run, to its terminal. The command source is the fixture facade's registered function. It writes as the facade's writer does
// for a push frame: it enters the boundary, mints through the port and runs the executor, which calls the registered State writer.
const catalogueDir = join(repository.commonDir, "agent-pipeline", "session-authority");
mkdirSync(catalogueDir, { recursive: true });
for (const folder of [join(repository.commonDir, "agent-pipeline"), catalogueDir]) chmodSync(folder, 0o700);
writeFileSync(join(catalogueDir, "catalogue.json"), "{}\\n");
chmodSync(join(catalogueDir, "catalogue.json"), 0o600);
const candidate = { commit: "a".repeat(40), tree: "b".repeat(40) };
const pushRepository = { ...repository, candidate };
const requesterHandle = Object.freeze({});
const requester = { sessionId: "s".repeat(32), descriptorSha256: "d".repeat(64), ownerNonceSha256: "e".repeat(64), assurance: "fixture-assurance" };
const pushArgv = ["approve-push", "--by", "PO", "--remote", "origin", "--destination", "refs/heads/main"];
const pending = { code: "PO-AB12", forCommit: candidate.commit, remote: "origin", destination: "refs/heads/main", expiresAt: "2099-01-01T00:00:00.000Z" };
const approval = { forCommit: candidate.commit, remote: "origin", destination: "refs/heads/main", criticalProof: null, criticalProofWaiver: { mode: "chat" } };
const memberRef = { path: ".git/fixture/member-1.json", sha256: "f".repeat(64) };
const pushSeen = { frames: [], registry: [], member: null, released: false };
Object.assign(globalThis.seamFixture, { repository: pushRepository, candidate: { ok: true, ...candidate }, waiver: { waived: true, code: null, waiver: { kind: "push", reason: "fixture", mode: "chat" } },
  requester: { status: "unbound" }, observed: { status: "bound", requester },
  registry: (name) => {
    pushSeen.registry.push(name);
    if (name === "reserveSessionAuthorityMember" || name === "recoverSessionAuthorityMember") return { memberHandle: Object.freeze({}), memberRef };
    if (name === "inspectSourceOwnedSessionAuthorityMember") return { memberId: "member-1", memberGeneration: 1 };
    if (name === "inspectSourceOwnedSessionAuthorityProducerRecord") return { record: { members: [{ memberRef }] } };
    if (name === "inspectSourceOwnedSessionAuthorityMemberRecord") return pushSeen.released ? { record: { ...pushSeen.member, phase: "released" }, memberRef, releaseRef: { path: ".git/fixture/release-1.json" }, releaseRecord: { terminal: "consumed" } } : { record: pushSeen.member, memberRef };
    throw new Error("the fixture registry has no " + name);
  } });
writeFileSync(stateFile, stateBytes(expected));
globalThis.seamFixture.source = (ranArgv, deps) => {
  const frame = port.current(), effect = frame.push.effect;
  pushSeen.frames.push([effect, frame.sub, frame.boundary === null, frame.cataloguePresent, frame.sourceDefaults, ranArgv.join(" ") === pushArgv.join(" "), Object.keys(deps).join() === "dir" && deps.dir === primaryRoot].join());
  const before = JSON.parse(readFileSync(stateFile, "utf8"));
  const after = effect === "challenge" ? { ...before, pendingPushChallenge: pending } : { schema: before.schema, n: before.n, pushApproval: { lastApproved: approval } };
  frame.boundary = held;
  try {
    const handle = port.mintWrite(frame, "state.approve-push." + effect, primaryRoot, after, before, {});
    pushSeen[effect] = [Object.keys(core.inspectOwnedStatePushWrite(handle, { repository: pushRepository })).sort().join(), refusal(() => core.inspectOwnedStatePushTerminal(handle, { repository: pushRepository })).reason ?? "terminal"];
    globalThis.seamFixture.write = (dir, state) => { const bytes = stateBytes(state); writeFileSync(stateFile, bytes); port.current().executingWrite.sealedBytes = bytes; return { ok: true, committed: true }; };
    core.executeStateAuthorityWrite(handle);
    if (effect === "confirmation") { pushSeen.terminalHandle = core.inspectOwnedStatePushTerminal(handle, { repository: pushRepository }); pushSeen.released = true; }
  } finally { frame.boundary = null; }
  return effect === "challenge" ? 1 : 0;
};
const pushUnbound = refusal(() => port.runPushSource(pushArgv, pushRepository));
globalThis.seamFixture.requester = { status: "bound", requesterHandle };
const pushPort = core.createStatePushChallengeAuthorityProducerPort({ repository: pushRepository });
const prepareRefused = (handle = requesterHandle) => { const refused = refusal(() => pushPort.prepareOperation({ requesterHandle: handle, entry: "approve-push", input: { argv: pushArgv } })); return [refused.code, refused.reason]; };
out.push = { unbound: [pushUnbound.code, pushUnbound.reason], port: [core.createStatePushChallengeAuthorityProducerPort({ repository: pushRepository }) === pushPort, core.isOwnedStatePushChallengeAuthorityProducerPort(pushPort, { repository: pushRepository }),
  core.isOwnedStatePushChallengeAuthorityProducerPort({ ...pushPort }, { repository: pushRepository }), Object.isFrozen(pushPort), Reflect.ownKeys(pushPort).length], otherRequester: prepareRefused(Object.freeze({})) };
globalThis.seamFixture.candidate = { ok: true, commit: "c".repeat(40), tree: candidate.tree };
out.push.candidateChanged = prepareRefused();
globalThis.seamFixture.candidate = { ok: true, ...candidate };
// Design 3.7: an instance of the owner core that no facade opened makes the port and answers its read methods; a run of the command
// source it cannot reach is refused by type before anything changes.
const unopened = await import(url.core + "?instance=unopened");
const unopenedPort = unopened.createStatePushChallengeAuthorityProducerPort({ repository: pushRepository });
const unopenedOperation = unopenedPort.prepareOperation({ requesterHandle, entry: "approve-push", input: { argv: pushArgv } }).operationHandle;
const unopenedRun = () => refusal(() => unopenedPort.executeOperation({ operationHandle: unopenedOperation, memberHandle: Object.freeze({}), expectedMemberRef: memberRef }));
out.push.unopened = { another: unopenedPort !== pushPort, baseline: unopenedPort.readBaseline().memberships.length, assurance: unopenedPort.readAssurance(), phase: unopenedPort.observeOperation(unopenedOperation).phase, first: unopenedRun(), second: unopenedRun(),
  after: unopenedPort.observeOperation(unopenedOperation).phase, registry: pushSeen.registry.length, cell: port.current() };
const ranBeforePush = fixture.ran.length;
out.push.challenge = port.runPushSource(pushArgv, pushRepository);
const armed = pushPort.readBaseline().legacyOperations;
pushSeen.member = { memberId: "member-1", memberGeneration: 1, ...pushPort.observeOperation(armed[0]) };
out.push.armed = [armed.length, pushSeen.member.phase, pushSeen.member.association.state, port.current(), prepareRefused(), refusal(() => pushPort.executeOperation({ operationHandle: armed[0], memberHandle: Object.freeze({}), expectedMemberRef: memberRef })).reason];
out.push.confirmation = port.runPushSource(pushArgv, pushRepository);
out.push.terminal = [pushPort.observeTerminal(pushSeen.terminalHandle).terminal, refusal(() => pushPort.observeTerminal(Object.freeze({}))).reason, port.current(), JSON.parse(readFileSync(stateFile, "utf8")).pushApproval.lastApproved.forCommit === candidate.commit];
out.push.seen = { frames: pushSeen.frames, challenge: pushSeen.challenge, confirmation: pushSeen.confirmation, ran: fixture.ran.slice(ranBeforePush).map((entry) => entry[0]), registry: [...new Set(pushSeen.registry)].sort() };
report(out);`, urls);
  assert.equal(result.invalid.length, 6);
  for (const refused of result.invalid) assertOwnerRefusal(refused, OWNER_REFUSAL.invalid, "a claim of the wrong shape (the shape is checked before the caller)");
  assert.equal(new Set(result.invalid.map((refused) => refused.reason)).size, 1, "one fixed reason per code");
  assertOwnerRefusal(result.before, OWNER_REFUSAL.unregistered, "the sanctioned run before any claim");
  assertOwnerRefusal(result.twin, OWNER_REFUSAL.foreign, "a second facade instance under a query spelling");
  assertOwnerRefusal(result.foreign, OWNER_REFUSAL.foreign, "a claim from the test module");
  assertOwnerRefusal(result.foreignWithoutFrames, OWNER_REFUSAL.foreign, "a claim from the test module after it set Error.stackTraceLimit to 0");
  assert.equal(result.customKept, true, "a caller's own Error.prepareStackTrace and Error.stackTraceLimit are restored after a refused and after a successful claim");
  assertOwnerRefusal(result.foreignWithoutFormatter, OWNER_REFUSAL.foreign, "a claim from the test module while Error.prepareStackTrace is absent");
  assert.equal(result.absentKept, true, "an absent Error.prepareStackTrace is absent again, and the limit is the caller's, after a refused and after a successful claim");
  assert.equal(result.asFoundKept, true, "the case put the runtime's own formatter back before it compares the states below");
  assert.equal(result.sameKey, true, "the same claim twice returns the same key object");
  assert.deepEqual(result.keys, [true, false, false, false], "only the returned object is the owner key");
  assertOwnerRefusal(result.conflict, OWNER_REFUSAL.conflict, "a claim with another function from the facade's own address");
  assertOwnerRefusal(result.bound, OWNER_REFUSAL.conflict, "a bound claim that facade code is made to call passes the call-site check and is refused as a conflict");
  assert.deepEqual(result.registered, ["first", "x"], "the first function stays registered");
  assertOwnerRefusal(result.blind, OWNER_REFUSAL.foreign, "with Error.captureStackTrace replaced by a function that records nothing, even the facade's claim is refused");
  assert.deepEqual(result.state, result.state.map(() => result.state[0]), "the two Error properties are as they were after the invalid, the foreign and the successful path");
  // The owner port: opened by the claimed key with the two callbacks, set once, one frozen object, the closed method list, and no method hands out the cell's map.
  assert.equal(result.openForeign.length, 7);
  for (const refused of result.openForeign) assertOwnerRefusal(refused, OWNER_REFUSAL.foreign, "an open of the owner port from the facade's own address with a value that is not the owner key");
  assert.equal(result.openInvalid.length, 9);
  for (const refused of result.openInvalid) assertOwnerRefusal(refused, OWNER_REFUSAL.invalid, "an open with the owner key whose second argument is not a plain object of exactly the three functions (the shape is checked first): a fourth function, a parser among them, is refused");
  assert.deepEqual(result.port, { same: true, frozen: true, plain: true, methods: [...OWNER_PORT_METHODS], kinds: OWNER_PORT_METHODS.map(() => "function") },
    "the same key with the same three functions opens the same frozen port again (the refused opens before it registered nothing), and the port has exactly the nine methods");
  assert.equal(result.openConflict.length, 4);
  for (const refused of result.openConflict) assertOwnerRefusal(refused, OWNER_REFUSAL.conflict, "an open with the owner key and another function in either place");
  assert.equal(result.openKept, true, "after a refused conflict the first registration stands: the same two functions still open the same port");
  assert.deepEqual(result.cell, [null, true, null, null], "the cell is null until a frame is installed, holds the installed frame, and is null again after install(null)");
  assert.deepEqual(result.returns, [true, true, true], "install and the two witness methods return nothing: no cell, no frame, no witness map");
  // T9: a calibration witness is valid only for the executing calibration write of the current frame, with a held boundary.
  assert.deepEqual(result.witness, {
    valid: { rootDir: "fixture-root", statePreSha256: "a".repeat(64), statePostSha256: "b".repeat(64), sourceBoundary: "the boundary of the frame" },
    unknown: null, otherEntry: null, noBoundary: null, notExecuting: null, notCurrent: null, again: true, dropped: null,
  }, "the inspector answers a frozen fact for the bound witness under its three conditions and null otherwise, and a dropped witness is gone");
  // The companion write (slice 4, control slice C4). T5 and T13: the mint refuses an entry outside the adopted set, an injected route and a
  // missing or unrecognised owning context, and it does so before the planner runs: the order mint and planner had as one function.
  const unavailable = (reason) => ["SDC-AUTHORITY-UNAVAILABLE", reason];
  assert.deepEqual(result.mintGuards, [unavailable("companion-entry-effect-closure-not-adopted"), unavailable("companion-entry-effect-closure-not-adopted"),
    unavailable("companion-owning-lifecycle-context-required"), unavailable("companion-owning-lifecycle-context-required")], "the guards of the source mint");
  assert.equal(result.plannedBeforeGuards, 0, "no refused mint ran its planner: the guards stand before the planning");
  assert.deepEqual([result.duplicate.code, result.duplicate.reason, result.plannedByDuplicate], ["SDC-AUTHORITY-CAS", "companion-duplicate-source-effects", 1], "a planned effect list with a repeated effect mints nothing");
  // T2 and the planner question of C4: a planner hands over effects; a preimage or postimage it sets is replaced by what the mint reads from the disk.
  assert.match(String(result.minted.disk), /^[0-9a-f]{64}$/u);
  assert.deepEqual(result.minted, { handle: true, owned: true, context: true, record: true, argv: true, preimages: [result.minted.disk, null], postimages: [null, null], disk: result.minted.disk, frozen: true,
    producers: ["onboarding-continuity", "state-push-challenge"] }, "the minted handle is an empty frozen object, its record reaches the port holder alone, and each preimage is the mint's own read");
  const gone = [false, "companion-source-context-unavailable"];
  assert.deepEqual(result.forgedWhileCurrent, [gone, gone, gone], "a copy of a genuine handle is not owned, even while the genuine frame is current and holds its boundary");
  // T3 and T13: honoured only while its own frame is current and holds a boundary, the continuity owner still recognises the context, and for its own repository custody.
  assert.deepEqual(result.honoured, { now: [true, "owned"], notCurrent: gone, noBoundary: gone, contextGone: gone, otherRepository: false, again: [true, "owned"] });
  // T14: the seal records declared effects only, each once; the registered command source runs with the minted argv and the primary root.
  assert.deepEqual(result.sealOutside, [true, 0], "outside an executing companion write the seal records nothing");
  const unscoped = "companion-unscoped-or-repeated-publication";
  assert.deepEqual(result.inside, { argv: true, dir: true, executing: true, undeclared: unscoped, wrongScope: unscoped, sealed: true, repeated: unscoped, reentered: "companion-already-attempted" });
  assert.equal(result.executed, 0);
  assert.deepEqual(result.terminal, { result: 0, entry: "set-feature", postimages: [result.terminal.expected, null], expected: result.terminal.expected, frozen: true, notExecuting: true,
    again: "companion-already-attempted", changed: "companion-terminal-changed" }, "the terminal carries the sealed postimage, one write is attempted once, and a changed postimage is refused");
  assert.deepEqual(result.ran, ["runStateSource:dir"], "the executor ran the registered command source once, with dir alone added to the frame's dependencies");
  assert.deepEqual([result.unsealed, result.retained, result.refusedClean], ["companion-partial-or-unsealed-postimage", "companion-original-refusal-with-retained-effects", 1],
    "a postimage that was not sealed and a refusal that kept an effect are both refused; a refusal that changed nothing returns the original result");
  // The validated approve-plan mint: its one guard (the frame is current, approve-plan, validating, boundary held, no injected route, the primary root, the approval context), again before the planner.
  assert.deepEqual(result.validatedGuards, Array.from({ length: 7 }, () => "companion-validated-approval-context"));
  assert.equal(result.plannedBeforeValidatedGuards, 0, "no refused validated mint ran its planner");
  assert.deepEqual(result.validated, { context: true, result: { ok: true }, ran: ["syncNextActionDocs"], synced: true, projection: true, postimage: true },
    "the validated write runs its own publication, never the command source, and then the registered projection with the validated State");
  // The State write (slice 5, control slice C5). T1: the mint refuses a frame that is not current, holds no boundary, has no catalogue (the
  // calibration entry alone is exempt), comes from an injected route, names another root, a verb outside the fixed table or another
  // entry than its own, and a push frame of another verb or of the other effect; then it compares the State on disk with the expected State.
  assert.deepEqual(result.writeGuards, Array.from({ length: 9 }, () => unavailable("state-source-entry-unavailable")), "the guards of the write mint");
  assert.deepEqual(result.writeStale, ["SDC-AUTHORITY-CAS", "state-source-preimage-stale"], "a State on disk that is not the expected State mints nothing");
  assert.deepEqual(result.writeMinted, { handle: true, owned: true, frozen: true, keys: "affectedProducerIds,entry,preimage,repositorySha256,selectedPathSha256", entry: "state.set-feature", preimage: true,
    producers: ["onboarding-continuity", "state-push-challenge"], frameKeys: "boundary,cataloguePresent,entry,executingWrite,repository,sourceDefaults,sub" },
    "the minted handle is an empty frozen object, the observation names digests and images only, and the mint hangs nothing on the frame");
  const noWrite = [false, "state-write-handle-unavailable"];
  assert.deepEqual(result.writeForged, [noWrite, noWrite, noWrite], "a copy of a genuine write handle is not owned while the genuine frame is current");
  // T3 and T7: honoured only while its own frame is current and holds a boundary, for its own repository custody, and re-proved against the disk.
  assert.deepEqual(result.writeHonoured, { now: [true, "owned"], notCurrent: noWrite, noBoundary: [true, "state-write-handle-unavailable"], otherRepository: false, preimageChanged: [true, "state-write-preimage-changed"], again: [true, "owned"] });
  // T6 and the executor question of C5: one attempt, through the registered State writer alone, with the minted arguments; the postimage is the sealed bytes.
  assert.deepEqual(result.writeInside, { args: true, executing: true, reentered: "state-write-already-attempted" });
  assert.deepEqual(result.writeExecuted, { result: { ok: true, committed: true }, ran: ["writeState"], notExecuting: true, frozen: true, same: true, entry: "state.set-feature", postimage: true, preimage: true,
    again: "state-write-already-attempted", changed: "state-write-terminal-changed" }, "the executor ran the registered State writer once and nothing else; the terminal carries the sealed postimage");
  assert.deepEqual([result.writeUnsealed, result.writeMismatch, result.writeRefusedClean, result.writeCalibration], ["state-write-no-valid-terminal", "state-write-sealed-postimage-mismatch", { ok: false, committed: false, code: "FIXTURE-REFUSED" }, true],
    "a write that sealed nothing and a postimage that is not the sealed bytes are refused; a refusal that committed nothing seals the preimage and returns the writer's result; the calibration entry mints without a catalogue");
  // The push challenge (slice 5). T10 to T12 and T15: one port per repository custody; the command source runs in a frame without a boundary, with
  // dir alone; the write is minted for the effect of that frame; the State has to show the challenge, then the approval; the cell is put back.
  assert.deepEqual(result.push.unbound, unavailable("state-push-source-requester"), "the push source asks for the requester first");
  assert.deepEqual(result.push.port, [true, true, false, true, 15], "one frozen port of fifteen methods per repository custody; a copy is not owned");
  assert.deepEqual([result.push.otherRequester, result.push.candidateChanged], [unavailable("state-push-requester-context"), ["SDC-AUTHORITY-CAS", "state-push-candidate-changed"]],
    "an operation is prepared for the bound requester alone and for the candidate the route reads itself: another commit is refused");
  assertOwnerRefusal(result.push.unopened.first, OWNER_REFUSAL.unregistered, "the push run of an owner core instance that no facade opened");
  assert.deepEqual({ ...result.push.unopened, first: null }, { another: true, baseline: 1, assurance: "fixture-assurance", phase: "reserved", first: null, second: result.push.unopened.first, after: "reserved", registry: 0, cell: null },
    "without a registered command source the port is made and its read methods answer; the run is refused before the registry is entered, the operation stays reserved and is refused the same way again, and the cell is untouched");
  assert.equal(result.push.challenge, 1, "the first run arms the challenge and returns 1");
  assert.deepEqual(result.push.armed, [1, "armed", "bound", null, ["SDC-AUTHORITY-HELD", "state-push-existing-challenge"], "state-push-already-attempted"],
    "one armed operation bound to the requester; the cell is put back; a second challenge and a second run of the same operation are refused");
  assert.equal(result.push.confirmation, 0, "the second run recovers the armed member, confirms and returns 0");
  assert.deepEqual(result.push.terminal, ["consumed", "state-push-unowned-terminal", null, true], "the terminal is observed by its own handle only, the cell is put back, and the State shows the approval for the candidate");
  const pushWrite = ["effect,expectedMemberRef,memberHandle,operationHandle,producerPort", "state-push-terminal-unavailable"];
  assert.deepEqual(result.push.seen, { frames: ["challenge,approve-push,true,true,true,true,true", "confirmation,approve-push,true,true,true,true,true"], challenge: pushWrite, confirmation: pushWrite,
    ran: ["runStateSource", "writeState", "runStateSource", "writeState"], registry: ["inspectSourceOwnedSessionAuthorityMember", "inspectSourceOwnedSessionAuthorityMemberRecord", "inspectSourceOwnedSessionAuthorityProducerRecord",
      "recoverSessionAuthorityMember", "reserveSessionAuthorityMember"] },
    "each run calls the registered command source once, in a push frame without a boundary and with dir alone; the write inside it is minted for that frame's effect and runs the registered State writer");
});

test("the state-authority owner claim has exactly one non-test call site, in the facade", () => {
  const naming = pluginSources().filter(([, text]) => text.includes("claimStateAuthorityOwner")).map(([file, text]) => [file, text.split("claimStateAuthorityOwner(").length - 1]);
  assert.deepEqual(naming, [["lib/pipeline-state-authority-owner-slot.mjs", 1], ["scripts/pipeline-state.mjs", 1]],
    "the slot declares the claim (its one `name(`), the facade calls it once, and no other non-test file of the plugin names it");
});

// Control slice C2 as source cases (design section 5): what a reader of the facade and of the owner core has to find, pinned as text.
test("the facade reaches the invocation cell and the calibration witness through the owner port alone, and installs a frame only where it assigned the cell before", () => {
  const facade = readFileSync(seamPath("facade"), "utf8");
  const core = readFileSync(seamPath("core"), "utf8");
  for (const cell of ["stateAuthorityInvocation", "validatedCalibrationSourceWitnesses"]) assert.equal(facade.includes(cell), false, `the facade no longer names ${cell}`);
  const opening = pluginSources().filter(([, text]) => text.includes("openStateAuthorityOwnerPort")).map(([file, text]) => [file, text.split("openStateAuthorityOwnerPort(").length - 1]);
  assert.deepEqual(opening, [["lib/pipeline-state-authority-core.mjs", 1], ["scripts/pipeline-state.mjs", 1]],
    "the owner core declares the open (its one `name(`), the facade calls it once, and no other non-test file of the plugin names it");
  // The accessor is declared once; every other mention calls one of the nine port methods at once, so the port is never kept, passed on or returned.
  const accessor = "stateAuthorityPort";
  const mentions = [...facade.matchAll(new RegExp(`(?<![\\w$])${accessor}(?![\\w$])`, "gu"))].length;
  const calls = Object.fromEntries(OWNER_PORT_METHODS.map((method) => [method, facade.split(`${accessor}().${method}(`).length - 1]));
  assert.equal(facade.split(`\nfunction ${accessor}() {\n`).length - 1, 1, "the facade declares the port accessor once, as an unexported function");
  assert.equal(mentions, 1 + Object.values(calls).reduce((sum, count) => sum + count, 0), `every mention of the accessor outside its declaration calls a port method at once: ${JSON.stringify(calls)}`);
  assert.ok(calls.current > 0, "the cell is read through current()");
  assert.deepEqual([calls.install, facade.split(`${accessor}().install(frame)`).length - 1, facade.split(`${accessor}().install(previous)`).length - 1, calls.bindCalibrationWitness, calls.dropCalibrationWitness], [4, 3, 1, 1, 1],
    "install stands at the four assignments of the dispatcher (its three frames and its one restore); the push run moved into the owner core in slice 5 and assigns the cell there by name; the two witness sites are the two witness methods");
  assert.deepEqual([calls.mintWrite, calls.runPushSource], [1, 1], "the State writer mints at its one site, and the dispatcher hands a waived push to the push source at its one site");
  assert.deepEqual([calls.mintCompanion, calls.ownedCompanion, calls.sealCompanion], [2, 1, 9], "the two planners mint, the afk-project adapter reads its own companion record, and the nine publication sites seal");
  for (const restore of facade.matchAll(new RegExp(`${accessor}\\(\\)\\.install\\(previous\\)`, "gu"))) {
    assert.match(facade.slice(facade.lastIndexOf("finally", restore.index), restore.index), /^finally \{[^{}]*$/u, "each restore of the previous frame stands directly in a finally block");
  }
  // The key: the claim record is named by its own statement and inside the accessor, and nowhere after it; neither name is published.
  const accessorEnd = facade.indexOf("\n}\n", facade.indexOf(`\nfunction ${accessor}() {\n`));
  assert.ok(accessorEnd > 0);
  assert.equal(facade.slice(accessorEnd).includes("stateAuthorityOwnerClaim"), false, "no statement after the accessor names the claim record that holds the owner key");
  assert.equal(/\bexport\b[^\n]*\b(?:stateAuthorityOwnerClaim|stateAuthorityPort)\b/u.test(facade), false, "neither the claim record nor the accessor is exported");
  // The owner core: the witness map is reached by one get, one set and one delete, the cell is handed out by current() alone, and nothing returns the map.
  assert.equal(core.split("validatedCalibrationSourceWitnesses").length - 1, 4, "the witness map is named by its declaration and by three uses");
  for (const use of [".get(", ".set(", ".delete("]) assert.equal(core.split(`validatedCalibrationSourceWitnesses${use}`).length - 1, 1, `one validatedCalibrationSourceWitnesses${use}`);
  assert.doesNotMatch(core, /return[^\n;]*validatedCalibrationSourceWitnesses/u, "no function of the owner core returns the witness map or the result of a call on it");
  assert.equal(core.split("return stateAuthorityInvocation").length - 1, 1, "the cell is returned by current() alone");
  assert.match(core, /current\(\) \{ return stateAuthorityInvocation; \}/u);
});

// ADR-0108 (candidate 33, trust-anchor slice 4): the companion write lives in the owner core. Control slice C4 (design section 5) as
// source cases: the brand map is written by the mint alone and read by the record reader and the handle predicate alone, the mint is
// reached through the owner port alone and reads every preimage itself, the facade keeps no copy of a moved name, and a prompt is
// still refused while a boundary is held. N6 drives the same code through an opened port.
const COMPANION_MOVED = Object.freeze(["stateCompanionBrands", "STATE_DIRECT_WITHOUT_OWNING_CONTEXT", "STATE_COMPANION_ENTRIES", "STATE_COMPANION_RESULT_SELECTED_ONLY", "STATE_COMPANION_SUPPORTED",
  "stateCompanionImage", "ownedStateCompanion", "isOwnedStateAuthorityCompanionWriteHandle", "getOwnedStateAuthorityCompanionContextHandle", "observeStateAuthorityCompanionWrite", "sealStateCompanion",
  "executeStateAuthorityCompanionWrite", "observeStateAuthorityCompanionWriteTerminal", "stateAuthorityFailure", "stateRepositoryDigest", "refuseWhileStateOperationInFlight", "stateCataloguePresent", "statePushEqual"]);
// Private to the owner core: no other file names the brand map, an entry set, the record reader, the seal, the registered functions or a guard function of the mint.
const COMPANION_PRIVATE = Object.freeze(["stateCompanionBrands", "STATE_DIRECT_WITHOUT_OWNING_CONTEXT", "STATE_COMPANION_ENTRIES", "STATE_COMPANION_RESULT_SELECTED_ONLY", "STATE_COMPANION_SUPPORTED",
  "ownedStateCompanion", "sealStateCompanion", "stateAuthorityOwnerCallbacks", "sourceCompanionContext", "validatedCompanionContext"]);
// The refusals of the moved companion code: each stands in the owner core once, and the facade throws none of them.
const COMPANION_CORE_REASONS = Object.freeze(["companion-entry-effect-closure-not-adopted", "companion-owning-lifecycle-context-required", "companion-validated-approval-context", "companion-duplicate-source-effects",
  "companion-source-context-unavailable", "companion-unscoped-or-repeated-publication", "companion-already-attempted", "companion-preimage-changed", "companion-terminal-changed", "companion-terminal-unavailable",
  "companion-partial-or-unsealed-postimage", "companion-original-refusal-with-retained-effects", "companion-effect-path", "companion-effect-unreadable", "companion-effect-unsafe", "companion-effect-size", "companion-effect-read-race"]);
const COMPANION_PLANNERS = Object.freeze(["prepareStateCompanion", "planStateCompanionEffects", "executeValidatedStateCompanion", "planValidatedStateCompanionEffects"]);
const COMPANION_PREIMAGE_READ = "({...effect,preimage:stateCompanionImage(frame.repository,effect).image,postimage:null})";

/** The companion source rule as one pure function over source text; an empty list is a pass. `others` is every other non-test plugin source. */
function companionCoreFindings({ core, facade, others }) {
  const findings = [];
  const uses = (text, name) => [...text.matchAll(new RegExp(`(?<![\\w$])${name}(?![\\w$])`, "gu"))];
  const enclosing = (text, index) => /^(?:export )?function ([A-Za-z]+)\(/u.exec([...text.slice(0, index).matchAll(/^(?:export )?function [A-Za-z]+\(/gmu)].pop()?.[0] ?? "")?.[1] ?? null;
  const declarations = (text, name) => [...text.matchAll(new RegExp(`^(?:export )?(?:function|const|let|var) ${name}\\b`, "gmu"))].length;
  for (const name of COMPANION_MOVED) {
    if (declarations(facade, name) > 0) findings.push(`the facade still declares ${name}`);
    if (declarations(core, name) !== 1) findings.push(`the owner core does not declare ${name} exactly once`);
  }
  for (const name of COMPANION_PRIVATE) {
    if (uses(facade, name).length > 0) findings.push(`the facade names ${name}`);
    if (new RegExp(`^export function ${name}\\b`, "mu").test(core)) findings.push(`the owner core publishes ${name}`);
    for (const [file, text] of others) if (uses(text, name).length > 0) findings.push(`${file} names ${name}`);
  }
  const map = "stateCompanionBrands";
  const reads = [...core.matchAll(/stateCompanionBrands\.get\(/gu)];
  const writes = [...core.matchAll(/stateCompanionBrands\.set\(/gu)];
  if (core.split(`\nconst ${map} = new WeakMap();\n`).length - 1 !== 1 || uses(core, map).length !== 1 + reads.length + writes.length) findings.push("the companion brand map is not named by exactly its declaration, its gets and its sets");
  if (writes.length === 0 || writes.some((site) => !/^mint[A-Za-z]*StateCompanion$/u.test(enclosing(core, site.index) ?? ""))) findings.push("the companion brand map is not written by the mint alone");
  if (reads.length === 0 || reads.some((site) => !["ownedStateCompanion", "isOwnedStateAuthorityCompanionWriteHandle"].includes(enclosing(core, site.index)))) findings.push("the companion brand map is not read by the record reader and the handle predicate alone");
  if (/return[^\n;]*stateCompanionBrands/u.test(core)) findings.push("a function of the owner core returns the companion brand map");
  // The mint: unexported, called by the owner port alone, and it reads each preimage itself after the planner's own fields.
  const mints = [...core.matchAll(/^(export )?function (mint[A-Za-z]*StateCompanion)\(/gmu)];
  if (mints.length === 0) findings.push("the owner core has no companion mint");
  for (const mint of mints) {
    const calls = uses(core, mint[2]).filter((site) => !core.slice(0, site.index).endsWith("function "));
    if (mint[1] || calls.length !== 1 || enclosing(core, calls[0].index) !== "openStateAuthorityOwnerPort") findings.push(`${mint[2]} is not an unexported function that the owner port alone calls`);
    if (!core.slice(mint.index, core.indexOf("\n}\n", mint.index)).includes(COMPANION_PREIMAGE_READ)) findings.push(`${mint[2]} does not read each preimage itself, after the planner's own fields`);
  }
  // The guards of the mint: two private functions that the mint alone calls, before it runs the planner.
  for (const guard of ["sourceCompanionContext", "validatedCompanionContext"]) {
    const calls = uses(core, guard).filter((site) => !core.slice(0, site.index).endsWith("function "));
    const mint = calls.length === 1 ? [...core.slice(0, calls[0].index).matchAll(/^function (mint[A-Za-z]*StateCompanion)\(/gmu)].pop() : null;
    if (!mint || enclosing(core, calls[0].index) !== mint[1] || core.indexOf("plan.effects()", mint.index) < calls[0].index) findings.push(`${guard} is not called by the mint alone, before its planner`);
  }
  // The registered functions: named by the open, which registers and compares them, and by the two executors and the push run, which call them; returned by nothing.
  const cell = "stateAuthorityOwnerCallbacks";
  const holders = uses(core, cell).filter((site) => !core.slice(0, site.index).endsWith("let ")).map((site) => enclosing(core, site.index));
  if (holders.length === 0 || holders.some((name) => !["openStateAuthorityOwnerPort", "executeStateAuthorityCompanionWrite", "executeStateAuthorityWrite", "statePushRun"].includes(name)) || new RegExp(`return[^\\n;]*${cell}`, "u").test(core)) {
    findings.push("the registered functions are named outside the open and the executor, or handed out");
  }
  // The planners stay in the facade, hand over an effect list alone, and run as a function the mint calls after its guards.
  for (const planner of COMPANION_PLANNERS) {
    const start = facade.indexOf(`\nfunction ${planner}(`);
    if (start < 0) findings.push(`the facade has no ${planner}`);
    else if (/preimage|postimage|stateCompanionImage/u.test(facade.slice(start, facade.indexOf("\n}\n", start)))) findings.push(`${planner} names an image: a planner hands over an effect list only`);
  }
  if (facade.split("stateAuthorityPort().mintCompanion(frame,{").length - 1 !== 2 || facade.split(",effects:()=>plan").length - 1 !== 2) findings.push("a mint does not receive its planner as a function to run after the guards");
  for (const reason of COMPANION_CORE_REASONS) {
    if (core.split(`"${reason}"`).length - 1 !== 1) findings.push(`the owner core does not refuse with ${reason} in exactly one place`);
    if (new RegExp(`stateAuthorityFailure\\([^)\\n]*"${reason}"\\)`, "u").test(facade)) findings.push(`the facade still refuses with ${reason}`);
  }
  // T15: the prompt of the deferred approve-plan route is refused while a boundary is held, and that frame is built without one.
  if (!facade.includes('if(frame.boundary || frame.sub !== "approve-plan") stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE","companion-prompt-held-common-lock");')) findings.push("the facade no longer refuses a prompt while a boundary is held");
  if (!/const frame=\{repository,boundary:null,[^\n]*deferredCompanion:true,/u.test(facade)) findings.push("the deferred approve-plan frame is no longer built without a boundary");
  return findings;
}

test("the companion write stands in the owner core: the brand map is written by the mint alone, the mint is reached through the owner port alone and reads every preimage itself, and the facade keeps no copy", () => {
  const core = readFileSync(seamPath("core"), "utf8");
  const facade = readFileSync(seamPath("facade"), "utf8");
  const others = pluginSources().filter(([file]) => file !== SEAM_FILES.core && file !== SEAM_FILES.facade);
  assert.deepEqual(companionCoreFindings({ core, facade, others }), []);
  const fails = (mutated, pattern, label) => assert.ok(companionCoreFindings({ core, facade, others, ...mutated }).some((finding) => pattern.test(finding)), label);
  fails({ facade: `${facade}\nconst stateCompanionBrands = new WeakMap();\n` }, /the facade still declares stateCompanionBrands/u, "the facade keeps a copy of the companion brand map");
  fails({ facade: `${facade}\nfunction sealStateCompanion(scope,path,bytes) {}\n` }, /the facade still declares sealStateCompanion/u, "the facade keeps a second seal");
  fails({ facade: `${facade}\nfunction keep() { stateAuthorityFailure("SDC-AUTHORITY-CAS","companion-duplicate-source-effects"); }\n` }, /the facade still refuses with companion-duplicate-source-effects/u, "the facade keeps a guard of the mint");
  fails({ core: `${core}\nexport function companionBrands() { return stateCompanionBrands; }\n` }, /returns the companion brand map|exactly its declaration/u, "the owner core hands the brand map out");
  fails({ core: `${core}\nexport function forge(handle, data) { stateCompanionBrands.set(handle, data); }\n` }, /not written by the mint alone/u, "a second writer of the brand map appears");
  fails({ core: core.replace(/^function (mint[A-Za-z]*StateCompanion)\(/mu, "export function $1(") }, /is not an unexported function that the owner port alone calls/u, "the owner core publishes a mint");
  fails({ core: core.replace(COMPANION_PREIMAGE_READ, "({preimage:null,postimage:null,...effect})") }, /does not read each preimage itself/u, "the mint lets a planned effect carry its own image");
  fails({ core: `${core}\nexport function registered() { return stateAuthorityOwnerCallbacks; }\n` }, /named outside the open and the executor, or handed out/u, "the owner core hands the registered functions out");
  fails({ core: core.replace('  const contextHandle = "publishValidated" in plan ?', '  const early = plan.effects();\n  const contextHandle = "publishValidated" in plan ?') }, /is not called by the mint alone, before its planner/u, "the mint runs its planner before a guard");
  fails({ core: `${core}\nexport function admit(frame) { return sourceCompanionContext(frame); }\n` }, /sourceCompanionContext is not called by the mint alone/u, "a second caller of a guard function appears");
  fails({ facade: facade.replace("\nfunction planStateCompanionEffects(frame, argv) {\n", "\nfunction planStateCompanionEffects(frame, argv) {\n  const preimage = null;\n") }, /planStateCompanionEffects names an image/u, "a planner starts to handle an image");
  fails({ facade: facade.replace(",effects:()=>planStateCompanionEffects(frame,argv)", ",effects:planStateCompanionEffects(frame,argv)") }, /does not receive its planner as a function/u, "a planner runs before the guards of the mint");
  fails({ facade: facade.replace('if(frame.boundary || frame.sub !== "approve-plan") stateAuthorityFailure(', 'if(frame.sub !== "approve-plan") stateAuthorityFailure(') }, /no longer refuses a prompt while a boundary is held/u, "the prompt guard loses its boundary condition");
  fails({ others: [...others, ["lib/forged.mjs", "import { ownedStateCompanion } from './pipeline-state-authority-core.mjs';"]] }, /lib\/forged\.mjs names ownedStateCompanion/u, "another file reaches for the record reader");
});

// ADR-0108 (candidate 33, trust-anchor slice 5): the State write and the push challenge live in the owner core, and the owner port is
// closed at nine methods. Control slice C5 (design section 5) as source cases: the guards of the write mint stand as the facade had
// them, the executor calls the registered State writer and nothing else of the facade, the push run calls the registered command
// source, no parser and no reader is a registered function, the cell has its two assigners, and no file but the owner core names a
// moved private name. N6 drives the same code through an opened port.
const WRITE_PUSH_MOVED = Object.freeze(["STATE_AUTHORITY_ENTRIES", "stateAuthorityWriteBrands", "stateAuthorityImage", "prepareStateAuthorityWrite", "ownedStateAuthorityWrite", "isOwnedStateAuthorityWriteHandle",
  "observeStateAuthorityWrite", "executeStateAuthorityWrite", "observeStateAuthorityWriteTerminal", "statePushPorts", "statePushPortBrands", "statePushOperations", "statePushExecutions", "statePushTerminals",
  "statePushWitnesses", "STATE_PUSH_NAMESPACE", "statePushOpaque", "statePushOwnedPort", "statePushFact", "statePushMembership", "statePushPending", "statePushBinding", "statePushOperation", "statePushObservation",
  "statePushLegacy", "statePushValidateInput", "createStatePushChallengeAuthorityProducerPort", "isOwnedStatePushChallengeAuthorityProducerPort", "statePushRun", "inspectOwnedStatePushWrite",
  "inspectOwnedStatePushTerminal", "statePushPrepareWitness", "statePushVerifyWitness", "statePushAfterWrite", "runStatePushSource"]);
// Private to the owner core: the facade names none of them and no other file does. (statePushAfterWrite is private as well; a comment of the facade's approve-push verb still names it.)
const WRITE_PUSH_PRIVATE = Object.freeze(WRITE_PUSH_MOVED.filter((name) => !OWNER_CORE_FACADE_REEXPORTS.includes(name) && name !== "statePushAfterWrite"));
const WRITE_PUSH_REGISTRIES = Object.freeze(["stateAuthorityWriteBrands", "statePushPorts", "statePushPortBrands", "statePushOperations", "statePushExecutions", "statePushTerminals", "statePushWitnesses"]);
const PURE_STATE_FUNCTIONS = Object.freeze(["canonicalJson", "isBlank", "parseExactFlags"]);
// Refusals of the moved write and push code that the cases of this suite and of the push-anchor suite name: each stands in the owner core, and the facade throws none of them.
const WRITE_PUSH_CORE_REASONS = Object.freeze(["selected-state-physical-image-changed", "selected-state-invalid-json", "selected-state-invalid-object", "state-source-entry-unavailable", "state-source-preimage-stale",
  "state-write-handle-unavailable", "state-write-preimage-changed", "state-write-already-attempted", "state-write-no-valid-terminal", "state-write-sealed-postimage-mismatch", "state-write-terminal-unavailable",
  "state-write-terminal-changed", "state-push-owner-unavailable", "state-push-unowned-operation", "state-push-unowned-terminal", "state-push-input", "state-push-grammar", "state-push-pending-route-not-selected",
  "state-push-candidate-changed", "state-push-existing-challenge", "state-push-requester-context", "state-push-already-attempted", "state-push-challenge-not-armed", "state-push-confirmation-not-terminal",
  "state-push-release-not-read-back", "state-push-challenge-postimage", "state-push-confirmation-postimage", "state-push-source-requester", "state-push-witness-unowned", "state-push-write-witness-unowned"]);
// The guards of the write mint and its comparison with the State on disk, as the facade had them (design T1); the cell is read by name.
const WRITE_MINT_GUARD = [
  "  if (frame !== stateAuthorityInvocation || !frame.boundary",
  '    || (!frame.cataloguePresent && entry !== "state.set-phase-with-calibration")',
  "    || !frame.sourceDefaults || resolve(dir) !== frame.repository.primaryRoot",
  '    || (frame.push ? frame.sub !== "approve-push" || entry !== `state.approve-push.${frame.push.effect}`',
  "      : !STATE_AUTHORITY_ENTRIES.has(frame.sub) || entry !== frame.entry)) {",
  '    stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE", "state-source-entry-unavailable");',
  "  }",
  "  const before = stateAuthorityImage(frame.repository);",
  "  if (JSON.stringify(before.value) !== JSON.stringify(expectedState)) {",
  '    stateAuthorityFailure("SDC-AUTHORITY-CAS", "state-source-preimage-stale");',
  "  }",
].join("\n");

/** The write and push source rule as one pure function over source text; an empty list is a pass. `others` is every other non-test plugin source. */
function writeAndPushCoreFindings({ core, stateCore, facade, observers, others }) {
  const findings = [];
  const uses = (text, name) => [...text.matchAll(new RegExp(`(?<![\\w$])${name}(?![\\w$])`, "gu"))];
  const enclosing = (text, index) => /^(?:export )?function ([A-Za-z]+)\(/u.exec([...text.slice(0, index).matchAll(/^(?:export )?function [A-Za-z]+\(/gmu)].pop()?.[0] ?? "")?.[1] ?? null;
  const declarations = (text, name) => [...text.matchAll(new RegExp(`^(?:export )?(?:function|const|let|var) ${name}\\b`, "gmu"))].length;
  const body = (text, name) => { const start = text.search(new RegExp(`^(?:export )?function ${name}\\(`, "mu")); return start < 0 ? "" : text.slice(start, text.indexOf("\n}\n", start)); };
  for (const name of WRITE_PUSH_MOVED) {
    if (declarations(facade, name) > 0) findings.push(`the facade still declares ${name}`);
    if (declarations(core, name) !== 1) findings.push(`the owner core does not declare ${name} exactly once`);
  }
  for (const name of WRITE_PUSH_PRIVATE) {
    if (uses(facade, name).length > 0) findings.push(`the facade names ${name}`);
    if (new RegExp(`^export (?:function|const|let|var) ${name}\\b`, "mu").test(core)) findings.push(`the owner core publishes ${name}`);
    for (const [file, text] of others) if (uses(text, name).length > 0) findings.push(`${file} names ${name}`);
  }
  // The write mint: its guards as the facade had them, the one writer of the brand map, reached through the owner port alone.
  if (!body(core, "prepareStateAuthorityWrite").includes(WRITE_MINT_GUARD)) findings.push("the write mint does not carry the guards and the preimage comparison the facade had");
  const writes = [...core.matchAll(/stateAuthorityWriteBrands\.set\(/gu)];
  if (writes.length !== 1 || enclosing(core, writes[0].index) !== "prepareStateAuthorityWrite") findings.push("the write brand map is not written by the mint alone");
  const readers = [...core.matchAll(/stateAuthorityWriteBrands\.get\(/gu)].map((site) => enclosing(core, site.index)).sort();
  if (JSON.stringify(readers) !== JSON.stringify(["isOwnedStateAuthorityWriteHandle", "ownedStateAuthorityWrite", "statePushVerifyWitness"])) findings.push(`the write brand map is read by ${JSON.stringify(readers)}, not by the record reader, the handle predicate and the push witness alone`);
  for (const [mint, method] of [["prepareStateAuthorityWrite", "mintWrite"], ["runStatePushSource", "runPushSource"]]) {
    const calls = uses(core, mint).filter((site) => !core.slice(0, site.index).endsWith("function "));
    if (calls.length !== 1 || enclosing(core, calls[0].index) !== "openStateAuthorityOwnerPort" || !new RegExp(`^ {6}${method}\\([^)]*\\) \\{ return ${mint}\\(`, "mu").test(core)) findings.push(`${mint} is not called by the port method ${method} alone`);
  }
  // The registries: each declared once as a private map, none handed out by a return statement. A read of one entry is no hand-out, and
  // neither is the handle that the private minter statePushOpaque answers for the registry it is given.
  for (const map of WRITE_PUSH_REGISTRIES) {
    if (core.split(new RegExp(`^const ${map} = new (?:Weak)?Map\\(\\);$`, "mu")).length - 1 !== 1) findings.push(`${map} is not declared once as a private map of the owner core`);
    if (new RegExp(`return[^\\n;]*(?<![\\w$])(?<!statePushOpaque\\()${map}(?![\\w$])(?!\\.(?:get|has)\\()`, "u").test(core)) findings.push(`a function of the owner core returns ${map}`);
  }
  // The executor calls the registered State writer and no other function of the facade; the push run calls the registered command source.
  const executor = body(core, "executeStateAuthorityWrite");
  if (executor.split("stateAuthorityOwnerCallbacks").length - 1 !== 1 || !executor.includes("try { result = stateAuthorityOwnerCallbacks.writeState(data.dir,data.state,data.expectedState,data.options); }")
    || /runStateSource|syncNextActionDocs/u.test(executor)) findings.push("the write executor does not call the registered State writer alone, once, with the minted arguments");
  const pushRun = body(core, "statePushRun");
  if (!pushRun.includes("result=stateAuthorityOwnerCallbacks.runStateSource(operation.argv,{dir:data.repository.primaryRoot});") || /writeState|syncNextActionDocs/u.test(pushRun)) findings.push("the push run does not call the registered command source with the argv of the operation and dir alone");
  // T4: besides its declaration the cell is assigned by install and by the push run, which puts the previous frame back in a finally block.
  const assigners = [...core.matchAll(/(?<!let )(?<![\w$])stateAuthorityInvocation\s*=(?!=)/gu)].map((site) => enclosing(core, site.index)).sort();
  if (JSON.stringify(assigners) !== JSON.stringify(["openStateAuthorityOwnerPort", "statePushRun", "statePushRun"])) findings.push(`the cell is assigned in ${JSON.stringify(assigners)}, not by install and by the push run alone`);
  if (!pushRun.includes("previous=stateAuthorityInvocation;") || !pushRun.includes("finally { stateAuthorityInvocation=previous; }")) findings.push("the push run no longer puts the previous frame back in a finally block");
  // No parser and no reader is a registered function: the open takes exactly the command source, the advisory projection and the State writer.
  if (facade.split("openStateAuthorityOwnerPort(stateAuthorityOwnerClaim.key, { runStateSource, syncNextActionDocs, writeState })").length - 1 !== 1) findings.push("the facade does not open the owner port with exactly its command source, its advisory projection and its State writer");
  for (const name of PURE_STATE_FUNCTIONS) {
    if (declarations(facade, name) > 0) findings.push(`the facade still declares ${name}`);
    if (!new RegExp(`^export function ${name}\\(`, "mu").test(stateCore)) findings.push(`lib/pipeline-state-core.mjs does not publish ${name} as a function declaration`);
    if (uses(body(core, "ownerCallbacksOf") + body(core, "openStateAuthorityOwnerPort"), name).length > 0) findings.push(`${name} is named where the functions of the facade are registered`);
  }
  for (const [label, text, specifier] of [["facade", facade, "../lib/pipeline-state-core.mjs"], ["owner core", core, "./pipeline-state-core.mjs"]]) {
    const bound = text.split("\n").find((line) => line.startsWith("import {") && line.endsWith(`} from "${specifier}";`))?.slice("import {".length).split("}")[0].split(",").map((entry) => entry.trim()) ?? [];
    for (const name of PURE_STATE_FUNCTIONS) if (!bound.includes(name)) findings.push(`the ${label} does not bind ${name} from lib/pipeline-state-core.mjs`);
  }
  // The facade: the writer mints through the port, the dispatcher hands a waived push to the port and reads the entry table through two
  // predicates, and it throws none of the refusals of the moved code.
  for (const [needle, count, label] of [["const handle=stateAuthorityPort().mintWrite(frame,entry,dir,state,expectedState,options);", 1, "the State writer does not mint through the owner port"],
    ['if(criticalProofWaiverFor(dir,"push").waived===true) return stateAuthorityPort().runPushSource(argv,repository);', 1, "the dispatcher does not hand a waived push to the push source of the owner port"],
    ["isStateAuthorityEntry(sub)", 2, "the dispatcher does not ask the entry table twice"], ["stateAuthorityEntryFor(sub)", 1, "the dispatcher does not take the entry of its verb from the entry table"]]) {
    if (facade.split(needle).length - 1 !== count) findings.push(label);
  }
  for (const reason of WRITE_PUSH_CORE_REASONS) {
    if (!core.includes(`"${reason}"`)) findings.push(`the owner core does not refuse with ${reason}`);
    if (new RegExp(`stateAuthorityFailure\\([^)\\n]*"${reason}"\\)`, "u").test(facade)) findings.push(`the facade still refuses with ${reason}`);
  }
  // The observers take the producer from the owner core and nothing from above lib/.
  if (!observers.includes("\nimport * as state from './pipeline-state-authority-core.mjs';\n") || /\.\.\/(?:scripts|hooks)\//u.test(observers)) findings.push("the observers do not take the State push producer from the owner core, or still reach above lib/");
  return findings;
}

test("the State write and the push challenge stand in the owner core: the mint keeps its guards and is reached through the owner port alone, the executor calls the registered State writer alone, and the facade keeps no copy", () => {
  const core = readFileSync(seamPath("core"), "utf8");
  const facade = readFileSync(seamPath("facade"), "utf8");
  const observers = readFileSync(seamPath("observers"), "utf8");
  const stateCore = readFileSync(path.join(PLUGIN_DIR, "lib", "pipeline-state-core.mjs"), "utf8");
  const others = pluginSources().filter(([file]) => file !== SEAM_FILES.core && file !== SEAM_FILES.facade);
  assert.deepEqual(writeAndPushCoreFindings({ core, stateCore, facade, observers, others }), []);
  const fails = (mutated, pattern, label) => assert.ok(writeAndPushCoreFindings({ core, stateCore, facade, observers, others, ...mutated }).some((finding) => pattern.test(finding)), label);
  fails({ facade: `${facade}\nconst stateAuthorityWriteBrands = new WeakMap();\n` }, /the facade still declares stateAuthorityWriteBrands/u, "the facade keeps a copy of the write brand map");
  fails({ facade: `${facade}\nfunction runStatePushSource(argv,repository) {}\n` }, /the facade still declares runStatePushSource/u, "the facade keeps a second push source");
  fails({ facade: `${facade}\nfunction keep() { stateAuthorityFailure("SDC-AUTHORITY-CAS","state-push-candidate-changed"); }\n` }, /the facade still refuses with state-push-candidate-changed/u, "the facade keeps a refusal of the push challenge");
  fails({ facade: facade.replace("{ runStateSource, syncNextActionDocs, writeState })", "{ runStateSource, syncNextActionDocs, writeState, parseExactFlags })") }, /does not open the owner port with exactly/u, "a parser becomes a registered function");
  fails({ facade: `${facade}\nfunction isBlank(v) { return !v; }\n` }, /the facade still declares isBlank/u, "the facade keeps a second copy of a pure function");
  fails({ core: core.replace("    || !frame.sourceDefaults || resolve(dir) !== frame.repository.primaryRoot\n", "    || resolve(dir) !== frame.repository.primaryRoot\n") }, /does not carry the guards/u, "the write mint loses its guard against an injected route");
  fails({ core: `${core}\nexport function forgeWrite(handle, data) { stateAuthorityWriteBrands.set(handle, data); }\n` }, /not written by the mint alone/u, "a second writer of the write brand map appears");
  fails({ core: `${core}\nexport function writeBrands() { return stateAuthorityWriteBrands; }\n` }, /returns stateAuthorityWriteBrands/u, "the owner core hands the write brand map out");
  fails({ core: `${core}\nexport function pushOperations() { return statePushOperations; }\n` }, /returns statePushOperations/u, "the owner core hands a push registry out");
  fails({ core: core.replace(/^function prepareStateAuthorityWrite\(/mu, "export function prepareStateAuthorityWrite(") }, /the owner core publishes prepareStateAuthorityWrite/u, "the owner core publishes the write mint");
  fails({ core: `${core}\nexport function mintAgain(...args) { return prepareStateAuthorityWrite(...args); }\n` }, /prepareStateAuthorityWrite is not called by the port method mintWrite alone/u, "a second caller of the write mint appears");
  fails({ core: core.replace("try { result = stateAuthorityOwnerCallbacks.writeState(", "try { result = stateAuthorityOwnerCallbacks.runStateSource(") }, /does not call the registered State writer alone/u, "the write executor calls another registered function");
  fails({ core: `${core}\nexport function enter(frame) { stateAuthorityInvocation = frame; }\n` }, /the cell is assigned in/u, "a third assigner of the cell appears");
  fails({ core: core.replace("finally { stateAuthorityInvocation=previous; }", "finally { }") }, /no longer puts the previous frame back/u, "the push run no longer puts the previous frame back");
  fails({ observers: observers.replace("'./pipeline-state-authority-core.mjs'", "'../scripts/pipeline-state.mjs'") }, /the observers do not take/u, "the observers reach for the facade again");
  fails({ stateCore: stateCore.replace("export function parseExactFlags(", "function parseExactFlags(") }, /does not publish parseExactFlags/u, "a pure function leaves the lower module");
  fails({ others: [...others, ["lib/forged.mjs", "import { ownedStateAuthorityWrite } from './pipeline-state-authority-core.mjs';"]] }, /lib\/forged\.mjs names ownedStateAuthorityWrite/u, "another file reaches for the record reader of the write");
});

// Carried from control slice C2: after a refused claim the refusal of the owner port left run() as a thrown error, because the
// dispatcher read the cell before its try. It is now printed like every other State refusal, with exit 2. The remembered refusal of the
// claim stays the cause of that error; the typed print names code and reason only, so the cause is pinned here as source text.
test("after a refused claim every State route that needs the owner port prints the typed refusal and exits 2, and writes nothing", () => {
  const { result } = seamChild(`
const { existsSync, rmSync } = await import("node:fs");
const facade = await import(url.facade);
const twin = await import(url.facade + "?instance=refused");
const printed = [];
const captured = (fn) => { const saved = { log: console.log, error: console.error, warn: console.warn }; console.log = console.warn = () => {}; console.error = (...args) => { printed.push(args.map(String).join(" ")); }; try { return fn(); } finally { Object.assign(console, saved); } };
const out = { routes: {} };
const root = await gitFixture("seam-refused-");
try {
  for (const argv of [["set-feature", "--id", "seam-refused"], ["set-phase", "implementation"], ["submit-plan"], ["approve-push"], ["configure-verify"]]) {
    printed.length = 0;
    out.routes[argv[0]] = { ...refusal(() => captured(() => twin.run(argv, { dir: root }))), printed: [...printed] };
  }
  out.read = quiet(() => twin.run(["--help"])) === quiet(() => facade.run(["--help"]));
  out.wrote = existsSync(twin.statePath(root));
} finally { rmSync(root, { recursive: true, force: true }); }
report(out);`);
  assert.deepEqual(Object.keys(result.routes), ["set-feature", "set-phase", "submit-plan", "approve-push", "configure-verify"]);
  for (const [verb, route] of Object.entries(result.routes)) {
    assert.equal(route.returned, 2, `${verb}: refused with exit 2, not thrown: ${JSON.stringify(route)}`);
    assert.equal(route.printed.length, 1, `${verb}: one refusal line`);
    assert.match(route.printed[0], /^Error: State authority route unavailable \(PS-AUTHORITY-OWNER-UNREGISTERED: state-authority-owner-unregistered\); no success is reported, nothing was written\. Cause: PS-AUTHORITY-OWNER-[A-Z]+: [^]* Repair: /u, `${verb}: the typed print names code, reason, cause and repair (the cause and repair text is pinned by OR1 and OR2)`);
  }
  assert.equal(result.read, true, "a read verb of that facade instance still needs no owner port");
  assert.equal(result.wrote, false, "no refused route wrote a State file");
  const facade = readFileSync(seamPath("facade"), "utf8");
  assert.equal(facade.split('throw Object.assign(new Error("state-authority-owner-unregistered", { cause: stateAuthorityOwnerClaim.refusal }),').length - 1, 1, "the refusal still carries the remembered refusal of the claim as its cause");
  assert.match(facade, /\n {2}let previous;\n {2}let owningFailureFrame = null;\n {2}try \{\n {4}previous = stateAuthorityPort\(\)\.current\(\);\n/u, "the dispatcher reads the cell inside its try");
  assert.match(facade, /finally \{\n[^{}]*\n {4}if \(previous !== undefined\) stateAuthorityPort\(\)\.install\(previous\);\n/u, "and it puts a frame back only when that read answered");
});

// C33-OWNER-REPAIR (PO tile 2026-11-21, "strict + typed repair", closest accepted criterion AC-108): a refused owner claim stays as strict
// as above (exit 2, nothing written, read routes untouched), and its typed print now names the cause of the refusal and one runnable next
// step. The cause is the code of the remembered claim refusal, or "not-loaded" when the facade never loaded in that process.
const OWNER_REFRESH_COMMAND = "claude plugin update pipeline-core@agent-pipeline-local --scope user";

/** One live run of a State writer whose claim was refused for `cause`: three State routes and a read route, the State file compared before and after. `setup` is child code that binds `refused`, the loaded facade module. */
function liveOwnerRefusal(setup, cause) {
  const { result } = seamChild(`
const { mkdirSync, readFileSync, rmSync, writeFileSync } = await import("node:fs");
const { dirname } = await import("node:path");
${setup}
const printed = [];
const captured = (fn) => { const saved = { log: console.log, error: console.error, warn: console.warn }; console.log = console.warn = () => {}; console.error = (...args) => { printed.push(args.map(String).join(" ")); }; try { return fn(); } finally { Object.assign(console, saved); } };
const out = { routes: {} };
const root = await gitFixture("seam-repair-");
try {
  const stateFile = refused.statePath(root);
  mkdirSync(dirname(stateFile), { recursive: true });
  writeFileSync(stateFile, "owner-repair-fixture-bytes");
  const before = readFileSync(stateFile).toString("base64");
  for (const argv of [["set-feature", "--id", "seam-repair"], ["set-phase", "implementation"], ["approve-push"]]) {
    printed.length = 0;
    out.routes[argv[0]] = { ...refusal(() => captured(() => refused.run(argv, { dir: root }))), printed: [...printed], unchanged: readFileSync(stateFile).toString("base64") === before };
  }
  out.read = quiet(() => refused.run(["--help"]));
} finally { rmSync(root, { recursive: true, force: true }); }
report(out);`);
  assert.deepEqual(Object.keys(result.routes), ["set-feature", "set-phase", "approve-push"]);
  for (const [verb, route] of Object.entries(result.routes)) {
    assert.equal(route.returned, 2, `${verb}: refused with exit 2, not thrown: ${JSON.stringify(route)}`);
    assert.equal(route.unchanged, true, `${verb}: the State file is byte-identical`);
    assert.equal(route.printed.length, 1, `${verb}: one refusal line`);
    const line = route.printed[0];
    assert.match(line, /^Error: State authority route unavailable \(PS-AUTHORITY-OWNER-UNREGISTERED: state-authority-owner-unregistered\); no success is reported, nothing was written\. Cause: /u, `${verb}: code, reason and a cause`);
    assert.ok(line.includes(`Cause: ${cause}: `), `${verb}: the cause of the refused claim is ${cause}: ${line}`);
    assert.match(line, /\bRepair: [^]*refresh the plugin installation/u, `${verb}: the repair names the plugin refresh: ${line}`);
    assert.ok(line.includes(OWNER_REFRESH_COMMAND), `${verb}: the repair names the exact refresh command`);
    assert.ok(line.endsWith(" ms.") && line.includes(" Nothing was written. Elapsed: "), `${verb}: the repair ends with the zero write`);
  }
  assert.equal(result.read, 0, "a read verb of that facade still needs no owner port and answers");
}

test("OR1 FOREIGN (live): a second instance of the script, whose frame is not the sanctioned file, names its cause and the plugin refresh, exits 2 on every State route, leaves the State file byte-identical and keeps the read route", () => {
  liveOwnerRefusal(`const first = await import(url.facade);
const refused = await import(url.facade + "?instance=refused");`, OWNER_REFUSAL.foreign);
});

test("OR1 CONFLICT (live): another registration already holds the owner slot when the script loads, the claim is refused as a conflict, and the same strict refusal prints with that cause", () => {
  liveOwnerRefusal(`// A fabricated calling frame (the slot header names this limit): a different run is registered before the script loads.
const slot = await import(url.slot);
const realCapture = Error.captureStackTrace;
Error.captureStackTrace = (holder) => { holder.stack = [{ getFileName: () => url.facade }]; };
try { slot.claimStateAuthorityOwner({ run() { return 0; } }); } finally { Error.captureStackTrace = realCapture; }
const refused = await import(url.facade);`, OWNER_REFUSAL.conflict);
});

test("OR1 INVALID (live): a claim the slot reads as the wrong shape is refused as invalid, and the same strict refusal prints with that cause", () => {
  liveOwnerRefusal(`// Only while the script loads, a one-key object { run } reads as having no own key.
const realOwnKeys = Reflect.ownKeys;
Reflect.ownKeys = (target) => (target !== null && typeof target === "object" && Object.keys(target).join() === "run" ? [] : realOwnKeys(target));
let refused;
try { refused = await import(url.facade); } finally { Reflect.ownKeys = realOwnKeys; }`, OWNER_REFUSAL.invalid);
});

test("OR2 one repair per cause of the owner refusal print: each of the three claim refusals and the never-loaded case names its own cause code, the next step and that nothing was written", () => {
  const { result } = seamChild(`
const facade = await import(url.facade);
const typed = (code, reason, cause) => Object.assign(new Error(reason, cause === undefined ? undefined : { cause }), { name: "StateAuthorityOwnerError", code, reason });
const unregistered = (cause) => typed("PS-AUTHORITY-OWNER-UNREGISTERED", "state-authority-owner-unregistered", cause);
const claimRefusals = { invalid: ["PS-AUTHORITY-OWNER-INVALID", "state-authority-owner-shape"], foreign: ["PS-AUTHORITY-OWNER-FOREIGN", "state-authority-owner-foreign-caller"], conflict: ["PS-AUTHORITY-OWNER-CONFLICT", "state-authority-owner-already-claimed"] };
const out = { text: {} };
for (const [name, [code, reason]] of Object.entries(claimRefusals)) out.text[name] = facade.describeStateAuthorityRefusal(unregistered(typed(code, reason)), { dir: "/repo", sub: "set-phase", elapsedMs: 7 });
out.text.notLoaded = facade.describeStateAuthorityRefusal(unregistered(), { dir: "/repo", sub: "set-phase", elapsedMs: 7 });
out.text.direct = facade.describeStateAuthorityRefusal(typed("PS-AUTHORITY-OWNER-CONFLICT", "state-authority-owner-already-claimed"), { dir: "/repo", sub: "set-phase", elapsedMs: 7 });
out.text.other = facade.describeStateAuthorityRefusal({ code: "SDC-AUTHORITY-HELD", reason: "state-operation-in-flight" }, { dir: "/repo", elapsedMs: 7 });
report(out);`);
  for (const [name, code] of [["invalid", OWNER_REFUSAL.invalid], ["foreign", OWNER_REFUSAL.foreign], ["conflict", OWNER_REFUSAL.conflict]]) {
    const line = result.text[name];
    assert.match(line, new RegExp(`^Error: State authority route unavailable \\(PS-AUTHORITY-OWNER-UNREGISTERED: state-authority-owner-unregistered\\); no success is reported, nothing was written\\. Cause: ${code}\\b`, "u"), `${name}: ${line}`);
    assert.ok(line.includes(OWNER_REFRESH_COMMAND), `${name}: the exact plugin refresh command`);
    assert.match(line, /\bRepair: [^]*restart the session[^]*second copy[^]*custom loader or preload\. Nothing was written\./u, `${name}: the restart, the unsupported load and the zero write: ${line}`);
    assert.match(line, /Cause: PS-AUTHORITY-OWNER-[A-Z]+: [^]*unsupported way \(a second copy, a custom loader or preload\)/u, `${name}: the cause names the unsupported load`);
    assert.ok(!line.includes("never loaded"), `${name}: not the never-loaded repair`);
  }
  const notLoaded = result.text.notLoaded;
  assert.match(notLoaded, /Cause: not-loaded\b/u, "no remembered claim refusal: the facade never loaded in that process");
  assert.match(notLoaded, /\bRepair: [^]*node \S*pipeline-state\.mjs <command> \[flags\][^]*--help[^]*Nothing was written\./u, `the sanctioned entry: ${notLoaded}`);
  assert.ok(!notLoaded.includes(OWNER_REFRESH_COMMAND), "the never-loaded cause is not a plugin refresh");
  assert.match(result.text.direct, /Cause: PS-AUTHORITY-OWNER-CONFLICT\b[^]*Repair: [^]*Nothing was written\./u, "a refusal of the open itself carries its own code as the cause");
  assert.ok(!result.text.other.includes("Cause: PS-AUTHORITY-OWNER"), "a refusal of another class is printed as before");
  // The owner core throws the same code for a push run without registered callbacks (a lib caller that never loaded the script); its message carries the same next step. That throw needs a bound push operation, so it is pinned as source text.
  const core = readFileSync(seamPath("core"), "utf8");
  assert.equal(core.split('throw ownerRefusal("PS-AUTHORITY-OWNER-UNREGISTERED","state-authority-owner-unregistered",\n    "state-authority-owner-unregistered (not-loaded): the State writer never loaded in this process').length - 1, 1, "the push run of the owner core refuses with the never-loaded cause");
  assert.match(core, /sanctioned entry, node <plugin-root>\/scripts\/pipeline-state\.mjs <command> \[flags\] \(--help lists the commands\)\. Nothing was written\."\);/u, "and names the sanctioned entry and the zero write");
});

// Carried from control slice C3: the first hand-kept source list (the controlled AFK exercise) names the lock core too, because that
// exercise calls the lock inspector. Both lists name the facade and the three owner files.
test("both hand-kept source lists of the continuity owner name the facade and the three owner files", () => {
  const lists = readFileSync(seamPath("continuity"), "utf8").split("\n").filter((line) => line.includes("'../scripts/pipeline-state.mjs'") && line.includes("].map(name=>{"));
  assert.equal(lists.length, 2, "the list of the controlled AFK exercise and the list of the controlled lock exercises");
  for (const line of lists) for (const file of ["pipeline-state-authority-owner-slot.mjs", "pipeline-state-authority-core.mjs", "pipeline-state-authority-lock-core.mjs"]) {
    assert.ok(line.includes(`'${file}'`), `a hand-kept source list does not name ${file}: ${line.trim().slice(0, 200)}`);
  }
});

// ADR-0108 (candidate 33, trust-anchor slice 3): the writer-lock cluster lives in lib/pipeline-state-authority-lock-core.mjs. Control
// slice C3 (design section 5) as source cases: the lock set, its one writer and its one reader stand in one file, no other file can
// mint a lock object, and the facade passes on every lock name it published before the move.
const LOCK_CORE_MOVED = Object.freeze(["stateDirectory", "continuityLockPath", "lockRecoveryPath", "canonicalLockRecord", "parseLockRecord", "replaceFdContents", "safeUnlink", "syncDirectory",
  "publishExclusiveRecord", "acquireRecoveryGuard", "releaseRecoveryGuard", "acquiredContinuityLockObjects", "rememberAcquiredContinuityLock", "acquireContinuityLock",
  "inspectOwnedContinuityStateWriterLock", "CONTINUITY_LOCK_SCHEMA_ID", "CONTINUITY_LOCK_STALE_MS", "LOCK_TOKEN_RE", "LEGACY_WRITER_LOCK_TOKEN"]);
const LOCK_CORE_EXPORTS = Object.freeze(["CONTINUITY_LOCK_SCHEMA_ID", "CONTINUITY_LOCK_STALE_MS", "LEGACY_WRITER_LOCK_TOKEN", "LOCK_TOKEN_RE", "acquireContinuityLock", "continuityLockPath",
  "inspectOwnedContinuityStateWriterLock", "parseLockRecord", "replaceFdContents", "safeUnlink", "stateDirectory", "syncDirectory"]);
// What the facade binds from the lock core for its own calls (a re-export creates no local binding), closed like the lists of the owner slot and the owner core.
const LOCK_CORE_FACADE_BINDINGS = Object.freeze(["LEGACY_WRITER_LOCK_TOKEN", "LOCK_TOKEN_RE", "acquireContinuityLock", "continuityLockPath", "inspectOwnedContinuityStateWriterLock", "parseLockRecord", "replaceFdContents", "safeUnlink", "stateDirectory", "syncDirectory"]);
const LOCK_CORE_FACADE_REEXPORTS = Object.freeze(["CONTINUITY_LOCK_SCHEMA_ID", "CONTINUITY_LOCK_STALE_MS", "acquireContinuityLock", "continuityLockPath", "inspectOwnedContinuityStateWriterLock"]);

/** The lock core source rule as one pure function over source text; an empty list is a pass. `others` is every other non-test plugin source. */
function lockCoreFindings({ lock, facade, others }) {
  const findings = [];
  const uses = (text, name) => [...text.matchAll(new RegExp(`(?<![\\w$])${name}(?![\\w$])`, "gu"))].length;
  const enclosing = (text, index) => /^(?:export )?function ([A-Za-z]+)\(/u.exec([...text.slice(0, index).matchAll(/^(?:export )?function [A-Za-z]+\(/gmu)].pop()?.[0] ?? "")?.[1] ?? null;
  for (const spec of extractJsImports(lock)) if (!/^(?:\.\/[A-Za-z0-9.-]+\.mjs|node:[a-z_/]+)$/u.test(spec)) findings.push(`the lock core imports from outside lib/: ${spec}`);
  if (/\bimport\s*\(|\brequire\s*\(|createRequire|getBuiltinModule|process\s*\.\s*binding/u.test(lock)) findings.push("the lock core loads a module outside its static imports");
  const exported = [...lock.matchAll(/^export (?:const|function) ([A-Za-z_]+)/gmu)].map((match) => match[1]).sort();
  if (/^export (?!const |function )/mu.test(lock)) findings.push("the lock core has an export that is neither a const nor a function declaration");
  if (JSON.stringify(exported) !== JSON.stringify([...LOCK_CORE_EXPORTS].sort())) findings.push(`the lock core exports ${JSON.stringify(exported)}; the closed list is ${JSON.stringify([...LOCK_CORE_EXPORTS].sort())}`);
  const set = "acquiredContinuityLockObjects";
  if (lock.split(`\nconst ${set} = new WeakSet();\n`).length - 1 !== 1) findings.push("the lock core does not declare the lock set once");
  const add = lock.indexOf(`${set}.add(`);
  const has = lock.indexOf(`${set}.has(`);
  if (uses(lock, set) !== 3 || add < 0 || has < 0 || lock.lastIndexOf(`${set}.add(`) !== add || lock.lastIndexOf(`${set}.has(`) !== has) findings.push("the lock set is not named by exactly its declaration, one add and one has");
  else if (enclosing(lock, add) !== "rememberAcquiredContinuityLock" || enclosing(lock, has) !== "inspectOwnedContinuityStateWriterLock") findings.push("the lock set is not written by rememberAcquiredContinuityLock alone and read by the inspector alone");
  if (/return[^\n;]*acquiredContinuityLockObjects/u.test(lock)) findings.push("a function of the lock core returns the lock set");
  if (!/\nfunction rememberAcquiredContinuityLock\(/u.test(lock) || /export[^\n]*rememberAcquiredContinuityLock/u.test(lock)) findings.push("rememberAcquiredContinuityLock is not an unexported function declaration of the lock core");
  if (uses(lock, "rememberAcquiredContinuityLock") !== 3) findings.push("rememberAcquiredContinuityLock is not named by exactly its declaration and the two returns of acquireContinuityLock");
  for (const name of LOCK_CORE_MOVED) if (new RegExp(`(?:function|const|let|var)\\s+${name}\\b`, "u").test(facade)) findings.push(`the facade still declares ${name}`);
  for (const name of ["acquiredContinuityLockObjects", "rememberAcquiredContinuityLock", "lockRecoveryPath", "publishExclusiveRecord", "acquireRecoveryGuard", "releaseRecoveryGuard", "canonicalLockRecord"]) if (uses(facade, name) > 0) findings.push(`the facade names ${name}`);
  for (const match of facade.matchAll(/["']([^"'\n]*pipeline-state-authority-lock-core[^"'\n]*)["']/gu)) {
    const start = Math.max(facade.lastIndexOf("\nimport ", match.index), facade.lastIndexOf("\nexport ", match.index)) + 1;
    if (!/^(?:import|export)\s*\{[^}]*\}\s*from\s*["']\.\.\/lib\/pipeline-state-authority-lock-core\.mjs["']$/u.test(facade.slice(start, match.index + match[0].length))) findings.push(`the facade names the lock core outside a named import or a named re-export: ${match[1]}`);
  }
  const bound = [...facade.matchAll(/^import\s*\{([^}]*)\}\s*from\s*["']\.\.\/lib\/pipeline-state-authority-lock-core\.mjs["'];?$/gmu)].flatMap((match) => match[1].split(",").map((entry) => entry.trim()).filter(Boolean)).sort();
  if (JSON.stringify(bound) !== JSON.stringify([...LOCK_CORE_FACADE_BINDINGS].sort())) findings.push(`the facade binds ${JSON.stringify(bound)} from the lock core; the closed list is ${JSON.stringify([...LOCK_CORE_FACADE_BINDINGS].sort())}`);
  const passed = [...facade.matchAll(/^export\s*\{([^}]*)\}\s*from\s*["']\.\.\/lib\/pipeline-state-authority-lock-core\.mjs["'];?$/gmu)].flatMap((match) => match[1].split(",").map((entry) => entry.trim()).filter(Boolean)).sort();
  if (JSON.stringify(passed) !== JSON.stringify([...LOCK_CORE_FACADE_REEXPORTS].sort())) findings.push(`the facade re-exports ${JSON.stringify(passed)} from the lock core; the closed list is ${JSON.stringify([...LOCK_CORE_FACADE_REEXPORTS].sort())}`);
  for (const [file, text] of others) if (uses(text, "rememberAcquiredContinuityLock") > 0) findings.push(`${file} names rememberAcquiredContinuityLock`);
  return findings;
}

test("the writer-lock cluster stands in the lock core: its set, its one writer and its one reader in one file, no other file mints a lock object, and the facade passes on every lock name", () => {
  const lock = readFileSync(seamPath("lock"), "utf8");
  const facade = readFileSync(seamPath("facade"), "utf8");
  const others = pluginSources().filter(([file]) => file !== SEAM_FILES.lock && file !== SEAM_FILES.facade);
  assert.deepEqual(lockCoreFindings({ lock, facade, others }), []);
  const fails = (mutated, pattern, label) => assert.ok(lockCoreFindings({ lock, facade, others, ...mutated }).some((finding) => pattern.test(finding)), label);
  fails({ lock: `${lock}\nimport { run } from "../scripts/pipeline-state.mjs";\n` }, /imports from outside lib/u, "the lock core imports the facade");
  fails({ lock: `${lock}\nconst late = await import("./session-authority-registry.mjs");\n` }, /outside its static imports/u, "the lock core gains a dynamic import");
  fails({ lock: lock.replace("function rememberAcquiredContinuityLock(", "export function rememberAcquiredContinuityLock(") }, /closed list|unexported function declaration/u, "the lock core publishes the one writer of the set");
  fails({ lock: `${lock}\nexport function lockSet() { return acquiredContinuityLockObjects; }\n` }, /returns the lock set|exactly its declaration/u, "the lock core hands the set out");
  fails({ lock: `${lock}\nexport function addToLockSet(lock) { acquiredContinuityLockObjects.add(lock); }\n` }, /exactly its declaration|closed list/u, "a second writer of the lock set appears");
  fails({ facade: `${facade}\nconst acquiredContinuityLockObjects = new WeakSet();\n` }, /the facade still declares acquiredContinuityLockObjects/u, "the facade declares a second lock set");
  fails({ facade: `${facade}\nfunction parseLockRecord(raw) { return null; }\n` }, /the facade still declares parseLockRecord/u, "the facade keeps a second copy of a moved function");
  fails({ facade: facade.replace(/^export\s*\{[^}]*\}\s*from\s*"\.\.\/lib\/pipeline-state-authority-lock-core\.mjs";?$/mu, "") }, /the facade re-exports/u, "the facade stops passing on the lock names");
  fails({ facade: facade.replace("import { LEGACY_WRITER_LOCK_TOKEN, ", "import { LEGACY_WRITER_LOCK_TOKEN, rememberAcquiredContinuityLock, ") }, /the facade binds/u, "the facade binds one more name from the lock core");
  fails({ facade: `${facade}\nexport * from "../lib/pipeline-state-authority-lock-core.mjs";\n` }, /outside a named import/u, "the facade re-exports the lock core wholesale");
  fails({ others: [...others, ["lib/forged.mjs", "import { rememberAcquiredContinuityLock } from './pipeline-state-authority-lock-core.mjs';"]] }, /names rememberAcquiredContinuityLock/u, "another file imports the one writer of the lock set");
});

test("the lock core is the one home of the lock set at run time: a lock either facade instance acquires is known to the core's inspector, a forged one is not, and the facade passes on the core's own functions", () => {
  const { result } = seamChild(`
const { realpathSync, rmSync } = await import("node:fs");
const lockCore = await import(url.lock);
const facade = await import(url.facade);
const twin = await import(url.facade + "?instance=lock");
const passedOn = ["acquireContinuityLock", "continuityLockPath", "inspectOwnedContinuityStateWriterLock", "CONTINUITY_LOCK_SCHEMA_ID", "CONTINUITY_LOCK_STALE_MS"];
const out = { exports: Object.keys(lockCore).sort(), same: passedOn.map((name) => facade[name] === lockCore[name] && twin[name] === lockCore[name]), schema: lockCore.CONTINUITY_LOCK_SCHEMA_ID };
const root = realpathSync(await gitFixture("lock-core-"));
try {
  const known = (lock) => { const fact = lockCore.inspectOwnedContinuityStateWriterLock({ dir: root, lock }); return fact === null ? null : { path: fact.path === lockCore.continuityLockPath(root), frozen: Object.isFrozen(fact) }; };
  const first = facade.acquireContinuityLock(root, "lock-core-token-one");
  out.first = { ok: first.ok, known: known(first), forged: known({ ...first }), released: facade.releaseContinuityLock(first).ok };
  const second = twin.acquireContinuityLock(root, "lock-core-token-two");
  out.second = { ok: second.ok, known: known(second), released: twin.releaseContinuityLock(second).ok };
} finally { rmSync(root, { recursive: true, force: true }); }
report(out);`);
  assert.deepEqual(result.exports, [...LOCK_CORE_EXPORTS].sort(), "the closed export list of the lock core: no set, no writer of the set, no recovery guard");
  assert.deepEqual(result.same, [true, true, true, true, true], "both facade instances pass on the lock core's own functions and constants");
  assert.equal(result.schema, "pipeline.continuity-lock.v0");
  assert.deepEqual(result.first, { ok: true, known: { path: true, frozen: true }, forged: null, released: true }, "a lock the facade acquired is known to the core's inspector, a copy of it is not, and the facade's release still works");
  assert.deepEqual(result.second, { ok: true, known: { path: true, frozen: true }, released: true }, "a lock the second facade instance acquired is known to the same set: the set exists once");
});

// C71-E (W12, AC-264): modules that couple through a shared browser global are not "pass": the import rule never sees that edge, so the verdict is `unverified`.
const sharedGlobalFiles = (writer, reader) => ({ "src/app/ui.js": reader, "src/lib/store.js": writer });

test("C71E-01 two modules coupled through window.familyStore are unverified, naming both files and the property; exit stays 0", () => {
  const root = fixture({ deps: {}, files: sharedGlobalFiles("window.familyStore = { members: [] };\n", "const n = window.familyStore.members.length;\nexport { n };\n") });
  const result = checkArchitectureBoundaries({ rootDir: root });
  assert.equal(result.status, "unverified", JSON.stringify(result));
  assert.deepEqual(result.violations, []);
  assert.equal(result.sharedGlobals.length, 1);
  assert.deepEqual(result.sharedGlobals[0], { root: "window", property: "familyStore", writers: ["src/lib/store.js"], readers: ["src/app/ui.js"] });
  assert.equal(exitCodeForBoundaryCheck(result), 0);
  // C75 L2 R-18: the unconfirmed edge is a named open item (never a block) that says what would confirm it.
  assert.equal(result.openItems.length, 1);
  assert.equal(result.openItems[0].kind, "unconfirmed-boundary-edge");
  assert.equal(result.openItems[0].edge, "window.familyStore");
  assert.deepEqual(result.openItems[0].writers, ["src/lib/store.js"]);
  assert.deepEqual(result.openItems[0].readers, ["src/app/ui.js"]);
  assert.match(result.openItems[0].confirmedBy, /static import/u);
  assert.match(result.openItems[0].confirmedBy, /contract test/u);
  const run = spawnSync(process.execPath, [SCRIPT, "--root", root], { encoding: "utf8" });
  assert.match(run.stdout, /open item/u);
  assert.match(run.stdout, /contract test/u);
  assert.match(run.stdout, /unverified/u);
  assert.match(run.stdout, /window\.familyStore/u);
  assert.match(run.stdout, /src\/lib\/store\.js/u);
  assert.match(run.stdout, /src\/app\/ui\.js/u);
});

test("C71E-02 globalThis, self and document expandos count, a comparison is a read, and the reader may be in either module", () => {
  for (const [rootName, write] of [["globalThis", "globalThis.cfg = 1;\n"], ["self", "self.cfg ||= 1;\n"], ["document", "document.cfg = 1;\n"]]) {
    const result = checkArchitectureBoundaries({ rootDir: fixture({ deps: {}, files: sharedGlobalFiles(write, `if (${rootName}.cfg === 1) {}\n`) }) });
    assert.equal(result.status, "unverified", rootName);
    assert.equal(result.sharedGlobals[0].root, rootName);
  }
  const compared = checkArchitectureBoundaries({ rootDir: fixture({ deps: {}, files: sharedGlobalFiles("if (window.cfg == 1) {}\n", "if (window.cfg === 2) {}\n") }) });
  assert.equal(compared.status, "pass", "two reads and no write are no coupling");
});

test("C71E-03 a property only one module touches, or a write and read in one module, or a test file, stays a pass", () => {
  const single = checkArchitectureBoundaries({ rootDir: fixture({ deps: {}, files: sharedGlobalFiles("window.a = 1;\n", "window.b = 2;\n") }) });
  assert.equal(single.status, "pass");
  assert.equal(single.sharedGlobals, undefined);
  assert.equal(single.openItems, undefined, "no unconfirmed edge, no open item");
  const sameModule = checkArchitectureBoundaries({ rootDir: fixture({ files: { "src/app/a.js": "window.x = 1;\n", "src/app/b.js": "const y = window.x;\nexport { y };\n" } }) });
  assert.equal(sameModule.status, "pass");
  const lookalike = checkArchitectureBoundaries({ rootDir: fixture({ deps: {}, files: sharedGlobalFiles("this.window.x = 1;\n", "const y = mywindow.x;\nexport { y };\n") }) });
  assert.equal(lookalike.status, "pass");
});

test("C71E-04 a real finding stays findings, and the shared global is still listed; import edges are unchanged", () => {
  const root = fixture({ deps: { app: [] }, files: { "src/app/ui.js": 'import "../lib/store.js";\nconst n = window.familyStore;\nexport { n };\n', "src/lib/store.js": "window.familyStore = 1;\n" } });
  const result = checkArchitectureBoundaries({ rootDir: root });
  assert.equal(result.status, "findings");
  assert.deepEqual(rules(result), [["forbidden-dependency", "src/app/ui.js", "src/lib/store.js"]]);
  assert.equal(result.sharedGlobals.length, 1);
});

// C85-W1 (AC-264): chained property/bracket writes on shared globals and surfacing unconfirmed-boundary-edge in verdict.reportOnlyOpen.
test("C85W1-01 cross-module chained global writes (dot, bracket, compound) are unverified and surfaced in verdict.reportOnlyOpen; comparisons stay reads", () => {
  const root = fixture({ deps: {}, files: sharedGlobalFiles("globalThis.App.store = { items: [] };\n", "const v = globalThis.App.store.get();\nexport { v };\n") });
  const result = checkArchitectureBoundaries({ rootDir: root });
  assert.equal(result.status, "unverified", JSON.stringify(result));
  assert.deepEqual(result.sharedGlobals, [{ root: "globalThis", property: "App", writers: ["src/lib/store.js"], readers: ["src/app/ui.js"] }]);
  assert.equal(result.openItems[0].kind, "unconfirmed-boundary-edge");
  assert.deepEqual(result.verdict.reportOnlyOpen, [{
    classId: "unconfirmed-boundary-edge",
    open: 1,
    detail: "1 unverified shared-global coupling edge not covered by static import checks",
  }]);

  const deep = checkArchitectureBoundaries({
    rootDir: fixture({
      deps: {},
      files: sharedGlobalFiles(
        'window.Ns.a.b = 1;\nglobalThis.App["key"] = 2;\nself.Cfg.x ??= 3;\n',
        'const a = window.Ns.a.b;\nconst b = globalThis.App["key"];\nconst c = self.Cfg.x;\nexport { a, b, c };\n',
      ),
    }),
  });
  assert.equal(deep.status, "unverified");
  assert.deepEqual(deep.sharedGlobals.map((row) => `${row.root}.${row.property}`), ["globalThis.App", "self.Cfg", "window.Ns"]);
  assert.equal(deep.verdict.reportOnlyOpen[0].open, 3);

  const cmpCode = "if (window.Ns.a == 1 || window.Ns.b === 2 || window.Ns.c != 3 || window.Ns.d !== 4 || window.Ns.e <= 5 || window.Ns.f >= 6) {}\nconst fn = (x = window.Ns.g) => x;\n";
  assert.ok(extractGlobalAccesses(cmpCode).every((entry) => entry.write === false), "comparisons and arrow-default reads must not count as writes");
  const cmpOnly = checkArchitectureBoundaries({ rootDir: fixture({ deps: {}, files: sharedGlobalFiles(cmpCode, "const y = window.Ns.a;\nexport { y };\n") }) });
  assert.equal(cmpOnly.status, "pass");
});

test("C85W1-02 single-module chained write stays pass with sharedGlobals undefined and empty reportOnlyOpen", () => {
  const root = fixture({
    files: {
      "src/app/a.js": 'globalThis.App.store = { count: 0 };\nglobalThis.App["ready"] = true;\n',
      "src/app/b.js": "const x = globalThis.App.store.count;\nexport { x };\n",
    },
  });
  const result = checkArchitectureBoundaries({ rootDir: root });
  assert.equal(result.status, "pass");
  assert.equal(result.sharedGlobals, undefined);
  assert.equal(result.openItems, undefined);
  assert.deepEqual(result.verdict.reportOnlyOpen, []);
});

test("C85W1-03 measureArchitecture preserves unconfirmed-boundary-edge in verdict.reportOnlyOpen with and without other report-only classes", () => {
  const plainRoot = fixture({ files: sharedGlobalFiles("globalThis.App.store = {};\n", "const s = globalThis.App.store.get();\nexport { s };\n") });
  const plainMeasured = measureArchitecture({ rootDir: plainRoot });
  assert.equal(plainMeasured.status, "unverified");
  assert.deepEqual(plainMeasured.verdict.reportOnlyOpen.map((entry) => entry.classId), ["unconfirmed-boundary-edge"]);

  const model = JSON.stringify({ schema: "pipeline.fitness-model.v1", profileId: "p", revision: 1, modules: ["app", "lib"], allowedBoundaryCrossings: [], sizeBudgets: { maxFileLines: 1, maxModuleLines: 1 } });
  const bigBlob = `${"x".repeat(33 * 1024)}\n`;
  const combinedRoot = fixture({
    files: {
      ...sharedGlobalFiles("globalThis.App.store = {};\n// line 2\n", "const s = globalThis.App.store.get();\nexport { s };\n"),
      "architecture/fitness-model.json": model,
      "src/lib/big.mjs": `export const big = ${JSON.stringify(bigBlob)};\n`,
    },
  });
  const combined = measureArchitecture({ rootDir: combinedRoot });
  assert.equal(combined.status, "unverified");
  assert.deepEqual(combined.verdict.reportOnlyOpen.map((entry) => entry.classId), ["unconfirmed-boundary-edge", "size-budget", "context-cost"]);
});

test("C91-5a multi-module repo with 0 analyzable edges reports edgeCoverage zero-edges-unverified and warns explicitly while preserving Not seen", () => {
  const zeroRoot = fixture({
    modules: { app: ["src/app/**"], lib: ["src/lib/**"], ui: ["src/ui/**"] },
    deps: { app: ["lib"], ui: ["app"] },
    files: {
      "src/app/main.js": "function initApp() { return 1; }\n",
      "src/lib/store.js": "function createStore() { return {}; }\n",
      "src/ui/view.js": "function renderView() { return null; }\n",
    },
  });
  const result = checkArchitectureBoundaries({ rootDir: zeroRoot });
  assert.equal(result.status, "unverified");
  assert.equal(exitCodeForBoundaryCheck(result), 0);
  assert.equal(result.edgeCoverage, "zero-edges-unverified");
  assert.equal(result.openItems[0].kind, "unconfirmed-boundary-edge");
  assert.equal(result.verdict.reportOnlyOpen[0].classId, "unconfirmed-boundary-edge");
  const run = spawnSync(process.execPath, [SCRIPT, "--root", zeroRoot], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /0 import\/script edges analyzed across 3 modules; global\/runtime wiring was NOT verified/u);
  assert.match(run.stdout, /Not seen: runtime or browser globals/u);

  const edgeRoot = fixture({
    files: {
      "src/app/main.mjs": 'import "../lib/store.mjs";\n',
      "src/lib/store.mjs": "export const s = 1;\n",
    },
  });
  assert.equal(checkArchitectureBoundaries({ rootDir: edgeRoot }).edgeCoverage, undefined);

  const singleRoot = fixture({
    modules: { app: ["src/app/**"] },
    deps: {},
    files: { "src/app/main.js": "function initApp() { return 1; }\n" },
  });
  assert.equal(checkArchitectureBoundaries({ rootDir: singleRoot }).edgeCoverage, undefined);
});

test("C93-W2-5 (GAP-11): zeroEdges with declared allowedDependencies sets status unverified (exit 0) with unconfirmed-boundary-edge reportOnlyOpen and openItems, while independent-modules and single-module stay pass", () => {
  const declaredDepsZeroRoot = fixture({
    modules: { app: ["src/app/**"], lib: ["src/lib/**"] },
    deps: { app: ["lib"] },
    files: {
      "src/app/main.js": "function initApp() { return 1; }\n",
      "src/lib/store.js": "function createStore() { return {}; }\n",
    },
  });
  const declaredRes = checkArchitectureBoundaries({ rootDir: declaredDepsZeroRoot });
  assert.equal(declaredRes.status, "unverified", JSON.stringify(declaredRes));
  assert.equal(exitCodeForBoundaryCheck(declaredRes), 0);
  assert.equal(declaredRes.edgeCoverage, "zero-edges-unverified");
  assert.equal(declaredRes.verdict.verdict, "unverified");
  assert.equal(declaredRes.verdict.reportOnlyOpen.length, 1);
  assert.equal(declaredRes.verdict.reportOnlyOpen[0].classId, "unconfirmed-boundary-edge");
  assert.equal(declaredRes.verdict.reportOnlyOpen[0].open, 1);
  assert.match(declaredRes.verdict.reportOnlyOpen[0].detail, /0 import\/script edges/u);
  assert.match(declaredRes.verdict.reportOnlyOpen[0].detail, /declared dependencies/u);
  assert.equal(declaredRes.openItems.length, 1);
  assert.equal(declaredRes.openItems[0].kind, "unconfirmed-boundary-edge");
  assert.match(declaredRes.openItems[0].detail, /0 import\/script edges/u);
  assert.match(declaredRes.openItems[0].detail, /declared dependencies/u);

  const measured = measureArchitecture({ rootDir: declaredDepsZeroRoot });
  assert.equal(measured.status, "unverified");
  assert.equal(measured.verdict.reportOnlyOpen[0].classId, "unconfirmed-boundary-edge");

  const cliRun = spawnSync(process.execPath, [SCRIPT, "--root", declaredDepsZeroRoot], { encoding: "utf8" });
  assert.equal(cliRun.status, 0, cliRun.stderr);
  assert.match(cliRun.stdout, /unverified/u);
  assert.match(cliRun.stdout, /0 import\/script edges analyzed across 2 modules/u);

  const independentRoot = fixture({
    modules: { app: ["src/app/**"], lib: ["src/lib/**"] },
    deps: {},
    files: {
      "src/app/main.js": "function initApp() { return 1; }\n",
      "src/lib/store.js": "function createStore() { return {}; }\n",
    },
  });
  const independentRes = checkArchitectureBoundaries({ rootDir: independentRoot });
  assert.equal(independentRes.status, "pass");
  assert.equal(exitCodeForBoundaryCheck(independentRes), 0);
  assert.equal(independentRes.edgeCoverage, "zero-edges-unverified");
  assert.equal(independentRes.openItems, undefined);
  assert.deepEqual(independentRes.verdict.reportOnlyOpen, []);

  const singleRoot = fixture({
    modules: { app: ["src/app/**"] },
    deps: {},
    files: { "src/app/main.js": "function initApp() { return 1; }\n" },
  });
  const singleRes = checkArchitectureBoundaries({ rootDir: singleRoot });
  assert.equal(singleRes.status, "pass");
  assert.equal(singleRes.edgeCoverage, undefined);
  assert.equal(singleRes.openItems, undefined);
  assert.deepEqual(singleRes.verdict.reportOnlyOpen, []);
});

// C104-S2 (AC-264): exempt e2e/ directory and unowned root tooling configs from unowned-path while preserving out-of-repo escape checks, explicit ownership, legacy exceptions, and HTML comment script extraction.
test("C104-S2 e2e/ directory files are classified as tests: 0 violations for e2e helpers/smoke/setup, forbidden-dependency on out-of-repo escape", () => {
  const baseFiles = {
    "src/app/main.mjs": 'import "../lib/x.mjs";\n',
    "src/lib/x.mjs": "export {};\n",
  };
  const e2ePass = checkArchitectureBoundaries({
    rootDir: fixture({
      files: {
        ...baseFiles,
        "e2e/helpers.mjs": 'import "../src/app/main.mjs";\n',
        "e2e/smoke.mjs": 'import "./helpers.mjs";\nimport "../src/lib/x.mjs";\n',
        "e2e/setup.ts": lines(DEFAULT_LINE_BOUND + 5),
      },
    }),
  });
  assert.equal(e2ePass.status, "pass", JSON.stringify(e2ePass.violations));
  assert.deepEqual(rules(e2ePass), []);

  const e2eEscape = checkArchitectureBoundaries({
    rootDir: fixture({
      files: {
        ...baseFiles,
        "e2e/escape.mjs": 'import "../../outside.mjs";\n',
      },
    }),
  });
  assert.deepEqual(rules(e2eEscape), [["forbidden-dependency", "e2e/escape.mjs", "../outside.mjs"]]);
  assert.equal(e2eEscape.violations[0].module, null);
});

test("C104-S2 unowned root tooling configs yield 0 violations while nested configs, root source files, out-of-repo escapes, explicit ownership, and legacy exceptions keep strict rules", () => {
  const baseFiles = {
    "src/app/main.mjs": 'import "../lib/x.mjs";\n',
    "src/lib/x.mjs": "export {};\n",
  };
  const configsPass = checkArchitectureBoundaries({
    rootDir: fixture({
      files: {
        ...baseFiles,
        "vite.config.mjs": 'import "./src/app/main.mjs";\nexport default {};\n',
        "vitest.config.ts": "export default {};\n",
        "playwright.config.mjs": "export default {};\n",
        "eslint.config.mjs": "export default [];\n",
        ".eslintrc.cjs": "module.exports = {};\n",
        ".prettierrc.js": "module.exports = {};\n",
      },
    }),
  });
  assert.equal(configsPass.status, "pass", JSON.stringify(configsPass.violations));
  assert.deepEqual(rules(configsPass), []);

  const strictUnowned = checkArchitectureBoundaries({
    rootDir: fixture({
      files: {
        ...baseFiles,
        "src/app.config.js": "export default {};\n",
        "server.mjs": "export {};\n",
        "app.js": "export {};\n",
      },
    }),
  });
  assert.deepEqual(rules(strictUnowned), [
    ["unowned-path", "app.js", null],
    ["unowned-path", "server.mjs", null],
    ["unowned-path", "src/app.config.js", null],
  ]);

  const configEscape = checkArchitectureBoundaries({
    rootDir: fixture({
      files: {
        ...baseFiles,
        "vite.config.mjs": 'import "../outside.mjs";\n',
      },
    }),
  });
  assert.deepEqual(rules(configEscape), [["forbidden-dependency", "vite.config.mjs", "../outside.mjs"]]);
  assert.equal(configEscape.violations[0].module, null);

  const ownedConfig = checkArchitectureBoundaries({
    rootDir: fixture({
      modules: { app: ["src/app/**", "vite.config.mjs"], lib: ["src/lib/**"] },
      deps: { app: [] },
      files: {
        "src/app/main.mjs": "export {};\n",
        "src/lib/x.mjs": "export {};\n",
        "vite.config.mjs": 'import "./src/lib/x.mjs";\n',
      },
    }),
  });
  assert.deepEqual(rules(ownedConfig), [["forbidden-dependency", "vite.config.mjs", "src/lib/x.mjs"]]);
  assert.equal(ownedConfig.violations[0].module, "app");

  const ambiguousConfig = checkArchitectureBoundaries({
    rootDir: fixture({
      modules: { app: ["src/app/**", "vite.config.mjs"], infra: ["vite.config.mjs"], lib: ["src/lib/**"] },
      files: { ...baseFiles, "vite.config.mjs": "export default {};\n" },
    }),
  });
  assert.deepEqual(rules(ambiguousConfig), [["ambiguous-ownership", "vite.config.mjs", null]]);
  assert.equal(ambiguousConfig.violations[0].module, "app, infra");

  const legacyExcepted = checkArchitectureBoundaries({
    rootDir: fixture({
      files: { ...baseFiles, "vite.config.mjs": "export default {};\n" },
      policy: {
        schema: BOUNDARY_POLICY_SCHEMA,
        exceptions: [{ rule: "unowned-path", path: "vite.config.mjs", reason: "legacy exception" }],
      },
    }),
  });
  assert.equal(legacyExcepted.status, "pass");
  assert.equal(legacyExcepted.counts.excepted, 1);
  assert.deepEqual(legacyExcepted.staleExceptions ?? [], []);
});

test("C104-S2 extractScriptSources ignores script tags inside HTML comments", () => {
  const html = '<!-- <script src="ignored.js"></script> -->\n<!--\n<script src="ignored-multiline.js"></script>\n-->\n<script src="kept.js"></script>\n';
  assert.deepEqual(extractScriptSources(html), ["kept.js"]);
});

test("C114 P1-D: non-test files at 90%-100% of lineBound emit non-blocking lineBoundWarnings in check, CLI, and Verify adapter while test files and <=89% files stay silent", () => {
  const root = fixture({
    policy: { schema: BOUNDARY_POLICY_SCHEMA, lineBound: 100 },
    files: {
      "src/app/main.mjs": `import "../lib/x.mjs";\n${lines(91)}`,
      "src/app/main.test.mjs": lines(98),
      "src/lib/x.mjs": lines(89),
    },
  });
  const checked = checkArchitectureBoundaries({ rootDir: root });
  assert.equal(checked.status, "pass");
  assert.equal(exitCodeForBoundaryCheck(checked), 0);
  assert.deepEqual(checked.lineBoundWarnings, [{ file: "src/app/main.mjs", module: "app", lines: 92, lineBound: 100, remaining: 8 }]);
  const cli = spawnSync(process.execPath, [SCRIPT, "--root", root], { encoding: "utf8" });
  assert.equal(cli.status, 0, cli.stderr);
  assert.match(cli.stdout, /warning \(approaching line bound\): src\/app\/main\.mjs has 92\/100 lines \(8 remaining/u);
  assert.doesNotMatch(cli.stdout, /main\.test\.mjs/u);
  const adapter = spawnSync(process.execPath, ["--input-type=module", "-e", `const check = await import(${JSON.stringify(pathToFileURL(SCRIPT).href)}); process.exitCode = check.runConsumerVerifyCheck("architecture");`], { cwd: root, encoding: "utf8" });
  assert.equal(adapter.status, 0, adapter.stderr);
  assert.match(adapter.stderr, /warning \(approaching line bound\): src\/app\/main\.mjs has 92\/100 lines/u);

  const quietRoot = fixture({ policy: { schema: BOUNDARY_POLICY_SCHEMA, lineBound: 100 }, files: { "src/app/main.mjs": lines(50), "src/lib/x.mjs": lines(10) } });
  const quiet = checkArchitectureBoundaries({ rootDir: quietRoot });
  assert.equal(Object.hasOwn(quiet, "lineBoundWarnings"), false, "no approaching files means no lineBoundWarnings key");
});
