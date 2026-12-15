// SPDX-License-Identifier: SUL-1.0
/**
 * AC-164 (fresh bounded attempt): the sanctioned recover command lands an uncommitted Goldfish result as ONE
 * orchestrator commit whose message points at the stop failure. Fixtures build a throwaway git repository with a
 * pending state and a stop-failure record in the shapes the finalizer writes. Suite name for registration (an
 * Elephant step in a consolidated slice): goldfish-host-commit-recover.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { isSanctionedLifecycleCommand } from "../lib/guard/command-catalogue.mjs";
import { writeNativeGoldfishStopOutcome } from "../lib/native-goldfish-stop-outcome.mjs";
import { apply, parseArgs } from "./goldfish-host-commit-recover.mjs";
import { waitForHostCommit } from "./wait-host-commit.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const script = join(here, "goldfish-host-commit-recover.mjs");
const DISPATCH = "C18-1B-FIXTURE";
const STOP_FILE = "stop-failure-0123456789abcdef0123456789abcdef.json";

const git = (cwd, ...args) => {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};

function fixture({ pending = true, stop = true, stopOver = {} } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "ghcr-")));
  git(root, "init", "-q");
  git(root, "config", "user.name", "Fixture");
  git(root, "config", "user.email", "fixture@example.invalid");
  git(root, "config", "commit.gpgsign", "false");
  mkdirSync(join(root, "allowed"), { recursive: true });
  writeFileSync(join(root, "allowed", "x.txt"), "one\n");
  writeFileSync(join(root, "other.txt"), "one\n");
  git(root, "add", "--", "allowed/x.txt", "other.txt");
  git(root, "commit", "-q", "-m", "base");
  const head = git(root, "rev-parse", "HEAD");
  // The Goldfish result: one tracked path modified, one new, and an unrelated tracked file dirty.
  writeFileSync(join(root, "allowed", "x.txt"), "two\n");
  writeFileSync(join(root, "allowed", "new.txt"), "new\n");
  writeFileSync(join(root, "other.txt"), "dirty\n");
  const common = join(root, ".git", "agent-pipeline", "run");
  if (pending) {
    const dir = join(common, "native-goldfish-host-commit");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "pending-claude-aaaaaaaa.json"), `${JSON.stringify({
      schema: "pipeline.native-goldfish-host-state.v1", runner: "claude", sessionId: "s1", toolUseId: "toolu_1",
      binding: { dispatchId: DISPATCH, candidateCommit: head, allowedPaths: ["allowed/x.txt", "allowed/new.txt"] } }, null, 2)}\n`);
  }
  if (stop) {
    const dir = join(common, "native-goldfish-host-diagnostics");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, STOP_FILE), `${JSON.stringify({
      schema: "pipeline.native-goldfish-host-stop-failure.v1", dispatchId: DISPATCH, toolUseId: "toolu_1", status: "recovery-required",
      code: "NGHF-FIXTURE-CODE", stage: null, reason: null, commit: null, observedAt: "2026-11-02T10:00:00.000Z", ...stopOver })}\n`);
  }
  return { root, head };
}

const run = (root, verb, ...rest) => {
  const r = spawnSync(process.execPath, [script, verb, "--root", root, ...rest], { cwd: root, encoding: "utf8" });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* asserted by callers */ }
  return { status: r.status, json, stderr: r.stderr };
};
const commitCount = (root) => Number(git(root, "rev-list", "--count", "HEAD"));
const cleanup = (root) => rmSync(root, { recursive: true, force: true });

test("plan: ready with the exact paths, the stop-failure pointer and a zero-effect read", () => {
  const { root, head } = fixture();
  try {
    const { status, json } = run(root, "plan");
    assert.equal(status, 0);
    assert.equal(json.schema, "pipeline.goldfish-host-commit-recover-plan.v1");
    assert.equal(json.status, "ready");
    assert.equal(json.dispatchId, DISPATCH);
    assert.equal(json.candidateCommit, head);
    assert.deepEqual(json.paths, ["allowed/new.txt", "allowed/x.txt"]);
    assert.deepEqual(json.stopFailure, { file: STOP_FILE, code: "NGHF-FIXTURE-CODE" });
    assert.deepEqual(json.refusals, []);
    assert.ok(json.next.includes("apply") && json.next.includes("--expect-sha256"));
    assert.equal(git(root, "rev-parse", "HEAD"), head);
    assert.equal(existsSync(join(root, "scratch", "commit-msg", `${DISPATCH}.txt`)), false);
  } finally { cleanup(root); }
});

test("apply: exactly one commit, three trailers last, pointer to the stop failure, unrelated dirt untouched", () => {
  const { root, head } = fixture();
  try {
    const plan = run(root, "plan").json;
    const digest = plan.next[plan.next.indexOf("--expect-sha256") + 1];
    const applied = run(root, "apply", "--dispatch-id", DISPATCH, "--expect-sha256", digest);
    assert.equal(applied.status, 0, applied.stderr + JSON.stringify(applied.json));
    assert.equal(commitCount(root), 2);
    assert.equal(git(root, "rev-parse", "HEAD~1"), head);
    assert.deepEqual(git(root, "show", "--name-only", "--format=", "HEAD").split("\n").sort(), ["allowed/new.txt", "allowed/x.txt"]);
    assert.equal(git(root, "status", "--porcelain", "--", "other.txt"), "M other.txt");
    const message = git(root, "log", "-1", "--format=%B");
    const paragraphs = message.split(/\n\n+/u);
    assert.deepEqual(paragraphs.at(-1).split("\n"), ["AI-Assisted: true", `Dispatch: ${DISPATCH} (goldfish)`, "Commit-Act: orchestrator"]);
    assert.ok(message.includes(STOP_FILE) && message.includes("NGHF-FIXTURE-CODE"), message);
    assert.equal(readFileSync(join(root, "scratch", "commit-msg", `${DISPATCH}.txt`), "utf8").includes("Commit-Act: orchestrator"), true);
  } finally { cleanup(root); }
});

test("C67-TN1B: plan names the registry member retire, and apply reports it beside the commit (a repository without a registry retires nothing and the commit stands)", () => {
  const { root } = fixture();
  try {
    const planned = run(root, "plan").json;
    assert.match(String(planned.memberRetire), /retire-settled-members --dispatch-id/u);
    const applied = run(root, "apply", "--dispatch-id", DISPATCH, "--expect-sha256", planned.next[planned.next.indexOf("--expect-sha256") + 1]);
    assert.equal(applied.status, 0, applied.stderr + JSON.stringify(applied.json));
    assert.equal(applied.json.status, "committed"); assert.equal(commitCount(root), 2, "the commit stands");
    assert.equal(applied.json.memberRetire?.status, "nothing-to-retire", JSON.stringify(applied.json.memberRetire));
  } finally { cleanup(root); }
});

test("K-32: a framework route folder ([...slug], (group)) lands literally; a sibling a glob would match is not committed", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "ghcr-k32-")));
  try {
    git(root, "init", "-q");
    git(root, "config", "user.name", "Fixture");
    git(root, "config", "user.email", "fixture@example.invalid");
    git(root, "config", "commit.gpgsign", "false");
    writeFileSync(join(root, "README.md"), "base\n");
    git(root, "add", "--", "README.md");
    git(root, "commit", "-q", "-m", "base");
    const head = git(root, "rev-parse", "HEAD");
    const route = "src/app/(payload)/cms-api/[...slug]/route.ts";
    const sibling = "src/app/(payload)/cms-api/s/route.ts"; // `[...slug]` read as a glob matches the folder `s`
    for (const path of [route, sibling]) { mkdirSync(join(root, dirname(path)), { recursive: true }); writeFileSync(join(root, path), "export {};\n"); }
    const dir = join(root, ".git", "agent-pipeline", "run", "native-goldfish-host-commit");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "pending-claude-aaaaaaaa.json"), `${JSON.stringify({
      schema: "pipeline.native-goldfish-host-state.v1", runner: "claude", sessionId: "s1", toolUseId: "toolu_1",
      binding: { dispatchId: DISPATCH, candidateCommit: head, allowedPaths: [route] } }, null, 2)}\n`);
    const plan = run(root, "plan").json;
    assert.equal(plan?.status, "ready", JSON.stringify(plan));
    assert.deepEqual(plan.paths, [route]);
    const applied = run(root, "apply", "--dispatch-id", DISPATCH, "--expect-sha256", plan.next[plan.next.indexOf("--expect-sha256") + 1]);
    assert.equal(applied.status, 0, applied.stderr + JSON.stringify(applied.json));
    assert.deepEqual(git(root, "show", "--name-only", "--format=", "HEAD").split("\n"), [route], "exactly the bracket path, never the sibling");
    assert.equal(git(root, "status", "--porcelain", "--untracked-files=all", "--", "src/app/(payload)/cms-api/s"), `?? ${sibling}`);
  } finally { cleanup(root); }
});

