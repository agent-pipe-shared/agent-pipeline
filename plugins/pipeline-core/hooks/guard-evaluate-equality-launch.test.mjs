// SPDX-License-Identifier: SUL-1.0
/**
 * guard-evaluate-equality-launch.test.mjs -- ADR-0127 D2 (C71 R3a): an extracted guard never silently skips.
 *
 * C71 W, X, Y and Z moved each guard's rule behind its direct-invocation tail. A tail that asks "is this file the entry?" with a path
 * comparison answers false for a launch spelling that does not match the file (a symlink under another name, a junction, a Windows short or
 * differently cased path), and then the process exits 0 without judging: exit 0 IS "allow". The nine extracted guards now decide with
 * `import.meta.main` (Node 24) and fall back to the path comparison only where it is undefined; where neither can tell they refuse.
 *
 * Per guard (testpath, devplan, consent-lock, el01-tripwire, gate-strength, worktree-isolation, git, push, dispatch) one refusing input is started
 * three ways in a fresh enrolled repository: by its own path (the reference, which must refuse), through a symlink under another name, and with
 * `process.argv[1]` rewritten by a preload to a spelling that names no file (the portable stand-in for a junction or a short or differently cased
 * Windows path). The verdicts must be the reference's. A fourth group pins the stand-down: an unenrolled repository gives the same answer under every
 * launch spelling. Every start is a child process; this file never imports a guard (importing one runs it in a legacy shape).
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { applyGovernanceScopeDecision, planGovernanceScopeDecision } from "../lib/governance-scope.mjs";
import { recordConsentGiven } from "../lib/onboarding-consent-marker.mjs";

const HOOKS = dirname(fileURLToPath(import.meta.url));
const SCRATCH = join(HOOKS, "..", "..", "..", "scratch");
mkdirSync(SCRATCH, { recursive: true });
const WORK = realpathSync(mkdtempSync(join(SCRATCH, "guard-launch-")));
process.once("exit", () => rmSync(WORK, { recursive: true, force: true }));
const REWRITE_ARGV = join(WORK, "rewrite-argv.cjs");
writeFileSync(REWRITE_ARGV, "process.argv[1] = process.argv[1].toUpperCase();\n"); // names no file: the path comparison cannot match

// ---------------------------------------------------------------- fixtures

let counter = 0;
function newRepo(enroll = true) {
  counter += 1;
  const root = join(WORK, `repo-${counter}`);
  mkdirSync(root);
  execFileSync("git", ["init", "--quiet", "-b", "main"], { cwd: root });
  execFileSync("git", ["-c", "user.email=f@example.invalid", "-c", "user.name=F", "commit", "--allow-empty", "-q", "-m", "init"], { cwd: root });
  if (enroll) {
    const plan = planGovernanceScopeDecision({ rootDir: root, decision: "enroll", by: "guard launch fixture" });
    assert.equal(applyGovernanceScopeDecision(plan, { activate: true, planSha256: plan.planSha256 }).state, "active");
  }
  return root;
}

const writeAt = (root, rel, text) => { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), text); };
const payload = (root, tool, toolInput, extra = {}) => JSON.stringify({ session_id: "guard-launch", cwd: root, hook_event_name: "PreToolUse", tool_name: tool, tool_input: toolInput, tool_use_id: "toolu_launch", ...extra });
const fileInput = (root, rel) => ({ file_path: join(root, rel), content: "x\n", old_string: "a", new_string: "b" });
const FORCE_PUSH = "git push --force origin HEAD:refs/heads/feature-test";
const CLEAN_CRITIC = [
  "Independent Critic review. Build your own input from the references below.", "DIFF RANGE: 754b32b..1568fe3", "SPEC: specs/sprint-nova-epic/spec.md",
  "GUARDRAILS: guardrails/global.md", "EVIDENCE ARTIFACTS: evidence/verify-latest.json", "TASK FRAME: risk class high; Ruleset-SHA: 0f38b425; Model: claude-opus-5.",
  "- **Tool budget (hard cap, first-class field):** ≤24 tool uses.",
].join("\n");
const GATE_FILES = {
  "pipeline.user.yaml": 'schema: "pipeline.user.v3"\ngates:\n  push_approval: "signature"\n', "project/pipeline.yaml": "schema: pipeline.manifest.v0\n",
  "project/guard-config.json": '{"protectedTestPaths":[]}\n', "project/critical-human-proof.json": '{"schema":"pipeline.critical-human-proof-policy.v1","requiredKinds":["push"]}\n', "README.md": "# fixture\n",
};
const EL01_STATE = JSON.stringify({ schema: "pipeline.state.v0", activeFeature: { id: "launch-feature", planPath: "specs/launch/prd.md", phase: "implementation" } });
const EL01_SPEC = "# Spec\n\n| Field | Value |\n| --- | --- |\n| Risk class | high |\n";
const TRANSCRIPT = "/transcripts/launch-orchestrator.jsonl";

/** One refusing input per extracted guard: `setup(root)`, `calls(root)` (run in order), `expect` (the exit codes of the reference). */
const SPECS = {
  testpath: {
    file: "guard-testpath.mjs", expect: [2],
    setup: (root) => writeAt(root, ".claude/guard-config.json", JSON.stringify({ protectedTestPaths: [{ id: "TP-L", pattern: "tests/protected\\.test\\.mjs$", reason: "launch fixture" }] })),
    calls: (root) => [payload(root, "Edit", fileInput(root, "tests/protected.test.mjs"))],
  },
  devplan: {
    file: "guard-devplan.mjs", expect: [2],
    setup: (root) => {
      writeAt(root, ".claude/pipeline.yaml", "schema: pipeline.manifest.v0\ngates:\n  dev-plan:\n    mode: blocking\n    type: human\n");
      writeAt(root, ".claude/pipeline-state.json", JSON.stringify({ schema: "pipeline.state.v0", activeFeature: { id: "launch-feature", planPath: "specs/launch/plan.md", phase: "design" }, planApproved: false }));
      writeAt(root, "specs/launch/spec.md", EL01_SPEC.replace("| high |", "| low |"));
    },
    calls: (root) => [payload(root, "Edit", fileInput(root, "src/a.mjs"))],
  },
  "consent-lock": { file: "guard-onboarding-consent-lock.mjs", expect: [2], setup: (root) => recordConsentGiven({ rootDir: root }), calls: (root) => [payload(root, "Edit", fileInput(root, "src/a.mjs"))] },
  "el01-tripwire": {
    file: "guard-el01-tripwire.mjs", expect: [2],
    setup: (root) => { writeAt(root, "project/pipeline-state.json", EL01_STATE); writeAt(root, "specs/launch/spec.md", EL01_SPEC); },
    calls: (root) => [payload(root, "Edit", fileInput(root, "src/a.mjs"))],
  },
  "gate-strength": {
    file: "guard-gate-strength.mjs", expect: [2],
    setup: (root) => { for (const [rel, text] of Object.entries(GATE_FILES)) writeAt(root, rel, text); },
    calls: (root) => [payload(root, "Write", { file_path: join(root, ".git", "agent-pipeline", "receipt.json"), content: "{}" })],
  },
  "worktree-isolation": {
    file: "guard-worktree-isolation.mjs", expect: [0, 1], setup: () => {},
    calls: (root) => [
      payload(root, "Agent", { subagent_type: "goldfish-implementor", isolation: "worktree" }, { transcript_path: TRANSCRIPT }),
      payload(root, "Read", { file_path: "README.md" }, { transcript_path: TRANSCRIPT }),
    ],
  },
  git: {
    file: "guard-git.mjs", expect: [2], setup: (root) => writeAt(root, ".claude/guard-config.json", JSON.stringify({ commitTrailerPolicy: "off" })),
    calls: (root) => [payload(root, "Bash", { command: FORCE_PUSH })],
  },
  push: {
    file: "guard-push.mjs", expect: [2],
    setup: (root) => writeAt(root, ".claude/pipeline.yaml", "schema: pipeline.manifest.v0\ngates:\n  push:\n    mode: blocking\n    type: human\n    approval: required\n"),
    calls: (root) => [payload(root, "Bash", { command: FORCE_PUSH })],
  },
  dispatch: {
    file: "guard-dispatch.mjs", expect: [2], setup: () => {},
    calls: (root) => [payload(root, "Task", { subagent_type: "pipeline-core:critic", model: "sonnet", prompt: `${CLEAN_CRITIC}\n\nWHAT THE CHANGE CLAIMS (verify each):\n 1. x` })],
  },
};

