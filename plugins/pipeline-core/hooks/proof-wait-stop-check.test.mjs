// SPDX-License-Identifier: SUL-1.0
// C72 W1-E1 (PO tile B10; AC-264 is the closest existing accepted criterion, Spec unchanged): the Claude Stop hook that refuses ending a turn with a
// signing command shown to the PO and no wait started after it. It blocks once per pending proof and never traps the session.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { boundedCopySafeCommand } from "../lib/copy-safe-command.mjs";
import { PROJECT_IGNORE_SEED } from "../lib/project-onboarding-v3-c34-1.mjs";
import { renderHumanStep } from "../lib/human-command-render.mjs";
import { awaitSignatureFields, poNowSentence, PROOF_WAIT_SCRIPT } from "../lib/signed-proof-wait.mjs";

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

function stop(root, records, { sessionId = "sess-1", active = false, omitTranscript = false, env = {} } = {}) {
  const transcriptPath = join(root, "session.jsonl");
  writeFileSync(transcriptPath, records.map((record) => `${JSON.stringify(record)}\n`).join(""));
  const input = { session_id: sessionId, cwd: root, hook_event_name: "Stop", stop_hook_active: active, ...(omitTranscript ? {} : { transcript_path: transcriptPath }) };
  const run = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(input), encoding: "utf8", env: { ...process.env, CLAUDE_PROJECT_DIR: root, ...env } });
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
  assert.match(blocked.reason, /run_in_background: true/u);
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
  assert.deepEqual(stop(root, [text(signingText(root)), toolUse(waitFor(root)), text(signingText(root))], { sessionId: "a" }), {});
  assert.deepEqual(stop(root, [toolUse(waitFor(root)), text(signingText(root))], { sessionId: "b" }), {}, "Waiter v2: wait started first in the current turn with final signing text passes");
  assert.equal(stop(root, [toolUse(waitFor(root)), p1Prompt("next turn"), text(signingText(root))], { sessionId: "b2" }).decision, "block", "an earlier-turn wait does not cover a newly shown signing command");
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
  assert.deepEqual(stop(root, [text(signingText(root)), toolUse(waitFor(root)), refusal, toolUse(waitFor(root), "tu2"), toolResult("Command running in background with ID: b2"), text(signingText(root))], { sessionId: "r4" }), {}, "the identical wait issued again after the refusal is a running wait");
});

test("C102-W5 (zero timeout loops): a wait that timed out (exit 0, status awaiting-signature) closes the wait requirement cleanly alongside proof-present", () => {
  const root = freshRoot();
  const timedOut = (id = "tu1") => ({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: JSON.stringify({ status: "awaiting-signature", code: "PROOF-WAIT-TIMEOUT", proofPath: PROOF, waitedSeconds: 570 }) }] } });
  for (const s of [
    [[text(signingText(root)), toolUse(waitFor(root)), timedOut()], { sessionId: "t1" }],
    [[text(signingText(root)), toolUse(waitFor(root)), timedOut(), text("Still waiting for PO signature.")], { sessionId: "t2" }],
    [[text(signingText(root)), toolUse(waitFor(root)), toolResult("Command running in background with ID: b1"), timedOut("bo1")], { sessionId: "t3" }],
    [[text(signingText(root)), toolUse(waitFor(root)), timedOut(), toolUse(waitFor(root), "tu2"), toolResult(JSON.stringify({ status: "proof-present", proofPath: PROOF }))], { sessionId: "t4" }],
    [[text(signingText(root)), toolUse(waitFor(root)), toolResult(JSON.stringify({ status: "awaiting-signature", code: "PROOF-WAIT-TIMEOUT", proofPath: "scratch/design-approval-proof-ffffffffffff.json" })), text(signingText(root))], { sessionId: "t5" }],
  ]) assert.deepEqual(stop(root, ...s), {});
  const otherTimeout = stop(root, [text(signingText(root)), toolUse(waitFor(root)), toolResult(JSON.stringify({ status: "awaiting-signature", code: "PROOF-WAIT-TIMEOUT", proofPath: "scratch/design-approval-proof-ffffffffffff.json" }))], { sessionId: "t6" });
  assert.equal(otherTimeout.decision, "block", "a timeout that names another proof leaves this wait running, so missing final text triggers final-text once");
  assert.match(otherTimeout.reason, /do not start a second wait/u);
});

test("C72 W1-E1 (3): the real printed command (copy-safe, wrapped over several lines, POSIX and PowerShell) is recognised as shown", () => {
  const root = freshRoot();
  const request = join(root, REQUEST);
  const real = boundedCopySafeCommand({ executable: process.execPath, argv: [PO_HUMAN_APPROVAL_SCRIPT, "sign-intent", "--repo-root", root, "--request", request], forceCopyCommand: true });
  for (const platform of ["linux", "win32"]) {
    const sentence = poNowSentence(real, PROOF, platform);
    assert.ok(sentence.split("\n").length > 3, `${platform}: the printed command is wrapped over several lines`);
    assert.equal(stop(root, [text(sentence)], { sessionId: `real-${platform}` }).decision, "block");
    assert.deepEqual(stop(root, [text(sentence), toolUse(waitFor(root)), text(sentence)], { sessionId: `real-${platform}-w` }), {}, `${platform}: shown, then waited, then final text`);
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
  assert.deepEqual(stop(root, [text(command), toolUse(waitFor(root, `/keys/proof-${intent}.json`)), text(command)], { sessionId: "k2" }), {});
  assert.ok(existsSync(join(root, ".claude", ".proof-wait-stop-k1.json")));
});

// C72 W2-E (B10 rest; PO tile B10, AC-264 is the closest existing accepted criterion, Spec unchanged): the Codex and Antigravity surfaces of the stop check share the core of the Claude hook; the
// printers that built their own signing sentence print the pair. The record shapes are the Codex rollout's `response_item` payloads (message / function_call / function_call_output) and the Antigravity
// brain transcript's `PLANNER_RESPONSE` steps; a tool step of the Antigravity transcript is read through every string it carries (its record type is not measured on a live ceremony).
const codexText = (value) => ({ type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: value }] } });
const codexCall = (command, id = "c1") => ({ type: "response_item", payload: { type: "function_call", name: "shell", call_id: id, arguments: JSON.stringify({ command: ["bash", "-lc", command] }) } });
const codexOut = (output, id = "c1") => ({ type: "response_item", payload: { type: "function_call_output", call_id: id, output } });
const agyText = (value, extra = {}) => ({ type: "PLANNER_RESPONSE", step_index: 1, content: value, ...extra });
const agyStep = (command) => ({ type: "RUN_COMMAND", step_index: 2, command, content: "started" });
const HOOK_ANTIGRAVITY = fileURLToPath(new URL("./antigravity-stop-hook.mjs", import.meta.url));

