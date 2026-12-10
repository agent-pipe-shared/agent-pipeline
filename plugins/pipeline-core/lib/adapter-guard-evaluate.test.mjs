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
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { criticalActionSha256, criticalActionSubjectSha256 } from "./critical-action-approval-request.mjs";
import { guardOverrideLedger } from "./guard-override-ledger.mjs";
import { createPoApprovalIntent } from "./po-approval-proof.mjs";
import { LEGACY_CALIBRATION } from "./project-authority.mjs";
import { applyGovernanceScopeDecision, planGovernanceScopeDecision } from "./governance-scope.mjs";
import { recordConsentGiven } from "./onboarding-consent-marker.mjs";
import { resolveInitialAnswersState } from "./onboarding-initial-answers-state.mjs";
import { PROJECT_ONBOARDING_INITIAL_ANSWERS_RECEIPT_SCHEMA } from "./project-onboarding-v3-author-identity.mjs";
import { parseNativeGoldfishBriefing } from "./native-goldfish-host-return.mjs";
import { nativeContractFixtureParent, prepareApprovedItemCourseFixture } from "./test-item-approved-course-fixture.mjs";
import { runDispatchBriefing } from "../scripts/dispatch-briefing.mjs";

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
const bash = (command) => JSON.stringify({ tool_name: "Bash", tool_input: { command } });
const GP_PUSH = "git push origin HEAD:refs/heads/feature-test";
/** A blocking push gate that asks for an approval (the push-gate manifest of hooks/guard-push.test.mjs). */
function writePushGate(root) {
  mkdirSync(join(root, ".claude"), { recursive: true });
  writeFileSync(join(root, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\ngates:\n  push:\n    mode: blocking\n    type: human\n    approval: required\n");
}

/** A directory no governance decision has enrolled (guard-git still blocks the dangerous union there; guard-gate-strength still protects the live plugin root). */
function plainProject() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "adapter-guard-eval-plain-")));
  cleanup.push(root);
  return root;
}
/** An enrolled git repository with one commit (guard-worktree-isolation and guard-dispatch read the git common directory). */
function gitProject() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "adapter-guard-eval-git-")));
  cleanup.push(root);
  execFileSync("git", ["init", "--quiet", "-b", "main"], { cwd: root });
  execFileSync("git", ["-c", "user.email=f@example.invalid", "-c", "user.name=F", "commit", "--allow-empty", "-q", "-m", "init"], { cwd: root });
  const plan = planGovernanceScopeDecision({ rootDir: root, decision: "enroll", by: "adapter guard evaluate fixture" });
  assert.equal(applyGovernanceScopeDecision(plan, { activate: true, planSha256: plan.planSha256 }).state, "active");
  return root;
}
const PROJECTS = { enrolled: enrolledProject, plain: plainProject, git: gitProject };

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
  // C71 R4: the four guards that read the process only through their context. A fourth element names the fixture project (default: enrolled).
  "guard-git.mjs": [
    ["refusing", () => bash("git push --force origin HEAD:refs/heads/feature-test"), 2],
    ["admitted", () => bash("git status"), 0],
    ["refusing in an unenrolled project (the dangerous union judges anyway)", () => bash("git push --force origin HEAD:refs/heads/feature-test"), 2, "plain"],
    ["admitted in an unenrolled project", () => bash("git status"), 0, "plain"],
  ],
  "guard-gate-strength.mjs": [
    ["refusing", (root) => write(join(root, ".git", "agent-pipeline", "receipt.json"), "{}"), 2],
    ["admitted", () => edit("src/app.mjs"), 0],
    ["refusing in an unenrolled project (private state is protected anyway)", (root) => write(join(root, ".git", "agent-pipeline", "receipt.json"), "{}"), 2, "plain"],
    ["admitted in an unenrolled project", () => edit("src/app.mjs"), 0, "plain"],
  ],
  "guard-worktree-isolation.mjs": [ // its one non-zero answer (exit 1) needs a two-call sequence: its own test below
    ["admitted (a tool it has no opinion on)", () => JSON.stringify({ tool_name: "Read", tool_input: { file_path: "README.md" } }), 0, "git"],
    ["unreadable", () => "not json", 0],
  ],
  "guard-dispatch.mjs": [ // its refused and pointer cases move state: their own tests below
    ["admitted (a tool it has no opinion on)", () => JSON.stringify({ tool_name: "Read", tool_input: { file_path: "README.md" } }), 0, "git"],
    ["unreadable", () => "not json", 0],
  ],
  // C71 GP: guard-push reads the process only through its context. Its stand-down for an unenrolled repository is the caller's (`evaluatorGuard`), as for the direct entry.
  "guard-push.mjs": [
    ["GP-ADMITTED admitted (not a push)", () => bash("git status"), 0, "git"],
    ["GP-REFUSED refusing (a push in a gated project without an approval)", (root) => { writePushGate(root); return bash(GP_PUSH); }, 2, "git"],
    ["GP-UNENROLLED stands down in an unenrolled project (the same gated push)", (root) => { writePushGate(root); return bash(GP_PUSH); }, 0, "plain"],
  ],
};

test("the shared helper exists and exports runAdapterGuard", () => {
  assert.equal(loaded.importError, undefined, `lib/adapter-guard-evaluate.mjs must import: ${loaded.importError?.message}`);
  assert.equal(typeof runAdapterGuard, "function");
});

