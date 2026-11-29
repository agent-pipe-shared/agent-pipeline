// SPDX-License-Identifier: SUL-1.0
// C70 R (X3, AC-264): tests of the sync-spawn-stdin ratchet (check-sync-spawn-stdin.mjs).
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { evaluate, lowerBaseline, main, scanRoot, scanSource } from "./check-sync-spawn-stdin.mjs";

const CP = 'import { spawnSync, execFileSync, execSync } from "node:child_process";\n';
const stdinCount = (body, head = CP) => scanSource(head + body).stdinPipe.length;
const nodeCount = (body, head = CP) => scanSource(head + body).nodeStdoutPipe.length;

test("SSR-1 counted shapes: a stdin that can be a pipe", () => {
  const counted = [
    'spawnSync("git", ["status"]);',
    'spawnSync("git", [], { encoding: "utf8" });',
    'spawnSync("git", [], { stdio: "pipe" });',
    'spawnSync("git", [], { stdio: ["pipe", "pipe", "pipe"] });',
    'spawnSync("git", [], { stdio: [undefined, "pipe", "pipe"] });',
    'spawnSync("git", [], { stdio: [] });',
    'spawnSync("git", [], { input: "x", stdio: "ignore" });',
    'spawnSync("git", [], { input: "x" });',
    'execFileSync("git", ["status"]);',
    'execFileSync("git", ["status"], { encoding: "utf8" });',
    'execSync("ls");',
    'execSync("ls", { encoding: "utf8" });',
    "spawnSync(cmd, args, opts);",
    'spawnSync("git", [], { ...base });',
    'spawnSync("git", [], { stdio });',
    'spawnSync("git", [], { stdio: modes });',
    'spawnSync("git", [], { stdio: [process.stdin, "pipe"] });',
    'spawnSync("git", { encoding: "utf8" });',
  ];
  for (const body of counted) assert.equal(stdinCount(body), 1, body);
});

test("SSR-2 counted through an alias, a namespace, a default import and require", () => {
  assert.equal(stdinCount('run("git", []);', 'import { execFileSync as run } from "child_process";\n'), 1);
  assert.equal(stdinCount('cp.spawnSync("git", []);', 'import * as cp from "node:child_process";\n'), 1);
  assert.equal(stdinCount('cp.execSync("ls");', 'import cp from "node:child_process";\n'), 1);
  assert.equal(stdinCount('spawnSync("git", []);', 'const { spawnSync } = require("node:child_process");\n'), 1);
  assert.equal(stdinCount('spawnSync("git", []);\nspawnSync("git", []);\n'), 2);
});

test("SSR-3 uncounted shapes: ignore, inherit, a number, the helper, comments, strings, other functions", () => {
  const uncounted = [
    'spawnSync("git", [], { stdio: "ignore" });',
    'spawnSync("git", [], { stdio: "inherit" });',
    'spawnSync("git", [], { stdio: ["ignore", "pipe", "pipe"] });',
    'spawnSync("git", [], { stdio: ["inherit", "pipe", "pipe"] });',
    'spawnSync("git", [], { stdio: [0, 1, 2] });',
    'execFileSync("git", [], { stdio: ["ignore", "pipe", "inherit"], encoding: "utf8" });',
    'execSync("ls", { stdio: "ignore" });',
    '// spawnSync("git", []);',
    '/* execSync("ls") */',
    'const s = "spawnSync(\\"git\\", [])";',
    "const t = `execSync('ls')`;",
    "function other() { return 1; }\nother();",
  ];
  for (const body of uncounted) assert.equal(stdinCount(body), 0, body);
  const helper = 'import { spawnSyncClosed as spawnSync, execFileSyncClosed } from "./sync-process.mjs";\n';
  assert.equal(stdinCount('spawnSync("git", []);\nexecFileSyncClosed("git", [], { input: "x" });', helper), 0);
  assert.equal(stdinCount('function spawnSync() {}\nspawnSync("git", []);', ""), 0);
});

test("SSR-4 second class: a Node child on a stdout pipe", () => {
  assert.equal(nodeCount('spawnSync(process.execPath, ["a.mjs"], { stdio: ["ignore", "pipe", "pipe"] });'), 1);
  assert.equal(nodeCount('spawnSync("node", ["a.mjs"], { stdio: ["ignore", "pipe", "pipe"] });'), 1);
  assert.equal(nodeCount('execFileSync(process.execPath, ["a.mjs"], { stdio: ["ignore", "pipe", "pipe"] });'), 1);
  assert.equal(nodeCount('execSync(`node a.mjs`);'), 1);
  assert.equal(nodeCount('spawnSync(process.execPath, ["a.mjs"]);'), 1);
  assert.equal(stdinCount('spawnSync(process.execPath, ["a.mjs"], { stdio: ["ignore", "pipe", "pipe"] });'), 0);
  assert.equal(nodeCount('spawnSync(process.execPath, ["a.mjs"], { stdio: ["ignore", "inherit", "pipe"] });'), 0);
  assert.equal(nodeCount('spawnSync(process.execPath, ["a.mjs"], { stdio: "inherit" });'), 0);
  assert.equal(nodeCount('spawnSync("git", ["status"]);'), 0);
  const helper = 'import { spawnSyncClosed } from "./sync-process.mjs";\n';
  assert.equal(nodeCount('spawnSyncClosed(process.execPath, ["a.mjs"]);', helper), 1);
  assert.equal(nodeCount('spawnSyncClosed(process.execPath, ["a.mjs"], { outputThroughFiles: true });', helper), 0);
  assert.equal(stdinCount('spawnSyncClosed(process.execPath, ["a.mjs"]);', helper), 0);
});

