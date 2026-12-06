#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, devNull } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  CriticPacketError,
  SESSION_PACKET_BINDING_SCHEMA,
  claimCandidatePacket,
  cleanupCandidatePacket,
  consumeCandidatePacket,
  inspectCandidatePacket,
  inspectClaimedCandidatePacket,
  normalizePacketPath,
  inspectClaimedSessionAdmission,
  prepareCandidatePacket,
  publishClaimedSessionAdmission,
  readConsumedCandidateReceipt,
  recordCandidateResult,
} from "./critic-packet-preflight.mjs";
import { createLocalDispatchEvidenceBinding } from "./check-critic-skip-coverage.mjs";
import { runAttestedRequest } from "./dispatch-record-write.mjs";
import { projectCriticReviewEconomy, sha256Canonical } from "../lib/review-economy.mjs";
import { diagnosticEvidenceLocation, diagnosticPath } from "../lib/critic-diagnostic-evidence.mjs";
import { produceCriticDiagnostic } from "../lib/critic-diagnostic-producer.mjs";
import { hardenWindowsPrivateDirectory } from "../lib/windows-private-state.mjs";
import { compileCriticReviewLineage } from "../lib/critic-review-lineage.mjs";
import { isSuccessfulSpawn } from "../lib/successful-spawn.mjs";
import { registerTestCaseCompletion } from "../lib/test-case-completion.mjs";

const cases = [];
const injectedFailure = process.env.PIPELINE_CPP_TEST_INJECT_FAILURE ?? "";
const selfProbeChild = process.env.PIPELINE_CPP_TEST_SELF_PROBE_CHILD === "1";
function check(name, run) {
  const id = `CPP${String(cases.length + 1).padStart(2, "0")}`;
  cases.push({
    id,
    name,
    run() {
      if (injectedFailure === id) {
        assert.fail("intentional candidate packet case-completion failure");
      }
      return run();
    },
  });
}
function git(root, args) {
  const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf8", env: { LANG: "C", LC_ALL: "C", PATH: process.env.PATH ?? "" } });
  assert.equal(isSuccessfulSpawn(result), true, `git ${args.join(" ")}: ${String(result.stderr)}`);
  return String(result.stdout).trim();
}
function fixture(extraCandidateFiles = []) {
  const root = mkdtempSync(join(tmpdir(), "cpp-test-"));
  git(root, ["init", "--quiet"]);
  git(root, ["config", "user.email", "pipeline@example.invalid"]);
  git(root, ["config", "user.name", "Pipeline Test"]);
  mkdirSync(join(root, "specs"));
  writeFileSync(join(root, "specs", "review.md"), "base\n");
  git(root, ["add", "."]);
  git(root, ["commit", "--quiet", "-m", "base"]);
  const base = git(root, ["rev-parse", "HEAD"]);
  writeFileSync(join(root, "specs", "review.md"), "candidate\n");
  mkdirSync(join(root, "roles"));
  writeFileSync(join(root, "roles", "critic.md"), "critic contract\n");
  for (const entry of extraCandidateFiles) {
    const [extra, content = "added\n"] = Array.isArray(entry) ? entry : [entry];
    mkdirSync(dirname(join(root, extra)), { recursive: true });
    writeFileSync(join(root, extra), content);
  }
  git(root, ["add", "."]);
  git(root, ["commit", "--quiet", "-m", "candidate"]);
  const candidate = git(root, ["rev-parse", "HEAD"]);
  mkdirSync(join(root, "evidence"));
  writeFileSync(join(root, "evidence", "dispatch-record-batman-b1.json"), `${JSON.stringify({
    schema: "pipeline.dispatch-record.v4", taskId: "batman-b1", agentType: "goldfish-implementor", model: "claude-sonnet-5", effort: "medium",
    rulesetSha: "0.6.2+local", dispatcher: "Elephant", candidateCommit: candidate, resultSha256: null,
    outcome: "in-progress", outcomeClassification: { schema: "pipeline.dispatch-outcome-classification.v1", kind: "authored-commit" },
    commits: [], log: [], report: null,
    criticRequired: { schema: "pipeline.critic-required-decision.v1", trigger: { schema: "pipeline.critic-trigger-input.v1", rigorLevel: 2, riskClass: "low", riskFlag: false, diff: { mechanical: false, architecture: false, guardrails: false, security: false } }, appliedRow: "T3" },
  })}\n`);
  const common = git(root, ["rev-parse", "--git-common-dir"]);
  const control = join(root, common, "agent-pipeline", "critic-packets");
  mkdirSync(control, { recursive: true, mode: 0o700 });
  chmodSync(join(root, common, "agent-pipeline"), 0o700);
  chmodSync(control, 0o700);
  if (process.platform === "win32") {
    hardenWindowsPrivateDirectory(join(root, common, "agent-pipeline"));
    hardenWindowsPrivateDirectory(control);
  }
  return { root, control, base, candidate };
}
function options(f, packetId = "1".repeat(32)) {
  return {
    repoRoot: f.root,
    controlRoot: f.control,
    packetId,
    taskId: "batman-b1",
    projectId: "pipeline",
    baseCommit: f.base,
    candidateCommit: f.candidate,
    rulesetOid: f.candidate,
    trigger: "T1",
    route: {
      routeId: "critic-codex",
      runner: "codex",
      adapter: "codex-functional-equivalent",
      provider: "openai",
      modelTier: "review",
      effortTier: "xhigh",
      assurance: "functional-equivalent-read-only; OS isolation not asserted",
      projectionDigest: "a".repeat(64),
    },
    references: [{ kind: "spec", path: "specs/review.md" }],
  };
}
function expectCode(code) {
  return (error) => error instanceof CriticPacketError && error.code === code;
}

