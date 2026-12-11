// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { registerTestCaseCompletion } from "./test-case-completion.mjs";
import { CURRENT_APPROVAL_SCHEMA, PLAN_SUBMISSION_SCHEMA, sha256CanonicalJson } from "./plan-spec-state-v2.mjs";
import { initialGreenfieldDecisionRecordTargets, initialGreenfieldMapTargets } from "./architecture-map-scaffold.mjs";
import { architectureDesignTargets, BASELINE_BOUNDARY_POLICY_PATH, baselineBoundaryPolicy, parseArchitectureDesign } from "./architecture-design.mjs";
import { deriveLifecycleRigorObservation, normalizeInputs } from "./rigor-floor-core.mjs";
import { RIGOR_JOURNAL_SCHEMA } from "./rigor-lifecycle.mjs";
import * as prr from "./publication-review-requirement.mjs";
import { assessMiniCloseCriticEligibility, resolvePublicationReviewRequirement as resolve } from "./publication-review-requirement.mjs";

const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const bytes = new Map([["specs/feature/prd.md", Buffer.from("# PRD\n")], ["specs/feature/spec.md", Buffer.from("# Spec\n")]]);
const readSource = path => bytes.get(path) ?? null;
const source = { readSource };
const cases = [];
function test(name, run) { cases.push({ id: `PRR${String(cases.length + 1).padStart(3, "0")}`, name, run }); }

function approved(profile = "mini") {
  const planPath = "specs/feature/prd.md", specPath = "specs/feature/spec.md";
  const planSha256 = hash(bytes.get(planPath)), specSha256 = hash(bytes.get(specPath));
  const profileSha256 = "a".repeat(64);
  const submission = { schema: PLAN_SUBMISSION_SCHEMA, featureId: "feature", planPath, planSha256,
    specPath, specSha256, profile, profileSha256, submittedBy: "fixture", submittedAt: "2026-10-24T00:00:00.000Z" };
  const poGateAuthority = { schema: "pipeline.po-gate-authority.v2", humanFacing: "en",
    sourceSha256: "b".repeat(64), runtimeSha256: "c".repeat(64), receiptSha256: "d".repeat(64),
    repositoryFingerprint: "e".repeat(64), planPath, planSha256, specPath, specSha256 };
  return { schema: "pipeline.state.v0", activeFeature: { id: "feature", planPath, phase: "implementation" },
    planApproved: true, planSubmission: submission,
    planApproval: { schema: CURRENT_APPROVAL_SCHEMA, approvedBy: "fixture", approvedAt: "2026-10-24T00:01:00.000Z",
      submissionSha256: sha256CanonicalJson(submission), profileSha256, poGateAuthority,
      priorInvalidationSha256: null, designApprovalBinding: null, designApproval: null } };
}

test("a current approved mini with exact Plan and Spec source bytes has rank zero", () => {
  assert.deepEqual(resolve(approved(), source), { required: false, code: "REVIEW-LOW-RIGOR" });
  assert.deepEqual(resolve(approved("feature"), source), { required: true, code: "REVIEW-PROFILE-REQUIRED" });
});

test("minimal, stale, and revoked mini submissions cannot waive review", () => {
  const minimal = { schema: "pipeline.state.v0", activeFeature: { id: "feature" }, planSubmission: { profile: "mini" } };
  assert.equal(resolve(minimal, source).required, true);
  assert.equal(resolve({ ...approved(), planApproved: false }, source).required, true);
  assert.equal(resolve(approved(), { readSource: path => path.endsWith("prd.md") ? Buffer.from("changed") : readSource(path) }).required, true);
});

test("registered package rigor is distinct from mini rank and candidate source wins", () => {
  const manifest = Buffer.from(JSON.stringify({ feature: { id: "feature", rigor: 1 } }));
  assert.deepEqual(resolve(approved(), { readSource: path => path.endsWith("lifecycle.json") ? manifest : readSource(path) }),
    { required: true, code: "REVIEW-PACKAGE-REQUIRED" });
  assert.deepEqual(resolve(approved(), source), { required: false, code: "REVIEW-LOW-RIGOR" });
  assert.equal(resolve(approved(), { readSource: path => path.endsWith("lifecycle.json") ? Buffer.from("{") : readSource(path) }).required, true);
});

test("unavailable and malformed rigor never waive review", () => {
  assert.equal(resolve(null, source).required, true);
  assert.equal(resolve({ ...approved(), rigorHistory: [{}] }, source).required, true);
  assert.equal(resolve(approved(), {}).required, true);
});

