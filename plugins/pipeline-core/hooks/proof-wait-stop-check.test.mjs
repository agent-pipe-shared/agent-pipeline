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

test("C72 W4-G3 (W3-E2 follow-up): a wait that timed out (exit 0, status awaiting-signature) is not a running wait: the proof is shown again and the stop is held; a proof-present result still closes it", () => {
  const root = freshRoot();
  const timedOut = (id = "tu1") => ({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: JSON.stringify({ status: "awaiting-signature", code: "PROOF-WAIT-TIMEOUT", proofPath: PROOF, waitedSeconds: 570 }) }] } });
  assert.equal(stop(root, [text(signingText(root)), toolUse(waitFor(root)), timedOut(), text(signingText(root))], { sessionId: "t1" }).decision, "block", "timed-out wait, then the end of the turn: held");
  assert.equal(stop(root, [text(signingText(root)), toolUse(waitFor(root)), timedOut()], { sessionId: "t2" }).decision, "block", "timed-out wait as the last record: held");
  assert.deepEqual(stop(root, [text(signingText(root)), toolUse(waitFor(root)), timedOut(), toolUse(waitFor(root), "tu2"), toolResult("Command running in background with ID: b2")], { sessionId: "t3" }), {}, "the identical wait issued again after the timeout is a running wait");
  assert.deepEqual(stop(root, [text(signingText(root)), toolUse(waitFor(root)), timedOut(), toolUse(waitFor(root), "tu2"), toolResult(JSON.stringify({ status: "proof-present", proofPath: PROOF }))], { sessionId: "t4" }), {}, "a later proof-present closes the ceremony");
  assert.equal(stop(root, [text(signingText(root)), toolUse(waitFor(root)), toolResult("Command running in background with ID: b1"), timedOut("bo1")], { sessionId: "t5" }).decision, "block", "a background wait read back later under another tool_use_id is matched by its proof name");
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
  const blocked = stopCodex(root, [codexText(signingText(root))]);
  assert.equal(blocked.decision, "block", "the Codex Stop hook holds the turn like the Claude one");
  assert.ok(blocked.reason.includes(`--proof ${PROOF}`) && blocked.reason.includes("proof-wait.mjs"), "the exact wait command is named");
  assert.deepEqual(stopCodex(root, [codexText(signingText(root))]), {}, "blocked once only for the same pending proof");
  assert.deepEqual(stopCodex(root, [codexText(signingText(root)), codexCall(waitFor(root))], { sessionId: "cx-2" }), {}, "a wait started after the command passes");
  assert.equal(stopCodex(root, [codexCall(waitFor(root)), codexText(signingText(root))], { sessionId: "cx-3" }).decision, "block", "a wait before the command does not count");
  const refused = codexOut("BLOCKED (guard-lifecycle-ready, plugin pipeline-core): GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN: cannot wait");
  assert.equal(stopCodex(root, [codexText(signingText(root)), codexCall(waitFor(root)), refused], { sessionId: "cx-4" }).decision, "block", "the D1 shape: a refused wait, then the end of the turn");
  assert.deepEqual(stopCodex(root, [codexText(signingText(root)), codexCall(waitFor(root)), refused, codexCall(waitFor(root), "c2"), codexOut("running", "c2")], { sessionId: "cx-5" }), {}, "the identical wait issued again is a running wait");
  assert.deepEqual(stopCodex(root, [codexText(signingText(root))], { sessionId: "cx-6", active: true }), {}, "stop_hook_active never blocks again");
  assert.deepEqual(stopCodex(root, [codexOut(signingText(root))], { sessionId: "cx-7" }), {}, "a tool output never counts as shown");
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
  assert.equal(noted.stdout, "{}", "no decision on stdout: Antigravity reads {} as allow");
  assert.match(noted.stderr, /start the wait now/u);
  assert.ok(noted.stderr.includes(`--proof ${PROOF}`) && noted.stderr.includes("proof-wait.mjs"), "the exact wait command is named");
  assert.doesNotMatch(stopAntigravity(root, [agyText(signingText(root))]).stderr, /start the wait now/u, "said once only for the same pending proof");
  const waited = stopAntigravity(root, [agyText(signingText(root)), agyStep(waitFor(root))], { sessionId: "ag-2" });
  assert.equal(waited.stdout, "{}");
  assert.doesNotMatch(waited.stderr, /start the wait now/u, "a wait started after the command passes");
});

