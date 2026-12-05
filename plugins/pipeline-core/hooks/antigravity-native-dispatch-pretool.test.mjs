#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, openSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { prepareAntigravityNativeDispatch } from "../lib/antigravity-native-dispatch-coordinator.mjs";
import { ROLE_DISPATCH_REQUEST_SCHEMA } from "../lib/role-dispatch-preflight.mjs";
import { registerTestCaseCompletion } from "../lib/test-case-completion.mjs";
import { planGovernanceScopeDecision, applyGovernanceScopeDecision, observeGovernanceScope } from "../lib/governance-scope.mjs";
import { devNull } from "node:os";

const hook = join(dirname(fileURLToPath(import.meta.url)), "antigravity-pretool-guard.mjs");
const prepareScript = join(dirname(fileURLToPath(import.meta.url)), "..", "scripts", "antigravity-native-dispatch-prepare.mjs");
const hash = (value) => createHash("sha256").update(value).digest("hex");
const git = (root, ...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();

function fixture() {
  const parent = process.env.PIPELINE_TEST_TMPDIR ?? join(process.cwd(), "scratch");
  mkdirSync(parent, { recursive: true });
  const root = mkdtempSync(join(parent, "agy native hook über-"));
  writeFileSync(join(root, "input.txt"), "input\n");
  git(root, "init", "-q");
  git(root, "config", "user.name", "Fixture");
  git(root, "config", "user.email", "fixture@example.invalid");
  git(root, "add", "input.txt");
  git(root, "commit", "-q", "-m", "fixture");
  const enrollment = planGovernanceScopeDecision({ rootDir: root, decision: "enroll", by: "Antigravity native fixture" });
  assert.equal(applyGovernanceScopeDecision(enrollment, { activate: true, planSha256: enrollment.planSha256 }).state, "active");
  assert.equal(observeGovernanceScope({ rootDir: root }).requiresEnforcement, true);
  const nativeSubagents = [{ TypeName: "consult-advisor", Role: "Advisor", Prompt: "input.txt\nnative tier: pro\nruleset-sha: local", Model: "pro" }];
  const packets = [{
    schema: ROLE_DISPATCH_REQUEST_SCHEMA,
    dispatchId: "agy-native-hook-0",
    transport: "antigravity",
    role: "pipeline-core:consult-advisor",
    prompt: nativeSubagents[0].Prompt,
    candidate: { commit: git(root, "rev-parse", "HEAD"), tree: git(root, "rev-parse", "HEAD^{tree}") },
    requiredPaths: ["input.txt"],
    requiredPathSha256: { "input.txt": hash("input\n") },
    resultDestination: { kind: "return" },
  }];
  return { root, nativeSubagents, packets };
}

function invoke(root, nativeSubagents, callShape = "batch") {
  const args = callShape === "flat" ? nativeSubagents[0] : { Subagents: nativeSubagents };
  return spawnSync(process.execPath, [hook], {
    cwd: root,
    env: { ...process.env, CLAUDE_PROJECT_DIR: root },
    encoding: "utf8",
    shell: false,
    input: JSON.stringify({ workspacePaths: [root], toolCall: { name: "invoke_subagent", args } }),
    timeout: 8_000,
  });
}

function foreignEntry() {
  return { TypeName: "customer-researcher", Role: "Customer Researcher", Prompt: "Read input.txt and return a short summary. Do not edit or create files." };
}

function packetFor(value, entry, dispatchId) {
  return {
    schema: ROLE_DISPATCH_REQUEST_SCHEMA,
    dispatchId,
    transport: "antigravity",
    role: entry.TypeName,
    prompt: entry.Prompt,
    candidate: structuredClone(value.packets[0].candidate),
    requiredPaths: ["input.txt"],
    requiredPathSha256: { "input.txt": hash("input\n") },
    resultDestination: { kind: "return" },
  };
}

function assertAgyDenied(result, detail) {
  assert.equal(result.status, 0, detail ?? result.stderr);
  assert.equal(JSON.parse(result.stdout.trim()).decision, "deny", detail ?? result.stdout);
}

const cases = [
  ["an unrelated write-capable host-defined array requires a Pipeline carrier", ({ root }) => {
    const result = invoke(root, [foreignEntry()]);
    assertAgyDenied(result, result.stderr);
    assert.match(result.stderr, /DISPATCH-WRITE-CARRIER-REQUIRED/u);
    assert.doesNotMatch(result.stderr, /AGY-NATIVE-ARTIFACT-MISSING/u);
  }],
  ["missing preparation is denied by the immediate native hook", ({ root, nativeSubagents }) => {
    const result = invoke(root, nativeSubagents);
    assertAgyDenied(result);
    assert.match(result.stderr, /AGY-NATIVE-ARTIFACT-MISSING/u);
    assert.match(result.stderr, /Structured executable \(tool\/API, not a shell command\): /u);
    assert.match(result.stderr, /Structured argv \(tool\/API, not a shell command\): /u);
    assert.match(result.stderr, /Step: prepare native Antigravity dispatch\nPOSIX:\n/u);
    assert.match(result.stderr, /\nPowerShell:\n/u);
    assert.match(result.stderr, /agy native hook über-/u);
    assert.match(result.stderr, /<native-dispatch-request\.json>/u);
    assert.match(result.stderr, /closed request containing packets and this call's own TypeName, Role and Prompt/u);
  }],
  ["one complete prepared batch is allowed once", (value) => {
    const requestPath = join(value.root, "agy-native-dispatch-request.json");
    writeFileSync(requestPath, `${JSON.stringify({ packets: value.packets, Subagents: value.nativeSubagents })}\n`);
    const prepared = spawnSync(process.execPath, [prepareScript, "prepare", "--root", value.root, "--request", "agy-native-dispatch-request.json"], {
      cwd: value.root, encoding: "utf8", shell: false,
    });
    assert.equal(prepared.status, 0, prepared.stderr);
    const output = JSON.parse(prepared.stdout);
    assert.equal(output.status, "prepared");
    assert.deepEqual(output.invocation.Subagents, value.nativeSubagents);
    const allowed = invoke(value.root, output.invocation.Subagents);
    assert.equal(allowed.status, 0);
    assert.equal(JSON.parse(allowed.stdout.trim()).decision, "allow");
    const replay = invoke(value.root, value.nativeSubagents);
    assertAgyDenied(replay);
    assert.match(replay.stderr, /AGY-NATIVE-ARTIFACT-MISSING/u);
  }],
  ["the actual flat tool form is prepared and admitted with the same one-use binding", (value) => {
    const nativeSubagents = [structuredClone(value.nativeSubagents[0])];
    const packets = [structuredClone(value.packets[0])];
    const requestPath = join(value.root, "agy-flat-dispatch-request.json");
    writeFileSync(requestPath, `${JSON.stringify({ packets, ...nativeSubagents[0] })}\n`);
    const prepared = spawnSync(process.execPath, [prepareScript, "prepare", "--root", value.root, "--request", "agy-flat-dispatch-request.json"], {
      cwd: value.root, encoding: "utf8", shell: false,
    });
    assert.equal(prepared.status, 0, prepared.stderr);
    const output = JSON.parse(prepared.stdout);
    assert.equal(output.status, "prepared");
    assert.deepEqual(output.invocation, nativeSubagents[0]);
    const allowed = invoke(value.root, [output.invocation], "flat");
    assert.equal(allowed.status, 0);
    assert.equal(JSON.parse(allowed.stdout.trim()).decision, "allow");
    assertAgyDenied(invoke(value.root, [output.invocation], "flat"));
  }],
  ["mixed flat fields and batch array are rejected as ambiguous", (value) => {
    assert.equal(prepareAntigravityNativeDispatch(value).status, "prepared");
    const result = spawnSync(process.execPath, [hook], {
      cwd: value.root, encoding: "utf8", shell: false,
      env: { ...process.env, CLAUDE_PROJECT_DIR: value.root },
      input: JSON.stringify({ workspacePaths: [value.root], toolCall: { name: "invoke_subagent", args: { ...value.nativeSubagents[0], Subagents: value.nativeSubagents } } }),
      timeout: 8_000,
    });
    assertAgyDenied(result);
    assert.match(result.stderr, /AGY-NATIVE-SHAPE-MIXED/u);
  }],
  ["undeclared flat fields such as effort are rejected", (value) => {
    const result = spawnSync(process.execPath, [hook], {
      cwd: value.root, encoding: "utf8", shell: false,
      env: { ...process.env, CLAUDE_PROJECT_DIR: value.root },
      input: JSON.stringify({ workspacePaths: [value.root], toolCall: { name: "invoke_subagent", args: { ...value.nativeSubagents[0], Effort: "deep" } } }),
      timeout: 8_000,
    });
    assertAgyDenied(result);
    assert.match(result.stderr, /AGY-NATIVE-SHAPE-INVALID/u);
  }],
  ["an expired unconsumed batch is replaced before the immediate hook admits the fresh batch", (value) => {
    assert.equal(prepareAntigravityNativeDispatch({ ...value, nowEpochMs: 1_000, ttlMs: 1_000 }).status, "prepared");
    assert.equal(prepareAntigravityNativeDispatch({ ...value, nowEpochMs: Date.now() }).status, "prepared");
    const allowed = invoke(value.root, value.nativeSubagents);
    assert.equal(allowed.status, 0);
    assert.equal(JSON.parse(allowed.stdout.trim()).decision, "allow");
  }],
  ["a mixed host and Pipeline array remains subject to Pipeline carrier admission", (value) => {
    const foreign = foreignEntry();
    const nativeSubagents = [foreign, ...value.nativeSubagents];
    const packets = [packetFor(value, foreign, "agy-native-hook-foreign"), ...value.packets];
    const missing = invoke(value.root, nativeSubagents);
    assertAgyDenied(missing);
    assert.match(missing.stderr, /DISPATCH-WRITE-CARRIER-REQUIRED/u);
    assert.equal(prepareAntigravityNativeDispatch({ root: value.root, packets, nativeSubagents }).status, "prepared");
    assert.match(invoke(value.root, nativeSubagents).stderr, /DISPATCH-WRITE-CARRIER-REQUIRED/u);
  }],
  ["preparing only the Pipeline member cannot authorize a mixed array", (value) => {
    assert.equal(prepareAntigravityNativeDispatch(value).status, "prepared");
    const foreign = foreignEntry();
    const result = invoke(value.root, [foreign, ...value.nativeSubagents]);
    assertAgyDenied(result);
    assert.match(result.stderr, /DISPATCH-WRITE-CARRIER-REQUIRED/u);
  }],
  ["a mutated native prompt has zero eligibility", (value) => {
    assert.equal(prepareAntigravityNativeDispatch(value).status, "prepared");
    const changed = structuredClone(value.nativeSubagents);
    changed[0].Prompt += "\nchanged";
    const result = invoke(value.root, changed);
    assertAgyDenied(result);
    assert.match(result.stderr, /AGY-NATIVE-ARTIFACT-MISSING/u);
  }],
  ["candidate movement invalidates the prepared batch at the hook", (value) => {
    assert.equal(prepareAntigravityNativeDispatch(value).status, "prepared");
    writeFileSync(join(value.root, "later.txt"), "later\n");
    git(value.root, "add", "later.txt");
    git(value.root, "commit", "-q", "-m", "later");
    const result = invoke(value.root, value.nativeSubagents);
    assertAgyDenied(result);
    assert.match(result.stderr, /AGY-NATIVE-ARTIFACT-STALE/u);
  }],
].map(([name, run], index) => ({ id: `ANDP${String(index + 1).padStart(2, "0")}`, name, run }));

for (const entry of cases) {
  const run = entry.run;
  entry.run = () => {
    const value = fixture();
    try { return run(value); }
    finally { rmSync(value.root, { recursive: true, force: true }); }
  };
}
assert.equal(cases.length, 11, "the complete Antigravity native pretool corpus must register before execution");
const completionFd = process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD === undefined
  ? openSync(devNull, "w")
  : Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD);
registerTestCaseCompletion({ cases: cases, fd: completionFd, maxBytes: Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_MAX_BYTES ?? "65536") });
