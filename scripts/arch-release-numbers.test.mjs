// SPDX-License-Identifier: SUL-1.0
// Tests of scripts/arch-release-numbers.mjs (candidate 33, REL-1, AC-108): the eight architecture numbers of the remediation plan D.6 as
// one reproducible output, and the honest-wording rule printed under them. Each case builds a real Git fixture and runs the real script.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("./arch-release-numbers.mjs", import.meta.url));
const roots = [];
after(() => { for (const root of roots) rmSync(root, { recursive: true, force: true }); });

const lines = (count) => `${Array.from({ length: count }, (_unused, index) => `// ${index}`).join("\n")}\n`;
const concept = (id, owned, deps = []) => `---\ntype: Governed Module\nid: ${id}\nresponsibility: ${id} module\nnonResponsibilities: []\nownedPaths:\n${owned.map((entry) => `  - ${entry}`).join("\n")}\npublicContracts: []\nallowedDependencies:${deps.length ? `\n${deps.map((dep) => `  - ${dep}`).join("\n")}` : " []"}\nauthorityEffects: []\nverificationEntryPoints: []\nadrReferences: []\n---\n\n# ${id}\n`;

// A tree shaped like the plugin: one module owns plugins/**, another owns extra/** and is not allowed to import it.
function fixture({ map = true, fitness = true, files = {}, exceptions = [] } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "arch-release-"));
  roots.push(root);
  const write = (rel, text) => { mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); writeFileSync(path.join(root, rel), text); };
  if (map) {
    write("architecture/map/index.md", "# Map\n");
    write("architecture/map/core.md", concept("core", ["plugins/**"]));
    write("architecture/map/extra.md", concept("extra", ["extra/**"]));
    write("architecture/boundary-policy.json", JSON.stringify({ schema: "pipeline.architecture-boundary-policy.v1", exceptions }));
  }
  if (fitness) write("architecture/fitness-model.json", JSON.stringify({ modules: [{ id: "core" }] }));
  for (const [rel, text] of Object.entries(files)) write(rel, text);
  const git = (...args) => assert.equal(spawnSync("git", args, { cwd: root, encoding: "utf8" }).status, 0, args.join(" "));
  git("init", "-q");
  git("add", "-A");
  return root;
}

// The import statements of the fixture files are built here, so that this file holds no literal import of its own that the boundary check would read as one.
const imp = (spec) => `${["im", "port"].join("")} ${JSON.stringify(spec)};\n`;
const P = "plugins/pipeline-core";
const BASE_FILES = {
  // lib -> scripts (counted), scripts -> lib: the folder pair lib <-> scripts imports itself both ways
  [`${P}/lib/a.mjs`]: `${imp("../scripts/s.mjs")}export {};\n`,
  [`${P}/scripts/s.mjs`]: `${imp("../lib/a.mjs")}export {};\n`,
  // lib/guard -> hooks (counted)
  [`${P}/lib/guard/g.mjs`]: `${imp("../../hooks/h.mjs")}export {};\n`,
  [`${P}/hooks/h.mjs`]: "export {};\n",
  // never counted: a test file, a fixture helper and a test helper of lib importing scripts/ or hooks/
  [`${P}/lib/a.test.mjs`]: imp("../scripts/s.mjs"),
  [`${P}/lib/some-fixture.mjs`]: imp("../hooks/h.mjs"),
  [`${P}/lib/test-helper.mjs`]: imp("../hooks/h.mjs"),
  // a pair that exists only through a test file: hooks <-> lib/guard
  [`${P}/hooks/h.test.mjs`]: imp("../lib/guard/g.mjs"),
  // size: two over the bound (one inside its ratchet, one past it), a test file over the bound is not counted
  [`${P}/lib/big.mjs`]: lines(1001),
  [`${P}/lib/big2.mjs`]: lines(1200),
  [`${P}/lib/huge.test.mjs`]: lines(1500),
  // one unowned path and one forbidden dependency (extra -> core is not allowed)
  "loose/x.mjs": "export {};\n",
  "extra/e.mjs": imp("../plugins/pipeline-core/lib/a.mjs"),
};
const EXCEPTIONS = [
  { rule: "over-line-bound", path: `${P}/lib/big.mjs`, maxLines: 1001, reason: "fixture" },
  { rule: "over-line-bound", path: `${P}/lib/big2.mjs`, maxLines: 1100, reason: "fixture" },
];