test("C72 W2-E (B10): the critical-proof refusals that send the agent to a fresh signing command name the signing-and-wait pair and the wait that follows", async () => {
  const { criticalProofRefusalHint } = await import("../scripts/pipeline-state-c34-11.mjs");
  for (const code of ["CRITICAL-ACTION-PROOF-EXPIRED", "CRITICAL-ACTION-REQUEST-MISMATCH"]) {
    const hint = criticalProofRefusalHint(code);
    assert.match(hint, /signAndWaitPair/u, `${code}: the pair the step prints is named`);
    assert.match(hint, /never end the turn without a running wait/u, `${code}: the turn does not end without the wait`);
  }
  assert.equal(criticalProofRefusalHint("CRITICAL-PROOF-EXTERNAL-PATH", "", { request: "scratch/a", authority: "scratch/b", proof: "scratch/c" }).includes("signAndWaitPair"), false, "a refusal that sends nobody to a new signature says nothing about a wait");
});

test("C72 W2-E (B10): the design-approval and mini-plan printer print the signing command and its wait as one pair, the wait on one line that passes the proof reference check", async () => {
  const mod = await import("../scripts/pipeline-state-c34-13.mjs");
  assert.equal(typeof mod.signAndWaitBlock, "function", "the printer's pair builder is exported");
  const root = freshRoot();
  const block = mod.signAndWaitBlock({ root, proofPath: PROOF, signCommandText: signingText(root) });
  const lines = block.split("\n");
  assert.ok(block.includes(signingText(root)), "the signing command is in the block, verbatim");
  const waitLines = lines.filter((line) => line.includes("proof-wait.mjs"));
  assert.equal(waitLines.length, 1, "exactly one wait line");
  assert.ok(waitLines[0].includes(`--proof ${PROOF}`) && waitLines[0].includes("--root"), "the wait names the proof and the root");
  assert.ok(block.indexOf("sign-intent") < block.indexOf("proof-wait.mjs"), "the command comes first, the wait second");
  assert.match(block, /same turn/u);
  assert.match(block, /never end the turn without a running wait|identical wait again/u, "the re-issue rule travels with the pair");
});

// C72 W6-RC (W5-A follow-up): W5-A made `--proof-request` an accepted alias of `--request` for sign-intent, so a signing command shown with the alias is a pending signature too.
// The printers keep `--request` (Coordinator decision); the reader of the Stop check accepts both spellings.
test("C72 W6-RC: a sign-intent command shown with --proof-request is pending exactly like one with --request; a wait after it, a proof on disk and a proof-present result close it", () => {
  const aliased = (root) => signingText(root).replace(` --request ${REQUEST}`, ` --proof-request ${REQUEST}`);
  const root = freshRoot();
  assert.ok(aliased(root).includes("--proof-request"), "fixture uses the alias spelling");
  const blocked = stop(root, [text(aliased(root))], { sessionId: "alias-1" });
  assert.equal(blocked.decision, "block", "the alias spelling is a pending signature");
  assert.ok(blocked.reason.includes(`--proof ${PROOF}`), "the exact proof is named");
  assert.deepEqual(stop(root, [text(aliased(root)), toolUse(waitFor(root))], { sessionId: "alias-2" }), {}, "a wait after the command passes");
  assert.equal(stop(root, [toolUse(waitFor(root)), text(aliased(root))], { sessionId: "alias-3" }).decision, "block", "a wait started before the command does not");
  const present = freshRoot();
  writeFileSync(join(present, PROOF), `${JSON.stringify({ schema: "pipeline.po-approval-proof.v1" })}\n`);
  assert.deepEqual(stop(present, [text(aliased(present))], { sessionId: "alias-4" }), {}, "the proof is on disk");
  const done = freshRoot();
  assert.deepEqual(stop(done, [text(aliased(done)), toolResult(JSON.stringify({ status: "proof-present", proofPath: PROOF }))], { sessionId: "alias-5" }), {}, "the ceremony finished");
  const quoted = freshRoot();
  const shown = `node ${join(quoted, "po-human-approval.mjs")} sign-intent --repo-root ${quoted} '--proof-request' '${REQUEST}'`;
  assert.equal(stop(quoted, [text(shown)], { sessionId: "alias-6" }).decision, "block", "the quoted (PowerShell) rendering of the alias is read too");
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
  assert.deepEqual(untrackedMarkers(root), [], "the pending marker is ignored by the seed .gitignore");
  assert.equal(markerFiles(root).length, 1, "a pending proof keeps its once-marker");
  assert.deepEqual(stopCodex(root, [codexText(signingText(root))]), {}, "still blocked once only while pending");
  assert.deepEqual(stopCodex(root, [codexText(signingText(root)), codexCall(waitFor(root))]), {}, "the wait started");
  assert.deepEqual(markerFiles(root), [], "no marker file is left after the wait started");
  assert.deepEqual(stopCodex(root, [codexText(signingText(root))], { active: true }), {}, "the host's continuation flag still never blocks");
});

