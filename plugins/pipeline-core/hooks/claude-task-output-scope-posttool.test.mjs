// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, devNull } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { registerTestCaseCompletion } from "../lib/test-case-completion.mjs";
import { openSync as openCompletionDescriptor } from "node:fs";
import { readClaudeTaskOutputReadScope } from "../lib/claude-task-output-read-scope.mjs";
import { recordConsentGiven } from "../lib/onboarding-consent-marker.mjs";
import { observeGovernanceScope } from "../lib/governance-scope.mjs";
import { awaitSignatureFields } from "../lib/signed-proof-wait.mjs";
const completionCases = [];
function test(name, optionsOrRun, possibleRun) {
  const options = typeof optionsOrRun === "function" ? {} : optionsOrRun ?? {};
  const run = typeof optionsOrRun === "function" ? optionsOrRun : possibleRun;
  if (typeof name !== "string" || typeof run !== "function") throw new TypeError("invalid callback registration");
  const entry = { id: "CTPH" + String(completionCases.length + 1).padStart(3, "0"), name, run };
  if (options.skip === true) entry.mode = "skip";
  completionCases.push(entry);
}


const HOOK = fileURLToPath(new URL("./claude-task-output-scope-posttool.mjs", import.meta.url));

function fixture() {
  const projectDir = mkdtempSync(join(tmpdir(), "claude-task-output-posttool-"));
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: projectDir });
  recordConsentGiven({ rootDir: projectDir });
  assert.equal(observeGovernanceScope({ rootDir: projectDir }).requiresEnforcement, true,
    "hook fixture must be admitted through canonical governance enrollment");
  return projectDir;
}

function outputPath(cwd, sessionId, taskId) {
  return join(tmpdir(), "claude", cwd.replace(/[^A-Za-z0-9]/gu, "-"), sessionId, "tasks", `${taskId}.output`);
}

function invokeHook(projectDir, input) {
  return spawnSync(process.execPath, [HOOK], {
    cwd: projectDir,
    input: JSON.stringify(input),
    encoding: "utf8",
    timeout: 15_000,
    env: { ...process.env, CLAUDE_PROJECT_DIR: projectDir },
  });
}

function cleanup(projectDir, sessionId) {
  if (sessionId) rmSync(join(tmpdir(), "claude", projectDir.replace(/[^A-Za-z0-9]/gu, "-"), sessionId), { recursive: true, force: true });
  rmSync(projectDir, { recursive: true, force: true });
}

test("native Bash PostToolUse backgroundTaskId creates a private exact task-output scope", () => {
  const projectDir = fixture();
  const sessionId = "posttool-session-001";
  const taskId = "background-task-001";
  const transcriptPath = join(projectDir, "session.jsonl");
  const toolUseId = "toolu_posttool_001";
  const path = outputPath(projectDir, sessionId, taskId);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, "native task output\n");
  try {
    const result = invokeHook(projectDir, {
      hook_event_name: "PostToolUse",
      tool_name: "Bash",
      cwd: projectDir,
      session_id: sessionId,
      transcript_path: transcriptPath,
      tool_use_id: toolUseId,
      tool_response: { backgroundTaskId: taskId, stdout: "untrusted output path should not be parsed" },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, "", "the observer does not emit output-derived authority");
    assert.equal(result.stderr, "", "the non-blocking PostToolUse observer stays quiet");
    assert.deepEqual(readClaudeTaskOutputReadScope({ projectDir, sessionId, transcriptPath, requestedPath: path }), {
      status: "available",
      path,
      taskId,
      sessionId,
      toolUseId,
      authorizedTaskDirectory: join(path, ".."),
    });
  } finally {
    cleanup(projectDir, sessionId);
  }
});

test("non-background, wrong-tool, and stdout-only identifiers create no scope", () => {
  const projectDir = fixture();
  const sessionId = "posttool-session-002";
  const transcriptPath = join(projectDir, "session.jsonl");
  const taskId = "stdout-task-002";
  const path = outputPath(projectDir, sessionId, taskId);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, "output-looking text\n");
  try {
    const base = {
      hook_event_name: "PostToolUse",
      cwd: projectDir,
      session_id: sessionId,
      transcript_path: transcriptPath,
      tool_use_id: "toolu_posttool_002",
    };
    for (const input of [
      { ...base, tool_name: "Bash", tool_response: { stdout: taskId } },
      { ...base, tool_name: "Task", tool_response: { backgroundTaskId: taskId } },
      { ...base, tool_name: "PowerShell", tool_response: { backgroundTaskId: "../escape" } },
    ]) {
      const result = invokeHook(projectDir, input);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout, "");
      assert.equal(result.stderr, "");
    }
    assert.equal(readClaudeTaskOutputReadScope({ projectDir, sessionId, transcriptPath, requestedPath: path }).status, "absent");
  } finally {
    cleanup(projectDir, sessionId);
  }
});

