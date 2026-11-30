// SPDX-License-Identifier: SUL-1.0
// R7-5-T-20261008: RED pins for specs/sprint-alfred-epic/spec.md section 22.5 (R7-5),
// acceptance cases R7-5a, R7-5b and R7-5c plus the inspect route. TEST-ONLY: no
// production code exists yet for the `rebind-approval` verb, so every case here
// is RED by design. The fixture, however, is fully real up to the verb call:
// each case first asserts its preconditions (which hold today), so a failure
// can only mean the rebind route itself is missing or wrong.
//
// RATIFIED by Ruling 58 (specs/sprint-alfred-epic/plans/0.7-execution-order.md, 2026-10-08
// late): R75_VERB (verb `rebind-approval` through pipeline-state.mjs run()), R75_RESULT
// (schema pipeline.rebind-approval.v1; status verified | digest-set-changed | refused; the lost
// artifact is status "refused" + code DWP-REBIND-ARTIFACT-LOST + an attendedPrerequisite
// object: retrieve from the origin device, or re-approve), R75_RECEIPT (device-local receipt
// under the clone's .git/agent-pipeline/), R75_INSPECT (onboarding `inspect` offers
// `rebind-approval` beside `reopen-design` at designToImplementationHandoverAction in
// lib/project-onboarding-v3.mjs). NOT covered by Ruling 58, hence still test-chosen: "takes no
// flags" (R75_VERB), R75_EXIT, the exact receipt sub-path and schema, the prerequisite option
// spellings, R75_SEAM.
// R7-5-T2-20261008 (fixture finished): the approval flow's scratch/ request is staged inside the
// throwaway repo, and the bound set is committed before present-plan because R7-3 refuses an
// untracked bound path (DWP-BOUND-PATH-UNTRACKED). The three verb cases are RED only on the
// unknown `rebind-approval` verb. The inspect case is `todo`: the throwaway clone is not an
// onboarded project, so onboarding `inspect` returns status "partial" (diagnostic
// partial_authority, nextAction null) and never reaches the ready branch that calls
// designToImplementationHandoverAction; "reopen-design is offered today" cannot be established
// on this fixture. Reaching it needs a fully onboarded (ready) clone, left to the fix wave.
// The assumption list (the spec names the three outcomes but not the entry point):
//  R75_VERB    The verb is `rebind-approval`, a new case in the verb table of
//              plugins/pipeline-core/scripts/pipeline-state.mjs, reached through
//              the existing `run(argv, deps)` export (the same entry point the
//              `reopen-design` verb uses). It takes no flags, so the sanctioned
//              action is a copy-safe command with argv[1] === "rebind-approval".
//  R75_RESULT  The verb prints ONE JSON object on stdout with
//              schema "pipeline.rebind-approval.v1" and `status`:
//                "verified"            (section 22.5 `verified`)
//                "digest-set-changed"  (section 22.5 `digest-set-changed`)
//                "refused"             with code "DWP-REBIND-ARTIFACT-LOST"
//              (the third outcome is the typed code of section 22.5, carried by
//              a `refused` status because it is a failure with an attended
//              prerequisite, not a third success shape).
//  R75_EXIT    exit 0 for `verified`; non-zero for the two refusals.
//  R75_RECEIPT The device-local verification receipt is a NEW file under the
//              clone's private state root `<git-dir>/agent-pipeline/` whose raw
//              JSON text contains the approval's design-workflow package digest.
//              Its exact sub-path and schema are NOT pinned.
//  R75_PREREQ  The lost-artifact refusal carries
//              `attendedPrerequisite: { kind: "attended-prerequisite", ... }`
//              whose serialized text names the lost bound path and offers both
//              routes of section 22.5: retrieving the bound bytes from the origin
//              device, and re-approving. Option spellings are NOT pinned.
//  R75_INSPECT The onboarding `inspect` result keeps its `reopen-design` action
//              and additionally contains a command action whose argv[1] is
//              "rebind-approval". WHERE in nextAction the second action sits
//              (sibling field, list entry, nested) is deliberately NOT pinned:
//              the pin walks the whole nextAction tree. requiresConfirmation and
//              mutation flags of the new action are NOT pinned either.
//  R75_SEAM    Production host-observation checks (readiness host execution)
//              cannot be reproduced in a throwaway repo; the clone run reuses the
//              same test seams as the origin run (`verifyDesignReadinessHostExecution`
//              from lib/test-design-workflow-fixture.mjs) and uses the REAL git
//              ancestry (no `gitCandidate` stub), so the candidate-ancestry leg of
//              section 22.5 is exercised against real commits.
// NOT pinned here (left to the fix wave and its own Critic): the signing request
// after `digest-set-changed` (21.0) and the per-path BOUND-PATH codes of R7-3.
// The historical approval fixture uses a
// historical signed v7 approval, verified with a real fixture-owned Ed25519 key.
// Registration: this file needs a harness/verify-suites.json entry (protected
// path TP-13); it is intentionally NOT registered by this dispatch.
import assert from "node:assert/strict";
import { createHash, createPublicKey, generateKeyPairSync, sign } from "node:crypto";
import { afterEach, test } from "node:test";
import { dirname, join } from "node:path";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { materializeTestDesignWorkflowPackage } from "../lib/test-design-workflow-fixture.mjs";
import { createPoApprovalIntent, verifyPoApprovalProof } from "../lib/po-approval-proof.mjs";
import { readDesignWorkflowPackageFromRepository, rereadApprovedDesignWorkflowPackage } from "../lib/design-workflow-package.mjs";
import { verifyStoredDesignWorkflowPackageSignature } from "../lib/design-workflow-approval.mjs";
import { validPlanSubmission, validPreviousCurrentPlanApproval } from "../lib/plan-spec-state-v2.mjs";
import { createGovernanceScopeController } from "../lib/governance-scope.mjs";
import { sha256CanonicalJson } from "../lib/plan-spec-state-v2.mjs";
import { run, SCHEMA_ID, statePath } from "./pipeline-state.mjs";
import { createPlanApprovalDeviceRebindReceipt, differsOnlyInDeviceFields, PROFILE_SOURCE_REBIND_FIELDS, profileSourceChangedKeys, readPlanApprovalDeviceRebind,
  withOriginDeviceValues, writePlanApprovalDeviceRebindReceipt } from "../lib/plan-approval-device-rebind.mjs";
import { readPlanApprovalDeviceRebind as readKernelPlanApprovalDeviceRebind } from "../lib/po-gate-authority-read.mjs";
import { rebindApproval, routingOnlyProfileRuntimeChange, routingOnlyProfileSourceChange } from "../lib/rebind-approval.mjs";
import { PROFILE_ROUTING_REBIND_FIELDS } from "../lib/plan-approval-device-rebind.mjs";

const ONBOARDING = fileURLToPath(new URL("./project-onboarding-v3.mjs", import.meta.url));
const REBIND_SCHEMA = "pipeline.rebind-approval.v1";
const roots = [];
afterEach(() => { while (roots.length) rmSync(roots.pop(), { recursive: true, force: true, maxRetries: 3 }); });

const h = (value) => value.repeat(64);
const hash = (value) => createHash("sha256").update(value).digest("hex");
const ENV = { CODEX_SESSION_ID: "rebind-approval-fixture" };
let nonce = 0;

