// SPDX-License-Identifier: SUL-1.0
// C71 G (ADR-0119 addendum 2026-11-29, AC-264): the static product-write scan of the admitted `node scratch/<name>.mjs`.
// Plain node:test file; fixtures are real files in a private temp project root, nothing is executed.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  SCRATCH_SCRIPT_PRODUCT_WRITE_CODE,
  SCRATCH_SCRIPT_WRITE_LANE,
  UNRESOLVED_WRITE_PLACEHOLDER,
  scanScratchScriptText,
  scratchScriptProductWrite,
  scratchScriptWriteOutcome,
} from "./scratch-script-write-scan.mjs";

const root = realpathSync(mkdtempSync(join(tmpdir(), "scratch-write-scan-")));
test.after(() => rmSync(root, { recursive: true, force: true }));
const scan = (text) => scanScratchScriptText(text, root, "scratch/x.mjs").candidates;
const put = (rel, text) => { const file = join(root, rel); mkdirSync(join(file, ".."), { recursive: true }); writeFileSync(file, text); return file; };

test("every write API with a product path literal names that path", () => {
  for (const [text, expected] of [
    [`appendFileSync("app/core/family.js", "x");`, "app/core/family.js"],
    [`fs.writeFileSync("./src/a.ts", "x");`, "src/a.ts"],
    [`await fsp.writeFile('src/a.ts', "x");`, "src/a.ts"],
    [`fs.promises.appendFile(\`src/a.ts\`, "x");`, "src/a.ts"],
    [`rmSync("src", { recursive: true });`, "src"],
    [`rmdirSync("src");`, "src"],
    [`unlinkSync("src/a.ts");`, "src/a.ts"],
    [`mkdirSync("app/new", { recursive: true });`, "app/new"],
    [`truncateSync("src/a.ts");`, "src/a.ts"],
    [`createWriteStream("app/out.log");`, "app/out.log"],
    [`symlinkSync("scratch/a", "app/link");`, "app/link"],
    [`chmodSync("src/run.sh", 0o755);`, "src/run.sh"],
  ]) assert.deepEqual(scan(text), [expected], text);
});

test("rename writes both paths, copy writes only its destination", () => {
  assert.deepEqual(scan(`renameSync("scratch/draft.js", "app/a.js");`), ["app/a.js"]);
  assert.deepEqual(scan(`renameSync("app/a.js", "scratch/old.js");`), ["app/a.js"]);
  assert.deepEqual(scan(`copyFileSync("app/a.js", "scratch/a.copy.js");`), []);
  assert.deepEqual(scan(`cpSync("scratch/a", "app/a", { recursive: true });`), ["app/a"]);
});

test("a read-only script and a scratch-only writer name no candidate", () => {
  assert.deepEqual(scan(`console.log(readFileSync("app/a.js", "utf8"), readdirSync("app"), statSync("src"));`), []);
  assert.deepEqual(scan(`writeFileSync("scratch/out.json", readFileSync("app/a.js", "utf8"));`), []);
  assert.deepEqual(scan(`mkdirSync("scratch/a/b", { recursive: true }); rmSync("scratch/a", { recursive: true });`), []);
  assert.deepEqual(scan(`writeFileSync("scratch/../scratch/a.json", "x"); writeFileSync("./scratch/b.json", "x");`), []);
});

test("traversal out of scratch/ is a product path", () => {
  assert.deepEqual(scan(`writeFileSync("scratch/../src/a.js", "x");`), ["src/a.js"]);
  assert.deepEqual(scan(`writeFileSync("scratch/../../outside.js", "x");`), ["../outside.js"]);
  assert.deepEqual(scan(`writeFileSync("scratch\\\\..\\\\src\\\\a.js", "x");`), ["src/a.js"]);
});

test("absolute paths are read against the project root", () => {
  assert.deepEqual(scan(`writeFileSync(${JSON.stringify(join(root, "src", "a.js"))}, "x");`), ["src/a.js"]);
  assert.deepEqual(scan(`writeFileSync(${JSON.stringify(join(root, "scratch", "a.json"))}, "x");`), []);
  assert.deepEqual(scan(`writeFileSync("/tmp/elsewhere/a.json", "x");`), []);
});

