// SPDX-License-Identifier: SUL-1.0
/**
 * guard-evaluate-equality-s4.test.mjs -- ADR-0127 D2, design slice S4 (extraction only).
 *
 * guard-git.mjs and guard-push.mjs expose `evaluatePreToolUse(input, ctx)`: the rule body returns `{ exitCode, stdout, stderr }` and never calls
 * `process.exit`; the file's direct-invocation tail reads stdin, calls it and exits as before. This suite proves that the extraction changed nothing:
 * for each guard and each case below the evaluator and a spawned `node <guard>` give the same exit code, the same stderr and the same files written.
 *
 * How the two runs are made comparable: a fixture is built once, copied, and the pristine copy is put back between the two runs, so both start from
 * byte-identical state and run at the same path (a path appears in several refusals). A timestamp (ledger entries and the one-time override text carry
 * one) is masked on both sides; nothing else is.
 *
 * Importing a legacy script runs it, so the first case of each guard checks the export from the source text before anything is imported: the
 * assertion then names the missing behaviour instead of ending the test process from inside the import.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createGovernanceScopeController } from "../lib/governance-scope.mjs";

const HOOKS = fileURLToPath(new URL(".", import.meta.url));
const GUARD_FILE = { git: join(HOOKS, "guard-git.mjs"), push: join(HOOKS, "guard-push.mjs") };
const TIMESTAMP = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/gu;
const cleanup = [];

function sh(dir, ...args) {
  const run = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
  if (run.status !== 0) throw new Error(`fixture git ${args.join(" ")} failed: ${run.stderr}`);
}

/** A temporary Git repository with one commit; `enroll` makes it a governed project the way the guards' own suites do. */
function repo({ enroll, files = {} }) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "guard-eq-s4-")));
  cleanup.push(dir, `${dir}.pristine`);
  sh(dir, "init", "-q", "-b", "main");
  sh(dir, "config", "user.email", "fixture@example.invalid");
  sh(dir, "config", "user.name", "Fixture");
  if (enroll) {
    const controller = createGovernanceScopeController({ hostStateRoot: join(dir, ".git", "fixture-hoststate") });
    const plan = controller.planDecision({ rootDir: dir, decision: "enroll", by: "disposable-guard-fixture" });
    controller.applyDecision(plan, { activate: true, planSha256: plan.planSha256 });
  }
  for (const [name, text] of Object.entries({ "README.md": "fixture\n", ...files })) {
    mkdirSync(join(dir, name, ".."), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  sh(dir, "add", "README.md");
  sh(dir, "commit", "-q", "-m", "init");
  return dir;
}

/** Every file below `dir` as relative path -> sha256 of its text (timestamps masked); the index and the object store change on their own. */
function snapshot(dir) {
  const out = {};
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      const rel = relative(dir, full).split("\\").join("/");
      if (rel === ".git/index" || rel === ".git/objects" || rel === ".git/index.lock") continue;
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) out[rel] = createHash("sha256").update(readFileSync(full, "utf8").replace(TIMESTAMP, "<t>")).digest("hex");
    }
  };
  walk(dir);
  return out;
}

function envFor(dir, extra) {
  const { PIPELINE_GUARD_OVERRIDE: _a, PIPELINE_REQUIRE_TYPED_HUMAN_OVERRIDE: _b, ...base } = process.env;
  return { ...base, CLAUDE_PROJECT_DIR: dir, ...extra };
}

function viaSpawn(guard, raw, dir, env) {
  const run = spawnSync(process.execPath, [GUARD_FILE[guard]], { input: raw, encoding: "utf8", cwd: dir, env, timeout: 60000 });
  return { exitCode: run.status, stdout: run.stdout ?? "", stderr: run.stderr ?? "" };
}

/** Run `fn` with this process standing in for the hook process: the same environment and the same working directory. */
async function asHookProcess(dir, env, fn) {
  const savedEnv = { ...process.env };
  const savedCwd = process.cwd();
  for (const key of Object.keys(process.env)) delete process.env[key];
  Object.assign(process.env, env);
  process.chdir(dir);
  try { return await fn(); } finally {
    process.chdir(savedCwd);
    for (const key of Object.keys(process.env)) delete process.env[key];
    Object.assign(process.env, savedEnv);
  }
}

