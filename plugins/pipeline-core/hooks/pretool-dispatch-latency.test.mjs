// SPDX-License-Identifier: SUL-1.0
/**
 * C73 G9b (AC-264 closest binding; intake B13/D2): the PreToolUse dispatcher pays only for the guards of its own tool, and says how long a call took.
 * Cases are written from the finding ("one hook call costs about 550 ms; cut module loading in the dispatcher"), not from the implementation.
 *
 *   LAT-1  a call loads no guard file of a row its tool does not name (measured with a module resolve trace in the real dispatcher process)
 *   LAT-2  the dispatcher reports its own latency per runner when PIPELINE_HOOK_LATENCY_FILE is set, and writes nothing otherwise
 *   LAT-3  the wall time of a call per tool class stays within a loose regression bound of a bare node start (a regression bound, not a number)
 *
 * Measurement for the slice notes: PIPELINE_LATENCY_RUNS=50 node --test ... runs LAT-3 with 50 calls per class and prints one line per class.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { applyGovernanceScopeDecision, planGovernanceScopeDecision } from "../lib/governance-scope.mjs";
import * as TABLE from "./pretool-guard-table.mjs";

const HOOKS_DIR = dirname(fileURLToPath(import.meta.url));
const DISPATCHER = join(HOOKS_DIR, "pretool-dispatch.mjs");
const RUNS = Math.max(1, Math.min(200, Number(process.env.PIPELINE_LATENCY_RUNS ?? process.argv.find((arg) => /^\d+$/u.test(arg)) ?? 5)));
const WORK = mkdtempSync(join(tmpdir(), "pretool-latency-"));

const TRACE_PRELOAD = join(WORK, "trace-loads.mjs");
writeFileSync(TRACE_PRELOAD, [
  "import { registerHooks } from \"node:module\";",
  "import { appendFileSync } from \"node:fs\";",
  "registerHooks({ resolve(specifier, context, nextResolve) {",
  "  const resolved = nextResolve(specifier, context);",
  "  if (typeof resolved.url === \"string\" && resolved.url.startsWith(\"file:\")) appendFileSync(process.env.PTL_LOAD_LOG, `${resolved.url}\\n`);",
  "  return resolved;",
  "} });",
  "",
].join("\n"));

function enrolledRepo() {
  const root = mkdtempSync(join(WORK, "repo-"));
  execFileSync("git", ["init", "--quiet"], { cwd: root });
  const plan = planGovernanceScopeDecision({ rootDir: root, decision: "enroll", by: "pretool latency fixture" });
  assert.equal(applyGovernanceScopeDecision(plan, { activate: true, planSha256: plan.planSha256 }).state, "active");
  return root;
}
const ROOT = enrolledRepo();

const CLASSES = {
  SendMessage: { to: "nobody", message: "probe" },
  TodoWrite: { todos: [] },
  WebFetch: { url: "https://example.invalid", prompt: "probe" },
  Read: { file_path: join(ROOT, "README.md") },
  Edit: { file_path: join(ROOT, "a.txt"), old_string: "a", new_string: "b" },
  Bash: { command: "git status --short", description: "probe" },
};

function runDispatcher(tool, { runnerArgs = ["--runner", "claude"], env = {}, preload = null } = {}) {
  const payload = JSON.stringify({ tool_name: tool, tool_input: CLASSES[tool], session_id: "latency", cwd: ROOT });
  const args = [...(preload ? ["--import", pathToFileURL(preload).href] : []), DISPATCHER, ...runnerArgs];
  const started = process.hrtime.bigint();
  const run = spawnSync(process.execPath, args, { cwd: ROOT, input: payload, encoding: "utf8", env: { ...process.env, CLAUDE_PROJECT_DIR: ROOT, ...env }, timeout: 60000 });
  return { run, ms: Number(process.hrtime.bigint() - started) / 1e6 };
}
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

test("LAT-1 a call loads no guard file of a row its tool does not name (the five in-process evaluators included)", { skip: typeof process.getBuiltinModule("node:module")?.registerHooks === "function" ? false : "module.registerHooks is unavailable" }, () => {
  const guardFileOf = (id) => TABLE.GUARDS[id].module ?? TABLE.GUARDS[id].file;
  // A named guard may itself import another guard file (guard-slicing.mjs reaches guard-dispatch.mjs); that edge is the guard's, not the dispatcher's.
  const withOwnImports = (files) => {
    const all = new Set(files);
    for (const file of all) {
      for (const match of readFileSync(join(HOOKS_DIR, file), "utf8").matchAll(/from\s+["']\.\/(guard-[^"']+\.mjs)["']/gu)) all.add(match[1]);
    }
    return all;
  };
  for (const tool of Object.keys(CLASSES)) {
    const named = withOwnImports(TABLE.TOOLS[tool].map(guardFileOf));
    const log = join(WORK, `loads-${tool}.log`);
    const { run } = runDispatcher(tool, { env: { PTL_LOAD_LOG: log }, preload: TRACE_PRELOAD });
    assert.ok(run.status !== null && run.status <= 2, `${tool}: the dispatcher ran (${run.status}) ${run.stderr.slice(0, 300)}`);
    assert.ok(existsSync(log), `${tool}: the resolve trace is written (the trace itself works)`);
    const loaded = new Set(readFileSync(log, "utf8").split("\n").filter(Boolean).map((url) => basename(fileURLToPath(url))));
    assert.ok(loaded.has("pretool-guard-table.mjs"), `${tool}: the trace sees the dispatcher's own imports`);
    const wrong = Object.keys(TABLE.GUARDS).map(guardFileOf).filter((file) => !named.has(file) && loaded.has(file));
    assert.deepEqual(wrong, [], `${tool}: guard files loaded although the tool's table row does not name them`);
  }
});

test("LAT-4 a light call does not resolve the onboarding-continuity import graph (C74 W3, B13/D2: the governance scope observation needs none of it)", { skip: typeof process.getBuiltinModule("node:module")?.registerHooks === "function" ? false : "module.registerHooks is unavailable" }, () => {
  // Only the tools whose table row has neither lifecycle-ready nor slicing. C74 W5: lib/guard/denial-telemetry.mjs now loads onboarding-continuity.mjs at its first denial only, but a Read or Bash call
  // (lifecycle-ready) still resolves it: lib/guard/evaluate.mjs:7 and command-catalogue.mjs:10 import project-onboarding-v3.mjs statically, and the readiness inspection every governed call runs needs it. Follow-up outside this slice.
  // C74 W6 (measured): Read and Bash cannot join this list inside the allowed files. Every lifecycle-ready call runs requireProjectOnboardingReady (lib/guard/lifecycle-gate.mjs:72), and
  // lib/project-onboarding-ready-gate.mjs:7-17 imports project-onboarding-v3.mjs statically and derives constants from it at load; lib/guard/constants.mjs:7 imports that gate. A lazy load in
  // evaluate.mjs / command-catalogue.mjs / denial-telemetry.mjs alone left Read and Bash RED. Needs the ready gate (or a smaller inspect core) and constants.mjs: a design decision.
  for (const tool of ["SendMessage", "WebFetch"]) {
    const log = join(WORK, `loads-light-${tool}.log`);
    const { run } = runDispatcher(tool, { env: { PTL_LOAD_LOG: log }, preload: TRACE_PRELOAD });
    assert.ok(run.status !== null && run.status <= 2, `${tool}: the dispatcher ran (${run.status}) ${run.stderr.slice(0, 300)}`);
    const loaded = new Set(readFileSync(log, "utf8").split("\n").filter(Boolean).map((url) => basename(fileURLToPath(url))));
    assert.ok(loaded.has("governance-scope.mjs"), `${tool}: the call still observes the governance scope (the trace sees it)`);
    for (const heavy of ["onboarding-continuity.mjs", "codex-onboarding-runtime.mjs"]) assert.ok(!loaded.has(heavy), `${tool}: ${heavy} is only for an enrollment decision, not for a scope observation`);
  }
});

test("LAT-5 the denial telemetry loads the onboarding graph at its first use, and the lazy reader is the real one (C74 W5)", () => {
  const source = readFileSync(join(HOOKS_DIR, "..", "lib", "guard", "denial-telemetry.mjs"), "utf8");
  assert.ok(!/^import\s[^;]*onboarding-continuity\.mjs/mu.test(source), "no static import of onboarding-continuity.mjs");
  assert.match(source, /createRequire\(import\.meta\.url\)\("\.\.\/onboarding-continuity\.mjs"\)\.readOnboardingIntakeCheckpoint/u);
  const real = createRequire(import.meta.url)("../lib/onboarding-continuity.mjs");
  assert.equal(typeof real.readOnboardingIntakeCheckpoint, "function", "the name the lazy reader resolves exists on the module");
});

test("LAT-2 the dispatcher reports its own latency per runner in an opt-in file, and writes nothing without it", () => {
  const file = join(WORK, "latency.jsonl");
  const { run } = runDispatcher("SendMessage", { env: { PIPELINE_HOOK_LATENCY_FILE: file } });
  assert.ok(run.status !== null && run.status <= 2, run.stderr);
  runDispatcher("Read", { runnerArgs: ["--runner", "codex"], env: { PIPELINE_HOOK_LATENCY_FILE: file } });
  runDispatcher("Read", { runnerArgs: [], env: { PIPELINE_HOOK_LATENCY_FILE: file } });
  assert.ok(existsSync(file), "the latency file is written when asked for");
  const lines = readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
  assert.equal(lines.length, 3, "one line per call");
  assert.deepEqual(lines.map((line) => [line.tool, line.runner]), [["SendMessage", "claude"], ["Read", "codex"], ["Read", null]]);
  for (const line of lines) {
    assert.equal(line.schema, "pipeline.hook-latency.v1");
    assert.equal(line.hook, "pretool-dispatch");
    assert.ok([0, 1, 2].includes(line.exitCode));
    assert.ok(Number.isFinite(line.totalMs) && line.totalMs > 0, "totalMs: from process start to the verdict");
    assert.ok(Number.isFinite(line.chainMs) && line.chainMs >= 0 && line.chainMs <= line.totalMs, "chainMs: the guards only, never more than the total");
  }
  const none = join(WORK, "never.jsonl");
  runDispatcher("Read", { env: { PIPELINE_HOOK_LATENCY_FILE: "" } });
  assert.ok(!existsSync(none) && readFileSync(file, "utf8").split("\n").filter(Boolean).length === 3, "an empty path writes nothing, and nothing else is ever written");
});

test("LAT-3 per tool class the call stays within a loose regression bound of a bare node start (one line per class is printed)", () => {
  const bare = [];
  const bareFile = join(WORK, "bare.mjs");
  writeFileSync(bareFile, "\n");
  for (let index = 0; index < RUNS; index += 1) {
    const started = process.hrtime.bigint();
    spawnSync(process.execPath, [bareFile], { encoding: "utf8" });
    bare.push(Number(process.hrtime.bigint() - started) / 1e6);
  }
  const bareMs = median(bare);
  console.log(`LATENCY runs=${RUNS} node-start median ${bareMs.toFixed(0)} ms (${process.platform}, node ${process.version})`);
  for (const tool of Object.keys(CLASSES)) {
    const samples = [];
    const reported = join(WORK, `reported-${tool}.jsonl`); // the dispatcher's own account of the same calls (LAT-2's line)
    for (let index = 0; index < RUNS; index += 1) samples.push(runDispatcher(tool, { env: { PIPELINE_HOOK_LATENCY_FILE: reported } }).ms);
    const sorted = [...samples].sort((a, b) => a - b);
    const own = readFileSync(reported, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
    console.log(`LATENCY ${tool.padEnd(12)} median ${median(samples).toFixed(0)} ms  min ${sorted[0].toFixed(0)}  max ${sorted.at(-1).toFixed(0)}  over a bare node start ${(median(samples) - bareMs).toFixed(0)} ms; self-reported: process ${median(own.map((line) => line.totalMs)).toFixed(0)} ms, guard chain ${median(own.map((line) => line.chainMs)).toFixed(0)} ms`);
    assert.equal(own.length, RUNS, `${tool}: one self-reported line per call`);
    assert.ok(median(samples) <= 10 * bareMs + 1500, `${tool}: median ${median(samples).toFixed(0)} ms exceeds the regression bound of 10 x ${bareMs.toFixed(0)} ms + 1500 ms`);
  }
});

test.after(() => { try { rmSync(WORK, { recursive: true, force: true }); } catch { /* a temp directory */ } });
