#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * guard-human-override.test.mjs — CLI-level coverage for scripts/guard-human-override.mjs.
 *
 * ADR-0059 Decision 1's `authorize-by-signature` subcommand is the only one exercised
 * here at the CLI boundary: the pre-existing `plan`/`prepare-authorization`/
 * `authorize`/`verify-audit` subcommands are already covered indirectly through every
 * `lib/human-guard-override.test.mjs` fixture that builds `scriptPath` from this same
 * file and asserts on `prepared.authorizeAction`/`planned.prepareAuthorizationAction`
 * argv shapes. This suite proves the new subcommand actually reaches
 * `authorizeHumanGuardOverrideBySignature()` and returns its JSON result on stdout,
 * exactly like the existing subcommands already do (`main()`'s own `write(...)` call),
 * plus the CLI-only concerns: flag parsing and the external-proof-file discipline
 * `--proof` shares with guard-maintenance-window.mjs's own `--proof`.
 *
 * NOVA-HGOSIG-TRUST-1: the trust anchor is NOT part of that flag surface. ADR-0059
 * Decision 1 fixes it at the committed `project/critical-human-proof.json`, so the
 * `--authority` flag this suite used to assert acceptance of is gone, and the two tests
 * below pin the property that assertion contradicted -- a trust policy the project never
 * committed cannot arm a capability, whether it arrives on the command line or not.
 */
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import test from "node:test";

import { main } from "./guard-human-override.mjs";
import {
  HGO_SIGNATURE_REASON,
  HumanGuardOverrideError,
  humanGuardRouteUnavailableReason,
  inspectHumanGuardOverrideAudit,
  planHumanGuardOverride,
  prepareHumanGuardOverrideAuthorization,
  recordHumanGuardDenial,
} from "../lib/human-guard-override.mjs";
import { canonical, createPoApprovalIntent, PO_APPROVAL_PROOF_SCHEMA } from "../lib/po-approval-proof.mjs";
import { placeholder, renderHumanCopySafeCommand } from "../lib/copy-safe-command.mjs";
import { PTY_HOST_LIMIT, runMainUnderPty } from "../lib/test-hgo-cli-pty-fixture.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = join(HERE, "..");
const SCRIPT = join(HERE, "guard-human-override.mjs");
// An absolute directory outside every fixture repository; it need not exist (the hand-off only names the proof file).
const SYNTHETIC_PROOF_DIRECTORY = join(tmpdir(), "synthetic-po-key-directory");

const pair =generateKeyPairSync("ed25519");
const publicKey = pair.publicKey.export({ type: "spki", format: "pem" });
const publicKeySha256 = createHash("sha256").update(publicKey).digest("hex");
const KEY_REFERENCE = "hgo-cli-test-key";
// A second, genuine Ed25519 keypair that the fixture repository never commits an anchor
// for -- i.e. exactly what a caller able to run `generateKeyPairSync` can produce for
// itself. Every signature it makes is cryptographically valid and must still be worthless
// here, because the anchor decides whose signatures count.
const foreignPair = generateKeyPairSync("ed25519");
const foreignPublicKey = foreignPair.publicKey.export({ type: "spki", format: "pem" });
const foreignPublicKeySha256 = createHash("sha256").update(foreignPublicKey).digest("hex");
const HGO_SIGNATURE_INTENT_PLAN_SHA256 = createHash("sha256").update("pipeline.human-guard-override-signature-plan.v1").digest("hex");
const HGO_SIGNATURE_INTENT_SPEC_SHA256 = createHash("sha256").update("pipeline.human-guard-override-signature-spec.v1").digest("hex");

function git(root, ...args) {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8", shell: false });
  assert.equal(result.status, 0, result.stderr);
  return String(result.stdout).trim();
}

/** Signature-mode fixture, committing a trust anchor bound to this suite's own test key. */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "guard-human-override-cli-"));
  git(root, "init", "-q", "-b", "main");
  git(root, "config", "user.name", "Fixture");
  git(root, "config", "user.email", "fixture@example.invalid");
  writeFileSync(join(root, "README.md"), "fixture\n");
  writeFileSync(join(root, "pipeline.user.yaml"), 'schema: "pipeline.user.v3"\ngates:\n  push_approval: "signature"\n');
  mkdirSync(join(root, "project"), { recursive: true });
  writeFileSync(join(root, "project", "critical-human-proof.json"), JSON.stringify({
    schema: "pipeline.critical-human-proof-policy.v1",
    requiredKinds: ["push"],
    trustAnchor: { keyReference: KEY_REFERENCE, publicKeySha256 },
  }));
  git(root, "add", "README.md", "pipeline.user.yaml", "project/critical-human-proof.json");
  git(root, "commit", "-q", "-m", "fixture");
  return root;
}

/** External (outside the repo) directory for `--proof`/`--authority` files, mirroring guard-maintenance-window.mjs's own discipline. */
function externalDir() {
  return mkdtempSync(join(tmpdir(), "guard-human-override-cli-proof-"));
}

/** Chat-mode fixture, otherwise identical to fixture() -- no trust anchor needed for chat mode's own ceremony steps. */
function chatFixture() {
  const root = mkdtempSync(join(tmpdir(), "guard-human-override-cli-chat-"));
  git(root, "init", "-q", "-b", "main");
  git(root, "config", "user.name", "Fixture");
  git(root, "config", "user.email", "fixture@example.invalid");
  writeFileSync(join(root, "README.md"), "fixture\n");
  writeFileSync(join(root, "pipeline.user.yaml"), 'schema: "pipeline.user.v3"\ngates:\n  push_approval: "chat"\n');
  git(root, "add", "README.md", "pipeline.user.yaml");
  git(root, "commit", "-q", "-m", "fixture");
  return root;
}

function io() {
  let stdout = "";
  let stderr = "";
  return {
    write: (chunk) => { stdout += chunk; return true; },
    writeError: (chunk) => { stderr += chunk; return true; },
    get stdout() { return stdout; },
    get stderr() { return stderr; },
  };
}

const COMMITTED_SIGNER = { privateKey: pair.privateKey, publicKey, keyReference: KEY_REFERENCE };
/** The forger: a real key of its own, reusing the committed anchor's key REFERENCE so only the public-key digest can tell the two apart. */
const FOREIGN_SIGNER = { privateKey: foreignPair.privateKey, publicKey: foreignPublicKey, keyReference: KEY_REFERENCE };

test("publish-consumption-action exposes only the minimal digest-bound HGO fact after source readback", () => {
  const output = io();
  const calls = [];
  const source = {
    schema: "pipeline.human-guard-override-governance-consumption-source.v1",
    status: "consumed",
    consumptionSha256: "c".repeat(64),
    candidate: { commit: "a".repeat(40), tree: "b".repeat(40) },
  };
  const code = main([
    "publish-consumption-action", "--repo", "/fixture", "--plan-sha256", "d".repeat(64),
    "--event-out", "evidence/hgo.json",
  ], output, { governanceHgo: {
    preflight(value) { calls.push(["preflight", value]); },
    observe(value) { calls.push(["observe", value]); return source; },
    write(value) { calls.push(["write", value]); return { status: "written", event: value.event }; },
  } });
  assert.equal(code, 0);
  assert.deepEqual(calls.map(([name]) => name), ["preflight", "observe", "write"]);
  const result = JSON.parse(output.stdout);
  assert.equal(result.status, "completed");
  assert.equal(result.event.reasonCode, "HGO_CONSUMED");
  assert.equal(result.event.correlation.requestId, source.consumptionSha256);
  assert.deepEqual(result.event.correlation.featureId, { state: "not-applicable" });
  assert.deepEqual(result.event.correlation.sessionId, { state: "not-applicable" });
  assert.deepEqual(result.event.candidate, source.candidate);
  for (const forbidden of ["command", "path", "humanName", "reason", "target", "requestSha256", "planSha256", "receipt", "signer", "keyReference"]) {
    assert.equal(Object.hasOwn(result.event, forbidden), false, forbidden);
  }
  assert.equal(output.stderr, "");
});

test("publish-consumption-action rejects caller-supplied feature or session correlation", () => {
  for (const extra of [["--feature-id", "nova-b"], ["--session-id", "session-1"]]) {
    const output = io();
    let preflighted = false;
    assert.equal(main([
      "publish-consumption-action", "--repo", "/fixture", "--plan-sha256", "d".repeat(64),
      "--event-out", "evidence/hgo.json", ...extra,
    ], output, { governanceHgo: { preflight() { preflighted = true; } } }), 2);
    assert.equal(preflighted, false);
    assert.match(output.stderr, /HGO-USAGE/u);
    assert.equal(output.stdout, "");
  }
});

test("publish-consumption-action refuses before readback on bad output and returns an event-only retry after a write failure", () => {
  const digest = "d".repeat(64);
  const argv = ["publish-consumption-action", "--repo", "/fixture", "--plan-sha256", digest, "--event-out", "evidence/hgo.json"];
  const refused = io();
  let observed = false;
  assert.equal(main(argv, refused, { governanceHgo: {
    preflight() { const error = new Error("bad path"); error.code = "GAA-OUTPUT-PATH"; throw error; },
    observe() { observed = true; },
  } }), 2);
  assert.equal(observed, false);
  assert.deepEqual(JSON.parse(refused.stderr), {
    schema: "pipeline.hgo-governance-consumption-action-result.v1",
    status: "refused",
    code: "GAA-OUTPUT-PATH",
  });

  const unavailable = io();
  const source = {
    schema: "pipeline.human-guard-override-governance-consumption-source.v1",
    status: "consumed",
    consumptionSha256: "c".repeat(64),
    candidate: { commit: "a".repeat(40), tree: "b".repeat(40) },
  };
  assert.equal(main(argv, unavailable, { governanceHgo: {
    preflight() {},
    observe() { return source; },
    write() { const error = new Error("unavailable"); error.code = "GHCA-OUTPUT-WRITE"; throw error; },
  } }), 2);
  const failure = JSON.parse(unavailable.stderr);
  assert.equal(failure.status, "source-complete/event-unavailable");
  assert.equal(failure.code, "GHCA-OUTPUT-WRITE");
  assert.equal(failure.retry.schema, "pipeline.governance-hgo-consumption-action-retry.v1");
  assert.equal(failure.retry.event.reasonCode, "HGO_CONSUMED");
  assert.equal(unavailable.stdout, "");
});