const EXPORT_DECLARATION = /^export\s+(?:async\s+)?function\s+evaluatePreToolUse\s*\(/mu;
function assertExported(guard) {
  assert.ok(EXPORT_DECLARATION.test(readFileSync(GUARD_FILE[guard], "utf8")), `guard-${guard}.mjs exports evaluatePreToolUse`);
}

async function viaEvaluate(guard, raw, dir, env) {
  assertExported(guard);
  const { evaluatePreToolUse } = await import(pathToFileURL(GUARD_FILE[guard]).href);
  assert.equal(typeof evaluatePreToolUse, "function", `${guard}: evaluatePreToolUse is exported`);
  let input = null;
  try { input = JSON.parse(raw); } catch { input = null; }
  const verdict = await asHookProcess(dir, env, () => evaluatePreToolUse(input, { raw, env, cwd: dir }));
  return { exitCode: verdict.exitCode, stdout: verdict.stdout, stderr: verdict.stderr };
}

/** The same input, once as a process and once in-process, each from the same starting state. */
async function bothWays(guard, dir, command, extraEnv = {}, tool = { command }) {
  const raw = JSON.stringify({ tool_name: "Bash", tool_input: tool });
  const env = envFor(dir, extraEnv);
  cpSync(dir, `${dir}.pristine`, { recursive: true });
  const spawned = viaSpawn(guard, raw, dir, env);
  const spawnedFiles = snapshot(dir);
  rmSync(dir, { recursive: true, force: true });
  cpSync(`${dir}.pristine`, dir, { recursive: true });
  const evaluated = await viaEvaluate(guard, raw, dir, env);
  const evaluatedFiles = snapshot(dir);
  const mask = (text) => text.replace(TIMESTAMP, "<t>");
  assert.equal(evaluated.exitCode, spawned.exitCode, `${guard} exit code: ${command}`);
  assert.equal(mask(evaluated.stderr), mask(spawned.stderr), `${guard} stderr: ${command}`);
  assert.equal(evaluated.stdout, spawned.stdout, `${guard} stdout: ${command}`);
  assert.deepEqual(evaluatedFiles, spawnedFiles, `${guard} files written: ${command}`);
  return spawned;
}

test("guard-git and guard-push export evaluatePreToolUse (source check: importing a legacy script runs it)", () => {
  for (const guard of ["git", "push"]) assertExported(guard);
});

const COMMIT = 'git commit -m "feat: add the fixture file"';
const PUSH = "git push origin HEAD:refs/heads/feature-test";
const FORCE_PUSH = "git push --force origin HEAD:refs/heads/feature-test";
const GIT_CONFIG = { ".claude/guard-config.json": JSON.stringify({ commitTrailerPolicy: "off" }) };

test("guard-git: evaluator equals spawn on a refused force-push (enrolled)", async () => {
  const dir = repo({ enroll: true, files: GIT_CONFIG });
  const result = await bothWays("git", dir, FORCE_PUSH);
  assert.equal(result.exitCode, 2);
  assert.match(result.stderr, /BLOCKED \(git-guard, plugin pipeline-core\)[^\n]*\nRule ID: GG-01/u);
});

test("guard-git: evaluator equals spawn on the unenrolled dangerous-union path", async () => {
  const dir = repo({ enroll: false });
  const result = await bothWays("git", dir, FORCE_PUSH);
  assert.equal(result.exitCode, 2);
  assert.match(result.stderr, /\[git-guard\] BLOCKED GG-01/u);
});

test("guard-git: evaluator equals spawn on an admitted commit", async () => {
  const dir = repo({ enroll: true, files: GIT_CONFIG });
  const result = await bothWays("git", dir, COMMIT);
  assert.equal(result.exitCode, 0);
});

test("guard-git: evaluator equals spawn on an admitted push shape", async () => {
  const dir = repo({ enroll: true, files: GIT_CONFIG });
  const result = await bothWays("git", dir, PUSH);
  assert.equal(result.exitCode, 0);
});

test("guard-git: evaluator equals spawn on an armed override (same ledger entry, same order of writes)", async () => {
  const dir = repo({ enroll: true, files: GIT_CONFIG });
  const result = await bothWays("git", dir, FORCE_PUSH, { PIPELINE_GUARD_OVERRIDE: "GG-01|tok-s4-equality|equality case" });
  assert.equal(result.exitCode, 1);
  assert.match(result.stderr, /OVERRIDE APPLIED/u);
});

test("guard-git: evaluator equals spawn on empty and malformed input (fail-open)", async () => {
  const dir = repo({ enroll: true, files: GIT_CONFIG });
  for (const raw of ["", "not json", JSON.stringify({ tool_input: {} })]) {
    const env = envFor(dir, {});
    const spawned = viaSpawn("git", raw, dir, env);
    const evaluated = await viaEvaluate("git", raw, dir, env);
    assert.deepEqual(evaluated, spawned, `input ${JSON.stringify(raw)}`);
    assert.equal(spawned.exitCode, 0);
  }
});

test("guard-push: evaluator equals spawn on a refused force-push (gated project)", async () => {
  const dir = repo({ enroll: true, files: { ".claude/pipeline.yaml": "schema: pipeline.manifest.v0\ngates:\n  push:\n    mode: blocking\n    type: human\n    approval: required\n" } });
  const result = await bothWays("push", dir, FORCE_PUSH);
  assert.equal(result.exitCode, 2);
  assert.match(result.stderr, /BLOCKED \(guard-push/u);
});

test("guard-push: evaluator equals spawn on an unenrolled repository without a manifest", async () => {
  const dir = repo({ enroll: false });
  const result = await bothWays("push", dir, PUSH);
  assert.equal(result.exitCode, 0);
});

test("guard-push: evaluator equals spawn on an admitted commit (not a push)", async () => {
  const dir = repo({ enroll: true });
  const result = await bothWays("push", dir, COMMIT);
  assert.equal(result.exitCode, 0);
});

test("guard-push: evaluator equals spawn on an admitted push shape (no manifest, nothing to gate)", async () => {
  const dir = repo({ enroll: true });
  const result = await bothWays("push", dir, PUSH);
  assert.equal(result.exitCode, 0);
});

test("guard-push: evaluator equals spawn on a warning path (invalid manifest, exit 1)", async () => {
  const dir = repo({ enroll: true, files: { ".claude/pipeline.yaml": "gates: [unterminated\n" } });
  const result = await bothWays("push", dir, PUSH);
  assert.equal(result.exitCode, 1);
});

test("guard-push: evaluator equals spawn on empty and malformed input (fail-open)", async () => {
  const dir = repo({ enroll: true });
  for (const raw of ["", "not json", JSON.stringify({ tool_input: {} })]) {
    const env = envFor(dir, {});
    const spawned = viaSpawn("push", raw, dir, env);
    const evaluated = await viaEvaluate("push", raw, dir, env);
    assert.deepEqual(evaluated, spawned, `input ${JSON.stringify(raw)}`);
    assert.equal(spawned.exitCode, 0);
  }
});

test("the evaluators keep no state between calls (a second call on the same guard repeats the verdict)", async () => {
  const dir = repo({ enroll: true, files: GIT_CONFIG });
  const raw = JSON.stringify({ tool_name: "Bash", tool_input: { command: FORCE_PUSH } });
  const env = envFor(dir, {});
  const first = await viaEvaluate("git", raw, dir, env);
  const second = await viaEvaluate("git", raw, dir, env);
  assert.deepEqual(second, first);
  const other = await viaEvaluate("git", JSON.stringify({ tool_name: "Bash", tool_input: { command: COMMIT } }), dir, env);
  assert.equal(other.exitCode, 0, "an earlier refusal does not leak into the next call");
});

test.after(() => { for (const path of cleanup) rmSync(path, { recursive: true, force: true }); });