function setupMiniCloseRepo({ driftAppMap = false, seedClassification = "fresh", preApprovalSettings = false, postApprovalSettingsEdit = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "prr-mini-close-"));
  const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/iu.test(key)));
  const git = (...args) => execFileSync("git", args, { cwd: dir, env: cleanEnv, encoding: "utf8" }).trim();
  const put = (rel, content) => {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), content);
  };
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.invalid");
  put("README.md", "# Demo\n");
  put("specs/feature/prd.md", bytes.get("specs/feature/prd.md"));
  if (preApprovalSettings || postApprovalSettingsEdit) {
    put(".claude/settings.json", JSON.stringify({ permissions: { allow: [] } }, null, 2));
  }
  for (const target of [...initialGreenfieldMapTargets(seedClassification), ...initialGreenfieldDecisionRecordTargets(seedClassification)]) {
    put(target.path, target.bytes);
  }
  git("add", ".");
  git("commit", "-qm", "chore: initial");

  put("specs/feature/spec.md", bytes.get("specs/feature/spec.md"));
  const appMd = "# App Module\n\nOwns src/app.mjs.\n";
  const compiled = JSON.stringify({ schema: "pipeline.architecture-decisions-compiled.v1", decisions: [] });
  put("architecture/map/app.md", appMd);
  put("project/architecture-decisions.compiled.json", compiled);
  put("architecture/design-materialization.json", JSON.stringify({
    schema: "pipeline.architecture-design-materialization.v1",
    featureId: "feature",
    planPath: "specs/feature/prd.md",
    designSha256: "d".repeat(64),
    targets: [{ path: "architecture/map/app.md", sha256: hash(Buffer.from(appMd, "utf8")) }],
  }, null, 2));
  if (driftAppMap) put("architecture/map/app.md", `${appMd}\nHand-edited drift.\n`);
  git("add", ".");
  git("commit", "-qm", "docs: approve mini plan");

  put("src/app.mjs", "export const ok = true;\n");
  if (postApprovalSettingsEdit) {
    put(".claude/settings.json", JSON.stringify({ permissions: { allow: ["Bash(node *)"] } }, null, 2));
  }
  git("add", ".");
  git("commit", "-qm", "feat: greenfield mini feature");
  return dir;
}