// C67 TS2 (AC-175; PO 2026-11-27: in Claude Code the signing output is still swallowed): the PO sees a pending signature's poNow sentence through the
// hook's own systemMessage, whatever the agent relays. Exactly one hook-output object, never a block, and every parse failure stays silent.
const SIGN_LEAD = "Signature needed - run this command in your own terminal:";
const PO_NOW = "Now from you: run this one command in your own terminal; nothing else is needed. I wait for scratch/critical-push-proof-0123456789ab.json myself, so you do not need to report back.\nnode /plugin/scripts/po-human-approval.mjs authorize-critical --kind push";
const WAIT_ACTION = { kind: "command", executable: "node", argv: ["proof-wait.mjs"], mutation: false };

function bashInput(projectDir, stdout, extra = {}) {
  return {
    hook_event_name: "PostToolUse",
    tool_name: "Bash",
    cwd: projectDir,
    session_id: "posttool-session-ts2",
    transcript_path: join(projectDir, "session.jsonl"),
    tool_use_id: "toolu_posttool_ts2",
    tool_response: { stdout, stderr: "", interrupted: false, ...extra },
  };
}

function hookMessage(result) {
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  const parsed = JSON.parse(result.stdout);
  assert.deepEqual(Object.keys(parsed), ["systemMessage"], "one systemMessage object and nothing else (never a block or a decision)");
  return parsed.systemMessage;
}

test("C67 TS2: a push-init-like stdout with poNow and waitAction prints one systemMessage with the fixed lead and the poNow sentence verbatim, top level or nested one level", () => {
  const projectDir = fixture();
  try {
    const shapes = [
      { status: "waiting", poNow: PO_NOW, waitAction: WAIT_ACTION, proofPath: "scratch/critical-push-proof-0123456789ab.json" },
      { status: "approval-needed", awaitSignature: { poNow: PO_NOW, waitAction: WAIT_ACTION }, humanGate: "Hand the signature command to the human once." },
      { status: "approval-needed", humanGate: { poNow: PO_NOW, waitAction: WAIT_ACTION } },
    ];
    for (const shape of shapes) {
      assert.equal(hookMessage(invokeHook(projectDir, bashInput(projectDir, JSON.stringify(shape, null, 2)))), `${SIGN_LEAD}\n${PO_NOW}`);
    }
    // The tool result may end in a JSON object after plain output lines, and PowerShell results carry the same field.
    assert.equal(hookMessage(invokeHook(projectDir, bashInput(projectDir, `preparing...\n${JSON.stringify(shapes[0])}\n`))), `${SIGN_LEAD}\n${PO_NOW}`);
    assert.equal(hookMessage(invokeHook(projectDir, { ...bashInput(projectDir, JSON.stringify(shapes[1])), tool_name: "PowerShell" })), `${SIGN_LEAD}\n${PO_NOW}`);
  } finally {
    cleanup(projectDir, "posttool-session-ts2");
  }
});