function armRequest(root, toolInput, signer = COMMITTED_SIGNER) {
  // Real, current timestamps throughout (never a fixed nowMs): main() below calls
  // authorizeHumanGuardOverrideBySignature() with the CLI's own real Date.now(), which
  // must land inside the request's TTL window for these fixtures to reach the CLI at
  // all -- a fixed epoch-relative nowMs (as the lib suite's own fixtures use for
  // reproducibility) would already be expired by the time this reaches main().
  const denials = [{ guard: "guard-testpath.mjs", reason: "TP-3: fixture" }];
  const recorded = recordHumanGuardDenial({ rootDir: root, pluginRoot: PLUGIN_ROOT, toolName: "Write", toolInput, denials });
  assert.equal(recorded.status, "planned");
  const plan = planHumanGuardOverride({ rootDir: root, pluginRoot: PLUGIN_ROOT, requestSha256: recorded.requestSha256, scriptPath: SCRIPT });
  const prepared = prepareHumanGuardOverrideAuthorization({
    rootDir: root, pluginRoot: PLUGIN_ROOT, requestSha256: recorded.requestSha256, planSha256: plan.planSha256, reason: HGO_SIGNATURE_REASON, scriptPath: SCRIPT,
  });
  const intent = createPoApprovalIntent({
    kind: "guard-override",
    featureId: "human-guard-override",
    planSha256: HGO_SIGNATURE_INTENT_PLAN_SHA256,
    specSha256: HGO_SIGNATURE_INTENT_SPEC_SHA256,
    candidate: { commit: plan.repository.head, tree: plan.repository.tree },
    policyRevision: "human-guard-override-signature-v1",
    subjectSha256: prepared.selectionSha256,
    decision: "authorize",
  });
  const proof = {
    schema: PO_APPROVAL_PROOF_SCHEMA,
    intentSha256: intent.sha256,
    keyReference: signer.keyReference,
    publicKey: signer.publicKey,
    signatureBase64: sign(null, Buffer.from(intent.sha256, "utf8"), signer.privateKey).toString("base64"),
  };
  return { requestSha256: recorded.requestSha256, planSha256: plan.planSha256, proof, intent };
}

test("authorize-by-signature reaches authorizeHumanGuardOverrideBySignature() and prints its JSON result on stdout", () => {
  const root = fixture();
  const proofRoot = externalDir();
  try {
    const { requestSha256, planSha256, proof } = armRequest(root, { file_path: "notes.md", content: "cli signed\n" });
    const proofPath = join(proofRoot, "proof.json");
    writeFileSync(proofPath, JSON.stringify(proof));
    const captured = io();
    const status = main([
      "authorize-by-signature",
      "--repo", root,
      "--request-sha256", requestSha256,
      "--plan-sha256", planSha256,
      "--proof", proofPath,
    ], captured);
    assert.equal(status, 0, captured.stderr);
    const value = JSON.parse(captured.stdout);
    assert.equal(value.schema, "pipeline.human-guard-override-capability.v4"); // d02409a8a: a native Write/Edit request is v5, its plan v4 and its capability v4
    assert.equal(value.status, "armed");
    assert.equal(value.planSha256, planSha256);
    assert.equal(value.requestSha256, requestSha256);
    assert.equal(value.mutated, true);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(proofRoot, { recursive: true, force: true });
  }
});

