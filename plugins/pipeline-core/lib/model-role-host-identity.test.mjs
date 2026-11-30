// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { openSync } from "node:fs";
import { resolveModelRoleHostSessionIdentity } from "./model-role-host-identity.mjs";
import { registerTestCaseCompletion } from "./test-case-completion.mjs";
import { devNull } from "node:os";

const cases = [];
function test(name, run) { cases.push({ id: `MRI${String(cases.length + 1).padStart(2, "0")}`, name, run }); }

test("Codex consumes matching runtime session markers, not an invented ID; differing markers conflict unless the process runs in a child role", () => {
  assert.equal(resolveModelRoleHostSessionIdentity({ runner: "codex", env: {
    CODEX_SESSION_ID: "thread-1", CODEX_THREAD_ID: "thread-1" } }).sessionId, "thread-1");
  assert.equal(resolveModelRoleHostSessionIdentity({ runner: "codex", env: {} }).ok, false);
  assert.equal(resolveModelRoleHostSessionIdentity({ runner: "codex", env: {
    CODEX_SESSION_ID: "thread-1", CODEX_THREAD_ID: "thread-2" } }).code,
  "MODEL-ROLE-SESSION-IDENTITY-CONFLICT");
});

test("Claude binds its runtime session environment and rejects absent or malformed IDs", () => {
  assert.equal(resolveModelRoleHostSessionIdentity({ runner: "claude", env: {
    CLAUDE_CODE_SESSION_ID: "claude-1" } }).sessionId, "claude-1");
  assert.equal(resolveModelRoleHostSessionIdentity({ runner: "claude", env: {} }).ok, false);
  assert.equal(resolveModelRoleHostSessionIdentity({ runner: "claude", env: {
    CLAUDE_CODE_SESSION_ID: "../other" } }).ok, false);
});

test("Antigravity requires the host hook or execution stream conversation key", () => {
  assert.equal(resolveModelRoleHostSessionIdentity({ runner: "antigravity",
    hostHookSessionId: "conversation-1", env: {} }).sessionId, "conversation-1");
  assert.equal(resolveModelRoleHostSessionIdentity({ runner: "antigravity", env: {} }).ok, false);
  assert.equal(resolveModelRoleHostSessionIdentity({ runner: "unknown", env: {} }).ok, false);
});

// C72B-X1-A: a Codex native child carries CODEX_SESSION_ID = the coordinator's ROOT session and CODEX_THREAD_ID = its own thread.
test("a Codex child role with differing session and thread ids binds its own thread and records the session as its parent", () => {
  for (const role of ["goldfish", "critic"]) {
    const bound = resolveModelRoleHostSessionIdentity({ runner: "codex", role, env: {
      CODEX_SESSION_ID: "root-session-1", CODEX_THREAD_ID: "child-thread-2" } });
    assert.equal(bound.ok, true, role);
    assert.equal(bound.code, "MODEL-ROLE-SESSION-IDENTITY-OBSERVED", role);
    assert.equal(bound.sessionId, "child-thread-2", `${role}: the child key is its own thread`);
    assert.equal(bound.parentSessionId, "root-session-1", `${role}: the root session is its parent`);
  }
  const same = resolveModelRoleHostSessionIdentity({ runner: "codex", role: "goldfish", env: {
    CODEX_SESSION_ID: "thread-1", CODEX_THREAD_ID: "thread-1" } });
  assert.equal(same.sessionId, "thread-1");
  assert.equal(same.parentSessionId ?? null, null, "equal ids name no separate parent");
});

test("the coordinator, an absent role and any non-child role keep the conflict for differing Codex ids", () => {
  for (const role of ["elephant", undefined, null, "", "Goldfish", "unknown"]) {
    const refused = resolveModelRoleHostSessionIdentity({ runner: "codex", role, env: {
      CODEX_SESSION_ID: "root-session-1", CODEX_THREAD_ID: "child-thread-2" } });
    assert.equal(refused.ok, false, String(role));
    assert.equal(refused.code, "MODEL-ROLE-SESSION-IDENTITY-CONFLICT", String(role));
    assert.equal(refused.sessionId, null, String(role));
  }
});

test("a child role never accepts a malformed id, and the role changes nothing for Claude or Antigravity", () => {
  for (const env of [{ CODEX_SESSION_ID: "root-session-1", CODEX_THREAD_ID: "../thread" },
    { CODEX_SESSION_ID: "bad id/with slash", CODEX_THREAD_ID: "child-thread-2" },
    { CODEX_SESSION_ID: "root-session-1", CODEX_THREAD_ID: "" }]) {
    const refused = resolveModelRoleHostSessionIdentity({ runner: "codex", role: "goldfish", env });
    assert.equal(refused.code, "MODEL-ROLE-SESSION-IDENTITY-CONFLICT", JSON.stringify(env));
  }
  assert.equal(resolveModelRoleHostSessionIdentity({ runner: "claude", role: "goldfish", env: {} }).ok, false);
  assert.equal(resolveModelRoleHostSessionIdentity({ runner: "claude", role: "goldfish", env: {
    CLAUDE_CODE_SESSION_ID: "claude-1", CODEX_THREAD_ID: "x" } }).sessionId, "claude-1");
  assert.equal(resolveModelRoleHostSessionIdentity({ runner: "antigravity", role: "goldfish", env: {} }).ok, false);
  assert.equal(resolveModelRoleHostSessionIdentity({ runner: "antigravity", role: "goldfish",
    hostHookSessionId: "conversation-1", env: {} }).sessionId, "conversation-1");
});

assert.equal(cases.length, 6);
const completionFd = process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD === undefined
  ? openSync(devNull, "w")
  : Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD);
registerTestCaseCompletion({ cases: cases, fd: completionFd,
  maxBytes: Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_MAX_BYTES ?? "65536") });
