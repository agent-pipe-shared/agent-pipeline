#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PROPERTY_CLASSES } from "./architecture-fitness.mjs";
import { collectRigorJournalEntry } from "../lib/rigor-lifecycle.mjs";
import test from "node:test";

import { VerifyEvidenceError, VERIFY_EVIDENCE_SCHEMA, produceVerifyEvidence } from "./verify-evidence-producer.mjs";
import { deriveGateEvidence } from "./publication-gate-evidence.mjs";
import { VERIFY_EVIDENCE_DEFAULT_PATH } from "../lib/verify-evidence-path.mjs";
import { assertConsumerVerifyAdapter, prepareConsumerVerify, CONSUMER_VERIFY_ADAPTER_PATH } from "../lib/consumer-verify.mjs";
import { verifySuiteArtifactName } from "./verify-journal.mjs";
import { createPublicVerifyRunEvidence } from "../lib/verify-resume.mjs";
import { verifyEvidenceSatisfiesBoundary } from "../lib/verify-selection.mjs";
import { retryGovernanceVerificationAction } from "../lib/governance-verification-action.mjs";
import { isSuccessfulSpawn } from "../lib/successful-spawn.mjs";
import { admitSessionCriticReview, finalizeSessionCriticReview } from "./session-critic-finalizer.mjs";
import { canonicalJson, readConsumedCandidateReceipt, readConsumedCandidateResult, sha256 } from "./critic-packet-preflight.mjs";
import { residualFindingId } from "../lib/critic-verify-lifecycle.mjs";
import { writeResidualAcceptanceRecord } from "../lib/critic-verify-readiness.mjs";
import { criticalProofWaiverFor } from "../lib/critical-human-proof-policy.mjs";
import { checkCurrentCriticBoundVerify } from "./check-critic-bound-verify.mjs";
import { preflightCriticDispatch } from "./critic-dispatch-preflight.mjs";
import { registerGenericCriticBatch } from "../lib/critic-generic-batch.mjs";
import { planCommitNpmInvocation, prepareCommitWorktreeDependencies } from "../lib/commit-worktree-dependencies.mjs";
import { buildRootProjectCalibrationIdentity, readProjectCalibrationIdentity } from "../lib/project-calibration-identity.mjs";

function run(executable, args, options = {}) {
  const result = spawnSync(executable, args, { encoding: "utf8", ...options });
  assert.equal(isSuccessfulSpawn(result), true, result.stderr);
  return String(result.stdout ?? "");
}
function git(root, args) { return run("git", ["-C", root, ...args]).trim(); }

/** A minimal committed project: calibration naming `verify`, one commit, clean tree. */
function fixture(verifyCommand) {
  const root = mkdtempSync(join(tmpdir(), "verify-evidence-producer-"));
  mkdirSync(join(root, ".claude"), { recursive: true });
  // Fixture restatement (QG-04, bounded; PO decision 2026-10-23 "S4 follows R1", AC-232): an aliased
  // identity is now refused, so the fixture project is named like its root. No assertion changed.
  const identity = buildRootProjectCalibrationIdentity({ rootDir: root });
  const projectIdentity = { schema: identity.schema, kind: identity.kind, rootSha256: identity.rootSha256 };
  writeFileSync(join(root, ".claude", "pipeline.json"), `${JSON.stringify({ project: basename(root), projectIdentity, verify: verifyCommand }, null, 2)}\n`);
  writeFileSync(join(root, "README.md"), "# Fixture\n");
  writeFileSync(join(root, ".gitignore"), "/evidence/\n");
  prepareConsumerVerify({ rootDir: root });
  git(root, ["init", "-q", "--initial-branch=main"]);
  git(root, ["add", "."]);
  git(root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "initial"]);
  return root;
}
async function withFixture(verifyCommand, run) {
  const root = fixture(verifyCommand);
  try { await run(root); } finally { rmSync(root, { recursive: true, force: true }); }
}
function activeSessionDescriptors(root) {
  const directory = join(root, ".git", "agent-pipeline", "session-descriptors", "active");
  return existsSync(directory) ? readdirSync(directory).sort() : [];
}
async function completedCriticPacket(root, { packetId = "a".repeat(32), verdict = null, featureId = null } = {}) {
  mkdirSync(join(root, "specs"), { recursive: true });
  // A session Critic over no registered course needs a generic batch over a review unit committed at the base.
  writeFileSync(join(root, "specs", "spec.md"), "# Review fixture\nAC-1 AC-2\n");
  writeFileSync(join(root, "specs", "review-unit.json"), JSON.stringify({
    schema: "pipeline.critic-review-unit.v1", kind: "related-fixes", purpose: "Verify evidence producer fixture delivery",
    specPath: "specs/spec.md", logicalWorkIds: ["AC-1", "AC-2"], criterionIds: ["AC-1", "AC-2"],
    deliveryBoundary: { mainRef: "refs/heads/main" }, singletonRationale: null,
  }));
  git(root, ["add", "specs/spec.md", "specs/review-unit.json"]);
  git(root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "critic review unit base"]);
  writeFileSync(join(root, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\n");
  writeFileSync(join(root, "specs", "spec.md"), "# Review fixture\nAC-1 AC-2\nchanged\n");
  if (featureId !== null) {
    mkdirSync(join(root, "specs", featureId, "evidence"), { recursive: true });
    writeFileSync(join(root, "specs", featureId, "lifecycle.json"), `${JSON.stringify({
      schema: "pipeline.feature-package.v1", feature: { id: featureId, rigor: 1 },
      state: "approved", artifacts: [],
    })}\n`);
  }
  git(root, ["add", ".claude/pipeline.yaml", "specs/spec.md", ...(featureId === null ? [] : [`specs/${featureId}/lifecycle.json`])]);
  git(root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "critic candidate"]);
  const candidate = git(root, ["rev-parse", "HEAD"]);
  const base = git(root, ["rev-parse", "HEAD^1"]);
  await produceVerifyEvidence({ rootDir: root, outPath: "evidence/critic-candidate.json", mode: "critic", base });
  writeFileSync(join(root, "evidence", "dispatch-record-release-verify.json"), JSON.stringify({
    schema: "pipeline.dispatch-record.v3",
    taskId: "release-verify",
    agentType: "default",
    model: "gpt-5.6-luna",
    effort: "medium",
    rulesetSha: "b7797309cf6abe175fd52b0a8749d82b43714ea0",
    dispatcher: "elephant",
    outcome: "completed",
    commits: [candidate],
    candidateCommit: candidate,
    resultSha256: "a".repeat(64),
    log: [],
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
  }, null, 2));
  const review = {
    preflightInput: { root, base, candidate, specPath: "specs/spec.md", guardrailPaths: [".claude/pipeline.yaml"], evidencePaths: ["evidence/critic-candidate.json"], priorCriticEvidencePath: null },
    taskId: "release-verify", projectId: "fixture", sessionId: "release-review-1", packetId,
    route: { routeId: "session-critic", runner: "codex", adapter: "session-functional-equivalent", provider: "openai", modelTier: "higher-capability", effortTier: "xhigh" },
    verdict: verdict ?? { findings: [], deliberately_not_flagged: ["fixture"], trajectory_verdict: "consistent", trajectory_evidence: "fixture evidence", briefing_violations: [], pass: true },
  };
  const controlRoot = join(root, ".git", "agent-pipeline", "critic-packets");
  mkdirSync(controlRoot, { recursive: true, mode: 0o700 });
  chmodSync(join(root, ".git", "agent-pipeline"), 0o700);
  chmodSync(controlRoot, 0o700);
  const batch = registerGenericCriticBatch({ repoRoot: root, controlRoot, declaration: {
    taskId: "release-verify", baseCommit: base, candidateCommit: candidate, logicalWorkIds: ["AC-1", "AC-2"],
    specPath: "specs/spec.md", guardrailPaths: [".claude/pipeline.yaml"], signedQualityImportAnchor: null, reviewUnitPath: "specs/review-unit.json" } });
  review.genericBatchRef = { ...batch.batchRef, memberSha256: batch.memberSha256 };
  admitSessionCriticReview(review);
  // No runner issues a Source return record yet (SCF-ORIGINAL-SOURCE-UNAVAILABLE); this fixture asks for the
  // visibly weaker caller-authored classification explicitly, as the finalizer's own option allows.
  const final = finalizeSessionCriticReview({ ...review, allowCallerAuthoredFallback: true });
  const observed = readConsumedCandidateReceipt({ controlRoot: join(root, ".git", "agent-pipeline", "critic-packets"), packetId });
  assert.equal(observed.receipt.packetId, packetId);
  return { packetId, candidate, final };
}

test("candidate Verify carries a consumed Critic only over exact registered evidence commits", async () => {
  await withFixture('node -e "process.exit(0)"', async (root) => {
    const featureId = "carry-feature";
    const reviewed = await completedCriticPacket(root, { featureId });
    const evidencePath = `specs/${featureId}/evidence/review.json`;
    const evidenceBytes = `${JSON.stringify({ schema: "fixture.review.v1", verdict: "pass" })}\n`;
    writeFileSync(join(root, evidencePath), evidenceBytes);
    writeFileSync(join(root, "specs", featureId, "lifecycle.json"), `${JSON.stringify({
      schema: "pipeline.feature-package.v1", feature: { id: featureId, rigor: 1 },
      state: "approved", artifacts: [{ class: "candidate-evidence", path: evidencePath,
        sha256: createHash("sha256").update(evidenceBytes).digest("hex"),
        authority: false, mutability: "immutable", retention: "retain" }],
    })}\n`);
    git(root, ["add", `specs/${featureId}`]);
    git(root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid",
      "commit", "-qm", "register review evidence"]);
    const target = git(root, ["rev-parse", "HEAD"]);
    const result = await produceVerifyEvidence({ rootDir: root, mode: "candidate",
      criticPacketId: reviewed.packetId, criticEvidenceFeatureId: featureId });
    assert.equal(result.status, "passed");
    assert.equal(result.evidence.candidate.commit, target);
    assert.equal(result.criticLifecycle.receipt.schema, "pipeline.critic-verify-lifecycle-receipt.v2");
    assert.equal(result.criticLifecycle.receipt.carryForward.proof.reviewedCandidate.commit, reviewed.candidate);
    const ready = checkCurrentCriticBoundVerify(root);
    assert.equal(ready.ok, true, JSON.stringify({ code: ready.code,
      candidate: ready.candidate, evidence: {
        schema: result.evidence.schema, commit: result.evidence.commit,
        tree: result.evidence.tree, candidate: result.evidence.candidate,
        exitCode: result.evidence.exitCode, terminalStatus: result.evidence.verifyRun?.status,
        terminalSha256: result.evidence.verifyRun?.terminalSha256,
      } }));
    assert.equal(ready.receiptId, result.criticLifecycle.receipt.id);
    writeFileSync(join(root, "README.md"), "# Changed after review\n");
    git(root, ["add", "README.md"]);
    git(root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid",
      "commit", "-qm", "change source after review"]);
    assert.equal(checkCurrentCriticBoundVerify(root).ok, false);
    await assert.rejects(() => produceVerifyEvidence({ rootDir: root, mode: "candidate",
      criticPacketId: reviewed.packetId, criticEvidenceFeatureId: featureId }),
    error => error.code === "VEP-CVL-CARRY-CONTENT-CHANGED");
  });
});

test("a passing verify produces a consumable artifact bound to the exact commit and tree", async () => {
  await withFixture('node -e "process.exit(0)"', async (root) => {
    const result = await produceVerifyEvidence({ rootDir: root, outPath: "evidence/verify.json" });
    assert.equal(result.status, "passed");
    const commit = git(root, ["rev-parse", "HEAD"]);
    const tree = git(root, ["rev-parse", "HEAD^{tree}"]);
    assert.equal(result.evidence.schema, VERIFY_EVIDENCE_SCHEMA);
    assert.equal(result.evidence.commit, commit);
    assert.equal(result.evidence.tree, tree);
    assert.equal(result.evidence.candidate.commit, commit);
    assert.equal(result.evidence.candidate.tree, tree);
    assert.equal(result.evidence.exitCode, 0);
    assert.deepEqual(result.evidence.verifyRun, createPublicVerifyRunEvidence({
      ...result.evidence.verifyRun,
      resumePlanSha256: JSON.parse(readFileSync(join(root, ".git/agent-pipeline/verify/runs", result.evidence.verifyRun.runId, "resume-plan.json"), "utf8")).planSha256,
      // Restated in place (QG-04, G20-25): the standard baseline gained the "baseline-security" suite, so one more suite is registered and
      // receipted (5 -> 6); nothing is weakened, the exact suite list below pins the new member.
      // Restated again in place (QG-04, G20-36): the standard baseline gained "baseline-architecture" (6 -> 7).
      registeredSuiteCount: 7, terminalReceiptCount: 7, terminalStatus: "passed",
      receiptReuse: "allowed",
    }));
    assert.deepEqual(result.evidence.steps.map(({ name, exitCode }) => ({ name, exitCode })), ["baseline-calibration", "baseline-manifest", "baseline-repository", "baseline-verify-contract", "baseline-architecture", "baseline-security", "configured-verify"].map((name) => ({ name, exitCode: 0 })));
    assert.equal(result.evidence.coverage, "project-calibrated");
    assert.equal(result.evidence.selection.mode, "candidate");
    const onDisk = JSON.parse(readFileSync(join(root, "evidence", "verify.json"), "utf8"));
    assert.deepEqual(onDisk, result.evidence);
    assert.deepEqual(activeSessionDescriptors(root), [], "a completed Verify must retire its private session descriptor");
  });
});

// G20-36 (AC-108): the normal Verify measures the implemented modules against the architecture map, not only at set-phase.
const architectureConcept = (id, owned, allowed) => `---\ntype: Governed Module\nid: ${id}\nresponsibility: ${id} module\nnonResponsibilities: []\nownedPaths:\n  - ${owned}\nallowedDependencies:${allowed.length ? `\n${allowed.map((value) => `  - ${value}`).join("\n")}` : " []"}\npublicContracts: []\nauthorityEffects: []\nverificationEntryPoints: []\nadrReferences: []\n---\n\n# ${id}\n`;
function commitArchitecture(root, allowed) {
  const files = { "architecture/map/index.md": "# Map\n", "architecture/map/app.md": architectureConcept("app", "src/app/**", allowed),
    "architecture/map/lib.md": architectureConcept("lib", "src/lib/**", []),
    "src/app/main.mjs": 'import { x } from "../lib/x.mjs";\nexport const y = x;\n', "src/lib/x.mjs": "export const x = 1;\n" };
  for (const [name, text] of Object.entries(files)) { mkdirSync(join(root, name, ".."), { recursive: true }); writeFileSync(join(root, name), text); }
  git(root, ["add", "."]);
  git(root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "implement against the map"]);
}
const suiteLog = (root, runId, suite) => readFileSync(join(root, ".git/agent-pipeline/verify/runs", runId, "logs", `${verifySuiteArtifactName(suite)}.log`), "utf8");

