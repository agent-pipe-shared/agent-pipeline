// SPDX-License-Identifier: SUL-1.0
// C71 G (ADR-0119 addendum 2026-11-29, AC-264): the static product-write scan of the admitted `node scratch/<name>.mjs`.
// Plain node:test file; fixtures are real files in a private temp project root, nothing is executed.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { homedir } from "node:os";
import { devPlanShellBlocked, devPlanShellRefusalHit } from "./devplan-shell-lane.mjs";
import * as scan_ from "./scratch-script-write-scan.mjs";
import {
  SCRATCH_SCRIPT_PRODUCT_WRITE_CODE,
  SCRATCH_SCRIPT_WRITE_LANE,
  UNRESOLVED_WRITE_PLACEHOLDER,
  scanScratchScriptText,
  scratchScriptProductWrite,
  scratchScriptWriteOutcome,
} from "./scratch-script-write-scan.mjs";

// The read-scan names come in through the namespace so that a missing export fails the B31 cases on their assertions, not the whole file at load.
const { SCRATCH_SCRIPT_READ_OUTSIDE_CODE, scanScratchScriptReads, scratchScriptReadOutsideRoot } = scan_;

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

// C72 W3-G2 (C7): `${folder}/...` under scratch/ is a scratch path when `folder` is a known path; a piece taken from an argument or a call keeps the refusal.
test("a template literal whose every piece is a known path is that path", () => {
  assert.deepEqual(scan("const folder = \"scratch/r\";\nwriteFileSync(`${folder}/a.json`, \"x\");"), []);
  assert.deepEqual(scan("const base = \"scratch\";\nconst folder = `${base}/r`;\nwriteFileSync(`${folder}/${\"a\"}.json`, \"x\");"), []);
  assert.deepEqual(scan("const folder = join(\"scratch\", \"r\");\nmkdirSync(`${folder}/sub`, { recursive: true });\nwriteFileSync(`${folder}/sub/a.json`, \"x\");"), []);
  assert.deepEqual(scan("const folder = \"app/r\";\nwriteFileSync(`${folder}/a.json`, \"x\");"), ["app/r/a.json"]);
  assert.deepEqual(scan("const folder = \"scratch/../app\";\nwriteFileSync(`${folder}/a.json`, \"x\");"), ["app/a.json"]);
  assert.deepEqual(scan("const folder = process.argv[2];\nwriteFileSync(`${folder}/a.json`, \"x\");"), [UNRESOLVED_WRITE_PLACEHOLDER]);
  assert.deepEqual(scan("const folder = \"scratch/r\";\nwriteFileSync(`${folder}/${name}.json`, \"x\");"), [UNRESOLVED_WRITE_PLACEHOLDER]);
  assert.deepEqual(scan("writeFileSync(`${getTarget()}/a.json`, \"x\");"), [UNRESOLVED_WRITE_PLACEHOLDER]);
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

// ---- C72 W1-G (B31, AC-264 closest, Spec unchanged): the admitted scratch script may not READ a literal path outside the project root either ----
const readsOf = (text, scriptRel = "scratch/x.mjs") => scanScratchScriptReads(text, root, scriptRel).reads.map((read) => `${read.api} ${read.path}`);
const HOME = homedir().replace(/\\/gu, "/");

test("B31: a read API aimed at a literal path outside the project root is named with its call and path", () => {
  assert.deepEqual(readsOf(`import { readdirSync } from "node:fs";\nconsole.log(readdirSync("/etc"));`), ["readdir /etc"]);
  for (const [text, expected] of [
    [`readFileSync("/etc/passwd", "utf8");`, "readFile /etc/passwd"],
    [`fs.readdirSync('../neighbour');`, "readdir ../neighbour"],
    [`await fsp.readFile("../../x.txt");`, "readFile ../../x.txt"],
    [`opendirSync("/var/log");`, "opendir /var/log"],
    [`createReadStream("/var/log/syslog");`, "createReadStream /var/log/syslog"],
    [`statSync("/");`, "stat /"],
    [`lstatSync("/etc");`, "lstat /etc"],
    [`readlinkSync("/etc/localtime");`, "readlink /etc/localtime"],
    [`realpathSync("/proc/self");`, "realpath /proc/self"],
    [`openSync("/etc/hosts");`, "open /etc/hosts"],
    [`copyFileSync("/etc/hosts", "scratch/hosts");`, "copyFile /etc/hosts"],
    [`cpSync("/etc/ssl", "scratch/ssl", { recursive: true });`, "cp /etc/ssl"],
    [`fs["readFileSync"]("/etc/passwd");`, "readFile /etc/passwd"],
  ]) assert.deepEqual(readsOf(text), [expected], text);
});

test("B31: the home directory, a binding, a join and a traversal out of scratch/ are followed", () => {
  assert.deepEqual(readsOf(`opendirSync(join(homedir(), ".ssh"));`), [`opendir ${HOME}/.ssh`]);
  assert.deepEqual(readsOf(`readdirSync(os.homedir());`), [`readdir ${HOME}`]);
  assert.deepEqual(readsOf(`readFileSync(os.homedir() + "/.ssh/id_rsa");`), [`readFile ${HOME}/.ssh/id_rsa`]);
  assert.deepEqual(readsOf(`readFileSync(path.join(process.env.HOME, ".bashrc"));`), [`readFile ${HOME}/.bashrc`]);
  assert.deepEqual(readsOf(`const target = "/etc";\nreaddirSync(target);`), ["readdir /etc"]);
  assert.deepEqual(readsOf(`readFileSync(join(__dirname, "..", "..", "secret.txt"));`), ["readFile ../secret.txt"]);
  assert.deepEqual(readsOf(`readFileSync(join(__dirname, "..", "docs", "a.md"));`), []);
  assert.deepEqual(readsOf(`readFileSync("/etc/hosts"); readFileSync("/etc/passwd");`), ["readFile /etc/hosts", "readFile /etc/passwd"]);
});

test("B31: a script reading only inside the project root, a path it cannot resolve, or the plugin's own files stays admitted", () => {
  assert.deepEqual(readsOf(`readFileSync("docs/a.md"); readdirSync("app"); statSync("src"); readFileSync("./scratch/a.json");`), []);
  assert.deepEqual(readsOf(`readFileSync(${JSON.stringify(join(root, "docs", "a.md"))}); readdirSync(${JSON.stringify(root)});`), []);
  assert.deepEqual(readsOf(`readFileSync(process.argv[2]); readdirSync(dir); readFileSync(getTarget()); readFileSync();`), []);
  assert.deepEqual(readsOf(`readFileSync(join(process.cwd(), "docs", "a.md"));`), []);
  assert.deepEqual(readsOf(`writeFileSync("/etc/x", "y"); rmSync("/tmp/x");`), [], "a write is the write scan's business, not a read");
  assert.deepEqual(readsOf(`myreadFileSync("/etc"); unreadFile("/etc"); console.log(readdir);`), []);
  assert.deepEqual(readsOf(`readFileSync(join(root, "docs", "a.md"));`), [], "an unbound name is not resolved");
  const pluginRoot = new URL("../..", import.meta.url).pathname.replace(/\/$/u, "");
  assert.deepEqual(readsOf(`readFileSync(${JSON.stringify(`${pluginRoot}/scripts/repair-map.mjs`)});`), [], "the Pipeline plugin's own files are readable, as they are for a shell read");
});

test("B31: resolving the home directory for a READ does not loosen the WRITE scan, where such a path stays unresolved and refused", () => {
  for (const text of [`writeFileSync(join(homedir(), "x.txt"), "x");`, `writeFileSync(os.homedir() + "/x.txt", "x");`, `rmSync(path.join(process.env.HOME, "x"));`]) {
    assert.deepEqual(scan(text), [UNRESOLVED_WRITE_PLACEHOLDER], text);
  }
});

test("B31: the notes name the call and the path, and are bounded", () => {
  const found = scanScratchScriptReads(`readdirSync("/etc");\nreadFileSync(${JSON.stringify(`${HOME}/.ssh/id_rsa`)});`, root, "scratch/x.mjs");
  assert.match(found.notes[0], /readdir\("\/etc"\) reads "\/etc", outside the project root/u);
  assert.match(found.notes[1], /readFile\(/u);
  const many = scanScratchScriptReads(Array.from({ length: 40 }, (_, i) => `readFileSync("/etc/f${i}");`).join("\n"), root, "scratch/x.mjs");
  assert.ok(many.reads.length <= 12 && many.notes.length <= 4);
});

test("B31: the bounded reader answers for a script that reads outside the root, and not for a clean, missing or unreadable one", () => {
  const dir = project("b31-reader");
  writeFileSync(join(dir, "scratch", "big.mjs"), `// ${"x".repeat(256 * 1024 + 1)}\n`);
  writeFileSync(join(dir, "scratch", "ls.mjs"), `import { readdirSync } from "node:fs";\nconsole.log(readdirSync("/etc"));\n`);
  writeFileSync(join(dir, "scratch", "ok.mjs"), `import { readdirSync } from "node:fs";\nconsole.log(readdirSync("docs"));\n`);
  const found = scratchScriptReadOutsideRoot("scratch/ls.mjs", dir);
  assert.equal(found.script, "scratch/ls.mjs");
  assert.deepEqual(found.reads.map((read) => `${read.api} ${read.path}`), ["readdir /etc"]);
  assert.equal(scratchScriptReadOutsideRoot("scratch/ok.mjs", dir), null);
  assert.equal(scratchScriptReadOutsideRoot("scratch/not-there.mjs", dir), null);
  assert.equal(scratchScriptReadOutsideRoot("scratch/big.mjs", dir), null, "an unreadable script is the write scan's fail-closed case, not a read finding");
});

test("B31 lane: `node scratch/<name>.mjs` that lists a directory outside the root is refused with its own code and no override, in every gate state", () => {
  for (const [name, options] of [["b31-gate-on", {}], ["b31-gate-off", { mode: "off" }], ["b31-no-manifest", { manifest: false }], ["b31-feature", { state: FEATURE_STATE }]]) {
    const dir = project(name, options);
    writeFileSync(join(dir, "scratch", "ls.mjs"), `import { readdirSync } from "node:fs";\nconsole.log(readdirSync("/etc"));\n`);
    writeFileSync(join(dir, "scratch", "ok.mjs"), `import { readdirSync } from "node:fs";\nconsole.log(readdirSync("docs"));\n`);
    const hit = devPlanShellRefusalHit("node scratch/ls.mjs", dir);
    assert.equal(hit?.verdict, "block", name);
    assert.equal(typeof hit?.helpHint, "string", `${name}: carried as a read refusal, so no signature route is offered`);
    assert.match(String(hit?.helpHint), new RegExp(`^${SCRATCH_SCRIPT_READ_OUTSIDE_CODE}: `, "u"), name);
    assert.match(String(hit?.helpHint), /readdir\("\/etc"\) reads "\/etc", outside the project root/u, name);
    assert.match(String(hit?.helpHint), /scratch\/ls\.mjs/u, name);
    assert.match(String(hit?.helpHint), /native Read tool/u, `${name}: names the admitted route`);
    const blocked = devPlanShellBlocked(hit ?? {}, "");
    assert.equal(blocked.exitCode, 2, name);
    assert.match(blocked.stderr, new RegExp(SCRATCH_SCRIPT_READ_OUTSIDE_CODE, "u"), name);
    assert.equal(devPlanShellRefusalHit("node scratch/ok.mjs", dir), null, `${name}: a script reading only inside the root stays admitted`);
    assert.equal(devPlanShellRefusalHit(`node ${join(dir, "scratch", "ls.mjs")}`, dir)?.verdict, "block", `${name}: the absolute spelling is read too`);
  }
});

test("C90-G2a: non-fs open() calls (indexedDB.open, window.open, caches.open, customDb.open without fs) are not misclassified as fs writes or outside-root reads", () => {
  for (const text of [
    `const req = indexedDB.open("tablet-app-db", 1);`,
    `import { writeFileSync } from "node:fs";\nconst req = indexedDB.open("tablet-app-db", 1);\nwriteFileSync("scratch/out.json", "ok");`,
    `const win = window.open("https://example.test", "_blank");`,
    `const cache = await caches.open("v1");`,
    `const conn = customDb.open("records", 2);`,
  ]) {
    assert.deepEqual(scan(text), [], `write scan must not flag non-fs open(): ${text}`);
    assert.deepEqual(readsOf(text), [], `read scan must not flag non-fs open(): ${text}`);
  }
  assert.deepEqual(readsOf(`indexedDB.open("/etc/fake-db", 1);`), [], "indexedDB.open is not a filesystem read");
});

test("C90-G2b: real fs.open / openSync / bare open write calls and fs.open outside-root reads stay refused", () => {
  for (const [text, expected] of [
    [`import fs from "node:fs";\nfs.open("src/a.js", "w", () => {});`, ["src/a.js"]],
    [`import { openSync } from "node:fs";\nopenSync("src/a.js", 1);`, ["src/a.js"]],
    [`import { open } from "node:fs/promises";\nawait open("src/a.js", "a");`, ["src/a.js"]],
    [`import fs from "node:fs";\nfs.open("src/a.js", 2, () => {});`, ["src/a.js"]],
  ]) {
    assert.deepEqual(scan(text), expected, `write scan must still refuse fs open: ${text}`);
  }
  assert.deepEqual(readsOf(`import fs from "node:fs";\nfs.open("/etc/passwd", "r", () => {});`), ["open /etc/passwd"]);
});

test("C115 F-05: computedKeyCall ignores regex literals, string/template text, and comments while still refusing real and adversarial computed-key calls", () => {
  for (const safe of [
    `import fs from "node:fs";\nconst re = /["']?(\\w+)/u;\nconsole.log(fs.readFileSync("docs/a.md", "utf8").match(re));`,
    `import fs from "node:fs";\nconst re = /foo[bar](baz)/gu;\nconst r2 = /[a/b][c](d)/;\nconsole.log(fs.readFileSync("docs/a.md", "utf8"));`,
    `import fs from "node:fs";\nconst s = "foo[bar](baz)";\nconst t = \`foo[bar](baz)\`;\n// fs[k]()\n/* fs[k]() */\nfs.readFileSync("docs/a.md", "utf8");`,
  ]) {
    assert.deepEqual(scan(safe), [], `must admit safe regex/string/comment with fs import: ${safe}`);
  }
  for (const unsafe of [
    `import fs from "node:fs";\nfs[k]("src/a.js", "x");`,
    `import fs from "node:fs";\nfs["write" + "FileSync"]("src/a.js", "x");`,
    `import fs from "node:fs";\nfs?.[k]("src/a.js", "x");`,
    `import fs from "node:fs";\nfs[k]?.("src/a.js", "x");`,
    'import fs from "node:fs";\nconst s = `pre ${fs[k]("src/a.js", "x")}`;',
    `import fs from "node:fs";\nconst x = a / b; fs[k]("src/a.js", "x"); const y = c / d;`,
    `import fs from "node:fs";\nconst x = a++ / b; fs[k]("src/a.js", "x"); const y = c / d;`,
    `import fs from "node:fs";\nconst x = (a) / b; fs[k]("src/a.js", "x"); const y = c / d;`,
    `import fs from "node:fs";\nconst x = obj.return / b; fs[k]("src/a.js", "x"); const y = c / d;`,
    `import fs from "node:fs";\nconst x = {} / 1; fs[k]("src/a.js", "x"); const y = 2 / 3;`,
    `import fs from "node:fs";\nconst x = arr[fs[k]("src/a.js", "x")];`,
    `import fs from "node:fs";\nfs[/]/ ? k : k]("src/a.js", "x");`,
    `import fs from "node:fs";\nconst x = "unterminated`,
    `import fs from "node:fs";\n/* unterminated`,
  ]) {
    assert.deepEqual(scan(unsafe), [UNRESOLVED_WRITE_PLACEHOLDER], `must still refuse computed-key/malformed: ${unsafe}`);
  }
});

test("C115 F-11: scratchScriptWriteOutcome adds cp scratch/<src> <dst> hint when copyFile/cp targets a product path inside an active feature", () => {
  const dir = project("f11-copy-hint", { state: FEATURE_STATE });
  writeFileSync(join(dir, "scratch", "copy-art.mjs"), `import { copyFileSync } from "node:fs";\ncopyFileSync("scratch/hero.png", "src/app/art/hero.png");\n`);
  const { block } = scratchScriptWriteOutcome("scratch/copy-art.mjs", dir);
  assert.equal(block?.verdict, "block");
  assert.match(block.reason, /cp scratch\/<src> <dst>/u);
  const nonCopy = scratchScriptWriteOutcome("scratch/product.mjs", dir);
  assert.doesNotMatch(nonCopy.block.reason, /cp scratch\/<src> <dst>/u);
});
