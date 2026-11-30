#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
// C73 S7b split of runner-transcript-recovery.test.mjs: the `export` verb (merge, order, usage, completeness, turns, effort, bound and child-lookup cases). The helpers are repeated here on purpose (one file per suite, no shared helper module).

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

const NO_USAGE = { status: "unavailable", reason: "transcript-carries-no-usage" };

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

test("export merges a multi-segment Codex session in first-record-timestamp order and reports the last valid token_count", () => {
  withExportFixture(({ fixture, project, foreign, codexHome }) => {
    // The chronologically LATER segment has the lexicographically FIRST name and the OLDER mtime; the
    // EARLIER segment is touched afterwards (newest mtime), so every storage-order key points the wrong way.
    const late = codexSegment(codexHome, "a-late.jsonl", {
      cwd: project, sessionId: "multi", metaTimestamp: stamp("10:05:00"),
      records: [
        tokenCount(stamp("10:06:00"), 250),
        { timestamp: stamp("10:07:00"), type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { ...codexCounters(900), input_tokens: -1 } } } },
      ],
      rawLines: ["{ damaged"],
    });
    const early = codexSegment(codexHome, "z-early.jsonl", {
      cwd: project, sessionId: "multi", metaTimestamp: stamp("10:00:00"),
      records: [tokenCount(stamp("10:01:00"), 100), { timestamp: stamp("10:02:00"), type: "response_item", payload: { text: SECRET } }],
    });
    codexSegment(codexHome, "current.jsonl", { cwd: project, sessionId: "current-session" });
    codexSegment(codexHome, "foreign.jsonl", { cwd: foreign, sessionId: "multi", metaTimestamp: stamp("11:00:00"), records: [tokenCount(stamp("11:01:00"), 999)] });
    utimesSync(late, new Date(1_000), new Date(1_000));
    utimesSync(early, new Date(9_000), new Date(9_000));

    const result = recovery.exportRunnerTranscript({
      rootDir: project, runner: "codex", excludeSession: "current-session", sessionId: "multi", env: { CODEX_HOME: codexHome },
    });
    assert.equal(result.status, "available");
    assert.equal(result.schema, SCHEMA);
    assert.equal(result.runner, "codex");
    assert.equal(result.sessionId, "multi");
    assert.equal(result.segmentCount, 2, "the same id in a foreign project is not a segment of this session");
    assert.equal(result.segmentOrder, "first-record-timestamp-then-mtime-then-path");
    assert.deepEqual(result.segments, [
      { ordinal: 0, sha256: sha256Of(readFileSync(early)), byteLength: readFileSync(early).length, recordCount: 3, unparsedLineCount: 0, firstTimestamp: stamp("10:00:00"), lastTimestamp: stamp("10:02:00") },
      { ordinal: 1, sha256: sha256Of(readFileSync(late)), byteLength: readFileSync(late).length, recordCount: 3, unparsedLineCount: 1, firstTimestamp: stamp("10:05:00"), lastTimestamp: stamp("10:07:00") },
    ]);
    assert.equal(result.recordCount, 6);
    assert.equal(result.unparsedLineCount, 1);
    assert.equal(result.firstTimestamp, stamp("10:00:00"));
    assert.equal(result.lastTimestamp, stamp("10:07:00"));
    // 250 comes from the chronologically last segment; the invalid 900 after it is skipped; mtime order would give 100.
    assert.deepEqual(result.usage, { status: "available", source: "codex-token-count-total", observations: 1, counters: codexCounters(250) });

    // Data-minimising: counts, digests and timestamps only.
    assert.deepEqual(Object.keys(result).sort(), [
      "childSessions", "completeness", "effort", "eventsComplete", "firstTimestamp", "incompleteReasons", "lastTimestamp", "metadataComplete", "outsideChildren", "recordCount", "runner", "schema", "segmentCount", "segmentOrder",
      "segments", "sessionId", "status", "turns", "unknownChildren", "unparsedLineCount", "usage",
    ]);
    // Justification (CGF-14, restated in place, nothing weakened): the key set is still pinned; `effort` is the one new key, the per-answer
    // effort record taken from the same records as `turns` and `usage`.
    // Justification (C20 G20-31, restated in place, nothing weakened): the key set is still pinned; the two new keys are the
    // split of `completeness` into metadataComplete and eventsComplete.
    // Justification (AC-175 part B): the key set stays pinned on purpose; `turns` is the new turn-boundary marker block.
    // Justification (G23.forensics Slice A): the key set is pinned on purpose; the three new keys are the completeness marker.
    assert.equal(result.completeness, "partial", "this session holds a damaged line");
    for (const segment of result.segments) {
      assert.deepEqual(Object.keys(segment).sort(), ["byteLength", "firstTimestamp", "lastTimestamp", "ordinal", "recordCount", "sha256", "unparsedLineCount"]);
    }
    const serialized = JSON.stringify(result);
    for (const forbidden of [SECRET, fixture, basename(fixture), "a-late", "z-early", "codex-home", "foreign"]) {
      assert.equal(serialized.includes(forbidden), false, `the export must not carry ${forbidden}`);
    }
  });
});

