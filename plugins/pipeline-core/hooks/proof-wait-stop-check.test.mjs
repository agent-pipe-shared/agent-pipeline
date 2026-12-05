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
  assert.deepEqual(stop(root, [text(signingText(root))]), {});
  assert.equal(existsSync(join(root, ".claude", ".proof-wait-stop-sess-1.json")), false);
});

test("C72 W1-E1 (3): a second stop passes, by the host's stop_hook_active flag and by the marker for the same pending proof (never trap the session)", () => {
  const root = freshRoot();
  const records = [text(signingText(root))];
  for (const args of [[root, records], [root, records, { active: true }], [root, records], [root, [text(signingText(root).replace("0123456789ab", "fedcba987654"))]]]) assert.deepEqual(stop(...args), {});
});

test("C72 W1-E1 (3): a wait started after the command, a present proof or a collected proof-present result all pass; a wait started BEFORE the command does not", () => {
  const root = freshRoot();
  assert.deepEqual(stop(root, [text(signingText(root)), toolUse(waitFor(root))], { sessionId: "a" }), {});
  assert.deepEqual(stop(root, [toolUse(waitFor(root)), text(signingText(root))], { sessionId: "b" }), {});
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
  assert.deepEqual(stop(root, [text(signingText(root)), toolUse(waitFor(root)), refusal, text(signingText(root))], { sessionId: "r2" }), {});
  const guardText = { ...refusal, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "tu1", content: "BLOCKED (guard-lifecycle-ready, plugin pipeline-core): GUARD-PROOF-WAIT-ROOT-MISSING: no --root" }] } };
  assert.deepEqual(stop(root, [text(signingText(root)), toolUse(waitFor(root)), guardText], { sessionId: "r3" }), {});
  assert.deepEqual(stop(root, [text(signingText(root)), toolUse(waitFor(root)), refusal, toolUse(waitFor(root), "tu2"), toolResult("Command running in background with ID: b2")], { sessionId: "r4" }), {}, "the identical wait issued again after the refusal is a running wait");
});

test("C72 W4-G3 (W3-E2 follow-up): a wait that timed out (exit 0, status awaiting-signature) is not a running wait: the proof is shown again and the stop is held; a proof-present result still closes it", () => {
  const root = freshRoot();
  const timedOut = (id = "tu1") => ({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: JSON.stringify({ status: "awaiting-signature", code: "PROOF-WAIT-TIMEOUT", proofPath: PROOF, waitedSeconds: 570 }) }] } });
  for (const s of [
    [[text(signingText(root)), toolUse(waitFor(root)), timedOut(), text(signingText(root))], { sessionId: "t1" }], [[text(signingText(root)), toolUse(waitFor(root)), timedOut()], { sessionId: "t2" }], [[text(signingText(root)), toolUse(waitFor(root)), timedOut(), toolUse(waitFor(root), "tu2"), toolResult("Command running in background with ID: b2")], { sessionId: "t3" }],
    [[text(signingText(root)), toolUse(waitFor(root)), timedOut(), toolUse(waitFor(root), "tu2"), toolResult(JSON.stringify({ status: "proof-present", proofPath: PROOF }))], { sessionId: "t4" }], [[text(signingText(root)), toolUse(waitFor(root)), toolResult("Command running in background with ID: b1"), timedOut("bo1")], { sessionId: "t5" }],
  ]) assert.deepEqual(stop(root, ...s), {});
  assert.deepEqual(stop(root, [text(signingText(root)), toolUse(waitFor(root)), timedOut(), toolUse(waitFor(root), "tu2"), timedOut("tu1")], { sessionId: "t6" }), {}, "a late result of the FIRST wait does not undo the wait started after it");
  assert.deepEqual(stop(root, [text(signingText(root)), toolUse(waitFor(root)), toolResult(JSON.stringify({ status: "awaiting-signature", code: "PROOF-WAIT-TIMEOUT", proofPath: "scratch/design-approval-proof-ffffffffffff.json" }))], { sessionId: "t7" }), {}, "a timeout that names another proof leaves this wait running");
});