test("K-33: after a whitespace refusal the plan names the flagged files and the .gitattributes route for generated files", () => {
  const { root } = fixture({ stopOver: { code: "NATIVE-HOST-COMMIT-DIFF-CHECK", detail: { reason: "staged-diff-whitespace", condition: "index-restored", paths: ["allowed/new.txt"] } } });
  try {
    const { status, json } = run(root, "plan");
    assert.equal(status, 0, JSON.stringify(json));
    assert.equal(json.status, "ready");
    assert.match(json.diffCheckNote, /in allowed\/new\.txt/u);
    assert.match(json.diffCheckNote, /-whitespace/u);
    assert.match(json.diffCheckNote, /do NOT edit worker product files directly in stage-0/u);
    assert.doesNotMatch(json.diffCheckNote, /correct the whitespace before apply/u);
  } finally { cleanup(root); }
  const plain = fixture();
  try { assert.equal(run(plain.root, "plan").json.diffCheckNote, undefined, "no note for another stop code"); } finally { cleanup(plain.root); }
});

test("GHCR-CAUSE plan: the stop-failure pointer carries the recorded reason and stage, and the detail's own reason when the record has none", () => {
  const recorded = fixture({ stopOver: { stage: "pending-read", reason: "NGHS-PENDING-MISSING" } });
  try {
    assert.deepEqual(run(recorded.root, "plan").json.stopFailure, { file: STOP_FILE, code: "NGHF-FIXTURE-CODE", reason: "NGHS-PENDING-MISSING", stage: "pending-read" });
  } finally { cleanup(recorded.root); }
  const detailed = fixture({ stopOver: { reason: null, detail: { reason: "native-concurrent-unowned-head" } } });
  try {
    const found = run(detailed.root, "plan").json.stopFailure;
    assert.equal(found.reason, "native-concurrent-unowned-head");
    assert.equal(found.file, STOP_FILE);
  } finally { cleanup(detailed.root); }
  const bare = fixture();
  try {
    assert.deepEqual(Object.keys(run(bare.root, "plan").json.stopFailure).sort(), ["code", "file"], "a record without a cause adds no empty cause fields");
  } finally { cleanup(bare.root); }
});

test("GHCR-NO-NATIVE-RESULT: an Antigravity briefing lands only what a taken-over child branch delivered", () => {
  const { root, head } = fixture({ pending: false, stop: false });
  try {
    const briefing = (runner) => `<!-- pipeline-native-goldfish-host-commit: fixture\n${JSON.stringify({
      dispatchId: DISPATCH, runner, agentType: "goldfish-implementor", model: "fixture-model", effort: "medium", rulesetSha: "abc1234", candidateCommit: head,
      allowedPaths: ["allowed/x.txt"], criticDecision: { schema: "pipeline.critic-required-decision.v1" } })}\n-->\n`;
    mkdirSync(join(root, "scratch"), { recursive: true });
    writeFileSync(join(root, "scratch", "handback.txt"), "the Goldfish returned this\n");
    const planFor = (runner) => {
      writeFileSync(join(root, "scratch", "briefing.md"), briefing(runner));
      return run(root, "plan", "--briefing", "scratch/briefing.md", "--handback", "scratch/handback.txt").json;
    };
    assert.equal(planFor("claude").status, "ready", "the check is Antigravity only");
    const refused = planFor("antigravity");
    assert.equal(refused.code, "GHCR-NO-NATIVE-RESULT", JSON.stringify(refused));
    assert.match(refused.refusals[0].next, /agy-native-integrate\.mjs plan\|apply/u);

    const directory = join(root, ".git", "agent-pipeline", "run", "agy-native-integrated");
    mkdirSync(directory, { recursive: true });
    const tip = "a".repeat(40);
    writeFileSync(join(directory, `${tip}.json`), `${JSON.stringify({ schema: "pipeline.agy-native-integrated.v1", branch: "subagent-x", tip, base: head,
      blobs: { "allowed/x.txt": git(root, "hash-object", "--", "allowed/x.txt") } })}\n`);
    assert.equal(planFor("antigravity").status, "ready", "the tree holds exactly what the branch delivered");
    writeFileSync(join(root, "allowed", "x.txt"), "edited after the take-over\n");
    assert.equal(planFor("antigravity").code, "GHCR-NO-NATIVE-RESULT", "an edit after the take-over is not the child's result");
  } finally { cleanup(root); }
});

test("plan without a stop-failure record is ready with stopFailure null and says the stop left no diagnostic", () => {
  const { root } = fixture({ stop: false });
  try {
    const { json } = run(root, "plan");
    assert.equal(json.status, "ready");
    assert.equal(json.stopFailure, null);
    assert.match(json.stopFailureNote, /no diagnostic/u);
  } finally { cleanup(root); }
});

test("refusal: HEAD moved away from the pending candidate", () => {
  const { root, head } = fixture();
  try {
    // QG-04, C28-HOST-COMMIT-RECOVERY (PO decision 2026-11-10): HEAD that moved FORWARD from the candidate is now this command's own recovery route (RHC-1 in
    // orchestrator-commit-record.test.mjs). The intent of this case, a HEAD that is not the candidate and does not descend from it still refuses, is unchanged:
    // the move is now a rewrite of the candidate commit instead of a commit on top of it.
    writeFileSync(join(root, "elsewhere.txt"), "x\n");
    git(root, "add", "--", "elsewhere.txt");
    git(root, "commit", "-q", "--amend", "-m", "elsewhere");
    const moved = git(root, "rev-parse", "HEAD");
    const { status, json } = run(root, "plan");
    assert.equal(status, 2);
    assert.equal(json.status, "refused");
    assert.equal(json.code, "GHCR-HEAD-MOVED");
    assert.ok(json.refusals[0].next.length > 0);
    assert.notEqual(moved, head);
    const applied = run(root, "apply", "--expect-sha256", "0".repeat(64));
    assert.equal(applied.status, 2);
    assert.equal(commitCount(root), 1, "QG-04 restatement: the rewrite replaced the one commit (it used to add a second); the refused apply added none");
  } finally { cleanup(root); }
});

test("refusal: a staged path", () => {
  const { root } = fixture();
  try {
    git(root, "add", "--", "other.txt");
    const { status, json } = run(root, "plan");
    assert.equal(status, 2);
    assert.equal(json.code, "GHCR-STAGED");
    assert.equal(commitCount(root), 1);
  } finally { cleanup(root); }
});

test("refusal: a claimed path outside the briefed allowed paths", () => {
  const { root } = fixture();
  try {
    const { status, json } = run(root, "plan", "--path", "other.txt");
    assert.equal(status, 2);
    assert.equal(json.code, "GHCR-PATH-OUTSIDE-ALLOWED");
    assert.deepEqual(json.paths, []);
  } finally { cleanup(root); }
});

test("refusal: neither pending state nor explicit flags", () => {
  const { root } = fixture({ pending: false, stop: false });
  try {
    const { status, json } = run(root, "plan");
    assert.equal(status, 2);
    assert.equal(json.code, "GHCR-NO-SOURCE");
    assert.match(json.refusals[0].next, /--dispatch-id/u);
  } finally { cleanup(root); }
});

test("explicit flags with absolute and relative paths work with no pending state", () => {
  const { root, head } = fixture({ pending: false });
  try {
    const flags = ["--dispatch-id", DISPATCH, "--allowed-path", join(root, "allowed", "x.txt"), "--allowed-path", "allowed/new.txt",
      "--path", "allowed/x.txt", "--path", join(root, "allowed", "new.txt")];
    const plan = run(root, "plan", ...flags).json;
    assert.equal(plan.status, "ready", JSON.stringify(plan));
    assert.deepEqual(plan.paths, ["allowed/new.txt", "allowed/x.txt"]);
    assert.deepEqual(plan.stopFailure, { file: STOP_FILE, code: "NGHF-FIXTURE-CODE" });
    const digest = plan.next[plan.next.indexOf("--expect-sha256") + 1];
    const applied = run(root, "apply", ...flags, "--expect-sha256", digest);
    assert.equal(applied.status, 0, applied.stderr + JSON.stringify(applied.json));
    assert.equal(git(root, "rev-parse", "HEAD~1"), head);
  } finally { cleanup(root); }
});

test("apply refuses a plan digest mismatch and a missing digest, committing nothing", () => {
  const { root } = fixture();
  try {
    const wrong = run(root, "apply", "--expect-sha256", "f".repeat(64));
    assert.equal(wrong.status, 2);
    assert.equal(wrong.json.code, "GHCR-PLAN-DIGEST-MISMATCH");
    const missing = run(root, "apply");
    assert.equal(missing.status, 2);
    assert.equal(missing.json.code, "GHCR-EXPECT-SHA256-REQUIRED");
    assert.equal(commitCount(root), 1);
  } finally { cleanup(root); }
});