test("G20-36 the normal Verify reports a module that imports across a forbidden boundary with module and file, and the observation budgets", async () => {
  await withFixture('node -e "process.exit(0)"', async (root) => {
    commitArchitecture(root, []);
    await assert.rejects(() => produceVerifyEvidence({ rootDir: root }),
      (error) => error.code === "VEP-VERIFY-FAILED" && /"suite":"baseline-architecture","exitCode":1/u.test(error.message));
    assert.equal(existsSync(join(root, VERIFY_EVIDENCE_DEFAULT_PATH)), false, "a boundary finding leaves no Verify evidence");
    const runs = join(root, ".git/agent-pipeline/verify/runs");
    const failedLog = suiteLog(root, readdirSync(runs)[0], "baseline-architecture");
    assert.match(failedLog, /\[forbidden-dependency\] module app imports src\/lib\/x\.mjs of module lib/u);
    assert.match(failedLog, /architecture-boundary-check\.mjs --root \. --write-policy/u, "the refusal names the runnable repair");
    // The repair: declare the dependency in the map; the same Verify then passes and carries the measurement.
    writeFileSync(join(root, "architecture/map/app.md"), architectureConcept("app", "src/app/**", ["lib"]));
    git(root, ["add", "."]);
    git(root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "declare the dependency"]);
    const passed = await produceVerifyEvidence({ rootDir: root });
    assert.equal(passed.status, "passed");
    const log = suiteLog(root, passed.evidence.verifyRun.runId, "baseline-architecture");
    const measurement = JSON.parse(log.split("\n").find((line) => line.startsWith("{")));
    assert.equal(measurement.measurement.budgets.source, "default");
    assert.deepEqual(measurement.measurement.modules.find((entry) => entry.id === "app").measuredDependencies, ["lib"]);
  });
});

// CGF-08 (AC-108): Verify prints the same architecture projection the bootstrap does. The blocking baseline-architecture result alone decides
// the gate part; a project without an architecture map has no blocking result and the projection says so. The stored report-only fitness
// observation stays beside it and is never read as a gate verdict. The evidence file itself is unchanged (no new key).
test("CGF-08 Verify prints the architecture projection: the blocking baseline-architecture verdict decides, a project without a map has no blocking result", async () => {
  await withFixture('node -e "process.exit(0)"', async (root) => {
    const unmapped = await produceVerifyEvidence({ rootDir: root });
    assert.equal(unmapped.architectureProjection.schema, "pipeline.architecture-projection.v1");
    assert.deepEqual([unmapped.architectureProjection.gate.verdict, unmapped.architectureProjection.gate.candidate], ["no-blocking-result", null]);
    assert.equal(unmapped.architectureProjection.reportOnly, null);
    commitArchitecture(root, ["lib"]);
    const passed = await produceVerifyEvidence({ rootDir: root });
    const { gate } = passed.architectureProjection;
    assert.deepEqual([gate.verdict, gate.effect, gate.candidate, gate.currency, gate.source], ["pass", "blocking", passed.evidence.commit, "current", "architecture-boundary-check"]);
    assert.equal(passed.architectureProjection.reportOnly, null, "nothing recorded: nothing claimed");
    assert.equal(Object.hasOwn(passed.evidence, "architectureProjection"), false, "the closed evidence shape gains no key");
    const onDisk = JSON.parse(readFileSync(join(root, VERIFY_EVIDENCE_DEFAULT_PATH), "utf8"));
    assert.deepEqual(onDisk, passed.evidence);
    // a resumed (reused) baseline keeps its log, so the gate part is still the blocking verdict of this candidate
    const again = await produceVerifyEvidence({ rootDir: root });
    assert.ok(again.evidence.steps.some((step) => step.name === "baseline-architecture" && step.reused === true));
    assert.deepEqual([again.architectureProjection.gate.verdict, again.architectureProjection.gate.candidate], ["pass", passed.evidence.commit]);
  });
});

test("CGF-08 Verify keeps the stored open fitness observation beside a blocking PASS: report-only, dated, never the gate verdict", async () => {
  const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
  const fitnessCandidate = { commit: git(repoRoot, ["rev-parse", "HEAD"]), tree: git(repoRoot, ["rev-parse", "HEAD^{tree}"]) };
  const available = (value) => ({ value, status: "available", sourceContract: "fixture" });
  const entry = collectRigorJournalEntry({ rootDir: repoRoot, state: { activeFeature: { id: "fixture-feature", planPath: "specs/fixture/plan.md" }, rigorHistory: [] },
    boundary: "pre-close", selectedProfile: "epic", observedAt: "2026-11-08T08:00:00.000Z" }, {
    currentCandidate: () => fitnessCandidate, inferInputs: () => ({ actualPaths: available([]) }),
    planningSurface: () => ({ planPath: "specs/fixture/plan.md", paths: [] }), protectedBaseline: () => ({ status: "unavailable" }), interruptionReport: () => ({ ok: false }),
    evaluateFitness: () => ({ schema: "pipeline.fitness-evidence.v1", outcomes: PROPERTY_CLASSES.map((row) => ({ classId: row.classId, propertyId: row.propertyId,
      outcome: row.classId === 7 ? "finding" : "pass", details: `Fixture detail ${row.classId}` })) }),
  });
  assert.equal(entry.body.fitnessProjection.outcomes.some((row) => row.outcome !== "pass"), true, "the fixture observation is open");
  await withFixture('node -e "process.exit(0)"', async (root) => {
    commitArchitecture(root, ["lib"]);
    writeFileSync(join(root, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\n");
    writeFileSync(join(root, ".claude", "pipeline-state.json"), `${JSON.stringify({ schema: "pipeline.state.v0", rigorHistory: [entry] })}\n`);
    git(root, ["add", "."]);
    git(root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "record the pre-close fitness observation"]);
    const passed = await produceVerifyEvidence({ rootDir: root });
    const { gate, reportOnly } = passed.architectureProjection;
    assert.deepEqual([gate.verdict, gate.effect], ["pass", "blocking"]);
    assert.deepEqual([reportOnly.effect, reportOnly.verdict, reportOnly.observedAt, reportOnly.candidate], ["report-only", "observed-open", "2026-11-08T08:00:00.000Z", fitnessCandidate.commit]);
    assert.deepEqual(reportOnly.reportOnlyOpen.map((open) => open.classId), [7]);
  });
});

test("a failing verify command produces no artifact at all", async () => {
  await withFixture('node -e "process.exit(3)"', async (root) => {
    await assert.rejects(
      () => produceVerifyEvidence({ rootDir: root, outPath: "evidence/verify.json" }),
      (error) => error instanceof VerifyEvidenceError && error.code === "VEP-VERIFY-FAILED" && /"suite":"configured-verify","exitCode":3/u.test(error.message),
    );
    assert.equal(existsSync(join(root, "evidence", "verify.json")), false, "a failing verify must leave no evidence file");
    assert.deepEqual(activeSessionDescriptors(root), [], "a terminal failed Verify must retire its private session descriptor");
  });
});

test("CLI failure identifies the real repository check and bounded invalid JSON finding", async () => {
  await withFixture('node -e "process.exit(0)"', root => {
    writeFileSync(join(root, ".claude/settings.json"), "{");
    git(root, ["add", ".claude/settings.json"]);
    git(root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "invalid json fixture"]);
    const result = spawnSync(process.execPath, [fileURLToPath(new URL("./verify-evidence-producer.mjs", import.meta.url)), "--root", root], { encoding: "utf8" });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /VEP-VERIFY-FAILED/u);
    assert.match(result.stderr, /"suite":"baseline-repository","exitCode":1/u);
    assert.match(result.stderr, /"code":"invalid-json","path":"\.claude\/settings.json"/u);
    assert.doesNotMatch(result.stderr, new RegExp(root));
    assert.equal(existsSync(join(root, VERIFY_EVIDENCE_DEFAULT_PATH)), false);
  });
});

test("an explicit event output emits exactly one aggregate candidate-bound action after passing source readback", async () => {
  await withFixture('node -e "process.exit(0)"', async (root) => {
    const result = await produceVerifyEvidence({
      rootDir: root,
      outPath: "evidence/verify.json",
      eventOutPath: "evidence/actions/verify.json",
    });
    assert.equal(result.status, "passed");
    assert.equal(result.actionEvent.kind, "verification");
    assert.equal(result.actionEvent.status, "completed");
    assert.equal(result.actionEvent.reasonCode, "VERIFICATION_PASSED");
    assert.equal(result.actionEvent.correlation.requestId, result.evidence.verifyRun.terminalSha256);
    assert.deepEqual(result.actionEvent.candidate, result.evidence.candidate);
    assert.deepEqual(result.actionEvent.correlation.featureId, { state: "not-applicable" });
    assert.deepEqual(result.actionEvent.correlation.sessionId, { state: "not-applicable" });
    assert.equal(Object.hasOwn(result.actionEvent, "runner"), false);
    assert.deepEqual(JSON.parse(readFileSync(join(root, "evidence/actions/verify.json"), "utf8")), result.actionEvent);
    assert.equal(readdirSync(join(root, "evidence/actions")).length, 1, "one terminal run emits one action artifact");
  });
});

test("an explicit event output maps terminal Verify failure without creating success evidence", async () => {
  await withFixture('node -e "process.exit(3)"', async (root) => {
    const result = await produceVerifyEvidence({
      rootDir: root,
      outPath: "evidence/verify.json",
      eventOutPath: "evidence/actions/verify.json",
    });
    assert.equal(result.status, "failed");
    assert.equal(result.evidence, null);
    assert.equal(result.actionEvent.status, "failed");
    assert.equal(result.actionEvent.reasonCode, "VERIFICATION_FAILED");
    assert.equal(existsSync(join(root, "evidence/verify.json")), false);
    assert.deepEqual(JSON.parse(readFileSync(join(root, "evidence/actions/verify.json"), "utf8")), result.actionEvent);
  });
});

test("event target preflight failure leaves prior source evidence untouched and never starts Verify", async () => {
  const outside = mkdtempSync(join(tmpdir(), "verify-event-outside-"));
  try {
    await withFixture('node -e "require(\'fs\').writeFileSync(\'.git/verify-ran\', \'yes\')"', async (root) => {
      mkdirSync(join(root, "evidence"));
      writeFileSync(join(root, "evidence/verify.json"), "prior source bytes\n");
      symlinkSync(outside, join(root, "event-alias"), "dir");
      await assert.rejects(
        () => produceVerifyEvidence({ rootDir: root, outPath: "evidence/verify.json", eventOutPath: "event-alias/action.json" }),
        (error) => error.code === "GVA-OUTPUT-PATH",
      );
      assert.equal(readFileSync(join(root, "evidence/verify.json"), "utf8"), "prior source bytes\n");
      assert.equal(existsSync(join(root, ".git/verify-ran")), false);
      assert.equal(existsSync(join(outside, "action.json")), false);
    });
  } finally { rmSync(outside, { recursive: true, force: true }); }
});

test("event source preflight failure is also zero mutation", async () => {
  await withFixture('node -e "require(\'fs\').writeFileSync(\'.git/verify-ran\', \'yes\')"', async (root) => {
    mkdirSync(join(root, "evidence"));
    writeFileSync(join(root, "evidence/verify.json"), "prior source bytes\n");
    writeFileSync(join(root, "README.md"), "dirty candidate\n");
    await assert.rejects(
      () => produceVerifyEvidence({ rootDir: root, outPath: "evidence/verify.json", eventOutPath: "evidence/actions/verify.json" }),
      (error) => error.code === "VEP-EVENT-SOURCE",
    );
    assert.equal(readFileSync(join(root, "evidence/verify.json"), "utf8"), "prior source bytes\n");
    assert.equal(existsSync(join(root, ".git/verify-ran")), false);
    assert.equal(existsSync(join(root, "evidence/actions/verify.json")), false);
  });
});

test("a post-source event path race returns typed retry data and does not roll back Verify evidence", async () => {
  const outside = mkdtempSync(join(tmpdir(), "verify-event-race-outside-"));
  try {
    const command = `node -e "require('fs').mkdirSync('evidence',{recursive:true});require('fs').symlinkSync('${outside}','evidence/actions','dir')"`;
    await withFixture(command, async (root) => {
      const result = await produceVerifyEvidence({
        rootDir: root,
        outPath: "evidence/verify.json",
        eventOutPath: "evidence/actions/verify.json",
      });
      assert.equal(result.status, "source-complete/event-unavailable");
      assert.equal(result.sourceStatus, "passed");
      assert.equal(existsSync(join(root, "evidence/verify.json")), true);
      assert.equal(existsSync(join(outside, "verify.json")), false);
      assert.deepEqual(result.eventRetry.event, result.actionEvent);
      unlinkSync(join(root, "evidence/actions"));
      const retried = retryGovernanceVerificationAction({ rootDir: root, retry: result.eventRetry });
      assert.equal(retried.status, "written");
      assert.deepEqual(JSON.parse(readFileSync(retried.outPath, "utf8")), result.actionEvent);
      assert.equal(retryGovernanceVerificationAction({ rootDir: root, retry: result.eventRetry }).status, "existing-identical");
    });
  } finally { rmSync(outside, { recursive: true, force: true }); }
});

test("candidate drift suppresses a requested action as well as success evidence", async () => {
  await withFixture('node -e "require(\'fs\').writeFileSync(\'README.md\', \'drift\')"', async (root) => {
    await assert.rejects(
      () => produceVerifyEvidence({ rootDir: root, eventOutPath: "evidence/actions/verify.json" }),
      (error) => error.code === "VEP-DRIFT",
    );
    assert.equal(existsSync(join(root, VERIFY_EVIDENCE_DEFAULT_PATH)), false);
    assert.equal(existsSync(join(root, "evidence/actions/verify.json")), false);
  });
});

test("a dirty working tree is refused before the verify command runs, and the rejection is recorded explicitly", async () => {
  await withFixture('node -e "require(\'fs\').writeFileSync(\'ran.marker\', \'x\')"', async (root) => {
    writeFileSync(join(root, "README.md"), "# Fixture\n\nuncommitted change\n");
    const result = await produceVerifyEvidence({ rootDir: root, outPath: "evidence/verify.json" });
    assert.equal(result.status, "dirty");
    assert.equal(result.evidence.exitCode, 1);
    assert.deepEqual(result.evidence.steps, [{ name: "candidate-preflight", exitCode: 1 }]);
    assert.equal(existsSync(join(root, "evidence", "verify.json")), true, "the dirty rejection must still be recorded explicitly");
    assert.equal(existsSync(join(root, "ran.marker")), false, "the configured verify command must never run against a dirty tree");
  });
});

test("release Verify refuses a missing, conflicting, or forged Critic claim before overwriting evidence", async () => {
  await withFixture('node -e "process.exit(0)"', async (root) => {
    const script = fileURLToPath(new URL("./verify-evidence-producer.mjs", import.meta.url));
    const prior = join(root, "evidence", "verify-latest.json");
    mkdirSync(join(root, "evidence"), { recursive: true });
    writeFileSync(prior, "prior retained evidence\n");
    const missing = spawnSync(process.execPath, [script, "--root", root, "--mode", "release"], { encoding: "utf8" });
    assert.equal(missing.status, 2);
    assert.match(missing.stderr, /VEP-CRITIC-REQUIRED/u);
    assert.equal(readFileSync(prior, "utf8"), "prior retained evidence\n");
    const conflicting = spawnSync(process.execPath, [script, "--root", root, "--mode", "release", "--critic-packet-id", "a".repeat(32), "--critic-reverify-receipt-id", "b".repeat(64)], { encoding: "utf8" });
    assert.equal(conflicting.status, 2);
    assert.match(conflicting.stderr, /VEP-CRITIC-REQUIRED/u);
    const forged = spawnSync(process.execPath, [script, "--root", root, "--mode", "release", "--critic-packet-id", "c".repeat(32)], { encoding: "utf8" });
    assert.equal(forged.status, 2);
    assert.match(forged.stderr, /VEP-CVL-CRITIC-UNAVAILABLE/u);
  });
});

