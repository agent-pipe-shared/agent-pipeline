#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
// C73 S7b split of runner-transcript-recovery.test.mjs: child sessions of the export, the Antigravity export and its single-use host handoff. The helpers are repeated here on purpose (one file per suite, no shared helper module).

import assert from "node:assert/strict";
import { chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { listRunnerTranscripts, main, readRunnerTranscript, recoverRunnerTranscript } from "./runner-transcript-recovery.mjs";
// ALF-C-N1-02C: the export cases reach the new surface through a namespace import, so that on code
// without it only those cases fail (a missing named export would instead fail the whole file at link time).
import * as recovery from "./runner-transcript-recovery.mjs";
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { basename } from "node:path";
import { antigravityArtifactHostContext } from "../lib/current-session-artifact-export.mjs";
// AC-175C: the handoff helpers are reached through a namespace, so on code without them only the handoff cases fail.
import * as handoff from "../lib/current-session-artifact-export.mjs";

function transcript(path, { cwd, sessionId, entries = [], malformed = false } = {}) {
  mkdirSync(join(path, "sessions", "2026", "09"), { recursive: true });
  const target = join(path, "sessions", "2026", "09", `${sessionId ?? "unknown"}.jsonl`);
  const lines = malformed
    ? ["not-json"]
    : [
      JSON.stringify({ type: "session_meta", payload: { cwd, session_id: sessionId } }),
      ...entries.map((entry) => JSON.stringify(entry)),
    ];
  writeFileSync(target, `${lines.join("\n")}\n`);
  return target;
}

const SECRET = "SECRET-BODY-MARKER-never-exported";

const SCHEMA = "pipeline.runner-transcript-recovery.v1";

const sha256Of = (bytes) => createHash("sha256").update(bytes).digest("hex");

const stamp = (clock) => `2026-09-01T${clock}.000Z`;

function withExportFixture(run) {
  const fixture = mkdtempSync(join(tmpdir(), "runner-transcript-export-"));
  const project = join(fixture, "project");
  const foreign = join(fixture, "foreign");
  mkdirSync(project);
  mkdirSync(foreign);
  try {
    return run({ fixture, project, foreign, codexHome: join(fixture, "codex-home"), claudeHome: join(fixture, "claude-home") });
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
}

function codexSegment(codexHome, fileName, { cwd, sessionId, metaTimestamp, records = [], rawLines = [], metaExtra = {} }) {
  const directory = join(codexHome, "sessions", "2026", "09");
  mkdirSync(directory, { recursive: true });
  const target = join(directory, fileName);
  const meta = { type: "session_meta", payload: { cwd, session_id: sessionId, ...metaExtra } };
  if (metaTimestamp !== undefined) meta.timestamp = metaTimestamp;
  writeFileSync(target, `${[JSON.stringify(meta), ...records.map((record) => JSON.stringify(record)), ...rawLines].join("\n")}\n`);
  return target;
}

const codexCounters = (total) => ({
  input_tokens: total, cached_input_tokens: total + 1, output_tokens: total + 2, reasoning_output_tokens: total + 3, total_tokens: total + 4,
});

const tokenCount = (timestamp, total) => ({ timestamp, type: "event_msg", payload: { type: "token_count", info: { total_token_usage: codexCounters(total) } } });

function claudeSegment(claudeHome, project, fileName, lines) {
  const directory = join(claudeHome, "projects", realpathSync(project).replace(/[^A-Za-z0-9]/gu, "-"));
  mkdirSync(directory, { recursive: true });
  const target = join(directory, fileName);
  writeFileSync(target, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);
  return target;
}

const claudeUser = (sessionId, cwd, timestamp) => ({ type: "user", sessionId, cwd, timestamp, message: { role: "user", content: SECRET } });

const claudeAssistant = (sessionId, cwd, timestamp, id, usage, model = "claude-sonnet-5-5") => ({
  type: "assistant", sessionId, cwd, timestamp, message: { id, role: "assistant", model, usage },
});

// The turn description as it was before C20 G20-31 added endTimestamp, recordCount and toolCallCount to each marker.
const legacyTurns = (turns) => ({ ...turns, markers: turns.markers.map(({ index, record, timestamp }) => ({ index, record, timestamp })) });

function runMain(argv, env) {
  const chunks = [];
  const originalWrite = process.stdout.write;
  const saved = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  process.stdout.write = (chunk) => { chunks.push(Buffer.from(chunk)); return true; };
  Object.assign(process.env, env);
  try {
    recovery.main(argv);
  } finally {
    process.stdout.write = originalWrite;
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
  return Buffer.concat(chunks).toString("utf8");
}

const IDENTITY_CONFLICT = "MODEL-ROLE-SESSION-IDENTITY-CONFLICT";

const claudeToolUse = (sessionId, cwd, timestamp, id, toolUseId, subagentType = "pipeline-core:goldfish-deep") => ({
  type: "assistant", sessionId, cwd, timestamp,
  message: {
    id, role: "assistant", model: "claude-sonnet-5-5", usage: { input_tokens: 1, output_tokens: 1 },
    content: [{ type: "tool_use", id: toolUseId, name: "Agent", input: { subagent_type: subagentType, prompt: SECRET } }],
  },
});

const claudeToolResult = (sessionId, cwd, timestamp, toolUseId) => ({
  type: "user", sessionId, cwd, timestamp,
  message: { role: "user", content: [{ type: "tool_result", tool_use_id: toolUseId, content: SECRET }] },
});

const sidechain = (sessionId, cwd, timestamp, agentId, extra = {}) => ({ type: "user", sessionId, cwd, timestamp, isSidechain: true, agentId, message: { role: "user", content: SECRET }, ...extra });

/** The recorded Claude layout: <projects>/<project>/<sessionId>/subagents/agent-<id>.jsonl beside agent-<id>.meta.json. */
function claudeChild(claudeHome, project, sessionId, agentId, { meta, lines }) {
  const directory = join(claudeHome, "projects", realpathSync(project).replace(/[^A-Za-z0-9]/gu, "-"), sessionId, "subagents");
  mkdirSync(directory, { recursive: true });
  const target = join(directory, `agent-${agentId}.jsonl`);
  writeFileSync(target, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);
  if (meta !== undefined) writeFileSync(join(directory, `agent-${agentId}.meta.json`), JSON.stringify(meta));
  return target;
}

test("AC-175B: the Claude export lists child sessions with agent type, turn span and transcript digest, and marks turn boundaries", () => {
  withExportFixture(({ fixture, project, foreign, claudeHome }) => {
    const S = "claude-parent";
    claudeSegment(claudeHome, project, "parent.jsonl", [
      claudeUser(S, project, stamp("09:00:00")),
      claudeAssistant(S, project, stamp("09:00:01"), "msg_1", { input_tokens: 1, output_tokens: 1 }),
      claudeToolUse(S, project, stamp("09:00:02"), "msg_2", "toolu_A"),
      claudeToolUse(S, project, stamp("09:00:03"), "msg_2", "toolu_A"),
      claudeToolResult(S, project, stamp("09:00:30"), "toolu_A"),
      claudeToolUse(S, project, stamp("09:01:00"), "msg_3", "toolu_B", "pipeline-core:critic"),
      claudeAssistant(S, project, stamp("09:01:05"), "msg_4", { input_tokens: 1, output_tokens: 1 }),
      claudeToolResult(S, project, stamp("09:02:00"), "toolu_B"),
    ]);
    claudeSegment(claudeHome, project, "current.jsonl", [claudeUser("current-session", project, stamp("09:30:00"))]);
    const childA = claudeChild(claudeHome, project, S, "aaa111", {
      meta: { agentType: "pipeline-core:goldfish-deep", description: SECRET, toolUseId: "toolu_A", spawnDepth: 1 },
      lines: [sidechain(S, project, stamp("09:00:05"), "aaa111"), claudeAssistant(S, project, stamp("09:00:20"), "msg_c1", { input_tokens: 10, output_tokens: 2 })],
    });
    claudeChild(claudeHome, project, S, "bbb222", {
      meta: { agentType: "pipeline-core:critic", description: "review", toolUseId: "toolu_B", spawnDepth: 1 },
      lines: [sidechain(S, project, stamp("09:01:10"), "bbb222")],
    });
    claudeChild(claudeHome, project, S, "ccc333", {
      meta: { agentType: "pipeline-core:plan-verifier", toolUseId: "toolu_not_in_parent", spawnDepth: 2 },
      lines: [sidechain(S, project, stamp("09:03:00"), "ccc333")],
    });
    // Two files that must never be listed: another session's records, and another project's records.
    claudeChild(claudeHome, project, S, "ddd444", { meta: { agentType: "x", toolUseId: "toolu_A", spawnDepth: 1 }, lines: [sidechain("someone-else", project, stamp("09:00:06"), "ddd444")] });
    claudeChild(claudeHome, project, S, "eee555", { meta: { agentType: "x", toolUseId: "toolu_A", spawnDepth: 1 }, lines: [sidechain(S, foreign, stamp("09:00:07"), "eee555")] });

    const result = recovery.exportRunnerTranscript({ rootDir: project, runner: "claude", excludeSession: "current-session", sessionId: S, env: { CLAUDE_CONFIG_DIR: claudeHome } });
    assert.equal(result.status, "available");
    assert.equal(result.segmentCount, 1, "child transcripts are never merged into the parent's segments");
    assert.equal(result.recordCount, 8);
    assert.ok(Array.isArray(result.childSessions), "the runner records children, so the answer is a list, not a reason");
    assert.deepEqual(result.childSessions.map((child) => [child.childId, child.agentType, child.spawnDepth, child.startTurnIndex, child.endTurnIndex]), [
      ["aaa111", "pipeline-core:goldfish-deep", 1, 1, 1],
      ["bbb222", "pipeline-core:critic", 1, 2, 3],
      ["ccc333", "pipeline-core:plan-verifier", 2, null, null],
    ]);
    assert.deepEqual(result.childSessions[0].transcript, {
      sha256: sha256Of(readFileSync(childA)), byteLength: readFileSync(childA).length, recordCount: 2, unparsedLineCount: 0,
      firstTimestamp: stamp("09:00:05"), lastTimestamp: stamp("09:00:20"),
    });
    assert.deepEqual(result.childSessions[0].usage, { status: "available", source: "claude-assistant-message-usage", observations: 1, counters: { input_tokens: 10, output_tokens: 2 } });
    // Justification (C20 G20-31, restated in place): turn markers gained endTimestamp/recordCount/toolCallCount; the original
    // fields are still compared exactly through legacyTurns, the new ones are pinned by the G20-31 cases.
    assert.deepEqual(legacyTurns(result.turns), {
      model: "claude-assistant-message-id", count: 4, markersTruncated: false,
      markers: [
        { index: 0, record: 1, timestamp: stamp("09:00:01") }, { index: 1, record: 2, timestamp: stamp("09:00:02") },
        { index: 2, record: 5, timestamp: stamp("09:01:00") }, { index: 3, record: 6, timestamp: stamp("09:01:05") },
      ],
    });
    assert.equal(result.completeness, "partial", "two child files failed authentication");
    assert.deepEqual(result.incompleteReasons, ["child-session-rejected"]);
    const serialized = JSON.stringify(result);
    for (const forbidden of [SECRET, fixture, basename(fixture), "subagents", ".jsonl", "agent-", "description", "claude-home", "ddd444", "eee555"]) {
      assert.equal(serialized.includes(forbidden), false, `the export must not carry ${forbidden}`);
    }
  });
});

test("AC-175B: a Claude session without a subagent directory lists no children, and unsafe or linked child storage is a typed reason", () => {
  withExportFixture(({ fixture, project, claudeHome }) => {
    const args = { rootDir: project, runner: "claude", excludeSession: "current-session", env: { CLAUDE_CONFIG_DIR: claudeHome } };
    claudeSegment(claudeHome, project, "plain.jsonl", [claudeUser("plain", project, stamp("08:00:00")), claudeAssistant("plain", project, stamp("08:00:01"), "msg_p", { input_tokens: 1, output_tokens: 1 })]);
    const plain = recovery.exportRunnerTranscript({ ...args, sessionId: "plain" });
    assert.deepEqual(plain.childSessions, []);
    assert.equal(plain.completeness, "complete");
    assert.deepEqual(legacyTurns(plain.turns), { model: "claude-assistant-message-id", count: 1, markersTruncated: false, markers: [{ index: 0, record: 1, timestamp: stamp("08:00:01") }] });

    claudeSegment(claudeHome, project, "linked.jsonl", [claudeUser("linked", project, stamp("08:10:00"))]);
    const projectDirectory = join(claudeHome, "projects", realpathSync(project).replace(/[^A-Za-z0-9]/gu, "-"));
    const outside = join(fixture, "outside-subagents");
    mkdirSync(outside);
    writeFileSync(join(outside, "agent-zzz999.jsonl"), `${JSON.stringify(sidechain("linked", project, stamp("08:10:05"), "zzz999"))}\n`);
    mkdirSync(join(projectDirectory, "linked"));
    symlinkSync(outside, join(projectDirectory, "linked", "subagents"), "junction");
    const linked = recovery.exportRunnerTranscript({ ...args, sessionId: "linked" });
    assert.equal(linked.status, "available");
    assert.equal(linked.childSessions, "child-storage-unavailable", "a linked subagent directory is never followed");
    assert.equal(JSON.stringify(linked).includes("zzz999"), false);

    // A linked child file inside a real subagent directory is skipped, never read.
    claudeSegment(claudeHome, project, "filelink.jsonl", [claudeUser("filelink", project, stamp("08:20:00"))]);
    const real = join(projectDirectory, "filelink", "subagents");
    mkdirSync(real, { recursive: true });
    symlinkSync(join(outside, "agent-zzz999.jsonl"), join(real, "agent-yyy888.jsonl"));
    assert.deepEqual(recovery.exportRunnerTranscript({ ...args, sessionId: "filelink" }).childSessions, []);
  });
});

test("AC-175B: the Codex export lists spawned child sessions with turn span, role and digest, and marks turn boundaries", () => {
  withExportFixture(({ project, foreign, codexHome }) => {
    const P = "codex-parent";
    const spawned = (parent) => ({ source: { subagent: { thread_spawn: { parent_thread_id: parent, depth: 1 } } } });
    const call = (timestamp, name, call_id, args) => ({ timestamp, type: "response_item", payload: { type: "function_call", name, call_id, arguments: JSON.stringify(args) } });
    const output = (timestamp, call_id, value) => ({ timestamp, type: "response_item", payload: { type: "function_call_output", call_id, output: JSON.stringify(value) } });
    const started = (timestamp) => ({ timestamp, type: "event_msg", payload: { type: "task_started" } });
    codexSegment(codexHome, "parent.jsonl", {
      cwd: project, sessionId: P, metaTimestamp: stamp("10:00:00"),
      records: [
        started(stamp("10:00:01")),
        call(stamp("10:00:02"), "spawn_agent", "c1", { message: SECRET }),
        output(stamp("10:00:03"), "c1", { agent_id: "codex-child-1" }),
        { timestamp: stamp("10:00:04"), type: "event_msg", payload: { type: "task_complete" } },
        started(stamp("10:05:00")),
        call(stamp("10:05:01"), "wait_agent", "c2", { targets: ["codex-child-1"] }),
        output(stamp("10:05:02"), "c2", {}),
        call(stamp("10:05:03"), "spawn_agent", "c3", { message: SECRET }),
        output(stamp("10:05:04"), "c3", { agent_id: "codex-child-2" }),
        started(stamp("10:10:00")),
      ],
    });
    const child1 = codexSegment(codexHome, "child-1.jsonl", {
      cwd: project, sessionId: "codex-child-1", metaTimestamp: stamp("10:00:05"), metaExtra: { ...spawned(P), agent_role: "worker" },
      records: [tokenCount(stamp("10:04:00"), 40), { timestamp: stamp("10:04:30"), type: "response_item", payload: { text: SECRET } }],
    });
    codexSegment(codexHome, "child-2.jsonl", { cwd: project, sessionId: "codex-child-2", metaTimestamp: stamp("10:05:05"), metaExtra: spawned(P), records: [] });
    codexSegment(codexHome, "child-3.jsonl", { cwd: project, sessionId: "codex-child-3", metaTimestamp: stamp("10:06:00"), metaExtra: spawned(P), records: [] });
    // Never listed: another parent's child, a child recorded for another project, and a fork (a copy of history, not a spawned child).
    codexSegment(codexHome, "other-child.jsonl", { cwd: project, sessionId: "codex-other-child", metaTimestamp: stamp("10:07:00"), metaExtra: spawned("someone-else") });
    codexSegment(codexHome, "foreign-child.jsonl", { cwd: foreign, sessionId: "codex-foreign-child", metaTimestamp: stamp("10:07:00"), metaExtra: spawned(P) });
    codexSegment(codexHome, "fork.jsonl", { cwd: project, sessionId: "codex-fork", metaTimestamp: stamp("10:07:00"), metaExtra: { forked_from_id: P } });
    codexSegment(codexHome, "current.jsonl", { cwd: project, sessionId: "current-session" });

    const result = recovery.exportRunnerTranscript({ rootDir: project, runner: "codex", excludeSession: "current-session", sessionId: P, env: { CODEX_HOME: codexHome } });
    assert.equal(result.status, "available");
    assert.equal(result.segmentCount, 1);
    assert.deepEqual(result.childSessions.map((child) => [child.childId, child.agentType, child.spawnDepth, child.startTurnIndex, child.endTurnIndex]), [
      ["codex-child-1", "worker", 1, 0, 1],
      ["codex-child-2", null, 1, 1, 1],
      ["codex-child-3", null, 1, null, null],
    ]);
    assert.equal(result.childSessions[0].transcript.sha256, sha256Of(readFileSync(child1)));
    assert.equal(result.childSessions[0].transcript.recordCount, 3);
    assert.deepEqual(result.childSessions[0].usage, { status: "available", source: "codex-token-count-total", observations: 1, counters: codexCounters(40) });
    assert.deepEqual(legacyTurns(result.turns), {
      model: "codex-task-started", count: 3, markersTruncated: false,
      markers: [{ index: 0, record: 1, timestamp: stamp("10:00:01") }, { index: 1, record: 5, timestamp: stamp("10:05:00") }, { index: 2, record: 10, timestamp: stamp("10:10:00") }],
    });
    assert.equal(result.completeness, "complete");
    const serialized = JSON.stringify(result);
    for (const forbidden of [SECRET, "codex-home", "child-1.jsonl", ".jsonl", "codex-other-child", "codex-foreign-child", "codex-fork"]) {
      assert.equal(serialized.includes(forbidden), false, `the export must not carry ${forbidden}`);
    }
  });
});

// The recorded Antigravity layout: <home>/.gemini/.../brain/<conversationId>/.system_generated/logs/transcript.jsonl.
const AGY_CONVERSATION = "11111111-2222-4333-8444-555555555555";

// The credential screen's two machine-plane lookups are stubbed so no test reads a real machine plane or home directory.
const NO_MACHINE_PLANE = { machinePlaneRead: () => ({ status: "absent" }), repoKeyDirectory: () => ({ status: "absent" }) };

const AGY_SENTINEL ="SENTINEL-OAUTH-CREDENTIAL-never-read";

function agyFixture(fixture, project, lines, { brainParent = join(".gemini", "antigravity", "brain") } = {}) {
  const home = join(realpathSync(fixture), "agy-home");
  const artifacts = join(home, brainParent, AGY_CONVERSATION);
  const logs = join(artifacts, ".system_generated", "logs");
  mkdirSync(logs, { recursive: true });
  mkdirSync(join(home, ".gemini"), { recursive: true });
  writeFileSync(join(home, ".gemini", "oauth_creds.json"), AGY_SENTINEL);
  const transcriptPath = join(logs, "transcript.jsonl");
  writeFileSync(transcriptPath, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);
  // The host context exactly as the Antigravity pretool hook derives it from the original envelope.
  const host = antigravityArtifactHostContext({
    toolCall: { name: "run_command" }, conversationId: AGY_CONVERSATION, artifactDirectoryPath: artifacts, transcriptPath, workspacePaths: [realpathSync(project)],
  });
  return { home, artifacts, logs, transcriptPath, host };
}

const AGY_LINES = [
  { type: "turn.started", timestamp: stamp("11:00:00") },
  { type: "tool.call", timestamp: stamp("11:00:01"), text: SECRET },
  { type: "turn.completed", timestamp: stamp("11:00:02"), usage: { input_tokens: 10, cached_input_tokens: 2, output_tokens: 3 } },
  { type: "turn.started", timestamp: stamp("11:05:00") },
  { type: "turn.completed", timestamp: stamp("11:05:09"), usage: { input_tokens: 5, output_tokens: 1 } },
];

test("AC-175B: the Antigravity export reads the current conversation through the brain layout from the host context only", () => {
  withExportFixture(({ fixture, project, codexHome }) => {
    const agy = agyFixture(fixture, project, AGY_LINES);
    const options = { rootDir: project, runner: "antigravity", excludeSession: AGY_CONVERSATION, sessionId: AGY_CONVERSATION, env: {}, homedirFn: () => agy.home, credentialScreen: NO_MACHINE_PLANE };
    const result = recovery.exportRunnerTranscript({ ...options, antigravityArtifactHost: agy.host });
    assert.equal(result.status, "available");
    assert.equal(result.runner, "antigravity");
    assert.equal(result.sessionId, AGY_CONVERSATION);
    assert.equal(result.segmentCount, 1);
    assert.equal(result.recordCount, 5);
    assert.equal(result.segments[0].sha256, sha256Of(readFileSync(agy.transcriptPath)));
    assert.equal(result.firstTimestamp, stamp("11:00:00"));
    assert.equal(result.lastTimestamp, stamp("11:05:09"));
    assert.equal(result.completeness, "complete");
    assert.deepEqual(result.usage, { status: "available", source: "antigravity-turn-completed", observations: 2, counters: { input_tokens: 15, cached_input_tokens: 2, output_tokens: 4 } });
    assert.deepEqual(legacyTurns(result.turns), {
      model: "antigravity-turn-started", count: 2, markersTruncated: false,
      markers: [{ index: 0, record: 0, timestamp: stamp("11:00:00") }, { index: 1, record: 3, timestamp: stamp("11:05:00") }],
    });
    assert.equal(result.childSessions, "antigravity-child-sessions-not-recorded");
    const serialized = JSON.stringify(result);
    for (const forbidden of [SECRET, AGY_SENTINEL, fixture, basename(fixture), "brain", "transcript.jsonl", ".gemini", ".system_generated", "agy-home"]) {
      assert.equal(serialized.includes(forbidden), false, `the export must not carry ${forbidden}`);
    }
    // The context is a host field: the admitted CLI argv cannot carry it, so the CLI names that precise reason and reads nothing.
    const printed = JSON.parse(runMain(["export", "--root", project, "--runner", "antigravity", "--exclude-session", AGY_CONVERSATION, "--session-id", AGY_CONVERSATION], {}));
    assert.deepEqual(printed, { schema: SCHEMA, status: "unavailable", runner: "antigravity", reason: "antigravity-host-context-unavailable" });
    // Claude and Codex cannot select the Antigravity route with that option.
    codexSegment(codexHome, "s.jsonl", { cwd: project, sessionId: "some-session" });
    const codexWith = recovery.exportRunnerTranscript({ rootDir: project, runner: "codex", excludeSession: "current-session", sessionId: AGY_CONVERSATION, env: { CODEX_HOME: codexHome }, antigravityArtifactHost: agy.host });
    assert.deepEqual(codexWith, { schema: SCHEMA, status: "unavailable", runner: "codex", reason: "requested-session-unavailable" });
  });
});

test("AC-175B: the Antigravity export refuses an absent, foreign, aliased or credential-located context and reads no credential", () => {
  withExportFixture(({ fixture, project, foreign }) => {
    const agy = agyFixture(fixture, project, AGY_LINES);
    const base = { rootDir: project, runner: "antigravity", excludeSession: AGY_CONVERSATION, sessionId: AGY_CONVERSATION, env: {}, homedirFn: () => agy.home, credentialScreen: NO_MACHINE_PLANE };
    const reason = (extra) => recovery.exportRunnerTranscript({ ...base, antigravityArtifactHost: agy.host, ...extra });
    const typed = (why) => ({ schema: SCHEMA, status: "unavailable", runner: "antigravity", reason: why });
    assert.deepEqual(recovery.exportRunnerTranscript(base), typed("antigravity-host-context-unavailable"));
    // Own session only: a different requested id, and a claim that differs from the host conversation.
    assert.deepEqual(reason({ sessionId: "11111111-2222-4333-8444-666666666666" }), typed("requested-session-unavailable"));
    assert.equal(reason({ excludeSession: "11111111-2222-4333-8444-666666666666" }).reason, IDENTITY_CONFLICT);
    // Own project only, exact layout only.
    for (const delta of [
      { workspacePaths: [realpathSync(foreign)] },
      { conversationId: "bad" },
      { artifactDirectoryPath: join(agy.artifacts, "..", "11111111-2222-4333-8444-666666666666") },
      { transcriptPath: join(agy.artifacts, ".system_generated", "logs", "other.jsonl") },
    ]) {
      assert.deepEqual(reason({ antigravityArtifactHost: { ...agy.host, ...delta } }), typed("antigravity-host-context-invalid"), JSON.stringify(Object.keys(delta)));
    }
    // A linked transcript pointing at a credential is never followed.
    rmSync(agy.transcriptPath);
    symlinkSync(join(agy.home, ".gemini", "oauth_creds.json"), agy.transcriptPath);
    const linked = reason({});
    assert.deepEqual(linked, typed("antigravity-host-context-invalid"));
    assert.equal(JSON.stringify(linked).includes(AGY_SENTINEL), false);
    // A missing transcript is invalid, not an empty export.
    rmSync(agy.transcriptPath);
    assert.deepEqual(reason({}), typed("antigravity-host-context-invalid"));
  });
});

test("AC-175B: an Antigravity layout located under a credential root is refused even though its path shape is valid", () => {
  withExportFixture(({ fixture, project }) => {
    const agy = agyFixture(fixture, project, AGY_LINES, { brainParent: join(".config", "gcloud", "brain") });
    const result = recovery.exportRunnerTranscript({
      rootDir: project, runner: "antigravity", excludeSession: AGY_CONVERSATION, sessionId: AGY_CONVERSATION, env: {},
      homedirFn: () => agy.home, credentialScreen: NO_MACHINE_PLANE, antigravityArtifactHost: agy.host,
    });
    assert.deepEqual(result, { schema: SCHEMA, status: "unavailable", runner: "antigravity", reason: "antigravity-host-context-invalid" });
  });
});

// ---------------------------------------------------------------------------------------------
// AC-175 follow-up (AC-175C): the CLI export reaches the host context of its OWN Antigravity conversation through a handoff
// the pretool hook wrote for exactly this admitted command. The context never comes from a flag, a path or the environment.
// ---------------------------------------------------------------------------------------------

const AGY_OTHER = "11111111-2222-4333-8444-666666666666";

const agyCliArgs = (root, { id = AGY_CONVERSATION, exclude = id, session = id } = {}) =>
  ["export", "--root", root, "--runner", "antigravity", "--exclude-session", exclude, "--session-id", session];

/** The CLI exactly as the agent runs it; only the two machine-plane seams a test must stub travel as the second argument. */
function runCli(argv, seams = {}) {
  const chunks = [];
  const originalWrite = process.stdout.write;
  process.stdout.write = (chunk) => { chunks.push(Buffer.from(chunk)); return true; };
  try { recovery.main(argv, seams); } finally { process.stdout.write = originalWrite; }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function withHandoffFixture(run) {
  return withExportFixture((context) => {
    mkdirSync(join(context.project, ".git"));
    const root = realpathSync(context.project);
    const agy = agyFixture(context.fixture, context.project, AGY_LINES);
    const seams = { homedirFn: () => agy.home, credentialScreen: NO_MACHINE_PLANE };
    const typed = (reason) => ({ schema: SCHEMA, status: "unavailable", runner: "antigravity", reason });
    return run({ ...context, root, agy, seams, typed, args: agyCliArgs(root) });
  });
}

const handoffFile = (root, id = AGY_CONVERSATION) => join(handoff.antigravityHostHandoffDirectory(root), `${id}.json`);

test("AC-175C: a CLI export on Antigravity succeeds with the handoff the hook wrote, equals the library route, and consumes the handoff", () => {
  withHandoffFixture(({ root, agy, seams, args }) => {
    assert.equal(handoff.writeAntigravityHostHandoff({ root, host: agy.host, args }).status, "written");
    const file = handoffFile(root);
    assert.equal(existsSync(file), true);
    const printed = runCli(args, seams);
    const expected = recovery.exportRunnerTranscript({
      rootDir: root, runner: "antigravity", excludeSession: AGY_CONVERSATION, sessionId: AGY_CONVERSATION, env: {}, ...seams, antigravityArtifactHost: agy.host,
    });
    assert.equal(printed.status, "available");
    assert.deepEqual(printed, expected);
    assert.equal(existsSync(file), false, "the handoff does not outlive its one use");
    assert.deepEqual(readdirSync(handoff.antigravityHostHandoffDirectory(root)), []);
  });
});

test("AC-175C: a replayed handoff is refused typed because it is consumed by its first use", () => {
  withHandoffFixture(({ root, agy, seams, args, typed }) => {
    handoff.writeAntigravityHostHandoff({ root, host: agy.host, args });
    assert.equal(runCli(args, seams).status, "available");
    assert.deepEqual(runCli(args, seams), typed("antigravity-host-context-unavailable"));
  });
});

test("AC-175C: a missing or expired handoff is typed unavailable, and an expired one is removed", () => {
  withHandoffFixture(({ root, agy, seams, args, typed }) => {
    assert.deepEqual(runCli(args, seams), typed("antigravity-host-context-unavailable"));
    const longAgo = Date.now() - 10 * 60_000;
    handoff.writeAntigravityHostHandoff({ root, host: agy.host, args, now: longAgo });
    assert.equal(existsSync(handoffFile(root)), true);
    assert.deepEqual(runCli(args, seams), typed("antigravity-host-context-unavailable"));
    assert.equal(existsSync(handoffFile(root)), false, "an expired handoff is not left behind");
  });
});

test("AC-175C: a handoff of another conversation or another command is typed invalid and never exports", () => {
  withHandoffFixture(({ root, agy, seams, args, typed }) => {
    // A handoff for the other conversation, planted under this conversation's file name.
    const foreignHost = { ...agy.host, conversationId: AGY_OTHER };
    handoff.writeAntigravityHostHandoff({ root, host: foreignHost, args: agyCliArgs(root, { id: AGY_OTHER }) });
    mkdirSync(handoff.antigravityHostHandoffDirectory(root), { recursive: true });
    writeFileSync(handoffFile(root), readFileSync(handoffFile(root, AGY_OTHER)), { mode: 0o600 });
    assert.deepEqual(runCli(args, seams), typed("antigravity-host-context-invalid"));
    // A handoff admitted for different argv (another claimed session) does not serve this command.
    rmSync(handoffFile(root), { force: true });
    handoff.writeAntigravityHostHandoff({ root, host: agy.host, args: agyCliArgs(root, { exclude: AGY_OTHER }) });
    assert.deepEqual(runCli(args, seams), typed("antigravity-host-context-invalid"));
    // A handoff admitted for another project root does not serve this one.
    rmSync(handoffFile(root), { force: true });
    handoff.writeAntigravityHostHandoff({ root, host: { ...agy.host, workspacePaths: ["/somewhere/else"] }, args });
    assert.equal(runCli(args, seams).reason, "antigravity-host-context-invalid");
  });
});

test("AC-175C: a malformed, over-permissive or linked handoff is typed invalid and is not left behind", () => {
  withHandoffFixture(({ root, agy, seams, args, typed, fixture }) => {
    const directory = handoff.antigravityHostHandoffDirectory(root);
    mkdirSync(directory, { recursive: true });
    const file = handoffFile(root);
    const good = () => {
      handoff.writeAntigravityHostHandoff({ root, host: agy.host, args });
      return JSON.parse(readFileSync(file, "utf8"));
    };
    const plant = (text, mode = 0o600) => { rmSync(file, { force: true }); writeFileSync(file, text, { mode }); chmodSync(file, mode); };
    for (const [name, text] of [
      ["not json", "{not json"],
      ["not an object", "[]"],
      ["wrong schema", JSON.stringify({ ...good(), schema: "other.v1" })],
      ["host with an extra field", JSON.stringify({ ...good(), host: { ...agy.host, extra: "x" } })],
      ["host missing the transcript", JSON.stringify({ ...good(), host: { ...agy.host, transcriptPath: undefined } })],
      ["lifetime beyond the cap", JSON.stringify({ ...good(), expiresAt: Date.now() + 24 * 3_600_000 })],
    ]) {
      plant(text);
      assert.deepEqual(runCli(args, seams), typed("antigravity-host-context-invalid"), name);
      assert.equal(existsSync(file), false, `${name}: not left behind`);
    }
    plant(JSON.stringify(good()), 0o644);
    assert.deepEqual(runCli(args, seams), typed("antigravity-host-context-invalid"), "group/other readable");
    // A linked handoff is never followed.
    const real = join(fixture, "elsewhere.json");
    writeFileSync(real, JSON.stringify(good()), { mode: 0o600 });
    rmSync(file, { force: true });
    symlinkSync(real, file);
    assert.deepEqual(runCli(args, seams), typed("antigravity-host-context-invalid"), "symlink");
    rmSync(file, { force: true });
    linkSync(real, file);
    assert.deepEqual(runCli(args, seams), typed("antigravity-host-context-invalid"), "hard link");
  });
});

test("AC-175C: nothing an agent supplies selects the host context (flag, environment, library option)", () => {
  withHandoffFixture(({ root, agy, seams, args, typed }) => {
    // No flag carries a context: an extra flag is an invalid invocation, whatever its value.
    for (const extra of [["--host-context", agy.transcriptPath], ["--transcript", agy.transcriptPath], ["--artifact-directory", agy.artifacts]]) {
      assert.deepEqual(runCli([...args, ...extra], seams), { schema: SCHEMA, status: "unavailable", runner: "unknown", reason: "invalid-invocation" }, extra[0]);
    }
    // No environment variable carries it either.
    const printed = JSON.parse(runMain(args, { ANTIGRAVITY_ARTIFACT_DIRECTORY: agy.artifacts, ANTIGRAVITY_TRANSCRIPT_PATH: agy.transcriptPath, ANTIGRAVITY_CONVERSATION_ID: AGY_CONVERSATION }));
    assert.deepEqual(printed, typed("antigravity-host-context-unavailable"));
    // The second parameter of main() is a test seam for two lookups: it cannot inject a context.
    assert.deepEqual(runCli(args, { ...seams, antigravityArtifactHost: agy.host }), typed("antigravity-host-context-unavailable"));
  });
});

test("AC-175C: a Claude or Codex export is unchanged and neither reads nor consumes an Antigravity handoff", () => {
  withHandoffFixture(({ root, agy, args, codexHome, claudeHome, project }) => {
    handoff.writeAntigravityHostHandoff({ root, host: agy.host, args });
    const before = readFileSync(handoffFile(root), "utf8");
    codexSegment(codexHome, "prior.jsonl", { cwd: project, sessionId: "prior", records: [{ type: "event_msg", payload: { type: "task_started" } }] });
    const codexArgs = ["export", "--root", root, "--runner", "codex", "--exclude-session", "current-session", "--session-id", "prior"];
    const viaCli = runMain(codexArgs, { CODEX_HOME: codexHome });
    const viaLibrary = recovery.exportRunnerTranscript({ rootDir: root, runner: "codex", excludeSession: "current-session", sessionId: "prior", env: { CODEX_HOME: codexHome } });
    assert.equal(viaCli, `${JSON.stringify(viaLibrary)}\n`);
    assert.equal(JSON.parse(viaCli).status, "available");
    claudeSegment(claudeHome, project, "prior.jsonl", [claudeUser("prior", root, stamp("10:00:00")), claudeAssistant("prior", root, stamp("10:00:01"), "m1", { input_tokens: 1, output_tokens: 2 })]);
    const claudeArgs = ["export", "--root", root, "--runner", "claude", "--exclude-session", "current-session", "--session-id", "prior"];
    const claudeEnv = { CLAUDE_CONFIG_DIR: claudeHome, CLAUDE_CODE_SESSION_ID: "current-session" };
    const claudeViaCli = runMain(claudeArgs, claudeEnv);
    assert.equal(claudeViaCli, `${JSON.stringify(recovery.exportRunnerTranscript({ rootDir: root, runner: "claude", excludeSession: "current-session", sessionId: "prior", env: claudeEnv }))}\n`);
    assert.equal(JSON.parse(claudeViaCli).status, "available");
    assert.equal(readFileSync(handoffFile(root), "utf8"), before, "the handoff is untouched by the other runners");
  });
});

test("AC-175C: the stale-handoff sweep removes expired and foreign leftovers and keeps a live handoff", () => {
  withHandoffFixture(({ root, agy, args }) => {
    const directory = handoff.antigravityHostHandoffDirectory(root);
    handoff.writeAntigravityHostHandoff({ root, host: agy.host, args });
    const staleName = `${AGY_OTHER}.json`;
    writeFileSync(join(directory, staleName), "{}", { mode: 0o600 });
    writeFileSync(join(directory, `${AGY_OTHER}.json.claim-1`), "{}", { mode: 0o600 });
    const old = new Date(Date.now() - 10 * 60_000);
    utimesSync(join(directory, staleName), old, old);
    utimesSync(join(directory, `${AGY_OTHER}.json.claim-1`), old, old);
    const swept = handoff.sweepAntigravityHostHandoffs({ root });
    assert.equal(swept.removed, 2);
    assert.deepEqual(readdirSync(directory), [`${AGY_CONVERSATION}.json`]);
    assert.equal(handoff.sweepAntigravityHostHandoffs({ root: join(root, "no-such-root") }).removed, 0);
  });
});

// ---------------------------------------------------------------------------------------------
// C20 G20-31: the forensics reader paginates and separates 'metadata complete' from 'all events read'.
// ---------------------------------------------------------------------------------------------

test("AGY17-4: extractRunnerUsage aggregates Antigravity PLANNER_RESPONSE tokens when turn.completed is absent while keeping turn.completed precedence", () => {
  const stepRecords = [
    { step_index: 0, source: "USER_EXPLICIT", type: "USER_INPUT", status: "DONE", created_at: "2026-09-01T10:00:00.000Z", content: "start" },
    { step_index: 1, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: "2026-09-01T10:00:02.000Z", input_tokens: 10, cache_read_tokens: 2, output_tokens: 3 },
    { step_index: 2, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: "2026-09-01T10:00:05.000Z", input_tokens: 5, output_tokens: 1 },
  ];
  assert.deepEqual(recovery.extractRunnerUsage("antigravity", stepRecords), {
    status: "available",
    source: "antigravity-planner-response",
    observations: 2,
    counters: { input_tokens: 15, cached_input_tokens: 2, output_tokens: 4 },
  });
  const mixed = [
    ...stepRecords,
    { type: "turn.completed", timestamp: stamp("11:00:02"), usage: { input_tokens: 10, cached_input_tokens: 1, output_tokens: 2 } },
  ];
  assert.deepEqual(recovery.extractRunnerUsage("antigravity", mixed), {
    status: "available",
    source: "antigravity-turn-completed",
    observations: 1,
    counters: { input_tokens: 10, cached_input_tokens: 1, output_tokens: 2 },
  });
});
