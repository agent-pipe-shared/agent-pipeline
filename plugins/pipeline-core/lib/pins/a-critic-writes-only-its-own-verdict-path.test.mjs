// SPDX-License-Identifier: SUL-1.0
/**
 * Pin for pipeline.a-critic-writes-only-its-own-verdict-path (C72 W3-K3, criterion AC-264 closest accepted; intake row B17).
 * Six Critics of one round returned prose and the Elephant authored their verdict files, so the recorded verdict was caller-authored. The Critic write
 * confinement (DISPATCH-BUDGET-CRITIC-WRITE-CONFINED, lib/guard-dispatch-budget-part-1.mjs) admitted nothing but the notes file, so the Critic could not write
 * its own verdict. It now also admits ONE more path: a Write (never Edit, never NotebookEdit) to EXACTLY the `verdictPath` named by the request of the round
 * that owns the ONE claimed Critic packet of the Claude runner. Black box: a real `node guard-dispatch-budget.mjs` child per call over a hand-built claimed
 * packet, round state and request (the on-disk shapes critic-round.mjs and the Source-return issuer read).
 *
 * What it pins: the exact path is admitted without creating the notes directory; every look-alike, a second open packet, no open packet, an unsafe or foreign
 * `verdictPath`, a link, a hard link, Edit/NotebookEdit and a Goldfish stay refused; the notes file is still admitted; every other refusal is unchanged.
 * What it does not pin: that the stop check validates the file (it validates the final message and the hand-back; `critic-round close` rewrites the file).
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { persistPendingDispatchBudgetBindings } from "../dispatch-budget-binding.mjs";
import { dispatchBudgetBinding, dispatchBudgetLineForRole } from "../dispatch-policy.mjs";
import { applyGovernanceScopeDecision, planGovernanceScopeDecision } from "../governance-scope.mjs";
import { PACKET_SCHEMA, SESSION_PACKET_BINDING_SCHEMA, bindingsFor, canonicalJson, recordBody, sha256 } from "../critic-packet-preflight-read.mjs";

const PLUGIN_ROOT = fileURLToPath(new URL("../..", import.meta.url));
const REPO_ROOT = join(PLUGIN_ROOT, "..", "..");
const GUARD = join(PLUGIN_ROOT, "hooks", "guard-dispatch-budget.mjs");
const CRITIC = "pipeline-core:critic";
const GOLDFISH = "pipeline-core:goldfish-implementor";
const IS_WINDOWS = process.platform === "win32";
const HOST_LIMIT = "host limitation: needs POSIX directory mode bits, directory symlinks or hard links (Linux/WSL run)";
const PACKET = "5".repeat(32), OTHER_PACKET = "6".repeat(32);
const ID = "crit1";
const VERDICT = "scratch/critic-briefing/f1/verdict.json";
const notesRel = `scratch/dispatch/critic-${ID}/critic-notes.md`;

const scratchBase = join(REPO_ROOT, "scratch");
mkdirSync(scratchBase, { recursive: true });
const roots = [];
process.on("exit", () => { for (const r of roots) { try { rmSync(r, { recursive: true, force: true }); } catch { /* best effort */ } } });

function addPacket(root, packetId, runner = "claude") {
  const controlRoot = join(root, ".git", "agent-pipeline", "critic-packets");
  mkdirSync(controlRoot, { recursive: true, mode: 0o700 });
  chmodSync(join(root, ".git", "agent-pipeline"), 0o700);
  chmodSync(controlRoot, 0o700);
  const packetDir = join(controlRoot, packetId);
  mkdirSync(packetDir, { mode: 0o700 });
  const packet = { schema: PACKET_SCHEMA, packetId, diffPaths: [], governance: {}, route: { runner, adapter: "session-functional-equivalent" },
    request: { sessionBinding: { schema: SESSION_PACKET_BINDING_SCHEMA, sessionId: `session-${packetId.slice(0, 4)}`, preflightSha256: "a".repeat(64), assurance: "functional-equivalent-read-only; OS isolation not asserted", freshContext: true, historyInherited: false, mayDelegate: false } } };
  packet.bindings = bindingsFor(packet);
  const packetDigest = sha256(canonicalJson(packet));
  const put = (name, value) => writeFileSync(join(packetDir, name), canonicalJson(value), { mode: 0o600 });
  put("packet.json", packet);
  put("state.json", recordBody(packet, 2, "0".repeat(64), "claimed", {}, new Date().toISOString()));
  put("claim.json", { packetDigest, timestamp: new Date().toISOString() });
  put("session-admission.json", { packetId, packetDigest, sessionId: `session-${packetId.slice(0, 4)}` });
}

