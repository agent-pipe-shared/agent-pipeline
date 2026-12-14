#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
// C73 S7b: after the split, this suite holds the recover, claim, list, read (paged) and audit cases of runner-transcript-recovery.mjs.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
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
import { runSummaryOfAudit } from "../lib/usage-ledger-core.mjs";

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

test("recovery selects only an older project-matching Codex transcript and excludes the current session", () => {
  const fixture = mkdtempSync(join(tmpdir(), "runner-transcript-recovery-"));
  const project = join(fixture, "project");
  const foreign = join(fixture, "foreign");
  const codexHome = join(fixture, "codex-home");
  mkdirSync(project);
  mkdirSync(foreign);
  try {
    const prior = transcript(codexHome, {
      cwd: project,
      sessionId: "prior-session",
      entries: [{ type: "tool_result", tool_name: "exec_command", is_error: true, error: "GUARD-READ-SCOPE-OUTSIDE-ROOT" }],
    });
    const current = transcript(codexHome, {
      cwd: project,
      sessionId: "current-session",
      entries: [{ type: "tool_result", tool_name: "exec_command", is_error: true, error: "current only" }],
    });
    const other = transcript(codexHome, {
      cwd: foreign,
      sessionId: "foreign-session",
      entries: [{ type: "tool_result", tool_name: "exec_command", is_error: true, error: "foreign only" }],
    });
    utimesSync(prior, new Date(1_000), new Date(1_000));
    utimesSync(current, new Date(3_000), new Date(3_000));
    utimesSync(other, new Date(4_000), new Date(4_000));
    const result = recoverRunnerTranscript({ rootDir: project, runner: "codex", excludeSession: "current-session", env: { CODEX_HOME: codexHome } });
    assert.equal(result.status, "available");
    assert.equal(result.selectedSessionId, "prior-session");
    assert.match(result.excerpt[0].detail, /GUARD-READ-SCOPE-OUTSIDE-ROOT/u);
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});

test("recovery fails closed for no current identity, unknown runners, malformed metadata, and symlinked candidates", () => {
  const fixture = mkdtempSync(join(tmpdir(), "runner-transcript-recovery-"));
  const project = join(fixture, "project");
  const codexHome = join(fixture, "codex-home");
  mkdirSync(project);
  try {
    transcript(codexHome, { cwd: project, sessionId: "prior", malformed: true });
    const sessions = join(codexHome, "sessions", "2026", "09");
    const target = join(fixture, "outside.jsonl");
    writeFileSync(target, JSON.stringify({ type: "session_meta", payload: { cwd: project, session_id: "outside" } }));
    symlinkSync(target, join(sessions, "linked.jsonl"));
    const args = { rootDir: project, runner: "codex", env: { CODEX_HOME: codexHome } };
    assert.equal(recoverRunnerTranscript(args).reason, "current-session-identity-unavailable");
    assert.equal(recoverRunnerTranscript({ ...args, excludeSession: "current" }).reason, "no-prior-project-matching-transcript");
    assert.equal(recoverRunnerTranscript({ ...args, runner: "claude", excludeSession: "current" }).reason, "runner-transcript-source-unavailable");
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});

test("list returns every prior project-matching session by recency without paths or foreign sessions", () => {
  const fixture = mkdtempSync(join(tmpdir(), "runner-transcript-recovery-"));
  const project = join(fixture, "project");
  const foreign = join(fixture, "foreign");
  const codexHome = join(fixture, "codex-home");
  mkdirSync(project);
  mkdirSync(foreign);
  try {
    const oldest = transcript(codexHome, {
      cwd: project,
      sessionId: "prior-oldest",
      entries: [{ type: "tool_result", tool_name: "exec_command", error: "oldest", message: "x".repeat(9 * 1024 * 1024) }],
    });
    const middle = transcript(codexHome, { cwd: project, sessionId: "prior-middle" });
    const newest = transcript(codexHome, { cwd: project, sessionId: "prior-newest", entries: [{ type: "tool_result", tool_name: "exec_command", error: "newest" }] });
    transcript(codexHome, { cwd: project, sessionId: "current-session" });
    transcript(codexHome, { cwd: foreign, sessionId: "foreign-session" });
    utimesSync(oldest, new Date(1_000), new Date(1_000));
    utimesSync(middle, new Date(2_000), new Date(2_000));
    utimesSync(newest, new Date(3_000), new Date(3_000));
    const result = listRunnerTranscripts({ rootDir: project, runner: "codex", excludeSession: "current-session", env: { CODEX_HOME: codexHome } });
    assert.equal(result.status, "available");
    assert.deepEqual(result.sessions.map((session) => session.sessionId), ["prior-newest", "prior-middle", "prior-oldest"]);
    assert.deepEqual(result.sessions[1].excerpt, []);
    assert.equal(JSON.stringify(result).includes(fixture), false);
    assert.doesNotMatch(JSON.stringify(result), /foreign-session|current-session/u);
    assert.ok(readFileSync(oldest).byteLength > 8 * 1024 * 1024, "fixture must exceed the bounded automatic-excerpt limit");
    for (const [sessionId, source] of [["prior-newest", newest], ["prior-middle", middle], ["prior-oldest", oldest]]) {
      const selected = readRunnerTranscript({ rootDir: project, runner: "codex", excludeSession: "current-session", sessionId, env: { CODEX_HOME: codexHome } });
      assert.equal(selected.status, "available");
      assert.deepEqual(selected.bytes, readFileSync(source), `${sessionId} must remain fully readable after list selection`);
    }
    const chunks = [];
    const originalWrite = process.stdout.write;
    const originalCodexHome = process.env.CODEX_HOME;
    process.stdout.write = (chunk) => { chunks.push(Buffer.from(chunk)); return true; };
    process.env.CODEX_HOME = codexHome;
    try {
      main(["list", "--root", project, "--runner", "codex", "--exclude-session", "current-session"]);
    } finally {
      process.stdout.write = originalWrite;
      if (originalCodexHome === undefined) delete process.env.CODEX_HOME;
      else process.env.CODEX_HOME = originalCodexHome;
    }
    assert.deepEqual(JSON.parse(Buffer.concat(chunks).toString("utf8")), result);
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});

test("read emits byte-identical selected JSONL while current, foreign, and unknown ids fail closed", () => {
  const fixture = mkdtempSync(join(tmpdir(), "runner-transcript-recovery-"));
  const project = join(fixture, "project");
  const foreign = join(fixture, "foreign");
  const codexHome = join(fixture, "codex-home");
  mkdirSync(project);
  mkdirSync(foreign);
  try {
    const prior = transcript(codexHome, {
      cwd: project,
      sessionId: "prior-design",
      entries: [{ type: "user_message", message: "The external Greenfield input must remain byte-identical." }],
    });
    transcript(codexHome, { cwd: project, sessionId: "current-session" });
    transcript(codexHome, { cwd: foreign, sessionId: "foreign-session" });
    const args = { rootDir: project, runner: "codex", excludeSession: "current-session", env: { CODEX_HOME: codexHome } };
    const selected = readRunnerTranscript({ ...args, sessionId: "prior-design" });
    assert.equal(selected.status, "available");
    assert.deepEqual(selected.bytes, readFileSync(prior));
    assert.match(selected.bytes.toString("utf8"), /external Greenfield input/u);
    for (const sessionId of ["current-session", "foreign-session", "unknown-session"]) {
      const unavailable = readRunnerTranscript({ ...args, sessionId });
      assert.deepEqual(unavailable, {
        schema: "pipeline.runner-transcript-recovery.v1",
        status: "unavailable",
        runner: "codex",
        reason: "requested-session-unavailable",
      });
    }
    const chunks = [];
    const originalWrite = process.stdout.write;
    const originalCodexHome = process.env.CODEX_HOME;
    process.stdout.write = (chunk) => { chunks.push(Buffer.from(chunk)); return true; };
    process.env.CODEX_HOME = codexHome;
    // Justification (G23.forensics Slice B): pin the host identity to the claim so an ambient host session cannot conflict.
    const savedIdentity = { CODEX_SESSION_ID: process.env.CODEX_SESSION_ID, CODEX_THREAD_ID: process.env.CODEX_THREAD_ID };
    process.env.CODEX_SESSION_ID = "current-session";
    process.env.CODEX_THREAD_ID = "current-session";
    try {
      main(["read", "--root", project, "--runner", "codex", "--exclude-session", "current-session", "--session-id", "prior-design"]);
    } finally {
      process.stdout.write = originalWrite;
      if (originalCodexHome === undefined) delete process.env.CODEX_HOME;
      else process.env.CODEX_HOME = originalCodexHome;
      for (const [key, value] of Object.entries(savedIdentity)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
    const stdout = Buffer.concat(chunks);
    assert.deepEqual(stdout, readFileSync(prior));
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------------------------
// ALF-C-N1-02C (item pipeline.forensics-and-audit-evidence-not-reconstructable, Acceptance "A
// project-bound, data-minimising transcript export merges segments ... and reports usage where the
// host supplies it, for all three runners"): `export` / exportRunnerTranscript().
// ---------------------------------------------------------------------------------------------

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

test("export, list and read refuse a claimed current session that differs from the host identity, and still pass when it matches", () => {
  withExportFixture(({ project, codexHome, claudeHome }) => {
    codexSegment(codexHome, "prior.jsonl", { cwd: project, sessionId: "prior", metaTimestamp: stamp("05:00:00"), records: [tokenCount(stamp("05:01:00"), 7)] });
    claudeSegment(claudeHome, project, "prior.jsonl", [claudeUser("claude-prior", project, stamp("04:00:00"))]);
    const base = { rootDir: project, excludeSession: "claimed-session" };
    const codexEnv = (extra) => ({ CODEX_HOME: codexHome, ...extra });
    const refused = (runner, env) => ({ schema: SCHEMA, status: "unavailable", runner, reason: IDENTITY_CONFLICT, env });
    void refused;
    const expectRefusal = (result, runner, label) => {
      assert.equal(result.status, "unavailable", label);
      assert.equal(result.runner, runner, label);
      assert.equal(result.reason, IDENTITY_CONFLICT, label);
    };
    // Codex: the host says "host-session", the caller claims "claimed-session".
    const mismatch = { ...base, runner: "codex", env: codexEnv({ CODEX_THREAD_ID: "host-session" }) };
    expectRefusal(recovery.exportRunnerTranscript({ ...mismatch, sessionId: "prior" }), "codex", "export");
    expectRefusal(recovery.listRunnerTranscripts(mismatch), "codex", "list");
    expectRefusal(recovery.readRunnerTranscript({ ...mismatch, sessionId: "prior" }), "codex", "read");
    // Claude export: the single CLAUDE_CODE_SESSION_ID disagrees with the claim.
    expectRefusal(recovery.exportRunnerTranscript({ ...base, runner: "claude", env: { CLAUDE_CONFIG_DIR: claudeHome, CLAUDE_CODE_SESSION_ID: "host-session" }, sessionId: "claude-prior" }), "claude", "claude export");
    // A matching claim passes on every operation.
    const match = { ...base, runner: "codex", env: codexEnv({ CODEX_THREAD_ID: "claimed-session", CODEX_SESSION_ID: "claimed-session" }) };
    assert.equal(recovery.exportRunnerTranscript({ ...match, sessionId: "prior" }).status, "available");
    assert.equal(recovery.listRunnerTranscripts(match).status, "available");
    assert.equal(recovery.readRunnerTranscript({ ...match, sessionId: "prior" }).status, "available");
    assert.equal(recovery.exportRunnerTranscript({ ...base, runner: "claude", env: { CLAUDE_CONFIG_DIR: claudeHome, CLAUDE_CODE_SESSION_ID: "claimed-session" }, sessionId: "claude-prior" }).status, "available");
  });
});

test("export, list and read refuse conflicting CODEX_SESSION_ID and CODEX_THREAD_ID even when the claim equals one of them", () => {
  withExportFixture(({ project, codexHome }) => {
    codexSegment(codexHome, "prior.jsonl", { cwd: project, sessionId: "prior", metaTimestamp: stamp("05:00:00"), records: [tokenCount(stamp("05:01:00"), 7)] });
    const conflicting = { rootDir: project, runner: "codex", excludeSession: "claimed-session", env: { CODEX_HOME: codexHome, CODEX_SESSION_ID: "claimed-session", CODEX_THREAD_ID: "other-thread" } };
    for (const [label, result] of [
      ["export", recovery.exportRunnerTranscript({ ...conflicting, sessionId: "prior" })],
      ["list", recovery.listRunnerTranscripts(conflicting)],
      ["read", recovery.readRunnerTranscript({ ...conflicting, sessionId: "prior" })],
    ]) {
      assert.equal(result.status, "unavailable", label);
      assert.equal(result.reason, IDENTITY_CONFLICT, label);
    }
  });
});

test("the CLI refuses a claimed current session that conflicts with the host identity", () => {
  withExportFixture(({ project, codexHome }) => {
    codexSegment(codexHome, "prior.jsonl", { cwd: project, sessionId: "prior", metaTimestamp: stamp("05:00:00"), records: [tokenCount(stamp("05:01:00"), 7)] });
    const hostEnv = { CODEX_HOME: codexHome, CODEX_SESSION_ID: "host-session", CODEX_THREAD_ID: "host-session" };
    for (const argv of [
      ["export", "--root", project, "--runner", "codex", "--exclude-session", "claimed-session", "--session-id", "prior"],
      ["list", "--root", project, "--runner", "codex", "--exclude-session", "claimed-session"],
    ]) {
      const printed = JSON.parse(runMain(argv, hostEnv));
      assert.equal(printed.status, "unavailable", argv[0]);
      assert.equal(printed.reason, IDENTITY_CONFLICT, argv[0]);
    }
    const ok = JSON.parse(runMain(["export", "--root", project, "--runner", "codex", "--exclude-session", "host-session", "--session-id", "prior"], hostEnv));
    assert.equal(ok.status, "available");
  });
});

// ---------------------------------------------------------------------------------------------
// AC-175 part B (item pipeline.forensics-and-audit-evidence-not-reconstructable, Acceptance "merges
// segments, child sessions and turn boundaries ... for all three runners"; PO decision D210): child
// provenance and turn markers for Claude and Codex, and the Antigravity export through the brain layout.
// ---------------------------------------------------------------------------------------------

const sidechain = (sessionId, cwd, timestamp, agentId, extra = {}) => ({ type: "user", sessionId, cwd, timestamp, isSidechain: true, agentId, message: { role: "user", content: SECRET }, ...extra });

function withFiveSessions(run) {
  withExportFixture(({ project, codexHome, ...rest }) => {
    ["s1", "s2", "s3", "s4", "s5"].forEach((id, index) => {
      const target = codexSegment(codexHome, `${id}.jsonl`, { cwd: project, sessionId: id, metaTimestamp: stamp(`0${index}:00:00`), records: [tokenCount(stamp(`0${index}:01:00`), index)] });
      const when = new Date(Date.UTC(2026, 8, 1, index, 0, 0));
      utimesSync(target, when, when);
    });
    run({ project, codexHome, ...rest, args: { rootDir: project, runner: "codex", excludeSession: "current-session", env: { CODEX_HOME: codexHome } } });
  });
}

test("G20-31 list paginates with a stable cursor, says when more exists and names the next call, and never silently caps", () => {
  withFiveSessions(({ args }) => {
    const whole = recovery.listRunnerTranscripts(args);
    assert.deepEqual(whole.sessions.map((s) => s.sessionId), ["s5", "s4", "s3", "s2", "s1"]);
    assert.equal(whole.page.more, false, "an unpaged list returns everything and says nothing is left");
    assert.equal(whole.metadataComplete, true);
    const seen = [];
    let cursor;
    let calls = 0;
    for (;;) {
      const page = recovery.listRunnerTranscripts({ ...args, pageSize: 2, ...(cursor === undefined ? {} : { cursor }) });
      assert.equal(page.status, "available");
      assert.ok(page.sessions.length <= 2);
      seen.push(...page.sessions.map((s) => s.sessionId));
      calls += 1;
      if (!page.page.more) { assert.equal(page.page.nextCursor, null); assert.equal(page.page.nextCall, null); break; }
      assert.equal(typeof page.page.nextCursor, "string");
      assert.deepEqual(page.page.nextCall, { operation: "list", pageSize: 2, cursor: page.page.nextCursor });
      cursor = page.page.nextCursor;
    }
    assert.equal(calls, 3);
    assert.deepEqual(seen, ["s5", "s4", "s3", "s2", "s1"]);
    for (const bad of [{ pageSize: 0 }, { pageSize: 1.5 }, { pageSize: 501 }, { pageSize: 2, cursor: "not-a-cursor" }]) {
      assert.equal(recovery.listRunnerTranscripts({ ...args, ...bad }).reason, bad.cursor ? "invalid-cursor" : "invalid-page-size");
    }
  });
});

test("G20-31 list is metadata-incomplete when the enumeration cap truncates, and says so", () => {
  withFiveSessions(({ args }) => {
    const capped = recovery.listRunnerTranscripts({ ...args, limits: { maxCandidates: 3 } });
    assert.equal(capped.status, "available");
    assert.equal(capped.metadataComplete, false);
    assert.equal(capped.page.candidateBoundReached, true);
  });
});

test("G20-31 a session is read window by window to the end and the windows concatenate to the whole read", () => {
  withExportFixture(({ project, codexHome }) => {
    const records = Array.from({ length: 6 }, (_, index) => ({ timestamp: stamp(`05:0${index}:00`), type: "event_msg", payload: { type: "agent_message", message: `event-${index}-${"x".repeat(40)}` } }));
    codexSegment(codexHome, "long.jsonl", { cwd: project, sessionId: "long", metaTimestamp: stamp("05:00:00"), records });
    const args = { rootDir: project, runner: "codex", excludeSession: "current-session", env: { CODEX_HOME: codexHome }, sessionId: "long" };
    const whole = recovery.readRunnerTranscript(args);
    const parts = [];
    let cursor;
    let windows = 0;
    for (;;) {
      const window = recovery.readRunnerTranscriptWindow({ ...args, windowBytes: 150, ...(cursor === undefined ? {} : { cursor }) });
      assert.equal(window.status, "available");
      assert.equal(window.totalBytes, whole.bytes.length);
      assert.ok(window.bytes.length > 0 && window.bytes.at(-1) === 10, "a window holds whole lines only");
      parts.push(window.bytes);
      windows += 1;
      assert.equal(window.metadataComplete, true);
      assert.equal(window.eventsComplete, window.nextCursor === null, "complete only when no window is left unread");
      if (window.nextCursor === null) break;
      assert.equal(window.endOffset < window.totalBytes, true);
      assert.deepEqual(window.nextCall, { operation: "read", windowBytes: 150, cursor: window.nextCursor });
      cursor = window.nextCursor;
    }
    assert.ok(windows > 1);
    assert.deepEqual(Buffer.concat(parts), whole.bytes);
    assert.equal(recovery.readRunnerTranscriptWindow({ ...args, windowBytes: 150, cursor: "bogus" }).reason, "invalid-cursor");
    assert.equal(recovery.readRunnerTranscriptWindow({ ...args, windowBytes: 0 }).reason, "invalid-window-size");
  });
});

test("G20-31 the CLI passes the page and window flags and refuses every other shape", () => {
  withFiveSessions(({ project, args }) => {
    const env = { CODEX_HOME: args.env.CODEX_HOME, CODEX_SESSION_ID: "current-session", CODEX_THREAD_ID: "current-session" };
    const base = ["--root", project, "--runner", "codex", "--exclude-session", "current-session"];
    const page = JSON.parse(runMain(["list", ...base, "--page-size", "2"], env));
    assert.equal(page.sessions.length, 2);
    assert.equal(page.page.more, true);
    const next = JSON.parse(runMain(["list", ...base, "--page-size", "2", "--cursor", page.page.nextCursor], env));
    assert.deepEqual(next.sessions.map((s) => s.sessionId), ["s3", "s2"]);
    const window = JSON.parse(runMain(["read", ...base, "--session-id", "s5", "--window-bytes", "60"], env));
    assert.equal(window.status, "available");
    assert.equal(window.eventsComplete, false);
    assert.equal(typeof window.text, "string");
    const invalid = { schema: SCHEMA, status: "unavailable", runner: "unknown", reason: "invalid-invocation" };
    for (const argv of [
      ["list", ...base, "--cursor", "x"],
      ["list", ...base, "--window-bytes", "60"],
      ["read", ...base, "--session-id", "s5", "--page-size", "2"],
      ["read", ...base, "--session-id", "s5", "--cursor", "x"],
      ["export", ...base, "--session-id", "s5", "--page-size", "2"],
    ]) assert.deepEqual(JSON.parse(runMain(argv, env)), invalid, argv.join(" "));
  });
});

// ---------------------------------------------------------------------------------------------
// C73 S7b item 4 (AC-264 closest accepted criterion, Spec unchanged; Codex greenfield 070_15, CX15): a raw `read` of a large session printed about 1 MiB and the runner cut the
// output in the middle, so the reviewer lost the middle of two sessions. The stated bound is 256 KiB (262144 bytes) of stdout: a session whose raw bytes fit in it is printed
// unchanged (the existing contract); a larger one prints the first page as the JSON window shape (`text`, `nextCursor`, `nextCall`) plus `nextFromLine`, the exact next
// command and the ids of its child rollouts, and every further page (the next command) stays inside the same bound. Cases are written from that statement, not from the code.
// ---------------------------------------------------------------------------------------------
const READ_BOUND = 262_144;

const pagedRecords = (count, message) => Array.from({ length: count }, (_, index) => ({ timestamp: stamp("06:00:00"), type: "event_msg", payload: { type: "agent_message", message: `${index}:${message}` } }));

const readEnv = (codexHome) => ({ CODEX_HOME: codexHome, CODEX_SESSION_ID: "current-session", CODEX_THREAD_ID: "current-session" });

/** Read a session to its end through the CLI exactly as an agent would: the first call, then every printed `nextCommand`. */
function readAllPages(project, codexHome, sessionId) {
  const env = readEnv(codexHome);
  let out = runMain(["read", "--root", project, "--runner", "codex", "--exclude-session", "current-session", "--session-id", sessionId], env);
  const pages = [];
  for (let guard = 0; guard < 400; guard += 1) {
    const size = Buffer.byteLength(out);
    let page;
    try { page = JSON.parse(out); } catch { assert.fail(`the read printed ${size} bytes of raw JSONL (above the ${READ_BOUND} bound), not a page`); }
    pages.push({ page, size });
    if (page.eventsComplete === true) break;
    assert.equal(typeof page.nextCommand, "string", "an unfinished page names its next command");
    const words = page.nextCommand.split(" ");
    assert.deepEqual(words.slice(0, 1), ["node"]);
    assert.match(words[1], /runner-transcript-recovery\.mjs$/u);
    out = runMain(words.slice(2), env);
  }
  return pages;
}

test("C73 S7b CX15: a raw read above the bound prints the first page with nextFromLine and the exact next command, never more than the bound, and the pages rebuild the session", () => {
  withExportFixture(({ project, codexHome }) => {
    const file = codexSegment(codexHome, "big.jsonl", { cwd: project, sessionId: "big", metaTimestamp: stamp("06:00:00"), records: pagedRecords(400, "x".repeat(1500)) });
    const whole = readFileSync(file);
    assert.ok(whole.length > 2 * READ_BOUND, "the fixture is well above the bound");
    const pages = readAllPages(project, codexHome, "big");
    assert.ok(pages.length >= 3, `the session needs several pages, got ${pages.length}`);
    for (const { size } of pages) assert.ok(size <= READ_BOUND, `a printed page is at most ${READ_BOUND} bytes, got ${size}`);
    let text = "";
    for (const { page } of pages) {
      assert.equal(page.status, "available");
      text += page.text;
      if (page.eventsComplete) {
        assert.equal(page.nextCommand ?? null, null);
        assert.equal(page.nextFromLine ?? null, null);
      } else {
        assert.equal(page.nextFromLine, text.split("\n").length, "nextFromLine is the line the next page starts at (1-based)");
        assert.match(page.nextCommand, new RegExp(`^node \\S+runner-transcript-recovery\\.mjs read --root \\S+ --runner codex --exclude-session current-session --session-id big --window-bytes \\d{1,9} --cursor [A-Za-z0-9_.-]{1,1024}$`, "u"));
      }
    }
    assert.ok(pages[0].page.eventsComplete === false);
    assert.deepEqual(Buffer.from(text), whole, "the pages concatenate to the whole session, no byte lost");
  });
});

test("C73 S7b CX15: a quote-heavy session (JSON escaping doubles every quote) stays inside the bound on every page", () => {
  withExportFixture(({ project, codexHome }) => {
    const file = codexSegment(codexHome, "quotes.jsonl", { cwd: project, sessionId: "quotes", metaTimestamp: stamp("06:00:00"), records: pagedRecords(500, '"'.repeat(900)) });
    const whole = readFileSync(file);
    const pages = readAllPages(project, codexHome, "quotes");
    assert.ok(pages.length >= 3);
    for (const { size } of pages) assert.ok(size <= READ_BOUND, `a printed page is at most ${READ_BOUND} bytes, got ${size}`);
    assert.deepEqual(Buffer.from(pages.map(({ page }) => page.text).join("")), whole);
  });
});

// C102-W1 restatement (supersedes C73 S7b CX15's unbounded-line emission, which deadlocked JSON tool-output limits):
// a single line longer than the page window is replaced by a bounded `pipeline_oversized_line_omitted` JSONL marker
// with its byteLength & sha256 so EVERY page keeps the READ_BOUND and pagination never deadlocks.
test("C73 S7b CX15 (restated C102-W1): a single line longer than the page window is omitted with byteLength and sha256 so every page keeps the bound", () => {
  withExportFixture(({ project, codexHome }) => {
    const records = [...pagedRecords(5, "a".repeat(1000)), ...pagedRecords(1, "y".repeat(300_000)), ...pagedRecords(5, "b".repeat(1000))];
    const file = codexSegment(codexHome, "wide.jsonl", { cwd: project, sessionId: "wide", metaTimestamp: stamp("06:00:00"), records });
    const rawLines = readFileSync(file, "utf8").split("\n").filter(Boolean);
    const wideRaw = Buffer.from(`${rawLines[6]}\n`, "utf8");
    const wideSha = createHash("sha256").update(wideRaw).digest("hex");
    const pages = readAllPages(project, codexHome, "wide");
    assert.ok(pages.every(({ size }) => size <= READ_BOUND), "every page stays within READ_BOUND");
    assert.ok(pages.every(({ page }) => page.lineExceedsBound === undefined));
    const omitted = pages.filter(({ page }) => page.oversizedLinesOmitted === 1);
    assert.equal(omitted.length, 1);
    const parsedLines = pages.flatMap(({ page }) => page.text.split("\n").filter(Boolean).map((line) => JSON.parse(line)));
    assert.equal(parsedLines.length, rawLines.length);
    assert.equal(parsedLines[6].type, "pipeline_oversized_line_omitted");
    assert.equal(parsedLines[6].byteLength, wideRaw.length);
    assert.equal(parsedLines[6].sha256, wideSha);
    assert.equal(parsedLines[1].payload.message, `0:${"a".repeat(1000)}`);
    assert.equal(parsedLines.at(-1).payload.message, `4:${"b".repeat(1000)}`);
  });
});

test("C73 S7b CX15: a session within the bound is printed byte for byte as before, with no paging wrapper; the first page names the child rollouts by id only", () => {
  withExportFixture(({ project, foreign, codexHome }) => {
    const small = codexSegment(codexHome, "small.jsonl", { cwd: project, sessionId: "small", metaTimestamp: stamp("06:00:00"), records: pagedRecords(20, "s".repeat(500)) });
    const exact = Buffer.from(readFileSync(small));
    assert.ok(exact.length < READ_BOUND);
    const env = readEnv(codexHome);
    const base = ["--root", project, "--runner", "codex", "--exclude-session", "current-session"];
    assert.deepEqual(Buffer.from(runMain(["read", ...base, "--session-id", "small"], env)), exact);
    const childOf = (parent) => ({ source: { subagent: { thread_spawn: { parent_thread_id: parent, depth: 1 } } } });
    codexSegment(codexHome, "big.jsonl", { cwd: project, sessionId: "big", metaTimestamp: stamp("06:00:00"), records: pagedRecords(300, "x".repeat(1500)) });
    const childB = codexSegment(codexHome, "child-b.jsonl", { cwd: project, sessionId: "child-b", metaTimestamp: stamp("06:01:00"), records: pagedRecords(3, "kid"), metaExtra: childOf("big") });
    codexSegment(codexHome, "child-a.jsonl", { cwd: project, sessionId: "child-a", metaTimestamp: stamp("06:02:00"), records: pagedRecords(3, "kid"), metaExtra: childOf("big") });
    codexSegment(codexHome, "other-child.jsonl", { cwd: project, sessionId: "other-child", metaTimestamp: stamp("06:03:00"), records: pagedRecords(3, "kid"), metaExtra: childOf("small") });
    codexSegment(codexHome, "foreign-child.jsonl", { cwd: foreign, sessionId: "foreign-child", metaTimestamp: stamp("06:04:00"), records: pagedRecords(3, "kid"), metaExtra: childOf("big") });
    const first = JSON.parse(runMain(["read", ...base, "--session-id", "big"], env));
    assert.deepEqual(first.childSessionIds, ["child-a", "child-b"], "the children of THIS session in this project, ids only, sorted");
    assert.equal(JSON.stringify(first).includes("kid"), false, "no child content is printed");
    assert.deepEqual(Buffer.from(runMain(["read", ...base, "--session-id", "child-b"], env)), Buffer.from(readFileSync(childB)), "a named child is readable with the same command");
    const second = JSON.parse(runMain(["read", ...base, "--session-id", "big", "--window-bytes", "60"], env));
    assert.equal(typeof second.nextCommand, "string", "an explicit window carries its next command too");
    assert.equal(typeof second.nextFromLine, "number");
  });
});

test("C73 S7b CX15: the child list of a page is capped at 25 ids and counted, so the page stays inside the bound", () => {
  withExportFixture(({ project, codexHome }) => {
    codexSegment(codexHome, "big.jsonl", { cwd: project, sessionId: "big", metaTimestamp: stamp("06:00:00"), records: pagedRecords(300, "x".repeat(1500)) });
    const ids = Array.from({ length: 30 }, (_, index) => `child-${String(index).padStart(2, "0")}`);
    ids.forEach((id, index) => codexSegment(codexHome, `${id}.jsonl`, { cwd: project, sessionId: id, metaTimestamp: stamp("06:01:00"), records: pagedRecords(1, "kid"),
      metaExtra: { source: { subagent: { thread_spawn: { parent_thread_id: "big", depth: 1 + (index % 2) } } } } }));
    const out = runMain(["read", "--root", project, "--runner", "codex", "--exclude-session", "current-session", "--session-id", "big"], readEnv(codexHome));
    assert.ok(Buffer.byteLength(out) <= READ_BOUND);
    const first = JSON.parse(out);
    assert.equal(first.childSessionCount, 30);
    assert.deepEqual(first.childSessionIds, ids.slice(0, 25));
  });
});

test("C73 S7b CX15: a path with a space is quoted in the next command, which runs as printed", () => {
  const fixture = mkdtempSync(join(tmpdir(), "runner transcript space-"));
  const project = join(fixture, "my project");
  mkdirSync(project);
  try {
    const codexHome = join(fixture, "codex home");
    codexSegment(codexHome, "big.jsonl", { cwd: project, sessionId: "big", metaTimestamp: stamp("06:00:00"), records: pagedRecords(300, "x".repeat(1500)) });
    const env = readEnv(codexHome);
    const first = JSON.parse(runMain(["read", "--root", project, "--runner", "codex", "--exclude-session", "current-session", "--session-id", "big"], env));
    assert.ok(first.nextCommand.includes(`--root '${project}'`), first.nextCommand);
    const words = [...first.nextCommand.matchAll(/'([^']*)'|(\S+)/gu)].map((match) => match[1] ?? match[2]);
    const second = JSON.parse(runMain(words.slice(2), env));
    assert.equal(second.status, "available");
    assert.equal(second.startOffset, first.endOffset, "the printed command continues exactly where the first page ended");
  } finally { rmSync(fixture, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------------------------------------
// C73 S7 item 1 (AC-264 closest accepted criterion, Spec unchanged; Claude greenfield 070_15 P-A "transcript forensics is not possible from a governed session"):
// `audit --root <root> [--runner claude|codex] [--session <id> [--from-line N] [--max-lines M]]` is the ONE read-only route to the transcripts of THIS project on the current runner.
// It takes no `--exclude-session` and so binds no identity (claimedSessionConflict stays on every other verb), writes nothing, lists the current session too and marks it,
// and prints only bounded fields (record number, kind, role, time, tool names, refusal codes): never a path, a message, a tool input or a tool result's text.
// ---------------------------------------------------------------------------------------------
const AUDIT_TOOL_INPUT = "SECRET-TOOL-INPUT-never-printed";

const guardDenial = (code) => `PreToolUse:Bash hook error: [command hook 1]: BLOCKED (guard-lifecycle-ready, plugin pipeline-core): ${code}: refused ${SECRET}`;

const auditToolUse = (sessionId, cwd, timestamp, id, name, toolUseId) => ({
  type: "assistant", sessionId, cwd, timestamp,
  message: { id, role: "assistant", model: "claude-sonnet-5-5", content: [{ type: "tool_use", id: toolUseId, name, input: { command: AUDIT_TOOL_INPUT } }] },
});

const auditResult = (sessionId, cwd, timestamp, toolUseId, text, isError) => ({
  type: "user", sessionId, cwd, timestamp,
  message: { role: "user", content: [{ type: "tool_result", tool_use_id: toolUseId, content: text, ...(isError ? { is_error: true } : {}) }] },
});

function treeDigest(directory) {
  const rows = [];
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) walk(path); else rows.push(`${path}:${sha256Of(readFileSync(path))}`);
    }
  };
  walk(directory);
  return rows.join("\n");
}

const NO_RUNNER_ENV = { CLAUDE_CODE_SESSION_ID: "", CODEX_SESSION_ID: "", CODEX_THREAD_ID: "" };

const auditRun = (argv, env) => JSON.parse(runMain(["audit", ...argv], { ...NO_RUNNER_ENV, ...env }));

test("C73 S7 audit (Claude): lists the sessions of THIS project including the current one, marks it, reads no other project and writes nothing", () => {
  withExportFixture(({ fixture, project, foreign, claudeHome }) => {
    claudeSegment(claudeHome, project, "prior.jsonl", [claudeUser("claude-prior", project, stamp("04:00:00"))]);
    claudeSegment(claudeHome, project, "current.jsonl", [claudeUser("claude-current", project, stamp("05:00:00"))]);
    claudeSegment(claudeHome, project, "stray.jsonl", [claudeUser("claude-stray", foreign, stamp("06:00:00"))]);
    claudeSegment(claudeHome, foreign, "other.jsonl", [claudeUser("claude-foreign", foreign, stamp("07:00:00"))]);
    const env = { CLAUDE_CONFIG_DIR: claudeHome, CLAUDE_CODE_SESSION_ID: "claude-current" };
    const before = treeDigest(fixture);
    const printed = runMain(["audit", "--root", project], { ...NO_RUNNER_ENV, ...env });
    assert.equal(treeDigest(fixture), before, "the audit writes nothing, in the project, the runner store or anywhere else in the fixture");
    const listed = JSON.parse(printed);
    assert.equal(listed.status, "available", printed);
    assert.equal(listed.schema, SCHEMA);
    assert.equal(listed.runner, "claude", "the runner is the one the environment names");
    assert.deepEqual(listed.sessions.map((entry) => [entry.sessionId, entry.current]).sort(), [["claude-current", true], ["claude-prior", false]]);
    for (const needle of [SECRET, fixture, "claude-foreign", "claude-stray"]) assert.equal(printed.includes(needle), false, `not printed: ${needle.slice(0, 20)}`);
    assert.equal(auditRun(["--root", project, "--runner", "claude"], { CLAUDE_CONFIG_DIR: claudeHome }).sessions.every((entry) => entry.current === null), true, "no host identity: current is unknown, never guessed");
  });
});

test("C73 S7 audit (Claude): one session prints a bounded digest, pairs a refusal code with its result, and never prints a message, an input or a result text", () => {
  withExportFixture(({ project, claudeHome }) => {
    const S = "claude-audited";
    claudeSegment(claudeHome, project, "audited.jsonl", [
      claudeUser(S, project, stamp("09:00:00")),
      auditToolUse(S, project, stamp("09:00:01"), "m1", "Bash", "tu1"),
      auditResult(S, project, stamp("09:00:02"), "tu1", guardDenial("GUARD-READ-COMMAND-UNSUPPORTED"), true),
      auditToolUse(S, project, stamp("09:00:03"), "m2", "Read", "tu2"),
      auditResult(S, project, stamp("09:00:04"), "tu2", `Error: boom ${SECRET} SOME-UPPER-CASE-WORDS`, true),
      auditResult(S, project, stamp("09:00:05"), "tu2", "a document that merely mentions GUARD-NOT-A-REFUSAL", false),
    ]);
    const env = { CLAUDE_CONFIG_DIR: claudeHome, CLAUDE_CODE_SESSION_ID: "another-session" };
    const printed = runMain(["audit", "--root", project, "--session", S], { ...NO_RUNNER_ENV, ...env });
    const digest = JSON.parse(printed);
    assert.equal(digest.status, "available", printed);
    assert.equal(digest.sessionId, S);
    assert.equal(digest.summary.recordCount, 6);
    assert.equal(digest.summary.toolCallCount, 2);
    assert.deepEqual(digest.summary.toolsByName, { Bash: 1, Read: 1 });
    assert.deepEqual(digest.summary.refusalsByCode, { "GUARD-READ-COMMAND-UNSUPPORTED": 1 }, "only the guard's exact denial form of an error result counts; a code in prose or in a non-error result does not");
    assert.equal(digest.summary.firstTimestamp, stamp("09:00:00"));
    assert.equal(digest.summary.lastTimestamp, stamp("09:00:05"));
    assert.deepEqual(digest.window, { fromLine: 1, toLine: 6, returned: 6, total: 6, nextFromLine: null });
    assert.deepEqual(digest.records[1], { record: 2, kind: "assistant", role: "assistant", at: stamp("09:00:01"), tools: ["Bash"] });
    assert.deepEqual(digest.records[2].refusals, ["GUARD-READ-COMMAND-UNSUPPORTED"]);
    for (const needle of [SECRET, "SECRET-BODY", AUDIT_TOOL_INPUT, "SOME-UPPER-CASE", "GUARD-NOT-A-REFUSAL", claudeHome]) assert.equal(printed.includes(needle), false, `not printed: ${needle.slice(0, 20)}`);
    const windowed = auditRun(["--root", project, "--runner", "claude", "--session", S, "--from-line", "3", "--max-lines", "2"], { CLAUDE_CONFIG_DIR: claudeHome });
    assert.deepEqual(windowed.window, { fromLine: 3, toLine: 4, returned: 2, total: 6, nextFromLine: 5 });
    assert.deepEqual(windowed.records.map((entry) => entry.record), [3, 4]);
    assert.equal(windowed.summary.recordCount, 6, "the summary covers the whole session whatever the window");
    assert.equal(auditRun(["--root", project, "--runner", "claude", "--session", S, "--from-line", "5"], { CLAUDE_CONFIG_DIR: claudeHome }).window.nextFromLine, null);
    assert.equal(auditRun(["--root", project, "--runner", "claude", "--session", "claude-nobody"], { CLAUDE_CONFIG_DIR: claudeHome }).reason, "requested-session-unavailable");
  });
});

test("C73 S7 audit (Claude): the session the audit itself runs in can be digested (current: true), where `export` would have excluded it", () => {
  withExportFixture(({ project, claudeHome }) => {
    const S = "claude-current";
    claudeSegment(claudeHome, project, "current.jsonl", [claudeUser(S, project, stamp("09:00:00")), auditToolUse(S, project, stamp("09:00:01"), "m1", "Bash", "tu1")]);
    const env = { CLAUDE_CONFIG_DIR: claudeHome, CLAUDE_CODE_SESSION_ID: S };
    const digest = auditRun(["--root", project, "--session", S], env);
    assert.equal(digest.status, "available", JSON.stringify(digest));
    assert.equal(digest.current, true);
    assert.equal(digest.summary.toolCallCount, 1);
    assert.equal(JSON.parse(runMain(["export", "--root", project, "--runner", "claude", "--exclude-session", S, "--session-id", S], { ...NO_RUNNER_ENV, ...env })).status, "unavailable", "export still leaves the claimed current session out");
  });
});

test("C73 S7 audit: it binds no identity, so a claim is refused as an invocation and the claim check stays on export, list and read", () => {
  withExportFixture(({ project, codexHome, claudeHome }) => {
    claudeSegment(claudeHome, project, "prior.jsonl", [claudeUser("claude-prior", project, stamp("04:00:00"))]);
    codexSegment(codexHome, "prior.jsonl", { cwd: project, sessionId: "prior", metaTimestamp: stamp("05:00:00"), records: [tokenCount(stamp("05:01:00"), 7)] });
    const env = { CLAUDE_CONFIG_DIR: claudeHome, CLAUDE_CODE_SESSION_ID: "host-session" };
    assert.equal(auditRun(["--root", project], env).status, "available", "a host identity that differs from nothing claimed is no conflict");
    for (const argv of [["--root", project, "--exclude-session", "claimed-session"], ["--root", project, "--from-line", "2"], ["--root", project, "--session", "claude-prior", "--max-lines", "501"],
      ["--root", project, "--session", "claude-prior", "--max-lines", "0"], ["--root", project, "--runner", "gemini"], ["--root", project, "--session", "claude-prior", "--session", "x"], []]) {
      assert.deepEqual(auditRun(argv, env), { schema: SCHEMA, status: "unavailable", runner: "unknown", reason: "invalid-invocation" }, JSON.stringify(argv));
    }
    // The claim route is unchanged: a conflicting claim is still refused, and neither verb is reachable without a claimed session.
    const conflict = JSON.parse(runMain(["export", "--root", project, "--runner", "claude", "--exclude-session", "claimed-session", "--session-id", "claude-prior"], { ...NO_RUNNER_ENV, ...env }));
    assert.equal(conflict.reason, IDENTITY_CONFLICT);
    for (const argv of [["export", "--root", project, "--runner", "claude", "--session-id", "claude-prior"], ["list", "--root", project, "--runner", "codex"], ["read", "--root", project, "--runner", "codex", "--session-id", "prior"]]) {
      assert.equal(JSON.parse(runMain(argv, { ...NO_RUNNER_ENV, ...env })).reason, "invalid-invocation", argv[0]);
    }
    assert.equal(recovery.exportRunnerTranscript({ rootDir: project, runner: "claude", env: { CLAUDE_CONFIG_DIR: claudeHome }, sessionId: "claude-prior" }).reason, "current-session-identity-unavailable", "the library default still demands the excluded session");
    assert.equal(recovery.listRunnerTranscripts({ rootDir: project, runner: "codex", env: { CODEX_HOME: codexHome } }).reason, "current-session-identity-unavailable");
  });
});

test("C73 S7 audit (Codex): lists the sessions of this working directory including the current one and digests one session without a rollout line or a call text", () => {
  withExportFixture(({ fixture, project, foreign, codexHome }) => {
    const call = (call_id) => ({ timestamp: stamp("10:00:02"), type: "response_item", payload: { type: "function_call", name: "exec_command", call_id, arguments: AUDIT_TOOL_INPUT } });
    const output = (call_id, text) => ({ timestamp: stamp("10:00:03"), type: "response_item", payload: { type: "function_call_output", call_id, output: text } });
    codexSegment(codexHome, "rollout-2026-09-01T10-00-00-aaaa.jsonl", { cwd: project, sessionId: "codex-audited", metaTimestamp: stamp("10:00:00"), records: [
      { timestamp: stamp("10:00:01"), type: "event_msg", payload: { type: "user_message", message: SECRET } },
      call("c1"), output("c1", guardDenial("GUARD-OPERATOR-UNAPPROVED")), call("c2"), output("c2", "exit 0 GUARD-SUCCESS-NOTE"),
    ] });
    codexSegment(codexHome, "rollout-2026-09-01T11-00-00-bbbb.jsonl", { cwd: project, sessionId: "codex-current", metaTimestamp: stamp("11:00:00"), records: [] });
    codexSegment(codexHome, "rollout-2026-09-01T12-00-00-cccc.jsonl", { cwd: foreign, sessionId: "codex-foreign", metaTimestamp: stamp("12:00:00"), records: [] });
    const env = { CODEX_HOME: codexHome, CODEX_SESSION_ID: "codex-current", CODEX_THREAD_ID: "codex-current" };
    const before = treeDigest(fixture);
    const listedText = runMain(["audit", "--root", project], { ...NO_RUNNER_ENV, ...env });
    const listed = JSON.parse(listedText);
    assert.equal(listed.runner, "codex");
    assert.deepEqual(listed.sessions.map((entry) => [entry.sessionId, entry.current]).sort(), [["codex-audited", false], ["codex-current", true]]);
    assert.equal(listedText.includes("codex-foreign") || listedText.includes(fixture), false);
    const printed = runMain(["audit", "--root", project, "--session", "codex-audited"], { ...NO_RUNNER_ENV, ...env });
    assert.equal(treeDigest(fixture), before, "writes nothing");
    const digest = JSON.parse(printed);
    assert.equal(digest.status, "available", printed);
    assert.equal(digest.summary.toolCallCount, 2);
    assert.deepEqual(digest.summary.toolsByName, { exec_command: 2 });
    assert.deepEqual(digest.summary.refusalsByCode, { "GUARD-OPERATOR-UNAPPROVED": 1 }, "a success note carrying a code is not a refusal");
    for (const needle of [SECRET, AUDIT_TOOL_INPUT, "GUARD-SUCCESS-NOTE", fixture]) assert.equal(printed.includes(needle), false, `not printed: ${needle.slice(0, 20)}`);
  });
});

test("C73 S7 audit: the digest is bounded per field (a code over 80 characters, an odd kind, role or tool name, a window past the end) and never throws on a malformed record", async () => {
  const { auditDigest } = await import("../lib/runner-transcript-recovery-cli-support.mjs");
  const denied = (code) => ({ type: "user", message: { role: "user", content: [{ type: "tool_result", is_error: true, content: `BLOCKED (hook): ${code}` }] } });
  const digest = auditDigest("claude", [
    denied(`${"A".repeat(81)}-B`), denied("GUARD-OK-CODE"), null, "text", 7,
    { type: "Odd Type!", message: { role: "ROLE X", content: [{ type: "tool_use", name: "bad name with spaces" }, null, "x"] }, isSidechain: true },
  ], { fromLine: 1, maxLines: 500 });
  assert.deepEqual(digest.summary.refusalsByCode, { "GUARD-OK-CODE": 1 });
  assert.equal(digest.summary.recordCount, 6);
  assert.equal(digest.summary.sidechainRecordCount, 1);
  assert.deepEqual(digest.records[5], { record: 6, kind: "other", role: "other", at: null, tools: ["other"], sidechain: true });
  assert.deepEqual(digest.records[2], { record: 3, kind: "other", role: null, at: null });
  const past = auditDigest("claude", [denied("GUARD-OK-CODE")], { fromLine: 9, maxLines: 5 });
  assert.deepEqual(past.window, { fromLine: 9, toLine: 8, returned: 0, total: 1, nextFromLine: null });
  assert.deepEqual(past.records, []);
});

test("C73 G9a audit digest: refusals and tool calls inside child sessions are counted in refusalsByCode next to the session's own, and a session without children keeps its old shape", async () => {
  const { auditDigest } = await import("../lib/runner-transcript-recovery-cli-support.mjs");
  const denied = (code) => ({ type: "user", message: { role: "user", content: [{ type: "tool_result", is_error: true, content: `BLOCKED (hook): ${code}` }] } });
  const used = (name) => ({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", name }] } });
  const own = [denied("GUARD-A-B"), used("Bash")];
  const kidOne = [denied("GUARD-A-B"), denied("GUARD-C-D"), used("Read"), used("Read")];
  const kidTwo = [denied("GUARD-C-D")];
  const alone = auditDigest("claude", own, {});
  assert.deepEqual(alone.summary, { recordCount: 2, toolCallCount: 1, toolsByName: { Bash: 1 }, refusalsByCode: { "GUARD-A-B": 1 }, sidechainRecordCount: 0 }, "no children: the earlier shape, key for key");
  const joined = auditDigest("claude", own, {}, [kidOne, kidTwo, null, "text", 7]);
  assert.deepEqual(joined.summary.refusalsByCode, { "GUARD-A-B": 2, "GUARD-C-D": 2 });
  assert.equal(joined.summary.childSessionCount, 2, "only a record list counts as a child session");
  assert.equal(joined.summary.childRefusalCount, 3);
  assert.equal(joined.summary.childToolCallCount, 2);
  assert.equal(joined.summary.toolCallCount, 1, "the session's own tool calls keep their meaning");
  assert.deepEqual(joined.summary.toolsByName, { Bash: 1 });
  assert.equal(joined.summary.recordCount, 2);
  assert.equal(joined.records.length, 2, "the window lists the session's own records only");
});

// C75-C (R-3, AC-264 closest accepted criterion, Spec unchanged): the audit route lists the Antigravity brain of the per-user home (`<home>/.gemini/antigravity/brain/<conversation>/.system_generated/
// logs/transcript.jsonl`, the layout of lib/current-session-artifact-export.mjs) and keeps the conversations whose transcript names THIS project's root, plus the children a kept conversation's own
// subagent descriptors (`.system_generated/subagents/<child>.json`, the file lib/agy-native-goldfish.mjs reads) name. The fixture's shape is built from those two readers only.
const AGY_MAIN = "11111111-1111-4111-8111-111111111111";
const AGY_CHILD = "22222222-2222-4222-8222-222222222222";
const AGY_FOREIGN = "33333333-3333-4333-8333-333333333333";
const agyStepRows = (project, mentions) => [
  { step_index: 0, source: "USER_EXPLICIT", type: "USER_INPUT", status: "DONE", created_at: "2026-09-01T10:00:00.000Z", content: "start" },
  { step_index: 1, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: "2026-09-01T10:00:02.000Z", input_tokens: 10, output_tokens: 2, cache_read_tokens: 1, model: "gemini-3.8-flash-medium", tool_calls: [{ name: "run_command", args: { CommandLine: "ls" } }] },
  { step_index: 2, source: "MODEL", type: "GENERIC", status: "DONE", created_at: "2026-09-01T10:00:03.000Z", content: mentions ? `working in ${project}` : "elsewhere" },
];
function agyBrainFixture(fixture, project, foreign) {
  const home = join(fixture, "agy-home");
  const brain = join(home, ".gemini", "antigravity", "brain");
  const write = (id, rows) => {
    const logs = join(brain, id, ".system_generated", "logs");
    mkdirSync(logs, { recursive: true });
    writeFileSync(join(logs, "transcript.jsonl"), `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`);
  };
  write(AGY_MAIN, agyStepRows(project, true));
  write(AGY_CHILD, agyStepRows(project, false));
  write(AGY_FOREIGN, agyStepRows(foreign, true));
  const subagents = join(brain, AGY_MAIN, ".system_generated", "subagents");
  mkdirSync(subagents, { recursive: true });
  writeFileSync(join(subagents, `${AGY_CHILD}.json`), JSON.stringify({ conversationId: AGY_CHILD, subagentDescriptor: { typeName: "pipeline-core:critic", role: "reviewer" }, state: "DONE", spawnStepIndex: 1 }));
  return { home, env: { HOME: home, USERPROFILE: home } };
}

test("C75-C audit (Antigravity): the brain is listed for THIS project only, children carry the role their descriptor names, nothing prints a path; an unlistable or unmatched brain is typed", () => {
  withExportFixture(({ fixture, project, foreign }) => {
    const { home, env } = agyBrainFixture(fixture, project, foreign);
    const listed = auditRun(["--root", project, "--runner", "antigravity"], env);
    assert.equal(listed.status, "available", JSON.stringify(listed));
    assert.deepEqual([listed.runner, listed.total, listed.sessions.map((entry) => entry.sessionId).sort()], ["antigravity", 2, [AGY_MAIN, AGY_CHILD].sort()]);
    const main = auditRun(["--root", project, "--runner", "antigravity", "--session", AGY_MAIN], env);
    assert.equal(main.status, "available", JSON.stringify(main));
    assert.deepEqual([main.summary.recordCount, main.summary.sessionRole], [3, { child: false, agentType: null }]);
    const child = auditRun(["--root", project, "--runner", "antigravity", "--session", AGY_CHILD], env);
    assert.deepEqual(child.summary.sessionRole, { child: true, agentType: "critic" });
    assert.equal(auditRun(["--root", project, "--runner", "antigravity", "--session", AGY_FOREIGN], env).reason, "requested-session-unavailable", "another project's conversation is never digested");
    for (const text of [JSON.stringify(listed), JSON.stringify(main), JSON.stringify(child)]) for (const needle of [project, home, "working in"]) assert.equal(text.includes(needle), false, "no path and no text");
    const other = join(fixture, "other-project");
    mkdirSync(other);
    assert.equal(auditRun(["--root", other, "--runner", "antigravity"], env).reason, "no-project-matching-transcript");
    const empty = join(fixture, "empty-home");
    mkdirSync(empty);
    assert.equal(auditRun(["--root", project, "--runner", "antigravity"], { HOME: empty, USERPROFILE: empty }).reason, "antigravity-brain-not-listable");
  });
});

test("C73 S7 audit: Antigravity and an unresolvable or ambiguous runner are typed, never guessed", () => {
  withExportFixture(({ fixture, project, claudeHome, codexHome }) => {
    const noBrain = join(fixture, "no-brain-home"); // an empty per-user home: this case never reads a real machine's brain
    mkdirSync(noBrain);
    assert.deepEqual(auditRun(["--root", project, "--runner", "antigravity"], { HOME: noBrain, USERPROFILE: noBrain }), { schema: SCHEMA, status: "unavailable", runner: "antigravity", reason: "antigravity-brain-not-listable" });
    assert.deepEqual(auditRun(["--root", project], {}), { schema: SCHEMA, status: "unavailable", runner: "unknown", reason: "runner-not-resolvable" });
    assert.deepEqual(auditRun(["--root", project], { CLAUDE_CODE_SESSION_ID: "a-session", CODEX_SESSION_ID: "b-session", CODEX_THREAD_ID: "b-session", CLAUDE_CONFIG_DIR: claudeHome, CODEX_HOME: codexHome }),
      { schema: SCHEMA, status: "unavailable", runner: "unknown", reason: "runner-not-resolvable" });
    assert.equal(auditRun(["--root", project, "--runner", "claude"], { CLAUDE_CONFIG_DIR: claudeHome }).reason, "runner-session-storage-unavailable");
  });
});

// GF16-7: antigravityBrainRoot probes .gemini/antigravity-cli/brain then .gemini/antigravity/brain; omitting --runner resolves antigravity when brain sessions match.
test("GF16-7: antigravityBrainRoot prefers antigravity-cli over antigravity and omitting --runner resolves antigravity automatically", async () => {
  const { antigravityBrainRoot } = await import("../lib/agy-native-goldfish.mjs");
  const base = mkdtempSync(join(tmpdir(), "gf16-7-brain-"));
  try {
    const emptyHome = join(base, "empty");
    const legacyHome = join(base, "legacy");
    const cliHome = join(base, "cli");
    const bothHome = join(base, "both");
    mkdirSync(emptyHome, { recursive: true });
    mkdirSync(join(legacyHome, ".gemini", "antigravity", "brain"), { recursive: true });
    mkdirSync(join(cliHome, ".gemini", "antigravity-cli", "brain"), { recursive: true });
    mkdirSync(join(bothHome, ".gemini", "antigravity", "brain"), { recursive: true });
    mkdirSync(join(bothHome, ".gemini", "antigravity-cli", "brain"), { recursive: true });
    assert.equal(antigravityBrainRoot(emptyHome), join(emptyHome, ".gemini", "antigravity-cli", "brain"));
    assert.equal(antigravityBrainRoot(legacyHome), join(legacyHome, ".gemini", "antigravity", "brain"));
    assert.equal(antigravityBrainRoot(cliHome), join(cliHome, ".gemini", "antigravity-cli", "brain"));
    assert.equal(antigravityBrainRoot(bothHome), join(bothHome, ".gemini", "antigravity-cli", "brain"));
    withExportFixture(({ fixture, project }) => {
      const cliBrain = join(fixture, "agy-cli-home");
      const logs = join(cliBrain, ".gemini", "antigravity-cli", "brain", AGY_MAIN, ".system_generated", "logs");
      mkdirSync(logs, { recursive: true });
      writeFileSync(join(logs, "transcript.jsonl"), `${agyStepRows(project, true).map((row) => JSON.stringify(row)).join("\n")}\n`);
      const env = { HOME: cliBrain, USERPROFILE: cliBrain };
      const withFlag = auditRun(["--root", project, "--runner", "antigravity"], env);
      assert.equal(withFlag.status, "available", JSON.stringify(withFlag));
      const autoDetected = auditRun(["--root", project], env);
      assert.equal(autoDetected.status, "available", JSON.stringify(autoDetected));
      assert.equal(autoDetected.runner, "antigravity");
      assert.equal(autoDetected.sessions[0].sessionId, AGY_MAIN);
    });
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("AGY18-P0-2: listAntigravityBrain matches Windows drive-letter case, forward/backslash, and JSON-escaped variants", async () => {
  const { listAntigravityBrain } = await import("../lib/agy-native-goldfish.mjs");
  const base = mkdtempSync(join(tmpdir(), "agy18-p0-2-winbrain-"));
  try {
    const ids = [
      "11111111-1111-4111-8111-111111111111",
      "22222222-2222-4222-8222-222222222222",
      "33333333-3333-4333-8333-333333333333",
      "44444444-4444-4444-8444-444444444444",
    ];
    const lines = [
      JSON.stringify({ cwd: "d:\\Work\\repo" }),
      JSON.stringify({ cwd: "D:/Work/repo" }),
      JSON.stringify({ cwd: "d:/Work/repo" }),
      JSON.stringify({ cwd: "C:\\Other\\repo" }),
    ];
    for (let i = 0; i < ids.length; i += 1) {
      const logs = join(base, ids[i], ".system_generated", "logs");
      mkdirSync(logs, { recursive: true });
      writeFileSync(join(logs, "transcript.jsonl"), `${lines[i]}\n`);
    }
    const res = listAntigravityBrain({ brainRoot: base, projectRoots: ["D:\\Work\\repo"] });
    assert.equal(res.status, "available");
    assert.deepEqual(res.conversations.map((c) => c.conversationId).sort(), ids.slice(0, 3).sort());
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("C86-W2 auditDigest (Antigravity): parses step records (created_at, USER_INPUT, PLANNER_RESPONSE tool_calls, GENERIC refusals) and ignores prose", async () => {
  const { auditDigest } = await import("../lib/runner-transcript-recovery-cli-support.mjs");
  const records = [
    { step_index: 0, source: "USER_EXPLICIT", type: "USER_INPUT", created_at: "2026-09-01T10:00:00.000Z", content: "go" },
    { step_index: 1, source: "SYSTEM", type: "USER_INPUT", created_at: "2026-09-01T10:00:01.000Z", content: "hook" },
    { step_index: 2, source: "MODEL", type: "PLANNER_RESPONSE", created_at: "2026-09-01T10:00:02.000Z", tool_calls: [{ name: "run_command" }, { name: "read_file" }, { name: "bad tool name" }] },
    { step_index: 3, source: "MODEL", type: "GENERIC", created_at: "2026-09-01T10:00:03.000Z", error: "PreToolUse:Bash hook error: BLOCKED (guard-lifecycle-ready, plugin pipeline-core): GUARD-LIFECYCLE-NOT-READY: refused" },
    { step_index: 4, source: "MODEL", type: "GENERIC", created_at: "2026-09-01T10:00:04.000Z", error: "BLOCKED (git-guard, plugin pipeline-core): missing dispatch trailer\nRule ID: GIT-03-DISPATCH-MISSING" },
    { step_index: 5, source: "MODEL", type: "GENERIC", created_at: "2026-09-01T10:00:05.000Z", error: "BLOCKED (Hardening Layer): Mandatory Session Bootstrap. You must execute 'pipeline-start' before performing any implementation work in this session." },
    { step_index: 6, source: "MODEL", type: "GENERIC", created_at: "2026-09-01T10:00:06.000Z", content: "prose mentioning GIT-03-DISPATCH-MISSING, GG-17, Rule ID: GS-10, and Mandatory Session Bootstrap without header" },
    { step_index: 7, source: "SYSTEM", type: "SYSTEM_MESSAGE", created_at: "2026-09-01T10:00:07.000Z", content: "done" },
    { step_index: 8, source: "MODEL", type: "GENERIC", created_at: "2026-09-01T10:00:08.000Z", error: "BLOCKED (git-guard, plugin pipeline-core): force push forbidden\nRule ID: GG-17" },
    { step_index: 9, source: "MODEL", type: "GENERIC", created_at: "2026-09-01T10:00:09.000Z", error: "BLOCKED (git-guard GIT-01, plugin pipeline-core): unknown commit type.\nCodes: GIT-01-UNKNOWN-TYPE." },
    { step_index: 10, source: "MODEL", type: "GENERIC", created_at: "2026-09-01T10:00:10.000Z", error: "BLOCKED (guard-gate-strength, plugin pipeline-core): protected file\nRule ID: GS-10" },
  ];
  const digest = auditDigest("antigravity", records, { fromLine: 1, maxLines: 50 });
  assert.equal(digest.summary.toolCallCount, 3);
  assert.deepEqual(digest.summary.toolsByName, { run_command: 1, read_file: 1, other: 1 });
  assert.deepEqual(digest.summary.refusalsByCode, {
    "GG-17": 1,
    "GIT-01-UNKNOWN-TYPE": 1,
    "GIT-03-DISPATCH-MISSING": 1,
    "GS-10": 1,
    "GUARD-LIFECYCLE-NOT-READY": 1,
    "MANDATORY-SESSION-BOOTSTRAP": 1,
  });
  assert.deepEqual(digest.records[0], { record: 1, kind: "user_input", role: "user", at: "2026-09-01T10:00:00.000Z" });
  assert.deepEqual(digest.records[1], { record: 2, kind: "user_input", role: "system", at: "2026-09-01T10:00:01.000Z" });
  assert.deepEqual(digest.records[2], { record: 3, kind: "planner_response", role: "assistant", at: "2026-09-01T10:00:02.000Z", tools: ["run_command", "read_file", "other"] });
  assert.deepEqual(digest.records[3], { record: 4, kind: "tool_result", role: "tool", at: "2026-09-01T10:00:03.000Z", refusals: ["GUARD-LIFECYCLE-NOT-READY"] });
  assert.deepEqual(digest.records[4], { record: 5, kind: "tool_result", role: "tool", at: "2026-09-01T10:00:04.000Z", refusals: ["GIT-03-DISPATCH-MISSING"] });
  assert.deepEqual(digest.records[5], { record: 6, kind: "tool_result", role: "tool", at: "2026-09-01T10:00:05.000Z", refusals: ["MANDATORY-SESSION-BOOTSTRAP"] });
  assert.deepEqual(digest.records[6], { record: 7, kind: "tool_result", role: "tool", at: "2026-09-01T10:00:06.000Z" });
  assert.deepEqual(digest.records[7], { record: 8, kind: "system_message", role: null, at: "2026-09-01T10:00:07.000Z" });
});

test("C89-2a: listAntigravityBrain matches Windows URI-encoded drive colons, space encoding, and differing directory casing while keeping POSIX exact", async () => {
  const { listAntigravityBrain } = await import("../lib/agy-native-goldfish.mjs");
  const base = mkdtempSync(join(tmpdir(), "c89-2a-winuri-"));
  try {
    const ids = [
      "11111111-1111-4111-8111-111111111111",
      "22222222-2222-4222-8222-222222222222",
      "33333333-3333-4333-8333-333333333333",
      "44444444-4444-4444-8444-444444444444",
      "55555555-5555-4555-8555-555555555555",
      "66666666-6666-4666-8666-666666666666",
    ];
    const lines = [
      JSON.stringify({ uri: "file:///d%3A/Dev/TabletApp_agy_070_27/src/app.ts" }),
      JSON.stringify({ uri: "file:///D%3a/Dev/TabletApp_agy_070_27/README.md" }),
      JSON.stringify({ cwd: "d:\\dev\\tabletapp_agy_070_27" }),
      JSON.stringify({ cwd: "C:\\Other\\TabletApp_agy_070_27" }),
      JSON.stringify({ uri: "file:///D%3A/Dev/My%20App/index.js" }),
      JSON.stringify({ cwd: "/home/User/Repo" }),
    ];
    for (let i = 0; i < ids.length; i += 1) {
      const logs = join(base, ids[i], ".system_generated", "logs");
      mkdirSync(logs, { recursive: true });
      writeFileSync(join(logs, "transcript.jsonl"), `${lines[i]}\n`);
    }
    const win = listAntigravityBrain({ brainRoot: base, projectRoots: ["D:\\Dev\\TabletApp_agy_070_27"] });
    assert.equal(win.status, "available");
    assert.deepEqual(win.conversations.map((c) => c.conversationId).sort(), ids.slice(0, 3).sort());
    const spaced = listAntigravityBrain({ brainRoot: base, projectRoots: ["D:\\Dev\\My App"] });
    assert.deepEqual(spaced.conversations.map((c) => c.conversationId), [ids[4]]);
    assert.deepEqual(listAntigravityBrain({ brainRoot: base, projectRoots: ["/home/user/repo"] }).conversations, []);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("C89-2b: antigravityListing scans both antigravity-cli/brain and antigravity/brain and binds subagents under their owning brain root", async () => {
  const { antigravityBrainRoots } = await import("../lib/agy-native-goldfish.mjs");
  withExportFixture(({ fixture, project, foreign }) => {
    const home = join(fixture, "dual-agy-home");
    const cliBrain = join(home, ".gemini", "antigravity-cli", "brain");
    const legacyBrain = join(home, ".gemini", "antigravity", "brain");
    const writeConv = (brain, id, rows) => {
      const logs = join(brain, id, ".system_generated", "logs");
      mkdirSync(logs, { recursive: true });
      writeFileSync(join(logs, "transcript.jsonl"), `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`);
    };
    writeConv(cliBrain, AGY_FOREIGN, agyStepRows(foreign, true));
    writeConv(legacyBrain, AGY_MAIN, agyStepRows(project, true));
    writeConv(legacyBrain, AGY_CHILD, agyStepRows(project, false));
    const subagents = join(legacyBrain, AGY_MAIN, ".system_generated", "subagents");
    mkdirSync(subagents, { recursive: true });
    writeFileSync(join(subagents, `${AGY_CHILD}.json`), JSON.stringify({ conversationId: AGY_CHILD, subagentDescriptor: { typeName: "pipeline-core:critic", role: "reviewer" }, state: "DONE", spawnStepIndex: 1 }));
    assert.deepEqual(antigravityBrainRoots(home), [cliBrain, legacyBrain]);
    const env = { HOME: home, USERPROFILE: home };
    const listed = auditRun(["--root", project, "--runner", "antigravity"], env);
    assert.equal(listed.status, "available", JSON.stringify(listed));
    assert.deepEqual(listed.sessions.map((entry) => entry.sessionId).sort(), [AGY_MAIN, AGY_CHILD].sort());
    const child = auditRun(["--root", project, "--runner", "antigravity", "--session", AGY_CHILD], env);
    assert.equal(child.status, "available", JSON.stringify(child));
    assert.deepEqual(child.summary.sessionRole, { child: true, agentType: "critic" });
  });
});

test("C91-7b: a Codex parent session with function_call spawn_agent records and 0 matching child rollout files reports unknownChildren >= 1, incompleteReasons including child-segment-not-found, and completeness partial", () => {
  withExportFixture(({ project, codexHome }) => {
    const parentId = "1a1a1a1a-1111-4222-8333-444444444444";
    codexSegment(codexHome, `rollout-2026-09-01T10-00-00-${parentId}.jsonl`, {
      cwd: project, sessionId: parentId, metaTimestamp: stamp("10:00:00"),
      records: [{ timestamp: stamp("10:00:02"), type: "response_item", payload: { type: "function_call", name: "spawn_agent", call_id: "call-1", arguments: "{}" } },
        { timestamp: stamp("10:00:03"), type: "response_item", payload: { type: "function_call_output", call_id: "call-1", output: "spawn failed" } },
        { timestamp: stamp("10:00:04"), type: "response_item", payload: { type: "function_call", name: "spawn_agent", call_id: "call-2", arguments: "{}" } }],
    });
    const result = recovery.exportRunnerTranscript({ rootDir: project, runner: "codex", excludeSession: "current-session", sessionId: parentId, env: { CODEX_HOME: codexHome } });
    assert.equal(result.status, "available");
    assert.equal(result.unknownChildren, 2);
    assert.ok(result.incompleteReasons.includes("child-segment-not-found"), JSON.stringify(result.incompleteReasons));
    assert.equal(result.completeness, "partial");
  });
});

test("C99-C (Antigravity): counts USER_INPUT / PLANNER_RESPONSE brain steps for turnCount, per-turn toolCallCount, and extractRunnerEffort answers while preserving legacy turn.started/turn.completed", () => {
  withExportFixture(({ fixture, project, foreign }) => {
    const { home, env } = agyBrainFixture(fixture, project, foreign);
    const logs = join(home, ".gemini", "antigravity", "brain", AGY_MAIN, ".system_generated", "logs");
    const brainRows = [
      { step_index: 0, source: "USER_EXPLICIT", type: "USER_INPUT", status: "DONE", created_at: "2026-09-01T10:00:00.000Z", content: "first prompt" },
      { step_index: 1, source: "SYSTEM", type: "USER_INPUT", status: "DONE", created_at: "2026-09-01T10:00:01.000Z", content: "hook injection" },
      { step_index: 2, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: "2026-09-01T10:00:05.000Z", input_tokens: 10, output_tokens: 4, tool_calls: [{ name: "read_file" }, { name: "run_command" }] },
      { step_index: 3, source: "MODEL", type: "GENERIC", status: "DONE", created_at: "2026-09-01T10:00:06.000Z", content: `working in ${project}` },
      { step_index: 4, source: "USER_EXPLICIT", type: "USER_INPUT", status: "DONE", created_at: "2026-09-01T10:01:00.000Z", content: "second prompt" },
      { step_index: 5, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: "2026-09-01T10:01:10.000Z", input_tokens: 12, output_tokens: 5, tool_calls: [{ name: "edit_file" }] },
    ];
    writeFileSync(join(logs, "transcript.jsonl"), `${brainRows.map((row) => JSON.stringify(row)).join("\n")}\n`);

    const audited = auditRun(["--root", project, "--runner", "antigravity", "--session", AGY_MAIN], env);
    assert.equal(audited.status, "available", JSON.stringify(audited));
    assert.equal(audited.summary.turnCount, 2, "explicit USER_INPUT rows define two turns (SYSTEM USER_INPUT does not split)");
    assert.equal(audited.summary.toolCallCount, 3);

    const exported = recovery.exportRunnerTranscript({
      rootDir: project,
      runner: "antigravity",
      excludeSession: AGY_MAIN,
      sessionId: AGY_MAIN,
      homedirFn: () => home,
      antigravityArtifactHost: {
        conversationId: AGY_MAIN,
        artifactDirectoryPath: join(home, ".gemini", "antigravity", "brain", AGY_MAIN),
        transcriptPath: join(logs, "transcript.jsonl"),
        workspacePaths: [project],
      },
    });
    assert.equal(exported.status, "available", JSON.stringify(exported));
    assert.equal(exported.turns.count, 2);
    assert.equal(exported.turns.markers[0].toolCallCount, 2);
    assert.equal(exported.turns.markers[1].toolCallCount, 1);
    assert.equal(exported.effort.answers.length, 2);
    assert.equal(exported.effort.answers[0].intervalMs, 5000);
    assert.equal(exported.effort.answers[1].intervalMs, 10000);

    const plannerOnlyRows = brainRows.filter((row) => row.type !== "USER_INPUT");
    const plannerEffort = recovery.extractRunnerEffort("antigravity", plannerOnlyRows);
    assert.equal(plannerEffort.answers.length, 2, "planner-response fallback counts each PLANNER_RESPONSE when no USER_INPUT exists");

    const legacyRows = [
      { type: "turn.started", timestamp: "2026-09-01T10:00:00.000Z" },
      { type: "PLANNER_RESPONSE", created_at: "2026-09-01T10:00:02.000Z", tool_calls: [{ name: "read_file" }] },
      { type: "turn.completed", timestamp: "2026-09-01T10:00:05.000Z", usage: { input_tokens: 10, output_tokens: 3 } },
    ];
    const legacyEffort = recovery.extractRunnerEffort("antigravity", legacyRows);
    assert.equal(legacyEffort.answers.length, 1);
    assert.equal(legacyEffort.answers[0].startKind, "turn-started");
    assert.equal(legacyEffort.answers[0].intervalMs, 5000);
  });
});

test("C101-D2 (codex): child rollouts with inherited parent session_meta or nested thread_id authenticate and match thread_id, session_id, and agent_path spawn outputs", () => {
  withExportFixture(({ project, foreign, codexHome }) => {
    const parentId = "aaaaaaaa-1111-4111-8111-111111111111";
    const child1Id = "bbbbbbbb-2222-4222-8222-222222222222";
    const child2Id = "cccccccc-3333-4333-8333-333333333333";
    const child3Id = "dddddddd-4444-4444-8444-444444444444";
    const badChildId = "eeeeeeee-5555-4555-8555-555555555555";
    const dir = join(codexHome, "sessions", "2026", "09");
    mkdirSync(dir, { recursive: true });

    const writeRollout = (name, rows) => writeFileSync(join(dir, name), `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`);
    writeRollout(`rollout-2026-09-01T10-00-00-${parentId}.jsonl`, [
      { timestamp: stamp("10:00:00"), type: "session_meta", payload: { id: parentId, cwd: project } },
      { timestamp: stamp("10:00:01"), type: "event_msg", payload: { type: "task_started" } },
      { timestamp: stamp("10:00:02"), type: "response_item", payload: { type: "function_call", name: "spawn_agent", call_id: "c1", arguments: "{}" } },
      { timestamp: stamp("10:00:03"), type: "response_item", payload: { type: "function_call_output", call_id: "c1", output: JSON.stringify({ thread_id: child1Id }) } },
      { timestamp: stamp("10:00:04"), type: "response_item", payload: { type: "function_call", name: "spawn_agent", call_id: "c2", arguments: "{}" } },
      { timestamp: stamp("10:00:05"), type: "response_item", payload: { type: "function_call_output", call_id: "c2", output: JSON.stringify({ session_id: child2Id }) } },
      { timestamp: stamp("10:00:06"), type: "response_item", payload: { type: "function_call", name: "spawn_agent", call_id: "c3", arguments: "{}" } },
      { timestamp: stamp("10:00:07"), type: "response_item", payload: { type: "function_call_output", call_id: "c3", output: JSON.stringify({ agent_id: "/root/slice3", agent_path: "/root/slice3" }) } },
      { timestamp: stamp("10:00:08"), type: "response_item", payload: { type: "function_call", name: "exec_command", call_id: "c4", arguments: "{}" } },
      { timestamp: stamp("10:00:09"), type: "response_item", payload: { type: "function_call_output", call_id: "c4", output: JSON.stringify({ session_id: "unrelated-exec-output" }) } },
      tokenCount(stamp("10:00:20"), 100),
    ]);

    // Child 1: has nested thread_id inside source.subagent AND an inherited parent session_meta with foreign cwd.
    writeRollout(`rollout-2026-09-01T10-00-03-${child1Id}.jsonl`, [
      { timestamp: stamp("10:00:03"), type: "session_meta", payload: { id: child1Id, cwd: project, source: { subagent: { thread_spawn: { parent_thread_id: parentId, depth: 1, agent_role: "goldfish-deep", thread_id: "nested-thread-ignored" } } } } },
      { timestamp: stamp("10:00:00"), type: "session_meta", payload: { id: parentId, cwd: foreign } },
      tokenCount(stamp("10:00:12"), 40),
    ]);

    // Child 2: matched via session_id output and source.subagent directly without thread_spawn wrapper.
    writeRollout(`rollout-2026-09-01T10-00-05-${child2Id}.jsonl`, [
      { timestamp: stamp("10:00:05"), type: "session_meta", payload: { id: child2Id, cwd: project, source: { subagent: { parent_thread_id: parentId, depth: 1, agent_role: "critic" } } } },
      tokenCount(stamp("10:00:14"), 30),
    ]);

    // Child 3: matched via hierarchical agent_path when spawn_agent returned /root/slice3.
    writeRollout(`rollout-2026-09-01T10-00-07-${child3Id}.jsonl`, [
      { timestamp: stamp("10:00:07"), type: "session_meta", payload: { id: child3Id, cwd: project, source: { subagent: { thread_spawn: { parent_thread_id: parentId, depth: 1, agent_role: "goldfish-implementor", agent_path: "/root/slice3" } } } } },
      tokenCount(stamp("10:00:16"), 20),
    ]);

    // Negative control: same sessionId carrying conflicting cwd on a second session_meta is rejected.
    writeRollout(`rollout-2026-09-01T10-00-18-${badChildId}.jsonl`, [
      { timestamp: stamp("10:00:18"), type: "session_meta", payload: { id: badChildId, cwd: project } },
      { timestamp: stamp("10:00:19"), type: "session_meta", payload: { id: badChildId, cwd: foreign } },
    ]);

    const exported = recovery.exportRunnerTranscript({ rootDir: project, runner: "codex", excludeSession: "current-session", sessionId: parentId, env: { CODEX_HOME: codexHome } });
    assert.equal(exported.status, "available", JSON.stringify(exported));
    assert.equal(exported.completeness, "complete", JSON.stringify(exported.incompleteReasons));
    assert.deepEqual(exported.incompleteReasons, []);
    assert.equal(exported.unknownChildren, 0);
    assert.equal(exported.outsideChildren, 0);
    assert.deepEqual(exported.childSessions.map((c) => c.childId).sort(), [child1Id, child2Id, child3Id].sort());
    const child3 = exported.childSessions.find((c) => c.childId === child3Id);
    assert.equal(child3.startTurnIndex, 0);
    assert.equal(child3.endTurnIndex, 0);
    assert.equal(child3.usage.status, "available");

    const badExport = recovery.exportRunnerTranscript({ rootDir: project, runner: "codex", excludeSession: "current-session", sessionId: badChildId, env: { CODEX_HOME: codexHome } });
    assert.equal(badExport.status, "unavailable");
  });
});

test("C102-W1 (Codex P1 #4): a 200 KB single JSONL line is replaced by pipeline_oversized_line_omitted so every page stays <= READ_BOUND and pagination completes", () => {
  withExportFixture(({ project, codexHome }) => {
    const records = [...pagedRecords(1, "z".repeat(200 * 1024)), ...pagedRecords(90, "k".repeat(1000))];
    const file = codexSegment(codexHome, "oversized-200k.jsonl", { cwd: project, sessionId: "oversized-200k", metaTimestamp: stamp("06:00:00"), records });
    const rawLines = readFileSync(file, "utf8").split("\n").filter(Boolean);
    const expectedLine2Raw = Buffer.from(`${rawLines[1]}\n`, "utf8");
    const expectedLine2Sha = createHash("sha256").update(expectedLine2Raw).digest("hex");

    const env = readEnv(codexHome);
    const args = { rootDir: project, runner: "codex", excludeSession: "current-session", sessionId: "oversized-200k", env };
    const win1 = recovery.readRunnerTranscriptWindow({ ...args, windowBytes: 84_640 });
    assert.equal(win1.status, "available");
    const win2 = recovery.readRunnerTranscriptWindow({ ...args, windowBytes: 84_640, cursor: win1.nextCursor });
    assert.equal(win2.status, "available");
    assert.equal(win2.oversizedLinesOmitted, 1);
    const marker = JSON.parse(win2.bytes.toString("utf8").trim());
    assert.equal(marker.type, "pipeline_oversized_line_omitted");
    assert.equal(marker.lineNumber, 2);
    assert.equal(marker.byteLength, expectedLine2Raw.length);
    assert.equal(marker.sha256, expectedLine2Sha);

    const pages = readAllPages(project, codexHome, "oversized-200k");
    assert.ok(pages.length >= 2);
    for (const { size } of pages) assert.ok(size <= READ_BOUND, `every page must stay <= ${READ_BOUND}, got ${size}`);
    assert.equal(pages.at(-1).page.eventsComplete, true);
    const omittedPages = pages.filter(({ page }) => page.oversizedLinesOmitted === 1);
    assert.equal(omittedPages.length, 1);
    const combinedLines = pages.flatMap(({ page }) => page.text.split("\n").filter(Boolean).map((line) => JSON.parse(line)));
    assert.equal(combinedLines.length, rawLines.length);
    assert.equal(combinedLines[1].type, "pipeline_oversized_line_omitted");
    assert.equal(combinedLines[1].sha256, expectedLine2Sha);
    assert.equal(combinedLines.at(-1).payload.message, `89:${"k".repeat(1000)}`);
  });
});

test("C102-W1 (Codex P1 #4): Codex child rollout in a sibling git worktree or subdirectory authenticates and matches without child-segment-not-found", () => {
  const fixture = mkdtempSync(join(tmpdir(), "runner-transcript-wt-"));
  const repo = join(fixture, "repo");
  const wtChild = join(fixture, "wt-child");
  const otherRepo = join(fixture, "other-repo");
  const codexHome = join(fixture, "codex-home");
  try {
    mkdirSync(repo);
    mkdirSync(otherRepo);
    const gitIn = (cwd, args) => {
      const r = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
      assert.equal(r.status, 0, `${cwd} git ${args.join(" ")}: ${r.stderr}`);
    };
    gitIn(repo, ["init", "-q"]);
    writeFileSync(join(repo, "README.md"), "root\n");
    gitIn(repo, ["add", "README.md"]);
    gitIn(repo, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "init"]);
    gitIn(repo, ["worktree", "add", "-q", wtChild, "-b", "wt-child"]);
    const subDir = join(repo, "packages", "sub");
    mkdirSync(subDir, { recursive: true });
    gitIn(otherRepo, ["init", "-q"]);

    const parentId = "11111111-1111-4111-8111-111111111111";
    const childWtId = "22222222-2222-4222-8222-222222222222";
    const childSubId = "33333333-3333-4333-8333-333333333333";
    const childForeignId = "44444444-4444-4444-8444-444444444444";
    const dir = join(codexHome, "sessions", "2026", "09");
    mkdirSync(dir, { recursive: true });
    const writeRollout = (name, rows) => writeFileSync(join(dir, name), `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`);
    writeRollout(`rollout-2026-09-01T10-00-00-${parentId}.jsonl`, [
      { timestamp: stamp("10:00:00"), type: "session_meta", payload: { id: parentId, cwd: repo } },
      { timestamp: stamp("10:00:01"), type: "event_msg", payload: { type: "task_started" } },
      { timestamp: stamp("10:00:02"), type: "response_item", payload: { type: "function_call", name: "spawn_agent", call_id: "c1", arguments: "{}" } },
      { timestamp: stamp("10:00:03"), type: "response_item", payload: { type: "function_call_output", call_id: "c1", output: JSON.stringify({ thread_id: childWtId }) } },
      { timestamp: stamp("10:00:04"), type: "response_item", payload: { type: "function_call", name: "spawn_agent", call_id: "c2", arguments: "{}" } },
      { timestamp: stamp("10:00:05"), type: "response_item", payload: { type: "function_call_output", call_id: "c2", output: JSON.stringify({ thread_id: childSubId }) } },
    ]);
    writeRollout(`rollout-2026-09-01T10-00-03-${childWtId}.jsonl`, [
      { timestamp: stamp("10:00:03"), type: "session_meta", payload: { id: childWtId, cwd: wtChild, source: { subagent: { thread_spawn: { parent_thread_id: parentId, depth: 1, agent_role: "goldfish-deep" } } } } },
    ]);
    writeRollout(`rollout-2026-09-01T10-00-05-${childSubId}.jsonl`, [
      { timestamp: stamp("10:00:05"), type: "session_meta", payload: { id: childSubId, cwd: subDir, source: { subagent: { thread_spawn: { parent_thread_id: parentId, depth: 1, agent_role: "critic" } } } } },
    ]);
    writeRollout(`rollout-2026-09-01T10-00-07-${childForeignId}.jsonl`, [
      { timestamp: stamp("10:00:07"), type: "session_meta", payload: { id: childForeignId, cwd: otherRepo, source: { subagent: { thread_spawn: { parent_thread_id: parentId, depth: 1 } } } } },
    ]);

    const exported = recovery.exportRunnerTranscript({ rootDir: repo, runner: "codex", excludeSession: "current-session", sessionId: parentId, env: { CODEX_HOME: codexHome } });
    assert.equal(exported.status, "available", JSON.stringify(exported));
    assert.equal(exported.unknownChildren, 0);
    assert.equal(exported.outsideChildren, 0);
    assert.deepEqual(exported.incompleteReasons, []);
    assert.deepEqual(exported.childSessions.map((c) => c.childId).sort(), [childSubId, childWtId].sort());

    const foreignExport = recovery.exportRunnerTranscript({ rootDir: repo, runner: "codex", excludeSession: "current-session", sessionId: childForeignId, env: { CODEX_HOME: codexHome } });
    assert.equal(foreignExport.status, "unavailable");
  } finally { rmSync(fixture, { recursive: true, force: true }); }
});

test("C102-W2 (Codex Z.97): audit with --session matching the live session returns an explicit audit-current repair hint when unavailable", () => {
  withExportFixture(({ project, codexHome, claudeHome }) => {
    const liveCodexId = "codex-live-current";
    const codexEnv = { CODEX_HOME: codexHome, CODEX_SESSION_ID: liveCodexId, CODEX_THREAD_ID: liveCodexId };
    codexSegment(codexHome, "rollout-2026-09-01T10-00-00-prior.jsonl", { cwd: project, sessionId: "codex-prior-only", metaTimestamp: stamp("10:00:00"), records: [] });
    const codexResult = auditRun(["--root", project, "--runner", "codex", "--session", liveCodexId], codexEnv);
    assert.equal(codexResult.status, "unavailable");
    assert.equal(codexResult.reason, "requested-session-unavailable");
    assert.equal(typeof codexResult.repair, "string", JSON.stringify(codexResult));
    assert.match(codexResult.repair, /audit-current --root .* --runner codex --metadata-consent approved/u);
    assert.equal(codexResult.repair.includes(project), true);

    const otherCodex = auditRun(["--root", project, "--runner", "codex", "--session", "codex-nobody"], codexEnv);
    assert.equal(otherCodex.status, "unavailable");
    assert.equal(otherCodex.reason, "requested-session-unavailable");
    assert.equal(otherCodex.repair, undefined);

    const liveClaudeId = "claude-live-current";
    const claudeEnv = { CLAUDE_CONFIG_DIR: claudeHome, CLAUDE_CODE_SESSION_ID: liveClaudeId };
    claudeSegment(claudeHome, project, "prior.jsonl", [claudeUser("claude-prior-only", project, stamp("09:00:00"))]);
    const claudeResult = auditRun(["--root", project, "--runner", "claude", "--session", liveClaudeId], claudeEnv);
    assert.equal(claudeResult.status, "unavailable");
    assert.equal(claudeResult.reason, "requested-session-unavailable");
    assert.equal(typeof claudeResult.repair, "string", JSON.stringify(claudeResult));
    assert.match(claudeResult.repair, /audit-current --root .* --runner claude --metadata-consent approved/u);
  });
});

test("C106-S4 CX-14 (codex 0.177.4): depth-1 and depth-2 subagent rollouts with id !== session_id and input_text array spawn outputs recover without child-segment-not-found while non-subagent id/session_id conflicts stay rejected", () => {
  withExportFixture(({ project, codexHome }) => {
    const rootId = "10101010-1111-4111-8111-111111111111";
    const child1Id = "20202020-2222-4222-8222-222222222222";
    const child2Id = "30303030-3333-4333-8333-333333333333";
    const badRootId = "40404040-4444-4444-8444-444444444444";
    const badSubId = "50505050-5555-4555-8555-555555555555";
    const dir = join(codexHome, "sessions", "2026", "09");
    mkdirSync(dir, { recursive: true });
    const writeRollout = (name, rows) => writeFileSync(join(dir, name), `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`);

    writeRollout(`rollout-2026-09-01T10-00-00-${rootId}.jsonl`, [
      { timestamp: stamp("10:00:00"), type: "session_meta", payload: { id: rootId, cwd: project } },
      { timestamp: stamp("10:00:01"), type: "event_msg", payload: { type: "task_started" } },
      { timestamp: stamp("10:00:02"), type: "response_item", payload: { type: "function_call", name: "spawn_agent", call_id: "c1", arguments: "{}" } },
      { timestamp: stamp("10:00:03"), type: "response_item", payload: { type: "function_call_output", call_id: "c1", output: [{ type: "input_text", text: JSON.stringify({ agent_id: child1Id, nickname: "worker-1" }) }] } },
      tokenCount(stamp("10:00:30"), 120),
    ]);

    // Depth-1 subagent: Codex 0.177.4 writes child's own UUID in `id` and root's UUID in `session_id`.
    writeRollout(`rollout-2026-09-01T10-00-03-${child1Id}.jsonl`, [
      {
        timestamp: stamp("10:00:03"),
        type: "session_meta",
        payload: {
          id: child1Id,
          session_id: rootId,
          parent_thread_id: rootId,
          thread_source: "subagent",
          cwd: project,
          source: { subagent: { thread_spawn: { parent_thread_id: rootId, depth: 1, agent_path: "/root/worker1", agent_role: "goldfish-implementor" } } },
        },
      },
      { timestamp: stamp("10:00:04"), type: "event_msg", payload: { type: "task_started" } },
      { timestamp: stamp("10:00:05"), type: "response_item", payload: { type: "function_call", name: "spawn_agent", call_id: "c2", arguments: "{}" } },
      { timestamp: stamp("10:00:06"), type: "response_item", payload: { type: "function_call_output", call_id: "c2", output: JSON.stringify({ agent_id: child2Id }) } },
      tokenCount(stamp("10:00:20"), 60),
    ]);

    // Depth-2 subagent: `id` is child2Id, `session_id` is still rootId, `parent_thread_id` is child1Id.
    writeRollout(`rollout-2026-09-01T10-00-06-${child2Id}.jsonl`, [
      {
        timestamp: stamp("10:00:06"),
        type: "session_meta",
        payload: {
          id: child2Id,
          session_id: rootId,
          parent_thread_id: child1Id,
          thread_source: "subagent",
          cwd: project,
          source: { subagent: { thread_spawn: { parent_thread_id: child1Id, depth: 2, agent_path: "/root/worker1/explorer2", agent_role: "explorer" } } },
        },
      },
      tokenCount(stamp("10:00:15"), 25),
    ]);

    // Negative control 1: non-subagent root session with conflicting `id` vs `session_id` must still be rejected.
    writeRollout(`rollout-2026-09-01T10-00-08-${badRootId}.jsonl`, [
      { timestamp: stamp("10:00:08"), type: "session_meta", payload: { id: badRootId, session_id: "conflicting-root-id", cwd: project } },
      tokenCount(stamp("10:00:09"), 10),
    ]);

    // Negative control 2: subagent rollout with genuine `id` vs `thread_id` conflict must still be rejected.
    writeRollout(`rollout-2026-09-01T10-00-10-${badSubId}.jsonl`, [
      {
        timestamp: stamp("10:00:10"),
        type: "session_meta",
        payload: {
          id: badSubId,
          session_id: rootId,
          thread_id: "conflicting-thread-id",
          parent_thread_id: rootId,
          thread_source: "subagent",
          cwd: project,
          source: { subagent: { thread_spawn: { parent_thread_id: rootId, depth: 1, agent_path: "/root/bad", agent_role: "worker" } } },
        },
      },
    ]);

    const env = { CODEX_HOME: codexHome };
    const rootExport = recovery.exportRunnerTranscript({ rootDir: project, runner: "codex", excludeSession: "current-session", sessionId: rootId, env });
    assert.equal(rootExport.status, "available", JSON.stringify(rootExport));
    assert.equal(rootExport.unknownChildren, 0, JSON.stringify(rootExport));
    assert.equal(rootExport.incompleteReasons.includes("child-segment-not-found"), false, JSON.stringify(rootExport.incompleteReasons));
    assert.equal(rootExport.completeness, "complete", JSON.stringify(rootExport.incompleteReasons));
    assert.deepEqual(rootExport.childSessions.map((c) => c.childId), [child1Id]);
    assert.equal(rootExport.childSessions[0].spawnDepth, 1);
    assert.equal(rootExport.childSessions[0].agentType, "goldfish-implementor");
    assert.equal(rootExport.childSessions[0].startTurnIndex, 0);
    assert.equal(rootExport.childSessions[0].endTurnIndex, 0);
    assert.equal(rootExport.childSessions[0].usage.status, "available");

    const child1Export = recovery.exportRunnerTranscript({ rootDir: project, runner: "codex", excludeSession: "current-session", sessionId: child1Id, env });
    assert.equal(child1Export.status, "available", JSON.stringify(child1Export));
    assert.equal(child1Export.unknownChildren, 0, JSON.stringify(child1Export));
    assert.equal(child1Export.incompleteReasons.includes("child-segment-not-found"), false, JSON.stringify(child1Export.incompleteReasons));
    assert.equal(child1Export.completeness, "complete", JSON.stringify(child1Export.incompleteReasons));
    assert.deepEqual(child1Export.childSessions.map((c) => c.childId), [child2Id]);
    assert.equal(child1Export.childSessions[0].spawnDepth, 2);
    assert.equal(child1Export.childSessions[0].agentType, "explorer");
    assert.equal(child1Export.childSessions[0].usage.status, "available");

    const listed = recovery.listRunnerTranscripts({ rootDir: project, runner: "codex", excludeSession: "current-session", env });
    assert.equal(listed.status, "available");
    assert.deepEqual(listed.sessions.map((s) => s.sessionId).sort(), [rootId, child1Id, child2Id].sort());

    const badRootExport = recovery.exportRunnerTranscript({ rootDir: project, runner: "codex", excludeSession: "current-session", sessionId: badRootId, env });
    assert.equal(badRootExport.status, "unavailable");
    const badSubExport = recovery.exportRunnerTranscript({ rootDir: project, runner: "codex", excludeSession: "current-session", sessionId: badSubId, env });
    assert.equal(badSubExport.status, "unavailable");
  });
});

test("C107-W2-TRANSCRIPT-PERF: runSummaryOfAudit uses batch candidate cache for O(1) directory scans while preserving live segment authentication", () => {
  withExportFixture(({ fixture, project, foreign }) => {
    const home = join(fixture, "home");
    const codexSessions = join(home, ".codex", "sessions", "2026", "09");
    mkdirSync(codexSessions, { recursive: true });
    const sessionIds = Array.from({ length: 6 }, (_, i) => `11111111-1111-4111-8111-11111111110${i}`);
    for (const [i, id] of sessionIds.entries()) {
      const target = join(codexSessions, `rollout-2026-09-01T10-0${i}-00-${id}.jsonl`);
      writeFileSync(target, `${[
        JSON.stringify({ timestamp: stamp(`10:0${i}:00`), type: "session_meta", payload: { id, cwd: project } }),
        JSON.stringify({ timestamp: stamp(`10:0${i}:01`), type: "event_msg", payload: { type: "task_started" } }),
        JSON.stringify(tokenCount(stamp(`10:0${i}:05`), 10 + i)),
      ].join("\n")}\n`);
    }
    writeFileSync(join(codexSessions, "rollout-2026-09-01T09-00-00-99999999-9999-4999-8999-999999999999.jsonl"),
      `${JSON.stringify({ timestamp: stamp("09:00:00"), type: "session_meta", payload: { id: "99999999-9999-4999-8999-999999999999", cwd: foreign } })}\n`);

    let homeCalls = 0;
    const seenCaches = [];
    const auditSpy = (opts) => {
      seenCaches.push(opts.auditBatchCache);
      return recovery.auditRunnerTranscripts(opts);
    };
    const codexRes = runSummaryOfAudit(auditSpy, { rootDir: project, runner: "codex", env: {}, homedirFn: () => { homeCalls += 1; return home; } }, 100);
    assert.equal(codexRes.status, "available", JSON.stringify(codexRes));
    assert.equal(codexRes.run.sessionsRead, 6);
    assert.equal(seenCaches.length, 7);
    assert.ok(seenCaches.every((entry) => entry instanceof Map && entry === seenCaches[0]), "every call in batch shares one auditBatchCache Map");
    assert.ok(homeCalls <= 2, `Codex batch directory resolution should be O(1) (<=2 calls), got ${homeCalls}`);

    // Claude multi-session batch also resolves session directory once (O(1)).
    const claudeIds = Array.from({ length: 6 }, (_, i) => `claude-batch-${i}`);
    for (const [i, id] of claudeIds.entries()) {
      claudeSegment(join(home, ".claude"), project, `${id}.jsonl`, [
        claudeUser(id, project, stamp(`11:0${i}:00`)),
        { type: "assistant", sessionId: id, cwd: project, timestamp: stamp(`11:0${i}:05`), message: { id: `m-${i}`, role: "assistant", model: "claude-sonnet-5-5", usage: { input_tokens: 5, output_tokens: 2 }, content: [] } },
      ]);
    }
    let claudeHomeCalls = 0;
    const claudeRes = runSummaryOfAudit(recovery.auditRunnerTranscripts, { rootDir: project, runner: "claude", env: {}, homedirFn: () => { claudeHomeCalls += 1; return home; } }, 100);
    assert.equal(claudeRes.status, "available", JSON.stringify(claudeRes));
    assert.equal(claudeRes.run.sessionsRead, 6);
    assert.equal(claudeHomeCalls, 1, `Claude batch directory scan should run once, got ${claudeHomeCalls}`);

    // Security invariant: tampering a segment to a symlink after batch list still fails closed during snapshotExportSegments.
    const victimId = sessionIds[0];
    const victimPath = join(codexSessions, `rollout-2026-09-01T10-00-00-${victimId}.jsonl`);
    const forgedOutside = join(fixture, "outside-forged.jsonl");
    writeFileSync(forgedOutside, readFileSync(victimPath));
    const tamperedAudit = (opts) => {
      if (opts.sessionId === victimId) {
        rmSync(victimPath);
        symlinkSync(forgedOutside, victimPath);
      }
      return recovery.auditRunnerTranscripts(opts);
    };
    const tampered = runSummaryOfAudit(tamperedAudit, { rootDir: project, runner: "codex", env: { CODEX_HOME: join(home, ".codex") } }, 100);
    assert.equal(tampered.status, "available");
    assert.equal(tampered.run.sessionsRead, 5, "symlinked segment must still be rejected by live lstatSync/authenticate");
    assert.ok(tampered.run.incompleteReasons.includes("session-unavailable:requested-session-unavailable"));

    // Standalone exportRunnerTranscript must ignore any passed auditBatchCache and perform live refreshedPaths.
    const standalone = recovery.exportRunnerTranscript({
      rootDir: project, runner: "codex", excludeSession: "current-session", sessionId: sessionIds[1],
      env: { CODEX_HOME: join(home, ".codex") }, auditBatchCache: new Map([["codexPrior", { candidates: [], boundReached: false }]]),
    });
    assert.equal(standalone.status, "available", "standalone exportRunnerTranscript must not use auditBatchCache");
  });
});

test("C107-W2-TRANSCRIPT-PERF: codexChildSessions reuses single-segment summary, pre-scans spanOf payloads, and auditRunnerTranscripts parses snapshots once", () => {
  withExportFixture(({ project, codexHome }) => {
    const parentId = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa";
    const child1Id = "bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb";
    const child2Id = "cccccccc-3333-4333-8333-cccccccccccc";
    const child3Id = "dddddddd-4444-4444-8444-dddddddddddd";
    const dir = join(codexHome, "sessions", "2026", "09");
    mkdirSync(dir, { recursive: true });
    const writeRollout = (name, rows) => writeFileSync(join(dir, name), `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`);

    writeRollout(`rollout-2026-09-01T10-00-00-${parentId}.jsonl`, [
      { timestamp: stamp("10:00:00"), type: "session_meta", payload: { id: parentId, cwd: project } },
      { timestamp: stamp("10:00:01"), type: "event_msg", payload: { type: "task_started" } },
      { timestamp: stamp("10:00:02"), type: "response_item", payload: { type: "function_call", name: "spawn_agent", call_id: "c1", arguments: "{}" } },
      { timestamp: stamp("10:00:03"), type: "response_item", payload: { type: "function_call_output", call_id: "c1", output: JSON.stringify({ thread_id: child1Id, agent_path: "/root/w1" }) } },
      { timestamp: stamp("10:00:04"), type: "response_item", payload: { type: "function_call", name: "spawn_agent", call_id: "c2", arguments: "{}" } },
      { timestamp: stamp("10:00:05"), type: "response_item", payload: { type: "function_call_output", call_id: "c2", output: JSON.stringify({ thread_id: child2Id }) } },
      { timestamp: stamp("10:00:06"), type: "response_item", payload: { type: "function_call", name: "spawn_agent", call_id: "c3", arguments: "{}" } },
      { timestamp: stamp("10:00:07"), type: "response_item", payload: { type: "function_call_output", call_id: "c3", output: JSON.stringify({ thread_id: child3Id }) } },
      { timestamp: stamp("10:01:00"), type: "event_msg", payload: { type: "task_started" } },
      { timestamp: stamp("10:01:05"), type: "response_item", payload: { type: "custom_tool_call", call_id: "ct1", input: "wait /root/w1" } },
      { timestamp: stamp("10:01:06"), type: "response_item", payload: { type: "function_call_output", call_id: "c3-wait", output: JSON.stringify({ status: "done", id: child3Id }) } },
      tokenCount(stamp("10:01:10"), 150),
    ]);

    writeRollout(`rollout-2026-09-01T10-00-03-${child1Id}.jsonl`, [
      { timestamp: stamp("10:00:03"), type: "session_meta", payload: { id: child1Id, cwd: project, source: { subagent: { thread_spawn: { parent_thread_id: parentId, depth: 1, agent_role: "goldfish-deep", agent_path: "/root/w1" } } } } },
      tokenCount(stamp("10:00:20"), 40),
    ]);
    writeRollout(`rollout-2026-09-01T10-00-05-${child2Id}.jsonl`, [
      { timestamp: stamp("10:00:05"), type: "session_meta", payload: { id: child2Id, cwd: project, source: { subagent: { thread_spawn: { parent_thread_id: parentId, depth: 1, agent_role: "explorer" } } } } },
      tokenCount(stamp("10:00:25"), 20),
    ]);
    // Multi-segment child3: 2 segments sorted by first timestamp
    writeRollout(`rollout-2026-09-01T10-00-07-${child3Id}.jsonl`, [
      { timestamp: stamp("10:00:07"), type: "session_meta", payload: { id: child3Id, cwd: project, source: { subagent: { thread_spawn: { parent_thread_id: parentId, depth: 1, agent_role: "critic" } } } } },
    ]);
    writeRollout(`rollout-2026-09-01T10-00-30-${child3Id}.jsonl`, [
      { timestamp: stamp("10:00:30"), type: "session_meta", payload: { id: child3Id, cwd: project, source: { subagent: { thread_spawn: { parent_thread_id: parentId, depth: 1, agent_role: "critic" } } } } },
      tokenCount(stamp("10:00:35"), 55),
    ]);

    const env = { CODEX_HOME: codexHome };
    const exported = recovery.exportRunnerTranscript({ rootDir: project, runner: "codex", excludeSession: "current-session", sessionId: parentId, env });
    assert.equal(exported.status, "available", JSON.stringify(exported));
    const c1 = exported.childSessions.find((c) => c.childId === child1Id);
    const c2 = exported.childSessions.find((c) => c.childId === child2Id);
    const c3 = exported.childSessions.find((c) => c.childId === child3Id);
    assert.deepEqual([c1.startTurnIndex, c1.endTurnIndex], [0, 1]);
    assert.deepEqual([c2.startTurnIndex, c2.endTurnIndex], [0, 0]);
    assert.deepEqual([c3.startTurnIndex, c3.endTurnIndex], [0, 1]);
    assert.equal(c3.transcript.recordCount, 3);
    assert.equal(c1.usage.counters.input_tokens, 40);
    assert.equal(c3.usage.counters.input_tokens, 55);

    const audited = auditRun(["--root", project, "--runner", "codex", "--session", parentId], env);
    assert.equal(audited.status, "available", JSON.stringify(audited));
    assert.equal(audited.summary.turnCount, 2);
    assert.equal(audited.summary.childSessions.length, 3);
    assert.deepEqual(audited.summary.sessionRole, { child: false, agentType: null });
    assert.equal(audited.summary.counting.countingRule, "c75-ag-v1");
  });
});

