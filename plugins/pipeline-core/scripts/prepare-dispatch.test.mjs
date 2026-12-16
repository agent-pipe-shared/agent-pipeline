// SPDX-License-Identifier: SUL-1.0
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PREPARE_DISPATCH_HELP, parsePrepareDispatchArgv, prepareCriticDispatch, prepareGoldfishDispatch, runPrepareDispatch } from "./prepare-dispatch.mjs";
import * as prepareFill from "./prepare-dispatch.mjs";
import * as criticBriefingLib from "../lib/critic-briefing-build.mjs";
import { dispatchFindings } from "../lib/dispatch-policy.mjs";
import { CRITIC_DISPATCH_PROSE } from "../hooks/antigravity-pretool-guard.mjs";
import { attributeVerdict } from "../lib/critic-split.mjs";
import { verifyDesignReviewBriefing } from "../lib/design-review-briefing.mjs";

const TEMPLATE = readFileSync(fileURLToPath(new URL("../templates/prompts/critic-review.md", import.meta.url)), "utf8");

const SCRIPT = fileURLToPath(new URL("./prepare-dispatch.mjs", import.meta.url));
const ROOT = mkdtempSync(join(tmpdir(), "prepare-dispatch-root-"));
after(() => rmSync(ROOT, { recursive: true, force: true }));
const CANDIDATE = "a".repeat(40);
const ok = (value) => ({ status: 0, stdout: JSON.stringify(value), stderr: "" });
const no = (value, status = 2) => ({ status, stdout: JSON.stringify(value), stderr: "" });

/** A step runner answering by script name and first argument; `calls` records "script verb" in order. */
function stub(answers) {
  const calls = [];
  const runCommand = (executable, argv) => {
    const name = executable === "git" ? "git" : basename(argv[0]);
    const verb = executable === "git" ? argv[0] : argv[1]?.startsWith("--") ? "" : argv[1];
    const key = `${name} ${verb ?? ""}`.trim();
    calls.push({ key, argv });
    const answer = answers[key];
    assert.ok(answer !== undefined, `unexpected step ${key}`);
    return typeof answer === "function" ? answer(calls.filter((call) => call.key === key).length) : answer;
  };
  return { runCommand, calls, keys: () => calls.map((call) => call.key) };
}

const READY = { ready: true, findings: [], warnings: [] };
const BUILT = { ok: true, sha256: "b".repeat(64), warnings: [{ code: "W" }], dispatchCall: { tool: "Agent", subagent_type: "pipeline-core:goldfish-deep", promptPointer: "pointer" } };
const input = { root: ROOT, packagePath: "scratch/w1.package.json" };
const withRunner = (runner) => ({ readFile: () => JSON.stringify({ runner }) });

test("Goldfish ready on Claude names the Agent call and the default briefing path", () => {
  const steps = stub({ "dispatch-briefing.mjs probe": ok(READY), "dispatch-briefing.mjs build": ok(BUILT) });
  const result = prepareGoldfishDispatch(input, { ...withRunner("claude"), runCommand: steps.runCommand });
  assert.equal(result.status, "ready");
  assert.equal(result.briefing, "scratch/w1.briefing.md");
  assert.deepEqual(result.next, BUILT.dispatchCall);
  assert.deepEqual(result.warnings, [{ code: "W" }]);
  assert.deepEqual(steps.keys(), ["dispatch-briefing.mjs probe", "dispatch-briefing.mjs build"]);
});

// C73 S4d (item 3, AC-264; Codex greenfield 070_15: correction round 10 of the shell module with no signal): a ready build of a module slice whose id is the 4th or later round adds ONE report-only
// `correctionNotice`; the status, the exit and the call stay exactly as before, and nothing below round 4 or without a module says anything.
test("C73-S4d (3) a ready Goldfish preparation of a module correction slice from round 4 on carries one correction notice, and changes nothing else", () => {
  const ready = () => stub({ "dispatch-briefing.mjs probe": ok(READY), "dispatch-briefing.mjs build": ok(BUILT) });
  const packageOf = (fields) => ({ readFile: () => JSON.stringify({ runner: "claude", ...fields }), runCommand: ready().runCommand });
  const plain = prepareGoldfishDispatch(input, { ...withRunner("claude"), runCommand: ready().runCommand });
  const fourth = prepareGoldfishDispatch(input, packageOf({ module: "shell", id: "slice-shell-r4" }));
  assert.equal(fourth.status, "ready");
  assert.deepEqual(fourth.next, plain.next, "the call to make is unchanged");
  assert.deepEqual(fourth.warnings, plain.warnings, "the warnings are unchanged: the notice is its own field");
  assert.equal(fourth.correctionNotice.round, 4);
  assert.equal(fourth.correctionNotice.message, "correction round 4 for module shell: earlier rounds slice-shell, slice-shell-r2, slice-shell-r3; options: split the slice, a design review of the module, a PO tile");
  assert.equal(Object.hasOwn(plain, "correctionNotice"), false);
  for (const fields of [{ module: "shell", id: "slice-shell-r3" }, { module: "shell", id: "slice-shell" }, { id: "slice-shell-r9" }, { module: "shell" }]) {
    assert.equal(Object.hasOwn(prepareGoldfishDispatch(input, packageOf(fields)), "correctionNotice"), false, JSON.stringify(fields));
  }
  const stopped = prepareGoldfishDispatch(input, { readFile: () => JSON.stringify({ runner: "claude", module: "shell", id: "slice-shell-r6" }), runCommand: stub({ "dispatch-briefing.mjs probe": no({ ready: false, findings: [{ code: "X", message: "m", repair: "r" }], warnings: [] }) }).runCommand });
  assert.equal(stopped.status, "stopped");
  assert.equal(Object.hasOwn(stopped, "correctionNotice"), false, "a stopped preparation binds no slice, so it names no round");
  const batch = runPrepareDispatch(["goldfish", "--root", ROOT, "--package", "scratch/a.package.json", "--package", "scratch/b.package.json"], { readFile: (path) => JSON.stringify({ runner: "claude", module: "shell", id: String(path).includes("a.package") ? "slice-shell-r5" : "slice-shell-r2" }), runCommand: stub({ "dispatch-briefing.mjs probe": ok(READY), "dispatch-briefing.mjs build": ok(BUILT) }).runCommand });
  assert.equal(batch.status, "ready");
  assert.equal(batch.batch[0].correctionNotice.round, 5);
  assert.equal(Object.hasOwn(batch.batch[1], "correctionNotice"), false);
});

test("Goldfish on Codex runs the native preparation and returns its spawn_agent fields", () => {
  const steps = stub({ "dispatch-briefing.mjs probe": ok(READY), "dispatch-briefing.mjs build": ok({ ...BUILT, dispatchCall: { tool: "spawn_agent" } }),
    "codex-native-dispatch-prepare.mjs prepare": ok({ status: "prepared", bindWindowSeconds: 90, spawn_agent: { agent_type: "worker", message: "text", fork_turns: "none" }, next: "call it" }) });
  const result = prepareGoldfishDispatch(input, { ...withRunner("codex"), runCommand: steps.runCommand });
  assert.equal(result.status, "ready");
  assert.deepEqual(result.next, { tool: "spawn_agent", agent_type: "worker", message: "text", fork_turns: "none", bindWindowSeconds: 90, note: "call it" });
  assert.ok(steps.calls[2].argv.includes("scratch/w1.briefing.md"));
});

test("Goldfish on Codex keeps a refused preparation's own code and repair", () => {
  const steps = stub({ "dispatch-briefing.mjs probe": ok(READY), "dispatch-briefing.mjs build": ok(BUILT),
    "codex-native-dispatch-prepare.mjs prepare": no({ status: "refused", code: "GUARD-X", reason: "because", repair: "do this" }) });
  const result = prepareGoldfishDispatch(input, { ...withRunner("codex"), runCommand: steps.runCommand });
  assert.equal(result.status, "stopped");
  assert.deepEqual(result.stop, { step: "codex-prepare", code: "GUARD-X", reason: "because", repair: "do this" });
});

test("Goldfish on Antigravity names invoke_subagent and adds no preparation step", () => {
  const steps = stub({ "dispatch-briefing.mjs probe": ok(READY), "dispatch-briefing.mjs build": ok({ ...BUILT, dispatchCall: null }) });
  const result = prepareGoldfishDispatch(input, { ...withRunner("antigravity"), runCommand: steps.runCommand });
  assert.equal(result.next.tool, "invoke_subagent");
  assert.equal(result.next.briefing, "scratch/w1.briefing.md");
  // Antigravity greenfield 2026-11-10: the run chose Workspace "inherit" and was refused AGY-NATIVE-WORKSPACE-NOT-ISOLATED.
  assert.match(result.next.arguments, /Workspace is "branch"/u);
  assert.match(result.next.cleanupHint, /manage_subagents/u);
  assert.equal(steps.calls.length, 2);
});

test("a failing probe stops with all failures and runs no build", () => {
  const findings = [{ code: "A", message: "first", repair: "fix a" }, { code: "B", message: "second", repair: "fix b" }];
  const steps = stub({ "dispatch-briefing.mjs probe": no({ ready: false, findings, warnings: [] }) });
  const result = prepareGoldfishDispatch(input, { ...withRunner("claude"), runCommand: steps.runCommand });
  assert.equal(result.status, "stopped");
  assert.equal(result.stop.code, "A");
  assert.equal(result.stop.repair, "fix a");
  assert.deepEqual(result.findings, findings);
  assert.deepEqual(steps.keys(), ["dispatch-briefing.mjs probe"]);
});

// C71 Q (W-T3, AC-264 closest accepted criterion): the host's item checks run inside the probe and the build, so a refusal reaches the agent as that step's own code, reason and repair,
// before any prompt pointer exists (the stopped answer has no `next`, no `dispatchCall`, no promptPointer) and with the stopped status the command exits 2 on.
const HOST_ITEM_REFUSAL = { code: "NGHS-ITEM-INTEGRATION-DEPENDENCY-HELD", reason: "held on W0 (no commit); the queue was not written", repair: "cancel the never-started dependency with slice-queue.mjs cancel" };

test("C71 Q: a probe that carries the host's item refusal stops with its code, reason and repair and runs no build", () => {
  const finding = { check: "item-queue", code: HOST_ITEM_REFUSAL.code, message: HOST_ITEM_REFUSAL.reason, repair: HOST_ITEM_REFUSAL.repair };
  const steps = stub({ "dispatch-briefing.mjs probe": no({ ready: false, findings: [finding], warnings: [] }) });
  const result = prepareGoldfishDispatch(input, { ...withRunner("claude"), runCommand: steps.runCommand });
  assert.equal(result.status, "stopped");
  assert.deepEqual(result.stop, { step: "probe", ...HOST_ITEM_REFUSAL });
  assert.equal(Object.hasOwn(result, "next"), false);
  assert.doesNotMatch(JSON.stringify(result), /promptPointer|pipeline-briefing-file/u);
  assert.deepEqual(steps.keys(), ["dispatch-briefing.mjs probe"]);
});

test("C71 Q: a build that refuses with the host's item refusal stops with its code, reason and repair and prints no prompt pointer", () => {
  const steps = stub({ "dispatch-briefing.mjs probe": ok(READY), "dispatch-briefing.mjs build": no({ ok: false, message: `${HOST_ITEM_REFUSAL.reason}; repair: ${HOST_ITEM_REFUSAL.repair}`, ...HOST_ITEM_REFUSAL }) });
  const result = prepareGoldfishDispatch(input, { ...withRunner("claude"), runCommand: steps.runCommand });
  assert.equal(result.status, "stopped");
  assert.deepEqual(result.stop, { step: "build", ...HOST_ITEM_REFUSAL });
  assert.equal(Object.hasOwn(result, "next"), false);
  assert.doesNotMatch(JSON.stringify(result), /promptPointer|pipeline-briefing-file/u);
});

const HEAL_WARNING = { code: "DBG-SETTLED-PENDING-HEAL", message: "1 settled remain; run before dispatching: node /x/routine-repair.mjs run heal --root /r --reason retire settled pending states before dispatch" };

test("a pending heal without --no-goldfish-running runs nothing and names the command", () => {
  const steps = stub({ "dispatch-briefing.mjs probe": ok({ ...READY, warnings: [HEAL_WARNING] }), "dispatch-briefing.mjs build": ok(BUILT) });
  const result = prepareGoldfishDispatch(input, { ...withRunner("claude"), runCommand: steps.runCommand });
  assert.equal(result.status, "ready");
  assert.match(result.beforeDispatch, /^node \/x\/routine-repair\.mjs run heal/u);
  assert.equal(steps.keys().includes("routine-repair.mjs run"), false);
});

test("a heal command in a plugin path with a space is still handed over, as the whole warning", () => {
  const warning = { code: "DBG-SETTLED-PENDING-HEAL", message: "run before dispatching: node C:/Program Files/x/routine-repair.mjs run heal" };
  const steps = stub({ "dispatch-briefing.mjs probe": ok({ ...READY, warnings: [warning] }), "dispatch-briefing.mjs build": ok(BUILT) });
  const result = prepareGoldfishDispatch(input, { ...withRunner("claude"), runCommand: steps.runCommand });
  assert.equal(result.beforeDispatch, warning.message);
});

test("--no-goldfish-running heals once, probes again and clears the named command", () => {
  const steps = stub({ "dispatch-briefing.mjs probe": (count) => ok(count === 1 ? { ...READY, warnings: [HEAL_WARNING] } : READY), "routine-repair.mjs run": ok({ status: "ok" }), "dispatch-briefing.mjs build": ok(BUILT) });
  const result = prepareGoldfishDispatch({ ...input, noGoldfishRunning: true }, { ...withRunner("claude"), runCommand: steps.runCommand });
  assert.equal(result.status, "ready");
  assert.equal(result.beforeDispatch, undefined);
  assert.deepEqual(steps.keys(), ["dispatch-briefing.mjs probe", "routine-repair.mjs run", "dispatch-briefing.mjs probe", "dispatch-briefing.mjs build"]);
});

const CRITIC = { root: ROOT, spec: "specs/f/spec.md", base: "b".repeat(40), candidate: CANDIDATE, guardrails: ["guardrails/git.md"], label: "suite", command: ["node", "--test", "x.test.mjs"] };
const BASE = "b".repeat(40);
const PACKET_READY = { status: "packet-ready", base: { commit: BASE }, candidate: { commit: CANDIDATE }, nextStep: "write and admit",
  dispatch: { reviewerInput: { baseCommit: BASE, candidateCommit: CANDIDATE, rulesetSha: CANDIDATE, specPath: "specs/f/spec.md", governanceConstraintPaths: [], guardrailPaths: ["guardrails/git.md"], evidencePaths: ["specs/f/evidence/suite.json"] } },
  admitRequest: { packetId: "c".repeat(32), sessionId: "<FILL sessionId: hint>", taskId: "T1" }, admitCommand: ["node", "${PIPELINE_PLUGIN_ROOT}/scripts/session-critic-finalizer.mjs", "admit"] };
const REV_LIST = { status: 0, stdout: `${CANDIDATE}\n`, stderr: "" };
const noFiles = { exists: () => false, mkdir: () => {}, writeFile: () => {} };
const SAME_CANDIDATE = JSON.stringify({ candidate: { commit: CANDIDATE } });

test("the first Critic call produces and registers evidence, stops once with the exact paths and commits nothing", () => {
  const steps = stub({ "git log": { status: 0, stdout: "\n", stderr: "" }, "critic-diagnostic-evidence.mjs": ok({ path: "x" }),
    "register-feature-package.mjs": ok({ status: "registered", commitPaths: ["specs/f/manifest.json"] }),
    // C31-C1 (QG-04, restated stub): commit-required now asks the read-only dry-run of the owned commit route for its one commit step.
    "commit-pipeline-owned.mjs": no({ status: "refused", code: "CPO-FOREIGN-CHANGES" }) });
  const result = prepareCriticDispatch(CRITIC, { ...noFiles, runCommand: steps.runCommand });
  assert.equal(result.status, "commit-required");
  assert.deepEqual(result.commitPaths, ["specs/f/evidence/suite.json", "specs/f/evidence/suite.log", "specs/f/manifest.json"]);
  assert.deepEqual(result.rerun.argv.slice(1, 3), ["critic", "--root"]);
  assert.deepEqual(result.rerun.argv.slice(-4), ["--", "node", "--test", "x.test.mjs"]);
  assert.equal(steps.keys().some((key) => key.startsWith("git commit") || key.startsWith("git add")), false);
});

test("a registered evidence that is still uncommitted is registered again and asks for the same commit, without producing it twice", () => {
  const steps = stub({ "git log": { status: 0, stdout: "", stderr: "" }, "register-feature-package.mjs": ok({ status: "registered", commitPaths: [] }), "commit-pipeline-owned.mjs": no({ status: "refused", code: "CPO-FOREIGN-CHANGES" }) });
  const result = prepareCriticDispatch(CRITIC, { ...noFiles, exists: () => true, readFile: () => SAME_CANDIDATE, runCommand: steps.runCommand });
  assert.equal(result.status, "commit-required");
  // C31-C1 (QG-04, restated list): the read-only dry-run of the owned commit route is the only step added; evidence is still not produced twice.
  assert.deepEqual(steps.keys(), ["git log", "register-feature-package.mjs", "commit-pipeline-owned.mjs"]);
});

test("a label that recorded another candidate is refused before anything runs", () => {
  const steps = stub({});
  const result = prepareCriticDispatch(CRITIC, { ...noFiles, exists: () => true, readFile: () => JSON.stringify({ candidate: { commit: "e".repeat(40) } }), runCommand: steps.runCommand });
  assert.equal(result.stop.code, "PREP-LABEL-OTHER-CANDIDATE");
  assert.deepEqual(steps.calls, []);
});

test("a rerun keeps a request the agent already filled and replaces an untouched draft", () => {
  const commit = "d".repeat(40);
  const answers = { "git log": { status: 0, stdout: `${commit}\n`, stderr: "" }, "critic-dispatch-preflight.mjs": ok(PACKET_READY), "git rev-list": REV_LIST };
  const requestOr = (request) => (path) => (String(path).endsWith("session-critic-finalization-request.json") ? JSON.stringify(request) : SAME_CANDIDATE);
  const renamed = [];
  const files = { mkdir: () => {}, writeFile: () => {}, exists: () => true, rename: (from, to) => renamed.push([from, to]) };
  const filled = prepareCriticDispatch(CRITIC, { ...files, readFile: requestOr({ packetId: "old-packet", sessionId: "s1" }), runCommand: stub(answers).runCommand });
  assert.equal(filled.previousRequest, "scratch/session-critic-finalization-request.old-packet.json");
  assert.match(renamed[0][1], /session-critic-finalization-request\.old-packet\.json$/u);
  const draft = prepareCriticDispatch(CRITIC, { ...files, readFile: requestOr(PACKET_READY.admitRequest), runCommand: stub(answers).runCommand });
  assert.equal(draft.previousRequest, undefined);
  assert.equal(renamed.length, 1);
});

test("the identical rerun finds the evidence commit, reaches packet-ready and writes the admit request", () => {
  const commit = "d".repeat(40);
  const written = [];
  const steps = stub({ "git log": { status: 0, stdout: `${commit}\n`, stderr: "" }, "critic-dispatch-preflight.mjs": ok(PACKET_READY), "git rev-list": REV_LIST });
  const result = prepareCriticDispatch(CRITIC, { mkdir: () => {}, writeFile: (path, text) => written.push([path, text]), exists: (path) => !String(path).endsWith("finalization-request.json"), readFile: () => SAME_CANDIDATE, runCommand: steps.runCommand });
  assert.equal(result.status, "ready");
  assert.equal(result.packetId, "c".repeat(32));
  assert.deepEqual(result.next.placeholders, ["sessionId"]);
  assert.match(result.next.admitCommand[1], /session-critic-finalizer\.mjs$/u);
  assert.doesNotMatch(result.next.admitCommand[1], /PIPELINE_PLUGIN_ROOT/u);
  const argv = steps.calls.find((call) => call.key === "critic-dispatch-preflight.mjs").argv;
  assert.equal(argv.includes("--registration-commit"), false, "the preflight derives it: in a correction round it is the later delta registration, not the evidence commit");
  assert.equal(argv[argv.indexOf("--evidence") + 1], "specs/f/evidence/suite.json");
  assert.equal(written.length, 2, "the admit request and one Critic briefing");
  assert.deepEqual(JSON.parse(written[0][1]), PACKET_READY.admitRequest);
  assert.match(written[1][0].replace(/\\/gu, "/"), /scratch\/critic-briefing\/bbbbbbbbbbbb-aaaaaaaaaaaa\/critic\.briefing\.md$/u);
  assert.deepEqual(result.next.briefings.map(({ path, entryId }) => [path, entryId]), [["scratch/critic-briefing/bbbbbbbbbbbb-aaaaaaaaaaaa/critic.briefing.md", null]]);
});

test("a preflight refusal keeps its own code and reason", () => {
  const steps = stub({ "critic-dispatch-preflight.mjs": no({ status: "rejected", code: "CDP-EVIDENCE", reason: "no evidence", repair: "produce it" }, 1) });
  const result = prepareCriticDispatch({ ...CRITIC, label: null, command: [], evidence: ["e.json"] }, { ...noFiles, runCommand: steps.runCommand });
  assert.deepEqual(result.stop, { step: "preflight", code: "CDP-EVIDENCE", reason: "no evidence", repair: "produce it" });
});

// C31-M2 (L10a, run B: the agent could not see which field of the delta request failed): the inner refusal of the preflight reaches the agent with its code and its
// whole reason, however long; a refusal that carries only structured fields shows the line the preflight printed.
test("C31-M2 the inner refusal of the preflight is passed through unshortened with its inner code, and a structured refusal without words shows the printed line", () => {
  const reason = `the delta request field changedBehaviorClaims is invalid: ${"expected a non-empty list of bare ids ".repeat(80)}END-OF-REASON`;
  const long = stub({ "critic-dispatch-preflight.mjs": no({ status: "refused", code: "RE-DELTA-BINDINGS-INVALID", reason, repair: "register-feature-package.mjs --root <root> --add-delta-request <input.json>" }, 1) });
  const result = prepareCriticDispatch({ ...CRITIC, label: null, command: [], evidence: ["e.json"] }, { ...noFiles, runCommand: long.runCommand });
  assert.equal(result.stop.code, "RE-DELTA-BINDINGS-INVALID");
  assert.equal(result.stop.reason, reason, "the reason is neither cut nor reworded");
  const structured = stub({ "critic-dispatch-preflight.mjs": no({ status: "refused", code: "RE-DELTA-BINDINGS-INVALID", binding: "changedBehaviorClaims", detail: "x".repeat(2400) }, 1) });
  const shown = prepareCriticDispatch({ ...CRITIC, label: null, command: [], evidence: ["e.json"] }, { ...noFiles, runCommand: structured.runCommand });
  assert.equal(shown.stop.code, "RE-DELTA-BINDINGS-INVALID");
  assert.match(shown.stop.reason, /"binding":"changedBehaviorClaims"/u);
  assert.ok(shown.stop.reason.endsWith("}"), "the printed line is shown whole");
});

test("an explicit registration commit passes through, and a step with a code but no words shows its output", () => {
  const given = "9".repeat(40);
  const passed = stub({ "critic-dispatch-preflight.mjs": ok(PACKET_READY), "git rev-list": REV_LIST });
  prepareCriticDispatch({ ...CRITIC, label: null, command: [], evidence: ["e.json"], registrationCommit: given }, { ...noFiles, runCommand: passed.runCommand });
  const argv = passed.calls.find((call) => call.key === "critic-dispatch-preflight.mjs").argv;
  assert.equal(argv[argv.indexOf("--registration-commit") + 1], given);
  const silent = stub({ "critic-dispatch-preflight.mjs": no({ code: "CDP-GIT" }, 1) });
  const result = prepareCriticDispatch({ ...CRITIC, label: null, command: [], evidence: ["e.json"] }, { ...noFiles, runCommand: silent.runCommand });
  assert.equal(result.stop.code, "CDP-GIT");
  assert.match(result.stop.reason, /CDP-GIT/u);
});

test("C71-F3 --critic-model and --critic-effort pass through to the preflight and into the rerun command of both critic verbs, and are absent without the flags", () => {
  const steps = stub({ "critic-dispatch-preflight.mjs": ok(PACKET_READY), "git rev-list": REV_LIST });
  prepareCriticDispatch({ ...CRITIC, label: null, command: [], evidence: ["e.json"], criticModel: "opus", criticEffort: "max" }, { ...noFiles, runCommand: steps.runCommand });
  const argv = steps.calls.find((call) => call.key === "critic-dispatch-preflight.mjs").argv;
  assert.equal(argv[argv.indexOf("--critic-model") + 1], "opus");
  assert.equal(argv[argv.indexOf("--critic-effort") + 1], "max");
  const plain = stub({ "critic-dispatch-preflight.mjs": ok(PACKET_READY), "git rev-list": REV_LIST });
  prepareCriticDispatch({ ...CRITIC, label: null, command: [], evidence: ["e.json"] }, { ...noFiles, runCommand: plain.runCommand });
  const plainArgv = plain.calls.find((call) => call.key === "critic-dispatch-preflight.mjs").argv;
  assert.equal(plainArgv.includes("--critic-model") || plainArgv.includes("--critic-effort"), false, "nothing is passed unless the caller names it");
  for (const verb of [["critic"], ["critic-round", "prepare", "--model-id", "m-1", "--effort", "max"]]) {
    const parsed = parsePrepareDispatchArgv([...verb, "--root", ROOT, "--spec", "s", "--base", "b", "--candidate", CANDIDATE, "--critic-model", "opus", "--critic-effort", "max"]);
    assert.equal(parsed.options.criticModel, "opus", verb[0]);
    assert.equal(parsed.options.criticEffort, "max", verb[0]);
  }
  assert.match(parsePrepareDispatchArgv(["goldfish", "--root", ROOT, "--critic-model", "opus"]).error, /unknown flag/u);
  assert.match(PREPARE_DISPATCH_HELP, /--critic-model <m> --critic-effort <e>/u);
  const commit = stub({ "git log": { status: 0, stdout: "", stderr: "" }, "critic-diagnostic-evidence.mjs": ok({}), "register-feature-package.mjs": ok({ commitPaths: [] }), "commit-pipeline-owned.mjs": no({ status: "refused", code: "CPO-FOREIGN-CHANGES" }) });
  const stopped = prepareCriticDispatch({ ...CRITIC, criticModel: "opus", criticEffort: "max" }, { ...noFiles, runCommand: commit.runCommand });
  assert.ok(stopped.rerun === undefined || (stopped.rerun.argv.includes("--critic-model") && stopped.rerun.argv.includes("--critic-effort")), "the evidence-commit rerun keeps both flags");
});

test("C30F-G4B --successor-of passes through to the preflight and into the rerun command, and is absent without the flag", () => {
  const steps = stub({ "critic-dispatch-preflight.mjs": ok(PACKET_READY), "git rev-list": REV_LIST });
  prepareCriticDispatch({ ...CRITIC, label: null, command: [], evidence: ["e.json"], successorOf: "feature-a" }, { ...noFiles, runCommand: steps.runCommand });
  const argv = steps.calls.find((call) => call.key === "critic-dispatch-preflight.mjs").argv;
  assert.equal(argv[argv.indexOf("--successor-of") + 1], "feature-a");
  const plain = stub({ "critic-dispatch-preflight.mjs": ok(PACKET_READY), "git rev-list": REV_LIST });
  prepareCriticDispatch({ ...CRITIC, label: null, command: [], evidence: ["e.json"] }, { ...noFiles, runCommand: plain.runCommand });
  assert.equal(plain.calls.find((call) => call.key === "critic-dispatch-preflight.mjs").argv.includes("--successor-of"), false);
  const parsed = parsePrepareDispatchArgv(["critic", "--root", ROOT, "--spec", "s", "--base", "b", "--candidate", CANDIDATE, "--successor-of", "feature-a"]);
  assert.equal(parsed.options.successorOf, "feature-a");
  assert.match(parsePrepareDispatchArgv(["critic", "--root", ROOT, "--successor-of", "a", "--successor-of", "b"]).error, /twice/u);
  assert.match(parsePrepareDispatchArgv(["goldfish", "--root", ROOT, "--successor-of", "a"]).error, /unknown flag/u);
  const commit = stub({ "git log": { status: 0, stdout: "", stderr: "" }, "critic-diagnostic-evidence.mjs": ok({}), "register-feature-package.mjs": ok({ commitPaths: [] }), "commit-pipeline-owned.mjs": no({ status: "refused", code: "CPO-FOREIGN-CHANGES" }) });
  const stopped = prepareCriticDispatch({ ...CRITIC, successorOf: "feature-a" }, { ...noFiles, runCommand: commit.runCommand });
  assert.ok(stopped.rerun.argv.includes("--successor-of") && stopped.rerun.argv[stopped.rerun.argv.indexOf("--successor-of") + 1] === "feature-a", "the identical rerun keeps the flag");
});
test("C30F-G4B the preparation help names --successor-of", () => {
  assert.match(PREPARE_DISPATCH_HELP, /--successor-of <feature-id>/u);
});