test("C73 R2: the Claude marker is removed too once the wait started, and a stop_hook_active continuation keeps the pending marker", () => {
  const root = freshRoot();
  assert.equal(stop(root, [text(signingText(root))]).decision, "block");
  assert.equal(markerFiles(root).length, 1);
  assert.deepEqual(stop(root, [text(signingText(root))], { active: true }), {});
  assert.equal(markerFiles(root).length, 1, "the continuation of the same stop does not spend the marker");
  assert.deepEqual(stop(root, [text(signingText(root)), toolUse(waitFor(root))]), {});
  assert.deepEqual(markerFiles(root), [], "no marker file after the wait started");
  const agy = freshRoot();
  assert.match(stopAntigravity(agy, [agyText(signingText(agy))]).stderr, /start the wait now/u);
  stopAntigravity(agy, [agyText(signingText(agy)), agyStep(waitFor(agy))]);
  assert.deepEqual(markerFiles(agy), [], "Antigravity: no marker file after the wait started");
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
  assert.equal(stopCodex(root, [codexText(signingText(root)), codexArgv(argv.map((part) => (part === PROOF ? "scratch/other-proof-0123456789ab.json" : part)))], { sessionId: "g2-d" }).decision, "block", "a wait for another proof does not count");
});

test("C73 G2 (CX5): a Codex wait that only yielded (the session is still running, nothing waits for the turn) holds the stop and names the Codex route; a finished or polled wait passes", () => {
  const root = freshRoot();
  const call = codexExec(`node "${PROOF_WAIT_SCRIPT}" --root "${root}" --proof ${PROOF} --timeout 570`);
  const held = stopCodex(root, [codexText(signingText(root)), call, codexOut(YIELDED)], { sessionId: "g2-e" });
  assert.equal(held.decision, "block", "the yielded wait ended with the turn");
  assert.match(held.reason, /foreground/u);
  assert.match(held.reason, /yield_time_ms/u);
  assert.match(held.reason, /write_stdin/u);
  assert.doesNotMatch(held.reason, /run_in_background/u, "Codex has no background mode");
  assert.ok(held.reason.includes(`--proof ${PROOF}`), "the exact wait is still named");
  assert.deepEqual(stopCodex(root, [codexText(signingText(root)), call, codexOut(YIELDED)], { sessionId: "g2-e" }), {}, "said once for this proof");
  assert.deepEqual(stopCodex(root, [codexText(signingText(root)), call, codexOut(finishedWith("proof-present"))], { sessionId: "g2-f" }), {}, "a foreground wait that ended with the proof");
  assert.deepEqual(stopCodex(root, [codexText(signingText(root)), call, codexOut(YIELDED), writeStdin("c2"), codexOut(finishedWith("proof-present"), "c2")], { sessionId: "g2-g" }), {}, "polled with write_stdin until proof-present");
  assert.deepEqual(stopCodex(root, [codexText(signingText(root)), call], { sessionId: "g2-h" }), {}, "a wait whose output has not come back yet is a running wait");
});

test("C73 G2 (AG6d): the Antigravity reason carries the signing command, because the text before a tool call is folded and the PO reportedly saw no command", () => {
  const root = freshRoot();
  const noted = stopAntigravity(root, [agyText(signingText(root))], { sessionId: "g2-ag" });
  assert.match(noted.stderr, /sign-intent/u);
  assert.match(noted.stderr, /po-human-approval\.mjs/u);
  assert.match(noted.stderr, /final message/u);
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
  const held = stop(root, [...p1Turn(root), text("The signature is awaited.")], { sessionId: "p1-a" });
  assert.equal(held.decision, "block");
  assert.ok(held.reason.includes("critical-push-proof-0123456789ab.json"), "the proof is named");
  assert.match(held.reason, /final (text|message)/u);
  assert.match(held.reason, /poNow/u, "the sentence to copy is named (a critical mirror has no derivable sign-intent command)");
  assert.match(held.reason, /do not start (a second|another) wait/u);
  assert.match(held.reason, /said once for this proof/u);
  assert.ok(readFileSync(join(root, ".claude", ".proof-wait-stop-p1-a.json"), "utf8").includes("final-text:"), "the once-marker has its own key, so an earlier 'no wait' block of the same proof cannot swallow it");
  assert.deepEqual(stop(root, [...p1Turn(root), text("The signature is awaited.")], { sessionId: "p1-a" }), {}, "blocked once only");
  assert.deepEqual(stop(root, [...p1Turn(root), text("Still waiting.")], { sessionId: "p1-b", active: true }), {}, "the host's own continuation never blocks again (no trap)");
});