test("export orders segments by first-record timestamp, then mtime, then path, with timestamp-less segments last", () => {
  withExportFixture(({ project, codexHome }) => {
    const sameStart = stamp("08:00:00");
    const make = (name, mtime, extra = {}) => {
      const path = codexSegment(codexHome, `${name}.jsonl`, { cwd: project, sessionId: "tie", records: [{ type: "note", name }], ...extra });
      utimesSync(path, new Date(mtime), new Date(mtime));
      return sha256Of(readFileSync(path));
    };
    const b1 = make("b-1", 3_000, { metaTimestamp: sameStart });
    const a2 = make("a-2", 3_000, { metaTimestamp: sameStart });
    const c3 = make("c-3", 2_000, { metaTimestamp: sameStart });
    const none = make("n-none", 1_000);
    const first = make("d-first", 8_000, { metaTimestamp: stamp("07:00:00") });
    codexSegment(codexHome, "current.jsonl", { cwd: project, sessionId: "current-session" });

    const result = recovery.exportRunnerTranscript({
      rootDir: project, runner: "codex", excludeSession: "current-session", sessionId: "tie", env: { CODEX_HOME: codexHome },
    });
    assert.equal(result.status, "available");
    assert.deepEqual(result.segments.map((segment) => segment.sha256), [first, c3, a2, b1, none]);
    assert.deepEqual(result.segments.map((segment) => segment.ordinal), [0, 1, 2, 3, 4]);
    assert.equal(result.segments[4].firstTimestamp, null);
    assert.equal(result.segments[4].lastTimestamp, null);
    assert.equal(result.firstTimestamp, stamp("07:00:00"));
    assert.equal(result.lastTimestamp, sameStart);
    assert.deepEqual(result.usage, NO_USAGE);
  });
});

test("export reports usage unavailable when a transcript carries no complete token_count", () => {
  withExportFixture(({ project, codexHome }) => {
    codexSegment(codexHome, "partial.jsonl", {
      cwd: project, sessionId: "partial", metaTimestamp: stamp("06:00:00"),
      records: [
        { type: "event_msg", payload: { type: "token_count", info: null } },
        { type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { input_tokens: 1, output_tokens: 2 } } } },
        { type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { ...codexCounters(5), total_tokens: 1.5 } } } },
        { type: "event_msg", payload: { type: "agent_message", message: SECRET } },
      ],
    });
    codexSegment(codexHome, "current.jsonl", { cwd: project, sessionId: "current-session" });
    const result = recovery.exportRunnerTranscript({
      rootDir: project, runner: "codex", excludeSession: "current-session", sessionId: "partial", env: { CODEX_HOME: codexHome },
    });
    assert.equal(result.status, "available");
    assert.equal(result.recordCount, 5);
    assert.deepEqual(result.usage, NO_USAGE);
  });
});

test("export sums Claude assistant usage once per message id across merged segments and excludes synthetic messages", () => {
  withExportFixture(({ fixture, project, foreign, claudeHome }) => {
    const S = "claude-sess";
    const first = claudeSegment(claudeHome, project, "one.jsonl", [
      { type: "summary", summary: "continued" },
      claudeUser(S, project, stamp("09:00:00")),
      claudeAssistant(S, project, stamp("09:00:05"), "msg_1", { input_tokens: 10, output_tokens: 1, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000 }),
      claudeAssistant(S, project, stamp("09:00:06"), "msg_1", { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000 }),
      claudeAssistant(S, project, stamp("09:00:07"), "msg_synthetic", { input_tokens: 999, output_tokens: 999, cache_creation_input_tokens: 999, cache_read_input_tokens: 999 }, "<synthetic>"),
    ]);
    const second = claudeSegment(claudeHome, project, "two.jsonl", [
      claudeUser(S, project, stamp("09:10:00")),
      claudeAssistant(S, project, stamp("09:10:05"), "msg_2", { input_tokens: 20, output_tokens: 7, cache_creation_input_tokens: 0, cache_read_input_tokens: 2000 }),
      claudeAssistant(S, project, stamp("09:10:06"), "msg_1", { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000 }),
      { type: "assistant", sessionId: S, cwd: project, timestamp: stamp("09:10:07"), message: { role: "assistant", usage: { input_tokens: 5000, output_tokens: 5000 } } },
      claudeAssistant(S, project, stamp("09:10:08"), "msg_3", undefined),
    ]);
    claudeSegment(claudeHome, project, "other.jsonl", [claudeUser("claude-other", project, stamp("09:20:00")), claudeAssistant("claude-other", project, stamp("09:20:01"), "msg_o", { input_tokens: 777, output_tokens: 777 })]);
    claudeSegment(claudeHome, project, "current.jsonl", [claudeUser("current-session", project, stamp("09:30:00"))]);
    claudeSegment(claudeHome, project, "foreign.jsonl", [claudeUser(S, foreign, stamp("09:40:00")), claudeAssistant(S, foreign, stamp("09:40:01"), "msg_f", { input_tokens: 888, output_tokens: 888 })]);
    // The later segment is stored with the older mtime: only the timestamp may decide the order.
    utimesSync(first, new Date(5_000), new Date(5_000));
    utimesSync(second, new Date(1_000), new Date(1_000));

    const args = { rootDir: project, runner: "claude", excludeSession: "current-session", env: { CLAUDE_CONFIG_DIR: claudeHome } };
    const result = recovery.exportRunnerTranscript({ ...args, sessionId: S });
    assert.equal(result.status, "available");
    assert.equal(result.runner, "claude");
    assert.equal(result.segmentCount, 2, "the same id recorded for a foreign project is not a segment of this session");
    assert.deepEqual(result.segments.map((segment) => segment.sha256), [sha256Of(readFileSync(first)), sha256Of(readFileSync(second))]);
    assert.equal(result.recordCount, 10);
    assert.equal(result.firstTimestamp, stamp("09:00:00"));
    assert.equal(result.lastTimestamp, stamp("09:10:08"));
    // msg_1 counts once, at its final streamed snapshot (output 5, not 1); msg_2 once; the synthetic and id-less rows never.
    assert.deepEqual(result.usage, {
      status: "available",
      source: "claude-assistant-message-usage",
      observations: 2,
      counters: { input_tokens: 30, output_tokens: 12, cache_creation_input_tokens: 100, cache_read_input_tokens: 3000 },
    });
    const serialized = JSON.stringify(result);
    for (const forbidden of [SECRET, fixture, basename(fixture), "claude-home", "one.jsonl", "two.jsonl", "projects"]) {
      assert.equal(serialized.includes(forbidden), false, `the export must not carry ${forbidden}`);
    }
    for (const sessionId of ["current-session", "claude-other-missing", "unknown-session"]) {
      assert.deepEqual(recovery.exportRunnerTranscript({ ...args, sessionId }), { schema: SCHEMA, status: "unavailable", runner: "claude", reason: "requested-session-unavailable" });
    }
    assert.deepEqual(
      recovery.exportRunnerTranscript({ ...args, env: { CLAUDE_CONFIG_DIR: join(claudeHome, "absent") }, sessionId: S }),
      { schema: SCHEMA, status: "unavailable", runner: "claude", reason: "runner-session-storage-unavailable" },
    );
    assert.equal(recovery.exportRunnerTranscript({ ...args, excludeSession: undefined, sessionId: S }).reason, "current-session-identity-unavailable");
  });
});