test("SSR-5 reports the line of each counted call", () => {
  const found = scanSource(`${CP}\nconst x = 1;\nspawnSync("git", []);\n`);
  assert.deepEqual(found.stdinPipe.map((site) => site.line), [4]);
});

test("SSR-6 growth fails, a new file fails, an equal or lower count passes", () => {
  const baseline = { stdinPipe: { "a.mjs": 2 }, nodeStdoutPipe: {} };
  const grow = evaluate({ stdinPipe: { "a.mjs": [1, 2, 3] }, nodeStdoutPipe: {} }, baseline);
  assert.equal(grow.findings.length, 1);
  assert.match(grow.findings[0].message, /a\.mjs/u);
  assert.match(grow.findings[0].message, /sync-process\.mjs/u);
  assert.match(grow.findings[0].message, /'ignore'/u);
  const fresh = evaluate({ stdinPipe: { "b.mjs": [7] }, nodeStdoutPipe: {} }, baseline);
  assert.equal(fresh.findings.length, 1);
  assert.match(fresh.findings[0].message, /b\.mjs:7/u);
  assert.equal(evaluate({ stdinPipe: { "a.mjs": [1, 2] }, nodeStdoutPipe: {} }, baseline).findings.length, 0);
  const lower = evaluate({ stdinPipe: { "a.mjs": [1] }, nodeStdoutPipe: {} }, baseline);
  assert.equal(lower.findings.length, 0);
  assert.equal(lower.lower.length, 1);
  const node = evaluate({ stdinPipe: {}, nodeStdoutPipe: { "c.mjs": [3] } }, baseline);
  assert.equal(node.findings.length, 1);
});

test("SSR-7 lowerBaseline lowers and never raises or adds", () => {
  const baseline = { stdinPipe: { "a.mjs": 2, "gone.mjs": 1 }, nodeStdoutPipe: { "n.mjs": 1 } };
  const result = lowerBaseline({ stdinPipe: { "a.mjs": [1], "new.mjs": [1] }, nodeStdoutPipe: { "n.mjs": [1, 2] } }, baseline);
  assert.deepEqual(result.baseline.stdinPipe, { "a.mjs": 1 });
  assert.deepEqual(result.baseline.nodeStdoutPipe, { "n.mjs": 1 });
  assert.equal(result.refused.length, 2);
});

function fixtureRoot(files) {
  const root = mkdtempSync(join(tmpdir(), "sync-spawn-stdin-"));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(root, name, ".."), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  return root;
}

test("SSR-8 the file rule: production sources only, no tests, fixtures, the helper or other trees", () => {
  const call = `${CP}spawnSync("git", []);\n`;
  const root = fixtureRoot({
    "plugins/pipeline-core/lib/a.mjs": call,
    "plugins/pipeline-core/scripts/b.mjs": call,
    "plugins/pipeline-core/hooks/c.mjs": call,
    "harness/scripts/d.mjs": call,
    "scripts/e.mjs": call,
    "plugins/pipeline-core/lib/a.test.mjs": call,
    "harness/scripts/fixtures/f.mjs": call,
    "plugins/pipeline-core/lib/x.fixture.mjs": call,
    "plugins/pipeline-core/lib/sync-process.mjs": call,
    "docs/g.mjs": call,
  });
  try {
    assert.deepEqual(Object.keys(scanRoot(root).stdinPipe).sort(), [
      "harness/scripts/d.mjs", "plugins/pipeline-core/hooks/c.mjs", "plugins/pipeline-core/lib/a.mjs", "plugins/pipeline-core/scripts/b.mjs", "scripts/e.mjs",
    ]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("SSR-9 the command line: the fixture with one extra default-pipe call is reported, write-baseline lowers only", () => {
  const call = `${CP}spawnSync("git", []);\n`;
  const root = fixtureRoot({ "scripts/a.mjs": call, "harness/config/sync-spawn-stdin-baseline.json": "" });
  const lines = [];
  const run = (argv) => main(argv, { cwd: root, out: (line) => lines.push(line) });
  const baselinePath = join(root, "harness/config/sync-spawn-stdin-baseline.json");
  try {
    rmSync(baselinePath);
    assert.equal(run(["--write-baseline"]), 0);
    assert.deepEqual(JSON.parse(readFileSync(baselinePath, "utf8")).stdinPipe, { "scripts/a.mjs": 1 });
    assert.equal(run([]), 0);
    writeFileSync(join(root, "scripts/a.mjs"), `${call}spawnSync("git", ["log"]);\n`);
    lines.length = 0;
    assert.equal(run([]), 1);
    assert.match(lines.join("\n"), /scripts\/a\.mjs/u);
    assert.equal(run(["--write-baseline"]), 1);
    assert.deepEqual(JSON.parse(readFileSync(baselinePath, "utf8")).stdinPipe, { "scripts/a.mjs": 1 });
    writeFileSync(join(root, "scripts/a.mjs"), `${CP}spawnSync("git", [], { stdio: "ignore" });\n`);
    assert.equal(run([]), 0);
    assert.equal(run(["--write-baseline"]), 0);
    assert.deepEqual(JSON.parse(readFileSync(baselinePath, "utf8")).stdinPipe, {});
  } finally { rmSync(root, { recursive: true, force: true }); }
});
