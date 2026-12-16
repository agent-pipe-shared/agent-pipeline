#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
// Tests NVA-W4-02B: usage-ledger.mjs's turn-count / tool-call-count surfacing
// (per session/subagent, in --row mode), on top of its existing token
// aggregation. Fixture transcripts are hand-built JSONL, following the
// schema documented in usage-ledger.mjs's own doc comment.
import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readProjectRouting } from "../lib/runner-profiles-v3.mjs";

const CLI_PATH = fileURLToPath(new URL("./usage-ledger.mjs", import.meta.url));
const SESSION_ID = "11111111-1111-4111-8111-111111111111";
const PROJECT_DIR = "myproject";
const SECRET_MARKER = "SECRET_CONTENT_MARKER_do_not_leak";

function jsonl(records) {
  return records.map((r) => JSON.stringify(r)).join("\n") + "\n";
}

// Builds a fixture transcripts root with one main-session file and one
// subagent-transcript file, both sharing SESSION_ID, designed to exercise:
//   - turn dedup by message.id (msg_1 repeated across two stream-update
//     records, must count as ONE turn)
//   - tool_use dedup by block id, found ONLY on the second stream-update
//     record of msg_1 (proves tool-call counting scans every raw record, not
//     only the deduped-last one)
//   - an idless record (no message.id) counted as its own turn
//   - a subagent transcript counted under its own "subagent:<basename>" actor
function buildFixture() {
  const root = mkdtempSync(join(tmpdir(), "usage-ledger-test-"));
  const projectDir = join(root, PROJECT_DIR);
  mkdirSync(projectDir, { recursive: true });

  const mainRecords = [
    // msg_1, first stream-update: text only, no tool_use yet.
    {
      type: "assistant",
      sessionId: SESSION_ID,
      timestamp: "2026-08-19T10:00:00.000Z",
      message: {
        id: "msg_1",
        model: "claude-sonnet-5",
        usage: { input_tokens: 10, output_tokens: 5 },
        content: [{ type: "text", text: `hello ${SECRET_MARKER}` }],
      },
    },
    // msg_1, second stream-update: SAME message.id (byte-identical usage per
    // the file's own proven-duplication fact), but this is where tool_use
    // toolu_1 first appears -- must still be counted.
    {
      type: "assistant",
      sessionId: SESSION_ID,
      timestamp: "2026-08-19T10:00:01.000Z",
      message: {
        id: "msg_1",
        model: "claude-sonnet-5",
        usage: { input_tokens: 10, output_tokens: 5 },
        content: [
          { type: "text", text: `hello ${SECRET_MARKER}` },
          { type: "tool_use", id: "toolu_1", name: "Bash", input: { command: SECRET_MARKER } },
        ],
      },
    },
    // msg_2: a second, distinct turn with its own tool call.
    {
      type: "assistant",
      sessionId: SESSION_ID,
      timestamp: "2026-08-19T10:00:02.000Z",
      message: {
        id: "msg_2",
        model: "claude-sonnet-5",
        usage: { input_tokens: 20, output_tokens: 8 },
        content: [{ type: "tool_use", id: "toolu_2", name: "Read", input: { file_path: SECRET_MARKER } }],
      },
    },
    // Idless record: no message.id at all -- must count as its own turn
    // (declared fallback, same convention as the token half).
    {
      type: "assistant",
      sessionId: SESSION_ID,
      timestamp: "2026-08-19T10:00:03.000Z",
      message: {
        model: "claude-sonnet-5",
        usage: { input_tokens: 3, output_tokens: 1 },
        content: [{ type: "tool_use", id: "toolu_3", name: "Grep", input: {} }],
      },
    },
  ];
  writeFileSync(join(projectDir, `${SESSION_ID}.jsonl`), jsonl(mainRecords));

  const subagentDir = join(projectDir, SESSION_ID, "subagents");
  mkdirSync(subagentDir, { recursive: true });
  const subagentRecords = [
    {
      type: "assistant",
      sessionId: SESSION_ID,
      timestamp: "2026-08-19T10:00:04.000Z",
      message: {
        id: "sub_msg_1",
        model: "claude-sonnet-5",
        usage: { input_tokens: 7, output_tokens: 2 },
        content: [{ type: "tool_use", id: "toolu_sub_1", name: "Grep", input: {} }],
      },
    },
  ];
  writeFileSync(join(subagentDir, "agent-abc123.jsonl"), jsonl(subagentRecords));

  return root;
}

function listAllFiles(dir) {
  const out = [];
  const stack = [dir];
  while (stack.length) {
    const current = stack.pop();
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else out.push(full);
    }
  }
  return out.sort();
}

function run(args, options = {}) {
  const result = spawnSync(process.execPath, [CLI_PATH, ...args], { encoding: "utf8", ...options });
  return result;
}