function stopCodex(root, records, { sessionId = "cx-1", active = false, env = {} } = {}) {
  const transcriptPath = join(root, "rollout.jsonl");
  writeFileSync(transcriptPath, records.map((record) => `${JSON.stringify(record)}\n`).join(""));
  const input = { session_id: sessionId, cwd: root, hook_event_name: "Stop", stop_hook_active: active, transcript_path: transcriptPath };
  const run = spawnSync(process.execPath, [HOOK, "--runner", "codex"], { input: JSON.stringify(input), encoding: "utf8", env: { ...process.env, CLAUDE_PROJECT_DIR: root, ...env } });
  assert.equal(run.status, 0, run.stderr);
  return run.stdout.trim() === "" ? {} : JSON.parse(run.stdout.trim());
}

function stopAntigravity(root, records, { sessionId = "ag-1", env = {} } = {}) {
  const artifacts = join(root, "brain", sessionId);
  mkdirSync(join(artifacts, ".system_generated", "logs"), { recursive: true });
  writeFileSync(join(artifacts, ".system_generated", "logs", "transcript.jsonl"), records.map((record) => `${JSON.stringify(record)}\n`).join(""));
  const input = { conversationId: sessionId, cwd: root, workspacePaths: [root], artifactDirectoryPath: artifacts, hook_event_name: "Stop" };
  const run = spawnSync(process.execPath, [HOOK_ANTIGRAVITY], { input: JSON.stringify(input), encoding: "utf8", env: { ...process.env, CLAUDE_PROJECT_DIR: root, ...env } });
  assert.equal(run.status, 0, run.stderr);
  return { stdout: run.stdout.trim(), stderr: run.stderr };
}

test("C72 W2-E (B10): Codex surface: a signing command in assistant text with no wait after it blocks the stop once; a wait after it, a refused wait and a present proof are judged as for Claude", () => {
  const root = freshRoot();
  assert.equal(stopCodex(root, [codexText(signingText(root))]).decision, "block");
  assert.deepEqual(stopCodex(root, [codexText(signingText(root))]), {}, "same pending proof passes on second stop");
  assert.deepEqual(stopCodex(root, [codexText(signingText(root)), codexCall(waitFor(root))], { sessionId: "cx-2" }), {});
  assert.equal(stopCodex(root, [codexCall(waitFor(root)), codexText(signingText(root))], { sessionId: "cx-3" }).decision, "block");
  const refused = codexOut("BLOCKED (guard-lifecycle-ready, plugin pipeline-core): GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN: cannot wait");
  assert.equal(stopCodex(root, [codexText(signingText(root)), codexCall(waitFor(root)), refused], { sessionId: "cx-4" }).decision, "block");
  assert.deepEqual(stopCodex(root, [codexText(signingText(root)), codexCall(waitFor(root)), refused, codexCall(waitFor(root), "c2"), codexOut("running", "c2")], { sessionId: "cx-5" }), {});
  assert.deepEqual(stopCodex(root, [codexText(signingText(root))], { sessionId: "cx-6", active: true }), {});
  assert.deepEqual(stopCodex(root, [codexOut(signingText(root))], { sessionId: "cx-7" }), {});
});

test("C72 W2-E (B10): Codex surface is registered on the Stop event beside the existing entry", () => {
  const stop = JSON.parse(readFileSync(fileURLToPath(new URL("./codex-hooks.json", import.meta.url)), "utf8")).hooks.Stop;
  const commands = stop.flatMap((entry) => entry.hooks.map((hook) => hook.command));
  assert.ok(commands.some((command) => command.includes("hooks/publication-readback-stop.mjs")), "the existing Stop entry stays");
  assert.ok(commands.some((command) => command.includes("hooks/proof-wait-stop-check.mjs") && command.includes("--runner codex")), "the proof-wait stop check runs on Codex");
});

test("C72 W2-E (B10): Antigravity surface: the Stop hook cannot hold a turn, so a pending signature without a wait is said on stderr once and stdout stays {}", () => {
  const root = freshRoot();
  const noted = stopAntigravity(root, [agyText(signingText(root))]);
  assert.equal(noted.stdout, "{}");
  assert.ok(noted.stderr.includes("[pipeline-proof-wait]"));
  assert.match(noted.stderr, /start the wait now/u);
  assert.match(noted.stderr, /run_command with WaitMsBeforeAsync: 500/u);
  assert.equal(stopAntigravity(root, [agyText(signingText(root))]).stderr.includes("[pipeline-proof-wait]"), false, "said once per pending proof");
  const waited = stopAntigravity(root, [agyText(signingText(root)), agyStep(waitFor(root)), agyText(signingText(root))], { sessionId: "ag-2" });
  assert.equal(waited.stdout, "{}");
  assert.doesNotMatch(waited.stderr, /\[pipeline-proof-wait\]/u, "a wait started after the command with final text passes");
  const missingFinal = stopAntigravity(root, [agyText(signingText(root)), agyStep(waitFor(root))], { sessionId: "ag-3" });
  assert.equal(missingFinal.stdout, "{}");
  assert.ok(missingFinal.stderr.includes("[pipeline-proof-wait]"));
  assert.match(missingFinal.stderr, /do not start a second wait/u);
  assert.doesNotMatch(missingFinal.stderr, /start the wait now/u);
});

