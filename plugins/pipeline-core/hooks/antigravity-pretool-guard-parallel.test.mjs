#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
// C73 G12b (AC-264 closest): several Antigravity PreToolUse hook processes started at once on one workspace
// give the same verdicts as the same calls in series, and leave no torn state file behind.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const hookDir = dirname(fileURLToPath(import.meta.url));
const adapter = join(hookDir, "antigravity-pretool-guard.mjs");
const PARALLEL = 8;

function workspace() {
  const root = mkdtempSync(join(tmpdir(), "agy-parallel-"));
  const put = (path, value) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), typeof value === "string" ? value : JSON.stringify(value)); };
  put(".agent-pipeline/onboarding-consent.json", { schema: "pipeline.onboarding-consent-marker.v1", status: "consent-given-onboarding-incomplete", consentGivenAt: "2026-10-02T00:00:00.000Z" });
  put(".claude/pipeline.json", { project: "test", verify: "node verify.mjs" });
  put(".claude/guard-config.json", { protectedTestPaths: [{ id: "TP-PAR", pattern: "protected-[0-9]+\\.test\\.mjs$", reason: "fixture examiner" }] });
  put("input.txt", "input\n");
  for (const args of [["init", "-q"], ["config", "user.name", "Fixture"], ["config", "user.email", "fixture@example.invalid"], ["add", "."], ["commit", "-q", "-m", "fixture"]]) execFileSync("git", args, { cwd: root, encoding: "utf8" });
  return root;
}

function call(root, path) {
  const input = JSON.stringify({ workspacePaths: [root], conversationId: "par-conv", toolCall: { name: "write_file", args: { Path: path, Content: "x" } } });
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [adapter], { cwd: root, env: { ...process.env, CLAUDE_PROJECT_DIR: root }, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "", stderr = "";
    child.stdout.on("data", (d) => { stdout += d; });
    child.stderr.on("data", (d) => { stderr += d; });
    child.on("close", (status) => resolve({ status, stdout, stderr }));
    child.stdin.end(input);
  });
}

// The verdict with everything that legitimately differs per call (plan digests, request ids) masked.
function verdict(result) {
  const text = result.status === 2 ? result.stderr : result.stdout;
  const decision = result.status === 2 ? "deny" : JSON.parse(result.stdout.trim()).decision;
  return { decision, status: result.status, code: /TP-PAR|GUARD-[A-Z0-9-]+/u.exec(text)?.[0] ?? null };
}

function* files(dir) {
  for (const name of readdirSync(dir, { withFileTypes: true })) {
    if (name.name === "objects" || name.name === "node_modules") continue;
    const full = join(dir, name.name);
    if (name.isDirectory()) yield* files(full);
    else if (name.isFile() && name.name.endsWith(".json")) yield full;
  }
}

function assertNoTornState(root) {
  for (const dir of [join(root, ".agent-pipeline"), join(root, ".git", "agent-pipeline")]) {
    try { statSync(dir); } catch { continue; }
    for (const file of files(dir)) JSON.parse(readFileSync(file, "utf8"));
  }
}

function callEnvelope(root, envelope) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [adapter], { cwd: root, env: { ...process.env, CLAUDE_PROJECT_DIR: root }, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "", stderr = "";
    child.stdout.on("data", (d) => { stdout += d; });
    child.stderr.on("data", (d) => { stderr += d; });
    child.on("close", (status) => resolve({ status, stdout, stderr }));
    child.stdin.end(JSON.stringify(envelope));
  });
}