test("release Verify consumes a real fresh Critic packet and its same-candidate reverify chain", async () => {
  await withFixture('node -e "process.exit(0)"', async (root) => {
    const critic = await completedCriticPacket(root);
    const result = await produceVerifyEvidence({ rootDir: root, outPath: "evidence/verify.json", mode: "release", base: "HEAD^1", criticPacketId: critic.packetId });
    const derived = deriveGateEvidence({ rootDir: root, gate: "verify", sourcePath: "evidence/verify.json" });
    assert.equal(derived.evidence.gate, "verify");
    assert.equal(derived.evidence.status, "passed");
    assert.equal(derived.evidence.exitCode, 0);
    assert.equal(derived.evidence.candidate.commit, result.evidence.commit);
    assert.equal(derived.evidence.candidate.tree, result.evidence.tree);
    assert.ok(result.criticLifecycle?.receipt?.id);
    const rerun = await produceVerifyEvidence({ rootDir: root, outPath: "evidence/verify.json", mode: "release", base: "HEAD^1", criticReverifyReceiptId: result.criticLifecycle.receipt.id });
    assert.equal(rerun.status, "passed");
    assert.notEqual(rerun.criticLifecycle.receipt.id, result.criticLifecycle.receipt.id);
  });
});

test("Critic-bound candidate Verify checks the packet before replacing evidence and binds a same-mode rerun", async () => {
  await withFixture('node -e "process.exit(0)"', async (root) => {
    const target = join(root, "evidence", "verify.json");
    mkdirSync(join(root, "evidence"), { recursive: true });
    writeFileSync(target, "prior retained evidence\n");
    await assert.rejects(
      () => produceVerifyEvidence({ rootDir: root, outPath: "evidence/verify.json",
        mode: "candidate", criticPacketId: "c".repeat(32) }),
      error => error.code === "VEP-CVL-CRITIC-UNAVAILABLE",
    );
    assert.equal(readFileSync(target, "utf8"), "prior retained evidence\n");
    const critic = await completedCriticPacket(root);
    const first = await produceVerifyEvidence({ rootDir: root, outPath: "evidence/verify.json",
      mode: "candidate", criticPacketId: critic.packetId });
    assert.equal(first.evidence.selection.mode, "candidate");
    assert.equal(first.criticLifecycle.receipt.critic.packetId, critic.packetId);
    const rerun = await produceVerifyEvidence({ rootDir: root, outPath: "evidence/verify.json",
      mode: "candidate", criticReverifyReceiptId: first.criticLifecycle.receipt.id });
    assert.equal(rerun.status, "passed");
    assert.equal(rerun.criticLifecycle.receipt.critic.packetId, critic.packetId);
  });
});

// N22 end-to-end: a PO acceptance of a failed all-minor Critic receipt, stored privately and bound to the
// Critic's own candidate, lets Critic-bound candidate Verify pass after an evidence-only commit.
test("N22 candidate Verify admits a failed all-minor Critic receipt through the private acceptance after an evidence-only commit", async () => {
  await withFixture('node -e "process.exit(0)"', async (root) => {
    const kind = "accept-residual-critic-findings";
    const commit = (message) => git(root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", message]);
    writeFileSync(join(root, "pipeline.user.yaml"), "schema: pipeline.user.v3\ngates:\n  push_approval: chat\n");
    git(root, ["add", "pipeline.user.yaml"]);
    commit("chat approval mode");
    const featureId = "carry-feature";
    const minor = { gap: "wording of the refusal", risk: "r", severity: "minor", evidence: "e", spec_ref: "s" };
    // "partial review" keeps this round failed: a round holding only minors passes since the 2026-11-10 PO decision.
    const reviewed = await completedCriticPacket(root, { featureId, verdict: { findings: [minor], deliberately_not_flagged: ["fixture"],
      trajectory_verdict: "consistent", trajectory_evidence: "partial review: pass/fail withheld", briefing_violations: [], pass: false } });
    const evidencePath = `specs/${featureId}/evidence/review.json`;
    const evidenceBytes = `${JSON.stringify({ schema: "fixture.review.v1", verdict: "pass" })}\n`;
    writeFileSync(join(root, evidencePath), evidenceBytes);
    writeFileSync(join(root, "specs", featureId, "lifecycle.json"), `${JSON.stringify({
      schema: "pipeline.feature-package.v1", feature: { id: featureId, rigor: 1 },
      state: "approved", artifacts: [{ class: "candidate-evidence", path: evidencePath,
        sha256: createHash("sha256").update(evidenceBytes).digest("hex"),
        authority: false, mutability: "immutable", retention: "retain" }],
    })}\n`);
    git(root, ["add", `specs/${featureId}`]);
    commit("register review evidence");
    const options = { rootDir: root, mode: "candidate", criticPacketId: reviewed.packetId, criticEvidenceFeatureId: featureId };
    await assert.rejects(() => produceVerifyEvidence(options), error => error.code === "VEP-CVL-CRITIC-FAILED");
    const controlRoot = join(root, ".git", "agent-pipeline", "critic-packets");
    const receipt = readConsumedCandidateReceipt({ controlRoot, packetId: reviewed.packetId }).receipt;
    const open = readConsumedCandidateResult({ controlRoot, packetId: reviewed.packetId }).result.verdict.findings;
    const receiptSha = sha256(canonicalJson(receipt));
    const waiver = criticalProofWaiverFor(root, kind);
    assert.equal(waiver.waived, true);
    const record = { schema: "pipeline.critic-residual-acceptance.v1", mode: "chat-attributed-unattested",
      forCommit: receipt.candidate.commit, forTree: receipt.candidate.tree,
      candidate: { commit: receipt.candidate.commit, tree: receipt.candidate.tree }, criticReceiptSha256: receiptSha,
      findings: open.map((finding) => ({ id: residualFindingId(finding), severity: finding.severity }))
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
      approvedBy: "PO", approvedAt: "2026-10-30T10:00:00.000Z", criticalProof: null,
      criticalProofWaiver: { ...waiver.waiver, kind, mode: "chat-attributed-unattested" },
      humanApproval: { kind, mode: "chat-attributed-unattested" } };
    assert.equal(writeResidualAcceptanceRecord({ gitCommonDir: join(root, ".git"), criticReceiptSha256: receiptSha, record, consumption: null }).ok, true);
    const result = await produceVerifyEvidence(options);
    assert.equal(result.status, "passed");
    assert.equal(result.criticLifecycle.receipt.schema, "pipeline.critic-verify-lifecycle-receipt.v2");
    const ready = checkCurrentCriticBoundVerify(root);
    assert.equal(ready.ok, true, JSON.stringify({ code: ready.code }));
    assert.equal(ready.receiptId, result.criticLifecycle.receipt.id);
    assert.equal(result.criticLifecycle.receipt.residualAcceptance.basis, "po-acceptance-of-residual-minor-findings");
    assert.equal(result.criticLifecycle.receipt.carryForward.proof.reviewedCandidate.commit, reviewed.candidate);
  });
});

test("release reverify refuses changed candidates and tampered prior evidence", async () => {
  await withFixture('node -e "process.exit(0)"', async (root) => {
    const critic = await completedCriticPacket(root);
    const first = await produceVerifyEvidence({ rootDir: root, outPath: "evidence/verify.json", mode: "release", base: "HEAD^1", criticPacketId: critic.packetId });
    writeFileSync(join(root, "evidence", "verify.json"), `${JSON.stringify({
      ...first.evidence, startedAt: "2026-09-26T00:00:00.000Z",
    })}\n`);
    await assert.rejects(
      () => produceVerifyEvidence({ rootDir: root, outPath: "evidence/verify.json", mode: "release", base: "HEAD^1", criticReverifyReceiptId: first.criticLifecycle.receipt.id }),
      error => error.code === "VEP-CVL-VERIFY-DRIFT",
    );
    writeFileSync(join(root, "evidence", "verify.json"), `${JSON.stringify(first.evidence)}\n`);
    writeFileSync(join(root, "README.md"), "changed candidate\n");
    git(root, ["add", "README.md"]);
    git(root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "changed candidate"]);
    await assert.rejects(
      () => produceVerifyEvidence({ rootDir: root, outPath: "evidence/verify.json", mode: "release", base: "HEAD^1", criticReverifyReceiptId: first.criticLifecycle.receipt.id }),
      error => error.code === "VEP-CVL-RECEIPT-INVALID",
    );
  });
});

test("a calibration naming no verify command cannot produce success at any boundary", async () => {
  const root = mkdtempSync(join(tmpdir(), "verify-evidence-producer-"));
  try {
    mkdirSync(join(root, ".claude"), { recursive: true });
    writeFileSync(join(root, ".claude", "pipeline.json"), `${JSON.stringify({ project: basename(root) }, null, 2)}\n`);
    writeFileSync(join(root, "README.md"), "# Baseline-only fixture\n");
    prepareConsumerVerify({ rootDir: root });
    git(root, ["init", "-q"]);
    git(root, ["add", "."]);
    git(root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "initial"]);
    for (const mode of ["work", "critic", "push", "candidate", "release"]) {
      await assert.rejects(
        () => produceVerifyEvidence({ rootDir: root, outPath: `evidence/${mode}.json`, mode }),
        (error) => error instanceof VerifyEvidenceError && error.code === "VEP-NO-COMMAND"
          // C18-2: the refusal names the sanctioned route; a direct edit of the calibration file is refused by GS-10.
          && /pipeline-state\.mjs configure-verify --verify-command <project verify command>/u.test(error.message),
      );
      assert.equal(existsSync(join(root, "evidence", `${mode}.json`)), false);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("critic mode runs baseline and the changed project area without invoking unrelated or full commands", async () => {
  await withFixture('node -e "process.exit(9)"', async (root) => {
    const calibrationPath = join(root, ".claude", "pipeline.json");
    const calibration = JSON.parse(readFileSync(calibrationPath, "utf8"));
    calibration.verifyImpact = {
      schema: "pipeline.project-verify-impact.v1",
      baseline: [{ id: "common", command: 'node -e "require(\'fs\').writeFileSync(\'.git/baseline-ran\', \'yes\')"' }],
      areas: [
        { id: "docs", paths: ["docs/**"], commands: [{ id: "docs", command: 'node -e "require(\'fs\').writeFileSync(\'.git/docs-ran\', \'yes\')"' }] },
        { id: "source", paths: ["src/**"], commands: [{ id: "source", command: 'node -e "process.exit(8)"' }] },
      ],
    };
    writeFileSync(calibrationPath, `${JSON.stringify(calibration, null, 2)}\n`);
    git(root, ["add", "."]);
    git(root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "impact policy"]);
    mkdirSync(join(root, "docs"));
    writeFileSync(join(root, "docs", "guide.md"), "# Guide\n");
    git(root, ["add", "."]);
    git(root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "docs"]);
    const result = await produceVerifyEvidence({ rootDir: root, mode: "critic", base: "HEAD^1" });
    assert.equal(result.status, "passed");
    assert.equal(result.evidence.selection.execution, "impacted");
    assert.deepEqual(result.evidence.selection.matchedAreaIds, ["docs"]);
    assert.equal(result.evidence.selection.selectedSuiteIds.includes("project-docs"), true);
    assert.equal(result.evidence.selection.omittedSuiteIds.includes("project-source"), true);
    assert.equal(existsSync(join(root, ".git", "baseline-ran")), true);
    assert.equal(existsSync(join(root, ".git", "docs-ran")), true);
  });
});

test("push mode cannot turn an equal base into empty impacted evidence", async () => {
  await withFixture('node -e "require(\'fs\').writeFileSync(\'.git/full-ran\', \'yes\')"', async (root) => {
    const result = await produceVerifyEvidence({ rootDir: root, mode: "push", base: "HEAD" });
    assert.equal(result.evidence.selection.execution, "full");
    assert.equal(result.evidence.selection.fallbackReason, "invalid-base");
    assert.equal(result.evidence.selection.omittedSuiteIds.length, 0);
    assert.equal(existsSync(join(root, ".git", "full-ran")), true);
    assert.equal(verifyEvidenceSatisfiesBoundary(result.evidence, "push"), true);
  });
});

test("push/release Verify refuses to mint boundary evidence for an unbacked blocking push gate", async () => {
  await withFixture('node -e "process.exit(0)"', async (root) => {
    for (const mode of ["push", "release"]) {
      await assert.rejects(
        () => produceVerifyEvidence({
          rootDir: root, mode,
          assessPushHookBackstop: () => ({ blocking: true, backed: false, message: "UNBACKED_GATE: fixture", remedy: "install fixture", hook: { status: "decline" } }),
        }),
        (error) => error instanceof VerifyEvidenceError && error.code === "VEP-UNBACKED_GATE",
      );
    }
  });
});

test("consumer full fallback preserves the changed and unmatched paths", async () => {
  await withFixture('node -e "process.exit(0)"', async (root) => {
    const calibrationPath = join(root, ".claude", "pipeline.json");
    const calibration = JSON.parse(readFileSync(calibrationPath, "utf8"));
    calibration.verifyImpact = {
      schema: "pipeline.project-verify-impact.v1",
      baseline: [],
      areas: [{ id: "docs", paths: ["docs/**"], commands: [{ id: "docs", command: 'node -e "process.exit(0)"' }] }],
    };
    writeFileSync(calibrationPath, `${JSON.stringify(calibration, null, 2)}\n`);
    git(root, ["add", "."]);
    git(root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "impact policy"]);
    writeFileSync(join(root, "unknown.bin"), "changed\n");
    git(root, ["add", "unknown.bin"]);
    git(root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "unknown change"]);
    const result = await produceVerifyEvidence({ rootDir: root, mode: "work", base: "HEAD^1" });
    assert.equal(result.evidence.selection.execution, "full");
    assert.equal(result.evidence.selection.fallbackReason, "unclassified-change");
    assert.deepEqual(result.evidence.selection.changedPaths, ["unknown.bin"]);
    assert.deepEqual(result.evidence.selection.unmatchedPaths, ["unknown.bin"]);
    assert.equal(result.evidence.steps.some(({ name }) => name === "project-docs"), true);
    assert.equal(result.evidence.steps.some(({ name }) => name === "configured-verify"), true);
  });
});

// C31-M7 (AC-112 binding): stage 1 of the browser smoke. The reserved verifyImpact id `browser-smoke` runs behind the browser preflight.
// Marker-file commands only; the fixture project has no Playwright package, so the real preflight probe reports the package as missing.
const SMOKE_MARKER_COMMAND = 'node -e "require(\'fs\').writeFileSync(\'.git/smoke-ran\', \'yes\')"';
function commitImpact(root, impact) {
  const calibrationPath = join(root, ".claude", "pipeline.json");
  const calibration = JSON.parse(readFileSync(calibrationPath, "utf8"));
  calibration.verifyImpact = { schema: "pipeline.project-verify-impact.v1", ...impact };
  writeFileSync(calibrationPath, `${JSON.stringify(calibration, null, 2)}\n`);
  git(root, ["add", "."]);
  git(root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "impact policy"]);
}
const smokeEntry = { id: "browser-smoke", command: SMOKE_MARKER_COMMAND };

test("C31-M7 a project that does not declare browser-smoke has no project-browser-smoke step and is never red from it", async () => {
  await withFixture('node -e "process.exit(0)"', async (root) => {
    commitImpact(root, { baseline: [{ id: "common", command: 'node -e "process.exit(0)"' }], areas: [] });
    const result = await produceVerifyEvidence({ rootDir: root });
    assert.equal(result.status, "passed");
    const names = result.evidence.steps.map(({ name }) => name);
    assert.equal(names.includes("project-common"), true);
    assert.equal(names.includes("project-browser-smoke"), false);
  });
});