test("C72 W2-E (B10): the critical-proof refusals that send the agent to a fresh signing command name the signing-and-wait pair and the wait that follows", async () => {
  const { criticalProofRefusalHint } = await import("../scripts/pipeline-state-c34-11.mjs");
  for (const code of ["CRITICAL-ACTION-PROOF-EXPIRED", "CRITICAL-ACTION-REQUEST-MISMATCH"]) {
    const hint = criticalProofRefusalHint(code);
    assert.ok(/awaitSignature\.signAndWaitPair/u.test(hint) && /awaitSignature\.poNow/u.test(hint), hint);
    assert.equal(/never end the turn without a running wait/u.test(hint), false);
  }
  assert.equal(criticalProofRefusalHint("CRITICAL-PROOF-EXTERNAL-PATH", "", { request: "scratch/a", authority: "scratch/b", proof: "scratch/c" }).includes("awaitSignature.poNow"), false);
});

test("C72 W2-E (B10): the design-approval and mini-plan printer print the signing command and its wait as one pair under auto and chat-reply under off", async () => {
  const mod = await import("../scripts/pipeline-state-c34-13.mjs");
  const root = freshRoot();
  const autoBlock = mod.signAndWaitBlock({ root, proofPath: PROOF, signCommandText: signingText(root) });
  assert.ok(autoBlock.includes(signingText(root)) && /proof-wait\.mjs/u.test(autoBlock) && /run_in_background: true/u.test(autoBlock) && /WaitMsBeforeAsync: 500/u.test(autoBlock) && /exec_command/u.test(autoBlock));
  writeFileSync(join(root, "pipeline.user.yaml"), "gates:\n  signature_wait: off\n");
  const offBlock = mod.signAndWaitBlock({ root, proofPath: PROOF, signCommandText: signingText(root), env: {} });
  assert.ok(offBlock.includes(signingText(root)) && !/proof-wait\.mjs|run_in_background/u.test(offBlock) && /wait for the PO's chat reply/u.test(offBlock));
});

// C72 W6-RC (W5-A follow-up): W5-A made `--proof-request` an accepted alias of `--request` for sign-intent, so a signing command shown with the alias is a pending signature too.
// The printers keep `--request` (Coordinator decision); the reader of the Stop check accepts both spellings.
test("C72 W6-RC: a sign-intent command shown with --proof-request is pending exactly like one with --request; a wait after it, a proof on disk and a proof-present result close it", () => {
  const aliased = (root) => signingText(root).replace(` --request ${REQUEST}`, ` --proof-request ${REQUEST}`);
  const root = freshRoot();
  assert.ok(aliased(root).includes("--proof-request"), "fixture uses the alias spelling");
  assert.equal(stop(root, [text(aliased(root))], { sessionId: "alias-1" }).decision, "block");
  assert.deepEqual(stop(root, [text(aliased(root)), toolUse(waitFor(root)), text(aliased(root))], { sessionId: "alias-2" }), {});
  assert.deepEqual(stop(root, [toolUse(waitFor(root)), text(aliased(root))], { sessionId: "alias-3" }), {}, "Waiter v2: wait first then final --proof-request text passes");
  assert.equal(stop(root, [toolUse(waitFor(root)), p1Prompt("next turn"), text(aliased(root))], { sessionId: "alias-3b" }).decision, "block", "earlier-turn wait does not cover --proof-request shown in new turn");
  const present = freshRoot();
  writeFileSync(join(present, PROOF), `${JSON.stringify({ schema: "pipeline.po-approval-proof.v1" })}\n`);
  assert.deepEqual(stop(present, [text(aliased(present))], { sessionId: "alias-4" }), {}, "the proof is on disk");
  const done = freshRoot();
  assert.deepEqual(stop(done, [text(aliased(done)), toolResult(JSON.stringify({ status: "proof-present", proofPath: PROOF }))], { sessionId: "alias-5" }), {}, "the ceremony finished");
  const quoted = freshRoot();
  const shown = `node ${join(quoted, "po-human-approval.mjs")} sign-intent --repo-root ${quoted} '--proof-request' '${REQUEST}'`;
  assert.equal(stop(quoted, [text(shown)], { sessionId: "alias-6" }).decision, "block");
});

// C73 R2 (AGY 070_15, passes 20 and 25; AC-264 is the closest existing accepted criterion, Spec unchanged): the once-per-pending-proof marker of a non-Claude runner sat untracked in
// `.agent-pipeline/`, and the security scan and the close clean-tree check then refused a dirty tree. It now lives in `scratch/` (ignored by the onboarding seed) and is removed once no
// proof is pending any more (the wait started or the proof landed); the once-per-pending-proof guarantee is unchanged.
const untrackedMarkers = (root) => spawnSync("git", ["status", "--porcelain", "--untracked-files=all"], { cwd: root, encoding: "utf8" }).stdout.split("\n").filter((line) => line.includes("proof-wait-stop"));
const markerFiles = (root) => ["", ".claude", ".agent-pipeline", "scratch"].flatMap((dir) => (existsSync(join(root, dir)) ? readdirSync(join(root, dir)) : []).filter((name) => name.startsWith(".proof-wait-stop-")));

test("C73 R2: a pending non-Claude marker is not in git status of a freshly onboarded project, and the marker is gone after the wait started; the block is still once per pending proof", () => {
  const root = freshRoot();
  writeFileSync(join(root, ".gitignore"), PROJECT_IGNORE_SEED);
  assert.equal(stopCodex(root, [codexText(signingText(root))]).decision, "block");
  assert.deepEqual(untrackedMarkers(root), [], "marker in scratch/ is gitignored");
  assert.ok(markerFiles(root).length === 1);
  assert.deepEqual(stopCodex(root, [codexText(signingText(root))]), {}, "once per pending proof");
  assert.deepEqual(stopCodex(root, [codexText(signingText(root)), codexCall(waitFor(root))]), {}, "wait started");
  assert.deepEqual(untrackedMarkers(root), []);
  assert.deepEqual(markerFiles(root), [], "marker removed once no proof is pending");
  assert.deepEqual(stopCodex(root, [codexText(signingText(root))], { active: true }), {});
});

test("C73 R2: the Claude marker is removed too once the wait started, and a stop_hook_active continuation keeps the pending marker", () => {
  const root = freshRoot(), agy = freshRoot();
  assert.equal(stop(root, [text(signingText(root))]).decision, "block");
  assert.deepEqual(stop(root, [text(signingText(root))], { active: true }), {});
  assert.ok(markerFiles(root).length === 1, "stop_hook_active keeps pending marker");
  assert.deepEqual(stop(root, [text(signingText(root)), toolUse(waitFor(root)), text(signingText(root))]), {});
  assert.ok(stopAntigravity(agy, [agyText(signingText(agy))]).stderr.includes("[pipeline-proof-wait]") === true);
  assert.ok(markerFiles(agy).length === 1);
  stopAntigravity(agy, [agyText(signingText(agy)), agyStep(waitFor(agy)), agyText(signingText(agy))]);
  assert.ok(markerFiles(root).length === 0 && markerFiles(agy).length === 0);
});

// C73 G2 (CX5, CX5b, AG6d; AC-264 is the closest existing accepted criterion, Spec unchanged). Measured in a Codex run: exec_command has no background mode, the agent started the wait with a
// 1 s yield and ended the turn (the wait died with it); the Stop hook also asked for a second wait because the first named another node binary.
const codexExec = (cmd, id = "c1") => ({ type: "response_item", payload: { type: "function_call", name: "exec_command", call_id: id, arguments: JSON.stringify({ cmd, yield_time_ms: 1000 }) } });
const codexArgv = (argv, id = "c1") => ({ type: "response_item", payload: { type: "function_call", name: "shell", call_id: id, arguments: JSON.stringify({ command: argv }) } });
const YIELDED = "Chunk ID: a1b2c3\nWall time: 1.0021 seconds\nProcess running with session ID 4711\nOriginal token count: 0\nOutput:\n";
const finishedWith = (status) => `Chunk ID: d4e5f6\nWall time: 12.5 seconds\nProcess exited with code 0\nOriginal token count: 80\nOutput:\n${JSON.stringify({ schema: "pipeline.signed-proof-wait.v1", status, proofPath: PROOF })}\n`;
const writeStdin = (id) => ({ type: "response_item", payload: { type: "function_call", name: "write_stdin", call_id: id, arguments: JSON.stringify({ session_id: 4711, chars: "", yield_time_ms: 600000 }) } });

test("C73 G2 (CX5b): a wait is matched by its script and proof, never by the interpreter path: an argv array, another node binary, a quoted Windows path and exec_command's cmd all count as a running wait", () => {
  const root = freshRoot();
  const argv = ["/opt/other/node22/bin/node", PROOF_WAIT_SCRIPT, "--root", root, "--proof", PROOF, "--timeout", "570"];
  assert.deepEqual(stopCodex(root, [codexText(signingText(root)), codexArgv(argv)], { sessionId: "g2-a" }), {}, "an argv array whose last element is the timeout");
  assert.deepEqual(stopCodex(root, [codexText(signingText(root)), codexExec(`/opt/other/node22/bin/node "${PROOF_WAIT_SCRIPT}" --root "${root}" --proof ${PROOF} --timeout 570`)], { sessionId: "g2-b" }), {}, "exec_command cmd with another node binary");
  assert.deepEqual(stopCodex(root, [codexText(signingText(root)), codexCall(`& "C:\\Program Files\\nodejs\\node.exe" "${PROOF_WAIT_SCRIPT}" --root "${root}" --proof ${PROOF} --timeout 570`)], { sessionId: "g2-c" }), {}, "a quoted Windows interpreter path");
  assert.equal(stopCodex(root, [codexText(signingText(root)), codexArgv(argv.map((part) => (part === PROOF ? "scratch/other-proof-0123456789ab.json" : part)))], { sessionId: "g2-d" }).decision, "block", "a wait for another proof does not close this proof");
});

test("C73 G2 (CX5): a Codex wait that only yielded (the session is still running, nothing waits for the turn) holds the stop and names the Codex route; a finished or polled wait passes", () => {
  const root = freshRoot();
  const call = codexExec(`node "${PROOF_WAIT_SCRIPT}" --root "${root}" --proof ${PROOF} --timeout 570`);
  const yielded = stopCodex(root, [codexText(signingText(root)), call, codexOut(YIELDED)], { sessionId: "g2-e" });
  assert.equal(yielded.decision, "block");
  assert.match(yielded.reason, /exec_command/u);
  assert.match(yielded.reason, /yield_time_ms >= 600000/u);
  assert.match(yielded.reason, /write_stdin/u);
  assert.deepEqual(stopCodex(root, [codexText(signingText(root)), call, codexOut(finishedWith("proof-present"))], { sessionId: "g2-f" }), {});
  assert.deepEqual(stopCodex(root, [codexText(signingText(root)), call, codexOut(YIELDED), writeStdin("c2"), codexOut(finishedWith("proof-present"), "c2")], { sessionId: "g2-g" }), {});
  assert.deepEqual(stopCodex(root, [codexText(signingText(root)), call], { sessionId: "g2-h" }), {});
  assert.deepEqual(stopCodex(root, [codexText(signingText(root)), call, codexOut(YIELDED), writeStdin("c2"), codexOut(finishedWith("awaiting-signature"), "c2")], { sessionId: "g2-i" }), {}, "C102-W5: polled awaiting-signature closes the wait requirement");
  assert.deepEqual(stopCodex(root, [codexText(signingText(root)), call, codexOut(finishedWith("awaiting-signature"))], { sessionId: "g2-j" }), {}, "C102-W5: direct awaiting-signature closes the wait requirement");
});

test("C73 G2 (AG6d): the Antigravity reason carries the signing command, because the text before a tool call is folded and the PO reportedly saw no command", () => {
  const root = freshRoot();
  const noted = stopAntigravity(root, [agyText(signingText(root))], { sessionId: "g2-ag" });
  assert.equal(noted.stdout, "{}");
  assert.ok(noted.stderr.includes("[pipeline-proof-wait]") && noted.stderr.includes("sign-intent"));
});

// C76 P1 (live finding P-1, 2026-12-04; AC-264 is the closest existing accepted criterion, Spec unchanged). The wait guard admits a wait on the signing step's own result in the turn, because the text before a tool call is never
// persisted on this host; the visibility proof moves to the turn end: a turn that ends while that wait runs and whose FINAL text lacks the signing command is held once, with the repair "print the command".
const P1_PROOF = "scratch/critical-push-proof-0123456789ab.json";
const P1_SUBJECT = "a".repeat(64);
const p1Prompt = (value = "push it") => ({ type: "user", message: { role: "user", content: [{ type: "text", text: value }] } });
const p1Use = (id, command) => toolUse(command, id);
const p1Result = (id, content, isError = false) => ({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content, ...(isError ? { is_error: true } : {}) }] } });
function p1Sign(root, proofPath = P1_PROOF) {
  return renderHumanStep({ label: "human authorize-critical", executable: process.execPath, argv: [PO_HUMAN_APPROVAL_SCRIPT, "authorize-critical", "--repo-root", root, "--kind", "push", "--request", "scratch/critical-push-request-0123456789ab.json", "--authority", "scratch/critical-push-authority-0123456789ab.json"] });
}
const p1Fields = (root, subject = P1_SUBJECT) => awaitSignatureFields({ root, proofPath: P1_PROOF, subjectSha256: subject, signCommand: p1Sign(root) });
// The real shape of push-prepare's output: stdout is ONE pretty JSON document, followed by the human lines of stderr (the host's tool result is both).
const p1StepResult = (root, subject = P1_SUBJECT) => `${JSON.stringify({ ok: true, ready: true, report: { awaitSignature: p1Fields(root, subject) } }, null, 2)}\nHuman signature: authorizes only this prepared remote push.\n\n${p1Sign(root).text}\n`;
const P1_STEP = (name = "push-prepare.mjs") => join(dirname(PROOF_WAIT_SCRIPT), name);
const p1Wait = (root, subject = P1_SUBJECT) => `node "${PROOF_WAIT_SCRIPT}" --root "${root}" --proof ${P1_PROOF}${subject === null ? "" : ` --subject ${subject}`} --timeout 570`;
// The measured turn: the step ran, then the wait was started with no text before it (the host never persisted it).
const p1Turn = (root, subject = P1_SUBJECT) => [p1Prompt(), p1Use("toolu_step", `node ${P1_STEP()} --by po --remote origin --destination refs/heads/main`), p1Result("toolu_step", p1StepResult(root, subject)), p1Use("toolu_wait", p1Wait(root, subject)), p1Result("toolu_wait", "Command running in background with ID: bg1")];