function git(cwd, args) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`);
  return r.stdout.trim();
}
function configureRepo(dir) {
  for (const [k, v] of [["user.name", "Rebind Fixture"], ["user.email", "fixture@example.invalid"], ["core.autocrlf", "false"],
    ["core.hooksPath", ".fixture-no-hooks"], ["commit.gpgsign", "false"]]) git(dir, ["config", k, v]);
}
function invoke(argv, deps) {
  const out = []; const err = []; const log = console.log; const error = console.error;
  console.log = (...v) => out.push(v.join(" ")); console.error = (...v) => err.push(v.join(" "));
  try { return { status: run(argv, deps), out: out.join("\n"), err: err.join("\n") }; }
  finally { console.log = log; console.error = error; }
}
function listFiles(base, skip = () => false) {
  const found = new Map();
  const walk = (dir) => {
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (skip(full)) continue;
      if (statSync(full).isDirectory()) walk(full); else found.set(full.slice(base.length), hash(readFileSync(full)));
    }
  };
  walk(base);
  return found;
}
const worktreeSnapshot = (dir) => listFiles(dir, (full) => full === join(dir, ".git"));
const privateSnapshot = (dir) => listFiles(join(dir, ".git", "agent-pipeline"));

function enrollFixtureGovernance(root) {
  git(root, ["init", "-q"]);
  const controller = createGovernanceScopeController({ hostStateRoot: join(root, ".git", "fixture-hoststate") });
  const inactive = controller.observe({ rootDir: root });
  if (inactive.state !== "inactive" || inactive.requiresEnforcement) throw new Error("fixture scope was not initially inactive");
  const plan = controller.planDecision({ rootDir: root, decision: "enroll", by: "disposable-rebind-fixture" });
  const active = controller.applyDecision(plan, { activate: true, planSha256: plan.planSha256 });
  if (active.state !== "active" || !active.requiresEnforcement) throw new Error("fixture enrollment did not activate enforcement");
}

/**
 * Origin device: a real git repo whose frozen signed v7 plan approval binds
 * PRD, Spec and the design-workflow bound set against a REAL candidate commit.
 * `hideReadiness` models the 2026-10-06 incident: one bound artifact exists in
 * the origin working tree but is git-ignored, so it never reaches a clone.
 */
function approvedOrigin(name, { hideReadiness = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), `rebind-approval-${name}-`)); roots.push(dir);
  enrollFixtureGovernance(dir); configureRepo(dir);
  const featureId = `rebind-${name}`;
  const planPath = `specs/${featureId}/prd_${featureId}.md`;
  const specPath = `specs/${featureId}/spec.md`;
  mkdirSync(join(dir, `specs/${featureId}`), { recursive: true });
  mkdirSync(dirname(statePath(dir)), { recursive: true });
  writeFileSync(join(dir, specPath), "# Rebind specification\n");
  const specSha256 = hash(readFileSync(join(dir, specPath)));
  writeFileSync(join(dir, planPath), `<!-- po-language: en -->\n<!-- technical-spec-sha256: ${specSha256} -->\n# Rebind plan\n`);
  const planSha256 = hash(readFileSync(join(dir, planPath)));
  const profile = { schema: "pipeline.po-gate-authority-evidence.v1", humanFacing: "en",
    sourceSha256: h("1"), runtimeSha256: h("2"), receiptSha256: h("3"), repositoryFingerprint: h("4") };
  const authority = { ...profile, schema: "pipeline.po-gate-authority.v2", planPath, planSha256, specPath, specSha256 };
  const continuity = {
    schema: "pipeline.continuity.v0", featureId, revision: 0,
    runtime: { humanFacingLanguage: "en", activeDuty: "Coordinator" },
    authority: { prd: { path: planPath, sha256: planSha256 }, spec: { path: specPath, sha256: specSha256 }, result: null },
    queueHead: { packageId: "initial-planning", actionId: "review-plan", nextAction: "review", productRetryCount: 0, environmentRerouteCount: 0, dispatch: null },
    blocker: null, acknowledgedFinal: null, resume: { mode: "immediate", sourceRevision: 0, reasonCode: "active-turn" }, recovery: null, decisionTxn: null,
    capacity: { concurrencyLimit: 4, reservedCriticSlots: 1, reservedRecoverySlots: 1, fallbackPolicy: "defer" },
  };
  writeFileSync(statePath(dir), JSON.stringify({ schema: SCHEMA_ID, activeFeature: { id: featureId, planPath, phase: "design" },
    planApproved: false, continuity, updatedAt: "2026-10-08T10:00:00.000Z" }, null, 2) + "\n");
  git(dir, ["add", "--", "specs", "project"]); git(dir, ["commit", "-q", "-m", "fixture: candidate"]);
  const candidate = { commit: git(dir, ["rev-parse", "HEAD"]), tree: git(dir, ["rev-parse", "HEAD^{tree}"]) };
  const pkg = materializeTestDesignWorkflowPackage({ root: dir, featureId, planPath, specPath, candidate });
  const readinessPath = `specs/${featureId}/evidence/readiness.json`;
  // present-plan refuses an untracked bound path (DWP-BOUND-PATH-UNTRACKED, R7-3), so the bound
  // set is committed on top of the candidate before presenting. Staging everything is scoped to
  // this throwaway fixture repo, not a wildcard add in the real repository.
  git(dir, ["add", "-A"]); git(dir, ["commit", "-q", "-m", "fixture: bound set"]);
  // Historical artifact setup only: no retired submit/present/approve CLI is called.
  // The frozen reader and public intent/proof APIs verify a real fixture-owned
  // Ed25519 signature over the exact immutable package, PRD, Spec and candidate.
  const packageSha256 = hash(readFileSync(join(dir, pkg.packagePath)));
  const packageBinding = { repoRoot: dir, packagePath: pkg.packagePath, packageSha256,
    featureId, planPath, planSha256, specPath, specSha256 };
  const frozen = rereadApprovedDesignWorkflowPackage(packageBinding);
  assert.equal(frozen.ok, true, "fixture frozen legacy package: " + frozen.code);
  const privateKey = generateKeyPairSync("ed25519").privateKey;
  const publicKey = createPublicKey(privateKey).export({ type: "spki", format: "pem" }).toString();
  const trustAnchor = { keyReference: "rebind-frozen-fixture-key", publicKeySha256: hash(publicKey) };
  writeFileSync(join(dir, "project", "critical-human-proof.json"), JSON.stringify({
    schema: "pipeline.critical-human-proof-policy.v3", requiredKinds: ["push"],
    waivedKinds: [], trustAnchors: [trustAnchor],
  }, null, 2) + "\n");
  const approvalIntent = createPoApprovalIntent({ kind: "design-workflow-package", featureId,
    planSha256, specSha256, candidate, policyRevision: "design-workflow-package-v1",
    subjectSha256: packageSha256, decision: "approve" });
  const proof = { schema: "pipeline.po-approval-proof.v1", intentSha256: approvalIntent.sha256,
    keyReference: trustAnchor.keyReference, publicKey,
    signatureBase64: sign(null, Buffer.from(approvalIntent.sha256), privateKey).toString("base64") };
  const verifiedProof = verifyPoApprovalProof({ intent: approvalIntent, trustPolicy: trustAnchor, proof });
  assert.equal(verifiedProof.verified, true, "fixture real signature: " + verifiedProof.code);
  const approvedBy = "verified:" + trustAnchor.keyReference;
  const approvedAt = "2026-09-27T10:01:00.000Z";
  const workflowApproval = { schema: "pipeline.design-workflow-package-approval.v1", mode: "signature",
    approvedBy, approvedAt, packageSha256, intentSha256: approvalIntent.sha256,
    proofSha256: verifiedProof.proofSha256, proof };
  const stored = verifyStoredDesignWorkflowPackageSignature({ ...packageBinding,
    approval: workflowApproval, anchors: [trustAnchor] });
  assert.equal(stored.ok, true, "fixture stored frozen signature: " + stored.code);
  const planSubmission = { schema: "pipeline.plan-submission.v1", featureId, planPath, planSha256,
    specPath, specSha256, profile: "feature", profileSha256: h("5"),
    submittedBy: "frozen-fixture-coordinator", submittedAt: "2026-09-27T10:00:00.000Z" };
  assert.equal(validPlanSubmission(planSubmission), true, "fixture frozen submission shape");
  const submissionSha256 = sha256CanonicalJson(planSubmission);
  const planApproval = { schema: "pipeline.plan-approval.v7", approvedBy, approvedAt,
    submissionSha256, profileSha256: planSubmission.profileSha256, poGateAuthority: authority,
    priorInvalidationSha256: null, designAdvisorAdmissionSha256: h("e"),
    designWorkflowPackagePath: pkg.packagePath, designWorkflowPackageSha256: packageSha256,
    designWorkflowApproval: workflowApproval };
  assert.equal(validPreviousCurrentPlanApproval(planApproval), true, "fixture genuine frozen v7 approval shape");
  const initial = JSON.parse(readFileSync(statePath(dir), "utf8"));
  writeFileSync(statePath(dir), JSON.stringify({ ...initial, planApproved: true, planSubmission,
    planPresentation: { schema: "pipeline.plan-presentation.v2", submissionSha256,
      presentedBy: "frozen-fixture-coordinator", presentedAt: "2026-09-27T10:00:30.000Z",
      designWorkflowPackagePath: pkg.packagePath, designWorkflowPackageSha256: packageSha256,
      designWorkflowApprovalRequestPath: "scratch/design-workflow-approval-request-" + packageSha256 + ".json" },
    planApproval, updatedAt: approvedAt }, null, 2) + "\n");
  // The bound artifact is tracked while the plan is presented and approved (R7-3 demands it), then
  // untracked and git-ignored: its bytes survive only on the origin device, which is exactly the
  // state a clone cannot reproduce (section 22.5, DWP-REBIND-ARTIFACT-LOST).
  if (hideReadiness) {
    git(dir, ["rm", "-q", "--cached", "--", readinessPath]);
    mkdirSync(join(dir, ".git", "info"), { recursive: true }); writeFileSync(join(dir, ".git", "info", "exclude"), readinessPath + "\n");
  }
  // The historical approval record and committed trust anchor travel with the clone. Staging
  // everything is scoped to this throwaway fixture repo; it is not a wildcard add in the real
  // repository. Ignored paths (the hideReadiness exclude above) stay out of the commit.
  git(dir, ["add", "-A"]); git(dir, ["commit", "-q", "-m", "fixture: approved"]);
  const state = JSON.parse(readFileSync(statePath(dir), "utf8"));
  assert.equal(state.planApproved, true, "fixture precondition: approved");
  const porcelain = git(dir, ["status", "--porcelain", "--untracked-files=all"]);
  assert.equal(porcelain, "", "fixture precondition: origin working tree is clean; git status --porcelain:\n" + porcelain);
  assert.equal(existsSync(join(dir, readinessPath)), true, "fixture precondition: readiness exists on the origin device");
  assert.equal(git(dir, ["ls-files", "--", readinessPath]) !== "", !hideReadiness, "fixture precondition: bound set tracking");
  return { dir, planPath, specPath, readinessPath, packageDeps: pkg.deps, state };
}