test("per-runner usage extraction is a pure function of the records and never invents a figure", () => {
  const antigravity = recovery.extractRunnerUsage("antigravity", [
    { type: "turn.started" },
    { type: "turn.completed", usage: { input_tokens: 10, cached_input_tokens: 2, output_tokens: 3 } },
    { type: "turn.completed", usage: { input_tokens: 5, output_tokens: 1 } },
    { type: "turn.completed", usage: { input_tokens: -4, output_tokens: 100 } },
    { type: "turn.completed" },
    { type: "item.completed", usage: { input_tokens: 1000 } },
  ]);
  assert.deepEqual(antigravity, {
    status: "available",
    source: "antigravity-turn-completed",
    observations: 2,
    counters: { input_tokens: 15, cached_input_tokens: 2, output_tokens: 4 },
  });
  assert.deepEqual(recovery.extractRunnerUsage("antigravity", [{ type: "turn.started" }, { type: "turn.completed" }]), NO_USAGE);
  assert.deepEqual(recovery.extractRunnerUsage("antigravity", []), NO_USAGE);
  assert.deepEqual(recovery.extractRunnerUsage("claude", [{ type: "turn.completed", usage: { input_tokens: 3 } }]), NO_USAGE);
  assert.deepEqual(recovery.extractRunnerUsage("codex", [{ type: "turn.completed", usage: { input_tokens: 3 } }]), NO_USAGE);
  assert.deepEqual(recovery.extractRunnerUsage("unknown-runner", [{ type: "turn.completed", usage: { input_tokens: 3 } }]), NO_USAGE);
});

test("export of an unknown runner stays typed unavailable, and Antigravity without a host context names that precise reason", () => {
  // Justification (AC-175 part B): the Antigravity layout IS established now (brain layout), so its reason is no longer the
  // generic source-unavailable one; an unknown runner keeps the old reason unchanged.
  withExportFixture(({ project, codexHome, claudeHome }) => {
    codexSegment(codexHome, "s.jsonl", { cwd: project, sessionId: "some-session" });
    const reasons = { antigravity: "antigravity-host-context-unavailable", "unknown-runner": "runner-transcript-source-unavailable" };
    for (const runner of ["antigravity", "unknown-runner"]) {
      assert.deepEqual(
        recovery.exportRunnerTranscript({ rootDir: project, runner, excludeSession: "current-session", sessionId: "some-session", env: { CODEX_HOME: codexHome, CLAUDE_CONFIG_DIR: claudeHome } }),
        { schema: SCHEMA, status: "unavailable", runner, reason: reasons[runner] },
      );
    }
  });
});

test("export fails closed for current, foreign, unknown and missing session ids and never follows a linked directory", () => {
  withExportFixture(({ fixture, project, foreign, codexHome }) => {
    codexSegment(codexHome, "prior.jsonl", { cwd: project, sessionId: "prior", metaTimestamp: stamp("05:00:00"), records: [tokenCount(stamp("05:01:00"), 7)] });
    codexSegment(codexHome, "current.jsonl", { cwd: project, sessionId: "current-session" });
    codexSegment(codexHome, "foreign.jsonl", { cwd: foreign, sessionId: "foreign-session" });
    // A directory link (a junction needs no privilege on Windows) leading outside the session store.
    const outside = join(fixture, "outside-store");
    mkdirSync(outside);
    writeFileSync(join(outside, "linked.jsonl"), `${JSON.stringify({ type: "session_meta", payload: { cwd: project, session_id: "linked-session" } })}\n`);
    symlinkSync(outside, join(codexHome, "sessions", "2026", "09", "linked-dir"), "junction");

    const args = { rootDir: project, runner: "codex", excludeSession: "current-session", env: { CODEX_HOME: codexHome } };
    assert.equal(recovery.exportRunnerTranscript({ ...args, sessionId: "prior" }).status, "available");
    for (const sessionId of ["current-session", "foreign-session", "unknown-session", "linked-session", "", undefined]) {
      assert.deepEqual(recovery.exportRunnerTranscript({ ...args, sessionId }), { schema: SCHEMA, status: "unavailable", runner: "codex", reason: "requested-session-unavailable" }, String(sessionId));
    }
    assert.equal(recovery.exportRunnerTranscript({ ...args, excludeSession: undefined, sessionId: "prior" }).reason, "current-session-identity-unavailable");
  });
});

