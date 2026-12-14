#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
// Regression pin (CX-12d, AC-264): local-only close -> repository-mode-promote -> push-threat-model -> release Verify carry-forward.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { prepareConsumerVerify } from "../consumer-verify.mjs";
import { registerGenericCriticBatch } from "../critic-generic-batch.mjs";
import { buildRootProjectCalibrationIdentity } from "../project-calibration-identity.mjs";
import { canonicalJson } from "../../scripts/critic-packet-preflight.mjs";
import { admitSessionCriticReview, finalizeSessionCriticReview } from "../../scripts/session-critic-finalizer.mjs";
import { produceVerifyEvidence } from "../../scripts/verify-evidence-producer.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPTS_DIR = resolve(HERE, "../../scripts");
const PROMOTE_SCRIPT = join(SCRIPTS_DIR, "repository-mode-promote.mjs");
const VERIFY_SCRIPT = join(SCRIPTS_DIR, "verify-evidence-producer.mjs");

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

function cleanEnv(root, extra = {}) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.startsWith("GIT_")) delete env[key];
  }
  env.GIT_CEILING_DIRECTORIES = dirname(root);
  return { ...env, ...extra };
}

function runGit(root, args) {
  const res = spawnSync("git", ["-C", root, ...args], { encoding: "utf8", env: cleanEnv(root) });
  assert.equal(res.status, 0, `git ${args.join(" ")} failed: ${res.stderr}`);
  return String(res.stdout ?? "").trim();
}