test("C67 TS2: stdout without a usable poNow and waitAction prints nothing; non-JSON, huge and hostile stdout never throws and stays silent", () => {
  const projectDir = fixture();
  try {
    const quiet = [
      JSON.stringify({ status: "ready", detail: "no signature" }),
      JSON.stringify({ poNow: PO_NOW }),
      JSON.stringify({ waitAction: WAIT_ACTION }),
      JSON.stringify({ poNow: "", waitAction: WAIT_ACTION }),
      JSON.stringify({ poNow: 7, waitAction: WAIT_ACTION }),
      JSON.stringify({ poNow: PO_NOW, waitAction: null }),
      JSON.stringify({ outer: { inner: { poNow: PO_NOW, waitAction: WAIT_ACTION } } }),
      JSON.stringify([{ poNow: PO_NOW, waitAction: WAIT_ACTION }]),
      "plain text with poNow and waitAction words, not JSON",
      "{ not json",
      "",
      "x".repeat(2_000_000),
      `{"poNow":"${"y".repeat(2_000_000)}"`,
    ];
    for (const stdout of quiet) {
      const result = invokeHook(projectDir, bashInput(projectDir, stdout));
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout, "", `no output for stdout starting ${JSON.stringify(stdout.slice(0, 40))}`);
      assert.equal(result.stderr, "");
    }
    for (const response of [undefined, null, "a string result", 42, { stdout: 5 }]) {
      const result = invokeHook(projectDir, { ...bashInput(projectDir, ""), tool_response: response });
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout, "");
    }
    // Other tools and other events never show a signature message.
    for (const input of [{ ...bashInput(projectDir, JSON.stringify({ poNow: PO_NOW, waitAction: WAIT_ACTION })), tool_name: "Read" }, { ...bashInput(projectDir, JSON.stringify({ poNow: PO_NOW, waitAction: WAIT_ACTION })), hook_event_name: "PreToolUse" }]) {
      const result = invokeHook(projectDir, input);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout, "");
    }
  } finally {
    cleanup(projectDir, "posttool-session-ts2");
  }
});

test("C67 TS2: the systemMessage is bounded to 4000 characters and keeps the lead", () => {
  const projectDir = fixture();
  try {
    const huge = `${PO_NOW}\n${"z".repeat(100_000)}`;
    const message = hookMessage(invokeHook(projectDir, bashInput(projectDir, JSON.stringify({ poNow: huge, waitAction: WAIT_ACTION }))));
    assert.ok(message.startsWith(`${SIGN_LEAD}\n${PO_NOW}`));
    assert.equal(message.length, 4000);
  } finally {
    cleanup(projectDir, "posttool-session-ts2");
  }
});

test("C67 TS2: a background result that also carries poNow still writes its task-output scope record next to the systemMessage", () => {
  const projectDir = fixture();
  const sessionId = "posttool-session-ts2-scope";
  const taskId = "background-task-ts2";
  const path = outputPath(projectDir, sessionId, taskId);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, "native task output\n");
  try {
    const input = { ...bashInput(projectDir, JSON.stringify({ poNow: PO_NOW, waitAction: WAIT_ACTION }), { backgroundTaskId: taskId }), session_id: sessionId };
    assert.equal(hookMessage(invokeHook(projectDir, input)), `${SIGN_LEAD}\n${PO_NOW}`);
    const scope = readClaudeTaskOutputReadScope({ projectDir, sessionId, transcriptPath: input.transcript_path, requestedPath: path });
    assert.equal(scope.status, "available");
    assert.equal(scope.taskId, taskId);
  } finally {
    cleanup(projectDir, sessionId);
  }
});

test("C67 TS2: the real awaitSignatureFields output, printed the way the push driver and the inspect readback print it, is found", () => {
  const projectDir = fixture();
  try {
    const fields = awaitSignatureFields({ root: projectDir, proofPath: "scratch/critical-push-proof-0123456789ab.json", signCommand: { copyCommand: { posix: "CMD='node \"/plugin/scripts/po-h'\nCMD=${CMD}'uman-approval.mjs\" authorize-critical'\neval \"$CMD\"" } } });
    assert.match(fields.poNow, /authorize-critical/u);
    const pushInit = { status: "waiting", awaitSignature: fields, humanGate: "Hand the signature command to the human once." };
    const inspect = { schema: "pipeline.state-inspect.v1", status: "waiting", nextAction: { kind: "command", executable: "node", argv: ["po-human-approval.mjs"], ...fields } };
    for (const printed of [pushInit, inspect]) {
      assert.equal(hookMessage(invokeHook(projectDir, bashInput(projectDir, `${JSON.stringify(printed, null, 2)}\n`))), `${SIGN_LEAD}\n${fields.poNow}`);
    }
  } finally {
    cleanup(projectDir, "posttool-session-ts2");
  }
});

if (completionCases.length !== 7) throw new Error("case completion count drift: expected 7, got " + completionCases.length);
const completionFd = process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD === undefined
  ? openCompletionDescriptor(devNull, "w")
  : Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD);
registerTestCaseCompletion({ cases: completionCases, fd: completionFd, maxBytes: 65536 });
