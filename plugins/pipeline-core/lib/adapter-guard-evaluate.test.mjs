// SPDX-License-Identifier: SUL-1.0
/**
 * adapter-guard-evaluate.test.mjs -- C71 AA (ADR-0127 addendum, item 1; AC-264).
 *
 * The Codex and Antigravity adapters run each guard that exposes an evaluator inside their own process. This suite proves the
 * in-process route returns the SAME {status, stdout, stderr} the spawn route returns today, for every guard that exposes an
 * evaluator now, on a refusing and on an admitted input, under both adapters' env shapes; that a guard without an export is
 * spawned and never imported; that a throw or a blown budget is a failed child (status null + error, never a warning); and that
 * process.env is untouched by an in-process run.
 *
 * Discriminating setup: the test process runs with a cwd and (usually) a CLAUDE_PROJECT_DIR that are NOT the fixture project, so a
 * guard that silently read the process's own cwd/env instead of the context the adapter passes would differ from its spawned twin.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const HOOKS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "hooks");
const loaded = await import("./adapter-guard-evaluate.mjs").catch((error) => ({ importError: error }));
const runAdapterGuard = loaded.runAdapterGuard;
const noSpawn = () => { throw new Error("the spawn route must not be used for a guard that exposes an evaluator"); };
// A fixture guard in a fixture hooks directory is registered through the helper's own `guards` table (tests only).
const fixtureGuards = (...files) => Object.fromEntries(files.map((file) => [file, { call: loaded.evaluatorGuard, needsExport: true }]));

const cleanup = [];
// A decoy CLAUDE_PROJECT_DIR in the test process: a guard that read the process env instead of the context env would see an
// unenrolled directory and differ from its spawned twin (which gets the fixture project from the adapter's env).
const decoyProject = mkdtempSync(join(tmpdir(), "adapter-guard-eval-decoy-"));
cleanup.push(decoyProject);
const realProjectDir = process.env.CLAUDE_PROJECT_DIR;
process.env.CLAUDE_PROJECT_DIR = decoyProject;
after(() => {
  if (realProjectDir === undefined) delete process.env.CLAUDE_PROJECT_DIR; else process.env.CLAUDE_PROJECT_DIR = realProjectDir;
  for (const dir of cleanup) rmSync(dir, { recursive: true, force: true });
});

function enrolledProject() {
  const root = mkdtempSync(join(tmpdir(), "adapter-guard-eval-"));
  cleanup.push(root);
  mkdirSync(join(root, ".claude"), { recursive: true });
  mkdirSync(join(root, ".agent-pipeline"), { recursive: true });
  writeFileSync(join(root, ".agent-pipeline", "onboarding-consent.json"), JSON.stringify({
    schema: "pipeline.onboarding-consent-marker.v1", status: "consent-given-onboarding-incomplete", consentGivenAt: "2026-10-02T00:00:00.000Z",
  }));
  writeFileSync(join(root, ".claude", "guard-config.json"), JSON.stringify({
    protectedTestPaths: [{ id: "AA-LOCKED", pattern: "locked\\.test\\.mjs$", reason: "locked fixture" }],
  }));
  return root;
}

// The two adapters' env shapes, exactly as codex-pretool-guard.mjs and antigravity-pretool-guard.mjs build them today.
const ADAPTERS = {
  codex: (root) => ({ ...process.env, CLAUDE_PROJECT_DIR: root, PIPELINE_REQUIRE_TYPED_HUMAN_OVERRIDE: "1", PIPELINE_SUBAGENT_CALL: "0" }),
  antigravity: (root) => ({ ...process.env, CLAUDE_PROJECT_DIR: root, PIPELINE_REQUIRE_TYPED_HUMAN_OVERRIDE: "1", PIPELINE_SUBAGENT_CALL: "1" }),
};

function spawnRoute(guardFile, raw, root, env, args = []) {
  const run = spawnSync(process.execPath, [join(HOOKS_DIR, guardFile), ...args], { cwd: root, env, input: raw, encoding: "utf8" });
  return { status: run.status, stdout: run.stdout, stderr: run.stderr };
}

const edit = (file) => JSON.stringify({ tool_name: "Edit", tool_input: { file_path: file, old_string: "a", new_string: "b" } });
const write = (file, content) => JSON.stringify({ tool_name: "Write", tool_input: { file_path: file, content } });

const ACTIVE_UNAPPROVED_STATE = { schema: "pipeline.state.v0", activeFeature: { id: "aa-feature", planPath: "docs/aa-plan.md", phase: "design" }, planApproved: false };
/** A dev-plan gate in blocking mode plus the given state file text (devplan and the EL-01 tripwire both read them). */
function writeDevPlanGate(root, stateText) {
  writeFileSync(join(root, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\ngates:\n  dev-plan:\n    mode: blocking\n    type: human\n");
  writeFileSync(join(root, ".claude", "pipeline-state.json"), stateText);
}

/** guard file -> [label, raw payload factory (root) -> text, expected exit (the spawn route is the oracle; this pins that both kinds occur)] */
const CASES = {
  "guard-testpath.mjs": [
    ["refusing", () => edit("locked.test.mjs"), 2],
    ["admitted", () => edit("src/app.mjs"), 0],
  ],
  "guard-devplan.mjs": [
    ["refusing", (root) => { writeDevPlanGate(root, JSON.stringify(ACTIVE_UNAPPROVED_STATE)); return edit("src/app.mjs"); }, 2],
    ["admitted", () => edit("docs/notes.md"), 0],
    ["unreadable", () => "not json", 0],
  ],
  "guard-el01-tripwire.mjs": [
    ["refusing", (root) => { writeDevPlanGate(root, "{ not json"); return edit("src/app.mjs"); }, { codex: 2, antigravity: 0 }], // a bound subagent (PIPELINE_SUBAGENT_CALL=1) may write
    ["admitted", () => edit("docs/notes.md"), 0],
    ["unreadable", () => "not json", 0],
  ],
  "guard-onboarding-consent-lock.mjs": [
    ["refusing", () => edit("src/app.mjs"), 2],
    ["admitted", () => JSON.stringify({ tool_name: "Bash", tool_input: { command: "ls" } }), 0],
    ["unreadable", () => "not json", 0],
  ],
  "guard-handover-size.mjs": [
    ["refusing", () => write("docs/state.md", "x".repeat(2_000_000)), 2],
    ["admitted", () => write("src/app.mjs", "small"), 0],
  ],
  "guard-slicing.mjs": [
    ["admitted", () => JSON.stringify({ tool_name: "Edit", tool_input: { file_path: "a.mjs" } }), 0],
    ["unreadable", () => "not json", 0],
  ],
  "guard-lifecycle-ready.mjs": [
    ["admitted", () => JSON.stringify({ tool_name: "Bash", tool_input: { command: "git status --short" } }), 0],
    ["refusing", () => JSON.stringify({ tool_name: "Bash", tool_input: { command: "git status ; git log" } }), 2],
  ],
};

test("the shared helper exists and exports runAdapterGuard", () => {
  assert.equal(loaded.importError, undefined, `lib/adapter-guard-evaluate.mjs must import: ${loaded.importError?.message}`);
  assert.equal(typeof runAdapterGuard, "function");
});

for (const [adapterName, makeEnv] of Object.entries(ADAPTERS)) {
  for (const [guardFile, cases] of Object.entries(CASES)) {
    for (const [label, makeRaw, expectedExit] of cases) {
      test(`${adapterName}: ${guardFile} (${label}) returns the same verdict in-process as through the spawn route`, async () => {
        assert.equal(typeof runAdapterGuard, "function", "the helper must exist");
        const root = enrolledProject();
        const env = makeEnv(root);
        const runner = guardFile === "guard-lifecycle-ready.mjs" ? adapterName : null;
        const raw = makeRaw(root); // may write the fixture's gate and state files first
        const spawned = spawnRoute(guardFile, raw, root, env, runner === null ? [] : ["--runner", runner]);
        const inProcess = await runAdapterGuard({ guardFile, raw, projectRoot: root, env, runner, timeoutMs: 60_000, spawnGuard: noSpawn });
        assert.equal(inProcess.route, "in-process", `${guardFile} must run in-process`);
        assert.equal(inProcess.status, spawned.status, `${guardFile} ${label}: exit status\n${inProcess.stderr}\n--- spawn:\n${spawned.stderr}`);
        assert.equal(inProcess.stderr, spawned.stderr, `${guardFile} ${label}: stderr`);
        assert.equal(inProcess.stdout, spawned.stdout, `${guardFile} ${label}: stdout`);
        assert.equal(spawned.status, typeof expectedExit === "number" ? expectedExit : expectedExit[adapterName],`${guardFile} ${label}: the oracle itself must show this kind of input (${spawned.stderr})`);
      });
    }
  }
}

test("a guard module without an evaluator export is spawned, never imported", async () => {
  assert.equal(typeof runAdapterGuard, "function", "the helper must exist");
  const hooksDir = mkdtempSync(join(tmpdir(), "adapter-guard-eval-hooks-"));
  cleanup.push(hooksDir);
  // Importing this file would end the test process (exit 7): reaching the assertions proves it was not imported.
  writeFileSync(join(hooksDir, "guard-fixture-noexport.mjs"), "process.exit(7);\n");
  let spawned = 0;
  const result = await runAdapterGuard({
    guardFile: "guard-fixture-noexport.mjs", raw: "{}", projectRoot: hooksDir, env: {}, hooksDir, timeoutMs: 5_000, guards: fixtureGuards("guard-fixture-noexport.mjs"),
    spawnGuard: () => { spawned += 1; return { status: 2, stdout: "", stderr: "from the spawn route\n" }; },
  });
  assert.equal(spawned, 1);
  assert.equal(result.route, "spawn");
  assert.equal(result.status, 2);
  assert.equal(result.stderr, "from the spawn route\n");
});

test("a guard that throws is reported as a failed child (no status, an error), never as a warning", async () => {
  assert.equal(typeof runAdapterGuard, "function", "the helper must exist");
  const hooksDir = mkdtempSync(join(tmpdir(), "adapter-guard-eval-hooks-"));
  cleanup.push(hooksDir);
  writeFileSync(join(hooksDir, "guard-fixture-throw.mjs"), "export function evaluatePreToolUse() { throw new TypeError(\"boom\"); }\n");
  const root = enrolledProject();
  const result = await runAdapterGuard({ guardFile: "guard-fixture-throw.mjs", raw: "{}", projectRoot: root, env: { CLAUDE_PROJECT_DIR: root }, hooksDir, timeoutMs: 5_000, spawnGuard: noSpawn, guards: fixtureGuards("guard-fixture-throw.mjs") });
  assert.equal(result.status, null);
  assert.equal(result.error?.name, "TypeError");
});

test("a guard that exceeds its budget is reported as a timed-out child (ETIMEDOUT), synchronous or asynchronous", async () => {
  assert.equal(typeof runAdapterGuard, "function", "the helper must exist");
  const hooksDir = mkdtempSync(join(tmpdir(), "adapter-guard-eval-hooks-"));
  cleanup.push(hooksDir);
  writeFileSync(join(hooksDir, "guard-fixture-spin.mjs"), "export function evaluatePreToolUse() { const end = Date.now() + 150; while (Date.now() < end); return { exitCode: 0 }; }\n");
  writeFileSync(join(hooksDir, "guard-fixture-hang.mjs"), "export function evaluatePreToolUse() { return new Promise(() => {}); }\n");
  for (const guardFile of ["guard-fixture-spin.mjs", "guard-fixture-hang.mjs"]) {
    const root = enrolledProject();
    const result = await runAdapterGuard({ guardFile, raw: "{}", projectRoot: root, env: { CLAUDE_PROJECT_DIR: root }, hooksDir, timeoutMs: 40, spawnGuard: noSpawn, guards: fixtureGuards(guardFile) });
    assert.equal(result.status, null, guardFile);
    assert.equal(result.error?.code, "ETIMEDOUT", guardFile);
  }
});

test("an in-process run never mutates process.env and the guard sees the context env, not the process env", async () => {
  assert.equal(typeof runAdapterGuard, "function", "the helper must exist");
  const before = JSON.stringify(Object.entries(process.env).sort());
  const root = enrolledProject();
  const marker = "ADAPTER_GUARD_EVALUATE_TEST_MARKER";
  for (const [guardFile, raw, runner] of [
    ["guard-testpath.mjs", edit("locked.test.mjs"), null],
    ["guard-lifecycle-ready.mjs", JSON.stringify({ tool_name: "Bash", tool_input: { command: "git status --short" } }), "codex"],
  ]) {
    const env = { ...ADAPTERS.codex(root), [marker]: "1" };
    await runAdapterGuard({ guardFile, raw, projectRoot: root, env, runner, timeoutMs: 60_000, spawnGuard: noSpawn });
  }
  assert.equal(JSON.stringify(Object.entries(process.env).sort()), before, "process.env must be unchanged");
  assert.equal(process.env[marker], undefined);
});