test("C76 P1 (6): the final text that repeats the poNow sentence with its command passes; so does a turn with no signing step, a later turn, a refused wait, a present proof", () => {
  const root = freshRoot();
  const fields = p1Fields(root);
  assert.deepEqual(stop(root, [...p1Turn(root), text(fields.poNow)], { sessionId: "p1-c" }), {}, "the final text holds the command");
  assert.equal(stop(root, [...p1Turn(root), text(`${fields.poNow.split("\n")[0]}`)], { sessionId: "p1-c2" }).decision, "block", "the sentence without its command lines is not the command");
  // Text before the last tool call is not the final text: the host never shows it.
  assert.equal(stop(root, [p1Prompt(), p1Use("toolu_step", `node ${P1_STEP()}`), p1Result("toolu_step", p1StepResult(root)), text(fields.poNow), p1Use("toolu_wait", p1Wait(root)), p1Result("toolu_wait", "Command running in background with ID: bg1"), text("Waiting.")], { sessionId: "p1-d" }).decision, "block", "the command came before the wait: not final text");
  assert.deepEqual(stop(root, [p1Prompt(), p1Use("toolu_wait", p1Wait(root)), p1Result("toolu_wait", "Command running in background with ID: bg1"), text("Waiting.")], { sessionId: "p1-e" }), {}, "no signing step in this turn: nothing known to hold");
  assert.deepEqual(stop(root, [...p1Turn(root), p1Prompt("a later turn"), text("Waiting.")], { sessionId: "p1-f" }), {}, "the turn that started the wait is over");
  const refused = [p1Prompt(), p1Use("toolu_step", `node ${P1_STEP()}`), p1Result("toolu_step", p1StepResult(root)), p1Use("toolu_wait", p1Wait(root)), p1Result("toolu_wait", "BLOCKED (guard-lifecycle-ready, plugin pipeline-core): GUARD-PROOF-WAIT-FOREGROUND: x", true), text("Waiting.")];
  assert.deepEqual(stop(root, refused, { sessionId: "p1-g" }), {}, "a wait that never ran is not a running wait (the sibling check reads the shown/no-wait state)");
  const present = freshRoot();
  writeFileSync(join(present, P1_PROOF), `${JSON.stringify({ schema: "pipeline.po-approval-proof.v1" })}\n`);
  assert.equal(stop(present, [...p1Turn(present), text("Waiting.")], { sessionId: "p1-h0" }).decision, "block", "a proof file that does not belong to the awaited subject is stale, not a collected proof: the wait still runs");
  assert.deepEqual(stop(present, [...p1Turn(present, null), text("Waiting.")], { sessionId: "p1-h" }), {}, "the proof is on disk");
  assert.deepEqual(stop(root, [...p1Turn(root), p1Result("toolu_wait", JSON.stringify({ status: "proof-present", proofPath: P1_PROOF })), text("Signed.")], { sessionId: "p1-i" }), {}, "a collected proof-present closes the ceremony");
  // A queued prompt in the record that also carries the wait's tool result is no turn start (the turn's step and wait still count).
  const queued = p1Turn(root); queued[4] = { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_wait", content: "Command running in background with ID: bg1" }, { type: "text", text: "continue" }] } };
  assert.equal(stop(root, [...queued, text("Waiting.")], { sessionId: "p1-j" }).decision, "block", "a record with a tool result never starts a turn");
});

test("C76 P1 (7): the merged acceptance-and-push proof is held at the turn end when the final text has the command but not the test list; the full card passes", () => {
  const root = freshRoot();
  const proof = "scratch/acceptance-push-proof-0123456789ab.json";
  writeFileSync(join(root, "scratch", "acceptance-push-request-0123456789ab.json"), JSON.stringify({ schema: "pipeline.feature-acceptance-push-request.v1", language: "en", subject: { acceptance: { start: { path: "README.md" }, criteria: { ids: ["AC-1"] } } } }));
  const fields = awaitSignatureFields({ root, proofPath: proof });
  const wait = `node "${PROOF_WAIT_SCRIPT}" --root "${root}" --proof ${proof} --timeout 570`;
  const turn = [p1Prompt(), p1Use("toolu_step", `node ${P1_STEP("pipeline-state.mjs")} request-acceptance`), p1Result("toolu_step", `${JSON.stringify({ awaitSignature: fields }, null, 2)}\n`), p1Use("toolu_wait", wait), p1Result("toolu_wait", "Command running in background with ID: bg1")];
  assert.equal(stop(root, [...turn, text(fields.poNow)], { sessionId: "p1-k" }).decision, "block", "the command without the test list");
  const card = `${fields.poNow}\nStart: README.md. Criteria: AC-1. I tested this result and accept it, and it may be pushed.`;
  assert.deepEqual(stop(root, [...turn, text(card)], { sessionId: "p1-l" }), {}, "the command with the test list");
});
