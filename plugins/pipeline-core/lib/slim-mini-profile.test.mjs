// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { evaluatePreToolUse } from "../hooks/guard-el01-tripwire.mjs";
import { createGovernanceScopeController } from "./governance-scope.mjs";
import { CURRENT_APPROVAL_SCHEMA, PLAN_SUBMISSION_SCHEMA, sha256CanonicalJson } from "./plan-spec-state-v2.mjs";
import { STAGE0_EXCEEDS_BOUND_FINDING_CODE, stage0CommitFindings } from "./stage0-commit-footprint.mjs";
import { verifyCommit, gitDeps, VERDICT } from "./dispatch-authorship-verify-core.mjs";
import { CRITIC_REQUIRED_SCHEMA, CRITIC_SKIP_SCHEMA, CRITIC_TRIGGER_INPUT_SCHEMA, evaluateMiniLowRiskCriticSkip } from "./critic-skip-decision.mjs";
import { evaluateReviewAdmission } from "./review-admission-read.mjs";
import { assessMiniCloseCriticEligibility, resolvePublicationReviewRequirement } from "./publication-review-requirement.mjs";
import { formatProfileComparison } from "./profile-comparison.mjs";
import { initialGreenfieldAgentEntryTarget, initialGreenfieldDecisionRecordTargets, initialGreenfieldMapTargets } from "./architecture-map-scaffold.mjs";
import { PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER, PO_GATE_PRD_LANGUAGE_MARKER, createPoGateProfileReceipt, derivePoGateRepositoryFingerprint, poGateProfileReceiptPath, serializePoGateProfileReceipt } from "./po-gate-authority.mjs";
import { LEGACY_CALIBRATION, NEUTRAL_CALIBRATION, NEUTRAL_MANIFEST } from "./project-authority.mjs";
import { applyOnboardingBootstrapBind, applyOnboardingIntakeCapture, applyOnboardingIntakeConsent, applyOnboardingIntakeDesignQuestions, applyOnboardingIntakeGenerate, applyOnboardingIntakeSpecMarker, observeBootstrapBindAcknowledgement, planOnboardingBootstrapBind, planOnboardingIntakeGenerate, planOnboardingIntakeSpecMarker } from "./onboarding-continuity.mjs";
import { consumeRuntimeReadback, issueLaunchTicket, readRestartBarrier } from "./codex-onboarding-runtime.mjs";
import { applyProjectOnboardingLifecycleV4, applyProjectOnboardingV3, inspectProjectOnboardingV3, planProjectOnboardingLifecycleV4, planProjectOnboardingV3 } from "./project-onboarding-v3.mjs";
import { main as runOnboardingCli } from "../scripts/project-onboarding-v3.mjs";
import { run as runPipelineState } from "../scripts/pipeline-state.mjs";
import { recordToolDeferral } from "./toolchain-deferrals.mjs";
import { finishFeature } from "../scripts/finish-feature.mjs";
import { chosenUnmaterializedAdrDrafts, detectOpenAdrDrafts, isClosedMiniLowRiskClose } from "../scripts/finish-feature-support.mjs";
import { runDesignSizeBudget } from "../scripts/design-size-budget.mjs";
import { main as runCreateAdr } from "../scripts/create-adr.mjs";
import { main as runBindAdr } from "../scripts/bind-adr-proposals.mjs";
import * as criticSkipRange from "./critic-skip-coverage-range.mjs";
import { normalizeCoordinatorOnly, packetContext } from "./critic-packet-preflight-read.mjs";
import { deriveCriticExportView } from "./critic-export-policy.mjs";
import { preflightCriticDispatchWithAdmitRequest, parseCriticDispatchPreflightArgs } from "../scripts/critic-dispatch-preflight.mjs";
import { registerFeaturePackage, addCriticDiagnosticEvidence } from "./feature-package-registration.mjs";
import { produceCriticDiagnostic } from "./critic-diagnostic-producer.mjs";
import * as onboardingContinuity from "./onboarding-continuity.mjs";
import * as planApprovalCore from "./pipeline-state-plan-approval-core.mjs";
import { continuityCompanionContextScope } from "./onboarding-continuity-c34-2.mjs";
import { createSessionAuthorityParticipantPorts } from "./session-authority-observers.mjs";
import { initializeSessionAuthorityRegistry } from "./session-authority-registry.mjs";
import { nativeContractFixtureParent } from "./test-item-approved-course-fixture.mjs";
import { inspectSignedDescriptorCustodyRepository } from "./worktree-lifecycle.mjs";
const CLONE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../.."), CLOSE_COORDINATOR = resolve(CLONE_ROOT, "plugins/pipeline-core/scripts/close-coordinator.mjs");
const hash = (b) => createHash("sha256").update(b).digest("hex"), writeJson = (p, o) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, `${JSON.stringify(o, null, 2)}\n`); }, writeText = (p, t) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, t); }, gitCommit = (cwd, msg) => { execFileSync("git", ["add", "."], { cwd }); execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", msg], { cwd }); };

function makeGovernedRepo(prefix, { profile = "mini", planApproved = true, phase = "implementation" } = {}) {
  const dir = mkdtempSync(join(tmpdir(), `slim-mini-${prefix}-`));
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
  const scope = createGovernanceScopeController({ hostStateRoot: join(dir, ".git", "fixture-hoststate") });
  const plan = scope.planDecision({ rootDir: dir, decision: "enroll", by: "test" });
  scope.applyDecision(plan, { activate: true, planSha256: plan.planSha256 });
  const planPath = "specs/mini-feat/prd_mini.md", specPath = "specs/mini-feat/spec.md";
  const prdBytes = Buffer.from("<!-- po-language: en -->\n# PRD\n");
  const specBytes = Buffer.from("# Spec\n\n| Field | Value |\n| --- | --- |\n| Risk class | low |\n");
  const resultBytes = Buffer.from("# Result\n");
  const closeEvBytes = Buffer.from("verified close\n");
  writeText(join(dir, planPath), prdBytes.toString("utf8")); writeText(join(dir, specPath), specBytes.toString("utf8")); writeText(join(dir, "specs/mini-feat/result.md"), resultBytes.toString("utf8")); writeText(join(dir, "specs/mini-feat/close-evidence.txt"), closeEvBytes.toString("utf8"));
  const planSha256 = hash(prdBytes), specSha256 = hash(specBytes), resultSha256 = hash(resultBytes), profileSha256 = "a".repeat(64);
  writeJson(join(dir, "specs/mini-feat/close-req.json"), { schema: "pipeline.continuity-close.v0", featureId: "mini-feat", expectedRevision: 1, result: { path: "specs/mini-feat/result.md", sha256: resultSha256 }, closeEvidence: { path: "specs/mini-feat/close-evidence.txt", sha256: hash(closeEvBytes) } });
  const submission = { schema: PLAN_SUBMISSION_SCHEMA, featureId: "mini-feat", planPath, planSha256, specPath, specSha256, profile, profileSha256, submittedBy: "PO", submittedAt: "2026-12-06T00:00:00.000Z" };
  const poGateAuthority = { schema: "pipeline.po-gate-authority.v2", humanFacing: "en", sourceSha256: "b".repeat(64), runtimeSha256: "c".repeat(64), receiptSha256: "d".repeat(64), repositoryFingerprint: "e".repeat(64), planPath, planSha256, specPath, specSha256 };
  const state = { schema: "pipeline.state.v0", activeFeature: { id: "mini-feat", planPath, phase }, planApproved, planSubmission: submission, ...(planApproved ? { planApproval: { schema: CURRENT_APPROVAL_SCHEMA, approvedBy: "PO", approvedAt: "2026-12-06T00:01:00.000Z", submissionSha256: sha256CanonicalJson(submission), profileSha256, poGateAuthority, priorInvalidationSha256: null, designApprovalBinding: null, designApproval: null } } : {}), continuity: { schema: "pipeline.continuity.v0", revision: 1, featureId: "mini-feat", authority: { prd: { path: planPath, sha256: planSha256 }, spec: { path: specPath, sha256: specSha256 }, result: { path: "specs/mini-feat/result.md", sha256: resultSha256 } }, queueHead: { nextAction: "close", dispatch: null }, blocker: null, decisionTxn: null } };
  writeJson(join(dir, "project", "pipeline-state.json"), state); writeJson(join(dir, "project", "pipeline.json"), { schema: "pipeline.project.v1", project: "fixture", handover: "docs/state.md", verify: "node --test" }); gitCommit(dir, "chore(test): fixture"); return { dir, state, poGateAuthority };
}

test("M1: approved mini in implementation exempts Stage-0 footprint, EL-01 tripwire, and authorship cap while feature stays bounded", async () => {
  const miniRepo = makeGovernedRepo("m1-mini", { profile: "mini" }), featRepo = makeGovernedRepo("m1-feat", { profile: "feature" });
  try {
    const bigNumstat = ["30\t0\tsrc/a.mjs", "30\t0\tsrc/b.mjs", "30\t0\tsrc/c.mjs", "30\t0\tsrc/d.mjs", "30\t0\tsrc/e.mjs"].join("\0") + "\0";
    assert.deepEqual((await stage0CommitFindings({ numstat: bigNumstat, projectDir: miniRepo.dir, devPlanGateVerdictFn: () => ({ verdict: "allow" }) })).findings, []);
    assert.equal((await stage0CommitFindings({ numstat: bigNumstat, projectDir: featRepo.dir, devPlanGateVerdictFn: () => ({ verdict: "allow" }) })).findings[0]?.code, STAGE0_EXCEEDS_BOUND_FINDING_CODE);
    const bigContent = Array.from({ length: 120 }, (_, i) => `export const v${i} = ${i};`).join("\n");
    assert.equal(evaluatePreToolUse({ tool_name: "Write", tool_input: { file_path: "src/large.mjs", content: bigContent } }, { env: { ...process.env, CLAUDE_PROJECT_DIR: miniRepo.dir }, cwd: miniRepo.dir }).exitCode, 0);
    const featHook = evaluatePreToolUse({ tool_name: "Write", tool_input: { file_path: "src/large.mjs", content: bigContent } }, { env: { ...process.env, CLAUDE_PROJECT_DIR: featRepo.dir }, cwd: featRepo.dir });
    assert.equal(featHook.exitCode, 2);
    assert.match(featHook.stderr, /GUARD-EL01-STAGE0-EXCEEDED/u);
    for (let i = 1; i <= 12; i += 1) { writeText(join(miniRepo.dir, `src/f${i}.mjs`), `export const f${i} = ${i};\n`); writeText(join(featRepo.dir, `src/f${i}.mjs`), `export const f${i} = ${i};\n`); }
    gitCommit(miniRepo.dir, "feat(mini): many files\n\nDispatch: stage-0 (elephant)\nAI-Assisted: true");
    assert.equal(verifyCommit(execFileSync("git", ["rev-parse", "HEAD"], { cwd: miniRepo.dir, encoding: "utf8" }).trim(), gitDeps({ repoRoot: miniRepo.dir })).verdict, VERDICT.pass);
    gitCommit(featRepo.dir, "feat(feat): many files\n\nDispatch: stage-0 (elephant)\nAI-Assisted: true");
    assert.equal(verifyCommit(execFileSync("git", ["rev-parse", "HEAD"], { cwd: featRepo.dir, encoding: "utf8" }).trim(), gitDeps({ repoRoot: featRepo.dir })).classification, "elephant-direct-oversized");
  } finally { rmSync(miniRepo.dir, { recursive: true, force: true }); rmSync(featRepo.dir, { recursive: true, force: true }); }
});

test("M2: evaluateMiniLowRiskCriticSkip and close gates admit low-risk mini without Critic and enforce Critic on critical surfaces", () => {
  const lowRisk = evaluateMiniLowRiskCriticSkip({ profile: "mini", changedPaths: ["src/widget.mjs", "src/widget.test.mjs", "README.md"], criticalZonesTouched: false });
  assert.equal(lowRisk.skip, true);
  assert.equal(lowRisk.criticStatus, "skipped-mini-low-risk");
  for (const p of ["architecture/map/index.md", "plugins/pipeline-core/hooks/guard-el01-tripwire.mjs", "src/auth/session.mjs"]) assert.equal(evaluateMiniLowRiskCriticSkip({ profile: "mini", changedPaths: [p], criticalZonesTouched: false }).skip, false);
  assert.equal(evaluateMiniLowRiskCriticSkip({ profile: "mini", changedPaths: ["src/widget.mjs"], criticalZonesTouched: true }).skip, false);
  assert.equal(evaluateMiniLowRiskCriticSkip({ profile: "feature", changedPaths: ["src/widget.mjs"], criticalZonesTouched: false }).skip, false);
  const lowRepo = makeGovernedRepo("m2-low", { profile: "mini" }), secRepo = makeGovernedRepo("m2-sec", { profile: "mini" });
  try {
    writeText(join(lowRepo.dir, "src/widget.mjs"), "export const w = 1;\n"); gitCommit(lowRepo.dir, "feat(mini): low risk widget");
    assert.equal(resolvePublicationReviewRequirement(lowRepo.state, { rootDir: lowRepo.dir, changedPaths: ["src/widget.mjs"] }).required, false);
    assert.equal(resolvePublicationReviewRequirement(secRepo.state, { rootDir: secRepo.dir, changedPaths: ["src/auth/token.mjs"] }).required, true);
    const runCoord = (cwd, args) => { const r = spawnSync(process.execPath, [CLOSE_COORDINATOR, ...args], { cwd, encoding: "utf8" }); return { status: r.status, json: JSON.parse((r.stdout || "{}").trim().split("\n").pop()) }; };
    const prepCoord = (cwd, lc) => {
      const s = runCoord(cwd, ["plan-start", "--root", cwd, "--lifecycle", lc, "--actor", "PO", "--close-intent", "durable-stop"]);
      runCoord(cwd, ["apply-start", "--root", cwd, "--lifecycle", lc, "--actor", "PO", "--close-intent", "durable-stop", "--plan-sha256", s.json.planSha256, "--activate"]);
      const c = runCoord(cwd, ["plan-transition", "--root", cwd, "--lifecycle", lc, "--actor", "PO", "--phase", "checkpointed"]);
      runCoord(cwd, ["apply-transition", "--root", cwd, "--lifecycle", lc, "--actor", "PO", "--phase", "checkpointed", "--plan-sha256", c.json.planSha256, "--activate"]);
      return runCoord(cwd, ["plan-transition", "--root", cwd, "--lifecycle", lc, "--actor", "PO", "--phase", "feature-close-prepared", "--architecture-impact", "no-architecture-impact", "--continuity-close-request", "specs/mini-feat/close-req.json"]);
    };
    const prepLow = prepCoord(lowRepo.dir, "mini-low");
    assert.equal(prepLow.status, 0, JSON.stringify(prepLow.json));
    assert.equal(prepLow.json.criticStatus, "skipped-mini-low-risk");
    assert.throws(() => finishFeature({ rootDir: lowRepo.dir, by: "PO", architectureImpact: "no-architecture-impact" }, { criticalZonesTouched: true }), (err) => err.code === "FINISH-AUDIT-REQUEST");
    const closedMock = finishFeature({ rootDir: lowRepo.dir, by: "PO", architectureImpact: "no-architecture-impact", continuityCloseRequest: "specs/mini-feat/close-req.json" }, {
      runCommand: (exe, argv) => {
        if (argv[1] === "plan-start" || argv[1] === "plan-transition") return { status: 0, stdout: JSON.stringify({ planSha256: "f".repeat(64), nextAction: { executable: exe, argv: [argv[0], argv[1] === "plan-start" ? "apply-start" : "apply-transition", ...argv.slice(2), "--plan-sha256", "f".repeat(64), "--activate"] } }), stderr: "" };
        if (argv[1] === "apply-start") return { status: 0, stdout: JSON.stringify({ status: "applied" }), stderr: "" };
        if (argv[1] === "apply-transition") return { status: 0, stdout: JSON.stringify({ status: "applied", stateSha256: "e".repeat(64), nextAction: { executable: process.execPath, argv: [resolve(CLONE_ROOT, "plugins/pipeline-core/scripts/pipeline-state.mjs"), "close-feature", "--by", "PO", "--architecture-impact", "no-architecture-impact", "--coordinator-lifecycle", argv[argv.indexOf("--lifecycle") + 1], "--coordinator-sha256", "e".repeat(64), "--continuity-close-request", "specs/mini-feat/close-req.json"] } }), stderr: "" };
        return { status: 0, stdout: "closed", stderr: "" };
      },
    });
    assert.equal(closedMock.status, "closed");
    assert.equal(closedMock.criticStatus, "skipped-mini-low-risk");
    writeText(join(secRepo.dir, "src/auth/token.mjs"), "export const t = 1;\n"); gitCommit(secRepo.dir, "feat(mini): touch auth");
    const prepSec = prepCoord(secRepo.dir, "mini-sec");
    assert.equal(prepSec.status, 2);
    assert.equal(prepSec.json.code, "CLOSE-QUALIFICATION-REQUIRED");
  } finally { rmSync(lowRepo.dir, { recursive: true, force: true }); rmSync(secRepo.dir, { recursive: true, force: true }); }
});

test("M5: formatProfileComparison renders de/en summaries and docs wire the concrete profile differences", () => {
  const en = formatProfileComparison({ language: "en" }), de = formatProfileComparison({ language: "de" });
  for (const [text, re] of [[en, /mini/u], [en, /feature/u], [en, /epic/u], [en, /no line\/file cap/iu], [en, /Verify/iu], [en, /security[- ]scan/iu], [de, /mini/u], [de, /feature/u], [de, /epic/u], [de, /ohne Zeilen-?\/?Dateigrenze/iu], [de, /Verify/iu], [de, /Security-Scan/iu]]) assert.match(text, re);
  assert.match(readFileSync(resolve(CLONE_ROOT, "plugins/pipeline-core/skills/pipeline-start/references/kickoff-design.md"), "utf8"), /formatProfileComparison|no line\/file cap/iu);
  assert.match(readFileSync(resolve(CLONE_ROOT, "docs/onboarding-recovery.md"), "utf8"), /mini.*feature.*epic/su);
});

function createTestSigner(keyReference = "po-key") {
  const pair = generateKeyPairSync("ed25519");
  const pubPem = pair.publicKey.export({ type: "spki", format: "pem" });
  const pubSha = createHash("sha256").update(pubPem).digest("hex");
  return { keyReference, pair, pubPem, pubSha };
}

function signMiniPlanRequest(dir, presentedOut, signer) {
  const match = presentedOut.match(/scratch\/mini-plan-approval-request-[a-f0-9]{64}\.json/u);
  assert.ok(match, `present-plan must emit mini-plan request path: ${presentedOut}`);
  const requestRel = match[0];
  const requestObj = JSON.parse(readFileSync(join(dir, requestRel), "utf8"));
  const proofRel = requestRel.replace("request-", "proof-");
  const signatureBase64 = sign(null, Buffer.from(requestObj.intentSha256, "utf8"), signer.pair.privateKey).toString("base64");
  writeJson(join(dir, proofRel), {
    schema: "pipeline.po-approval-proof.v1",
    intentSha256: requestObj.intentSha256,
    keyReference: signer.keyReference,
    publicKey: signer.pubPem,
    signatureBase64,
  });
  return requestRel;
}

test("M3-A + M4: mini uses single-turn Ed25519 design approval in signature mode (refusing --by) while keeping chat mode intact", () => {
  const repo = makeGovernedRepo("m3a-mini-sig", { profile: "mini", planApproved: false, phase: "design" });
  try {
    const signer = createTestSigner("mini-po-key");
    writeJson(join(repo.dir, "project", "critical-human-proof.json"), {
      schema: "pipeline.critical-human-proof-policy.v3",
      requiredKinds: ["push"],
      waivedKinds: [],
      trustAnchors: [{ keyReference: signer.keyReference, publicKeySha256: signer.pubSha }],
    });
    const profileObj = { schema: "pipeline.po-gate-profile.v1", humanFacing: "en" }, stateFile = join(repo.dir, "project", "pipeline-state.json");
    const st = JSON.parse(readFileSync(stateFile, "utf8"));
    delete st.continuity; st.planSubmission.profileSha256 = sha256CanonicalJson(profileObj);
    st.planPresentation = { schema: "pipeline.plan-presentation.v1", submissionSha256: sha256CanonicalJson(st.planSubmission), presentedBy: "Presenter", presentedAt: "2026-12-06T00:00:30.000Z" };
    writeJson(stateFile, st);
    const sigDeps = { dir: repo.dir, now: () => "2026-12-06T00:05:00.000Z", poGateProfile: () => ({ ok: true, value: profileObj }), poGateAuthority: () => ({ ok: true, value: repo.poGateAuthority }), readHumanApprovalMode: () => ({ mode: "signature", source: "pipeline.user.yaml", key: "human_approval", scope: "global" }), observeOnboardingBootstrapPlanApproval: () => ({ status: "unavailable" }) };
    const capture = (fn) => { const o = [], l = console.log, e = console.error; console.log = (...a) => o.push(a.join(" ")); console.error = (...a) => o.push(a.join(" ")); try { return { code: fn(), out: o.join("\n") }; } finally { console.log = l; console.error = e; } };
    const presented = capture(() => runPipelineState(["present-plan", "--by", "Presenter"], sigDeps));
    assert.equal(presented.code, 0, presented.out);
    assert.match(presented.out, /Purpose:/u);
    assert.match(presented.out, /sign-intent/u);
    assert.doesNotMatch(presented.out, /mini profile uses chat start/u);
    const nextAction = JSON.parse(capture(() => runPipelineState(["inspect"], sigDeps)).out).nextAction;
    const unwrappedPosix = (nextAction.commands?.posix ?? "").replace(/'\nCMD=\$\{CMD\}'/gu, "");
    assert.equal(nextAction.kind, "collect-input");
    assert.equal(nextAction.applyAction, undefined);
    assert.match(nextAction.proofPath ?? "", /^scratch\/mini-plan-approval-proof-[a-f0-9]{64}\.json$/u);
    assert.match(unwrappedPosix, /sign-intent/u);
    assert.match(unwrappedPosix, /mini-plan-approval-request-[a-f0-9]{64}\.json/u);
    assert.equal(capture(() => runPipelineState(["approve-plan", "--by", "PO-Chat"], sigDeps)).code, 2);
    const requestRel = signMiniPlanRequest(repo.dir, presented.out, signer);
    assert.equal(capture(() => runPipelineState(["approve-plan", "--mini-plan-approval-request", requestRel], sigDeps)).code, 0);
    const afterSig = JSON.parse(readFileSync(stateFile, "utf8"));
    assert.equal(afterSig.planApproved, true); assert.equal(afterSig.planApproval.approvedBy, "verified:mini-po-key");

    const chatDeps = { ...sigDeps, readHumanApprovalMode: () => ({ mode: "chat", source: "pipeline.user.yaml", key: "human_approval", scope: "global" }) };
    const chatState = JSON.parse(readFileSync(stateFile, "utf8")); chatState.planApproved = false; delete chatState.planApproval; delete chatState.planApprovalAttribution;
    writeJson(stateFile, chatState);
    assert.equal(capture(() => runPipelineState(["approve-plan", "--by", "PO-Chat"], chatDeps)).code, 0);
    const afterChat = JSON.parse(readFileSync(stateFile, "utf8"));
    assert.equal(afterChat.planApproved, true); assert.equal(afterChat.planApproval.approvedBy, "PO-Chat"); assert.equal(afterChat.planApprovalAttribution?.mode, "chat-attributed-unattested");

    const featState = JSON.parse(readFileSync(stateFile, "utf8")); featState.bootstrapAcknowledgementRequired = false; featState.planApproved = false; delete featState.planApproval; delete featState.planApprovalAttribution; featState.planSubmission.profile = "feature"; featState.planPresentation.submissionSha256 = sha256CanonicalJson(featState.planSubmission);
    writeJson(stateFile, featState); assert.equal(capture(() => runPipelineState(["approve-plan", "--by", "PO-Chat"], sigDeps)).code, 2);
  } finally { rmSync(repo.dir, { recursive: true, force: true }); }
});

function captureState(fn) {
  const out = [], log = console.log, err = console.error;
  console.log = (...a) => out.push(a.join(" "));
  console.error = (...a) => out.push(a.join(" "));
  try { return { code: fn(), out: out.join("\n") }; } finally { console.log = log; console.error = err; }
}

function setPhaseWithVerifyCommand(rootDir, verifyCommand, now) {
  const fixtureHome = mkdtempSync(join(tmpdir(), "slim-mini-deferral-home-"));
  const originalHome = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  for (const tool of ["gitleaks", "osv-scanner", "semgrep"]) recordToolDeferral(tool, "later", { homedirFn: () => fixtureHome });
  process.env.HOME = fixtureHome;
  process.env.USERPROFILE = fixtureHome;
  try {
    return captureState(() => runPipelineState(["set-phase", "--phase", "implementation", "--verify-command", verifyCommand], { dir: rootDir, now }));
  } finally {
    for (const [name, value] of Object.entries(originalHome)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    rmSync(fixtureHome, { recursive: true, force: true });
  }
}

function greenfieldMiniDesignBlock(planPath) {
  return JSON.stringify({
    schema: "pipeline.architecture-design.v1",
    repositoryKind: "greenfield",
    disposition: {
      decision: "approved-scoped",
      scope: [planPath, "specs/", "architecture/", "src/", "tests/"],
      rationale: "Greenfield mini application architecture.",
    },
    modules: [{
      id: "app",
      responsibility: "Core application module",
      nonResponsibilities: ["External tooling"],
      ownedPaths: ["src/**", "tests/**"],
      publicContracts: ["src/index.mjs"],
      allowedDependencies: [],
      authorityEffects: [],
      verificationEntryPoints: ["tests/app.test.mjs"],
      adrReferences: [],
    }],
    implementationSurface: ["src/index.mjs"],
    fitnessModel: {
      schema: "pipeline.fitness-model.v1",
      profileId: "mini-greenfield",
      revision: 1,
      allowedBoundaryCrossings: [],
      antiFragmentationPolicy: { decision: "bounded" },
    },
  }, null, 2);
}

function seedGreenfieldMiniGitRepo(prefix, { includeHandover = true, signer = createTestSigner("po-key"), omitHumanApprovalGate = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), `c81-gf-${prefix}-`));
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: dir });
  execFileSync("git", ["config", "user.email", "test@example.invalid"], { cwd: dir });
  writeText(join(dir, ".gitignore"), "scratch/\nproject/pipeline-state.json\n.claude/pipeline-state.json\n");
  const scope = createGovernanceScopeController();
  const plan = scope.planDecision({ rootDir: dir, decision: "enroll", by: "test" });
  scope.applyDecision(plan, { activate: true, planSha256: plan.planSha256 });
  const userYaml = omitHumanApprovalGate
    ? "schema: pipeline.user.v1\nlanguage:\n  human_facing: en\n  agent_facing: en\n"
    : "schema: pipeline.user.v1\nlanguage:\n  human_facing: en\n  agent_facing: en\ngates:\n  human_approval: signature\n";
  const runtimeYaml = "schema: pipeline.manifest.v0\nlanguage:\n  human_facing: en\n";
  writeText(join(dir, "pipeline.user.yaml"), userYaml);
  writeText(join(dir, ".claude/pipeline.yaml"), runtimeYaml);
  writeText(join(dir, NEUTRAL_MANIFEST), runtimeYaml);
  const baseCal = { schema: "pipeline.project.v1", project: "fixture", handover: "docs/state.md", verify: null };
  writeJson(join(dir, NEUTRAL_CALIBRATION), baseCal);
  writeJson(join(dir, LEGACY_CALIBRATION), baseCal);
  writeJson(join(dir, "project/critical-human-proof.json"), { schema: "pipeline.critical-human-proof-policy.v3", requiredKinds: ["push"], waivedKinds: [], trustAnchors: [{ keyReference: signer.keyReference, publicKeySha256: signer.pubSha }] });
  for (const target of initialGreenfieldMapTargets("fresh")) writeText(join(dir, target.path), target.bytes);
  const agentEntry = initialGreenfieldAgentEntryTarget("fresh");
  writeText(join(dir, agentEntry.path), agentEntry.bytes);
  for (const target of initialGreenfieldDecisionRecordTargets("fresh")) writeText(join(dir, target.path), target.bytes);
  if (includeHandover) writeText(join(dir, "docs/state.md"), "# State\n\n## Current state\n\n**Last updated:** 2026-12-06\n**Lifecycle phase:** no active feature\n\n## Next action\n\nNone.\n");
  gitCommit(dir, "chore(test): seed greenfield repo");
  const common = join(dir, ".git");
  const receipt = createPoGateProfileReceipt({
    repositoryFingerprint: derivePoGateRepositoryFingerprint({ gitCommonDir: common, primaryRoot: dir }),
    primaryRoot: dir,
    sourceBytes: Buffer.from(userYaml),
    runtimeBytes: Buffer.from(runtimeYaml),
    updatedAt: "2026-12-06T00:00:00.000Z",
  });
  const receiptPath = poGateProfileReceiptPath(common);
  mkdirSync(dirname(receiptPath), { recursive: true, mode: 0o700 });
  writeFileSync(receiptPath, serializePoGateProfileReceipt(receipt), { mode: 0o600 });
  chmodSync(receiptPath, 0o600);
  return dir;
}