/** A second device: a real `git clone` of the origin; only committed bytes arrive. */
function cloneOf(origin, name) {
  const dir = mkdtempSync(join(tmpdir(), `rebind-approval-clone-${name}-`)); roots.push(dir);
  rmSync(dir, { recursive: true, force: true });
  git(tmpdir(), ["clone", "-q", "-c", "core.autocrlf=false", origin.dir, dir]); configureRepo(dir);
  const { gitCandidate, ...packageDeps } = origin.packageDeps; // real git ancestry, see R75_SEAM
  void gitCandidate;
  return { dir, deps: { dir, now: () => "2026-10-08T12:00:00.000Z", ownerNonce: () => `rebind-clone-${String(++nonce).padStart(8, "0")}`,
    env: ENV, readHumanApprovalMode: () => null, ...packageDeps } };
}

function rebindPayload(result) {
  assert.ok(result.out.trim().startsWith("{"), `rebind-approval must print one JSON object (exit ${result.status}; stderr: ${result.err.slice(0, 160)})`);
  const payload = JSON.parse(result.out);
  assert.equal(payload.schema, REBIND_SCHEMA);
  return payload;
}
const stateBytes = (dir) => readFileSync(statePath(dir));
const stateDigest = (dir) => sha256CanonicalJson(JSON.parse(stateBytes(dir).toString("utf8")));
function commandActions(node, out = []) {
  if (Array.isArray(node)) node.forEach((n) => commandActions(n, out));
  else if (node && typeof node === "object") {
    if (Array.isArray(node.argv)) out.push(node);
    Object.values(node).forEach((v) => commandActions(v, out));
  }
  return out;
}

test("R7-5a: a clone of an approved, committed fixture reaches verified with zero signatures and no State change", () => {
  const origin = approvedOrigin("a");
  const clone = cloneOf(origin, "a");
  assert.equal(git(clone.dir, ["status", "--porcelain"]), "", "precondition: clone is clean");
  assert.equal(JSON.parse(stateBytes(clone.dir)).planApproved, true, "precondition: approval record arrived by clone");
  const stateBefore = stateBytes(clone.dir); const digestBefore = stateDigest(clone.dir);
  const treeBefore = worktreeSnapshot(clone.dir); const privateBefore = privateSnapshot(clone.dir);

  const result = invoke(["rebind-approval"], clone.deps);
  const payload = rebindPayload(result);
  assert.equal(result.status, 0, result.err);
  assert.equal(payload.status, "verified");

  assert.deepEqual(stateBytes(clone.dir), stateBefore, "the approval record bytes stay identical");
  assert.equal(stateDigest(clone.dir), digestBefore, "the State digest is unchanged");
  assert.deepEqual([...worktreeSnapshot(clone.dir)], [...treeBefore], "zero tracked or untracked working-tree change (zero signature artifacts)");
  assert.equal(git(clone.dir, ["status", "--porcelain"]), "");
  assert.doesNotMatch(result.out, /signIntentCommand|authorizeBySignatureCommand/u, "no signature is requested");
  const created = [...privateSnapshot(clone.dir).keys()].filter((p) => !privateBefore.has(p));
  assert.ok(created.length >= 1, "a device-local receipt is written in private state");
  const packageSha = origin.state.planApproval.designWorkflowPackageSha256;
  assert.ok(created.some((p) => readFileSync(join(clone.dir, ".git", "agent-pipeline") + p, "utf8").includes(packageSha)), "the receipt names the approved package digest");
  assert.equal([...privateSnapshot(clone.dir).keys()].filter((p) => !privateBefore.has(p) && /proof|signature/iu.test(p)).length, 0, "no signature material in private state");
});

