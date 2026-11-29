#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * guard-dispatch.mjs -- evaluate-versus-spawn equality (ADR-0127 Decision 2, design slice S5, extraction only).
 *
 * `evaluatePreToolUse(input, ctx)` is the rule body of the dispatch guard as an in-process function: it returns the exit code, the
 * stdout (an `updatedInput` answer, any additionalContext) and the stderr, and never calls `process.exit`, never writes to the process
 * streams. The direct entry point (`node guard-dispatch.mjs`, stdin to exit code) must stay what it was. The cases below run ONE
 * call both ways from the same pristine fixture and compare the verdict and the files the guard wrote:
 *
 *   spawn     `node hooks/guard-dispatch.mjs` with the call on stdin, exactly as the host starts it;
 *   evaluate  a child process that imports the module and calls `evaluatePreToolUse(input, { raw, env, cwd })` (a child, so a body
 *             that regressed to `process.exit` fails this suite instead of ending it; the child reports any `process.exit` call and
 *             any write to its own stdout/stderr as a leak).
 *
 * The evaluator is not wired anywhere yet (the table row, the dispatcher and the stdout merge are later steps).
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { recordConsentGiven } from "../lib/onboarding-consent-marker.mjs";
import { applyGovernanceScopeDecision, planGovernanceScopeDecision } from "../lib/governance-scope.mjs";
import { parseNativeGoldfishBriefing } from "../lib/native-goldfish-host-return.mjs";
import { nativeContractFixtureParent, prepareApprovedItemCourseFixture } from "../lib/test-item-approved-course-fixture.mjs";
import { runDispatchBriefing } from "../scripts/dispatch-briefing.mjs";
import { createHash } from "node:crypto";

const HOOKS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(HOOKS_DIR, "..", "..", "..");
const SCRATCH_ROOT = join(REPO_ROOT, "scratch");
mkdirSync(SCRATCH_ROOT, { recursive: true }); // a fresh checkout has no scratch/
const GUARD = join(HOOKS_DIR, "guard-dispatch.mjs");
const SLICE = "GD-ITEM-BG";

const RUNNER_DIR = mkdtempSync(join(SCRATCH_ROOT, "guard-evaluate-equality-s5-"));
process.once("exit", () => rmSync(RUNNER_DIR, { recursive: true, force: true }));
const RUNNER = join(RUNNER_DIR, "evaluate-runner.mjs");
writeFileSync(RUNNER, `
import { readFileSync, writeSync } from "node:fs";
import { pathToFileURL } from "node:url";
const leaks = [];
const realExit = process.exit;
process.exit = (code) => { leaks.push("process.exit(" + code + ")"); throw new Error("process.exit called by the evaluator"); };
process.stdout.write = (chunk) => { leaks.push("stdout:" + String(chunk).slice(0, 80)); return true; };
process.stderr.write = (chunk) => { leaks.push("stderr:" + String(chunk).slice(0, 80)); return true; };
const mod = await import(pathToFileURL(process.argv[2]).href);
const raw = readFileSync(0, "utf8");
let input = null;
try { input = JSON.parse(raw); } catch { input = null; }
let result;
if (typeof mod.evaluatePreToolUse !== "function") result = { missing: true };
else {
  const verdict = await mod.evaluatePreToolUse(input, { raw, env: process.env, cwd: process.cwd() });
  result = { verdict };
}
result.leaks = leaks;
writeSync(1, JSON.stringify(result));
realExit(0);
`);

// ---------------------------------------------------------------- fixtures

function childEnv(root) {
  const env = { ...process.env, CLAUDE_PROJECT_DIR: root };
  delete env.PIPELINE_AUTHORITY_TRACE;
  delete env.PIPELINE_AUTHORITY_TRACE_FILE;
  delete env.NODE_TEST_CONTEXT;
  return env;
}

function newEnrolledRepo(label) {
  const root = realpathSync(mkdtempSync(join(SCRATCH_ROOT, `guard-evaluate-equality-s5-${label}-`)));
  execFileSync("git", ["init", "--quiet"], { cwd: root });
  const plan = planGovernanceScopeDecision({ rootDir: root, decision: "enroll", by: "guard evaluate equality fixture" });
  assert.equal(applyGovernanceScopeDecision(plan, { activate: true, planSha256: plan.planSha256 }).state, "active");
  return root;
}