test("C81-5: greenfield mini submit-plan evaluates inspectArchitectureDesignDraft and completes signed approve-plan -> materialize-architecture -> set-phase implementation", () => {
  const signer = createTestSigner("po-key");
  const dir = seedGreenfieldMiniGitRepo("c81-5", { signer });
  try {
    const planPath = "specs/mini-gf/prd_mini-gf.md";
    const specPath = "specs/mini-gf/spec.md";
    const specText = "# Mini Spec\n\n## Acceptance Criteria\n\n| # | Criterion | Evidence |\n| --- | --- | --- |\n| AC-1 | The app exports greet. | tests/app.test.mjs |\n";
    writeText(join(dir, specPath), specText);
    const specSha = hash(Buffer.from(specText, "utf8"));
    const header = `${PO_GATE_PRD_LANGUAGE_MARKER("en")}\n${PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER}\n<!-- technical-spec-sha256: ${specSha} -->\n# Mini PRD\n\n## Problem\n\nBuild mini app.\n`;
    writeText(join(dir, planPath), header);
    gitCommit(dir, "docs(spec): add mini prd without design block");
    const deps = {
      dir,
      now: () => "2026-12-06T00:05:00.000Z",
      toolchainPreflight: () => ({ results: [{ tool: "gitleaks", status: "ready" }, { tool: "osv-scanner", status: "ready" }, { tool: "semgrep", status: "ready" }] }),
      readToolDeferral: () => null,
    };
    assert.equal(captureState(() => runPipelineState(["set-feature", "--id", "mini-gf", "--plan-path", planPath], deps)).code, 0);
    const missingBlock = captureState(() => runPipelineState(["submit-plan", "--by", "Coordinator", "--profile", "mini"], deps));
    assert.equal(missingBlock.code, 2);
    assert.match(missingBlock.out, /ARCHITECTURE-DESIGN-PACKAGE-REQUIRED/u, `expected draft design refusal, got: ${missingBlock.out}`);
    assert.doesNotMatch(missingBlock.out, /ARCHITECTURE-MAP-INVALID/u, `must not fall into brownfield map check: ${missingBlock.out}`);

    writeText(join(dir, planPath), `${header}\n\`\`\`pipeline-architecture-design\n${greenfieldMiniDesignBlock(planPath)}\n\`\`\`\n`);
    gitCommit(dir, "docs(spec): add greenfield mini architecture design");

    const submitted = captureState(() => runPipelineState(["submit-plan", "--by", "Coordinator", "--profile", "mini"], deps));
    assert.equal(submitted.code, 0, submitted.out);
    const presented = captureState(() => runPipelineState(["present-plan", "--by", "Coordinator"], deps));
    assert.equal(presented.code, 0, presented.out);
    assert.match(presented.out, /Purpose:/u);
    assert.match(presented.out, /sign-intent/u);
    assert.equal(captureState(() => runPipelineState(["approve-plan", "--by", "PO-Mini"], deps)).code, 2);
    const requestRel = signMiniPlanRequest(dir, presented.out, signer);
    const approved = captureState(() => runPipelineState(["approve-plan", "--mini-plan-approval-request", requestRel], deps));
    assert.equal(approved.code, 0, approved.out);
    const materialized = captureState(() => runPipelineState(["materialize-architecture"], deps));
    assert.equal(materialized.code, 0, materialized.out);
    assert.equal(existsSync(join(dir, "architecture/design-materialization.json")), true);
    assert.equal(existsSync(join(dir, "architecture/map/app.md")), true);
    gitCommit(dir, "chore(arch): materialize greenfield mini architecture");

    const entered = setPhaseWithVerifyCommand(dir, "node --test tests/app.test.mjs", deps.now);
    assert.equal(entered.code, 0, entered.out);
    const finalState = JSON.parse(readFileSync(join(dir, "project/pipeline-state.json"), "utf8"));
    assert.equal(finalState.activeFeature.phase, "implementation");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("C81-6: greenfield mini onboarding uses single-turn Ed25519 design approval under signature mode and completes approve-plan --mini-plan-approval-request -> set-phase implementation", () => {
  const dir = mkdtempSync(join(tmpdir(), "c81-gf-c81-6-"));
  const signer = createTestSigner("po-key");
  try {
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
    execFileSync("git", ["config", "user.name", "Test"], { cwd: dir });
    execFileSync("git", ["config", "user.email", "test@example.invalid"], { cwd: dir });
    const scope = createGovernanceScopeController();
    const plan = scope.planDecision({ rootDir: dir, decision: "enroll", by: "test" });
    scope.applyDecision(plan, { activate: true, planSha256: plan.planSha256 });
    const portable = planProjectOnboardingV3({ rootDir: dir, runner: "antigravity" });
    assert.equal(applyProjectOnboardingV3(portable, { rootDir: dir, activate: true }).status, "applied");
    const runtimePlan = planProjectOnboardingLifecycleV4({ rootDir: dir, operation: "runtime", runner: "antigravity" });
    const runtimeDigest = runtimePlan.nextAction.argv[runtimePlan.nextAction.argv.indexOf("--plan-sha256") + 1];
    applyProjectOnboardingLifecycleV4({ rootDir: dir, operation: "runtime", planSha256: runtimeDigest, activate: true, runner: "antigravity" });
    const barrier = readRestartBarrier({ rootDir: dir });
    if (barrier?.rawSha256) {
      const issued = issueLaunchTicket({ rootDir: dir, barrierSha256: barrier.rawSha256, now: 40_000, codexExecutable: process.execPath });
      consumeRuntimeReadback({
        rootDir: dir, ticketId: issued.ticketId, token: issued.token, now: 40_001, codexExecutable: process.execPath,
        receipt: {
          schema: "pipeline.codex-project-runtime-readback.v1",
          barrierSha256: barrier.rawSha256, repositoryFingerprint: barrier.barrier.repositoryFingerprint,
          sourceSha256: barrier.barrier.sourceSha256, runtimeTargetsSha256: barrier.barrier.runtimeTargetsSha256,
          readerGenerationSha256: "a".repeat(64), effectiveConfigSha256: "b".repeat(64), validatedAgentsSha256: "c".repeat(64),
          ticketId: issued.ticketId, observedAtEpochMs: 40_001,
        },
      });
    }
    writeJson(join(dir, "project/critical-human-proof.json"), { schema: "pipeline.critical-human-proof-policy.v3", requiredKinds: ["push"], waivedKinds: [], trustAnchors: [{ keyReference: signer.keyReference, publicKeySha256: signer.pubSha }] });
    const commitFixture = (msg) => {
      execFileSync("git", ["add", "."], { cwd: dir });
      execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", `${msg}\n\nDispatch: stage-0 (elephant)\nAI-Assisted: true`], { cwd: dir });
    };
    commitFixture("chore(test): seed onboarded greenfield repo");
    applyOnboardingIntakeConsent({ rootDir: dir, repositoryCapability: "local", granted: true, profile: "mini", language: "en", activate: true });
    applyOnboardingIntakeCapture({ rootDir: dir, repositoryCapability: "local", text: "Build a greenfield mini CLI.", activate: true });
    applyOnboardingIntakeDesignQuestions({ rootDir: dir, repositoryCapability: "local", answers: [{ question: "Goal?", answer: "Build CLI." }], activate: true });
    const genPlan = planOnboardingIntakeGenerate({ rootDir: dir, repositoryCapability: "local" });
    applyOnboardingIntakeGenerate({ rootDir: dir, repositoryCapability: "local", expectedPlanSha256: genPlan.planSha256, activate: true });

    const obs = observeBootstrapBindAcknowledgement({ rootDir: dir, repositoryCapability: "local" });
    const specText = "# Mini Spec\n\n## Acceptance Criteria\n\n| # | Criterion | Evidence |\n| --- | --- | --- |\n| AC-1 | CLI prints greeting. | tests/app.test.mjs |\n";
    writeText(join(dir, obs.spec.path), specText);
    const specSha = hash(Buffer.from(specText, "utf8"));
    writeText(join(dir, obs.prd.path), `${PO_GATE_PRD_LANGUAGE_MARKER("en")}\n<!-- technical-spec-sha256: ${specSha} -->\n# Mini PRD\n\n## Framing\n\nBuild a greenfield mini CLI.\n\n\`\`\`pipeline-architecture-design\n${greenfieldMiniDesignBlock(obs.prd.path)}\n\`\`\`\n`);
    const markerPlan = planOnboardingIntakeSpecMarker({ rootDir: dir, repositoryCapability: "local" });
    if (markerPlan.status === "repair-required") {
      applyOnboardingIntakeSpecMarker({ rootDir: dir, repositoryCapability: "local", expectedPlanSha256: markerPlan.planSha256, activate: true });
    }

    const inspected = inspectProjectOnboardingV3({ rootDir: dir, runner: "antigravity" });
    assert.equal(inspected.status, "bootstrap-binding-required", JSON.stringify(inspected));
    assert.equal(inspected.nextAction.kind, "command", JSON.stringify(inspected.nextAction));
    assert.equal(inspected.nextAction.argv[1], "bootstrap-bind-plan", JSON.stringify(inspected.nextAction));

    const bindPlan = planOnboardingBootstrapBind({ rootDir: dir, repositoryCapability: "local" });
    const bindApplied = applyOnboardingBootstrapBind({ rootDir: dir, repositoryCapability: "local", expectedPlanSha256: bindPlan.planSha256, activate: true });
    assert.equal(bindApplied.status, "applied");
    const boundState = JSON.parse(readFileSync(join(dir, "project/pipeline-state.json"), "utf8"));
    assert.notEqual(boundState.bootstrapAcknowledgementRequired, true, "mini must not carry a signature-only bootstrapAcknowledgementRequired gate");

    commitFixture("docs(spec): commit mini onboarding design");
    const deps = {
      dir,
      now: () => "2026-12-06T00:05:00.000Z",
      toolchainPreflight: () => ({ results: [{ tool: "gitleaks", status: "ready" }, { tool: "osv-scanner", status: "ready" }, { tool: "semgrep", status: "ready" }] }),
      readToolDeferral: () => null,
    };
    assert.equal(captureState(() => runPipelineState(["submit-plan", "--by", "Coordinator", "--profile", "mini"], deps)).code, 0);
    const presented = captureState(() => runPipelineState(["present-plan", "--by", "Coordinator"], deps));
    assert.equal(presented.code, 0, presented.out);
    assert.match(presented.out, /Purpose:/u);
    assert.match(presented.out, /sign-intent/u);
    assert.equal(captureState(() => runPipelineState(["approve-plan", "--by", "PO-Mini"], deps)).code, 2);
    const requestRel = signMiniPlanRequest(dir, presented.out, signer);
    const approved = captureState(() => runPipelineState(["approve-plan", "--mini-plan-approval-request", requestRel], deps));
    assert.equal(approved.code, 0, approved.out);
    const materialized = captureState(() => runPipelineState(["materialize-architecture"], deps));
    assert.equal(materialized.code, 0, materialized.out);
    commitFixture("chore(arch): materialize greenfield mini architecture");
    const entered = setPhaseWithVerifyCommand(dir, "node --test tests/app.test.mjs", deps.now);
    assert.equal(entered.code, 0, entered.out);
    const finalState = JSON.parse(readFileSync(join(dir, "project/pipeline-state.json"), "utf8"));
    assert.equal(finalState.activeFeature.phase, "implementation");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("C82B-W1a: profile comparison and docs use design-approval signature (not chat start)", () => {
  const en = formatProfileComparison({ language: "en" });
  const de = formatProfileComparison({ language: "de" });
  assert.match(en, /design-approval/u);
  assert.doesNotMatch(en, /chat start/iu);
  assert.match(de, /Design-Approval/u);
  assert.doesNotMatch(de, /Chat-Start/iu);
  const kickoff = readFileSync(resolve(CLONE_ROOT, "plugins/pipeline-core/skills/pipeline-start/references/kickoff-design.md"), "utf8");
  const onboarding = readFileSync(resolve(CLONE_ROOT, "docs/onboarding-recovery.md"), "utf8");
  assert.match(kickoff, /1 Ed25519 design-approval signature at present-plan/u);
  assert.doesNotMatch(kickoff, /PO chat start without a start signature/iu);
  assert.match(onboarding, /1 Ed25519 design-approval signature at present-plan/u);
  assert.doesNotMatch(onboarding, /PO chat start without a start signature/iu);
});

test("C82B-W1b: greenfield mini under default signature mode enforces Ed25519 design-approval signature", () => {
  const signer = createTestSigner("po-key");
  const dir = seedGreenfieldMiniGitRepo("c82b-default-sig", { signer, omitHumanApprovalGate: true });
  try {
    const planPath = "specs/mini-gf/prd_mini-gf.md";
    const specPath = "specs/mini-gf/spec.md";
    const specText = "# Mini Spec\n\n## Acceptance Criteria\n\n| # | Criterion | Evidence |\n| --- | --- | --- |\n| AC-1 | The app exports greet. | tests/app.test.mjs |\n";
    writeText(join(dir, specPath), specText);
    const specSha = hash(Buffer.from(specText, "utf8"));
    const header = `${PO_GATE_PRD_LANGUAGE_MARKER("en")}\n${PO_GATE_PRD_ACKNOWLEDGEMENT_MARKER}\n<!-- technical-spec-sha256: ${specSha} -->\n# Mini PRD\n\n## Problem\n\nBuild mini app.\n`;
    writeText(join(dir, planPath), `${header}\n\`\`\`pipeline-architecture-design\n${greenfieldMiniDesignBlock(planPath)}\n\`\`\`\n`);
    gitCommit(dir, "docs(spec): add greenfield mini architecture design");
    const deps = {
      dir,
      now: () => "2026-12-06T00:05:00.000Z",
      toolchainPreflight: () => ({ results: [{ tool: "gitleaks", status: "ready" }, { tool: "osv-scanner", status: "ready" }, { tool: "semgrep", status: "ready" }] }),
      readToolDeferral: () => null,
    };
    assert.equal(captureState(() => runPipelineState(["set-feature", "--id", "mini-gf", "--plan-path", planPath], deps)).code, 0);
    assert.equal(captureState(() => runPipelineState(["submit-plan", "--by", "Coordinator", "--profile", "mini"], deps)).code, 0);
    const presented = captureState(() => runPipelineState(["present-plan", "--by", "Coordinator"], deps));
    assert.equal(presented.code, 0, presented.out);
    assert.match(presented.out, /Purpose:/u);
    assert.match(presented.out, /sign-intent/u);
    const inspected = JSON.parse(captureState(() => runPipelineState(["inspect"], deps)).out);
    const nextAction = inspected.nextAction;
    assert.equal(nextAction?.kind, "collect-input", JSON.stringify(inspected));
    assert.match(nextAction?.proofPath ?? "", /^scratch\/mini-plan-approval-proof-[a-f0-9]{64}\.json$/u);
    assert.match((nextAction?.commands?.posix ?? "").replace(/'\nCMD=\$\{CMD\}'/gu, ""), /sign-intent/u);
    assert.equal(captureState(() => runPipelineState(["approve-plan", "--by", "PO-Chat"], deps)).code, 2);
    const requestRel = signMiniPlanRequest(dir, presented.out, signer);
    const approved = captureState(() => runPipelineState(["approve-plan", "--mini-plan-approval-request", requestRel], deps));
    assert.equal(approved.code, 0, approved.out);
    const finalState = JSON.parse(readFileSync(join(dir, "project/pipeline-state.json"), "utf8"));
    assert.equal(finalState.planApproved, true);
    assert.equal(finalState.planApproval?.approvedBy, "verified:po-key");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

function writeMiniApprovalLifecycle(dir, state, { tamper = false, featureId = "mini-feat" } = {}) {
  const approvalBytes = Buffer.from(`${JSON.stringify({
    schema: "pipeline.mini-plan-approval-record.v1",
    featureId,
    manifestPath: `specs/${featureId}/lifecycle.json`,
    submission: state.planSubmission,
    approval: state.planApproval ?? { schema: "pipeline.plan-approval.v9" },
  }, null, 2)}\n`, "utf8");
  const approvalSha = hash(approvalBytes);
  const approvalPath = `specs/${featureId}/evidence/mini-plan-approval-${approvalSha}.json`;
  writeText(join(dir, approvalPath), tamper ? "{\"tampered\":true}\n" : approvalBytes.toString("utf8"));
  writeJson(join(dir, `specs/${featureId}/lifecycle.json`), {
    schema: "pipeline.feature-package.v1",
    feature: { id: featureId, rigor: 1 },
    artifacts: [{ class: "candidate-evidence", path: approvalPath, sha256: approvalSha, authority: false, mutability: "immutable", retention: "retain" }],
  });
  mkdirSync(join(dir, "evidence"), { recursive: true });
  return { approvalPath, approvalSha };
}

test("C87-W1B: closed 8-key mini-direct-build Critic binding admits verified mini with 0 dispatch records and keeps non-mini/tampered refused", () => {
  const miniRepo = makeGovernedRepo("c87-w1b-mini", { profile: "mini" });
  const featRepo = makeGovernedRepo("c87-w1b-feat", { profile: "feature" });
  const controlRoot = mkdtempSync(join(tmpdir(), "c87-w1b-ctl-"));
  try {
    chmodSync(controlRoot, 0o700);
    const specBody = "# Spec\n\n| Field | Value |\n| --- | --- |\n| Risk class | low |\n\n- AC-1: Token works.\n";
    writeText(join(miniRepo.dir, "specs/mini-feat/spec.md"), specBody);
    miniRepo.state.planSubmission.specSha256 = hash(Buffer.from(specBody, "utf8"));
    miniRepo.state.planApproval.submissionSha256 = sha256CanonicalJson(miniRepo.state.planSubmission);
    miniRepo.state.planApproval.poGateAuthority.specSha256 = miniRepo.state.planSubmission.specSha256;
    writeJson(join(miniRepo.dir, "project/pipeline-state.json"), miniRepo.state);
    writeText(join(miniRepo.dir, "project/pipeline.yaml"), "schema: pipeline.manifest.v0\n");
    writeText(join(miniRepo.dir, ".claude/pipeline.yaml"), "schema: pipeline.manifest.v0\n");
    writeText(join(miniRepo.dir, "specs/mini-feat/acceptance.md"), "# Acceptance\n");
    mkdirSync(join(miniRepo.dir, "evidence"), { recursive: true });
    const reg = registerFeaturePackage({ root: miniRepo.dir, state: miniRepo.state, readAcceptedDeliveryContract: () => ({ ok: false, code: "CAC-ENVELOPE-UNAVAILABLE" }) });
    assert.equal(reg.status, "registered", JSON.stringify(reg));
    const approvalPath = reg.envelopePath;
    const approvalSha = hash(readFileSync(join(miniRepo.dir, approvalPath)));
    gitCommit(miniRepo.dir, "docs(mini): register mini feature lifecycle");
    const base = execFileSync("git", ["rev-parse", "HEAD"], { cwd: miniRepo.dir, encoding: "utf8" }).trim();
    writeText(join(miniRepo.dir, "src/auth/token.mjs"), "export const token = 1;\n");
    gitCommit(miniRepo.dir, "feat(mini): direct implementation");
    const finalHead = execFileSync("git", ["rev-parse", "HEAD"], { cwd: miniRepo.dir, encoding: "utf8" }).trim();
    const finalTree = execFileSync("git", ["rev-parse", "HEAD^{tree}"], { cwd: miniRepo.dir, encoding: "utf8" }).trim();
    const diagnostic = produceCriticDiagnostic({
      root: miniRepo.dir,
      candidate: finalHead,
      specPath: "specs/mini-feat/spec.md",
      guardrailPaths: [],
      command: [process.execPath, "-e", "process.exit(0)"],
      logPath: "specs/mini-feat/evidence/targeted.log",
    });
    writeJson(join(miniRepo.dir, "specs/mini-feat/evidence/diagnostic.json"), diagnostic);
    const addedDiag = addCriticDiagnosticEvidence({
      root: miniRepo.dir,
      state: miniRepo.state,
      path: "specs/mini-feat/evidence/diagnostic.json",
      readAcceptedDeliveryContract: () => ({ ok: false, code: "CAC-ENVELOPE-UNAVAILABLE" }),
    });
    assert.equal(addedDiag.status, "diagnostic-added", JSON.stringify(addedDiag));
    gitCommit(miniRepo.dir, "chore(evidence): register diagnostic evidence");

    assert.equal(typeof criticSkipRange.resolveMiniDirectTaskId, "function");
    assert.equal(criticSkipRange.resolveMiniDirectTaskId(miniRepo.dir), "mini-direct-mini-feat");

    const binding = criticSkipRange.createLocalDispatchEvidenceBinding({
      root: miniRepo.dir,
      taskId: "mini-direct-mini-feat",
      reviewCandidateCommit: finalHead,
      baseCommit: base,
    });
    assert.deepEqual(Object.keys(binding).sort(), [
      "assurance",
      "recordPath",
      "recordSha256",
      "reviewCandidateCommit",
      "schema",
      "snapshotId",
      "sourceCandidateCommit",
      "taskId",
    ]);
    assert.equal(binding.schema, "pipeline.local-dispatch-evidence.v1");
    assert.equal(binding.taskId, "mini-direct-mini-feat");
    assert.equal(binding.recordPath, approvalPath);
    assert.equal(binding.recordSha256, approvalSha);
    assert.equal(binding.sourceCandidateCommit, finalHead);
    assert.equal(binding.reviewCandidateCommit, finalHead);
    assert.equal(binding.assurance, "orchestrator-attested");

    const finalizerRecomputed = criticSkipRange.createLocalDispatchEvidenceBinding({
      root: miniRepo.dir,
      taskId: "mini-direct-mini-feat",
      reviewCandidateCommit: finalHead,
    });
    assert.equal(JSON.stringify(finalizerRecomputed), JSON.stringify(binding));

    const normalized = normalizeCoordinatorOnly({ localDispatchEvidence: binding }, { base, commit: finalHead });
    assert.deepEqual(normalized.localDispatchEvidence, binding);

    const packetId = "a".repeat(32);
    const packet = {
      schema: "pipeline.critic-candidate-packet.v1",
      packetId,
      createdAt: "2026-12-10T00:00:00.000Z",
      expiresAt: "2026-12-10T00:10:00.000Z",
      request: { taskId: "mini-direct-mini-feat", projectId: "fixture", trigger: "T1" },
      ruleset: { oid: "d".repeat(40), objectFormat: "sha1" },
      route: { routeId: "critic-codex", runner: "codex", adapter: "codex-functional-equivalent", provider: "openai", modelTier: "review", effortTier: "high", assurance: "functional-equivalent-read-only; OS isolation not asserted", projectionDigest: "e".repeat(64) },
      candidate: { base, commit: finalHead, tree: finalTree },
      diff: { base, commit: finalHead, path: ".git/agent-pipeline-review.diff", bytes: 10, sha256: "4".repeat(64) },
      diffPaths: ["src/auth/token.mjs"],
      references: [{ kind: "spec", path: "specs/mini-feat/spec.md", candidateBlobOid: "f".repeat(40) }],
      governance: { schema: "pipeline.critic-packet-governance.v1", governance: null, required: [{ path: "src/auth/token.mjs", candidateBlobOid: "1".repeat(40), reasons: ["changed-flow"] }] },
      checkout: { realPath: "/not-exported", gitDir: "/not-exported/.git", commonDir: "/not-exported/.git", objectFormat: "sha1", candidateOid: finalHead, candidateTree: finalTree, creatorNonce: "2".repeat(64) },
      cleanupCapability: "3".repeat(64),
      coordinatorOnly: { localDispatchEvidence: binding },
      bindings: null,
    };
    const canonicalDigest = (value) => hash(`${JSON.stringify(value, null, 2)}\n`);
    packet.bindings = {
      requestSha256: canonicalDigest(packet.request),
      diffPathsSha256: canonicalDigest(packet.diffPaths),
      governanceSha256: canonicalDigest(packet.governance),
      coordinatorOnlySha256: canonicalDigest(packet.coordinatorOnly),
    };
    const packetDir = join(controlRoot, packetId);
    mkdirSync(packetDir, { recursive: true, mode: 0o700 });
    chmodSync(packetDir, 0o700);
    const packetFile = join(packetDir, "packet.json");
    writeFileSync(packetFile, `${JSON.stringify(packet, null, 2)}\n`, { mode: 0o600 });
    chmodSync(packetFile, 0o600);
    assert.equal(packetContext(controlRoot, packetId).packet.packetId, packetId);
    assert.notEqual(deriveCriticExportView(packet), null);

    const preflightArgs = parseCriticDispatchPreflightArgs([
      "--root", miniRepo.dir,
      "--base", base,
      "--candidate", finalHead,
      "--spec", "specs/mini-feat/spec.md",
      "--evidence", "specs/mini-feat/evidence/diagnostic.json",
    ]);
    const preflighted = preflightCriticDispatchWithAdmitRequest(preflightArgs);
    assert.equal(preflighted.status, "packet-ready", JSON.stringify(preflighted));
    assert.equal(preflighted.admitRequest?.taskId, "mini-direct-mini-feat");
    assert.equal(preflighted.taskIdResolution, undefined);

    assert.throws(() => criticSkipRange.createLocalDispatchEvidenceBinding({
      root: miniRepo.dir,
      taskId: "mini-direct-wrong",
      reviewCandidateCommit: finalHead,
    }), { code: "LDE-SOURCE-RECORD-MISSING" });

    writeMiniApprovalLifecycle(featRepo.dir, featRepo.state);
    const featHead = execFileSync("git", ["rev-parse", "HEAD"], { cwd: featRepo.dir, encoding: "utf8" }).trim();
    assert.equal(criticSkipRange.resolveMiniDirectTaskId(featRepo.dir), null);
    assert.throws(() => criticSkipRange.createLocalDispatchEvidenceBinding({
      root: featRepo.dir,
      taskId: "mini-direct-mini-feat",
      reviewCandidateCommit: featHead,
    }), { code: "LDE-SOURCE-RECORD-MISSING" });

    writeMiniApprovalLifecycle(miniRepo.dir, miniRepo.state, { tamper: true });
    assert.equal(criticSkipRange.resolveMiniDirectTaskId(miniRepo.dir), null);
    assert.throws(() => criticSkipRange.createLocalDispatchEvidenceBinding({
      root: miniRepo.dir,
      taskId: "mini-direct-mini-feat",
      reviewCandidateCommit: finalHead,
    }), { code: "LDE-SOURCE-RECORD-MISSING" });
  } finally {
    rmSync(miniRepo.dir, { recursive: true, force: true });
    rmSync(featRepo.dir, { recursive: true, force: true });
    rmSync(controlRoot, { recursive: true, force: true });
  }
});

test("C88-MINI-GUIDANCE: mini profile instructions and comparison state optional Goldfish slicing/dispatch remains permitted", () => {
  const enMiniLine = formatProfileComparison({ language: "en" }).split("\n").find((line) => line.startsWith("- mini:"));
  assert.ok(enMiniLine, "missing en mini line in formatProfileComparison");
  assert.match(enMiniLine, /optional Goldfish slicing\/dispatch permitted/iu);

  const deMiniLine = formatProfileComparison({ language: "de" }).split("\n").find((line) => line.startsWith("- mini:"));
  assert.ok(deMiniLine, "missing de mini line in formatProfileComparison");
  assert.match(deMiniLine, /optionales Goldfish-Slicing\/-Dispatch erlaubt/iu);

  const skillText = readFileSync(resolve(CLONE_ROOT, "plugins/pipeline-core/skills/pipeline-start/SKILL.md"), "utf8");
  assert.match(skillText, /`?mini`?\s+is\s+the\s+sole\s+direct-implementation\s+exception\s+\(optional\s+Goldfish\s+slicing\/dispatch\s+stays\s+permitted\)/iu);

  const implText = readFileSync(resolve(CLONE_ROOT, "plugins/pipeline-core/skills/pipeline-start/references/implementation-continuation.md"), "utf8");
  assert.match(implText, /A\s+`mini`\s+profile\s+is\s+the\s+sole\s+direct-implementation\s+exception[^.]*optional\s+Goldfish\s+slicing\s+and\s+dispatch\s+remain\s+permitted/iu);

  const kickoffText = readFileSync(resolve(CLONE_ROOT, "plugins/pipeline-core/skills/pipeline-start/references/kickoff-design.md"), "utf8");
  assert.match(kickoffText, /- `mini`: direct Elephant implementation with no line\/file cap once approved \(optional Goldfish slicing\/dispatch permitted\)/iu);

  const onboardingText = readFileSync(resolve(CLONE_ROOT, "docs/onboarding-recovery.md"), "utf8");
  assert.match(onboardingText, /- `mini`: direct Elephant implementation without line\/file cap once approved \(optional Goldfish slicing\/dispatch permitted\)/iu);
});

test("C89-6: cross-runner guidance covers mini security-triage escalation, stage-0 trailers, scoped Verify, pre-close security-scan, and Codex staggered wave handshakes", () => {
  const enMiniLine = formatProfileComparison({ language: "en" }).split("\n").find((line) => line.startsWith("- mini:"));
  assert.ok(enMiniLine, "missing en mini line");
  assert.match(enMiniLine, /security-triage/u);
  assert.match(enMiniLine, /project\/security-triage-receipts\.json/u);

  const deMiniLine = formatProfileComparison({ language: "de" }).split("\n").find((line) => line.startsWith("- mini:"));
  assert.ok(deMiniLine, "missing de mini line");
  assert.match(deMiniLine, /Security-Triage/u);
  assert.match(deMiniLine, /project\/security-triage-receipts\.json/u);

  const usageText = readFileSync(resolve(CLONE_ROOT, "docs/usage.md"), "utf8");
  const workProfilesSection = usageText.split("## Work profiles: mini, feature, and epic")[1]?.split("\n## ")[0] ?? "";
  assert.match(workProfilesSection, /project\/security-triage-receipts\.json/u);
  assert.match(workProfilesSection, /independent Critic/iu);

  const kickoffText = readFileSync(resolve(CLONE_ROOT, "plugins/pipeline-core/skills/pipeline-start/references/kickoff-design.md"), "utf8");
  assert.match(kickoffText, /mini`? direct product commits still carry `Dispatch: stage-0 \(elephant\)` and `AI-Assisted: true`/iu);
  assert.match(kickoffText, /node --test[\s\S]{0,160}scratch\//iu);
  assert.match(kickoffText, /\.gitignore[\s\S]{0,120}node_modules\/[\s\S]{0,40}dist\//iu);

  const implText = readFileSync(resolve(CLONE_ROOT, "plugins/pipeline-core/skills/pipeline-start/references/implementation-continuation.md"), "utf8");
  assert.match(implText, /SubagentStart[\s\S]{0,160}tool_use_id[\s\S]{0,200}one sibling/iu);
  assert.match(implText, /security-scan\.mjs[\s\S]{0,120}finish-feature --one-shot/iu);
  assert.match(implText, /Critic fix/iu);
});

test("C94-MINI-FULL-CHAIN: mini refuses ADR bindings pre-signature (bind-adr, lint, submit-plan), walks full greenfield chain through close without DDB-CURRENT-APPROVAL-REQUIRED, and preserves feature bind-adr afterwards", async () => {
  const dir = mkdtempSync(join(tmpdir(), "c94-mini-chain-"));
  const signer = createTestSigner("po-key");
  try {
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
    execFileSync("git", ["config", "user.name", "Test"], { cwd: dir });
    execFileSync("git", ["config", "user.email", "test@example.invalid"], { cwd: dir });
    const scope = createGovernanceScopeController();
    const plan = scope.planDecision({ rootDir: dir, decision: "enroll", by: "test" });
    scope.applyDecision(plan, { activate: true, planSha256: plan.planSha256 });
    const portable = planProjectOnboardingV3({ rootDir: dir, runner: "antigravity" });
    assert.equal(applyProjectOnboardingV3(portable, { rootDir: dir, activate: true }).status, "applied");
    const runtimePlan = planProjectOnboardingLifecycleV4({ rootDir: dir, operation: "runtime", runner: "antigravity" });
    const runtimeDigest = runtimePlan.nextAction.argv[runtimePlan.nextAction.argv.indexOf("--plan-sha256") + 1];
    applyProjectOnboardingLifecycleV4({ rootDir: dir, operation: "runtime", planSha256: runtimeDigest, activate: true, runner: "antigravity" });
    const barrier = readRestartBarrier({ rootDir: dir });
    if (barrier?.rawSha256) {
      const issued = issueLaunchTicket({ rootDir: dir, barrierSha256: barrier.rawSha256, now: 40_000, codexExecutable: process.execPath });
      consumeRuntimeReadback({
        rootDir: dir, ticketId: issued.ticketId, token: issued.token, now: 40_001, codexExecutable: process.execPath,
        receipt: {
          schema: "pipeline.codex-project-runtime-readback.v1",
          barrierSha256: barrier.rawSha256, repositoryFingerprint: barrier.barrier.repositoryFingerprint,
          sourceSha256: barrier.barrier.sourceSha256, runtimeTargetsSha256: barrier.barrier.runtimeTargetsSha256,
          readerGenerationSha256: "a".repeat(64), effectiveConfigSha256: "b".repeat(64), validatedAgentsSha256: "c".repeat(64),
          ticketId: issued.ticketId, observedAtEpochMs: 40_001,
        },
      });
    }
    writeJson(join(dir, "project/critical-human-proof.json"), {
      schema: "pipeline.critical-human-proof-policy.v3",
      requiredKinds: ["push"],
      waivedKinds: [],
      trustAnchors: [{ keyReference: signer.keyReference, publicKeySha256: signer.pubSha }],
    });
    const commitFixture = (msg) => {
      execFileSync("git", ["add", "."], { cwd: dir });
      execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", `${msg}\n\nDispatch: stage-0 (elephant)\nAI-Assisted: true`], { cwd: dir });
    };
    commitFixture("chore(test): seed onboarded greenfield mini repo");

    applyOnboardingIntakeConsent({ rootDir: dir, repositoryCapability: "local", granted: true, profile: "mini", language: "en", activate: true });
    applyOnboardingIntakeCapture({ rootDir: dir, repositoryCapability: "local", text: "Build a greenfield mini utility.", activate: true });
    applyOnboardingIntakeDesignQuestions({ rootDir: dir, repositoryCapability: "local", answers: [{ question: "Goal?", answer: "Build utility." }], activate: true });
    const genPlan = planOnboardingIntakeGenerate({ rootDir: dir, repositoryCapability: "local" });
    applyOnboardingIntakeGenerate({ rootDir: dir, repositoryCapability: "local", expectedPlanSha256: genPlan.planSha256, activate: true });

    const obs = observeBootstrapBindAcknowledgement({ rootDir: dir, repositoryCapability: "local" });
    const featureDir = dirname(obs.prd.path).replace(/\\/gu, "/");
    const featureId = featureDir.split("/").pop();
    const specText = [
      "# Mini Spec",
      "",
      "| Field | Value |",
      "| --- | --- |",
      "| Risk class | low |",
      "",
      "**Slice order (vertical first).** Deliver `slice-app` end-to-end.",
      "",
      "### Module slice IDs",
      "",
      "| Module | Slice ID | Owned paths |",
      "| --- | --- | --- |",
      "| app | slice-app | src/**, tests/** |",
      "",
      "## Acceptance criteria",
      "",
      "| # | Criterion | Evidence |",
      "| --- | --- | --- |",
      "| AC-1 | WHEN greet runs, THE SYSTEM SHALL return hello. Journeys: CLI call; repeat call. Asserts: output matches greeting. | tests/app.test.mjs |",
      "",
    ].join("\n");
    writeText(join(dir, obs.spec.path), specText);
    const specSha = hash(Buffer.from(specText, "utf8"));
    const cleanPrd = `${PO_GATE_PRD_LANGUAGE_MARKER("en")}\n<!-- technical-spec-sha256: ${specSha} -->\n# Mini PRD\n\n## Framing\n\nBuild a greenfield mini utility. Decision note: single-module ESM design.\n\n\`\`\`pipeline-architecture-design\n${greenfieldMiniDesignBlock(obs.prd.path)}\n\`\`\`\n`;
    writeText(join(dir, obs.prd.path), cleanPrd);
    const markerPlan = planOnboardingIntakeSpecMarker({ rootDir: dir, repositoryCapability: "local" });
    if (markerPlan.status === "repair-required") {
      applyOnboardingIntakeSpecMarker({ rootDir: dir, repositoryCapability: "local", expectedPlanSha256: markerPlan.planSha256, activate: true });
    }
    const bindPlan = planOnboardingBootstrapBind({ rootDir: dir, repositoryCapability: "local" });
    assert.equal(applyOnboardingBootstrapBind({ rootDir: dir, repositoryCapability: "local", expectedPlanSha256: bindPlan.planSha256, activate: true }).status, "applied");
    commitFixture("docs(spec): bind mini greenfield design");

    // Trap 1: create-adr + bind-adr-proposals must be refused under mini before writing any binding files.
    assert.equal(captureState(() => runCreateAdr(["--root", dir, "--slug", "storage-choice", "--title", "Storage Choice"])).code, 0);
    const draftMd = join(dir, "docs/adr/draft-storage-choice.md");
    writeText(draftMd, readFileSync(draftMd, "utf8").replaceAll("REPLACE:", "Concrete decision detail:"));
    assert.equal(captureState(() => runCreateAdr(["--root", dir, "--slug", "storage-choice", "--refresh"])).code, 0);
    const bindRefused = captureState(() => runBindAdr(["--root", dir, "--feature", featureId, "--carrier", obs.prd.path, "--draft", "storage-choice"]));
    assert.equal(bindRefused.code, 1, bindRefused.out);
    assert.match(bindRefused.out, /ADR-MINI-BINDING-FORBIDDEN/u);
    assert.equal(existsSync(join(dir, featureDir, "prospective-architecture.json")), false, "refused bind must write no prospective manifest");
    assert.doesNotMatch(readFileSync(join(dir, obs.prd.path), "utf8"), /pipeline-design-decision-bindings/u);

    // Trap 2: design-size-budget --lint --profile mini must advise --discard (never bind-adr-proposals.mjs) and flag any DDB block.
    const lintUnbound = runDesignSizeBudget(["--lint", "--root", dir, "--prd", obs.prd.path, "--spec", obs.spec.path, "--profile", "mini"]);
    assert.equal(lintUnbound.exitCode, 1);
    const unboundFix = lintUnbound.report.fixes.find((f) => f.code === "LINT-ADR-DRAFT-UNBOUND");
    assert.ok(unboundFix, JSON.stringify(lintUnbound.report));
    assert.match(unboundFix.fix, /create-adr\.mjs --discard/u);
    assert.doesNotMatch(unboundFix.fix, /Bind ADR proposals with bind-adr-proposals\.mjs/u);

    // Trap 3: even if a pipeline-design-decision-bindings.v2 block or prospective-architecture.json is hand-planted,
    // lint and submit-plan --profile mini MUST refuse BEFORE PO signature (never burning a signature on DDB-CURRENT-APPROVAL-REQUIRED).
    const fakeDdbBlock = "\n```pipeline-design-decision-bindings\n{\"schema\":\"pipeline.design-decision-bindings.v2\",\"repositoryFingerprint\":\"" + "a".repeat(64) + "\",\"featureId\":\"" + featureId + "\",\"architectureDecisions\":[],\"modelPolicy\":null,\"prospectiveArchitecture\":{\"path\":\"" + featureDir + "/prospective-architecture.json\",\"sha256\":\"" + "b".repeat(64) + "\"}}\n```\n";
    writeText(join(dir, obs.prd.path), `${cleanPrd}${fakeDdbBlock}`);
    const lintPlanted = runDesignSizeBudget(["--lint", "--root", dir, "--prd", obs.prd.path, "--spec", obs.spec.path, "--profile", "mini"]);
    assert.equal(lintPlanted.exitCode, 1);
    assert.ok(lintPlanted.report.fixes.some((f) => f.code === "LINT-MINI-ADR-BINDING-FORBIDDEN"), JSON.stringify(lintPlanted.report));
    const deps = {
      dir,
      now: () => "2026-12-11T15:00:00.000Z",
      toolchainPreflight: () => ({ results: [{ tool: "gitleaks", status: "ready" }, { tool: "osv-scanner", status: "ready" }, { tool: "semgrep", status: "ready" }] }),
      readToolDeferral: () => null,
    };
    const submitBlockedDdb = captureState(() => runPipelineState(["submit-plan", "--by", "Coordinator", "--profile", "mini"], deps));
    assert.equal(submitBlockedDdb.code, 2, submitBlockedDdb.out);
    assert.match(submitBlockedDdb.out, /MINI-ADR-BINDING-FORBIDDEN/u);
    assert.equal(JSON.parse(readFileSync(join(dir, "project/pipeline-state.json"), "utf8")).planSubmission, undefined, "blocked submit-plan must write no submission");

    writeText(join(dir, obs.prd.path), cleanPrd);
    writeJson(join(dir, featureDir, "prospective-architecture.json"), { schema: "pipeline.architecture-prospective-materialization.v1", decisions: [] });
    const submitBlockedManifest = captureState(() => runPipelineState(["submit-plan", "--by", "Coordinator", "--profile", "mini"], deps));
    assert.equal(submitBlockedManifest.code, 2, submitBlockedManifest.out);
    assert.match(submitBlockedManifest.out, /MINI-ADR-BINDING-FORBIDDEN/u);
    rmSync(join(dir, featureDir, "prospective-architecture.json"));

    // Clean recovery: discard the unused draft and run the ENTIRE mini chain through close & post-close push check.
    assert.equal(captureState(() => runCreateAdr(["--root", dir, "--slug", "storage-choice", "--discard", "--reason", "mini uses inline PRD notes"])).code, 0);
    const lintClean = runDesignSizeBudget(["--lint", "--root", dir, "--prd", obs.prd.path, "--spec", obs.spec.path, "--profile", "mini"]);
    assert.equal(lintClean.exitCode, 0, JSON.stringify(lintClean.report));
    commitFixture("docs(spec): clean mini PRD and discard unused ADR draft");

    assert.equal(captureState(() => runPipelineState(["submit-plan", "--by", "Coordinator", "--profile", "mini"], deps)).code, 0);
    const presented = captureState(() => runPipelineState(["present-plan", "--by", "Coordinator"], deps));
    assert.equal(presented.code, 0, presented.out);
    const requestRel = signMiniPlanRequest(dir, presented.out, signer);
    const approved = captureState(() => runPipelineState(["approve-plan", "--mini-plan-approval-request", requestRel], deps));
    assert.equal(approved.code, 0, approved.out);
    const approvedState = JSON.parse(readFileSync(join(dir, "project/pipeline-state.json"), "utf8"));
    assert.equal(approvedState.planApproved, true);
    assert.equal(approvedState.planApproval.designApprovalBinding, null);

    // Must materialize cleanly and enter implementation with ZERO DDB-CURRENT-APPROVAL-REQUIRED error.
    const materialized = captureState(() => runPipelineState(["materialize-architecture"], deps));
    assert.equal(materialized.code, 0, materialized.out);
    assert.equal(existsSync(join(dir, "architecture/design-materialization.json")), true);
    assert.equal(existsSync(join(dir, "architecture/map/app.md")), true);
    commitFixture("chore(arch): materialize greenfield mini architecture");

    const entered = setPhaseWithVerifyCommand(dir, "node --test tests/app.test.mjs", deps.now);
    assert.equal(entered.code, 0, entered.out);

    // Direct Elephant implementation (> 3 files and > 60 lines) + green test.
    for (const mod of ["a", "b", "c"]) {
      writeText(join(dir, `src/mod-${mod}.mjs`), Array.from({ length: 25 }, (_, i) => `export const ${mod}${i} = ${i};`).join("\n") + "\n");
    }
    writeText(join(dir, "src/index.mjs"), "export function greet() { return 'hello'; }\n");
    writeText(join(dir, "tests/app.test.mjs"), "import assert from 'node:assert/strict';\nimport test from 'node:test';\nimport { greet } from '../src/index.mjs';\ntest('greet', () => { assert.equal(greet(), 'hello'); });\n");
    assert.equal(spawnSync(process.execPath, ["--test", "tests/app.test.mjs"], { cwd: dir, encoding: "utf8" }).status, 0);
    commitFixture("feat(app): implement mini utility directly");

    // Verify zero open/chosen ADR blockers exist for close.
    assert.equal(detectOpenAdrDrafts(dir), null, "discarded ADR draft must not show as open at close");
    assert.deepEqual(chosenUnmaterializedAdrDrafts(dir), [], "no chosen unmaterialized ADR draft at close");

    // Ensure feature package is registered (approve-plan auto-registers mini lifecycle.json).
    const reg = registerFeaturePackage({ root: dir, state: JSON.parse(readFileSync(join(dir, "project/pipeline-state.json"), "utf8")), readAcceptedDeliveryContract: () => ({ ok: false, code: "CAC-ENVELOPE-UNAVAILABLE" }) });
    assert.ok(["registered", "already-registered"].includes(reg.status), JSON.stringify(reg));
    if (reg.status === "registered") commitFixture("docs(lifecycle): register mini feature package");

    // Bind Implementation Result via the real continuity-result-bootstrap-plan/apply flow (without tampering registered result.md),
    // then close via real close-coordinator + pipeline-state close-feature.
    const resultRel = `${featureDir}/result.md`;
    const closeEvRel = `${featureDir}/close-evidence.txt`;
    const closeReqRel = `${featureDir}/close-req.json`;
    const closeEvText = "verified mini close\n";
    writeText(join(dir, closeEvRel), closeEvText);
    commitFixture("docs(close): write mini close evidence");
    const bootstrapPlan = captureState(() => runPipelineState(["continuity-result-bootstrap-plan"], deps));
    assert.equal(bootstrapPlan.code, 0, bootstrapPlan.out);
    const bootstrapPlanJson = JSON.parse(bootstrapPlan.out.trim());
    const bootstrapApplied = captureState(() => runPipelineState(bootstrapPlanJson.applyAction.argv.slice(1), deps));
    assert.equal(bootstrapApplied.code, 0, bootstrapApplied.out);
    const reconcilePlan = captureState(() => runPipelineState(["continuity-result-bootstrap-plan"], deps));
    assert.equal(reconcilePlan.code, 0, reconcilePlan.out);
    const reconcilePlanJson = JSON.parse(reconcilePlan.out.trim());
    if (reconcilePlanJson.preview?.requiredAuthority === "agent" && typeof reconcilePlanJson.planSha256 === "string") {
      const reconciled = captureState(() => runPipelineState(["feature-package-reconcile", "--root", dir, "--manifest", `${featureDir}/lifecycle.json`, "--plan-sha256", reconcilePlanJson.planSha256], deps));
      assert.equal(reconciled.code, 0, reconciled.out);
    }
    commitFixture("docs(close): commit bootstrapped and reconciled mini result");
    const afterBootstrap = JSON.parse(readFileSync(join(dir, "project/pipeline-state.json"), "utf8"));
    const resultClosePlan = captureState(() => runPipelineState([
      "continuity-result-close-plan",
      "--feature-id", featureId,
      "--expected-revision", String(afterBootstrap.continuity.revision),
      "--result-path", afterBootstrap.continuity.authority.result.path,
      "--result-sha256", afterBootstrap.continuity.authority.result.sha256,
    ], deps));
    assert.equal(resultClosePlan.code, 0, resultClosePlan.out);
    const resultClosePlanJson = JSON.parse(resultClosePlan.out.trim());
    const resultCloseApplied = captureState(() => runPipelineState(resultClosePlanJson.applyAction.argv.slice(1), deps));
    assert.equal(resultCloseApplied.code, 0, resultCloseApplied.out);
    const liveState = JSON.parse(readFileSync(join(dir, "project/pipeline-state.json"), "utf8"));
    const resultBytes = readFileSync(join(dir, resultRel));
    writeJson(join(dir, closeReqRel), {
      schema: "pipeline.continuity-close.v0",
      featureId,
      expectedRevision: liveState.continuity.revision,
      result: { path: resultRel, sha256: hash(resultBytes) },
      closeEvidence: { path: closeEvRel, sha256: hash(Buffer.from(closeEvText, "utf8")) },
    });
    commitFixture("docs(close): bind mini result and continuity close request");

    const runCoord = (args) => {
      const r = spawnSync(process.execPath, [CLOSE_COORDINATOR, ...args], { cwd: dir, encoding: "utf8" });
      return { status: r.status, raw: `${r.stdout}\n${r.stderr}`, json: JSON.parse((r.stdout || "{}").trim().split("\n").pop()) };
    };
    const lc = "c94-mini-close";
    const s = runCoord(["plan-start", "--root", dir, "--lifecycle", lc, "--actor", "PO", "--close-intent", "durable-stop"]);
    assert.equal(s.status, 0, s.raw);
    assert.equal(runCoord(["apply-start", "--root", dir, "--lifecycle", lc, "--actor", "PO", "--close-intent", "durable-stop", "--plan-sha256", s.json.planSha256, "--activate"]).status, 0);
    const cp = runCoord(["plan-transition", "--root", dir, "--lifecycle", lc, "--actor", "PO", "--phase", "checkpointed"]);
    assert.equal(cp.status, 0, cp.raw);
    assert.equal(runCoord(["apply-transition", "--root", dir, "--lifecycle", lc, "--actor", "PO", "--phase", "checkpointed", "--plan-sha256", cp.json.planSha256, "--activate"]).status, 0);
    const preCloseElig = assessMiniCloseCriticEligibility({ rootDir: dir, state: JSON.parse(readFileSync(join(dir, "project/pipeline-state.json"), "utf8")), featureId });
    assert.equal(preCloseElig.skipDecision.skip, true, `unexpected mini Critic requirement: ${JSON.stringify(preCloseElig)}`);
    const prep = runCoord(["plan-transition", "--root", dir, "--lifecycle", lc, "--actor", "PO", "--phase", "feature-close-prepared", "--architecture-impact", "no-architecture-impact", "--continuity-close-request", closeReqRel]);
    assert.equal(prep.status, 0, prep.raw);
    assert.equal(prep.json.criticStatus, "skipped-mini-low-risk");
    const prepApplied = runCoord(["apply-transition", "--root", dir, "--lifecycle", lc, "--actor", "PO", "--phase", "feature-close-prepared", "--architecture-impact", "no-architecture-impact", "--continuity-close-request", closeReqRel, "--plan-sha256", prep.json.planSha256, "--activate"]);
    assert.equal(prepApplied.status, 0, prepApplied.raw);

    const closed = captureState(() => runPipelineState([
      "close-feature", "--by", "PO", "--architecture-impact", "no-architecture-impact",
      "--coordinator-lifecycle", lc, "--coordinator-sha256", prepApplied.json.stateSha256,
      "--continuity-close-request", closeReqRel,
    ], deps));
    assert.equal(closed.code, 0, closed.out);
    const finalState = JSON.parse(readFileSync(join(dir, "project/pipeline-state.json"), "utf8"));
    assert.equal(finalState.activeFeature ?? null, null);
    assert.ok(finalState.closedFeatures.some((entry) => entry.id === featureId), "mini feature recorded in closedFeatures");
    assert.equal(isClosedMiniLowRiskClose({ root: dir, featureId, state: finalState }), true, "closed low-risk mini retains skipped-mini-low-risk identity for close/push/release");

    // Non-regression: once feature 1 (mini) is closed, a follow-up feature using `feature` profile can bind ADRs normally.
    assert.equal(captureState(() => runCreateAdr(["--root", dir, "--slug", "next-feature-arch", "--title", "Next Feature Arch"])).code, 0);
    const nextDraft = join(dir, "docs/adr/draft-next-feature-arch.md");
    writeText(nextDraft, readFileSync(nextDraft, "utf8").replaceAll("REPLACE:", "Feature 2 architectural rationale:"));
    assert.equal(captureState(() => runCreateAdr(["--root", dir, "--slug", "next-feature-arch", "--refresh"])).code, 0);
    writeText(join(dir, "specs/feat-two/design.md"), "# Feature Two Design\n");
    const nextBind = captureState(() => runBindAdr(["--root", dir, "--feature", "feat-two", "--carrier", "specs/feat-two/design.md", "--draft", "next-feature-arch"]));
    assert.equal(nextBind.code, 0, nextBind.out);
    assert.equal(existsSync(join(dir, "specs/feat-two/prospective-architecture.json")), true);

    // Pin updated guidance across docs & skills.
    assert.match(readFileSync(resolve(CLONE_ROOT, "plugins/pipeline-core/skills/pipeline-start/references/kickoff-design.md"), "utf8"), /Foundational ADR on greenfield architecture \(`feature`\/`epic` only\)[\s\S]{0,300}Under `mini`, do not run `bind-adr-proposals\.mjs`/u);
    assert.match(readFileSync(resolve(CLONE_ROOT, "plugins/pipeline-core/skills/architecture-decision/SKILL.md"), "utf8"), /Do not run `bind-adr-proposals\.mjs` under the `mini` profile/u);
    assert.match(readFileSync(resolve(CLONE_ROOT, "docs/usage.md"), "utf8"), /ADR drafts & companion binding \| Not used \(concise decision notes in PRD\/Spec; `bind-adr-proposals\.mjs` requires `feature`\/`epic`\)/u);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("C94-2: buildMiniCriticChoiceStop, closedMiniCriticStatus, and close-coordinator waiver profile guard", async () => {
  const ccd = await import("./close-critic-disposition.mjs");
  const { closedMiniCriticStatus } = await import("../scripts/finish-feature-support.mjs");
  const waiver = ccd.buildMiniCriticWaiverDisposition({ triggers: ["architecture", "security"], triggeredPaths: ["src/auth/a.mjs", "architecture/map/index.md"] });
  const choice = ccd.buildMiniCriticChoiceStop({ waiverDisposition: waiver, rerunBase: "node finish-feature.mjs --one-shot --by PO", again: "lc-1" });
  assert.equal(choice.miniCriticChoice.schema, "pipeline.mini-critic-choice.v1");
  assert.equal(choice.miniCriticChoice.waiveCommand, "node finish-feature.mjs --one-shot --by PO --resume-lifecycle-id lc-1 --waive-mini-critic");
  assert.doesNotMatch(choice.repair, /\b\d+\s*(?:min|minute|minutes|minuten|hour|hours|stunde|stunden)\b/iu);
  assert.equal(closedMiniCriticStatus({ root: CLONE_ROOT, featureId: "mini-feat", state: {}, coordinator: { featureCloseAudit: { id: "x" } }, miniCriticWaived: true }), null);
  assert.equal(closedMiniCriticStatus({ root: CLONE_ROOT, featureId: "mini-feat", state: {}, coordinator: {}, miniCriticWaived: true }), "waived-by-po-mini");
  const featRepo = makeGovernedRepo("c94-2-nonmini", { profile: "feature" });
  try {
    const runCoord = (args) => { const r = spawnSync(process.execPath, [CLOSE_COORDINATOR, ...args], { cwd: featRepo.dir, encoding: "utf8" }); return { status: r.status, json: JSON.parse((r.stdout || "{}").trim().split("\n").pop()) }; };
    const s = runCoord(["plan-start", "--root", featRepo.dir, "--lifecycle", "lc-feat", "--actor", "PO", "--close-intent", "durable-stop"]);
    runCoord(["apply-start", "--root", featRepo.dir, "--lifecycle", "lc-feat", "--actor", "PO", "--close-intent", "durable-stop", "--plan-sha256", s.json.planSha256, "--activate"]);
    const cp = runCoord(["plan-transition", "--root", featRepo.dir, "--lifecycle", "lc-feat", "--actor", "PO", "--phase", "checkpointed"]);
    runCoord(["apply-transition", "--root", featRepo.dir, "--lifecycle", "lc-feat", "--actor", "PO", "--phase", "checkpointed", "--plan-sha256", cp.json.planSha256, "--activate"]);
    const prep = runCoord(["plan-transition", "--root", featRepo.dir, "--lifecycle", "lc-feat", "--actor", "PO", "--phase", "feature-close-prepared", "--architecture-impact", "no-architecture-impact", "--continuity-close-request", "specs/mini-feat/close-req.json", "--waive-mini-critic"]);
    assert.equal(prep.status, 2);
    assert.equal(prep.json.code, "CLOSE-MINI-WAIVER-NOT-APPLICABLE");
  } finally { rmSync(featRepo.dir, { recursive: true, force: true }); }
});

function seedExpressMiniRepo(prefix, { approvalMode = "signature", verify } = {}) {
  const dir = mkdtempSync(join(tmpdir(), `c97-2-${prefix}-`));
  const signer = createTestSigner("po-key");
  const seededVerify = verify ?? "node -e \"console.error('pipeline: the verify contract of this project is not configured. Replace the verify command in project/pipeline.json with the real verification command for this project (for example its test suite), then run verify again.'); process.exit(1)\"";
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: dir });
  execFileSync("git", ["config", "user.email", "test@example.invalid"], { cwd: dir });
  writeText(join(dir, ".gitignore"), "scratch/\nproject/pipeline-state.json\n.claude/pipeline-state.json\n");
  const scope = createGovernanceScopeController();
  const plan = scope.planDecision({ rootDir: dir, decision: "enroll", by: "test" });
  scope.applyDecision(plan, { activate: true, planSha256: plan.planSha256 });
  const userYaml = `schema: pipeline.user.v1\nlanguage:\n  human_facing: en\n  agent_facing: en\ngates:\n  human_approval: ${approvalMode}\n`;
  const runtimeYaml = "schema: pipeline.manifest.v0\nlanguage:\n  human_facing: en\n";
  writeText(join(dir, "pipeline.user.yaml"), userYaml);
  writeText(join(dir, ".claude/pipeline.yaml"), runtimeYaml);
  writeText(join(dir, NEUTRAL_MANIFEST), runtimeYaml);
  const cal = { schema: "pipeline.project.v1", project: "fixture", handover: "docs/state.md", verify: seededVerify };
  writeJson(join(dir, NEUTRAL_CALIBRATION), cal);
  writeJson(join(dir, LEGACY_CALIBRATION), cal);
  writeJson(join(dir, "project/critical-human-proof.json"), {
    schema: "pipeline.critical-human-proof-policy.v3",
    requiredKinds: ["push"],
    waivedKinds: [],
    trustAnchors: [{ keyReference: signer.keyReference, publicKeySha256: signer.pubSha }],
  });
  writeText(join(dir, "AGENTS.md"), "# Agents\n\nSee [architecture map](architecture/map/index.md).\n");
  writeText(join(dir, "docs/state.md"), "# State\n\n## Current state\n\n**Last updated:** 2026-12-11\n**Lifecycle phase:** no active feature\n\n## Next action\n\nNone.\n");
  for (const t of initialGreenfieldMapTargets("fresh")) writeText(join(dir, t.path), t.bytes);
  const commit = (msg) => {
    execFileSync("git", ["add", "."], { cwd: dir });
    execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", `${msg}\n\nDispatch: stage-0 (elephant)\nAI-Assisted: true`], { cwd: dir });
  };
  commit("chore(test): seed express mini repo");
  const common = join(dir, ".git");
  const receipt = createPoGateProfileReceipt({
    repositoryFingerprint: derivePoGateRepositoryFingerprint({ gitCommonDir: common, primaryRoot: dir }),
    primaryRoot: dir,
    sourceBytes: Buffer.from(userYaml),
    runtimeBytes: Buffer.from(runtimeYaml),
    updatedAt: "2026-12-11T00:00:00.000Z",
  });
  const receiptPath = poGateProfileReceiptPath(common);
  mkdirSync(dirname(receiptPath), { recursive: true, mode: 0o700 });
  writeFileSync(receiptPath, serializePoGateProfileReceipt(receipt), { mode: 0o600 });
  chmodSync(receiptPath, 0o600);
  const deps = {
    dir,
    now: () => "2026-12-11T15:00:00.000Z",
    toolchainPreflight: () => ({ results: [{ tool: "gitleaks", status: "ready" }, { tool: "osv-scanner", status: "ready" }, { tool: "semgrep", status: "ready" }] }),
    readToolDeferral: () => null,
    readHumanApprovalMode: () => ({ mode: approvalMode, source: "pipeline.user.yaml", key: "human_approval", scope: "global" }),
  };
  return { dir, signer, commit, deps };
}

test("C97-2 (a & b & c): express mini greenfield 1-command prepare -> sign -> approve-plan --enter-implementation, then follow-up inherit and additive ownedPaths/modules + ambiguous ownership refusal", async () => {
  const express = await import("./mini-express-plan.mjs");
  const { dir, signer, commit, deps } = seedExpressMiniRepo("gf-followup", { approvalMode: "signature" });
  try {
    // (a) Greenfield mini express plan
    const gfInputRel = "scratch/gf-input.json";
    writeJson(join(dir, gfInputRel), {
      schema: express.MINI_PLAN_INPUT_SCHEMA,
      featureId: "gf-mini",
      title: "Greenfield mini widget",
      problem: "Build a concise greenfield widget module without manual architecture JSON.",
      paths: ["src/widget.mjs"],
      tests: ["tests/app.test.mjs"],
      criteria: [
        { id: "AC-1", text: "WHEN renderWidget runs, THE SYSTEM SHALL return widget output. Journeys: initial render; repeat call. Asserts: output matches widget.", evidence: "tests/app.test.mjs" },
      ],
    });
    const prepGf = express.runPrepareMiniPlan({ dir, by: "Coordinator", inputPath: gfInputRel, deps, runSubcommand: runPipelineState });
    assert.equal(prepGf.ok, true, JSON.stringify(prepGf));
    assert.equal(prepGf.payload.schema, express.MINI_PLAN_PREPARED_SCHEMA);
    assert.equal(prepGf.payload.architectureAction, "generated-greenfield");
    assert.equal(prepGf.payload.approvalMode, "signature");
    assert.match(prepGf.payload.approveCommand, /--enter-implementation/u);
    assert.match(prepGf.payload.signCommand ?? "", /sign-intent/u);
    assert.equal(typeof prepGf.payload.poCommand, "string");
    assert.ok(prepGf.payload.poCommand.split(/\r?\n/u).every((line) => line.length <= 72), prepGf.payload.poCommand);
    assert.equal(prepGf.payload.awaitSignature?.actionKind, "plan");
    assert.equal(typeof prepGf.payload.awaitSignature?.poNow, "string");
    assert.equal(prepGf.payload.awaitSignature?.proofPath, prepGf.payload.proofPath);

    const requestRel = prepGf.payload.requestPath;
    const reqObj = JSON.parse(readFileSync(join(dir, requestRel), "utf8"));
    const proofRel = prepGf.payload.proofPath;
    writeJson(join(dir, proofRel), {
      schema: "pipeline.po-approval-proof.v1",
      intentSha256: reqObj.intentSha256,
      keyReference: signer.keyReference,
      publicKey: signer.pubPem,
      signatureBase64: sign(null, Buffer.from(reqObj.intentSha256, "utf8"), signer.pair.privateKey).toString("base64"),
    });
    commit("docs(spec): commit greenfield mini spec and prd");

    const fixtureHome = mkdtempSync(join(tmpdir(), "c97-2-deferral-home-"));
    const origHome = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
    for (const tool of ["gitleaks", "osv-scanner", "semgrep"]) recordToolDeferral(tool, "later", { homedirFn: () => fixtureHome });
    process.env.HOME = fixtureHome;
    process.env.USERPROFILE = fixtureHome;
    let entered;
    try {
      entered = captureState(() => runPipelineState([
        "approve-plan", "--mini-plan-approval-request", requestRel,
        "--enter-implementation", "--verify-command", "node --test tests/app.test.mjs",
      ], { dir, now: deps.now }));
    } finally {
      for (const [k, v] of Object.entries(origHome)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
      rmSync(fixtureHome, { recursive: true, force: true });
    }
    assert.equal(entered.code, 0, entered.out);
    const enterLine = entered.out.split("\n").find((l) => l.startsWith('{"schema":"pipeline.enter-implementation.v1"'));
    assert.ok(enterLine, entered.out);
    const enterReceipt = JSON.parse(enterLine);
    assert.equal(enterReceipt.schema, "pipeline.enter-implementation.v1");
    assert.equal(enterReceipt.phase, "implementation");
    assert.equal(existsSync(join(dir, "architecture/design-materialization.json")), true);
    assert.equal(existsSync(join(dir, "architecture/map/app.md")), true);
    assert.equal(enterReceipt.nextCommit.paths.includes("project/pipeline.json"), false);
    assert.equal(enterReceipt.nextCommit.paths.includes(".claude/pipeline.json"), false);
    assert.ok(enterReceipt.calibrationCommit, "calibrationCommit must be separated from nextCommit");
    assert.ok(enterReceipt.calibrationCommit.paths.includes("project/pipeline.json"));
    assert.ok(enterReceipt.calibrationCommit.paths.includes(".claude/pipeline.json"));

    // Implement gf-mini deliverables and close gf-mini cleanly in state so follow-up inherits closed predecessor
    writeText(join(dir, "src/widget.mjs"), "export function renderWidget() { return '<div/>'; }\n");
    writeText(join(dir, "tests/app.test.mjs"), "import assert from 'node:assert/strict';\nimport test from 'node:test';\nimport { renderWidget } from '../src/widget.mjs';\ntest('renderWidget', () => { assert.equal(renderWidget(), '<div/>'); });\n");
    const st1 = JSON.parse(readFileSync(join(dir, "project/pipeline-state.json"), "utf8"));
    st1.closedFeatures = [{ id: "gf-mini", planPath: prepGf.payload.planPath, closedAt: "2026-12-11T15:10:00.000Z", forCommit: null }];
    delete st1.activeFeature;
    delete st1.planApproval;
    delete st1.planSubmission;
    delete st1.planPresentation;
    delete st1.miniPlanApproval;
    delete st1.continuity;
    st1.planApproved = false;
    writeJson(join(dir, "project/pipeline-state.json"), st1);
    commit("chore(arch): settle gf-mini materialization");

    // (b) Follow-up mini inherit (all paths already owned by app)
    const inhInputRel = "scratch/inherit-input.json";
    writeJson(join(dir, inhInputRel), {
      schema: express.MINI_PLAN_INPUT_SCHEMA,
      featureId: "inherit-mini",
      title: "Follow-up inherited helper",
      problem: "Add helper inside existing src/ directory.",
      paths: ["src/helper.mjs"],
      tests: ["tests/app.test.mjs"],
      criteria: [
        { id: "AC-1", text: "WHEN helper runs, THE SYSTEM SHALL return ok.", evidence: "tests/app.test.mjs" },
      ],
    });
    const prepInh = express.runPrepareMiniPlan({ dir, by: "Coordinator", inputPath: inhInputRel, deps, runSubcommand: runPipelineState });
    assert.equal(prepInh.ok, true, JSON.stringify(prepInh));
    assert.equal(prepInh.payload.architectureAction, "inherited");
    assert.doesNotMatch(readFileSync(join(dir, prepInh.payload.prdPath ?? prepInh.payload.planPath), "utf8"), /pipeline-architecture-design/u);
    const reqInh = JSON.parse(readFileSync(join(dir, prepInh.payload.requestPath), "utf8"));
    writeJson(join(dir, prepInh.payload.proofPath), {
      schema: "pipeline.po-approval-proof.v1",
      intentSha256: reqInh.intentSha256,
      keyReference: signer.keyReference,
      publicKey: signer.pubPem,
      signatureBase64: sign(null, Buffer.from(reqInh.intentSha256, "utf8"), signer.pair.privateKey).toString("base64"),
    });
    commit("docs(spec): commit inherited mini spec and prd");
    const enterInh = captureState(() => runPipelineState(["approve-plan", "--mini-plan-approval-request", prepInh.payload.requestPath, "--enter-implementation"], deps));
    assert.equal(enterInh.code, 0, enterInh.out);
    assert.equal(JSON.parse(readFileSync(join(dir, "project/pipeline-state.json"), "utf8")).activeFeature.phase, "implementation");

    // Close inherit-mini and test (c) ownedPaths auto-growth + extendModules + addModules + ambiguous refusal
    writeText(join(dir, "src/helper.mjs"), "export function helper() { return 'ok'; }\n");
    const st2 = JSON.parse(readFileSync(join(dir, "project/pipeline-state.json"), "utf8"));
    st2.closedFeatures.push({ id: "inherit-mini", planPath: prepInh.payload.planPath, closedAt: "2026-12-11T15:20:00.000Z", forCommit: null });
    delete st2.activeFeature; delete st2.planApproval; delete st2.planSubmission; delete st2.planPresentation; delete st2.miniPlanApproval; delete st2.continuity;
    st2.planApproved = false;
    writeJson(join(dir, "project/pipeline-state.json"), st2);
    commit("chore(state): close inherit-mini");

    // Single-module auto-growth for unowned lib/new-util.mjs
    const growInputRel = "scratch/grow-input.json";
    writeJson(join(dir, growInputRel), {
      schema: express.MINI_PLAN_INPUT_SCHEMA,
      featureId: "grow-mini",
      title: "Auto-grow sole module",
      problem: "Add lib/new-util.mjs to sole existing module.",
      paths: ["lib/new-util.mjs"],
      tests: ["tests/app.test.mjs"],
      criteria: [{ id: "AC-1", text: "WHEN util runs, THE SYSTEM SHALL succeed.", evidence: "tests/app.test.mjs" }],
    });
    const prepGrow = express.runPrepareMiniPlan({ dir, by: "Coordinator", inputPath: growInputRel, deps, runSubcommand: runPipelineState });
    assert.equal(prepGrow.ok, true, JSON.stringify(prepGrow));
    assert.equal(prepGrow.payload.architectureAction, "extended-predecessor");
    assert.match(readFileSync(join(dir, prepGrow.payload.planPath), "utf8"), /lib\/new-util\.mjs/u);

    // Clear draft grow-mini without approving and test addModules -> 2 modules -> MINI-PLAN-AMBIGUOUS-MODULE-OWNERSHIP
    const st3 = JSON.parse(readFileSync(join(dir, "project/pipeline-state.json"), "utf8"));
    delete st3.activeFeature; delete st3.planSubmission; delete st3.planPresentation; delete st3.continuity;
    writeJson(join(dir, "project/pipeline-state.json"), st3);

    const addInputRel = "scratch/add-mod-input.json";
    writeJson(join(dir, addInputRel), {
      schema: express.MINI_PLAN_INPUT_SCHEMA,
      featureId: "add-mod-mini",
      title: "Add cli module",
      problem: "Extend app and add cli module.",
      paths: ["cli/run.mjs"],
      tests: ["tests/cli.test.mjs"],
      criteria: [{ id: "AC-1", text: "WHEN cli runs, THE SYSTEM SHALL exit 0.", evidence: "tests/cli.test.mjs" }],
      architecture: {
        mode: "extend",
        extendModules: [{ id: "app", addOwnedPaths: ["shared/**"] }],
        addModules: [{
          id: "cli",
          responsibility: "CLI entry module",
          ownedPaths: ["cli/**"],
          publicContracts: ["cli/run.mjs"],
          allowedDependencies: ["app"],
          verificationEntryPoints: ["tests/cli.test.mjs"],
        }],
      },
    });
    const prepAdd = express.runPrepareMiniPlan({ dir, by: "Coordinator", inputPath: addInputRel, deps, runSubcommand: runPipelineState });
    assert.equal(prepAdd.ok, true, JSON.stringify(prepAdd));
    assert.equal(prepAdd.payload.architectureAction, "extended-predecessor");
    const reqAdd = JSON.parse(readFileSync(join(dir, prepAdd.payload.requestPath), "utf8"));
    writeJson(join(dir, prepAdd.payload.proofPath), {
      schema: "pipeline.po-approval-proof.v1",
      intentSha256: reqAdd.intentSha256,
      keyReference: signer.keyReference,
      publicKey: signer.pubPem,
      signatureBase64: sign(null, Buffer.from(reqAdd.intentSha256, "utf8"), signer.pair.privateKey).toString("base64"),
    });
    commit("docs(spec): commit add-mod-mini");
    const enterAdd = captureState(() => runPipelineState(["approve-plan", "--mini-plan-approval-request", prepAdd.payload.requestPath, "--enter-implementation"], deps));
    assert.equal(enterAdd.code, 0, enterAdd.out);
    assert.equal(existsSync(join(dir, "architecture/map/cli.md")), true);

    writeText(join(dir, "cli/run.mjs"), "export function runCli() { return 0; }\n");
    writeText(join(dir, "tests/cli.test.mjs"), "import assert from 'node:assert/strict';\nimport test from 'node:test';\nimport { runCli } from '../cli/run.mjs';\ntest('runCli', () => { assert.equal(runCli(), 0); });\n");
    const st4 = JSON.parse(readFileSync(join(dir, "project/pipeline-state.json"), "utf8"));
    st4.closedFeatures.push({ id: "add-mod-mini", planPath: prepAdd.payload.planPath, closedAt: "2026-12-11T15:30:00.000Z", forCommit: null });
    delete st4.activeFeature; delete st4.planApproval; delete st4.planSubmission; delete st4.planPresentation; delete st4.miniPlanApproval; delete st4.continuity;
    st4.planApproved = false;
    writeJson(join(dir, "project/pipeline-state.json"), st4);
    commit("chore(state): close add-mod-mini");

    const ambigRes = express.deriveMiniArchitectureDesign({
      rootDir: dir,
      featureId: "ambig-mini",
      planPath: "specs/ambig-mini/prd_ambig-mini.md",
      paths: ["unowned/foo.mjs"],
      tests: ["tests/app.test.mjs"],
      architecture: {},
      state: st4,
    });
    assert.equal(ambigRes.ok, false);
    assert.equal(ambigRes.code, "MINI-PLAN-AMBIGUOUS-MODULE-OWNERSHIP");
    assert.deepEqual(ambigRes.unownedPaths, ["unowned/foo.mjs"]);
    assert.deepEqual([...ambigRes.existingModules].sort(), ["app", "cli"]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("C97-2 (d): adopted repo mini adds a module via 1 signature while keeping brownfield baseline.json byte-identical", async () => {
  const express = await import("./mini-express-plan.mjs");
  const { parseArchitectureDesign, architectureDesignTargets } = await import("./architecture-design.mjs");
  const { dir, signer, commit, deps } = seedExpressMiniRepo("adopted-mini", { approvalMode: "signature", verify: "node --test tests/ui.test.mjs" });
  try {
    for (const t of initialGreenfieldMapTargets("fresh")) rmSync(join(dir, t.path), { force: true });
    const coreMod = {
      id: "core", responsibility: "Core module", nonResponsibilities: ["UI"], ownedPaths: ["src/core/**"],
      publicContracts: ["src/core/index.mjs"], allowedDependencies: [], authorityEffects: [],
      verificationEntryPoints: ["tests/core.test.mjs"], adrReferences: [],
    };
    const existingFitness = {
      schema: "pipeline.fitness-model.v1",
      profileId: "adopted-app",
      revision: 1,
      modules: [{ id: "core", ownedPaths: coreMod.ownedPaths, allowedDependencies: [], authorityEffects: [], verificationEntryPoints: coreMod.verificationEntryPoints }],
      allowedBoundaryCrossings: [{ from: "core", to: "legacy" }],
      antiFragmentationPolicy: { rejectTrivialFacades: true },
      sizeBudgets: { maxFileLines: 300, maxModuleLines: 1200 },
    };
    const brownfieldBaselineText = `${JSON.stringify({
      schema: "pipeline.architecture-baseline.v1",
      baselineRevision: 1,
      acceptedViolations: [{ classId: 2, target: "src/legacy.mjs", ruleId: "legacy" }],
      ratchetMetrics: { totalAcceptedViolations: 1, cycleCount: 0, boundaryCrossingsCount: 0 },
    }, null, 2)}\n`;
    const baseDesign = parseArchitectureDesign(`\`\`\`pipeline-architecture-design\n${JSON.stringify({
      schema: "pipeline.architecture-design.v1",
      repositoryKind: "greenfield",
      disposition: { decision: "approved-scoped", scope: ["src/", "tests/", "architecture/", "specs/"], rationale: "Base adopted" },
      modules: [coreMod],
      implementationSurface: ["src/core/index.mjs"],
      fitnessModel: existingFitness,
    })}\n\`\`\``);
    for (const t of architectureDesignTargets(baseDesign)) {
      writeText(join(dir, t.path), t.path === "architecture/baseline.json" ? brownfieldBaselineText : t.bytes);
    }
    writeJson(join(dir, "architecture/adoption-state.json"), { schema: "pipeline.adoption-state.v1", state: "approved-scoped", scope: ["src/", "tests/", "architecture/", "specs/"] });
    commit("chore(arch): seed adopted repo");

    const inputRel = "scratch/adopted-mini.json";
    writeJson(join(dir, inputRel), {
      schema: express.MINI_PLAN_INPUT_SCHEMA,
      featureId: "adopted-ui",
      title: "Add adopted UI module",
      problem: "Add UI module on top of existing adopted core module.",
      paths: ["src/ui/view.mjs"],
      tests: ["tests/ui.test.mjs"],
      criteria: [{ id: "AC-1", text: "WHEN view renders, THE SYSTEM SHALL output view html. [not user-facing: pure SSR helper]", evidence: "tests/ui.test.mjs" }],
      architecture: {
        mode: "extend",
        addModules: [{ id: "ui", responsibility: "UI module", ownedPaths: ["src/ui/**"], publicContracts: ["src/ui/view.mjs"], allowedDependencies: ["core"], verificationEntryPoints: ["tests/ui.test.mjs"] }],
      },
    });
    const prep = express.runPrepareMiniPlan({ dir, by: "Coordinator", inputPath: inputRel, deps, runSubcommand: runPipelineState });
    assert.equal(prep.ok, true, JSON.stringify(prep));
    assert.equal(prep.payload.architectureAction, "extended-adopted");
    const req = JSON.parse(readFileSync(join(dir, prep.payload.requestPath), "utf8"));
    writeJson(join(dir, prep.payload.proofPath), {
      schema: "pipeline.po-approval-proof.v1",
      intentSha256: req.intentSha256,
      keyReference: signer.keyReference,
      publicKey: signer.pubPem,
      signatureBase64: sign(null, Buffer.from(req.intentSha256, "utf8"), signer.pair.privateKey).toString("base64"),
    });
    commit("docs(spec): commit adopted-ui spec and prd");
    const entered = captureState(() => runPipelineState(["approve-plan", "--mini-plan-approval-request", prep.payload.requestPath, "--enter-implementation"], deps));
    assert.equal(entered.code, 0, entered.out);
    assert.equal(readFileSync(join(dir, "architecture/baseline.json"), "utf8"), brownfieldBaselineText, "baseline.json must remain byte-identical");
    assert.equal(existsSync(join(dir, "architecture/map/ui.md")), true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("C97-2 (e & f & g): chat-mode mini enter-implementation, non-mini/input refusals, inspect routing, and unmocked enter-implementation", async () => {
  const express = await import("./mini-express-plan.mjs");
  const { dir, commit, deps } = seedExpressMiniRepo("chat-mini", { approvalMode: "chat", verify: "node --test tests/app.test.mjs" });
  try {
    // (f) Invalid input & placeholder refusals
    const badInput = express.validateMiniPlanInput({
      schema: express.MINI_PLAN_INPUT_SCHEMA,
      featureId: "bad-feat",
      title: "TODO: placeholder title",
      problem: "Valid problem.",
      paths: ["../outside.mjs"],
      criteria: [{ id: "AC-1", text: "Works", evidence: "tests/app.test.mjs" }],
    });
    assert.equal(badInput.ok, false);

    // (e) Chat mode prepare-mini-plan + inspect routing + approve-plan --by PO --enter-implementation
    const chatInputRel = "scratch/chat-input.json";
    writeJson(join(dir, chatInputRel), {
      schema: express.MINI_PLAN_INPUT_SCHEMA,
      featureId: "chat-mini",
      title: "Chat mode mini feature",
      problem: "Deliver chat-approved mini feature cleanly.",
      paths: ["src/chat.mjs"],
      tests: ["tests/app.test.mjs"],
      criteria: [{ id: "AC-1", text: "WHEN chat runs, THE SYSTEM SHALL return ok.", evidence: "tests/app.test.mjs" }],
    });
    const prep = express.runPrepareMiniPlan({ dir, by: "Coordinator", inputPath: chatInputRel, deps, runSubcommand: runPipelineState });
    assert.equal(prep.ok, true, JSON.stringify(prep));
    assert.equal(prep.payload.approvalMode, "chat");
    assert.match(prep.payload.approveCommand, /approve-plan --by "Coordinator" --enter-implementation/u);
    commit("docs(spec): commit chat-mini spec and prd");

    // Non-mini refusal + --verify-command without --enter-implementation refusal (without mutating State)
    const beforeState = readFileSync(join(dir, "project/pipeline-state.json"), "utf8");
    const parsedState = JSON.parse(beforeState);
    parsedState.selectedProfile = "feature";
    parsedState.planSubmission.profile = "feature";
    parsedState.planPresentation.submissionSha256 = sha256CanonicalJson(parsedState.planSubmission);
    writeJson(join(dir, "project/pipeline-state.json"), parsedState);
    const nonMiniRefusal = captureState(() => runPipelineState(["approve-plan", "--by", "PO", "--enter-implementation"], deps));
    assert.equal(nonMiniRefusal.code, 2, nonMiniRefusal.out);
    assert.match(nonMiniRefusal.out, /APPROVE-PLAN-ENTER-MINI-ONLY/u);
    assert.equal(JSON.parse(readFileSync(join(dir, "project/pipeline-state.json"), "utf8")).planApproved, false);

    // Restore mini submission
    writeText(join(dir, "project/pipeline-state.json"), beforeState);
    const verifyWithoutEnter = captureState(() => runPipelineState(["approve-plan", "--by", "PO", "--verify-command", "node --test tests/app.test.mjs"], deps));
    assert.equal(verifyWithoutEnter.code, 2, verifyWithoutEnter.out);
    assert.match(verifyWithoutEnter.out, /APPROVE-PLAN-VERIFY-REQUIRES-ENTER/u);

    // (g) Approve without --enter-implementation, then check inspect routing and real unmocked enter-implementation
    const approvedOnly = captureState(() => runPipelineState(["approve-plan", "--by", "PO"], deps));
    assert.equal(approvedOnly.code, 0, approvedOnly.out);
    const inspectedConfigured = JSON.parse(captureState(() => runPipelineState(["inspect"], deps)).out);
    assert.equal(inspectedConfigured.nextAction?.kind, "command");
    assert.equal(inspectedConfigured.nextAction?.argv?.[1], "enter-implementation");

    // Also verify missing verify calibration asks for enter-implementation --verify-command
    const calPath = join(dir, "project/pipeline.json");
    const legacyCalPath = join(dir, ".claude/pipeline.json");
    const origCal = readFileSync(calPath, "utf8");
    const origLegacyCal = readFileSync(legacyCalPath, "utf8");
    rmSync(calPath);
    rmSync(legacyCalPath);
    const inspectedUnconfigured = JSON.parse(captureState(() => runPipelineState(["inspect"], deps)).out);
    assert.equal(inspectedUnconfigured.nextAction?.kind, "collect-input");
    assert.match(inspectedUnconfigured.nextAction?.guidance ?? "", /enter-implementation --verify-command/u);
    writeText(calPath, origCal);
    writeText(legacyCalPath, origLegacyCal);

    // Real unmocked enter-implementation (no deps.architectureEntryReadiness!) materializes and enters implementation
    const realEnter = captureState(() => runPipelineState(["enter-implementation"], deps));
    assert.equal(realEnter.code, 0, realEnter.out);
    const realReceipt = JSON.parse(realEnter.out.trim().split("\n").pop());
    assert.equal(realReceipt.phase, "implementation");
    assert.equal(realReceipt.steps.find((s) => s.step === "materialize-architecture")?.status, "done");
    assert.equal(existsSync(join(dir, "architecture/design-materialization.json")), true);

    // Conflict & already-approved refusals + handleStateVerb_40 + CLI prepare-mini-plan.mjs
    const alreadyApproved = express.runPrepareMiniPlan({ dir, by: "Coordinator", inputPath: chatInputRel, deps, runSubcommand: runPipelineState });
    assert.equal(alreadyApproved.ok, false);
    assert.equal(alreadyApproved.code, "MINI-PLAN-ALREADY-APPROVED");

    const otherInputRel = "scratch/other-input.json";
    writeJson(join(dir, otherInputRel), {
      schema: express.MINI_PLAN_INPUT_SCHEMA,
      featureId: "other-mini",
      title: "Other mini",
      problem: "Should be refused while chat-mini is active.",
      paths: ["src/other.mjs"],
      tests: ["tests/app.test.mjs"],
      criteria: [{ id: "AC-1", text: "WHEN other runs, THE SYSTEM SHALL return ok.", evidence: "tests/app.test.mjs" }],
    });
    const activeConflict = express.runPrepareMiniPlan({ dir, by: "Coordinator", inputPath: otherInputRel, deps, runSubcommand: runPipelineState });
    assert.equal(activeConflict.ok, false);
    assert.equal(activeConflict.code, "MINI-PLAN-ACTIVE-FEATURE-CONFLICT");

    const c3416 = await import("../scripts/pipeline-state-c34-16.mjs");
    assert.equal(typeof c3416.handleStateVerb_40, "function");
    const cliPrep = spawnSync(process.execPath, [resolve(CLONE_ROOT, "plugins/pipeline-core/scripts/prepare-mini-plan.mjs"), "--root", dir, "--by", "Coordinator", "--input", otherInputRel], { encoding: "utf8" });
    assert.equal(cliPrep.status, 2);
    assert.match(cliPrep.stderr, /MINI-PLAN-ACTIVE-FEATURE-CONFLICT/u);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("C100-1: multi-feature approved mini with covered prior Goldfish dispatch records admits mini-direct Critic reviews and refuses unattested/uncovered controls", () => {
  const miniRepo = makeGovernedRepo("c100-1-multi", { profile: "mini" });
  try {
    const specBody = "# Spec\n\n| Field | Value |\n| --- | --- |\n| Risk class | low |\n\n- AC-1: Multi-feature mini direct Critic works.\n";
    writeText(join(miniRepo.dir, "specs/mini-feat/spec.md"), specBody);
    miniRepo.state.planSubmission.specSha256 = hash(Buffer.from(specBody, "utf8"));
    miniRepo.state.planApproval.submissionSha256 = sha256CanonicalJson(miniRepo.state.planSubmission);
    miniRepo.state.planApproval.poGateAuthority.specSha256 = miniRepo.state.planSubmission.specSha256;
    writeJson(join(miniRepo.dir, "project/pipeline-state.json"), miniRepo.state);
    writeText(join(miniRepo.dir, "project/pipeline.yaml"), "schema: pipeline.manifest.v0\n");
    writeText(join(miniRepo.dir, ".claude/pipeline.yaml"), "schema: pipeline.manifest.v0\n");
    writeText(join(miniRepo.dir, "specs/mini-feat/acceptance.md"), "# Acceptance\n");
    mkdirSync(join(miniRepo.dir, "evidence"), { recursive: true });
    const reg = registerFeaturePackage({ root: miniRepo.dir, state: miniRepo.state, readAcceptedDeliveryContract: () => ({ ok: false, code: "CAC-ENVELOPE-UNAVAILABLE" }) });
    assert.equal(reg.status, "registered", JSON.stringify(reg));
    gitCommit(miniRepo.dir, "docs(mini): register mini feature lifecycle");

    writeText(join(miniRepo.dir, "src/prior/helper.mjs"), "export const prior = 1;\n");
    gitCommit(miniRepo.dir, "feat(prior): prior closed feature\n\nDispatch: PRIOR-1 (goldfish)\nAI-Assisted: true");
    const priorCommit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: miniRepo.dir, encoding: "utf8" }).trim();
    const priorText = "prior done";
    writeJson(join(miniRepo.dir, "evidence/dispatch-record-PRIOR-1.json"), {
      schema: "pipeline.dispatch-record.v4",
      taskId: "PRIOR-1",
      agentType: "goldfish-implementor",
      model: "claude-sonnet-5",
      effort: "medium",
      rulesetSha: "0.7.0",
      dispatcher: "Elephant",
      runner: "claude",
      candidateCommit: priorCommit,
      resultSha256: hash(Buffer.from(priorText, "utf8")),
      outcome: "completed",
      outcomeClassification: { schema: "pipeline.dispatch-outcome-classification.v1", kind: "authored-commit" },
      commits: [priorCommit],
      log: [{ phase: "implement", toolUseCount: 1 }],
      report: { text: priorText, changedFiles: ["src/prior/helper.mjs"] },
      criticSkip: {
        schema: CRITIC_SKIP_SCHEMA,
        trigger: { schema: CRITIC_TRIGGER_INPUT_SCHEMA, rigorLevel: 0, riskClass: "low", riskFlag: false, diff: { mechanical: false, architecture: false, guardrails: false, security: false } },
        appliedRow: "T5",
      },
    });
    gitCommit(miniRepo.dir, "chore(evidence): record prior covered dispatch");
    const base = execFileSync("git", ["rev-parse", "HEAD"], { cwd: miniRepo.dir, encoding: "utf8" }).trim();

    writeText(join(miniRepo.dir, "src/auth/mini-direct.mjs"), "export const mini = 1;\n");
    gitCommit(miniRepo.dir, "feat(mini): direct elephant implementation\n\nDispatch: stage-0 (elephant)\nAI-Assisted: true");
    const finalHead = execFileSync("git", ["rev-parse", "HEAD"], { cwd: miniRepo.dir, encoding: "utf8" }).trim();

    const diagnostic = produceCriticDiagnostic({
      root: miniRepo.dir,
      candidate: finalHead,
      specPath: "specs/mini-feat/spec.md",
      guardrailPaths: [],
      command: [process.execPath, "-e", "process.exit(0)"],
      logPath: "specs/mini-feat/evidence/targeted.log",
    });
    writeJson(join(miniRepo.dir, "specs/mini-feat/evidence/diagnostic.json"), diagnostic);
    const addedDiag = addCriticDiagnosticEvidence({
      root: miniRepo.dir,
      state: miniRepo.state,
      path: "specs/mini-feat/evidence/diagnostic.json",
      readAcceptedDeliveryContract: () => ({ ok: false, code: "CAC-ENVELOPE-UNAVAILABLE" }),
    });
    assert.equal(addedDiag.status, "diagnostic-added", JSON.stringify(addedDiag));
    gitCommit(miniRepo.dir, "chore(evidence): register diagnostic evidence");

    // (a) resolveMiniDirectTaskId resolves canonical mini-direct-<featureId>
    assert.equal(criticSkipRange.resolveMiniDirectTaskId(miniRepo.dir, { baseCommit: base, candidateCommit: finalHead }), "mini-direct-mini-feat");

    // (b) evaluateReviewAdmission admits mini-direct-candidate
    const admitted = evaluateReviewAdmission({ root: miniRepo.dir, taskId: "mini-direct-mini-feat", baseCommit: base, candidateCommit: finalHead });
    assert.equal(admitted.ok, true, admitted.readFindings.join("\n"));
    assert.equal(admitted.admittedCount, 1);
    assert.equal(admitted.admittedRecordKind, "mini-direct-candidate");

    // (c) createLocalDispatchEvidenceBinding succeeds both with and without baseCommit with identical snapshotId
    const bindingWithBase = criticSkipRange.createLocalDispatchEvidenceBinding({
      root: miniRepo.dir,
      taskId: "mini-direct-mini-feat",
      reviewCandidateCommit: finalHead,
      baseCommit: base,
    });
    const bindingWithoutBase = criticSkipRange.createLocalDispatchEvidenceBinding({
      root: miniRepo.dir,
      taskId: "mini-direct-mini-feat",
      reviewCandidateCommit: finalHead,
    });
    assert.equal(bindingWithBase.taskId, "mini-direct-mini-feat");
    assert.equal(bindingWithBase.assurance, "orchestrator-attested");
    assert.equal(bindingWithoutBase.snapshotId, bindingWithBase.snapshotId);
    assert.equal(JSON.stringify(bindingWithoutBase), JSON.stringify(bindingWithBase));

    // (d) preflightCriticDispatchWithAdmitRequest auto-resolves taskId when --task-id is omitted
    const preflightArgs = parseCriticDispatchPreflightArgs([
      "--root", miniRepo.dir,
      "--base", base,
      "--candidate", finalHead,
      "--spec", "specs/mini-feat/spec.md",
      "--evidence", "specs/mini-feat/evidence/diagnostic.json",
    ]);
    const preflighted = preflightCriticDispatchWithAdmitRequest(preflightArgs);
    assert.equal(preflighted.status, "packet-ready", JSON.stringify(preflighted));
    assert.equal(preflighted.admitRequest?.taskId, "mini-direct-mini-feat");
    assert.equal(preflighted.taskIdResolution, undefined);

    // (e) Negative control 1: wrong taskId fails with actionable hint naming mini-direct-<featureId>
    const wrongTask = evaluateReviewAdmission({ root: miniRepo.dir, taskId: "custom-mini-task", baseCommit: base, candidateCommit: finalHead });
    assert.equal(wrongTask.ok, false);
    assert.match(wrongTask.readFindings.join("\n"), /mini-direct-mini-feat/u);

    // (f) Negative control 2: unattested Goldfish trailer in base..candidate causes all three to refuse
    writeText(join(miniRepo.dir, "src/auth/ghost.mjs"), "export const ghost = 1;\n");
    gitCommit(miniRepo.dir, "feat(mini): unattested goldfish slice\n\nDispatch: GHOST-1 (goldfish)\nAI-Assisted: true");
    const ghostHead = execFileSync("git", ["rev-parse", "HEAD"], { cwd: miniRepo.dir, encoding: "utf8" }).trim();
    assert.equal(criticSkipRange.resolveMiniDirectTaskId(miniRepo.dir, { baseCommit: base, candidateCommit: ghostHead }), null);
    const ghostAdmitted = evaluateReviewAdmission({ root: miniRepo.dir, taskId: "mini-direct-mini-feat", baseCommit: base, candidateCommit: ghostHead });
    assert.equal(ghostAdmitted.ok, false);
    assert.throws(() => criticSkipRange.createLocalDispatchEvidenceBinding({
      root: miniRepo.dir,
      taskId: "mini-direct-mini-feat",
      reviewCandidateCommit: ghostHead,
      baseCommit: base,
    }), { code: "LDE-SOURCE-RECORD-MISSING" });

    // (g) Negative control 3: uncovered Critic-required Goldfish record in evidence/ causes all three to refuse
    writeJson(join(miniRepo.dir, "evidence/dispatch-record-UNCOVERED-1.json"), {
      schema: "pipeline.dispatch-record.v4",
      taskId: "UNCOVERED-1",
      agentType: "goldfish-implementor",
      model: "claude-sonnet-5",
      effort: "medium",
      rulesetSha: "0.7.0",
      dispatcher: "Elephant",
      runner: "claude",
      candidateCommit: finalHead,
      resultSha256: hash(Buffer.from("uncovered", "utf8")),
      outcome: "completed",
      outcomeClassification: { schema: "pipeline.dispatch-outcome-classification.v1", kind: "authored-commit" },
      commits: [finalHead],
      log: [{ phase: "implement", toolUseCount: 1 }],
      report: { text: "uncovered", changedFiles: ["src/auth/mini-direct.mjs"] },
      criticRequired: {
        schema: CRITIC_REQUIRED_SCHEMA,
        trigger: { schema: CRITIC_TRIGGER_INPUT_SCHEMA, rigorLevel: 2, riskClass: "low", riskFlag: false, diff: { mechanical: false, architecture: false, guardrails: false, security: false } },
        appliedRow: "T3",
      },
    });
    assert.equal(criticSkipRange.resolveMiniDirectTaskId(miniRepo.dir, { baseCommit: base, candidateCommit: finalHead }), null);
    const uncoveredAdmitted = evaluateReviewAdmission({ root: miniRepo.dir, taskId: "mini-direct-mini-feat", baseCommit: base, candidateCommit: finalHead });
    assert.equal(uncoveredAdmitted.ok, false);
    assert.throws(() => criticSkipRange.createLocalDispatchEvidenceBinding({
      root: miniRepo.dir,
      taskId: "mini-direct-mini-feat",
      reviewCandidateCommit: finalHead,
      baseCommit: base,
    }), { code: "LDE-SOURCE-RECORD-MISSING" });
  } finally { rmSync(miniRepo.dir, { recursive: true, force: true }); }
});

test("C101-A (a): session-authority catalogue with initial-planning queueHead succeeds on set-phase implementation and approve-plan --enter-implementation (including materialize-architecture)", async () => {
  const express = await import("./mini-express-plan.mjs");
  const parent = nativeContractFixtureParent();
  const dir = mkdtempSync(join(parent, "c101-a-cat-"));
  const signer = createTestSigner("po-key");
  const fixtureHome = mkdtempSync(join(tmpdir(), "c101-a-deferral-"));
  const origHome = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  for (const tool of ["gitleaks", "osv-scanner", "semgrep"]) recordToolDeferral(tool, "later", { homedirFn: () => fixtureHome });
  try {
    assert.equal(typeof onboardingContinuity.exitContinuityCompanionScope, "function", "exitContinuityCompanionScope must be exported from onboarding-continuity.mjs");
    assert.equal(continuityCompanionContextScope.run({ synthetic: true }, () => onboardingContinuity.exitContinuityCompanionScope(() => continuityCompanionContextScope.getStore())), undefined);

    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
    execFileSync("git", ["config", "user.name", "Test"], { cwd: dir });
    execFileSync("git", ["config", "user.email", "test@example.invalid"], { cwd: dir });
    writeText(join(dir, ".gitignore"), "scratch/\nproject/pipeline-state.json\n.claude/pipeline-state.json\n");
    const scope = createGovernanceScopeController();
    const plan = scope.planDecision({ rootDir: dir, decision: "enroll", by: "test" });
    scope.applyDecision(plan, { activate: true, planSha256: plan.planSha256 });
    const userYaml = "schema: pipeline.user.v1\nlanguage:\n  human_facing: en\n  agent_facing: en\ngates:\n  human_approval: signature\n";
    const runtimeYaml = "schema: pipeline.manifest.v0\nlanguage:\n  human_facing: en\n";
    writeText(join(dir, "pipeline.user.yaml"), userYaml);
    writeText(join(dir, ".claude/pipeline.yaml"), runtimeYaml);
    writeText(join(dir, NEUTRAL_MANIFEST), runtimeYaml);
    const cal = { schema: "pipeline.project.v1", project: "fixture", handover: "docs/state.md", verify: "node --test tests/app.test.mjs" };
    writeJson(join(dir, NEUTRAL_CALIBRATION), cal);
    writeJson(join(dir, LEGACY_CALIBRATION), cal);
    writeJson(join(dir, "project/critical-human-proof.json"), { schema: "pipeline.critical-human-proof-policy.v3", requiredKinds: ["push"], waivedKinds: [], trustAnchors: [{ keyReference: signer.keyReference, publicKeySha256: signer.pubSha }] });
    for (const target of initialGreenfieldMapTargets("fresh")) writeText(join(dir, target.path), target.bytes);
    const agentEntry = initialGreenfieldAgentEntryTarget("fresh");
    writeText(join(dir, agentEntry.path), agentEntry.bytes);
    for (const target of initialGreenfieldDecisionRecordTargets("fresh")) writeText(join(dir, target.path), target.bytes);
    writeText(join(dir, "docs/state.md"), "# State\n\n## Current state\n\n**Last updated:** 2026-12-11\n**Lifecycle phase:** no active feature\n\n## Next action\n\nNone.\n");
    const commit = (msg) => {
      execFileSync("git", ["add", "."], { cwd: dir });
      execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", `${msg}\n\nDispatch: stage-0 (elephant)\nAI-Assisted: true`], { cwd: dir });
    };
    commit("chore(test): seed catalogue repo");
    const common = join(dir, ".git");
    const receipt = createPoGateProfileReceipt({
      repositoryFingerprint: derivePoGateRepositoryFingerprint({ gitCommonDir: common, primaryRoot: dir }),
      primaryRoot: dir,
      sourceBytes: Buffer.from(userYaml),
      runtimeBytes: Buffer.from(runtimeYaml),
      updatedAt: "2026-12-11T00:00:00.000Z",
    });
    const receiptPath = poGateProfileReceiptPath(common);
    mkdirSync(dirname(receiptPath), { recursive: true, mode: 0o700 });
    writeFileSync(receiptPath, serializePoGateProfileReceipt(receipt), { mode: 0o600 });
    chmodSync(receiptPath, 0o600);

    const gfInputRel = "scratch/c101-gf-input.json";
    writeJson(join(dir, gfInputRel), {
      schema: express.MINI_PLAN_INPUT_SCHEMA,
      featureId: "cat-mini",
      title: "Catalogue mini feature",
      problem: "Verify initial-planning queueHead under session-authority catalogue.",
      paths: ["src/widget.mjs"],
      tests: ["tests/app.test.mjs"],
      criteria: [{ id: "AC-1", text: "WHEN renderWidget runs, THE SYSTEM SHALL return ok.", evidence: "tests/app.test.mjs" }],
    });
    const now = () => "2026-12-11T15:00:00.000Z";
    process.env.HOME = fixtureHome;
    process.env.USERPROFILE = fixtureHome;
    const prep = express.runPrepareMiniPlan({ dir, by: "Coordinator", inputPath: gfInputRel, deps: { dir, now }, runSubcommand: runPipelineState });
    assert.equal(prep.ok, true, JSON.stringify(prep));

    const reqObj = JSON.parse(readFileSync(join(dir, prep.payload.requestPath), "utf8"));
    writeJson(join(dir, prep.payload.proofPath), {
      schema: "pipeline.po-approval-proof.v1",
      intentSha256: reqObj.intentSha256,
      keyReference: signer.keyReference,
      publicKey: signer.pubPem,
      signatureBase64: sign(null, Buffer.from(reqObj.intentSha256, "utf8"), signer.pair.privateKey).toString("base64"),
    });
    commit("docs(spec): commit mini spec and prd");

    // Set continuity.queueHead.packageId = "initial-planning" and initialize real session-authority/catalogue.json
    const st = JSON.parse(readFileSync(join(dir, "project/pipeline-state.json"), "utf8"));
    st.continuity.queueHead = { packageId: "initial-planning", actionId: "review-plan", nextAction: "review", productRetryCount: 0, environmentRerouteCount: 0, dispatch: null };
    writeJson(join(dir, "project/pipeline-state.json"), st);
    const repository = inspectSignedDescriptorCustodyRepository(dir);
    assert.equal(initializeSessionAuthorityRegistry({ repository }, createSessionAuthorityParticipantPorts({ repository })).status, "initialized");

    const entered = captureState(() => runPipelineState([
      "approve-plan", "--mini-plan-approval-request", prep.payload.requestPath, "--enter-implementation",
    ], { dir, now }));
    assert.equal(entered.code, 0, entered.out);
    assert.doesNotMatch(entered.out, /SDC-AUTHORITY-CAS|SDC-AUTHORITY-UNAVAILABLE/u, entered.out);
    const afterEnter = JSON.parse(readFileSync(join(dir, "project/pipeline-state.json"), "utf8"));
    assert.equal(afterEnter.activeFeature.phase, "implementation");
    assert.equal(afterEnter.continuity.queueHead.packageId, "implementation");
    assert.equal(afterEnter.continuity.queueHead.actionId, "execute-slices");
    assert.equal(afterEnter.continuity.queueHead.nextAction, "review");
    assert.equal(existsSync(join(dir, "architecture/design-materialization.json")), true);

    // Direct set-phase replay when already in implementation (no --verify-command) is idempotent
    const replayed = captureState(() => runPipelineState(["set-phase", "--phase", "implementation"], { dir, now }));
    assert.equal(replayed.code, 0, replayed.out);
    assert.doesNotMatch(replayed.out, /SDC-AUTHORITY-CAS|SDC-AUTHORITY-UNAVAILABLE/u, replayed.out);

    // Direct set-phase --phase implementation from design with initial-planning queueHead under catalogue
    afterEnter.activeFeature.phase = "design";
    afterEnter.continuity.queueHead = { packageId: "initial-planning", actionId: "review-plan", nextAction: "review", productRetryCount: 0, environmentRerouteCount: 0, dispatch: null };
    writeJson(join(dir, "project/pipeline-state.json"), afterEnter);
    const directSet = captureState(() => runPipelineState(["set-phase", "--phase", "implementation"], { dir, now }));
    assert.equal(directSet.code, 0, directSet.out);
    assert.doesNotMatch(directSet.out, /SDC-AUTHORITY-CAS|SDC-AUTHORITY-UNAVAILABLE/u, directSet.out);
    const afterDirect = JSON.parse(readFileSync(join(dir, "project/pipeline-state.json"), "utf8"));
    assert.equal(afterDirect.activeFeature.phase, "implementation");
    assert.equal(afterDirect.continuity.queueHead.packageId, "implementation");
  } finally {
    for (const [k, v] of Object.entries(origHome)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    rmSync(fixtureHome, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  }
});

test("C101-A (b): submit-plan --profile mini auto-inserts technical-spec-sha256 on unapproved draft PRD (preserving CRLF) and never touches submitted/approved plans", () => {
  const dir = seedGreenfieldMiniGitRepo("c101-a-marker");
  try {
    const planPath = "specs/mini-marker/prd_mini-marker.md";
    const specPath = "specs/mini-marker/spec.md";
    const specText = "# Mini Spec\n\n## Acceptance Criteria\n\n| # | Criterion | Evidence |\n| --- | --- | --- |\n| AC-1 | The app exports greet. | tests/app.test.mjs |\n";
    writeText(join(dir, specPath), specText);
    const specSha = hash(Buffer.from(specText, "utf8"));
    const crlfPrd = `${PO_GATE_PRD_LANGUAGE_MARKER("en")}\r\n# Mini PRD\r\n\r\n## Problem\r\n\r\nBuild mini app.\r\n\r\n\`\`\`pipeline-architecture-design\r\n${greenfieldMiniDesignBlock(planPath)}\r\n\`\`\`\r\n`;
    writeText(join(dir, planPath), crlfPrd);
    execFileSync("git", ["add", "."], { cwd: dir });
    execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "docs(spec): add mini prd missing spec marker"], { cwd: dir });
    const deps = {
      dir,
      now: () => "2026-12-11T15:00:00.000Z",
      toolchainPreflight: () => ({ results: [{ tool: "gitleaks", status: "ready" }, { tool: "osv-scanner", status: "ready" }, { tool: "semgrep", status: "ready" }] }),
      readToolDeferral: () => null,
    };
    assert.equal(captureState(() => runPipelineState(["set-feature", "--id", "mini-marker", "--plan-path", planPath], deps)).code, 0);

    const submitted = captureState(() => runPipelineState(["submit-plan", "--by", "Coordinator", "--profile", "mini"], deps));
    assert.equal(submitted.code, 0, submitted.out);
    assert.match(submitted.out, /Notice: submit-plan sealed the Spec digest/u, submitted.out);
    const updatedPrd = readFileSync(join(dir, planPath), "utf8");
    assert.ok(updatedPrd.includes(`\r\n<!-- technical-spec-sha256: ${specSha} -->\r\n`), "must insert CRLF marker line");
    assert.equal(JSON.parse(readFileSync(join(dir, "project/pipeline-state.json"), "utf8")).planSubmission?.specSha256, specSha);

    // Negative control: submitted (awaiting-approval) plan whose PRD marker is removed is NEVER rewritten by submit-plan
    const withoutMarker = updatedPrd.replace(`\r\n<!-- technical-spec-sha256: ${specSha} -->\r\n`, "\r\n");
    writeText(join(dir, planPath), withoutMarker);
    const submittedGuard = captureState(() => runPipelineState(["submit-plan", "--by", "Coordinator", "--profile", "mini"], deps));
    assert.equal(submittedGuard.code, 2, submittedGuard.out);
    assert.match(submittedGuard.out, /PO-GATE-PRD-SPEC-MARKER-MISSING/u, submittedGuard.out);
    assert.equal(readFileSync(join(dir, planPath), "utf8"), withoutMarker, "submitted PRD must never be rewritten");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("C101-G: submit-plan --profile mini auto-inserts missing <!-- po-language --> on unapproved draft PRD (preserving CRLF) and never overwrites contradicting/submitted markers", () => {
  assert.equal(typeof planApprovalCore.sealLanguageMarkerIntoPrd, "function", "sealLanguageMarkerIntoPrd must be exported");
  const dir = seedGreenfieldMiniGitRepo("c101-g-lang");
  try {
    const planPath = "specs/mini-lang/prd_mini-lang.md";
    const specPath = "specs/mini-lang/spec.md";
    const specText = "# Mini Spec\n\n## Acceptance Criteria\n\n| # | Criterion | Evidence |\n| --- | --- | --- |\n| AC-1 | The app exports greet. | tests/app.test.mjs |\n";
    writeText(join(dir, specPath), specText);
    const specSha = hash(Buffer.from(specText, "utf8"));
    const crlfBarePrd = `# Mini PRD\r\n\r\n## Problem\r\n\r\nBuild mini app.\r\n\r\n\`\`\`pipeline-architecture-design\r\n${greenfieldMiniDesignBlock(planPath)}\r\n\`\`\`\r\n`;
    writeText(join(dir, planPath), crlfBarePrd);
    execFileSync("git", ["add", "."], { cwd: dir });
    execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "docs(spec): add mini prd missing both markers"], { cwd: dir });
    const deps = {
      dir,
      now: () => "2026-12-11T15:00:00.000Z",
      toolchainPreflight: () => ({ results: [{ tool: "gitleaks", status: "ready" }, { tool: "osv-scanner", status: "ready" }, { tool: "semgrep", status: "ready" }] }),
      readToolDeferral: () => null,
    };
    assert.equal(captureState(() => runPipelineState(["set-feature", "--id", "mini-lang", "--plan-path", planPath], deps)).code, 0);

    const submitted = captureState(() => runPipelineState(["submit-plan", "--by", "Coordinator", "--profile", "mini"], deps));
    assert.equal(submitted.code, 0, submitted.out);
    assert.match(submitted.out, /Notice: submit-plan inserted <!-- po-language: en -->/u, submitted.out);
    assert.match(submitted.out, /Notice: submit-plan sealed the Spec digest/u, submitted.out);
    const updatedPrd = readFileSync(join(dir, planPath), "utf8");
    assert.ok(updatedPrd.startsWith("<!-- po-language: en -->\r\n# Mini PRD\r\n"), "must prepend CRLF po-language marker");
    assert.ok(updatedPrd.includes(`\r\n<!-- technical-spec-sha256: ${specSha} -->\r\n`), "must seal spec marker in same submit-plan call");

    // Negative control 1: submitted (non-draft) PRD missing po-language is NEVER rewritten
    const strippedSubmitted = updatedPrd.replace("<!-- po-language: en -->\r\n", "");
    writeText(join(dir, planPath), strippedSubmitted);
    const nonDraftRefusal = captureState(() => runPipelineState(["submit-plan", "--by", "Coordinator", "--profile", "mini"], deps));
    assert.equal(nonDraftRefusal.code, 2, nonDraftRefusal.out);
    assert.match(nonDraftRefusal.out, /PO-GATE-PRD-LANGUAGE-MISMATCH/u, nonDraftRefusal.out);
    assert.equal(readFileSync(join(dir, planPath), "utf8"), strippedSubmitted, "submitted PRD must never be rewritten");

    // Negative control 2: contradicting po-language marker (de vs expected en) on a draft MUST still fail and never be overwritten
    const dir2 = seedGreenfieldMiniGitRepo("c101-g-lang-conflict");
    try {
      const conflictPlan = "specs/mini-conflict/prd_mini-conflict.md";
      const conflictSpec = "specs/mini-conflict/spec.md";
      writeText(join(dir2, conflictSpec), specText);
      const conflictPrd = `<!-- po-language: de -->\n<!-- technical-spec-sha256: ${specSha} -->\n# Mini PRD\n\n## Problem\n\nBuild mini app.\n\n\`\`\`pipeline-architecture-design\n${greenfieldMiniDesignBlock(conflictPlan)}\n\`\`\`\n`;
      writeText(join(dir2, conflictPlan), conflictPrd);
      execFileSync("git", ["add", "."], { cwd: dir2 });
      execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "docs(spec): add mini prd with contradicting language"], { cwd: dir2 });
      const deps2 = { ...deps, dir: dir2 };
      assert.equal(captureState(() => runPipelineState(["set-feature", "--id", "mini-conflict", "--plan-path", conflictPlan], deps2)).code, 0);
      assert.deepEqual(planApprovalCore.sealLanguageMarkerIntoPrd(dir2, conflictPlan, "en"), { ok: false });
      const conflictRes = captureState(() => runPipelineState(["submit-plan", "--by", "Coordinator", "--profile", "mini"], deps2));
      assert.equal(conflictRes.code, 2, conflictRes.out);
      assert.match(conflictRes.out, /PO-GATE-PRD-LANGUAGE-MISMATCH/u, conflictRes.out);
      assert.equal(readFileSync(join(dir2, conflictPlan), "utf8"), conflictPrd, "contradicting language marker must never be overwritten");
    } finally { rmSync(dir2, { recursive: true, force: true }); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("C102-W2: enter-implementation auto-registers feature package, registerFeaturePackage reports profile/criticDispositionNote, mergeAdditiveModules smart-assigns tests, compact PRD parses cleanly, and approveCommand pre-fills by", async () => {
  const express = await import("./mini-express-plan.mjs");
  const { parseArchitectureDesign } = await import("./architecture-design.mjs");

  // (a) & (e) auto-register during enter-implementation + pre-filled --by in chat mode
  const { dir, commit, deps } = seedExpressMiniRepo("c102-autoreg", { approvalMode: "chat", verify: "node --test tests/app.test.mjs" });
  try {
    const inputRel = "scratch/c102-auto-input.json";
    writeJson(join(dir, inputRel), {
      schema: express.MINI_PLAN_INPUT_SCHEMA,
      featureId: "auto-reg-mini",
      title: "Auto-register mini feature",
      problem: "Verify enter-implementation auto-registers lifecycle.json and result.md into nextCommit.",
      paths: ["src/auto.mjs"],
      tests: ["tests/app.test.mjs"],
      criteria: [{ id: "AC-1", text: "WHEN auto runs, THE SYSTEM SHALL succeed.", evidence: "tests/app.test.mjs" }],
    });
    const prep = express.runPrepareMiniPlan({ dir, by: "PO Alice", inputPath: inputRel, deps, runSubcommand: runPipelineState });
    assert.equal(prep.ok, true, JSON.stringify(prep));
    assert.equal(prep.payload.signCommand, null);
    assert.equal(prep.payload.poCommand, null);
    assert.equal(prep.payload.awaitSignature, null);
    assert.match(prep.payload.approveCommand, /approve-plan --by "PO Alice" --enter-implementation/u);
    commit("docs(spec): commit auto-reg-mini spec and prd");

    const entered = captureState(() => runPipelineState(["approve-plan", "--by", "PO Alice", "--enter-implementation"], deps));
    assert.equal(entered.code, 0, entered.out);
    const enterLine = entered.out.split("\n").find((l) => l.startsWith('{"schema":"pipeline.enter-implementation.v1"'));
    assert.ok(enterLine, entered.out);
    const enterReceipt = JSON.parse(enterLine);
    assert.equal(existsSync(join(dir, "specs/auto-reg-mini/lifecycle.json")), true);
    assert.equal(existsSync(join(dir, "specs/auto-reg-mini/result.md")), true);
    assert.equal(enterReceipt.nextCommit.paths.includes("specs/auto-reg-mini/lifecycle.json"), true);
    assert.equal(enterReceipt.nextCommit.paths.includes("specs/auto-reg-mini/result.md"), true);

    // Also verify enter-implementation itself registers lifecycle.json & result.md when materialize-architecture did not run
    rmSync(join(dir, "specs/auto-reg-mini/lifecycle.json"));
    rmSync(join(dir, "specs/auto-reg-mini/result.md"));
    const reEntered = captureState(() => runPipelineState(["enter-implementation"], deps));
    assert.equal(reEntered.code, 0, reEntered.out);
    const reReceipt = JSON.parse(reEntered.out.trim().split("\n").pop());
    assert.equal(reReceipt.steps.some((s) => s.step === "register-feature-package" && s.status === "done"), true, JSON.stringify(reReceipt.steps));
    assert.equal(existsSync(join(dir, "specs/auto-reg-mini/lifecycle.json")), true);
    assert.equal(existsSync(join(dir, "specs/auto-reg-mini/result.md")), true);
    assert.equal(reReceipt.nextCommit.paths.includes("specs/auto-reg-mini/lifecycle.json"), true);
    assert.equal(reReceipt.nextCommit.paths.includes("specs/auto-reg-mini/result.md"), true);
  } finally { rmSync(dir, { recursive: true, force: true }); }

  // (b) registerFeaturePackage reports profile and mini criticDispositionNote
  const miniRepo = makeGovernedRepo("c102-fpr-mini", { profile: "mini" });
  try {
    writeText(join(miniRepo.dir, "specs/mini-feat/acceptance.md"), "# Acceptance\n");
    mkdirSync(join(miniRepo.dir, "evidence"), { recursive: true });
    const reg = registerFeaturePackage({ root: miniRepo.dir, state: miniRepo.state, readAcceptedDeliveryContract: () => ({ ok: false, code: "CAC-ENVELOPE-UNAVAILABLE" }) });
    assert.equal(reg.status, "registered", JSON.stringify(reg));
    assert.equal(reg.profile, "mini");
    assert.match(reg.criticDispositionNote ?? "", /skipped-mini-low-risk/u);
  } finally { rmSync(miniRepo.dir, { recursive: true, force: true }); }

  // (c) smart unambiguous test-file ownership + actionable defaultModuleId hint when ambiguous
  const { architectureDesignTargets } = await import("./architecture-design.mjs");
  const multiDir = mkdtempSync(join(tmpdir(), "c102-multi-mod-"));
  try {
    const appMod = {
      id: "app", responsibility: "App core", nonResponsibilities: ["CLI"],
      ownedPaths: ["src/**"], publicContracts: ["src/index.mjs"],
      allowedDependencies: [], authorityEffects: [],
      verificationEntryPoints: ["unit-tests/app.test.mjs"], adrReferences: [],
    };
    const cliMod = {
      id: "cli", responsibility: "CLI layer", nonResponsibilities: ["Core"],
      ownedPaths: ["cli/**"], publicContracts: ["cli/run.mjs"],
      allowedDependencies: ["app"], authorityEffects: [],
      verificationEntryPoints: ["cli-tests/cli.test.mjs"], adrReferences: [],
    };
    const multiDesign = parseArchitectureDesign(`\`\`\`pipeline-architecture-design\n${JSON.stringify({
      schema: "pipeline.architecture-design.v1",
      repositoryKind: "greenfield",
      disposition: { decision: "approved-scoped", scope: ["src/", "cli/", "unit-tests/", "cli-tests/", "architecture/", "specs/"], rationale: "Multi-module test" },
      modules: [appMod, cliMod],
      implementationSurface: ["src/index.mjs", "cli/run.mjs"],
      fitnessModel: { schema: "pipeline.fitness-model.v1", profileId: "adopted-multi", revision: 1, allowedBoundaryCrossings: [], antiFragmentationPolicy: { decision: "bounded" } },
    })}\n\`\`\``);
    for (const t of architectureDesignTargets(multiDesign)) writeText(join(multiDir, t.path), t.bytes);
    writeJson(join(multiDir, "architecture/adoption-state.json"), { schema: "pipeline.adoption-state.v1", state: "approved-scoped", scope: ["src/", "cli/", "unit-tests/", "cli-tests/", "architecture/", "specs/"] });

    // Case c1: unowned test file assigned via single non-test path module ownership
    const byNonTest = express.deriveMiniArchitectureDesign({
      rootDir: multiDir, featureId: "smart-test-1", planPath: "specs/smart-test-1/prd_smart-test-1.md",
      paths: ["cli/new-cmd.mjs"], tests: ["shared-tests/new-cmd.test.mjs"], architecture: {}, state: null,
    });
    assert.equal(byNonTest.ok, true, JSON.stringify(byNonTest));
    const cliMod1 = byNonTest.design.modules.find((m) => m.id === "cli");
    assert.equal(cliMod1.ownedPaths.includes("shared-tests/new-cmd.test.mjs"), true);
    assert.equal(cliMod1.verificationEntryPoints.includes("shared-tests/new-cmd.test.mjs"), true);

    // Case c2: unowned test file sharing top-level test directory with exactly one module
    const byTestDir = express.deriveMiniArchitectureDesign({
      rootDir: multiDir, featureId: "smart-test-2", planPath: "specs/smart-test-2/prd_smart-test-2.md",
      paths: ["src/widget.mjs", "cli/helper.mjs"], tests: ["unit-tests/extra.test.mjs"], architecture: {}, state: null,
    });
    assert.equal(byTestDir.ok, true, JSON.stringify(byTestDir));
    const appMod2 = byTestDir.design.modules.find((m) => m.id === "app");
    assert.equal(appMod2.ownedPaths.includes("unit-tests/extra.test.mjs"), true);

    // Case c2b: cross-module nonTestPaths all owned (>=2 modules) with unowned test files assigns by stem match or first uniqueOwner
    const crossStem = express.deriveMiniArchitectureDesign({
      rootDir: multiDir, featureId: "cross-test-1", planPath: "specs/cross-test-1/prd_cross-test-1.md",
      paths: ["src/widget.mjs", "cli/helper.mjs"], tests: ["cross-tests/cli.test.mjs", "cross-tests/integration.test.mjs"], architecture: {}, state: null,
    });
    assert.equal(crossStem.ok, true, JSON.stringify(crossStem));
    const appCross = crossStem.design.modules.find((m) => m.id === "app");
    const cliCross = crossStem.design.modules.find((m) => m.id === "cli");
    assert.equal(cliCross.verificationEntryPoints.includes("cross-tests/cli.test.mjs"), true);
    assert.equal(appCross.verificationEntryPoints.includes("cross-tests/integration.test.mjs"), true);
    assert.equal(appCross.verificationEntryPoints.includes("cross-tests/cli.test.mjs"), false);

    // Case c3: genuinely ambiguous path includes actionable defaultModuleId snippet + candidate ownedPaths
    const ambig = express.deriveMiniArchitectureDesign({
      rootDir: multiDir, featureId: "ambig-hint", planPath: "specs/ambig-hint/prd_ambig-hint.md",
      paths: ["other/thing.mjs"], tests: ["unit-tests/app.test.mjs"], architecture: {}, state: null,
    });
    assert.equal(ambig.ok, false);
    assert.equal(ambig.code, "MINI-PLAN-AMBIGUOUS-MODULE-OWNERSHIP");
    assert.match(ambig.message, /"architecture":\s*\{\s*"defaultModuleId":\s*"app"\s*\}/u);
    assert.match(ambig.message, /src\/\*\*/u);
    assert.match(ambig.message, /cli\/\*\*/u);

    // (d) compact PRD formatting: substantially shorter than pretty-printed JSON and parseable by parseArchitectureDesign
    const manyModules = Array.from({ length: 6 }, (_, i) => ({
      id: `mod-${i}`, responsibility: `Module ${i}`, nonResponsibilities: ["Other"],
      ownedPaths: [`src/m${i}/**`], publicContracts: [`src/m${i}/index.mjs`],
      allowedDependencies: [], authorityEffects: [], verificationEntryPoints: [`tests/m${i}.test.mjs`], adrReferences: [],
    }));
    const design = {
      schema: "pipeline.architecture-design.v1",
      repositoryKind: "greenfield",
      disposition: { decision: "approved-scoped", scope: ["specs/compact/prd_compact.md", "specs/", "architecture/", "src/"], rationale: "Compact render check" },
      modules: manyModules,
      implementationSurface: ["src/m0/index.mjs"],
      fitnessModel: { schema: "pipeline.fitness-model.v1", profileId: "mini-greenfield", revision: 1, allowedBoundaryCrossings: [], antiFragmentationPolicy: { decision: "bounded" } },
    };
    const prdCompact = express.renderMiniPrdMarkdown({
      input: { title: "Compact PRD", problem: "Shrink multi-module PRD.", paths: ["src/m0/index.mjs"] },
      specSha256: "a".repeat(64),
      design,
    });
    const parsedCompact = parseArchitectureDesign(prdCompact);
    assert.equal(parsedCompact.modules.length, 6);
    const expandedLineCount = JSON.stringify(design, null, 2).split("\n").length;
    const compactBlockLines = prdCompact.split("```pipeline-architecture-design\n")[1].split("\n```")[0].split("\n").length;
    assert.ok(compactBlockLines < expandedLineCount / 2, `expected compact lines (${compactBlockLines}) < half of expanded (${expandedLineCount})`);
  } finally { rmSync(multiDir, { recursive: true, force: true }); }
});

test("C107-T1: prepare-mini-plan --help prints closed JSON skeleton + Journeys/Asserts notes, and PLR-HANDOFF-NO-JOURNEY points to criteria[].text in --input", async () => {
  const express = await import("./mini-express-plan.mjs");
  const helpRun = spawnSync(process.execPath, [resolve(CLONE_ROOT, "plugins/pipeline-core/scripts/prepare-mini-plan.mjs"), "--help"], { encoding: "utf8" });
  assert.equal(helpRun.status, 0, helpRun.stderr);
  assert.match(helpRun.stdout, /^Usage: node prepare-mini-plan\.mjs/u);
  const jsonMatch = helpRun.stdout.match(/\{\n[\s\S]*?\n\}/u);
  assert.ok(jsonMatch, `expected JSON skeleton in --help output:\n${helpRun.stdout}`);
  const skeleton = JSON.parse(jsonMatch[0]);
  assert.equal(skeleton.schema, express.MINI_PLAN_INPUT_SCHEMA);
  assert.equal(typeof skeleton.featureId, "string");
  assert.equal(typeof skeleton.title, "string");
  assert.equal(typeof skeleton.problem, "string");
  assert.ok(Array.isArray(skeleton.paths) && skeleton.paths.length > 0);
  assert.ok(Array.isArray(skeleton.tests));
  assert.ok(Array.isArray(skeleton.criteria) && skeleton.criteria.length > 0);
  for (const key of ["id", "text", "evidence"]) assert.equal(typeof skeleton.criteria[0][key], "string");
  assert.equal(express.validateMiniPlanInput(skeleton).ok, true, "skeleton itself must pass validateMiniPlanInput");
  assert.match(helpRun.stdout, /PLR-HANDOFF-NO-JOURNEY/u);
  assert.match(helpRun.stdout, /Journeys:.*Asserts:/u);
  assert.match(helpRun.stdout, /\.test\.\(m\|c\)\?js.*command:<id>/u);
  assert.match(helpRun.stdout, /<value>/u);

  const { dir, deps } = seedExpressMiniRepo("c107-no-journey", { approvalMode: "chat", verify: "node --test tests/app.test.mjs" });
  try {
    const inputRel = "scratch/c107-no-journey.json";
    writeJson(join(dir, inputRel), {
      schema: express.MINI_PLAN_INPUT_SCHEMA,
      featureId: "c107-no-journey",
      title: "User button without journeys",
      problem: "Verify PLR-HANDOFF-NO-JOURNEY points to --input criteria[].text.",
      paths: ["src/button.mjs"],
      tests: ["tests/app.test.mjs"],
      criteria: [{ id: "AC-1", text: "WHEN user clicks the Save button, THE SYSTEM SHALL persist settings.", evidence: "tests/app.test.mjs" }],
    });
    const prep = express.runPrepareMiniPlan({ dir, by: "Coordinator", inputPath: inputRel, deps, runSubcommand: runPipelineState });
    assert.equal(prep.ok, false);
    assert.equal(prep.code, "PLR-HANDOFF-NO-JOURNEY");
    assert.match(prep.message, /Journeys:.*Asserts:/u);
    assert.match(prep.message, /criteria\[\]\.text/u);
    assert.match(prep.message, /--input/u);
    assert.equal(existsSync(join(dir, "specs/c107-no-journey/spec.md")), false, "failed handoff must roll back spec.md");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("C107-W2: runPrepareMiniPlan rolls back leaked State and docs when submit-plan or present-plan fails", async () => {
  const express = await import("./mini-express-plan.mjs");
  const { readState } = await import("./pipeline-state-core.mjs");
  const { dir, deps } = seedExpressMiniRepo("c107-rollback", { approvalMode: "chat", verify: "node --test tests/app.test.mjs" });
  try {
    const inputRel = "scratch/c107-rollback.json";
    writeJson(join(dir, inputRel), {
      schema: express.MINI_PLAN_INPUT_SCHEMA,
      featureId: "c107-rollback",
      title: "Rollback failed step",
      problem: "Ensure submit-plan/present-plan failures do not leak activeFeature or spec/prd docs.",
      paths: ["src/app.mjs"],
      tests: ["tests/app.test.mjs"],
      criteria: [{ id: "AC-1", text: "WHEN invoked, THE SYSTEM SHALL roll back. [not user-facing: internal state rollback]", evidence: "tests/app.test.mjs" }],
    });

    for (const failVerb of ["submit-plan", "present-plan"]) {
      const res = express.runPrepareMiniPlan({
        dir,
        by: "Coordinator",
        inputPath: inputRel,
        deps,
        runSubcommand: (subArgs, subDeps) => {
          if (subArgs[0] === failVerb) return 2;
          return runPipelineState(subArgs, subDeps);
        },
      });
      assert.equal(res.ok, false);
      assert.equal(res.code, `MINI-PLAN-${failVerb.toUpperCase()}-FAILED`);
      assert.equal(existsSync(join(dir, "specs/c107-rollback/spec.md")), false, `${failVerb} failure must remove spec.md`);
      assert.equal(existsSync(join(dir, "specs/c107-rollback/prd_c107-rollback.md")), false, `${failVerb} failure must remove prd`);
      assert.equal(existsSync(join(dir, "specs/c107-rollback")), false, `${failVerb} failure must remove newly created spec dir`);
      const after = readState(dir);
      assert.equal(after.status, "ok");
      assert.equal(after.state?.activeFeature, undefined, `${failVerb} failure must clear newly created activeFeature`);
    }

    const followUp = express.runPrepareMiniPlan({ dir, by: "Coordinator", inputPath: inputRel, deps, runSubcommand: runPipelineState });
    assert.equal(followUp.ok, true, JSON.stringify(followUp));
    assert.equal(readState(dir).state?.activeFeature?.id, "c107-rollback");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("C107-W3 (4): runPrepareMiniPlan emits non-blocking readmeAdvisory iff README.md exists, is omitted from paths, and criteria include a user-facing criterion", async () => {
  const express = await import("./mini-express-plan.mjs");
  const expectedAdvisory = "README.md exists in this repository and is omitted from paths while user-facing criteria are planned; update README.md (or add it to paths) before Critic/Close if user-facing behavior changes (non-blocking).";

  // (a) README.md absent -> no advisory
  {
    const { dir, deps } = seedExpressMiniRepo("c107-readme-absent", { approvalMode: "chat", verify: "node --test tests/app.test.mjs" });
    try {
      const inputRel = "scratch/input.json";
      writeJson(join(dir, inputRel), {
        schema: express.MINI_PLAN_INPUT_SCHEMA,
        featureId: "c107-readme-absent",
        title: "No README repo",
        problem: "Verify readmeAdvisory is omitted when README.md is absent.",
        paths: ["src/app.mjs"],
        tests: ["tests/app.test.mjs"],
        criteria: [{ id: "AC-1", text: "WHEN user clicks Save, THE SYSTEM SHALL save. Journeys: click Save; reload. Asserts: saved state.", evidence: "tests/app.test.mjs" }],
      });
      const res = express.runPrepareMiniPlan({ dir, by: "Coordinator", inputPath: inputRel, deps, runSubcommand: runPipelineState });
      assert.equal(res.ok, true, JSON.stringify(res));
      assert.equal(res.payload.readmeAdvisory, undefined);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }

  // (b) README.md present + user-facing criterion + README.md omitted -> emits readmeAdvisory
  {
    const { dir, deps } = seedExpressMiniRepo("c107-readme-present", { approvalMode: "chat", verify: "node --test tests/app.test.mjs" });
    try {
      writeText(join(dir, "README.md"), "# Demo\n");
      const inputRel = "scratch/input.json";
      writeJson(join(dir, inputRel), {
        schema: express.MINI_PLAN_INPUT_SCHEMA,
        featureId: "c107-readme-present",
        title: "README present omitted",
        problem: "Verify readmeAdvisory is emitted when README.md exists and is omitted.",
        paths: ["src/app.mjs"],
        tests: ["tests/app.test.mjs"],
        criteria: [{ id: "AC-1", text: "WHEN user clicks Save, THE SYSTEM SHALL save. Journeys: click Save; reload. Asserts: saved state.", evidence: "tests/app.test.mjs" }],
      });
      const res = express.runPrepareMiniPlan({ dir, by: "Coordinator", inputPath: inputRel, deps, runSubcommand: runPipelineState });
      assert.equal(res.ok, true, JSON.stringify(res));
      assert.equal(res.payload.readmeAdvisory, expectedAdvisory);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }

  // (c) README.md present + all criteria tagged [not user-facing: ...] -> no advisory
  {
    const { dir, deps } = seedExpressMiniRepo("c107-readme-nonuf", { approvalMode: "chat", verify: "node --test tests/app.test.mjs" });
    try {
      writeText(join(dir, "README.md"), "# Demo\n");
      const inputRel = "scratch/input.json";
      writeJson(join(dir, inputRel), {
        schema: express.MINI_PLAN_INPUT_SCHEMA,
        featureId: "c107-readme-nonuf",
        title: "Non user-facing only",
        problem: "Verify readmeAdvisory is omitted when all criteria are not user-facing.",
        paths: ["src/app.mjs"],
        tests: ["tests/app.test.mjs"],
        criteria: [{ id: "AC-1", text: "WHEN invoked, THE SYSTEM SHALL update internal state. [not user-facing: internal plumbing]", evidence: "tests/app.test.mjs" }],
      });
      const res = express.runPrepareMiniPlan({ dir, by: "Coordinator", inputPath: inputRel, deps, runSubcommand: runPipelineState });
      assert.equal(res.ok, true, JSON.stringify(res));
      assert.equal(res.payload.readmeAdvisory, undefined);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }

  // (d) README.md present + README.md included in paths -> no advisory
  {
    const { dir, deps } = seedExpressMiniRepo("c107-readme-included", { approvalMode: "chat", verify: "node --test tests/app.test.mjs" });
    try {
      writeText(join(dir, "README.md"), "# Demo\n");
      const inputRel = "scratch/input.json";
      writeJson(join(dir, inputRel), {
        schema: express.MINI_PLAN_INPUT_SCHEMA,
        featureId: "c107-readme-included",
        title: "README included in paths",
        problem: "Verify readmeAdvisory is omitted when README.md is already in paths.",
        paths: ["src/app.mjs", "README.md"],
        tests: ["tests/app.test.mjs"],
        criteria: [{ id: "AC-1", text: "WHEN user clicks Save, THE SYSTEM SHALL save. Journeys: click Save; reload. Asserts: saved state.", evidence: "tests/app.test.mjs" }],
      });
      const res = express.runPrepareMiniPlan({ dir, by: "Coordinator", inputPath: inputRel, deps, runSubcommand: runPipelineState });
      assert.equal(res.ok, true, JSON.stringify(res));
      assert.equal(res.payload.readmeAdvisory, undefined);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
});

test("C112 (CL111-2/CL111-6): stage0 exempts design-approval-evidence & aggregate-design-architecture-references, mini-plan exempts architecture/, and enter-implementation orders calibrationCommit first", async () => {
  const express = await import("./mini-express-plan.mjs");
  const { isStage0ExemptPath } = await import("./stage0-commit-footprint.mjs");
  assert.equal(isStage0ExemptPath("project/design-approval-evidence/req.json"), true);
  assert.equal(isStage0ExemptPath("project/aggregate-design-architecture-references/ref.json"), true);
  const plan = express.buildEnterImplementationCommitPlan(["project/pipeline.json", "specs/feat/plan.md"]);
  assert.deepEqual(plan.commitOrder, ["calibrationCommit", "nextCommit"]);
  assert.match(plan.orderNote ?? "", /Commit calibrationCommit BEFORE nextCommit/u);
  const { dir, deps } = seedExpressMiniRepo("c112-arch-path", { approvalMode: "chat", verify: "node --test tests/app.test.mjs" });
  try {
    const inputRel = "scratch/input.json";
    writeJson(join(dir, inputRel), {
      schema: express.MINI_PLAN_INPUT_SCHEMA,
      featureId: "c112-arch-path",
      title: "Architecture doc path ignored",
      problem: "Ensure architecture/ in paths does not fail MINI-PLAN-UNOWNED-PATH.",
      paths: ["src/app.mjs", "architecture/map/index.md"],
      tests: ["tests/app.test.mjs"],
      criteria: [{ id: "AC-1", text: "WHEN user runs flow, THE SYSTEM SHALL persist. Journeys: run; reload. Asserts: state.", evidence: "tests/app.test.mjs" }],
    });
    const res = express.runPrepareMiniPlan({ dir, by: "Coordinator", inputPath: inputRel, deps, runSubcommand: runPipelineState });
    assert.equal(res.ok, true, JSON.stringify(res));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