const FORMS = ["own path", "symlink", "argv rewritten"];

function launchArgs(id, form) {
  const file = join(HOOKS, SPECS[id].file);
  if (form === "own path") return [file];
  if (form === "argv rewritten") return ["--require", REWRITE_ARGV, file];
  const link = join(WORK, `launcher-${id}.mjs`); // a symlink under another name: the name no longer ends in the guard's own
  try { symlinkSync(file, link); } catch (error) { if (error.code !== "EEXIST") throw error; }
  return [link];
}

// The first lines of a refusal name the guard, the rule and the file; what follows (an override request) embeds the repository path in wrapped fragments and a fresh digest.
const unvolatile = (text, root) => text.split(root).join("<ROOT>").split("\n").slice(0, 3).join("\n").replace(/\b[0-9a-f]{16,}\b/gu, "<hex>").replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/gu, "<time>").replace(/ at \d+\.\ds$/gmu, " at <s>s");

function childEnv(root) {
  const env = { ...process.env, CLAUDE_PROJECT_DIR: root };
  for (const name of ["PIPELINE_AUTHORITY_TRACE", "PIPELINE_AUTHORITY_TRACE_FILE", "NODE_TEST_CONTEXT", "PIPELINE_SUBAGENT_CALL", "PIPELINE_APPLY_PATCH_LINES", "PIPELINE_APPLY_PATCH_PATHS", "PIPELINE_BRIEFING_DIGEST", "BRIEFING_DIGEST", "PIPELINE_GUARD_OVERRIDE"]) delete env[name];
  return env;
}