for (const [adapterName, makeEnv] of Object.entries(ADAPTERS)) {
  for (const [guardFile, cases] of Object.entries(CASES)) {
    for (const [label, makeRaw, expectedExit, project = "enrolled"] of cases) {
      test(`${adapterName}: ${guardFile} (${label}) returns the same verdict in-process as through the spawn route`, async () => {
        assert.equal(typeof runAdapterGuard, "function", "the helper must exist");
        const root = PROJECTS[project]();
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

// ---------------------------------------------------------------- C71 R4: the guards that read the process only through their context

const cleanEnv = (env) => { const copy = { ...env }; for (const name of ["PIPELINE_AUTHORITY_TRACE", "PIPELINE_AUTHORITY_TRACE_FILE", "NODE_TEST_CONTEXT"]) delete copy[name]; return copy; };
// The admission phase marks of guard-dispatch carry the seconds elapsed since its process started: the one text that differs between two runs.
const unvolatile = (text) => text.replace(/ at \d+\.\ds\n/gu, " at <s>s\n");
// guard-dispatch collects every write to the process streams while its body runs. Inside `node --test` the runner's own serialized events are written to the same
// stream during that time, so the in-process route of the dispatch cases runs in a child process (as hooks/guard-evaluate-equality-s5.test.mjs does): the child's cwd and
// CLAUDE_PROJECT_DIR are the decoy, so a read of the process instead of the context still shows.
const RUNNER_DIR = mkdtempSync(join(tmpdir(), "adapter-guard-eval-runner-"));
cleanup.push(RUNNER_DIR);
const RUNNER = join(RUNNER_DIR, "run-adapter-guard.mjs");
writeFileSync(RUNNER, `
import { readFileSync, writeSync } from "node:fs";
import { pathToFileURL } from "node:url";
const spec = JSON.parse(readFileSync(0, "utf8"));
const { runAdapterGuard } = await import(pathToFileURL(spec.helper).href);
const result = await runAdapterGuard({ guardFile: spec.guardFile, raw: spec.raw, projectRoot: spec.root, env: spec.env, timeoutMs: 120000, spawnGuard: () => { throw new Error("the spawn route must not be used"); } });
writeSync(1, JSON.stringify({ route: result.route, status: result.status, stdout: result.stdout, stderr: result.stderr, error: result.error?.message ?? null }));
process.exit(0);
`);
async function inProcessInChild(guardFile, raw, root, env) {
  const run = spawnSync(process.execPath, [RUNNER], { cwd: decoyProject, env: cleanEnv({ ...process.env, CLAUDE_PROJECT_DIR: decoyProject }), input: JSON.stringify({ helper: join(dirname(fileURLToPath(import.meta.url)), "adapter-guard-evaluate.mjs"), guardFile, raw, root, env }), encoding: "utf8", timeout: 180_000 });
  assert.equal(run.status, 0, `the runner must finish: ${run.stderr}`);
  const answer = JSON.parse(run.stdout);
  assert.equal(answer.error, null, `the in-process route must not fail: ${answer.error}`);
  return answer;
}
const sameAnswer = (label, inProcess, spawned, root) => {
  assert.equal(inProcess.route, "in-process", `${label}: must run in-process`);
  assert.equal(inProcess.status, spawned.status, `${label}: exit status\n${inProcess.stderr}\n--- spawn:\n${spawned.stderr}`);
  assert.equal(unvolatile(inProcess.stderr).split(root).join("<ROOT>"), unvolatile(spawned.stderr).split(root).join("<ROOT>"), `${label}: stderr`);
  assert.equal(inProcess.stdout, spawned.stdout, `${label}: stdout byte for byte`);
};

test("R4-GIT-ENV guard-git reads PIPELINE_REQUIRE_TYPED_HUMAN_OVERRIDE and PIPELINE_GUARD_OVERRIDE from ctx.env only, never from process.env", async () => {
  assert.equal(process.env.PIPELINE_REQUIRE_TYPED_HUMAN_OVERRIDE, undefined, "the test process itself carries no flag");
  assert.equal(process.env.PIPELINE_GUARD_OVERRIDE, undefined, "the test process itself carries no arming");
  const mod = await import(pathToFileURL(join(HOOKS_DIR, "guard-git.mjs")).href);
  const input = { tool_name: "Bash", tool_input: { command: "git push --force origin HEAD:refs/heads/feature-test" } };
  const raw = JSON.stringify(input);
  const armedEnv = (root) => ({ ...ADAPTERS.codex(root), PIPELINE_GUARD_OVERRIDE: "GG-01|token-r4|r4 fixture" });
  const rootWith = gitProject();
  const refused = await mod.evaluatePreToolUse(input, { raw, env: armedEnv(rootWith), cwd: rootWith });
  assert.equal(refused.exitCode, 2, `the typed-override flag of ctx.env makes the arming malformed and the rule stands: ${refused.stderr}`);
  const rootWithout = gitProject();
  const noFlag = armedEnv(rootWithout);
  delete noFlag.PIPELINE_REQUIRE_TYPED_HUMAN_OVERRIDE;
  const lifted = await mod.evaluatePreToolUse(input, { raw, env: noFlag, cwd: rootWithout });
  assert.notEqual(lifted.exitCode, 2, `non-vacuity: without the flag in ctx.env the same arming is read as valid (${lifted.stderr})`);
  assert.equal(process.env.PIPELINE_REQUIRE_TYPED_HUMAN_OVERRIDE, undefined);
});

for (const adapterName of Object.keys(ADAPTERS)) {
  test(`${adapterName}: R4-GIT-ENV the in-process guard-git refuses an arming under the typed-override flag exactly like its spawned twin`, async () => {
    const root = gitProject();
    const env = { ...ADAPTERS[adapterName](root), PIPELINE_GUARD_OVERRIDE: "GG-01|token-r4|r4 fixture" };
    const raw = bash("git push --force origin HEAD:refs/heads/feature-test");
    const spawned = spawnRoute("guard-git.mjs", raw, root, env);
    assert.equal(spawned.status, 2, `non-vacuity: the spawned guard refuses: ${spawned.stderr}`);
    const inProcess = await runAdapterGuard({ guardFile: "guard-git.mjs", raw, projectRoot: root, env, timeoutMs: 60_000, spawnGuard: noSpawn });
    sameAnswer("guard-git typed override", inProcess, spawned, root);
  });

  test(`${adapterName}: R4-DISPATCH-REFUSED a refused freehand Critic prompt returns the same verdict in-process as through the spawn route`, async () => {
    const root = gitProject();
    const env = cleanEnv(ADAPTERS[adapterName](root));
    const CLEAN_CRITIC = [
      "Independent Critic review. Build your own input from the references below.", "DIFF RANGE: 754b32b..1568fe3", "SPEC: specs/sprint-nova-epic/spec.md",
      "GUARDRAILS: guardrails/global.md", "EVIDENCE ARTIFACTS: evidence/verify-latest.json", "TASK FRAME: risk class high; Ruleset-SHA: 0f38b425; Model: claude-opus-5.",
      "- **Tool budget (hard cap, first-class field):** ≤24 tool uses.",
    ].join("\n");
    const raw = JSON.stringify({ session_id: "r4-refused", cwd: root, tool_name: "Task", tool_use_id: "toolu_r4_refused",
      tool_input: { subagent_type: "pipeline-core:critic", model: "sonnet", prompt: `${CLEAN_CRITIC}\n\nWHAT THE CHANGE CLAIMS (verify each):\n 1. x` } });
    const pristine = `${root}-pristine`;
    copyTree(root, pristine);
    try {
      const spawned = spawnRoute("guard-dispatch.mjs", raw, root, env);
      assert.equal(spawned.status, 2, `non-vacuity: the spawned guard refuses: ${spawned.stderr.slice(0, 300)}`);
      assert.ok(spawned.stderr.includes("DISPATCH-CONTAMINATION-CLAIMS-LIST"), spawned.stderr.slice(0, 300));
      rmSync(root, { recursive: true, force: true });
      copyTree(pristine, root);
      const inProcess = await inProcessInChild("guard-dispatch.mjs", raw, root, env);
      sameAnswer("guard-dispatch refused Critic", inProcess, spawned, root);
    } finally {
      rmSync(pristine, { recursive: true, force: true });
    }
  });

  test(`${adapterName}: R4-DISPATCH-POINTER an admitted Goldfish pointer dispatch returns the same updatedInput, byte for byte, in-process as through the spawn route`, async () => {
    const fixture = goldfishPointerFixture();
    const root = fixture.root;
    const env = cleanEnv(ADAPTERS[adapterName](root));
    const raw = JSON.stringify({ cwd: root, session_id: "r4-pointer", tool_name: "Agent", tool_use_id: "toolu_r4_pointer",
      tool_input: { subagent_type: "pipeline-core:goldfish-implementor", model: "sonnet", prompt: fixture.pointer } });
    const pristine = `${root}-pristine`;
    copyTree(root, pristine);
    try {
      const spawned = spawnRoute("guard-dispatch.mjs", raw, root, env);
      assert.equal(spawned.status, 0, `non-vacuity: the spawned guard admits: ${spawned.stderr.slice(0, 400)}`);
      const answer = JSON.parse(spawned.stdout);
      assert.equal(answer.hookSpecificOutput.updatedInput.prompt, fixture.text, "non-vacuity: the child receives exactly the file bytes");
      rmSync(root, { recursive: true, force: true });
      copyTree(pristine, root);
      const inProcess = await inProcessInChild("guard-dispatch.mjs", raw, root, env);
      sameAnswer("guard-dispatch pointer", inProcess, spawned, root);
      assert.deepEqual(JSON.parse(inProcess.stdout).hookSpecificOutput.updatedInput, answer.hookSpecificOutput.updatedInput, "updatedInput");
    } finally {
      rmSync(pristine, { recursive: true, force: true });
    }
  });

  test(`${adapterName}: R4-WORKTREE a dispatch without isolation followed by a call returns the same warning (exit 1) in-process as through the spawn route`, async () => {
    const TRANSCRIPT = "/transcripts/r4-orchestrator.jsonl";
    const calls = (root) => [
      JSON.stringify({ session_id: "r4-worktree", cwd: root, hook_event_name: "PreToolUse", tool_name: "Agent", tool_input: { subagent_type: "goldfish-implementor", isolation: "worktree" }, tool_use_id: "toolu_r4_w1", transcript_path: TRANSCRIPT }),
      JSON.stringify({ session_id: "r4-worktree", cwd: root, hook_event_name: "PreToolUse", tool_name: "Read", tool_input: { file_path: "README.md" }, tool_use_id: "toolu_r4_w2", transcript_path: TRANSCRIPT }),
    ];
    const sequence = async (route) => {
      const root = gitProject();
      const env = cleanEnv(ADAPTERS[adapterName](root));
      const answers = [];
      for (const raw of calls(root)) {
        answers.push(route === "spawn" ? { ...spawnRoute("guard-worktree-isolation.mjs", raw, root, env), route: "spawn" }
          : await runAdapterGuard({ guardFile: "guard-worktree-isolation.mjs", raw, projectRoot: root, env, timeoutMs: 60_000, spawnGuard: noSpawn }));
      }
      return { root, answers };
    };
    const spawned = await sequence("spawn");
    assert.deepEqual(spawned.answers.map((answer) => answer.status), [0, 1], `non-vacuity: the spawned guard warns on the second call: ${spawned.answers[1].stderr}`);
    const inProcess = await sequence("in-process");
    for (const index of [0, 1]) {
      const spawnedAnswer = { ...spawned.answers[index], stderr: spawned.answers[index].stderr.split(spawned.root).join("<ROOT>") };
      const inProcessAnswer = { ...inProcess.answers[index], stderr: inProcess.answers[index].stderr.split(inProcess.root).join("<ROOT>") };
      sameAnswer(`guard-worktree-isolation call ${index + 1}`, inProcessAnswer, spawnedAnswer, "<ROOT>");
    }
  });
}

test("R4-STREAMS an in-process guard that outlasts its budget does not leave a collected process stream behind", async () => {
  const hooksDir = mkdtempSync(join(tmpdir(), "adapter-guard-eval-hooks-"));
  cleanup.push(hooksDir);
  // What guard-dispatch does while its body runs: its own collectors in place of the process streams, never put back before the body ends.
  writeFileSync(join(hooksDir, "guard-fixture-collect.mjs"), "export function evaluatePreToolUse() { process.stdout.write = () => true; process.stderr.write = () => true; return new Promise(() => {}); }\n");
  const root = enrolledProject();
  const before = ["stdout", "stderr"].map((name) => [Object.hasOwn(process[name], "write"), process[name].write]);
  let result;
  try {
    result = await runAdapterGuard({ guardFile: "guard-fixture-collect.mjs", raw: "{}", projectRoot: root, env: { CLAUDE_PROJECT_DIR: root }, hooksDir, timeoutMs: 40, spawnGuard: noSpawn, guards: fixtureGuards("guard-fixture-collect.mjs") });
  } finally {
    const after = ["stdout", "stderr"].map((name) => [Object.hasOwn(process[name], "write"), process[name].write]);
    for (const [index, name] of ["stdout", "stderr"].entries()) { if (before[index][0]) process[name].write = before[index][1]; else delete process[name].write; }
    assert.deepEqual(after, before, "the adapter's own streams are back after the timeout");
  }
  assert.equal(result.error?.code, "ETIMEDOUT");
});

// ---------------------------------------------------------------- C72b V1: the budget stops the body, it does not only stop waiting for it

const lateWriteGuard = (waitCall) => [
  "import { writeFileSync } from \"node:fs\";",
  "import { setTimeout as sleep } from \"node:timers/promises\";",
  "export async function evaluatePreToolUse(_input, ctx) {",
  `  ${waitCall}`,
  "  if (ctx.signal?.aborted) return { exitCode: 0 };",
  "  writeFileSync(ctx.env.BUDGET_MARKER, \"late write\");",
  "  return { exitCode: 0 };",
  "}",
  "",
].join("\n");
const settle = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

for (const [label, evaluator] of [["evaluatorGuard", "evaluatorGuard"], ["evaluatorGuardOwnScope", "evaluatorGuardOwnScope"]]) {
  for (const [style, waitCall] of [
    ["a guard that checks the signal after its await", "await sleep(150);"],
    ["a guard that hands the signal to its awaited timer", "await sleep(150, undefined, { signal: ctx.signal });"],
  ]) {
    test(`C72B-BUDGET ${label}: ${style} writes nothing after the budget (ETIMEDOUT stays the verdict)`, async () => {
      const hooksDir = mkdtempSync(join(tmpdir(), "adapter-guard-eval-hooks-"));
      cleanup.push(hooksDir);
      writeFileSync(join(hooksDir, "guard-fixture-late-write.mjs"), lateWriteGuard(waitCall));
      const root = enrolledProject();
      const marker = join(root, "late-write.txt");
      const result = await runAdapterGuard({
        guardFile: "guard-fixture-late-write.mjs", raw: "{}", projectRoot: root, env: { CLAUDE_PROJECT_DIR: root, BUDGET_MARKER: marker }, hooksDir, timeoutMs: 40, spawnGuard: noSpawn,
        guards: { "guard-fixture-late-write.mjs": { call: loaded[evaluator], needsExport: true } },
      });
      assert.equal(result.status, null);
      assert.equal(result.error?.code, "ETIMEDOUT");
      await settle(400);
      assert.throws(() => readFileSync(marker, "utf8"), { code: "ENOENT" }, "the body must not write after its budget ran out");
    });
  }
}

test("C72B-BUDGET the signal a guard receives is live inside the budget and aborted with the ETIMEDOUT error once the budget runs out", async () => {
  const hooksDir = mkdtempSync(join(tmpdir(), "adapter-guard-eval-hooks-"));
  cleanup.push(hooksDir);
  writeFileSync(join(hooksDir, "guard-fixture-signal.mjs"), "export function evaluatePreToolUse() { return { exitCode: 0 }; }\n");
  const root = enrolledProject();
  const seen = [];
  const guards = { "guard-fixture-signal.mjs": { call: (_mod, ctx) => { seen.push(ctx.signal); return seen.length === 2 ? new Promise(() => {}) : { exitCode: 0 }; } } };
  const base = { guardFile: "guard-fixture-signal.mjs", raw: "{}", projectRoot: root, env: { CLAUDE_PROJECT_DIR: root }, hooksDir, spawnGuard: noSpawn, guards };
  const inTime = await runAdapterGuard({ ...base, timeoutMs: 5_000 });
  assert.equal(inTime.status, 0);
  assert.ok(seen[0] instanceof AbortSignal, "the guard receives an AbortSignal");
  assert.equal(seen[0].aborted, false, "a run inside its budget is not aborted afterwards");
  const overrun = await runAdapterGuard({ ...base, timeoutMs: 40 });
  assert.equal(overrun.error?.code, "ETIMEDOUT");
  assert.ok(seen[1] instanceof AbortSignal);
  assert.equal(seen[1].aborted, true, "the signal is aborted when the budget runs out");
  assert.equal(seen[1].reason?.code, "ETIMEDOUT");
});

// ---------------------------------------------------------------- C72b R4: the real guards read ctx.signal and stop writing once the budget has run out
// (AC-264 is the closest existing accepted criterion). The fixture guards above pin the helper's side; these drive the real bodies with an already-aborted signal
// and a live one on an identical fixture: the live run is the non-vacuity (it writes), the aborted run must not write what the live run wrote after its await points.

const filesUnder = (root) => {
  const found = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (name === "objects") continue;
      const path = join(dir, name);
      if (lstatSync(path).isDirectory()) walk(path); else found.push(path.slice(root.length + 1).replace(/[0-9a-f]{16,}/gu, "<hex>"));
    }
  };
  walk(root);
  return found.sort();
};
/** Runs `run(root, signal)` on a fresh project and reports what it added (names with hex runs normalised, so a random id does not make two runs differ). */
async function addedFiles(makeProject, run, aborted) {
  const root = makeProject();
  const before = new Set(filesUnder(root));
  const result = await run(root, aborted ? AbortSignal.abort(new Error("budget")) : new AbortController().signal, aborted);
  return { root, result, added: filesUnder(root).filter((file) => !before.has(file)) };
}
async function assertAbortedWritesLess(label, makeProject, run) {
  const live = await addedFiles(makeProject, run, false);
  const aborted = await addedFiles(makeProject, run, true);
  const extra = live.added.filter((file) => !aborted.added.includes(file));
  assert.ok(live.added.length > 0, `${label}: non-vacuity: the live run writes something`);
  assert.ok(extra.length > 0, `${label}: the aborted run wrote everything the live run wrote (${JSON.stringify(aborted.added)})`);
  for (const file of aborted.added) assert.ok(live.added.includes(file), `${label}: the aborted run wrote ${file}, which the live run did not`);
  return { live, aborted, extra };
}
const localConfig = (root, key) => spawnSync("git", ["config", "--local", "--get", key], { cwd: root, encoding: "utf8" }).stdout.trim();
const inProcessGuard = async (guardFile, root, raw, signal, extra = {}) => {
  const mod = await import(pathToFileURL(join(HOOKS_DIR, guardFile)).href);
  return loaded.IN_PROCESS[guardFile].call(mod, { raw, env: { ...ADAPTERS.codex(root), ...extra }, projectRoot: root, signal });
};

/** The real held-author fixture of lib/held-git-author.test.mjs: an enrolled repository whose onboarding receipt holds the answered author. */
function heldAuthorProject() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "adapter-guard-eval-held-")));
  cleanup.push(root);
  execFileSync("git", ["init", "-q"], { cwd: root });
  mkdirSync(join(root, ".agent-pipeline"));
  mkdirSync(join(root, ".claude"));
  writeFileSync(join(root, ".claude", "guard-config.json"), JSON.stringify({ commitTrailerPolicy: "off" }));
  writeFileSync(join(root, ".agent-pipeline", "onboarding-consent.json"), JSON.stringify({ schema: "pipeline.onboarding-consent-marker.v1", status: "consent-given-onboarding-incomplete", consentGivenAt: "2026-09-29T00:00:00.000Z" }));
  const receipt = resolveInitialAnswersState(root, "local").receipt;
  mkdirSync(dirname(receipt), { recursive: true });
  writeFileSync(receipt, JSON.stringify({ schema: PROJECT_ONBOARDING_INITIAL_ANSWERS_RECEIPT_SCHEMA, root, pushApprovalPreference: "chat", gitAuthorName: "Receipt Author", gitAuthorEmail: "receipt@example.invalid" }));
  return root;
}