test("C31-M7 a declared browser-smoke without a browser fails that one step with the typed code, the pending words and a human step, and never runs the command", async () => {
  await withFixture('node -e "process.exit(0)"', async (root) => {
    commitImpact(root, { baseline: [smokeEntry], areas: [] });
    await assert.rejects(() => produceVerifyEvidence({ rootDir: root }),
      (error) => error.code === "VEP-VERIFY-FAILED" && /"suite":"project-browser-smoke","exitCode":1/u.test(error.message));
    assert.equal(existsSync(join(root, VERIFY_EVIDENCE_DEFAULT_PATH)), false, "an unavailable browser is red: no success evidence");
    assert.equal(existsSync(join(root, ".git", "smoke-ran")), false, "the declared command must not run without a launchable browser");
    const runs = join(root, ".git/agent-pipeline/verify/runs");
    const log = suiteLog(root, readdirSync(runs)[0], "project-browser-smoke");
    assert.match(log, /BEP-PLAYWRIGHT-PACKAGE-UNAVAILABLE/u);
    assert.match(log, /no browser test ran; this is not a product failure/u);
    assert.match(log, /browser verification pending/u);
    assert.match(log, /^human step: .*Playwright dev dependency/mu);
    assert.doesNotMatch(log, /browser smoke failed/u);
  });
});

test("C31-M7 a browser-smoke entry in an area is selected by its paths only; an unrelated change omits it and its command", async () => {
  await withFixture('node -e "process.exit(9)"', async (root) => {
    commitImpact(root, { baseline: [], areas: [
      { id: "web", paths: ["web/**"], commands: [smokeEntry] },
      { id: "docs", paths: ["docs/**"], commands: [{ id: "docs", command: 'node -e "process.exit(0)"' }] },
    ] });
    mkdirSync(join(root, "docs"));
    writeFileSync(join(root, "docs", "guide.md"), "# Guide\n");
    git(root, ["add", "."]);
    git(root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "docs"]);
    const omitted = await produceVerifyEvidence({ rootDir: root, mode: "critic", base: "HEAD^1" });
    assert.equal(omitted.status, "passed");
    assert.deepEqual(omitted.evidence.selection.matchedAreaIds, ["docs"]);
    assert.equal(omitted.evidence.selection.omittedSuiteIds.includes("project-browser-smoke"), true);
    assert.equal(omitted.evidence.steps.some(({ name }) => name === "project-browser-smoke"), false);
    assert.equal(existsSync(join(root, ".git", "smoke-ran")), false);
    mkdirSync(join(root, "web"));
    writeFileSync(join(root, "web", "page.html"), "<p>page</p>\n");
    git(root, ["add", "."]);
    git(root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "web"]);
    await assert.rejects(() => produceVerifyEvidence({ rootDir: root, mode: "critic", base: "HEAD^1" }),
      (error) => error.code === "VEP-VERIFY-FAILED" && /"suite":"project-browser-smoke","exitCode":1/u.test(error.message));
    assert.equal(existsSync(join(root, ".git", "smoke-ran")), false, "selected, but still behind the preflight");
  });
});

test("a bare invocation with no --out resolves to the shared VERIFY_EVIDENCE_DEFAULT_PATH constant", async () => {
  await withFixture('node -e "process.exit(0)"', async (root) => {
    const result = await produceVerifyEvidence({ rootDir: root });
    assert.equal(result.status, "passed");
    assert.equal(result.outPath, join(root, VERIFY_EVIDENCE_DEFAULT_PATH));
    assert.equal(existsSync(join(root, VERIFY_EVIDENCE_DEFAULT_PATH)), true);
  });
});

test("the CLI wrapper with no --out flag also resolves to the shared default path", async () => {
  await withFixture('node -e "process.exit(0)"', (root) => {
    const scriptPath = fileURLToPath(new URL("./verify-evidence-producer.mjs", import.meta.url));
    const stdout = run("node", [scriptPath, "--root", root]);
    const parsed = JSON.parse(stdout.slice(stdout.indexOf("{\n")));
    assert.equal(parsed.status, "passed");
    assert.equal(existsSync(join(root, VERIFY_EVIDENCE_DEFAULT_PATH)), true);
  });
});

test("the CLI wrapper exits 0 and writes evidence for a passing run", async () => {
  await withFixture('node -e "process.exit(0)"', (root) => {
    const scriptPath = fileURLToPath(new URL("./verify-evidence-producer.mjs", import.meta.url));
    const stdout = run("node", [scriptPath, "--root", root, "--out", "evidence/verify.json"]);
    const parsed = JSON.parse(stdout.slice(stdout.indexOf("{\n")));
    assert.equal(parsed.status, "passed");
    assert.equal(existsSync(join(root, "evidence", "verify.json")), true);
  });
});

test("the CLI exposes the explicit event boundary without changing the evidence default", async () => {
  await withFixture('node -e "process.exit(0)"', (root) => {
    const scriptPath = fileURLToPath(new URL("./verify-evidence-producer.mjs", import.meta.url));
    const stdout = run("node", [scriptPath, "--root", root, "--event-out", "evidence/actions/verify.json"]);
    const parsed = JSON.parse(stdout.slice(stdout.indexOf("{\n")));
    assert.equal(parsed.status, "passed");
    assert.equal(parsed.actionEvent.reasonCode, "VERIFICATION_PASSED");
    assert.equal(existsSync(join(root, VERIFY_EVIDENCE_DEFAULT_PATH)), true);
    assert.equal(existsSync(join(root, "evidence/actions/verify.json")), true);
  });
});

test("explicit preparation is idempotent, preserves conflicts and the configured command", async () => {
  await withFixture('node -e "process.exit(0)"', (root) => {
    const before = readFileSync(join(root, ".claude/pipeline.json"), "utf8");
    assert.equal(prepareConsumerVerify({ rootDir: root }).status, "unchanged");
    rmSync(join(root, CONSUMER_VERIFY_ADAPTER_PATH));
    assert.equal(prepareConsumerVerify({ rootDir: root }).status, "prepared");
    assert.equal(readFileSync(join(root, ".claude/pipeline.json"), "utf8"), before);
    writeFileSync(join(root, CONSUMER_VERIFY_ADAPTER_PATH), "// user owned\n");
    assert.throws(() => prepareConsumerVerify({ rootDir: root }), /VEP-ADAPTER-CONFLICT/u);
    assert.equal(readFileSync(join(root, CONSUMER_VERIFY_ADAPTER_PATH), "utf8"), "// user owned\n");
  });
});

test("N39: the adapter written with CRLF line endings by a core.autocrlf checkout is the adapter; any other difference is still a conflict", async () => {
  await withFixture('node -e "process.exit(0)"', (root) => {
    const adapterPath = join(root, CONSUMER_VERIFY_ADAPTER_PATH);
    const lf = readFileSync(adapterPath, "utf8");
    writeFileSync(adapterPath, lf.replaceAll("\n", "\r\n"));
    assert.equal(prepareConsumerVerify({ rootDir: root }).status, "unchanged", "CRLF of the identical text is accepted");
    assert.equal(assertConsumerVerifyAdapter(root), adapterPath);
    writeFileSync(adapterPath, `${lf.replaceAll("\n", "\r\n")}// edit\r\n`);
    assert.throws(() => assertConsumerVerifyAdapter(root), /VEP-ADAPTER-CONFLICT/u);
    writeFileSync(adapterPath, lf.replace("\n", "\r\r\n"));
    assert.throws(() => assertConsumerVerifyAdapter(root), /VEP-ADAPTER-CONFLICT/u, "a stray CR is not folded");
    assert.equal(readFileSync(adapterPath, "utf8"), lf.replace("\n", "\r\r\n"), "a conflict leaves the file untouched");
  });
});

test("output aliases cannot delete outside bytes even when configuration is invalid", async () => {
  const outside = mkdtempSync(join(tmpdir(), "consumer-outside-"));
  const victim = join(outside, "verify.json");
  try {
    await withFixture('node -e "process.exit(0)"', async (root) => {
      writeFileSync(victim, "outside owned bytes\n");
      symlinkSync(outside, join(root, "alias"), "dir");
      writeFileSync(join(root, ".claude/pipeline.json"), "invalid JSON");
      await assert.rejects(() => produceVerifyEvidence({ rootDir: root, outPath: "alias/verify.json" }), (error) => error.code === "VEP-PATH");
      assert.equal(readFileSync(victim, "utf8"), "outside owned bytes\n");
      rmSync(join(root, "alias"));
      symlinkSync(outside, join(root, "evidence"), "dir");
      writeFileSync(join(outside, "verify-latest.json"), "canonical outside bytes\n");
      await assert.rejects(() => produceVerifyEvidence({ rootDir: root }), (error) => error.code === "VEP-PATH");
      assert.equal(readFileSync(join(outside, "verify-latest.json"), "utf8"), "canonical outside bytes\n");
    });
  } finally { rmSync(outside, { recursive: true, force: true }); }
});

test("unborn candidates are unavailable and a clean run never seeds a missing adapter", async () => {
  await withFixture('node -e "process.exit(0)"', async (root) => {
    git(root, ["rm", CONSUMER_VERIFY_ADAPTER_PATH]);
    git(root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "remove adapter"]);
    await assert.rejects(() => produceVerifyEvidence({ rootDir: root }), /VEP-PREPARATION-REQUIRED/u);
    assert.equal(existsSync(join(root, CONSUMER_VERIFY_ADAPTER_PATH)), false);
    git(root, ["checkout", "--orphan", "unborn"]);
    await assert.rejects(() => produceVerifyEvidence({ rootDir: root }), /Git observation failed/u);
    assert.equal(existsSync(join(root, VERIFY_EVIDENCE_DEFAULT_PATH)), false);
  });
});

test("real product assertions stay fresh while eligible baselines resume with durable receipts", async () => {
  const command = 'node -e "require(\'assert\').equal(require(\'fs\').existsSync(\'.git/fail-product\'), false)"';
  await withFixture(command, async (root) => {
    const first = await produceVerifyEvidence({ rootDir: root });
    const second = await produceVerifyEvidence({ rootDir: root });
    assert.equal(second.evidence.command, command);
    assert.deepEqual(second.evidence.steps.filter((s) => s.reused).map((s) => s.name), ["baseline-calibration", "baseline-repository", "baseline-verify-contract", "baseline-architecture"]); // restated in place (QG-04, G20-36): the deterministic architecture measurement resumes like the other tree-bound baselines
    const runs = join(root, ".git/agent-pipeline/verify/runs");
    const run = join(runs, second.evidence.verifyRun.runId);
    assert.equal(readdirSync(join(run, "receipts")).length, 7); // restated in place (QG-04, G20-25, G20-36): 5 -> 6 with the "baseline-security" suite, 6 -> 7 with "baseline-architecture"
    assert.match(readFileSync(join(run, "progress.jsonl"), "utf8"), /"state":"reused"/u);
    assert.match(readFileSync(join(run, "logs", `${verifySuiteArtifactName("baseline-manifest")}.log`), "utf8"), /"status":"absent"/u);
    writeFileSync(join(root, ".git/fail-product"), "fail");
    await assert.rejects(() => produceVerifyEvidence({ rootDir: root }), /VEP-VERIFY-FAILED|Required consumer Verify/u);
    assert.equal(existsSync(join(root, VERIFY_EVIDENCE_DEFAULT_PATH)), false);
    assert.equal(first.evidence.exitCode, 0);
  });
});

// C66 WP-9 (S6 change B, S7 change C; PO decision 1 of 2026-11-25). Step 0 read the second run's resume-plan.json of an UNCHANGED fixture candidate: without the opt-in below, the whole-project suite
// is invalidated by its own per-call argument (declared-input-drift on `suite-arguments`), and so are the two suites that must always be rechecked (manifest, security).
const planReasonOf = (root, result, suite) => JSON.parse(readFileSync(join(root, ".git/agent-pipeline/verify/runs", result.evidence.verifyRun.runId, "resume-plan.json"), "utf8")).reasons.find((entry) => entry.suite === suite)?.code ?? null;
const reusedStepNames = (result) => result.evidence.steps.filter((step) => step.reused).map((step) => step.name);

test("C66 WP-9 step 0: by default the second run of an unchanged candidate reruns the whole-project suite on its own per-call argument, and the always-recheck suites drift the same way", async () => {
  await withFixture('node -e "process.exit(0)"', async (root) => {
    await produceVerifyEvidence({ rootDir: root });
    const second = await produceVerifyEvidence({ rootDir: root });
    assert.equal(planReasonOf(root, second, "configured-verify"), "declared-input-drift");
    assert.equal(planReasonOf(root, second, "baseline-manifest"), "declared-input-drift");
    assert.equal(planReasonOf(root, second, "baseline-security"), "declared-input-drift");
    assert.equal(planReasonOf(root, second, "baseline-calibration"), null);
  });
});

test("C66 WP-9: with reuseProduct the second Verify of an unchanged candidate takes the whole-project suite from its receipt; manifest and security are still rechecked", async () => {
  await withFixture('node -e "process.exit(0)"', async (root) => {
    const first = await produceVerifyEvidence({ rootDir: root, reuseProduct: true });
    assert.equal(first.evidence.steps.find((step) => step.name === "configured-verify").reused, false, "the first run has no receipt to take");
    const second = await produceVerifyEvidence({ rootDir: root, reuseProduct: true });
    assert.ok(reusedStepNames(second).includes("configured-verify"), `the product suite was reused: ${reusedStepNames(second)}`);
    assert.equal(planReasonOf(root, second, "configured-verify"), null, "no drift reason is recorded for the reused suite");
    for (const name of ["baseline-manifest", "baseline-security"]) assert.ok(!reusedStepNames(second).includes(name), `${name} is always rechecked`);
    assert.equal(second.evidence.exitCode, 0);
  });
});

test("C66 WP-9: the opt-in reuse never crosses a changed tree, a changed verify command, a plain call or --no-reuse, and a red product suite is never taken as a pass", async () => {
  const command = 'node -e "require(\'assert\').equal(require(\'fs\').existsSync(\'.git/fail-product\'), false)"';
  await withFixture(command, async (root) => {
    await produceVerifyEvidence({ rootDir: root, reuseProduct: true });
    // a plain call (no opt-in) still reruns the product assertions, as before
    const plain = await produceVerifyEvidence({ rootDir: root });
    assert.ok(!reusedStepNames(plain).includes("configured-verify"), "a call without the opt-in reruns the product suite");
    // --no-reuse wins over the opt-in
    const fresh = await produceVerifyEvidence({ rootDir: root, reuseProduct: true, reuseReceipts: false });
    assert.ok(fresh.evidence.steps.every((step) => step.reused === false));
    // a changed tree (one new commit) is a new candidate
    writeFileSync(join(root, "README.md"), "changed tree\n");
    git(root, ["add", "README.md"]);
    git(root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "tree change"]);
    const changedTree = await produceVerifyEvidence({ rootDir: root, reuseProduct: true });
    assert.ok(!reusedStepNames(changedTree).includes("configured-verify"), "a changed tree reruns the product suite");
    assert.notEqual(planReasonOf(root, changedTree, "configured-verify"), null);
    // a changed verify command (committed calibration) is another candidate and another command: it reruns
    const calibrationPath = join(root, ".claude", "pipeline.json");
    const calibration = JSON.parse(readFileSync(calibrationPath, "utf8"));
    writeFileSync(calibrationPath, `${JSON.stringify({ ...calibration, verify: `${command} && node -e "process.exit(0)"` }, null, 2)}\n`);
    git(root, ["add", ".claude/pipeline.json"]);
    git(root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "command change"]);
    const changedCommand = await produceVerifyEvidence({ rootDir: root, reuseProduct: true });
    assert.ok(!reusedStepNames(changedCommand).includes("configured-verify"), "a changed verify command reruns the product suite");
    // a red product suite is never reused as a pass: it fails on its own candidate, and fails again on the very same candidate
    writeFileSync(calibrationPath, `${JSON.stringify({ ...calibration, verify: 'node -e "process.exit(1)"' }, null, 2)}\n`);
    git(root, ["add", ".claude/pipeline.json"]);
    git(root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "red command"]);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await assert.rejects(() => produceVerifyEvidence({ rootDir: root, reuseProduct: true }), /VEP-VERIFY-FAILED|Required consumer Verify/u, `attempt ${attempt}`);
      assert.equal(existsSync(join(root, VERIFY_EVIDENCE_DEFAULT_PATH)), false);
    }
  });
});