test("R7-5b: a changed PRD or Spec byte yields digest-set-changed and no rebind", () => {
  for (const which of ["prd", "spec"]) {
    const origin = approvedOrigin(`b-${which}`);
    const clone = cloneOf(origin, `b-${which}`);
    const changed = which === "prd" ? origin.planPath : origin.specPath;
    writeFileSync(join(clone.dir, changed), readFileSync(join(clone.dir, changed), "utf8") + "One changed line.\n");
    git(clone.dir, ["add", "--", changed]); git(clone.dir, ["commit", "-q", "-m", "fixture: change " + which]);
    assert.equal(git(clone.dir, ["status", "--porcelain"]), "", "precondition: the changed bytes are committed, so tracked bytes differ");
    const stateBefore = stateBytes(clone.dir); const treeBefore = worktreeSnapshot(clone.dir); const privateBefore = privateSnapshot(clone.dir);

    const result = invoke(["rebind-approval"], clone.deps);
    const payload = rebindPayload(result);
    assert.notEqual(result.status, 0, `${which}: the route refuses`);
    assert.equal(payload.status, "digest-set-changed", which);
    assert.ok(result.out.includes(changed), `${which}: the changed bound path is named`);

    assert.deepEqual(stateBytes(clone.dir), stateBefore, `${which}: no State change`);
    assert.deepEqual([...worktreeSnapshot(clone.dir)], [...treeBefore], `${which}: nothing written to the working tree`);
    assert.deepEqual([...privateSnapshot(clone.dir)], [...privateBefore], `${which}: no receipt, so no rebind`);
  }
});

test("R7-5c: a bound artifact absent from the clone yields DWP-REBIND-ARTIFACT-LOST with the attended prerequisite and reuses nothing", () => {
  const origin = approvedOrigin("c", { hideReadiness: true });
  const clone = cloneOf(origin, "c");
  assert.equal(existsSync(join(clone.dir, origin.readinessPath)), false, "precondition: the bound artifact never reached the clone");
  assert.equal(git(clone.dir, ["status", "--porcelain"]), "", "precondition: clone is clean");
  assert.equal(readFileSync(join(clone.dir, origin.planPath), "utf8"), readFileSync(join(origin.dir, origin.planPath), "utf8"), "precondition: PRD unchanged");
  assert.equal(readFileSync(join(clone.dir, origin.specPath), "utf8"), readFileSync(join(origin.dir, origin.specPath), "utf8"), "precondition: Spec unchanged");
  const stateBefore = stateBytes(clone.dir); const treeBefore = worktreeSnapshot(clone.dir); const privateBefore = privateSnapshot(clone.dir);

  const result = invoke(["rebind-approval"], clone.deps);
  const payload = rebindPayload(result);
  assert.notEqual(result.status, 0);
  assert.equal(payload.status, "refused");
  assert.equal(payload.code, "DWP-REBIND-ARTIFACT-LOST");
  assert.equal(payload.attendedPrerequisite?.kind, "attended-prerequisite");
  const prerequisite = JSON.stringify(payload.attendedPrerequisite);
  assert.ok(prerequisite.includes(origin.readinessPath), "the prerequisite names the lost bound path");
  assert.match(prerequisite, /origin/iu, "route 1: retrieve the bound bytes from the origin device");
  assert.match(prerequisite, /re-?approv/iu, "route 2: re-approve");

  assert.equal(existsSync(join(clone.dir, origin.readinessPath)), false, "the artifact is never regenerated");
  assert.deepEqual([...worktreeSnapshot(clone.dir)], [...treeBefore], "no artifact of any kind is written, nothing is reused or recreated");
  assert.deepEqual(stateBytes(clone.dir), stateBefore, "no State change");
  assert.deepEqual([...privateSnapshot(clone.dir)], [...privateBefore], "no receipt and no prior evidence promoted into private state");
});

// ALF-K29 / backlog item pipeline.approval-bound-design-package-lives-in-an-ignored-directory, open entry
// "2026-10-08 recurrence: the private readiness receipt and Advisor course stay device-local; survival of
// the full bound set across a device switch is not shown". The bound set splits in two:
//   committed (tracked-required): the package, the Advisor receipt, the readiness file, PRD, Spec and the
//     approval record in project/pipeline-state.json -- they arrive with a clone;
//   device-local (private state): the host-observed readiness receipt `.git/agent-pipeline/design-readiness/`
//     and the Advisor course `.git/agent-pipeline/design-advisor-courses/` -- they never arrive.
// PO decision BL (R7-5): an approved plan does not need the device-local parts again. R7-5a above reuses the
// origin's host-execution test seam, so it cannot show that; these cases run the clone with NO seam and
// with the origin's device-local stores populated, then pin the one remaining place a device-local part is
// still demanded (the pre-approval reader) to a self-describing refusal with a repair that actually runs.
function seedDeviceLocalStores(origin) {
  const readiness = join(origin.dir, ".git", "agent-pipeline", "design-readiness", h("4"));
  const course = join(origin.dir, ".git", "agent-pipeline", "design-advisor-courses", h("4"));
  for (const directory of [readiness, course]) mkdirSync(directory, { recursive: true });
  writeFileSync(join(readiness, `drh_${"a".repeat(32)}.json`), "{\"origin-device-readiness-receipt\":true}\n");
  writeFileSync(join(course, "dac_origin.json"), "{\"origin-device-advisor-course\":true}\n");
  return { readiness, course };
}
const cloneBareDeps = (clone) => { // the clone's deps WITHOUT the origin's host-execution / candidate test seam
  const { dir, now, ownerNonce, env, readHumanApprovalMode } = clone.deps;
  return { dir, now, ownerNonce, env, readHumanApprovalMode };
};
function headCandidate(dir) {
  return { commit: git(dir, ["rev-parse", "HEAD"]), tree: git(dir, ["rev-parse", "HEAD^{tree}"]) };
}