const run = (root, ...args) => spawnSync(process.execPath, [SCRIPT, root, ...args], { encoding: "utf8" });
const json = (root) => { const r = run(root, "--json"); assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout); };
const row = (report, id) => report.rows.find((entry) => entry.id === id);

test("REL1-01 the output has all eight rows of D.6, each with the command that produced it, and the measured values", () => {
  const report = json(fixture({ files: BASE_FILES, exceptions: EXCEPTIONS }));
  assert.deepEqual(report.rows.map((entry) => entry.id), [1, 2, 3, 4, 5, 6, 7, 8]);
  for (const entry of report.rows) {
    assert.equal(entry.produced, true, `row ${entry.id}`);
    assert.match(entry.command, /arch-release-numbers\.mjs/u, `row ${entry.id} names its command`);
  }
  assert.deepEqual(row(report, 1).values, { files: 2, lines: 2201, bound: 1000 }, "a test file over the bound is not counted");
  assert.deepEqual(row(report, 2).values, { files: 1 }, "only the file past its accepted maxLines");
  assert.deepEqual(row(report, 3).values, { all: 2, overLine: 2 });
  assert.equal(row(report, 4).values.edges, 2, "lib -> scripts and lib/guard -> hooks; the test file, the fixture and the test helper are not counted");
  assert.equal(row(report, 4).values.files, 2);
  assert.deepEqual(row(report, 5).values, { pairs: 1, pairsWithTests: 2 });
  assert.deepEqual(row(report, 6).values, { paths: 1 });
  assert.deepEqual(row(report, 7).values, { findings: 1 });
  assert.deepEqual(row(report, 8).values, { map: 2, fitnessModel: 1, equal: false });
  assert.match(row(report, 8).note, /no check compares/u);
});

test("REL1-06 row 5 leaves out the test-support names the way row 4 does, so a pair held only by fixture files is not counted (C33-O1)", () => {
  const files = {
    ...BASE_FILES,
    // a pair lib <-> extra-folder that exists only through test-support files of lib: a *.fixture.<ext> file and a test-*-fixture.<ext> file
    [`${P}/lib/p.fixture.mjs`]: `${imp("../tools/t.mjs")}export {};\n`,
    [`${P}/lib/test-q-fixture.mjs`]: `${imp("../tools/u.mjs")}export {};\n`,
    [`${P}/tools/t.mjs`]: `${imp("../lib/p.fixture.mjs")}export {};\n`,
    [`${P}/tools/u.mjs`]: `${imp("../lib/test-q-fixture.mjs")}export {};\n`,
  };
  const report = json(fixture({ files, exceptions: EXCEPTIONS }));
  assert.deepEqual(row(report, 5).values, { pairs: 1, pairsWithTests: 3 }, "the lib <-> tools pair is held only by test-support files: counted with test files, not without");
  assert.equal(row(report, 4).values.edges, 2, "row 4 is unchanged");
  assert.deepEqual(row(json(fixture({ files: BASE_FILES, exceptions: EXCEPTIONS })), 5).values, { pairs: 1, pairsWithTests: 2 }, "a tree without test-support names reads as before");
});