test("a path the scan cannot resolve is refused through the placeholder, which lies under no exempt prefix", () => {
  assert.ok(!/^(?:docs|specs|backlog|scratch|\.claude)\//u.test(UNRESOLVED_WRITE_PLACEHOLDER));
  for (const text of [
    `writeFileSync(process.argv[2], "x");`,
    `writeFileSync(name, "x");`,
    `writeFileSync("scratch/" + name, "x");`,
    "writeFileSync(`scratch/${name}.json`, \"x\");",
    `writeFileSync(join(root, "scratch", "a.json"), "x");`,
    `writeFileSync(getTarget(), "x");`,
    `writeFileSync();`,
    `writeFileSync("scratch/a.json"`,
  ]) assert.deepEqual(scan(text), [UNRESOLVED_WRITE_PLACEHOLDER], text);
});

test("a name bound once to a literal is followed; a reassigned or twice-declared name is not", () => {
  assert.deepEqual(scan(`const out = "scratch/r.json";\nwriteFileSync(out, "x");`), []);
  assert.deepEqual(scan(`const target = "app/a.js";\nwriteFileSync(target, "x");`), ["app/a.js"]);
  assert.deepEqual(scan(`const base = "scratch";\nconst out = base + "/r.json";\nwriteFileSync(out, "x");`), []);
  assert.deepEqual(scan(`let out = "scratch/r.json";\nout = process.argv[2];\nwriteFileSync(out, "x");`), [UNRESOLVED_WRITE_PLACEHOLDER]);
  assert.deepEqual(scan(`const out = "scratch/r.json";\nfunction f() { const out = "app/a.js"; }\nwriteFileSync(out, "x");`), [UNRESOLVED_WRITE_PLACEHOLDER]);
});

test("path.join and path.resolve of literals, the working directory and the script's own directory are resolved", () => {
  assert.deepEqual(scan(`writeFileSync(join(process.cwd(), "scratch", "r.json"), "x");`), []);
  assert.deepEqual(scan(`writeFileSync(path.join(__dirname, "r.json"), "x");`), []);
  assert.deepEqual(scan(`writeFileSync(path.resolve(import.meta.dirname, "a", "r.json"), "x");`), []);
  assert.deepEqual(scan(`writeFileSync(join(__dirname, "..", "src", "a.js"), "x");`), ["src/a.js"]);
  assert.deepEqual(scan(`writeFileSync(resolve("app", "a.js"), "x");`), ["app/a.js"]);
  assert.deepEqual(scan(`const root = process.cwd();\nwriteFileSync(join(root, "app", "a.js"), "x");`), ["app/a.js"]);
});

test("open counts as a write only with a write flag; an unreadable flag counts as a write", () => {
  assert.deepEqual(scan(`openSync("app/a.js");`), []);
  assert.deepEqual(scan(`openSync("app/a.js", "r");`), []);
  assert.deepEqual(scan(`fs.open("app/a.js", (error, fd) => {});`), []);
  for (const flag of ['"w"', '"a"', '"r+"', '"wx"', "constants.O_WRONLY | constants.O_CREAT", "1"]) assert.deepEqual(scan(`openSync("app/a.js", ${flag});`), ["app/a.js"], flag);
  assert.deepEqual(scan(`openSync("app/a.js", mode);`), ["app/a.js"]);
  assert.deepEqual(scan(`const flags = "a";\nopenSync("app/a.js", flags);`), ["app/a.js"]);
});

test("an alias, a renamed destructure and a bracket call still count", () => {
  assert.deepEqual(scan(`import { writeFileSync as put } from "node:fs";\nput("app/a.js", "x");`), ["app/a.js"]);
  assert.deepEqual(scan(`const { rmSync: remove } = require("node:fs");\nremove("app/a.js");`), ["app/a.js"]);
  assert.deepEqual(scan(`const put = fs.writeFileSync;\nput("app/a.js", "x");`), ["app/a.js"]);
  assert.deepEqual(scan(`fs["writeFileSync"]("app/a.js", "x");`), ["app/a.js"]);
});

test("a child_process call is a write API with a path the scan cannot resolve", () => {
  assert.deepEqual(scan(`import { execSync } from "node:child_process";\nexecSync("git status");`), [UNRESOLVED_WRITE_PLACEHOLDER]);
  assert.deepEqual(scan(`const cp = require("child_process");`), [UNRESOLVED_WRITE_PLACEHOLDER]);
  assert.deepEqual(scan(`execFileSync("git", ["log"]);`), [UNRESOLVED_WRITE_PLACEHOLDER]);
  assert.deepEqual(scan(`console.log("child processes are not used");`), []);
});

test("a write API named in a comment is still read as one (stated over-refusal, fail-closed)", () => {
  assert.deepEqual(scan(`// do not writeFileSync("app/a.js")\nconsole.log(1);`), ["app/a.js"]);
});

test("names that merely contain an API name are not write calls", () => {
  assert.deepEqual(scan(`readFileSync("a"); const form = "x"; formatSync("a"); myrm("a"); process.stdout.write("a"); console.log(rename);`), []);
});

test("the notes name the finding and are bounded", () => {
  const found = scanScratchScriptText(`writeFileSync("app/a.js", "x");\nappendFileSync(process.argv[2], "x");`, root, "scratch/x.mjs");
  assert.deepEqual(found.candidates, ["app/a.js", UNRESOLVED_WRITE_PLACEHOLDER]);
  assert.match(found.notes[0], /writeFile writes "app\/a\.js", outside scratch\//u);
  assert.match(found.notes[1], /cannot resolve to scratch\//u);
  const many = scanScratchScriptText(Array.from({ length: 40 }, (_, i) => `writeFileSync("app/f${i}.js", "x");`).join("\n"), root, "scratch/x.mjs");
  assert.ok(many.candidates.length <= 12 && many.notes.length <= 4);
});

test("the bounded reader: a missing script runs nothing; an oversized, linked, non-regular or outside script is refused fail-closed", () => {
  assert.equal(scratchScriptProductWrite("scratch/not-there.mjs", root), null);
  put("scratch/ok.mjs", `writeFileSync("scratch/a.json", "x");\n`);
  assert.equal(scratchScriptProductWrite("scratch/ok.mjs", root), null);
  put("scratch/big.mjs", `// ${"x".repeat(256 * 1024 + 1)}\n`);
  symlinkSync(join(root, "scratch", "ok.mjs"), join(root, "scratch", "link.mjs"));
  mkdirSync(join(root, "scratch", "dir.mjs"), { recursive: true });
  for (const name of ["big", "link", "dir"]) {
    const found = scratchScriptProductWrite(`scratch/${name}.mjs`, root);
    assert.deepEqual(found?.candidates, [UNRESOLVED_WRITE_PLACEHOLDER], name);
    assert.match(found.notes[0], /fail-closed/u, name);
  }
  assert.match(scratchScriptProductWrite("scratch/big.mjs", root).notes[0], /larger than 262144 bytes/u);
  assert.match(scratchScriptProductWrite("scratch/link.mjs", root).notes[0], /symbolic link/u);
  assert.deepEqual(scratchScriptProductWrite("../outside.mjs", root)?.candidates, [UNRESOLVED_WRITE_PLACEHOLDER]);
});

// ---- the lane's use: the dev-plan gate decides which refusal (or none) applies ------------------------------------------------------------
const MANIFEST = (mode) => `schema: pipeline.manifest.v0\ngates:\n  dev-plan:\n    mode: ${mode}\n    type: human\n`;
function project(name, { mode = "blocking", state = { schema: "pipeline.state.v0" }, manifest = true } = {}) {
  const dir = join(root, name);
  mkdirSync(join(dir, ".claude"), { recursive: true });
  mkdirSync(join(dir, "scratch"), { recursive: true });
  if (manifest) writeFileSync(join(dir, ".claude", "pipeline.yaml"), MANIFEST(mode));
  if (state !== null) writeFileSync(join(dir, ".claude", "pipeline-state.json"), JSON.stringify(state));
  writeFileSync(join(dir, "scratch", "product.mjs"), `appendFileSync("app/core/family.js", "x");\n`);
  writeFileSync(join(dir, "scratch", "docs.mjs"), `writeFileSync("docs/note.md", "x");\n`);
  writeFileSync(join(dir, "scratch", "clean.mjs"), `writeFileSync("scratch/a.json", "x");\n`);
  return dir;
}
const FEATURE_STATE = { schema: "pipeline.state.v0", activeFeature: { id: "feature-g", planPath: "specs/feature-g/prd.md", phase: "design" } };

test("lane use: no manifest or a gate that is off admit as before; no Pipeline State is left to the shared decision, which admits it", () => {
  for (const dir of [project("no-manifest", { manifest: false }), project("gate-off", { mode: "off" })]) {
    assert.deepEqual(scratchScriptWriteOutcome("scratch/product.mjs", dir), { block: null, targets: [] }, dir);
  }
  const noState = scratchScriptWriteOutcome("scratch/product.mjs", project("no-state", { state: null }));
  assert.equal(noState.block, null);
  assert.equal(noState.targets.length, 1);
});

test("lane use: with no active feature the candidates go to the shared product-path decision, with the finding as a note", () => {
  const dir = project("no-feature");
  const outcome = scratchScriptWriteOutcome("scratch/product.mjs", dir);
  assert.equal(outcome.block, null);
  assert.deepEqual(outcome.targets.map(({ candidate, lane }) => [candidate, lane]), [["app/core/family.js", SCRATCH_SCRIPT_WRITE_LANE]]);
  assert.match(outcome.targets[0].note, /^The admitted scratch script "scratch\/product\.mjs" appendFile writes "app\/core\/family\.js", outside scratch\/\.$/u);
  assert.deepEqual(scratchScriptWriteOutcome("scratch/clean.mjs", dir), { block: null, targets: [] });
});

test("lane use: inside an active feature a product path is refused with its own code and the Goldfish route; an exempt path is not", () => {
  const dir = project("feature", { state: FEATURE_STATE });
  const { block, targets } = scratchScriptWriteOutcome("scratch/product.mjs", dir);
  assert.deepEqual(targets, []);
  assert.equal(block.verdict, "block");
  assert.equal(block.lane, SCRATCH_SCRIPT_WRITE_LANE);
  assert.equal(block.feature, "feature-g");
  assert.equal(block.candidate, "app/core/family.js");
  assert.ok(block.reason.startsWith(`${SCRATCH_SCRIPT_PRODUCT_WRITE_CODE}: `));
  assert.match(block.reason, /prepare-dispatch\.mjs goldfish/u);
  assert.match(block.reason, /Feature "feature-g" is active/u);
  assert.deepEqual(scratchScriptWriteOutcome("scratch/docs.mjs", dir), { block: null, targets: [] });
  assert.deepEqual(scratchScriptWriteOutcome("scratch/clean.mjs", dir), { block: null, targets: [] });
});

test("lane use: in warn mode an active feature leaves the decision to the shared verdict (a warning, not a refusal)", () => {
  const dir = project("feature-warn", { mode: "warn", state: FEATURE_STATE });
  const outcome = scratchScriptWriteOutcome("scratch/product.mjs", dir);
  assert.equal(outcome.block, null);
  assert.equal(outcome.targets.length, 1);
});

test("C71 G2: a nested scratch script is read and scanned with its own directory as the base of a relative path", () => {
  const here = project("nested-lane");
  put("nested-lane/scratch/analysis/t10-write.mjs", `import { appendFileSync } from "node:fs";\nappendFileSync("app/core/family.js", "x");\n`);
  const outcome = scratchScriptWriteOutcome("scratch/analysis/t10-write.mjs", here);
  assert.deepEqual(outcome.targets.map((target) => target.candidate), ["app/core/family.js"]);
  assert.match(outcome.targets[0].note, /scratch\/analysis\/t10-write\.mjs/u);
  assert.deepEqual(scanScratchScriptText(`writeFileSync(join(__dirname, "..", "..", "src", "a.js"), "x");`, here, "scratch/analysis/t10-write.mjs").candidates, ["src/a.js"]);
  assert.deepEqual(scanScratchScriptText(`writeFileSync(join(__dirname, "..", "r.json"), "x");`, here, "scratch/analysis/t10-write.mjs").candidates, []);
});

test("lane use: an unreadable script under an armed gate is refused through the placeholder", () => {
  const dir = project("unreadable");
  writeFileSync(join(dir, "scratch", "big.mjs"), `// ${"x".repeat(256 * 1024 + 1)}\n`);
  const outcome = scratchScriptWriteOutcome("scratch/big.mjs", dir);
  assert.deepEqual(outcome.targets.map((target) => target.candidate), [UNRESOLVED_WRITE_PLACEHOLDER]);
  assert.match(outcome.targets[0].note, /fail-closed/u);
});
