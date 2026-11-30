// SPDX-License-Identifier: SUL-1.0
// C72 W1-E1 (PO tile B10; AC-264 is the closest existing accepted criterion, Spec unchanged): the Claude Stop hook that refuses ending a turn with a
// signing command shown to the PO and no wait started after it. It blocks once per pending proof and never traps the session.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { boundedCopySafeCommand } from "../lib/copy-safe-command.mjs";
import { poNowSentence, PROOF_WAIT_SCRIPT } from "../lib/signed-proof-wait.mjs";

const PO_HUMAN_APPROVAL_SCRIPT = fileURLToPath(new URL("../scripts/po-human-approval.mjs", import.meta.url));

const HOOK = fileURLToPath(new URL("./proof-wait-stop-check.mjs", import.meta.url));
const roots = [];
after(() => { for (const root of roots) rmSync(root, { recursive: true, force: true }); });
// A repository under Pipeline governance (a git repository with the consent marker), as the sibling Stop hooks' fixtures: the check leaves an ungoverned repository alone.
function freshRoot({ governed = true } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "c72-stop-")));
  roots.push(root);
  mkdirSync(join(root, "scratch"), { recursive: true });
  if (governed) {
    const env = { ...process.env }; for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR"]) delete env[key];
    assert.equal(spawnSync("git", ["init", "--quiet", "--template="], { cwd: root, env }).status, 0);
    mkdirSync(join(root, ".agent-pipeline"));
    writeFileSync(join(root, ".agent-pipeline", "onboarding-consent.json"), JSON.stringify({ schema: "pipeline.onboarding-consent-marker.v1", status: "consent-given-onboarding-incomplete", consentGivenAt: new Date().toISOString() }));
  }
  return root;
}

const REQUEST = "scratch/design-approval-request-0123456789ab.json";
const PROOF = "scratch/design-approval-proof-0123456789ab.json";
const signingText = (root) => `Now from you: run this one command in your own terminal.\nnode ${join(root, "po-human-approval.mjs")} sign-intent --repo-root ${root} --request ${REQUEST}`;
const text = (value) => ({ type: "assistant", message: { role: "assistant", model: "claude-sonnet-4-6", content: [{ type: "text", text: value }] } });
const toolUse = (command, id = "tu1") => ({ type: "assistant", message: { role: "assistant", model: "claude-sonnet-4-6", content: [{ type: "tool_use", id, name: "Bash", input: { command, run_in_background: true } }] } });
const toolResult = (content) => ({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content }] } });
const waitFor = (root, proof = PROOF) => `node "${PROOF_WAIT_SCRIPT}" --root "${root}" --proof ${proof} --timeout 570`;

function stop(root, records, { sessionId = "sess-1", active = false, omitTranscript = false } = {}) {
  const transcriptPath = join(root, "session.jsonl");
  writeFileSync(transcriptPath, records.map((record) => `${JSON.stringify(record)}\n`).join(""));
  const input = { session_id: sessionId, cwd: root, hook_event_name: "Stop", stop_hook_active: active, ...(omitTranscript ? {} : { transcript_path: transcriptPath }) };
  const run = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(input), encoding: "utf8", env: { ...process.env, CLAUDE_PROJECT_DIR: root } });
  assert.equal(run.status, 0, run.stderr);
  const out = run.stdout.trim();
  return out === "" ? {} : JSON.parse(out);
}

test("C72 W1-E1 (3): a signing command in assistant text and no wait after it blocks the stop once, naming the exact wait command", () => {
  const root = freshRoot();
  const blocked = stop(root, [text(signingText(root))]);
  assert.equal(blocked.decision, "block");
  assert.match(blocked.reason, /start the wait now/u);
  assert.ok(blocked.reason.includes(`--proof ${PROOF}`), "the exact proof is named");
  assert.ok(blocked.reason.includes("proof-wait.mjs") && blocked.reason.includes("--root"), "the exact wait command is in the instruction");
  assert.match(blocked.reason, /run_in_background/u);
  assert.ok(existsSync(join(root, ".claude", ".proof-wait-stop-sess-1.json")), "the once-marker is written before the block is emitted");
});

test("C72 W1-E1 (3): a second stop passes, by the host's stop_hook_active flag and by the marker for the same pending proof (never trap the session)", () => {
  const root = freshRoot();
  const records = [text(signingText(root))];
  assert.equal(stop(root, records).decision, "block");
  assert.deepEqual(stop(root, records, { active: true }), {}, "the continuation of the same stop passes");
  assert.deepEqual(stop(root, records), {}, "a later stop for the same pending proof passes: blocked once only");
  assert.equal(stop(root, [text(signingText(root).replace("0123456789ab", "fedcba987654"))]).decision, "block", "a different proof of the same session is a new pending proof");
});

