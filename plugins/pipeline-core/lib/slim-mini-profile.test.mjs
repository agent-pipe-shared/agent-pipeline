// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
import { run as runPipelineState } from "../scripts/pipeline-state.mjs";
import { finishFeature } from "../scripts/finish-feature.mjs";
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

test("M3-A + M4: mini allows chat start via approve-plan --by in signature mode while preserving bootstrapAcknowledgementRequired and feature signatures", () => {
  const repo = makeGovernedRepo("m3a-mini-chat", { profile: "mini", planApproved: false, phase: "design" });
  try {
    const profileObj = { schema: "pipeline.po-gate-profile.v1", humanFacing: "en" }, stateFile = join(repo.dir, "project", "pipeline-state.json");
    const st = JSON.parse(readFileSync(stateFile, "utf8"));
    delete st.continuity; st.planSubmission.profileSha256 = sha256CanonicalJson(profileObj);
    st.planPresentation = { schema: "pipeline.plan-presentation.v1", submissionSha256: sha256CanonicalJson(st.planSubmission), presentedBy: "Presenter", presentedAt: "2026-12-06T00:00:30.000Z" };
    writeJson(stateFile, st);
    const deps = { dir: repo.dir, now: () => "2026-12-06T00:05:00.000Z", poGateProfile: () => ({ ok: true, value: profileObj }), poGateAuthority: () => ({ ok: true, value: repo.poGateAuthority }), readHumanApprovalMode: () => ({ mode: "signature", source: "pipeline.user.yaml", key: "human_approval", scope: "global" }), observeOnboardingBootstrapPlanApproval: () => ({ status: "unavailable" }) };
    const capture = (fn) => { const o = [], l = console.log, e = console.error; console.log = (...a) => o.push(a.join(" ")); console.error = (...a) => o.push(a.join(" ")); try { return { code: fn(), out: o.join("\n") }; } finally { console.log = l; console.error = e; } };
    assert.equal(capture(() => runPipelineState(["present-plan", "--by", "Presenter"], deps)).code, 0);
    const nextAction = JSON.parse(capture(() => runPipelineState(["inspect"], deps)).out).nextAction;
    assert.equal(nextAction.kind, "collect-input"); assert.equal(nextAction.applyAction?.argv?.[1], "approve-plan");
    assert.equal(capture(() => runPipelineState(["approve-plan", "--by", "PO-Chat"], deps)).code, 0);
    const after = JSON.parse(readFileSync(stateFile, "utf8"));
    assert.equal(after.planApproved, true); assert.equal(after.planApproval.approvedBy, "PO-Chat"); assert.equal(after.planApprovalAttribution?.mode, "chat-attributed-unattested");
    const reqState = JSON.parse(readFileSync(stateFile, "utf8")); reqState.planApproved = false; delete reqState.planApproval; delete reqState.planApprovalAttribution; reqState.bootstrapAcknowledgementRequired = true;
    writeJson(stateFile, reqState); assert.equal(capture(() => runPipelineState(["approve-plan", "--by", "PO-Chat"], deps)).code, 2);
    const featState = JSON.parse(readFileSync(stateFile, "utf8")); featState.bootstrapAcknowledgementRequired = false; featState.planSubmission.profile = "feature"; featState.planPresentation.submissionSha256 = sha256CanonicalJson(featState.planSubmission);
    writeJson(stateFile, featState); assert.equal(capture(() => runPipelineState(["approve-plan", "--by", "PO-Chat"], deps)).code, 2);
  } finally { rmSync(repo.dir, { recursive: true, force: true }); }
});