test("the export CLI operation prints the same data-minimised JSON and rejects every flag set but the read flags", () => {
  withExportFixture(({ project, codexHome, claudeHome }) => {
    codexSegment(codexHome, "prior.jsonl", { cwd: project, sessionId: "prior", metaTimestamp: stamp("05:00:00"), records: [tokenCount(stamp("05:01:00"), 7)] });
    codexSegment(codexHome, "current.jsonl", { cwd: project, sessionId: "current-session" });
    claudeSegment(claudeHome, project, "prior.jsonl", [claudeUser("claude-prior", project, stamp("04:00:00")), claudeAssistant("claude-prior", project, stamp("04:00:01"), "msg_a", { input_tokens: 4, output_tokens: 2 })]);
    // Justification (G23.forensics Slice B): main reads the process environment, so the host identity is pinned to the claim here.
    const env = { CODEX_HOME: codexHome, CLAUDE_CONFIG_DIR: claudeHome, CODEX_SESSION_ID: "current-session", CODEX_THREAD_ID: "current-session", CLAUDE_CODE_SESSION_ID: "current-session" };
    for (const [runner, sessionId] of [["codex", "prior"], ["claude", "claude-prior"], ["antigravity", "prior"]]) {
      const expected = recovery.exportRunnerTranscript({ rootDir: project, runner, excludeSession: "current-session", sessionId, env });
      const stdout = runMain(["export", "--root", project, "--runner", runner, "--exclude-session", "current-session", "--session-id", sessionId], env);
      assert.ok(stdout.endsWith("\n") && stdout.indexOf("\n") === stdout.length - 1, "one JSON line, no raw transcript bytes");
      assert.deepEqual(JSON.parse(stdout), expected, runner);
      assert.equal(expected.status, runner === "antigravity" ? "unavailable" : "available", runner);
    }
    const invalid = { schema: SCHEMA, status: "unavailable", runner: "unknown", reason: "invalid-invocation" };
    for (const argv of [
      ["export", "--root", project, "--runner", "codex", "--exclude-session", "current-session"],
      ["export", "--root", project, "--runner", "codex", "--exclude-session", "current-session", "--session-id", "prior", "--extra", "x"],
      ["export", "--root", project, "--runner", "codex", "--exclude-session", "current-session", "--session", "prior"],
      ["export", "--root", project, "--runner", "codex", "--runner", "claude", "--exclude-session", "current-session"],
    ]) {
      assert.deepEqual(JSON.parse(runMain(argv, env)), invalid, argv.join(" "));
    }
  });
});

// ---------------------------------------------------------------------------------------------
// G23.forensics Slice A: the export says whether it saw the whole session, and why not.
// ---------------------------------------------------------------------------------------------

test("export marks completeness: a clean session is complete, a skipped line makes it partial, a session without children lists none", () => {
  withExportFixture(({ project, codexHome }) => {
    codexSegment(codexHome, "clean.jsonl", { cwd: project, sessionId: "clean", metaTimestamp: stamp("05:00:00"), records: [tokenCount(stamp("05:01:00"), 7)] });
    codexSegment(codexHome, "damaged.jsonl", { cwd: project, sessionId: "damaged", metaTimestamp: stamp("06:00:00"), records: [tokenCount(stamp("06:01:00"), 9)], rawLines: ["{ damaged"] });
    const args = { rootDir: project, runner: "codex", excludeSession: "current-session", env: { CODEX_HOME: codexHome } };
    const clean = recovery.exportRunnerTranscript({ ...args, sessionId: "clean" });
    assert.equal(clean.status, "available");
    assert.equal(clean.completeness, "complete");
    assert.deepEqual(clean.incompleteReasons, []);
    // Justification (AC-175 part B, Acceptance "merges ... child sessions"): the runner records children, so a session
    // without any now reports an empty list; "not-inferred" is no longer a possible answer for Codex and Claude.
    assert.deepEqual(clean.childSessions, []);
    const damaged = recovery.exportRunnerTranscript({ ...args, sessionId: "damaged" });
    assert.equal(damaged.status, "available");
    assert.equal(damaged.completeness, "partial");
    assert.deepEqual(damaged.incompleteReasons, ["records-skipped"]);
    assert.deepEqual(damaged.childSessions, []);
  });
});

test("export reports candidate-bound-reached for Codex and Claude when the enumeration cap truncates, and complete at exactly the cap", () => {
  withExportFixture(({ project, codexHome, claudeHome }) => {
    for (const name of ["w1", "w2", "w3"]) {
      codexSegment(codexHome, `${name}.jsonl`, { cwd: project, sessionId: "wide", metaTimestamp: stamp("05:00:00"), records: [{ type: "note", name }] });
      claudeSegment(claudeHome, project, `${name}.jsonl`, [claudeUser("wide", project, stamp("05:00:00"))]);
    }
    const env = { CODEX_HOME: codexHome, CLAUDE_CONFIG_DIR: claudeHome };
    for (const runner of ["codex", "claude"]) {
      const cut = recovery.exportRunnerTranscript({ rootDir: project, runner, excludeSession: "current-session", sessionId: "wide", env, limits: { maxCandidates: 2 } });
      assert.equal(cut.status, "available", runner);
      assert.equal(cut.completeness, "partial", runner);
      assert.ok(cut.incompleteReasons.includes("candidate-bound-reached"), runner);
      assert.deepEqual(cut.childSessions, [], runner);
    }
    // Exactly at the cap nothing was left unread: the Codex store holds only 2 of the 'exact' files in a directory of its own.
    const exactCodex = join(codexHome, "exact-store");
    for (const name of ["e1", "e2"]) codexSegment(exactCodex, `${name}.jsonl`, { cwd: project, sessionId: "exact", metaTimestamp: stamp("06:00:00"), records: [{ type: "note", name }] });
    const atCap = recovery.exportRunnerTranscript({ rootDir: project, runner: "codex", excludeSession: "current-session", sessionId: "exact", env: { CODEX_HOME: exactCodex }, limits: { maxCandidates: 2 } });
    assert.equal(atCap.completeness, "complete");
    assert.deepEqual(atCap.incompleteReasons, []);
  });
});

// C29 (Codex run 3, C1): Codex names a session file rollout-<time>-<session id>.jsonl. A segment or a spawned child beyond the
// newest-first candidate bound is found by name, a spawned child with no session file is counted, and the bound is only
// lifted when every file beyond it names its own session.
const C1_PARENT = "0a0a0a0a-1111-4222-8333-444444444444";

const C1_CHILD = "0b0b0b0b-1111-4222-8333-444444444444";

const C1_MISSING = "0c0c0c0c-1111-4222-8333-444444444444";

const c1Rollout = (day, id) => `rollout-2026-09-${day}T00-00-00-${id}.jsonl`;