// NVA-CF-HGOCANDIDATEDRIFT (backlog/items/2026-08-30-hgo-candidate-drift-invalidates-
// ceremony-on-any-concurrent-commit.md, Bar 2): `plan` must warn on stderr BEFORE a
// signature is requested, not only after a ceremony is discarded by
// HGO-CANDIDATE-DRIFT, and that advisory must never leak into the plan's own JSON on
// stdout (still parseable/unchanged).
test("plan prints a candidate-drift advisory on stderr without altering the plan JSON on stdout", () => {
  const root = fixture();
  try {
    const denials = [{ guard: "guard-testpath.mjs", reason: "TP-3: fixture" }];
    const recorded = recordHumanGuardDenial({
      rootDir: root, pluginRoot: PLUGIN_ROOT, toolName: "Write",
      toolInput: { file_path: "notes.md", content: "plan advisory\n" }, denials,
    });
    assert.equal(recorded.status, "planned");
    const captured = io();
    const status = main(["plan", "--repo", root, "--request-sha256", recorded.requestSha256], captured);
    assert.equal(status, 0, captured.stderr);
    const value = JSON.parse(captured.stdout);
    assert.equal(value.schema, "pipeline.human-guard-override-plan.v4"); // d02409a8a: native Write/Edit requests plan as v4
    assert.match(captured.stderr, /^ADVISORY: this ceremony's signature will bind to the exact repository HEAD/);
    assert.ok(captured.stderr.includes(value.repository.head), "advisory should name the exact bound HEAD");
    assert.match(captured.stderr, /HGO-CANDIDATE-DRIFT/);
    assert.doesNotMatch(captured.stderr, /other git worktree\(s\)/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("plan's advisory escalates when another git worktree is present", () => {
  const root = fixture();
  const worktreeDir = join(tmpdir(), `guard-human-override-cli-wt-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  try {
    git(root, "worktree", "add", "-b", "hgo-cli-advisory-wt", worktreeDir, "HEAD");
    const denials = [{ guard: "guard-testpath.mjs", reason: "TP-3: fixture" }];
    const recorded = recordHumanGuardDenial({
      rootDir: root, pluginRoot: PLUGIN_ROOT, toolName: "Write",
      toolInput: { file_path: "notes.md", content: "plan advisory worktree\n" }, denials,
    });
    assert.equal(recorded.status, "planned");
    const captured = io();
    const status = main(["plan", "--repo", root, "--request-sha256", recorded.requestSha256], captured);
    assert.equal(status, 0, captured.stderr);
    assert.match(captured.stderr, /ADVISORY: 1 other git worktree\(s\) are present/);
    assert.match(captured.stderr, /HIGH RISK for HGO-CANDIDATE-DRIFT/);
  } finally {
    spawnSync("git", ["worktree", "remove", "--force", worktreeDir], { cwd: root, encoding: "utf8", shell: false });
    rmSync(root, { recursive: true, force: true });
    rmSync(worktreeDir, { recursive: true, force: true });
  }
});

test("render-copy-safe keeps its backward-compatible entry point on the shared bounded renderer (signature mode)", () => {
  const root = fixture();
  try {
    const denials = [{ guard: "guard-testpath.mjs", reason: "TP-3: fixture" }];
    const recorded = recordHumanGuardDenial({
      rootDir: root, pluginRoot: PLUGIN_ROOT, toolName: "Write",
      toolInput: { file_path: "notes.md", content: "render-copy-safe fixture\n" }, denials,
    });
    assert.equal(recorded.status, "planned");
    const captured = io();
    const status = main(["render-copy-safe", "--repo", root, "--request-sha256", recorded.requestSha256], captured);
    assert.equal(status, 0, captured.stderr);
    assert.equal(captured.stderr, "", "render-copy-safe prints nothing but the rendered block");

    // Signature mode (PO decision 2026-10-27): plan, then the one prepare-for-signature command;
    // the person gets exactly one sign-intent command and the agent imports the proof itself.
    // Never the former four-step sequence, never the `<external-proof.json>` placeholder, and
    // never the in-session activate step (that belongs to chat mode only).
    assert.match(captured.stdout, /Step: plan\nPOSIX:/u);
    assert.match(captured.stdout, /Step: prepare-for-signature/u);
    assert.doesNotMatch(captured.stdout, /Step: prepare-authorization/u);
    assert.doesNotMatch(captured.stdout, /Step: emit-signature-digest/u);
    assert.doesNotMatch(captured.stdout, /Step: authorize-by-signature/u);
    assert.doesNotMatch(captured.stdout, /<external-proof\.json>/u);
    assert.doesNotMatch(captured.stdout, /Step: authorize\n/u,
      "signature mode has no in-session activate step; nothing to bound-render for it");
    assert.match(captured.stdout, /eval "\$CMD"/u);
    assert.match(captured.stdout, /PowerShell:/u);
    assert.equal(captured.stdout.trimEnd().split(/\r?\n/u).every((line) => line.length <= 72), true, captured.stdout);

    const recomputed = renderHumanCopySafeCommand({
      label: "plan",
      executable: process.execPath,
      argv: [
        placeholder(JSON.stringify(SCRIPT)), "plan", "--repo", placeholder(JSON.stringify(root)),
        "--request-sha256", recorded.requestSha256,
      ],
    });
    assert.ok(captured.stdout.includes(recomputed.text),
      "render-copy-safe must use the shared argv-native renderer without a second quoting path");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("render-copy-safe selects the chat-mode ceremony steps (plan/prepare-authorization/authorize, never the signature-only steps)", () => {
  const root = chatFixture();
  try {
    const denials = [{ guard: "guard-testpath.mjs", reason: "TP-3: fixture" }];
    const recorded = recordHumanGuardDenial({
      rootDir: root, pluginRoot: PLUGIN_ROOT, toolName: "Write",
      toolInput: { file_path: "notes.md", content: "render-copy-safe chat fixture\n" }, denials,
    });
    assert.equal(recorded.status, "planned");
    const captured = io();
    const status = main(["render-copy-safe", "--repo", root, "--request-sha256", recorded.requestSha256], captured);
    assert.equal(status, 0, captured.stderr);
    assert.match(captured.stdout, /Step: plan/u);
    assert.match(captured.stdout, /Step: prepare-authorization/u);
    assert.match(captured.stdout, /Step: authorize\n/u);
    assert.doesNotMatch(captured.stdout, /Step: authorize-by-signature/u,
      "chat mode has no signing step; nothing to bound-render for it");
    assert.doesNotMatch(captured.stdout, /Step: emit-signature-digest/u);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("render-copy-safe refuses a request-sha256 that was never recorded, with the same HGO-* error other subcommands give", () => {
  const root = fixture();
  try {
    const bogus = "0".repeat(64);
    const captured = io();
    const status = main(["render-copy-safe", "--repo", root, "--request-sha256", bogus], captured);
    assert.equal(status, 2);
    assert.match(captured.stderr, /^HGO-/u);
    assert.equal(captured.stdout, "");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("render-copy-safe validates its flag set like the sibling plan subcommand", () => {
  const root = fixture();
  try {
    const denials = [{ guard: "guard-testpath.mjs", reason: "TP-3: fixture" }];
    const recorded = recordHumanGuardDenial({
      rootDir: root, pluginRoot: PLUGIN_ROOT, toolName: "Write",
      toolInput: { file_path: "notes.md", content: "render-copy-safe flags fixture\n" }, denials,
    });
    assert.equal(recorded.status, "planned");
    assert.equal(main(["render-copy-safe", "--repo", root], io()), 2, "missing --request-sha256");
    assert.equal(main(["render-copy-safe", "--request-sha256", recorded.requestSha256], io()), 2, "missing --repo");
    assert.equal(
      main(["render-copy-safe", "--repo", root, "--request-sha256", "not-hex"], io()),
      2,
      "request-sha256 must be 64 lowercase hex characters",
    );
    assert.equal(
      main(["render-copy-safe", "--repo", root, "--request-sha256", recorded.requestSha256, "--bogus", "x"], io()),
      2,
      "unknown flag",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

/**
 * NVA-SIGENTRY-1 DoD check 2. `emit-signature-digest` must print the exact digest
 * `authorizeHumanGuardOverrideBySignature()` gates arming on for the identical
 * `(repo, request, plan)` inputs -- proved two ways: (1) it equals `armRequest`'s
 * own independently-reconstructed `intent.sha256` (built the same way an external signer
 * would, without calling into any of this module's exported helpers), and (2) a proof
 * built over the CLI's printed digest actually arms via `authorize-by-signature`.
 *
 * NVA-SIGENTRY-2 F1: no `--reason` flag on this invocation -- the CLI no longer accepts
 * one at all (see the sibling "no longer accepts a --reason flag" test below), always
 * using the fixed `HGO_SIGNATURE_REASON` internally. This is the "correct/default reason"
 * half of the F1 DoD: the digest without a caller-suppliable reason still matches exactly
 * what the verifier gates arming on.
 */
test("emit-signature-digest prints the exact digest authorizeHumanGuardOverrideBySignature() gates arming on", () => {
  const root = fixture();
  const proofRoot = externalDir();
  try {
    const { requestSha256, planSha256, proof, intent } = armRequest(root, { file_path: "notes.md", content: "cli emit digest\n" });
    const captured = io();
    const status = main([
      "emit-signature-digest",
      "--repo", root,
      "--request-sha256", requestSha256,
      "--plan-sha256", planSha256,
    ], captured);
    assert.equal(status, 0, captured.stderr);
    const value = JSON.parse(captured.stdout);
    assert.equal(value.schema, "pipeline.human-guard-override-signature-digest.v1");
    assert.equal(value.requestSha256, requestSha256);
    assert.equal(value.planSha256, planSha256);
    assert.equal(value.intentSha256, intent.sha256);

    // The SAME printed digest, signed and handed back, actually arms -- not merely equal
    // by coincidence, but the same value the verifier checks.
    const proofPath = join(proofRoot, "proof.json");
    writeFileSync(proofPath, JSON.stringify(proof));
    assert.equal(proof.intentSha256, value.intentSha256);
    const armed = main([
      "authorize-by-signature",
      "--repo", root,
      "--request-sha256", requestSha256,
      "--plan-sha256", planSha256,
      "--proof", proofPath,
    ], io());
    assert.equal(armed, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(proofRoot, { recursive: true, force: true });
  }
});

test("emit-signature-digest validates its flag set like the sibling subcommands", () => {
  const captured = io();
  const status = main(["emit-signature-digest", "--repo", "/tmp/does-not-matter"], captured);
  assert.equal(status, 2);
  assert.match(captured.stderr, /HGO-USAGE/u);
});

/**
 * NVA-SIGENTRY-2 F1 (Critic blocker survived from NVA-SIGENTRY-1): `emit-signature-digest`
 * used to accept a `--reason` argument, bind it into the printed digest, and validate it
 * only for non-emptiness -- so a caller could pass any text and still get a well-formed,
 * exit-0 digest that `authorizeHumanGuardOverrideBySignature()` (which always signs
 * against the FIXED `HGO_SIGNATURE_REASON` constant internally, never a caller-supplied
 * one) would never accept. Fixed by dropping the `--reason` flag from this subcommand
 * entirely, so there is no caller-suppliable value left to get wrong: the command always
 * uses `HGO_SIGNATURE_REASON` internally now, exactly like
 * `authorizeHumanGuardOverrideBySignature()` itself. Proved here with a value that is NOT
 * `HGO_SIGNATURE_REASON` -- it must never reach the digest-printing branch (any `--reason`
 * flag, right or wrong, is now simply an unrecognised flag, refused by the same
 * `exactFlagSet()` usage check as every other unknown flag).
 */
test("emit-signature-digest no longer accepts a --reason flag; a non-canonical value never prints a digest and exits non-zero", () => {
  const root = fixture();
  try {
    const { requestSha256, planSha256 } = armRequest(root, { file_path: "notes.md", content: "cli wrong reason\n" });
    const captured = io();
    const status = main([
      "emit-signature-digest",
      "--repo", root,
      "--request-sha256", requestSha256,
      "--plan-sha256", planSha256,
      "--reason", "not the canonical HGO_SIGNATURE_REASON text",
    ], captured);
    assert.equal(status, 2);
    assert.match(captured.stderr, /HGO-USAGE/u);
    assert.equal(captured.stdout, "");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

/**
 * NOVA-HGOSIG-TRUST-1 D2. This test REPLACES one that asserted the opposite ("accepts an
 * --authority override, mirroring the committed trust anchor path"). That assertion
 * encoded the defect: `--authority` was validated only as "a JSON file outside the
 * repository", which any caller can write, so the flag let the caller supply the trust
 * anchor its own proof would then be checked against. ADR-0059 Decision 1 fixes the anchor
 * at the committed `project/critical-human-proof.json` and calls the subcommand agent-safe
 * because it "cannot succeed without a genuine signature it is structurally incapable of
 * producing" -- a claim the flag falsified, since generating a keypair is not something a
 * caller is incapable of.
 *
 * Both directions are asserted here, because only the pair is meaningful: the flag is gone
 * (a usage error, not a trust source), AND the forged proof it would have carried is
 * refused on its merits once the committed anchor is the only thing consulted.
 */
test("authorize-by-signature refuses a caller-supplied trust anchor; the committed anchor is the only trust source", () => {
  const root = fixture();
  const proofRoot = externalDir();
  try {
    const { requestSha256, planSha256, proof } = armRequest(
      root,
      { file_path: "notes.md", content: "cli forged authority\n" },
      FOREIGN_SIGNER,
    );
    const proofPath = join(proofRoot, "proof.json");
    const authorityPath = join(proofRoot, "authority.json");
    writeFileSync(proofPath, JSON.stringify(proof));
    // A syntactically perfect trust policy naming the forger's own public key.
    writeFileSync(authorityPath, JSON.stringify({ keyReference: KEY_REFERENCE, publicKeySha256: foreignPublicKeySha256 }));

    const supplied = io();
    assert.equal(main([
      "authorize-by-signature",
      "--repo", root,
      "--request-sha256", requestSha256,
      "--plan-sha256", planSha256,
      "--proof", proofPath,
      "--authority", authorityPath,
    ], supplied), 2);
    assert.match(supplied.stderr, /HGO-USAGE/u);
    assert.doesNotMatch(supplied.stderr, /HGO-PROOF-INVALID/u); // refused before any verification
    assert.equal(supplied.stdout, "");

    // Same genuinely-signed proof, no flag to hide behind: the committed anchor decides.
    const committed = io();
    assert.equal(main([
      "authorize-by-signature",
      "--repo", root,
      "--request-sha256", requestSha256,
      "--plan-sha256", planSha256,
      "--proof", proofPath,
    ], committed), 2);
    assert.match(committed.stderr, /HGO-PROOF-INVALID: PO-APPROVAL-TRUST-MISMATCH/u);
    assert.equal(committed.stdout, "");
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(proofRoot, { recursive: true, force: true });
  }
});

/**
 * NOVA-HGOSIG-TRUST-1 D3. `externalJson()` compared with a hard-coded POSIX separator
 * (`source.startsWith(`${root}/`)`), which `resolve()` never produces on win32 -- so only
 * exact equality with the root was caught and an in-repository, agent-writable file passed
 * as "external". ADR-0051/ADR-0057 make native Windows an implementation obligation, so
 * this is a defect on a supported platform, not a hypothetical.
 *
 * The platform is injected through `main()`'s options exactly as the sibling guard suites
 * drive `{ platform: "win32" }`, so the win32 answer is provable from either host. The
 * negative half matters as much as the positive one: a fix that simply refused everything
 * would pass the first assertion and fail the second.
 */
test("the external-path check uses the platform's own separator, so an in-repository win32 path is refused", () => {
  const digest = "a".repeat(64);
  const argv = (proofPath) => [
    "authorize-by-signature",
    "--repo", "C:\\repo",
    "--request-sha256", digest,
    "--plan-sha256", digest,
    "--proof", proofPath,
  ];

  const inside = io();
  assert.equal(main(argv("C:\\repo\\project\\proof.json"), inside, { platform: "win32" }), 2);
  assert.match(inside.stderr, /outside the repository/u);

  // Case-folded drive letter: the same directory by any Windows filesystem's reckoning.
  const insideOtherCase = io();
  assert.equal(main(argv("c:\\Repo\\proof.json"), insideOtherCase, { platform: "win32" }), 2);
  assert.match(insideOtherCase.stderr, /outside the repository/u);

  // A genuinely external win32 path clears the check (and then fails for the ordinary
  // reason that this host has no such file, which is not what is under test).
  const outside = io();
  assert.equal(main(argv("D:\\po\\proof.json"), outside, { platform: "win32" }), 2);
  assert.doesNotMatch(outside.stderr, /outside the repository/u);
});

/**
 * NVA-HGOFIX-2 (backlog/items/2026-08-17-guard-human-override-cli-and-a-second-site-
 * still-normalize-backslashes-unconditionally.md, finding 1). `externalJson()`'s
 * `platform` parameter already existed for the win32-vs-POSIX `path` API selection above,
 * but its own `.split("\\").join("/")` rewrite ran unconditionally regardless of it -- on
 * POSIX (this suite's default host), a backslash is an ordinary filename character, so an
 * in-repository proof file whose first path component literally contains one (e.g. a
 * directory named `..\secret`) got rewritten into a string starting with `../`, misreading
 * a file that is actually INSIDE the repository as external -- the fail-open direction the
 * backlog item names. No platform override is passed below: this exercises the real
 * default-platform (POSIX) path on this test host, the same way the sibling win32 test
 * above exercises win32 by injecting it.
 */
test("NVA-HGOFIX-2: the external-path check does not misread a POSIX in-repository file whose name merely contains a backslash as external", {
  // A backslash is a path separator on win32 (and NTFS cannot name a component with one), so the
  // default-platform arm of this case exists only on a POSIX host.
  skip: process.platform === "win32" ? "a backslash is a path separator on win32; a single component containing one cannot exist there" : false,
}, () => {
  const digest = "a".repeat(64);
  const argv = (proofPath) => [
    "authorize-by-signature",
    "--repo", "/repo",
    "--request-sha256", digest,
    "--plan-sha256", digest,
    "--proof", proofPath,
  ];

  const inside = io();
  assert.equal(main(argv("/repo/..\\secret/proof.json"), inside), 2);
  assert.match(inside.stderr, /outside the repository/u);

  // A genuinely external POSIX path still clears the check as before (and then fails for
  // the ordinary reason that this host has no such file, which is not what is under test).
  const outside = io();
  assert.equal(main(argv("/elsewhere/proof.json"), outside), 2);
  assert.doesNotMatch(outside.stderr, /outside the repository/u);
});

test("authorize-by-signature refuses an invalid proof with HGO-PROOF-INVALID on stderr and exit 2", () => {
  const root = fixture();
  const proofRoot = externalDir();
  try {
    const { requestSha256, planSha256, proof } = armRequest(root, { file_path: "notes.md", content: "cli tampered\n" });
    const tampered = { ...proof, signatureBase64: `${proof.signatureBase64.slice(0, -4)}AAAA` };
    const proofPath = join(proofRoot, "proof.json");
    writeFileSync(proofPath, JSON.stringify(tampered));
    const captured = io();
    const status = main([
      "authorize-by-signature",
      "--repo", root,
      "--request-sha256", requestSha256,
      "--plan-sha256", planSha256,
      "--proof", proofPath,
    ], captured);
    assert.equal(status, 2);
    assert.match(captured.stderr, /HGO-PROOF-INVALID/u);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(proofRoot, { recursive: true, force: true });
  }
});

test("authorize-by-signature rejects a --proof file supplied inside the repository", () => {
  const root = fixture();
  try {
    const { requestSha256, planSha256, proof } = armRequest(root, { file_path: "notes.md", content: "cli inside repo\n" });
    const proofPath = join(root, "proof.json");
    writeFileSync(proofPath, JSON.stringify(proof));
    const captured = io();
    const status = main([
      "authorize-by-signature",
      "--repo", root,
      "--request-sha256", requestSha256,
      "--plan-sha256", planSha256,
      "--proof", proofPath,
    ], captured);
    assert.equal(status, 2);
    assert.match(captured.stderr, /outside the repository/u);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("authorize-by-signature validates its flag set like the sibling subcommands", () => {
  const captured = io();
  const status = main(["authorize-by-signature", "--repo", "/tmp/does-not-matter"], captured);
  assert.equal(status, 2);
  assert.match(captured.stderr, /HGO-USAGE/u);
});

/**
 * PHX-WP-HGO-FAILCLOSED-IMPL-C, design doc §3.2/§3.3. `prepare-for-signature`
 * collapses `plan` -> `prepare-authorization` (fixed `HGO_SIGNATURE_REASON`) ->
 * digest-emission into one CLI call. This asserts the full output shape
 * verbatim from §3.3, that the two ready-to-copy command blocks resolve real
 * absolute sibling-script paths (only the two PO-local placeholders stay
 * literal), and that `intentSha256` is deterministic/reproducible for the same
 * inputs (a second call against the same persisted plan must reproduce it
 * exactly, since design doc §3.4 makes `prepare-for-signature` the normal path
 * by which the persisted plan is created and every later call just re-reads it).
 */
test("prepare-for-signature emits the exact §3.3 output shape, with real resolved script paths and a reproducible intentSha256", () => {
  const root = fixture();
  try {
    const denials = [{ guard: "guard-testpath.mjs", reason: "TP-3: fixture" }];
    const recorded = recordHumanGuardDenial({
      rootDir: root, pluginRoot: PLUGIN_ROOT, toolName: "Write",
      toolInput: { file_path: "notes.md", content: "prepare-for-signature\n" }, denials,
    });
    assert.equal(recorded.status, "planned");

    const first = io();
    const status = main(["prepare-for-signature", "--repo", root, "--request-sha256", recorded.requestSha256], first, {
      proofDirectory: SYNTHETIC_PROOF_DIRECTORY,
    });
    assert.equal(status, 0, first.stderr);
    const value = JSON.parse(first.stdout);

    assert.equal(value.schema, "pipeline.human-guard-override-prepare-for-signature.v1");
    assert.equal(value.status, "prepared");
    assert.equal(value.root, root);
    assert.equal(value.requestSha256, recorded.requestSha256);
    assert.match(value.planSha256, /^[a-f0-9]{64}$/u);
    assert.match(value.selectionSha256, /^[a-f0-9]{64}$/u);
    assert.equal(value.reasonSha256, createHash("sha256").update(Buffer.from(HGO_SIGNATURE_REASON, "utf8")).digest("hex"));
    assert.match(value.intentSha256, /^[a-f0-9]{64}$/u);
    assert.equal(typeof value.expiresAt, "string");
    assert.ok(!Number.isNaN(new Date(value.expiresAt).getTime()), value.expiresAt);

    assert.deepEqual(value.signIntentCommand, {
      executable: process.execPath,
      argv: [
        join(PLUGIN_ROOT, "scripts", "po-human-approval.mjs"),
        "sign-intent",
        "--repo-root", root,
        "--intent-sha256", value.intentSha256,
      ],
      mutation: false,
      requiresConfirmation: true,
      executionBoundary: "attended-external-terminal",
    });
    assert.deepEqual(value.authorizeBySignatureCommand, {
      executable: process.execPath,
      argv: [
        SCRIPT,
        "authorize-by-signature",
        "--repo", root,
        "--request-sha256", recorded.requestSha256,
        "--plan-sha256", value.planSha256,
        "--proof", join(SYNTHETIC_PROOF_DIRECTORY, `proof-${value.intentSha256}.json`),
      ],
      mutation: true,
      requiresConfirmation: true,
      executionBoundary: "local-process",
    });
    // SIG-A (PO decision 2026-10-27, revises the two-block hand-off): the operator channel carries
    // the one signing command only; the import is an agent action in the JSON channel.
    // Restated 2026-11-07 (candidate 20, G20-16, QG-04): the block is rendered for the PO's own terminal. The host is
    // pinned per case, so the expectation no longer depends on where the suite runs; the bound and the one-command rule stay.
    for (const [hostPlatform, terminalEnv, expectations] of [
      ["linux", {}, { first: /^Step: sign-intent\nPOSIX:/mu, absent: /PowerShell:/u }],
      ["win32", {}, { first: /^Step: sign-intent \(PowerShell\)\nPowerShell:/mu, absent: /POSIX:/u }],
      ["linux", { WSL_DISTRO_NAME: "Ubuntu" }, { first: /^Step: sign-intent, option A: WSL terminal\nPOSIX:[\s\S]*^Step: sign-intent, option B: Windows PowerShell\nPowerShell:/mu, absent: /cmd\.exe:/u }],
    ]) {
      const rendered = io();
      assert.equal(main(["prepare-for-signature", "--repo", root, "--request-sha256", recorded.requestSha256], rendered,
        { proofDirectory: SYNTHETIC_PROOF_DIRECTORY, hostPlatform, terminalEnv }), 0, rendered.stderr);
      assert.match(rendered.stderr, expectations.first, `${hostPlatform} ${JSON.stringify(terminalEnv)}`);
      assert.doesNotMatch(rendered.stderr, expectations.absent);
      assert.doesNotMatch(rendered.stderr, /Step: authorize-by-signature/u);
      assert.equal(rendered.stderr.trimEnd().split(/\r?\n/u).every((line) => line.length <= 72), true, rendered.stderr);
    }
    assert.doesNotMatch(first.stderr, /Step: authorize-by-signature/u);
    assert.equal(first.stderr.trimEnd().split(/\r?\n/u).every((line) => line.length <= 72), true, first.stderr);
    assert.doesNotMatch(first.stderr, /available on demand|render-copy-safe/u);
    assert.doesNotMatch(first.stdout, /Step:/u,
      "the JSON stdout channel must remain machine-readable without Step: human prose");
    const nonCommandJson = { ...value, poNow: undefined, signAndWaitPair: undefined };
    assert.doesNotMatch(JSON.stringify(nonCommandJson), /Step:|POSIX:|PowerShell:/u,
      "JSON stdout outside ADR-0128 poNow/signAndWaitPair fields must remain free of POSIX:/PowerShell:/Step: prose");

    // Reproducibility: a second call against the same (requestSha256, null
    // authorSourceRoot) pair reads the same persisted plan back unchanged
    // (design doc §1.4 step 1/§3.4) and must reproduce the identical digests.
    const second = io();
    assert.equal(main(["prepare-for-signature", "--repo", root, "--request-sha256", recorded.requestSha256], second), 0, second.stderr);
    const repeat = JSON.parse(second.stdout);
    assert.equal(repeat.planSha256, value.planSha256);
    assert.equal(repeat.selectionSha256, value.selectionSha256);
    assert.equal(repeat.intentSha256, value.intentSha256);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// SIG-A pin revision (PO decision 2026-10-27, backlog item signature-ceremony-requires-operator-work-and-breaks).
// The earlier pin was "resolves the configured machine key directory without printing its private path": no
// output channel named the key directory. The PO chose the FULL proof path over a placeholder or a bare file
// name, so the agent-facing JSON channel (stdout) now names the proof file, which lies in that directory.
// What stays pinned: the operator-facing channel (stderr, the block a person copies) never contains the
// directory, the sign-intent argv carries no --directory flag, and no key material or key file name appears.
test("SIG-A1 prepare-for-signature names the full proof path in the agent channel only; the operator block never contains the key directory", () => {
  const root = fixture();
  try {
    const recorded = recordHumanGuardDenial({
      rootDir: root, pluginRoot: PLUGIN_ROOT, toolName: "Write",
      toolInput: { file_path: "notes.md", content: "configured key directory" },
      denials: [{ guard: "guard-testpath.mjs", reason: "TP-3: fixture" }],
    });
    const captured = io();
    assert.equal(main(["prepare-for-signature", "--repo", root, "--request-sha256", recorded.requestSha256], captured, { proofDirectory: SYNTHETIC_PROOF_DIRECTORY }), 0, captured.stderr);
    const value = JSON.parse(captured.stdout);
    assert.ok(!value.signIntentCommand.argv.includes("--directory"));
    assert.equal(value.proofPath, join(SYNTHETIC_PROOF_DIRECTORY, `proof-${value.intentSha256}.json`));
    assert.match(captured.stderr, /Step: sign-intent/u);
    assert.ok(!captured.stderr.includes(SYNTHETIC_PROOF_DIRECTORY), captured.stderr);
    assert.doesNotMatch(captured.stderr, /external-po-material-directory|private\.pem|private-key|\.key\b/u);
    assert.doesNotMatch(captured.stdout, /private\.pem|private-key|BEGIN [A-Z ]*PRIVATE KEY/u);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// C72 W2-E (B8 rest; AC-264 is the closest existing accepted criterion, Spec unchanged): the PO is told BEFORE signing, on the channel the PO reads, that the window is 120 minutes (raised from 30 in C78 W5-1) and what happens when it runs out.
test("C72 W2-E B8: the operator block says the 120-minute window and its end before the signing command, and that a lapsed window is reopened by the agent", () => {
  const root = fixture();
  try {
    const recorded = recordHumanGuardDenial({
      rootDir: root, pluginRoot: PLUGIN_ROOT, toolName: "Write",
      toolInput: { file_path: "notes.md", content: "window notice" },
      denials: [{ guard: "guard-testpath.mjs", reason: "TP-3: fixture" }],
    });
    const captured = io();
    assert.equal(main(["prepare-for-signature", "--repo", root, "--request-sha256", recorded.requestSha256], captured, { proofDirectory: SYNTHETIC_PROOF_DIRECTORY }), 0, captured.stderr);
    const value = JSON.parse(captured.stdout);
    const window = captured.stderr.indexOf("120 minutes");
    assert.ok(window >= 0, captured.stderr);
    assert.ok(window < captured.stderr.indexOf("Step: sign-intent"), "the window is said before the signing command");
    assert.ok(captured.stderr.includes(value.expiresAt), "the end of the window is named");
    assert.match(captured.stderr, /opens a new window[^.]*sign again/u, "what happens when it runs out");
    assert.ok(!captured.stderr.includes(SYNTHETIC_PROOF_DIRECTORY), "the operator block still never names the key directory");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("C72 W2-E B8: a lapsed window is refrozen by the agent's own command and said so: prepare-for-signature continues on the new window, authorize-by-signature stops and arms nothing", () => {
  const root = fixture();
  const proofRoot = externalDir();
  try {
    const past = Date.now() - 3_600_000;
    const recorded = recordHumanGuardDenial({
      rootDir: root, pluginRoot: PLUGIN_ROOT, toolName: "Write", toolInput: { file_path: "notes.md", content: "lapsed window" },
      denials: [{ guard: "guard-testpath.mjs", reason: "TP-3: fixture" }], nowMs: past, ttlMs: 2000,
    });
    assert.equal(recorded.status, "planned");
    const plan = planHumanGuardOverride({ rootDir: root, pluginRoot: PLUGIN_ROOT, requestSha256: recorded.requestSha256, nowMs: past + 500, scriptPath: SCRIPT });
    // authorize-by-signature meets the lapsed window: refrozen, said, exit 2, nothing armed.
    const proofPath = join(proofRoot, "proof.json");
    writeFileSync(proofPath, JSON.stringify({ schema: PO_APPROVAL_PROOF_SCHEMA }));
    const stopped = io();
    assert.equal(main(["authorize-by-signature", "--repo", root, "--request-sha256", recorded.requestSha256, "--plan-sha256", plan.planSha256, "--proof", proofPath], stopped), 2);
    assert.match(stopped.stderr, /HGO-EXPIRED: the signing window had closed\. The request was kept and refrozen with the same action: new window until \S+, new planSha256 [a-f0-9]{64}\. The earlier signature stays unusable; the PO signs the new request\./u);
    assert.match(stopped.stderr, /Next: run prepare-for-signature again/u);
    assert.equal(stopped.stdout, "", "nothing was armed or printed as a result");
    // The refrozen request prepares on its new window (the first command's own refreeze is the one the second one uses).
    const again = io();
    assert.equal(main(["prepare-for-signature", "--repo", root, "--request-sha256", recorded.requestSha256], again, { proofDirectory: SYNTHETIC_PROOF_DIRECTORY }), 0, again.stderr);
    const value = JSON.parse(again.stdout);
    assert.equal(value.status, "prepared");
    assert.notEqual(value.planSha256, plan.planSha256, "a new plan: the earlier signature cannot be used on it");
    assert.ok(Date.parse(value.expiresAt) > Date.now(), "a window of its own");
    // A second lapsed request met by prepare-for-signature itself: the command refreezes it, says so, and goes on to the signing command of the new window.
    const second = recordHumanGuardDenial({
      rootDir: root, pluginRoot: PLUGIN_ROOT, toolName: "Write", toolInput: { file_path: "notes.md", content: "lapsed window, prepare" },
      denials: [{ guard: "guard-testpath.mjs", reason: "TP-3: fixture" }], nowMs: past, ttlMs: 2000,
    });
    const secondPlan = planHumanGuardOverride({ rootDir: root, pluginRoot: PLUGIN_ROOT, requestSha256: second.requestSha256, nowMs: past + 500, scriptPath: SCRIPT });
    const prepared = io();
    assert.equal(main(["prepare-for-signature", "--repo", root, "--request-sha256", second.requestSha256], prepared, { proofDirectory: SYNTHETIC_PROOF_DIRECTORY }), 0, prepared.stderr);
    assert.match(prepared.stderr, /HGO-EXPIRED: the signing window had closed\. The request was kept and refrozen with the same action/u);
    assert.match(prepared.stderr, /Sign within \d+ minutes/u, "and then the signing command of the new window, with its window said first");
    assert.notEqual(JSON.parse(prepared.stdout).planSha256, secondPlan.planSha256);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(proofRoot, { recursive: true, force: true });
  }
});

test("SIG-A2 the operator hand-off is one command with no placeholder anywhere, and the import is a separate agent action", () => {
  const root = fixture();
  try {
    const recorded = recordHumanGuardDenial({
      rootDir: root, pluginRoot: PLUGIN_ROOT, toolName: "Write",
      toolInput: { file_path: "notes.md", content: "one operator command" },
      denials: [{ guard: "guard-testpath.mjs", reason: "TP-3: fixture" }],
    });
    const captured = io();
    // G20-16: pinned to a non-WSL host, where the one command is exactly one block; the WSL two-option form is pinned in §3.3 above.
    assert.equal(main(["prepare-for-signature", "--repo", root, "--request-sha256", recorded.requestSha256], captured, { proofDirectory: SYNTHETIC_PROOF_DIRECTORY, hostPlatform: "linux", terminalEnv: {} }), 0, captured.stderr);
    const value = JSON.parse(captured.stdout);
    assert.equal(value.operatorCommandCount, 1);
    assert.equal((captured.stderr.match(/^Step: /gmu) ?? []).length, 1, captured.stderr);
    assert.equal((captured.stderr.match(/\bnode\b|process\.execPath|\.mjs/gu) ?? []).length > 0, true);
    assert.doesNotMatch(`${captured.stdout}\n${captured.stderr}`, /<external-proof\.json>|<[a-z-]+\.json>|<proof/u);
    assert.equal(value.signIntentCommand.executionBoundary, "attended-external-terminal");
    assert.equal(value.authorizeBySignatureCommand.executionBoundary, "local-process");
    assert.equal(value.authorizeBySignatureCommand.mutation, true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("SIG-A3 the agent action carries the same proof path, request, plan and intent digest as the signing command", () => {
  const root = fixture();
  try {
    const recorded = recordHumanGuardDenial({
      rootDir: root, pluginRoot: PLUGIN_ROOT, toolName: "Write",
      toolInput: { file_path: "notes.md", content: "same digests" },
      denials: [{ guard: "guard-testpath.mjs", reason: "TP-3: fixture" }],
    });
    const captured = io();
    assert.equal(main(["prepare-for-signature", "--repo", root, "--request-sha256", recorded.requestSha256], captured, { proofDirectory: SYNTHETIC_PROOF_DIRECTORY }), 0, captured.stderr);
    const value = JSON.parse(captured.stdout);
    const agent = value.authorizeBySignatureCommand.argv;
    const proofFlag = agent.indexOf("--proof");
    assert.equal(agent[proofFlag + 1], value.proofPath);
    assert.equal(agent[agent.indexOf("--request-sha256") + 1], recorded.requestSha256);
    assert.equal(agent[agent.indexOf("--plan-sha256") + 1], value.planSha256);
    const sign = value.signIntentCommand.argv;
    assert.equal(sign[sign.indexOf("--intent-sha256") + 1], value.intentSha256);
    assert.equal(value.proofPath.endsWith(`proof-${value.intentSha256}.json`), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("SIG-A4 a proof inside the repository is still refused, even at the exact path the hand-off would otherwise name", () => {
  const root = fixture();
  try {
    const recorded = recordHumanGuardDenial({
      rootDir: root, pluginRoot: PLUGIN_ROOT, toolName: "Write",
      toolInput: { file_path: "notes.md", content: "in-repository proof" },
      denials: [{ guard: "guard-testpath.mjs", reason: "TP-3: fixture" }],
    });
    const prepared = io();
    assert.equal(main(["prepare-for-signature", "--repo", root, "--request-sha256", recorded.requestSha256], prepared, { proofDirectory: join(root, "scratch") }), 0, prepared.stderr);
    const value = JSON.parse(prepared.stdout);
    mkdirSync(join(root, "scratch"), { recursive: true });
    writeFileSync(value.proofPath, "{}\n");
    const imported = io();
    const status = main(value.authorizeBySignatureCommand.argv.slice(1), imported);
    assert.equal(status, 2);
    assert.match(imported.stderr, /--proof must be supplied outside the repository/u);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("SIG-A5 the operator block stays within 72 columns for a very long key directory, because the path is never in it", () => {
  const root = fixture();
  try {
    const recorded = recordHumanGuardDenial({
      rootDir: root, pluginRoot: PLUGIN_ROOT, toolName: "Write",
      toolInput: { file_path: "notes.md", content: "long path" },
      denials: [{ guard: "guard-testpath.mjs", reason: "TP-3: fixture" }],
    });
    const longDirectory = join(SYNTHETIC_PROOF_DIRECTORY, ...Array.from({ length: 6 }, (_, index) => `a-deliberately-long-directory-segment-${index}`));
    const captured = io();
    assert.equal(main(["prepare-for-signature", "--repo", root, "--request-sha256", recorded.requestSha256], captured, { proofDirectory: longDirectory }), 0, captured.stderr);
    const value = JSON.parse(captured.stdout);
    assert.ok(value.proofPath.length > 150, value.proofPath);
    assert.equal(captured.stderr.trimEnd().split(/\r?\n/u).every((line) => line.length <= 72), true, captured.stderr);
    assert.doesNotMatch(captured.stderr, /\\\n|`\n/u);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("SIG-A7 importing before the signing command has written the proof says so and authorizes nothing", () => {
  const root = fixture();
  try {
    const recorded = recordHumanGuardDenial({
      rootDir: root, pluginRoot: PLUGIN_ROOT, toolName: "Write",
      toolInput: { file_path: "notes.md", content: "proof not yet written" },
      denials: [{ guard: "guard-testpath.mjs", reason: "TP-3: fixture" }],
    });
    const prepared = io();
    assert.equal(main(["prepare-for-signature", "--repo", root, "--request-sha256", recorded.requestSha256], prepared, { proofDirectory: SYNTHETIC_PROOF_DIRECTORY }), 0, prepared.stderr);
    const value = JSON.parse(prepared.stdout);
    const imported = io();
    assert.equal(main(value.authorizeBySignatureCommand.argv.slice(1), imported), 2);
    assert.match(imported.stderr, /--proof file does not exist yet: the signing command has not written it/u);
    assert.equal(imported.stdout, "");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("SIG-A6 without a resolvable key directory no path and no placeholder are invented: the agent command is null", () => {
  const root = fixture();
  try {
    const recorded = recordHumanGuardDenial({
      rootDir: root, pluginRoot: PLUGIN_ROOT, toolName: "Write",
      toolInput: { file_path: "notes.md", content: "unresolved key directory" },
      denials: [{ guard: "guard-testpath.mjs", reason: "TP-3: fixture" }],
    });
    for (const proofDirectory of [undefined, null, "relative/dir", ""]) {
      const captured = io();
      assert.equal(main(["prepare-for-signature", "--repo", root, "--request-sha256", recorded.requestSha256], captured, { proofDirectory }), 0, captured.stderr);
      const value = JSON.parse(captured.stdout);
      assert.equal(value.proofPath, null);
      assert.equal(value.authorizeBySignatureCommand, null);
      assert.doesNotMatch(`${captured.stdout}\n${captured.stderr}`, /<external-proof\.json>/u);
      assert.match(captured.stderr, /Step: sign-intent/u);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("prepare-for-signature validates its flag set like the sibling plan/prepare-authorization subcommands", () => {
  const captured = io();
  const status = main(["prepare-for-signature", "--repo", "/tmp/does-not-matter"], captured);
  assert.equal(status, 2);
  assert.match(captured.stderr, /HGO-USAGE/u);
});

// E16: repair-audit confirms on the real fd 0, so the two repair-audit CLI cases below run main() under a real pty
// (lib/test-hgo-cli-pty-fixture.mjs); PTY_HOST_LIMIT is the typed host-limit skip.
test("prepare-for-signature emits no ceremony material for a recoverable torn audit and repair-audit requires typed attended readback", { skip: PTY_HOST_LIMIT }, () => {
  const root = fixture();
  try {
    const denials = [{ guard: "guard-testpath.mjs", reason: "TP-3: fixture" }];
    recordHumanGuardDenial({
      rootDir: root, pluginRoot: PLUGIN_ROOT, toolName: "Write",
      toolInput: { file_path: "notes.md", content: "old head\n" }, denials,
    });
    const common = git(root, "rev-parse", "--path-format=absolute", "--git-common-dir");
    const base = join(common, "agent-pipeline", "human-guard-overrides");
    const oldHead = readFileSync(join(base, "audit.head.json"));
    const recorded = recordHumanGuardDenial({
      rootDir: root, pluginRoot: PLUGIN_ROOT, toolName: "Write",
      toolInput: { file_path: "notes.md", content: "torn tail\n" }, denials,
    });
    writeFileSync(join(base, "audit.head.json"), oldHead, { mode: 0o600 });

    const preparedIo = io();
    assert.equal(main([
      "prepare-for-signature", "--repo", root, "--request-sha256", recorded.requestSha256,
    ], preparedIo), 2);
    assert.equal(preparedIo.stdout, "");
    assert.match(preparedIo.stderr, /^HGO-AUDIT: .*recoverable torn append/u);
    assert.match(preparedIo.stderr, /repair-audit --repo .* --preimage-sha256 [a-f0-9]{64} --activate/u);
    assert.doesNotMatch(preparedIo.stderr, /sign-intent|authorize-by-signature/u);

    const state = inspectHumanGuardOverrideAudit({ rootDir: root });
    const unattended = io();
    assert.equal(main([
      "repair-audit", "--repo", root, "--preimage-sha256", state.repairPreimageSha256, "--activate",
    ], unattended, { dependencies: { isattyFn: () => false } }), 2);
    assert.match(unattended.stderr, /HGO-AUDIT-REPAIR-NOT-ATTENDED/u);

    const challenge = `HGO-AUDIT-${state.repairPreimageSha256.slice(0, 12).toUpperCase()}`;
    const repairArgv = ["repair-audit", "--repo", root, "--preimage-sha256", state.repairPreimageSha256, "--activate"];
    const mismatchedIo = runMainUnderPty(repairArgv, "approve");
    assert.equal(mismatchedIo.status, 2, mismatchedIo.stderr);
    assert.equal(mismatchedIo.stdout, "");
    assert.match(mismatchedIo.stderr, /HGO-AUDIT-REPAIR-CONFIRMATION-MISMATCH/u);
    assert.equal(inspectHumanGuardOverrideAudit({ rootDir: root }).repairPreimageSha256, state.repairPreimageSha256);

    const repairedIo = runMainUnderPty(repairArgv, challenge);
    assert.equal(repairedIo.status, 0, repairedIo.stderr);
    assert.match(repairedIo.tty, new RegExp(`Repair preimage: ${state.repairPreimageSha256}`, "u"));
    assert.match(repairedIo.tty, new RegExp(`Confirmation: ${challenge}`, "u"));
    assert.equal(JSON.parse(repairedIo.stdout).status, "repaired");

    const headPath = join(base, "audit.head.json");
    const head = JSON.parse(readFileSync(headPath, "utf8"));
    head.mac = "0".repeat(64);
    writeFileSync(headPath, `${JSON.stringify(head)}\n`, { mode: 0o600 });
    const terminalIo = io();
    assert.equal(main([
      "prepare-for-signature", "--repo", root, "--request-sha256", recorded.requestSha256,
    ], terminalIo), 2);
    assert.equal(terminalIo.stdout, "");
    assert.match(terminalIo.stderr, /^HGO-AUDIT:/u);
    assert.doesNotMatch(terminalIo.stderr, /repair-audit|sign-intent|authorize-by-signature/u);
    const terminalRepairIo = io();
    assert.equal(main([
      "repair-audit", "--repo", root, "--preimage-sha256", state.repairPreimageSha256, "--activate",
    ], terminalRepairIo, {
      dependencies: { isattyFn: () => assert.fail("terminal-invalid repair must not prompt") },
    }), 2);
    assert.equal(terminalRepairIo.stdout, "");
    assert.match(terminalRepairIo.stderr, /^HGO-AUDIT:/u);
    assert.doesNotMatch(terminalRepairIo.stderr, /repair-audit/u);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("repair-audit requires the exact flag set and explicit activation", () => {
  for (const args of [
    ["--repo", "/unused", "--preimage-sha256", "0".repeat(64)],
    ["--repo", "/unused", "--activate"],
    ["--repo", "/unused", "--preimage-sha256", "invalid", "--activate"],
    ["--repo", "/unused", "--preimage-sha256", "0".repeat(64), "--unknown", "value", "--activate"],
  ]) {
    const captured = io();
    assert.equal(main(["repair-audit", ...args], captured), 2);
    assert.equal(captured.stdout, "");
    assert.match(captured.stderr, /^HGO-USAGE:/u);
  }
});

// ---------------------------------------------------------------------------------
// T90-T2 (Ruling 125, Critic T90 F1; RED). The CLI's catch (scripts/guard-human-override.mjs
// :576-579) prints only `<code>: <message>`, so the typed recovery of an
// HGO-AUDIT-LOCK-AMBIGUOUS refusal never reaches the human who has to act on it. Ruling 125:
// "the CLI gets the same line from the same helper" as humanGuardRouteUnavailableReason.
//
// Seam. This file already drives the library through `main(argv, io, { dependencies })`; for
// repair-audit those `dependencies` are spread into acquireAuditLock (lib :4511), whose publish
// step calls `dependencies.afterTemporarySyncFn`. A callback that throws makes acquireAuditLock
// fail with exactly the error the test hands it, so a hand-built HGO-AUDIT-LOCK-AMBIGUOUS error
// reaches the CLI's catch with no production change. The fixture is the temp repository of the
// torn-audit test above (a recoverable torn append, so repair-audit gets as far as the lock);
// the live store is never touched.
//
// State: exit code 2, empty stdout and the unchanged first line are green today; the recovery
// line is RED ("stderr carries no recovery line").
//
// ASSUMPTIONS (the fix slice must match them, or the Critic rules and this pin changes):
//   C1. stderr keeps `<code>: <message>\n` as its first line, byte-identical to today.
//   C2. The recovery text is the renderer's third line, produced by the same helper
//       (humanGuardRouteUnavailableReason, host-default platform) and written to stderr after
//       the first line. The substrings pinned first are the ruling's own: the lock path, an
//       attended delete, and the precondition verbatim; equality with the shared helper's
//       line is asserted last.
//   C3. The error is built with the REPOSITORY-RELATIVE lock path. ambiguousAuditLockRefusal
//       emits an absolute one today (lib :2441); that gap belongs to the fix slice (see the
//       renderer pins in lib/human-guard-override.test.mjs, assumption R6).
// ---------------------------------------------------------------------------------
test("repair-audit prints the typed audit-lock recovery on stderr, from the same helper as the shared renderer (T90-T2 RED pin)", { skip: PTY_HOST_LIMIT }, () => {
  const root = fixture();
  try {
    const denials = [{ guard: "guard-testpath.mjs", reason: "TP-3: fixture" }];
    recordHumanGuardDenial({
      rootDir: root, pluginRoot: PLUGIN_ROOT, toolName: "Write",
      toolInput: { file_path: "notes.md", content: "old head\n" }, denials,
    });
    const common = git(root, "rev-parse", "--path-format=absolute", "--git-common-dir");
    const base = join(common, "agent-pipeline", "human-guard-overrides");
    const oldHead = readFileSync(join(base, "audit.head.json"));
    recordHumanGuardDenial({
      rootDir: root, pluginRoot: PLUGIN_ROOT, toolName: "Write",
      toolInput: { file_path: "notes.md", content: "torn tail\n" }, denials,
    });
    writeFileSync(join(base, "audit.head.json"), oldHead, { mode: 0o600 });
    const state = inspectHumanGuardOverrideAudit({ rootDir: root });
    const challenge = `HGO-AUDIT-${state.repairPreimageSha256.slice(0, 12).toUpperCase()}`;

    const lock = ".git/agent-pipeline/human-guard-overrides/audit.lock";
    const message = "audit lock owner state is ambiguous";
    const refusal = new HumanGuardOverrideError("HGO-AUDIT-LOCK-AMBIGUOUS", message);
    refusal.recovery = { files: [lock], command: `rm -- '${lock}'` };

    // E16: the child throws the same refusal from afterTemporarySyncFn; the confirmation is typed on a real pty.
    const captured = runMainUnderPty([
      "repair-audit", "--repo", root, "--preimage-sha256", state.repairPreimageSha256, "--activate",
    ], challenge, { lock, message });
    assert.equal(captured.status, 2, captured.stderr);
    assert.equal(captured.stdout, "");
    assert.ok(captured.stderr.startsWith(`HGO-AUDIT-LOCK-AMBIGUOUS: ${message}\n`),
      `C1: stderr must keep the code and message as its first line, but it is ${JSON.stringify(captured.stderr)}`);

    // RED from here: today stderr is exactly that one line.
    assert.ok(captured.stderr.includes(`'${lock}'`),
      `the typed recovery must reach stderr: expected the lock ${lock} (single-quoted), but stderr is ${JSON.stringify(captured.stderr)}`);
    assert.ok(captured.stderr.includes("only after confirming that no other Pipeline session is running an override ceremony"),
      `stderr must carry the precondition verbatim, but it is ${JSON.stringify(captured.stderr)}`);
    assert.match(captured.stderr, /attended/iu, "stderr must mark the deletion as attended");
    assert.match(captured.stderr, process.platform === "win32" ? /Remove-Item -LiteralPath / : /rm -- /u,
      "stderr must carry the host's delete command, rebuilt from the validated files");

    const shared = humanGuardRouteUnavailableReason("command", { error: refusal }).split("\n")[2];
    assert.ok(typeof shared === "string" && shared.length > 0,
      "the shared renderer must produce the recovery line this CLI is expected to reuse (C2)");
    assert.ok(captured.stderr.includes(shared),
      `C2: the CLI must print the shared renderer's recovery line ${JSON.stringify(shared)}, but stderr is ${JSON.stringify(captured.stderr)}`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

/**
 * PHX-WP-HGO-FAILCLOSED-IMPL-C, design doc §3.6. `refreeze-plan` is a thin CLI
 * wrapper over the already-implemented, already-lib-tested
 * `refreezeHumanGuardOverridePlan()` -- this proves only the CLI wiring: a
 * successful refreeze reaching the library function and printing its exact
 * result, plus a failure code (`HGO-PLAN-ABSENT`) surfacing through the CLI's
 * ordinary exit-code-2 + stderr-code convention.
 */
test("refreeze-plan CLI wiring: a benign drift refreezes successfully and prints the exact §3.6 output shape", () => {
  const root = fixture();
  try {
    const denials = [{ guard: "guard-testpath.mjs", reason: "TP-3: fixture" }];
    const recorded = recordHumanGuardDenial({
      rootDir: root, pluginRoot: PLUGIN_ROOT, toolName: "Write",
      toolInput: { file_path: "notes.md", content: "refreeze cli\n" }, denials,
    });
    assert.equal(recorded.status, "planned");
    const planned = planHumanGuardOverride({ rootDir: root, pluginRoot: PLUGIN_ROOT, requestSha256: recorded.requestSha256, scriptPath: SCRIPT });

    // A benign commit -- changes head/tree only, not fingerprintSha256/policyIdentity.
    writeFileSync(join(root, "refreeze-cli-benign.md"), "benign\n");
    git(root, "add", "refreeze-cli-benign.md");
    git(root, "commit", "-q", "-m", "benign commit before CLI refreeze");

    const captured = io();
    const status = main(["refreeze-plan", "--repo", root, "--request-sha256", recorded.requestSha256], captured);
    assert.equal(status, 0, captured.stderr);
    const value = JSON.parse(captured.stdout);
    assert.equal(value.schema, "pipeline.human-guard-override-refreeze-plan.v1");
    assert.equal(value.status, "refrozen");
    assert.equal(value.root, root);
    assert.equal(value.requestSha256, recorded.requestSha256);
    assert.equal(value.priorPlanSha256, planned.planSha256);
    assert.notEqual(value.planSha256, planned.planSha256);
    assert.equal(value.expiresAt, planned.expiresAt);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("refreeze-plan CLI wiring: HGO-PLAN-ABSENT surfaces through the ordinary exit-code-2 + stderr-code convention", () => {
  const root = fixture();
  try {
    const denials = [{ guard: "guard-testpath.mjs", reason: "TP-3: fixture" }];
    const recorded = recordHumanGuardDenial({
      rootDir: root, pluginRoot: PLUGIN_ROOT, toolName: "Write",
      toolInput: { file_path: "notes.md", content: "refreeze cli absent\n" }, denials,
    });
    assert.equal(recorded.status, "planned");
    // No plan created for this request -- refreeze-plan must only ever
    // overwrite an existing plan, never create the first one.
    const captured = io();
    const status = main(["refreeze-plan", "--repo", root, "--request-sha256", recorded.requestSha256], captured);
    assert.equal(status, 2);
    assert.match(captured.stderr, /HGO-PLAN-ABSENT/u);
    assert.equal(captured.stdout, "");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("refreeze-plan validates its flag set like the sibling plan subcommand", () => {
  const captured = io();
  const status = main(["refreeze-plan", "--repo", "/tmp/does-not-matter"], captured);
  assert.equal(status, 2);
  assert.match(captured.stderr, /HGO-USAGE/u);
});

// W3-R2-HGO-SWEEP-ALL-C1 (AC-160): a refusal that offers no human override route seeds no request, and
// sweep-requests --all removes every eligible expired request in one invocation.
function hgoRequestsDir(root) {
  return join(realpathSync(root), ".git", "agent-pipeline", "human-guard-overrides", "requests");
}

function seedRetiredRequests(root, count, expiresAt = "2026-08-31T10:00:00.000Z") {
  const physical = realpathSync(root), dir = hgoRequestsDir(root), names = [];
  const digest = (value) => createHash("sha256").update(canonical(value)).digest("hex");
  for (let n = 0; n < count; n++) {
    const retired = { schema: "pipeline.human-guard-override-request.v2", root: physical, commandClass: `retired-${n}`,
      mode: "standard", authorSourceRoot: null, expiresAt };
    const name = digest(retired);
    writeFileSync(join(dir, `${name}.json`), JSON.stringify(retired), { mode: 0o600 });
    names.push(name);
  }
  return names;
}

function seedOverridableDenial(root, content) {
  return recordHumanGuardDenial({ rootDir: root, pluginRoot: PLUGIN_ROOT, toolName: "Write",
    toolInput: { file_path: "notes.md", content }, denials: [{ guard: "guard-lifecycle-ready.mjs", reason: "GUARD-DEVPLAN-SHELL" }], nowMs: Date.now() });
}

test("AC-160: a read-grammar refusal (GUARD-READ-COMMAND-UNSUPPORTED) seeds no override request; an overridable refusal seeds exactly one", () => {
  const root = fixture();
  try {
    const seeded = seedOverridableDenial(root, "AC-160 overridable\n");
    assert.equal(typeof seeded.requestSha256, "string", JSON.stringify(seeded));
    const dir = hgoRequestsDir(root);
    assert.equal(readdirSync(dir).length, 1, "an overridable refusal seeds exactly one request");
    for (const code of ["GUARD-READ-COMMAND-UNSUPPORTED"]) {
      // The real denial reason shape the hook hands to recordHumanGuardDenial (mirrors the live input).
      const reason = `BLOCKED (guard-lifecycle-ready, plugin pipeline-core): ${code}: The command is outside the closed Pipeline shell grammar.`;
      const outcome = recordHumanGuardDenial({ rootDir: root, pluginRoot: PLUGIN_ROOT, toolName: "Bash",
        toolInput: { command: "rg -rn needle probe.txt" }, denials: [{ guard: "guard-lifecycle-ready.mjs", reason }], nowMs: Date.now() });
      assert.equal(outcome.status, "non-liftable-recovery-required", `${code}: ${JSON.stringify(outcome)}`);
      assert.equal(outcome.requestSha256, undefined, `${code}: ${JSON.stringify(outcome)}`);
      assert.equal(readdirSync(dir).length, 1, `${code} wrote no request file`);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("AC-160: sweep-requests --all removes every eligible expired request in one invocation and reports aggregate counts", () => {
  const root = fixture();
  try {
    const live = seedOverridableDenial(root, "AC-160 live request\n");
    seedRetiredRequests(root, 150);
    const dir = hgoRequestsDir(root);
    assert.equal(readdirSync(dir).length, 151);
    const out = io();
    assert.equal(main(["sweep-requests", "--repo", root, "--all"], out), 0, out.stderr);
    const result = JSON.parse(out.stdout);
    assert.equal(result.removed, 150, out.stdout);
    assert.equal(result.remainingEligible, 0, out.stdout);
    assert.equal(result.retained, 1, out.stdout);
    assert.equal(result.runs, 3, "150 expired requests take three publications of at most 61");
    assert.deepEqual(readdirSync(dir), [`${live.requestSha256}.json`], "the live unexpired request is never removed");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("AC-160: sweep-requests without --all keeps its bounded single-batch behaviour, and --all must be the trailing flag only", () => {
  const root = fixture();
  try {
    seedOverridableDenial(root, "AC-160 bounded seed\n");
    seedRetiredRequests(root, 70);
    const out = io();
    assert.equal(main(["sweep-requests", "--repo", root], out), 0, out.stderr);
    const result = JSON.parse(out.stdout);
    assert.equal(result.removed, 61, out.stdout);
    assert.equal(result.remainingEligible, 9, out.stdout);
    const bad = io();
    assert.notEqual(main(["sweep-requests", "--all", "--repo", root], bad), 0, "a non-trailing --all is a usage error");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("AC-160: sweep-requests --all keeps a request an armed capability names", () => {
  const root = fixture();
  try {
    seedOverridableDenial(root, "AC-160 armed seed\n");
    const [held] = seedRetiredRequests(root, 70);
    const base = join(realpathSync(root), ".git", "agent-pipeline", "human-guard-overrides");
    writeFileSync(join(base, "capabilities", `${"c".repeat(64)}.json`), JSON.stringify({ schema: "pipeline.human-guard-override-capability.v2",
      status: "armed", requestSha256: held, expiresAt: "2026-08-31T10:00:00.000Z" }), { mode: 0o600 });
    const out = io();
    assert.equal(main(["sweep-requests", "--repo", root, "--all"], out), 0, out.stderr);
    const result = JSON.parse(out.stdout);
    assert.equal(result.removed, 69, out.stdout);
    assert.equal(existsSync(join(hgoRequestsDir(root), `${held}.json`)), true, "a request named by an armed capability stays");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("AC-160: the namespace-full refusal names the one-shot sweep-requests --all repair", () => {
  const root = fixture();
  try {
    seedOverridableDenial(root, "AC-160 namespace seed\n");
    seedRetiredRequests(root, 3100);
    assert.throws(() => seedOverridableDenial(root, "AC-160 one more\n"),
      (error) => /HGO-REQUEST-NAMESPACE-FULL|override request namespace holds/u.test(String(error?.code ?? "") + String(error?.message))
        && /sweep-requests --repo <absolute-root> --all/u.test(String(error?.message)));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("C115: sweep-requests --all sweeps expired v3 and retired v2 requests from linked worktrees and Windows/POSIX paths, and still rejects malformed relative roots", () => {
  const root = fixture();
  const wtRoot = mkdtempSync(join(tmpdir(), "hgo-wt-"));
  try {
    rmSync(wtRoot, { recursive: true, force: true });
    const addWt = spawnSync("git", ["worktree", "add", "--detach", wtRoot, "HEAD"], { cwd: root, encoding: "utf8" });
    assert.equal(addWt.status, 0, addWt.stderr);
    // Live primary request stays; expired v3 worktree request & expired v2 cross-OS/worktree requests must be swept.
    const live = seedOverridableDenial(root, "C115 live primary\n");
    const wtExpired = recordHumanGuardDenial({
      rootDir: wtRoot, pluginRoot: PLUGIN_ROOT, toolName: "Write",
      toolInput: { file_path: "wt-note.md", content: "C115 wt expired\n" },
      denials: [{ guard: "guard-lifecycle-ready.mjs", reason: "GUARD-DEVPLAN-SHELL" }],
      nowMs: Date.now() - 86400000, ttlMs: 60000,
    });
    assert.equal(wtExpired.status, "planned");
    // Delete the worktree before sweeping to mirror real post-subagent lifecycle.
    const rmWt = spawnSync("git", ["worktree", "remove", "--force", wtRoot], { cwd: root, encoding: "utf8" });
    assert.equal(rmWt.status, 0, rmWt.stderr);
    const dir = hgoRequestsDir(root);
    const digest = (value) => createHash("sha256").update(canonical(value)).digest("hex");
    const retiredWin = {
      schema: "pipeline.human-guard-override-request.v2",
      root: "C:\\Users\\po\\worktree-old",
      commandClass: "retired-win-wt",
      mode: "standard",
      authorSourceRoot: null,
      expiresAt: "2026-08-31T10:00:00.000Z",
    };
    const retiredWinSha = digest(retiredWin);
    writeFileSync(join(dir, `${retiredWinSha}.json`), JSON.stringify(retiredWin), { mode: 0o600 });
    const out = io();
    assert.equal(main(["sweep-requests", "--repo", root, "--all"], out), 0, out.stderr);
    const result = JSON.parse(out.stdout);
    assert.equal(result.status, "swept", out.stdout);
    assert.equal(result.removed, 2, out.stdout);
    assert.equal(result.retained, 1, out.stdout);
    assert.deepEqual(readdirSync(dir), [`${live.requestSha256}.json`]);

    // A malformed relative root in a v3 request still fails closed with HGO-SWEEP-REQUEST.
    const rawLive = JSON.parse(readFileSync(join(dir, `${live.requestSha256}.json`), "utf8"));
    const malformed = { ...rawLive, root: "relative/not-canonical", expiresAt: "2026-08-31T10:00:00.000Z" };
    const malformedSha = digest(malformed);
    writeFileSync(join(dir, `${malformedSha}.json`), JSON.stringify(malformed), { mode: 0o600 });
    const bad = io();
    assert.notEqual(main(["sweep-requests", "--repo", root, "--all"], bad), 0);
    assert.match(bad.stderr, /HGO-SWEEP-REQUEST/u);
  } finally {
    rmSync(wtRoot, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

test("C115: humanGuardRouteUnavailableReason surfaces the sweep-requests --all repair on HGO-REQUEST-NAMESPACE-FULL", () => {
  const err = new HumanGuardOverrideError("HGO-REQUEST-NAMESPACE-FULL", "namespace holds 3072 requests");
  const text = humanGuardRouteUnavailableReason("command", { error: err });
  assert.match(text, /code=HGO-REQUEST-NAMESPACE-FULL/u);
  assert.match(text, /Repair:.*sweep-requests --repo <absolute-root> --all/u);
});