/** One round folder: `round.json` plus the request it names; the request's verdictPath is the one under test. */
function addRound(root, folder, { packetId = PACKET, verdictPath = `scratch/critic-briefing/${folder}/verdict.json`, runner = "claude" } = {}) {
  const dir = join(root, "scratch", "critic-briefing", folder);
  mkdirSync(dir, { recursive: true });
  const requestPath = `scratch/critic-briefing/${folder}/finalization-request.json`;
  writeFileSync(join(root, requestPath), `${JSON.stringify({ packetId, verdictPath })}\n`);
  const round = { schema: "pipeline.critic-round.v1", packetId, requestPath, briefings: [`scratch/critic-briefing/${folder}/critic.briefing.md`], runner, createdAt: "2026-11-29T00:00:00.000Z" };
  writeFileSync(join(dir, "round.json"), `${JSON.stringify(round)}\n`);
}

/** A governance-enrolled throw-away repo with a Critic native binding for agent `crit1`, one claimed Claude packet and its round (verdictPath as given). */
function criticRoot({ packet = true, round = {} } = {}) {
  const root = mkdtempSync(join(scratchBase, "critic-verdict-pin-"));
  roots.push(root);
  execFileSync("git", ["init", "--quiet"], { cwd: root });
  const plan = planGovernanceScopeDecision({ rootDir: root, decision: "enroll", by: "Critic verdict pin fixture" });
  assert.equal(applyGovernanceScopeDecision(plan, { activate: true, planSha256: plan.planSha256 }).state, "active");
  const binding = dispatchBudgetBinding({ subagentType: CRITIC, prompt: dispatchBudgetLineForRole(CRITIC), pluginRoot: PLUGIN_ROOT });
  assert.equal(binding.status, "prepared");
  const toolUseId = `toolu-critic-verdict-${Date.now()}`;
  const persisted = persistPendingDispatchBudgetBindings({ commonDir: join(root, ".git"), toolUseId, bindings: [{ agentType: "critic", baseCalls: binding.baseCalls, maxTurns: binding.maxTurns, effectiveCap: binding.effectiveCap }] });
  assert.equal(persisted.status, "prepared");
  const metaDir = join(root, "parent-session", "subagents");
  mkdirSync(metaDir, { recursive: true });
  writeFileSync(join(metaDir, `agent-${ID}.meta.json`), JSON.stringify({ agentType: CRITIC, description: "x", toolUseId, spawnDepth: 1 }));
  if (packet) addPacket(root, PACKET);
  if (round !== null) addRound(root, "f1", round);
  return root;
}

function call(root, toolName, toolInput, { agentId = ID, agentType = CRITIC } = {}) {
  const payload = { session_id: "verdict-pin-session", transcript_path: join(root, "parent-session.jsonl"), tool_name: toolName, tool_input: toolInput, agent_id: agentId, agent_type: agentType };
  const res = spawnSync(process.execPath, [GUARD], { input: JSON.stringify(payload), encoding: "utf8", timeout: 60000, cwd: root, env: { ...process.env, CLAUDE_PROJECT_DIR: root } });
  return { status: res.status, stderr: res.stderr ?? "", stdout: res.stdout ?? "" };
}
const write = (root, rel, opts) => call(root, "Write", { file_path: join(root, rel), content: "{}\n" }, opts);
const CONFINED = /DISPATCH-BUDGET-CRITIC-WRITE-CONFINED/u;
const notesDir = (root) => join(root, "scratch", "dispatch", `critic-${ID}`);