test("REL1-02 the markdown output lists the eight rows and the wording lines, and reading changes nothing", () => {
  const root = fixture({ files: BASE_FILES, exceptions: EXCEPTIONS });
  const before = spawnSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" }).stdout;
  const result = run(root);
  assert.equal(result.status, 0, result.stderr);
  for (let id = 1; id <= 8; id += 1) assert.match(result.stdout, new RegExp(`^\\| ${id} \\|`, "mu"), `row ${id} is in the table`);
  assert.match(result.stdout, /layering restored: not supported/u);
  assert.match(result.stdout, /modular: not supported/u);
  assert.equal(spawnSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" }).stdout, before, "the script wrote no file");
  assert.ok(!result.stdout.includes(root), "the output carries no absolute path");
});

test("REL1-03 a number that cannot be produced says so instead of printing zero", () => {
  const noMap = json(fixture({ map: false, fitness: false, files: BASE_FILES }));
  assert.equal(noMap.rows.length, 8);
  for (const entry of noMap.rows.filter((one) => one.id !== 8)) {
    assert.equal(entry.produced, false, `row ${entry.id}`);
    assert.match(entry.reason, /not-applicable|no architecture map/u, `row ${entry.id}`);
    assert.equal(entry.values, undefined, `row ${entry.id} carries no number`);
  }
  assert.equal(noMap.wording.layeringRestored.supported, false, "an unproduced edge count never supports the claim");
  assert.equal(noMap.wording.exampleOfRequiredArchitecture.supported, false);
  const noFitness = json(fixture({ fitness: false, files: BASE_FILES, exceptions: EXCEPTIONS }));
  assert.equal(row(noFitness, 8).produced, false, "the pair of module counts needs both halves");
  assert.match(row(noFitness, 8).reason, /fitness model/u);
  assert.equal(row(noFitness, 1).produced, true, "the other rows are unaffected");
});

test("REL1-04 the honest wording: 'layering restored' only at zero edges, 'modular' never, the remaining files by size", () => {
  const withEdges = json(fixture({ files: BASE_FILES, exceptions: EXCEPTIONS }));
  assert.equal(withEdges.wording.layeringRestored.supported, false);
  assert.match(run(fixture({ files: BASE_FILES, exceptions: EXCEPTIONS })).stdout, /layering restored: not supported \(2 /u);
  assert.equal(withEdges.wording.modular.supported, false);
  assert.equal(withEdges.wording.exampleOfRequiredArchitecture.supported, false, "two files are over the bound");
  assert.deepEqual(withEdges.remaining, [{ file: `${P}/lib/big2.mjs`, lines: 1200 }, { file: `${P}/lib/big.mjs`, lines: 1001 }]);

  const clean = { ...BASE_FILES };
  for (const key of [`${P}/lib/a.mjs`, `${P}/lib/guard/g.mjs`, `${P}/lib/some-fixture.mjs`, `${P}/lib/test-helper.mjs`, `${P}/lib/a.test.mjs`, `${P}/lib/big.mjs`, `${P}/lib/big2.mjs`]) delete clean[key];
  const restored = fixture({ files: clean });
  const report = json(restored);
  assert.equal(row(report, 4).values.edges, 0);
  assert.equal(report.wording.layeringRestored.supported, true);
  assert.equal(report.wording.modular.supported, false, "no module-layer check exists, so this stays unsupported at zero edges");
  assert.equal(report.wording.exampleOfRequiredArchitecture.supported, true, "no file is over the bound");
  assert.deepEqual(report.remaining, []);
  assert.match(run(restored).stdout, /layering restored: supported/u);
});

test("REL1-05 the remaining files are sorted by lines, largest first, and capped at twenty", () => {
  const files = { ...BASE_FILES };
  for (let index = 0; index < 22; index += 1) files[`${P}/lib/many${String(index).padStart(2, "0")}.mjs`] = lines(1002 + index);
  const report = json(fixture({ files, exceptions: EXCEPTIONS }));
  assert.equal(row(report, 1).values.files, 24);
  assert.equal(report.remaining.length, 20);
  const sizes = report.remaining.map((entry) => entry.lines);
  assert.deepEqual(sizes, [...sizes].sort((a, b) => b - a));
  assert.equal(sizes[0], 1200, "big2 is the largest file");
  assert.match(run(fixture({ files, exceptions: EXCEPTIONS })).stdout, /4 more/u, "the cap is stated, not silent");
});