test("guard admits the plain plan command and the exact apply shape, nothing looser", () => {
  const root = realpathSync(resolve(here, "..", "..", ".."));
  const entry = resolve(root, "plugins/pipeline-core/scripts/goldfish-host-commit-recover.mjs");
  const admitted = (args) => isSanctionedLifecycleCommand(`node '${entry}' ${args}`, root);
  assert.equal(admitted(`plan --root '${root}'`), true);
  assert.equal(admitted(`plan --root '${root}' --dispatch-id task-1 --allowed-path a/b.txt --path a/b.txt`), true);
  assert.equal(admitted(`apply --root '${root}' --expect-sha256 ${"a".repeat(64)}`), true);
  // The id form the command exists to serve: briefed dispatch ids are upper case, and plan's printed `next` always carries one.
  assert.equal(admitted(`plan --root '${root}' --dispatch-id C18-1B-HOST-COMMIT-RECOVER --allowed-path a/b.txt`), true);
  assert.equal(admitted(`apply --root '${root}' --dispatch-id C18-1B-HOST-COMMIT-RECOVER --path a/b.txt --expect-sha256 ${"a".repeat(64)}`), true);
  for (const args of [
    "", `plan`, `plan --root '${root}/x'`, `apply --root '${root}'`, `apply --root '${root}' --expect-sha256 nothex`,
    `plan --root '${root}' --expect-sha256 ${"a".repeat(64)}`, `plan --root '${root}' --path ../x`, `plan --root '${root}' --force`,
    `plan --root '${root}' --dispatch-id ../x`, `commit --root '${root}'`,
  ]) assert.equal(admitted(args), false, args);
});

// C33-FR1 (AC-108; T17 (1), T23 (3)): a recovery commit moves HEAD, and a write Goldfish that still runs then fails its own host commit
// with native-concurrent-unowned-head. The recover verb refuses while another dispatch runs and names the rule and the runnable way on.
const OTHER = "C33-OTHER-RUNNING";
const addPending = (root, dispatchId, over = {}, state = {}) => {
  const dir = join(root, ".git", "agent-pipeline", "run", "native-goldfish-host-commit");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `pending-claude-${dispatchId}.json`), `${JSON.stringify({
    schema: "pipeline.native-goldfish-host-state.v1", runner: "claude", sessionId: `s-${dispatchId}`, toolUseId: `toolu_${dispatchId}`, createdAtMs: Date.now(),
    binding: { dispatchId, candidateCommit: git(root, "rev-parse", "HEAD"), allowedPaths: ["allowed/x.txt"], ...over }, ...state })}\n`);
};
const diagnostics = (root) => join(root, ".git", "agent-pipeline", "run", "native-goldfish-host-diagnostics");