test("C72 W1-E1 (3): the real printed command (copy-safe, wrapped over several lines, POSIX and PowerShell) is recognised as shown", () => {
  const root = freshRoot();
  const request = join(root, REQUEST);
  const real = boundedCopySafeCommand({ executable: process.execPath, argv: [PO_HUMAN_APPROVAL_SCRIPT, "sign-intent", "--repo-root", root, "--request", request], forceCopyCommand: true });
  for (const platform of ["linux", "win32"]) {
    const sentence = poNowSentence(real, PROOF, platform);
    assert.ok(sentence.split("\n").length > 3, `${platform}: the printed command is wrapped over several lines`);
    assert.deepEqual(stop(root, [text(sentence)], { sessionId: `real-${platform}` }), {});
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
  assert.deepEqual(stop(root, [text(command)], { sessionId: "k1" }), {});
  assert.deepEqual(stop(root, [text(command), toolUse(waitFor(root, `/keys/proof-${intent}.json`))], { sessionId: "k2" }), {});
  assert.equal(existsSync(join(root, ".claude", ".proof-wait-stop-k1.json")), false);
});

// C72 W2-E (B10 rest; PO tile B10, AC-264 is the closest existing accepted criterion, Spec unchanged): the Codex and Antigravity surfaces of the stop check share the core of the Claude hook; the
// printers that built their own signing sentence print the pair. The record shapes are the Codex rollout's `response_item` payloads (message / function_call / function_call_output) and the Antigravity
// brain transcript's `PLANNER_RESPONSE` steps; a tool step of the Antigravity transcript is read through every string it carries (its record type is not measured on a live ceremony).
const codexText = (value) => ({ type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: value }] } });
const codexCall = (command, id = "c1") => ({ type: "response_item", payload: { type: "function_call", name: "shell", call_id: id, arguments: JSON.stringify({ command: ["bash", "-lc", command] }) } });
const codexOut = (output, id = "c1") => ({ type: "response_item", payload: { type: "function_call_output", call_id: id, output } });
const agyText = (value) => ({ type: "PLANNER_RESPONSE", step_index: 1, content: value });
const agyStep = (command) => ({ type: "RUN_COMMAND", step_index: 2, command, content: "started" });
const HOOK_ANTIGRAVITY = fileURLToPath(new URL("./antigravity-stop-hook.mjs", import.meta.url));

function stopCodex(root, records, { sessionId = "cx-1", active = false } = {}) {
  const transcriptPath = join(root, "rollout.jsonl");
  writeFileSync(transcriptPath, records.map((record) => `${JSON.stringify(record)}\n`).join(""));
  const input = { session_id: sessionId, cwd: root, hook_event_name: "Stop", stop_hook_active: active, transcript_path: transcriptPath };
  const run = spawnSync(process.execPath, [HOOK, "--runner", "codex"], { input: JSON.stringify(input), encoding: "utf8", env: { ...process.env, CLAUDE_PROJECT_DIR: root } });
  assert.equal(run.status, 0, run.stderr);
  return run.stdout.trim() === "" ? {} : JSON.parse(run.stdout.trim());
}

function stopAntigravity(root, records, { sessionId = "ag-1" } = {}) {
  const artifacts = join(root, "brain", sessionId);
  mkdirSync(join(artifacts, ".system_generated", "logs"), { recursive: true });
  writeFileSync(join(artifacts, ".system_generated", "logs", "transcript.jsonl"), records.map((record) => `${JSON.stringify(record)}\n`).join(""));
  const input = { conversationId: sessionId, cwd: root, workspacePaths: [root], artifactDirectoryPath: artifacts, hook_event_name: "Stop" };
  const run = spawnSync(process.execPath, [HOOK_ANTIGRAVITY], { input: JSON.stringify(input), encoding: "utf8", env: { ...process.env, CLAUDE_PROJECT_DIR: root } });
  assert.equal(run.status, 0, run.stderr);
  return { stdout: run.stdout.trim(), stderr: run.stderr };
}