test("[bound set / device switch] the committed bound set alone verifies the approval on a clone whose device-local stores are absent", async () => {
  const { classifyBoundPathReference } = await import("../lib/bound-path-classification.mjs");
  const origin = approvedOrigin("bs-survive");
  const seeded = seedDeviceLocalStores(origin);
  assert.equal(existsSync(seeded.readiness) && existsSync(seeded.course), true, "precondition: the origin device holds both device-local stores");
  const clone = cloneOf(origin, "bs-survive");
  assert.deepEqual([...privateSnapshot(clone.dir).keys()], [], "precondition: nothing of .git/agent-pipeline arrived by clone");
  assert.equal(git(clone.dir, ["status", "--porcelain"]), "", "precondition: clone is clean");

  const result = invoke(["rebind-approval"], cloneBareDeps(clone));
  const payload = rebindPayload(result);
  assert.equal(result.status, 0, `${result.err} ${result.out}`);
  assert.equal(payload.status, "verified", "no host-execution seam, no private store: the committed state alone verifies");
  assert.equal(payload.readinessHostExecution, "not-required-on-rebind");

  const receiptDir = join(clone.dir, ".git", "agent-pipeline", "rebind-approval");
  const receipt = JSON.parse(readFileSync(join(receiptDir, readdirSync(receiptDir)[0]), "utf8"));
  assert.ok(receipt.boundSet.length >= 3, "the bound set holds the package, the Advisor receipt, the readiness file and the sources");
  for (const { path } of receipt.boundSet) {
    assert.equal(classifyBoundPathReference(path), "tracked-required", `${path} is a committed home`);
    assert.notEqual(git(clone.dir, ["ls-files", "--", path]), "", `${path} is tracked on the clone`);
  }
  assert.equal(readdirSync(join(clone.dir, ".git", "agent-pipeline")).some((name) => /design-readiness|design-advisor-courses/u.test(name)), false,
    "verification neither needed nor created a device-local readiness or Advisor store");
});

test("[bound set / device switch] the pre-approval reader names the missing device-local part and ONE repair that runs on the clone", () => {
  const origin = approvedOrigin("bs-refusal");
  seedDeviceLocalStores(origin);
  const clone = cloneOf(origin, "bs-refusal");
  const read = readDesignWorkflowPackageFromRepository({ repoRoot: clone.dir, packagePath: origin.state.planApproval.designWorkflowPackagePath,
    readCandidate: () => headCandidate(clone.dir), requireCurrentCandidate: false });
  assert.equal(read.ok, false, "without the origin's host-observed receipt the default reader cannot admit the package");
  assert.equal(read.code, "DWP-READINESS-HOST-RECEIPT-UNAVAILABLE", "the existing typed code is unchanged");
  const finding = read.deviceLocal;
  assert.ok(finding && typeof finding === "object", `the refusal carries a typed device-local finding; got ${JSON.stringify(read)}`);
  assert.equal(finding.schema, "pipeline.device-local-bound-set-finding.v1");
  assert.equal(finding.part, "readiness-host-receipt");
  assert.match(finding.location, /^\.git\/agent-pipeline\/design-readiness\/?$/u);
  assert.match(finding.explanation, /device-local/iu);
  assert.deepEqual(finding.repair.argv.slice(1), ["rebind-approval"], "exactly one repair command");
  assert.equal(existsSync(finding.repair.argv[0]), true, "the repair names the real script on this device");
  assert.match(finding.repair.text, /rebind-approval/u);

  // The repair is runnable as given: it verifies the approval on the clone and requests nothing from the PO.
  const ran = spawnSync(process.execPath, finding.repair.argv, { cwd: clone.dir, encoding: "utf8", env: { ...process.env, ...ENV } });
  assert.ok(ran.stdout.trim().startsWith("{"), `repair must print one JSON object (exit ${ran.status}; stderr: ${ran.stderr.slice(0, 200)})`);
  const payload = JSON.parse(ran.stdout);
  assert.equal(payload.status, "verified", JSON.stringify(payload).slice(0, 400));
  assert.equal(payload.signaturesRequested, 0);
});

test("[bound set / device switch] every device-local refusal code maps to a finding; a content refusal code never does", async () => {
  const evidence = await import("../lib/design-readiness-host-evidence.mjs");
  assert.equal(typeof evidence.deviceLocalFindingForCode, "function", "design-readiness-host-evidence exports deviceLocalFindingForCode");
  const expected = new Map([
    ["DWP-READINESS-HOST-RECEIPT-UNAVAILABLE", "readiness-host-receipt"],
    ["DWP-READINESS-HOST-REPOSITORY-MISMATCH", "repository-identity"],
    ["DWP2-REPOSITORY-IDENTITY", "repository-identity"],
    ["DWP2-DURABLE-COURSE", "advisor-course"],
    ["DWP2-DURABLE-FAILURE", "advisor-course"],
  ]);
  for (const [code, part] of expected) {
    const finding = evidence.deviceLocalFindingForCode(code);
    assert.equal(finding?.part, part, code);
    assert.deepEqual(finding.repair.argv.slice(1), ["rebind-approval"], code);
  }
  for (const code of ["DWP-READINESS-HOST-RECEIPT-MISMATCH", "DWP-APPROVAL-DIGEST-DRIFT", "DWP2-PHYSICAL-DRIFT", "DWP-PACKAGE-PHYSICAL"]) {
    assert.equal(evidence.deviceLocalFindingForCode(code), null, `${code} is a content/tamper refusal, not a missing device-local part`);
  }
  const untouched = { ok: false, code: "DWP-READINESS-HOST-RECEIPT-MISMATCH" };
  assert.deepEqual(evidence.withDeviceLocalFinding(untouched), untouched, "a content refusal passes through unchanged");
  assert.equal(evidence.withDeviceLocalFinding({ ok: true }).ok, true);
});

const INSPECT_TODO = "onboarding inspect on the throwaway clone returns status partial (partial_authority, nextAction null) because the clone is not an onboarded project; the ready branch that calls designToImplementationHandoverAction is never reached, so the reopen-design precondition cannot be established on this fixture";
test("inspect of an approval that cannot be verified on this checkout lists rebind-approval alongside reopen-design", { todo: INSPECT_TODO }, () => {
  const origin = approvedOrigin("inspect", { hideReadiness: true });
  const clone = cloneOf(origin, "inspect");
  const before = worktreeSnapshot(clone.dir);
  const inspected = spawnSync(process.execPath, [ONBOARDING, "inspect", "--root", clone.dir, "--intent", "bootstrap", "--runner", "claude"],
    { encoding: "utf8", cwd: clone.dir, env: { ...process.env, ...ENV } });
  assert.ok(inspected.stdout.trim().startsWith("{"), `inspect must print JSON (exit ${inspected.status}; stderr: ${inspected.stderr.slice(0, 160)})`);
  const payload = JSON.parse(inspected.stdout);
  const verbs = commandActions(payload.nextAction).map((action) => action.argv[1]);
  assert.ok(verbs.includes("reopen-design"), `precondition: reopen-design is offered today (offered: ${verbs.join(",") || "none"}; status ${payload.status}; keys ${Object.keys(payload).join(",")}; nextAction ${JSON.stringify(payload.nextAction)?.slice(0, 900)}; diagnostics ${JSON.stringify(payload.diagnostics)?.slice(0, 1400)})`);
  assert.ok(verbs.includes("rebind-approval"), "rebind-approval is offered next to reopen-design, not only reopen-design");
  assert.deepEqual([...worktreeSnapshot(clone.dir)], [...before], "inspect remains read-only");
});

// R7-5 for an accepted-contract approval (plan-approval v9), PO decision 2026-10-17 (WSL session):
// only the two device-local authority fields are re-bound, through a device-local receipt. These
// cases pin the receipt contract every consumer relies on: it maps exactly this approval, exactly
// its origin values and exactly this device's current values, and nothing else ever matches.
const DR_STORED = Object.freeze({ schema: "pipeline.po-gate-authority.v2", humanFacing: "en", sourceSha256: h("1"),
  runtimeSha256: h("2"), receiptSha256: h("3"), repositoryFingerprint: h("4"), planPath: "specs/f/prd_f.md",
  planSha256: h("5"), specPath: "specs/f/spec.md", specSha256: h("6") });