const c1Filler = (codexHome, project, day, index) => codexSegment(codexHome, c1Rollout(day, `0d0d0d0d-1111-4222-8333-00000000000${index}`), {
  cwd: project, sessionId: `0d0d0d0d-1111-4222-8333-00000000000${index}`, metaTimestamp: stamp("04:00:00"),
});

const c1Spawn = (call_id, agent_id) => [
  { timestamp: stamp("05:00:02"), type: "response_item", payload: { type: "function_call", name: "spawn_agent", call_id, arguments: "{}" } },
  { timestamp: stamp("05:00:03"), type: "response_item", payload: { type: "function_call_output", call_id, output: JSON.stringify({ agent_id }) } },
];

test("C29-C1: the Codex export finds a session's older segment and a spawned child beyond the candidate bound by name, and is complete", () => {
  withExportFixture(({ project, codexHome }) => {
    codexSegment(codexHome, c1Rollout("09", C1_PARENT), { cwd: project, sessionId: C1_PARENT, metaTimestamp: stamp("05:30:00"), records: [{ type: "note", name: "newer" }] });
    c1Filler(codexHome, project, "08", 1);
    c1Filler(codexHome, project, "07", 2);
    codexSegment(codexHome, c1Rollout("02", C1_PARENT), { cwd: project, sessionId: C1_PARENT, metaTimestamp: stamp("05:00:00"), records: c1Spawn("s1", C1_CHILD) });
    codexSegment(codexHome, c1Rollout("01", C1_CHILD), {
      cwd: project, sessionId: C1_CHILD, metaTimestamp: stamp("05:00:04"),
      metaExtra: { source: { subagent: { thread_spawn: { parent_thread_id: C1_PARENT, depth: 1 } } } },
    });
    const args = { rootDir: project, runner: "codex", excludeSession: "current-session", sessionId: C1_PARENT, env: { CODEX_HOME: codexHome } };
    const result = recovery.exportRunnerTranscript({ ...args, limits: { maxCandidates: 2 } });
    assert.equal(result.status, "available");
    assert.equal(result.segmentCount, 2, "the older segment beyond the bound is read");
    assert.deepEqual(result.childSessions.map((child) => child.childId), [C1_CHILD]);
    assert.equal(result.unknownChildren, 0);
    assert.deepEqual(result.incompleteReasons, []);
    assert.equal(result.completeness, "complete");
    // The same export without a bound says the same: the name index changes reach, not the answer.
    const unbounded = recovery.exportRunnerTranscript(args);
    assert.deepEqual({ ...unbounded }, { ...result });
    // A name walk that is itself cut short keeps the bound reported.
    const cut = recovery.exportRunnerTranscript({ ...args, limits: { maxCandidates: 2, maxNameIndexFiles: 3 } });
    assert.ok(cut.incompleteReasons.includes("candidate-bound-reached"));
    assert.equal(cut.completeness, "partial");
  });
});

test("C29-C1: a spawned child with no session file is counted as unknown and makes the Codex export partial", () => {
  withExportFixture(({ project, codexHome }) => {
    codexSegment(codexHome, c1Rollout("05", C1_PARENT), { cwd: project, sessionId: C1_PARENT, metaTimestamp: stamp("05:00:00"), records: [...c1Spawn("s1", C1_CHILD), ...c1Spawn("s2", C1_MISSING)] });
    codexSegment(codexHome, c1Rollout("04", C1_CHILD), {
      cwd: project, sessionId: C1_CHILD, metaTimestamp: stamp("05:00:04"),
      metaExtra: { source: { subagent: { thread_spawn: { parent_thread_id: C1_PARENT, depth: 1 } } } },
    });
    const result = recovery.exportRunnerTranscript({ rootDir: project, runner: "codex", excludeSession: "current-session", sessionId: C1_PARENT, env: { CODEX_HOME: codexHome } });
    assert.equal(result.status, "available");
    assert.deepEqual(result.childSessions.map((child) => child.childId), [C1_CHILD]);
    assert.equal(result.unknownChildren, 1);
    assert.ok(result.incompleteReasons.includes("child-segment-not-found"));
    assert.equal(result.completeness, "partial");
    assert.equal(result.metadataComplete, false);
    assert.equal(JSON.stringify(result).includes(C1_MISSING), false, "only the count leaves, never the unknown id");
  });
});

test("C29-C1: a child known only by its own parent link beyond the bound is opened; a session wholly beyond the bound is found", () => {
  withExportFixture(({ project, codexHome }) => {
    // The parent sorts oldest; its child names no agent id in the parent and sorts between the parent and the bound.
    codexSegment(codexHome, c1Rollout("01", C1_PARENT), { cwd: project, sessionId: C1_PARENT, metaTimestamp: stamp("05:00:00") });
    codexSegment(codexHome, c1Rollout("03", C1_CHILD), {
      cwd: project, sessionId: C1_CHILD, metaTimestamp: stamp("05:00:04"),
      metaExtra: { source: { subagent: { thread_spawn: { parent_thread_id: C1_PARENT, depth: 1 } } } },
    });
    c1Filler(codexHome, project, "08", 1);
    c1Filler(codexHome, project, "07", 2);
    const result = recovery.exportRunnerTranscript({ rootDir: project, runner: "codex", excludeSession: "current-session", sessionId: C1_PARENT, env: { CODEX_HOME: codexHome }, limits: { maxCandidates: 2 } });
    assert.equal(result.status, "available", "the session beyond the bound is found by name although no listed file matches it");
    assert.deepEqual(result.childSessions.map((child) => child.childId), [C1_CHILD]);
    assert.deepEqual(result.incompleteReasons, []);
    assert.equal(result.completeness, "complete");
  });
});

