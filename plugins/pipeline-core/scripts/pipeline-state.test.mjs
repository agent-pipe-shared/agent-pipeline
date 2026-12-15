// SPDX-License-Identifier: SUL-1.0
/**
 * Focused coverage for the push threat-model resolution CB-1a introduced
 * (`resolvePushThreatModelArtifact`, `materialize-push-threat-model`).
 * See evidence/cb-1a-measurement.md for the measurement this responds to.
 *
 * There is exactly ONE resolution path -- `project/push-threat-model.md` --
 * deliberately not configurable (see the comment above
 * `PUSH_THREAT_MODEL_DEFAULT_PATH` in `pipeline-state.mjs`), so there is no
 * "configured path" scenario left to cover here.
 *
 * Deliberately narrow otherwise: `critical-human-proof-gate.test.mjs`
 * already covers the rest of `approve-push`'s behaviour end to end (replay
 * refused, policy-kind refusal, etc.).
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

import { createCriticalActionApprovalRequest, criticalActionSubjectSha256 } from "../lib/critical-action-approval-request.mjs";
import { sha256CanonicalJson } from "../lib/plan-spec-state-v2.mjs";
import { PLAN_AUTHORITY_PRD_FRAMING_CODE, PO_ACK_APPLY_CONFIRMATION_TOKEN, SCHEMA_ID, continuityLockPath, criticalProofRefusalHint, externalPathIsOutsideRoot, resolvePoRebindRunner, run, statePath, statePhaseProjectionMarker } from "./pipeline-state.mjs";
import { INTAKE_STAGING_DIRNAME, classifyOnboardingContinuity, inactiveLifecycleTransitionTimestamp } from "../lib/onboarding-continuity.mjs";
import {
  PLAN_AUTHORITY_PROMOTION_SUBCOMMAND,
  PLAN_AUTHORITY_STAGING_CODE,
} from "../lib/plan-authority-staging-guard.mjs";
import { ONBOARDING_SUBCOMMANDS } from "./project-onboarding-v3.mjs";
import { isSanctionedLifecycleCommand } from "../hooks/guard-lifecycle-ready.mjs";
import { checkVerifyContractConfigured } from "./push-gate-satisfiability.mjs";
import { fixtureAdoption } from "./architecture-adoption-test-fixture.mjs";
import { designWorkflowAdvisorQuestionSha256 } from "../lib/design-workflow-package.mjs";
import { designReadinessReportSha256 } from "../lib/design-readiness-host-evidence.mjs";
import { createAdvisoryAttemptTrail } from "../lib/advisory-attempt-trail.mjs";
import { createDesignReviewReceipt } from "../lib/design-review-receipt.mjs";import { readRuntimeNextAction } from "../lib/runtime-handover-projection.mjs";
import { nativeContractFixtureParent, prepareApprovedItemCourseFixture } from "../lib/test-item-approved-course-fixture.mjs";
import { prepareAdoptionAuthority } from "../lib/architecture-adoption-authority.mjs";
import { inspectArchitectureEntryReadiness, summarizePlanningDecisionApplicability } from "../lib/architecture-entry-readiness.mjs";
import { materializeArchitectureDesignFixture } from "../lib/architecture-design-test-fixture.mjs";

function prepareCalibrationArchitectureFixture(root, calibrationBytes = null) {
  // The adopted profile binds project/pipeline.json; a calibration committed after adoption is profile drift, so a
  // caller that commits a calibration passes the same bytes here and the adoption is taken over them.
  if (calibrationBytes !== null) {
    mkdirSync(join(root, "project"), { recursive: true });
    writeFileSync(join(root, "project", "pipeline.json"), calibrationBytes);
  }
  // Sanctioned design-package materialization (measured map, fitness model and baseline for this fixture repository,
  // a resolvable decision source and a real approved-scoped adoption). The deferred adoption this fixture used to
  // apply is answered with ARCHITECTURE-ADOPTION-MIGRATION-REQUIRED since D162 S3.
  materializeArchitectureDesignFixture({ rootDir: root, planPath: "specs/unit/prd_unit.md", sourcePath: "src/change.mjs", decisionRef: "TEST-K156", by: "Synthetic fixture PO" });
  const readiness = inspectArchitectureEntryReadiness({ rootDir: root, taskScope: "specs/unit/prd_unit.md" });
  assert.equal(readiness.status, "ready", readiness.code);
}

const candidate = { commit: "a".repeat(40), tree: "b".repeat(40) };
const planSha256 = createHash("sha256").update("plan").digest("hex");
const specSha256 = createHash("sha256").update("spec").digest("hex");
const now = "2026-08-08T18:40:00.000Z";

function mktempProjectDir() {
  const root = mkdtempSync(join(tmpdir(), "cb-1a-fixture-"));
  // A disposable fixture can live inside the source checkout's TMPDIR. Its
  // own Git root keeps the private handover projection scoped to this project
  // rather than accidentally inheriting the enclosing source repository.
  const initialized = spawnSync("git", ["init", "-q", "-b", "main", root], { encoding: "utf8" });
  assert.equal(initialized.status, 0, initialized.stderr);
  return root;
}

function freshFixture() {
  const root = mktempProjectDir();
  mkdirSync(join(root, "project"), { recursive: true });
  writeFileSync(join(root, "project", "critical-human-proof.json"), JSON.stringify({ schema: "pipeline.critical-human-proof-policy.v1", requiredKinds: ["push", "deploy", "publication"] }));
  writeFileSync(join(root, "project", "pipeline-state.json"), JSON.stringify({
    schema: "pipeline.state.v0", planApproved: true,
    activeFeature: { id: "sprint-nova-epic", planPath: "specs/sprint-nova-epic/prd.md", phase: "implementation" },
    planApproval: { poGateAuthority: { planSha256, specSha256 } },
  }, null, 2));
  const deps = { dir: root, now: () => now, gitHead: () => ({ ok: true, commit: candidate.commit }), gitCandidate: () => ({ ok: true, ...candidate }) };
  return { root, deps };
}

function capturedStderr(fn) {
  const original = console.error;
  const lines = [];
  console.error = (...args) => { lines.push(args.join(" ")); };
  try {
    const result = fn();
    return { result, lines };
  } finally {
    console.error = original;
  }
}

// D206 (restated cases, same intent): a signature approval no longer lives in the tracked state file but in the private
// store under the git common directory, so the recorded approval is read through the one shared overlay every gate uses.
// Falls back to the tracked state unchanged when the overlay does not exist, so the cases keep their meaning on any build.
async function approvalReadThroughStore(root) {
  const authorization = await import("../lib/critical-action-authorization.mjs");
  const tracked = JSON.parse(readFileSync(join(root, "project", "pipeline-state.json"), "utf8"));
  return typeof authorization.withPrivateCriticalApprovals === "function" ? authorization.withPrivateCriticalApprovals(tracked, root) : tracked;
}

function approvePushAttempt(root, deps, pushTarget = { remote: "origin", destination: "refs/heads/main" }) {
  return capturedStderr(() => run(["approve-push", "--by", "PO", "--remote", pushTarget.remote, "--destination", pushTarget.destination,
    "--proof-request", join(root, "missing-request.json"), "--proof-authority", join(root, "missing-authority.json"), "--proof", join(root, "missing-proof.json")], deps));
}

// AC-1/AC-2/AC-6: a fixture project that is not this repository and has no
// sprint directory, and has never had any environment variable naming a
// path, still ends up with a resolvable artifact -- via the materializing
// command the refusal itself names -- and then completes a REAL signed
// approval end to end, binding the exact bytes materialize-push-threat-model
// wrote.
{
  const { root, deps } = freshFixture();
  assert.equal(existsSync(join(root, "specs")), false, "fixture must have no sprint directory");
  assert.equal(process.env.PIPELINE_PUSH_THREAT_MODEL_PATH, undefined, "no environment variable governs this route (Correction 1)");

  const beforeMaterialize = approvePushAttempt(root, deps);
  assert.equal(beforeMaterialize.result, 2);
  assert.ok(beforeMaterialize.lines.some((line) => line.includes("CRITICAL-PROOF-BOUND-ARTIFACT-UNAVAILABLE")),
    "before materializing, the refusal must name the missing-artifact code");
  assert.ok(beforeMaterialize.lines.some((line) => line.includes("materialize-push-threat-model")),
    "AC-3b: the refusal must name the exact command that creates the artifact");

  assert.equal(run(["materialize-push-threat-model"], deps), 0);
  const materializedPath = join(root, "project", "push-threat-model.md");
  assert.ok(existsSync(materializedPath), "materialize-push-threat-model must create project/push-threat-model.md");
  const materializedBytes = readFileSync(materializedPath);

  const afterMaterialize = approvePushAttempt(root, deps);
  assert.ok(!afterMaterialize.lines.some((line) => line.includes("CRITICAL-PROOF-BOUND-ARTIFACT-UNAVAILABLE")),
    "AC-6: after materializing, the artifact resolves -- the refusal is no longer the artifact-unavailable one");
  // Candidate 29 (Codex run 3, T3): for a push the refusal names both valid forms, the three external paths or exactly the
  // three scratch mirror paths of this repository, never a mix.
  assert.ok(afterMaterialize.lines.some((line) => /CRITICAL-PROOF-EXTERNAL-PATH\); external proof was not consumed\. The three proof paths are one set, never mixed: either all three external paths .* or all three of this repository's scratch mirror, exactly: --proof-request \S*scratch\/\S+ --proof-authority \S*scratch\/\S+ --proof \S*scratch\/\S+\. Cause: unreadable\. A proof path does not exist or cannot be resolved\. Repair: wait until the signing step has written the file, or correct the path to the one it printed\.$/u.test(line)),
    // C67 TB2 restatement, same intent (the attempt carries no signed proof files yet, so the named trigger is unreadable): the refusal still ends in the scratch-mirror form, now followed by its typed cause and the one repair for it, so the end anchor moves behind that sentence.
    `a refused proof path names its cause and both valid forms: ${afterMaterialize.lines.join(" ")}`);

  // End-to-end: a real signed approval, over the artifact exactly as materialized.
  const external = mktempProjectDir();
  const pushTarget = { remote: "origin", destination: "refs/heads/main" };
  const expectedThreatModel = { path: "project/push-threat-model.md", sha256: createHash("sha256").update(materializedBytes).digest("hex") };
  const subjectSha256 = criticalActionSubjectSha256({ kind: "push", candidate, subject: { sourceCommit: candidate.commit, ...pushTarget, threatModel: expectedThreatModel } });
  const request = createCriticalActionApprovalRequest({ candidate, featureId: "sprint-nova-epic", planBytes: Buffer.from("plan"), specBytes: Buffer.from("spec"), action: { kind: "push", subjectSha256, expiresAt: "2026-08-08T18:50:00.000Z" } });
  const keys = generateKeyPairSync("ed25519");
  const publicKey = keys.publicKey.export({ format: "pem", type: "spki" }).toString();
  const authority = { keyReference: "test-key", publicKeySha256: createHash("sha256").update(publicKey).digest("hex") };
  const proof = { schema: "pipeline.po-approval-proof.v1", intentSha256: request.approvalIntent.sha256, keyReference: "test-key", publicKey, signatureBase64: sign(null, Buffer.from(request.approvalIntent.sha256), keys.privateKey).toString("base64") };
  const requestPath = join(external, "request.json");
  const authorityPath = join(external, "authority.json");
  const proofPath = join(external, "proof.json");
  writeFileSync(requestPath, JSON.stringify(request));
  writeFileSync(authorityPath, JSON.stringify(authority));
  writeFileSync(proofPath, JSON.stringify(proof));

  const approved = run(["approve-push", "--by", "PO", "--remote", pushTarget.remote, "--destination", pushTarget.destination,
    "--proof-request", requestPath, "--proof-authority", authorityPath, "--proof", proofPath], deps);
  assert.equal(approved, 0, "AC-1/AC-6: the materialized artifact is fully bindable end to end, no sprint directory involved");
  const state = await approvalReadThroughStore(root);
  assert.deepEqual(state.pushApproval.lastApproved.threatModel, expectedThreatModel);
}

// C70 Z (T1 S3; ADR-0056 addendum 2026-11-28, AC-264 closest, Spec unchanged): `approve-push --merged-feature <id>` consumes the ONE merged acceptance-and-push proof the close committed to the feature's evidence and records
// forCommit = the accepted candidate A, deliveryTip = HEAD (H), the signed acceptance and the follow-up rule: the record the push readers (authorizeRecordedPush) rebuild.
{
  const { createMergedAcceptanceRequest } = await import("../lib/close-acceptance-record.mjs");
  const { authorizeRecordedPush } = await import("../lib/critical-action-authorization.mjs");
  const root = mktempProjectDir();
  const gitAt = (...args) => spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
  gitAt("config", "user.email", "po@example.invalid"); gitAt("config", "user.name", "PO");
  const keys = generateKeyPairSync("ed25519");
  const publicKey = keys.publicKey.export({ format: "pem", type: "spki" }).toString();
  const authority = { keyReference: "test-key", publicKeySha256: createHash("sha256").update(publicKey).digest("hex") };
  mkdirSync(join(root, "project"), { recursive: true }); mkdirSync(join(root, "specs/nova-merged/evidence"), { recursive: true });
  writeFileSync(join(root, "project", "critical-human-proof.json"), JSON.stringify({ schema: "pipeline.critical-human-proof-policy.v3", requiredKinds: ["push"], waivedKinds: [], trustAnchors: [authority] }));
  writeFileSync(join(root, "specs/nova-merged/prd.md"), "# PRD\n"); writeFileSync(join(root, "specs/nova-merged/spec.md"), "# Spec\n");
  const setup = { dir: root, now: () => now };
  assert.equal(run(["materialize-push-threat-model"], setup), 0);
  gitAt("add", "-A"); gitAt("commit", "-q", "-m", "accepted candidate");
  const A = gitAt("rev-parse", "HEAD").stdout.trim(); const treeA = gitAt("rev-parse", "HEAD^{tree}").stdout.trim();
  const sha = (path) => createHash("sha256").update(readFileSync(join(root, path))).digest("hex");
  const threatModel = { path: "project/push-threat-model.md", sha256: sha("project/push-threat-model.md") };
  const request = createMergedAcceptanceRequest({ featureId: "nova-merged", candidate: { commit: A, tree: treeA }, planSha256: sha("specs/nova-merged/prd.md"), specSha256: sha("specs/nova-merged/spec.md"), remote: "origin", destination: "refs/heads/main", threatModel, expiresAt: "2026-08-08T20:00:00.000Z", language: "en",
    acceptance: { openChecks: ["a manual check of the sign-in screen", "any manual or real-device check of the product, which this close does not run"], startedNote: null, verified: "the close ran the candidate Verify before asking and it passed",
      criteria: { specSha256: sha("specs/nova-merged/spec.md"), ids: ["AC-1"], rows: [{ id: "AC-1", text: "WHEN a user signs in, the system SHALL show the dashboard." }] }, start: { path: "README.md", sha256: "8".repeat(64) } } });
  const proof = { schema: "pipeline.po-approval-proof.v1", intentSha256: request.approvalIntent.sha256, keyReference: "test-key", publicKey, signatureBase64: sign(null, Buffer.from(request.approvalIntent.sha256), keys.privateKey).toString("base64") };
  writeFileSync(join(root, "specs/nova-merged/evidence/acceptance-signature-request.json"), JSON.stringify(request)); writeFileSync(join(root, "specs/nova-merged/evidence/acceptance-signature-proof.json"), JSON.stringify(proof));
  gitAt("add", "-A"); gitAt("commit", "-q", "-m", "chore(close): close feature nova-merged");
  const H = gitAt("rev-parse", "HEAD").stdout.trim(); const treeH = gitAt("rev-parse", "HEAD^{tree}").stdout.trim();
  writeFileSync(join(root, "project", "pipeline-state.json"), JSON.stringify({ schema: "pipeline.state.v0", closedFeatures: [{ id: "nova-merged", planPath: "specs/nova-merged/prd.md", forCommit: A, closedAt: "2026-08-08T17:00:00.000Z" }] }, null, 2));
  const deps = { dir: root, now: () => now, gitHead: () => ({ ok: true, commit: H }), gitCandidate: () => ({ ok: true, commit: H, tree: treeH }) };
  const merged = ["approve-push", "--by", "PO", "--remote", "origin", "--destination", "refs/heads/main", "--merged-feature", "nova-merged"];

  const elsewhere = capturedStderr(() => run(["approve-push", "--by", "PO", "--remote", "origin", "--destination", "refs/heads/other", "--merged-feature", "nova-merged"], deps));
  assert.equal(elsewhere.result, 2); assert.ok(elsewhere.lines.some((line) => line.includes("MERGED-PUSH-BINDING-MISMATCH")), elsewhere.lines.join(" "));
  const unknown = capturedStderr(() => run(["approve-push", "--by", "PO", "--remote", "origin", "--destination", "refs/heads/main", "--merged-feature", "other-feature"], deps));
  assert.equal(unknown.result, 2); assert.ok(unknown.lines.some((line) => line.includes("MERGED-PUSH-REQUEST-UNREADABLE")), unknown.lines.join(" "));
  assert.equal(await approvalReadThroughStore(root).then((state) => state.pushApproval?.lastApproved ?? null), null, "a refused merged approval records nothing");

  assert.equal(run(merged, deps), 0, "the merged proof is consumed once and approves the push");
  const stored = (await approvalReadThroughStore(root)).pushApproval.lastApproved;
  assert.deepEqual({ forCommit: stored.forCommit, deliveryTip: stored.deliveryTip, remote: stored.remote, destination: stored.destination, followUp: stored.followUp, threatModel: stored.threatModel }, { forCommit: A, deliveryTip: H, remote: "origin", destination: "refs/heads/main", followUp: { rule: "close-own-paths.v1", featureId: "nova-merged", maxCommits: 3 }, threatModel });
  assert.equal(stored.acceptance.featureId, "nova-merged"); assert.equal(stored.criticalProof.intentSha256, request.approvalIntent.sha256);
  const read = authorizeRecordedPush({ projectDir: root, state: { ...(await approvalReadThroughStore(root)) }, candidate: { commit: H, tree: treeH }, remote: "origin", destination: "refs/heads/main", now: "2026-08-08T18:45:00.000Z", remoteTip: null });
  assert.notEqual(read.code, "PUSH-PROOF-SUBJECT-MISMATCH", JSON.stringify(read)); assert.notEqual(read.code, "PUSH-PROOF-INTENT-MISMATCH", JSON.stringify(read)); assert.notEqual(read.code, "PUSH-PROOF-NOT-CONSUMED", JSON.stringify(read));
  assert.equal(read.authorized === true || read.followUp?.code === "ACCEPTED-FOLLOWUP-FINAL-VERIFICATION", true, `the push reader accepts what approve-push wrote: ${JSON.stringify(read)}`);
  assert.equal(run(merged, deps), 0, "the same proof for the identical request is already recorded, nothing changes");
  const expired = capturedStderr(() => run(merged, { ...deps, now: () => "2026-08-08T21:00:00.000Z" }));
  assert.equal(expired.result, 2); assert.ok(expired.lines.some((line) => line.includes("MERGED-PUSH-EXPIRED")), `past the signed expiry the merged proof approves nothing: ${expired.lines.join(" ")}`);
}

// PUSHORDER-1. `gates.push_approval: chat` (ADR-0056) is the route for a human
// without key management, and until 2026-08-09 no consumer project could take it:
// `verifyCriticalHumanProof` consulted the policy file's `requiredKinds` BEFORE the
// operator's stand-down, so a project with no `project/critical-human-proof.json`
// -- which is every fresh consumer, the file being gate-strength protected with no
// materializer -- was refused with CRITICAL-PROOF-POLICY-KIND-REQUIRED. The refusal
// demanded the project declare push as proof-requiring in exactly the configuration
// where its operator had committed the opposite. Found by measuring the push gate's
// satisfying path end to end; nothing covered this code at all.
{
  const root = mktempProjectDir();
  const gitAt = (...args) => spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
  gitAt("init", "-q", "-b", "main");
  gitAt("config", "user.email", "po@example.invalid");
  gitAt("config", "user.name", "PO");
  mkdirSync(join(root, "project"), { recursive: true });
  writeFileSync(join(root, "project", "pipeline-state.json"), JSON.stringify({
    schema: "pipeline.state.v0", planApproved: true,
    activeFeature: { id: "sprint-nova-epic", planPath: "specs/sprint-nova-epic/prd.md", phase: "implementation" },
    planApproval: { poGateAuthority: { planSha256, specSha256 } },
  }, null, 2));
  // Deliberately NO project/critical-human-proof.json: the fresh-consumer shape.
  assert.equal(existsSync(join(root, "project", "critical-human-proof.json")), false);
  writeFileSync(join(root, "pipeline.user.yaml"), "schema: pipeline.user.v3\ngates:\n  push_approval: chat\n");
  const deps = { dir: root, now: () => now, gitHead: () => ({ ok: true, commit: candidate.commit }), gitCandidate: () => ({ ok: true, ...candidate }) };
  assert.equal(run(["materialize-push-threat-model"], deps), 0);
  gitAt("add", "-A");
  gitAt("commit", "-q", "-m", "chat approval mode");
  // AGY-CHATADAPTER-1's live-subprocess test below spawns the REAL script, which
  // resolves `head.commit` via the real `git rev-parse HEAD` in `root` -- not the
  // injected `deps.gitHead` above. `pendingPushChallenge.forCommit` has to match
  // whichever commit resolves the confirming call reaches, so both the in-process
  // `run()` calls and the live subprocess must agree on one real value.
  const realHeadCommit = gitAt("rev-parse", "HEAD").stdout.trim();
  deps.gitHead = () => ({ ok: true, commit: realHeadCommit });
  deps.gitCandidate = () => ({ ok: true, commit: realHeadCommit, tree: candidate.tree });

  // 1. Calling approve-push generates a challenge token and exits 1 -- there is
  // no `--challenge` flag any more (AGY-CHATADAPTER-1): confirming is done by
  // re-running this exact command from an attended terminal, never by an argv value.
  const initialAttempt = capturedStderr(() => run(["approve-push", "--by", "PO", "--remote", "origin", "--destination", "refs/heads/main"], deps));
  assert.equal(initialAttempt.result, 1, `initial attempt must prompt for challenge: ${initialAttempt.lines.join(" ")}`);
  assert.ok(initialAttempt.lines.some((line) => line.includes("PO-CHALLENGE")));
  const intermediate = JSON.parse(readFileSync(join(root, "project", "pipeline-state.json"), "utf8"));
  assert.ok(intermediate.pendingPushChallenge?.code, "challenge code must be recorded in state");
  assert.equal(intermediate.updatedAt, now, "active state mutations continue to advance updatedAt");
  const challengeCode = intermediate.pendingPushChallenge.code;

  // AGY-CHATADAPTER-1 (the actual security proof, confirmed vulnerability closed):
  // a single automated actor re-running the EXACT SAME confirming call, with no
  // attended terminal on fd 0, must NOT be able to complete the ceremony -- even
  // though it already knows the correct code (it printed it in step 1 above).
  // `deps` here carries no `isattyFn` override, so `isAttendedTerminal()` falls
  // through to the real `process.stdin.isTTY`, which is falsy for this test
  // process too -- exactly the property an agent's own tool-calling harness has.
  const unattendedRetry = capturedStderr(() => run(["approve-push", "--by", "PO", "--remote", "origin", "--destination", "refs/heads/main"], deps));
  assert.equal(unattendedRetry.result, 1, `a non-attended retry must be refused, not silently succeed: ${unattendedRetry.lines.join(" ")}`);
  assert.ok(unattendedRetry.lines.some((line) => line.includes("CHAT-GATE-NOT-ATTENDED")),
    `the refusal must name the not-attended code: ${unattendedRetry.lines.join(" ")}`);
  const stillPending = JSON.parse(readFileSync(join(root, "project", "pipeline-state.json"), "utf8"));
  assert.equal(stillPending.pushApproval, undefined, "an unattended retry must not record an approval");

  // A live, real-process proof of the same property (no injected seam at all): the
  // actual `pipeline-state.mjs` CLI, spawned as a genuinely separate process with a
  // plain (non-TTY) piped stdin -- exactly the shape an agent's Bash tool call has --
  // fed the CORRECT code on stdin and still refused, because the gate checks
  // TTY-ness before it ever reads anything.
  const scriptPath = fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url));
  const livePipedAttempt = spawnSync(process.execPath, [scriptPath, "approve-push", "--by", "PO", "--remote", "origin", "--destination", "refs/heads/main"],
    { cwd: root, encoding: "utf8", input: `${challengeCode}\n`, env: { ...process.env, CLAUDE_PROJECT_DIR: root } });
  assert.notEqual(livePipedAttempt.status, 0, `a real piped-stdin process must be refused: ${livePipedAttempt.stderr}`);
  assert.ok(livePipedAttempt.stderr.includes("CHAT-GATE-NOT-ATTENDED"),
    `the live refusal must name the not-attended code: ${livePipedAttempt.stderr}`);

  // 2. A genuinely attended confirming call (simulated via the injectable seam,
  // matching this file family's own dependency-injection convention) succeeds.
  const attendedDeps = { ...deps, isattyFn: () => true, readLineFn: () => challengeCode };
  const chatApproval = capturedStderr(() => run(["approve-push", "--by", "PO", "--remote", "origin", "--destination", "refs/heads/main"], attendedDeps));
  assert.equal(chatApproval.result, 0, `chat mode must be reachable from an attended terminal: ${chatApproval.lines.join(" ")}`);
  const recorded = JSON.parse(readFileSync(join(root, "project", "pipeline-state.json"), "utf8"));
  // The record has to say on its face that no proof backed it -- guard-push refuses
  // an approval recorded under a different policy than the one now in force.
  assert.equal(recorded.pushApproval.lastApproved.criticalProofWaiver.kind, "push");
  assert.equal(recorded.pushApproval.lastApproved.criticalProofWaiver.mode, "chat");
  assert.equal(recorded.updatedAt, now, "active push approval continues to advance updatedAt");
  assert.equal(recorded.pendingPushChallenge, undefined, "challenge must be cleared on approval");

  // An attended call that types the WRONG value must still be refused, and must
  // not consume/clear the pending challenge (the human gets to retry).
  writeFileSync(join(root, "project", "pipeline-state.json"), JSON.stringify({
    ...recorded, pushApproval: undefined,
    pendingPushChallenge: { code: "PO-ABCD", forCommit: realHeadCommit, remote: "origin", destination: "refs/heads/main", expiresAt: new Date(Date.now() + 600000).toISOString() },
  }));
  const wrongTypedValue = capturedStderr(() => run(["approve-push", "--by", "PO", "--remote", "origin", "--destination", "refs/heads/main"],
    { ...deps, isattyFn: () => true, readLineFn: () => "PO-WRONG" }));
  assert.equal(wrongTypedValue.result, 1, `a mismatched typed value must be refused: ${wrongTypedValue.lines.join(" ")}`);
  assert.ok(wrongTypedValue.lines.some((line) => line.includes("CHAT-GATE-CONFIRMATION-MISMATCH")));

  // The other half of the ordering: with the stand-down absent, `signature` is the
  // default and the six-flag ceremony is still demanded. Moving the waiver check
  // ahead of `requiredKinds` must not have turned "no policy" into "no gate".
  writeFileSync(join(root, "pipeline.user.yaml"), "schema: pipeline.user.v3\ngates:\n  push_approval: signature\n");
  gitAt("add", "-A");
  gitAt("commit", "-q", "-m", "signature approval mode");
  const signatureApproval = approvePushAttempt(root, deps);
  assert.equal(signatureApproval.result, 2, "signature mode must still refuse an unproven approval");
  assert.ok(signatureApproval.lines.some((line) => line.includes("CRITICAL-PROOF-POLICY-KIND-REQUIRED")),
    `the requiredKinds gate must survive for every non-waived kind: ${signatureApproval.lines.join(" ")}`);
}

// A push audit mutation must not replace the timestamp of a verified inactive
// lifecycle transition. Exercise both the chat challenge write and approval
// write for close and discard states, plus a stale timestamp with a forged
// approval-shaped object that must not qualify for preservation.
for (const kind of ["closed", "discarded"]) {
  const root = mkdtempSync(join(nativeContractFixtureParent(), `post-close-push-${kind}-`));
  try {
    const gitAt = (...args) => spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
    gitAt("init", "-q", "-b", "main");
    gitAt("config", "user.email", "po@example.invalid");
    gitAt("config", "user.name", "Synthetic PO");
    mkdirSync(join(root, "project"), { recursive: true });
    mkdirSync(join(root, ".claude"), { recursive: true });
    writeFileSync(join(root, ".claude", "pipeline.json"), JSON.stringify({
      project: "post-close-push fixture", verify: "node verify.mjs", autonomy: "bounded",
      branchModel: "local", worktree: "supported", stakes: "high", constraints: [],
    }));
    const lifecycleAt = "2026-08-01T08:00:00.000Z";
    const state = { schema: "pipeline.state.v0", planApproved: false, updatedAt: lifecycleAt };
    if (kind === "closed") {
      state.closedFeatures = [{
        id: "closed-feature", planPath: "specs/closed-feature/prd.md", phaseAtClose: "implementation",
        closedAt: lifecycleAt, closedBy: "Synthetic PO", forCommit: null,
      }];
    } else {
      state.discardedFeatures = [{
        id: "discarded-feature", planPath: "specs/discarded-feature/prd.md", phaseAtDiscard: "implementation",
        discardedAt: lifecycleAt, discardedBy: "Synthetic PO", reason: "fixture discard", forCommit: null,
      }];
    }
    assert.equal(inactiveLifecycleTransitionTimestamp(root, state), lifecycleAt);
    writeFileSync(join(root, ".claude", "pipeline-state.json"), JSON.stringify(state, null, 2));
    writeFileSync(join(root, "pipeline.user.yaml"), "schema: pipeline.user.v3\ngates:\n  push_approval: chat\n");
    const deps = { dir: root, now: () => now, gitHead: () => ({ ok: true, commit: candidate.commit }), gitCandidate: () => ({ ok: true, ...candidate }) };
    assert.equal(run(["materialize-push-threat-model"], deps), 0);
    gitAt("add", "-A");
    gitAt("commit", "-q", "-m", `verified ${kind} lifecycle fixture`);
    const realHeadCommit = gitAt("rev-parse", "HEAD").stdout.trim();
    deps.gitHead = () => ({ ok: true, commit: realHeadCommit });
    deps.gitCandidate = () => ({ ok: true, commit: realHeadCommit, tree: candidate.tree });

    const challenge = capturedStderr(() => run(["approve-push", "--by", "Synthetic PO", "--remote", "origin", "--destination", "refs/heads/main"], deps));
    assert.equal(challenge.result, 1, `${kind} challenge must be recorded: ${challenge.lines.join(" ")}`);
    const challenged = JSON.parse(readFileSync(join(root, ".claude", "pipeline-state.json"), "utf8"));
    assert.equal(challenged.updatedAt, lifecycleAt, `${kind} challenge must preserve lifecycle updatedAt`);
    assert.equal(classifyOnboardingContinuity({ rootDir: root }).status, "valid", `${kind} challenge must preserve valid continuity`);
    assert.ok(challenged.pendingPushChallenge?.code);
    const challengeCode = challenged.pendingPushChallenge.code;
    const approved = capturedStderr(() => run(["approve-push", "--by", "Synthetic PO", "--remote", "origin", "--destination", "refs/heads/main"], {
      ...deps, isattyFn: () => true, readLineFn: () => challengeCode,
    }));
    assert.equal(approved.result, 0, `${kind} approval must succeed: ${approved.lines.join(" ")}`);
    const recorded = JSON.parse(readFileSync(join(root, ".claude", "pipeline-state.json"), "utf8"));
    assert.equal(recorded.updatedAt, lifecycleAt, `${kind} approval must preserve lifecycle updatedAt`);
    assert.equal(recorded.pushApproval.lastApproved.approvedAt, now, "approval time remains in the approval record");
    assert.equal(classifyOnboardingContinuity({ rootDir: root }).status, "valid", `${kind} approval must preserve valid continuity`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

{
  const root = mkdtempSync(join(nativeContractFixtureParent(), "post-close-push-stale-"));
  try {
    const state = {
      schema: "pipeline.state.v0", planApproved: false, updatedAt: "2026-08-01T08:00:01.000Z",
      closedFeatures: [{
        id: "stale-feature", planPath: "specs/stale-feature/prd.md", phaseAtClose: "implementation",
        closedAt: "2026-08-01T08:00:00.000Z", closedBy: "Synthetic PO", forCommit: null,
      }],
      pushApproval: { lastApproved: { approvedAt: now } },
    };
    assert.equal(inactiveLifecycleTransitionTimestamp(root, state), null,
      "stale lifecycle time plus an approval-shaped object is not source binding");
    assert.equal(inactiveLifecycleTransitionTimestamp(root, {
      schema: "pipeline.state.v0", planApproved: false, updatedAt: "2026-08-01T08:00:00.000Z",
      closedFeatures: [{ id: "malformed-feature" }],
    }), null, "malformed transition entries do not qualify for timestamp preservation");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

// The committed global selection is intentionally different from the older push-local
// setting below.  It must win for push too, omit the historical TTY challenge, and leave
// an explicit non-attested marker rather than a lookalike signature/anchor record.
{
  const root = mktempProjectDir();
  const gitAt = (...args) => spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
  gitAt("init", "-q", "-b", "main");
  gitAt("config", "user.email", "po@example.invalid");
  gitAt("config", "user.name", "PO");
  mkdirSync(join(root, "project"), { recursive: true });
  const initialState = {
    schema: "pipeline.state.v0", planApproved: true,
    activeFeature: { id: "sprint-nova-epic", planPath: "specs/sprint-nova-epic/prd.md", phase: "implementation" },
    planApproval: { poGateAuthority: { planSha256, specSha256 } },
  };
  writeFileSync(join(root, "project", "pipeline-state.json"), JSON.stringify(initialState, null, 2));
  writeFileSync(join(root, "pipeline.user.yaml"), 'schema: pipeline.user.v3\ngates:\n  human_approval: chat\n  push_approval: signature\n');
  const deps = { dir: root, now: () => now, gitHead: () => ({ ok: true, commit: candidate.commit }), gitCandidate: () => ({ ok: true, ...candidate }) };
  assert.equal(run(["materialize-push-threat-model"], deps), 0);
  gitAt("add", "-A");
  gitAt("commit", "-q", "-m", "committed global human chat");
  const realHeadCommit = gitAt("rev-parse", "HEAD").stdout.trim();
  deps.gitHead = () => ({ ok: true, commit: realHeadCommit });
  deps.gitCandidate = () => ({ ok: true, commit: realHeadCommit, tree: candidate.tree });

  let terminalCalls = 0;
  const approved = capturedStderr(() => run([
    "approve-push", "--by", "PO", "--remote", "origin", "--destination", "refs/heads/main",
  ], {
    ...deps,
    isattyFn: () => { terminalCalls += 1; throw new Error("global chat must not inspect a terminal"); },
    readLineFn: () => { terminalCalls += 1; throw new Error("global chat must not read a terminal"); },
  }));
  assert.equal(approved.result, 0, approved.lines.join(" "));
  assert.equal(terminalCalls, 0, "global chat must not create or confirm a terminal challenge");
  assert.equal(approved.lines.some((line) => line.includes("PO-CHALLENGE")), false);
  // D206 (restated, same intent -- the explicit non-attested marker): read through the private approval store.
  const state = await approvalReadThroughStore(root);
  const approval = state.pushApproval.lastApproved;
  assert.equal(approval.criticalProof, null, "global chat must not require or import a detached proof");
  assert.deepEqual(approval.humanApproval, {
    mode: "chat-attributed-unattested",
    kind: "push",
    by: "PO",
  });
  assert.deepEqual(approval.criticalProofWaiver, {
    kind: "push",
    reason: "gates.human_approval: chat (pipeline.user.yaml)",
    mode: "chat-attributed-unattested",
    source: "pipeline.user.yaml",
  });
  assert.equal(state.pendingPushChallenge, undefined);
}

// NVA-CF-BL13-PENDINGWRITETEST. Dedicated unit-level coverage, at the exact write
// site, for the NVA-PUSHFOLD-1 "hint" half (backlog/items/2026-08-26-push-approval-
// record-always-trails-the-signed-commit.md): `approve-push`'s success write must
// also set `pushApproval.lastApproved.pendingAuditWrite = true`, the upfront,
// immediately-visible marker the 2026-08-29 PO decision asked for. Until now this
// field was only proven end to end in `push-prepare.test.mjs` (that file's own
// comment explains why: this suite is TP-protected in general project checkouts,
// but the Pipeline's OWN repository -- this file -- is the one place a dedicated
// unit test at the write site can actually live). Mirrors the PUSHORDER-1 chat-mode
// fixture above (no external-key ceremony needed) rather than the full signed-proof
// path, since only the field on the resulting record is under test here.
{
  const root = mktempProjectDir();
  const gitAt = (...args) => spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
  gitAt("init", "-q", "-b", "main");
  gitAt("config", "user.email", "po@example.invalid");
  gitAt("config", "user.name", "PO");
  mkdirSync(join(root, "project"), { recursive: true });
  writeFileSync(join(root, "project", "pipeline-state.json"), JSON.stringify({
    schema: "pipeline.state.v0", planApproved: true,
    activeFeature: { id: "sprint-nova-epic", planPath: "specs/sprint-nova-epic/prd.md", phase: "implementation" },
    planApproval: { poGateAuthority: { planSha256, specSha256 } },
  }, null, 2));
  writeFileSync(join(root, "pipeline.user.yaml"), "schema: pipeline.user.v3\ngates:\n  push_approval: chat\n");
  const deps = { dir: root, now: () => now, gitHead: () => ({ ok: true, commit: candidate.commit }), gitCandidate: () => ({ ok: true, ...candidate }) };
  assert.equal(run(["materialize-push-threat-model"], deps), 0);
  gitAt("add", "-A");
  gitAt("commit", "-q", "-m", "pendingAuditWrite fixture baseline");
  const realHeadCommit = gitAt("rev-parse", "HEAD").stdout.trim();
  deps.gitHead = () => ({ ok: true, commit: realHeadCommit });
  deps.gitCandidate = () => ({ ok: true, commit: realHeadCommit, tree: candidate.tree });

  const challenge = capturedStderr(() => run(["approve-push", "--by", "PO", "--remote", "origin", "--destination", "refs/heads/main"], deps));
  assert.equal(challenge.result, 1, `challenge step must succeed: ${challenge.lines.join(" ")}`);
  const challengeCode = JSON.parse(readFileSync(join(root, "project", "pipeline-state.json"), "utf8")).pendingPushChallenge.code;

  const attendedDeps = { ...deps, isattyFn: () => true, readLineFn: () => challengeCode };
  const approval = capturedStderr(() => run(["approve-push", "--by", "PO", "--remote", "origin", "--destination", "refs/heads/main"], attendedDeps));
  assert.equal(approval.result, 0, `attended confirming call must succeed: ${approval.lines.join(" ")}`);

  const state = JSON.parse(readFileSync(join(root, "project", "pipeline-state.json"), "utf8"));
  assert.equal(state.pushApproval.lastApproved.pendingAuditWrite, true,
    "approve-push's own write must set pendingAuditWrite = true on success (NVA-PUSHFOLD-1 hint half)");
}

// PUSHDIR-1. Both of these refusals used to name a `--dir` flag. There is no such
// flag anywhere in this script -- the project directory comes from
// CLAUDE_PROJECT_DIR or the cwd -- and `parseExactFlags` is closed, so a consumer
// who obeyed the message got the same refusal back for obeying it. Same class as
// the `--help` refusals both 2026-08-09 greenfield runs hit.
{
  const { root, deps } = freshFixture();
  const withPhantomFlag = capturedStderr(() => run(["materialize-push-threat-model", "--dir", root], deps));
  assert.equal(withPhantomFlag.result, 2);
  assert.ok(withPhantomFlag.lines.every((line) => !line.includes("--dir")),
    `a refusal must not name a flag this command rejects: ${withPhantomFlag.lines.join(" ")}`);
  const missingArtifact = approvePushAttempt(root, deps);
  assert.ok(missingArtifact.lines.every((line) => !line.includes("--dir")),
    `the artifact-unavailable refusal must not name a nonexistent flag: ${missingArtifact.lines.join(" ")}`);
  // NVA-R37-SIGWALKIT (backlog/items/2026-08-28-agents-talk-the-po-out-of-the-signature-
  // instead-of-walking-it.md): this refusal used to name `chat` as an alternative
  // ("or switch to chat mode"), which is exactly the fork-with-no-marker defect that
  // let agents lobby the PO to abandon the one real protection in the model. The
  // corrected contract is the opposite: exactly ONE route (sign it), the true PO cost
  // stated (one command, one passphrase), and no chat mention, no self-push
  // suggestion. This is the FLAG-SET refusal, reached by omitting the proof flags,
  // exactly what the 2026-08-09 Claude session did before it pushed anyway.
  const sixFlags = capturedStderr(() => run(["approve-push", "--by", "PO", "--remote", "origin", "--destination", "refs/heads/main"], deps));
  assert.equal(sixFlags.result, 2);
  const sixFlagsText = sixFlags.lines.join(" ");
  assert.ok(!/gates\.push_approval:\s*chat|switch(?:ing)? to chat|chat mode instead|to let a human clear.*instead/i.test(sixFlagsText),
    `the signature-mode refusal must offer no chat alternative: ${sixFlagsText}`);
  assert.ok(!/push it yourself|you could push instead|push it .* instead of running|po push the commit/i.test(sixFlagsText),
    `the signature-mode refusal must offer no self-push suggestion: ${sixFlagsText}`);
  assert.ok(/one command/i.test(sixFlagsText) && /passphrase/i.test(sixFlagsText),
    `the signature-mode refusal must state the true PO cost (one command, one passphrase): ${sixFlagsText}`);
  assert.ok(/pure digest computation/i.test(sixFlagsText) && /needing no key/i.test(sixFlagsText),
    `the signature-mode refusal must state which steps the agent performs itself, needing no key: ${sixFlagsText}`);
}

// HELP-1. `--help` is a question, not an error. Both 2026-08-09 greenfield runs
// asked it and were told `unknown command "--help"` -- true and useless, since a
// reader who does not already know the verbs cannot ask for them without first
// guessing one wrong. And the verb list the refusal carried had already fallen
// behind: `materialize-push-threat-model` was absent from it while ANOTHER refusal
// names that exact command as the way out of a stuck approval. This test binds the
// three together -- help, refusal, and the real dispatch -- so they cannot drift
// again.
{
  const { root, deps } = freshFixture();
  const lines = [];
  const original = console.log;
  console.log = (...args) => { lines.push(args.join(" ")); };
  let helpExit;
  try { helpExit = run(["--help"], deps); } finally { console.log = original; }
  const help = lines.join("\n");
  assert.equal(helpExit, 0, "asking for help is not a failure");
  assert.ok(help.includes("materialize-push-threat-model"),
    "the command another refusal sends operators to must be listed");
  // The help says there is NO `--dir` flag rather than staying silent about it:
  // two refusals used to name one, so a reader who saw those needs the correction,
  // not just its absence.
  assert.match(help, /no --dir flag/u, "help must state that --dir does not exist");
  assert.ok(help.includes("CLAUDE_PROJECT_DIR"), "help must say where the project directory comes from");

  const unknown = capturedStderr(() => run(["definitely-not-a-command"], deps));
  assert.equal(unknown.result, 2);
  const refusal = unknown.lines.join("\n");
  assert.ok(refusal.includes("materialize-push-threat-model"));
  assert.ok(refusal.includes("--help"), "the refusal must point at the question that answers it");

  // Every name the two lists advertise must actually dispatch: an advertised verb
  // that falls through to `default` would be the same defect pointing the other way.
  for (const command of ["materialize-push-threat-model", "approve-push", "submit-plan"]) {
    const attempted = capturedStderr(() => run([command], deps));
    assert.ok(!attempted.lines.join("\n").includes(`unknown command "${command}"`),
      `${command} is advertised and must reach its own handler`);
  }
  assert.ok(existsSync(join(root, "project")));
}

// AC-3c: materialize-push-threat-model refuses to overwrite an existing artifact.
{
  const { root, deps } = freshFixture();
  assert.equal(run(["materialize-push-threat-model"], deps), 0);
  const before = readFileSync(join(root, "project", "push-threat-model.md"), "utf8");
  const second = capturedStderr(() => run(["materialize-push-threat-model"], deps));
  assert.equal(second.result, 2);
  assert.ok(second.lines.some((line) => line.includes("already exists")));
  assert.equal(readFileSync(join(root, "project", "push-threat-model.md"), "utf8"), before, "an existing artifact must be byte-for-byte untouched");
}

// AC-108 (closest accepted criterion), CGF-19 (candidate 22): the verb fills every project-known field of the file it creates and names the
// one judgement section left to the agent; the file it creates is reported template-unchanged until that marker is deleted.
{
  const { root, deps } = freshFixture();
  writeFileSync(join(root, "project", "pipeline.json"), JSON.stringify({ project: "fixture-project", stakes: "standard", repositoryMode: "remote-tracked" }));
  const { PUSH_THREAT_MODEL_UNCHANGED_MARKER } = await import("../lib/push-threat-model-materialize.mjs");
  const out = [];
  const originalLog = console.log;
  console.log = (...args) => { out.push(args.join(" ")); };
  try { assert.equal(run(["materialize-push-threat-model"], deps), 0); } finally { console.log = originalLog; }
  const text = readFileSync(join(root, "project", "push-threat-model.md"), "utf8");
  assert.ok(text.startsWith(readFileSync(new URL("../docs/default-push-threat-model.md", import.meta.url), "utf8")), "the shipped template stays whole and first");
  assert.ok(text.includes("fixture-project") && text.includes("remote-tracked") && text.includes("standard"), "project, repository mode and stakes are filled in");
  assert.ok(text.includes(PUSH_THREAT_MODEL_UNCHANGED_MARKER), "the judgement section is marked");
  assert.ok(out.some((line) => /template-unchanged/u.test(line)), "the command output names what is left for the agent");
}

// C68 D8 R6/A10/X11 (AC-191 binding; reports R6, A10, X11): the project's answers to the four judgement questions are recorded by the sanctioned writer, because
// the Elephant may not edit the file (GUARD-EL01-STAGE0-EXCEEDED). All four answers together, or none; a recorded model reads as answered, never as the unchanged
// template; a model that already carries answers is never overwritten, and an unchanged one is completed in place.
{
  const { root, deps } = freshFixture();
  const { PUSH_THREAT_MODEL_UNCHANGED_MARKER } = await import("../lib/push-threat-model-materialize.mjs");
  const { pushThreatModelFileUnchanged } = await import("../lib/push-threat-model-gate.mjs");
  const target = join(root, "project", "push-threat-model.md");
  const answerArgs = (suffix) => ["materialize-push-threat-model", "--answer-1", `Releases the site to the public remote ${suffix}`, "--answer-2", `Only the owner depends on it ${suffix}`, "--answer-3", `Revert commit and push again ${suffix}`, "--answer-4", `No further residual risk ${suffix}`];
  const partial = capturedStderr(() => run(["materialize-push-threat-model", "--answer-1", "only one"], deps));
  assert.equal(partial.result, 2, partial.lines.join(" "));
  assert.ok(!existsSync(target), "a partial set of answers writes nothing");
  assert.ok(partial.lines.every((line) => !line.includes("--dir")), partial.lines.join(" "));
  // An unchanged model (marker still there) is completed in place by the answers.
  assert.equal(run(["materialize-push-threat-model"], deps), 0);
  assert.equal(pushThreatModelFileUnchanged(root), true);
  assert.equal(run(answerArgs("A"), deps), 0);
  const answered = readFileSync(target, "utf8");
  assert.ok(answered.includes("Releases the site to the public remote A") && answered.includes("No further residual risk A"), "the four answers are recorded");
  assert.ok(!answered.includes(PUSH_THREAT_MODEL_UNCHANGED_MARKER), "an answered model no longer carries the judgement marker");
  assert.ok(answered.startsWith(readFileSync(new URL("../docs/default-push-threat-model.md", import.meta.url), "utf8")), "the shipped template stays whole and first");
  assert.equal(pushThreatModelFileUnchanged(root), false, "an answered model does not read template-unchanged");
  // A model that carries answers is never overwritten, answers or not.
  const again = capturedStderr(() => run(answerArgs("B"), deps));
  assert.equal(again.result, 2);
  assert.ok(again.lines.some((line) => line.includes("already exists")), again.lines.join(" "));
  assert.equal(readFileSync(target, "utf8"), answered, "an answered artifact stays byte for byte untouched");
}
{
  // The writer also creates the file when none exists yet (the design intake runs it before the first feature).
  const { root, deps } = freshFixture();
  assert.equal(run(["materialize-push-threat-model", "--answer-1", "one", "--answer-2", "two", "--answer-3", "three", "--answer-4", "four"], deps), 0);
  const created = readFileSync(join(root, "project", "push-threat-model.md"), "utf8");
  assert.ok(created.includes("four") && !created.includes("project judgement pending"));
}

// A non-UNAVAILABLE refusal (an unsafe file already at the conventional path)
// is reported plainly and does NOT steer the operator at
// materialize-push-threat-model, which would only refuse again there.
{
  const { root, deps } = freshFixture();
  const target = join(root, "project", "push-threat-model.md");
  const linkTarget = join(root, "project", "push-threat-model-real.md");
  writeFileSync(linkTarget, "not the real artifact\n");
  symlinkSync(linkTarget, target);
  const refused = approvePushAttempt(root, deps);
  assert.equal(refused.result, 2);
  assert.ok(refused.lines.some((line) => line.includes("CRITICAL-PROOF-BOUND-ARTIFACT-UNSAFE")));
  assert.ok(!refused.lines.some((line) => line.includes("materialize-push-threat-model")),
    "a symlink at the conventional path is not the missing-artifact case");
}

// SETUP1-1 (GF-067). `po-human-approval.mjs setup --human-name` writes local
// authority records with THREE fields -- {keyReference, publicKeySha256,
// humanName} -- and that is also the shape of the external `--proof-authority`
// file a consumer hands to `approve-push`. `verifyCriticalHumanProof` used to
// forward `authority.value` unnarrowed into `trustPolicy`, and the shared
// `own()` exact-key-set check (po-approval-proof.mjs) rejects any object whose
// key set is not EXACTLY {keyReference, publicKeySha256} -- so a fresh,
// correctly generated three-field authority file was refused outright, even
// with perfectly valid key material and signature.
// backlog/items/2026-08-09-approve-push-rejects-any-fresh-post-setup1-authority-file.md
{
  const { root, deps } = freshFixture();
  assert.equal(run(["materialize-push-threat-model"], deps), 0);
  const materializedBytes = readFileSync(join(root, "project", "push-threat-model.md"));
  const external = mktempProjectDir();
  const pushTarget = { remote: "origin", destination: "refs/heads/main" };
  const expectedThreatModel = { path: "project/push-threat-model.md", sha256: createHash("sha256").update(materializedBytes).digest("hex") };
  const subjectSha256 = criticalActionSubjectSha256({ kind: "push", candidate, subject: { sourceCommit: candidate.commit, ...pushTarget, threatModel: expectedThreatModel } });
  const request = createCriticalActionApprovalRequest({ candidate, featureId: "sprint-nova-epic", planBytes: Buffer.from("plan"), specBytes: Buffer.from("spec"), action: { kind: "push", subjectSha256, expiresAt: "2026-08-08T18:50:00.000Z" } });
  const keys = generateKeyPairSync("ed25519");
  const publicKey = keys.publicKey.export({ format: "pem", type: "spki" }).toString();
  // The modern, SETUP-1 (three-field) authority shape `po-human-approval.mjs
  // setup --human-name` actually produces -- NOT the legacy two-field shape.
  const authority = { keyReference: "test-key", publicKeySha256: createHash("sha256").update(publicKey).digest("hex"), humanName: "Jordan PO" };
  const proof = { schema: "pipeline.po-approval-proof.v1", intentSha256: request.approvalIntent.sha256, keyReference: "test-key", publicKey, signatureBase64: sign(null, Buffer.from(request.approvalIntent.sha256), keys.privateKey).toString("base64") };
  const requestPath = join(external, "request.json");
  const authorityPath = join(external, "authority.json");
  const proofPath = join(external, "proof.json");
  writeFileSync(requestPath, JSON.stringify(request));
  writeFileSync(authorityPath, JSON.stringify(authority));
  writeFileSync(proofPath, JSON.stringify(proof));

  const approval = capturedStderr(() => run(["approve-push", "--by", "PO", "--remote", pushTarget.remote, "--destination", pushTarget.destination,
    "--proof-request", requestPath, "--proof-authority", authorityPath, "--proof", proofPath], deps));
  assert.equal(approval.result, 0, `GF-067: a fresh three-field (SETUP-1) authority file must be accepted, not rejected as an exact-shape mismatch: ${approval.lines.join(" ")}`);
  const state = await approvalReadThroughStore(root);
  assert.deepEqual(state.pushApproval.lastApproved.threatModel, expectedThreatModel);
}

// SETUP1-2 (GF-067). The legacy, pre-SETUP-1 two-field authority shape must
// keep working exactly as before -- this is a compatibility fix, not a schema
// migration, so the narrowing in `verifyCriticalHumanProof` must be a no-op
// for an authority file that already had exactly the two key-identity fields.
{
  const { root, deps } = freshFixture();
  assert.equal(run(["materialize-push-threat-model"], deps), 0);
  const materializedBytes = readFileSync(join(root, "project", "push-threat-model.md"));
  const external = mktempProjectDir();
  const pushTarget = { remote: "origin", destination: "refs/heads/main" };
  const expectedThreatModel = { path: "project/push-threat-model.md", sha256: createHash("sha256").update(materializedBytes).digest("hex") };
  const subjectSha256 = criticalActionSubjectSha256({ kind: "push", candidate, subject: { sourceCommit: candidate.commit, ...pushTarget, threatModel: expectedThreatModel } });
  const request = createCriticalActionApprovalRequest({ candidate, featureId: "sprint-nova-epic", planBytes: Buffer.from("plan"), specBytes: Buffer.from("spec"), action: { kind: "push", subjectSha256, expiresAt: "2026-08-08T18:50:00.000Z" } });
  const keys = generateKeyPairSync("ed25519");
  const publicKey = keys.publicKey.export({ format: "pem", type: "spki" }).toString();
  // The legacy, pre-SETUP-1 shape -- exactly the two key-identity fields, no `humanName`.
  const authority = { keyReference: "test-key", publicKeySha256: createHash("sha256").update(publicKey).digest("hex") };
  const proof = { schema: "pipeline.po-approval-proof.v1", intentSha256: request.approvalIntent.sha256, keyReference: "test-key", publicKey, signatureBase64: sign(null, Buffer.from(request.approvalIntent.sha256), keys.privateKey).toString("base64") };
  const requestPath = join(external, "request.json");
  const authorityPath = join(external, "authority.json");
  const proofPath = join(external, "proof.json");
  writeFileSync(requestPath, JSON.stringify(request));
  writeFileSync(authorityPath, JSON.stringify(authority));
  writeFileSync(proofPath, JSON.stringify(proof));

  const approval = capturedStderr(() => run(["approve-push", "--by", "PO", "--remote", pushTarget.remote, "--destination", pushTarget.destination,
    "--proof-request", requestPath, "--proof-authority", authorityPath, "--proof", proofPath], deps));
  assert.equal(approval.result, 0, `a legacy two-field authority file must keep being accepted: ${approval.lines.join(" ")}`);
  const state = await approvalReadThroughStore(root);
  assert.deepEqual(state.pushApproval.lastApproved.threatModel, expectedThreatModel);
}

// NVA-WINPATH-3 (backlog/items/2026-08-17-external-public-json-cross-drive-windows-paths-are-
// not-recognized-as-outside-the-project-root.md): externalPublicJson()'s containment check
// previously used the default (host-platform) relative(), whose win32 answer for two DIFFERENT
// drive letters is the unchanged absolute target path, never a ".."-prefixed one -- so a
// genuinely external cross-drive proof path was silently misclassified as "inside", and
// approve-push refused a real, correctly PO-signed proof with CRITICAL-PROOF-EXTERNAL-PATH.
// `externalPathIsOutsideRoot` is the extracted, platform-injectable containment check exercised
// directly here -- pure string logic, no filesystem access, so the win32 answer is provable on
// this (POSIX) CI host, exactly like the sibling fixes' own test seam (NVA-WINPATH-1/2 in
// po-human-approval.test.mjs, `outside()`).
{
  // The repro: root and path on different Windows drive letters. Before the fix this resolved
  // `false` (wrongly "inside"); the correct answer is `true` ("outside").
  assert.equal(externalPathIsOutsideRoot("D:\\proj", "C:\\Users\\x\\key.json", "win32"), true,
    "NVA-WINPATH-3: a cross-drive Windows path must be classified as outside the project root");

  // Regression guard: an ordinary same-drive path INSIDE the root must still classify as
  // inside, not outside -- the fix must not turn every path "outside" by accident.
  assert.equal(externalPathIsOutsideRoot("D:\\proj", "D:\\proj\\sub\\file.json", "win32"), false,
    "a same-drive path inside the root must still classify as inside");

  // Regression guard for the sibling fix's own shape (NVA-WINPATH-1/2): a genuinely external,
  // SAME-drive path must still classify as outside once win32's backslash-separated relative()
  // output is normalized.
  assert.equal(externalPathIsOutsideRoot("D:\\proj", "D:\\other\\key.json", "win32"), true,
    "a same-drive path outside the root must still classify as outside (NVA-WINPATH-1/2 shape)");

  // The root itself is never "outside" itself.
  assert.equal(externalPathIsOutsideRoot("D:\\proj", "D:\\proj", "win32"), false,
    "the root itself must never classify as outside itself");

  // POSIX behaviour is unaffected by the platform-selection fix.
  assert.equal(externalPathIsOutsideRoot("/repo", "/other/key.json", "linux"), true);
  assert.equal(externalPathIsOutsideRoot("/repo", "/repo/sub/key.json", "linux"), false);
  assert.equal(externalPathIsOutsideRoot("/repo", "/repo", "linux"), false);
}

// NVA-W4-2B. po-authority-acknowledge-plan/apply: an atomic route that inserts
// PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER into an already-bound PRD without
// releasing continuity's binding to it (no reopen-design/submit-plan/
// approve-plan round trip), mirroring po-authority-rebind-plan/apply's own
// transactional shape -- see the block comment above
// buildPoAuthorityAcknowledgePlan in pipeline-state.mjs. Fixture shape mirrors
// pipeline-state-rebind-runner.test.mjs's own seedPoAuthorityRebind-mirroring
// fixture (a state/continuity pair already bound to a PRD/spec pair), adapted
// for the pre-plan-approval state (planApproved: false) the acknowledgement
// marker belongs in, and mocking `poGateAuthority`/`v4Inspection` for the same
// reason that file does: the in-transaction postimage readback would otherwise
// need a fully onboarded project tree this fixture does not build.
function sha256Hex(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function acknowledgeFixture(name, { prdText } = {}) {
  const root = mktempProjectDir();
  mkdirSync(join(root, "specs", "ack-feature"), { recursive: true });
  mkdirSync(join(root, "project"), { recursive: true });
  const planPath = "specs/ack-feature/prd_ack-feature.md";
  const specPath = "specs/ack-feature/spec.md";
  writeFileSync(join(root, specPath), "# Technical Spec\nSome content.\n");
  const specSha = sha256Hex(readFileSync(join(root, specPath)));
  writeFileSync(join(root, planPath), prdText ?? "# PRD\nSome content.\n");
  const planSha = sha256Hex(readFileSync(join(root, planPath)));
  const profile = {
    schema: "pipeline.po-gate-authority-evidence.v1", humanFacing: "en",
    sourceSha256: "1".repeat(64), runtimeSha256: "2".repeat(64),
    receiptSha256: "3".repeat(64), repositoryFingerprint: "4".repeat(64),
  };
  const continuity = {
    schema: "pipeline.continuity.v0", featureId: "ack-feature", revision: 2,
    runtime: { humanFacingLanguage: "en", activeDuty: "Coordinator" },
    authority: { prd: { path: planPath, sha256: planSha }, spec: { path: specPath, sha256: specSha }, result: null },
    queueHead: { packageId: "ack", actionId: "review", nextAction: "review", productRetryCount: 0, environmentRerouteCount: 0, dispatch: null },
    blocker: null, acknowledgedFinal: null, resume: { mode: "immediate", sourceRevision: 0, reasonCode: "active-turn" }, recovery: null, decisionTxn: null,
    capacity: { concurrencyLimit: 4, reservedCriticSlots: 1, reservedRecoverySlots: 1, fallbackPolicy: "defer" },
  };
  const state = {
    schema: SCHEMA_ID, activeFeature: { id: "ack-feature", planPath, phase: "design" }, planApproved: false,
    continuity, updatedAt: "2026-08-18T10:00:00.000Z",
  };
  writeFileSync(statePath(root), JSON.stringify(state, null, 2) + "\n");
  const deps = {
    dir: root, now: () => "2026-08-18T10:05:00.000Z",
    poGateProfile: () => ({ ok: true, value: profile }),
    poGateAuthority: ({ expectedPlanSha256, expectedSpecSha256 }) => ({
      ok: true,
      value: { ...profile, schema: "pipeline.po-gate-authority.v2", planPath, planSha256: expectedPlanSha256, specPath, specSha256: expectedSpecSha256 },
    }),
    v4Inspection: () => ({ status: "ready" }),
  };
  return { root, deps, planPath, specPath, planSha, specSha };
}

function commitGlobalHumanApproval(root, mode) {
  const git = (...args) => spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
  assert.equal(git("init", "-q", "-b", "main").status, 0);
  assert.equal(git("config", "user.email", "po@example.invalid").status, 0);
  assert.equal(git("config", "user.name", "PO").status, 0);
  writeFileSync(join(root, "pipeline.user.yaml"), [
    "schema: pipeline.user.v3",
    "gates:",
    `  human_approval: ${mode}`,
    "",
  ].join("\n"));
  assert.equal(git("add", "-A").status, 0);
  const committed = git("commit", "-q", "-m", "configure global human approval");
  assert.equal(committed.status, 0, committed.stderr);
}

function invokeCaptured(argv, deps) {
  const originalLog = console.log;
  const originalError = console.error;
  const out = []; const err = [];
  console.log = (...args) => { out.push(args.join(" ")); };
  console.error = (...args) => { err.push(args.join(" ")); };
  try {
    return { status: run(argv, deps), out: out.join("\n"), err: err.join("\n") };
  } finally {
    console.log = originalLog; console.error = originalError;
  }
}

function acknowledgedApplyArgs(plan) {
  return plan.applyAction.argv.slice(1);
}

// A real reopen keeps the invalidated approved submission for audit. The PO
// must still be able to acknowledge amended authority before resubmission.
{
  const { root, deps, planPath, specPath, planSha, specSha } = acknowledgeFixture("reopened-approved");
  const state = JSON.parse(readFileSync(statePath(root), "utf8"));
  const submission = {
    schema: "pipeline.plan-submission.v1", featureId: "ack-feature",
    planPath, planSha256: planSha, specPath, specSha256: specSha,
    profile: "epic", profileSha256: "5".repeat(64),
    submittedBy: "PO", submittedAt: "2026-08-18T09:00:00.000Z",
  };
  const approval = {
    schema: "pipeline.plan-approval.v4", approvedBy: "PO",
    approvedAt: "2026-08-18T09:05:00.000Z",
    submissionSha256: sha256CanonicalJson(submission),
    profileSha256: submission.profileSha256,
    poGateAuthority: deps.poGateAuthority({ expectedPlanSha256: planSha, expectedSpecSha256: specSha }).value,
    priorInvalidationSha256: null,
  };
  state.planSubmission = submission;
  state.planApproval = approval;
  state.planInvalidation = {
    schema: "pipeline.plan-invalidation.v1", featureId: "ack-feature",
    invalidatedSubmissionSha256: sha256CanonicalJson(submission),
    invalidatedApprovalSha256: sha256CanonicalJson(approval),
    invalidatedBy: "PO", invalidatedAt: "2026-08-18T10:00:00.000Z",
    reason: "reopen-design",
  };
  writeFileSync(statePath(root), JSON.stringify(state, null, 2) + "\n");
  writeFileSync(join(root, specPath), "# Technical Spec\nAmended content.\n");
  writeFileSync(join(root, planPath), "# PRD\nAmended content.\n");
  const amendedSpecSha = sha256Hex(readFileSync(join(root, specPath)));

  const planned = invokeCaptured(["po-authority-acknowledge-plan", "--runner", "codex", "--by", "PO"], deps);
  assert.equal(planned.status, 0, planned.err);
  const plan = JSON.parse(planned.out);
  const attended = { ...deps, isattyFn: () => true, readLineFn: () => PO_ACK_APPLY_CONFIRMATION_TOKEN };
  const applied = invokeCaptured(acknowledgedApplyArgs(plan), attended);
  assert.equal(applied.status, 0, applied.err);
  const after = JSON.parse(readFileSync(statePath(root), "utf8"));
  assert.deepEqual(after.planSubmission, submission);
  assert.deepEqual(after.planApproval, approval);
  assert.deepEqual(after.planInvalidation, state.planInvalidation);
  assert.equal(after.continuity.authority.spec.sha256, amendedSpecSha);
  assert.match(readFileSync(join(root, planPath), "utf8"), /po-plan-acknowledged: content-sound-and-spec-consistent/);

  const broken = { ...state, planInvalidation: { ...state.planInvalidation,
    invalidatedApprovalSha256: "0".repeat(64) } };
  writeFileSync(statePath(root), JSON.stringify(broken, null, 2) + "\n");
  const refused = invokeCaptured(["po-authority-acknowledge-plan", "--runner", "codex", "--by", "PO"], deps);
  assert.equal(refused.status, 2);
  assert.match(refused.err, /PO-ACK-STATE/);
}

// NVA-GF-GREENFIELD-POACKROOT-1: onboarding presents project-scoped commands
// with an explicit --root. The acknowledge family must accept that exact
// ordinary CLI shape instead of misdiagnosing the otherwise-present --by as
// missing merely because --root came first (Claude greenfield reproduction).
{
  const { root, deps, planPath } = acknowledgeFixture("explicit-root-plan");
  const outside = mktempProjectDir();
  const outsideDeps = { ...deps, dir: outside };
  const planned = invokeCaptured([
    "po-authority-acknowledge-plan", "--runner", "codex", "--root", root, "--by", "PO",
  ], outsideDeps);
  assert.equal(planned.status, 0, planned.err);
  const plan = JSON.parse(planned.out);
  assert.equal(plan.root, root);
  const rootIndex = plan.applyAction.argv.indexOf("--root");
  assert.equal(plan.applyAction.argv[rootIndex + 1], root,
    "the generated apply action must carry the same accepted project root");
  const renderedApply = [plan.applyAction.executable, ...plan.applyAction.argv]
    .map((value) => JSON.stringify(value))
    .join(" ");
  assert.equal(isSanctionedLifecycleCommand(renderedApply, root), true,
    `the readiness guard must admit the exact --root action the planner emits: ${renderedApply}`);

  const reordered = invokeCaptured([
    "po-authority-acknowledge-plan", "--runner", "codex", "--by", "PO", "--root", root,
  ], outsideDeps);
  assert.equal(reordered.status, 0, reordered.err);
  assert.equal(JSON.parse(reordered.out).planSha256, plan.planSha256,
    "ordinary flag order must not alter the plan");

  const applyArgs = plan.applyAction.argv.slice(1);
  const attended = { ...outsideDeps, isattyFn: () => true, readLineFn: () => PO_ACK_APPLY_CONFIRMATION_TOKEN };
  const applied = invokeCaptured(applyArgs, attended);
  assert.equal(applied.status, 0, applied.err);
  assert.match(readFileSync(join(root, planPath), "utf8"),
    /<!-- po-plan-acknowledged: content-sound-and-spec-consistent -->/u,
    "an apply invoked outside the project must still mutate only --root's bound PRD");

  for (const [argv, message] of [
    [["po-authority-acknowledge-plan", "--runner", "codex", "--root", root], "missing --by"],
    [["po-authority-acknowledge-plan", "--runner", "codex", "--by", "PO", "--by", "Other", "--root", root], "duplicate --by"],
    [["po-authority-acknowledge-plan", "--runner", "codex", "--by", "PO", "--root", root, "--root", root], "duplicate --root"],
    [["po-authority-acknowledge-plan", "--runner", "codex", "--by", "PO", "--root"], "--root requires a non-empty value"],
    [["po-authority-acknowledge-plan", "--runner", "codex", "--by", "PO", "--unknown", "value"], "unsupported argument --unknown"],
  ]) {
    const rejected = invokeCaptured(argv, outsideDeps);
    assert.equal(rejected.status, 2, `${argv.join(" ")} must be rejected`);
    assert.ok(rejected.err.includes(message), rejected.err);
  }

  for (const [mutate, message] of [
    [(argv) => [...argv, "--root", root], "duplicate --root"],
    [(argv) => argv.filter((value) => value !== "--activate"), "missing --activate"],
    [(argv) => argv.map((value) => value === "codex" ? "unknown" : value), "--runner requires claude, codex, or antigravity"],
  ]) {
    const rejected = invokeCaptured(mutate(plan.applyAction.argv.slice(1)), outsideDeps);
    assert.equal(rejected.status, 2);
    assert.ok(rejected.err.includes(message), rejected.err);
  }
}

// Happy path: plan then apply inserts the marker as a new trailing PRD line,
// bumps continuity.revision, and rebinds continuity.authority.prd.sha256 to
// the new bytes -- without ever releasing the binding.
{
  const { root, deps, planPath } = acknowledgeFixture("happy");
  const planned = invokeCaptured(["po-authority-acknowledge-plan", "--runner", "codex", "--by", "PO"], deps);
  assert.equal(planned.status, 0, planned.err);
  const plan = JSON.parse(planned.out);
  assert.equal(plan.schema, "pipeline.po-authority-acknowledge-plan.v1");
  assert.equal(plan.runner, "codex", "plan payload must include resolved runner");
  // AGY-PRDGATE-1/AGY-CF-BL15: apply is gated by requireAttendedChatGateConfirmation();
  // a genuinely attended confirming call (simulated via the injectable seam)
  // must retype the fixed PO_ACK_APPLY_CONFIRMATION_TOKEN to succeed -- never
  // --by itself (backlog/items/2026-08-28-a-gate-should-not-demand-a-human-
  // name-typed-byte-exactly.md).
  const attendedDeps = { ...deps, isattyFn: () => true, readLineFn: () => PO_ACK_APPLY_CONFIRMATION_TOKEN };
  const applied = invokeCaptured(acknowledgedApplyArgs(plan), attendedDeps);
  assert.equal(applied.status, 0, applied.err);
  const prdAfter = readFileSync(join(root, planPath), "utf8");
  assert.match(prdAfter, /<!-- po-plan-acknowledged: content-sound-and-spec-consistent -->/u,
    "the apply must insert the sanctioned marker line");
  const stateAfter = JSON.parse(readFileSync(statePath(root), "utf8"));
  assert.equal(stateAfter.continuity.revision, 3, "the apply must bump continuity.revision");
  assert.equal(stateAfter.continuity.authority.prd.sha256, sha256Hex(Buffer.from(prdAfter, "utf8")),
    "the apply must rebind continuity.authority.prd.sha256 to the marker-carrying bytes");
  // Critic F-A, 2026-08-19: the --by attribution must actually reach a
  // persisted artifact, not only the ephemeral plan payload.
  assert.deepEqual(stateAfter.poGateAcknowledgement, { by: "PO", at: plan.plannedAt },
    "the apply must durably record who acknowledged and when");

  // Re-running the plan against the now-acknowledged PRD must refuse: the
  // marker is already present, and the route is one-shot per PRD.
  const rePlanned = invokeCaptured(["po-authority-acknowledge-plan", "--runner", "codex", "--by", "PO"], deps);
  assert.equal(rePlanned.status, 2);
  assert.ok(rePlanned.err.includes("PO-ACK-ALREADY-ACKNOWLEDGED"), rePlanned.err);
}

// A committed global chat selection is intentionally not a terminal ceremony.
// The exact planner/apply pair must bind that selected basis into the postimage,
// so a later source change makes the normal stale-plan check reject it.
{
  const { root, deps } = acknowledgeFixture("global-chat");
  commitGlobalHumanApproval(root, "chat");
  const planned = invokeCaptured(["po-authority-acknowledge-plan", "--runner", "codex", "--by", "PO"], deps);
  assert.equal(planned.status, 0, planned.err);
  const plan = JSON.parse(planned.out);
  let terminalCalls = 0;
  const applied = invokeCaptured(acknowledgedApplyArgs(plan), {
    ...deps,
    isattyFn: () => { terminalCalls += 1; throw new Error("global chat must not inspect a terminal"); },
    readLineFn: () => { terminalCalls += 1; throw new Error("global chat must not read a terminal"); },
  });
  assert.equal(applied.status, 0, applied.err);
  assert.equal(terminalCalls, 0, "global chat must not request a terminal ceremony");
  const stateAfter = JSON.parse(readFileSync(statePath(root), "utf8"));
  assert.deepEqual(stateAfter.poGateAcknowledgement.humanApproval, {
    mode: "chat-attributed-unattested",
    kind: "po-plan-acknowledgement",
    by: "PO",
  });
}

// Only the exact committed global `chat` selection weakens the acknowledgement
// ceremony.  Signature, invalid, uncommitted, and unreadable inputs all retain
// the historical attended-terminal refusal; the ordinary no-config case above
// remains covered by the happy path's explicit terminal seam.
for (const [name, prepare] of [
  ["signature", (root) => commitGlobalHumanApproval(root, "signature")],
  ["invalid", (root) => commitGlobalHumanApproval(root, "not-a-mode")],
  ["uncommitted", (root) => { commitGlobalHumanApproval(root, "signature"); writeFileSync(join(root, "pipeline.user.yaml"), "schema: pipeline.user.v3\ngates:\n  human_approval: chat\n"); }],
  ["unreadable", (root) => { commitGlobalHumanApproval(root, "chat"); chmodSync(join(root, "pipeline.user.yaml"), 0o000); }],
]) {
  const { root, deps } = acknowledgeFixture(`global-${name}-closed`);
  prepare(root);
  const planned = invokeCaptured(["po-authority-acknowledge-plan", "--runner", "codex", "--by", "PO"], deps);
  assert.equal(planned.status, 0, `${name}: ${planned.err}`);
  const refused = invokeCaptured(acknowledgedApplyArgs(JSON.parse(planned.out)), deps);
  assert.equal(refused.status, 1, `${name}: ${refused.err}`);
  assert.match(refused.err, /CHAT-GATE-NOT-ATTENDED/);
}

// Rejection: already acknowledged. Plan must refuse without mutating anything
// when the marker is already present exactly once.
{
  const { root, deps, planPath } = acknowledgeFixture("already-acknowledged", {
    prdText: "# PRD\nSome content.\n\n<!-- po-plan-acknowledged: content-sound-and-spec-consistent -->\n",
  });
  const before = readFileSync(join(root, planPath), "utf8");
  const beforeState = readFileSync(statePath(root), "utf8");
  const refused = invokeCaptured(["po-authority-acknowledge-plan", "--runner", "codex", "--by", "PO"], deps);
  assert.equal(refused.status, 2);
  assert.ok(refused.err.includes("PO-ACK-ALREADY-ACKNOWLEDGED"), refused.err);
  assert.equal(readFileSync(join(root, planPath), "utf8"), before, "an already-acknowledged PRD must be byte-for-byte untouched");
  assert.equal(readFileSync(statePath(root), "utf8"), beforeState, "an already-acknowledged plan refusal must not touch State either");
}

// Rejection: digest mismatch. A stale --plan-sha256 (the PRD/State moved on,
// or was simply mistyped) must refuse with zero mutation, exactly like the
// sibling rebind/decision routes it shares runPoAuthorityRebindApply with.
{
  const { root, deps, planPath } = acknowledgeFixture("digest-mismatch");
  const planned = invokeCaptured(["po-authority-acknowledge-plan", "--runner", "codex", "--by", "PO"], deps);
  assert.equal(planned.status, 0, planned.err);
  const plan = JSON.parse(planned.out);
  const realArgv = acknowledgedApplyArgs(plan);
  const shaIndex = realArgv.indexOf("--plan-sha256") + 1;
  const wrongSha = realArgv[shaIndex] === "f".repeat(64) ? "e".repeat(64) : "f".repeat(64);
  const staleArgv = [...realArgv];
  staleArgv[shaIndex] = wrongSha;
  const before = readFileSync(join(root, planPath), "utf8");
  const beforeState = readFileSync(statePath(root), "utf8");
  // AGY-PRDGATE-1/AGY-CF-BL15: the attended confirmation types the fixed
  // token (independent of --by), passes the gate, and falls through to the
  // pre-existing stale-plan digest refusal below.
  const attendedDeps = { ...deps, isattyFn: () => true, readLineFn: () => PO_ACK_APPLY_CONFIRMATION_TOKEN };
  const rejected = invokeCaptured(staleArgv, attendedDeps);
  assert.equal(rejected.status, 2);
  assert.ok(rejected.err.toLowerCase().includes("stale"), rejected.err);
  assert.equal(readFileSync(join(root, planPath), "utf8"), before, "a stale-digest apply must leave the PRD untouched");
  assert.equal(readFileSync(statePath(root), "utf8"), beforeState, "a stale-digest apply must leave State untouched");
}

// Rejection (Critic F1, 2026-08-19): an unattributed acknowledgement must be
// refused before anything else is even read -- an agent cannot satisfy the
// PO plan gate without naming who reviewed the content.
{
  const { deps } = acknowledgeFixture("by-required-blank");
  const missing = invokeCaptured(["po-authority-acknowledge-plan"], deps);
  assert.equal(missing.status, 2);
  assert.ok(missing.err.includes("--by"), missing.err);
  const blank = invokeCaptured(["po-authority-acknowledge-plan", "--runner", "codex", "--by", ""], deps);
  assert.equal(blank.status, 2);
  assert.ok(blank.err.includes("--by"), blank.err);
}

// F1 fix, structural proof: --by is part of the hashed plan payload, so an
// apply whose --by disagrees with what was planned is caught by the SAME
// stale-plan digest check every other preimage/postimage field already
// relies on -- not a separate, bolt-on comparison that could be forgotten.
{
  const { root, deps, planPath } = acknowledgeFixture("by-bound-to-digest");
  const planned = invokeCaptured(["po-authority-acknowledge-plan", "--runner", "codex", "--by", "PO"], deps);
  assert.equal(planned.status, 0, planned.err);
  const plan = JSON.parse(planned.out);
  assert.equal(plan.by, "PO", "the plan payload must record who is attributed");
  const realArgv = acknowledgedApplyArgs(plan);
  const byIndex = realArgv.indexOf("--by") + 1;
  const mismatchedArgv = [...realArgv];
  mismatchedArgv[byIndex] = "Someone Else";
  const before = readFileSync(join(root, planPath), "utf8");
  const beforeState = readFileSync(statePath(root), "utf8");
  // AGY-CF-BL15: the confirmation gate compares against the fixed token, not
  // --by, so an attended retyping of the token still passes the gate
  // regardless of the (wrong, mismatched-attribution) --by value, and falls
  // through to the pre-existing stale-plan digest refusal below -- proving
  // --by's binding lives in the digest check, never in the confirmation gate.
  const mismatchedAttendedDeps = { ...deps, isattyFn: () => true, readLineFn: () => PO_ACK_APPLY_CONFIRMATION_TOKEN };
  const rejected = invokeCaptured(mismatchedArgv, mismatchedAttendedDeps);
  assert.equal(rejected.status, 2);
  assert.ok(rejected.err.toLowerCase().includes("stale"), rejected.err);
  assert.equal(readFileSync(join(root, planPath), "utf8"), before, "a mismatched-attribution apply must leave the PRD untouched");
  assert.equal(readFileSync(statePath(root), "utf8"), beforeState, "a mismatched-attribution apply must leave State untouched");
  // The exact --by the plan recorded still applies cleanly.
  const realAttendedDeps = { ...deps, isattyFn: () => true, readLineFn: () => PO_ACK_APPLY_CONFIRMATION_TOKEN };
  const applied = invokeCaptured(realArgv, realAttendedDeps);
  assert.equal(applied.status, 0, applied.err);
}

// NVA-G-ROLLBACKPREDICATE (backlog/items/2026-08-28-a-fail-closed-rollback-
// names-no-predicate-so-a-consumer-cannot-fix-it.md): a postimage readback
// failure must name WHICH predicate failed, with expected/observed values,
// not just "rollback verified" -- and must never leak an absolute host path.
// deps.v4Inspection is used ONLY inside the postimage readback (never during
// plan build/preimage), so failing exactly one intent there deterministically
// fails only the v4Intents predicate without disturbing anything else.
{
  const { root, deps, planPath } = acknowledgeFixture("postimage-predicate-named");
  const planned = invokeCaptured(["po-authority-acknowledge-plan", "--runner", "codex", "--by", "PO"], deps);
  assert.equal(planned.status, 0, planned.err);
  const plan = JSON.parse(planned.out);
  const before = readFileSync(join(root, planPath), "utf8");
  const beforeState = readFileSync(statePath(root), "utf8");
  const observed = [];
  const failingDeps = {
    ...deps,
    isattyFn: () => true, readLineFn: () => PO_ACK_APPLY_CONFIRMATION_TOKEN,
    v4Inspection: (request) => request.intent === "dispatch"
      ? { status: "blocked", diagnostics: [{ code: "TEST-INJECTED-NOT-READY" }] }
      : { status: "ready" },
    observeRebindPostimageEvidence: (evidence) => { observed.push(evidence); },
  };
  const applied = invokeCaptured(acknowledgedApplyArgs(plan), failingDeps);
  assert.equal(applied.status, 2);
  assert.ok(applied.err.includes("postimage readback failed"), applied.err);
  assert.ok(applied.err.includes("v4Intents.dispatch"), applied.err);
  assert.ok(applied.err.includes("observed=blocked"), applied.err);
  // NVA-PS53J-1b: this assertion and the rendering it checks both arrived in
  // commit c16e40e1 (2026-08-28), contradicting PS53j
  // (harness/scripts/pipeline-state.test.mjs, standing since 2026-08-01),
  // which forbids the readback's own diagnostic codes from reaching the log.
  // PS53j is older and wins; the predicate naming above (v4Intents.dispatch,
  // observed=blocked) is this block's actual documented purpose and is
  // unaffected.
  assert.ok(!applied.err.includes("TEST-INJECTED-NOT-READY"), "the readback payload's diagnostic codes must not reach the log (harness/scripts/pipeline-state.test.mjs PS53j)");
  assert.ok(applied.err.includes("rollback verified"), applied.err);
  assert.ok(!applied.err.includes(root), "the message must not leak an absolute host path");
  assert.ok(!/[A-Za-z]:\\|\/home\/|\/Users\//u.test(applied.err), "the message must not leak an absolute host path");
  // The observation hook the fix reads from really did carry the failing
  // predicate -- the fix surfaces information already computed, it does not
  // invent it.
  assert.equal(observed.length, 1);
  assert.equal(observed[0].predicates.v4Intents.find((r) => r.intent === "dispatch").ok, false);
  // Fail-closed behaviour itself is unchanged: rollback actually happened.
  assert.equal(readFileSync(join(root, planPath), "utf8"), before, "a failed postimage readback must leave the PRD untouched");
  assert.equal(readFileSync(statePath(root), "utf8"), beforeState, "a failed postimage readback must leave State untouched");
}

// AGY-CF-BL15 (backlog/items/2026-08-28-a-gate-should-not-demand-a-human-name-
// typed-byte-exactly.md): the compared confirmation value must be a short,
// fixed ASCII token, independent of --by -- never the free-form name itself
// (arbitrary Unicode, arbitrary length, not reliably reproducible through
// every terminal's input path). Proven two ways: (1) the token itself is
// short, printable ASCII; (2) an attended confirmation that types the token
// succeeds for a --by value carrying non-ASCII bytes that could never
// themselves survive a byte-exact console retype, while typing that --by
// value back (the OLD comparison) is now refused.
{
  assert.ok(/^[\x21-\x7E]{1,32}$/u.test(PO_ACK_APPLY_CONFIRMATION_TOKEN),
    `the confirmation token must be short, printable ASCII: ${JSON.stringify(PO_ACK_APPLY_CONFIRMATION_TOKEN)}`);

  const { deps } = acknowledgeFixture("token-independent-of-by");
  const planned = invokeCaptured(["po-authority-acknowledge-plan", "--runner", "codex", "--by", "André"], deps);
  assert.equal(planned.status, 0, planned.err);
  const plan = JSON.parse(planned.out);
  assert.equal(plan.by, "André", "a non-ASCII --by value must still be accepted and planned");

  // Typing the (non-ASCII, disclosed) --by value back is refused: the gate no
  // longer compares against it.
  const typedByValue = invokeCaptured(acknowledgedApplyArgs(plan),
    { ...deps, isattyFn: () => true, readLineFn: () => plan.by });
  assert.equal(typedByValue.status, 1, typedByValue.err);
  assert.ok(typedByValue.err.includes("CHAT-GATE-CONFIRMATION-MISMATCH"), typedByValue.err);

  // Typing the fixed token succeeds -- independent of what --by was.
  const typedToken = invokeCaptured(acknowledgedApplyArgs(plan),
    { ...deps, isattyFn: () => true, readLineFn: () => PO_ACK_APPLY_CONFIRMATION_TOKEN });
  assert.equal(typedToken.status, 0, typedToken.err);
}

// AGY-CF-BL15: the disclosure must still show the human's name unchanged,
// even though the COMPARED value no longer is it (acceptance criterion: "the
// disclosure still shows the human name, unchanged, so the audit trail is
// not reduced").
{
  const { deps } = acknowledgeFixture("disclosure-unchanged");
  const planned = invokeCaptured(["po-authority-acknowledge-plan", "--runner", "codex", "--by", "Jordan Rivera"], deps);
  assert.equal(planned.status, 0, planned.err);
  const plan = JSON.parse(planned.out);
  let capturedPrompt = null;
  const attendedDeps = {
    ...deps, isattyFn: () => true,
    readLineFn: (prompt) => { capturedPrompt = prompt; return PO_ACK_APPLY_CONFIRMATION_TOKEN; },
  };
  const applied = invokeCaptured(acknowledgedApplyArgs(plan), attendedDeps);
  assert.equal(applied.status, 0, applied.err);
  assert.ok(capturedPrompt !== null, "the confirmation prompt must be built and shown");
  assert.ok(capturedPrompt.includes(`by: ${plan.by}`),
    `the disclosed human name must still appear unchanged in the confirmation summary: ${capturedPrompt}`);
  // Durable audit trail: the persisted acknowledgement still records the real
  // human name, never the fixed token.
  const stateAfter = JSON.parse(readFileSync(statePath(deps.dir), "utf8"));
  assert.equal(stateAfter.poGateAcknowledgement.by, "Jordan Rivera",
    "the durable acknowledgement record must keep the disclosed human name, not the confirmation token");
}

// NVA-STAGINGBOLT-1: a plan submission or approval whose plan or spec path
// resolves inside the onboarding staging directory must be refused -- the
// generated staging files' own banner says they are NOT yet bound as project
// authority (backlog:
// 2026-08-27-plan-approval-binds-a-staging-draft-as-project-authority.md).
// Fixture shape mirrors acknowledgeFixture() above: a state/continuity pair
// already bound to a plan/spec pair, deps mocking poGateAuthority/poGateProfile
// so no real onboarded project tree is needed.
// C75 G (GW-12): submit-plan of an epic/feature plan needs a design review receipt over the current PRD and Spec bytes. A fixture that
// reaches submit-plan writes a real receipt (the library's own bytes) beside the PRD, exactly where the review course puts it.
function writeDesignReviewReceiptFixture({ root, featureId, planPath, specPath, round = 1, previous = null, prdBytes = null, specBytes = null }) {
  const directory = planPath.slice(0, planPath.lastIndexOf("/"));
  const sourceOf = (path, bytes) => ({ path, sha256: sha256Hex(bytes ?? readFileSync(join(root, path))) });
  const created = createDesignReviewReceipt({
    featureId, previous, reviewedAt: "2026-08-27T09:00:00.000Z", reviewer: { runner: "codex", model: "gpt-6-luna" },
    sources: { prd: sourceOf(planPath, prdBytes), spec: sourceOf(specPath, specBytes), companions: [] },
    report: { path: `${directory}/design-review-${round}.md`, sha256: sha256Hex(Buffer.from(`report ${featureId} ${round}\n`)) },
    openFindingIds: [],
  });
  assert.equal(created.ok, true, JSON.stringify(created));
  const path = `${directory}/design-review-${round}.receipt.json`;
  writeFileSync(join(root, path), created.bytes);
  return { path, bytes: created.bytes };
}

function planAuthorityFixture({ featureId, planPath, specPath, advisorUnavailable = false, designReview = true, now = "2026-08-27T10:00:00.000Z" }) {
  const root = mktempProjectDir();
  mkdirSync(join(root, "project"), { recursive: true });
  mkdirSync(join(root, planPath, ".."), { recursive: true });
  mkdirSync(join(root, specPath, ".."), { recursive: true });
  const specBytes = Buffer.from("# Technical Spec\nOrdinary fixture authority.\n", "utf8");
  const specSha256 = sha256Hex(specBytes);
  const planBytes = Buffer.from(`<!-- po-language: en -->\n<!-- technical-spec-sha256: ${specSha256} -->\n# PRD\n${featureId}\n`, "utf8");
  const planSha256 = sha256Hex(planBytes);
  writeFileSync(join(root, specPath), specBytes);
  writeFileSync(join(root, planPath), planBytes);
  if (designReview) writeDesignReviewReceiptFixture({ root, featureId, planPath, specPath, prdBytes: planBytes, specBytes });
  const sourceFiles = {
    input: [`${planPath.slice(0, planPath.lastIndexOf("/"))}/design-input.md`, Buffer.from(`Original request for ${featureId}.\n`, "utf8")],
    prd: [planPath, planBytes],
    spec: [specPath, specBytes],
    design: [`${planPath.slice(0, planPath.lastIndexOf("/"))}/design.md`, Buffer.from(`Revised design for ${featureId}.\n`, "utf8")],
    traceability: [`${planPath.slice(0, planPath.lastIndexOf("/"))}/traceability.md`, Buffer.from(`Every requirement for ${featureId} is mapped.\n`, "utf8")],
  };
  const sources = Object.fromEntries(Object.entries(sourceFiles).map(([name, [path, bytes]]) => [name, {
    path, sha256: sha256Hex(bytes),
  }]));
  for (const [name, [path, bytes]] of Object.entries(sourceFiles)) {
    if (name === "prd" || name === "spec") continue;
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), bytes);
  }
  const advisorReceipt = {
    schema: "pipeline.advisory-receipt.v1",
    receiptId: `advisor-${featureId}`,
    dispatch: { dispatchId: `advisor-${featureId}`, queueRevision: 0, candidateCommit: candidate.commit, candidateTree: candidate.tree },
    duty: "advisory", profile: "feature",
    configuredRoute: { runner: "codex", selector: { kind: "model-id", value: "gpt-6-sol" }, effort: "high" },
    adapter: "consult",
    observed: advisorUnavailable
      ? { status: "unavailable", identity: null }
      : { status: "answered", identity: { provider: "openai", modelId: "gpt-6-sol", effort: "high" } },
    questionSha256: designWorkflowAdvisorQuestionSha256(sources),
    answerSha256: advisorUnavailable ? null : "c".repeat(64),
    fallback: advisorUnavailable
      ? { reason: "consult-unavailable", redactedErrorClass: "unavailable" }
      : { reason: "none", redactedErrorClass: null }, emittedAtMs: 1,
  };
  const advisorPath = `${planPath.slice(0, planPath.lastIndexOf("/"))}/evidence/advisor.json`;
  const readinessPath = `${planPath.slice(0, planPath.lastIndexOf("/"))}/evidence/readiness.json`;
  const attemptTrailPath = `${planPath.slice(0, planPath.lastIndexOf("/"))}/evidence/advisor-attempts.json`;
  mkdirSync(join(root, advisorPath, ".."), { recursive: true });
  const advisorBytes = Buffer.from(`${JSON.stringify(advisorReceipt)}\n`, "utf8");
  writeFileSync(join(root, advisorPath), advisorBytes);
  const attemptTrail = advisorUnavailable ? createAdvisoryAttemptTrail({
    receipt: advisorReceipt,
    receiptBytes: advisorBytes,
    attempts: [{ adapter: "consult", kind: "consult", runner: "codex", status: "unavailable" }],
  }) : null;
  const attemptTrailBytes = attemptTrail === null ? null : Buffer.from(`${JSON.stringify(attemptTrail)}\n`, "utf8");
  if (attemptTrailBytes !== null) writeFileSync(join(root, attemptTrailPath), attemptTrailBytes);
  const readinessReport = {
    schema: "pipeline.design-readiness-receipt.v1",
    dispatchId: `readiness-${featureId}`, runner: "codex",
    candidate, sources, outcome: "ready-for-po-review",
    findings: [{ code: "TRACE-OK", severity: "non-blocking", summary: "Traceability is complete." }],
    unresolvedChoices: [], summary: "The exact input, PRD and Spec are covered by the revised design.",
  };
  const readinessReceipt = {
    ...readinessReport,
    hostExecution: {
      schema: "pipeline.design-readiness-host-execution.v1", runner: "codex",
      repoFingerprint: "4".repeat(64), selectionId: `css_${"a".repeat(25)}e`,
      selectionSha256: "5".repeat(64), executionReceiptSha256: "6".repeat(64),
      dutyReceiptSha256: designReadinessReportSha256(readinessReport),
      route: { model: "gpt-6-luna", effort: "high", sourceSha256: "8".repeat(64), candidateCommit: candidate.commit },
    },
  };
  const readinessBytes = Buffer.from(`${JSON.stringify(readinessReceipt)}\n`, "utf8");
  writeFileSync(join(root, readinessPath), readinessBytes);
  const packagePath = `${planPath.slice(0, planPath.lastIndexOf("/"))}/evidence/design-workflow-package.json`;
  const workflowPackage = {
    schema: "pipeline.design-workflow-package.v1", featureId,
    authoringDispatchId: `authoring-${featureId}`, candidate, sources,
    advisor: advisorUnavailable ? {
      status: "unavailable", runner: "codex", nativeAvailable: false,
      receipt: { path: advisorPath, sha256: sha256Hex(advisorBytes) },
      attemptTrail: { path: attemptTrailPath, sha256: sha256Hex(attemptTrailBytes) },
      disposition: null,
      exception: { status: "proposed", failureCode: "capacity-unavailable", rationale: "The Advisor route was attempted and recorded as unavailable; independent design readiness is complete for the PO's one final review." },
    } : {
      status: "answered", runner: "codex", nativeAvailable: false,
      receipt: { path: advisorPath, sha256: sha256Hex(advisorBytes) },
      attemptTrail: null,
      disposition: { decision: "accept", rationale: "The advice is reflected in the revised design." },
      exception: null,
    },
    readiness: { path: readinessPath, sha256: sha256Hex(readinessBytes), dispatchId: readinessReceipt.dispatchId },
    createdAt: "2026-08-27T10:00:00.000Z",
  };
  writeFileSync(join(root, packagePath), `${JSON.stringify(workflowPackage)}\n`);
  const poTestKey = generateKeyPairSync("ed25519");
  const poTestPublicKey = poTestKey.publicKey.export({ type: "spki", format: "pem" }).toString();
  const poTestAnchor = {
    keyReference: "plan-authority-fixture-key",
    publicKeySha256: sha256Hex(Buffer.from(poTestPublicKey)),
  };
  const profile = {
    schema: "pipeline.po-gate-authority-evidence.v1", humanFacing: "en",
    sourceSha256: "1".repeat(64), runtimeSha256: "2".repeat(64),
    receiptSha256: "3".repeat(64), repositoryFingerprint: "4".repeat(64),
  };
  const continuity = {
    schema: "pipeline.continuity.v0", featureId, revision: 0,
    runtime: { humanFacingLanguage: "en", activeDuty: "Coordinator", sessionCleanup: null },
    authority: { prd: { path: planPath, sha256: planSha256 }, spec: { path: specPath, sha256: specSha256 }, result: null },
    queueHead: { packageId: "initial-planning", actionId: "review-plan", nextAction: "review", productRetryCount: 0, environmentRerouteCount: 0, dispatch: null },
    blocker: null, acknowledgedFinal: null, resume: { mode: "immediate", sourceRevision: 0, reasonCode: "active-turn" }, recovery: null, decisionTxn: null,
    capacity: { concurrencyLimit: 4, reservedCriticSlots: 1, reservedRecoverySlots: 1, fallbackPolicy: "defer" },
  };
  const state = {
    schema: SCHEMA_ID, activeFeature: { id: featureId, planPath, phase: "design" }, planApproved: false,
    continuity, updatedAt: now,
  };
  writeFileSync(statePath(root), JSON.stringify(state, null, 2) + "\n");
  const deps = {
    dir: root, now: () => now,
    gitCandidate: () => ({ ok: true, ...candidate }),
    designWorkflowPackagePath: packagePath,
    designWorkflowTestKey: { privateKey: poTestKey.privateKey, publicKey: poTestPublicKey },
    verifyDesignReadinessHostExecution: ({ hostExecution, readinessReceipt: report }) =>
      hostExecution?.runner === "codex" && hostExecution.dutyReceiptSha256 === designReadinessReportSha256(report)
        ? { ok: true } : { ok: false, code: "DWP-TEST-HOST-BINDING" },
    readCriticalHumanProofPolicy: () => ({ ok: true, trustAnchors: [poTestAnchor] }),
    designAdvisoryAdmission: () => ({ ok: true, id: "a".repeat(64) }),
    // D165-S4: submit-plan now consults architecture readiness; the shared fixture has no
    // architecture map, so it supplies a ready stub (the D165-S4 cases override it).
    architectureEntryReadiness: () => ({ status: "ready", code: null, nextAction: null }),
    poGateProfile: () => ({ ok: true, value: profile }),
    poGateAuthority: () => ({
      ok: true,
      value: { ...profile, schema: "pipeline.po-gate-authority.v2", planPath, planSha256, specPath, specSha256 },
    }),
  };
  return { root, deps, planPath, specPath, planSha256, specSha256 };
}

function presentFeaturePlanArgs(deps, by = "coordinator") {
  return ["present-plan", "--by", by, "--design-workflow-package", deps.designWorkflowPackagePath];
}

// QG-04 justification (E12, ADR-0085): the design-workflow-package presentation route is
// retired. Cases that drove it are retargeted to the retirement contract: the retired
// route must refuse with DWP-PRESENT-RETIRED and record nothing. The downstream steps that
// depended on a presented package stay in the file under `if (RETIRED_ROUTE_TAIL_LIVE)`
// until they are re-expressed on present-plan --review-receipt; they are not deleted.
const RETIRED_ROUTE_TAIL_LIVE = false;
function assertPresentRetired(root, deps) {
  const before = readFileSync(statePath(root), "utf8");
  const attempt = capturedStderr(() => run(presentFeaturePlanArgs(deps), deps));
  assert.equal(attempt.result, 2, `retired present-plan route must refuse: ${attempt.lines.join(" ")}`);
  assert.ok(attempt.lines.some((line) => line.includes("DWP-PRESENT-RETIRED")),
    `refusal must name DWP-PRESENT-RETIRED: ${attempt.lines.join(" ")}`);
  assert.ok(attempt.lines.some((line) => line.includes("present-plan --review-receipt")),
    `refusal must name the replacement route: ${attempt.lines.join(" ")}`);
  assert.equal(readFileSync(statePath(root), "utf8"), before, "a retired-route refusal must not mutate state");
}

// C75 G (GW-12; greenfield 070_15; AC-264 is the closest accepted criterion, PRD and Spec unchanged): submit-plan of an epic or feature plan refuses while no design review
// receipt exists for the current PRD and Spec bytes, names the review command as the repair and the reason (a PRD or Spec edit after the submission is refused until
// cancel-submitted-plan), writes nothing and asks the PO for nothing. A mini plan has no design review. A stale receipt names the next round; after the last policy round the
// PO signs the open state knowingly, so the refusal never becomes a dead end.
{
  const featureId = "c75-g-review-first";
  const planPath = `specs/${featureId}/prd_${featureId}.md`;
  const specPath = `specs/${featureId}/spec.md`;
  const submit = (fixture, profile = "feature") => capturedStderr(() => run(["submit-plan", "--by", "coordinator", "--profile", profile], fixture.deps));
  const bare = (id = featureId) => planAuthorityFixture({ featureId: id, planPath: `specs/${id}/prd_${id}.md`, specPath: `specs/${id}/spec.md`, designReview: false });
  for (const profile of ["feature", "epic"]) {
    const none = bare(`${featureId}-${profile}`);
    const before = readFileSync(statePath(none.root), "utf8");
    const refused = submit(none, profile);
    const text = refused.lines.join("\n");
    assert.equal(refused.result, 2, `${profile}: ${text}`);
    assert.ok(text.includes("PLAN-SUBMIT-REVIEW-MISSING"), `${profile}: the refusal is typed: ${text}`);
    assert.ok(text.includes("prepare-dispatch.mjs") && text.includes("design-review") && text.includes("design-review-receipt.mjs"), `${profile}: it names the review command: ${text}`);
    assert.ok(text.includes("cancel-submitted-plan"), `${profile}: it says why the order matters: ${text}`);
    assert.ok(!/ask the PO|PO decision|PO approval/u.test(text), `${profile}: it asks the PO for nothing: ${text}`);
    assert.equal(readFileSync(statePath(none.root), "utf8"), before, `${profile}: the refusal writes nothing`);
  }
  // A receipt over the current bytes admits the submission; the same plan as a mini needs none.
  const reviewed = planAuthorityFixture({ featureId, planPath, specPath });
  assert.equal(submit(reviewed).result, 0, "a current receipt admits submit-plan");
  assert.equal(submit(bare(`${featureId}-mini`), "mini").result, 0, "a mini plan has no design review");
  // A receipt that belongs to another feature is not this feature's review.
  const other = bare(`${featureId}-other`);
  const foreign = writeDesignReviewReceiptFixture({ root: other.root, featureId: "some-other-feature", planPath: other.planPath, specPath: other.specPath });
  assert.ok(foreign.path.length > 0);
  const foreignRefusal = submit(other);
  assert.equal(foreignRefusal.result, 2, foreignRefusal.lines.join("\n"));
  assert.ok(foreignRefusal.lines.join("\n").includes("PLAN-SUBMIT-REVIEW-MISSING"), "another feature's receipt does not count");
  // A receipt over other bytes is stale: the next round is named with --previous, nothing is written.
  const stale = bare(`${featureId}-stale`);
  const first = writeDesignReviewReceiptFixture({ root: stale.root, featureId: `${featureId}-stale`, planPath: stale.planPath, specPath: stale.specPath, prdBytes: Buffer.from("an earlier PRD\n") });
  const staleBefore = readFileSync(statePath(stale.root), "utf8");
  const staleRefusal = submit(stale);
  const staleText = staleRefusal.lines.join("\n");
  assert.equal(staleRefusal.result, 2, staleText);
  assert.ok(staleText.includes("PLAN-SUBMIT-REVIEW-STALE") && staleText.includes(first.path) && staleText.includes("--previous") && staleText.includes("round 2"), `a stale receipt names the next round: ${staleText}`);
  assert.equal(readFileSync(statePath(stale.root), "utf8"), staleBefore, "the stale refusal writes nothing");
  // A new round over the current bytes admits it.
  writeDesignReviewReceiptFixture({ root: stale.root, featureId: `${featureId}-stale`, planPath: stale.planPath, specPath: stale.specPath, round: 2, previous: first });
  assert.equal(submit(stale).result, 0, "a delta round over the current bytes admits submit-plan");
  // After the last policy round nothing more can be reviewed, so the open state is not a dead end.
  const capped = bare(`${featureId}-capped`);
  let previous = null;
  for (const round of [1, 2, 3]) {
    previous = writeDesignReviewReceiptFixture({ root: capped.root, featureId: `${featureId}-capped`, planPath: capped.planPath, specPath: capped.specPath, round, previous, prdBytes: Buffer.from(`PRD of round ${round}\n`) });
  }
  assert.equal(submit(capped).result, 0, "a stale chain at the last policy round is signed knowingly, never a dead end");
}

// C30F-G3B (AC-108, PO 2026-11-16): the plan gate before the signature (present-plan) refuses a missing required scanner in a standard project
// (no stakes stated) that has not opted the security gate out, names the repair, and writes nothing; a recorded deferral or exception answers it.
{
  const featureId = "c30f-g3b-plan-gate";
  const planPath = `specs/${featureId}/prd_${featureId}.md`;
  const specPath = `specs/${featureId}/spec.md`;
  const { root, deps } = planAuthorityFixture({ featureId, planPath, specPath });
  assert.equal(capturedStderr(() => run(["submit-plan", "--by", "coordinator", "--profile", "feature"], deps)).result, 0);
  const missing = { results: [{ tool: "gitleaks", status: "binary_missing", guidance: "Install gitleaks." }] };
  const before = readFileSync(statePath(root), "utf8");
  const present = (extra) => capturedStderr(() => run(["present-plan", "--by", "coordinator"], { ...deps, toolchainPreflight: () => missing, readToolDeferral: () => null, ...extra }));
  const refused = present({});
  const refusedText = refused.lines.join("\n");
  assert.equal(refused.result, 2, refusedText);
  assert.ok(refusedText.includes("SEC-CLOSE-SCANNER-NOT-EXECUTED") && refusedText.includes("gitleaks") && refusedText.includes("Install gitleaks."), `the plan gate names the missing scanner: ${refusedText}`);
  assert.ok(refusedText.includes("docs/toolchain.md#gitleaks") && refusedText.includes("toolchain-defer.mjs --tool gitleaks --answer"), `and the install route and the deferral command: ${refusedText}`);
  assert.ok(!refusedText.includes("calibrated critical"), `a standard project is not told it is calibrated critical: ${refusedText}`);
  assert.equal(readFileSync(statePath(root), "utf8"), before, "the refusal writes nothing");
  // A machine-local deferral passes the scanner point and still gets its notice (the other points of the gate may still be open here).
  const deferred = present({ readToolDeferral: (tool) => (tool === "gitleaks" ? { deferredAt: "2026-11-16T10:00:00.000Z", answer: "later" } : null) });
  const deferredText = deferred.lines.join("\n");
  assert.ok(!deferredText.includes("SEC-CLOSE-SCANNER-NOT-EXECUTED"), `a recorded deferral passes the plan gate: ${deferredText}`);
  assert.ok(deferredText.includes("Notice: gitleaks is not ready (binary_missing)"), `and gets its notice: ${deferredText}`);
  // An opted-out project is not refused for the scanner either.
  const optedOut = present({ toolchainPreflight: () => ({ ...missing, securityGate: "off" }) });
  assert.ok(!optedOut.lines.join("\n").includes("SEC-CLOSE-SCANNER-NOT-EXECUTED"), optedOut.lines.join("\n"));
  assert.ok(optedOut.lines.join("\n").includes("Notice: gitleaks is not ready (binary_missing)"), optedOut.lines.join("\n"));
}

// C68 D8 R5 (AC-191 binding; Claude greenfield report row R5): present-plan runs the PRD boundary preview (architecture-boundary-check --preview-prd) before the
// plan is shown. A design whose proposed modules the tracked tree already violates refuses with the typed code and the findings, and writes nothing; a passing
// preview, and a preview that cannot decide (no design block, no Git work tree), never refuse by themselves.
{
  const featureId = "c68-d8-boundary-preview";
  const planPath = `specs/${featureId}/prd_${featureId}.md`;
  const specPath = `specs/${featureId}/spec.md`;
  const { root, deps } = planAuthorityFixture({ featureId, planPath, specPath });
  assert.equal(capturedStderr(() => run(["submit-plan", "--by", "coordinator", "--profile", "feature"], deps)).result, 0);
  const before = readFileSync(statePath(root), "utf8");
  const previews = [];
  const present = (preview) => capturedStderr(() => run(["present-plan", "--by", "coordinator"], { ...deps, previewArchitectureBoundaries: (request) => { previews.push(request); return preview; } }));
  const refused = present({ status: "findings", counts: { sourceFiles: 3, modules: 1, violations: 1 }, violations: [{ rule: "forbidden-dependency", module: "ui", file: "src/ui.mjs", target: "src/store.mjs" }] });
  const refusedText = refused.lines.join("\n");
  assert.equal(refused.result, 2, refusedText);
  assert.ok(refusedText.includes("ARCHITECTURE-BOUNDARY-PREVIEW-REFUSED") && refusedText.includes("src/ui.mjs") && refusedText.includes("architecture-boundary-check.mjs"), `the refusal names the code, the finding and the check: ${refusedText}`);
  assert.equal(previews[0].prd, planPath, "the preview reads the submitted PRD");
  assert.equal(readFileSync(statePath(root), "utf8"), before, "the refusal writes nothing");
  for (const preview of [{ status: "pass", counts: { sourceFiles: 3, modules: 1, violations: 0 }, violations: [] }, { status: "design-unavailable", code: "PREVIEW-DESIGN-UNAVAILABLE", violations: [] }, { status: "unavailable", violations: [] }]) {
    assert.ok(!present(preview).lines.join("\n").includes("ARCHITECTURE-BOUNDARY-PREVIEW-REFUSED"), `${preview.status} does not refuse by itself`);
  }
  const mini = planAuthorityFixture({ featureId: "c68-d8-boundary-mini", planPath: "specs/c68-d8-boundary-mini/prd.md", specPath: "specs/c68-d8-boundary-mini/spec.md" });
  assert.equal(capturedStderr(() => run(["submit-plan", "--by", "coordinator", "--profile", "mini"], mini.deps)).result, 0);
  let miniPreviews = 0;
  assert.equal(capturedStderr(() => run(["present-plan", "--by", "coordinator"], { ...mini.deps, previewArchitectureBoundaries: () => { miniPreviews += 1; return { status: "findings", violations: [] }; } })).result, 0);
  assert.equal(miniPreviews, 0, "a mini plan carries no architecture design, so it is never previewed");
}

// C71 R3b (AC-264; follow-up of C71-S): a ready plan hand-off may carry advisories (inspectPlanDeliveryHandoff -> `advisories`, never a refusal). submit-plan and
// present-plan print each one as ONE line and carry on: the verb succeeds exactly as it does without the advisory, and a verdict without advisories prints none.
{
  const featureId = "c71-r3b-handoff-advisory";
  const planPath = `specs/${featureId}/prd_${featureId}.md`;
  const specPath = `specs/${featureId}/spec.md`;
  const { root, deps } = planAuthorityFixture({ featureId, planPath, specPath });
  const advisory = { code: "PLR-HANDOFF-USER-GUIDE-MISSING", message: "the PRD names a non-technical audience,\nbut the Spec has no user-guide criterion (advisory, never a block)" };
  const ready = (advisories) => () => ({ ok: true, code: "PLR-HANDOFF-READY", admittedCriteria: ["AC-1"], checks: [], ...(advisories === undefined ? {} : { advisories }) });
  const advisoryLines = (attempt) => attempt.lines.join("\n").split("\n").filter((line) => line.includes("PLR-HANDOFF-USER-GUIDE-MISSING"));
  const plain = capturedStderr(() => run(["submit-plan", "--by", "coordinator", "--profile", "feature"], { ...deps, inspectPlanDeliveryHandoff: ready() }));
  assert.equal(plain.result, 0, plain.lines.join("\n"));
  assert.deepEqual(advisoryLines(plain), [], "a hand-off without advisories prints none");
  assert.equal(capturedStderr(() => run(["reopen-design", "--by", "po-test"], deps)).result, 0);
  const submitted = capturedStderr(() => run(["submit-plan", "--by", "coordinator", "--profile", "feature"], { ...deps, now: () => "2026-08-27T11:00:00.000Z", inspectPlanDeliveryHandoff: ready([advisory]) }));
  assert.equal(submitted.result, 0, `an advisory never refuses submit-plan: ${submitted.lines.join("\n")}`);
  const submitLines = advisoryLines(submitted);
  assert.equal(submitLines.length, 1, `submit-plan prints the advisory as one line: ${submitted.lines.join("\n")}`);
  assert.ok(submitLines[0].includes("non-technical audience") && submitLines[0].includes("user-guide criterion"), `the line carries the whole message: ${submitLines[0]}`);
  const presented = capturedStderr(() => run(["present-plan", "--by", "coordinator"], { ...deps, previewArchitectureBoundaries: () => ({ status: "pass", violations: [] }), inspectPlanDeliveryHandoff: ready([advisory]) }));
  const presentLines = advisoryLines(presented);
  assert.equal(presentLines.length, 1, `present-plan prints the advisory as one line: ${presented.lines.join("\n")}`);
  assert.ok(!presented.lines.join("\n").includes("present-plan refused (PLR-HANDOFF"), "an advisory never turns present-plan into a hand-off refusal");
  void root;
}

// Claude greenfield 2026-11-08: a second reopen of a NEW submission records its own time, not the first reopen's.
{
  const featureId = "reopen-own-time";
  const planPath = `specs/${featureId}/prd_${featureId}.md`;
  const specPath = `specs/${featureId}/spec.md`;
  const { root, deps } = planAuthorityFixture({ featureId, planPath, specPath, now: "2026-08-27T10:00:00.000Z" });
  assert.equal(capturedStderr(() => run(["submit-plan", "--by", "coordinator", "--profile", "feature"], deps)).result, 0);
  assert.equal(capturedStderr(() => run(["reopen-design", "--by", "po-test"], deps)).result, 0);
  const laterDeps = { ...deps, now: () => "2026-08-27T11:00:00.000Z" };
  assert.equal(capturedStderr(() => run(["submit-plan", "--by", "coordinator", "--profile", "feature"], laterDeps)).result, 0);
  assert.equal(capturedStderr(() => run(["reopen-design", "--by", "po-test"], laterDeps)).result, 0);
  assert.equal(JSON.parse(readFileSync(statePath(root), "utf8")).planInvalidation.invalidatedAt, "2026-08-27T11:00:00.000Z");
}

function approveFeaturePlanArgs(root, by = "po-test") {
  const state = JSON.parse(readFileSync(statePath(root), "utf8"));
  return ["approve-plan", "--by", by, "--design-workflow-approval-request", state.planPresentation.designWorkflowApprovalRequestPath];
}

function signPresentedFeaturePlan(root, deps) {
  const state = JSON.parse(readFileSync(statePath(root), "utf8"));
  const requestPath = state.planPresentation.designWorkflowApprovalRequestPath;
  const request = JSON.parse(readFileSync(join(root, requestPath), "utf8"));
  const proof = {
    schema: "pipeline.po-approval-proof.v1",
    intentSha256: request.approvalIntent.sha256,
    keyReference: "plan-authority-fixture-key",
    publicKey: deps.designWorkflowTestKey.publicKey,
    signatureBase64: sign(null, Buffer.from(request.approvalIntent.sha256), deps.designWorkflowTestKey.privateKey).toString("base64"),
  };
  const proofPath = requestPath.replace("request-", "proof-");
  writeFileSync(join(root, proofPath), `${JSON.stringify(proof)}\n`);
}

function attendedFeaturePlanDeps(root, deps) {
  const state = JSON.parse(readFileSync(statePath(root), "utf8"));
  const confirmation = `approve-${state.planPresentation.designWorkflowPackageSha256.slice(0, 12)}`;
  return { ...deps, isattyFn: () => true, readLineFn: () => confirmation };
}

// G25: the real submit producer must reject before any State mutation.
for (const scenario of ["missing-head", "malformed-criterion", "missing-source", "drifted-source", "candidate-drift-before-commit", "source-drift-before-commit", "authored"]) {
  const fixture = planAuthorityFixture({ featureId: `g25-${scenario}`, planPath: `specs/g25-${scenario}/prd.md`, specPath: `specs/g25-${scenario}/spec.md` });
  const { root, deps, specPath } = fixture;
  try {
    const originalAuthority = deps.poGateAuthority().value;
    const spec = "# Technical Spec\n\n## Acceptance criteria\n\n| # | Criterion | Evidence |\n|---|---|---|\n| " + (scenario === "malformed-criterion" ? "AC-01" : "AC-1") + " | WHEN submitted, the system SHALL bind authored source. | evidence |\n";
    writeFileSync(join(root, specPath), spec);
    const authority = { ...originalAuthority, specSha256: sha256Hex(Buffer.from(spec)) };
    const selectedDeps = { ...deps, poGateAuthority: () => ({ ok: true, value: authority }),
      ...(scenario === "missing-head" ? { gitCandidate: () => ({ ok: false }) } : {}) };
    if (scenario.endsWith("before-commit")) {
      let observations = 0;
      selectedDeps.gitCandidate = () => {
        observations += 1;
        if (observations === 2 && scenario === "source-drift-before-commit") writeFileSync(join(root, specPath), spec + "Concurrent edit.\n");
        return { ok: true, ...candidate, ...(observations === 2 && scenario === "candidate-drift-before-commit" ? { commit: "f".repeat(40) } : {}) };
      };
    }
    if (scenario === "missing-source") rmSync(join(root, specPath));
    if (scenario === "drifted-source") writeFileSync(join(root, specPath), spec + "Unexpected edit.\n");
    const before = readFileSync(statePath(root), "utf8");
    const attempt = capturedStderr(() => run(["submit-plan", "--by", "coordinator", "--profile", "mini"], selectedDeps));
    assert.equal(attempt.result, scenario === "authored" ? 0 : 2, `${scenario}: ${attempt.lines.join(" ")}`);
    if (scenario !== "authored") assert.equal(readFileSync(statePath(root), "utf8"), before, scenario);
    else assert.equal(JSON.parse(readFileSync(statePath(root), "utf8")).planSubmission.specSha256, authority.specSha256);
  } finally { rmSync(root, { recursive: true, force: true }); }
}

// Scenario 1: submit-plan is refused when the plan path resolves inside the
// staging directory (both plan and spec staged -- the exact live shape).
{
  const featureId = "stagingbolt-submit-plan";
  const planPath = `${INTAKE_STAGING_DIRNAME}/prd_${featureId}.md`;
  const specPath = `${INTAKE_STAGING_DIRNAME}/spec.md`;
  const { root, deps } = planAuthorityFixture({ featureId, planPath, specPath });
  const attempt = capturedStderr(() => run(["submit-plan", "--by", "coordinator", "--profile", "feature"], deps));
  assert.equal(attempt.result, 2, attempt.lines.join(" "));
  assert.ok(attempt.lines.some((line) => line.includes(PLAN_AUTHORITY_STAGING_CODE)),
    `refusal must name the typed staging code: ${attempt.lines.join(" ")}`);
  assert.ok(attempt.lines.some((line) => line.includes(PLAN_AUTHORITY_PROMOTION_SUBCOMMAND)),
    `refusal must name the real promotion action: ${attempt.lines.join(" ")}`);
  const state = JSON.parse(readFileSync(statePath(root), "utf8"));
  assert.equal(state.planSubmission, undefined, "a refused submission must not be recorded");
}

// Scenario 2: submit-plan is refused when ONLY the spec path resolves inside
// staging -- the plan path is an ordinary specs/<feature>/ path. Proves the
// refusal checks both paths independently, not just the plan path.
{
  const featureId = "stagingbolt-submit-spec";
  const planPath = `specs/${featureId}/prd_${featureId}.md`;
  const specPath = `${INTAKE_STAGING_DIRNAME}/spec.md`;
  const { deps } = planAuthorityFixture({ featureId, planPath, specPath });
  const attempt = capturedStderr(() => run(["submit-plan", "--by", "coordinator", "--profile", "feature"], deps));
  assert.equal(attempt.result, 2, attempt.lines.join(" "));
  assert.ok(attempt.lines.some((line) => line.includes(PLAN_AUTHORITY_STAGING_CODE)),
    `a staged spec path alone must also be refused: ${attempt.lines.join(" ")}`);
}

// Scenario 3: approve-plan refuses a staging-bound submission INDEPENDENTLY
// of submit-plan's own gate -- the submission here is bound directly into
// state (bypassing the submit-plan CLI), simulating a submission written
// before this bolt existed or by any other path. Defense in depth: each
// writer must refuse on its own, not rely on the other having refused first.
{
  const featureId = "stagingbolt-approve";
  const planPath = `${INTAKE_STAGING_DIRNAME}/prd_${featureId}.md`;
  const specPath = `${INTAKE_STAGING_DIRNAME}/spec.md`;
  const { root, deps, planSha256, specSha256 } = planAuthorityFixture({ featureId, planPath, specPath });
  const state = JSON.parse(readFileSync(statePath(root), "utf8"));
  state.planSubmission = {
    schema: "pipeline.plan-submission.v1",
    featureId, planPath, planSha256, specPath, specSha256,
    profile: "feature", profileSha256: sha256Hex("profile"),
    submittedBy: "coordinator", submittedAt: "2026-08-27T10:01:00.000Z",
  };
  writeFileSync(statePath(root), JSON.stringify(state, null, 2) + "\n");
  const attempt = capturedStderr(() => run(["approve-plan", "--by", "po-test"], deps));
  assert.equal(attempt.result, 2, attempt.lines.join(" "));
  assert.ok(attempt.lines.some((line) => line.includes(PLAN_AUTHORITY_STAGING_CODE)),
    `approve-plan must independently refuse a staging-bound submission: ${attempt.lines.join(" ")}`);
  assert.ok(attempt.lines.some((line) => line.includes(PLAN_AUTHORITY_PROMOTION_SUBCOMMAND)),
    `refusal must name the real promotion action: ${attempt.lines.join(" ")}`);
  const after = JSON.parse(readFileSync(statePath(root), "utf8"));
  assert.equal(after.planApproved, false, "a refused approval must not flip planApproved");
}

// Scenario 4 (regression guard, DoD "would fail if the bolt were too
// broad"): an ordinary specs/<feature>/ plan+spec pair is unaffected --
// submit-plan and approve-plan both succeed end to end.
{
  const featureId = "stagingbolt-ordinary";
  const planPath = `specs/${featureId}/prd_${featureId}.md`;
  const specPath = `specs/${featureId}/spec.md`;
  const { root, deps } = planAuthorityFixture({ featureId, planPath, specPath });
  const submitted = capturedStderr(() => run(["submit-plan", "--by", "coordinator", "--profile", "feature"], deps));
  assert.equal(submitted.result, 0, `an ordinary path must not be refused by the staging bolt: ${submitted.lines.join(" ")}`);
  // QG-04 (E12, ADR-0085): retargeted to the retirement contract; see assertPresentRetired.
  assertPresentRetired(root, deps);
  if (RETIRED_ROUTE_TAIL_LIVE) {
    const presented = capturedStderr(() => run(presentFeaturePlanArgs(deps), deps));
    assert.equal(presented.result, 0, `present-plan must succeed for a normal submitted plan: ${presented.lines.join(" ")}`);
    signPresentedFeaturePlan(root, deps);
    const approved = capturedStderr(() => run(approveFeaturePlanArgs(root), deps));
    assert.equal(approved.result, 0, `an ordinary path must not be refused by the staging bolt: ${approved.lines.join(" ")}`);
    const state = JSON.parse(readFileSync(statePath(root), "utf8"));
    assert.equal(state.planApproved, true, "an ordinary specs/ path must approve normally");
    assert.equal(state.planApprovalAttribution, undefined,
      "the default signature posture must not acquire a chat-attribution record");
  }
}

// C18-2: a null verify command is found late (VEP-NO-COMMAND at the first Verify); submit-plan warns, names configure-verify, and still submits.
{
  const featureId = "c18-2-verify-warning";
  const { root, deps } = planAuthorityFixture({ featureId, planPath: `specs/${featureId}/prd_${featureId}.md`, specPath: `specs/${featureId}/spec.md` });
  mkdirSync(join(root, "project"), { recursive: true });
  writeFileSync(join(root, "project", "pipeline.json"), `${JSON.stringify({ project: featureId, verify: null }, null, 2)}\n`);
  const submitted = capturedStderr(() => run(["submit-plan", "--by", "coordinator", "--profile", "feature"], deps));
  assert.equal(submitted.result, 0, `a null verify command must warn, not refuse submit-plan: ${submitted.lines.join(" ")}`);
  // Restated 2026-11-07 (candidate 20, G20-19, QG-04): the named route must be one the lifecycle guard admits at that point;
  // configure-verify was refused while awaiting approval. Same strictness: the exact admitted command is named.
  assert.ok(submitted.lines.some((line) => line.includes("set-phase --phase implementation --verify-command \"<project verify command>\"")),
    `submit-plan must name the admitted set-phase verify route: ${submitted.lines.join(" ")}`);
  assert.ok(!submitted.lines.some((line) => line.includes("configure-verify")), "the refused route is no longer named");
}

// AC-112 (candidate 31, L4 stage 2): a design that declares docs/adr/NNNN-<slug>.md in a module's adrReferences with neither a draft nor an
// accepted record gets a NON-BLOCKING notice from submit-plan that names the exact create-adr commands. Exit code, state and every refusal
// stay what they were: the control run (no declared path) and the declared runs end alike.
{
  const adrNoticeRun = (featureId, references, prepare = () => {}) => {
    const { root, deps } = planAuthorityFixture({ featureId, planPath: `specs/${featureId}/prd_${featureId}.md`, specPath: `specs/${featureId}/spec.md` });
    prepare(root);
    const design = { modules: [{ id: "persistence", adrReferences: references }, { id: "ui", adrReferences: [] }] };
    const withDesign = { ...deps, architectureDesignDraft: () => ({ ok: true, required: true, status: "draft", design }) };
    return { root, ...capturedStderr(() => run(["submit-plan", "--by", "coordinator", "--profile", "feature"], withDesign)) };
  };
  const control = adrNoticeRun("ac112-control", []);
  assert.ok(!control.lines.some((line) => line.includes("--from-design")), "a design that declares no ADR path gets no notice");
  const declared = adrNoticeRun("ac112-declared", ["docs/adr/0002-storage.md"]);
  assert.equal(declared.result, control.result, `the notice never changes the exit code: ${declared.lines.join(" ")}`);
  const notice = declared.lines.join("\n");
  assert.ok(notice.includes(`create-adr.mjs --root ${declared.root} --from-design`), notice);
  assert.ok(notice.includes(`--root ${declared.root} --slug storage --title "Storage"`), notice);
  assert.ok(notice.includes("docs/adr/0002-storage.md"), notice);
  // An accepted record of the same slug under another number (the design names the number before binding assigns it): nothing to hint.
  const accepted = adrNoticeRun("ac112-accepted", ["docs/adr/0002-storage.md"], (root) => {
    mkdirSync(join(root, "docs", "adr"), { recursive: true });
    const body = "# Storage\n";
    writeFileSync(join(root, "docs", "adr", "0001-storage.md"), body);
    writeFileSync(join(root, "docs", "adr", "0001-storage.json"), `${JSON.stringify({ schema: "pipeline.architecture-decision.v1", id: "0001-storage",
      title: "Storage", status: "accepted", digest: sha256Hex(body), scope: "project", date: "2026-11-18" })}\n`);
  });
  assert.ok(!accepted.lines.some((line) => line.includes("--from-design")), `an accepted record of the slug is not listed: ${accepted.lines.join(" ")}`);
}

// C81-W6 (C81-15): greenfield submit-plan warns (non-blocking) with ADR-GREENFIELD-UNRECORDED when neither an accepted ADR nor a bound ADR proposal exists.
{
  const greenfieldRun = (featureId, prepare = () => {}) => {
    const { root, deps } = planAuthorityFixture({ featureId, planPath: `specs/${featureId}/prd_${featureId}.md`, specPath: `specs/${featureId}/spec.md` });
    prepare(root);
    const design = { repositoryKind: "greenfield", modules: [{ id: "app", adrReferences: [] }] };
    const withDesign = { ...deps, architectureDesignDraft: () => ({ ok: true, required: true, status: "draft", design }) };
    return { root, ...capturedStderr(() => run(["submit-plan", "--by", "coordinator", "--profile", "feature"], withDesign)) };
  };
  const unrecorded = greenfieldRun("c81-w6-unrecorded");
  assert.equal(unrecorded.result, 0, `ADR-GREENFIELD-UNRECORDED is a non-blocking warning: ${unrecorded.lines.join(" ")}`);
  const warnText = unrecorded.lines.join("\n");
  assert.match(warnText, /Warning: submit-plan: ADR-GREENFIELD-UNRECORDED/u, warnText);
  assert.ok(warnText.includes("create-adr.mjs") && warnText.includes("bind-adr-proposals.mjs"), warnText);
  assert.ok(!warnText.includes("--selection"), `2-step repair warning must not require --selection: ${warnText}`);

  const withAccepted = greenfieldRun("c81-w6-accepted", (root) => {
    mkdirSync(join(root, "docs", "adr"), { recursive: true });
    const body = "# Runtime\n";
    writeFileSync(join(root, "docs", "adr", "0001-runtime.md"), body);
    writeFileSync(join(root, "docs", "adr", "0001-runtime.json"), `${JSON.stringify({ schema: "pipeline.architecture-decision.v1", id: "0001-runtime",
      title: "Runtime", status: "accepted", digest: sha256Hex(body), scope: "project", date: "2026-12-07" })}\n`);
  });
  assert.equal(withAccepted.result, 0);
  assert.ok(!withAccepted.lines.some((line) => line.includes("ADR-GREENFIELD-UNRECORDED")), withAccepted.lines.join("\n"));

  const withBound = greenfieldRun("c81-w6-bound", (root) => {
    mkdirSync(join(root, "specs", "c81-w6-bound"), { recursive: true });
    writeFileSync(join(root, "specs", "c81-w6-bound", "prospective-architecture.json"), `${JSON.stringify({
      schema: "pipeline.architecture-prospective-materialization.v1",
      decisions: [{ id: "0001-runtime", proposedMarkdown: { path: "docs/adr/draft-runtime.md", sha256: "a".repeat(64) } }],
    })}\n`);
  });
  assert.equal(withBound.result, 0);
  assert.ok(!withBound.lines.some((line) => line.includes("ADR-GREENFIELD-UNRECORDED")), withBound.lines.join("\n"));
}

// D165-S4 (AC-127): submit-plan refuses a brownfield architecture hurdle BEFORE
// the PO signs, instead of letting set-phase implementation refuse it later.
{
  const BROWNFIELD_CODES = [
    "ARCHITECTURE-MAP-MISSING", "ARCHITECTURE-MAP-INVALID", "ARCHITECTURE-FITNESS-MODEL-INVALID",
    "ARCHITECTURE-BASELINE-INVALID", "ARCHITECTURE-ADOPTION-DISPOSITION-REQUIRED",
    "ARCHITECTURE-ADOPTION-MIGRATION-REQUIRED", "ARCHITECTURE-ENTRY-MAP-POINTER-MISSING",
    "ARCHITECTURE-CHECKPOINT-DEBT-OPEN", "ARCHITECTURE-CHECKPOINT-DEBT-UNAVAILABLE",
    "ARCHITECTURE-PLAN-SURFACE-MISSING", "ARCHITECTURE-FITNESS-NOT-READY",
  ];
  const s4Run = (code, extraDeps = {}) => {
    const featureId = "d165-s4-precheck";
    const planPath = `specs/${featureId}/prd_${featureId}.md`;
    const specPath = `specs/${featureId}/spec.md`;
    const { root, deps } = planAuthorityFixture({ featureId, planPath, specPath });
    let calls = 0;
    const seen = [];
    const blocked = code === null ? { status: "ready", code: null, nextAction: null }
      : { status: "blocked", code, message: `fixture ${code}`, nextAction: { kind: "fixture-next-action", code } };
    const stubbed = { ...deps, architectureEntryReadiness: (req) => { calls += 1; seen.push(req); return blocked; }, ...extraDeps };
    const before = readFileSync(statePath(root), "utf8");
    const attempt = capturedStderr(() => run(["submit-plan", "--by", "coordinator", "--profile", "feature"], stubbed));
    return { root, attempt, before, calls: () => calls, seen };
  };
  for (const code of BROWNFIELD_CODES) {
    const { root, attempt, before, calls, seen } = s4Run(code);
    assert.equal(attempt.result, 2, `${code}: ${attempt.lines.join(" ")}`);
    const text = attempt.lines.join("\n");
    assert.ok(text.includes(code), `${code}: stderr must name the code: ${text}`);
    assert.ok(text.includes("fixture-next-action"), `${code}: stderr must name the next action: ${text}`);
    assert.ok(text.includes("No submission or signature request was recorded"), code);
    assert.equal(readFileSync(statePath(root), "utf8"), before, `${code}: State must be byte-identical`);
    assert.equal(calls(), 1, `${code}: readiness seam called exactly once`);
    assert.equal(seen[0].taskScope, `specs/d165-s4-precheck/prd_d165-s4-precheck.md`, `${code}: scoped to the plan path`);
  }
  {
    const { attempt, calls } = s4Run(null);
    assert.equal(attempt.result, 0, `ready readiness must proceed: ${attempt.lines.join(" ")}`);
    assert.equal(calls(), 1, "ready: seam called exactly once");
  }
  for (const code of ["ARCHITECTURE-MATERIALIZATION-REQUIRED", "ARCHITECTURE-DESIGN-PACKAGE-REQUIRED", "ARCHITECTURE-DECISION-APPLICABILITY-BLOCKED", "ARCHITECTURE-FITNESS-UNAVAILABLE"]) {
    const { attempt, calls } = s4Run(code);
    assert.equal(attempt.result, 0, `${code} is not a brownfield hurdle and must not refuse submit-plan: ${attempt.lines.join(" ")}`);
    assert.equal(calls(), 1, `${code}: seam called exactly once`);
  }
  {
    // The mini profile never inspects a design draft, so no design package applies: the check runs.
    const featureId = "d165-s4-mini";
    const planPath = `specs/${featureId}/prd_${featureId}.md`;
    const specPath = `specs/${featureId}/spec.md`;
    const { root, deps } = planAuthorityFixture({ featureId, planPath, specPath });
    let calls = 0;
    const before = readFileSync(statePath(root), "utf8");
    const attempt = capturedStderr(() => run(["submit-plan", "--by", "coordinator", "--profile", "mini"],
      { ...deps, architectureEntryReadiness: () => { calls += 1; return { status: "blocked", code: "ARCHITECTURE-MAP-MISSING", message: "m", nextAction: { kind: "x" } }; } }));
    assert.equal(attempt.result, 2, `mini: ${attempt.lines.join(" ")}`);
    assert.equal(calls, 1);
    assert.equal(readFileSync(statePath(root), "utf8"), before);
  }
}

// An established feature under the global chat policy uses the PO's one
// explicit chat decision and records honest unattested attribution. It must
// not be routed through the onboarding-only bootstrap receipt.
{
  const featureId = "global-chat-plan-approval";
  const planPath = `specs/${featureId}/prd_${featureId}.md`;
  const specPath = `specs/${featureId}/spec.md`;
  const { root, deps } = planAuthorityFixture({ featureId, planPath, specPath });
  commitGlobalHumanApproval(root, "chat");
  let bootstrapObservations = 0;
  deps.observeOnboardingBootstrapPlanApproval = () => { bootstrapObservations++; return { status: "stale" }; };
  const historical = JSON.parse(readFileSync(statePath(root), "utf8"));
  historical.bootstrapAcknowledgementRequired = true;
  writeFileSync(statePath(root), JSON.stringify(historical, null, 2) + "\n");
  assert.equal(capturedStderr(() => run(["submit-plan", "--by", "coordinator", "--profile", "feature"], deps)).result, 0);
  // QG-04 (E12, ADR-0085): retargeted to the retirement contract; see assertPresentRetired.
  assertPresentRetired(root, deps);
  if (RETIRED_ROUTE_TAIL_LIVE) {
  assert.equal(capturedStderr(() => run(presentFeaturePlanArgs(deps), deps)).result, 0);
  const inspected = capturedStdout(() => run(["inspect"], deps));
  assert.equal(inspected.result, 0, inspected.lines.join(" "));
  const action = JSON.parse(inspected.lines.join("\n")).nextAction;
  assert.equal(action.kind, "collect-input");
  assert.equal(action.input?.name, "by");
  const inspectArgv = action.applyAction?.argv.slice(1) ?? [];
  assert.deepEqual(inspectArgv.slice(0, 3), ["approve-plan", "--by", "<PO_PLAN_APPROVER_NAME>"]);
  assert.ok(inspectArgv.includes("--design-workflow-approval-request"),
    "the one final approval must include the exact complete-package request");
  assert.ok(inspectArgv.includes(JSON.parse(readFileSync(statePath(root), "utf8")).planPresentation.designWorkflowApprovalRequestPath));
  assert.equal(action.applyAction?.requiresConfirmation, true);
  const approvalArgv = action.applyAction.argv.slice(1).map((value) => (
    value === "<PO_PLAN_APPROVER_NAME>" ? "PO" : value
  ));
  assert.equal(capturedStderr(() => run(approvalArgv, attendedFeaturePlanDeps(root, deps))).result, 0);
  const state = JSON.parse(readFileSync(statePath(root), "utf8"));
  assert.equal(state.planApproved, true);
  assert.deepEqual(state.planApprovalAttribution, {
    mode: "chat-attributed-unattested",
    kind: "plan",
    by: "PO",
  });
  assert.equal(bootstrapObservations, 0, "the exact final Feature package chat decision cannot require a stale bootstrap acknowledgement");
  }
}

// NVA-R22-PLANSHOWN Scenario 5: approve-plan refuses when present-plan was
// NEVER called -- the exact gap the item names (a plan approved without a
// mechanical record it was shown first). Proves the DoD's core refusal case,
// isolated from the staging bolt above.
{
  const featureId = "planshown-no-presentation";
  const planPath = `specs/${featureId}/prd_${featureId}.md`;
  const specPath = `specs/${featureId}/spec.md`;
  const { root, deps } = planAuthorityFixture({ featureId, planPath, specPath });
  const submitted = capturedStderr(() => run(["submit-plan", "--by", "coordinator", "--profile", "feature"], deps));
  assert.equal(submitted.result, 0, submitted.lines.join(" "));
  const attempt = capturedStderr(() => run(["approve-plan", "--by", "po-test"], deps));
  assert.equal(attempt.result, 2, "approve-plan must refuse when never presented");
  assert.ok(attempt.lines.some((line) => line.includes("present-plan")),
    `refusal must name present-plan as the fix: ${attempt.lines.join(" ")}`);
  const state = JSON.parse(readFileSync(statePath(root), "utf8"));
  assert.equal(state.planApproved, false, "a refused approval must not flip planApproved");
}

// NVA-R22-PLANSHOWN Scenario 6: present-plan itself is refused unattributed,
// and refused before any submission exists -- mirrors approve-plan's own
// --by/lifecycle-match style exactly.
{
  const featureId = "planshown-present-preconditions";
  const planPath = `specs/${featureId}/prd_${featureId}.md`;
  const specPath = `specs/${featureId}/spec.md`;
  const { deps } = planAuthorityFixture({ featureId, planPath, specPath });
  const blankBy = capturedStderr(() => run(["present-plan", "--by", ""], deps));
  assert.equal(blankBy.result, 2, "present-plan must refuse an unattributed caller");
  const noSubmission = capturedStderr(() => run(["present-plan", "--by", "coordinator"], deps));
  assert.equal(noSubmission.result, 2, "present-plan must refuse before any plan is submitted");
  assert.ok(noSubmission.lines.some((line) => line.includes("submit-plan")),
    `refusal must name submit-plan as the fix: ${noSubmission.lines.join(" ")}`);
}

// NVA-R22-PLANSHOWN Scenario 7: a presentation bound to an OLD submission
// does not authorize approval of a NEW (resubmitted) one -- the digest
// binding, not merely "was present-plan ever called once", is what gates.
{
  const featureId = "planshown-resubmission-invalidates";
  const planPath = `specs/${featureId}/prd_${featureId}.md`;
  const specPath = `specs/${featureId}/spec.md`;
  const { root, deps } = planAuthorityFixture({ featureId, planPath, specPath, now: "2026-08-27T10:00:00.000Z" });
  assert.equal(capturedStderr(() => run(["submit-plan", "--by", "coordinator", "--profile", "feature"], deps)).result, 0);
  // QG-04 (E12, ADR-0085): the presenting step is retargeted to the retirement contract.
  assertPresentRetired(root, deps);
  // Reopen and resubmit with a DIFFERENT timestamp -> a new submissionSha256,
  // simulating a revised plan re-entering the same gate.
  assert.equal(capturedStderr(() => run(["reopen-design", "--by", "po-test"], deps)).result, 0);
  const laterDeps = { ...deps, now: () => "2026-08-27T11:00:00.000Z" };
  assert.equal(capturedStderr(() => run(["submit-plan", "--by", "coordinator", "--profile", "feature"], laterDeps)).result, 0);
  // QG-04: no presentation exists now, so the plain approve-plan args replace the helper that read the retired request path.
  const staleAttempt = capturedStderr(() => run(["approve-plan", "--by", "po-test"], laterDeps));
  assert.equal(staleAttempt.result, 2, "an approval bound to a stale presentation must be refused");
  assert.ok(staleAttempt.lines.some((line) => line.includes("present-plan")),
    `refusal must name present-plan as the fix: ${staleAttempt.lines.join(" ")}`);
  if (RETIRED_ROUTE_TAIL_LIVE) {
  // The correct remedy -- re-present, then approve -- succeeds.
  assert.equal(capturedStderr(() => run(presentFeaturePlanArgs(laterDeps), laterDeps)).result, 0);
  signPresentedFeaturePlan(root, laterDeps);
  const reapproved = capturedStderr(() => run(approveFeaturePlanArgs(root), laterDeps));
  assert.equal(reapproved.result, 0, `re-presenting the resubmitted plan must unblock approval: ${reapproved.lines.join(" ")}`);
  const state = JSON.parse(readFileSync(statePath(root), "utf8"));
  assert.equal(state.planApproved, true);
  }
}

// NVA-CF-PUSHDRIVERFINISH (backlog:
// 2026-08-28-a-blind-session-gets-zero-followable-steps-on-the-feature-and-push-path.md,
// "Re-verification, 2026-08-29"): submit-plan's OWN top-of-handler
// `poGateAuthority({ repoRoot: dir })` call runs WITHOUT expectedPlanSha256/
// expectedSpecSha256, so PO-GATE-PRD-ACKNOWLEDGEMENT-MISSING can never fire
// there (po-gate-authority.mjs's own `requireAcknowledgement` is only true
// once at least one expected digest is passed) -- a real acknowledgement-
// missing case is caught ONLY inside `beforeCommit`, which re-checks WITH
// both digests. This fixture's `poGateAuthority` stub mirrors exactly that
// asymmetry: `ok: true` on the first (no-expected-digest) call,
// PO-GATE-PRD-ACKNOWLEDGEMENT-MISSING on the second (with-expected-digest)
// call -- the live shape, not a hand-picked shortcut.
{
  const featureId = "ackmissing-submit-plan";
  const planPath = `specs/${featureId}/prd_${featureId}.md`;
  const specPath = `specs/${featureId}/spec.md`;
  const { root, deps, planSha256, specSha256 } = planAuthorityFixture({ featureId, planPath, specPath });
  const ackReason = "The active PRD must carry the PO's plan acknowledgement marker exactly once.";
  const ackRepair = "run po-authority-acknowledge-plan --by <name>, then po-authority-acknowledge-apply --activate.";
  const ackMissingDeps = {
    ...deps,
    poGateAuthority: ({ expectedPlanSha256, expectedSpecSha256 } = {}) => {
      if (expectedPlanSha256 !== undefined || expectedSpecSha256 !== undefined) {
        return { ok: false, code: "PO-GATE-PRD-ACKNOWLEDGEMENT-MISSING", reason: ackReason, repair: ackRepair };
      }
      return {
        ok: true,
        value: {
          schema: "pipeline.po-gate-authority.v2", humanFacing: "en",
          sourceSha256: "1".repeat(64), runtimeSha256: "2".repeat(64),
          receiptSha256: "3".repeat(64), repositoryFingerprint: "4".repeat(64),
          planPath, planSha256, specPath, specSha256,
        },
      };
    },
  };
  // QG-04 justification (E13, specs/sprint-alfred-epic/plans/elephant-decisions-2026-10-19.md; AC-150):
  // this examiner pinned a submit-plan refusal (PO-GATE-PRD-ACKNOWLEDGEMENT-MISSING, structured stop
  // payload, nothing recorded) at the beforeCommit re-check. That refusal is gone by design, not by
  // regression: pipeline-state.mjs submit-plan now states "Submission records agent-authored content;
  // human judgement belongs only to final approval" (one PO gate per package, d02409a8a). The case is
  // retargeted rather than deleted: the fixture keeps the acknowledgement-missing authority stub, the
  // submission without a PRD content acknowledgement is now ADMITTED (exit 0) and RECORDED, and the
  // safety half of the old assertion is kept -- the submission grants no plan approval and no
  // implementation authority. Requiring the acknowledgement at submission would add a second human
  // gate, which is a canon change the PO has not made.
  const attempt = invokeCaptured(["submit-plan", "--by", "coordinator", "--profile", "mini"], ackMissingDeps);
  assert.equal(attempt.status, 0,
    `a submission without a PRD content acknowledgement must be admitted: ${attempt.err} ${attempt.out}`);
  assert.ok(!`${attempt.out}${attempt.err}`.includes("PO-GATE-PRD-ACKNOWLEDGEMENT-MISSING"),
    "the missing acknowledgement must not stop or taint an admitted submission");
  const state = JSON.parse(readFileSync(statePath(root), "utf8"));
  assert.notEqual(state.planSubmission, undefined, "an admitted submission must be recorded");
  assert.equal(state.planSubmission.planPath, planPath);
  assert.equal(state.planSubmission.planSha256, planSha256);
  assert.equal(state.planSubmission.specPath, specPath);
  assert.equal(state.planSubmission.specSha256, specSha256);
  assert.equal(state.planSubmission.submittedBy, "coordinator");
  assert.equal(state.planSubmission.profile, "mini");
  assert.notEqual(state.planApproved, true, "a submission must not grant plan approval");
  assert.equal(state.planApproval, undefined, "a submission must not create an approval record");
  assert.equal(state.planApprovalAttribution, undefined, "a submission must not create an approval attribution");
  assert.notEqual(state.activeFeature?.phase, "implementation", "a submission must not grant implementation authority");
}

// pipeline.prd-framing-precondition-check (backlog:
// 2026-08-29-prd-framing-precondition-is-prose-not-a-check.md): submit-plan
// refuses when the PRD document at the bound planPath still contains its own
// unmodified framing placeholder text, and succeeds once that section has
// been genuinely authored -- even with different prose that reuses some of
// the same vocabulary (a naive keyword/substring check would false-positive
// on that; an exact-phrase check must not).
{
  const featureId = "prdframing-refusal";
  const planPath = `specs/${featureId}/prd_${featureId}.md`;
  const specPath = `specs/${featureId}/spec.md`;
  const { root, deps } = planAuthorityFixture({ featureId, planPath, specPath });
  mkdirSync(join(root, "specs", featureId), { recursive: true });
  writeFileSync(join(root, planPath), [
    "# PRD - PRD framing refusal fixture",
    "",
    "## Why",
    "<Problem/benefit/trigger; how success is measured.>",
    "",
    "Notes: framing must be authored and reviewed before the plan is submitted.",
  ].join("\n"));
  writeFileSync(join(root, specPath), "# spec\n");
  const attempt = capturedStderr(() => run(["submit-plan", "--by", "coordinator", "--profile", "feature"], deps));
  assert.equal(attempt.result, 2, attempt.lines.join(" "));
  assert.ok(attempt.lines.some((line) => line.includes(PLAN_AUTHORITY_PRD_FRAMING_CODE)),
    `refusal must name the typed PRD-framing code: ${attempt.lines.join(" ")}`);
  const state = JSON.parse(readFileSync(statePath(root), "utf8"));
  assert.equal(state.planSubmission, undefined, "a refused submission must not be recorded");
}

// Success path: framing genuinely authored. The replacement prose reuses the
// words "framing" and "reviewed" and "submitted" -- an exact-phrase check
// must not be tripped by shared vocabulary, only by the literal unedited
// placeholder text.
{
  const featureId = "prdframing-success";
  const planPath = `specs/${featureId}/prd_${featureId}.md`;
  const specPath = `specs/${featureId}/spec.md`;
  const { root, deps } = planAuthorityFixture({ featureId, planPath, specPath });
  mkdirSync(join(root, "specs", featureId), { recursive: true });
  writeFileSync(join(root, planPath), [
    "# PRD - PRD framing success fixture",
    "",
    "## Why",
    "The framing of this change was reviewed with the PO before it was submitted:",
    "onboarding turns cost too many tokens, and this shaves the worst offender.",
    "",
    "Notes: reviewed and ready.",
  ].join("\n"));
  writeFileSync(join(root, specPath), "# spec\n");
  writeDesignReviewReceiptFixture({ root, featureId, planPath, specPath }); // C75 G: the review of the revised bytes
  // This test authors a new draft after constructing its isolated authority
  // fixture. Bind that fixture to the actual revised bytes before submission;
  // a stale digest must remain refused by the production draft validator.
  const originalAuthority = deps.poGateAuthority;
  deps.poGateAuthority = () => {
    const observed = originalAuthority();
    return { ...observed, value: { ...observed.value,
      planSha256: sha256Hex(readFileSync(join(root, planPath))),
      specSha256: sha256Hex(readFileSync(join(root, specPath))) } };
  };
  const submitted = capturedStderr(() => run(["submit-plan", "--by", "coordinator", "--profile", "feature"], deps));
  assert.equal(submitted.result, 0, `genuinely authored framing must not be refused: ${submitted.lines.join(" ")}`);
  const state = JSON.parse(readFileSync(statePath(root), "utf8"));
  assert.ok(state.planSubmission, "a genuinely authored PRD must submit successfully");
}

// D4a (candidate 19): with an active push approval, submit-plan (the plan approval request) refuses while the push threat model is missing
// or empty, names the code and the repair command, and records nothing; a usable model lets the submission through.
for (const [name, model, code] of [["missing", null, "PUSH-THREAT-MODEL-MISSING"], ["empty", "", "PUSH-THREAT-MODEL-EMPTY"], ["present", "# Threat model\n\nwhat the signature binds\n", null]]) {
  const featureId = `ptm-${name}`;
  const planPath = `specs/${featureId}/prd_${featureId}.md`;
  const specPath = `specs/${featureId}/spec.md`;
  const { root, deps } = planAuthorityFixture({ featureId, planPath, specPath });
  // the fixture's authority tier is the neutral one, so the manifest sits next to the calibration (a `.claude/` directory would select the legacy tier)
  writeFileSync(join(root, "project", "pipeline.yaml"), "schema: pipeline.manifest.v0\nlanguage:\n  human_facing: en\nphases:\n  - name: design\n    enabled: true\ngates:\n  push:\n    mode: blocking\n    type: human\n    approval: required\n");
  if (model !== null) { mkdirSync(join(root, "project"), { recursive: true }); writeFileSync(join(root, "project", "push-threat-model.md"), model); }
  const attempt = capturedStderr(() => run(["submit-plan", "--by", "coordinator", "--profile", "feature"], deps));
  // QG-04: a refused submission writes nothing, so the state file may not exist at all; absence is the strongest form of "not recorded".
  const state = existsSync(statePath(root)) ? JSON.parse(readFileSync(statePath(root), "utf8")) : {};
  if (code === null) {
    assert.equal(attempt.result, 0, `a usable threat model must not block the submission: ${attempt.lines.join(" ")}`);
    assert.ok(state.planSubmission, "the submission is recorded");
  } else {
    assert.equal(attempt.result, 2, attempt.lines.join(" "));
    const text = attempt.lines.join(" ");
    assert.ok(text.includes(code), `the refusal names ${code}: ${text}`);
    assert.ok(text.includes("project/push-threat-model.md"), text);
    assert.ok(/materialize-push-threat-model|default-push-threat-model/u.test(text), `the refusal names the repair: ${text}`);
    assert.equal(state.planSubmission, undefined, "a refused submission must not be recorded");
  }
}

// NVA-R22-PLANSHOWN Scenario 5: approve-plan refuses when present-plan was
// NEVER called -- the exact gap the item names (a plan approved without a
// mechanical record it was shown first). Proves the DoD's core refusal case,
// isolated from the staging bolt above.
{
  const featureId = "planshown-no-presentation";
  const planPath = `specs/${featureId}/prd_${featureId}.md`;
  const specPath = `specs/${featureId}/spec.md`;
  const { root, deps } = planAuthorityFixture({ featureId, planPath, specPath });
  const submitted = capturedStderr(() => run(["submit-plan", "--by", "coordinator", "--profile", "feature"], deps));
  assert.equal(submitted.result, 0, submitted.lines.join(" "));
  const attempt = capturedStderr(() => run(["approve-plan", "--by", "po-test"], deps));
  assert.equal(attempt.result, 2, "approve-plan must refuse when never presented");
  assert.ok(attempt.lines.some((line) => line.includes("present-plan")),
    `refusal must name present-plan as the fix: ${attempt.lines.join(" ")}`);
  const state = JSON.parse(readFileSync(statePath(root), "utf8"));
  assert.equal(state.planApproved, false, "a refused approval must not flip planApproved");
}

// NVA-R22-PLANSHOWN Scenario 6: present-plan itself is refused unattributed,
// and refused before any submission exists -- mirrors approve-plan's own
// --by/lifecycle-match style exactly.
{
  const featureId = "planshown-present-preconditions";
  const planPath = `specs/${featureId}/prd_${featureId}.md`;
  const specPath = `specs/${featureId}/spec.md`;
  const { deps } = planAuthorityFixture({ featureId, planPath, specPath });
  const blankBy = capturedStderr(() => run(["present-plan", "--by", ""], deps));
  assert.equal(blankBy.result, 2, "present-plan must refuse an unattributed caller");
  const noSubmission = capturedStderr(() => run(["present-plan", "--by", "coordinator"], deps));
  assert.equal(noSubmission.result, 2, "present-plan must refuse before any plan is submitted");
  assert.ok(noSubmission.lines.some((line) => line.includes("submit-plan")),
    `refusal must name submit-plan as the fix: ${noSubmission.lines.join(" ")}`);
}

// NVA-R22-PLANSHOWN Scenario 7: a presentation bound to an OLD submission
// does not authorize approval of a NEW (resubmitted) one -- the digest
// binding, not merely "was present-plan ever called once", is what gates.
{
  const featureId = "planshown-resubmission-invalidates";
  const planPath = `specs/${featureId}/prd_${featureId}.md`;
  const specPath = `specs/${featureId}/spec.md`;
  const { root, deps } = planAuthorityFixture({ featureId, planPath, specPath, now: "2026-08-27T10:00:00.000Z" });
  assert.equal(capturedStderr(() => run(["submit-plan", "--by", "coordinator", "--profile", "feature"], deps)).result, 0);
  // QG-04 (E12, ADR-0085): the presenting step is retargeted to the retirement contract.
  assertPresentRetired(root, deps);
  // Reopen and resubmit with a DIFFERENT timestamp -> a new submissionSha256,
  // simulating a revised plan re-entering the same gate.
  assert.equal(capturedStderr(() => run(["reopen-design", "--by", "po-test"], deps)).result, 0);
  const laterDeps = { ...deps, now: () => "2026-08-27T11:00:00.000Z" };
  assert.equal(capturedStderr(() => run(["submit-plan", "--by", "coordinator", "--profile", "feature"], laterDeps)).result, 0);
  const staleAttempt = capturedStderr(() => run(["approve-plan", "--by", "po-test"], laterDeps));
  assert.equal(staleAttempt.result, 2, "an approval bound to a stale presentation must be refused");
  assert.ok(staleAttempt.lines.some((line) => line.includes("present-plan")),
    `refusal must name present-plan as the fix: ${staleAttempt.lines.join(" ")}`);
  if (RETIRED_ROUTE_TAIL_LIVE) {
  // The correct remedy -- re-present, then approve -- succeeds.
  assert.equal(capturedStderr(() => run(presentFeaturePlanArgs(laterDeps), laterDeps)).result, 0);
  signPresentedFeaturePlan(root, laterDeps);
  const reapproved = capturedStderr(() => run(approveFeaturePlanArgs(root), laterDeps));
  assert.equal(reapproved.result, 0, `re-presenting the resubmitted plan must unblock approval: ${reapproved.lines.join(" ")}`);
  const state = JSON.parse(readFileSync(statePath(root), "utf8"));
  assert.equal(state.planApproved, true);
  }
}

// The refusal must point at a REAL registered action, not a plausible-looking
// fabrication: PLAN_AUTHORITY_PROMOTION_SUBCOMMAND has to be an actual member
// of project-onboarding-v3.mjs's own ONBOARDING_SUBCOMMANDS table.
{
  const names = ONBOARDING_SUBCOMMANDS.map((entry) => entry.name);
  assert.ok(names.includes(PLAN_AUTHORITY_PROMOTION_SUBCOMMAND),
    `the named promotion action "${PLAN_AUTHORITY_PROMOTION_SUBCOMMAND}" must be a real registered subcommand; got: ${names.join(", ")}`);
}

// NVA-V2-APPROVEREACH / NVA-V2B-APPROVERENDER: the `awaiting-approval` gate.
//
// The one durable fact worth keeping here: `--by` is deliberately NOT derived,
// even though the local Git author is readable at this point and the `draft`
// gate one step earlier derives exactly that. `--by` names the person asserting
// the approval, so filling it in would produce a command a session could run to
// approve the PO's plan for them -- and a gate an agent can satisfy for itself is
// not a gate. The four artifact-identity fields (`planSubmission.{planPath,
// planSha256,specPath,specSha256}`) are unconditionally present here, because
// `submit-plan` writes all four before a feature can reach this status, so unlike
// `draft` there is no not-yet-derivable case for them.
//
// Byte-shape coverage also lives in `pipeline-state-inspect.test.mjs`
// (NVA-Q2-DRAFTDERIVE, "awaiting-approval stays collect-input with no
// executable/argv"); these are additional, not a replacement.
function capturedStdout(fn) {
  const original = console.log;
  const lines = [];
  console.log = (...args) => { lines.push(args.join(" ")); };
  try {
    const result = fn();
    return { result, lines };
  } finally {
    console.log = original;
  }
}

function awaitingApprovalFixture() {
  const featureId = "widget-approvereach";
  const planPath = `specs/${featureId}/prd.md`;
  const specPath = `specs/${featureId}/spec.md`;
  const localNow = "2026-08-28T12:00:00.000Z";
  const seeded = planAuthorityFixture({ featureId, planPath, specPath, now: localNow });
  const { root } = seeded;
  assert.equal(run(["submit-plan", "--by", "coordinator", "--profile", "mini"], seeded.deps), 0);
  assert.equal(run(["present-plan", "--by", "coordinator"], seeded.deps), 0);
  return {
    root,
    deps: {
      ...seeded.deps,
      readHumanApprovalMode: () => null,
    },
    planPath,
    specPath,
    planSha256: seeded.planSha256,
    specSha256: seeded.specSha256,
  };
}

// The DWP carries the exact Advisor failure trail/exception and independent
// readiness into the same package review. That package receives one final PO
// approval; a second, pre-approval Advisor admission must not deadlock it.
{
  const authorityFixture = planAuthorityFixture({
    featureId: "advisor-early-refusal",
    planPath: "specs/advisor-early-refusal/prd.md",
    specPath: "specs/advisor-early-refusal/spec.md",
    advisorUnavailable: true,
  });
  const deps = {
    ...authorityFixture.deps,
    designAdvisoryAdmission: () => ({ ok: false, code: "DAA-PUBLIC-UNAVAILABLE" }),
  };
  assert.equal(run(["submit-plan", "--by", "coordinator", "--profile", "feature"], deps), 0);
  // QG-04 (E12, ADR-0085): retargeted to the retirement contract; see assertPresentRetired.
  assertPresentRetired(authorityFixture.root, deps);
  if (RETIRED_ROUTE_TAIL_LIVE) {
  assert.equal(run(presentFeaturePlanArgs(deps), deps), 0);
  const inspected = capturedStdout(() => run(["inspect"], deps));
  const action = JSON.parse(inspected.lines.join("\n")).nextAction;
  assert.equal(action.kind, "command");
  assert.equal(action.invocation, "user-copy-only");
  assert.equal(action.executionBoundary, "human-terminal");
  assert.equal(action.requiresConfirmation, true);
  assert.ok(action.argv.includes("sign-intent"));
  assert.ok(action.copyCommand.posix);
  assert.ok(action.copyCommand.powershell);
  assert.equal(action.input, undefined, "signature mode must request the exact final package proof, not PO-name attribution");
  assert.equal(action.inputs, undefined, "a second Advisor choice must not precede the package's one final PO approval");
  assert.ok(action.argv.includes("--request"));
  signPresentedFeaturePlan(authorityFixture.root, deps);
  const ready = capturedStdout(() => run(["inspect"], deps));
  const readyAction = JSON.parse(ready.lines.join("\n")).nextAction;
  assert.equal(readyAction.kind, "command");
  assert.ok(readyAction.argv.includes("--design-workflow-approval-request"));
  const approved = capturedStderr(() => run(approveFeaturePlanArgs(authorityFixture.root, "PO"), {
    ...attendedFeaturePlanDeps(authorityFixture.root, deps),
    designAdvisoryAdmission: () => ({ ok: false, code: "DAA-PUBLIC-UNAVAILABLE" }),
  }));
  assert.equal(approved.result, 0, approved.lines.join(" "));
  const state = JSON.parse(readFileSync(statePath(authorityFixture.root), "utf8"));
  assert.equal(state.planApproved, true, "the PO's single package approval must bind the visible Advisor exception and independent readiness");
  }
}

// Mini is deliberately Advisor-free even where an Advisor dependency itself
// is unavailable; its ordinary plan-approval action remains visible.
{
  const { root, deps } = planAuthorityFixture({
    featureId: "mini-advisor-unavailable",
    planPath: "specs/mini-advisor-unavailable/prd.md",
    specPath: "specs/mini-advisor-unavailable/spec.md",
  });
  assert.equal(run(["submit-plan", "--by", "coordinator", "--profile", "mini"], deps), 0);
  assert.equal(run(["present-plan", "--by", "coordinator"], deps), 0);
  const absentAdvisor = {
    ...deps,
    readHumanApprovalMode: () => null,
    designAdvisoryAdmission: () => ({ ok: false, code: "DAA-PUBLIC-UNAVAILABLE" }),
  };
  const inspected = capturedStdout(() => run(["inspect"], absentAdvisor));
  const action = JSON.parse(inspected.lines.join("\n")).nextAction;
  assert.equal(action.input?.name, "by");
  assert.equal(action.inputs, undefined);
  void root;
}

// A coordinator-sourced, signed acknowledgement is a single PO decision. Once
// the exact proof survives binding, inspection must publish an agent-runnable
// receipt consumption action and must reject an attempt to regress to --by.
{
  const { root, deps } = awaitingApprovalFixture();
  const signatureDeps = {
    ...deps,
    readHumanApprovalMode: () => ({ mode: "signature", source: "pipeline.user.yaml", key: "human_approval", scope: "global" }),
    observeOnboardingBootstrapPlanApproval: () => ({
      status: "verified",
      receiptPath: "scratch/bootstrap-plan-acknowledgement-receipt-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.json",
      signer: { keyReference: "test-po-key", publicKeySha256: "a".repeat(64) },
    }),
  };
  const inspected = capturedStdout(() => run(["inspect"], signatureDeps));
  const action = JSON.parse(inspected.lines.join("\n")).nextAction;
  assert.equal(action.kind, "command");
  assert.equal(action.requiresConfirmation, false);
  assert.deepEqual(action.argv.slice(1), [
    "approve-plan", "--bootstrap-acknowledgement-receipt",
    "scratch/bootstrap-plan-acknowledgement-receipt-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.json",
  ]);
  // PO decision (2026-12-07): in signature mode, mini refuses unsigned --by bypass and requires Ed25519 signature.
  const miniChatRefused = capturedStderr(() => run(["approve-plan", "--by", "po-test"], signatureDeps));
  assert.equal(miniChatRefused.result, 2, "signature mode refuses approve-plan --by for mini");
}

// Absence of the shared key means the fail-closed default signature policy;
// it is not a legacy terminal-attribution opt-out. A signed bootstrap receipt
// must therefore be consumed mechanically rather than reopening --by.
{
  const { root, deps } = awaitingApprovalFixture();
  const receiptPath = "scratch/bootstrap-plan-acknowledgement-receipt-cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc.json";
  const defaultSignatureDeps = {
    ...deps,
    readHumanApprovalMode: () => ({ mode: "signature", source: "default", key: "human_approval", scope: "default" }),
    observeOnboardingBootstrapPlanApproval: () => ({ status: "verified", receiptPath }),
  };
  const inspected = capturedStdout(() => run(["inspect"], defaultSignatureDeps));
  const action = JSON.parse(inspected.lines.join("\n")).nextAction;
  assert.deepEqual(action.argv.slice(1), ["approve-plan", "--bootstrap-acknowledgement-receipt", receiptPath]);
  // PO decision (2026-12-07): under default signature mode with verified receipt, mini refuses unsigned --by bypass.
  const miniDefaultRefused = capturedStderr(() => run(["approve-plan", "--by", "po-test"], defaultSignatureDeps));
  assert.equal(miniDefaultRefused.result, 2, "default signature mode refuses approve-plan --by for mini");
  void root;
}

// A bootstrap-bound plan under the explicit chat policy still consumes its
// exact onboarding acknowledgement receipt. The marker distinguishes it from
// an established feature, which uses the attributed chat path above.
{
  const { root, deps } = awaitingApprovalFixture();
  const bootstrapState = JSON.parse(readFileSync(statePath(root), "utf8"));
  bootstrapState.bootstrapAcknowledgementRequired = true;
  writeFileSync(statePath(root), JSON.stringify(bootstrapState, null, 2) + "\n");
  const receiptPath = "scratch/bootstrap-plan-acknowledgement-receipt-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.json";
  const chatDeps = {
    ...deps,
    readHumanApprovalMode: () => ({ mode: "chat", source: "pipeline.user.yaml", key: "human_approval", scope: "global" }),
    observeOnboardingBootstrapPlanApproval: () => ({ status: "chat", receiptPath }),
  };
  const inspected = capturedStdout(() => run(["inspect"], chatDeps));
  const action = JSON.parse(inspected.lines.join("\n")).nextAction;
  assert.deepEqual(action.argv.slice(1, 4), ["approve-plan", "--bootstrap-acknowledgement-receipt", receiptPath]);
  assert.equal(action.argv[4], "--by");
  assert.deepEqual(action.argv[5], { text: "<PO_PLAN_APPROVER_NAME>" },
    "chat keeps its explicit human attribution alongside the signed bootstrap receipt");
  // C81-6 (M3-A): under `mini`, chat start via --by is admitted even when bootstrapAcknowledgementRequired is set.
  const miniChatBypass = capturedStdout(() => run(["approve-plan", "--by", "po-test"], chatDeps));
  assert.equal(miniChatBypass.result, 0, "M3-A: mini allows chat start via --by even with bootstrapAcknowledgementRequired");
}

// Awaiting approval must never publish a direct runnable command: an agent
// cannot approve the PO's plan. It may publish the PO's one typed attribution
// field plus a nested command which remains explicitly human-confirmed.
{
  const { root, deps } = awaitingApprovalFixture();
  const inspected = capturedStdout(() => run(["inspect"], deps));
  assert.equal(inspected.result, 0, inspected.lines.join(" "));
  const payload = JSON.parse(inspected.lines.join("\n"));
  assert.equal(payload.status, "awaiting-approval");
  assert.equal(payload.nextAction.kind, "collect-input",
    "awaiting-approval must never publish a direct kind:\"command\" -- that would let a machine approve the PO's plan");
  assert.equal(payload.nextAction.executable, undefined,
    "the awaiting-approval gate must never carry a top-level executable");
  assert.equal(payload.nextAction.argv, undefined,
    "the awaiting-approval gate must never carry a top-level argv");
  assert.deepEqual(payload.nextAction.input, {
    name: "by", encoding: "utf8", trim: true, minBytes: 1, maxBytes: 128,
    singleLine: true, rejectNul: true,
  });
  assert.equal(payload.nextAction.inputs, undefined);
  assert.equal(payload.nextAction.applyAction?.kind, "command");
  assert.equal(payload.nextAction.applyAction?.mutation, true);
  assert.equal(payload.nextAction.applyAction?.requiresConfirmation, true,
    "the nested approve action remains explicitly human-confirmed");
  void root;
}

// The command may PREPARE and PRESENT the artifacts (name them by path and
// digest) for the human's own judgement -- it must not stop at a bare
// refusal either.
{
  const { deps, planPath, specPath, planSha256, specSha256 } = awaitingApprovalFixture();
  const inspected = capturedStdout(() => run(["inspect"], deps));
  const payload = JSON.parse(inspected.lines.join("\n"));
  assert.equal(typeof payload.nextAction.guidance, "string");
  assert.ok(payload.nextAction.guidance.includes(planPath), "guidance must name the plan by path");
  assert.ok(payload.nextAction.guidance.includes(planSha256), "guidance must name the plan's sha256");
  assert.ok(payload.nextAction.guidance.includes(specPath), "guidance must name the spec by path");
  assert.ok(payload.nextAction.guidance.includes(specSha256), "guidance must name the spec's sha256");
  assert.ok(payload.nextAction.guidance.includes("approve-plan"),
    "guidance must point the PO at approve-plan themselves");
}

// NVA-V2B-APPROVERENDER: approval remains a typed collect-input with one exact nested argv.
// Execute that returned argv after substituting its one PO-supplied value; never recover a
// command from guidance prose.
{
  const { root, deps } = awaitingApprovalFixture();
  const inspected = capturedStdout(() => run(["inspect"], deps));
  const action = JSON.parse(inspected.lines.join("\n")).nextAction;
  const scriptPath = fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url));

  assert.equal(action.kind, "collect-input");
  assert.equal(action.input?.name, "by");
  assert.equal(action.applyAction?.kind, "command");
  assert.equal(action.applyAction?.executable, process.execPath);
  assert.deepEqual(action.applyAction?.argv, [
    scriptPath, "approve-plan", "--by", "<PO_PLAN_APPROVER_NAME>",
  ]);
  assert.equal(action.applyAction?.mutation, true);
  assert.equal(action.applyAction?.requiresConfirmation, true);

  const argv = action.applyAction.argv.map((part) => (
    part === "<PO_PLAN_APPROVER_NAME>" ? "Probe Person" : part
  ));
  const executed = spawnSync(action.applyAction.executable, [...argv, "--dir", root], { cwd: root, encoding: "utf8", env: { ...process.env, CLAUDE_PROJECT_DIR: root } }); // `--dir` is inert: aim the child at the fixture, not the real checkout
  const stderr = executed.stderr ?? "";
  assert.ok(!/unknown subcommand|Usage:|requires --by/i.test(stderr),
    "the returned approve-plan argv must reach its own gate logic: " + stderr);
  assert.ok(executed.status === 0 || /approve-plan (requires|blocked by)/.test(stderr),
    "the returned approve-plan argv must reach its own gate logic; status=" + executed.status + ", stderr=" + stderr);
}

// NVA-V2-APPROVEREACH: the exact nested approve action must also be admitted by the
// readiness guard after substituting its one typed input.
{
  const { root, deps } = awaitingApprovalFixture();
  const inspected = capturedStdout(() => run(["inspect"], deps));
  const action = JSON.parse(inspected.lines.join("\n")).nextAction;
  assert.equal(action.input?.name, "by");
  assert.deepEqual(action.applyAction?.argv.slice(1), [
    "approve-plan", "--by", "<PO_PLAN_APPROVER_NAME>",
  ]);

  const command = action.applyAction.command.replace("<PO_PLAN_APPROVER_NAME>", "'Probe Person'");
  assert.equal(isSanctionedLifecycleCommand(command, root), true,
    "the exact returned approve-plan command must be admitted by the readiness guard: " + command);

  const blankBy = "'" + process.execPath + "' '"
    + fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url))
    + "' approve-plan --by ''";
  assert.equal(isSanctionedLifecycleCommand(blankBy, root), false,
    "an unattributed approve-plan must stay refused by the same guard");
}

// NVA-R31-STATEPHASEDRIFT: Git-backed fixtures read the existing private
// advisory handover through its canonical reader. The exact phase marker
// must follow the current canonical state while tracked docs/index stay
// unchanged; stale state must not admit the previous advisory projection.
{
  const root = mktempProjectDir();
  mkdirSync(join(root, "docs"), { recursive: true });
  writeFileSync(join(root, "docs/state.md"), "# Project state\n\n## Next action\n\nplaceholder\n");
  const staged = spawnSync("git", ["-C", root, "add", "docs/state.md"], { encoding: "utf8" });
  assert.equal(staged.status, 0, staged.stderr);
  const trackedBefore = readFileSync(join(root, "docs/state.md"));
  const indexBefore = readFileSync(join(root, ".git/index"));
  const code = run(["set-feature", "--id", "marker-check", "--plan-path", "specs/marker-check/prd.md"], { dir: root, now: () => now });
  assert.equal(code, 0);
  const state = JSON.parse(readFileSync(statePath(root), "utf8"));
  const handover = readRuntimeNextAction({ rootDir: root, state });
  assert.equal(handover.status, "available");
  assert.equal(handover.authority, "advisory-only");
  const expectedMarker = statePhaseProjectionMarker({ activeFeature: { id: "marker-check", phase: "design" } });
  assert.ok(handover.sectionText.includes(expectedMarker), `runtime handover must carry the marker verbatim; got:\n${handover.sectionText}`);
  assert.deepEqual(readFileSync(join(root, "docs/state.md")), trackedBefore, "lifecycle projection leaves tracked handover bytes unchanged");
  assert.deepEqual(readFileSync(join(root, ".git/index")), indexBefore, "lifecycle projection leaves the Git index unchanged");
  assert.equal(readRuntimeNextAction({ rootDir: root, state: { ...state, updatedAt: "2026-08-08T18:41:00.000Z" } }).status, "unavailable");
}

// NVA-B-CALIBRATION-PREFLIGHT-FIX-R2: ordinary set-phase is the sanctioned
// calibration writer. A rejected State transition or an invalid present
// calibration must leave every pre-existing byte untouched; a requested command
// must still support each healthy layout that project authority admits.
{
  const verifyCommand = `${process.execPath} -e "process.exit(0)"`;
  const baseline = { project: "calibration-preflight", verify: "node -e \"console.error('pipeline: the verify contract of this project is not configured'); process.exit(1)\"", handover: "docs/state.md" };
  const approvedState = {
    schema: "pipeline.state.v0",
    activeFeature: { id: "calibration-preflight", planPath: "specs/calibration-preflight/prd.md", phase: "design" },
    planApproved: true,
    planApproval: { approvedBy: "PO", approvedAt: now },
  };
  const draftState = { ...approvedState, planApproved: false };
  const invalidState = { schema: "pipeline.state.v0", activeFeature: null, planApproved: true };
  const fixture = (options = {}) => {
    const state = options.state ?? approvedState;
    const neutral = Object.hasOwn(options, "neutral") ? options.neutral : baseline;
    const legacy = Object.hasOwn(options, "legacy") ? options.legacy : baseline;
    const root = mktempProjectDir();
    mkdirSync(join(root, "project"), { recursive: true });
    if (neutral !== undefined) writeFileSync(join(root, "project", "pipeline.json"), typeof neutral === "string" ? neutral : `${JSON.stringify(neutral, null, 2)}\n`);
    if (legacy !== undefined) {
      mkdirSync(join(root, ".claude"), { recursive: true });
      writeFileSync(join(root, ".claude", "pipeline.json"), typeof legacy === "string" ? legacy : `${JSON.stringify(legacy, null, 2)}\n`);
    }
    writeFileSync(join(root, "project", "pipeline-state.json"), `${JSON.stringify(state, null, 2)}\n`);
    return root;
  };
  const snapshot = (root) => ["project/pipeline.json", ".claude/pipeline.json", "project/pipeline-state.json"].map((path) => {
    const full = join(root, path);
    return existsSync(full) ? readFileSync(full, "utf8") : null;
  });
  const refused = (options, label) => {
    const root = fixture(options);
    const before = snapshot(root);
    assert.equal(run(["set-phase", "--phase", "implementation", "--verify-command", verifyCommand], { dir: root, now: () => now, architectureEntryReadiness: () => ({ status: "ready" }) }), 2, label);
    assert.deepEqual(snapshot(root), before, `${label}: State and every present calibration must remain byte-identical`);
  };

  refused({ state: draftState }, "draft or unapproved lifecycle must reject before calibration mutation");
  refused({ state: invalidState }, "a second invalid lifecycle must reject before calibration mutation");
  refused({ neutral: "{not json", legacy: baseline }, "malformed neutral calibration must reject before any write");
  refused({ neutral: baseline, legacy: "{not json" }, "malformed legacy calibration must reject before any write");
  refused({ neutral: [], legacy: baseline }, "a present non-object calibration must reject before any write");
  refused({ neutral: baseline, legacy: { ...baseline, handover: "docs/other-state.md" } }, "unequal valid calibration twins must reject before any write");

  for (const [label, options, expectedPaths] of [
    ["neutral-only", { neutral: baseline, legacy: undefined }, ["project/pipeline.json"]],
    ["legacy-only", { neutral: undefined, legacy: baseline }, [".claude/pipeline.json"]],
    ["matching-dual", { neutral: baseline, legacy: baseline }, ["project/pipeline.json", ".claude/pipeline.json"]],
  ]) {
    // QG-04: the old positive fixture hand-seeded an uncommitted approval and
    // calibration. The commit transition correctly refuses both. Keep the
    // same layout and successful mutation assertions with a production writer
    // approval and committed baseline; the refusal cases above retain their
    // original zero-write assertions and setup.
    const root = mkdtempSync(join(nativeContractFixtureParent(), `phase-calibration-${label}-`));
    prepareApprovedItemCourseFixture({ root, initialPlanSurfacePath: "src/change.mjs" });
    prepareCalibrationArchitectureFixture(root, options.neutral !== undefined ? `${JSON.stringify(baseline, null, 2)}\n` : null);
    const stateFile = statePath(root);
    const state = JSON.parse(readFileSync(stateFile, "utf8"));
    writeFileSync(stateFile, `${JSON.stringify({ ...state, activeFeature: { ...state.activeFeature, phase: "design" } }, null, 2)}\n`, { mode: 0o600 });
    if (options.legacy === undefined) rmSync(join(root, ".claude/pipeline.json"));
    if (options.neutral !== undefined) {
      mkdirSync(join(root, "project"), { recursive: true });
      writeFileSync(join(root, "project/pipeline.json"), `${JSON.stringify(baseline, null, 2)}\n`);
    }
    if (options.legacy !== undefined) writeFileSync(join(root, ".claude/pipeline.json"), `${JSON.stringify(baseline, null, 2)}\n`);
    const fixtureGit = (...args) => assert.equal(spawnSync("git", ["-C", root, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8" }).status, 0);
    fixtureGit("add", "--", ...expectedPaths);
    if (options.legacy === undefined) fixtureGit("add", "-u", "--", ".claude/pipeline.json");
    fixtureGit("commit", "-q", "--no-verify", "-m", "committed calibration fixture");
    const lines = [];
    const originalLog = console.log;
    console.log = (...parts) => { lines.push(parts.join(" ")); };
    try {
      assert.equal(run(["set-phase", "--phase", "implementation", "--verify-command", verifyCommand], {
        dir: root,
      }), 0, `${label} layout must remain supported`);
    } finally { console.log = originalLog; }
    const decisionLine = lines.find((line) => line.startsWith("Architecture decisions: "));
    assert.ok(decisionLine, `${label} must display task-scoped architecture decisions`);
    const decisionSummary = JSON.parse(decisionLine.slice("Architecture decisions: ".length));
    assert.equal(decisionSummary.schema, "pipeline.architecture-planning-decisions.v1");
    // The fixture's module `application` owns src/**, so the planned path is owned: it lands in areas, not unresolvedPaths
    // (same shape as lib/architecture-entry-readiness.test.mjs, owned versus unowned planned path).
    assert.deepEqual(decisionSummary.areas, [{ area: "application", status: "ready", decisions: [], findingCount: 0 }], `${label} must display the owned planned path's area without inventing an effective decision`);
    assert.deepEqual(decisionSummary.unresolvedPaths, [], `${label} must leave no unresolved path for the owned planned path`);
    for (const path of expectedPaths) assert.equal(JSON.parse(readFileSync(join(root, path), "utf8")).verify, verifyCommand, `${label} must configure ${path}`);
  }

  refused({ neutral: undefined, legacy: undefined }, "missing all calibrations with a requested command must not report implementation success");
}

// QG-04: the original CLI fixture supplied this projection through a caller
// readiness function. Current Source forbids that caller input from granting a
// State witness. Keep the original ADR identity/summary obligation as a bounded
// formatting unit check; it cannot authenticate an effective decision or enter
// the calibration writer. The three layout cases above inspect real Source
// readback and retain their original calibration-write assertions.
{
  const projection = { status: "advisory", areas: [{ area: "pipeline-core", status: "advisory",
    decisions: [{ id: "ADR-0076", digest: "a".repeat(64), path: "docs/adr/0076.md" }], findings: [] }],
    unresolvedPaths: [] };
  const summary = summarizePlanningDecisionApplicability(projection);
  assert.equal(summary.areas[0].decisions[0].id, "ADR-0076");
  assert.equal(summary.areas[0].decisions[0].decisionSha256, "a".repeat(64));
}

// NVA-B-CALIBRATION-PARTIAL-IO: an attempted first calibration write can truncate
// its target and then throw. The CLI must retain that possible companion mutation
// when State itself never commits; counting only completed writes falsely reports
// this observable partial write as zero mutation.
{
  // QG-04: keep the injected partial-write examiner, but enter it through
  // current approval and a committed baseline. The old hand-seeded approval
  // and uncommitted calibration now correctly fail before the writer.
  const root = mkdtempSync(join(nativeContractFixtureParent(), "partial-calibration-io-"));
  prepareApprovedItemCourseFixture({ root, initialPlanSurfacePath: "src/change.mjs" });
  const calibration = { project: "partial-calibration-io", verify: "node -e \"console.error('pipeline: the verify contract of this project is not configured'); process.exit(1)\"", handover: "docs/state.md" };
  // QG-04: the adopted profile binds project/pipeline.json, so the calibration committed below must be the bytes the
  // adoption is taken over (same contract as the three layout cases above); otherwise the later commit is profile drift
  // and the planning fitness refuses with ARCHITECTURE-FITNESS-NOT-READY before the injected writer.
  prepareCalibrationArchitectureFixture(root, `${JSON.stringify(calibration, null, 2)}\n`);
  const calibrationPath = join(root, "project", "pipeline.json");
  const legacyPath = join(root, ".claude", "pipeline.json");
  const stateFile = statePath(root);
  mkdirSync(join(root, "project"), { recursive: true });
  mkdirSync(join(root, ".claude"), { recursive: true });
  writeFileSync(calibrationPath, `${JSON.stringify(calibration, null, 2)}\n`);
  writeFileSync(legacyPath, `${JSON.stringify(calibration, null, 2)}\n`);
  const committedBaseline = spawnSync("git", ["-C", root, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "add", "--", "project/pipeline.json", ".claude/pipeline.json"], { encoding: "utf8" });
  assert.equal(committedBaseline.status, 0, committedBaseline.stderr);
  const baselineCommit = spawnSync("git", ["-C", root, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "commit", "-q", "--no-verify", "-m", "baseline calibration fixture"], { encoding: "utf8" });
  assert.equal(baselineCommit.status, 0, baselineCommit.stderr);
  const approved = JSON.parse(readFileSync(stateFile, "utf8"));
  writeFileSync(stateFile, `${JSON.stringify({ ...approved, activeFeature: { ...approved.activeFeature, phase: "design" } }, null, 2)}\n`, { mode: 0o600 });
  const before = [readFileSync(calibrationPath, "utf8"), readFileSync(legacyPath, "utf8"), readFileSync(stateFile, "utf8")];
  const originalWriteFileSync = fs.writeFileSync;
  let injected = false;
  fs.writeFileSync = function(path, data, ...options) {
    if (String(path) === calibrationPath) {
      injected = true;
      originalWriteFileSync.call(this, path, String(data).slice(0, 12), ...options);
      const error = new Error("fixture partial calibration write failure"); error.code = "ENOSPC"; throw error;
    }
    return originalWriteFileSync.call(this, path, data, ...options);
  };
  syncBuiltinESMExports();
  let captured;
  try {
    // QG-04 (C90-3): bare `node --test` is now refused at preflight; pass a scoped glob so this test reaches the calibration writer ENOSPC injection.
    captured = capturedStderr(() => run(["set-phase", "--phase", "implementation", "--verify-command", 'node --test "tests/**/*.test.mjs"'], { dir: root }));
  } finally {
    fs.writeFileSync = originalWriteFileSync;
    syncBuiltinESMExports();
  }
  const after = [readFileSync(calibrationPath, "utf8"), readFileSync(legacyPath, "utf8"), readFileSync(stateFile, "utf8")];
  assert.equal(captured.result, 2, "the ordinary CLI must refuse after the injected ENOSPC");
  assert.equal(injected, true, "the fixture must reach the calibration writer after architecture preflight");
  assert.notEqual(after[0], before[0], "the throwing first calibration write may have partially changed its file");
  assert.equal(after[1], before[1], "the later calibration twin must remain unchanged");
  assert.equal(after[2], before[2], "State must remain unchanged when the companion write fails");
  assert.doesNotMatch(captured.lines.join(" "), /zero mutation/u, "a partial attempted calibration write must never be reported as zero mutation");
  assert.match(captured.lines.join(" "), /companion mutation|calibration mutation/u, "the failure must disclose possible calibration mutation");
}

// NVA-CF-VERIFYDEADLOCK (backlog: pipeline.verify-contract-fails-until-configured-
// but-gs-10-blocks-configuring-it). Live reproduction: a fresh onboarded project
// (calibration seeded with the exact UNCONFIGURED_VERIFY placeholder text, twin
// tiers present) walks design -> the set-phase --phase implementation transition
// -> implementation, and the ONLY sanctioned route through is set-phase itself --
// never a GS-10 override, never a `git commit --no-verify` bypass (neither guard
// nor git are invoked by this test at all: `run()` is called in-process).
{
  // QG-04: retain the original phase and twin assertions against a genuine
  // approved State and committed baseline; the old hand-seeded fixture could
  // not satisfy the sanctioned calibration commit transition.
  const root = mkdtempSync(join(nativeContractFixtureParent(), "phase-verify-deadlock-"));
  prepareApprovedItemCourseFixture({ root, initialPlanSurfacePath: "src/change.mjs" });
  // QG-04: the adopted profile binds project/pipeline.json, so the calibration is built first and its bytes are
  // passed to the helper; seeding it afterwards is profile drift (ARCHITECTURE-FITNESS-NOT-READY). No assertion changed.
  const seededVerify = "node -e \"console.error('pipeline: the verify contract of this project is not configured. Replace the verify command in project/pipeline.json with the real verification command for this project (for example its test suite), then run verify again.'); process.exit(1)\"";
  const calibration = { project: "new-project", verify: seededVerify, handover: "docs/state.md" };
  prepareCalibrationArchitectureFixture(root, `${JSON.stringify(calibration, null, 2)}\n`);
  mkdirSync(join(root, "project"), { recursive: true });
  writeFileSync(join(root, "project", "pipeline.json"), `${JSON.stringify(calibration, null, 2)}\n`);
  writeFileSync(join(root, ".claude", "pipeline.json"), `${JSON.stringify(calibration, null, 2)}\n`);
  const committedBaseline = spawnSync("git", ["-C", root, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "add", "--", "project/pipeline.json", ".claude/pipeline.json"], { encoding: "utf8" });
  assert.equal(committedBaseline.status, 0, committedBaseline.stderr);
  const baselineCommit = spawnSync("git", ["-C", root, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "commit", "-q", "--no-verify", "-m", "baseline calibration fixture"], { encoding: "utf8" });
  assert.equal(baselineCommit.status, 0, baselineCommit.stderr);
  const approved = JSON.parse(readFileSync(statePath(root), "utf8"));
  writeFileSync(statePath(root), `${JSON.stringify({ ...approved, activeFeature: { ...approved.activeFeature, phase: "design" } }, null, 2)}\n`, { mode: 0o600 });
  const deps = { dir: root };

  // 1. A product-specific command is not a PO gate. The legacy placeholder is
  // interpreted as baseline-only and implementation can start without another
  // human turn. Release remains independently blocked by the producer.
  assert.equal(run(["set-phase", "--phase", "implementation"], deps), 0,
    "baseline-only verification must allow the approved plan to enter implementation");
  const baselineState = JSON.parse(readFileSync(statePath(root), "utf8"));
  assert.equal(baselineState.activeFeature.phase, "implementation");
  assert.equal(JSON.parse(readFileSync(join(root, "project", "pipeline.json"), "utf8")).verify, seededVerify,
    "the transition must not relabel the legacy placeholder as a full command");
  writeFileSync(statePath(root), JSON.stringify({ ...baselineState, activeFeature: { ...baselineState.activeFeature, phase: "design" } }, null, 2));

  // 2. --verify-command carrying the placeholder text itself (or blank) is
  // refused -- the deadlock's fix must never let the placeholder re-enter through
  // the new door it just opened.
  assert.equal(run(["set-phase", "--phase", "implementation", "--verify-command", seededVerify], deps), 2,
    "the placeholder text must be refused even when explicitly supplied via --verify-command");
  assert.equal(run(["set-phase", "--phase", "implementation", "--verify-command", "   "], deps), 2,
    "a blank --verify-command must be refused");

  // 3. Supplying a real command remains the sanctioned atomic configuration route:
  // transaction that unlocks implementation writes the real verify command,
  // before GS-10 would otherwise arm for that field (GS-10 itself is a
  // PreToolUse hook, not exercised by this in-process call at all).
  const realVerify = `${process.execPath} -e "process.exit(0)"`;
  const applied = run(["set-phase", "--phase", "implementation", "--verify-command", realVerify], deps);
  assert.equal(applied, 0, "set-phase --verify-command must succeed with a real command");
  const afterState = JSON.parse(readFileSync(statePath(root), "utf8"));
  assert.equal(afterState.activeFeature.phase, "implementation", "phase must now be implementation");
  const neutralCalibration = JSON.parse(readFileSync(join(root, "project", "pipeline.json"), "utf8"));
  const legacyCalibration = JSON.parse(readFileSync(join(root, ".claude", "pipeline.json"), "utf8"));
  assert.equal(neutralCalibration.verify, realVerify, "project/pipeline.json's verify field must hold the real command");
  assert.equal(legacyCalibration.verify, realVerify,
    "the legacy .claude/pipeline.json twin must be updated too (PA-CALIBRATION-DRIFT)");
  assert.equal(neutralCalibration.project, "new-project", "unrelated calibration fields must survive untouched");

  // 4. Regression pin for the always-green class 674b1c0c closed: the configured
  // command is neither the old silent-pass placeholder nor the new fail-by-design
  // one -- it is a real command that actually runs and reports its own result.
  assert.ok(!neutralCalibration.verify.includes("the verify contract of this project is not configured"),
    "the written command must not still be the UNCONFIGURED_VERIFY placeholder");
  const outcome = spawnSync(process.execPath, ["-e", "process.exit(0)"], { encoding: "utf8" });
  assert.equal(outcome.status, 0, "the configured command is a real, runnable command (not a vacuous always-pass check)");

  // 5. Idempotent replay: once configured, re-entering implementation (e.g. after
  // reopen-design) without --verify-command is no longer refused.
  // QG-04: the configure step above rewrote the bound calibration bytes; re-adopt over them so the replay below is not profile drift.
  prepareCalibrationArchitectureFixture(root, readFileSync(join(root, "project", "pipeline.json"), "utf8"));
  const revertedToDesign = { ...afterState, activeFeature: { ...afterState.activeFeature, phase: "design" } };
  writeFileSync(statePath(root), JSON.stringify(revertedToDesign, null, 2));
  assert.equal(run(["set-phase", "--phase", "implementation"], deps), 0,
    "once the calibration already carries a real verify command, --verify-command is optional on replay");
}

// NVA-GF-LATEVERIFY-1 (pipeline.baseline-only-verify-needs-an-actionable-
// release-recovery): the deliberately permissive baseline route above must not
// strand an already-implementing project at push readiness. The only late
// mutation is the named configure-verify command; it validates both committed
// calibration twins before writing either one, leaves lifecycle state untouched,
// and accepts no generic override or scratch-file workaround.
{
  // QG-04 justification (E14, specs/sprint-alfred-epic/plans/elephant-decisions-2026-10-19.md; AC-150):
  // configure-verify now requires a VERIFIED approval record (CVCT-APPROVAL-UNAVAILABLE otherwise),
  // which the former hand-seeded legacy planApproval { approvedBy, approvedAt } cannot supply. The
  // stricter gate is intended; only this examiner's setup predated it. The setup now reaches the
  // approved, implementing state through the production writers (prepareApprovedItemCourseFixture:
  // submit-plan, present-plan, approve-plan, set-phase implementation), then re-seeds the unconfigured
  // verify sentinel in both COMMITTED calibration twins (the late-verify recovery route reads the
  // committed layout, inspectCommittedCalibrationVerifyLayout). The root lives under the checkout's
  // scratch/ directory because the fixture refuses an OS-temp ancestor (domain-ancestor-unsafe).
  // Every assertion of the examiner below, including the malformed-twin zero-write one, is unchanged.
  const root = mkdtempSync(join(nativeContractFixtureParent(), "late-verify-"));
  const seededVerify = "node -e \"console.error('pipeline: the verify contract of this project is not configured'); process.exit(1)\"";
  const calibration = { project: "late-verify-fixture", verify: seededVerify, handover: "docs/state.md" };
  prepareApprovedItemCourseFixture({ root });
  mkdirSync(join(root, "project"), { recursive: true });
  mkdirSync(join(root, ".claude"), { recursive: true });
  writeFileSync(join(root, "project", "pipeline.json"), `${JSON.stringify(calibration, null, 2)}\n`);
  writeFileSync(join(root, ".claude", "pipeline.json"), `${JSON.stringify(calibration, null, 2)}\n`);
  const gitIn = (...args) => assert.equal(spawnSync("git", ["-C", root, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8" }).status, 0, `git ${args.join(" ")}`);
  gitIn("add", "--", "project/pipeline.json", ".claude/pipeline.json");
  gitIn("commit", "-q", "--no-verify", "-m", "seed unconfigured verify");
  const deps = { dir: root };

  assert.equal(JSON.parse(readFileSync(statePath(root), "utf8")).activeFeature.phase, "implementation",
    "the approved baseline must already have entered implementation through the sanctioned writer");
  const inspection = capturedStdout(() => run(["inspect"], deps));
  assert.equal(inspection.result, 0);
  const nextAction = JSON.parse(inspection.lines.join("\n")).nextAction;
  assert.equal(nextAction.kind, "collect-input");
  assert.deepEqual(nextAction.inputs.map((input) => input.name), ["verify-command"]);
  assert.deepEqual(nextAction.applyAction.argv.slice(1, 3), ["configure-verify", "--verify-command"],
    "a driver receives the single named recovery route rather than a late push failure");

  const neutralPath = join(root, "project", "pipeline.json");
  const legacyPath = join(root, ".claude", "pipeline.json");
  const beforeInvalid = [readFileSync(neutralPath, "utf8"), readFileSync(legacyPath, "utf8")];
  assert.equal(capturedStderr(() => run(["configure-verify", "--verify-command", "  "], deps)).result, 2,
    "a blank command must fail before touching either calibration twin");
  const withRootFlag = capturedStderr(() => run(["configure-verify", "--root", root, "--verify-command", "node --test tests/a.test.mjs"], deps));
  assert.equal(withRootFlag.result, 2, "--root is rejected on configure-verify");
  assert.ok(withRootFlag.lines.some((line) => line.includes("does not accept --root")), withRootFlag.lines.join(" "));
  const trailingDir = capturedStderr(() => run(["configure-verify", "--verify-command", "node --test tests/"], deps));
  assert.equal(trailingDir.result, 2, "Node 24 trailing-slash directory arg is rejected");
  assert.ok(trailingDir.lines.some((line) => line.includes("Node 24")), trailingDir.lines.join(" "));
  const selfRef = capturedStderr(() => run(["configure-verify", "--verify-command", "node scripts/verify-evidence-producer.mjs"], deps));
  assert.equal(selfRef.result, 2, "self-referential verify command is rejected");
  // C70 O (G3, AC-264): the shared preflight also sees several paths, flags before the paths and a package.json script (added assertions only).
  for (const form of ["node --test tests/ other/", "node --test --test-reporter=spec tests/"]) {
    const multi = capturedStderr(() => run(["configure-verify", "--verify-command", form], deps));
    assert.equal(multi.result, 2, `${form} is rejected`);
    assert.ok(multi.lines.some((line) => line.includes("passes a directory") && line.includes("Node 24")), multi.lines.join(" "));
  }
  writeFileSync(join(root, "package.json"), `${JSON.stringify({ name: "fx", scripts: { test: "node --test tests/" } })}\n`);
  const indirect = capturedStderr(() => run(["configure-verify", "--verify-command", "npm test"], deps));
  rmSync(join(root, "package.json"), { force: true });
  assert.equal(indirect.result, 2, "an npm test indirection onto a directory is rejected");
  assert.ok(indirect.lines.some((line) => line.includes('package.json script "test"') && line.includes('node --test "tests/**/*.test.mjs"')), indirect.lines.join(" "));
  assert.deepEqual([readFileSync(neutralPath, "utf8"), readFileSync(legacyPath, "utf8")], beforeInvalid);

  const realVerify = `${process.execPath} --test harness/scripts/check-consumer-safe-paths.test.mjs`;
  assert.equal(run(["configure-verify", "--verify-command", realVerify], deps), 0);
  assert.equal(JSON.parse(readFileSync(neutralPath, "utf8")).verify, realVerify);
  assert.equal(JSON.parse(readFileSync(legacyPath, "utf8")).verify, realVerify,
    "the canonical writer must update both twins identically");
  assert.equal(checkVerifyContractConfigured(root).ok, true,
    "the push-readiness verify-contract check can now proceed without a scratch workaround or human-override capability");
  // QG-04 (E14): the replay and the already-configured refusal read the COMMITTED calibration layout
  // (inspectCommittedCalibrationVerifyLayout), so the two configured twins are committed with the same
  // add/commit pair the printed route names before the replay (the hook recheck of that route is covered by
  // the configure-verify-output-lacks-a-walkable-commit-route pin). No assertion below changes.
  gitIn("add", "--", "project/pipeline.json", ".claude/pipeline.json");
  gitIn("commit", "-q", "--no-verify", "-m", "chore: configure project verification");
  const configuredBytes = [readFileSync(neutralPath, "utf8"), readFileSync(legacyPath, "utf8")];
  assert.equal(run(["configure-verify", "--verify-command", realVerify], deps), 0,
    "the identical command is an explicit zero-write replay");
  assert.deepEqual([readFileSync(neutralPath, "utf8"), readFileSync(legacyPath, "utf8")], configuredBytes);
  const otherCommandAttempt = capturedStderr(() => run(["configure-verify", "--verify-command", "node --test other.mjs"], deps));
  assert.equal(otherCommandAttempt.result, 2,
    "an already-configured command must fail closed unless it is the exact replay");
  assert.ok(otherCommandAttempt.lines.some((line) => line.includes("calibration tiers (configured)")),
    `the refusal must be the already-configured one, not an unrelated stop: ${otherCommandAttempt.lines.join(" ")}`);
  assert.deepEqual([readFileSync(neutralPath, "utf8"), readFileSync(legacyPath, "utf8")], configuredBytes);

  // A malformed or missing sibling is not a recovery opportunity: the route
  // must refuse before modifying the healthy neutral copy.
  // QG-04 (E14): the same setup repair as above. The former setup was a git-init directory with no commit
  // and a hand-seeded legacy planApproval, so the committed-layout read could refuse for a missing HEAD
  // rather than for the malformed twin. It now reaches the approved, implementing state through the
  // production writers and commits the twins (the malformed legacy peer included), so the refusal comes
  // from the committed-layout gate on a fixture whose approval is real. One assertion is added: the CLI
  // exposes only that gate's generic status ("unavailable"), so it pins which gate refused, not the
  // malformed JSON as its cause. The status and zero-write assertions are unchanged.
  const malformedRoot = mkdtempSync(join(nativeContractFixtureParent(), "late-verify-malformed-"));
  prepareApprovedItemCourseFixture({ root: malformedRoot });
  mkdirSync(join(malformedRoot, "project"), { recursive: true });
  mkdirSync(join(malformedRoot, ".claude"), { recursive: true });
  writeFileSync(join(malformedRoot, "project", "pipeline.json"), `${JSON.stringify(calibration, null, 2)}\n`);
  writeFileSync(join(malformedRoot, ".claude", "pipeline.json"), "{ malformed\n");
  const gitInMalformed = (...args) => assert.equal(spawnSync("git", ["-C", malformedRoot, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8" }).status, 0, `git ${args.join(" ")}`);
  gitInMalformed("add", "--", "project/pipeline.json", ".claude/pipeline.json");
  gitInMalformed("commit", "-q", "--no-verify", "-m", "seed malformed legacy twin");
  const malformedNeutralBefore = readFileSync(join(malformedRoot, "project", "pipeline.json"), "utf8");
  const malformedAttempt = capturedStderr(() => run(["configure-verify", "--verify-command", realVerify], { dir: malformedRoot }));
  assert.equal(malformedAttempt.result, 2);
  assert.ok(malformedAttempt.lines.some((line) => line.includes("calibration tiers (unavailable)")),
    `the malformed twin itself must be the refusal reason: ${malformedAttempt.lines.join(" ")}`);
  assert.equal(readFileSync(join(malformedRoot, "project", "pipeline.json"), "utf8"), malformedNeutralBefore,
    "a malformed twin must cause zero calibration writes");
}

// backlog/items/2026-08-30-runner-fallback-defaults-to-codex-without-explicit-signal.md:
// resolvePoRebindRunner() must fail closed -- never silently guess "codex" --
// when no explicit --runner AND none of CLAUDECODE/ANTIGRAVITY_AGENT/AI_AGENT
// is set (exactly the case of a human typing the command directly in a plain
// terminal, not through any of the three supported AI runners).
{
  const noSignal = resolvePoRebindRunner(undefined, {});
  assert.equal(noSignal.ok, false, "no --runner and no runner env marker must refuse rather than resolve a runner");
  assert.equal(noSignal.code, "PO-REBIND-RUNNER-UNKNOWN", "the refusal must carry a distinct, actionable code");
  assert.notEqual(noSignal.runner, "codex", "the refusal object must never carry the old silent codex default");

  const explicit = resolvePoRebindRunner("codex", {});
  assert.deepEqual(explicit, { ok: true, runner: "codex" }, "an explicit --runner always wins, even with no env markers");

  const claudeEnv = resolvePoRebindRunner(undefined, { CLAUDECODE: "1" });
  assert.deepEqual(claudeEnv, { ok: true, runner: "claude" }, "CLAUDECODE=1 still resolves claude with no explicit --runner");

  const antigravityEnv1 = resolvePoRebindRunner(undefined, { ANTIGRAVITY_AGENT: "1" });
  assert.deepEqual(antigravityEnv1, { ok: true, runner: "antigravity" }, "ANTIGRAVITY_AGENT=1 still resolves antigravity");

  const antigravityEnv2 = resolvePoRebindRunner(undefined, { AI_AGENT: "antigravity" });
  assert.deepEqual(antigravityEnv2, { ok: true, runner: "antigravity" }, "AI_AGENT=antigravity still resolves antigravity");
}

// NVA-B-CLOSECOLLIDE-1: a feature close refuses to claim an evidence path an
// already-closed feature holds. The incident: two closed features recorded the
// SAME close-evidence path with different content digests; closing the second
// overwrote the file on disk, so the first entry's recorded sha256 no longer
// matched the bytes there, and continuity validation classified the state as
// damaged with no harmless way back. This suite pins the refusal at the one
// place that can see both the new close and every already-closed feature at
// once -- before any bytes are written, not after the collision has landed.
function closeCollideFixture({
  featureId = "closecollide-feature",
  closeEvidencePath = "evidence/close.json",
  closeEvidenceText = "close evidence text\n",
  priorClosedFeatures = [],
} = {}) {
  const dir = mkdtempSync(join(tmpdir(), "closecollide-"));
  // Own Git root so the state writer never resolves the enclosing checkout.
  const initialized = spawnSync("git", ["init", "-q", "-b", "main", dir], { encoding: "utf8" });
  assert.equal(initialized.status, 0, initialized.stderr);
  spawnSync("git", ["-C", dir, "config", "user.name", "Fixture Author"], { encoding: "utf8" });
  spawnSync("git", ["-C", dir, "config", "user.email", "fixture@example.invalid"], { encoding: "utf8" });
  mkdirSync(join(dir, "project"), { recursive: true });
  mkdirSync(join(dir, "specs"), { recursive: true });
  mkdirSync(join(dir, "evidence"), { recursive: true });
  const resultText = "```pipeline-result\n{\n  \"finalIntegrations\": []\n}\n```\n";
  writeFileSync(join(dir, "specs", "result.md"), resultText);
  writeFileSync(join(dir, closeEvidencePath), closeEvidenceText);
  const resultSha256 = createHash("sha256").update(resultText).digest("hex");
  const closeEvidenceSha256 = createHash("sha256").update(closeEvidenceText).digest("hex");
  const continuity = {
    schema: "pipeline.continuity.v0",
    featureId,
    revision: 0,
    runtime: { humanFacingLanguage: "en", activeDuty: "Coordinator" },
    authority: {
      prd: { path: "specs/prd.md", sha256: "a".repeat(64) },
      spec: { path: "specs/spec.md", sha256: "b".repeat(64) },
      result: { path: "specs/result.md", sha256: resultSha256 },
    },
    queueHead: {
      packageId: "P1", actionId: "continuity-writer", nextAction: "close",
      productRetryCount: 0, environmentRerouteCount: 0, dispatch: null,
    },
    blocker: null,
    acknowledgedFinal: null,
    resume: { mode: "immediate", sourceRevision: 0, reasonCode: "active-turn" },
    recovery: null,
    decisionTxn: null,
    capacity: { concurrencyLimit: 3, reservedCriticSlots: 1, reservedRecoverySlots: 1, fallbackPolicy: "defer" },
  };
  const state = {
    schema: "pipeline.state.v0",
    activeFeature: { id: featureId, planPath: "specs/prd.md", phase: "implementation" },
    planApproved: true,
    continuity,
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
  if (priorClosedFeatures.length > 0) state.closedFeatures = priorClosedFeatures;
  writeFileSync(statePath(dir), JSON.stringify(state, null, 2));
  const closeRequest = {
    schema: "pipeline.continuity-close.v0",
    featureId,
    expectedRevision: 0,
    result: { path: "specs/result.md", sha256: resultSha256 },
    closeEvidence: { path: closeEvidencePath, sha256: closeEvidenceSha256 },
  };
  writeFileSync(join(dir, "close-request.json"), JSON.stringify(closeRequest, null, 2));
  return { dir, closeRequestFile: "close-request.json" };
}

function closeCollideDeps(dir) {
  return { dir, allowLegacyClose: false, now: () => "2026-02-02T00:00:00.000Z", gitHead: () => ({ ok: true, commit: "c".repeat(40) }) };
}

function closeCollidePriorEntry(overrides = {}) {
  return {
    id: "earlier-feature",
    planPath: "specs/earlier-prd.md",
    phaseAtClose: "implementation",
    closedAt: "2026-01-01T00:00:00.000Z",
    closedBy: "po-test",
    forCommit: "a".repeat(40),
    continuityClose: {
      schema: "pipeline.continuity-close.v0",
      featureId: "earlier-feature",
      expectedRevision: 0,
      result: { path: "specs/earlier-result.md", sha256: "c".repeat(64) },
      closeEvidence: { path: "evidence/close.json", sha256: "d".repeat(64) },
    },
    ...overrides,
  };
}

// The former direct close route is intentionally retired: finish-feature owns
// the qualified Critic -> Verify -> reverify -> audit-bundle lifecycle.  A
// legacy close request must be rejected before it can reach any older
// close-evidence collision branch, with byte-identical state.
{
  const fx = closeCollideFixture({ closeEvidencePath: "evidence/close.json", priorClosedFeatures: [closeCollidePriorEntry()] });
  const before = readFileSync(statePath(fx.dir), "utf8");
  const refusal = capturedStderr(() => run(
    ["close-feature", "--by", "po-test", "--continuity-close-request", fx.closeRequestFile,
      "--architecture-impact", "no-architecture-impact"],
    closeCollideDeps(fx.dir),
  ));
  assert.equal(refusal.result, 2, "a legacy direct close must be refused (exit 2)");
  assert.equal(readFileSync(statePath(fx.dir), "utf8"), before,
    "a retired direct close must leave the state file byte-identical (zero mutation)");
  assert.ok(refusal.lines.some((line) => line.includes("CLOSE-AUDIT-MIGRATION-REQUIRED")),
    `refusal must name the mandatory qualified close route: ${refusal.lines.join(" ")}`);
}

console.log("pipeline-state.test.mjs (CB-1a): all checks passed");

// NVA-ALF-B2-7: po-authority-acknowledge-apply resolves runner from matching plan payload
// when --runner is omitted and environment has no runner marker.
{
  const { root, deps, planPath } = acknowledgeFixture("apply-resolves-runner-from-plan");
  const planned = invokeCaptured(["po-authority-acknowledge-plan", "--runner", "claude", "--by", "PO"], deps);
  assert.equal(planned.status, 0, planned.err);
  const plan = JSON.parse(planned.out);
  assert.equal(plan.runner, "claude");

  // Strip --runner from apply args
  const applyArgsWithoutRunner = acknowledgedApplyArgs(plan).filter((arg, i, arr) => arg !== "--runner" && arr[i - 1] !== "--runner");
  const attendedDeps = {
    ...deps,
    env: {}, // empty env - no CLAUDECODE / ANTIGRAVITY_AGENT
    isattyFn: () => true,
    readLineFn: () => PO_ACK_APPLY_CONFIRMATION_TOKEN,
  };
  const applied = invokeCaptured(applyArgsWithoutRunner, attendedDeps);
  assert.equal(applied.status, 0, applied.err);
}

// Feature-boundary regression: both cancellation receipt lineages are archived
// by terminal disposal and can never make the next feature non-draft.
{
  const featureId = "receipt-boundary-a";
  const planPath = `specs/${featureId}/prd.md`;
  const specPath = `specs/${featureId}/spec.md`;
  const { root, deps } = planAuthorityFixture({ featureId, planPath, specPath, now: "2026-09-20T13:00:00.000Z" });
  assert.equal(run(["submit-plan", "--by", "coordinator", "--profile", "feature"], deps), 0);
  let state = JSON.parse(readFileSync(statePath(root), "utf8"));
  const firstSubmissionSha256 = sha256CanonicalJson(state.planSubmission);
  assert.equal(run([
    "cancel-submitted-plan", "--by", "PO", "--submission-sha256", firstSubmissionSha256,
  ], deps), 0);
  assert.equal(run(["submit-plan", "--by", "coordinator", "--profile", "feature"], deps), 0);
  state = JSON.parse(readFileSync(statePath(root), "utf8"));
  const approval = {
    schema: "pipeline.plan-approval.v4",
    approvedBy: "PO", approvedAt: "2026-09-19T10:00:00.000Z",
    submissionSha256: "a".repeat(64), profileSha256: "b".repeat(64),
    poGateAuthority: {
      ...deps.poGateAuthority().value,
      planSha256: "c".repeat(64), specSha256: "d".repeat(64),
    },
    priorInvalidationSha256: null,
  };
  state.planApproval = approval;
  state.planInvalidation = {
    schema: "pipeline.plan-invalidation.v1", featureId,
    invalidatedSubmissionSha256: "e".repeat(64),
    invalidatedApprovalSha256: sha256CanonicalJson(approval),
    invalidatedBy: "PO", invalidatedAt: "2026-09-19T11:00:00.000Z", reason: "reopen-design",
  };
  writeFileSync(statePath(root), JSON.stringify(state, null, 2) + "\n");
  const successorSha256 = sha256CanonicalJson(state.planSubmission);
  const approvalSha256 = sha256CanonicalJson(state.planApproval);
  const invalidationSha256 = sha256CanonicalJson(state.planInvalidation);
  assert.equal(run([
    "cancel-mixed-plan-state",
    "--by", "PO", "--reason", "Retire mixed history",
    "--submission-sha256", successorSha256,
    "--approval-sha256", approvalSha256,
    "--invalidation-sha256", invalidationSha256,
  ], deps), 0);
  const recovered = JSON.parse(readFileSync(statePath(root), "utf8"));
  assert.equal(recovered.planCancellation.submissionSha256, firstSubmissionSha256);
  assert.equal(recovered.planMixedStateRecovery.submissionSha256, successorSha256);

  assert.equal(run([
    "discard-feature", "--by", "PO", "--reason", "Feature A retired after recovery",
  ], { ...deps, gitHead: () => ({ ok: true, commit: "f".repeat(40) }) }), 0);
  const discarded = JSON.parse(readFileSync(statePath(root), "utf8"));
  assert.equal(discarded.planCancellation, undefined);
  assert.equal(discarded.planMixedStateRecovery, undefined);
  assert.deepEqual(discarded.discardedFeatures.at(-1).planCancellation, recovered.planCancellation);
  assert.deepEqual(discarded.discardedFeatures.at(-1).planMixedStateRecovery, recovered.planMixedStateRecovery);

  const nextFeatureId = "receipt-boundary-b";
  assert.equal(run([
    "set-feature", "--id", nextFeatureId, "--plan-path", `specs/${nextFeatureId}/prd.md`,
  ], deps), 0);
  const featureB = JSON.parse(readFileSync(statePath(root), "utf8"));
  assert.equal(featureB.activeFeature.id, nextFeatureId);
  assert.equal(featureB.planCancellation, undefined);
  assert.equal(featureB.planMixedStateRecovery, undefined);
  const inspected = capturedStdout(() => run(["inspect"], deps));
  assert.equal(inspected.result, 0);
  const payload = JSON.parse(inspected.lines.join("\n"));
  assert.equal(payload.status, "draft");
  assert.equal(payload.lifecycle.ok, true);
  assert.equal(payload.mixedPlanRecovery, null);
}

// NVA-G19: only the exact current unapproved submission can be withdrawn.
// The persisted receipt is replayable only with the same immutable tuple;
// replay must not rewrite State or the next-action documents.
{
  const featureId = "nva-g19-cancellation";
  const planPath = `specs/${featureId}/prd_${featureId}.md`;
  const specPath = `specs/${featureId}/spec.md`;
  const { root, deps } = planAuthorityFixture({ featureId, planPath, specPath, now: "2026-09-19T12:00:00.000Z" });
  assert.equal(run(["submit-plan", "--by", "coordinator", "--profile", "feature"], deps), 0);
  const submitted = JSON.parse(readFileSync(statePath(root), "utf8"));
  const digest = sha256CanonicalJson(submitted.planSubmission);
  assert.equal(run(["cancel-submitted-plan", "--by", "PO", "--submission-sha256", digest], deps), 0);
  const cancelledBytes = readFileSync(statePath(root), "utf8");
  const cancelled = JSON.parse(cancelledBytes);
  assert.deepEqual(cancelled.planCancellation, {
    schema: "pipeline.plan-cancellation.v1", featureId, submissionSha256: digest,
    cancelledBy: "PO", cancelledAt: "2026-09-19T12:00:00.000Z",
  });
  assert.equal(cancelled.planSubmission, undefined);
  assert.equal(cancelled.planApproval, undefined);
  assert.equal(cancelled.planPresentation, undefined);
  assert.equal(cancelled.planApprovalBriefing, undefined);
  assert.equal(cancelled.continuity.revision, submitted.continuity.revision + 1);
  assert.equal(run(["cancel-submitted-plan", "--by", "PO", "--submission-sha256", digest], deps), 0);
  assert.equal(readFileSync(statePath(root), "utf8"), cancelledBytes, "exact replay is a State zero-write");
  const refusal = capturedStderr(() => run(["cancel-submitted-plan", "--by", "Other", "--submission-sha256", digest], deps));
  assert.equal(refusal.result, 2);
  assert.ok(refusal.lines.some((line) => line.includes("PLAN-CANCEL-ALREADY-CANCELLED")));
  assert.equal(readFileSync(statePath(root), "utf8"), cancelledBytes, "a conflicting replay is also a State zero-write");
  assert.equal(run(["submit-plan", "--by", "coordinator", "--profile", "feature"], deps), 0);
  const successor = JSON.parse(readFileSync(statePath(root), "utf8"));
  assert.deepEqual(successor.planCancellation, cancelled.planCancellation);
}

// B9.1: inspection exposes only the dedicated mixed-state recovery, then the
// exact three-digest writer preserves invalidation and replays without writes.
{
  const featureId = "b91-mixed-plan-state";
  const planPath = `specs/${featureId}/prd_${featureId}.md`;
  const specPath = `specs/${featureId}/spec.md`;
  const { root, deps } = planAuthorityFixture({ featureId, planPath, specPath, now: "2026-09-20T12:00:00.000Z" });
  assert.equal(run(["submit-plan", "--by", "coordinator", "--profile", "feature"], deps), 0);
  const state = JSON.parse(readFileSync(statePath(root), "utf8"));
  const approval = {
    schema: "pipeline.plan-approval.v4",
    approvedBy: "PO", approvedAt: "2026-09-19T10:00:00.000Z",
    submissionSha256: "a".repeat(64), profileSha256: "b".repeat(64),
    poGateAuthority: {
      ...deps.poGateAuthority().value,
      planSha256: "c".repeat(64), specSha256: "d".repeat(64),
    },
    priorInvalidationSha256: null,
  };
  state.planApproval = approval;
  state.planInvalidation = {
    schema: "pipeline.plan-invalidation.v1", featureId,
    invalidatedSubmissionSha256: "e".repeat(64),
    invalidatedApprovalSha256: sha256CanonicalJson(approval),
    invalidatedBy: "PO", invalidatedAt: "2026-09-19T11:00:00.000Z", reason: "reopen-design",
  };
  state.planPresentation = { schema: "fixture" };
  state.planApprovalBriefing = { schema: "fixture" };
  writeFileSync(statePath(root), JSON.stringify(state, null, 2) + "\n");

  const submissionSha256 = sha256CanonicalJson(state.planSubmission);
  const approvalSha256 = sha256CanonicalJson(state.planApproval);
  const invalidationSha256 = sha256CanonicalJson(state.planInvalidation);
  const inspected = capturedStdout(() => run(["inspect"], deps));
  assert.equal(inspected.result, 0);
  const payload = JSON.parse(inspected.lines.join("\n"));
  assert.deepEqual(payload.mixedPlanRecovery, { submissionSha256, approvalSha256, invalidationSha256 });
  assert.equal(payload.nextAction.kind, "collect-input");
  assert.deepEqual(payload.nextAction.inputs.map((input) => input.name), ["by", "reason"]);
  assert.deepEqual(payload.nextAction.applyAction.argv.slice(1), [
    "cancel-mixed-plan-state",
    "--by", "<MIXED_PLAN_RECOVERY_ACTOR>",
    "--reason", "<MIXED_PLAN_RECOVERY_REASON>",
    "--submission-sha256", submissionSha256,
    "--approval-sha256", approvalSha256,
    "--invalidation-sha256", invalidationSha256,
  ]);
  assert.ok(payload.nextAction.guidance.includes("Ordinary cancel-submitted-plan does not apply"));

  const argv = payload.nextAction.applyAction.argv.slice(1).map((value) => value === "<MIXED_PLAN_RECOVERY_ACTOR>"
    ? "PO" : value === "<MIXED_PLAN_RECOVERY_REASON>" ? "Retire mixed history" : value);
  assert.equal(run(argv, deps), 0);
  const recoveredBytes = readFileSync(statePath(root), "utf8");
  const recovered = JSON.parse(recoveredBytes);
  assert.deepEqual(recovered.planInvalidation, state.planInvalidation);
  assert.deepEqual(recovered.planMixedStateRecovery, {
    schema: "pipeline.plan-mixed-state-recovery.v1", featureId,
    submissionSha256, approvalSha256, invalidationSha256,
    recoveredBy: "PO", recoveredAt: "2026-09-20T12:00:00.000Z", reason: "Retire mixed history",
  });
  for (const key of ["planSubmission", "planApproval", "planPresentation", "planApprovalBriefing"]) {
    assert.equal(recovered[key], undefined);
  }
  assert.equal(recovered.continuity.revision, state.continuity.revision + 1);
  assert.equal(run(argv, deps), 0);
  assert.equal(readFileSync(statePath(root), "utf8"), recoveredBytes, "exact replay is a zero-write");
  const competing = capturedStderr(() => run(argv.map((value) => value === "PO" ? "Other" : value), deps));
  assert.equal(competing.result, 2);
  assert.ok(competing.lines.some((line) => line.includes("PLAN-MIXED-CANCEL-ALREADY-RECOVERED")));
}

// PROFILE-EXISTING-GATE-R3: real canonical writer and shared attended primitive.
import { resolveIntakeCheckpointPaths, readOnboardingIntakeCheckpoint } from '../lib/onboarding-continuity.mjs';
function persistedProfileFixture(profile = 'feature') {
  const id = `profile-authority-${profile}`;
  const fixture = planAuthorityFixture({ featureId: id, planPath: `specs/${id}/prd_${id}.md`, specPath: `specs/${id}/spec.md` });
  const paths = resolveIntakeCheckpointPaths({ rootDir: fixture.root, create: true });
  mkdirSync(paths.directory, { recursive: true });
  const checkpoint = { schema: 'pipeline.onboarding-intake-checkpoint.v1', root: fixture.root, revision: 0,
    createdAt: now, updatedAt: now, consent: null, values: { gitAuthor: null, language: 'en', profile },
    materialInput: [], designQuestions: null, transactionState: 'collecting', generated: null };
  writeFileSync(paths.checkpoint, JSON.stringify({ ...checkpoint, contentSha256: sha256CanonicalJson(checkpoint) }) + '\n');
  assert.equal(readOnboardingIntakeCheckpoint({ rootDir: fixture.root }).value.values.profile, profile);
  return { ...fixture, checkpointPath: paths.checkpoint };
}
function profileSourceBytes(fixture) {
  return [statePath(fixture.root), join(fixture.root, fixture.planPath), join(fixture.root, fixture.specPath), fixture.checkpointPath].filter(Boolean).map(p => [p, readFileSync(p)]);
}
function assertProfileBytesUnchanged(before) {
  for (const [p, bytes] of before) assert.deepEqual(readFileSync(p), bytes, 'refused profile action changes no source authority');
}
function profilePlan(fixture, to = 'mini', reason = 'Use the smaller course after explicit PO review.') {
  const result = invokeCaptured(['po-authority-acknowledge-plan', '--root', fixture.root, '--by', 'PO', '--runner', 'codex', '--profile', to, '--reason', reason], fixture.deps);
  assert.equal(result.status, 0, result.err);
  return JSON.parse(result.out);
}
function attendedProfileDeps(fixture, extra = {}) {
  return { ...fixture.deps, v4Inspection: () => ({ status: 'ready' }), isattyFn: () => true, readLineFn: () => PO_ACK_APPLY_CONFIRMATION_TOKEN, ...extra };
}

{
  const fixture = persistedProfileFixture();
  const before = profileSourceBytes(fixture);
  const denied = invokeCaptured(['submit-plan', '--by', 'Human', '--profile', 'mini'], fixture.deps);
  assert.equal(denied.status, 2);
  assert.match(denied.err, /PROFILE-CHANGE-REQUIRES-PO/);
  assertProfileBytesUnchanged(before);
  console.log('PASS canonical feature -> mini denial and zero mutation');
}

{
  const fixture = persistedProfileFixture();
  const { root, deps } = fixture;
  assert.equal(invokeCaptured(['submit-plan', '--by', 'coordinator', '--profile', 'feature'], deps).status, 0);
  assert.equal(JSON.parse(readFileSync(statePath(root), 'utf8')).selectedProfile, 'feature');
  const awaiting = profileSourceBytes(fixture);
  const repeated = invokeCaptured(['submit-plan', '--by', 'coordinator', '--profile', 'feature'], deps);
  assert.equal(repeated.status, 2);
  assert.match(repeated.err, /PLAN-SUBMIT-STATE-INVALID/);
  assertProfileBytesUnchanged(awaiting);
  const submitted = JSON.parse(readFileSync(statePath(root), 'utf8'));
  assert.equal(invokeCaptured(['cancel-submitted-plan', '--by', 'PO', '--submission-sha256', sha256CanonicalJson(submitted.planSubmission)], deps).status, 0);
  const laterDeps = { ...deps, now: () => '2026-08-27T10:01:00.000Z' };
  assert.equal(invokeCaptured(['submit-plan', '--by', 'coordinator', '--profile', 'feature'], laterDeps).status, 0, 'same profile submits a new timestamped submission after returning to Draft');
  // QG-04 (E12, ADR-0085): retargeted to the retirement contract; see assertPresentRetired.
  assertPresentRetired(root, laterDeps);
  if (RETIRED_ROUTE_TAIL_LIVE) {
  assert.equal(invokeCaptured(presentFeaturePlanArgs(laterDeps), laterDeps).status, 0);
  signPresentedFeaturePlan(root, laterDeps);
  assert.equal(invokeCaptured(approveFeaturePlanArgs(root), laterDeps).status, 0);
  const approved = profileSourceBytes(fixture);
  const deniedApproved = invokeCaptured(['submit-plan', '--by', 'coordinator', '--profile', 'feature'], laterDeps);
  assert.equal(deniedApproved.status, 2);
  assert.match(deniedApproved.err, /PLAN-SUBMIT-STATE-INVALID/);
  assertProfileBytesUnchanged(approved);
  }
  console.log('PASS same-profile Draft contract and exact approved-state preservation');
}

{
  const id = 'profile-initial-selection';
  const fixture = planAuthorityFixture({ featureId: id, planPath: `specs/${id}/prd_${id}.md`, specPath: `specs/${id}/spec.md` });
  assert.equal(invokeCaptured(['submit-plan', '--by', 'coordinator', '--profile', 'feature'], fixture.deps).status, 0);
  const submitted = JSON.parse(readFileSync(statePath(fixture.root), 'utf8'));
  assert.equal(submitted.selectedProfile, 'feature');
  assert.equal(invokeCaptured(['cancel-submitted-plan', '--by', 'PO', '--submission-sha256', sha256CanonicalJson(submitted.planSubmission)], fixture.deps).status, 0);
  const cancelled = profileSourceBytes(fixture);
  const denied = invokeCaptured(['submit-plan', '--by', 'Human', '--profile', 'mini'], fixture.deps);
  assert.equal(denied.status, 2);
  assert.match(denied.err, /PROFILE-CHANGE-REQUIRES-PO/);
  assertProfileBytesUnchanged(cancelled);
  console.log('PASS initial selection survives cancellation without intake');
}

{
  const fixture = persistedProfileFixture('mini');
  assert.equal(invokeCaptured(['submit-plan', '--by', 'coordinator', '--profile', 'mini'], fixture.deps).status, 0);
  const state = JSON.parse(readFileSync(statePath(fixture.root), 'utf8'));
  state.selectedProfile = 'feature';
  writeFileSync(statePath(fixture.root), JSON.stringify(state, null, 2) + '\n');
  const before = profileSourceBytes(fixture);
  for (const argv of [['submit-plan', '--by', 'Human', '--profile', 'mini'], ['approve-plan', '--by', 'Human'], ['set-phase', '--phase', 'implementation']]) {
    const result = invokeCaptured(argv, fixture.deps);
    assert.equal(result.status, 2);
    assert.match(result.err, /PROFILE-AUTHORITY-CONFLICT/);
    assertProfileBytesUnchanged(before);
  }
  console.log('PASS conflicting choice blocks submission/approval/implementation');
}

{
  const fixture = persistedProfileFixture();
  const checkpoint = JSON.parse(readFileSync(fixture.checkpointPath, 'utf8'));
  checkpoint.values.profile = 'mini';
  writeFileSync(fixture.checkpointPath, JSON.stringify(checkpoint) + '\n');
  const before = profileSourceBytes(fixture);
  const invalid = invokeCaptured(['submit-plan', '--by', 'Human', '--profile', 'mini'], fixture.deps);
  assert.equal(invalid.status, 2);
  assert.match(invalid.err, /PROFILE-AUTHORITY-INVALID/);
  assertProfileBytesUnchanged(before);
  console.log('PASS malformed intake cannot reset selection');
}

// The following action tests reuse the real existing PO acknowledgement
// plan/apply, shared attended primitive and lock/journal/postimage machinery.
{
  const fixture = persistedProfileFixture();
  const planned = profilePlan(fixture);
  assert.deepEqual(planned.profileChange.from, 'feature');
  assert.equal(planned.profileChange.to, 'mini');
  assert.equal(planned.profileChange.stateSha256, sha256Hex(readFileSync(statePath(fixture.root))));
  const before = profileSourceBytes(fixture);
  const unattended = invokeCaptured(acknowledgedApplyArgs(planned), { ...fixture.deps, isattyFn: () => false, readLineFn: () => PO_ACK_APPLY_CONFIRMATION_TOKEN });
  assert.equal(unattended.status, 1);
  assert.match(unattended.err, /CHAT-GATE-NOT-ATTENDED/);
  assertProfileBytesUnchanged(before);
  const wrong = invokeCaptured(acknowledgedApplyArgs(planned), attendedProfileDeps(fixture, { readLineFn: () => 'WRONG' }));
  assert.equal(wrong.status, 1);
  assert.match(wrong.err, /CHAT-GATE-CONFIRMATION-MISMATCH/);
  assertProfileBytesUnchanged(before);
  const pipe = spawnSync(process.execPath, planned.applyAction.argv, { cwd: fixture.root, env: { ...process.env, CLAUDE_PROJECT_DIR: fixture.root }, encoding: 'utf8', input: `${PO_ACK_APPLY_CONFIRMATION_TOKEN}\n` });
  assert.equal(pipe.status, 1, pipe.stderr);
  assert.match(pipe.stderr, /CHAT-GATE-NOT-ATTENDED/);
  assertProfileBytesUnchanged(before);
  const applied = invokeCaptured(acknowledgedApplyArgs(planned), attendedProfileDeps(fixture));
  assert.equal(applied.status, 0, applied.err);
  const changed = JSON.parse(readFileSync(statePath(fixture.root), 'utf8'));
  assert.equal(changed.selectedProfile, 'mini');
  assert.equal(changed.planApproved, false);
  assert.equal(changed.activeFeature.phase, 'design');
  assert.equal(changed.poGateAcknowledgement.profileChanges.at(-1).binding.from, 'feature');
  assert.equal(changed.poGateAcknowledgement.profileChanges.at(-1).binding.to, 'mini');
  assert.equal(changed.poGateAcknowledgement.profileChanges.at(-1).binding.reason, planned.profileChange.reason);
  const after = profileSourceBytes(fixture);
  assert.deepEqual(after.slice(1), before.slice(1), 'profile confirmation itself changes no document/intake bytes');
  const replay = invokeCaptured(acknowledgedApplyArgs(planned), attendedProfileDeps(fixture));
  assert.equal(replay.status, 2);
  assertProfileBytesUnchanged(after);
  assert.equal(invokeCaptured(['submit-plan', '--by', 'coordinator', '--profile', 'mini'], fixture.deps).status, 0, 'explicitly changed profile is now current');
  console.log('PASS existing attended apply, real pipe/wrong/unattended denial, audit and one-use replay');
}
{
  const id = 'profile-legacy-cancellation';
  const fixture = planAuthorityFixture({ featureId: id, planPath: `specs/${id}/prd_${id}.md`, specPath: `specs/${id}/spec.md` });
  assert.equal(invokeCaptured(['submit-plan', '--by', 'coordinator', '--profile', 'feature'], fixture.deps).status, 0);
  const legacy = JSON.parse(readFileSync(statePath(fixture.root), 'utf8'));
  delete legacy.selectedProfile;
  writeFileSync(statePath(fixture.root), JSON.stringify(legacy, null, 2) + '\n');
  assert.equal(invokeCaptured(['cancel-submitted-plan', '--by', 'PO', '--submission-sha256', sha256CanonicalJson(legacy.planSubmission)], fixture.deps).status, 0);
  assert.equal(JSON.parse(readFileSync(statePath(fixture.root), 'utf8')).selectedProfile, 'feature');
  const before = profileSourceBytes(fixture);
  assert.equal(invokeCaptured(['submit-plan', '--by', 'Human', '--profile', 'mini'], fixture.deps).status, 2);
  assertProfileBytesUnchanged(before);
  console.log('PASS legacy submission-only choice survives cancellation');
}

{
  const fixture = persistedProfileFixture();
  const args = ['po-authority-acknowledge-plan', '--root', fixture.root, '--by', 'PO', '--runner', 'codex'];
  const before = profileSourceBytes(fixture);
  for (const pair of [['--profile', 'mini'], ['--reason', 'reviewed'], ['--profile', 'mini', '--reason', ''],
    ['--profile', 'mini', '--reason', 'line\nbreak'], ['--profile', 'mini', '--reason', 'é'.repeat(1025)],
    ['--profile', 'mini', '--reason', 'reviewed', '--profile', 'feature'], ['--profile=mini', '--reason', 'reviewed']]) {
    assert.equal(invokeCaptured([...args, ...pair], fixture.deps).status, 2);
    assertProfileBytesUnchanged(before);
  }
  assert.equal(invokeCaptured([...args, '--profile', 'feature', '--reason', 'same'], fixture.deps).status, 2);
  const plan = profilePlan(fixture);
  const apply = acknowledgedApplyArgs(plan);
  for (const flag of ['--profile', '--reason', '--by', '--runner']) {
    const changed = [...apply];
    changed[changed.indexOf(flag) + 1] = flag === '--profile' ? 'epic' : flag === '--runner' ? 'claude' : 'different';
    assert.equal(invokeCaptured(changed, attendedProfileDeps(fixture)).status, 2);
    assertProfileBytesUnchanged(before);
  }
  const absentId = 'profile-absent-choice';
  const absent = planAuthorityFixture({ featureId: absentId, planPath: `specs/${absentId}/prd_${absentId}.md`, specPath: `specs/${absentId}/spec.md` });
  const refused = invokeCaptured(['po-authority-acknowledge-plan', '--root', absent.root, '--by', 'PO', '--runner', 'codex', '--profile', 'mini', '--reason', 'reviewed'], absent.deps);
  assert.equal(refused.status, 2);
  assert.match(refused.err, /PO-ACK-PROFILE-SELECTION-ABSENT/);
  console.log('PASS exact profile/reason grammar and bound actor/runner/choice/reason refusal');
}

for (const kind of ['state', 'revision', 'prd', 'spec', 'intake', 'candidate']) {
  const fixture = persistedProfileFixture();
  const plan = profilePlan(fixture);
  let deps = attendedProfileDeps(fixture);
  if (kind === 'state' || kind === 'revision') {
    const state = JSON.parse(readFileSync(statePath(fixture.root), 'utf8'));
    if (kind === 'state') state.updatedAt = '2026-08-27T10:02:00.000Z';
    else state.continuity.revision += 1;
    writeFileSync(statePath(fixture.root), JSON.stringify(state, null, 2) + '\n');
  } else if (kind === 'candidate') {
    deps = { ...deps, gitCandidate: () => ({ ok: true, commit: 'e'.repeat(40), tree: 'f'.repeat(40) }) };
  } else {
    const p = kind === 'intake' ? fixture.checkpointPath : join(fixture.root, kind === 'prd' ? fixture.planPath : fixture.specPath);
    writeFileSync(p, readFileSync(p, 'utf8') + '\n');
  }
  const before = profileSourceBytes(fixture);
  const result = invokeCaptured(acknowledgedApplyArgs(plan), deps);
  assert.equal(result.status, 2, `${kind}: ${result.err}`);
  assert.match(result.err, /stale/);
  assertProfileBytesUnchanged(before);
}
console.log('PASS pre-confirmation state/revision/PRD/Spec/intake/candidate drift');

for (const seam of ['afterRebindTransactionPrepared', 'afterRebindPrdWritten']) {
  const fixture = persistedProfileFixture();
  const plan = profilePlan(fixture);
  const initial = profileSourceBytes(fixture);
  let raced;
  const deps = attendedProfileDeps(fixture, { [seam]: () => {
    const state = JSON.parse(readFileSync(statePath(fixture.root), 'utf8'));
    state.continuity.revision += 1;
    writeFileSync(statePath(fixture.root), JSON.stringify(state, null, 2) + '\n');
    raced = profileSourceBytes(fixture);
  } });
  const result = invokeCaptured(acknowledgedApplyArgs(plan), deps);
  assert.equal(result.status, 2, result.err);
  assert.match(result.err, /preimage drifted/);
  assertProfileBytesUnchanged(raced);
  assert.deepEqual(raced.slice(1), initial.slice(1));
}
console.log('PASS lock/journal prepared and immediately-before-State-write CAS refusal');

for (const kind of ['spec', 'candidate', 'v4']) {
  const fixture = persistedProfileFixture();
  const plan = profilePlan(fixture);
  const before = profileSourceBytes(fixture);
  let changedCandidate = false;
  const deps = attendedProfileDeps(fixture, {
    ...(kind === 'candidate' ? { gitCandidate: () => changedCandidate
      ? { ok: true, commit: 'e'.repeat(40), tree: 'f'.repeat(40) } : fixture.deps.gitCandidate(fixture.root) } : {}),
    ...(kind === 'v4' ? { v4Inspection: () => ({ status: 'blocked' }) } : {}),
    afterRebindStateWritten: () => {
      changedCandidate = true;
      if (kind === 'spec') writeFileSync(join(fixture.root, fixture.specPath), '# drift after State write\n');
    },
  });
  const result = invokeCaptured(acknowledgedApplyArgs(plan), deps);
  assert.equal(result.status, 2, `${kind}: ${result.err}`);
  assert.match(result.err, /postimage readback failed.*rollback verified/);
  assert.deepEqual(readFileSync(statePath(fixture.root)), before[0][1]);
  assert.deepEqual(readFileSync(join(fixture.root, fixture.planPath)), before[1][1]);
  assert.deepEqual(readFileSync(fixture.checkpointPath), before[3][1]);
}
console.log('PASS exact postimage candidate/Spec and existing V4 failure rollback');

{
  const fixture = persistedProfileFixture();
  assert.equal(invokeCaptured(['submit-plan', '--by', 'coordinator', '--profile', 'feature'], fixture.deps).status, 0);
  commitGlobalHumanApproval(fixture.root, 'chat');
  const plan = profilePlan(fixture);
  const before = profileSourceBytes(fixture);
  let touchedInput = false;
  const result = invokeCaptured(acknowledgedApplyArgs(plan), { ...fixture.deps, isattyFn: () => false, readLineFn: () => { touchedInput = true; return PO_ACK_APPLY_CONFIRMATION_TOKEN; } });
  assert.equal(result.status, 1);
  assert.match(result.err, /CHAT-GATE-NOT-ATTENDED/);
  assert.equal(touchedInput, false);
  assertProfileBytesUnchanged(before);
  console.log('PASS committed global chat never bypasses attended profile confirmation');
}

for (const startingLifecycle of ['approved', 'implementing']) {
  const fixture = persistedProfileFixture();
  assert.equal(invokeCaptured(['submit-plan', '--by', 'coordinator', '--profile', 'feature'], fixture.deps).status, 0);
  // QG-04 (E12, ADR-0085): retargeted to the retirement contract; see assertPresentRetired.
  // The approved/implementing profile-change tail needs a presented package and stays dormant.
  assertPresentRetired(fixture.root, fixture.deps);
  if (!RETIRED_ROUTE_TAIL_LIVE) continue;
  assert.equal(invokeCaptured(presentFeaturePlanArgs(fixture.deps), fixture.deps).status, 0);
  signPresentedFeaturePlan(fixture.root, fixture.deps);
  assert.equal(invokeCaptured(approveFeaturePlanArgs(fixture.root), fixture.deps).status, 0);
  if (startingLifecycle === 'implementing') {
    mkdirSync(join(fixture.root, '.claude'), { recursive: true });
    const calibration = JSON.stringify({ project: 'synthetic-profile-test', verify: 'node --test', handover: 'docs/state.md' }) + '\n';
    writeFileSync(join(fixture.root, 'project/pipeline.json'), calibration);
    writeFileSync(join(fixture.root, '.claude/pipeline.json'), calibration);
    const entered = invokeCaptured(['set-phase', '--phase', 'implementation'], {
      ...fixture.deps, architectureEntryReadiness: () => ({ status: 'ready' }),
    });
    assert.equal(entered.status, 0, entered.err);
  }
  const approved = JSON.parse(readFileSync(statePath(fixture.root), 'utf8'));
  const plan = profilePlan(fixture);
  const result = invokeCaptured(acknowledgedApplyArgs(plan), attendedProfileDeps(fixture));
  assert.equal(result.status, 0, result.err);
  const state = JSON.parse(readFileSync(statePath(fixture.root), 'utf8'));
  assert.equal(state.activeFeature.phase, 'design');
  assert.equal(state.planApproved, false);
  assert.deepEqual(state.planApproval, approved.planApproval);
  assert.equal(state.planInvalidation.invalidatedApprovalSha256, sha256CanonicalJson(approved.planApproval));
  assert.equal(invokeCaptured(['set-phase', '--phase', 'implementation'], fixture.deps).status, 2);
  assert.equal(invokeCaptured(approveFeaturePlanArgs(fixture.root), fixture.deps).status, 2, 'old final signed approval cannot reapprove the changed choice');
  const reverse = profilePlan(fixture, 'feature', 'PO chooses the feature course again.');
  assert.equal(invokeCaptured(acknowledgedApplyArgs(reverse), attendedProfileDeps(fixture)).status, 0);
  const reversed = JSON.parse(readFileSync(statePath(fixture.root), 'utf8'));
  assert.equal(reversed.poGateAcknowledgement.profileChanges.length, 2);
  assert.equal(reversed.selectedProfile, 'feature');
  console.log(`PASS ${startingLifecycle} choice reopens real design and invalidates exact approval; chained change`);
}
// C68 D12 (F4 rest, AC-239, finding 4 of agy-windows-consumer-findings-2026-11-27): the profile change after `reopen-design`. A reopened approved plan retains its
// submission and approval and records a `planInvalidation` that binds both. The PO then edits the PRD, and the profile change used to be refused
// PO-ACK-CONTINUITY: for a sealed package the continuity still binds the invalidated submission while the edited PRD no longer equals it (cause 2 of
// c68-d8 item 1b); for a late-binding package the authority is a draft that binds no digest and the acknowledge route refuses a draft (cause 1).
function reopenedProfileFixture({ draftAuthority = false, editPrd = true } = {}) {
  const fixture = persistedProfileFixture('feature');
  const { root, deps, planPath, specPath } = fixture;
  const state = JSON.parse(readFileSync(statePath(root), 'utf8'));
  const planSha = sha256Hex(readFileSync(join(root, planPath)));
  const specSha = sha256Hex(readFileSync(join(root, specPath)));
  const submission = { schema: 'pipeline.plan-submission.v1', featureId: state.activeFeature.id, planPath, planSha256: planSha, specPath, specSha256: specSha,
    profile: 'feature', profileSha256: '5'.repeat(64), submittedBy: 'coordinator', submittedAt: '2026-08-27T09:00:00.000Z' };
  const approval = { schema: 'pipeline.plan-approval.v4', approvedBy: 'PO', approvedAt: '2026-08-27T09:05:00.000Z', submissionSha256: sha256CanonicalJson(submission),
    profileSha256: submission.profileSha256, poGateAuthority: { ...deps.poGateAuthority().value, planSha256: planSha, specSha256: specSha }, priorInvalidationSha256: null };
  state.planSubmission = submission;
  state.planApproval = approval;
  state.selectedProfile = 'feature';
  state.planInvalidation = { schema: 'pipeline.plan-invalidation.v1', featureId: state.activeFeature.id, invalidatedSubmissionSha256: sha256CanonicalJson(submission),
    invalidatedApprovalSha256: sha256CanonicalJson(approval), invalidatedBy: 'PO', invalidatedAt: '2026-08-27T09:30:00.000Z', reason: 'reopen-design' };
  if (draftAuthority) state.continuity.authority = { sealed: false, prd: { path: planPath }, spec: { path: specPath }, result: null };
  writeFileSync(statePath(root), JSON.stringify(state, null, 2) + '\n');
  if (editPrd) writeFileSync(join(root, planPath), `${readFileSync(join(root, planPath), 'utf8')}\nEdited after reopen-design.\n`);
  // The shared fixture's PO-authority stub ignores the digests it is asked about; an edited PRD needs the stub that reports them back (as acknowledgeFixture does).
  const honestDeps = { ...deps, poGateAuthority: ({ expectedPlanSha256, expectedSpecSha256 }) => ({ ok: true,
    value: { ...deps.poGateProfile().value, schema: 'pipeline.po-gate-authority.v2', planPath, planSha256: expectedPlanSha256, specPath, specSha256: expectedSpecSha256 } }) };
  return { ...fixture, deps: honestDeps, state };
}
function reopenedProfileArgs(fixture, to = 'mini', reason = 'The PO chooses the smaller course after reopening the design.') {
  return ['po-authority-acknowledge-plan', '--root', fixture.root, '--by', 'PO', '--runner', 'codex', '--profile', to, '--reason', reason];
}
{
  // Which cause applies: an unedited sealed PRD is admitted, an edited sealed PRD and a draft authority are the two refused shapes.
  const diagnostics = {};
  for (const [name, options] of [['sealed-unedited', { editPrd: false }], ['sealed-edited', {}], ['draft-edited', { draftAuthority: true }]]) {
    const fixture = reopenedProfileFixture(options);
    const result = invokeCaptured(reopenedProfileArgs(fixture), fixture.deps);
    diagnostics[name] = { status: result.status, refusal: /PO-ACK-[A-Z-]+/.exec(result.err)?.[0] ?? null };
  }
  console.log(`D12 diagnostics ${JSON.stringify(diagnostics)}`);
  assert.deepEqual(diagnostics, { 'sealed-unedited': { status: 0, refusal: null }, 'sealed-edited': { status: 0, refusal: null }, 'draft-edited': { status: 0, refusal: null } });
  console.log('PASS D12 reopened approved plan: the profile change is planned for a sealed edited PRD and for a draft authority');
}
for (const draftAuthority of [false, true]) {
  // Through apply: the stored State changes the profile only, retains the evidence byte for byte, binds no digest into a draft and resubmits.
  const fixture = reopenedProfileFixture({ draftAuthority });
  const before = JSON.parse(readFileSync(statePath(fixture.root), 'utf8'));
  const plan = profilePlan(fixture, 'mini', 'The PO chooses the smaller course after reopening the design.');
  const applied = invokeCaptured(acknowledgedApplyArgs(plan), attendedProfileDeps(fixture));
  assert.equal(applied.status, 0, applied.err);
  const after = JSON.parse(readFileSync(statePath(fixture.root), 'utf8'));
  assert.equal(after.selectedProfile, 'mini');
  assert.equal(after.planApproved, false);
  assert.equal(after.activeFeature.phase, 'design');
  for (const key of ['planSubmission', 'planApproval', 'planInvalidation']) assert.deepEqual(after[key], before[key], `${key} is retained, not reopened a second time`);
  assert.equal(after.poGateAcknowledgement.profileChanges.at(-1).binding.to, 'mini');
  if (draftAuthority) {
    assert.equal(after.continuity.authority.sealed, false);
    assert.equal(after.continuity.authority.prd.sha256, undefined, 'a draft authority binds no PRD digest');
    assert.equal(after.continuity.authority.spec.sha256, undefined, 'a draft authority binds no Spec digest');
  } else {
    assert.equal(after.continuity.authority.prd.sha256, sha256Hex(readFileSync(join(fixture.root, fixture.planPath))));
  }
  // Not asserted: a following `submit-plan`. The shared fixture's design package binds the ORIGINAL PRD digest, so the edited PRD is refused there
  // (PLAN-SUBMIT-SOURCE-DRIFT) for a reason that has nothing to do with the profile change; the stored State above is what this case proves.
  console.log(`PASS D12 reopened approved plan: profile change applied (${draftAuthority ? 'draft' : 'sealed'} authority)`);
}
{
  // Nothing else is weakened: without `--profile` a draft authority is still refused, and the profile change still needs the recorded invalidation
  // to bind the exact retained submission and approval, an idle dispatch queue and no blocker.
  const plain = reopenedProfileFixture({ draftAuthority: true });
  const plainBefore = profileSourceBytes(plain);
  const refusedPlain = invokeCaptured(['po-authority-acknowledge-plan', '--root', plain.root, '--by', 'PO', '--runner', 'codex'], plain.deps);
  assert.equal(refusedPlain.status, 2);
  assert.match(refusedPlain.err, /PO-ACK-CONTINUITY/);
  assertProfileBytesUnchanged(plainBefore);
  const mutations = {
    'no invalidation record': (state) => { delete state.planInvalidation; },
    'invalidation binds another approval': (state) => { state.planInvalidation.invalidatedApprovalSha256 = '0'.repeat(64); },
    'invalidation binds another submission': (state) => { state.planInvalidation.invalidatedSubmissionSha256 = '0'.repeat(64); },
    'a dispatch is queued': (state) => { state.continuity.queueHead.dispatch = { dispatchId: 'queued' }; },
    'a blocker is recorded': (state) => { state.continuity.blocker = { code: 'blocked' }; },
  };
  for (const draftAuthority of [true, false]) {
    for (const [name, mutate] of Object.entries(mutations)) {
      const fixture = reopenedProfileFixture({ draftAuthority });
      const state = JSON.parse(readFileSync(statePath(fixture.root), 'utf8'));
      mutate(state);
      writeFileSync(statePath(fixture.root), JSON.stringify(state, null, 2) + '\n');
      const before = profileSourceBytes(fixture);
      const refused = invokeCaptured(reopenedProfileArgs(fixture), fixture.deps);
      assert.equal(refused.status, 2, `${draftAuthority ? 'draft' : 'sealed'} authority, ${name}: ${refused.out}`);
      assert.match(refused.err, /PO-ACK-(STATE|CONTINUITY)/, `${draftAuthority ? 'draft' : 'sealed'} authority, ${name}`);
      assertProfileBytesUnchanged(before);
    }
  }
  console.log('PASS D12 reopened approved plan: no other acknowledge condition is weakened');
}
// C57: feature-scoped profile selection after close-feature + single-ceremony profile change on fresh unacknowledged PRD.
{
  const fixture = persistedProfileFixture('epic');
  const state = JSON.parse(readFileSync(statePath(fixture.root), 'utf8'));
  // Simulate a pre-C57 consumer repository: one epic already closed, onboarding intake still "epic",
  // and a stale leftover selectedProfile: "epic" still sitting on a fresh post-close draft feature.
  state.closedFeatures = [{ id: 'closed-epic-1', planPath: 'specs/closed-epic-1/prd_closed-epic-1.md', closedAt: now, closedBy: 'PO', forCommit: 'a'.repeat(40) }];
  state.selectedProfile = 'epic';
  writeFileSync(statePath(fixture.root), JSON.stringify(state, null, 2) + '\n');
  assert.equal(invokeCaptured(['submit-plan', '--by', 'coordinator', '--profile', 'mini'], fixture.deps).status, 0,
    'new feature after close-feature may submit mini despite onboarding epic intake and pre-C57 leftover selectedProfile');
  const submitted = JSON.parse(readFileSync(statePath(fixture.root), 'utf8'));
  assert.equal(submitted.selectedProfile, 'mini');
  assert.equal(submitted.planSubmission.profile, 'mini');
  assert.equal(invokeCaptured(['cancel-submitted-plan', '--by', 'PO', '--submission-sha256', sha256CanonicalJson(submitted.planSubmission)], fixture.deps).status, 0);
  const denied = invokeCaptured(['submit-plan', '--by', 'Human', '--profile', 'epic'], fixture.deps);
  assert.equal(denied.status, 2);
  assert.match(denied.err, /PROFILE-CHANGE-REQUIRES-PO/, 'once bound to mini, changing profile within the active post-close feature still requires PO confirmation');
  const upgradePlan = profilePlan(fixture, 'feature', 'PO upgrades the active post-close feature from mini to feature.');
  assert.equal(upgradePlan.profileChange.from, 'mini');
  assert.equal(upgradePlan.profileChange.to, 'feature');
  assert.equal(invokeCaptured(acknowledgedApplyArgs(upgradePlan), attendedProfileDeps(fixture)).status, 0,
    'PO attended profile change succeeds post-close even when initial.from differs from onboarding intakeProfile');
  const upgraded = JSON.parse(readFileSync(statePath(fixture.root), 'utf8'));
  assert.equal(upgraded.selectedProfile, 'feature');
  assert.equal(invokeCaptured(['submit-plan', '--by', 'coordinator', '--profile', 'feature'], fixture.deps).status, 0);
  // Closing the feature clears selectedProfile and poGateAcknowledgement while recording the pre-close rigor entry.
  const preClose = JSON.parse(readFileSync(statePath(fixture.root), 'utf8'));
  delete preClose.continuity;
  writeFileSync(statePath(fixture.root), JSON.stringify(preClose, null, 2) + '\n');
  const closedExit = invokeCaptured(['close-feature', '--by', 'PO', '--architecture-impact', 'no-architecture-impact'], { ...fixture.deps, allowLegacyClose: true });
  assert.equal(closedExit.status, 0, closedExit.err);
  const closedState = JSON.parse(readFileSync(statePath(fixture.root), 'utf8'));
  assert.equal(closedState.selectedProfile, undefined, 'close-feature clears selectedProfile for subsequent features');
  assert.equal(closedState.poGateAcknowledgement, undefined, 'close-feature clears per-feature poGateAcknowledgement');
  // Pre-C57 leftover selectedProfile/poGateAcknowledgement is also cleared by set-feature after close.
  closedState.selectedProfile = 'epic';
  closedState.poGateAcknowledgement = { by: 'PO', at: now };
  writeFileSync(statePath(fixture.root), JSON.stringify(closedState, null, 2) + '\n');
  const nextPrd = 'specs/bugfix-post-close/prd_bugfix-post-close.md';
  mkdirSync(join(fixture.root, 'specs/bugfix-post-close'), { recursive: true });
  writeFileSync(join(fixture.root, nextPrd), '# PRD\nBugfix\n');
  writeFileSync(join(fixture.root, 'specs/bugfix-post-close/spec.md'), '# Spec\nBugfix\n');
  assert.equal(invokeCaptured(['set-feature', '--id', 'bugfix-post-close', '--plan-path', nextPrd], fixture.deps).status, 0);
  const afterSet = JSON.parse(readFileSync(statePath(fixture.root), 'utf8'));
  assert.equal(afterSet.selectedProfile, undefined, 'post-close set-feature clears leftover selectedProfile');
  assert.equal(afterSet.poGateAcknowledgement, undefined, 'post-close set-feature clears leftover poGateAcknowledgement');
  console.log('PASS C57 post-close per-feature profile freedom, active lock, post-close change, and close/set cleanup');
}
{
  // C57: single-ceremony profile change on a fresh unacknowledged PRD appends the PO acknowledgement marker
  // in the same attended ceremony and rolls back the PRD if State drifts before commit.
  const { PRD_ACKNOWLEDGEMENT_MARKER } = await import('../lib/po-gate-authority.mjs');
  const fixture = persistedProfileFixture('epic');
  const prdAbs = join(fixture.root, fixture.planPath);
  const specAbs = join(fixture.root, fixture.specPath);
  const strictAuthority = ({ expectedPlanSha256, expectedSpecSha256 } = {}) => {
    const prdBytes = readFileSync(prdAbs);
    const specBytes = readFileSync(specAbs);
    const prdText = prdBytes.toString('utf8');
    if ([...prdText.matchAll(PRD_ACKNOWLEDGEMENT_MARKER)].length !== 1) {
      return { ok: false, code: 'PO-GATE-PRD-ACKNOWLEDGEMENT-MISSING' };
    }
    const planSha256 = sha256Hex(prdBytes);
    const specSha256 = sha256Hex(specBytes);
    if ((expectedPlanSha256 && expectedPlanSha256 !== planSha256) || (expectedSpecSha256 && expectedSpecSha256 !== specSha256)) {
      return { ok: false, code: 'PO-GATE-DIGEST-MISMATCH' };
    }
    const baseAuth = fixture.deps.poGateAuthority({ repoRoot: fixture.root }).value;
    return { ok: true, value: { ...baseAuth, planSha256, specSha256 } };
  };
  const strictDeps = { ...fixture.deps, poGateAuthority: strictAuthority };
  const strictFixture = { ...fixture, deps: strictDeps };
  const initialPrdBytes = readFileSync(prdAbs);
  assert.equal([...initialPrdBytes.toString('utf8').matchAll(PRD_ACKNOWLEDGEMENT_MARKER)].length, 0);
  const racePlan = profilePlan(strictFixture, 'mini', 'Switch fresh PRD to mini in one ceremony.');
  assert.notEqual(racePlan.postimage.prd.sha256, racePlan.preimage.prd.sha256, 'plan appends missing PO marker when PRD is unacknowledged');
  const raced = invokeCaptured(acknowledgedApplyArgs(racePlan), attendedProfileDeps(strictFixture, {
    afterRebindPrdWritten: () => {
      const s = JSON.parse(readFileSync(statePath(fixture.root), 'utf8'));
      s.continuity.revision += 1;
      writeFileSync(statePath(fixture.root), JSON.stringify(s, null, 2) + '\n');
    },
  }));
  assert.equal(raced.status, 2, raced.err);
  assert.match(raced.err, /preimage drifted/);
  assert.deepEqual(readFileSync(prdAbs), initialPrdBytes, 'PRD marker write is rolled back cleanly when State drifts before commit');
  const plan = profilePlan(strictFixture, 'mini', 'Switch fresh PRD to mini in one ceremony.');
  const applied = invokeCaptured(acknowledgedApplyArgs(plan), attendedProfileDeps(strictFixture));
  assert.equal(applied.status, 0, applied.err);
  assert.equal([...readFileSync(prdAbs, 'utf8').matchAll(PRD_ACKNOWLEDGEMENT_MARKER)].length, 1, 'PRD carries the PO acknowledgement marker after single ceremony');
  assert.equal(JSON.parse(readFileSync(statePath(fixture.root), 'utf8')).selectedProfile, 'mini');
  console.log('PASS C57 single-ceremony profile change on fresh unacknowledged PRD and pre-State drift rollback');
}
console.log('PROFILE R3 focused regressions complete.');

// ---------------------------------------------------------------------------------------------------------------
// AC-264 / D30 (ALF-B27-D30): plan readiness proves the delivery hand-off BEFORE the PO approves the plan.
// R1-R6 drive lib/plan-handoff-readiness.mjs directly. The submit-plan / present-plan call sites live in the
// protected scripts/pipeline-state.mjs and land through a signed ceremony; this block pins the unprotected
// inspection those call sites invoke. Namespace imports and per-case isolation: a missing export fails its own
// case (and is listed by name) instead of aborting the loading of this whole file.
// ---------------------------------------------------------------------------------------------------------------
const handoff = await import("../lib/plan-handoff-readiness.mjs");
const acceptedContract = await import("../lib/critic-accepted-contract.mjs");
const { createGovernanceScopeController } = await import("../lib/governance-scope.mjs");
const HANDOFF_SPEC = "specs/handoff-fixture/spec.md";
const HANDOFF_TABLE = [
  "| Nr. | Kriterium |", "| --- | --- |",
  "| 1 | Das System speichert jede Bestellung mit Zeitstempel. |",
  "| R-2 | Das System zeigt den Warenkorb mit allen gewählten Produkten an. |",
];
const handoffSpec = (...extra) => ["# Spezifikation Bestell-App", "", "## Abnahmekriterien", "", ...HANDOFF_TABLE, "", ...extra, ""].join("\n");
const handoffFailures = [];

function handoffFixture({ governed = true, specText = handoffSpec(), gitignore = "", files = {} } = {}) {
  const root = mktempProjectDir();
  const hostBase = mkdtempSync(join(tmpdir(), "d30-handoff-host-"));
  mkdirSync(join(root, "specs", "handoff-fixture"), { recursive: true });
  writeFileSync(join(root, ".gitignore"), gitignore);
  writeFileSync(join(root, HANDOFF_SPEC), specText);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  const staged = spawnSync("git", ["add", "--", ".gitignore", HANDOFF_SPEC, ...Object.keys(files)], { cwd: root, encoding: "utf8" });
  assert.equal(staged.status, 0, `SETUP git add: ${staged.stderr}`);
  if (governed) {
    const governance = createGovernanceScopeController({ hostStateRoot: join(hostBase, "state") });
    const decision = governance.planDecision({ rootDir: root, decision: "enroll", by: "d30-handoff-fixture" });
    assert.equal(governance.applyDecision(decision, { activate: true, planSha256: decision.planSha256 }).state, "active", "SETUP governance enrollment");
  }
  const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
  const inspect = (over = {}, deps) => {
    assert.equal(typeof handoff.inspectPlanDeliveryHandoff, "function", "lib/plan-handoff-readiness.mjs must export inspectPlanDeliveryHandoff");
    return handoff.inspectPlanDeliveryHandoff({ rootDir: root, specPath: HANDOFF_SPEC, expectedSpecSha256: sha(readFileSync(join(root, HANDOFF_SPEC))), ...over }, deps);
  };
  return { root, sha, inspect, cleanup: () => { rmSync(root, { recursive: true, force: true }); rmSync(hostBase, { recursive: true, force: true }); } };
}

function handoffCase(name, body) {
  try { body(); console.log(`PASS ${name}`); } catch (error) { handoffFailures.push(name); console.error(`FAIL ${name}: ${error?.message ?? error}`); }
}

function withHandoffFixture(options, body) {
  const fixture = handoffFixture(options);
  try { body(fixture); } finally { fixture.cleanup(); }
}

handoffCase("R1 an ungoverned project is skipped before the Spec is even read (PLR-NO-GOVERNANCE)", () => {
  withHandoffFixture({ governed: false, specText: "# Spec without any criterion\n" }, (fixture) => {
    const result = fixture.inspect();
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.skipped, true);
    assert.equal(result.code, "PLR-NO-GOVERNANCE");
  });
});

handoffCase("R2 a governed Spec with n / R-n German table rows and .test.js checks is ready; absent greenfield checks are admitted", () => {
  const spec = handoffSpec("## Prüfungen", "", "- tests/orders.test.js (vorhanden)", "- tests/neu.test.js (noch nicht vorhanden)");
  withHandoffFixture({ specText: spec, files: { "tests/orders.test.js": "// present\n" } }, (fixture) => {
    const result = fixture.inspect();
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.code, "PLR-HANDOFF-READY");
    assert.deepEqual(result.admittedCriteria, ["AC-1", "AC-2"]);
    assert.deepEqual(result.checks, [{ path: "tests/neu.test.js", state: "absent" }, { path: "tests/orders.test.js", state: "present" }]);
  });
});

handoffCase("R3 a governed Spec with no admitted criterion row is refused (PLR-HANDOFF-NO-CRITERION)", () => {
  for (const specText of ["# Spezifikation\n\nKeine Kriterien hier.\n", ["# Spezifikation", "", "## Beispiele", "", ...HANDOFF_TABLE, ""].join("\n")]) {
    withHandoffFixture({ specText }, (fixture) => {
      const result = fixture.inspect();
      assert.equal(result.ok, false, JSON.stringify(result));
      assert.equal(result.code, "PLR-HANDOFF-NO-CRITERION");
    });
  }
});

handoffCase("R4 an unreadable, drifted, symlinked or non-UTF-8 Spec is refused (PLR-HANDOFF-SPEC-UNREADABLE)", () => {
  withHandoffFixture({}, (fixture) => {
    const code = (over) => fixture.inspect(over).code;
    assert.equal(code({ specPath: "specs/handoff-fixture/missing.md" }), "PLR-HANDOFF-SPEC-UNREADABLE");
    assert.equal(code({ expectedSpecSha256: "0".repeat(64) }), "PLR-HANDOFF-SPEC-UNREADABLE");
    assert.equal(code({ specPath: "docs/outside-specs.md" }), "PLR-HANDOFF-SPEC-UNREADABLE");
    symlinkSync("spec.md", join(fixture.root, "specs/handoff-fixture/link.md"));
    assert.equal(code({ specPath: "specs/handoff-fixture/link.md" }), "PLR-HANDOFF-SPEC-UNREADABLE");
    const invalid = Buffer.from([0xff, 0xfe, 0x41, 0x0a]);
    writeFileSync(join(fixture.root, "specs/handoff-fixture/bad.md"), invalid);
    assert.equal(code({ specPath: "specs/handoff-fixture/bad.md", expectedSpecSha256: fixture.sha(invalid) }), "PLR-HANDOFF-SPEC-UNREADABLE");
  });
});

handoffCase("R5 a check path that cannot be delivered is refused: bad shape (UNADMITTED) and git-ignored (NOT-TRACKABLE)", () => {
  withHandoffFixture({ specText: handoffSpec("- tests/../escape.test.js") }, (fixture) => {
    assert.equal(fixture.inspect().code, "PLR-HANDOFF-CHECK-UNADMITTED");
  });
  withHandoffFixture({ specText: handoffSpec("- scratch/gate.test.js"), gitignore: "scratch/\n" }, (fixture) => {
    const result = fixture.inspect();
    assert.equal(result.ok, false, JSON.stringify(result));
    assert.equal(result.code, "PLR-HANDOFF-CHECK-NOT-TRACKABLE");
  });
});

handoffCase("R6 the inspection fails closed, and the criterion scan is exported by the host parser module", () => {
  withHandoffFixture({}, (fixture) => {
    assert.equal(fixture.inspect({}, { observeScope: () => { throw new Error("injected observation fault"); } }).code, "PLR-HANDOFF-UNAVAILABLE");
    assert.equal(fixture.inspect({}, { observeScope: () => ({ requiresEnforcement: "yes" }) }).code, "PLR-HANDOFF-UNAVAILABLE", "only a literal boolean decides the gate");
    assert.equal(fixture.inspect({ rootDir: undefined }).code, "PLR-HANDOFF-UNAVAILABLE");
  });
  assert.equal(typeof acceptedContract.scanAcceptedCriterionRows, "function", "critic-accepted-contract.mjs must export scanAcceptedCriterionRows");
  const text = handoffSpec();
  const rows = acceptedContract.scanAcceptedCriterionRows(text);
  assert.deepEqual(rows.map((row) => [row.id, row.normative, row.parserVersion]),
    [["AC-1", true, "markdown-acceptance-table-two-column.v1"], ["AC-2", true, "markdown-acceptance-table-two-column.v1"]]);
  const bytes = Buffer.from(text);
  const [row] = rows;
  const parsed = acceptedContract.parseAcceptedCriticCriterion({ sourceBytes: new Uint8Array(bytes),
    locator: { schema: "pipeline.critic-criterion-locator.v1", sourcePath: HANDOFF_SPEC, sourceSha256: createHash("sha256").update(bytes).digest("hex"), criterionId: row.id,
      startByte: row.startByte, endByte: row.endByte, excerptSha256: createHash("sha256").update(bytes.subarray(row.startByte, row.endByte)).digest("hex") },
    packageContext: { featureId: "handoff-fixture", sourceBindings: [{ path: HANDOFF_SPEC, sha256: createHash("sha256").update(bytes).digest("hex"), role: "spec" }] } });
  assert.equal(parsed.status, "no-explicit-criterion", JSON.stringify(parsed));
});

handoffCase("R7 D195: a command:<id> token must be registered in the calibration (PLR-HANDOFF-CHECK-UNREGISTERED); a registered one is ready with a command entry", () => {
  const registered = { readConsumerVerify: () => ({ baseline: [{ id: "make-check", command: "make check" }], areas: [] }) };
  withHandoffFixture({ specText: handoffSpec("- check: command:make-check") }, (fixture) => {
    const result = fixture.inspect({}, registered);
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.code, "PLR-HANDOFF-READY");
    assert.deepEqual(result.checks, [{ command: "make-check", state: "registered" }]);
  });
  withHandoffFixture({ specText: handoffSpec("- check: command:absent-id") }, (fixture) => {
    const result = fixture.inspect({}, registered);
    assert.equal(result.ok, false, JSON.stringify(result));
    assert.equal(result.code, "PLR-HANDOFF-CHECK-UNREGISTERED");
    assert.ok(handoff.PLAN_HANDOFF_CODES.includes("PLR-HANDOFF-CHECK-UNREGISTERED"));
    assert.match(handoff.planHandoffRefusal("submit-plan", result), /verifyImpact/u);
    const unreadable = fixture.inspect({}, { readConsumerVerify: () => { throw new Error("VEP-NO-CALIBRATION"); } });
    assert.equal(unreadable.code, "PLR-HANDOFF-CHECK-UNREGISTERED");
  });
  withHandoffFixture({ specText: handoffSpec("- tests/orders.test.js", "- check: command:make-check") }, (fixture) => {
    const result = fixture.inspect({}, registered);
    assert.deepEqual(result.checks.map((entry) => entry.path ?? entry.command), ["tests/orders.test.js", "make-check"]);
  });
});

handoffCase("R8 C66 TE2 (AC-175): an unfilled {{MARKER}} in Spec prose is refused with its line (PLR-HANDOFF-PLACEHOLDER); code spans and fences are documentation", () => {
  withHandoffFixture({ specText: handoffSpec("Owner: {{OWNER_NAME}} and {{DUE_DATE_2}}.") }, (fixture) => {
    const result = fixture.inspect();
    assert.equal(result.ok, false, JSON.stringify(result));
    assert.equal(result.code, "PLR-HANDOFF-PLACEHOLDER");
    assert.ok(handoff.PLAN_HANDOFF_CODES.includes("PLR-HANDOFF-PLACEHOLDER"));
    assert.match(result.message, /\{\{OWNER_NAME\}\} \(line 10\)/u);
    assert.match(result.message, /\{\{DUE_DATE_2\}\} \(line 10\)/u);
    assert.match(handoff.planHandoffRefusal("submit-plan", result), /fill or delete each marker.*run submit-plan again/su);
  });
  withHandoffFixture({ specText: handoffSpec("Write `{{OWNER_NAME}}` in the template.", "", "```", "{{FENCED_MARKER}}", "```", "", "~~~md", "{{TILDE_MARKER}}", "~~~", "", "Lowercase {{slug}} and {{ SPACED }} are not template identifiers.") }, (fixture) => {
    const result = fixture.inspect();
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.code, "PLR-HANDOFF-READY");
  });
  const many = Array.from({ length: 25 }, (_, index) => `{{M_${index}}}`).join("\n");
  withHandoffFixture({ specText: handoffSpec(many) }, (fixture) => {
    const result = fixture.inspect();
    assert.equal(result.code, "PLR-HANDOFF-PLACEHOLDER");
    assert.match(result.message, /25 unfilled/u);
    assert.match(result.message, /\{\{M_19\}\} \(line 29\)/u);
    assert.doesNotMatch(result.message, /M_20\}\}/u);
  });
});

handoffCase("R9 C66 TE2: the shipped templates/spec.md itself is refused (proves the marker form matches)", () => {
  const template = readFileSync(fileURLToPath(new URL("../../../templates/spec.md", import.meta.url)), "utf8");
  withHandoffFixture({ specText: template }, (fixture) => {
    const result = fixture.inspect();
    assert.equal(result.ok, false, JSON.stringify(result));
    assert.equal(result.code, "PLR-HANDOFF-PLACEHOLDER");
    assert.match(result.message, /\{\{PLACEHOLDER\}\} \(line 23\)/u);
  });
});

assert.deepEqual(handoffFailures, [], `AC-264 plan-readiness hand-off cases failed: ${handoffFailures.join(" | ")}`);
console.log("AC-264 plan-readiness hand-off R1-R6 complete.");

// D190 residual acceptance (C11 test-first): `approve-residual-acceptance` records a PO acceptance of a failed
// Critic receipt whose open findings are ALL of lowest severity (minor). Chat mode is an attended, attributed
// confirmation; signature mode consumes an Ed25519 proof of kind accept-residual-critic-findings.
import { recordCriticVerifyLifecycle as c11Record, residualFindingId as c11FindingId } from "../lib/critic-verify-lifecycle.mjs";
import { authorizeRecordedChatResidualAcceptance as c11Authorize } from "../lib/critical-action-authorization.mjs";
import { canonicalJson as c11Canon, sha256 as c11Sha } from "./critic-packet-preflight.mjs";

const c11Failures = [];
function c11Case(name, body) {
  try { body(); console.log("PASS " + name); } catch (error) { c11Failures.push(name); console.error("FAIL " + name + ": " + (error?.message ?? error)); }
}
const C11_KIND = "accept-residual-critic-findings";
const c11Oid = (char) => char.repeat(40);
const c11Finding = (gap, severity) => ({ gap, risk: "r", severity, evidence: "e", spec_ref: "s" });

function c11Receipt(cand, findings) {
  const receipt = {
    schema: "pipeline.session-critic-receipt.v1", packetId: "d".repeat(32), packetDigest: "e".repeat(64),
    session: { id: "review-1", freshContext: true, historyInherited: false, mayDelegate: false },
    candidate: { base: c11Oid("f"), ...cand }, reviewRange: { base: c11Oid("f"), commit: cand.commit, diffSha256: "1".repeat(64) },
    rulesetSha: c11Oid("2"), assurance: "functional-equivalent-read-only; OS isolation not asserted", verdictSha256: "3".repeat(64),
    findingCount: findings.length, reviewPass: false,
  };
  const packet = { packetId: receipt.packetId, candidate: { ...receipt.candidate },
    diff: { base: receipt.reviewRange.base, commit: receipt.reviewRange.commit, sha256: receipt.reviewRange.diffSha256 } };
  receipt.packetDigest = c11Sha(c11Canon(packet));
  return { packet, receipt, receiptSha256: c11Sha(c11Canon(receipt)) };
}

function c11Fixture({ chat, findings, cand = candidate }) {
  const root = mktempProjectDir();
  const gitAt = (...args) => spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
  gitAt("config", "user.email", "po@example.invalid");
  gitAt("config", "user.name", "PO");
  mkdirSync(join(root, "project"), { recursive: true });
  writeFileSync(join(root, "project", "critical-human-proof.json"), JSON.stringify({ schema: "pipeline.critical-human-proof-policy.v1", requiredKinds: ["push", "deploy", "publication", C11_KIND] }));
  writeFileSync(join(root, "project", "pipeline-state.json"), JSON.stringify({
    schema: "pipeline.state.v0", planApproved: true,
    activeFeature: { id: "sprint-nova-epic", planPath: "specs/sprint-nova-epic/prd.md", phase: "implementation" },
    planApproval: { poGateAuthority: { planSha256, specSha256 } },
  }, null, 2));
  if (chat) writeFileSync(join(root, "pipeline.user.yaml"), "schema: pipeline.user.v3\ngates:\n  push_approval: chat\n");
  gitAt("add", "-A");
  gitAt("commit", "-q", "-m", "fixture");
  const common = mkdtempSync(join(tmpdir(), "c11-common-"));
  const made = c11Receipt(cand, findings);
  const statePathFile = join(root, "project", "pipeline-state.json");
  const deps = {
    dir: root, now: () => now,
    gitHead: () => ({ ok: true, commit: cand.commit }), gitCandidate: () => ({ ok: true, ...cand }),
    gitCommonDir: () => ({ ok: true, path: common }),
    readConsumedCandidateReceiptFn: () => ({ packet: made.packet, receipt: made.receipt }),
    readOpenFindingsFn: () => findings,
  };
  const expectedCode = "ACCEPT-" + made.receiptSha256.slice(0, 8).toUpperCase();
  const cleanup = () => { rmSync(root, { recursive: true, force: true }); rmSync(common, { recursive: true, force: true }); };
  return { root, common, deps, made, expectedCode, statePathFile, cleanup };
}

function c11Findings(list) {
  return list.map((f) => ({ id: c11FindingId(f), severity: f.severity })).sort((a, b) => a.id.localeCompare(b.id));
}

// N22: the acceptance lives in a private record under the git common directory (never in the tracked state
// file); the shared loader turns it into the lifecycle deps.
import * as c11Readiness from "../lib/critic-verify-readiness.mjs";
import { criticalScratchArtifactPaths } from "./po-human-approval.mjs";
function c11PrivatePath(fx) {
  return join(fx.common, "agent-pipeline", "critic-residual-acceptance", `${fx.made.receiptSha256}.json`);
}
function c11Private(fx) {
  return JSON.parse(readFileSync(c11PrivatePath(fx), "utf8"));
}
function c11Lifecycle(fx, cand, findings) {
  const loaded = c11Readiness.loadResidualAcceptanceDeps({ gitCommonDir: fx.common, projectDir: fx.root,
    criticReceiptSha256: fx.made.receiptSha256, authorizeFn: (input) => c11Authorize(input) });
  const evidence = { schema: "pipeline.verify-evidence.v0", exitCode: 0, candidate: { ...cand }, verifyRun: { terminalSha256: "c".repeat(64) } };
  return c11Record({ gitCommonDir: fx.common, criticPacketId: fx.made.receipt.packetId, candidate: cand, evidencePath: "evidence/verify.json", evidence }, {
    readConsumedCandidateReceiptFn: () => ({ packet: fx.made.packet, receipt: fx.made.receipt }),
    readOpenFindingsFn: () => findings,
    ...(loaded ?? {}),
  });
}

function c11SignatureFiles(fx, findings, { cand = candidate, reasonClass } = {}) {
  const external = mktempProjectDir();
  const subjectSha256 = criticalActionSubjectSha256({ kind: C11_KIND, candidate: cand, subject: { criticReceiptSha256: fx.made.receiptSha256, findings: c11Findings(findings), ...(reasonClass === undefined ? {} : { reasonClass }) } });
  const request = createCriticalActionApprovalRequest({ candidate: cand, featureId: "sprint-nova-epic", planBytes: Buffer.from("plan"), specBytes: Buffer.from("spec"), action: { kind: C11_KIND, subjectSha256, expiresAt: "2026-08-08T18:50:00.000Z" } });
  const keys = generateKeyPairSync("ed25519");
  const publicKey = keys.publicKey.export({ format: "pem", type: "spki" }).toString();
  const authority = { keyReference: "test-key", publicKeySha256: createHash("sha256").update(publicKey).digest("hex") };
  const proof = { schema: "pipeline.po-approval-proof.v1", intentSha256: request.approvalIntent.sha256, keyReference: "test-key", publicKey, signatureBase64: sign(null, Buffer.from(request.approvalIntent.sha256), keys.privateKey).toString("base64") };
  const paths = { request: join(external, "request.json"), authority: join(external, "authority.json"), proof: join(external, "proof.json") };
  writeFileSync(paths.request, JSON.stringify(request));
  writeFileSync(paths.authority, JSON.stringify(authority));
  writeFileSync(paths.proof, JSON.stringify(proof));
  return ["--proof-request", paths.request, "--proof-authority", paths.authority, "--proof", paths.proof];
}

const c11Minor = [c11Finding("gap one", "minor"), c11Finding("gap two", "minor")];

c11Case("C21B approve-critic-acknowledgement without proof flags prints the signing command, a partial proof set stays an error, and a proof path inside the repository names its cause", () => {
  const fx = c11Fixture({ findings: c11Minor });
  const printed = []; const originalLog = console.log; console.log = (line) => { printed.push(String(line)); };
  try {
    const receipt = { ...fx.made.receipt, independence: "caller-authored-fallback" };
    const deps = { ...fx.deps, readConsumedCandidateReceiptFn: () => ({ packet: fx.made.packet, receipt }) };
    const verb = ["approve-critic-acknowledgement", "--by", "PO", "--critic-packet", receipt.packetId];
    const bound = JSON.parse(readFileSync(fx.statePathFile, "utf8")); // the signing command names the Continuity Spec, which this fixture otherwise leaves out
    bound.continuity = { authority: { spec: { path: "specs/sprint-nova-epic/spec.md" } } };
    writeFileSync(fx.statePathFile, JSON.stringify(bound, null, 2));
    const omitted = capturedStderr(() => run(verb, deps));
    assert.equal(omitted.result, 2, omitted.lines.join(" "));
    assert.match(omitted.lines.join(" "), /CRITICAL-PROOF-FLAGS-PROOF-REQUIRED/u);
    const signing = JSON.parse(printed.at(-1));
    assert.equal(signing.schema, "pipeline.critic-acknowledgement-signing.v1"); assert.equal(signing.status, "signature-required"); assert.equal(signing.signatureCommand.executed, false);
    const partial = capturedStderr(() => run([...verb, "--proof", join(fx.root, "proof.json")], deps));
    assert.match(partial.lines.join(" "), /requires --by and --critic-packet/u);
    const inside = join(fx.root, "scratch", "copy.json");
    const copied = capturedStderr(() => run([...verb, "--proof-request", inside, "--proof-authority", inside, "--proof", inside], deps));
    assert.match(copied.lines.join(" "), /CRITICAL-PROOF-EXTERNAL-PATH\)\. The three proof paths must be absolute.*trust-policy\.json, never authority\.json/u);
  } finally { console.log = originalLog; fx.cleanup(); }
});

c11Case("C21C the acknowledgement signing output carries the agent's own wait and exact follow-up, and the mirrored proof is consumed with no path reported by the PO", () => {
  const fx = c11Fixture({ findings: c11Minor });
  const keyDir = mktempProjectDir();
  const printed = []; const originalLog = console.log; console.log = (line) => { printed.push(String(line)); };
  const envName = "PIPELINE_PO_APPROVAL_DIRECTORY";
  const priorEnv = process.env[envName]; process.env[envName] = keyDir;
  try {
    const receipt = { ...fx.made.receipt, independence: "caller-authored-fallback" };
    const deps = { ...fx.deps, readConsumedCandidateReceiptFn: () => ({ packet: fx.made.packet, receipt }) };
    const verb = ["approve-critic-acknowledgement", "--by", "PO", "--critic-packet", receipt.packetId];
    const bound = JSON.parse(readFileSync(fx.statePathFile, "utf8"));
    bound.continuity = { authority: { spec: { path: "specs/sprint-nova-epic/spec.md" } } };
    writeFileSync(fx.statePathFile, JSON.stringify(bound, null, 2));
    assert.equal(capturedStderr(() => run(verb, deps)).result, 2);
    const out = JSON.parse(printed.at(-1));
    assert.equal(out.reportBackRequired, false, "the PO reports nothing back on this route either");
    assert.match(out.proofPath, /^scratch\/critical-acknowledge-caller-authored-critic-proof-[a-f0-9]+\.json$/u);
    assert.deepEqual(out.waitAction.argv.slice(-2), ["--subject", out.signatureCommand.subjectSha256], "an older signature's mirror must not end the wait");
    assert.match(out.afterSigning, /acknowledgeCommand/u);
    // C75 N2 (R-4): the card names the real expiry the request carries (stored form), never a guessed one.
    assert.ok(out.poNow.includes(`The command can be signed until`) && out.poNow.includes(`(stored as ${out.signatureCommand.expiresAt})`), "the signing card shows its validity");
    // Every lifecycle signing card of the module passes its own expiry to the wait fields (four callers: critic acknowledgement, spec addendum, gate change, maintenance red check).
    const c34Twelve = readFileSync(new URL("./pipeline-state-c34-12.mjs", import.meta.url), "utf8");
    const waitCalls = c34Twelve.split("\n").filter((line) => line.includes("awaitSignatureFields({"));
    assert.equal(waitCalls.length, 4);
    assert.ok(waitCalls.every((call) => /signCommand: rendered, expiresAt\b/u.test(call)), "each card passes the real expiry it carries");
    const follow = out.acknowledgeCommand.argv;
    assert.ok(follow.every((part) => !part.includes("<")), "the follow-up holds no placeholder");
    assert.equal(follow[follow.indexOf("--by") + 1], "PO");
    const signing = out.signatureCommand;
    const request = createCriticalActionApprovalRequest({ candidate: signing.candidate, featureId: "sprint-nova-epic", planBytes: Buffer.from("plan"), specBytes: Buffer.from("spec"), action: { kind: "acknowledge-caller-authored-critic", subjectSha256: signing.subjectSha256, expiresAt: signing.expiresAt } });
    const keys = generateKeyPairSync("ed25519");
    const publicKey = keys.publicKey.export({ format: "pem", type: "spki" }).toString();
    const authority = { keyReference: "test-key", publicKeySha256: createHash("sha256").update(publicKey).digest("hex") };
    writeFileSync(join(keyDir, "trust-policy.json"), JSON.stringify(authority));
    mkdirSync(join(fx.root, "scratch"), { recursive: true });
    const at = (flag) => follow[follow.indexOf(flag) + 1];
    writeFileSync(at("--proof-request"), JSON.stringify(request));
    writeFileSync(at("--proof"), JSON.stringify({ schema: "pipeline.po-approval-proof.v1", intentSha256: request.approvalIntent.sha256, keyReference: "test-key", publicKey, signatureBase64: sign(null, Buffer.from(request.approvalIntent.sha256), keys.privateKey).toString("base64") }));
    writeFileSync(at("--proof-authority"), JSON.stringify({ keyReference: "other-key", publicKeySha256: "a".repeat(64) }));
    const foreign = capturedStderr(() => run(follow.slice(1), deps));
    assert.equal(foreign.result, 2, foreign.lines.join(" "));
    assert.match(foreign.lines.join(" "), /CRITICAL-PROOF-LOCAL-ANCHOR-MISMATCH/u, "a mirrored authority is pinned to the key directory before the signature is checked");
    writeFileSync(at("--proof-authority"), JSON.stringify(authority));
    const acknowledged = capturedStderr(() => run(follow.slice(1), deps));
    assert.equal(acknowledged.result, 0, acknowledged.lines.join(" "));
    assert.match(printed.at(-1), /Caller-authored Critic acknowledged by "PO"/u);
  } finally {
    console.log = originalLog;
    if (priorEnv === undefined) delete process.env[envName]; else process.env[envName] = priorEnv;
    rmSync(keyDir, { recursive: true, force: true }); fx.cleanup();
  }
});

c11Case("C21C/C110-B3 the repository mirror for residual acceptance refuses missing/unanchored files and consumes an anchored signed proof", () => {
  const fx = c11Fixture({ findings: c11Minor });
  const keyDir = mktempProjectDir();
  const envName = "PIPELINE_PO_APPROVAL_DIRECTORY";
  const priorEnv = process.env[envName];
  process.env[envName] = keyDir;
  try {
    const common = spawnSync("git", ["-C", fx.root, "rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8" }).stdout.trim();
    const mirror = criticalScratchArtifactPaths(fx.root, common, C11_KIND);
    const keys = generateKeyPairSync("ed25519");
    const publicKey = keys.publicKey.export({ format: "pem", type: "spki" }).toString();
    const authority = { keyReference: "test-key", publicKeySha256: createHash("sha256").update(publicKey).digest("hex") };
    writeFileSync(join(keyDir, "trust-policy.json"), JSON.stringify(authority));
    // Missing mirror files stay refused
    const missing = capturedStderr(() => run(["approve-residual-acceptance", "--by", "PO", "--critic-packet", fx.made.receipt.packetId, "--proof-request", mirror.request, "--proof-authority", mirror.authority, "--proof", mirror.proof], fx.deps));
    assert.equal(missing.result, 2, missing.lines.join(" "));
    assert.match(missing.lines.join(" "), /CRITICAL-PROOF-SCRATCH-FILE/u);
    // Foreign mirrored authority is refused before signature check
    mkdirSync(join(fx.root, "scratch"), { recursive: true });
    const candOnly = { commit: fx.made.receipt.candidate.commit, tree: fx.made.receipt.candidate.tree };
    const subject = { criticReceiptSha256: fx.made.receiptSha256, findings: c11Findings(c11Minor) };
    const subjectSha256 = criticalActionSubjectSha256({ kind: C11_KIND, candidate: candOnly, subject });
    const request = createCriticalActionApprovalRequest({ candidate: candOnly, featureId: "sprint-nova-epic", planBytes: Buffer.from("plan"), specBytes: Buffer.from("spec"), action: { kind: C11_KIND, subjectSha256, expiresAt: "2026-08-08T18:50:00.000Z" } });
    writeFileSync(mirror.request, JSON.stringify(request));
    writeFileSync(mirror.proof, JSON.stringify({ schema: "pipeline.po-approval-proof.v1", intentSha256: request.approvalIntent.sha256, keyReference: "test-key", publicKey, signatureBase64: sign(null, Buffer.from(request.approvalIntent.sha256), keys.privateKey).toString("base64") }));
    writeFileSync(mirror.authority, JSON.stringify({ keyReference: "other-key", publicKeySha256: "a".repeat(64) }));
    const foreign = capturedStderr(() => run(["approve-residual-acceptance", "--by", "PO", "--critic-packet", fx.made.receipt.packetId, "--proof-request", mirror.request, "--proof-authority", mirror.authority, "--proof", mirror.proof], fx.deps));
    assert.equal(foreign.result, 2, foreign.lines.join(" "));
    assert.match(foreign.lines.join(" "), /CRITICAL-PROOF-LOCAL-ANCHOR-MISMATCH/u);
    // Matching anchored mirror proof succeeds
    writeFileSync(mirror.authority, JSON.stringify(authority));
    const ok = capturedStderr(() => run(["approve-residual-acceptance", "--by", "PO", "--critic-packet", fx.made.receipt.packetId, "--proof-request", mirror.request, "--proof-authority", mirror.authority, "--proof", mirror.proof], fx.deps));
    assert.equal(ok.result, 0, ok.lines.join(" "));
  } finally {
    if (priorEnv === undefined) delete process.env[envName]; else process.env[envName] = priorEnv;
    rmSync(keyDir, { recursive: true, force: true }); fx.cleanup();
  }
});

c11Case("C21B the acknowledgement signing command names the packet and a proof for the REVIEWED candidate is accepted although HEAD has moved on", () => {
  const fx = c11Fixture({ findings: c11Minor });
  const printed = []; const originalLog = console.log; console.log = (line) => { printed.push(String(line)); };
  try {
    const receipt = { ...fx.made.receipt, independence: "caller-authored-fallback" };
    const deps = { ...fx.deps, readConsumedCandidateReceiptFn: () => ({ packet: fx.made.packet, receipt }),
      gitHead: () => ({ ok: true, commit: "8".repeat(40) }), gitCandidate: () => ({ ok: true, commit: "8".repeat(40), tree: "7".repeat(40) }) };
    const verb = ["approve-critic-acknowledgement", "--by", "PO", "--critic-packet", receipt.packetId];
    const bound = JSON.parse(readFileSync(fx.statePathFile, "utf8"));
    bound.continuity = { authority: { spec: { path: "specs/sprint-nova-epic/spec.md" } } };
    writeFileSync(fx.statePathFile, JSON.stringify(bound, null, 2));
    assert.equal(capturedStderr(() => run(verb, deps)).result, 2);
    const signing = JSON.parse(printed.at(-1)).signatureCommand;
    assert.ok(signing.argv.includes("--critic-packet") && signing.argv[signing.argv.indexOf("--critic-packet") + 1] === receipt.packetId, "the printed signing command must name the packet, or it binds the current HEAD");
    assert.deepEqual(signing.candidate, { commit: receipt.candidate.commit, tree: receipt.candidate.tree });
    const external = mktempProjectDir();
    const request = createCriticalActionApprovalRequest({ candidate: signing.candidate, featureId: "sprint-nova-epic", planBytes: Buffer.from("plan"), specBytes: Buffer.from("spec"), action: { kind: "acknowledge-caller-authored-critic", subjectSha256: signing.subjectSha256, expiresAt: "2026-08-08T18:50:00.000Z" } });
    const keys = generateKeyPairSync("ed25519");
    const publicKey = keys.publicKey.export({ format: "pem", type: "spki" }).toString();
    const paths = { request: join(external, "request.json"), authority: join(external, "authority.json"), proof: join(external, "proof.json") };
    writeFileSync(paths.request, JSON.stringify(request));
    writeFileSync(paths.authority, JSON.stringify({ keyReference: "test-key", publicKeySha256: createHash("sha256").update(publicKey).digest("hex") }));
    writeFileSync(paths.proof, JSON.stringify({ schema: "pipeline.po-approval-proof.v1", intentSha256: request.approvalIntent.sha256, keyReference: "test-key", publicKey, signatureBase64: sign(null, Buffer.from(request.approvalIntent.sha256), keys.privateKey).toString("base64") }));
    const acknowledged = capturedStderr(() => run([...verb, "--proof-request", paths.request, "--proof-authority", paths.authority, "--proof", paths.proof], deps));
    assert.equal(acknowledged.result, 0, acknowledged.lines.join(" "));
  } finally { console.log = originalLog; fx.cleanup(); }
});

c11Case("C21B approve-residual-acceptance names the cause of a proof path inside the repository", () => {
  const fx = c11Fixture({ findings: c11Minor });
  try {
    const inside = join(fx.root, "scratch", "copy.json");
    const outcome = capturedStderr(() => run(["approve-residual-acceptance", "--by", "PO", "--critic-packet", fx.made.receipt.packetId, "--proof-request", inside, "--proof-authority", inside, "--proof", inside], fx.deps));
    assert.equal(outcome.result, 2, outcome.lines.join(" "));
    assert.match(outcome.lines.join(" "), /CRITICAL-PROOF-EXTERNAL-PATH\)\. The three proof paths must be absolute/u);
  } finally { fx.cleanup(); }
});

// C67 TB2 (T24b, AC-175): CRITICAL-PROOF-EXTERNAL-PATH has three triggers; the refusal names the one that fired and the one repair for it.
function c67ExternalPathRefusal(mutateFlags, { dirOf = (root) => root } = {}) {
  const fx = c11Fixture({ findings: c11Minor });
  const external = mktempProjectDir();
  try {
    const at = (name) => join(external, name);
    const flags = mutateFlags({ root: fx.root, external, at });
    const outcome = capturedStderr(() => run(["approve-residual-acceptance", "--by", "PO", "--critic-packet", fx.made.receipt.packetId, ...flags], { ...fx.deps, dir: dirOf(fx.root, external) }));
    return { text: outcome.lines.join(" "), result: outcome.result };
  } finally { rmSync(external, { recursive: true, force: true }); fx.cleanup(); }
}
const c67ProofFlags = (request, authority, proof) => ["--proof-request", request, "--proof-authority", authority, "--proof", proof];

c11Case("C67 TB2 a relative proof path names the not-absolute cause and its repair", () => {
  const { text, result } = c67ExternalPathRefusal(() => c67ProofFlags("request.json", "authority.json", "proof.json"));
  assert.equal(result, 2, text);
  assert.match(text, /approve-residual-acceptance refused \(CRITICAL-PROOF-EXTERNAL-PATH\)\. The three proof paths must be absolute/u);
  assert.match(text, /Cause: not-absolute\. A proof path is not an absolute path\. Repair: pass each of the three paths exactly as the signing step printed it, as an absolute path\./u);
});

c11Case("C67 TB2 a proof path inside the repository names the inside-repository cause and its repair", () => {
  const { text, result } = c67ExternalPathRefusal(({ root }) => { const inside = join(root, "scratch", "copy.json"); mkdirSync(join(root, "scratch"), { recursive: true }); writeFileSync(inside, "{}"); return c67ProofFlags(inside, inside, inside); });
  assert.equal(result, 2, text);
  assert.match(text, /Cause: inside-repository\. A proof path lies inside this repository \(after symbolic links are resolved\)\. Repair: pass the three files at the external paths the signing step printed, never a copy kept in the project\./u);
  assert.doesNotMatch(text, /Cause: (not-absolute|unreadable)/u);
});

c11Case("C67 TB2 a proof path that does not exist names the unreadable cause and its repair", () => {
  const { text, result } = c67ExternalPathRefusal(({ at }) => c67ProofFlags(at("request.json"), at("authority.json"), at("proof.json")));
  assert.equal(result, 2, text);
  assert.match(text, /Cause: unreadable\. A proof path does not exist or cannot be resolved\. Repair: wait until the signing step has written the file, or correct the path to the one it printed\./u);
  assert.doesNotMatch(text, /Cause: (not-absolute|inside-repository)/u);
});

// The State authority refuses a symlinked repository root as a whole (WT-PATH-TYPE), so the physical comparison is proven on the proof-path side:
// the root and the proof path are both resolved with realpathSync.native before they are compared.
c11Case("C67 TB2 a proof path compares physically: a symlink outside that points into the repository is refused, a symlink inside that points outside is accepted", () => {
  const refused = c67ExternalPathRefusal(({ root, at }) => {
    mkdirSync(join(root, "scratch"), { recursive: true }); writeFileSync(join(root, "scratch", "p.json"), "{}");
    symlinkSync(join(root, "scratch", "p.json"), at("p-link.json"));
    return c67ProofFlags(at("p-link.json"), at("p-link.json"), at("p-link.json"));
  });
  assert.match(refused.text, /Cause: inside-repository\./u, `a symlink into the repository resolves to its physical location: ${refused.text}`);
  const accepted = c67ExternalPathRefusal(({ root, at }) => {
    for (const name of ["request.json", "authority.json", "proof.json"]) {
      writeFileSync(at(name), "{}");
      mkdirSync(join(root, "scratch"), { recursive: true }); symlinkSync(at(name), join(root, "scratch", `${name}.link`));
    }
    return c67ProofFlags(...["request.json", "authority.json", "proof.json"].map((name) => join(root, "scratch", `${name}.link`)));
  });
  assert.doesNotMatch(accepted.text, /CRITICAL-PROOF-EXTERNAL-PATH|Cause: /u, `a symlink inside the repository that points to an external file is external: ${accepted.text}`);
});

c11Case("C11-a chat mode records an attended residual acceptance and the lifecycle then qualifies the failed all-minor receipt", () => {
  const fx = c11Fixture({ chat: true, findings: c11Minor });
  try {
    const head = spawnSync("git", ["-C", fx.root, "rev-parse", "HEAD"], { encoding: "utf8" }).stdout.trim();
    const cand = { commit: head, tree: candidate.tree };
    const made = c11Receipt(cand, c11Minor);
    fx.made = made;
    fx.deps.gitHead = () => ({ ok: true, commit: head });
    // N22: the checkout has moved on (an evidence commit) since the Critic reviewed `cand`.
    fx.deps.gitCandidate = () => ({ ok: true, commit: "8".repeat(40), tree: "7".repeat(40) });
    fx.deps.readConsumedCandidateReceiptFn = () => ({ packet: made.packet, receipt: made.receipt });
    const code = "ACCEPT-" + made.receiptSha256.slice(0, 8).toUpperCase();
    const deps = { ...fx.deps, isattyFn: () => true, readLineFn: () => code };
    const stateBefore = readFileSync(fx.statePathFile);
    const outcome = capturedStderr(() => run(["approve-residual-acceptance", "--by", "PO", "--critic-packet", made.receipt.packetId], deps));
    assert.equal(outcome.result, 0, outcome.lines.join(" "));
    assert.ok(stateBefore.equals(readFileSync(fx.statePathFile)), "the tracked state file must not be written");
    const accepted = c11Private(fx).record;
    assert.equal(accepted.forCommit, head);
    assert.equal(accepted.forTree, cand.tree);
    assert.deepEqual(accepted.candidate, cand);
    assert.equal(accepted.criticReceiptSha256, made.receiptSha256);
    assert.deepEqual(accepted.findings, c11Findings(c11Minor));
    assert.equal(accepted.criticalProof, null);
    assert.equal(accepted.criticalProofWaiver.mode, "chat-attributed-unattested");
    const lifecycle = c11Lifecycle(fx, cand, c11Minor);
    assert.ok(lifecycle.receiptSha256, "the failed all-minor receipt must qualify through the recorded acceptance");
  } finally { fx.cleanup(); }
});

c11Case("C11-b signature mode records the acceptance and consumes the proof once", () => {
  const fx = c11Fixture({ chat: false, findings: c11Minor });
  try {
    const flags = c11SignatureFiles(fx, c11Minor);
    const outcome = capturedStderr(() => run(["approve-residual-acceptance", "--by", "PO", "--critic-packet", fx.made.receipt.packetId, ...flags], fx.deps));
    assert.equal(outcome.result, 0, outcome.lines.join(" "));
    const stored = c11Private(fx);
    const accepted = stored.record;
    assert.equal(accepted.criticReceiptSha256, fx.made.receiptSha256);
    assert.deepEqual(accepted.findings, c11Findings(c11Minor));
    assert.equal(stored.consumption.kind, C11_KIND, "the proof consumption entry travels with the private record");
    assert.equal(stored.consumption.proofSha256, accepted.criticalProof.proofSha256);
    const state = JSON.parse(readFileSync(fx.statePathFile, "utf8"));
    assert.equal(state.residualAcceptance, undefined, "the tracked state file carries no acceptance");
    assert.equal((state.criticalProofConsumption ?? []).length, 0, "the tracked state file carries no consumption");
  } finally { fx.cleanup(); }
});

c11Case("C11-c a major finding is refused with RESIDUAL-PROOF-SEVERITY, state bytes unchanged, no prompt consumed", () => {
  const withMajor = [c11Finding("gap one", "minor"), c11Finding("gap big", "major")];
  const fx = c11Fixture({ chat: true, findings: withMajor });
  try {
    const before = readFileSync(fx.statePathFile);
    let prompted = 0;
    const deps = { ...fx.deps, isattyFn: () => true, readLineFn: () => { prompted += 1; return fx.expectedCode; } };
    const outcome = capturedStderr(() => run(["approve-residual-acceptance", "--by", "PO", "--critic-packet", fx.made.receipt.packetId], deps));
    assert.equal(outcome.result, 2, outcome.lines.join(" "));
    assert.ok(outcome.lines.some((line) => line.includes("RESIDUAL-PROOF-SEVERITY")), outcome.lines.join(" "));
    assert.ok(before.equals(readFileSync(fx.statePathFile)), "state bytes must be identical");
    assert.equal(prompted, 0, "no prompt may be consumed for a refused acceptance");
  } finally { fx.cleanup(); }
});

c11Case("C11-d an acceptance recorded for another candidate leaves the lifecycle at CVL-CRITIC-FAILED", () => {
  const other = { commit: c11Oid("9"), tree: candidate.tree };
  const fx = c11Fixture({ chat: true, findings: c11Minor, cand: other });
  try {
    const code = fx.expectedCode;
    const deps = { ...fx.deps, isattyFn: () => true, readLineFn: () => code };
    const outcome = capturedStderr(() => run(["approve-residual-acceptance", "--by", "PO", "--critic-packet", fx.made.receipt.packetId], deps));
    assert.equal(outcome.result, 0, outcome.lines.join(" "));
    // The lifecycle runs for the ORIGINAL candidate; the receipt it reads belongs to that candidate.
    const original = c11Receipt(candidate, c11Minor);
    fx.made = original;
    assert.throws(() => c11Lifecycle(fx, candidate, c11Minor), (error) => error.code === "CVL-CRITIC-FAILED");
  } finally { fx.cleanup(); }
});

c11Case("C11-e replaying the same proof gives CRITICAL-PROOF-REPLAY and leaves the state unchanged", () => {
  const fx = c11Fixture({ chat: false, findings: c11Minor });
  try {
    const flags = c11SignatureFiles(fx, c11Minor);
    const argv = ["approve-residual-acceptance", "--by", "PO", "--critic-packet", fx.made.receipt.packetId, ...flags];
    assert.equal(capturedStderr(() => run(argv, fx.deps)).result, 0);
    const before = readFileSync(fx.statePathFile);
    const privateBefore = readFileSync(c11PrivatePath(fx));
    const second = capturedStderr(() => run(argv, fx.deps));
    assert.notEqual(second.result, 0);
    assert.ok(second.lines.some((line) => line.includes("CRITICAL-PROOF-REPLAY")), second.lines.join(" "));
    assert.ok(before.equals(readFileSync(fx.statePathFile)), "state bytes must be identical after the replay");
    assert.ok(privateBefore.equals(readFileSync(c11PrivatePath(fx))), "the private record must be identical after the replay");
    // The replay is refused across private records: the same proof, offered for another receipt's record, is refused as well.
    const stored = c11Private(fx);
    const otherDir = join(fx.common, "agent-pipeline", "critic-residual-acceptance");
    const replay = c11Readiness.writeResidualAcceptanceRecord({ gitCommonDir: fx.common, criticReceiptSha256: "9".repeat(64),
      record: { ...stored.record, criticReceiptSha256: "9".repeat(64) }, consumption: stored.consumption });
    assert.equal(replay.ok, false);
    assert.equal(replay.code, "CRITICAL-PROOF-REPLAY");
    assert.ok(!existsSync(join(otherDir, "9".repeat(64) + ".json")));
  } finally { fx.cleanup(); }
});

// D227 / N45: a MAJOR finding is accepted when the PO's acceptance names the reason class uncorrectable-past-authorship
// (--reason-class on the same verb); a blocker is never accepted; a minor-only acceptance takes no class and stays unchanged.
const C11_CLASS = "uncorrectable-past-authorship";
const c11Major = [c11Finding("gap one", "minor"), c11Finding("trailers of past commits", "major")];

c11Case("C11-f chat mode accepts a major finding with --reason-class, shows the class and the major before the confirmation, and the lifecycle qualifies", () => {
  const fx = c11Fixture({ chat: true, findings: c11Major });
  try {
    let prompted = 0;
    const prompts = [];
    // In chat mode the summary the PO reads is the prompt handed to the attended line reader (the seam), not stderr.
    const deps = { ...fx.deps, isattyFn: () => true, readLineFn: (prompt) => { prompted += 1; prompts.push(prompt); return fx.expectedCode; } };
    const outcome = capturedStderr(() => run(["approve-residual-acceptance", "--by", "PO", "--critic-packet", fx.made.receipt.packetId, "--reason-class", C11_CLASS], deps));
    assert.equal(outcome.result, 0, outcome.lines.join(" "));
    assert.equal(prompted, 1);
    const text = prompts.join("\n");
    assert.match(text, /reason class: uncorrectable-past-authorship/u, "the confirmation shows the class");
    assert.match(text, /major [a-f0-9]{64}/u, "the confirmation shows the severity word next to the finding");
    const accepted = c11Private(fx).record;
    assert.equal(accepted.reasonClass, C11_CLASS);
    assert.deepEqual(accepted.findings, c11Findings(c11Major));
    const lifecycle = c11Lifecycle(fx, candidate, c11Major);
    assert.equal(lifecycle.receipt.residualAcceptance.reasonClass, C11_CLASS, "the close names the class");
    assert.ok(lifecycle.receipt.residualAcceptance.findings.some((f) => f.severity === "major"), "the close names the accepted major");
  } finally { fx.cleanup(); }
});

c11Case("C11-g signature mode accepts a major with the signed class; a proof signed without the class, or a flag that differs from the signed class, is refused", () => {
  const fx = c11Fixture({ chat: false, findings: c11Major });
  try {
    const argv = (flags, extra = []) => ["approve-residual-acceptance", "--by", "PO", "--critic-packet", fx.made.receipt.packetId, ...extra, ...flags];
    // signed WITHOUT the class, flag given: the rebuilt subject differs, nothing is recorded
    const unsigned = capturedStderr(() => run(argv(c11SignatureFiles(fx, c11Major), ["--reason-class", C11_CLASS]), fx.deps));
    assert.notEqual(unsigned.result, 0, unsigned.lines.join(" "));
    assert.equal(existsSync(c11PrivatePath(fx)), false);
    // signed WITH the class, flag omitted: a major without the class
    const omitted = capturedStderr(() => run(argv(c11SignatureFiles(fx, c11Major, { reasonClass: C11_CLASS })), fx.deps));
    assert.equal(omitted.result, 2);
    assert.ok(omitted.lines.some((line) => line.includes("RESIDUAL-PROOF-SEVERITY")), omitted.lines.join(" "));
    assert.equal(existsSync(c11PrivatePath(fx)), false);
    // signed with the class and the flag given
    const ok = capturedStderr(() => run(argv(c11SignatureFiles(fx, c11Major, { reasonClass: C11_CLASS }), ["--reason-class", C11_CLASS]), fx.deps));
    assert.equal(ok.result, 0, ok.lines.join(" "));
    const stored = c11Private(fx);
    assert.equal(stored.record.reasonClass, C11_CLASS);
    assert.equal(stored.consumption.kind, C11_KIND);
    const text = ok.lines.join("\n");
    assert.match(text, /reason class: uncorrectable-past-authorship/u);
    assert.match(text, /major [a-f0-9]{64}/u);
  } finally { fx.cleanup(); }
});

c11Case("C11-h a blocker with the class, a class on a minor-only list and an unknown class are refused with typed codes, nothing prompted or written", () => {
  const cases = [
    { findings: [c11Finding("gap one", "minor"), c11Finding("fatal", "blocker")], flag: C11_CLASS, code: "RESIDUAL-PROOF-SEVERITY" },
    { findings: [c11Finding("big", "major"), c11Finding("fatal", "blocker")], flag: C11_CLASS, code: "RESIDUAL-PROOF-SEVERITY" },
    { findings: c11Minor, flag: C11_CLASS, code: "RESIDUAL-PROOF-CLASS" },
    { findings: c11Major, flag: "some-other-class", code: "RESIDUAL-PROOF-CLASS" },
  ];
  for (const { findings, flag, code } of cases) {
    const fx = c11Fixture({ chat: true, findings });
    try {
      const before = readFileSync(fx.statePathFile);
      let prompted = 0;
      const deps = { ...fx.deps, isattyFn: () => true, readLineFn: () => { prompted += 1; return fx.expectedCode; } };
      const outcome = capturedStderr(() => run(["approve-residual-acceptance", "--by", "PO", "--critic-packet", fx.made.receipt.packetId, "--reason-class", flag], deps));
      assert.equal(outcome.result, 2, outcome.lines.join(" "));
      assert.ok(outcome.lines.some((line) => line.includes(code)), `${code}: ${outcome.lines.join(" ")}`);
      assert.ok(before.equals(readFileSync(fx.statePathFile)), "state bytes must be identical");
      assert.equal(prompted, 0, "no prompt may be consumed for a refused acceptance");
      assert.equal(existsSync(c11PrivatePath(fx)), false);
    } finally { fx.cleanup(); }
  }
});

c11Case("C11-i a minor-only acceptance records no reasonClass key at all and its confirmation text is unchanged", () => {
  const fx = c11Fixture({ chat: true, findings: c11Minor });
  try {
    const prompts = [];
    const deps = { ...fx.deps, isattyFn: () => true, readLineFn: (prompt) => { prompts.push(prompt); return fx.expectedCode; } };
    const outcome = capturedStderr(() => run(["approve-residual-acceptance", "--by", "PO", "--critic-packet", fx.made.receipt.packetId], deps));
    assert.equal(outcome.result, 0, outcome.lines.join(" "));
    assert.equal(Object.hasOwn(c11Private(fx).record, "reasonClass"), false);
    assert.equal(prompts.length, 1);
    assert.doesNotMatch(prompts.join("\n"), /reason class/u);
    const lifecycle = c11Lifecycle(fx, candidate, c11Minor);
    assert.equal(Object.hasOwn(lifecycle.receipt.residualAcceptance, "reasonClass"), false);
  } finally { fx.cleanup(); }
});

assert.deepEqual(c11Failures, [], "D190 residual acceptance cases failed: " + c11Failures.join(" | "));
console.log("D190 residual acceptance C11-a..i complete.");

// W7 N26 / D206: a signature approval must not dirty the tracked state file. approve-push and the
// feature-package reconcile approval write the approval and the proof consumption to a private store
// under the git common directory; every gate reads that store; a legacy tracked record is still honoured;
// a proof consumed in either place is refused. These cases are written from the criterion (clean tree,
// gates admit, replay refused, legacy honoured), not from the implementation.
const n26Failures = [];
const n26Test = (name, fn) => { try { fn(); } catch (error) { n26Failures.push(`${name}: ${error?.message ?? error}`); } };
const n26Git = (root, ...args) => {
  const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
  assert.equal(result.status, 0, `git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout;
};
const n26Authorization = await import("../lib/critical-action-authorization.mjs");
const n26Checkpoint = await import("../lib/checkpoint-push-approval.mjs");
const n26State = await import("./pipeline-state.mjs");

// One signed fixture: a committed repository (clean tree), a v3 policy whose trust anchor is the test key, and
// signed proof files for a push and for a reconcile over the same repository.
function n26Fixture() {
  const { root, deps } = freshFixture();
  n26Git(root, "config", "user.email", "po@example.invalid");
  n26Git(root, "config", "user.name", "PO");
  const keys = generateKeyPairSync("ed25519");
  const publicKey = keys.publicKey.export({ format: "pem", type: "spki" }).toString();
  const authority = { keyReference: "test-key", publicKeySha256: createHash("sha256").update(publicKey).digest("hex") };
  writeFileSync(join(root, "project", "critical-human-proof.json"), JSON.stringify({
    schema: "pipeline.critical-human-proof-policy.v3", requiredKinds: ["push", "feature-package-reconcile"], waivedKinds: [], trustAnchors: [authority],
  }));
  assert.equal(run(["materialize-push-threat-model"], deps), 0);
  n26Git(root, "add", "-A");
  n26Git(root, "commit", "-q", "-m", "fixture");
  const external = mktempProjectDir();
  const pushTarget = { remote: "origin", destination: "refs/heads/main" };
  const threatBytes = readFileSync(join(root, "project", "push-threat-model.md"));
  const threatModel = { path: "project/push-threat-model.md", sha256: createHash("sha256").update(threatBytes).digest("hex") };
  const signedFiles = (kind, subject, name) => {
    const request = createCriticalActionApprovalRequest({ candidate, featureId: "sprint-nova-epic", planBytes: Buffer.from("plan"), specBytes: Buffer.from("spec"),
      action: { kind, subjectSha256: criticalActionSubjectSha256({ kind, candidate, subject }), expiresAt: "2026-08-08T18:50:00.000Z" } });
    const proof = { schema: "pipeline.po-approval-proof.v1", intentSha256: request.approvalIntent.sha256, keyReference: "test-key", publicKey,
      signatureBase64: sign(null, Buffer.from(request.approvalIntent.sha256), keys.privateKey).toString("base64") };
    const files = { request: join(external, `${name}-request.json`), authority: join(external, `${name}-authority.json`), proof: join(external, `${name}-proof.json`) };
    writeFileSync(files.request, JSON.stringify(request)); writeFileSync(files.authority, JSON.stringify(authority)); writeFileSync(files.proof, JSON.stringify(proof));
    return ["--proof-request", files.request, "--proof-authority", files.authority, "--proof", files.proof];
  };
  const pushFlags = signedFiles("push", { sourceCommit: candidate.commit, ...pushTarget, threatModel }, "push");
  const pushArgv = ["approve-push", "--by", "PO", "--remote", pushTarget.remote, "--destination", pushTarget.destination, ...pushFlags];
  const common = n26Git(root, "rev-parse", "--path-format=absolute", "--git-common-dir").trim();
  const stateFile = join(root, "project", "pipeline-state.json");
  return { root, deps, pushTarget, pushArgv, signedFiles, common, stateFile, threatModel };
}

n26Test("N26-a signed approve-push leaves the tree clean and the tracked state file byte-identical", () => {
  const fx = n26Fixture();
  assert.equal(n26Git(fx.root, "status", "--porcelain"), "", "fixture must start clean");
  const before = readFileSync(fx.stateFile);
  assert.equal(capturedStderr(() => run(fx.pushArgv, fx.deps)).result, 0);
  assert.equal(n26Git(fx.root, "status", "--porcelain"), "", "approve-push must leave git status clean");
  assert.ok(before.equals(readFileSync(fx.stateFile)), "the tracked state file must not be written by approve-push (no updatedAt bump either)");
  assert.ok(!Object.hasOwn(JSON.parse(readFileSync(fx.stateFile, "utf8")), "pushApproval"), "no pushApproval in the tracked state");
});

n26Test("N26-b every gate reader admits the approved push from the private store", () => {
  const fx = n26Fixture();
  assert.equal(capturedStderr(() => run(fx.pushArgv, fx.deps)).result, 0);
  const tracked = JSON.parse(readFileSync(fx.stateFile, "utf8"));
  const input = { projectDir: fx.root, state: tracked, candidate, remote: fx.pushTarget.remote, destination: fx.pushTarget.destination, now };
  const verdict = n26Authorization.authorizeRecordedPush(input);
  assert.equal(verdict.authorized, true, JSON.stringify(verdict));
  assert.equal(verdict.code, "PUSH-PROOF-VERIFIED");
  const checkpoint = n26Checkpoint.checkCheckpointPushApproval({ projectDir: fx.root, state: tracked, candidate, remote: fx.pushTarget.remote, destination: fx.pushTarget.destination, now });
  assert.equal(checkpoint.ok, true, JSON.stringify(checkpoint));
  const wrong = n26Authorization.authorizeRecordedPush({ ...input, destination: "refs/heads/other" });
  assert.equal(wrong.authorized, false, "the destination binding still holds");
  const otherCommit = n26Authorization.authorizeRecordedPush({ ...input, candidate: { commit: "c".repeat(40), tree: candidate.tree } });
  assert.equal(otherCommit.authorized, false, "the commit binding still holds");
});

n26Test("N26-c the same proof replayed is refused, and the replay entry lives outside the tracked state", () => {
  const fx = n26Fixture();
  assert.equal(capturedStderr(() => run(fx.pushArgv, fx.deps)).result, 0);
  // C68 D1 (X4) restatement at equal strictness: the identical request under the already consumed proof answers "already recorded" (exit 0) and records nothing a second time; the proof is never consumed twice
  // (one private consumption marker before and after). A replay for any other request, or of a proof consumed without a stored approval, stays CRITICAL-PROOF-REPLAY (round-trip suite, C68-D1 X4).
  const consumedBefore = n26Authorization.readPrivateCriticalConsumption(fx.common).length;
  const second = capturedStderr(() => run(fx.pushArgv, fx.deps));
  assert.equal(second.result, 0, second.lines.join(" "));
  assert.equal(n26Authorization.readPrivateCriticalConsumption(fx.common).length, consumedBefore, "the proof is not consumed a second time");
  // The PO's manual `git checkout -- <state file>` used to drop the replay entry with it; now it cannot: the private record still answers, and nothing is written.
  n26Git(fx.root, "checkout", "--", "project/pipeline-state.json");
  assert.equal(capturedStderr(() => run(fx.pushArgv, fx.deps)).result, 0, "a reset of the tracked file must not reopen the replay");
  assert.equal(n26Authorization.readPrivateCriticalConsumption(fx.common).length, consumedBefore);
  assert.equal(n26Git(fx.root, "status", "--porcelain"), "");
});

n26Test("N26-d the private store is bound to kind, commit, remote and destination, and is private and exclusive", () => {
  const fx = n26Fixture();
  assert.equal(capturedStderr(() => run(fx.pushArgv, fx.deps)).result, 0);
  const stored = n26Authorization.readLastPrivateApproval(fx.common, "push");
  assert.equal(stored.kind, "push");
  assert.equal(stored.forCommit, candidate.commit);
  assert.equal(stored.remote, fx.pushTarget.remote);
  assert.equal(stored.destination, fx.pushTarget.destination);
  assert.deepEqual(stored.approval.threatModel, fx.threatModel);
  assert.equal(stored.approval.pendingAuditWrite, undefined, "pendingAuditWrite has no meaning for a private record");
  const root = n26Authorization.criticalApprovalStoreRoot(fx.common);
  assert.ok(root.startsWith(fx.common), "the store lives under the git common directory");
  const consumed = n26Authorization.readPrivateCriticalConsumption(fx.common);
  assert.equal(consumed.length, 1);
  assert.equal(consumed[0].kind, "push");
  assert.equal(n26Authorization.isCriticalProofConsumedPrivately(fx.common, consumed[0].proofSha256), true);
  if (process.platform !== "win32") {
    assert.equal(fs.statSync(root).mode & 0o777, 0o700);
    assert.equal(fs.statSync(join(root, "consumed", `${consumed[0].proofSha256}.json`)).mode & 0o777, 0o600);
  }
  // Exclusive: the same proof offered to the store directly is refused as a replay.
  const direct = n26Authorization.writeCriticalApproval({ gitCommonDir: fx.common, kind: "push", approval: { ...stored.approval, approvedAt: "2026-08-08T19:00:00.000Z" } });
  assert.equal(direct.ok, false);
  assert.equal(direct.code, "CRITICAL-PROOF-REPLAY");
});

n26Test("N26-e a legacy tracked record is still honoured (read, never written) and its consumption still refuses a replay", () => {
  const fx = n26Fixture();
  assert.equal(capturedStderr(() => run(fx.pushArgv, fx.deps)).result, 0);
  const stored = n26Authorization.readLastPrivateApproval(fx.common, "push");
  const consumed = n26Authorization.readPrivateCriticalConsumption(fx.common);
  // Move the record back into the tracked state, as a repository mid-flight carries it, and drop the private store.
  const legacy = { ...JSON.parse(readFileSync(fx.stateFile, "utf8")), pushApproval: { lastApproved: { ...stored.approval, pendingAuditWrite: true } }, criticalProofConsumption: consumed };
  writeFileSync(fx.stateFile, `${JSON.stringify(legacy, null, 2)}\n`);
  rmSync(n26Authorization.criticalApprovalStoreRoot(fx.common), { recursive: true, force: true });
  const verdict = n26Authorization.authorizeRecordedPush({ projectDir: fx.root, state: legacy, candidate, remote: fx.pushTarget.remote, destination: fx.pushTarget.destination, now });
  assert.equal(verdict.authorized, true, JSON.stringify(verdict));
  const before = readFileSync(fx.stateFile);
  const replay = capturedStderr(() => run(fx.pushArgv, fx.deps));
  assert.equal(replay.result, 2);
  assert.ok(replay.lines.some((line) => line.includes("CRITICAL-PROOF-REPLAY")), replay.lines.join(" "));
  assert.ok(before.equals(readFileSync(fx.stateFile)), "a refused replay writes nothing");
  // The private record wins when both exist.
  const privateWins = n26Authorization.withPrivateCriticalApprovals(legacy, fx.root);
  assert.equal(privateWins, legacy, "with nothing private the same object is returned");
});

n26Test("N26-f the feature-package reconcile approval leaves the tree clean and is replay-protected privately", () => {
  const fx = n26Fixture();
  const subject = { manifest: { schema: "fixture.manifest.v1" }, planSha256: "d".repeat(64), candidate };
  const flags = fx.signedFiles("feature-package-reconcile", subject, "reconcile");
  const reconcileApproval = n26State.defaultFeaturePackageReconcileApproval;
  const approve = () => reconcileApproval(["--by", "PO", ...flags], fx.deps)({
    manifest: subject.manifest, planSha256: subject.planSha256, candidate });
  const before = readFileSync(fx.stateFile);
  const first = approve();
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(n26Git(fx.root, "status", "--porcelain"), "", "the reconcile approval must leave git status clean");
  assert.ok(before.equals(readFileSync(fx.stateFile)), "the tracked state file is not written by the reconcile approval");
  const stored = n26Authorization.readLastPrivateApproval(fx.common, "feature-package-reconcile");
  assert.equal(stored.forCommit, candidate.commit);
  assert.equal(n26Authorization.readPrivateCriticalConsumption(fx.common)[0].kind, "feature-package-reconcile");
  const second = approve();
  assert.equal(second.ok, false);
  assert.equal(second.code, "CRITICAL-PROOF-REPLAY");
});

n26Test("N26-g the documented close step after a signed push is not a dead end: nothing is left to fold, so it exits 0", () => {
  const fx = n26Fixture();
  assert.equal(capturedStderr(() => run(fx.pushArgv, fx.deps)).result, 0);
  const closed = spawnSync(process.execPath, [fileURLToPath(new URL("./push-prepare.mjs", import.meta.url)), "--close"],
    { cwd: fx.root, encoding: "utf8", env: { ...process.env, CLAUDE_PROJECT_DIR: fx.root } });
  const report = JSON.parse(closed.stdout.trim().split("\n").at(-1));
  assert.equal(report.folded, false);
  assert.equal(report.reason, "clean");
  assert.equal(closed.status, 0, "a clean tree after a private approval is a finished close, not a failure");
  assert.equal(n26Git(fx.root, "status", "--porcelain"), "");
});

// N26-h pins the residual replay line in `runApproveResidualAcceptance`: the shared ledger a proof is checked against now
// also lives in the private approval store (consumed by approve-push / the reconcile approval), so a proof consumed ONLY there
// -- the residual store itself holds nothing -- is still refused as CRITICAL-PROOF-REPLAY with zero mutation.
n26Test("N26-h a residual-acceptance proof consumed only in the private approval store is refused as a replay", () => {
  const fx = c11Fixture({ chat: false, findings: c11Minor });
  try {
    const flags = c11SignatureFiles(fx, c11Minor);
    const argv = ["approve-residual-acceptance", "--by", "PO", "--critic-packet", fx.made.receipt.packetId, ...flags];
    assert.equal(capturedStderr(() => run(argv, fx.deps)).result, 0, "premise: the signed acceptance is first admitted");
    const proofSha256 = c11Private(fx).consumption.proofSha256;
    // Forget the residual store's own record, then consume the same proof ONLY in the private approval store, through its owner.
    rmSync(c11PrivatePath(fx), { force: true });
    const seeded = n26Authorization.writeCriticalApproval({ gitCommonDir: fx.common, kind: "push", approval: {
      approvedBy: "PO", approvedAt: "2026-08-08T19:00:00.000Z", forCommit: candidate.commit, remote: "origin", destination: "refs/heads/main",
      criticalProof: { proofSha256 } } });
    assert.equal(seeded.ok, true, JSON.stringify(seeded));
    assert.equal(n26Authorization.isCriticalProofConsumedPrivately(fx.common, proofSha256), true);
    const before = readFileSync(fx.statePathFile);
    const replay = capturedStderr(() => run(argv, fx.deps));
    assert.equal(replay.result, 2, replay.lines.join(" "));
    assert.ok(replay.lines.some((line) => line.includes("approve-residual-acceptance refused (CRITICAL-PROOF-REPLAY)")), replay.lines.join(" "));
    assert.ok(before.equals(readFileSync(fx.statePathFile)), "a refused replay writes nothing to the tracked state");
    assert.equal(existsSync(c11PrivatePath(fx)), false, "a refused replay writes no residual record either");
  } finally { fx.cleanup(); }
});

assert.deepEqual(n26Failures, [], "N26 private approval store cases failed: " + n26Failures.join(" | "));
console.log("N26 private approval store cases a..h complete.");

// Candidate 29 (AGY run 3, R12): an expired proof names the way to a fresh signing command; a caller's own renewal text wins.
assert.match(criticalProofRefusalHint("CRITICAL-ACTION-PROOF-EXPIRED"), /signature window \(its --expires-at\) has passed/u);
assert.match(criticalProofRefusalHint("CRITICAL-ACTION-PROOF-EXPIRED"), /push-init\.mjs with the same --remote and --destination/u);
assert.match(criticalProofRefusalHint("CRITICAL-ACTION-PROOF-EXPIRED", " Run this command again."), /has passed, so it cannot be used\. Run this command again\.$/u);
assert.equal(criticalProofRefusalHint("SOME-OTHER-CODE"), "");
console.log("C29 R12 expired-proof hint complete.");

// C30J-J1 (SM-1, C30-24): the phase set has one list, and the plan rejection names its route.
{
  const stateDir = fileURLToPath(new URL(".", import.meta.url));
  const source = fs.readdirSync(stateDir).filter((name) => /^pipeline-state(?:-c34-\d+)?\.mjs$/u.test(name)).sort().map((name) => readFileSync(join(stateDir, name), "utf8")).join("\n");
  assert.equal(source.split('new Set(["design", "implementation"])').length - 1, 1, "the two inline phase sets are one named list");
  const root = mkdtempSync(join(tmpdir(), "c30j-j1-"));
  try {
    mkdirSync(join(root, "specs", "j1-pkg"), { recursive: true });
    const sha = (text) => createHash("sha256").update(text).digest("hex");
    const manifestRel = "specs/j1-pkg/lifecycle.json";
    const entries = [["prd", "prd.md", true, "mutable"], ["spec", "spec.md", true, "immutable"]].map(([klass, name, authority, mutability]) => {
      writeFileSync(join(root, "specs", "j1-pkg", name), `# ${klass}\n`);
      return { class: klass, path: `specs/j1-pkg/${name}`, sha256: sha(`# ${klass}\n`), authority, mutability, retention: "active" };
    });
    writeFileSync(join(root, manifestRel), `${JSON.stringify({ schema: "pipeline.feature-package.v1", feature: { id: "j1-pkg", rigor: 1 }, state: "draft", artifacts: entries, candidate: null, supersedes: null }, null, 2)}\n`);
    writeFileSync(join(root, "specs", "j1-pkg", "prd.md"), "# prd (edited)\n");
    const planned = capturedStdout(() => run(["feature-package-plan", "--root", root, "--manifest", manifestRel, "--next-state", "approved"]));
    assert.equal(planned.result, 2);
    const plan = JSON.parse(planned.lines.at(-1));
    assert.equal(plan.reason, "invalid-current-package");
    assert.equal(typeof plan.nextAction, "string", "the rejection names its route");
    assert.ok(plan.nextAction.includes(`feature-package-status --root ${root} --manifest ${manifestRel}`), plan.nextAction);
    assert.ok(plan.nextAction.includes(`feature-package-rebind-mutable --root ${root} --manifest ${manifestRel}`), plan.nextAction);
    assert.ok(plan.nextAction.includes(`feature-package-reconcile --root ${root} --manifest ${manifestRel}`), plan.nextAction);
    // a rejection for another reason gains no field
    writeFileSync(join(root, "specs", "j1-pkg", "prd.md"), "# prd\n");
    const noop = capturedStdout(() => run(["feature-package-plan", "--root", root, "--manifest", manifestRel, "--next-state", "bogus"]));
    assert.equal(JSON.parse(noop.lines.at(-1)).nextAction, undefined);
  } finally { rmSync(root, { recursive: true, force: true }); }
}
console.log("C30J-J1 phase list and plan route complete.");

// C59: follow-up mini-profile feature in a global signature repo signs via mini-plan-approval-request without needing an onboarding bootstrap checkpoint.
{
  const { generateKeyPairSync, sign } = await import("node:crypto");
  const { describeMiniPlanApprovalRequest } = await import("./po-human-approval-part-1.mjs");
  const { sanctionedPipelineStateArgs } = await import("../lib/guard/sanctioned-args-scripts.mjs");
  const { root, deps } = awaitingApprovalFixture();
  try {
    const pair = generateKeyPairSync("ed25519");
    const pubPem = pair.publicKey.export({ type: "spki", format: "pem" });
    const pubSha = createHash("sha256").update(pubPem).digest("hex");
    mkdirSync(join(root, "project"), { recursive: true });
    writeFileSync(join(root, "project", "critical-human-proof.json"), `${JSON.stringify({
      schema: "pipeline.critical-human-proof-policy.v3",
      requiredKinds: ["push"],
      waivedKinds: [],
      trustAnchors: [{ keyReference: "mini-po-key", publicKeySha256: pubSha }],
    }, null, 2)}\n`);
    const sigDeps = {
      ...deps,
      readCriticalHumanProofPolicy: undefined,
      readHumanApprovalMode: () => ({ mode: "signature", source: "pipeline.user.yaml", key: "human_approval", scope: "global" }),
      observeOnboardingBootstrapPlanApproval: () => ({ status: "unavailable" }),
    };

    // 1. Pre-upgrade already-presented mini submission without request file -> inspect prompts runnable present-plan.
    const beforeRequest = JSON.parse(capturedStdout(() => run(["inspect"], sigDeps)).lines.join("\n")).nextAction;
    assert.equal(beforeRequest.kind, "command", JSON.stringify(beforeRequest));
    assert.equal(beforeRequest.argv[1], "present-plan");

    // 2. present-plan writes scratch/mini-plan-approval-request-<sha>.json and prints Purpose: + sign-intent (single-turn Ed25519 design approval).
    const presented = capturedStdout(() => run(["present-plan", "--by", "Presenter"], sigDeps));
    assert.equal(presented.result, 0, presented.lines.join("\n"));
    const presentedOut = presented.lines.join("\n");
    assert.match(presentedOut, /PO signs the mini plan approval/u);
    assert.match(presentedOut, /sign-intent/u);
    assert.match(presentedOut, /Purpose:/u);
    assert.doesNotMatch(presentedOut, /mini profile uses chat start/u);
    const requestMatch = presentedOut.match(/scratch\/mini-plan-approval-request-[a-f0-9]{64}\.json/u);
    assert.ok(requestMatch, `present-plan must emit mini-plan request path: ${presented.lines.join("\n")}`);
    const requestRel = requestMatch[0];
    const requestObj = JSON.parse(readFileSync(join(root, requestRel), "utf8"));
    assert.equal(requestObj.schema, "pipeline.mini-plan-approval-request.v1");
    const described = describeMiniPlanApprovalRequest(requestObj, requestObj.intentSha256);
    assert.equal(described?.resolved, true, "po-human-approval must describe and validate the mini-plan request");

    // 3. inspect before proof returns collect-input with awaitSignatureFields (sign-intent, no applyAction approve-plan --by).
    const needApproval = JSON.parse(capturedStdout(() => run(["inspect"], sigDeps)).lines.join("\n")).nextAction;
    assert.equal(needApproval.kind, "collect-input");
    assert.equal(needApproval.applyAction, undefined);
    assert.match((needApproval.commands?.posix ?? "").replace(/'\nCMD=\$\{CMD\}'/gu, ""), /sign-intent/u);
    assert.match(needApproval.proofPath ?? "", /scratch\/mini-plan-approval-proof-[a-f0-9]{64}\.json/u);

    // 4. approve-plan --mini-plan-approval-request without proof is refused, and approve-plan --by in signature mode is refused (exit 2).
    assert.equal(capturedStderr(() => run(["approve-plan", "--mini-plan-approval-request", requestRel], sigDeps)).result, 2);
    assert.equal(capturedStderr(() => run(["approve-plan", "--by", "PO-Chat"], sigDeps)).result, 2);

    // 5. Write valid Ed25519 proof -> inspect returns runnable approve-plan --mini-plan-approval-request, guard admits it, and approve-plan succeeds.
    const proofRel = requestRel.replace("request-", "proof-");
    const signatureBase64 = sign(null, Buffer.from(requestObj.intentSha256, "utf8"), pair.privateKey).toString("base64");
    writeFileSync(join(root, proofRel), `${JSON.stringify({
      schema: "pipeline.po-approval-proof.v1",
      intentSha256: requestObj.intentSha256,
      keyReference: "mini-po-key",
      publicKey: pubPem,
      signatureBase64,
    }, null, 2)}\n`);

    const readyApprove = JSON.parse(capturedStdout(() => run(["inspect"], sigDeps)).lines.join("\n")).nextAction;
    assert.equal(readyApprove.kind, "command", JSON.stringify(readyApprove));
    assert.equal(readyApprove.requiresConfirmation, false);
    assert.deepEqual(readyApprove.argv.slice(1), ["approve-plan", "--mini-plan-approval-request", requestRel]);
    assert.equal(sanctionedPipelineStateArgs(["approve-plan", "--mini-plan-approval-request", requestRel], root), true);

    const approved = capturedStdout(() => run(["approve-plan", "--mini-plan-approval-request", requestRel], sigDeps));
    assert.equal(approved.result, 0, approved.lines.join("\n"));
    const finalState = JSON.parse(readFileSync(statePath(root), "utf8"));
    assert.equal(finalState.planApproved, true);
    assert.equal(finalState.planApproval.approvedBy, "verified:mini-po-key");
  } finally { rmSync(root, { recursive: true, force: true }); }
}
console.log("C59 mini-profile signature approval flow complete.");

// C63: WSL2 reboot dev-drift resilience (reboot-stable scopeKey, prior-scope fallback + ambiguity refusal, and hasClosedFeature profile history tolerance).
{
  const { resolveOnboardingIntakeScope } = await import("../lib/codex-onboarding-runtime.mjs");
  const { chmodSync } = await import("node:fs");
  const { dirname } = await import("node:path");
  const fixture = persistedProfileFixture("epic");
  try {
    // 1. resolveOnboardingIntakeScope scopeKey ignores stat.dev changes across WSL2 reboots while preserving path+ino isolation.
    const nativeFs = await import("node:fs");
    const withDev = (devValue) => ({
      ...nativeFs,
      lstatSync: (p, opts) => {
        const st = nativeFs.lstatSync(p, opts);
        return new Proxy(st, { get: (target, prop) => (prop === "dev" ? devValue : typeof target[prop] === "function" ? target[prop].bind(target) : target[prop]) });
      },
    });
    const beforeReboot = resolveOnboardingIntakeScope(fixture.root, "local", { fs: withDev(2096) });
    const afterReboot = resolveOnboardingIntakeScope(fixture.root, "local", { fs: withDev(2128) });
    assert.equal(beforeReboot.scopeKey, afterReboot.scopeKey, "scopeKey must remain stable when stat.dev changes across WSL2 reboots");

    // 2. Prior-scope read fallback recovers an existing checkpoint stored under a pre-C63 dev-hashed scopeKey, and fails closed when >1 match.
    const scopesDir = dirname(dirname(fixture.checkpointPath));
    const oldScopeKey = "1".repeat(64);
    const oldScopeDir = join(scopesDir, oldScopeKey);
    mkdirSync(oldScopeDir, { recursive: true, mode: 0o700 });
    if (process.platform !== "win32") chmodSync(oldScopeDir, 0o700);
    const savedBytes = readFileSync(fixture.checkpointPath);
    writeFileSync(join(oldScopeDir, "intake-checkpoint.json"), savedBytes);
    rmSync(fixture.checkpointPath);
    const recovered = readOnboardingIntakeCheckpoint({ rootDir: fixture.root });
    assert.equal(recovered.status, "present", "prior scoped checkpoint under old dev-hashed scopeKey must be recovered");
    assert.equal(recovered.value.values.profile, "epic");

    // Adding a second valid matching scoped checkpoint for the same root must fail closed with INTAKE-CHECKPOINT-AMBIGUOUS.
    const secondScopeDir = join(scopesDir, "2".repeat(64));
    mkdirSync(secondScopeDir, { recursive: true, mode: 0o700 });
    if (process.platform !== "win32") chmodSync(secondScopeDir, 0o700);
    writeFileSync(join(secondScopeDir, "intake-checkpoint.json"), savedBytes);
    assert.throws(() => resolveIntakeCheckpointPaths({ rootDir: fixture.root }), { code: "INTAKE-CHECKPOINT-AMBIGUOUS" });
    rmSync(secondScopeDir, { recursive: true, force: true });

    // 3. After at least one closed feature, an active feature with poGateAcknowledgement.profileChanges does not hit PROFILE-AUTHORITY-CONFLICT if historical intake is absent.
    const planned = profilePlan(fixture, "mini", "Follow-up mini feature after closed epic.");
    const applied = invokeCaptured(acknowledgedApplyArgs(planned), attendedProfileDeps(fixture));
    assert.equal(applied.status, 0, applied.err);
    const state = JSON.parse(readFileSync(statePath(fixture.root), "utf8"));
    state.closedFeatures = [{ id: "epic-prior", planPath: "specs/epic-prior/prd.md", closedAt: now, closedBy: "PO" }];
    writeFileSync(statePath(fixture.root), `${JSON.stringify(state, null, 2)}\n`);
    rmSync(oldScopeDir, { recursive: true, force: true });
    assert.equal(readOnboardingIntakeCheckpoint({ rootDir: fixture.root }).status, "absent");
    const submitted = invokeCaptured(["submit-plan", "--by", "coordinator", "--profile", "mini"], fixture.deps);
    assert.equal(submitted.status, 0, `follow-up feature with closed predecessor and absent intake must not fail with PROFILE-AUTHORITY-CONFLICT: ${submitted.err}`);
  } finally { rmSync(fixture.root, { recursive: true, force: true }); }
}
console.log("C63 WSL2 scopeKey, fallback, and closed-feature profile continuity complete.");
// C66 TE1 (AC-175): the readiness reviewer checks request coverage and in-spec contradictions; coverage gaps are questions, contradictions block.
{
  const reviewer = readFileSync(fileURLToPath(new URL("../agents/readiness-reviewer.md", import.meta.url)), "utf8").replace(/\s+/gu, " ");
  assert.match(reviewer, /Request coverage: in the full round[^.]*every clause of the original request/u, "reviewer must ask whether every request clause is covered by an acceptance criterion");
  assert.match(reviewer, /An uncovered request clause is a question, never a blocking finding/u);
  assert.match(reviewer, /Contradiction inside the Spec: .*two sections of the Spec contradict each other.*blocking finding/u);
}
console.log("C66 TE1 readiness reviewer request-coverage and in-spec contradiction questions complete.");

// C93-1 (P0-1): Follow-up feature on a materialized repo checks planning fitness with preApprovalPreview: true in submit-plan,
// refuses ARCHITECTURE-PLAN-SURFACE-MISSING / ARCHITECTURE-FITNESS-NOT-READY / ARCHITECTURE-FITNESS-UNAVAILABLE / ARCHITECTURE-DECISION-APPLICABILITY-BLOCKED
// with exact blockingOutcomes and planningSurfacePaths before freezing state, and previews boundaries for profile mini when design block or fitness-model exists.
{
  const { architectureDesignTargets, parseArchitectureDesign } = await import("../lib/architecture-design.mjs");
  const setupMaterializedSubmitFixture = (featureId, prdBody, extraFiles = {}) => {
    const planPath = `specs/${featureId}/prd_${featureId}.md`;
    const specPath = `specs/${featureId}/spec.md`;
    const { root, deps } = planAuthorityFixture({ featureId, planPath, specPath });
    const f1Prd = [
      "# Feature 1",
      "```pipeline-architecture-design",
      JSON.stringify({
        schema: "pipeline.architecture-design.v1",
        repositoryKind: "greenfield",
        disposition: { decision: "approved-scoped", scope: ["specs/f1/", "src/", "tests/", "architecture/"], rationale: "f1" },
        modules: [{
          id: "application", responsibility: "App module", nonResponsibilities: [],
          ownedPaths: ["src/**", "tests/**"], publicContracts: ["src/app.mjs"],
          allowedDependencies: [], authorityEffects: [], verificationEntryPoints: ["tests/app.test.mjs"], adrReferences: [],
        }],
        implementationSurface: ["src/app.mjs", "tests/app.test.mjs"],
        fitnessModel: { schema: "pipeline.fitness-model.v1", profileId: "test-c93", revision: 1, allowedBoundaryCrossings: [], antiFragmentationPolicy: {} },
      }),
      "```",
    ].join("\n");
    const parsed = parseArchitectureDesign(f1Prd);
    const targets = architectureDesignTargets(parsed);
    for (const [rel, text] of [
      ["AGENTS.md", "# Project\n\nSee [architecture/map/index.md](architecture/map/index.md).\n"],
      ["project/pipeline.yaml", "schema: pipeline.manifest.v2\n"],
      ["project/pipeline.json", JSON.stringify({ project: featureId, verify: "node --test", handover: "docs/state.md" }) + "\n"],
      ["src/app.mjs", "export const ok = true;\n"],
      ["tests/app.test.mjs", "import assert from 'node:assert/strict'; assert.ok(true);\n"],
      ["specs/f1/prd.md", f1Prd],
      ...targets.map((t) => [t.path, t.bytes]),
      ...Object.entries(extraFiles),
    ]) {
      mkdirSync(join(root, rel, ".."), { recursive: true });
      writeFileSync(join(root, rel), text, "utf8");
    }
    mkdirSync(join(root, "docs/adr"), { recursive: true });
    writeFileSync(join(root, "architecture/design-materialization.json"), `${JSON.stringify({
      schema: "pipeline.architecture-design-materialization.v1",
      featureId: "f1", planPath: "specs/f1/prd.md", planSha256: sha256Hex(Buffer.from(f1Prd)), specSha256: sha256Hex(Buffer.from("spec1")),
      designSha256: sha256Hex(Buffer.from(`${JSON.stringify(parsed, null, 2)}\n`)),
      targets: targets.map((t) => ({ path: t.path, sha256: sha256Hex(Buffer.from(t.bytes)) })),
    }, null, 2)}\n`);
    const state = JSON.parse(readFileSync(statePath(root), "utf8"));
    state.closedFeatures = [{ id: "f1", planPath: "specs/f1/prd.md", closedAt: now }];
    writeFileSync(statePath(root), `${JSON.stringify(state, null, 2)}\n`);

    const specBytes = readFileSync(join(root, specPath));
    const specSha256 = sha256Hex(specBytes);
    const prdBytes = Buffer.from(`<!-- po-language: en -->\n<!-- technical-spec-sha256: ${specSha256} -->\n${prdBody}\n`, "utf8");
    writeFileSync(join(root, planPath), prdBytes);
    writeDesignReviewReceiptFixture({ root, featureId, planPath, specPath, prdBytes, specBytes });
    const planSha256 = sha256Hex(prdBytes);
    const { architectureEntryReadiness: _ignored, ...restDeps } = deps;
    const realDeps = {
      ...restDeps,
      poGateAuthority: () => ({
        ok: true,
        value: {
          schema: "pipeline.po-gate-authority.v2", humanFacing: "en",
          sourceSha256: "1".repeat(64), runtimeSha256: "2".repeat(64),
          receiptSha256: "3".repeat(64), repositoryFingerprint: "4".repeat(64),
          planPath, planSha256, specPath, specSha256,
        },
      }),
    };
    return { root, deps: realDeps, planPath };
  };

  // 1. submit-plan passes preApprovalPreview: true and refuses ARCHITECTURE-PLAN-SURFACE-MISSING, ARCHITECTURE-FITNESS-NOT-READY, ARCHITECTURE-FITNESS-UNAVAILABLE, and ARCHITECTURE-DECISION-APPLICABILITY-BLOCKED on materialized repos.
  {
    const seen = [];
    const { root, deps } = setupMaterializedSubmitFixture("c93-seam", "# PRD\nTouches `src/app.mjs`.\n");
    try {
      for (const code of ["ARCHITECTURE-PLAN-SURFACE-MISSING", "ARCHITECTURE-FITNESS-NOT-READY", "ARCHITECTURE-FITNESS-UNAVAILABLE", "ARCHITECTURE-DECISION-APPLICABILITY-BLOCKED"]) {
        const before = readFileSync(statePath(root), "utf8");
        const attempt = capturedStderr(() => run(["submit-plan", "--by", "coordinator", "--profile", "feature"], {
          ...deps,
          architectureEntryReadiness: (req) => {
            seen.push(req);
            return {
              status: "blocked", code, message: `blocked ${code}`,
              nextAction: { kind: "repair-required", code: "ARCHITECTURE-FITNESS-REPAIR", blockingOutcomes: [{ classId: 1, outcome: "finding", violations: ["v"] }], planningSurfacePaths: ["src/app.mjs"] },
            };
          },
        }));
        assert.equal(attempt.result, 2, `${code}: ${attempt.lines.join("\n")}`);
        const text = attempt.lines.join("\n");
        assert.ok(text.includes(code), text);
        assert.ok(text.includes("blockingOutcomes") && text.includes("planningSurfacePaths"), text);
        assert.equal(readFileSync(statePath(root), "utf8"), before, `${code} must not freeze state`);
      }
      assert.ok(seen.length === 4 && seen.every((req) => req.preApprovalPreview === true), "submit-plan must pass preApprovalPreview: true");
    } finally { rmSync(root, { recursive: true, force: true }); }
  }

  // 2. Real end-to-end readiness check inside submit-plan on a materialized follow-up repo:
  //    unowned path -> refuses ARCHITECTURE-FITNESS-NOT-READY; owned path -> succeeds.
  {
    const bad = setupMaterializedSubmitFixture("c93-e2e-bad", "# PRD\n## Implementation\nAdd `lib/unowned-followup.mjs`.\n");
    try {
      const before = readFileSync(statePath(bad.root), "utf8");
      const refused = capturedStderr(() => run(["submit-plan", "--by", "coordinator", "--profile", "feature"], bad.deps));
      const text = refused.lines.join("\n");
      assert.equal(refused.result, 2, text);
      assert.ok(text.includes("ARCHITECTURE-FITNESS-NOT-READY"), text);
      assert.ok(text.includes("lib/unowned-followup.mjs"), text);
      assert.equal(readFileSync(statePath(bad.root), "utf8"), before);
    } finally { rmSync(bad.root, { recursive: true, force: true }); }

    const good = setupMaterializedSubmitFixture("c93-e2e-good", "# PRD\n## Implementation\nModify `src/app.mjs`.\n");
    try {
      const ok = capturedStderr(() => run(["submit-plan", "--by", "coordinator", "--profile", "feature"], good.deps));
      assert.equal(ok.result, 0, ok.lines.join("\n"));
    } finally { rmSync(good.root, { recursive: true, force: true }); }
  }

  // 3. present-plan runs previewArchitectureBoundaries for profile mini when PRD has a pipeline-architecture-design block or architecture/fitness-model.json exists.
  {
    const miniWithModel = setupMaterializedSubmitFixture("c93-mini-model", "# PRD\nModify `src/app.mjs`.\n");
    try {
      assert.equal(capturedStderr(() => run(["submit-plan", "--by", "coordinator", "--profile", "mini"], miniWithModel.deps)).result, 0);
      let previews = 0;
      const refused = capturedStderr(() => run(["present-plan", "--by", "coordinator"], {
        ...miniWithModel.deps,
        previewArchitectureBoundaries: () => { previews += 1; return { status: "findings", counts: { violations: 1 }, violations: [{ rule: "forbidden-dependency", module: "application", file: "src/app.mjs" }] }; },
      }));
      assert.equal(previews, 1, "mini with architecture/fitness-model.json must run previewArchitectureBoundaries");
      assert.equal(refused.result, 2);
      assert.ok(refused.lines.join("\n").includes("ARCHITECTURE-BOUNDARY-PREVIEW-REFUSED"));
    } finally { rmSync(miniWithModel.root, { recursive: true, force: true }); }

    const miniBlock = planAuthorityFixture({ featureId: "c93-mini-block", planPath: "specs/c93-mini-block/prd.md", specPath: "specs/c93-mini-block/spec.md" });
    try {
      const specSha = sha256Hex(readFileSync(join(miniBlock.root, miniBlock.specPath)));
      const prdWithBlock = `<!-- po-language: en -->\n<!-- technical-spec-sha256: ${specSha} -->\n# PRD\n\`\`\`pipeline-architecture-design\n{"schema":"pipeline.architecture-design.v1"}\n\`\`\`\n`;
      writeFileSync(join(miniBlock.root, miniBlock.planPath), prdWithBlock, "utf8");
      const blockDeps = {
        ...miniBlock.deps,
        poGateAuthority: () => ({ ok: true, value: { schema: "pipeline.po-gate-authority.v2", humanFacing: "en", sourceSha256: "1".repeat(64), runtimeSha256: "2".repeat(64), receiptSha256: "3".repeat(64), repositoryFingerprint: "4".repeat(64), planPath: miniBlock.planPath, planSha256: sha256Hex(Buffer.from(prdWithBlock)), specPath: miniBlock.specPath, specSha256: specSha } }),
      };
      assert.equal(capturedStderr(() => run(["submit-plan", "--by", "coordinator", "--profile", "mini"], blockDeps)).result, 0);
      let previews = 0;
      const refused = capturedStderr(() => run(["present-plan", "--by", "coordinator"], {
        ...blockDeps,
        previewArchitectureBoundaries: () => { previews += 1; return { status: "design-invalid", code: "ARCHITECTURE-DESIGN-PACKAGE-INVALID" }; },
      }));
      assert.equal(previews, 1, "mini with pipeline-architecture-design block must run previewArchitectureBoundaries");
      assert.equal(refused.result, 2);
      assert.ok(refused.lines.join("\n").includes("ARCHITECTURE-DESIGN-INVALID-BEFORE-SIGNATURE"));
    } finally { rmSync(miniBlock.root, { recursive: true, force: true }); }
  }
}
console.log("C93-1 follow-up design-gate planning fitness and mini preview complete.");

// C93-W2-2B: persist mini-plan Ed25519 proof for audit bundles, clear miniPlanApproval on lifecycle resets,
// log reopen-design manifest rebind hint, and attach poCommand to inspect reopen-design action.
{
  const {
    buildMiniPlanApprovalRecord,
    observeMiniPlanApproval,
    reopenDesignManifestHint,
  } = await import("../lib/pipeline-state-plan-approval-core.mjs");
  const { collectAuditProofs } = await import("../lib/audit-proof-collection.mjs");
  const { renderPoTerminalCommand } = await import("../lib/copy-safe-command.mjs");
  const {
    cancelMixedPlanState,
    cancelSubmittedPlan,
    reopenPlanDesign,
    retireEnrollmentPlan,
    submitPlan,
  } = await import("../lib/plan-spec-state-v2.mjs");

  // 1. Mini-plan approval persists state.miniPlanApproval (preserving plan-approval.v8 keys) and is collected by collectAuditProofs.
  {
    const { root, deps } = awaitingApprovalFixture();
    try {
      const pair = generateKeyPairSync("ed25519");
      const pubPem = pair.publicKey.export({ type: "spki", format: "pem" });
      const pubSha = createHash("sha256").update(pubPem).digest("hex");
      mkdirSync(join(root, "project"), { recursive: true });
      writeFileSync(join(root, "project", "critical-human-proof.json"), `${JSON.stringify({
        schema: "pipeline.critical-human-proof-policy.v3",
        requiredKinds: ["push"],
        waivedKinds: [],
        trustAnchors: [{ keyReference: "mini-po-key", publicKeySha256: pubSha }],
      }, null, 2)}\n`);
      const sigDeps = {
        ...deps,
        readCriticalHumanProofPolicy: undefined,
        readHumanApprovalMode: () => ({ mode: "signature", source: "pipeline.user.yaml", key: "human_approval", scope: "global" }),
        observeOnboardingBootstrapPlanApproval: () => ({ status: "unavailable" }),
      };
      const presented = capturedStdout(() => run(["present-plan", "--by", "Presenter"], sigDeps));
      assert.equal(presented.result, 0, presented.lines.join("\n"));
      const requestRel = presented.lines.join("\n").match(/scratch\/mini-plan-approval-request-[a-f0-9]{64}\.json/u)[0];
      const requestObj = JSON.parse(readFileSync(join(root, requestRel), "utf8"));
      const proofRel = requestRel.replace("request-", "proof-");
      const proofPayload = {
        schema: "pipeline.po-approval-proof.v1",
        intentSha256: requestObj.intentSha256,
        keyReference: "mini-po-key",
        publicKey: pubPem,
        signatureBase64: sign(null, Buffer.from(requestObj.intentSha256, "utf8"), pair.privateKey).toString("base64"),
      };
      writeFileSync(join(root, proofRel), `${JSON.stringify(proofPayload, null, 2)}\n`);

      const currentState = JSON.parse(readFileSync(statePath(root), "utf8"));
      const miniObs = observeMiniPlanApproval({
        dir: root,
        submission: currentState.planSubmission,
        requestPath: requestRel,
        deps: sigDeps,
        signature: true,
      });
      assert.equal(miniObs.status, "verified");
      assert.deepEqual(miniObs.proof, proofPayload);
      const builtRecord = buildMiniPlanApprovalRecord({ mini: miniObs, by: "verified:mini-po-key", approvedAt: "2026-12-10T10:00:00.000Z" });
      assert.equal(builtRecord.schema, "pipeline.mini-plan-approval.v1");
      assert.equal(builtRecord.mode, "signature");
      assert.deepEqual(builtRecord.proof, proofPayload);

      const approved = capturedStdout(() => run(["approve-plan", "--mini-plan-approval-request", requestRel], sigDeps));
      assert.equal(approved.result, 0, approved.lines.join("\n"));
      const finalState = JSON.parse(readFileSync(statePath(root), "utf8"));
      assert.equal(finalState.planApproval.schema, "pipeline.plan-approval.v8");
      assert.equal(finalState.planApproval.designApproval, null);
      assert.equal(finalState.miniPlanApproval.schema, "pipeline.mini-plan-approval.v1");
      assert.equal(finalState.miniPlanApproval.mode, "signature");
      assert.equal(finalState.miniPlanApproval.approvedBy, "verified:mini-po-key");
      assert.equal(finalState.miniPlanApproval.requestPath, requestRel);
      assert.equal(finalState.miniPlanApproval.intentSha256, requestObj.intentSha256);
      assert.equal(finalState.miniPlanApproval.proofSha256, miniObs.proofSha256);
      assert.deepEqual(finalState.miniPlanApproval.proof, proofPayload);

      const collected = collectAuditProofs({ state: finalState });
      assert.deepEqual(collected.proofs.map((entry) => entry.kind), ["plan-approval"]);
      assert.deepEqual(collected.proofs[0].proof, proofPayload);

      // 2. reopen-design clears miniPlanApproval and prints manifest rebind hint when specs/<id>/lifecycle.json exists.
      const featureId = finalState.activeFeature.id;
      assert.equal(reopenDesignManifestHint(root, featureId), null);
      const noManifestReopen = capturedStdout(() => run(["reopen-design", "--by", "po-test"], sigDeps));
      assert.equal(noManifestReopen.result, 0, noManifestReopen.lines.join("\n"));
      assert.doesNotMatch(noManifestReopen.lines.join("\n"), /feature-package-rebind-mutable/u);
      const reopenedState = JSON.parse(readFileSync(statePath(root), "utf8"));
      assert.equal(reopenedState.miniPlanApproval, undefined, "reopen-design must clear miniPlanApproval");

      mkdirSync(join(root, "specs", featureId), { recursive: true });
      writeFileSync(join(root, "specs", featureId, "lifecycle.json"), "{}\n");
      const hint = reopenDesignManifestHint(root, featureId);
      assert.ok(typeof hint === "string" && hint.includes("feature-package-rebind-mutable"), hint);
      // Replay reopen-design with manifest present -> logs hint naming feature-package-rebind-mutable.
      const withManifestReopen = capturedStdout(() => run(["reopen-design", "--by", "po-test"], sigDeps));
      assert.equal(withManifestReopen.result, 0, withManifestReopen.lines.join("\n"));
      assert.match(withManifestReopen.lines.join("\n"), /feature-package-rebind-mutable/u);
    } finally { rmSync(root, { recursive: true, force: true }); }
  }

  // 3. Clearing miniPlanApproval across all transitions & CLI verbs (submitPlan, cancelSubmittedPlan, cancelMixedPlanState, retireEnrollmentPlan, close-feature, discard-feature, set-feature).
  {
    const { root, deps } = awaitingApprovalFixture();
    try {
      const baseState = JSON.parse(readFileSync(statePath(root), "utf8"));
      const withMini = {
        ...baseState,
        miniPlanApproval: { schema: "pipeline.mini-plan-approval.v1", mode: "signature", proof: { intentSha256: "1".repeat(64) } },
      };
      const cancelled = cancelSubmittedPlan({
        state: withMini,
        expectedStateSha256: sha256CanonicalJson(withMini),
        expectedSubmissionSha256: sha256CanonicalJson(withMini.planSubmission),
        by: "PO",
        at: "2026-12-10T10:05:00.000Z",
      });
      assert.equal(cancelled.ok, true, JSON.stringify(cancelled));
      assert.equal(cancelled.state.miniPlanApproval, undefined);

      // retireEnrollmentPlan
      const approvedForRetire = {
        schema: SCHEMA_ID,
        activeFeature: { id: "retire-mini", planPath: "specs/retire-mini/prd.md", phase: "implementation" },
        planApproved: true,
        planApproval: { approvedBy: "verified:po", approvedAt: "2026-12-10T10:00:00.000Z" },
        miniPlanApproval: { schema: "pipeline.mini-plan-approval.v1", mode: "signature", proof: { intentSha256: "2".repeat(64) } },
      };
      const retired = retireEnrollmentPlan({
        state: approvedForRetire,
        expectedStateSha256: sha256CanonicalJson(approvedForRetire),
        by: "PO",
        at: "2026-12-10T10:10:00.000Z",
      });
      assert.equal(retired.ok, true, JSON.stringify(retired));
      assert.equal(retired.state.miniPlanApproval, undefined);

      // submitPlan with retained invalidated approval + miniPlanApproval
      const authorityVal = deps.poGateAuthority().value;
      const submittedState = submitPlan({
        state: baseState,
        expectedStateSha256: sha256CanonicalJson(baseState),
        poGateAuthority: authorityVal,
        profile: "mini",
        profileSha256: baseState.planSubmission.profileSha256,
        by: "coordinator",
        at: "2026-12-10T10:00:00.000Z",
      });
      // Instead test submitPlan on a reopened state carrying miniPlanApproval
      const reopenedForSubmit = reopenPlanDesign({
        state: { ...baseState, miniPlanApproval: { schema: "pipeline.mini-plan-approval.v1" } },
        expectedStateSha256: sha256CanonicalJson({ ...baseState, miniPlanApproval: { schema: "pipeline.mini-plan-approval.v1" } }),
        by: "PO",
        at: "2026-12-10T10:01:00.000Z",
      });
      assert.equal(reopenedForSubmit.ok, true);
      assert.equal(reopenedForSubmit.state.miniPlanApproval, undefined);
      const resubmitted = submitPlan({
        state: { ...reopenedForSubmit.state, planApproval: { schema: "pipeline.plan-approval.v4", approvedBy: "PO", approvedAt: "2026-12-10T09:59:00.000Z", submissionSha256: sha256CanonicalJson(baseState.planSubmission), profileSha256: baseState.planSubmission.profileSha256, poGateAuthority: authorityVal, priorInvalidationSha256: null }, planInvalidation: { ...reopenedForSubmit.state.planInvalidation, invalidatedApprovalSha256: sha256CanonicalJson({ schema: "pipeline.plan-approval.v4", approvedBy: "PO", approvedAt: "2026-12-10T09:59:00.000Z", submissionSha256: sha256CanonicalJson(baseState.planSubmission), profileSha256: baseState.planSubmission.profileSha256, poGateAuthority: authorityVal, priorInvalidationSha256: null }) }, miniPlanApproval: { schema: "pipeline.mini-plan-approval.v1" } },
        expectedStateSha256: sha256CanonicalJson({ ...reopenedForSubmit.state, planApproval: { schema: "pipeline.plan-approval.v4", approvedBy: "PO", approvedAt: "2026-12-10T09:59:00.000Z", submissionSha256: sha256CanonicalJson(baseState.planSubmission), profileSha256: baseState.planSubmission.profileSha256, poGateAuthority: authorityVal, priorInvalidationSha256: null }, planInvalidation: { ...reopenedForSubmit.state.planInvalidation, invalidatedApprovalSha256: sha256CanonicalJson({ schema: "pipeline.plan-approval.v4", approvedBy: "PO", approvedAt: "2026-12-10T09:59:00.000Z", submissionSha256: sha256CanonicalJson(baseState.planSubmission), profileSha256: baseState.planSubmission.profileSha256, poGateAuthority: authorityVal, priorInvalidationSha256: null }) }, miniPlanApproval: { schema: "pipeline.mini-plan-approval.v1" } }),
        poGateAuthority: authorityVal,
        profile: "mini",
        profileSha256: baseState.planSubmission.profileSha256,
        by: "coordinator",
        at: "2026-12-10T10:02:00.000Z",
      });
      assert.equal(resubmitted.ok, true, JSON.stringify(resubmitted));
      assert.equal(resubmitted.state.miniPlanApproval, undefined);
      void submittedState;

      // cancelMixedPlanState
      const oldApproval = {
        schema: "pipeline.plan-approval.v4",
        approvedBy: "PO", approvedAt: "2026-12-10T09:00:00.000Z",
        submissionSha256: "a".repeat(64), profileSha256: "b".repeat(64),
        poGateAuthority: { ...authorityVal, planSha256: "c".repeat(64), specSha256: "d".repeat(64) },
        priorInvalidationSha256: null,
      };
      const mixedState = {
        ...baseState,
        planApproval: oldApproval,
        planInvalidation: {
          schema: "pipeline.plan-invalidation.v1",
          featureId: baseState.activeFeature.id,
          invalidatedSubmissionSha256: "e".repeat(64),
          invalidatedApprovalSha256: sha256CanonicalJson(oldApproval),
          invalidatedBy: "PO", invalidatedAt: "2026-12-10T09:30:00.000Z", reason: "reopen-design",
        },
        miniPlanApproval: { schema: "pipeline.mini-plan-approval.v1" },
      };
      const mixedCleared = cancelMixedPlanState({
        state: mixedState,
        expectedStateSha256: sha256CanonicalJson(mixedState),
        expectedSubmissionSha256: sha256CanonicalJson(mixedState.planSubmission),
        expectedApprovalSha256: sha256CanonicalJson(oldApproval),
        expectedInvalidationSha256: sha256CanonicalJson(mixedState.planInvalidation),
        by: "PO",
        at: "2026-12-10T10:03:00.000Z",
        reason: "Clean mixed mini state",
      });
      assert.equal(mixedCleared.ok, true, JSON.stringify(mixedCleared));
      assert.equal(mixedCleared.state.miniPlanApproval, undefined);
    } finally { rmSync(root, { recursive: true, force: true }); }

    // close-feature, discard-feature, set-feature clear miniPlanApproval
    for (const verb of ["close-feature", "discard-feature", "set-feature"]) {
      const fx = awaitingApprovalFixture();
      try {
        const st = JSON.parse(readFileSync(statePath(fx.root), "utf8"));
        delete st.continuity;
        st.miniPlanApproval = { schema: "pipeline.mini-plan-approval.v1", mode: "signature", proof: { intentSha256: "3".repeat(64) } };
        writeFileSync(statePath(fx.root), `${JSON.stringify(st, null, 2)}\n`);
        const args = verb === "close-feature"
          ? ["close-feature", "--by", "PO", "--architecture-impact", "no-architecture-impact"]
          : verb === "discard-feature"
            ? ["discard-feature", "--by", "PO", "--reason", "abandoned"]
            : ["set-feature", "--id", "next-mini", "--plan-path", st.activeFeature.planPath];
        const res = capturedStdout(() => run(args, verb === "close-feature" ? { ...fx.deps, allowLegacyClose: true } : fx.deps));
        assert.equal(res.result, 0, `${verb} failed: ${res.lines.join("\n")}`);
        const after = JSON.parse(readFileSync(statePath(fx.root), "utf8"));
        assert.equal(after.miniPlanApproval, undefined, `${verb} must clear miniPlanApproval`);
      } finally { rmSync(fx.root, { recursive: true, force: true }); }
    }
  }

  // 4. inspect reopen-design action includes poCommand via renderPoTerminalCommand while keeping boundedCopySafeCommand fields intact.
  {
    const featureId = "reopen-pocommand";
    const planPath = `specs/${featureId}/prd_${featureId}.md`;
    const specPath = `specs/${featureId}/spec.md`;
    const { root, deps } = planAuthorityFixture({ featureId, planPath, specPath });
    try {
      assert.equal(capturedStderr(() => run(["submit-plan", "--by", "coordinator", "--profile", "feature"], deps)).result, 0);
      writeFileSync(join(root, planPath), `${readFileSync(join(root, planPath), "utf8")}\nDrifted.\n`);
      const noOperator = capturedStdout(() => run(["inspect"], deps));
      assert.equal(noOperator.result, 0, noOperator.lines.join("\n"));
      const parsedNoOp = JSON.parse(noOperator.lines.join("\n"));
      assert.equal(parsedNoOp.lifecycle.code, "PLAN-LIFECYCLE-DIGEST-DRIFT");
      const action = parsedNoOp.nextAction.kind === "collect-input"
        ? parsedNoOp.nextAction.applyAction
        : parsedNoOp.nextAction;
      assert.equal(action.kind, "command");
      assert.equal(action.argv[1], "reopen-design");
      assert.ok(action.copyCommand, "boundedCopySafeCommand fields must stay intact");
      assert.equal(
        action.poCommand,
        renderPoTerminalCommand({
          label: "PO reopens design",
          executable: action.executable,
          argv: action.argv,
        }).text,
      );
    } finally { rmSync(root, { recursive: true, force: true }); }
  }
}
console.log("C93-W2-2B mini-proof persistence, reopen hint, and poCommand complete.");

// C97-5 (AC-264): close-feature, discard-feature, and submitPlan clear stale planPresentation,
// planApprovalBriefing, and planApprovalAttribution (plus selectedProfile/poGateAcknowledgement on discard).
{
  const { submitPlan } = await import("../lib/plan-spec-state-v2-transitions.mjs");
  for (const verb of ["close-feature", "discard-feature"]) {
    const fx = awaitingApprovalFixture();
    try {
      const st = JSON.parse(readFileSync(statePath(fx.root), "utf8"));
      delete st.continuity;
      st.planPresentation = { schema: "pipeline.plan-presentation.v1", presentedBy: "coordinator" };
      st.planApprovalBriefing = { schema: "pipeline.plan-approval-briefing.v1", featureId: st.activeFeature.id };
      st.planApprovalAttribution = { mode: "chat-attributed-unattested", kind: "plan", by: "PO" };
      st.selectedProfile = "feature";
      st.poGateAcknowledgement = { acknowledgedBy: "PO", acknowledgedAt: "2026-12-10T10:00:00.000Z" };
      writeFileSync(statePath(fx.root), `${JSON.stringify(st, null, 2)}\n`);
      const args = verb === "close-feature"
        ? ["close-feature", "--by", "PO", "--architecture-impact", "no-architecture-impact"]
        : ["discard-feature", "--by", "PO", "--reason", "abandoned"];
      const res = capturedStdout(() => run(args, verb === "close-feature" ? { ...fx.deps, allowLegacyClose: true } : fx.deps));
      assert.equal(res.result, 0, `${verb} failed: ${res.lines.join("\n")}`);
      const after = JSON.parse(readFileSync(statePath(fx.root), "utf8"));
      for (const field of ["planPresentation", "planApprovalBriefing", "planApprovalAttribution", "selectedProfile", "poGateAcknowledgement"]) {
        assert.equal(after[field], undefined, `${verb} must clear ${field}`);
      }
    } finally { rmSync(fx.root, { recursive: true, force: true }); }
  }

  // submitPlan and submit-plan CLI defensively clear stale fields even when planApproval is absent (post-close legacy state).
  const featureId = "c97-5-submit";
  const fx = planAuthorityFixture({ featureId, planPath: `specs/${featureId}/prd_${featureId}.md`, specPath: `specs/${featureId}/spec.md` });
  try {
    const st = JSON.parse(readFileSync(statePath(fx.root), "utf8"));
    assert.equal(st.planApproval, undefined);
    const withStale = {
      ...st,
      planPresentation: { schema: "pipeline.plan-presentation.v1", presentedBy: "old-coordinator" },
      planApprovalBriefing: { schema: "pipeline.plan-approval-briefing.v1", featureId: "old-feature", stale: true },
      planApprovalAttribution: { mode: "chat-attributed-unattested", kind: "plan", by: "OldPO" },
    };
    const direct = submitPlan({
      state: withStale,
      expectedStateSha256: sha256CanonicalJson(withStale),
      poGateAuthority: fx.deps.poGateAuthority().value,
      profile: "feature",
      profileSha256: "a".repeat(64),
      by: "coordinator",
      at: "2026-12-12T00:00:00.000Z",
    });
    assert.equal(direct.ok, true, JSON.stringify(direct));
    assert.equal(direct.state.planPresentation, undefined, "submitPlan must clear stale planPresentation without retainedApproval");
    assert.equal(direct.state.planApprovalBriefing, undefined, "submitPlan must clear stale planApprovalBriefing without retainedApproval");
    assert.equal(direct.state.planApprovalAttribution, undefined, "submitPlan must clear stale planApprovalAttribution without retainedApproval");

    writeFileSync(statePath(fx.root), `${JSON.stringify(withStale, null, 2)}\n`);
    const cli = capturedStdout(() => run(["submit-plan", "--by", "coordinator", "--profile", "feature"], fx.deps));
    assert.equal(cli.result, 0, cli.lines.join("\n"));
    const afterCli = JSON.parse(readFileSync(statePath(fx.root), "utf8"));
    assert.equal(afterCli.planPresentation, undefined, "submit-plan CLI must clear stale planPresentation");
    assert.equal(afterCli.planApprovalAttribution, undefined, "submit-plan CLI must clear stale planApprovalAttribution");
    assert.equal(afterCli.planApprovalBriefing?.stale, undefined, "submit-plan CLI must not retain stale planApprovalBriefing");
    assert.equal(afterCli.planApprovalBriefing?.scope?.featureId, featureId);
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
}
console.log("C97-5 stale plan field cleanup complete.");

// C99-C (AC-264): syncPublicCurrentState strips orphaned closed-feature promotion metadata lines while preserving active-feature lines and unrelated prose.
{
  const { syncPublicCurrentState } = await import("./pipeline-state.mjs");
  const dir = mkdtempSync(join(tmpdir(), "c99c-handover-strip-"));
  try {
    mkdirSync(join(dir, "docs"), { recursive: true });
    mkdirSync(join(dir, "specs/old-feat"), { recursive: true });
    mkdirSync(join(dir, "specs/active-feat"), { recursive: true });
    writeFileSync(join(dir, "specs/old-feat/lifecycle.json"), `${JSON.stringify({ candidate: { commit: "a".repeat(40), tree: "b".repeat(40) }, artifacts: [] })}\n`);
    writeFileSync(join(dir, "docs/state.md"), [
      "# State",
      "",
      "## Current state",
      "",
      "**Last updated:** 2026-12-01",
      "**Lifecycle phase:** feature `old-feat` · phase `implementation`",
      "",
      "Feature `old-feat` is active in implementation (PO profile: `feature`).",
      "PRD: `specs/old-feat/prd_old-feat.md`",
      "Technical specification: `specs/old-feat/spec.md`",
      "Design input this package was promoted from: `specs/old-feat/design-input.md`",
      "PRD: `specs/other-closed/prd.md`",
      "PRD: `specs/active-feat/prd_active-feat.md`",
      "Technical specification: `specs/active-feat/spec.md`",
      "Design input this package was promoted from: `specs/active-feat/design-input.md`",
      "Unrelated project prose mentioning specs/old-feat/notes.md stays intact.",
      "",
      "## Decisions",
      "",
      "Keep this.",
      "",
    ].join("\n"), "utf8");

    const activeState = {
      schema: "pipeline.state.v0",
      activeFeature: { id: "active-feat", phase: "design" },
      closedFeatures: [{ id: "old-feat", closedBy: "PO" }, { id: "other-closed", closedBy: "PO" }],
    };
    assert.equal(syncPublicCurrentState(dir, activeState, "docs/state.md", "2026-12-12T10:00:00.000Z"), "updated");
    const afterActive = readFileSync(join(dir, "docs/state.md"), "utf8");
    assert.doesNotMatch(afterActive, /specs\/old-feat\/prd_old-feat\.md/u);
    assert.doesNotMatch(afterActive, /specs\/old-feat\/spec\.md/u);
    assert.doesNotMatch(afterActive, /specs\/old-feat\/design-input\.md/u);
    assert.doesNotMatch(afterActive, /specs\/other-closed\/prd\.md/u);
    assert.match(afterActive, /PRD: `specs\/active-feat\/prd_active-feat\.md`/u);
    assert.match(afterActive, /Technical specification: `specs\/active-feat\/spec\.md`/u);
    assert.match(afterActive, /Design input this package was promoted from: `specs\/active-feat\/design-input\.md`/u);
    assert.match(afterActive, /Unrelated project prose mentioning specs\/old-feat\/notes\.md stays intact\./u);

    const closedState = {
      schema: "pipeline.state.v0",
      closedFeatures: [{ id: "old-feat", closedBy: "PO" }, { id: "active-feat", closedBy: "PO" }],
    };
    assert.equal(syncPublicCurrentState(dir, closedState, "docs/state.md", "2026-12-12T11:00:00.000Z"), "updated");
    const afterClosed = readFileSync(join(dir, "docs/state.md"), "utf8");
    assert.doesNotMatch(afterClosed, /specs\/active-feat\/prd_active-feat\.md/u);
    assert.doesNotMatch(afterClosed, /specs\/active-feat\/spec\.md/u);
    assert.doesNotMatch(afterClosed, /specs\/active-feat\/design-input\.md/u);
    assert.match(afterClosed, /Unrelated project prose mentioning specs\/old-feat\/notes\.md stays intact\./u);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
console.log("C99-C handover closed-feature promotion-line cleanup complete.");