test("own verdict path: the Critic's Write to exactly its request's verdictPath is admitted and creates no notes directory", () => {
  const root = criticRoot();
  const res = write(root, VERDICT);
  assert.equal(res.status, 0, `own verdict write refused (exit ${res.status}): ${res.stderr}`);
  assert.equal(existsSync(notesDir(root)), false, "a verdict write must not create the notes directory or its receipt");
});

test("own verdict path: a foreign directory at the notes target does not block the verdict write; the notes file itself is still admitted and still guarded", () => {
  const root = criticRoot();
  mkdirSync(notesDir(root), { recursive: true });
  assert.equal(write(root, VERDICT).status, 0, "the verdict lane never touches the notes directory");
  const notes = write(root, notesRel);
  assert.equal(notes.status, 2, "the foreign notes directory is still refused for the notes file");
  assert.match(notes.stderr, /DISPATCH-BUDGET-CRITIC-NOTES-UNAVAILABLE/u);
  const fresh = criticRoot();
  assert.equal(write(fresh, notesRel).status, 0, "the notes file is still admitted");
  assert.ok(existsSync(notesDir(fresh)));
});

for (const [label, relOf] of [
  ["the .bak sibling", () => `${VERDICT}.bak`],
  ["another file in the round folder", () => "scratch/critic-briefing/f1/other.json"],
  ["the request file itself", () => "scratch/critic-briefing/f1/finalization-request.json"],
  ["the round state", () => "scratch/critic-briefing/f1/round.json"],
  ["the round folder (a directory)", () => "scratch/critic-briefing/f1"],
  ["a deeper path under the verdict path", () => `${VERDICT}/deeper.json`],
  ["a repository file", () => "README.md"],
  ["another folder's verdict path", () => "scratch/critic-briefing/f2/verdict.json"],
  ["the dispatch record", () => "evidence/dispatch-record-x.json"],
]) {
  test(`look-alike refusal: ${label} stays DISPATCH-BUDGET-CRITIC-WRITE-CONFINED`, () => {
    const root = criticRoot();
    addRound(root, "f2", { packetId: OTHER_PACKET }); // a round whose packet is not claimed
    const res = write(root, relOf());
    assert.equal(res.status, 2, `must be refused: ${res.stdout}`);
    assert.match(res.stderr, CONFINED);
  });
}

test("only a Write is admitted: Edit and NotebookEdit of the verdict path stay confined", () => {
  const root = criticRoot();
  const edit = call(root, "Edit", { file_path: join(root, VERDICT), old_string: "a", new_string: "b" });
  assert.equal(edit.status, 2);
  assert.match(edit.stderr, CONFINED);
  const notebook = call(root, "NotebookEdit", { notebook_path: join(root, VERDICT), new_source: "x" });
  assert.equal(notebook.status, 2);
  assert.match(notebook.stderr, CONFINED);
});

test("fail closed on the packet: no claimed packet, two claimed packets and a Codex packet admit no verdict write", () => {
  const none = criticRoot({ packet: false });
  assert.match(write(none, VERDICT).stderr, CONFINED, "no claimed packet");
  const two = criticRoot();
  addPacket(two, OTHER_PACKET);
  addRound(two, "f2", { packetId: OTHER_PACKET });
  assert.match(write(two, VERDICT).stderr, CONFINED, "two claimed packets are ambiguous");
  const codex = criticRoot({ packet: false });
  addPacket(codex, PACKET, "codex");
  assert.match(write(codex, VERDICT).stderr, CONFINED, "a Codex packet is no Claude Critic's packet");
});