test("C29-C1: a spawned child whose session file belongs to another repository is counted as outside, not unknown", () => {
  withExportFixture(({ project, foreign, codexHome }) => {
    codexSegment(codexHome, c1Rollout("05", C1_PARENT), { cwd: project, sessionId: C1_PARENT, metaTimestamp: stamp("05:00:00"), records: c1Spawn("s1", C1_CHILD) });
    codexSegment(codexHome, c1Rollout("06", C1_CHILD), {
      cwd: foreign, sessionId: C1_CHILD, metaTimestamp: stamp("05:00:04"),
      metaExtra: { source: { subagent: { thread_spawn: { parent_thread_id: C1_PARENT, depth: 1 } } } },
    });
    const result = recovery.exportRunnerTranscript({ rootDir: project, runner: "codex", excludeSession: "current-session", sessionId: C1_PARENT, env: { CODEX_HOME: codexHome } });
    assert.deepEqual(result.childSessions, []);
    assert.equal(result.outsideChildren, 1);
    assert.equal(result.unknownChildren, 0);
    assert.ok(result.incompleteReasons.includes("child-outside-repository"));
    assert.equal(result.completeness, "partial");
  });
});

test("export reports byte-ceiling when an optional seam ceiling truncates a segment, without failing or hiding the full digest", () => {
  withExportFixture(({ project, codexHome }) => {
    const path = codexSegment(codexHome, "big.jsonl", {
      cwd: project, sessionId: "big", metaTimestamp: stamp("05:00:00"),
      records: [tokenCount(stamp("05:01:00"), 1), tokenCount(stamp("05:02:00"), 2), tokenCount(stamp("05:03:00"), 3)],
    });
    const full = readFileSync(path);
    const args = { rootDir: project, runner: "codex", excludeSession: "current-session", sessionId: "big", env: { CODEX_HOME: codexHome } };
    const whole = recovery.exportRunnerTranscript(args);
    assert.equal(whole.completeness, "complete");
    assert.equal(whole.recordCount, 4);
    const cut = recovery.exportRunnerTranscript({ ...args, limits: { maxSegmentBytes: Math.floor(full.length / 2) } });
    assert.equal(cut.status, "available");
    assert.equal(cut.completeness, "partial");
    assert.deepEqual(cut.incompleteReasons, ["byte-ceiling"]);
    assert.ok(cut.recordCount < 4, "records beyond the ceiling are not counted");
    assert.equal(cut.segments[0].byteLength, full.length, "the segment digest and length still identify the whole file");
    assert.equal(cut.segments[0].sha256, sha256Of(full));
  });
});

// ---------------------------------------------------------------------------------------------
// G23.forensics Slice B: a claimed current session is checked against the host identity on every
// transcript operation, not only audit-current.
// ---------------------------------------------------------------------------------------------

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

test("G20-31 export separates metadataComplete from eventsComplete and never says complete while a window is unread", () => {
  withExportFixture(({ project, codexHome }) => {
    codexSegment(codexHome, "clean.jsonl", { cwd: project, sessionId: "clean", metaTimestamp: stamp("05:00:00"), records: [tokenCount(stamp("05:01:00"), 7)] });
    const args = { rootDir: project, runner: "codex", excludeSession: "current-session", env: { CODEX_HOME: codexHome }, sessionId: "clean" };
    const clean = recovery.exportRunnerTranscript(args);
    assert.deepEqual([clean.metadataComplete, clean.eventsComplete, clean.completeness], [true, true, "complete"]);
    const unread = recovery.exportRunnerTranscript({ ...args, limits: { maxSegmentBytes: 10 } });
    assert.equal(unread.metadataComplete, true, "the digest and counts identify the whole file");
    assert.equal(unread.eventsComplete, false, "the events past the ceiling were not read");
    assert.equal(unread.completeness, "partial");
  });
});

test("G20-31 turn markers carry an end time and per-turn counters where the transcript records them", () => {
  withExportFixture(({ project, codexHome }) => {
    const call = (timestamp) => ({ timestamp, type: "response_item", payload: { type: "function_call", name: "shell", call_id: `c${timestamp}` } });
    codexSegment(codexHome, "turns.jsonl", { cwd: project, sessionId: "turns", metaTimestamp: stamp("05:00:00"), records: [
      { timestamp: stamp("05:00:01"), type: "event_msg", payload: { type: "task_started" } },
      call(stamp("05:00:05")), call(stamp("05:00:09")),
      { timestamp: stamp("05:00:20"), type: "event_msg", payload: { type: "task_started" } },
      call(stamp("05:00:30")),
    ] });
    const result = recovery.exportRunnerTranscript({ rootDir: project, runner: "codex", excludeSession: "current-session", env: { CODEX_HOME: codexHome }, sessionId: "turns" });
    const [first, second] = result.turns.markers;
    assert.equal(first.endTimestamp, stamp("05:00:09"));
    assert.equal(first.recordCount, 3);
    assert.equal(first.toolCallCount, 2);
    assert.equal(second.endTimestamp, stamp("05:00:30"));
    assert.equal(second.toolCallCount, 1);
  });
});

test("C21F: when the candidate bound cuts a dated Codex store, the newest days and files are the ones kept", () => {
  withExportFixture(({ project, codexHome }) => {
    for (const [day, name] of [["2026/10/01", "rollout-a.jsonl"], ["2026/11/08", "rollout-b.jsonl"], ["2026/11/09", "rollout-c.jsonl"], ["2026/11/09", "rollout-d.jsonl"]]) {
      const directory = join(codexHome, "sessions", ...day.split("/"));
      mkdirSync(directory, { recursive: true });
      writeFileSync(join(directory, name), `${JSON.stringify({ timestamp: stamp("05:00:00"), type: "session_meta", payload: { id: name, cwd: project } })}\n`);
    }
    const listed = recovery.listRunnerTranscripts({ rootDir: project, runner: "codex", excludeSession: "current-session", env: { CODEX_HOME: codexHome }, limits: { maxCandidates: 3 } });
    assert.equal(listed.page.candidateBoundReached, true);
    assert.deepEqual(listed.sessions.map((session) => session.sessionId).sort(), ["rollout-b.jsonl", "rollout-c.jsonl", "rollout-d.jsonl"]);
  });
});

