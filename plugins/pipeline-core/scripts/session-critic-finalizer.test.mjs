#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { isSafeTaskId } from "../lib/dispatch-record.mjs";
import { sha256Canonical } from "../lib/review-economy.mjs";
import { produceCriticDiagnostic } from "../lib/critic-diagnostic-producer.mjs";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, realpathSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { canonicalJson, consumeCandidatePacket, inspectClaimedCandidatePacket, inspectClaimedSessionAdmission,
  readConsumedCandidateReceipt, readConsumedCandidateResult, readConsumedSessionAdmission,
  recordCandidateExport, blockCandidatePacket } from "./critic-packet-preflight.mjs";
import { createLocalDispatchEvidenceBinding, evaluateRepositoryCriticSkipCoverage } from "./check-critic-skip-coverage.mjs";
import { CRITIC_REQUIRED_SCHEMA, CRITIC_TRIGGER_INPUT_SCHEMA } from "../lib/critic-skip-decision.mjs";
import { CRITIC_DISPOSITION_ADDENDUM_SCHEMA, criticDispositionAddendumPath } from "../lib/critic-disposition-addendum.mjs";
import { execFileSync } from "node:child_process";
import { isSuccessfulSpawn } from "../lib/successful-spawn.mjs";
import { readReservedGenericCriticBatchAdmission, registerGenericCriticBatch } from "../lib/critic-generic-batch.mjs";
import * as CGB from "../lib/critic-generic-batch.mjs";
import * as CCA from "../lib/critic-course-admission.mjs";
import { criticAddendumBindingFinding } from "../lib/review-admission-read.mjs";
import { readBoundConsumedCriticReceipt, readConsumedCriticCourseResult } from "../lib/critic-verify-lifecycle.mjs";
import { preflightCriticDispatch, preflightCriticDispatchWithAdmitRequest } from "./critic-dispatch-preflight.mjs";
import { admitRequestPlaceholderPaths } from "../lib/session-critic-finalizer-read.mjs";
import * as finalizerModule from "./session-critic-finalizer.mjs";
import { closeCriticRound, prepareCriticRound } from "./critic-round-cli.mjs";
import { writeRoundState } from "../lib/critic-round.mjs";
import { issueCriticSourceReturn } from "../lib/critic-source-return.mjs";
import * as criticSourceReturn from "../lib/critic-source-return.mjs";
import { observeAntigravityModels } from "../lib/antigravity-model-host-observation.mjs";
import { collectModelRoleHostObservations } from "../lib/model-role-host-observations.mjs";
import { registeredFunctionalTaskRoutes } from "../lib/model-role-route-source.mjs";
import { modelRoleBootstrapCliResult, runModelRoleBootstrap } from "./model-role-bootstrap.mjs";
import { checkCriticVerdictAtStop } from "../hooks/critic-verdict-stop-check.mjs";

import {
  SESSION_CRITIC_ASSURANCE,
  SESSION_CRITIC_CLI_ERROR_SCHEMA,
  SESSION_CRITIC_EVIDENCE_INDEX_SCHEMA,
  SESSION_CRITIC_EXPORT_REQUEST_SCHEMA,
  SESSION_CRITIC_EXPORT_RESULT_SCHEMA,
  SESSION_CRITIC_FINALIZE_REQUEST_SCHEMA,
  SESSION_CRITIC_FINALIZE_REQUEST_V2_SCHEMA,
  SESSION_CRITIC_FINALIZE_REQUEST_V3_SCHEMA,
  SESSION_CRITIC_RECEIPT_SCHEMA,
  SessionCriticFinalizerError,
  admitSessionCriticReview,
  describeCliError,
  exportSessionCriticEvidence, exportCriticRoundFromJournal,
  finalizeSessionCriticReview as finalizeRaw,
  runSessionCriticFinalizerCli,
  validateSessionCriticReceipt,
  validateSessionCriticResult,
} from "./session-critic-finalizer.mjs";

// Cut A: finalization needs a Source-issued origin record. The pre-existing cases exercise everything
// except the origin gate, so they get a bound stub through deps; the origin cases below call finalizeRaw.
const ORIGIN_SCHEMA = "pipeline.session-critic-source-return.v1";
function originStub(overrides = {}) {
  return (query) => ({
    schema: ORIGIN_SCHEMA, issuer: "source", packetId: query.packetId, packetDigest: query.packetDigest,
    claimant: query.claimant, sessionId: query.sessionId, verdictSha256: query.verdictSha256,
    issuedAtMs: Date.now() - 1000, expiresAtMs: Date.now() + 60000, ...overrides,
  });
}
function finalizeSessionCriticReview(options, deps = {}) {
  return finalizeRaw(options, { readOriginalSourceReturnFn: originStub(), ...deps });
}

function git(root, args, options = {}) {
  const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf8", ...options });
  assert.equal(isSuccessfulSpawn(result), true, result.stderr);
  return String(result.stdout ?? "").trim();
}
function commit(root, message) {
  git(root, ["add", "."]);
  git(root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", message]);
  return git(root, ["rev-parse", "HEAD"]);
}
function fixture({ rootCandidate = false, targetedExitCode = 0, taskId = "nova-b-lnd5", handover = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), "session-critic-finalizer-"));
  git(root, ["init", "-q", "-b", "main"]);
  mkdirSync(join(root, ".claude"));
  mkdirSync(join(root, "specs"));
  mkdirSync(join(root, "evidence"));
  if (handover) {
    // D1: a calibration naming a handover file, committed with the base so it is readable at every later commit.
    mkdirSync(join(root, "project"));
    mkdirSync(join(root, "docs"));
    writeFileSync(join(root, "project", "pipeline.json"), `${JSON.stringify({ handover: "docs/state.md" })}\n`);
    writeFileSync(join(root, "docs", "state.md"), "# State\nbase\n");
  }
  writeFileSync(join(root, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\n");
  writeFileSync(join(root, "specs", "spec.md"), "# Spec\nAC-1 AC-2\n");
  // The review-unit purpose is committed with the base, before any work, and never touched again.
  writeFileSync(join(root, "specs", "review-unit.json"), JSON.stringify(reviewUnit()));
  const emptyTree = git(root, ["hash-object", "-t", "tree", "--stdin"], { input: "" });
  const base = rootCandidate ? emptyTree : commit(root, "base");
  if (!rootCandidate) writeFileSync(join(root, "specs", "spec.md"), "# Spec\n\nSource candidate.\n");
  if (handover && !rootCandidate) writeFileSync(join(root, "docs", "state.md"), "# State\nchanged inside the reviewed range\n");
  const historicalCandidate = commit(root, rootCandidate ? "root source candidate" : "source candidate");
  const recordPath = `evidence/dispatch-record-${taskId}.json`;
  const record = {
    schema: "pipeline.dispatch-record.v3",
    taskId,
    agentType: "default",
    model: "gpt-5.6-luna",
    effort: "medium",
    rulesetSha: "b7797309cf6abe175fd52b0a8749d82b43714ea0",
    dispatcher: "elephant",
    outcome: "completed",
    commits: [historicalCandidate],
    candidateCommit: historicalCandidate,
    resultSha256: "a".repeat(64),
    log: [{ phase: "verify", toolUseCount: 1 }],
    report: { text: "done", changedFiles: ["specs/spec.md"] },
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
  };
  const recordBytes = `${JSON.stringify(record, null, 2)}\n`;
  writeFileSync(join(root, recordPath), recordBytes);
  const recordCommit = commit(root, "persist authored dispatch record");
  writeFileSync(join(root, "specs", "spec.md"), "# Spec\n\nDescendant candidate.\n");
  const candidate = commit(root, "descendant candidate");
  const tree = git(root, ["rev-parse", `${candidate}^{tree}`]);
  writeFileSync(join(root, "evidence", "verify.json"), `${JSON.stringify(produceCriticDiagnostic({ root, candidate, specPath: "specs/spec.md", guardrailPaths: [".claude/pipeline.yaml"], command: [process.execPath, "-e", `console.log('fixture targeted result'); process.exit(${targetedExitCode})`], logPath: "evidence/targeted.log" }))}\n`);
  return { root, base, historicalCandidate, recordCommit, candidate, tree, taskId, recordPath, recordBytes };
}
function reviewUnit() {
  return {
    schema: "pipeline.critic-review-unit.v1", kind: "related-fixes",
    purpose: "Repair one delivery boundary across the affected consumers", specPath: "specs/spec.md",
    logicalWorkIds: ["AC-1", "AC-2"], criterionIds: ["AC-1", "AC-2"],
    deliveryBoundary: { mainRef: "refs/heads/main" }, singletonRationale: null,
  };
}
// A non-feature finalize needs a generic batch reservation. Register through the product's own
// producer, lazily and once per fixture: registration creates the control root, and the two
// tests that assert nothing was published must be able to run without it.
function batchFor(fx) {
  if (fx.batch === undefined) {
    const controlRoot = join(fx.root, ".git", "agent-pipeline", "critic-packets");
    mkdirSync(controlRoot, { recursive: true, mode: 0o700 });
    chmodSync(join(fx.root, ".git", "agent-pipeline"), 0o700);
    chmodSync(controlRoot, 0o700);
    const registered = registerGenericCriticBatch({ repoRoot: fx.root, controlRoot, declaration: {
      taskId: fx.taskId, baseCommit: fx.base, candidateCommit: fx.candidate,
      logicalWorkIds: ["AC-1", "AC-2"], specPath: "specs/spec.md", guardrailPaths: [".claude/pipeline.yaml"],
      signedQualityImportAnchor: null, reviewUnitPath: "specs/review-unit.json",
    } });
    fx.batch = { ...registered.batchRef, memberSha256: registered.memberSha256 };
  }
  return fx.batch;
}
function verdict(overrides = {}) {
  return {
    findings: [],
    deliberately_not_flagged: ["scope"],
    trajectory_verdict: "consistent",
    trajectory_evidence: "candidate evidence inspected",
    briefing_violations: [],
    pass: true,
    ...overrides,
  };
}
function options(fx, overrides = {}) {
  return {
    preflightInput: {
      root: fx.root,
      base: fx.base,
      candidate: fx.candidate,
      specPath: "specs/spec.md",
      guardrailPaths: [".claude/pipeline.yaml"],
      evidencePaths: ["evidence/verify.json"],
      priorCriticEvidencePath: null,
    },
    taskId: fx.taskId,
    projectId: "pipeline",
    sessionId: "session-lnd5-1",
    packetId: "1".repeat(32),
    route: {
      routeId: "session-critic",
      runner: "codex",
      adapter: "session-functional-equivalent",
      provider: "openai",
      modelTier: "higher-capability",
      effortTier: "xhigh",
    },
    verdict: verdict(),
    ...overrides,
  };
}
function registered(fx, overrides = {}) {
  return options(fx, { genericBatchRef: batchFor(fx), ...overrides });
}
function preadmitted(fx, overrides = {}) {
  const request = registered(fx, overrides);
  admitSessionCriticReview(request);
  return request;
}
function cleanup(fx) { rmSync(fx.root, { recursive: true, force: true }); }
function cliRequest(fx, overrides = {}) {
  return {
    schema: SESSION_CRITIC_FINALIZE_REQUEST_SCHEMA,
    taskId: fx.taskId,
    projectId: "pipeline",
    sessionId: "session-cli-1",
    packetId: "6".repeat(32),
    trigger: "T1",
    route: options(fx).route,
    review: {
      base: fx.base,
      candidate: fx.candidate,
      specPath: "specs/spec.md",
      guardrailPaths: [".claude/pipeline.yaml"],
      evidencePaths: ["evidence/verify.json"],
      priorCriticEvidencePath: null,
    },
    verdictPath: "evidence/critic-verdict.json",
    event: { eventOutPath: "evidence/review-action.json", featureId: "nova-b" },
    ...overrides,
  };
}
// The v3 request names the registered batch; the CLI refuses request files that are not physical scratch files.
function cliBatchRequest(fx, overrides = {}) {
  const base = cliRequest(fx);
  return { ...base, schema: SESSION_CRITIC_FINALIZE_REQUEST_V3_SCHEMA,
    review: { ...base.review, genericBatchRef: batchFor(fx) }, ...overrides };
}
function writeScratchRequest(fx, name, request) {
  mkdirSync(join(fx.root, "scratch"), { recursive: true });
  writeFileSync(join(fx.root, "scratch", name), `${JSON.stringify(request)}\n`);
  return `scratch/${name}`;
}

test("private task snapshot binds uppercase delivered-v3 bytes without exporting record prose", () => {
  const fx = fixture({ taskId: "ALF-HISTORICAL-01" });
  try {
    assert.equal(isSafeTaskId(fx.taskId), true);
    const request = registered(fx, { packetId: "8".repeat(32) });
    admitSessionCriticReview(request);
    const controlRoot = join(fx.root, git(fx.root, ["rev-parse", "--git-common-dir"]), "agent-pipeline", "critic-packets");
    const readback = inspectClaimedSessionAdmission({ controlRoot, packetId: request.packetId });
    assert.equal(readback.packet.candidate.commit, fx.candidate);
    assert.notEqual(readback.packet.candidate.commit, fx.historicalCandidate);
    assert.equal(readback.packet.references.some(({ path }) => path === fx.recordPath), false);
    const privateBinding = readback.packet.coordinatorOnly.localDispatchEvidence;
    const exactRecordBytes = readFileSync(join(fx.root, fx.recordPath));
    const recordSha256 = createHash("sha256").update(exactRecordBytes).digest("hex");
    assert.equal(createHash("sha256").update(fx.recordBytes).digest("hex"), recordSha256);
    assert.deepEqual(privateBinding, {
      schema: "pipeline.local-dispatch-evidence.v1",
      taskId: fx.taskId,
      recordPath: fx.recordPath,
      recordSha256,
      sourceCandidateCommit: fx.historicalCandidate,
      reviewCandidateCommit: fx.candidate,
      assurance: null,
      snapshotId: sha256Canonical({
        schema: "pipeline.local-dispatch-evidence.v1", taskId: fx.taskId,
        recordPath: fx.recordPath, recordSha256,
        sourceCandidateCommit: fx.historicalCandidate, reviewCandidateCommit: fx.candidate,
        assurance: null,
      }),
    });
    assert.equal(JSON.parse(exactRecordBytes).candidateCommit, fx.historicalCandidate);
    assert.deepEqual(request.preflightInput.evidencePaths, ["evidence/verify.json"]);
  } finally { cleanup(fx); }
});

test("uppercase task ID is safe and wrong or traversal IDs cannot select a different record", () => {
  assert.equal(isSafeTaskId("ALF-HISTORICAL-01"), true);
  assert.equal(isSafeTaskId("../ALF-HISTORICAL-01"), false);
  const fx = fixture({ taskId: "ALF-HISTORICAL-01" });
  try {
    const wrong = registered(fx, { taskId: "ALF-WRONG-02", packetId: "9".repeat(32) });
    assert.throws(() => admitSessionCriticReview(wrong), (error) => error.code === "CPP-REVIEW-ADMISSION");
    const unsafe = registered(fx, { taskId: "../ALF-HISTORICAL-01", packetId: "a".repeat(32) });
    assert.throws(() => admitSessionCriticReview(unsafe),
      (error) => error instanceof SessionCriticFinalizerError && error.code === "SCF-TASK");
  } finally { cleanup(fx); }
});

test("empty-tree packet base rejects a non-root authored candidate", () => {
  const fx = fixture();
  try {
    const emptyTree = git(fx.root, ["hash-object", "-t", "tree", "--stdin"], { input: "" });
    const request = registered(fx, { packetId: "c".repeat(32) });
    request.preflightInput = { ...request.preflightInput, base: emptyTree };
    assert.throws(() => admitSessionCriticReview(request), (error) => error.code === "CPP-REF");
  } finally { cleanup(fx); }
});

test("prelaunch admission creates one claimed, digest-bound packet before the verdict exists", () => {
  const fx = fixture();
  try {
    const request = registered(fx, { packetId: "9".repeat(32) });
    const admitted = admitSessionCriticReview(request);
    assert.equal(admitted.status, "admitted");
    assert.equal(admitted.packetId, request.packetId);
    assert.match(admitted.admissionSha256, /^[a-f0-9]{64}$/u);
    const common = git(fx.root, ["rev-parse", "--git-common-dir"]);
    const controlRoot = join(fx.root, common, "agent-pipeline", "critic-packets");
    const readback = inspectClaimedSessionAdmission({ controlRoot, packetId: request.packetId });
    assert.equal(readback.admission.sessionId, request.sessionId);
    assert.equal(readback.packet.candidate.commit, fx.candidate);
    assert.equal(readback.packet.references.some(({ path }) => path === fx.recordPath), false);
    assert.equal(readback.packet.coordinatorOnly.localDispatchEvidence.recordSha256,
      createHash("sha256").update(readFileSync(join(fx.root, fx.recordPath))).digest("hex"));
    // An already-claimed packet is an idempotent replay of the same durable admission, not an overwrite.
    const replayed = admitSessionCriticReview(request);
    assert.equal(replayed.status, "already-admitted");
    assert.equal(replayed.replay, true);
    assert.equal(replayed.packetId, request.packetId);
    assert.equal(replayed.packetDigest, admitted.packetDigest);
    assert.equal(replayed.admissionSha256, admitted.admissionSha256);
  } finally { cleanup(fx); }
});

// C72 W3-K3 (C55 receipt half, AC-264 closest accepted criterion): the loaded ruleset id is its own packet and result field next to the object id.
test("C72 W3-K3 admit puts the loaded ruleset id into the packet as ruleset.id (the object id stays the candidate's) and the finalized result carries it; without an id nothing changes", () => {
  const fx = fixture();
  try {
    const id = "7".repeat(64);
    const withId = registered(fx, { packetId: "8".repeat(32) });
    admitSessionCriticReview(withId, { rulesetIdFn: () => id });
    const controlRoot = controlRootOf(fx);
    const packet = inspectClaimedSessionAdmission({ controlRoot, packetId: withId.packetId }).packet;
    assert.deepEqual(packet.ruleset, { oid: fx.candidate, objectFormat: packet.ruleset.objectFormat, id }, "the loaded id is a field of its own; the object id is still the candidate");
    assert.equal(finalizeSessionCriticReview(withId).status, "completed");
    const consumed = readConsumedCandidateResult({ controlRoot, packetId: withId.packetId });
    assert.equal(consumed.result.rulesetId, id, "the durable result names the loaded ruleset");
    assert.equal(consumed.result.rulesetSha, fx.candidate, "rulesetSha keeps meaning the object id the packet binds");
  } finally { cleanup(fx); }
  const fy = fixture();
  try {
    const plain = registered(fy, { packetId: "6".repeat(32) });
    admitSessionCriticReview(plain, { rulesetIdFn: () => null });
    const plainPacket = inspectClaimedSessionAdmission({ controlRoot: controlRootOf(fy), packetId: plain.packetId }).packet;
    assert.deepEqual(Object.keys(plainPacket.ruleset), ["oid", "objectFormat"], "no resolvable id: the packet shape is the old one");
    assert.equal(finalizeSessionCriticReview(plain).status, "completed");
    assert.equal(Object.hasOwn(readConsumedCandidateResult({ controlRoot: controlRootOf(fy), packetId: plain.packetId }).result, "rulesetId"), false);
  } finally { cleanup(fy); }
});

// C72 W4-K4 (C55 receipt half, AC-264 closest accepted criterion): the consumed RECEIPT names the loaded ruleset too (W3-K3 put the id into the packet and the result).
test("C72 W4-K4 C55: the consumed receipt carries rulesetId exactly when the result does, the key is optional and SHA256-shaped, and a receipt without it stays readable", () => {
  const fx = fixture();
  try {
    const id = "5".repeat(64);
    const request = registered(fx, { packetId: "4".repeat(32) });
    admitSessionCriticReview(request, { rulesetIdFn: () => id });
    assert.equal(finalizeSessionCriticReview(request).status, "completed");
    const { receipt } = readConsumedCandidateReceipt({ controlRoot: controlRootOf(fx), packetId: request.packetId });
    assert.equal(receipt.rulesetId, id, "the consumed receipt names the loaded ruleset");
    assert.equal(receipt.rulesetSha, fx.candidate, "rulesetSha keeps meaning the object id");
    assert.equal(validateSessionCriticReceipt(receipt), receipt);
    const { rulesetId, ...old } = receipt;
    assert.equal(validateSessionCriticReceipt(old), old, "an old receipt without the key stays readable");
    assert.throws(() => validateSessionCriticReceipt({ ...receipt, rulesetId: "not-a-digest" }), codeIs("SCF-RECEIPT"));
  } finally { cleanup(fx); }
  const fy = fixture();
  try {
    const plain = registered(fy, { packetId: "3".repeat(32) });
    admitSessionCriticReview(plain, { rulesetIdFn: () => null });
    assert.equal(finalizeSessionCriticReview(plain).status, "completed");
    assert.equal(Object.hasOwn(readConsumedCandidateReceipt({ controlRoot: controlRootOf(fy), packetId: plain.packetId }).receipt, "rulesetId"), false, "no id: the receipt keeps its old shape");
  } finally { cleanup(fy); }
});

test("D60 (a) a first admit that fails after the claim is completed by the second admit without manual deletion", () => {
  const fx = fixture();
  try {
    const request = registered(fx, { packetId: "8".repeat(32) });
    assert.throws(() => admitSessionCriticReview(request, {
      publishClaimedSessionAdmissionFn() { throw new Error("simulated failure after claim"); },
    }));
    const second = admitSessionCriticReview(request);
    assert.ok(["admitted", "already-admitted"].includes(second.status));
    assert.equal(second.packetId, request.packetId);
    assert.equal(admitSessionCriticReview(request).status, "already-admitted");
  } finally { cleanup(fx); }
});

test("D60 (b) a registration blocked by a held packet is refused with CGB-HELD naming the packet and the release verb", () => {
  const fx = fixture();
  try {
    const request = registered(fx, { packetId: "7".repeat(32) });
    admitSessionCriticReview(request);
    const controlRoot = join(fx.root, ".git", "agent-pipeline", "critic-packets");
    rmSync(join(controlRoot, "generic-batches"), { recursive: true, force: true });
    assert.throws(() => registerGenericCriticBatch({ repoRoot: fx.root, controlRoot, declaration: {
      taskId: fx.taskId, baseCommit: fx.base, candidateCommit: fx.candidate,
      logicalWorkIds: ["AC-1", "AC-2"], specPath: "specs/spec.md", guardrailPaths: [".claude/pipeline.yaml"],
      signedQualityImportAnchor: null, reviewUnitPath: "specs/review-unit.json",
    } }), (error) => error.code === "CGB-HELD" && error.message.includes("7".repeat(32)) && error.message.includes("release"));
  } finally { cleanup(fx); }
});

function lostIndexDeclaration(fx) {
  return { taskId: fx.taskId, baseCommit: fx.base, candidateCommit: fx.candidate,
    logicalWorkIds: ["AC-1", "AC-2"], specPath: "specs/spec.md", guardrailPaths: [".claude/pipeline.yaml"],
    signedQualityImportAnchor: null, reviewUnitPath: "specs/review-unit.json" };
}

test("D60 c3 (a) the exact reported state: a claimed packet of task T and candidate C with no batch index hit is refused CGB-HELD at registration and is resumed by the second admit", () => {
  const fx = fixture();
  try {
    const request = registered(fx, { packetId: "6".repeat(32) });
    assert.throws(() => admitSessionCriticReview(request, {
      publishClaimedSessionAdmissionFn() { throw new Error("simulated failure after claim"); },
    }));
    const controlRoot = join(fx.root, ".git", "agent-pipeline", "critic-packets");
    // The state the Toolbox reported: the claimed packet exists, the logical and origins index entries do not.
    rmSync(join(controlRoot, "generic-batches", "logical"), { recursive: true, force: true });
    rmSync(join(controlRoot, "generic-batches", "origins"), { recursive: true, force: true });
    assert.throws(() => registerGenericCriticBatch({ repoRoot: fx.root, controlRoot, declaration: lostIndexDeclaration(fx) }),
      (error) => error.code === "CGB-HELD" && error.message.includes("6".repeat(32)));
    const second = admitSessionCriticReview(request);
    assert.ok(["admitted", "already-admitted"].includes(second.status), `second admit status ${second.status}`);
    assert.equal(second.packetId, request.packetId);
  } finally { cleanup(fx); }
});

test("D60 c3 (b) the release verb end to end through its real CLI entry frees a held review unit and is idempotent", () => {
  const fx = fixture();
  try {
    const request = registered(fx, { packetId: "5".repeat(32) });
    admitSessionCriticReview(request);
    const controlRoot = join(fx.root, ".git", "agent-pipeline", "critic-packets");
    rmSync(join(controlRoot, "generic-batches"), { recursive: true, force: true });
    const declaration = lostIndexDeclaration(fx);
    assert.throws(() => registerGenericCriticBatch({ repoRoot: fx.root, controlRoot, declaration }), (error) => error.code === "CGB-HELD");
    const requestPath = writeScratchRequest(fx, "release-request.json", {
      schema: "pipeline.session-critic-release-request.v1", packetId: request.packetId, reason: "toolbox held packet closure" });
    const script = fileURLToPath(new URL("./session-critic-finalizer.mjs", import.meta.url));
    const run = () => spawnSync(process.execPath, [script, "release", "--root", fx.root, "--request", requestPath], { encoding: "utf8" });
    const first = run();
    assert.equal(first.status, 0, `${first.stdout}${first.stderr}`);
    const receipt = JSON.parse(first.stdout);
    assert.equal(receipt.status, "released");
    assert.equal(receipt.packetId, request.packetId);
    const audit = readFileSync(join(controlRoot, "released", "audit.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
    assert.equal(audit.length, 1);
    assert.equal(audit[0].packetId, request.packetId);
    assert.equal(audit[0].reason, "toolbox held packet closure");
    assert.equal(existsSync(join(controlRoot, request.packetId)), false);
    // The same candidate no longer meets CGB-HELD.
    const again = registerGenericCriticBatch({ repoRoot: fx.root, controlRoot, declaration });
    assert.match(again.memberSha256, /^[a-f0-9]{64}$/u);
    const second = run();
    assert.equal(second.status, 0, `${second.stdout}${second.stderr}`);
    assert.equal(JSON.parse(second.stdout).status, "already-released");
    assert.equal(readFileSync(join(controlRoot, "released", "audit.jsonl"), "utf8").trim().split("\n").length, 1);
  } finally { cleanup(fx); }
});

function failedAdmitWithLostIndex(fx, packetId) {
  const request = registered(fx, { packetId });
  assert.throws(() => admitSessionCriticReview(request, {
    publishClaimedSessionAdmissionFn() { throw new Error("simulated failure after claim"); },
  }));
  const controlRoot = join(fx.root, ".git", "agent-pipeline", "critic-packets");
  rmSync(join(controlRoot, "generic-batches", "logical"), { recursive: true, force: true });
  rmSync(join(controlRoot, "generic-batches", "origins"), { recursive: true, force: true });
  return { request, controlRoot };
}

test("D60 c4 (a) a held packet of a DIFFERENT candidate is refused CGB-HELD naming the packet and the release verb", () => {
  const fx = fixture();
  try {
    const { request, controlRoot } = failedAdmitWithLostIndex(fx, "4".repeat(32));
    writeFileSync(join(fx.root, "specs", "spec.md"), "# Spec\n\nOther candidate.\n");
    const other = commit(fx.root, "other candidate");
    assert.notEqual(other, fx.candidate);
    assert.throws(() => registerGenericCriticBatch({ repoRoot: fx.root, controlRoot, declaration: { ...lostIndexDeclaration(fx), candidateCommit: other } }),
      (error) => error.code === "CGB-HELD" && error.message.includes("4".repeat(32)) && error.message.includes("release"),
      "D60 c4 (a): registration of another candidate must name the held packet and the release verb");
    assert.throws(() => admitSessionCriticReview({ ...request, preflightInput: { ...request.preflightInput, candidate: other } }),
      undefined, "D60 c4 (a): admit of another candidate must not resume the held packet");
  } finally { cleanup(fx); }
});

test("D60 c4 (c) a republished index that conflicts with another batch fails closed with CGB-CONFLICT and keeps the foreign entry", () => {
  const fx = fixture();
  try {
    const { request, controlRoot } = failedAdmitWithLostIndex(fx, "3".repeat(32));
    const logicalDir = join(controlRoot, "generic-batches", "logical");
    mkdirSync(logicalDir, { recursive: true, mode: 0o700 });
    const foreignPath = join(logicalDir, `${sha256Canonical("AC-1")}.json`);
    const foreign = { schema: "pipeline.critic-generic-index.v1", kind: "logical", identity: "AC-1",
      batchRef: { batchId: "f".repeat(32), registrationSha256: "e".repeat(64) } };
    writeFileSync(foreignPath, canonicalJson(foreign), { mode: 0o600 });
    const before = readFileSync(foreignPath, "utf8");
    assert.throws(() => admitSessionCriticReview(request), (error) => error.code === "CGB-CONFLICT",
      "D60 c4 (c): the second admit must surface CGB-CONFLICT");
    assert.equal(readFileSync(foreignPath, "utf8"), before, "D60 c4 (c): the foreign entry is not overwritten");
  } finally { cleanup(fx); }
});

test("D60 path: failed admit after the claim, lost index, resume, finalize, export write and read, consumed reads", () => {
  const fx = fixture();
  try {
    const packetId = "2".repeat(32);
    const controlRoot = controlRootOf(fx);
    const { request } = e2eStep("first admit fails after the claim; batch index lost", () => failedAdmitWithLostIndex(fx, packetId));
    e2eStep("second admit resumes the same candidate", () => {
      const second = admitSessionCriticReview(request);
      assert.ok(["admitted", "already-admitted"].includes(second.status), `status ${second.status}`);
    });
    e2eStep("finalize", () => { assert.equal(finalizeSessionCriticReview(request).status, "completed"); });
    e2eStep("consumed receipt read", () => { assert.equal(readConsumedCandidateReceipt({ controlRoot, packetId }).receipt.packetId, packetId); });
    e2eStep("consumed session admission read (the review lineage input)", () => {
      assert.equal(readConsumedSessionAdmission({ controlRoot, packetId }).admission.packetId, packetId);
    });
    e2eStep("export write", () => {
      criticNotes(fx);
      assert.equal(exportSessionCriticEvidence(exportOptions(fx, packetId)).status, "exported");
    });
    e2eStep("export read back", () => {
      const dir = join(fx.root, `specs/alpha/evidence/critic/${packetId}`);
      assert.deepEqual(readdirSync(dir).sort(), [...EXPORT_FILES].sort());
      assert.equal(JSON.parse(readFileSync(join(dir, "index.json"), "utf8")).packetId, packetId);
    });
  } finally { cleanup(fx); }
});

test("D60 path release: a held packet blocking another candidate is released through the real CLI and the admitted candidate then succeeds", () => {
  const fx = fixture();
  try {
    const heldId = "1a".repeat(16);
    const { controlRoot } = e2eStep("held packet", () => failedAdmitWithLostIndex(fx, heldId));
    e2eStep("other candidate blocked", () => {
      writeFileSync(join(fx.root, "specs", "spec.md"), "# Spec\n\nOther candidate.\n");
      const other = commit(fx.root, "other candidate");
      assert.throws(() => registerGenericCriticBatch({ repoRoot: fx.root, controlRoot, declaration: { ...lostIndexDeclaration(fx), candidateCommit: other } }),
        (error) => error.code === "CGB-HELD");
    });
    e2eStep("release through the CLI", () => {
      const requestPath = writeScratchRequest(fx, "release-request.json", {
        schema: "pipeline.session-critic-release-request.v1", packetId: heldId, reason: "path verification" });
      const script = fileURLToPath(new URL("./session-critic-finalizer.mjs", import.meta.url));
      const run = spawnSync(process.execPath, [script, "release", "--root", fx.root, "--request", requestPath], { encoding: "utf8" });
      assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
      assert.equal(JSON.parse(run.stdout).status, "released");
    });
    e2eStep("next admit of the admitted candidate", () => {
      rmSync(join(controlRoot, "generic-batches"), { recursive: true, force: true });
      delete fx.batch;
      assert.equal(admitSessionCriticReview(registered(fx, { packetId: "1b".repeat(16) })).status, "admitted");
    });
  } finally { cleanup(fx); }
});

test("D60 c7 pin: a held packet of declaration task A does not hold a second declaration of another task, because the delivery target embeds that task's own record", () => {
  const fx = fixture();
  try {
    const { controlRoot } = failedAdmitWithLostIndex(fx, "9b".repeat(16));
    const record = JSON.parse(fx.recordBytes);
    const otherTask = "nova-b-other";
    writeFileSync(join(fx.root, `evidence/dispatch-record-${otherTask}.json`), `${JSON.stringify({ ...record, taskId: otherTask }, null, 2)}\n`);
    const other = commit(fx.root, "second delivery record, same source candidate");
    const declaration = { ...lostIndexDeclaration(fx), taskId: otherTask, candidateCommit: other };
    // declarationSource builds the target from the binding of declaration.taskId, so the target task IS the declaration task.
    assert.match(registerGenericCriticBatch({ repoRoot: fx.root, controlRoot, declaration }).memberSha256, /^[a-f0-9]{64}$/u,
      "D60 c7 pin: a different declaration task is registered, not refused");
    assert.equal(existsSync(join(controlRoot, "9b".repeat(16))), true, "the held packet of task A is untouched");
  } finally { cleanup(fx); }
});

// D60 c7: a real feature-course fixture (the shape of critic-dispatch-preflight.test.mjs prepareIndexedFeature).
function featureCourseFixture(featureId = "held-feature", logicalWorkIds = ["scope-one", "scope-two"], taskId = "feature-held-task") {
  const root = mkdtempSync(join(tmpdir(), "session-critic-feature-"));
  git(root, ["init", "-q", "-b", "main"]);
  mkdirSync(join(root, ".claude"), { recursive: true });
  mkdirSync(join(root, "governance", "guidelines"), { recursive: true });
  mkdirSync(join(root, "governance", "policies"), { recursive: true });
  writeFileSync(join(root, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\ngovernance:\n  guidelines_path: governance/guidelines\n  policies_path: governance/policies\n");
  writeFileSync(join(root, "governance", "guidelines", "review.md"), "Review changed code.\n");
  writeFileSync(join(root, "governance", "policies", "checklist.md"), "- verify\n");
  writeFileSync(join(root, ".gitignore"), "/evidence/\n");
  commit(root, "base");
  const prefix = `specs/${featureId}`;
  const specPath = `${prefix}/spec.md`, manifestPath = `${prefix}/lifecycle.json`, unitPath = `${prefix}/design/critic-review-unit.json`;
  mkdirSync(join(root, prefix, "design"), { recursive: true });
  mkdirSync(join(root, prefix, "evidence"), { recursive: true });
  writeFileSync(join(root, specPath), "# Complete behavior\nAC-1: deliver complete behavior\n");
  const unit = { schema: "pipeline.critic-review-unit.v1", kind: "feature-section", purpose: "Deliver one complete behavior", specPath, logicalWorkIds, criterionIds: ["AC-1"], deliveryBoundary: { mainRef: git(root, ["symbolic-ref", "HEAD"]) }, singletonRationale: null };
  writeFileSync(join(root, unitPath), JSON.stringify(unit));
  const manifest = { schema: "pipeline.feature-package.v1", feature: { id: featureId, rigor: 2 }, state: "approved", artifacts: [
    { class: "spec", path: specPath, sha256: sha(readFileSync(join(root, specPath))), authority: true, mutability: "mutable", retention: "active" },
    { class: "design", path: unitPath, sha256: sha(readFileSync(join(root, unitPath))), authority: false, mutability: "immutable", retention: "retain" }] };
  writeFileSync(join(root, manifestPath), JSON.stringify(manifest));
  const base = commit(root, "declare feature review unit");
  writeFileSync(join(root, specPath), "# Complete behavior\nAC-1: deliver complete behavior\nImplemented behavior.\n");
  manifest.artifacts[0].sha256 = sha(readFileSync(join(root, specPath)));
  writeFileSync(join(root, manifestPath), JSON.stringify(manifest));
  const candidate = commit(root, "integrate feature behavior");
  const record = { schema: "pipeline.dispatch-record.v3", taskId, agentType: "default", model: "gpt-5.6-luna", effort: "medium", rulesetSha: "b7797309cf6abe175fd52b0a8749d82b43714ea0", dispatcher: "elephant", outcome: "completed", commits: [candidate], candidateCommit: candidate, resultSha256: "a".repeat(64), log: [{ phase: "implement", toolUseCount: 1 }], report: { text: "done", changedFiles: [specPath] }, criticRequired: { schema: "pipeline.critic-required-decision.v1", trigger: { schema: "pipeline.critic-trigger-input.v1", rigorLevel: 2, riskClass: "high", riskFlag: true, diff: { mechanical: false, architecture: false, guardrails: true, security: false } }, appliedRow: "T1" } };
  mkdirSync(join(root, "evidence"), { recursive: true });
  writeFileSync(join(root, `evidence/dispatch-record-${taskId}.json`), JSON.stringify(record));
  const logPath = `${prefix}/evidence/targeted.log`, diagnosticPath = `${prefix}/evidence/diagnostic.json`, capturedPath = `evidence/${featureId}-targeted.log`;
  const diagnostic = produceCriticDiagnostic({ root, candidate, specPath, guardrailPaths: [".claude/pipeline.yaml", "governance/guidelines/review.md", "governance/policies/checklist.md"], command: [process.execPath, "-e", "process.exit(0)"], logPath: capturedPath });
  writeFileSync(join(root, logPath), readFileSync(join(root, capturedPath)));
  diagnostic.targeted.log.path = logPath;
  writeFileSync(join(root, diagnosticPath), JSON.stringify(diagnostic));
  for (const path of [logPath, diagnosticPath]) manifest.artifacts.push({ class: "candidate-evidence", path, sha256: sha(readFileSync(join(root, path))), authority: false, mutability: "immutable", retention: "retain" });
  writeFileSync(join(root, manifestPath), JSON.stringify(manifest));
  const registrationCommit = commit(root, "register captured feature diagnostics");
  const preflightInput = { root, base, candidate, specPath, guardrailPaths: [], evidencePaths: [diagnosticPath], priorCriticEvidencePath: null, courseContext: { featureId, registrationCommit, acceptedReference: null, criterionLocator: null, deltaRequestPath: null } };
  return { root, candidate, request: { preflightInput, taskId, projectId: "pipeline", sessionId: "feature-held-review", packetId: "9a".repeat(16), route: options({ taskId }).route } };
}

test("D60 c7 (a) the feature-request path: a packet left claimed without admission by a failed first admit is completed by the second admit", () => {
  const fx = featureCourseFixture();
  try {
    assert.throws(() => admitSessionCriticReview(fx.request, { publishClaimedSessionAdmissionFn() { throw new Error("simulated failure after claim"); } }));
    assert.equal(existsSync(join(controlRootOf(fx), fx.request.packetId)), true, "a claimed packet is held");
    let second;
    try { second = admitSessionCriticReview(fx.request); } catch (error) { second = { thrown: error.code ?? error.constructor.name, text: String(error.message).split("\n")[0] }; }
    assert.ok(["admitted", "already-admitted"].includes(second.status), `D60 c7 (a): second admit ended ${JSON.stringify(second)}`);
    assert.equal(second.packetId, fx.request.packetId);
  } finally { cleanup(fx); }
});

test("D60 c7 (a) pin: the feature-request completion is only for the same task; another task on the same packet id keeps the admission refusal", () => {
  const fx = featureCourseFixture();
  try {
    assert.throws(() => admitSessionCriticReview(fx.request, { publishClaimedSessionAdmissionFn() { throw new Error("simulated failure after claim"); } }));
    assert.throws(() => admitSessionCriticReview({ ...fx.request, taskId: "feature-other-task" }), (error) => error.code === "CPP-SESSION-ADMISSION");
    assert.equal(admitSessionCriticReview(fx.request).status, "admitted");
    assert.equal(admitSessionCriticReview(fx.request).status, "already-admitted");
  } finally { cleanup(fx); }
});

test("D60 c8 pin: the feature-request path refuses another candidate on its exact-candidate evidence binding, leaves the held packet alone, and the original request still completes", () => {
  const fx = featureCourseFixture();
  try {
    assert.throws(() => admitSessionCriticReview(fx.request, { publishClaimedSessionAdmissionFn() { throw new Error("simulated failure after claim"); } }));
    const heldDir = join(controlRootOf(fx), fx.request.packetId);
    assert.equal(existsSync(heldDir), true, "a claimed packet is held");
    const heldNames = readdirSync(heldDir).sort();
    writeFileSync(join(fx.root, "specs", "other-candidate.md"), "other\n");
    const other = commit(fx.root, "other candidate");
    assert.notEqual(other, fx.candidate);
    // C66 WP-8: the registration commit must be the candidate or after it, so the other request names its own (QG-04 restatement).
    const otherContext = { ...fx.request.preflightInput.courseContext, registrationCommit: other };
    assert.throws(() => admitSessionCriticReview({ ...fx.request, packetId: "9b".repeat(16), preflightInput: { ...fx.request.preflightInput, candidate: other, courseContext: otherContext } }),
      (error) => error.code === "CDP-EVIDENCE-BINDING", "D60 c8: another candidate is refused by the exact-candidate evidence binding, not resumed");
    assert.deepEqual(readdirSync(heldDir).sort(), heldNames, "D60 c8: the held packet is untouched");
    assert.equal(existsSync(join(controlRootOf(fx), "9b".repeat(16))), false, "D60 c8: the refused request claims no packet of its own");
    assert.equal(admitSessionCriticReview(fx.request).status, "admitted", "D60 c8: the original request completes the held packet");
  } finally { cleanup(fx); }
});

// D61: a REAL second process runs the real registration, is parked inside the transaction right after the
// transaction itself wrote owner.json (before any index entry), and is then SIGKILLed: the lock it leaves is
// the lock a consumer holds after an aborted registration.
async function abandonedRegistrationHolder(fx, moduleUrl = new URL("../lib/critic-generic-batch.mjs", import.meta.url).href) {
  const controlRoot = join(fx.root, ".git", "agent-pipeline", "critic-packets");
  mkdirSync(controlRoot, { recursive: true, mode: 0o700 });
  chmodSync(join(fx.root, ".git", "agent-pipeline"), 0o700);
  chmodSync(controlRoot, 0o700);
  const store = join(controlRoot, "generic-batches");
  const lock = join(store, "transaction.lock");
  const ownerFile = join(lock, "owner.json");
  const payload = JSON.stringify({ repoRoot: fx.root, controlRoot, declaration: {
    taskId: fx.taskId, baseCommit: fx.base, candidateCommit: fx.candidate,
    logicalWorkIds: ["AC-1", "AC-2"], specPath: "specs/spec.md", guardrailPaths: [".claude/pipeline.yaml"],
    signedQualityImportAnchor: null, reviewUnitPath: "specs/review-unit.json" } });
  const child = spawn(process.execPath, ["--input-type=module", "-e",
    "import crypto from 'node:crypto';import {syncBuiltinESMExports} from 'node:module';import {existsSync,writeSync} from 'node:fs';"
    + "const [,moduleUrl,ownerPath,input]=process.argv.slice(1);const real=crypto.randomBytes;"
    + "crypto.randomBytes=(...a)=>{if(existsSync(ownerPath)){writeSync(1,'held\\n');Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0);}return real(...a);};"
    + "syncBuiltinESMExports();const m=await import(moduleUrl);m.registerGenericCriticBatch(JSON.parse(input));",
    fx.root, moduleUrl, ownerFile, payload], { stdio: ["ignore", "pipe", "pipe"] });
  let errors = ""; child.stderr.on("data", (b) => { errors += b; });
  await new Promise((resolve, reject) => {
    child.stdout.on("data", (b) => { if (String(b).includes("held")) resolve(); });
    child.once("error", reject);
    child.once("exit", (code) => reject(new Error(`the owner ended (${code}) without holding a lock owner record: ${errors.slice(0, 400)}`)));
  });
  const kill = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const gone = new Promise((done) => child.once("exit", done)); child.kill("SIGKILL"); await gone;
  };
  return { child, kill, controlRoot, store, lock, ownerFile };
}
const FINALIZER_SCRIPT = fileURLToPath(new URL("./session-critic-finalizer.mjs", import.meta.url));
function runBatchRecoveryVerb(fx, verb, request) {
  const args = [FINALIZER_SCRIPT, verb, "--root", fx.root];
  if (request !== undefined) args.push("--request", writeScratchRequest(fx, `${verb}.json`, request));
  const run = spawnSync(process.execPath, args, { encoding: "utf8" });
  return { status: run.status, out: JSON.parse(run.stdout) };
}
const RECOVER_SCHEMA = "pipeline.session-critic-batch-recovery-request.v1";

test("D61 the real killed-child lock is inspected and recovered through the verbs, then admit succeeds", async () => {
  const fx = fixture(); let holder = null;
  try {
    holder = await abandonedRegistrationHolder(fx);
    await holder.kill();
    const held = (() => { try { batchFor(fx); } catch (error) { return error; } return null; })();
    assert.equal(held?.code, "CGB-HELD", "D61: the registration over the abandoned lock is refused CGB-HELD");
    assert.ok(held.message.includes("inspect-batch-recovery") && held.message.includes("recover-batch"), `D61: the CGB-HELD text names both verbs: ${held.message}`);
    const inspected = runBatchRecoveryVerb(fx, "inspect-batch-recovery");
    assert.equal(inspected.status, 0); assert.equal(inspected.out.status, "empty-store-held");
    const recovered = runBatchRecoveryVerb(fx, "recover-batch", { schema: RECOVER_SCHEMA, digestSha256: inspected.out.digestSha256 });
    assert.equal(recovered.status, 0); assert.equal(recovered.out.status, "released");
    assert.equal(existsSync(holder.lock), false);
    assert.equal(admitSessionCriticReview(registered(fx, { packetId: "d6".repeat(16) })).status, "admitted");
  } finally { if (holder) await holder.kill(); cleanup(fx); }
});

async function recoveredStore(fx) {
  const holder = await abandonedRegistrationHolder(fx);
  await holder.kill();
  const inspected = runBatchRecoveryVerb(fx, "inspect-batch-recovery").out;
  assert.equal(runBatchRecoveryVerb(fx, "recover-batch", { schema: RECOVER_SCHEMA, digestSha256: inspected.digestSha256 }).out.status, "released");
  return holder;
}

test("D61 path after recovery: admit, finalize, consumed receipt read, export write and read back over the recovered store", async () => {
  const fx = fixture(); let holder = null;
  try {
    holder = await recoveredStore(fx);
    const packetId = "d7".repeat(16);
    const controlRoot = controlRootOf(fx);
    const request = registered(fx, { packetId });
    e2eStep("admit", () => { assert.equal(admitSessionCriticReview(request).status, "admitted"); });
    e2eStep("finalize", () => { assert.equal(finalizeSessionCriticReview(request).status, "completed"); });
    e2eStep("consumed receipt read", () => { assert.equal(readConsumedCandidateReceipt({ controlRoot, packetId }).receipt.packetId, packetId); });
    e2eStep("export write and read back", () => {
      criticNotes(fx);
      assert.equal(exportSessionCriticEvidence(exportOptions(fx, packetId)).status, "exported");
      const dir = join(fx.root, `specs/alpha/evidence/critic/${packetId}`);
      assert.deepEqual(readdirSync(dir).sort(), [...EXPORT_FILES].sort());
    });
  } finally { if (holder) await holder.kill(); cleanup(fx); }
});

test("D61 path after recovery: an admitted packet over the recovered store can be blocked", async () => {
  const fx = fixture(); let holder = null;
  try {
    holder = await recoveredStore(fx);
    const request = registered(fx, { packetId: "d8".repeat(16) });
    admitSessionCriticReview(request);
    const blocked = blockCandidatePacket({ controlRoot: controlRootOf(fx), packetId: request.packetId, code: "CPP-TEST-BLOCK" });
    assert.equal(blocked.state.phase, "blocked");
  } finally { if (holder) await holder.kill(); cleanup(fx); }
});

test("D61 a live owner, a stale digest, a non-empty store and an ownerless lock are all refused typed; nothing is released", async () => {
  const fx = fixture(); let holder = null;
  try {
    holder = await abandonedRegistrationHolder(fx);
    const inspected = runBatchRecoveryVerb(fx, "inspect-batch-recovery").out;
    const recover = (digestSha256) => runBatchRecoveryVerb(fx, "recover-batch", { schema: RECOVER_SCHEMA, digestSha256 });
    let r = recover(inspected.digestSha256);
    assert.equal(r.status, 2); assert.equal(r.out.code, "CGB-RECOVERY-OWNER-LIVE");
    r = recover("0".repeat(64)); assert.equal(r.out.code, "CGB-RECOVERY-STALE");
    await holder.kill();
    writeFileSync(join(holder.store, "logical", "foreign.json"), "{}");
    const partial = runBatchRecoveryVerb(fx, "inspect-batch-recovery").out;
    assert.equal(partial.status, "partial-held");
    r = recover(partial.digestSha256); assert.equal(r.out.code, "CGB-RECOVERY-PARTIAL");
    rmSync(join(holder.store, "logical", "foreign.json"));
    rmSync(holder.ownerFile);
    const ownerless = runBatchRecoveryVerb(fx, "inspect-batch-recovery").out;
    assert.equal(ownerless.status, "empty-store-held");
    r = recover(ownerless.digestSha256); assert.equal(r.out.code, "CGB-RECOVERY-OWNER-UNPROVEN");
    assert.equal(existsSync(holder.lock), true);
  } finally { if (holder) await holder.kill(); cleanup(fx); }
});

test("invalid optional Critic selection retains V3, while valid selection binds before packet creation", () => {
  const fx = fixture();
  // A second admission on one batch needs the first packet consumed; the valid selection gets its own fixture.
  const approvedFx = fixture();
  try {
    const request = registered(fx, { packetId: "8".repeat(32) });
    const env = { CODEX_SESSION_ID: "fixture-codex-session" };
    const select = ({ runner, taskRoute }) => {
      assert.equal(runner, "codex");
      assert.equal(taskRoute, "duty.critic_high_risk");
      return { ok: true, status: "ready", modelId: "wrong-model", effort: "xhigh" };
    };
    // C71 F2 (AC-264): the duty follows the signed zone, never the trigger; these cases keep their high-risk assertions through a zone decision.
    admitSessionCriticReview(request, {
      modelRoleEnvironment: env, selectModelRoleForTaskFn: select, criticDutyFn: () => "critic_high_risk",
    });
    const common = git(fx.root, ["rev-parse", "--git-common-dir"]);
    const controlRoot = join(fx.root, common, "agent-pipeline", "critic-packets");
    const fallback = inspectClaimedSessionAdmission({ controlRoot, packetId: request.packetId });
    assert.equal(fallback.packet.route.modelTier, request.route.modelTier);
    assert.equal(Object.hasOwn(fallback.packet.request.sessionBinding, "modelRole"), false);
    const approvedRequest = registered(approvedFx, { packetId: "9".repeat(32) });
    const admitted = admitSessionCriticReview(approvedRequest, {
      modelRoleEnvironment: env, criticDutyFn: () => "critic_high_risk",
      selectModelRoleForTaskFn: () => ({ ok: true, status: "ready",
        runner: "codex", taskRoute: "duty.critic_high_risk",
        modelId: "new-reviewed-model", effort: request.route.effortTier,
        readbackSha256: "a".repeat(64), receiptSha256: "b".repeat(64) }),
    });
    assert.equal(admitted.status, "admitted");
    const readback = inspectClaimedSessionAdmission({
      controlRoot: join(approvedFx.root, common, "agent-pipeline", "critic-packets"), packetId: approvedRequest.packetId,
    });
    assert.equal(readback.packet.route.modelTier, "new-reviewed-model");
    assert.deepEqual(readback.packet.request.sessionBinding.modelRole, {
      schema: "pipeline.session-critic-model-role.v1", runner: "codex",
      taskRoute: "duty.critic_high_risk", modelId: "new-reviewed-model",
      effort: request.route.effortTier, readbackSha256: "a".repeat(64), receiptSha256: "b".repeat(64),
    });
  } finally { cleanup(fx); cleanup(approvedFx); }
});

test("an admitted exact session model survives finalization without reselecting the V3 model", () => {
  for (const [runner, provider, env] of [
    ["codex", "openai", { CODEX_SESSION_ID: "fixture-codex-session" }],
    ["claude", "anthropic", { CLAUDE_CODE_SESSION_ID: "fixture-claude-session" }],
  ]) {
    const fx = fixture();
    try {
      const request = registered(fx, { packetId: "a".repeat(32),
        route: { ...options(fx).route, runner, provider } });
      let selections = 0;
      const zoneDecision = { criticDutyFn: () => "critic_high_risk" };
      admitSessionCriticReview(request, {
        modelRoleEnvironment: env, ...zoneDecision,
        selectModelRoleForTaskFn: ({ runner: selectedRunner, taskRoute }) => {
          selections += 1;
          assert.equal(selectedRunner, runner);
          assert.equal(taskRoute, "duty.critic_high_risk");
          return { ok: true, status: "ready", runner, taskRoute,
            modelId: "new-reviewed-model", effort: request.route.effortTier,
            readbackSha256: "a".repeat(64), receiptSha256: "b".repeat(64) };
        },
      });
      assert.throws(() => finalizeSessionCriticReview({ ...request,
        route: { ...request.route, effortTier: "medium" } }, zoneDecision),
      (error) => error.code === "SCF-MODEL-ROLE");
      const finalized = finalizeSessionCriticReview(request, {
        ...zoneDecision, selectModelRoleForTaskFn: () => { throw new Error("must not reselect after launch"); },
      });
      assert.equal(finalized.status, "completed");
      assert.equal(finalized.receipt.reviewPass, true);
      assert.equal(selections, 1);
    } finally { cleanup(fx); }
  }
});

test("missing optional model selection retains the independently admitted V3 Critic route", () => {
  const fx = fixture();
  // A second admission on one batch needs the first packet consumed; the throwing selector gets its own fixture.
  const throwingFx = fixture();
  try {
    const request = registered(fx, { packetId: "7".repeat(32) });
    admitSessionCriticReview(request, {
      modelRoleEnvironment: { CODEX_SESSION_ID: "fixture-codex-session" },
      selectModelRoleForTaskFn: () => ({ ok: true, status: "legacy-v3", runner: "codex",
        taskRoute: "duty.critic_high_risk", diagnostic: "MODEL-ROLE-SELECT-STORE-UNAVAILABLE" }),
    });
    const common = git(fx.root, ["rev-parse", "--git-common-dir"]);
    const readback = inspectClaimedSessionAdmission({
      controlRoot: join(fx.root, common, "agent-pipeline", "critic-packets"), packetId: request.packetId,
    });
    assert.equal(readback.packet.route.modelTier, request.route.modelTier);
    assert.equal(Object.hasOwn(readback.packet.request.sessionBinding, "modelRole"), false);
    const throwingRequest = registered(throwingFx, { packetId: "6".repeat(32) });
    admitSessionCriticReview(throwingRequest, {
      modelRoleEnvironment: { CODEX_SESSION_ID: "fixture-codex-session" },
      selectModelRoleForTaskFn: () => { throw new Error("optional selector unavailable"); },
    });
    const throwingReadback = inspectClaimedSessionAdmission({
      controlRoot: join(throwingFx.root, common, "agent-pipeline", "critic-packets"),
      packetId: throwingRequest.packetId,
    });
    assert.equal(throwingReadback.packet.route.modelTier, request.route.modelTier);
    assert.equal(Object.hasOwn(throwingReadback.packet.request.sessionBinding, "modelRole"), false);
  } finally { cleanup(fx); cleanup(throwingFx); }
});

test("the duty follows the signed zone, not the trigger, when optional selection is unavailable", () => {
  // C71 F2 (AC-264): T2 without a signed zone is the normal duty; the zone decision alone selects the high-risk duty, whatever the trigger.
  for (const [trigger, zoneDuty, expected] of [["T2", undefined, "duty.critic_normal"], ["T3", undefined, "duty.critic_normal"],
    ["T2", "critic_high_risk", "duty.critic_high_risk"], ["T3", "critic_high_risk", "duty.critic_high_risk"]]) {
    const fx = fixture();
    try {
      const request = registered(fx, { trigger });
      admitSessionCriticReview(request, {
        ...(zoneDuty === undefined ? {} : { criticDutyFn: () => zoneDuty }),
        modelRoleEnvironment: { CODEX_SESSION_ID: "fixture-codex-session" },
        selectModelRoleForTaskFn: ({ runner, taskRoute }) => {
          assert.equal(runner, "codex");
          assert.equal(taskRoute, expected);
          return { ok: false, status: "unavailable" };
        },
      });
      const common = git(fx.root, ["rev-parse", "--git-common-dir"]);
      const readback = inspectClaimedSessionAdmission({
        controlRoot: join(fx.root, common, "agent-pipeline", "critic-packets"), packetId: request.packetId,
      });
      assert.equal(readback.packet.route.modelTier, request.route.modelTier);
      assert.equal(Object.hasOwn(readback.packet.request.sessionBinding, "modelRole"), false);
    } finally { cleanup(fx); }
  }
});

// C71 F2 (ADR-0024 addendum 2026-11-29, AC-264): admission and finalization read the SAME zone decision as the dispatch preflight; T1 and T2 alone never select the high-risk duty.
function zoneAdmitDeps(request, seen, effort = request.route.effortTier) {
  return { modelRoleEnvironment: { CODEX_SESSION_ID: "fixture-codex-session" },
    selectModelRoleForTaskFn: ({ runner, taskRoute }) => { seen.push(taskRoute);
      return { ok: true, status: "ready", runner, taskRoute, modelId: "zone-model", effort, readbackSha256: "a".repeat(64), receiptSha256: "b".repeat(64) }; } };
}
test("C71 F2 a T1 admission with no signed zone seals duty.critic_normal and finalization agrees", () => {
  const fx = fixture();
  try {
    const request = registered(fx, { packetId: "5".repeat(32) });
    const seen = [];
    admitSessionCriticReview(request, zoneAdmitDeps(request, seen));
    assert.deepEqual(seen, ["duty.critic_normal"]);
    const common = git(fx.root, ["rev-parse", "--git-common-dir"]);
    const readback = inspectClaimedSessionAdmission({ controlRoot: join(fx.root, common, "agent-pipeline", "critic-packets"), packetId: request.packetId });
    assert.equal(readback.packet.request.sessionBinding.modelRole?.taskRoute, "duty.critic_normal");
    const finalized = finalizeSessionCriticReview(request, { selectModelRoleForTaskFn: () => { throw new Error("must not reselect after launch"); } });
    assert.equal(finalized.status, "completed");
  } finally { cleanup(fx); }
});
test("C71 F2 a high-risk duty sealed at admission is refused at finalization once the zone decision no longer holds", () => {
  const fx = fixture();
  try {
    const request = registered(fx, { packetId: "4".repeat(32) });
    const seen = [];
    admitSessionCriticReview(request, { ...zoneAdmitDeps(request, seen), criticDutyFn: () => "critic_high_risk" });
    assert.deepEqual(seen, ["duty.critic_high_risk"]);
    assert.throws(() => finalizeSessionCriticReview(request), (error) => error.code === "SCF-MODEL-ROLE");
    assert.equal(finalizeSessionCriticReview(request, { criticDutyFn: () => "critic_high_risk" }).status, "completed");
  } finally { cleanup(fx); }
});
test("C71 F2 criticDutyForPreflight reads the signed Spec at the candidate and the reviewed range", () => {
  assert.equal(typeof finalizerModule.criticDutyForPreflight, "function");
  const zoneSpec = "# Spec\n\n## Critical zones\n\n- `src/auth/**` — the PIN check\n";
  const root = mkdtempSync(join(tmpdir(), "session-critic-zone-"));
  try {
    git(root, ["init", "-q", "-b", "main"]);
    mkdirSync(join(root, ".claude")); mkdirSync(join(root, "specs")); mkdirSync(join(root, "src", "auth"), { recursive: true });
    writeFileSync(join(root, "specs", "spec.md"), zoneSpec);
    writeFileSync(join(root, "src", "auth", "a.txt"), "a\n");
    writeFileSync(join(root, "README.md"), "r\n");
    const base = commit(root, "base");
    writeFileSync(join(root, "README.md"), "r2\n");
    const docsOnly = commit(root, "docs only");
    writeFileSync(join(root, "src", "auth", "a.txt"), "b\n");
    const touching = commit(root, "touches the zone");
    const statePath = join(root, ".claude", "pipeline-state.json");
    const bind = (sha256) => writeFileSync(statePath, `${JSON.stringify({ planApproved: true, planApproval: { schema: "pipeline.plan-approval.v9", designApprovalBinding: { sources: { spec: { path: "specs/spec.md", sha256 } } } } })}\n`);
    const dutyOf = (candidate) => finalizerModule.criticDutyForPreflight({ root, preflight: { base: { commit: base }, candidate: { commit: candidate }, dispatch: { reviewerInput: { specPath: "specs/spec.md" } } } });
    assert.equal(dutyOf(touching), "critic_normal", "no approval: no zone");
    bind(createHash("sha256").update(zoneSpec).digest("hex"));
    assert.equal(dutyOf(touching), "critic_high_risk");
    assert.equal(dutyOf(docsOnly), "critic_normal", "a zone the reviewed range does not touch");
    bind("0".repeat(64));
    assert.equal(dutyOf(touching), "critic_normal", "drifted bytes: nothing in the Spec is signed");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("normal fresh-session finalization consumes the prelaunch packet, reads back, and emits", () => {
  const fx = fixture({ targetedExitCode: 1 });
  try {
    let consumeCalls = 0;
    const result = finalizeSessionCriticReview(preadmitted(fx, { eventOutPath: "evidence/review-action.json", featureId: "nova-b" }), {
      consumeCandidatePacketFn: (...args) => { consumeCalls += 1; return consumeCandidatePacket(...args); },
    });
    assert.equal(result.status, "completed");
    assert.equal(result.receipt.schema, SESSION_CRITIC_RECEIPT_SCHEMA);
    assert.equal(result.receipt.assurance, SESSION_CRITIC_ASSURANCE);
    assert.equal(result.receipt.reviewPass, true);
    const packet = JSON.parse(readFileSync(join(fx.root, ".git", "agent-pipeline", "critic-packets", "1".repeat(32), "packet.json")));
    assert.equal(packet.diagnostics.items[0].status.fullVerify, "not-run");
    assert.equal(packet.diagnostics.items[0].status.targeted, "failed");
    assert.equal(result.event.reasonCode, "REVIEW_PASSED");
    assert.match(result.event.correlation.requestId, /^[a-f0-9]{64}$/u);
    assert.equal(consumeCalls, 2, "accepted means first durable consume plus identical replay readback");
    assert.equal(existsSync(join(fx.root, ".git", "agent-pipeline", "critic-packets", "1".repeat(32), "checkout")), false);
    assert.deepEqual(JSON.parse(readFileSync(join(fx.root, "evidence", "review-action.json"), "utf8")), result.event);
    const serialized = JSON.stringify({ receipt: result.receipt, event: result.event });
    for (const forbidden of ["runner", "provider", "modelTier", "effortTier", "routeId"]) assert.equal(serialized.includes(forbidden), false, forbidden);
  } finally { cleanup(fx); }
});

// C28-CRITIC-TOIL (AC-108): the finalize result shows the model verdict, the policy decision and the remaining findings as three separate things, and the next step follows the policy.
test("a minor-only round with pass false completes as passed by policy and its display says so without asking for another round", () => {
  const fx = fixture({ targetedExitCode: 1 });
  try {
    const minor = { gap: "gap", risk: "risk", severity: "minor", evidence: "a:1", spec_ref: "AC-1" };
    const result = finalizeSessionCriticReview(preadmitted(fx, { packetId: "4".repeat(32), verdict: verdict({ pass: false, findings: [minor] }) }));
    assert.equal(result.status, "completed");
    assert.equal(result.receipt.reviewPass, true);
    assert.deepEqual(result.display.modelVerdict, { pass: false });
    assert.equal(result.display.policyDecision.reviewPass, true);
    assert.deepEqual(result.display.remainingFindings, { total: 1, blocker: 0, major: 0, minor: 1 });
    assert.match(result.display.nextStep, /passed by policy/u);
    assert.doesNotMatch(result.display.nextStep, /open the next round/u);
  } finally { cleanup(fx); }
});

test("a schema-invalid or contradictory verdict fails before packet or event publication", () => {
  const fx = fixture();
  try {
    assert.throws(() => finalizeSessionCriticReview(options(fx, { verdict: { pass: true } })), (error) => error instanceof SessionCriticFinalizerError && error.code === "SCF-VERDICT-SCHEMA");
    assert.throws(() => finalizeSessionCriticReview(options(fx, {
      packetId: "2".repeat(32),
      verdict: verdict({ findings: [{ gap: "gap", risk: "risk", severity: "major", evidence: "a:1", spec_ref: "AC-1" }] }),
    })), (error) => error instanceof SessionCriticFinalizerError && error.code === "SCF-VERDICT-CONTRADICTION");
    assert.equal(existsSync(join(fx.root, "evidence", "review-action.json")), false);
    assert.equal(existsSync(join(fx.root, ".git", "agent-pipeline", "critic-packets")), false);
  } finally { cleanup(fx); }
});

test("an event write failure reports source-complete and a closed identical-only retry", () => {
  const fx = fixture();
  try {
    const result = finalizeSessionCriticReview(preadmitted(fx, { packetId: "3".repeat(32), eventOutPath: "evidence/review-action.json" }), {
      writeGovernanceReviewActionFn: () => { throw Object.assign(new Error("disk"), { code: "GRA-OUTPUT-WRITE" }); },
    });
    assert.equal(result.status, "source-complete/event-unavailable");
    assert.equal(result.receipt.reviewPass, true);
    assert.equal(result.retry.event.reasonCode, "REVIEW_PASSED");
    assert.equal(existsSync(join(fx.root, "evidence", "review-action.json")), false);
    const durable = JSON.parse(readFileSync(join(fx.root, ".git", "agent-pipeline", "critic-packets", "3".repeat(32), "receipt.json"), "utf8"));
    assert.deepEqual(durable.body, result.receipt);
  } finally { cleanup(fx); }
});

test("review action construction cannot occur before identical consume readback", () => {
  const fx = fixture();
  try {
    let consumes = 0;
    let builds = 0;
    assert.throws(() => finalizeSessionCriticReview(preadmitted(fx, {
      packetId: "7".repeat(32),
      eventOutPath: "evidence/review-action.json",
    }), {
      consumeCandidatePacketFn: (...args) => {
        consumes += 1;
        const result = consumeCandidatePacket(...args);
        return consumes === 2 ? { ...result, replay: false } : result;
      },
      buildGovernanceReviewActionFn: () => { builds += 1; throw new Error("must not run"); },
    }), (error) => error instanceof SessionCriticFinalizerError && error.code === "SCF-RECEIPT-READBACK");
    assert.equal(consumes, 2);
    assert.equal(builds, 0);
    assert.equal(existsSync(join(fx.root, "evidence", "review-action.json")), false);
  } finally { cleanup(fx); }
});

// A root-authored candidate has an empty-tree base, which is a bare tree OID with no commit: it cannot hold the
// review-unit declaration the generic Critic batch reads at its base (critic-generic-batch.mjs reviewUnitSource;
// skills/critic-review/SKILL.md: "the Coordinator commits the meaningful review-unit declaration at the batch base").
// 096033a2f recorded this; d02409a8a made the generic batch the product contract. This case pins that contract.
test("a root-authored candidate keeps its empty-tree base but cannot register a generic batch review unit", () => {
  const fx = fixture({ rootCandidate: true });
  try {
    assert.equal(fx.base, git(fx.root, ["hash-object", "-t", "tree", "--stdin"], { input: "" }));
    assert.throws(() => batchFor(fx), (error) => error.code === "CGB-REVIEW-UNIT-BINDING");
  } finally { cleanup(fx); }
});

test("findings emit REVIEW_FINDINGS", () => {
  const fx = fixture();
  try {
    const finding = { gap: "missing edge", risk: "failure", severity: "minor", evidence: "specs/spec.md:1", spec_ref: "AC-1" };
    const request = preadmitted(fx, {
      packetId: "4".repeat(32),
      verdict: verdict({ findings: [finding], pass: false }),
      eventOutPath: "evidence/review-action.json",
    });
    const controlRoot = join(fx.root, git(fx.root, ["rev-parse", "--git-common-dir"]), "agent-pipeline", "critic-packets");
    const readback = inspectClaimedSessionAdmission({ controlRoot, packetId: request.packetId });
    assert.equal(readback.packet.references.some(({ path }) => path === fx.recordPath), false);
    assert.equal(readback.packet.coordinatorOnly.localDispatchEvidence.recordSha256,
      createHash("sha256").update(readFileSync(join(fx.root, fx.recordPath))).digest("hex"));
    const result = finalizeSessionCriticReview(request);
    assert.equal(result.event.reasonCode, "REVIEW_FINDINGS");
    assert.equal(result.receipt.reviewRange.base, fx.base);
    assert.equal(result.receipt.candidate.commit, fx.candidate);
  } finally { cleanup(fx); }
});

test("dispatch record drift after admission blocks finalization", () => {
  const fx = fixture({ taskId: "ALF-HISTORICAL-01" });
  try {
    const request = preadmitted(fx, { packetId: "b".repeat(32) });
    writeFileSync(join(fx.root, fx.recordPath), "{\n  \"schema\": \"pipeline.dispatch-record.v3\"\n}\n");
    const driftCandidate = commit(fx.root, "dispatch record drift");
    writeFileSync(join(fx.root, "evidence", "verify.json"), `${JSON.stringify(produceCriticDiagnostic({ root: fx.root, candidate: driftCandidate, specPath: "specs/spec.md", guardrailPaths: [".claude/pipeline.yaml"], command: [process.execPath, "-e", "console.log('record drift candidate')"], logPath: "evidence/record-drift-targeted.log" }))}\n`);
    const driftedRequest = { ...request, preflightInput: { ...request.preflightInput, candidate: driftCandidate } };
    assert.throws(() => finalizeSessionCriticReview(driftedRequest),
      (error) => error instanceof SessionCriticFinalizerError && error.code === "SCF-PRELAUNCH-BINDING");
  } finally { cleanup(fx); }
});

test("receipt validation is closed and refuses provider metadata", () => {
  const fx = fixture();
  try {
    const receipt = finalizeSessionCriticReview(preadmitted(fx, { packetId: "5".repeat(32) })).receipt;
    assert.throws(() => validateSessionCriticReceipt({ ...receipt, provider: "openai" }), (error) => error instanceof SessionCriticFinalizerError && error.code === "SCF-RECEIPT");
  } finally { cleanup(fx); }
});

test("closed CLI admits before verdict and finalizes only that durable packet", () => {
  const fx = fixture({ taskId: "ALF-CLI-HISTORY-01" });
  try {
    // The CLI only reads physical scratch request files, and a non-feature review names its registered batch (v3).
    const requestPath = writeScratchRequest(fx, "finalize-request.json", cliBatchRequest(fx));
    const admission = runSessionCriticFinalizerCli(["admit", "--root", fx.root, "--request", requestPath]);
    assert.equal(admission.exitCode, 0);
    assert.equal(admission.output.schema, "pipeline.session-critic-prelaunch-admission.v1");
    assert.equal(admission.output.packetId, "6".repeat(32));
    // C66 CD1 (2): the request may carry the Coordinator's explicit yes to a new full round (a boolean only).
    assert.equal(runSessionCriticFinalizerCli(["admit", "--root", fx.root, "--request", writeScratchRequest(fx, "confirm-true.json", cliBatchRequest(fx, { confirmFullRound: true }))]).exitCode, 0);
    const notBoolean = runSessionCriticFinalizerCli(["admit", "--root", fx.root, "--request", writeScratchRequest(fx, "confirm-text.json", cliBatchRequest(fx, { confirmFullRound: "yes" }))]);
    assert.equal(notBoolean.exitCode, 2);
    assert.equal(notBoolean.output.code, "SCF-REQUEST");
    writeFileSync(join(fx.root, "evidence", "critic-verdict.json"), `${JSON.stringify(verdict())}\n`);
    const result = runSessionCriticFinalizerCli(["finalize", "--root", fx.root, "--request", requestPath],
      { readOriginalSourceReturnFn: originStub() });
    assert.equal(result.exitCode, 0);
    assert.equal(result.output.status, "completed");
    assert.equal(result.output.receipt.session.id, "session-cli-1");
  } finally { cleanup(fx); }
});

// C33A (AC-108): a Critic round skipped by a PO exception, through the real verbs: request, clearing, finalize without any Critic verdict.
test("C33A scope round: po-exception-request writes the request, signature mode refuses without a proof, chat mode clears and finalizes a po-exception receipt, never a Critic pass", async () => {
  const fx = fixture({ taskId: "ALF-CPE-ROUND-01" });
  try {
    const finalizeRequest = cliBatchRequest(fx, { event: null });
    const requestPath = writeScratchRequest(fx, "finalize-request.json", finalizeRequest);
    assert.equal(runSessionCriticFinalizerCli(["admit", "--root", fx.root, "--request", requestPath]).exitCode, 0);
    const spec = { schema: "pipeline.critic-po-exception-spec.v1", featureId: "alfred-epic", finalize: finalizeRequest, scope: { kind: "round" },
      reason: "The PO accepts this round without a Critic because it costs too much.", openFindings: [{ severity: "minor", title: "A readable minor of a skipped part", source: "entry core return 2" }],
      expiresAt: "2099-01-01T00:00:00.000Z" };
    const specPath = writeScratchRequest(fx, "po-exception-spec.json", spec);
    const written = runSessionCriticFinalizerCli(["po-exception-request", "--root", fx.root, "--request", specPath]);
    assert.equal(written.exitCode, 0, JSON.stringify(written.output));
    assert.equal(written.output.status, "request-written");
    assert.equal(written.output.mode, "signature", "unset mode is signature");
    assert.match(written.output.requestPath, /^scratch\/critic-po-exception-request-[a-f0-9]{16}\.json$/u);
    // C34-F1b: the signing step is the shared copy-safe block, never a line the agent assembles from a placeholder text.
    const { renderPoTerminalCommand } = await import("../lib/copy-safe-command.mjs");
    assert.equal(written.output.poCommand, renderPoTerminalCommand({ label: "PO signs the Critic PO exception", executable: process.execPath,
      argv: [fileURLToPath(new URL("./po-human-approval.mjs", import.meta.url)), "sign-intent", "--repo-root", fx.root, "--request", written.output.requestPath] }).text);
    assert.ok(written.output.poCommand.split("\n").every((line) => line.length <= 72), written.output.poCommand);
    assert.match(written.output.next, /poCommand/u); assert.doesNotMatch(written.output.next, /<requestPath>/u);
    assert.equal(JSON.parse(readFileSync(join(fx.root, written.output.requestPath), "utf8")).scope.kind, "round");
    // Signature mode needs the PO's proof; the agent cannot supply one, and nothing is consumed by the refusal.
    const refused = runSessionCriticFinalizerCli(["po-exception-finalize", "--root", fx.root, "--request", specPath]);
    assert.equal(refused.exitCode, 2);
    assert.equal(refused.output.code, "CPE-PROOF-REQUIRED");
    // Chat mode: the attributed record clears it and the finalizer consumes the admitted packet with no verdict file.
    const done = runSessionCriticFinalizerCli(["po-exception-finalize", "--root", fx.root, "--request", specPath], { readApprovalModeFn: () => ({ mode: "chat" }) });
    assert.equal(done.exitCode, 0, JSON.stringify(done.output));
    const finalization = done.output.finalization;
    assert.equal(finalization.status, "completed");
    assert.equal(finalization.receipt.independence, "po-exception");
    assert.equal(finalization.receipt.reviewPass, true);
    assert.equal(finalization.receipt.session.freshContext, false);
    assert.match(finalization.receipt.session.id, /^po-exception-[a-f0-9]{16}$/u);
    assert.equal(finalization.receipt.poException.mode, "chat-attributed-unattested");
    assert.equal(finalization.display.poException.report[0], "Critic skipped by PO exception (chat-attributed-unattested): 1 open findings");
    assert.equal(finalization.independence, "po-exception");
    const { readBoundConsumedCriticReceipt } = await import("../lib/review-admission-read.mjs");
    const bound = readBoundConsumedCriticReceipt({ gitCommonDir: join(fx.root, ".git"), criticPacketId: "6".repeat(32),
      candidate: { commit: finalization.receipt.candidate.commit, tree: finalization.receipt.candidate.tree } });
    assert.equal(bound.poException.openFindings.length, 1);
    assert.equal(bound.critic.reviewPass, true);
  } finally { cleanup(fx); }
});

test("CLI refuses a valid returned verdict when no prelaunch admission exists", () => {
  const fx = fixture();
  try {
    writeFileSync(join(fx.root, "evidence", "critic-verdict.json"), `${JSON.stringify(verdict())}\n`);
    // A physical scratch request gets past the request-file check; admission is looked up before any batch is consulted.
    const requestPath = writeScratchRequest(fx, "finalize-request.json", cliRequest(fx));
    const result = runSessionCriticFinalizerCli(["finalize", "--root", fx.root, "--request", requestPath]);
    assert.equal(result.exitCode, 2);
    assert.equal(result.output.code, "SCF-PRELAUNCH-ADMISSION");
    assert.equal(existsSync(join(fx.root, ".git", "agent-pipeline", "critic-packets", "6".repeat(32))), false);
  } finally { cleanup(fx); }
});

test("CLI closes argv/request vocabulary and reports typed exit-2 errors", () => {
  const fx = fixture();
  try {
    writeFileSync(join(fx.root, "evidence", "critic-verdict.json"), `${JSON.stringify(verdict())}\n`);
    // The bad request must be a physical scratch file: anywhere else it is refused as a request file, not as a vocabulary violation.
    const badRequest = writeScratchRequest(fx, "bad-request.json", { ...cliRequest(fx), command: "extra" });
    for (const [result, code] of [
      [runSessionCriticFinalizerCli(["finalize", "--root", fx.root]), "SCF-USAGE"],
      [runSessionCriticFinalizerCli(["finalize", "--root", fx.root, "--request", badRequest]), "SCF-REQUEST"],
      [runSessionCriticFinalizerCli(["finalize", "--root", fx.root, "--request", "../outside.json"]), "SCF-REQUEST-FILE"],
    ]) {
      assert.equal(result.exitCode, 2);
      assert.equal(result.output.schema, SESSION_CRITIC_CLI_ERROR_SCHEMA);
      assert.equal(result.output.status, "rejected");
      assert.equal(result.output.code, code);
    }
    assert.equal(existsSync(join(fx.root, ".git", "agent-pipeline", "critic-packets")), false);
  } finally { cleanup(fx); }
});

const ORIGIN_UNAVAILABLE = "SCF-ORIGINAL-SOURCE-UNAVAILABLE";
const ORIGIN_BINDING = "SCF-ORIGINAL-SOURCE-BINDING";
function codeIs(code) { return (error) => error instanceof SessionCriticFinalizerError && error.code === code; }

// PF-93: a packet claimed before the binding carried an assurance field holds the OLD key set and the OLD digest on disk.
// Rewrite a freshly admitted packet into that stored form (or a tampered variant of it) and re-seal the digest chain
// (packet bindings, state, claim, admission) exactly as the old creator would have sealed it.
function legacyBindingVariant(kind, body) {
  const legacyId = sha256Canonical(body);
  switch (kind) {
    case "legacy": return { ...body, snapshotId: legacyId };
    case "extra-key": return { ...body, snapshotId: legacyId, extra: "x" };
    case "wrong-snapshot": return { ...body, snapshotId: "0".repeat(64) };
    case "assurance-null-old-digest": return { ...body, assurance: null, snapshotId: legacyId };
    case "attested-old-digest": return { ...body, assurance: "orchestrator-attested", snapshotId: legacyId };
    default: throw new Error(kind);
  }
}
function rewriteAsLegacyPacket(fx, packetId, kind) {
  const dir = join(fx.root, ".git", "agent-pipeline", "critic-packets", packetId);
  const read = (name) => JSON.parse(readFileSync(join(dir, name), "utf8"));
  const write = (name, value) => { rmSync(join(dir, name), { force: true }); writeFileSync(join(dir, name), canonicalJson(value), { mode: 0o600 }); };
  const packet = read("packet.json");
  const { assurance, snapshotId, ...body } = packet.coordinatorOnly.localDispatchEvidence;
  packet.coordinatorOnly = { localDispatchEvidence: legacyBindingVariant(kind, body) };
  packet.bindings.coordinatorOnlySha256 = sha(canonicalJson(packet.coordinatorOnly));
  const digest = sha(canonicalJson(packet));
  // The old creator sealed the claim over the prepared state of ITS packet digest: re-chain claim.priorStateDigest to the
  // prepared record of the rewritten packet (readConsumedSessionAdmission recomputes exactly this record).
  const preparedState = { ...read("state.json"), packetDigest: digest, revision: 1, priorStateDigest: null, phase: "prepared", body: { code: "CPP-PREPARED" }, timestamp: packet.createdAt };
  const state = read("state.json"); state.packetDigest = digest;
  const claim = read("claim.json"); claim.packetDigest = digest;
  claim.priorStateDigest = sha(canonicalJson(preparedState)); state.priorStateDigest = claim.priorStateDigest;
  const admission = read("session-admission.json"); admission.packetDigest = digest; admission.claimSha256 = sha(canonicalJson(claim));
  write("packet.json", packet); write("state.json", state); write("claim.json", claim); write("session-admission.json", admission);
  return { dir, body };
}
// The pre-assurance creator: the current binding minus the assurance key, snapshotId over the old key set.
function legacyBindingFn(args) {
  const { assurance, snapshotId, ...body } = createLocalDispatchEvidenceBinding(args);
  return { ...body, snapshotId: sha256Canonical(body) };
}
function controlRootOf(fx) { return join(fx.root, ".git", "agent-pipeline", "critic-packets"); }
// The batch reservation written at admit pins the packet digest, the claim digest and a source digest that embeds the
// packet digest. Re-seal it the way the old creator would have sealed it for the legacy packet (same chain, mode 0o600).
function resealReservationForLegacyPacket(fx, request) {
  const packetDir = join(controlRootOf(fx), request.packetId);
  const batchDir = join(controlRootOf(fx), "generic-batches", request.genericBatchRef.batchId);
  const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));
  const reservationPath = join(batchDir, "full-admission.json");
  const reservation = readJson(reservationPath);
  const packetDigest = sha(canonicalJson(readJson(join(packetDir, "packet.json"))));
  const claimSha256 = sha(canonicalJson(readJson(join(packetDir, "claim.json"))));
  const registration = readJson(join(batchDir, "registration.json"));
  const member = readJson(join(batchDir, "members", `${request.genericBatchRef.memberSha256}.json`));
  reservation.packetDigest = packetDigest;
  reservation.claimSha256 = claimSha256;
  reservation.sourceSha256 = sha256Canonical({ registration, member, full: null, parent: null, packetDigest });
  rmSync(reservationPath, { force: true });
  writeFileSync(reservationPath, canonicalJson(reservation), { mode: 0o600 });
  // The old creator published the session admission with the same course source digest as the reservation (both derive
  // from the legacy packet digest), so the admission record carries the re-sealed digest too.
  const admissionPath = join(packetDir, "session-admission.json");
  const admission = readJson(admissionPath);
  admission.courseSourceSha256 = reservation.sourceSha256;
  rmSync(admissionPath, { force: true });
  writeFileSync(admissionPath, canonicalJson(admission), { mode: 0o600 });
}

test("PF-93 (1) the stored pre-assurance binding normalizes to assurance null with the current snapshot formula", () => {
  const fx = fixture();
  try {
    const request = preadmitted(fx, { packetId: "a1".repeat(16) });
    const { body } = rewriteAsLegacyPacket(fx, request.packetId, "legacy");
    const readback = inspectClaimedSessionAdmission({ controlRoot: controlRootOf(fx), packetId: request.packetId });
    assert.deepEqual(readback.packet.coordinatorOnly.localDispatchEvidence,
      { ...body, assurance: null, snapshotId: sha256Canonical({ ...body, assurance: null }) });
  } finally { cleanup(fx); }
});

test("PF-93 (2)+(7) a packet claimed in the pre-assurance form finalizes through the generic batch to the verdict", () => {
  const fx = fixture();
  try {
    // The legacy packet is produced by the real writer (packet, state, claim, admission, batch reservation stay consistent).
    const request = registered(fx, { packetId: "a2".repeat(16) });
    // The current writer normalizes a pre-assurance binding to the current form, so the on-disk legacy form is re-sealed after admission.
    admitSessionCriticReview(request);
    rewriteAsLegacyPacket(fx, request.packetId, "legacy");
    resealReservationForLegacyPacket(fx, request);
    const stored =JSON.parse(readFileSync(join(controlRootOf(fx), request.packetId, "packet.json"), "utf8"));
    assert.equal(Object.hasOwn(stored.coordinatorOnly.localDispatchEvidence, "assurance"), false);
    const result = finalizeSessionCriticReview(request);
    assert.equal(result.status, "completed");
    assert.equal(result.receipt.reviewPass, true);
  } finally { cleanup(fx); }
});

// PF-93 follow-up: a legacy-form packet that finalization consumed must stay readable by every read-back path.
function finalizedLegacyPacket(fx, packetId) {
  const request = registered(fx, { packetId });
  admitSessionCriticReview(request);
  rewriteAsLegacyPacket(fx, request.packetId, "legacy");
  resealReservationForLegacyPacket(fx, request);
  assert.equal(finalizeSessionCriticReview(request).status, "completed");
  const stored = JSON.parse(readFileSync(join(controlRootOf(fx), packetId, "packet.json"), "utf8"));
  assert.equal(Object.hasOwn(stored.coordinatorOnly.localDispatchEvidence, "assurance"), false);
  return request;
}

test("PF-93 follow-up (a) export publishes a finalized pre-assurance packet", () => {
  const fx = fixture();
  try {
    const packetId = "a3".repeat(16);
    finalizedLegacyPacket(fx, packetId);
    criticNotes(fx);
    const result = exportSessionCriticEvidence(exportOptions(fx, packetId));
    assert.equal(result.status, "exported");
    assert.deepEqual(readdirSync(join(fx.root, `specs/alpha/evidence/critic/${packetId}`)).sort(), [...EXPORT_FILES].sort());
  } finally { cleanup(fx); }
});

test("PF-93 follow-up (b) receipt and result reads (delta round and Verify binding) accept a consumed pre-assurance packet", () => {
  const fx = fixture();
  try {
    const packetId = "a4".repeat(16);
    finalizedLegacyPacket(fx, packetId);
    const input = { controlRoot: controlRootOf(fx), packetId };
    const read = readConsumedCandidateReceipt(input);
    assert.equal(read.packet.packetId, packetId);
    assert.equal(read.receipt.packetId, packetId);
    const result = readConsumedCandidateResult(input);
    assert.equal(result.packet.packetId, packetId);
    assert.deepEqual(result.receipt, read.receipt);
  } finally { cleanup(fx); }
});

test("PF-93 follow-up (c) the consumed session admission read accepts a consumed pre-assurance packet", () => {
  const fx = fixture();
  try {
    const packetId = "a5".repeat(16);
    finalizedLegacyPacket(fx, packetId);
    const read = readConsumedSessionAdmission({ controlRoot: controlRootOf(fx), packetId });
    assert.equal(read.packet.packetId, packetId);
    assert.equal(read.admission.packetId, packetId);
  } finally { cleanup(fx); }
});

test("PF-93 follow-up (d) a claimed pre-assurance packet can be blocked", () => {
  const fx = fixture();
  try {
    const request = registered(fx, { packetId: "a6".repeat(16) });
    admitSessionCriticReview(request);
    rewriteAsLegacyPacket(fx, request.packetId, "legacy");
    const blocked = blockCandidatePacket({ controlRoot: controlRootOf(fx), packetId: request.packetId, code: "CPP-TEST-BLOCK" });
    assert.equal(blocked.code, "CPP-TEST-BLOCK");
    assert.equal(blocked.state.phase, "blocked");
  } finally { cleanup(fx); }
});

test("PF-93 follow-up (e) the export write on a claimed pre-assurance packet reaches the authorization check, not the binding refusal", () => {
  const fx = fixture();
  try {
    const request = registered(fx, { packetId: "a7".repeat(16) });
    admitSessionCriticReview(request);
    rewriteAsLegacyPacket(fx, request.packetId, "legacy");
    assert.throws(() => recordCandidateExport({ controlRoot: controlRootOf(fx), packetId: request.packetId, receipt: {}, exportView: {}, policy: {} }),
      (error) => error.code === "CPP-EXPORT");
  } finally { cleanup(fx); }
});

// One lifecycle walk of a legacy packet; a failing step names itself in the error message.
function e2eStep(name, fn) {
  try { return fn(); } catch (error) {
    error.message = `PF-93 e2e step "${name}" failed: ${error.message}`;
    throw error;
  }
}

test("PF-93 e2e a pre-assurance packet survives the whole lifecycle, and a blocked one reads back", () => {
  const fx = fixture();
  try {
    const packetId = "a8".repeat(16);
    const controlRoot = controlRootOf(fx);
    const request = e2eStep("claimed in the pre-assurance form", () => {
      const r = registered(fx, { packetId });
      admitSessionCriticReview(r);
      rewriteAsLegacyPacket(fx, packetId, "legacy");
      resealReservationForLegacyPacket(fx, r);
      const stored = JSON.parse(readFileSync(join(controlRoot, packetId, "packet.json"), "utf8"));
      assert.equal(Object.hasOwn(stored.coordinatorOnly.localDispatchEvidence, "assurance"), false);
      assert.equal(inspectClaimedCandidatePacket({ controlRoot, packetId }, { allowLegacyPreAssurance: true }).ok, true);
      return r;
    });
    e2eStep("session admission read (claimed)", () => {
      assert.equal(inspectClaimedSessionAdmission({ controlRoot, packetId }).admission.packetId, packetId);
    });
    e2eStep("finalize", () => { assert.equal(finalizeSessionCriticReview(request).status, "completed"); });
    e2eStep("consumed receipt read", () => { assert.equal(readConsumedCandidateReceipt({ controlRoot, packetId }).receipt.packetId, packetId); });
    e2eStep("consumed result read (also the only preflight read the review lineage and Verify lifecycle call)", () => {
      assert.equal(readConsumedCandidateResult({ controlRoot, packetId }).packet.packetId, packetId);
    });
    e2eStep("consumed session admission read", () => {
      assert.equal(readConsumedSessionAdmission({ controlRoot, packetId }).admission.packetId, packetId);
    });
    e2eStep("export write", () => {
      criticNotes(fx);
      assert.equal(exportSessionCriticEvidence(exportOptions(fx, packetId)).status, "exported");
    });
    e2eStep("export read back", () => {
      const dir = join(fx.root, `specs/alpha/evidence/critic/${packetId}`);
      assert.deepEqual(readdirSync(dir).sort(), [...EXPORT_FILES].sort());
      assert.equal(JSON.parse(readFileSync(join(dir, "index.json"), "utf8")).packetId, packetId);
    });
    // Second leg: a claimed legacy packet that is blocked, then read back from the durable state.
    // A registered generic batch stops after its first pass, so the second leg runs in its own fixture.
    const fx2 = fixture();
    try {
      const blockedId = "a9".repeat(16);
      const controlRoot2 = controlRootOf(fx2);
      e2eStep("blocked leg: claim legacy and block", () => {
        const r = registered(fx2, { packetId: blockedId });
        admitSessionCriticReview(r);
        rewriteAsLegacyPacket(fx2, blockedId, "legacy");
        assert.equal(blockCandidatePacket({ controlRoot: controlRoot2, packetId: blockedId, code: "CPP-TEST-BLOCK" }).state.phase, "blocked");
      });
      e2eStep("blocked leg: read back", () => {
        const state = JSON.parse(readFileSync(join(controlRoot2, blockedId, "state.json"), "utf8"));
        assert.equal(state.phase, "blocked");
        assert.equal(state.body.code, "CPP-TEST-BLOCK");
      });
    } finally { cleanup(fx2); }
  } finally { cleanup(fx); }
});

// PF-93 upgrade state: the previous build digested the NORMALIZED view of a legacy packet into the receipt and result, while the
// journal and every reader recompute the digest of the packet as it lies on disk. The state below is written by the real
// finalize, real journal, real consume; only the digest the finalizer binds is the previous build's (the admission it reads
// is handed back with the view digest, which is where the previous build took it from).
function finalizedByPreviousBuild(fx, packetId, digestOf = (current) => sha(canonicalJson(current.packet))) {
  const request = registered(fx, { packetId });
  admitSessionCriticReview(request);
  rewriteAsLegacyPacket(fx, packetId, "legacy");
  resealReservationForLegacyPacket(fx, request);
  const deps = { inspectClaimedSessionAdmissionFn: (input, packetDeps) => {
    const current = inspectClaimedSessionAdmission(input, packetDeps);
    return { ...current, admission: { ...current.admission, packetDigest: digestOf(current) } };
  } };
  assert.equal(finalizeSessionCriticReview(request, deps).status, "completed");
  const controlRoot = controlRootOf(fx);
  const raw = sha(canonicalJson(JSON.parse(readFileSync(join(controlRoot, packetId, "packet.json"), "utf8"))));
  const receipt = readConsumedCandidateReceipt({ controlRoot, packetId });
  return { request, raw, receipt: receipt.receipt, packet: receipt.packet };
}

test("PF-93 upgrade state: a packet finalized by the previous build exports, binds to Verify and reads in the lineage", () => {
  const fx = fixture();
  try {
    const packetId = "b1".repeat(16);
    const old = finalizedByPreviousBuild(fx, packetId);
    assert.notEqual(old.receipt.packetDigest, old.raw, "the previous build's receipt digest differs from the raw digest");
    // export write and read back
    criticNotes(fx);
    assert.equal(exportSessionCriticEvidence(exportOptions(fx, packetId)).status, "exported");
    const dir = join(fx.root, `specs/alpha/evidence/critic/${packetId}`);
    assert.deepEqual(readdirSync(dir).sort(), [...EXPORT_FILES].sort());
    assert.equal(JSON.parse(readFileSync(join(dir, "index.json"), "utf8")).packetId, packetId);
    // Verify binding reader
    const bound = readBoundConsumedCriticReceipt({ gitCommonDir: join(fx.root, ".git"), criticPacketId: packetId,
      candidate: { commit: old.packet.candidate.commit, tree: old.packet.candidate.tree } });
    assert.equal(bound.critic.packetDigest, old.receipt.packetDigest);
    // lineage / delta reader: the consumed result read the review lineage calls
    assert.equal(readConsumedCandidateResult({ controlRoot: controlRootOf(fx), packetId }).receipt.packetDigest, old.receipt.packetDigest);
  } finally { cleanup(fx); }
});

test("PF-93 upgrade state pin: a receipt digest that is neither the raw nor the normalized digest is still refused", () => {
  const fx = fixture();
  try {
    const packetId = "b2".repeat(16);
    finalizedByPreviousBuild(fx, packetId, () => "f".repeat(64));
    criticNotes(fx);
    assert.throws(() => exportSessionCriticEvidence(exportOptions(fx, packetId)), codeIs("SCF-EXPORT-UNCONSUMED"));
    assert.throws(() => readBoundConsumedCriticReceipt({ gitCommonDir: join(fx.root, ".git"), criticPacketId: packetId,
      candidate: { commit: readConsumedCandidateReceipt({ controlRoot: controlRootOf(fx), packetId }).packet.candidate.commit,
        tree: readConsumedCandidateReceipt({ controlRoot: controlRootOf(fx), packetId }).packet.candidate.tree } }),
    (error) => error.code === "CVL-CRITIC-PACKET-MISMATCH");
  } finally { cleanup(fx); }
});

test("PF-93 upgrade state pin: a packet whose content changed after finalize is refused", () => {
  const fx = fixture();
  try {
    const packetId = "b3".repeat(16);
    finalizedByPreviousBuild(fx, packetId);
    const path = join(controlRootOf(fx), packetId, "packet.json");
    const packet = JSON.parse(readFileSync(path, "utf8"));
    packet.createdAt = "2001-01-01T00:00:00.000Z";
    rmSync(path, { force: true });
    writeFileSync(path, canonicalJson(packet), { mode: 0o600 });
    criticNotes(fx);
    assert.throws(() => exportSessionCriticEvidence(exportOptions(fx, packetId)), codeIs("SCF-EXPORT-UNCONSUMED"));
  } finally { cleanup(fx); }
});

// The review lineage compile reads the consumed result through readConsumedCriticCourseResult, which re-validates the result against
// the packet. The previous build's result carries the normalized-view digest, so that re-validation must accept it too.
function courseInputFor(fx, packet, result) {
  const common = join(fx.root, ".git");
  return { resolvedRepository: { repoRoot: realpathSync(fx.root), gitCommonDir: realpathSync(common),
      controlRoot: join(realpathSync(common), "agent-pipeline", "critic-packets"), registrationCommit: packet.candidate.commit },
    packetId: packet.packetId, expectedCandidate: { commit: packet.candidate.commit, tree: packet.candidate.tree },
    expectedRange: result.reviewRange, expectedRecord: null };
}
test("PF-93 upgrade state: the consumed course result reader (review lineage compile) accepts a packet finalized by the previous build", () => {
  const fx = fixture();
  try {
    const packetId = "b4".repeat(16);
    finalizedByPreviousBuild(fx, packetId);
    const consumed = readConsumedCandidateResult({ controlRoot: controlRootOf(fx), packetId });
    const read = readConsumedCriticCourseResult(courseInputFor(fx, consumed.packet, consumed.result));
    assert.equal(read.ok, true, JSON.stringify(read));
    assert.equal(read.value.receipt.packetDigest, consumed.receipt.packetDigest);
  } finally { cleanup(fx); }
});

test("PF-93 upgrade state: the consumed session admission read accepts a packet finalized by the previous build", () => {
  const fx = fixture();
  try {
    const packetId = "b5".repeat(16);
    finalizedByPreviousBuild(fx, packetId);
    const read = readConsumedSessionAdmission({ controlRoot: controlRootOf(fx), packetId });
    assert.equal(read.admission.packetId, packetId);
  } finally { cleanup(fx); }
});

test("PF-93 upgrade state pin: the consumed course result reader still refuses a foreign result digest and a changed packet", () => {
  const fx = fixture();
  try {
    const packetId = "b6".repeat(16);
    finalizedByPreviousBuild(fx, packetId);
    const consumed = readConsumedCandidateResult({ controlRoot: controlRootOf(fx), packetId });
    const input = courseInputFor(fx, consumed.packet, consumed.result);
    assert.throws(() => validateSessionCriticResult({ ...consumed.result, packetDigest: "f".repeat(64) }, consumed.packet), codeIs("SCF-RESULT-BINDING"));
    assert.equal(validateSessionCriticResult(consumed.result, consumed.packet), consumed.result);
    const path = join(controlRootOf(fx), packetId, "packet.json");
    const packet = JSON.parse(readFileSync(path, "utf8"));
    packet.createdAt = "2001-01-01T00:00:00.000Z";
    rmSync(path, { force: true });
    writeFileSync(path, canonicalJson(packet), { mode: 0o600 });
    assert.equal(readConsumedCriticCourseResult(input).ok, false);
  } finally { cleanup(fx); }
});

test("PF-93 (6) skip coverage accepts the pre-assurance binding exactly and refuses a tampered one", () => {
  const taskId = "HISTORICAL-AUTHORED";
  const root = mkdtempSync(join(tmpdir(), "pf93-skip-"));
  try {
    const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
    mkdirSync(join(root, "evidence"), { recursive: true });
    writeFileSync(join(root, ".gitignore"), "/evidence/\n");
    writeFileSync(join(root, "source.txt"), "reviewed source\n");
    git("init", "-q");
    git("add", ".gitignore", "source.txt");
    git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "historical candidate");
    const candidateCommit = git("rev-parse", "HEAD");
    const trigger = { schema: CRITIC_TRIGGER_INPUT_SCHEMA, rigorLevel: 2, riskClass: "low", riskFlag: false, diff: { mechanical: false, architecture: false, guardrails: false, security: false } };
    const record = { schema: "pipeline.dispatch-record.v3", taskId, agentType: "goldfish-implementor", model: "claude-sonnet-5", effort: "medium",
      rulesetSha: "0.6.2+local", dispatcher: "Elephant", candidateCommit, resultSha256: sha("Done."), outcome: "completed", commits: [candidateCommit],
      log: [], report: { text: "Private prose.", changedFiles: ["source.txt"] }, criticRequired: { schema: CRITIC_REQUIRED_SCHEMA, trigger, appliedRow: "T3" } };
    const recordBytes = `${JSON.stringify(record, null, 2)}\n`;
    const criticBytes = "Independent Critic review of the historical source range.\n";
    writeFileSync(join(root, `evidence/dispatch-record-${taskId}.json`), recordBytes);
    writeFileSync(join(root, `evidence/critic-${taskId}.md`), criticBytes);
    const entry = { schema: CRITIC_DISPOSITION_ADDENDUM_SCHEMA, recordPath: `evidence/dispatch-record-${taskId}.json`, recordSha256: sha(recordBytes),
      taskId, candidateCommit, reviewCandidateCommit: candidateCommit, criticPacketId: "d".repeat(32), criticReceiptSha256: "c".repeat(64),
      criticEvidence: { schema: "pipeline.critic-evidence-reference.v1", taskId, candidateCommit, path: `evidence/critic-${taskId}.md`, sha256: sha(criticBytes) } };
    // The binding is created before the addendum exists, exactly as the existing historical-authored case does.
    const legacy = legacyBindingFn({ root, taskId, reviewCandidateCommit: candidateCommit });
    writeFileSync(join(root, criticDispositionAddendumPath(taskId)), `${JSON.stringify(entry, null, 2)}\n`);
    const evaluate = (binding) => evaluateRepositoryCriticSkipCoverage({ root, readChangedPaths: () => ["source.txt"],
      gitRead: (args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim(),
      readBoundCriticReceipt: () => ({ packet: { request: { taskId }, candidate: { commit: candidateCommit }, references: [], coordinatorOnly: { localDispatchEvidence: binding } },
        critic: { reviewPass: true, candidate: { commit: candidateCommit } }, criticReceiptSha256: "c".repeat(64) }) });
    assert.equal(Object.hasOwn(legacy, "assurance"), false);
    const valid = evaluate(legacy);
    assert.equal(valid.ok, true, valid.readFindings.join("\n"));
    const { snapshotId, ...body } = legacy;
    for (const tampered of [
      { ...legacy, extra: "x" },
      { ...legacy, snapshotId: "f".repeat(64) },
      { ...legacy, recordSha256: "f".repeat(64) },
      { ...body, sourceCandidateCommit: "f".repeat(40), snapshotId: sha256Canonical({ ...body, sourceCandidateCommit: "f".repeat(40) }) },
    ]) assert.match(evaluate(tampered).readFindings.join("\n"), /private local dispatch snapshot does not bind/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("PF-93 (3) tampered pre-assurance forms stay refused as CPP-COORDINATOR-BINDING", () => {
  for (const kind of ["extra-key", "wrong-snapshot", "assurance-null-old-digest"]) {
    const fx = fixture();
    try {
      const request = preadmitted(fx, { packetId: "a3".repeat(16) });
      rewriteAsLegacyPacket(fx, request.packetId, kind);
      assert.throws(() => inspectClaimedSessionAdmission({ controlRoot: controlRootOf(fx), packetId: request.packetId }),
        (error) => error.code === "CPP-COORDINATOR-BINDING", kind);
    } finally { cleanup(fx); }
  }
});

test("PF-93 (4) an orchestrator-attested claim without the full current form is refused", () => {
  const fx = fixture();
  try {
    const request = preadmitted(fx, { packetId: "a4".repeat(16) });
    rewriteAsLegacyPacket(fx, request.packetId, "attested-old-digest");
    assert.throws(() => inspectClaimedSessionAdmission({ controlRoot: controlRootOf(fx), packetId: request.packetId }),
      (error) => error.code === "CPP-COORDINATOR-BINDING");
  } finally { cleanup(fx); }
});

test("PF-93 (5) SCF-PRELAUNCH-ADMISSION names the underlying admission cause", () => {
  const fx = fixture();
  try {
    const request = preadmitted(fx, { packetId: "a5".repeat(16) });
    rewriteAsLegacyPacket(fx, request.packetId, "wrong-snapshot");
    assert.throws(() => finalizeSessionCriticReview(request), (error) => error instanceof SessionCriticFinalizerError
      && error.code === "SCF-PRELAUNCH-ADMISSION" && error.cause === "CPP-COORDINATOR-BINDING"
      && error.message.includes("CPP-COORDINATOR-BINDING"));
  } finally { cleanup(fx); }
});

test("PF-93 (8) the strict claimed-packet read refuses the pre-assurance form with CPP-COORDINATOR-BINDING", () => {
  const fx = fixture();
  try {
    const request = preadmitted(fx, { packetId: "a8".repeat(16) });
    rewriteAsLegacyPacket(fx, request.packetId, "legacy");
    assert.throws(() => inspectClaimedCandidatePacket({ controlRoot: controlRootOf(fx), packetId: request.packetId }),
      (error) => error.code === "CPP-COORDINATOR-BINDING");
  } finally { cleanup(fx); }
});

test("PF-93 (9) the explicit legacy option accepts exactly the old key set and digest and refuses every other drift", () => {
  const fx = fixture();
  try {
    const request = preadmitted(fx, { packetId: "a9".repeat(16) });
    const { body } = rewriteAsLegacyPacket(fx, request.packetId, "legacy");
    const read = () => inspectClaimedCandidatePacket({ controlRoot: controlRootOf(fx), packetId: request.packetId }, { allowLegacyPreAssurance: true });
    // The plain claimed-packet read returns the stored form (only the session-admission view re-reads it with assurance null).
    assert.deepEqual(read().packet.coordinatorOnly.localDispatchEvidence, { ...body, snapshotId: sha256Canonical(body) });
    for (const kind of ["extra-key", "wrong-snapshot", "assurance-null-old-digest", "attested-old-digest"]) {
      rewriteAsLegacyPacket(fx, request.packetId, kind);
      assert.throws(read, (error) => error.code === "CPP-COORDINATOR-BINDING", kind);
    }
  } finally { cleanup(fx); }
});

// Restated 2026-11-07 (candidate 20, G20-24, QG-04): the PO dropped the Source-return requirement because no runner produces it and
// the normal finalize path was unreachable. Same strictness, new contract: with no record the verdict completes, but only ever under
// the weaker caller-authored label with the lower-assurance receipt flags, and the packet is consumed exactly once.
test("Cut A (1) a caller-authored verdict with no Source origin completes only under the weaker caller-authored label", () => {
  for (const [packetId, deps] of [["7".repeat(32), undefined], ["7a".repeat(16), { readOriginalSourceReturnFn: () => { throw new Error("no producer"); } }]]) {
    const fx = fixture();
    try {
      const request = preadmitted(fx, { packetId });
      const done = deps === undefined ? finalizeRaw(request) : finalizeRaw(request, deps);
      assert.equal(done.status, "completed");
      assert.equal(done.independence, "caller-authored-fallback");
      assert.equal(done.origin, "caller-authored");
      assert.equal(done.nativeAttestation, false);
      assert.equal(done.receipt.independence, "caller-authored-fallback");
      assert.equal(done.receipt.session.freshContext, false);
      assert.equal(done.receipt.session.historyInherited, true);
      // Consumed exactly once: a replay is refused, never relabelled.
      assert.throws(() => finalizeRaw(request, { readOriginalSourceReturnFn: originStub() }), (error) => error instanceof SessionCriticFinalizerError);
    } finally { cleanup(fx); }
  }
});

test("Cut A (2) an origin record offered by the caller is never accepted", () => {
  const fx = fixture();
  try {
    const request = preadmitted(fx, { packetId: "8".repeat(32) });
    const query = { packetId: request.packetId };
    // A record smuggled through the finalize options is ignored; only the injected reader counts.
    // A record smuggled into the verdict is not a verdict key.
    assert.throws(() => finalizeRaw({ ...request, verdict: verdict({ sourceReturn: { issuer: "source" } }) }),
      (error) => error instanceof SessionCriticFinalizerError && error.code === "SCF-VERDICT-SCHEMA");
    // G20-24 restatement: the smuggled options record never upgrades the label; the verdict completes as caller-authored only.
    const forged = { ...request, originalSourceReturn: originStub()({ ...query, packetDigest: "a".repeat(64), claimant: {}, sessionId: request.sessionId, verdictSha256: "b".repeat(64) }) };
    const done = finalizeRaw(forged);
    assert.equal(done.independence, "caller-authored-fallback");
    assert.equal(done.origin, "caller-authored");
    assert.notEqual(done.receipt.independence, "source-issued-origin");
    // A record smuggled into the closed CLI request file is a request violation.
    writeFileSync(join(fx.root, "evidence", "critic-verdict.json"), `${JSON.stringify(verdict())}\n`);
    const path = writeScratchRequest(fx, "origin-request.json", { ...cliBatchRequest(fx), origin: { issuer: "source" } });
    const cli = runSessionCriticFinalizerCli(["finalize", "--root", fx.root, "--request", path]);
    assert.equal(cli.exitCode, 2);
    assert.equal(cli.output.code, "SCF-REQUEST");
  } finally { cleanup(fx); }
});

test("Cut A (3) a record bound to anything else, an expired record, and a replay are refused", () => {
  const fx = fixture();
  try {
    const request = preadmitted(fx, { packetId: "9".repeat(32) });
    for (const overrides of [
      { packetDigest: "c".repeat(64) },
      { sessionId: "another-session-1" },
      { claimant: { runner: "claude", adapter: "other-adapter" } },
      { verdictSha256: "d".repeat(64) },
      { packetId: "f".repeat(32) },
      { issuer: "caller" },
      { schema: "pipeline.something-else.v1" },
      { expiresAtMs: Date.now() - 1 },
      { extra: true },
    ]) {
      assert.throws(() => finalizeRaw(request, { readOriginalSourceReturnFn: originStub(overrides) }), codeIs(ORIGIN_BINDING), JSON.stringify(overrides));
    }
    assert.equal(finalizeRaw(request, { readOriginalSourceReturnFn: originStub() }).status, "completed");
    // Replay: the packet is consumed, so the same record cannot finalize a second time.
    assert.throws(() => finalizeRaw(request, { readOriginalSourceReturnFn: originStub() }), (error) => error instanceof SessionCriticFinalizerError);
    // G20-24 restatement: an absent record (null) completes a fresh packet under the caller-authored label, never as source.
    const fresh = fixture();
    try {
      const absent = finalizeRaw(preadmitted(fresh, { packetId: "9a".repeat(16) }), { readOriginalSourceReturnFn: () => null });
      assert.equal(absent.independence, "caller-authored-fallback");
    } finally { cleanup(fresh); }
  } finally { cleanup(fx); }
});

// C68 D11 (X10): a replay of the finalize preflight stays refused (Cut A (1) and (3) above pin that); the refusal names the lineage the first run recorded.
test("C68 D11 X10 a replay stays refused with SCF-PRELAUNCH-ADMISSION and names the recorded lineage as the usable result", async () => {
  const { describeCliError } = await import("./session-critic-finalizer.mjs");
  const fx = fixture();
  try {
    const request = preadmitted(fx, { packetId: "9b".repeat(16) });
    assert.equal(finalizeRaw(request, { readOriginalSourceReturnFn: originStub() }).status, "completed");
    const probes = [];
    const recorded = (probe) => ({ addCriticReviewLineageFn: (input) => { probes.push(input); return probe; } });
    const replay = (probe) => { try { finalizeRaw(request, { readOriginalSourceReturnFn: originStub(), ...recorded(probe) }); } catch (error) { return error; } return null; };
    const known = replay({ status: "already-registered", manifestPath: "specs/f/lifecycle.json", lineagePath: "specs/f/evidence/critic-lineage-1.json", packetId: "9b".repeat(16) });
    assert.ok(known instanceof SessionCriticFinalizerError, "the replay is still refused");
    assert.equal(known.code, "SCF-PRELAUNCH-ADMISSION");
    assert.match(known.message, /already finalized/u);
    assert.match(known.message, /no repeated finalize is needed/u);
    // What the CLI prints is the first 200 characters of the message with paths redacted, so the sentence must survive that and the path travels in recordedLineage.
    assert.match(describeCliError(known), /no repeated finalize is needed/u);
    assert.match(describeCliError(known), /recordedLineage/u);
    assert.deepEqual(known.recordedLineage, { status: "recorded", lineagePath: "specs/f/evidence/critic-lineage-1.json", manifestPath: "specs/f/lifecycle.json" });
    assert.equal(probes.length, 1);
    assert.equal(probes[0].dryRun, true, "the probe writes nothing");
    assert.equal(probes[0].packetId, "9b".repeat(16));
    // Consumed but not registered yet: the refusal names the registration command instead of a path it does not have.
    const pending = replay({ status: "lineage-registrable", manifestPath: "specs/f/lifecycle.json" });
    assert.equal(pending.code, "SCF-PRELAUNCH-ADMISSION");
    assert.match(pending.message, /no repeated finalize is needed/u);
    assert.match(describeCliError(pending), /no repeated finalize is needed/u);
    assert.match(pending.recordedLineage.command, /--add-review-lineage --packet 9b9b/u);
    assert.equal(pending.recordedLineage.status, "consumed-unregistered");
    // A packet that was never consumed (the probe refuses) keeps the plain refusal text.
    const never = replay({ status: "refused", code: "FPR-LINEAGE-NOT-CONSUMED" });
    assert.equal(never.code, "SCF-PRELAUNCH-ADMISSION");
    assert.doesNotMatch(never.message, /no repeated finalize/u);
    assert.equal(never.recordedLineage, undefined);
    // A probe that throws never changes the refusal.
    const broken = (() => { try { finalizeRaw(request, { readOriginalSourceReturnFn: originStub(), addCriticReviewLineageFn: () => { throw new Error("boom"); } }); } catch (error) { return error; } return null; })();
    assert.equal(broken.code, "SCF-PRELAUNCH-ADMISSION");
    assert.equal(broken.recordedLineage, undefined);
  } finally { cleanup(fx); }
});

test("Cut A (4) a bound Source record completes with the receipt unchanged and states origin source, not native attestation", () => {
  const fx = fixture();
  try {
    const result = finalizeRaw(preadmitted(fx, { packetId: "a1".repeat(16) }), { readOriginalSourceReturnFn: originStub() });
    assert.equal(result.status, "completed");
    assert.equal(result.independence, "source-issued-origin");
    assert.equal(result.origin, "source");
    assert.equal(result.nativeAttestation, false);
    assert.equal(validateSessionCriticReceipt(result.receipt), result.receipt);
    // D2a: a source-issued finalization keeps the fresh-context flags and now carries its label.
    assert.equal(result.receipt.independence, "source-issued-origin");
    assert.equal(result.receipt.session.freshContext, true);
    assert.equal(result.receipt.session.historyInherited, false);
    // A legacy receipt (no label, true/false) stays valid; a source label with false/true is refused.
    const { independence: _label, ...legacy } = result.receipt;
    assert.equal(validateSessionCriticReceipt(legacy), legacy);
    assert.throws(() => validateSessionCriticReceipt({ ...result.receipt, session: { ...result.receipt.session, freshContext: false, historyInherited: true } }), codeIs("SCF-RECEIPT"));
  } finally { cleanup(fx); }
});

// PF-94: the Glossover shape. Round 1 ran OUTSIDE the feature course (generic batch, caller-authored fallback), so the
// feature course owns no history but the old batch owns the review unit's logical work ids.
const TAKEOVER_INSPECT_SCHEMA = "pipeline.session-critic-course-takeover-inspect-request.v1";
const TAKEOVER_SUPERSEDE_SCHEMA = "pipeline.session-critic-course-takeover-supersede-request.v1";
function takeoverFixture({ consume = true } = {}) {
  const fx = fixture();
  const id = "held-feature", prefix = `specs/${id}`;
  mkdirSync(join(fx.root, prefix, "design"), { recursive: true });
  const specPath = `${prefix}/spec.md`, unitPath = `${prefix}/design/critic-review-unit.json`;
  writeFileSync(join(fx.root, specPath), "# Feature\nAC-1 AC-2\n");
  writeFileSync(join(fx.root, unitPath), JSON.stringify({ ...reviewUnit(), specPath }));
  const manifest = { schema: "pipeline.feature-package.v1", feature: { id, rigor: 2 }, state: "approved", artifacts: [
    { class: "spec", path: specPath, sha256: sha(readFileSync(join(fx.root, specPath))), authority: true, mutability: "mutable", retention: "active" },
    { class: "design", path: unitPath, sha256: sha(readFileSync(join(fx.root, unitPath))), authority: false, mutability: "immutable", retention: "retain" }] };
  writeFileSync(join(fx.root, `${prefix}/lifecycle.json`), JSON.stringify(manifest));
  git(fx.root, ["add", prefix]);
  git(fx.root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "declare feature review unit"]);
  fx.featureId = id;
  if (consume) {
    fx.packetId = "e1".repeat(16);
    fx.consumed = finalizeRaw(preadmitted(fx, { packetId: fx.packetId, allowCallerAuthoredFallback: true }));
  } else batchFor(fx);
  return fx;
}
function takeoverVerb(fx, verb, request) {
  const run = spawnSync(process.execPath, [FINALIZER_SCRIPT, verb, "--root", fx.root, "--request", writeScratchRequest(fx, `${verb}.json`, request)], { encoding: "utf8" });
  return { status: run.status, out: JSON.parse(run.stdout) };
}
function featureCourseKey(fx) {
  const manifestPath = `specs/${fx.featureId}/lifecycle.json`;
  const base = git(fx.root, ["rev-list", "--reverse", "HEAD", "--", manifestPath]).split("\n")[0], head = git(fx.root, ["rev-parse", "HEAD"]);
  const resolved = CCA.resolveRegisteredCriticCourseIdentity({ repoRoot: fx.root, featureId: fx.featureId, baseCommit: base, candidateCommit: head, registrationCommit: head, acceptedReference: null });
  assert.equal(resolved.ok, true, JSON.stringify(resolved));
  return resolved.value.courseIdentity.courseKey;
}

test("PF94 TAKEOVER (1) real state: a consumed non-course batch makes the feature course refuse CGB-CONFLICT, and the text names both verbs", () => {
  const fx = takeoverFixture();
  try {
    assert.equal(fx.consumed.status, "completed");
    assert.equal(fx.consumed.independence, "caller-authored-fallback");
    let error = null;
    try { CGB.assertFeatureCriticReviewUnitOwnership({ repoRoot: fx.root, courseKey: featureCourseKey(fx), logicalWorkIds: ["AC-1", "AC-2"] }); } catch (e) { error = e; }
    assert.equal(error?.code, "CGB-CONFLICT");
    assert.ok(error.message.includes("inspect-course-takeover") && error.message.includes("supersede-course-takeover"), error.message);
  } finally { cleanup(fx); }
});

test("PF95 admit refusal (1) the CLI detail of a CGB-CONFLICT from an old batch names both takeover verbs", () => {
  const fx = takeoverFixture();
  try {
    let error = null;
    try { CGB.assertFeatureCriticReviewUnitOwnership({ repoRoot: fx.root, courseKey: featureCourseKey(fx), logicalWorkIds: ["AC-1", "AC-2"] }); } catch (e) { error = e; }
    assert.equal(error?.code, "CGB-CONFLICT");
    const detail = describeCliError(error);
    assert.equal(typeof detail, "string");
    assert.ok(detail.includes("inspect-course-takeover") && detail.includes("supersede-course-takeover"), detail);
    assert.ok(!/[\r\n]/u.test(detail), detail);
    assert.ok(!/(?:[A-Za-z]:\\|\/)[A-Za-z0-9_.-]/u.test(detail.replaceAll("<path>", "")), detail);
    assert.ok(detail.length <= 220, String(detail.length));
  } finally { cleanup(fx); }
});

test("PF94 TAKEOVER (2) inspect names the work ids, owner, origin kind, consumption and history, read-only and stable", () => {
  const fx = takeoverFixture();
  try {
    const first = takeoverVerb(fx, "inspect-course-takeover", { schema: TAKEOVER_INSPECT_SCHEMA, featureId: fx.featureId });
    assert.equal(first.status, 0, JSON.stringify(first.out));
    assert.deepEqual(first.out.logicalWorkIds, ["AC-1", "AC-2"]);
    assert.equal(first.out.originKind, "authored-delivery");
    assert.equal(first.out.allPacketsConsumed, true);
    assert.equal(first.out.courseHistoryRegistered, false);
    assert.equal(first.out.refusalCode, null);
    assert.match(first.out.digestSha256, /^[a-f0-9]{64}$/u);
    assert.ok(first.out.batchRef.batchId);
    assert.deepEqual(takeoverVerb(fx, "inspect-course-takeover", { schema: TAKEOVER_INSPECT_SCHEMA, featureId: fx.featureId }).out, first.out);
  } finally { cleanup(fx); }
});

test("PF94 TAKEOVER (3) supersede audits first, retires only the index entries, keeps the old evidence, is idempotent, and clears the ownership gate", () => {
  const fx = takeoverFixture();
  try {
    const inspected = takeoverVerb(fx, "inspect-course-takeover", { schema: TAKEOVER_INSPECT_SCHEMA, featureId: fx.featureId }).out;
    const request = { schema: TAKEOVER_SUPERSEDE_SCHEMA, featureId: fx.featureId, digestSha256: inspected.digestSha256, reason: "round 1 ran outside the course; rerun on the course path" };
    const done = takeoverVerb(fx, "supersede-course-takeover", request);
    assert.equal(done.status, 0, JSON.stringify(done.out));
    assert.equal(done.out.status, "superseded");
    const store = join(controlRootOf(fx), "generic-batches");
    assert.ok(existsSync(join(store, inspected.batchRef.batchId, "registration.json")), "old registration stays readable");
    assert.ok(existsSync(join(controlRootOf(fx), inspected.packetIds[0])), "old packet stays");
    assert.ok(existsSync(join(store, "superseded", inspected.digestSha256, "audit.json")), "append-only audit record");
    assert.equal(readdirSync(join(store, "logical")).length, 0);
    assert.equal(readdirSync(join(store, "origins")).length, 0);
    assert.deepEqual(CGB.assertFeatureCriticReviewUnitOwnership({ repoRoot: fx.root, courseKey: featureCourseKey(fx), logicalWorkIds: ["AC-1", "AC-2"] }), { claimed: false, batchRef: null });
    const replay = takeoverVerb(fx, "supersede-course-takeover", request);
    assert.equal(replay.status, 0, JSON.stringify(replay.out));
    assert.equal(replay.out.replay, true);
  } finally { cleanup(fx); }
});

test("PF94 TAKEOVER (4) refusals are typed: stale digest, open batch, registered history, partial work ids, bad reason", () => {
  const fx = takeoverFixture({ consume: false });
  try {
    const base = { repoRoot: fx.root, controlRoot: controlRootOf(fx), courseKey: "c".repeat(64), logicalWorkIds: ["AC-1", "AC-2"], courseHistoryRegistered: false };
    const code = (fn) => { try { fn(); } catch (e) { return e.code; } return null; };
    const open = CGB.inspectFeatureCourseTakeover(base);
    assert.equal(open.refusalCode, "CGB-TAKEOVER-OPEN");
    assert.equal(code(() => CGB.supersedeFeatureCourseTakeover({ ...base, digestSha256: open.digestSha256, reason: "r" })), "CGB-TAKEOVER-OPEN");
    assert.equal(code(() => CGB.supersedeFeatureCourseTakeover({ ...base, digestSha256: "a".repeat(64), reason: "r" })), "CGB-TAKEOVER-STALE");
    assert.equal(CGB.inspectFeatureCourseTakeover({ ...base, courseHistoryRegistered: true }).refusalCode, "CGB-TAKEOVER-HISTORY");
    assert.equal(CGB.inspectFeatureCourseTakeover({ ...base, logicalWorkIds: ["AC-1", "AC-2", "AC-3"] }).refusalCode, "CGB-TAKEOVER-PARTIAL");
    assert.equal(code(() => CGB.supersedeFeatureCourseTakeover({ ...base, digestSha256: open.digestSha256, reason: "see /etc/passwd" })), "CGB-TAKEOVER-REASON");
  } finally { cleanup(fx); }
});

test("PF94 TAKEOVER (5) a consumed feature-course batch of ANOTHER course key without lineage is retired, nothing is deleted, replay is idempotent, a fresh course may admit", () => {
  const fx = featureCourseFixture();
  try {
    assert.equal(admitSessionCriticReview(fx.request).status, "admitted");
    const verdictValue = { findings: [], deliberately_not_flagged: ["scope"], trajectory_verdict: "consistent", trajectory_evidence: "controlled fixture inspected", briefing_violations: [], pass: false };
    assert.equal(finalizeSessionCriticReview({ ...fx.request, verdict: verdictValue, allowCallerAuthoredFallback: true }).status, "completed");
    fx.featureId = "held-feature";
    const inspected = takeoverVerb(fx, "inspect-course-takeover", { schema: TAKEOVER_INSPECT_SCHEMA, featureId: fx.featureId });
    assert.equal(inspected.status, 0, JSON.stringify(inspected.out));
    assert.equal(inspected.out.originKind, "feature-course");
    assert.equal(inspected.out.allPacketsConsumed, true);
    assert.equal(inspected.out.courseHistoryRegistered, false);
    const newKey = featureCourseKey(fx);
    assert.notEqual(inspected.out.originTargets[0].courseKey, newKey);
    assert.equal(inspected.out.refusalCode, null);
    const request = { schema: TAKEOVER_SUPERSEDE_SCHEMA, featureId: fx.featureId, digestSha256: inspected.out.digestSha256, reason: "round 1 ran under an earlier course key" };
    const done = takeoverVerb(fx, "supersede-course-takeover", request);
    assert.equal(done.status, 0, JSON.stringify(done.out));
    const store = join(controlRootOf(fx), "generic-batches");
    assert.ok(existsSync(join(store, "superseded", inspected.out.digestSha256, "audit.json")));
    assert.equal(readdirSync(join(store, "logical")).length, 0);
    // PF-95: no origins entry of the old batch may remain live (the delivery-target entry blocked the same task on the course path); all of them moved.
    assert.equal(readdirSync(join(store, "origins")).length, 0);
    assert.equal(readdirSync(join(store, "superseded", inspected.out.digestSha256, "logical")).length, 2);
    assert.equal(readdirSync(join(store, "superseded", inspected.out.digestSha256, "origins")).length, 2);
    assert.ok(existsSync(join(store, inspected.out.batchRef.batchId, "registration.json")));
    assert.equal(CGB.assertFeatureCriticReviewUnitOwnership({ repoRoot: fx.root, courseKey: newKey, logicalWorkIds: ["scope-one", "scope-two"] }).claimed, false);
    assert.equal(takeoverVerb(fx, "supersede-course-takeover", request).out.replay, true);
  } finally { cleanup(fx); }
});

test("PF94 TAKEOVER (6) the same task is admitted again on the course path after the takeover", () => {
  const fx = featureCourseFixture();
  try {
    assert.equal(admitSessionCriticReview(fx.request).status, "admitted");
    const verdictValue = { findings: [], deliberately_not_flagged: ["scope"], trajectory_verdict: "consistent", trajectory_evidence: "controlled fixture inspected", briefing_violations: [], pass: false };
    assert.equal(finalizeSessionCriticReview({ ...fx.request, verdict: verdictValue, allowCallerAuthoredFallback: true }).status, "completed");
    fx.featureId = "held-feature";
    const inspected = takeoverVerb(fx, "inspect-course-takeover", { schema: TAKEOVER_INSPECT_SCHEMA, featureId: fx.featureId });
    assert.equal(inspected.out.refusalCode, null, JSON.stringify(inspected.out));
    // The untaken-over batch still owns the delivery target: the refusal must name the takeover verbs.
    let refused = null;
    try { admitSessionCriticReview({ ...fx.request, packetId: "9b".repeat(16) }); } catch (e) { refused = e; }
    assert.ok(refused, "an untaken-over batch refuses the same task");
    const done = takeoverVerb(fx, "supersede-course-takeover", { schema: TAKEOVER_SUPERSEDE_SCHEMA, featureId: fx.featureId, digestSha256: inspected.out.digestSha256, reason: "round 1 ran under an earlier course key" });
    assert.equal(done.status, 0, JSON.stringify(done.out));
    // The very same task id and delivery target (same authored-delivery record) is admitted again on the course path.
    assert.equal(admitSessionCriticReview({ ...fx.request, packetId: "9b".repeat(16) }).status, "admitted");
  } finally { cleanup(fx); }
});

test("C33A PR-2 a second packet over a range an open or released admitted packet of the same course holds is refused, and nothing is written", async () => {
  const { releaseCriticPacket } = await import("../lib/critic-packet-release.mjs");
  const fx = featureCourseFixture();
  try {
    assert.equal(admitSessionCriticReview(fx.request).status, "admitted");
    const controlRoot = join(realpathSync(fx.root), ".git", "agent-pipeline", "critic-packets");
    const second = "9c".repeat(16);
    const refusedCode = () => { try { admitSessionCriticReview({ ...fx.request, packetId: second }); return null; } catch (error) { return error.code; } };
    assert.equal(refusedCode(), "SCF-RANGE-ALREADY-ADMITTED", "an open round over the same range is continued, never doubled");
    assert.equal(existsSync(join(controlRoot, second)), false, "the refusal writes no packet");
    assert.equal(releaseCriticPacket({ controlRoot, packetId: fx.request.packetId, reason: "test release without verdict" }).status, "released");
    assert.equal(refusedCode(), "SCF-RANGE-ALREADY-ADMITTED", "a round released without a verdict is not replaced by a second full round");
    // C66 CD1 (2): a released packet that held a usable Source return keeps it as lineage (the release audit names it); a new FULL round for the same spec then needs the explicit confirmation.
    const auditPath = join(controlRoot, "released", "audit.jsonl");
    const audit = JSON.parse(readFileSync(auditPath, "utf8").trim().split("\n")[0]);
    writeFileSync(auditPath, `${JSON.stringify({ ...audit, keptReturns: [{ entryId: "a", verdictSha256: "a".repeat(64), pass: false, findingCount: 1, severities: ["major"] }] })}\n`);
    const refusal = (extra) => { try { admitSessionCriticReview({ ...fx.request, packetId: second, ...extra }); return null; } catch (error) { return error; } };
    assert.equal(refusal({})?.code, "SCF-PARTIAL-ROUND-FULL-REPEAT", "a usable return of a released round is never discarded by a silent second full round");
    const fullRepeat = refusal({});
    assert.match(`${fullRepeat.message} ${fullRepeat.detail ?? ""}`, /--confirm-full-round/u, "C75-B R-1: the refusal names the flag of the round command, not only the hand edit of the admit request");
    assert.equal(refusal({ confirmFullRound: true })?.code, "SCF-RANGE-ALREADY-ADMITTED", "the confirmation lifts only this gate; every other admission check still applies");
    assert.equal(existsSync(join(controlRoot, second)), false, "neither refusal writes a packet");
    // C50: a released packet whose preflightSha256/splitSha256 changed (e.g. after an exclusion fix) or a correction-diff delta round is not deadlocked.
    const { admittedPacketForRange } = await import("../lib/critic-packet-release.mjs");
    const releasedDir = join(controlRoot, "released", fx.request.packetId);
    const pkt = JSON.parse(readFileSync(join(releasedDir, "packet.json"), "utf8"));
    const adm = JSON.parse(readFileSync(join(releasedDir, "session-admission.json"), "utf8"));
    assert.deepEqual(
      admittedPacketForRange({ controlRoot, base: pkt.candidate.base, candidate: pkt.candidate.commit, packetId: second, courseSourceSha256: adm.courseSourceSha256, preflightSha256: adm.preflightSha256, splitSha256: adm.splitSha256 ?? null, isCorrectionDiff: false }),
      { packetId: fx.request.packetId, released: true },
      "unchanged released full round remains refused"
    );
    assert.equal(
      admittedPacketForRange({ controlRoot, base: pkt.candidate.base, candidate: pkt.candidate.commit, packetId: second, courseSourceSha256: adm.courseSourceSha256, preflightSha256: "f".repeat(64), splitSha256: adm.splitSha256 ?? null, isCorrectionDiff: false }),
      null,
      "C50: changed preflightSha256 after a briefing/exclusion fix is re-admittable"
    );
    assert.equal(
      admittedPacketForRange({ controlRoot, base: pkt.candidate.base, candidate: pkt.candidate.commit, packetId: second, courseSourceSha256: adm.courseSourceSha256, preflightSha256: adm.preflightSha256, splitSha256: adm.splitSha256 ?? null, isCorrectionDiff: true }),
      null,
      "C50: released delta round (isCorrectionDiff=true) is re-admittable on its exact delta range"
    );
  } finally { cleanup(fx); }
});

test("PF95 REPLAY (a) replaying a takeover audited before the origins fix moves the leftover origins entry of the old batch and the next admit succeeds", () => {
  const fx = featureCourseFixture();
  try {
    assert.equal(admitSessionCriticReview(fx.request).status, "admitted");
    const verdictValue = { findings: [], deliberately_not_flagged: ["scope"], trajectory_verdict: "consistent", trajectory_evidence: "controlled fixture inspected", briefing_violations: [], pass: false };
    assert.equal(finalizeSessionCriticReview({ ...fx.request, verdict: verdictValue, allowCallerAuthoredFallback: true }).status, "completed");
    fx.featureId = "held-feature";
    const inspected = takeoverVerb(fx, "inspect-course-takeover", { schema: TAKEOVER_INSPECT_SCHEMA, featureId: fx.featureId });
    assert.equal(inspected.out.refusalCode, null, JSON.stringify(inspected.out));
    const request = { schema: TAKEOVER_SUPERSEDE_SCHEMA, featureId: fx.featureId, digestSha256: inspected.out.digestSha256, reason: "round 1 ran under an earlier course key" };
    const done = takeoverVerb(fx, "supersede-course-takeover", request);
    assert.equal(done.status, 0, JSON.stringify(done.out));
    // Simulate the legacy state: the audit written before the origins fix names only the logical entries and the feature-course origins entry.
    const store = join(controlRootOf(fx), "generic-batches");
    const dir = join(store, "superseded", inspected.out.digestSha256);
    const delivery = inspected.out.originEntries.find((e) => e.kind === "authored-delivery").file;
    const auditPath = join(dir, "audit.json");
    const audit = JSON.parse(readFileSync(auditPath, "utf8"));
    assert.ok(audit.moves.some((m) => m.kind === "origins" && m.file === delivery), "the current writer lists the delivery entry");
    audit.moves = audit.moves.filter((m) => !(m.kind === "origins" && m.file === delivery));
    rmSync(auditPath, { force: true });
    writeFileSync(auditPath, canonicalJson(audit), { mode: 0o600 });
    const movedBytes = readFileSync(join(dir, "origins", delivery));
    renameSync(join(dir, "origins", delivery), join(store, "origins", delivery));
    assert.ok(existsSync(join(store, "origins", delivery)), "legacy state: the delivery entry is live again");
    // The same request (same digest) is replayed.
    const replay = takeoverVerb(fx, "supersede-course-takeover", request);
    assert.equal(replay.status, 0, JSON.stringify(replay.out));
    assert.equal(replay.out.status, "superseded");
    assert.equal(replay.out.replay, true);
    assert.equal(existsSync(join(store, "origins", delivery)), false, "the leftover delivery entry is no longer live");
    assert.equal(readdirSync(join(store, "origins")).length, 0);
    assert.ok(existsSync(join(dir, "origins", delivery)), "it is under the superseded directory of that digest");
    assert.deepEqual(readFileSync(join(dir, "origins", delivery)), movedBytes, "nothing was deleted or rewritten");
    assert.deepEqual(JSON.parse(readFileSync(auditPath, "utf8")), audit, "the audit record stays append-only");
    // A second replay is idempotent.
    const again = takeoverVerb(fx, "supersede-course-takeover", request);
    assert.equal(again.out.replay, true);
    assert.equal(readdirSync(join(dir, "origins")).length, 2);
    assert.equal(readdirSync(join(store, "origins")).length, 0);
    // The same task is admitted again on the course path.
    assert.equal(admitSessionCriticReview({ ...fx.request, packetId: "9b".repeat(16) }).status, "admitted");
  } finally { cleanup(fx); }
});

test("Cut A (5) the explicit fallback completes with the weaker marker, keeps reviewPass, and never masks a bad binding", () => {
  const fx = fixture();
  try {
    const request = preadmitted(fx, { packetId: "b2".repeat(16), allowCallerAuthoredFallback: true });
    assert.throws(() => finalizeRaw(request, { readOriginalSourceReturnFn: originStub({ verdictSha256: "d".repeat(64) }) }), codeIs(ORIGIN_BINDING));
    // G20-24 restatement: the option no longer decides anything; a request without it completes under the same weaker marker.
    const fresh = fixture();
    try {
      const withoutOption = finalizeRaw(preadmitted(fresh, { packetId: "b3".repeat(16) }));
      assert.equal(withoutOption.independence, "caller-authored-fallback");
      assert.equal(withoutOption.receipt.session.freshContext, false);
    } finally { cleanup(fresh); }
    const result = finalizeRaw(request);
    assert.equal(result.status, "completed");
    assert.equal(result.independence, "caller-authored-fallback");
    assert.equal(result.origin, "caller-authored");
    assert.equal(result.receipt.reviewPass, true);
    // D2a: the receipt of a self-authored verdict does not claim a fresh independent context.
    assert.equal(result.receipt.independence, "caller-authored-fallback");
    assert.equal(result.receipt.session.freshContext, false);
    assert.equal(result.receipt.session.historyInherited, true);
    assert.equal(validateSessionCriticReceipt(result.receipt), result.receipt);
    const flags = (freshContext, historyInherited) => ({ ...result.receipt.session, freshContext, historyInherited });
    assert.throws(() => validateSessionCriticReceipt({ ...result.receipt, session: flags(true, false) }), codeIs("SCF-RECEIPT"));
    assert.throws(() => validateSessionCriticReceipt({ ...result.receipt, independence: "unknown-label" }), codeIs("SCF-RECEIPT"));
    assert.throws(() => validateSessionCriticReceipt({ ...result.receipt, independence: "source-issued-origin" }), codeIs("SCF-RECEIPT"));
    assert.throws(() => validateSessionCriticReceipt({ ...result.receipt, session: flags(true, true) }), codeIs("SCF-RECEIPT"));
  } finally { cleanup(fx); }
});

test("Cut A (6) CLI finalize without an origin completes under the caller-authored label, never SCF-INTERNAL or a stop", () => {
  const fx = fixture();
  try {
    const requestPath = writeScratchRequest(fx, "finalize-request.json", cliBatchRequest(fx));
    assert.equal(runSessionCriticFinalizerCli(["admit", "--root", fx.root, "--request", requestPath]).exitCode, 0);
    writeFileSync(join(fx.root, "evidence", "critic-verdict.json"), `${JSON.stringify(verdict())}\n`);
    const result = runSessionCriticFinalizerCli(["finalize", "--root", fx.root, "--request", requestPath]);
    assert.equal(result.exitCode, 0);
    assert.notEqual(result.output.schema, SESSION_CRITIC_CLI_ERROR_SCHEMA);
    assert.notEqual(result.output.code, ORIGIN_UNAVAILABLE);
    assert.equal(result.output.status, "completed");
    assert.equal(result.output.independence, "caller-authored-fallback");
    assert.equal(result.output.nativeAttestation, false);
  } finally { cleanup(fx); }
});

// G20-39 (candidate 20, AC-108): the Critic subagent's stop issues the Source return record into the private control area, and the
// finalizer's CLI reads it there. Criterion-bound cases, written before the producer existed.
const SOURCE_RETURN_FILE = "source-return.json";
const verdictDigest = (value) => createHash("sha256").update(canonicalJson(value)).digest("hex");
function admitViaCli(fx) {
  const requestPath = writeScratchRequest(fx, "finalize-request.json", cliBatchRequest(fx));
  assert.equal(runSessionCriticFinalizerCli(["admit", "--root", fx.root, "--request", requestPath]).exitCode, 0);
  const controlRoot = join(fx.root, ".git", "agent-pipeline", "critic-packets");
  const packetId = "6".repeat(32);
  const { admission } = inspectClaimedSessionAdmission({ controlRoot, packetId });
  return { requestPath, controlRoot, packetId, admission };
}
function writeSourceReturn(admitted, overrides = {}, verdictValue = verdict()) {
  const record = { schema: ORIGIN_SCHEMA, issuer: "source", packetId: admitted.packetId, packetDigest: admitted.admission.packetDigest,
    claimant: { runner: "codex", adapter: "session-functional-equivalent" }, sessionId: admitted.admission.sessionId, verdictSha256: verdictDigest(verdictValue),
    issuedAtMs: Date.now() - 1000, expiresAtMs: Date.now() + 60_000, ...overrides };
  writeFileSync(join(admitted.controlRoot, admitted.packetId, SOURCE_RETURN_FILE), `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
  return record;
}
const stopInput = (text, overrides = {}) => ({ hook_event_name: "SubagentStop", session_id: "33333333-aaaa-bbbb-cccc-444444444444", agent_type: "critic",
  last_assistant_message: text, stop_hook_active: false, cwd: "/work", ...overrides });
const criticReturn = (value = verdict()) => `Report written to the notes file.\n\n\`\`\`json\n${JSON.stringify(value, null, 2)}\n\`\`\`\n`;

test("G20-39 (a) the CLI finalize reads the Source return record from the private control area and finalizes source-issued-origin", () => {
  const fx = fixture();
  try {
    const admitted = admitViaCli(fx);
    writeFileSync(join(fx.root, "evidence", "critic-verdict.json"), `${JSON.stringify(verdict())}\n`);
    writeSourceReturn(admitted);
    const result = runSessionCriticFinalizerCli(["finalize", "--root", fx.root, "--request", admitted.requestPath]);
    assert.equal(result.exitCode, 0, JSON.stringify(result.output));
    assert.equal(result.output.status, "completed");
    assert.equal(result.output.independence, "source-issued-origin");
    assert.equal(result.output.origin, "source");
    assert.equal(result.output.receipt.independence, "source-issued-origin");
  } finally { cleanup(fx); }
});

test("G20-39 (b) a record in the control area that does not bind the returned verdict, the packet or the session is refused, never relabelled", () => {
  for (const overrides of [{ verdictSha256: "d".repeat(64) }, { packetDigest: "c".repeat(64) }, { sessionId: "another-session-1" }, { issuer: "caller" }, { expiresAtMs: Date.now() - 1 }]) {
    const fx = fixture();
    try {
      const admitted = admitViaCli(fx);
      writeFileSync(join(fx.root, "evidence", "critic-verdict.json"), `${JSON.stringify(verdict())}\n`);
      writeSourceReturn(admitted, overrides);
      const result = runSessionCriticFinalizerCli(["finalize", "--root", fx.root, "--request", admitted.requestPath]);
      assert.equal(result.exitCode, 2, JSON.stringify(overrides));
      assert.equal(result.output.code, ORIGIN_BINDING, JSON.stringify(overrides));
    } finally { cleanup(fx); }
  }
});

test("C27 F26: a report quoting a tagged code snippet before its verdict still issues the record, also from a hand-back", async () => {
  const { extractCriticVerdict, issueCriticSourceReturn } = await import("../lib/critic-source-return.mjs");
  const quoted = (value) => `# Critic review\n\n- F1 evidence:\n  \`\`\`js\n  if (!st.pending) { save(); }\n  \`\`\`\n- more prose\n\n\`\`\`json\n${JSON.stringify(value)}\n\`\`\`\n`;
  assert.deepEqual(extractCriticVerdict(quoted(verdict())), verdict(), "the snippet's closing line must not open a block");
  assert.deepEqual(extractCriticVerdict(`${quoted(verdict())}\nClosing remark.\n`), verdict(), "text after the verdict block changes nothing");
  assert.deepEqual(extractCriticVerdict(`${quoted(verdict())}\n\`\`\`js\nafter();\n\`\`\`\n`), verdict(), "a later tagged snippet is not the verdict");
  assert.equal(extractCriticVerdict("```js\nconst x = 1;\n```\n"), null, "a tagged snippet alone holds no verdict");
  assert.equal(extractCriticVerdict("```json\n{\"pass\":true}\n```\n"), null, "the schema still decides");
  const fx = fixture();
  try {
    admitViaCli(fx);
    const issued = issueCriticSourceReturn({ commonDir: join(fx.root, ".git"), runner: "codex", input: stopInput("", {}), readHandbackFn: () => ({ ok: true, message: quoted(verdict()) }) });
    assert.equal(issued.status, "issued", JSON.stringify(issued));
  } finally { cleanup(fx); }
});

test("C33A a verdict under a '## Verdict JSON' heading without a code fence and with text after it is still the verdict; the schema still decides", async () => {
  const { extractCriticVerdict, issueCriticSourceReturn } = await import("../lib/critic-source-return.mjs");
  const tricky = { ...verdict(), trajectory_evidence: `${verdict().trajectory_evidence ?? ""} a brace } and a quote \\" inside a string` };
  const headed = (value, tail = "") => `# Critic review\n\nFindings above.\n\n## Verdict JSON\n\n${JSON.stringify(value, null, 2)}\n${tail}`;
  assert.deepEqual(extractCriticVerdict(headed(verdict())), verdict(), "the object under the heading is the verdict");
  assert.deepEqual(extractCriticVerdict(headed(verdict(), "\nThe review is complete; two majors need a fix.\n")), verdict(), "text after the object changes nothing");
  assert.deepEqual(extractCriticVerdict(headed(tricky)), tricky, "a brace or an escaped quote inside a string does not end the object");
  assert.deepEqual(extractCriticVerdict(`## Verdict JSON\n{"pass":false}\n\n### verdict json\n${JSON.stringify(verdict())}\n`), verdict(), "the LAST heading counts");
  assert.equal(extractCriticVerdict("## Verdict JSON\n\n{\"pass\":true}\n"), null, "the schema still decides");
  assert.equal(extractCriticVerdict(`## Verdict JSON\n\n${JSON.stringify(verdict()).slice(0, -1)}\n`), null, "an unbalanced object is no verdict");
  const fx = fixture();
  try {
    admitViaCli(fx);
    const issued = issueCriticSourceReturn({ commonDir: join(fx.root, ".git"), runner: "codex", input: stopInput("", {}), readHandbackFn: () => ({ ok: true, message: headed(verdict(), "\nDone.\n") }) });
    assert.equal(issued.status, "issued", JSON.stringify(issued));
  } finally { cleanup(fx); }
});

test("G20-39 (c) the Critic stop hook issues the record bound to the claimed packet and to the returned verdict; finalize then reads it", async () => {
  const { issueCriticSourceReturn } = await import("../lib/critic-source-return.mjs");
  const fx = fixture();
  try {
    const admitted = admitViaCli(fx);
    const issued = issueCriticSourceReturn({ commonDir: join(fx.root, ".git"), runner: "codex", input: stopInput(criticReturn()) });
    assert.equal(issued.status, "issued", JSON.stringify(issued));
    assert.equal(issued.packetId, admitted.packetId);
    const record = JSON.parse(readFileSync(join(admitted.controlRoot, admitted.packetId, SOURCE_RETURN_FILE), "utf8"));
    assert.deepEqual(Object.keys(record).sort(), ["claimant", "expiresAtMs", "issuedAtMs", "issuer", "packetDigest", "packetId", "schema", "sessionId", "verdictSha256"]);
    assert.equal(record.packetDigest, admitted.admission.packetDigest);
    assert.equal(record.sessionId, admitted.admission.sessionId);
    assert.deepEqual(record.claimant, { runner: "codex", adapter: "session-functional-equivalent" });
    assert.equal(record.verdictSha256, verdictDigest(verdict()));
    assert.ok(record.expiresAtMs > record.issuedAtMs);
    // The coordinator copies the Critic's returned JSON verbatim: the identical close finalizes source-issued.
    writeFileSync(join(fx.root, "evidence", "critic-verdict.json"), `${JSON.stringify(verdict())}\n`);
    assert.equal(runSessionCriticFinalizerCli(["finalize", "--root", fx.root, "--request", admitted.requestPath]).output.independence, "source-issued-origin");
  } finally { cleanup(fx); }
});

test("G20-39 (d) a verdict that differs from the one the Critic returned finalizes to a refusal; a second stop never overwrites the record", async () => {
  const { issueCriticSourceReturn } = await import("../lib/critic-source-return.mjs");
  const fx = fixture();
  try {
    const admitted = admitViaCli(fx);
    assert.equal(issueCriticSourceReturn({ commonDir: join(fx.root, ".git"), runner: "codex", input: stopInput(criticReturn()) }).status, "issued");
    const again = issueCriticSourceReturn({ commonDir: join(fx.root, ".git"), runner: "codex", input: stopInput(criticReturn(verdict({ pass: false, findings: [] }))) });
    assert.notEqual(again.status, "issued");
    writeFileSync(join(fx.root, "evidence", "critic-verdict.json"), `${JSON.stringify(verdict({ deliberately_not_flagged: ["scope", "added by the caller"] }))}\n`);
    const result = runSessionCriticFinalizerCli(["finalize", "--root", fx.root, "--request", admitted.requestPath]);
    assert.equal(result.exitCode, 2);
    assert.equal(result.output.code, ORIGIN_BINDING);
  } finally { cleanup(fx); }
});

test("G20-39 (e) an unmarked or non-Critic stop, a stop without a schema-shaped verdict, and a stop of another runner are a silent no-op that writes nothing", async () => {
  const { issueCriticSourceReturn } = await import("../lib/critic-source-return.mjs");
  const fx = fixture();
  try {
    const admitted = admitViaCli(fx);
    const target = join(admitted.controlRoot, admitted.packetId, SOURCE_RETURN_FILE);
    const attempts = [
      { runner: "codex", input: stopInput(criticReturn(), { agent_type: "goldfish-implementor" }) },
      { runner: "codex", input: stopInput(criticReturn(), { agent_type: undefined }) },
      { runner: "codex", input: stopInput("The review is finished; no machine-readable verdict was returned.") },
      { runner: "codex", input: stopInput(criticReturn({ pass: true })) },
      { runner: "claude", input: stopInput(criticReturn()) },
      { runner: "codex", input: stopInput(criticReturn(), { hook_event_name: "PostToolUse" }) },
    ];
    for (const attempt of attempts) {
      const outcome = issueCriticSourceReturn({ commonDir: join(fx.root, ".git"), ...attempt });
      assert.notEqual(outcome.status, "issued", JSON.stringify(outcome));
      assert.equal(existsSync(target), false);
    }
    // The namespaced agent type of a plugin Critic is the Critic.
    assert.equal(issueCriticSourceReturn({ commonDir: join(fx.root, ".git"), runner: "codex", input: stopInput(criticReturn(), { agent_type: "pipeline-core:critic" }) }).status, "issued");
  } finally { cleanup(fx); }
});

// C21H (AC-108, CGF-03): the second projected Codex Critic role `critic-high-risk` is the Critic for the Source return exactly like `critic`;
// `default` with a model and effort set on the spawn call (what every Codex round used before) and every other agent type stay not-applicable.
test("C21H (a) a Codex Critic stop under the agent type critic-high-risk issues the Source return like critic; default and every other type stay a silent no-op", async () => {
  const { issueCriticSourceReturn } = await import("../lib/critic-source-return.mjs");
  const fx = fixture();
  try {
    const admitted = admitViaCli(fx);
    const target = join(admitted.controlRoot, admitted.packetId, SOURCE_RETURN_FILE);
    for (const agentType of ["default", "worker", "critic-high-risk-extra", "high-risk", "critic-high", "pipeline-core:goldfish-deep"]) {
      const outcome = issueCriticSourceReturn({ commonDir: join(fx.root, ".git"), runner: "codex", input: stopInput(criticReturn(), { agent_type: agentType }) });
      assert.equal(outcome.status, "not-applicable", agentType);
      assert.equal(existsSync(target), false, agentType);
    }
    const issued = issueCriticSourceReturn({ commonDir: join(fx.root, ".git"), runner: "codex", input: stopInput(criticReturn(), { agent_type: "critic-high-risk" }) });
    assert.equal(issued.status, "issued", JSON.stringify(issued));
    assert.equal(issued.packetId, admitted.packetId);
    const record = JSON.parse(readFileSync(target, "utf8"));
    assert.equal(record.packetDigest, admitted.admission.packetDigest);
    assert.deepEqual(record.claimant, { runner: "codex", adapter: "session-functional-equivalent" });
    writeFileSync(join(fx.root, "evidence", "critic-verdict.json"), `${JSON.stringify(verdict())}\n`);
    assert.equal(runSessionCriticFinalizerCli(["finalize", "--root", fx.root, "--request", admitted.requestPath]).output.independence, "source-issued-origin");
  } finally { cleanup(fx); }
});

test("C21H (b) the namespaced critic-high-risk type is the Critic as well, and only the codex and claude stop events issue it", async () => {
  const { issueCriticSourceReturn } = await import("../lib/critic-source-return.mjs");
  const fx = fixture();
  try {
    const admitted = admitViaCli(fx);
    const target = join(admitted.controlRoot, admitted.packetId, SOURCE_RETURN_FILE);
    assert.notEqual(issueCriticSourceReturn({ commonDir: join(fx.root, ".git"), runner: "antigravity", input: stopInput(criticReturn(), { agent_type: "critic-high-risk" }) }).status, "issued");
    assert.notEqual(issueCriticSourceReturn({ commonDir: join(fx.root, ".git"), runner: "codex", input: stopInput(criticReturn(), { agent_type: "critic-high-risk", hook_event_name: "PostToolUse" }) }).status, "issued");
    assert.equal(existsSync(target), false);
    assert.equal(issueCriticSourceReturn({ commonDir: join(fx.root, ".git"), runner: "codex", input: stopInput(criticReturn(), { agent_type: "pipeline-core:critic-high-risk" }) }).status, "issued");
  } finally { cleanup(fx); }
});

// C32 (Codex greenfield report, candidate 31 run): a Critic stop that issues no Source return leaves one small diagnostic note, and the close and the split merge say why.
test("C32 the last Critic stop is noted, also when no record is issued, and the sentence names what the hook saw", async () => {
  const { issueCriticSourceReturn, readCriticStopNote, describeCriticStopNote } = await import("../lib/critic-source-return.mjs");
  const fx = fixture();
  try {
    const admitted = admitViaCli(fx);
    const target = join(admitted.controlRoot, admitted.packetId, SOURCE_RETURN_FILE);
    const commonDir = join(fx.root, ".git");
    assert.equal(readCriticStopNote({ controlRoot: admitted.controlRoot }), null, "no stop yet");
    assert.match(describeCriticStopNote(null), /recorded no Critic subagent stop/u);
    // A Critic stop whose final message holds no verdict: no record, a note with the reason.
    assert.equal(issueCriticSourceReturn({ commonDir, runner: "codex", input: stopInput("The review is finished; no machine-readable verdict was returned.", { agent_type: "critic" }) }).status, "no-verdict");
    let note = readCriticStopNote({ controlRoot: admitted.controlRoot });
    assert.deepEqual([note.runner, note.agentType, note.status], ["codex", "critic", "no-verdict"]);
    assert.match(note.reason, /does not end in a fenced JSON verdict/u);
    // A verdict under another agent type (what a `default` spawn returns): still not applicable, and the note names the type.
    assert.equal(issueCriticSourceReturn({ commonDir, runner: "codex", input: stopInput(criticReturn(), { agent_type: "default" }) }).status, "not-applicable");
    note = readCriticStopNote({ controlRoot: admitted.controlRoot });
    assert.deepEqual([note.agentType, note.status], ["default", "verdict-under-other-agent-type"]);
    assert.match(describeCriticStopNote(note), /agent type default\) ended as verdict-under-other-agent-type: a subagent of type default returned a Critic verdict, but only the agent types critic and critic-high-risk/u);
    assert.equal(existsSync(target), false, "no record from a non-Critic type");
    // A non-Critic stop without a verdict leaves the note as it was; an issued stop notes itself.
    issueCriticSourceReturn({ commonDir, runner: "codex", input: stopInput("done", { agent_type: "goldfish-implementor" }) });
    assert.equal(readCriticStopNote({ controlRoot: admitted.controlRoot }).status, "verdict-under-other-agent-type");
    assert.equal(issueCriticSourceReturn({ commonDir, runner: "codex", input: stopInput(criticReturn(), { agent_type: "critic" }) }).status, "issued");
    assert.equal(readCriticStopNote({ controlRoot: admitted.controlRoot }).status, "issued");
  } finally { cleanup(fx); }
});

// G20-41 (candidate 20, AC-108): on Antigravity the Critic CHILD's final `send_message` to its parent conversation issues the same record.
// Criterion-bound cases, written before the producer existed. The child is recognised only through runner-written facts: its own conversationId,
// the descriptor the host wrote under the PARENT's brain directory, and the Recipient; payloads are shaped like the M4c measurement.
const AGY_PARENT = "7d1f0c52-2b7e-4a39-9f0e-3a5c1b8d2e41";
const AGY_CHILD = "c3a9e6b4-51d8-4f27-8a60-0e9b7d4c1f25";
function agyBrain({ typeName = "critic", role = "critic", childId = AGY_CHILD, parentId = AGY_PARENT, withDescriptor = true } = {}) {
  const brain = mkdtempSync(join(tmpdir(), "agy-brain-"));
  const subagents = join(brain, parentId, ".system_generated", "subagents");
  mkdirSync(subagents, { recursive: true });
  mkdirSync(join(brain, childId), { recursive: true });
  if (withDescriptor) {
    writeFileSync(join(subagents, `${childId}.json`), `${JSON.stringify({ conversationId: childId, subagentDescriptor: { typeName, role },
      state: "SUBAGENT_STATE_ALIVE", spawnStepIndex: 3, workspaceUris: [] }, null, 2)}\n`);
  }
  return brain;
}
function agySendMessage(fx, brain, { message = criticReturn(), recipient = AGY_PARENT, name = "send_message", childId = AGY_CHILD, artifact = null } = {}) {
  return { conversationId: childId, artifactDirectoryPath: artifact ?? join(brain, childId), modelName: "gemini-3-pro", stepIdx: 9,
    toolCall: { name, args: { Message: message, Recipient: recipient } }, transcriptPath: join(brain, childId, "transcript.jsonl"), workspacePaths: [fx.root, fx.root] };
}
const AGY_ROUTE = { routeId: "session-critic", runner: "antigravity", adapter: "session-functional-equivalent", provider: "google", modelTier: "higher-capability", effortTier: "xhigh" };
function admitAntigravity(fx) {
  const requestPath = writeScratchRequest(fx, "finalize-request.json", cliBatchRequest(fx, { route: AGY_ROUTE }));
  const admitted = runSessionCriticFinalizerCli(["admit", "--root", fx.root, "--request", requestPath]);
  assert.equal(admitted.exitCode, 0, JSON.stringify(admitted.output));
  const controlRoot = join(fx.root, ".git", "agent-pipeline", "critic-packets");
  const packetId = "6".repeat(32);
  return { requestPath, controlRoot, packetId, admission: inspectClaimedSessionAdmission({ controlRoot, packetId }).admission };
}
async function agyIssue(input) {
  const { evaluateNativeChildCall } = await import("../lib/agy-native-goldfish.mjs");
  const { issueAntigravityCriticReturn } = await import("../hooks/antigravity-pretool-guard.mjs");
  return issueAntigravityCriticReturn(input, evaluateNativeChildCall(input).attributed);
}

test("G20-41 (a) the Critic child's send_message to its parent issues the record bound to the claimed packet and the returned verdict; finalize then reads it", async () => {
  const fx = fixture();
  const brain = agyBrain();
  try {
    const admitted = admitAntigravity(fx);
    const issued = await agyIssue(agySendMessage(fx, brain));
    assert.equal(issued.status, "issued", JSON.stringify(issued));
    assert.equal(issued.packetId, admitted.packetId);
    const target = join(admitted.controlRoot, admitted.packetId, SOURCE_RETURN_FILE);
    const record = JSON.parse(readFileSync(target, "utf8"));
    assert.equal(record.schema, ORIGIN_SCHEMA);
    assert.equal(record.issuer, "source");
    assert.equal(record.packetDigest, admitted.admission.packetDigest);
    assert.equal(record.sessionId, admitted.admission.sessionId);
    assert.deepEqual(record.claimant, { runner: "antigravity", adapter: "session-functional-equivalent" });
    assert.equal(record.verdictSha256, verdictDigest(verdict()));
    writeFileSync(join(fx.root, "evidence", "critic-verdict.json"), `${JSON.stringify(verdict())}\n`);
    const finalized = runSessionCriticFinalizerCli(["finalize", "--root", fx.root, "--request", admitted.requestPath]);
    assert.equal(finalized.exitCode, 0, JSON.stringify(finalized.output));
    assert.equal(finalized.output.independence, "source-issued-origin");
    // The hook fires twice per tool call (child worktree cwd, then the main repository cwd): the second firing finds the record and changes nothing.
    const bytes = readFileSync(target, "utf8");
    const again = await agyIssue(agySendMessage(fx, brain));
    assert.notEqual(again.status, "issued", JSON.stringify(again));
    assert.equal(readFileSync(target, "utf8"), bytes);
  } finally { rmSync(brain, { recursive: true, force: true }); cleanup(fx); }
});

test("G20-41 (b) a send_message that the runner-written facts do not identify as the Critic child's final message to its parent is a silent no-op that writes nothing", async () => {
  const fx = fixture();
  const goldfishBrain = agyBrain({ typeName: "goldfish-implementor", role: "implementer" });
  const criticBrain = agyBrain();
  const bareBrain = agyBrain({ withDescriptor: false });
  try {
    const admitted = admitAntigravity(fx);
    const target = join(admitted.controlRoot, admitted.packetId, SOURCE_RETURN_FILE);
    const attempts = [
      ["a Recipient that is not the parent", agySendMessage(fx, criticBrain, { recipient: "00000000-0000-4000-8000-000000000000" })],
      ["no Recipient", { ...agySendMessage(fx, criticBrain), toolCall: { name: "send_message", args: { Message: criticReturn() } } }],
      ["a non-Critic child", agySendMessage(fx, goldfishBrain)],
      ["a conversation with no host descriptor (the parent itself)", agySendMessage(fx, bareBrain, { childId: AGY_PARENT })],
      ["a conversation whose descriptor the host did not write", agySendMessage(fx, bareBrain)],
      ["an artifact directory of another conversation", agySendMessage(fx, criticBrain, { artifact: join(criticBrain, AGY_PARENT) })],
      ["another tool", agySendMessage(fx, criticBrain, { name: "view_file" })],
      ["a message without a schema-shaped verdict", agySendMessage(fx, criticBrain, { message: "The review is finished; no machine-readable verdict was returned." })],
      ["a verdict-shaped object that is not a verdict", agySendMessage(fx, criticBrain, { message: criticReturn({ pass: true }) })],
    ];
    for (const [label, input] of attempts) {
      const outcome = await agyIssue(input);
      assert.notEqual(outcome.status, "issued", `${label}: ${JSON.stringify(outcome)}`);
      assert.equal(existsSync(target), false, label);
    }
  } finally { for (const dir of [goldfishBrain, criticBrain, bareBrain]) rmSync(dir, { recursive: true, force: true }); cleanup(fx); }
});

// C68 D1 (A7; AC-264 is the closest existing accepted criterion, Spec unchanged): a Critic child that sends its verdict to a Recipient other than the host-observed parent is refused AT THE SEND with a typed repair naming the observed id,
// so the child retries with the right id; it is never silently recorded as a caller-authored round (the Antigravity greenfield of 2026-11-27: a mistyped parent id downgraded an isolated round 3).
test("C68-D1 A7 a verdict sent to a Recipient that is not the host-observed parent is refused at the send with the observed id, statelessly, and issues no record; the retry with the observed id issues it", async () => {
  const fx = fixture();
  const brain = agyBrain();
  const wrong = "00000000-0000-4000-8000-000000000000";
  try {
    const admitted = admitAntigravity(fx);
    const target = join(admitted.controlRoot, admitted.packetId, SOURCE_RETURN_FILE);
    const refused = await agyIssue(agySendMessage(fx, brain, { recipient: wrong }));
    assert.deepEqual([refused.status, refused.refuse, refused.observedParent, refused.sentRecipient], ["recipient-mismatch", true, AGY_PARENT, wrong], JSON.stringify(refused));
    assert.equal((await agyIssue(agySendMessage(fx, brain, { recipient: wrong }))).refuse, true, "the hook fires twice per call and both firings agree: the refusal keeps no state");
    assert.equal(existsSync(target), false, "nothing is recorded for a refused send");
    const missing = await agyIssue({ ...agySendMessage(fx, brain), toolCall: { name: "send_message", args: { Message: criticReturn() } } });
    assert.deepEqual([missing.status, missing.refuse, missing.observedParent, missing.sentRecipient], ["recipient-mismatch", true, AGY_PARENT, null], "a missing Recipient is the same failure class");
    const retried = await agyIssue(agySendMessage(fx, brain));
    assert.equal(retried.status, "issued", JSON.stringify(retried));
    writeFileSync(join(fx.root, "evidence", "critic-verdict.json"), `${JSON.stringify(verdict())}\n`);
    assert.equal(runSessionCriticFinalizerCli(["finalize", "--root", fx.root, "--request", admitted.requestPath]).output.independence, "source-issued-origin", "the round stays isolated");
  } finally { rmSync(brain, { recursive: true, force: true }); cleanup(fx); }
});

test("C68-D1 A7 the mismatch refusal needs the Critic child, its own artifact directory and a verdict: a message without a verdict, another child or another conversation stays a silent no-op", async () => {
  const fx = fixture();
  const goldfishBrain = agyBrain({ typeName: "goldfish-implementor", role: "implementer" });
  const criticBrain = agyBrain();
  const bareBrain = agyBrain({ withDescriptor: false });
  const wrong = "00000000-0000-4000-8000-000000000000";
  try {
    admitAntigravity(fx);
    for (const [label, input] of [["a message without a verdict", agySendMessage(fx, criticBrain, { recipient: wrong, message: "The review is finished; no verdict block." })],
      ["a non-Critic child", agySendMessage(fx, goldfishBrain, { recipient: wrong })], ["no host descriptor", agySendMessage(fx, bareBrain, { recipient: wrong })],
      ["an artifact directory of another conversation", agySendMessage(fx, criticBrain, { recipient: wrong, artifact: join(criticBrain, AGY_PARENT) })], ["another tool", agySendMessage(fx, criticBrain, { recipient: wrong, name: "view_file" })]]) {
      const outcome = await agyIssue(input);
      assert.notEqual(outcome.refuse, true, label); assert.notEqual(outcome.status, "recipient-mismatch", label);
    }
    const { criticReturnRecipientDenial } = await import("../hooks/antigravity-pretool-guard.mjs");
    const text = criticReturnRecipientDenial({ observedParent: AGY_PARENT, sentRecipient: wrong });
    assert.match(text, /CRITIC-RETURN-RECIPIENT-MISMATCH/u); assert.ok(text.includes(AGY_PARENT) && text.includes(wrong), "the denial names the observed parent id and the id that was sent");
    assert.match(text, /send the same message again/iu);
  } finally { for (const dir of [goldfishBrain, criticBrain, bareBrain]) rmSync(dir, { recursive: true, force: true }); cleanup(fx); }
});

test("C21B a Critic child's message without a verdict is sent back once while its packet waits, the same hook step stays refused, a later step passes, and the corrected message still issues", async () => {
  const fx = fixture();
  const brain = agyBrain();
  const plain = "The review is finished; the findings are in the report above.";
  const step = (stepIdx, message = plain) => ({ ...agySendMessage(fx, brain, { message }), stepIdx });
  try {
    const admitted = admitAntigravity(fx);
    const target = join(admitted.controlRoot, admitted.packetId, SOURCE_RETURN_FILE);
    const first = await agyIssue(step(9));
    assert.deepEqual([first.status, first.refuse, first.packetId], ["no-verdict", true, admitted.packetId], JSON.stringify(first));
    const secondFiring = await agyIssue(step(9));
    assert.equal(secondFiring.refuse, true, "the hook fires twice for one call and both firings must agree");
    const later = await agyIssue(step(11));
    assert.equal(later.status, "no-verdict"); assert.notEqual(later.refuse, true, "a Critic that cannot state a verdict must get out");
    assert.equal(existsSync(target), false);
    const corrected = await agyIssue(step(13, criticReturn()));
    assert.equal(corrected.status, "issued", JSON.stringify(corrected));
  } finally { rmSync(brain, { recursive: true, force: true }); cleanup(fx); }
});

test("C21B an Antigravity Critic message whose verdict contradicts itself is sent back once and issues no record", async () => {
  const fx = fixture();
  const brain = agyBrain();
  try {
    const admitted = admitAntigravity(fx);
    const target = join(admitted.controlRoot, admitted.packetId, SOURCE_RETURN_FILE);
    const send = (stepIdx, value) => ({ ...agySendMessage(fx, brain, { message: criticReturn(value) }), stepIdx });
    const first = await agyIssue(send(9, verdict({ trajectory_verdict: "not verifiable", pass: true })));
    assert.equal(first.refuse, true, JSON.stringify(first)); assert.equal(existsSync(target), false);
    assert.equal((await agyIssue(send(11, verdict({ trajectory_verdict: "not verifiable", pass: false })))).status, "issued");
  } finally { rmSync(brain, { recursive: true, force: true }); cleanup(fx); }
});

test("C21B a message without a verdict is not refused when no packet waits for one, and a stepless payload is refused at most once", async () => {
  const fx = fixture();
  const brain = agyBrain();
  try {
    const none = await agyIssue(agySendMessage(fx, brain, { message: "no verdict here" }));
    assert.equal(none.status, "no-verdict"); assert.notEqual(none.refuse, true);
    admitAntigravity(fx);
    const stepless = () => { const { stepIdx, ...rest } = agySendMessage(fx, brain, { message: "no verdict here" }); return rest; };
    assert.equal((await agyIssue(stepless())).refuse, true);
    assert.notEqual((await agyIssue(stepless())).refuse, true, "without a step index a repeat is never treated as the same call");
  } finally { rmSync(brain, { recursive: true, force: true }); cleanup(fx); }
});

test("C21B the Antigravity guard itself denies the verdict-less message, names the required shape, and admits the same message at a later step", () => {
  const fx = fixture();
  const brain = agyBrain();
  const home = mkdtempSync(join(tmpdir(), "c21b-home-"));
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  const guard = fileURLToPath(new URL("../hooks/antigravity-pretool-guard.mjs", import.meta.url));
  const fire = (stepIdx) => spawnSync(process.execPath, [guard], { cwd: fx.root, env, encoding: "utf8", input: JSON.stringify({ ...agySendMessage(fx, brain, { message: "The review is finished." }), stepIdx }), timeout: 30000 });
  const scope = new URL("../lib/governance-scope.mjs", import.meta.url).href;
  // Only an enrolled repository reaches the guard's checks; the enrolment runs under the throwaway HOME so nothing lands outside the fixture.
  const enrolment = spawnSync(process.execPath, ["--input-type=module", "-e", `const s=await import(${JSON.stringify(scope)});const plan=s.planGovernanceScopeDecision({rootDir:${JSON.stringify(fx.root)},decision:"enroll",by:"Synthetic fixture operator"});s.applyGovernanceScopeDecision(plan,{activate:true,planSha256:plan.planSha256});`], { cwd: fx.root, env, encoding: "utf8", timeout: 30000 });
  assert.equal(enrolment.status, 0, enrolment.stderr);
  try {
    admitAntigravity(fx);
    const refused = fire(21);
    assert.equal(JSON.parse(refused.stdout).decision, "deny", refused.stdout + refused.stderr);
    assert.match(refused.stdout, /CRITIC-VERDICT-JSON-REQUIRED/u);
    for (const key of ["findings", "deliberately_not_flagged", "trajectory_verdict", "trajectory_evidence", "briefing_violations", "pass"]) assert.ok(refused.stdout.includes(key), key);
    assert.doesNotMatch(fire(23).stdout, /CRITIC-VERDICT-JSON-REQUIRED/u);
  } finally { rmSync(brain, { recursive: true, force: true }); rmSync(home, { recursive: true, force: true }); cleanup(fx); }
});

test("G20-41 (d) the Critic is named by the descriptor's type or its role, exactly (the plugin namespace is stripped); a name that merely contains the word is not the Critic", async () => {
  for (const [descriptor, expected] of [
    [{ typeName: "pipeline-core:critic", role: "reviewer" }, "issued"],
    [{ typeName: "general", role: "critic" }, "issued"],
    [{ typeName: "critic-helper", role: "scribe" }, "no-critic"],
  ]) {
    const fx = fixture();
    const brain = agyBrain(descriptor);
    try {
      admitAntigravity(fx);
      const outcome = await agyIssue(agySendMessage(fx, brain));
      if (expected === "issued") assert.equal(outcome.status, "issued", JSON.stringify([descriptor, outcome]));
      else assert.notEqual(outcome.status, "issued", JSON.stringify([descriptor, outcome]));
    } finally { rmSync(brain, { recursive: true, force: true }); cleanup(fx); }
  }
});

test("G20-41 (c) a packet of another runner is never answered by an Antigravity child", async () => {
  const fx = fixture();
  const brain = agyBrain();
  try {
    const admitted = admitViaCli(fx); // the fixture route is codex
    const outcome = await agyIssue(agySendMessage(fx, brain));
    assert.notEqual(outcome.status, "issued", JSON.stringify(outcome));
    assert.equal(existsSync(join(admitted.controlRoot, admitted.packetId, SOURCE_RETURN_FILE)), false);
  } finally { rmSync(brain, { recursive: true, force: true }); cleanup(fx); }
});

const FALLBACK_FLAG = "--allow-caller-authored-fallback";

test("Cut A follow-up (1) CLI finalize without the flag and without a Source record reports the same result as with the flag", () => {
  const fx = fixture();
  try {
    const requestPath = writeScratchRequest(fx, "finalize-request.json", cliBatchRequest(fx));
    assert.equal(runSessionCriticFinalizerCli(["admit", "--root", fx.root, "--request", requestPath]).exitCode, 0);
    writeFileSync(join(fx.root, "evidence", "critic-verdict.json"), `${JSON.stringify(verdict())}\n`);
    const result = runSessionCriticFinalizerCli(["finalize", "--root", fx.root, "--request", requestPath]);
    assert.equal(result.exitCode, 0);
    assert.equal(result.output.status, "completed");
    assert.equal(result.output.independence, "caller-authored-fallback");
    assert.equal(result.output.origin, "caller-authored");
  } finally { cleanup(fx); }
});

test("Cut A follow-up (2) CLI finalize with the flag completes and reports caller-authored-fallback", () => {
  const fx = fixture();
  try {
    const requestPath = writeScratchRequest(fx, "finalize-request.json", cliBatchRequest(fx));
    assert.equal(runSessionCriticFinalizerCli(["admit", "--root", fx.root, "--request", requestPath]).exitCode, 0);
    writeFileSync(join(fx.root, "evidence", "critic-verdict.json"), `${JSON.stringify(verdict())}\n`);
    const result = runSessionCriticFinalizerCli(["finalize", "--root", fx.root, "--request", requestPath, FALLBACK_FLAG]);
    assert.equal(result.exitCode, 0);
    assert.equal(result.output.status, "completed");
    assert.equal(result.output.independence, "caller-authored-fallback");
    assert.equal(result.output.origin, "caller-authored");
    assert.equal(result.output.nativeAttestation, false);
  } finally { cleanup(fx); }
});

test("Cut A follow-up (3) the flag on any other command is SCF-USAGE", () => {
  const fx = fixture();
  try {
    const requestPath = writeScratchRequest(fx, "finalize-request.json", cliBatchRequest(fx));
    for (const command of ["admit", "register-batch", "append-correction", "export"]) {
      const result = runSessionCriticFinalizerCli([command, "--root", fx.root, "--request", requestPath, FALLBACK_FLAG]);
      assert.equal(result.exitCode, 2, command);
      assert.equal(result.output.code, "SCF-USAGE", command);
    }
  } finally { cleanup(fx); }
});

test("Cut A follow-up (4) a wrong or duplicated sixth token is SCF-USAGE and nothing is consumed", () => {
  const fx = fixture();
  try {
    const requestPath = writeScratchRequest(fx, "finalize-request.json", cliBatchRequest(fx));
    for (const tail of [["--allow-caller-authored"], ["--allow-caller-authored-fallback=true"], ["yes"], [FALLBACK_FLAG, FALLBACK_FLAG], [""]]) {
      const result = runSessionCriticFinalizerCli(["finalize", "--root", fx.root, "--request", requestPath, ...tail]);
      assert.equal(result.exitCode, 2, JSON.stringify(tail));
      assert.equal(result.output.code, "SCF-USAGE", JSON.stringify(tail));
    }
  } finally { cleanup(fx); }
});

// D173 (PF-80): the CLI names the cause of an internal refusal. An argv whose first element throws reaches the
// adapter's catch with any thrown value the case needs, without a model call or a fixture repository.
const D173_ERROR_SCHEMA = "pipeline.session-critic-finalization-error.v1";
function d173Cli(thrown) {
  const argv = ["finalize", "--root", "x", "--request", "y"];
  Object.defineProperty(argv, 0, { get() { throw thrown; } });
  return runSessionCriticFinalizerCli(argv);
}

test("D173 an untyped throw reaching the CLI catch keeps SCF-INTERNAL and names the constructor or inner code", () => {
  class D173CustomFailure {}
  const bare = d173Cli(new D173CustomFailure());
  assert.equal(bare.exitCode, 2);
  assert.equal(bare.output.code, "SCF-INTERNAL");
  assert.equal(bare.output.detail, "untyped error: D173CustomFailure");
  const coded = d173Cli(Object.assign(new Error("record missing"), { code: "LDE-RECORD-MISSING" }));
  assert.equal(coded.output.code, "SCF-INTERNAL");
  assert.equal(coded.output.detail, "LDE-RECORD-MISSING: record missing");
  const root = mkdtempSync(join(tmpdir(), "session-critic-finalizer-d173-"));
  try {
    const real = runSessionCriticFinalizerCli(["finalize", "--root", join(root, "missing"), "--request", "scratch/r.json"]);
    assert.equal(real.output.code, "SCF-INTERNAL");
    assert.match(real.output.detail, /^ENOENT: no such file or directory, [a-z]+ '<path>'$/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("D173 a detail never carries an absolute path", () => {
  const result = d173Cli(new Error("failed reading /home/user/secret/file.json and C:\\Users\\x\\y.txt today"));
  assert.equal(result.output.code, "SCF-INTERNAL");
  assert.equal(result.output.detail, "failed reading <path> and <path> today");
  assert.doesNotMatch(result.output.detail, /\/home|C:\\/u);
});

test("D173 a detail uses only the first line and is capped at 200 characters", () => {
  const result = d173Cli(new Error(`${"x".repeat(300)}\nsecond line SECRET`));
  assert.equal(result.output.detail.length, 200);
  assert.doesNotMatch(result.output.detail, /SECRET/u);
  const spaced = d173Cli(new Error("a   b\t c\nrest"));
  assert.equal(spaced.output.detail, "a b c");
});

test("D173 a typed error keeps its code and gains a detail only when its message differs from the code", () => {
  const same = new SessionCriticFinalizerError("SCF-D173-TYPED");
  Object.defineProperty(same, "message", { value: "SCF-D173-TYPED" });
  const typed = d173Cli(same);
  assert.equal(typed.exitCode, 2);
  assert.equal(typed.output.code, "SCF-D173-TYPED");
  assert.equal(Object.hasOwn(typed.output, "detail"), false);
  const usage = runSessionCriticFinalizerCli(["finalize", "--root", "x"]);
  assert.equal(usage.output.code, "SCF-USAGE");
  assert.equal(usage.output.schema, SESSION_CRITIC_CLI_ERROR_SCHEMA);
  // 17: the usage refusal names the verbs and the argument shape (the detail is one line of at most 200 characters).
  // QG-04 restated (C33A): the two PO exception verbs are named too; the text is shortened to stay inside the 200 characters.
  assert.equal(usage.output.detail, "SCF-USAGE: usage: session-critic-finalizer.mjs <admit|finalize|register-batch|append-correction|po-exception-request|po-exception-finalize> --root <repo> --request <scratch file> (export: own usage)");
  assert.ok(usage.output.detail.length <= 200);
});

test("D173 an output without a detail is byte-identical to the old shape", () => {
  const batch = Object.assign(new Error("CGB-D173"), { name: "GenericCriticBatchError", code: "CGB-D173" });
  assert.equal(JSON.stringify(d173Cli(batch).output), `{"schema":"${D173_ERROR_SCHEMA}","status":"rejected","code":"CGB-D173"}`);
  assert.equal(SESSION_CRITIC_CLI_ERROR_SCHEMA, D173_ERROR_SCHEMA);
});

test("a foreign failure inside the generic batch keeps CGB-PHYSICAL and surfaces its original cause", () => {
  const root = mkdtempSync(join(tmpdir(), "session-critic-finalizer-cause-"));
  try {
    const input = { controlRoot: join(root, "missing", "critic-packets"), packetId: "6".repeat(32),
      batchRef: { batchId: "7".repeat(32), registrationSha256: "8".repeat(64) },
      memberSha256: "9".repeat(64), preflightSha256: "a".repeat(64) };
    // A control root whose parent does not exist makes the filesystem, not the batch, fail.
    assert.throws(() => readReservedGenericCriticBatchAdmission(input),
      (error) => error.name === "GenericCriticBatchError" && error.code === "CGB-PHYSICAL" && error.cause === "ENOENT"
        && typeof error.detail === "string" && error.detail.includes("ENOENT"));
    // A refusal the batch itself raises is passed through untouched and carries no cause.
    assert.throws(() => readReservedGenericCriticBatchAdmission({ controlRoot: input.controlRoot }),
      (error) => error.name === "GenericCriticBatchError" && error.code === "CGB-SHAPE" && !Object.hasOwn(error, "cause"));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// Evidence export. The Critic's notes live in ignored scratch/ and its receipt in the git-private journal, so
// neither outlives the session; `export` publishes both as tracked project evidence. Every case below reaches
// its consumed packet through the product's own admit -> finalize route.
const EXPORT_FILES = Object.freeze(["receipt.json", "report.md", "index.json"]);
function sha(bytes) { return createHash("sha256").update(bytes).digest("hex"); }
function criticNotes(fx, text = "# Critic notes\n\nNo findings.\n", name = "critic-notes.md") {
  mkdirSync(join(fx.root, "scratch"), { recursive: true });
  writeFileSync(join(fx.root, "scratch", name), text);
  return `scratch/${name}`;
}
function exportOptions(fx, packetId, overrides = {}) {
  return { root: fx.root, packetId, reportPath: "scratch/critic-notes.md", outDir: `specs/alpha/evidence/critic/${packetId}`, ...overrides };
}
function refused(action, code) {
  assert.throws(action, (error) => error instanceof SessionCriticFinalizerError && error.code === code, code);
}
function journalReceiptBody(fx, packetId) {
  return JSON.parse(readFileSync(join(fx.root, ".git", "agent-pipeline", "critic-packets", packetId, "receipt.json"), "utf8")).body;
}

test("the close's journal export writes the verdict, not the notes, checks the bound digest, and leaves the lineage alone", () => {
  const fx = fixture();
  try {
    const packetId = "1".repeat(32); const outDir = `specs/alpha/evidence/critic/${packetId}`;
    const finding = { gap: "a named gap", risk: "a named risk", severity: "minor", evidence: "a:1", spec_ref: "AC-1" };
    assert.equal(finalizeSessionCriticReview(preadmitted(fx, { packetId, verdict: verdict({ findings: [finding] }) })).status, "completed");
    criticNotes(fx, "SECRET WORKING NOTE\n");
    const tampered = (reader) => (args) => { const real = reader(args); return { ...real, result: { ...real.result, verdict: { ...real.result.verdict, pass: false } } }; };
    refused(() => exportCriticRoundFromJournal({ root: fx.root, packetId, outDir }, { readConsumedCandidateResultFn: tampered(readConsumedCandidateResult) }), "SCF-EXPORT-UNCONSUMED");
    assert.equal(existsSync(join(fx.root, outDir)), false, "a digest mismatch writes nothing");
    const result = exportCriticRoundFromJournal({ root: fx.root, packetId, outDir });
    assert.equal(result.status, "exported"); assert.equal(result.lineage, undefined, "the close does not touch the lineage");
    assert.deepEqual(readdirSync(join(fx.root, outDir)).sort(), [...EXPORT_FILES].sort());
    const report = readFileSync(join(fx.root, outDir, "report.md"), "utf8");
    assert.ok(report.includes("a named gap") && report.includes("a named risk") && report.includes("Findings: 1"), report);
    assert.ok(!report.includes("SECRET WORKING NOTE"), "working notes stay out");
    assert.equal(JSON.parse(readFileSync(join(fx.root, outDir, "index.json"), "utf8")).reportSha256, sha(Buffer.from(report, "utf8")));
  } finally { cleanup(fx); }
});

test("export publishes a consumed review as receipt, report and index with matching hashes", () => {
  const fx = fixture();
  try {
    const packetId = "1".repeat(32);
    assert.equal(finalizeSessionCriticReview(preadmitted(fx, { packetId })).status, "completed");
    const notes = "# Critic notes\n\nNo findings.\n";
    criticNotes(fx, notes);
    const options = exportOptions(fx, packetId);
    const result = exportSessionCriticEvidence(options);
    assert.equal(result.schema, SESSION_CRITIC_EXPORT_RESULT_SCHEMA);
    assert.equal(result.status, "exported");
    assert.equal(result.outDir, options.outDir);
    assert.deepEqual(result.paths, EXPORT_FILES.map((name) => `${options.outDir}/${name}`));
    assert.deepEqual(readdirSync(join(fx.root, options.outDir)).sort(), [...EXPORT_FILES].sort());
    const receiptBytes = readFileSync(join(fx.root, options.outDir, "receipt.json"), "utf8");
    assert.equal(receiptBytes, canonicalJson(journalReceiptBody(fx, packetId)), "the receipt is the journal record body, byte for byte");
    assert.equal(validateSessionCriticReceipt(JSON.parse(receiptBytes)).packetId, packetId);
    const reportBytes = readFileSync(join(fx.root, options.outDir, "report.md"));
    assert.equal(reportBytes.toString("utf8"), notes);
    const indexBytes = readFileSync(join(fx.root, options.outDir, "index.json"));
    const index = JSON.parse(indexBytes.toString("utf8"));
    assert.deepEqual(Object.keys(index).sort(), ["candidate", "findingCount", "packetId", "receiptSha256", "reportSha256", "reviewPass", "schema"]);
    assert.deepEqual(index, {
      schema: SESSION_CRITIC_EVIDENCE_INDEX_SCHEMA, packetId, candidate: { commit: fx.candidate, tree: fx.tree },
      receiptSha256: sha(receiptBytes), reportSha256: sha(reportBytes), reviewPass: true, findingCount: 0,
    });
    assert.equal(result.receiptSha256, index.receiptSha256);
    assert.equal(result.reportSha256, index.reportSha256);
    assert.equal(result.indexSha256, sha(indexBytes));
    // The journal is only read, and a second export of the same review is refused instead of overwriting.
    assert.equal(canonicalJson(journalReceiptBody(fx, packetId)), receiptBytes);
    refused(() => exportSessionCriticEvidence(options), "SCF-EXPORT-EXISTS");
    assert.equal(readFileSync(join(fx.root, options.outDir, "report.md"), "utf8"), notes);
  } finally { cleanup(fx); }
});

test("PF94 export (1) the export result names the lineage registration before the next correction commit", () => {
  const fx = fixture();
  try {
    const packetId = "7".repeat(32);
    assert.equal(finalizeSessionCriticReview(preadmitted(fx, { packetId })).status, "completed");
    criticNotes(fx, "# Critic notes\n\nNo findings.\n");
    const result = exportSessionCriticEvidence(exportOptions(fx, packetId));
    assert.equal(typeof result.next, "string");
    assert.ok(result.next.includes(packetId), "next names the literal packet id");
    assert.ok(result.next.includes("--add-review-lineage --packet"));
    assert.ok(result.next.includes("before the next correction commit"));
    assert.ok(result.next.includes("supersede-course-takeover"));
    assert.ok(!result.next.includes("\n"), "next is one line");
    assert.ok(!result.next.includes("/home/"), "next carries no absolute path");
    // W9 (D223) restates the pinned key list: the export result now also carries the `lineage` field. This fixture has no registered
    // feature package, so the lineage is "not-written" with a typed code, and `next` keeps the takeover pointer for exactly that case.
    assert.equal(result.lineage.status, "not-written");
    assert.match(result.lineage.code, /^FPR-/u);
    assert.deepEqual(Object.keys(result).sort(),
      ["indexSha256", "lineage", "next", "outDir", "packetId", "paths", "receiptSha256", "reportSha256", "schema", "status"]);
  } finally { cleanup(fx); }
});

test("a round holding only minors is recorded as passed, whatever the Critic set for pass, and the minor stays in the verdict", () => {
  const fx = fixture();
  try {
    const packetId = "3".repeat(32);
    const finding = { gap: "missing edge", risk: "small", severity: "minor", evidence: "specs/spec.md:1", spec_ref: "AC-1" };
    const given = verdict({ findings: [finding], pass: false });
    const done = finalizeSessionCriticReview(preadmitted(fx, { packetId, verdict: given }));
    assert.equal(done.status, "completed");
    assert.equal(done.receipt.reviewPass, true);
    assert.equal(done.receipt.findingCount, 1);
    assert.equal(given.pass, false, "the Critic's own verdict is not rewritten");
  } finally { cleanup(fx); }
});

test("a failing review exports too, with reviewPass false and its finding count", () => {
  const fx = fixture();
  try {
    const packetId = "2".repeat(32);
    const finding = { gap: "missing edge", risk: "failure", severity: "major", evidence: "specs/spec.md:1", spec_ref: "AC-1" };
    const done = finalizeSessionCriticReview(preadmitted(fx, { packetId, verdict: verdict({ findings: [finding], pass: false }) }));
    assert.equal(done.status, "completed");
    assert.equal(done.receipt.reviewPass, false);
    criticNotes(fx, "# Critic notes\n\nOne major finding.\n");
    const options = exportOptions(fx, packetId);
    exportSessionCriticEvidence(options);
    const index = JSON.parse(readFileSync(join(fx.root, options.outDir, "index.json"), "utf8"));
    assert.equal(index.reviewPass, false);
    assert.equal(index.findingCount, 1);
    const receipt = JSON.parse(readFileSync(join(fx.root, options.outDir, "receipt.json"), "utf8"));
    assert.equal(receipt.reviewPass, false);
    assert.equal(sha(readFileSync(join(fx.root, options.outDir, "receipt.json"))), index.receiptSha256);
    // C24: the close coordinator's read-only verb reports the same standing with the counts the one-shot close needs.
    const standing = (packet) => JSON.parse(spawnSync(process.execPath, [fileURLToPath(new URL("./close-coordinator.mjs", import.meta.url)), "critic-standing", "--root", fx.root, "--packet", packet], { encoding: "utf8" }).stdout);
    assert.deepEqual([standing(packetId).status, standing(packetId).blockers, standing(packetId).majors, standing(packetId).minors], ["failed", 0, 1, 0]);
    assert.equal(standing("9".repeat(32)).status, "unknown");
  } finally { cleanup(fx); }
});

test("export refuses an unconsumed packet, an unsafe destination and an unusable report without publishing", () => {
  const fx = fixture();
  try {
    const packetId = "3".repeat(32);
    const request = preadmitted(fx, { packetId });
    criticNotes(fx);
    // Claimed but never finalized, and a packet that was never admitted: neither has a consumed receipt.
    refused(() => exportSessionCriticEvidence(exportOptions(fx, packetId)), "SCF-EXPORT-UNCONSUMED");
    refused(() => exportSessionCriticEvidence(exportOptions(fx, "9".repeat(32))), "SCF-EXPORT-UNCONSUMED");
    assert.equal(finalizeSessionCriticReview(request).status, "completed");
    for (const outDir of [
      `evidence/critic/${packetId}`, `specs/alpha/evidence/critic/${"4".repeat(32)}`, "specs/alpha/evidence/critic",
      `specs/alpha/evidence/critic/${packetId}/`, `specs/../evidence/critic/${packetId}`,
      `specs/a b/evidence/critic/${packetId}`, `/tmp/specs/alpha/evidence/critic/${packetId}`,
    ]) refused(() => exportSessionCriticEvidence(exportOptions(fx, packetId, { outDir })), "SCF-EXPORT-PATH");
    for (const reportPath of ["../notes.md", "scratch/../notes.md", "/etc/hostname", ".git/HEAD", "scratch/", "./scratch/critic-notes.md"]) {
      refused(() => exportSessionCriticEvidence(exportOptions(fx, packetId, { reportPath })), "SCF-EXPORT-PATH");
    }
    refused(() => exportSessionCriticEvidence(exportOptions(fx, packetId, { reportPath: "scratch/absent.md" })), "SCF-EXPORT-REPORT-MISSING");
    refused(() => exportSessionCriticEvidence(exportOptions(fx, packetId, { reportPath: criticNotes(fx, "", "empty.md") })), "SCF-EXPORT-REPORT-MISSING");
    let linked = false;
    try {
      symlinkSync(join(fx.root, "scratch", "critic-notes.md"), join(fx.root, "scratch", "link.md"));
      symlinkSync(join(fx.root, "evidence"), join(fx.root, "specs", "linked"));
      linked = true;
    } catch { /* a host that may not create symlinks cannot create the hazard either */ }
    if (linked) {
      refused(() => exportSessionCriticEvidence(exportOptions(fx, packetId, { reportPath: "scratch/link.md" })), "SCF-EXPORT-PATH");
      refused(() => exportSessionCriticEvidence(exportOptions(fx, packetId, { outDir: `specs/linked/evidence/critic/${packetId}` })), "SCF-EXPORT-PATH");
    }
    assert.equal(existsSync(join(fx.root, "specs", "alpha")), false);
    assert.equal(existsSync(join(fx.root, "evidence", "critic")), false);
    const options = exportOptions(fx, packetId);
    mkdirSync(join(fx.root, options.outDir), { recursive: true });
    refused(() => exportSessionCriticEvidence(options), "SCF-EXPORT-EXISTS");
    assert.deepEqual(readdirSync(join(fx.root, options.outDir)), []);
  } finally { cleanup(fx); }
});

test("the export verb runs from a scratch request with no git on PATH and closes its request vocabulary", () => {
  const fx = fixture();
  try {
    const packetId = "5".repeat(32);
    assert.equal(finalizeSessionCriticReview(preadmitted(fx, { packetId })).status, "completed");
    const reportPath = criticNotes(fx);
    const outDir = `specs/beta/evidence/critic/${packetId}`;
    const good = { schema: SESSION_CRITIC_EXPORT_REQUEST_SCHEMA, packetId, reportPath, outDir };
    const requestPath = writeScratchRequest(fx, "export-request.json", good);
    // A child with an empty PATH: any git invocation on the export route would fail it rather than pass unnoticed.
    const script = fileURLToPath(new URL("./session-critic-finalizer.mjs", import.meta.url));
    const child = spawnSync(process.execPath, [script, "export", "--root", fx.root, "--request", requestPath],
      { encoding: "utf8", env: { ...process.env, PATH: "" } });
    assert.equal(child.status, 0, `${child.stdout}${child.stderr}`);
    const output = JSON.parse(child.stdout);
    assert.equal(output.schema, SESSION_CRITIC_EXPORT_RESULT_SCHEMA);
    assert.equal(output.status, "exported");
    assert.equal(output.packetId, packetId);
    assert.ok(typeof output.next === "string" && output.next.includes(`--add-review-lineage --packet ${packetId}`));
    assert.deepEqual(readdirSync(join(fx.root, outDir)).sort(), [...EXPORT_FILES].sort());
    assert.equal(readFileSync(join(fx.root, outDir, "receipt.json"), "utf8"), canonicalJson(journalReceiptBody(fx, packetId)));
    const unwritten = `specs/beta/evidence/critic/${"6".repeat(32)}`;
    for (const [request, code] of [
      [{ ...good, extra: 1 }, "SCF-EXPORT-REQUEST"],
      [{ schema: good.schema, packetId, reportPath }, "SCF-EXPORT-REQUEST"],
      [{ ...good, schema: "pipeline.session-critic-export-request.v2" }, "SCF-EXPORT-REQUEST"],
      [{ ...good, packetId: "NOT-A-PACKET" }, "SCF-EXPORT-REQUEST"],
      [{ ...good, reportPath: 7 }, "SCF-EXPORT-REQUEST"],
      [{ ...good, outDir: unwritten }, "SCF-EXPORT-PATH"],
      [good, "SCF-EXPORT-EXISTS"],
    ]) {
      const path = writeScratchRequest(fx, "bad-export-request.json", request);
      const result = runSessionCriticFinalizerCli(["export", "--root", fx.root, "--request", path]);
      assert.equal(result.exitCode, 2, code);
      assert.equal(result.output.schema, SESSION_CRITIC_CLI_ERROR_SCHEMA);
      assert.equal(result.output.status, "rejected");
      assert.equal(result.output.code, code);
    }
    for (const [argv, code] of [
      [["export", "--root", fx.root], "SCF-EXPORT-USAGE"],
      [["export", "--root", fx.root, "--request", "../outside.json"], "SCF-EXPORT-REQUEST-FILE"],
      [["exportx", "--root", fx.root, "--request", requestPath], "SCF-USAGE"],
    ]) assert.equal(runSessionCriticFinalizerCli(argv).output.code, code);
    assert.equal(existsSync(join(fx.root, unwritten)), false);
  } finally { cleanup(fx); }
});

// D1: the admit and finalize request carries the Critic range bindings file (review.correctionInputBindings).
const D1_DERIVE = fileURLToPath(new URL("./critic-correction-input-bindings.mjs", import.meta.url));
function d1Derive(fx, head, out) {
  mkdirSync(join(fx.root, "scratch"), { recursive: true });
  const result = spawnSync(process.execPath, [D1_DERIVE, "derive", "--root", fx.root, "--base", fx.base, "--head", head, "--out", out], { encoding: "utf8" });
  assert.equal(result.status, 0, `${result.stdout}${result.stderr}`);
  return out;
}
function d1Request(fx, bindings) {
  const request = cliBatchRequest(fx);
  if (bindings !== undefined) request.review = { ...request.review, correctionInputBindings: bindings };
  return request;
}
function d1Admit(fx, request, name = "d1-request.json") {
  return runSessionCriticFinalizerCli(["admit", "--root", fx.root, "--request", writeScratchRequest(fx, name, request)]);
}

// W9 slice 3 restatement: the preflight derives the bindings in memory when the request carries none, so admit without the field is admitted and the
// packet binds the derived echo ({ path: null, derived: true, ... }) instead of the old refusal CDP-CORRECTION-INPUT-REQUIRED.
test("D1 walk (1) admit without the bindings field is admitted with the derived bindings and the packet binds the derived echo", () => {
  const fx = fixture({ handover: true });
  try {
    const request = d1Request(fx);
    const result = d1Admit(fx, request);
    assert.equal(result.exitCode, 0, JSON.stringify(result.output));
    const controlRoot = join(fx.root, git(fx.root, ["rev-parse", "--git-common-dir"]), "agent-pipeline", "critic-packets");
    const readback = inspectClaimedSessionAdmission({ controlRoot, packetId: request.packetId });
    const expected = preflightCriticDispatch({ root: fx.root, base: fx.base, candidate: fx.candidate, specPath: "specs/spec.md",
      guardrailPaths: [".claude/pipeline.yaml"], evidencePaths: ["evidence/verify.json"], priorCriticEvidencePath: null });
    assert.equal(expected.correctionInputBindings.derived, true);
    assert.equal(expected.correctionInputBindings.path, null);
    assert.match(expected.correctionInputBindings.digestSha256, /^[0-9a-f]{64}$/u);
    assert.equal(readback.packet.request.sessionBinding.preflightSha256, createHash("sha256").update(canonicalJson(expected)).digest("hex"));
  } finally { cleanup(fx); }
});

test("D1 walk (2) the real derive command writes the bindings file under scratch/", () => {
  const fx = fixture({ handover: true });
  try {
    d1Derive(fx, fx.candidate, "scratch/bindings.json");
    const written = JSON.parse(readFileSync(join(fx.root, "scratch", "bindings.json"), "utf8"));
    assert.match(written.digestSha256, /^[0-9a-f]{64}$/u);
    assert.equal(written.exclusions.length > 0, true);
  } finally { cleanup(fx); }
});

test("D1 walk (3) admit with the bindings file is admitted and the packet binds the echoed bindings", () => {
  const fx = fixture({ handover: true });
  try {
    d1Derive(fx, fx.candidate, "scratch/bindings.json");
    const request = d1Request(fx, "scratch/bindings.json");
    const result = d1Admit(fx, request);
    assert.equal(result.exitCode, 0, JSON.stringify(result.output));
    const controlRoot = join(fx.root, git(fx.root, ["rev-parse", "--git-common-dir"]), "agent-pipeline", "critic-packets");
    const readback = inspectClaimedSessionAdmission({ controlRoot, packetId: request.packetId });
    const expected = preflightCriticDispatch({ root: fx.root, base: fx.base, candidate: fx.candidate, specPath: "specs/spec.md",
      guardrailPaths: [".claude/pipeline.yaml"], evidencePaths: ["evidence/verify.json"], priorCriticEvidencePath: null,
      correctionInputBindings: "scratch/bindings.json" });
    assert.equal(expected.correctionInputBindings.path, "scratch/bindings.json");
    assert.equal(readback.packet.request.sessionBinding.preflightSha256, createHash("sha256").update(canonicalJson(expected)).digest("hex"));
  } finally { cleanup(fx); }
});

test("D1 walk (4) finalize with the same request and a valid verdict completes", () => {
  const fx = fixture({ handover: true });
  try {
    d1Derive(fx, fx.candidate, "scratch/bindings.json");
    const requestPath = writeScratchRequest(fx, "d1-request.json", d1Request(fx, "scratch/bindings.json"));
    assert.equal(runSessionCriticFinalizerCli(["admit", "--root", fx.root, "--request", requestPath]).exitCode, 0);
    writeFileSync(join(fx.root, "evidence", "critic-verdict.json"), `${JSON.stringify(verdict())}\n`);
    const result = runSessionCriticFinalizerCli(["finalize", "--root", fx.root, "--request", requestPath, FALLBACK_FLAG]);
    assert.equal(result.exitCode, 0, JSON.stringify(result.output));
    assert.equal(result.output.status, "completed");
  } finally { cleanup(fx); }
});

test("D1 walk (5) a stale bindings file is refused at admit", () => {
  const fx = fixture({ handover: true });
  try {
    d1Derive(fx, fx.historicalCandidate, "scratch/stale.json");
    const result = d1Admit(fx, d1Request(fx, "scratch/stale.json"));
    assert.equal(result.exitCode, 2);
    assert.match(result.output.detail, /CDP-CORRECTION-INPUT-STALE/u);
  } finally { cleanup(fx); }
});

test("D1 walk (6) v1 and v2 requests accept the optional key and pass it to the preflight; absent means no property", () => {
  const fx = fixture();
  try {
    const seen = [];
    writeFileSync(join(fx.root, "evidence", "critic-verdict.json"), `${JSON.stringify(verdict())}\n`);
    const deps = { preflightCriticDispatchFn: (input) => { seen.push(input); throw new Error("d1-spy-stop"); } };
    const v1 = (bindings) => cliRequest(fx, bindings === undefined ? {} : { review: { ...cliRequest(fx).review, correctionInputBindings: bindings } });
    const v2 = (bindings) => {
      const review = { ...cliRequest(fx).review, courseContext: null, ...(bindings === undefined ? {} : { correctionInputBindings: bindings }) };
      return cliRequest(fx, { schema: SESSION_CRITIC_FINALIZE_REQUEST_V2_SCHEMA, review });
    };
    const v3 = (bindings) => d1Request(fx, bindings);
    for (const [name, build] of [["v1", v1], ["v2", v2], ["v3", v3]]) {
      for (const command of ["admit", "finalize"]) {
        seen.length = 0;
        const withKey = runSessionCriticFinalizerCli([command, "--root", fx.root, "--request", writeScratchRequest(fx, "d1-spy.json", build("scratch/b.json"))], deps);
        assert.notEqual(withKey.output.code, "SCF-REQUEST", `${name} ${command}`);
        assert.equal(seen.length, 1, `${name} ${command}`);
        assert.equal(seen[0].correctionInputBindings, "scratch/b.json", `${name} ${command}`);
        seen.length = 0;
        runSessionCriticFinalizerCli([command, "--root", fx.root, "--request", writeScratchRequest(fx, "d1-spy.json", build(undefined))], deps);
        assert.equal(seen.length, 1, `${name} ${command}`);
        assert.equal(Object.hasOwn(seen[0], "correctionInputBindings"), false, `${name} ${command}`);
      }
    }
    for (const bad of ["", 7, null]) {
      const result = runSessionCriticFinalizerCli(["admit", "--root", fx.root, "--request", writeScratchRequest(fx, "d1-bad.json", d1Request(fx, bad))], deps);
      assert.equal(result.output.code, "SCF-REQUEST", String(bad));
      // 17: the detail points at --help, which lists the exact keys (the detail itself is cut to one short line).
      assert.match(result.output.detail, /session-critic-finalizer\.mjs --help lists its exact keys/u, String(bad));
    }
  } finally { cleanup(fx); }
});

test("17 the finalizer --help lists the closed finalization request keys and the usage refusal names the verbs", () => {
  const help = spawnSync(process.execPath, [FINALIZER_SCRIPT, "--help"], { encoding: "utf8" });
  assert.equal(help.status, 0);
  for (const key of ["schema", "taskId", "projectId", "sessionId", "packetId", "trigger", "route {routeId, runner, adapter, provider, modelTier, effortTier}",
    "review {base, candidate, specPath, guardrailPaths[], evidencePaths[],", "priorCriticEvidencePath|null", "verdictPath", "event (null or {eventOutPath, featureId})"]) {
    assert.ok(help.stdout.includes(key), `--help names ${key}`);
  }
  assert.match(help.stdout, /pipeline\.session-critic-finalization-request\.v1 \(v2 adds review\.courseContext, v3 adds review\.genericBatchRef\)/u);
  const usage = runSessionCriticFinalizerCli(["bogus-verb"]);
  assert.equal(usage.output.code, "SCF-USAGE");
  assert.match(usage.output.detail, /usage: session-critic-finalizer\.mjs <admit\|finalize\|register-batch\|append-correction\|po-exception-request\|po-exception-finalize> --root/u);
  assert.ok(usage.output.detail.length <= 200, "the detail is not cut inside the sentence");
});

test("W7 round takeover CLI: a consumed round whose lineage cannot be registered any more is retired by the verbs its refusal names, and each refusal text names a verb that admits", async () => {
  const fx = featureCourseFixture();
  try {
    assert.equal(admitSessionCriticReview(fx.request).status, "admitted");
    const verdictValue = { findings: [], deliberately_not_flagged: ["scope"], trajectory_verdict: "consistent", trajectory_evidence: "controlled fixture inspected", briefing_violations: [], pass: false };
    assert.equal(finalizeSessionCriticReview({ ...fx.request, verdict: verdictValue, allowCallerAuthoredFallback: true }).status, "completed");
    fx.featureId = "held-feature";
    // A non-evidence commit follows the round candidate: the lineage can no longer be registered.
    writeFileSync(join(fx.root, "later-change.txt"), "a correction commit after the round\n");
    commit(fx.root, "correction after the round");
    // The fixture manifest is not a full approved package, so the registration verb is not driven here; its two refusal texts are pinned from the source.
    const text = readFileSync(fileURLToPath(new URL("../lib/feature-package-registration.mjs", import.meta.url)), "utf8");
    assert.equal(text.split("retire the unregistered round with session-critic-finalizer inspect-course-takeover then supersede-course-takeover").length - 1, 2, "both FPR-LINEAGE-TRANSPORT/COMPILE texts name the verbs");
    // The registration refusal names the verbs, and the verbs admit.
    assert.ok(text.includes("inspect-course-takeover") && text.includes("supersede-course-takeover"), text);
    const inspected = takeoverVerb(fx, "inspect-course-takeover", { schema: TAKEOVER_INSPECT_SCHEMA, featureId: fx.featureId });
    assert.equal(inspected.status, 0, JSON.stringify(inspected.out));
    assert.equal(inspected.out.refusalCode, null, JSON.stringify(inspected.out));
    assert.equal(inspected.out.allPacketsConsumed, true);
    assert.equal(inspected.out.courseHistoryRegistered, false);
    const done = takeoverVerb(fx, "supersede-course-takeover", { schema: TAKEOVER_SUPERSEDE_SCHEMA, featureId: fx.featureId, digestSha256: inspected.out.digestSha256, reason: "round could not be registered; rerun it" });
    assert.equal(done.status, 0, JSON.stringify(done.out));
    assert.equal(done.out.status, "superseded");
    assert.equal(takeoverVerb(fx, "supersede-course-takeover", { schema: TAKEOVER_SUPERSEDE_SCHEMA, featureId: fx.featureId, digestSha256: inspected.out.digestSha256, reason: "round could not be registered; rerun it" }).out.replay, true);
  } finally { cleanup(fx); }
});

// G20-69 (candidate 20e, AC-108): the request the preflight prints is the request admit accepts once only its placeholders are filled; an unfilled
// placeholder is refused by NAME (it used to fail the generic closed-key-set check), so nothing is guessed from the finalizer source.
test("G20-69 an unfilled placeholder is refused by name, and the printed generic-batch admit request admits once only its placeholders are filled", () => {
  const fx = fixture();
  try {
    const printed = preflightCriticDispatchWithAdmitRequest(options(fx).preflightInput, { env: {} });
    assert.equal(printed.status, "packet-ready");
    const request = structuredClone(printed.admitRequest);
    assert.equal(request.schema, SESSION_CRITIC_FINALIZE_REQUEST_V3_SCHEMA);
    assert.equal(request.taskId, fx.taskId, "the one dispatch record the review admission matches (a descendant candidate of the delivered record)");
    const unfilled = runSessionCriticFinalizerCli(["admit", "--root", fx.root, "--request", writeScratchRequest(fx, "g2069-unfilled.json", request)]);
    assert.equal(unfilled.exitCode, 2);
    assert.equal(unfilled.output.code, "SCF-REQUEST-PLACEHOLDER");
    for (const name of ["projectId", "sessionId", "route.*", "verdictPath", "event", "review.genericBatchRef.*"]) assert.ok(unfilled.output.detail.includes(name), `${name}: ${unfilled.output.detail}`);
    assert.equal(unfilled.output.detail.includes("taskId"), false, "only the open placeholders are named");
    // C75 P: the refusal also carries its repair text (what to replace, and by what)
    assert.match(unfilled.output.detail, /replace each whole "<FILL path: hint>" string in the request file with the real value its hint names/u);
    request.projectId = "pipeline";
    request.sessionId = "session-g2069-1";
    request.route = options(fx).route;
    request.verdictPath = "evidence/critic-verdict.json";
    request.event = null;
    request.review.genericBatchRef = batchFor(fx);
    assert.deepEqual(admitRequestPlaceholderPaths(request), []);
    const admitted = runSessionCriticFinalizerCli(["admit", "--root", fx.root, "--request", writeScratchRequest(fx, "g2069-filled.json", request)]);
    assert.equal(admitted.exitCode, 0, JSON.stringify(admitted.output));
    assert.equal(admitted.output.status, "admitted");
    assert.equal(admitted.output.packetId, printed.admitRequest.packetId);
  } finally { cleanup(fx); }
});

test("G20-69 the printed feature-package admit request is a v2 request carrying the course context, and admits once only its placeholders are filled", () => {
  const fx = featureCourseFixture();
  try {
    const printed = preflightCriticDispatchWithAdmitRequest(fx.request.preflightInput, { env: {} });
    assert.equal(printed.status, "packet-ready", JSON.stringify(printed));
    const request = structuredClone(printed.admitRequest);
    assert.equal(request.schema, SESSION_CRITIC_FINALIZE_REQUEST_V2_SCHEMA);
    assert.deepEqual(request.review.courseContext, fx.request.preflightInput.courseContext, "the course context the preflight ran with, so admit reproduces the same preflight");
    assert.equal(request.taskId, "feature-held-task");
    assert.equal(Object.hasOwn(request.review, "genericBatchRef"), false);
    assert.deepEqual(admitRequestPlaceholderPaths(request).sort(), ["event", "projectId", "route.adapter", "route.effortTier", "route.modelTier", "route.provider", "route.routeId", "route.runner", "sessionId", "verdictPath"]);
    request.projectId = "pipeline";
    request.sessionId = "session-g2069-2";
    request.route = options({ taskId: "feature-held-task" }).route;
    request.verdictPath = "evidence/critic-verdict.json";
    request.event = null;
    const admitted = runSessionCriticFinalizerCli(["admit", "--root", fx.root, "--request", writeScratchRequest(fx, "g2069-feature.json", request)]);
    assert.equal(admitted.exitCode, 0, JSON.stringify(admitted.output));
    assert.equal(admitted.output.status, "admitted");
  } finally { cleanup(fx); }
});

// G20-72 (candidate 20e, AC-108): a review range too large for one Critic is split per module. Every module Critic has its own Source return; the merged verdict is
// the merge of exactly those children, so a whole-feature review still ends in one SOURCE-issued verdict. Criterion-bound cases, written before the implementation existed.
import { SPLIT_MAX_CHANGED_FILES } from "../lib/critic-split.mjs";
const MERGE_SCRIPT = fileURLToPath(new URL("./critic-split-merge.mjs", import.meta.url));
const NATIVE_HOOK = fileURLToPath(new URL("../hooks/native-goldfish-host.mjs", import.meta.url));
function g2072Fixture() {
  const fx = fixture();
  // The fixture leaves its diagnostic untracked; the split candidate carries 48 module files, a PRD with the approved architecture design and its own diagnostic.
  // QG-04 (PO decision 2026-11-09, small groups are packed): bound - 1 files per module keep api, core and shared three entries, so this walk stays one Critic per entry.
  // Restated 2026-11-10 (C28-CRITIC-TOIL, QG-04): the bound is derived from the Critic budget now, so the per-module count scales with it (24 at the old bound of 25).
  rmSync(join(fx.root, "evidence", "verify.json"), { force: true });
  rmSync(join(fx.root, "evidence", "targeted.log"), { force: true });
  const design = { schema: "pipeline.architecture-design.v1", repositoryKind: "greenfield", disposition: { decision: "approved-scoped", scope: ["specs/", "src/"], rationale: "fixture" },
    modules: ["core", "api"].map((id) => ({ id, responsibility: `the ${id} module`, nonResponsibilities: [], ownedPaths: [`src/${id}/**`], publicContracts: [`src/${id}/index.mjs`],
      allowedDependencies: [], authorityEffects: [], verificationEntryPoints: [`tests/${id}.test.mjs`], adrReferences: [] })),
    implementationSurface: ["src/core/index.mjs", "src/api/index.mjs"],
    fitnessModel: { schema: "pipeline.fitness-model.v1", profileId: "fixture", revision: 1, allowedBoundaryCrossings: [], antiFragmentationPolicy: { minimumModuleFiles: 1 } } };
  writeFileSync(join(fx.root, "specs", "prd.md"), `# PRD\n\n\`\`\`pipeline-architecture-design\n${JSON.stringify(design, null, 2)}\n\`\`\`\n`);
  for (const dir of ["core", "api"]) {
    mkdirSync(join(fx.root, "src", dir), { recursive: true });
    for (let index = 0; index < SPLIT_MAX_CHANGED_FILES - 1; index += 1) writeFileSync(join(fx.root, "src", dir, `m${index}.mjs`), `export const m${index} = ${index};\n`);
  }
  fx.candidate = commit(fx.root, "split candidate");
  fx.tree = git(fx.root, ["rev-parse", `${fx.candidate}^{tree}`]);
  writeFileSync(join(fx.root, "evidence", "verify.json"), `${JSON.stringify(produceCriticDiagnostic({ root: fx.root, candidate: fx.candidate, specPath: "specs/spec.md", guardrailPaths: [".claude/pipeline.yaml"], command: [process.execPath, "-e", "process.exit(0)"], logPath: "evidence/targeted.log" }))}\n`);
  return fx;
}
const g2072Child = (id, overrides = {}) => verdict({ deliberately_not_flagged: [`reviewed ${id}`], trajectory_evidence: `scope:${id} read the diff of ${id}`, ...overrides });
const g2072Finding = (overrides = {}) => ({ gap: "a gap", risk: "a risk", severity: "major", evidence: "src/core/m0.mjs:1", spec_ref: "AC-1", ...overrides });
// Prints (the real wrapper), fills the placeholders, admits through the real CLI; returns the printed split and the packet.
function g2072Admit(fx, route = options(fx).route) {
  const printed = preflightCriticDispatchWithAdmitRequest(options(fx).preflightInput, { env: {} });
  assert.equal(printed.status, "packet-ready", JSON.stringify(printed));
  assert.ok(printed.split, "the range is above the bound");
  const request = structuredClone(printed.admitRequest);
  Object.assign(request, { projectId: "pipeline", sessionId: "session-g2072-1", route, verdictPath: "evidence/critic-verdict.json", event: null });
  request.review.genericBatchRef = batchFor(fx);
  const requestPath = writeScratchRequest(fx, "g2072-request.json", request);
  const admitted = runSessionCriticFinalizerCli(["admit", "--root", fx.root, "--request", requestPath]);
  assert.equal(admitted.exitCode, 0, JSON.stringify(admitted.output));
  const controlRoot = join(fx.root, ".git", "agent-pipeline", "critic-packets");
  return { printed, split: printed.split, requestPath, controlRoot, packetId: printed.admitRequest.packetId, packetDir: join(controlRoot, printed.admitRequest.packetId) };
}
function g2072Hook(fx, text, extra = {}) {
  // The hook entry exits silently outside a governed project; the onboarding consent marker is the smallest real enrolment (an untracked file, so the reviewed range is unchanged).
  mkdirSync(join(fx.root, ".agent-pipeline"), { recursive: true });
  writeFileSync(join(fx.root, ".agent-pipeline", "onboarding-consent.json"), `${JSON.stringify({ schema: "pipeline.onboarding-consent-marker.v1", status: "consent-given-onboarding-incomplete", consentGivenAt: "2026-11-08T10:00:00.000Z" })}\n`);
  const run = spawnSync(process.execPath, [NATIVE_HOOK, "--runner", "codex"], { input: JSON.stringify(stopInput(text, { cwd: fx.root, ...extra })), encoding: "utf8", env: { ...process.env, CLAUDE_PROJECT_DIR: fx.root } });
  assert.equal(run.status, 0, run.stderr);
  return run;
}
const g2072Records = (admitted) => readdirSync(admitted.packetDir).filter((name) => /^source-return-[a-f0-9]{64}\.json$/u.test(name)).sort();
const g2072Merge = async (admitted, children) => (await import("../lib/critic-split.mjs")).mergeSplitVerdicts(admitted.split, children.map(([entryId, value]) => ({ entryId, verdict: value })));
function g2072MergeCli(fx, admitted, children, out = "evidence/critic-verdict.json") {
  mkdirSync(join(fx.root, "scratch"), { recursive: true });
  writeFileSync(join(fx.root, "scratch", "g2072-split.json"), JSON.stringify(admitted.split));
  const argv = [MERGE_SCRIPT, "--root", fx.root, "--split", "scratch/g2072-split.json"];
  children.forEach(([entryId, value], index) => { writeFileSync(join(fx.root, "scratch", `g2072-child-${index}.json`), JSON.stringify(value)); argv.push("--child", `${entryId}=scratch/g2072-child-${index}.json`); });
  if (out !== null) argv.push("--out", out);
  const run = spawnSync(process.execPath, argv, { encoding: "utf8" });
  return { status: run.status, stdout: run.stdout, stderr: run.stderr, json: JSON.parse(run.status === 0 ? run.stdout : run.stderr) };
}

test("G20-72 the merge script: pass is the AND, findings and briefing violations the union, the trajectory the worst; the merged verdict is a valid verdict", () => {
  const fx = g2072Fixture();
  try {
    const admitted = g2072Admit(fx);
    const kids = [["api", g2072Child("api", { trajectory_verdict: "not verifiable" , pass: false, findings: [g2072Finding({ evidence: "src/api/m1.mjs:2", spec_ref: "AC-2", severity: "minor" })] })],
      ["core", g2072Child("core", { trajectory_verdict: "inconsistent", pass: false, briefing_violations: ["the diff range was widened"], findings: [g2072Finding()] })],
      ["shared", g2072Child("shared")]];
    const run = g2072MergeCli(fx, admitted, kids);
    assert.equal(run.status, 0, run.stderr);
    const merged = run.json.verdict;
    assert.equal(merged.pass, false);
    assert.equal(merged.trajectory_verdict, "inconsistent", "the worst of inconsistent > not verifiable > consistent");
    assert.deepEqual(merged.findings.map((finding) => finding.severity), ["major", "minor"], "the union, ordered by severity");
    assert.deepEqual(merged.briefing_violations, ["the diff range was widened"]);
    assert.deepEqual(merged.deliberately_not_flagged, ["reviewed api", "reviewed core", "reviewed shared"]);
    assert.ok(["api", "core", "shared"].every((id) => merged.trajectory_evidence.includes(`scope:${id}`)));
    assert.equal(run.json.verdictSha256, verdictDigest(merged));
    assert.deepEqual(JSON.parse(readFileSync(join(fx.root, "evidence", "critic-verdict.json"), "utf8")), merged, "--out writes the merged verdict the finalizer takes");
    const allPass = g2072MergeCli(fx, admitted, ["api", "core", "shared"].map((id) => [id, g2072Child(id)]), null);
    assert.equal(allPass.json.verdict.pass, true);
    assert.equal(allPass.json.verdict.trajectory_verdict, "consistent");
  } finally { cleanup(fx); }
});

test("G20-72 the merge script refuses a missing child, an unknown or duplicated entry, an unattributed child, a child outside its scope and a duplicate finding id, each with a typed code and a repair", () => {
  const fx = g2072Fixture();
  try {
    const admitted = g2072Admit(fx);
    const all = ["api", "core", "shared"].map((id) => [id, g2072Child(id)]);
    const refused = (children, code) => { const run = g2072MergeCli(fx, admitted, children, null); assert.equal(run.status, 1, run.stdout); assert.equal(run.json.status, "rejected"); assert.equal(run.json.code, code, JSON.stringify(run.json)); assert.match(run.json.message, /repair:/u); };
    refused(all.slice(0, 2), "CSM-CHILD-MISSING");
    refused([...all, ["ghost", g2072Child("ghost")]], "CSM-CHILD-UNKNOWN");
    refused([...all, ["core", g2072Child("core", { deliberately_not_flagged: ["a second run"] })]], "CSM-CHILD-DUPLICATE");
    refused([all[0], ["core", verdict()], all[2]], "CSM-CHILD-UNATTRIBUTED");
    refused([all[0], ["core", g2072Child("api")], all[2]], "CSM-CHILD-UNATTRIBUTED");
    refused([all[0], ["core", g2072Child("core", { pass: false, findings: [g2072Finding({ evidence: "src/api/m3.mjs:9" })] })], all[2]], "CSM-CHILD-OUT-OF-SCOPE");
    const same = g2072Finding({ evidence: "the quoted line", spec_ref: "AC-1" });
    refused([["api", g2072Child("api", { pass: false, findings: [same] })], ["core", g2072Child("core", { pass: false, findings: [same] })], all[2]], "CSM-FINDING-DUPLICATE");
  } finally { cleanup(fx); }
});

test("C33-FR3 the merge refusal of a missing child names the route that runs today: a fresh Critic with the unchanged briefing, and no acknowledgement for a partial round", async () => {
  const { runCriticSplitMergeCli } = await import("./critic-split-merge.mjs");
  const fx = g2072Fixture();
  try {
    const admitted = g2072Admit(fx);
    for (const id of ["api", "shared"]) assert.match(g2072Hook(fx, criticReturn(g2072Child(id))).stderr, /Source return issued/u);
    // C73 S4c (S4b follow-up): a child whose Critic has not returned yet is pending (exit 3, stdout, no verdict, so no PASS); the missing-child repair text below belongs to a Critic that returned without a usable record.
    const waiting = runCriticSplitMergeCli(["--root", fx.root, "--packet", admitted.packetId]);
    assert.equal(waiting.exitCode, 3, waiting.stdout);
    assert.equal(waiting.stderr, "");
    const waited = JSON.parse(waiting.stdout);
    assert.deepEqual([waited.status, waited.code, waited.pendingEntries], ["pending", "CSM-CHILD-PENDING", ["core"]]);
    assert.equal(Object.hasOwn(waited, "verdict"), false, "a pending merge carries no verdict");
    g2072Hook(fx, criticReturn({ ...g2072Child("core"), severity: "extra" }), { agent_id: "agent-core" });
    const packet = JSON.parse(runCriticSplitMergeCli(["--root", fx.root, "--packet", admitted.packetId]).stderr);
    assert.equal(packet.code, "CSM-CHILD-MISSING");
    assert.match(packet.message, /no child verdict for entry core/u, packet.message);
    assert.match(packet.message, /cannot be sent a correction[\s\S]*DISPATCH-BUDGET-CRITIC-RESUME-NOT-GENERATED[\s\S]*start a fresh Critic for each missing entry with its unchanged briefing/u, packet.message);
    assert.match(packet.message, /approve-critic-acknowledgement does not close a partial round[\s\S]*no Source return at all/u, packet.message);
    assert.doesNotMatch(packet.message, /Send that Critic this reason|corrected final message/u, packet.message);
    // The hand-fed route has no packet and may hold no Source return at all: its message keeps the library text and claims nothing about the acknowledgement.
    const handFed = g2072MergeCli(fx, admitted, [["api", g2072Child("api")], ["core", g2072Child("core")]], null);
    assert.equal(handFed.json.code, "CSM-CHILD-MISSING");
    assert.doesNotMatch(handFed.json.message, /approve-critic-acknowledgement|Send that Critic/u, handFed.json.message);
  } finally { cleanup(fx); }
});

test("C33-FR3 the merge refusal of an out-of-scope finding says that a repeat inside the packet is a duplicate and that release plus a new round is the exit", () => {
  const fx = g2072Fixture();
  try {
    const admitted = g2072Admit(fx);
    const children = [["api", g2072Child("api")], ["core", g2072Child("core", { pass: false, findings: [g2072Finding({ evidence: "src/api/m3.mjs:9" })] })], ["shared", g2072Child("shared")]];
    const run = g2072MergeCli(fx, admitted, children, null);
    assert.equal(run.json.code, "CSM-CHILD-OUT-OF-SCOPE", JSON.stringify(run.json));
    assert.match(run.json.message, /repeat inside this packet is a duplicate[\s\S]*session-critic-finalizer\.mjs release[\s\S]*new packet id/u, run.json.message);
    assert.doesNotMatch(run.json.message, /give the finding to the Critic of the entry that owns the path/u, run.json.message);
  } finally { cleanup(fx); }
});

test("C21B a scope marker followed by punctuation still names its entry, and a longer id does not", async () => {
  const { attributeVerdict } = await import("../lib/critic-split.mjs");
  const split = { entries: [{ id: "core" }, { id: "core-ui" }] };
  assert.equal(attributeVerdict(split, { trajectory_evidence: "scope:core. Recomputed the diff" }), "core");
  assert.equal(attributeVerdict(split, { trajectory_evidence: "scope:core: recomputed" }), "core");
  assert.equal(attributeVerdict(split, { trajectory_evidence: "scope:core-ui recomputed" }), "core-ui");
  assert.equal(attributeVerdict(split, { trajectory_evidence: "scope:corex recomputed" }), null);
});

test("C21B a child verdict that passes against its own fields issues no Source return, so the corrected return is the only record and the merge says what to do", () => {
  const fx = g2072Fixture();
  try {
    const admitted = g2072Admit(fx);
    const contradictory = g2072Child("core", { trajectory_verdict: "not verifiable", pass: true });
    const first = g2072Hook(fx, criticReturn(contradictory));
    assert.match(first.stderr, /Source return not issued.*pass true.*trajectory_verdict/u, first.stderr);
    const children = ["api", "core", "shared"].map((id) => [id, id === "core" ? contradictory : g2072Child(id)]);
    const refused = g2072MergeCli(fx, admitted, children, null);
    assert.equal(refused.json.code, "CSM-CHILD-INVALID", JSON.stringify(refused.json));
    assert.match(refused.json.message, /entry core.*trajectory_verdict.*repair: resume that Critic/u);
    assert.match(g2072Hook(fx, criticReturn(g2072Child("core", { trajectory_verdict: "not verifiable", pass: false }))).stderr, /Source return issued/u);
    for (const id of ["api", "shared"]) assert.match(g2072Hook(fx, criticReturn(g2072Child(id))).stderr, /Source return issued/u);
    const records = readdirSync(admitted.packetDir).filter((name) => /^source-return-[a-f0-9]{64}\.json$/u.test(name));
    assert.equal(records.length, 3, "one record per entry; the contradictory return left none");
  } finally { cleanup(fx); }
});

test("C23: a Critic return that leaves no record states why in the merge refusal, and a corrected return of the same child clears the reason", async () => {
  const { runCriticSplitMergeCli } = await import("./critic-split-merge.mjs");
  const fx = g2072Fixture();
  try {
    const admitted = g2072Admit(fx);
    const merge = () => JSON.parse(runCriticSplitMergeCli(["--root", fx.root, "--packet", admitted.packetId]).stderr);
    const problems = () => readdirSync(admitted.packetDir).filter((name) => name.startsWith("return-problem-"));
    for (const id of ["api", "shared"]) assert.match(g2072Hook(fx, criticReturn(g2072Child(id))).stderr, /Source return issued/u);
    const child = { agent_id: "agent-core" };
    g2072Hook(fx, criticReturn({ ...g2072Child("core"), severity: "extra" }), child);
    assert.equal(problems().length, 1);
    const schema = merge();
    assert.equal(schema.code, "CSM-CHILD-MISSING");
    // C33-FR3 (restated in place, AC-108): the budget guard refuses every resume message that is not the generated grant text, so the reason can no longer end in "send that Critic this reason".
    assert.match(schema.message, /no child verdict for entry core[\s\S]*does not match the verdict schema \(.*severity[\s\S]*start a fresh Critic for each missing entry with its unchanged briefing/u, schema.message);
    assert.doesNotMatch(schema.message, /Send that Critic this reason|corrected final message/u, schema.message);
    g2072Hook(fx, "The review is finished, no block here.", child);
    assert.match(merge().message, /does not end in a fenced JSON verdict/u);
    g2072Hook(fx, criticReturn(verdict()), child);
    assert.match(merge().message, /names no split entry: trajectory_evidence must begin with one of scope:/u);
    assert.match(g2072Hook(fx, criticReturn(g2072Child("core")), child).stderr, /Source return issued/u);
    assert.deepEqual(problems(), [], "the corrected return clears the reason");
  } finally { cleanup(fx); }
});

test("C23: an Antigravity Critic message that leaves no record states why in the merge refusal too, and a corrected message clears the reason", async () => {
  const { runCriticSplitMergeCli } = await import("./critic-split-merge.mjs");
  const fx = g2072Fixture();
  const brain = agyBrain();
  try {
    const admitted = g2072Admit(fx, AGY_ROUTE);
    const problems = () => readdirSync(admitted.packetDir).filter((name) => name.startsWith("return-problem-"));
    const send = (stepIdx, message) => agyIssue({ ...agySendMessage(fx, brain, { message }), stepIdx });
    await send(9, "The review is finished, no block here.");
    assert.equal(problems().length, 1);
    assert.match(JSON.parse(runCriticSplitMergeCli(["--root", fx.root, "--packet", admitted.packetId]).stderr).message, /does not end in a fenced JSON verdict/u);
    const corrected = await send(11, criticReturn(g2072Child("core")));
    assert.equal(corrected.status, "issued", JSON.stringify(corrected));
    assert.deepEqual(problems(), [], "the corrected message clears the reason");
  } finally { rmSync(brain, { recursive: true, force: true }); cleanup(fx); }
});

test("G20-72 admit binds the split; the Critic stop hook issues one Source return per returning child; the whole chain ends in one source-issued verdict whose receipt carries the split digest", async () => {
  const { criticSplitDigest } = await import("../lib/critic-split.mjs");
  const fx = g2072Fixture();
  try {
    const admitted = g2072Admit(fx);
    const { admission } = inspectClaimedSessionAdmission({ controlRoot: admitted.controlRoot, packetId: admitted.packetId });
    assert.equal(admission.splitSha256, criticSplitDigest(admitted.split), "admit binds the digest of the split object");
    assert.deepEqual(JSON.parse(readFileSync(join(admitted.packetDir, "split.json"), "utf8")), admitted.split);
    const kids = ["api", "core", "shared"].map((id) => [id, g2072Child(id)]);
    for (const [id, value] of kids) {
      const run = g2072Hook(fx, criticReturn(value));
      assert.match(run.stderr, new RegExp(`Source return issued for packet ${admitted.packetId}.*${id}`, "u"), run.stderr);
    }
    assert.equal(existsSync(join(admitted.packetDir, SOURCE_RETURN_FILE)), false, "a split packet has no single source-return.json");
    const names = g2072Records(admitted);
    assert.deepEqual(names, kids.map(([, value]) => `source-return-${verdictDigest(value)}.json`).sort(), "one record per returning child, named by the verdict digest");
    const record = JSON.parse(readFileSync(join(admitted.packetDir, names[0]), "utf8"));
    assert.equal(record.packetId, admitted.packetId);
    assert.equal(record.packetDigest, admission.packetDigest);
    assert.equal(record.sessionId, admission.sessionId);
    assert.deepEqual(record.claimant, { runner: "codex", adapter: "session-functional-equivalent" });
    assert.equal(record.splitSha256, admission.splitSha256);
    assert.equal(g2072Hook(fx, criticReturn(kids[0][1])).stderr.includes("already"), true, "the same child verdict again never overwrites");
    assert.equal(g2072Records(admitted).length, 3);
    const merged = g2072MergeCli(fx, admitted, kids);
    assert.equal(merged.status, 0, merged.stderr);
    const result = runSessionCriticFinalizerCli(["finalize", "--root", fx.root, "--request", admitted.requestPath]);
    assert.equal(result.exitCode, 0, JSON.stringify(result.output));
    assert.equal(result.output.status, "completed");
    assert.equal(result.output.independence, "source-issued-origin");
    assert.equal(result.output.receipt.independence, "source-issued-origin");
    assert.equal(result.output.receipt.splitSha256, admission.splitSha256);
    const { receipt } = readConsumedCandidateReceipt({ controlRoot: admitted.controlRoot, packetId: admitted.packetId });
    assert.equal(validateSessionCriticReceipt(receipt), receipt, "the receipt with the optional split digest verifies");
    const { splitSha256: _split, ...legacy } = receipt;
    assert.equal(validateSessionCriticReceipt(legacy), legacy, "a receipt without it verifies exactly as before");
    assert.throws(() => validateSessionCriticReceipt({ ...receipt, splitSha256: "not-a-digest" }), codeIs("SCF-RECEIPT"));
  } finally { cleanup(fx); }
});

test("C21B the merge reads the children from their Source returns, so no verdict is copied by hand, and finalize takes the result as source-issued", () => {
  const fx = g2072Fixture();
  try {
    const admitted = g2072Admit(fx);
    const none = spawnSync(process.execPath, [MERGE_SCRIPT, "--root", fx.root, "--packet", admitted.packetId], { encoding: "utf8" });
    assert.equal(none.status, 1, none.stdout);
    assert.equal(JSON.parse(none.stderr).code, "CSM-PACKET-NO-RECORDS", none.stderr);
    assert.match(JSON.parse(none.stderr).message, /repair:.*--split/u);
    const kids = ["api", "core", "shared"].map((id) => [id, g2072Child(id)]);
    assert.match(g2072Hook(fx, criticReturn(kids[0][1])).stderr, new RegExp(`critic-split-merge\\.mjs --packet ${admitted.packetId}`, "u"));
    const early = spawnSync(process.execPath, [MERGE_SCRIPT, "--root", fx.root, "--packet", admitted.packetId], { encoding: "utf8" });
    // C73 S4c (S4b follow-up): the two children that have not returned are pending (exit 3, stdout), never a verdict and never a rejection.
    assert.equal(early.status, 3, early.stdout);
    assert.equal(early.stderr, "");
    const waiting = JSON.parse(early.stdout);
    assert.deepEqual([waiting.status, waiting.code, [...waiting.pendingEntries].sort()], ["pending", "CSM-CHILD-PENDING", ["core", "shared"]]);
    assert.equal(Object.hasOwn(waiting, "verdict"), false, "a pending merge carries no verdict");
    for (const [, value] of kids.slice(1)) g2072Hook(fx, criticReturn(value));
    const mixed = spawnSync(process.execPath, [MERGE_SCRIPT, "--root", fx.root, "--packet", admitted.packetId, "--split", "scratch/x.json"], { encoding: "utf8" });
    assert.equal(JSON.parse(mixed.stderr).code, "CSM-USAGE", mixed.stderr);
    const run = spawnSync(process.execPath, [MERGE_SCRIPT, "--root", fx.root, "--packet", admitted.packetId, "--out", "evidence/critic-verdict.json"], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(JSON.parse(run.stdout).verdictPath, "evidence/critic-verdict.json");
    const result = runSessionCriticFinalizerCli(["finalize", "--root", fx.root, "--request", admitted.requestPath]);
    assert.equal(result.exitCode, 0, JSON.stringify(result.output));
    assert.equal(result.output.independence, "source-issued-origin");
  } finally { cleanup(fx); }
});

test("G20-72 a child verdict that names no split entry issues nothing; a packet without a split keeps the single source-return.json", async () => {
  const fx = g2072Fixture();
  try {
    const admitted = g2072Admit(fx);
    const run = g2072Hook(fx, criticReturn(verdict()));
    assert.match(run.stderr, /not issued[\s\S]*scope:/u, "the hook names the scope marker the child must start trajectory_evidence with");
    assert.equal(g2072Records(admitted).length, 0);
    assert.equal(existsSync(join(admitted.packetDir, SOURCE_RETURN_FILE)), false);
  } finally { cleanup(fx); }
  const plain = fixture();
  try {
    const plainAdmitted = admitViaCli(plain);
    g2072Hook(plain, criticReturn(verdict()));
    assert.equal(existsSync(join(plainAdmitted.controlRoot, plainAdmitted.packetId, SOURCE_RETURN_FILE)), true, "byte for byte the single record of today");
    assert.deepEqual(readdirSync(join(plainAdmitted.controlRoot, plainAdmitted.packetId)).filter((name) => name.startsWith("source-return")), [SOURCE_RETURN_FILE]);
    assert.equal(Object.hasOwn(inspectClaimedSessionAdmission({ controlRoot: plainAdmitted.controlRoot, packetId: plainAdmitted.packetId }).admission, "splitSha256"), false);
  } finally { cleanup(plain); }
});

// The origin gate refuses every shape of a split round that is not exactly the merge of one returned verdict per entry. Verdict shopping (BINDING CORRECTION 1): a second
// record for an entry refuses, so a caller can never run a child twice and keep the better verdict. Stray or unattributable records (BINDING CORRECTION 2) refuse too.
test("G20-72 finalize refuses a split round with a missing child, two records for one entry, a stray or unattributable record, and a merged verdict that differs by one finding", async () => {
  const kids = ["api", "core", "shared"].map((id) => [id, g2072Child(id)]);
  const finalize = async (mutate) => {
    const fx = g2072Fixture();
    try {
      const admitted = g2072Admit(fx);
      const { issueCriticSourceReturn } = await import("../lib/critic-source-return.mjs");
      const issue = (value) => assert.equal(issueCriticSourceReturn({ commonDir: join(fx.root, ".git"), runner: "codex", input: stopInput(criticReturn(value)) }).status, "issued");
      const final = await mutate({ fx, admitted, issue });
      writeFileSync(join(fx.root, "evidence", "critic-verdict.json"), `${JSON.stringify(final)}\n`);
      return runSessionCriticFinalizerCli(["finalize", "--root", fx.root, "--request", admitted.requestPath]);
    } finally { cleanup(fx); }
  };
  const merge = async (admitted, children) => { const merged = await g2072Merge(admitted, children); assert.equal(merged.ok, true, JSON.stringify(merged)); return merged.verdict; };
  const missing = await finalize(async ({ admitted, issue }) => { issue(kids[0][1]); issue(kids[1][1]); return merge(admitted, kids); });
  assert.equal(missing.exitCode, 2); assert.equal(missing.output.code, "SCF-SPLIT-CHILD-MISSING");
  const shopped = await finalize(async ({ admitted, issue }) => {
    const better = g2072Child("core", { deliberately_not_flagged: ["reviewed core", "a better second run"] });
    issue(kids[0][1]); issue(kids[1][1]); issue(better); issue(kids[2][1]);
    return merge(admitted, [kids[0], ["core", better], kids[2]]);
  });
  assert.equal(shopped.exitCode, 2); assert.equal(shopped.output.code, "SCF-SPLIT-DUPLICATE-ENTRY");
  assert.match(shopped.output.detail, /repair:[\s\S]*release/u, "the repair names the existing next-round route");
  const stray = await finalize(async ({ admitted, issue }) => {
    for (const [, value] of kids) issue(value);
    const [name] = g2072Records(admitted); const original = JSON.parse(readFileSync(join(admitted.packetDir, name), "utf8"));
    const ghost = g2072Child("ghost"); const record = { ...original, entryId: "ghost", verdict: ghost, verdictSha256: verdictDigest(ghost) };
    writeFileSync(join(admitted.packetDir, `source-return-${record.verdictSha256}.json`), JSON.stringify(record), { mode: 0o600 });
    return merge(admitted, kids);
  });
  assert.equal(stray.exitCode, 2); assert.equal(stray.output.code, "SCF-SPLIT-RECORD-STRAY");
  const unattributable = await finalize(async ({ admitted, issue }) => {
    for (const [, value] of kids) issue(value);
    const [name] = g2072Records(admitted); const { entryId: _entry, ...original } = JSON.parse(readFileSync(join(admitted.packetDir, name), "utf8"));
    writeFileSync(join(admitted.packetDir, name), JSON.stringify(original));
    return merge(admitted, kids);
  });
  assert.equal(unattributable.exitCode, 2); assert.equal(unattributable.output.code, "SCF-SPLIT-RECORD-STRAY");
  const differs = await finalize(async ({ admitted, issue }) => {
    for (const [, value] of kids) issue(value);
    const merged = await merge(admitted, kids);
    return { ...merged, findings: [g2072Finding({ severity: "minor", evidence: "added by the caller" })] };
  });
  assert.equal(differs.exitCode, 2); assert.equal(differs.output.code, "SCF-SPLIT-MERGE-MISMATCH");
  const none = await finalize(async ({ admitted }) => merge(admitted, kids));
  assert.equal(none.exitCode, 0, "no record at all keeps today's honest label");
  assert.equal(none.output.independence, "caller-authored-fallback");
});

// C30J-J20 (AC-112, consumer report: one Critic group of a split round was dispatched three times because the finalisation stopped with SCF-SPLIT-CHILD-MISSING and named no way
// to rerun only the missing child). The refusal now names exactly the missing entry ids and the one step that dispatches only those children; the packet of a split stays open
// for every child, so the rerun of just that child finalizes the same round. The CLI keeps only the first 200 characters of the first line and turns anything starting with a
// slash into <path>, so the whole step must survive that cut. Written before the implementation existed.
test("C30J-J20 a split round that lacks one child names that child and the step that dispatches only it; running only that child then finalizes the same packet", async () => {
  const kids = ["api", "core", "shared"].map((id) => [id, g2072Child(id)]);
  const fx = g2072Fixture();
  try {
    const admitted = g2072Admit(fx);
    g2072Hook(fx, criticReturn(kids[0][1]));
    g2072Hook(fx, criticReturn(kids[1][1]));
    assert.equal(g2072Records(admitted).length, 2);
    const merged = await g2072Merge(admitted, kids);
    assert.equal(merged.ok, true, JSON.stringify(merged));
    writeFileSync(join(fx.root, "evidence", "critic-verdict.json"), `${JSON.stringify(merged.verdict)}\n`);
    const finalizeArgv = ["finalize", "--root", fx.root, "--request", admitted.requestPath];
    const refused = runSessionCriticFinalizerCli(finalizeArgv);
    assert.equal(refused.exitCode, 2);
    assert.equal(refused.output.code, "SCF-SPLIT-CHILD-MISSING");
    const detail = refused.output.detail;
    assert.match(detail, /split entry shared\b/u, "the one missing entry is named");
    assert.doesNotMatch(detail, /\bapi\b|\bcore\b/u, "the entries that returned are not named");
    assert.match(detail, /dispatch ONLY those Critics/u, "the step dispatches only the missing child");
    assert.match(detail, /critic-dispatch-preflight\.mjs/u, "the verb that prints the entry's dispatch input is named");
    assert.match(detail, /critic-split-merge\.mjs --packet <id>, finalize$/u, "the step ends in the merge of the returned children and the same finalize");
    assert.doesNotMatch(detail, /<path>/u, "no part of the step is mangled by the path filter of the CLI error line");
    // The second action after the error: the named verb still prints the entry to dispatch, only the missing child runs inside the same packet, the named merge and the
    // same finalize then complete, source-issued.
    assert.equal(g2072Records(admitted).length, 2, "the refused finalize wrote no record");
    const again = preflightCriticDispatchWithAdmitRequest(options(fx).preflightInput, { env: {} });
    assert.equal(again.split?.entries.find((entry) => entry.id === "shared")?.scopeMarker, "scope:shared", "the preflight still prints the missing entry's dispatch input");
    g2072Hook(fx, criticReturn(kids[2][1]));
    assert.equal(g2072Records(admitted).length, 3);
    rmSync(join(fx.root, "evidence", "critic-verdict.json"), { force: true }); // --out names a new file: the verdict that was merged by hand above is replaced by the packet merge
    const mergedAgain = spawnSync(process.execPath, [MERGE_SCRIPT, "--root", fx.root, "--packet", admitted.packetId, "--out", "evidence/critic-verdict.json"], { encoding: "utf8" });
    assert.equal(mergedAgain.status, 0, mergedAgain.stderr);
    const rerun = runSessionCriticFinalizerCli(finalizeArgv);
    assert.equal(rerun.exitCode, 0, JSON.stringify(rerun.output));
    assert.equal(rerun.output.independence, "source-issued-origin");
  } finally { cleanup(fx); }
});

test("C33A scope entries: the exception is cleared first, the merge takes it for the named entry only, and finalize yields a po-exception receipt; without it the missing entry still refuses", async () => {
  const kids = ["api", "core"].map((id) => [id, g2072Child(id)]);
  const fx = g2072Fixture();
  try {
    const admitted = g2072Admit(fx);
    for (const [, value] of kids) g2072Hook(fx, criticReturn(value));
    assert.equal(g2072Records(admitted).length, 2);
    const spec = { schema: "pipeline.critic-po-exception-spec.v1", featureId: "alfred-epic", finalize: JSON.parse(readFileSync(join(fx.root, admitted.requestPath), "utf8")),
      scope: { kind: "entries", entries: ["shared"] }, reason: "The shared entry cost two full runs and the PO accepts the risk for it.",
      openFindings: [{ severity: "major", title: "The shared entry has a readable verdict with a major", source: "entry shared return 2" }], expiresAt: "2099-01-01T00:00:00.000Z" };
    const specPath = writeScratchRequest(fx, "g2072-po-spec.json", spec);
    const chat = { readApprovalModeFn: () => ({ mode: "chat" }) };
    const written = runSessionCriticFinalizerCli(["po-exception-request", "--root", fx.root, "--request", specPath], chat);
    assert.equal(written.exitCode, 0, JSON.stringify(written.output));
    assert.equal(written.output.mode, "chat");
    const mergeArgs = [MERGE_SCRIPT, "--root", fx.root, "--packet", admitted.packetId];
    // Nothing is cleared yet: the plain merge and the exception merge both refuse, the missing entry still needs a return or a verified exception.
    // C73 S4c (S4b follow-up): the missing entry has not returned, so the plain merge answers pending (exit 3, stdout, no verdict): there is no PASS and the entry stays open.
    const plain = spawnSync(process.execPath, mergeArgs, { encoding: "utf8" });
    assert.equal(plain.status, 3, plain.stdout);
    const plainBody = JSON.parse(plain.stdout);
    assert.deepEqual([plainBody.status, plainBody.code, plainBody.pendingEntries], ["pending", "CSM-CHILD-PENDING", ["shared"]]);
    assert.equal(Object.hasOwn(plainBody, "verdict"), false);
    assert.match(spawnSync(process.execPath, [...mergeArgs, "--po-exception", written.output.requestPath], { encoding: "utf8" }).stderr, /CPE-APPROVAL-MISSING/u);
    // The first finalize clears and records the approval, then names the merge as the next step (there is no verdict file yet).
    const first = runSessionCriticFinalizerCli(["po-exception-finalize", "--root", fx.root, "--request", specPath], chat);
    assert.equal(first.exitCode, 2);
    assert.equal(first.output.code, "SCF-PO-EXCEPTION-MERGE-FIRST");
    const merged = spawnSync(process.execPath, [...mergeArgs, "--po-exception", written.output.requestPath, "--out", "evidence/critic-verdict.json"], { encoding: "utf8" });
    assert.equal(merged.status, 0, merged.stderr);
    assert.equal(JSON.parse(merged.stdout).verdict.pass, true);
    const done = runSessionCriticFinalizerCli(["po-exception-finalize", "--root", fx.root, "--request", specPath], chat);
    assert.equal(done.exitCode, 0, JSON.stringify(done.output));
    const receipt = done.output.finalization.receipt;
    assert.equal(receipt.independence, "po-exception");
    assert.deepEqual(receipt.poException.scope.entries, ["shared"]);
    assert.equal(receipt.findingCount, 1);
    assert.equal(receipt.reviewPass, true, "the returned entries passed; the exception covers only the named entry");
    assert.equal(done.output.finalization.display.poException.report[0], "Critic skipped by PO exception (chat-attributed-unattested): 1 open findings");
  } finally { cleanup(fx); }
});

test("C30J-J20 with two children missing the refusal names both and no returned one; a long list keeps the whole step inside the cut line", async () => {
  const kids = ["api", "core", "shared"].map((id) => [id, g2072Child(id)]);
  const fx = g2072Fixture();
  try {
    const admitted = g2072Admit(fx);
    g2072Hook(fx, criticReturn(kids[0][1]));
    const merged = await g2072Merge(admitted, kids);
    writeFileSync(join(fx.root, "evidence", "critic-verdict.json"), `${JSON.stringify(merged.verdict)}\n`);
    const refused = runSessionCriticFinalizerCli(["finalize", "--root", fx.root, "--request", admitted.requestPath]);
    assert.equal(refused.output.code, "SCF-SPLIT-CHILD-MISSING");
    assert.match(refused.output.detail, /split entry core, shared;/u);
    assert.doesNotMatch(refused.output.detail, /\bapi\b/u);
  } finally { cleanup(fx); }
  const { splitChildMissingMessage } = await import("./session-critic-finalizer.mjs");
  const many = Array.from({ length: 40 }, (_unused, index) => `module-${String(index).padStart(2, "0")}`);
  const [firstLine, ...rest] = splitChildMissingMessage(many).split("\n");
  assert.ok(firstLine.length <= 200, `the step line is ${firstLine.length} characters`);
  assert.match(firstLine, /^no Source return for split entry module-00(?:, module-\d\d)* and \d+ more; repair: dispatch ONLY those Critics/u, "the list says how many more are missing instead of being cut");
  assert.match(firstLine, /critic-split-merge\.mjs --packet <id>, finalize$/u);
  assert.match(splitChildMissingMessage(["group-1"]).split("\n")[0], /^no Source return for split entry group-1; repair: dispatch ONLY those Critics/u, "one id is listed whole");
  const clipped = splitChildMissingMessage(["x".repeat(120), "y"]).split("\n")[0];
  assert.ok(clipped.length <= 200, `the step line is ${clipped.length} characters`);
  assert.match(clipped, /\.\.\.; repair: dispatch ONLY those Critics .*critic-split-merge\.mjs --packet <id>, finalize$/u, "an id longer than the room is clipped, never the step");
  assert.match(rest.join("\n"), /release this packet/u, "the next-round alternative stays in the full message");
});

// CGR-09 (candidate 22): a child that is resumed (the same agent id) and returns again is a resumption, not a second run: its later return stands for its entry. A second
// DIFFERENT child (or a child whose identity is not recorded) for one entry stays refused: that is verdict shopping, as before.
test("CGR-09 a resumed child's second return replaces its first for the entry, and a different child for the same entry still refuses", () => {
  const kids = ["api", "core", "shared"].map((id) => [id, g2072Child(id)]);
  const resumedCore = g2072Child("core", { deliberately_not_flagged: ["reviewed core again", "resumed: marker corrected"] });
  const run = (fx, admitted, ...argv) => spawnSync(process.execPath, [MERGE_SCRIPT, "--root", fx.root, "--packet", admitted.packetId, ...argv], { encoding: "utf8" });
  const fx = g2072Fixture();
  try {
    const admitted = g2072Admit(fx);
    g2072Hook(fx, criticReturn(kids[0][1]), { agent_id: "agent-api" });
    g2072Hook(fx, criticReturn(kids[1][1]), { agent_id: "agent-core" });
    const resumed = g2072Hook(fx, criticReturn(resumedCore), { agent_id: "agent-core" });
    assert.match(resumed.stderr, /Source return issued for packet[\s\S]*split entry core/u);
    g2072Hook(fx, criticReturn(kids[2][1]), { agent_id: "agent-shared" });
    assert.equal(g2072Records(admitted).length, 4, "both returns of the resumed child are kept as records");
    const merged = run(fx, admitted, "--out", "evidence/critic-verdict.json");
    assert.equal(merged.status, 0, merged.stderr);
    const verdictOut = JSON.parse(readFileSync(join(fx.root, "evidence", "critic-verdict.json"), "utf8"));
    assert.ok(verdictOut.deliberately_not_flagged.includes("resumed: marker corrected"), "the later return of the resumed child is the one merged");
    assert.equal(verdictOut.deliberately_not_flagged.includes("reviewed core"), false, "the earlier return of a resumed child no longer counts");
    const result = runSessionCriticFinalizerCli(["finalize", "--root", fx.root, "--request", admitted.requestPath]);
    assert.equal(result.exitCode, 0, JSON.stringify(result.output));
    assert.equal(result.output.independence, "source-issued-origin");
  } finally { cleanup(fx); }
  const other = g2072Fixture();
  try {
    const admitted = g2072Admit(other);
    g2072Hook(other, criticReturn(kids[0][1]), { agent_id: "agent-api" });
    g2072Hook(other, criticReturn(kids[1][1]), { agent_id: "agent-core" });
    g2072Hook(other, criticReturn(resumedCore), { agent_id: "agent-core-second-run" });
    g2072Hook(other, criticReturn(kids[2][1]), { agent_id: "agent-shared" });
    const merged = run(other, admitted);
    assert.equal(JSON.parse(merged.stderr).code, "CSM-CHILD-DUPLICATE", merged.stderr);
  } finally { cleanup(other); }
});

// C33-T29 (AC-108, po-topics T29): a split round whose merge failed keeps its good records. A child return that is UNUSABLE by the closed definition (here: a finding that cites only
// the paths of another entry, the one kind the producer records) is replaced by the return of a FRESH Critic (another child identity, issued later) for the same entry, in the merge
// script and in the finalizer alike; a usable return is never replaced (verdict shopping stays refused). Cases written before the change.
const t29Unusable = (id, tag = "x") => g2072Child(id, { pass: false, deliberately_not_flagged: [`unusable ${tag}`], findings: [g2072Finding({ evidence: id === "api" ? "src/core/m0.mjs:1" : "src/api/m0.mjs:1" })] });
const t29Issue = (fx, steps) => { for (const [agent, value] of steps) g2072Hook(fx, criticReturn(value), { agent_id: agent }); };
const t29Merge = (fx, admitted, ...argv) => spawnSync(process.execPath, [MERGE_SCRIPT, "--root", fx.root, "--packet", admitted.packetId, ...argv], { encoding: "utf8" });
const t29Finalize = (fx, admitted) => runSessionCriticFinalizerCli(["finalize", "--root", fx.root, "--request", admitted.requestPath]);
const T29_FRESH = "start a fresh Critic for exactly entry api with its unchanged briefing";

test("C33-T29 an unusable child return plus a fresh Critic's return of the same entry merges with the fresh one, in the merge script and in the finalizer", () => {
  const fx = g2072Fixture();
  try {
    const admitted = g2072Admit(fx);
    t29Issue(fx, [["agent-api-1", t29Unusable("api")], ["agent-core", g2072Child("core")], ["agent-shared", g2072Child("shared")]]);
    const refused = t29Merge(fx, admitted);
    assert.equal(JSON.parse(refused.stderr).code, "CSM-CHILD-OUT-OF-SCOPE", refused.stderr);
    assert.ok(JSON.parse(refused.stderr).message.includes(T29_FRESH), refused.stderr);
    t29Issue(fx, [["agent-api-2", g2072Child("api", { deliberately_not_flagged: ["reviewed api fresh"] })]]);
    assert.equal(g2072Records(admitted).length, 4, "the unusable return stays recorded; nothing is deleted");
    const merged = t29Merge(fx, admitted, "--out", "evidence/critic-verdict.json");
    assert.equal(merged.status, 0, merged.stderr);
    const text = readFileSync(join(fx.root, "evidence", "critic-verdict.json"), "utf8");
    assert.ok(text.includes("reviewed api fresh"), "the fresh child's return is the one merged");
    assert.equal(text.includes("unusable"), false, "the unusable return is never read into the merged verdict");
    const result = t29Finalize(fx, admitted);
    assert.equal(result.exitCode, 0, JSON.stringify(result.output));
    assert.equal(result.output.independence, "source-issued-origin");
  } finally { cleanup(fx); }
});

test("C33-T29 the finalizer re-derives the merge from the settled returns: a verdict that differs from the fresh child's merge is refused", () => {
  const fx = g2072Fixture();
  try {
    const admitted = g2072Admit(fx);
    t29Issue(fx, [["agent-api-1", t29Unusable("api")], ["agent-core", g2072Child("core")], ["agent-shared", g2072Child("shared")], ["agent-api-2", g2072Child("api")]]);
    const merged = t29Merge(fx, admitted);
    assert.equal(merged.status, 0, merged.stderr);
    const verdictOut = JSON.parse(merged.stdout).verdict;
    writeFileSync(join(fx.root, "evidence", "critic-verdict.json"), `${JSON.stringify({ ...verdictOut, deliberately_not_flagged: [...verdictOut.deliberately_not_flagged, "a hand-added line"] })}\n`);
    const result = t29Finalize(fx, admitted);
    assert.equal(result.exitCode, 2);
    assert.equal(result.output.code, "SCF-SPLIT-MERGE-MISMATCH");
    // C70-E G5: the repair names the packet form with this packet's id, and says the --child form is what produced a mismatching merge.
    assert.match(result.output.detail, new RegExp(`critic-split-merge\\.mjs --root <repo> --packet ${admitted.packetId}, never --child; `, "u"), result.output.detail);
    assert.ok(!result.output.detail.includes("\n") && result.output.detail.length <= 200, "the whole repair fits the CLI's one-line detail");
  } finally { cleanup(fx); }
});

test("C33-T29 a USABLE first return plus a second child for the same entry is still refused as a duplicate (merge script and finalizer)", async () => {
  const fx = g2072Fixture();
  try {
    const admitted = g2072Admit(fx);
    const kids = [["api", g2072Child("api")], ["core", g2072Child("core")], ["shared", g2072Child("shared")]];
    t29Issue(fx, [["agent-api-1", kids[0][1]], ["agent-core", kids[1][1]], ["agent-shared", kids[2][1]], ["agent-api-2", g2072Child("api", { deliberately_not_flagged: ["a better second run"] })]]);
    assert.equal(JSON.parse(t29Merge(fx, admitted).stderr).code, "CSM-CHILD-DUPLICATE");
    const merged = await g2072Merge(admitted, kids);
    writeFileSync(join(fx.root, "evidence", "critic-verdict.json"), `${JSON.stringify(merged.verdict)}\n`);
    const result = t29Finalize(fx, admitted);
    assert.equal(result.exitCode, 2);
    assert.equal(result.output.code, "SCF-SPLIT-DUPLICATE-ENTRY");
    assert.match(result.output.detail, /repair:[\s\S]*release/u, "the release route stays");
    assert.match(result.output.detail, /fresh Critic replaces an earlier return only if that return is unusable/u);
  } finally { cleanup(fx); }
});

// C75-B R-1: the same two returns as the case above, but the second child DECLARES itself attempt 2 (scope:api attempt:2): it replaces the first in the merge script and in the finalizer's own re-derivation,
// both returns stay in the packet as evidence, and the merged verdict names the replacement.
test("C75-B R-1 a declared attempt 2 of another child replaces a USABLE attempt 1 in the merge script and the finalizer; both Source returns stay in the packet", async () => {
  const { runRunnerSwitchCli } = await import("./runner-switch.mjs");
  const fx = g2072Fixture();
  try {
    const admitted = g2072Admit(fx);
    t29Issue(fx, [["agent-api-1", g2072Child("api")], ["agent-core", g2072Child("core")], ["agent-shared", g2072Child("shared")], ["agent-api-2", g2072Child("api", { trajectory_evidence: "scope:api attempt:2 read the diff of api", deliberately_not_flagged: ["reviewed api retry"] })]]);
    assert.equal(g2072Records(admitted).length, 4, "four returns, two for api");
    // C75 P R-1: the summaries of the packet (runner switch inspect and prepare-rebind) read the retry as a replacement, not as a duplicate pair for api
    const inspected = runRunnerSwitchCli(["inspect", "--root", fx.root, "--to", "antigravity"]);
    assert.equal(inspected.exitCode, 0, inspected.stderr);
    const [open] = JSON.parse(inspected.stdout).rebindWithPoApproval;
    assert.deepEqual(open.settledEntries.map((entry) => entry.entryId), ["api", "core", "shared"], "one settled return per entry");
    assert.deepEqual(open.missingEntries, []);
    const prepared = runRunnerSwitchCli(["prepare-rebind", "--root", fx.root, "--packet", admitted.packetId, "--to", "antigravity", "--session-id", "agy-session-p-1", "--reason", "C75 P: the retry replaces attempt 1 in the summary."]);
    assert.equal(prepared.exitCode, 0, prepared.stderr);
    assert.equal(JSON.parse(prepared.stdout).settledEntryCount, 3);
    const merged = t29Merge(fx, admitted);
    assert.equal(merged.status, 0, merged.stderr);
    const body = JSON.parse(merged.stdout);
    assert.deepEqual(body.supersededAttempts, [{ entryId: "api", attempt: 1, replacedByAttempt: 2 }]);
    writeFileSync(join(fx.root, "evidence", "critic-verdict.json"), `${JSON.stringify(body.verdict)}\n`);
    const result = t29Finalize(fx, admitted);
    assert.equal(result.exitCode, 0, JSON.stringify(result.output));
    assert.equal(result.output.independence, "source-issued-origin");
    assert.match(body.verdict.trajectory_evidence, /superseded attempts: entry api/u);
  } finally { cleanup(fx); }
});

// C75-B R-1 (order of the two rules): the merge script settles the returns (a fresh usable Critic replaces unusable ones) and THEN applies the declared counter; the finalizer's gate must apply them in the same order,
// or the two derivations disagree. Three different Critics for one entry: an unusable first, an unusable declared attempt 2, then a plain usable one: the usable one is merged and finalized by both.
test("C75-B R-1 the merge script and the finalizer settle unusable returns before the declared counter: an unusable attempt 2 followed by a plain usable return finalizes", () => {
  const fx = g2072Fixture();
  try {
    const admitted = g2072Admit(fx);
    const unusableRetry = g2072Child("api", { trajectory_evidence: "scope:api attempt:2 read the diff of api", pass: false, deliberately_not_flagged: ["unusable retry"], findings: [g2072Finding({ evidence: "src/core/m0.mjs:1" })] });
    t29Issue(fx, [["agent-api-1", t29Unusable("api", "a")], ["agent-core", g2072Child("core")], ["agent-shared", g2072Child("shared")], ["agent-api-2", unusableRetry], ["agent-api-3", g2072Child("api", { deliberately_not_flagged: ["reviewed api plain"] })]]);
    const merged = t29Merge(fx, admitted);
    assert.equal(merged.status, 0, merged.stderr);
    writeFileSync(join(fx.root, "evidence", "critic-verdict.json"), `${JSON.stringify(JSON.parse(merged.stdout).verdict)}\n`);
    const result = t29Finalize(fx, admitted);
    assert.equal(result.exitCode, 0, JSON.stringify(result.output));
    assert.equal(result.output.independence, "source-issued-origin");
  } finally { cleanup(fx); }
});

test("C33-T29 two unusable returns plus a later fresh usable one merge; a later unusable return replaces nothing and the entry stays unusable", () => {
  const fx = g2072Fixture();
  try {
    const admitted = g2072Admit(fx);
    t29Issue(fx, [["agent-api-1", t29Unusable("api", "a")], ["agent-core", g2072Child("core")], ["agent-shared", g2072Child("shared")], ["agent-api-2", t29Unusable("api", "b")]]);
    const still = t29Merge(fx, admitted);
    assert.equal(JSON.parse(still.stderr).code, "CSM-CHILD-OUT-OF-SCOPE", "the later unusable return does not make the entry a duplicate, and it replaces nothing");
    assert.ok(JSON.parse(still.stderr).message.includes(T29_FRESH));
    writeFileSync(join(fx.root, "evidence", "critic-verdict.json"), `${JSON.stringify(g2072Child("api"))}\n`);
    const refused = t29Finalize(fx, admitted);
    assert.equal(refused.exitCode, 2);
    assert.equal(refused.output.code, "SCF-SPLIT-MERGE");
    assert.ok(refused.output.detail.includes(T29_FRESH), `the finalizer names the fresh-Critic route inside its short detail line: ${refused.output.detail}`);
    t29Issue(fx, [["agent-api-3", g2072Child("api", { deliberately_not_flagged: ["reviewed api third"] })]]);
    const merged = t29Merge(fx, admitted);
    assert.equal(merged.status, 0, merged.stderr);
    const verdictOut = JSON.parse(merged.stdout).verdict;
    assert.ok(JSON.stringify(verdictOut).includes("reviewed api third"));
    assert.equal(JSON.stringify(verdictOut).includes("unusable"), false);
    writeFileSync(join(fx.root, "evidence", "critic-verdict.json"), `${JSON.stringify(verdictOut)}\n`);
    const result = t29Finalize(fx, admitted);
    assert.equal(result.exitCode, 0, JSON.stringify(result.output));
    assert.equal(result.output.independence, "source-issued-origin");
  } finally { cleanup(fx); }
});

// C30F-G4C (AC-108): the finalizer request carries the optional sixth course key `successorOf` and forwards it. Criterion-bound cases, written before the change.
function g4cV2Request(fx, courseContext) {
  return cliRequest(fx, { schema: SESSION_CRITIC_FINALIZE_REQUEST_V2_SCHEMA, review: { ...cliRequest(fx).review, courseContext } });
}
const G4C_CONTEXT = { featureId: "feature-a-successor", registrationCommit: "a".repeat(40), acceptedReference: null, criterionLocator: null, deltaRequestPath: null };

test("C30F-G4C (a) a v2 request whose courseContext carries a valid successorOf is accepted and the preflight input carries it; without the key nothing changes", () => {
  const fx = fixture();
  try {
    const seen = [];
    writeFileSync(join(fx.root, "evidence", "critic-verdict.json"), `${JSON.stringify(verdict())}\n`);
    const deps = { preflightCriticDispatchFn: (input) => { seen.push(input); throw new Error("g4c-spy-stop"); } };
    for (const command of ["admit", "finalize"]) {
      seen.length = 0;
      runSessionCriticFinalizerCli([command, "--root", fx.root, "--request", writeScratchRequest(fx, "g4c-a.json", g4cV2Request(fx, { ...G4C_CONTEXT, successorOf: "feature-a-predecessor" }))], deps);
      assert.equal(seen.length, 1, command);
      assert.equal(seen[0].courseContext.successorOf, "feature-a-predecessor", command);
      seen.length = 0;
      const plain = runSessionCriticFinalizerCli([command, "--root", fx.root, "--request", writeScratchRequest(fx, "g4c-a2.json", g4cV2Request(fx, G4C_CONTEXT))], deps);
      assert.notEqual(plain.output.code, "SCF-REQUEST", command);
      assert.equal(Object.hasOwn(seen[0].courseContext, "successorOf"), false, command);
    }
  } finally { cleanup(fx); }
});

test("C30F-G4C (b) an invalid successorOf (not a feature id, wrong type, extra key) is refused SCF-REQUEST", () => {
  const fx = fixture();
  try {
    writeFileSync(join(fx.root, "evidence", "critic-verdict.json"), `${JSON.stringify(verdict())}\n`);
    for (const bad of [{ successorOf: "Not A Feature" }, { successorOf: 7 }, { successorOf: null }, { successorOf: "" }, { successorOf: "../x" }, { successorOf: "feature-a", other: 1 }]) {
      const result = runSessionCriticFinalizerCli(["admit", "--root", fx.root, "--request", writeScratchRequest(fx, "g4c-b.json", g4cV2Request(fx, { ...G4C_CONTEXT, ...bad }))]);
      assert.equal(result.output.code, "SCF-REQUEST", JSON.stringify(bad));
    }
  } finally { cleanup(fx); }
});

test("C30F-G4C (c) the course input built for the reservation carries successorOf when given and is unchanged when absent", async () => {
  const { featureCourseInputFor } = await import("./session-critic-finalizer.mjs");
  assert.equal(typeof featureCourseInputFor, "function");
  const course = { featureId: "feature-a-successor", courseBase: "b".repeat(40) };
  const preflight = { candidate: { commit: "c".repeat(40), base: "d".repeat(40) } };
  const context = { featureId: "feature-a-successor", registrationCommit: "a".repeat(40), acceptedReference: null, criterionLocator: null, deltaRequestPath: null };
  const absent = featureCourseInputFor({ preflightInput: { courseContext: context } }, course, preflight, "/r");
  assert.deepEqual(Object.keys(absent), ["repoRoot", "featureId", "baseCommit", "candidateCommit", "registrationCommit", "requestedMode", "acceptedReference", "criterionLocator", "deltaRequestPath"]);
  const given = featureCourseInputFor({ preflightInput: { courseContext: { ...context, successorOf: "feature-a-predecessor" } } }, course, preflight, "/r");
  assert.equal(given.successorOf, "feature-a-predecessor");
  assert.deepEqual({ ...given, successorOf: undefined }, { ...absent, successorOf: undefined });
});

// C34-RSW (ADR-0115): mid-flight runner handover rebinds an open split Critic packet from Claude to Antigravity only with PO approval,
// preserves settled child Source returns, dispatches only the missing entry on Antigravity, and finalizes as source-issued-origin.
test("C34-RSW mid-flight runner switch: open Claude split packet with 2 settled returns rebinds to Antigravity with PO Ed25519 signature and finalizes after only the missing entry returns", async () => {
  const { generateKeyPairSync, sign } = await import("node:crypto");
  const { issueCriticSourceReturnFromMessage } = await import("../lib/critic-source-return.mjs");
  const { runRunnerSwitchCli } = await import("./runner-switch.mjs");
  const kids = ["api", "core", "shared"].map((id) => [id, g2072Child(id)]);
  const fx = g2072Fixture();
  try {
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const pubPem = publicKey.export({ type: "spki", format: "pem" });
    const privPem = privateKey.export({ type: "pkcs8", format: "pem" });
    const pubSha = createHash("sha256").update(pubPem).digest("hex");
    mkdirSync(join(fx.root, "project"), { recursive: true });
    writeFileSync(join(fx.root, "project", "critical-human-proof.json"), `${JSON.stringify({
      schema: "pipeline.critical-human-proof-policy.v3",
      requiredKinds: ["push", "deploy", "publication"],
      waivedKinds: [],
      trustAnchors: [{ keyReference: "po-rsw-1", publicKeySha256: pubSha }],
    }, null, 2)}\n`);

    const admitted = g2072Admit(fx);
    g2072Hook(fx, criticReturn(kids[0][1]), { agent_id: "claude-api" });
    g2072Hook(fx, criticReturn(kids[1][1]), { agent_id: "claude-core" });
    assert.equal(g2072Records(admitted).length, 2);

    const inspected = runRunnerSwitchCli(["inspect", "--root", fx.root, "--to", "antigravity"]);
    assert.equal(inspected.exitCode, 0, inspected.stderr);
    const inspection = JSON.parse(inspected.stdout);
    assert.equal(inspection.rebindWithPoApproval.length, 1);
    assert.equal(inspection.rebindWithPoApproval[0].packetId, admitted.packetId);
    assert.equal(inspection.rebindWithPoApproval[0].fromRunner, "codex");
    assert.deepEqual(inspection.rebindWithPoApproval[0].settledEntries.map((e) => e.entryId), ["api", "core"]);
    assert.deepEqual(inspection.rebindWithPoApproval[0].missingEntries, ["shared"]);

    const prepared = runRunnerSwitchCli([
      "prepare-rebind", "--root", fx.root, "--packet", admitted.packetId,
      "--to", "antigravity", "--session-id", "agy-session-rsw-1",
      "--reason", "Provider session limit reached mid-split; continuing on Antigravity.",
    ]);
    assert.equal(prepared.exitCode, 0, prepared.stderr);
    const prepOut = JSON.parse(prepared.stdout);
    assert.equal(prepOut.mode, "signature");
    assert.equal(prepOut.settledEntryCount, 2);
    assert.ok(typeof prepOut.poCommand === "string" && prepOut.poCommand.includes("sign-intent"));
    assert.equal(prepOut.signaturePurpose?.kind, "runner-switch-packet-rebind");

    // Without a PO proof, apply-rebind refuses and leaves the Claude packet untouched.
    const unapproved = runRunnerSwitchCli(["apply-rebind", "--root", fx.root, "--request", prepOut.requestPath]);
    assert.equal(unapproved.exitCode, 2);
    assert.equal(JSON.parse(unapproved.stderr).code, "RSW-PROOF-REQUIRED");

    // Sign with the enrolled PO Ed25519 key and apply the rebind.
    const reqJson = JSON.parse(readFileSync(join(fx.root, prepOut.requestPath), "utf8"));
    const proof = { schema: "pipeline.po-approval-proof.v1", intentSha256: reqJson.intentSha256, keyReference: "po-rsw-1", publicKey: pubPem, signatureBase64: sign(null, Buffer.from(reqJson.intentSha256, "utf8"), privateKey).toString("base64") };
    const proofRel = prepOut.requestPath.replace("-request-", "-proof-");
    writeFileSync(join(fx.root, proofRel), `${JSON.stringify(proof, null, 2)}\n`, { mode: 0o600 });

    const applied = runRunnerSwitchCli(["apply-rebind", "--root", fx.root, "--request", prepOut.requestPath]);
    assert.equal(applied.exitCode, 0, applied.stderr);
    const appOut = JSON.parse(applied.stdout);
    assert.equal(appOut.status, "rebound");
    assert.equal(appOut.toRunner, "antigravity");
    assert.equal(appOut.reboundReturnCount, 2);
    assert.equal(appOut.recordedApprovals, 1);

    // Emit ONLY the missing `shared` child return on Antigravity; `api` and `core` are NOT re-run.
    const agyReturn = issueCriticSourceReturnFromMessage({
      commonDir: join(fx.root, ".git"),
      runner: "antigravity",
      text: criticReturn(kids[2][1]),
      child: "agy-child-shared",
      stepIdx: 1,
    });
    assert.equal(agyReturn.status, "issued", JSON.stringify(agyReturn));
    assert.equal(g2072Records(admitted).length, 3);

    const merged = spawnSync(process.execPath, [MERGE_SCRIPT, "--root", fx.root, "--packet", admitted.packetId, "--out", "evidence/critic-verdict.json"], { encoding: "utf8" });
    assert.equal(merged.status, 0, merged.stderr);

    // Update the finalize request's route and sessionId to match the rebound Antigravity session.
    const finReq = JSON.parse(readFileSync(join(fx.root, admitted.requestPath), "utf8"));
    finReq.route = appOut.targetRoute;
    finReq.sessionId = appOut.targetSessionId;
    const reboundReqPath = writeScratchRequest(fx, "finalize-rebound.json", finReq);
    const finalized = runSessionCriticFinalizerCli(["finalize", "--root", fx.root, "--request", reboundReqPath]);
    assert.equal(finalized.exitCode, 0, JSON.stringify(finalized.output));
    assert.equal(finalized.output.status, "completed");
    assert.equal(finalized.output.independence, "source-issued-origin");
    assert.equal(finalized.output.receipt.session.id, "agy-session-rsw-1");
  } finally { cleanup(fx); }
});

// C66 TF1 (AC-175, existing accepted criterion; PO decision 2026-11-25): a split round with partly usable child returns finalizes as round 1 and records every entry without a usable
// return as unreviewed; the round is never a pass. Criterion-bound cases written before the code. The origin gate is exercised directly: a finalize walk needs the finalizer script to
// pass the typed input (see the notes of the held patch).
async function tf1Gate() {
  const { originGate } = await import("./session-critic-finalizer-cli-support.mjs");
  const { CRITIC_SPLIT_SOURCE_RETURN_SCHEMA } = await import("../lib/critic-source-return.mjs");
  const { CRITIC_SPLIT_SCHEMA, criticSplitDigest, mergeSplitVerdicts } = await import("../lib/critic-split.mjs");
  const entry = (id, paths) => ({ id, moduleId: null, paths, scopeMarker: `scope:${id}`, reviewerInput: {}, batchScopeLine: `Batch scope: ${id}` });
  const split = { schema: CRITIC_SPLIT_SCHEMA, base: "1".repeat(40), candidate: "2".repeat(40), maxChangedFiles: 18, changedFileCount: 3, plan: { status: "none", path: null },
    entries: [entry("a", ["src/a.mjs"]), entry("b", ["src/b.mjs", "src/b2.mjs"]), entry("c", ["src/c.mjs"])] };
  const splitSha256 = criticSplitDigest(split);
  const query = { packetId: "a".repeat(32), packetDigest: "b".repeat(64), claimant: { runner: "claude", adapter: "native" }, sessionId: "sess-tf1", verdictSha256: "0".repeat(64) };
  const verdict = (id, over = {}) => ({ findings: [], deliberately_not_flagged: ["checked"], trajectory_verdict: "consistent", trajectory_evidence: `scope:${id} checked`, briefing_violations: [], pass: true, ...over });
  const record = (entryId, value) => ({ schema: CRITIC_SPLIT_SOURCE_RETURN_SCHEMA, issuer: "source", packetId: query.packetId, packetDigest: query.packetDigest, claimant: query.claimant, sessionId: query.sessionId,
    verdictSha256: createHash("sha256").update(canonicalJson(value)).digest("hex"), issuedAtMs: 1000, expiresAtMs: 5000, splitSha256, entryId, verdict: value });
  const gate = (records, children, context = {}) => {
    const merged = mergeSplitVerdicts(split, children, null, { partial: true });
    return originGate(query, {}, { readSplitSourceReturnsFn: () => records, originNowMsFn: () => 2000 }, "unused-control-root", { split, splitSha256, verdict: context.verdict ?? merged.verdict, ...context.extra });
  };
  return { split, verdict, record, gate, mergeSplitVerdicts };
}
const tf1Code = (code) => (error) => error instanceof SessionCriticFinalizerError && error.code === code;

test("C66 TF1 (1) the split origin gate finalizes a partly usable round only when the context accepts it, and then hands back every unreviewed entry with its paths", async () => {
  const { split, verdict, record, gate } = await tf1Gate();
  const one = [record("a", verdict("a"))];
  const children = [{ entryId: "a", verdict: verdict("a") }];
  // Today's behavior without the typed input: a missing child refuses.
  assert.throws(() => gate(one, children), tf1Code("SCF-SPLIT-CHILD-MISSING"));
  const accepted = gate(one, children, { extra: { acceptPartial: true } });
  assert.equal(accepted.independence, "source-issued-origin");
  assert.deepEqual(accepted.unreviewedEntries, [{ entryId: "b", paths: ["src/b.mjs", "src/b2.mjs"] }, { entryId: "c", paths: ["src/c.mjs"] }]);
  // The finalized verdict must be the partial merge of exactly the returned children: a pass of the same children is refused.
  const claimsPass = { ...verdict("a"), trajectory_evidence: "scope:a checked" };
  assert.throws(() => gate(one, children, { extra: { acceptPartial: true }, verdict: claimsPass }), tf1Code("SCF-SPLIT-MERGE-MISMATCH"));
  // Every usable return keeps the plain path: nothing is unreviewed, no field.
  const all = ["a", "b", "c"];
  const full = gate(all.map((id) => record(id, verdict(id))), all.map((id) => ({ entryId: id, verdict: verdict(id) })), { extra: { acceptPartial: true } });
  assert.equal(Object.hasOwn(full, "unreviewedEntries"), false);
  assert.equal(full.independence, "source-issued-origin");
  assert.equal(split.entries.length, 3);
});

test("C66 TF1 (1) the split origin gate counts an unusable return as unreviewed, keeps refusing a round without one usable child, and keeps the shopping ban", async () => {
  const { verdict, record, gate } = await tf1Gate();
  const bad = verdict("b", { findings: [{ gap: "g", risk: "r", severity: "major", evidence: "src/b.mjs:1", spec_ref: "AC-1" }] }); // pass true against a major: unusable
  const records = [record("a", verdict("a")), record("b", bad), record("c", verdict("c"))];
  const children = [{ entryId: "a", verdict: verdict("a") }, { entryId: "b", verdict: bad }, { entryId: "c", verdict: verdict("c") }];
  assert.throws(() => gate(records, children), tf1Code("SCF-SPLIT-MERGE"), "without the typed input an unusable child refuses as before");
  const accepted = gate(records, children, { extra: { acceptPartial: true } });
  assert.deepEqual(accepted.unreviewedEntries, [{ entryId: "b", paths: ["src/b.mjs", "src/b2.mjs"] }]);
  // No usable child at all: nothing was reviewed, so no partial round.
  assert.throws(() => gate([record("b", bad)], [{ entryId: "b", verdict: bad }], { extra: { acceptPartial: true }, verdict: verdict("a") }), tf1Code("SCF-SPLIT-MERGE"));
  // Two records for one entry stay a duplicate, partial or not.
  assert.throws(() => gate([record("a", verdict("a")), record("a", verdict("a", { deliberately_not_flagged: ["second run"] }))], children, { extra: { acceptPartial: true } }), tf1Code("SCF-SPLIT-DUPLICATE-ENTRY"));
});

test("C66 TF1 (1) the result and receipt carry the optional unreviewedEntries; a receipt with it is never a pass and the field is validated", async () => {
  const { receiptFor, validateResult } = await import("../lib/critic-session-result.mjs");
  const read = await import("../lib/session-critic-finalizer-read.mjs");
  const { SESSION_PACKET_BINDING_SCHEMA } = await import("../lib/critic-packet-preflight-read.mjs");
  const { SESSION_CRITIC_ASSURANCE, validateSessionCriticReceipt } = read;
  const oid = (char) => char.repeat(40), digest = (char) => char.repeat(64);
  const verdict = { findings: [], deliberately_not_flagged: ["checked"], trajectory_verdict: "not verifiable", trajectory_evidence: "scope:a checked\nunreviewed entries: b", briefing_violations: [], pass: false };
  const unreviewed = [{ entryId: "b", paths: ["src/b.mjs", "src/b2.mjs"] }];
  const packet = { packetId: "a".repeat(32), request: { sessionBinding: { schema: SESSION_PACKET_BINDING_SCHEMA, sessionId: "sess-tf1", preflightSha256: digest("e"), assurance: SESSION_CRITIC_ASSURANCE, freshContext: true, historyInherited: false, mayDelegate: false } },
    route: { projectionDigest: digest("e"), assurance: SESSION_CRITIC_ASSURANCE }, candidate: { base: oid("1"), commit: oid("2"), tree: oid("3") }, diff: { base: oid("1"), commit: oid("2"), sha256: digest("c") }, ruleset: { oid: oid("4") } };
  const result = { schema: "pipeline.session-critic-result.v1", packetId: packet.packetId, packetDigest: digest("b"), session: { id: "sess-tf1", freshContext: true, historyInherited: false, mayDelegate: false }, independence: "source-issued-origin",
    candidate: packet.candidate, reviewRange: { base: oid("1"), commit: oid("2"), diffSha256: digest("c") }, rulesetSha: oid("4"), assurance: SESSION_CRITIC_ASSURANCE, splitSha256: digest("d"), verdict, unreviewedEntries: unreviewed };
  assert.equal(validateResult(result, packet, digest("b")), result, "a partial result with the field validates");
  const receipt = receiptFor(result);
  assert.deepEqual(receipt.unreviewedEntries, unreviewed);
  assert.equal(receipt.reviewPass, false);
  assert.equal(validateSessionCriticReceipt(receipt), receipt);
  // The field without a split round, with a pass, empty, repeated, or with another shape refuses; a result without the field is the result of today.
  const refusedResult = (over) => assert.throws(() => validateResult({ ...result, ...over }, packet, digest("b")), tf1Code("SCF-RESULT-BINDING"));
  refusedResult({ splitSha256: undefined });
  refusedResult({ unreviewedEntries: [] });
  refusedResult({ unreviewedEntries: [...unreviewed, ...unreviewed] });
  refusedResult({ unreviewedEntries: [{ entryId: "b", paths: [] }] });
  refusedResult({ unreviewedEntries: [{ entryId: "B", paths: ["src/b.mjs"] }] });
  refusedResult({ unreviewedEntries: [{ entryId: "b", paths: ["src/b.mjs"], note: "x" }] });
  assert.throws(() => validateResult({ ...result, verdict: { ...verdict, pass: true, trajectory_verdict: "consistent" } }, packet, digest("b")), tf1Code("SCF-RESULT-BINDING"), "an unreviewed entry is never a pass");
  const { unreviewedEntries: _unreviewed, ...plain } = result;
  assert.equal(validateResult(plain, packet, digest("b")), plain);
  assert.equal(Object.hasOwn(receiptFor(plain), "unreviewedEntries"), false);
  const refusedReceipt = (over) => assert.throws(() => validateSessionCriticReceipt({ ...receipt, ...over }), tf1Code("SCF-RECEIPT"));
  refusedReceipt({ reviewPass: true });
  refusedReceipt({ splitSha256: undefined });
  refusedReceipt({ unreviewedEntries: [] });
  refusedReceipt({ unreviewedEntries: [{ entryId: "b", paths: ["src/b.mjs"] }, { entryId: "b", paths: ["src/c.mjs"] }] });
  refusedReceipt({ unreviewedEntries: [{ entryId: "b" }] });
});

// C66 TF1B (AC-175, existing accepted criterion; PO decision 2026-11-25): the finalize walk of a partly returned split round. Written before the finalizer edit.
test("C66 TF1B (1) finalize takes a partly returned split round only when the request says acceptPartial: the receipt names the unreviewed entry, is no pass, and the next delta scope carries its paths", async () => {
  const { runCriticSplitMergeCli } = await import("./critic-split-merge.mjs");
  const { deriveCriticDeltaTargets, writePacketDeltaScope, readPacketDeltaScope } = await import("../lib/critic-delta-targets.mjs");
  const fx = g2072Fixture();
  try {
    const admitted = g2072Admit(fx);
    for (const id of ["api", "core"]) assert.match(g2072Hook(fx, criticReturn(g2072Child(id))).stderr, /Source return issued/u);
    const shared = admitted.split.entries.find((entry) => entry.id === "shared");
    const merged = runCriticSplitMergeCli(["--root", fx.root, "--packet", admitted.packetId, "--partial", "--out", "evidence/critic-verdict.json"]);
    assert.equal(merged.exitCode, 0, merged.stderr);
    assert.deepEqual(JSON.parse(merged.stdout).unreviewedEntries, [{ entryId: "shared", paths: shared.paths }]);
    // The explicit opt-in: without the request key the missing child refuses exactly as before (J20, G20-72).
    const refused = runSessionCriticFinalizerCli(["finalize", "--root", fx.root, "--request", admitted.requestPath]);
    assert.equal(refused.exitCode, 2); assert.equal(refused.output.code, "SCF-SPLIT-CHILD-MISSING");
    const plain = JSON.parse(readFileSync(join(fx.root, admitted.requestPath), "utf8"));
    const notBoolean = runSessionCriticFinalizerCli(["finalize", "--root", fx.root, "--request", writeScratchRequest(fx, "tf1b-text.json", { ...plain, acceptPartial: "yes" })]);
    assert.equal(notBoolean.exitCode, 2); assert.equal(notBoolean.output.code, "SCF-REQUEST", "the key is a boolean");
    const falseKey = runSessionCriticFinalizerCli(["finalize", "--root", fx.root, "--request", writeScratchRequest(fx, "tf1b-false.json", { ...plain, acceptPartial: false })]);
    assert.equal(falseKey.output.code, "SCF-SPLIT-CHILD-MISSING", "acceptPartial false is no opt-in");
    const finalized = runSessionCriticFinalizerCli(["finalize", "--root", fx.root, "--request", writeScratchRequest(fx, "tf1b-partial.json", { ...plain, acceptPartial: true })]);
    assert.equal(finalized.exitCode, 0, JSON.stringify(finalized.output));
    assert.equal(finalized.output.independence, "source-issued-origin");
    assert.equal(finalized.output.receipt.reviewPass, false, "a round with an unreviewed entry is never a pass");
    assert.deepEqual(finalized.output.receipt.unreviewedEntries, [{ entryId: "shared", paths: shared.paths }]);
    // The next round: a correction commit, then the delta scope of that round names the unreviewed paths (the same derivation admit runs).
    writeFileSync(join(fx.root, "src", "core", "m0.mjs"), "export const m0 = 100;\n");
    const correction = commit(fx.root, "correction after the partly finalized round");
    const scope = deriveCriticDeltaTargets({ root: fx.root, base: fx.candidate, candidate: correction, round: 2, controlRoot: admitted.controlRoot });
    const dir = join(fx.root, "scratch", "tf1b-delta-packet");
    mkdirSync(dir, { recursive: true });
    writePacketDeltaScope(dir, scope);
    const onDisk = readPacketDeltaScope(dir);
    assert.deepEqual(onDisk.unreviewedPaths, [...shared.paths].sort(), "delta-scope.json carries the unreviewed entry's paths");
    assert.ok(shared.paths.every((path) => onDisk.changedPaths.includes(path)));
    assert.equal(onDisk.parentPacketId, admitted.packetId);
    // The two halves meet on the real packet: the course reader reads the partial round's consumed result, and a later passing round carrying that delta scope closes the entry.
    const { readRoundUnreviewedState, openUnreviewedEntries } = await import("../lib/critic-lapsed-findings.mjs");
    const round1 = { packetId: admitted.packetId, reviewId: "r1", ...readRoundUnreviewedState({ gitCommonDir: join(fx.root, ".git"), packetId: admitted.packetId }) };
    assert.deepEqual([round1.unreviewedEntries, round1.deltaUnreviewedPaths, round1.passed], [[{ entryId: "shared", paths: shared.paths }], [], false]);
    assert.deepEqual(openUnreviewedEntries([round1]).map((item) => item.entryId), ["shared"], "alone, the entry is open");
    const later = (passed) => ({ packetId: "f".repeat(32), reviewId: "r2", unreviewedEntries: [], deltaUnreviewedPaths: onDisk.unreviewedPaths, passed });
    assert.deepEqual(openUnreviewedEntries([round1, later(true)]), [], "a later passing round that carried the paths closes it");
    assert.equal(openUnreviewedEntries([round1, later(false)]).length, 1, "a covering round that did not pass does not");
  } finally { cleanup(fx); }
});

// C67 TF1C (AC-175, existing accepted criterion): every partial-round hint names the finalize input acceptPartial; a partial round with no usable return at all is refused. Written before the edit.
test("C67 TF1C (1) the SCF-SPLIT-CHILD-MISSING message names the partial route and its acceptPartial input on the second line, and its first line is unchanged", async () => {
  const { splitChildMissingMessage } = await import("./session-critic-finalizer.mjs");
  const [first, ...rest] = splitChildMissingMessage(["group-1", "group-2"]).split("\n");
  assert.equal(first, "no Source return for split entry group-1, group-2; repair: dispatch ONLY those Critics (split.entries of critic-dispatch-preflight.mjs), then critic-split-merge.mjs --packet <id>, finalize");
  const second = rest.join("\n");
  assert.match(second, /critic-split-merge\.mjs --partial/u);
  assert.match(second, /acceptPartial: true/u);
  assert.match(second, /never a pass/u);
  assert.doesNotMatch(first, /acceptPartial/u, "the 200-character first line is not touched");
});

test("C67 TF1C (2) acceptPartial with no usable Source return at all refuses SCF-SPLIT-CHILD-MISSING with the same message; one usable return still finalizes partly; no acceptPartial keeps the caller-authored fallback", async () => {
  const { split, verdict, record, gate } = await tf1Gate();
  const { splitChildMissingMessage } = await import("./session-critic-finalizer.mjs");
  const ids = split.entries.map((entry) => entry.id);
  assert.throws(() => gate([], [], { extra: { acceptPartial: true }, verdict: verdict("a") }), (error) => tf1Code("SCF-SPLIT-CHILD-MISSING")(error) && error.message.includes(splitChildMissingMessage(ids).split("\n")[0]));
  assert.equal(gate([], [], { verdict: verdict("a") }).independence, "caller-authored-fallback", "without acceptPartial the fallback is unchanged");
  const accepted = gate([record("a", verdict("a"))], [{ entryId: "a", verdict: verdict("a") }], { extra: { acceptPartial: true } });
  assert.equal(accepted.independence, "source-issued-origin");
  assert.equal(accepted.unreviewedEntries.length, 2);
});

// C72 W2-K1 (AC-264): the real chain of a round that failed mechanically: failure, recovery, finalized receipt. Real admit, real stop check, real Source-return issuer, real close, real finalizer.
const K1_ROUND_HOST = { SELF: "prepare-dispatch.mjs", usageRepair: (what) => `usage of ${what}`,
  stopped: (verb, step, stop, code, extra = {}) => ({ status: "stopped", verb, step, stop: { ...stop }, code, ...extra }), outcome: (verb, status, body) => ({ status, verb, ...body }) };
function k1Round(fx, route = { ...options(fx).route, runner: "claude" }) {
  const requestPath = writeScratchRequest(fx, "round-request.json", cliBatchRequest(fx, { route }));
  const admit = runSessionCriticFinalizerCli(["admit", "--root", fx.root, "--request", requestPath]);
  assert.equal(admit.exitCode, 0, JSON.stringify(admit.output));
  writeRoundState(fx.root, "f1", { schema: "pipeline.critic-round.v1", packetId: "6".repeat(32), requestPath, briefings: ["scratch/critic-briefing/f1/critic.briefing.md"], runner: "claude", createdAt: new Date().toISOString() });
  return { requestPath, commonDir: join(fx.root, ".git"), packetDir: join(fx.root, ".git", "agent-pipeline", "critic-packets", "6".repeat(32)) };
}
const k1Stop = (fx, text, extra = {}) => ({ hook_event_name: "SubagentStop", session_id: "33333333-aaaa-bbbb-cccc-444444444444", agent_type: "pipeline-core:critic", agent_id: "agent-critic-1", last_assistant_message: text, stop_hook_active: false, cwd: fx.root, ...extra });

test("C72-K1 chain B17: prose is sent back, the valid return is captured, the close recovers it from the capture and finalizes source-issued, never caller-authored", () => {
  const fx = fixture();
  try {
    const round = k1Round(fx);
    const blocked = checkCriticVerdictAtStop({ commonDir: round.commonDir, input: k1Stop(fx, "The review is done, everything passes.") });
    assert.equal(blocked.action, "block", "failure: the Critic returned no verdict");
    const returned = checkCriticVerdictAtStop({ commonDir: round.commonDir, input: k1Stop(fx, criticReturn()) });
    assert.equal(returned.status, "valid-captured");
    assert.equal(existsSync(join(round.packetDir, "source-return.json")), false, "the old route would end here: no record, so the round cannot close");
    const closed = closeCriticRound({ root: fx.root, folder: "f1" }, {}, K1_ROUND_HOST);
    assert.equal(closed.status, "ready", JSON.stringify(closed));
    assert.equal(closed.finalized, true);
    assert.equal(closed.callerAuthored, false);
    assert.equal(closed.origin, "source-return-sidecar");
    assert.deepEqual([closed.recovery.used, closed.recovery.reason, closed.recovery.replayed], [true, "CRR-NO-RECORD", 1]);
    const { receipt } = readConsumedCandidateReceipt({ controlRoot: join(round.commonDir, "agent-pipeline", "critic-packets"), packetId: "6".repeat(32) });
    assert.equal(receipt.independence, "source-issued-origin", "the finalized receipt carries the runner-issued origin label");
    // B24: a finalized round whose lineage is open is a typed retry over the same output, registered in process (injected here: this fixture has no feature course)
    const registered = [];
    const retried = closeCriticRound({ root: fx.root, folder: "f1" }, { recordedOutcome: () => ({ status: "consumed-unregistered" }), addLineageFn: (request) => { registered.push(request.packetId); return { status: "lineage-added", commitPaths: ["specs/x/lifecycle.json", "specs/x/lineage.json"] }; } }, K1_ROUND_HOST);
    assert.deepEqual([retried.finalized, registered.length, retried.recovery.reason], [true, 1, "PREP-ROUND-LINEAGE-OPEN"]);
    const failed = closeCriticRound({ root: fx.root, folder: "f1" }, { recordedOutcome: () => ({ status: "consumed-unregistered" }), addLineageFn: () => ({ status: "refused", code: "FPR-LINEAGE-COMPILE", message: "the course identity does not resolve (CCA-X)" }) }, K1_ROUND_HOST);
    assert.equal(failed.stop.code, "PREP-ROUND-LINEAGE-OPEN");
    assert.match(failed.stop.reason, /cause FPR-LINEAGE-COMPILE: the course identity does not resolve/u, "the refusal prints the cause");
    assert.match(failed.stop.repair, /typed retry, never a new dispatch/u);
  } finally { cleanup(fx); }
});

test("C72-K1 chain B17: with no capture and no record the close refuses, names the recovery and the last-resort new dispatch, and a hand-written verdict file changes nothing", () => {
  const fx = fixture();
  try {
    const round = k1Round(fx);
    writeFileSync(join(fx.root, "evidence", "critic-verdict.json"), `${JSON.stringify(verdict())}\n`);
    const refused = closeCriticRound({ root: fx.root, folder: "f1" }, {}, K1_ROUND_HOST);
    assert.equal(refused.status, "stopped", JSON.stringify(refused));
    assert.equal(refused.stop.code, "CRR-NO-RECORD");
    assert.match(refused.stop.reason, /new dispatch is the last resort/u);
    assert.match(refused.stop.reason, /dispatch-budget-grant\.mjs/u, "the generated resume route");
    const messageRefused = closeCriticRound({ root: fx.root, folder: "f1", messageFile: "scratch/x.txt" }, {}, K1_ROUND_HOST);
    assert.equal(messageRefused.stop.code, "PREP-ARGUMENT");
    assert.match(messageRefused.stop.reason, /recovery mode/u, "the Claude refusal of --message-file names the route that works");
    assert.equal(existsSync(join(round.packetDir, "source-return.json")), false, "the planted file produced no record");
  } finally { cleanup(fx); }
});

test("C72-K1 B21 admit: the same route is already-admitted; another route re-binds an unlaunched packet, and refuses naming both values once a Critic returned", () => {
  const fx = fixture();
  try {
    const round = k1Round(fx);
    const again = (route) => { const path = writeScratchRequest(fx, "round-request.json", cliBatchRequest(fx, { route })); return runSessionCriticFinalizerCli(["admit", "--root", fx.root, "--request", path]); };
    const same = again({ ...options(fx).route, runner: "claude" });
    assert.equal(same.output.status, "already-admitted", JSON.stringify(same.output));
    const rebound = again({ ...options(fx).route, runner: "claude", modelTier: "another-tier" });
    assert.equal(rebound.exitCode, 0, JSON.stringify(rebound.output));
    assert.equal(rebound.output.status, "admitted", "nothing was launched, so the packet was re-bound, not kept with the old route");
    assert.equal(inspectClaimedSessionAdmission({ controlRoot: join(round.commonDir, "agent-pipeline", "critic-packets"), packetId: "6".repeat(32) }).packet.route.modelTier, "another-tier");
    assert.equal(issueCriticSourceReturn({ commonDir: round.commonDir, runner: "claude", input: k1Stop(fx, criticReturn()) }).status, "issued");
    const refused = again({ ...options(fx).route, runner: "claude", modelTier: "third-tier" });
    assert.equal(refused.exitCode, 2, JSON.stringify(refused.output));
    assert.equal(refused.output.code, "SCF-PRELAUNCH-BINDING");
    assert.match(refused.output.detail, /modelTier request "third-tier" admitted "another-tier"/u, "both values and the field");
    assert.match(refused.output.detail, /critic-round close/u, "the repair route");
  } finally { cleanup(fx); }
});

// C75-B R-1 (PO tile 2026-12-02, restating the former CRR-RELEASE-HAS-OUTPUT assertion of this case): an aborted full round has ONE release route that works when outputs already exist. The release parks the
// packet WITH its outputs as evidence (never deleted) and reports how many it kept; the plain close without --release still recovers an output.
test("C72-K1 CGB-CONFLICT / C75-B R-1: a stuck packet without Critic output is released by the close itself; a packet that holds an output is released too and its outputs stay as evidence", () => {
  const fx = fixture();
  try {
    const round = k1Round(fx);
    assert.equal(checkCriticVerdictAtStop({ commonDir: round.commonDir, input: k1Stop(fx, criticReturn()) }).status, "valid-captured");
    const kept = closeCriticRound({ root: fx.root, folder: "f1", release: true }, {}, K1_ROUND_HOST);
    assert.equal(kept.status, "ready", JSON.stringify(kept));
    assert.equal(kept.released, true);
    assert.equal(kept.keptOutputs, 1, "the release names how many outputs it kept as evidence");
    assert.equal(existsSync(round.packetDir), false, "the released packet no longer owns the review unit");
    const parked = join(round.commonDir, "agent-pipeline", "critic-packets", "released", "6".repeat(32));
    assert.ok(readdirSync(parked).some((name) => /^critic-return-capture-[a-f0-9]{64}\.json$/u.test(name)), "the captured output is parked with the packet, never deleted");
  } finally { cleanup(fx); }
  const fy = fixture();
  try {
    const round = k1Round(fy);
    const released = closeCriticRound({ root: fy.root, folder: "f1", release: true }, {}, K1_ROUND_HOST);
    assert.equal(released.status, "ready", JSON.stringify(released));
    assert.equal(released.released, true);
    assert.equal(existsSync(round.packetDir), false, "the stuck packet no longer owns the review unit");
    assert.equal(existsSync(join(round.commonDir, "agent-pipeline", "critic-packets", "released", "6".repeat(32))), true, "parked, never deleted");
  } finally { cleanup(fy); }
});

test("C72-K1 chain B21: a request whose route differs from the admitted one is re-bound once for a runner-issued verdict, and the result names both values", () => {
  const fx = fixture();
  try {
    const round = k1Round(fx);
    const request = JSON.parse(readFileSync(join(fx.root, round.requestPath), "utf8"));
    request.route.modelTier = "another-tier";
    writeFileSync(join(fx.root, round.requestPath), `${JSON.stringify(request)}\n`);
    assert.equal(issueCriticSourceReturn({ commonDir: round.commonDir, runner: "claude", input: k1Stop(fx, criticReturn()) }).status, "issued");
    const closed = closeCriticRound({ root: fx.root, folder: "f1" }, {}, K1_ROUND_HOST);
    assert.equal(closed.status, "ready", JSON.stringify(closed));
    assert.equal(closed.finalized, true);
    assert.equal(closed.callerAuthored, false);
    assert.deepEqual(closed.recovery.reboundRoute, [{ field: "modelTier", requested: "another-tier", admitted: options(fx).route.modelTier }]);
  } finally { cleanup(fx); }
});

// C72 W3-K3 (B22, AC-264 closest accepted criterion): a dispatch covered by a split round finalized under ANOTHER task id binds through the round's receipt, and a refusal names the receipt that does bind.
test("C72 W3-K3 B22: criticAddendumBindingFinding binds a slice dispatch through a split round's receipt of another task id, and an unbound addendum is refused naming that receipt's packet and digest", () => {
  const root = mkdtempSync(join(tmpdir(), "b22-split-"));
  try {
    const run = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
    const taskId = "SLICE-A";
    mkdirSync(join(root, "evidence"), { recursive: true });
    writeFileSync(join(root, ".gitignore"), "/evidence/\n");
    writeFileSync(join(root, "a.txt"), "base\n");
    run("init", "-q");
    run("add", ".gitignore", "a.txt");
    run("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "base");
    const base = run("rev-parse", "HEAD");
    writeFileSync(join(root, "slice.txt"), "slice\n");
    run("add", "slice.txt");
    run("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "slice a");
    const sliceCommit = run("rev-parse", "HEAD");
    writeFileSync(join(root, "slice-b.txt"), "slice b\n");
    run("add", "slice-b.txt");
    run("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "slice b");
    const reviewCommit = run("rev-parse", "HEAD");
    const trigger = { schema: CRITIC_TRIGGER_INPUT_SCHEMA, rigorLevel: 2, riskClass: "low", riskFlag: false, diff: { mechanical: false, architecture: false, guardrails: false, security: false } };
    const record = { schema: "pipeline.dispatch-record.v3", taskId, agentType: "goldfish-implementor", model: "claude-sonnet-5", effort: "medium",
      rulesetSha: "0.6.2+local", dispatcher: "Elephant", candidateCommit: sliceCommit, resultSha256: sha("Done."), outcome: "completed", commits: [sliceCommit],
      log: [], report: { text: "Private prose.", changedFiles: ["slice.txt"] }, criticRequired: { schema: CRITIC_REQUIRED_SCHEMA, trigger, appliedRow: "T3" } };
    const recordBytes = Buffer.from(`${JSON.stringify(record, null, 2)}\n`);
    const criticBytes = "Disposition of the split round.\n";
    writeFileSync(join(root, `evidence/dispatch-record-${taskId}.json`), recordBytes);
    writeFileSync(join(root, `evidence/critic-${taskId}.md`), criticBytes);
    const receiptSha256 = "c".repeat(64), packetId = "d".repeat(32);
    const addendum = (over = {}) => ({ schema: CRITIC_DISPOSITION_ADDENDUM_SCHEMA, recordPath: `evidence/dispatch-record-${taskId}.json`, recordSha256: sha(recordBytes), taskId, candidateCommit: sliceCommit,
      reviewCandidateCommit: reviewCommit, criticPacketId: packetId, criticReceiptSha256: receiptSha256,
      criticEvidence: { schema: "pipeline.critic-evidence-reference.v1", taskId, candidateCommit: sliceCommit, path: `evidence/critic-${taskId}.md`, sha256: sha(criticBytes) }, ...over });
    const bound = { packet: { request: { taskId: "SPLIT-ROUND" }, candidate: { commit: reviewCommit }, references: [] },
      critic: { reviewPass: true, candidate: { commit: reviewCommit }, reviewRange: { base, commit: reviewCommit, diffSha256: "e".repeat(64) } }, criticReceiptSha256: receiptSha256 };
    const options = { gitRead: (args) => run(...args), readBoundCriticReceipt: () => bound, readCourseHistory: () => null };
    assert.equal(criticAddendumBindingFinding({ root, addendum: addendum(), record, recordBytes, options }), null, "the slice commit lies inside the split round's reviewed range: bound");
    const unbound = criticAddendumBindingFinding({ root, addendum: addendum({ criticReceiptSha256: "f".repeat(64) }), record, recordBytes, options });
    assert.match(unbound, /does not match a passed, consumed, task-bound Critic receipt/u, "the refusal itself is unchanged");
    assert.ok(unbound.includes(packetId) && unbound.includes(receiptSha256) && unbound.includes(reviewCommit), `the refusal names the consumed receipt that binds: ${unbound}`);
    // Variant 1: the round's packet carries its private local dispatch evidence (the current form, assurance null): the course binding still holds.
    const local = { schema: "pipeline.critic-local-dispatch-evidence.v1", taskId: "SPLIT-ROUND", recordPath: "evidence/dispatch-record-SPLIT-ROUND.json", recordSha256: "a".repeat(64), sourceCandidateCommit: reviewCommit, reviewCandidateCommit: reviewCommit, assurance: null, snapshotId: "b".repeat(64) };
    const withLocal = { ...bound, packet: { ...bound.packet, coordinatorOnly: { localDispatchEvidence: local } } };
    assert.equal(criticAddendumBindingFinding({ root, addendum: addendum(), record, recordBytes, options: { ...options, readBoundCriticReceipt: () => withLocal } }), null, "with local dispatch evidence on the round's packet");
    // Variant 2: the dispatch's commit IS the review candidate (the end of the range, not strictly inside it).
    const recordB = { ...record, taskId: "SLICE-B", candidateCommit: reviewCommit, commits: [reviewCommit] };
    const bytesB = Buffer.from(`${JSON.stringify(recordB, null, 2)}\n`);
    writeFileSync(join(root, "evidence/dispatch-record-SLICE-B.json"), bytesB);
    writeFileSync(join(root, "evidence/critic-SLICE-B.md"), criticBytes);
    const addendumB = { ...addendum(), recordPath: "evidence/dispatch-record-SLICE-B.json", recordSha256: sha(bytesB), taskId: "SLICE-B", candidateCommit: reviewCommit,
      criticEvidence: { schema: "pipeline.critic-evidence-reference.v1", taskId: "SLICE-B", candidateCommit: reviewCommit, path: "evidence/critic-SLICE-B.md", sha256: sha(criticBytes) } };
    assert.equal(criticAddendumBindingFinding({ root, addendum: addendumB, record: recordB, recordBytes: bytesB, options }), null, "a dispatch at the review candidate itself");
    // The hint is added for the receipt-identity mismatch only: another refusal (a commit outside the range) carries none and reads no receipt.
    let receiptReads = 0;
    const outside = criticAddendumBindingFinding({ root, addendum: addendum({ candidateCommit: base, criticEvidence: { ...addendum().criticEvidence, candidateCommit: base } }), record: { ...record, candidateCommit: base }, recordBytes, options: { ...options, readBoundCriticReceipt: () => { receiptReads += 1; return bound; } } });
    assert.equal(typeof outside, "string");
    assert.equal(outside.includes("consumed receipt of packet"), false, "no hint on a refusal that is not the receipt identity");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// C72 W4-K4 (B22, AC-264 closest accepted criterion): a slice dispatch covered by a passed SPLIT round is also covered, through the registered course chain, by the LAST round of the same course (the correction's
// delta round). The close derivation used to count two covers, call the record ambiguous and write nothing for it, so every slice needed a hand-authored addendum. The tie-break is a pure helper next to the binding rule.
test("C72 W4-K4 B22: a record covered by a split round's own range AND by the last round of its course derives from the round whose own range holds it; two own-range covers stay ambiguous; the binding rule is unchanged", async () => {
  const { preferOwnRangeCover } = await import("../lib/review-admission-read-support-1.mjs");
  assert.equal(typeof preferOwnRangeCover, "function", "the helper exists");
  const root = mkdtempSync(join(tmpdir(), "b22-course-"));
  try {
    const run = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
    const commit = (file, message) => { writeFileSync(join(root, file), `${file}\n`); run("add", file); run("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", message); return run("rev-parse", "HEAD"); };
    mkdirSync(join(root, "evidence"), { recursive: true });
    writeFileSync(join(root, ".gitignore"), "/evidence/\n");
    run("init", "-q");
    run("add", ".gitignore");
    run("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "base");
    const base = run("rev-parse", "HEAD");
    const sliceCommit = commit("slice.txt", "slice");
    const splitCandidate = commit("slice-b.txt", "slice b");
    const correctionCommit = commit("correction.txt", "correction");
    const trigger = { schema: CRITIC_TRIGGER_INPUT_SCHEMA, rigorLevel: 2, riskClass: "low", riskFlag: false, diff: { mechanical: false, architecture: false, guardrails: false, security: false } };
    const record = { schema: "pipeline.dispatch-record.v3", taskId: "SLICE-A", agentType: "goldfish-implementor", model: "claude-sonnet-5", effort: "medium", rulesetSha: "0.6.2+local", dispatcher: "Elephant",
      candidateCommit: sliceCommit, resultSha256: sha("Done."), outcome: "completed", commits: [sliceCommit], log: [], report: { text: "Private prose.", changedFiles: ["slice.txt"] },
      criticRequired: { schema: CRITIC_REQUIRED_SCHEMA, trigger, appliedRow: "T3" } };
    const recordBytes = Buffer.from(`${JSON.stringify(record, null, 2)}\n`);
    const criticBytes = "Disposition.\n";
    writeFileSync(join(root, "evidence/dispatch-record-SLICE-A.json"), recordBytes);
    writeFileSync(join(root, "evidence/critic-SLICE-A.md"), criticBytes);
    const splitPacket = "d".repeat(32), deltaPacket = "e".repeat(32), splitSha = "c".repeat(64), deltaSha = "b".repeat(64);
    const receiptOf = (packetId, taskId, rangeBase, candidate, receiptSha) => ({ packet: { request: { taskId }, candidate: { commit: candidate }, references: [] },
      critic: { reviewPass: true, candidate: { commit: candidate }, reviewRange: { base: rangeBase, commit: candidate, diffSha256: "f".repeat(64) } }, criticReceiptSha256: receiptSha });
    const bounds = { [splitPacket]: receiptOf(splitPacket, "SPLIT-ROUND", base, splitCandidate, splitSha), [deltaPacket]: receiptOf(deltaPacket, "CORRECTION", splitCandidate, correctionCommit, deltaSha) };
    const history = [{ request: { packetId: splitPacket, mode: "full" }, diff: { base }, candidate: { commit: splitCandidate } }, { request: { packetId: deltaPacket, mode: "delta" }, diff: { base: splitCandidate }, candidate: { commit: correctionCommit } }];
    const covers = [{ packetId: splitPacket, reviewCandidateCommit: splitCandidate, criticReceiptSha256: splitSha }, { packetId: deltaPacket, reviewCandidateCommit: correctionCommit, criticReceiptSha256: deltaSha }];
    const addendumFor = (receipt) => ({ schema: CRITIC_DISPOSITION_ADDENDUM_SCHEMA, recordPath: "evidence/dispatch-record-SLICE-A.json", recordSha256: sha(recordBytes), taskId: "SLICE-A", candidateCommit: sliceCommit,
      reviewCandidateCommit: receipt.reviewCandidateCommit, criticPacketId: receipt.packetId, criticReceiptSha256: receipt.criticReceiptSha256,
      criticEvidence: { schema: "pipeline.critic-evidence-reference.v1", taskId: "SLICE-A", candidateCommit: sliceCommit, path: "evidence/critic-SLICE-A.md", sha256: sha(criticBytes) } });
    const finding = (receipt, extra = {}) => criticAddendumBindingFinding({ root, addendum: addendumFor(receipt), record, recordBytes,
      options: { gitRead: (args) => run(...args), readBoundCriticReceipt: (input) => bounds[input.criticPacketId], readCourseHistory: () => history, ...extra } });
    assert.equal(finding(covers[0]), null, "the split round's own range binds the slice");
    assert.equal(finding(covers[1]), null, "the last round binds it too, through the registered course chain: the premise of the ambiguity");
    const ownRange = (receipt) => finding(receipt, { readCourseHistory: () => null }) === null;
    assert.deepEqual([ownRange(covers[0]), ownRange(covers[1])], [true, false], "only the split round holds the commit in its own reviewed range");
    assert.deepEqual(preferOwnRangeCover(covers, ownRange), covers[0], "one own-range cover decides among several valid covers");
    assert.equal(preferOwnRangeCover([covers[0]], ownRange), covers[0], "a single cover is used as before");
    assert.equal(preferOwnRangeCover([], ownRange), null, "no cover: none");
    assert.equal(preferOwnRangeCover(covers, () => true), null, "several own-range covers stay ambiguous: nothing is chosen");
    assert.equal(preferOwnRangeCover(covers, () => false), null, "several covers and none by its own range stay ambiguous");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// C72 W4-K4 (AC-264 closest accepted criterion; intake rows B17/B21): a Critic is told its verdictPath, and a CGB-CONFLICT of prepare prints the exact `close --release` repair.
const W4K4_REPO = fileURLToPath(new URL("../../../", import.meta.url));
test("C72 W4-K4 B17: the Critic agent and both copies of the critic-review template say the verdict is written to the round's verdictPath and nowhere else, and the copies are byte-identical", () => {
  const read = (path) => readFileSync(join(W4K4_REPO, path), "utf8");
  const template = read("templates/prompts/critic-review.md");
  assert.equal(read("plugins/pipeline-core/templates/prompts/critic-review.md"), template, "the vendored copy of the template is byte-identical");
  for (const [name, text] of [["templates/prompts/critic-review.md", template], ["plugins/pipeline-core/agents/critic.md", read("plugins/pipeline-core/agents/critic.md")]]) {
    const flat = text.replace(/\s+/gu, " ");
    assert.match(flat, /verdictPath/u, `${name} names the verdictPath`);
    assert.match(flat, /exactly that path and nowhere else|to the round's `verdictPath` and nowhere else/u, `${name} says the verdict is written there and nowhere else`);
  }
});

test("C72 W4-K4 B21: a CGB-CONFLICT refusal of critic-round prepare prints the exact critic-round close --release command as its repair, other admit refusals keep the old repair", () => {
  const files = new Map();
  const root = join(tmpdir(), "w4k4-prepare-root");
  const requestPath = "scratch/critic-briefing/f1/admit-request.json";
  files.set(join(root, requestPath), JSON.stringify({ packetId: "9".repeat(32), sessionId: "<FILL sessionId: a label>", verdictPath: "<FILL verdictPath: path>", event: "<FILL event: x>", route: { routeId: "<FILL r: x>", runner: "<FILL r: x>", adapter: "<FILL a: x>", provider: "<FILL p: x>", modelTier: "<FILL m: x>", effortTier: "<FILL e: x>" } }));
  const deps = (code) => ({ env: { CLAUDECODE: "1" },
    exists: (path) => files.has(path), readFile: (path) => files.get(path), mkdir: () => {}, writeFile: (path, text) => { files.set(path, String(text)); },
    admitCli: () => ({ exitCode: 1, output: { code, detail: `${code}: the delivery target of this packet is already indexed under another batch` } }) });
  const host = { SELF: "prepare-dispatch.mjs", usageRepair: (what) => `usage of ${what}`,
    stopped: (verb, step, stop, stopCode, extra = {}) => ({ status: "stopped", verb, step, stop: { ...stop }, code: stopCode, ...extra }), outcome: (verb, status, body) => ({ status, verb, ...body }),
    criticArgv: () => ["critic"],
    prepareCriticDispatch: () => ({ status: "ready", candidate: "c".repeat(40), next: { requestPath, briefings: [{ path: "scratch/critic-briefing/f1/critic.briefing.md", entryId: "e1" }] } }),
    prepareCriticFill: () => ({ status: "ready", next: { subagent_type: "pipeline-core:critic", model: "claude-sonnet-5-5", prompt: "p" } }) };
  const options = { root, modelId: "claude-sonnet-5-5", effort: "high", routeId: "session-critic", adapter: "session-functional-equivalent", provider: "anthropic" };
  const conflict = prepareCriticRound(options, deps("CGB-CONFLICT"), host);
  assert.equal(conflict.status, "stopped", JSON.stringify(conflict));
  assert.equal(conflict.code, "CGB-CONFLICT");
  assert.match(conflict.stop.repair, /prepare-dispatch\.mjs critic-round close --root \S+ --folder f1 --release/u, `the repair names the exact release command: ${conflict.stop.repair}`);
  assert.ok(conflict.stop.repair.includes(root), "the repair names the same root");
  const other = prepareCriticRound(options, deps("SCF-INTERNAL"), host);
  assert.equal(other.status, "stopped");
  assert.equal(other.stop.repair.includes("--release"), false, "another admit refusal does not offer the release");
});

test("MAC18-6: SCF-REQUEST-PLACEHOLDER hints at --auto on critic-round prepare alongside --task-id", () => {
  const fx = fixture();
  try {
    const printed = preflightCriticDispatchWithAdmitRequest(options(fx).preflightInput, { env: {} });
    assert.equal(printed.status, "packet-ready");
    const request = structuredClone(printed.admitRequest);
    request.taskId = "<FILL taskId: the preflight's --task-id>";
    request.projectId = "pipeline";
    request.sessionId = "session-mac18-6";
    request.route = options(fx).route;
    request.verdictPath = "evidence/critic-verdict.json";
    request.event = null;
    request.review.genericBatchRef = batchFor(fx);
    const unfilled = runSessionCriticFinalizerCli(["admit", "--root", fx.root, "--request", writeScratchRequest(fx, "mac18-6-unfilled.json", request)]);
    assert.equal(unfilled.exitCode, 2);
    assert.equal(unfilled.output.code, "SCF-REQUEST-PLACEHOLDER");
    assert.match(unfilled.output.detail, /--task-id/u);
    assert.match(unfilled.output.detail, /--auto/u);
    assert.match(unfilled.output.detail, /critic-round prepare/u);
  } finally { cleanup(fx); }
});

test("COD18-5: passing closeCriticRound best-effort auto-derives missing Critic addenda, appends sorted/deduped commitPaths, and stages when --stage is set", () => {
  const fx = fixture();
  try {
    const round = k1Round(fx);
    const sliceId = "COD18-SLICE-1";
    const trigger = { schema: CRITIC_TRIGGER_INPUT_SCHEMA, rigorLevel: 2, riskClass: "low", riskFlag: false, diff: { mechanical: false, architecture: false, guardrails: false, security: false } };
    const sliceRecord = {
      schema: "pipeline.dispatch-record.v3",
      taskId: sliceId,
      agentType: "goldfish-implementor",
      model: "claude-sonnet-5",
      effort: "medium",
      rulesetSha: "0.6.2+local",
      dispatcher: "Elephant",
      candidateCommit: fx.candidate,
      resultSha256: sha("Done."),
      outcome: "completed",
      commits: [fx.candidate],
      log: [],
      report: { text: "Done.", changedFiles: ["specs/spec.md"] },
      criticRequired: { schema: CRITIC_REQUIRED_SCHEMA, trigger, appliedRow: "T3" },
    };
    writeFileSync(join(fx.root, `evidence/dispatch-record-${sliceId}.json`), `${JSON.stringify(sliceRecord, null, 2)}\n`);
    mkdirSync(join(fx.root, "specs", "feat-cod18"), { recursive: true });
    writeFileSync(join(fx.root, ".claude", "pipeline-state.json"), `${JSON.stringify({
      schema: "pipeline.state.v0",
      activeFeature: { id: "feat-cod18", planPath: "specs/feat-cod18/prd.md", phase: "implementation" },
    }, null, 2)}\n`);
    writeFileSync(join(fx.root, "specs", "feat-cod18", "slice-queue.json"), `${JSON.stringify({
      schema: "pipeline.slice-queue.v1",
      feature: "feat-cod18",
      slices: [{
        id: sliceId,
        title: "COD18 slice 1",
        state: "ready",
        tier: "implementor",
        commitMode: "worktree",
        writeScope: ["specs/spec.md"],
      }],
    }, null, 2)}\n`);
    assert.equal(issueCriticSourceReturn({ commonDir: round.commonDir, runner: "claude", input: k1Stop(fx, criticReturn()) }).status, "issued");
    const closed = closeCriticRound({ root: fx.root, folder: "f1", stage: true }, {}, K1_ROUND_HOST);
    assert.equal(closed.status, "ready", JSON.stringify(closed));
    assert.equal(closed.finalized, true);
    const addendumPath = criticDispositionAddendumPath(sliceId);
    const evidencePath = `evidence/critic-disposition-evidence-${sliceId}.md`;
    assert.equal(existsSync(join(fx.root, addendumPath)), true, "derived addendum written");
    assert.equal(existsSync(join(fx.root, evidencePath)), true, "derived disposition evidence written");
    assert.equal(closed.commitPaths.includes(addendumPath), true, "addendumPath in commitPaths");
    assert.equal(closed.commitPaths.includes(evidencePath), true, "evidencePath in commitPaths");
    assert.equal(new Set(closed.commitPaths).size, closed.commitPaths.length, "commitPaths deduped");
    const staged = git(fx.root, ["diff", "--cached", "--name-only"]).split("\n").map((s) => s.trim()).filter(Boolean);
    assert.equal(staged.includes(addendumPath), true, "addendumPath staged with --stage");
    assert.equal(staged.includes(evidencePath), true, "evidencePath staged with --stage");
    assert.equal(Array.isArray(closed.staged) && closed.staged.includes(addendumPath) && closed.staged.includes(evidencePath), true, "C109-B1: closed.staged lists derived addenda too");
    if (closed.lineage && typeof closed.lineage === "object") {
      assert.equal(Array.isArray(closed.lineage.commitPaths) && closed.lineage.commitPaths.includes(addendumPath) && closed.lineage.commitPaths.includes(evidencePath), true, "C109-B1: lineage.commitPaths stays in lockstep with commitPaths");
      if (typeof closed.lineage.commitInstruction === "string") {
        assert.equal(closed.lineage.commitInstruction.includes(addendumPath) && closed.lineage.commitInstruction.includes(evidencePath), true, "C109-B1: lineage.commitInstruction names derived addenda too");
      }
    }
    assert.deepEqual(evaluateRepositoryCriticSkipCoverage({ root: fx.root, taskIds: [sliceId] }).requiredTaskIds, [], "slice is now covered");
  } finally { cleanup(fx); }
});

test("C95-2: range-gap backfill admit/finalize skips CGB reservation, seals range-gap-backfill.json, and validates v1 review.rangeGapBackfill", async () => {
  const fx = featureCourseFixture("bf-course", ["bf-scope-1", "bf-scope-2"], "TASK-BF-MAIN");
  try {
    // 1. Admit and finalize main round 1 on the feature course so CGB batch owns the review unit
    const mainAdmit = admitSessionCriticReview(fx.request);
    assert.equal(mainAdmit.status, "admitted");
    const mainFinal = finalizeSessionCriticReview({ ...fx.request, verdict: verdict() });
    assert.equal(mainFinal.status, "completed");

    // 2. Introduce a pre-base product commit before genesisBase (using a separate git root for clean backfill ancestry)
    const root2 = mkdtempSync(join(tmpdir(), "scf-backfill-"));
    try {
      git(root2, ["init", "-q", "-b", "main"]);
      mkdirSync(join(root2, ".claude"), { recursive: true });
      mkdirSync(join(root2, "governance", "guidelines"), { recursive: true });
      mkdirSync(join(root2, "governance", "policies"), { recursive: true });
      mkdirSync(join(root2, "src"), { recursive: true });
      writeFileSync(join(root2, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\ngovernance:\n  guidelines_path: governance/guidelines\n  policies_path: governance/policies\n");
      writeFileSync(join(root2, "governance", "guidelines", "review.md"), "Review.\n");
      writeFileSync(join(root2, "governance", "policies", "checklist.md"), "- ok\n");
      writeFileSync(join(root2, ".gitignore"), "/evidence/\n");
      writeFileSync(join(root2, "src", "anchor.mjs"), "export const a = 0;\n");
      const recommendedBase = commit(root2, "init");

      writeFileSync(join(root2, "src", "early.mjs"), "export const e = 1;\n");
      const earlyCommit = commit(root2, "early product commit");

      const featureId = "bf-real", prefix = `specs/${featureId}`, specPath = `${prefix}/spec.md`, manifestPath = `${prefix}/lifecycle.json`, unitPath = `${prefix}/design/critic-review-unit.json`;
      mkdirSync(join(root2, prefix, "design"), { recursive: true });
      mkdirSync(join(root2, prefix, "evidence"), { recursive: true });
      writeFileSync(join(root2, specPath), "# BF\nAC-1: ok\n");
      writeFileSync(join(root2, unitPath), JSON.stringify({ schema: "pipeline.critic-review-unit.v1", kind: "feature-section", purpose: "BF", specPath, logicalWorkIds: ["bf-w1", "bf-w2"], criterionIds: ["AC-1"], deliveryBoundary: { mainRef: git(root2, ["symbolic-ref", "HEAD"]) }, singletonRationale: null }));
      const topo = [["prd", "prd.md", true, "mutable", "active"], ["acceptance", "acceptance.md", false, "mutable", "active"], ["result", "result.md", false, "mutable", "active"], ["candidate-evidence", "evidence/seed.json", false, "immutable", "retain"]].map(([klass, rel, authority, mutability, retention]) => {
        const p = `${prefix}/${rel}`;
        writeFileSync(join(root2, p), `${klass}\n`);
        return { class: klass, path: p, sha256: sha(readFileSync(join(root2, p))), authority, mutability, retention };
      });
      const manifest = { schema: "pipeline.feature-package.v1", feature: { id: featureId, rigor: 2 }, state: "approved", candidate: null, supersedes: null, artifacts: [
        { class: "spec", path: specPath, sha256: sha(readFileSync(join(root2, specPath))), authority: true, mutability: "mutable", retention: "active" },
        { class: "design", path: unitPath, sha256: sha(readFileSync(join(root2, unitPath))), authority: false, mutability: "immutable", retention: "retain" },
        ...topo,
      ] };
      writeFileSync(join(root2, manifestPath), JSON.stringify(manifest));
      const genesisBase = commit(root2, "feature pkg");

      writeFileSync(join(root2, "src", "main.mjs"), "export const m = 2;\n");
      const mainCandidate = commit(root2, "main product commit");
      const logPath = `${prefix}/evidence/t.log`, diagPath = `${prefix}/evidence/d.json`, capPath = "evidence/cap.log";
      const diag = produceCriticDiagnostic({ root: root2, candidate: mainCandidate, specPath, guardrailPaths: [".claude/pipeline.yaml", "governance/guidelines/review.md", "governance/policies/checklist.md"], command: [process.execPath, "-e", "process.exit(0)"], logPath: capPath });
      writeFileSync(join(root2, logPath), readFileSync(join(root2, capPath)));
      diag.targeted.log.path = logPath;
      writeFileSync(join(root2, diagPath), JSON.stringify(diag));
      for (const p of [logPath, diagPath]) manifest.artifacts.push({ class: "candidate-evidence", path: p, sha256: sha(readFileSync(join(root2, p))), authority: false, mutability: "immutable", retention: "retain" });
      writeFileSync(join(root2, manifestPath), JSON.stringify(manifest));
      const regCommit = commit(root2, "register main diag");

      const recMain = { schema: "pipeline.dispatch-record.v3", taskId: "TASK-BF-R1", agentType: "default", model: "gpt-5.6-luna", effort: "medium", rulesetSha: "a".repeat(40), dispatcher: "elephant", outcome: "completed", commits: [mainCandidate], candidateCommit: mainCandidate, resultSha256: "a".repeat(64), log: [{ phase: "implement", toolUseCount: 1 }], report: { text: "done", changedFiles: ["src/main.mjs"] }, criticRequired: { schema: "pipeline.critic-required-decision.v1", trigger: { schema: "pipeline.critic-trigger-input.v1", rigorLevel: 2, riskClass: "medium", riskFlag: false, diff: { mechanical: false, architecture: true, guardrails: false, security: false } }, appliedRow: "T1" } };
      writeFileSync(join(root2, "evidence/dispatch-record-TASK-BF-R1.json"), JSON.stringify(recMain));
      const r1Req = {
        preflightInput: { root: root2, base: genesisBase, candidate: mainCandidate, specPath, guardrailPaths: [], evidencePaths: [diagPath], priorCriticEvidencePath: null, courseContext: { featureId, registrationCommit: regCommit, acceptedReference: null, criterionLocator: null, deltaRequestPath: null } },
        taskId: "TASK-BF-R1", projectId: "pipeline", sessionId: "bf-r1", packetId: "1c".repeat(16), route: options(fx).route, verdict: verdict(),
      };
      assert.equal(admitSessionCriticReview(r1Req).status, "admitted");
      const r1Fin = finalizeSessionCriticReview(r1Req);
      assert.equal(r1Fin.status, "completed");
      git(root2, ["add", "-f", "--", ...r1Fin.lineage.commitPaths]);
      git(root2, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "commit r1 lineage"]);

      // Backfill dispatch record & diagnostic at genesisBase
      const recEarly = { ...recMain, taskId: "TASK-BF-EARLY", commits: [earlyCommit], candidateCommit: earlyCommit, report: { text: "early", changedFiles: ["src/early.mjs"] } };
      writeFileSync(join(root2, "evidence/dispatch-record-TASK-BF-EARLY.json"), JSON.stringify(recEarly));
      const bfDiagPath = "evidence/bf-verify.json";
      const { planVerifySelection } = await import("../lib/verify-selection.mjs");
      const genesisTree = git(root2, ["rev-parse", `${genesisBase}^{tree}`]);
      writeFileSync(join(root2, bfDiagPath), JSON.stringify({
        schema: "pipeline.verify-evidence.v0", commit: genesisBase, tree: genesisTree, exitCode: 0,
        steps: [{ name: "fixture-check", exitCode: 0 }],
        selection: planVerifySelection({ mode: "critic", candidateCommit: genesisBase, registeredSuiteIds: ["fixture-check"], policy: { schema: "pipeline.verify-selection.v1", baseline: ["fixture-check"], areas: [{ id: "all", paths: ["**"], suites: ["fixture-check"] }] } }),
      }));

      const bfPreflight = preflightCriticDispatchWithAdmitRequest({
        root: root2, base: recommendedBase, candidate: genesisBase, specPath, guardrailPaths: [], evidencePaths: [bfDiagPath], priorCriticEvidencePath: null, rangeGapBackfill: true,
      }, { env: {} });
      assert.equal(bfPreflight.status, "packet-ready");

      // Validate CLI request rules: rejects rangeGapBackfill: false on v1, rejects on v2
      const badV1 = structuredClone(bfPreflight.admitRequest);
      badV1.projectId = "pipeline"; badV1.sessionId = "bf-cli"; badV1.route = options(fx).route; badV1.verdictPath = "evidence/critic-verdict.json"; badV1.event = null;
      badV1.review.rangeGapBackfill = false;
      const badCli = runSessionCriticFinalizerCli(["admit", "--root", root2, "--request", writeScratchRequest({ root: root2 }, "bad-bf-v1.json", badV1)]);
      assert.equal(badCli.exitCode, 2);
      assert.equal(badCli.output.code, "SCF-REQUEST");

      // Admit via CLI -> succeeds without CGB-CONFLICT/CGB-TAKEOVER-COURSE, and idempotent replay succeeds
      const goodReq = structuredClone(badV1);
      goodReq.review.rangeGapBackfill = true;
      const reqRel = writeScratchRequest({ root: root2 }, "good-bf-v1.json", goodReq);
      const admit1 = runSessionCriticFinalizerCli(["admit", "--root", root2, "--request", reqRel]);
      assert.equal(admit1.exitCode, 0, JSON.stringify(admit1.output));
      assert.equal(admit1.output.status, "admitted");
      const admit2 = runSessionCriticFinalizerCli(["admit", "--root", root2, "--request", reqRel]);
      assert.equal(admit2.exitCode, 0, JSON.stringify(admit2.output));
      assert.equal(admit2.output.status, "already-admitted");

      // Finalize via CLI (with originStub through API or direct verdict) -> seals range-gap-backfill.json
      const fin = finalizeSessionCriticReview({
        preflightInput: { root: root2, base: recommendedBase, candidate: genesisBase, specPath, guardrailPaths: [], evidencePaths: [bfDiagPath], priorCriticEvidencePath: null, rangeGapBackfill: true },
        taskId: goodReq.taskId, projectId: "pipeline", sessionId: goodReq.sessionId, packetId: goodReq.packetId, route: options(fx).route, verdict: verdict(),
      });
      assert.equal(fin.status, "completed");
      const markerPath = join(root2, ".git", "agent-pipeline", "critic-packets", goodReq.packetId, "range-gap-backfill.json");
      assert.equal(existsSync(markerPath), true, "range-gap-backfill.json must be sealed on finalize");
      const marker = JSON.parse(readFileSync(markerPath, "utf8"));
      assert.equal(marker.schema, "pipeline.critic-range-gap-backfill-receipt.v1");
      assert.equal(marker.packetId, goodReq.packetId);
      assert.equal(marker.featureId, featureId);
      assert.equal(marker.genesisBase, genesisBase);
      assert.equal(marker.baseCommit, recommendedBase);
      assert.equal(marker.candidateCommit, genesisBase);
      assert.equal(marker.reviewPass, true);
      assert.equal(marker.receiptSha256, sha(canonicalJson(fin.receipt)));
    } finally { rmSync(root2, { recursive: true, force: true }); }
  } finally { cleanup(fx); }
});

test("C96-1: range-gap backfill admit + finalize end-to-end with HEAD-bound Verify evidence and dispatch record on genesisBase..HEAD", async () => {
  const fx = featureCourseFixture("bf-c96-course", ["bf-c96-w1", "bf-c96-w2"], "TASK-C96-BASE");
  const root2 = mkdtempSync(join(tmpdir(), "scf-backfill-c96-"));
  try {
    git(root2, ["init", "-q", "-b", "main"]);
    mkdirSync(join(root2, ".claude"), { recursive: true });
    mkdirSync(join(root2, "governance", "guidelines"), { recursive: true });
    mkdirSync(join(root2, "governance", "policies"), { recursive: true });
    mkdirSync(join(root2, "src"), { recursive: true });
    writeFileSync(join(root2, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\ngovernance:\n  guidelines_path: governance/guidelines\n  policies_path: governance/policies\n");
    writeFileSync(join(root2, "governance", "guidelines", "review.md"), "Review.\n");
    writeFileSync(join(root2, "governance", "policies", "checklist.md"), "- ok\n");
    writeFileSync(join(root2, ".gitignore"), "/evidence/\n");
    writeFileSync(join(root2, "src", "anchor.mjs"), "export const a = 0;\n");
    const recommendedBase = commit(root2, "init");

    writeFileSync(join(root2, "src", "early.mjs"), "export const e = 1;\n");
    commit(root2, "early product commit without own dispatch record");

    const featureId = "bf-c96-real", prefix = `specs/${featureId}`, specPath = `${prefix}/spec.md`, manifestPath = `${prefix}/lifecycle.json`, unitPath = `${prefix}/design/critic-review-unit.json`;
    mkdirSync(join(root2, prefix, "design"), { recursive: true });
    mkdirSync(join(root2, prefix, "evidence"), { recursive: true });
    writeFileSync(join(root2, specPath), "# BF C96\nAC-1: ok\n");
    writeFileSync(join(root2, unitPath), JSON.stringify({ schema: "pipeline.critic-review-unit.v1", kind: "feature-section", purpose: "BF C96", specPath, logicalWorkIds: ["bf-w1", "bf-w2"], criterionIds: ["AC-1"], deliveryBoundary: { mainRef: git(root2, ["symbolic-ref", "HEAD"]) }, singletonRationale: null }));
    const topo = [["prd", "prd.md", true, "mutable", "active"], ["acceptance", "acceptance.md", false, "mutable", "active"], ["result", "result.md", false, "mutable", "active"], ["candidate-evidence", "evidence/seed.json", false, "immutable", "retain"]].map(([klass, rel, authority, mutability, retention]) => {
      const p = `${prefix}/${rel}`;
      writeFileSync(join(root2, p), `${klass}\n`);
      return { class: klass, path: p, sha256: sha(readFileSync(join(root2, p))), authority, mutability, retention };
    });
    const manifest = { schema: "pipeline.feature-package.v1", feature: { id: featureId, rigor: 2 }, state: "approved", candidate: null, supersedes: null, artifacts: [
      { class: "spec", path: specPath, sha256: sha(readFileSync(join(root2, specPath))), authority: true, mutability: "mutable", retention: "active" },
      { class: "design", path: unitPath, sha256: sha(readFileSync(join(root2, unitPath))), authority: false, mutability: "immutable", retention: "retain" },
      ...topo,
    ] };
    writeFileSync(join(root2, manifestPath), JSON.stringify(manifest));
    const genesisBase = commit(root2, "feature pkg");

    writeFileSync(join(root2, "src", "main.mjs"), "export const m = 2;\n");
    const mainCandidate = commit(root2, "main product commit");
    const logPath = `${prefix}/evidence/t.log`, diagPath = `${prefix}/evidence/d.json`, capPath = "evidence/cap.log";
    const diag = produceCriticDiagnostic({ root: root2, candidate: mainCandidate, specPath, guardrailPaths: [".claude/pipeline.yaml", "governance/guidelines/review.md", "governance/policies/checklist.md"], command: [process.execPath, "-e", "process.exit(0)"], logPath: capPath });
    writeFileSync(join(root2, logPath), readFileSync(join(root2, capPath)));
    diag.targeted.log.path = logPath;
    writeFileSync(join(root2, diagPath), JSON.stringify(diag));
    for (const p of [logPath, diagPath]) manifest.artifacts.push({ class: "candidate-evidence", path: p, sha256: sha(readFileSync(join(root2, p))), authority: false, mutability: "immutable", retention: "retain" });
    writeFileSync(join(root2, manifestPath), JSON.stringify(manifest));
    const regCommit = commit(root2, "register main diag");

    const recMain = { schema: "pipeline.dispatch-record.v3", taskId: "TASK-BF-C96-R1", agentType: "default", model: "gpt-5.6-luna", effort: "medium", rulesetSha: "a".repeat(40), dispatcher: "elephant", outcome: "completed", commits: [mainCandidate], candidateCommit: mainCandidate, resultSha256: "a".repeat(64), log: [{ phase: "implement", toolUseCount: 1 }], report: { text: "done", changedFiles: ["src/main.mjs"] }, criticRequired: { schema: "pipeline.critic-required-decision.v1", trigger: { schema: "pipeline.critic-trigger-input.v1", rigorLevel: 2, riskClass: "medium", riskFlag: false, diff: { mechanical: false, architecture: true, guardrails: false, security: false } }, appliedRow: "T1" } };
    writeFileSync(join(root2, "evidence/dispatch-record-TASK-BF-C96-R1.json"), JSON.stringify(recMain));
    const r1Req = {
      preflightInput: { root: root2, base: genesisBase, candidate: mainCandidate, specPath, guardrailPaths: [], evidencePaths: [diagPath], priorCriticEvidencePath: null, courseContext: { featureId, registrationCommit: regCommit, acceptedReference: null, criterionLocator: null, deltaRequestPath: null } },
      taskId: "TASK-BF-C96-R1", projectId: "pipeline", sessionId: "bf-c96-r1", packetId: "2c".repeat(16), route: options(fx).route, verdict: verdict(),
    };
    assert.equal(admitSessionCriticReview(r1Req).status, "admitted");
    const r1Fin = finalizeSessionCriticReview(r1Req);
    assert.equal(r1Fin.status, "completed");
    git(root2, ["add", "-f", "--", ...r1Fin.lineage.commitPaths]);
    git(root2, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "commit r1 lineage"]);

    // Verify evidence bound to HEAD (descendant of genesisBase) and ONLY TASK-BF-C96-R1 (committed on genesisBase..HEAD)
    const headCommit = git(root2, ["rev-parse", "HEAD"]);
    const headTree = git(root2, ["rev-parse", `${headCommit}^{tree}`]);
    const headVerifyPath = "evidence/head-verify.json";
    const { planVerifySelection } = await import("../lib/verify-selection.mjs");
    writeFileSync(join(root2, headVerifyPath), JSON.stringify({
      schema: "pipeline.verify-evidence.v0", commit: headCommit, tree: headTree, exitCode: 0,
      steps: [{ name: "fixture-check", exitCode: 0 }],
      selection: planVerifySelection({ mode: "critic", candidateCommit: headCommit, registeredSuiteIds: ["fixture-check"], policy: { schema: "pipeline.verify-selection.v1", baseline: ["fixture-check"], areas: [{ id: "all", paths: ["**"], suites: ["fixture-check"] }] } }),
    }));

    const bfPreflight = preflightCriticDispatchWithAdmitRequest({
      root: root2, base: recommendedBase, candidate: genesisBase, specPath, guardrailPaths: [], evidencePaths: [headVerifyPath], priorCriticEvidencePath: null, rangeGapBackfill: true, taskId: "TASK-BF-C96-R1",
    }, { env: {} });
    assert.equal(bfPreflight.status, "packet-ready");

    const bfInput = {
      preflightInput: { root: root2, base: recommendedBase, candidate: genesisBase, specPath, guardrailPaths: [], evidencePaths: [headVerifyPath], priorCriticEvidencePath: null, rangeGapBackfill: true },
      taskId: "TASK-BF-C96-R1", projectId: "pipeline", sessionId: "bf-c96-session", packetId: bfPreflight.admitRequest.packetId, route: options(fx).route,
    };
    const admitted = admitSessionCriticReview(bfInput);
    assert.equal(admitted.status, "admitted");

    const fin = finalizeSessionCriticReview({ ...bfInput, verdict: verdict() });
    assert.equal(fin.status, "completed");
    const markerPath = join(root2, ".git", "agent-pipeline", "critic-packets", bfPreflight.admitRequest.packetId, "range-gap-backfill.json");
    assert.equal(existsSync(markerPath), true, "range-gap-backfill.json must be sealed on finalize");
    const marker = JSON.parse(readFileSync(markerPath, "utf8"));
    assert.equal(marker.schema, "pipeline.critic-range-gap-backfill-receipt.v1");
    assert.equal(marker.candidateCommit, genesisBase);
    assert.equal(marker.baseCommit, recommendedBase);
    assert.equal(marker.genesisBase, genesisBase);
    assert.equal(marker.reviewPass, true);
    assert.equal(marker.receiptSha256, sha(canonicalJson(fin.receipt)));
  } finally {
    rmSync(root2, { recursive: true, force: true });
    cleanup(fx);
  }
});

test("C102-W4-MODEL-OBS: exportCriticRoundFromJournal renders host-transcript observed model line only when sidecar exists and keeps receipt closed", () => {
  const fx = fixture();
  const fxObs = fixture();
  try {
    const packetNoObs = "5".repeat(32);
    assert.equal(finalizeSessionCriticReview(preadmitted(fx, { packetId: packetNoObs })).status, "completed");
    const outNoObs = `specs/alpha/evidence/critic/${packetNoObs}`;
    exportCriticRoundFromJournal({ root: fx.root, packetId: packetNoObs, outDir: outNoObs });
    const reportNoObs = readFileSync(join(fx.root, outNoObs, "report.md"), "utf8");
    assert.equal(reportNoObs.includes("Host-transcript observed model:"), false, "absent sidecar leaves report.md byte-identical");

    const packetObs = "6".repeat(32);
    assert.equal(finalizeSessionCriticReview(preadmitted(fxObs, { packetId: packetObs })).status, "completed");
    assert.equal(typeof criticSourceReturn.recordCriticObservedModel, "function");
    const controlRoot = join(fxObs.root, ".git", "agent-pipeline", "critic-packets");
    criticSourceReturn.recordCriticObservedModel({
      controlRoot,
      packetId: packetObs,
      models: ["gemini-4-neon-high"],
      nowMs: Date.now(),
    });
    const outObs = `specs/alpha/evidence/critic/${packetObs}`;
    exportCriticRoundFromJournal({ root: fxObs.root, packetId: packetObs, outDir: outObs });
    const reportObs = readFileSync(join(fxObs.root, outObs, "report.md"), "utf8");
    assert.ok(
      reportObs.includes("- Host-transcript observed model: gemini-4-neon-high (host-transcript-observed; not provider-attested)"),
      reportObs,
    );
    const receipt = JSON.parse(readFileSync(join(fxObs.root, outObs, "receipt.json"), "utf8"));
    assert.equal("observedModels" in receipt, false, "receipt.json schema stays closed");
    const index = JSON.parse(readFileSync(join(fxObs.root, outObs, "index.json"), "utf8"));
    assert.equal(index.reportSha256, sha(Buffer.from(reportObs, "utf8")));
  } finally { cleanup(fx); cleanup(fxObs); }
});

test("C102-W4-MODEL-OBS: runModelRoleBootstrap surfaces observationDetailCode and observationRepairHint on Antigravity observation failure", async () => {
  const routeSource = registeredFunctionalTaskRoutes();
  const agyRoute = routeSource.configuredRoutes.find((r) => r.runner === "antigravity");
  const rows = new Map();
  const store = {
    inspect: (id) => ({ ok: true, status: rows.has(id) ? "present" : "absent" }),
    read: (id) => ({ ok: rows.has(id), ...rows.get(id) }),
    latest: () => ({ ok: true, sessionId: null, receipts: [] }),
    persist: (v) => { rows.set(v.sessionId, v); return { ok: true }; },
  };
  const baseInput = {
    rootDir: "/repo",
    runner: "antigravity",
    env: {},
    hostHookSessionId: "agy-session-c102",
    familyInvocationEntry: { observeActivation: () => ({ ok: true, status: "inactive" }) },
    routeSource,
    readGitState: () => ({ candidateCommit: "b".repeat(40), commonDir: "/repo/.git" }),
    makeStore: () => store,
    collectObservations: ({ routeSource: scoped }) => collectModelRoleHostObservations({
      routeSource: scoped,
      observeAgy: () => observeAntigravityModels({ executableResult: { ok: false, status: "binary_missing" } }),
    }),
  };
  const policyMissing = await runModelRoleBootstrap({
    ...baseInput,
    readApprovedPolicy: () => ({ ok: false, code: "absent" }),
  });
  assert.equal(policyMissing.code, "MODEL-ROLE-BOOTSTRAP-POLICY-REQUIRED");
  assert.equal(policyMissing.observationCode, "MODEL-ROLE-HOST-OBSERVATION-UNAVAILABLE");
  assert.equal(policyMissing.observationDetailCode, "MODEL-ROLE-AGY-EXECUTABLE-UNAVAILABLE");
  assert.match(policyMissing.observationRepairHint ?? "", /trusted-tool-roots\.json/u);
  const cli = modelRoleBootstrapCliResult(policyMissing);
  assert.equal(cli.observationDetailCode, "MODEL-ROLE-AGY-EXECUTABLE-UNAVAILABLE");
  assert.match(cli.observationRepairHint ?? "", /trusted-tool-roots\.json/u);

  const policyPresent = await runModelRoleBootstrap({
    ...baseInput,
    readApprovedPolicy: () => ({
      ok: true,
      bundle: { schema: "pipeline.model-role-policy-bundle.v1" },
      approvedPolicies: [{
        runner: "antigravity",
        role: agyRoute.role,
        effort: agyRoute.effort,
        policy: { schema: "pipeline.model-role-policy.v1", runner: "antigravity", role: agyRoute.role,
          approved: [{ modelId: "gemini-4-neon-high", rank: 1, efforts: [agyRoute.effort], compatibilityEvidenceSha256: "a".repeat(64) }] },
      }],
    }),
  });
  assert.equal(policyPresent.code, "MODEL-ROLE-BOOTSTRAP-OBSERVATION-UNAVAILABLE");
  assert.equal(policyPresent.observationCode, "MODEL-ROLE-HOST-OBSERVATION-UNAVAILABLE");
  assert.equal(policyPresent.observationDetailCode, "MODEL-ROLE-AGY-EXECUTABLE-UNAVAILABLE");
  assert.match(policyPresent.observationRepairHint ?? "", /trusted-tool-roots\.json/u);
});

test("AGY-03a: bootstrap-abort returns do not issue source-return.json or lock retry while real FAIL verdicts still issue", async () => {
  const { isBootstrapAbortReturn, issueCriticSourceReturnFromMessage } = await import("../lib/critic-source-return.mjs");
  const { PACKET_SCHEMA, SESSION_PACKET_BINDING_SCHEMA, bindingsFor, canonicalJson: packetCanonicalJson, recordBody, sha256: packetSha256 } = await import("../lib/critic-packet-preflight-read.mjs");
  assert.equal(typeof isBootstrapAbortReturn, "function");

  function openAgyPacketFixture() {
    const root = mkdtempSync(join(tmpdir(), "agy03a-"));
    git(root, ["init", "-q", "-b", "main"]);
    const commonDir = join(root, ".git");
    const apDir = join(commonDir, "agent-pipeline");
    const controlRoot = join(apDir, "critic-packets");
    const packetId = "9".repeat(32);
    const packetDir = join(controlRoot, packetId);
    mkdirSync(packetDir, { recursive: true, mode: 0o700 });
    chmodSync(apDir, 0o700);
    chmodSync(controlRoot, 0o700);
    chmodSync(packetDir, 0o700);
    const packet = {
      schema: PACKET_SCHEMA,
      packetId,
      diffPaths: [],
      governance: {},
      route: { runner: "antigravity", adapter: "session-functional-equivalent" },
      request: {
        sessionBinding: {
          schema: SESSION_PACKET_BINDING_SCHEMA,
          sessionId: "session-agy03a",
          preflightSha256: "a".repeat(64),
          assurance: "functional-equivalent-read-only; OS isolation not asserted",
          freshContext: true,
          historyInherited: false,
          mayDelegate: false,
        },
      },
    };
    packet.bindings = bindingsFor(packet);
    const packetDigest = packetSha256(packetCanonicalJson(packet));
    const put = (name, value) => writeFileSync(join(packetDir, name), packetCanonicalJson(value), { mode: 0o600 });
    put("packet.json", packet);
    put("state.json", recordBody(packet, 2, "0".repeat(64), "claimed", {}, new Date().toISOString()));
    put("claim.json", { packetDigest, timestamp: new Date().toISOString() });
    put("session-admission.json", { packetId, packetDigest, sessionId: "session-agy03a" });
    return { root, commonDir, packetId, packetDir };
  }

  // 1. Plain bootstrap-abort on Antigravity: no source-return.json, no refusal, retry PASS succeeds
  const fx1 = openAgyPacketFixture();
  try {
    const abortRes = issueCriticSourceReturnFromMessage({
      commonDir: fx1.commonDir,
      runner: "antigravity",
      text: "Bootstrap failure: preflight timed out before reading diff.",
      child: "agy-child-1",
      stepIdx: 1,
    });
    assert.equal(abortRes.status, "bootstrap-abort-not-issued");
    assert.equal(abortRes.refuse, undefined);
    assert.equal(existsSync(join(fx1.packetDir, "source-return.json")), false);

    const retryPass = issueCriticSourceReturnFromMessage({
      commonDir: fx1.commonDir,
      runner: "antigravity",
      text: `Done.\n\n\`\`\`json\n${JSON.stringify({ findings: [], deliberately_not_flagged: ["scope"], trajectory_verdict: "consistent", trajectory_evidence: "verified diff", briefing_violations: [], pass: true })}\n\`\`\`\n`,
      child: "agy-child-2",
      stepIdx: 1,
    });
    assert.equal(retryPass.status, "issued");
    assert.equal(existsSync(join(fx1.packetDir, "source-return.json")), true);
  } finally { rmSync(fx1.root, { recursive: true, force: true }); }

  // 2. Dummy-JSON bootstrap-abort on Antigravity + SubagentStop: no source-return.json, retry PASS succeeds
  const fx2 = openAgyPacketFixture();
  try {
    const dummyVerdict = {
      findings: [],
      deliberately_not_flagged: [],
      trajectory_verdict: "not verifiable",
      trajectory_evidence: "Bootstrap failure: preflight aborted before inspection",
      briefing_violations: [],
      pass: false,
    };
    const dummyAbort = issueCriticSourceReturnFromMessage({
      commonDir: fx2.commonDir,
      runner: "antigravity",
      text: `\`\`\`json\n${JSON.stringify(dummyVerdict)}\n\`\`\`\n`,
      child: "agy-child-dummy",
      stepIdx: 1,
    });
    assert.equal(dummyAbort.status, "bootstrap-abort-not-issued");
    assert.equal(existsSync(join(fx2.packetDir, "source-return.json")), false);

    const stopAbort = issueCriticSourceReturn({
      commonDir: fx2.commonDir,
      runner: "claude",
      input: {
        hook_event_name: "SubagentStop",
        agent_type: "critic",
        agent_id: "claude-child-abort",
        last_assistant_message: "Bootstrap failure: preflight unavailable",
      },
    });
    assert.equal(stopAbort.status, "bootstrap-abort-not-issued");
    assert.equal(existsSync(join(fx2.packetDir, "source-return.json")), false);

    const retryPass = issueCriticSourceReturnFromMessage({
      commonDir: fx2.commonDir,
      runner: "antigravity",
      text: `\`\`\`json\n${JSON.stringify({ findings: [], deliberately_not_flagged: ["scope"], trajectory_verdict: "consistent", trajectory_evidence: "verified diff", briefing_violations: [], pass: true })}\n\`\`\`\n`,
      child: "agy-child-retry",
      stepIdx: 1,
    });
    assert.equal(retryPass.status, "issued");
    assert.equal(existsSync(join(fx2.packetDir, "source-return.json")), true);
  } finally { rmSync(fx2.root, { recursive: true, force: true }); }

  // 3. Real non-bootstrap FAIL verdict still issues source-return.json
  const fx3 = openAgyPacketFixture();
  try {
    const realFail = {
      findings: [{ gap: "missing check", risk: "regression", severity: "major", evidence: "a.mjs:1", spec_ref: "AC-1" }],
      deliberately_not_flagged: ["style"],
      trajectory_verdict: "consistent",
      trajectory_evidence: "inspected diff",
      briefing_violations: [],
      pass: false,
    };
    const res = issueCriticSourceReturnFromMessage({
      commonDir: fx3.commonDir,
      runner: "antigravity",
      text: `\`\`\`json\n${JSON.stringify(realFail)}\n\`\`\`\n`,
      child: "agy-child-fail",
      stepIdx: 1,
    });
    assert.equal(res.status, "issued");
    assert.equal(existsSync(join(fx3.packetDir, "source-return.json")), true);
  } finally { rmSync(fx3.root, { recursive: true, force: true }); }
});

test("C107-B2: CLI finalize reads verified private Source-return sidecar when verdictPath is absent on disk, still reads on-disk verdictPath when present, rejects invalid sidecars/escaping verdictPath, and updates issued message", async () => {
  const { criticSourceReturnMessage } = await import("../hooks/native-goldfish-host.mjs");
  const { CRITIC_SOURCE_RETURN_VERDICT_FILE, issueCriticSourceReturnFromMessage } = criticSourceReturn;
  const packetId = "6".repeat(32);

  // 1. SubagentStop issued message names critic-round close / session-critic-finalizer.mjs finalize reading directly from private control area (do not hand-write verdict.json).
  const msg = criticSourceReturnMessage({ status: "issued", packetId });
  assert.ok(msg.includes("Critic Source return issued for packet"), msg);
  assert.ok(/critic-round close|session-critic-finalizer\.mjs finalize/u.test(msg), msg);
  assert.match(msg, /do not hand-write verdict\.json/u);
  assert.equal(msg.includes("when the verdict file is the returned JSON verbatim"), false, msg);

  // 2. Absent verdictPath on disk + verified Source return + sidecar -> finalizes source-issued-origin directly.
  const fx = fixture();
  try {
    const admitted = admitViaCli(fx);
    assert.equal(existsSync(join(fx.root, "evidence", "critic-verdict.json")), false);
    const issued = issueCriticSourceReturn({ commonDir: join(fx.root, ".git"), runner: "codex", input: stopInput(criticReturn()) });
    assert.equal(issued.status, "issued", JSON.stringify(issued));
    assert.equal(existsSync(join(admitted.controlRoot, admitted.packetId, CRITIC_SOURCE_RETURN_VERDICT_FILE)), true);
    const result = runSessionCriticFinalizerCli(["finalize", "--root", fx.root, "--request", admitted.requestPath]);
    assert.equal(result.exitCode, 0, JSON.stringify(result.output));
    assert.equal(result.output.status, "completed");
    assert.equal(result.output.independence, "source-issued-origin");
    assert.equal(result.output.origin, "source");
    assert.equal(result.output.receipt.verdictSha256, verdictDigest(verdict()));
  } finally { cleanup(fx); }

  // 3. On-disk verdictPath still takes precedence when present, so a forged/mismatched verdict file still rejects SCF-ORIGINAL-SOURCE-BINDING.
  const fxPresent = fixture();
  try {
    const admitted = admitViaCli(fxPresent);
    assert.equal(issueCriticSourceReturn({ commonDir: join(fxPresent.root, ".git"), runner: "codex", input: stopInput(criticReturn()) }).status, "issued");
    writeFileSync(join(fxPresent.root, "evidence", "critic-verdict.json"), `${JSON.stringify(verdict({ deliberately_not_flagged: ["forged"] }))}\n`);
    const result = runSessionCriticFinalizerCli(["finalize", "--root", fxPresent.root, "--request", admitted.requestPath]);
    assert.equal(result.exitCode, 2);
    assert.equal(result.output.code, ORIGIN_BINDING);
  } finally { cleanup(fxPresent); }

  // 4. Absent verdictPath with missing source-return, missing sidecar, mismatched sidecar digest, non-object sidecar, or symlinked sidecar fails SCF-VERDICT-FILE naming critic-round close.
  const fxNoRecord = fixture();
  try {
    const admitted = admitViaCli(fxNoRecord);
    const result = runSessionCriticFinalizerCli(["finalize", "--root", fxNoRecord.root, "--request", admitted.requestPath]);
    assert.equal(result.exitCode, 2);
    assert.equal(result.output.code, "SCF-VERDICT-FILE");
    assert.match(result.output.detail ?? "", /critic-round close/u);
  } finally { cleanup(fxNoRecord); }

  for (const mode of ["missing", "mismatch", "non-object", "symlink"]) {
    const fxBad = fixture();
    try {
      const admitted = admitViaCli(fxBad);
      assert.equal(issueCriticSourceReturn({ commonDir: join(fxBad.root, ".git"), runner: "codex", input: stopInput(criticReturn()) }).status, "issued");
      const sidecarPath = join(admitted.controlRoot, admitted.packetId, CRITIC_SOURCE_RETURN_VERDICT_FILE);
      if (mode === "missing") rmSync(sidecarPath);
      else if (mode === "mismatch") writeFileSync(sidecarPath, `${JSON.stringify(verdict({ deliberately_not_flagged: ["tampered"] }))}\n`);
      else if (mode === "non-object") writeFileSync(sidecarPath, "[]\n");
      else if (mode === "symlink") {
        const outside = join(fxBad.root, "evidence", "outside-sidecar.json");
        writeFileSync(outside, `${JSON.stringify(verdict())}\n`);
        rmSync(sidecarPath);
        symlinkSync(outside, sidecarPath);
      }
      const result = runSessionCriticFinalizerCli(["finalize", "--root", fxBad.root, "--request", admitted.requestPath]);
      assert.equal(result.exitCode, 2, mode);
      assert.equal(result.output.code, "SCF-VERDICT-FILE", mode);
      assert.match(result.output.detail ?? "", /critic-round close/u, mode);
    } finally { cleanup(fxBad); }
  }

  // 5. Escaping/absolute/symlink verdictPath fails SCF-VERDICT-FILE even when a valid private sidecar exists.
  for (const badVerdictPath of ["../escape-verdict.json", "/tmp/abs-verdict.json", "evidence/sym-dir/verdict.json"]) {
    const fxEscape = fixture();
    try {
      const req = cliBatchRequest(fxEscape, { verdictPath: badVerdictPath });
      const requestPath = writeScratchRequest(fxEscape, "escape-request.json", req);
      assert.equal(runSessionCriticFinalizerCli(["admit", "--root", fxEscape.root, "--request", requestPath]).exitCode, 0);
      assert.equal(issueCriticSourceReturn({ commonDir: join(fxEscape.root, ".git"), runner: "codex", input: stopInput(criticReturn()) }).status, "issued");
      if (badVerdictPath === "evidence/sym-dir/verdict.json") {
        const externalDir = mkdtempSync(join(tmpdir(), "c107-symdir-"));
        try {
          symlinkSync(externalDir, join(fxEscape.root, "evidence", "sym-dir"));
          const res = runSessionCriticFinalizerCli(["finalize", "--root", fxEscape.root, "--request", requestPath]);
          assert.equal(res.exitCode, 2, badVerdictPath);
          assert.equal(res.output.code, "SCF-VERDICT-FILE", badVerdictPath);
        } finally { rmSync(externalDir, { recursive: true, force: true }); }
      } else {
        const res = runSessionCriticFinalizerCli(["finalize", "--root", fxEscape.root, "--request", requestPath]);
        assert.equal(res.exitCode, 2, badVerdictPath);
        assert.equal(res.output.code, "SCF-VERDICT-FILE", badVerdictPath);
      }
    } finally { cleanup(fxEscape); }
  }
});

test("C112 (CX111-2a): issueCriticSourceReturn refuses non-split pass:false with empty findings[] as contradictory-verdict without consuming the packet", () => {
  const fx = fixture();
  try {
    const req = cliBatchRequest(fx);
    const requestPath = writeScratchRequest(fx, "empty-fail-req.json", req);
    assert.equal(runSessionCriticFinalizerCli(["admit", "--root", fx.root, "--request", requestPath]).exitCode, 0);
    const badVerdict = { ...verdict(), pass: false, findings: [], briefing_violations: [], trajectory_verdict: "consistent" };
    const out = issueCriticSourceReturn({ commonDir: join(fx.root, ".git"), runner: "codex", input: stopInput(criticReturn(badVerdict)) });
    assert.equal(out.status, "contradictory-verdict");
    assert.match(out.reason ?? "", /pass: false with zero findings/u);
    const good = issueCriticSourceReturn({ commonDir: join(fx.root, ".git"), runner: "codex", input: stopInput(criticReturn(verdict())) });
    assert.equal(good.status, "issued");
  } finally { cleanup(fx); }
});

test("C114 P1-C: Claude Critic forwardedIntent parent attachment is detected metadata-only into host-contamination.json and surfaced in journal report.md while clean transcripts stay silent", async () => {
  const csr = await import("../lib/critic-source-return.mjs");
  const { exportCriticRoundFromJournal } = await import("./session-critic-finalizer.mjs");
  const fx = fixture();
  const sessionRoot = mkdtempSync(join(tmpdir(), "c114-claude-contam-"));
  try {
    const req = cliBatchRequest(fx, { route: { ...cliBatchRequest(fx).route, runner: "claude", provider: "anthropic" } });
    const requestPath = writeScratchRequest(fx, "contam-req.json", req);
    assert.equal(runSessionCriticFinalizerCli(["admit", "--root", fx.root, "--request", requestPath]).exitCode, 0);
    const parentTranscript = join(sessionRoot, "sess-1.jsonl");
    const subagentsDir = join(sessionRoot, "sess-1", "subagents");
    mkdirSync(subagentsDir, { recursive: true });
    const secretPrompt = "PRIVATE-PARENT-PROMPT-MUST-NOT-LEAK";
    const childTranscript = join(subagentsDir, "agent-critic1.jsonl");
    writeFileSync(childTranscript, [
      JSON.stringify({ type: "attachment", attachment: { type: "queued_command", prompt: secretPrompt, forwardedIntent: { lineage: "lin-1", source: "typed" } } }),
      JSON.stringify({ type: "attachment", attachment: { type: "queued_command", prompt: "second turn", forwardedIntent: { lineage: "lin-2", source: "typed" } } }),
      JSON.stringify({ type: "user", message: { role: "user", content: "Briefing" } }),
    ].join("\n") + "\n");
    const issued = issueCriticSourceReturn({
      commonDir: join(fx.root, ".git"),
      runner: "claude",
      input: stopInput(criticReturn(verdict()), { agent_id: "critic1", transcript_path: parentTranscript }),
    });
    assert.equal(issued.status, "issued");
    const controlRoot = join(fx.root, ".git", "agent-pipeline", "critic-packets");
    const sidecarPath = join(controlRoot, issued.packetId, csr.CRITIC_HOST_CONTAMINATION_FILE);
    assert.equal(existsSync(sidecarPath), true, "host-contamination.json must be written");
    const rawSidecar = readFileSync(sidecarPath, "utf8");
    assert.equal(rawSidecar.includes(secretPrompt), false, "sidecar must be metadata-only and never leak parent prompt prose");
    const parsed = csr.readCriticHostContamination({ controlRoot, packetId: issued.packetId });
    assert.equal(parsed?.kind, "forwardedIntent");
    assert.equal(parsed?.count, 2);
    assert.equal(runSessionCriticFinalizerCli(["finalize", "--root", fx.root, "--request", requestPath]).exitCode, 0);
    const outDir = `specs/feat-contam/evidence/critic/${issued.packetId}`;
    const exported = exportCriticRoundFromJournal({ root: fx.root, packetId: issued.packetId, outDir });
    assert.equal(exported.status, "exported");
    const reportMd = readFileSync(join(fx.root, outDir, "report.md"), "utf8");
    assert.match(reportMd, /^- Host context caveat: Claude host auto-injected parent user message\(s\) via forwardedIntent \(2 attachment\(s\);/mu);
    assert.equal(reportMd.includes(secretPrompt), false, "report.md must never include parent prompt prose");

    // Clean transcript without forwardedIntent stays silent (returns null) and symlink is rejected.
    const cleanFile = join(subagentsDir, "agent-clean1.jsonl");
    writeFileSync(cleanFile, `${JSON.stringify({ type: "user", message: { role: "user", content: "Clean briefing" } })}\n`);
    assert.equal(csr.observeClaudeChildHostContamination({ agent_id: "clean1", transcript_path: parentTranscript }), null);
    const symFile = join(subagentsDir, "agent-sym1.jsonl");
    symlinkSync(childTranscript, symFile);
    assert.equal(csr.observeClaudeChildHostContamination({ agent_id: "sym1", transcript_path: parentTranscript }), null, "symlinked child transcript must be rejected");
  } finally {
    cleanup(fx);
    rmSync(sessionRoot, { recursive: true, force: true });
  }
});