const sha256Of = (text) => createHash("sha256").update(text, "utf8").digest("hex");
const markerLineOf = (text) => text.split("\n").find((line) => line.startsWith("<!-- pipeline-briefing-generator:v1 sha256="));

/** An approved-course project (a real commit, a real plan approval) and a briefing from the real generator, handed over as a pointer. */
function goldfishPointerFixture() {
  const root = realpathSync(mkdtempSync(join(nativeContractFixtureParent(), "guard-evaluate-equality-s5-goldfish-")));
  prepareApprovedItemCourseFixture({ root, calibrationExtra: { handover: "docs/state.md" } });
  recordConsentGiven({ rootDir: root });
  mkdirSync(join(root, "scratch"), { recursive: true });
  writeFileSync(join(root, "scratch", "pkg.json"), JSON.stringify({
    id: SLICE, item: "unit-item", criterion: "AC-1", agentType: "goldfish-implementor", modelId: "claude-sonnet-5-5", modelWhy: "role default",
    check: "src/change.test.mjs", paths: ["src/change.mjs"], spec: "specs/unit/spec.md", title: "Fixture title", ac: "AC-1", goal: "Fixture goal text.",
    context: ["`src/change.mjs` -- the module."], targeted: ["`node --test src/change.test.mjs` (green)"], forbidden: ["Fixture forbidden rule."], stops: ["Fixture stop rule."],
  }));
  const built = runDispatchBriefing(["build", "--root", root, "--package", "scratch/pkg.json"], {
    observePreflight: () => ({ rulesetSource: { selectedPlugin: { id: "pipeline-core", version: "9.9.9+test" }, loadedIdentity: { status: "available", algorithm: "content-sha256", value: "c".repeat(64) } } }),
    resolveBaseline: () => ({ status: "ready", entries: [] }),
    claudeRoute: (taskRoute) => ({ taskRoute, runner: "claude", role: "worker", state: "default", selector: { kind: "alias", value: "sonnet" }, effort: "medium" }),
  });
  assert.equal(built.ok, true, `the generator must build the fixture briefing -- ${JSON.stringify(built).slice(0, 300)}`);
  assert.equal(parseNativeGoldfishBriefing(built.text).ok, true, "the generated briefing must parse");
  writeFileSync(join(root, "scratch", "briefing-s5.md"), built.text);
  const pointer = `${markerLineOf(built.text)}\npipeline-briefing-file: scratch/briefing-s5.md sha256=${sha256Of(built.text)}\n`;
  return { root, text: built.text, pointer };
}

// The source facts of a producer are listed in the order of their file identities, which differ between a fixture and its restored copy.
function orderIndependent(text) {
  try {
    const sorted = (value) => {
      if (Array.isArray(value)) return value.map(sorted);
      if (value === null || typeof value !== "object") return value;
      return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, key === "sourceFacts" && Array.isArray(inner)
        ? inner.map(sorted).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))) : sorted(inner)]));
    };
    return JSON.stringify(sorted(JSON.parse(text)));
  } catch {
    return text;
  }
}

// State the guard wrote: every file under the fixture except the git object store, with timestamps and process ids masked.
function snapshot(root) {
  const out = {};
  const walk = (dir) => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      const rel = relative(root, path).split("\\").join("/");
      if (rel === ".git/objects" || rel === ".git/index" || rel === ".git/hooks" || rel === ".git/logs" || rel === ".git/info" || rel === ".git/refs") continue;
      if (statSync(path).isDirectory()) { walk(path); continue; }
      if (rel.endsWith(".key")) { out[rel] = "<random key material>"; continue; }
      // A pending state is named and bound by digests of a fresh owner nonce and a fresh descriptor: masked on both sides.
      // The member ids are random, and the file identities (dev, ino) differ between a fixture and its restored copy.
      out[rel.replace(/\b[0-9a-f]{64}\b/gu, "<sha256>").replace(/member-[0-9a-f]{32}/gu, "member-<id>")] = readFileSync(path, "utf8")
        .replace(/\b[0-9a-f]{64}\b/gu, "<sha256>")
        .replace(/member-[0-9a-f]{32}/gu, "member-<id>")
        .replace(/"(?:dev|ino)":\s*"\d+"/gu, "\"<n>\":\"0\"")
        .replace(/"ownerNonce":\s*"[A-Za-z0-9_-]+"/gu, "\"ownerNonce\":\"<nonce>\"")
        .replace(/^[\s\S]*$/u, orderIndependent)
        .replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z/gu, "<time>")
        .replace(/"(?:pid|atMs|at_ms|updatedAtMs|startedAtMs|observedAtMs|mtimeMs|createdAtMs|expiresAtMs)":\s*\d+/gu, "\"<n>\":0");
    }
  };
  walk(root);
  return out;
}