check("CPP00 requires one exact current dispatch record before any packet checkout is created", () => {
  const f = fixture();
  rmSync(join(f.root, "evidence", "dispatch-record-batman-b1.json"));
  assert.throws(() => prepareCandidatePacket(options(f)), expectCode("CPP-REVIEW-ADMISSION"));
  assert.equal(existsSync(join(f.control, "1".repeat(32))), false);
});
function lineage(packet, reviewId = "nova-a5-review") {
  return compileCriticReviewLineage({
    packet,
    reviewId,
    parent: null,
    packages: [{
      id: "nova-a5",
      subjectSha256: "a".repeat(64),
      changedPaths: [...packet.diffPaths],
      integrationEdges: ["critic-packet-claim"],
    }],
    coverage: {
      changedPaths: [...packet.diffPaths],
      acceptanceIds: ["NVA-A54-1"],
      integrationEdges: ["critic-packet-claim"],
      complete: false,
      receiptSha256: null,
    },
    lane: {
      laneId: "independent-critic",
      contextSha256: "c".repeat(64),
      evidenceSha256: "b".repeat(64),
    },
    verdict: { status: "pending", schemaValid: false, resultSha256: null, failure: null },
    findings: [],
    correction: null,
    invalidation: { kind: "none", reason: null, evidenceSha256: null },
    reviewAttempt: { round: 1, correctionCommits: 0, requestedMode: "full" },
  });
}
function claimInput(prepared, claimantNonce) {
  return {
    controlRoot: prepared.packetDir.slice(0, -prepared.packet.packetId.length - 1),
    packetId: prepared.packet.packetId,
    adapter: prepared.packet.route.adapter,
    claimantNonce,
    lineage: lineage(prepared.packet),
  };
}

