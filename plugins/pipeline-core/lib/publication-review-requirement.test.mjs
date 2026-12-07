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

if (cases.length !== 9) throw new Error("publication review case count drift");
registerTestCaseCompletion({ cases, fd: Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD ?? "3"), maxBytes: 65536 });