test("C72B-ABORT guard-git: a budget that ran out during the held-author import stops the body before it writes the author into the local config", async () => {
  const commit = (root) => bash(`git -C ${root} commit -m 'chore: first'`);
  const live = heldAuthorProject();
  const liveAnswer = await inProcessGuard("guard-git.mjs", live, commit(live), new AbortController().signal);
  assert.equal(liveAnswer.exitCode, 0, `non-vacuity: the commit is admitted: ${liveAnswer.stderr}`);
  assert.equal(localConfig(live, "user.name"), "Receipt Author", "non-vacuity: a live run writes the held author");
  const aborted = heldAuthorProject();
  await inProcessGuard("guard-git.mjs", aborted, commit(aborted), AbortSignal.abort(new Error("budget")));
  assert.equal(localConfig(aborted, "user.name"), "", "the aborted body must not write the author");
  assert.equal(localConfig(aborted, "user.email"), "");
  // The direct path (no ctx at all) is unchanged: it never sees a signal.
  const direct = heldAuthorProject();
  const mod = await import(pathToFileURL(join(HOOKS_DIR, "guard-git.mjs")).href);
  const answer = await mod.evaluatePreToolUse(JSON.parse(commit(direct)), { raw: commit(direct), env: ADAPTERS.codex(direct), cwd: direct });
  assert.equal(answer.exitCode, 0, answer.stderr);
  assert.equal(localConfig(direct, "user.name"), "Receipt Author");
});