check("prepares a canonical no-remote packet with sorted diff and explicit empty governance", () => {
  const f = fixture();
  try {
    // C58: a failure after mkdirSync(packetDir) and before state.json publication must remove the
    // half-built packet directory so retrying the same packetId does not hit an orphan ENOENT/EEXIST.
    const badOpts = { ...options(f), references: [{ kind: "spec", path: "specs/does-not-exist.md" }] };
    assert.throws(() => prepareCandidatePacket(badOpts, { now: new Date("2026-07-18T12:00:00.000Z"), nonce: () => Buffer.alloc(32, 7) }), expectCode("CPP-REFERENCE"));
    assert.equal(existsSync(join(f.control, badOpts.packetId)), false, "failed prepareCandidatePacket cleans up its half-built packet directory");
    const result = prepareCandidatePacket(options(f), { now: new Date("2026-07-18T12:00:00.000Z"), nonce: () => Buffer.alloc(32, 7) });
    assert.equal(result.code, "CPP-PREPARED");
    assert.deepEqual(result.packet.diffPaths, ["roles/critic.md", "specs/review.md"]);
    assert.deepEqual(result.packet.governance, { schema: "pipeline.critic-packet-governance.v1", governance: null, required: [{ path: "roles/critic.md", candidateBlobOid: git(f.root, ["rev-parse", "HEAD:roles/critic.md"]), reasons: ["changed-role"] }] });
    assert.equal(git(result.packet.checkout.realPath, ["remote"]), "");
    assert.equal(git(result.packet.checkout.realPath, ["status", "--porcelain=v1", "--untracked-files=all"]), "");
    assert.match(readFileSync(join(result.packet.checkout.realPath, result.packet.diff.path), "utf8"), /^diff --git /u);
    assert.equal(result.packet.diff.base, f.base);
    assert.equal(readFileSync(join(result.packetDir, "packet.json"), "utf8").endsWith("\n"), true);
    const checkoutSource = readFileSync(new URL("../lib/critic-packet-checkout.mjs", import.meta.url), "utf8");
    assert.match(checkoutSource, /GIT_LFS_SKIP_SMUDGE:\s*"1"/u, "packet Git skips LFS smudge in disposable Critic checkouts");
    assert.match(checkoutSource, /timeout\s*=\s*60_000/u, "packet Git default timeout allows large/Windows checkouts");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

check("binds an ordinary session preflight explicitly without changing legacy packets", () => {
  const f = fixture();
  try {
    const legacy = prepareCandidatePacket(options(f, "8".repeat(32)), { now: new Date("2026-07-18T12:00:00.000Z"), nonce: () => Buffer.alloc(32, 16) });
    assert.equal(Object.hasOwn(legacy.packet.request, "sessionBinding"), false);
    const boundOptions = options(f, "9".repeat(32));
    boundOptions.sessionBinding = {
      schema: SESSION_PACKET_BINDING_SCHEMA,
      sessionId: "session-critic-1",
      preflightSha256: "f".repeat(64),
      assurance: "functional-equivalent-read-only; OS isolation not asserted",
      freshContext: true,
      historyInherited: false,
      mayDelegate: false,
    };
    const bound = prepareCandidatePacket(boundOptions, { now: new Date("2026-07-18T12:00:00.000Z"), nonce: () => Buffer.alloc(32, 17) });
    assert.deepEqual(bound.packet.request.sessionBinding, boundOptions.sessionBinding);
    const invalid = options(f, "a".repeat(32));
    invalid.sessionBinding = { ...boundOptions.sessionBinding, assurance: "runner-native" };
    assert.throws(() => prepareCandidatePacket(invalid), expectCode("CPP-SESSION-BINDING"));
    const mismatched = options(f, "b".repeat(32));
    mismatched.sessionBinding = { ...boundOptions.sessionBinding, modelRole: {
      schema: "pipeline.session-critic-model-role.v1", runner: mismatched.route.runner,
      taskRoute: "duty.critic_normal", modelId: "different-model",
      effort: mismatched.route.effortTier, readbackSha256: "a".repeat(64), receiptSha256: "b".repeat(64),
    } };
    assert.throws(() => prepareCandidatePacket(mismatched), expectCode("CPP-SESSION-BINDING"));
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

check("claims once, records once, consumes once and capability-cleans only its checkout", () => {
  const f = fixture();
  try {
    const prepared = prepareCandidatePacket(options(f, "2".repeat(32)), { now: new Date("2026-07-18T12:00:00.000Z"), nonce: () => Buffer.alloc(32, 8) });
    const claim = claimCandidatePacket(claimInput(prepared, "b".repeat(64)), { now: new Date("2026-07-18T12:01:00.000Z") });
    assert.equal(claim.code, "CPP-CLAIMED");
    assert.deepEqual(inspectClaimedCandidatePacket({ controlRoot: f.control, packetId: prepared.packet.packetId }, { now: new Date("2026-07-18T12:01:00.000Z") }).claim, claim.claim);
    assert.throws(() => claimCandidatePacket({ controlRoot: f.control, packetId: prepared.packet.packetId, adapter: prepared.packet.route.adapter, claimantNonce: "c".repeat(64) }, { now: new Date("2026-07-18T12:01:01.000Z") }), expectCode("CPP-CLAIM"));
    const result = recordCandidateResult({ controlRoot: f.control, packetId: prepared.packet.packetId, result: { verdict: "pass" } }, { now: new Date("2026-07-18T12:02:00.000Z") });
    assert.equal(result.replay, false);
    assert.throws(() => inspectClaimedCandidatePacket({ controlRoot: f.control, packetId: prepared.packet.packetId }, { now: new Date("2026-07-18T12:02:00.000Z") }), expectCode("CPP-CLAIM-READ"));
    assert.throws(() => recordCandidateResult({ controlRoot: f.control, packetId: prepared.packet.packetId, result: { verdict: "ignored" } }, { now: new Date("2026-07-18T12:03:00.000Z") }), expectCode("CPP-RESULT-REPLAY"));
    assert.equal(recordCandidateResult({ controlRoot: f.control, packetId: prepared.packet.packetId, result: { verdict: "pass" } }, { now: new Date("2026-07-18T12:03:00.000Z") }).replay, true);
    const consumed = consumeCandidatePacket({ controlRoot: f.control, packetId: prepared.packet.packetId, receipt: { verdictStatus: "pass" } }, { now: new Date("2026-07-18T12:04:00.000Z") });
    assert.equal(consumed.code, "CPP-CONSUMED");
    assert.deepEqual(readConsumedCandidateReceipt({ controlRoot: f.control,
      packetId: prepared.packet.packetId }).receipt, { verdictStatus: "pass" });
    const receiptPath = join(prepared.packetDir, "receipt.json");
    const originalReceipt = readFileSync(receiptPath, "utf8");
    const alteredReceipt = JSON.parse(originalReceipt);
    alteredReceipt.body = { verdictStatus: "fail" };
    writeFileSync(receiptPath, JSON.stringify(alteredReceipt));
    assert.throws(() => readConsumedCandidateReceipt({ controlRoot: f.control,
      packetId: prepared.packet.packetId }), expectCode("CPP-RECEIPT-DRIFT"));
    writeFileSync(receiptPath, originalReceipt);
    assert.throws(() => consumeCandidatePacket({ controlRoot: f.control, packetId: prepared.packet.packetId, receipt: { verdictStatus: "fail" } }), expectCode("CPP-CONSUME-REPLAY"));
    assert.equal(consumeCandidatePacket({ controlRoot: f.control, packetId: prepared.packet.packetId, receipt: { verdictStatus: "pass" } }).replay, true);
    assert.throws(() => cleanupCandidatePacket({ controlRoot: f.control, packetId: prepared.packet.packetId, cleanupCapability: "0".repeat(64) }), expectCode("CPP-CLEANUP"));
    assert.equal(cleanupCandidatePacket({ controlRoot: f.control, packetId: prepared.packet.packetId, cleanupCapability: prepared.packet.cleanupCapability }).code, "CPP-CLEANUP-COMPLETE");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

check("claimed packet readback rejects claim/state drift without minting a replacement", () => {
  const f = fixture();
  try {
    const prepared = prepareCandidatePacket(options(f, "c".repeat(32)), { now: new Date("2026-07-18T12:00:00.000Z"), nonce: () => Buffer.alloc(32, 19) });
    claimCandidatePacket(claimInput(prepared, "d".repeat(64)), { now: new Date("2026-07-18T12:01:00.000Z") });
    const claimPath = join(prepared.packetDir, "claim.json");
    const claim = JSON.parse(readFileSync(claimPath, "utf8"));
    writeFileSync(claimPath, `${JSON.stringify({ ...claim, body: { ...claim.body, claimantNonce: "e".repeat(64) } })}\n`);
    assert.throws(() => inspectClaimedCandidatePacket({ controlRoot: f.control, packetId: prepared.packet.packetId }, { now: new Date("2026-07-18T12:01:00.000Z") }), expectCode("CPP-CLAIM-READ"));
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

check("fails closed on expiry before a claim", () => {
  const f = fixture();
  try {
    const prepared = prepareCandidatePacket(options(f, "3".repeat(32)), { now: new Date("2026-07-18T12:00:00.000Z"), nonce: () => Buffer.alloc(32, 9) });
    assert.throws(() => claimCandidatePacket({ controlRoot: f.control, packetId: prepared.packet.packetId, adapter: prepared.packet.route.adapter, claimantNonce: "d".repeat(64) }, { now: new Date("2026-07-18T12:15:00.001Z") }), expectCode("CPP-EXPIRED"));
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

check("detects candidate mutation before result publication", () => {
  const f = fixture();
  try {
    const prepared = prepareCandidatePacket(options(f, "4".repeat(32)), { now: new Date("2026-07-18T12:00:00.000Z"), nonce: () => Buffer.alloc(32, 10) });
    claimCandidatePacket(claimInput(prepared, "e".repeat(64)), { now: new Date("2026-07-18T12:01:00.000Z") });
    writeFileSync(join(prepared.packet.checkout.realPath, "specs", "review.md"), "mutated\n");
    assert.throws(() => recordCandidateResult({ controlRoot: f.control, packetId: prepared.packet.packetId, result: { verdict: "pass" } }, { now: new Date("2026-07-18T12:02:00.000Z") }), expectCode("CPP-TREE"));
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

check("detects materialized diff mutation before a claim", () => {
  const f = fixture();
  try {
    const prepared = prepareCandidatePacket(options(f, "5".repeat(32)), { now: new Date("2026-07-18T12:00:00.000Z"), nonce: () => Buffer.alloc(32, 11) });
    writeFileSync(join(prepared.packet.checkout.realPath, prepared.packet.diff.path), "tampered\n");
    assert.throws(() => claimCandidatePacket({ controlRoot: f.control, packetId: prepared.packet.packetId, adapter: prepared.packet.route.adapter, claimantNonce: "f".repeat(64) }, { now: new Date("2026-07-18T12:01:00.000Z") }), expectCode("CPP-DIFF"));
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

check("binds an admissible closed Nova A5 lineage at claim and rejects a forged binding", () => {
  const f = fixture();
  try {
    const prepared = prepareCandidatePacket(options(f, "6".repeat(32)), { now: new Date("2026-07-18T12:00:00.000Z"), nonce: () => Buffer.alloc(32, 12) });
    const admitted = lineage(prepared.packet);
    const claim = claimCandidatePacket({ controlRoot: f.control, packetId: prepared.packet.packetId, adapter: prepared.packet.route.adapter, claimantNonce: "1".repeat(64), lineage: admitted }, { now: new Date("2026-07-18T12:01:00.000Z") });
    assert.equal(claim.claim.body.criticReviewLineageSha256, admitted.recordSha256);
    const second = prepareCandidatePacket(options(f, "7".repeat(32)), { now: new Date("2026-07-18T12:00:00.000Z"), nonce: () => Buffer.alloc(32, 13) });
    const forged = structuredClone(lineage(second.packet));
    forged.recordSha256 = "0".repeat(64);
    assert.throws(() => claimCandidatePacket({ controlRoot: f.control, packetId: second.packet.packetId, adapter: second.packet.route.adapter, claimantNonce: "2".repeat(64), lineage: forged }, { now: new Date("2026-07-18T12:01:00.000Z") }), expectCode("CPP-LINEAGE"));
  } finally { rmSync(f.root, { recursive: true, force: true }); }

  if (!selfProbeChild) {
    const probe = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], {
      encoding: "utf8",
      env: {
        ...process.env,
        PIPELINE_CPP_TEST_INJECT_FAILURE: "CPP02",
        PIPELINE_CPP_TEST_SELF_PROBE_CHILD: "1",
        PIPELINE_VERIFY_CASE_COMPLETION_FD: "3",
        PIPELINE_VERIFY_CASE_COMPLETION_MAX_BYTES: "65536",
      },
      shell: false,
      stdio: ["ignore", "pipe", "pipe", "pipe"],
      timeout: 30_000,
    });
    assert.notEqual(probe.status, 0, "the injected early case must fail");
    const records = String(probe.output[3]).trim().split("\n").map((line) => JSON.parse(line));
    const disposed = records.filter((record) => record.event === "DISPOSED");
    assert.equal(records[0].event, "DECLARED");
    assert.equal(records[0].caseCount, 21); // 20 + the W3-K3 ruleset-id case
    assert.equal(disposed.length, 21);
    assert.equal(disposed.find((record) => record.id === "CPP02")?.disposition, "fail");
    assert.equal(disposed.find((record) => record.id === "CPP09")?.disposition, "pass");
    assert.equal(disposed.find((record) => record.id === "CPP10")?.disposition, "pass");
    assert.deepEqual(records.at(-1).counts, { pass: 20, fail: 1, skip: 0, todo: 0 });
    assert.equal(records.at(-1).declaredCount, 21);
    assert.equal(records.at(-1).disposedCount, 21);
  }
});

check("binds one exclusive prelaunch session admission to its claimed packet and rejects drift", () => {
  const f = fixture();
  try {
    const request = options(f, "e".repeat(32));
    request.route.projectionDigest = "f".repeat(64);
    request.sessionBinding = {
      schema: SESSION_PACKET_BINDING_SCHEMA,
      sessionId: "session-critic-one",
      preflightSha256: request.route.projectionDigest,
      assurance: "functional-equivalent-read-only; OS isolation not asserted",
      freshContext: true,
      historyInherited: false,
      mayDelegate: false,
    };
    const prepared = prepareCandidatePacket(request, { now: new Date("2026-07-18T12:00:00.000Z"), nonce: () => Buffer.alloc(32, 14) });
    claimCandidatePacket(claimInput(prepared, "3".repeat(64)), { now: new Date("2026-07-18T12:01:00.000Z") });
    assert.throws(() => inspectClaimedSessionAdmission({ controlRoot: f.control, packetId: prepared.packet.packetId }, { now: new Date("2026-07-18T12:01:00.000Z") }), expectCode("CPP-SESSION-ADMISSION"));
    const input = {
      controlRoot: f.control,
      packetId: prepared.packet.packetId,
      preflightSha256: request.route.projectionDigest,
      courseSourceSha256: "4".repeat(64),
      courseDecisionSha256: "5".repeat(64),
    };
    const admission = publishClaimedSessionAdmission(input, { now: new Date("2026-07-18T12:01:01.000Z") });
    assert.equal(admission.code, "CPP-SESSION-ADMISSION-READ");
    assert.equal(inspectClaimedSessionAdmission({ controlRoot: f.control, packetId: input.packetId }, { now: new Date("2026-07-18T12:01:02.000Z") }).admission.courseSourceSha256, input.courseSourceSha256);
    assert.equal(inspectClaimedSessionAdmission({ controlRoot: f.control, packetId: input.packetId }, { now: new Date("2026-07-18T12:16:00.000Z") }).ok, true,
      "a claimed long-running Critic remains finalizable after the 15-minute prelaunch expiry");
    assert.throws(() => inspectClaimedSessionAdmission({ controlRoot: f.control, packetId: input.packetId }, { now: new Date("2026-07-19T12:01:01.001Z") }), expectCode("CPP-EXPIRED"));
    assert.throws(() => publishClaimedSessionAdmission(input, { now: new Date("2026-07-18T12:01:03.000Z") }), expectCode("CPP-OVERWRITE"));
    const path = join(f.control, input.packetId, "session-admission.json");
    const drifted = JSON.parse(readFileSync(path, "utf8"));
    drifted.claimSha256 = "0".repeat(64);
    writeFileSync(path, `${JSON.stringify(drifted)}\n`);
    assert.throws(() => inspectClaimedSessionAdmission({ controlRoot: f.control, packetId: input.packetId }, { now: new Date("2026-07-18T12:01:04.000Z") }), expectCode("CPP-SESSION-ADMISSION"));
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

check("signed import anchor creates a distinct non-authoring packet without a dispatch-record reference", () => {
  const f = fixture();
  try {
    const intentSha256 = "a".repeat(64);
    const taskId = `signed-import-${intentSha256}`;
    const request = { ...options(f, "f".repeat(32)), taskId,
      signedQualityImportAnchor: {
        schema: "pipeline.signed-quality-import-review-anchor.v1", intentSha256,
        integrationCommit: f.base, baseCommit: f.base, candidateCommit: f.candidate, taskId,
      } };
    const result = prepareCandidatePacket(request, {
      now: new Date("2026-07-18T12:00:00.000Z"), nonce: () => Buffer.alloc(32, 21),
      evaluateSignedQualityImportReviewAdmissionFn: ({ root, anchor }) => {
        assert.equal(root, f.root);
        assert.deepEqual(anchor, request.signedQualityImportAnchor);
        return { ok: true, code: "signed-quality-import-review-admitted", authorityKind: "signed-quality-import" };
      },
    });
    assert.equal(result.packet.coordinatorOnly.signedQualityImportAnchor.taskId, taskId);
    assert.equal(result.packet.references.some(({ path }) => path === `evidence/dispatch-record-${taskId}.json`), false);
    assert.equal(result.packet.bindings.coordinatorOnlySha256,
      createHash("sha256").update(`${JSON.stringify(result.packet.coordinatorOnly, null, 2)}\n`).digest("hex"));
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

check("signed import anchor rejects candidate drift and canonical verifier denial", () => {
  const f = fixture();
  try {
    const intentSha256 = "b".repeat(64);
    const taskId = `signed-import-${intentSha256}`;
    const request = { ...options(f, "a".repeat(32)), taskId,
      signedQualityImportAnchor: {
        schema: "pipeline.signed-quality-import-review-anchor.v1", intentSha256,
        integrationCommit: f.base, baseCommit: f.base, candidateCommit: "0".repeat(40), taskId,
      } };
    assert.throws(() => prepareCandidatePacket(request, { evaluateSignedQualityImportReviewAdmissionFn: () => {
      assert.fail("candidate mismatch must be rejected before signed package verification");
    } }), expectCode("CPP-COORDINATOR-BINDING"));
    request.signedQualityImportAnchor.candidateCommit = f.candidate;
    assert.throws(() => prepareCandidatePacket(request, { evaluateSignedQualityImportReviewAdmissionFn: () => ({
      ok: false, code: "QUALITY-PACKAGE-INTEGRATION-AUTHORIZATION-INVALID", findings: ["wrong intent"],
    }) }), expectCode("CPP-REVIEW-ADMISSION"));
    assert.equal(existsSync(join(f.control, request.packetId)), false);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// D56 slice 4b: the local dispatch evidence binding carries the record assurance as one more closed key.
function bindingWith(real, overrides) {
  const { snapshotId: _drop, ...rest } = real;
  const binding = { ...rest, ...overrides };
  for (const key of Object.keys(binding)) if (binding[key] === undefined) delete binding[key];
  return { ...binding, snapshotId: sha256Canonical(binding) };
}

check("CPPA-1 the minted local dispatch evidence binding carries assurance null for a host-observed record", () => {
  const f = fixture();
  try {
    const result = prepareCandidatePacket(options(f, "a".repeat(32)), { now: new Date("2026-07-18T12:00:00.000Z"), nonce: () => Buffer.alloc(32, 31) });
    assert.equal(result.packet.coordinatorOnly.localDispatchEvidence.assurance, null);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

check("CPPA-2 a binding whose assurance was tampered fails the snapshot recomputation", () => {
  const f = fixture();
  try {
    const real = createLocalDispatchEvidenceBinding({ root: f.root, taskId: options(f).taskId, baseCommit: f.base, reviewCandidateCommit: f.candidate });
    assert.equal(real.assurance, null);
    const tampered = { ...real, assurance: "orchestrator-attested" };
    assert.throws(() => prepareCandidatePacket(options(f, "b".repeat(32)), { createLocalDispatchEvidenceBindingFn: () => tampered }), expectCode("CPP-COORDINATOR-BINDING"));
    const forged = bindingWith(real, { assurance: "host-observed" });
    assert.throws(() => prepareCandidatePacket(options(f, "c".repeat(32)), { createLocalDispatchEvidenceBindingFn: () => forged }), expectCode("CPP-COORDINATOR-BINDING"));
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

check("CPPA-3 a binding without the assurance key is refused as not closed", () => {
  const f = fixture();
  try {
    const real = createLocalDispatchEvidenceBinding({ root: f.root, taskId: options(f).taskId, baseCommit: f.base, reviewCandidateCommit: f.candidate });
    const withoutKey = bindingWith(real, { assurance: undefined });
    assert.equal("assurance" in withoutKey, false);
    assert.throws(() => prepareCandidatePacket(options(f, "d".repeat(32)), { createLocalDispatchEvidenceBindingFn: () => withoutKey }), expectCode("CPP-COORDINATOR-BINDING"));
    const attested = bindingWith(real, { assurance: "orchestrator-attested" });
    const ok = prepareCandidatePacket(options(f, "e".repeat(32)), { createLocalDispatchEvidenceBindingFn: () => attested, now: new Date("2026-07-18T12:00:00.000Z"), nonce: () => Buffer.alloc(32, 32) });
    assert.equal(ok.packet.coordinatorOnly.localDispatchEvidence.assurance, "orchestrator-attested");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// D56 finish: a project without dispatch history reconstructs the attested record and is admitted (weaker assurance).
const TRAILER_TASK = "batman-b1";
function deliveryFixture({ trailer = true } = {}) {
  const f = fixture();
  rmSync(join(f.root, "evidence", "dispatch-record-batman-b1.json"));
  const message = trailer ? `feat(x): deliver\n\nAI-Assisted: true\nDispatch: ${TRAILER_TASK} (goldfish)\n` : "feat(x): deliver\n";
  git(f.root, ["commit", "--quiet", "--amend", "-m", message]);
  return { ...f, candidate: git(f.root, ["rev-parse", "HEAD"]) };
}
function writeAttestedInputs(f) {
  mkdirSync(join(f.root, "scratch"), { recursive: true });
  const block = { schema: "pipeline.native-goldfish-host-briefing.v3", dispatchId: TRAILER_TASK, candidateCommit: f.base, runner: "claude",
    role: "pipeline-core:goldfish-implementor", agentType: "goldfish-implementor", model: "claude-sonnet-5", effort: "medium", rulesetSha: "0.6.2+local",
    allowedPaths: ["specs/review.md", "roles/critic.md"],
    criticDecision: { schema: "pipeline.critic-required-decision.v1", trigger: { schema: "pipeline.critic-trigger-input.v1", rigorLevel: 2, riskClass: "low", riskFlag: false, diff: { mechanical: false, architecture: false, guardrails: false, security: false } }, appliedRow: "T3" } };
  writeFileSync(join(f.root, "scratch", "briefing.md"), `Briefing.\n\n<!-- pipeline-native-goldfish-host-commit:v3\n${JSON.stringify(block)}\n-->\n\n### 1. Goal\nDo it.\n`);
  writeFileSync(join(f.root, "scratch", "handback.txt"), "Delivered the change.\n");
  writeFileSync(join(f.root, "scratch", "attested-request.json"), JSON.stringify({ schema: "pipeline.dispatch-attested-request.v1",
    briefingPath: "scratch/briefing.md", handbackPath: "scratch/handback.txt", commits: [f.candidate], noRedReason: "fixture attested dispatch without RED evidence" }));
}
const producerRoute = /dispatch-record-write\.mjs --repo-root \. --attested-request/u;
// The preflight-specific sentence (critic-packet-preflight.mjs) that appears only when the range carries a Goldfish Dispatch trailer.
const trailerSentence = /The range carries a Goldfish Dispatch trailer: the Elephant can reconstruct the missing record with/u;
function admissionRefusal(f) {
  try { prepareCandidatePacket(options(f, "f".repeat(32))); } catch (error) { return error; }
  return assert.fail("admission was expected to refuse");
}

check("CPPA-4 admission refusal for a range with a Dispatch trailer names the attested record producer; without a trailer it does not", () => {
  const withTrailer = deliveryFixture();
  const without = deliveryFixture({ trailer: false });
  try {
    const refused = admissionRefusal(withTrailer);
    assert.ok(expectCode("CPP-REVIEW-ADMISSION")(refused));
    assert.match(refused.message, /found 0/u);
    assert.match(refused.message, producerRoute);
    assert.match(refused.message, trailerSentence);
    const plain = admissionRefusal(without);
    assert.ok(expectCode("CPP-REVIEW-ADMISSION")(plain));
    assert.doesNotMatch(plain.message, trailerSentence);
  } finally { rmSync(withTrailer.root, { recursive: true, force: true }); rmSync(without.root, { recursive: true, force: true }); }
});

check("CPPA-5 chain: no dispatch history refuses, the reconstructed attested record admits with orchestrator-attested assurance, an untrailered commit still refuses", () => {
  const f = deliveryFixture();
  const plain = deliveryFixture({ trailer: false });
  try {
    assert.ok(expectCode("CPP-REVIEW-ADMISSION")(admissionRefusal(f)));
    assert.equal(existsSync(join(f.root, "evidence", "dispatch-record-batman-b1.json")), false);
    writeAttestedInputs(f);
    const receipt = runAttestedRequest({ repoRoot: f.root, attestedRequestPath: "scratch/attested-request.json" });
    assert.equal(receipt.target, "evidence/dispatch-record-batman-b1.json");
    assert.equal(existsSync(join(f.root, "evidence", "dispatch-record-batman-b1.json")), true);
    const result = prepareCandidatePacket(options(f, "9".repeat(32)), { now: new Date("2026-07-18T12:00:00.000Z"), nonce: () => Buffer.alloc(32, 33) });
    assert.equal(result.packet.coordinatorOnly.localDispatchEvidence.assurance, "orchestrator-attested");
    assert.notEqual(result.packet.coordinatorOnly.localDispatchEvidence.assurance, "host-observed");
    writeAttestedInputs(plain);
    assert.throws(() => runAttestedRequest({ repoRoot: plain.root, attestedRequestPath: "scratch/attested-request.json" }), (error) => error?.code === "record-attestation-git");
    assert.equal(existsSync(join(plain.root, "evidence", "dispatch-record-batman-b1.json")), false);
    assert.ok(expectCode("CPP-REVIEW-ADMISSION")(admissionRefusal(plain)));
  } finally { rmSync(f.root, { recursive: true, force: true }); rmSync(plain.root, { recursive: true, force: true }); }
});

check("CPPW-1 walk: a real candidate packet adding special file names passes the whole Critic route with the paths unchanged", () => {
  const umlaut = `src/caf${String.fromCodePoint(252)}.ts`;
  const added = [
    "src/app/(app)/(auth)/anmelden/page.tsx", "src/app/[slug]/page.tsx", "src/app/@modal/(.)photo/page.tsx", "routes/$id.tsx",
    "src/with space.ts", umlaut, "src/a+b=c,d~e.ts", "src/a:b.ts",
  ];
  let f;
  try { f = fixture(added); } catch (error) { assert.fail(`host file system cannot create a special name: ${error.message}`); }
  try {
    const expected = ["roles/critic.md", "specs/review.md", ...added].sort();
    // (1) prepare + inspect
    const prepared = prepareCandidatePacket(options(f, "d".repeat(32)), { now: new Date("2026-07-18T12:00:00.000Z"), nonce: () => Buffer.alloc(32, 40) });
    assert.deepEqual(prepared.packet.diffPaths, expected);
    const inspected = inspectCandidatePacket({ controlRoot: f.control, packetId: prepared.packet.packetId }, { now: new Date("2026-07-18T12:00:30.000Z") });
    assert.deepEqual(inspected.packet.diffPaths, expected);
    for (const path of added) assert.ok(prepared.packet.diffPaths.includes(path), path);
    // (2) claim, record, consume
    assert.equal(claimCandidatePacket({ controlRoot: f.control, packetId: prepared.packet.packetId, adapter: prepared.packet.route.adapter, claimantNonce: "a".repeat(64) }, { now: new Date("2026-07-18T12:01:00.000Z") }).code, "CPP-CLAIMED");
    recordCandidateResult({ controlRoot: f.control, packetId: prepared.packet.packetId, result: { verdict: "pass" } }, { now: new Date("2026-07-18T12:02:00.000Z") });
    assert.equal(consumeCandidatePacket({ controlRoot: f.control, packetId: prepared.packet.packetId, receipt: { verdictStatus: "pass" } }, { now: new Date("2026-07-18T12:04:00.000Z") }).code, "CPP-CONSUMED");
    assert.deepEqual(readConsumedCandidateReceipt({ controlRoot: f.control, packetId: prepared.packet.packetId }).receipt, { verdictStatus: "pass" });
    // (3) lineage compile with the packet diff paths as packet, package and coverage paths
    const record = lineage(prepared.packet, "walk-review");
    assert.deepEqual(record.diff?.changedPaths ?? expected, expected);
    // (4) economy projection of the compiled record
    const projected = projectCriticReviewEconomy([record]);
    assert.equal(projected.ok, true, JSON.stringify(projected));
    // (5) generic batch path normalisation (paths() calls normalizePacketPath)
    assert.deepEqual(expected.map((p) => normalizePacketPath(p)), expected);
    // (6) evidence path rules of diagnostic evidence (course-admission's own rule is not exported: reachable only through its verbs)
    for (const path of added) {
      const evidence = `evidence/${path}`;
      assert.equal(diagnosticPath(evidence), evidence);
      assert.deepEqual(diagnosticEvidenceLocation(evidence), { featureId: null });
    }
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// C30F-G2C: a diagnostic produced behind evidence-only follower commits (HEAD is the candidate plus its registration commits) is honoured end to end: the
// diagnostic bundle is created from the host repository, then revalidated inside the disposable checkout, which holds the candidate commit ONLY.
const FOLLOWER_FEATURE = "feat-a";
const sha256Hex = (text) => createHash("sha256").update(text).digest("hex");
function followerFixture() {
  const manifest = `${JSON.stringify({ schema: "pipeline.feature-package.v1", feature: { id: FOLLOWER_FEATURE, rigor: 1 }, state: "approved", artifacts: [] })}\n`;
  return fixture([[`specs/${FOLLOWER_FEATURE}/spec.md`, "Frozen specification\n"], [`specs/${FOLLOWER_FEATURE}/lifecycle.json`, manifest]]);
}
function commitPaths(root, paths, message) {
  git(root, ["add", "-f", "--", ...paths]);
  git(root, ["commit", "--quiet", "-m", message]);
  return git(root, ["rev-parse", "HEAD"]);
}
function registerEvidenceFollower(f, name) {
  const path = `specs/${FOLLOWER_FEATURE}/evidence/${name}.json`, manifestPath = `specs/${FOLLOWER_FEATURE}/lifecycle.json`, body = `{"note":"${name}"}\n`;
  mkdirSync(join(f.root, "specs", FOLLOWER_FEATURE, "evidence"), { recursive: true });
  writeFileSync(join(f.root, path), body);
  const manifest = JSON.parse(readFileSync(join(f.root, manifestPath), "utf8"));
  manifest.artifacts.push({ class: "candidate-evidence", path, sha256: sha256Hex(body), authority: false, mutability: "immutable", retention: "retain" });
  writeFileSync(join(f.root, manifestPath), `${JSON.stringify(manifest)}\n`);
  return commitPaths(f.root, [path, manifestPath], `evidence ${name}`);
}
const FOLLOWER_DIAGNOSTIC = `specs/${FOLLOWER_FEATURE}/evidence/diagnostic.json`;
function writeFollowerDiagnostic(f) {
  const value = produceCriticDiagnostic({ root: f.root, candidate: f.candidate, specPath: `specs/${FOLLOWER_FEATURE}/spec.md`, guardrailPaths: [], command: [process.execPath, "-e", "console.log('follower targeted run')"], logPath: `specs/${FOLLOWER_FEATURE}/evidence/targeted.log` });
  writeFileSync(join(f.root, FOLLOWER_DIAGNOSTIC), JSON.stringify(value));
  return value;
}
function followerOptions(f, packetId) {
  return { ...options(f, packetId), references: [{ kind: "spec", path: `specs/${FOLLOWER_FEATURE}/spec.md` }], evidencePaths: [FOLLOWER_DIAGNOSTIC] };
}
check("a diagnostic produced behind evidence-only follower commits is prepared, inspected and bound to the CANDIDATE", () => {
  const f = followerFixture();
  try {
    const head = registerEvidenceFollower(f, "one");
    assert.notEqual(head, f.candidate);
    writeFollowerDiagnostic(f);
    const prepared = prepareCandidatePacket(followerOptions(f, "e".repeat(32)), { now: new Date("2026-07-18T12:00:00.000Z"), nonce: () => Buffer.alloc(32, 41) });
    assert.equal(prepared.packet.candidate.commit, f.candidate, "the packet binds the candidate, not the follower HEAD");
    assert.equal(prepared.packet.diagnostics.items[0].status.targeted, "passed");
    assert.notEqual(spawnSync("git", ["-C", prepared.packet.checkout.realPath, "cat-file", "-e", `${head}^{commit}`]).status, 0, "premise: the disposable checkout does not hold the follower commit");
    const inspected = inspectCandidatePacket({ controlRoot: f.control, packetId: prepared.packet.packetId }, { now: new Date("2026-07-18T12:00:30.000Z") });
    assert.equal(inspected.code, "CPP-INSPECTED");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
check("behind a follower a forged capture header, a non-evidence head and a diagnostic changed after capture stay refused", () => {
  const f = followerFixture();
  try {
    const head = registerEvidenceFollower(f, "one");
    const value = writeFollowerDiagnostic(f);
    const logPath = join(f.root, value.targeted.log.path), good = readFileSync(logPath, "utf8");
    mkdirSync(join(f.root, "src"), { recursive: true });
    writeFileSync(join(f.root, "src", "code.mjs"), "export const delivered = 2;\n");
    const code = commitPaths(f.root, ["src/code.mjs"], "source change");
    const forged = good.replace(`head: ${head}`, `head: ${code}`);
    assert.notEqual(forged, good);
    writeFileSync(logPath, forged);
    writeFileSync(join(f.root, FOLLOWER_DIAGNOSTIC), JSON.stringify({ ...value, targeted: { ...value.targeted, log: { ...value.targeted.log, sha256: sha256Hex(forged) } } }));
    assert.throws(() => prepareCandidatePacket(followerOptions(f, "f".repeat(32))), expectCode("CPP-DIAGNOSTIC"));
    const unrelated = good.replace(`head: ${head}`, `head: ${"0".repeat(40)}`);
    writeFileSync(logPath, unrelated);
    writeFileSync(join(f.root, FOLLOWER_DIAGNOSTIC), JSON.stringify({ ...value, targeted: { ...value.targeted, log: { ...value.targeted.log, sha256: sha256Hex(unrelated) } } }));
    assert.throws(() => prepareCandidatePacket(followerOptions(f, "a".repeat(32))), expectCode("CPP-DIAGNOSTIC"));
    writeFileSync(logPath, good);
    writeFileSync(join(f.root, FOLLOWER_DIAGNOSTIC), JSON.stringify(value));
    const prepared = prepareCandidatePacket(followerOptions(f, "b".repeat(32)), { now: new Date("2026-07-18T12:00:00.000Z"), nonce: () => Buffer.alloc(32, 42) });
    const artifact = prepared.packet.diagnostics.artifacts.find((a) => a.sourcePath === value.targeted.log.path);
    writeFileSync(join(prepared.packet.checkout.realPath, artifact.path), `${good}tampered\n`);
    assert.throws(() => inspectCandidatePacket({ controlRoot: f.control, packetId: prepared.packet.packetId }, { now: new Date("2026-07-18T12:00:30.000Z") }), expectCode("CPP-DIAGNOSTIC"));
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

// C72 W3-K3 (C55 receipt half, AC-264 closest accepted criterion): the loaded ruleset id is its own packet field next to the object id, never put into it.
check("carries the loaded ruleset id as ruleset.id next to the object id, omits it without one, and refuses a value that is not a 64-hex id", () => {
  const f = fixture();
  try {
    const plain = prepareCandidatePacket(options(f, "1".repeat(32)), { now: new Date("2026-07-18T12:00:00.000Z"), nonce: () => Buffer.alloc(32, 50) });
    assert.deepEqual(Object.keys(plain.packet.ruleset), ["oid", "objectFormat"], "no id given: the packet shape is exactly the old one");
    const id = "9".repeat(64);
    const carried = prepareCandidatePacket({ ...options(f, "2".repeat(32)), rulesetId: id }, { now: new Date("2026-07-18T12:00:00.000Z"), nonce: () => Buffer.alloc(32, 51) });
    assert.deepEqual(carried.packet.ruleset, { oid: f.candidate, objectFormat: "sha1", id }, "the object id stays the candidate's; the loaded id is its own field");
    assert.equal(readFileSync(join(carried.packetDir, "packet.json"), "utf8").includes(id), true, "the field is part of the sealed packet, hence of its digest");
    for (const bad of ["not-a-sha", "9".repeat(40), "G".repeat(64), 7]) {
      assert.throws(() => prepareCandidatePacket({ ...options(f, "3".repeat(32)), rulesetId: bad }), expectCode("CPP-ARGUMENT"), `rulesetId ${String(bad)}`);
      assert.equal(existsSync(join(f.control, "3".repeat(32))), false, "a refused id leaves no packet directory");
    }
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

assert.equal(cases.length, 21, "the complete candidate packet corpus must be registered before execution begins (20 + the W3-K3 ruleset-id case)");
const completionFd = process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD === undefined
  ? openSync(devNull, "w")
  : Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD);
registerTestCaseCompletion({
  cases: cases,
  fd: completionFd,
  maxBytes: Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_MAX_BYTES ?? "65536"),
});
