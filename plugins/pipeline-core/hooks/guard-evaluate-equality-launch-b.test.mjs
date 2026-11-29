// SPDX-License-Identifier: SUL-1.0
/**
 * guard-evaluate-equality-launch-b.test.mjs -- ADR-0127 D2 (C71 R4): the five guards R3a left on `isDirectInvocation` alone never silently skip either.
 *
 * C71 R3a gave nine guards `import.meta.main` as the launch decision (the path comparison of lib/entrypoint.mjs only where it is undefined, a typed refusal where
 * neither can tell). guard-dispatch-budget, guard-handover-size, guard-slicing, guard-advisor-prohibition and guard-lifecycle-ready still asked `isDirectInvocation`
 * alone, in the stand-down line at the top of the file and again in the tail: a launch spelling that matches no file (a Windows short or differently cased path, a
 * junction) answered false, the tail did nothing, and the process exited 0 without judging.
 *
 * Per guard one input whose reference answer is NOT silence is started three ways in a fresh enrolled repository: by its own path (the reference), through a symlink
 * under another name, and with `process.argv[1]` rewritten by a preload to a spelling that names no file. The answers must be the reference's. A fourth case pins the
 * stand-down (an unenrolled repository answers the same under every spelling); a fifth pins the source. Every start is a child process; this file never imports a guard.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { ADVISOR_PROHIBITION_LINE, persistPendingAdvisorProhibitionBindings, prepareAdvisorProhibitionBindings } from "../lib/advisor-prohibition-binding.mjs";
import { applyGovernanceScopeDecision, planGovernanceScopeDecision } from "../lib/governance-scope.mjs";

const HOOKS = dirname(fileURLToPath(import.meta.url));
const SCRATCH = join(HOOKS, "..", "..", "..", "scratch");
mkdirSync(SCRATCH, { recursive: true });
const WORK = realpathSync(mkdtempSync(join(SCRATCH, "guard-launch-b-")));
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
    const plan = planGovernanceScopeDecision({ rootDir: root, decision: "enroll", by: "guard launch fixture b" });
    assert.equal(applyGovernanceScopeDecision(plan, { activate: true, planSha256: plan.planSha256 }).state, "active");
  }
  return root;
}

const payload = (root, tool, toolInput, extra = {}) => JSON.stringify({ session_id: "guard-launch-b", cwd: root, hook_event_name: "PreToolUse", tool_name: tool, tool_input: toolInput, tool_use_id: "toolu_launch_b", ...extra });

/** Advisor call of a child whose dispatch carries the exact prohibition line: the carrier, the child's transcript and its meta file. */
function advisorProhibitionSetup(root) {
  const prepared = prepareAdvisorProhibitionBindings([{ subagentType: "pipeline-core:critic", prompt: `- ${ADVISOR_PROHIBITION_LINE}` }]);
  assert.equal(prepared.status, "prepared");
  assert.equal(persistPendingAdvisorProhibitionBindings({ commonDir: join(root, ".git"), toolUseId: "parent-launch-b", bindings: prepared.bindings }).status, "prepared");
  mkdirSync(join(root, "session", "subagents"), { recursive: true });
  writeFileSync(join(root, "session.jsonl"), "");
  writeFileSync(join(root, "session", "subagents", "agent-child-1.meta.json"), JSON.stringify({ agentType: "pipeline-core:critic", description: "fixture", toolUseId: "parent-launch-b", spawnDepth: 1 }));
}

/**
 * One input per guard whose reference answer is not silence: `expect` (exit codes of the reference), `stdout` (the reference prints something) or a refusal on stderr.
 * `args` are the argv after the script (the runner of guard-lifecycle-ready).
 */
const SPECS = {
  "dispatch-budget": {
    file: "guard-dispatch-budget.mjs", expect: [2], setup: () => {},
    calls: (root) => [payload(root, "Write", { file_path: join(root, "x.txt"), content: "x\n" }, { agent_type: "browser-verifier" })],
  },
  "handover-size": {
    file: "guard-handover-size.mjs", expect: [2], setup: () => {},
    calls: (root) => [payload(root, "Write", { file_path: join(root, "docs", "state.md"), content: "x".repeat(2_000_000) })],
  },
  slicing: {
    file: "guard-slicing.mjs", expect: [0], stdout: true, setup: () => {},
    calls: (root) => [payload(root, "TodoWrite", { todos: ["one", "two", "three"].map((content) => ({ content, status: "pending", activeForm: content })) }, { transcript_path: join(root, "session.jsonl"), session_id: "sess-launch-b" })],
  },
  "advisor-prohibition": {
    file: "guard-advisor-prohibition.mjs", expect: [2], setup: advisorProhibitionSetup,
    calls: (root) => [payload(root, "advisor", { question: "ordinary" }, { agent_id: "child-1", agent_type: "pipeline-core:critic", transcript_path: join(root, "session.jsonl"), tool_use_id: "advisor-call-1" })],
  },
  "lifecycle-ready": {
    file: "guard-lifecycle-ready.mjs", expect: [2], args: ["--runner", "codex"], setup: () => {},
    calls: (root) => [payload(root, "Bash", { command: "git status ; git log" })],
  },
};

const FORMS = ["own path", "symlink", "argv rewritten"];

function launchArgs(id, form) {
  const file = join(HOOKS, SPECS[id].file);
  const args = SPECS[id].args ?? [];
  if (form === "own path") return [file, ...args];
  if (form === "argv rewritten") return ["--require", REWRITE_ARGV, file, ...args];
  const link = join(WORK, `launcher-${id}.mjs`); // a symlink under another name: the name no longer ends in the guard's own
  try { symlinkSync(file, link); } catch (error) { if (error.code !== "EEXIST") throw error; }
  return [link, ...args];
}