test("C72B-ABORT guard-git: a budget that ran out during the signed-push admission ends the body without its refusal or any ledger write", async () => {
  const push = bash("git push origin HEAD:main");
  const live = await inProcessGuard("guard-git.mjs", gitProject(), push, new AbortController().signal);
  assert.equal(live.exitCode, 2, `non-vacuity: a live run refuses the unapproved push to main: ${live.stderr.slice(0, 200)}`);
  const root = gitProject();
  const aborted = await inProcessGuard("guard-git.mjs", root, push, AbortSignal.abort(new Error("budget")));
  assert.equal(aborted.exitCode, 0, "the aborted body returns without judging (the adapter already answered ETIMEDOUT)");
  assert.equal(aborted.stderr, "");
});

test("C72B-ABORT guard-gate-strength: the denied-ledger append (it binds the repository and appends the event) is not made once the budget has run out", async () => {
  const { aborted, extra } = await assertAbortedWritesLess("guard-gate-strength", gitProject, async (root, signal) => {
    return inProcessGuard("guard-gate-strength.mjs", root, write(join(root, "pipeline.user.yaml"), "gates: {}\n"), signal);
  });
  assert.ok(extra.some((file) => file.includes("governance-events")), `the ledger store is what the aborted run leaves alone (${JSON.stringify(extra)})`);
  assert.equal(aborted.result.exitCode, 2, "the refusal itself is the same: only the audit append is skipped");
});

