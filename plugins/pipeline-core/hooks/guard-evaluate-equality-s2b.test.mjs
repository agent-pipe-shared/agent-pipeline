// SPDX-License-Identifier: SUL-1.0
/**
 * C71-X (ADR-0127 D2, design slice S2b): guard-gate-strength and guard-worktree-isolation expose an in-process evaluator.
 *
 * The contract being pinned (design section 2.1): `evaluatePreToolUse(input, ctx)` returns `{ exitCode, stdout, stderr }`, never
 * calls `process.exit`, never writes to the process streams, and is byte-equal to the standalone process: same exit code, same
 * stderr, same files written. Per guard, one refusing and one admitted input are compared against a real spawn of the guard
 * file, each in its own identically built fixture repository (so two runs never share state). Volatile values (the root path,
 * timestamps, digests, epoch milliseconds) are normalised before comparison; nothing else is.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { createGovernanceScopeController } from "../lib/governance-scope.mjs";

const HOOKS = dirname(fileURLToPath(import.meta.url));
const GATE_FILE = join(HOOKS, "guard-gate-strength.mjs");
const WORKTREE_FILE = join(HOOKS, "guard-worktree-isolation.mjs");
const roots = [];
after(() => { for (const root of roots) rmSync(root, { recursive: true, force: true }); });

function enrolledRepo(prefix, files = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  roots.push(root);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  const init = spawnSync("git", ["init", "-q"], { cwd: root, encoding: "utf8" });
  assert.equal(init.status, 0, `fixture git init failed: ${init.stderr}`);
  const controller = createGovernanceScopeController({ hostStateRoot: join(root, ".git", "fixture-hoststate") });
  const plan = controller.planDecision({ rootDir: root, decision: "enroll", by: "disposable-hook-fixture" });
  const active = controller.applyDecision(plan, { activate: true, planSha256: plan.planSha256 });
  assert.ok(active.state === "active" && active.requiresEnforcement, "fixture enrollment did not activate enforcement");
  return root;
}

const GATE_FILES = {
  "pipeline.user.yaml": 'schema: "pipeline.user.v3"\ngates:\n  push_approval: "signature"\n',
  "project/pipeline.yaml": "schema: pipeline.manifest.v0\n",
  "project/guard-config.json": '{"protectedTestPaths":[]}\n',
  "project/critical-human-proof.json": '{"schema":"pipeline.critical-human-proof-policy.v1","requiredKinds":["push"]}\n',
  "README.md": "# fixture\n",
};

/** Every regular file under root, except git's own bookkeeping outside the two directories the guards write to. */
function snapshot(root) {
  const seen = new Map();
  const walk = (directory) => {
    for (const name of readdirSync(directory)) {
      const full = join(directory, name);
      const rel = relative(root, full).split("\\").join("/");
      if (rel === ".git") { walk(full); continue; }
      if (rel.startsWith(".git/") && !/^\.git\/(agent-pipeline|fixture-hoststate)(\/|$)/u.test(rel)) continue;
      if (statSync(full).isDirectory()) walk(full);
      else seen.set(rel, readFileSync(full, "utf8"));
    }
  };
  walk(root);
  return seen;
}

function normalise(text, root) {
  return String(text)
    .split(root).join("<ROOT>")
    .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/gu, "<TS>")
    .replace(/[0-9a-f]{16,}/gu, "<HEX>")
    .replace(/\b1\d{12}(\.\d+)?\b/gu, "<MS>")
    .replace(/"(dev|ino)":"\d+"/gu, '"$1":"<ID>"');
}