test("C66 WP-9: the CLI takes --reuse-product, and the producer help names it", () => {
  const help = spawnSync(process.execPath, [fileURLToPath(new URL("./verify-evidence-producer.mjs", import.meta.url)), "--help"], { encoding: "utf8" });
  assert.match(`${help.stdout}${help.stderr}`, /--reuse-product/u);
});

test("no-reuse re-executes eligible consumer receipts and marks public evidence", async () => {
  await withFixture('node -e "process.exit(0)"', async (root) => {
    await produceVerifyEvidence({ rootDir: root });
    const fresh = await produceVerifyEvidence({ rootDir: root, reuseReceipts: false });
    assert.equal(fresh.evidence.verifyRun.receiptReuse, "disabled");
    assert.ok(fresh.evidence.steps.every((step) => step.reused === false));
    const planPath = join(root, ".git/agent-pipeline/verify/runs", fresh.evidence.verifyRun.runId, "resume-plan.json");
    const plan = JSON.parse(readFileSync(planPath, "utf8"));
    assert.ok(plan.reasons.some((reason) => reason.code === "reuse-disabled"));
  });
});

test("invalid manifests and the legacy placeholder fail closed at every boundary", async () => {
  await withFixture('node -e "process.exit(0)"', async (root) => {
    writeFileSync(join(root, ".claude/pipeline.yaml"), "invalid: manifest\n");
    git(root, ["add", ".claude/pipeline.yaml"]);
    git(root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "manifest"]);
    await assert.rejects(() => produceVerifyEvidence({ rootDir: root }), /Required consumer Verify/u);
    assert.equal(existsSync(join(root, VERIFY_EVIDENCE_DEFAULT_PATH)), false);
  });
  await withFixture('node -e "console.log(\'the verify contract of this project is not configured\')"', async (root) => {
    for (const mode of ["work", "critic", "push", "candidate", "release"]) {
      await assert.rejects(
        () => produceVerifyEvidence({ rootDir: root, mode }),
        (error) => error instanceof VerifyEvidenceError && error.code === "VEP-NO-COMMAND",
      );
      assert.equal(existsSync(join(root, VERIFY_EVIDENCE_DEFAULT_PATH)), false);
    }
  });
});

test("candidate drift rejects success and a new candidate never reuses baseline receipts", async () => {
  await withFixture('node -e "require(\'fs\').writeFileSync(\'README.md\', \'drift\')"', async (root) => {
    await assert.rejects(() => produceVerifyEvidence({ rootDir: root }), /candidate commit or tree changed/u);
    assert.equal(existsSync(join(root, VERIFY_EVIDENCE_DEFAULT_PATH)), false);
  });
  await withFixture('node -e "process.exit(0)"', async (root) => {
    await produceVerifyEvidence({ rootDir: root });
    writeFileSync(join(root, "README.md"), "new candidate\n");
    git(root, ["add", "README.md"]);
    git(root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "candidate"]);
    const result = await produceVerifyEvidence({ rootDir: root });
    assert.ok(result.evidence.steps.every((s) => !s.reused));
  });
});

test("an external installed package works and implementation changes invalidate resume", async () => {
  const installed = mkdtempSync(join(tmpdir(), "consumer installed space-"));
  try {
    cpSync(new URL("../", import.meta.url), installed, { recursive: true });
    await withFixture('node -e "require(\'assert\').equal(2 + 2, 4)"', async (root) => {
      const critic = await completedCriticPacket(root);
      const entry = join(installed, "scripts/verify-evidence-producer.mjs");
      run(process.execPath, [entry, "--root", root, "--mode", "release", "--critic-packet-id", critic.packetId]);
      const dependency = join(installed, "scripts/consumer-verify-check.mjs");
      writeFileSync(dependency, `${readFileSync(dependency, "utf8")}\n// changed installed implementation\n`);
      run(process.execPath, [entry, "--root", root, "--mode", "release", "--no-reuse", "--critic-packet-id", critic.packetId]);
      const evidence = JSON.parse(readFileSync(join(root, VERIFY_EVIDENCE_DEFAULT_PATH), "utf8"));
      assert.ok(evidence.steps.every((s) => !s.reused));
      assert.equal(evidence.verifyRun.receiptReuse, "disabled");
      assert.equal(deriveGateEvidence({ rootDir: root, gate: "verify", sourcePath: VERIFY_EVIDENCE_DEFAULT_PATH }).evidence.status, "passed");
    });
  } finally { rmSync(installed, { recursive: true, force: true }); }
});

test("an interrupted new attempt clears stale canonical success", async () => {
  await withFixture('node -e "process.exit(0)"', async (root) => {
    await produceVerifyEvidence({ rootDir: root });
    const script = new URL("./verify-evidence-producer.mjs", import.meta.url).pathname;
    const child = spawn(process.execPath, [script, "--root", root], { stdio: ["ignore", "pipe", "pipe"] });
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error("no journal progress")); }, 10000);
      child.stdout.once("data", () => { clearTimeout(timer); child.kill("SIGKILL"); });
      child.once("error", reject);
      child.once("close", (_code, signal) => { clearTimeout(timer); try { assert.equal(signal, "SIGKILL"); resolve(); } catch (error) { reject(error); } });
    });
    assert.equal(existsSync(join(root, VERIFY_EVIDENCE_DEFAULT_PATH)), false);
  });
});

// C18-3 (AC-140): the producer must not poison its own run. The output path below is NOT ignored by the
// fixture's .gitignore, so the producer's own file is visible to `git status` exactly as in a consumer.
const commitAll = (root, message) => {
  git(root, ["add", "."]);
  git(root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", message]);
};

test("C18-3 the untracked slice-queue.json a dispatch guard creates does not make a candidate run dirty", async () => {
  await withFixture('node -e "process.exit(0)"', async (root) => {
    const queue = join(root, "specs", "feature-a", "slice-queue.json");
    mkdirSync(join(root, "specs", "feature-a"), { recursive: true });
    writeFileSync(queue, `${JSON.stringify({ schema: "pipeline.slice-queue.v1", slices: [] })}\n`);
    assert.notEqual(git(root, ["status", "--porcelain"]), "", "precondition: the queue is visible to git status");
    const result = await produceVerifyEvidence({ rootDir: root, mode: "candidate", outPath: "out/verify.json" });
    assert.equal(result.status, "passed");
    assert.equal(result.evidence.exitCode, 0);
  });
});

test("C18-3 any other uncommitted file next to the queue still makes the run dirty", async () => {
  await withFixture('node -e "process.exit(0)"', async (root) => {
    mkdirSync(join(root, "specs", "feature-a"), { recursive: true });
    writeFileSync(join(root, "specs", "feature-a", "slice-queue.json"), "{}\n");
    writeFileSync(join(root, "specs", "feature-a", "notes.md"), "not pipeline-owned\n");
    const result = await produceVerifyEvidence({ rootDir: root, mode: "candidate", outPath: "out/verify.json" });
    assert.equal(result.status, "dirty");
  });
});

test("C18-3 two candidate runs in a row, and a run after a leftover untracked output, all end non-dirty", async () => {
  await withFixture('node -e "process.exit(0)"', async (root) => {
    const out = "out/verify.json";
    const first = await produceVerifyEvidence({ rootDir: root, mode: "candidate", outPath: out });
    assert.equal(first.status, "passed");
    assert.equal(existsSync(join(root, out)), true);
    const second = await produceVerifyEvidence({ rootDir: root, mode: "candidate", outPath: out });
    assert.equal(second.status, "passed", "the first run's own untracked output must not poison the second");
    // A failed attempt's leftover (here: a recorded dirty rejection) is likewise the producer's own file.
    writeFileSync(join(root, out), "{\"leftover\":true}\n");
    const third = await produceVerifyEvidence({ rootDir: root, mode: "candidate", outPath: out });
    assert.equal(third.status, "passed");
  });
});

test("C18-3 a tracked output file deleted by an aborted earlier run does not make the next run dirty", async () => {
  await withFixture('node -e "process.exit(0)"', async (root) => {
    const out = "out/verify.json";
    mkdirSync(join(root, "out"), { recursive: true });
    writeFileSync(join(root, out), "{\"old\":true}\n");
    commitAll(root, "tracked previous output");
    rmSync(join(root, out));
    assert.match(git(root, ["status", "--porcelain"]), /out\/verify\.json/u);
    const result = await produceVerifyEvidence({ rootDir: root, mode: "candidate", outPath: out });
    assert.equal(result.status, "passed");
  });
});

test("C18-3 a run terminated half-way leaves the tracked output file in place and the tree clean", async () => {
  const markerDir = mkdtempSync(join(tmpdir(), "vep-marker-"));
  const marker = join(markerDir, "started").replaceAll("\\", "/");
  const command = `node -e "require('fs').writeFileSync('${marker}','x');setTimeout(()=>{},8000)"`;
  await withFixture(command, async (root) => {
    const out = "out/verify.json";
    mkdirSync(join(root, "out"), { recursive: true });
    writeFileSync(join(root, out), "{\"old\":true}\n");
    commitAll(root, "tracked previous output");
    const script = new URL("./verify-evidence-producer.mjs", import.meta.url).pathname;
    const child = spawn(process.execPath, [script, "--root", root, "--out", out, "--mode", "candidate"], { stdio: ["ignore", "pipe", "pipe"] });
    const closed = new Promise((resolve) => child.once("close", resolve));
    try {
      const deadline = Date.now() + 40000;
      while (!existsSync(marker) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 100));
      assert.equal(existsSync(marker), true, "the configured verify command must have started");
      child.kill("SIGTERM");
      await closed;
    } finally { child.kill("SIGKILL"); rmSync(markerDir, { recursive: true, force: true }); }
    assert.equal(existsSync(join(root, out)), true, "an aborted run must not leave the tracked output deleted");
    assert.equal(git(root, ["status", "--porcelain"]), "");
  });
});

test("the producer registers the git common dir as a Windows boundary before registering the run record", () => {
  const source = readFileSync(fileURLToPath(new URL("./verify-evidence-producer.mjs", import.meta.url)), "utf8");
  const boundary = source.indexOf("verifyWindowsRegisterCommon(gitCommonDir)");
  const register = source.indexOf("registerVerifyRunRecord({ gitCommonDir, runId, runPath");
  assert.ok(register > 0, "registerVerifyRunRecord call present");
  assert.ok(boundary > 0, "verifyWindowsRegisterCommon(gitCommonDir) call present");
  assert.ok(boundary < register, "boundary registered before the run record");
});