test("C33-FR1 T17 (1)/T23 (3): plan and apply refuse while another write Goldfish dispatch runs, name the rule and the wait command, and commit nothing", () => {
  const { root, head } = fixture();
  try {
    addPending(root, OTHER);
    const planned = run(root, "plan", "--dispatch-id", DISPATCH);
    assert.equal(planned.status, 2, JSON.stringify(planned.json));
    assert.equal(planned.json.status, "refused");
    assert.equal(planned.json.code, "GHCR-OTHER-GOLDFISH-RUNNING");
    const [refusal] = planned.json.refusals;
    assert.match(refusal.message, new RegExp(OTHER, "u"));
    assert.match(refusal.message, /native-concurrent-unowned-head/u);
    assert.match(refusal.message, /moves HEAD/u);
    assert.match(refusal.next, /wait-host-commit\.mjs' --root '[^']+' --dispatch C33-OTHER-RUNNING --after \d{4}-\d{2}-\d{2}T[\d:.]+Z/u);
    assert.match(refusal.next, /plan again/u);
    assert.equal(Object.hasOwn(planned.json, "planSha256"), false, "a refused plan carries no digest to apply");
    const applied = run(root, "apply", "--dispatch-id", DISPATCH, "--expect-sha256", "f".repeat(64));
    assert.equal(applied.status, 2);
    assert.equal(applied.json.code, "GHCR-OTHER-GOLDFISH-RUNNING");
    assert.equal(commitCount(root), 1, "no commit was made");
    assert.equal(git(root, "rev-parse", "HEAD"), head);
    assert.equal(existsSync(join(root, "scratch", "commit-msg", `${DISPATCH}.txt`)), false, "no message file was written");
  } finally { cleanup(root); }
});

// C68 D5 (R2/X5): the refusal exists because a landing moves HEAD under a running dispatch of the SAME files. A running dispatch with a disjoint reserved scope
// does not block the landing (its own host commit accepts an ordinary disjoint HEAD advance); an overlapping scope still refuses.
test("C68 D5 R2/X5: a landing is admitted while another dispatch runs with a disjoint reserved scope; an overlapping scope (or a briefed check path of it) still refuses", () => {
  const { root, head } = fixture();
  try {
    addPending(root, OTHER, { allowedPaths: ["elsewhere/y.txt"] });
    const plan = run(root, "plan", "--dispatch-id", DISPATCH);
    assert.equal(plan.status, 0, JSON.stringify(plan.json));
    assert.equal(plan.json.status, "ready");
    const applied = run(root, "apply", "--dispatch-id", DISPATCH, "--expect-sha256", plan.json.planSha256);
    assert.equal(applied.status, 0, JSON.stringify(applied.json));
    assert.equal(commitCount(root), 2, "the landing committed while the disjoint dispatch still runs");
    assert.notEqual(git(root, "rev-parse", "HEAD"), head);
  } finally { cleanup(root); }
  for (const over of [{ allowedPaths: ["allowed/x.txt"] }, { allowedPaths: ["allowed"] },
    { allowedPaths: ["elsewhere/y.txt"], itemDelivery: { checks: [{ path: "elsewhere/y.test.mjs", dependencies: ["allowed/new.txt"] }] } }]) {
    const second = fixture();
    try {
      addPending(second.root, OTHER, over);
      const refused = run(second.root, "plan", "--dispatch-id", DISPATCH);
      assert.equal(refused.json.code, "GHCR-OTHER-GOLDFISH-RUNNING", JSON.stringify(over));
      assert.equal(commitCount(second.root), 1);
    } finally { cleanup(second.root); }
  }
});

test("C33-FR1: a plan that was ready when nothing ran is refused at apply, with its valid digest, once a sibling started; nothing is committed", () => {
  const { root, head } = fixture();
  try {
    const plan = run(root, "plan", "--dispatch-id", DISPATCH).json;
    assert.equal(plan.status, "ready");
    addPending(root, OTHER);
    const applied = run(root, "apply", "--dispatch-id", DISPATCH, "--expect-sha256", plan.planSha256);
    assert.equal(applied.status, 2, JSON.stringify(applied.json));
    assert.equal(applied.json.code, "GHCR-OTHER-GOLDFISH-RUNNING");
    assert.match(applied.json.refusals[0].next, /A pending state that no stop ever ends leaves this reading after six hours/u);
    assert.equal(commitCount(root), 1);
    assert.equal(git(root, "rev-parse", "HEAD"), head);
  } finally { cleanup(root); }
});

test("C33-FR1: the refusal ends as soon as the other dispatch has stopped, and the second action after the landing is the idempotent answer", () => {
  const { root } = fixture();
  try {
    addPending(root, OTHER);
    assert.equal(run(root, "plan", "--dispatch-id", DISPATCH).json.code, "GHCR-OTHER-GOLDFISH-RUNNING");
    // The other dispatch ends: its stop failure is recorded (the same fact the commit guard and the waiter read).
    mkdirSync(diagnostics(root), { recursive: true });
    writeFileSync(join(diagnostics(root), "stop-failure-fedcba9876543210fedcba9876543210.json"), `${JSON.stringify({
      schema: "pipeline.native-goldfish-host-stop-failure.v1", dispatchId: OTHER, status: "recovery-required", code: "NGHF-FIXTURE-OTHER", observedAt: "2026-11-02T10:00:00.000Z" })}\n`);
    const plan = run(root, "plan", "--dispatch-id", DISPATCH).json;
    assert.equal(plan.status, "ready", JSON.stringify(plan));
    const applied = run(root, "apply", "--dispatch-id", DISPATCH, "--expect-sha256", plan.planSha256);
    assert.equal(applied.status, 0, JSON.stringify(applied.json));
    assert.equal(commitCount(root), 2);
    // Another dispatch starts running afterwards: the finished recovery stays an answer, never a refusal.
    addPending(root, "C33-LATE-RUNNING");
    const again = run(root, "plan", "--dispatch-id", DISPATCH);
    assert.equal(again.status, 0, JSON.stringify(again.json));
    assert.equal(again.json.status, "already-recovered");
  } finally { cleanup(root); }
});

test("C33-FR1: a dispatch that is not running does not block the landing (dispatch record, budget checkpoint, own pending state, too old, not a write runner)", () => {
  const { root } = fixture();
  try {
    addPending(root, "C33-HAS-RECORD");
    mkdirSync(join(root, "evidence"), { recursive: true });
    writeFileSync(join(root, "evidence", "dispatch-record-C33-HAS-RECORD.json"), "{}\n");
    addPending(root, "C33-OLD", {}, { createdAtMs: Date.now() - 7 * 3600 * 1000 });
    addPending(root, "C33-AGY", {}, { runner: "antigravity" });
    // A child that stopped at a budget checkpoint awaits a decision and executes nothing: two checkpointed slices must still be landable one after the other.
    addPending(root, "C33-CHECKPOINTED", {}, { createdAtMs: Date.now() - 60_000 });
    mkdirSync(diagnostics(root), { recursive: true });
    writeNativeGoldfishStopOutcome({ commonDir: join(root, ".git"), dispatchId: "C33-CHECKPOINTED", result: { status: "checkpoint-recorded", code: "NGHF-CHECKPOINT-RESERVATION-LIVE", commit: null }, message: "", now: () => new Date() });
    // The dispatch being landed may itself still have a live pending state (it stopped at a checkpoint): it never blocks itself.
    const ownFile = join(root, ".git", "agent-pipeline", "run", "native-goldfish-host-commit", "pending-claude-aaaaaaaa.json");
    writeFileSync(ownFile, JSON.stringify({ ...JSON.parse(readFileSync(ownFile, "utf8")), createdAtMs: Date.now() }));
    const plan = run(root, "plan", "--dispatch-id", DISPATCH);
    assert.equal(plan.status, 0, JSON.stringify(plan.json));
    assert.equal(plan.json.status, "ready");
  } finally { cleanup(root); }
});

// C67C-S1 (AC-108): after TN1B, apply retires the dispatch's registry member and the routine repair moves the settled pending state (and the stop-failure
// records of its dispatch) into a `<stamp>-<hex>-settled-pending` aside. The repeat of the very command the tool printed must still say already-recovered.
const abandonedDir = (root) => join(root, ".git", "agent-pipeline", "session-authority-abandoned");
const pendingFile = (root) => join(root, ".git", "agent-pipeline", "run", "native-goldfish-host-commit", "pending-claude-aaaaaaaa.json");
const settleAside = (root, name = "20261127064307123-0a1b2c3d-settled-pending") => {
  const aside = join(abandonedDir(root), name);
  mkdirSync(aside, { recursive: true });
  renameSync(pendingFile(root), join(aside, "pending-claude-aaaaaaaa.json"));
  // The retire moves the stop-failure records still present (a landing through apply has already cleared its own dispatch's hint).
  const stopFile = join(root, ".git", "agent-pipeline", "run", "native-goldfish-host-diagnostics", STOP_FILE);
  if (existsSync(stopFile)) renameSync(stopFile, join(aside, STOP_FILE));
  return aside;
};
/** The real apply from the live pending state with the arguments NGSP2R uses, then the aside move the TN1B retire performs. */
const landAndSettle = (root) => {
  const plan = run(root, "plan").json;
  assert.equal(plan.status, "ready", JSON.stringify(plan));
  const args = ["--dispatch-id", plan.dispatchId, ...plan.paths.flatMap((path) => ["--path", path]), "--expect-sha256", plan.planSha256];
  const applied = run(root, "apply", ...args);
  assert.equal(applied.json.status, "committed", JSON.stringify(applied.json));
  return { args, commit: applied.json.commit, aside: settleAside(root) };
};

test("C67C-S1 (a): a repeated apply with the same arguments, no --allowed-path, after the pending state moved aside answers already-recovered, exit 0, HEAD unchanged", () => {
  const { root } = fixture();
  try {
    const { args, commit, aside } = landAndSettle(root);
    const before = readdirSync(aside).sort();
    const again = run(root, "apply", ...args);
    assert.equal(again.status, 0, JSON.stringify(again.json));
    assert.equal(again.json.status, "already-recovered", JSON.stringify(again.json));
    assert.equal(again.json.code, "GHCR-ALREADY-RECOVERED");
    assert.equal(again.json.source, "settled-pending-aside");
    assert.equal(again.json.commit, commit);
    assert.equal(git(root, "rev-parse", "HEAD"), commit, "the repeat made no commit");
    assert.equal(commitCount(root), 2);
    assert.deepEqual(readdirSync(aside).sort(), before, "the aside is read, never moved or written");
    assert.equal(existsSync(pendingFile(root)), false, "no pending state is recreated");
  } finally { cleanup(root); }
});

test("C67C-S1 (b): plan with only --dispatch-id names the settled-pending-aside source and is read-only", () => {
  const { root } = fixture();
  try {
    const { commit, aside } = landAndSettle(root);
    const before = readdirSync(aside).sort();
    const planned = run(root, "plan", "--dispatch-id", DISPATCH);
    assert.equal(planned.status, 0, JSON.stringify(planned.json));
    assert.equal(planned.json.source, "settled-pending-aside", JSON.stringify(planned.json));
    assert.equal(planned.json.status, "already-recovered");
    assert.equal(planned.json.dispatchId, DISPATCH);
    assert.equal(planned.json.commit, commit);
    assert.equal(planned.json.settledAside, "20261127064307123-0a1b2c3d-settled-pending");
    assert.equal(git(root, "rev-parse", "HEAD"), commit);
    assert.deepEqual(readdirSync(aside).sort(), before);
    assert.equal(commitCount(root), 2);
  } finally { cleanup(root); }
});

test("C67C-S1 (b2): the newest aside that holds this dispatch id is the binding; an aside of another dispatch id is never used", () => {
  const { root, head } = fixture();
  try {
    const { commit } = landAndSettle(root);
    const older = join(abandonedDir(root), "20261120000000000-ffffffff-settled-pending");
    mkdirSync(older, { recursive: true });
    writeFileSync(join(older, "pending-claude-bbbbbbbb.json"), `${JSON.stringify({ schema: "pipeline.native-goldfish-host-state.v1", runner: "claude",
      binding: { dispatchId: DISPATCH, candidateCommit: head, allowedPaths: ["old/never.txt"] } })}\n`);
    const foreign = join(abandonedDir(root), "20261128000000000-eeeeeeee-settled-pending");
    mkdirSync(foreign, { recursive: true });
    writeFileSync(join(foreign, "pending-claude-cccccccc.json"), `${JSON.stringify({ schema: "pipeline.native-goldfish-host-state.v1", runner: "claude",
      binding: { dispatchId: "C67C-OTHER", candidateCommit: head, allowedPaths: ["other/never.txt"] } })}\n`);
    const planned = run(root, "plan", "--dispatch-id", DISPATCH);
    assert.equal(planned.status, 0, JSON.stringify(planned.json));
    assert.equal(planned.json.status, "already-recovered", JSON.stringify(planned.json));
    assert.equal(planned.json.settledAside, "20261127064307123-0a1b2c3d-settled-pending", "the newest aside holding the id, not the newest aside");
    assert.equal(planned.json.commit, commit);
    const other = run(root, "plan", "--dispatch-id", "C67C-OTHER");
    assert.equal(other.json.source, "settled-pending-aside", "an aside of that id is that id's own binding");
    assert.equal(other.json.status, "refused", JSON.stringify(other.json));
    const unknown = run(root, "plan", "--dispatch-id", "C67C-UNKNOWN");
    assert.equal(unknown.json.code, "GHCR-NO-SOURCE", JSON.stringify(unknown.json));
  } finally { cleanup(root); }
});

test("C67C-S1 (c): an aside whose result is not landed is refused by name, plan and apply, and nothing is committed", () => {
  const { root, head } = fixture();
  try {
    settleAside(root);
    const planned = run(root, "plan", "--dispatch-id", DISPATCH);
    assert.equal(planned.status, 2, JSON.stringify(planned.json));
    assert.equal(planned.json.status, "refused");
    assert.equal(planned.json.code, "GHCR-SETTLED-NOT-LANDED", JSON.stringify(planned.json));
    assert.equal(planned.json.source, "settled-pending-aside");
    assert.match(planned.json.refusals[0].next, /--allowed-path/u, "the refusal names the explicit route that still exists");
    assert.equal(Object.hasOwn(planned.json, "planSha256"), false, "a refused plan carries no digest to apply");
    for (const extra of [[], ["--path", "allowed/x.txt"]]) {
      const applied = run(root, "apply", "--dispatch-id", DISPATCH, ...extra, "--expect-sha256", "f".repeat(64));
      assert.equal(applied.status, 2, JSON.stringify(applied.json));
      assert.equal(applied.json.code, "GHCR-SETTLED-NOT-LANDED", JSON.stringify(applied.json));
    }
    assert.equal(commitCount(root), 1, "no commit was made");
    assert.equal(git(root, "rev-parse", "HEAD"), head);
    assert.equal(existsSync(join(root, "scratch", "commit-msg", `${DISPATCH}.txt`)), false, "no message file was written");
  } finally { cleanup(root); }
});

test("C67C-S1 (d): without --dispatch-id an aside is never used, and the explicit flags route is unchanged beside an aside", () => {
  const { root } = fixture();
  try {
    landAndSettle(root);
    const bare = run(root, "plan");
    assert.equal(bare.status, 2, JSON.stringify(bare.json));
    assert.equal(bare.json.code, "GHCR-NO-SOURCE", JSON.stringify(bare.json));
    assert.equal(bare.json.source, null);
    const paths = run(root, "apply", "--path", "allowed/x.txt", "--expect-sha256", "a".repeat(64));
    assert.equal(paths.json.code, "GHCR-NO-SOURCE", JSON.stringify(paths.json));
    // The explicit binding still takes precedence over an aside: the source stays explicit-flags (here: nothing left to land).
    const explicit = run(root, "plan", "--dispatch-id", DISPATCH, "--allowed-path", "allowed/x.txt");
    assert.equal(explicit.json.source, "explicit-flags", JSON.stringify(explicit.json));
    assert.equal(commitCount(root), 2);
  } finally { cleanup(root); }
});

test("C67C-S1 (e): the repeat with the explicit binding (--dispatch-id and --allowed-path, as the TN1B notes describe it) after the retire is already-recovered too, and creates nothing", () => {
  const { root } = fixture();
  try {
    const { commit } = landAndSettle(root);
    const flags = ["--dispatch-id", DISPATCH, "--allowed-path", "allowed/x.txt", "--allowed-path", "allowed/new.txt"];
    const planned = run(root, "plan", ...flags);
    assert.equal(planned.status, 0, JSON.stringify(planned.json));
    assert.equal(planned.json.status, "already-recovered", JSON.stringify(planned.json));
    assert.equal(planned.json.source, "explicit-flags");
    assert.equal(planned.json.commit, commit);
    const applied = run(root, "apply", ...flags, "--path", "allowed/x.txt", "--expect-sha256", "0".repeat(64));
    assert.equal(applied.status, 0, JSON.stringify(applied.json));
    assert.equal(applied.json.status, "already-recovered", JSON.stringify(applied.json));
    assert.equal(git(root, "rev-parse", "HEAD"), commit);
    assert.equal(commitCount(root), 2);
  } finally { cleanup(root); }
});

test("C67C-S1 (f): after the landing an allowed path is edited again: the aside binding refuses by name and says what it could not confirm, nothing is committed", () => {
  const { root } = fixture();
  try {
    const { commit } = landAndSettle(root);
    writeFileSync(join(root, "allowed", "x.txt"), "three\n");
    const planned = run(root, "plan", "--dispatch-id", DISPATCH);
    assert.equal(planned.status, 2, JSON.stringify(planned.json));
    assert.equal(planned.json.code, "GHCR-SETTLED-NOT-LANDED", JSON.stringify(planned.json));
    assert.match(planned.json.refusals[0].message, /holds changes made since/u, "the text names the second possible cause, not only a missing commit");
    assert.equal(Object.hasOwn(planned.json, "planSha256"), false);
    const applied = run(root, "apply", "--dispatch-id", DISPATCH, "--path", "allowed/x.txt", "--expect-sha256", "f".repeat(64));
    assert.equal(applied.json.code, "GHCR-SETTLED-NOT-LANDED", JSON.stringify(applied.json));
    assert.equal(git(root, "rev-parse", "HEAD"), commit);
    assert.equal(commitCount(root), 2);
  } finally { cleanup(root); }
});

// C72 W4-RT3 (AC-264, closest accepted criterion): the dispatch's host commit is in the history and only its terminal release was lost (W3-R1). The repeat of the
// recovery completes that release for exactly that dispatch, through the one retire route, and names the retry when the registry lock stays held. The retire
// route is the one test seam (`deps.retireMember`); no process race is run.
const inProcess = (root, ...argv) => parseArgs(["apply", "--root", root, ...argv]);
const landedFixture = () => {
  const made = fixture();
  const { args, commit } = landAndSettleKeepingPending(made.root);
  return { ...made, args, commit };
};
/** The real apply from the live pending state (the pending state and its armed member stay: the retire is not run by a CLI process without a registry here). */
function landAndSettleKeepingPending(root) {
  const plan = run(root, "plan").json;
  assert.equal(plan.status, "ready", JSON.stringify(plan));
  const args = ["--dispatch-id", plan.dispatchId, ...plan.paths.flatMap((path) => ["--path", path]), "--expect-sha256", plan.planSha256];
  const applied = run(root, "apply", ...args);
  assert.equal(applied.json.status, "committed", JSON.stringify(applied.json));
  return { args, commit: applied.json.commit };
}

test("C72 W4-RT3 (1): the repeat of a landed recovery releases the member of exactly that dispatch (the retire is asked once, for that dispatch id) and says so", () => {
  const { root, args, commit } = landedFixture();
  try {
    const calls = [];
    const result = apply(inProcess(root, ...args), { retireMember: (call) => { calls.push(call); return { status: "retired", retired: ["member-1"] }; } });
    assert.equal(result.status, "already-recovered", JSON.stringify(result));
    assert.equal(result.commit, commit);
    assert.deepEqual(calls.map((call) => call.dispatchId), [DISPATCH], "the retire is asked for this dispatch and no other");
    assert.deepEqual(result.memberRetire, { status: "retired", retired: ["member-1"] });
    assert.equal(git(root, "rev-parse", "HEAD"), commit, "the repeat made no commit");
  } finally { cleanup(root); }
});

test("C72 W4-RT3 (1): a registry lock that stays held is a typed refusal that names the exact retry; the commit stands and nothing else is touched", () => {
  const { root, args, commit } = landedFixture();
  try {
    const held = { status: "refused", code: "SDC-LOCK-HELD", reason: "registry-lock-held: a sibling holds the session authority registry lock" };
    const result = apply(inProcess(root, ...args), { retireMember: () => held });
    assert.equal(result.status, "refused", JSON.stringify(result));
    assert.equal(result.code, "GHCR-MEMBER-RELEASE-PENDING", JSON.stringify(result));
    assert.equal(result.commit, commit);
    assert.deepEqual(result.memberRetire, held);
    assert.match(result.refusals[0].next, /goldfish-host-commit-recover\.mjs apply --root \S+ --dispatch-id C18-1B-FIXTURE .*--expect-sha256 [a-f0-9]{64}/u, result.refusals[0].next);
    assert.match(result.refusals[0].next, /retire-settled-members/u, "the targeted retire is named as the alternative");
    assert.equal(git(root, "rev-parse", "HEAD"), commit);
  } finally { cleanup(root); }
});

test("C72 W4-RT3 (1): a repeat whose commit is not proven asks for no retire (never release a member whose dispatch commit is not proven)", () => {
  const made = fixture();
  try {
    const calls = [];
    const planned = run(made.root, "plan").json;
    const result = apply(inProcess(made.root, "--dispatch-id", planned.dispatchId, ...planned.paths.flatMap((path) => ["--path", path]), "--expect-sha256", "f".repeat(64)), { retireMember: (call) => { calls.push(call); return { status: "retired" }; } });
    assert.notEqual(result.status, "already-recovered", JSON.stringify(result));
    assert.deepEqual(calls, [], "no commit of the dispatch exists, so no member is released");
  } finally { cleanup(made.root); }
});

test("C72 W4-RT3 (1): plan on the already-recovered path is read-only and prints the runnable apply (the digest it computes) and says what that apply now does; the guard admits that shape", () => {
  const { root, commit } = landedFixture();
  try {
    const before = git(root, "status", "--porcelain=v1");
    const planned = run(root, "plan", "--dispatch-id", DISPATCH);
    assert.equal(planned.json.status, "already-recovered", JSON.stringify(planned.json));
    assert.match(planned.json.planSha256, /^[a-f0-9]{64}$/u);
    assert.match(planned.json.memberRetire, /completes the lost terminal release of the armed registry member of C18-1B-FIXTURE/u);
    assert.deepEqual(planned.json.next.slice(0, 7), ["node", script, "apply", "--root", root, "--dispatch-id", DISPATCH]);
    assert.equal(planned.json.next.at(-2), "--expect-sha256");
    assert.equal(git(root, "status", "--porcelain=v1"), before, "plan wrote nothing");
    assert.equal(git(root, "rev-parse", "HEAD"), commit);
    // The printed apply runs (an already-recovered answer, exit 0, nothing committed) and is the exact shape the guard admits.
    const applied = spawnSync(process.execPath, planned.json.next.slice(1), { cwd: root, encoding: "utf8" });
    assert.equal(JSON.parse(applied.stdout).status, "already-recovered", applied.stdout);
    const real = realpathSync(resolve(here, "..", "..", ".."));
    const shape = planned.json.next.slice(2).map((word) => (word === root ? `'${real}'` : word));
    assert.equal(isSanctionedLifecycleCommand(`node '${resolve(real, "plugins/pipeline-core/scripts/goldfish-host-commit-recover.mjs")}' ${shape.join(" ")}`, real), true, shape.join(" "));
  } finally { cleanup(root); }
});

test("C72 W4-RT3 (3): a landing whose retire answers nothing-to-retire or kept names the targeted retire command for that dispatch, so the next step is never a whole-registry repair", () => {
  const { root, args } = landedFixture();
  try {
    for (const answer of [{ status: "nothing-to-retire" }, { status: "kept", reason: "its reservation is open" }]) {
      const result = apply(inProcess(root, ...args), { retireMember: () => answer });
      assert.equal(result.status, "already-recovered", JSON.stringify(result));
      assert.match(String(result.memberRetireNext), /session-authority-repair\.mjs retire-settled-members --root \S+ --reason "[^"]+" --dispatch-id C18-1B-FIXTURE/u, JSON.stringify(result));
    }
  } finally { cleanup(root); }
});

test("C34-AUD part 2: a parallel wave of three Antigravity branches lands with each branch's own authorship, and a fallback branch records why metadata could not be kept", async () => {
  const integrate = await import("./agy-native-integrate.mjs");
  const writer = await import("./dispatch-record-write.mjs");
  const { root } = fixture({ pending: false, stop: false });
  try {
    git(root, "checkout", "-q", "--", ".");
    git(root, "clean", "-fdq");
    const waveBase = git(root, "rev-parse", "HEAD");
    mkdirSync(join(root, "evidence"), { recursive: true });
    mkdirSync(join(root, "scratch"), { recursive: true });

    const makeBriefing = (dispatchId, allowedPath) => {
      const block = {
        schema: "pipeline.native-goldfish-host-briefing.v3",
        dispatchId,
        candidateCommit: waveBase,
        runner: "antigravity",
        role: "pipeline-core:goldfish-implementor",
        agentType: "goldfish-implementor",
        model: "flash",
        effort: "medium",
        rulesetSha: "r".repeat(64),
        allowedPaths: [allowedPath],
        criticDecision: {
          schema: "pipeline.critic-required-decision.v1",
          trigger: { schema: "pipeline.critic-trigger-input.v1", rigorLevel: 1, riskClass: "medium", riskFlag: false, diff: { mechanical: false, architecture: true, guardrails: false, security: false } },
          appliedRow: "T1",
        },
      };
      const rel = `scratch/briefing-${dispatchId}.md`;
      writeFileSync(join(root, rel), `Read obligations.\n\n<!-- pipeline-native-goldfish-host-commit:v3\n${JSON.stringify(block)}\n-->\n\n### 1. Goal\nDeliver ${dispatchId}.\n`);
      const hb = `scratch/handback-${dispatchId}.txt`;
      writeFileSync(join(root, hb), `Delivered ${dispatchId} cleanly.\n`);
      writeFileSync(join(root, "evidence", `${dispatchId}-red-evidence.txt`), "command: node --test\nlabel: red\nexitCode: 1\n--- stdout ---\nAssertionError [ERR_ASSERTION]: expected behavior\n--- stderr ---\n");
      return { briefingPath: rel, handbackPath: hb };
    };

    // Cut all three parallel wave branches from the SAME base commit before any branch is integrated.
    const branches = [
      { id: "WAVE-1", branch: "subagent-wave-1", file: "allowed/w1.mjs", author: "Child One", email: "c1@example.invalid", date: "2026-11-21T10:01:00Z" },
      { id: "WAVE-2", branch: "subagent-wave-2", file: "allowed/w2.mjs", author: "Child Two", email: "c2@example.invalid", date: "2026-11-21T10:02:00Z" },
      { id: "WAVE-3", branch: "subagent-wave-3", file: "allowed/w3.mjs", author: "Child Three", email: "c3@example.invalid", date: "2026-11-21T10:03:00Z" },
    ];
    for (const b of branches) {
      const wtDir = join(root, "scratch", b.branch);
      git(root, "worktree", "add", "-q", "-b", b.branch, wtDir, waveBase);
      mkdirSync(join(wtDir, "allowed"), { recursive: true });
      writeFileSync(join(wtDir, b.file), `export const id = "${b.id}";\n`);
      const addRes = spawnSync("git", ["-C", wtDir, "add", b.file], { encoding: "utf8" });
      assert.equal(addRes.status, 0, addRes.stderr);
      const commitRes = spawnSync("git", [
        "-C", wtDir, "-c", `user.name=${b.author}`, "-c", `user.email=${b.email}`,
        "commit", "-q", "-m", `feat: deliver ${b.id}`, "-m", `AI-Assisted: true\nDispatch: ${b.id} (goldfish)`,
      ], { encoding: "utf8", env: { ...process.env, GIT_AUTHOR_DATE: b.date, GIT_COMMITTER_DATE: b.date } });
      assert.equal(commitRes.status, 0, commitRes.stderr);
      git(root, "worktree", "remove", "--force", wtDir);
    }

    // Integrate all three branches sequentially onto the advancing HEAD; each keeps its own child authorship!
    for (let i = 0; i < branches.length; i += 1) {
      const b = branches[i];
      const planned = integrate.plan({ root, branch: b.branch, allowed: [b.file], expect: null });
      assert.equal(planned.status, "ready", JSON.stringify(planned));
      assert.equal(planned.replayAuthorship.eligible, true, JSON.stringify(planned.replayAuthorship));
      assert.equal(planned.replayAuthorship.mode, i === 0 ? "fast-forward" : "rebased-commits");
      if (i > 0) assert.equal(planned.fastForward.eligible, false, "fastForward stays false once HEAD moved");
      const landed = integrate.apply({ root, branch: b.branch, allowed: [b.file], expect: planned.planSha256, keepAuthorship: b.id });
      assert.equal(landed.status, "landed", JSON.stringify(landed));
      assert.equal(landed.landed.mode, i === 0 ? "fast-forward" : "rebased-commits");
      // C70-S2: the printed hand-over names the writer's --root (not --repo-root); the plan-to-apply hand-over carries the digest.
      assert.match(landed.next, /dispatch-record-write\.mjs'? --root /u);
      assert.doesNotMatch(landed.next, /--repo-root/u);
      assert.match(planned.fastForward.next ?? planned.replayAuthorship.next, new RegExp(`--expect-sha256 ${planned.planSha256}`, "u"));
      assert.equal(git(root, "log", "-1", "--format=%an <%ae> @ %aI"), `${b.author} <${b.email}> @ ${b.date}`);
      assert.doesNotMatch(git(root, "log", "-1", "--format=%B"), /Commit-Act: orchestrator/u);

      const { briefingPath, handbackPath } = makeBriefing(b.id, b.file);
      const reqRel = `scratch/attested-${b.id}.json`;
      writeFileSync(join(root, reqRel), JSON.stringify({ schema: "pipeline.dispatch-attested-request.v1", briefingPath, handbackPath, commits: landed.landed.commits }));
      const recReceipt = writer.runAttestedRequest({ repoRoot: root, attestedRequestPath: reqRel });
      const persisted = JSON.parse(readFileSync(join(root, recReceipt.target), "utf8"));
      assert.ok(persisted.log.some((entry) => entry.phase === "branch-integration" && entry.note.includes(`preserved (${i === 0 ? "fast-forward" : "rebased-commits"})`)), JSON.stringify(persisted.log));
    }

    // Fourth branch without a Dispatch trailer cannot keep metadata and records why in both integrate output and dispatch record.
    const wt4 = join(root, "scratch", "subagent-wave-4");
    git(root, "worktree", "add", "-q", "-b", "subagent-wave-4", wt4, waveBase);
    writeFileSync(join(wt4, "allowed", "w4.mjs"), "export const id = 'WAVE-4';\n");
    git(wt4, "add", "allowed/w4.mjs");
    git(wt4, "commit", "-q", "-m", "untrailed child commit");
    git(root, "worktree", "remove", "--force", wt4);

    const { briefingPath: b4, handbackPath: h4 } = makeBriefing("WAVE-4", "allowed/w4.mjs");
    const plan4 = integrate.plan({ root, branch: "subagent-wave-4", allowed: ["allowed/w4.mjs"], expect: null });
    assert.equal(plan4.replayAuthorship.eligible, false);
    const applied4 = integrate.apply({ root, branch: "subagent-wave-4", allowed: ["allowed/w4.mjs"], expect: plan4.planSha256, commitDispatchId: "WAVE-4", briefing: b4, handback: h4 });
    assert.equal(applied4.status, "applied", JSON.stringify(applied4));
    assert.equal(applied4.authorshipPreserved, false);
    assert.match(applied4.authorshipFallbackReason, /Dispatch: <id> \(goldfish\)/u);
    const persisted4 = JSON.parse(readFileSync(join(root, "evidence", "dispatch-record-WAVE-4.json"), "utf8"));
    assert.ok(persisted4.log.some((entry) => entry.phase === "branch-integration" && /orchestrator-committed fallback: .*Dispatch: <id> \(goldfish\)/u.test(entry.note)), JSON.stringify(persisted4.log));
  } finally { cleanup(root); }
});

// C73 S4b (AC-264, greenfield 070_15): the usage leads with the two-step form, the hand-back is read as the worker's own final message (fenced or bare JSON),
// and a stop that came from a refused hand-back is named instead of surfacing as a digest mismatch.
const usageLines = (text) => String(text).split("\n").map((line) => line.trim()).filter((line) => /^(plan|apply) /u.test(line));
test("C73 S4b (5): an unknown verb and a missing --root print the two-line form, plan first and apply with its --expect-sha256 <planSha256>", () => {
  for (const argv of [["commit", "--root", "x"], ["plan"]]) {
    const parsed = parseArgs(argv);
    const lines = usageLines(parsed.error);
    assert.equal(lines.length, 2, parsed.error);
    assert.match(lines[0], /^plan --root <root>/u);
    assert.match(lines[1], /^apply --root <root>.*--expect-sha256 <planSha256>/u);
  }
  assert.match(parseArgs(["commit", "--root", "x"]).error, /^unknown verb/u);
  const cli = spawnSync(process.execPath, [script, "commit"], { encoding: "utf8" });
  const body = JSON.parse(cli.stdout);
  assert.equal(body.code, "GHCR-ARGUMENTS");
  assert.equal(usageLines(body.refusals[0].next).length, 2, body.refusals[0].next);
});

const recordRoute = (root, head, handback) => {
  mkdirSync(join(root, "scratch"), { recursive: true });
  writeFileSync(join(root, "scratch", "briefing.md"), `<!-- pipeline-native-goldfish-host-commit: fixture\n${JSON.stringify({
    dispatchId: DISPATCH, runner: "claude", agentType: "goldfish-implementor", model: "fixture-model", effort: "medium", rulesetSha: "abc1234", candidateCommit: head,
    allowedPaths: ["allowed/x.txt"], criticDecision: { schema: "pipeline.critic-required-decision.v1" } })}\n-->\n`);
  writeFileSync(join(root, "scratch", "handback.txt"), handback);
  return ["--briefing", "scratch/briefing.md", "--handback", "scratch/handback.txt"];
};
const RETURN = { schema: "pipeline.native-goldfish-host-return.v1", dispatchId: DISPATCH, outcome: "succeeded", report: "the report" };

test("C73 S4b (5): the hand-back is accepted as the worker's final message: fenced JSON, bare JSON or plain text, and plan names the form it read", () => {
  const { root, head } = fixture({ pending: false, stop: false });
  try {
    const forms = [["fenced-json", `\`\`\`json\n${JSON.stringify(RETURN)}\n\`\`\`\n`], ["bare-json", `${JSON.stringify(RETURN)}\n`], ["text", "the Goldfish returned this\n"]];
    for (const [form, text] of forms) {
      const plan = run(root, "plan", ...recordRoute(root, head, text)).json;
      assert.equal(plan.status, "ready", `${form}: ${JSON.stringify(plan)}`);
      assert.equal(plan.handbackForm, form);
    }
  } finally { cleanup(root); }
});

test("C73 S4b (5): apply hands the record writer the bare JSON of a fenced hand-back, not the fence", () => {
  const { root, head } = fixture({ pending: false, stop: false });
  try {
    const flags = recordRoute(root, head, `\`\`\`json\n${JSON.stringify(RETURN)}\n\`\`\`\n`);
    const digest = run(root, "plan", ...flags).json.planSha256;
    run(root, "apply", ...flags, "--expect-sha256", digest);
    const request = JSON.parse(readFileSync(join(root, "scratch", `attested-${DISPATCH}.json`), "utf8"));
    assert.notEqual(request.handbackPath, "scratch/handback.txt", "the fenced file is not passed on as it is");
    assert.deepEqual(JSON.parse(readFileSync(join(root, request.handbackPath), "utf8")), RETURN);
  } finally { cleanup(root); }
});

test("C73 S4b (5): a stop that came from a refused hand-back is named by plan, with the repair, and apply refuses by that name instead of a digest mismatch", () => {
  const { root } = fixture({ stopOver: { code: "NGHF-RETURN-INVALID", commit: null } });
  try {
    const plan = run(root, "plan").json;
    assert.equal(plan.status, "ready");
    assert.equal(plan.handbackRefusal.code, "NGHF-RETURN-INVALID");
    assert.match(plan.handbackRefusal.repair, /--handback/u);
    const applied = run(root, "apply", "--dispatch-id", DISPATCH, "--expect-sha256", "f".repeat(64));
    assert.equal(applied.json.code, "GHCR-HANDBACK-REFUSED", JSON.stringify(applied.json));
    assert.match(applied.json.refusals[0].next, /--handback/u);
    assert.equal(commitCount(root), 1);
    const other = fixture({ stopOver: { code: "NGHF-COMMIT-FAILED" } });
    try { assert.equal(run(other.root, "plan").json.handbackRefusal, undefined, "a stop that is no hand-back refusal is not labelled one"); } finally { cleanup(other.root); }
  } finally { cleanup(root); }
});

// C73 G1 (AC-264 closest accepted criterion; CX14c, B1 rest): without --handback the plan reads the hand-back the dispatch's own stop recorded (a stop-failure record, or the
// checkpoint's stop-outcome record), says so, and writes nothing; apply writes that text where the record route reads it. Nothing recorded keeps the typed refusal.
const RECORDED = JSON.stringify(RETURN);
const briefingOnly = (root, head) => { recordRoute(root, head, "unused"); rmSync(join(root, "scratch", "handback.txt")); return ["--briefing", "scratch/briefing.md"]; };
test("C73 G1 CX14c: a stop-failure record's hand-back stands in for --handback: plan names the source and writes nothing, apply writes the file the record route reads", () => {
  const { root, head } = fixture({ stopOver: { code: "NGHF-COMMIT-EXCEPTION", handback: RECORDED } });
  try {
    const flags = briefingOnly(root, head), file = `scratch/handback-${DISPATCH}.txt`;
    const plan = run(root, "plan", ...flags).json;
    assert.equal(plan.status, "ready", JSON.stringify(plan));
    assert.equal(plan.handback, file);
    assert.equal(plan.handbackSource, "recorded-by-the-stop");
    assert.equal(existsSync(join(root, file)), false, "plan is read-only");
    assert.ok(plan.next.includes(file) && plan.next.includes("--handback"), "the printed apply names the file it will write");
    // The printed command, run verbatim (it names the file before apply has written it), lands the work and writes the file.
    const verbatim = () => { const r = spawnSync(process.execPath, plan.next.slice(1), { cwd: root, encoding: "utf8" }); return { status: r.status, json: JSON.parse(r.stdout) }; };
    const applied = verbatim();
    assert.equal(applied.json.status === "committed" || applied.json.status === "committed-record-failed", true, JSON.stringify(applied.json));
    assert.equal(readFileSync(join(root, file), "utf8"), RECORDED, "apply wrote exactly the recorded text");
    assert.equal(JSON.parse(readFileSync(join(root, "scratch", `attested-${DISPATCH}.json`), "utf8")).briefingPath, "scratch/briefing.md");
    assert.equal(commitCount(root), 2);
    const named = run(root, "plan", "--dispatch-id", DISPATCH, "--briefing", "scratch/briefing.md", "--handback", file).json;
    assert.equal(named.handbackSource, undefined, "once the file exists it is read as the named file, the stop's record being cleared");
    assert.equal(named.handback, file);
  } finally { cleanup(root); }
});
test("C73 G1 CX14c: a checkpoint's recorded hand-back is read too; an explicit --handback wins; a stop with no recorded text still asks for it", () => {
  const { root, head } = fixture({ stop: false });
  try {
    const flags = briefingOnly(root, head), common = join(root, ".git");
    assert.equal(run(root, "plan", ...flags).json.code, "GHCR-HANDBACK-REQUIRED", "nothing recorded: the typed refusal");
    writeNativeGoldfishStopOutcome({ commonDir: common, dispatchId: DISPATCH, result: { status: "checkpoint-recorded", code: "NGHF-CHECKPOINT-RESERVATION-LIVE" }, message: "cp", handback: RECORDED });
    const plan = run(root, "plan", ...flags).json;
    assert.equal(plan.status, "ready", JSON.stringify(plan));
    assert.equal(plan.handbackSource, "recorded-by-the-stop");
    const explicit = run(root, "plan", ...recordRoute(root, head, "typed by hand")).json;
    assert.equal(explicit.handbackSource, undefined, "the file the caller names is read as before");
    assert.equal(explicit.handback, "scratch/handback.txt");
  } finally { cleanup(root); }
});
test("C73 G1 CX14c: a differing file already at the conventional hand-back path is never overwritten by the recorded text", () => {
  const { root, head } = fixture({ stopOver: { code: "NGHF-COMMIT-EXCEPTION", handback: RECORDED } });
  try {
    const flags = briefingOnly(root, head), file = join(root, "scratch", `handback-${DISPATCH}.txt`);
    const plan = run(root, "plan", ...flags).json;
    writeFileSync(file, "someone's own text\n");
    const applied = run(root, "apply", ...flags, "--expect-sha256", plan.planSha256).json;
    assert.equal(applied.status, "refused", JSON.stringify(applied));
    assert.equal(applied.code, "GHCR-HANDBACK-FILE-EXISTS");
    assert.equal(readFileSync(file, "utf8"), "someone's own text\n");
    assert.equal(commitCount(root), 1, "nothing was committed");
  } finally { cleanup(root); }
});

// C75 AM (PO tile 2026-12-03, AC-264 fresh bounded attempt): a stop whose host commit did not land because of a drift carries the closed drift record; plan prints its cause line FIRST (the first key of
// the JSON result), names the class, the paths, the HEAD pair and the attempts, and for a sibling cause says to wait for that sibling's stop (wait-host-commit) before recover apply.
const OID_A = "a".repeat(40), OID_B = "b".repeat(40);
const driftOver = (drift) => ({ code: "NATIVE-HOST-COMMIT-DRIFT", detail: { conditions: ["index-staged"], stagedPaths: ["allowed/x.txt"] }, drift });
test("C75 AM: plan prints the cause line first, names class, paths, HEAD pair and attempts, and for a sibling cause the wait-host-commit step before apply", () => {
  const drift = { cause: "index-staged-foreign", paths: ["allowed/sib.txt"], sibling: "AM-SIB-1", headExpected: OID_A, headObserved: OID_B, attempts: 3 };
  const { root } = fixture({ stopOver: driftOver(drift) });
  try {
    const { status, json } = run(root, "plan");
    assert.equal(status, 0, JSON.stringify(json));
    assert.equal(Object.keys(json)[0], "causeLine", "the cause line is the first thing the plan prints");
    for (const part of ["index-staged-foreign", "allowed/sib.txt", "AM-SIB-1", OID_A.slice(0, 12), OID_B.slice(0, 12), "attempts 3"]) assert.ok(json.causeLine.includes(part), `${part} in: ${json.causeLine}`);
    assert.match(json.causeAdvice, /AM-SIB-1/u);
    assert.match(json.causeAdvice, /wait-host-commit/u);
    assert.ok(json.causeAdvice.indexOf("wait-host-commit") < json.causeAdvice.indexOf("apply"), json.causeAdvice);
    assert.deepEqual(json.stopFailure.drift, drift);
    assert.equal(json.status, "ready", "the plan itself is unchanged");
  } finally { cleanup(root); }
});

test("C75 AM: a cause without a sibling names its class and gives no wait step; no drift record, or a malformed one, adds nothing to the plan", () => {
  const locked = fixture({ stopOver: driftOver({ cause: "index-locked", paths: [], headExpected: OID_A, headObserved: OID_A, attempts: 3 }) });
  try {
    const { json } = run(locked.root, "plan");
    assert.equal(Object.keys(json)[0], "causeLine");
    assert.match(json.causeLine, /index-locked/u);
    assert.match(json.causeLine, /attempts 3/u);
    assert.equal(json.causeAdvice, undefined);
  } finally { cleanup(locked.root); }
  const plain = fixture();
  try { const { json } = run(plain.root, "plan"); assert.equal(Object.keys(json)[0], "schema"); assert.equal(json.causeLine, undefined); } finally { cleanup(plain.root); }
  const stagedBySibling = fixture({ stopOver: driftOver({ cause: "index-staged-foreign", paths: ["other.txt"], sibling: "AM-SIB-1", headExpected: OID_A, headObserved: OID_A, attempts: 3 }) });
  try {
    git(stagedBySibling.root, "add", "--", "other.txt");
    const { status, json } = run(stagedBySibling.root, "plan");
    assert.equal(status, 2);
    assert.equal(json.code, "GHCR-STAGED");
    assert.equal(Object.keys(json)[0], "causeLine", "the cause line comes first on a refusal too");
    const { next } = json.refusals[0];
    assert.match(next, /sibling dispatch AM-SIB-1/u);
    assert.match(next, /wait-host-commit/u);
    assert.equal(/restore --staged/u.test(next), false, "a sibling's staged paths are never unstaged");
    assert.equal(git(stagedBySibling.root, "diff", "--cached", "--name-only"), "other.txt", "nothing was unstaged");
  } finally { cleanup(stagedBySibling.root); }
  const malformed = fixture({ stopOver: driftOver({ cause: "made-up", paths: ["/abs"], attempts: 3 }) });
  try { const { json } = run(malformed.root, "plan"); assert.equal(json.causeLine, undefined); assert.equal(json.stopFailure.drift, undefined); } finally { cleanup(malformed.root); }
});

test("C78 W4-3 (PO Decision 3A): recover record route attests RED evidence when present and falls back to recovery-landing-red-absent when absent", () => {
  for (const withRed of [true, false]) {
    const { root, head } = fixture({ pending: false, stop: false });
    try {
      mkdirSync(join(root, "evidence"), { recursive: true });
      mkdirSync(join(root, "scratch"), { recursive: true });
      if (withRed) writeFileSync(join(root, "evidence", `${DISPATCH}-red-evidence.txt`), "command: node --test\nlabel: red\nexitCode: 1\n--- stdout ---\nAssertionError [ERR_ASSERTION]: expected\n--- stderr ---\n");
      const block = { dispatchId: DISPATCH, runner: "claude", agentType: "goldfish-implementor", model: "sonnet", effort: "medium", rulesetSha: "r".repeat(64), candidateCommit: head,
        allowedPaths: ["allowed/x.txt"], criticDecision: { schema: "pipeline.critic-required-decision.v1", trigger: { schema: "pipeline.critic-trigger-input.v1", rigorLevel: 1, riskClass: "medium", riskFlag: false, diff: { mechanical: false, architecture: true, guardrails: false, security: false } }, appliedRow: "T1" } };
      writeFileSync(join(root, "scratch", "briefing.md"), `<!-- pipeline-native-goldfish-host-commit:v3\n${JSON.stringify(block)}\n-->\n`);
      writeFileSync(join(root, "scratch", "handback.txt"), "Delivered cleanly.\n");
      const flags = ["--briefing", "scratch/briefing.md", "--handback", "scratch/handback.txt"];
      const planned = run(root, "plan", ...flags).json;
      assert.equal(planned.status, "ready", JSON.stringify(planned));
      const applied = run(root, "apply", ...flags, "--expect-sha256", planned.planSha256).json;
      assert.equal(applied.status, "committed", JSON.stringify(applied));
      const note = JSON.parse(readFileSync(join(root, "evidence", `dispatch-record-${DISPATCH}.json`), "utf8")).log[0].note;
      if (withRed) { assert.match(note, /testFirstEvidence: attested/u); assert.doesNotMatch(note, /recovery-landing-red-absent/u); }
      else assert.match(note, /testFirstEvidence: absent; no-RED reason: recovery-landing-red-absent\./u);
    } finally { cleanup(root); }
  }
});

test("C107-W2: plan refuses GHCR-HANDBACK-PRIVATE-PATH before GHCR-READY when --handback or recordedHandback carries a private absolute path", () => {
  const cases = [
    ["report", { ...RETURN, report: "ran node /home/alice/plugin/scripts/verify.mjs" }, true],
    ["followUps", { ...RETURN, followUps: ["check /Users/bob/repo/file.mjs"] }, false],
    ["testFirst", { ...RETURN, testFirst: { red: [{ command: "node C:\\Users\\carol\\cap.mjs --out evidence/r.txt", exitCode: 1, evidencePath: "evidence/r.txt" }], greenCommand: "node --test" } }, true],
  ];
  for (const [field, payload, fenced] of cases) {
    const { root, head } = fixture({ pending: false, stop: false });
    try {
      const text = fenced ? `\`\`\`json\n${JSON.stringify(payload)}\n\`\`\`\n` : `${JSON.stringify(payload)}\n`;
      const flags = recordRoute(root, head, text);
      const planned = run(root, "plan", ...flags);
      assert.equal(planned.status, 2, `${field}: ${JSON.stringify(planned.json)}`);
      assert.equal(planned.json.code, "GHCR-HANDBACK-PRIVATE-PATH", `${field}: ${JSON.stringify(planned.json)}`);
      assert.equal(planned.json.status, "refused");
      assert.match(planned.json.refusals[0].message, /private absolute/iu);
      assert.match(planned.json.refusals[0].next, new RegExp(`scratch/handback-${DISPATCH}\\.txt`, "u"));
      assert.match(planned.json.refusals[0].next, /<plugin-root>/u);
      assert.match(planned.json.refusals[0].next, /--handback scratch\/handback-/u);
    } finally { cleanup(root); }
  }
  const { root, head } = fixture({ stopOver: { code: "NGHR-FINAL-REPORT-UNSAFE", handback: JSON.stringify({ ...RETURN, report: "see /home/alice/notes.md" }) } });
  try {
    const flags = briefingOnly(root, head);
    const planned = run(root, "plan", ...flags);
    assert.equal(planned.status, 2, JSON.stringify(planned.json));
    assert.equal(planned.json.code, "GHCR-HANDBACK-PRIVATE-PATH", JSON.stringify(planned.json));
    assert.match(planned.json.handbackRefusal.repair, /<plugin-root>/u);
    assert.match(planned.json.handbackRefusal.repair, /repo-relative/u);
    const commitsBefore = commitCount(root);
    const applied = run(root, "apply", ...flags, "--expect-sha256", "a".repeat(64));
    assert.equal(applied.status, 2);
    assert.equal(commitCount(root), commitsBefore, "apply never commits when handback has a private path");
  } finally { cleanup(root); }
});

test("C107-W2: waitForHostCommit surfaces <plugin-root> and repo-relative path guidance for NGHR-FINAL-REPORT-UNSAFE", () => {
  const { root } = fixture({ stopOver: { code: "NGHR-FINAL-REPORT-UNSAFE", reason: null, stage: null, detail: { condition: "private-absolute-path", errorMessage: "report or followUps holds a private absolute host path; replace host or plugin paths with <plugin-root> or repo-relative paths" } } });
  try {
    const common = join(root, ".git");
    writeNativeGoldfishStopOutcome({ commonDir: common, dispatchId: DISPATCH, result: { status: "return-refused", code: "NGHR-FINAL-REPORT-UNSAFE" }, message: "not-finalized" });
    const waited = waitForHostCommit({ root, dispatch: DISPATCH, after: "2026-11-02T09:00:00.000Z", timeoutSeconds: 1 }, { commonDir: common, now: () => 0, pause: () => {} });
    assert.equal(waited.exitCode, 1);
    assert.equal(waited.result.code, "NGHR-FINAL-REPORT-UNSAFE");
    assert.match(waited.result.message, /<plugin-root>/u);
    assert.match(waited.result.message, /repo-relative/u);
  } finally { cleanup(root); }
});