/** What a run changed on disk: the files whose bytes differ from before, by normalised name, with normalised content. */
function delta(before, after, root) {
  const changed = [];
  // audit.key is random key material by design: its name and presence are compared, never its bytes.
  for (const [rel, text] of after) if (before.get(rel) !== text) changed.push([normalise(rel, root), rel.endsWith("/audit.key") ? "<RANDOM KEY>" : normalise(text, root)]);
  return changed.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

/** The standalone process: the guard file with the raw event on stdin. */
function spawned(file, root, raw, extraEnv = {}) {
  const before = snapshot(root);
  const run = spawnSync(process.execPath, [file], { input: raw, encoding: "utf8", cwd: root, env: { ...process.env, CLAUDE_PROJECT_DIR: root, ...extraEnv } });
  return { exitCode: run.status, stdout: run.stdout ?? "", stderr: normalise(run.stderr ?? "", root), files: delta(before, snapshot(root), root) };
}

/** The evaluator in this process, with the cwd and environment a standalone run would see; it must not exit or write a stream. */
async function evaluated(evaluate, root, raw, extraEnv = {}) {
  const before = snapshot(root);
  const previous = { cwd: process.cwd(), project: process.env.CLAUDE_PROJECT_DIR, exit: process.exit, stderr: process.stderr.write, stdout: process.stdout.write };
  const touched = [];
  process.chdir(root);
  process.env.CLAUDE_PROJECT_DIR = root;
  for (const [key, value] of Object.entries(extraEnv)) process.env[key] = value;
  process.exit = (code) => { touched.push(`process.exit(${code})`); throw new Error("evaluator called process.exit"); };
  // The test runner reports through the same streams while the evaluator awaits: only a write whose stack runs through the guard is the guard's.
  const guarded = (name, original, stream) => function write(...args) {
    if (/guard-gate-strength\.mjs|guard-worktree-isolation\.mjs|guard-run\.mjs/u.test(new Error().stack ?? "")) { touched.push(name); return true; }
    return original.apply(stream, args);
  };
  process.stderr.write = guarded("process.stderr.write", previous.stderr, process.stderr);
  process.stdout.write = guarded("process.stdout.write", previous.stdout, process.stdout);
  let verdict;
  try {
    let input = null;
    try { input = JSON.parse(raw); } catch { input = null; }
    verdict = await evaluate(input, { raw, env: process.env, cwd: root });
  } finally {
    process.exit = previous.exit; process.stderr.write = previous.stderr; process.stdout.write = previous.stdout;
    process.chdir(previous.cwd);
    if (previous.project === undefined) delete process.env.CLAUDE_PROJECT_DIR; else process.env.CLAUDE_PROJECT_DIR = previous.project;
    for (const key of Object.keys(extraEnv)) delete process.env[key];
  }
  assert.deepEqual(touched, [], "an evaluator never exits and never writes a process stream");
  return { exitCode: verdict.exitCode, stdout: verdict.stdout, stderr: normalise(verdict.stderr, root), files: delta(before, snapshot(root), root) };
}

function assertEqualRuns(fromProcess, fromEvaluator) {
  assert.equal(fromEvaluator.exitCode, fromProcess.exitCode, "same exit code");
  assert.equal(fromEvaluator.stderr, fromProcess.stderr, "same stderr");
  assert.equal(fromEvaluator.stdout, fromProcess.stdout, "same stdout");
  assert.deepEqual(fromEvaluator.files.map(([name]) => name), fromProcess.files.map(([name]) => name), "same files written");
  fromProcess.files.forEach(([name, text], index) => assert.ok(fromEvaluator.files[index][1] === text, `same bytes written to ${name}`));
}

// ---- guard-gate-strength -------------------------------------------------------------------------------------------------

async function gateEvaluate() {
  const module = await import("./guard-gate-strength.mjs");
  assert.equal(typeof module.evaluatePreToolUse, "function", "guard-gate-strength.mjs exports evaluatePreToolUse");
  return module.evaluatePreToolUse;
}

function gateRaw(root, toolName, toolInput) {
  return JSON.stringify({ tool_name: toolName, tool_input: toolInput, cwd: root });
}

test("S2B-GS-01 guard-gate-strength exports evaluatePreToolUse and keeps its existing exports", async () => {
  const module = await import("./guard-gate-strength.mjs");
  assert.equal(typeof module.evaluatePreToolUse, "function");
  for (const name of ["GATE_STRENGTH_PATHS", "LIVE_PLUGIN_RULE", "gateStrengthRuleFor", "insideLivePlugin", "livePluginRoots", "appendOverrideDeniedLedgerEvent", "appendOverrideConsumedLedgerEvent"]) {
    assert.notEqual(module[name], undefined, `${name} stays exported`);
  }
});

test("S2B-GS-02 refusing input, pipeline-owned private state: evaluate equals spawn (exit 2, same stderr, same files)", async () => {
  const evaluate = await gateEvaluate();
  const a = enrolledRepo("s2b-gs02-a-", GATE_FILES);
  const b = enrolledRepo("s2b-gs02-b-", GATE_FILES);
  const event = (root) => gateRaw(root, "Write", { file_path: join(root, ".git", "agent-pipeline", "receipt.json"), content: "{}" });
  const fromProcess = spawned(GATE_FILE, a, event(a));
  assert.equal(fromProcess.exitCode, 2);
  assert.match(fromProcess.stderr, /BLOCKED \(guard-gate-strength\)/u);
  assertEqualRuns(fromProcess, await evaluated(evaluate, b, event(b)));
});

test("S2B-GS-03 refusing input, GS-1 file (override request written): evaluate equals spawn", async () => {
  const evaluate = await gateEvaluate();
  const a = enrolledRepo("s2b-gs03-a-", GATE_FILES);
  const b = enrolledRepo("s2b-gs03-b-", GATE_FILES);
  const event = (root) => gateRaw(root, "Edit", { file_path: join(root, "pipeline.user.yaml"), old_string: "signature", new_string: "chat" });
  const fromProcess = spawned(GATE_FILE, a, event(a));
  assert.equal(fromProcess.exitCode, 2);
  assert.match(fromProcess.stderr, /Rule ID: GS-1/u);
  assert.ok(fromProcess.files.length > 0, "the refusal records an override request, so the files comparison is not vacuous");
  assertEqualRuns(fromProcess, await evaluated(evaluate, b, event(b)));
});

test("S2B-GS-04 refusing input, GS-6 kernel path of a live plugin root: evaluate equals spawn", async () => {
  const evaluate = await gateEvaluate();
  const a = enrolledRepo("s2b-gs04-a-", GATE_FILES);
  const b = enrolledRepo("s2b-gs04-b-", GATE_FILES);
  const pluginRoot = join(HOOKS, "..");
  const event = (root) => gateRaw(root, "Edit", { file_path: join(pluginRoot, "hooks", "guard-gate-strength.mjs"), old_string: "a", new_string: "b" });
  const fromProcess = spawned(GATE_FILE, a, event(a));
  assertEqualRuns(fromProcess, await evaluated(evaluate, b, event(b)));
});

test("S2B-GS-05 admitted input, an ordinary file: evaluate equals spawn (exit 0, silent, no files)", async () => {
  const evaluate = await gateEvaluate();
  const a = enrolledRepo("s2b-gs05-a-", GATE_FILES);
  const b = enrolledRepo("s2b-gs05-b-", GATE_FILES);
  const event = (root) => gateRaw(root, "Edit", { file_path: join(root, "README.md"), old_string: "fixture", new_string: "changed" });
  const fromProcess = spawned(GATE_FILE, a, event(a));
  assert.deepEqual([fromProcess.exitCode, fromProcess.stderr, fromProcess.files], [0, "", []]);
  assertEqualRuns(fromProcess, await evaluated(evaluate, b, event(b)));
});

test("S2B-GS-06 admitted input with a stderr notice, GS-1 field-scoped stand-down: evaluate equals spawn", async () => {
  const evaluate = await gateEvaluate();
  const a = enrolledRepo("s2b-gs06-a-", GATE_FILES);
  const b = enrolledRepo("s2b-gs06-b-", GATE_FILES);
  const event = (root) => gateRaw(root, "Write", { file_path: join(root, "pipeline.user.yaml"), content: `${GATE_FILES["pipeline.user.yaml"]}language:\n  human_facing: "de"\n` });
  const fromProcess = spawned(GATE_FILE, a, event(a));
  assert.equal(fromProcess.exitCode, 0);
  assert.match(fromProcess.stderr, /\[pipeline-field-scope\] guard-gate-strength/u);
  assertEqualRuns(fromProcess, await evaluated(evaluate, b, event(b)));
});

test("S2B-GS-07 unreadable input and a tool without a write target: evaluate equals spawn (fail open)", async () => {
  const evaluate = await gateEvaluate();
  const a = enrolledRepo("s2b-gs07-a-", GATE_FILES);
  const b = enrolledRepo("s2b-gs07-b-", GATE_FILES);
  for (const raw of ["{ not json", "", gateRaw(a, "Bash", { command: "ls" })]) {
    const fromProcess = spawned(GATE_FILE, a, raw.replace(b, a));
    assert.equal(fromProcess.exitCode, 0);
    assertEqualRuns(fromProcess, await evaluated(evaluate, b, raw.replace(a, b)));
  }
});

// ---- guard-worktree-isolation ---------------------------------------------------------------------------------------------

async function worktreeEvaluate() {
  // The module is checked as text before it is imported: today importing it would run its body (read fd 0 and exit).
  assert.match(readFileSync(WORKTREE_FILE, "utf8"), /export (async )?function evaluatePreToolUse\(/u, "guard-worktree-isolation.mjs exports evaluatePreToolUse");
  const module = await import("./guard-worktree-isolation.mjs");
  assert.equal(typeof module.evaluatePreToolUse, "function");
  return module.evaluatePreToolUse;
}

const TRANSCRIPT = "/transcripts/s2b-orchestrator.jsonl";
const launch = (root) => JSON.stringify({ tool_name: "Agent", tool_input: { subagent_type: "goldfish-implementor", isolation: "worktree" }, transcript_path: TRANSCRIPT, cwd: root });
const nextCall = (root) => JSON.stringify({ tool_name: "Read", tool_input: { file_path: "README.md" }, transcript_path: TRANSCRIPT, cwd: root });

test("S2B-WT-01 guard-worktree-isolation exports evaluatePreToolUse; importing it has no side effect", async () => {
  const evaluate = await worktreeEvaluate();
  assert.equal(typeof evaluate, "function");
});

test("S2B-WT-02 refusing input (isolation requested, count unchanged: exit 1 plus warning, verdict receipt written): evaluate equals spawn", async () => {
  const evaluate = await worktreeEvaluate();
  const a = enrolledRepo("s2b-wt02-a-", { "README.md": "# fixture\n" });
  const b = enrolledRepo("s2b-wt02-b-", { "README.md": "# fixture\n" });
  const first = spawned(WORKTREE_FILE, a, launch(a));
  assert.deepEqual([first.exitCode, first.stderr], [0, ""]);
  const second = spawned(WORKTREE_FILE, a, nextCall(a));
  assert.equal(second.exitCode, 1);
  assert.match(second.stderr, /WORKTREE-ISOLATION-MISMATCH/u);
  assert.ok(second.files.length > 0, "the resolution writes a verdict receipt, so the files comparison is not vacuous");
  assertEqualRuns(first, await evaluated(evaluate, b, launch(b)));
  assertEqualRuns(second, await evaluated(evaluate, b, nextCall(b)));
});

test("S2B-WT-03 admitted input (a call with nothing pending): evaluate equals spawn (exit 0, silent, no files)", async () => {
  const evaluate = await worktreeEvaluate();
  const a = enrolledRepo("s2b-wt03-a-", { "README.md": "# fixture\n" });
  const b = enrolledRepo("s2b-wt03-b-", { "README.md": "# fixture\n" });
  const fromProcess = spawned(WORKTREE_FILE, a, nextCall(a));
  assert.deepEqual([fromProcess.exitCode, fromProcess.stderr, fromProcess.files], [0, "", []]);
  assertEqualRuns(fromProcess, await evaluated(evaluate, b, nextCall(b)));
});

test("S2B-WT-04 unreadable input and a directory that is not a repository: evaluate equals spawn (no opinion)", async () => {
  const evaluate = await worktreeEvaluate();
  const a = enrolledRepo("s2b-wt04-a-", { "README.md": "# fixture\n" });
  const b = enrolledRepo("s2b-wt04-b-", { "README.md": "# fixture\n" });
  for (const raw of ["{ not json", ""]) {
    assertEqualRuns(spawned(WORKTREE_FILE, a, raw), await evaluated(evaluate, b, raw));
  }
  const bare = realpathSync(mkdtempSync(join(tmpdir(), "s2b-wt04-bare-")));
  roots.push(bare);
  assert.equal(existsSync(join(bare, ".git")), false);
  const fromProcess = spawned(WORKTREE_FILE, bare, launch(bare));
  assert.equal(fromProcess.exitCode, 0);
  assertEqualRuns(fromProcess, await evaluated(evaluate, bare, launch(bare)));
});