test("usage-ledger --row surfaces turn count and tool-call count per session/subagent actor", () => {
  const root = buildFixture();
  const before = listAllFiles(root);
  try {
    const result = run([root, "--session", SESSION_ID, "--row", "Test Row"]);
    assert.equal(result.status, 0, `expected exit 0, got ${result.status}. stderr: ${result.stderr}`);
    const out = result.stdout;

    // The new activity section exists and is per (model, actor).
    assert.match(out, /Turns \/ tool calls per `\/usage` \(collected, script\):/);
    assert.match(out, /- claude-sonnet-5 \/ main: 3 turn\(s\) \/ 3 tool call\(s\)/);
    assert.match(out, /- claude-sonnet-5 \/ subagent:agent-abc123: 1 turn\(s\) \/ 1 tool call\(s\)/);
    assert.match(out, /TOTAL: 4 turn\(s\) \/ 4 tool call\(s\)/);

    // Turn dedup: msg_1's two stream-update records collapse into ONE turn,
    // not two -- proven by the "3 turn(s)" assertion above (msg_1 + msg_2 +
    // 1 idless record = 3, not 4).

    // Tool-call dedup-by-scan: toolu_1 only appears on msg_1's SECOND
    // stream-update record, yet is still counted -- proven by "3 tool
    // call(s)" for main (toolu_1, toolu_2, toolu_3), not fewer.

    // No-content/no-export discipline: nothing written to disk...
    const after = listAllFiles(root);
    assert.deepEqual(after, before, "usage-ledger.mjs must never write/export anything under the transcripts root");
    // ...and no transcript content (text or tool input) leaks into the row output.
    assert.doesNotMatch(out, new RegExp(SECRET_MARKER), "row output must never leak transcript content");
    // ...and no absolute filesystem path leaks into the row output (path-free discipline).
    assert.doesNotMatch(out, new RegExp(root.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), "row output must never leak an absolute path");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("usage-ledger default full-table mode is unaffected: no turn/tool-call columns, no activity section", () => {
  const root = buildFixture();
  try {
    const result = run([root]);
    assert.equal(result.status, 0, `expected exit 0, got ${result.status}. stderr: ${result.stderr}`);
    const out = result.stdout;

    // Existing table format/columns are byte-for-byte unchanged (module doc:
    // "only the CLI/flag/format contract still holds byte-for-byte").
    assert.match(out, /\| Project \| Session \| Model \| Msgs \| Input \| Output \| Cache-Create \| Cache-Read \| Total \| First seen \|/);
    assert.doesNotMatch(out, /Turns \/ tool calls/, "the default table must not gain the new activity section");

    // Same no-leak discipline in the default mode.
    assert.doesNotMatch(out, new RegExp(SECRET_MARKER), "table output must never leak transcript content");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("usage-ledger --row omits the activity section when the session filter matches nothing", () => {
  const root = buildFixture();
  try {
    const result = run([root, "--session", "22222222-2222-4222-8222-222222222222", "--row", "Empty"]);
    assert.equal(result.status, 0, `expected exit 0, got ${result.status}. stderr: ${result.stderr}`);
    assert.match(result.stdout, /no records found for the selected session\/filter/);
    assert.doesNotMatch(result.stdout, /Turns \/ tool calls/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function meteringBundle(runner, taskId = "same-task") {
  const source = runner === "codex"
    ? { kind: "codex-turn-completed-usage", version: "codex-exec-json.v1", eventSha256: "a".repeat(64), threadId: "sanitized-thread", turnId: "sanitized-turn" }
    : { kind: "antigravity-exec-json", version: "antigravity-exec-json.v1", eventSha256: "b".repeat(64), threadId: "sanitized-thread", turnId: "sanitized-turn" };
  const raw = runner === "codex"
    ? { input_tokens: 4, output_tokens: 2, cached_input_tokens: 1, reasoning_output_tokens: 1 }
    : { input_tokens: 4, output_tokens: 2, cached_tokens: 1 };
  const unavailable = { status: "unavailable", reasonCode: "runner-does-not-emit" };
  const omitted = { status: "unknown", reasonCode: "source-omitted" };
  const common = {
    inputTokens: { status: "observed", value: 4, sourceField: "input_tokens", comparison: "same-runner-only" },
    outputTokens: { status: "observed", value: 2, sourceField: "output_tokens", comparison: "same-runner-only" },
    cachedInputTokens: { status: "observed", value: 1, sourceField: runner === "codex" ? "cached_input_tokens" : "cached_tokens", comparison: "same-runner-only" },
    cacheCreationInputTokens: unavailable,
    cacheReadInputTokens: unavailable,
    reasoningOutputTokens: runner === "codex" ? { status: "observed", value: 1, sourceField: "reasoning_output_tokens", comparison: "same-runner-only" } : omitted,
    billedCost: { status: "unknown", reasonCode: "scope-unbound" },
    estimatedCost: { status: "unknown", reasonCode: "scope-unbound" },
  };
  const envelope = {
    schema: "pipeline.runner-usage.v1", runner, source,
    scope: { kind: "turn", dispatchId: "sanitized-dispatch" },
    route: { status: "unbound", effective: { status: "unknown", reasonCode: "receipt-missing" } }, raw, common,
  };
  return {
    schema: "pipeline.usage-attribution-bundle.v1", runner, taskId,
    taskEvidenceSha256: "f".repeat(64), scopeKind: "turn",
    events: [{ envelope, attribution: { eventSha256: source.eventSha256, class: "administration", provenance: { kind: "sanitized-control-evidence", evidenceSha256: "e".repeat(64) } } }],
  };
}

test("usage-ledger --metering reads only selected sanitized bundles and reports insufficient one-runner coverage", () => {
  const root = mkdtempSync(join(tmpdir(), "usage-ledger-metering-"));
  const bundlePath = join(root, "bundle.json");
  writeFileSync(bundlePath, JSON.stringify(meteringBundle("codex")));
  try {
    const result = run(["--metering", bundlePath]);
    assert.equal(result.status, 0, result.stderr);
    const output = JSON.parse(result.stdout);
    assert.equal(output.comparison.status, "insufficient-runner-coverage");
    assert.equal(output.comparison.runnerCoverage, 1);
    assert.equal(output.runners[0].toolCalls.status, "unavailable");
    assert.doesNotMatch(result.stdout, /sanitized-thread|sanitized-dispatch|SECRET_CONTENT_MARKER/);
    assert.doesNotMatch(result.stdout, new RegExp(root.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("usage-ledger --metering accepts matching two-runner bundles and rejects a task mismatch", () => {
  const root = mkdtempSync(join(tmpdir(), "usage-ledger-metering-"));
  const codexPath = join(root, "codex.json");
  const antigravityPath = join(root, "antigravity.json");
  writeFileSync(codexPath, JSON.stringify(meteringBundle("codex")));
  writeFileSync(antigravityPath, JSON.stringify(meteringBundle("antigravity")));
  try {
    const matching = run(["--metering", codexPath, antigravityPath]);
    assert.equal(matching.status, 0, matching.stderr);
    assert.equal(JSON.parse(matching.stdout).comparison.runnerCoverage, 2);
    writeFileSync(antigravityPath, JSON.stringify(meteringBundle("antigravity", "different-task")));
    const mismatched = run(["--metering", codexPath, antigravityPath]);
    assert.notEqual(mismatched.status, 0);
    assert.match(mismatched.stderr, /comparison-task-mismatch/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("usage-ledger --metering rejects nonregular, oversized, and excess selected inputs before parsing", () => {
  const root = mkdtempSync(join(tmpdir(), "usage-ledger-metering-"));
  const oversized = join(root, "oversized.json");
  writeFileSync(oversized, "x".repeat(1_000_001));
  try {
    const directory = run(["--metering", root]);
    assert.notEqual(directory.status, 0);
    assert.match(directory.stderr, /usage-attribution-input-invalid/);
    const tooLarge = run(["--metering", oversized]);
    assert.notEqual(tooLarge.status, 0);
    assert.match(tooLarge.stderr, /usage-attribution-input-invalid/);
    const excess = run(["--metering", ...Array.from({ length: 17 }, (_, index) => join(root, `missing-${index}.json`))]);
    assert.notEqual(excess.status, 0);
    assert.match(excess.stderr, /bounded list of sanitized bundle files/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// --- C28-FORENSICS-TIMELINE (AC-108): `--timeline <file>` prints one session's run timeline for all three runner formats. ---
// Fixtures are small fakes written here; no real transcript is opened.
function timelineFile(records, relative = "session.jsonl") {
  const dir = mkdtempSync(join(tmpdir(), "usage-ledger-timeline-"));
  const file = join(dir, relative);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, jsonl(records));
  return { dir, file };
}

const HUMAN_TEXT = `please do ${SECRET_MARKER}`;
const claudeUser = (timestamp, content, extra = {}) => ({ type: "user", sessionId: SESSION_ID, timestamp, message: { role: "user", content }, ...extra });
const claudeAssistant = (timestamp, id, usage, content = [{ type: "text", text: SECRET_MARKER }]) => ({
  type: "assistant", sessionId: SESSION_ID, timestamp, message: { id, model: "claude-sonnet-5", usage, content },
});

function claudeTimelineRecords() {
  return [
    claudeUser("2026-08-19T10:00:00.000Z", HUMAN_TEXT),
    claudeUser("2026-08-19T10:00:01.000Z", "meta text", { isMeta: true }),
    claudeAssistant("2026-08-19T10:00:10.000Z", "msg_1", { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 2, cache_read_input_tokens: 3 }),
    claudeAssistant("2026-08-19T10:00:11.000Z", "msg_1", { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 2, cache_read_input_tokens: 3 }),
    claudeUser("2026-08-19T10:00:13.000Z", [{ type: "tool_result", tool_use_id: "toolu_1", is_error: true, content: `PreToolUse hook error: BLOCKED GUARD-READ-SCOPE-OUTSIDE-ROOT ${SECRET_MARKER}` }]),
    claudeUser("2026-08-19T10:00:14.000Z", [{ type: "tool_result", tool_use_id: "toolu_2", content: "a loaded document naming OTHER-LOADED-CODE only" }]),
    claudeAssistant("2026-08-19T10:00:20.000Z", "msg_2", { input_tokens: 20, output_tokens: 8 }),
    claudeUser("2026-08-19T10:01:20.000Z", [{ type: "text", text: "second human" }]),
    claudeAssistant("2026-08-19T10:01:30.000Z", "msg_3", { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }),
  ];
}

test("usage-ledger --timeline (claude) prints human turns, net run time, usage with actor and coded refusals, without content", () => {
  const { dir, file } = timelineFile(claudeTimelineRecords());
  try {
    const result = run(["--timeline", file]);
    assert.equal(result.status, 0, result.stderr);
    const out = result.stdout;
    assert.match(out, /Run timeline \(claude\)/);
    assert.match(out, new RegExp(`- turn 1 \\| 2026-08-19T10:00:00.000Z \\| ${HUMAN_TEXT.length} chars \\| duration 20.0 s \\| human wait after 60.0 s`));
    assert.match(out, /- turn 2 \| 2026-08-19T10:01:20.000Z \| 12 chars \| duration 10.0 s \| human wait after none/);
    assert.match(out, /- 2026-08-19T10:00:20.000Z \| main \| claude-sonnet-5 \| input 20 \| output 8 \| cache-write n\/a \| cache-read n\/a/);
    assert.equal((out.match(/\| main \| claude-sonnet-5 \|/g) ?? []).length, 3, "msg_1 repeated twice is ONE response");
    assert.match(out, /- GUARD-READ-SCOPE-OUTSIDE-ROOT: 1/);
    assert.doesNotMatch(out, /OTHER-LOADED-CODE/, "a code in a non-error tool result is not a refusal");
    // C75 AG (QG-04 restatement): the totals are the counting rule's. This fixture ends every assistant message with a text block and no tool call, so each is a turn end and the gap to the next event is wait (the
    // 3 s the earlier turn arithmetic counted as net); the refusal is a hook error that names its code after BLOCKED, so it is a guard refusal; the fixture has no tool call.
    assert.match(out, /TOTAL: run time gross 90.0 s \| human wait 63.0 s \| run time net 27.0 s \| guard refusals 1 \| script stops 0 \| tool calls 0 \| human turns 2/);
    assert.doesNotMatch(out, new RegExp(SECRET_MARKER), "no transcript content");
    assert.doesNotMatch(result.stdout + result.stderr, new RegExp(dir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), "no absolute path");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("usage-ledger --timeline --json emits pipeline.usage-timeline.v1 with the same figures", () => {
  const { dir, file } = timelineFile(claudeTimelineRecords());
  try {
    const result = run(["--timeline", file, "--json"]);
    assert.equal(result.status, 0, result.stderr);
    const data = JSON.parse(result.stdout);
    assert.equal(data.schema, "pipeline.usage-timeline.v1");
    assert.equal(data.runner, "claude");
    assert.deepEqual(data.totals, { grossMs: 90000, humanWaitMs: 63000, signatureWaitMs: 0, netMs: 27000, guardRefusals: 1, scriptStops: 0, toolCalls: 0, humanTurns: 2 }); // C75 AG: restated, see the TOTAL line case above
    assert.deepEqual(data.refusals, { "GUARD-READ-SCOPE-OUTSIDE-ROOT": 1 });
    assert.equal(data.humanTurns.length, 2);
    assert.equal(data.humanTurns[0].chars, HUMAN_TEXT.length);
    assert.equal(data.humanTurns[0].durationMs, 20000);
    assert.equal(data.responses.length, 3);
    assert.equal(data.responses[0].actor, "main");
    assert.equal(data.responses[0].usage.cacheReadTokens, 3);
    assert.doesNotMatch(result.stdout, new RegExp(SECRET_MARKER));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Measured on a real Claude run (candidate 28): a compact summary and a task notification are user rows, and a human
// can write twice before any answer; none of the first two is a human turn, and the double message must not void the wait total.
test("usage-ledger --timeline (claude) skips compact summaries and system notifications and keeps the wait total over a queued message", () => {
  const { dir, file } = timelineFile([
    claudeUser("2026-08-19T10:00:00.000Z", "first human"),
    claudeAssistant("2026-08-19T10:00:10.000Z", "msg_a", { input_tokens: 1, output_tokens: 1 }),
    claudeUser("2026-08-19T10:00:20.000Z", "summary of the earlier context", { isCompactSummary: true, isVisibleInTranscriptOnly: true }),
    claudeAssistant("2026-08-19T10:00:30.000Z", "msg_b", { input_tokens: 1, output_tokens: 1 }),
    claudeUser("2026-08-19T10:00:40.000Z", "<task-notification>done</task-notification>", { origin: { kind: "task-notification" }, promptSource: "system" }),
    claudeAssistant("2026-08-19T10:00:50.000Z", "msg_c", { input_tokens: 1, output_tokens: 1 }),
    claudeUser("2026-08-19T10:01:50.000Z", "oh stop", { origin: { kind: "human" } }),
    claudeUser("2026-08-19T10:01:51.000Z", "do this instead", { origin: { kind: "human" } }),
    claudeAssistant("2026-08-19T10:02:01.000Z", "msg_d", { input_tokens: 1, output_tokens: 1 }),
  ]);
  try {
    const result = run(["--timeline", file, "--json"]);
    assert.equal(result.status, 0, result.stderr);
    const data = JSON.parse(result.stdout);
    assert.equal(data.humanTurns.length, 3, "the compact summary and the task notification are not human turns");
    assert.equal(data.humanTurns[0].durationMs, 50000, "the first turn runs through the system rows to its last answer");
    assert.equal(data.humanTurns[1].humanWaitAfterMs, 0, "a message written before any answer leaves no wait");
    // C75 AG (QG-04 restatement): the counting rule's figures; every assistant message of this fixture is text-only (a turn end), so the gaps after them are wait; nothing is refused and nothing is called.
    assert.deepEqual(data.totals, { grossMs: 121000, humanWaitMs: 80000, signatureWaitMs: 0, netMs: 41000, guardRefusals: 0, scriptStops: 0, toolCalls: 0, humanTurns: 3 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// C29 (Codex run 3, C9): the agent waited on a human signature inside its own turn; proof-wait labels that time po-wait, and the
// timeline counts it as human wait (and names it) instead of active run time. A timeout result (is_error) and a present result both count.
test("C29-C9 usage-ledger --timeline counts a proof-wait result's waited time as human wait, not as run time", () => {
  const wait = (seconds, status) => JSON.stringify({ schema: "pipeline.signed-proof-wait.v1", status, proofPath: "scratch/p.json", waitedSeconds: seconds, waitClass: "po-wait" });
  const { dir, file } = timelineFile([
    claudeUser("2026-08-19T10:00:00.000Z", "push please"),
    claudeAssistant("2026-08-19T10:00:05.000Z", "msg_a", { input_tokens: 1, output_tokens: 1 }),
    claudeUser("2026-08-19T10:09:35.000Z", [{ type: "tool_result", tool_use_id: "toolu_w1", is_error: true, content: `Exit code 2\n${wait(570, "refused")}` }]),
    claudeUser("2026-08-19T10:09:45.000Z", [{ type: "tool_result", tool_use_id: "toolu_w2", content: wait(10, "proof-present") }]),
    claudeUser("2026-08-19T10:09:46.000Z", [{ type: "tool_result", tool_use_id: "toolu_x", content: "a document quoting pipeline.signed-proof-wait.v1 in prose" }]),
    claudeAssistant("2026-08-19T10:10:00.000Z", "msg_b", { input_tokens: 1, output_tokens: 1 }),
  ]);
  try {
    const result = run(["--timeline", file, "--json"]);
    assert.equal(result.status, 0, result.stderr);
    const data = JSON.parse(result.stdout);
    assert.deepEqual(data.totals, { grossMs: 600000, humanWaitMs: 580000, signatureWaitMs: 580000, netMs: 20000, guardRefusals: 0, scriptStops: 0, toolCalls: 0, humanTurns: 1 }); // C75 AG: the same figures, the refusal sum now two labelled counts
    const text = run(["--timeline", file]);
    assert.match(text.stdout, /human wait 580\.0 s \(of it signature wait 580\.0 s\) \| run time net 20\.0 s/u);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("usage-ledger --timeline names a subagent transcript's actor from its location", () => {
  const { dir, file } = timelineFile(
    [claudeAssistant("2026-08-19T10:00:04.000Z", "sub_1", { input_tokens: 7, output_tokens: 2 })],
    join(SESSION_ID, "subagents", "agent-abc123.jsonl"),
  );
  try {
    const result = run(["--timeline", file]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /\| subagent:agent-abc123 \| claude-sonnet-5 \|/);
    assert.match(result.stdout, /human turns n\/a|human turns 0/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Measured on a real Codex rollout (candidate 28): the human's input is a response_item user message with provenance "user" and
// there is no user_message event; harness inserts (AGENTS.md, hook context) are user messages with another provenance.
test("usage-ledger --timeline (codex rollout) counts provenance-user messages as human turns and skips harness inserts", () => {
  const rec = (timestamp, type, payload) => ({ timestamp, type, payload });
  const userItem = (text, provenance) => ({ type: "message", role: "user", content: [{ type: "input_text", text }],
    internal_chat_message_metadata_passthrough: { content_item_metadata: [{ provenance: { type: provenance } }] } });
  const { dir, file } = timelineFile([
    rec("2026-08-19T10:00:00.000Z", "session_meta", { id: "thread-1" }),
    rec("2026-08-19T10:00:00.500Z", "response_item", userItem("# AGENTS.md instructions", "harness")),
    rec("2026-08-19T10:00:01.000Z", "response_item", userItem("start", "user")),
    rec("2026-08-19T10:00:05.000Z", "response_item", { type: "message", role: "assistant", content: [] }),
    rec("2026-08-19T10:00:25.000Z", "response_item", userItem("go on", "user")),
    rec("2026-08-19T10:00:30.000Z", "response_item", { type: "message", role: "assistant", content: [] }),
  ]);
  try {
    const result = run(["--timeline", file, "--json"]);
    assert.equal(result.status, 0, result.stderr);
    const data = JSON.parse(result.stdout);
    assert.equal(data.humanTurns.length, 2, "the harness insert is not a human turn");
    assert.equal(data.humanTurns[0].chars, 5);
    // C75 AG (QG-04 restatement): the counting rule detects a Codex turn end by its task_complete (or turn_aborted) event, as the runner comparison does; this fixture records none, so no wait on the human is
    // detected and the 30 s are net time. The per-turn view just below (turnTiming) is unchanged.
    assert.deepEqual(data.totals, { grossMs: 30000, humanWaitMs: 0, signatureWaitMs: 0, netMs: 30000, guardRefusals: 0, scriptStops: 0, toolCalls: 0, humanTurns: 2 });
    assert.deepEqual(data.turnTiming, { preFirstTurnMs: 1000, activeTurnMs: 9000, postLastTurnMs: 0 });
    const rendered = run(["--timeline", file]);
    assert.match(rendered.stdout, /Turn timing: pre-first-turn 1\.0 s \| active turns 9\.0 s \| post-last-turn 0\.0 s/u);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("usage-ledger --timeline (codex rollout) reads user_message, token_count and coded tool output", () => {
  const rec = (timestamp, type, payload) => ({ timestamp, type, payload });
  const { dir, file } = timelineFile([
    rec("2026-08-19T10:00:00.000Z", "session_meta", { id: "thread-1", cwd: "/somewhere" }),
    rec("2026-08-19T10:00:01.000Z", "event_msg", { type: "user_message", message: HUMAN_TEXT }),
    rec("2026-08-19T10:00:05.000Z", "response_item", { type: "message", role: "assistant", content: [{ type: "output_text", text: SECRET_MARKER }] }),
    rec("2026-08-19T10:00:05.500Z", "event_msg", { type: "token_count", info: { last_token_usage: { input_tokens: 100, cached_input_tokens: 40, output_tokens: 9, reasoning_output_tokens: 4, total_tokens: 109 }, total_token_usage: { total_tokens: 109 } } }),
    // QG-04 restated in place: the denial now has the shape a real Codex rollout records (measured candidate 28), not an invented one;
    // a success output carrying a code and the word "blocked" in prose must not count.
    rec("2026-08-19T10:00:06.000Z", "response_item", { type: "function_call_output", call_id: "c1", output: `Script error:\nCommand blocked by PreToolUse hook: BLOCKED (guard-lifecycle-ready, plugin pipeline-core): GUARD-GRAMMAR-REDIRECT-REFUSED: ${SECRET_MARKER}` }),
    rec("2026-08-19T10:00:07.000Z", "response_item", { type: "function_call_output", call_id: "c2", output: "a file that mentions DOC-ONLY-CODE" }),
    rec("2026-08-19T10:00:07.500Z", "response_item", { type: "custom_tool_call_output", call_id: "c3", output: "{\"exit_code\":0,\"output\":\"{\\n \\\"status\\\": \\\"committed\\\",\\n \\\"code\\\": \\\"GHCR-COMMITTED\\\", \\\"note\\\": \\\"nothing blocked\\\"\"}" }),
    rec("2026-08-19T10:00:09.000Z", "event_msg", { type: "task_complete" }),
    rec("2026-08-19T10:00:39.000Z", "event_msg", { type: "user_message", message: "again" }),
    rec("2026-08-19T10:00:42.000Z", "response_item", { type: "message", role: "assistant", content: [] }),
  ]);
  try {
    const result = run(["--timeline", file]);
    assert.equal(result.status, 0, result.stderr);
    const out = result.stdout;
    assert.match(out, /Run timeline \(codex\)/);
    assert.match(out, new RegExp(`- turn 1 \\| 2026-08-19T10:00:01.000Z \\| ${HUMAN_TEXT.length} chars \\| duration 8.0 s \\| human wait after 30.0 s`));
    assert.match(out, /\| main \| n\/a \| input 100 \| output 9 \| cache-write n\/a \| cache-read 40/);
    assert.match(out, /- GUARD-GRAMMAR-REDIRECT-REFUSED: 1/);
    assert.doesNotMatch(out, /DOC-ONLY-CODE/);
    assert.doesNotMatch(out, /GHCR-COMMITTED/, "a success code is not a refusal");
    assert.match(out, /TOTAL: run time gross 42.0 s \| human wait 30.0 s \| run time net 12.0 s \| guard refusals 1 \| script stops 0 \| tool calls \d+ \| human turns 2/); // C75 AG: the refusal sum is two labelled counts
    assert.doesNotMatch(out, new RegExp(`${SECRET_MARKER}|/somewhere`));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// C32 (Codex greenfield report): the native rollout repeats one token_count event for one response (same cumulative total, same last usage), which
// the timeline counted twice (68,114 input too many in that run). A genuine next response grows the total and still counts.
test("usage-ledger --timeline (codex rollout) counts a repeated token_count event once and a real next response again", () => {
  const rec = (timestamp, type, payload) => ({ timestamp, type, payload });
  const usage = (input, output) => ({ input_tokens: input, cached_input_tokens: input - 10, output_tokens: output, reasoning_output_tokens: 0, total_tokens: input + output });
  const count = (at, total, last) => rec(at, "event_msg", { type: "token_count", info: { total_token_usage: total, last_token_usage: last } });
  const { dir, file } = timelineFile([
    rec("2026-11-03T10:00:00.000Z", "session_meta", { id: "thread-1", cwd: "/somewhere" }),
    rec("2026-11-03T10:00:01.000Z", "event_msg", { type: "user_message", message: HUMAN_TEXT }),
    count("2026-11-03T10:00:05.000Z", usage(1000, 50), usage(1000, 50)),
    count("2026-11-03T10:00:06.000Z", usage(1000, 50), usage(1000, 50)),
    count("2026-11-03T10:00:07.000Z", usage(1000, 50), usage(1000, 50)),
    count("2026-11-03T10:00:09.000Z", usage(3000, 170), usage(2000, 120)),
    rec("2026-11-03T10:00:10.000Z", "event_msg", { type: "task_complete" }),
  ]);
  try {
    const result = run(["--timeline", file, "--json"]);
    assert.equal(result.status, 0, result.stderr);
    const responses = JSON.parse(result.stdout).responses;
    assert.deepEqual(responses.map((entry) => [entry.usage.inputTokens, entry.usage.outputTokens]), [[1000, 50], [2000, 120]], "the repeated event counts once, the next response counts again");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("usage-ledger --timeline (antigravity transcript) prints n/a for what the format does not carry", () => {
  const { dir, file } = timelineFile([
    { type: "turn.started", timestamp: "2026-08-19T10:00:00.000Z" },
    { type: "turn.completed", timestamp: "2026-08-19T10:00:30.000Z", usage: { input_tokens: 50, output_tokens: 6, cached_tokens: 20 } },
  ]);
  try {
    const result = run(["--timeline", file]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Run timeline \(antigravity\)/);
    assert.match(result.stdout, /\| main \| n\/a \| input 50 \| output 6 \| cache-write n\/a \| cache-read 20/);
    assert.match(result.stdout, /TOTAL: run time gross 30.0 s \| human wait n\/a \| run time net n\/a \| guard refusals n\/a \| script stops n\/a \| tool calls n\/a \| human turns n\/a/); // C75 AG: labels only
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Candidate 29 (AGY run 3, R3): the record family a real Antigravity brain transcript carries (shape measured on a run).
test("usage-ledger --timeline (antigravity brain transcript) reads human turns, per-step tokens and hook refusals", () => {
  const step = (index, at, type, extra) => ({ step_index: index, source: "MODEL", type, status: "DONE", created_at: at, ...extra });
  const { dir, file } = timelineFile([
    { step_index: 0, source: "USER_EXPLICIT", type: "USER_INPUT", status: "DONE", created_at: "2026-08-19T10:00:00Z", content: HUMAN_TEXT },
    step(1, "2026-08-19T10:00:02Z", "PLANNER_RESPONSE", { input_tokens: 120, cache_read_tokens: 30, output_tokens: 7, tool_calls: [] }),
    step(2, "2026-08-19T10:00:04Z", "GENERIC", { status: "ERROR", content: "x", error: `BLOCKED (Antigravity native child): AGY-NATIVE-BRAIN-WRITE: ${SECRET_MARKER}` }),
    step(3, "2026-08-19T10:00:05Z", "GENERIC", { content: "ok GHCR-COMMITTED" }),
    { step_index: 4, source: "SYSTEM", type: "SYSTEM_MESSAGE", status: "DONE", created_at: "2026-08-19T10:00:06Z", content: "system note" },
    step(5, "2026-08-19T10:00:10Z", "PLANNER_RESPONSE", { input_tokens: 200, cache_read_tokens: 150, output_tokens: 9, content: "done" }),
    { step_index: 6, source: "USER_EXPLICIT", type: "USER_INPUT", status: "DONE", created_at: "2026-08-19T10:00:40Z", content: "again" },
    step(7, "2026-08-19T10:00:42Z", "PLANNER_RESPONSE", { input_tokens: 210, cache_read_tokens: 200, output_tokens: 3 }),
  ]);
  try {
    const result = run(["--timeline", file]);
    assert.equal(result.status, 0, result.stderr);
    const out = result.stdout;
    assert.match(out, /Run timeline \(antigravity\)/);
    assert.match(out, new RegExp(`- turn 1 \\| 2026-08-19T10:00:00.000Z \\| ${HUMAN_TEXT.length} chars \\| duration 10.0 s \\| human wait after 30.0 s`));
    assert.match(out, /\| main \| n\/a \| input 120 \| output 7 \| cache-write n\/a \| cache-read 30/);
    assert.match(out, /- AGY-NATIVE-BRAIN-WRITE: 1/);
    assert.doesNotMatch(out, /GHCR-COMMITTED/, "a success code is not a refusal");
    // C75 AG (QG-04 restatement): every planner step of this fixture has no tool call, so it is a turn end and the 2 s after the first one are wait: human wait 32.0 s, net 10.0 s.
    assert.match(out, /TOTAL: run time gross 42.0 s \| human wait 32.0 s \| run time net 10.0 s \| guard refusals 1 \| script stops 0 \| tool calls 0 \| human turns 2/);
    assert.doesNotMatch(out, new RegExp(`${SECRET_MARKER}|system note`));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("usage-ledger --timeline is exclusive with --row and --metering and refuses unreadable or unknown input without a path", () => {
  const { dir, file } = timelineFile([{ type: "something-else", note: "x" }]);
  try {
    const row = run(["--timeline", file, "--row"]);
    assert.notEqual(row.status, 0);
    assert.match(row.stderr, /--timeline is exclusive/);
    const metering = run(["--timeline", file, "--metering", file]);
    assert.notEqual(metering.status, 0);
    assert.match(metering.stderr, /--timeline is exclusive/);
    const unknown = run(["--timeline", file]);
    assert.notEqual(unknown.status, 0);
    assert.match(unknown.stderr, /timeline-format-unknown/);
    const missing = run(["--timeline", join(dir, "absent.jsonl")]);
    assert.notEqual(missing.status, 0);
    assert.match(missing.stderr, /timeline-input-unreadable/);
    const bare = run(["--timeline"]);
    assert.notEqual(bare.status, 0);
    for (const result of [row, metering, unknown, missing]) assert.doesNotMatch(result.stderr, new RegExp(dir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// --- C31-B5 (AC-112, lane L17): `--row <label> --antigravity-transcript <file>` prints a token-only close row. ---
// The brain transcript names no model, so the dollar half is marked unavailable and never estimated; the path and the text stay out.
const agyStep = (index, at, type, extra) => ({ step_index: index, source: "MODEL", type, status: "DONE", created_at: at, ...extra });
const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// C31-B11 restates this B5 case under QG-04 (the criterion AC-112 is unchanged; the PO decision of 2026-11-19 replaced "never estimated"
// by a labelled list-price estimate). With no model argument and no project routing in the working directory (a fresh temporary
// directory), the row still sums the steps and keeps the dollar half unavailable, now saying how to name a model.
test("C31-B5 usage-ledger --row --antigravity-transcript sums the model steps' tokens into one row with the dollar half unavailable", () => {
  const { dir, file } = timelineFile([
    { step_index: 0, source: "USER_EXPLICIT", type: "USER_INPUT", status: "DONE", created_at: "2026-08-19T10:00:00Z", content: HUMAN_TEXT },
    agyStep(1, "2026-08-19T10:00:02Z", "PLANNER_RESPONSE", { input_tokens: 1200, cache_read_tokens: 30, output_tokens: 7, content: SECRET_MARKER }),
    agyStep(2, "2026-08-19T10:00:04Z", "GENERIC", { content: `tool result ${SECRET_MARKER}` }),
    agyStep(3, "2026-08-19T10:00:10Z", "PLANNER_RESPONSE", { input_tokens: 2300, cache_read_tokens: 1150, output_tokens: 9 }),
  ]);
  try {
    const result = run(["--row", "S1/B5", "--antigravity-transcript", file], { cwd: dir });
    assert.equal(result.status, 0, result.stderr);
    const out = result.stdout;
    assert.match(out, /^Session\/Block: S1\/B5$/m);
    assert.match(out, /^- antigravity-unrecorded: 3\.500 in \/ 16 out \/ n\/a cache-write \/ 1\.180 cache-read -> \$ unavailable \(model not recorded; pass --model <name>\)$/m);
    assert.match(out, /TOTAL: n\/a \(no model recorded in this transcript, no dollar estimate\)/);
    assert.doesNotMatch(out, /estimated|≈/, "no dollar figure is ever estimated for an unrecorded model");
    for (const text of [out, result.stderr]) {
      assert.doesNotMatch(text, new RegExp(`${SECRET_MARKER}|please do|${escapeRe(dir)}|session\\.jsonl`), "no transcript text and no path");
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("C31-B5 usage-ledger --row --antigravity-transcript prints the skip sentence and exits 0 when the file holds no model step", () => {
  const stepsOnly = timelineFile([
    { step_index: 0, source: "USER_EXPLICIT", type: "USER_INPUT", status: "DONE", created_at: "2026-08-19T10:00:00Z", content: HUMAN_TEXT },
    agyStep(1, "2026-08-19T10:00:04Z", "GENERIC", { content: "ok" }),
  ]);
  const claudeLayout = timelineFile(claudeTimelineRecords());
  try {
    for (const { file } of [stepsOnly, claudeLayout]) {
      const result = run(["--row", "S1/B5", "--antigravity-transcript", file]);
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /^Session\/Block: S1\/B5$/m);
      assert.match(result.stdout, /Tokens per `\/usage` \(collected, script\): no records found for the selected session\/filter\./);
      assert.doesNotMatch(result.stdout, /antigravity-unrecorded/);
    }
  } finally {
    rmSync(stepsOnly.dir, { recursive: true, force: true });
    rmSync(claudeLayout.dir, { recursive: true, force: true });
  }
});

// The same shape for a Codex rollout: the last complete cumulative `total_token_usage`, the model from `turn_context`; no Codex price exists.
const codexCounters = (input, cached, output) => ({ input_tokens: input, cached_input_tokens: cached, output_tokens: output, reasoning_output_tokens: 1, total_tokens: input + output });
const codexTokenCount = (at, total) => ({ timestamp: at, type: "event_msg", payload: { type: "token_count", info: { total_token_usage: total } } });

// C31-B11 restates this B5 case under QG-04: the model of this fixture (gpt-5.1-codex) has no entry in the list-price table, so the
// dollar half stays unavailable, now with the reason "no list price for <model>" instead of "n/a (price unknown)".
test("C31-B5 usage-ledger --row --codex-rollout prints the last complete cumulative total under the recorded model with no dollar figure", () => {
  const { dir, file } = timelineFile([
    { timestamp: "2026-11-18T10:00:00Z", type: "session_meta", payload: { id: SESSION_ID, cwd: "/work/project" } },
    { timestamp: "2026-11-18T10:00:01Z", type: "turn_context", payload: { model: "gpt-5.1-codex" } },
    { timestamp: "2026-11-18T10:00:02Z", type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: SECRET_MARKER }] } },
    codexTokenCount("2026-11-18T10:00:03Z", codexCounters(1000, 400, 50)),
    codexTokenCount("2026-11-18T10:00:09Z", codexCounters(3000, 1500, 120)),
    codexTokenCount("2026-11-18T10:00:10Z", { ...codexCounters(9000, 9000, 900), input_tokens: -1 }),
  ]);
  try {
    const result = run(["--row", "S1/B5", "--codex-rollout", file]);
    assert.equal(result.status, 0, result.stderr);
    const out = result.stdout;
    assert.match(out, /^Session\/Block: S1\/B5$/m);
    assert.match(out, /^- gpt-5\.1-codex \(model source: observed\): 3\.000 in \/ 120 out \/ n\/a cache-write \/ 1\.500 cache-read -> \$ unavailable \(no list price for gpt-5\.1-codex\)$/m);
    assert.match(out, /^TOTAL: n\/a \(no model with known price\)$/m);
    assert.match(out, /no dollar figure is computed/);
    assert.doesNotMatch(out, /estimated|≈/, "no dollar figure is ever estimated for a model without a price");
    for (const text of [out, result.stderr]) assert.doesNotMatch(text, new RegExp(`${SECRET_MARKER}|/work/project|${escapeRe(dir)}|session\\.jsonl`), "no transcript text and no path");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("C31-B5 usage-ledger --row --codex-rollout prints the skip sentence for a rollout without a complete total and refuses a mixed or unreadable call", () => {
  const noTotal = timelineFile([{ type: "session_meta", payload: { id: SESSION_ID } }, codexTokenCount("2026-11-18T10:00:03Z", { input_tokens: 1, output_tokens: 2 })]);
  try {
    const skipped = run(["--row", "S1", "--codex-rollout", noTotal.file]);
    assert.equal(skipped.status, 0, skipped.stderr);
    assert.match(skipped.stdout, /Tokens per `\/usage` \(collected, script\): no records found for the selected session\/filter\./);
    const mixed = run(["--row", "S1", "--codex-rollout", noTotal.file, "--antigravity-transcript", noTotal.file]);
    const missing = run(["--row", "S1", "--codex-rollout", join(noTotal.dir, "absent.jsonl")]);
    for (const result of [mixed, missing]) {
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /--codex-rollout/);
      assert.doesNotMatch(result.stderr, new RegExp(escapeRe(noTotal.dir)));
    }
    assert.match(missing.stderr, /codex-rollout-unreadable/);
    assert.match(missing.stderr, /usage-ledger\.mjs --row "<label>" --codex-rollout <transcript-file>/);
  } finally {
    rmSync(noTotal.dir, { recursive: true, force: true });
  }
});

test("C31-B5 usage-ledger --antigravity-transcript is an exclusive row mode and its refusals name the runnable form without a path", () => {
  const { dir, file } = timelineFile([agyStep(1, "2026-08-19T10:00:02Z", "PLANNER_RESPONSE", { input_tokens: 5, cache_read_tokens: 1, output_tokens: 2 })]);
  try {
    const missing = run(["--row", "S1", "--antigravity-transcript", join(dir, "absent.jsonl")]);
    const bare = run(["--row", "S1", "--antigravity-transcript"]);
    const withRoot = run([dir, "--row", "S1", "--antigravity-transcript", file]);
    const withTimeline = run(["--timeline", file, "--antigravity-transcript", file]);
    const withSession = run(["--row", "S1", "--antigravity-transcript", file, "--session", SESSION_ID]);
    const noRow = run(["--antigravity-transcript", file]);
    for (const result of [missing, bare, withRoot, withTimeline, withSession, noRow]) {
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /--antigravity-transcript/);
      assert.doesNotMatch(result.stderr, new RegExp(escapeRe(dir)));
    }
    assert.match(missing.stderr, /antigravity-transcript-unreadable/);
    assert.match(missing.stderr, /usage-ledger\.mjs --row "<label>" --antigravity-transcript <transcript-file>/);
    assert.match(withRoot.stderr, /exclusive/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// --- C31-B11 (AC-112, lane L17; PO decision 2026-11-19): the Antigravity and Codex token rows ESTIMATE the dollar half from the
// labelled list-price table plugins/pipeline-core/config/model-list-prices.json. The word "approx" and the asOf date are mandatory;
// the model of an Antigravity row comes from --model, else from the project's configured implement route; Codex uses the model
// observed in the rollout. Arithmetic below is worked by hand from the table (US dollars per million tokens).
const PRICE_TABLE_PATH = join(dirname(CLI_PATH), "..", "config", "model-list-prices.json");
const agyUsageSteps = (...triples) => triples.map(([input, cacheRead, output], index) => agyStep(index + 1, `2026-11-19T10:00:0${index}Z`, "PLANNER_RESPONSE", { input_tokens: input, cache_read_tokens: cacheRead, output_tokens: output }));
const codexRollout = (model, total) => [
  { timestamp: "2026-11-19T10:00:00Z", type: "session_meta", payload: { id: SESSION_ID, cwd: "/work/project" } },
  { timestamp: "2026-11-19T10:00:01Z", type: "turn_context", payload: { model } },
  codexTokenCount("2026-11-19T10:00:09Z", total),
];

test("C31-B11 the list-price table is labelled as an estimate and holds the decided entries", () => {
  const table = JSON.parse(readFileSync(PRICE_TABLE_PATH, "utf8"));
  assert.equal(table.asOf, "2026-11-21");
  assert.match(table.source, /third-party list-price trackers, 2026-11-21; not verified against the vendor page; estimate/);
  assert.match(table.note, /vendor pages win/i);
  const expected = {
    "gpt-5.3-codex": [1.75, 0.175, 14], "gpt-5.2-codex": [1.75, 0.175, 14], "gpt-5-codex": [1.25, null, 10],
    "gemini-4-carbon": [2, 0.2, 12], "gemini-4-argon": [2, 0.2, 12], "gemini-4-neon": [1.5, 0.15, 7.5], "gemini-4-hydrogen": [1.5, 0.15, 7.5],
    "gemini-3.8-flash": [1.5, 0.15, 7.5], "gemini-3.6-flash": [1.5, 0.15, 7.5], "gemini-3.1-pro": [2, 0.2, 12], "gemini-3.1-flash-lite": [0.25, 0.025, 1.5],
  };
  assert.deepEqual(Object.keys(table.models).sort(), Object.keys(expected).sort());
  for (const [name, [input, cachedInput, output]] of Object.entries(expected)) {
    assert.deepEqual({ input: table.models[name].input, cachedInput: table.models[name].cachedInput, output: table.models[name].output }, { input, cachedInput, output }, name);
    assert.match(table.models[name].note, /low confidence/i, `${name}: the entry says it is low confidence`);
  }
});

test("C31-B11 usage-ledger --row --codex-rollout estimates the dollar half of a listed model from the list price, with cached tokens inside the input", () => {
  // 4M input of which 2M cached, 1M output: 2M x 1.75 + 2M x 0.175 + 1M x 14 = 3.50 + 0.35 + 14.00 = 17.85
  const { dir, file } = timelineFile(codexRollout("gpt-5.3-codex", codexCounters(4_000_000, 2_000_000, 1_000_000)));
  try {
    const result = run(["--row", "S1/B11", "--codex-rollout", file], { cwd: dir });
    assert.equal(result.status, 0, result.stderr);
    const out = result.stdout;
    assert.match(out, /^- gpt-5\.3-codex \(model source: observed\): 4\.000\.000 in \/ 1\.000\.000 out \/ n\/a cache-write \/ 2\.000\.000 cache-read -> approx \$17,85 \(estimate from list price, 2026-11-21; cached tokens at 0\.175 USD per 1M \(listed cached-input price\)\)$/m);
    assert.match(out, /^TOTAL approx \$17,85 \(estimate from list price, 2026-11-21\)$/m);
    assert.match(out, /ESTIMATE from third-party list prices/);
    assert.doesNotMatch(out, /unavailable|price unknown/);
    for (const text of [out, result.stderr]) assert.doesNotMatch(text, new RegExp(`${escapeRe(dir)}|/work/project|session\\.jsonl`), "no path");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("C31-B11 usage-ledger --row --codex-rollout drops the effort suffix and prices cached tokens at the input price when no cached price is listed", () => {
  // gpt-5-codex-high matches gpt-5-codex (1.25 / null / 10.00). 2M input of which 1M cached, 1M output: 1M x 1.25 + 1M x 1.25 + 1M x 10 = 12.50
  const { dir, file } = timelineFile(codexRollout("gpt-5-codex-high", codexCounters(2_000_000, 1_000_000, 1_000_000)));
  try {
    const result = run(["--row", "S1/B11", "--codex-rollout", file], { cwd: dir });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^- gpt-5-codex-high \(model source: observed\): .* -> approx \$12,50 \(estimate from list price, 2026-11-21; cached tokens at the input price, 1\.25 USD per 1M \(no cached price listed, upper bound\)\)$/m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("C31-B11 usage-ledger --row --codex-rollout keeps the dollar half unavailable, with the reason, for several models in one rollout", () => {
  const records = [...codexRollout("gpt-5.3-codex", codexCounters(1000, 100, 10)), { timestamp: "2026-11-19T10:00:02Z", type: "turn_context", payload: { model: "gpt-5.2-codex" } }];
  const { dir, file } = timelineFile(records);
  try {
    const result = run(["--row", "S1/B11", "--codex-rollout", file], { cwd: dir });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /-> \$ unavailable \(several models in one rollout, no per-model split\)/);
    assert.doesNotMatch(result.stdout, /approx/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("C31-B11 usage-ledger --row --antigravity-transcript --model prices the step sums with the listed model, tier suffix dropped, source 'argument'", () => {
  // 2M input, 1M cache-read, 1M output at gemini-3.8-flash 1.50 / 0.15 / 7.50: 3.00 + 0.15 + 7.50 = 10.65
  const { dir, file } = timelineFile(agyUsageSteps([1_500_000, 600_000, 400_000], [500_000, 400_000, 600_000]));
  try {
    const result = run(["--row", "S1/B11", "--antigravity-transcript", file, "--model", "gemini-3.8-flash-medium"], { cwd: dir });
    assert.equal(result.status, 0, result.stderr);
    const out = result.stdout;
    assert.match(out, /^- gemini-3\.8-flash-medium \(model source: argument\): 2\.000\.000 in \/ 1\.000\.000 out \/ n\/a cache-write \/ 1\.000\.000 cache-read -> approx \$10,65 \(estimate from list price, 2026-11-21; cached tokens at 0\.15 USD per 1M \(listed cached-input price\), counted in addition to input\)$/m);
    assert.match(out, /^TOTAL approx \$10,65 \(estimate from list price, 2026-11-21\)$/m);
    assert.match(out, /ESTIMATE from third-party list prices/);
    assert.doesNotMatch(out, /unavailable/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("C31-B11 usage-ledger --row --antigravity-transcript picks the LONGEST listed name that prefixes the model (flash-lite is not the pro price)", () => {
  // gemini-3.1-flash-lite-low -> 0.25 / 0.025 / 1.50: 1M x 0.25 + 4M x 0.025 + 1M x 1.50 = 0.25 + 0.10 + 1.50 = 1.85
  const { dir, file } = timelineFile(agyUsageSteps([1_000_000, 4_000_000, 1_000_000]));
  try {
    const result = run(["--row", "S1/B11", "--antigravity-transcript", file, "--model", "gemini-3.1-flash-lite-low"], { cwd: dir });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /-> approx \$1,85 \(estimate from list price, 2026-11-21; cached tokens at 0\.025 USD per 1M/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("C31-B11 usage-ledger --row --antigravity-transcript keeps the dollar half unavailable, with the reason, for a model without a list price", () => {
  const { dir, file } = timelineFile(agyUsageSteps([1000, 100, 10]));
  try {
    for (const model of ["gemini-9-ultra", "gemini-3.8-flashy", "flash"]) {
      const result = run(["--row", "S1/B11", "--antigravity-transcript", file, "--model", model], { cwd: dir });
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, new RegExp(`^- ${model} \\(model source: argument\\): 1\\.000 in / 10 out / n/a cache-write / 100 cache-read -> \\$ unavailable \\(no list price for ${model}\\)$`, "m"));
      assert.match(result.stdout, /^TOTAL: n\/a \(no model with known price\)$/m);
      assert.doesNotMatch(result.stdout, /approx/);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("C31-B11 usage-ledger --row --antigravity-transcript names the configured implement route as the model source when no --model is passed", (t) => {
  const root = join(dirname(CLI_PATH), "..", "..", "..");
  const routing = readProjectRouting(root);
  if (routing.source !== "project") return t.skip("this checkout has no valid pipeline.user.yaml, so there is no configured route to read");
  const model = routing.routing.duties.implement.antigravity.selector.value;
  const { dir, file } = timelineFile(agyUsageSteps([1_000_000, 0, 1_000_000]));
  try {
    const result = run(["--row", "S1/B11", "--antigravity-transcript", file], { cwd: root });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, new RegExp(`^- ${escapeRe(model)} \\(model source: configured route\\): `, "m"));
    assert.match(result.stdout, /-> (approx \$[0-9.,]+ \(estimate from list price, 2026-11-21;|\$ unavailable \(no list price for )/);
    const overridden = run(["--row", "S1/B11", "--antigravity-transcript", file, "--model", "gemini-3.1-pro"], { cwd: root });
    assert.match(overridden.stdout, /^- gemini-3\.1-pro \(model source: argument\): .* -> approx \$14,00 \(estimate/m, "the argument wins over the configured route: 1M x 2.00 + 0 + 1M x 12.00 = 14.00");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("C31-B11 usage-ledger --model is refused for a Codex row and for a malformed value, naming the runnable form", () => {
  const { dir, file } = timelineFile(agyUsageSteps([10, 1, 2]));
  try {
    const withCodex = run(["--row", "S1", "--codex-rollout", file, "--model", "gemini-3.8-flash"], { cwd: dir });
    const noValue = run(["--row", "S1", "--antigravity-transcript", file, "--model"], { cwd: dir });
    const badValue = run(["--row", "S1", "--antigravity-transcript", file, "--model", "bad name!"], { cwd: dir });
    const twice = run(["--row", "S1", "--antigravity-transcript", file, "--model", "a", "--model", "b"], { cwd: dir });
    for (const result of [withCodex, noValue, badValue, twice]) {
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /--model/);
      assert.match(result.stderr, /Runnable form: node plugins\/pipeline-core\/scripts\/usage-ledger\.mjs --row "<label>"/);
      assert.doesNotMatch(result.stderr, new RegExp(escapeRe(dir)));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// C75-C (R-2, AC-264): the Antigravity brain transcript carries `model` on every PLANNER_RESPONSE step (the field the step reader of usage-ledger-core
// already reads for the timeline). The row reads it as the OBSERVED model; a declared model (--model, else the configured route) that differs is a
// visible warning, never a refusal.
const agyModelSteps = (model, ...triples) => agyUsageSteps(...triples).map((step) => ({ ...step, model }));
test("C75-C usage-ledger --row --antigravity-transcript takes the model from the steps (source observed), warns on drift from --model, never blocks", () => {
  const { dir, file } = timelineFile(agyModelSteps("gemini-3.8-flash-medium", [1_500_000, 600_000, 400_000], [500_000, 400_000, 600_000]));
  try {
    const observed = run(["--row", "S1/C75", "--antigravity-transcript", file], { cwd: dir });
    assert.equal(observed.status, 0, observed.stderr);
    assert.match(observed.stdout, /^- gemini-3\.8-flash-medium \(model source: observed in the transcript\): 2\.000\.000 in \/ 1\.000\.000 out \/ n\/a cache-write \/ 1\.000\.000 cache-read -> approx \$10,65 /m);
    assert.doesNotMatch(observed.stdout, /records no model|antigravity-unrecorded|pass --model|MODEL-DRIFT/);
    const same = run(["--row", "S1/C75", "--antigravity-transcript", file, "--model", "gemini-3.8-flash-high"], { cwd: dir });
    assert.equal(same.status, 0, same.stderr);
    assert.doesNotMatch(same.stdout, /MODEL-DRIFT/, "the same family under another effort suffix is no drift");
    const drift = run(["--row", "S1/C75", "--antigravity-transcript", file, "--model", "gemini-3.1-pro"], { cwd: dir });
    assert.equal(drift.status, 0, "a drift never blocks");
    assert.match(drift.stdout, /^Warning MODEL-DRIFT: declared gemini-3\.1-pro \(model source: argument\), observed gemini-3\.8-flash-medium in the transcript; the observed model is the one priced; a warning, never a block\.$/m);
    assert.match(drift.stdout, /^- gemini-3\.8-flash-medium \(model source: observed in the transcript\): /m);
    assert.doesNotMatch(drift.stdout, new RegExp(escapeRe(dir)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("C75-C usage-ledger --row --antigravity-transcript with several observed models names them, prices none and warns against the declared model", () => {
  const steps = [...agyModelSteps("gemini-3.8-flash-medium", [1000, 100, 10]), ...agyModelSteps("gemini-4-argon-medium", [2000, 200, 20]).map((step, index) => ({ ...step, step_index: 2 + index, created_at: "2026-11-19T10:01:00Z" }))];
  const { dir, file } = timelineFile(steps);
  try {
    const result = run(["--row", "S1/C75", "--antigravity-transcript", file, "--model", "gemini-3.8-flash-medium"], { cwd: dir });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^- gemini-3\.8-flash-medium, gemini-4-argon-medium \(model source: observed in the transcript\): 3\.000 in \/ 30 out \/ n\/a cache-write \/ 300 cache-read -> \$ unavailable \(several models in one transcript, no per-model split\)$/m);
    assert.match(result.stdout, /^Warning MODEL-DRIFT: declared gemini-3\.8-flash-medium \(model source: argument\), observed gemini-3\.8-flash-medium, gemini-4-argon-medium in the transcript; /m);
    assert.match(result.stdout, /^TOTAL: n\/a \(no model with known price\)$/m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("C31-B11 the default Claude --row output stays byte-identical", () => {
  const root = buildFixture();
  try {
    const result = run([root, "--session", SESSION_ID, "--row", "Test Row"]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, [
      "Session/Block: Test Row",
      "Tokens per `/usage` (collected, script):",
      "- claude-sonnet-5: 40 in / 16 out / 0 cache-write / 0 cache-read -> $0,00 (estimated)",
      "TOTAL ≈ $0,00 (estimated)",
      "",
      "Notes: $ values estimated, price table asOf 2026-07-02 (model-prices.json); cache TTL per model taken from the transcript (ephemeral_5m/1h) where present, otherwise 5m rate assumed (declared assumption).",
      "",
      "Turns / tool calls per `/usage` (collected, script):",
      "- claude-sonnet-5 / main: 3 turn(s) / 3 tool call(s)",
      "- claude-sonnet-5 / subagent:agent-abc123: 1 turn(s) / 1 tool call(s)",
      "TOTAL: 4 turn(s) / 4 tool call(s)",
      "",
    ].join("\n"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// --- C31-B9 (AC-112, M0 of the main-context recon): `--timeline` also prints the bytes of every tool result, grouped by the script
// the call ran (else the tool name) and by refusal code. Derived at read time; the unit is UTF-8 bytes of the result TEXT (not tokens,
// not the JSONL record). The existing lines stay as they are; the table follows the TOTAL line. Fixtures give every result a known size.
const sizedText = (prefix, bytes) => {
  const pad = bytes - Buffer.byteLength(prefix, "utf8");
  assert.ok(pad >= 0, "the fixture prefix is longer than its size");
  return prefix + "y".repeat(pad);
};
const SCRIPT_ALPHA = (extra = "") => `node "/some/where/plugins/pipeline-core/scripts/alpha-tool.mjs" --arg ${SECRET_MARKER}${extra}`;
const SCRIPT_BETA = "node plugins/pipeline-core/scripts/beta-tool.mjs --json";
const READ_TEXT = `\u00e9${"y".repeat(48)}`; // 49 characters, 50 UTF-8 bytes: tells characters from bytes
const CLAUDE_REFUSAL = sizedText("PreToolUse:Bash hook error: BLOCKED (guard-lifecycle-ready, plugin pipeline-core): GUARD-READ-COMMAND-UNSUPPORTED: ", 200);
const CODEX_REFUSAL = sizedText("Script error:\nCommand blocked by PreToolUse hook: BLOCKED (guard-lifecycle-ready, plugin pipeline-core): GUARD-GRAMMAR-REDIRECT-REFUSED: ", 200);
const AGY_REFUSAL = sizedText("BLOCKED (Antigravity native child): AGY-NATIVE-BRAIN-WRITE: ", 200);
const toolUse = (id, name, input) => ({ type: "tool_use", id, name, input });
const toolResult = (id, content, extra = {}) => ({ type: "tool_result", tool_use_id: id, content, ...extra });

function claudeToolResultRecords() {
  return [
    claudeUser("2026-08-19T10:00:00.000Z", "go"),
    claudeAssistant("2026-08-19T10:00:10.000Z", "msg_1", { input_tokens: 1, output_tokens: 1 }, [toolUse("toolu_a", "Bash", { command: SCRIPT_ALPHA() }), toolUse("toolu_b", "Bash", { command: SCRIPT_BETA })]),
    claudeUser("2026-08-19T10:00:11.000Z", [toolResult("toolu_a", sizedText(`alpha ${SECRET_MARKER} `, 500))]),
    claudeUser("2026-08-19T10:00:12.000Z", [toolResult("toolu_b", sizedText("beta ", 250))]),
    claudeAssistant("2026-08-19T10:00:20.000Z", "msg_2", { input_tokens: 1, output_tokens: 1 }, [toolUse("toolu_c", "Read", { file_path: `/some/where/${SECRET_MARKER}.txt` }), toolUse("toolu_d", "Bash", { command: "rg -n x y" })]),
    claudeUser("2026-08-19T10:00:21.000Z", [toolResult("toolu_c", READ_TEXT)]),
    claudeUser("2026-08-19T10:00:22.000Z", [toolResult("toolu_d", CLAUDE_REFUSAL, { is_error: true })]),
  ];
}

function assertToolResultTable(out, { refusalCode, refusalGroup, refusalBytes }) {
  const lines = out.split("\n");
  assert.ok(lines.indexOf("Tool results (UTF-8 bytes of the result text):") > lines.findIndex((line) => line.startsWith("TOTAL:")), "the table follows the existing TOTAL line");
  assert.ok(lines.includes("- script:alpha-tool | count 1 | bytes 500 | largest 500 | share 50.0 %"), out);
  assert.ok(lines.includes("- script:beta-tool | count 1 | bytes 250 | largest 250 | share 25.0 %"), out);
  assert.ok(lines.includes("- tool:Read | count 1 | bytes 50 | largest 50 | share 5.0 %") || lines.includes("- tool:read_file | count 1 | bytes 50 | largest 50 | share 5.0 %"), out);
  assert.ok(lines.includes(`- ${refusalGroup} | count 1 | bytes ${refusalBytes} | largest ${refusalBytes} | share 20.0 %`), out);
  assert.ok(lines.includes("By refusal code (a refused result is also counted above):"), out);
  assert.ok(lines.includes(`- ${refusalCode} | count 1 | bytes ${refusalBytes} | largest ${refusalBytes} | share 20.0 %`), out);
  assert.ok(lines.includes(`- ${refusalCode}: 1`), "the code row matches the existing Refusals section");
  assert.doesNotMatch(out, new RegExp(SECRET_MARKER), "no transcript content");
  assert.doesNotMatch(out, /\/some\/where|"\/some|usage-ledger-timeline-/u, "no path");
}

test("C31-B9 usage-ledger --timeline (claude) lists the bytes of every tool result by script, by tool and by refusal code", () => {
  const { dir, file } = timelineFile(claudeToolResultRecords());
  try {
    const result = run(["--timeline", file]);
    assert.equal(result.status, 0, result.stderr);
    assertToolResultTable(result.stdout, { refusalCode: "GUARD-READ-COMMAND-UNSUPPORTED", refusalGroup: "tool:Bash", refusalBytes: 200 });
    assert.doesNotMatch(result.stdout + result.stderr, new RegExp(escapeRe(dir)), "no absolute path");
    const json = run(["--timeline", file, "--json"]);
    const data = JSON.parse(json.stdout);
    assert.deepEqual(data.toolResults, {
      count: 4, bytes: 1000,
      groups: [
        { name: "script:alpha-tool", count: 1, bytes: 500, largest: 500 },
        { name: "script:beta-tool", count: 1, bytes: 250, largest: 250 },
        { name: "tool:Bash", count: 1, bytes: 200, largest: 200 },
        { name: "tool:Read", count: 1, bytes: 50, largest: 50 },
      ],
      refusalCodes: [{ name: "GUARD-READ-COMMAND-UNSUPPORTED", count: 1, bytes: 200, largest: 200 }],
    });
    assert.deepEqual(data.refusals, { "GUARD-READ-COMMAND-UNSUPPORTED": 1 }, "the existing refusal figure is untouched");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("C31-B9 usage-ledger --timeline (claude) prints no table for a transcript without tool results", () => {
  const { dir, file } = timelineFile([
    claudeUser("2026-08-19T10:00:00.000Z", HUMAN_TEXT),
    claudeAssistant("2026-08-19T10:00:10.000Z", "msg_1", { input_tokens: 1, output_tokens: 1 }),
  ]);
  try {
    const result = run(["--timeline", file]);
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.stdout, /Tool results/u);
    assert.doesNotMatch(result.stdout, /share \d/u);
    assert.deepEqual(JSON.parse(run(["--timeline", file, "--json"]).stdout).toolResults, { count: 0, bytes: 0, groups: [], refusalCodes: [] });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("C31-B9 usage-ledger --timeline (claude) attributes streamed, array, orphan, Windows-path and sidechain results without printing a path or a name outside the closed set", () => {
  const sub = (content) => ({ ...content, isSidechain: true });
  const { dir, file } = timelineFile([
    // the same assistant message streamed twice repeats its tool_use blocks: one call, one group
    claudeAssistant("2026-08-19T10:00:10.000Z", "msg_1", { input_tokens: 1, output_tokens: 1 }, [toolUse("toolu_w", "Bash", { command: String.raw`node C:\Users\x\proj\plugins\pipeline-core\scripts\win-tool.mjs` })]),
    claudeAssistant("2026-08-19T10:00:11.000Z", "msg_1", { input_tokens: 1, output_tokens: 1 }, [toolUse("toolu_w", "Bash", { command: String.raw`node C:\Users\x\proj\plugins\pipeline-core\scripts\win-tool.mjs` }), toolUse("toolu_n", "Bash", { command: `echo ${SECRET_MARKER}` }), toolUse("toolu_x", "bad name with spaces", {})]),
    // a result whose content is a list of text blocks sums the blocks (no separator bytes), a sidechain result still counts
    sub(claudeUser("2026-08-19T10:00:12.000Z", [toolResult("toolu_w", [{ type: "text", text: "aaaa" }, { type: "text", text: "bbbbbb" }])])),
    claudeUser("2026-08-19T10:00:13.000Z", [toolResult("toolu_n", "12345", { is_error: true })]),
    claudeUser("2026-08-19T10:00:14.000Z", [toolResult("toolu_x", "123")]),
    claudeUser("2026-08-19T10:00:15.000Z", [toolResult("toolu_orphan", "1234567")]),
  ]);
  try {
    const result = run(["--timeline", file]);
    assert.equal(result.status, 0, result.stderr);
    const lines = result.stdout.split("\n");
    assert.ok(lines.includes("- script:win-tool | count 1 | bytes 10 | largest 10 | share 40.0 %"), result.stdout);
    assert.ok(lines.includes("- tool:Bash | count 1 | bytes 5 | largest 5 | share 20.0 %"), result.stdout);
    assert.ok(lines.includes("- tool:other | count 1 | bytes 3 | largest 3 | share 12.0 %"), result.stdout);
    assert.ok(lines.includes("- tool:unknown | count 1 | bytes 7 | largest 7 | share 28.0 %"), result.stdout);
    assert.doesNotMatch(result.stdout, new RegExp(`${SECRET_MARKER}|bad name|Users`), "no content, no path, no free tool name");
    assert.doesNotMatch(result.stdout, /By refusal code/u, "a result that names no code adds no code row");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("C31-B9 usage-ledger --timeline (codex rollout) lists the bytes of every tool output by script, by tool and by refusal code", () => {
  const rec = (timestamp, type, payload) => ({ timestamp, type, payload });
  const { dir, file } = timelineFile([
    rec("2026-08-19T10:00:00.000Z", "session_meta", { id: "thread-1", cwd: "/some/where" }),
    rec("2026-08-19T10:00:01.000Z", "event_msg", { type: "user_message", message: "go" }),
    rec("2026-08-19T10:00:02.000Z", "response_item", { type: "function_call", name: "shell", call_id: "c1", arguments: JSON.stringify({ command: ["bash", "-lc", SCRIPT_ALPHA()] }) }),
    rec("2026-08-19T10:00:03.000Z", "response_item", { type: "function_call_output", call_id: "c1", output: sizedText(`alpha ${SECRET_MARKER} `, 500) }),
    rec("2026-08-19T10:00:04.000Z", "response_item", { type: "custom_tool_call", name: "exec", call_id: "c2", input: SCRIPT_BETA }),
    rec("2026-08-19T10:00:05.000Z", "response_item", { type: "custom_tool_call_output", call_id: "c2", output: sizedText("beta ", 250) }),
    rec("2026-08-19T10:00:06.000Z", "response_item", { type: "function_call", name: "read_file", call_id: "c3", arguments: JSON.stringify({ path: `/some/where/${SECRET_MARKER}` }) }),
    rec("2026-08-19T10:00:07.000Z", "response_item", { type: "function_call_output", call_id: "c3", output: READ_TEXT }),
    rec("2026-08-19T10:00:08.000Z", "response_item", { type: "function_call", name: "shell", call_id: "c4", arguments: JSON.stringify({ cmd: "rg -n x y" }) }),
    rec("2026-08-19T10:00:09.000Z", "response_item", { type: "function_call_output", call_id: "c4", output: CODEX_REFUSAL }),
  ]);
  try {
    const result = run(["--timeline", file]);
    assert.equal(result.status, 0, result.stderr);
    assertToolResultTable(result.stdout, { refusalCode: "GUARD-GRAMMAR-REDIRECT-REFUSED", refusalGroup: "tool:shell", refusalBytes: 200 });
    assert.doesNotMatch(result.stdout + result.stderr, new RegExp(escapeRe(dir)), "no absolute path");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("C31-B9 usage-ledger --timeline (antigravity brain transcript) lists result bytes and codes and says it cannot name the script", () => {
  const { dir, file } = timelineFile([
    { step_index: 0, source: "USER_EXPLICIT", type: "USER_INPUT", status: "DONE", created_at: "2026-08-19T10:00:00Z", content: "go" },
    agyStep(1, "2026-08-19T10:00:02Z", "PLANNER_RESPONSE", { input_tokens: 5, cache_read_tokens: 1, output_tokens: 2, tool_calls: [] }),
    agyStep(2, "2026-08-19T10:00:03Z", "GENERIC", { content: sizedText(`alpha ${SECRET_MARKER} `, 500) }),
    agyStep(3, "2026-08-19T10:00:04Z", "GENERIC", { content: sizedText("beta ", 250) }),
    agyStep(4, "2026-08-19T10:00:05Z", "GENERIC", { content: READ_TEXT }),
    agyStep(5, "2026-08-19T10:00:06Z", "GENERIC", { status: "ERROR", content: "", error: AGY_REFUSAL }),
    agyStep(6, "2026-08-19T10:00:07Z", "GENERIC", {}),
  ]);
  try {
    const result = run(["--timeline", file]);
    assert.equal(result.status, 0, result.stderr);
    const lines = result.stdout.split("\n");
    assert.ok(lines.indexOf("Tool results (UTF-8 bytes of the result text):") > lines.findIndex((line) => line.startsWith("TOTAL:")));
    assert.ok(lines.includes("- tool:not-recorded | count 4 | bytes 1000 | largest 500 | share 100.0 %"), result.stdout);
    assert.ok(lines.includes("- AGY-NATIVE-BRAIN-WRITE | count 1 | bytes 200 | largest 200 | share 20.0 %"), result.stdout);
    assert.ok(lines.includes("- AGY-NATIVE-BRAIN-WRITE: 1"));
    assert.ok(lines.includes("Note: this transcript layout does not record which tool produced a result, so results are not grouped by script."), result.stdout);
    assert.doesNotMatch(result.stdout, new RegExp(SECRET_MARKER));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("C31-B9 usage-ledger --timeline prints the unavailable line, not zeros, for the older Antigravity form and no table for a brain transcript without results", () => {
  const old = timelineFile([
    { type: "turn.started", timestamp: "2026-08-19T10:00:00.000Z" },
    { type: "turn.completed", timestamp: "2026-08-19T10:00:30.000Z", usage: { input_tokens: 50, output_tokens: 6, cached_tokens: 20 } },
  ]);
  const none = timelineFile([agyStep(1, "2026-08-19T10:00:02Z", "PLANNER_RESPONSE", { input_tokens: 5, cache_read_tokens: 1, output_tokens: 2 })]);
  try {
    const oldOut = run(["--timeline", old.file]);
    assert.equal(oldOut.status, 0, oldOut.stderr);
    assert.ok(oldOut.stdout.split("\n").includes("Tool results: n/a (this format records no tool result)"), oldOut.stdout);
    assert.doesNotMatch(oldOut.stdout, /share \d/u);
    assert.equal(JSON.parse(run(["--timeline", old.file, "--json"]).stdout).toolResults, null);
    const noneOut = run(["--timeline", none.file]);
    assert.equal(noneOut.status, 0, noneOut.stderr);
    assert.doesNotMatch(noneOut.stdout, /Tool results/u);
  } finally {
    rmSync(old.dir, { recursive: true, force: true });
    rmSync(none.dir, { recursive: true, force: true });
  }
});

// --- C66 WP-1 (S9, AC-175): signature waits by interval, an agent-side stall class, idle time outside net. Synthetic fixtures only. ---
const PW_CMD = "node plugins/pipeline-core/scripts/proof-wait.mjs --proof scratch/p.json";
const claudeCall = (timestamp, id, block) => ({ type: "assistant", sessionId: SESSION_ID, timestamp, message: { id, model: "claude-sonnet-5", usage: { input_tokens: 1, output_tokens: 1 }, content: [block] } });
const timelineJson = (file) => {
  const result = run(["--timeline", file, "--json"]);
  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(result.stdout);
  // C75 AG (QG-04 restatement): the closed shape stays closed; the unlabelled `refusals` sum is replaced by the two labelled counts and the rule's tool-call count.
  assert.deepEqual(Object.keys(data.totals), ["grossMs", "humanWaitMs", "signatureWaitMs", "netMs", "guardRefusals", "scriptStops", "toolCalls", "humanTurns"], "totals keeps its closed shape; the new classes are added fields");
  assert.deepEqual(Object.keys(data.waitClasses), ["unattendedMs", "outsideTurnsMs", "netRunMs", "idleMs"]);
  return { ...data, totals: { ...data.totals, ...data.waitClasses } }; // one flat view of the figures asserted below
};

test("C66-WP1 (claude) a background proof-wait counts its full interval to the completion notice as signature wait", () => {
  const { dir, file } = timelineFile([
    claudeUser("2026-08-19T10:00:00.000Z", "push please"),
    claudeCall("2026-08-19T10:00:10.000Z", "msg_1", toolUse("toolu_pw", "Bash", { command: PW_CMD, run_in_background: true })),
    claudeUser("2026-08-19T10:00:11.000Z", [toolResult("toolu_pw", "Command running in background with ID: bg1")]),
    claudeAssistant("2026-08-19T10:00:12.000Z", "msg_2", { input_tokens: 1, output_tokens: 1 }),
    claudeUser("2026-08-19T10:10:12.000Z", "<task-notification><tool-use-id>toolu_pw</tool-use-id>completed</task-notification>", { origin: { kind: "task-notification" }, promptSource: "system" }),
    claudeAssistant("2026-08-19T10:10:20.000Z", "msg_3", { input_tokens: 1, output_tokens: 1 }),
    claudeUser("2026-08-19T10:11:20.000Z", "thanks"),
    claudeAssistant("2026-08-19T10:11:30.000Z", "msg_4", { input_tokens: 1, output_tokens: 1 }),
  ]);
  try {
    const data = timelineJson(file);
    assert.equal(data.totals.signatureWaitMs, 602000);
    // C75 AG (QG-04 restatement): humanWaitMs and netMs are the counting rule's. The call of a proof-wait blocks the main thread until its next real tool call or the human's message, so the whole span from the call to
    // "thanks" is wait on the human (670 s: the 602 s interval, the 8 s to the answer and the 60 s to the next message); only the 10 s before the call and the 10 s after "thanks" are net. The per-turn view (netRunMs) is unchanged.
    assert.equal(data.totals.humanWaitMs, 670000);
    assert.equal(data.totals.netRunMs, 28000);
    assert.equal(data.totals.netMs, 20000, "10 s before the call and 10 s after the human's message");
    assert.equal(data.totals.unattendedMs, 0, "a proof-wait is signature wait, never an agent-side stall");
    assert.match(run(["--timeline", file]).stdout, /signature wait 602\.0 s/u);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// C68 D6 (R9/A8): a refused proof-wait waited on nobody; an Antigravity background proof-wait is paired with its completion message; the step
// transcript names the model of each PLANNER_RESPONSE.
test("C68 D6 (claude) a refused background proof-wait opens no signature-wait window, so a later proof-wait is not measured from it", () => {
  const refusal = "BLOCKED (guard-lifecycle-ready, plugin pipeline-core): GUARD-FIXTURE-REFUSED: the command is outside the closed grammar";
  const { dir, file } = timelineFile([
    claudeUser("2026-08-19T10:00:00.000Z", "push please"),
    claudeCall("2026-08-19T10:00:10.000Z", "msg_1", toolUse("toolu_refused", "Bash", { command: PW_CMD, run_in_background: true })),
    claudeUser("2026-08-19T10:00:11.000Z", [toolResult("toolu_refused", refusal, { is_error: true })]),
    claudeAssistant("2026-08-19T10:00:12.000Z", "msg_2", { input_tokens: 1, output_tokens: 1 }),
    claudeCall("2026-08-19T10:25:00.000Z", "msg_3", toolUse("toolu_real", "Bash", { command: PW_CMD })),
    claudeUser("2026-08-19T10:25:30.000Z", [toolResult("toolu_real", "proof present")]),
    claudeAssistant("2026-08-19T10:26:00.000Z", "msg_4", { input_tokens: 1, output_tokens: 1 }),
  ]);
  try {
    const data = timelineJson(file);
    assert.equal(data.totals.signatureWaitMs, 30000, "only the real wait, not the 25 minutes after the refused call");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// A wait that ran out its time exits non-zero (proof-wait.mjs exits 2), so its result is an error result: the human was waited on, it still counts.
test("C68 D6 (claude and antigravity) a proof-wait that timed out (an error result without a refusal) still counts as signature wait", () => {
  const timedOut = JSON.stringify({ schema: "pipeline.signed-proof-wait.v1", status: "timeout", proofPath: "scratch/p.json", waitedSeconds: 120, waitClass: "po-wait" });
  const claude = timelineFile([
    claudeUser("2026-08-19T10:00:00.000Z", "push please"),
    claudeCall("2026-08-19T10:00:10.000Z", "msg_1", toolUse("toolu_t", "Bash", { command: PW_CMD })),
    claudeUser("2026-08-19T10:02:10.000Z", [toolResult("toolu_t", timedOut, { is_error: true })]),
    claudeAssistant("2026-08-19T10:02:20.000Z", "msg_2", { input_tokens: 1, output_tokens: 1 }),
  ]);
  const agy = timelineFile([
    agyStep(1, "2026-08-19T10:00:00Z", "USER_INPUT", { source: "USER_EXPLICIT", content: "push please" }),
    agyStep(2, "2026-08-19T10:00:10Z", "PLANNER_RESPONSE", { input_tokens: 5, cache_read_tokens: 1, output_tokens: 2, tool_calls: [{ name: "run_command", args: { CommandLine: PW_CMD } }] }),
    agyStep(3, "2026-08-19T10:02:10Z", "GENERIC", { status: "ERROR", content: timedOut }),
    agyStep(4, "2026-08-19T10:02:20Z", "PLANNER_RESPONSE", { input_tokens: 5, cache_read_tokens: 1, output_tokens: 2 }),
  ]);
  try {
    assert.equal(timelineJson(claude.file).totals.signatureWaitMs, 120000);
    assert.equal(timelineJson(agy.file).totals.signatureWaitMs, 120000);
  } finally {
    rmSync(claude.dir, { recursive: true, force: true });
    rmSync(agy.dir, { recursive: true, force: true });
  }
});

const agyWaitSteps = (extra = {}) => [
  agyStep(1, "2026-08-19T10:00:00Z", "USER_INPUT", { source: "USER_EXPLICIT", content: "push please" }),
  agyStep(2, "2026-08-19T10:00:10Z", "PLANNER_RESPONSE", { model: "fixture-model-a", input_tokens: 5, cache_read_tokens: 1, output_tokens: 2, tool_calls: [{ name: "run_command", args: { CommandLine: PW_CMD } }] }),
  agyStep(3, "2026-08-19T10:00:11Z", "GENERIC", { content: "Command is running in a background task with task id: bg9" }),
  agyStep(4, "2026-08-19T10:00:12Z", "PLANNER_RESPONSE", { model: "fixture-model-b", input_tokens: 5, cache_read_tokens: 1, output_tokens: 2 }),
  { step_index: 5, source: "SYSTEM", type: "SYSTEM_MESSAGE", status: "DONE", created_at: "2026-08-19T10:10:12Z", content: 'Task id "bg9" finished' },
  agyStep(6, "2026-08-19T10:10:20Z", "PLANNER_RESPONSE", { input_tokens: 5, cache_read_tokens: 1, output_tokens: 2 }),
  agyStep(7, "2026-08-19T10:11:20Z", "USER_INPUT", { source: "USER_EXPLICIT", content: "thanks" }),
  agyStep(8, "2026-08-19T10:11:30Z", "PLANNER_RESPONSE", { input_tokens: 5, cache_read_tokens: 1, output_tokens: 2 }),
  ...(Array.isArray(extra) ? extra : []),
];

test("C68 D6 (antigravity) a background proof-wait is paired with its completion message: signature wait is no longer 0, and the model of each step is named", () => {
  const { dir, file } = timelineFile(agyWaitSteps());
  try {
    const data = timelineJson(file);
    assert.equal(data.totals.signatureWaitMs, 602000, "from the proof-wait call to the Task id finished message");
    assert.deepEqual(data.responses.slice(0, 2).map((response) => response.model), ["fixture-model-a", "fixture-model-b"]);
    assert.equal(data.responses[2].model, null, "a step without a model stays n/a");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("C68 D6 (antigravity) a refused proof-wait and a background wait that never finishes open no signature-wait window", () => {
  const refusal = "BLOCKED (guard-lifecycle-ready, plugin pipeline-core): GUARD-FIXTURE-REFUSED: the command is outside the closed grammar";
  const refused = timelineFile([
    agyStep(1, "2026-08-19T10:00:00Z", "USER_INPUT", { source: "USER_EXPLICIT", content: "go" }),
    agyStep(2, "2026-08-19T10:00:10Z", "PLANNER_RESPONSE", { input_tokens: 5, cache_read_tokens: 1, output_tokens: 2, tool_calls: [{ name: "run_command", args: { CommandLine: PW_CMD } }] }),
    agyStep(3, "2026-08-19T10:00:11Z", "GENERIC", { status: "ERROR", content: "", error: refusal }),
    { step_index: 4, source: "SYSTEM", type: "SYSTEM_MESSAGE", status: "DONE", created_at: "2026-08-19T10:25:00Z", content: 'Task id "bg9" finished' },
    agyStep(5, "2026-08-19T10:26:00Z", "PLANNER_RESPONSE", { input_tokens: 5, cache_read_tokens: 1, output_tokens: 2 }),
  ]);
  try {
    assert.equal(timelineJson(refused.file).totals.signatureWaitMs, 0);
  } finally {
    rmSync(refused.dir, { recursive: true, force: true });
  }
});

test("C72 W2-CL C51 (codex) a background proof-wait (a session id) counts its interval to the poll that reports the exit, once", () => {
  const rec = (timestamp, type, payload) => ({ timestamp, type, payload });
  const call = (at, id, name, args) => rec(at, "response_item", { type: "function_call", name, call_id: id, arguments: JSON.stringify(args) });
  const out = (at, id, output) => rec(at, "response_item", { type: "function_call_output", call_id: id, output });
  const payload = JSON.stringify({ schema: "pipeline.signed-proof-wait.v1", status: "proof-present", proofPath: "scratch/p.json", waitedSeconds: 600, waitClass: "po-wait" });
  const { dir, file } = timelineFile([
    rec("2026-08-19T10:00:00.000Z", "event_msg", { type: "user_message", message: "go" }),
    call("2026-08-19T10:00:10.000Z", "c1", "exec_command", { cmd: PW_CMD, yield_time_ms: 1000 }),
    out("2026-08-19T10:00:11.000Z", "c1", "Chunk ID: a1\nWall time: 1.0 seconds\nProcess running with session ID 777\nOriginal token count: 0\nOutput:\n"),
    rec("2026-08-19T10:00:12.000Z", "response_item", { type: "message", role: "assistant", content: [] }),
    call("2026-08-19T10:10:12.000Z", "c2", "write_stdin", { session_id: 777, chars: "" }),
    out("2026-08-19T10:10:12.500Z", "c2", `Chunk ID: a2\nWall time: 0.5 seconds\nProcess exited with code 0\nOutput:\n${payload}\n`),
    rec("2026-08-19T10:10:20.000Z", "response_item", { type: "message", role: "assistant", content: [] }),
    rec("2026-08-19T10:11:20.000Z", "event_msg", { type: "user_message", message: "thanks" }),
    rec("2026-08-19T10:11:30.000Z", "response_item", { type: "message", role: "assistant", content: [] }),
  ]);
  try {
    const data = timelineJson(file);
    assert.equal(data.totals.signatureWaitMs, 602500, "from the start call to the poll result that reports the exit, not 1 s and not twice");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("C66-WP1 (codex) a polled proof-wait with only the last payload counts from the first call to the last result", () => {
  const rec = (timestamp, type, payload) => ({ timestamp, type, payload });
  const call = (at, id) => rec(at, "response_item", { type: "function_call", name: "shell", call_id: id, arguments: JSON.stringify({ cmd: PW_CMD }) });
  const out = (at, id, output) => rec(at, "response_item", { type: "function_call_output", call_id: id, output });
  const payload = JSON.stringify({ schema: "pipeline.signed-proof-wait.v1", status: "proof-present", proofPath: "scratch/p.json", waitedSeconds: 180, waitClass: "po-wait" });
  const { dir, file } = timelineFile([
    rec("2026-08-19T10:00:00.000Z", "event_msg", { type: "user_message", message: "go" }),
    call("2026-08-19T10:00:10.000Z", "c1"),
    out("2026-08-19T10:02:10.000Z", "c1", "still waiting"),
    call("2026-08-19T10:02:20.000Z", "c2"),
    out("2026-08-19T10:05:20.000Z", "c2", payload),
    rec("2026-08-19T10:06:00.000Z", "response_item", { type: "message", role: "assistant", content: [] }),
    rec("2026-08-19T10:07:00.000Z", "event_msg", { type: "user_message", message: "next" }),
    rec("2026-08-19T10:07:10.000Z", "response_item", { type: "message", role: "assistant", content: [] }),
  ]);
  try {
    const data = timelineJson(file);
    assert.equal(data.totals.signatureWaitMs, 310000, "first call to last result, not only the 180 s of the last payload");
    // C75 AG (QG-04 restatement): the rule's human wait runs from the first proof-wait call to the next human message (410 s: the polled wait, its answer and the 60 s after it); the per-turn view (netRunMs) is unchanged.
    assert.equal(data.totals.humanWaitMs, 410000);
    assert.equal(data.totals.netRunMs, 60000);
    assert.equal(data.totals.unattendedMs, null, "this format records no child start and return: n/a, never a guess");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("C66-WP1 (claude) a turn that ends with a launched child and no return is an agent-side stall, not human wait", () => {
  const stalled = (returned) => [
    claudeUser("2026-08-19T10:00:00.000Z", "review it"),
    claudeCall("2026-08-19T10:00:05.000Z", "msg_1", toolUse("toolu_ag", "Task", { description: "review", prompt: "x" })),
    ...(returned ? [claudeUser("2026-08-19T10:00:30.000Z", [toolResult("toolu_ag", "done")]), claudeAssistant("2026-08-19T10:00:40.000Z", "msg_1b", { input_tokens: 1, output_tokens: 1 })] : []),
    claudeUser("2026-08-19T10:30:06.000Z", "well?"),
    claudeAssistant("2026-08-19T10:30:16.000Z", "msg_2", { input_tokens: 1, output_tokens: 1 }),
  ];
  const open = timelineFile(stalled(false));
  const closed = timelineFile(stalled(true));
  try {
    const data = timelineJson(open.file);
    assert.equal(data.totals.unattendedMs, 1801000);
    assert.equal(data.totals.humanWaitMs, 0);
    assert.equal(data.humanTurns[0].openChildren, 1);
    assert.equal(data.humanTurns[0].unattendedAfterMs, 1801000);
    assert.equal(data.totals.netMs, 15000, "the stall is in neither human wait nor net");
    assert.equal(data.totals.netRunMs, 15000);
    assert.match(run(["--timeline", open.file]).stdout, /unattended 1801\.0 s \(open children 1\)/u);
    const back = timelineJson(closed.file);
    assert.equal(back.totals.unattendedMs, 0);
    assert.equal(back.totals.humanWaitMs, 1766000, "a child that returned leaves an ordinary human wait");
  } finally {
    rmSync(open.dir, { recursive: true, force: true });
    rmSync(closed.dir, { recursive: true, force: true });
  }
});

test("C66-WP1 (claude) idle time before the first prompt and after the last turn is reported outside net", () => {
  const { dir, file } = timelineFile([
    claudeUser("2026-08-19T10:00:00.000Z", "meta only", { isMeta: true }),
    claudeUser("2026-08-19T10:05:00.000Z", "the prompt"),
    claudeAssistant("2026-08-19T10:05:10.000Z", "msg_1", { input_tokens: 1, output_tokens: 1 }),
    claudeUser("2026-08-19T10:20:10.000Z", "meta again", { isMeta: true }),
  ]);
  try {
    const data = timelineJson(file);
    assert.equal(data.totals.outsideTurnsMs, 1200000, "300 s before the first prompt plus 900 s after the last turn");
    assert.equal(data.totals.netRunMs, 10000);
    // C75 AG (QG-04 restatement): after the answer (a turn end) the wait lasts until the main thread acts again, here a meta row 900 s later: wait on the human by the rule, outside net either way.
    assert.equal(data.totals.humanWaitMs, 900000);
    assert.match(run(["--timeline", file]).stdout, /outside turns 1200\.0 s/u);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// --- C66 TG (T12, AC-175): a Codex child rollout carries inherited parent lines before its own task_started; a very large rollout degrades to a typed partial result. ---
const codexRec = (timestamp, type, payload) => ({ timestamp, type, payload });
const codexUsageRec = (at, last, total) => codexRec(at, "event_msg", { type: "token_count", info: { last_token_usage: { input_tokens: last, cached_input_tokens: 0, output_tokens: 1 }, total_token_usage: { total_tokens: total } } });

test("C66-TG (codex child rollout) lines before the child's own task_started are inherited parent lines and are not counted", () => {
  const { dir, file } = timelineFile([
    codexRec("2026-08-19T10:00:00.000Z", "session_meta", { id: "child-1", forked_from_id: "parent-1", timestamp: "2026-08-19T10:00:00.000Z" }),
    // inherited from the parent: older timestamps, a parent turn with its own task_started and tokens
    codexRec("2026-08-19T09:00:00.000Z", "event_msg", { type: "task_started" }),
    codexRec("2026-08-19T09:00:01.000Z", "event_msg", { type: "user_message", message: "parent prompt" }),
    codexUsageRec("2026-08-19T09:00:05.000Z", 7000, 7001),
    codexRec("2026-08-19T09:00:09.000Z", "event_msg", { type: "task_complete" }),
    // the child's own turn
    codexRec("2026-08-19T10:00:01.000Z", "event_msg", { type: "task_started" }),
    codexRec("2026-08-19T10:00:02.000Z", "event_msg", { type: "user_message", message: "child prompt" }),
    codexUsageRec("2026-08-19T10:00:06.000Z", 100, 101),
    codexRec("2026-08-19T10:00:07.000Z", "event_msg", { type: "task_complete" }),
  ]);
  try {
    const data = timelineJson(file);
    assert.deepEqual(data.responses.filter((entry) => entry.usage).map((entry) => entry.usage.inputTokens), [100], "only the child's own response counts");
    assert.equal(data.humanTurns.length, 1);
    assert.equal(data.partial.inheritedRecordsSkipped, 4);
    assert.equal(data.partial.unreadLines, 0);
    assert.match(run(["--timeline", file]).stdout, /Inherited parent records skipped: 4/u);
    // a rollout that is not a child is read whole and carries no partial note
    const own = timelineFile([codexRec("2026-08-19T10:00:00.000Z", "session_meta", { id: "top" }), codexRec("2026-08-19T10:00:01.000Z", "event_msg", { type: "task_started" }), codexUsageRec("2026-08-19T10:00:05.000Z", 5, 6)]);
    try {
      assert.equal(timelineJson(own.file).partial, null);
    } finally {
      rmSync(own.dir, { recursive: true, force: true });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("C66-TG (codex, very large rollout) reads up to the line cap and reports the unread lines as a typed partial result instead of failing", () => {
  const dir = mkdtempSync(join(tmpdir(), "usage-ledger-timeline-"));
  const file = join(dir, "rollout.jsonl");
  const head = [
    codexRec("2026-08-19T10:00:00.000Z", "session_meta", { id: "big-1" }),
    codexRec("2026-08-19T10:00:01.000Z", "event_msg", { type: "user_message", message: "go" }),
    codexUsageRec("2026-08-19T10:00:05.000Z", 42, 43),
  ].map((record) => JSON.stringify(record));
  const filler = Array.from({ length: 100_050 }, () => '{"type":"noise"}');
  writeFileSync(file, `${[...head, ...filler].join("\n")}\n`);
  try {
    const result = run(["--timeline", file, "--json"]);
    assert.equal(result.status, 0, result.stderr);
    const data = JSON.parse(result.stdout);
    assert.equal(data.schema, "pipeline.usage-timeline.v1");
    assert.equal(data.responses[0].usage.inputTokens, 42);
    assert.equal(data.partial.unreadLines, 53, "100,053 lines minus the 100,000-line cap");
    assert.equal(data.partial.lineCap, 100000);
    assert.match(run(["--timeline", file]).stdout, /Partial result: 53 line\(s\) beyond the 100000-line cap were not read/u);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// --- C66 TG2 (T1/T18, AC-175): subagents are classified by their recorded agent type (meta file), tokens are summed per bucket and per phase marker. ---
const bashCall = (id, command) => [{ type: "tool_use", id, name: "Bash", input: { command } }];
const u = (input, output, cacheWrite = 0, cacheRead = 0) => ({ input_tokens: input, output_tokens: output, cache_creation_input_tokens: cacheWrite, cache_read_input_tokens: cacheRead });

function roleFixture() {
  const { dir, file } = timelineFile([
    claudeUser("2026-08-19T10:00:00.000Z", "start"),
    claudeAssistant("2026-08-19T10:00:05.000Z", "msg_a", u(10, 1)),
    claudeAssistant("2026-08-19T10:00:10.000Z", "msg_b", u(20, 2), bashCall("toolu_v", "node harness/scripts/verify.mjs")),
    claudeAssistant("2026-08-19T10:00:30.000Z", "msg_c", u(30, 3)),
    claudeAssistant("2026-08-19T10:00:40.000Z", "msg_d", u(40, 4), bashCall("toolu_c", "node plugins/pipeline-core/scripts/critic-dispatch-preflight.mjs --x")),
    claudeAssistant("2026-08-19T10:01:00.000Z", "msg_e", u(50, 5)),
  ]);
  const sub = (name, at, usage, agentType) => {
    const base = join(dir, "session", "subagents", name);
    mkdirSync(dirname(base), { recursive: true });
    writeFileSync(`${base}.jsonl`, jsonl([claudeAssistant(at, `msg_${name}`, usage)]));
    if (agentType !== undefined) writeFileSync(`${base}.meta.json`, JSON.stringify(agentType === null ? { description: "no type" } : { agentType, description: "synthetic" }));
  };
  sub("agent-g1", "2026-08-19T10:00:35.000Z", u(100, 10, 3, 7), "pipeline-core:goldfish-implementor");
  sub("agent-c1", "2026-08-19T10:01:10.000Z", u(200, 20), "critic");
  sub("agent-x1", "2026-08-19T10:01:15.000Z", u(300, 30), "general-purpose");
  sub("agent-n1", "2026-08-19T10:01:20.000Z", u(400, 40));
  return { dir, file };
}

test("C66-TG2 (claude) subagent tokens are bucketed by the agentType of their meta file; other or missing types are unclassified and named", () => {
  const { dir, file } = roleFixture();
  try {
    const data = timelineJson(file);
    const bucket = (name) => data.roleBuckets.buckets.find((entry) => entry.bucket === name);
    assert.deepEqual([bucket("admin").inputTokens, bucket("admin").outputTokens, bucket("admin").source], [150, 15, "main-session"]);
    assert.deepEqual([bucket("product").inputTokens, bucket("product").outputTokens, bucket("product").cacheWriteTokens, bucket("product").cacheReadTokens, bucket("product").source], [100, 10, 3, 7, "meta-file"]);
    assert.deepEqual([bucket("review").inputTokens, bucket("review").source], [200, "meta-file"]);
    assert.deepEqual([bucket("unclassified").inputTokens, bucket("unclassified").source], [700, "unclassified"]);
    assert.deepEqual(data.roleBuckets.unclassified.map((entry) => entry.name).sort(), ["agent-n1", "agent-x1"]);
    assert.equal(data.roleBuckets.unclassified.find((entry) => entry.name === "agent-x1").agentType, "general-purpose");
    assert.equal(data.roleBuckets.unclassified.find((entry) => entry.name === "agent-n1").agentType, null);
    const text = run(["--timeline", file]).stdout;
    assert.match(text, /Role buckets/u);
    assert.match(text, /- product \| source meta-file \| input 100 \| cache-read 7 \| cache-write 3 \| output 10/u);
    assert.match(text, /- unclassified \| source unclassified \| input 700/u);
    assert.match(text, /Unclassified: agent-n1 \(no agent type recorded\), agent-x1 \(agent type general-purpose\)/u);
    // a subagent file named directly is classified by the meta file beside it
    const direct = timelineJson(join(dir, "session", "subagents", "agent-c1.jsonl"));
    assert.deepEqual(direct.roleBuckets.buckets.map((entry) => [entry.bucket, entry.source, entry.inputTokens]), [["review", "meta-file", 200]]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("C66-TG2 (claude) tokens are split per phase by the last pipeline phase-script marker before each turn, and the marker list is named", () => {
  const { dir, file } = roleFixture();
  try {
    const data = timelineJson(file);
    const phase = (name) => data.phases.rows.find((entry) => entry.phase === name);
    assert.equal(phase("before-first-marker").inputTokens, 30, "the marker's own turn (msg_b) is before the marker it issues");
    assert.equal(phase("verify").inputTokens, 170, "msg_c, msg_d and the goldfish response at 10:00:35");
    assert.equal(phase("critic-dispatch").inputTokens, 950);
    assert.ok(data.phases.markers.includes("verify") && data.phases.markers.includes("critic-dispatch"));
    assert.match(run(["--timeline", file]).stdout, /Phases \(markers: [^)]*verify[^)]*\)/u);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("C66-TG2 (codex) a child rollout uses the role its session_meta records, else unclassified; a top-level rollout is the main session", () => {
  const child = (payload) => timelineFile([
    codexRec("2026-08-19T10:00:00.000Z", "session_meta", { id: "c", timestamp: "2026-08-19T10:00:00.000Z", source: { subagent: payload } }),
    codexRec("2026-08-19T10:00:01.000Z", "event_msg", { type: "task_started" }),
    codexUsageRec("2026-08-19T10:00:05.000Z", 60, 61),
  ]);
  const withRole = child({ thread_spawn: { agent_role: "goldfish-deep" } });
  const noRole = child({ other: true });
  const top = timelineFile([codexRec("2026-08-19T10:00:00.000Z", "session_meta", { id: "t" }), codexRec("2026-08-19T10:00:01.000Z", "event_msg", { type: "task_started" }), codexUsageRec("2026-08-19T10:00:05.000Z", 5, 6)]);
  try {
    assert.deepEqual(timelineJson(withRole.file).roleBuckets.buckets.map((entry) => [entry.bucket, entry.source, entry.inputTokens]), [["product", "rollout-field", 60]]);
    assert.deepEqual(timelineJson(noRole.file).roleBuckets.buckets.map((entry) => [entry.bucket, entry.source]), [["unclassified", "unclassified"]]);
    assert.deepEqual(timelineJson(top.file).roleBuckets.buckets.map((entry) => [entry.bucket, entry.source]), [["admin", "main-session"]]);
    assert.equal(timelineJson(top.file).phases, null, "the phase split reads a Claude main transcript only");
  } finally {
    for (const entry of [withRole, noRole, top]) rmSync(entry.dir, { recursive: true, force: true });
  }
});

// --- C71 D (W11): the interval of an AskUserQuestion call to its result is human wait, shown next to the signature wait. Synthetic fixtures only. ---
test("C71-D-1 (claude) an AskUserQuestion left open overnight is human wait, not run time", () => {
  const { dir, file } = timelineFile([
    claudeUser("2026-08-19T10:00:00.000Z", "build it"),
    claudeCall("2026-08-19T10:00:10.000Z", "msg_1", toolUse("toolu_q", "AskUserQuestion", { questions: [{ question: "Which one?" }] })),
    claudeUser("2026-08-19T18:05:10.000Z", [toolResult("toolu_q", "User has answered: A")]),
    claudeAssistant("2026-08-19T18:05:20.000Z", "msg_2", { input_tokens: 1, output_tokens: 1 }),
  ]);
  try {
    const data = JSON.parse(run(["--timeline", file, "--json"]).stdout);
    assert.equal(data.questionWaitMs, 29100000, "485 minutes from the call to the result");
    assert.equal(data.totals.signatureWaitMs, 0, "a question is not a signature wait");
    assert.equal(data.totals.humanWaitMs, 29100000);
    assert.equal(data.waitClasses.netRunMs, 20000);
    assert.match(run(["--timeline", file]).stdout, /question wait 29100\.0 s/u);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("C71-D-2 (claude) a question open while a proof-wait runs is not counted twice; a run without a question has none", () => {
  const { dir, file } = timelineFile([
    claudeUser("2026-08-19T10:00:00.000Z", "build it"),
    claudeCall("2026-08-19T10:00:10.000Z", "msg_1", toolUse("toolu_q", "AskUserQuestion", { questions: [{ question: "Which one?" }] })),
    claudeCall("2026-08-19T10:05:00.000Z", "msg_2", toolUse("toolu_pw", "Bash", { command: PW_CMD })),
    claudeUser("2026-08-19T10:08:00.000Z", [toolResult("toolu_pw", "{}")]),
    claudeUser("2026-08-19T10:10:10.000Z", [toolResult("toolu_q", "User has answered: A")]),
    claudeAssistant("2026-08-19T10:10:20.000Z", "msg_3", { input_tokens: 1, output_tokens: 1 }),
  ]);
  const plain = timelineFile([claudeUser("2026-08-19T10:00:00.000Z", "hi"), claudeAssistant("2026-08-19T10:00:05.000Z", "msg_1", { input_tokens: 1, output_tokens: 1 })]);
  try {
    const data = JSON.parse(run(["--timeline", file, "--json"]).stdout);
    assert.equal(data.totals.signatureWaitMs, 180000);
    assert.equal(data.questionWaitMs, 420000, "the 600 s question interval minus the 180 s already counted as signature wait");
    assert.equal(data.totals.humanWaitMs, 600000);
    assert.equal(data.waitClasses.netRunMs, 20000);
    assert.equal(JSON.parse(run(["--timeline", plain.file, "--json"]).stdout).questionWaitMs, 0);
  } finally {
    for (const entry of [{ dir }, plain]) rmSync(entry.dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------------------------
// C73 G9a (AC-264 closest accepted criterion, Spec unchanged; AGY 070_15 forensic follow-up: 27 single `--row` calls, ~25 `--timeline` calls, own totals and PII scripts, 28 minutes):
// `--run --root <project root> [--runner claude|codex] [--json]` sums a whole run in ONE call through the transcript-recovery audit route (no read of its own): per role (main, goldfish,
// critic, readiness, unclassified) sessions, steps, tool calls, refusals, tokens and active time, the refusals by code, and a PII check that refuses to print a hit.
// ---------------------------------------------------------------------------------------------
const RUN_PREFIX = "usage-ledger-run-";
const RUN_USER = "fixture-user-zq";

function runFixture() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), RUN_PREFIX)));
  const project = join(base, "project");
  mkdirSync(project);
  const env = { ...process.env, CLAUDE_CODE_SESSION_ID: "", CODEX_SESSION_ID: "", CODEX_THREAD_ID: "", CLAUDE_CONFIG_DIR: join(base, "claude-home"), CODEX_HOME: join(base, "codex-home"), HOME: join(base, "home"), USER: RUN_USER, USERNAME: RUN_USER };
  return { base, project, env };
}

function runWrite(file, lines) {
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);
}

const runStamp = (clock) => `2026-09-01T${clock}.000Z`;

const runDenial = (code) => `PreToolUse:Bash hook error: BLOCKED (guard-lifecycle-ready, plugin pipeline-core): ${code}: refused ${SECRET_MARKER}`;

function runClaudeProject(fx) {
  const directory = join(fx.env.CLAUDE_CONFIG_DIR, "projects", fx.project.replace(/[^A-Za-z0-9]/gu, "-"));
  const row = (sessionId, timestamp, message, extra = {}) => ({ sessionId, cwd: fx.project, timestamp, ...message, ...extra });
  const assistant = (sessionId, timestamp, id, usage, content = []) => row(sessionId, timestamp, { type: "assistant", message: { id, role: "assistant", model: "claude-sonnet-5-5", usage, content } });
  const user = (sessionId, timestamp, content) => row(sessionId, timestamp, { type: "user", message: { role: "user", content } });
  const call = (id, name) => ({ type: "tool_use", id, name, input: { command: SECRET_MARKER } });
  const result = (id, text) => [{ type: "tool_result", tool_use_id: id, is_error: true, content: text }];
  runWrite(join(directory, "sess-main-1.jsonl"), [
    user("sess-main-1", runStamp("09:00:00"), "hello"),
    assistant("sess-main-1", runStamp("09:00:10"), "m1", { input_tokens: 100, output_tokens: 10, cache_creation_input_tokens: 1000, cache_read_input_tokens: 5000 }, [call("tu1", "Bash")]),
    user("sess-main-1", runStamp("09:00:12"), result("tu1", runDenial("GUARD-OPERATOR-UNAPPROVED"))),
    assistant("sess-main-1", runStamp("09:00:20"), "m2", { input_tokens: 50, output_tokens: 20, cache_creation_input_tokens: 0, cache_read_input_tokens: 6000 }),
    user("sess-main-1", runStamp("10:00:00"), "again"),
    assistant("sess-main-1", runStamp("10:00:05"), "m3", { input_tokens: 5, output_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: 100 }, [call("tu2", "Read")]),
  ]);
  runWrite(join(directory, "sess-prior-2.jsonl"), [
    user("sess-prior-2", runStamp("08:00:00"), "earlier"),
    assistant("sess-prior-2", runStamp("08:00:30"), "n1", { input_tokens: 7, output_tokens: 3, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }, [call("tu9", "Bash")]),
    user("sess-prior-2", runStamp("08:00:31"), result("tu9", runDenial("GUARD-READ-COMMAND-UNSUPPORTED"))),
  ]);
  const children = join(directory, "sess-main-1", "subagents");
  const child = (agentId, agentType, from, to) => {
    const rows = [from, to].map((clock, index) => row("sess-main-1", runStamp(clock), { type: index === 0 ? "user" : "assistant", agentId, message: index === 0 ? { role: "user", content: "task" } : { id: `c-${agentId}`, role: "assistant", content: [] } }, { isSidechain: true }));
    runWrite(join(children, `agent-${agentId}.jsonl`), rows);
    writeFileSync(join(children, `agent-${agentId}.meta.json`), JSON.stringify(agentType === null ? {} : { agentType }));
  };
  child("g1", "pipeline-core:goldfish-deep", "09:00:11", "09:00:19");
  child("c1", "critic", "09:00:21", "09:00:29");
  child("r1", "readiness-reviewer", "09:00:30", "09:00:32");
  child("x1", RUN_USER, "09:00:33", "09:00:34");
}

const runRoles = (data) => Object.fromEntries(data.roles.map((entry) => [entry.role, entry]));

test("C73 G9a --run (claude): ONE call sums every session of the project by role, with refusals by code, tokens and active time, and prints no path, no text and no input", () => {
  const fx = runFixture();
  try {
    runClaudeProject(fx);
    const result = run(["--run", "--root", fx.project, "--runner", "claude", "--json"], { env: { ...fx.env, USER: "someone-else-entirely", USERNAME: "someone-else-entirely" } });
    assert.equal(result.status, 0, result.stderr);
    const data = JSON.parse(result.stdout);
    assert.equal(data.schema, "pipeline.usage-run.v1");
    assert.equal(data.runner, "claude");
    assert.deepEqual(data.roles.map((entry) => entry.role), ["main", "goldfish", "critic", "readiness", "browser-verifier", "host-guardian", "unclassified"]);
    const roles = runRoles(data);
    // C75 AG (QG-04 restatement): refusals are the two labelled counts (both denials here are guard refusals), and the active time is the counting rule's net time on the merged main and subagent timeline:
    // 39 s for the first session (0-34 s with the four children inside it, then the 5 s after the second prompt; the hour between is a gap over ten minutes) and 31 s for the prior one = 70 s.
    assert.deepEqual(roles.main, { role: "main", sessions: 2, records: 9, steps: 4, toolCalls: 3, guardRefusals: 2, scriptStops: 0, tokens: { input: 162, output: 38, cacheWrite: 1000, cacheRead: 11100 }, activeMs: 70000, grossMs: 3605000 + 31000 });
    assert.deepEqual([roles.goldfish.sessions, roles.goldfish.records, roles.goldfish.grossMs], [1, 2, 8000]);
    assert.deepEqual([roles.critic.sessions, roles.critic.records, roles.critic.grossMs], [1, 2, 8000]);
    assert.deepEqual([roles.readiness.sessions, roles.readiness.records, roles.readiness.grossMs], [1, 2, 2000]);
    assert.deepEqual([roles.unclassified.sessions, roles.unclassified.records, roles.unclassified.grossMs], [1, 2, 1000]);
    for (const child of ["goldfish", "critic", "readiness", "browser-verifier", "host-guardian", "unclassified"]) assert.deepEqual([roles[child].steps, roles[child].toolCalls, roles[child].tokens, roles[child].activeMs], [null, null, null, null], `${child}: not recorded by the audit route is n/a, never zero`);
    assert.deepEqual(data.refusalsByCode, { "GUARD-OPERATOR-UNAPPROVED": 1, "GUARD-READ-COMMAND-UNSUPPORTED": 1 });
    assert.deepEqual(data.unclassifiedAgentTypes, [RUN_USER]);
    assert.equal(data.total.sessions, 6);
    assert.equal(data.total.toolCalls, 3);
    assert.deepEqual([data.total.guardRefusals, data.total.scriptStops], [2, 0]);
    assert.equal(data.total.activeMs, 70000);
    assert.equal(data.completeness, "partial", "children are counted but their tokens, tool calls and refusals are not in the audit digest");
    assert.ok(data.incompleteReasons.includes("child-session-details-not-in-audit"), JSON.stringify(data.incompleteReasons));
    assert.equal(data.pii, "clean");
    for (const needle of [SECRET_MARKER, fx.base, "sess-main-1", "sess-prior-2", "guard-lifecycle-ready"]) assert.equal(result.stdout.includes(needle), false, `not printed: ${needle.slice(0, 20)}`);
    const text = run(["--run", "--root", fx.project, "--runner", "claude"], { env: { ...fx.env, USER: "someone-else-entirely", USERNAME: "someone-else-entirely" } });
    assert.equal(text.status, 0, text.stderr);
    assert.match(text.stdout, /^# Run summary \(claude\)/mu);
    assert.match(text.stdout, /^- main \| sessions 2 \| steps 4 \| tool calls 3 \| guard refusals 2 \| script stops 0 \| tokens in 162 \/ out 38 \/ cache-write 1000 \/ cache-read 11100 \| active 70\.0 s/mu);
    assert.match(text.stdout, /^- goldfish \| sessions 1 \| steps n\/a \| tool calls n\/a \| guard refusals n\/a \| script stops n\/a \| tokens n\/a \| active n\/a/mu);
    assert.match(text.stdout, /^- GUARD-OPERATOR-UNAPPROVED: 1$/mu);
    assert.match(text.stdout, /^PII check: clean$/mu);
  } finally {
    rmSync(fx.base, { recursive: true, force: true });
  }
});

test("C73 G9a --run: a hit of the PII check (here the user name as a label) refuses to print it, names only the class and the count, and fails", () => {
  const fx = runFixture();
  try {
    runClaudeProject(fx);
    for (const argv of [["--run", "--root", fx.project, "--runner", "claude"], ["--run", "--root", fx.project, "--runner", "claude", "--json"]]) {
      const result = run(argv, { env: fx.env });
      assert.notEqual(result.status, 0, argv.join(" "));
      assert.equal(result.stdout, "", "nothing of the refused output reaches stdout");
      assert.match(result.stderr, /pii-check-failed.*user-name 1/u);
      assert.equal(`${result.stdout}${result.stderr}`.includes(RUN_USER), false, "the matched text is printed on neither stream");
    }
  } finally {
    rmSync(fx.base, { recursive: true, force: true });
  }
});

// C75-C (R-22, AC-264) restates this C73 G9a case under QG-04: the PO tile of 2026-12-02 replaced "the audit digest records no role, so every Codex session is
// unclassified" by a classification from what the rollout's own session_meta carries. A rollout whose session_meta names no parent is the main session
// (the same reading as the timeline's role buckets); the sums, tool calls and refusals of this case are unchanged.
test("C73 G9a --run (codex): sessions of the working directory are summed; a top-level rollout is the main session, none is guessed into a role", () => {
  const fx = runFixture();
  try {
    const directory = join(fx.env.CODEX_HOME, "sessions", "2026", "09");
    const call = (clock, id) => ({ timestamp: runStamp(clock), type: "response_item", payload: { type: "function_call", name: "exec_command", call_id: id, arguments: SECRET_MARKER } });
    const output = (clock, id, text) => ({ timestamp: runStamp(clock), type: "response_item", payload: { type: "function_call_output", call_id: id, output: text } });
    const rollout = (name, sessionId, clock, records) => runWrite(join(directory, name), [{ type: "session_meta", timestamp: runStamp(clock), payload: { cwd: fx.project, session_id: sessionId } }, ...records]);
    rollout("rollout-1.jsonl", "codex-one", "10:00:00", [call("10:00:05", "c1"), output("10:00:06", "c1", runDenial("GUARD-PARSE-UNSUPPORTED")), call("10:00:10", "c2"), output("10:00:11", "c2", "exit 0")]);
    rollout("rollout-2.jsonl", "codex-two", "11:00:00", [call("11:00:05", "c3"), output("11:00:07", "c3", "exit 0")]);
    const result = run(["--run", "--root", fx.project, "--runner", "codex", "--json"], { env: { ...fx.env, USER: "someone-else-entirely", USERNAME: "someone-else-entirely" } });
    assert.equal(result.status, 0, result.stderr);
    const data = JSON.parse(result.stdout);
    assert.equal(data.runner, "codex");
    const roles = runRoles(data);
    assert.equal(roles.main.sessions, 2);
    assert.equal(roles.main.toolCalls, 3);
    assert.equal(roles.unclassified.sessions, 0);
    assert.deepEqual(data.refusalsByCode, { "GUARD-PARSE-UNSUPPORTED": 1 });
    assert.deepEqual(data.unclassifiedAgentTypes, []);
    assert.equal(result.stdout.includes(fx.base), false);
  } finally {
    rmSync(fx.base, { recursive: true, force: true });
  }
});

test("C75-C --run (codex): a spawned child rollout is classified by the role its own session_meta records, counted once, and one without a role stays unclassified and named", () => {
  const fx = runFixture();
  try {
    const directory = join(fx.env.CODEX_HOME, "sessions", "2026", "09");
    const call = (clock, id) => ({ timestamp: runStamp(clock), type: "response_item", payload: { type: "function_call", name: "exec_command", call_id: id, arguments: SECRET_MARKER } });
    const rollout = (name, sessionId, clock, records, extra = {}) => runWrite(join(directory, name), [{ type: "session_meta", timestamp: runStamp(clock), payload: { cwd: fx.project, session_id: sessionId, ...extra } }, ...records]);
    const spawned = (role) => ({ source: { subagent: { thread_spawn: { parent_thread_id: "codex-main", depth: 1, ...(role === null ? {} : { agent_role: role }) } } } });
    rollout("rollout-main.jsonl", "codex-main", "10:00:00", [call("10:00:05", "c1")]);
    rollout("rollout-gf.jsonl", "codex-gf", "10:01:00", [call("10:01:05", "c2"), call("10:01:06", "c3")], spawned("goldfish-deep"));
    rollout("rollout-critic.jsonl", "codex-critic", "10:02:00", [call("10:02:05", "c4")], spawned("critic"));
    rollout("rollout-norole.jsonl", "codex-norole", "10:03:00", [call("10:03:05", "c5")], spawned(null));
    const result = run(["--run", "--root", fx.project, "--runner", "codex", "--json"], { env: { ...fx.env, USER: "someone-else-entirely", USERNAME: "someone-else-entirely" } });
    assert.equal(result.status, 0, result.stderr);
    const data = JSON.parse(result.stdout);
    const roles = runRoles(data);
    assert.deepEqual([roles.main.sessions, roles.goldfish.sessions, roles.critic.sessions, roles.readiness.sessions, roles.unclassified.sessions], [1, 1, 1, 0, 1]);
    assert.deepEqual([roles.main.toolCalls, roles.goldfish.toolCalls, roles.critic.toolCalls, roles.unclassified.toolCalls], [1, 2, 1, 1], "each child rollout's own digest is its figure");
    assert.equal(data.total.sessions, 4, "a child listed as a session and as the parent's child is one unit");
    assert.deepEqual(data.unclassifiedAgentTypes, ["no-agent-type"]);
  } finally {
    rmSync(fx.base, { recursive: true, force: true });
  }
});

test("C75-C --run (antigravity): the brain of the per-user home is listed for this project, the main conversation and its descriptor-named child are classified, and the gaps are named", () => {
  const fx = runFixture();
  try {
    const brain = join(fx.env.HOME, ".gemini", "antigravity", "brain");
    const ids = { main: "11111111-1111-4111-8111-111111111111", child: "22222222-2222-4222-8222-222222222222", foreign: "33333333-3333-4333-8333-333333333333" };
    const rows = (mention) => [
      { step_index: 0, source: "USER_EXPLICIT", type: "USER_INPUT", status: "DONE", created_at: runStamp("10:00:00"), content: "start" },
      agyStep(1, runStamp("10:00:02"), "PLANNER_RESPONSE", { input_tokens: 10, output_tokens: 2, cache_read_tokens: 1, model: "gemini-3.8-flash-medium" }),
      agyStep(2, runStamp("10:00:03"), "GENERIC", { content: mention }),
    ];
    for (const [id, mention] of [[ids.main, `in ${fx.project}`], [ids.child, "elsewhere"], [ids.foreign, "in /somewhere/else"]]) runWrite(join(brain, id, ".system_generated", "logs", "transcript.jsonl"), rows(mention));
    runWrite(join(brain, ids.main, ".system_generated", "subagents", `${ids.child}.json`), [{ conversationId: ids.child, subagentDescriptor: { typeName: "pipeline-core:critic", role: "reviewer" }, state: "DONE", spawnStepIndex: 1 }]);
    const result = run(["--run", "--root", fx.project, "--runner", "antigravity", "--json"], { env: { ...fx.env, USERPROFILE: fx.env.HOME, USER: "someone-else-entirely", USERNAME: "someone-else-entirely" } });
    assert.equal(result.status, 0, result.stderr);
    const data = JSON.parse(result.stdout);
    const roles = runRoles(data);
    assert.deepEqual([data.runner, data.sessionsListed, data.sessionsRead], ["antigravity", 2, 2]);
    assert.deepEqual([roles.main.sessions, roles.critic.sessions, roles.unclassified.sessions], [1, 1, 0], "the foreign conversation is not this project's");
    assert.deepEqual(data.total.tokens, { input: 20, output: 4, cacheWrite: null, cacheRead: 2 });
    assert.deepEqual(roles.main.tokens, { input: 10, output: 2, cacheWrite: null, cacheRead: 1 });
    assert.deepEqual(roles.critic.tokens, { input: 10, output: 2, cacheWrite: null, cacheRead: 1 });
    assert.equal(data.completeness, "complete");
    assert.deepEqual(data.incompleteReasons, []);
    for (const needle of [fx.base, fx.project, ids.main, ids.child, ids.foreign]) assert.equal(result.stdout.includes(needle), false, "no path and no conversation id");
  } finally {
    rmSync(fx.base, { recursive: true, force: true });
  }
});

test("C73 G9a --run: an invalid invocation, an unreadable root and an unlisted runner are refused with a typed line; the other modes stay exclusive", () => {
  const fx = runFixture();
  try {
    for (const argv of [["--run"], ["--run", "--root"], ["--run", "--root", fx.project, "--runner", "gemini"], ["--run", "--root", fx.project, "--session", "x"], ["--run", "--root", fx.project, "--row"], ["--run", "--root", fx.project, "--timeline", "x"], ["--run", "--root", fx.project, "--root", fx.project]]) {
      const result = run(argv, { env: fx.env });
      assert.notEqual(result.status, 0, argv.join(" "));
      assert.equal(result.stdout, "", argv.join(" "));
    }
    const missing = run(["--run", "--root", fx.project, "--runner", "claude"], { env: fx.env });
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /usage-ledger --run: runner-session-storage-unavailable/u, "the audit route's typed reason is passed on");
    assert.equal(missing.stderr.includes(fx.base), false);
  } finally {
    rmSync(fx.base, { recursive: true, force: true });
  }
});

test("C73 G9a the PII check: home paths of every system, the user name and e-mail shapes are counted by class, case-insensitively and as whole words", async () => {
  const { piiHits, roleOfAgentType } = await import("../lib/usage-ledger-core.mjs");
  const identity = { homeDir: "/srv/people/zed", userNames: ["zed", "ab"] };
  assert.deepEqual(piiHits("clean: 12 sessions, GUARD-X-Y 3 refusals, zedonk and abc are other words", identity), { homePath: 0, userName: 0, email: 0 });
  assert.deepEqual(piiHits("at /home/alice/src and /Users/bob/x and C:\\Users\\carol\\y and /srv/people/zed/z", identity), { homePath: 4, userName: 0, email: 0 });
  assert.deepEqual(piiHits("hello ZED and zed, not zeds", identity), { homePath: 0, userName: 2, email: 0 });
  assert.deepEqual(piiHits("write to a.b+c@example.org or x@y.io", identity), { homePath: 0, userName: 0, email: 2 });
  assert.deepEqual(piiHits("", identity), { homePath: 0, userName: 0, email: 0 });
  assert.deepEqual([roleOfAgentType(null), roleOfAgentType("pipeline-core:goldfish-mechanic"), roleOfAgentType("goldfish-implementor"), roleOfAgentType("critic"), roleOfAgentType("pipeline-core:readiness-reviewer"), roleOfAgentType("plan-verifier"), roleOfAgentType("x")],
    ["unclassified", "goldfish", "goldfish", "critic", "readiness", "unclassified", "unclassified"], "face value only; the review bucket of the timeline is left alone");
});

test("C99-A: bucketOfAgentType and roleOfAgentType classify browser-verifier and critic-high-risk", async () => {
  const { bucketOfAgentType, roleOfAgentType } = await import("../lib/usage-ledger-core.mjs");
  assert.equal(bucketOfAgentType("browser-verifier"), "review");
  assert.equal(bucketOfAgentType("pipeline-core:browser-verifier"), "review");
  assert.equal(bucketOfAgentType("critic-high-risk"), "review");
  assert.equal(bucketOfAgentType("pipeline-core:critic-high-risk"), "review");
  assert.equal(roleOfAgentType("browser-verifier"), "browser-verifier");
  assert.equal(roleOfAgentType("pipeline-core:browser-verifier"), "browser-verifier");
  assert.equal(roleOfAgentType("critic-high-risk"), "critic");
  assert.equal(roleOfAgentType("pipeline-core:critic-high-risk"), "critic");
});

test("C73 G9a --run: without --runner the runner is the one the environment names; none resolvable is a typed refusal, not a guess", () => {
  const fx = runFixture();
  try {
    runClaudeProject(fx);
    const named = run(["--run", "--root", fx.project, "--json"], { env: { ...fx.env, CLAUDE_CODE_SESSION_ID: "sess-main-1", USER: "someone-else-entirely", USERNAME: "someone-else-entirely" } });
    assert.equal(named.status, 0, named.stderr);
    assert.equal(JSON.parse(named.stdout).runner, "claude");
    const none = run(["--run", "--root", fx.project, "--json"], { env: fx.env });
    assert.equal(none.status, 1);
    assert.equal(none.stdout, "");
    assert.match(none.stderr, /usage-ledger --run: runner-not-resolvable/u);
    const agy = run(["--run", "--root", fx.project, "--runner", "antigravity"], { env: fx.env });
    assert.match(agy.stderr, /usage-ledger --run: antigravity-brain-not-listable/u, "the audit route types Antigravity unavailable; the run mode passes that on instead of walking a brain");
  } finally {
    rmSync(fx.base, { recursive: true, force: true });
  }
});

test("C73 G9a the run summary never claims more than the digests carry: a bound, an unreadable session, a child list reason and a child's refusals are all named", async () => {
  const { buildRunSummary, runUnitsOfDigest } = await import("../lib/usage-ledger-core.mjs");
  const digest = (summary, records = []) => ({ status: "available", summary: { recordCount: 3, toolCallCount: 2, toolsByName: {}, refusalsByCode: { "A-B": 3 }, firstTimestamp: runStamp("09:00:00"), lastTimestamp: runStamp("09:00:10"), completeness: "complete", incompleteReasons: [], usage: { status: "unavailable" }, childSessions: [], ...summary }, records });
  const attributed = runUnitsOfDigest("claude", digest({ childRefusalCount: 2, childSessions: [{ agentType: "critic", recordCount: 4, firstTimestamp: runStamp("09:00:01"), lastTimestamp: runStamp("09:00:03") }] }), 100);
  // C75 AG (QG-04 restatement): the split of refusals comes from the counting facts the audit route computes from the raw records (the main transcript's own); a digest without them has no split.
  const counted = { countingRule: "c75-ag-v1", toolCalls: 2, guardRefusals: 1, scriptStops: 0, refusalsByCode: { "A-B": 1 }, netMs: 7000, humanWaitMs: 0, idleMs: 0, wallMs: 7000, children: { toolCalls: 0, guardRefusals: 2, scriptStops: 0 } };
  const withFacts = runUnitsOfDigest("claude", digest({ counting: counted, childSessions: [{ agentType: "critic", recordCount: 4, firstTimestamp: runStamp("09:00:01"), lastTimestamp: runStamp("09:00:03") }] }), 100);
  assert.deepEqual(withFacts.units.map((unit) => [unit.role, unit.guardRefusals, unit.scriptStops, unit.activeMs, unit.steps, unit.tokens]), [["main", 1, 0, 7000, null, null], ["critic", null, null, null, null, null]], "a refusal counted inside a child is not the main session's");
  assert.deepEqual([withFacts.countingRule, withFacts.refusalsByCode], ["c75-ag-v1", { "A-B": 1 }]);
  assert.deepEqual(attributed.units.map((unit) => [unit.role, unit.guardRefusals, unit.scriptStops, unit.steps, unit.tokens]), [["main", null, null, null, null], ["critic", null, null, null, null]], "a digest without counting facts has no refusal split, and names no rule");
  assert.equal(attributed.countingRule, null);
  assert.deepEqual(attributed.reasons, ["child-session-details-not-in-audit"]);
  assert.deepEqual(runUnitsOfDigest("claude", digest({ childSessions: "child-storage-unavailable" }), 100).reasons, ["child-storage-unavailable"]);
  assert.deepEqual(runUnitsOfDigest("claude", digest({ childSessions: [{ agentType: null, recordCount: 1, firstTimestamp: null, lastTimestamp: null }] }), 1).reasons, ["child-session-details-not-in-audit", "child-list-capped"]);
  const partial = runUnitsOfDigest("claude", digest({ completeness: "partial", incompleteReasons: ["records-skipped"] }), 100);
  assert.deepEqual(partial.reasons, ["records-skipped"]);
  const summary = buildRunSummary("claude", { total: 150, truncated: true, metadataComplete: false }, [partial, { unavailable: "requested-session-unavailable" }]);
  assert.equal(summary.completeness, "partial");
  assert.deepEqual(summary.incompleteReasons, ["candidate-bound-reached", "records-skipped", "session-list-truncated", "session-unavailable:requested-session-unavailable"]);
  assert.deepEqual([summary.sessionsListed, summary.sessionsRead], [150, 1]);
  assert.deepEqual(buildRunSummary("claude", { total: 0 }, []).total, { sessions: 0, records: 0, steps: null, toolCalls: null, guardRefusals: null, scriptStops: null, tokens: null, activeMs: null, grossMs: null });
  // Active time counts only the gaps up to the idle bound; a single record, none, or records out of order never invent time.
  const timed = (clocks) => runUnitsOfDigest("claude", digest({}, clocks.map((clock) => ({ record: 1, at: runStamp(clock) }))), 100).units[0].activeMs;
  assert.deepEqual([timed([]), timed(["09:00:00"]), timed(["09:00:00", "09:09:59", "09:20:00", "09:19:00"])], [null, 0, 599000]);
});

test("C74 W4b C47 the exported core sums a run from an injected audit route: available with the summary, unavailable with the reason, and a throwing route is unavailable, never a throw", async () => {
  const { runSummaryOfAudit } = await import("../lib/usage-ledger-core.mjs");
  const digest = { status: "available", summary: { recordCount: 3, toolCallCount: 2, toolsByName: {}, refusalsByCode: {}, firstTimestamp: runStamp("09:00:00"), lastTimestamp: runStamp("09:00:10"), completeness: "complete", incompleteReasons: [], usage: { status: "unavailable" }, childSessions: [] }, records: [] };
  const audit = (options) => (options.sessionId === undefined ? { status: "available", runner: "claude", total: 1, sessions: [{ sessionId: "s1" }] } : digest);
  const done = runSummaryOfAudit(audit, { rootDir: "/work", env: {} }, 100);
  assert.equal(done.status, "available");
  assert.equal(done.run.runner, "claude");
  assert.equal(done.run.total.sessions, 1);
  assert.equal(done.run.total.toolCalls, 2);
  assert.equal(done.run.pii, "clean");
  assert.deepEqual(runSummaryOfAudit(() => ({ status: "unavailable", reason: "no-sessions-directory" }), { rootDir: "/work", env: {} }, 100), { status: "unavailable", reason: "no-sessions-directory" });
  assert.deepEqual(runSummaryOfAudit(() => { throw new Error("boom"); }, { rootDir: "/work", env: {} }, 100), { status: "unavailable", reason: "audit-unavailable" });
});

// ---------------------------------------------------------------------------------------------
// C75 AG (AC-264 closest accepted criterion, Spec unchanged; Claude 070_15 report V5, PO tile 2026-12-03): the close telemetry, `--run` and `--timeline` read ONE counting rule `c75-ag-v1`:
// a tool call once by its id, a guard refusal and a script stop counted apart under those names, net time on one merged timeline without a wait on the human. Synthetic transcripts only.
// ---------------------------------------------------------------------------------------------
const AG_RULE = "c75-ag-v1";
const AG_BASE = Date.parse("2026-09-01T00:00:00.000Z");
const agAt = (seconds) => new Date(AG_BASE + seconds * 1000).toISOString();
const agDenial = (code) => `PreToolUse:Bash hook error: BLOCKED (guard-lifecycle-ready, plugin pipeline-core): ${code}: refused`;
const agTyped = (code) => JSON.stringify({ status: "refused", code, message: "stopped" });
const agEnv = (fx, extra = {}) => ({ ...fx.env, USER: "someone-else-entirely", USERNAME: "someone-else-entirely", ...extra });

// One Claude session of the fixture project; `build` returns its main records, `children` the subagent files [{ agentId, agentType, records }].
function agClaudeSession(fx, sessionId, build, children = []) {
  const directory = join(fx.env.CLAUDE_CONFIG_DIR, "projects", fx.project.replace(/[^A-Za-z0-9]/gu, "-"));
  const row = (at, message, extra = {}) => ({ sessionId, cwd: fx.project, timestamp: agAt(at), ...message, ...extra });
  const kit = {
    user: (at, content, extra) => row(at, { type: "user", message: { role: "user", content } }, extra),
    assistant: (at, id, content) => row(at, { type: "assistant", message: { id, role: "assistant", model: "claude-sonnet-5-5", usage: { input_tokens: 1, output_tokens: 1 }, content } }),
    call: (id, name = "Bash") => ({ type: "tool_use", id, name, input: { command: "node scripts/example.mjs" } }),
    result: (at, id, text, isError = true) => row(at, { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, is_error: isError, content: text }] } }),
  };
  const file = join(directory, `${sessionId}.jsonl`);
  runWrite(file, build(kit));
  for (const child of children) {
    const rows = child.records(kit).map((entry) => ({ ...entry, agentId: child.agentId, isSidechain: true }));
    runWrite(join(directory, sessionId, "subagents", `agent-${child.agentId}.jsonl`), rows);
    writeFileSync(join(directory, sessionId, "subagents", `agent-${child.agentId}.meta.json`), JSON.stringify({ agentType: child.agentType }));
  }
  return file;
}

// A session with a compaction: its first calls are re-emitted (same message id, same tool_use id, same result) after the compact summary, at later times. One goldfish child runs inside it.
// Truth: 3 tool calls, 1 guard refusal, 1 script stop; 50 s of active agent time (the child's records lie inside the main thread's span: one merged timeline, not a sum).
function agCompactionSession(fx, sessionId = "ag-compaction") {
  return agClaudeSession(fx, sessionId, ({ user, assistant, call, result }) => [
    user(0, "go"),
    assistant(10, "m1", [call("tuG")]),
    result(12, "tuG", agDenial("GUARD-A-B")),
    assistant(20, "m2", [call("tuS")]),
    result(22, "tuS", agTyped("FPR-X-Y")),
    assistant(30, "m3", [call("tuT", "Read")]),
    result(31, "tuT", "ok", false),
    user(40, "summary of the work so far", { isCompactSummary: true }),
    assistant(41, "m1", [call("tuG")]),
    result(42, "tuG", agDenial("GUARD-A-B")),
    assistant(50, "m4", [{ type: "text", text: "done" }]),
  ], [{ agentId: "g1", agentType: "pipeline-core:goldfish-deep", records: ({ user, assistant, call, result }) => [
    user(15, "task"), assistant(25, "c-m1", [call("c-tu1")]), result(26, "c-tu1", "ok", false), assistant(45, "c-m2", [{ type: "text", text: "child done" }]),
  ] }]);
}

const agTimeline = (file, env) => {
  const out = run(["--timeline", file, "--json"], { env });
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout);
};

const agRun = (fx, extra = []) => {
  const out = run(["--run", "--root", fx.project, "--runner", "claude", ...extra], { env: agEnv(fx) });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout;
};

test("C75-AG a compaction copy (same message id, same tool_use id, same result) is counted once in --timeline, --run and the close facts", async () => {
  const fx = runFixture();
  try {
    const file = agCompactionSession(fx);
    const timeline = agTimeline(file, agEnv(fx));
    assert.equal(timeline.totals.toolCalls, 3, "three calls by id; the re-emitted call and result are copies");
    const data = JSON.parse(agRun(fx, ["--json"]));
    assert.equal(data.total.toolCalls, 3);
    const { telemetryRunFacts } = await import("./finish-feature-support.mjs");
    assert.equal(telemetryRunFacts(fx.project, { env: agEnv(fx, { CLAUDE_CODE_SESSION_ID: "ag-none" }) }).toolCalls, 3);
  } finally {
    rmSync(fx.base, { recursive: true, force: true });
  }
});

test("C75-AG a guard refusal and a script stop are counted apart under the same two names, with the same numbers, in --timeline, --run and the close facts", async () => {
  const fx = runFixture();
  try {
    const file = agCompactionSession(fx);
    const timeline = agTimeline(file, agEnv(fx));
    assert.deepEqual([timeline.totals.guardRefusals, timeline.totals.scriptStops], [1, 1]);
    assert.deepEqual(timeline.refusals, { "GUARD-A-B": 1, "FPR-X-Y": 1 });
    assert.equal(Object.hasOwn(timeline.totals, "refusals"), false, "no third, unlabelled sum");
    const data = JSON.parse(agRun(fx, ["--json"]));
    assert.deepEqual([data.total.guardRefusals, data.total.scriptStops], [1, 1]);
    assert.equal(Object.hasOwn(data.total, "refusals"), false, "no third, unlabelled sum");
    assert.deepEqual(data.refusalsByCode, { "GUARD-A-B": 1, "FPR-X-Y": 1 });
    const { telemetryRunFacts } = await import("./finish-feature-support.mjs");
    const facts = telemetryRunFacts(fx.project, { env: agEnv(fx, { CLAUDE_CODE_SESSION_ID: "ag-none" }) });
    assert.deepEqual([facts.guardRefusals, facts.scriptStops], [1, 1]);
    assert.equal(Object.hasOwn(facts, "refusals"), false, "no third, unlabelled sum");
    const text = agRun(fx);
    assert.match(text, /^- main \| sessions 1 \| steps \d+ \| tool calls 3 \| guard refusals 1 \| script stops 1 \|/mu);
    assert.match(run(["--timeline", file], { env: agEnv(fx) }).stdout, /\| guard refusals 1 \| script stops 1 \| tool calls 3 \| human turns 1/u);
  } finally {
    rmSync(fx.base, { recursive: true, force: true });
  }
});

test("C75-AG a 30,000 s autonomous turn followed by a 15 h wait for the human is about 30,000 s of net time and the wait is human wait", () => {
  const fx = runFixture();
  try {
    const file = agClaudeSession(fx, "ag-autonomous", ({ user, assistant, call, result }) => {
      const records = [user(0, "implement everything")];
      for (let step = 1; step <= 100; step++) {
        records.push(assistant(300 * step - 2, `m${step}`, [call(`t${step}`)]), result(300 * step - 1, `t${step}`, "ok", false));
      }
      records.push(assistant(30000, "m-end", [{ type: "text", text: "all done, waiting for your answer" }]), user(30000 + 15 * 3600, "the answer"), assistant(30000 + 15 * 3600 + 10, "m-last", [{ type: "text", text: "thanks" }]));
      return records;
    });
    const timeline = agTimeline(file, agEnv(fx));
    assert.equal(timeline.countingRule, AG_RULE);
    assert.equal(timeline.totals.netMs, (30000 + 10) * 1000, "the autonomous turn counts as work, the 10 s after the answer too");
    assert.equal(timeline.totals.humanWaitMs, 15 * 3600 * 1000, "the 15 h wait for the answer is human wait, not net time");
    const data = JSON.parse(agRun(fx, ["--json"]));
    assert.equal(data.total.activeMs, (30000 + 10) * 1000);
  } finally {
    rmSync(fx.base, { recursive: true, force: true });
  }
});

test("C75-AG --run active time equals the --timeline net time on one transcript with a subagent, as one merged timeline", () => {
  const fx = runFixture();
  try {
    const file = agCompactionSession(fx);
    const timeline = agTimeline(file, agEnv(fx));
    const data = JSON.parse(agRun(fx, ["--json"]));
    assert.equal(timeline.totals.netMs, 50000, "the child's span lies inside the main thread's span: its time is not added again");
    assert.equal(data.total.activeMs, timeline.totals.netMs);
    assert.equal(timeline.totals.humanWaitMs, 0);
  } finally {
    rmSync(fx.base, { recursive: true, force: true });
  }
});

test("C75-AG a signature wait and a turn end are not net time in either reader, and the polling that follows a blocking wait stays human wait", () => {
  const fx = runFixture();
  try {
    const file = agClaudeSession(fx, "ag-signature", ({ user, assistant, call }) => [
      user(0, "close it"),
      assistant(10, "m1", [{ type: "tool_use", id: "w1", name: "Bash", input: { command: "node scripts/proof-wait.mjs --root ." } }]),
      assistant(500, "m2", [call("p1", "TaskOutput")]),
      assistant(900, "m3", [call("p2", "TaskOutput")]),
      assistant(1000, "m4", [call("n1")]),
      assistant(1010, "m5", [{ type: "text", text: "signed and closed" }]),
    ]);
    const timeline = agTimeline(file, agEnv(fx));
    assert.equal(timeline.totals.netMs, 20000, "10 s before the wait and 10 s after the first real call");
    assert.equal(timeline.totals.humanWaitMs, 990000);
    assert.equal(JSON.parse(agRun(fx, ["--json"])).total.activeMs, 20000);
  } finally {
    rmSync(fx.base, { recursive: true, force: true });
  }
});

test("C75-AG a code-shaped word in an error message, and a denial quoted in a result that is no error, are no refusal in any reader", async () => {
  const fx = runFixture();
  try {
    const file = agClaudeSession(fx, "ag-prose", ({ user, assistant, call, result }) => [
      user(0, "go"),
      assistant(5, "m1", [call("e1")]),
      result(6, "e1", "Error: boom SOME-UPPER-CASE-WORDS and SECRET-BODY-MARKER"),
      assistant(10, "m2", [call("q1", "Read")]),
      result(11, "q1", agDenial("GUARD-QUOTED-DOC"), false),
    ]);
    const timeline = agTimeline(file, agEnv(fx));
    assert.deepEqual([timeline.totals.toolCalls, timeline.totals.guardRefusals, timeline.totals.scriptStops, timeline.refusals], [2, 0, 0, {}]);
    const data = JSON.parse(agRun(fx, ["--json"]));
    assert.deepEqual([data.total.toolCalls, data.total.guardRefusals, data.total.scriptStops, data.refusalsByCode], [2, 0, 0, {}]);
  } finally {
    rmSync(fx.base, { recursive: true, force: true });
  }
});

test("C75-AG every reader names the counting rule version c75-ag-v1, in its text and its JSON", async () => {
  const fx = runFixture();
  try {
    const file = agCompactionSession(fx);
    assert.equal(agTimeline(file, agEnv(fx)).countingRule, AG_RULE);
    assert.match(run(["--timeline", file], { env: agEnv(fx) }).stdout, /^Counting rule: c75-ag-v1\b/mu);
    assert.equal(JSON.parse(agRun(fx, ["--json"])).countingRule, AG_RULE);
    assert.match(agRun(fx), /^Counting rule: c75-ag-v1\b/mu);
    const { telemetryRunFacts } = await import("./finish-feature-support.mjs");
    assert.equal(telemetryRunFacts(fx.project, { env: agEnv(fx, { CLAUDE_CODE_SESSION_ID: "ag-none" }) }).countingRule, AG_RULE);
  } finally {
    rmSync(fx.base, { recursive: true, force: true });
  }
});

test("C75-AG (codex) a repeated call id and its repeated output count once; a typed stop and a guard denial are counted apart in --timeline and --run", () => {
  const fx = runFixture();
  try {
    const call = (seconds, id) => ({ timestamp: agAt(seconds), type: "response_item", payload: { type: "function_call", name: "exec_command", call_id: id, arguments: JSON.stringify({ cmd: "node scripts/example.mjs" }) } });
    const output = (seconds, id, text) => ({ timestamp: agAt(seconds), type: "response_item", payload: { type: "function_call_output", call_id: id, output: text } });
    const file = join(fx.env.CODEX_HOME, "sessions", "2026", "09", "rollout-ag.jsonl");
    runWrite(file, [{ type: "session_meta", timestamp: agAt(0), payload: { cwd: fx.project, session_id: "codex-ag" } },
      call(5, "c1"), output(6, "c1", agTyped("ONESHOT-A-B")), call(10, "c2"), output(11, "c2", agDenial("GUARD-PARSE-UNSUPPORTED")),
      call(20, "c1"), output(21, "c1", agTyped("ONESHOT-A-B"))]);
    const timeline = agTimeline(file, agEnv(fx));
    assert.deepEqual([timeline.countingRule, timeline.totals.toolCalls, timeline.totals.guardRefusals, timeline.totals.scriptStops], [AG_RULE, 2, 1, 1]);
    const out = run(["--run", "--root", fx.project, "--runner", "codex", "--json"], { env: agEnv(fx) });
    assert.equal(out.status, 0, out.stderr);
    const data = JSON.parse(out.stdout);
    assert.deepEqual([data.countingRule, data.total.toolCalls, data.total.guardRefusals, data.total.scriptStops], [AG_RULE, 2, 1, 1]);
  } finally {
    rmSync(fx.base, { recursive: true, force: true });
  }
});

// GF16-7: usage-ledger --run without --runner auto-resolves antigravity when .gemini/antigravity-cli/brain has matching sessions.
test("GF16-7: usage-ledger --run omits --runner and auto-resolves antigravity from .gemini/antigravity-cli/brain", () => {
  const fx = runFixture();
  try {
    const convId = "11111111-1111-4111-8111-111111111111";
    const transcript = join(fx.env.HOME, ".gemini", "antigravity-cli", "brain", convId, ".system_generated", "logs", "transcript.jsonl");
    runWrite(transcript, [
      { step_index: 0, source: "USER_EXPLICIT", type: "USER_INPUT", status: "DONE", created_at: "2026-09-01T10:00:00.000Z", content: "start" },
      { step_index: 1, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: "2026-09-01T10:00:05.000Z", input_tokens: 100, output_tokens: 20, cache_read_tokens: 10, model: "gemini-4-hydrogen-high", tool_calls: [{ name: "run_command", args: { CommandLine: "ls" } }] },
      { step_index: 2, source: "MODEL", type: "GENERIC", status: "DONE", created_at: "2026-09-01T10:00:06.000Z", content: `working in ${fx.project}` },
    ]);
    const out = run(["--run", "--root", fx.project, "--json"], { env: fx.env });
    assert.equal(out.status, 0, out.stderr);
    const data = JSON.parse(out.stdout);
    assert.equal(data.runner, "antigravity");
    assert.equal(data.sessionsListed, 1);
    assert.equal(data.total.toolCalls, 1);
  } finally {
    rmSync(fx.base, { recursive: true, force: true });
  }
});

// GF16-15: AskUserQuestion / ask_question intervals are attributed to questionWaitMs (even when no assistant response follows the tool_result in that turn, and on Antigravity steps).
test("GF16-15: AskUserQuestion without trailing assistant response and ask_question in Claude and Antigravity attribute questionWaitMs", () => {
  const claudeNoFollowup = timelineFile([
    claudeUser("2026-08-19T10:00:00.000Z", "build it"),
    claudeCall("2026-08-19T10:00:10.000Z", "msg_1", toolUse("toolu_q", "AskUserQuestion", { questions: [{ question: "Proceed?" }] })),
    claudeUser("2026-08-19T16:18:10.000Z", [toolResult("toolu_q", "User answered: yes")]),
    claudeUser("2026-08-19T16:18:20.000Z", "continue"),
    claudeAssistant("2026-08-19T16:18:30.000Z", "msg_2", { input_tokens: 1, output_tokens: 1 }),
  ]);
  const claudeSnake = timelineFile([
    claudeUser("2026-08-19T10:00:00.000Z", "build it"),
    claudeCall("2026-08-19T10:00:10.000Z", "msg_1", toolUse("toolu_q2", "ask_question", { Question: "Proceed?" })),
    claudeUser("2026-08-19T10:10:10.000Z", [toolResult("toolu_q2", "yes")]),
    claudeAssistant("2026-08-19T10:10:20.000Z", "msg_2", { input_tokens: 1, output_tokens: 1 }),
  ]);
  const agyQuestion = timelineFile([
    { step_index: 0, source: "USER_EXPLICIT", type: "USER_INPUT", status: "DONE", created_at: "2026-08-19T10:00:00.000Z", content: "build it" },
    { step_index: 1, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: "2026-08-19T10:00:10.000Z", input_tokens: 10, output_tokens: 5, cache_read_tokens: 0, tool_calls: [{ name: "ask_question", args: { Question: "Proceed?" } }] },
    { step_index: 2, source: "MODEL", type: "GENERIC", status: "DONE", created_at: "2026-08-19T10:15:10.000Z", content: "yes" },
    { step_index: 3, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: "2026-08-19T10:15:20.000Z", input_tokens: 10, output_tokens: 5, cache_read_tokens: 0, tool_calls: [] },
  ]);
  try {
    const d1 = JSON.parse(run(["--timeline", claudeNoFollowup.file, "--json"]).stdout);
    assert.equal(d1.questionWaitMs, 22680000, "6.3 h AskUserQuestion attributed even if human interrupts right after tool_result");
    const d2 = JSON.parse(run(["--timeline", claudeSnake.file, "--json"]).stdout);
    assert.equal(d2.questionWaitMs, 600000, "ask_question recognized in Claude");
    const d3 = JSON.parse(run(["--timeline", agyQuestion.file, "--json"]).stdout);
    assert.equal(d3.questionWaitMs, 900000, "ask_question recognized in Antigravity steps");
    assert.equal(d3.totals.humanWaitMs, 900000, "counting rule attributes Antigravity ask_question wait to humanWaitMs");
  } finally {
    for (const entry of [claudeNoFollowup, claudeSnake, agyQuestion]) rmSync(entry.dir, { recursive: true, force: true });
  }
});

// GF16-24: per-response/timeline correlation fields (runId, turnIndex, dispatchId, candidateCommit) and explicit cache vs uncached vs parallel-child accounting.
test("GF16-24: timeline correlation fields and run summary separate cacheReadTokens, uncachedInputTokens, outputTokens, and parallelChildUsage", async () => {
  const core = await import("../lib/usage-ledger-core.mjs"), commit = "a".repeat(40), f = timelineFile([{ type: "user", sessionId: "run-123", timestamp: "2026-08-19T10:00:00.000Z", message: { role: "user", content: "go" } }, { type: "assistant", sessionId: "run-123", dispatchId: "c77-w2-agy", candidateCommit: commit, timestamp: "2026-08-19T10:00:05.000Z", message: { id: "m1", model: "claude-sonnet-5", usage: { input_tokens: 120, cache_read_input_tokens: 900, cache_creation_input_tokens: 50, output_tokens: 40 }, content: [{ type: "text", text: "ok" }] } }]);
  try {
    const resp = JSON.parse(run(["--timeline", f.file, "--json"]).stdout).responses[0], s = core.buildRunSummary("codex", { total: 2 }, [{ units: [{ id: "main-1", own: true, role: "main", agentType: null, records: 10, steps: 2, toolCalls: 3, guardRefusals: 0, scriptStops: 0, tokens: { input: 200, output: 50, cacheWrite: 0, cacheRead: 1000 }, activeMs: 1000, grossMs: 2000 }], refusalsByCode: {}, reasons: [], countingRule: core.COUNTING_RULE }, { units: [{ id: "child-1", own: true, role: "goldfish", agentType: "goldfish-deep", records: 5, steps: 1, toolCalls: 2, guardRefusals: 0, scriptStops: 0, tokens: { input: 80, output: 20, cacheWrite: 0, cacheRead: 300 }, activeMs: 500, grossMs: 1000 }], refusalsByCode: {}, reasons: [], countingRule: core.COUNTING_RULE }]);
    assert.deepEqual({ r: resp.runId, t: resp.turnIndex, d: resp.dispatchId, c: resp.candidateCommit, u: resp.usage.uncachedInputTokens, cr: resp.usage.cacheReadTokens, o: resp.usage.outputTokens }, { r: "run-123", t: 1, d: "c77-w2-agy", c: commit, u: 120, cr: 900, o: 40 });
    assert.deepEqual(s.tokenBreakdown, { uncachedInputTokens: 0, cacheReadTokens: 1300, cacheWriteTokens: 0, outputTokens: 70 });
    assert.deepEqual(s.parallelChildUsage, { sessions: 1, records: 5, steps: 1, toolCalls: 2, uncachedInputTokens: 0, cacheReadTokens: 300, cacheWriteTokens: 0, outputTokens: 20, activeMs: 500, grossMs: 1000 });
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});

// GF17-1b (AC-264): buildRunSummary must never claim "complete" on host-only totals when child roles are expected or dispatches exist with 0 child token sessions.
test("GF17-1b: buildRunSummary reports partial completeness when child roles are expected or dispatches have 0 child token sessions", async () => {
  const core = await import("../lib/usage-ledger-core.mjs");
  const mainEntry = { units: [{ id: "main-1", own: true, role: "main", agentType: null, records: 10, steps: 2, toolCalls: 3, guardRefusals: 0, scriptStops: 0, tokens: { input: 200, output: 50, cacheWrite: 0, cacheRead: 1000 }, activeMs: 1000, grossMs: 2000 }], refusalsByCode: {}, reasons: [], countingRule: core.COUNTING_RULE };
  const expectedOnly = core.buildRunSummary("codex", { total: 1, expectedChildRoles: true }, [mainEntry]);
  assert.equal(expectedOnly.completeness, "partial");
  assert.ok(expectedOnly.incompleteReasons.includes("child-tokens-unobserved"), JSON.stringify(expectedOnly.incompleteReasons));

  const dispatchesOnly = core.buildRunSummary("codex", { total: 1, observedDispatches: 2 }, [mainEntry]);
  assert.equal(dispatchesOnly.completeness, "partial");
  assert.ok(dispatchesOnly.incompleteReasons.includes("child-tokens-unobserved"), JSON.stringify(dispatchesOnly.incompleteReasons));

  const childNoTokens = core.buildRunSummary("codex", { total: 2 }, [mainEntry, { units: [{ id: "child-1", own: true, role: "goldfish", agentType: "goldfish-deep", records: 4, steps: null, toolCalls: 1, guardRefusals: 0, scriptStops: 0, tokens: null, activeMs: 300, grossMs: 500 }], refusalsByCode: {}, reasons: [], countingRule: core.COUNTING_RULE }]);
  assert.equal(childNoTokens.completeness, "partial");
  assert.ok(childNoTokens.incompleteReasons.includes("child-tokens-unobserved"), JSON.stringify(childNoTokens.incompleteReasons));
});

test("CLD17-7: usage-ledger surfaces idleMs (>10m gaps) in waitClasses and Wait classes: output", () => {
  const fx = runFixture();
  try {
    const file = agClaudeSession(fx, "cld17-7-idle", ({ user, assistant, call, result }) => [
      user(0, "go"),
      assistant(10, "m1", [call("t1")]),
      result(1210, "t1", "ok", false),
      assistant(1220, "m2", [{ type: "text", text: "done" }]),
    ]);
    const timeline = agTimeline(file, agEnv(fx));
    assert.equal(timeline.totals.grossMs, 1220000);
    assert.equal(timeline.totals.netMs, 20000);
    assert.equal(timeline.totals.humanWaitMs, 0);
    assert.equal(timeline.waitClasses.idleMs, 1200000);
    assert.equal(timeline.totals.grossMs, timeline.totals.netMs + timeline.totals.humanWaitMs + timeline.waitClasses.idleMs);
    const rendered = run(["--timeline", file], { env: agEnv(fx) }).stdout;
    assert.match(rendered, /Wait classes:[^\n]*\| idle \(>10m\) 1200\.0 s/u);
  } finally {
    rmSync(fx.base, { recursive: true, force: true });
  }
});

test("MAC18-10 --run (antigravity): a single-session run without recorded child subagents still keeps antigravity-child-sessions-not-recorded", () => {
  const fx = runFixture();
  try {
    const brain = join(fx.env.HOME, ".gemini", "antigravity", "brain");
    const mainId = "44444444-4444-4444-8444-444444444444";
    const rows = [
      { step_index: 0, source: "USER_EXPLICIT", type: "USER_INPUT", status: "DONE", created_at: runStamp("10:00:00"), content: "start" },
      agyStep(1, runStamp("10:00:02"), "PLANNER_RESPONSE", { input_tokens: 10, output_tokens: 2, cache_read_tokens: 1, model: "gemini-3.8-flash-medium" }),
      agyStep(2, runStamp("10:00:03"), "GENERIC", { content: `in ${fx.project}` }),
    ];
    runWrite(join(brain, mainId, ".system_generated", "logs", "transcript.jsonl"), rows);
    const result = run(["--run", "--root", fx.project, "--runner", "antigravity", "--json"], { env: { ...fx.env, USERPROFILE: fx.env.HOME, USER: "someone-else-entirely", USERNAME: "someone-else-entirely" } });
    assert.equal(result.status, 0, result.stderr);
    const data = JSON.parse(result.stdout);
    assert.equal(data.completeness, "partial");
    assert.ok(data.incompleteReasons.includes("antigravity-child-sessions-not-recorded"), JSON.stringify(data.incompleteReasons));
  } finally {
    rmSync(fx.base, { recursive: true, force: true });
  }
});

test("C86-W2 (antigravity): countingFacts and --timeline count Hardening Layer bootstrap and git-guard Rule ID refusals consistently and ignore prose", async () => {
  const { countingFacts, classifyResult } = await import("../lib/usage-counting-rule.mjs");
  const records = [
    { step_index: 0, source: "USER_EXPLICIT", type: "USER_INPUT", status: "DONE", created_at: runStamp("10:00:00"), content: "go" },
    agyStep(1, runStamp("10:00:02"), "PLANNER_RESPONSE", {
      input_tokens: 10, output_tokens: 2, cache_read_tokens: 1, model: "gemini-3.8-flash-medium",
      tool_calls: [{ name: "run_command" }, { name: "run_command" }, { name: "run_command" }, { name: "read_file" }],
    }),
    agyStep(2, runStamp("10:00:03"), "GENERIC", { error: "PreToolUse:Bash hook error: BLOCKED (guard-lifecycle-ready, plugin pipeline-core): GUARD-LIFECYCLE-NOT-READY: refused" }),
    agyStep(3, runStamp("10:00:04"), "GENERIC", { error: "BLOCKED (git-guard, plugin pipeline-core): missing dispatch trailer\nRule ID: GIT-03-DISPATCH-MISSING" }),
    agyStep(4, runStamp("10:00:05"), "GENERIC", { error: "BLOCKED (Hardening Layer): Mandatory Session Bootstrap. You must execute 'pipeline-start' before performing any implementation work in this session." }),
    agyStep(5, runStamp("10:00:06"), "GENERIC", { content: "prose mentioning GIT-03-DISPATCH-MISSING, GG-17, Rule ID: GS-10, and Mandatory Session Bootstrap" }),
  ];
  const facts = countingFacts("antigravity", records);
  assert.equal(facts.toolCalls, 4);
  assert.equal(facts.guardRefusals, 3);
  assert.equal(facts.scriptStops, 0);
  assert.deepEqual(facts.refusalsByCode, {
    "GIT-03-DISPATCH-MISSING": 1,
    "GUARD-LIFECYCLE-NOT-READY": 1,
    "MANDATORY-SESSION-BOOTSTRAP": 1,
  });
  assert.deepEqual(classifyResult("BLOCKED (git-guard, plugin pipeline-core): force push\nRule ID: GG-17", false), { kind: "guard", code: "GG-17" });
  assert.deepEqual(classifyResult("BLOCKED (guard-gate-strength, plugin pipeline-core): protected\nRule ID: GS-10", false), { kind: "guard", code: "GS-10" });
  assert.deepEqual(classifyResult("BLOCKED (git-guard GIT-01, plugin pipeline-core): invalid type.\nCodes: GIT-01-UNKNOWN-TYPE.", false), { kind: "guard", code: "GIT-01-UNKNOWN-TYPE" });
  assert.equal(classifyResult("prose mentioning Rule ID: GG-17 and Mandatory Session Bootstrap", false), null);
  const fx = runFixture();
  try {
    const file = join(fx.base, "agy-c86-w2.jsonl");
    runWrite(file, records);
    const timeline = agTimeline(file, agEnv(fx));
    assert.deepEqual([timeline.totals.toolCalls, timeline.totals.guardRefusals, timeline.totals.scriptStops], [4, 3, 0]);
    assert.deepEqual(timeline.refusals, {
      "GIT-03-DISPATCH-MISSING": 1,
      "GUARD-LIFECYCLE-NOT-READY": 1,
      "MANDATORY-SESSION-BOOTSTRAP": 1,
    });
  } finally {
    rmSync(fx.base, { recursive: true, force: true });
  }
});

test("C87-W6B (codex): runUnitsOfDigest consumes child.usage tokens and buildRunSummary clears child-session-details-not-in-audit when covered by ownIds or tokens, leaving Claude untouched", async () => {
  const { buildRunSummary, runUnitsOfDigest, COUNTING_RULE } = await import("../lib/usage-ledger-core.mjs");
  const childUsage = { status: "available", source: "codex-token-count-total", observations: 1, counters: { input_tokens: 400, cached_input_tokens: 150, output_tokens: 80, reasoning_output_tokens: 10, total_tokens: 480 } };
  const parentUsage = { status: "available", source: "codex-token-count-total", observations: 1, counters: { input_tokens: 1000, cached_input_tokens: 500, output_tokens: 200, reasoning_output_tokens: 20, total_tokens: 1200 } };
  const mkDigest = (id, childSessions, usage = parentUsage) => ({
    status: "available", sessionId: id,
    summary: { recordCount: 4, toolCallCount: 2, toolsByName: {}, refusalsByCode: {}, firstTimestamp: runStamp("09:00:00"), lastTimestamp: runStamp("09:00:10"), completeness: "complete", incompleteReasons: [], usage, childSessions, counting: { countingRule: COUNTING_RULE, toolCalls: 2, guardRefusals: 0, scriptStops: 0, refusalsByCode: {}, netMs: 5000, humanWaitMs: 0, idleMs: 0, wallMs: 10000 } },
    records: [],
  });
  const codexUnits = runUnitsOfDigest("codex", mkDigest("codex-main", [{ childId: "codex-c1", agentType: "goldfish-implementor", recordCount: 3, firstTimestamp: runStamp("09:00:01"), lastTimestamp: runStamp("09:00:05"), usage: childUsage }]), 100);
  assert.deepEqual(codexUnits.units[1].tokens, { input: 400, output: 80, cacheWrite: null, cacheRead: 150 });
  const coveredByUsage = buildRunSummary("codex", { total: 1 }, [codexUnits]);
  assert.equal(coveredByUsage.completeness, "complete", JSON.stringify(coveredByUsage.incompleteReasons));
  assert.deepEqual(coveredByUsage.incompleteReasons, []);
  assert.deepEqual(coveredByUsage.total.tokens, { input: 1400, output: 280, cacheWrite: null, cacheRead: 650 });
  assert.deepEqual(coveredByUsage.parallelChildUsage, { sessions: 1, records: 3, steps: null, toolCalls: null, uncachedInputTokens: 250, cacheReadTokens: 150, cacheWriteTokens: null, outputTokens: 80, activeMs: null, grossMs: 4000 });

  const parentMissingChildUsage = runUnitsOfDigest("codex", mkDigest("codex-main", [{ childId: "codex-c2", agentType: "goldfish-deep", recordCount: 3, firstTimestamp: runStamp("09:00:01"), lastTimestamp: runStamp("09:00:05"), usage: { status: "unavailable" } }]), 100);
  const childOwn = runUnitsOfDigest("codex", { ...mkDigest("codex-c2", []), summary: { ...mkDigest("codex-c2", []).summary, sessionRole: { child: true, agentType: "goldfish-deep" }, usage: childUsage } }, 100);
  const coveredByOwn = buildRunSummary("codex", { total: 2 }, [parentMissingChildUsage, childOwn]);
  assert.equal(coveredByOwn.completeness, "complete", JSON.stringify(coveredByOwn.incompleteReasons));
  assert.deepEqual(coveredByOwn.incompleteReasons, []);

  const uncovered = buildRunSummary("codex", { total: 1 }, [parentMissingChildUsage]);
  assert.equal(uncovered.completeness, "partial");
  assert.ok(uncovered.incompleteReasons.includes("child-session-details-not-in-audit"), JSON.stringify(uncovered.incompleteReasons));
  assert.ok(uncovered.incompleteReasons.includes("child-tokens-unobserved"), JSON.stringify(uncovered.incompleteReasons));

  const claudeUnits = runUnitsOfDigest("claude", mkDigest("claude-main", [{ childId: "claude-c1", agentType: "goldfish-deep", recordCount: 3, firstTimestamp: runStamp("09:00:01"), lastTimestamp: runStamp("09:00:05"), usage: childUsage }]), 100);
  assert.equal(claudeUnits.units[1].tokens, null, "Claude own:false child units keep tokens: null");
  assert.ok(claudeUnits.reasons.includes("child-session-details-not-in-audit"));
});

test("C87-W6B (codex --run): end-to-end child rollout with token_count aggregates child tokens once and clears spurious child-session-details-not-in-audit", () => {
  const fx = runFixture();
  try {
    const directory = join(fx.env.CODEX_HOME, "sessions", "2026", "09");
    const call = (clock, id) => ({ timestamp: runStamp(clock), type: "response_item", payload: { type: "function_call", name: "exec_command", call_id: id, arguments: SECRET_MARKER } });
    const rollout = (name, sessionId, clock, records, extra = {}) => runWrite(join(directory, name), [{ type: "session_meta", timestamp: runStamp(clock), payload: { cwd: fx.project, session_id: sessionId, ...extra } }, ...records]);
    const spawned = (role) => ({ source: { subagent: { thread_spawn: { parent_thread_id: "codex-main", depth: 1, ...(role === null ? {} : { agent_role: role }) } } } });
    rollout("rollout-main.jsonl", "codex-main", "10:00:00", [call("10:00:05", "c1"), codexTokenCount(runStamp("10:00:10"), codexCounters(1000, 400, 100))]);
    rollout("rollout-gf.jsonl", "codex-gf", "10:01:00", [call("10:01:05", "c2"), codexTokenCount(runStamp("10:01:10"), codexCounters(500, 200, 50))], spawned("goldfish-implementor"));
    const result = run(["--run", "--root", fx.project, "--runner", "codex", "--json"], { env: { ...fx.env, USER: "someone-else-entirely", USERNAME: "someone-else-entirely" } });
    assert.equal(result.status, 0, result.stderr);
    const data = JSON.parse(result.stdout);
    assert.equal(data.completeness, "complete", JSON.stringify(data.incompleteReasons));
    assert.deepEqual(data.incompleteReasons, []);
    assert.deepEqual(data.total.tokens, { input: 1500, output: 150, cacheWrite: null, cacheRead: 600 });
    assert.deepEqual(data.parallelChildUsage, { sessions: 1, records: 3, steps: null, toolCalls: 1, uncachedInputTokens: 300, cacheReadTokens: 200, cacheWriteTokens: null, outputTokens: 50, activeMs: 10000, grossMs: 10000 });
  } finally {
    rmSync(fx.base, { recursive: true, force: true });
  }
});

test("C90-5a: hookDenialCode extracts GG-21 and multi-line GIT-03-MARKER-MISSING from guard-git and commit-msg refusals", async () => {
  const { hookDenialCode } = await import("../lib/usage-ledger-core.mjs");
  assert.equal(
    hookDenialCode("BLOCKED (git-guard GG-21, plugin pipeline-core): recursive delete outside safe target.\nRule origin: recursive-delete-policy.mjs"),
    "GG-21",
  );
  const longDetail = `no exact \`AI-Assisted: true\` entry in the final Git trailer block; ${"padding ".repeat(60)}end`;
  assert.ok(longDetail.length > 400);
  assert.equal(
    hookDenialCode(
      `BLOCKED (git-guard GIT-03, plugin pipeline-core): this commit message carries ${longDetail}.\nCodes: GIT-03-MARKER-MISSING. Inspected: -m.\nguardrails/git.md GIT-03: anonymous marker only.`,
    ),
    "GIT-03-MARKER-MISSING",
  );
  assert.equal(
    hookDenialCode("BLOCKED (git-guard GIT-03, plugin pipeline-core): this commit message carries no details."),
    "GIT-03",
  );
  assert.equal(
    hookDenialCode(
      "BLOCKED (agent-pipeline commit-msg): commit message violates GIT-03.\n  - GIT-03-MARKER-MISSING: no exact `AI-Assisted: true` entry in the final Git trailer block.",
    ),
    "GIT-03-MARKER-MISSING",
  );
});

test("C90-5b: runner-own-session-audit refusalCounts counts both GG-21 and multi-line GIT-03-MARKER-MISSING refusals", async () => {
  const { auditCurrentRunnerSession } = await import("../lib/runner-own-session-audit.mjs");
  const base = realpathSync(mkdtempSync(join(tmpdir(), "c90-5b-audit-")));
  const envKeys = ["CODEX_SESSION_ID", "CODEX_THREAD_ID", "CODEX_HOME"];
  const saved = Object.fromEntries(envKeys.map((k) => [k, process.env[k]]));
  try {
    const project = join(base, "project");
    const codexHome = join(base, "codex-home");
    const sessDir = join(codexHome, "sessions", "2026", "12");
    mkdirSync(project, { recursive: true });
    mkdirSync(sessDir, { recursive: true });
    const sessionId = "c905b-session-001";
    const longDetail = `no exact \`AI-Assisted: true\` entry; ${"padding ".repeat(60)}end`;
    const rows = [
      { type: "session_meta", timestamp: "2026-12-10T10:00:00.000Z", payload: { id: sessionId, cwd: project } },
      { type: "response_item", timestamp: "2026-12-10T10:00:01.000Z", payload: { type: "function_call", name: "exec_command", call_id: "c1", arguments: "{\"cmd\":\"rm -rf foo\"}" } },
      { type: "response_item", timestamp: "2026-12-10T10:00:02.000Z", payload: { type: "function_call_output", call_id: "c1", output: "BLOCKED (git-guard GG-21, plugin pipeline-core): recursive delete is refused." } },
      { type: "response_item", timestamp: "2026-12-10T10:00:03.000Z", payload: { type: "function_call", name: "exec_command", call_id: "c2", arguments: "{\"cmd\":\"git commit -m wip\"}" } },
      { type: "response_item", timestamp: "2026-12-10T10:00:04.000Z", payload: { type: "function_call_output", call_id: "c2", output: `BLOCKED (git-guard GIT-03, plugin pipeline-core): this commit message carries ${longDetail}.\nCodes: GIT-03-MARKER-MISSING. Inspected: -m.` } },
      { type: "response_item", timestamp: "2026-12-10T10:00:05.000Z", payload: { type: "function_call", name: "exec_command", call_id: "c3", arguments: "{\"cmd\":\"git commit -m wip\"}" } },
      { type: "response_item", timestamp: "2026-12-10T10:00:06.000Z", payload: { type: "function_call_output", call_id: "c3", output: "BLOCKED (agent-pipeline commit-msg): commit message violates GIT-03.\n  - GIT-03-MARKER-MISSING: missing trailer." } },
    ];
    writeFileSync(join(sessDir, "rollout.jsonl"), rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
    for (const k of envKeys) delete process.env[k];
    process.env.CODEX_SESSION_ID = sessionId;
    process.env.CODEX_HOME = codexHome;
    const out = auditCurrentRunnerSession({ rootDir: project, runner: "codex", metadataConsent: "approved" });
    assert.equal(out.status, "available", JSON.stringify(out));
    assert.deepEqual(out.segments[0].forensics.refusalCounts, {
      "GG-21": 1,
      "GIT-03-MARKER-MISSING": 2,
    });
  } finally {
    for (const k of envKeys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    rmSync(base, { recursive: true, force: true });
  }
});

test("C91-4a: non-guard tool error result carrying CM1-W-2026 is not counted as a refusal code while Pipeline/Guard codes stay counted", () => {
  const { dir, file } = timelineFile([
    claudeUser("2026-08-19T10:00:00.000Z", "go"),
    claudeAssistant("2026-08-19T10:00:05.000Z", "m1", { input_tokens: 1, output_tokens: 1 }, [
      toolUse("tu_prod", "Bash", { command: "npm test" }),
      toolUse("tu_guard", "Bash", { command: "ls" }),
      toolUse("tu_gg", "Bash", { command: "git reset --hard" }),
      toolUse("tu_git", "Bash", { command: "git commit -m wip" }),
      toolUse("tu_one", "Bash", { command: "node finish.mjs" }),
      toolUse("tu_hgo", "Bash", { command: "node override.mjs" }),
    ]),
    claudeUser("2026-08-19T10:00:06.000Z", [
      toolResult("tu_prod", "Error: module build failed with CM1-W-2026 in widget", { is_error: true }),
      toolResult("tu_guard", "GUARD-PARSE-UNSUPPORTED: unsupported shell operator", { is_error: true }),
      toolResult("tu_gg", "GG-21: recursive delete blocked", { is_error: true }),
      toolResult("tu_git", "GIT-03-MARKER-MISSING: missing trailer", { is_error: true }),
      toolResult("tu_one", "ONESHOT-VERIFY-RED: verify suite failed", { is_error: true }),
      toolResult("tu_hgo", "HGO-REQUEST-MISSING: request file missing", { is_error: true }),
    ]),
    claudeAssistant("2026-08-19T10:00:10.000Z", "m2", { input_tokens: 1, output_tokens: 1 }),
  ]);
  try {
    const data = timelineJson(file);
    assert.equal(Object.hasOwn(data.refusals, "CM1-W-2026"), false, "consumer code CM1-W-2026 must not be counted in refusals");
    assert.deepEqual(
      data.toolResults.refusalCodes.map((entry) => entry.name).sort(),
      ["GG-21", "GIT-03-MARKER-MISSING", "GUARD-PARSE-UNSUPPORTED", "HGO-REQUEST-MISSING", "ONESHOT-VERIFY-RED"],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("C93-W2-5 (GAP-6): Codex uncachedInputTokens subtracts cached_input_tokens in buildTimeline and buildRunSummary while preserving raw total.tokens.input and leaving Claude/Antigravity unchanged", async () => {
  const core = await import("../lib/usage-ledger-core.mjs");
  const codexRecords = [
    { type: "session_meta", timestamp: "2026-12-10T10:00:00.000Z", payload: { id: "s-codex", cwd: "/tmp/p" } },
    { type: "event_msg", timestamp: "2026-12-10T10:00:01.000Z", payload: { type: "user_message", message: "go" } },
    {
      type: "event_msg",
      timestamp: "2026-12-10T10:00:02.000Z",
      payload: {
        type: "token_count",
        info: {
          last_token_usage: { input_tokens: 1000, cached_input_tokens: 400, output_tokens: 100 },
          total_token_usage: { input_tokens: 1000, cached_input_tokens: 400, output_tokens: 100 },
        },
      },
    },
    {
      type: "event_msg",
      timestamp: "2026-12-10T10:00:03.000Z",
      payload: {
        type: "token_count",
        info: {
          last_token_usage: { input_tokens: 50, cached_input_tokens: 200, output_tokens: 10 },
          total_token_usage: { input_tokens: 1050, cached_input_tokens: 600, output_tokens: 110 },
        },
      },
    },
    {
      type: "event_msg",
      timestamp: "2026-12-10T10:00:04.000Z",
      payload: {
        type: "token_count",
        info: {
          last_token_usage: { input_tokens: 120, output_tokens: 20 },
          total_token_usage: { input_tokens: 1170, cached_input_tokens: 600, output_tokens: 130 },
        },
      },
    },
  ];
  const codexTimeline = core.buildTimeline("codex", codexRecords, "main", 0);
  assert.deepEqual(codexTimeline.responses.map((r) => r.usage), [
    { inputTokens: 1000, uncachedInputTokens: 600, outputTokens: 100, cacheWriteTokens: null, cacheReadTokens: 400 },
    { inputTokens: 50, uncachedInputTokens: 0, outputTokens: 10, cacheWriteTokens: null, cacheReadTokens: 200 },
    { inputTokens: 120, uncachedInputTokens: 120, outputTokens: 20, cacheWriteTokens: null, cacheReadTokens: null },
  ]);

  const claudeRecords = [
    claudeUser("2026-08-19T10:00:00.000Z", "go"),
    claudeAssistant("2026-08-19T10:00:05.000Z", "m1", { input_tokens: 1000, cache_read_input_tokens: 400, cache_creation_input_tokens: 50, output_tokens: 100 }),
  ];
  const claudeTimeline = core.buildTimeline("claude", claudeRecords, "main", 0);
  assert.equal(claudeTimeline.responses[0].usage.inputTokens, 1000);
  assert.equal(claudeTimeline.responses[0].usage.uncachedInputTokens, 1000);

  const agyRecords = [
    { step_index: 0, source: "USER_EXPLICIT", type: "USER_INPUT", status: "DONE", created_at: "2026-08-19T10:00:00.000Z", content: "go" },
    { step_index: 1, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: "2026-08-19T10:00:05.000Z", input_tokens: 1000, output_tokens: 100, cache_read_tokens: 400, tool_calls: [] },
  ];
  const agyTimeline = core.buildTimeline("antigravity-steps", agyRecords, "main", 0);
  assert.equal(agyTimeline.responses[0].usage.inputTokens, 1000);
  assert.equal(agyTimeline.responses[0].usage.uncachedInputTokens, 1000);

  const mkEntry = (id, role, tokens) => ({
    units: [{ id, own: true, role, agentType: role === "main" ? null : "goldfish-implementor", records: 5, steps: 1, toolCalls: 1, guardRefusals: 0, scriptStops: 0, tokens, activeMs: 1000, grossMs: 1000 }],
    refusalsByCode: {},
    reasons: [],
    countingRule: core.COUNTING_RULE,
  });
  const codexSummary = core.buildRunSummary("codex", { total: 2 }, [
    mkEntry("main-1", "main", { input: 1000, output: 100, cacheWrite: null, cacheRead: 400 }),
    mkEntry("child-1", "goldfish", { input: 500, output: 50, cacheWrite: null, cacheRead: 200 }),
  ]);
  assert.deepEqual(codexSummary.total.tokens, { input: 1500, output: 150, cacheWrite: null, cacheRead: 600 });
  assert.deepEqual(codexSummary.tokenBreakdown, { uncachedInputTokens: 900, cacheReadTokens: 600, cacheWriteTokens: null, outputTokens: 150 });
  assert.deepEqual(codexSummary.parallelChildUsage, { sessions: 1, records: 5, steps: 1, toolCalls: 1, uncachedInputTokens: 300, cacheReadTokens: 200, cacheWriteTokens: null, outputTokens: 50, activeMs: 1000, grossMs: 1000 });

  const codexClamped = core.buildRunSummary("codex", { total: 1 }, [
    mkEntry("main-1", "main", { input: 100, output: 10, cacheWrite: null, cacheRead: 300 }),
  ]);
  assert.equal(codexClamped.total.tokens.input, 100);
  assert.equal(codexClamped.tokenBreakdown.uncachedInputTokens, 0);

  const codexNullCache = core.buildRunSummary("codex", { total: 1 }, [
    mkEntry("main-1", "main", { input: 250, output: 10, cacheWrite: null, cacheRead: null }),
  ]);
  assert.equal(codexNullCache.tokenBreakdown.uncachedInputTokens, 250);

  const claudeSummary = core.buildRunSummary("claude", { total: 2 }, [
    mkEntry("main-1", "main", { input: 1000, output: 100, cacheWrite: 50, cacheRead: 400 }),
    mkEntry("child-1", "goldfish", { input: 500, output: 50, cacheWrite: 10, cacheRead: 200 }),
  ]);
  assert.equal(claudeSummary.tokenBreakdown.uncachedInputTokens, 1500);
  assert.equal(claudeSummary.parallelChildUsage.uncachedInputTokens, 500);

  const agySummary = core.buildRunSummary("antigravity", { total: 1 }, [
    mkEntry("main-1", "main", { input: 1000, output: 100, cacheWrite: null, cacheRead: 400 }),
  ]);
  assert.equal(agySummary.tokenBreakdown.uncachedInputTokens, 1000);
});

test("C101-D2 (claude --run): end-to-end child subagents with claude-assistant-message-usage populate child tokens/steps without double-counting and clear false incomplete reasons, while unmeasured children stay partial", () => {
  const writeTree = (fx, includeMissingChildUsage) => {
    const directory = join(fx.env.CLAUDE_CONFIG_DIR, "projects", fx.project.replace(/[^A-Za-z0-9]/gu, "-"));
    const row = (sessionId, timestamp, message, extra = {}) => ({ sessionId, cwd: fx.project, timestamp, ...message, ...extra });
    const assistant = (sessionId, timestamp, id, usage, content = []) => row(sessionId, timestamp, { type: "assistant", message: { id, role: "assistant", model: "claude-sonnet-5-5", ...(usage ? { usage } : {}), content } });
    const user = (sessionId, timestamp, content) => row(sessionId, timestamp, { type: "user", message: { role: "user", content } });
    const call = (id, name) => ({ type: "tool_use", id, name, input: { command: SECRET_MARKER } });
    const result = (id) => [{ type: "tool_result", tool_use_id: id, is_error: false, content: "ok" }];
    runWrite(join(directory, "sess-main-1.jsonl"), [
      user("sess-main-1", runStamp("09:00:00"), "start"),
      assistant("sess-main-1", runStamp("09:00:10"), "m1", { input_tokens: 100, output_tokens: 20, cache_creation_input_tokens: 200, cache_read_input_tokens: 500 }, [call("tu1", "Read")]),
      user("sess-main-1", runStamp("09:00:12"), result("tu1")),
      assistant("sess-main-1", runStamp("09:00:40"), "m2", { input_tokens: 50, output_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 300 }),
    ]);
    const children = join(directory, "sess-main-1", "subagents");
    runWrite(join(children, "agent-g1.jsonl"), [
      row("sess-main-1", runStamp("09:00:15"), { type: "user", agentId: "g1", message: { role: "user", content: "implement" } }, { isSidechain: true }),
      row("sess-main-1", runStamp("09:00:20"), { type: "assistant", agentId: "g1", message: { id: "g1-m1", role: "assistant", model: "claude-sonnet-5-5", usage: { input_tokens: 40, output_tokens: 8, cache_creation_input_tokens: 50, cache_read_input_tokens: 100 }, content: [call("g1-tu1", "Read")] } }, { isSidechain: true }),
      row("sess-main-1", runStamp("09:00:22"), { type: "user", agentId: "g1", message: { role: "user", content: result("g1-tu1") } }, { isSidechain: true }),
      row("sess-main-1", runStamp("09:00:25"), { type: "assistant", agentId: "g1", message: { id: "g1-m2", role: "assistant", model: "claude-sonnet-5-5", usage: { input_tokens: 30, output_tokens: 7, cache_creation_input_tokens: 0, cache_read_input_tokens: 120 }, content: [] } }, { isSidechain: true }),
    ]);
    writeFileSync(join(children, "agent-g1.meta.json"), JSON.stringify({ agentType: "pipeline-core:goldfish-deep" }));
    runWrite(join(children, "agent-c1.jsonl"), [
      row("sess-main-1", runStamp("09:00:28"), { type: "user", agentId: "c1", message: { role: "user", content: "review" } }, { isSidechain: true }),
      row("sess-main-1", runStamp("09:00:35"), { type: "assistant", agentId: "c1", message: { id: "c1-m1", role: "assistant", model: "claude-sonnet-5-5", ...(includeMissingChildUsage ? {} : { usage: { input_tokens: 60, output_tokens: 12, cache_creation_input_tokens: 10, cache_read_input_tokens: 80 } }), content: [] } }, { isSidechain: true }),
    ]);
    writeFileSync(join(children, "agent-c1.meta.json"), JSON.stringify({ agentType: "critic" }));
  };

  const fullFx = runFixture();
  try {
    writeTree(fullFx, false);
    const result = run(["--run", "--root", fullFx.project, "--runner", "claude", "--json"], { env: { ...fullFx.env, USER: "someone-else-entirely", USERNAME: "someone-else-entirely" } });
    assert.equal(result.status, 0, result.stderr);
    const data = JSON.parse(result.stdout);
    const roles = runRoles(data);
    assert.equal(data.completeness, "complete", JSON.stringify(data.incompleteReasons));
    assert.deepEqual(data.incompleteReasons, []);
    assert.deepEqual(roles.main, { role: "main", sessions: 1, records: 4, steps: 2, toolCalls: 1, guardRefusals: 0, scriptStops: 0, tokens: { input: 150, output: 30, cacheWrite: 200, cacheRead: 800 }, activeMs: 40000, grossMs: 40000 });
    assert.deepEqual(roles.goldfish, { role: "goldfish", sessions: 1, records: 4, steps: 2, toolCalls: null, guardRefusals: null, scriptStops: null, tokens: { input: 70, output: 15, cacheWrite: 50, cacheRead: 220 }, activeMs: null, grossMs: 10000 });
    assert.deepEqual(roles.critic, { role: "critic", sessions: 1, records: 2, steps: 1, toolCalls: null, guardRefusals: null, scriptStops: null, tokens: { input: 60, output: 12, cacheWrite: 10, cacheRead: 80 }, activeMs: null, grossMs: 7000 });
    assert.deepEqual(data.total.tokens, { input: 280, output: 57, cacheWrite: 260, cacheRead: 1100 });
    assert.equal(data.total.steps, 5);
    assert.equal(data.total.toolCalls, 1);
    assert.equal(data.total.activeMs, 40000);
    assert.deepEqual(data.parallelChildUsage, { sessions: 2, records: 6, steps: 3, toolCalls: null, uncachedInputTokens: 130, cacheReadTokens: 300, cacheWriteTokens: 60, outputTokens: 27, activeMs: null, grossMs: 17000 });
  } finally {
    rmSync(fullFx.base, { recursive: true, force: true });
  }

  const partialFx = runFixture();
  try {
    writeTree(partialFx, true);
    const result = run(["--run", "--root", partialFx.project, "--runner", "claude", "--json"], { env: { ...partialFx.env, USER: "someone-else-entirely", USERNAME: "someone-else-entirely" } });
    assert.equal(result.status, 0, result.stderr);
    const data = JSON.parse(result.stdout);
    const roles = runRoles(data);
    assert.equal(data.completeness, "partial");
    assert.ok(data.incompleteReasons.includes("child-session-details-not-in-audit"), JSON.stringify(data.incompleteReasons));
    assert.ok(data.incompleteReasons.includes("child-tokens-unobserved"), JSON.stringify(data.incompleteReasons));
    assert.deepEqual(roles.goldfish.tokens, { input: 70, output: 15, cacheWrite: 50, cacheRead: 220 });
    assert.equal(roles.goldfish.steps, 2);
    assert.equal(roles.critic.tokens, null);
    assert.equal(roles.critic.steps, null);
  } finally {
    rmSync(partialFx.base, { recursive: true, force: true });
  }
});

test("C102-W4: --run supports --since, --until, and repeatable --session filters and rejects invalid timestamps/ranges/session IDs without leaking paths", () => {
  const fx = runFixture();
  try {
    runClaudeProject(fx);
    const env = agEnv(fx);

    const sinceMain = run(["--run", "--root", fx.project, "--runner", "claude", "--since", "2026-09-01T08:30:00Z", "--json"], { env });
    assert.equal(sinceMain.status, 0, sinceMain.stderr);
    const dSince = JSON.parse(sinceMain.stdout);
    assert.equal(runRoles(dSince).main.sessions, 1);
    assert.equal(dSince.total.toolCalls, 2);
    assert.deepEqual(dSince.refusalsByCode, { "GUARD-OPERATOR-UNAPPROVED": 1 });

    const untilPrior = run(["--run", "--root", fx.project, "--runner", "claude", "--until", "2026-09-01T08:30:00Z", "--json"], { env });
    assert.equal(untilPrior.status, 0, untilPrior.stderr);
    const dUntil = JSON.parse(untilPrior.stdout);
    assert.equal(runRoles(dUntil).main.sessions, 1);
    assert.equal(dUntil.total.toolCalls, 1);
    assert.deepEqual(dUntil.refusalsByCode, { "GUARD-READ-COMMAND-UNSUPPORTED": 1 });

    const emptyRange = run(["--run", "--root", fx.project, "--runner", "claude", "--since", "2026-09-01T11:00:00Z", "--json"], { env });
    assert.equal(emptyRange.status, 0, emptyRange.stderr);
    assert.equal(JSON.parse(emptyRange.stdout).total.sessions, 0);

    const oneSess = run(["--run", "--root", fx.project, "--runner", "claude", "--session", "sess-prior-2", "--json"], { env });
    assert.equal(oneSess.status, 0, oneSess.stderr);
    assert.equal(JSON.parse(oneSess.stdout).total.sessions, 1);
    assert.deepEqual(JSON.parse(oneSess.stdout).refusalsByCode, { "GUARD-READ-COMMAND-UNSUPPORTED": 1 });

    const twoSess = run(["--run", "--root", fx.project, "--runner", "claude", "--session", "sess-prior-2", "--session", "sess-main-1", "--json"], { env });
    assert.equal(twoSess.status, 0, twoSess.stderr);
    assert.equal(JSON.parse(twoSess.stdout).total.sessions, 6);

    const combined = run(["--run", "--root", fx.project, "--runner", "claude", "--session", "sess-prior-2", "--session", "sess-main-1", "--since", "2026-09-01T08:30:00Z", "--json"], { env });
    assert.equal(combined.status, 0, combined.stderr);
    assert.equal(runRoles(JSON.parse(combined.stdout)).main.sessions, 1);
    assert.deepEqual(JSON.parse(combined.stdout).refusalsByCode, { "GUARD-OPERATOR-UNAPPROVED": 1 });

    for (const badArgv of [
      ["--run", "--root", fx.project, "--runner", "claude", "--since", "not-a-date"],
      ["--run", "--root", fx.project, "--runner", "claude", "--since", "2026-02-30T00:00:00Z"],
      ["--run", "--root", fx.project, "--runner", "claude", "--until", "12345"],
      ["--run", "--root", fx.project, "--runner", "claude", "--since", "2026-09-02T00:00:00Z", "--until", "2026-09-01T00:00:00Z"],
      ["--run", "--root", fx.project, "--runner", "claude", "--session", "../escape"],
      ["--run", "--root", fx.project, "--runner", "claude", "--session", "bad id"],
      ["--run", "--root", fx.project, "--runner", "claude", "--since", "2026-09-01T00:00:00Z", "--since", "2026-09-01T00:00:00Z"],
    ]) {
      const bad = run(badArgv, { env });
      assert.notEqual(bad.status, 0, badArgv.join(" "));
      assert.equal(bad.stdout, "", badArgv.join(" "));
      assert.equal(bad.stderr.includes(fx.base), false, "stderr must not leak root path");
    }
  } finally {
    rmSync(fx.base, { recursive: true, force: true });
  }
});

test("C102-W4: buildTimeline computes per-turn questionWaitMs (question-window minus sig-window) and renderTimeline appends question wait only when > 0", () => {
  const { dir, file } = timelineFile([
    claudeUser("2026-08-19T10:00:00.000Z", "first"),
    claudeCall("2026-08-19T10:00:10.000Z", "msg_1", toolUse("toolu_q", "AskUserQuestion", { questions: [{ question: "Which?" }] })),
    claudeCall("2026-08-19T10:05:00.000Z", "msg_2", toolUse("toolu_pw", "Bash", { command: PW_CMD })),
    claudeUser("2026-08-19T10:08:00.000Z", [toolResult("toolu_pw", "{}")]),
    claudeUser("2026-08-19T10:10:10.000Z", [toolResult("toolu_q", "User has answered: A")]),
    claudeAssistant("2026-08-19T10:10:20.000Z", "msg_3", { input_tokens: 1, output_tokens: 1 }),
    claudeUser("2026-08-19T10:11:00.000Z", "second"),
    claudeAssistant("2026-08-19T10:11:05.000Z", "msg_4", { input_tokens: 1, output_tokens: 1 }),
  ]);
  try {
    const jsonRes = run(["--timeline", file, "--json"]);
    assert.equal(jsonRes.status, 0, jsonRes.stderr);
    const data = JSON.parse(jsonRes.stdout);
    assert.equal(data.questionWaitMs, 420000);
    assert.equal(data.humanTurns[0].questionWaitMs, 420000);
    assert.equal(data.humanTurns[1].questionWaitMs, 0);

    const textRes = run(["--timeline", file]);
    assert.equal(textRes.status, 0, textRes.stderr);
    const turnLines = textRes.stdout.split("\n").filter((l) => l.startsWith("- turn "));
    assert.equal(turnLines.length, 2);
    assert.match(turnLines[0], /\| question wait 420\.0 s$/u);
    assert.doesNotMatch(turnLines[1], /question wait/u);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("C107-W2-TRANSCRIPT-PERF: runSummaryOfAudit passes a shared auditBatchCache Map without mutating caller base", async () => {
  const { runSummaryOfAudit } = await import("../lib/usage-ledger-core.mjs");
  const digest = { status: "available", summary: { recordCount: 2, toolCallCount: 1, toolsByName: {}, refusalsByCode: {}, firstTimestamp: runStamp("09:00:00"), lastTimestamp: runStamp("09:00:05"), completeness: "complete", incompleteReasons: [], usage: { status: "unavailable" }, childSessions: [] }, records: [] };
  const base = { rootDir: "/work", env: {} };
  const seen = [];
  const audit = (options) => {
    seen.push(options.auditBatchCache);
    return options.sessionId === undefined ? { status: "available", runner: "codex", total: 2, sessions: [{ sessionId: "s1" }, { sessionId: "s2" }] } : digest;
  };
  const done = runSummaryOfAudit(audit, base, 100);
  assert.equal(done.status, "available");
  assert.equal(Object.hasOwn(base, "auditBatchCache"), false);
  assert.equal(seen.length, 3);
  assert.ok(seen.every((c) => c instanceof Map && c === seen[0]));
});

test("C111-W2-3: hookDenialCode captures guard-push denials, timelineProofWaitMs unwraps Codex code-mode output, and worker/explorer map to goldfish/readiness", async () => {
  const { hookDenialCode, timelineProofWaitMs, bucketOfAgentType, roleOfAgentType } = await import("../lib/usage-ledger-core.mjs");
  assert.equal(hookDenialCode("BLOCKED (guard-push, plugin pipeline-core): push target is not unambiguous. Reason: only git [-C <path>] push is accepted"), "GUARD-PUSH");
  assert.equal(hookDenialCode("BLOCKED (guard-push, plugin pipeline-core): Push-Gate check failed (2 finding(s)): 1. bound to other remote"), "GUARD-PUSH");
  assert.equal(hookDenialCode("BLOCKED (guard-push, plugin pipeline-core): GUARD-PUSH-SSH-IDENTITY-CALIBRATED"), "GUARD-PUSH-SSH-IDENTITY-CALIBRATED");
  assert.equal(hookDenialCode("plain text without BLOCKED header"), null);

  const inner = JSON.stringify({ schema: "pipeline.signed-proof-wait.v1", status: "proof-present", waitClass: "po-wait", waitedSeconds: 331 });
  const codexWrapped = `Script completed\nWall time 331.2 seconds\nOutput:\n${JSON.stringify({ chunk_id: "c1", output: `${inner}\n` })}`;
  assert.equal(timelineProofWaitMs(codexWrapped), 331000);
  const settledWrapped = JSON.stringify({ status: "fulfilled", value: { chunk_id: "c2", output: `${JSON.stringify({ schema: "pipeline.signed-proof-wait.v1", waitClass: "po-wait", waitedSeconds: 205 })}\n` } });
  assert.equal(timelineProofWaitMs(settledWrapped), 205000);

  assert.equal(bucketOfAgentType("worker"), "product");
  assert.equal(bucketOfAgentType("explorer"), "review");
  assert.equal(roleOfAgentType("worker"), "goldfish");
  assert.equal(roleOfAgentType("explorer"), "readiness");
});

test("C112 (CX111-7): codexRolloutRole and roleOfAgentType classify Codex Guardian threads as host-guardian instead of unclassified", async () => {
  const { codexRolloutRole, roleOfAgentType, RUN_ROLES } = await import("../lib/usage-ledger-core.mjs");
  assert.ok(RUN_ROLES.includes("host-guardian"));
  assert.deepEqual(codexRolloutRole([{ type: "session_meta", payload: { source: { subagent: { other: "guardian" } }, thread_source: "guardian_review" } }]), { child: true, role: "host-guardian" });
  assert.deepEqual(codexRolloutRole([{ type: "session_meta", payload: { thread_source: "guardian_review" } }]), { child: true, role: "host-guardian" });
  assert.equal(roleOfAgentType("host-guardian"), "host-guardian");
  assert.equal(roleOfAgentType("guardian"), "host-guardian");
});

