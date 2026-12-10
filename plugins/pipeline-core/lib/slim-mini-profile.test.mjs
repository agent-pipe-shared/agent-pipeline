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
import { evaluateMiniLowRiskCriticSkip } from "./critic-skip-decision.mjs";
import { resolvePublicationReviewRequirement } from "./publication-review-requirement.mjs";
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
import * as criticSkipRange from "./critic-skip-coverage-range.mjs";
import { normalizeCoordinatorOnly, packetContext } from "./critic-packet-preflight-read.mjs";
import { deriveCriticExportView } from "./critic-export-policy.mjs";
import { preflightCriticDispatchWithAdmitRequest, parseCriticDispatchPreflightArgs } from "../scripts/critic-dispatch-preflight.mjs";
import { registerFeaturePackage, addCriticDiagnosticEvidence } from "./feature-package-registration.mjs";
import { produceCriticDiagnostic } from "./critic-diagnostic-producer.mjs";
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