test("greenfield mini with unmodified materialized architecture and greenfield seeds skips Critic", () => {
  const dir = setupMiniCloseRepo();
  try {
    const eligibility = assessMiniCloseCriticEligibility({ rootDir: dir, state: approved("mini"), featureId: "feature" });
    assert.equal(eligibility.mini, true);
    assert.equal(eligibility.skipDecision.skip, true);
    assert.equal(eligibility.skipDecision.criticStatus, "skipped-mini-low-risk");
    assert.equal(eligibility.reviewRequirement.required, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("greenfield mini with hand-edited architecture map still requires Critic", () => {
  const dir = setupMiniCloseRepo({ driftAppMap: true });
  try {
    const eligibility = assessMiniCloseCriticEligibility({ rootDir: dir, state: approved("mini"), featureId: "feature" });
    assert.equal(eligibility.mini, true);
    assert.equal(eligibility.skipDecision.skip, false);
    assert.equal(eligibility.reviewRequirement.required, true);
    assert.equal(eligibility.reviewRequirement.code, "REVIEW-MINI-CRITICAL-SURFACE-REQUIRED");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("greenfield mini with fresh-host-managed seeds skips Critic", () => {
  const dir = setupMiniCloseRepo({ seedClassification: "fresh-host-managed" });
  try {
    const eligibility = assessMiniCloseCriticEligibility({ rootDir: dir, state: approved("mini"), featureId: "feature" });
    assert.equal(eligibility.mini, true);
    assert.equal(eligibility.skipDecision.skip, true);
    assert.equal(eligibility.skipDecision.criticStatus, "skipped-mini-low-risk");
    assert.equal(eligibility.reviewRequirement.required, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("greenfield mini excludes pre-approval .claude/settings.json unchanged since specPath commit", () => {
  const dir = setupMiniCloseRepo({ seedClassification: "fresh-host-managed", preApprovalSettings: true });
  try {
    const eligibility = assessMiniCloseCriticEligibility({ rootDir: dir, state: approved("mini"), featureId: "feature" });
    assert.equal(eligibility.mini, true);
    assert.equal(eligibility.skipDecision.skip, true);
    assert.equal(eligibility.skipDecision.criticStatus, "skipped-mini-low-risk");
    assert.equal(eligibility.reviewRequirement.required, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("greenfield mini still requires Critic when .claude/settings.json changes after specPath commit", () => {
  const dir = setupMiniCloseRepo({ seedClassification: "fresh-host-managed", postApprovalSettingsEdit: true });
  try {
    const eligibility = assessMiniCloseCriticEligibility({ rootDir: dir, state: approved("mini"), featureId: "feature" });
    assert.equal(eligibility.mini, true);
    assert.equal(eligibility.skipDecision.skip, false);
    assert.equal(eligibility.reviewRequirement.required, true);
    assert.equal(eligibility.reviewRequirement.code, "REVIEW-MINI-CRITICAL-SURFACE-REQUIRED");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function setupMaterializedDesignMiniRepo({ editBoundaryPolicy = false, editInventory = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "prr-mini-design-"));
  const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/iu.test(key)));
  const git = (...args) => execFileSync("git", args, { cwd: dir, env: cleanEnv, encoding: "utf8" }).trim();
  const put = (rel, content) => {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), content);
  };
  const designObj = {
    schema: "pipeline.architecture-design.v1",
    repositoryKind: "greenfield",
    disposition: {
      decision: "approved-scoped",
      scope: ["specs/feature/prd.md", "architecture/map/index.md", "architecture/fitness-model.json", "architecture/baseline.json", "src/app.mjs"],
      rationale: "Greenfield mini application",
    },
    modules: [{
      id: "app",
      responsibility: "Application entrypoint",
      nonResponsibilities: [],
      ownedPaths: ["src/app.mjs"],
      publicContracts: ["src/app.mjs"],
      allowedDependencies: [],
      authorityEffects: ["none"],
      verificationEntryPoints: ["src/app.test.mjs"],
      adrReferences: [],
    }],
    implementationSurface: ["src/app.mjs"],
    fitnessModel: {
      schema: "pipeline.fitness-model.v1",
      revision: 1,
      profileId: "inherited-agent-first",
      allowedBoundaryCrossings: [],
      antiFragmentationPolicy: { maxOwnedFilesPerModule: 50, disallowSingleUsePassThroughModules: true },
    },
  };
  const prdText = `# PRD\n\n\`\`\`pipeline-architecture-design\n${JSON.stringify(designObj, null, 2)}\n\`\`\`\n`;
  const specText = "# Spec\n\n- AC-1: Works.\n";
  const prdBytes = Buffer.from(prdText, "utf8");
  const specBytes = Buffer.from(specText, "utf8");
  const design = parseArchitectureDesign(prdText);
  const targets = architectureDesignTargets(design);
  const expectedPolicy = baselineBoundaryPolicy(design.modules, { rootDir: dir });

  git("init", "-q", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.invalid");
  put("README.md", "# Demo\n");
  put("specs/feature/prd.md", prdBytes);
  for (const target of [...initialGreenfieldMapTargets("fresh"), ...initialGreenfieldDecisionRecordTargets("fresh")]) {
    put(target.path, target.bytes);
  }
  git("add", ".");
  git("commit", "-qm", "chore: initial");

  put("specs/feature/spec.md", specBytes);
  for (const target of targets) put(target.path, target.bytes);
  put("project/architecture-decisions.compiled.json", JSON.stringify({ schema: "pipeline.architecture-decisions-compiled.v1", decisions: [] }));
  put("architecture/design-materialization.json", JSON.stringify({
    schema: "pipeline.architecture-design-materialization.v1",
    featureId: "feature",
    planPath: "specs/feature/prd.md",
    planSha256: hash(prdBytes),
    specSha256: hash(specBytes),
    designSha256: "d".repeat(64),
    targets: targets.map((t) => ({ path: t.path, sha256: hash(Buffer.from(t.bytes, "utf8")) })),
  }, null, 2));
  const policyText = `${JSON.stringify(expectedPolicy, null, 2)}\n`;
  put(BASELINE_BOUNDARY_POLICY_PATH, editBoundaryPolicy ? `${policyText}\n` : policyText);
  const inventoryText = `${JSON.stringify({
    schema: "pipeline.architecture-map-scaffold.v1",
    origin: "greenfield-bootstrap",
    status: "materialized",
    coverage: "designed",
    modules: design.modules.map((m) => m.id),
    designSource: "specs/feature/prd.md",
  }, null, 2)}\n`;
  put("architecture/map/inventory.json", editInventory ? `${inventoryText}// edited\n` : inventoryText);
  git("add", ".");
  git("commit", "-qm", "docs: approve and materialize mini plan");

  put("src/app.mjs", "export const ok = true;\n");
  git("add", ".");
  git("commit", "-qm", "feat: implement mini feature");

  const submission = {
    schema: PLAN_SUBMISSION_SCHEMA,
    featureId: "feature",
    planPath: "specs/feature/prd.md",
    planSha256: hash(prdBytes),
    specPath: "specs/feature/spec.md",
    specSha256: hash(specBytes),
    profile: "mini",
    profileSha256: "a".repeat(64),
    submittedBy: "fixture",
    submittedAt: "2026-10-24T00:00:00.000Z",
  };
  const poGateAuthority = {
    schema: "pipeline.po-gate-authority.v2",
    humanFacing: "en",
    sourceSha256: "b".repeat(64),
    runtimeSha256: "c".repeat(64),
    receiptSha256: "d".repeat(64),
    repositoryFingerprint: "e".repeat(64),
    planPath: "specs/feature/prd.md",
    planSha256: hash(prdBytes),
    specPath: "specs/feature/spec.md",
    specSha256: hash(specBytes),
  };
  const state = {
    schema: "pipeline.state.v0",
    activeFeature: { id: "feature", planPath: "specs/feature/prd.md", phase: "implementation" },
    planApproved: true,
    planSubmission: submission,
    planApproval: {
      schema: CURRENT_APPROVAL_SCHEMA,
      approvedBy: "fixture",
      approvedAt: "2026-10-24T00:01:00.000Z",
      submissionSha256: sha256CanonicalJson(submission),
      profileSha256: "a".repeat(64),
      poGateAuthority,
      priorInvalidationSha256: null,
      designApprovalBinding: null,
      designApproval: null,
    },
  };
  return { dir, state };
}

test("greenfield mini with exact materialized boundary-policy and map inventory skips Critic cleanly", () => {
  const { dir, state } = setupMaterializedDesignMiniRepo();
  try {
    const eligibility = assessMiniCloseCriticEligibility({ rootDir: dir, state, featureId: "feature" });
    assert.equal(eligibility.mini, true);
    assert.equal(eligibility.skipDecision.skip, true);
    assert.equal(eligibility.skipDecision.criticStatus, "skipped-mini-low-risk");
    assert.equal(eligibility.reviewRequirement.required, false);
    assert.equal(eligibility.reviewRequirement.code, "REVIEW-LOW-RIGOR");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("greenfield mini with hand-edited architecture/boundary-policy.json still requires Critic", () => {
  const { dir, state } = setupMaterializedDesignMiniRepo({ editBoundaryPolicy: true });
  try {
    const eligibility = assessMiniCloseCriticEligibility({ rootDir: dir, state, featureId: "feature" });
    assert.equal(eligibility.mini, true);
    assert.equal(eligibility.skipDecision.skip, false);
    assert.equal(eligibility.reviewRequirement.required, true);
    assert.equal(eligibility.reviewRequirement.code, "REVIEW-MINI-CRITICAL-SURFACE-REQUIRED");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("greenfield mini with hand-edited architecture/map/inventory.json still requires Critic", () => {
  const { dir, state } = setupMaterializedDesignMiniRepo({ editInventory: true });
  try {
    const eligibility = assessMiniCloseCriticEligibility({ rootDir: dir, state, featureId: "feature" });
    assert.equal(eligibility.mini, true);
    assert.equal(eligibility.skipDecision.skip, false);
    assert.equal(eligibility.reviewRequirement.required, true);
    assert.equal(eligibility.reviewRequirement.code, "REVIEW-MINI-CRITICAL-SURFACE-REQUIRED");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function buildMiniLifecycleReadSource(state, { tamperRecord = false, includeAcceptedContract = false, rigor = 1 } = {}) {
  const recordBytes = Buffer.from(`${JSON.stringify({
    schema: "pipeline.mini-plan-approval-record.v1",
    featureId: "feature",
    manifestPath: "specs/feature/lifecycle.json",
    submission: state.planSubmission,
    approval: state.planApproval,
  }, null, 2)}\n`, "utf8");
  const recordSha = hash(recordBytes);
  const recordPath = `specs/feature/evidence/mini-plan-approval-${recordSha}.json`;
  const artifacts = [{ class: "candidate-evidence", path: recordPath, sha256: recordSha, authority: false, mutability: "immutable", retention: "retain" }];
  if (includeAcceptedContract) {
    artifacts.push({ class: "candidate-evidence", path: `specs/feature/evidence/accepted-delivery-contract-${"f".repeat(64)}.json`, sha256: "f".repeat(64) });
  }
  const lifecycleBytes = Buffer.from(`${JSON.stringify({ feature: { id: "feature", rigor }, artifacts }, null, 2)}\n`, "utf8");
  const extra = new Map([
    ["specs/feature/lifecycle.json", lifecycleBytes],
    [recordPath, tamperRecord ? Buffer.from("{\"tampered\":true}\n", "utf8") : recordBytes],
  ]);
  return { readSource: (path) => extra.get(path) ?? readSource(path) };
}

test("mini with verified lifecycle.json and mini-plan-approval record skips Critic when low-risk and forces Critic on critical surface", () => {
  const state = approved("mini");
  const miniSource = buildMiniLifecycleReadSource(state);
  assert.deepEqual(resolve(state, { ...miniSource, changedPaths: ["src/app.mjs"] }), { required: false, code: "REVIEW-LOW-RIGOR" });
  assert.deepEqual(resolve(state, { ...miniSource, changedPaths: [".claude/settings.json"] }), { required: true, code: "REVIEW-MINI-CRITICAL-SURFACE-REQUIRED" });
});

test("tampered mini-plan-approval record or unverified lifecycle.json still returns REVIEW-PACKAGE-REQUIRED", () => {
  const state = approved("mini");
  assert.deepEqual(resolve(state, buildMiniLifecycleReadSource(state, { tamperRecord: true })), { required: true, code: "REVIEW-PACKAGE-REQUIRED" });
  assert.deepEqual(resolve(state, buildMiniLifecycleReadSource(state, { includeAcceptedContract: true })), { required: true, code: "REVIEW-PACKAGE-REQUIRED" });
  assert.deepEqual(resolve(state, buildMiniLifecycleReadSource(state, { rigor: 2 })), { required: true, code: "REVIEW-PACKAGE-REQUIRED" });
});

function buildGreenfieldRigorRow({
  protectedTouches = false,
  contractDeltas = false,
  plannedPaths = ["src/app.mjs"],
  actualPaths = [],
  diffStats = { files: 0, lines: 0 },
  reversibility = "high",
} = {}) {
  const candidate = { commit: "1".repeat(40), tree: "2".repeat(40) };
  const inputs = normalizeInputs({
    plannedPaths: { value: plannedPaths, status: "available", sourceContract: "pipeline.architecture-planning-surface.v1" },
    actualPaths: { value: actualPaths, status: "available", sourceContract: "git.working-tree" },
    protectedTouches: { value: protectedTouches, status: "available", sourceContract: "pipeline.protected-baseline.v1" },
    contractDeltas: { value: contractDeltas, status: "available", sourceContract: "pipeline.contract-freeze.v1" },
    reversibility: { value: reversibility, status: "available", sourceContract: "pipeline.reversibility-assessment.v1" },
    diffStats: { value: diffStats, status: "available", sourceContract: "git.diff-stat" },
    selectedProfile: { value: "mini", status: "available", sourceContract: "pipeline.state.v0:selectedProfile" },
    protectedIdentity: { value: { baselineRevision: 1, baselineDigest: "a".repeat(64), mergedDigest: "b".repeat(64) }, status: "available", sourceContract: "pipeline.protected-baseline.v1" },
    architectureProfile: { value: null, status: "unavailable", sourceContract: "pipeline.architecture-profile.v1" },
    fitnessOutcomes: { value: null, status: "unavailable", sourceContract: "pipeline.fitness-evidence.v1" },
    interruptionLineage: { value: null, status: "unavailable", sourceContract: "pipeline.interruption-store-snapshot.v1" },
  });
  const obs = deriveLifecycleRigorObservation({ boundary: "plan-submission", featureId: "feature", candidate, inputs, previous: null });
  const body = {
    featureId: "feature",
    planPath: "specs/feature/prd.md",
    boundary: "plan-submission",
    observedAt: "2026-10-24T00:00:00.000Z",
    candidate,
    baselineCandidate: candidate,
    inputs,
    observation: obs,
    bindings: {},
    fitnessProjection: null,
  };
  return { schema: RIGOR_JOURNAL_SCHEMA, previousEntrySha256: null, entrySha256: sha256CanonicalJson({ previousEntrySha256: null, body }), body };
}

test("mini with report-only rigorHistory carrying only greenfield-unavailable triggers skips Critic", () => {
  const row = buildGreenfieldRigorRow();
  assert.deepEqual(resolve({ ...approved("mini"), rigorHistory: [row] }, source), { required: false, code: "REVIEW-LOW-RIGOR" });
});

test("mini with rigorHistory carrying a real risk trigger still returns REVIEW-RETAINED-PROFILE-REQUIRED", () => {
  const row = buildGreenfieldRigorRow({ protectedTouches: true });
  assert.deepEqual(resolve({ ...approved("mini"), rigorHistory: [row] }, source), { required: true, code: "REVIEW-RETAINED-PROFILE-REQUIRED" });
  const contractRow = buildGreenfieldRigorRow({ contractDeltas: true });
  assert.deepEqual(resolve({ ...approved("mini"), rigorHistory: [contractRow] }, source), { required: true, code: "REVIEW-RETAINED-PROFILE-REQUIRED" });
});

test("mini with report-only rigorHistory carrying non-risk threshold/expansion triggers skips Critic unless real risk trigger is present", () => {
  const plannedPaths = Array.from({ length: 18 }, (_, index) => `src/module-${index + 1}.mjs`);
  const nonRiskInput = {
    plannedPaths,
    actualPaths: ["project/resume-hint.json"],
    diffStats: { files: 18, lines: 500 },
  };
  const row = buildGreenfieldRigorRow(nonRiskInput);
  assert.deepEqual(
    ["PLANNED_SURFACE_EXCEEDS_THRESHOLD", "SURFACE_EXPANSION", "DIFF_SIZE_EXCEEDED_THRESHOLD"]
      .every((trigger) => row.body.observation.derivation.escalationTriggers.includes(trigger)),
    true,
  );
  assert.deepEqual(resolve({ ...approved("mini"), rigorHistory: [row] }, source), { required: false, code: "REVIEW-LOW-RIGOR" });
  const mediumReversibilityRow = buildGreenfieldRigorRow({ ...nonRiskInput, reversibility: "medium" });
  assert.deepEqual(resolve({ ...approved("mini"), rigorHistory: [mediumReversibilityRow] }, source), { required: true, code: "REVIEW-RETAINED-PROFILE-REQUIRED" });
  const protectedTouchRow = buildGreenfieldRigorRow({ ...nonRiskInput, protectedTouches: true });
  assert.deepEqual(resolve({ ...approved("mini"), rigorHistory: [protectedTouchRow] }, source), { required: true, code: "REVIEW-RETAINED-PROFILE-REQUIRED" });
});

test("C87-W1B: miniMultiModuleAdvisory fires for >1 governed module, returns null for <=1 module, and stays non-blocking on assessMiniCloseCriticEligibility", () => {
  assert.equal(typeof prr.miniMultiModuleAdvisory, "function");
  const { dir, state } = setupMaterializedDesignMiniRepo();
  try {
    assert.equal(prr.miniMultiModuleAdvisory(dir, state), null);
    const single = assessMiniCloseCriticEligibility({ rootDir: dir, state, featureId: "feature" });
    assert.equal(single.advisory, null);

    // A 2-module materialized mini repo triggers the advisory while remaining non-blocking (skipDecision.skip === true)
    const twoModDir = mkdtempSync(join(tmpdir(), "prr-mini-two-mod-"));
    try {
      const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/iu.test(key)));
      const git = (...args) => execFileSync("git", args, { cwd: twoModDir, env: cleanEnv, encoding: "utf8" }).trim();
      const put = (rel, content) => { mkdirSync(dirname(join(twoModDir, rel)), { recursive: true }); writeFileSync(join(twoModDir, rel), content); };
      const twoModDesign = {
        schema: "pipeline.architecture-design.v1",
        repositoryKind: "greenfield",
        disposition: { decision: "approved-scoped", scope: ["specs/feature/prd.md", "architecture/map/index.md", "architecture/fitness-model.json", "architecture/baseline.json", "src/app.mjs", "src/cli.mjs"], rationale: "Two modules" },
        modules: [
          { id: "app", responsibility: "App", nonResponsibilities: [], ownedPaths: ["src/app.mjs"], publicContracts: ["src/app.mjs"], allowedDependencies: [], authorityEffects: ["none"], verificationEntryPoints: ["src/app.test.mjs"], adrReferences: [] },
          { id: "cli", responsibility: "CLI", nonResponsibilities: [], ownedPaths: ["src/cli.mjs"], publicContracts: ["src/cli.mjs"], allowedDependencies: [], authorityEffects: ["none"], verificationEntryPoints: ["src/cli.test.mjs"], adrReferences: [] },
        ],
        implementationSurface: ["src/app.mjs", "src/cli.mjs"],
        fitnessModel: { schema: "pipeline.fitness-model.v1", revision: 1, profileId: "inherited-agent-first", allowedBoundaryCrossings: [], antiFragmentationPolicy: { maxOwnedFilesPerModule: 50, disallowSingleUsePassThroughModules: true } },
      };
      const prdText = `# PRD\n\n\`\`\`pipeline-architecture-design\n${JSON.stringify(twoModDesign, null, 2)}\n\`\`\`\n`;
      const specText = "# Spec\n\n- AC-1: Works.\n";
      const parsedDesign = parseArchitectureDesign(prdText);
      const targets = architectureDesignTargets(parsedDesign);
      const expectedPolicy = baselineBoundaryPolicy(parsedDesign.modules, { rootDir: twoModDir });
      git("init", "-q", "-b", "main");
      git("config", "user.name", "Test");
      git("config", "user.email", "test@example.invalid");
      put("README.md", "# Demo\n");
      put("specs/feature/prd.md", prdText);
      for (const target of [...initialGreenfieldMapTargets("fresh"), ...initialGreenfieldDecisionRecordTargets("fresh")]) put(target.path, target.bytes);
      git("add", ".");
      git("commit", "-qm", "chore: initial");
      put("specs/feature/spec.md", specText);
      for (const target of targets) put(target.path, target.bytes);
      put("project/architecture-decisions.compiled.json", JSON.stringify({ schema: "pipeline.architecture-decisions-compiled.v1", decisions: [] }));
      put("architecture/design-materialization.json", JSON.stringify({
        schema: "pipeline.architecture-design-materialization.v1",
        featureId: "feature",
        planPath: "specs/feature/prd.md",
        planSha256: hash(Buffer.from(prdText, "utf8")),
        specSha256: hash(Buffer.from(specText, "utf8")),
        designSha256: "d".repeat(64),
        targets: targets.map((t) => ({ path: t.path, sha256: hash(Buffer.from(t.bytes, "utf8")) })),
      }, null, 2));
      put(BASELINE_BOUNDARY_POLICY_PATH, `${JSON.stringify(expectedPolicy, null, 2)}\n`);
      put("architecture/map/inventory.json", `${JSON.stringify({
        schema: "pipeline.architecture-map-scaffold.v1",
        origin: "greenfield-bootstrap",
        status: "materialized",
        coverage: "designed",
        modules: parsedDesign.modules.map((m) => m.id),
        designSource: "specs/feature/prd.md",
      }, null, 2)}\n`);
      git("add", ".");
      git("commit", "-qm", "docs: approve and materialize two-module mini plan");
      put("src/app.mjs", "export const ok = true;\n");
      git("add", ".");
      git("commit", "-qm", "feat: implement app");
      const twoSub = { ...state.planSubmission, planSha256: hash(Buffer.from(prdText, "utf8")), specSha256: hash(Buffer.from(specText, "utf8")) };
      const twoState = {
        ...state,
        planSubmission: twoSub,
        planApproval: { ...state.planApproval, submissionSha256: sha256CanonicalJson(twoSub), poGateAuthority: { ...state.planApproval.poGateAuthority, planSha256: twoSub.planSha256, specSha256: twoSub.specSha256 } },
      };

      const multiInv = prr.miniMultiModuleAdvisory(twoModDir, twoState);
      assert.ok(multiInv !== null && typeof multiInv === "object");
      assert.match(JSON.stringify(multiInv), /feature/u);
      assert.equal(prr.miniMultiModuleAdvisory(twoModDir, approved("feature")), null);

      const multiEligibility = assessMiniCloseCriticEligibility({ rootDir: twoModDir, state: twoState, featureId: "feature" });
      assert.ok(multiEligibility.advisory !== null && typeof multiEligibility.advisory === "object");
      assert.equal(multiEligibility.skipDecision.skip, true);
      assert.equal(multiEligibility.reviewRequirement.required, false);

      // Fallback to PRD pipeline-architecture-design when inventory.json is absent
      rmSync(join(twoModDir, "architecture/map/inventory.json"), { force: true });
      const multiPrd = prr.miniMultiModuleAdvisory(twoModDir, twoState);
      assert.ok(multiPrd !== null && typeof multiPrd === "object");
      assert.match(JSON.stringify(multiPrd), /feature/u);
    } finally {
      rmSync(twoModDir, { recursive: true, force: true });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("C94-1: assessMiniCloseCriticEligibility computes triggeredPaths and waiverDisposition for critical surfaces and riskZones, and null for app hooks", () => {
  const dir = setupMiniCloseRepo();
  try {
    const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/iu.test(key)));
    const git = (...args) => execFileSync("git", args, { cwd: dir, env: cleanEnv, encoding: "utf8" }).trim();
    const put = (rel, content) => { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), content); };

    // Ordinary frontend hook path stays low-risk with no waiverDisposition
    put("src/hooks/useCounter.ts", "export const useCounter = () => 1;\n");
    git("add", "src/hooks/useCounter.ts");
    git("commit", "-qm", "feat: add frontend hook");
    const appHookElig = assessMiniCloseCriticEligibility({ rootDir: dir, state: approved("mini"), featureId: "feature" });
    assert.equal(appHookElig.skipDecision.skip, true);
    assert.deepEqual(appHookElig.triggeredPaths, []);
    assert.equal(appHookElig.waiverDisposition, null);

    // Critical surface triggers waiverDisposition with sorted triggeredPaths
    put("src/auth/session.mjs", "export const verify = () => true;\n");
    git("add", "src/auth/session.mjs");
    git("commit", "-qm", "feat: add auth session helper");
    const authElig = assessMiniCloseCriticEligibility({ rootDir: dir, state: approved("mini"), featureId: "feature" });
    assert.equal(authElig.skipDecision.skip, false);
    assert.deepEqual(authElig.triggeredPaths, ["src/auth/session.mjs"]);
    assert.equal(authElig.waiverDisposition?.route, "po-waived-mini");
    assert.deepEqual(authElig.waiverDisposition?.triggers, ["security"]);
    assert.deepEqual(authElig.waiverDisposition?.triggeredPaths, ["src/auth/session.mjs"]);
    assert.equal(authElig.waiverDisposition?.totalTriggeredPaths, 1);

    // Calibration riskZones adds matching path + critical-zones trigger
    put("project/pipeline.json", JSON.stringify({ riskZones: ["src/billing"] }));
    put("src/billing/charge.mjs", "export const charge = () => 1;\n");
    git("add", "project/pipeline.json", "src/billing/charge.mjs");
    git("commit", "-qm", "feat: add billing charge");
    const zoneElig = assessMiniCloseCriticEligibility({ rootDir: dir, state: approved("mini"), featureId: "feature" });
    assert.equal(zoneElig.skipDecision.skip, false);
    assert.equal(zoneElig.criticalZonesTouched, true);
    assert.deepEqual(zoneElig.triggeredPaths, ["src/auth/session.mjs", "src/billing/charge.mjs"]);
    assert.deepEqual(zoneElig.waiverDisposition?.triggers, ["critical-zones", "security"]);
    assert.deepEqual(zoneElig.waiverDisposition?.triggeredPaths, ["src/auth/session.mjs", "src/billing/charge.mjs"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("C94-1: SEALED_MINI_CRITIC_STATUSES and sealedMiniCloseStatus accept skipped-mini-low-risk and waived-by-po-mini including post-close carry", () => {
  assert.deepEqual(prr.SEALED_MINI_CRITIC_STATUSES, ["skipped-mini-low-risk", "waived-by-po-mini"]);
  assert.equal(typeof prr.sealedMiniCloseStatus, "function");

  const repoDir = mkdtempSync(join(tmpdir(), "prr-sealed-waiver-"));
  const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/iu.test(key)));
  const git = (...args) => execFileSync("git", args, { cwd: repoDir, env: cleanEnv, encoding: "utf8" }).trim();
  const put = (rel, content) => { mkdirSync(dirname(join(repoDir, rel)), { recursive: true }); writeFileSync(join(repoDir, rel), content); };
  try {
    git("init", "-q", "-b", "main");
    git("config", "user.name", "Test");
    git("config", "user.email", "test@example.invalid");
    put("src/auth/app.mjs", "export const ok = true;\n");
    git("add", ".");
    git("commit", "-qm", "feat: close waived mini");
    const closeCommit = git("rev-parse", "HEAD");
    const closeTree = git("rev-parse", "HEAD^{tree}");
    const commonDir = join(repoDir, ".git");
    const closeDir = join(commonDir, "agent-pipeline", "publication-close", "lc-waived-1");
    mkdirSync(join(closeDir, "evidence"), { recursive: true });
    writeFileSync(join(closeDir, "evidence", "final-verification.json"), JSON.stringify({
      schema: "pipeline.close-final-verification.v1",
      candidateOid: closeCommit,
      candidateTree: closeTree,
      verifyStatus: "green",
      securityStatus: "green",
      criticStatus: "waived-by-po-mini",
    }));
    writeFileSync(join(closeDir, "coordinator.json"), JSON.stringify({
      candidateOid: closeCommit,
      candidateTree: closeTree,
      phase: "closed-local",
    }));

    assert.equal(prr.sealedMiniCloseStatus({ commonDir, headCommit: closeCommit, headTree: closeTree, repoDir }), "waived-by-po-mini");
    assert.equal(prr.hasSealedMiniLowRiskClose({ commonDir, headCommit: closeCommit, headTree: closeTree, repoDir }), true);

    put("project/push-threat-model.md", "# Threat Model\n");
    git("add", "project/push-threat-model.md");
    git("commit", "-qm", "docs: threat model");
    const carryCommit = git("rev-parse", "HEAD");
    const carryTree = git("rev-parse", "HEAD^{tree}");
    assert.equal(prr.sealedMiniCloseStatus({ commonDir, headCommit: carryCommit, headTree: carryTree, repoDir }), "waived-by-po-mini");

    writeFileSync(join(closeDir, "evidence", "final-verification.json"), JSON.stringify({
      schema: "pipeline.close-final-verification.v1",
      candidateOid: closeCommit,
      candidateTree: closeTree,
      verifyStatus: "green",
      securityStatus: "green",
      criticStatus: "required",
    }));
    assert.equal(prr.sealedMiniCloseStatus({ commonDir, headCommit: carryCommit, headTree: carryTree, repoDir }), null);
    assert.equal(prr.hasSealedMiniLowRiskClose({ commonDir, headCommit: carryCommit, headTree: carryTree, repoDir }), false);
  } finally {
    rmSync(repoDir, { recursive: true, force: true });
  }
});

test("C95-1: sealedMiniCloseStatus carries forward across audit-bundles/<closedFeatureId>/ commits and rejects foreign bundles or product commits", () => {
  const repoDir = mkdtempSync(join(tmpdir(), "prr-sealed-bundle-"));
  const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/iu.test(key)));
  const git = (...args) => execFileSync("git", args, { cwd: repoDir, env: cleanEnv, encoding: "utf8" }).trim();
  const put = (rel, content) => { mkdirSync(dirname(join(repoDir, rel)), { recursive: true }); writeFileSync(join(repoDir, rel), content); };
  try {
    git("init", "-q", "-b", "main");
    git("config", "user.name", "Test");
    git("config", "user.email", "test@example.invalid");
    put("src/app.mjs", "export const ok = true;\n");
    git("add", ".");
    git("commit", "-qm", "feat: close mini");
    const closeCommit = git("rev-parse", "HEAD");
    const closeTree = git("rev-parse", "HEAD^{tree}");
    const commonDir = join(repoDir, ".git");
    const closeDir = join(commonDir, "agent-pipeline", "publication-close", "lc-mini-bundle");
    mkdirSync(join(closeDir, "evidence"), { recursive: true });
    writeFileSync(join(closeDir, "evidence", "final-verification.json"), JSON.stringify({
      schema: "pipeline.close-final-verification.v1",
      candidateOid: closeCommit,
      candidateTree: closeTree,
      verifyStatus: "green",
      securityStatus: "green",
      criticStatus: "skipped-mini-low-risk",
    }));
    writeFileSync(join(closeDir, "coordinator.json"), JSON.stringify({
      featureId: "feat-mini",
      candidateOid: closeCommit,
      candidateTree: closeTree,
      phase: "closed-local",
    }));

    put("audit-bundles/feat-mini/bundle.json", "{}\n");
    put("specs/feat-mini/result.md", "# Result\n");
    git("add", ".");
    git("commit", "-qm", "chore: close follow-up audit bundle");
    const bundleCommit = git("rev-parse", "HEAD");
    const bundleTree = git("rev-parse", "HEAD^{tree}");
    assert.equal(prr.sealedMiniCloseStatus({ commonDir, headCommit: bundleCommit, headTree: bundleTree, repoDir }), "skipped-mini-low-risk");

    put("audit-bundles/other-feat/bundle.json", "{}\n");
    git("add", ".");
    git("commit", "-qm", "chore: foreign bundle");
    const foreignCommit = git("rev-parse", "HEAD");
    const foreignTree = git("rev-parse", "HEAD^{tree}");
    assert.equal(prr.sealedMiniCloseStatus({ commonDir, headCommit: foreignCommit, headTree: foreignTree, repoDir }), null);

    git("checkout", "-q", "-b", "prod-after", bundleCommit);
    put("src/extra.mjs", "export const extra = 1;\n");
    git("add", ".");
    git("commit", "-qm", "feat: post-close product edit");
    const prodCommit = git("rev-parse", "HEAD");
    const prodTree = git("rev-parse", "HEAD^{tree}");
    assert.equal(prr.sealedMiniCloseStatus({ commonDir, headCommit: prodCommit, headTree: prodTree, repoDir }), null);
  } finally {
    rmSync(repoDir, { recursive: true, force: true });
  }
});

if (cases.length !== 21) throw new Error("publication review case count drift");
registerTestCaseCompletion({ cases, fd: Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD ?? "3"), maxBytes: 65536 });