test("C76 P1 (5): a turn that ends while the wait runs, the signing step printed the command in this turn and the FINAL text lacks it, is held once with the repair 'print the command' and no second wait", () => {
  const root = freshRoot();
  const blocked = stop(root, [...p1Turn(root), text("The signature is awaited.")], { sessionId: "p1-a" });
  assert.equal(blocked.decision, "block");
  assert.match(blocked.reason, /final text/iu);
  assert.match(blocked.reason, /do not start a second wait/u);
  assert.deepEqual(stop(root, [...p1Turn(root), text("Still waiting.")], { sessionId: "p1-b", active: true }), {});
  assert.deepEqual(markerFiles(root), [".proof-wait-stop-p1-a.json"]);
});

test("C76 P1 (6): the final text that repeats the poNow sentence with its command passes; Waiter v2 also catches a running wait without a same-turn signing step, and passes a later turn, refused wait, present proof", () => {
  const root = freshRoot();
  const fields = p1Fields(root), present = freshRoot(), queued = p1Turn(root);
  assert.deepEqual(stop(root, [...p1Turn(root), text(fields.poNow)], { sessionId: "p1-c" }), {});
  assert.equal(stop(root, [...p1Turn(root), text(`${fields.poNow.split("\n")[0]}`)], { sessionId: "p1-c2" }).decision, "block", "banner alone is not the signing command");
  assert.equal(stop(root, [p1Prompt(), p1Use("toolu_step", `node ${P1_STEP()}`), p1Result("toolu_step", p1StepResult(root)), text(fields.poNow), p1Use("toolu_wait", p1Wait(root)), p1Result("toolu_wait", "Command running in background with ID: bg1"), text("Waiting.")], { sessionId: "p1-d" }).decision, "block", "command came before the wait, not final text");
  assert.equal(stop(root, [p1Prompt(), p1Use("toolu_wait", p1Wait(root)), p1Result("toolu_wait", "Command running in background with ID: bg1"), text("Waiting.")], { sessionId: "p1-e" }).decision, "block", "C102-W5: running wait from an earlier-turn signing step still requires final text");
  assert.deepEqual(stop(root, [p1Prompt(), p1Use("toolu_wait", p1Wait(root)), p1Result("toolu_wait", "Command running in background with ID: bg1"), text(fields.poNow)], { sessionId: "p1-e2" }), {});
  assert.deepEqual(stop(root, [...p1Turn(root), p1Prompt("a later turn"), text("Waiting.")], { sessionId: "p1-f" }), {});
  const refused = [p1Prompt(), p1Use("toolu_step", `node ${P1_STEP()}`), p1Result("toolu_step", p1StepResult(root)), p1Use("toolu_wait", p1Wait(root)), p1Result("toolu_wait", "BLOCKED (guard-lifecycle-ready, plugin pipeline-core): GUARD-PROOF-WAIT-FOREGROUND: x", true), text("Waiting.")];
  writeFileSync(join(present, P1_PROOF), `${JSON.stringify({ schema: "pipeline.po-approval-proof.v1" })}\n`);
  queued[4] = { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_wait", content: "Command running in background with ID: bg1" }, { type: "text", text: "continue" }] } };
  assert.deepEqual(stop(root, refused, { sessionId: "p1-g" }), {});
  assert.equal(stop(present, [...p1Turn(present), text("Waiting.")], { sessionId: "p1-h0" }).decision, "block", "stale proof on disk keeps wait alive");
  assert.deepEqual(stop(present, [...p1Turn(present, null), text("Waiting.")], { sessionId: "p1-h" }), {});
  assert.deepEqual(stop(root, [...p1Turn(root), p1Result("toolu_wait", JSON.stringify({ status: "proof-present", proofPath: P1_PROOF })), text("Signed.")], { sessionId: "p1-i" }), {});
  assert.equal(stop(root, [...queued, text("Waiting.")], { sessionId: "p1-j" }).decision, "block", "queued prompt with tool_result never starts a turn");
});

test("C76 P1 (7): the merged acceptance-and-push proof is held at the turn end when the final text has the command but not the test list; the full card passes", () => {
  const root = freshRoot();
  const proof = "scratch/acceptance-push-proof-0123456789ab.json";
  writeFileSync(join(root, "scratch", "acceptance-push-request-0123456789ab.json"), JSON.stringify({ schema: "pipeline.feature-acceptance-push-request.v1", language: "en", subject: { acceptance: { start: { path: "README.md" }, criteria: { ids: ["AC-1"] } } } }));
  const fields = awaitSignatureFields({ root, proofPath: proof });
  const wait = `node "${PROOF_WAIT_SCRIPT}" --root "${root}" --proof ${proof} --timeout 570`;
  const turn = [p1Prompt(), p1Use("toolu_step", `node ${P1_STEP("pipeline-state.mjs")} request-acceptance`), p1Result("toolu_step", `${JSON.stringify({ awaitSignature: fields }, null, 2)}\n`), p1Use("toolu_wait", wait), p1Result("toolu_wait", "Command running in background with ID: bg1")];
  assert.equal(stop(root, [...turn, text(fields.poNow)], { sessionId: "p1-k" }).decision, "block", "command without test list");
  const card = `${fields.poNow}\nStart: README.md. Criteria: AC-1. I tested this result and accept it, and it may be pushed.`;
  assert.deepEqual(stop(root, [...turn, text(card)], { sessionId: "p1-l" }), {}, "the command with the test list");
});

test("C102-W5 (Waiter v2): compact sign, authorize-critical, and Antigravity PLANNER_RESPONSE tool_calls + GENERIC are handled cleanly", () => {
  const root = freshRoot();
  const compactSign = `node ${PO_HUMAN_APPROVAL_SCRIPT} sign --request ${REQUEST}`;
  assert.equal(stop(root, [text(compactSign)], { sessionId: "w2-compact-1" }).decision, "block");
  assert.deepEqual(stop(root, [p1Prompt(), p1Use("w", waitFor(root)), p1Result("w", "Command running in background with ID: b1"), text(compactSign)], { sessionId: "w2-compact-2" }), {});
  const authCrit = p1Sign(root).command;
  assert.equal(stop(root, [text(authCrit)], { sessionId: "w2-crit-1" }).decision, "block");
  assert.deepEqual(stop(root, [text(authCrit), p1Use("w", p1Wait(root, null)), text(authCrit)], { sessionId: "w2-crit-2" }), {});

  // Antigravity PLANNER_RESPONSE.tool_calls + GENERIC flow:
  const agyTurn = [
    { type: "USER_INPUT", step_index: 0, content: "proceed" },
    agyText("Starting wait.", { step_index: 1, tool_calls: [{ name: "run_command", args: { CommandLine: waitFor(root) } }] }),
    { type: "GENERIC", step_index: 2, content: "Background command running" },
  ];
  const agyBlocked = stopAntigravity(root, [...agyTurn, agyText("Waiting for PO.", { step_index: 3 })], { sessionId: "w2-ag-ft1" });
  assert.equal(agyBlocked.stdout, "{}");
  assert.ok(agyBlocked.stderr.includes("[pipeline-proof-wait]"));
  assert.match(agyBlocked.stderr, /do not start a second wait/u);
  assert.equal(stopAntigravity(root, [...agyTurn, agyText(signingText(root), { step_index: 3 })], { sessionId: "w2-ag-ft2" }).stderr.includes("[pipeline-proof-wait]"), false);
  assert.equal(stopAntigravity(root, [...agyTurn, { type: "GENERIC", step_index: 3, content: JSON.stringify({ status: "awaiting-signature", proofPath: PROOF }) }, agyText("Timed out.", { step_index: 4 })], { sessionId: "w2-ag-to" }).stderr.includes("[pipeline-proof-wait]"), false, "awaiting-signature closes Antigravity wait cleanly");
});

test("C102-W5 (Waiter v2): gates.signature_wait off (pipeline.user.yaml and PIPELINE_SIGNATURE_WAIT=off) disables Stop blocks and writes no markers across all 3 runners", () => {
  const yamlOffRoot = freshRoot();
  writeFileSync(join(yamlOffRoot, "pipeline.user.yaml"), "gates:\n  signature_wait: off\n");
  assert.deepEqual(stop(yamlOffRoot, [text(signingText(yamlOffRoot))], { sessionId: "off-cl-1" }), {});
  assert.deepEqual(stopCodex(yamlOffRoot, [codexText(signingText(yamlOffRoot))], { sessionId: "off-cx-1" }), {});
  const agyOff = stopAntigravity(yamlOffRoot, [agyText(signingText(yamlOffRoot))], { sessionId: "off-ag-1" });
  assert.equal(agyOff.stdout, "{}");
  assert.equal(agyOff.stderr.includes("[pipeline-proof-wait]"), false);
  assert.deepEqual(markerFiles(yamlOffRoot), []);

  // Env override off on default auto root, and env override auto on yaml-off root:
  const defaultRoot = freshRoot();
  assert.deepEqual(stop(defaultRoot, [text(signingText(defaultRoot))], { sessionId: "env-off-cl", env: { PIPELINE_SIGNATURE_WAIT: "off" } }), {});
  assert.deepEqual(stopCodex(defaultRoot, [codexText(signingText(defaultRoot))], { sessionId: "env-off-cx", env: { PIPELINE_SIGNATURE_WAIT: "off" } }), {});
  assert.equal(stopAntigravity(defaultRoot, [agyText(signingText(defaultRoot))], { sessionId: "env-off-ag", env: { PIPELINE_SIGNATURE_WAIT: "off" } }).stderr.includes("[pipeline-proof-wait]"), false);
  assert.deepEqual(markerFiles(defaultRoot), []);

  assert.equal(stop(yamlOffRoot, [text(signingText(yamlOffRoot))], { sessionId: "env-on-cl", env: { PIPELINE_SIGNATURE_WAIT: "auto" } }).decision, "block");
  assert.equal(stopCodex(yamlOffRoot, [codexText(signingText(yamlOffRoot))], { sessionId: "env-on-cx", env: { PIPELINE_SIGNATURE_WAIT: "auto" } }).decision, "block");
  assert.equal(stopAntigravity(yamlOffRoot, [agyText(signingText(yamlOffRoot))], { sessionId: "env-on-ag", env: { PIPELINE_SIGNATURE_WAIT: "auto" } }).stderr.includes("[pipeline-proof-wait]"), true);
});

test("C106 CX-01: Codex 0.177.4 code_mode custom_tool_call and custom_tool_call_output close waits cleanly on escaped proof-present/awaiting-signature and hold on yielded or refused waits", () => {
  const root = freshRoot();
  const codexCustomCall = (input, id = "ct1", name = "exec") => ({ type: "response_item", payload: { type: "custom_tool_call", name, call_id: id, input } });
  const codexCustomOut = (output, id = "ct1") => ({ type: "response_item", payload: { type: "custom_tool_call_output", call_id: id, output } });
  const execWait = `const p="/opt/plugin"; await tools.exec_command({cmd:\`node \${p}/scripts/proof-wait.mjs --root "${root}" --proof ${PROOF} --timeout 570\`, yield_time_ms: 600000});`;
  const wrappedOut = (status) => [{ type: "input_text", text: "Script completed\nWall time 5.1 seconds\nOutput:\n" }, { type: "input_text", text: JSON.stringify({ chunk_id: "55a934", exit_code: 0, output: JSON.stringify({ schema: "pipeline.signed-proof-wait.v1", status, proofPath: PROOF }) }) }];
  const wrappedYield = [{ type: "input_text", text: "Script completed\nOutput:\n" }, { type: "input_text", text: JSON.stringify({ chunk_id: "f44a7c", wall_time_seconds: 1.0, session_id: 40609, output: "" }) }];
  const wrappedRefusal = [{ type: "input_text", text: "Script error:\nCommand blocked by PreToolUse hook: BLOCKED (guard-lifecycle-ready, plugin pipeline-core): GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN" }];
  const pollCall = codexCustomCall("text(await tools.write_stdin({session_id:40609,chars:\"\",yield_time_ms:60000}))", "ct2", "exec");

  assert.deepEqual(stopCodex(root, [codexText(signingText(root)), codexCustomCall(execWait)], { sessionId: "cx-cm-1" }), {}, "custom_tool_call exec wait satisfies pending proof");
  assert.deepEqual(stopCodex(root, [codexText(signingText(root)), codexCustomCall(execWait), codexCustomOut(wrappedOut("proof-present"))], { sessionId: "cx-cm-2" }), {}, "escaped proof-present closes ceremony");
  assert.deepEqual(stopCodex(root, [codexText(signingText(root)), codexCustomCall(execWait), codexCustomOut(wrappedOut("awaiting-signature"))], { sessionId: "cx-cm-3" }), {}, "escaped awaiting-signature closes ceremony");
  assert.deepEqual(stopCodex(root, [codexText(signingText(root)), codexCustomCall("await tools.exec_command({cmd: dynamicWait})"), codexCustomOut(wrappedOut("proof-present"))], { sessionId: "cx-cm-4" }), {}, "escaped proof-present closes ceremony even when cmd used a variable");
  assert.equal(stopCodex(root, [codexText(signingText(root)), codexCustomCall(execWait), codexCustomOut(wrappedYield)], { sessionId: "cx-cm-5" }).decision, "block", "yielded code_mode exec_command holds stop");
  assert.deepEqual(stopCodex(root, [codexText(signingText(root)), codexCustomCall(execWait), codexCustomOut(wrappedYield), pollCall, codexCustomOut(wrappedOut("proof-present"), "ct2")], { sessionId: "cx-cm-6" }), {}, "polled code_mode write_stdin collecting proof-present passes");
  assert.equal(stopCodex(root, [codexText(signingText(root)), codexCustomCall(execWait), codexCustomOut(wrappedRefusal)], { sessionId: "cx-cm-7" }).decision, "block", "refused custom_tool_call wait stays pending");
});

test("C107-M2: background proof-wait started BEFORE poNow in Turn 1 prevents false-positive Stop block after Turn 2 push, while refused/errored pre-waits still block", () => {
  const root = freshRoot();
  const fields = p1Fields(root);

  // 1. Claude: Turn 1 runs proof-wait in background BEFORE showing critical poNow, then Turn 2 pushes -> Stop passes (no false-positive block).
  const turn1CriticalPreWait = [
    p1Prompt("prepare push"),
    p1Use("toolu_step", `node ${P1_STEP()}`),
    p1Result("toolu_step", p1StepResult(root)),
    p1Use("toolu_wait", p1Wait(root)),
    p1Result("toolu_wait", "Command running in background with ID: bg1"),
    text(fields.poNow),
  ];
  assert.deepEqual(stop(root, turn1CriticalPreWait, { sessionId: "m2-cl-t1" }), {}, "Turn 1 passes");
  const turn2AfterPush = [
    ...turn1CriticalPreWait,
    p1Prompt("Signed, please push"),
    p1Use("toolu_push", "git push origin main"),
    p1Result("toolu_push", "Everything up-to-date"),
    text("Push completed."),
  ];
  assert.deepEqual(stop(root, turn2AfterPush, { sessionId: "m2-cl-t2" }), {}, "Turn 2 after push has no false-positive block");

  // 2. Claude: Turn 1 runs proof-wait in background BEFORE showing sign-intent text, then Turn 2 finishes -> Stop passes.
  const turn1SignPreWait = [
    p1Prompt("prepare sign"),
    p1Use("toolu_wait_s", waitFor(root)),
    p1Result("toolu_wait_s", "Command running in background with ID: bg2"),
    text(signingText(root)),
  ];
  assert.deepEqual(stop(root, [...turn1SignPreWait, p1Prompt("done"), text("Finished.")], { sessionId: "m2-cl-sign" }), {});

  // 3. Claude: Turn 1 pre-wait that was REFUSED (or errored) does NOT cover poNow -> Turn 2 still blocks.
  const turn1RefusedPreWait = [
    p1Prompt("prepare push"),
    p1Use("toolu_wait_ref", p1Wait(root)),
    p1Result("toolu_wait_ref", "BLOCKED (guard-lifecycle-ready, plugin pipeline-core): GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN: refused", true),
    text(fields.poNow),
    p1Prompt("continue"),
    text("Done."),
  ];
  assert.equal(stop(root, turn1RefusedPreWait, { sessionId: "m2-cl-refused" }).decision, "block");

  // 4. Antigravity: Turn 1 runs proof-wait in PLANNER_RESPONSE before showing poNow, Turn 2 finishes -> no [pipeline-proof-wait] warning.
  const agyTurn1ThenTurn2 = [
    { type: "USER_INPUT", step_index: 0, content: "prepare push" },
    agyText("Starting wait.", { step_index: 1, tool_calls: [{ name: "run_command", args: { CommandLine: p1Wait(root) } }] }),
    { type: "GENERIC", step_index: 2, content: "Background command running" },
    agyText(fields.poNow, { step_index: 3 }),
    { type: "USER_INPUT", step_index: 4, content: "Signed, push" },
    agyText("Push completed.", { step_index: 5 }),
  ];
  const agyPass = stopAntigravity(root, agyTurn1ThenTurn2, { sessionId: "m2-ag-pass" });
  assert.equal(agyPass.stderr.includes("[pipeline-proof-wait]"), false, agyPass.stderr);

  // 5. Antigravity: refused/errored pre-wait does NOT cover poNow.
  const agyRefused = [
    { type: "USER_INPUT", step_index: 0, content: "prepare push" },
    agyText("Starting wait.", { step_index: 1, tool_calls: [{ name: "run_command", args: { CommandLine: p1Wait(root) } }] }),
    { type: "GENERIC", step_index: 2, error: "BLOCKED (guard-lifecycle-ready): GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN", content: "" },
    agyText(fields.poNow, { step_index: 3 }),
  ];
  const agyBlocked = stopAntigravity(root, agyRefused, { sessionId: "m2-ag-refused" });
  assert.equal(agyBlocked.stderr.includes("[pipeline-proof-wait]"), true, agyBlocked.stderr);
});

test("C110-W5-1: repeating verbatim poNow in final_answer (or same-proof PO reminder turn) after awaiting-signature passes without second wait, while new proof or next-turn push still waits", () => {
  const root = freshRoot();
  const codexUser = (v) => ({ type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: v }] } });
  const timedOut = codexOut(JSON.stringify({ status: "awaiting-signature", code: "PROOF-WAIT-TIMEOUT", proofPath: PROOF }));
  const turn1 = [codexUser("approve"), codexText(signingText(root)), codexCall(waitFor(root)), timedOut, codexText(signingText(root))];
  assert.deepEqual(stopCodex(root, turn1, { sessionId: "w5-1-same-turn" }), {}, "same-turn final_answer repeat passes");
  assert.deepEqual(stopCodex(root, [...turn1, codexUser("where is the command?"), codexText(signingText(root))], { sessionId: "w5-1-same-proof-t2" }), {}, "same-proof repeat in Turn 2 passes without second wait");
  const otherReq = signingText(root).replace(REQUEST, "scratch/design-approval-request-fedcba987654.json");
  assert.equal(stopCodex(root, [...turn1, codexUser("next feature"), codexText(otherReq)], { sessionId: "w5-1-new-proof-t2" }).decision, "block", "new proof in Turn 2 still requires wait");

  const critText = `node "${PO_HUMAN_APPROVAL_SCRIPT}" authorize-critical --repo-root "${root}" --kind push`;
  const critTimedOut = codexOut(JSON.stringify({ status: "awaiting-signature", code: "PROOF-WAIT-TIMEOUT", proofPath: P1_PROOF }));
  const critTurn1 = [codexUser("push"), codexText(critText), codexCall(p1Wait(root)), critTimedOut, codexText(critText)];
  assert.deepEqual(stopCodex(root, critTurn1, { sessionId: "w5-1-crit-same-turn" }), {}, "critical repeat in same-turn final_answer passes");
  assert.equal(stopCodex(root, [...critTurn1, codexUser("push next"), codexText(critText)], { sessionId: "w5-1-crit-next-turn" }).decision, "block", "new turn critical kind without proof filename still requires wait");
});