const DR_CURRENT = Object.freeze({ ...DR_STORED, receiptSha256: h("7"), repositoryFingerprint: h("8") });
const drApproval = (authority = DR_STORED, contract = h("9")) => ({ schema: "pipeline.plan-approval.v9",
  poGateAuthority: { ...authority }, acceptedContract: { schema: "pipeline.accepted-delivery-contract-reference.v1", path: "x", sha256: contract } });
function drCommon() {
  const dir = mkdtempSync(join(tmpdir(), "device-rebind-"));
  roots.push(dir);
  return dir;
}
function drWritten(common, approval = drApproval()) {
  const receipt = createPlanApprovalDeviceRebindReceipt({ planApproval: approval, current: DR_CURRENT, envelopeSha256: h("9"), verifiedAt: "2026-10-18T00:00:00.000Z" });
  writePlanApprovalDeviceRebindReceipt(common, receipt);
  return receipt;
}

test("R7-5d: only the two device-local fields may differ for a device rebind", () => {
  assert.equal(differsOnlyInDeviceFields(DR_STORED, DR_CURRENT), true);
  assert.equal(differsOnlyInDeviceFields(DR_STORED, { ...DR_CURRENT, planSha256: h("a") }), false, "a changed PRD digest is not device-local");
  assert.equal(differsOnlyInDeviceFields(DR_STORED, { ...DR_CURRENT, sourceSha256: h("a") }), false, "a changed profile source is not device-local");
  const { specPath, ...missing } = DR_CURRENT;
  assert.equal(differsOnlyInDeviceFields(DR_STORED, missing), false, "a missing key never matches");
  assert.equal(differsOnlyInDeviceFields(DR_STORED, null), false);
  assert.equal(createPlanApprovalDeviceRebindReceipt({ planApproval: drApproval(), current: DR_STORED, envelopeSha256: h("9"), verifiedAt: "t" }), null,
    "no receipt when nothing device-local differs");
  assert.equal(createPlanApprovalDeviceRebindReceipt({ planApproval: drApproval(), current: { ...DR_CURRENT, specSha256: h("a") }, envelopeSha256: h("9"), verifiedAt: "t" }), null,
    "no receipt when a bound digest differs");
});

test("R7-5e: a written device rebind maps exactly this approval to this device's values", () => {
  const common = drCommon();
  const receipt = drWritten(common);
  assert.deepEqual(receipt.origin, { receiptSha256: h("3"), repositoryFingerprint: h("4") });
  assert.deepEqual(receipt.device, { receiptSha256: h("7"), repositoryFingerprint: h("8") });
  const rebind = readPlanApprovalDeviceRebind({ gitCommonDir: common, planApproval: drApproval(), current: DR_CURRENT });
  assert.ok(rebind, "the exact receipt is honoured");
  assert.deepEqual(withOriginDeviceValues(DR_CURRENT, rebind), DR_STORED, "consumers see the approval's stored values again");
});

test("R7-5f: a device rebind never matches another approval, device or tampered receipt", () => {
  const common = drCommon();
  assert.equal(readPlanApprovalDeviceRebind({ gitCommonDir: common, planApproval: drApproval(), current: DR_CURRENT }), null, "no receipt: unchanged refusal");
  drWritten(common);
  assert.equal(readPlanApprovalDeviceRebind({ gitCommonDir: common, planApproval: drApproval(DR_STORED, h("b")), current: DR_CURRENT }), null,
    "another approval (different retained contract) does not match");
  assert.equal(readPlanApprovalDeviceRebind({ gitCommonDir: common, planApproval: drApproval(), current: { ...DR_CURRENT, repositoryFingerprint: h("c") } }), null,
    "a third clone does not match a receipt written for this one");
  assert.equal(readPlanApprovalDeviceRebind({ gitCommonDir: common, planApproval: drApproval(), current: { ...DR_CURRENT, planSha256: h("d") } }), null,
    "a changed PRD digest never matches, receipt or not");
  const tampered = { ...createPlanApprovalDeviceRebindReceipt({ planApproval: drApproval(), current: DR_CURRENT, envelopeSha256: h("9"), verifiedAt: "t" }),
    origin: { receiptSha256: h("e"), repositoryFingerprint: h("4") } };
  writePlanApprovalDeviceRebindReceipt(common, tampered);
  assert.equal(readPlanApprovalDeviceRebind({ gitCommonDir: common, planApproval: drApproval(), current: DR_CURRENT }), null,
    "a receipt whose origin values differ from the approval's is ignored");
});

// G20-58 (PO 2026-11-08, "Baue dafür einen heal für den agent"): a committed model-routing change in the PO profile
// source (pipeline.user.yaml, G20-43) staled the plan approval, and every dispatch was refused CVCT-AUTHORITY-STALE
// with only a full re-approval as repair. The profile source digest is now rebindable through the same receipt, but
// only when rebind-approval verified that nothing outside the model routing changed.
const DR_SOURCE_CURRENT = Object.freeze({ ...DR_CURRENT, sourceSha256: h("f") });

test("G20-58a: a profile-source receipt maps the approved source digest back, and only through its own field set", () => {
  assert.deepEqual([...PROFILE_SOURCE_REBIND_FIELDS], ["receiptSha256", "repositoryFingerprint", "sourceSha256"]);
  assert.equal(differsOnlyInDeviceFields(DR_STORED, DR_SOURCE_CURRENT, PROFILE_SOURCE_REBIND_FIELDS), true);
  assert.equal(differsOnlyInDeviceFields(DR_STORED, { ...DR_SOURCE_CURRENT, runtimeSha256: h("a") }, PROFILE_SOURCE_REBIND_FIELDS), false,
    "the runtime manifest digest stays bound");
  assert.equal(differsOnlyInDeviceFields(DR_STORED, { ...DR_SOURCE_CURRENT, humanFacing: "de" }, PROFILE_SOURCE_REBIND_FIELDS), false,
    "the operator language stays bound");
  assert.equal(createPlanApprovalDeviceRebindReceipt({ planApproval: drApproval(), current: DR_SOURCE_CURRENT, envelopeSha256: h("9"), verifiedAt: "t" }), null,
    "without the verified routing-only flag a changed source gets no receipt");
  assert.equal(createPlanApprovalDeviceRebindReceipt({ planApproval: drApproval(), current: DR_CURRENT, envelopeSha256: h("9"), verifiedAt: "t", profileSourceRebound: true }), null,
    "the flag never produces a source receipt when the source did not change");
  const common = drCommon();
  const deviceOnly = createPlanApprovalDeviceRebindReceipt({ planApproval: drApproval(), current: DR_CURRENT, envelopeSha256: h("9"), verifiedAt: "t" });
  writePlanApprovalDeviceRebindReceipt(common, deviceOnly);
  for (const reader of [readPlanApprovalDeviceRebind, readKernelPlanApprovalDeviceRebind]) {
    assert.equal(reader({ gitCommonDir: common, planApproval: drApproval(), current: DR_SOURCE_CURRENT }), null,
      "a device-local-only receipt never covers a changed profile source");
  }
  const receipt = createPlanApprovalDeviceRebindReceipt({ planApproval: drApproval(), current: DR_SOURCE_CURRENT, envelopeSha256: h("9"),
    verifiedAt: "t", profileSourceRebound: true });
  assert.deepEqual(receipt.origin, { receiptSha256: h("3"), repositoryFingerprint: h("4"), sourceSha256: h("1") });
  writePlanApprovalDeviceRebindReceipt(common, receipt);
  for (const reader of [readPlanApprovalDeviceRebind, readKernelPlanApprovalDeviceRebind]) {
    const rebind = reader({ gitCommonDir: common, planApproval: drApproval(), current: DR_SOURCE_CURRENT });
    assert.ok(rebind, "the writer's receipt is honoured by both the lib and the kernel reader");
    assert.deepEqual(withOriginDeviceValues(DR_SOURCE_CURRENT, rebind), DR_STORED, "consumers see the approved values again");
    assert.equal(reader({ gitCommonDir: common, planApproval: drApproval(), current: { ...DR_SOURCE_CURRENT, sourceSha256: h("0") } }), null,
      "a further source change after the receipt is not covered");
    assert.equal(reader({ gitCommonDir: common, planApproval: drApproval(), current: { ...DR_SOURCE_CURRENT, planSha256: h("d") } }), null,
      "a changed PRD digest never matches");
  }
});