// The case of the Antigravity report (section 5.2 item 3): ONE governed Goldfish child issues its first write_file calls together. Every call of an unrecorded child reaches
// recordNativeChildWorktree (evidence only, never a refusal): exactly one process may record, the others must neither fail nor record twice, and no verdict changes.
test("one governed Goldfish child issues its first write_file calls at once: one worktree record, no recording failure, the serial verdicts", async () => {
  const root = workspace();
  const base = mkdtempSync(join(tmpdir(), "agy-parallel-wt-"));
  const brain = mkdtempSync(join(tmpdir(), "agy-parallel-brain-"));
  const worktree = join(base, "child-worktree");
  try {
    execFileSync("git", ["worktree", "add", "-q", "-b", "par-child-branch", worktree], { cwd: root });
    const parent = "par-parent", child = "par-child";
    mkdirSync(join(brain, parent, ".system_generated", "subagents"), { recursive: true });
    writeFileSync(join(brain, parent, ".system_generated", "subagents", `${child}.json`), JSON.stringify({ conversationId: child, subagentDescriptor: { typeName: "goldfish-deep", role: "Goldfish" }, state: "SUBAGENT_STATE_ALIVE", spawnStepIndex: 4 }));
    const commonDir = join(root, ".git");
    const journal = join(commonDir, "agent-pipeline", "run", "agy-authority-contexts");
    mkdirSync(journal, { mode: 0o700, recursive: true });
    writeFileSync(join(journal, `op.${"a".repeat(32)}.1.1.json`), `${JSON.stringify({ operationId: "a".repeat(32), phase: "armed", revision: 1, bindingSha256: "a".repeat(64), basis: { purpose: "family-dispatch", association: { state: "bound", target: { sessionId: parent, descriptorSha256: "d".repeat(64), ownerNonceSha256: "e".repeat(64) } }, itemDelivery: { sliceId: "slice-1" } } })}\n`, { mode: 0o600 });
    const envelope = (i) => ({ workspacePaths: [worktree, root], conversationId: child, artifactDirectoryPath: join(brain, child), toolCall: { name: "write_file", args: { Path: join(worktree, `src/c-${i}.mjs`), Content: "x" } } });
    const unrelated = verdict(await callEnvelope(root, { ...envelope(0), conversationId: "par-unrelated", artifactDirectoryPath: join(brain, "par-unrelated") }));
    const results = await Promise.all(Array.from({ length: PARALLEL }, (_, i) => callEnvelope(root, envelope(i))));
    assert.deepEqual(results.map(verdict), results.map(() => unrelated), "every call has the verdict of an unrelated call");
    const recorded = results.filter((r) => /code=agy-child-worktree status="recorded"/u.test(r.stderr)).length;
    const failed = results.filter((r) => /code=agy-child-worktree-failed/u.test(r.stderr)).length;
    assert.equal(failed, 0, `no call fails to record: ${results.map((r) => r.stderr).join("\n---\n")}`);
    assert.equal(recorded, 1, "exactly one call records the worktree");
    JSON.parse(readFileSync(join(commonDir, "agent-pipeline", "run", "agy-child-worktrees", `${child}.json`), "utf8"));
    assertNoTornState(root);
  } finally { for (const path of [root, base, brain]) rmSync(path, { recursive: true, force: true }); }
});

test("parallel allowed writes give the serial verdicts", async () => {
  const root = workspace();
  try {
    const paths = Array.from({ length: PARALLEL }, (_, i) => `src/a-${i}.mjs`);
    const serial = [];
    for (const path of paths) serial.push(verdict(await call(root, path)));
    const parallel = (await Promise.all(paths.map((path) => call(root, path)))).map(verdict);
    assert.deepEqual(parallel, serial);
    assertNoTornState(root);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("parallel denied writes give the serial verdicts and leave readable state", async () => {
  const root = workspace();
  try {
    const paths = Array.from({ length: PARALLEL }, (_, i) => `protected-${i % 3}.test.mjs`);
    const serial = [];
    for (const path of paths) serial.push(verdict(await call(root, path)));
    const parallel = (await Promise.all(paths.map((path) => call(root, path)))).map(verdict);
    assert.deepEqual(parallel, serial);
    assert.ok(parallel.every((v) => v.decision === "deny"), JSON.stringify(parallel));
    assertNoTornState(root);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("the same denied write started at once N times is denied N times", async () => {
  const root = workspace();
  try {
    const results = (await Promise.all(Array.from({ length: PARALLEL }, () => call(root, "protected-1.test.mjs")))).map(verdict);
    assert.ok(results.every((v) => v.decision === "deny" && v.code === results[0].code), JSON.stringify(results));
    assertNoTornState(root);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