function spawnGuard(raw, root) {
  const run = spawnSync(process.execPath, [GUARD], { cwd: root, env: childEnv(root), input: raw, encoding: "utf8", timeout: 120000 });
  return { exitCode: run.status, stdout: run.stdout ?? "", stderr: run.stderr ?? "", error: run.error?.code ?? null };
}

function evaluateGuard(raw, root) {
  const run = spawnSync(process.execPath, [RUNNER, GUARD], { cwd: root, env: childEnv(root), input: raw, encoding: "utf8", timeout: 120000 });
  assert.equal(run.status, 0, `the evaluate runner must finish -- ${(run.stderr ?? "").trim().slice(0, 400)}`);
  const result = JSON.parse(run.stdout);
  assert.ok(!result.missing, "hooks/guard-dispatch.mjs must export evaluatePreToolUse(input, ctx)");
  assert.deepEqual(result.leaks, [], "the evaluator must never call process.exit nor write to the process streams");
  return result.verdict;
}

// A copy that keeps the modes: the private state of the admission is accepted only as owner-only (no group or other bits).
function copyTree(from, to) {
  const info = lstatSync(from);
  if (info.isSymbolicLink()) { symlinkSync(readlinkSync(from), to); return; }
  if (info.isDirectory()) {
    mkdirSync(to);
    for (const name of readdirSync(from)) copyTree(join(from, name), join(to, name));
    chmodSync(to, info.mode & 0o7777);
    return;
  }
  copyFileSync(from, to);
  chmodSync(to, info.mode & 0o7777);
}

// The phase marks of the admission carry the seconds elapsed since the process started: the one text that differs between two runs.
const unvolatile = (text) => text.replace(/ at \d+\.\ds\n/gu, " at <s>s\n");

/** Run one call both ways from the same pristine fixture; the second run starts from the bytes the first one found. */
function bothWays(raw, root) {
  const pristine = `${root}-pristine`;
  copyTree(root, pristine);
  try {
    const spawned = spawnGuard(raw, root);
    const spawnedState = snapshot(root);
    rmSync(root, { recursive: true, force: true });
    copyTree(pristine, root);
    const before = snapshot(root);
    const evaluated = evaluateGuard(raw, root);
    const evaluatedState = snapshot(root);
    return { spawned, spawnedState, evaluated, evaluatedState, before };
  } finally {
    rmSync(pristine, { recursive: true, force: true });
  }
}

const CLEAN_CRITIC = [
  "Independent Critic review. Build your own input from the references below.",
  "DIFF RANGE: 754b32b..1568fe3",
  "SPEC: specs/sprint-nova-epic/spec.md",
  "GUARDRAILS: guardrails/global.md",
  "EVIDENCE ARTIFACTS: evidence/verify-latest.json",
  "TASK FRAME: risk class high; Ruleset-SHA: 0f38b425; Model: claude-opus-5.",
  "- **Tool budget (hard cap, first-class field):** ≤24 tool uses.",
].join("\n");

function assertEqualVerdicts(label, result) {
  assert.equal(result.spawned.error, null, `${label}: the guard did not start`);
  assert.equal(result.evaluated.exitCode, result.spawned.exitCode, `${label}: exit code (spawn stderr: ${result.spawned.stderr.slice(-500)}; evaluate stderr: ${result.evaluated.stderr.slice(-500)})`);
  assert.equal(result.evaluated.stdout, result.spawned.stdout, `${label}: stdout byte for byte`);
  assert.equal(unvolatile(result.evaluated.stderr), unvolatile(result.spawned.stderr), `${label}: stderr byte for byte`);
  assert.deepEqual(result.evaluatedState, result.spawnedState, `${label}: files written`);
}