test("a symbolic candidate is refused before any step, because the evidence commit moves HEAD", () => {
  const steps = stub({});
  const result = prepareCriticDispatch({ ...CRITIC, candidate: "HEAD" }, { ...noFiles, runCommand: steps.runCommand });
  assert.equal(result.stop.code, "PREP-CANDIDATE-NOT-COMMIT");
  assert.deepEqual(steps.calls, []);
});

test("the argument parser takes the check command after the separator and refuses an unknown flag", () => {
  const parsed = parsePrepareDispatchArgv(["critic", "--root", ROOT, "--spec", "s", "--guardrail", "a", "--guardrail", "b", "--label", "l", "--", "node", "--test"]);
  assert.deepEqual(parsed.options.guardrails, ["a", "b"]);
  assert.deepEqual(parsed.options.command, ["node", "--test"]);
  assert.match(parsePrepareDispatchArgv(["goldfish", "--root", ROOT, "--nope", "x"]).error, /unknown flag/u);
  // C71-P: the same refusal now words the missing flag as "<flag> <form> is missing" and names the verb's other required flags with it.
  assert.match(parsePrepareDispatchArgv(["goldfish"]).error, /--root <root> is missing/u);
});

// C71-P (W-T10, AC-264): one PREP-ARGUMENT refusal names every missing or invalid flag of the called verb and carries that verb's usage line.
test("C71-P: an argument refusal lists every missing required flag of the verb with its form, and the usage line of that verb only", () => {
  const cases = [
    [["goldfish"], ["--root <root> is missing", "--package <package.json> is missing"], "prepare-dispatch.mjs goldfish "],
    [["critic-round", "prepare"], ["--root <root> is missing", "--spec <path> is missing", "--base <ref> is missing", "--candidate <full commit id> is missing"], "prepare-dispatch.mjs critic-round prepare "],
    [["critic", "--root", ROOT], ["--spec <path> is missing", "--base <ref> is missing", "--candidate <full commit id> is missing"], "prepare-dispatch.mjs critic "],
    [["design-review", "--root", ROOT], ["--feature <feature id> is missing", "--prd <path> is missing", "--spec <path> is missing"], "prepare-dispatch.mjs design-review "],
    [["reader-review", "--root", ROOT, "--candidate", "abc"], ["--feature <feature id> is missing", "--candidate <40-hex commit id> is invalid (got \"abc\")"], "prepare-dispatch.mjs reader-review "],
  ];
  for (const [argv, findings, usage] of cases) {
    const result = runPrepareDispatch(argv, {});
    assert.equal(result.stop.code, "PREP-ARGUMENT", argv.join(" "));
    for (const finding of findings) assert.ok(result.stop.reason.includes(finding), `${argv.join(" ")}: ${finding} in ${result.stop.reason}`);
    assert.ok(result.stop.repair.includes(usage), `${argv.join(" ")}: the usage line of the called verb`);
    assert.equal(result.stop.repair.includes("prepare-dispatch.mjs critic-fill "), false, "only the called verb's usage line");
  }
});

// --- PO tile 2026-11-10: the Critic preparation writes the filled briefing. Two greenfield runs hand-wrote it the same day: one Critic got no
// correction input bindings and was then resumed with a message naming the earlier round's outcome, which made it withhold its verdict. ---

const PREV = "1".repeat(40), MID = "2".repeat(40), HEAD = "3".repeat(40);
const REGISTRATION = "4".repeat(40), SOURCE_SHA = "5".repeat(64), DECISION_SHA = "6".repeat(64), PACKET = "7".repeat(32);
const DELTA_REQUEST = "specs/f/evidence/critic-delta-request-x.json", PRIOR = "specs/f/evidence/critic-prior.json";
const reviewerInput = (over = {}) => ({ baseCommit: PREV, candidateCommit: HEAD, candidateTree: "8".repeat(40), rulesetSha: HEAD, specPath: "specs/f/spec.md",
  governanceConstraintPaths: [], guardrailPaths: ["guardrails/git.md"], evidencePaths: ["specs/f/evidence/suite-2.json"], ...over });
function deltaSplitPreflight() {
  const entry = (id, paths) => ({ id, moduleId: null, paths, scopeMarker: `scope:${id}`, reviewerInput: reviewerInput({ changedPaths: paths }),
    batchScopeLine: `Batch scope (MP-07): path group ${id} of the reviewed range ${PREV.slice(0, 12)}..${HEAD.slice(0, 12)} (1 of 2 changed files), part 1 of 2 of one split review round.` });
  return { status: "packet-ready", base: { commit: PREV }, candidate: { commit: HEAD },
    correctionInputBindings: { path: null, derived: true, digestSha256: "9".repeat(64) },
    coordinatorOnly: { priorCriticEvidence: { path: PRIOR }, courseAdmission: { featureId: "f", registrationCommit: REGISTRATION, sourceSha256: SOURCE_SHA, decisionSha256: DECISION_SHA, round: 2, correctionCommits: 1 } },
    dispatch: { reviewerInput: reviewerInput() },
    admitRequest: { packetId: PACKET, trigger: "T1", review: { priorCriticEvidencePath: PRIOR, deltaRequest: DELTA_REQUEST } },
    criticDispatchPromptLines: [`Batch scope (MP-07): the reviewed range ${PREV.slice(0, 12)}..${HEAD.slice(0, 12)} (2 changed files in 2 top-level paths), one batch.`,
      "Rationale (MP-07): the registered Critic route duty.critic_high_risk requests opus at effort xhigh; it is used for critical architecture or security checks of this one batch only."],
    split: { entries: [entry("group-1", ["a.mjs"]), entry("group-2", ["b.mjs"])] } };
}
const BINDINGS_FILE = `scratch/critic-briefing/${PREV.slice(0, 12)}-${HEAD.slice(0, 12)}/correction-input-bindings.json`;
const FORBIDDEN = [PACKET, REGISTRATION, SOURCE_SHA, DECISION_SHA, DELTA_REQUEST, PRIOR];