// ALF-D61-AC224 (PF-57 (2)): Critic evidence for a named earlier commit, produced without touching the
// shared checkout, so a Critic review and a Goldfish can work side by side.
const COMMIT_WORKTREE_AREA = [".git", "agent-pipeline", "verify", "commit-worktrees"];
function commitFile(root, paths, message) {
  git(root, ["add", "--", ...paths]);
  git(root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", message]);
  return git(root, ["rev-parse", "HEAD"]);
}
/** first -> older candidate (manifest + spec) -> head (README moved on), then the checkout is left dirty. */
function olderCandidateBehindDirtyHead(root) {
  const first = git(root, ["rev-parse", "HEAD"]);
  mkdirSync(join(root, "specs"), { recursive: true });
  writeFileSync(join(root, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\n");
  writeFileSync(join(root, "specs", "spec.md"), "# Older candidate\n");
  const older = commitFile(root, [".claude/pipeline.yaml", "specs/spec.md"], "older candidate");
  writeFileSync(join(root, "README.md"), "# Fixture moved on\n");
  const head = commitFile(root, ["README.md"], "head moved on");
  writeFileSync(join(root, "specs", "spec.md"), "# uncommitted edit of a tracked file\n");
  writeFileSync(join(root, "README.md"), "# uncommitted edit of another tracked file\n");
  writeFileSync(join(root, "untracked-note.txt"), "an untracked file the Goldfish is writing\n");
  return { first, older, olderTree: git(root, ["rev-parse", `${older}^{tree}`]), head };
}
/** Every path and byte of the checkout outside .git and the evidence output directory. */
function checkoutBytes(root, rel = "") {
  const found = {};
  for (const entry of readdirSync(join(root, rel), { withFileTypes: true })) {
    const path = rel === "" ? entry.name : `${rel}/${entry.name}`;
    if (path === ".git" || path === "evidence") continue;
    if (entry.isDirectory()) { found[`${path}/`] = "directory"; Object.assign(found, checkoutBytes(root, path)); }
    else found[path] = createHash("sha256").update(readFileSync(join(root, path))).digest("hex");
  }
  return found;
}
function observeCheckout(root) {
  return {
    branch: git(root, ["symbolic-ref", "--short", "HEAD"]),
    index: createHash("sha256").update(readFileSync(join(root, ".git", "index"))).digest("hex"),
    head: git(root, ["rev-parse", "HEAD"]),
    status: git(root, ["status", "--porcelain=v1", "--untracked-files=all"]),
    bytes: checkoutBytes(root),
    worktrees: git(root, ["worktree", "list", "--porcelain"]).split("\n").filter((line) => line.startsWith("worktree ")),
  };
}
function assertNoCommitWorktree(root) {
  const area = join(root, ...COMMIT_WORKTREE_AREA);
  assert.deepEqual(existsSync(area) ? readdirSync(area) : [], [], "the temporary worktree area must be empty again");
  assert.equal(git(root, ["worktree", "list", "--porcelain"]).split("\n").filter((line) => line.startsWith("worktree ")).length, 1, "git must not list a leftover worktree");
}

test("root-bound calibration follows reciprocal Git lineage and refuses copied or changed associations", async () => {
  await withFixture('node -e "process.exit(0)"', async root => {
    const before = observeCheckout(root);
    const parent = mkdtempSync(join(tmpdir(), "r2-lineage-"));
    const heldParent = lstatSync(parent);
    const linked = join(parent, "different-checkout-name");
    const unrelated = join(parent, basename(root));
    const calibrationPath = ".claude/pipeline.json";
    const bytes = readFileSync(join(root, calibrationPath));
    try {
      git(root, ["worktree", "add", "--detach", linked, before.head]);
      const identity = readProjectCalibrationIdentity({ rootDir: linked });
      assert.equal(identity.status, "resolved");
      assert.equal(identity.project, basename(root));
      assert.equal(identity.rootSha256, buildRootProjectCalibrationIdentity({ rootDir: root }).rootSha256);
      assert.equal(identity.identityMode, "registered-worktree");
      assert.notEqual(identity.checkoutRootSha256, identity.rootSha256);
      mkdirSync(join(unrelated, ".claude"), { recursive: true });
      writeFileSync(join(unrelated, calibrationPath), bytes);
      git(unrelated, ["init", "-q"]);
      git(unrelated, ["remote", "add", "origin", root]);
      assert.equal(readProjectCalibrationIdentity({ rootDir: unrelated }).code, "PCI-ROOT-MISMATCH", "same name, copied root hash and origin do not grant lineage");
      const unbound = join(parent, "unbound");
      mkdirSync(join(unbound, ".claude"), { recursive: true });
      writeFileSync(join(unbound, calibrationPath), bytes);
      assert.equal(readProjectCalibrationIdentity({ rootDir: unbound }).code, "PCI-ROOT-MISMATCH");
      const forged = join(parent, "forged");
      mkdirSync(join(forged, ".claude"), { recursive: true });
      writeFileSync(join(forged, calibrationPath), bytes);
      writeFileSync(join(forged, ".git"), readFileSync(join(linked, ".git")));
      assert.equal(readProjectCalibrationIdentity({ rootDir: forged }).code, "PCI-ROOT-MISMATCH", "copied Git pointer lacks reciprocal registration");
      writeFileSync(join(linked, calibrationPath), `${bytes.toString().trim()}\n\n`);
      assert.equal(readProjectCalibrationIdentity({ rootDir: linked }).code, "PCI-ROOT-MISMATCH", "changed candidate bytes cannot borrow original identity");
      writeFileSync(join(linked, calibrationPath), bytes);
      const admin = git(linked, ["rev-parse", "--absolute-git-dir"]);
      const pointer = readFileSync(join(admin, "gitdir"));
      writeFileSync(join(admin, "gitdir"), join(forged, ".git"));
      assert.equal(readProjectCalibrationIdentity({ rootDir: linked }).code, "PCI-ROOT-MISMATCH", "forged reverse registration is refused");
      writeFileSync(join(admin, "gitdir"), pointer);
      commitFile(unrelated, [calibrationPath], "copied identity in unrelated repository");
      const foreignLinked = join(parent, "foreign-linked");
      git(unrelated, ["worktree", "add", "--detach", foreignLinked, "HEAD"]);
      git(unrelated, ["config", "core.worktree", root]);
      assert.equal(readProjectCalibrationIdentity({ rootDir: foreignLinked }).code, "PCI-ROOT-MISMATCH", "an unrelated common directory cannot assert the original root through Git configuration");
      git(unrelated, ["config", "--unset", "core.worktree"]);
      git(unrelated, ["worktree", "remove", "--force", foreignLinked]);
    } finally {
      git(root, ["worktree", "remove", "--force", linked]);
      const settledParent = lstatSync(parent);
      if (heldParent.dev === settledParent.dev && heldParent.ino === settledParent.ino) rmSync(parent, { recursive: true, force: true });
    }
    assert.deepEqual(observeCheckout(root), before);
  });
});

test("changed committed calibration fails named Verify without green evidence or checkout mutation", async () => {
  await withFixture('node -e "process.exit(0)"', async root => {
    const first = git(root, ["rev-parse", "HEAD"]);
    const path = join(root, ".claude", "pipeline.json");
    const original = readFileSync(path);
    writeFileSync(path, `${original.toString().trim()}\n\n`);
    const changed = commitFile(root, [".claude/pipeline.json"], "changed calibration bytes");
    writeFileSync(path, original);
    commitFile(root, [".claude/pipeline.json"], "original calibration restored");
    const before = observeCheckout(root);
    mkdirSync(join(root, "evidence"));
    writeFileSync(join(root, "evidence", "changed.json"), "stale green");
    await assert.rejects(() => produceVerifyEvidence({ rootDir: root, mode: "critic", base: first,
      commit: changed, outPath: "evidence/changed.json" }),
    error => error.code === "VEP-CALIBRATION" && /PCI-ROOT-MISMATCH/u.test(error.message));
    assert.equal(existsSync(join(root, "evidence", "changed.json")), false);
    assert.deepEqual(observeCheckout(root), before);
    assertNoCommitWorktree(root);
  });
});

test("named Verify refuses original calibration drift before publishing candidate evidence", async () => {
  await withFixture("node -e \"require('fs').appendFileSync(process.env.R2_DRIFT_CALIBRATION,String.fromCharCode(10))\"", async root => {
    const path = join(root, ".claude", "pipeline.json");
    const bytes = readFileSync(path);
    const before = observeCheckout(root);
    const previous = process.env.R2_DRIFT_CALIBRATION;
    process.env.R2_DRIFT_CALIBRATION = path;
    try {
      await assert.rejects(() => produceVerifyEvidence({ rootDir: root, mode: "critic", commit: before.head,
        outPath: "evidence/drift.json" }), error => error.code === "VEP-DRIFT");
      assert.notDeepEqual(readFileSync(path), bytes, "the configured command really changed the original calibration");
      assert.equal(existsSync(join(root, "evidence", "drift.json")), false);
      assertNoCommitWorktree(root);
    } finally {
      writeFileSync(path, bytes);
      if (previous === undefined) delete process.env.R2_DRIFT_CALIBRATION;
      else process.env.R2_DRIFT_CALIBRATION = previous;
    }
    assert.deepEqual(observeCheckout(root), before);
  });
});

test("Critic evidence for a named earlier commit is bound to it, leaves a dirty checkout untouched, and the preflight accepts it", async () => {
  // Passes only inside a clean checkout of the OLDER commit: the shared checkout has a different spec.md.
  await withFixture(`node -e "process.exit(require('fs').readFileSync('specs/spec.md','utf8').startsWith('# Older')?0:7)"`, async (root) => {
    const { first, older, olderTree, head } = olderCandidateBehindDirtyHead(root);
    assert.notEqual(older, head);
    const before = observeCheckout(root);
    assert.match(before.status, /README\.md/u);
    assert.match(before.status, /\?\? untracked-note\.txt/u);

    const result = await produceVerifyEvidence({ rootDir: root, outPath: "evidence/critic-older.json", mode: "critic", base: first, commit: older });

    assert.equal(result.status, "passed");
    assert.equal(result.outPath, join(root, "evidence", "critic-older.json"));
    assert.equal(result.evidence.commit, older);
    assert.equal(result.evidence.tree, olderTree);
    assert.deepEqual(result.evidence.candidate, { commit: older, tree: olderTree });
    assert.equal(result.evidence.exitCode, 0);
    assert.equal(result.evidence.selection.mode, "critic");
    assert.equal(result.evidence.selection.candidateCommit, older);
    assert.deepEqual(JSON.parse(readFileSync(join(root, "evidence", "critic-older.json"), "utf8")), result.evidence);
    assert.deepEqual(readdirSync(join(root, "evidence")), ["critic-older.json"], "the evidence file is the only thing written into the checkout");

    assert.deepEqual(observeCheckout(root), before, "HEAD, status, every tracked and untracked byte and the worktree list are unchanged");
    assertNoCommitWorktree(root);

    const accepted = preflightCriticDispatch({ root, base: first, candidate: older, specPath: "specs/spec.md", guardrailPaths: [], evidencePaths: ["evidence/critic-older.json"] });
    assert.deepEqual(accepted.candidate, { commit: older, tree: olderTree });
    assert.deepEqual(accepted.evidence.map(({ path, candidate }) => ({ path, candidate })), [{ path: "evidence/critic-older.json", candidate: { commit: older, tree: olderTree } }]);
    assert.throws(() => preflightCriticDispatch({ root, base: first, candidate: head, specPath: "specs/spec.md", guardrailPaths: [], evidencePaths: ["evidence/critic-older.json"] }),
      (error) => error.code === "CDP-EVIDENCE-BINDING", "the evidence must not satisfy any other commit");
  });
});

test("a failed run for a named earlier commit still removes its temporary worktree and leaves no consumable evidence", async () => {
  await withFixture('node -e "process.exit(3)"', async (root) => {
    const { first, older } = olderCandidateBehindDirtyHead(root);
    mkdirSync(join(root, "evidence"), { recursive: true });
    writeFileSync(join(root, "evidence", "critic-older.json"), "stale evidence from an earlier attempt\n");
    const before = observeCheckout(root);
    await assert.rejects(
      () => produceVerifyEvidence({ rootDir: root, outPath: "evidence/critic-older.json", mode: "critic", base: first, commit: older }),
      (error) => error instanceof VerifyEvidenceError && error.code === "VEP-VERIFY-FAILED" && /"suite":"configured-verify","exitCode":3/u.test(error.message),
    );
    assert.equal(existsSync(join(root, "evidence", "critic-older.json")), false, "a failed replacement must not leave the stale green behind");
    assert.deepEqual(observeCheckout(root), before);
    assertNoCommitWorktree(root);
  });
});

test("a named commit that is not a local object is refused with a typed code that names it, before anything changes", async () => {
  await withFixture('node -e "process.exit(0)"', async (root) => {
    const { first } = olderCandidateBehindDirtyHead(root);
    mkdirSync(join(root, "evidence"), { recursive: true });
    writeFileSync(join(root, "evidence", "critic-older.json"), "prior evidence\n");
    const before = observeCheckout(root);
    const absent = "f".repeat(40);
    await assert.rejects(
      () => produceVerifyEvidence({ rootDir: root, outPath: "evidence/critic-older.json", mode: "critic", base: first, commit: absent }),
      (error) => error instanceof VerifyEvidenceError && error.code === "VEP-COMMIT-NOT-LOCAL" && error.message.includes(absent),
    );
    await assert.rejects(
      () => produceVerifyEvidence({ rootDir: root, outPath: "evidence/critic-older.json", mode: "critic", commit: "not-a-ref" }),
      (error) => error instanceof VerifyEvidenceError && error.code === "VEP-COMMIT-INVALID" && error.message.includes("not-a-ref"),
    );
    await assert.rejects(
      () => produceVerifyEvidence({ rootDir: root, outPath: "evidence/critic-older.json", mode: "critic", commit: "--upload-pack=x" }),
      (error) => error instanceof VerifyEvidenceError && error.code === "VEP-COMMIT-INVALID",
    );
    assert.equal(readFileSync(join(root, "evidence", "critic-older.json"), "utf8"), "prior evidence\n", "a refusal leaves prior evidence alone");
    assert.deepEqual(observeCheckout(root), before);
    assertNoCommitWorktree(root);
  });
});

test("a named commit is refused for the release and push lanes, the Critic-bound options and an action event, with the repair named", async () => {
  await withFixture('node -e "process.exit(0)"', async (root) => {
    const commit = git(root, ["rev-parse", "HEAD"]);
    const before = observeCheckout(root);
    for (const options of [{ mode: "release" }, { mode: "push" }, { mode: "candidate", criticPacketId: "a".repeat(32) }, { mode: "candidate", criticReverifyReceiptId: "b".repeat(64) }, { mode: "critic", eventOutPath: "evidence/actions/verify.json" }]) {
      await assert.rejects(
        () => produceVerifyEvidence({ rootDir: root, outPath: "evidence/never.json", commit, ...options }),
        (error) => error instanceof VerifyEvidenceError && error.code === "VEP-COMMIT-MODE" && /without --commit/u.test(error.message),
      );
    }
    assert.deepEqual(observeCheckout(root), before);
    assert.equal(existsSync(join(root, "evidence")), false);
    assertNoCommitWorktree(root);
  });
});

test("the CLI accepts --commit and reports the named commit", async () => {
  await withFixture('node -e "process.exit(0)"', async (root) => {
    const { first, older, olderTree } = olderCandidateBehindDirtyHead(root);
    const script = fileURLToPath(new URL("./verify-evidence-producer.mjs", import.meta.url));
    const result = spawnSync(process.execPath, [script, "--root", root, "--mode", "critic", "--base", first, "--commit", older, "--out", "evidence/cli-older.json"], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    // Single-line progress events precede the pretty-printed result, whose first line is a lone "{".
    const output = JSON.parse(result.stdout.slice(result.stdout.search(/^\{$/mu)));
    assert.equal(output.status, "passed");
    assert.deepEqual(output.candidate, { commit: older, tree: olderTree });
    assert.equal(JSON.parse(readFileSync(join(root, "evidence", "cli-older.json"), "utf8")).commit, older);
    assertNoCommitWorktree(root);
    const missing = spawnSync(process.execPath, [script, "--root", root, "--commit", "f".repeat(40)], { encoding: "utf8" });
    assert.equal(missing.status, 2);
    assert.match(missing.stderr, /VEP-COMMIT-NOT-LOCAL/u);
    assert.match(spawnSync(process.execPath, [script, "--help"], { encoding: "utf8" }).stdout, /--commit <sha>/u);
  });
});

test("a named candidate prepares committed npm dependencies before Verify without copying checkout packages", async () => {
  const scratch = tmpdir();
  mkdirSync(scratch, { recursive: true });
  const root = mkdtempSync(join(scratch, "g22-project-"));
  const bin = mkdtempSync(join(scratch, "g22-bin-"));
  try {
    mkdirSync(join(root, ".claude"));
    const identity = buildRootProjectCalibrationIdentity({ rootDir: root });
    writeFileSync(join(root, ".claude", "pipeline.json"), JSON.stringify({ project: basename(root), projectIdentity: { schema: identity.schema, kind: identity.kind, rootSha256: identity.rootSha256 }, verify: "node -e \"process.exit(require('fs').existsSync('node_modules/.g22-ready')?0:9)\"" }));
    writeFileSync(join(root, ".gitignore"), "/evidence/\n/node_modules/\n");
    writeFileSync(join(root, "README.md"), "first\n");
    prepareConsumerVerify({ rootDir: root });
    git(root, ["init", "-q"]);
    commitFile(root, [".claude/pipeline.json", ".gitignore", "README.md", "project/consumer-verify.mjs"], "first");
    const first = git(root, ["rev-parse", "HEAD"]);
    writeFileSync(join(root, "package.json"), JSON.stringify({ name: "g22", version: "1.0.0", packageManager: "npm@10.0.0", dependencies: { dep: "1.0.0", other: "2.0.0" } }));
    writeFileSync(join(root, "package-lock.json"), JSON.stringify({ name: "g22", version: "1.0.0", lockfileVersion: 3, packages: { "": { dependencies: { other: "2.0.0", dep: "1.0.0" } }, "node_modules/dep": { version: "1.0.0" }, "node_modules/other": { version: "2.0.0" } } }));
    const candidate = commitFile(root, ["package.json", "package-lock.json"], "candidate with dependencies");
    writeFileSync(join(root, "README.md"), "later\n");
    commitFile(root, ["README.md"], "later head");
    mkdirSync(join(root, "node_modules"));
    writeFileSync(join(root, "node_modules", ".g22-ready"), "host package");
    const fake = join(bin, "fake-npm.mjs");
    const log = join(bin, "calls.jsonl");
    writeFileSync(fake, `#!/usr/bin/env node\nimport { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';\nimport { join } from 'node:path';\nappendFileSync(process.env.G22_NPM_LOG, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd() }) + '\\n');\nif (process.argv[2] === '--version') console.log('10.0.0');\nelse if (process.env.G22_NPM_FAIL === '1') process.exitCode = 7;\nelse { mkdirSync('node_modules'); writeFileSync(join('node_modules', '.g22-ready'), 'prepared'); }\n`);
    chmodSync(fake, 0o755);
    const priorLog = process.env.G22_NPM_LOG;
    process.env.G22_NPM_LOG = log;
    const prepareDependencies = ({ root: worktree, commit }) => prepareCommitWorktreeDependencies({ root: worktree, commit, npmExecutable: process.execPath, npmPrefixArgs: [fake] });
    try {
      const originalCheckout = observeCheckout(root);
      await assert.rejects(() => produceVerifyEvidence({ rootDir: root, outPath: "evidence/g22.json", mode: "critic", base: first, commit: candidate, prepareDependencies: () => ({ status: "not-required" }) }),
        error => error.code === "VEP-VERIFY-FAILED", "the original unprepared worktree must fail its configured test");
      assert.equal(existsSync(join(root, "evidence", "g22.json")), false);
      const result = await produceVerifyEvidence({ rootDir: root, outPath: "evidence/g22.json", mode: "critic", base: first, commit: candidate, prepareDependencies });
      assert.equal(result.status, "passed");
      assert.equal(result.evidence.commit, candidate);
      assert.equal(readFileSync(join(root, "node_modules", ".g22-ready"), "utf8"), "host package");
      assert.deepEqual(observeCheckout(root), originalCheckout, "original branch, HEAD, index, runtime and package bytes survive success");
      const calls = readFileSync(log, "utf8").trim().split("\n").map(JSON.parse);
      assert.deepEqual(calls.map(call => call.argv), [["--version"], ["ci", "--ignore-scripts", "--no-audit", "--no-fund"]]);
      assert.equal(calls[0].cwd, calls[1].cwd);
      assert.notEqual(calls[0].cwd, root);
      assertNoCommitWorktree(root);
      process.env.G22_NPM_FAIL = "1";
      await assert.rejects(() => produceVerifyEvidence({ rootDir: root, outPath: "evidence/g22.json", mode: "critic", base: first, commit: candidate, prepareDependencies }),
        error => error.code === "VEP-DEPENDENCY-SETUP");
      assert.equal(existsSync(join(root, "evidence", "g22.json")), false);
      assertNoCommitWorktree(root);
      assert.deepEqual(observeCheckout(root), originalCheckout, "dependency failure preserves the original checkout and packages");
      assert.throws(() => prepareCommitWorktreeDependencies({ root, commit: candidate, npmExecutable: process.execPath, npmPrefixArgs: [fake] }),
        error => error.code === "VEP-DEPENDENCY-CANDIDATE");
      unlinkSync(join(root, "package-lock.json"));
      const missingLock = commitFile(root, ["package-lock.json"], "missing lock");
      await assert.rejects(() => produceVerifyEvidence({ rootDir: root, outPath: "evidence/g22.json", mode: "critic", base: first, commit: missingLock, prepareDependencies }),
        error => error.code === "VEP-DEPENDENCY-LOCK");
      assert.equal(existsSync(join(root, "evidence", "g22.json")), false);
      assertNoCommitWorktree(root);
      writeFileSync(join(root, "package-lock.json"), JSON.stringify({ lockfileVersion: 3, packages: { "": { dependencies: { dep: "2.0.0" } } } }));
      const staleLock = commitFile(root, ["package-lock.json"], "stale lock");
      await assert.rejects(() => produceVerifyEvidence({ rootDir: root, outPath: "evidence/g22.json", mode: "critic", base: first, commit: staleLock, prepareDependencies }),
        error => error.code === "VEP-DEPENDENCY-LOCK");
      assertNoCommitWorktree(root);
    } finally {
      if (priorLog === undefined) delete process.env.G22_NPM_LOG; else process.env.G22_NPM_LOG = priorLog;
      delete process.env.G22_NPM_FAIL;
    }
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(bin, { recursive: true, force: true }); }
});

/** D174 (PF-81): a tiny real git repo whose single commit carries the given files; a stub manager script that logs argv. */
function pnpmCandidate({ files, stubVersion = "9.1.0" }) {
  const root = mkdtempSync(join(tmpdir(), "d174-pnpm-"));
  const bin = mkdtempSync(join(tmpdir(), "d174-pnpm-bin-"));
  git(root, ["init", "-q", "--initial-branch=main"]);
  for (const [name, content] of Object.entries(files)) writeFileSync(join(root, name), content);
  git(root, ["add", ...Object.keys(files)]);
  git(root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "candidate"]);
  const log = join(bin, "calls.jsonl");
  const stub = join(bin, "stub-pnpm.mjs");
  writeFileSync(stub, `import { appendFileSync } from 'node:fs';\nappendFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)) + '\\n');\nif (process.argv[2] === '--version') console.log(${JSON.stringify(stubVersion)});\n`);
  const prepare = () => prepareCommitWorktreeDependencies({ root, commit: git(root, ["rev-parse", "HEAD"]), pnpmExecutable: process.execPath, pnpmPrefixArgs: [stub] });
  const calls = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map(JSON.parse) : []);
  return { prepare, calls, cleanup: () => { rmSync(root, { recursive: true, force: true }); rmSync(bin, { recursive: true, force: true }); } };
}
const d174Manifest = (extra = {}) => JSON.stringify({ name: "d174", version: "1.0.0", dependencies: { dep: "1.0.0" }, ...extra });

test("D174 a committed pnpm-lock.yaml with packageManager pnpm is prepared with a frozen-lockfile install", () => {
  const c = pnpmCandidate({ files: { "package.json": d174Manifest({ packageManager: "pnpm@9.1.0" }), "pnpm-lock.yaml": "lockfileVersion: '9.0'\n" } });
  try {
    assert.deepEqual(c.prepare(), { status: "prepared", manager: "pnpm@9.1.0" });
    assert.deepEqual(c.calls(), [["--version"], ["install", "--frozen-lockfile", "--ignore-scripts"]]);
  } finally { c.cleanup(); }
});

test("D174 a project with neither lockfile is refused naming both supported lockfiles", () => {
  const c = pnpmCandidate({ files: { "package.json": d174Manifest({ packageManager: "pnpm@9.1.0" }) } });
  try {
    assert.throws(() => c.prepare(), error => error.code === "VEP-DEPENDENCY-LOCK"
      && error.message.includes("package-lock.json (npm) or pnpm-lock.yaml (pnpm)"));
    assert.deepEqual(c.calls(), []);
  } finally { c.cleanup(); }
});

test("D174 both lockfiles committed is refused naming both", () => {
  const c = pnpmCandidate({ files: { "package.json": d174Manifest({ packageManager: "pnpm@9.1.0" }), "pnpm-lock.yaml": "x\n", "package-lock.json": "{}" } });
  try {
    assert.throws(() => c.prepare(), error => error.code === "VEP-DEPENDENCY-LOCK"
      && error.message.includes("package-lock.json") && error.message.includes("pnpm-lock.yaml"));
    assert.deepEqual(c.calls(), []);
  } finally { c.cleanup(); }
});

test("D174 packageManager npm with only pnpm-lock.yaml is refused as a manager mismatch", () => {
  const c = pnpmCandidate({ files: { "package.json": d174Manifest({ packageManager: "npm@10.0.0" }), "pnpm-lock.yaml": "x\n" } });
  try {
    assert.throws(() => c.prepare(), error => error.code === "VEP-DEPENDENCY-MANAGER"
      && error.message.includes("npm") && error.message.includes("pnpm"));
    assert.deepEqual(c.calls(), []);
  } finally { c.cleanup(); }
});

test("D174 a pnpm lockfile without an exact pnpm packageManager is refused", () => {
  const c = pnpmCandidate({ files: { "package.json": d174Manifest(), "pnpm-lock.yaml": "x\n" } });
  try {
    assert.throws(() => c.prepare(), error => error.code === "VEP-DEPENDENCY-MANAGER"
      && error.message === "Commit packageManager: pnpm@<exact-version> in package.json before --commit Verify.");
  } finally { c.cleanup(); }
});

test("D174 an available pnpm of a different version is refused before any install", () => {
  const c = pnpmCandidate({ files: { "package.json": d174Manifest({ packageManager: "pnpm@9.1.0" }), "pnpm-lock.yaml": "x\n" }, stubVersion: "8.0.0" });
  try {
    assert.throws(() => c.prepare(), error => error.code === "VEP-DEPENDENCY-MANAGER");
    assert.deepEqual(c.calls(), [["--version"]]);
  } finally { c.cleanup(); }
});

test("candidate npm preparation uses the existing closed Windows shim vector outside the worktree", () => {
  const nodeDirectory = "C:\\tools\\node";
  const candidate = "C:\\project\\candidate";
  const cmd = "C:\\Windows\\System32\\cmd.exe";
  const npm = `${nodeDirectory}\\npm.CMD`;
  const files = new Set([npm.toLowerCase(), cmd.toLowerCase(), `${candidate}\\npm.CMD`.toLowerCase()]);
  const lstatSyncFn = (path) => {
    if (!files.has(path.toLowerCase())) { const error = new Error("ENOENT"); error.code = "ENOENT"; throw error; }
    return { isFile: () => true, isSymbolicLink: () => false };
  };
  const options = { root: candidate, resolutionCwd: nodeDirectory, platform: "win32",
    environment: { PATH: nodeDirectory, PATHEXT: ".CMD", SystemRoot: "C:\\Windows" }, lstatSyncFn };
  const version = planCommitNpmInvocation(["--version"], options);
  const install = planCommitNpmInvocation(["ci", "--ignore-scripts", "--no-audit", "--no-fund"], options);
  assert.equal(version.executable, cmd);
  assert.deepEqual(version.args.slice(0, 4), ["/d", "/s", "/v:off", "/c"]);
  assert.match(version.args[4], /^""C:\\tools\\node\\npm\.CMD" "--version""$/u);
  assert.match(install.args[4], /^""C:\\tools\\node\\npm\.CMD" "ci" "--ignore-scripts" "--no-audit" "--no-fund""$/u);
  assert.equal(install.options.cwd, candidate);
  assert.equal(install.options.shell, false);
  assert.equal(install.options.windowsVerbatimArguments, true);
  assert.throws(() => planCommitNpmInvocation(["a&b"], options), error => error.code === "CAPTURE-EVIDENCE-WINDOWS-NPM-ARGUMENT-UNSUPPORTED");
});

// C66 TF3B (ADR-0122 Decision 3, AC-175): one shared receipt finder. The Critic diagnostic is derived from the whole-project receipt of a --reuse-product Verify of the SAME commit, tree and exact command;
// the drift rules stay where they are (planVerifyResume), the finder only builds the same registration and policy a candidate-mode Verify builds. Anything else is null and the diagnostic runs its suite.
import * as tf3bProducer from "./verify-evidence-producer.mjs";
import { defaultDeps } from "./critic-delta-round.mjs";
import { compileVerifySuites } from "./verify-journal.mjs";
import { consumerVerifyPolicy, readConsumerVerifyConfiguration } from "../lib/consumer-verify.mjs";
import { sealVerifySuiteReceipt } from "../lib/verify-resume.mjs";
const TF3B_COMMAND = "node --version";
const tf3bSha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const tf3bRunDir = (root, result) => join(root, ".git/agent-pipeline/verify/runs", result.evidence.verifyRun.runId);
const tf3bArtifact = (runDir, folder, extension) => join(runDir, folder, `${verifySuiteArtifactName("configured-verify")}.${extension}`);
const tf3bFind = (root, extra = {}) => tf3bProducer.findReusableProductReceipt({ root, commit: git(root, ["rev-parse", "HEAD"]), tree: git(root, ["rev-parse", "HEAD^{tree}"]), command: ["node", "--version"], ...extra });
const tf3bCommit = (root, message, extra = []) => git(root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", ...extra, "-qm", message]);

test("C66 TF3B (f) the extracted registration and policy digest are byte-identical to what a real Verify run recorded", async () => {
  await withFixture(TF3B_COMMAND, async (root) => {
    const result = await produceVerifyEvidence({ rootDir: root, reuseProduct: true });
    const manifest = JSON.parse(readFileSync(join(tf3bRunDir(root, result), "manifest.json"), "utf8"));
    const commit = git(root, ["rev-parse", "HEAD"]), tree = git(root, ["rev-parse", "HEAD^{tree}"]);
    const planned = tf3bProducer.planVerifyRegistration({ root, mode: "candidate", base: null, commit, configuration: readConsumerVerifyConfiguration(root), file: assertConsumerVerifyAdapter(root), attempt: "0".repeat(32), reuseProductSuite: true });
    const compiled = compileVerifySuites({ repoRoot: root, suites: planned.suites, candidateTree: tree });
    assert.deepEqual(manifest.suites.map((suite) => suite.id).sort(), compiled.map((suite) => suite.id).sort(), "the same registered suites");
    // the two always-rechecked suites carry the per-call attempt token in their arguments; every other registration is attempt-independent and must match the recorded one exactly
    for (const suite of compiled.filter((entry) => !["baseline-manifest", "baseline-security"].includes(entry.id))) assert.deepEqual(manifest.suites.find((entry) => entry.id === suite.id), suite, suite.id);
    assert.equal(planned.fullSuite.args[2], `command-${tf3bSha(TF3B_COMMAND)}`);
    const policy = tf3bProducer.verifyRunPolicySha256(tf3bProducer.verifyRunPolicyInputs(consumerVerifyPolicy(root), planned.selection));
    assert.equal(manifest.policySha256, policy, "the policy digest the run recorded");
    assert.equal(result.evidence.verifyRun.policySha256, policy);
  });
});

test("C66 TF3B (g) after a --reuse-product Verify the finder returns that run's whole-project receipt and its intact log; it compares the command exactly and never throws", async () => {
  await withFixture(TF3B_COMMAND, async (root) => {
    assert.equal(tf3bFind(root), null, "no receipt yet");
    const result = await produceVerifyEvidence({ rootDir: root, reuseProduct: true });
    const found = tf3bFind(root);
    assert.ok(found, "a receipt of the same commit, tree and command is found");
    assert.equal(found.receipt.suite, "configured-verify");
    assert.equal(found.receipt.exitCode, 0);
    assert.equal(found.receipt.runId, result.evidence.verifyRun.runId);
    assert.equal(tf3bSha(found.logBytes), found.receipt.log.fileSha256);
    assert.equal(found.receiptSha256, found.receipt.receiptSha256);
    assert.match(found.receiptSha256, /^[a-f0-9]{64}$/u);
    for (const command of [["node", "--version", "x"], ["node"], ["node", "--versio"], ["node", " --version"], ["node", "", "--version"], [], "node --version", null]) assert.equal(tf3bFind(root, { command }), null, JSON.stringify(command));
    const outside = mkdtempSync(join(tmpdir(), "tf3b-not-a-repository-"));
    try { assert.equal(tf3bFind(root, { root: outside }), null, "a root that is no repository"); assert.equal(tf3bFind(root, { root: undefined }), null, "a missing root"); } finally { rmSync(outside, { recursive: true, force: true }); }
  });
});

test("C66 TF3B (h) every drift is null: a plain Verify, another commit with the same tree, another tree, a failed receipt, an altered log, a truncated log", async () => {
  await withFixture(TF3B_COMMAND, async (root) => {
    await produceVerifyEvidence({ rootDir: root });
    assert.equal(tf3bFind(root), null, "a Verify without the opt-in leaves a per-call argument, so no reusable receipt");
  });
  await withFixture(TF3B_COMMAND, async (root) => {
    await produceVerifyEvidence({ rootDir: root, reuseProduct: true });
    const old = { commit: git(root, ["rev-parse", "HEAD"]), tree: git(root, ["rev-parse", "HEAD^{tree}"]) };
    assert.ok(tf3bFind(root));
    tf3bCommit(root, "same tree, other commit", ["--allow-empty"]);
    assert.equal(git(root, ["rev-parse", "HEAD^{tree}"]), old.tree, "premise: the tree is unchanged");
    assert.equal(tf3bFind(root), null, "another commit with the same tree");
    assert.equal(tf3bFind(root, old), null, "the earlier commit is no longer the checked-out candidate");
    writeFileSync(join(root, "README.md"), "another tree\n");
    git(root, ["add", "README.md"]);
    tf3bCommit(root, "another tree");
    assert.equal(tf3bFind(root), null, "another tree");
  });
  await withFixture("node --no-such-flag-tf3b", async (root) => {
    await assert.rejects(() => produceVerifyEvidence({ rootDir: root, reuseProduct: true }), /VEP-VERIFY-FAILED|Required consumer Verify/u);
    assert.equal(tf3bFind(root, { command: ["node", "--no-such-flag-tf3b"] }), null, "a failed receipt is never reused");
  });
  await withFixture(TF3B_COMMAND, async (root) => {
    const result = await produceVerifyEvidence({ rootDir: root, reuseProduct: true });
    const runDir = tf3bRunDir(root, result);
    const receiptPath = tf3bArtifact(runDir, "receipts", "json");
    const original = readFileSync(receiptPath, "utf8"), log = readFileSync(tf3bArtifact(runDir, "logs", "log"));
    assert.ok(tf3bFind(root), "premise: reusable before the tampering");
    const { schema: omittedSchema, receiptSha256: omittedDigest, ...body } = JSON.parse(original);
    writeFileSync(receiptPath, `${JSON.stringify(sealVerifySuiteReceipt({ ...body, log: { ...body.log, truncated: true } }))}\n`);
    assert.equal(tf3bFind(root), null, "a truncated log");
    writeFileSync(receiptPath, original);
    assert.ok(tf3bFind(root), "premise: reusable again");
    writeFileSync(tf3bArtifact(runDir, "logs", "log"), Buffer.concat([log, Buffer.from("altered\n")]));
    assert.equal(tf3bFind(root), null, "an altered log");
  });
});

test("C66 TF3B (i) the diagnostic CLI derives from the receipt of a same-command Verify and runs the command as before for any other command", async () => {
  await withFixture(TF3B_COMMAND, async (root) => {
    await produceVerifyEvidence({ rootDir: root, reuseProduct: true });
    const found = tf3bFind(root);
    const script = fileURLToPath(new URL("./critic-diagnostic-evidence.mjs", import.meta.url));
    const cli = (name, command) => spawnSync(process.execPath, [script, "--root", root, "--spec", "README.md", "--log", `evidence/${name}.log`, "--out", `evidence/${name}.json`, "--", ...command], { encoding: "utf8" });
    const derived = cli("derived", ["node", "--version"]);
    assert.equal(derived.status, 0, derived.stderr);
    const value = JSON.parse(readFileSync(join(root, "evidence/derived.json"), "utf8"));
    assert.equal(value.assurance, "verify-receipt-derived");
    assert.ok(readFileSync(join(root, value.targeted.log.path), "utf8").includes(`assurance: verify-receipt-derived\nreceiptSha256: ${found.receiptSha256}\n`));
    const other = cli("other", ["node", "-e", "process.exit(0)"]);
    assert.equal(other.status, 0, other.stderr);
    const captured = JSON.parse(readFileSync(join(root, "evidence/other.json"), "utf8"));
    assert.equal(captured.assurance, "captured-process-output-not-host-attested");
    assert.ok(!readFileSync(join(root, captured.targeted.log.path), "utf8").includes("receiptSha256:"));
  });
});

// C72 W1-C (B26, AC-264 is the closest accepted criterion): the finder may be asked for the receipt of an EARLIER candidate while HEAD is past it (the delta round after evidence-only commits). The exact-HEAD rule is the default;
// with `allowFollowers` the receipt stays bound to exactly the given commit and tree, and a commit that is no ancestor of HEAD, another tree or another commit is null.
test("C72 W1-C (j) allowFollowers finds the receipt of the candidate behind later commits, bound to exactly its commit and tree; the default is unchanged and every other binding is null", async () => {
  await withFixture(TF3B_COMMAND, async (root) => {
    writeFileSync(join(root, "README.md"), "a candidate with a parent\n");
    git(root, ["add", "README.md"]);
    tf3bCommit(root, "the candidate");
    await produceVerifyEvidence({ rootDir: root, reuseProduct: true });
    const old = { commit: git(root, ["rev-parse", "HEAD"]), tree: git(root, ["rev-parse", "HEAD^{tree}"]) };
    tf3bCommit(root, "a follower commit", ["--allow-empty"]);
    assert.equal(tf3bFind(root, old), null, "without the flag the receipt of an earlier commit is not found (the exact-HEAD rule)");
    const found = tf3bFind(root, { ...old, allowFollowers: true });
    assert.ok(found, "with the flag the receipt of the candidate behind a follower is found");
    assert.equal(found.receipt.candidate.commit, old.commit);
    assert.equal(found.receipt.candidate.tree, old.tree);
    // the delta round driver's own use of the finder (critic-delta-round.mjs, real git and the real configuration): the configured Verify command, only for the candidate the receipt is bound to
    const deps = defaultDeps(root);
    assert.deepEqual(deps.reusableVerifyCommand(root, old.commit), ["node", "--version"]);
    assert.equal(deps.reusableVerifyCommand(root, "HEAD"), null, "the follower itself has no receipt");
    assert.equal(tf3bFind(root, { ...old, tree: "b".repeat(40), allowFollowers: true }), null, "another tree");
    assert.equal(tf3bFind(root, { ...old, commit: "c".repeat(40), allowFollowers: true }), null, "a commit that does not exist");
    assert.equal(tf3bFind(root, { allowFollowers: true }), null, "HEAD itself is another commit than the one the receipt is bound to");
    writeFileSync(join(root, "README.md"), "a code change after the candidate\n");
    git(root, ["add", "README.md"]);
    tf3bCommit(root, "a follower that changes the tree");
    assert.ok(tf3bFind(root, { ...old, allowFollowers: true }), "the receipt stays bound to the candidate's own tree; whether the followers are evidence-only is the caller's check");
    assert.equal(tf3bFind(root, { ...old, tree: git(root, ["rev-parse", "HEAD^{tree}"]), allowFollowers: true }), null, "HEAD's tree is not the candidate's tree");
  });
});

// C68 D6 (VEP-DRIFT, consumer report of 2026-11-27): the baseline-security suite writes evidence/security-latest*.json into the repository; in a
// project whose own .gitignore lacks /evidence/ those three producer-written outputs made the candidate dirty. They join the producer's own outputs;
// every other new path still makes the run dirty or drifted.
const SECURITY_OUTPUTS = ["evidence/security-latest.json", "evidence/security-latest.v2.json", "evidence/security-latest.v2.verdict.json"];
function withSecurityGateNoEvidenceIgnore(root) {
  writeFileSync(join(root, ".gitignore"), "node_modules/\n");
  writeFileSync(join(root, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\ngates:\n  security:\n    mode: warn\n    type: automated\n");
  commitAll(root, "security gate without an evidence ignore line");
}

test("C68 D6 VEP-DRIFT: a project .gitignore without /evidence/ runs baseline-security and the run stays free of drift, the three outputs untracked", async () => {
  await withFixture('node -e "process.exit(0)"', async (root) => {
    withSecurityGateNoEvidenceIgnore(root);
    const result = await produceVerifyEvidence({ rootDir: root, mode: "candidate", outPath: "out/verify.json" });
    assert.equal(result.status, "passed");
    assert.ok(result.evidence.steps.some((step) => step.name === "baseline-security" && step.exitCode === 0), "baseline-security ran");
    for (const path of SECURITY_OUTPUTS) assert.equal(existsSync(join(root, path)), true, `${path} was written by the run`);
    assert.match(git(root, ["status", "--porcelain", "--untracked-files=all"]), /evidence\/security-latest\.json/u, "premise: the outputs are visible to git status");
    // A leftover from the previous run is the producer's own file at the start check of the next run.
    const second = await produceVerifyEvidence({ rootDir: root, mode: "candidate", outPath: "out/verify.json" });
    assert.equal(second.status, "passed", "the first run's security outputs must not poison the second");
  });
});

test("C68 D6 VEP-DRIFT: a foreign untracked file still makes the start dirty and a file written during the run still yields VEP-DRIFT", async () => {
  await withFixture('node -e "process.exit(0)"', async (root) => {
    withSecurityGateNoEvidenceIgnore(root);
    writeFileSync(join(root, "evidence-notes.txt"), "foreign\n");
    const dirty = await produceVerifyEvidence({ rootDir: root, mode: "candidate", outPath: "out/verify.json" });
    assert.equal(dirty.status, "dirty", "a foreign file is not exempt");
  });
  await withFixture(`node -e "require('fs').writeFileSync('stray.txt','x')"`, async (root) => {
    withSecurityGateNoEvidenceIgnore(root);
    await assert.rejects(() => produceVerifyEvidence({ rootDir: root, mode: "candidate", outPath: "out/verify.json" }), (error) => error.code === "VEP-DRIFT");
  });
});

test("C93-5 P2-2b: dirty Verify result/evidence includes capped dirtyPaths, untrackedPaths, and diagnosticSummary naming untracked analysis files while failing closed", async () => {
  await withFixture('node -e "require(\'fs\').writeFileSync(\'should-not-run.marker\', \'x\')"', async (root) => {
    mkdirSync(join(root, "docs"), { recursive: true });
    writeFileSync(join(root, "docs", "analysis-notes.md"), "# Analysis\n");
    writeFileSync(join(root, "README.md"), "# Fixture\n\nmodified\n");
    const result = await produceVerifyEvidence({ rootDir: root, mode: "candidate", outPath: "evidence/verify.json" });
    assert.equal(result.status, "dirty");
    assert.equal(result.evidence.exitCode, 1);
    assert.deepEqual(result.evidence.steps, [{ name: "candidate-preflight", exitCode: 1 }]);
    assert.equal(existsSync(join(root, "should-not-run.marker")), false, "fail-closed: verify command does not run on dirty tree");
    assert.ok(Array.isArray(result.dirtyPaths) && result.dirtyPaths.includes("docs/analysis-notes.md") && result.dirtyPaths.includes("README.md"));
    assert.ok(Array.isArray(result.untrackedPaths) && result.untrackedPaths.includes("docs/analysis-notes.md"));
    assert.equal(result.untrackedPaths.includes("README.md"), false);
    assert.deepEqual(result.evidence.dirtyPaths, result.dirtyPaths);
    assert.deepEqual(result.evidence.untrackedPaths, result.untrackedPaths);
    assert.match(result.diagnosticSummary, /docs\/analysis-notes\.md/u);
    assert.match(result.diagnosticSummary, /README\.md/u);
    assert.equal(result.evidence.diagnosticSummary, result.diagnosticSummary);

    for (let i = 0; i < 25; i += 1) writeFileSync(join(root, `extra-${String(i).padStart(2, "0")}.md`), "x\n");
    const capped = await produceVerifyEvidence({ rootDir: root, mode: "candidate", outPath: "evidence/verify.json" });
    assert.equal(capped.status, "dirty");
    assert.ok(capped.dirtyPaths.length <= 20, `dirtyPaths should be capped, got ${capped.dirtyPaths.length}`);
    assert.ok(capped.untrackedPaths.length <= 20, `untrackedPaths should be capped, got ${capped.untrackedPaths.length}`);
  });
});

test("C112 (AGY111-7): resolveTriageOnlyReuseAncestor accepts pure close-metadata commits and rejects product, spec, or .gitleaksignore changes", async () => {
  const { resolveTriageOnlyReuseAncestor } = await import("./verify-evidence-producer.mjs");
  await withFixture('node -e "process.exit(0)"', async (root) => {
    const base = git(root, ["rev-parse", "HEAD"]);
    mkdirSync(join(root, "specs/feat-a/evidence"), { recursive: true });
    mkdirSync(join(root, "audit-bundles/feat-a/c1"), { recursive: true });
    mkdirSync(join(root, "docs"), { recursive: true });
    mkdirSync(join(root, "telemetry"), { recursive: true });
    writeFileSync(join(root, "specs/feat-a/evidence/tracked-close.json"), "{}\n");
    writeFileSync(join(root, "audit-bundles/feat-a/c1/README.md"), "# Bundle\n");
    writeFileSync(join(root, "docs/state.md"), "# State\n");
    writeFileSync(join(root, "telemetry/costs.md"), "| row |\n");
    commitAll(root, "chore(close): close metadata");
    const closeHead = git(root, ["rev-parse", "HEAD"]);
    assert.equal(resolveTriageOnlyReuseAncestor(root, closeHead)?.commit, base);
    writeFileSync(join(root, ".gitleaksignore"), "fp-1\n");
    commitAll(root, "chore: gitleaksignore");
    assert.equal(resolveTriageOnlyReuseAncestor(root, git(root, ["rev-parse", "HEAD"])), null);
    writeFileSync(join(root, "specs/feat-a/spec.md"), "# changed spec\n");
    commitAll(root, "docs: spec change");
    assert.equal(resolveTriageOnlyReuseAncestor(root, git(root, ["rev-parse", "HEAD"])), null);
  });
});

test("C115 (F-06): multi-hop close-metadata reuse covers .claude/pipeline-state.json + follow-up commits in candidate & push modes, while product edits and standalone release always rerun", async () => {
  const { resolveTriageOnlyReuseAncestors } = await import("./verify-evidence-producer.mjs");
  await withFixture('node -e "process.exit(0)"', async (root) => {
    const candidateCommit = git(root, ["rev-parse", "HEAD"]);
    const first = await produceVerifyEvidence({ rootDir: root, mode: "candidate", reuseProduct: true });
    assert.equal(first.evidence.steps.find((s) => s.name === "configured-verify").reused, false);
    // Hop 1: close commit touching .claude/pipeline-state.json + specs evidence + audit-bundles
    mkdirSync(join(root, ".claude"), { recursive: true });
    mkdirSync(join(root, "specs/feat-b/evidence"), { recursive: true });
    mkdirSync(join(root, "audit-bundles/feat-b/c1"), { recursive: true });
    writeFileSync(join(root, ".claude/pipeline-state.json"), '{"schema":"pipeline.state.v0","closedFeatures":[]}\n');
    writeFileSync(join(root, "specs/feat-b/evidence/tracked-close.json"), "{}\n");
    writeFileSync(join(root, "audit-bundles/feat-b/c1/README.md"), "# Close bundle\n");
    commitAll(root, "chore(close): close feature-b");
    const closeCommit = git(root, ["rev-parse", "HEAD"]);
    const frozenVerify = await produceVerifyEvidence({ rootDir: root, mode: "candidate", reuseProduct: true });
    assert.ok(reusedStepNames(frozenVerify).includes("configured-verify"), `candidate-frozen must reuse configured-verify across .claude/pipeline-state.json close commit: ${reusedStepNames(frozenVerify)}`);
    for (const name of ["baseline-manifest", "baseline-security"]) assert.ok(!reusedStepNames(frozenVerify).includes(name), `${name} must re-run fresh`);
    // Hop 2: follow-up evidence commit -> push mode --reuse-product reuses across 2 hops
    writeFileSync(join(root, "specs/feat-b/evidence/final-verify.json"), '{"ok":true}\n');
    commitAll(root, "chore(close): follow-up evidence");
    const followUpCommit = git(root, ["rev-parse", "HEAD"]);
    const chain = resolveTriageOnlyReuseAncestors(root, followUpCommit, null, 4);
    assert.deepEqual(chain.map((a) => a.commit), [closeCommit, candidateCommit]);
    const pushVerify = await produceVerifyEvidence({ rootDir: root, mode: "push", reuseProduct: true });
    assert.ok(reusedStepNames(pushVerify).includes("configured-verify"), `push --reuse-product must reuse across 2 metadata hops: ${reusedStepNames(pushVerify)}`);
    for (const name of ["baseline-manifest", "baseline-security"]) assert.ok(!reusedStepNames(pushVerify).includes(name), `${name} must re-run fresh in push mode`);
    // Standalone release without a Critic packet still fails closed at Critic admission
    await assert.rejects(
      () => produceVerifyEvidence({ rootDir: root, mode: "release", reuseProduct: true }),
      (error) => error instanceof VerifyEvidenceError && error.code === "VEP-CRITIC-REQUIRED",
    );
    // --no-reuse always reruns configured-verify even on an unchanged metadata-only chain
    const noReuse = await produceVerifyEvidence({ rootDir: root, mode: "push", reuseProduct: true, reuseReceipts: false });
    assert.ok(!reusedStepNames(noReuse).includes("configured-verify"), "--no-reuse must rerun configured-verify");
    // Any 1-byte product change breaks the chain and reruns configured-verify
    writeFileSync(join(root, "README.md"), "1-byte product change\n");
    commitAll(root, "feat: product edit");
    assert.deepEqual(resolveTriageOnlyReuseAncestors(root, git(root, ["rev-parse", "HEAD"]), null, 4), []);
    const afterEdit = await produceVerifyEvidence({ rootDir: root, mode: "push", reuseProduct: true });
    assert.ok(!reusedStepNames(afterEdit).includes("configured-verify"), "product edit must invalidate reuse");
  });
});