// ---------------------------------------------------------------- cases

test("S5-01 a refused freehand Critic prompt: the evaluator and the spawned guard return the same exit code, stdout and stderr and write the same files", () => {
  const root = newEnrolledRepo("refused");
  try {
    const raw = JSON.stringify({ session_id: "s5-refused", cwd: root, tool_name: "Task", tool_use_id: "toolu_s5_refused",
      tool_input: { subagent_type: "pipeline-core:critic", model: "sonnet", prompt: `${CLEAN_CRITIC}\n\nWHAT THE CHANGE CLAIMS (verify each):\n 1. x` } });
    const result = bothWays(raw, root);
    assert.equal(result.spawned.exitCode, 2, `non-vacuity: the spawned guard refuses -- ${result.spawned.stderr.slice(0, 300)}`);
    assert.ok(result.spawned.stderr.includes("DISPATCH-CONTAMINATION-CLAIMS-LIST"), result.spawned.stderr.slice(0, 300));
    assertEqualVerdicts("refused Critic", result);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("S5-02 an admitted Goldfish pointer dispatch: the same updatedInput (the verified briefing text), exit code, stderr and files written", () => {
  const fixture = goldfishPointerFixture();
  try {
    const raw = JSON.stringify({ cwd: fixture.root, session_id: "s5-goldfish", tool_name: "Agent", tool_use_id: "toolu_s5_goldfish",
      tool_input: { subagent_type: "pipeline-core:goldfish-implementor", model: "sonnet", prompt: fixture.pointer } });
    const result = bothWays(raw, fixture.root);
    assert.equal(result.spawned.exitCode, 0, `non-vacuity: the spawned guard admits -- ${result.spawned.stderr.slice(0, 400)}`);
    const answer = JSON.parse(result.spawned.stdout);
    assert.equal(answer.hookSpecificOutput.updatedInput.prompt, fixture.text, "non-vacuity: the child receives exactly the file bytes");
    assert.notDeepEqual(result.spawnedState, result.before, "non-vacuity: the admission moved some state");
    assertEqualVerdicts("Goldfish pointer", result);
    assert.deepEqual(JSON.parse(result.evaluated.stdout).hookSpecificOutput.updatedInput, answer.hookSpecificOutput.updatedInput, "updatedInput");
  } finally {
    rmSync(fixture.root, { recursive: true, force: true });
  }
});

test("S5-03 a Workflow call carrying an agent() dispatch: the same exit code, stdout, stderr and files written", () => {
  const root = newEnrolledRepo("workflow");
  try {
    const raw = JSON.stringify({ session_id: "s5-workflow", cwd: root, tool_name: "Workflow", tool_use_id: "toolu_s5_workflow",
      tool_input: { script: `
async function main() {
  const result = await agent({
    agentType: 'pipeline-core:critic',
    prompt: \`${CLEAN_CRITIC}\`,
    isolation: 'worktree',
  });
  return result;
}
` } });
    const result = bothWays(raw, root);
    assert.equal(result.spawned.exitCode, 0, `non-vacuity: the spawned guard admits the Workflow -- ${result.spawned.stderr.slice(-900)}`);
    assert.ok(result.spawned.stderr.includes("WARNING (guard-dispatch)"), "non-vacuity: the call carries a warning on stderr");
    assert.notDeepEqual(result.spawnedState, result.before, "non-vacuity: the admission wrote the pending budget binding");
    assertEqualVerdicts("Workflow", result);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("S5-04 unreadable input and a call without a tool input are exit 0 with no output, as the direct entry decides", () => {
  const root = newEnrolledRepo("noinput");
  try {
    for (const raw of ["not json", "null", JSON.stringify({ tool_name: "Task" })]) {
      const spawned = spawnGuard(raw, root);
      const evaluated = evaluateGuard(raw, root);
      assert.deepEqual(evaluated, { exitCode: spawned.exitCode, stdout: spawned.stdout, stderr: spawned.stderr }, JSON.stringify(raw));
      assert.equal(evaluated.exitCode, 0);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