function profileSourceRepo(text) {
  const dir = mkdtempSync(join(tmpdir(), "profile-source-"));
  roots.push(dir);
  const git = (...args) => {
    const result = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
  };
  git("init", "-q");
  git("config", "user.name", "Fixture");
  git("config", "user.email", "fixture@example.invalid");
  git("config", "core.autocrlf", "false");
  writeFileSync(join(dir, "pipeline.user.yaml"), text);
  git("add", "pipeline.user.yaml");
  git("commit", "-q", "-m", "approved profile");
  return dir;
}
const APPROVED_PROFILE = [
  "gates:", "  push_approval: \"signature\"", "core_registry_sha256: \"" + h("1") + "\"",
  "routing:", "  roles:", "    critic:", "      effort: \"high\"", "",
].join("\n");

test("G20-58b: a routing-only profile source change is verified against the approved bytes from history", () => {
  const dir = profileSourceRepo(APPROVED_PROFILE);
  const approvedSha256 = hash(APPROVED_PROFILE);
  const routed = APPROVED_PROFILE.replace("effort: \"high\"", "effort: \"low\"").replace(h("1"), h("2"));
  writeFileSync(join(dir, "pipeline.user.yaml"), routed);
  assert.deepEqual(routingOnlyProfileSourceChange({ root: dir, approvedSha256, currentSha256: hash(routed) }), { ok: true });
  const crlfApproved = hash(APPROVED_PROFILE.replace(/\n/gu, "\r\n"));
  assert.deepEqual(routingOnlyProfileSourceChange({ root: dir, approvedSha256: crlfApproved, currentSha256: hash(routed) }), { ok: true },
    "an approval taken on a CRLF checkout finds the same committed version");
});

test("G20-58c: any change outside the model routing, unknown approved bytes or a foreign current file are refused", () => {
  const dir = profileSourceRepo(APPROVED_PROFILE);
  const approvedSha256 = hash(APPROVED_PROFILE);
  const weakened = APPROVED_PROFILE.replace("\"signature\"", "\"chat\"").replace("effort: \"high\"", "effort: \"low\"");
  writeFileSync(join(dir, "pipeline.user.yaml"), weakened);
  assert.deepEqual(routingOnlyProfileSourceChange({ root: dir, approvedSha256, currentSha256: hash(weakened) }),
    { ok: false, code: "DWP-REBIND-PROFILE-SOURCE-CHANGED", extra: { changedKeys: ["gates"] } });
  const added = `${APPROVED_PROFILE}autonomy:\n  wip_limit: 9\n`;
  writeFileSync(join(dir, "pipeline.user.yaml"), added);
  assert.deepEqual(routingOnlyProfileSourceChange({ root: dir, approvedSha256, currentSha256: hash(added) }).extra, { changedKeys: ["autonomy"] },
    "a new top-level key is a change");
  assert.equal(routingOnlyProfileSourceChange({ root: dir, approvedSha256: h("e"), currentSha256: hash(added) }).code,
    "DWP-REBIND-PROFILE-SOURCE-UNAVAILABLE", "approved bytes absent from history are never assumed");
  assert.equal(routingOnlyProfileSourceChange({ root: dir, approvedSha256, currentSha256: h("e") }).code,
    "DWP-REBIND-PROFILE-SOURCE-UNAVAILABLE", "the current bytes must be the ones the authority read");
});

// G20-64 (measured live 2026-11-08 after 20b was installed): rebind-approval passed the routing-only check, then the
// retained contract readback refused CAC-SOURCE-UNAVAILABLE because acceptedOriginalMode compared the full bytes of the
// PO profile source with the approved ones a second time. Both places now share one rule.
test("G20-64: the shared profile-source rule ignores only the model routing, for rebind and contract readback alike", () => {
  const routed = APPROVED_PROFILE.replace("effort: \"high\"", "effort: \"low\"").replace(h("1"), h("2"));
  assert.deepEqual(profileSourceChangedKeys(APPROVED_PROFILE, routed), []);
  assert.deepEqual(profileSourceChangedKeys(APPROVED_PROFILE, APPROVED_PROFILE.replace("\"signature\"", "\"chat\"")), ["gates"]);
  assert.deepEqual(profileSourceChangedKeys(APPROVED_PROFILE, "gates: [unclosed"), ["<unparseable>"]);
  assert.deepEqual(profileSourceChangedKeys(APPROVED_PROFILE, "- a\n- b\n"), ["<root>"]);
});

// F36 (measured live 2026-11-10 after candidate 23): one routing line projected into the runtime manifest left the
// approval unrebindable, DWP-REBIND-AUTHORITY-CHANGED with runtimeSha256, and every dispatch stayed refused.
const DR_ROUTING_CURRENT = Object.freeze({ ...DR_SOURCE_CURRENT, runtimeSha256: h("a") });

test("F36a: a routing receipt maps source and runtime digests back, only when both were verified, and both readers honour it", () => {
  assert.deepEqual([...PROFILE_ROUTING_REBIND_FIELDS], ["receiptSha256", "repositoryFingerprint", "sourceSha256", "runtimeSha256"]);
  const input = { planApproval: drApproval(), current: DR_ROUTING_CURRENT, envelopeSha256: h("9"), verifiedAt: "t" };
  assert.equal(createPlanApprovalDeviceRebindReceipt(input), null, "no flag, no receipt");
  assert.equal(createPlanApprovalDeviceRebindReceipt({ ...input, profileSourceRebound: true }), null, "a verified source does not cover the runtime manifest");
  assert.equal(createPlanApprovalDeviceRebindReceipt({ ...input, profileRuntimeRebound: true }), null, "the runtime flag never stands alone");
  assert.equal(createPlanApprovalDeviceRebindReceipt({ ...input, current: { ...DR_CURRENT, runtimeSha256: h("a") }, profileSourceRebound: true, profileRuntimeRebound: true }), null,
    "a runtime manifest that moved without its source is not a routing change");
  const common = drCommon();
  const receipt = createPlanApprovalDeviceRebindReceipt({ ...input, profileSourceRebound: true, profileRuntimeRebound: true });
  assert.equal(receipt.origin.runtimeSha256, DR_STORED.runtimeSha256);
  writePlanApprovalDeviceRebindReceipt(common, receipt);
  for (const reader of [readPlanApprovalDeviceRebind, readKernelPlanApprovalDeviceRebind]) {
    const rebind = reader({ gitCommonDir: common, planApproval: drApproval(), current: DR_ROUTING_CURRENT });
    assert.ok(rebind, "both readers honour the receipt");
    assert.deepEqual(withOriginDeviceValues(DR_ROUTING_CURRENT, rebind), DR_STORED, "consumers see the approved values again");
    assert.equal(reader({ gitCommonDir: common, planApproval: drApproval(), current: { ...DR_ROUTING_CURRENT, runtimeSha256: h("0") } }), null, "a further runtime change is not covered");
    assert.equal(reader({ gitCommonDir: common, planApproval: drApproval(), current: { ...DR_ROUTING_CURRENT, humanFacing: "de" } }), null, "the operator language stays bound");
  }
});