test("C72 W1-E1 (3): a wait started after the command, a present proof or a collected proof-present result all pass; a wait started BEFORE the command does not", () => {
  const root = freshRoot();
  assert.deepEqual(stop(root, [text(signingText(root)), toolUse(waitFor(root))], { sessionId: "a" }), {});
  assert.equal(stop(root, [toolUse(waitFor(root)), text(signingText(root))], { sessionId: "b" }).decision, "block", "the wait came first: no wait after the command");
  const present = freshRoot();
  writeFileSync(join(present, PROOF), `${JSON.stringify({ schema: "pipeline.po-approval-proof.v1" })}\n`);
  assert.deepEqual(stop(present, [text(signingText(present))]), {}, "the proof is on disk");
  const done = freshRoot();
  assert.deepEqual(stop(done, [text(signingText(done)), toolResult(JSON.stringify({ status: "proof-present", proofPath: PROOF }))]), {}, "the ceremony finished");
});

test("C72 W1-E1 (3): the sanctioned turn shape (text, background wait, the same text again as final text) is not pending; a wait the guard refused does not count", () => {
  const root = freshRoot();
  assert.deepEqual(stop(root, [text(signingText(root)), toolUse(waitFor(root)), toolResult("Command running in background with ID: b1"), text(signingText(root))], { sessionId: "r1" }), {}, "the final repeat does not re-open the ceremony");
  const refusal = { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "tu1", is_error: true, content: "BLOCKED (guard-lifecycle-ready, plugin pipeline-core): GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN: cannot wait" }] } };
  assert.equal(stop(root, [text(signingText(root)), toolUse(waitFor(root)), refusal, text(signingText(root))], { sessionId: "r2" }).decision, "block", "refused wait, then the text, then the end of the turn: the D1 shape");
  const guardText = { ...refusal, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "tu1", content: "BLOCKED (guard-lifecycle-ready, plugin pipeline-core): GUARD-PROOF-WAIT-ROOT-MISSING: no --root" }] } };
  assert.equal(stop(root, [text(signingText(root)), toolUse(waitFor(root)), guardText], { sessionId: "r3" }).decision, "block", "a guard refusal without an error flag counts as refused too");
  assert.deepEqual(stop(root, [text(signingText(root)), toolUse(waitFor(root)), refusal, toolUse(waitFor(root), "tu2"), toolResult("Command running in background with ID: b2")], { sessionId: "r4" }), {}, "the identical wait issued again after the refusal is a running wait");
});

test("C72 W1-E1 (3): the real printed command (copy-safe, wrapped over several lines, POSIX and PowerShell) is recognised as shown", () => {
  const root = freshRoot();
  const request = join(root, REQUEST);
  const real = boundedCopySafeCommand({ executable: process.execPath, argv: [PO_HUMAN_APPROVAL_SCRIPT, "sign-intent", "--repo-root", root, "--request", request], forceCopyCommand: true });
  for (const platform of ["linux", "win32"]) {
    const sentence = poNowSentence(real, PROOF, platform);
    assert.ok(sentence.split("\n").length > 3, `${platform}: the printed command is wrapped over several lines`);
    assert.equal(stop(root, [text(sentence)], { sessionId: `real-${platform}` }).decision, "block", `${platform}: shown, no wait`);
    assert.deepEqual(stop(root, [text(sentence), toolUse(waitFor(root))], { sessionId: `real-${platform}-w` }), {}, `${platform}: shown, then waited`);
  }
});

test("C72 W1-E1 (3): a repository outside Pipeline governance is left alone", () => {
  const root = freshRoot({ governed: false });
  assert.deepEqual(stop(root, [text(signingText(root))]), {});
  assert.equal(existsSync(join(root, ".claude")), false, "no marker is written");
});

test("C72 W1-E1 (3): a command that only a tool result carries is never counted as shown; unreadable input never blocks", () => {
  const root = freshRoot();
  assert.deepEqual(stop(root, [toolResult(signingText(root))]), {});
  assert.deepEqual(stop(root, [text(signingText(root))], { sessionId: "" }), {}, "no session id: nothing to key the marker, so no block");
  assert.deepEqual(stop(root, [text(signingText(root))], { omitTranscript: true }), {});
  const garbage = spawnSync(process.execPath, [HOOK], { input: "{not json", encoding: "utf8" });
  assert.equal(garbage.status, 0);
  assert.equal(JSON.parse(garbage.stdout.trim() || "{}").decision, undefined);
});

test("C72 W1-E1 (3): a key-directory intent command is pending until a wait names its proof file", () => {
  const root = freshRoot();
  const intent = "c".repeat(64);
  const command = `node ${join(root, "po-human-approval.mjs")} sign-intent --repo-root ${root} --intent-sha256 ${intent}`;
  assert.equal(stop(root, [text(command)], { sessionId: "k1" }).decision, "block");
  assert.deepEqual(stop(root, [text(command), toolUse(waitFor(root, `/keys/proof-${intent}.json`))], { sessionId: "k2" }), {});
  assert.equal(JSON.parse(readFileSync(join(root, ".claude", ".proof-wait-stop-k1.json"), "utf8")).blocked.length, 1);
});