test("C72B-ABORT guard-gate-strength: the ledger helpers return before they touch the ledger store once their signal is aborted", async () => {
  const mod = await import(pathToFileURL(join(HOOKS_DIR, "guard-gate-strength.mjs")).href);
  const root = gitProject();
  const consumed = { rootDir: root, pluginRoot: join(HOOKS_DIR, ".."), requestSha256: "a".repeat(64) };
  // Non-vacuity: in a project without a ledger store a live signal (or none at all, the direct path) reaches the store and fails there; an aborted one never does.
  await assert.rejects(mod.appendOverrideConsumedLedgerEvent({ ...consumed, signal: new AbortController().signal }), { code: "GES-MISSING" });
  await assert.rejects(mod.appendOverrideConsumedLedgerEvent(consumed), { code: "GES-MISSING" });
  assert.deepEqual(await mod.appendOverrideConsumedLedgerEvent({ ...consumed, signal: AbortSignal.abort(new Error("budget")) }), { appended: false, reason: "aborted" });
  const denied = { ...consumed, authorizationChannel: "signature" };
  assert.deepEqual(await mod.appendOverrideDeniedLedgerEvent({ ...denied, signal: AbortSignal.abort(new Error("budget")) }), { appended: false, reason: "aborted" });
});

test("C90-G3 guard-gate-strength: appendOverrideDeniedLedgerEvent fails fast on missing capture-policy.json BEFORE calling planHumanGuardOverride", async () => {
  const mod = await import(pathToFileURL(join(HOOKS_DIR, "guard-gate-strength.mjs")).href);
  const root = gitProject();
  await assert.rejects(
    mod.appendOverrideDeniedLedgerEvent({
      rootDir: root,
      pluginRoot: join(HOOKS_DIR, ".."),
      requestSha256: "b".repeat(64),
      authorizationChannel: "signature",
      signal: new AbortController().signal,
    }),
    (error) => error?.code === "ENOENT",
    "must hit capture-policy.json ENOENT before planHumanGuardOverride (which would throw HGO-REQUEST-MISSING)",
  );
});

test("C72B-ABORT guard-dispatch: a budget that ran out during the liveness check admits nothing and registers no deferred exit hook that would record a launch", async () => {
  const dispatchCall = (fixture) => JSON.stringify({ cwd: fixture.root, session_id: "r4-abort", tool_name: "Agent", tool_use_id: "toolu_r4_abort",
    tool_input: { subagent_type: "pipeline-core:goldfish-implementor", model: "sonnet", prompt: fixture.pointer } });
  const registered = { live: 0, aborted: 0 };
  const fixtures = new Map();
  const make = () => { const fixture = goldfishPointerFixture(); fixtures.set(fixture.root, fixture); return fixture.root; };
  const run = async (root, signal, aborted) => {
    const mod = await import(pathToFileURL(join(HOOKS_DIR, "guard-dispatch.mjs")).href);
    const raw = dispatchCall(fixtures.get(root));
    return mod.evaluatePreToolUse(JSON.parse(raw), { raw, env: cleanEnv(ADAPTERS.codex(root)), cwd: root, signal, onCallExit: () => { registered[aborted ? "aborted" : "live"] += 1; } });
  };
  const { live, aborted } = await assertAbortedWritesLess("guard-dispatch", make, run);
  assert.equal(live.result.exitCode, 0, `non-vacuity: the live run admits the dispatch: ${live.result.stderr.slice(0, 300)}`);
  assert.notEqual(aborted.result.exitCode, 0, "an aborted body ends with the non-blocking error, so no success recorder and no briefing expansion follow");
  assert.equal(aborted.result.stdout, "", "the aborted body expands no briefing");
  assert.equal(registered.live, 1, "the live run registers the exit hooks of the whole call");
  assert.equal(registered.aborted, 0, "the aborted run registers none: its admissions were put back, nothing is left to record at a later exit");
});

// ---- helpers of the dispatch cases (the fixtures of hooks/guard-evaluate-equality-s5.test.mjs)

const sha256Of = (text) => createHash("sha256").update(text, "utf8").digest("hex");
const markerLineOf = (text) => text.split("\n").find((line) => line.startsWith("<!-- pipeline-briefing-generator:v1 sha256="));