test("C21F: a Codex custom_tool_call counts as a tool call beside function_call; its output does not", () => {
  withExportFixture(({ project, codexHome }) => {
    codexSegment(codexHome, "custom.jsonl", { cwd: project, sessionId: "custom", metaTimestamp: stamp("05:00:00"), records: [
      { timestamp: stamp("05:00:01"), type: "event_msg", payload: { type: "task_started" } },
      { timestamp: stamp("05:00:02"), type: "response_item", payload: { type: "custom_tool_call", name: "exec", call_id: "c1", input: "text(1)" } },
      { timestamp: stamp("05:00:03"), type: "response_item", payload: { type: "custom_tool_call_output", call_id: "c1", output: "1" } },
      { timestamp: stamp("05:00:04"), type: "response_item", payload: { type: "function_call", name: "shell", call_id: "c2" } },
    ] });
    const result = recovery.exportRunnerTranscript({ rootDir: project, runner: "codex", excludeSession: "current-session", env: { CODEX_HOME: codexHome }, sessionId: "custom" });
    assert.equal(result.turns.markers[0].toolCallCount, 2);
  });
});

test("CGF-02: a Codex turn ends at its own task_complete, and the tools a code-mode script calls are reported beside the call records", () => {
  withExportFixture(({ project, codexHome }) => {
    codexSegment(codexHome, "nested.jsonl", { cwd: project, sessionId: "nested", metaTimestamp: stamp("06:00:00"), records: [
      { timestamp: stamp("06:00:01"), type: "event_msg", payload: { type: "task_started" } },
      { timestamp: stamp("06:00:02"), type: "response_item", payload: { type: "custom_tool_call", name: "exec", call_id: "c1", input: "const a = await tools.shell({}); await tools.read_file ({}); text(a); tools;" } },
      { timestamp: stamp("06:00:03"), type: "response_item", payload: { type: "custom_tool_call_output", call_id: "c1", output: "tools.shell(1)" } },
      { timestamp: stamp("06:00:04"), type: "response_item", payload: { type: "function_call", name: "shell", call_id: "c2", arguments: "tools.shell(1)" } },
      { timestamp: stamp("06:00:05"), type: "event_msg", payload: { type: "task_complete" } },
      { timestamp: stamp("06:00:09"), type: "event_msg", payload: { type: "token_count" } },
      { timestamp: stamp("06:00:10"), type: "event_msg", payload: { type: "task_started" } },
      { timestamp: stamp("06:00:11"), type: "response_item", payload: { type: "custom_tool_call", name: "exec", call_id: "c3", input: "text(1)" } },
    ] });
    const result = recovery.exportRunnerTranscript({ rootDir: project, runner: "codex", excludeSession: "current-session", env: { CODEX_HOME: codexHome }, sessionId: "nested" });
    const [first, unfinished] = result.turns.markers;
    assert.equal(first.toolCallCount, 2);
    assert.equal(first.nestedToolCallCount, 2, "two call sites in the script, none in an output or a function_call argument");
    assert.equal(first.endMarker, "task_complete");
    assert.equal(first.endTimestamp, new Date(stamp("06:00:05")).toISOString(), "a later usage record is not work of the turn");
    assert.equal(unfinished.nestedToolCallCount, 0);
    assert.equal(unfinished.endMarker, null, "a turn without its end marker says so, and keeps the last record as its end");
    assert.equal(unfinished.endTimestamp, new Date(stamp("06:00:11")).toISOString());
  });
});

// CGF-14 (AC-108): effort from events. Per PO answer: the interval from the PO message to the end of the answer, the models seen,
// and the tokens with cache, each only where the runner's own records carry them; anything else is typed "unobserved", never estimated.
const claudePrompt = (timestamp, content = "a question") => ({ type: "user", timestamp, message: { role: "user", content } });

const effortToolResult = (timestamp) => ({ type: "user", timestamp, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "x" }] } });

const claudeReply = (timestamp, id, usage, model) => ({ type: "assistant", timestamp, message: { id, role: "assistant", ...(model ? { model } : {}), ...(usage ? { usage } : {}) } });

test("CGF-14 Claude: one answer per human prompt, usage once per message id with cache, models seen, tool results and sidechains are not prompts", () => {
  const records = [
    claudePrompt(stamp("10:00:00")),
    claudeReply(stamp("10:00:05"), "m1", { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 1, cache_read_input_tokens: 1 }, "claude-sonnet-5-5"),
    effortToolResult(stamp("10:00:06")),
    { ...claudePrompt(stamp("10:00:07")), isSidechain: true },
    claudeReply(stamp("10:00:08"), "m1", { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 100, cache_read_input_tokens: 200 }, "claude-sonnet-5-5"),
    claudeReply(stamp("10:00:30"), "m2", { input_tokens: 20, output_tokens: 6, cache_read_input_tokens: 300 }, "claude-opus-4-7"),
    claudePrompt(stamp("10:05:00")),
    claudeReply(stamp("10:05:20"), "m3", null, "claude-sonnet-5-5"),
  ];
  const effort = recovery.extractRunnerEffort("claude", records);
  assert.equal(effort.schema, "pipeline.runner-effort-record.v1");
  assert.equal(effort.answers.length, 2);
  const [first, second] = effort.answers;
  assert.deepEqual({ promptAt: first.promptAt, endAt: first.answerEndAt, intervalMs: first.intervalMs, startKind: first.startKind }, { promptAt: stamp("10:00:00"), endAt: stamp("10:00:30"), intervalMs: 30000, startKind: "po-prompt" });
  assert.deepEqual(first.models, ["claude-opus-4-7", "claude-sonnet-5-5"]);
  assert.deepEqual(first.usage, { status: "available", source: "claude-assistant-message-usage", observations: 2, counters: { input_tokens: 30, output_tokens: 11, cache_creation_input_tokens: 100, cache_read_input_tokens: 500 } });
  assert.equal(second.intervalMs, 20000);
  assert.deepEqual(second.usage, { status: "unobserved", reason: "no-per-answer-usage-recorded" }, "a reply without a usage block is unobserved, not zero");
  assert.ok(effort.unobserved.includes("phase"), "no transcript carries the pipeline phase");
});