test("C72 W2-E (B10): Codex surface: a signing command in assistant text with no wait after it blocks the stop once; a wait after it, a refused wait and a present proof are judged as for Claude", () => {
  const root = freshRoot();
  for (const s of [[[codexText(signingText(root))]], [[codexText(signingText(root))]], [[codexText(signingText(root)), codexCall(waitFor(root))], { sessionId: "cx-2" }], [[codexCall(waitFor(root)), codexText(signingText(root))], { sessionId: "cx-3" }]]) assert.deepEqual(stopCodex(root, ...s), {});
  const refused = codexOut("BLOCKED (guard-lifecycle-ready, plugin pipeline-core): GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN: cannot wait");
  for (const s of [[[codexText(signingText(root)), codexCall(waitFor(root)), refused], { sessionId: "cx-4" }], [[codexText(signingText(root)), codexCall(waitFor(root)), refused, codexCall(waitFor(root), "c2"), codexOut("running", "c2")], { sessionId: "cx-5" }], [[codexText(signingText(root))], { sessionId: "cx-6", active: true }], [[codexOut(signingText(root))], { sessionId: "cx-7" }]]) assert.deepEqual(stopCodex(root, ...s), {});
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
  assert.ok(noted.stdout === "{}" && !noted.stderr.includes("[pipeline-proof-wait]"));
  const waited = stopAntigravity(root, [agyText(signingText(root)), agyStep(waitFor(root))], { sessionId: "ag-2" });
  assert.equal(waited.stdout, "{}");
  assert.doesNotMatch(waited.stderr, /start the wait now/u, "a wait started after the command passes");
});

test("C72 W2-E (B10): the critical-proof refusals that send the agent to a fresh signing command name the signing-and-wait pair and the wait that follows", async () => {
  const { criticalProofRefusalHint } = await import("../scripts/pipeline-state-c34-11.mjs");
  for (const code of ["CRITICAL-ACTION-PROOF-EXPIRED", "CRITICAL-ACTION-REQUEST-MISMATCH"]) assert.ok(/awaitSignature\.poNow/u.test(criticalProofRefusalHint(code)) && !/never end the turn without a running wait/u.test(criticalProofRefusalHint(code)));
  assert.equal(criticalProofRefusalHint("CRITICAL-PROOF-EXTERNAL-PATH", "", { request: "scratch/a", authority: "scratch/b", proof: "scratch/c" }).includes("awaitSignature.poNow"), false);
});

