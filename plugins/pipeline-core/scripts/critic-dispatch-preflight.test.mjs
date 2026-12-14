#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { registerTestCaseCompletion } from "../lib/test-case-completion.mjs";
const completionCases = [];
function test(name, run) { completionCases.push({id: "CDPF" + String(completionCases.length + 1).padStart(3, "0"), name, run}); }

import { CriticDispatchPreflightError, EVIDENCE_SWEEP_SCHEMA, criticDispatchPreflightRefusalLine, enumerateEvidenceArtifacts, preflightCriticDispatch, parseCriticDispatchPreflightArgs } from "./critic-dispatch-preflight.mjs";
import * as preflightModule from "./critic-dispatch-preflight.mjs";
import * as cdpSupport from "../lib/critic-dispatch-preflight-cli-support.mjs";
import { isSuccessfulSpawn } from "../lib/successful-spawn.mjs";
import childProcess from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { syncBuiltinESMExports } from "node:module";
import { fileURLToPath } from "node:url";
import { planVerifySelection, verifyEvidenceSatisfiesBoundary } from "../lib/verify-selection.mjs";
import { produceCriticDiagnostic } from "../lib/critic-diagnostic-producer.mjs";
import { defaultDeps } from "./critic-delta-round.mjs";
import { runCriticDiagnosticCli, CRITIC_DIAGNOSTIC_EVIDENCE_HELP } from "./critic-diagnostic-evidence.mjs";
import { compileCriticReviewLineage } from "../lib/critic-review-lineage.mjs";
import { admitSessionCriticReview } from "./session-critic-finalizer.mjs";
import * as readModule from "../lib/session-critic-finalizer-read.mjs";
import { dispatchFindings } from "../lib/dispatch-policy.mjs";
import { CRITIC_DISPATCH_PROSE } from "../hooks/antigravity-pretool-guard.mjs";
import { loadRunnerProfilesV3Registry } from "../lib/runner-profiles-v3.mjs";
import { sha256Canonical } from "../lib/review-economy.mjs";
import { criticCourseRepair } from "../lib/critic-course-admission.mjs";
import { CRITIC_CORRECTION_INPUT_BINDINGS_SCHEMA, CriticCorrectionInputBindingsError, FINDING_RECORDS_FIELD, bindingsRoleCounts, criticExcludedRole, deriveCriticCorrectionInputBindings } from "../lib/critic-correction-input-bindings.mjs";
import { resolveMiniDirectTaskId } from "../lib/critic-packet-preflight-read.mjs";

function verifyValue(commit, tree, exitCode = 0) {
  return { schema: "pipeline.verify-evidence.v0", commit, tree, exitCode, steps: [{ name: "fixture-check", exitCode }], selection: planVerifySelection({ mode: "critic", candidateCommit: commit, registeredSuiteIds: ["fixture-check"], policy: { schema: "pipeline.verify-selection.v1", baseline: ["fixture-check"], areas: [{ id: "all", paths: ["**"], suites: ["fixture-check"] }] } }) };
}

function git(root, args) {
  const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
  assert.equal(isSuccessfulSpawn(result), true, `git ${args.join(" ")}: ${String(result.stderr)}`);
  return String(result.stdout).trim();
}
function sha256(bytes) { return createHash("sha256").update(bytes).digest("hex"); }
function commit(root, message) {
  git(root, ["add", "."]);
  git(root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", message]);
  return git(root, ["rev-parse", "HEAD"]);
}
// C71 F: `zone` makes the candidate's Spec declare a critical zone (`specs/**`, which the candidate diff touches) and binds exactly those bytes in the
// project state as the signed Spec, the only way a review is selected for the high-risk Critic. Without it no zone is declared.
const ZONE_SPEC_TEXT = "# Spec\n\n## Critical zones\n\n- `specs/**` — fixture zone: the signed Spec itself is the critical surface\n";
/** The project state of an approved plan (schema v9) whose design-approval binding names `specPath` with the digest of `text`: the signed Spec. */
function writeSignedSpecState(root, specPath, text) {
  const state = { planApproved: true, planApproval: { schema: "pipeline.plan-approval.v9", designApprovalBinding: { sources: { spec: { path: specPath, sha256: sha256(Buffer.from(text, "utf8")) } } } } };
  writeFileSync(join(root, ".claude", "pipeline-state.json"), `${JSON.stringify(state)}\n`);
}
function fixture(zone = false) {
  const root = mkdtempSync(join(tmpdir(), "critic-dispatch-preflight-"));
  mkdirSync(join(root, ".claude"), { recursive: true });
  mkdirSync(join(root, "governance", "guidelines"), { recursive: true });
  mkdirSync(join(root, "governance", "policies"), { recursive: true });
  mkdirSync(join(root, "specs"), { recursive: true });
  mkdirSync(join(root, "evidence"), { recursive: true });
  git(root, ["init", "-q"]);
  writeFileSync(join(root, ".claude", "pipeline.yaml"), "governance:\n  guidelines_path: governance/guidelines\n  policies_path: governance/policies\n");
  writeFileSync(join(root, "governance", "guidelines", "review.md"), "Review changed code.\n");
  writeFileSync(join(root, "governance", "policies", "checklist.md"), "- verify\n");
  writeFileSync(join(root, "specs", "spec.md"), "# Spec\n");
  const base = commit(root, "base");
  writeFileSync(join(root, "specs", "spec.md"), zone ? ZONE_SPEC_TEXT : "# Spec\n\nchanged\n");
  const candidate = commit(root, "candidate");
  const tree = git(root, ["rev-parse", "HEAD^{tree}"]);
  if (zone) writeSignedSpecState(root, "specs/spec.md", ZONE_SPEC_TEXT);
  writeFileSync(join(root, "evidence", "verify.json"), `${JSON.stringify(verifyValue(candidate, tree))}\n`);
  writeFileSync(join(root, "evidence", "verify-root.json"), `${JSON.stringify(verifyValue(candidate, tree))}\n`);
  writeFileSync(join(root, "evidence", "verify-canonical.json"), `${JSON.stringify({ ...verifyValue(candidate, tree), candidate: { start: { status: "clean" }, finish: { status: "clean" }, binding: "exact" } })}\n`);
  writeFileSync(join(root, "evidence", "prior-critic.json"), `${JSON.stringify({ candidate: { commit: base, tree: git(root, ["rev-parse", `${base}^{tree}`]) } })}\n`);
  return { root, base, candidate, tree };
}
function input(fx, overrides = {}) {
  return {
    root: fx.root,
    base: fx.base,
    candidate: fx.candidate,
    specPath: "specs/spec.md",
    guardrailPaths: [],
    evidencePaths: ["evidence/verify.json"],
    priorCriticEvidencePath: "evidence/prior-critic.json",
    ...overrides,
  };
}

function registeredFourRoundFixture(roundCount = 4) {
  const fx = fixture();
  const featureId = "course-feature";
  const specPath = `specs/${featureId}/spec.md`;
  const manifestPath = `specs/${featureId}/lifecycle.json`;
  mkdirSync(join(fx.root, "specs", featureId, "evidence"), { recursive: true });
  const manifest = (artifacts) => ({ schema: "pipeline.feature-package.v1", feature: { id: featureId, rigor: 2 }, state: "approved", artifacts });
  writeFileSync(join(fx.root, specPath), "# Course feature\nround one\n");
  writeFileSync(join(fx.root, manifestPath), `${JSON.stringify(manifest([]))}\n`);
  const courseBase = commit(fx.root, "course genesis manifest");
  writeFileSync(join(fx.root, specPath), "# Course feature\nround one source\n");
  const commits = [commit(fx.root, "course round one candidate")];
  for (let round = 2; round <= roundCount; round += 1) {
    writeFileSync(join(fx.root, specPath), `# Course feature\nround ${round}\n`);
    commits.push(commit(fx.root, `course round ${round} candidate`));
  }
  const lineage = [];
  const invariantMap = { [specPath]: ["INV-1"] };
  for (let index = 0; index < commits.length; index += 1) {
    const base = index === 0 ? courseBase : commits[index - 1];
    const candidate = commits[index];
    const diffSha256 = sha256(`course-diff-${index}`);
    const packet = {
      packetId: String(index + 1).repeat(32),
      request: { projectId: "pipeline", taskId: "course-review", trigger: "T1" },
      candidate: { base, commit: candidate, tree: git(fx.root, ["rev-parse", `${candidate}^{tree}`]) },
      diff: { base, commit: candidate, path: ".git/review.diff", bytes: 1, sha256: diffSha256 },
      diffPaths: [specPath],
      bindings: { requestSha256: "a".repeat(64), diffPathsSha256: "b".repeat(64), governanceSha256: "c".repeat(64) },
    };
    const parent = lineage.at(-1) ?? null;
    lineage.push(compileCriticReviewLineage({
      packet, reviewId: `course-review-${index + 1}`, parent,
      packages: [{ id: featureId, subjectSha256: "d".repeat(64), changedPaths: [specPath], integrationEdges: ["course-edge"] }],
      coverage: { changedPaths: [specPath], acceptanceIds: ["NVA-A54-5"], integrationEdges: ["course-edge"], complete: true, receiptSha256: "e".repeat(64) },
      lane: { laneId: `independent-${index + 1}`, contextSha256: String(index + 1).repeat(64), evidenceSha256: "1".repeat(64) },
      verdict: { status: "findings", schemaValid: true, resultSha256: "2".repeat(64), failure: null },
      findings: [{ id: "finding-1", priorFindingId: index === 0 ? null : "finding-1", severity: "high", status: "open", evidenceSha256: "3".repeat(64) }],
      correction: index === 0 ? null : { commit: candidate, deltaSha256: diffSha256, impactSha256: sha256Canonical(["course-edge"]) },
      invalidation: { kind: "none", reason: null, evidenceSha256: null },
      reviewAttempt: index === 0 ? { round: 1, correctionCommits: 0, requestedMode: "full" } : {
        round: index + 1, correctionCommits: index, requestedMode: "delta",
        base, head: candidate, tree: packet.candidate.tree,
        changedPaths: [specPath], changedBehaviorClaims: ["behavior-one"],
        priorReceipt: { id: "receipt-1", sha256: "4".repeat(64) },
        pathInvariantMap: invariantMap, pathInvariantMapSha256: sha256Canonical(invariantMap),
        coordinatorImpactConfirmed: true, trustBoundaryChanged: false, impactAmbiguous: false,
      },
    }));
  }
  const artifacts = lineage.map((record, index) => {
    const path = `specs/${featureId}/evidence/critic-review-${index + 1}.json`;
    const bytes = `${JSON.stringify(record)}\n`;
    writeFileSync(join(fx.root, path), bytes);
    return { class: "candidate-evidence", path, sha256: sha256(bytes), authority: false, mutability: "immutable", retention: "retain" };
  });
  writeFileSync(join(fx.root, manifestPath), `${JSON.stringify(manifest(artifacts))}\n`);
  commit(fx.root, `register ${roundCount} immutable course rounds`);
  writeFileSync(join(fx.root, specPath), "# Course feature\nround five candidate\n");
  const fifth = commit(fx.root, "fifth candidate");
  const tree = git(fx.root, ["rev-parse", `${fifth}^{tree}`]);
  writeFileSync(join(fx.root, "evidence", "verify-course.json"), `${JSON.stringify(verifyValue(fifth, tree))}\n`);
  return { ...fx, specPath, priorPath: artifacts.at(-1).path, reviewedCommit: commits.at(-1), fifth };
}

test("retained four-round history remains readable but cannot authorize dispatch without consumed journals", () => {
  const fx = registeredFourRoundFixture();
  try {
    const result = preflightCriticDispatch(input(fx, { base: fx.reviewedCommit, candidate: fx.fifth, specPath: fx.specPath, evidencePaths: ["evidence/verify-course.json"], priorCriticEvidencePath: fx.priorPath }));
    assert.equal(result.status, "unavailable", JSON.stringify(result));
    assert.equal(result.code, "CVL-COURSE-JOURNAL-UNAVAILABLE");
    assert.equal(result.dispatch.packetCreated, false);
    assert.equal(result.dispatch.childCreated, false);
  } finally { rmSync(fx.root, {recursive: true, force: true}); }
});

test("a fourth retained review cannot gain admission from finding prose alone", () => {
  const fx = registeredFourRoundFixture(3);
  try {
    const result = preflightCriticDispatch(input(fx, { base: fx.reviewedCommit, candidate: fx.fifth, specPath: fx.specPath, evidencePaths: ["evidence/verify-course.json"], priorCriticEvidencePath: fx.priorPath }));
    assert.equal(result.status, "unavailable", JSON.stringify(result));
    assert.equal(result.code, "CVL-COURSE-JOURNAL-UNAVAILABLE");
    assert.equal(result.dispatch.spawnAuthorized, false);
  } finally { rmSync(fx.root, {recursive: true, force: true}); }
});

for (const declared of [false, true, "unit-drift", "singleton", "wrong-main", "foreign-spec", "empty-range"]) test(`feature genesis ${declared === true ? "admits a fixed integrated review unit" : `refuses ${declared || "missing review-unit"}`}`, () => {
  const fx = fixture();
  try {
    rmSync(join(fx.root, "evidence"), {recursive: true, force: true});
    const featureId = "fresh-feature";
    const directory = join(fx.root, "specs", featureId);
    const specPath = `specs/${featureId}/spec.md`;
    const reviewSpecPath = declared === "foreign-spec" ? `specs/${featureId}/other-spec.md` : specPath;
    const manifestPath = `specs/${featureId}/lifecycle.json`;
    const diagnosticPath = `specs/${featureId}/evidence/diagnostic.json`;
    const logPath = `specs/${featureId}/evidence/targeted.log`;
    mkdirSync(join(directory, "evidence"), { recursive: true });
    const manifest = {schema: "pipeline.feature-package.v1", feature: {id: featureId, rigor: 2}, state: "approved", artifacts: []};
    writeFileSync(join(fx.root, manifestPath), JSON.stringify(manifest));
    writeFileSync(join(fx.root, specPath), "# Fresh feature\nAC-1: behavior boundary\n");
    manifest.artifacts.push({class: "spec", path: specPath, sha256: sha256(readFileSync(join(fx.root, specPath))), authority: true, mutability: "mutable", retention: "active"});
    if (declared) {
      const path = `specs/${featureId}/design/critic-review-unit.json`;
      mkdirSync(join(directory, "design"), {recursive: true});
      const logicalWorkIds = declared === "singleton" ? ["work-one"] : ["work-one", "work-two"];
      const unit = {schema: "pipeline.critic-review-unit.v1", kind: "feature-section", purpose: "Deliver one complete behavior boundary", specPath, logicalWorkIds, criterionIds: ["AC-1"], deliveryBoundary: {mainRef: declared === "wrong-main" ? "refs/heads/foreign-main" : git(fx.root, ["symbolic-ref", "HEAD"])}, singletonRationale: null};
      writeFileSync(join(fx.root, path), JSON.stringify(unit));
      manifest.artifacts.push({class: "design", path, sha256: sha256(readFileSync(join(fx.root, path))), authority: false, mutability: "immutable", retention: "retain"});
    }
    writeFileSync(join(fx.root, manifestPath), JSON.stringify(manifest));
    if (declared === "foreign-spec") writeFileSync(join(fx.root, reviewSpecPath), "# Different source scope\n");
    const base = commit(fx.root, "feature genesis manifest");
    if (declared === "unit-drift") {
      const path = join(directory, "design", "critic-review-unit.json");
      const unit = JSON.parse(readFileSync(path));
      unit.purpose = "New scope after declaring genesis";
      writeFileSync(path, JSON.stringify(unit));
    }
    writeFileSync(join(fx.root, specPath), "# Fresh feature\nchanged\n");
    const candidate = commit(fx.root, "fresh feature candidate");
    mkdirSync(join(fx.root, "evidence"));
    const diagnostic = produceCriticDiagnostic({root: fx.root, candidate, specPath: reviewSpecPath, guardrailPaths: [".claude/pipeline.yaml", "governance/guidelines/review.md", "governance/policies/checklist.md"], command: [process.execPath, "-e", "process.exit(0)"], logPath: "evidence/fresh-targeted.log"});
    writeFileSync(join(fx.root, logPath), readFileSync(join(fx.root, "evidence/fresh-targeted.log")));
    diagnostic.targeted.log.path = logPath;
    rmSync(join(fx.root, "evidence"), {recursive: true, force: true});
    writeFileSync(join(fx.root, diagnosticPath), JSON.stringify(diagnostic));
    for (const path of [diagnosticPath, logPath]) manifest.artifacts.push({class: "candidate-evidence", path, sha256: sha256(readFileSync(join(fx.root, path))), authority: false, mutability: "immutable", retention: "retain"});
    writeFileSync(join(fx.root, manifestPath), JSON.stringify(manifest));
    const registrationCommit = commit(fx.root, "register candidate-bound diagnostics");
    const request = input(fx, { base: declared === "empty-range" ? candidate : base, candidate, specPath: reviewSpecPath, evidencePaths: [diagnosticPath], priorCriticEvidencePath: null, courseContext: {featureId, registrationCommit, acceptedReference: null, criterionLocator: null, deltaRequestPath: null} });
    if (declared === "empty-range") {
      assert.throws(() => preflightCriticDispatch(request), error => error instanceof CriticDispatchPreflightError && error.code === "CDP-RANGE");
      return;
    }
    if (declared === "foreign-spec") {
      assert.throws(() => preflightCriticDispatch(request), error => error instanceof CriticDispatchPreflightError && error.code === "CDP-COURSE-CONTEXT");
      return;
    }
    const result = preflightCriticDispatch(request);
    if (!declared) {
      assert.equal(result.status, "refused", JSON.stringify(result));
      assert.equal(result.code, "CCA-REVIEW-UNIT-REQUIRED");
      assert.equal(result.dispatch.packetCreated, false);
      // PF-34: the refusal names the sanctioned route to the missing unit, not only the missing artifact.
      assert.equal(typeof result.repair, "string", JSON.stringify(result));
      assert.match(result.repair, /register-feature-package\.mjs --root <root> --add-review-unit/u);
      assert.match(result.repair, /commit both printed paths in one commit/u);
      assert.match(result.repair, /any base on the candidate history that already lists the feature manifest/u);
      assert.match(result.repair, /retained review keeps its first base/u);
      return;
    }
    if (typeof declared === "string") {
      assert.equal(result.status, "refused", JSON.stringify(result));
      assert.equal(result.code, {"unit-drift": "CGB-REVIEW-UNIT-BINDING", singleton: "CGB-SINGLETON-RATIONALE", "wrong-main": "CGB-MAIN-INTEGRATION", "foreign-spec": "CDP-COURSE-CONTEXT", "empty-range": "CCA-GENESIS-RANGE"}[declared]);
      assert.equal(result.dispatch.packetCreated, false);
      // The add-review-unit route repairs only the missing unit; every other refusal stays unannotated.
      assert.equal(Object.hasOwn(result, "repair"), false, JSON.stringify(result));
      return;
    }
    assert.equal(result.status, "packet-ready", JSON.stringify(result));
    assert.equal(result.coordinatorOnly.courseAdmission.featureId, featureId);
    assert.equal(result.coordinatorOnly.courseAdmission.round, 1);
    assert.equal(result.coordinatorOnly.courseAdmission.correctionCommits, 0);
    assert.equal(result.dispatch.childCreated, false);
  } finally { rmSync(fx.root, {recursive: true, force: true}); }
});

test("read-only dispatch preflight binds candidate, candidate-tree governance, and separate evidence", () => {
  const fx = fixture();
  const result = preflightCriticDispatch(input(fx));
  assert.equal(result.status, "packet-ready", JSON.stringify(result));
  assert.equal(result.candidate.commit, fx.candidate);
  assert.equal(result.candidate.tree, fx.tree);
  assert.equal(result.spec.path, "specs/spec.md");
  assert.deepEqual(result.guardrails.map(({ path }) => path), [".claude/pipeline.yaml", "governance/guidelines/review.md", "governance/policies/checklist.md"]);
  assert.equal(result.evidence[0].candidate.commit, fx.candidate);
  assert.equal(result.coordinatorOnly.priorCriticEvidence.path, "evidence/prior-critic.json");
  assert.equal(Object.hasOwn(result, "priorCriticEvidence"), false);
  assert.deepEqual(result.dispatch.reviewerInput, {
    baseCommit: fx.base,
    candidateCommit: fx.candidate,
    candidateTree: fx.tree,
    rulesetSha: fx.candidate,
    specPath: "specs/spec.md",
    governanceConstraintPaths: ["governance/guidelines", "governance/policies"],
    guardrailPaths: [".claude/pipeline.yaml", "governance/guidelines/review.md", "governance/policies/checklist.md"],
    evidencePaths: ["evidence/verify.json"],
  });
  assert.equal(JSON.stringify(result.dispatch.reviewerInput).includes("prior-critic"), false);
  assert.equal(result.dispatch.childCreated, false);
  assert.equal(result.dispatch.spawnAuthorized, false);
  assert.equal(result.dispatch.requiredNextGate, "session-critic-dispatch");
});

// N13 (Toolbox, 2026-10-29): the preflight asks the dispatch record admission when it is given the task id.
test("N13 preflight with --task-id refuses a task id no delivered record admits and says why; without it nothing changes", () => {
  const fx = fixture();
  const refusal = cdpRefusal(() => preflightCriticDispatch({ ...input(fx), taskId: "FRESH-critic-r2" }), "CDP-REVIEW-ADMISSION");
  assert.match(refusal.message, /Critic review admission would refuse task id FRESH-critic-r2/u);
  assert.match(refusal.message, /later Critic round carries the task id of its first delivery/u);
  const plain = preflightCriticDispatch(input(fx));
  assert.equal(plain.status, "packet-ready");
  assert.equal(Object.hasOwn(plain, "reviewAdmission"), false);
});

test("N13 the argument parser takes one safe --task-id and refuses a repeated or unsafe one", () => {
  const base = ["--root", ".", "--base", "a".repeat(40), "--candidate", "b".repeat(40), "--spec", "specs/spec.md"];
  assert.equal(parseCriticDispatchPreflightArgs([...base, "--task-id", "FIRST-1"]).taskId, "FIRST-1");
  assert.equal(Object.hasOwn(parseCriticDispatchPreflightArgs(base), "taskId"), false);
  cdpRefusal(() => parseCriticDispatchPreflightArgs([...base, "--task-id", "A", "--task-id", "B"]), "CDP-ARGUMENT");
  cdpRefusal(() => parseCriticDispatchPreflightArgs([...base, "--task-id", "../x"]), "CDP-ARGUMENT");
  cdpRefusal(() => parseCriticDispatchPreflightArgs([...base, "--task-id"]), "CDP-ARGUMENT");
});

test("reviewer input uses an empty governance-directory list when the manifest declares no governance block", () => {
  const fx = fixture();
  writeFileSync(join(fx.root, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\n");
  const candidate = commit(fx.root, "remove optional governance block");
  const tree = git(fx.root, ["rev-parse", "HEAD^{tree}"]);
  writeFileSync(join(fx.root, "evidence", "verify.json"), `${JSON.stringify(verifyValue(candidate, tree))}\n`);
  const result = preflightCriticDispatch(input(fx, { base: fx.candidate, candidate }));
  assert.equal(result.dispatch.reviewerInput.rulesetSha, candidate);
  assert.deepEqual(result.dispatch.reviewerInput.governanceConstraintPaths, []);
});

function traceabilityCandidate(fx, { soundToggle = true, mapOverride = null } = {}) {
  mkdirSync(join(fx.root, "src"), { recursive: true });
  writeFileSync(join(fx.root, "src", "game.js"), "window.addEventListener('keydown', onKey);\n");
  writeFileSync(join(fx.root, "index.html"), soundToggle
    ? "<button data-action=\"sound-toggle\">Sound</button>\n"
    : "<button>Play</button>\n");
  const map = mapOverride ?? {
    schema: "pipeline.requirement-traceability.v1",
    specPath: "specs/spec.md",
    specSha256: sha256(readFileSync(join(fx.root, "specs", "spec.md"))),
    criteria: [
      { id: "AC-KEYBOARD", predicate: "file-contains-literal", path: "src/game.js", literal: "keydown" },
      { id: "AC-SOUND-TOGGLE", predicate: "file-contains-literal", path: "index.html", literal: "data-action=\"sound-toggle\"" },
    ],
  };
  writeFileSync(join(fx.root, "specs", "spec.requirements.json"), `${JSON.stringify(map)}\n`);
  const candidate = commit(fx.root, "traceable candidate");
  const tree = git(fx.root, ["rev-parse", `${candidate}^{tree}`]);
  writeFileSync(join(fx.root, "evidence", "verify.json"), `${JSON.stringify(verifyValue(candidate, tree))}\n`);
  return { candidate, tree };
}

test("opt-in requirement map is candidate-bound, evaluated, and passed to the Critic as a constraint", () => {
  const fx = fixture();
  const traced = traceabilityCandidate(fx);
  const result = preflightCriticDispatch(input(fx, { base: fx.candidate, candidate: traced.candidate }));
  assert.equal(result.status, "packet-ready", JSON.stringify(result));
  assert.equal(result.requirementTraceability.mode, "declared");
  assert.deepEqual(result.requirementTraceability.criteria.map(({ id, status }) => ({ id, status })), [
    { id: "AC-KEYBOARD", status: "present" },
    { id: "AC-SOUND-TOGGLE", status: "present" },
  ]);
  assert.deepEqual(result.requirementTraceability.candidate, { commit: traced.candidate, tree: traced.tree });
  assert.ok(result.guardrails.some(({ path }) => path === "specs/spec.requirements.json"));
  assert.ok(result.dispatch.reviewerInput.guardrailPaths.includes("specs/spec.requirements.json"));
});

test("preflight rejects a specifically named absent requirement before packet-ready", () => {
  const fx = fixture();
  const traced = traceabilityCandidate(fx, { soundToggle: false });
  assert.throws(
    () => preflightCriticDispatch(input(fx, { base: fx.candidate, candidate: traced.candidate })),
    (error) => error instanceof CriticDispatchPreflightError
      && error.code === "CDP-REQUIREMENT-ABSENT"
      && error.message.includes("AC-SOUND-TOGGLE")
      && !error.message.includes("AC-KEYBOARD"),
  );
});

test("preflight rejects prose/command predicates instead of executing or inferring them", () => {
  const fx = fixture();
  const traced = traceabilityCandidate(fx, { mapOverride: {
    schema: "pipeline.requirement-traceability.v1",
    specPath: "specs/spec.md",
    specSha256: sha256(readFileSync(join(fx.root, "specs", "spec.md"))),
    criteria: [{ id: "AC-PLAYABILITY", predicate: "run-command", path: "src/game.js", command: "node game.js" }],
  } });
  assert.throws(
    () => preflightCriticDispatch(input(fx, { base: fx.candidate, candidate: traced.candidate })),
    (error) => error instanceof CriticDispatchPreflightError
      && error.code === "CDP-REQUIREMENT-MAP"
      && error.message.includes("RT-PREDICATE"),
  );
});

test("preflight rejects a stale requirement map after the candidate Spec changes", () => {
  const fx = fixture();
  const staleDigest = sha256(readFileSync(join(fx.root, "specs", "spec.md")));
  writeFileSync(join(fx.root, "specs", "spec.md"), "# Spec\n\nA newly named sound requirement.\n");
  const traced = traceabilityCandidate(fx, { mapOverride: {
    schema: "pipeline.requirement-traceability.v1",
    specPath: "specs/spec.md",
    specSha256: staleDigest,
    criteria: [{ id: "AC-KEYBOARD", predicate: "file-contains-literal", path: "src/game.js", literal: "keydown" }],
  } });
  assert.throws(
    () => preflightCriticDispatch(input(fx, { base: fx.candidate, candidate: traced.candidate })),
    (error) => error instanceof CriticDispatchPreflightError
      && error.code === "CDP-REQUIREMENT-MAP"
      && error.message.includes("RT-MAP-SPEC-DIGEST"),
  );
});

test("current-artifact preflight binds an unchanged artifact to the later candidate without inventing a range", () => {
  const fx = fixture();
  writeFileSync(join(fx.root, "governance", "policies", "checklist.md"), "- verify\n- later correction\n");
  const candidate = commit(fx.root, "later unrelated correction");
  const tree = git(fx.root, ["rev-parse", "HEAD^{tree}"]);
  writeFileSync(join(fx.root, "evidence", "verify.json"), `${JSON.stringify(verifyValue(candidate, tree))}\n`);
  const result = preflightCriticDispatch({
    root: fx.root, candidate, reviewScope: { kind: "current-artifacts", paths: ["specs/spec.md"] },
    specPath: "specs/spec.md", guardrailPaths: [], evidencePaths: ["evidence/verify.json"],
  });
  assert.equal(Object.hasOwn(result, "base"), false);
  assert.deepEqual(result.reviewScope, { kind: "current-artifacts", paths: ["specs/spec.md"] });
  assert.deepEqual(result.sourceCoverage.map(({ path, mode }) => ({ path, mode })), [{ path: "specs/spec.md", mode: "100644" }]);
  assert.equal(result.candidate.commit, candidate);
  assert.throws(() => preflightCriticDispatch({
    root: fx.root, base: fx.base, candidate, reviewScope: { kind: "current-artifacts", paths: ["specs/spec.md"] },
    specPath: "specs/spec.md", guardrailPaths: [], evidencePaths: ["evidence/verify.json"],
  }), (error) => error instanceof CriticDispatchPreflightError && error.code === "CDP-SCOPE-MIXED");
  for (const paths of [["specs\\spec.md"], ["specs/spec.md", "specs/spec.md"], ["specs/spec.md", "governance/policies/checklist.md"]]) {
    assert.throws(() => preflightCriticDispatch({
      root: fx.root, candidate, reviewScope: { kind: "current-artifacts", paths },
      specPath: "specs/spec.md", guardrailPaths: [], evidencePaths: ["evidence/verify.json"],
    }), (error) => error instanceof CriticDispatchPreflightError);
  }
});

test("current-artifact preflight keeps evidence small while admitting bounded large candidate sources", () => {
  const fx = fixture();
  writeFileSync(join(fx.root, "specs", "large.md"), "x".repeat((1024 * 1024) + 1));
  const candidate = commit(fx.root, "large candidate source");
  const tree = git(fx.root, ["rev-parse", "HEAD^{tree}"]);
  writeFileSync(join(fx.root, "evidence", "verify.json"), `${JSON.stringify(verifyValue(candidate, tree))}\n`);
  const result = preflightCriticDispatch({
    root: fx.root, candidate, reviewScope: { kind: "current-artifacts", paths: ["specs/large.md"] },
    specPath: "specs/spec.md", guardrailPaths: [], evidencePaths: ["evidence/verify.json"],
  });
  assert.equal(result.sourceCoverage[0].path, "specs/large.md");
  writeFileSync(join(fx.root, "evidence", "oversized.json"), "x".repeat((1024 * 1024) + 1));
  assert.throws(() => preflightCriticDispatch({
    root: fx.root, candidate, reviewScope: { kind: "current-artifacts", paths: ["specs/large.md"] },
    specPath: "specs/spec.md", guardrailPaths: [], evidencePaths: ["evidence/oversized.json"],
  }), (error) => error instanceof CriticDispatchPreflightError && error.code === "CDP-EVIDENCE-FILE");
});

test("rejects missing candidate-bound evidence, missing governance, and prior-evidence aliasing", () => {
  const fx = fixture();
  assert.throws(() => preflightCriticDispatch(input(fx, { evidencePaths: [] })), (error) => error instanceof CriticDispatchPreflightError && error.code === "CDP-EVIDENCE-REQUIRED");
  // Candidate 17 (Toolbox): the refusal names the producers and the flag instead of a bare sentence.
  assert.throws(() => preflightCriticDispatch(input(fx, { evidencePaths: [] })), (error) => {
    const reason = error.details?.reason ?? "";
    return error.code === "CDP-EVIDENCE-REQUIRED" && /--evidence <file>/u.test(reason)
      && /verify-evidence-producer\.mjs --root <root> --mode critic/u.test(reason)
      && /critic-diagnostic-evidence\.mjs/u.test(reason) && reason.includes(fx.candidate);
  });
  writeFileSync(join(fx.root, "evidence", "verify.json"), `${JSON.stringify({ candidate: { commit: fx.base, tree: fx.tree } })}\n`);
  assert.throws(() => preflightCriticDispatch(input(fx)), (error) => error instanceof CriticDispatchPreflightError && error.code === "CDP-EVIDENCE-BINDING");
  assert.throws(() => preflightCriticDispatch(input(fx, { priorCriticEvidencePath: "evidence/verify.json" })), (error) => error instanceof CriticDispatchPreflightError && error.code === "CDP-PRIOR-ALIASED");
  assert.throws(() => preflightCriticDispatch(input(fx, { guardrailPaths: ["governance/policies/missing.md"] })), (error) => error instanceof CriticDispatchPreflightError && error.code === "CDP-CANDIDATE-PATH");
});

test("accepts the root candidate binding used by canonical Verify evidence", () => {
  const fx = fixture();
  const result = preflightCriticDispatch(input(fx, { evidencePaths: ["evidence/verify-root.json"] }));
  assert.equal(result.evidence[0].candidate.tree, fx.tree);
});

test("accepts canonical Verify evidence whose candidate field is only a run-status wrapper", () => {
  const fx = fixture();
  const result = preflightCriticDispatch(input(fx, { evidencePaths: ["evidence/verify-canonical.json"] }));
  assert.equal(result.evidence[0].candidate.commit, fx.candidate);
});

test("first Critic admits actual failed targeted diagnostics with full Verify not-run; arbitrary JSON and tampering fail", () => {
  const fx = fixture();
  try {
    const value = produceCriticDiagnostic({ root: fx.root, specPath: "specs/spec.md", guardrailPaths: [".claude/pipeline.yaml", "governance/guidelines/review.md", "governance/policies/checklist.md"], command: [process.execPath, "-e", "console.log('targeted failure detail'); process.exit(1)"], logPath: "evidence/targeted.log" });
    const evidencePath = join(fx.root, "evidence/diagnostics.json");
    writeFileSync(evidencePath, JSON.stringify(value));
    const call = () => preflightCriticDispatch(input(fx, { evidencePaths: ["evidence/diagnostics.json"] }));
    const result = call();
    assert.equal(result.status, "packet-ready", JSON.stringify(result));
    assert.equal(result.evidence[0].diagnostic.fullVerify, "not-run");
    assert.equal(result.evidence[0].diagnostic.targeted.status, "failed");
    for (const mutate of [v => { v.candidate.tree = "f".repeat(40); }, v => { v.spec.sha256 = "f".repeat(64); }, v => { v.targeted.log.sha256 = "f".repeat(64); }, v => { v.guardrails = []; }]) {
      const altered = structuredClone(value); mutate(altered); writeFileSync(evidencePath, JSON.stringify(altered));
      assert.throws(call);
    }
    writeFileSync(evidencePath, JSON.stringify({ candidate: value.candidate }));
    assert.throws(call, error => error.code === "CDP-EVIDENCE-SCHEMA");
    writeFileSync(evidencePath, JSON.stringify(value));
    rmSync(join(fx.root, value.targeted.log.path));
    assert.throws(call);
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

// C30F-G2: a diagnostic produced while only evidence-only commits follow the candidate binds the CANDIDATE and the preflight judges it exactly as one produced at the candidate.
test("C30F-G2 the preflight and the course admission accept a registered diagnostic produced behind an evidence-only follower, bound to the candidate", () => {
  const fx = fixture();
  try {
    const featureId = "follow-feat", dir = `specs/${featureId}`, manifestPath = `${dir}/lifecycle.json`;
    mkdirSync(join(fx.root, dir, "evidence"), { recursive: true }); mkdirSync(join(fx.root, dir, "design"), { recursive: true });
    writeFileSync(join(fx.root, `${dir}/spec.md`), "# Follow feature\nAC-1: behavior boundary\n");
    const unitPath = `${dir}/design/critic-review-unit.json`;
    writeFileSync(join(fx.root, unitPath), JSON.stringify({ schema: "pipeline.critic-review-unit.v1", kind: "feature-section", purpose: "Deliver one complete behavior boundary", specPath: `${dir}/spec.md`, logicalWorkIds: ["work-one", "work-two"], criterionIds: ["AC-1"], deliveryBoundary: { mainRef: git(fx.root, ["symbolic-ref", "HEAD"]) }, singletonRationale: null }));
    const manifest = { schema: "pipeline.feature-package.v1", feature: { id: featureId, rigor: 2 }, state: "approved", artifacts: [
      { class: "spec", path: `${dir}/spec.md`, sha256: sha256(readFileSync(join(fx.root, `${dir}/spec.md`))), authority: true, mutability: "mutable", retention: "active" },
      { class: "design", path: unitPath, sha256: sha256(readFileSync(join(fx.root, unitPath))), authority: false, mutability: "immutable", retention: "retain" }] };
    writeFileSync(join(fx.root, manifestPath), `${JSON.stringify(manifest)}\n`);
    git(fx.root, ["add", dir]);
    git(fx.root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "feature genesis"]);
    const base = git(fx.root, ["rev-parse", "HEAD"]);
    writeFileSync(join(fx.root, `${dir}/spec.md`), "# Follow feature\nchanged\n");
    git(fx.root, ["add", dir]);
    git(fx.root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "feature candidate"]);
    const candidate = git(fx.root, ["rev-parse", "HEAD"]);
    const body = "{\"note\":\"earlier round\"}\n";
    writeFileSync(join(fx.root, `${dir}/evidence/earlier.json`), body);
    manifest.artifacts.push({ class: "candidate-evidence", path: `${dir}/evidence/earlier.json`, sha256: sha256(body), authority: false, mutability: "immutable", retention: "retain" });
    writeFileSync(join(fx.root, manifestPath), `${JSON.stringify(manifest)}\n`);
    git(fx.root, ["add", dir]);
    git(fx.root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "evidence registered after the candidate"]);
    assert.notEqual(git(fx.root, ["rev-parse", "HEAD"]), candidate);
    const value = produceCriticDiagnostic({ root: fx.root, candidate, specPath: `${dir}/spec.md`, guardrailPaths: [".claude/pipeline.yaml", "governance/guidelines/review.md", "governance/policies/checklist.md"], command: [process.execPath, "-e", "process.exit(0)"], logPath: "evidence/follower-targeted.log" });
    assert.deepEqual(value.candidate, { commit: candidate, tree: git(fx.root, ["rev-parse", `${candidate}^{tree}`]) });
    assert.match(readFileSync(join(fx.root, "evidence/follower-targeted.log"), "utf8"), new RegExp(`head: ${git(fx.root, ["rev-parse", "HEAD"])}`, "u"), "the capture names HEAD, the follower, not the candidate");
    // Register it the way the course reads it (one evidence-only commit), then run the preflight with the registration commit.
    const diagnosticPath = `${dir}/evidence/diagnostic.json`, logPath = `${dir}/evidence/targeted.log`;
    writeFileSync(join(fx.root, logPath), readFileSync(join(fx.root, "evidence/follower-targeted.log")));
    writeFileSync(join(fx.root, diagnosticPath), JSON.stringify({ ...value, targeted: { ...value.targeted, log: { ...value.targeted.log, path: logPath } } }));
    for (const path of [diagnosticPath, logPath]) manifest.artifacts.push({ class: "candidate-evidence", path, sha256: sha256(readFileSync(join(fx.root, path))), authority: false, mutability: "immutable", retention: "retain" });
    writeFileSync(join(fx.root, manifestPath), `${JSON.stringify(manifest)}\n`);
    git(fx.root, ["add", dir]);
    git(fx.root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "register the candidate-bound diagnostic"]);
    const registrationCommit = git(fx.root, ["rev-parse", "HEAD"]);
    const result = preflightCriticDispatch(input(fx, { base, candidate, specPath: `${dir}/spec.md`, evidencePaths: [diagnosticPath], priorCriticEvidencePath: null, courseContext: { featureId, registrationCommit, acceptedReference: null, criterionLocator: null, deltaRequestPath: null } }));
    assert.equal(result.status, "packet-ready", JSON.stringify(result));
    assert.equal(result.candidate.commit, candidate);
    assert.equal(result.coordinatorOnly.courseAdmission.featureId, featureId);
    assert.equal(result.evidence[0].candidate.commit, candidate);
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

// C30F-G4 (Codex greenfield 2026-11-16): the first full review of the successor of a DISCARDED feature starts before the inherited implementation, i.e. before
// the successor manifest exists. Neutral ids only; the State records the predecessor as discarded in the working tree, like a real project.
function c30fG4Fixture({ supersedes = null, discarded = true, supersedesLate = false } = {}) {
  const fx = fixture();
  const featureId = "feature-a-successor", dir = `specs/${featureId}`, manifestPath = `${dir}/lifecycle.json`, unitPath = `${dir}/design/critic-review-unit.json`;
  const pre = git(fx.root, ["rev-parse", "HEAD"]);
  mkdirSync(join(fx.root, "src"), { recursive: true });
  writeFileSync(join(fx.root, "src", "inherited.mjs"), "export const inherited = 1;\n");
  git(fx.root, ["add", "src"]);
  git(fx.root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "inherited implementation of the discarded feature"]);
  mkdirSync(join(fx.root, dir, "evidence"), { recursive: true }); mkdirSync(join(fx.root, dir, "design"), { recursive: true });
  writeFileSync(join(fx.root, `${dir}/spec.md`), "# Successor feature\nAC-1: behavior boundary\n");
  writeFileSync(join(fx.root, unitPath), JSON.stringify({ schema: "pipeline.critic-review-unit.v1", kind: "feature-section", purpose: "Deliver one complete behavior boundary", specPath: `${dir}/spec.md`, logicalWorkIds: ["work-one", "work-two"], criterionIds: ["AC-1"], deliveryBoundary: { mainRef: git(fx.root, ["symbolic-ref", "HEAD"]) }, singletonRationale: null }));
  const manifest = { schema: "pipeline.feature-package.v1", feature: { id: featureId, rigor: 2 }, state: "approved", artifacts: [
    { class: "spec", path: `${dir}/spec.md`, sha256: sha256(readFileSync(join(fx.root, `${dir}/spec.md`))), authority: true, mutability: "mutable", retention: "active" },
    { class: "design", path: unitPath, sha256: sha256(readFileSync(join(fx.root, unitPath))), authority: false, mutability: "immutable", retention: "retain" }], ...(supersedes === null || supersedesLate ? {} : { supersedes }) };
  const write = () => writeFileSync(join(fx.root, manifestPath), `${JSON.stringify(manifest)}\n`);
  const save = (message) => { git(fx.root, ["add", dir]); git(fx.root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", message]); return git(fx.root, ["rev-parse", "HEAD"]); };
  write(); const introduced = save("successor feature genesis");
  writeFileSync(join(fx.root, `${dir}/spec.md`), "# Successor feature\nchanged\n");
  const candidate = save("successor candidate");
  const value = produceCriticDiagnostic({ root: fx.root, candidate, specPath: `${dir}/spec.md`, guardrailPaths: [".claude/pipeline.yaml", "governance/guidelines/review.md", "governance/policies/checklist.md"], command: [process.execPath, "-e", "process.exit(0)"], logPath: "evidence/successor-targeted.log" });
  const diagnosticPath = `${dir}/evidence/diagnostic.json`, logPath = `${dir}/evidence/targeted.log`;
  writeFileSync(join(fx.root, logPath), readFileSync(join(fx.root, "evidence/successor-targeted.log")));
  writeFileSync(join(fx.root, diagnosticPath), JSON.stringify({ ...value, targeted: { ...value.targeted, log: { ...value.targeted.log, path: logPath } } }));
  for (const path of [diagnosticPath, logPath]) manifest.artifacts.push({ class: "candidate-evidence", path, sha256: sha256(readFileSync(join(fx.root, path))), authority: false, mutability: "immutable", retention: "retain" });
  if (supersedesLate) manifest.supersedes = supersedes;
  write(); const registrationCommit = save("register the candidate-bound diagnostic");
  if (discarded) {
    writeFileSync(join(fx.root, ".claude", "pipeline-state.json"), JSON.stringify({ schema: "pipeline.state.v0", discardedFeatures: [{ id: "feature-a", planPath: "specs/feature-a/prd.md", phaseAtDiscard: "implementation", discardedAt: "2026-11-16T10:00:00.000Z", discardedBy: "Operator", reason: "abandoned", forCommit: null }] }));
  }
  // C30F-G4B: `successorOf` is the optional sixth key of the course context (the explicit predecessor input).
  const request = (base, successorOf = null) => input(fx, { base, candidate, specPath: `${dir}/spec.md`, evidencePaths: [diagnosticPath], priorCriticEvidencePath: null, courseContext: { featureId, registrationCommit, acceptedReference: null, criterionLocator: null, deltaRequestPath: null, ...(successorOf === null ? {} : { successorOf }) } });
  return { fx, featureId, pre, introduced, candidate, registrationCommit, request };
}
test("C30F-G4 (f) the preflight of the successor of a discarded feature reaches packet-ready over the whole inherited range, bound to the successor manifest", () => {
  const s = c30fG4Fixture({ supersedes: "feature-a" });
  try {
    const result = preflightCriticDispatch(s.request(s.pre));
    assert.equal(result.status, "packet-ready", JSON.stringify(result));
    assert.equal(result.coordinatorOnly.courseAdmission.featureId, "feature-a-successor");
    assert.equal(result.coordinatorOnly.courseAdmission.round, 1);
    assert.equal(result.base.commit, s.pre, "the reviewed range starts before the inherited implementation");
    assert.ok(git(s.fx.root, ["diff", "--name-only", result.base.commit, result.candidate.commit]).split("\n").includes("src/inherited.mjs"), "the inherited implementation is inside the reviewed diff");
  } finally { rmSync(s.fx.root, { recursive: true, force: true }); }
});
test("C30F-G4 (f2) without the predecessor relation the refusal text is the plain one, and with it a sibling base adds exactly one sentence and names no feature", () => {
  const plain = c30fG4Fixture();
  try {
    const refused = preflightCriticDispatch(plain.request(plain.pre));
    assert.equal(refused.code, "CCA-MANIFEST-READ", JSON.stringify(refused));
    assert.equal(refused.repair, criticCourseRepair("CCA-MANIFEST-READ"));
  } finally { rmSync(plain.fx.root, { recursive: true, force: true }); }
  // A predecessor declared only AFTER the candidate (the registration commit) is not read at the candidate: the plain refusal stands and the repair names the route.
  const declared = c30fG4Fixture({ supersedes: "feature-a", supersedesLate: true });
  try {
    const refused = preflightCriticDispatch(declared.request(declared.pre));
    assert.equal(refused.code, "CCA-MANIFEST-READ", JSON.stringify(refused));
    const plainText = criticCourseRepair("CCA-MANIFEST-READ");
    assert.ok(refused.repair.startsWith(plainText) && refused.repair.length > plainText.length);
    assert.equal(refused.repair, criticCourseRepair("CCA-MANIFEST-READ", { declaresPredecessor: true }));
    assert.doesNotMatch(refused.repair, /feature-a/u);
  } finally { rmSync(declared.fx.root, { recursive: true, force: true }); }
});
test("C30F-G4 (f3) a predecessor that the State does not record as discarded is not admitted", () => {
  const s = c30fG4Fixture({ supersedes: "feature-a", discarded: false });
  try {
    const refused = preflightCriticDispatch(s.request(s.pre));
    assert.notEqual(refused.status, "packet-ready", JSON.stringify(refused));
    assert.equal(refused.code, "CCA-ALIAS-MAPPING-UNAVAILABLE", JSON.stringify(refused));
  } finally { rmSync(s.fx.root, { recursive: true, force: true }); }
});
// C30F-G4B: an already registered successor holds supersedes:null (no writer sets it); the operator names the discarded predecessor with --successor-of.
test("C30F-G4B (f4) the preflight of a registered successor with supersedes:null reaches packet-ready over the inherited range when the predecessor is named, and only then", () => {
  const s = c30fG4Fixture();
  try {
    const refused = preflightCriticDispatch(s.request(s.pre));
    assert.equal(refused.code, "CCA-MANIFEST-READ", JSON.stringify(refused));
    const result = preflightCriticDispatch(s.request(s.pre, "feature-a"));
    assert.equal(result.status, "packet-ready", JSON.stringify(result));
    assert.equal(result.base.commit, s.pre, "the reviewed range starts before the inherited implementation");
    assert.ok(git(s.fx.root, ["diff", "--name-only", result.base.commit, result.candidate.commit]).split("\n").includes("src/inherited.mjs"));
    assert.equal(result.coordinatorOnly.courseAdmission.round, 1);
  } finally { rmSync(s.fx.root, { recursive: true, force: true }); }
});
test("C30F-G4B (f5) a predecessor the State does not record as discarded, or one that contradicts the manifest, is refused with the typed repair", () => {
  const s = c30fG4Fixture({ discarded: false });
  try {
    const refused = preflightCriticDispatch(s.request(s.pre, "feature-a"));
    assert.equal(refused.code, "CCA-SUCCESSOR-OF", JSON.stringify(refused));
    assert.notEqual(refused.status, "packet-ready");
    assert.equal(refused.repair, criticCourseRepair("CCA-SUCCESSOR-OF"));
  } finally { rmSync(s.fx.root, { recursive: true, force: true }); }
  const declared = c30fG4Fixture({ supersedes: "feature-a" });
  try {
    assert.equal(preflightCriticDispatch(declared.request(declared.pre, "feature-b")).code, "CCA-SUCCESSOR-OF");
    assert.equal(preflightCriticDispatch(declared.request(declared.pre, "feature-a")).status, "packet-ready");
  } finally { rmSync(declared.fx.root, { recursive: true, force: true }); }
});
test("C30F-G4B (f6) the course context takes successorOf only as a safe feature id, and --successor-of is a course selector read once", () => {
  const s = c30fG4Fixture();
  try {
    for (const bad of ["Not A Feature", "", 7, "../x"]) {
      assert.throws(() => preflightCriticDispatch(s.request(s.pre, bad)), (error) => error.code === "CDP-COURSE-CONTEXT", String(bad));
    }
    const base = ["--root", s.fx.root, "--base", s.pre, "--candidate", s.candidate, "--spec", "specs/feature-a-successor/spec.md", "--registration-commit", s.registrationCommit];
    assert.equal(parseCriticDispatchPreflightArgs([...base, "--successor-of", "feature-a"]).courseContext.successorOf, "feature-a");
    assert.equal(Object.hasOwn(parseCriticDispatchPreflightArgs(base).courseContext, "successorOf"), false, "absent without the flag: the context keeps its five keys");
    assert.throws(() => parseCriticDispatchPreflightArgs([...base, "--successor-of", "feature-a", "--successor-of", "feature-a"]), (error) => error.code === "CDP-ARGUMENT");
    assert.throws(() => parseCriticDispatchPreflightArgs([...base, "--successor-of", "Not A Feature"]), (error) => error.code === "CDP-ARGUMENT");
    assert.throws(() => parseCriticDispatchPreflightArgs([...base, "--successor-of"]), (error) => error.code === "CDP-ARGUMENT");
    // The registration commit is derived by the same admission, which must know the predecessor: without the flag nothing qualifies for a successor holding supersedes:null.
    const derived = ["--root", s.fx.root, "--base", s.pre, "--candidate", s.candidate, "--spec", "specs/feature-a-successor/spec.md"];
    assert.equal(parseCriticDispatchPreflightArgs([...derived, "--successor-of", "feature-a"]).courseContext.registrationCommit, s.registrationCommit);
    assert.equal(parseCriticDispatchPreflightArgs(derived).courseContext, undefined);
  } finally { rmSync(s.fx.root, { recursive: true, force: true }); }
});

test("failed canonical Verify admits review without satisfying final qualification", () => {
  const fx = fixture();
  try {
    const failed = verifyValue(fx.candidate, fx.tree, 1);
    writeFileSync(join(fx.root, "evidence/verify.json"), JSON.stringify(failed));
    assert.equal(preflightCriticDispatch(input(fx)).evidence[0].diagnostic.status, "failed");
    for (const boundary of ["candidate", "push", "release"]) assert.equal(verifyEvidenceSatisfiesBoundary(failed, boundary), false);
    failed.selection = { ...failed.selection, selectionSha256: "f".repeat(64) };
    writeFileSync(join(fx.root, "evidence/verify.json"), JSON.stringify(failed));
    assert.throws(() => preflightCriticDispatch(input(fx)), error => error.code === "CDP-EVIDENCE-MODE");
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

/**
 * A repository whose entire history is one commit -- the normal state of a
 * project that just adopted the Pipeline and produced its first feature
 * (AC-1/AC-2, 2026-08-08-verify-evidence-has-a-schema-consumers-and-no-producer.md).
 * `base` here is the git empty-tree OID: the only well-defined predecessor of
 * a root commit. No parent commit is fabricated anywhere in this fixture.
 */
function singleCommitFixture() {
  const root = mkdtempSync(join(tmpdir(), "critic-dispatch-preflight-root-"));
  mkdirSync(join(root, ".claude"), { recursive: true });
  mkdirSync(join(root, "governance", "guidelines"), { recursive: true });
  mkdirSync(join(root, "governance", "policies"), { recursive: true });
  mkdirSync(join(root, "specs"), { recursive: true });
  mkdirSync(join(root, "evidence"), { recursive: true });
  git(root, ["init", "-q"]);
  writeFileSync(join(root, ".claude", "pipeline.yaml"), "governance:\n  guidelines_path: governance/guidelines\n  policies_path: governance/policies\n");
  writeFileSync(join(root, "governance", "guidelines", "review.md"), "Review changed code.\n");
  writeFileSync(join(root, "governance", "policies", "checklist.md"), "- verify\n");
  writeFileSync(join(root, "specs", "spec.md"), "# Spec\n");
  const candidate = commit(root, "root commit");
  const tree = git(root, ["rev-parse", "HEAD^{tree}"]);
  writeFileSync(join(root, "evidence", "verify.json"), `${JSON.stringify(verifyValue(candidate, tree))}\n`);
  const emptyTree = spawnSync("git", ["-C", root, "hash-object", "-t", "tree", "--stdin"], { input: "", encoding: "utf8" });
  assert.equal(isSuccessfulSpawn(emptyTree), true, `git hash-object: ${String(emptyTree.stderr)}`);
  const base = String(emptyTree.stdout).trim();
  return { root, base, candidate, tree };
}

test("a repository with exactly one commit resolves the root commit as an ordinary base, not a refusal", () => {
  const fx = singleCommitFixture();
  try {
    const result = preflightCriticDispatch({
      root: fx.root,
      base: fx.base,
      candidate: fx.candidate,
      specPath: "specs/spec.md",
      guardrailPaths: [],
      evidencePaths: ["evidence/verify.json"],
    });
    assert.equal(result.status, "packet-ready", JSON.stringify(result));
    assert.equal(result.base.commit, null, "a root commit's base has no commit -- only the empty tree");
    assert.equal(result.base.tree, fx.base);
    assert.equal(result.candidate.commit, fx.candidate);
    assert.equal(result.candidate.tree, fx.tree);
    // AC-4: no history was invented anywhere -- the fixture's own log proves it.
    const log = git(fx.root, ["log", "--oneline"]).split("\n").filter(Boolean);
    assert.equal(log.length, 1);
  } finally {
    rmSync(fx.root, { recursive: true, force: true });
  }
});

test("a base ref that fails commit-peeling and is not the empty tree is still refused (unchanged behavior)", () => {
  const fx = fixture();
  const bogus = "0".repeat(40);
  assert.throws(
    () => preflightCriticDispatch(input(fx, { base: bogus })),
    (error) => error instanceof CriticDispatchPreflightError && error.code === "CDP-GIT",
  );
});

/**
 * Fixture reproducing the shape of the 2026-09-06 incident: the searched-for
 * task id is `NVA-B-DENIALCODE-1`; the real artifact that was missed is named
 * `2026-09-06-nva-b-denialcode-1-red.txt` -- lower-cased and carrying a date
 * prefix and a role suffix. A second sibling and an unrelated file are added
 * so the sweep is proven to be selective, not merely permissive.
 */
function evidenceSweepFixture() {
  const root = mkdtempSync(join(tmpdir(), "critic-dispatch-preflight-sweep-"));
  mkdirSync(join(root, "evidence"), { recursive: true });
  mkdirSync(join(root, "backlog", "evidence"), { recursive: true });
  mkdirSync(join(root, "specs", "some-feature", "evidence"), { recursive: true });
  writeFileSync(join(root, "evidence", "2026-09-06-nva-b-denialcode-1-red.txt"), "red\n");
  writeFileSync(join(root, "backlog", "evidence", "2026-09-06-nva-b-denialcode-1-green.txt"), "green\n");
  writeFileSync(join(root, "specs", "some-feature", "evidence", "unrelated.txt"), "unrelated\n");
  writeFileSync(join(root, "evidence", "NVA-B-OTHERTASK-1.json"), "{}\n");
  git(root, ["init", "-q"]);
  return { root };
}

test("evidence sweep finds the misplaced regression artifact by case-insensitive substring match, across a date prefix and a role suffix", () => {
  const fx = evidenceSweepFixture();
  try {
    const result = enumerateEvidenceArtifacts({ root: fx.root, taskId: "NVA-B-DENIALCODE-1" });
    assert.equal(result.schema, EVIDENCE_SWEEP_SCHEMA);
    const paths = result.matches.map(({ path }) => path).sort();
    assert.deepEqual(paths, [
      "backlog/evidence/2026-09-06-nva-b-denialcode-1-green.txt",
      "evidence/2026-09-06-nva-b-denialcode-1-red.txt",
    ]);
    assert.equal(result.matches.length, 2, "the unrelated task id and unrelated file must not match");
  } finally {
    rmSync(fx.root, { recursive: true, force: true });
  }
});

test("evidence sweep names each result's location class, distinguishing the ignored root directory from a tracked one", () => {
  const fx = evidenceSweepFixture();
  try {
    const result = enumerateEvidenceArtifacts({ root: fx.root, taskId: "NVA-B-DENIALCODE-1" });
    const byPath = new Map(result.matches.map((match) => [match.path, match.locationClass]));
    assert.match(byPath.get("evidence/2026-09-06-nva-b-denialcode-1-red.txt"), /ignored/);
    assert.match(byPath.get("backlog/evidence/2026-09-06-nva-b-denialcode-1-green.txt"), /tracked/);
  } finally {
    rmSync(fx.root, { recursive: true, force: true });
  }
});

test("evidence sweep is advisory and non-failing: a task id with no artifacts yields an empty result, never an error", () => {
  const fx = evidenceSweepFixture();
  try {
    const result = enumerateEvidenceArtifacts({ root: fx.root, taskId: "NVA-B-NOTHING-HERE-AT-ALL" });
    assert.equal(result.schema, EVIDENCE_SWEEP_SCHEMA);
    assert.deepEqual(result.matches, []);
  } finally {
    rmSync(fx.root, { recursive: true, force: true });
  }
});

test("evidence sweep never touches preflightCriticDispatch()'s own binding checks or failure modes", () => {
  const fx = fixture();
  // The full-strictness preflight still fails exactly as before when evidence
  // does not bind the exact candidate -- the sweep is a separate function and
  // does not relax or replace `matchingCandidateEvidence()`.
  writeFileSync(join(fx.root, "evidence", "verify.json"), `${JSON.stringify({ candidate: { commit: fx.base, tree: fx.tree } })}\n`);
  assert.throws(() => preflightCriticDispatch(input(fx)), (error) => error instanceof CriticDispatchPreflightError && error.code === "CDP-EVIDENCE-BINDING");
  // But the sweep over the same directory still reports what is there.
  const swept = enumerateEvidenceArtifacts({ root: fx.root, taskId: "verify" });
  assert.ok(swept.matches.some(({ path }) => path === "evidence/verify.json"));
});

// These new fixtures are owned by each test and never run a preflight against
// the working checkout. Existing six producer expectations above stay intact.
function captureFixture(t) {
  const fx = fixture();
  t.after(() => rmSync(fx.root, { recursive: true, force: true }));
  return fx;
}
function expectedSource(fx, patch = {}) {
  return { schema: "pipeline.critic-preflight-observation.v1", producer: "critic-dispatch-preflight",
    observationRevision: 1, stage: "complete", outcome: "packet-ready", code: null,
    candidate: { commit: fx.candidate, tree: fx.tree },
    specSha256: createHash("sha256").update("# Spec\n\nchanged\n").digest("hex"), ...patch };
}
function captureRejection(value, expected) {
  const observations = [];
  assert.throws(() => preflightCriticDispatch(value, (source) => { observations.push(source); }),
    (error) => error instanceof CriticDispatchPreflightError && error.code === expected.code);
  assert.deepEqual(observations, [expected]);
}
function producerArgv(value) {
  return ["--root", value.root, "--base", value.base, "--candidate", value.candidate, "--spec", value.specPath,
    ...value.guardrailPaths.flatMap((path) => ["--guardrail", path]),
    ...value.evidencePaths.flatMap((path) => ["--evidence", path]),
    ...(value.priorCriticEvidencePath === null ? [] : ["--prior-critic", value.priorCriticEvidencePath])];
}
function directCli(fx, argv) {
  const result = childProcess.spawnSync(process.execPath,
    [fileURLToPath(new URL("./critic-dispatch-preflight.mjs", import.meta.url)), ...argv],
    { cwd: fx.root, encoding: "utf8", timeout: 15000 });
  assert.equal(result.error, undefined);
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}
function withBuiltinMocks(t, patches, action) {
  try {
    for (const [object, key, replacement] of patches) t.mock.method(object, key, replacement);
    syncBuiltinESMExports();
    return action();
  } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
}

test("source callback emits exactly one closed detached packet-ready observation", (t) => {
  const fx = captureFixture(t), value = input(fx), expected = preflightCriticDispatch(value);
  const seen = [];
  const result = preflightCriticDispatch(value, (source) => { seen.push(source); return { ok: true, code: null }; });
  assert.deepEqual(result, expected);
  assert.deepEqual(seen, [expectedSource(fx)]);
  assert.notEqual(seen[0].candidate, result.candidate);
  assert.deepEqual(Object.keys(result), ["schema", "status", "base", "candidate", "spec", "guardrails", "governance", "requirementTraceability", "evidence", "coordinatorOnly", "dispatch"]);
  assert.equal(result.dispatch.requiredNextGate, "session-critic-dispatch");
  assert.equal(result.dispatch.spawnAuthorized, false);
  seen[0].candidate.commit = "0".repeat(40); seen[0].specSha256 = null; seen[0].extra = "synthetic";
  assert.deepEqual(result, expected);
  result.candidate.tree = "f".repeat(40); assert.equal(seen[0].candidate.tree, fx.tree);
  assert.equal(fs.existsSync(join(fx.root, "evidence", "interruption-receipts")), false);
  assert.equal(fs.existsSync(join(fx.root, "evidence", "interruption-collection")), false);
});

test("actual direct CLI preserves complete packet-ready and representative rejection protocols", async (t) => {
  const fx = captureFixture(t), value = input(fx);
  const before = git(fx.root, ["status", "--porcelain", "--untracked-files=all"]);
  const expected = preflightCriticDispatch(value);
  // G20-69 restatement, criterion kept (the printed packet-ready protocol is the library result, exit 0, empty stderr): the printed line now ALSO carries the
  // additive admit fields (admitRequest, admitCommand, nextStep and, for an Opus route, criticDispatchPromptLines). The assertion compares the printed line
  // WITHOUT those fields byte for byte against the library result and requires the admit fields separately.
  const printedRun = directCli(fx, producerArgv(value));
  assert.equal(printedRun.status, 0);
  assert.equal(printedRun.stderr, "");
  // G20-72 (same criterion, same strictness): a range above the split bound also prints the additive `split`; it is stripped like the other additive fields, and this fixture's
  // one-file range is below the bound so the printed line is compared byte for byte without it.
  // C22 (CGF-03, QG-04 restated in place): the printed-only `routeAssurance` is one more additive field next to the admit fields; every other key still equals the library result.
  // C28-CRITIC-TOIL (QG-04 restated in place): the printed-only `criticSizing` and `criticReviewPaths` are two more additive fields; every other key still equals the library result.
  // CLD17-1 (QG-04 restated in place): `recommendedAgentType` and `agentTypeGuidance` are printed-only additive fields too; every other key still equals the library result.
  // C102-W1 (QG-04 restated in place): `verifyEvidenceStatus` (and `verifyAdvisory` when diagnostic-only) are printed-only additive fields; every other key still equals the library result.
  const { admitRequest: printedAdmitRequest, admitCommand: printedAdmitCommand, nextStep: printedNextStep, criticDispatchPromptLines: _printedLines, taskIdResolution: _printedResolution, split: _printedSplit, routeAssurance: _printedAssurance, criticSizing: _printedSizing, criticReviewPaths: _printedPaths, recommendedAgentType: _printedAgentType, agentTypeGuidance: _printedGuidance, verifyEvidenceStatus: _printedVerifyStatus, verifyAdvisory: _printedVerifyAdvisory, ...printedRest } = JSON.parse(printedRun.stdout);
  assert.equal(_printedVerifyStatus, "candidate-verify-present");
  assert.equal(_printedVerifyAdvisory, undefined);
  const { criticToolBudget: budgetForFiles } = await import("../lib/critic-split.mjs");
  assert.deepEqual(_printedSizing.parts, [{ id: null, files: 1, toolBudget: budgetForFiles(1), workingCap: 85, aboveBound: false }], "the one-file range prints the sizing of its one part");
  assert.deepEqual(_printedPaths, ["specs/spec.md"]);
  assert.equal(_printedSplit, undefined, "a one-file range carries no split");
  assert.equal(JSON.stringify(printedRest) + "\n", JSON.stringify(expected) + "\n");
  assert.equal(printedAdmitRequest.schema, "pipeline.session-critic-finalization-request.v3");
  assert.equal(printedAdmitCommand.at(-1), "scratch/session-critic-finalization-request.json");
  assert.ok(printedNextStep.includes("admitRequest"));
  // Candidate 17: this rejection now carries its reason (the producers and the flag), like the evidence-mode rejection does.
  const evidenceRequired = directCli(fx, producerArgv(input(fx, { evidencePaths: [] })));
  assert.equal(evidenceRequired.status, 1);
  assert.equal(evidenceRequired.stdout, "");
  const evidenceRequiredBody = JSON.parse(evidenceRequired.stderr);
  assert.deepEqual(Object.keys(evidenceRequiredBody), ["schema", "status", "code", "reason"]);
  assert.equal(evidenceRequiredBody.code, "CDP-EVIDENCE-REQUIRED");
  assert.match(evidenceRequiredBody.reason, /--evidence <file>/u);
  for (const [patch, code] of [
    [{ evidencePaths: ["evidence/prior-critic.json"], priorCriticEvidencePath: null }, "CDP-EVIDENCE-BINDING"],
    [{ priorCriticEvidencePath: "evidence/verify.json" }, "CDP-PRIOR-ALIASED"],
    [{ specPath: "specs/absent.md" }, "CDP-CANDIDATE-PATH"],
    [{ specPath: "../spec.md" }, "CDP-PATH"],
  ]) assert.deepEqual(directCli(fx, producerArgv(input(fx, patch))), { status: 1, stdout: "",
    stderr: JSON.stringify({ schema: "pipeline.critic-dispatch-preflight.v1", status: "rejected", code }) + "\n" });
  // C66 WP-8 (AC-175) restatement, criterion kept (exit 1, empty stdout, same schema/status/code CDP-GIT on stderr): the unresolvable-candidate refusal used to be a
  // bare code; it now also names the failing reference and the fixed candidate (the commit-reference check), so the body is compared without those details.
  const absentCandidate = directCli(fx, producerArgv(input(fx, { candidate: "absent-candidate" })));
  assert.equal(absentCandidate.status, 1);
  assert.equal(absentCandidate.stdout, "");
  const { reason: absentReason, unresolvedReferences: absentRefs, fixedCandidate: absentFixed, checkedOutHead: absentHead, ...absentBody } = JSON.parse(absentCandidate.stderr);
  assert.deepEqual(absentBody, { schema: "pipeline.critic-dispatch-preflight.v1", status: "rejected", code: "CDP-GIT" });
  assert.deepEqual(absentRefs.map(({ flag }) => flag), ["--candidate"]);
  assert.equal(absentFixed, null);
  assert.equal(absentHead, git(fx.root, ["rev-parse", "HEAD"]));
  assert.match(absentReason, new RegExp(absentHead, "u"));
  // C18-8 (AC-239) restatement, criterion kept (exit 1, empty stdout, same schema/status/code on stderr): the refusal used to be a bare code; it now also
  // carries the human `reason` on the same stderr line, so the assertion compares the body without `reason` and requires the reason separately.
  const unknownFlag = directCli(fx, ["--unknown"]);
  assert.equal(unknownFlag.status, 1);
  assert.equal(unknownFlag.stdout, "");
  // C71-P restatement, criterion kept (same schema/status/code): the refusal also carries `usage`, the usage line of the called form (the review, not the sweep).
  const { reason: unknownReason, usage: unknownUsage, ...unknownBody } = JSON.parse(unknownFlag.stderr);
  assert.deepEqual(unknownBody, { schema: "pipeline.critic-dispatch-preflight.v1", status: "rejected", code: "CDP-ARGUMENT" });
  assert.match(unknownReason, /Unknown argument: --unknown/u);
  assert.match(unknownUsage, /^critic-dispatch-preflight\.mjs --root <dir> --spec <path> --base <ref> --candidate <full-oid>/u);
  assert.equal(unknownUsage.includes("--sweep-evidence"), false, "only the usage line of the called form");
  assert.equal(git(fx.root, ["status", "--porcelain", "--untracked-files=all"]), before);
  assert.equal(fs.existsSync(join(fx.root, "telemetry")), false);
});

test("shared argument parser preserves defaults scalar overwrites arrays and exact flag errors", () => {
  const defaults = { guardrailPaths: [], evidencePaths: [], priorCriticEvidencePath: null, sweepEvidenceTaskId: null };
  assert.deepEqual(parseCriticDispatchPreflightArgs([]), defaults);
  const argv = ["--root", "first", "--root", "second", "--base", "base", "--candidate", "candidate", "--spec", "spec",
    "--guardrail", "z", "--guardrail", "z", "--evidence", "e", "--evidence", "e", "--prior-critic", "old", "--prior-critic", "new"];
  const before = [...argv];
  assert.deepEqual(parseCriticDispatchPreflightArgs(argv), { guardrailPaths: ["z", "z"], evidencePaths: ["e", "e"],
    priorCriticEvidencePath: "new", sweepEvidenceTaskId: null, root: "second", base: "base", candidate: "candidate", specPath: "spec" });
  assert.deepEqual(argv, before);
  // A flag-looking value remains a value exactly as in the original parser.
  assert.deepEqual(parseCriticDispatchPreflightArgs(["--root", "--base"]), { ...defaults, root: "--base" });
  for (const flag of ["--root", "--base", "--candidate", "--spec", "--guardrail", "--evidence", "--prior-critic", "--sweep-evidence"])
    assert.throws(() => parseCriticDispatchPreflightArgs([flag]), { name: "CriticDispatchPreflightError", code: "CDP-ARGUMENT", message: flag + " requires a value." });
  // 17: an unknown flag now names the flags the preflight does take, and `--range` (a spelling the AGY greenfield run tried) names the replacement.
  assert.throws(() => parseCriticDispatchPreflightArgs(["--other", "value"]),
    (error) => error.name === "CriticDispatchPreflightError" && error.code === "CDP-ARGUMENT"
      && error.message.startsWith("Unknown argument: --other; the preflight takes --root, --base, --candidate,")
      && !/there is no --range/u.test(error.message));
  assert.throws(() => parseCriticDispatchPreflightArgs(["--range", "a..b"]),
    (error) => error.code === "CDP-ARGUMENT" && /there is no --range: pass the exact range as --base <base commit> --candidate <candidate commit>/u.test(error.message));
});

// C18-8 (AC-239): a refusal of a consumer run names the flag, the checked path and one working example.
test("C18-8 a CDP-ARGUMENT refusal prints its reason on stderr and a short commit id is refused with the flag and the full-id repair", () => {
  const fx = fixture();
  const short = directCli(fx, ["--registration-commit", "abc1234"]);
  assert.equal(short.status, 1);
  assert.equal(short.stdout, "");
  const body = JSON.parse(short.stderr);
  assert.equal(body.code, "CDP-ARGUMENT");
  assert.match(body.reason, /--registration-commit/u);
  assert.match(body.reason, /full 40-hex commit id/u);
  assert.throws(() => parseCriticDispatchPreflightArgs(["--registration-commit", "abc1234"]),
    (error) => error.code === "CDP-ARGUMENT" && /--registration-commit/u.test(error.message) && /pass the full 40-hex commit id/u.test(error.message));
  const duplicate = JSON.parse(directCli(fx, ["--task-id", "A", "--task-id", "B"]).stderr);
  assert.equal(duplicate.code, "CDP-ARGUMENT");
  assert.match(duplicate.reason, /Duplicate --task-id/u);
});

// C31-M2 (L10a): the CDP-ARGUMENT refusals of the course selectors name the flag and the expected form, not only that something is wrong.
test("C31-M2 a course selector without a feature Spec and a selector mixed with the sweep are refused naming the flag and the expected form", () => {
  const commit = "a".repeat(40);
  assert.throws(() => parseCriticDispatchPreflightArgs(["--registration-commit", commit, "--spec", "docs/spec.md"]),
    (error) => error.code === "CDP-ARGUMENT" && /--spec specs\/<feature id>\/<spec file>/u.test(error.message));
  assert.throws(() => parseCriticDispatchPreflightArgs(["--registration-commit", commit, "--sweep-evidence", "task-a", "--spec", "specs/f/spec.md"]),
    (error) => error.code === "CDP-ARGUMENT" && /--registration-commit/u.test(error.message) && /--delta-request/u.test(error.message) && /sweep/u.test(error.message));
});

test("C18-8 the diagnostic-evidence help names the checked registration path specs/<feature>/evidence/", () => {
  const text = CRITIC_DIAGNOSTIC_EVIDENCE_HELP;
  assert.match(text, /--log specs\/<feature>\/evidence\//u);
  assert.match(text, /--out specs\/<feature>\/evidence\//u);
  assert.doesNotMatch(text, /--(?:log|out) evidence\//u);
  assert.match(text, /FPR-DIAG-PATH/u);
  let usage = "";
  try { runCriticDiagnosticCli(["--root", "."]); } catch (error) { usage = String(error.message); }
  assert.match(usage, /--log specs\/<feature>\/evidence\//u);
  assert.doesNotMatch(usage, /--(?:log|out) evidence\//u);
});

test("request destructuring retains original getter order and exceptions before body entry", () => {
  const fields = ["root", "base", "candidate", "specPath", "guardrailPaths", "evidencePaths", "priorCriticEvidencePath"];
  const order = [], request = {};
  for (const key of fields) Object.defineProperty(request, key, { get() { order.push(key); return undefined; } });
  const seen = [];
  assert.throws(() => preflightCriticDispatch(request, (source) => { seen.push(source); }), { code: "CDP-INPUT" });
  assert.deepEqual(order, fields);
  assert.deepEqual(seen, [expectedSource({}, { stage: "request", outcome: "rejected", code: "CDP-INPUT", candidate: null, specSha256: null })]);
  const thrown = new Error("synthetic parameter-binding failure"), bindingOrder = [], throwing = {};
  for (const key of fields) Object.defineProperty(throwing, key, { get() { bindingOrder.push(key); if (key === "guardrailPaths") throw thrown; return undefined; } });
  let observed = 0;
  assert.throws(() => preflightCriticDispatch(throwing, () => { observed++; }), (error) => error === thrown);
  assert.deepEqual(bindingOrder, fields.slice(0, 5)); assert.equal(observed, 0);
  for (const value of [null, undefined]) assert.throws(() => preflightCriticDispatch(value, () => { observed++; }), TypeError);
  assert.equal(observed, 0);
});

test("early request and base failures have no captured candidate or spec", (t) => {
  const fx = captureFixture(t);
  captureRejection(input(fx, { root: "" }), expectedSource(fx, { stage: "request", outcome: "rejected", code: "CDP-INPUT", candidate: null, specSha256: null }));
  for (const patch of [{ base: "absent-base" }, { candidate: "absent-candidate" }])
    captureRejection(input(fx, patch), expectedSource(fx, { stage: "candidate", outcome: "rejected", code: "CDP-GIT", candidate: null, specSha256: null }));
  const seen = [];
  assert.throws(() => preflightCriticDispatch(input(fx, { root: join(fx.root, "absent-root") }), (source) => { seen.push(source); }),
    (error) => error.code === "ENOENT");
  assert.deepEqual(seen, [expectedSource(fx, { stage: "request", outcome: "rejected", code: "CDP-UNEXPECTED", candidate: null, specSha256: null })]);
});

test("range and path rejections retain the validated candidate before any spec readback", (t) => {
  const fx = captureFixture(t);
  for (const [patch, stage, code] of [
    [{ base: fx.candidate }, "candidate", "CDP-RANGE"],
    [{ specPath: "../unsafe" }, "paths", "CDP-PATH"],
    [{ guardrailPaths: null }, "paths", "CDP-PATHS"],
    [{ guardrailPaths: ["duplicate.md", "duplicate.md"] }, "paths", "CDP-DUPLICATE-PATH"],
    [{ evidencePaths: [] }, "paths", "CDP-EVIDENCE-REQUIRED"],
    [{ priorCriticEvidencePath: "evidence/verify.json" }, "paths", "CDP-PRIOR-ALIASED"],
  ]) captureRejection(input(fx, patch), expectedSource(fx, { stage, outcome: "rejected", code, specSha256: null }));
});

test("spec binding becomes visible only after successful actual spec readback", (t) => {
  const fx = captureFixture(t);
  captureRejection(input(fx, { specPath: "specs/missing.md" }),
    expectedSource(fx, { stage: "candidate-files", outcome: "rejected", code: "CDP-CANDIDATE-PATH", specSha256: null }));
  captureRejection(input(fx, { guardrailPaths: ["governance/policies/missing.md"] }),
    expectedSource(fx, { stage: "candidate-files", outcome: "rejected", code: "CDP-CANDIDATE-PATH" }));
});

test("actual evidence and prior-evidence failures retain their owning stages and spec binding", (t) => {
  const fx = captureFixture(t);
  writeFileSync(join(fx.root, "evidence", "malformed.json"), "synthetic non-JSON");
  for (const [patch, stage, code] of [
    [{ evidencePaths: ["evidence"] }, "evidence", "CDP-EVIDENCE-FILE"],
    [{ evidencePaths: ["evidence/malformed.json"] }, "evidence", "CDP-EVIDENCE-JSON"],
    [{ evidencePaths: ["evidence/prior-critic.json"], priorCriticEvidencePath: null }, "evidence", "CDP-EVIDENCE-BINDING"],
    [{ priorCriticEvidencePath: "evidence" }, "prior-evidence", "CDP-EVIDENCE-FILE"],
  ]) captureRejection(input(fx, patch), expectedSource(fx, { stage, outcome: "rejected", code }));
  // C66 CD3 (AC-175) restatement, criterion kept (a refusal at the owning stage "evidence", nothing admitted): a missing --evidence file used to surface as a raw ENOENT
  // (observed CDP-UNEXPECTED); it is now the typed CDP-INPUTS-MISSING naming the path. The prior-Critic row below is unchanged (that path is coordinator-only).
  captureRejection(input(fx, { evidencePaths: ["evidence/missing.json"] }), expectedSource(fx, { stage: "evidence", outcome: "rejected", code: "CDP-INPUTS-MISSING" }));
  for (const [patch, stage] of [
    [{ priorCriticEvidencePath: "evidence/missing.json" }, "prior-evidence"],
  ]) {
    const seen = [];
    assert.throws(() => preflightCriticDispatch(input(fx, patch), (source) => { seen.push(source); }), (error) => error.code === "ENOENT");
    assert.deepEqual(seen, [expectedSource(fx, { stage, outcome: "rejected", code: "CDP-UNEXPECTED" })]);
  }
  const seen = [];
  const result = preflightCriticDispatch(input(fx, { priorCriticEvidencePath: "evidence/malformed.json" }), (source) => { seen.push(source); });
  assert.equal(result.status, "packet-ready", JSON.stringify(result)); assert.deepEqual(seen, [expectedSource(fx)]);
});

test("an actual missing candidate manifest is observed before governance or spec reads", (t) => {
  const fx = captureFixture(t);
  rmSync(join(fx.root, ".claude", "pipeline.yaml"));
  const candidate = commit(fx.root, "fixture missing manifest"), tree = git(fx.root, ["rev-parse", candidate + "^{tree}"]);
  captureRejection(input(fx, { candidate }), expectedSource({ ...fx, candidate, tree },
    { stage: "manifest", outcome: "rejected", code: "CDP-MANIFEST", specSha256: null }));
});

test("injected Git failures cover partial candidate inventory manifest governance and candidate-read branches", (t) => {
  const fx = captureFixture(t), originalSpawn = childProcess.spawnSync;
  for (const [match, response, stage, code, candidate] of [
    [(args) => args[2] === "rev-parse" && args[3] === fx.candidate + "^{tree}", { status: 0, stdout: "not-an-oid" }, "candidate", "CDP-REF", null],
    [(args) => args[2] === "ls-tree", { status: 1, stdout: "" }, "inventory", "CDP-GIT", { commit: fx.candidate, tree: fx.tree }],
    [(args) => args[2] === "ls-tree", { status: 0, stdout: "malformed inventory" }, "inventory", "CDP-TREE", { commit: fx.candidate, tree: fx.tree }],
    [(args) => args[2] === "ls-tree", { status: 0, stdout: "100644 blob " + "a".repeat(40) + "\t../unsafe\0" }, "inventory", "CDP-PATH", { commit: fx.candidate, tree: fx.tree }],
    [(args) => args[2] === "show" && args[3].endsWith(":.claude/pipeline.yaml"), { status: 1, stdout: "" }, "manifest", "CDP-MANIFEST", { commit: fx.candidate, tree: fx.tree }],
    [(args) => args[2] === "diff", { status: 1, stdout: "" }, "governance", "CDP-GIT", { commit: fx.candidate, tree: fx.tree }],
    [(args) => args[2] === "diff", { status: 0, stdout: "../unsafe\0" }, "governance", "CDP-PATH", { commit: fx.candidate, tree: fx.tree }],
    [(args) => args[2] === "show" && args[3].endsWith(":specs/spec.md"), { status: 1, stdout: "" }, "candidate-files", "CDP-CANDIDATE-READ", { commit: fx.candidate, tree: fx.tree }],
  ]) {
    let injected = 0;
    withBuiltinMocks(t, [[childProcess, "spawnSync", (command, args, options) => {
      if (match(args)) { injected++; return response; }
      return originalSpawn(command, args, options);
    }]], () => captureRejection(input(fx), expectedSource(fx, { stage, outcome: "rejected", code, candidate, specSha256: null })));
    assert.equal(injected, 1, "one explicitly injected owner operation");
  }
});

test("a successful Git exit remains admissible when a contained host adds an EPERM diagnostic", (t) => {
  const fx = captureFixture(t), originalSpawn = childProcess.spawnSync;
  let injected = 0;
  withBuiltinMocks(t, [[childProcess, "spawnSync", (command, args, options) => {
    const result = originalSpawn(command, args, options);
    if ((args[2] === "rev-parse" && args[3] === `${fx.base}^{commit}`) || args[2] === "show") {
      injected += 1;
      return { ...result, error: Object.assign(new Error("spawnSync git EPERM"), { code: "EPERM" }) };
    }
    return result;
  }]], () => {
    const result = preflightCriticDispatch(input(fx));
    assert.equal(result.status, "packet-ready", JSON.stringify(result));
  });
  assert.ok(injected > 1);
});

test("a successful EPERM Git observation remains admissible for the empty-tree read", (t) => {
  const fx = captureFixture(t), originalSpawn = childProcess.spawnSync;
  const emptyTree = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
  let emptyTreeInjected = false;
  withBuiltinMocks(t, [[childProcess, "spawnSync", (command, args, options) => {
    if (args[2] === "rev-parse" && args[4] === `${fx.base}^{commit}`) return { status: 1, stdout: "" };
    if (args[2] === "rev-parse" && args[4] === `${fx.base}^{tree}`) return { status: 0, stdout: `${emptyTree}\n` };
    const result = originalSpawn(command, args, options);
    if (args[2] === "hash-object" && args[3] === "-t") {
      emptyTreeInjected = true;
      return { ...result, error: Object.assign(new Error("spawnSync git EPERM"), { code: "EPERM" }) };
    }
    return result;
  }]], () => {
    const result = preflightCriticDispatch(input(fx));
    assert.equal(result.status, "packet-ready", JSON.stringify(result));
  });
  assert.equal(emptyTreeInjected, true);
});

test("a successful EPERM Git observation remains admissible for a byte candidate read", (t) => {
  const fx = captureFixture(t), originalSpawn = childProcess.spawnSync;
  let byteReadInjected = false;
  withBuiltinMocks(t, [[childProcess, "spawnSync", (command, args, options) => {
    const result = originalSpawn(command, args, options);
    if (args[2] === "show" && args[3].endsWith(":specs/spec.md") && options.encoding === null) {
      byteReadInjected = true;
      return { ...result, error: Object.assign(new Error("spawnSync git EPERM"), { code: "EPERM" }) };
    }
    return result;
  }]], () => {
    const result = preflightCriticDispatch(input(fx, {
      base: null,
      reviewScope: { kind: "current-artifacts", paths: ["specs/spec.md"] },
    }));
    assert.equal(result.status, "packet-ready", JSON.stringify(result));
  });
  assert.equal(byteReadInjected, true);
});

test("injected evidence containment refusal is captured without rerunning any guard", (t) => {
  const fx = captureFixture(t);
  withBuiltinMocks(t, [[path, "relative", () => ".."]], () => {
    captureRejection(input(fx), expectedSource(fx, { stage: "evidence", outcome: "rejected", code: "CDP-EVIDENCE-PATH" }));
  });
});

test("foreign thrown objects are rethrown identically without reading hostile properties", (t) => {
  const fx = captureFixture(t), originalRead = fs.readFileSync;
  let getters = 0;
  const foreign = Object.defineProperties(new Error("synthetic foreign exception"), {
    code: { get() { getters++; throw new Error("must not inspect code"); } },
    message: { get() { getters++; throw new Error("must not inspect message"); } },
  });
  for (const thrown of [foreign, null, "synthetic", new Proxy({}, { getPrototypeOf() { getters++; throw null; } })]) {
    const seen = [];
    withBuiltinMocks(t, [[fs, "readFileSync", (file, ...args) => {
      if (file === join(fx.root, "evidence", "verify.json")) throw thrown;
      return originalRead(file, ...args);
    }]], () => {
      let caught = false;
      try { preflightCriticDispatch(input(fx), (source) => { seen.push(source); throw new Error("observer failure"); }); }
      catch (error) { caught = true; assert.equal(error, thrown); }
      assert.equal(caught, true);
    });
    assert.deepEqual(seen, [expectedSource(fx, { stage: "evidence", outcome: "rejected", code: "CDP-UNEXPECTED" })]);
  }
  assert.equal(getters, 0);
});

test("invalid synchronous observer returns and exceptions cannot change admission or read return getters", (t) => {
  const fx = captureFixture(t), value = input(fx), expected = preflightCriticDispatch(value);
  let inspected = 0, calls = 0;
  const hostileReturn = Object.defineProperties({}, {
    then: { get() { inspected++; throw null; } }, ok: { get() { inspected++; throw null; } },
  });
  // Fulfilled Promise returns are invalid but ignored synchronously. This does
  // not claim containment of independently scheduled async rejections/side effects.
  for (const callback of [
    () => { calls++; throw new Error("synthetic observer failure"); },
    (source) => { calls++; source.candidate.commit = "0".repeat(40); source.code = "changed"; return false; },
    () => { calls++; return hostileReturn; },
    () => { calls++; return Promise.resolve({ ok: true, code: null }); },
  ]) {
    const before = calls;
    assert.deepEqual(preflightCriticDispatch(value, callback), expected); assert.equal(calls, before + 1);
    assert.throws(() => preflightCriticDispatch(input(fx, { evidencePaths: [] }), callback), { code: "CDP-EVIDENCE-REQUIRED" });
    assert.equal(calls, before + 2);
  }
  for (const callback of [null, undefined, false, 1, hostileReturn])
    assert.deepEqual(preflightCriticDispatch(value, callback), expected);
  assert.equal(inspected, 0);
});

test("callback capture adds no Git operations and candidate never follows later ref or HEAD changes", (t) => {
  const fx = captureFixture(t), originalSpawn = childProcess.spawnSync;
  const traces = [[], []];
  for (let index = 0; index < 2; index++) withBuiltinMocks(t, [[childProcess, "spawnSync", (command, args, options) => {
    traces[index].push([command, [...args]]);
    return originalSpawn(command, args, options);
  }]], () => preflightCriticDispatch(input(fx), index === 0 ? null : () => ({ ok: true, code: null })));
  assert.deepEqual(traces[0], traces[1]);
  git(fx.root, ["branch", "capture-ref", fx.candidate]);
  const seen = []; let resolved = false, moved = false;
  withBuiltinMocks(t, [[childProcess, "spawnSync", (command, args, options) => {
    if (resolved && !moved && args[2] === "rev-parse" && args[3] === fx.candidate + "^{tree}") {
      git(fx.root, ["update-ref", "refs/heads/capture-ref", fx.base]); git(fx.root, ["update-ref", "HEAD", fx.base]); moved = true;
    }
    const result = originalSpawn(command, args, options);
    if (args[2] === "rev-parse" && args[4] === "capture-ref^{commit}") resolved = true;
    return result;
  }]], () => {
    const result = preflightCriticDispatch(input(fx, { candidate: "capture-ref" }), (source) => { seen.push(source); });
    assert.deepEqual(result.candidate, { commit: fx.candidate, tree: fx.tree });
  });
  assert.equal(moved, true); assert.deepEqual(seen, [expectedSource(fx)]);
});

function prepareIndexedFeature(root, featureId, logicalWorkIds, taskId) {
  const prefix = `specs/${featureId}`;
  const specPath = `${prefix}/spec.md`, manifestPath = `${prefix}/lifecycle.json`, unitPath = `${prefix}/design/critic-review-unit.json`;
  mkdirSync(join(root, prefix, "design"), {recursive:true});
  mkdirSync(join(root, prefix, "evidence"), {recursive:true});
  writeFileSync(join(root, specPath), "# Complete behavior\nAC-1: deliver complete behavior\n");
  const unit = {schema:"pipeline.critic-review-unit.v1", kind:"feature-section", purpose:"Deliver one complete behavior", specPath, logicalWorkIds, criterionIds:["AC-1"], deliveryBoundary:{mainRef:git(root,["symbolic-ref","HEAD"])}, singletonRationale:null};
  writeFileSync(join(root,unitPath),JSON.stringify(unit));
  const manifest = {schema:"pipeline.feature-package.v1",feature:{id:featureId,rigor:2},state:"approved",artifacts:[{class:"spec",path:specPath,sha256:sha256(readFileSync(join(root,specPath))),authority:true,mutability:"mutable",retention:"active"},{class:"design",path:unitPath,sha256:sha256(readFileSync(join(root,unitPath))),authority:false,mutability:"immutable",retention:"retain"}]};
  writeFileSync(join(root,manifestPath),JSON.stringify(manifest));
  const base = commit(root,"declare feature review unit");
  writeFileSync(join(root,specPath),"# Complete behavior\nAC-1: deliver complete behavior\nImplemented behavior.\n");
  manifest.artifacts[0].sha256=sha256(readFileSync(join(root,specPath)));
  writeFileSync(join(root,manifestPath),JSON.stringify(manifest));
  const candidate=commit(root,"integrate feature behavior");
  const record={schema:"pipeline.dispatch-record.v3",taskId,agentType:"default",model:"gpt-5.6-luna",effort:"medium",rulesetSha:"b7797309cf6abe175fd52b0a8749d82b43714ea0",dispatcher:"elephant",outcome:"completed",commits:[candidate],candidateCommit:candidate,resultSha256:"a".repeat(64),log:[{phase:"implement",toolUseCount:1}],report:{text:"done",changedFiles:[specPath]},criticRequired:{schema:"pipeline.critic-required-decision.v1",trigger:{schema:"pipeline.critic-trigger-input.v1",rigorLevel:2,riskClass:"high",riskFlag:true,diff:{mechanical:false,architecture:false,guardrails:true,security:false}},appliedRow:"T1"}};
  writeFileSync(join(root,`evidence/dispatch-record-${taskId}.json`),JSON.stringify(record));
  const logPath=`${prefix}/evidence/targeted.log`,diagnosticPath=`${prefix}/evidence/diagnostic.json`,capturedPath=`evidence/${featureId}-targeted.log`;
  const diagnostic=produceCriticDiagnostic({root,candidate,specPath,guardrailPaths:[".claude/pipeline.yaml","governance/guidelines/review.md","governance/policies/checklist.md"],command:[process.execPath,"-e","process.exit(0)"],logPath:capturedPath});
  writeFileSync(join(root,logPath),readFileSync(join(root,capturedPath)));
  diagnostic.targeted.log.path=logPath;
  writeFileSync(join(root,diagnosticPath),JSON.stringify(diagnostic));
  for(const path of [logPath,diagnosticPath])manifest.artifacts.push({class:"candidate-evidence",path,sha256:sha256(readFileSync(join(root,path))),authority:false,mutability:"immutable",retention:"retain"});
  writeFileSync(join(root,manifestPath),JSON.stringify(manifest));
  const registrationCommit=commit(root,"register captured feature diagnostics");
  return {root,base,candidate,specPath,guardrailPaths:[],evidencePaths:[diagnosticPath],priorCriticEvidencePath:null,courseContext:{featureId,registrationCommit,acceptedReference:null,criterionLocator:null,deltaRequestPath:null}};
}

test("a new feature ID cannot reset logical work after an actual feature packet claim; unrelated work remains admissible", () => {
  const fx=fixture();
  try {
    rmSync(join(fx.root,"evidence"),{recursive:true,force:true});
    mkdirSync(join(fx.root,"evidence"));
    writeFileSync(join(fx.root,".gitignore"),"/evidence/\n");
    const manifestPath=join(fx.root,".claude","pipeline.yaml");
    writeFileSync(manifestPath,"schema: pipeline.manifest.v0\n"+readFileSync(manifestPath,"utf8"));
    commit(fx.root,"ignore private diagnostic input");
    const first=prepareIndexedFeature(fx.root,"original-feature",["scope-one","scope-two"],"feature-original-task");
    const firstRequest={preflightInput:first,taskId:"feature-original-task",projectId:"pipeline",sessionId:"feature-original-review",packetId:"7".repeat(32),route:{routeId:"session-critic",runner:"codex",adapter:"session-functional-equivalent",provider:"openai",modelTier:"higher-capability",effortTier:"xhigh"}};
    const admitted=admitSessionCriticReview(firstRequest);
    assert.equal(admitted.status,"admitted");
    assert.equal(admitSessionCriticReview(firstRequest).status,"already-admitted");
    // C33A PR-2: a second packet over the range of an open admitted packet is refused before anything is written (it used to reach the
    // course reservation and be refused there as CGB-BUDGET).
    assert.throws(() => admitSessionCriticReview({...firstRequest,sessionId:"new-feature-review-session",packetId:"8".repeat(32)}),error=>error.code==="SCF-RANGE-ALREADY-ADMITTED");
    const renamed=prepareIndexedFeature(fx.root,"renamed-without-supersedes",["scope-one","scope-two"],"feature-renamed-task");
    const denied=preflightCriticDispatch(renamed);
    assert.equal(denied.status,"refused",JSON.stringify(denied));
    assert.equal(denied.code,"CGB-CONFLICT");
    assert.match(denied.repair,/inspect-course-takeover.*supersede-course-takeover/u,JSON.stringify(denied));
    assert.equal(denied.dispatch.packetCreated,false);
    const mixed=prepareIndexedFeature(fx.root,"mixed-renamed-scope",["scope-one","new-scope"],"feature-mixed-task");
    assert.equal(preflightCriticDispatch(mixed).code,"CGB-CONFLICT");
    const unrelated=prepareIndexedFeature(fx.root,"unrelated-feature",["other-one","other-two"],"feature-unrelated-task");
    assert.equal(preflightCriticDispatch(unrelated).status,"packet-ready");
  } finally {rmSync(fx.root,{recursive:true,force:true});}
});

test("the shared guardrail derivation lists a changed JSON manifest as required with reason changed-manifest", async () => {
  const fx = fixture();
  try {
    writeFileSync(join(fx.root, ".claude", "pipeline.json"), "{}\n");
    const candidate = commit(fx.root, "change the JSON manifest");
    const { deriveRequiredCriticGuardrails } = await import("../lib/critic-required-guardrails.mjs");
    const result = deriveRequiredCriticGuardrails({ root: fx.root, candidate, base: fx.candidate, explicitGuardrails: [] });
    const manifest = result.required.find(({ path }) => path === ".claude/pipeline.json");
    assert.ok(manifest, JSON.stringify(result.required));
    assert.deepEqual(manifest.reasons, ["changed-manifest"]);
    assert.deepEqual(result.paths, result.required.map(({ path }) => path));
    assert.deepEqual([...result.paths].sort(), result.paths);
    assert.deepEqual(result.paths, [".claude/pipeline.json", ".claude/pipeline.yaml", "governance/guidelines/review.md", "governance/policies/checklist.md"]);
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("a diagnostic lacking required guardrails fails CDI-GUARDRAILS and the failure lists exactly the required paths", () => {
  const fx = fixture();
  try {
    const value = produceCriticDiagnostic({ root: fx.root, specPath: "specs/spec.md", guardrailPaths: [], command: [process.execPath, "-e", "process.exit(0)"], logPath: "evidence/lacking.log" });
    writeFileSync(join(fx.root, "evidence/lacking.json"), JSON.stringify(value));
    const required = [".claude/pipeline.yaml", "governance/guidelines/review.md", "governance/policies/checklist.md"];
    assert.throws(() => preflightCriticDispatch(input(fx, { evidencePaths: ["evidence/lacking.json"] })), (error) => {
      assert.ok(error instanceof CriticDispatchPreflightError);
      assert.equal(error.code, "CDP-EVIDENCE-MODE");
      assert.equal(error.details.diagnosticCode, "CDI-GUARDRAILS");
      assert.deepEqual(error.details.requiredGuardrailPaths, required);
      for (const path of required) assert.ok(error.message.includes(path), error.message);
      return true;
    });
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

// C73 S4b (1) (AC-264, greenfield 070_15): the refusal names which required guardrails the file lacks and which it holds, the one input that decides the list (--base, the producer's derivation) and that a repeat needs a NEW evidence name.
test("C73-S4b the missing-guardrails refusal names what the diagnostic holds and lacks, the deciding --base and a fresh evidence name", () => {
  const fx = fixture();
  try {
    const value = produceCriticDiagnostic({ root: fx.root, specPath: "specs/spec.md", guardrailPaths: [], command: [process.execPath, "-e", "process.exit(0)"], logPath: "evidence/lacking-s4b.log" });
    writeFileSync(join(fx.root, "evidence/lacking-s4b.json"), JSON.stringify(value));
    const required = [".claude/pipeline.yaml", "governance/guidelines/review.md", "governance/policies/checklist.md"];
    assert.throws(() => preflightCriticDispatch(input(fx, { evidencePaths: ["evidence/lacking-s4b.json"] })), (error) => {
      assert.equal(error.details.diagnosticCode, "CDI-GUARDRAILS");
      assert.deepEqual(error.details.missingGuardrails, required);
      assert.deepEqual(error.details.heldGuardrails, []);
      const reason = String(error.details.reason);
      assert.match(reason, /the diagnostic lacks: \.claude\/pipeline\.yaml, governance\/guidelines\/review\.md, governance\/policies\/checklist\.md/u);
      assert.match(reason, /holds no guardrail/u);
      assert.match(reason, /the list is decided by --base/u);
      assert.match(reason, /evidence is never overwritten[^]*a new --log and --out name/u);
      return true;
    });
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

// C73 G4b (4) (AC-264 is the closest accepted criterion; AGY greenfield 070_15 AG7b): the refusal names the one call that prepares the round (it takes the base from the lineage, checks the diagnostic's guardrails before it registers
// anything, and makes the evidence commits itself), so the repair is not another hand-made produce, register and commit cycle.
test("C73-G4b (4) the missing-guardrails refusal names the one-call route that checks the guardrails before anything is registered", () => {
  const fx = fixture();
  try {
    const value = produceCriticDiagnostic({ root: fx.root, specPath: "specs/spec.md", guardrailPaths: [], command: [process.execPath, "-e", "process.exit(0)"], logPath: "evidence/lacking-g4b.log" });
    writeFileSync(join(fx.root, "evidence/lacking-g4b.json"), JSON.stringify(value));
    assert.throws(() => preflightCriticDispatch(input(fx, { evidencePaths: ["evidence/lacking-g4b.json"] })), (error) => {
      const reason = String(error.details.reason);
      assert.match(reason, /critic-delta-round\.mjs[^]*--commit/u);
      assert.match(reason, /before anything is registered/u);
      // the driver's own early check (its default dependency, not an injected one) finds exactly what the preflight lists as missing
      const early = defaultDeps(fx.root).guardrailGap(fx.root, { out: "evidence/lacking-g4b.json", base: fx.base });
      assert.deepEqual(early?.missing, error.details.missingGuardrails);
      assert.deepEqual(early?.required, error.details.requiredGuardrailPaths);
      return true;
    });
    // a diagnostic produced with the base holds every derived guardrail: no gap, and the same file passes the preflight's guardrail check
    const based = produceCriticDiagnostic({ root: fx.root, specPath: "specs/spec.md", baseRef: fx.base, guardrailPaths: [], command: [process.execPath, "-e", "process.exit(0)"], logPath: "evidence/based-g4b.log" });
    writeFileSync(join(fx.root, "evidence/based-g4b.json"), JSON.stringify(based));
    assert.deepEqual(defaultDeps(fx.root).guardrailGap(fx.root, { out: "evidence/based-g4b.json", base: fx.base })?.missing, []);
    assert.equal(defaultDeps(fx.root).guardrailGap(fx.root, { out: "evidence/not-there.json", base: fx.base }), null, "an unreadable file is no decision");
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

// N43 (Toolbox hand-over 2026-10-31): a candidate that changes the calibration makes `.claude/pipeline.json` a required guardrail, and the shell guard
// refuses any command that names that protected path (so `--guardrail .claude/pipeline.json` can never be typed). The producer already derives the
// required guardrails itself when it is given `--base`; the refusal must say so, with the exact base, instead of leaving the agent without a route.
function n43CalibrationChange(fx) {
  writeFileSync(join(fx.root, ".claude", "pipeline.json"), "{}\n");
  return commit(fx.root, "change the calibration");
}
const n43Cli = (fx, name, extra) => runCriticDiagnosticCli(["--root", fx.root, "--spec", "specs/spec.md", "--log", `evidence/${name}.log`, "--out", `evidence/${name}.json`, ...extra, "--", process.execPath, "-e", "process.exit(0)"]);
const N43_EXPLICIT = ["--guardrail", ".claude/pipeline.yaml", "--guardrail", "governance/guidelines/review.md", "--guardrail", "governance/policies/checklist.md"];
const n43Input = (fx, candidate, name) => input(fx, { base: fx.candidate, candidate, evidencePaths: [`evidence/${name}.json`], priorCriticEvidencePath: null });

test("N43 (a) the missing-guardrails refusal for a changed calibration names the producer derivation with the exact base and warns against the protected flag", () => {
  const fx = fixture();
  try {
    const candidate = n43CalibrationChange(fx);
    n43Cli(fx, "n43a", N43_EXPLICIT);
    assert.throws(() => preflightCriticDispatch(n43Input(fx, candidate, "n43a")), (error) => {
      assert.ok(error instanceof CriticDispatchPreflightError);
      assert.equal(error.code, "CDP-EVIDENCE-MODE");
      assert.equal(error.details.diagnosticCode, "CDI-GUARDRAILS");
      assert.ok(error.details.requiredGuardrailPaths.includes(".claude/pipeline.json"), JSON.stringify(error.details.requiredGuardrailPaths));
      const reason = String(error.details.reason);
      assert.match(reason, /critic-diagnostic-evidence\.mjs/u);
      assert.ok(reason.includes(`--base ${fx.candidate}`), reason);
      assert.match(reason, /derives the required guardrails itself/u);
      assert.match(reason, /never pass a protected calibration path by --guardrail/u);
      // Toolbox follow-up: the base stays the preflight base, the diagnostic is made while HEAD is the candidate, a second one binds to the delta request.
      assert.match(reason, /Keep --base exactly as printed/u);
      assert.match(reason, /a base equal to the candidate derives an empty set/u);
      // QG-04 restatement (C30F-G2): the intent (the text names the clean-tree rule and CDI-DIRTY-CANDIDATE) stays; the pinned wording changed because an evidence-only follower no longer refuses.
      assert.match(reason, /still the candidate or only evidence-only commits \(a registration, an export, an addendum\) follow it, and the tree is clean \(CDI-DIRTY-CANDIDATE after a follow-up commit that is not evidence-only\)/u);
      assert.match(reason, /CCA-DELTA-BINDING/u);
      assert.equal(error.details.diagnosticBase, fx.candidate);
      return true;
    });
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("N43 (b) following that repair end to end: the producer with --base derives the calibration guardrail without any flag naming it and the preflight admits", () => {
  const fx = fixture();
  try {
    const candidate = n43CalibrationChange(fx);
    n43Cli(fx, "n43a", N43_EXPLICIT);
    assert.throws(() => preflightCriticDispatch(n43Input(fx, candidate, "n43a")), (error) => error.code === "CDP-EVIDENCE-MODE");
    n43Cli(fx, "n43b", ["--base", fx.candidate]);
    const diagnostic = JSON.parse(readFileSync(join(fx.root, "evidence", "n43b.json"), "utf8"));
    assert.ok(diagnostic.guardrails.some((entry) => entry.path === ".claude/pipeline.json"), JSON.stringify(diagnostic.guardrails.map((entry) => entry.path)));
    const result = preflightCriticDispatch(n43Input(fx, candidate, "n43b"));
    assert.equal(result.status, "packet-ready", JSON.stringify(result));
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("N43 (c) negatives: a base that is not a commit is refused CDI-BASE by the producer and writes nothing; a diagnostic that lacks a different required guardrail keeps today's refusal", () => {
  const fx = fixture();
  try {
    const candidate = n43CalibrationChange(fx);
    assert.throws(() => n43Cli(fx, "n43c", ["--base", "refs/heads/does-not-exist"]), (error) => error.code === "CDI-BASE");
    assert.throws(() => readFileSync(join(fx.root, "evidence", "n43c.json")));
    n43Cli(fx, "n43d", ["--guardrail", ".claude/pipeline.json", "--guardrail", ".claude/pipeline.yaml", "--guardrail", "governance/guidelines/review.md"]);
    assert.throws(() => preflightCriticDispatch(n43Input(fx, candidate, "n43d")), (error) => {
      assert.equal(error.code, "CDP-EVIDENCE-MODE");
      assert.equal(error.details.diagnosticCode, "CDI-GUARDRAILS");
      assert.ok(error.details.requiredGuardrailPaths.includes("governance/policies/checklist.md"));
      return true;
    });
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

// ---- CCI: correction-input bindings of a Critic range (AC-160; recon CRITIC-RANGE-BINDINGS-RECON-2026-10-28) ----
const CCI_SCRIPT = join(path.dirname(fileURLToPath(import.meta.url)), "critic-correction-input-bindings.mjs");
const CCI_MARKER = "MARKER-7d41c9e2-excluded-body-bytes";
function cciFixture() {
  const root = mkdtempSync(join(tmpdir(), "cci-bindings-"));
  git(root, ["init", "-q"]);
  mkdirSync(join(root, "project"), { recursive: true });
  mkdirSync(join(root, "docs"), { recursive: true });
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "project", "pipeline.json"), `${JSON.stringify({ project: "fixture", handover: "docs/state.md" })}\n`);
  writeFileSync(join(root, "docs", "state.md"), "state v0\n");
  writeFileSync(join(root, "src", "a.txt"), "alpha content that is long enough for rename detection\nsecond line\nthird line\n");
  return { root, base: commit(root, "base") };
}
function cciWrite(root, rel, content) {
  mkdirSync(join(root, ...rel.split("/").slice(0, -1)), { recursive: true });
  writeFileSync(join(root, ...rel.split("/")), content);
}
function cciRefusal(run, code) {
  assert.throws(run, (error) => { assert.ok(error instanceof CriticCorrectionInputBindingsError); assert.equal(error.code, code); return true; });
}
function cciCli(root, base, head, out) {
  return spawnSync(process.execPath, [CCI_SCRIPT, "derive", "--root", root, "--base", base, "--head", head, "--out", out], { encoding: "utf8" });
}

test("CCI (1) a source-only range has no exclusions and lists every changed path as a source path", () => {
  const fx = cciFixture();
  try {
    cciWrite(fx.root, "src/a.txt", "changed\n");
    cciWrite(fx.root, "src/b.txt", "new\n");
    const head = commit(fx.root, "source only");
    const doc = deriveCriticCorrectionInputBindings({ repoRoot: fx.root, base: fx.base, head });
    assert.equal(doc.schema, CRITIC_CORRECTION_INPUT_BINDINGS_SCHEMA);
    assert.equal(CRITIC_CORRECTION_INPUT_BINDINGS_SCHEMA, "pipeline.critic-correction-input-bindings.v1");
    assert.deepEqual(doc.exclusions, []);
    assert.deepEqual(doc.sourcePaths, ["src/a.txt", "src/b.txt"]);
    assert.equal(doc.base.commit, fx.base);
    assert.equal(doc.head.commit, head);
    assert.equal(doc.head.tree, git(fx.root, ["rev-parse", `${head}^{tree}`]));
    assert.deepEqual(doc.commits.map((c) => c.commit), [head]);
    assert.deepEqual(doc.commits[0].parents, [fx.base]);
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("CCI (2) a retained prior result under the evidence/critic layout is excluded by exact path with its version list", () => {
  const fx = cciFixture();
  try {
    cciWrite(fx.root, "specs/feat-x/evidence/critic/p1/report.md", "report one\n");
    cciWrite(fx.root, "evidence/critic/p2/report.md", "report two\n");
    cciWrite(fx.root, "evidence/other/notes.md", "not a critic result\n");
    cciWrite(fx.root, "src/a.txt", "changed\n");
    const head = commit(fx.root, "with retained results");
    const doc = deriveCriticCorrectionInputBindings({ repoRoot: fx.root, base: fx.base, head });
    assert.deepEqual(doc.exclusions.map((e) => e.path), ["evidence/critic/p2/report.md", "specs/feat-x/evidence/critic/p1/report.md"]);
    for (const entry of doc.exclusions) {
      assert.equal(entry.role, "retained prior result");
      assert.equal(entry.versions.length, 1);
      assert.equal(entry.versions[0].commit, head);
      assert.equal(entry.versions[0].change, "added");
      assert.equal(entry.versions[0].blobBefore, "absent");
      assert.equal(entry.versions[0].modeBefore, "absent");
      assert.equal(entry.versions[0].modeAfter, "100644");
    }
    assert.equal(doc.exclusions[0].versions[0].blobAfter, git(fx.root, ["rev-parse", `${head}:evidence/critic/p2/report.md`]));
    assert.equal(doc.exclusions[0].versions[0].sha256After, sha256("report two\n"));
    assert.deepEqual(doc.sourcePaths, ["evidence/other/notes.md", "src/a.txt"]);
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("CCI (2b) the lineage and delta-request files the course registration writes beside the evidence directory are retained prior results (PF-98)", () => {
  const fx = cciFixture();
  const digest = "a".repeat(64);
  const lineage = `specs/feat-x/evidence/critic-lineage-${digest}.json`;
  const delta = `specs/feat-x/evidence/critic-delta-request-${digest}.json`;
  const lookalikes = [
    `specs/feat-x/evidence/critic-lineage-${"a".repeat(63)}.json`,
    `specs/feat-x/evidence/critic-lineage-${digest}.json.bak`,
    `specs/feat-x/notes/critic-delta-request-${digest}.json`,
    `specs/feat-x/evidence/sub/critic-lineage-${digest}.json`,
  ];
  try {
    cciWrite(fx.root, lineage, '{"verdict":"FAIL","findings":[]}\n');
    cciWrite(fx.root, delta, '{"schema":"pipeline.critic-delta-request.v1"}\n');
    for (const path of lookalikes) cciWrite(fx.root, path, "not a registration artifact\n");
    cciWrite(fx.root, "src/a.txt", "changed\n");
    const head = commit(fx.root, "course registration evidence");
    const doc = deriveCriticCorrectionInputBindings({ repoRoot: fx.root, base: fx.base, head });
    assert.deepEqual(doc.exclusions.map((e) => e.path), [delta, lineage]);
    for (const entry of doc.exclusions) assert.equal(entry.role, "retained prior result");
    assert.deepEqual(doc.sourcePaths, [...lookalikes, "src/a.txt"].sort());
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("CCI (2d) C20 w252 (G20-11): the reader-review skill's retained reports are retained prior results; look-alikes stay source", () => {
  const fx = cciFixture();
  const retained = ["specs/feat-x/evidence/reader-review/phase-one/2.md", "specs/feat-x/evidence/reader-review/phase-two/2.md"];
  const lookalikes = ["specs/feat-x/evidence/reader-review.md", "specs/feat-x/notes/reader-review/phase-one/1.md", "specs/feat-x/evidence/reader-reviews/phase-one/1.md", "docs/reader-review/phase-one/1.md"];
  try {
    for (const path of retained) cciWrite(fx.root, path, "reader report\n");
    for (const path of lookalikes) cciWrite(fx.root, path, "not a retained reader report\n");
    cciWrite(fx.root, "src/a.txt", "changed\n");
    const head = commit(fx.root, "reader review evidence");
    const doc = deriveCriticCorrectionInputBindings({ repoRoot: fx.root, base: fx.base, head });
    assert.deepEqual(doc.exclusions.map((e) => e.path), retained);
    for (const entry of doc.exclusions) assert.equal(entry.role, "retained prior result");
    assert.deepEqual(doc.sourcePaths, [...lookalikes, "src/a.txt"].sort());
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("CCI (2e) C48: prior close artifacts (Critic addenda, disposition evidence, feature result.md, audit-bundles) are retained prior results; look-alikes stay source", () => {
  const fx = cciFixture();
  const retained = [
    "audit-bundles/feat-x/b1/README.md",
    "backlog/evidence/critic-disposition-evidence-t2.md",
    "backlog/evidence/dispatch-critic-addendum-t2.json",
    "evidence/critic-disposition-evidence-t1.md",
    "evidence/dispatch-critic-addendum-t1.json",
    "specs/2026-10-26-feat-x/result.md",
  ];
  const lookalikes = [
    "evidence/dispatch-critic-addendum.json",
    "evidence/other/result.md",
    "specs/2026-10-26-feat-x/notes/result.md",
  ];
  try {
    for (const path of retained) cciWrite(fx.root, path, "prior review PASS reference\n");
    for (const path of lookalikes) cciWrite(fx.root, path, "ordinary file\n");
    cciWrite(fx.root, "src/fix.ts", "export const ok = true;\n");
    const head = commit(fx.root, "late fix after close attempt");
    const doc = deriveCriticCorrectionInputBindings({ repoRoot: fx.root, base: fx.base, head });
    assert.deepEqual(doc.exclusions.map((e) => e.path), retained);
    for (const entry of doc.exclusions) assert.equal(entry.role, "retained prior result");
    assert.deepEqual(doc.sourcePaths, [...lookalikes, "src/fix.ts"].sort());
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("CCI (2f) C67C-S3 (AC-108): a close-attempt commit's committed dispatch records and pipeline-state files are exclusions with their roles and blob identities, never source; look-alikes stay source", () => {
  const fx = cciFixture();
  const records = ["evidence/dispatch-record-feat-1.json", "evidence/dispatch-record-feat-2.json", "evidence/dispatch-record-feat-3.json"];
  const states = ["project/pipeline-state.json", ".claude/pipeline-state.json"];
  const lookalikes = [
    "evidence/dispatch-record.json", "evidence/dispatch-record-feat-1.json.bak", "evidence/dispatch-records-feat-1.json", "evidence/sub/dispatch-record-feat-1.json",
    "src/evidence/dispatch-record-feat-1.json", "backlog/evidence/dispatch-record-feat-1.json", "specs/feat-x/evidence/dispatch-record-feat-1.json",
    "evidence/dispatch-attempt-feat-1.json", "project/pipeline-state.json.bak", "project/other/pipeline-state.json", "src/pipeline-state.json", "docs/pipeline-state.json",
  ];
  try {
    cciWrite(fx.root, "src/game.cpp", "int main() { return 0; }\n");
    const sourceCommit = commit(fx.root, "feature source");
    for (const path of records) cciWrite(fx.root, path, `{"report":{"text":"${CCI_MARKER} ${path}"}}\n`);
    for (const path of states) cciWrite(fx.root, path, `{"phase":"close","marker":"${CCI_MARKER}"}\n`);
    for (const path of lookalikes) cciWrite(fx.root, path, "ordinary file\n");
    cciWrite(fx.root, "project/consumer-verify.mjs", "// Pipeline consumer Verify adapter v1\n");
    const head = commit(fx.root, "close attempt: verify-evidence-producer needs a clean worktree");
    const doc = deriveCriticCorrectionInputBindings({ repoRoot: fx.root, base: fx.base, head });
    const excluded = [...records, ...states].sort();
    assert.deepEqual(doc.exclusions.map((e) => e.path), excluded);
    for (const entry of doc.exclusions) {
      assert.equal(entry.role, records.includes(entry.path) ? "retained prior result" : "project-state record", entry.path);
      assert.equal(entry.versions.length, 1);
      const bytes = readFileSync(join(fx.root, ...entry.path.split("/")));
      assert.equal(entry.versions[0].change, "added");
      assert.equal(entry.versions[0].blobAfter, git(fx.root, ["rev-parse", `${head}:${entry.path}`]));
      assert.equal(entry.versions[0].sha256After, sha256(bytes));
      assert.equal(entry.versions[0].modeAfter, "100644");
    }
    assert.deepEqual(doc.sourcePaths, ["project/consumer-verify.mjs", "src/game.cpp", ...lookalikes].sort());
    assert.equal(JSON.stringify(doc).includes(CCI_MARKER), false, "no excluded body byte reaches the bindings");
    // The same range split at the source commit: the source commit alone is source only.
    const early = deriveCriticCorrectionInputBindings({ repoRoot: fx.root, base: fx.base, head: sourceCommit });
    assert.deepEqual(early.exclusions, []);
    assert.deepEqual(early.sourcePaths, ["src/game.cpp"]);
    // The Critic's read guard follows the same classification (criticExcludedRole shares classify).
    const calibration = { project: "fixture", handover: "docs/state.md" };
    for (const path of records) assert.equal(criticExcludedRole(path, calibration), "retained prior result", path);
    for (const path of states) assert.equal(criticExcludedRole(path, calibration), "project-state record", path);
    for (const path of ["src/game.cpp", "project/consumer-verify.mjs", ...lookalikes]) assert.equal(criticExcludedRole(path, calibration), null, path);
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

// D213: the calibration names, positively, the files that quote earlier Critic findings (the finding-disposition record role).
const cciCalibration =(root, extra) => cciWrite(root, "project/pipeline.json", `${JSON.stringify({ project: "fixture", handover: "docs/state.md", ...extra })}\n`);
test("CCI (2c) files named by the calibration finding-record list are finding-disposition records; a file never declares itself and look-alikes stay source (D213)", () => {
  const fx = cciFixture();
  try {
    cciCalibration(fx.root, { [FINDING_RECORDS_FIELD]: ["backlog/items/", "docs/pipeline-feedback-06.md"] });
    cciWrite(fx.root, "backlog/items/2026-10-30-deviation.md", `source: "Critic-Befund F-1 ${CCI_MARKER}"\n`);
    cciWrite(fx.root, "docs/pipeline-feedback-06.md", `Critic-Befund F3 ${CCI_MARKER}\n`);
    cciWrite(fx.root, "backlog/other/x.md", "not listed\n");
    cciWrite(fx.root, "docs/pipeline-feedback-07.md", "not listed\n");
    cciWrite(fx.root, "src/a.txt", "---\nrole: finding-disposition record\n---\nchanged\n");
    const head = commit(fx.root, "finding records");
    const doc = deriveCriticCorrectionInputBindings({ repoRoot: fx.root, base: fx.base, head });
    assert.deepEqual(doc.exclusions.map((e) => [e.path, e.role]), [["backlog/items/2026-10-30-deviation.md", "finding-disposition record"], ["docs/pipeline-feedback-06.md", "finding-disposition record"]]);
    assert.deepEqual(doc.sourcePaths, ["backlog/other/x.md", "docs/pipeline-feedback-07.md", "project/pipeline.json", "src/a.txt"]);
    assert.equal(JSON.stringify(doc).includes(CCI_MARKER), false);
    assert.deepEqual(bindingsRoleCounts(doc), { "retained prior result": 0, "project-state record": 0, "finding-disposition record": 2, source: 4 });
    // Without the list in the calibration at the head the same files are source: only the committed list excludes.
    cciCalibration(fx.root, {});
    const unlisted = commit(fx.root, "drop the finding-record list");
    const without = deriveCriticCorrectionInputBindings({ repoRoot: fx.root, base: fx.base, head: unlisted });
    assert.deepEqual(without.exclusions, []);
    assert.ok(without.sourcePaths.includes("backlog/items/2026-10-30-deviation.md") && without.sourcePaths.includes("docs/pipeline-feedback-06.md"));
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("CCI (2d) a malformed finding-record list is refused CCI-FINDING-RECORDS, also with projectStateOptional, and an absent list means none (D213)", () => {
  const fx = cciFixture();
  try {
    cciWrite(fx.root, "src/a.txt", "changed\n");
    const absent = commit(fx.root, "no list");
    assert.equal(deriveCriticCorrectionInputBindings({ repoRoot: fx.root, base: fx.base, head: absent }).exclusions.length, 0);
    const bad = [
      "backlog/items/", { path: "backlog/items/" },
      ["backlog/items/*.md"], ["/abs/path.md"], ["../up.md"], ["a/./b.md"], ["a\\b.md"], [""], [7], ["a//b.md"],
      Array.from({ length: 65 }, (_, i) => `backlog/items/${i}.md`),
    ];
    for (const value of bad) {
      cciCalibration(fx.root, { [FINDING_RECORDS_FIELD]: value });
      const head = commit(fx.root, `bad list ${JSON.stringify(value).slice(0, 30)}`);
      cciRefusal(() => deriveCriticCorrectionInputBindings({ repoRoot: fx.root, base: fx.base, head }), "CCI-FINDING-RECORDS");
      cciRefusal(() => deriveCriticCorrectionInputBindings({ repoRoot: fx.root, base: fx.base, head, projectStateOptional: true }), "CCI-FINDING-RECORDS");
    }
    cciCalibration(fx.root, { [FINDING_RECORDS_FIELD]: [] });
    assert.equal(deriveCriticCorrectionInputBindings({ repoRoot: fx.root, base: fx.base, head: commit(fx.root, "empty list") }).exclusions.length, 0);
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("CCI (2e) a rename between a finding-record path and a source path crosses classes and is refused CCI-MIXED (D213)", () => {
  const fx = cciFixture();
  try {
    cciCalibration(fx.root, { [FINDING_RECORDS_FIELD]: ["backlog/items/"] });
    const calibrated = commit(fx.root, "calibrate finding records");
    mkdirSync(join(fx.root, "backlog", "items"), { recursive: true });
    git(fx.root, ["mv", "src/a.txt", "backlog/items/a.txt"]);
    const head = commit(fx.root, "rename into the finding records");
    cciRefusal(() => deriveCriticCorrectionInputBindings({ repoRoot: fx.root, base: calibrated, head }), "CCI-MIXED");
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("CCI (3) a state file changed in three commits gives three versions with chained blob and mode transitions", () => {
  const fx = cciFixture();
  try {
    const blob0 = git(fx.root, ["rev-parse", `${fx.base}:docs/state.md`]);
    cciWrite(fx.root, "docs/state.md", "state v1\n");
    const c1 = commit(fx.root, "state 1");
    cciWrite(fx.root, "docs/state.md", "state v2\n");
    cciWrite(fx.root, "src/a.txt", "touched\n");
    const c2 = commit(fx.root, "state 2");
    cciWrite(fx.root, "docs/state.md", "state v3\n");
    fs.chmodSync(join(fx.root, "docs", "state.md"), 0o755);
    const c3 = commit(fx.root, "state 3");
    const doc = deriveCriticCorrectionInputBindings({ repoRoot: fx.root, base: fx.base, head: c3 });
    assert.equal(doc.exclusions.length, 1);
    const entry = doc.exclusions[0];
    assert.equal(entry.path, "docs/state.md");
    assert.equal(entry.role, "project-state record");
    assert.deepEqual(entry.versions.map((v) => v.commit), [c1, c2, c3]);
    assert.equal(entry.versions[0].blobBefore, blob0);
    assert.equal(entry.versions[1].blobBefore, entry.versions[0].blobAfter);
    assert.equal(entry.versions[2].blobBefore, entry.versions[1].blobAfter);
    assert.equal(entry.versions[2].blobAfter, git(fx.root, ["rev-parse", `${c3}:docs/state.md`]));
    assert.deepEqual(entry.versions.map((v) => [v.modeBefore, v.modeAfter]), [["100644", "100644"], ["100644", "100644"], ["100644", "100755"]]);
    assert.deepEqual(entry.versions.map((v) => v.sha256After), [sha256("state v1\n"), sha256("state v2\n"), sha256("state v3\n")]);
    assert.deepEqual(doc.commits.map((c) => c.commit), [c1, c2, c3]);
    assert.deepEqual(doc.sourcePaths, ["src/a.txt"]);
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("CCI (4) a deleted state file records explicit absence on the after side", () => {
  const fx = cciFixture();
  try {
    git(fx.root, ["rm", "-q", "docs/state.md"]);
    const head = commit(fx.root, "delete state");
    const doc = deriveCriticCorrectionInputBindings({ repoRoot: fx.root, base: fx.base, head });
    assert.equal(doc.exclusions.length, 1);
    const version = doc.exclusions[0].versions[0];
    assert.equal(version.change, "deleted");
    assert.equal(version.blobAfter, "absent");
    assert.equal(version.modeAfter, "absent");
    assert.equal(version.sha256After, "absent");
    assert.equal(version.blobBefore, git(fx.root, ["rev-parse", `${fx.base}:docs/state.md`]));
    assert.equal(version.modeBefore, "100644");
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("CCI (5) a rename across classes is refused CCI-MIXED", () => {
  const fx = cciFixture();
  try {
    mkdirSync(join(fx.root, "evidence", "critic", "p1"), { recursive: true });
    git(fx.root, ["mv", "src/a.txt", "evidence/critic/p1/a.txt"]);
    const head = commit(fx.root, "rename across classes");
    cciRefusal(() => deriveCriticCorrectionInputBindings({ repoRoot: fx.root, base: fx.base, head }), "CCI-MIXED");
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("CCI (6) the document, the written file and the CLI stdout carry no byte of an excluded file", () => {
  const fx = cciFixture();
  try {
    cciWrite(fx.root, "evidence/critic/p1/report.md", `${CCI_MARKER}\n`);
    cciWrite(fx.root, "docs/state.md", `state with ${CCI_MARKER}\n`);
    cciWrite(fx.root, "src/a.txt", "changed\n");
    const head = commit(fx.root, "excluded bodies");
    const doc = deriveCriticCorrectionInputBindings({ repoRoot: fx.root, base: fx.base, head });
    assert.equal(doc.exclusions.length, 2);
    assert.equal(JSON.stringify(doc).includes(CCI_MARKER), false);
    const result = cciCli(fx.root, fx.base, head, "scratch/bindings.json");
    assert.equal(result.status, 0, String(result.stderr));
    assert.equal(result.stdout.includes(CCI_MARKER), false);
    const line = JSON.parse(result.stdout.trim());
    assert.equal(line.schema, CRITIC_CORRECTION_INPUT_BINDINGS_SCHEMA);
    assert.equal(line.digestSha256, doc.digestSha256);
    const written = readFileSync(join(fx.root, "scratch", "bindings.json"), "utf8");
    assert.equal(written.includes(CCI_MARKER), false);
    assert.equal(JSON.parse(written).digestSha256, doc.digestSha256);
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("CCI (7) the same range twice gives the same digest, and the digest covers the document without its own field", () => {
  const fx = cciFixture();
  try {
    cciWrite(fx.root, "docs/state.md", "state v1\n");
    cciWrite(fx.root, "src/a.txt", "changed\n");
    const head = commit(fx.root, "change");
    const one = deriveCriticCorrectionInputBindings({ repoRoot: fx.root, base: fx.base, head });
    const two = deriveCriticCorrectionInputBindings({ repoRoot: fx.root, base: fx.base, head });
    assert.equal(one.digestSha256, two.digestSha256);
    assert.deepEqual(one, two);
    const { digestSha256, ...rest } = one;
    assert.equal(digestSha256, sha256Canonical(rest));
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("CCI (8) an unreadable calibration is refused CCI-CALIBRATION, and the CLI writes only under scratch/ and never overwrites", () => {
  const fx = cciFixture();
  try {
    cciWrite(fx.root, "src/a.txt", "changed\n");
    const head = commit(fx.root, "source");
    const okOut = cciCli(fx.root, fx.base, head, "scratch/out.json");
    assert.equal(okOut.status, 0, String(okOut.stderr));
    const again = cciCli(fx.root, fx.base, head, "scratch/out.json");
    assert.equal(again.status, 2);
    assert.equal(JSON.parse(again.stdout.trim()).code, "CCI-OUT");
    const outside = cciCli(fx.root, fx.base, head, "evidence/out.json");
    assert.equal(outside.status, 2);
    assert.equal(JSON.parse(outside.stdout.trim()).code, "CCI-OUT");
    assert.equal(spawnSync("test", ["-e", join(fx.root, "evidence", "out.json")]).status, 1);
    writeFileSync(join(fx.root, "project", "pipeline.json"), "{ not json");
    const broken = commit(fx.root, "break calibration");
    cciRefusal(() => deriveCriticCorrectionInputBindings({ repoRoot: fx.root, base: fx.base, head: broken }), "CCI-CALIBRATION");
    git(fx.root, ["rm", "-q", "project/pipeline.json"]);
    const missing = commit(fx.root, "remove calibration");
    cciRefusal(() => deriveCriticCorrectionInputBindings({ repoRoot: fx.root, base: fx.base, head: missing }), "CCI-CALIBRATION");
    const cli = cciCli(fx.root, fx.base, missing, "scratch/other.json");
    assert.equal(cli.status, 2);
    assert.equal(JSON.parse(cli.stdout.trim()).code, "CCI-CALIBRATION");
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

// ---- CCI preflight: a range with project-state or retained-result paths needs the bindings file (AC-160; slice C3) ----
function cciPreflightFixture(candidateFiles, { calibration = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), "cci-preflight-"));
  git(root, ["init", "-q"]);
  cciWrite(root, ".claude/pipeline.yaml", "governance:\n  guidelines_path: governance/guidelines\n  policies_path: governance/policies\n");
  cciWrite(root, "governance/guidelines/review.md", "Review changed code.\n");
  cciWrite(root, "governance/policies/checklist.md", "- verify\n");
  cciWrite(root, "specs/spec.md", "# Spec\n");
  cciWrite(root, "docs/state.md", "state v0\n");
  cciWrite(root, "src/a.txt", "alpha content that is long enough for rename detection\nsecond line\nthird line\n");
  if (calibration) cciWrite(root, "project/pipeline.json", `${JSON.stringify({ project: "fixture", handover: "docs/state.md" })}\n`);
  const base = commit(root, "base");
  cciWrite(root, "specs/spec.md", "# Spec\n\nchanged\n");
  for (const [rel, content] of Object.entries(candidateFiles)) cciWrite(root, rel, content);
  const candidate = commit(root, "candidate");
  const tree = git(root, ["rev-parse", "HEAD^{tree}"]);
  cciWrite(root, "evidence/verify.json", `${JSON.stringify(verifyValue(candidate, tree))}\n`);
  cciWrite(root, "evidence/prior-critic.json", `${JSON.stringify({ candidate: { commit: base, tree: git(root, ["rev-parse", `${base}^{tree}`]) } })}\n`);
  return { root, base, candidate, tree };
}
function cdpRefusal(run, code) {
  let caught = null;
  assert.throws(run, (error) => { caught = error; return error instanceof CriticDispatchPreflightError && error.code === code; });
  return caught;
}
function cciWriteBindings(fx, head, rel = "scratch/bindings.json") {
  const doc = deriveCriticCorrectionInputBindings({ repoRoot: fx.root, base: fx.base, head });
  cciWrite(fx.root, rel, `${JSON.stringify(doc)}\n`);
  return doc;
}

test("CCI preflight (1) a range without state or retained-result paths admits as before and echoes no bindings", () => {
  const fx = cciPreflightFixture({ "src/a.txt": "changed\n" });
  try {
    const result = preflightCriticDispatch(input(fx));
    assert.equal(result.status, "packet-ready");
    assert.equal(Object.hasOwn(result, "correctionInputBindings"), false);
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

// Restated (D223 slice 3, 2026-10-31). Intent of the original case: a range containing project-state paths must never reach the Critic
// without bindings. That intent is kept; the route changed: with NO bindings field the preflight derives the bindings itself (in memory,
// the function the derive verb calls), judges them exactly as it judges a given file, and reports them in its result. The old refusal
// CDP-CORRECTION-INPUT-REQUIRED can no longer occur.
test("CCI preflight (2) a range with the handover file changed and no bindings field is derived in memory and reported (restated: was CDP-CORRECTION-INPUT-REQUIRED)", () => {
  const fx = cciPreflightFixture({ "docs/state.md": "state v1\n" });
  try {
    const result = preflightCriticDispatch(input(fx));
    assert.equal(result.status, "packet-ready");
    const doc = deriveCriticCorrectionInputBindings({ repoRoot: fx.root, base: fx.base, head: fx.candidate });
    assert.equal(result.correctionInputBindings.path, null);
    assert.equal(result.correctionInputBindings.derived, true);
    assert.equal(result.correctionInputBindings.digestSha256, doc.digestSha256);
    assert.deepEqual(result.correctionInputBindings.bindings, doc, "the result carries the derived document");
    assert.equal(result.correctionInputBindings.bindings.exclusions.find((entry) => entry.path === "docs/state.md").role, "project-state record");
    assert.equal(fs.existsSync(join(fx.root, "scratch", "bindings.json")), false, "the preflight stays read-only: it writes no bindings file");
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("CCI preflight (3) the same range with a correct bindings file admits and echoes its path and digest", () => {
  const fx = cciPreflightFixture({ "docs/state.md": "state v1\n", "src/a.txt": "changed\n" });
  try {
    const doc = cciWriteBindings(fx, fx.candidate);
    const result = preflightCriticDispatch(input(fx, { correctionInputBindings: "scratch/bindings.json" }));
    assert.equal(result.status, "packet-ready");
    assert.deepEqual(result.correctionInputBindings, { path: "scratch/bindings.json", digestSha256: doc.digestSha256 });
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("CCI preflight (4) a bindings file written for another head, or an unreadable one, is CDP-CORRECTION-INPUT-STALE", () => {
  const fx = cciPreflightFixture({ "docs/state.md": "state v1\n" });
  try {
    cciWrite(fx.root, "docs/state.md", "state v2\n");
    const later = commit(fx.root, "later head");
    cciWriteBindings(fx, later);
    const error = cdpRefusal(() => preflightCriticDispatch(input(fx, { correctionInputBindings: "scratch/bindings.json" })), "CDP-CORRECTION-INPUT-STALE");
    assert.ok(error.message.startsWith("Run "));
    assert.ok(error.message.includes("critic-correction-input-bindings.mjs derive"));
    assert.ok(error.message.length <= 220 && !error.message.includes("\n"));
    cdpRefusal(() => preflightCriticDispatch(input(fx, { correctionInputBindings: "scratch/absent.json" })), "CDP-CORRECTION-INPUT-STALE");
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

// Restated (D223 slice 3): intent kept (a retained prior result under the Critic results location is always bound as an exclusion); the
// route changed from "refused until the caller derives a file" to "derived and reported by the preflight itself".
test("CCI preflight (5) a retained prior result under the Critic results location is bound as an exclusion, derived when no file is given (restated: was REQUIRED)", () => {
  const fx = cciPreflightFixture({ "specs/feat-x/evidence/critic/p1/result.md": "retained\n" });
  try {
    const derivedResult = preflightCriticDispatch(input(fx));
    assert.equal(derivedResult.correctionInputBindings.derived, true);
    assert.equal(derivedResult.correctionInputBindings.bindings.exclusions[0].role, "retained prior result");
    cciWriteBindings(fx, fx.candidate);
    assert.equal(preflightCriticDispatch(input(fx, { correctionInputBindings: "scratch/bindings.json" })).status, "packet-ready");
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("CCI preflight (6) a rename across classes is CDP-CORRECTION-INPUT-REFUSED carrying the CCI code", () => {
  const fx = cciPreflightFixture({});
  try {
    mkdirSync(join(fx.root, "evidence", "critic", "p1"), { recursive: true });
    git(fx.root, ["mv", "src/a.txt", "evidence/critic/p1/a.txt"]);
    const candidate = commit(fx.root, "rename across classes");
    const tree = git(fx.root, ["rev-parse", "HEAD^{tree}"]);
    writeFileSync(join(fx.root, "evidence", "verify.json"), `${JSON.stringify(verifyValue(candidate, tree))}\n`);
    const error = cdpRefusal(() => preflightCriticDispatch(input({ ...fx, candidate })), "CDP-CORRECTION-INPUT-REFUSED");
    assert.ok(error.message.includes("CCI-MIXED"));
    // Live 2026-11-08: the caller saw a bare code and no way out.
    const printed = JSON.parse(criticDispatchPreflightRefusalLine(error));
    assert.match(printed.reason, /src\/a\.txt -> evidence\/critic\/p1\/a\.txt crosses classes/u);
    assert.match(printed.reason, /two separate commits/u);
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("C21 a source file moved into the state archive is a reviewed deletion plus an excluded addition, and the preflight admits the range", () => {
  const fx = cciFixture();
  try {
    mkdirSync(join(fx.root, "docs", "state-archive"), { recursive: true });
    git(fx.root, ["mv", "src/a.txt", "docs/state-archive/a.txt"]);
    const moved = commit(fx.root, "archive a resolved note");
    const document = deriveCriticCorrectionInputBindings({ repoRoot: fx.root, base: fx.base, head: moved });
    assert.ok(document.sourcePaths.includes("src/a.txt"));
    const archived = document.exclusions.find((row) => row.path === "docs/state-archive/a.txt");
    assert.equal(archived.role, "project-state record");
    assert.equal(archived.versions[0].change, "added");
    git(fx.root, ["mv", "docs/state-archive/a.txt", "src/a.txt"]);
    const back = commit(fx.root, "the reverse direction");
    cciRefusal(() => deriveCriticCorrectionInputBindings({ repoRoot: fx.root, base: moved, head: back }), "CCI-MIXED");
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
  const live = cciPreflightFixture({});
  try {
    mkdirSync(join(live.root, "docs", "state-archive"), { recursive: true });
    git(live.root, ["mv", "src/a.txt", "docs/state-archive/a.txt"]);
    const candidate = commit(live.root, "archive a resolved note");
    const tree = git(live.root, ["rev-parse", "HEAD^{tree}"]);
    writeFileSync(join(live.root, "evidence", "verify.json"), `${JSON.stringify(verifyValue(candidate, tree))}\n`);
    const result = preflightCriticDispatch(input({ ...live, candidate }));
    assert.equal(result.status, "packet-ready");
    assert.equal(result.correctionInputBindings.bindings.exclusions.find((row) => row.path === "docs/state-archive/a.txt").role, "project-state record");
  } finally { rmSync(live.root, { recursive: true, force: true }); }
});

test("CCI preflight (7) projectStateOptional lets an unreadable calibration mean no project-state paths, while the default still refuses", () => {
  const fx = cciPreflightFixture({ "docs/state.md": "state v1\n", "evidence/critic/p1/r.md": "retained\n" }, { calibration: false });
  try {
    cciRefusal(() => deriveCriticCorrectionInputBindings({ repoRoot: fx.root, base: fx.base, head: fx.candidate }), "CCI-CALIBRATION");
    const doc = deriveCriticCorrectionInputBindings({ repoRoot: fx.root, base: fx.base, head: fx.candidate, projectStateOptional: true });
    assert.deepEqual(doc.exclusions.map((entry) => entry.path), ["evidence/critic/p1/r.md"]);
    assert.ok(doc.sourcePaths.includes("docs/state.md"));
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

// ===== CCA-PARENT push-review route (backlog 2026-10-30): consumer lineage shape, followed repair, base derivation, refusal texts =====
import { admitSessionCriticReview as parentAdmit, finalizeSessionCriticReview as parentFinalize, runSessionCriticFinalizerCli as parentFinalizerCli } from "./session-critic-finalizer.mjs";
import { addCriticReviewLineage as parentAddLineage, addCriticDeltaRequest as parentAddDelta } from "../lib/feature-package-registration.mjs";
import * as parentAdmissionLib from "../lib/critic-course-admission.mjs";
import * as parentPushPrepare from "./push-prepare.mjs";
const PARENT_GUARDRAILS = [".claude/pipeline.yaml", "governance/guidelines/review.md", "governance/policies/checklist.md"];
const PARENT_PASS = { findings: [], deliberately_not_flagged: ["scope"], trajectory_verdict: "consistent", trajectory_evidence: "candidate evidence inspected", briefing_violations: [], pass: true };
const PARENT_FAIL = { ...PARENT_PASS, pass: false, findings: [{ gap: "behavior missing", risk: "consumer breaks", severity: "major", evidence: "specs/held-feature/spec.md:1", spec_ref: "AC-1" }] };
const parentOrigin = (q) => ({ schema: "pipeline.session-critic-source-return.v1", issuer: "source", packetId: q.packetId, packetDigest: q.packetDigest, claimant: q.claimant, sessionId: q.sessionId, verdictSha256: q.verdictSha256, issuedAtMs: Date.now() - 1000, expiresAtMs: Date.now() + 60000 });
const parentCommitPaths = (root, paths, message) => { git(root, ["add", "--", ...paths]); git(root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", message]); return git(root, ["rev-parse", "HEAD"]); };
function parentBindings(root, base, head) {
  const path = `scratch/correction-input-bindings-${head.slice(0, 12)}.json`;
  mkdirSync(join(root, "scratch"), { recursive: true });
  writeFileSync(join(root, path), `${JSON.stringify(deriveCriticCorrectionInputBindings({ repoRoot: root, base, head, projectStateOptional: true }), null, 2)}\n`);
  return path;
}
function parentRegisterDiagnostic(root, featureId, candidate, tag) {
  const specPath = `specs/${featureId}/spec.md`, manifestPath = `specs/${featureId}/lifecycle.json`;
  const logPath = `specs/${featureId}/evidence/targeted-${tag}.log`, diagnosticPath = `specs/${featureId}/evidence/diagnostic-${tag}.json`, capturedPath = `evidence/${featureId}-targeted-${tag}.log`;
  const produced = produceCriticDiagnostic({ root, candidate, specPath, guardrailPaths: PARENT_GUARDRAILS, command: [process.execPath, "-e", "process.exit(0)"], logPath: capturedPath });
  writeFileSync(join(root, logPath), readFileSync(join(root, capturedPath)));
  produced.targeted.log.path = logPath;
  writeFileSync(join(root, diagnosticPath), JSON.stringify(produced));
  const manifest = JSON.parse(readFileSync(join(root, manifestPath), "utf8"));
  for (const path of [logPath, diagnosticPath]) manifest.artifacts.push({ class: "candidate-evidence", path, sha256: sha256(readFileSync(join(root, path))), authority: false, mutability: "immutable", retention: "retain" });
  writeFileSync(join(root, manifestPath), JSON.stringify(manifest));
  const registration = parentCommitPaths(root, [manifestPath, logPath, diagnosticPath], `register the ${tag} diagnostic`);
  return { diagnosticPath, registration };
}
function parentDeltaRequest(root, changedBehaviorClaims = ["fix-one"], flags = {}) {
  const base = { changedBehaviorClaims, coordinatorImpactConfirmed: true, trustBoundaryChanged: false, impactAmbiguous: false, ...flags };
  writeFileSync(join(root, "delta-input.json"), JSON.stringify({ ...base, pathInvariantMap: { "placeholder.mjs": ["inv-one"] } }));
  // C30d: a true impactAmbiguous (the effective full round) is registered only with the Coordinator's explicit confirmation (trustBoundaryChanged no longer asks for one, AC-108).
  const confirmFullRound = base.impactAmbiguous === true;
  const first = parentAddDelta({ root, inputPath: "delta-input.json", confirmFullRound });
  assert.equal(first.code, "FPR-DELTA-MAP", JSON.stringify(first));
  writeFileSync(join(root, "delta-input.json"), JSON.stringify({ ...base, pathInvariantMap: Object.fromEntries(first.changedPaths.map((path) => [path, ["inv-one"]])) }));
  const added = parentAddDelta({ root, inputPath: "delta-input.json", confirmFullRound });
  assert.equal(added.status, "delta-request-added", JSON.stringify(added));
  return { added, registration: parentCommitPaths(root, added.commitPaths, "register the delta request") };
}
function parentRound(root, { featureId, taskId, packetId, base, candidate, registrationCommit, deltaRequestPath, diagnosticPath, verdict, specPath = `specs/${featureId}/spec.md` }) {
  const record = { schema: "pipeline.dispatch-record.v3", taskId, agentType: "default", model: "gpt-5.6-luna", effort: "medium", rulesetSha: "b7797309cf6abe175fd52b0a8749d82b43714ea0", dispatcher: "elephant", outcome: "completed", commits: [candidate], candidateCommit: candidate, resultSha256: "a".repeat(64), log: [{ phase: "implement", toolUseCount: 1 }], report: { text: "done", changedFiles: [specPath] }, criticRequired: { schema: "pipeline.critic-required-decision.v1", trigger: { schema: "pipeline.critic-trigger-input.v1", rigorLevel: 2, riskClass: "high", riskFlag: true, diff: { mechanical: false, architecture: false, guardrails: true, security: false } }, appliedRow: "T1" } };
  mkdirSync(join(root, "evidence"), { recursive: true });
  writeFileSync(join(root, `evidence/dispatch-record-${taskId}.json`), JSON.stringify(record));
  const preflightInput = { root, base, candidate, specPath, guardrailPaths: [], evidencePaths: [diagnosticPath], priorCriticEvidencePath: null, courseContext: { featureId, registrationCommit, acceptedReference: null, criterionLocator: null, deltaRequestPath },
    ...(deltaRequestPath === null ? {} : { correctionInputBindings: parentBindings(root, base, candidate) }) };
  const request = { preflightInput, taskId, projectId: "pipeline", sessionId: `session-${packetId.slice(0, 4)}`, packetId, route: { routeId: "session-critic", runner: "codex", adapter: "session-functional-equivalent", provider: "openai", modelTier: "higher-capability", effortTier: "xhigh" }, verdict };
  parentAdmit(request, {});
  const finalized = parentFinalize(request, { readOriginalSourceReturnFn: parentOrigin });
  assert.equal(finalized.status, "completed", JSON.stringify(finalized));
  return finalized;
}
// W9 / D223: the finalizer WRITES the lineage when a round finishes. The fixture asserts that write (status "written"), then the explicit
// register call as an idempotent replay ("already-registered"); the registered files are then committed as before.
function parentWrittenLineage(root, packetId, finalized) {
  assert.equal(finalized.lineage?.status, "written", `the finalizer writes the lineage: ${JSON.stringify(finalized.lineage)}`);
  const replay = parentAddLineage({ root, packetId });
  assert.equal(replay.status, "already-registered", JSON.stringify(replay));
  assert.equal(replay.lineagePath, finalized.lineage.lineagePath);
  return finalized.lineage;
}
/** The consumer's shape: rounds 1 and 2 registered as lineage, round 3 passed but not registered, correction commits after it. */
function parentLineageFixture({ afterRound = null } = {}) {
  const featureId = "held-feature", prefix = `specs/${featureId}`, specPath = `${prefix}/spec.md`, manifestPath = `${prefix}/lifecycle.json`, unitPath = `${prefix}/design/critic-review-unit.json`;
  const root = mkdtempSync(join(tmpdir(), "cdp-parent-"));
  git(root, ["init", "-q", "-b", "main"]);
  mkdirSync(join(root, ".claude"), { recursive: true }); mkdirSync(join(root, "governance", "guidelines"), { recursive: true }); mkdirSync(join(root, "governance", "policies"), { recursive: true });
  writeFileSync(join(root, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\ngovernance:\n  guidelines_path: governance/guidelines\n  policies_path: governance/policies\n");
  writeFileSync(join(root, "governance", "guidelines", "review.md"), "Review changed code.\n");
  writeFileSync(join(root, "governance", "policies", "checklist.md"), "- verify\n");
  writeFileSync(join(root, ".gitignore"), "/evidence/\n/scratch/\n");
  commit(root, "base");
  mkdirSync(join(root, prefix, "design"), { recursive: true }); mkdirSync(join(root, prefix, "evidence"), { recursive: true });
  writeFileSync(join(root, specPath), "# Complete behavior\nAC-1: deliver complete behavior\n");
  const unit = { schema: "pipeline.critic-review-unit.v1", kind: "feature-section", purpose: "Deliver one complete behavior", specPath, logicalWorkIds: ["scope-one", "scope-two"], criterionIds: ["AC-1"], deliveryBoundary: { mainRef: git(root, ["symbolic-ref", "HEAD"]) }, singletonRationale: null };
  writeFileSync(join(root, unitPath), JSON.stringify(unit));
  const topo = [["prd", "prd.md", true, "mutable", "active"], ["acceptance", "acceptance.md", false, "mutable", "active"], ["result", "result.md", false, "mutable", "active"], ["candidate-evidence", "evidence/seed.json", false, "immutable", "retain"]].map(([klass, rel, authority, mutability, retention]) => {
    const path = `${prefix}/${rel}`; writeFileSync(join(root, path), `${klass}\n`);
    return { class: klass, path, sha256: sha256(readFileSync(join(root, path))), authority, mutability, retention };
  });
  const manifest = { schema: "pipeline.feature-package.v1", feature: { id: featureId, rigor: 2 }, state: "approved", candidate: null, supersedes: null, artifacts: [
    { class: "spec", path: specPath, sha256: sha256(readFileSync(join(root, specPath))), authority: true, mutability: "mutable", retention: "active" },
    { class: "design", path: unitPath, sha256: sha256(readFileSync(join(root, unitPath))), authority: false, mutability: "immutable", retention: "retain" }, ...topo] };
  writeFileSync(join(root, manifestPath), JSON.stringify(manifest));
  const genesis = commit(root, "declare feature review unit");
  writeFileSync(join(root, specPath), "# Complete behavior\nAC-1: deliver complete behavior\nImplemented behavior.\n");
  manifest.artifacts[0].sha256 = sha256(readFileSync(join(root, specPath)));
  writeFileSync(join(root, manifestPath), JSON.stringify(manifest));
  const c1 = commit(root, "integrate feature behavior");
  const d1 = parentRegisterDiagnostic(root, featureId, c1, "r1");
  const f1 = parentRound(root, { featureId, taskId: "parent-task-1", packetId: "9a".repeat(16), base: genesis, candidate: c1, registrationCommit: d1.registration, deltaRequestPath: null, diagnosticPath: d1.diagnosticPath, verdict: PARENT_FAIL });
  const l1 = parentWrittenLineage(root, "9a".repeat(16), f1);
  parentCommitPaths(root, l1.commitPaths, "register lineage of round 1");
  const correct = (name) => { mkdirSync(join(root, "src"), { recursive: true }); writeFileSync(join(root, `src/${name}.mjs`), `export const ${name} = 1;\n`); return commit(root, `correction ${name}`); };
  const c2 = correct("fix2"); const d2 = parentRegisterDiagnostic(root, featureId, c2, "r2"); const q2 = parentDeltaRequest(root);
  const f2 = parentRound(root, { featureId, taskId: "parent-task-2", packetId: "9b".repeat(16), base: c1, candidate: c2, registrationCommit: q2.registration, deltaRequestPath: q2.added.deltaRequestPath, diagnosticPath: d2.diagnosticPath, verdict: PARENT_FAIL });
  const l2 = parentWrittenLineage(root, "9b".repeat(16), f2);
  parentCommitPaths(root, l2.commitPaths, "register lineage of round 2");
  if (afterRound === 2) return { root, featureId, specPath, genesis, c1, c2, correct };
  const c3 = correct("fix3"); const d3 = parentRegisterDiagnostic(root, featureId, c3, "r3"); const q3 = parentDeltaRequest(root);
  const f3 = parentRound(root, { featureId, taskId: "parent-task-3", packetId: "9c".repeat(16), base: c2, candidate: c3, registrationCommit: q3.registration, deltaRequestPath: q3.added.deltaRequestPath, diagnosticPath: d3.diagnosticPath, verdict: PARENT_PASS });
  // Round 3 passed but its lineage is never registered; correction commits follow it. Since D223 the finalizer wrote it into the tree, so the
  // fixture undoes that write to keep the pre-finalizer consumer state this case is about (the step under test is not stubbed).
  assert.equal(f3.lineage?.status, "written", JSON.stringify(f3.lineage));
  git(root, ["checkout", "--", manifestPath]); rmSync(join(root, f3.lineage.lineagePath), { force: true });
  const c4 = correct("fix4"); const d4 = parentRegisterDiagnostic(root, featureId, c4, "r4");
  return { root, featureId, specPath, genesis, c1, c2, c3, c4, evidence4: d4.diagnosticPath, head: d4.registration };
}
test("C29 L1 on a real retained course: a passing round that changed only the Spec leaves the earlier majors unresolved; a later reviewed code round resolves them", async () => {
  const { readLapsedCriticFindings } = await import("../lib/critic-lapsed-findings.mjs");
  const fx = parentLineageFixture({ afterRound: 2 });
  try {
    const head = () => git(fx.root, ["rev-parse", "HEAD"]);
    const lapsedAt = (commit) => readLapsedCriticFindings({ repoRoot: fx.root, featureId: fx.featureId, candidateCommit: commit, gitCommonDir: join(fx.root, ".git"), projectDir: fx.root });
    // Before round 3 the course ends in the failed round 2, which carries round 1's major open (the close refuses a failed round anyway).
    const before = lapsedAt(head());
    assert.equal(before.status, "open", JSON.stringify(before));
    assert.deepEqual(before.open.map((f) => [f.findingId, f.state, f.severity]), [[`CRF-${"9a".repeat(16)}-1`, "still-open", "major"]]);
    // Round 3: only the Spec changes, and the round passes.
    const manifestPath = `specs/${fx.featureId}/lifecycle.json`;
    writeFileSync(join(fx.root, fx.specPath), `${readFileSync(join(fx.root, fx.specPath), "utf8")}Clarified wording only.\n`);
    const manifest = JSON.parse(readFileSync(join(fx.root, manifestPath), "utf8"));
    manifest.artifacts.find((a) => a.class === "spec").sha256 = sha256(readFileSync(join(fx.root, fx.specPath)));
    writeFileSync(join(fx.root, manifestPath), JSON.stringify(manifest));
    // Only these two paths: a sweeping `git add -A` would also take the fixture's root-level delta input, which counts as possible code.
    const c3 = parentCommitPaths(fx.root, [fx.specPath, manifestPath], "clarify the spec");
    const d3 = parentRegisterDiagnostic(fx.root, fx.featureId, c3, "r3"); const q3 = parentDeltaRequest(fx.root, ["clarify"]);
    const f3 = parentRound(fx.root, { featureId: fx.featureId, taskId: "parent-task-3", packetId: "9c".repeat(16), base: fx.c2, candidate: c3, registrationCommit: q3.registration, deltaRequestPath: q3.added.deltaRequestPath, diagnosticPath: d3.diagnosticPath, verdict: PARENT_PASS });
    parentCommitPaths(fx.root, parentWrittenLineage(fx.root, "9c".repeat(16), f3).commitPaths, "register lineage of round 3");
    const afterSpecOnly = lapsedAt(head());
    const boundTo = (packet) => readLapsedCriticFindings({ repoRoot: fx.root, featureId: fx.featureId, candidateCommit: head(), gitCommonDir: join(fx.root, ".git"), boundPacketId: packet }).status;
    assert.equal(boundTo("9c".repeat(16)), "open", "a pre-check bound to the last registered round judges the course");
    assert.equal(boundTo("9d".repeat(16)), "unavailable", "a pre-check bound to a round not registered yet leaves it to the close's own check");
    assert.equal(afterSpecOnly.status, "open", JSON.stringify(afterSpecOnly));
    assert.deepEqual(afterSpecOnly.open.map((f) => [f.findingId, f.state]).sort(), [[`CRF-${"9a".repeat(16)}-1`, "marked-fixed-without-code"], [`CRF-${"9b".repeat(16)}-1`, "marked-fixed-without-code"]]);
    // Round 4 corrects the code and passes: the earlier majors are resolved.
    const c4 = fx.correct("fix4");
    const d4 = parentRegisterDiagnostic(fx.root, fx.featureId, c4, "r4"); const q4 = parentDeltaRequest(fx.root, ["fix-four"]);
    const f4 = parentRound(fx.root, { featureId: fx.featureId, taskId: "parent-task-4", packetId: "9d".repeat(16), base: c3, candidate: c4, registrationCommit: q4.registration, deltaRequestPath: q4.added.deltaRequestPath, diagnosticPath: d4.diagnosticPath, verdict: PARENT_PASS });
    parentCommitPaths(fx.root, parentWrittenLineage(fx.root, "9d".repeat(16), f4).commitPaths, "register lineage of round 4");
    const afterCode = lapsedAt(head());
    assert.equal(afterCode.status, "clear", JSON.stringify(afterCode));
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("K-30 a package under the feature id binding an approved Spec in its earlier dated folder admits the first course round, with the course flags and without", () => {
  const featureId = "held-feature", prefix = `specs/${featureId}`, specPath = "specs/2026-01-01-held-feature/spec.md", manifestPath = `${prefix}/lifecycle.json`, unitPath = `${prefix}/design/critic-review-unit.json`;
  const root = mkdtempSync(join(tmpdir(), "cdp-k30-"));
  try {
    git(root, ["init", "-q", "-b", "main"]);
    mkdirSync(join(root, ".claude"), { recursive: true }); mkdirSync(join(root, "governance", "guidelines"), { recursive: true }); mkdirSync(join(root, "governance", "policies"), { recursive: true });
    writeFileSync(join(root, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\ngovernance:\n  guidelines_path: governance/guidelines\n  policies_path: governance/policies\n");
    writeFileSync(join(root, "governance", "guidelines", "review.md"), "Review changed code.\n");
    writeFileSync(join(root, "governance", "policies", "checklist.md"), "- verify\n");
    writeFileSync(join(root, ".gitignore"), "/evidence/\n/scratch/\n");
    commit(root, "base");
    mkdirSync(join(root, "specs/2026-01-01-held-feature"), { recursive: true }); mkdirSync(join(root, prefix, "design"), { recursive: true }); mkdirSync(join(root, prefix, "evidence"), { recursive: true });
    writeFileSync(join(root, specPath), "# Complete behavior\nAC-1: deliver complete behavior\n");
    writeFileSync(join(root, unitPath), JSON.stringify({ schema: "pipeline.critic-review-unit.v1", kind: "feature-section", purpose: "Deliver one complete behavior", specPath, logicalWorkIds: ["scope-one", "scope-two"], criterionIds: ["AC-1"], deliveryBoundary: { mainRef: git(root, ["symbolic-ref", "HEAD"]) }, singletonRationale: null }));
    const topo = [["prd", "prd.md", true, "mutable", "active"], ["acceptance", "acceptance.md", false, "mutable", "active"], ["result", "result.md", false, "mutable", "active"], ["candidate-evidence", "evidence/seed.json", false, "immutable", "retain"]].map(([klass, rel, authority, mutability, retention]) => {
      const path = `${prefix}/${rel}`; writeFileSync(join(root, path), `${klass}\n`);
      return { class: klass, path, sha256: sha256(readFileSync(join(root, path))), authority, mutability, retention };
    });
    const manifest = { schema: "pipeline.feature-package.v1", feature: { id: featureId, rigor: 2 }, state: "approved", candidate: null, supersedes: null, artifacts: [
      { class: "spec", path: specPath, sha256: sha256(readFileSync(join(root, specPath))), authority: true, mutability: "mutable", retention: "active" },
      { class: "design", path: unitPath, sha256: sha256(readFileSync(join(root, unitPath))), authority: false, mutability: "immutable", retention: "retain" }, ...topo] };
    writeFileSync(join(root, manifestPath), JSON.stringify(manifest));
    const genesis = commit(root, "declare feature review unit");
    mkdirSync(join(root, "src"), { recursive: true }); writeFileSync(join(root, "src/behavior.mjs"), "export const behavior = 1;\n");
    const c1 = commit(root, "integrate feature behavior");
    const logPath = `${prefix}/evidence/targeted-r1.log`, diagnosticPath = `${prefix}/evidence/diagnostic-r1.json`, capturedPath = `evidence/${featureId}-targeted-r1.log`;
    const produced = produceCriticDiagnostic({ root, candidate: c1, specPath, guardrailPaths: PARENT_GUARDRAILS, command: [process.execPath, "-e", "process.exit(0)"], logPath: capturedPath });
    writeFileSync(join(root, logPath), readFileSync(join(root, capturedPath))); produced.targeted.log.path = logPath;
    writeFileSync(join(root, diagnosticPath), JSON.stringify(produced));
    for (const path of [logPath, diagnosticPath]) manifest.artifacts.push({ class: "candidate-evidence", path, sha256: sha256(readFileSync(join(root, path))), authority: false, mutability: "immutable", retention: "retain" });
    writeFileSync(join(root, manifestPath), JSON.stringify(manifest));
    const registration = parentCommitPaths(root, [manifestPath, logPath, diagnosticPath], "register the r1 diagnostic");
    const base = { root, base: genesis, candidate: c1, specPath, guardrailPaths: [], evidencePaths: [diagnosticPath], priorCriticEvidencePath: null };
    const withContext = preflightCriticDispatch({ ...base, courseContext: { featureId, registrationCommit: registration, acceptedReference: null, criterionLocator: null, deltaRequestPath: null } });
    assert.equal(withContext.status, "packet-ready", JSON.stringify(withContext).slice(0, 600));
    assert.equal(withContext.coordinatorOnly.courseAdmission.featureId, featureId);
    assert.equal(withContext.coordinatorOnly.courseAdmission.round, 1);
    // The CLI form: the course context names the package found at the candidate, not the dated folder.
    const parsed = parseCriticDispatchPreflightArgs(["--root", root, "--base", genesis, "--candidate", c1, "--spec", specPath, "--evidence", diagnosticPath, "--registration-commit", registration]);
    assert.equal(parsed.courseContext.featureId, featureId);
    const viaCli = preflightCriticDispatch(parsed);
    assert.equal(viaCli.status, "packet-ready", JSON.stringify(viaCli).slice(0, 600));
    assert.equal(viaCli.coordinatorOnly.courseAdmission.featureId, featureId);
    // Without --registration-commit: the preflight derives it for the package found at the candidate.
    const derived = parseCriticDispatchPreflightArgs(["--root", root, "--base", genesis, "--candidate", c1, "--spec", specPath, "--evidence", diagnosticPath]);
    assert.equal(derived.courseContext?.featureId, featureId, JSON.stringify(derived.courseContext));
    assert.equal(derived.courseContext.registrationCommit, registration);
    // The next steps of the route: admit, finalize (the finalizer writes the lineage) and the lineage registration.
    const finalized = parentRound(root, { featureId, specPath, taskId: "k30-task-1", packetId: "7a".repeat(16), base: genesis, candidate: c1, registrationCommit: registration, deltaRequestPath: null, diagnosticPath, verdict: PARENT_PASS });
    const written = parentWrittenLineage(root, "7a".repeat(16), finalized);
    parentCommitPaths(root, written.commitPaths, "register lineage of round 1");
    const course = parentAdmissionLib.resolveRetainedCriticCourseRecords({ repoRoot: root, featureId, candidateCommit: git(root, ["rev-parse", "HEAD"]) });
    assert.equal(course.history.length, 1);
    assert.equal(course.history[0].verdict.status, "no-findings");
    assert.equal(course.history[0].courseBinding?.originalFeatureId, featureId);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("CCA-PARENT a push review of a feature with course history names the last registered round and a repair that is followed to an admitted dispatch", () => {
  const fx = parentLineageFixture();
  try {
    const base = { root: fx.root, base: fx.genesis, candidate: fx.c4, specPath: fx.specPath, guardrailPaths: [], evidencePaths: [fx.evidence4], priorCriticEvidencePath: null, correctionInputBindings: parentBindings(fx.root, fx.genesis, fx.c4) };
    const refused = preflightCriticDispatch(base);
    assert.equal(refused.status, "refused", JSON.stringify(refused));
    assert.equal(refused.code, "CCA-PARENT");
    assert.deepEqual(refused.detail, { lastRegisteredRound: 2, lastRegisteredCandidate: fx.c2, expectedBase: fx.c2, givenBase: fx.genesis });
    assert.notEqual(refused.repair.route, "none", JSON.stringify(refused.repair));
    const steps = refused.repair.steps;
    assert.ok(steps.every((step) => step.command.includes("${PIPELINE_PLUGIN_ROOT}/scripts/")), JSON.stringify(steps));
    assert.match(steps[0].command, /session-critic-finalizer\.mjs inspect-course-takeover --root <root> --request scratch\/takeover-inspect\.json/u);
    assert.match(steps[1].command, /session-critic-finalizer\.mjs supersede-course-takeover/u);
    assert.match(steps[2].command, /register-feature-package\.mjs --root <root> --add-delta-request <input\.json>/u);
    assert.match(steps[3].command, new RegExp(`critic-dispatch-preflight\\.mjs --root <root> --base ${fx.c2} --candidate ${fx.c4} --spec ${fx.specPath}`, "u"));
    assert.match(steps[3].command, /--delta-request <delta request path printed by step 3>/u);
    // Follow it: step 1 inspect, step 2 supersede (retires only the unregistered round 3), step 3 delta request, step 4 preflight.
    mkdirSync(join(fx.root, "scratch"), { recursive: true });
    writeFileSync(join(fx.root, "scratch/takeover-inspect.json"), JSON.stringify({ schema: "pipeline.session-critic-course-takeover-inspect-request.v1", featureId: fx.featureId }));
    const inspected = parentFinalizerCli(["inspect-course-takeover", "--root", fx.root, "--request", "scratch/takeover-inspect.json"]);
    assert.equal(inspected.exitCode, 0, JSON.stringify(inspected));
    assert.equal(inspected.output.refusalCode, null, JSON.stringify(inspected.output));
    writeFileSync(join(fx.root, "scratch/takeover-supersede.json"), JSON.stringify({ schema: "pipeline.session-critic-course-takeover-supersede-request.v1", featureId: fx.featureId, digestSha256: inspected.output.digestSha256, reason: "retire the unregistered round 3" }));
    const superseded = parentFinalizerCli(["supersede-course-takeover", "--root", fx.root, "--request", "scratch/takeover-supersede.json"]);
    assert.equal(superseded.exitCode, 0, JSON.stringify(superseded));
    const delta = parentDeltaRequest(fx.root, ["fix-three-and-four"]);
    assert.equal(delta.added.preflight.baseCommit, fx.c2);
    const argv = steps[3].command.replace(/^node \S+ /u, "").replace("<root>", fx.root).replace("<delta request path printed by step 3>", delta.added.deltaRequestPath)
      .replace("<evidence>", fx.evidence4).replace("<registration commit of step 3>", delta.registration).replace("<bindings file>", parentBindings(fx.root, fx.c2, fx.c4)).split(" ");
    const parsed = parseCriticDispatchPreflightArgs(argv);
    const admitted = preflightCriticDispatch(parsed);
    assert.equal(admitted.status, "packet-ready", JSON.stringify(admitted));
    assert.equal(admitted.base.commit, fx.c2);
    assert.equal(admitted.coordinatorOnly.courseAdmission.round, 3);
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});
test("D204 an effective FULL round judges the correction-input bindings over the course genesis range; an ordinary delta still judges them over the correction range", () => {
  const fx = parentLineageFixture({ afterRound: 2 });
  try {
    const c3 = fx.correct("fix3");
    const d3 = parentRegisterDiagnostic(fx.root, fx.featureId, c3, "r3");
    const fallback = parentDeltaRequest(fx.root, ["fix-three"], { impactAmbiguous: true }); // AC-108 (PO decision 2026-11-17): only impactAmbiguous requests the full round
    const request = (delta, bindingsBase) => ({ root: fx.root, base: fx.c2, candidate: c3, specPath: fx.specPath, guardrailPaths: [], evidencePaths: [d3.diagnosticPath], priorCriticEvidencePath: null,
      courseContext: { featureId: fx.featureId, registrationCommit: delta.registration, acceptedReference: null, criterionLocator: null, deltaRequestPath: delta.added.deltaRequestPath },
      correctionInputBindings: parentBindings(fx.root, bindingsBase, c3) });
    // The consumer's trap: the bindings over the correction range were accepted and the Critic then reviewed the genesis range.
    const stale = cdpRefusal(() => preflightCriticDispatch(request(fallback, fx.c2)), "CDP-CORRECTION-INPUT-STALE");
    assert.ok(stale.message.includes(fx.genesis) && /effective FULL round/u.test(stale.message), stale.message);
    const admitted = preflightCriticDispatch(request(fallback, fx.genesis));
    assert.equal(admitted.status, "packet-ready", JSON.stringify(admitted));
    assert.equal(admitted.base.commit, fx.genesis, "the effective full round reviews from the course genesis base");
    assert.equal(admitted.coordinatorOnly.courseAdmission.fallbackFull, true);
    const derived = deriveCriticCorrectionInputBindings({ repoRoot: fx.root, base: fx.genesis, head: c3, projectStateOptional: true });
    assert.equal(admitted.correctionInputBindings.digestSha256, derived.digestSha256, "the echoed bindings are the genesis-range ones");
    // Control: an ordinary delta (no ambiguity) keeps the correction-range rule.
    const ordinary = parentDeltaRequest(fx.root, ["fix-three-ordinary"]);
    const ordinaryStale = cdpRefusal(() => preflightCriticDispatch(request(ordinary, fx.genesis)), "CDP-CORRECTION-INPUT-STALE");
    assert.ok(!/effective FULL round/u.test(ordinaryStale.message), ordinaryStale.message);
    const ordinaryAdmitted = preflightCriticDispatch(request(ordinary, fx.c2));
    assert.equal(ordinaryAdmitted.status, "packet-ready", JSON.stringify(ordinaryAdmitted));
    assert.equal(ordinaryAdmitted.base.commit, fx.c2);
    assert.equal(Object.hasOwn(ordinaryAdmitted.coordinatorOnly.courseAdmission, "fallbackFull"), false);
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});
test("CCA-PARENT push-init names the base the preflight accepts for a feature with registered course history, and says the Verify evidence is of mode critic", () => {
  const fx = parentLineageFixture();
  try {
    const bases = parentAdmissionLib.deriveRegisteredCourseBases({ repoRoot: fx.root, candidateCommit: fx.head });
    assert.deepEqual(bases, [{ featureId: fx.featureId, lastRegisteredRound: 2, lastRegisteredCandidate: fx.c2 }]);
    const remedy = parentPushPrepare.criticBoundVerifyRemedy(fx.root, fx.head);
    assert.ok(remedy.includes(`--base ${fx.c2}`), remedy);
    assert.ok(remedy.includes(fx.featureId), remedy);
    assert.match(remedy, /Verify evidence must be of mode critic/u);
    assert.match(remedy, /verify-evidence-producer\.mjs/u);
    const plain = fixture();
    try { assert.match(parentPushPrepare.criticBoundVerifyRemedy(plain.root, plain.candidate), /<merge base of HEAD with the publication target>/u); } finally { rmSync(plain.root, { recursive: true, force: true }); }
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});
// C71-P (W-T10, AC-264): one refusal names every argument fault of the call and carries the usage line of the form that was called.
test("C71-P: CDP-ARGUMENT names every argument fault at once with the usage line; CDP-INPUT names the exact-range --base with the missing --root and --candidate", () => {
  let argumentError = null;
  try { parseCriticDispatchPreflightArgs(["--bogus", "x", "--task-id", "A", "--task-id", "B", "--successor-of", "bad id", "--base"]); } catch (error) { argumentError = error; }
  assert.equal(argumentError?.code, "CDP-ARGUMENT");
  for (const text of ["Unknown argument: --bogus", "Duplicate --task-id.", "--successor-of takes the feature id of the discarded predecessor.", "--base requires a value."]) assert.ok(argumentError.message.includes(text), `${text} in ${argumentError.message}`);
  assert.match(argumentError.details.usage, /^critic-dispatch-preflight\.mjs --root <dir> --spec <path> --base <ref> --candidate <full-oid>/u);
  assert.equal(argumentError.details.usage.includes("--sweep-evidence"), false, "only the usage line of the called form");
  let sweepError = null;
  try { parseCriticDispatchPreflightArgs(["--sweep-evidence", "T-1", "--bogus", "x"]); } catch (error) { sweepError = error; }
  assert.equal(sweepError.details.usage, "critic-dispatch-preflight.mjs --root <dir> --sweep-evidence <task-id>");
  assert.equal(JSON.parse(criticDispatchPreflightRefusalLine(sweepError, { sweep: true })).usage, sweepError.details.usage, "the sweep refusal line carries the usage line too");
  assert.throws(() => preflightCriticDispatch({ specPath: "specs/spec.md", guardrailPaths: [], evidencePaths: [] }), (error) => error.code === "CDP-INPUT"
    && error.message === "--root, --candidate and --base are required" && error.details.missingFlags.join() === "--root,--candidate,--base" && /^critic-dispatch-preflight\.mjs --root <dir> --spec <path> --base <ref>/u.test(error.details.usage));
  assert.throws(() => preflightCriticDispatch({ root: "/", candidate: "HEAD", specPath: "specs/spec.md", guardrailPaths: [], evidencePaths: [] }), (error) => error.code === "CDP-INPUT" && error.message === "base is required for an exact-range review." && typeof error.details.usage === "string");
});
test("CDP-INPUT names the missing flag; CDP-EVIDENCE-SCHEMA names the admitted schemas; CDP-EVIDENCE-MODE says a Verify evidence of mode critic is required and how to produce it", () => {
  assert.throws(() => preflightCriticDispatch({ candidate: "HEAD", base: "HEAD", specPath: "specs/spec.md", guardrailPaths: [], evidencePaths: [] }), (error) => error.code === "CDP-INPUT" && error.message === "--root is required" && error.details.reason === "--root is required");
  assert.throws(() => preflightCriticDispatch({ root: "/", base: "HEAD", specPath: "specs/spec.md", guardrailPaths: [], evidencePaths: [] }), (error) => error.code === "CDP-INPUT" && error.message === "--candidate is required");
  const fx = fixture();
  try {
    writeFileSync(join(fx.root, "evidence/security.json"), JSON.stringify({ schema: "pipeline.security-evidence.v0", candidate: { commit: fx.candidate, tree: fx.tree } }));
    assert.throws(() => preflightCriticDispatch(input(fx, { evidencePaths: ["evidence/security.json"] })), (error) => error.code === "CDP-EVIDENCE-SCHEMA"
      && /security evidence is not admitted/u.test(error.details.reason) && error.details.reason.includes("pipeline.verify-evidence.v0") && error.details.reason.includes("pipeline.critic-diagnostic-evidence.v1"));
    const failed = verifyValue(fx.candidate, fx.tree); failed.selection = { ...failed.selection, selectionSha256: "f".repeat(64) };
    writeFileSync(join(fx.root, "evidence/verify.json"), JSON.stringify(failed));
    assert.throws(() => preflightCriticDispatch(input(fx)), (error) => error.code === "CDP-EVIDENCE-MODE"
      && /Verify evidence of mode critic is required/u.test(error.details.reason) && /verify-evidence-producer\.mjs --root <root> --mode critic/u.test(error.details.reason));
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});
test("session-critic-finalizer inspect-course-takeover --help prints the --request file shape with keys and one example", () => {
  for (const verb of ["inspect-course-takeover", "supersede-course-takeover"]) {
    const result = spawnSync(process.execPath, [fileURLToPath(new URL("./session-critic-finalizer.mjs", import.meta.url)), verb, "--help"], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /--request/u);
    assert.match(result.stdout, verb === "inspect-course-takeover" ? /keys: schema, featureId\b/u : /keys: schema, featureId, digestSha256, reason/u);
    assert.match(result.stdout, /example: \{"schema":"pipeline\.session-critic-course-takeover-(inspect|supersede)-request\.v1","featureId":"<feature>"/u);
  }
});

// N25 / D208: the guard-push architecture currency check, asked before a Critic packet is prepared.
test("N25 a stale architecture map is refused CDP-ARCHITECTURE-MAP-STALE naming contract, concept map and the sanctioned step; a map commit then admits packet-ready; no relief for a comment-only change", () => {
  const fx = fixture();
  try {
    mkdirSync(join(fx.root, "src"), { recursive: true });
    mkdirSync(join(fx.root, "architecture", "map"), { recursive: true });
    writeFileSync(join(fx.root, "src", "contract.mjs"), "export const value = 1;\n");
    writeFileSync(join(fx.root, "architecture", "map", "index.md"), "# Map\n");
    writeFileSync(join(fx.root, "architecture", "map", "core.md"), "---\nid: core\npublicContracts:\n  - src/contract.mjs\n---\n# Core\n");
    // Targeted commits: `commit()` stages everything, which would pull the untracked evidence files into the range.
    const commitMap = (message) => { git(fx.root, ["add", "--", "src", "architecture"]); git(fx.root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", message]); return git(fx.root, ["rev-parse", "HEAD"]); };
    commitMap("adopt map");
    writeFileSync(join(fx.root, "src", "contract.mjs"), "// comment only\nexport const value = 1;\n");
    const stale = commitMap("comment-only contract change");
    const refusal = cdpRefusal(() => preflightCriticDispatch(input(fx, { candidate: stale })), "CDP-ARCHITECTURE-MAP-STALE");
    assert.ok(refusal.details.reason.includes("src/contract.mjs") && refusal.details.reason.includes("architecture/map/core.md"), refusal.details.reason);
    assert.deepEqual(refusal.details.staleContracts.map(({ contract, target }) => ({ contract, target })), [{ contract: "src/contract.mjs", target: "architecture/map/core.md" }]);
    assert.match(refusal.details.repair, /update the concept map in architecture\/map\/core\.md/u);
    assert.match(refusal.details.repair, /rebuild the candidate before Critic\/Verify/u);
    writeFileSync(join(fx.root, "architecture", "map", "core.md"), "---\nid: core\npublicContracts:\n  - src/contract.mjs\n---\n# Core, covers the change\n");
    const current = commitMap("refresh map");
    writeFileSync(join(fx.root, "evidence", "verify.json"), `${JSON.stringify(verifyValue(current, git(fx.root, ["rev-parse", `${current}^{tree}`])))}\n`);
    const admitted = preflightCriticDispatch(input(fx, { candidate: current }));
    assert.equal(admitted.status, "packet-ready", JSON.stringify(admitted));
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

// C29 A2 (test round 28d): every refusal of the Critic preparation revealed only the next prerequisite. The empty-evidence refusal keeps
// its code and stage and lists the later prerequisites in their fixed order: a stale map first (a map commit voids evidence already
// produced for the candidate), then the evidence, then the feature-package steps this preflight cannot observe yet, labelled unchecked.
test("A2 the empty-evidence refusal lists a stale map first and the feature-package steps in order; without either its field set is unchanged", () => {
  const fx = fixture();
  try {
    mkdirSync(join(fx.root, "src"), { recursive: true });
    mkdirSync(join(fx.root, "architecture", "map"), { recursive: true });
    mkdirSync(join(fx.root, "specs", "pkg"), { recursive: true });
    writeFileSync(join(fx.root, "src", "contract.mjs"), "export const value = 1;\n");
    writeFileSync(join(fx.root, "architecture", "map", "index.md"), "# Map\n");
    writeFileSync(join(fx.root, "architecture", "map", "core.md"), "---\nid: core\npublicContracts:\n  - src/contract.mjs\n---\n# Core\n");
    const commitPaths = (paths, message) => { git(fx.root, ["add", "--", ...paths]); git(fx.root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", message]); return git(fx.root, ["rev-parse", "HEAD"]); };
    commitPaths(["src", "architecture"], "adopt map");
    writeFileSync(join(fx.root, "src", "contract.mjs"), "export const value = 2;\n");
    const stale = commitPaths(["src"], "contract change without a map update");
    const mapOnly = cdpRefusal(() => preflightCriticDispatch(input(fx, { candidate: stale, evidencePaths: [] })), "CDP-EVIDENCE-REQUIRED");
    assert.deepEqual(mapOnly.details.checks.map(({ order, id, ok, status }) => [order, id, ok, status]),
      [[1, "architecture-map", false, "stale"], [2, "candidate-evidence", false, "missing"]]);
    assert.match(mapOnly.details.checks[0].remedy, /architecture\/map\/core\.md/u);
    assert.match(mapOnly.details.reason, /^Repair the architecture map FIRST .*evidence produced before the map commit is stale/u);
    assert.match(mapOnly.details.reason, /--evidence <file>/u, "the producers are still named");
    writeFileSync(join(fx.root, "architecture", "map", "core.md"), "---\nid: core\npublicContracts:\n  - src/contract.mjs\n---\n# Core, covers value 2\n");
    writeFileSync(join(fx.root, "specs", "pkg", "lifecycle.json"), "{}\n");
    const packaged = commitPaths(["architecture", "specs/pkg"], "refresh map, add a feature package");
    const pkg = cdpRefusal(() => preflightCriticDispatch(input(fx, { candidate: packaged, specPath: "specs/pkg/spec.md", evidencePaths: [] })), "CDP-EVIDENCE-REQUIRED");
    assert.deepEqual(pkg.details.checks.map(({ order, id, ok, status }) => [order, id, ok, status]), [
      [1, "candidate-evidence", false, "missing"], [2, "diagnostic-evidence", null, "unchecked"],
      [3, "diagnostic-registration", null, "unchecked"], [4, "registration-commit", null, "unchecked"], [5, "one-command-route", null, "unchecked"]]);
    assert.match(pkg.details.checks[4].remedy, /prepare-dispatch\.mjs critic .*--label <name> -- <check command>/u, "the one-command route is named");
    assert.match(pkg.details.checks[1].remedy, /specs\/pkg\/evidence\/.*CDI-OUTPUT-EXISTS.*CDI-FULL-VERIFY/u);
    assert.match(pkg.details.checks[2].remedy, /--add-diagnostic-evidence <path> BEFORE committing.*ONE evidence-only commit/u);
    assert.match(pkg.details.checks[3].remedy, /--registration-commit/u);
    assert.doesNotMatch(pkg.details.reason, /^Repair the architecture map FIRST/u, "a current map is not named");
    const plain = cdpRefusal(() => preflightCriticDispatch(input(fx, { candidate: packaged, evidencePaths: [] })), "CDP-EVIDENCE-REQUIRED");
    assert.equal(Object.hasOwn(plain.details, "checks"), false, "a current map and no feature package: the refusal keeps its field set");
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

// N33 D (D212): early detection. The ready result a person or script reads lists the Critic-required records of the reviewed range that no
// Critic evidence covers yet, so the Critic dispatch can include them. Additive and advisory: no refusal, and the library result the
// session finalizer binds by digest is left byte-identical.
const N33B_COMMAND = "node <plugin-root>/scripts/dispatch-record-write.mjs --repo-root <repo-root> --critic-addendum <request.json>";
function n33bRequiredRecord(root, taskId, commitSha) {
  const record = { schema: "pipeline.dispatch-record.v3", taskId, agentType: "default", model: "gpt-5.6-luna", effort: "medium", rulesetSha: "b7797309cf6abe175fd52b0a8749d82b43714ea0", dispatcher: "elephant", outcome: "completed", commits: [commitSha], candidateCommit: commitSha, resultSha256: "a".repeat(64), log: [{ phase: "implement", toolUseCount: 1 }], report: { text: "done", changedFiles: ["specs/spec.md"] }, criticRequired: { schema: "pipeline.critic-required-decision.v1", trigger: { schema: "pipeline.critic-trigger-input.v1", rigorLevel: 2, riskClass: "high", riskFlag: true, diff: { mechanical: false, architecture: false, guardrails: true, security: false } }, appliedRow: "T1" } };
  writeFileSync(join(root, `evidence/dispatch-record-${taskId}.json`), `${JSON.stringify(record)}\n`);
}
// C68 D4 item 4 (F5, AC-142): `prepare-dispatch critic` proposed the task id of a closed predecessor feature, because every terminal authored delivery record of the project was a candidate.
// The candidate task ids are limited to the reviewed range: a record whose candidate commit lies in base..candidate (or is the candidate itself), nothing at or before the base,
// nothing off the candidate's history, nothing unresolvable.
test("C68 F5: the proposed task ids are limited to the reviewed range; a closed predecessor, an unrelated commit and an unresolvable one are never candidates", () => {
  const fx = fixture();
  try {
    writeFileSync(join(fx.root, "specs", "next.md"), "next\n");
    const next = commit(fx.root, "next");
    const side = git(fx.root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit-tree", git(fx.root, ["rev-parse", `${next}^{tree}`]), "-m", "side"]);
    n33bRequiredRecord(fx.root, "F5-EXACT", next);
    n33bRequiredRecord(fx.root, "F5-IN-RANGE", fx.candidate);
    n33bRequiredRecord(fx.root, "F5-PREDECESSOR", fx.base);
    n33bRequiredRecord(fx.root, "F5-UNRELATED", side);
    n33bRequiredRecord(fx.root, "F5-UNRESOLVABLE", "f".repeat(40));
    assert.equal(typeof preflightModule.reviewAdmissionTaskIds, "function", "the resolver is exported for the pin");
    const found = preflightModule.reviewAdmissionTaskIds({ root: fx.root, baseCommit: fx.base, candidateCommit: next, given: "F5-EXACT" });
    assert.deepEqual(found.considered, ["F5-EXACT", "F5-IN-RANGE"]);
    // The same records seen from a review whose base is the in-range commit: that commit is now at the base, so it is a predecessor too.
    const later = preflightModule.reviewAdmissionTaskIds({ root: fx.root, baseCommit: fx.candidate, candidateCommit: next, given: "F5-EXACT" });
    assert.deepEqual(later.considered, ["F5-EXACT"]);
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("N33B the ready result lists the Critic-required records of the reviewed range without covering evidence, with the next command; a record outside the range is not listed; the library result is unchanged", () => {
  const fx = fixture();
  try {
    n33bRequiredRecord(fx.root, "N33B-INSIDE", fx.candidate);
    n33bRequiredRecord(fx.root, "N33B-AT-BASE", fx.base);
    const library = preflightCriticDispatch(input(fx));
    assert.equal(library.status, "packet-ready");
    assert.equal(Object.hasOwn(library, "criticCoverageAdvisory"), false, "the library result is digest-bound by the session finalizer and must not vary with evidence written during a review");
    const ready = preflightModule.preflightCriticDispatchWithCoverage(input(fx));
    assert.equal(ready.status, "packet-ready", "early detection must never refuse");
    const advisory = ready.criticCoverageAdvisory;
    assert.equal(advisory.schema, "pipeline.critic-coverage-advisory.v1");
    assert.equal(advisory.code, "CRITIC-COVERAGE-PENDING");
    assert.deepEqual(advisory.records.map((entry) => entry.taskId), ["N33B-INSIDE"]);
    assert.equal(advisory.records[0].recordPath, "evidence/dispatch-record-N33B-INSIDE.json");
    assert.equal(advisory.records[0].candidateCommit, fx.candidate);
    assert.equal(advisory.command, N33B_COMMAND);
    assert.ok(advisory.line.includes("N33B-INSIDE") && advisory.line.includes(N33B_COMMAND) && !advisory.line.includes("N33B-AT-BASE"), advisory.line);
    const { criticCoverageAdvisory: _advisory, ...rest } = ready;
    assert.deepEqual(rest, library, "the advisory is the only difference from the library result");
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("N33B with no uncovered Critic-required record in the range the ready result is silent and identical to the library result", () => {
  const fx = fixture();
  try {
    const none = preflightModule.preflightCriticDispatchWithCoverage(input(fx));
    assert.equal(Object.hasOwn(none, "criticCoverageAdvisory"), false);
    assert.deepEqual(none, preflightCriticDispatch(input(fx)));
    n33bRequiredRecord(fx.root, "N33B-AT-BASE", fx.base);
    assert.equal(Object.hasOwn(preflightModule.preflightCriticDispatchWithCoverage(input(fx)), "criticCoverageAdvisory"), false, "a record at the review base lies outside (base, candidate]");
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("N33B the command line prints the advisory in the ready result and still exits 0", () => {
  const fx = fixture();
  try {
    n33bRequiredRecord(fx.root, "N33B-INSIDE", fx.candidate);
    const run = spawnSync(process.execPath, [fileURLToPath(new URL("./critic-dispatch-preflight.mjs", import.meta.url)), "--root", fx.root, "--base", fx.base, "--candidate", fx.candidate,
      "--spec", "specs/spec.md", "--evidence", "evidence/verify.json", "--prior-critic", "evidence/prior-critic.json"], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    const printed = JSON.parse(run.stdout);
    assert.equal(printed.status, "packet-ready");
    assert.deepEqual(printed.criticCoverageAdvisory.records.map((entry) => entry.taskId), ["N33B-INSIDE"]);
    assert.equal(printed.criticCoverageAdvisory.command, N33B_COMMAND);
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

// D216 option A / D219: the read-only preflight reaches the review admission through the write-free read module only, so the
// gate-strength lane's "provably read-only" claim (GST33) stays true without a third accepted exception.
test("D216A the preflight imports the review admission from the read-only module, never from check-critic-skip-coverage, and its plugin-local import closure names no write API", () => {
  const scriptSource = readFileSync(fileURLToPath(new URL("./critic-dispatch-preflight.mjs", import.meta.url)), "utf8");
  const importLine = /^import\s*\{[^}]*\bevaluateReviewAdmission\b[^}]*\}\s*from\s*"([^"]+)";/mu.exec(scriptSource);
  assert.ok(importLine, "the preflight must import evaluateReviewAdmission by name");
  assert.equal(importLine[1], "../lib/review-admission-read.mjs");
  assert.doesNotMatch(scriptSource, /check-critic-skip-coverage/u, "the preflight must not import the write-capable coverage script");
  const pluginRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const writeApis = ["writeFileSync", "appendFileSync", "mkdirSync", "rmSync", "renameSync", "unlinkSync", "openSync", "createWriteStream",
    "cpSync", "copyFileSync", "symlinkSync", "truncateSync", "chmodSync", "utimesSync"];
  const acceptedExceptions = new Set(["lib/critic-course-admission.mjs", "lib/dispatch-budget-launch-observation.mjs"]);
  const seen = new Set();
  const violators = [];
  const walk = (absolute) => {
    if (seen.has(absolute)) return;
    seen.add(absolute);
    const source = readFileSync(absolute, "utf8");
    const named = writeApis.filter((api) => new RegExp(`\\b${api}\\b`, "u").test(source));
    if (named.length > 0) violators.push(`${path.relative(pluginRoot, absolute)} [${named.join(",")}]`);
    const code = source.split("\n").filter((line) => !/^\s*(?:\/\/|\/\*|\*)/u.test(line)).join("\n");
    for (const re of [/\bfrom\s+["'](\.\.?\/[^"']+)["']/gu, /\bimport\(\s*["'](\.\.?\/[^"']+)["']\s*\)/gu]) {
      for (const match of code.matchAll(re)) {
        const next = path.resolve(path.dirname(absolute), match[1]);
        const rel = path.relative(pluginRoot, next).replaceAll("\\", "/");
        if (rel === "" || rel.startsWith("..") || acceptedExceptions.has(rel)) continue;
        walk(next);
      }
    }
  };
  walk(fileURLToPath(new URL("./critic-dispatch-preflight.mjs", import.meta.url)));
  assert.deepEqual(violators, [], `the preflight closure reaches write-capable modules: ${violators.slice(0, 5).join("; ")}`);
});

// D216A drift pins: the read halves carry read-only COPIES of code from modules outside the slice's write scope. Each case compares the
// source of the copy with the source of the original (comments and blank lines ignored, documented renames undone) and the behavior of
// both on one fixed input, so a later edit of the original fails here until the copy follows (or becomes an import).
const d216aPluginDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const d216aStripped = (text) => text.replace(/\/\*[\s\S]*?\*\//gu, "").split("\n").filter((line) => line.trim() !== "" && !/^\s*\/\//u.test(line)).join("\n");
function d216aBlock(file, name) {
  const lines = readFileSync(path.join(d216aPluginDir, file), "utf8").split("\n");
  const declaration = /^(?:export\s+)?(?:async\s+)?(?:function\*?\s+|const\s+|let\s+|class\s+)(\w+)/u;
  const start = lines.findIndex((line) => declaration.exec(line)?.[1] === name);
  assert.ok(start >= 0, `${file}: ${name} not found`);
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) if (declaration.test(lines[index]) || /^(?:export\s*\{|import\s)/u.test(lines[index])) { end = index; break; }
  return d216aStripped(lines.slice(start, end).join("\n")).replace(/^export\s+/u, "").trimEnd();
}
function d216aCompare(copyFile, originalFile, names, renames = []) {
  for (const [copyName, originalName] of names) {
    let copy = d216aBlock(copyFile, copyName);
    for (const [from, to] of renames) copy = copy.split(from).join(to);
    assert.equal(copy, d216aBlock(originalFile, originalName), `${copyFile} ${copyName} drifted from ${originalFile} ${originalName}`);
  }
}
const d216aOutcome = (run) => { try { return { value: run() }; } catch (error) { return { threw: true, code: error?.code ?? null, name: error?.name ?? null }; } };

test("D216A drift pin: the machine-plane readers copied into po-human-approval-read equal lib/machine-plane.mjs, in source and on one input", async () => {
  d216aCompare("lib/po-human-approval-read.mjs", "lib/machine-plane.mjs", ["MACHINE_PLANE_SCHEMA", "MACHINE_PLANE_KEYS", "PUSH_APPROVAL_DEFAULTS", "machinePlaneFilePath", "object", "keySetIssue",
    "validPoKeyDirectory", "validPushApprovalDefault", "validLanguage", "nullOrPlainObject", "validUpdatedAt", "validateMachinePlane", "readMachinePlane", "resolveLocalOperatorKeyAnchor"].map((name) => [name, name]));
  const copy = await import("../lib/po-human-approval-read.mjs");
  const original = await import("../lib/machine-plane.mjs");
  const dependencies = { homedirFn: () => path.join(tmpdir(), "no-such-home-d216a") };
  assert.deepEqual(d216aOutcome(() => copy.readMachinePlane(dependencies)), d216aOutcome(() => original.readMachinePlane(dependencies)));
});

test("D216A drift pin: validateDiagnosticBundleShape copied into critic-packet-preflight-read equals lib/critic-diagnostic-packet.mjs", async () => {
  d216aCompare("lib/critic-packet-preflight-read.mjs", "lib/critic-diagnostic-packet.mjs", [["diagnosticExact", "exact"], ["DIAGNOSTIC_PREFIX", "PREFIX"], ["validateDiagnosticBundleShape", "validateDiagnosticBundleShape"]],
    [["diagnosticExact", "exact"], ["DIAGNOSTIC_PREFIX", "PREFIX"]]);
  const copy = await import("../lib/critic-packet-preflight-read.mjs");
  const original = await import("../lib/critic-diagnostic-packet.mjs");
  assert.deepEqual(d216aOutcome(() => copy.validateDiagnosticBundleShape({})), d216aOutcome(() => original.validateDiagnosticBundleShape({})));
});

test("D216A drift pin: the coverage advisory readers copied into review-admission-read equal scripts/dispatch-record-write.mjs", async () => {
  d216aCompare("lib/review-admission-read.mjs", "scripts/dispatch-record-write.mjs", ["CRITIC_COVERAGE_ADVISORY_SCHEMA", "CRITIC_ADDENDUM_COMMAND", "COVERAGE_LISTING_CAP", "reachableCommits",
    "listUncoveredCriticRecords", "criticCoverageAdvisory"].map((name) => [name, name]), [["advisoryFail", "fail"]]);
  // Candidate 33 (L3-pub group 1): physicalRoot moved byte-identically from the script into lib/dispatch-record-write-core.mjs; the pin reads it there (same text, new place).
  d216aCompare("lib/review-admission-read.mjs", "lib/dispatch-record-write-core.mjs", [["physicalRoot", "physicalRoot"]], [["advisoryFail", "fail"]]);
  const copy = await import("../lib/review-admission-read.mjs");
  const original = await import("./dispatch-record-write.mjs");
  const records = [{ recordPath: "evidence/dispatch-record-X.json", appliedRow: "T1", candidateCommit: "a".repeat(40) }];
  for (const input of [{ unavailable: "gone" }, { records, totalCount: 3 }, {}]) assert.deepEqual(copy.criticCoverageAdvisory(input), original.criticCoverageAdvisory(input));
});

test("D216A drift pin: agyHostGitEnvironment copied into review-admission-read equals lib/agy-host-commit-admission.mjs", async () => {
  d216aCompare("lib/review-admission-read.mjs", "lib/agy-host-commit-admission.mjs", [["agyHostGitEnvironment", "agyHostGitEnvironment"]]);
  const copy = await import("../lib/review-admission-read.mjs");
  const original = await import("../lib/agy-host-commit-admission.mjs");
  assert.deepEqual(d216aOutcome(() => copy.agyHostGitEnvironment()), d216aOutcome(() => original.agyHostGitEnvironment()));
});

test("D216A drift pin: the device-rebind, private-boundary and canonical-JSON readers copied into po-gate-authority-read equal their originals", async () => {
  d216aCompare("lib/po-gate-authority-read.mjs", "lib/plan-approval-device-rebind.mjs", ["PLAN_APPROVAL_DEVICE_REBIND_SCHEMA", "DEVICE_LOCAL_AUTHORITY_FIELDS", "RECEIPT_DIRECTORY",
    "isObject", "sameKeys", "deviceValues", "validDeviceValues", "differsOnlyInDeviceFields", "withOriginDeviceValues", "planApprovalDeviceRebindPath", "readPlanApprovalDeviceRebind"].map((name) => [name, name]),
    [["DEVICE_REBIND_SHA256", "SHA256"], ["DEVICE_REBIND_RECEIPT_KEYS", "RECEIPT_KEYS"]]);
  d216aCompare("lib/po-gate-authority-read.mjs", "lib/plan-approval-device-rebind.mjs", [["DEVICE_REBIND_SHA256", "SHA256"], ["DEVICE_REBIND_RECEIPT_KEYS", "RECEIPT_KEYS"]],
    [["DEVICE_REBIND_SHA256", "SHA256"], ["DEVICE_REBIND_RECEIPT_KEYS", "RECEIPT_KEYS"]]);
  d216aCompare("lib/po-gate-authority-read.mjs", "lib/private-boundary.mjs", [["PrivateBoundaryError", "PrivateBoundaryError"], ["pbFail", "fail"], ["assertPrivateRegularFile", "assertPrivateRegularFile"],
    ["readPrivateFile", "readPrivateFile"], ["readPrivateJson", "readPrivateJson"]], [["pbFail", "fail"]]);
  d216aCompare("lib/po-gate-authority-read.mjs", "lib/plan-spec-state-v2-schema.mjs", [["planSpecIsPlainObject", "isPlainObject"], ["canonicalJson", "canonicalJson"], ["sha256CanonicalJson", "sha256CanonicalJson"]],
    [["planSpecIsPlainObject", "isPlainObject"]]);
  const copy = await import("../lib/po-gate-authority-read.mjs");
  const rebind = await import("../lib/plan-approval-device-rebind.mjs");
  const boundary = await import("../lib/private-boundary.mjs");
  const spec = await import("../lib/plan-spec-state-v2.mjs");
  const input = { gitCommonDir: path.join(tmpdir(), "no-such-common-dir-d216a"), planApproval: {}, current: {} };
  assert.equal(copy.readPlanApprovalDeviceRebind(input), rebind.readPlanApprovalDeviceRebind(input));
  assert.equal(copy.sha256CanonicalJson({ b: 1, a: [2, "x"] }), spec.sha256CanonicalJson({ b: 1, a: [2, "x"] }));
  const missing = path.join(tmpdir(), "no-such-private-file-d216a.json");
  assert.deepEqual(d216aOutcome(() => copy.readPrivateJson(missing)), d216aOutcome(() => boundary.readPrivateJson(missing)));
});

test("D216A the read half of the residual acceptance carries no pin; the write-capable module still pins on first use through its own wrapper", async () => {
  const readSource = readFileSync(path.join(d216aPluginDir, "lib/critical-action-authorization-read.mjs"), "utf8");
  const oldSource = readFileSync(path.join(d216aPluginDir, "lib/critical-action-authorization.mjs"), "utf8");
  assert.doesNotMatch(readSource, /pinTrustAnchorOnFirstUse/u);
  assert.match(readSource, /if \(typeof pinTrustAnchor === "function"\) pinTrustAnchor\(/u);
  assert.equal((oldSource.match(/pinTrustAnchor: pinTrustAnchorOnFirstUse/gu) ?? []).length, 2, "both entry points of the write-capable module pass its pin");
  const oldModule = await import("../lib/critical-action-authorization.mjs");
  const readModule = await import("../lib/critical-action-authorization-read.mjs");
  for (const name of ["authorizeRecordedResidualAcceptance", "authorizeRecordedResidualAcceptanceByMode"]) {
    assert.notEqual(oldModule[name], readModule[name], `${name}: the old module wraps the read half`);
    assert.deepEqual(oldModule[name]({}), readModule[name]({}), `${name}: same verdict on invalid input`);
  }
});

test("D216A the hardened read of po-gate-authority-read refuses a file that changes during the read and a symlink", async () => {
  const { readPhysicalFile } = await import("../lib/po-gate-authority-read.mjs");
  const root = fs.realpathSync(mkdtempSync(join(tmpdir(), "d216a-swap-")));
  const target = join(root, "a.txt");
  const realRead = fs.readFileSync;
  try {
    writeFileSync(target, "first-bytes");
    assert.equal(readPhysicalFile(root, "a.txt").toString("utf8"), "first-bytes");
    fs.symlinkSync(target, join(root, "b.txt"));
    assert.throws(() => readPhysicalFile(root, "b.txt"), /symlink is not allowed/u);
    fs.readFileSync = function swapped(file, ...rest) {
      const bytes = realRead.call(this, file, ...rest);
      if (file === target) writeFileSync(target, "second-and-longer-bytes");
      return bytes;
    };
    syncBuiltinESMExports();
    assert.throws(() => readPhysicalFile(root, "a.txt"), /file identity changed during read/u);
  } finally {
    fs.readFileSync = realRead;
    syncBuiltinESMExports();
    rmSync(root, { recursive: true, force: true });
  }
});

// G20-69 / G20-71 (candidate 20e, AC-108): the PRINTED packet-ready result carries the complete closed request for `session-critic-finalizer.mjs admit`, so the
// coordinator never reads the finalizer source to learn its keys; for an Opus Critic route it also carries the MP-07 prompt lines. The library result the
// finalizer binds by digest stays byte-identical (a fresh packet id inside it would change that digest on every call).
const G2069_REQUEST_FILE = "scratch/session-critic-finalization-request.json";
const G2069_KEYS = ["schema", "taskId", "projectId", "sessionId", "packetId", "trigger", "route", "review", "verdictPath", "event"];
function g2069Printed(fx, overrides = {}, deps = { env: {} }) {
  return preflightModule.preflightCriticDispatchWithAdmitRequest(input(fx, overrides), deps);
}
test("C72 W2-K2 C55 the packet's ruleset field stays an object id of the repository (the candidate commit); the loaded ruleset id is the briefing's, never a key of the digest-bound result", () => {
  const fx = fixture();
  try {
    const library = preflightCriticDispatch(input(fx));
    assert.equal(library.dispatch.reviewerInput.rulesetSha, fx.candidate, "admit demands an object id of the repository's format (critic-packet-checkout assertOid)");
    assert.equal(Object.hasOwn(library, "rulesetIdentity"), false);
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});
test("G20-69 the printed packet-ready result carries the complete admit request, its command and the next-step text; the library result is unchanged", () => {
  const fx = fixture();
  try {
    mkdirSync(join(fx.root, "project"), { recursive: true });
    writeFileSync(join(fx.root, "project", "pipeline.json"), `${JSON.stringify({ project: "Agent-Pipeline" })}\n`);
    n33bRequiredRecord(fx.root, "G2069-ONE", fx.candidate);
    const covered = preflightModule.preflightCriticDispatchWithCoverage(input(fx));
    assert.equal(Object.hasOwn(covered, "admitRequest"), false, "the coverage entry point stays as it was");
    assert.equal(Object.hasOwn(preflightCriticDispatch(input(fx)), "admitRequest"), false, "the library result is digest-bound by the session finalizer");
    const printed = g2069Printed(fx);
    // C22 (CGF-03, QG-04 restated in place): the printed-only `routeAssurance` joins the admit fields; the other keys are still exactly the coverage result.
    // C28-CRITIC-TOIL (QG-04 restated in place): the printed-only `criticSizing` and `criticReviewPaths` join the admit fields too.
    // CLD17-1 (QG-04 restated in place): `recommendedAgentType` and `agentTypeGuidance` join the printed-only fields too.
    // C102-W1 (QG-04 restated in place): `verifyEvidenceStatus` (and `verifyAdvisory` when diagnostic-only) join the printed-only fields too.
    const { admitRequest, admitCommand, nextStep, criticDispatchPromptLines: _lines, routeAssurance: _assurance, criticSizing: _sizing, criticReviewPaths: _paths, recommendedAgentType: _agentType, agentTypeGuidance: _guidance, verifyEvidenceStatus: _verifyStatus, verifyAdvisory: _verifyAdvisory, ...rest } = printed;
    assert.equal(_verifyStatus, "candidate-verify-present");
    assert.deepEqual(rest, covered, "the admit fields are the only difference");
    assert.deepEqual(Object.keys(admitRequest), G2069_KEYS);
    assert.equal(admitRequest.schema, "pipeline.session-critic-finalization-request.v3", "a review that is no feature package is a generic batch request");
    assert.equal(admitRequest.taskId, "G2069-ONE", "the one dispatch record the review admission matches");
    assert.equal(admitRequest.projectId, "agent-pipeline", "the calibration project, in the form admit accepts (lower case)");
    assert.equal(admitRequest.trigger, "T1");
    assert.match(admitRequest.packetId, /^[a-f0-9]{32}$/u);
    assert.notEqual(g2069Printed(fx).admitRequest.packetId, admitRequest.packetId, "a fresh packet id per call");
    assert.deepEqual(Object.keys(admitRequest.review), ["base", "candidate", "specPath", "guardrailPaths", "evidencePaths", "priorCriticEvidencePath", "genericBatchRef"]);
    const reviewerInput = printed.dispatch.reviewerInput;
    assert.deepEqual({ ...admitRequest.review, genericBatchRef: undefined }, { base: reviewerInput.baseCommit, candidate: reviewerInput.candidateCommit, specPath: reviewerInput.specPath,
      guardrailPaths: reviewerInput.guardrailPaths, evidencePaths: reviewerInput.evidencePaths, priorCriticEvidencePath: "evidence/prior-critic.json", genericBatchRef: undefined });
    assert.deepEqual(readModule.admitRequestPlaceholderPaths(admitRequest).sort(), ["event", "review.genericBatchRef.batchId", "review.genericBatchRef.memberSha256", "review.genericBatchRef.registrationSha256",
      "route.adapter", "route.effortTier", "route.modelTier", "route.provider", "route.routeId", "route.runner", "sessionId", "verdictPath"]);
    assert.deepEqual(admitCommand, ["node", "${PIPELINE_PLUGIN_ROOT}/scripts/session-critic-finalizer.mjs", "admit", "--root", fx.root, "--request", G2069_REQUEST_FILE]);
    for (const needle of ["admitRequest", "admitCommand", G2069_REQUEST_FILE, "verbatim", "register-batch"]) assert.ok(nextStep.includes(needle), `the next-step text names ${needle}: ${nextStep}`);
    assert.equal(Object.hasOwn(printed, "taskIdResolution"), false);
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("G20-69 --task-id is taken as given; zero or several matching admission targets name --task-id and the candidate ids instead of leaving it to admit", () => {
  const fx = fixture();
  try {
    const none = g2069Printed(fx);
    assert.equal(none.status, "packet-ready", "never refuses");
    assert.equal(none.taskIdResolution.status, "unresolved");
    assert.deepEqual(none.taskIdResolution.candidateTaskIds, []);
    assert.match(none.taskIdResolution.reason, /--task-id/u);
    assert.ok(readModule.admitRequestPlaceholderPaths(none.admitRequest).includes("taskId"), "an unresolved task id stays an explicit placeholder");
    assert.match(none.nextStep, /--task-id/u);
    n33bRequiredRecord(fx.root, "G2069-A", fx.candidate);
    n33bRequiredRecord(fx.root, "G2069-B", fx.candidate);
    const several = g2069Printed(fx);
    assert.equal(several.taskIdResolution.status, "unresolved");
    assert.deepEqual(several.taskIdResolution.candidateTaskIds, ["G2069-A", "G2069-B"]);
    assert.match(several.taskIdResolution.reason, /--task-id/u);
    assert.ok(several.nextStep.includes("--task-id") && several.nextStep.includes("G2069-A") && several.nextStep.includes("G2069-B"), several.nextStep);
    const given = g2069Printed(fx, { taskId: "G2069-B" });
    assert.equal(given.admitRequest.taskId, "G2069-B", "a given --task-id was admission-checked and is used as given");
    assert.equal(given.reviewAdmission.taskId, "G2069-B");
    assert.equal(Object.hasOwn(given, "taskIdResolution"), false);
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("R9: a local-only calibration beside a real remote is named before the Critic round, nothing else is", () => {
  const fx = fixture();
  try {
    const calibration = join(fx.root, fs.existsSync(join(fx.root, "project", "pipeline.json")) ? "project" : ".claude", "pipeline.json");
    const original = fs.existsSync(calibration) ? JSON.parse(readFileSync(calibration, "utf8")) : {};
    mkdirSync(path.dirname(calibration), { recursive: true });
    const declare = (mode) => writeFileSync(calibration, JSON.stringify({ ...original, repositoryMode: mode }));
    declare("local-only");
    assert.doesNotMatch(g2069Printed(fx).nextStep, /repository-mode-promote/u, "local-only without a remote is true");
    childProcess.execFileSync("git", ["-C", fx.root, "remote", "add", "publish", "https://example.invalid/x.git"]);
    const named = g2069Printed(fx).nextStep;
    assert.match(named, /local-only, but it has a remote \(publish\)/u);
    assert.match(named, /BEFORE this Critic round/u);
    declare("remote-tracked");
    assert.doesNotMatch(g2069Printed(fx).nextStep, /repository-mode-promote/u);
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

// PO tile 2026-11-10: the prose "Repository root" line contradicted the paths-only envelope and is gone; prepare-dispatch.mjs critic writes the
// envelope with absolute paths instead, and the preflight's nextStep sends an Antigravity session there.
test("AGY report: an Antigravity session is sent to the absolute-path envelope, no prose root line is printed for any runner", () => {
  const fx = fixture();
  try {
    const printed = g2069Printed(fx, {}, { env: { ANTIGRAVITY_AGENT: "antigravity" } });
    assert.equal(Object.hasOwn(printed, "criticRunnerPromptLines"), false);
    assert.match(printed.nextStep, /prepare-dispatch\.mjs critic: on Antigravity it writes the template's paths-only envelope with absolute paths/u);
    for (const env of [{ CLAUDE_CODE_SESSION_ID: "s" }, { CODEX_SESSION_ID: "s" }, {}]) {
      const other = g2069Printed(fx, {}, { env });
      assert.equal(Object.hasOwn(other, "criticRunnerPromptLines"), false, JSON.stringify(env));
      assert.doesNotMatch(other.nextStep, /paths-only envelope/u, JSON.stringify(env));
    }
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

// Antigravity greenfield 2026-11-10 (transcript steps 502/503 and 892/893): an Antigravity session got the Claude Opus MP-07 lines although
// its own Critic route is not Opus, pasted them as nextStep says, and the Antigravity guard refused the dispatch under its Contamination
// Rule, because the rationale line said "security review". Every generated prompt line must pass that same rule (imported from the guard,
// not copied), and an Antigravity session gets the Opus lines only when its own route cell is Opus.
test("AGY report: an Antigravity session gets no Claude Opus lines, and every generated Critic prompt line passes the Contamination Rule", () => {
  const fx = fixture(true); // C71 F: the high-risk Critic (Opus) is selected by a signed zone the diff touches
  try {
    const agy = { env: { ANTIGRAVITY_AGENT: "antigravity" } };
    const printed = g2069Printed(fx, {}, agy);
    assert.equal(Object.hasOwn(printed, "criticDispatchPromptLines"), false, "the registered Antigravity Critic route is not Opus");
    // An Antigravity route configured to Opus does get the lines, and they pass the rule too.
    const registry = structuredClone(loadRunnerProfilesV3Registry());
    registry.duties.critic_high_risk.antigravity = { ...registry.duties.critic_high_risk.claude };
    const opus = g2069Printed(fx, {}, { ...agy, registry });
    assert.equal(opus.criticDispatchPromptLines.length, 2, "control: an Opus Antigravity route prints the MP-07 lines");
    for (const line of opus.criticDispatchPromptLines) assert.doesNotMatch(line, CRITIC_DISPATCH_PROSE, line);
    const claudeLines = g2069Printed(fx, {}, { env: { CLAUDE_CODE_SESSION_ID: "s" } }).criticDispatchPromptLines;
    for (const line of claudeLines) assert.doesNotMatch(line, CRITIC_DISPATCH_PROSE, line);
    assert.match(CRITIC_DISPATCH_PROSE.source, /review/u, "control: the rule still names the trigger word");
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("G20-71 an Opus Critic route carries the MP-07 prompt lines the dispatch policy admits unchanged; a non-Opus route carries none", () => {
  const fx = fixture(true); // C71 F: the high-risk Critic (Opus) is selected by a signed zone the diff touches
  try {
    const claude = { env: { CLAUDE_CODE_SESSION_ID: "session-g2071" } };
    const printed = g2069Printed(fx, {}, claude);
    const lines = printed.criticDispatchPromptLines;
    assert.equal(lines.length, 2);
    assert.match(lines[0], /^Batch scope \(MP-07\):\s*\S/u);
    assert.ok(lines[0].includes(`${fx.base.slice(0, 12)}..${fx.candidate.slice(0, 12)}`) && /1 changed file/u.test(lines[0]), lines[0]);
    assert.match(lines[1], /rationale/iu);
    const prompt = (extra) => ["Model/effort for this run: claude-opus-4-1 / max", `Ruleset SHA: ${fx.candidate}`, ...extra].join("\n");
    const codes = (extra) => dispatchFindings({ subagentType: "critic", prompt: prompt(extra) }).findings.map(({ code }) => code);
    assert.ok(codes([]).includes("DISPATCH-OPUS-NO-BATCH-RATIONALE"), "control: an Opus prompt without the lines is refused");
    const withLines = codes(lines);
    assert.equal(withLines.includes("DISPATCH-OPUS-NO-BATCH-RATIONALE"), false, `the generated lines pass the dispatch policy unchanged: ${withLines}`);
    assert.deepEqual(withLines.filter((code) => code.startsWith("DISPATCH-CONTAMINATION") || code.startsWith("DISPATCH-RECRITIC")), []);
    const registry = structuredClone(loadRunnerProfilesV3Registry());
    registry.duties.critic_high_risk.claude.selector = { kind: "alias", value: "sonnet" };
    assert.equal(Object.hasOwn(g2069Printed(fx, {}, { ...claude, registry }), "criticDispatchPromptLines"), false, "a non-Opus route carries no such lines");
    assert.equal(Object.hasOwn(g2069Printed(fx, {}, { env: { CODEX_SESSION_ID: "session-g2071" } }), "criticDispatchPromptLines"), false, "the registered Codex Critic route is not Opus");
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

// CGR-20 (candidate 22, w306): a Critic report named effort max while the calibration said medium and nothing showed what was applied.
// The printed rationale states the effort the route REQUESTS (the registry cell, per duty) and, separately, that the applied effort is
// not observed here; it never presents the requested value as an observed fact and never reads the project calibration.
test("CGR-20 the Opus Critic rationale names the requested effort and says the applied effort is not observed", () => {
  const fx = fixture(true); // C71 F: the high-risk Critic (Opus) is selected by a signed zone the diff touches
  try {
    const claude = { env: { CLAUDE_CODE_SESSION_ID: "session-cgr20" } };
    // No matched record row: the strictest default, the high-risk Critic duty. The effort printed is the registry cell, whatever it is.
    for (const requested of [loadRunnerProfilesV3Registry().duties.critic_high_risk.claude.effort, "medium"]) {
      const registry = structuredClone(loadRunnerProfilesV3Registry());
      registry.duties.critic_high_risk.claude.effort = requested;
      const line = g2069Printed(fx, {}, { ...claude, registry }).criticDispatchPromptLines[1];
      assert.match(line, new RegExp(`duty\\.critic_high_risk requests \\S+ at effort ${requested}\\b`, "u"), line);
      assert.doesNotMatch(line, /duty\.critic_high_risk is /u, "the request is not worded as a fact");
      assert.match(line, /applied effort is not observed/iu, line);
      assert.match(line, /rationale/iu);
      assert.match(line, /\b(?:architecture|security)\b/iu, "the dispatch policy still admits the line");
    }
    const prompt = (extra) => ["Model/effort for this run: claude-opus-4-1 / max", `Ruleset SHA: ${fx.candidate}`, ...extra].join("\n");
    const lines = g2069Printed(fx, {}, claude).criticDispatchPromptLines;
    assert.equal(dispatchFindings({ subagentType: "critic", prompt: prompt(lines) }).findings.some(({ code }) => code === "DISPATCH-OPUS-NO-BATCH-RATIONALE"), false);
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

// C22 (CGF-03, CGF-20, AC-108): the PRINTED result states the assurance the planned Critic route will really deliver and whether the close will need its own acknowledgement, before
// the dispatch. Additive and printed-only (the library result the finalizer binds by digest stays byte-identical); criterion-bound cases written before the implementation existed.
test("C22 CGF-03/CGF-20 the printed result states the route assurance and the close acknowledgement before dispatch; the library entry points carry no such field", () => {
  const fx = fixture();
  try {
    n33bRequiredRecord(fx.root, "C22-RA-ONE", fx.candidate);
    assert.equal(Object.hasOwn(preflightModule.preflightCriticDispatchWithCoverage(input(fx)), "routeAssurance"), false, "digest-bound results stay as they were");
    assert.equal(Object.hasOwn(preflightCriticDispatch(input(fx)), "routeAssurance"), false);
    const defaultRoute = { agentType: "default", sandboxed: false, protection: "instruction-only", reason: "no-receipt" };
    const codexDefault = g2069Printed(fx, {}, { env: { CODEX_THREAD_ID: "thread-c22" }, criticLaunchRoute: defaultRoute }).routeAssurance;
    assert.equal(codexDefault.expected.independence, "caller-authored-fallback");
    assert.equal(codexDefault.expected.freshContext, false);
    assert.equal(codexDefault.expected.historyInherited, true);
    assert.equal(codexDefault.profile.status, "below-required", "the matched record carries no Critic row, so the strictest trigger T1 is the critical profile");
    assert.equal(codexDefault.closeAcknowledgement.required, true);
    const printed = g2069Printed(fx, {}, { env: { CODEX_THREAD_ID: "thread-c22" }, criticLaunchRoute: defaultRoute });
    assert.ok(printed.routeAssurance.closeAcknowledgement.command.includes(`--critic-packet ${printed.admitRequest.packetId}`));
    assert.equal(g2069Printed(fx, {}, { env: { CLAUDE_CODE_SESSION_ID: "session-c22" } }).routeAssurance.expected.independence, "source-issued-origin");
    assert.equal(g2069Printed(fx, {}, { env: { CODEX_THREAD_ID: "thread-c22" } }).routeAssurance.profile.status, "conditional", "no launch route is known: the floor and both outcomes are stated");
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("G20-69 the request trigger is the applied Critic row of the matched dispatch record where admit has that trigger, else the strictest default", () => {
  const fx = fixture(true); // C71 F: the high-risk Critic (Opus) is selected by a signed zone the diff touches
  try {
    const rows = { "G2069-R2": ["T2", { rigorLevel: 2, riskClass: "high", riskFlag: true, diff: { mechanical: false, architecture: false, guardrails: false, security: false } }],
      "G2069-R3": ["T3", { rigorLevel: 2, riskClass: "medium", riskFlag: false, diff: { mechanical: false, architecture: false, guardrails: false, security: false } }],
      "G2069-R4": ["T4", { rigorLevel: 1, riskClass: "medium", riskFlag: false, diff: { mechanical: false, architecture: false, guardrails: false, security: false } }] };
    for (const [taskId, [appliedRow, trigger]] of Object.entries(rows)) {
      n33bRequiredRecord(fx.root, taskId, fx.candidate);
      const recordPath = join(fx.root, `evidence/dispatch-record-${taskId}.json`);
      const record = JSON.parse(readFileSync(recordPath, "utf8"));
      record.criticRequired = { ...record.criticRequired, trigger: { ...record.criticRequired.trigger, ...trigger }, appliedRow };
      writeFileSync(recordPath, `${JSON.stringify(record)}\n`);
    }
    assert.equal(g2069Printed(fx, { taskId: "G2069-R2" }).admitRequest.trigger, "T2");
    assert.equal(g2069Printed(fx, { taskId: "G2069-R3" }).admitRequest.trigger, "T3");
    assert.equal(g2069Printed(fx, { taskId: "G2069-R4" }).admitRequest.trigger, "T1", "admit has no T4: the strictest default");
    assert.match(g2069Printed(fx, { taskId: "G2069-R2" }).nextStep, /trigger T2 is the applied Critic row/u);
    assert.match(g2069Printed(fx, { taskId: "G2069-R4" }).nextStep, /trigger T1 is the strictest default/u);
    // C71 F (ADR-0024 addendum 2026-11-29): the duty follows the signed zone the diff touches, never the trigger: with the zone every row prints the high-risk
    // Critic lines; without it (see the C71 F cases below) T1, T2 and T3 alike print none (the normal Critic is Sonnet, not Opus).
    assert.match(g2069Printed(fx, { taskId: "G2069-R3" }).criticDispatchPromptLines[1], /duty\.critic_high_risk/u);
    assert.match(g2069Printed(fx, { taskId: "G2069-R2" }).criticDispatchPromptLines[1], /duty\.critic_high_risk/u);
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

// G20-72 (candidate 20e, AC-108): a review range too large for one Critic is split per module. The printed result carries an additive `split` (one entry per module of the
// approved architecture plan, one shared entry for every changed path no module owns); the library result the finalizer binds stays byte-identical, and a range at or below the
// one named bound prints exactly what it printed before. Criterion-bound cases, written before the implementation existed.
function g2072Design() {
  return { schema: "pipeline.architecture-design.v1", repositoryKind: "greenfield",
    disposition: { decision: "approved-scoped", scope: ["specs/", "src/"], rationale: "fixture" },
    modules: ["core", "api"].map((id) => ({ id, responsibility: `the ${id} module`, nonResponsibilities: [], ownedPaths: [`src/${id}/**`], publicContracts: [`src/${id}/index.mjs`],
      allowedDependencies: id === "api" ? ["core"] : [], authorityEffects: [], verificationEntryPoints: [`tests/${id}.test.mjs`], adrReferences: [] })),
    implementationSurface: ["src/core/index.mjs", "src/api/index.mjs"],
    fitnessModel: { schema: "pipeline.fitness-model.v1", profileId: "fixture", revision: 1, allowedBoundaryCrossings: [], antiFragmentationPolicy: { minimumModuleFiles: 1 } } };
}
function g2072Fixture({ core = 12, api = 12, loose = 4, plan = true, records = false, delivery = 0 } = {}) {
  const root = mkdtempSync(join(tmpdir(), "critic-split-preflight-"));
  for (const dir of [".claude", "governance/guidelines", "governance/policies", "specs/feat/evidence/run", "specs/feat/notes", "backlog/items", "backlog/evidence", "backlog/dispatch-specs", "backlog/other", "evidence/critic/p1", "docs/state-archive", "src/core", "src/api", "docs"]) mkdirSync(join(root, dir), { recursive: true });
  git(root, ["init", "-q"]);
  writeFileSync(join(root, ".claude", "pipeline.yaml"), "governance:\n  guidelines_path: governance/guidelines\n  policies_path: governance/policies\n");
  writeFileSync(join(root, "governance", "guidelines", "review.md"), "Review changed code.\n");
  writeFileSync(join(root, "governance", "policies", "checklist.md"), "- verify\n");
  writeFileSync(join(root, "specs", "feat", "spec.md"), "# Spec\n");
  const base = commit(root, "base");
  writeFileSync(join(root, "specs", "feat", "spec.md"), "# Spec\n\nchanged\n");
  if (plan) writeFileSync(join(root, "specs", "feat", "prd.md"), `# PRD\n\n\`\`\`pipeline-architecture-design\n${JSON.stringify(g2072Design(), null, 2)}\n\`\`\`\n`);
  for (let index = 0; index < core; index += 1) writeFileSync(join(root, "src", "core", `c${index}.mjs`), `export const c${index} = ${index};\n`);
  for (let index = 0; index < api; index += 1) writeFileSync(join(root, "src", "api", `a${index}.mjs`), `export const a${index} = ${index};\n`);
  for (let index = 0; index < loose; index += 1) writeFileSync(join(root, "docs", `note${index}.md`), `note ${index}\n`);
  if (records) {
    writeFileSync(join(root, "evidence", "critic", "p1", "verdict.json"), "{}\n");
    writeFileSync(join(root, "docs", "state-archive", "old.md"), "old state\n");
    writeFileSync(join(root, "evidence", "machine.json"), "{}\n");
  }
  for (let index = 0; index < delivery; index += 1) writeFileSync(join(root, "specs", "feat", "evidence", "run", `record${index}.json`), "{}\n");
  const candidate = commit(root, "candidate");
  const tree = git(root, ["rev-parse", "HEAD^{tree}"]);
  writeFileSync(join(root, "evidence", "verify.json"), `${JSON.stringify(verifyValue(candidate, tree))}\n`);
  return { root, base, candidate, tree };
}
const g2072Input = (fx) => ({ root: fx.root, base: fx.base, candidate: fx.candidate, specPath: "specs/feat/spec.md", guardrailPaths: [], evidencePaths: ["evidence/verify.json"], priorCriticEvidencePath: null });
const g2072Changed = (fx) => git(fx.root, ["diff", "--name-only", fx.base, fx.candidate]).split("\n").filter((line) => line !== "");
test("G20-72 above SPLIT_MAX_CHANGED_FILES the printed result carries one split entry per module plus a shared entry, disjoint and covering every changed path; the library result is unchanged", async () => {
  const { CRITIC_SPLIT_SCHEMA, SPLIT_MAX_CHANGED_FILES, SPLIT_SHARED_ENTRY_ID } = await import("../lib/critic-split.mjs");
  // QG-04 (PO decision 2026-11-09, small groups are packed): no two of these fit one Critic. Restated 2026-11-10 (C28-CRITIC-TOIL, QG-04): the bound is derived from the Critic budget
  // now, so the fixture scales with it (same shape at 25: 24, 24 and 22 loose files; the shared entry holds the loose files plus the spec and the plan).
  const fx = g2072Fixture({ core: SPLIT_MAX_CHANGED_FILES - 1, api: SPLIT_MAX_CHANGED_FILES - 1, loose: SPLIT_MAX_CHANGED_FILES - 3 });
  try {
    const changed = g2072Changed(fx);
    assert.ok(changed.length > SPLIT_MAX_CHANGED_FILES, `${changed.length} changed files`);
    const library = preflightCriticDispatch(g2072Input(fx));
    assert.equal(Object.hasOwn(library, "split"), false, "the library result is digest-bound by the session finalizer");
    const printed = preflightModule.preflightCriticDispatchWithAdmitRequest(g2072Input(fx), { env: {} });
    assert.equal(printed.status, "packet-ready", JSON.stringify(printed));
    const { split } = printed;
    assert.equal(split.schema, CRITIC_SPLIT_SCHEMA);
    assert.equal(split.changedFileCount, changed.length);
    assert.deepEqual(split.entries.map((entry) => entry.id), ["api", "core", SPLIT_SHARED_ENTRY_ID]);
    const all = split.entries.flatMap((entry) => entry.paths);
    assert.deepEqual([...all].sort(), [...changed].sort(), "every changed path is in exactly one entry, none dropped");
    assert.equal(new Set(all).size, all.length, "the entry scopes are disjoint");
    assert.deepEqual(split.entries.find((entry) => entry.id === "core").paths.every((path) => path.startsWith("src/core/")), true);
    assert.ok(split.entries.find((entry) => entry.id === SPLIT_SHARED_ENTRY_ID).paths.includes("docs/note0.md"), "a path no module owns lands in the shared entry");
    for (const entry of split.entries) {
      assert.match(entry.batchScopeLine, /^Batch scope \(MP-07\):\s*\S/u);
      assert.ok(entry.batchScopeLine.includes(entry.id), entry.batchScopeLine);
      assert.equal(entry.scopeMarker, `scope:${entry.id}`);
      assert.deepEqual(entry.reviewerInput, { ...printed.dispatch.reviewerInput, changedPaths: entry.paths }, "an exact path-only reviewer input: the parent's plus the entry's own changed paths");
      assert.equal(dispatchFindings({ subagentType: "critic", prompt: ["Model/effort for this run: claude-sonnet-5-5 / high", `Ruleset SHA: ${fx.candidate}`, entry.batchScopeLine].join("\n") })
        .findings.some(({ code }) => code.startsWith("DISPATCH-RECRITIC")), false);
    }
    assert.match(printed.nextStep, /one Critic per split entry/u);
    assert.match(printed.nextStep, /critic-split-merge\.mjs --root <repo> --packet <packetId>/u);
    // C22 (CGF-03, QG-04 restated in place): `routeAssurance` is printed-only like the other admit fields and is set aside before the library comparison.
    // Restated 2026-11-10 (C28-CRITIC-TOIL, QG-04): the printed sizing of each part and the printed review paths are two more printed-only additions, set aside like the others.
    // CLD17-1 (QG-04 restated in place): `recommendedAgentType` and `agentTypeGuidance` are printed-only additions, set aside like the others.
    // C102-W1 (QG-04 restated in place): `verifyEvidenceStatus` (and `verifyAdvisory` when diagnostic-only) are printed-only additions, set aside like the others.
    const { admitRequest: _a, admitCommand: _c, nextStep: _n, criticDispatchPromptLines: _l, taskIdResolution: _t, split: _s, routeAssurance: _r, criticSizing: _z, criticReviewPaths: _p, recommendedAgentType: _at, agentTypeGuidance: _ag, verifyEvidenceStatus: _vs, verifyAdvisory: _va, ...rest } = printed;
    assert.equal(_vs, "candidate-verify-present");
    assert.deepEqual(rest, preflightModule.preflightCriticDispatchWithCoverage(g2072Input(fx)), "the admit fields and the split are the only additions");
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("G20-72 a range at the bound prints no split and a next step without a merge; one file more prints it", async () => {
  const { SPLIT_MAX_CHANGED_FILES } = await import("../lib/critic-split.mjs");
  // Restated 2026-11-10 (C28-CRITIC-TOIL, QG-04): the fixture scales with the derived bound (core and api split what is left after 4 loose files, the spec and the plan; 10 and 9 at 25).
  const small = g2072Fixture({ core: Math.ceil((SPLIT_MAX_CHANGED_FILES - 6) / 2), api: Math.floor((SPLIT_MAX_CHANGED_FILES - 6) / 2), loose: 4 });
  const big = g2072Fixture({ core: Math.ceil((SPLIT_MAX_CHANGED_FILES - 6) / 2), api: Math.floor((SPLIT_MAX_CHANGED_FILES - 6) / 2) + 1, loose: 4 });
  try {
    assert.equal(g2072Changed(small).length, SPLIT_MAX_CHANGED_FILES);
    const atBound = preflightModule.preflightCriticDispatchWithAdmitRequest(g2072Input(small), { env: {} });
    assert.equal(atBound.status, "packet-ready");
    assert.equal(Object.hasOwn(atBound, "split"), false);
    assert.equal(/critic-split-merge|split entry/u.test(atBound.nextStep), false, "a range below the bound keeps today's next step");
    assert.equal(g2072Changed(big).length, SPLIT_MAX_CHANGED_FILES + 1);
    assert.equal(Object.hasOwn(preflightModule.preflightCriticDispatchWithAdmitRequest(g2072Input(big), { env: {} }), "split"), true);
    const plain = fixture();
    try { assert.equal(Object.hasOwn(g2069Printed(plain), "split"), false); } finally { rmSync(plain.root, { recursive: true, force: true }); }
  } finally { rmSync(small.root, { recursive: true, force: true }); rmSync(big.root, { recursive: true, force: true }); }
});

// Restated 2026-11-08 (PO tile after the live measurement, QG-04: the pinned behaviour was the defect): without a plan a 91-file range came back as ONE entry of 91 files, so the
// split did nothing. The case keeps its fixture and its "flagged, never drops a path" assertions and now pins that no entry is above the bound.
test("G20-72 without an approved architecture plan the shared paths are cut along directories, flagged; no entry is above the bound and no path is dropped", async () => {
  const { SPLIT_MAX_CHANGED_FILES, attributeVerdict, criticSplitProblem } = await import("../lib/critic-split.mjs");
  // Restated 2026-11-10 (C28-CRITIC-TOIL, QG-04): src holds bound - 1 files whatever the bound is (12 and 12 at 25, the old default), plus 4 loose files and the spec.
  const fx = g2072Fixture({ plan: false, core: Math.ceil((SPLIT_MAX_CHANGED_FILES - 1) / 2), api: Math.floor((SPLIT_MAX_CHANGED_FILES - 1) / 2) });
  try {
    const { split } = preflightModule.preflightCriticDispatchWithAdmitRequest(g2072Input(fx), { env: {} });
    assert.deepEqual(split.entries.map((entry) => entry.id), ["shared-part-1", "shared-part-2"]);
    assert.equal(split.plan.status, "none");
    assert.equal(criticSplitProblem(split), null, "admit accepts the cut split");
    assert.deepEqual(split.entries.flatMap((entry) => entry.paths).sort(), g2072Changed(fx).sort());
    for (const entry of split.entries) {
      assert.ok(entry.paths.length <= SPLIT_MAX_CHANGED_FILES, `${entry.id}: ${entry.paths.length} files`);
      assert.ok(entry.batchScopeLine.includes(entry.id), entry.batchScopeLine);
      assert.equal(attributeVerdict(split, { trajectory_evidence: `${entry.scopeMarker} reviewed` }), entry.id, "a child verdict is attributed to its cut entry");
    }
    assert.deepEqual(split.entries[1].paths.every((path) => path.startsWith("src/")), true, "a directory that fits stays whole");
    assert.deepEqual(preflightModule.preflightCriticDispatchWithAdmitRequest(g2072Input(fx), { env: {} }).split, split, "admit rebuilds the identical object");
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("G20-72 a module above the bound is cut into parts, one flat directory included, while a module that fits keeps its entry", async () => {
  const { SPLIT_MAX_CHANGED_FILES, criticSplitProblem } = await import("../lib/critic-split.mjs");
  // QG-04 (PO decision 2026-11-09, small groups are packed): api and the shared group are too large to fit with each other or with core-part-2, so every entry stays.
  // Restated 2026-11-10 (C28-CRITIC-TOIL, QG-04): the sizes scale with the derived bound (40, 13 and 13 at 25): core-part-2 holds 0.6 of the bound, api 0.52, the shared group 0.6.
  const rest = Math.ceil(SPLIT_MAX_CHANGED_FILES * 0.6);
  const fx = g2072Fixture({ core: SPLIT_MAX_CHANGED_FILES + rest, api: Math.ceil(SPLIT_MAX_CHANGED_FILES * 0.52), loose: rest - 2 });
  try {
    const { split } = preflightModule.preflightCriticDispatchWithAdmitRequest(g2072Input(fx), { env: {} });
    assert.deepEqual(split.entries.map((entry) => entry.id), ["api", "core-part-1", "core-part-2", "shared"]);
    assert.equal(criticSplitProblem(split), null);
    assert.equal(split.entries.find((entry) => entry.id === "api").moduleId, "api");
    assert.ok(split.entries.every((entry) => entry.paths.length <= SPLIT_MAX_CHANGED_FILES));
    assert.deepEqual(split.entries.flatMap((entry) => entry.paths).sort(), g2072Changed(fx).sort());
    assert.match(split.entries.find((entry) => entry.id === "core-part-2").batchScopeLine, /^Batch scope \(MP-07\): path group core-part-2 of module core /u);
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("C23 PO decision 2026-11-09: small groups share one Critic up to the bound, the packed entry names its members and covers every path, and a group that stays alone keeps its module", async () => {
  const { SPLIT_MAX_CHANGED_FILES, attributeVerdict, criticSplitProblem } = await import("../lib/critic-split.mjs");
  // Restated 2026-11-10 (C28-CRITIC-TOIL, QG-04): core is 2 x bound - 10 files (40 at 25), so core-part-2 is bound - 10 and the small module, that rest and the shared group (3 + rest + 3) still fit one Critic.
  const fx = g2072Fixture({ core: 2 * SPLIT_MAX_CHANGED_FILES - 10, api: 3, loose: 1 });
  try {
    const first = preflightModule.preflightCriticDispatchWithAdmitRequest(g2072Input(fx), { env: {} }).split;
    assert.deepEqual(first.entries.map((entry) => entry.id), ["group-1", "core-part-1"], "the small module, the rest of core and the shared group take one Critic");
    assert.equal(criticSplitProblem(first), null);
    const packed = first.entries.find((entry) => entry.id === "group-1");
    assert.equal(packed.moduleId, null);
    assert.ok(packed.paths.length <= SPLIT_MAX_CHANGED_FILES);
    for (const member of ["module api", "core-part-2", "the shared entry"]) assert.ok(packed.batchScopeLine.includes(member), `${member}: ${packed.batchScopeLine}`);
    assert.deepEqual(first.entries.flatMap((entry) => entry.paths).sort(), g2072Changed(fx).sort());
    assert.equal(attributeVerdict(first, { trajectory_evidence: `${packed.scopeMarker} reviewed` }), "group-1");
    assert.deepEqual(preflightModule.preflightCriticDispatchWithAdmitRequest(g2072Input(fx), { env: {} }).split, first, "admit rebuilds the identical object");
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
  const size = Math.floor(SPLIT_MAX_CHANGED_FILES / 2) + 2; // restated 2026-11-10 (C28-CRITIC-TOIL, QG-04): 14 at the old bound of 25, two of these never fit one Critic
  const alone = g2072Fixture({ core: size, api: size, loose: size });
  try {
    const { split } = preflightModule.preflightCriticDispatchWithAdmitRequest(g2072Input(alone), { env: {} });
    assert.equal(split.entries.find((entry) => entry.id === "api").moduleId, "api", "a group nothing fits with stays alone and keeps its module");
  } finally { rmSync(alone.root, { recursive: true, force: true }); }
});

test("G20-72 outside the delivery-record folders a split leaves out exactly the bound exclusions: another evidence file stays review source", async () => {
  const fx = g2072Fixture({ records: true });
  try {
    const { split } = preflightModule.preflightCriticDispatchWithAdmitRequest(g2072Input(fx), { env: {} });
    const paths = split.entries.flatMap((entry) => entry.paths);
    assert.equal(paths.includes("evidence/critic/p1/verdict.json"), false, "a retained prior result is forbidden input");
    assert.equal(paths.includes("docs/state-archive/old.md"), false, "a project-state record is forbidden input");
    assert.equal(paths.includes("evidence/machine.json"), true, "harness/review-protocol.md: a root evidence/ folder is not a delivery-record folder");
    assert.equal(split.changedFileCount, g2072Changed(fx).length);
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("G20-72 a split round leaves the named delivery records out of its parts and keeps scripts there, specs outside evidence and other backlog folders", async () => {
  const { SPLIT_MAX_CHANGED_FILES, criticSplitProblem } = await import("../lib/critic-split.mjs");
  const fx = g2072Fixture({ plan: false, delivery: 3 });
  try {
    const left = ["specs/feat/evidence/run/record0.json", "specs/feat/evidence/run/record2.json"];
    const added = {
      "specs/feat/evidence/run/check.test.mjs": "export {};\n", "specs/feat/evidence/run/apply.sh": "true\n", "specs/feat/notes/design.md": "design\n", "backlog/other/note.md": "note\n",
      "backlog/items/item.md": "item\n", "backlog/evidence/run.log": "log\n", "backlog/dispatch-specs/brief.md": "brief\n",
    };
    for (const [path, body] of Object.entries(added)) writeFileSync(join(fx.root, path), body);
    fx.candidate = commit(fx.root, "more records");
    writeFileSync(join(fx.root, "evidence", "verify.json"), `${JSON.stringify(verifyValue(fx.candidate, git(fx.root, ["rev-parse", "HEAD^{tree}"])))}\n`);
    const { split } = preflightModule.preflightCriticDispatchWithAdmitRequest(g2072Input(fx), { env: {} });
    const paths = split.entries.flatMap((entry) => entry.paths);
    for (const path of [...left, "backlog/items/item.md", "backlog/evidence/run.log", "backlog/dispatch-specs/brief.md"]) assert.equal(paths.includes(path), false, `${path} is a delivery record`);
    for (const path of ["specs/feat/evidence/run/check.test.mjs", "specs/feat/evidence/run/apply.sh", "specs/feat/notes/design.md", "specs/feat/spec.md", "backlog/other/note.md", "src/core/c0.mjs"]) assert.equal(paths.includes(path), true, `${path} stays review source`);
    assert.equal(split.changedFileCount, g2072Changed(fx).length, "the count stays the size of the whole range");
    assert.ok(split.entries.every((entry) => entry.paths.length <= SPLIT_MAX_CHANGED_FILES));
    assert.equal(criticSplitProblem(split), null);
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("G20-72 delivery records count towards the size bound: a range they push over it is split, one that stays at the bound keeps them and is not split", async () => {
  const { SPLIT_MAX_CHANGED_FILES, criticSplitProblem } = await import("../lib/critic-split.mjs");
  // Restated 2026-11-10 (C28-CRITIC-TOIL, QG-04): the delivery records scale with the derived bound (20 and 13 at 25; 12 reviewable files stay below any bound this test can meet).
  const over = g2072Fixture({ core: 5, api: 4, loose: 2, plan: false, delivery: SPLIT_MAX_CHANGED_FILES - 5 });
  const atBound = g2072Fixture({ core: 5, api: 4, loose: 2, plan: false, delivery: SPLIT_MAX_CHANGED_FILES - 12 });
  try {
    assert.ok(g2072Changed(over).length > SPLIT_MAX_CHANGED_FILES);
    const { split } = preflightModule.preflightCriticDispatchWithAdmitRequest(g2072Input(over), { env: {} });
    assert.deepEqual(split.entries.map((entry) => entry.id), ["shared"], "the remaining files fit one part, and that part is the whole round");
    assert.equal(criticSplitProblem(split), null);
    assert.equal(split.entries[0].paths.some((path) => path.startsWith("specs/feat/evidence/")), false);
    assert.equal(g2072Changed(atBound).length, SPLIT_MAX_CHANGED_FILES);
    assert.equal(Object.hasOwn(preflightModule.preflightCriticDispatchWithAdmitRequest(g2072Input(atBound), { env: {} }), "split"), false, "a review that is not split keeps these paths");
  } finally { rmSync(over.root, { recursive: true, force: true }); rmSync(atBound.root, { recursive: true, force: true }); }
});

test("G20-72 a range of nothing but delivery records has no part to review and is not split", async () => {
  const { buildCriticSplit, SPLIT_MAX_CHANGED_FILES } = await import("../lib/critic-split.mjs");
  const root = mkdtempSync(join(tmpdir(), "critic-split-records-"));
  try {
    mkdirSync(join(root, "specs", "feat", "evidence"), { recursive: true });
    git(root, ["init", "-q"]);
    writeFileSync(join(root, "README.md"), "x\n");
    const base = commit(root, "base");
    for (let index = 0; index <= SPLIT_MAX_CHANGED_FILES; index += 1) writeFileSync(join(root, "specs", "feat", "evidence", `r${index}.json`), "{}\n");
    const candidate = commit(root, "records");
    assert.equal(buildCriticSplit({ root, result: { status: "packet-ready", base: { commit: base }, candidate: { commit: candidate }, spec: { path: "specs/feat/spec.md" }, dispatch: { reviewerInput: {} } } }), null);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("G20-72 the bound exclusions do not count against the size bound, and a range above the entry bound is refused before anything is reserved", async () => {
  const { SPLIT_MAX_CHANGED_FILES, SPLIT_MAX_ENTRIES } = await import("../lib/critic-split.mjs");
  assert.equal(SPLIT_MAX_ENTRIES, 256);
  // Restated 2026-11-10 (C28-CRITIC-TOIL, QG-04): the fixture scales with the derived bound (10, 8 and 4 at 25; the spec, the plan and machine.json are reviewable too, two records are bound exclusions).
  const fits = g2072Fixture({ core: Math.ceil((SPLIT_MAX_CHANGED_FILES - 7) / 2), api: Math.floor((SPLIT_MAX_CHANGED_FILES - 7) / 2), loose: 4, records: true });
  const huge = g2072Fixture({ core: SPLIT_MAX_ENTRIES * SPLIT_MAX_CHANGED_FILES + 1, api: 0, loose: 0, plan: false });
  try {
    assert.equal(g2072Changed(fits).length, SPLIT_MAX_CHANGED_FILES + 2);
    assert.equal(Object.hasOwn(preflightModule.preflightCriticDispatchWithAdmitRequest(g2072Input(fits), { env: {} }), "split"), false, "25 reviewable files fit one Critic");
    assert.throws(() => preflightModule.preflightCriticDispatchWithAdmitRequest(g2072Input(huge), { env: {} }), (error) => error.code === "CDP-SPLIT-TOO-LARGE" && /later --base/u.test(error.details.repair));
  } finally { rmSync(fits.root, { recursive: true, force: true }); rmSync(huge.root, { recursive: true, force: true }); }
});

// C28-CRITIC-TOIL (AC-108, PO decision 2026-11-10): the one size bound follows the Critic budget instead of a first estimate. A part of 17 to 25 files reached its checkpoint at call 40
// of 50 and needed a grant (live, greenfield reports). The Critic agent definition is preimage-pinned, so its 65 turns do not move: the part size does.
test("C28 the split bound is derived from the Critic working cap and a stated reads-per-file figure, and the briefed budget of a part scales with its path count", async () => {
  const split = await import("../lib/critic-split.mjs");
  const { dispatchCheckpointThreshold, dispatchWorkingCap } = await import("../lib/dispatch-budget-core.mjs");
  const definition = readFileSync(new URL("../agents/critic.md", import.meta.url), "utf8");
  assert.equal(split.CRITIC_MAX_TURNS, Number(/^maxTurns:\s*(\d+)\s*$/mu.exec(definition)?.[1]), "the one turn figure is the pinned agent definition's own");
  const workingCap = dispatchWorkingCap(split.CRITIC_MAX_TURNS);
  assert.equal(workingCap, 85, "maxTurns 100 (PO tile 2026-11-11, one re-pin of agents/critic.md) gives the Critic a working cap of 85; restated in place from 50 (QG-04)");
  assert.ok(Number.isInteger(split.CRITIC_READS_PER_FILE) && split.CRITIC_READS_PER_FILE >= 2, "the stated figure is measured: 17 files used 40 calls with about 8 fixed ones");
  const need = (files) => split.CRITIC_FIXED_CALLS + split.CRITIC_READS_PER_FILE * files + split.CRITIC_VERDICT_RESERVE;
  assert.ok(split.SPLIT_MAX_CHANGED_FILES >= 17, "a part of 17 files reached the checkpoint at the old cap of 50; at the lifted cap it fits (restated in place from < 17, QG-04)");
  assert.ok(need(split.SPLIT_MAX_CHANGED_FILES) <= dispatchCheckpointThreshold(workingCap), "a part at the bound is read and its verdict composed before the checkpoint");
  assert.ok(need(split.SPLIT_MAX_CHANGED_FILES + 1) > dispatchCheckpointThreshold(workingCap), "the bound is the largest part that fits");
  const budgets = [1, 3, 6, split.SPLIT_MAX_CHANGED_FILES].map((files) => split.criticToolBudget(files));
  assert.deepEqual(budgets, [...budgets].sort((left, right) => left - right), "the budget grows with the path count");
  assert.ok(budgets[0] < budgets.at(-1) && budgets.at(-1) <= workingCap);
  assert.equal(split.criticToolBudget(10_000), workingCap, "never above the working cap the shipped definition carries");
  for (const files of [1, 6, split.SPLIT_MAX_CHANGED_FILES]) assert.ok(dispatchCheckpointThreshold(split.criticToolBudget(files)) >= need(files), `${files} files: the checkpoint comes after the review`);
  assert.deepEqual(split.criticSizing(split.SPLIT_MAX_CHANGED_FILES), { files: split.SPLIT_MAX_CHANGED_FILES, toolBudget: split.criticToolBudget(split.SPLIT_MAX_CHANGED_FILES), workingCap, aboveBound: false });
  const above = split.criticSizing(split.SPLIT_MAX_CHANGED_FILES + 1);
  assert.equal(above.aboveBound, true);
  assert.match(above.notice, new RegExp(`${split.SPLIT_MAX_CHANGED_FILES + 1} files`, "u"));
  assert.match(above.notice, /budget checkpoint/u);
  assert.match(above.notice, /fixed by the pinned agent file \(agents\/critic\.md, maxTurns 100\)/u, "the notice names the pinned agent file and its turn limit, so a larger part needs that file to move (PO decision; restated in place from the old '80 or more' sentence, QG-04)");
});

test("C28 the printed split result carries the sizing of every part, and the library result stays byte-identical", async () => {
  const { SPLIT_MAX_CHANGED_FILES, criticSizing } = await import("../lib/critic-split.mjs");
  const fx = g2072Fixture({ core: SPLIT_MAX_CHANGED_FILES - 1, api: SPLIT_MAX_CHANGED_FILES - 1, loose: 2 });
  try {
    const printed = preflightModule.preflightCriticDispatchWithAdmitRequest(g2072Input(fx), { env: {} });
    assert.deepEqual(printed.criticSizing.parts, printed.split.entries.map((entry) => ({ id: entry.id, ...criticSizing(entry.paths.length) })));
    assert.ok(printed.criticSizing.parts.every((part) => part.aboveBound === false), "no part of a split is above the bound by construction");
    assert.equal(Object.hasOwn(preflightCriticDispatch(g2072Input(fx)), "criticSizing"), false, "the library result is digest-bound by the session finalizer");
    const small = g2072Fixture({ core: 2, api: 1, loose: 1 });
    try {
      const unsplit = preflightModule.preflightCriticDispatchWithAdmitRequest(g2072Input(small), { env: {} });
      assert.deepEqual(unsplit.criticSizing.parts, [{ id: null, ...criticSizing(g2072Changed(small).length) }], "a range one Critic reads says how large its budget is");
    } finally { rmSync(small.root, { recursive: true, force: true }); }
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("C55: preflightCriticDispatch resolves a V4 neutral project/pipeline.yaml manifest without legacy .claude/pipeline.yaml", () => {
  const root = mkdtempSync(join(tmpdir(), "critic-dispatch-preflight-v4-"));
  try {
    mkdirSync(join(root, "project"), { recursive: true });
    mkdirSync(join(root, "governance", "guidelines"), { recursive: true });
    mkdirSync(join(root, "governance", "policies"), { recursive: true });
    mkdirSync(join(root, "specs"), { recursive: true });
    mkdirSync(join(root, "evidence"), { recursive: true });
    git(root, ["init", "-q"]);
    writeFileSync(join(root, "project", "pipeline.yaml"), "governance:\n  guidelines_path: governance/guidelines\n  policies_path: governance/policies\n");
    writeFileSync(join(root, "governance", "guidelines", "review.md"), "Review changed code.\n");
    writeFileSync(join(root, "governance", "policies", "checklist.md"), "- verify\n");
    writeFileSync(join(root, "specs", "spec.md"), "# Spec\n");
    const base = commit(root, "v4 base");
    writeFileSync(join(root, "specs", "spec.md"), "# Spec\n\nchanged\n");
    const candidate = commit(root, "v4 candidate");
    const tree = git(root, ["rev-parse", "HEAD^{tree}"]);
    writeFileSync(join(root, "evidence", "verify.json"), `${JSON.stringify(verifyValue(candidate, tree))}\n`);
    writeFileSync(join(root, "evidence", "prior-critic.json"), `${JSON.stringify({ candidate: { commit: base, tree: git(root, ["rev-parse", `${base}^{tree}`]) } })}\n`);
    const result = preflightCriticDispatch(input({ root, base, candidate, tree }));
    assert.equal(result.status, "packet-ready", JSON.stringify(result));
    assert.deepEqual(result.guardrails.map(({ path }) => path), ["governance/guidelines/review.md", "governance/policies/checklist.md", "project/pipeline.yaml"]);
    assert.deepEqual(result.dispatch.reviewerInput.guardrailPaths, ["governance/guidelines/review.md", "governance/policies/checklist.md", "project/pipeline.yaml"]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// C66 WP-8 (S4 change B, S6 change A; AC-175 forensics-and-audit-evidence): the refusals name the exact repair a retyped id or a wrongly placed
// evidence file otherwise costs a whole Critic round to find.
function wp8PackageFixture() {
  const fx = fixture();
  mkdirSync(join(fx.root, "specs", "pkg"), { recursive: true });
  writeFileSync(join(fx.root, "specs", "pkg", "spec.md"), "# Package spec\n");
  writeFileSync(join(fx.root, "specs", "pkg", "lifecycle.json"), "{}\n");
  const candidate = commit(fx.root, "feature package candidate");
  return { ...fx, candidate, tree: git(fx.root, ["rev-parse", "HEAD^{tree}"]) };
}
const WP8_BOGUS = "0".repeat(40);

test("C66 WP-8 an unresolvable base or candidate is refused with every failing reference at once and the fixed candidate named; the code stays CDP-GIT", () => {
  const fx = fixture();
  try {
    const both = cdpRefusal(() => preflightCriticDispatch(input(fx, { base: WP8_BOGUS, candidate: "f".repeat(40) })), "CDP-GIT");
    assert.deepEqual(both.details.unresolvedReferences.map(({ flag }) => flag), ["--base", "--candidate"]);
    assert.equal(both.details.fixedCandidate, null, "a candidate that does not resolve is not replaced by HEAD");
    assert.equal(both.details.checkedOutHead, fx.candidate);
    assert.match(both.details.reason, new RegExp(`checked-out HEAD is ${fx.candidate}, which is the candidate unless evidence-only commits follow it`, "u"));
    assert.match(both.details.reason, /--base/u); assert.match(both.details.reason, /--candidate/u);
    writeFileSync(join(fx.root, "evidence", "follower.txt"), "evidence-only follower\n");
    const follower = commit(fx.root, "evidence-only follower");
    const afterFollower = cdpRefusal(() => preflightCriticDispatch(input(fx, { candidate: "e".repeat(40) })), "CDP-GIT");
    assert.equal(afterFollower.details.checkedOutHead, follower, "HEAD is named as HEAD, never as the candidate");
    assert.equal(afterFollower.details.fixedCandidate, null);
    assert.doesNotMatch(afterFollower.details.reason, /fixed candidate of this round is/u);
    const baseOnly = cdpRefusal(() => preflightCriticDispatch(input(fx, { base: WP8_BOGUS })), "CDP-GIT");
    assert.deepEqual(baseOnly.details.unresolvedReferences.map(({ flag }) => flag), ["--base"]);
    assert.equal(baseOnly.details.fixedCandidate, fx.candidate);
    assert.equal(Object.hasOwn(baseOnly.details, "checkedOutHead"), false);
    assert.match(baseOnly.details.reason, new RegExp(`The fixed candidate of this round is ${fx.candidate}\\.`, "u"));
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("C66 WP-8 a registration commit that does not resolve, or does not follow the candidate, is refused CDP-COMMIT-REF naming the fixed candidate; an unnamed one changes nothing", () => {
  const fx = fixture();
  try {
    const bogus = cdpRefusal(() => preflightCriticDispatch(input(fx, { courseContext: { featureId: "x", registrationCommit: WP8_BOGUS } })), "CDP-COMMIT-REF");
    assert.deepEqual(bogus.details.unresolvedReferences, [{ flag: "--registration-commit", value: WP8_BOGUS, problem: "does not resolve to a commit" }]);
    assert.equal(bogus.details.fixedCandidate, fx.candidate);
    assert.match(bogus.details.reason, new RegExp(fx.candidate, "u"));
    const before = cdpRefusal(() => preflightCriticDispatch(input(fx, { courseContext: { featureId: "x", registrationCommit: fx.base } })), "CDP-COMMIT-REF");
    assert.equal(before.details.unresolvedReferences[0].problem, "is not the candidate or a commit after it");
    const together = cdpRefusal(() => preflightCriticDispatch(input(fx, { base: WP8_BOGUS, courseContext: { featureId: "x", registrationCommit: WP8_BOGUS } })), "CDP-GIT");
    assert.deepEqual(together.details.unresolvedReferences.map(({ flag }) => flag), ["--base", "--registration-commit"]);
    assert.equal(preflightCriticDispatch(input(fx)).status, "packet-ready", "no registration commit and resolvable references: unchanged");
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("C66 WP-8 the evidence-mode refusal of a feature package prints the capture command with --mode critic and the specs/<feature>/evidence/ path filled in", () => {
  const fx = wp8PackageFixture();
  try {
    const failed = verifyValue(fx.candidate, fx.tree); failed.selection = { ...failed.selection, selectionSha256: "f".repeat(64) };
    writeFileSync(join(fx.root, "evidence/verify.json"), JSON.stringify(failed));
    const verifyRefusal = cdpRefusal(() => preflightCriticDispatch(input(fx, { specPath: "specs/pkg/spec.md", priorCriticEvidencePath: null })), "CDP-EVIDENCE-MODE");
    const sha12 = fx.candidate.slice(0, 12);
    assert.match(verifyRefusal.details.reason, /verify-evidence-producer\.mjs --root <root> --mode critic/u, "the producer and mode stay named as before");
    assert.ok(verifyRefusal.details.reason.includes(`--mode critic --base ${fx.base} --commit ${fx.candidate} --out specs/pkg/evidence/critic-verify-${sha12}.json`), verifyRefusal.details.reason);
    writeFileSync(join(fx.root, "evidence/diag.json"), JSON.stringify({ schema: "pipeline.critic-diagnostic-evidence.v1", candidate: { commit: fx.candidate, tree: fx.tree } }));
    const diagnostic = cdpRefusal(() => preflightCriticDispatch(input(fx, { specPath: "specs/pkg/spec.md", evidencePaths: ["evidence/diag.json"], priorCriticEvidencePath: null })), "CDP-EVIDENCE-MODE");
    assert.ok(diagnostic.details.reason.includes(`--mode critic --base ${fx.base} --commit ${fx.candidate} --out specs/pkg/evidence/critic-verify-${sha12}.json`), diagnostic.details.reason);
    assert.ok(diagnostic.details.reason.includes(`critic-diagnostic-evidence.mjs --root <root> --spec specs/pkg/spec.md --log specs/pkg/evidence/critic-diagnostic-${sha12}.log --out specs/pkg/evidence/critic-diagnostic-${sha12}.json --candidate ${fx.candidate} --base ${fx.base} -- <check command>`), diagnostic.details.reason);
    const plain = fixture();
    try {
      const failedPlain = verifyValue(plain.candidate, plain.tree); failedPlain.selection = { ...failedPlain.selection, selectionSha256: "f".repeat(64) };
      writeFileSync(join(plain.root, "evidence/verify.json"), JSON.stringify(failedPlain));
      const unpackaged = cdpRefusal(() => preflightCriticDispatch(input(plain)), "CDP-EVIDENCE-MODE");
      assert.match(unpackaged.details.reason, /--out <evidence file>/u, "no feature package: the placeholder wording is unchanged");
    } finally { rmSync(plain.root, { recursive: true, force: true }); }
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("C66 WP-8 the no-evidence refusal of a feature package opens with the runnable capture command and fills the diagnostic --log and --out under specs/<feature>/evidence/", () => {
  const fx = wp8PackageFixture();
  try {
    const refusal = cdpRefusal(() => preflightCriticDispatch(input(fx, { specPath: "specs/pkg/spec.md", evidencePaths: [], priorCriticEvidencePath: null })), "CDP-EVIDENCE-REQUIRED");
    const sha12 = fx.candidate.slice(0, 12);
    const command = `node \${PIPELINE_PLUGIN_ROOT}/scripts/verify-evidence-producer.mjs --root <root> --mode critic --base ${fx.candidate} --commit ${fx.candidate} --out specs/pkg/evidence/critic-verify-${sha12}.json`;
    assert.ok(refusal.details.reason.startsWith(`Run this one command: ${command}`), refusal.details.reason);
    const nonRound1 = cdpRefusal(() => preflightCriticDispatch(input(fx, { specPath: "specs/pkg/spec.md", evidencePaths: [], priorCriticEvidencePath: "evidence/prior-critic.json" })), "CDP-EVIDENCE-REQUIRED");
    const nonRound1Cmd = `node \${PIPELINE_PLUGIN_ROOT}/scripts/verify-evidence-producer.mjs --root <root> --mode critic --base ${fx.base} --commit ${fx.candidate} --out specs/pkg/evidence/critic-verify-${sha12}.json`;
    assert.ok(nonRound1.details.reason.startsWith(`Run this one command: ${nonRound1Cmd}`), nonRound1.details.reason);
    assert.match(refusal.details.reason, /--evidence <file>/u, "the later wording stays");
    const diagnostic = refusal.details.checks.find((check) => check.id === "diagnostic-evidence").remedy;
    assert.ok(diagnostic.includes(`critic-diagnostic-evidence.mjs --root <root> --spec specs/pkg/spec.md --log specs/pkg/evidence/critic-diagnostic-${sha12}.log --out specs/pkg/evidence/critic-diagnostic-${sha12}.json --candidate ${fx.candidate} -- <check command>`), diagnostic);
    const plain = fixture();
    try {
      const unpackaged = cdpRefusal(() => preflightCriticDispatch(input(plain, { evidencePaths: [] })), "CDP-EVIDENCE-REQUIRED");
      assert.doesNotMatch(unpackaged.details.reason, /^Run this one command/u, "no feature package: the refusal keeps its text");
    } finally { rmSync(plain.root, { recursive: true, force: true }); }
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

// C66 CD3 (S4 change B, second half; AC-175 forensics-and-audit-evidence): a Goldfish commit of the reviewed range with no authorship record is what the Critic children
// graded "not verifiable" in the Claude greenfield run; it is refused here, before any child, with the commit named and the repair command filled in. Existence only, never content.
const cd3Trailer = (id, role = "goldfish") => `\n\nAI-Assisted: true\nDispatch: ${id} (${role})`;
function cd3Fixture(messages) {
  const fx = fixture();
  const commits = messages.map((message, index) => { writeFileSync(join(fx.root, "specs", `cd3-${index}.md`), `change ${index}\n`); return commit(fx.root, message); });
  const candidate = commits.at(-1);
  const tree = git(fx.root, ["rev-parse", "HEAD^{tree}"]);
  writeFileSync(join(fx.root, "evidence", "verify.json"), `${JSON.stringify(verifyValue(candidate, tree))}\n`);
  return { ...fx, candidate, tree, commits };
}

test("C66 CD3 a Goldfish commit of the range without a dispatch record is refused CDP-INPUTS-MISSING naming the commit, its id and the attest and recover commands", () => {
  const fx = cd3Fixture([`goldfish work${cd3Trailer("CD3-A")}`]);
  try {
    const refusal = cdpRefusal(() => preflightCriticDispatch(input(fx)), "CDP-INPUTS-MISSING");
    assert.deepEqual(refusal.details.missingAuthorship.map(({ commit, dispatchId }) => ({ commit, dispatchId })), [{ commit: fx.commits[0], dispatchId: "CD3-A" }]);
    assert.deepEqual(refusal.details.missingEvidencePaths, []);
    assert.match(refusal.details.reason, new RegExp(`${fx.commits[0]}.*CD3-A`, "u"));
    const { repair } = refusal.details.missingAuthorship[0];
    assert.match(repair, /dispatch-record-write\.mjs --repo-root <root> --attested-request <request\.json>/u);
    assert.match(repair, /goldfish-host-commit-recover\.mjs plan --root <root> --dispatch-id CD3-A/u);
    assert.ok(repair.includes(fx.commits[0]), "the attest request commits list names the commit");
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("C66 CD3 every unrecorded Goldfish commit and every missing evidence path arrive in one refusal; a stage-0 trailer and a body-prose mention are not Goldfish commits", () => {
  const fx = cd3Fixture([`one${cd3Trailer("CD3-A")}`, `elephant${cd3Trailer("stage-0", "elephant")}`, `two${cd3Trailer("CD3-B")}`, `prose only\n\nDispatch: CD3-PROSE (goldfish)\nmore prose`, `three${cd3Trailer("CD3-A")}`]);
  try {
    writeFileSync(join(fx.root, "evidence", "dispatch-record-CD3-B.json"), `${JSON.stringify({ taskId: "CD3-B" })}\n`);
    const refusal = cdpRefusal(() => preflightCriticDispatch(input(fx, { evidencePaths: ["evidence/verify.json", "evidence/nope-1.json", "evidence/nope-2.json"] })), "CDP-INPUTS-MISSING");
    assert.deepEqual(refusal.details.missingAuthorship.map(({ commit, dispatchId }) => ({ commit, dispatchId })), [{ commit: fx.commits[0], dispatchId: "CD3-A" }, { commit: fx.commits[4], dispatchId: "CD3-A" }]);
    assert.deepEqual(refusal.details.missingEvidencePaths, ["evidence/nope-1.json", "evidence/nope-2.json"]);
    for (const needle of [fx.commits[0], fx.commits[4], "evidence/nope-1.json", "evidence/nope-2.json"]) assert.ok(refusal.details.reason.includes(needle), needle);
    assert.equal(refusal.details.reason.includes("CD3-PROSE"), false);
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("C66 CD3 a missing evidence path alone is the same typed refusal with no authorship entries", () => {
  const fx = fixture();
  try {
    const refusal = cdpRefusal(() => preflightCriticDispatch(input(fx, { evidencePaths: ["evidence/verify.json", "evidence/absent.json"] })), "CDP-INPUTS-MISSING");
    assert.deepEqual(refusal.details.missingAuthorship, []);
    assert.deepEqual(refusal.details.missingEvidencePaths, ["evidence/absent.json"]);
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("C66 CD3 a dispatch record, or the stripped projection prepare-dispatch builds, covers the Goldfish commit; an Elephant-only range is unchanged", () => {
  const fx = cd3Fixture([`one${cd3Trailer("CD3-A")}`, `two${cd3Trailer("CD3-B")}`]);
  try {
    writeFileSync(join(fx.root, "evidence", "dispatch-record-CD3-A.json"), `${JSON.stringify({ taskId: "CD3-A", outcome: "completed-orchestrator-attested" })}\n`);
    const stripped = join(fx.root, "scratch", "critic-briefing", `${fx.base.slice(0, 12)}-${fx.candidate.slice(0, 12)}`, "stripped-dispatch");
    mkdirSync(stripped, { recursive: true });
    writeFileSync(join(stripped, "dispatch-record-CD3-B.stripped.json"), "{}\n");
    assert.equal(preflightCriticDispatch(input(fx)).status, "packet-ready");
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
  const elephant = cd3Fixture([`doc${cd3Trailer("stage-0", "elephant")}`, `design${cd3Trailer("design", "elephant")}`]);
  try { assert.equal(preflightCriticDispatch(input(elephant)).status, "packet-ready"); } finally { rmSync(elephant.root, { recursive: true, force: true }); }
});

test("C66 CD3 a root-commit base (empty tree) checks every commit up to the candidate; a current-artifact review has no range and is unchanged", () => {
  const fx = cd3Fixture([`one${cd3Trailer("CD3-A")}`]);
  try {
    const emptyTree = git(fx.root, ["hash-object", "-t", "tree", "--stdin"]);
    const rooted = cdpRefusal(() => preflightCriticDispatch(input(fx, { base: emptyTree })), "CDP-INPUTS-MISSING");
    assert.deepEqual(rooted.details.missingAuthorship.map(({ commit }) => commit), [fx.commits[0]]);
    const result = preflightCriticDispatch({ root: fx.root, candidate: fx.candidate, reviewScope: { kind: "current-artifacts", paths: ["specs/spec.md"] }, specPath: "specs/spec.md", guardrailPaths: [], evidencePaths: ["evidence/verify.json"] });
    assert.equal(result.status, "packet-ready");
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("C66 CD3 the direct CLI prints the unrecorded commits and the repair on stderr and exits 1 with empty stdout", () => {
  const fx = cd3Fixture([`one${cd3Trailer("CD3-A")}`]);
  try {
    const run = directCli(fx, producerArgv(input(fx)));
    assert.equal(run.status, 1);
    assert.equal(run.stdout, "");
    const body = JSON.parse(run.stderr);
    assert.equal(body.code, "CDP-INPUTS-MISSING");
    assert.equal(body.missingAuthorship[0].commit, fx.commits[0]);
    assert.match(body.missingAuthorship[0].repair, /dispatch-record-write\.mjs/u);
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

// C71 F (ADR-0024 addendum 2026-11-29, AC-264): the normal Critic runs Sonnet at effort high; the high-risk Critic (Opus, xhigh) runs only for a zone the SIGNED Spec
// declares in `## Critical zones` and the diff touches. Criterion-bound cases, written before the implementation existed.
const C71F_CLAUDE = { env: { CLAUDE_CODE_SESSION_ID: "session-c71f" } };
/** A fixture whose signed Spec is `specText` (bound in the project state) and whose diff adds `src/auth/login.mjs`; `signed` false leaves the state without a binding. */
function c71fFixture(specText, { signed = true } = {}) {
  const fx = fixture();
  mkdirSync(join(fx.root, "src", "auth"), { recursive: true });
  writeFileSync(join(fx.root, "specs", "spec.md"), specText);
  writeFileSync(join(fx.root, "src", "auth", "login.mjs"), "export const pin = 1;\n");
  git(fx.root, ["add", "specs", "src"]);
  git(fx.root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "zone candidate"]);
  fx.candidate = git(fx.root, ["rev-parse", "HEAD"]);
  fx.tree = git(fx.root, ["rev-parse", "HEAD^{tree}"]);
  for (const name of ["verify.json", "verify-root.json"]) writeFileSync(join(fx.root, "evidence", name), `${JSON.stringify(verifyValue(fx.candidate, fx.tree))}\n`);
  if (signed) writeSignedSpecState(fx.root, "specs/spec.md", specText);
  return fx;
}
const C71F_ZONE_SPEC = "# Spec\n\n## Critical zones\n\n- `src/auth/**` — the PIN check of a multi-user login\n- `src/crypto/**`: key handling\n\n## Other\n";
const C71F_NO_ZONE_SPEC = "# Spec\n\n## Plan\n\nText.\n";
function c71fRefusal(fx, extra) {
  try { g2069Printed(fx, extra, C71F_CLAUDE); } catch (error) { return error; }
  return null;
}

test("C71 F a T1 review with no declared critical zone selects the normal Critic: no Opus prompt lines, no high-risk selection", () => {
  const fx = c71fFixture(C71F_NO_ZONE_SPEC);
  try {
    n33bRequiredRecord(fx.root, "C71F-T1", fx.candidate);
    const printed = g2069Printed(fx, { taskId: "C71F-T1" }, C71F_CLAUDE);
    assert.equal(printed.admitRequest.trigger, "T1", "control: the matched record's applied row is T1");
    assert.equal(Object.hasOwn(printed, "criticDispatchPromptLines"), false, "T1 alone no longer selects the Opus high-risk Critic");
    assert.equal(Object.hasOwn(printed, "criticHighRisk"), false);
    assert.doesNotMatch(printed.nextStep, /The Critic route is Opus/u);
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("C71 F a declared zone the diff touches selects the high-risk Critic, whatever the trigger, and the rationale names the zone", () => {
  const fx = c71fFixture(C71F_ZONE_SPEC);
  try {
    for (const taskId of ["C71F-ZONE-T1", "C71F-ZONE-T3"]) n33bRequiredRecord(fx.root, taskId, fx.candidate);
    const recordPath = join(fx.root, "evidence/dispatch-record-C71F-ZONE-T3.json");
    const record = JSON.parse(readFileSync(recordPath, "utf8"));
    record.criticRequired = { ...record.criticRequired, appliedRow: "T3", trigger: { ...record.criticRequired.trigger, rigorLevel: 2, riskClass: "medium", riskFlag: false, diff: { mechanical: false, architecture: false, guardrails: false, security: false } } };
    writeFileSync(recordPath, `${JSON.stringify(record)}\n`);
    for (const taskId of ["C71F-ZONE-T1", "C71F-ZONE-T3"]) {
      const printed = g2069Printed(fx, { taskId }, C71F_CLAUDE);
      assert.equal(printed.criticDispatchPromptLines.length, 2, taskId);
      assert.match(printed.criticDispatchPromptLines[1], /duty\.critic_high_risk requests opus at effort xhigh/u);
      assert.match(printed.criticDispatchPromptLines[1], /src\/auth\/\*\*/u, "the rationale names the declared zone");
      assert.doesNotMatch(printed.criticDispatchPromptLines[1], /src\/crypto/u, "only a zone the diff touches is named");
      for (const line of printed.criticDispatchPromptLines) assert.doesNotMatch(line, CRITIC_DISPATCH_PROSE, line);
      assert.equal(printed.criticHighRisk.specPath, "specs/spec.md");
      assert.deepEqual(printed.criticHighRisk.zones.map((zone) => zone.glob), ["src/auth/**"]);
      const prompt = ["Model/effort for this run: claude-opus-4-1 / xhigh", `Ruleset SHA: ${fx.candidate}`, ...printed.criticDispatchPromptLines].join("\n");
      assert.equal(dispatchFindings({ subagentType: "critic-high-risk", prompt }).findings.some(({ code }) => code === "DISPATCH-OPUS-NO-BATCH-RATIONALE"), false);
    }
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("C71 F a declared zone the diff does not touch keeps the normal Critic", () => {
  const fx = c71fFixture("# Spec\n\n## Critical zones\n\n- `src/payments/**` — card data\n");
  try {
    n33bRequiredRecord(fx.root, "C71F-UNTOUCHED", fx.candidate);
    const printed = g2069Printed(fx, { taskId: "C71F-UNTOUCHED" }, C71F_CLAUDE);
    assert.equal(Object.hasOwn(printed, "criticDispatchPromptLines"), false);
    assert.equal(Object.hasOwn(printed, "criticHighRisk"), false);
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("C71 F a zone the agent adds to the Spec after the signature does not select the high-risk Critic (bytes are bound, not the working tree)", () => {
  // The signed bytes carry no zone; the candidate commit and the working tree both carry one.
  const fx = c71fFixture(C71F_ZONE_SPEC, { signed: false });
  try {
    writeSignedSpecState(fx.root, "specs/spec.md", C71F_NO_ZONE_SPEC);
    n33bRequiredRecord(fx.root, "C71F-DRIFT", fx.candidate);
    assert.equal(Object.hasOwn(g2069Printed(fx, { taskId: "C71F-DRIFT" }, C71F_CLAUDE), "criticHighRisk"), false, "candidate bytes differ from the signed digest");
    // The signed bytes carry the zone, the working tree is edited to a different file afterwards: the committed bound bytes still decide.
    writeSignedSpecState(fx.root, "specs/spec.md", C71F_ZONE_SPEC);
    writeFileSync(join(fx.root, "specs", "spec.md"), C71F_NO_ZONE_SPEC);
    assert.equal(g2069Printed(fx, { taskId: "C71F-DRIFT" }, C71F_CLAUDE).criticHighRisk.zones.length, 1, "an edited working tree neither adds nor removes a signed zone");
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("C71 F no plan approval, an unsigned state or an unreadable state never selects the high-risk Critic", () => {
  const fx = c71fFixture(C71F_ZONE_SPEC, { signed: false });
  try {
    n33bRequiredRecord(fx.root, "C71F-NOSIG", fx.candidate);
    const run = () => g2069Printed(fx, { taskId: "C71F-NOSIG" }, C71F_CLAUDE);
    assert.equal(Object.hasOwn(run(), "criticHighRisk"), false, "no state file");
    writeFileSync(join(fx.root, ".claude", "pipeline-state.json"), "{ not json");
    assert.equal(Object.hasOwn(run(), "criticHighRisk"), false, "unreadable state");
    writeSignedSpecState(fx.root, "specs/spec.md", C71F_ZONE_SPEC);
    const state = JSON.parse(readFileSync(join(fx.root, ".claude", "pipeline-state.json"), "utf8"));
    writeFileSync(join(fx.root, ".claude", "pipeline-state.json"), JSON.stringify({ ...state, planApproved: false }));
    assert.equal(Object.hasOwn(run(), "criticHighRisk"), false, "plan not approved");
    writeSignedSpecState(fx.root, "specs/spec.md", C71F_ZONE_SPEC);
    assert.equal(Object.hasOwn(run(), "criticHighRisk"), true, "control: the signed binding selects it");
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("C71 F an Opus Critic dispatch with no declared zone touched is refused with a typed code naming the Spec section", () => {
  const fx = c71fFixture(C71F_NO_ZONE_SPEC);
  try {
    n33bRequiredRecord(fx.root, "C71F-OPUS", fx.candidate);
    for (const model of ["opus", "claude-opus-4-1"]) {
      const error = c71fRefusal(fx, { taskId: "C71F-OPUS", criticModel: model, criticEffort: "xhigh" });
      assert.ok(error instanceof CriticDispatchPreflightError, model);
      assert.equal(error.code, "CDP-CRITIC-HIGH-RISK-NO-ZONE");
      assert.match(error.details.reason, /## Critical zones/u);
      assert.match(error.details.reason, /signed Spec/u);
    }
    assert.equal(c71fRefusal(fx, { taskId: "C71F-OPUS", criticModel: "sonnet", criticEffort: "high" }), null, "control: the normal route is admitted");
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("C71 F a normal Critic dispatch at an effort above its route cell is refused; the high-risk route at xhigh is admitted for a touched zone", () => {
  const fx = c71fFixture(C71F_NO_ZONE_SPEC);
  const zoned = c71fFixture(C71F_ZONE_SPEC);
  try {
    n33bRequiredRecord(fx.root, "C71F-EFF", fx.candidate);
    n33bRequiredRecord(zoned.root, "C71F-EFF-Z", zoned.candidate);
    for (const effort of ["xhigh", "max"]) {
      const error = c71fRefusal(fx, { taskId: "C71F-EFF", criticModel: "sonnet", criticEffort: effort });
      assert.equal(error?.code, "CDP-CRITIC-EFFORT-ABOVE-ROUTE", effort);
      assert.match(error.details.reason, /effort high/u);
    }
    for (const effort of ["low", "medium", "high"]) assert.equal(c71fRefusal(fx, { taskId: "C71F-EFF", criticModel: "sonnet", criticEffort: effort }), null, effort);
    assert.equal(c71fRefusal(zoned, { taskId: "C71F-EFF-Z", criticModel: "opus", criticEffort: "xhigh" }), null, "high risk by a touched signed zone");
  } finally { rmSync(fx.root, { recursive: true, force: true }); rmSync(zoned.root, { recursive: true, force: true }); }
});

test("C71 F the CLI takes --critic-model and --critic-effort and the registered Claude cells are Sonnet/high (normal) and Opus/xhigh (high risk)", () => {
  const parsed = parseCriticDispatchPreflightArgs(["--critic-model", "opus", "--critic-effort", "xhigh"]);
  assert.equal(parsed.criticModel, "opus");
  assert.equal(parsed.criticEffort, "xhigh");
  assert.throws(() => parseCriticDispatchPreflightArgs(["--critic-model"]), (error) => error.code === "CDP-ARGUMENT");
  const duties = loadRunnerProfilesV3Registry().duties;
  assert.deepEqual([duties.critic_normal.claude.selector.value, duties.critic_normal.claude.effort], ["sonnet", "high"]);
  assert.deepEqual([duties.critic_high_risk.claude.selector.value, duties.critic_high_risk.claude.effort], ["opus", "xhigh"]);
  assert.deepEqual([duties.critic_normal.codex.selector.value, duties.critic_normal.codex.effort], ["gpt-6-sol", "medium"], "the Codex cell is unchanged");
  assert.equal(duties.critic_normal.antigravity.state, "unavailable", "the Antigravity cell is unchanged");
});

// C72 W1-D (B5, AC-264): the printed admit request names the Critic tier that follows the signed Spec, so a hand fill never defaults to Opus.
test("C72 W1-D B5 the printed route.modelTier slot names the review tier by default and the high-risk tier only for a touched signed zone", () => {
  const plain = c71fFixture(C71F_NO_ZONE_SPEC);
  const zoned = c71fFixture(C71F_ZONE_SPEC);
  try {
    n33bRequiredRecord(plain.root, "W1D-PLAIN", plain.candidate);
    n33bRequiredRecord(zoned.root, "W1D-ZONE", zoned.candidate);
    const normal = g2069Printed(plain, { taskId: "W1D-PLAIN" }, C71F_CLAUDE).admitRequest.route.modelTier;
    const high = g2069Printed(zoned, { taskId: "W1D-ZONE" }, C71F_CLAUDE).admitRequest.route.modelTier;
    assert.match(normal, /^<FILL route\.modelTier: /u, "still an open slot the caller fills");
    assert.match(normal, /sonnet/u, "the review tier is named");
    assert.doesNotMatch(normal, /opus/u, "never opus without a touched signed zone");
    assert.match(high, /opus/u, "a touched signed zone names the high-risk tier");
  } finally { rmSync(plain.root, { recursive: true, force: true }); rmSync(zoned.root, { recursive: true, force: true }); }
});

test("CLD17-1 packet-ready emits explicit recommendedAgentType and agentTypeGuidance for normal vs high-risk Critic", () => {
  const plain = c71fFixture(C71F_NO_ZONE_SPEC);
  const zoned = c71fFixture(C71F_ZONE_SPEC);
  try {
    n33bRequiredRecord(plain.root, "CLD17-1-PLAIN", plain.candidate);
    n33bRequiredRecord(zoned.root, "CLD17-1-ZONE", zoned.candidate);
    const plainOut = g2069Printed(plain, { taskId: "CLD17-1-PLAIN" }, C71F_CLAUDE);
    assert.equal(plainOut.recommendedAgentType, "critic");
    assert.match(plainOut.agentTypeGuidance, /No signed critical zone touched: dispatch critic/u);
    assert.match(plainOut.agentTypeGuidance, /DISPATCH-CRITIC-HIGH-RISK-NO-ZONE/u);
    const zonedOut = g2069Printed(zoned, { taskId: "CLD17-1-ZONE" }, C71F_CLAUDE);
    assert.equal(zonedOut.recommendedAgentType, "critic-high-risk");
    assert.match(zonedOut.agentTypeGuidance, /Signed critical zone touched: dispatch critic-high-risk\./u);
  } finally { rmSync(plain.root, { recursive: true, force: true }); rmSync(zoned.root, { recursive: true, force: true }); }
});

test("C95-1 Round 1 early range-gap preflight refuses with CDP-CRITIC-RANGE-GAP only when recommendedBase holds lifecycle.json", () => {
  const featureId = "gap-feature", prefix = `specs/${featureId}`, specPath = `${prefix}/spec.md`, manifestPath = `${prefix}/lifecycle.json`, unitPath = `${prefix}/design/critic-review-unit.json`;
  const root = mkdtempSync(join(tmpdir(), "cdp-r1-gap-"));
  try {
    git(root, ["init", "-q", "-b", "main"]);
    mkdirSync(join(root, ".claude"), { recursive: true });
    mkdirSync(join(root, "governance", "guidelines"), { recursive: true });
    mkdirSync(join(root, "governance", "policies"), { recursive: true });
    writeFileSync(join(root, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\ngovernance:\n  guidelines_path: governance/guidelines\n  policies_path: governance/policies\n");
    writeFileSync(join(root, "governance", "guidelines", "review.md"), "Review changed code.\n");
    writeFileSync(join(root, "governance", "policies", "checklist.md"), "- verify\n");
    writeFileSync(join(root, ".gitignore"), "/evidence/\n/scratch/\n");
    commit(root, "base");

    mkdirSync(join(root, prefix, "design"), { recursive: true });
    mkdirSync(join(root, prefix, "evidence"), { recursive: true });
    writeFileSync(join(root, specPath), "# Complete behavior\nAC-1: deliver complete behavior\n");
    writeFileSync(join(root, unitPath), JSON.stringify({ schema: "pipeline.critic-review-unit.v1", kind: "feature-section", purpose: "Deliver behavior", specPath, logicalWorkIds: ["scope-one", "scope-two"], criterionIds: ["AC-1"], deliveryBoundary: { mainRef: git(root, ["symbolic-ref", "HEAD"]) }, singletonRationale: null }));
    const topo = [["prd", "prd.md", true, "mutable", "active"], ["acceptance", "acceptance.md", false, "mutable", "active"], ["result", "result.md", false, "mutable", "active"], ["candidate-evidence", "evidence/seed.json", false, "immutable", "retain"]].map(([klass, rel, authority, mutability, retention]) => {
      const p = `${prefix}/${rel}`;
      writeFileSync(join(root, p), `${klass}\n`);
      return { class: klass, path: p, sha256: sha256(readFileSync(join(root, p))), authority, mutability, retention };
    });
    const manifest = { schema: "pipeline.feature-package.v1", feature: { id: featureId, rigor: 2 }, state: "approved", candidate: null, supersedes: null, artifacts: [
      { class: "spec", path: specPath, sha256: sha256(readFileSync(join(root, specPath))), authority: true, mutability: "mutable", retention: "active" },
      { class: "design", path: unitPath, sha256: sha256(readFileSync(join(root, unitPath))), authority: false, mutability: "immutable", retention: "retain" },
      ...topo,
    ] };
    writeFileSync(join(root, manifestPath), JSON.stringify(manifest));
    commit(root, "introduce feature package");

    mkdirSync(join(root, "architecture", "map"), { recursive: true });
    writeFileSync(join(root, "architecture", "map", "index.md"), "# Map\n");
    const setupCommit = commit(root, "materialize setup");

    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(join(root, "src", "first.mjs"), "export const first = 1;\n");
    const cProd1 = commit(root, "first product commit");

    writeFileSync(join(root, "src", "second.mjs"), "export const second = 2;\n");
    const cProd2 = commit(root, "second product commit");
    const d1 = parentRegisterDiagnostic(root, featureId, cProd2, "r1");

    const gapError = cdpRefusal(() => preflightCriticDispatch({
      root, base: cProd1, candidate: cProd2, specPath, guardrailPaths: [], evidencePaths: [d1.diagnosticPath],
      priorCriticEvidencePath: null,
      courseContext: { featureId, registrationCommit: d1.registration, acceptedReference: null, criterionLocator: null, deltaRequestPath: null },
    }), "CDP-CRITIC-RANGE-GAP");
    assert.equal(gapError.details.recommendedBase, setupCommit);

    const wider = preflightCriticDispatch({
      root, base: setupCommit, candidate: cProd2, specPath, guardrailPaths: [], evidencePaths: [d1.diagnosticPath],
      priorCriticEvidencePath: null,
      courseContext: { featureId, registrationCommit: d1.registration, acceptedReference: null, criterionLocator: null, deltaRequestPath: null },
    });
    assert.equal(wider.status, "packet-ready");

    // Covered pre-base product commit (evidenced dispatch record) is skipped
    mkdirSync(join(root, "evidence"), { recursive: true });
    writeFileSync(join(root, "evidence", "dispatch-record-C95-COVERED.json"), JSON.stringify({
      schema: "pipeline.dispatch-record.v3",
      taskId: "C95-COVERED",
      agentType: "goldfish-implementor",
      model: "flash",
      effort: "high",
      rulesetSha: "a".repeat(40),
      dispatcher: "elephant",
      outcome: "completed",
      commits: [cProd1],
      candidateCommit: cProd1,
      resultSha256: "b".repeat(64),
      log: [{ phase: "implement", toolUseCount: 1 }],
      report: { text: "ok", changedFiles: ["src/first.mjs"] },
      criticRequired: { schema: "pipeline.critic-skip-decision.v1", skip: true, reason: "covered" },
    }));
    const withCoveredPreBase = preflightCriticDispatch({
      root, base: cProd1, candidate: cProd2, specPath, guardrailPaths: [], evidencePaths: [d1.diagnosticPath],
      priorCriticEvidencePath: null,
      courseContext: { featureId, registrationCommit: d1.registration, acceptedReference: null, criterionLocator: null, deltaRequestPath: null },
    });
    assert.equal(withCoveredPreBase.status, "packet-ready");
  } finally { rmSync(root, { recursive: true, force: true }); }

  // Synthetic fixture where lifecycle.json and initial source share the introducing commit: parent lacks lifecycle.json -> no CDP-CRITIC-RANGE-GAP
  const synthFeature = "synth-gap", synthPrefix = `specs/${synthFeature}`, synthSpec = `${synthPrefix}/spec.md`, synthManifest = `${synthPrefix}/lifecycle.json`, synthUnit = `${synthPrefix}/design/critic-review-unit.json`;
  const synthRoot = mkdtempSync(join(tmpdir(), "cdp-r1-synth-"));
  try {
    git(synthRoot, ["init", "-q", "-b", "main"]);
    mkdirSync(join(synthRoot, ".claude"), { recursive: true });
    mkdirSync(join(synthRoot, "governance", "guidelines"), { recursive: true });
    mkdirSync(join(synthRoot, "governance", "policies"), { recursive: true });
    writeFileSync(join(synthRoot, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\ngovernance:\n  guidelines_path: governance/guidelines\n  policies_path: governance/policies\n");
    writeFileSync(join(synthRoot, "governance", "guidelines", "review.md"), "Review changed code.\n");
    writeFileSync(join(synthRoot, "governance", "policies", "checklist.md"), "- verify\n");
    writeFileSync(join(synthRoot, ".gitignore"), "/evidence/\n/scratch/\n");
    commit(synthRoot, "base");

    mkdirSync(join(synthRoot, synthPrefix, "design"), { recursive: true });
    mkdirSync(join(synthRoot, synthPrefix, "evidence"), { recursive: true });
    mkdirSync(join(synthRoot, "src"), { recursive: true });
    writeFileSync(join(synthRoot, "src", "init.mjs"), "export const init = 1;\n");
    writeFileSync(join(synthRoot, synthSpec), "# Complete behavior\nAC-1: deliver complete behavior\n");
    writeFileSync(join(synthRoot, synthUnit), JSON.stringify({ schema: "pipeline.critic-review-unit.v1", kind: "feature-section", purpose: "Deliver behavior", specPath: synthSpec, logicalWorkIds: ["scope-one", "scope-two"], criterionIds: ["AC-1"], deliveryBoundary: { mainRef: git(synthRoot, ["symbolic-ref", "HEAD"]) }, singletonRationale: null }));
    const topo = [["prd", "prd.md", true, "mutable", "active"], ["acceptance", "acceptance.md", false, "mutable", "active"], ["result", "result.md", false, "mutable", "active"], ["candidate-evidence", "evidence/seed.json", false, "immutable", "retain"]].map(([klass, rel, authority, mutability, retention]) => {
      const p = `${synthPrefix}/${rel}`;
      writeFileSync(join(synthRoot, p), `${klass}\n`);
      return { class: klass, path: p, sha256: sha256(readFileSync(join(synthRoot, p))), authority, mutability, retention };
    });
    const manifest = { schema: "pipeline.feature-package.v1", feature: { id: synthFeature, rigor: 2 }, state: "approved", candidate: null, supersedes: null, artifacts: [
      { class: "spec", path: synthSpec, sha256: sha256(readFileSync(join(synthRoot, synthSpec))), authority: true, mutability: "mutable", retention: "active" },
      { class: "design", path: synthUnit, sha256: sha256(readFileSync(join(synthRoot, synthUnit))), authority: false, mutability: "immutable", retention: "retain" },
      ...topo,
    ] };
    writeFileSync(join(synthRoot, synthManifest), JSON.stringify(manifest));
    const genesis = commit(synthRoot, "genesis with initial source");

    writeFileSync(join(synthRoot, "src", "next.mjs"), "export const next = 2;\n");
    const cNext = commit(synthRoot, "next product commit");
    const dSynth = parentRegisterDiagnostic(synthRoot, synthFeature, cNext, "r1");
    const res = preflightCriticDispatch({
      root: synthRoot, base: genesis, candidate: cNext, specPath: synthSpec, guardrailPaths: [], evidencePaths: [dSynth.diagnosticPath],
      priorCriticEvidencePath: null,
      courseContext: { featureId: synthFeature, registrationCommit: dSynth.registration, acceptedReference: null, criterionLocator: null, deltaRequestPath: null },
    });
    assert.equal(res.status, "packet-ready");
  } finally { rmSync(synthRoot, { recursive: true, force: true }); }
});

test("C95-2 --range-gap-backfill CLI parsing, fail-closed preconditions, and v1 admitRequest emission", () => {
  const featureId = "backfill-feat", prefix = `specs/${featureId}`, specPath = `${prefix}/spec.md`, manifestPath = `${prefix}/lifecycle.json`, unitPath = `${prefix}/design/critic-review-unit.json`;
  const root = mkdtempSync(join(tmpdir(), "cdp-backfill-"));
  try {
    git(root, ["init", "-q", "-b", "main"]);
    mkdirSync(join(root, ".claude"), { recursive: true });
    mkdirSync(join(root, "governance", "guidelines"), { recursive: true });
    mkdirSync(join(root, "governance", "policies"), { recursive: true });
    writeFileSync(join(root, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\ngovernance:\n  guidelines_path: governance/guidelines\n  policies_path: governance/policies\n");
    writeFileSync(join(root, "governance", "guidelines", "review.md"), "Review changed code.\n");
    writeFileSync(join(root, "governance", "policies", "checklist.md"), "- verify\n");
    writeFileSync(join(root, ".gitignore"), "/evidence/\n/scratch/\n");
    commit(root, "init");

    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(join(root, "src", "anchor.mjs"), "export const anchor = 0;\n");
    const recommendedBase = commit(root, "anchor before pre-package work");

    writeFileSync(join(root, "src", "pre.mjs"), "export const pre = 1;\n");
    commit(root, "pre-base product commit");

    mkdirSync(join(root, prefix, "design"), { recursive: true });
    mkdirSync(join(root, prefix, "evidence"), { recursive: true });
    writeFileSync(join(root, specPath), "# Backfill behavior\nAC-1: backfill\n");
    writeFileSync(join(root, unitPath), JSON.stringify({ schema: "pipeline.critic-review-unit.v1", kind: "feature-section", purpose: "Backfill", specPath, logicalWorkIds: ["bf-scope-1", "bf-scope-2"], criterionIds: ["AC-1"], deliveryBoundary: { mainRef: git(root, ["symbolic-ref", "HEAD"]) }, singletonRationale: null }));
    const topo = [["prd", "prd.md", true, "mutable", "active"], ["acceptance", "acceptance.md", false, "mutable", "active"], ["result", "result.md", false, "mutable", "active"], ["candidate-evidence", "evidence/seed.json", false, "immutable", "retain"]].map(([klass, rel, authority, mutability, retention]) => {
      const p = `${prefix}/${rel}`;
      writeFileSync(join(root, p), `${klass}\n`);
      return { class: klass, path: p, sha256: sha256(readFileSync(join(root, p))), authority, mutability, retention };
    });
    const manifest = { schema: "pipeline.feature-package.v1", feature: { id: featureId, rigor: 2 }, state: "approved", candidate: null, supersedes: null, artifacts: [
      { class: "spec", path: specPath, sha256: sha256(readFileSync(join(root, specPath))), authority: true, mutability: "mutable", retention: "active" },
      { class: "design", path: unitPath, sha256: sha256(readFileSync(join(root, unitPath))), authority: false, mutability: "immutable", retention: "retain" },
      ...topo,
    ] };
    writeFileSync(join(root, manifestPath), JSON.stringify(manifest));
    const preCommit = commit(root, "introduce package (genesisBase)");

    // Register a retained Critic course starting at preCommit (genesisBase = preCommit)
    writeFileSync(join(root, "src", "main.mjs"), "export const main = 2;\n");
    const cMain = commit(root, "main product commit");
    const dMain = parentRegisterDiagnostic(root, featureId, cMain, "r1");
    const r1 = parentRound(root, {
      featureId, taskId: "TASK-MAIN-1", packetId: "ab".repeat(16),
      base: preCommit, candidate: cMain, registrationCommit: dMain.registration,
      deltaRequestPath: null, diagnosticPath: dMain.diagnosticPath,
      verdict: PARENT_PASS,
    });
    parentWrittenLineage(root, "ab".repeat(16), r1);
    parentCommitPaths(root, r1.lineage.commitPaths, "commit r1 lineage");

    // Produce verify evidence for genesisBase (= preCommit)
    const bfEvidencePath = "evidence/backfill-verify.json";
    writeFileSync(join(root, bfEvidencePath), `${JSON.stringify(verifyValue(preCommit, git(root, ["rev-parse", `${preCommit}^{tree}`])))}\n`);

    // 1. CLI parsing: boolean switch does not eat next flag, skips auto registrationCommit, refuses mixing
    const parsed = parseCriticDispatchPreflightArgs(["--range-gap-backfill", "--root", root, "--base", recommendedBase, "--candidate", preCommit, "--spec", specPath, "--evidence", bfEvidencePath]);
    assert.equal(parsed.rangeGapBackfill, true);
    assert.equal(parsed.root, root);
    assert.equal(parsed.courseContext, undefined);
    for (const conflict of [
      ["--delta-request", "specs/f/d.json"],
      ["--registration-commit", cMain],
      ["--accepted-contract", "specs/f/c.json"],
      ["--criterion-locator", "specs/f/l.json"],
      ["--successor-of", "other-feat"],
      ["--sweep-evidence", "TASK-1"],
    ]) {
      cdpRefusal(() => parseCriticDispatchPreflightArgs(["--range-gap-backfill", "--root", root, "--base", recommendedBase, "--candidate", preCommit, "--spec", specPath, ...conflict]), "CDP-ARGUMENT");
    }

    // 2. Preflight succeeds for recommendedBase..genesisBase without CCA/CGB blocks
    const bfResult = preflightModule.preflightCriticDispatchWithAdmitRequest({
      root, base: recommendedBase, candidate: preCommit, specPath, guardrailPaths: [], evidencePaths: [bfEvidencePath], priorCriticEvidencePath: null, rangeGapBackfill: true,
    }, { env: {} });
    assert.equal(bfResult.status, "packet-ready");
    assert.equal(bfResult.coordinatorOnly.courseAdmission, null);
    assert.deepEqual(bfResult.coordinatorOnly.rangeGapBackfill, {
      schema: "pipeline.critic-range-gap-backfill.v1",
      featureId, genesisBase: preCommit, baseCommit: recommendedBase, candidateCommit: preCommit, headCommit: git(root, ["rev-parse", "HEAD"]),
    });
    assert.equal(bfResult.admitRequest.schema, "pipeline.session-critic-finalization-request.v1");
    assert.equal(bfResult.admitRequest.review.rangeGapBackfill, true);
    assert.equal(Object.hasOwn(bfResult.admitRequest.review, "courseContext"), false);
    assert.equal(Object.hasOwn(bfResult.admitRequest.review, "genericBatchRef"), false);

    // 3. Fail-closed preconditions -> CDP-RANGE-GAP-BACKFILL
    cdpRefusal(() => preflightCriticDispatch({
      root, base: preCommit, candidate: cMain, specPath, guardrailPaths: [], evidencePaths: [dMain.diagnosticPath], rangeGapBackfill: true,
    }), "CDP-RANGE-GAP-BACKFILL");
    const headCommitNow = git(root, ["rev-parse", "HEAD"]);
    writeFileSync(join(root, "evidence", "head-verify.json"), `${JSON.stringify(verifyValue(headCommitNow, git(root, ["rev-parse", `${headCommitNow}^{tree}`])))}\n`);
    cdpRefusal(() => preflightCriticDispatch({
      root, base: cMain, candidate: headCommitNow, specPath, guardrailPaths: [], evidencePaths: ["evidence/head-verify.json"], rangeGapBackfill: true,
    }), "CDP-RANGE-GAP-BACKFILL");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C96-1 --range-gap-backfill accepts descendant HEAD Verify/diagnostic evidence and admits descendant dispatch records", () => {
  const featureId = "backfill-c96", prefix = `specs/${featureId}`, specPath = `${prefix}/spec.md`, manifestPath = `${prefix}/lifecycle.json`, unitPath = `${prefix}/design/critic-review-unit.json`;
  const root = mkdtempSync(join(tmpdir(), "cdp-backfill-c96-"));
  try {
    git(root, ["init", "-q", "-b", "main"]);
    mkdirSync(join(root, ".claude"), { recursive: true });
    mkdirSync(join(root, "governance", "guidelines"), { recursive: true });
    mkdirSync(join(root, "governance", "policies"), { recursive: true });
    writeFileSync(join(root, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\ngovernance:\n  guidelines_path: governance/guidelines\n  policies_path: governance/policies\n");
    writeFileSync(join(root, "governance", "guidelines", "review.md"), "Review changed code.\n");
    writeFileSync(join(root, "governance", "policies", "checklist.md"), "- verify\n");
    writeFileSync(join(root, ".gitignore"), "/evidence/\n/scratch/\n");
    commit(root, "init");

    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(join(root, "src", "anchor.mjs"), "export const anchor = 0;\n");
    const recommendedBase = commit(root, "anchor before pre-package work");

    writeFileSync(join(root, "src", "pre.mjs"), "export const pre = 1;\n");
    commit(root, "pre-base product commit");

    mkdirSync(join(root, prefix, "design"), { recursive: true });
    mkdirSync(join(root, prefix, "evidence"), { recursive: true });
    writeFileSync(join(root, specPath), "# Backfill C96 behavior\nAC-1: backfill\n");
    writeFileSync(join(root, unitPath), JSON.stringify({ schema: "pipeline.critic-review-unit.v1", kind: "feature-section", purpose: "Backfill", specPath, logicalWorkIds: ["bf-c96-1", "bf-c96-2"], criterionIds: ["AC-1"], deliveryBoundary: { mainRef: git(root, ["symbolic-ref", "HEAD"]) }, singletonRationale: null }));
    const topo = [["prd", "prd.md", true, "mutable", "active"], ["acceptance", "acceptance.md", false, "mutable", "active"], ["result", "result.md", false, "mutable", "active"], ["candidate-evidence", "evidence/seed.json", false, "immutable", "retain"]].map(([klass, rel, authority, mutability, retention]) => {
      const p = `${prefix}/${rel}`;
      writeFileSync(join(root, p), `${klass}\n`);
      return { class: klass, path: p, sha256: sha256(readFileSync(join(root, p))), authority, mutability, retention };
    });
    const manifest = { schema: "pipeline.feature-package.v1", feature: { id: featureId, rigor: 2 }, state: "approved", candidate: null, supersedes: null, artifacts: [
      { class: "spec", path: specPath, sha256: sha256(readFileSync(join(root, specPath))), authority: true, mutability: "mutable", retention: "active" },
      { class: "design", path: unitPath, sha256: sha256(readFileSync(join(root, unitPath))), authority: false, mutability: "immutable", retention: "retain" },
      ...topo,
    ] };
    writeFileSync(join(root, manifestPath), JSON.stringify(manifest));
    const genesisBase = commit(root, "introduce package (genesisBase)");

    writeFileSync(join(root, "src", "main.mjs"), "export const main = 2;\n");
    const cMain = commit(root, "main product commit");
    const dMain = parentRegisterDiagnostic(root, featureId, cMain, "r1");
    const r1 = parentRound(root, {
      featureId, taskId: "TASK-C96-MAIN", packetId: "cd".repeat(16),
      base: genesisBase, candidate: cMain, registrationCommit: dMain.registration,
      deltaRequestPath: null, diagnosticPath: dMain.diagnosticPath,
      verdict: PARENT_PASS,
    });
    parentWrittenLineage(root, "cd".repeat(16), r1);
    parentCommitPaths(root, r1.lineage.commitPaths, "commit r1 lineage");

    const recMain = {
      schema: "pipeline.dispatch-record.v3", taskId: "TASK-C96-MAIN", agentType: "default", model: "gpt-5.6-luna", effort: "medium",
      rulesetSha: "a".repeat(40), dispatcher: "elephant", outcome: "completed", commits: [cMain], candidateCommit: cMain,
      resultSha256: "a".repeat(64), log: [{ phase: "implement", toolUseCount: 1 }], report: { text: "done", changedFiles: ["src/main.mjs"] },
      criticRequired: { schema: "pipeline.critic-required-decision.v1", trigger: { schema: "pipeline.critic-trigger-input.v1", rigorLevel: 2, riskClass: "medium", riskFlag: false, diff: { mechanical: false, architecture: true, guardrails: false, security: false } }, appliedRow: "T1" },
    };
    writeFileSync(join(root, "evidence", "dispatch-record-TASK-C96-MAIN.json"), JSON.stringify(recMain));

    const headCommit = git(root, ["rev-parse", "HEAD"]);
    const headTree = git(root, ["rev-parse", `${headCommit}^{tree}`]);
    const headVerifyPath = "evidence/head-verify-c96.json";
    writeFileSync(join(root, headVerifyPath), `${JSON.stringify(verifyValue(headCommit, headTree))}\n`);

    // 1. Backfill accepts HEAD-bound Verify evidence and admits TASK-C96-MAIN from genesisBase..HEAD
    const bfVerifyRes = preflightModule.preflightCriticDispatchWithAdmitRequest({
      root, base: recommendedBase, candidate: genesisBase, specPath, guardrailPaths: [], evidencePaths: [headVerifyPath], priorCriticEvidencePath: null, rangeGapBackfill: true, taskId: "TASK-C96-MAIN",
    }, { env: {} });
    assert.equal(bfVerifyRes.status, "packet-ready");
    assert.equal(bfVerifyRes.coordinatorOnly.rangeGapBackfill.headCommit, headCommit);
    assert.equal(bfVerifyRes.evidence[0].candidate.commit, headCommit);
    assert.deepEqual(bfVerifyRes.reviewAdmission, { taskId: "TASK-C96-MAIN", mode: "descendant" });
    assert.equal(bfVerifyRes.admitRequest.taskId, "TASK-C96-MAIN");

    // 2. Backfill also accepts descendant Critic diagnostic evidence (bound to cMain)
    const bfDiagRes = preflightCriticDispatch({
      root, base: recommendedBase, candidate: genesisBase, specPath, guardrailPaths: [], evidencePaths: [dMain.diagnosticPath], priorCriticEvidencePath: null, rangeGapBackfill: true, taskId: "TASK-C96-MAIN",
    });
    assert.equal(bfDiagRes.status, "packet-ready");
    assert.equal(bfDiagRes.evidence[0].candidate.commit, cMain);

    // 3. Rejects evidence bound to an earlier commit before candidate (recommendedBase) even in backfill mode
    const staleVerifyPath = "evidence/stale-verify-c96.json";
    writeFileSync(join(root, staleVerifyPath), `${JSON.stringify(verifyValue(recommendedBase, git(root, ["rev-parse", `${recommendedBase}^{tree}`])))}\n`);
    cdpRefusal(() => preflightCriticDispatch({
      root, base: recommendedBase, candidate: genesisBase, specPath, guardrailPaths: [], evidencePaths: [staleVerifyPath], rangeGapBackfill: true,
    }), "CDP-EVIDENCE-BINDING");

    // 4. Rejects descendant HEAD evidence when rangeGapBackfill is false
    cdpRefusal(() => preflightCriticDispatch({
      root, base: recommendedBase, candidate: genesisBase, specPath, guardrailPaths: [], evidencePaths: [headVerifyPath], rangeGapBackfill: false,
    }), "CDP-EVIDENCE-BINDING");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C99-B2 Round 1 range-gap preflight recommends prdCommit for pre-lifecycle.json contract commit and succeeds on rerun", () => {
  const featureId = "c99-pre-lc-gap", prefix = `specs/${featureId}`, specPath = `${prefix}/spec.md`, manifestPath = `${prefix}/lifecycle.json`, unitPath = `${prefix}/design/critic-review-unit.json`;
  const root = mkdtempSync(join(tmpdir(), "cdp-c99-b2-"));
  try {
    git(root, ["init", "-q", "-b", "main"]);
    mkdirSync(join(root, ".claude"), { recursive: true });
    mkdirSync(join(root, "governance", "guidelines"), { recursive: true });
    mkdirSync(join(root, "governance", "policies"), { recursive: true });
    writeFileSync(join(root, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\ngovernance:\n  guidelines_path: governance/guidelines\n  policies_path: governance/policies\n");
    writeFileSync(join(root, "governance", "guidelines", "review.md"), "Review changed code.\n");
    writeFileSync(join(root, "governance", "policies", "checklist.md"), "- verify\n");
    writeFileSync(join(root, ".gitignore"), "/evidence/\n/scratch/\n");
    commit(root, "base");

    mkdirSync(join(root, prefix), { recursive: true });
    writeFileSync(join(root, `${prefix}/prd.md`), "# PRD\n");
    writeFileSync(join(root, specPath), "# Complete behavior\nAC-1: deliver complete behavior\n");
    const prdCommit = commit(root, "commit prd and spec");

    mkdirSync(join(root, "docs", "contracts"), { recursive: true });
    writeFileSync(join(root, "docs", "contracts", "mod.md"), "# Module contract\n");
    commit(root, "commit contract before lifecycle.json");

    mkdirSync(join(root, prefix, "design"), { recursive: true });
    mkdirSync(join(root, prefix, "evidence"), { recursive: true });
    writeFileSync(join(root, unitPath), JSON.stringify({ schema: "pipeline.critic-review-unit.v1", kind: "feature-section", purpose: "Deliver behavior", specPath, logicalWorkIds: ["scope-one", "scope-two"], criterionIds: ["AC-1"], deliveryBoundary: { mainRef: git(root, ["symbolic-ref", "HEAD"]) }, singletonRationale: null }));
    const topo = [["prd", "prd.md", true, "mutable", "active"], ["acceptance", "acceptance.md", false, "mutable", "active"], ["result", "result.md", false, "mutable", "active"], ["candidate-evidence", "evidence/seed.json", false, "immutable", "retain"]].map(([klass, rel, authority, mutability, retention]) => {
      const p = `${prefix}/${rel}`;
      if (rel !== "prd.md") writeFileSync(join(root, p), `${klass}\n`);
      return { class: klass, path: p, sha256: sha256(readFileSync(join(root, p))), authority, mutability, retention };
    });
    const manifest = { schema: "pipeline.feature-package.v1", feature: { id: featureId, rigor: 2 }, state: "approved", candidate: null, supersedes: null, artifacts: [
      { class: "spec", path: specPath, sha256: sha256(readFileSync(join(root, specPath))), authority: true, mutability: "mutable", retention: "active" },
      { class: "design", path: unitPath, sha256: sha256(readFileSync(join(root, unitPath))), authority: false, mutability: "immutable", retention: "retain" },
      ...topo,
    ] };
    writeFileSync(join(root, manifestPath), JSON.stringify(manifest));
    const lifecycleCommit = commit(root, "introduce lifecycle.json");

    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(join(root, "src", "impl.mjs"), "export const impl = 1;\n");
    const cImpl = commit(root, "product commit");
    const d1 = parentRegisterDiagnostic(root, featureId, cImpl, "r1");

    const gapError = cdpRefusal(() => preflightCriticDispatch({
      root, base: lifecycleCommit, candidate: cImpl, specPath, guardrailPaths: [], evidencePaths: [d1.diagnosticPath],
      priorCriticEvidencePath: null,
      courseContext: { featureId, registrationCommit: d1.registration, acceptedReference: null, criterionLocator: null, deltaRequestPath: null },
    }), "CDP-CRITIC-RANGE-GAP");
    assert.equal(gapError.details.recommendedBase, prdCommit);

    const wider = preflightCriticDispatch({
      root, base: prdCommit, candidate: cImpl, specPath, guardrailPaths: [], evidencePaths: [d1.diagnosticPath],
      priorCriticEvidencePath: null,
      courseContext: { featureId, registrationCommit: d1.registration, acceptedReference: null, criterionLocator: null, deltaRequestPath: null },
    });
    assert.equal(wider.status, "packet-ready");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C100-1: preflightCriticDispatchWithAdmitRequest auto-resolves mini-direct-<featureId> with covered prior dispatch records and leaves unresolved when unattested Goldfish commit is in range", () => {
  const featureId = "mini-c100", prefix = `specs/${featureId}`, specPath = `${prefix}/spec.md`, manifestPath = `${prefix}/lifecycle.json`;
  const root = mkdtempSync(join(tmpdir(), "cdp-c100-1-"));
  try {
    git(root, ["init", "-q", "-b", "main"]);
    mkdirSync(join(root, ".claude"), { recursive: true });
    mkdirSync(join(root, "project"), { recursive: true });
    mkdirSync(join(root, "governance", "guidelines"), { recursive: true });
    mkdirSync(join(root, "governance", "policies"), { recursive: true });
    mkdirSync(join(root, "src"), { recursive: true });
    mkdirSync(join(root, "evidence"), { recursive: true });
    mkdirSync(join(root, prefix, "evidence"), { recursive: true });
    writeFileSync(join(root, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\ngovernance:\n  guidelines_path: governance/guidelines\n  policies_path: governance/policies\n");
    writeFileSync(join(root, "governance", "guidelines", "review.md"), "Review changed code.\n");
    writeFileSync(join(root, "governance", "policies", "checklist.md"), "- verify\n");
    writeFileSync(join(root, ".gitignore"), "/evidence/\n/scratch/\n");
    commit(root, "base");

    writeFileSync(join(root, "src", "prior.mjs"), "export const prior = 1;\n");
    git(root, ["add", "src/prior.mjs"]);
    git(root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "feat(prior): prior slice\n\nDispatch: PRIOR-1 (goldfish)\nAI-Assisted: true"]);
    const priorCommit = git(root, ["rev-parse", "HEAD"]);
    const priorText = "prior done";
    writeFileSync(join(root, "evidence", "dispatch-record-PRIOR-1.json"), JSON.stringify({
      schema: "pipeline.dispatch-record.v4",
      taskId: "PRIOR-1",
      agentType: "goldfish-implementor",
      model: "claude-sonnet-5",
      effort: "medium",
      rulesetSha: "0.7.0",
      dispatcher: "Elephant",
      runner: "claude",
      candidateCommit: priorCommit,
      resultSha256: sha256(Buffer.from(priorText, "utf8")),
      outcome: "completed",
      outcomeClassification: { schema: "pipeline.dispatch-outcome-classification.v1", kind: "authored-commit" },
      commits: [priorCommit],
      log: [{ phase: "implement", toolUseCount: 1 }],
      report: { text: priorText, changedFiles: ["src/prior.mjs"] },
      criticSkip: {
        schema: "pipeline.critic-skip-decision.v1",
        trigger: { schema: "pipeline.critic-trigger-input.v1", rigorLevel: 0, riskClass: "low", riskFlag: false, diff: { mechanical: false, architecture: false, guardrails: false, security: false } },
        appliedRow: "T5",
      },
    }));

    const prdPath = `${prefix}/prd.md`;
    writeFileSync(join(root, prdPath), "# PRD\n");
    writeFileSync(join(root, specPath), "# Spec\n\n- AC-1: deliver mini-direct\n");
    const base = commit(root, "commit prd and spec");

    mkdirSync(join(root, prefix, "design"), { recursive: true });
    writeFileSync(join(root, `${prefix}/design/critic-review-unit.json`), JSON.stringify({
      schema: "pipeline.critic-review-unit.v1",
      kind: "feature-section",
      purpose: "Deliver mini direct multi-feature Critic",
      specPath,
      logicalWorkIds: ["scope-one", "scope-two"],
      criterionIds: ["AC-1"],
      deliveryBoundary: { mainRef: git(root, ["symbolic-ref", "HEAD"]) },
      singletonRationale: null,
    }));
    const state = {
      schema: "pipeline.state.v0",
      planApproved: true,
      planSubmission: { schema: "pipeline.plan-submission.v2", featureId, profile: "mini", planPath: prdPath, specPath },
      activeFeature: { id: featureId, planPath: prdPath, phase: "implementation" },
    };
    writeFileSync(join(root, "project", "pipeline-state.json"), `${JSON.stringify(state, null, 2)}\n`);
    const approvalBytes = Buffer.from(`${JSON.stringify({ schema: "pipeline.mini-plan-approval-record.v1", featureId, manifestPath, submission: state.planSubmission, approval: { schema: "pipeline.plan-approval.v9" } }, null, 2)}\n`, "utf8");
    const approvalSha = sha256(approvalBytes);
    const approvalPath = `${prefix}/evidence/mini-plan-approval-${approvalSha}.json`;
    writeFileSync(join(root, approvalPath), approvalBytes);
    const topo = [["acceptance", "acceptance.md", false, "mutable", "active"], ["result", "result.md", false, "mutable", "active"]].map(([klass, rel, authority, mutability, retention]) => {
      const p = `${prefix}/${rel}`;
      writeFileSync(join(root, p), `${klass}\n`);
      return { class: klass, path: p, sha256: sha256(readFileSync(join(root, p))), authority, mutability, retention };
    });
    writeFileSync(join(root, manifestPath), JSON.stringify({
      schema: "pipeline.feature-package.v1",
      feature: { id: featureId, rigor: 1 },
      state: "approved",
      candidate: null,
      supersedes: null,
      artifacts: [
        { class: "spec", path: specPath, sha256: sha256(readFileSync(join(root, specPath))), authority: true, mutability: "mutable", retention: "active" },
        { class: "design", path: `${prefix}/design/critic-review-unit.json`, sha256: sha256(readFileSync(join(root, `${prefix}/design/critic-review-unit.json`))), authority: false, mutability: "immutable", retention: "retain" },
        { class: "prd", path: prdPath, sha256: sha256(readFileSync(join(root, prdPath))), authority: true, mutability: "mutable", retention: "active" },
        ...topo,
        { class: "candidate-evidence", path: approvalPath, sha256: approvalSha, authority: false, mutability: "immutable", retention: "retain" },
      ],
    }));
    commit(root, "register mini feature");

    writeFileSync(join(root, "src", "feature.mjs"), "export const feature = 1;\n");
    git(root, ["add", "src/feature.mjs"]);
    git(root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "feat(mini): direct commit\n\nDispatch: stage-0 (elephant)\nAI-Assisted: true"]);
    const cImpl = git(root, ["rev-parse", "HEAD"]);
    const d1 = parentRegisterDiagnostic(root, featureId, cImpl, "r1");

    const ready = preflightModule.preflightCriticDispatchWithAdmitRequest({
      root, base, candidate: cImpl, specPath, guardrailPaths: [], evidencePaths: [d1.diagnosticPath], priorCriticEvidencePath: null,
      courseContext: { featureId, registrationCommit: d1.registration, acceptedReference: null, criterionLocator: null, deltaRequestPath: null },
    }, { env: {} });
    assert.equal(ready.status, "packet-ready", JSON.stringify(ready));
    assert.equal(ready.admitRequest.taskId, `mini-direct-${featureId}`);
    assert.equal(ready.taskIdResolution, undefined);

    writeFileSync(join(root, "src", "ghost.mjs"), "export const ghost = 1;\n");
    git(root, ["add", "src/ghost.mjs"]);
    git(root, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "feat(mini): unattested goldfish\n\nDispatch: GHOST-1 (goldfish)\nAI-Assisted: true"]);
    const cGhost = git(root, ["rev-parse", "HEAD"]);
    const dGhost = parentRegisterDiagnostic(root, featureId, cGhost, "r1b");

    assert.equal(resolveMiniDirectTaskId(root, { baseCommit: base, candidateCommit: cGhost }), null);
    cdpRefusal(() => preflightModule.preflightCriticDispatchWithAdmitRequest({
      root, base, candidate: cGhost, specPath, guardrailPaths: [], evidencePaths: [dGhost.diagnosticPath], priorCriticEvidencePath: null,
      courseContext: { featureId, registrationCommit: dGhost.registration, acceptedReference: null, criterionLocator: null, deltaRequestPath: null },
    }, { env: {} }), "CDP-INPUTS-MISSING");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C102-W1 (Claude M1 + Codex P1 #1): batch evidence validation collects all failing evidence errors into allErrors, ready preflight surfaces verifyEvidenceStatus & verifyAdvisory, and critic.md consolidates duplicate-invariant findings", () => {
  const fx = fixture();
  try {
    writeFileSync(join(fx.root, "evidence", "bad-json.json"), "{not json");
    writeFileSync(join(fx.root, "evidence", "stale.json"), `${JSON.stringify(verifyValue(fx.base, git(fx.root, ["rev-parse", `${fx.base}^{tree}`])))}\n`);
    let batchedError = null;
    assert.throws(
      () => preflightCriticDispatch(input(fx, { evidencePaths: ["evidence/bad-json.json", "evidence/stale.json"] })),
      (error) => { batchedError = error; return error instanceof CriticDispatchPreflightError; },
    );
    assert.equal(batchedError.code, "CDP-EVIDENCE-JSON");
    assert.equal(Array.isArray(batchedError.details?.allErrors), true);
    assert.equal(batchedError.details.allErrors.length, 2);
    assert.deepEqual(
      batchedError.details.allErrors.map((entry) => ({ code: entry.code, path: entry.path })),
      [
        { code: "CDP-EVIDENCE-JSON", path: "evidence/bad-json.json" },
        { code: "CDP-EVIDENCE-BINDING", path: "evidence/stale.json" },
      ],
    );
    assert.match(batchedError.message, /evidence\/stale\.json/u);
    assert.match(batchedError.details.reason, /evidence\/bad-json\.json/u);
    assert.match(batchedError.details.reason, /evidence\/stale\.json/u);
    const refusalPayload = JSON.parse(criticDispatchPreflightRefusalLine(batchedError));
    assert.equal(refusalPayload.allErrors.length, 2);

    // Single error stays backwards-compatible (no allErrors field).
    let singleError = null;
    assert.throws(
      () => preflightCriticDispatch(input(fx, { evidencePaths: ["evidence/stale.json"] })),
      (error) => { singleError = error; return error instanceof CriticDispatchPreflightError; },
    );
    assert.equal(singleError.code, "CDP-EVIDENCE-BINDING");
    assert.equal(singleError.details, null);

    // Ready preflight with pipeline.verify-evidence.v0 reports candidate-verify-present.
    const withVerify = preflightModule.preflightCriticDispatchWithAdmitRequest(input(fx), { env: {} });
    assert.equal(withVerify.status, "packet-ready");
    assert.equal(withVerify.verifyEvidenceStatus, "candidate-verify-present");
    assert.equal(withVerify.verifyAdvisory, undefined);

    // Ready preflight with diagnostic-only evidence on a full round reports diagnostic-only-full-verify-pending + verifyAdvisory.
    const logPath = "evidence/diag.log";
    const diagPath = "evidence/diag.json";
    const logText = `command: node --test\nlabel: diag\nexitCode: 0\nhead: ${fx.candidate}\ntree: ${fx.tree}\ndirty: false\n--- stdout ---\nok\n--- stderr ---\n\n`;
    writeFileSync(join(fx.root, logPath), logText);
    const diagDoc = {
      schema: "pipeline.critic-diagnostic-evidence.v1",
      producer: "critic-diagnostic-evidence",
      assurance: "captured-process-output-not-host-attested",
      candidate: { commit: fx.candidate, tree: fx.tree },
      spec: { path: "specs/spec.md", sha256: sha256(readFileSync(join(fx.root, "specs", "spec.md"))) },
      guardrails: [
        { path: ".claude/pipeline.yaml", sha256: sha256(readFileSync(join(fx.root, ".claude", "pipeline.yaml"))) },
        { path: "governance/guidelines/review.md", sha256: sha256(readFileSync(join(fx.root, "governance", "guidelines", "review.md"))) },
        { path: "governance/policies/checklist.md", sha256: sha256(readFileSync(join(fx.root, "governance", "policies", "checklist.md"))) },
      ],
      fullVerify: { status: "not-run", evidence: null },
      targeted: { label: "diag", status: "passed", exitCode: 0, log: { path: logPath, sha256: sha256(Buffer.from(logText, "utf8")) } },
      pending: ["full-verify"],
    };
    writeFileSync(join(fx.root, diagPath), `${JSON.stringify(diagDoc, null, 2)}\n`);
    const diagOnly = preflightModule.preflightCriticDispatchWithAdmitRequest(input(fx, { evidencePaths: [diagPath] }), { env: {} });
    assert.equal(diagOnly.status, "packet-ready");
    assert.equal(diagOnly.verifyEvidenceStatus, "diagnostic-only-full-verify-pending");
    assert.match(diagOnly.verifyAdvisory, /verify-evidence-producer\.mjs --mode critic/u);

    const criticAgent = readFileSync(fileURLToPath(new URL("../agents/critic.md", import.meta.url)), "utf8");
    assert.match(criticAgent, /consolidate.*same root invariant/iu);

    // C102-W3-CRITIC-VERIFY-GATE: hard preflight gate CDP-VERIFY-EVIDENCE-REQUIRED on feature/epic R1 + --allow-missing-verify bypass.
    // (a) feature profile R1 diagnostic-only refused CDP-VERIFY-EVIDENCE-REQUIRED (library + CLI) while preflightCriticDispatch stays untouched.
    writeFileSync(join(fx.root, ".claude", "pipeline-state.json"), JSON.stringify({
      schema: "pipeline.state.v0",
      planSubmission: { schema: "pipeline.plan-submission.v2", profile: "feature", specPath: "specs/spec.md" },
    }));
    assert.equal(preflightCriticDispatch(input(fx, { evidencePaths: [diagPath] })).status, "packet-ready");
    let gateErr = null;
    assert.throws(
      () => preflightModule.preflightCriticDispatchWithAdmitRequest(input(fx, { evidencePaths: [diagPath] }), { env: {} }),
      (error) => { gateErr = error; return error instanceof CriticDispatchPreflightError; },
    );
    assert.equal(gateErr.code, "CDP-VERIFY-EVIDENCE-REQUIRED");
    assert.equal(gateErr.details.profile, "feature");
    assert.equal(gateErr.details.candidateCommit, fx.candidate);
    assert.equal(gateErr.details.verifyEvidenceStatus, "diagnostic-only-full-verify-pending");
    assert.equal(gateErr.details.allowMissingVerifyFlag, "--allow-missing-verify");
    assert.match(gateErr.details.repair, /verify-evidence-producer\.mjs --root <root> --mode critic/u);
    assert.match(gateErr.details.repair, /--allow-missing-verify/u);
    const cliGateRefusal = spawnSync(process.execPath, [
      fileURLToPath(new URL("./critic-dispatch-preflight.mjs", import.meta.url)),
      "--root", fx.root, "--base", fx.base, "--candidate", fx.candidate, "--spec", "specs/spec.md", "--evidence", diagPath,
    ], { encoding: "utf8" });
    assert.equal(cliGateRefusal.status, 1);
    const cliGatePayload = JSON.parse(cliGateRefusal.stderr.trim());
    assert.equal(cliGatePayload.code, "CDP-VERIFY-EVIDENCE-REQUIRED");
    assert.equal(cliGatePayload.profile, "feature");
    assert.equal(cliGatePayload.allowMissingVerifyFlag, "--allow-missing-verify");
    assert.match(cliGatePayload.repair, /verify-evidence-producer\.mjs/u);

    // (b) epic profile R1 diagnostic-only refused CDP-VERIFY-EVIDENCE-REQUIRED.
    writeFileSync(join(fx.root, ".claude", "pipeline-state.json"), JSON.stringify({
      schema: "pipeline.state.v0",
      planSubmission: { schema: "pipeline.plan-submission.v2", profile: "epic", specPath: "specs/spec.md" },
    }));
    cdpRefusal(() => preflightModule.preflightCriticDispatchWithAdmitRequest(input(fx, { evidencePaths: [diagPath] }), { env: {} }), "CDP-VERIFY-EVIDENCE-REQUIRED");

    // (c) feature profile R1 with passing verify-evidence.v0 admitted candidate-verify-present.
    writeFileSync(join(fx.root, ".claude", "pipeline-state.json"), JSON.stringify({
      schema: "pipeline.state.v0",
      planSubmission: { schema: "pipeline.plan-submission.v2", profile: "feature", specPath: "specs/spec.md" },
    }));
    const featWithVerify = preflightModule.preflightCriticDispatchWithAdmitRequest(input(fx), { env: {} });
    assert.equal(featWithVerify.status, "packet-ready");
    assert.equal(featWithVerify.verifyEvidenceStatus, "candidate-verify-present");
    assert.equal(featWithVerify.verifyAdvisory, undefined);

    // (d) feature profile R1 with critic-diagnostic carrying validated fullVerify.status === 'passed' admitted candidate-verify-present.
    const fullVerifyPath = "evidence/full-verify.json";
    const fullVerifyBytes = `${JSON.stringify(verifyValue(fx.candidate, fx.tree))}\n`;
    writeFileSync(join(fx.root, fullVerifyPath), fullVerifyBytes);
    const diagWithFullPath = "evidence/diag-with-full.json";
    writeFileSync(join(fx.root, diagWithFullPath), `${JSON.stringify({
      ...diagDoc,
      fullVerify: { status: "passed", evidence: { path: fullVerifyPath, sha256: sha256(Buffer.from(fullVerifyBytes, "utf8")) } },
      pending: [],
    }, null, 2)}\n`);
    const featWithDiagFull = preflightModule.preflightCriticDispatchWithAdmitRequest(input(fx, { evidencePaths: [diagWithFullPath] }), { env: {} });
    assert.equal(featWithDiagFull.status, "packet-ready");
    assert.equal(featWithDiagFull.verifyEvidenceStatus, "candidate-verify-present");
    assert.equal(featWithDiagFull.verifyAdvisory, undefined);

    // (e) feature profile R1 with failing verify-evidence.v0 (exitCode: 1) refused CDP-VERIFY-EVIDENCE-REQUIRED.
    const failedVerifyPath = "evidence/verify-failed.json";
    writeFileSync(join(fx.root, failedVerifyPath), `${JSON.stringify(verifyValue(fx.candidate, fx.tree, 1))}\n`);
    cdpRefusal(() => preflightModule.preflightCriticDispatchWithAdmitRequest(input(fx, { evidencePaths: [failedVerifyPath] }), { env: {} }), "CDP-VERIFY-EVIDENCE-REQUIRED");

    // (f) feature profile R1 diagnostic-only with --allow-missing-verify admitted with verifyGateBypassed: true + verifyAdvisory.
    const cliBypass = spawnSync(process.execPath, [
      fileURLToPath(new URL("./critic-dispatch-preflight.mjs", import.meta.url)),
      "--root", fx.root, "--base", fx.base, "--candidate", fx.candidate, "--spec", "specs/spec.md", "--evidence", diagPath, "--allow-missing-verify",
    ], { encoding: "utf8" });
    assert.equal(cliBypass.status, 0, cliBypass.stderr);
    const cliBypassPayload = JSON.parse(cliBypass.stdout.trim());
    assert.equal(cliBypassPayload.status, "packet-ready");
    assert.equal(cliBypassPayload.verifyEvidenceStatus, "diagnostic-only-full-verify-pending");
    assert.equal(cliBypassPayload.verifyGateBypassed, true);
    assert.match(cliBypassPayload.verifyAdvisory, /Bypassed Full Verify preflight gate with --allow-missing-verify/u);

    // (g) mini profile R1 diagnostic-only without --allow-missing-verify admitted with verifyAdvisory and verifyGateBypassed: undefined.
    writeFileSync(join(fx.root, ".claude", "pipeline-state.json"), JSON.stringify({
      schema: "pipeline.state.v0",
      planSubmission: { schema: "pipeline.plan-submission.v2", profile: "mini", specPath: "specs/spec.md" },
    }));
    const miniDiagOnly = preflightModule.preflightCriticDispatchWithAdmitRequest(input(fx, { evidencePaths: [diagPath] }), { env: {} });
    assert.equal(miniDiagOnly.status, "packet-ready");
    assert.equal(miniDiagOnly.verifyEvidenceStatus, "diagnostic-only-full-verify-pending");
    assert.equal(miniDiagOnly.verifyGateBypassed, undefined);
    assert.match(miniDiagOnly.verifyAdvisory, /verify-evidence-producer\.mjs --mode critic/u);

    // (j) --sweep-evidence + --allow-missing-verify refused CDP-ARGUMENT.
    cdpRefusal(() => parseCriticDispatchPreflightArgs(["--root", fx.root, "--sweep-evidence", "TASK-1", "--allow-missing-verify"]), "CDP-ARGUMENT");

    // (h), (i), (k) Round 2 delta, --range-gap-backfill, and cross-feature state isolation on a feature package.
    const courseFx = parentLineageFixture({ afterRound: 2 });
    try {
      // (h) feature profile Round 2+ delta (courseAdmission.round === 3, fallbackFull: false) diagnostic-only admitted without blocker.
      writeFileSync(join(courseFx.root, ".claude", "pipeline-state.json"), JSON.stringify({
        schema: "pipeline.state.v0",
        activeFeature: { id: courseFx.featureId, planPath: `specs/${courseFx.featureId}/prd.md`, phase: "implementation" },
        planSubmission: { schema: "pipeline.plan-submission.v2", featureId: courseFx.featureId, profile: "feature", specPath: courseFx.specPath },
      }));
      const c3 = courseFx.correct("fix3");
      const d3 = parentRegisterDiagnostic(courseFx.root, courseFx.featureId, c3, "r3");
      const q3 = parentDeltaRequest(courseFx.root, ["fix-r3"]);
      const r3Delta = preflightModule.preflightCriticDispatchWithAdmitRequest({
        root: courseFx.root, base: courseFx.c2, candidate: c3, specPath: courseFx.specPath, guardrailPaths: [], evidencePaths: [d3.diagnosticPath],
        priorCriticEvidencePath: null, correctionInputBindings: parentBindings(courseFx.root, courseFx.c2, c3),
        courseContext: { featureId: courseFx.featureId, registrationCommit: q3.registration, acceptedReference: null, criterionLocator: null, deltaRequestPath: q3.added.deltaRequestPath },
      }, { env: {} });
      assert.equal(r3Delta.status, "packet-ready");
      assert.equal(r3Delta.coordinatorOnly.courseAdmission.round, 3);
      assert.equal(r3Delta.verifyEvidenceStatus, "diagnostic-only-full-verify-pending");
      assert.equal(r3Delta.verifyGateBypassed, undefined);

      // (k) cross-feature state (planSubmission.featureId !== featureId) does not leak another feature's profile.
      writeFileSync(join(courseFx.root, ".claude", "pipeline-state.json"), JSON.stringify({
        schema: "pipeline.state.v0",
        activeFeature: { id: "other-feature", planPath: "specs/other-feature/prd.md", phase: "implementation" },
        planSubmission: { schema: "pipeline.plan-submission.v2", featureId: "other-feature", profile: "feature", specPath: "specs/other-feature/spec.md" },
      }));
      const leaked = cdpSupport.featureProfileFromState(JSON.parse(readFileSync(join(courseFx.root, ".claude", "pipeline-state.json"), "utf8")), {
        featureId: courseFx.featureId, specPath: courseFx.specPath,
      });
      assert.equal(leaked, null);
    } finally { rmSync(courseFx.root, { recursive: true, force: true }); }

    // (i) feature profile with --range-gap-backfill exempt from blocker even with diagnostic-only evidence.
    const bfRoot = mkdtempSync(join(tmpdir(), "cdp-bf-verify-gate-"));
    try {
      const bfFeat = "bf-gate", bfPrefix = `specs/${bfFeat}`, bfSpec = `${bfPrefix}/spec.md`, bfManifest = `${bfPrefix}/lifecycle.json`, bfUnit = `${bfPrefix}/design/critic-review-unit.json`;
      git(bfRoot, ["init", "-q", "-b", "main"]);
      mkdirSync(join(bfRoot, ".claude"), { recursive: true });
      mkdirSync(join(bfRoot, "governance", "guidelines"), { recursive: true });
      mkdirSync(join(bfRoot, "governance", "policies"), { recursive: true });
      writeFileSync(join(bfRoot, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\ngovernance:\n  guidelines_path: governance/guidelines\n  policies_path: governance/policies\n");
      writeFileSync(join(bfRoot, "governance", "guidelines", "review.md"), "Review changed code.\n");
      writeFileSync(join(bfRoot, "governance", "policies", "checklist.md"), "- verify\n");
      writeFileSync(join(bfRoot, ".gitignore"), "/evidence/\n/scratch/\n");
      commit(bfRoot, "init");
      mkdirSync(join(bfRoot, "src"), { recursive: true });
      writeFileSync(join(bfRoot, "src", "anchor.mjs"), "export const anchor = 0;\n");
      const bfBase = commit(bfRoot, "anchor");
      mkdirSync(join(bfRoot, bfPrefix, "design"), { recursive: true });
      mkdirSync(join(bfRoot, bfPrefix, "evidence"), { recursive: true });
      writeFileSync(join(bfRoot, bfSpec), "# BF\nAC-1: bf\n");
      writeFileSync(join(bfRoot, bfUnit), JSON.stringify({ schema: "pipeline.critic-review-unit.v1", kind: "feature-section", purpose: "BF", specPath: bfSpec, logicalWorkIds: ["s1", "s2"], criterionIds: ["AC-1"], deliveryBoundary: { mainRef: git(bfRoot, ["symbolic-ref", "HEAD"]) }, singletonRationale: null }));
      const bfTopo = [["prd", "prd.md", true, "mutable", "active"], ["acceptance", "acceptance.md", false, "mutable", "active"], ["result", "result.md", false, "mutable", "active"], ["candidate-evidence", "evidence/seed.json", false, "immutable", "retain"]].map(([klass, rel, authority, mutability, retention]) => {
        const p = `${bfPrefix}/${rel}`;
        writeFileSync(join(bfRoot, p), `${klass}\n`);
        return { class: klass, path: p, sha256: sha256(readFileSync(join(bfRoot, p))), authority, mutability, retention };
      });
      writeFileSync(join(bfRoot, bfManifest), JSON.stringify({ schema: "pipeline.feature-package.v1", feature: { id: bfFeat, rigor: 2 }, state: "approved", candidate: null, supersedes: null, artifacts: [
        { class: "spec", path: bfSpec, sha256: sha256(readFileSync(join(bfRoot, bfSpec))), authority: true, mutability: "mutable", retention: "active" },
        { class: "design", path: bfUnit, sha256: sha256(readFileSync(join(bfRoot, bfUnit))), authority: false, mutability: "immutable", retention: "retain" },
        ...bfTopo,
      ] }));
      const bfGenesis = commit(bfRoot, "genesis");
      writeFileSync(join(bfRoot, "src", "main.mjs"), "export const main = 1;\n");
      const bfCand = commit(bfRoot, "main");
      const dMain = parentRegisterDiagnostic(bfRoot, bfFeat, bfCand, "r1");
      const r1 = parentRound(bfRoot, { featureId: bfFeat, taskId: "BF-TASK-1", packetId: "cd".repeat(16), base: bfGenesis, candidate: bfCand, registrationCommit: dMain.registration, deltaRequestPath: null, diagnosticPath: dMain.diagnosticPath, verdict: PARENT_PASS });
      parentWrittenLineage(bfRoot, "cd".repeat(16), r1);
      parentCommitPaths(bfRoot, r1.lineage.commitPaths, "commit r1 lineage");
      writeFileSync(join(bfRoot, ".claude", "pipeline-state.json"), JSON.stringify({
        schema: "pipeline.state.v0",
        activeFeature: { id: bfFeat, planPath: `specs/${bfFeat}/prd.md`, phase: "implementation" },
        planSubmission: { schema: "pipeline.plan-submission.v2", featureId: bfFeat, profile: "feature", specPath: bfSpec },
      }));
      const headNow = git(bfRoot, ["rev-parse", "HEAD"]);
      const bfDiagPath = `${bfPrefix}/evidence/diag-head.json`;
      const bfLogPath = `${bfPrefix}/evidence/diag-head.log`;
      const produced = produceCriticDiagnostic({ root: bfRoot, candidate: headNow, specPath: bfSpec, guardrailPaths: [], command: [process.execPath, "-e", "process.exit(0)"], logPath: bfLogPath });
      writeFileSync(join(bfRoot, bfDiagPath), JSON.stringify(produced));
      const bfReady = preflightModule.preflightCriticDispatchWithAdmitRequest({
        root: bfRoot, base: bfBase, candidate: bfGenesis, specPath: bfSpec, guardrailPaths: [], evidencePaths: [bfDiagPath], priorCriticEvidencePath: null, rangeGapBackfill: true,
      }, { env: {} });
      assert.equal(bfReady.status, "packet-ready");
      assert.equal(bfReady.verifyEvidenceStatus, "diagnostic-only-full-verify-pending");
      assert.equal(bfReady.verifyGateBypassed, undefined);
    } finally { rmSync(bfRoot, { recursive: true, force: true }); }
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("C107-M1: CDP-VERIFY-EVIDENCE-REQUIRED repair names register-feature-package.mjs --add-verify-evidence and evidence-only commit before --evidence", () => {
  const err = (() => {
    try {
      cdpSupport.assertFullVerifyBeforeCritic({
        verifyStatus: { verifyEvidenceStatus: "diagnostic-only-full-verify-pending" },
        courseAdmission: { round: 1 },
        profile: "feature",
        featureId: "feat-c107",
        candidateCommit: "a".repeat(40),
        allowMissingVerify: false,
      });
    } catch (error) { return error; }
    return null;
  })();
  assert.ok(err !== null && err.code === "CDP-VERIFY-EVIDENCE-REQUIRED");
  assert.match(err.details.repair, /register-feature-package\.mjs/u);
  assert.match(err.details.repair, /--add-verify-evidence/u);
  assert.match(err.details.repair, /evidence-only commit/iu);
  assert.match(err.details.repair, /--allow-missing-verify/u);
  assert.doesNotMatch(err.details.repair, /use that commit as the candidate/iu);
});

test("C107-W2: Round 1 CDP-EVIDENCE-REQUIRED Sentence 1 prints --base <candidate> --commit <candidate> while non-Round-1/delta prints --base <base>", () => {
  const fx = wp8PackageFixture();
  try {
    const sha12 = fx.candidate.slice(0, 12);
    const r1 = cdpRefusal(() => preflightCriticDispatch(input(fx, { specPath: "specs/pkg/spec.md", evidencePaths: [], priorCriticEvidencePath: null })), "CDP-EVIDENCE-REQUIRED");
    const r1Cmd = `node \${PIPELINE_PLUGIN_ROOT}/scripts/verify-evidence-producer.mjs --root <root> --mode critic --base ${fx.candidate} --commit ${fx.candidate} --out specs/pkg/evidence/critic-verify-${sha12}.json`;
    assert.ok(r1.details.reason.startsWith(`Run this one command: ${r1Cmd}`), r1.details.reason);
    const withPrior = cdpRefusal(() => preflightCriticDispatch(input(fx, { specPath: "specs/pkg/spec.md", evidencePaths: [], priorCriticEvidencePath: "evidence/prior-critic.json" })), "CDP-EVIDENCE-REQUIRED");
    const deltaCmd = `node \${PIPELINE_PLUGIN_ROOT}/scripts/verify-evidence-producer.mjs --root <root> --mode critic --base ${fx.base} --commit ${fx.candidate} --out specs/pkg/evidence/critic-verify-${sha12}.json`;
    assert.ok(withPrior.details.reason.startsWith(`Run this one command: ${deltaCmd}`), withPrior.details.reason);
    assert.match(r1.details.reason, /CCA-DETERMINISTIC-UNAVAILABLE/u);
    assert.match(r1.details.reason, /prepare-dispatch\.mjs critic-round prepare --root <root> --auto --label <label> -- <check>/u);
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

registerTestCaseCompletion({cases: completionCases, fd: 3, maxBytes: 32768});