test("a split correction round gets one filled briefing per entry with its scope, ordinal, range and bindings, and nothing from earlier rounds", () => {
  const { renderCriticBriefings } = criticBriefingLib;
  const { briefings } = renderCriticBriefings({ preflight: deltaSplitPreflight(), templateText: TEMPLATE, commits: [MID, HEAD], bindingsPath: BINDINGS_FILE, runner: "claude", root: ROOT, projectName: "p" });
  assert.deepEqual(briefings.map((entry) => entry.entryId), ["group-1", "group-2"]);
  for (const [index, { text, placeholders }] of briefings.entries()) {
    const id = `group-${index + 1}`;
    assert.match(text, new RegExp(`^- Batch scope \\(MP-07\\): path group ${id} of the reviewed range .* Paths of this part: \`${index === 0 ? "a" : "b"}\\.mjs\`\\. Begin trajectory_evidence with "scope:${id} "\\.$`, "mu"));
    assert.match(text, /^- Rationale \(MP-07\): .*critical architecture or security/mu, "the Opus MP-07 rationale sits in the briefing");
    // B27 (C72 W1-D): the briefing carries 12-character ids.
    assert.match(text, new RegExp(`^- Re-critic \\(MP-07\\): ${PREV.slice(0, 12)}\\.\\.${HEAD.slice(0, 12)}$`, "mu"));
    assert.match(text, /^- Review ordinal: 2$/mu);
    assert.ok(text.includes(BINDINGS_FILE), "the correction input bindings are named");
    assert.ok(text.includes(`${MID.slice(0, 12)}, ${HEAD.slice(0, 12)}`), "the enumerated commits (B27: 12 characters)");
    assert.ok(text.includes("- Spec (the contract): specs/f/spec.md"));
    assert.doesNotMatch(text, /\{\{/u, "no template placeholder is left");
    assert.doesNotMatch(text, /Generic exact-range batch registration \(Coordinator only\)/u, "the Coordinator-only section is cut off");
    for (const value of FORBIDDEN) assert.equal(text.includes(value), false, `the briefing carries ${value}`);
    assert.deepEqual(placeholders, ["MODEL_ID", "EFFORT"]);
    // What the dispatcher sends: the briefing with its two values filled. The dispatch policy admits it as a clean Opus Critic prompt.
    const prompt = text.replace("<FILL MODEL_ID: the concrete model id the dispatch call passes as model>", "claude-opus-4-1").replace("<FILL EFFORT: the effort the dispatch call requests>", "xhigh");
    const codes = dispatchFindings({ subagentType: "critic", prompt: `Model/effort for this run: claude-opus-4-1 / xhigh\n${prompt}` }).findings.map(({ code }) => code);
    assert.deepEqual(codes.filter((code) => code.startsWith("DISPATCH-CONTAMINATION") || code === "DISPATCH-OPUS-NO-BATCH-RATIONALE" || code.startsWith("DISPATCH-RECRITIC")), [], codes.join(", "));
  }
});

test("a first full review gets no re-critic or ordinal line and states that no bindings apply", () => {
  const preflight = { ...deltaSplitPreflight(), coordinatorOnly: { priorCriticEvidence: null, courseAdmission: { round: 1 } }, correctionInputBindings: undefined, split: undefined, criticDispatchPromptLines: undefined };
  const [{ text, entryId }] = criticBriefingLib.renderCriticBriefings({ preflight, templateText: TEMPLATE, commits: [MID, HEAD], runner: "claude", root: ROOT, projectName: "p" }).briefings;
  assert.equal(entryId, null);
  assert.doesNotMatch(text, /^- Re-critic/mu);
  assert.doesNotMatch(text, /^- Review ordinal/mu);
  assert.doesNotMatch(text, /^- Rationale \(MP-07\)/mu);
  assert.match(text, /Correction input bindings \(when retained prior results occur in the range\):\n\s+not applicable\./u);
  assert.match(text, /^- Batch scope \(MP-07\): the reviewed range 111111111111\.\.333333333333, one batch\.$/mu);
});

test("Antigravity gets the template's paths-only envelope with absolute paths, which the Contamination Rule admits", () => {
  const { briefings } = criticBriefingLib.renderCriticBriefings({ preflight: { ...deltaSplitPreflight(), split: undefined }, templateText: TEMPLATE, commits: [MID, HEAD], bindingsPath: BINDINGS_FILE, runner: "antigravity", root: "/repo/root", projectName: "p" });
  const [{ text, placeholders }] = briefings;
  const lines = text.trimEnd().split("\n");
  assert.equal(lines[0], "templates/prompts/critic-review.md", "the first line stays the canonical template path");
  assert.ok(lines.includes("spec: /repo/root/specs/f/spec.md"));
  // B27 (C72 W1-D): the envelope carries 12-character ids.
  assert.ok(lines.includes(`commit: ${MID.slice(0, 12)}`) && lines.includes(`commit: ${HEAD.slice(0, 12)}`), "one commit row per enumerated commit");
  assert.ok(lines.includes("guardrail: /repo/root/guardrails/git.md"));
  assert.ok(lines.includes(`evidence: /repo/root/${BINDINGS_FILE}`), "the bindings travel as an evidence row");
  assert.ok(lines.includes("route: T1") && lines.includes(`ruleset-sha: ${HEAD.slice(0, 12)}`)); // B27: 12 characters
  assert.deepEqual(placeholders, ["MODEL"]);
  assert.doesNotMatch(text, CRITIC_DISPATCH_PROSE);
  assert.doesNotMatch(text, /Repository root|Rationale|Batch scope/u, "no prose and no Claude MP-07 line in the envelope");
  for (const value of FORBIDDEN) assert.equal(text.includes(value), false, `the envelope carries ${value}`);
});

test("C29e T5: each Antigravity split part carries its scope-marker row, the Contamination Rule admits it, and a verdict that begins with it is attributed to that part", () => {
  const preflight = deltaSplitPreflight();
  const { briefings } = criticBriefingLib.renderCriticBriefings({ preflight, templateText: TEMPLATE, commits: [MID, HEAD], bindingsPath: BINDINGS_FILE, runner: "antigravity", root: "/repo/root", projectName: "p" });
  assert.deepEqual(briefings.map(({ entryId }) => entryId), ["group-1", "group-2"]);
  for (const { entryId, text, placeholders, limitation } of briefings) {
    const lines = text.trimEnd().split("\n");
    assert.equal(lines.filter((line) => line.startsWith("scope-marker: ")).length, 1, "exactly one scope-marker row per part");
    assert.ok(lines.includes(`scope-marker: scope:${entryId}`));
    assert.deepEqual(placeholders, ["MODEL"]);
    assert.equal(limitation, undefined, "the envelope now carries the marker, so no limitation is reported");
    assert.doesNotMatch(text, CRITIC_DISPATCH_PROSE);
    const contamination = dispatchFindings({ subagentType: "critic", prompt: text, transport: "antigravity" }).findings.filter(({ code }) => code.startsWith("DISPATCH-CONTAMINATION-"));
    assert.deepEqual(contamination, [], "the dispatch-policy contamination rules admit the split-part envelope");
    for (const value of FORBIDDEN) assert.equal(text.includes(value), false, `the envelope carries ${value}`);
    const verdict = { trajectory_evidence: `scope:${entryId} the evidence artifacts match the claims` };
    assert.equal(attributeVerdict(preflight.split, verdict), entryId);
  }
  const whole = criticBriefingLib.renderCriticBriefings({ preflight: { ...preflight, split: undefined }, templateText: TEMPLATE, commits: [MID, HEAD], bindingsPath: BINDINGS_FILE, runner: "antigravity", root: "/repo/root", projectName: "p" }).briefings[0];
  assert.doesNotMatch(whole.text, /^scope-marker:/mu, "a whole-range review has no scope-marker row");
});

test("C29e T5: the Critic template tells a split part to begin trajectory_evidence with its marker", () => {
  assert.match(TEMPLATE, /^ {3}scope-marker: \{\{SCOPE_MARKER\}\}$/mu);
  assert.match(TEMPLATE, /begin `trajectory_evidence` with that marker and a space/u);
});

test("R14 (Antigravity run 3): on Antigravity the briefing use names the prepare step a read-only Critic call needs", () => {
  const steps = stub({ "critic-dispatch-preflight.mjs": ok({ ...deltaSplitPreflight(), split: undefined }), "critic-correction-input-bindings.mjs derive": ok({ digestSha256: "9".repeat(64), path: BINDINGS_FILE }), "git rev-list": { status: 0, stdout: `${MID}\n${HEAD}\n`, stderr: "" }, "git rev-parse": { status: 0, stdout: `${HEAD}\n`, stderr: "" } });
  const written = new Map();
  const result = prepareCriticDispatch({ root: ROOT, spec: "specs/f/spec.md", base: PREV, candidate: HEAD, evidence: ["specs/f/evidence/suite-2.json"] },
    { exists: () => false, mkdir: () => {}, writeFile: (p, t) => written.set(p.replace(/\\/gu, "/"), t), readFile: () => Buffer.from("spec-bytes"), env: { AI_AGENT: "antigravity" }, runCommand: steps.runCommand });
  assert.equal(result.status, "ready", JSON.stringify(result.stop ?? null));
  assert.match(result.next.briefingUse, /antigravity-native-dispatch-prepare\.mjs prepare --root <root> --request <file>/u);
  assert.match(result.next.briefingUse, /AGY-NATIVE-ARTIFACT-MISSING/u);
  assert.match(result.next.briefingUse, /TypeName critic, no Model/u);
  // C30d (Antigravity greenfield): the `model:` row takes the concrete id of the session; the word inherit sent the dispatcher round in circles (DISPATCH-NO-MODEL).
  assert.match(result.next.briefingUse, /`model:` row takes the concrete model id this session runs on.*never the word inherit/u);
  // C33b S4: ready Antigravity native-dispatch request skeleton returned alongside the briefing.
  assert.match(result.next.agyNativeRequests[0].suggestedRequestPath, /^scratch\/critic-briefing\/.+\/critic\.agy-request\.json$/u);
  const reqObj = result.next.agyNativeRequests[0].request;
  assert.equal(reqObj.TypeName, "critic");
  assert.equal(Object.hasOwn(reqObj, "Model"), false);
  assert.equal(reqObj.packets[0].schema, "pipeline.role-dispatch-request.v1");
  assert.deepEqual(reqObj.packets[0].requiredPaths, ["specs/f/evidence/suite-2.json", "specs/f/spec.md"]);
  assert.equal(reqObj.packets[0].resultDestination.kind, "return");
});

function agyCriticRun(extra = {}, env = { AI_AGENT: "antigravity" }) {
  const steps = stub({ "critic-dispatch-preflight.mjs": ok({ ...deltaSplitPreflight(), split: undefined }), "critic-correction-input-bindings.mjs derive": ok({ digestSha256: "9".repeat(64), path: BINDINGS_FILE }), "git rev-list": { status: 0, stdout: `${MID}\n${HEAD}\n`, stderr: "" }, "git rev-parse": { status: 0, stdout: `${HEAD}\n`, stderr: "" } });
  const written = new Map();
  const result = prepareCriticDispatch({ root: ROOT, spec: "specs/f/spec.md", base: PREV, candidate: HEAD, evidence: ["specs/f/evidence/suite-2.json"], ...extra },
    { exists: () => false, mkdir: () => {}, writeFile: (p, t) => written.set(p.replace(/\\/gu, "/"), t), readFile: () => Buffer.from("spec-bytes"), env, runCommand: steps.runCommand });
  return { result, written };
}

test("C70-E G4: critic --model-id fills the Antigravity request's model row in both prompt copies, keeps the stamp, leaves the written briefing a draft, and a bad id stops before anything is written", () => {
  const { verifyAgyCriticEnvelope } = criticBriefingLib;
  const open = agyCriticRun();
  assert.equal(open.result.status, "ready", JSON.stringify(open.result.stop ?? null));
  assert.match(open.result.next.agyNativeRequests[0].request.Prompt, /^model: <FILL MODEL: /mu, "without --model-id the request still carries the open slot");
  const { result, written } = agyCriticRun({ modelId: "gemini-4-argon" });
  assert.equal(result.status, "ready", JSON.stringify(result.stop ?? null));
  const request = result.next.agyNativeRequests[0].request;
  assert.match(request.Prompt, /^model: gemini-4-argon$/mu);
  assert.equal(request.Prompt.includes("<FILL"), false);
  assert.equal(request.packets[0].prompt, request.Prompt, "both copies are identical");
  assert.deepEqual(verifyAgyCriticEnvelope(request.Prompt), { ok: true });
  assert.equal(Object.hasOwn(request, "Model"), false, "the call itself still passes no Model");
  const [[, draft]] = [...written].filter(([path]) => path.endsWith("critic.briefing.md"));
  assert.match(draft, /^model: <FILL MODEL: /mu, "the written briefing stays the draft the admit step lists");
  assert.equal(request.Prompt, draft.replace(/^model: <FILL MODEL: [^>\n]+>$/mu, "model: gemini-4-argon"));
  for (const modelId of ["inherit", "gemini 4", "a>b"]) {
    const refused = agyCriticRun({ modelId });
    assert.equal(refused.result.status, "stopped", modelId);
    assert.equal(refused.result.stop.code, "CBB-FILL-VALUE", modelId);
    assert.deepEqual([...refused.written.keys()], [], `${modelId}: nothing is written`);
  }
  assert.equal(parsePrepareDispatchArgv(["critic", "--root", ROOT, "--spec", "s", "--base", "b", "--candidate", "c", "--model-id", "gemini-4-argon"]).options.modelId, "gemini-4-argon");
});

test("C70-E G4: --model-id leaves the Claude and Codex routes byte for byte as they are", () => {
  for (const env of [{ CLAUDECODE: "1" }, { CODEX_THREAD_ID: "t-1" }]) {
    const without = agyCriticRun({}, env);
    const given = agyCriticRun({ modelId: "gemini-4-argon" }, env);
    assert.equal(given.result.status, "ready", JSON.stringify(given.result.stop ?? null));
    assert.equal(given.result.next.agyNativeRequests, undefined, "not the Antigravity route");
    assert.equal(given.result.next.codexCriticLaunch !== undefined, env.CODEX_THREAD_ID !== undefined, "the runner really was the one the case names");
    assert.deepEqual(given.result, without.result, JSON.stringify(env));
    assert.deepEqual([...given.written], [...without.written], JSON.stringify(env));
  }
});

test("C70-E G4: the Antigravity briefing use names --model-id as the way the printed request arrives with its model row filled", () => {
  const { result } = agyCriticRun();
  assert.match(result.next.briefingUse, /already done in both when this verb ran with --model-id/u);
});

test("C30d: the Antigravity envelope's model row asks for the session's concrete id, and the policy finding says what to write for it", () => {
  const { briefings: [{ text }] } = criticBriefingLib.renderCriticBriefings({ preflight: { ...deltaSplitPreflight(), split: undefined }, templateText: TEMPLATE, commits: [MID, HEAD], bindingsPath: BINDINGS_FILE, runner: "antigravity", root: "/repo/root", projectName: "p" });
  const row = text.split("\n").find((line) => line.startsWith("model: "));
  assert.match(row, /^model: <FILL MODEL: the pro-tier model id \(agents\/critic\.md pins pro on Antigravity; never the word inherit, and the call itself passes no Model\)>$/u);
  const findingsFor = (value) => dispatchFindings({ subagentType: "critic", prompt: text.replace(row, `model: ${value}`), transport: "antigravity" }).findings.filter(({ code }) => code === "DISPATCH-NO-MODEL");
  const refused = findingsFor("inherit");
  assert.equal(refused.length, 1, "the word inherit names no model");
  assert.match(refused[0].why, /concrete model id/u);
  assert.match(refused[0].why, /the word `inherit` names none/u);
  assert.deepEqual(findingsFor("gemini-4-argon-medium"), [], "a concrete id passes");
});

test("a template that lost its copy marker or holds an unknown placeholder refuses instead of handing on an unfilled briefing", () => {
  const render = (templateText) => () => criticBriefingLib.renderCriticBriefings({ preflight: { ...deltaSplitPreflight(), split: undefined }, templateText, commits: [MID, HEAD], runner: "claude", root: ROOT, projectName: "p" });
  assert.throws(render(TEMPLATE.replace("COPY EVERYTHING BELOW THIS LINE", "COPY BELOW")), { code: "CBB-TEMPLATE-MARKER" });
  assert.throws(render(TEMPLATE.replace("- Spec (the contract): {{SPEC_PATH}}", "- Spec (the contract): {{NEW_FIELD}}")), { code: "CBB-TEMPLATE-PLACEHOLDER" });
});

test("prepare-dispatch derives the bindings file once, writes one briefing per split entry and names them in next", () => {
  const written = [];
  const steps = stub({ "critic-dispatch-preflight.mjs": ok(deltaSplitPreflight()), "critic-correction-input-bindings.mjs derive": ok({ digestSha256: "9".repeat(64), path: BINDINGS_FILE }), "git rev-list": { status: 0, stdout: `${MID}\n${HEAD}\n`, stderr: "" } });
  const result = prepareCriticDispatch({ root: ROOT, spec: "specs/f/spec.md", base: PREV, candidate: HEAD, evidence: ["specs/f/evidence/suite-2.json"] },
    { exists: () => false, mkdir: () => {}, writeFile: (path, text) => written.push([path.replace(/\\/gu, "/"), text]), env: { CLAUDE_CODE_SESSION_ID: "s" }, runCommand: steps.runCommand });
  assert.equal(result.status, "ready", JSON.stringify(result.stop ?? null));
  const derive = steps.calls.find((call) => call.key === "critic-correction-input-bindings.mjs derive").argv;
  assert.equal(derive[derive.indexOf("--out") + 1], BINDINGS_FILE);
  assert.deepEqual(result.next.briefings.map(({ entryId }) => entryId), ["group-1", "group-2"]);
  assert.equal(result.next.correctionInputBindings, BINDINGS_FILE);
  assert.match(result.next.briefingUse, /Add nothing to it: no earlier round, no verdict/u);
  assert.equal(Object.hasOwn(result.next, "criticDispatchPromptLines"), false, "the MP-07 lines live in the briefings, not beside them");
  assert.equal(written.filter(([path]) => path.endsWith(".briefing.md")).length, 2);
  // A bindings file on disk with another digest is refused, never silently used.
  const stale = stub({ "critic-dispatch-preflight.mjs": ok(deltaSplitPreflight()), "git rev-list": { status: 0, stdout: `${MID}\n${HEAD}\n`, stderr: "" } });
  const refused = prepareCriticDispatch({ root: ROOT, spec: "specs/f/spec.md", base: PREV, candidate: HEAD, evidence: ["e.json"] },
    { exists: (path) => String(path).endsWith("correction-input-bindings.json"), readFile: () => JSON.stringify({ digestSha256: "0".repeat(64) }), mkdir: () => {}, writeFile: () => {}, runCommand: stale.runCommand });
  assert.equal(refused.stop.code, "PREP-BINDINGS-DIGEST");
});

// --- C28-CRITIC-TOIL (AC-108, PO decisions 2026-11-10 on the greenfield run reports) ---

const budgetOf = (text) => Number(/Tool budget \(hard cap, first-class field\):\*\* ≤(\d+) tool uses/u.exec(text)?.[1]);
const entryOf = (id, paths) => ({ id, moduleId: null, paths, scopeMarker: `scope:${id}`, reviewerInput: reviewerInput({ changedPaths: paths }),
  batchScopeLine: `Batch scope (MP-07): path group ${id} of the reviewed range ${PREV.slice(0, 12)}..${HEAD.slice(0, 12)} (${paths.length} of 20 changed files), part 1 of 2 of one split review round.` });

test("C28 the briefed tool budget of a part scales with its path count and never passes the working cap", async () => {
  const { criticToolBudget } = await import("../lib/critic-split.mjs");
  const render = (preflight, extra = {}) => criticBriefingLib.renderCriticBriefings({ preflight, templateText: TEMPLATE, commits: [MID, HEAD], bindingsPath: BINDINGS_FILE, runner: "claude", root: ROOT, projectName: "p", ...extra }).briefings;
  const paths = (count) => Array.from({ length: count }, (_, index) => `src/m${index}.mjs`);
  const small = budgetOf(render({ ...deltaSplitPreflight(), split: { entries: [entryOf("group-1", paths(2))] } })[0].text);
  const large = budgetOf(render({ ...deltaSplitPreflight(), split: { entries: [entryOf("group-1", paths(14))] } })[0].text);
  assert.equal(small, criticToolBudget(2));
  assert.equal(large, criticToolBudget(14));
  assert.ok(small < large && large <= 85, `${small} < ${large} <= 85 (the working cap)`);
  const unsplit = budgetOf(render({ ...deltaSplitPreflight(), split: undefined }, { reviewPaths: paths(5) })[0].text);
  assert.equal(unsplit, criticToolBudget(5), "an unsplit range is sized by the paths the preflight printed");
  assert.equal(budgetOf(render({ ...deltaSplitPreflight(), split: undefined })[0].text), 30, "without a path count the template default stays");
});

test("C28 the briefing names the review paths and a diff command without any excluded path, and the bindings are required where the preflight derived them", () => {
  const render = (preflight, extra = {}) => criticBriefingLib.renderCriticBriefings({ preflight, templateText: TEMPLATE, commits: [MID, HEAD], bindingsPath: BINDINGS_FILE, runner: "claude", root: ROOT, projectName: "p", ...extra }).briefings;
  const split = render(deltaSplitPreflight());
  // B27 (C72 W1-D): the diff command carries 12-character ids.
  const [prev12, head12] = [PREV.slice(0, 12), HEAD.slice(0, 12)];
  assert.ok(split[0].text.includes(`git diff --no-textconv --no-ext-diff ${prev12} ${head12} -- a.mjs`), "a part reads its own paths, literal pathspecs");
  assert.ok(split[1].text.includes(`git diff --no-textconv --no-ext-diff ${prev12} ${head12} -- b.mjs`));
  assert.equal(split[0].text.includes("b.mjs"), false, "a part names nothing of another part");
  const whole = render({ ...deltaSplitPreflight(), split: undefined }, { reviewPaths: ["src/a.mjs", "src/b.mjs"] })[0].text;
  assert.ok(whole.includes(`git diff --no-textconv --no-ext-diff ${prev12} ${head12} -- src/a.mjs src/b.mjs`));
  assert.equal(whole.includes("evidence/critic/"), false, "the retained prior result the bindings exclude is in no path the briefing gives");
  assert.throws(() => render({ ...deltaSplitPreflight(), split: undefined }, { bindingsPath: null }), { code: "CBB-BINDINGS-MISSING" });
  assert.doesNotThrow(() => render({ ...deltaSplitPreflight(), split: undefined, correctionInputBindings: undefined }, { bindingsPath: null }), "a range without exclusions needs no bindings");
});

test("C28 prepare-dispatch hands the preflight's review paths to the briefing, and a delta round asks for no bindings file", () => {
  const written = [];
  const preflight = { ...deltaSplitPreflight(), split: undefined, criticReviewPaths: ["src/a.mjs", "src/b.mjs"] };
  const steps = stub({ "critic-dispatch-preflight.mjs": ok(preflight), "critic-correction-input-bindings.mjs derive": ok({ digestSha256: "9".repeat(64), path: BINDINGS_FILE }), "git rev-list": { status: 0, stdout: `${MID}\n${HEAD}\n`, stderr: "" } });
  const result = prepareCriticDispatch({ root: ROOT, spec: "specs/f/spec.md", base: PREV, candidate: HEAD, evidence: ["specs/f/evidence/suite-2.json"], deltaRequest: DELTA_REQUEST },
    { exists: () => false, mkdir: () => {}, writeFile: (path, text) => written.push([path.replace(/\\/gu, "/"), text]), env: { CLAUDE_CODE_SESSION_ID: "s" }, runCommand: steps.runCommand });
  assert.equal(result.status, "ready", JSON.stringify(result.stop ?? null));
  assert.equal(steps.calls.find((call) => call.key === "critic-dispatch-preflight.mjs").argv.includes("--correction-input-bindings"), false, "no route asks for a bindings file: the preflight derives them from the range");
  assert.equal(result.next.correctionInputBindings, BINDINGS_FILE);
  const briefing = written.find(([path]) => path.endsWith(".briefing.md"))[1];
  assert.ok(briefing.includes(BINDINGS_FILE));
  assert.ok(briefing.includes(`-- src/a.mjs src/b.mjs`));
});

// --- C30D-G3 (AC-108): the fill step turns a generated Critic briefing plus explicit fixed-vocabulary values into the final file a pointer prompt names. ---

const referenceLib = () => import("../lib/briefing-file-reference.mjs");
const DRAFT_DIR = `scratch/critic-briefing/${PREV.slice(0, 12)}-${HEAD.slice(0, 12)}`;
const DRAFT_PATH = `${DRAFT_DIR}/critic.briefing.md`;
const FILL_VALUES = ["MODEL_ID=claude-opus-4-1", "EFFORT=xhigh"];
const MODEL_SLOT = "<FILL MODEL_ID: the concrete model id the dispatch call passes as model>", EFFORT_SLOT = "<FILL EFFORT: the effort the dispatch call requests>";
const draftFor = (runner = "claude", over = {}) => criticBriefingLib.renderCriticBriefings({ preflight: { ...deltaSplitPreflight(), split: undefined, ...over }, templateText: TEMPLATE, commits: [MID, HEAD], bindingsPath: BINDINGS_FILE, runner, root: "/repo/root", projectName: "p" }).briefings[0].text;
const withNewline = (text) => (text.endsWith("\n") ? text : `${text}\n`);
function fillRun(draft, fills = FILL_VALUES, briefing = DRAFT_PATH) {
  const written = [];
  const result = prepareFill.prepareCriticFill({ root: ROOT, briefing, fills }, { readFile: () => draft, exists: () => true, mkdir: () => {}, writeFile: (path, text) => written.push([path.replace(/\\/gu, "/"), text]) });
  return { result, written };
}

test("C30D-G3 the fill step writes the final briefing beside the draft with a Critic marker over every other byte, prints the two-line pointer prompt, and the loader hands back exactly the filled draft", async () => {
  const ref = await referenceLib();
  const root = mkdtempSync(join(tmpdir(), "prepare-fill-"));
  try {
    const draft = draftFor();
    mkdirSync(join(root, DRAFT_DIR), { recursive: true });
    writeFileSync(join(root, DRAFT_PATH), draft);
    const result = prepareFill.prepareCriticFill({ root, briefing: DRAFT_PATH, fills: FILL_VALUES });
    assert.equal(result.status, "ready", JSON.stringify(result.stop ?? null));
    assert.equal(result.path, `${DRAFT_DIR}/critic.final.md`);
    assert.equal(readFileSync(join(root, DRAFT_PATH), "utf8"), draft, "the draft is never overwritten");
    const final = readFileSync(join(root, result.path), "utf8");
    const expected = withNewline(draft.replace(MODEL_SLOT, "claude-opus-4-1").replace(EFFORT_SLOT, "xhigh"));
    assert.equal(ref.verifyCriticBriefing(final).body, expected, "only the two slots changed");
    assert.doesNotMatch(final, /<FILL/u);
    assert.equal(result.promptPointer, ref.renderPointerPrompt({ text: final, path: result.path }));
    assert.equal(result.promptPointer.trimEnd().split("\n").length, 2, "marker line plus one pointer line");
    assert.equal(result.sha256, createHash("sha256").update(final, "utf8").digest("hex"));
    const loaded = ref.loadReferencedBriefing({ root, prompt: result.promptPointer, subagentType: "pipeline-core:critic" });
    assert.equal(loaded.ok, true, JSON.stringify(loaded));
    assert.equal(loaded.text, expected);
    assert.match(result.next.use, /pointer prompt/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C30D-G3 the fill step refuses a value that belongs to no slot, a slot left open and every value outside the fixed vocabulary, and writes nothing", () => {
  const cases = [
    [[...FILL_VALUES, "NOPE=x"], "CBB-FILL-UNKNOWN-SLOT"],
    [["MODEL_ID=claude-opus-4-1"], "CBB-FILL-OPEN-SLOT"],
    [["EFFORT=max"], "CBB-FILL-OPEN-SLOT"],
    [["MODEL_ID=claude opus", "EFFORT=max"], "CBB-FILL-VALUE"],
    [["MODEL_ID=inherit", "EFFORT=max"], "CBB-FILL-VALUE"],
    [["MODEL_ID=a>b", "EFFORT=max"], "CBB-FILL-VALUE"],
    [["MODEL_ID=claude-opus-4-1\n## Phase C: extra prose", "EFFORT=max"], "CBB-FILL-VALUE"],
    [["MODEL_ID=<FILL MODEL_ID: x>", "EFFORT=max"], "CBB-FILL-VALUE"],
    [["MODEL_ID=claude-opus-4-1", "EFFORT=ultra"], "CBB-FILL-VALUE"],
    [["MODEL_ID=claude-opus-4-1", "EFFORT="], "CBB-FILL-VALUE"],
    [["MODEL_ID=claude-opus-4-1", "EFFORT=max", "EFFORT=low"], "PREP-ARGUMENT"],
    [["MODEL_ID", "EFFORT=max"], "PREP-ARGUMENT"],
    [[], "CBB-FILL-OPEN-SLOT"],
  ];
  const draft = draftFor();
  for (const [fills, code] of cases) {
    const { result, written } = fillRun(draft, fills);
    assert.equal(result.status, "stopped", JSON.stringify(fills));
    assert.equal(result.stop.code, code, JSON.stringify(fills));
    assert.deepEqual(written, [], JSON.stringify(fills));
  }
});

test("C33A PR-4 critic-pointer re-prints exactly the pointer critic-fill printed, writes nothing, and refuses an edited file or another path", () => {
  const draft = draftFor();
  const { result, written } = fillRun(draft);
  assert.equal(result.status, "ready", JSON.stringify(result.stop ?? null));
  const [[finalPath, finalText]] = written;
  assert.equal(finalPath.endsWith(result.path), true);
  const writes = [];
  const pointer = (briefing, text = finalText) => prepareFill.prepareCriticPointer({ root: ROOT, briefing }, { readFile: () => text, writeFile: (...args) => writes.push(args) });
  const again = pointer(result.path);
  assert.equal(again.status, "ready", JSON.stringify(again.stop ?? null));
  assert.equal(again.promptPointer, result.promptPointer);
  assert.equal(again.sha256, result.sha256);
  assert.deepEqual(writes, []);
  assert.equal(pointer(result.path, finalText.replace("## Phase A", "## Phase A edited")).stop.code, "DBG-CRITIC-DIGEST-MISMATCH");
  assert.equal(pointer(DRAFT_PATH).stop.code, "PREP-POINTER-PATH", "a draft is not a filled briefing");
  assert.equal(pointer("scratch/elsewhere/critic.final.md").stop.code, "PREP-POINTER-PATH");
  const parsed = parsePrepareDispatchArgv(["critic-pointer", "--root", ROOT, "--briefing", result.path]);
  assert.equal(parsed.options.verb, "critic-pointer");
  assert.match(prepareFill.PREPARE_DISPATCH_HELP, /critic-pointer --root <root> --briefing <final path>/u);
});

test("C34 the fill step refuses an EFFORT that contradicts the effort the draft's Rationale (MP-07) line names, and accepts the matching one", () => {
  const plain = draftFor();
  assert.match(plain, /^- Batch scope \(MP-07\): .*$/mu, "the draft carries the batch scope line the rationale follows");
  const draft = plain.replace(/^(- Batch scope \(MP-07\): .*)$/mu, "$1\n- Rationale (MP-07): the registered Critic route duty.critic_high_risk requests claude-opus-4-1 at effort xhigh; it is used for critical architecture or security checks of this one batch only.");
  const mismatch = fillRun(draft, ["MODEL_ID=claude-opus-4-1", "EFFORT=high"]);
  assert.equal(mismatch.result.status, "stopped");
  assert.equal(mismatch.result.stop.code, "CBB-FILL-EFFORT-MISMATCH");
  assert.match(JSON.stringify(mismatch.result.stop), /EFFORT=xhigh/u, "the refusal names the effort to pass");
  assert.deepEqual(mismatch.written, []);
  assert.equal(fillRun(draft, ["MODEL_ID=claude-opus-4-1", "EFFORT=xhigh"]).result.status, "ready", "the effort the rationale names is accepted");
  const bare = plain.replace(/^- Rationale \(MP-07\): .*\n/mu, "");
  assert.doesNotMatch(bare, /Rationale \(MP-07\)/u);
  const free = fillRun(bare, ["MODEL_ID=claude-opus-4-1", "EFFORT=high"]);
  assert.equal(free.result.status, "ready", `a draft without a rationale line takes any effort of the vocabulary: ${JSON.stringify(free.result.stop ?? null)}`);
});

test("C70-E G4: critic-fill takes the Antigravity envelope's MODEL slot, writes the filled envelope beside the draft with its own stamp, and prints no Claude pointer", () => {
  const draft = draftFor("antigravity");
  const { result, written } = fillRun(draft, ["MODEL=gemini-4-argon"], DRAFT_PATH);
  assert.equal(result.status, "ready", JSON.stringify(result.stop ?? null));
  assert.deepEqual(result.slots, ["MODEL"]);
  assert.equal(result.path, `${DRAFT_DIR}/critic.final.md`);
  assert.equal(Object.hasOwn(result, "promptPointer"), false, "the Antigravity carrier takes the full text, never a pointer");
  const [[path, text]] = written;
  assert.equal(path.endsWith(result.path), true);
  assert.equal(text, draft.replace(/^model: <FILL MODEL: [^>\n]+>$/mu, "model: gemini-4-argon").replace(/\n*$/u, "\n"));
  assert.deepEqual(criticBriefingLib.verifyAgyCriticEnvelope(text), { ok: true });
  assert.doesNotMatch(text, /pipeline-(?:critic-)?briefing-generator:/u);
  assert.match(result.next.use, /Antigravity/u);
  for (const bad of ["inherit", "gemini 4"]) {
    const refused = fillRun(draft, [`MODEL=${bad}`]);
    assert.equal(refused.result.stop.code, "CBB-FILL-VALUE", bad);
    assert.deepEqual(refused.written, [], bad);
  }
});

test("C30D-G3 the fill step takes only a Claude-carrier draft (the Antigravity envelope only for MODEL): a Codex slot, an edited or foreign-slot Antigravity envelope, a marked, hand-edited or not template-shaped draft are refused", () => {
  const codex = fillRun(draftFor("codex"), [...FILL_VALUES, "T1_ASSURANCE=runner-native"]);
  assert.equal(codex.result.stop.code, "CBB-FILL-UNSUPPORTED-SLOT", "Codex carries the full text");
  // C70-E G4: the Antigravity envelope's MODEL slot IS filled now (see the C70-E critic-fill test below); its other slots, an unstamped or edited envelope stay refused.
  const antigravity = fillRun(draftFor("antigravity"), ["MODEL_ID=claude-opus-4-1", "EFFORT=max"]);
  assert.equal(antigravity.result.stop.code, "CBB-FILL-UNKNOWN-SLOT", "an Antigravity envelope has no MODEL_ID or EFFORT slot");
  const editedEnvelope = fillRun(draftFor("antigravity").replace(/≤\d+ tool uses\./u, "≤999 tool uses."), ["MODEL=claude-opus-4-1"]);
  assert.equal(editedEnvelope.result.stop.code, "CBB-FILL-UNSUPPORTED-SLOT", "an edited envelope is not a generated one");
  const draft = draftFor();
  const refused = [
    ["marked", `${draft}<!-- pipeline-critic-briefing-generator:v1 sha256=${"a".repeat(64)} -->\n`],
    ["goldfish marked", `${draft}<!-- pipeline-briefing-generator:v1 sha256=${"a".repeat(64)} -->\n`],
    ["placeholder", `${draft}\n{{NEW_FIELD}}\n`],
    ["freehand", `Please review.\n${MODEL_SLOT}\n${EFFORT_SLOT}\n`],
  ];
  for (const [label, text] of refused) {
    const { result, written } = fillRun(text);
    assert.equal(result.stop.code, "CBB-FILL-SHAPE", label);
    assert.deepEqual(written, [], label);
  }
});

test("C30D-G3 the fill step reads only a generated draft path under scratch/critic-briefing/ and the argument parser takes repeated --fill", () => {
  const draft = draftFor();
  for (const briefing of ["docs/critic.briefing.md", "scratch/critic.briefing.md", `${DRAFT_DIR}/critic.final.md`, `${DRAFT_DIR}/../x/critic.briefing.md`, "/etc/critic.briefing.md", `${DRAFT_DIR}/notes.md`]) {
    const { result, written } = fillRun(draft, FILL_VALUES, briefing);
    assert.equal(result.stop.code, "PREP-FILL-PATH", briefing);
    assert.deepEqual(written, [], briefing);
  }
  assert.equal(fillRun(draft, FILL_VALUES, `${DRAFT_DIR}/critic-group-1.briefing.md`).result.path, `${DRAFT_DIR}/critic-group-1.final.md`, "a split part keeps its id");
  const parsed = parsePrepareDispatchArgv(["critic-fill", "--root", ROOT, "--briefing", DRAFT_PATH, "--fill", "MODEL_ID=m", "--fill", "EFFORT=max"]);
  assert.deepEqual(parsed.options.fills, ["MODEL_ID=m", "EFFORT=max"]);
  assert.equal(parsed.options.briefing, DRAFT_PATH);
  assert.match(parsePrepareDispatchArgv(["critic-fill", "--root", ROOT, "--nope", "x"]).error, /unknown flag/u);
  assert.match(parsePrepareDispatchArgv(["goldfish", "--root", ROOT, "--fill", "a=b"]).error, /unknown flag/u);
});

test("C30D-G3 the template's Critic part carries no pointer wording, and the briefing use says the pointer is the Claude route while Antigravity and Codex keep the full text", () => {
  assert.doesNotMatch(criticBriefingLib.criticTemplateBody(TEMPLATE), /pipeline-briefing-file|critic-fill|pointer/iu, "the part the Critic receives stays as narrow as before");
  assert.match(TEMPLATE.split("COPY EVERYTHING BELOW THIS LINE")[0], /critic-fill[\s\S]*pointer[\s\S]*Antigravity and Codex[\s\S]*full text/u, "the Coordinator-only usage text names the route");
  const claude = () => stub({ "critic-dispatch-preflight.mjs": ok({ ...deltaSplitPreflight(), split: undefined }), "critic-correction-input-bindings.mjs derive": ok({ digestSha256: "9".repeat(64), path: BINDINGS_FILE }), "git rev-list": { status: 0, stdout: `${MID}\n${HEAD}\n`, stderr: "" } });
  const use = (env) => prepareCriticDispatch({ root: ROOT, spec: "specs/f/spec.md", base: PREV, candidate: HEAD, evidence: ["specs/f/evidence/suite-2.json"] },
    { exists: () => false, mkdir: () => {}, writeFile: () => {}, env, runCommand: claude().runCommand }).next.briefingUse;
  const onClaude = use({ CLAUDE_CODE_SESSION_ID: "s" });
  assert.match(onClaude, /critic-fill/u);
  assert.match(onClaude, /pointer/u);
  assert.match(onClaude, /Antigravity and Codex[^.]*full text/u);
  assert.match(onClaude, /Add nothing to it: no earlier round, no verdict/u, "the fail-closed wording stays");
  assert.match(use({ AI_AGENT: "antigravity" }), /full text|verbatim/u);
  assert.match(prepareFill.PREPARE_DISPATCH_HELP, /critic-fill --root <root> --briefing <path> --fill NAME=value/u);
});

test("--help works in an empty directory and names both verbs", () => {
  const empty = mkdtempSync(join(tmpdir(), "prepare-dispatch-help-"));
  try {
    for (const flag of ["--help", "-h"]) {
      const run = spawnSync(process.execPath, [SCRIPT, flag], { cwd: empty, encoding: "utf8" });
      assert.equal(run.status, 0, run.stderr);
      assert.match(run.stdout, /goldfish --root/u);
      assert.match(run.stdout, /critic --root/u);
      assert.match(run.stdout, /dispatch-briefing\.mjs --help/u);
    }
  } finally { rmSync(empty, { recursive: true, force: true }); }
});

// --- C31-C1 (L14, AC-112): `commit-required` names the ONE commit step; the preparation still never commits. ---

const EVIDENCE = ["specs/f/evidence/suite.json", "specs/f/evidence/suite.log"], MANIFEST = "specs/f/manifest.json";
const FIRST_CALL = (extra = {}) => ({ "git log": { status: 0, stdout: "\n", stderr: "" }, "critic-diagnostic-evidence.mjs": ok({ path: "x" }),
  "register-feature-package.mjs": ok({ status: "registered", commitPaths: [MANIFEST, ...EVIDENCE] }), ...extra });
const gitWrites = (steps) => steps.keys().filter((key) => /^git (add|commit)/u.test(key));

test("C31-C1 L14: when the owned commit route covers exactly commitPaths, commit-required names that one command, derived from its own dry-run, and the identical rerun", () => {
  const steps = stub(FIRST_CALL({ "commit-pipeline-owned.mjs": ok({ schema: "pipeline.commit-pipeline-owned.v1", status: "dry-run", owned: [MANIFEST], carried: EVIDENCE }) }));
  const result = prepareCriticDispatch(CRITIC, { ...noFiles, runCommand: steps.runCommand });
  assert.equal(result.status, "commit-required");
  assert.equal(result.commit.route, "owned-commit");
  assert.equal(basename(result.commit.argv[0]), "commit-pipeline-owned.mjs");
  assert.deepEqual(result.commit.argv.slice(1), ["--root", ROOT, "--agent"], "the printed command is the dry-run without --dry-run");
  assert.equal(result.commit.executable, process.execPath);
  const dry = steps.calls.find((call) => call.key === "commit-pipeline-owned.mjs").argv;
  assert.deepEqual(dry.slice(1), ["--root", ROOT, "--agent", "--dry-run"], "the preparation only asks the read-only dry-run");
  assert.match(result.next, /commit-pipeline-owned\.mjs/u);
  assert.match(result.next, /identical command again/u);
  assert.deepEqual(gitWrites(steps), [], "the preparation never stages or commits");
  assert.deepEqual(result.rerun.argv.slice(1, 3), ["critic", "--root"], "the identical rerun stays");
});

test("C31-C1 L14: when the owned route refuses, covers other paths, or answers nothing usable, commit-required prints the explicit steps for exactly commitPaths", () => {
  const list = [...EVIDENCE, MANIFEST].join(" ");
  const answers = [
    no({ schema: "pipeline.commit-pipeline-owned.v1", status: "refused", code: "CPO-FOREIGN-CHANGES", reason: "other files are uncommitted" }),
    ok({ status: "dry-run", owned: [MANIFEST, "specs/f/slice-queue.json"], carried: EVIDENCE }),
    ok({ status: "dry-run", owned: [MANIFEST], carried: [EVIDENCE[0]] }),
    ok({ status: "nothing-to-commit", owned: [] }),
    { status: 1, stdout: "not json", stderr: "" },
  ];
  for (const answer of answers) {
    const steps = stub(FIRST_CALL({ "commit-pipeline-owned.mjs": answer }));
    const result = prepareCriticDispatch(CRITIC, { ...noFiles, runCommand: steps.runCommand });
    assert.equal(result.status, "commit-required", JSON.stringify(answer));
    assert.equal(result.commit.route, "explicit-steps", JSON.stringify(answer));
    assert.equal(result.commit.steps[0], `git add -- ${list}`, "git add of exactly the listed paths");
    assert.equal(result.commit.steps.at(-1), `git commit -F scratch/commit-msg/writer-output.txt -- ${list}`, "the one commit command, scoped to the same paths");
    assert.ok(result.commit.steps.some((line) => line.includes("AI-Assisted: true") && line.includes("Dispatch: stage-0 (elephant)")), "the message file carries the trailers");
    assert.match(result.next, /identical command again/u);
    assert.deepEqual(gitWrites(steps), [], "the preparation never stages or commits");
  }
  const refused = prepareCriticDispatch(CRITIC, { ...noFiles, runCommand: stub(FIRST_CALL({ "commit-pipeline-owned.mjs": answers[0] })).runCommand });
  assert.equal(refused.commit.ownedRoute, "CPO-FOREIGN-CHANGES", "the reason the owned route was not offered is named");
});

test("C31-C1 L14: the second round of the same evidence (registered, still uncommitted) names the same step", () => {
  const steps = stub({ "git log": { status: 0, stdout: "", stderr: "" }, "register-feature-package.mjs": ok({ status: "registered", commitPaths: [] }),
    "commit-pipeline-owned.mjs": ok({ status: "dry-run", owned: [], carried: [] }) });
  const result = prepareCriticDispatch(CRITIC, { ...noFiles, exists: () => true, readFile: () => SAME_CANDIDATE, runCommand: steps.runCommand });
  assert.equal(result.status, "commit-required");
  assert.equal(result.commit.route, "explicit-steps", "an empty dry-run covers no listed path");
  assert.equal(result.commit.steps[0], `git add -- ${EVIDENCE.join(" ")}`);
});

// --- C31-C1 B3 (R4): an argument refusal names the usage line of the failed verb, not the whole help. ---

const REPAIR_LIMIT = 600;
const bytes = (text) => Buffer.byteLength(String(text), "utf8");
const usageLineOf = (verb) => PREPARE_DISPATCH_HELP.split("\n").filter((line) => line.startsWith(`  node <plugin-root>/scripts/prepare-dispatch.mjs ${verb} `))[0];

test("C31-C1 B3: every argument refusal repairs with the usage line of the failed verb plus --help, under 600 bytes, never the whole help", () => {
  const refusals = [
    ["goldfish", prepareGoldfishDispatch({ root: ROOT }, {})],
    ["critic", prepareCriticDispatch({ root: ROOT }, {})],
    ["critic", prepareCriticDispatch({ ...CRITIC, command: [] }, {})],
    ["critic", prepareCriticDispatch({ ...CRITIC, label: "bad label" }, {})],
    ["critic-fill", prepareFill.prepareCriticFill({ root: ROOT, briefing: DRAFT_PATH, fills: ["MODEL_ID"] }, { readFile: () => "" })],
    ["goldfish", runPrepareDispatch(["goldfish"], {})],
    ["critic", runPrepareDispatch(["critic", "--root", ROOT, "--bogus", "x"], {})],
    ["critic-fill", runPrepareDispatch(["critic-fill", "--root"], {})],
  ];
  for (const [verb, result] of refusals) {
    assert.equal(result.status, "stopped", verb);
    const repair = result.stop.repair;
    assert.ok(bytes(repair) < REPAIR_LIMIT, `${verb}: the repair is ${bytes(repair)} bytes`);
    assert.ok(repair.includes(usageLineOf(verb).trim().split("\n")[0]), `${verb}: the repair holds the verb's usage line`);
    assert.match(repair, /prepare-dispatch\.mjs --help/u, `${verb}: the runnable help command stays`);
    assert.notEqual(repair, PREPARE_DISPATCH_HELP);
  }
});

test("C31-C1 B3: an unknown verb has no usage line to show and still names the runnable help command", () => {
  const result = runPrepareDispatch(["bogus", "--root", ROOT], {});
  assert.equal(result.stop.code, "PREP-ARGUMENT");
  assert.ok(bytes(result.stop.repair) < REPAIR_LIMIT);
  assert.match(result.stop.repair, /node <plugin-root>\/scripts\/prepare-dispatch\.mjs --help/u);
});

test("C34 G4: prepareCriticDispatch on Codex emits next.codexCriticLaunch and explicit agent_type spawn guidance", () => {
  const commit = "d".repeat(40);
  const steps = stub({ "git log": { status: 0, stdout: `${commit}\n`, stderr: "" }, "critic-dispatch-preflight.mjs": ok(PACKET_READY), "git rev-list": REV_LIST });
  const result = prepareCriticDispatch(CRITIC, {
    mkdir: () => {},
    writeFile: () => {},
    exists: (path) => !String(path).endsWith("finalization-request.json"),
    readFile: (path) => String(path).endsWith("pipeline.user.yaml") ? JSON.stringify({ runner: "codex" }) : SAME_CANDIDATE,
    runCommand: steps.runCommand,
    env: { CODEX_THREAD_ID: "codex-thread-1" },
  });
  assert.equal(result.status, "ready");
  assert.ok(result.next.codexCriticLaunch);
  assert.match(result.next.codexCriticLaunch.preflightOncePerMachine, /codex-sandbox-preflight\.mjs --run --kind intermediate/u);
  assert.match(result.next.codexCriticLaunch.launchRoute, /codex-critic-launch-route\.mjs --role critic --receipt/u);
  assert.equal(result.next.codexCriticLaunch.highRiskRole, "critic-high-risk");
  assert.match(result.next.codexCriticLaunch.expectedIndependence.sandboxedRole, /source-issued-origin/u);
  assert.match(result.next.codexCriticLaunch.expectedIndependence.defaultFallback, /caller-authored-fallback.*approve-critic-acknowledgement/u);
  assert.match(result.next.codexCriticLaunch.carrierRequirement, /BEFORE spawning/u);
  assert.match(result.next.briefingUse, /agent_type/u);
  assert.match(result.next.briefingUse, /caller-authored-fallback/u);
});

test("C41-WSL-CODEX-CRITIC: prepareCriticDispatch on Codex + WSL emits wslNote, admitRequestDefaults, fallbackWorkflow, and writes split.json", () => {
  const commit = "d".repeat(40);
  const written = [];
  const splitPreflight = {
    ...PACKET_READY,
    split: {
      schema: "pipeline.critic-split.v1",
      changedFileCount: 20,
      maxChangedFiles: 18,
      plan: { status: "split" },
      entries: [
        { id: "part-a", paths: ["src/a.mjs"], batchScopeLine: "Batch scope (MP-07): part-a", scopeMarker: "[part-a]", reviewerInput: { ...PACKET_READY.dispatch.reviewerInput } },
        { id: "part-b", paths: ["src/b.mjs"], batchScopeLine: "Batch scope (MP-07): part-b", scopeMarker: "[part-b]", reviewerInput: { ...PACKET_READY.dispatch.reviewerInput } },
      ],
    },
  };
  const steps = stub({ "git log": { status: 0, stdout: `${commit}\n`, stderr: "" }, "critic-dispatch-preflight.mjs": ok(splitPreflight), "git rev-list": REV_LIST });
  const result = prepareCriticDispatch(CRITIC, {
    mkdir: () => {},
    writeFile: (path, content) => written.push([String(path), String(content)]),
    exists: (path) => !String(path).endsWith("finalization-request.json"),
    readFile: (path) => String(path).endsWith("pipeline.user.yaml") ? JSON.stringify({ runner: "codex" }) : SAME_CANDIDATE,
    runCommand: steps.runCommand,
    env: { CODEX_THREAD_ID: "01a20374-thread", WSL_DISTRO_NAME: "Ubuntu" },
    platform: "linux",
  });
  assert.equal(result.status, "ready");
  assert.ok(typeof result.next.splitPath === "string" && result.next.splitPath.endsWith("/split.json"), result.next.splitPath);
  const splitWrite = written.find(([path]) => path.endsWith("split.json"));
  assert.ok(splitWrite, "split.json is written beside the briefings");
  assert.equal(JSON.parse(splitWrite[1]).entries.length, 2);
  const launch = result.next.codexCriticLaunch;
  assert.equal(launch.wslDetected, true);
  assert.match(launch.wslNote, /WSL2 detected/u);
  assert.equal(launch.admitRequestDefaults.sessionId, "01a20374-thread");
  assert.equal(launch.admitRequestDefaults.route.routeId, "session-critic");
  assert.equal(launch.admitRequestDefaults.route.adapter, "session-functional-equivalent");
  // C70-E G5: the printed route is the packet form (the finalizer re-derives the merge from the packet's Source returns); the --child form is named as the offline form only.
  assert.match(launch.fallbackWorkflow.merge, /^node .*critic-split-merge\.mjs --root \S+ --packet c{32} --out \S+$/u);
  assert.doesNotMatch(launch.fallbackWorkflow.merge, /--child|--split/u);
  assert.match(launch.fallbackWorkflow.mergeOffline, /critic-split-merge\.mjs --root .* --split .*split\.json --child/u);
  assert.match(launch.fallbackWorkflow.mergeOfflineNote, /offline form/u);
  assert.match(launch.fallbackWorkflow.mergeOfflineNote, /SCF-SPLIT-MERGE-MISMATCH/u);
  assert.match(launch.fallbackWorkflow.finalize, /--allow-caller-authored-fallback/u);
  assert.match(launch.fallbackWorkflow.poAcknowledgement, /approve-critic-acknowledgement --by <name> --critic-packet c{32}/u);
});

test("C37-ENFORCE-DESIGN-AND-READER-DELTA: prepare-dispatch design-review and reader-review produce stamped briefings and single-stage delta plans", (t) => {
  const repo = mkdtempSync(join(tmpdir(), "prep-dr-"));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  mkdirSync(join(repo, "specs/feat-x/review"), { recursive: true });
  writeFileSync(join(repo, "specs/feat-x/prd.md"), "# PRD\n");
  writeFileSync(join(repo, "specs/feat-x/spec.md"), "# Spec v1\n");

  const r1 = runPrepareDispatch(["design-review", "--root", repo, "--feature", "feat-x", "--prd", "specs/feat-x/prd.md", "--spec", "specs/feat-x/spec.md", "--model-id", "claude-sonnet-5"], { env: { CLAUDECODE: "1" } });
  assert.equal(r1.status, "ready", JSON.stringify(r1));
  assert.equal(r1.kind, "initial");
  assert.equal(r1.round, 1);
  assert.equal(r1.briefing, "scratch/design-review/readiness-r1.briefing.md");
  const r1Text = readFileSync(join(repo, r1.briefing), "utf8");
  assert.doesNotMatch(r1Text, /Ruleset-SHA:\s*00000000\b/u, "design-review auto-fills Ruleset-SHA from plugin manifest instead of 00000000");
  assert.match(r1Text, /Ruleset-SHA:\s*[a-f0-9]{7,40};/iu);
  assert.equal(dispatchFindings({ subagentType: "pipeline-core:readiness-reviewer", prompt: r1Text }).findings.length, 0);

  const readerSteps = stub({
    "git -C": { status: 0, stdout: "", stderr: "" },
    "check-doc-reader-binding.mjs": ok({ schema: "pipeline.doc-reader-delta-snapshot.v1", deltaEligible: true, changedFiles: ["README.md"], docsetSha256: "f".repeat(64) }),
  });
  const rr = runPrepareDispatch(["reader-review", "--root", repo, "--feature", "feat-x", "--candidate", CANDIDATE, "--previous-round", "round-1", "--checker", "tools/check-doc-reader-binding.mjs"], {
    exists: () => true,
    runCommand: readerSteps.runCommand,
  });
  assert.equal(rr.status, "ready", JSON.stringify(rr));
  assert.equal(rr.mode, "delta-single-stage");
  assert.equal(rr.next.stageCount, 1);
  assert.deepEqual(rr.changedFiles, ["README.md"]);
});

test("C42-READER-REVIEW-CONSUMER-FALLBACK: consumer repo without tracked check-doc-reader-binding.mjs gets paired two-stage ready plan; explicit missing --checker still stops", () => {
  const noCheckerSteps = stub({ "git -C": { status: 0, stdout: "README.md\nsrc/app.mjs\n", stderr: "" } });
  const consumer = runPrepareDispatch(["reader-review", "--root", ROOT, "--feature", "feat-x", "--candidate", CANDIDATE], {
    exists: () => false,
    runCommand: noCheckerSteps.runCommand,
  });
  assert.equal(consumer.status, "ready", JSON.stringify(consumer));
  assert.equal(consumer.mode, "paired-two-stage");
  assert.equal(consumer.checkerBinding, "consumer-no-tracked-checker");
  assert.equal(consumer.next.stageCount, 2);

  const explicitMissing = runPrepareDispatch(["reader-review", "--root", ROOT, "--feature", "feat-x", "--candidate", CANDIDATE, "--checker", "tools/missing.mjs"], {
    exists: () => false,
    runCommand: noCheckerSteps.runCommand,
  });
  assert.equal(explicitMissing.status, "stopped");
  assert.equal(explicitMissing.stop.code, "PREP-READER-CHECKER-MISSING");
});

test("C66-READER-PREP: an unknown candidate stops; archived checker copies never send a source checkout into the consumer plan", () => {
  const unknown = stub({ "git -C": (n) => (n === 1 ? { status: 128, stdout: "", stderr: "fatal: Not a valid object name" } : { status: 0, stdout: "", stderr: "" }) });
  const refused = runPrepareDispatch(["reader-review", "--root", ROOT, "--feature", "feat-x", "--candidate", CANDIDATE], { exists: () => true, runCommand: unknown.runCommand });
  assert.equal(refused.status, "stopped", JSON.stringify(refused));
  assert.equal(refused.stop.code, "PREP-ARGUMENT");
  assert.match(refused.stop.reason, /is not a commit of --root/u);

  const listing = "harness/scripts/check-doc-reader-binding.mjs\nspecs/x/base-source/harness/scripts/check-doc-reader-binding.mjs\nspecs/x/postimages/harness/scripts/check-doc-reader-binding.mjs\n";
  const source = stub({
    "git -C": (n) => ({ status: 0, stdout: n === 2 ? listing : "", stderr: "" }),
    "check-doc-reader-binding.mjs": ok({ schema: "pipeline.doc-reader-docset-snapshot.v1", docsetSha256: "e".repeat(64) }),
  });
  const bound = runPrepareDispatch(["reader-review", "--root", ROOT, "--feature", "feat-x", "--candidate", CANDIDATE], { exists: () => true, runCommand: source.runCommand });
  assert.equal(bound.status, "ready", JSON.stringify(bound));
  assert.equal(bound.checkerBinding, undefined, "the source checker binds; no consumer fallback");
  assert.equal(bound.docsetSha256, "e".repeat(64));
  const snapshotCall = source.calls.find((call) => call.key === "check-doc-reader-binding.mjs");
  assert.ok(snapshotCall.argv[0].endsWith(join("harness", "scripts", "check-doc-reader-binding.mjs")));

  const copiesOnly = stub({ "git -C": (n) => ({ status: 0, stdout: n === 2 ? "a/check-doc-reader-binding.mjs\nb/check-doc-reader-binding.mjs\n" : "", stderr: "" }) });
  const ambiguous = runPrepareDispatch(["reader-review", "--root", ROOT, "--feature", "feat-x", "--candidate", CANDIDATE], { exists: () => true, runCommand: copiesOnly.runCommand });
  assert.equal(ambiguous.status, "stopped", JSON.stringify(ambiguous));
  assert.equal(ambiguous.stop.code, "PREP-READER-CHECKER-AMBIGUOUS");
});

// C68 D5 (A3, A1): several packages in ONE call, prepared one after the other by the one process (so the parallel second call never meets the ruleset lock the first
// holds), and the JSON skeleton of every verb on request.
test("C68 D5 A3: several --package files are prepared in one call, in order, each through the full single-package path; one refusal does not hide the others", () => {
  const steps = stub({ "dispatch-briefing.mjs probe": (count) => (count === 2 ? no({ ready: false, findings: [{ code: "B-BAD", message: "second", repair: "fix b" }], warnings: [] }) : ok(READY)), "dispatch-briefing.mjs build": ok(BUILT) });
  const deps = { ...withRunner("claude"), runCommand: steps.runCommand };
  const result = runPrepareDispatch(["goldfish", "--root", ROOT, "--package", "scratch/a.package.json", "--package", "scratch/b.package.json", "--package", "scratch/c.package.json"], deps);
  assert.equal(result.verb, "goldfish");
  assert.equal(result.status, "stopped", "any refused package makes the call stopped");
  assert.deepEqual(result.batch.map((entry) => entry.status), ["ready", "stopped", "ready"]);
  assert.deepEqual(result.batch.map((entry) => entry.package), ["scratch/a.package.json", "scratch/b.package.json", "scratch/c.package.json"]);
  assert.equal(result.batch[0].briefing, "scratch/a.briefing.md");
  assert.equal(result.batch[2].briefing, "scratch/c.briefing.md");
  assert.equal(result.batch[1].stop.code, "B-BAD", "the failed step keeps its own code");
  assert.deepEqual(steps.keys(), ["dispatch-briefing.mjs probe", "dispatch-briefing.mjs build", "dispatch-briefing.mjs probe", "dispatch-briefing.mjs probe", "dispatch-briefing.mjs build"],
    "strictly one package after the other; the refused package runs no build");
  const allReady = stub({ "dispatch-briefing.mjs probe": ok(READY), "dispatch-briefing.mjs build": ok(BUILT) });
  const ready = runPrepareDispatch(["goldfish", "--root", ROOT, "--package", "scratch/a.package.json", "--package", "scratch/b.package.json"], { ...withRunner("claude"), runCommand: allReady.runCommand });
  assert.equal(ready.status, "ready");
  assert.equal(ready.batch.length, 2);
});

test("C68 D5 A3: the batch refuses --out, a repeated package and keeps the single form exactly as it was", () => {
  const out = runPrepareDispatch(["goldfish", "--root", ROOT, "--package", "scratch/a.package.json", "--package", "scratch/b.package.json", "--out", "scratch/x.md"], {});
  assert.equal(out.status, "stopped");
  assert.equal(out.stop.code, "PREP-ARGUMENT");
  assert.match(out.stop.reason, /--out/u);
  const twice = runPrepareDispatch(["goldfish", "--root", ROOT, "--package", "scratch/a.package.json", "--package", "scratch/a.package.json"], {});
  assert.equal(twice.stop.code, "PREP-ARGUMENT");
  assert.match(twice.stop.reason, /twice|same/u);
  const parsed = parsePrepareDispatchArgv(["goldfish", "--root", ROOT, "--package", "scratch/a.package.json"]);
  assert.equal(parsed.options.packagePath, "scratch/a.package.json");
  const steps = stub({ "dispatch-briefing.mjs probe": ok(READY), "dispatch-briefing.mjs build": ok(BUILT) });
  const single = runPrepareDispatch(["goldfish", "--root", ROOT, "--package", "scratch/w1.json"], { ...withRunner("claude"), runCommand: steps.runCommand });
  assert.equal(single.batch, undefined, "one package keeps the single-package output");
  assert.equal(single.briefing, "scratch/w1.briefing.md");
});

test("C68 D5 A1: every verb prints its JSON skeleton with --print-template (no --root needed, nothing run), and every argument refusal names the flag", () => {
  for (const verb of ["goldfish", "critic", "critic-fill", "critic-pointer", "design-review", "reader-review"]) {
    const steps = stub({});
    const result = runPrepareDispatch([verb, "--print-template"], { runCommand: steps.runCommand });
    assert.equal(result.status, "ready", `${verb}: ${JSON.stringify(result)}`);
    assert.equal(result.verb, verb);
    assert.equal(result.template.schema, "pipeline.prepare-dispatch-template.v1");
    assert.ok(result.template.skeleton !== null && typeof result.template.skeleton === "object", `${verb}: a JSON skeleton`);
    assert.equal(steps.calls.length, 0, `${verb}: nothing is run`);
  }
  const goldfish = runPrepareDispatch(["goldfish", "--print-template"], {}).template.skeleton;
  for (const key of ["id", "item", "agentType", "modelId", "check", "title", "ac", "goal", "paths", "context", "targeted"]) assert.ok(key in goldfish, `the package skeleton names ${key}`);
  const goldfishNotes = runPrepareDispatch(["goldfish", "--print-template"], {}).template.notes.join("\n");
  assert.match(goldfishNotes, /module-slice-proposal\.mjs/u);
  assert.match(goldfishNotes, /goldfish-implementor/u);
  assert.match(goldfishNotes, /prepare-dispatch\.mjs wave/u);
  const critic = runPrepareDispatch(["critic", "--print-template"], {}).template.skeleton;
  for (const flag of ["--root", "--spec", "--base", "--candidate"]) assert.ok(flag in critic, `the critic skeleton names ${flag}`);
  for (const [verb, refusal] of [["goldfish", runPrepareDispatch(["goldfish"], {})], ["critic", runPrepareDispatch(["critic", "--root", ROOT, "--bogus", "x"], {})], ["critic-fill", runPrepareDispatch(["critic-fill", "--root"], {})]]) {
    assert.equal(refusal.status, "stopped", verb);
    assert.match(refusal.stop.repair, new RegExp(`${verb} --print-template`, "u"), `${verb}: the refusal names the flag`);
    assert.ok(bytes(refusal.stop.repair) < REPAIR_LIMIT, `${verb}: the repair stays bounded`);
  }
  assert.match(PREPARE_DISPATCH_HELP, /--print-template/u);
});

// --- C70 K (design T4, criterion AC-264): one Critic round command per runner, `critic-round prepare` and `critic-round close`. ---
const K_FOLDER = `scratch/critic-briefing/${PREV.slice(0, 12)}-${HEAD.slice(0, 12)}`;
const K_REQUEST = "scratch/session-critic-finalization-request.json";
const K_PLACEHOLDER = (path) => `<FILL ${path}: hint>`;
const kPreflight = (packetId = PACKET) => ({ ...deltaSplitPreflight(), split: undefined,
  admitRequest: { schema: "pipeline.session-critic-finalization-request.v2", taskId: "T-1", projectId: "p", sessionId: K_PLACEHOLDER("sessionId"), packetId, trigger: "T1",
    route: Object.fromEntries(["routeId", "runner", "adapter", "provider", "modelTier", "effortTier"].map((key) => [key, K_PLACEHOLDER(`route.${key}`)])),
    review: { base: PREV, candidate: HEAD, specPath: "specs/f/spec.md", guardrailPaths: [], evidencePaths: [], priorCriticEvidencePath: null },
    verdictPath: K_PLACEHOLDER("verdictPath"), event: K_PLACEHOLDER("event") },
  admitCommand: ["node", "${PIPELINE_PLUGIN_ROOT}/scripts/session-critic-finalizer.mjs", "admit"], nextStep: "write and admit" });
/** An in-memory file system under ROOT: the verb reads and writes only through these injected functions. */
function memoryFs() {
  const files = new Map();
  const key = (path) => String(path).replace(/\\/gu, "/");
  return { files, exists: (path) => files.has(key(path)), mkdir: () => {}, writeFile: (path, text) => files.set(key(path), String(text)), rename: (from, to) => { files.set(key(to), files.get(key(from))); files.delete(key(from)); },
    readFile: (path) => { if (!files.has(key(path))) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" }); return files.get(key(path)); },
    at: (relative) => files.get(key(join(ROOT, ...relative.split("/")))) };
}
const K_BASE_FLAGS = ["--root", ROOT, "--spec", "specs/f/spec.md", "--base", PREV, "--candidate", HEAD, "--evidence", "specs/f/evidence/suite-2.json"];
const K_ROUTE = ["--route-id", "session-critic", "--adapter", "session-functional-equivalent", "--provider", "anthropic"];
const K_CLAUDE = ["--model-id", "claude-sonnet-5-5", "--effort", "xhigh", "--session-label", "review", ...K_ROUTE];
const K_ENV = { claude: { CLAUDECODE: "1" }, codex: { CODEX_THREAD_ID: "Thread_1" }, antigravity: { AI_AGENT: "antigravity" } };
/** One `critic-round prepare` run over stubbed steps; `admit` answers the in-process admission and every call to it is recorded. */
function kPrepare(extra, { runner = "claude", memory = memoryFs(), packets = [PACKET], admit = () => ({ exitCode: 0, output: { status: "admitted" } }) } = {}) {
  const steps = stub({ "critic-dispatch-preflight.mjs": (count) => ok(kPreflight(packets[Math.min(count, packets.length) - 1])), "critic-correction-input-bindings.mjs derive": ok({ digestSha256: "9".repeat(64), path: BINDINGS_FILE }),
    "git rev-list": { status: 0, stdout: `${MID}\n${HEAD}\n`, stderr: "" }, "git rev-parse": { status: 0, stdout: `${HEAD}\n`, stderr: "" } });
  const admitted = [];
  const result = runPrepareDispatch(["critic-round", "prepare", ...K_BASE_FLAGS, ...extra], { exists: memory.exists, mkdir: memory.mkdir, writeFile: memory.writeFile, rename: memory.rename, readFile: memory.readFile,
    env: K_ENV[runner], runCommand: steps.runCommand, admitCli: (argv) => { admitted.push(argv); return admit(argv); } });
  return { result, memory, steps, admitted, request: () => JSON.parse(memory.at(K_REQUEST)), round: () => JSON.parse(memory.at(`${K_FOLDER}/round.json`)) };
}

test("C70-K critic-round prepare on Claude: one run prepares, fills the request and the briefing, admits in process, writes the round file and prints the pointer prompt per entry", () => {
  const { result, admitted, request, round, memory } = kPrepare(K_CLAUDE);
  assert.equal(result.status, "ready", JSON.stringify(result.stop ?? result));
  assert.equal(result.verb, "critic-round");
  assert.equal(result.admission, "admitted");
  assert.deepEqual(admitted, [["admit", "--root", ROOT, "--request", K_REQUEST]], "admitted once, in process, through the finalizer's own CLI");
  const filled = request();
  assert.match(filled.sessionId, /^review-[a-f0-9]{8}$/u);
  assert.deepEqual(filled.route, { routeId: "session-critic", runner: "claude", adapter: "session-functional-equivalent", provider: "anthropic", modelTier: "claude-sonnet-5-5", effortTier: "xhigh" });
  assert.equal(filled.verdictPath, `${K_FOLDER}/verdict.json`);
  assert.equal(filled.event, null);
  assert.equal(filled.packetId, PACKET);
  assert.deepEqual(round(), { schema: "pipeline.critic-round.v1", packetId: PACKET, requestPath: K_REQUEST, briefings: [`${K_FOLDER}/critic.briefing.md`], runner: "claude", createdAt: round().createdAt });
  const final = memory.at(`${K_FOLDER}/critic.final.md`);
  assert.ok(final.includes("claude-sonnet-5-5") && !final.includes("<FILL"), "the final briefing is filled");
  assert.deepEqual(result.next.spawn.map((entry) => Object.keys(entry).sort()), [["entryId", "model", "prompt", "subagent_type", "tool"]], "B5 (C72 W1-D): the spawn entry also carries model; paths and arguments only: no verdict, claim or expectation");
  assert.equal(result.next.spawn[0].tool, "Agent");
  assert.equal(result.next.spawn[0].subagent_type, "pipeline-core:critic");
  assert.match(result.next.spawn[0].prompt, /critic\.final\.md/u);
  assert.match(result.next.close, /critic-round close --root .* --folder 111111111111-333333333333/u);
});

test("C70-K critic-round prepare keeps its argument contract: the route and model flags are required per runner, a bad value stops before any step, and the verb needs prepare or close", () => {
  for (const [extra, runner, flag] of [[["--effort", "max", ...K_ROUTE], "claude", "--model-id"], [["--model-id", "m-1", ...K_ROUTE], "claude", "--effort"], [["--model-id", "m-1", "--effort", "max"], "claude", "--route-id"],
    [["--model-id", "m-1", "--effort", "max", "--adapter", "x-adapter", "--provider", "google"], "antigravity", "--route-id"], [["--model-id", "m-1", "--effort", "max"], "codex", "--agent-type"],
    [["--model-id", "m-1", "--effort", "max", "--agent-type", "root", ...K_ROUTE], "codex", "--agent-type"], [["--model-id", "m-1", "--effort", "max", ...K_ROUTE, "--session-label", "Bad Label"], "claude", "--session-label"]]) {
    const { result, steps } = kPrepare(extra, { runner });
    assert.equal(result.status, "stopped", `${flag}: ${JSON.stringify(result)}`);
    assert.equal(result.stop.code, "PREP-ARGUMENT");
    assert.ok(result.stop.reason.includes(flag), `${flag}: ${result.stop.reason}`);
    assert.deepEqual(steps.calls, [], `${flag}: nothing ran`);
  }
  assert.equal(kPrepare(K_CLAUDE, { runner: "claude" }).result.status, "ready");
  const unknown = runPrepareDispatch(["critic-round", "prepare", ...K_BASE_FLAGS, ...K_CLAUDE], { env: {}, runCommand: stub({}).runCommand });
  assert.equal(unknown.stop.code, "PREP-ARGUMENT", "a runner the environment does not name cannot be guessed");
  for (const argv of [["critic-round"], ["critic-round", "bogus", "--root", ROOT], ["critic-round", "--root", ROOT]]) assert.equal(runPrepareDispatch(argv, {}).stop.code, "PREP-ARGUMENT", argv.join(" "));
  assert.equal(parsePrepareDispatchArgv(["critic-round", "prepare", ...K_BASE_FLAGS, "--session-label", "x-1", "--agent-type", "critic"]).options.agentType, "critic");
});

test("C70-K critic-round prepare is idempotent: a re-run reuses the recorded packet id and session id, keeps the round's creation time and answers an already admitted packet without a failure", () => {
  const memory = memoryFs();
  const first = kPrepare(K_CLAUDE, { memory });
  assert.equal(first.result.status, "ready");
  const sessionId = first.request().sessionId, createdAt = first.round().createdAt;
  const other = "8".repeat(32);
  const again = kPrepare(K_CLAUDE, { memory, packets: [other], admit: () => ({ exitCode: 0, output: { status: "already-admitted", replay: true } }) });
  assert.equal(again.result.status, "ready", JSON.stringify(again.result.stop ?? null));
  assert.equal(again.result.packetId, PACKET, "no fresh packet on a re-run");
  assert.equal(again.request().packetId, PACKET);
  assert.equal(again.request().sessionId, sessionId);
  assert.equal(again.round().createdAt, createdAt);
  assert.equal(again.result.admission, "already-admitted");
  assert.equal(JSON.stringify(again.request()).includes(other), false, "the fresh id is nowhere in the request");
  // the range was admitted under the round's own packet before: that refusal is a state with a next step, any other refusal stays a failure
  const named = kPrepare(K_CLAUDE, { memory, admit: () => ({ exitCode: 2, output: { code: "SCF-RANGE-ALREADY-ADMITTED", detail: `SCF-RANGE-ALREADY-ADMITTED: packet ${PACKET} already reviewed this exact range; one full round per range` } }) });
  assert.equal(named.result.status, "ready");
  assert.equal(named.result.admission, "already-admitted");
  assert.match(named.result.next.close, /critic-round close/u);
  const refused = kPrepare(K_CLAUDE, { memory, admit: () => ({ exitCode: 2, output: { code: "SCF-REQUEST-PLACEHOLDER", detail: "SCF-REQUEST-PLACEHOLDER: unfilled placeholders: taskId" } }) });
  assert.equal(refused.result.status, "stopped");
  assert.deepEqual([refused.result.stop.step, refused.result.stop.code], ["admit", "SCF-REQUEST-PLACEHOLDER"]);
  assert.match(refused.result.stop.reason, /taskId/u);
  const other2 = kPrepare(K_CLAUDE, { memory, packets: [other], admit: () => ({ exitCode: 2, output: { code: "SCF-RANGE-ALREADY-ADMITTED", detail: `SCF-RANGE-ALREADY-ADMITTED: packet ${"a".repeat(32)} already reviewed this exact range` } }) });
  assert.equal(other2.result.status, "stopped", "another packet's admission of the range is a refusal, not this round's state");
});

test("C70-K critic-round prepare reuses the existing critic preparation unchanged: its commit-required stop passes through and the rerun names critic-round prepare with every flag", () => {
  const steps = stub({ "git log": { status: 0, stdout: "\n", stderr: "" }, "critic-diagnostic-evidence.mjs": ok({ path: "x" }), "register-feature-package.mjs": ok({ status: "registered", commitPaths: ["specs/f/manifest.json"] }),
    "commit-pipeline-owned.mjs": no({ status: "refused", code: "CPO-FOREIGN-CHANGES" }) });
  const result = runPrepareDispatch(["critic-round", "prepare", ...K_BASE_FLAGS, ...K_CLAUDE, "--label", "suite", "--", "node", "--test", "x.test.mjs"], { ...noFiles, env: K_ENV.claude, runCommand: steps.runCommand, admitCli: () => assert.fail("no admission before the evidence commit") });
  assert.equal(result.status, "commit-required");
  assert.equal(result.verb, "critic-round");
  assert.deepEqual(result.rerun.argv.slice(1, 3), ["critic-round", "prepare"]);
  for (const flag of ["--model-id", "--effort", "--session-label", "--route-id", "--adapter", "--provider"]) assert.ok(result.rerun.argv.includes(flag), `the rerun keeps ${flag}`);
  assert.deepEqual(result.rerun.argv.slice(-4), ["--", "node", "--test", "x.test.mjs"]);
  // C75-B R-1: the confirmation of a new full round is one of the flags the identical rerun keeps (it was unreachable on a plain round before).
  const confirmed = runPrepareDispatch(["critic-round", "prepare", ...K_BASE_FLAGS, ...K_CLAUDE, "--confirm-full-round", "--label", "suite", "--", "node", "--test", "x.test.mjs"], { ...noFiles, env: K_ENV.claude, runCommand: steps.runCommand, admitCli: () => assert.fail("no admission before the evidence commit") });
  assert.ok(confirmed.rerun.argv.includes("--confirm-full-round"), "the rerun keeps --confirm-full-round");
});

test("C70-K critic-round prepare on Codex: the route defaults come from the existing helper, the agent type is explicit and no message is printed", () => {
  const { result, request, admitted } = kPrepare(["--model-id", "gpt-5.5", "--effort", "xhigh", "--agent-type", "critic"], { runner: "codex" });
  assert.equal(result.status, "ready", JSON.stringify(result.stop ?? null));
  assert.equal(admitted.length, 1);
  assert.deepEqual(request().route, { routeId: "session-critic", runner: "codex", adapter: "session-functional-equivalent", provider: "openai", modelTier: "gpt-5.5", effortTier: "xhigh" });
  assert.equal(request().sessionId, "thread_1", "the Codex session id of the environment, as the helper sanitises it");
  assert.equal(request().verdictPath, `${K_FOLDER}/verdict.json`);
  assert.deepEqual(result.next.spawn.map((entry) => Object.keys(entry).sort()), [["agent_type", "briefing", "entryId", "fork_turns", "placeholders", "tool"]]);
  assert.deepEqual([result.next.spawn[0].tool, result.next.spawn[0].agent_type, result.next.spawn[0].fork_turns], ["spawn_agent", "critic", "none"]);
  assert.deepEqual(result.next.spawn[0].placeholders, [], "C70-M: the three slots the Codex draft held are filled, none stays named");
});

const M_CODEX = ["--model-id", "gpt-5.5", "--effort", "xhigh", "--agent-type", "critic"];
const M_ASSURANCE = "functional-equivalent-read-only; OS isolation not asserted";

test("C70-M critic-round prepare on Codex fills MODEL_ID, EFFORT and T1_ASSURANCE: the final briefing has no unfilled slot, the spawn instruction names that file and no slot, and the draft stays as it was", () => {
  const { result, memory, admitted } = kPrepare(M_CODEX, { runner: "codex" });
  assert.equal(result.status, "ready", JSON.stringify(result.stop ?? null));
  assert.equal(admitted.length, 1);
  const draft = memory.at(`${K_FOLDER}/critic.briefing.md`), final = memory.at(`${K_FOLDER}/critic.final.md`);
  assert.match(draft, /<FILL T1_ASSURANCE: /u, "the draft the admit step lists is untouched");
  assert.doesNotMatch(final, /<FILL/u, "no unfilled slot in the written briefing");
  assert.ok(final.includes(`T1 isolation/assurance: ${M_ASSURANCE}`), "the assurance is the one the route defaults prove, never a stronger word");
  assert.ok(final.includes("gpt-5.5"), "the model id flag is in the briefing");
  const mismatch = kPrepare(["--model-id", "gpt-5.5", "--effort", "high", "--agent-type", "critic"], { runner: "codex" });
  assert.deepEqual([mismatch.result.stop.step, mismatch.result.stop.code], ["fill", "CBB-FILL-EFFORT-MISMATCH"], "the effort must match the briefing's own MP-07 rationale, as on Claude");
  assert.deepEqual(mismatch.admitted, []);
  const [entry] = result.next.spawn;
  assert.deepEqual(Object.keys(entry).sort(), ["agent_type", "briefing", "entryId", "fork_turns", "placeholders", "tool"]);
  assert.equal(entry.briefing, `${K_FOLDER}/critic.final.md`, "the instruction names the filled file");
  assert.deepEqual(entry.placeholders, []);
  assert.equal(JSON.stringify(result.next).includes("T1_ASSURANCE"), false, "no slot is named anywhere in the instruction");
  assert.deepEqual(kPrepare(M_CODEX, { runner: "codex", memory }).result.next.spawn, result.next.spawn, "a re-run prints the same instruction");
});

test("C70-M critic-round prepare on Codex refuses with a typed code, before any file or admission, when no assurance source exists for the route's adapter", () => {
  const { result, memory, admitted, steps } = kPrepare([...M_CODEX, "--adapter", "unknown-adapter"], { runner: "codex" });
  assert.equal(result.status, "stopped");
  assert.deepEqual([result.stop.step, result.stop.code], ["briefing", "PREP-ROUND-NO-T1-ASSURANCE"]);
  assert.match(result.stop.reason, /unknown-adapter/u);
  assert.deepEqual(admitted, [], "nothing admitted");
  assert.equal(memory.at(`${K_FOLDER}/critic.final.md`), undefined, "no briefing written");
  assert.equal(memory.at(`${K_FOLDER}/round.json`), undefined, "no round recorded");
  assert.ok(steps.calls.length > 0, "the refusal came after the preparation, which is unchanged");
});

test("C70-K critic-round prepare on Antigravity: the model row of the native request is filled, the request file is written for the prepare step and printed as the spawn instruction", () => {
  const { result, request, memory } = kPrepare(["--model-id", "gemini-4-argon", "--effort", "high", "--route-id", "session-critic", "--adapter", "session-functional-equivalent", "--provider", "google"], { runner: "antigravity" });
  assert.equal(result.status, "ready", JSON.stringify(result.stop ?? null));
  assert.equal(request().route.runner, "antigravity");
  const [entry] = result.next.spawn;
  assert.deepEqual(Object.keys(entry).sort(), ["entryId", "prepareCommand", "requestPath", "tool"]);
  assert.equal(entry.tool, "invoke_subagent");
  assert.equal(entry.requestPath, `${K_FOLDER}/critic.agy-request.json`);
  const written = JSON.parse(memory.at(entry.requestPath));
  assert.match(written.Prompt, /^model: gemini-4-argon$/mu);
  assert.equal(written.packets[0].prompt, written.Prompt);
  assert.deepEqual(entry.prepareCommand.slice(2), ["prepare", "--root", ROOT, "--request", entry.requestPath]);
  assert.match(entry.prepareCommand[1], /antigravity-native-dispatch-prepare\.mjs$/u);
});

/** A real temporary Git repository holding one round, so close runs the real collect over the real Git directory. */
function kClose({ runner = "codex", verdict = { findings: [], deliberately_not_flagged: ["x"], trajectory_verdict: "consistent", trajectory_evidence: "e", briefing_violations: [], pass: true } } = {}) {
  const root = mkdtempSync(join(tmpdir(), "critic-round-close-"));
  assert.equal(spawnSync("git", ["init", "-q"], { cwd: root }).status, 0);
  mkdirSync(join(root, "scratch", "critic-briefing", "f1"), { recursive: true });
  const round = { schema: "pipeline.critic-round.v1", packetId: PACKET, requestPath: K_REQUEST, briefings: ["scratch/critic-briefing/f1/critic.briefing.md"], runner, createdAt: "2026-11-28T00:00:00.000Z" };
  writeFileSync(join(root, "scratch", "critic-briefing", "f1", "round.json"), `${JSON.stringify(round)}\n`);
  writeFileSync(join(root, K_REQUEST), `${JSON.stringify({ packetId: PACKET, verdictPath: "scratch/critic-briefing/f1/verdict.json" })}\n`);
  writeFileSync(join(root, "scratch", "message.txt"),`done\n\`\`\`json\n${JSON.stringify(verdict)}\n\`\`\`\n`);
  const finalized = [];
  const run = (extra, over = {}) => runPrepareDispatch(["critic-round", "close", "--root", root, "--folder", "f1", ...extra], { finalizeCli: (argv) => { finalized.push(argv); return { exitCode: 0, output: { status: "completed", packetId: PACKET, paths: [], lineage: { status: "written", commitPaths: ["specs/f/manifest.json", "specs/f/evidence/critic-lineage.json"], commitMessageHint: "chore: lineage" } } }; }, recordedOutcome: () => null, ...over });
  return { root, run, finalized, verdictFile: () => readFileSync(join(root, "scratch", "critic-briefing", "f1", "verdict.json"), "utf8"), cleanup: () => rmSync(root, { recursive: true, force: true }), verdict };
}

test("C70-K critic-round close on the no-record Codex route: collects the saved message, writes the verdict file, finalizes through the finalizer CLI with the explicit opt-in and prints the lineage paths without committing", () => {
  const k = kClose();
  try {
    const result = k.run(["--message-file", "scratch/message.txt", "--allow-caller-authored-fallback", "--stage"]);
    assert.equal(result.status, "ready", JSON.stringify(result.stop ?? null));
    assert.deepEqual(k.finalized, [["finalize", "--root", k.root, "--request", K_REQUEST, "--allow-caller-authored-fallback", "--stage"]], "the opt-in is the sixth token and --stage the last");
    assert.deepEqual(JSON.parse(k.verdictFile()), k.verdict);
    assert.deepEqual([result.origin, result.callerAuthored], ["message-file", true]);
    assert.deepEqual(result.commitPaths, ["specs/f/manifest.json", "specs/f/evidence/critic-lineage.json"]);
    assert.match(result.next.commit, /never committed by this verb/u);
    assert.match(result.passAction ?? "", /PASS \(0 findings\): commit commitPaths and proceed directly to finish-feature\.mjs --one-shot/u);
    // C111-AGY-P0-2: PASS with minor findings explicitly warns against follow-up fix slices or extra Critic rounds
    const kMinor = kClose({ verdict: { ...k.verdict, findings: [{ severity: "minor", gap: "cosmetic", risk: "low", evidence: "a.mjs:1", spec_ref: "AC-1" }], pass: true } });
    try {
      const rMinor = kMinor.run(["--message-file", "scratch/message.txt", "--allow-caller-authored-fallback"]);
      assert.equal(rMinor.status, "ready");
      assert.match(rMinor.passAction ?? "", /1 minor\(s\).*do NOT open follow-up fix slices or extra Critic rounds/u);
    } finally { kMinor.cleanup(); }
    // the opt-in and the staging are explicit: without them neither token reaches the finalizer
    k.finalized.length = 0;
    k.run(["--message-file", "scratch/message.txt"]);
    assert.deepEqual(k.finalized, [["finalize", "--root", k.root, "--request", K_REQUEST]]);
  } finally { k.cleanup(); }
});

test("C70-K critic-round close stops with the collect refusal's own code before anything is written or finalized, and only a no-record Codex round takes a message file", () => {
  const k = kClose();
  try {
    const noRecord = k.run([]);
    assert.deepEqual([noRecord.status, noRecord.stop.step, noRecord.stop.code], ["stopped", "collect", "CRR-NO-RECORD"]);
    writeFileSync(join(k.root, "scratch", "empty.txt"), "no verdict here\n");
    assert.equal(k.run(["--message-file", "scratch/empty.txt"]).stop.code, "CRR-MESSAGE-NO-VERDICT");
    assert.deepEqual(k.finalized, [], "no finalize after a refused collect");
    assert.throws(() => k.verdictFile(), /ENOENT/u, "no verdict file after a refused collect");
    const noRound = runPrepareDispatch(["critic-round", "close", "--root", k.root, "--folder", "zz"], {});
    assert.deepEqual([noRound.status, noRound.stop.code], ["stopped", "PREP-ROUND-MISSING"]);
    assert.equal(runPrepareDispatch(["critic-round", "close", "--root", k.root], {}).stop.code, "PREP-ARGUMENT", "--folder is required");
  } finally { k.cleanup(); }
  const claude = kClose({ runner: "claude" });
  try {
    const refused = claude.run(["--message-file", "scratch/message.txt"]);
    assert.deepEqual([refused.status, refused.stop.code], ["stopped", "PREP-ARGUMENT"]);
    assert.match(refused.stop.reason, /Codex/u);
  } finally { claude.cleanup(); }
});

test("C70-K critic-round close answers a finished round with its recorded outcome at exit 0 and keeps the finalizer's refusal as it is", () => {
  const k = kClose();
  try {
    const done = k.run(["--message-file", "scratch/message.txt"], { recordedOutcome: () => ({ status: "recorded", lineagePath: "specs/f/evidence/critic-lineage.json", manifestPath: "specs/f/manifest.json" }) });
    assert.equal(done.status, "ready");
    assert.equal(done.finalized, true);
    assert.deepEqual(done.commitPaths, ["specs/f/manifest.json", "specs/f/evidence/critic-lineage.json"]);
    assert.deepEqual(k.finalized, [], "a finished round is not finalized again");
    const lineageOpen = k.run([], { recordedOutcome: () => ({ status: "consumed-unregistered" }) });
    assert.equal(lineageOpen.stop.code, "PREP-ROUND-LINEAGE-OPEN");
    const refused = k.run(["--message-file", "scratch/message.txt"], { finalizeCli: () => ({ exitCode: 2, output: { status: "rejected", code: "SCF-ORIGIN-GATE", detail: "SCF-ORIGIN-GATE: caller-authored fallback needs the opt-in" } }) });
    assert.deepEqual([refused.status, refused.stop.step, refused.stop.code], ["stopped", "finalize", "SCF-ORIGIN-GATE"]);
    assert.match(refused.stop.reason, /opt-in/u);
  } finally { k.cleanup(); }
});

test("C70-K the verbs are in the help and the argument parser: usage lines for prepare and close, and a skeleton per verb", () => {
  for (const usage of ["critic-round prepare --root", "critic-round close --root"]) assert.ok(PREPARE_DISPATCH_HELP.includes(`prepare-dispatch.mjs ${usage}`), usage);
  const prepare = runPrepareDispatch(["critic-round", "prepare", "--print-template"], {}).template.skeleton;
  for (const flag of ["--root", "--spec", "--base", "--candidate", "--model-id", "--effort", "--session-label", "--agent-type", "--route-id", "--adapter", "--provider"]) assert.ok(flag in prepare, `the prepare skeleton names ${flag}`);
  const close = runPrepareDispatch(["critic-round", "close", "--print-template"], {}).template.skeleton;
  for (const flag of ["--root", "--folder", "--message-file"]) assert.ok(flag in close, `the close skeleton names ${flag}`);
  const repair = runPrepareDispatch(["critic-round", "close", "--root"], {}).stop.repair;
  assert.match(repair, /critic-round close --root/u);
  assert.ok(bytes(repair) < REPAIR_LIMIT);
});

// --- C72 W3-K3 (AC-264 closest accepted criterion; intake row B21/CGB-CONFLICT): `critic-round close --release` is a flag of the close verb and reaches closeCriticRound's typed release. ---

test("C72 W3-K3: critic-round close takes --release (the typed release of a stuck packet), no other verb does, and the help names it", () => {
  const parsed = parsePrepareDispatchArgv(["critic-round", "close", "--root", ROOT, "--folder", "f1", "--release"]);
  assert.equal(parsed.error, undefined, "--release is a known flag of the close verb");
  assert.equal(parsed.options.release, true);
  assert.equal(parsePrepareDispatchArgv(["critic-round", "close", "--root", ROOT, "--folder", "f1"]).options.release, undefined, "never on by default");
  assert.ok(parsePrepareDispatchArgv(["critic-round", "prepare", "--root", ROOT, "--release"]).error, "prepare takes no --release");
  assert.ok(parsePrepareDispatchArgv(["goldfish", "--root", ROOT, "--release"]).error, "goldfish takes no --release");
  assert.match(PREPARE_DISPATCH_HELP, /critic-round close --root <root> --folder <folder>[^\n]*\[--release\]/u);
  const k = kClose({ runner: "claude" });
  try {
    const released = k.run(["--release"]);
    assert.equal(released.stop?.code === "PREP-ARGUMENT", false, "the flag is parsed, not refused as an argument");
    assert.equal(released.stop?.step, "release", "the close reached the release step (this fixture holds no packet, so the release itself refuses)");
    assert.deepEqual(k.finalized, [], "a release never finalizes");
  } finally { k.cleanup(); }
});

// --- C72 W1-B (AC-264 closest accepted criterion; intake rows B5, C43): the preparation refusals name the valid values, the printed rerun carries the resolved task id, every printed Agent call carries its model. ---

test("C72 W1-B: a PREP-ARGUMENT refusal names the valid values of each flag it names (route, adapter, provider, effort, model), not only the flag names", () => {
  const route = kPrepare(["--model-id", "m-1", "--effort", "max"], { runner: "claude" }).result;
  assert.equal(route.stop.code, "PREP-ARGUMENT");
  for (const value of ["--route-id: session-critic", "--adapter: session-functional-equivalent", "--provider: anthropic"]) assert.ok(route.stop.reason.includes(value), `${value} in ${route.stop.reason}`);
  const model = kPrepare(["--effort", "max", ...K_ROUTE], { runner: "claude" }).result;
  assert.match(model.stop.reason, /--model-id: .*never inherit/u);
  const codex = kPrepare(["--model-id", "m-1", "--effort", "max"], { runner: "codex" }).result;
  assert.match(codex.stop.reason, /--agent-type: critic, critic-high-risk or default/u);
  const plain = runPrepareDispatch(["critic", "--root", ROOT], {});
  assert.match(plain.stop.reason, /--candidate: the full commit id/u);
  assert.match(runPrepareDispatch(["goldfish"], {}).stop.reason, /--package: .*--print-template/u);
});

test("C72 W1-B: the ready Critic preparation prints a rerun that carries the resolved task id, and none while the task id is still a placeholder", () => {
  const files = { mkdir: () => {}, writeFile: () => {}, exists: (path) => !String(path).endsWith("finalization-request.json"), readFile: () => SAME_CANDIDATE };
  const commit = { status: 0, stdout: `${"d".repeat(40)}\n`, stderr: "" };
  const resolved = prepareCriticDispatch(CRITIC, { ...files, runCommand: stub({ "git log": commit, "critic-dispatch-preflight.mjs": ok(PACKET_READY), "git rev-list": REV_LIST }).runCommand });
  assert.equal(resolved.status, "ready");
  const argv = resolved.next.rerun.argv;
  assert.equal(argv[argv.indexOf("--task-id") + 1], "T1", "running the printed command clears the placeholder");
  assert.equal(argv[1], "critic");
  const open = { ...PACKET_READY, admitRequest: { ...PACKET_READY.admitRequest, taskId: "<FILL taskId: the dispatch record task id>" } };
  const unresolved = prepareCriticDispatch(CRITIC, { ...files, runCommand: stub({ "git log": commit, "critic-dispatch-preflight.mjs": ok(open), "git rev-list": REV_LIST }).runCommand });
  assert.equal(unresolved.next.rerun, undefined, "no id is guessed");
});

test("C72 W1-B: every Agent call the preparation prints for a Claude Critic carries the model the dispatch check compares (DISPATCH-MODEL-MISSING)", () => {
  const { result, written } = fillRun(draftFor());
  assert.equal(result.next.model, "opus", "critic-fill: the family alias of the MODEL_ID it filled");
  const again = prepareFill.prepareCriticPointer({ root: ROOT, briefing: result.path }, { readFile: () => written[0][1] });
  assert.equal(again.next.model, "opus", "critic-pointer: the family alias of the model the filled briefing names");
});

// --- C72 W5-A (C57 rest; AC-264 closest accepted criterion): one concept, one name. prepare-dispatch prints `--feature`, the approval scripts print `--feature-id`; each script keeps its printed name and reads the other
// script's spelling as its own with one pointer line on stderr, so no printed command changes and a guessed spelling does not cost a refusal. ---
function stderrOf(run) {
  const lines = [], old = console.error;
  console.error = (...args) => lines.push(args.map(String).join(" "));
  try { return { result: run(), lines }; } finally { console.error = old; }
}
test("C72 W5-A: --feature-id is read as --feature by design-review and reader-review with one pointer line, and --feature stays silent", () => {
  for (const verb of ["design-review", "reader-review"]) {
    const named = stderrOf(() => parsePrepareDispatchArgv([verb, "--root", ROOT, "--feature", "feat-x"]));
    assert.equal(named.result.options.featureId, "feat-x", verb);
    assert.deepEqual(named.lines, [], `${verb}: the printed name is silent`);
    const guessed = stderrOf(() => parsePrepareDispatchArgv([verb, "--root", ROOT, "--feature-id", "feat-x"]));
    assert.deepEqual(guessed.result.options, named.result.options, `${verb}: the same options either way`);
    assert.equal(guessed.lines.length, 1, `${verb}: one pointer line`);
    assert.match(guessed.lines[0], /^--feature-id is read as --feature \(the name this script prints\); use --feature next time\.$/u);
    assert.match(stderrOf(() => parsePrepareDispatchArgv([verb, "--root", ROOT, "--feature", "a", "--feature-id", "b"])).result.error, /twice/u, `${verb}: both spellings are one flag given twice`);
  }
  assert.match(parsePrepareDispatchArgv(["critic", "--root", ROOT, "--feature-id", "x"]).error, /unknown flag --feature-id/u, "no other verb takes it");
  assert.match(parsePrepareDispatchArgv(["goldfish", "--root", ROOT, "--feature-id", "x"]).error, /unknown flag --feature-id/u);
});

// --- C73 S4a (AC-264 closest accepted criterion; greenfield 2026-11-30, 070_15 on three runners): dispatch preparation names every gap at once and the exact spawn. ---

test("C73 S4a: an unknown flag names every flag the verb accepts, whether or not it came with a value", () => {
  const cases = [
    [["goldfish"], ["--root", "--package", "--out", "--no-goldfish-running", "--print-template"]],
    [["critic"], ["--root", "--spec", "--base", "--candidate", "--guardrail", "--evidence", "--label", "--print-template"]],
    [["critic-fill"], ["--root", "--briefing", "--fill"]],
    [["design-review"], ["--feature", "--prd", "--spec", "--companion", "--out"]],
    [["critic-round", "close"], ["--folder", "--message-file", "--release", "--stage", "--allow-caller-authored-fallback"]],
  ];
  for (const [verb, accepted] of cases) {
    for (const tail of [["--runner", "claude"], ["--runner"]]) {
      const where = `${verb.join(" ")} ${tail.join(" ")}`;
      const error = parsePrepareDispatchArgv([...verb, "--root", ROOT, ...tail]).error;
      assert.match(error, /^unknown flag --runner; accepted flags: /u, where);
      for (const flag of accepted) assert.ok(error.includes(flag), `${where}: names ${flag} in ${error}`);
      const refused = runPrepareDispatch([...verb, "--root", ROOT, ...tail], {});
      assert.equal(refused.stop.code, "PREP-ARGUMENT", where);
      assert.ok(refused.stop.reason.includes(accepted[1]), `${where}: the answer carries the list`);
    }
  }
  assert.match(parsePrepareDispatchArgv(["goldfish", "--root", ROOT, "--package", "p.json", "--runner", "claude"]).error, /unknown flag --runner/u, "a known flag before it changes nothing");
});

test("C73 S4a: a probe with several findings stops once with all of them, ordered, each with its own repair; one finding keeps the old shape", () => {
  const last = `${"y".repeat(1800)} END-OF-LAST-REPAIR`;
  const findings = [{ code: "A", message: "first", repair: "fix a" }, { code: "B", message: "second", repair: "fix b" }, { code: "C", message: "third", repair: last }];
  const steps = stub({ "dispatch-briefing.mjs probe": no({ ready: false, findings, warnings: [] }) });
  const result = prepareGoldfishDispatch(input, { ...withRunner("claude"), runCommand: steps.runCommand });
  assert.equal(result.stop.code, "A", "the first finding's code stays the stop code (lock handling and callers key on it)");
  assert.equal(result.stop.repair, "fix a");
  assert.equal(result.stop.findingCount, 3);
  assert.deepEqual(result.stop.repairSteps.slice(0, 2), ["(1) A: fix a", "(2) B: fix b"]);
  assert.ok(result.stop.repairSteps[2].startsWith("(3) C: ") && result.stop.repairSteps[2].endsWith("END-OF-LAST-REPAIR"), "the last repair is whole, not cut");
  assert.deepEqual(result.findings, findings);
  const single = prepareGoldfishDispatch(input, { ...withRunner("claude"), runCommand: stub({ "dispatch-briefing.mjs probe": no({ ready: false, findings: [findings[0]], warnings: [] }) }).runCommand });
  assert.equal(Object.hasOwn(single.stop, "findingCount"), false);
  assert.equal(Object.hasOwn(single.stop, "repairSteps"), false);
});

const NOT_RUNNABLE_TEXT = "module api is in wave 1 and waits for slice-core, slice-ui, which have no accepted result yet; repair: deliver and integrate slice-core, slice-ui first";
const NOT_RUNNABLE = { code: "DBG-MODULE-NOT-RUNNABLE", check: "module-scope", message: NOT_RUNNABLE_TEXT, repair: "repair: deliver and integrate slice-core, slice-ui first" };
const BLOCKED = no({ ready: false, findings: [NOT_RUNNABLE], warnings: [] });
const trailers = (...ids) => ({ status: 0, stdout: `${ids.map((id) => `${id} (goldfish)`).join("\n")}\n`, stderr: "" });

test("C73 S4a: DBG-MODULE-NOT-RUNNABLE for slices that carry integrated host commits names the one repair, with the root; slices without such commits keep the plain refusal", () => {
  const evidence = stub({ "dispatch-briefing.mjs probe": BLOCKED, "git log": trailers("slice-core", "slice-ui-r2", "unrelated") });
  const result = prepareGoldfishDispatch(input, { ...withRunner("claude"), runCommand: evidence.runCommand });
  assert.equal(result.status, "stopped");
  assert.equal(result.stop.code, "DBG-MODULE-NOT-RUNNABLE");
  assert.equal(result.stop.cause, "accepted-result-unreadable");
  assert.match(result.stop.repair, /routine-repair\.mjs run heal --root \S+ --reason "[^"]+"/u);
  assert.ok(result.stop.repair.includes(ROOT), "the exact root, not a placeholder");
  assert.match(result.stop.repair, /--no-goldfish-running only when no Goldfish runs/u);
  assert.match(result.stop.repair, /plugin update/u);
  assert.match(result.stop.repair, /probably unreadable[^;]*rather than undelivered; if they were delivered, the repair is/u, "hedged: a trailer in the history is not the queue's full evidence");
  assert.equal(result.findings[0].repair, result.stop.repair, "the finding list says the same");
  assert.equal(evidence.keys().includes("routine-repair.mjs run"), false, "without --no-goldfish-running nothing is healed by this command");
  const partial = stub({ "dispatch-briefing.mjs probe": BLOCKED, "git log": trailers("slice-core") });
  const plain = prepareGoldfishDispatch(input, { ...withRunner("claude"), runCommand: partial.runCommand });
  assert.deepEqual(plain.stop, { step: "probe", code: NOT_RUNNABLE.code, reason: NOT_RUNNABLE.message, repair: NOT_RUNNABLE.repair }, "one waited-for slice without a commit: the slice really is not delivered");
  const none = stub({ "dispatch-briefing.mjs probe": BLOCKED, "git log": { status: 0, stdout: "", stderr: "" } });
  assert.equal(prepareGoldfishDispatch(input, { ...withRunner("claude"), runCommand: none.runCommand }).stop.repair, NOT_RUNNABLE.repair);
  const fault = stub({ "dispatch-briefing.mjs probe": BLOCKED, "git log": { status: 128, stdout: "", stderr: "fatal" } });
  assert.equal(prepareGoldfishDispatch(input, { ...withRunner("claude"), runCommand: fault.runCommand }).stop.repair, NOT_RUNNABLE.repair, "a git fault proves nothing, so the refusal stays plain");
});

test("C73 S4a: with --no-goldfish-running the unreadable accepted results are healed once, the probe runs again, and a still blocked module stops naming that the heal ran", () => {
  const healed = stub({ "dispatch-briefing.mjs probe": (count) => (count === 1 ? BLOCKED : ok(READY)), "git log": trailers("slice-core", "slice-ui"), "routine-repair.mjs run": ok({ status: "ok" }), "dispatch-briefing.mjs build": ok(BUILT) });
  const ready = prepareGoldfishDispatch({ ...input, noGoldfishRunning: true }, { ...withRunner("claude"), runCommand: healed.runCommand });
  assert.equal(ready.status, "ready");
  assert.deepEqual(healed.keys(), ["dispatch-briefing.mjs probe", "git log", "routine-repair.mjs run", "dispatch-briefing.mjs probe", "dispatch-briefing.mjs build"]);
  const heal = healed.calls.find((call) => call.key === "routine-repair.mjs run").argv;
  assert.deepEqual(heal.slice(1, 4), ["run", "heal", "--root"]);
  assert.ok(heal.includes("--reason") && !heal.includes("--no-goldfish-running"), "the heal is the registry's own and nothing else is passed");
  const still = stub({ "dispatch-briefing.mjs probe": BLOCKED, "git log": trailers("slice-core", "slice-ui"), "routine-repair.mjs run": ok({ status: "ok" }) });
  const stuck = prepareGoldfishDispatch({ ...input, noGoldfishRunning: true }, { ...withRunner("claude"), runCommand: still.runCommand });
  assert.equal(stuck.status, "stopped");
  assert.equal(stuck.stop.cause, "accepted-result-unreadable");
  assert.equal(stuck.stop.healRan, true);
  assert.match(stuck.stop.repair, /released nothing/u, "says the heal ran and did not help");
  assert.ok(stuck.stop.repair.startsWith(NOT_RUNNABLE.repair), "the plain repair stands");
  assert.doesNotMatch(stuck.stop.repair, /run heal --root/u, "the heal is not prescribed again after it ran");
  assert.match(stuck.stop.repair, /does not check the slice's base commit or write scope/u, "the trailer read is not oversold");
  assert.deepEqual(still.keys(), ["dispatch-briefing.mjs probe", "git log", "routine-repair.mjs run", "dispatch-briefing.mjs probe"], "one heal, one more probe, never a loop");
  const failed = stub({ "dispatch-briefing.mjs probe": BLOCKED, "git log": trailers("slice-core", "slice-ui"), "routine-repair.mjs run": no({ code: "RR-X", reason: "heal refused" }) });
  const refused = prepareGoldfishDispatch({ ...input, noGoldfishRunning: true }, { ...withRunner("claude"), runCommand: failed.runCommand });
  assert.equal(refused.stop.step, "heal");
  assert.equal(refused.stop.code, "RR-X");
});

test("C73 S4a: the Codex preparation's copyable spawn call (agent type, model, reasoning effort) reaches the ready answer", () => {
  const spawnCall = "spawn_agent(agent_type=\"worker\", model=\"gpt-5.9\", reasoning_effort=\"high\", fork_turns=\"none\", message=<the briefing>)";
  const steps = stub({ "dispatch-briefing.mjs probe": ok(READY), "dispatch-briefing.mjs build": ok({ ...BUILT, dispatchCall: { tool: "spawn_agent" } }),
    "codex-native-dispatch-prepare.mjs prepare": ok({ status: "prepared", spawn_agent: { agent_type: "worker", message: "text", fork_turns: "none" }, spawnCall, next: "call it" }) });
  const result = prepareGoldfishDispatch(input, { ...withRunner("codex"), runCommand: steps.runCommand });
  assert.equal(result.next.spawnCall, spawnCall);
  assert.equal(result.next.agent_type, "worker", "the existing fields are unchanged");
});

// --- C73 G5 (AC-264 closest accepted criterion; greenfield 2026-11-30, 070_15 on Antigravity, rows AG6c AG5 AG7b B17 B21): the preparation knows its runner, prepares a wave in one call and wires the Critic round flags. ---
const G5_BUILT = { ...BUILT, warnings: [{ code: "W" }, { code: "DBG-BUDGET-UNENFORCED", message: "no counter" }, { code: "DBG-EFFORT-ROUTE-DIFFERS", message: "effort differs" }] };
const G5_READY = () => stub({ "dispatch-briefing.mjs probe": ok(READY), "dispatch-briefing.mjs build": ok(G5_BUILT) });
const packageFile = (fields) => ({ readFile: () => JSON.stringify(fields) });

test("C73 G5 AG6c: the runner the answer names is the one the briefing is bound to: the package field, then the Antigravity model alias; a package that names none on a Codex or Antigravity host stops before any step", () => {
  const alias = prepareGoldfishDispatch(input, { ...packageFile({ modelId: "flash" }), env: { CLAUDECODE: "1" }, runCommand: G5_READY().runCommand });
  assert.equal(alias.runner, "antigravity", "build infers antigravity from the model alias, so the answer must too");
  assert.equal(alias.next.tool, "invoke_subagent");
  assert.equal(prepareGoldfishDispatch(input, { ...packageFile({ runner: "antigravity", modelId: "m" }), env: { CLAUDECODE: "1" }, runCommand: G5_READY().runCommand }).runner, "antigravity", "an explicit package runner wins over the host");
  for (const [host, env] of [["codex", { CODEX_THREAD_ID: "t1" }], ["antigravity", { AI_AGENT: "antigravity" }]]) {
    const steps = stub({});
    const refused = prepareGoldfishDispatch(input, { ...packageFile({ modelId: "gemini-4-hydrogen" }), env, runCommand: steps.runCommand });
    assert.equal(refused.status, "stopped", host);
    assert.equal(refused.stop.code, "PREP-RUNNER-NOT-IN-PACKAGE", host);
    assert.ok(refused.stop.reason.includes(host) && refused.stop.repair.includes(`"runner": "${host}"`), `${host}: names the host and the one repair: ${JSON.stringify(refused.stop)}`);
    assert.deepEqual(steps.calls, [], `${host}: no probe, no build for a briefing bound to the wrong runner`);
  }
  const onClaude = prepareGoldfishDispatch(input, { ...packageFile({ modelId: "claude-sonnet-5-5" }), env: { CLAUDECODE: "1" }, runCommand: G5_READY().runCommand });
  assert.equal(onClaude.status, "ready");
  assert.equal(onClaude.runner, "claude");
  assert.equal(onClaude.warnings.some((entry) => entry.code === "PREP-RUNNER-DEFAULTED"), false, "a Claude host resolved the runner: nothing was defaulted");
  const unknownHost = prepareGoldfishDispatch(input, { ...packageFile({ modelId: "claude-sonnet-5-5" }), env: {}, runCommand: G5_READY().runCommand });
  assert.equal(unknownHost.runner, "claude");
  assert.ok(unknownHost.warnings.some((entry) => entry.code === "PREP-RUNNER-DEFAULTED" && /runner/u.test(entry.message)), "an unresolved runner is never defaulted to claude silently");
});

test("C73 G5 AG6c: the unknown --runner refusal of the Goldfish verb says where the runner comes from", () => {
  const error = parsePrepareDispatchArgv(["goldfish", "--root", ROOT, "--package", "p.json", "--runner", "antigravity"]).error;
  assert.match(error, /^unknown flag --runner; accepted flags: /u, "the S4a refusal keeps its shape");
  assert.match(error, /the runner is the "runner" field of the package/u);
});

test("C73 G5 AG6c: a warning of the build that every slice of a wave repeats (budget unenforced, effort differs from the route) is shown once per call and the repeats are named", () => {
  const batch = runPrepareDispatch(["goldfish", "--root", ROOT, "--package", "scratch/a.package.json", "--package", "scratch/b.package.json", "--package", "scratch/c.package.json"], { ...packageFile({ runner: "claude" }), runCommand: G5_READY().runCommand });
  assert.equal(batch.status, "ready");
  assert.deepEqual(batch.batch[0].warnings.map((entry) => entry.code), ["W", "DBG-BUDGET-UNENFORCED", "DBG-EFFORT-ROUTE-DIFFERS"], "the first slice shows all of them");
  for (const entry of batch.batch.slice(1)) {
    assert.deepEqual(entry.warnings, [{ code: "W" }], "the other warnings of the slice stay");
    assert.deepEqual(entry.warningsRepeated, ["DBG-BUDGET-UNENFORCED", "DBG-EFFORT-ROUTE-DIFFERS"], "nothing is dropped silently");
  }
  const single = prepareGoldfishDispatch(input, { ...packageFile({ runner: "claude" }), runCommand: G5_READY().runCommand });
  assert.equal(single.warnings.length, 3, "one call, one slice: unchanged");
  assert.equal(Object.hasOwn(single, "warningsRepeated"), false);
  const twice = prepareGoldfishDispatch(input, { ...packageFile({ runner: "claude" }), runCommand: G5_READY().runCommand });
  assert.equal(twice.warnings.length, 3, "a later call shows them again: there is no session key to keep them across calls");
});

// C74 W1 (AG6c, AC-264): the repeated build warnings are shown once per SESSION: a marker under the repository's private control directory keyed by the session id; no session id, no repository or an unwritable
// control directory fails toward showing them.
test("C74 W1 AG6c: a warning shown to a session in one call is not shown again to the same session in a later call, and the repeat is named", () => {
  const repo = mkdtempSync(join(tmpdir(), "prep-ag6c-"));
  try {
    assert.equal(spawnSync("git", ["init", "-q", repo], { encoding: "utf8" }).status, 0);
    const call = (env) => prepareGoldfishDispatch({ ...input, root: repo }, { ...packageFile({ runner: "claude" }), env, runCommand: G5_READY().runCommand });
    const first = call({ CLAUDE_CODE_SESSION_ID: "session-one" });
    assert.deepEqual(first.warnings.map((entry) => entry.code), ["W", "DBG-BUDGET-UNENFORCED", "DBG-EFFORT-ROUTE-DIFFERS"], "the session's first sighting shows all of them");
    const second = call({ CLAUDE_CODE_SESSION_ID: "session-one" });
    assert.deepEqual(second.warnings, [{ code: "W" }], "the same session does not see them again");
    assert.deepEqual(second.warningsRepeated, ["DBG-BUDGET-UNENFORCED", "DBG-EFFORT-ROUTE-DIFFERS"], "nothing is dropped silently");
    assert.equal(call({ CLAUDE_CODE_SESSION_ID: "session-two" }).warnings.length, 3, "another session is shown them");
    // C74 W7b (AG6c, the Antigravity CLI has no session id): the two lines this replaces said "no session id: fails toward showing" twice; that is the behaviour the item changes (the warning repeated on every call there).
    // Without a session id the marker is keyed by a day-bounded fallback: the first call of the day shows, the next is silent and names the repeat.
    assert.equal(call({}).warnings.length, 3, "no session id: the first sighting of the day shows them");
    const again = call({});
    assert.deepEqual(again.warnings, [{ code: "W" }], "no session id: the second call is silent");
    assert.deepEqual(again.warningsRepeated, ["DBG-BUDGET-UNENFORCED", "DBG-EFFORT-ROUTE-DIFFERS"], "and names what it did not repeat");
    assert.equal(call({ CLAUDE_CODE_SESSION_ID: "session-three" }).warnings.length, 3, "a session id keeps its own marker next to the fallback");
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

const WAVE_DIR = "scratch/wave-1";
const waveRun = (extra, deps = {}) => runPrepareDispatch(["wave", "--root", ROOT, ...extra], { readDir: () => ["b.package.json", "notes.txt", "a.package.json"], ...packageFile({ runner: "claude" }), runCommand: G5_READY().runCommand, ...deps });

test("C73 G5 AG5: the wave verb prepares every package of a directory in one call, in name order, through the same path as the single goldfish verb", () => {
  const steps = G5_READY();
  const wave = waveRun(["--dir", WAVE_DIR], { runCommand: steps.runCommand });
  assert.equal(wave.status, "ready", JSON.stringify(wave.stop ?? wave));
  assert.equal(wave.verb, "wave");
  assert.deepEqual(wave.batch.map((entry) => entry.package), [`${WAVE_DIR}/a.package.json`, `${WAVE_DIR}/b.package.json`], "only *.package.json, sorted");
  assert.ok(wave.batch.every((entry) => entry.status === "ready" && entry.next !== undefined && entry.briefing.endsWith(".briefing.md")), "every slice prints its own spawn call");
  assert.deepEqual(steps.keys(), ["dispatch-briefing.mjs probe", "dispatch-briefing.mjs build", "dispatch-briefing.mjs probe", "dispatch-briefing.mjs build"], "the probe still runs for each slice");
  const partial = waveRun(["--dir", WAVE_DIR], { runCommand: stub({ "dispatch-briefing.mjs probe": (count) => (count === 1 ? no({ ready: false, findings: [{ code: "X", message: "m", repair: "r" }], warnings: [] }) : ok(READY)), "dispatch-briefing.mjs build": ok(G5_BUILT) }).runCommand });
  assert.equal(partial.status, "stopped");
  assert.equal(partial.verb, "wave");
  assert.equal(partial.stop.code, "PREP-BATCH-PARTIAL");
  assert.equal(partial.batch[0].stop.code, "X", "a per-slice refusal is never skipped");
  assert.equal(partial.batch[1].status, "ready", "the others are prepared");
});

test("C73 G5 AG5: the wave verb refuses an unusable directory before any step, and has its own template and flags", () => {
  for (const [extra, code, deps] of [[[], "PREP-ARGUMENT", {}], [["--dir", "../outside"], "PREP-ARGUMENT", {}], [["--dir", "/abs/dir"], "PREP-ARGUMENT", {}], [["--dir", "specs/x"], "PREP-ARGUMENT", {}], [["--dir", WAVE_DIR], "PREP-WAVE-EMPTY", { readDir: () => ["notes.txt"] }],
    [["--dir", WAVE_DIR], "PREP-WAVE-EMPTY", { readDir: () => { throw Object.assign(new Error("ENOENT"), { code: "ENOENT" }); } }], [["--dir", WAVE_DIR], "PREP-WAVE-TOO-LARGE", { readDir: () => Array.from({ length: 33 }, (_, index) => `s${String(index).padStart(2, "0")}.package.json`) }]]) {
    const steps = stub({});
    const refused = waveRun(extra, { ...deps, runCommand: steps.runCommand });
    assert.equal(refused.status, "stopped", extra.join(" "));
    assert.equal(refused.stop.code, code, `${extra.join(" ")}: ${refused.stop.reason}`);
    assert.deepEqual(steps.calls, [], `${extra.join(" ")}: nothing ran`);
  }
  const template = runPrepareDispatch(["wave", "--print-template"], {});
  assert.equal(template.status, "ready");
  assert.deepEqual(Object.keys(template.template.skeleton).sort(), ["--dir", "--root"]);
  assert.match(parsePrepareDispatchArgv(["wave", "--root", ROOT, "--dir", WAVE_DIR, "--bogus", "x"]).error, /^unknown flag --bogus; accepted flags: .*--dir/u);
  assert.equal(parsePrepareDispatchArgv(["wave", "--root", ROOT, "--dir", WAVE_DIR, "--no-goldfish-running"]).options.noGoldfishRunning, true);
  assert.match(PREPARE_DISPATCH_HELP, /prepare-dispatch\.mjs wave --root <root> --dir <scratch\/directory>/u);
});

test("C73 G5 B17/B21: critic-round close takes --release (and no --recover: the recovery mode is entered by the close itself), and the help says so", () => {
  assert.equal(parsePrepareDispatchArgv(["critic-round", "close", "--root", ROOT, "--folder", "f1", "--release"]).options.release, true);
  assert.match(parsePrepareDispatchArgv(["critic-round", "close", "--root", ROOT, "--folder", "f1", "--recover"]).error, /^unknown flag --recover; accepted flags: .*--release/u);
  assert.match(PREPARE_DISPATCH_HELP, /--release \(CGB-CONFLICT\)[^\n]*recovery mode/u, "the help names that the close enters its recovery mode itself");
});

// AG7b: `critic-round prepare --delta` runs the delta driver (critic-delta-round.mjs, with --base), then the ordinary round preparation over the flags the driver's launch carries.
const DELTA_SPEC = "specs/f/spec.md";
const DELTA_REG = "5".repeat(40);
const DELTA_LAUNCH = `node <plugin-root>/scripts/prepare-dispatch.mjs critic-round prepare --root ${ROOT} --spec ${DELTA_SPEC} --base ${PREV} --candidate ${HEAD} --evidence specs/f/evidence/dr.json --registration-commit ${DELTA_REG} --delta-request specs/f/evidence/delta-request.json --model-id <model id of the review tier> --effort high`;
const DELTA_HEAD = ["--delta", "--delta-input", "scratch/delta-input.json", "--label", "dr", ...K_CLAUDE];
const DELTA_CMD = ["--", "node", "--test", "a.test.mjs"];
const DELTA_FLAGS = [...DELTA_HEAD, ...DELTA_CMD];
const deltaBase = K_BASE_FLAGS.slice(0, 8);
function kDelta(argv, driver, { memory = memoryFs() } = {}) {
  const steps = stub({ "critic-delta-round.mjs": driver, "critic-dispatch-preflight.mjs": ok(kPreflight()), "critic-correction-input-bindings.mjs derive": ok({ digestSha256: "9".repeat(64), path: BINDINGS_FILE }),
    "git rev-list": { status: 0, stdout: `${MID}\n${HEAD}\n`, stderr: "" }, "git rev-parse": { status: 0, stdout: `${HEAD}\n`, stderr: "" } });
  const admitted = [];
  const result = runPrepareDispatch(["critic-round", "prepare", ...argv], { exists: memory.exists, mkdir: memory.mkdir, writeFile: memory.writeFile, rename: memory.rename, readFile: memory.readFile, env: K_ENV.claude, runCommand: steps.runCommand,
    admitCli: (cli) => { admitted.push(cli); return { exitCode: 0, output: { status: "admitted" } }; } });
  return { result, steps, admitted };
}
const driverSays = (fields, status = 0) => ({ status, stdout: JSON.stringify({ schema: "pipeline.critic-delta-round.v1", exitCode: status, ...fields }), stderr: "" });

test("C73 G5 AG7b: critic-round prepare --delta runs the delta driver with --base, then prepares the round over the flags its launch carries", () => {
  const { result, steps, admitted } = kDelta([...deltaBase, ...DELTA_HEAD, "--commit", ...DELTA_CMD], driverSays({ status: "complete", step: "preflight", launch: DELTA_LAUNCH, next: [DELTA_LAUNCH] }));
  assert.equal(result.status, "ready", JSON.stringify(result.stop ?? result));
  assert.equal(result.verb, "critic-round");
  assert.deepEqual(steps.keys().slice(0, 2), ["critic-delta-round.mjs", "critic-dispatch-preflight.mjs"], "the driver first, then the ordinary preparation");
  const argv = steps.calls[0].argv.slice(1);
  const flag = (name) => argv[argv.indexOf(name) + 1];
  assert.equal(flag("--base"), PREV);
  assert.equal(flag("--candidate"), HEAD);
  assert.equal(flag("--spec"), DELTA_SPEC);
  assert.equal(flag("--log"), "specs/f/evidence/dr.log");
  assert.equal(flag("--out"), "specs/f/evidence/dr.json");
  assert.equal(flag("--input"), "scratch/delta-input.json");
  assert.ok(argv.includes("--commit") && !argv.includes("--confirm-full-round"));
  assert.deepEqual(argv.slice(argv.indexOf("--")), ["--", "node", "--test", "a.test.mjs"], "the check command runs last, as the driver takes it");
  const preflight = steps.calls[1].argv;
  assert.equal(preflight[preflight.indexOf("--registration-commit") + 1], DELTA_REG, "the flags the driver's launch carried reach the preflight");
  assert.equal(preflight[preflight.indexOf("--delta-request") + 1], "specs/f/evidence/delta-request.json");
  assert.equal(preflight[preflight.indexOf("--evidence") + 1], "specs/f/evidence/dr.json");
  assert.equal(admitted.length, 1, "the round is admitted once");
});

test("C73 G5 AG7b: a delta driver that stops keeps its step, code and next steps, and no round is prepared; one that gives no readable launch stops with its own code", () => {
  const commitStep = { paths: ["specs/f/evidence/dr.json"], commands: ["git add -f -- specs/f/evidence/dr.json", "git commit -F scratch/critic-delta-round-commit.txt -- specs/f/evidence/dr.json"] };
  const stoppedAtCommit = kDelta([...deltaBase, ...DELTA_FLAGS], driverSays({ status: "stopped", step: "commit-diagnostic", commitStep, next: [...commitStep.commands, "then run this command again"] }, 3));
  assert.equal(stoppedAtCommit.result.status, "stopped");
  assert.equal(stoppedAtCommit.result.verb, "critic-round");
  assert.equal(stoppedAtCommit.result.stop.step, "delta-round");
  assert.equal(stoppedAtCommit.result.stop.code, "PREP-DELTA-COMMIT-DIAGNOSTIC");
  assert.ok(stoppedAtCommit.result.stop.repair.includes("git commit -F scratch/critic-delta-round-commit.txt"), "the driver's next steps are the repair");
  assert.deepEqual(stoppedAtCommit.result.delta.commitStep, commitStep);
  assert.deepEqual(stoppedAtCommit.steps.keys(), ["critic-delta-round.mjs"], "no preflight, no admission after a stop");
  assert.deepEqual(stoppedAtCommit.admitted, []);
  const coded = kDelta([...deltaBase, ...DELTA_FLAGS], driverSays({ status: "stopped", step: "judgment", code: "CDR-JUDGMENT-MISSING", detail: "no boolean", next: ["set both"] }, 3));
  assert.equal(coded.result.stop.code, "CDR-JUDGMENT-MISSING");
  assert.equal(coded.result.stop.reason, "no boolean");
  for (const [answer, code] of [[driverSays({ status: "complete", step: "preflight", launch: null, next: [] }), "PREP-DELTA-LAUNCH-UNREADABLE"], [driverSays({ status: "complete", step: "preflight", launch: "node x.mjs critic-round prepare --root r", next: [] }), "PREP-DELTA-LAUNCH-UNREADABLE"],
    [{ status: 1, stdout: "", stderr: "boom" }, "PREP-DELTA-ROUND-FAILED"]]) {
    const bad = kDelta([...deltaBase, ...DELTA_FLAGS], answer);
    assert.equal(bad.result.stop.code, code);
    assert.deepEqual(bad.admitted, [], "nothing is admitted");
  }
});

test("C73 G5 AG7b: --delta needs its evidence name, input file and check command, the delta-only flags need --delta, and each refusal runs nothing", () => {
  const none = kDelta([...deltaBase, "--delta", ...K_CLAUDE], driverSays({}));
  assert.equal(none.result.stop.code, "PREP-ARGUMENT");
  for (const needed of ["--delta-input", "--label", "check command"]) assert.ok(none.result.stop.reason.includes(needed), `names ${needed}: ${none.result.stop.reason}`);
  // C75-B R-1 (last link of the cascade; PO tile 2026-12-02): `--confirm-full-round` is no longer delta-only. A new FULL round after a released round that kept usable returns needs `confirmFullRound: true` in its admit
  // request (SCF-PARTIAL-ROUND-FULL-REPEAT), and the only route was a hand edit of the scratch request: the flag now writes it. This case used to list the lone flag among the refused ones; the other two still refuse.
  for (const alone of [["--delta-input", "scratch/i.json"], ["--commit"]]) {
    const refused = kDelta([...deltaBase, ...K_CLAUDE, ...alone], driverSays({}));
    assert.equal(refused.result.stop.code, "PREP-ARGUMENT", alone.join(" "));
    assert.ok(refused.result.stop.reason.includes("--delta"), alone.join(" "));
    assert.match(refused.result.stop.reason, /--delta --delta-input <path> --label <name>[^\n]*-- <check command>/u, `the refusal names the exact working form: ${refused.result.stop.reason}`);
    assert.deepEqual(refused.steps.calls, [], alone.join(" "));
  }
  assert.deepEqual(none.steps.calls, []);
  const confirmed = kPrepare([...K_CLAUDE, "--confirm-full-round"]);
  assert.equal(confirmed.result.status, "ready", JSON.stringify(confirmed.result.stop ?? confirmed.result));
  assert.equal(confirmed.request().confirmFullRound, true, "the plain round's admit request carries the confirmation, no hand edit");
  assert.equal(Object.hasOwn(kPrepare(K_CLAUDE).request(), "confirmFullRound"), false, "without the flag the request is unchanged");
  assert.match(PREPARE_DISPATCH_HELP, /critic-round prepare[^\n]*\n[^\n]*--delta --delta-input <path>/u);
});

test("GF16-22 prepare-dispatch reuses and exports canonicalRedEvidencePath matching the template and record writer", () => {
  assert.equal(typeof prepareFill.canonicalRedEvidencePath, "function");
  assert.equal(prepareFill.canonicalRedEvidencePath("c77-w2-tdd"), "evidence/c77-w2-tdd-red-evidence.txt");
  assert.equal(prepareFill.canonicalRedEvidencePath("../bad"), null);
  const steps = stub({ "dispatch-briefing.mjs probe": ok(READY), "dispatch-briefing.mjs build": ok(BUILT) });
  const result = prepareGoldfishDispatch(input, { readFile: () => JSON.stringify({ runner: "claude", id: "SLICE-99" }), runCommand: steps.runCommand });
  assert.equal(result.status, "ready");
  assert.equal(result.redEvidencePath, "evidence/SLICE-99-red-evidence.txt");
});

test("C77b: prepare-dispatch design-review on Codex emits explorer spawn_agent with fork_turns none and CODEX READ-ONLY ACCESS briefing", (t) => {
  const repo = mkdtempSync(join(tmpdir(), "prep-dr-codex-"));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  mkdirSync(join(repo, "specs/feat-x/review"), { recursive: true });
  writeFileSync(join(repo, "specs/feat-x/prd.md"), "# PRD\n");
  writeFileSync(join(repo, "specs/feat-x/spec.md"), "# Spec v1\n");

  const codex = runPrepareDispatch(
    ["design-review", "--root", repo, "--feature", "feat-x", "--prd", "specs/feat-x/prd.md", "--spec", "specs/feat-x/spec.md"],
    { env: { CODEX_THREAD_ID: "codex-thread-1" } },
  );
  assert.equal(codex.status, "ready", JSON.stringify(codex));
  assert.equal(codex.next.tool, "spawn_agent");
  assert.equal(codex.next.agent_type, "explorer");
  assert.equal(codex.next.fork_turns, "none");
  assert.equal(codex.next.role, "readiness-reviewer");
  assert.equal(codex.next.recommendedWaitTimeoutMs, 240000);
  assert.match(codex.next.note, /agent_type: "explorer"/u);

  const codexText = readFileSync(join(repo, codex.briefing), "utf8");
  assert.match(codexText, /^CODEX READ-ONLY ACCESS:/mu);
  assert.equal(verifyDesignReviewBriefing(codexText).ok, true);

  const claude = runPrepareDispatch(
    ["design-review", "--root", repo, "--feature", "feat-x", "--prd", "specs/feat-x/prd.md", "--spec", "specs/feat-x/spec.md", "--model-id", "claude-sonnet-5"],
    { env: { CLAUDECODE: "1" } },
  );
  assert.equal(claude.status, "ready", JSON.stringify(claude));
  assert.equal(claude.next.tool, "Agent");
  const claudeText = readFileSync(join(repo, claude.briefing), "utf8");
  assert.doesNotMatch(claudeText, /CODEX READ-ONLY ACCESS:/u);
});

test("GF17-6: prepare-dispatch goldfish and design-review emit compact roleTransport summary per runner", (t) => {
  const repo = mkdtempSync(join(tmpdir(), "prep-role-transport-"));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  mkdirSync(join(repo, "specs/feat-x/review"), { recursive: true });
  writeFileSync(join(repo, "specs/feat-x/prd.md"), "# PRD\n");
  writeFileSync(join(repo, "specs/feat-x/spec.md"), "# Spec v1\n");

  const drCodex = runPrepareDispatch(
    ["design-review", "--root", repo, "--feature", "feat-x", "--prd", "specs/feat-x/prd.md", "--spec", "specs/feat-x/spec.md"],
    { env: { CODEX_THREAD_ID: "codex-thread-1" } },
  );
  assert.deepEqual(drCodex.roleTransport, { runner: "codex", agentType: "explorer", readMode: "shell-readonly" });

  const drClaude = runPrepareDispatch(
    ["design-review", "--root", repo, "--feature", "feat-x", "--prd", "specs/feat-x/prd.md", "--spec", "specs/feat-x/spec.md", "--model-id", "claude-sonnet-5"],
    { env: { CLAUDECODE: "1" } },
  );
  assert.deepEqual(drClaude.roleTransport, { runner: "claude", agentType: "pipeline-core:readiness-reviewer", readMode: "native-read-tools" });

  const drAgy = runPrepareDispatch(
    ["design-review", "--root", repo, "--feature", "feat-x", "--prd", "specs/feat-x/prd.md", "--spec", "specs/feat-x/spec.md"],
    { env: { AI_AGENT: "antigravity" } },
  );
  assert.deepEqual(drAgy.roleTransport, { runner: "antigravity", agentType: "readiness-reviewer", readMode: "native-read-tools" });

  const gfCodex = prepareGoldfishDispatch(input, {
    ...withRunner("codex"),
    runCommand: stub({
      "dispatch-briefing.mjs probe": ok(READY),
      "dispatch-briefing.mjs build": ok({ ...BUILT, dispatchCall: { tool: "spawn_agent" } }),
      "codex-native-dispatch-prepare.mjs prepare": ok({ status: "prepared", spawn_agent: { agent_type: "worker", message: "text", fork_turns: "none" }, next: "call it" }),
    }).runCommand,
  });
  assert.deepEqual(gfCodex.roleTransport, { runner: "codex", agentType: "worker", readMode: "shell-readonly" });

  const gfClaude = prepareGoldfishDispatch(input, {
    ...withRunner("claude"),
    runCommand: stub({ "dispatch-briefing.mjs probe": ok(READY), "dispatch-briefing.mjs build": ok(BUILT) }).runCommand,
  });
  assert.deepEqual(gfClaude.roleTransport, { runner: "claude", agentType: "pipeline-core:goldfish-deep", readMode: "native-read-tools" });

  const gfAgy = prepareGoldfishDispatch(input, {
    readFile: () => JSON.stringify({ runner: "antigravity", agentType: "goldfish-implementor" }),
    runCommand: stub({ "dispatch-briefing.mjs probe": ok(READY), "dispatch-briefing.mjs build": ok({ ...BUILT, dispatchCall: null }) }).runCommand,
  });
  assert.deepEqual(gfAgy.roleTransport, { runner: "antigravity", agentType: "goldfish-implementor", readMode: "native-read-tools" });
});

test("GF17-5: prepareCriticDispatch with auto: true keeps security evidence out of preflight --evidence while attaching it to the rendered Critic briefing", () => {
  const preflightInput = {
    status: "packet-ready",
    base: { commit: "1".repeat(40), tree: "2".repeat(40) },
    candidate: { commit: CANDIDATE, tree: "3".repeat(40) },
    admitRequest: { packetId: "d".repeat(32), taskId: "feat-sec-r1", trigger: "T1", reviewerInput: {} },
    dispatch: {
      reviewerInput: {
        baseCommit: "1".repeat(40),
        candidateCommit: CANDIDATE,
        rulesetSha: "4".repeat(40),
        specPath: "specs/feat-sec/spec.md",
        governanceConstraintPaths: [],
        guardrailPaths: [],
        evidencePaths: ["specs/feat-sec/evidence/verify-crit.json"],
      },
    },
  };
  const steps = stub({
    "critic-dispatch-preflight.mjs": ok(preflightInput),
    "git rev-list": () => ({ status: 0, stdout: `${CANDIDATE}\n`, stderr: "" }),
  });
  const written = new Map();
  const files = {
    "specs/feat-sec/evidence/verify-crit.json": JSON.stringify({ schema: "pipeline.verify-evidence.v0", mode: "critic", candidate: { commit: CANDIDATE } }),
    "evidence/security-scan-latest.json": JSON.stringify({ schema: "pipeline.security-evidence.v1", commit: CANDIDATE }),
  };
  const result = prepareCriticDispatch(
    {
      root: ROOT,
      spec: "specs/feat-sec/spec.md",
      base: "1".repeat(40),
      candidate: CANDIDATE,
      auto: true,
      evidence: ["specs/feat-sec/evidence/verify-crit.json", "evidence/security-scan-latest.json"],
    },
    {
      env: { CLAUDECODE: "1" },
      runCommand: steps.runCommand,
      exists: () => false,
      mkdir: () => {},
      readFile: (path) => {
        const key = Object.keys(files).find((k) => String(path).endsWith(k));
        if (!key) throw new Error(`unexpected read: ${path}`);
        return files[key];
      },
      readTemplate: () => TEMPLATE,
      writeFile: (path, body) => written.set(String(path), body),
    },
  );
  assert.equal(result.status, "ready", JSON.stringify(result));
  const preflightCall = steps.calls.find((c) => c.key === "critic-dispatch-preflight.mjs");
  assert.ok(preflightCall.argv.includes("specs/feat-sec/evidence/verify-crit.json"));
  assert.ok(!preflightCall.argv.includes("evidence/security-scan-latest.json"), "security evidence must not be sent to preflight --evidence");
  const briefingKey = [...written.keys()].find((k) => k.endsWith("critic.briefing.md"));
  assert.ok(briefingKey !== undefined);
  assert.match(written.get(briefingKey), /evidence\/security-scan-latest\.json/u);
});

test("C80-W4: prepare-dispatch design-review refuses unbound ADR drafts (ADR-DRAFT-UNBOUND) and auto-attaches bound companions after binding", (t) => {
  const repo = mkdtempSync(join(tmpdir(), "prep-dr-adr-"));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  mkdirSync(join(repo, "specs/feat-x/review"), { recursive: true });
  mkdirSync(join(repo, "docs/adr"), { recursive: true });
  writeFileSync(join(repo, "specs/feat-x/prd.md"), "# PRD\n");
  writeFileSync(join(repo, "specs/feat-x/spec.md"), "# Spec v1\n");
  const draftMd = "# Draft choice\n\n## Decision\nUse local cache.\n";
  const draftSha = createHash("sha256").update(draftMd, "utf8").digest("hex");
  writeFileSync(join(repo, "docs/adr/draft-local-cache.md"), draftMd);
  writeFileSync(join(repo, "docs/adr/draft-local-cache.json"), `${JSON.stringify({
    schema: "pipeline.architecture-decision.v1",
    id: "draft-local-cache",
    title: "Use local cache",
    status: "proposed",
    digest: draftSha,
    scope: "project",
    date: "2026-10-10",
  })}\n`);

  const stopped = runPrepareDispatch(
    ["design-review", "--root", repo, "--feature", "feat-x", "--prd", "specs/feat-x/prd.md", "--spec", "specs/feat-x/spec.md", "--model-id", "claude-sonnet-5"],
    { env: { CLAUDECODE: "1" } },
  );
  assert.equal(stopped.status, "stopped", JSON.stringify(stopped));
  assert.equal(stopped.stop.code, "ADR-DRAFT-UNBOUND");
  assert.match(stopped.stop.repair, /bind-adr-proposals\.mjs/u);
  assert.match(stopped.stop.repair, /create-adr\.mjs.*--discard/u);

  // Now bind the draft via manifest and check auto-attachment in Round 1 briefing.
  const designDoc = "specs/feat-x/design.md";
  const selection = "specs/feat-x/prospective-chat-selection-local-cache.json";
  const poSelection = "specs/feat-x/po-selection.json";
  writeFileSync(join(repo, designDoc), "# Design\n");
  writeFileSync(join(repo, poSelection), "{\"attributedTo\":\"PO\",\"selections\":[{\"topic\":\"t\",\"text\":\"cache\"}]}\n");
  writeFileSync(join(repo, selection), `${JSON.stringify({ origin: { path: poSelection, sha256: "0".repeat(64) } })}\n`);
  writeFileSync(join(repo, "specs/feat-x/prospective-architecture.json"), `${JSON.stringify({
    schema: "pipeline.architecture-prospective-materialization.v1",
    decisions: [{
      id: "0001-local-cache",
      proposedMarkdown: { path: "docs/adr/draft-local-cache.md", sha256: draftSha },
      proposedSidecar: { path: "docs/adr/draft-local-cache.json", sha256: "b".repeat(64) },
      chatSelection: { path: selection, sha256: "c".repeat(64) },
    }],
  })}\n`);

  const ready = runPrepareDispatch(
    ["design-review", "--root", repo, "--feature", "feat-x", "--prd", "specs/feat-x/prd.md", "--spec", "specs/feat-x/spec.md", "--model-id", "claude-sonnet-5"],
    { env: { CLAUDECODE: "1" } },
  );
  assert.equal(ready.status, "ready", JSON.stringify(ready));
  const briefingText = readFileSync(join(repo, ready.briefing), "utf8");
  assert.match(briefingText, /COMPANIONS: .*specs\/feat-x\/prospective-architecture\.json/u);
  assert.match(briefingText, /docs\/adr\/draft-local-cache\.md/u);
  assert.match(briefingText, /specs\/feat-x\/design\.md/u);
  assert.match(briefingText, /specs\/feat-x\/prospective-chat-selection-local-cache\.json/u);
});

test("C81-W1-ADR: prepare-dispatch design-review auto-attaches bound companions produced without --selection (pending-design-approval)", async (t) => {
  const { main: runBindAdr } = await import("./bind-adr-proposals.mjs");
  const repo = mkdtempSync(join(tmpdir(), "prep-dr-nosel-"));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  spawnSync("git", ["init", "-q"], { cwd: repo, encoding: "utf8" });
  mkdirSync(join(repo, "specs/feat-x/review"), { recursive: true });
  mkdirSync(join(repo, "docs/adr"), { recursive: true });
  writeFileSync(join(repo, "specs/feat-x/prd.md"), "# PRD\n");
  writeFileSync(join(repo, "specs/feat-x/spec.md"), "# Spec v1\n");
  writeFileSync(join(repo, "specs/feat-x/design.md"), "# Design\n");
  const draftMd = "# Draft choice\n\n## Decision\nUse local cache.\n";
  const draftSha = createHash("sha256").update(draftMd, "utf8").digest("hex");
  writeFileSync(join(repo, "docs/adr/draft-local-cache.md"), draftMd);
  writeFileSync(join(repo, "docs/adr/draft-local-cache.json"), `${JSON.stringify({
    schema: "pipeline.architecture-decision.v1",
    id: "draft-local-cache",
    title: "Use local cache",
    status: "proposed",
    digest: draftSha,
    scope: "project",
    date: "2026-10-10",
  })}\n`);
  assert.equal(runBindAdr(["--root", repo, "--feature", "feat-x", "--carrier", "specs/feat-x/design.md", "--draft", "local-cache"]), 0);
  const ready = runPrepareDispatch(
    ["design-review", "--root", repo, "--feature", "feat-x", "--prd", "specs/feat-x/prd.md", "--spec", "specs/feat-x/spec.md", "--model-id", "claude-sonnet-5"],
    { env: { CLAUDECODE: "1" } },
  );
  assert.equal(ready.status, "ready", JSON.stringify(ready));
  const briefingText = readFileSync(join(repo, ready.briefing), "utf8");
  assert.match(briefingText, /COMPANIONS: .*specs\/feat-x\/prospective-architecture\.json/u);
  assert.match(briefingText, /docs\/adr\/draft-local-cache\.md/u);
  assert.match(briefingText, /specs\/feat-x\/prospective-chat-selection-local-cache\.json/u);
});

test("C81-11: Claude Agent calls emit model family aliases (claude-sonnet-5-5 -> sonnet) on critic-fill, critic-pointer, and design-review", (t) => {
  const { result, written } = fillRun(draftFor(), ["MODEL_ID=claude-sonnet-5-5", "EFFORT=xhigh"]);
  assert.equal(result.status, "ready");
  assert.equal(result.next.model, "sonnet");
  const ptr = prepareFill.prepareCriticPointer({ root: ROOT, briefing: result.path }, { readFile: () => written[0][1] });
  assert.equal(ptr.status, "ready");
  assert.equal(ptr.next.model, "sonnet");

  const repo = mkdtempSync(join(tmpdir(), "prep-dr-alias-"));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  mkdirSync(join(repo, "specs/feat-x/review"), { recursive: true });
  writeFileSync(join(repo, "specs/feat-x/prd.md"), "# PRD\n");
  writeFileSync(join(repo, "specs/feat-x/spec.md"), "# Spec v1\n");

  const drWithModel = runPrepareDispatch(
    ["design-review", "--root", repo, "--feature", "feat-x", "--prd", "specs/feat-x/prd.md", "--spec", "specs/feat-x/spec.md", "--model-id", "claude-sonnet-5-5"],
    { env: { CLAUDECODE: "1" } },
  );
  assert.equal(drWithModel.status, "ready", JSON.stringify(drWithModel));
  assert.equal(drWithModel.next.model, "sonnet");

  const drNoModel = runPrepareDispatch(
    ["design-review", "--root", repo, "--feature", "feat-x", "--prd", "specs/feat-x/prd.md", "--spec", "specs/feat-x/spec.md"],
    { env: { CLAUDECODE: "1" } },
  );
  assert.equal(drNoModel.status, "ready", JSON.stringify(drNoModel));
  assert.match(drNoModel.next.model, /^<the concrete model id/u);
});

test("C81-12: prepareCriticDispatch emits advisory warnings for skeleton README.md and unobserved browser-verifier on UI features", (t) => {
  const repo = mkdtempSync(join(tmpdir(), "prep-critic-warn-"));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  mkdirSync(join(repo, "project"), { recursive: true });
  writeFileSync(join(repo, "README.md"), "# App\n\n## Run\nNot filled yet.\n");
  writeFileSync(join(repo, "project/pipeline-state.json"), `${JSON.stringify({ activeFeature: { id: "feat-ui" } })}\n`);

  const preflightUi = { ...PACKET_READY, featureId: "feat-ui" };
  const runCmd = (exe, argv) => {
    if (exe !== "git") {
      if (basename(argv[0]) === "critic-dispatch-preflight.mjs") return ok(preflightUi);
      return no({ code: "UNEXPECTED" });
    }
    if (argv.includes("--name-only")) return { status: 0, stdout: "src/index.html\nsrc/app.js\n", stderr: "" };
    if (argv[0] === "log" && argv.includes("--reverse")) return { status: 0, stdout: `${BASE}\n`, stderr: "" };
    if (argv[0] === "log" && argv.includes("-1")) return { status: 0, stdout: `${CANDIDATE}\n`, stderr: "" };
    if (argv[0] === "rev-parse" && argv.includes("--quiet")) return { status: 0, stdout: `${"0".repeat(40)}\n`, stderr: "" };
    if (argv[0] === "rev-list") return REV_LIST;
    return { status: 1, stdout: "", stderr: "" };
  };

  const warned = prepareCriticDispatch(
    { root: repo, spec: "specs/feat-ui/spec.md", base: BASE, candidate: CANDIDATE, evidence: ["specs/feat-ui/evidence/suite.json"] },
    { runCommand: runCmd, readTemplate: () => TEMPLATE },
  );
  assert.equal(warned.status, "ready", JSON.stringify(warned));
  assert.deepEqual(warned.warnings.map((w) => w.code), [
    "PREP-README-SKELETON-BEFORE-CRITIC",
    "PREP-BROWSER-VERIFIER-UNOBSERVED",
  ]);
  assert.match(warned.warnings[0].message, /VEP-CVL-CARRY-CONTENT-CHANGED/u);
  assert.match(warned.warnings[1].message, /pipeline-core:browser-verifier/u);
  assert.match(warned.warnings[1].message, /--system-browser-smoke specs\/feat-ui\/evidence\/browser-smoke-report\.md/u);

  // Also test state fallback when preflight does not carry featureId.
  const stateFallback = prepareCriticDispatch(
    { root: repo, spec: "specs/feat-ui/spec.md", base: BASE, candidate: CANDIDATE, evidence: ["specs/feat-ui/evidence/suite.json"] },
    { runCommand: (exe, argv) => (exe !== "git" && basename(argv[0]) === "critic-dispatch-preflight.mjs" ? ok(PACKET_READY) : runCmd(exe, argv)), readTemplate: () => TEMPLATE },
  );
  assert.equal(stateFallback.status, "ready");
  assert.deepEqual(stateFallback.warnings.map((w) => w.code), [
    "PREP-README-SKELETON-BEFORE-CRITIC",
    "PREP-BROWSER-VERIFIER-UNOBSERVED",
  ]);

  // Once README.md is filled and browser-verifier report exists, warnings disappear.
  writeFileSync(join(repo, "README.md"), "# App\n\n## Run\nnpm start\n");
  mkdirSync(join(repo, "specs/feat-ui/evidence"), { recursive: true });
  writeFileSync(join(repo, "specs/feat-ui/evidence/browser-verifier-report.md"), "# Passed\n");
  const clean = prepareCriticDispatch(
    { root: repo, spec: "specs/feat-ui/spec.md", base: BASE, candidate: CANDIDATE, evidence: ["specs/feat-ui/evidence/suite.json"] },
    { runCommand: runCmd, readTemplate: () => TEMPLATE },
  );
  assert.equal(clean.status, "ready");
  assert.equal(clean.warnings, undefined);
});

test("C87-W4: goldfish --print-template pre-fills detected or --runner runner while keeping --runner refused outside --print-template", () => {
  assert.equal(runPrepareDispatch(["goldfish", "--print-template"], { env: { CODEX_THREAD_ID: "t1" } }).template.skeleton.runner, "codex");
  assert.equal(runPrepareDispatch(["goldfish", "--print-template"], { env: { AI_AGENT: "antigravity" } }).template.skeleton.runner, "antigravity");
  assert.equal(runPrepareDispatch(["goldfish", "--print-template"], { env: { CLAUDECODE: "1" } }).template.skeleton.runner, "claude");
  assert.equal(runPrepareDispatch(["goldfish", "--print-template"], { env: {} }).template.skeleton.runner, "claude");
  assert.equal(runPrepareDispatch(["goldfish", "--print-template", "--runner", "antigravity"], { env: { CLAUDECODE: "1" } }).template.skeleton.runner, "antigravity");
  const refused = runPrepareDispatch(["goldfish", "--root", ROOT, "--runner", "claude"], {});
  assert.equal(refused.status, "stopped");
  assert.match(refused.stop.reason, /unknown flag --runner/u);
});

test("C87-W4: prepareCriticDispatch points CCA-REQUESTED-MODE and FPR-DELTA-NO-DIAGNOSTIC stops to critic-delta-round.mjs and warns on candidate/HEAD drift", () => {
  for (const code of ["CCA-REQUESTED-MODE", "FPR-DELTA-NO-DIAGNOSTIC"]) {
    const steps = stub({ "critic-dispatch-preflight.mjs": no({ status: "refused", code, reason: `refused ${code}` }, 2) });
    const stopped = prepareCriticDispatch(
      { root: ROOT, spec: "specs/f/spec.md", base: "1".repeat(40), candidate: CANDIDATE, evidence: ["specs/f/evidence/e.json"] },
      { runCommand: steps.runCommand },
    );
    assert.equal(stopped.status, "stopped");
    assert.equal(stopped.stop.code, code);
    assert.match(stopped.stop.repair, /critic-delta-round\.mjs/u);
  }
  const otherHead = "f".repeat(40);
  const preflightOk = {
    status: "packet-ready",
    base: { commit: "1".repeat(40), tree: "2".repeat(40) },
    candidate: { commit: CANDIDATE, tree: "3".repeat(40) },
    admitRequest: { packetId: "d".repeat(32), taskId: "T-drift", trigger: "T1", reviewerInput: {} },
    dispatch: {
      reviewerInput: {
        baseCommit: "1".repeat(40),
        candidateCommit: CANDIDATE,
        rulesetSha: "4".repeat(40),
        specPath: "specs/f/spec.md",
        governanceConstraintPaths: [],
        guardrailPaths: [],
        evidencePaths: ["specs/f/evidence/e.json"],
      },
    },
  };
  const driftSteps = stub({
    "critic-dispatch-preflight.mjs": ok(preflightOk),
    "git rev-list": { status: 0, stdout: `${CANDIDATE}\n`, stderr: "" },
    "git rev-parse": { status: 0, stdout: `${otherHead}\n`, stderr: "" },
  });
  const drifted = prepareCriticDispatch(
    { root: ROOT, spec: "specs/f/spec.md", base: "1".repeat(40), candidate: CANDIDATE, evidence: ["specs/f/evidence/e.json"] },
    { exists: () => false, mkdir: () => {}, writeFile: () => {}, readFile: () => "{}", readTemplate: () => TEMPLATE, env: { CLAUDECODE: "1" }, runCommand: driftSteps.runCommand },
  );
  assert.equal(drifted.status, "ready");
  assert.ok(drifted.warnings?.some((w) => w.code === "PREP-CANDIDATE-HEAD-DRIFT" && w.message.includes(CANDIDATE.slice(0, 12)) && w.message.includes(otherHead.slice(0, 12))), JSON.stringify(drifted.warnings));

  const alignedSteps = stub({
    "critic-dispatch-preflight.mjs": ok(preflightOk),
    "git rev-list": { status: 0, stdout: `${CANDIDATE}\n`, stderr: "" },
    "git rev-parse": { status: 0, stdout: `${CANDIDATE}\n`, stderr: "" },
  });
  const aligned = prepareCriticDispatch(
    { root: ROOT, spec: "specs/f/spec.md", base: "1".repeat(40), candidate: CANDIDATE, evidence: ["specs/f/evidence/e.json"] },
    { exists: () => false, mkdir: () => {}, writeFile: () => {}, readFile: () => "{}", readTemplate: () => TEMPLATE, env: { CLAUDECODE: "1" }, runCommand: alignedSteps.runCommand },
  );
  assert.equal(aligned.status, "ready");
  assert.equal(aligned.warnings?.some((w) => w.code === "PREP-CANDIDATE-HEAD-DRIFT") ?? false, false);
});

test("C102-W3-CRITIC-VERIFY-GATE: prepare-dispatch parses and forwards --allow-missing-verify on critic and critic-round prepare and keeps it in commit-required rerun", () => {
  const parsedCritic = parsePrepareDispatchArgv(["critic", "--root", ROOT, "--spec", "specs/f/spec.md", "--base", "1".repeat(40), "--candidate", CANDIDATE, "--allow-missing-verify"]);
  assert.equal(parsedCritic.error, undefined);
  assert.equal(parsedCritic.options.allowMissingVerify, true);

  const parsedRound = parsePrepareDispatchArgv(["critic-round", "prepare", "--root", ROOT, "--spec", "specs/f/spec.md", "--base", "1".repeat(40), "--candidate", CANDIDATE, "--model-id", "claude-sonnet-4-6", "--effort", "high", "--route-id", "session-critic", "--adapter", "session-functional-equivalent", "--provider", "anthropic", "--allow-missing-verify"]);
  assert.equal(parsedRound.error, undefined);
  assert.equal(parsedRound.options.allowMissingVerify, true);

  const steps = stub({
    "critic-diagnostic-evidence.mjs": ok({ status: "written" }),
    "register-feature-package.mjs": ok({ status: "diagnostic-added", commitPaths: ["specs/f/lifecycle.json", "specs/f/evidence/s1.json", "specs/f/evidence/s1.log"] }),
    "commit-pipeline-owned.mjs": ok({ status: "refused", code: "CPO-NONE" }),
    "git log": { status: 0, stdout: "", stderr: "" },
    "critic-dispatch-preflight.mjs": ok({
      status: "packet-ready",
      base: { commit: "1".repeat(40), tree: "2".repeat(40) },
      candidate: { commit: CANDIDATE, tree: "3".repeat(40) },
      admitRequest: { packetId: "e".repeat(32), taskId: "T-allow", trigger: "T1", reviewerInput: {} },
      dispatch: {
        reviewerInput: {
          baseCommit: "1".repeat(40), candidateCommit: CANDIDATE, rulesetSha: "4".repeat(40),
          specPath: "specs/f/spec.md", governanceConstraintPaths: [], guardrailPaths: [], evidencePaths: ["specs/f/evidence/s1.json"],
        },
      },
    }),
    "git rev-list": { status: 0, stdout: `${CANDIDATE}\n`, stderr: "" },
    "git rev-parse": { status: 0, stdout: `${CANDIDATE}\n`, stderr: "" },
  });
  const noFiles = { exists: () => false, mkdir: () => {}, writeFile: () => {}, readFile: () => "{}", readTemplate: () => TEMPLATE, env: { CLAUDECODE: "1" } };

  const commitRequired = runPrepareDispatch(
    ["critic-round", "prepare", "--root", ROOT, "--spec", "specs/f/spec.md", "--base", "1".repeat(40), "--candidate", CANDIDATE, "--model-id", "claude-sonnet-4-6", "--effort", "high", "--route-id", "session-critic", "--adapter", "session-functional-equivalent", "--provider", "anthropic", "--allow-missing-verify", "--label", "s1", "--", "node", "--test", "x.test.mjs"],
    { ...noFiles, runCommand: steps.runCommand },
  );
  assert.equal(commitRequired.status, "commit-required");
  assert.ok(commitRequired.rerun.argv.includes("--allow-missing-verify"), "commit-required rerun must preserve --allow-missing-verify");

  const ready = prepareCriticDispatch(
    { root: ROOT, spec: "specs/f/spec.md", base: "1".repeat(40), candidate: CANDIDATE, evidence: ["specs/f/evidence/s1.json"], allowMissingVerify: true },
    { ...noFiles, runCommand: steps.runCommand },
  );
  assert.equal(ready.status, "ready");
  const preflightCall = steps.calls.find((call) => call.key === "critic-dispatch-preflight.mjs");
  assert.ok(preflightCall, "critic-dispatch-preflight.mjs must be called");
  assert.ok(preflightCall.argv.includes("--allow-missing-verify"), "prepareCriticDispatch must forward --allow-missing-verify to preflight");
});

test("C105-S3B: critic-round prepare fills unfilled taskId deterministically, emits close-before-correction reminder, preflight clarifies Round 1 full Verify, and SKILL/happy-path align", async () => {
  const memory = memoryFs();
  const placeholderPreflight = () => ({
    ...kPreflight(),
    admitRequest: { ...kPreflight().admitRequest, taskId: K_PLACEHOLDER("taskId") },
  });
  const steps = stub({
    "critic-dispatch-preflight.mjs": () => ok(placeholderPreflight()),
    "critic-correction-input-bindings.mjs derive": ok({ digestSha256: "9".repeat(64), path: BINDINGS_FILE }),
    "git rev-list": { status: 0, stdout: `${HEAD}\n`, stderr: "" },
    "git rev-parse": { status: 0, stdout: `${HEAD}\n`, stderr: "" },
  });
  const admitted = [];
  const res = runPrepareDispatch(["critic-round", "prepare", ...K_BASE_FLAGS, ...K_CLAUDE], {
    exists: memory.exists, mkdir: memory.mkdir, writeFile: memory.writeFile, rename: memory.rename, readFile: memory.readFile,
    env: K_ENV.claude, runCommand: steps.runCommand, admitCli: (argv) => { admitted.push(argv); return { exitCode: 0, output: { status: "admitted" } }; },
  });
  assert.equal(res.status, "ready", JSON.stringify(res));
  assert.equal(admitted.length, 1);
  const req = JSON.parse(memory.at(K_REQUEST));
  assert.equal(req.taskId, `critic-r-${PACKET.slice(0, 8)}`);
  assert.match(res.next.note, /Finalize with close and commit the returned lineage paths BEFORE making any correction commit \(prevents CCA-TRANSPORT-SOURCE-DRIFT\)\./u);

  const skill = readFileSync(fileURLToPath(new URL("../skills/critic-review/SKILL.md", import.meta.url)), "utf8");
  assert.match(skill, /^agent: pipeline-core:critic$/mu);

  const happyPath = readFileSync(fileURLToPath(new URL("../skills/pipeline-start/references/happy-path.md", import.meta.url)), "utf8");
  const criticSec = happyPath.slice(happyPath.indexOf("## 3. Critic"), happyPath.indexOf("## 4."));
  assert.match(criticSec, /prepare-dispatch\.mjs critic-round prepare --root <root> --auto --model-id <id>/u);
  assert.match(criticSec, /critic-round close.*BEFORE any correction commit/isu);

  const { preflightCriticDispatch } = await import("./critic-dispatch-preflight.mjs");
  const fxRoot = mkdtempSync(join(tmpdir(), "cdp-round1-hint-"));
  try {
    const git = (...args) => spawnSync("git", ["-C", fxRoot, ...args], { encoding: "utf8" });
    git("init", "-q");
    git("config", "user.name", "T");
    git("config", "user.email", "t@example.invalid");
    mkdirSync(join(fxRoot, "specs/pkg"), { recursive: true });
    writeFileSync(join(fxRoot, "specs/pkg/spec.md"), "# Spec\n");
    writeFileSync(join(fxRoot, "specs/pkg/lifecycle.json"), JSON.stringify({ schema: "pipeline.feature-package.v1", feature: { id: "pkg", rigor: 1 }, state: "approved", artifacts: [] }));
    git("add", "-A");
    git("commit", "-qm", "base");
    const base = git("rev-parse", "HEAD").stdout.trim();
    mkdirSync(join(fxRoot, "src"), { recursive: true });
    writeFileSync(join(fxRoot, "src/a.mjs"), "export const a = 1;\n");
    git("add", "-A");
    git("commit", "-qm", "cand");
    const cand = git("rev-parse", "HEAD").stdout.trim();
    assert.throws(
      () => preflightCriticDispatch({ root: fxRoot, base, candidate: cand, specPath: "specs/pkg/spec.md", guardrailPaths: [], evidencePaths: [] }),
      (err) => err.code === "CDP-EVIDENCE-REQUIRED"
        && /--base [0-9a-f]{40} --commit [0-9a-f]{40}/u.test(err.details.reason)
        && /critic-round prepare --root <root> --auto --model-id <model>/u.test(err.details.reason)
        && err.details.checks.some((c) => c.id === "one-command-route" && /critic-round prepare --root <root> --auto --model-id <model>/u.test(c.remedy)),
    );
  } finally { rmSync(fxRoot, { recursive: true, force: true }); }
});

test("C106-S2 (CX-04): prepare-dispatch admits --auto on critic-round prepare, skips spec/base/candidate in missing-root check, and refuses --auto on critic and critic-round close", () => {
  const parsedAuto = parsePrepareDispatchArgv(["critic-round", "prepare", "--root", ROOT, "--auto", "--model-id", "claude-sonnet-4-6"]);
  assert.equal(parsedAuto.error, undefined);
  assert.equal(parsedAuto.options.auto, true);

  const missingRootAuto = parsePrepareDispatchArgv(["critic-round", "prepare", "--auto"]);
  assert.equal(missingRootAuto.error, "--root <root> is missing");

  const refusedCritic = runPrepareDispatch(["critic", "--root", ROOT, "--auto"]);
  assert.equal(refusedCritic.status, "stopped");
  assert.equal(refusedCritic.stop.code, "PREP-ARGUMENT");
  assert.match(refusedCritic.stop.reason, /unknown flag --auto/u);

  const refusedClose = runPrepareDispatch(["critic-round", "close", "--root", ROOT, "--folder", "abc", "--auto"]);
  assert.equal(refusedClose.status, "stopped");
  assert.equal(refusedClose.stop.code, "PREP-ARGUMENT");
  assert.match(refusedClose.stop.reason, /unknown flag --auto/u);

  // End-to-end: critic-round prepare --auto derives inputs and reaches prepareCriticDispatch cleanly.
  const repo = mkdtempSync(join(tmpdir(), "c106-prep-auto-"));
  try {
    const git = (...args) => spawnSync("git", ["-C", repo, ...args], { encoding: "utf8" });
    git("init", "-q");
    git("config", "user.name", "T");
    git("config", "user.email", "t@example.invalid");
    mkdirSync(join(repo, ".claude"), { recursive: true });
    mkdirSync(join(repo, "specs/feat-auto/evidence"), { recursive: true });
    writeFileSync(join(repo, "specs/feat-auto/spec.md"), "# Spec\n");
    writeFileSync(join(repo, ".claude/pipeline-state.json"), JSON.stringify({ activeFeature: { id: "feat-auto" }, planSubmission: { featureId: "feat-auto", specPath: "specs/feat-auto/spec.md" } }));
    git("add", "-A");
    git("commit", "-qm", "base");
    const base = git("rev-parse", "HEAD").stdout.trim();
    writeFileSync(join(repo, "specs/feat-auto/lifecycle.json"), JSON.stringify({
      schema: "pipeline.feature-package.v1",
      feature: { id: "feat-auto", rigor: 1 },
      state: "approved",
      baseCommit: base,
      artifacts: [],
    }));
    writeFileSync(join(repo, "specs/feat-auto/evidence/verify.json"), JSON.stringify({ schema: "pipeline.verify-evidence.v0", mode: "critic" }));
    git("add", "-A");
    git("commit", "-qm", "cand");
    const head = git("rev-parse", "HEAD").stdout.trim();
    const memory = memoryFs();
    const steps = stub({
      "critic-dispatch-preflight.mjs": () => ok({
        ...kPreflight(),
        base: { commit: base, tree: "2".repeat(40) },
        candidate: { commit: head, tree: "3".repeat(40) },
        dispatch: { ...kPreflight().dispatch, reviewerInput: { ...kPreflight().dispatch.reviewerInput, baseCommit: base, candidateCommit: head, specPath: "specs/feat-auto/spec.md", guardrailPaths: [], evidencePaths: ["specs/feat-auto/evidence/verify.json"] } },
      }),
      "critic-correction-input-bindings.mjs derive": ok({ digestSha256: "9".repeat(64), path: BINDINGS_FILE }),
      "git rev-list": { status: 0, stdout: `${head}\n`, stderr: "" },
      "git rev-parse": { status: 0, stdout: `${head}\n`, stderr: "" },
    });
    const res = runPrepareDispatch(
      ["critic-round", "prepare", "--root", repo, "--auto", "--model-id", "claude-sonnet-4-6", "--effort", "xhigh", "--route-id", "session-critic", "--adapter", "session-functional-equivalent", "--provider", "anthropic"],
      {
        exists: (p) => memory.exists(p) || existsSync(p),
        mkdir: memory.mkdir,
        writeFile: memory.writeFile,
        rename: memory.rename,
        readFile: (p, enc) => (memory.exists(p) ? memory.readFile(p, enc) : readFileSync(p, enc)),
        env: K_ENV.claude,
        runCommand: (exe, argv) => (exe === "git" ? spawnSync("git", ["-C", repo, ...argv], { encoding: "utf8" }) : steps.runCommand(exe, argv)),
        admitCli: () => ({ exitCode: 0, output: { status: "admitted" } }),
      },
    );
    assert.equal(res.status, "ready", JSON.stringify(res));
    const preflightCall = steps.calls.find((c) => c.key === "critic-dispatch-preflight.mjs");
    assert.ok(preflightCall);
    assert.equal(preflightCall.argv[preflightCall.argv.indexOf("--spec") + 1], "specs/feat-auto/spec.md");
    assert.equal(preflightCall.argv[preflightCall.argv.indexOf("--base") + 1], base);
    assert.equal(preflightCall.argv[preflightCall.argv.indexOf("--candidate") + 1], head);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test("C107-M1: prepareCriticDispatch --label on Round 1 feature/epic profile auto-runs verify-evidence-producer --mode critic, passes --full-verify, registers both, includes verifyOut in commitPaths and on rerun", () => {
  const verifyOut = "specs/f/evidence/suite-verify.json";
  const diagOut = "specs/f/evidence/suite.json";
  const diagLog = "specs/f/evidence/suite.log";
  const manifest = "specs/f/lifecycle.json";
  const featureState = JSON.stringify({ activeFeature: { id: "f" }, planSubmission: { profile: "feature", featureId: "f", specPath: "specs/f/spec.md" } });
  const epicState = JSON.stringify({ activeFeature: { id: "f" }, planSubmission: { profile: "epic", featureId: "f", specPath: "specs/f/spec.md" } });
  const miniState = JSON.stringify({ activeFeature: { id: "f" }, planSubmission: { profile: "mini", featureId: "f", specPath: "specs/f/spec.md" } });

  for (const [profileLabel, stateText] of [["feature", featureState], ["epic", epicState]]) {
    const steps = stub({
      "git log": { status: 0, stdout: "\n", stderr: "" },
      "verify-evidence-producer.mjs": ok({ status: "passed" }),
      "critic-diagnostic-evidence.mjs": ok({ path: diagOut }),
      "register-feature-package.mjs": ok({ status: "registered", commitPaths: [manifest] }),
      "commit-pipeline-owned.mjs": no({ status: "refused", code: "CPO-FOREIGN-CHANGES" }),
    });
    const res = prepareCriticDispatch(CRITIC, {
      mkdir: () => {}, writeFile: () => {},
      exists: (p) => String(p).endsWith("project/pipeline-state.json") || String(p).endsWith("specs/f/lifecycle.json"),
      readFile: (p) => (String(p).endsWith("pipeline-state.json") ? stateText : JSON.stringify({ artifacts: [] })),
      runCommand: steps.runCommand,
    });
    assert.equal(res.status, "commit-required", `${profileLabel}: ${JSON.stringify(res)}`);
    const verifyCall = steps.calls.find((c) => c.key === "verify-evidence-producer.mjs");
    assert.ok(verifyCall, `${profileLabel}: verify-evidence-producer.mjs must run`);
    assert.deepEqual(verifyCall.argv.slice(1), ["--root", ROOT, "--mode", "critic", "--base", CANDIDATE, "--commit", CANDIDATE, "--out", verifyOut]);
    const diagCall = steps.calls.find((c) => c.key === "critic-diagnostic-evidence.mjs");
    assert.ok(diagCall, `${profileLabel}: critic-diagnostic-evidence.mjs must run`);
    assert.equal(diagCall.argv[diagCall.argv.indexOf("--full-verify") + 1], verifyOut);
    const regCalls = steps.calls.filter((c) => c.key === "register-feature-package.mjs");
    assert.ok(regCalls.some((c) => c.argv.includes("--add-verify-evidence") && c.argv.includes(verifyOut)), `${profileLabel}: registers verifyOut`);
    assert.ok(regCalls.some((c) => c.argv.includes("--add-diagnostic-evidence") && c.argv.includes(diagOut)), `${profileLabel}: registers diagOut`);
    assert.ok(res.commitPaths.includes(verifyOut), `${profileLabel}: commitPaths includes verifyOut`);
    assert.ok(res.commitPaths.includes(diagOut) && res.commitPaths.includes(diagLog) && res.commitPaths.includes(manifest));
  }

  // Rerun after evidence-only commit passes committed verifyOut alongside out to preflight
  const rerunSteps = stub({
    "git log": { status: 0, stdout: `${"d".repeat(40)}\n`, stderr: "" },
    "critic-dispatch-preflight.mjs": ok(PACKET_READY),
    "git rev-list": REV_LIST,
  });
  const rerunRes = prepareCriticDispatch(CRITIC, {
    mkdir: () => {}, writeFile: () => {},
    exists: (p) => !String(p).endsWith("finalization-request.json"),
    readFile: (p) => (String(p).endsWith("pipeline-state.json") ? featureState : String(p).endsWith("lifecycle.json") ? JSON.stringify({ artifacts: [] }) : SAME_CANDIDATE),
    runCommand: rerunSteps.runCommand,
  });
  assert.equal(rerunRes.status, "ready", JSON.stringify(rerunRes));
  const pfArgv = rerunSteps.calls.find((c) => c.key === "critic-dispatch-preflight.mjs").argv;
  assert.ok(pfArgv.includes(diagOut) && pfArgv.includes(verifyOut), "rerun passes both out and committed verifyOut to preflight");

  // Mini profile stays exempt
  const miniSteps = stub({
    "git log": { status: 0, stdout: "\n", stderr: "" },
    "critic-diagnostic-evidence.mjs": ok({ path: diagOut }),
    "register-feature-package.mjs": ok({ status: "registered", commitPaths: [manifest] }),
    "commit-pipeline-owned.mjs": no({ status: "refused", code: "CPO-FOREIGN-CHANGES" }),
  });
  const miniRes = prepareCriticDispatch(CRITIC, {
    mkdir: () => {}, writeFile: () => {},
    exists: (p) => String(p).endsWith("project/pipeline-state.json"),
    readFile: () => miniState,
    runCommand: miniSteps.runCommand,
  });
  assert.equal(miniRes.status, "commit-required");
  assert.equal(miniSteps.calls.some((c) => c.key === "verify-evidence-producer.mjs"), false, "mini profile must not auto-run verify-evidence-producer");

  // Round 2 lineage, priorCritic, deltaRequest, allowMissingVerify, or passing mode=critic verify already in evidencePaths stay exempt
  for (const [exemptLabel, extraInput, manifestArtifacts] of [
    ["allowMissingVerify", { allowMissingVerify: true }, []],
    ["priorCritic", { priorCritic: "specs/f/evidence/r1-critic.json" }, []],
    ["deltaRequest", { deltaRequest: "specs/f/evidence/delta-req.json" }, []],
    ["round2Lineage", {}, [{ class: "candidate-evidence", path: "specs/f/evidence/critic-lineage-abc.json" }]],
    ["existingVerify", { evidence: ["specs/f/evidence/existing-verify.json"] }, []],
  ]) {
    const exSteps = stub({
      "git log": { status: 0, stdout: "\n", stderr: "" },
      "critic-diagnostic-evidence.mjs": ok({ path: diagOut }),
      "register-feature-package.mjs": ok({ status: "registered", commitPaths: [manifest] }),
      "commit-pipeline-owned.mjs": no({ status: "refused", code: "CPO-FOREIGN-CHANGES" }),
    });
    const exRes = prepareCriticDispatch({ ...CRITIC, ...extraInput }, {
      mkdir: () => {}, writeFile: () => {},
      exists: (p) => String(p).endsWith("project/pipeline-state.json") || String(p).endsWith("lifecycle.json") || String(p).endsWith("existing-verify.json"),
      readFile: (p) => (String(p).endsWith("pipeline-state.json")
        ? featureState
        : String(p).endsWith("existing-verify.json")
          ? JSON.stringify({ schema: "pipeline.verify-evidence.v0", mode: "critic", exitCode: 0, candidate: { commit: CANDIDATE } })
          : JSON.stringify({ artifacts: manifestArtifacts })),
      runCommand: exSteps.runCommand,
    });
    assert.equal(exRes.status, "commit-required", exemptLabel);
    assert.equal(exSteps.calls.some((c) => c.key === "verify-evidence-producer.mjs"), false, `${exemptLabel}: must not auto-run verify-evidence-producer`);
  }
});

test("C109 (B5): prepareDesignReviewDispatch writes *.agy-request.json and emits requestPath + prepareCommand on Antigravity", async () => {
  const { prepareDesignReviewDispatch } = await import("./prepare-dispatch.mjs");
  const root = mkdtempSync(join(tmpdir(), "c109-b5-agy-design-"));
  try {
    mkdirSync(join(root, "specs", "demo"), { recursive: true });
    writeFileSync(join(root, "specs", "demo", "prd_demo.md"), "# PRD\n\nProblem and goals.\n");
    writeFileSync(join(root, "specs", "demo", "spec.md"), "# Spec\n\n## Acceptance Criteria\n- AC-1: Works.\n");
    const res = prepareDesignReviewDispatch(
      { root, featureId: "demo", prdPath: "specs/demo/prd_demo.md", specPath: "specs/demo/spec.md" },
      {
        env: { ANTIGRAVITY_AGENT: "1" },
        runCommand: (_exe, argv) => {
          if (argv.includes("HEAD")) return { status: 0, stdout: `${"a".repeat(40)}\n`, stderr: "" };
          if (argv.some((a) => String(a).endsWith("^{tree}"))) return { status: 0, stdout: `${"b".repeat(40)}\n`, stderr: "" };
          return { status: 0, stdout: "", stderr: "" };
        },
      },
    );
    assert.equal(res.status, "ready", JSON.stringify(res));
    assert.equal(res.next.requestPath, res.briefing.replace(/\.briefing\.md$/u, ".agy-request.json"));
    assert.match(res.next.prepareCommand, /antigravity-native-dispatch-prepare\.mjs prepare --root .* --request .*\.agy-request\.json$/u);
    const reqJson = JSON.parse(readFileSync(join(root, res.next.requestPath), "utf8"));
    assert.equal(reqJson.TypeName, "readiness-reviewer");
    assert.equal(reqJson.Model, "flash", "C111-AGY-1: generated Antigravity readiness request must set Model so antigravity-native-dispatch-prepare does not refuse DISPATCH-MODEL-MISSING");
    assert.equal(res.next.Model, "flash");
    const { evaluateDispatchModel } = await import("../lib/dispatch-model-enforcement.mjs");
    assert.equal(evaluateDispatchModel({ root, runner: "antigravity", subagentType: reqJson.TypeName, model: reqJson.Model }).ok, true);
    assert.equal(reqJson.packets[0].role, "readiness-reviewer");
    assert.equal(reqJson.packets[0].candidate.commit, "a".repeat(40));
    assert.equal(reqJson.packets[0].candidate.tree, "b".repeat(40));
    assert.deepEqual(reqJson.packets[0].requiredPaths, ["specs/demo/prd_demo.md", "specs/demo/spec.md"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("C109 (CL-3): critic-round prepare forwards --model-id and --effort to preflight as --critic-model/--critic-effort and blocks before admit on CDP-CRITIC-HIGH-RISK-NO-ZONE", () => {
  const { result, steps } = kPrepare(["--model-id", "claude-opus-5-5", "--effort", "xhigh", ...K_ROUTE]);
  assert.equal(result.status, "ready", JSON.stringify(result.stop ?? result));
  const pf = steps.calls.find((c) => c.key === "critic-dispatch-preflight.mjs");
  assert.ok(pf, "preflight must be invoked");
  assert.equal(pf.argv[pf.argv.indexOf("--critic-model") + 1], "claude-opus-5-5");
  assert.equal(pf.argv[pf.argv.indexOf("--critic-effort") + 1], "xhigh");

  const memory = memoryFs();
  const refusedSteps = stub({
    "critic-dispatch-preflight.mjs": no({ status: "refused", code: "CDP-CRITIC-HIGH-RISK-NO-ZONE", reason: "No critical zone touched for Opus" }, 1),
  });
  let admitCalled = false;
  const refused = runPrepareDispatch(
    ["critic-round", "prepare", ...K_BASE_FLAGS, "--model-id", "claude-opus-5-5", "--effort", "high", ...K_ROUTE],
    { exists: memory.exists, mkdir: memory.mkdir, writeFile: memory.writeFile, rename: memory.rename, readFile: memory.readFile, env: K_ENV.claude, runCommand: refusedSteps.runCommand, admitCli: () => { admitCalled = true; return { exitCode: 0, output: { status: "admitted" } }; } },
  );
  const refusedPf = refusedSteps.calls.find((c) => c.key === "critic-dispatch-preflight.mjs");
  assert.equal(refusedPf.argv[refusedPf.argv.indexOf("--critic-model") + 1], "claude-opus-5-5");
  assert.equal(refusedPf.argv[refusedPf.argv.indexOf("--critic-effort") + 1], "high");
  assert.equal(refused.status, "stopped");
  assert.equal(refused.stop.code, "CDP-CRITIC-HIGH-RISK-NO-ZONE");
  assert.equal(admitCalled, false, "must stop before admitting any packet");
});

test("C109 (CL-14): CLI <verb> --help and critic-round [prepare|close] --help print usage and exit 0", () => {
  for (const args of [["critic-round", "--help"], ["critic-round", "prepare", "--help"], ["critic-round", "close", "-h"], ["goldfish", "--help"]]) {
    const run = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });
    assert.equal(run.status, 0, `${args.join(" ")}: ${run.stderr}`);
    assert.equal(run.stdout, PREPARE_DISPATCH_HELP);
  }
});

test("C110 (W3-A): PREP-WAVE-EMPTY names non-*.package.json files in --dir and Claude design-review emits verbatim prompt note", (t) => {
  const emptyWithOtherJson = waveRun(["--dir", WAVE_DIR], { readDir: () => ["corrA.json", "corrB.json", "notes.txt"] });
  assert.equal(emptyWithOtherJson.status, "stopped");
  assert.equal(emptyWithOtherJson.stop.code, "PREP-WAVE-EMPTY");
  assert.match(emptyWithOtherJson.stop.reason, /holds no \*\.package\.json file \(found 2 other \.json file\(s\): corrA\.json, corrB\.json\)/u);
  assert.match(emptyWithOtherJson.stop.repair, /rename each package file in that directory to \*\.package\.json/u);
  assert.match(emptyWithOtherJson.stop.repair, /goldfish --package <file>/u);

  const emptyNoJson = waveRun(["--dir", WAVE_DIR], { readDir: () => ["notes.txt"] });
  assert.equal(emptyNoJson.stop.code, "PREP-WAVE-EMPTY");
  assert.equal(emptyNoJson.stop.reason, `${WAVE_DIR} holds no *.package.json file`);

  const repo = mkdtempSync(join(tmpdir(), "c110-w3a-claude-design-"));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  mkdirSync(join(repo, "specs", "demo"), { recursive: true });
  writeFileSync(join(repo, "specs", "demo", "prd_demo.md"), "# PRD\n\nProblem and goals.\n");
  writeFileSync(join(repo, "specs", "demo", "spec.md"), "# Spec\n\n## Acceptance Criteria\n- AC-1: Works.\n");
  const drClaude = runPrepareDispatch(
    ["design-review", "--root", repo, "--feature", "demo", "--prd", "specs/demo/prd_demo.md", "--spec", "specs/demo/spec.md", "--model-id", "claude-sonnet-5-5"],
    { env: { CLAUDECODE: "1" } },
  );
  assert.equal(drClaude.status, "ready", JSON.stringify(drClaude));
  assert.equal(drClaude.next.tool, "Agent");
  assert.match(drClaude.next.note, /VERBATIM as the Agent prompt/u);
  assert.match(drClaude.next.note, /never paraphrase into a file pointer/u);
});

test("C110 (W3-B): missing --registration-commit with --successor-of keeps CDP-ARGUMENT message and emits actionable --label repair", async () => {
  const { parseCriticDispatchPreflightArgs, criticDispatchPreflightRefusalLine } = await import("./critic-dispatch-preflight.mjs");
  let err = null;
  try {
    parseCriticDispatchPreflightArgs([
      "--root", "/nonexistent-root",
      "--spec", "specs/feat-b/spec.md",
      "--base", "a".repeat(40),
      "--candidate", "b".repeat(40),
      "--successor-of", "feat-a",
    ]);
  } catch (caught) { err = caught; }
  assert.ok(err !== null && err.code === "CDP-ARGUMENT", `expected CDP-ARGUMENT, got ${err}`);
  assert.equal(err.message, "An exact registration commit is required: --registration-commit <full 40-hex commit id>.");
  const payload = JSON.parse(criticDispatchPreflightRefusalLine(err));
  assert.equal(payload.code, "CDP-ARGUMENT");
  assert.equal(payload.reason, "An exact registration commit is required: --registration-commit <full 40-hex commit id>.");
  assert.match(payload.repair, /--label <name> -- <check command>/u);
  assert.match(payload.repair, /--registration-commit <full 40-hex commit id>/u);
});

test("C110-W5-2: browser-evidence-preflight returns typed BEP-LOOPBACK-LISTEN-EPERM on loopback bind EPERM across all three startServerFn sites and browser-verifier templates name require_escalated", async (t) => {
  const { runBrowserSmokeProbe, runSystemBrowserSmoke } = await import("./browser-evidence-preflight.mjs");
  const repo = mkdtempSync(join(tmpdir(), "c110-w5-2-bep-"));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  writeFileSync(join(repo, "index.html"), "<!doctype html><title>Demo</title><body>ok</body>\n");
  const epermErr = Object.assign(new Error("listen EPERM: operation not permitted 127.0.0.1"), { code: "EPERM" });
  const failEperm = async () => { throw epermErr; };
  const failOther = async () => { throw new Error("socket boom"); };
  const fakeSys = () => ({ available: true, kind: "chrome", executable: "/usr/bin/chromium" });

  const pwRes = await runBrowserSmokeProbe({ rootDir: repo, smokeDir: ".", entry: "index.html" }, { preflightFn: () => ({ status: "ready" }), startServerFn: failEperm });
  assert.equal(pwRes.status, "unavailable");
  assert.equal(pwRes.code, "BEP-LOOPBACK-LISTEN-EPERM");
  assert.equal(pwRes.exitCode, 1);
  assert.match(pwRes.detail, /require_escalated/u);

  const fbRes = await runBrowserSmokeProbe({ rootDir: repo, smokeDir: ".", entry: "index.html" }, { preflightFn: () => ({ status: "unavailable", code: "BEP-NO-PW" }), detectSystemBrowserFn: fakeSys, startServerFn: failEperm });
  assert.equal(fbRes.code, "BEP-LOOPBACK-LISTEN-EPERM");
  assert.equal(fbRes.observedEvidence, "system-browser-smoke");

  const repRes = await runSystemBrowserSmoke({ rootDir: repo, smokeDir: ".", entry: "index.html", reportPath: "evidence/smoke.md" }, { detectSystemBrowserFn: fakeSys, startServerFn: failEperm });
  assert.equal(repRes.code, "BEP-LOOPBACK-LISTEN-EPERM");
  assert.equal(repRes.reportPath, "evidence/smoke.md");

  const otherRes = await runBrowserSmokeProbe({ rootDir: repo, smokeDir: ".", entry: "index.html" }, { preflightFn: () => ({ status: "ready" }), startServerFn: failOther });
  assert.equal(otherRes.code, "BEP-LOOPBACK-SERVER-FAILED");

  const vendored = readFileSync(fileURLToPath(new URL("../templates/prompts/browser-verifier.md", import.meta.url)), "utf8");
  const canonical = readFileSync(fileURLToPath(new URL("../../../templates/prompts/browser-verifier.md", import.meta.url)), "utf8");
  assert.equal(vendored, canonical);
  assert.match(vendored, /On Codex: run `browser-evidence-preflight\.mjs --smoke-dir \.\.\.` with `sandbox_permissions: "require_escalated"`/u);
});

test("C111-5 and C111-6: dispatch-record-write --help exits 0, parseArchitectureDesign names draft marker and REPLACE field, CLOSE-README-SKELETON warns against document:README.md, and critic-review SKILL names --auto", async (t) => {
  const drwScript = fileURLToPath(new URL("./dispatch-record-write.mjs", import.meta.url));
  for (const flag of ["--help", "-h"]) {
    const res = spawnSync(process.execPath, [drwScript, flag], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    assert.equal(res.status, 0, `${flag} stderr=${res.stderr}`);
    assert.match(res.stdout, /^usage: dispatch-record-write\.mjs --root <path>/u);
    assert.match(res.stdout, /pipeline\.dispatch-attested-request\.v1/u);
    assert.match(res.stdout, /pipeline\.critic-disposition-addendum\.v1/u);
    assert.equal(res.stderr, "");
  }

  const { parseArchitectureDesign } = await import("../lib/architecture-design.mjs");
  const sampleDesign = (resp) => JSON.stringify({ schema: "pipeline.architecture-design.v1", modules: [{ id: "core", responsibility: resp }] });
  const catchErr = (prd) => { try { parseArchitectureDesign(prd); return null; } catch (error) { return error; } };
  const draftOnly = catchErr(`<!-- DRAFT TEMPLATE: remove -->\n\`\`\`pipeline-architecture-design\n${sampleDesign("real")}\n\`\`\`\n`);
  assert.equal(draftOnly?.message, "ARCHITECTURE-DESIGN-AUTHORING-INCOMPLETE");
  assert.equal(draftOnly?.field, "prd");
  assert.match(draftOnly?.expected ?? "", /<!-- DRAFT TEMPLATE:/u);
  const both = catchErr(`<!-- DRAFT TEMPLATE: remove -->\n\`\`\`pipeline-architecture-design\n${sampleDesign("REPLACE: fill")}\n\`\`\`\n`);
  assert.equal(both?.message, "ARCHITECTURE-DESIGN-AUTHORING-INCOMPLETE");
  assert.equal(both?.field, "prd");
  assert.match(both?.expected ?? "", /modules\[0\]\.responsibility/u);
  const replaceOnly = catchErr(`# PRD\n\`\`\`pipeline-architecture-design\n${sampleDesign("REPLACE: fill")}\n\`\`\`\n`);
  assert.equal(replaceOnly?.message, "ARCHITECTURE-DESIGN-AUTHORING-INCOMPLETE");
  assert.equal(replaceOnly?.field, "modules[0].responsibility");
  assert.equal(replaceOnly?.rejectedValue, "REPLACE");

  const { readmeSkeletonCloseGate } = await import("./finish-feature-support.mjs");
  const repo = mkdtempSync(join(tmpdir(), "c111-6-readme-"));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  writeFileSync(join(repo, "AGENTS.md"), "# Project\n\nKeep README.md current.\n");
  writeFileSync(join(repo, "README.md"), "# Demo\n\n## How to start\n\nNot filled yet.\n\n## How to test\n\nNot filled yet.\n");
  const gate = readmeSkeletonCloseGate({ root: repo, state: { planSubmission: { profile: "feature" } }, rerun: "finish-feature.mjs --one-shot" });
  assert.equal(gate?.code, "CLOSE-README-SKELETON");
  assert.match(gate?.repair ?? "", /command:<verifyImpact-id>/u);
  assert.match(gate?.repair ?? "", /document:README\.md/u);

  const skill = readFileSync(fileURLToPath(new URL("../skills/critic-review/SKILL.md", import.meta.url)), "utf8");
  assert.match(skill, /prepare-dispatch\.mjs critic-round prepare --root <root> --auto --model-id <id>/u);
});

test("C112 (CL111-3/AGY111-1/CX111-1): hasRegisteredCriticRound skips .log files, CDP-EVIDENCE-REQUIRED emits --delta on round 2+, and passAction differentiates epic vs feature minors", (t) => {
  const root = mkdtempSync(join(tmpdir(), "c112-critic-round-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "specs", "feat", "evidence"), { recursive: true });
  writeFileSync(join(root, "specs", "feat", "spec.md"), "# spec\n");
  writeFileSync(join(root, "specs", "feat", "evidence", "r1.log"), "command: npm test\n--- stdout ---\npass\n");
  writeFileSync(join(root, "specs", "feat", "evidence", "r1-lineage.json"), JSON.stringify({ course: { reviewRound: 1 } }));
  writeFileSync(join(root, "specs", "feat", "lifecycle.json"), JSON.stringify({
    artifacts: [
      { class: "candidate-evidence", path: "specs/feat/evidence/r1.log" },
      { class: "candidate-evidence", path: "specs/feat/evidence/r1-lineage.json" },
    ],
  }));
  const labelStop = runPrepareDispatch(["critic", "--root", root, "--spec", "specs/feat/spec.md", "--base", "a".repeat(40), "--candidate", "b".repeat(40), "--label", "r2", "--", "node", "--version"], {});
  assert.equal(labelStop.status, "stopped");
  assert.equal(labelStop.stop?.code, "CCA-REQUESTED-MODE");
  const evStop = runPrepareDispatch(["critic-round", "prepare", "--root", root, "--spec", "specs/feat/spec.md", "--base", "a".repeat(40), "--candidate", "b".repeat(40), ...K_CLAUDE], {
    env: K_ENV.claude,
    runCommand: () => ({ status: 2, stdout: JSON.stringify({ status: "refused", code: "CDP-EVIDENCE-REQUIRED", reason: "need evidence" }), stderr: "" }),
  });
  assert.equal(evStop.status, "stopped");
  assert.match(evStop.nextActions?.[0]?.command ?? "", /--delta --delta-input <scratch\/delta-input\.json> --label <evidence name> --commit --/u);
  const kBase = kClose();
  t.after(() => kBase.cleanup());
  const kEpic = kClose({ verdict: { ...kBase.verdict, findings: [{ severity: "minor", gap: "n", risk: "low", evidence: "a.mjs:1", spec_ref: "AC-1" }], pass: true } });
  t.after(() => kEpic.cleanup());
  mkdirSync(join(kEpic.root, "project"), { recursive: true });
  writeFileSync(join(kEpic.root, "project", "pipeline-state.json"), JSON.stringify({ planSubmission: { profile: "epic" } }));
  const rEpic = kEpic.run(["--message-file", "scratch/message.txt", "--allow-caller-authored-fallback"]);
  assert.match(rEpic.passAction ?? "", /epic profile.*render-signing-request --kind residual-acceptance/u);
});

test("C114 P0-1: untracked onboarding/runtime scaffold files trigger PREP-UNTRACKED-SCAFFOLD-BEFORE-CRITIC in prepareCriticDispatch and propagate through critic-round prepare", async (t) => {
  const { untrackedOnboardingScaffoldWarning } = await import("../lib/finish-feature-close-messages.mjs");
  const warned = untrackedOnboardingScaffoldWarning({
    root: "/repo",
    runner: () => ({ status: 0, stdout: "?? .claude/settings.json\n?? .codex/config.toml\n?? telemetry/costs.md\n?? notes.txt\n", stderr: "" }),
  });
  assert.equal(warned?.code, "PREP-UNTRACKED-SCAFFOLD-BEFORE-CRITIC");
  assert.match(warned.message, /git add -- \.claude\/settings\.json \.codex\/config\.toml telemetry\/costs\.md/u);
  assert.match(warned.message, /VEP-CVL-CARRY-CONTENT-CHANGED/u);
  assert.equal(untrackedOnboardingScaffoldWarning({
    root: "/repo",
    runner: () => ({ status: 0, stdout: " M .claude/settings.json\n?? notes.txt\n", stderr: "" }),
  }), null, "tracked files and foreign untracked files do not trigger the onboarding scaffold warning");

  const repo = mkdtempSync(join(tmpdir(), "c114-scaffold-warn-"));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  writeFileSync(join(repo, "README.md"), "# App\n\nRun `npm start`.\n");
  mkdirSync(join(repo, "specs/feat/evidence"), { recursive: true });
  writeFileSync(join(repo, "specs/feat/spec.md"), "# spec\n");
  const runCmd = (exe, argv) => {
    if (exe !== "git" && basename(argv[0]) === "critic-dispatch-preflight.mjs") return ok(PACKET_READY);
    if (argv[0] === "status") return { status: 0, stdout: "?? .claude/settings.json\n?? .codex/config.toml\n", stderr: "" };
    if (argv[0] === "rev-parse") return { status: 0, stdout: `${CANDIDATE}\n`, stderr: "" };
    if (argv[0] === "rev-list") return REV_LIST;
    return { status: 1, stdout: "", stderr: "" };
  };
  const prep = prepareCriticDispatch(
    { root: repo, spec: "specs/feat/spec.md", base: BASE, candidate: CANDIDATE, evidence: ["specs/feat/evidence/suite.json"] },
    { runCommand: runCmd, readTemplate: () => TEMPLATE },
  );
  assert.equal(prep.status, "ready");
  assert.ok(prep.warnings?.some((w) => w.code === "PREP-UNTRACKED-SCAFFOLD-BEFORE-CRITIC"), JSON.stringify(prep.warnings));
});