function commitPaths(root, paths, message) {
  runGit(root, ["add", "--", ...paths]);
  runGit(root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", message]);
  return runGit(root, ["rev-parse", "HEAD"]);
}

function writeFile(root, relPath, content) {
  const target = join(root, relPath);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
}

async function setupClosedPromotedRepo(t) {
  const root = mkdtempSync(join(tmpdir(), "c106-carry-pin-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));

  const featureId = "c106-feat";
  const taskId = "c106-task-1";
  const packetId = "a".repeat(32);

  runGit(root, ["init", "-q", "--initial-branch=main"]);
  runGit(root, ["remote", "add", "origin", "https://example.invalid/c106-carry-pin.git"]);

  const identity = buildRootProjectCalibrationIdentity({ rootDir: root });
  const calibration = {
    project: basename(root),
    projectIdentity: { schema: identity.schema, kind: identity.kind, rootSha256: identity.rootSha256 },
    repositoryMode: "local-only",
    verify: "node -e \"process.exit(0)\"",
  };
  const calibrationText = `${JSON.stringify(calibration, null, 2)}\n`;
  writeFile(root, "project/pipeline.json", calibrationText);
  writeFile(root, ".claude/pipeline.json", calibrationText);
  writeFile(root, ".gitignore", "/evidence/critic-candidate.json\n/evidence/dispatch-record-*.json\n/evidence/security-latest*\n/evidence/verify-*.json\n");
  writeFile(root, "src/app.mjs", "export const version = 1;\n");
  writeFile(root, "docs/state.md", "# State\n\nIn progress.\n");
  writeFile(root, "project/pipeline-state.json", `${JSON.stringify({ schema: "pipeline.state.v0", activeFeature: { id: featureId, phase: "implementation" } }, null, 2)}\n`);
  writeFile(root, "specs/spec.md", "# Spec\nAC-1 AC-2\n");
  writeFile(root, "specs/review-unit.json", `${JSON.stringify({
    schema: "pipeline.critic-review-unit.v1",
    kind: "related-fixes",
    purpose: "CX-12d carry-forward E2E pin",
    specPath: "specs/spec.md",
    logicalWorkIds: ["AC-1", "AC-2"],
    criterionIds: ["AC-1", "AC-2"],
    deliveryBoundary: { mainRef: "refs/heads/main" },
    singletonRationale: null,
  }, null, 2)}\n`);
  writeFile(root, `specs/${featureId}/lifecycle.json`, `${JSON.stringify({
    schema: "pipeline.feature-package.v1",
    feature: { id: featureId, rigor: 1 },
    state: "approved",
    artifacts: [],
  }, null, 2)}\n`);
  prepareConsumerVerify({ rootDir: root });

  const baseCommit = commitPaths(root, [
    "project/pipeline.json",
    ".claude/pipeline.json",
    ".gitignore",
    "src/app.mjs",
    "docs/state.md",
    "project/pipeline-state.json",
    `specs/spec.md`,
    `specs/review-unit.json`,
    `specs/${featureId}/lifecycle.json`,
    "project/consumer-verify.mjs",
  ], "chore: initial local-only project");

  writeFile(root, ".claude/pipeline.yaml", "schema: pipeline.manifest.v0\n");
  writeFile(root, "src/app.mjs", "export const version = 2;\n");
  writeFile(root, "specs/spec.md", "# Spec\nAC-1 AC-2\nreviewed\n");
  const authoredCommit = commitPaths(root, [".claude/pipeline.yaml", "src/app.mjs", "specs/spec.md"], "feat(app): implement c106-feat");

  const dispatchRecordBytes = `${JSON.stringify({
    schema: "pipeline.dispatch-record.v3",
    taskId,
    agentType: "goldfish-implementor",
    model: "gpt-5.6-luna",
    effort: "medium",
    rulesetSha: "b7797309cf6abe175fd52b0a8749d82b43714ea0",
    dispatcher: "elephant",
    outcome: "completed",
    commits: [authoredCommit],
    candidateCommit: authoredCommit,
    resultSha256: "a".repeat(64),
    log: [{ phase: "implement", toolUseCount: 1 }],
    report: { text: "done", changedFiles: [".claude/pipeline.yaml", "src/app.mjs", "specs/spec.md"] },
    criticRequired: {
      schema: "pipeline.critic-required-decision.v1",
      trigger: {
        schema: "pipeline.critic-trigger-input.v1",
        rigorLevel: 2,
        riskClass: "high",
        riskFlag: true,
        diff: { mechanical: false, architecture: false, guardrails: true, security: false },
      },
      appliedRow: "T1",
    },
  }, null, 2)}\n`;
  writeFile(root, `evidence/dispatch-record-${taskId}.json`, dispatchRecordBytes);
  const reviewedCommit = authoredCommit;

  await produceVerifyEvidence({ rootDir: root, outPath: "evidence/critic-candidate.json", mode: "critic", base: baseCommit });
  const controlRoot = join(root, ".git", "agent-pipeline", "critic-packets");
  mkdirSync(controlRoot, { recursive: true, mode: 0o700 });
  chmodSync(join(root, ".git", "agent-pipeline"), 0o700);
  chmodSync(controlRoot, 0o700);

  const batch = registerGenericCriticBatch({
    repoRoot: root,
    controlRoot,
    declaration: {
      taskId,
      baseCommit,
      candidateCommit: reviewedCommit,
      logicalWorkIds: ["AC-1", "AC-2"],
      specPath: "specs/spec.md",
      guardrailPaths: [".claude/pipeline.yaml"],
      signedQualityImportAnchor: null,
      reviewUnitPath: "specs/review-unit.json",
    },
  });
  const review = {
    preflightInput: {
      root,
      base: baseCommit,
      candidate: reviewedCommit,
      specPath: "specs/spec.md",
      guardrailPaths: [".claude/pipeline.yaml"],
      evidencePaths: ["evidence/critic-candidate.json"],
      priorCriticEvidencePath: null,
    },
    taskId,
    projectId: "fixture",
    sessionId: "cx12d-review-session",
    packetId,
    genericBatchRef: { ...batch.batchRef, memberSha256: batch.memberSha256 },
    route: { routeId: "session-critic", runner: "codex", adapter: "session-functional-equivalent", provider: "openai", modelTier: "higher-capability", effortTier: "xhigh" },
    verdict: { findings: [], deliberately_not_flagged: ["pin"], trajectory_verdict: "consistent", trajectory_evidence: "pin", briefing_violations: [], pass: true },
  };
  admitSessionCriticReview(review);
  const finalized = finalizeSessionCriticReview({ ...review, allowCallerAuthoredFallback: true });

  // (a) Closed feature in local-only mode: disposition addendum commit + close commit + passed Critic/Verify lifecycle receipt.
  const evidencePath = `evidence/critic-disposition-evidence-${taskId}.md`;
  const evidenceText = "# Critic Disposition\n\nPassed with zero findings.\n";
  writeFile(root, evidencePath, evidenceText);
  writeFile(root, `evidence/dispatch-critic-addendum-${taskId}.json`, `${JSON.stringify({
    schema: "pipeline.critic-disposition-addendum.v1",
    recordPath: `evidence/dispatch-record-${taskId}.json`,
    recordSha256: sha256(dispatchRecordBytes),
    taskId,
    candidateCommit: authoredCommit,
    reviewCandidateCommit: reviewedCommit,
    criticEvidence: {
      schema: "pipeline.critic-evidence-reference.v1",
      taskId,
      candidateCommit: authoredCommit,
      path: evidencePath,
      sha256: sha256(evidenceText),
    },
    criticPacketId: packetId,
    criticReceiptSha256: sha256(canonicalJson(finalized.receipt)),
  }, null, 2)}\n`);
  commitPaths(root, [evidencePath, `evidence/dispatch-critic-addendum-${taskId}.json`], "chore(critic): commit disposition addendum");

  writeFile(root, "telemetry/costs.md", "| feature | tokens |\n| --- | --- |\n| c106-feat | 100 |\n");
  writeFile(root, "docs/state.md", "# State\n\nClosed c106-feat.\n");
  writeFile(root, "project/pipeline-state.json", `${JSON.stringify({ schema: "pipeline.state.v0", activeFeature: null, closedFeatures: [{ id: featureId }] }, null, 2)}\n`);
  writeFile(root, `specs/${featureId}/lifecycle.json`, `${JSON.stringify({
    schema: "pipeline.feature-package.v1",
    feature: { id: featureId, rigor: 1 },
    state: "closed",
    artifacts: [],
  }, null, 2)}\n`);
  writeFile(root, `specs/${featureId}/result.md`, "# Result\n\nClosed.\n");
  commitPaths(root, [
    "telemetry/costs.md",
    "docs/state.md",
    "project/pipeline-state.json",
    `specs/${featureId}/lifecycle.json`,
    `specs/${featureId}/result.md`,
  ], "chore(close): close c106-feat");

  const closeVerify = await produceVerifyEvidence({
    rootDir: root,
    mode: "candidate",
    outPath: "evidence/verify-latest.json",
    criticPacketId: packetId,
    criticEvidenceFeatureId: featureId,
  });
  assert.equal(closeVerify.status, "passed");
  assert.equal(existsSync(closeVerify.criticLifecycle.path), true, "passed Critic/Verify lifecycle receipt exists");

  // (b) Promote local-only -> remote-tracked via repository-mode-promote.mjs and commit that change.
  const promoted = spawnSync(process.execPath, [PROMOTE_SCRIPT, "--root", root, "--to", "remote-tracked"], { encoding: "utf8", env: cleanEnv(root) });
  assert.equal(promoted.status, 0, promoted.stderr);
  assert.equal(JSON.parse(promoted.stdout).status, "promoted");
  commitPaths(root, ["project/pipeline.json", ".claude/pipeline.json"], "chore(pipeline): promote repositoryMode to remote-tracked");

  // (c) Commit project/push-threat-model.md.
  writeFile(root, "project/push-threat-model.md", "# Push Threat Model\n\nRelease verification boundary.\n");
  commitPaths(root, ["project/push-threat-model.md"], "docs(push): commit push threat model");

  return { root, featureId, packetId };
}

test("CX-12d: local-only close with telemetry/costs.md, addenda, promote to remote-tracked, and push-threat-model passes --mode release carry-forward", async (t) => {
  const { root, featureId, packetId } = await setupClosedPromotedRepo(t);

  // (d) Run verify-evidence-producer.mjs --mode release --out evidence/verify-release.json.
  const releaseRun = spawnSync(
    process.execPath,
    [VERIFY_SCRIPT, "--root", root, "--mode", "release", "--out", "evidence/verify-release.json", "--critic-packet-id", packetId, "--critic-evidence-feature-id", featureId],
    { encoding: "utf8", env: cleanEnv(root) },
  );
  assert.equal(releaseRun.status, 0, `release verify failed: ${releaseRun.stderr}`);
  assert.equal(releaseRun.stderr.includes("VEP-CVL-CARRY-CONTENT-CHANGED"), false, releaseRun.stderr);
  const releaseEvidence = JSON.parse(readFileSync(join(root, "evidence/verify-release.json"), "utf8"));
  assert.equal(releaseEvidence.exitCode, 0);
  assert.equal(releaseEvidence.selection.mode, "release");
});

test("CX-12d: post-close product source edit refuses --mode release carry-forward (fail-closed)", async (t) => {
  const { root, featureId, packetId } = await setupClosedPromotedRepo(t);

  // (e) Negative control: modifying a product source file after close refuses carry-forward (fail-closed).
  writeFile(root, "src/app.mjs", "export const version = 3;\n");
  commitPaths(root, ["src/app.mjs"], "feat(app): unreviewed post-close source edit");
  const refusedRun = spawnSync(
    process.execPath,
    [VERIFY_SCRIPT, "--root", root, "--mode", "release", "--out", "evidence/verify-release-neg.json", "--critic-packet-id", packetId, "--critic-evidence-feature-id", featureId],
    { encoding: "utf8", env: cleanEnv(root) },
  );
  assert.notEqual(refusedRun.status, 0, "post-close product edit must refuse release carry-forward");
  assert.match(refusedRun.stderr, /VEP-CVL-CARRY-CONTENT-CHANGED/u);
});