test("fail closed on the round: no round state, a runner or packet that disagrees, and two rounds for the one packet admit no verdict write", () => {
  assert.match(write(criticRoot({ round: null }), VERDICT).stderr, CONFINED, "no round state");
  assert.match(write(criticRoot({ round: { runner: "codex" } }), VERDICT).stderr, CONFINED, "the round names another runner");
  const mismatch = criticRoot({ round: { packetId: OTHER_PACKET } });
  assert.match(write(mismatch, VERDICT).stderr, CONFINED, "the round's packet is not the claimed one");
  const twice = criticRoot();
  addRound(twice, "f2", { packetId: PACKET });
  assert.match(write(twice, VERDICT).stderr, CONFINED, "two rounds name the one claimed packet: ambiguous");
  assert.match(write(twice, "scratch/critic-briefing/f2/verdict.json").stderr, CONFINED);
});

for (const [label, verdictPath] of [
  ["an absolute path", "/tmp/verdict.json"],
  ["a parent traversal", "scratch/../README.json"],
  ["a path under .git", ".git/verdict.json"],
  ["a plugin source file", "plugins/pipeline-core/lib/x.json"],
  ["a dispatch record", "evidence/dispatch-record-x.json"],
  ["a non-JSON file", "scratch/critic-briefing/f1/verdict.txt"],
  ["a Windows drive path", "C:/verdict.json"],
]) {
  test(`an unsafe verdictPath in the request admits nothing: ${label}`, () => {
    const root = criticRoot({ round: { verdictPath } });
    const res = write(root, verdictPath.startsWith("/") || /^[A-Za-z]:/u.test(verdictPath) ? verdictPath.replace(/^[A-Za-z]:/u, "") : verdictPath);
    assert.equal(res.status, 2, res.stdout);
    assert.match(res.stderr, CONFINED);
  });
}

for (const [label, verdictPath] of [
  ["a parent segment after specs/ (escapes to the dispatch records)", "specs/../evidence/dispatch-record-x.json"],
  ["a parent segment deeper in", "scratch/critic-briefing/../../evidence/dispatch-record-y.json"],
  ["a leading-dot segment", "scratch/.hidden/verdict.json"],
  ["a specs segment with a leading dot", "specs/.x/evidence/verdict.json"],
  ["the round's own request file", "scratch/critic-briefing/f1/finalization-request.json"],
  ["the round's own state file", "scratch/critic-briefing/f1/round.json"],
]) {
  test(`a verdictPath that could rewrite the Critic's own binding or escape the folder is never admitted, even written with the same relative file_path: ${label}`, () => {
    const root = criticRoot({ round: { verdictPath } });
    const res = call(root, "Write", { file_path: verdictPath, content: "{}\n" });
    assert.equal(res.status, 2, res.stdout);
    assert.match(res.stderr, CONFINED);
    const abs = write(root, verdictPath);
    assert.equal(abs.status, 2, "and not as an absolute path either");
  });
}

test("a hard-linked verdict file and a symlinked round folder are never admitted", { skip: IS_WINDOWS ? HOST_LIMIT : false }, () => {
  const hard = criticRoot();
  writeFileSync(join(hard, "scratch", "elsewhere.json"), "{}\n");
  linkSync(join(hard, "scratch", "elsewhere.json"), join(hard, VERDICT));
  assert.match(write(hard, VERDICT).stderr, CONFINED, "a multiply linked file");
  const linked = criticRoot({ round: null });
  mkdirSync(join(linked, "elsewhere"), { recursive: true });
  mkdirSync(join(linked, "scratch", "critic-briefing"), { recursive: true });
  symlinkSync(join(linked, "elsewhere"), join(linked, "scratch", "critic-briefing", "f1"), "dir");
  assert.equal(existsSync(join(linked, "scratch", "critic-briefing", "f1", "round.json")), false);
  assert.match(write(linked, VERDICT).stderr, CONFINED, "a symlinked folder");
});

test("a Goldfish never gets the verdict lane: the confinement is the Critic's only", () => {
  const root = criticRoot();
  const res = write(root, VERDICT, { agentType: GOLDFISH });
  assert.doesNotMatch(res.stderr, /DISPATCH-BUDGET-CRITIC/u);
});