/** An approved-course project (a real commit, a real plan approval) and a briefing from the real generator, handed over as a pointer. */
function goldfishPointerFixture() {
  const root = realpathSync(mkdtempSync(join(nativeContractFixtureParent(), "adapter-guard-evaluate-r4-goldfish-")));
  cleanup.push(root);
  prepareApprovedItemCourseFixture({ root, calibrationExtra: { handover: "docs/state.md" } });
  recordConsentGiven({ rootDir: root });
  mkdirSync(join(root, "scratch"), { recursive: true });
  writeFileSync(join(root, "scratch", "pkg.json"), JSON.stringify({
    id: "GD-ITEM-BG", item: "unit-item", criterion: "AC-1", agentType: "goldfish-implementor", modelId: "claude-sonnet-5-5", modelWhy: "role default",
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
  writeFileSync(join(root, "scratch", "briefing-r4.md"), built.text);
  return { root, text: built.text, pointer: `${markerLineOf(built.text)}\npipeline-briefing-file: scratch/briefing-r4.md sha256=${sha256Of(built.text)}\n` };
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

// ---------------------------------------------------------------- C71 GP: guard-push reads the process only through its context

const SSH_OVERRIDE_LINE = "anonymous-public transport must not override the calibrated SSH host-alias path";
const SSH_ACCOUNT_LINE = "anonymous-public SSH account evidence does not name the calibrated dedicated account";
const GP_BRANCH = "feat/gp-fixture";

/**
 * An enrolled git project with the anonymous-public calibration of hooks/guard-push.test.mjs and a blocking push gate, plus a fake `ssh` in a directory that is NOT
 * on the test process's PATH: only an env that carries it (`ctx.env`, the spawned guard's env) lets the account probe find it.
 */
function anonymousGatedProject() {
  const root = gitProject();
  writePushGate(root);
  writeFileSync(join(root, ".claude", "pipeline.json"), JSON.stringify({
    publicPushIdentity: {
      schema: "pipeline.public-push-identity.v1", mode: "required", repositoryOwner: "agent-pipe-shared", repositoryName: "agent-pipeline", remoteName: "origin",
      approvedFeatureBranch: GP_BRANCH, sshHostAlias: "github-share", sshAccount: "agent-pipe-shared", authorName: "The Agent-Pipeline Contributors", authorEmail: "pipeline-fixture@example.invalid",
    },
  }));
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
  git("config", "--local", "remote.origin.url", "git@github-share:agent-pipe-shared/agent-pipeline.git");
  git("update-ref", `refs/remotes/origin/${GP_BRANCH}`, git("rev-parse", "HEAD").trim());
  const bin = join(root, "fake-ssh-bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "ssh"), "#!/bin/sh\necho \"Hi agent-pipe-shared! You've successfully authenticated, but GitHub does not provide shell access.\"\nexit 1\n");
  chmodSync(join(bin, "ssh"), 0o755);
  // Windows does not run a POSIX shebang file: the account probe is started through the shell there (guard-push-part-1 `authenticatedSshAccount`), which finds this command shim.
  writeFileSync(join(bin, "ssh.cmd"), "@echo off\r\necho Hi agent-pipe-shared! You've successfully authenticated, but GitHub does not provide shell access.\r\nexit /b 1\r\n");
  return { root, command: `git push origin HEAD:refs/heads/${GP_BRANCH}`, pathWithFakeSsh: `${bin}${delimiter}${process.env.PATH}` };
}
// On Windows the process env spells the variable `Path`: a second `PATH` key beside it would leave the child's lookup order undefined, so the one key is replaced, whatever its case.
const gpEnv = (adapterName, fixture, extra = {}) => {
  const env = { ...ADAPTERS[adapterName](fixture.root), ...extra };
  for (const key of Object.keys(env)) if (key.toUpperCase() === "PATH") delete env[key];
  return { ...env, PATH: extra.PATH ?? fixture.pathWithFakeSsh };
};
const GUARD_PUSH_URL = pathToFileURL(join(HOOKS_DIR, "guard-push.mjs")).href;

test("GP-SSH-ENV guard-push reads GIT_SSH_COMMAND from ctx.env only, never from process.env", async () => {
  assert.equal(process.env.GIT_SSH, undefined, "the test process itself carries no GIT_SSH");
  assert.equal(process.env.GIT_SSH_COMMAND, undefined, "the test process itself carries no GIT_SSH_COMMAND");
  const before = JSON.stringify(Object.entries(process.env).sort());
  const mod = await import(GUARD_PUSH_URL);
  const fixture = anonymousGatedProject();
  const input = { tool_name: "Bash", tool_input: { command: fixture.command } };
  const raw = JSON.stringify(input);
  const withOverride = await mod.evaluatePreToolUse(input, { raw, env: gpEnv("codex", fixture, { GIT_SSH_COMMAND: "ssh -i wrong-key" }), cwd: fixture.root });
  assert.equal(withOverride.exitCode, 2, withOverride.stderr);
  assert.ok(withOverride.stderr.includes(SSH_OVERRIDE_LINE), `ctx.env's GIT_SSH_COMMAND must be seen: ${withOverride.stderr}`);
  const without = await mod.evaluatePreToolUse(input, { raw, env: gpEnv("codex", fixture), cwd: fixture.root });
  assert.equal(without.stderr.includes(SSH_OVERRIDE_LINE), false, `non-vacuity: without the variable in ctx.env the finding is absent: ${without.stderr}`);
  assert.equal(JSON.stringify(Object.entries(process.env).sort()), before, "process.env must be unchanged");
});

test("GP-CHILD-ENV the children guard-push starts get ctx.env: a fake ssh that is only on ctx.env's PATH answers the account probe", async () => {
  assert.equal(process.env.PATH.includes("fake-ssh-bin"), false, "the test process PATH carries no fake ssh");
  const mod = await import(GUARD_PUSH_URL);
  const fixture = anonymousGatedProject();
  const input = { tool_name: "Bash", tool_input: { command: fixture.command } };
  const answered = await mod.evaluatePreToolUse(input, { raw: JSON.stringify(input), env: gpEnv("codex", fixture), cwd: fixture.root });
  assert.equal(answered.stderr.includes(SSH_ACCOUNT_LINE), false, `the fake ssh of ctx.env's PATH must answer the probe: ${answered.stderr}`);
  // Restated by C75 FV-6 (QG-04, intent kept: without the answering fake on ctx.env's PATH the probe fails): the non-vacuity half used the host PATH,
  // so a host whose own ssh config holds the fixture's alias with a working key answered the probe and turned the case red. It now gets an ssh that
  // fails, ahead of the host PATH, so the result no longer depends on the machine.
  const failingBin = join(fixture.root, "failing-ssh-bin");
  mkdirSync(failingBin, { recursive: true });
  writeFileSync(join(failingBin, "ssh"), "#!/bin/sh\necho \"Permission denied (publickey).\" >&2\nexit 255\n");
  chmodSync(join(failingBin, "ssh"), 0o755);
  writeFileSync(join(failingBin, "ssh.cmd"), "@echo off\r\necho Permission denied (publickey). 1>&2\r\nexit /b 255\r\n");
  const unanswered = await mod.evaluatePreToolUse(input, { raw: JSON.stringify(input), env: { ...gpEnv("codex", fixture), PATH: `${failingBin}${delimiter}${process.env.PATH}` }, cwd: fixture.root });
  assert.equal(unanswered.stderr.includes(SSH_ACCOUNT_LINE), true, `non-vacuity: without the fake ssh on PATH the probe fails: ${unanswered.stderr}`);
});

for (const adapterName of Object.keys(ADAPTERS)) {
  test(`${adapterName}: GP-SSH-ENV the in-process guard-push refuses a GIT_SSH_COMMAND set only in the adapter's env exactly like its spawned twin`, async () => {
    const fixture = anonymousGatedProject();
    const env = gpEnv(adapterName, fixture, { GIT_SSH_COMMAND: "ssh -i wrong-key" });
    const raw = bash(fixture.command);
    const spawned = spawnRoute("guard-push.mjs", raw, fixture.root, env);
    assert.equal(spawned.status, 2, `non-vacuity: the spawned guard refuses: ${spawned.stderr}`);
    assert.ok(spawned.stderr.includes(SSH_OVERRIDE_LINE), spawned.stderr);
    const before = JSON.stringify(Object.entries(process.env).sort());
    const inProcess = await runAdapterGuard({ guardFile: "guard-push.mjs", raw, projectRoot: fixture.root, env, timeoutMs: 60_000, spawnGuard: noSpawn });
    sameAnswer("guard-push GIT_SSH_COMMAND", inProcess, spawned, fixture.root);
    assert.equal(JSON.stringify(Object.entries(process.env).sort()), before, "process.env must be unchanged");
  });
}

test("GP-SPAWN-ENV every git or ssh child guard-push starts is given an env (source pin of the four push files)", () => {
  for (const file of ["guard-push.mjs", "guard-push-part-1.mjs", "guard-push-part-2.mjs", "guard-push-part-3.mjs"]) {
    const text = readFileSync(join(HOOKS_DIR, file), "utf8");
    let count = 0;
    for (let at = text.indexOf("spawnSync("); at !== -1; at = text.indexOf("spawnSync(", at + 1)) {
      let depth = 0;
      let end = at + "spawnSync".length;
      do { if (text[end] === "(") depth += 1; else if (text[end] === ")") depth -= 1; end += 1; } while (depth > 0 && end < text.length);
      assert.equal(depth, 0, `${file}: an unbalanced spawnSync call at offset ${at}`);
      assert.match(text.slice(at, end), /\benv\s*:/u, `${file}: the spawnSync call at line ${text.slice(0, at).split("\n").length} passes no env`);
      count += 1;
    }
    assert.ok(count > 0, `${file}: the pin found no spawnSync call to check`);
  }
});

// ---------------------------------------------------------------- C75 M3 (R-20): GG-03 admits the signed push that carries exactly the recorded SSH identity
// AC-264 is the closest existing accepted criterion (Spec unchanged). The cases need a real signed push approval, so the fixture below is the one of hooks/guard-git.test.mjs
// (a protected test path, TP-1, hence hosted here): a real Ed25519 key, a real detached proof, a real repository. "Admitted" means GG-03 is lifted by the approval AND the
// push carries the one identity recorded for its remote; the three runners (Claude's spawn route, Codex's and Antigravity's in-process route) must answer alike.
const M3_KEY_REFERENCE = "po-key-1";
const M3_DESTINATION = "refs/heads/main";
const m3Canonical = (value) => Array.isArray(value) ? `[${value.map(m3Canonical).join(",")}]`
  : value !== null && typeof value === "object" ? `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${m3Canonical(value[k])}`).join(",")}}` : JSON.stringify(value);
function m3SignedPushProject() {
  const root = gitProject();
  const git = (...args) => execFileSync("git", ["-c", "user.email=f@example.invalid", "-c", "user.name=F", "-c", "commit.gpgsign=false", ...args], { cwd: root, encoding: "utf8" }).trim();
  mkdirSync(join(root, "project"), { recursive: true });
  mkdirSync(join(root, "specs", "demo"), { recursive: true });
  const threatBody = "# threat model\n";
  writeFileSync(join(root, "specs", "demo", "threat-model.md"), threatBody);
  const threatModel = { path: "specs/demo/threat-model.md", sha256: createHash("sha256").update(threatBody).digest("hex") };
  writeFileSync(join(root, "seed.txt"), "seed\n");
  git("add", "--", "seed.txt");
  git("commit", "--quiet", "-m", "seed");
  const candidate = { commit: git("rev-parse", "HEAD"), tree: git("rev-parse", "HEAD^{tree}") };
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const publicPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  writeFileSync(join(root, "project", "critical-human-proof.json"), JSON.stringify({
    schema: "pipeline.critical-human-proof-policy.v1", requiredKinds: ["push", "deploy", "publication"],
    trustAnchor: { keyReference: M3_KEY_REFERENCE, publicKeySha256: createHash("sha256").update(publicPem).digest("hex") },
  }));
  const action = {
    kind: "push",
    subjectSha256: criticalActionSubjectSha256({ kind: "push", candidate, subject: { sourceCommit: candidate.commit, remote: "origin", destination: M3_DESTINATION, threatModel } }),
    expiresAt: "2099-01-01T00:00:00.000Z",
  };
  const intent = createPoApprovalIntent({
    kind: "critical-action", featureId: "demo-feature", planSha256: "c".repeat(64), specSha256: "d".repeat(64), candidate,
    policyRevision: "critical-human-proof-v1", subjectSha256: criticalActionSha256(action), decision: "approved",
  });
  const proof = {
    schema: "pipeline.po-approval-proof.v1", intentSha256: intent.sha256, keyReference: M3_KEY_REFERENCE, publicKey: publicPem,
    signatureBase64: sign(null, Buffer.from(intent.sha256, "utf8"), privateKey).toString("base64"),
  };
  const record = {
    approvedBy: "Human", approvedAt: "2026-08-07T00:00:00.000Z", forCommit: candidate.commit,
    criticalProof: { proofSha256: createHash("sha256").update(m3Canonical(proof)).digest("hex"), intentSha256: intent.sha256, action, proof },
    remote: "origin", destination: M3_DESTINATION, threatModel,
  };
  writeFileSync(join(root, "project", "pipeline-state.json"), JSON.stringify({
    activeFeature: { id: "demo-feature" },
    planApproval: { poGateAuthority: { planSha256: "c".repeat(64), specSha256: "d".repeat(64) } },
    pushApproval: { lastApproved: record },
    criticalProofConsumption: [{ proofSha256: record.criticalProof.proofSha256, kind: "push", consumedAt: "2026-08-07T00:00:00.000Z" }],
  }));
  return root;
}
const m3SignedEntries = (root) => {
  try {
    return readFileSync(guardOverrideLedger(realpathSync(root)).path, "utf8").split("\n").filter((line) => line.trim() !== "").map((line) => JSON.parse(line)).filter((entry) => entry.route === "signed-push-approval");
  } catch { return []; }
};

test("C75 M3 (R-20): GG-03 lifts a signed push that carries exactly the recorded SSH identity, on every runner; every other identity form keeps its refusal", async () => {
  const { recordPushTransport } = await import("./machine-plane.mjs");
  const home = realpathSync(mkdtempSync(join(tmpdir(), "adapter-guard-eval-m3-home-")));
  cleanup.push(home);
  const key = join(home, ".ssh", "id_fixture_key");
  mkdirSync(join(home, ".ssh"), { recursive: true });
  writeFileSync(key, "");
  recordPushTransport("origin", { kind: "ssh-key", reference: key }, { homedirFn: () => home });
  const identity = `ssh -i ${key} -o IdentitiesOnly=yes`;
  const dest = `HEAD:${M3_DESTINATION}`;
  const named = (value, tail = `push origin ${dest}`, before = "") => `git -c core.sshCommand="${value}" ${before}${tail}`;
  const envFor = (adapterName, root, extra = {}) => {
    const env = { ...ADAPTERS[adapterName](root), HOME: home, USERPROFILE: home };
    delete env.GIT_SSH; delete env.GIT_SSH_COMMAND; delete env.PIPELINE_GUARD_OVERRIDE;
    return { ...env, ...extra };
  };
  const LIFTED = "GG-03 lifted by a verified push approval";

  // Non-vacuity: the fixture's plain signed push is admitted, and its ledger entry is the one the named form must also write.
  const plainRoot = m3SignedPushProject();
  const plain = spawnRoute("guard-git.mjs", bash(`git push origin ${dest}`), plainRoot, envFor("codex", plainRoot));
  assert.equal(plain.status, 0, `non-vacuity: the plain signed push is admitted: ${plain.stderr}`);
  assert.ok(plain.stderr.includes(LIFTED), plain.stderr);

  // The exact recorded identity, in three spellings (before -C, after -C, alone): admitted by the spawn route and by both in-process routes with one answer.
  for (const adapterName of Object.keys(ADAPTERS)) {
    for (const command of [named(identity), `git -c core.sshCommand="${identity}" -C __ROOT__ push origin ${dest}`, `git -C __ROOT__ -c core.sshCommand="${identity}" push origin ${dest}`]) {
      const root = m3SignedPushProject();
      const raw = bash(command.replaceAll("__ROOT__", root));
      const env = envFor(adapterName, root);
      const spawned = spawnRoute("guard-git.mjs", raw, root, env);
      assert.equal(spawned.status, 0, `${adapterName}: the named signed push is admitted: ${command}\n${spawned.stderr}`);
      assert.ok(spawned.stderr.includes(LIFTED), spawned.stderr);
      assert.equal(m3SignedEntries(root).length, 1, "the admission wrote its one audit entry");
      const inProcess = await runAdapterGuard({ guardFile: "guard-git.mjs", raw, projectRoot: root, env, timeoutMs: 60_000, spawnGuard: noSpawn });
      sameAnswer(`${adapterName} guard-git named signed push`, inProcess, spawned, root);
      assert.equal(m3SignedEntries(root).length, 2, "the in-process route wrote its own audit entry");
    }
  }

  // End to end: guard-push judges the named form exactly like the plain one in the same repository (no identity code, same exit status), with and without a push gate.
  for (const gated of [false, true]) {
    const root = m3SignedPushProject();
    if (gated) writePushGate(root);
    const env = envFor("codex", root);
    const push = (command) => spawnRoute("guard-push.mjs", bash(command), root, env);
    const plainPush = push(`git push origin ${dest}`);
    const namedPush = push(named(identity));
    // Pinned, not only compared: without a gate both are admitted; with a gate a push to main is stopped by the publication boundary for the plain and the named form alike
    // (raw Bash never publishes main: unchanged by this item), and the named form passed the identity check first (no identity code below).
    assert.equal(plainPush.status, gated ? 2 : 0, plainPush.stderr);
    if (gated) {
      assert.ok(plainPush.stderr.includes("publication boundary"), plainPush.stderr);
      assert.ok(namedPush.stderr.includes("publication boundary"), namedPush.stderr);
    }
    assert.equal(namedPush.status, plainPush.status, `gated=${gated}: the named form gets the plain push's verdict\n${namedPush.stderr}\n--- plain:\n${plainPush.stderr}`);
    assert.doesNotMatch(namedPush.stderr, /GUARD-PUSH-SSH-IDENTITY|other global repository overrides/u, namedPush.stderr);
  }

  // Wrong forms are refused by GG-03 with the approval left unused: nothing is lifted and no audit entry is written, on the spawn route and on both in-process routes.
  const refusedRoot = m3SignedPushProject();
  const refused = [
    [named(`ssh -i ${join(home, ".ssh", "id_other")} -o IdentitiesOnly=yes`), {}, "GUARD-PUSH-SSH-IDENTITY-MISMATCH", "another key"],
    [named(`ssh -i ${key}`), {}, "GUARD-PUSH-SSH-IDENTITY-MISMATCH", "no IdentitiesOnly"],
    [named(`ssh -i ${key} -o IdentitiesOnly=yes -o StrictHostKeyChecking=no`), {}, "GUARD-PUSH-SSH-IDENTITY-MISMATCH", "an extra ssh option"],
    [named(`ssh -o IdentitiesOnly=yes -i ${key}`), {}, "GUARD-PUSH-SSH-IDENTITY-MISMATCH", "the options in another order"],
    [named(""), {}, "GUARD-PUSH-SSH-IDENTITY-MISMATCH", "an empty value"],
    [`git -c core.sshCommand="${identity}" push upstream ${dest}`, {}, "GUARD-PUSH-SSH-IDENTITY-UNRECORDED", "a remote with no recorded identity"],
    [named(identity), { GIT_SSH_COMMAND: "ssh -i wrong-key" }, "GUARD-PUSH-SSH-IDENTITY-OVERRIDE", "an environment override"],
    [named(identity), { GIT_SSH: "ssh" }, "GUARD-PUSH-SSH-IDENTITY-OVERRIDE", "an environment ssh program"],
    [`git -c core.sshCommand="${identity}" -c credential.helper=x push origin ${dest}`, {}, "not applicable", "a second, other -c"],
    [`git -c core.sshCommand="${identity}" -c core.sshCommand="${identity}" push origin ${dest}`, {}, "not applicable", "a second core.sshCommand"],
    [`git -c credential.helper=x push origin ${dest}`, {}, "not applicable", "another -c alone"],
    [`GIT_SSH_COMMAND="${identity}" git push origin ${dest}`, {}, "GG-03", "a prefix assignment"],
    [named(identity, `push --force origin ${dest}`), {}, "GG-01", "a force push under the named identity"],
    [named(identity, `push origin +${dest}`), {}, "Rule ID: GG-","a forced refspec under the named identity"],
  ];
  for (const [command, extra, needle, why] of refused) {
    for (const adapterName of Object.keys(ADAPTERS)) {
      const env = envFor(adapterName, refusedRoot, extra);
      const raw = bash(command);
      const spawned = spawnRoute("guard-git.mjs", raw, refusedRoot, env);
      assert.equal(spawned.status, 2, `${why} (${adapterName}): ${command}\n${spawned.stderr}`);
      assert.ok(spawned.stderr.includes(needle), `${why} (${adapterName}) names ${needle}\n${spawned.stderr}`);
      assert.equal(spawned.stderr.includes(LIFTED), false, why);
      // guard-git always prints the blocked command; what must not echo the key path is the refusal text this route adds.
      assert.equal(spawned.stderr.split("\n").filter((line) => line.includes("Signed-approval route")).some((line) => line.includes(key)), false, `${why}: the refusal note never echoes the key path`);
      const inProcess = await runAdapterGuard({ guardFile: "guard-git.mjs", raw, projectRoot: refusedRoot, env, timeoutMs: 60_000, spawnGuard: noSpawn });
      sameAnswer(`${adapterName} guard-git ${why}`, inProcess, spawned, refusedRoot);
    }
  }
  // `--config-env` is no GG-03 shape at all (its rule needs `git push` after the global options are normalized, and that option is not one it strips): guard-git has never judged it and
  // still does not lift anything for it; guard-push refuses it ("other global repository overrides") in a gated repository, so the form never reaches the remote through either hook.
  const configEnv = bash(`git --config-env=core.sshCommand=VAR push origin ${dest}`);
  const configEnvGit = spawnRoute("guard-git.mjs", configEnv, refusedRoot, envFor("codex", refusedRoot));
  assert.equal(configEnvGit.stderr.includes(LIFTED), false, configEnvGit.stderr);
  const gatedRoot = m3SignedPushProject();
  writePushGate(gatedRoot);
  const configEnvPush = spawnRoute("guard-push.mjs", configEnv, gatedRoot, envFor("codex", gatedRoot));
  assert.equal(configEnvPush.status, 2, configEnvPush.stderr);
  assert.equal(m3SignedEntries(refusedRoot).length, 0, "no refused form wrote an authorization record");

  // Another recorded transport kind or no machine record never admits the form.
  recordPushTransport("origin", { kind: "credential-helper", reference: "gh" }, { homedirFn: () => home });
  const helperRoot = m3SignedPushProject();
  const helper = spawnRoute("guard-git.mjs", bash(named(identity)), helperRoot, envFor("codex", helperRoot));
  assert.equal(helper.status, 2, helper.stderr);
  assert.ok(helper.stderr.includes("GUARD-PUSH-SSH-IDENTITY-UNRECORDED"), helper.stderr);
  assert.equal(m3SignedEntries(helperRoot).length, 0);

  // A repository calibrated for the anonymous-public SSH host alias never takes a command-line identity (the check reads the calibration of the confirmed target root).
  recordPushTransport("origin", { kind: "ssh-key", reference: key }, { homedirFn: () => home });
  const calibratedRoot = m3SignedPushProject();
  mkdirSync(dirname(join(calibratedRoot, LEGACY_CALIBRATION)), { recursive: true });
  writeFileSync(join(calibratedRoot, LEGACY_CALIBRATION),JSON.stringify({ publicPushIdentity: { schema: "malformed-on-purpose" } }));
  const calibrated = spawnRoute("guard-git.mjs", bash(named(identity)), calibratedRoot, envFor("codex", calibratedRoot));
  assert.equal(calibrated.status, 2, calibrated.stderr);
  assert.ok(calibrated.stderr.includes("GUARD-PUSH-SSH-IDENTITY-CALIBRATED"), calibrated.stderr);
  assert.equal(m3SignedEntries(calibratedRoot).length, 0);
});