test("C111-2: merged acceptance stop names exact missing testList items when signing command is present and accepts natural German article variation", () => {
  const root = freshRoot();
  const proof = "scratch/acceptance-push-proof-abcdef012345.json";
  writeFileSync(join(root, "scratch", "acceptance-push-request-abcdef012345.json"), JSON.stringify({
    schema: "pipeline.feature-acceptance-push-request.v1", language: "de",
    subject: { acceptance: { start: { path: "README.md" }, criteria: { ids: ["AC-1", "AC-2", "AC-3"] } } },
  }));
  const fields = awaitSignatureFields({ root, proofPath: proof });
  const wait = `node "${PROOF_WAIT_SCRIPT}" --root "${root}" --proof ${proof} --timeout 570`;
  const turn = [p1Prompt("close"), p1Use("w1", wait), p1Result("w1", "Command running in background with ID: b1")];

  const partial = stop(root, [...turn, text(`${fields.poNow}\nREADME.md AC-1 bis AC-3.`)], { sessionId: "c111-2-partial" });
  assert.equal(partial.decision, "block");
  assert.match(partial.reason, /carries the signing command, but the required merged acceptance test list is incomplete/u);
  assert.match(partial.reason, /criterion id\(s\) \(AC-2\)/u);
  assert.match(partial.reason, /purpose sentence/u);
  assert.doesNotMatch(partial.reason, /does not carry the signing command/u);

  const germanVariant = `${fields.poNow}\nStart: README.md. AC-1, AC-2, AC-3. Ich habe das Ergebnis getestet und nehme es ab, es darf gepusht werden.`;
  assert.deepEqual(stop(root, [...turn, text(germanVariant)], { sessionId: "c111-2-de-ok" }), {}, "natural German article variation passes");
});


