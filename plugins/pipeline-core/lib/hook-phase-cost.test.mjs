// SPDX-License-Identifier: SUL-1.0
/**
 * C71-I (ADR-0127 Decision 1): the heavy phases of the Agent dispatch guard and of the SubagentStop host commit do the same checks
 * with less repeated work. Every case counts process spawns of ONE phase, so a regression to the repeated work turns it red; the
 * verdicts, codes and messages stay pinned by the existing suites of those hooks.
 *
 * The two hook-level cases run the real hook with a preload that logs every child-process spawn of the hook process tree
 * (command, git arguments, the call sites inside plugins/pipeline-core, start and exit of asynchronous children).
 * Phase attribution of the same run is `PIPELINE_AUTHORITY_TRACE=1` + `PIPELINE_AUTHORITY_TRACE_FILE` (lib/authority-trace-hook.mjs);
 * `HOOK_PHASE_COST_REPORT=<file>` additionally writes the per-phase table of the guard run (wall ms, git spawns, node spawns).
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { assessAgyHostCommit, captureAgyHostCommitBaseline } from "./agy-host-commit-admission.mjs";
import { commitAdmittedNativeGoldfishReturn } from "./agy-host-commit-execution.mjs";
import { recordConsentGiven } from "./onboarding-consent-marker.mjs";
import { nativeContractFixtureParent, prepareApprovedItemCourseFixture } from "./test-item-approved-course-fixture.mjs";
import { runDispatchBriefing } from "../scripts/dispatch-briefing.mjs";
import { startLivenessCheck } from "../hooks/guard-dispatch-host-support.mjs";

const GUARD = fileURLToPath(new URL("../hooks/guard-dispatch.mjs", import.meta.url));
const HOST = fileURLToPath(new URL("../hooks/native-goldfish-host.mjs", import.meta.url));
const sub = (args) => args.find((arg) => !arg.startsWith("-"));
const scratch = (label) => realpathSync(mkdtempSync(join(tmpdir(), `hook-phase-cost-${label}-`)));

// ---- the SubagentStop host commit: the git calls of commitAdmittedReturn --------------------------------------------------------
test("HPC1 a host commit of three paths stages, checks and reads back with the fewest git calls (one stage read, one commit-object readback)", () => {
  const root = scratch("commit");
  try {
    const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim();
    git("init", "-q"); git("config", "user.name", "Fixture"); git("config", "user.email", "fixture@example.invalid"); git("config", "commit.gpgsign", "false");
    const names = ["a.txt", "b.txt", "c.txt"];
    for (const name of names) writeFileSync(join(root, name), "before\n");
    git("add", "--", ...names); git("commit", "-q", "-m", "fixture baseline");
    const parent = git("rev-parse", "HEAD");
    const baseline = captureAgyHostCommitBaseline({ root, candidateCommit: parent, resultPath: "scratch/native-return.json" });
    assert.equal(baseline.ok, true, baseline.code);
    for (const name of names) writeFileSync(join(root, name), "after\n");
    const input = { baseline: baseline.baseline, final: { outcome: "succeeded", changedPaths: names }, allowedPaths: names };
    const priorAdmission = assessAgyHostCommit(input);
    assert.equal(priorAdmission.ok, true, priorAdmission.code);
    const calls = [];
    const result = commitAdmittedNativeGoldfishReturn({ ...input, runner: "claude", taskId: "HPC-1", priorAdmission }, { spawnSync(command, args, options) { calls.push(args.slice(2)); return spawnSync(command, args, options); } });
    assert.equal(result.ok, true, result.code);
    assert.equal(result.parent, parent);
    assert.deepEqual(result.paths, names);
    assert.equal(result.tree, git("rev-parse", "HEAD^{tree}"));
    assert.equal(calls.filter((args) => sub(args) === "ls-files").length, 1, "the staged blobs of all admitted paths are read with one ls-files, not one per path");
    assert.equal(calls.filter((args) => sub(args) === "rev-parse" && args.some((arg) => arg === "HEAD^" || arg === "HEAD^{tree}")).length, 0, "parent and tree come from the one commit-object read");
    assert.equal(calls.filter((args) => sub(args) === "cat-file").length, 1);
    assert.ok(calls.length <= 13, `a three-path host commit makes at most 13 git calls (was 17), made ${calls.length}: ${calls.map((args) => sub(args)).join(" ")}`);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// ---- the side-by-side liveness start returns what the blocking spawn returned ------------------------------------------------------
test("HPC2 startLivenessCheck settles with the status and stderr of the child, feeds stdin, and reports a killed or timed-out child as status null", async () => {
  const dir = scratch("liveness");
  try {
    const echo = join(dir, "echo.mjs"), idle = join(dir, "idle.mjs");
    writeFileSync(echo, "import { readFileSync } from 'node:fs';const input=process.argv.includes('stdin')?readFileSync(0,'utf8'):'';process.stderr.write('seen '+process.argv.slice(2).join(',')+' '+input);process.exitCode=2;");
    writeFileSync(idle, "setTimeout(() => {}, 60000);");
    const refused = await startLivenessCheck(echo, ["--scope-overlap", "stdin"], { input: "[1]" }).done;
    assert.deepEqual(refused, { status: 2, stderr: "seen --scope-overlap,stdin [1]" });
    const plain = await startLivenessCheck(echo, ["--second-writer", "A"]).done;
    assert.deepEqual(plain, { status: 2, stderr: "seen --second-writer,A " });
    const slow = await startLivenessCheck(idle, [], { timeoutMs: 300 }).done;
    assert.equal(slow.status, null, "a child that outlives its timeout has no status, as with the blocking spawn");
    const unwanted = startLivenessCheck(idle, []);
    unwanted.kill();
    assert.equal((await unwanted.done).status, null, "a child whose result is no longer needed is ended");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ---- the hook-level cases: a preload logs the spawns of the hook process tree ------------------------------------------------------
const PRELOAD = `import cp from "node:child_process";import fs from "node:fs";import { syncBuiltinESMExports } from "node:module";import { basename } from "node:path";
const LOG = process.env.HOOK_PHASE_COST_LOG, append = fs.appendFileSync;
const log = (row) => { try { append(LOG, JSON.stringify({ pid: process.pid, at: Date.now(), ...row }) + "\\n"); } catch {} };
if (LOG) {
  for (const name of ["spawnSync", "spawn", "execFileSync", "execFile", "execSync"]) {
    const original = cp[name];
    cp[name] = function wrapped(...args) {
      Error.stackTraceLimit = 60;
      const sites = String(new Error().stack).split("\\n").filter((line) => line.includes("plugins/pipeline-core")).map((line) => /([^/\\\\]+:\\d+):\\d+\\)?$/u.exec(line)?.[1] ?? "?");
      const row = { k: "spawn", fn: name, cmd: basename(String(args[0])), args: (Array.isArray(args[1]) ? args[1] : []).map(String).filter((arg, index, all) => arg !== "-c" && all[index - 1] !== "-c"), sites };
      if (name !== "spawn") { log(row); return original.apply(this, args); }
      const child = original.apply(this, args);
      log({ ...row, childPid: child.pid });
      child.once("exit", () => log({ k: "exit", childPid: child.pid }));
      return child;
    };
  }
  syncBuiltinESMExports();
}
`;

function runHook(script, hookArgs, payload, { cwd, projectDir, label }) {
  const dir = scratch(label);
  try {
    const preload = join(dir, "preload.mjs"), spawnLog = join(dir, "spawns.jsonl"), trace = process.env.HOOK_PHASE_COST_REPORT ? join(dir, "trace.jsonl") : undefined;
    writeFileSync(preload, PRELOAD); writeFileSync(spawnLog, "");
    const env = { ...process.env, CLAUDE_PROJECT_DIR: projectDir, HOOK_PHASE_COST_LOG: spawnLog, NODE_OPTIONS: `--import ${pathToFileURL(preload).href}`,
      ...(trace ? { PIPELINE_AUTHORITY_TRACE: "1", PIPELINE_AUTHORITY_TRACE_FILE: trace } : {}) };
    const res = spawnSync(process.execPath, [script, ...hookArgs], { input: JSON.stringify(payload), encoding: "utf8", env, cwd, timeout: 120000 });
    const rows = readFileSync(spawnLog, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
    if (trace) appendFileSync(process.env.HOOK_PHASE_COST_REPORT, `${label}\n${readFileSync(trace, "utf8")}${rows.map((row) => JSON.stringify(row)).join("\n")}\n`);
    return { status: res.status, stderr: res.stderr ?? "", rows };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const spawns = (rows) => rows.filter((row) => row.k === "spawn");
const gitCalls = (rows) => spawns(rows).filter((row) => row.cmd === "git");

function itemFixture() {
  const root = realpathSync(mkdtempSync(join(nativeContractFixtureParent(), "hook-phase-cost-")));
  prepareApprovedItemCourseFixture({ root, calibrationExtra: { handover: "docs/state.md" } });
  recordConsentGiven({ rootDir: root });
  mkdirSync(join(root, "scratch"), { recursive: true });
  writeFileSync(join(root, "scratch", "pkg.json"), JSON.stringify({
    id: "HPC-ITEM", item: "unit-item", criterion: "AC-1", agentType: "goldfish-implementor", modelId: "claude-sonnet-5-5", modelWhy: "role default",
    check: "src/change.test.mjs", paths: ["src/change.mjs"], spec: "specs/unit/spec.md", title: "Fixture title", ac: "AC-1", goal: "Fixture goal text.",
    context: ["`src/change.mjs` -- the module."], targeted: ["`node --test src/change.test.mjs` (green)"], forbidden: ["Fixture forbidden rule."], stops: ["Fixture stop rule."],
  }));
  const built = runDispatchBriefing(["build", "--root", root, "--package", "scratch/pkg.json"], {
    observePreflight: () => ({ rulesetSource: { selectedPlugin: { id: "pipeline-core", version: "9.9.9+test" }, loadedIdentity: { status: "available", algorithm: "content-sha256", value: "c".repeat(64) } } }),
    resolveBaseline: () => ({ status: "ready", entries: [] }),
    claudeRoute: (taskRoute) => ({ taskRoute, runner: "claude", role: "worker", state: "default", selector: { kind: "alias", value: "sonnet" }, effort: "medium" }),
  });
  assert.equal(built.ok, true, JSON.stringify(built).slice(0, 300));
  return { root, text: built.text };
}

// One real guard run (one generated, item-governed Claude dispatch) answers the three guard cases below.
let guardRunMemo = null;
function guardRun() {
  if (guardRunMemo) return guardRunMemo;
  const { root, text } = itemFixture();
  try {
    const payload = { cwd: root, session_id: "hpc-session", tool_name: "Agent", tool_use_id: "hpc-tool", tool_input: { subagent_type: "pipeline-core:goldfish-implementor", model: "sonnet", prompt: text } };
    guardRunMemo = runHook(GUARD, [], payload, { cwd: root, projectDir: root, label: "guard" });
  } finally { rmSync(root, { recursive: true, force: true }); }
  assert.equal(guardRunMemo.status, 0, guardRunMemo.stderr.slice(0, 400));
  return guardRunMemo;
}

test("HPC3 the dispatch guard starts its two liveness checks side by side, the second-writer check first", () => {
  const run = guardRun();
  const live = spawns(run.rows).filter((row) => /^node/u.test(row.cmd) && row.args.some((arg) => /dispatch-record-liveness\.mjs$/u.test(arg)));
  assert.deepEqual(live.map((row) => [row.fn, row.args.includes("--second-writer"), row.args.includes("--scope-overlap")]), [["spawn", true, false], ["spawn", false, true]], "second-writer first, scope-overlap second, both asynchronous");
  const secondStart = run.rows.findIndex((row) => row.k === "spawn" && row.childPid === live[1].childPid);
  const firstExit = run.rows.findIndex((row) => row.k === "exit" && row.childPid === live[0].childPid);
  assert.ok(secondStart >= 0 && firstExit > secondStart, "the scope-overlap child starts before the second-writer child has exited");
});

test("HPC4 the dispatch guard asks git for the common dir once in its body", () => {
  const commonDir = gitCalls(guardRun().rows).filter((row) => row.args.includes("--git-common-dir") && row.sites[0]?.startsWith("guard-dispatch-budget-core.mjs") && row.sites[1]?.startsWith("guard-dispatch.mjs"));
  assert.equal(commonDir.length, 1, `asked ${commonDir.length} times (${commonDir.map((row) => row.sites[1]).join(", ")})`);
});

test("HPC5 the dispatch guard does not resolve the governed queue read-only before the preparation that resolves it again", () => {
  const lines = readFileSync(GUARD, "utf8").split("\n");
  // The guard's own line that started each git call (the outermost guard-dispatch.mjs frame), read from the hook file that ran.
  const started = gitCalls(guardRun().rows).map((row) => lines[Number(/^guard-dispatch\.mjs:(\d+)$/u.exec(row.sites.filter((site) => site.startsWith("guard-dispatch.mjs:")).at(-1) ?? "")?.[1]) - 1] ?? "");
  assert.ok(started.some((line) => line.includes("prepareGovernedItemQueue(")), "the probe attributes the preparation's git calls to the guard's own line");
  assert.deepEqual(started.filter((line) => line.includes("resolveGovernedItemQueue(")), [], "no git call starts at a read-only resolve of the queue");
});

test("HPC6 a SubagentStop reads the git common dir once in the hook body, not once per consumer", () => {
  const root = scratch("stop");
  try {
    execFileSync("git", ["init", "-q"], { cwd: root });
    mkdirSync(join(root, ".claude"), { recursive: true });
    recordConsentGiven({ rootDir: root });
    writeFileSync(join(root, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\n");
    writeFileSync(join(root, ".claude", "pipeline-state.json"), JSON.stringify({ schema: "pipeline.state.v0" }));
    const payload = { hook_event_name: "SubagentStop", session_id: "hpc-stop-session", cwd: root, agent_id: "hpc-agent", agent_type: "Explore", last_assistant_message: "done" };
    const run = runHook(HOST, ["--runner", "claude"], payload, { cwd: root, projectDir: root, label: "stop" });
    assert.equal(run.status, 0, run.stderr.slice(0, 400));
    const body = gitCalls(run.rows).filter((row) => row.args.includes("--git-common-dir") && row.sites[0]?.startsWith("po-key-directory.mjs") && row.sites[1]?.startsWith("native-goldfish-host.mjs"));
    assert.ok(body.length <= 1, `the hook body asks git for the common dir at most once, asked ${body.length} times (${body.map((row) => row.sites[1]).join(", ")})`);
    assert.ok(gitCalls(run.rows).filter((row) => row.args.includes("--git-common-dir")).length >= 1, "the probe saw the hook's own git calls (the preload is live)");
  } finally { rmSync(root, { recursive: true, force: true }); }
});