/** The calls of one spec in a fresh repository, started the given way; `{ codes, last }` (the last call's normalised stderr). */
function run(id, form, enroll = true) {
  const root = newRepo(enroll);
  SPECS[id].setup(root);
  const results = SPECS[id].calls(root).map((raw) => spawnSync(process.execPath, launchArgs(id, form), { cwd: root, env: childEnv(root), input: raw, encoding: "utf8", timeout: 120000 }));
  for (const result of results) assert.equal(result.error, undefined, `${id} (${form}) did not start: ${result.error?.message}`);
  return { codes: results.map((result) => result.status), last: unvolatile(results.at(-1).stderr ?? "", root), stdout: results.at(-1).stdout ?? "" };
}

// ---------------------------------------------------------------- one refusing input per guard, started three ways

const CASE = { testpath: "01", devplan: "02", "consent-lock": "03", "el01-tripwire": "04", "gate-strength": "05", "worktree-isolation": "06", git: "07", push: "08", dispatch: "09" };

for (const id of Object.keys(SPECS)) {
  test(`LAUNCH-SYMLINK-${CASE[id]} ${id}: started through a symlink under another name it judges exactly as when started by its own path`, () => {
    const reference = run(id, "own path");
    assert.deepEqual(reference.codes, SPECS[id].expect, `non-vacuity: the reference refuses (stderr: ${reference.last.slice(0, 300)})`);
    assert.notEqual(reference.last, "", "non-vacuity: the refusal carries a reason on stderr");
    const linked = run(id, "symlink");
    assert.deepEqual(linked.codes, reference.codes, `the symlink launch exits ${JSON.stringify(reference.codes)} (stderr: ${linked.last.slice(0, 300)})`);
    assert.equal(linked.last, reference.last, "same stderr");
  });
  test(`LAUNCH-ARGV-${CASE[id]} ${id}: started with an argv[1] spelling that names no file (junction, short or differently cased path) it still judges`, () => {
    const reference = run(id, "own path");
    assert.deepEqual(reference.codes, SPECS[id].expect, `non-vacuity: the reference refuses (stderr: ${reference.last.slice(0, 300)})`);
    const rewritten = run(id, "argv rewritten");
    assert.deepEqual(rewritten.codes, reference.codes, `the launch with a rewritten argv[1] exits ${JSON.stringify(reference.codes)}, never 0 without judging (stderr: ${rewritten.last.slice(0, 300)})`);
    assert.equal(rewritten.last, reference.last, "same stderr");
  });
}

// ---------------------------------------------------------------- the stand-down does not depend on the spelling either

test("LAUNCH-UNENROLLED an unenrolled repository gives the same answer under every launch spelling (the git guard still blocks the dangerous union)", () => {
  for (const id of Object.keys(SPECS)) {
    const reference = run(id, "own path", false);
    for (const form of FORMS.slice(1)) {
      const other = run(id, form, false);
      assert.deepEqual(other.codes, reference.codes, `${id} (${form}): exit codes in an unenrolled repository`);
      assert.equal(other.last, reference.last, `${id} (${form}): stderr in an unenrolled repository`);
    }
    if (id === "git") assert.deepEqual(reference.codes, [2], "non-vacuity: an unenrolled repository is still refused by the git guard");
    if (id === "testpath") assert.deepEqual(reference.codes, [0], "non-vacuity: the test-path guard stands down in an unenrolled repository");
  }
});

// ---------------------------------------------------------------- the decision is written down, and it cannot be an exit 0 where nothing could tell

test("LAUNCH-SOURCE each extracted guard decides the launch with import.meta.main, falls back to the path comparison only where it is undefined, and refuses where neither can tell", () => {
  for (const [id, spec] of Object.entries(SPECS)) {
    const source = readFileSync(join(HOOKS, spec.file), "utf8");
    assert.match(source, /import\.meta\.main/u, `${id}: decides with import.meta.main`);
    assert.match(source, /GUARD-LAUNCH-UNDETERMINED/u, `${id}: a launch that nothing can tell is refused with a typed message`);
    assert.doesNotMatch(source, /endsWith\("guard-gate-strength\.mjs"\)/u, `${id}: no file-name suffix test decides a launch`);
  }
});