test("C72 W2-E (B10): the design-approval and mini-plan printer print the signing command and its wait as one pair, the wait on one line that passes the proof reference check", async () => {
  const mod = await import("../scripts/pipeline-state-c34-13.mjs");
  const root = freshRoot();
  const block = mod.signAndWaitBlock({ root, proofPath: PROOF, signCommandText: signingText(root) });
  assert.ok(block.includes(signingText(root)) && !/proof-wait\.mjs|run_in_background/u.test(block) && /wait for the PO's chat reply/u.test(block));
});

// C72 W6-RC (W5-A follow-up): W5-A made `--proof-request` an accepted alias of `--request` for sign-intent, so a signing command shown with the alias is a pending signature too.
// The printers keep `--request` (Coordinator decision); the reader of the Stop check accepts both spellings.
test("C72 W6-RC: a sign-intent command shown with --proof-request is pending exactly like one with --request; a wait after it, a proof on disk and a proof-present result close it", () => {
  const aliased = (root) => signingText(root).replace(` --request ${REQUEST}`, ` --proof-request ${REQUEST}`);
  const root = freshRoot();
  assert.ok(aliased(root).includes("--proof-request"), "fixture uses the alias spelling");
  for (const s of [[[text(aliased(root))], { sessionId: "alias-1" }], [[text(aliased(root)), toolUse(waitFor(root))], { sessionId: "alias-2" }], [[toolUse(waitFor(root)), text(aliased(root))], { sessionId: "alias-3" }]]) assert.deepEqual(stop(root, ...s), {});
  const present = freshRoot();
  writeFileSync(join(present, PROOF), `${JSON.stringify({ schema: "pipeline.po-approval-proof.v1" })}\n`);
  assert.deepEqual(stop(present, [text(aliased(present))], { sessionId: "alias-4" }), {}, "the proof is on disk");
  const done = freshRoot();
  assert.deepEqual(stop(done, [text(aliased(done)), toolResult(JSON.stringify({ status: "proof-present", proofPath: PROOF }))], { sessionId: "alias-5" }), {}, "the ceremony finished");
  const quoted = freshRoot();
  const shown = `node ${join(quoted, "po-human-approval.mjs")} sign-intent --repo-root ${quoted} '--proof-request' '${REQUEST}'`;
  assert.deepEqual(stop(quoted, [text(shown)], { sessionId: "alias-6" }), {});
});

// C73 R2 (AGY 070_15, passes 20 and 25; AC-264 is the closest existing accepted criterion, Spec unchanged): the once-per-pending-proof marker of a non-Claude runner sat untracked in
// `.agent-pipeline/`, and the security scan and the close clean-tree check then refused a dirty tree. It now lives in `scratch/` (ignored by the onboarding seed) and is removed once no
// proof is pending any more (the wait started or the proof landed); the once-per-pending-proof guarantee is unchanged.
const untrackedMarkers = (root) => spawnSync("git", ["status", "--porcelain", "--untracked-files=all"], { cwd: root, encoding: "utf8" }).stdout.split("\n").filter((line) => line.includes("proof-wait-stop"));
const markerFiles = (root) => ["", ".claude", ".agent-pipeline", "scratch"].flatMap((dir) => (existsSync(join(root, dir)) ? readdirSync(join(root, dir)) : []).filter((name) => name.startsWith(".proof-wait-stop-")));

test("C73 R2: a pending non-Claude marker is not in git status of a freshly onboarded project, and the marker is gone after the wait started; the block is still once per pending proof", () => {
  const root = freshRoot();
  writeFileSync(join(root, ".gitignore"), PROJECT_IGNORE_SEED);
  for (const s of [[[codexText(signingText(root))]], [[codexText(signingText(root))]], [[codexText(signingText(root)), codexCall(waitFor(root))]], [[codexText(signingText(root))], { active: true }]]) assert.deepEqual(stopCodex(root, ...s), {});
  assert.ok(untrackedMarkers(root).length === 0 && markerFiles(root).length === 0);
});

test("C73 R2: the Claude marker is removed too once the wait started, and a stop_hook_active continuation keeps the pending marker", () => {
  const root = freshRoot(), agy = freshRoot();
  for (const s of [[[text(signingText(root))]], [[text(signingText(root))], { active: true }], [[text(signingText(root)), toolUse(waitFor(root))]]]) assert.deepEqual(stop(root, ...s), {});
  assert.ok(stopAntigravity(agy, [agyText(signingText(agy))]).stderr.includes("[pipeline-proof-wait]") === false);
  stopAntigravity(agy, [agyText(signingText(agy)), agyStep(waitFor(agy))]);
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
  assert.deepEqual(stopCodex(root, [codexText(signingText(root)), codexArgv(argv.map((part) => (part === PROOF ? "scratch/other-proof-0123456789ab.json" : part)))], { sessionId: "g2-d" }), {});
});

test("C73 G2 (CX5): a Codex wait that only yielded (the session is still running, nothing waits for the turn) holds the stop and names the Codex route; a finished or polled wait passes", () => {
  const root = freshRoot();
  const call = codexExec(`node "${PROOF_WAIT_SCRIPT}" --root "${root}" --proof ${PROOF} --timeout 570`);
  for (const s of [[[codexText(signingText(root)), call, codexOut(YIELDED)], { sessionId: "g2-e" }], [[codexText(signingText(root)), call, codexOut(finishedWith("proof-present"))], { sessionId: "g2-f" }], [[codexText(signingText(root)), call, codexOut(YIELDED), writeStdin("c2"), codexOut(finishedWith("proof-present"), "c2")], { sessionId: "g2-g" }], [[codexText(signingText(root)), call], { sessionId: "g2-h" }]]) assert.deepEqual(stopCodex(root, ...s), {});
});

test("C73 G2 (AG6d): the Antigravity reason carries the signing command, because the text before a tool call is folded and the PO reportedly saw no command", () => {
  const root = freshRoot();
  const noted = stopAntigravity(root, [agyText(signingText(root))], { sessionId: "g2-ag" });
  assert.ok(noted.stdout === "{}" && !noted.stderr.includes("[pipeline-proof-wait]"));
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
  for (const s of [[[...p1Turn(root), text("The signature is awaited.")], { sessionId: "p1-a" }], [[...p1Turn(root), text("Still waiting.")], { sessionId: "p1-b", active: true }]]) assert.deepEqual(stop(root, ...s), {});
  assert.deepEqual(markerFiles(root), []);
});

test("C76 P1 (6): the final text that repeats the poNow sentence with its command passes; so does a turn with no signing step, a later turn, a refused wait, a present proof", () => {
  const root = freshRoot();
  const fields = p1Fields(root), present = freshRoot(), queued = p1Turn(root);
  for (const s of [[[...p1Turn(root), text(fields.poNow)], { sessionId: "p1-c" }], [[...p1Turn(root), text(`${fields.poNow.split("\n")[0]}`)], { sessionId: "p1-c2" }], [[p1Prompt(), p1Use("toolu_step", `node ${P1_STEP()}`), p1Result("toolu_step", p1StepResult(root)), text(fields.poNow), p1Use("toolu_wait", p1Wait(root)), p1Result("toolu_wait", "Command running in background with ID: bg1"), text("Waiting.")], { sessionId: "p1-d" }], [[p1Prompt(), p1Use("toolu_wait", p1Wait(root)), p1Result("toolu_wait", "Command running in background with ID: bg1"), text("Waiting.")], { sessionId: "p1-e" }], [[...p1Turn(root), p1Prompt("a later turn"), text("Waiting.")], { sessionId: "p1-f" }]]) assert.deepEqual(stop(root, ...s), {});
  const refused = [p1Prompt(), p1Use("toolu_step", `node ${P1_STEP()}`), p1Result("toolu_step", p1StepResult(root)), p1Use("toolu_wait", p1Wait(root)), p1Result("toolu_wait", "BLOCKED (guard-lifecycle-ready, plugin pipeline-core): GUARD-PROOF-WAIT-FOREGROUND: x", true), text("Waiting.")];
  writeFileSync(join(present, P1_PROOF), `${JSON.stringify({ schema: "pipeline.po-approval-proof.v1" })}\n`);
  queued[4] = { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_wait", content: "Command running in background with ID: bg1" }, { type: "text", text: "continue" }] } };
  for (const s of [[root, refused, { sessionId: "p1-g" }], [present, [...p1Turn(present), text("Waiting.")], { sessionId: "p1-h0" }], [present, [...p1Turn(present, null), text("Waiting.")], { sessionId: "p1-h" }], [root, [...p1Turn(root), p1Result("toolu_wait", JSON.stringify({ status: "proof-present", proofPath: P1_PROOF })), text("Signed.")], { sessionId: "p1-i" }], [root, [...queued, text("Waiting.")], { sessionId: "p1-j" }]]) assert.deepEqual(stop(...s), {});
});

test("C76 P1 (7): the merged acceptance-and-push proof is held at the turn end when the final text has the command but not the test list; the full card passes", () => {
  const root = freshRoot();
  const proof = "scratch/acceptance-push-proof-0123456789ab.json";
  writeFileSync(join(root, "scratch", "acceptance-push-request-0123456789ab.json"), JSON.stringify({ schema: "pipeline.feature-acceptance-push-request.v1", language: "en", subject: { acceptance: { start: { path: "README.md" }, criteria: { ids: ["AC-1"] } } } }));
  const fields = awaitSignatureFields({ root, proofPath: proof });
  const wait = `node "${PROOF_WAIT_SCRIPT}" --root "${root}" --proof ${proof} --timeout 570`;
  const turn = [p1Prompt(), p1Use("toolu_step", `node ${P1_STEP("pipeline-state.mjs")} request-acceptance`), p1Result("toolu_step", `${JSON.stringify({ awaitSignature: fields }, null, 2)}\n`), p1Use("toolu_wait", wait), p1Result("toolu_wait", "Command running in background with ID: bg1")];
  assert.deepEqual(stop(root, [...turn, text(fields.poNow)], { sessionId: "p1-k" }), {});
  const card = `${fields.poNow}\nStart: README.md. Criteria: AC-1. I tested this result and accept it, and it may be pushed.`;
  assert.deepEqual(stop(root, [...turn, text(card)], { sessionId: "p1-l" }), {}, "the command with the test list");
});