const APPROVED_RUNTIME = ["schema: pipeline.manifest.v0", "gates:", "  push:", "    mode: blocking", "modelRouting:", "  goldfish_deep:", "    effort: medium", ""].join("\n");

test("F36b: a runtime manifest that changed in modelRouting alone passes; a gate, a new key or unknown bytes never do", () => {
  const dir = profileSourceRepo(APPROVED_PROFILE);
  const git = (...args) => assert.equal(spawnSync("git", args, { cwd: dir, encoding: "utf8" }).status, 0);
  mkdirSync(join(dir, "project"), { recursive: true });
  writeFileSync(join(dir, "project/pipeline.yaml"), APPROVED_RUNTIME);
  git("add", "project/pipeline.yaml");
  git("commit", "-q", "-m", "approved runtime");
  const approvedSha256 = hash(APPROVED_RUNTIME);
  const check = (text) => { writeFileSync(join(dir, "project/pipeline.yaml"), text); return routingOnlyProfileRuntimeChange({ root: dir, approvedSha256, currentSha256: hash(text) }); };
  assert.deepEqual(check(APPROVED_RUNTIME.replace("effort: medium", "effort: high")), { ok: true });
  assert.deepEqual(check(APPROVED_RUNTIME.replace("mode: blocking", "mode: advisory").replace("effort: medium", "effort: high")),
    { ok: false, code: "DWP-REBIND-PROFILE-RUNTIME-CHANGED", extra: { changedKeys: ["gates"] } });
  assert.deepEqual(check(`${APPROVED_RUNTIME}flags:\n  has_ui: true\n`).extra, { changedKeys: ["flags"] });
  assert.equal(routingOnlyProfileRuntimeChange({ root: dir, approvedSha256: h("e"), currentSha256: hash(readFileSync(join(dir, "project/pipeline.yaml"))) }).code, "DWP-REBIND-PROFILE-RUNTIME-UNAVAILABLE");
});

test("R7-5g: rebind-approval --help and -h answer the question and run nothing; an argument is refused", () => {
  const origin = approvedOrigin("help");
  const clone = cloneOf(origin, "help");
  const stateBefore = stateBytes(clone.dir); const privateBefore = privateSnapshot(clone.dir);
  for (const flag of ["--help", "-h"]) {
    const result = invoke(["rebind-approval", flag], clone.deps);
    assert.equal(result.status, 0, result.err);
    assert.match(result.out, /Usage: node pipeline-state\.mjs rebind-approval/u);
    assert.doesNotMatch(result.out, /"status"/u, "help prints usage, not a rebind result");
  }
  const extra = invoke(["rebind-approval", "--by", "someone"], clone.deps);
  assert.equal(extra.status, 2);
  assert.match(extra.err, /takes no argument/u);
  assert.deepEqual(stateBytes(clone.dir), stateBefore, "State is unchanged");
  assert.deepEqual([...privateSnapshot(clone.dir).keys()], [...privateBefore.keys()], "no receipt is written by --help, -h or a refused argument");
});

test("R7-5h: every lifecycle verb answers --help and -h with its usage and runs nothing", () => {
  const origin = approvedOrigin("allhelp");
  const clone = cloneOf(origin, "allhelp");
  const stateBefore = stateBytes(clone.dir); const privateBefore = privateSnapshot(clone.dir); const treeBefore = worktreeSnapshot(clone.dir);
  for (const verb of ["submit-plan", "present-plan", "approve-plan", "reopen-design", "set-phase", "close-feature", "discard-feature",
    "approve-push", "configure-verify", "materialize-architecture", "cancel-submitted-plan"]) {
    for (const flag of ["--help", "-h"]) {
      const result = invoke([verb, flag], clone.deps);
      assert.equal(result.status, 0, `${verb} ${flag}: ${result.err}`);
      assert.match(result.out, new RegExp(`Usage: node pipeline-state\\.mjs ${verb} `, "u"), `${verb} ${flag}`);
    }
    const mixed = invoke([verb, "--by", "someone", "--help"], clone.deps);
    assert.equal(mixed.status, 0, `${verb} with --help after a flag: ${mixed.err}`);
  }
  assert.deepEqual(stateBytes(clone.dir), stateBefore, "State is unchanged");
  assert.deepEqual([...privateSnapshot(clone.dir)], [...privateBefore], "no private record is written");
  assert.deepEqual([...worktreeSnapshot(clone.dir)], [...treeBefore], "the worktree is unchanged");
});

// C72b D1 (C45, AC-264): an accepted-contract approval on a checkout whose PO gate authority or profile cannot be derived (a stale or missing local profile receipt) was
// refused DWP-REBIND-AUTHORITY-UNAVAILABLE with "repair the PO profile receipt (setup)" and no command. The repair now names the exact one for the root it ran against.
test("C72b D1 C45: DWP-REBIND-AUTHORITY-UNAVAILABLE names po-gate-profile-repair plan --root <root> and the apply action its plan prints", () => {
  const dir = mkdtempSync(join(tmpdir(), "rebind-unavailable-"));
  roots.push(dir);
  mkdirSync(join(dir, "project"), { recursive: true });
  writeFileSync(join(dir, "project", "pipeline-state.json"), `${JSON.stringify({ planApproved: true, planApproval: { schema: "pipeline.plan-approval.v9", poGateAuthority: {} } })}\n`);
  const result = rebindApproval({ dir });
  assert.equal(result.exit, 2);
  assert.equal(result.payload.status, "refused");
  assert.equal(result.payload.code, "DWP-REBIND-AUTHORITY-UNAVAILABLE", JSON.stringify(result.payload));
  const repair = result.payload.repair;
  assert.match(repair, /po-gate-profile-repair\.mjs plan --root /u);
  assert.ok(repair.includes(`plan --root ${realpathSync(dir)}`), "the plan command names the root the rebind ran against");
  assert.match(repair, /po-gate-profile-repair\.mjs apply --root \S+ --plan-sha256 <\S+> --activate/u);
  assert.match(repair, /host boundary/u);
  assert.match(repair, /rebind-approval again/u, "the rebind is run again after the receipt is repaired");
});