test("CGF-14 Codex: the answer ends at task_complete, tokens come from last_token_usage only, a bare total stays unobserved, the model comes from turn_context", () => {
  const counters = (n) => ({ input_tokens: n, cached_input_tokens: n + 1, output_tokens: n + 2, reasoning_output_tokens: n + 3, total_tokens: n + 4 });
  const event = (timestamp, payload) => ({ timestamp, type: "event_msg", payload });
  const records = [
    event(stamp("10:00:00"), { type: "user_message", message: "q1" }),
    event(stamp("10:00:01"), { type: "task_started" }),
    { timestamp: stamp("10:00:02"), type: "turn_context", payload: { model: "gpt-5-codex" } },
    event(stamp("10:00:10"), { type: "token_count", info: { total_token_usage: counters(500), last_token_usage: counters(10) } }),
    event(stamp("10:00:20"), { type: "task_complete" }),
    event(stamp("10:00:21"), { type: "token_count", info: { total_token_usage: counters(900), last_token_usage: counters(5) } }),
    event(stamp("10:10:00"), { type: "user_message", message: "q2" }),
    event(stamp("10:10:01"), { type: "task_started" }),
    event(stamp("10:10:10"), { type: "token_count", info: { total_token_usage: counters(2000) } }),
    event(stamp("10:10:30"), { type: "task_complete" }),
  ];
  const effort = recovery.extractRunnerEffort("codex", records);
  assert.equal(effort.answers.length, 2);
  const [first, second] = effort.answers;
  assert.equal(first.intervalMs, 20000, "task_complete ends the answer, a late usage row is not work");
  assert.deepEqual(first.models, ["gpt-5-codex"]);
  assert.deepEqual(first.usage, { status: "available", source: "codex-token-count-last", observations: 2, counters: { input_tokens: 15, cached_input_tokens: 17, output_tokens: 19, reasoning_output_tokens: 21, total_tokens: 23 } });
  assert.equal(second.intervalMs, 30000);
  assert.deepEqual(second.usage, { status: "unobserved", reason: "no-per-answer-usage-recorded" }, "a cumulative total is never diffed into a per-answer figure");
  assert.deepEqual(second.models, []);
});

test("CGF-14 Antigravity and absent timestamps: no PO prompt is recorded, so the start is the turn start; a missing timestamp is null, never a guess", () => {
  const records = [
    { type: "turn.started", timestamp: stamp("11:00:00") },
    { type: "turn.completed", timestamp: stamp("11:00:02"), usage: { input_tokens: 10, cached_input_tokens: 2, output_tokens: 3 } },
    { type: "turn.started" },
    { type: "turn.completed", usage: { input_tokens: 5, output_tokens: 1 } },
  ];
  const effort = recovery.extractRunnerEffort("antigravity", records);
  assert.equal(effort.answers.length, 2);
  assert.deepEqual({ promptAt: effort.answers[0].promptAt, startKind: effort.answers[0].startKind, intervalMs: effort.answers[0].intervalMs }, { promptAt: null, startKind: "turn-started", intervalMs: 2000 });
  assert.deepEqual(effort.answers[0].usage.counters, { input_tokens: 10, cached_input_tokens: 2, output_tokens: 3 });
  assert.equal(effort.answers[1].intervalMs, null);
  assert.deepEqual(effort.answers[0].models, []);
  assert.ok(effort.unobserved.includes("model") && effort.unobserved.includes("phase") && effort.unobserved.includes("po-prompt-time"));
  assert.deepEqual(recovery.extractRunnerEffort("unknown-runner", records).answers, []);
  assert.deepEqual(recovery.extractRunnerEffort("claude", "not-records").answers, []);
});

test("CGF-14 children: each child interval is its own first-to-last timestamp, with its usage, null where the transcript has none", () => {
  const usage = { status: "available", source: "x", observations: 1, counters: { input_tokens: 1 } };
  const children = [
    { childId: "a", agentType: "goldfish", transcript: { firstTimestamp: stamp("10:00:10"), lastTimestamp: stamp("10:03:10") }, usage },
    { childId: "b", agentType: null, transcript: { firstTimestamp: null, lastTimestamp: null }, usage: { status: "unavailable", reason: "transcript-carries-no-usage" } },
  ];
  const effort = recovery.extractRunnerEffort("claude", [], children);
  assert.deepEqual(effort.childIntervals, [
    { childId: "a", agentType: "goldfish", firstTimestamp: stamp("10:00:10"), lastTimestamp: stamp("10:03:10"), intervalMs: 180000, usage },
    { childId: "b", agentType: null, firstTimestamp: null, lastTimestamp: null, intervalMs: null, usage: { status: "unavailable", reason: "transcript-carries-no-usage" } },
  ]);
  assert.deepEqual(recovery.extractRunnerEffort("claude", [], "child-storage-unavailable").childIntervals, []);
});

test("CGF-14 the export carries the effort record beside the turns, from the same records", () => {
  withExportFixture(({ fixture, project, codexHome }) => {
    const agy = agyFixture(fixture, project, AGY_LINES);
    const result = recovery.exportRunnerTranscript({ rootDir: project, runner: "antigravity", excludeSession: AGY_CONVERSATION, sessionId: AGY_CONVERSATION, env: {}, homedirFn: () => agy.home, credentialScreen: NO_MACHINE_PLANE, antigravityArtifactHost: agy.host });
    assert.equal(result.effort.schema, "pipeline.runner-effort-record.v1");
    assert.deepEqual(result.effort.answers.map((answer) => answer.intervalMs), [2000, 9000]);
    assert.equal(JSON.stringify(result.effort).includes(SECRET), false);
    assert.ok(codexHome);
  });
});