// The first lines of a refusal name the guard, the rule and the file; what follows can embed the repository path and a fresh digest.
const unvolatile = (text, root) => text.split(root).join("<ROOT>").split("\n").slice(0, 3).join("\n").replace(/\b[0-9a-f]{16,}\b/gu, "<hex>").replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/gu, "<time>");

function childEnv(root) {
  const env = { ...process.env, CLAUDE_PROJECT_DIR: root };
  for (const name of ["PIPELINE_AUTHORITY_TRACE", "PIPELINE_AUTHORITY_TRACE_FILE", "NODE_TEST_CONTEXT", "PIPELINE_SUBAGENT_CALL", "PIPELINE_GUARD_OVERRIDE"]) delete env[name];
  return env;
}

/** The calls of one spec in a fresh repository, started the given way: the exit codes, the last call's normalised stderr and stdout. */
function run(id, form, enroll = true) {
  const root = newRepo(enroll);
  SPECS[id].setup(root);
  const results = SPECS[id].calls(root).map((raw) => spawnSync(process.execPath, launchArgs(id, form), { cwd: root, env: childEnv(root), input: raw, encoding: "utf8", timeout: 120000 }));
  // EPIPE: a guard that ends without reading its 2 MB stdin (the silent skip this suite exists to find) is judged by its exit code below, not here.
  for (const result of results) assert.ok(result.error === undefined || result.error.code === "EPIPE", `${id} (${form}) did not start: ${result.error?.message}`);
  const last = results.at(-1);
  return { codes: results.map((result) => result.status), stderr: unvolatile(last.stderr ?? "", root), stdout: unvolatile(last.stdout ?? "", root) };
}

// ---------------------------------------------------------------- one non-silent input per guard, started three ways

const CASE = { "dispatch-budget": "01", "handover-size": "02", slicing: "03", "advisor-prohibition": "04", "lifecycle-ready": "05" };

function assertReferenceSpeaks(id, reference) {
  assert.deepEqual(reference.codes, SPECS[id].expect, `non-vacuity: the reference answers ${JSON.stringify(SPECS[id].expect)} (stderr: ${reference.stderr.slice(0, 300)})`);
  if (SPECS[id].stdout) assert.notEqual(reference.stdout, "", "non-vacuity: the reference prints an answer on stdout");
  else assert.notEqual(reference.stderr, "", "non-vacuity: the refusal carries a reason on stderr");
}

for (const id of Object.keys(SPECS)) {
  test(`LAUNCH-B-SYMLINK-${CASE[id]} ${id}: started through a symlink under another name it judges exactly as when started by its own path`, () => {
    const reference = run(id, "own path");
    assertReferenceSpeaks(id, reference);
    const linked = run(id, "symlink");
    assert.deepEqual(linked.codes, reference.codes, `the symlink launch exits ${JSON.stringify(reference.codes)} (stderr: ${linked.stderr.slice(0, 300)})`);
    assert.equal(linked.stderr, reference.stderr, "same stderr");
    assert.equal(linked.stdout, reference.stdout, "same stdout");
  });
  test(`LAUNCH-B-ARGV-${CASE[id]} ${id}: started with an argv[1] spelling that names no file (junction, short or differently cased path) it still judges`, () => {
    const reference = run(id, "own path");
    assertReferenceSpeaks(id, reference);
    const rewritten = run(id, "argv rewritten");
    assert.deepEqual(rewritten.codes, reference.codes, `the launch with a rewritten argv[1] exits ${JSON.stringify(reference.codes)}, never 0 without judging (stderr: ${rewritten.stderr.slice(0, 300)})`);
    assert.equal(rewritten.stderr, reference.stderr, "same stderr");
    assert.equal(rewritten.stdout, reference.stdout, "same stdout");
  });
}

// ---------------------------------------------------------------- the stand-down does not depend on the spelling either

test("LAUNCH-B-UNENROLLED an unenrolled repository gives the same answer under every launch spelling", () => {
  for (const id of Object.keys(SPECS)) {
    const reference = run(id, "own path", false);
    assert.deepEqual(reference.codes, SPECS[id].calls(newRepo(false)).map(() => 0), `${id}: non-vacuity: an unenrolled repository is not judged`);
    for (const form of FORMS.slice(1)) {
      const other = run(id, form, false);
      assert.deepEqual(other.codes, reference.codes, `${id} (${form}): exit codes in an unenrolled repository`);
      assert.equal(other.stderr, reference.stderr, `${id} (${form}): stderr in an unenrolled repository`);
      assert.equal(other.stdout, reference.stdout, `${id} (${form}): stdout in an unenrolled repository`);
    }
  }
});

// ---------------------------------------------------------------- the decision is written down, and it cannot be an exit 0 where nothing could tell

test("LAUNCH-B-SOURCE each guard decides the launch once with import.meta.main (the path comparison only where it is undefined) and refuses where neither can tell", () => {
  for (const [id, spec] of Object.entries(SPECS)) {
    const source = readFileSync(join(HOOKS, spec.file), "utf8");
    assert.match(source, /^const LAUNCHED_AS_HOOK = import\.meta\.main \?\? /mu, `${id}: decides with import.meta.main`);
    assert.match(source, /GUARD-LAUNCH-UNDETERMINED/u, `${id}: a launch that nothing can tell is refused with a typed message`);
    const comparisons = [...source.matchAll(/\b(?:isDirectInvocation|isGovernanceHookEntry)\(import\.meta\.url\)/gu)];
    assert.equal(comparisons.length, 1, `${id}: the path comparison is asked in one place only (the fallback)`);
  }
});
