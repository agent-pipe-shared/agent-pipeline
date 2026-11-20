#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash, createHmac, generateKeyPairSync, sign } from "node:crypto";
import { createCriticalActionApprovalRequest, criticalActionSubjectSha256 } from "../lib/critical-action-approval-request.mjs";
import { readLastPrivateApproval, resolveCriticalApprovalCommonDir } from "../lib/critical-action-authorization.mjs";
import { afterEach, test } from "node:test";
import { chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { observeNativePlatformProcess } from "../lib/native-platform-process-observer.mjs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describeStateAuthorityRefusal, run } from "./pipeline-state.mjs";
import { planFeaturePackageReconcile, reconcileNoDriftOk, validateFeaturePackage } from "../lib/feature-package-topology.mjs";
import { inspectSignedDescriptorCustodyRepository, listActiveSessionDescriptors, startSessionDescriptor } from "../lib/worktree-lifecycle.mjs";
import { createControlledMethodRuntimeFixture } from "../lib/session-requester-bridge.mjs";
import { createSessionAuthorityParticipantPorts } from "../lib/session-authority-observers.mjs";
import { observeSessionCleanupState } from "../lib/onboarding-continuity.mjs";
import { initializeSessionAuthorityRegistry, reserveSessionAuthorityMember, withSessionAuthorityBoundary } from "../lib/session-authority-registry.mjs";

const roots = [];
const NOW = "2026-07-31T12:00:00.000Z";
const hash = (value) => createHash("sha256").update(value).digest("hex");
const h = (c) => c.repeat(64);
const canonical = (value) => value === null || typeof value !== "object" ? JSON.stringify(value) : Array.isArray(value) ? `[${value.map(canonical).join(",")}]` : `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
afterEach(() => { while (roots.length) rmSync(roots.pop(), { recursive: true, force: true }); });

function state(overrides = {}) {
  return {
    schema: "pipeline.state.v0",
    activeFeature: { id: "feature", planPath: "specs/feature/prd_feature.md", phase: "implementation" },
    planApproved: true,
    continuity: {
      schema: "pipeline.continuity.v0", featureId: "feature", revision: 7,
      runtime: { humanFacingLanguage: "en", activeDuty: "Coordinator", sessionCleanup: null },
      authority: { prd: { path: "specs/feature/prd_feature.md", sha256: h("1") }, spec: { path: "specs/feature/spec.md", sha256: h("2") }, result: null },
      queueHead: { packageId: "pkg", actionId: "review", nextAction: "review", productRetryCount: 0, environmentRerouteCount: 0, dispatch: null },
      blocker: null, acknowledgedFinal: null, resume: { mode: "immediate", sourceRevision: 7, reasonCode: "active-turn" }, recovery: null, decisionTxn: null, closeTransition: null,
      capacity: { concurrencyLimit: 4, reservedCriticSlots: 1, reservedRecoverySlots: 1, fallbackPolicy: "defer" },
      ...overrides,
    }, updatedAt: "2026-07-31T11:00:00.000Z",
  };
}

// The fixture owns its repository, so it can never resolve an enclosing one.
function initRepo(dir) {
  const git = (...args) => execFileSync("git", ["-C", dir, ...args], { stdio: "ignore" });
  git("init", "-q"); git("config", "user.name", "Fixture"); git("config", "user.email", "fixture@example.invalid");
}
// A consumer that closes a feature has its Spec folder committed: the close reads the candidate commit (Spec addenda, lapsed Critic
// findings, maintenance deliveries) and the feature's range from the first commit touching specs/<feature> (ADR-0096). An unborn HEAD
// or an uncommitted Spec folder fails as CLOSE-GIT or CLOSE-GATE-CHANGE-UNREADABLE before the gate a case means to reach.
function commitSpecFolder(dir) {
  const git = (...args) => execFileSync("git", ["-C", dir, ...args], { stdio: "ignore" });
  git("add", "--", "specs/feature");
  git("-c", "commit.gpgsign=false", "commit", "-q", "--no-verify", "-m", "fixture: approved Spec folder");
}

function fixture(name = "case", parent = tmpdir()) {
  const root = mkdtempSync(join(parent, `pipeline-result-bootstrap-${name}-`)); roots.push(root); initRepo(root);
  mkdirSync(join(root, ".claude")); mkdirSync(join(root, "specs", "feature"), { recursive: true });
  writeFileSync(join(root, "specs/feature/prd_feature.md"), "prd\n"); writeFileSync(join(root, "specs/feature/spec.md"), "spec\n");
  const historical = Buffer.from("# Feature result\n\nExisting canonical Markdown must survive intact.\n", "utf8");
  writeFileSync(join(root, "specs/feature/result.md"), historical);
  commitSpecFolder(root);
  const commonDir = join(root, ".git-common"); mkdirSync(commonDir, { mode: 0o700 });
  const value = state();
  value.continuity.authority.prd.sha256 = hash(readFileSync(join(root, "specs/feature/prd_feature.md")));
  value.continuity.authority.spec.sha256 = hash(readFileSync(join(root, "specs/feature/spec.md")));
  const authority = { schema: "pipeline.po-gate-authority.v2", humanFacing: "en", sourceSha256: h("1"), runtimeSha256: h("2"), receiptSha256: h("3"), repositoryFingerprint: h("4"), planPath: value.continuity.authority.prd.path, planSha256: value.continuity.authority.prd.sha256, specPath: value.continuity.authority.spec.path, specSha256: value.continuity.authority.spec.sha256 };
  const submission = { schema: "pipeline.plan-submission.v1", featureId: "feature", planPath: authority.planPath, planSha256: authority.planSha256, specPath: authority.specPath, specSha256: authority.specSha256, profile: "feature", profileSha256: h("5"), submittedBy: "Coordinator", submittedAt: "2026-07-31T10:00:00.000Z" };
  value.planSubmission = submission;
  value.planApproval = { schema: "pipeline.plan-approval.v4", approvedBy: "PO", approvedAt: "2026-07-31T10:05:00.000Z", submissionSha256: hash(canonical(submission)), profileSha256: submission.profileSha256, poGateAuthority: authority, priorInvalidationSha256: null };
  const statePath = join(root, ".claude", "pipeline-state.json"); writeFileSync(statePath, JSON.stringify(value, null, 2) + "\n");
  return { root, statePath, value, historical, resultPath: join(root, "specs/feature/result.md"), commonDir, journalPath: join(commonDir, "agent-pipeline", "result-bootstrap", "journal") };
}

function invoke(root, argv, extra = {}) {
  const out = []; const err = []; const log = console.log; const error = console.error;
  console.log = (...v) => out.push(v.join(" ")); console.error = (...v) => err.push(v.join(" "));
  try { return { status: run(argv, { dir: root, now: () => NOW, gitCommonDir: () => ({ ok: true, path: join(root, ".git-common") }), ...extra }), out: out.join("\n"), err: err.join("\n") }; }
  finally { console.log = log; console.error = error; }
}

function plan(f) {
  const before = readFileSync(f.statePath); const value = invoke(f.root, ["continuity-result-bootstrap-plan"]);
  assert.equal(value.status, 0, value.err); assert.deepEqual(readFileSync(f.statePath), before); return JSON.parse(value.out);
}

function registerPackage(f) {
  for (const name of ["acceptance.md", "candidate-evidence.md"]) writeFileSync(join(f.root, "specs/feature", name), `${name}\n`);
  const artifact = (kind, path, authority, mutability) => ({ class: kind, path, sha256: hash(readFileSync(join(f.root, path))), authority, mutability, retention: "active" });
  const manifest = {
    schema: "pipeline.feature-package.v1", feature: { id: "feature", rigor: 1 }, state: "implementing",
    artifacts: [
      artifact("prd", "specs/feature/prd_feature.md", true, "mutable"),
      artifact("spec", "specs/feature/spec.md", true, "immutable"),
      artifact("acceptance", "specs/feature/acceptance.md", true, "mutable"),
      artifact("result", "specs/feature/result.md", true, "append-only"),
      artifact("candidate-evidence", "specs/feature/candidate-evidence.md", false, "immutable"),
    ], candidate: null, supersedes: null,
  };
  const manifestPath = "specs/feature/lifecycle.json";
  writeFileSync(join(f.root, manifestPath), `${JSON.stringify(manifest, null, 2)}\n`);
  assert.equal(validateFeaturePackage(f.root, manifestPath).ok, true);
  return { manifestPath, manifest };
}

function legacyJournalFixture(name, stage = "post-state") {
  const f = fixture(name);
  const { manifestPath } = registerPackage(f);
  const oldSuffix = Buffer.from('```pipeline-result\n{"courseDecisionIntents":[],"courseDecisionReceipts":[],"decisionBriefs":[],"finalIntegrations":[]}\n```\n');
  const oldBytes = Buffer.concat([f.historical, oldSuffix]);
  const preState = readFileSync(f.statePath);
  const postState = structuredClone(f.value);
  postState.continuity.revision = 8;
  postState.continuity.resume.sourceRevision = 8;
  postState.continuity.authority.result = { path: "specs/feature/result.md", sha256: hash(oldBytes) };
  postState.updatedAt = NOW;
  const postStateBytes = Buffer.from(JSON.stringify(postState, null, 2) + "\n");
  writeFileSync(f.resultPath, oldBytes);
  if (stage === "post-state") writeFileSync(f.statePath, postStateBytes);
  const key = Buffer.alloc(32, 11);
  mkdirSync(join(f.commonDir, "agent-pipeline", "result-bootstrap"), { recursive: true, mode: 0o700 });
  writeFileSync(join(f.commonDir, "agent-pipeline", "result-bootstrap", "key"), key, { mode: 0o600 });
  const core = { schema: "pipeline.continuity-result-bootstrap-journal.v1", planSha256: h("a"),
    stateSha256: hash(preState), postStateSha256: hash(postStateBytes),
    result: { path: "specs/feature/result.md", sha256: hash(oldBytes) } };
  const mac = createHmac("sha256", key).update(JSON.stringify(core)).digest("hex");
  writeFileSync(f.journalPath, JSON.stringify({ ...core, mac }) + "\n", { mode: 0o600 });
  const action = ["continuity-result-bootstrap-apply", "--feature-id", "feature", "--expected-revision", "7",
    "--expected-state-sha256", core.stateSha256, "--expected-post-state-sha256", core.postStateSha256,
    "--updated-at", NOW, "--plan-sha256", core.planSha256, "--activate"];
  return { ...f, manifestPath, oldBytes, oldSuffix, action };
}

test("legacy MAC journal recovers the exact pre-fence postimage and yields the signed package preview", () => {
  const f = legacyJournalFixture("legacy-post");
  const manifestBefore = readFileSync(join(f.root, f.manifestPath));
  const result = invoke(f.root, f.action);
  assert.equal(result.status, 0, result.err);
  const receipt = JSON.parse(result.out);
  assert.equal(receipt.status, "recovered-legacy");
  assert.equal(receipt.completion.state, "reconciliation-pending");
  assert.equal(receipt.completion.preview.status, "reconcile-preview");
  assert.deepEqual(readFileSync(join(f.root, f.manifestPath)), manifestBefore);
  assert.deepEqual(readFileSync(f.resultPath).subarray(0, f.historical.length), f.historical);
  assert.equal(readFileSync(f.resultPath).includes(Buffer.from("pipeline.result-reconciliation-fence.v1")), true);
  assert.equal(JSON.parse(readFileSync(f.statePath)).continuity.authority.result.sha256, hash(readFileSync(f.resultPath)));
  assert.equal(existsSync(f.journalPath), false);
});

test("legacy journal repairs Result-before-State and replays each interrupted repair phase", () => {
  for (const [name, stage, seam] of [
    ["prestate", "pre-state", "afterLegacyResultRepairJournal"],
    ["after-result", "post-state", "afterLegacyResultRepairResult"],
    ["after-state", "post-state", "afterLegacyResultRepairState"],
  ]) {
    const f = legacyJournalFixture(name, stage);
    const stopped = invoke(f.root, f.action, { [seam]: () => false });
    assert.equal(stopped.status, 2, name);
    assert.equal(existsSync(f.journalPath), true, name);
    const resumed = invoke(f.root, f.action);
    assert.equal(resumed.status, 0, `${name}: ${resumed.err}`);
    assert.equal(JSON.parse(resumed.out).completion.preview.status, "reconcile-preview", name);
    assert.equal(existsSync(f.journalPath), false, name);
  }
});

test("legacy journal refuses forged proof, altered historical prefix and PRD drift without writing", () => {
  for (const kind of ["forged-mac", "prefix", "prd"]) {
    const f = legacyJournalFixture(`legacy-${kind}`);
    if (kind === "forged-mac") {
      const value = JSON.parse(readFileSync(f.journalPath)); value.mac = h("f");
      writeFileSync(f.journalPath, JSON.stringify(value) + "\n", { mode: 0o600 });
    }
    if (kind === "prefix") writeFileSync(f.resultPath, Buffer.concat([Buffer.from("tampered\n"), f.oldBytes]));
    if (kind === "prd") writeFileSync(join(f.root, "specs/feature/prd_feature.md"), "drift\n");
    const stateBefore = readFileSync(f.statePath);
    const resultBefore = readFileSync(f.resultPath);
    const manifestBefore = readFileSync(join(f.root, f.manifestPath));
    const refused = invoke(f.root, f.action);
    assert.equal(refused.status, 2, kind);
    assert.deepEqual(readFileSync(f.statePath), stateBefore, kind);
    assert.deepEqual(readFileSync(f.resultPath), resultBefore, kind);
    assert.deepEqual(readFileSync(join(f.root, f.manifestPath)), manifestBefore, kind);
  }
});

test("retired legacy journal exposes one exact signed repair preview and then the existing package reconcile", () => {
  const f = legacyJournalFixture("legacy-retired");
  rmSync(f.journalPath);
  const manifestBefore = readFileSync(join(f.root, f.manifestPath));
  const previewRun = invoke(f.root, ["continuity-result-bootstrap-plan"]);
  assert.equal(previewRun.status, 0, previewRun.err);
  const preview = JSON.parse(previewRun.out);
  assert.equal(preview.status, "legacy-repair-preview");
  assert.equal(preview.preview.result.from, hash(f.oldBytes));
  assert.equal(preview.applyAction.approvalKind, "feature-package-reconcile");
  const args = ["feature-package-reconcile", "--root", f.root, "--manifest", f.manifestPath, "--plan-sha256", preview.planSha256];
  const stateBefore = readFileSync(f.statePath); const resultBefore = readFileSync(f.resultPath);
  const defaultAbsent = invoke(f.root, args, { gitCandidate: () => ({ ok: true, commit: h("a"), tree: h("b") }) });
  assert.equal(defaultAbsent.status, 2); assert.deepEqual(readFileSync(f.statePath), stateBefore);
  assert.deepEqual(readFileSync(f.resultPath), resultBefore);
  const absent = invoke(f.root, args, { featurePackageReconcileApproval: () => ({ ok: false }), gitCandidate: () => ({ ok: true, commit: h("a"), tree: h("b") }) });
  assert.equal(absent.status, 2); assert.deepEqual(readFileSync(f.statePath), stateBefore);
  assert.deepEqual(readFileSync(f.resultPath), resultBefore);
  const repaired = invoke(f.root, args, { now: undefined, featurePackageReconcileApproval: () => ({ ok: true }), gitCandidate: () => ({ ok: true, commit: h("a"), tree: h("b") }) });
  assert.equal(repaired.status, 0, repaired.err);
  const receipt = JSON.parse(repaired.out);
  assert.equal(receipt.status, "legacy-repaired");
  assert.equal(receipt.completion.preview.status, "reconcile-preview");
  assert.deepEqual(readFileSync(join(f.root, f.manifestPath)), manifestBefore);
  const reconciled = invoke(f.root, ["feature-package-reconcile", "--root", f.root, "--manifest", f.manifestPath,
    "--plan-sha256", receipt.completion.planSha256], {
    featurePackageReconcileApproval: () => ({ ok: true }), gitCandidate: () => ({ ok: true, commit: h("a"), tree: h("b") }),
  });
  assert.equal(reconciled.status, 0, reconciled.err);
  assert.equal(validateFeaturePackage(f.root, f.manifestPath).ok, true);
});

test("signed legacy repair replays after interruption without consuming another approval", () => {
  const f = legacyJournalFixture("legacy-signed-replay"); rmSync(f.journalPath);
  const preview = JSON.parse(invoke(f.root, ["continuity-result-bootstrap-plan"]).out);
  const args = ["feature-package-reconcile", "--root", f.root, "--manifest", f.manifestPath, "--plan-sha256", preview.planSha256];
  const stopped = invoke(f.root, args, { featurePackageReconcileApproval: () => ({ ok: true }),
    gitCandidate: () => ({ ok: true, commit: h("a"), tree: h("b") }), afterLegacyResultRepairResult: () => false });
  assert.equal(stopped.status, 2);
  const resumed = invoke(f.root, args, { featurePackageReconcileApproval: () => ({ ok: false }) });
  assert.equal(resumed.status, 0, resumed.err);
  assert.equal(JSON.parse(resumed.out).completion.preview.status, "reconcile-preview");
});

test("signed legacy preview refuses source drift and forged repair replay without new writes", () => {
  const drift = legacyJournalFixture("legacy-signed-drift"); rmSync(drift.journalPath);
  const preview = JSON.parse(invoke(drift.root, ["continuity-result-bootstrap-plan"]).out);
  writeFileSync(join(drift.root, "specs/feature/spec.md"), "drift\n");
  const args = ["feature-package-reconcile", "--root", drift.root, "--manifest", drift.manifestPath, "--plan-sha256", preview.planSha256];
  const stateBefore = readFileSync(drift.statePath); const resultBefore = readFileSync(drift.resultPath);
  const refused = invoke(drift.root, args, { featurePackageReconcileApproval: () => ({ ok: true }),
    gitCandidate: () => ({ ok: true, commit: h("a"), tree: h("b") }) });
  assert.equal(refused.status, 2);
  assert.deepEqual(readFileSync(drift.statePath), stateBefore);
  assert.deepEqual(readFileSync(drift.resultPath), resultBefore);

  const keyless = legacyJournalFixture("legacy-signed-keyless"); rmSync(keyless.journalPath);
  const keylessPlan = JSON.parse(invoke(keyless.root, ["continuity-result-bootstrap-plan"]).out);
  rmSync(join(keyless.commonDir, "agent-pipeline", "result-bootstrap", "key"));
  let approvals = 0;
  const keylessResult = invoke(keyless.root, ["feature-package-reconcile", "--root", keyless.root, "--manifest", keyless.manifestPath,
    "--plan-sha256", keylessPlan.planSha256], { featurePackageReconcileApproval: () => { approvals++; return { ok: true }; },
    gitCandidate: () => ({ ok: true, commit: h("a"), tree: h("b") }) });
  assert.equal(keylessResult.status, 2); assert.equal(approvals, 0);
  assert.deepEqual(readFileSync(keyless.resultPath), keyless.oldBytes);

  const forged = legacyJournalFixture("legacy-signed-forged"); rmSync(forged.journalPath);
  const signedPlan = JSON.parse(invoke(forged.root, ["continuity-result-bootstrap-plan"]).out);
  const signedArgs = ["feature-package-reconcile", "--root", forged.root, "--manifest", forged.manifestPath, "--plan-sha256", signedPlan.planSha256];
  const stopped = invoke(forged.root, signedArgs, { featurePackageReconcileApproval: () => ({ ok: true }),
    gitCandidate: () => ({ ok: true, commit: h("a"), tree: h("b") }), afterLegacyResultRepairJournal: () => false });
  assert.equal(stopped.status, 2);
  const repairPath = join(forged.commonDir, "agent-pipeline", "result-bootstrap", "legacy-repair-journal");
  const record = JSON.parse(readFileSync(repairPath)); record.mac = h("f");
  writeFileSync(repairPath, JSON.stringify(record) + "\n", { mode: 0o600 });
  const oldState = readFileSync(forged.statePath); const oldResult = readFileSync(forged.resultPath);
  const replay = invoke(forged.root, signedArgs, { featurePackageReconcileApproval: () => ({ ok: true }) });
  assert.equal(replay.status, 2);
  assert.deepEqual(readFileSync(forged.statePath), oldState);
  assert.deepEqual(readFileSync(forged.resultPath), oldResult);
});

// Windows: Node synthesizes `.mode` on native Windows from the read-only
// attribute alone, so the bare `(info.mode & 0o077)` comparison in
// ensureBootstrapPrivateDirectory/readPrivateBootstrap failed closed
// unconditionally there (backlog/items/2026-08-18-windows-posix-mode-bit-
// checks-are-meaningless-on-ntfs.md). These inject `platform`/
// `assessWindowsPrivate` via the CLI's own `deps` seam to prove the win32
// branch decides the outcome, not the bare mode bits.
test("win32: a POSIX-insecure private result-bootstrap directory is admitted via the injected DACL assurance instead of failing closed (POSIX unchanged)", () => {
  const f = fixture("win32-secure"); const p = plan(f);
  // Exactly what the old bare `(info.mode & 0o077) !== 0` comparison would
  // have failed closed on unconditionally, on every platform.
  mkdirSync(join(f.commonDir, "agent-pipeline"), { recursive: true, mode: 0o755 });
  mkdirSync(join(f.commonDir, "agent-pipeline", "result-bootstrap"), { mode: 0o755 });
  const posix = invoke(f.root, p.applyAction.argv.slice(1));
  assert.equal(posix.status, 2);
  assert.doesNotMatch(posix.out, /"status":"(?:applied|replayed)"/);
  const win32Secure = invoke(f.root, p.applyAction.argv.slice(1), { platform: "win32", assessWindowsPrivate: () => ({ status: "secure" }) });
  assert.equal(win32Secure.status, 0, win32Secure.err);
});

test("win32: an insecure DACL assessment on the private result-bootstrap directory still fails closed", () => {
  const f = fixture("win32-insecure"); const p = plan(f);
  const win32Insecure = invoke(f.root, p.applyAction.argv.slice(1), { platform: "win32", assessWindowsPrivate: () => ({ status: "insecure" }) });
  assert.equal(win32Insecure.status, 2);
  assert.doesNotMatch(win32Insecure.out, /"status":"(?:applied|replayed)"/);
});

test("AC-047-143--146: readonly plan binds existing lowercase canonical Result prefix and strict appended fence", () => {
  const f = fixture("success"); const p = plan(f);
  const fence = Buffer.from("\n<!-- pipeline.result-reconciliation-fence.v1 -->\n```pipeline-result\n{\"courseDecisionIntents\":[],\"courseDecisionReceipts\":[],\"decisionBriefs\":[],\"finalIntegrations\":[]}\n```\n");
  assert.equal(p.schema, "pipeline.continuity-result-bootstrap-plan.v1"); assert.equal(p.preimage.result.path, "specs/feature/result.md"); assert.equal(p.preimage.result.sha256, hash(f.historical));
  assert.deepEqual(Buffer.from(p.preimage.historicalMarkdown.bytesBase64, "base64"), f.historical); assert.deepEqual(Buffer.from(p.append.bytesBase64, "base64"), fence);
  assert.deepEqual(Buffer.from(p.result.bytesBase64, "base64"), Buffer.concat([f.historical, fence])); assert.equal(existsSync(f.journalPath), false);
  assert.equal(p.applyAction.mutation, true); assert.equal(p.applyAction.requiresConfirmation, true); assert.equal(p.applyAction.argv.at(-1), "--activate");
  const applied = invoke(f.root, p.applyAction.argv.slice(1)); assert.equal(applied.status, 0, applied.err);
  assert.deepEqual(JSON.parse(applied.out).completion, {
    scope: "feature-closure", state: "in-progress", queueAction: "review", workflowTerminal: false,
  });
  const after = JSON.parse(readFileSync(f.statePath)); const expected = structuredClone(f.value);
  expected.continuity.revision = 8; expected.continuity.resume.sourceRevision = 8; expected.continuity.authority.result = { path: "specs/feature/result.md", sha256: p.result.sha256 }; expected.updatedAt = NOW;
  assert.deepEqual(after, expected); assert.deepEqual(readFileSync(f.resultPath), Buffer.from(p.result.bytesBase64, "base64")); assert.deepEqual(readFileSync(f.resultPath).subarray(0, f.historical.length), f.historical);
  assert.equal(existsSync(join(f.root, "specs/feature/Result.md")), false);
  assert.equal(existsSync(join(f.root, ".claude", ".pipeline-result-bootstrap-private")), false); assert.equal(existsSync(f.journalPath), false);
});

test("registered Result bootstrap preserves stale manifest authority and yields a provable signed reconciliation preview", () => {
  const f = fixture("registered"); const { manifestPath } = registerPackage(f);
  const manifestBytes = readFileSync(join(f.root, manifestPath));
  const p = plan(f);
  assert.equal(p.preimage.package.path, manifestPath);
  const applied = invoke(f.root, p.applyAction.argv.slice(1)); assert.equal(applied.status, 0, applied.err);
  const completion = JSON.parse(applied.out).completion;
  assert.equal(completion.state, "reconciliation-pending");
  assert.equal(completion.preview.status, "reconcile-preview");
  assert.equal(completion.preview.changes.length, 1);
  assert.equal(completion.preview.changes[0].class, "result");
  assert.equal(completion.preview.changes[0].from, hash(f.historical));
  assert.deepEqual(readFileSync(join(f.root, manifestPath)), manifestBytes);
  assert.equal(validateFeaturePackage(f.root, manifestPath).ok, false);
  assert.equal(planFeaturePackageReconcile(f.root, manifestPath, JSON.parse(readFileSync(f.statePath)).continuity.authority.result).status, "reconcile-preview");
  const replay = invoke(f.root, p.applyAction.argv.slice(1)); assert.equal(replay.status, 0, replay.err);
  assert.equal(JSON.parse(replay.out).completion.planSha256, completion.planSha256);
  const reconciled = invoke(f.root, ["feature-package-reconcile", "--root", f.root, "--manifest", manifestPath, "--plan-sha256", completion.planSha256], {
    featurePackageReconcileApproval: () => ({ ok: true }),
    gitCandidate: () => ({ ok: true, commit: h("a"), tree: h("b") }),
  });
  assert.equal(reconciled.status, 0, reconciled.err);
  assert.equal(validateFeaturePackage(f.root, manifestPath).ok, true);
  const afterReconcileReplay = invoke(f.root, p.applyAction.argv.slice(1));
  assert.equal(afterReconcileReplay.status, 0, afterReconcileReplay.err);
  assert.equal(JSON.parse(afterReconcileReplay.out).completion.queueAction, "review");
});

test("registered bootstrap interruption and replay retain a single provable reconciliation plan", () => {
  for (const [name, seam] of [["result", "afterResultBootstrapResult"], ["state", "afterResultBootstrapState"]]) {
    const f = fixture(`registered-${name}`); const { manifestPath } = registerPackage(f); const p = plan(f);
    const manifestBytes = readFileSync(join(f.root, manifestPath));
    assert.equal(invoke(f.root, p.applyAction.argv.slice(1), { [seam]: () => false }).status, 2);
    assert.equal(existsSync(f.journalPath), true);
    assert.deepEqual(readFileSync(join(f.root, manifestPath)), manifestBytes);
    const resumed = invoke(f.root, p.applyAction.argv.slice(1)); assert.equal(resumed.status, 0, resumed.err);
    const receipt = JSON.parse(resumed.out);
    assert.equal(receipt.completion.preview.status, "reconcile-preview");
    assert.equal(receipt.completion.preview.changes.length, 1);
    assert.equal(existsSync(f.journalPath), false);
    const replay = invoke(f.root, p.applyAction.argv.slice(1)); assert.equal(replay.status, 0, replay.err);
    assert.equal(JSON.parse(replay.out).completion.planSha256, receipt.completion.planSha256);
  }
});

test("registered package authority drift refuses bootstrap before Result, State or manifest mutation", () => {
  const f = fixture("package-drift"); const { manifestPath, manifest } = registerPackage(f);
  manifest.artifacts.find((entry) => entry.class === "result").sha256 = h("f");
  writeFileSync(join(f.root, manifestPath), `${JSON.stringify(manifest, null, 2)}\n`);
  const stateBytes = readFileSync(f.statePath); const resultBytes = readFileSync(f.resultPath); const manifestBytes = readFileSync(join(f.root, manifestPath));
  const refused = invoke(f.root, ["continuity-result-bootstrap-plan"]);
  assert.equal(refused.status, 2); assert.match(refused.err, /PS-RESULT-BOOTSTRAP-PACKAGE/);
  assert.deepEqual(readFileSync(f.statePath), stateBytes); assert.deepEqual(readFileSync(f.resultPath), resultBytes);
  assert.deepEqual(readFileSync(join(f.root, manifestPath)), manifestBytes); assert.equal(existsSync(f.journalPath), false);
});

test("AC-047-147: journal and Result-before-State interruptions resume once and exact replay is zero-mutation", () => {
  const beforeResult = fixture("journal-before-result"); const beforeResultPlan = plan(beforeResult);
  const stoppedBeforeResult = invoke(beforeResult.root, beforeResultPlan.applyAction.argv.slice(1), { afterResultBootstrapJournal: () => false });
  assert.equal(stoppedBeforeResult.status, 2); assert.deepEqual(readFileSync(beforeResult.resultPath), beforeResult.historical); assert.equal(existsSync(beforeResult.journalPath), true);
  assert.equal(invoke(beforeResult.root, beforeResultPlan.applyAction.argv.slice(1)).status, 0);
  const f = fixture("crash"); const p = plan(f);
  const stopped = invoke(f.root, p.applyAction.argv.slice(1), { afterResultBootstrapResult: () => false });
  assert.equal(stopped.status, 2); assert.equal(JSON.parse(readFileSync(f.statePath)).continuity.authority.result, null); assert.equal(existsSync(f.journalPath), true);
  assert.equal(invoke(f.root, p.applyAction.argv.slice(1)).status, 0);
  const bytes = readFileSync(f.statePath); const replay = invoke(f.root, p.applyAction.argv.slice(1));
  assert.equal(replay.status, 0, replay.err); assert.equal(JSON.parse(replay.out).status, "replayed"); assert.equal(JSON.parse(replay.out).mutated, false); assert.deepEqual(JSON.parse(replay.out).completion, { scope: "feature-closure", state: "in-progress", queueAction: "review", workflowTerminal: false }); assert.deepEqual(readFileSync(f.statePath), bytes);
  const afterState = fixture("state-before-retire"); const afterStatePlan = plan(afterState);
  const stoppedAfterState = invoke(afterState.root, afterStatePlan.applyAction.argv.slice(1), { afterResultBootstrapState: () => false });
  assert.equal(stoppedAfterState.status, 2); assert.equal(existsSync(afterState.journalPath), true);
  const recovered = invoke(afterState.root, afterStatePlan.applyAction.argv.slice(1)); assert.equal(recovered.status, 0, recovered.err); assert.equal(JSON.parse(recovered.out).status, "replayed"); assert.equal(JSON.parse(recovered.out).mutated, false); assert.equal(existsSync(afterState.journalPath), false);
});

test("AC-047-143/148: active work, nonnull authority, State/document drift, absent/fenced and unsafe Result targets fail closed", () => {
  for (const kind of ["nonnull", "dispatch", "blocker", "decision", "recovery", "close", "prd", "missing", "fence", "symlink", "hardlink"]) {
    const f = fixture(kind); const s = JSON.parse(readFileSync(f.statePath));
    if (kind === "nonnull") s.continuity.authority.result = { path: "specs/feature/result.md", sha256: h("f") };
    if (kind === "dispatch") s.continuity.queueHead.dispatch = { featureId: "feature", queueRevision: 7, packageId: "pkg", actionId: "review", dispatchId: "d", attemptId: "a", authorityDigests: { prdSha256: s.continuity.authority.prd.sha256, specSha256: s.continuity.authority.spec.sha256, resultSha256: null }, routeRequestSha256: h("a"), mayDelegate: false };
    if (kind === "blocker") { s.continuity.queueHead = null; s.continuity.blocker = { type: "scope", signature: "b", resumeCondition: { kind: "manual", evidenceSha256: null }, decisionBrief: null }; }
    if (kind === "decision") s.continuity.decisionTxn = {};
    if (kind === "recovery") s.continuity.recovery = {};
    if (kind === "close") s.continuity.closeTransition = {};
    if (kind === "prd") writeFileSync(join(f.root, "specs/feature/prd_feature.md"), "drift\n");
    if (kind === "missing") rmSync(f.resultPath);
    if (kind === "fence") writeFileSync(f.resultPath, Buffer.concat([f.historical, Buffer.from("```pipeline-result\n{}\n```\n")]));
    if (kind === "symlink") { rmSync(f.resultPath); symlinkSync("/tmp", f.resultPath); }
    if (kind === "hardlink") { rmSync(f.resultPath); writeFileSync(join(f.root, "specs/feature/foreign"), "x"); linkSync(join(f.root, "specs/feature/foreign"), f.resultPath); }
    if (!["prd", "missing", "fence", "symlink", "hardlink"].includes(kind)) writeFileSync(f.statePath, JSON.stringify(s, null, 2) + "\n");
    const before = readFileSync(f.statePath); assert.equal(invoke(f.root, ["continuity-result-bootstrap-plan"]).status, 2, kind); assert.deepEqual(readFileSync(f.statePath), before, kind);
  }
});

test("AC-047-149: bootstrap requires a current implementing Plan lifecycle before any Result or State mutation", () => {
  for (const kind of ["missing-approval", "stale-approval", "contradictory-approval", "prd-lifecycle-drift", "spec-lifecycle-drift"]) {
    const f = fixture(kind); const s = JSON.parse(readFileSync(f.statePath));
    if (kind === "missing-approval") delete s.planApproval;
    if (kind === "stale-approval") s.planApproval.submissionSha256 = h("f");
    if (kind === "contradictory-approval") s.planApproved = false;
    if (kind === "prd-lifecycle-drift") {
      writeFileSync(join(f.root, "specs/feature/prd_feature.md"), "prd lifecycle drift\n");
      s.continuity.authority.prd.sha256 = hash(readFileSync(join(f.root, "specs/feature/prd_feature.md")));
    }
    if (kind === "spec-lifecycle-drift") {
      writeFileSync(join(f.root, "specs/feature/spec.md"), "spec lifecycle drift\n");
      s.continuity.authority.spec.sha256 = hash(readFileSync(join(f.root, "specs/feature/spec.md")));
    }
    writeFileSync(f.statePath, JSON.stringify(s, null, 2) + "\n");
    const beforeState = readFileSync(f.statePath); const beforeResult = readFileSync(f.resultPath);
    const rejected = invoke(f.root, ["continuity-result-bootstrap-plan"]);
    assert.equal(rejected.status, 2, kind); assert.match(rejected.err, /zero mutation/, kind);
    assert.deepEqual(readFileSync(f.statePath), beforeState, kind); assert.deepEqual(readFileSync(f.resultPath), beforeResult, kind);
    assert.equal(existsSync(f.journalPath), false, kind);
  }
});

test("controlled METHOD: catalogue-present Source companion closes exact Result bootstrap effects", async () => {
  const parent = join(process.cwd(), "scratch", "test-tmp");
  mkdirSync(parent, { recursive: true });
  const f = fixture("source-catalogue", parent);
  mkdirSync(join(f.root, "project"), { mode: 0o700 });
  const neutralStatePath = join(f.root, "project", "pipeline-state.json");
  writeFileSync(neutralStatePath, readFileSync(f.statePath), { mode: 0o600 });
  rmSync(f.statePath);
  f.statePath = neutralStatePath;
  chmodSync(f.statePath, 0o600);
  registerPackage(f);
  const repository = inspectSignedDescriptorCustodyRepository(f.root);
  const runtime = createControlledMethodRuntimeFixture({ repository,
    fixtureRoot: join(repository.commonDir, "agent-pipeline", "controlled-method-fixtures", "result-bootstrap"),
    sessionId: "result-bootstrap" });
  const ports = createSessionAuthorityParticipantPorts({ repository });
  assert.equal(initializeSessionAuthorityRegistry({ repository }, ports).status, "initialized");
  const port = ports.find(row => row.producerId === "onboarding-continuity").port;
  let operationHandle, executionHandle, memberHandle, memberPath;
  const member = () => {
    const bytes = readFileSync(join(repository.commonDir, memberPath.slice(5)));
    return { path: memberPath, sha256: hash(bytes), size: bytes.length };
  };
  await runtime.run(async () => {
    const state = observeSessionCleanupState(f.root);
    const prepared = port.prepareOperation({ requesterHandle: runtime.requesterHandle, entry: "bind",
      input: { expectedStateSha256: state.stateSha256, expectedRevision: state.revision } });
    assert.equal(prepared.status, "prepared", JSON.stringify(prepared));
    operationHandle = prepared.operationHandle;
    const observed = port.observeOperation(operationHandle);
    const reserved = withSessionAuthorityBoundary({ repository }, boundary =>
      reserveSessionAuthorityMember({ boundary, producerPort: port, association: observed.association, operationHandle }));
    memberHandle = reserved.memberHandle; memberPath = reserved.memberRef.path;
    const executed = await port.executeOperation({ operationHandle, memberHandle, expectedMemberRef: reserved.memberRef });
    assert.equal(executed.status, "executed", JSON.stringify(executed));
    executionHandle = executed.executionHandle;
  });
  const sourceCall = async (argv, overrides = {}) => {
    const out = []; const log = console.log;
    console.log = (...parts) => out.push(parts.join(" "));
    try {
      const result = await runtime.run(() => port.executeCompanionOperation({ operationHandle, executionHandle,
        expectedMemberRef: member(), expectedStateSha256: hash(readFileSync(f.statePath)), entry: argv[0], argv, ...overrides }));
      return { result, out: out.join("\n") };
    } finally { console.log = log; }
  };
  const beforeState = readFileSync(f.statePath), beforeResult = readFileSync(f.resultPath);
  const missingErrors = [], originalError = console.error;
  console.error = (...parts) => missingErrors.push(parts.join(" "));
  let missingContext;
  try { missingContext = run(["continuity-result-bootstrap-plan"], { dir: f.root }); }
  finally { console.error = originalError; }
  assert.equal(missingContext, 2);
  assert.match(missingErrors.join("\n"), /companion-owning-lifecycle-context-required/);
  assert.deepEqual(readFileSync(f.statePath), beforeState);
  assert.deepEqual(readFileSync(f.resultPath), beforeResult);
  const forged = await sourceCall(["continuity-result-bootstrap-plan"], { expectedStateSha256: h("f") });
  assert.equal(forged.result.status, "unavailable");
  assert.equal(forged.result.attempted, false);
  assert.deepEqual(readFileSync(f.statePath), beforeState);
  assert.deepEqual(readFileSync(f.resultPath), beforeResult);
  const planned = await sourceCall(["continuity-result-bootstrap-plan"]);
  assert.equal(planned.result.status, "completed", JSON.stringify(planned.result));
  assert.equal(planned.result.exitCode, 0);
  const plan = JSON.parse(planned.out);
  const prdPath = join(f.root, "specs/feature/prd_feature.md");
  const prdBytes = readFileSync(prdPath);
  writeFileSync(prdPath, "drift\n");
  const drifted = await sourceCall(plan.applyAction.argv.slice(1));
  assert.notEqual(drifted.result.exitCode, 0);
  assert.deepEqual(readFileSync(f.statePath), beforeState);
  assert.deepEqual(readFileSync(f.resultPath), beforeResult);
  writeFileSync(prdPath, prdBytes);
  // Restored bytes have a new physical identity, so the old plan stays stale.
  const refreshed = await sourceCall(["continuity-result-bootstrap-plan"]);
  assert.equal(refreshed.result.exitCode, 0);
  const applied = await sourceCall(JSON.parse(refreshed.out).applyAction.argv.slice(1));
  assert.equal(applied.result.status, "completed", JSON.stringify(applied.result));
  assert.equal(applied.result.exitCode, 0);
  assert.equal(applied.result.assurance, "controlled-unit-method");
  const receipt = JSON.parse(applied.out);
  assert.equal(receipt.status, "applied");
  assert.equal(receipt.completion.preview.status, "reconcile-preview");
  assert.deepEqual(readFileSync(f.resultPath).subarray(0, f.historical.length), f.historical);
  assert.equal(existsSync(join(repository.commonDir, "agent-pipeline", "result-bootstrap", "journal")), false);
  assert.equal(validateFeaturePackage(f.root, "specs/feature/lifecycle.json").ok, false);
  await runtime.dispose();
});

// ---- N29 (D206): a feature whose registered package carries its Result without authority can be closed ----
// The package below is the consumer state: registered by an earlier build, state implementing, the Result entry
// present with authority:false and mutability:immutable. Ordinary packages (authority:true) are pinned above.

const CLOSE_CLI = fileURLToPath(new URL("./close-coordinator.mjs", import.meta.url));

function closeCli(args, expectedStatus = 0) {
  const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
  const r = spawnSync(process.execPath, [CLOSE_CLI, ...args], { encoding: "utf8", shell: false, env });
  assert.equal(r.status, expectedStatus, r.stderr || r.stdout);
  return JSON.parse(r.stdout);
}

function closeAction(action, expectedStatus = 0) {
  const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
  const r = spawnSync(action.executable, action.argv, { encoding: "utf8", shell: false, env });
  assert.equal(r.status, expectedStatus, r.stderr || r.stdout);
  return JSON.parse(r.stdout);
}

function registerPackageWithoutResultAuthority(f, mutate = () => {}) {
  for (const name of ["acceptance.md", "candidate-evidence.md"]) writeFileSync(join(f.root, "specs/feature", name), `${name}\n`);
  const artifact = (kind, path, authority, mutability) => ({ class: kind, path, sha256: hash(readFileSync(join(f.root, path))), authority, mutability, retention: "active" });
  const manifest = {
    schema: "pipeline.feature-package.v1", feature: { id: "feature", rigor: 1 }, state: "implementing",
    artifacts: [
      artifact("prd", "specs/feature/prd_feature.md", true, "mutable"),
      artifact("spec", "specs/feature/spec.md", true, "immutable"),
      artifact("acceptance", "specs/feature/acceptance.md", true, "mutable"),
      artifact("result", "specs/feature/result.md", false, "immutable"),
      artifact("candidate-evidence", "specs/feature/candidate-evidence.md", false, "immutable"),
    ], candidate: null, supersedes: null,
  };
  mutate(manifest, { artifact, f });
  const manifestPath = "specs/feature/lifecycle.json";
  writeFileSync(join(f.root, manifestPath), `${JSON.stringify(manifest, null, 2)}\n`);
  return { manifestPath, manifest };
}

const reconcileDeps = { featurePackageReconcileApproval: () => ({ ok: true }), gitCandidate: () => ({ ok: true, commit: h("a"), tree: h("b") }) };

test("N29 anchor: a package whose Result entry has authority:false closes from checkpointed through bootstrap and reconcile without restarting", () => {
  const f = fixture("n29-anchor"); const { manifestPath, manifest } = registerPackageWithoutResultAuthority(f);
  assert.equal(validateFeaturePackage(f.root, manifestPath).ok, true, "the consumer package is valid for the registering build's validator");
  const root = realpathSync(f.root); const lifecycle = "close-n29";
  // The close lifecycle is taken to checkpointed exactly as the consumer did.
  const start = closeCli(["plan-start", "--root", root, "--lifecycle", lifecycle, "--actor", "PO", "--close-intent", "durable-stop"]);
  assert.equal(closeAction(start.nextAction).status, "applied");
  const checkpoint = closeCli(["plan-transition", "--root", root, "--lifecycle", lifecycle, "--actor", "PO", "--phase", "checkpointed"]);
  assert.equal(closeAction(checkpoint.nextAction).phase, "checkpointed");
  const transitionArgs = ["plan-transition", "--root", root, "--lifecycle", lifecycle, "--actor", "PO", "--phase", "feature-close-prepared", "--architecture-impact", "architecture-conforms"];
  // (1) CLOSE-RESULT names the next step and the unmet condition.
  const noResult = closeCli(transitionArgs, 2);
  assert.equal(noResult.code, "CLOSE-RESULT");
  assert.match(noResult.message, /continuity-result-bootstrap-plan/); assert.match(noResult.message, /Implementation Result/);
  assert.match(noResult.message, /continuity/i); assert.match(noResult.message, /same lifecycle|without restarting|no plan-start/i);
  // (3) The bootstrap admits the package, records the pending lift, and keeps the registered manifest bytes.
  const manifestBytes = readFileSync(join(f.root, manifestPath));
  const p = plan(f);
  assert.equal(p.preimage.package.path, manifestPath); assert.equal(p.preimage.package.resultAuthorityLift, true);
  const applied = invoke(f.root, p.applyAction.argv.slice(1)); assert.equal(applied.status, 0, applied.err);
  const completion = JSON.parse(applied.out).completion;
  assert.equal(completion.state, "reconciliation-pending"); assert.equal(completion.preview.status, "reconcile-preview");
  assert.equal(completion.preview.changes.length, 1);
  assert.equal(completion.preview.changes[0].class, "result"); assert.deepEqual(completion.preview.changes[0].authority, { from: false, to: true });
  // G20-38 (PO decision 2026-11-07), restated in place: this plan moves only the Result entry (digest and authority lift), so every other
  // artifact keeps the digest the approved manifest pins and the preview names the agent, not the PO. A plan that also changes a
  // non-result entry still names "po": see the G20-38 cases at the end of this file.
  assert.equal(completion.preview.requiredAuthority, "agent");
  assert.deepEqual(readFileSync(join(f.root, manifestPath)), manifestBytes);
  const replay = invoke(f.root, p.applyAction.argv.slice(1)); assert.equal(replay.status, 0, replay.err);
  assert.equal(JSON.parse(replay.out).completion.planSha256, completion.planSha256);
  // Continuity now binds the Result; make the State close-ready the way the close fixtures do.
  const stateValue = JSON.parse(readFileSync(f.statePath));
  stateValue.continuity.queueHead.nextAction = "close"; writeFileSync(f.statePath, JSON.stringify(stateValue, null, 2) + "\n");
  mkdirSync(join(f.root, "evidence")); writeFileSync(join(f.root, "evidence/close.txt"), "closed resources\n");
  writeFileSync(join(f.root, "evidence/close-request.json"), `${JSON.stringify({ schema: "pipeline.continuity-close.v0", featureId: "feature", expectedRevision: stateValue.continuity.revision,
    result: stateValue.continuity.authority.result, closeEvidence: { path: "evidence/close.txt", sha256: hash(readFileSync(join(f.root, "evidence/close.txt"))) } }, null, 2)}\n`);
  const closeArgs = [...transitionArgs, "--continuity-close-request", "evidence/close-request.json"];
  // Until the reconcile is applied the package is stale, and the refusal names the reconcile verb.
  const stale = closeCli(closeArgs, 2);
  assert.equal(stale.code, "CLOSE-PACKAGE"); assert.match(stale.message, /feature-package-reconcile/);
  // The reconcile step the completion names: PO-bound, driven here as the other reconcile tests drive it.
  const reconciled = invoke(f.root, ["feature-package-reconcile", "--root", f.root, "--manifest", manifestPath, "--plan-sha256", completion.planSha256], reconcileDeps);
  assert.equal(reconciled.status, 0, reconciled.err);
  assert.equal(validateFeaturePackage(f.root, manifestPath).ok, true);
  const after = JSON.parse(readFileSync(join(f.root, manifestPath)));
  const expected = structuredClone(manifest);
  const resultEntry = expected.artifacts.find((entry) => entry.class === "result");
  resultEntry.authority = true; resultEntry.sha256 = hash(readFileSync(f.resultPath));
  assert.deepEqual(after, expected, "only the result entry's authority and digest change; every other key and entry is untouched");
  assert.equal(after.artifacts.find((entry) => entry.class === "result").mutability, "immutable");
  // (4) The SAME lifecycle continues: the result, close-request and package gates pass; the next gate is the
  // candidate-bound Critic/Verify audit every registered package needs (a separate route, not this defect).
  const proceeds = closeCli(closeArgs, 2);
  assert.equal(proceeds.code, "CLOSE-QUALIFICATION-REQUIRED", JSON.stringify(proceeds));
  assert.equal(closeCli(["inspect", "--root", root, "--lifecycle", lifecycle]).coordinator.phase, "checkpointed");
});

// ---- N30 (D210): the completion prints the exact reconcile signing command and its subject digest ----
// Like `push-init` does for a push. The digest is the one the verifier recomputes from { manifest, planSha256, candidate }
// (pipeline-state.mjs verifyCriticalHumanProof); the printed reconcile command is admitted with a proof made for that digest.

test("N30 anchor: the completion prints the signing command with the subject digest the verifier recomputes, and the printed reconcile command is admitted with a proof made for it", () => {
  const f = fixture("n30-anchor"); const { manifestPath } = registerPackageWithoutResultAuthority(f);
  const candidate = { commit: "a".repeat(40), tree: "b".repeat(40) };
  const gitDeps = { gitCandidate: () => ({ ok: true, ...candidate }) };
  const p = plan(f);
  const applied = invoke(f.root, p.applyAction.argv.slice(1), gitDeps); assert.equal(applied.status, 0, applied.err);
  // G20-38 (PO decision 2026-11-07), restated in place: a result-only plan needs no signature and prints no signing route, so this case now
  // proves the signing route on a plan that ALSO changes a non-result entry (the candidate evidence drifts after the approval). Every
  // assertion below is unchanged; only the plan they are made on needs the PO.
  writeFileSync(join(f.root, "specs/feature/candidate-evidence.md"), "candidate evidence changed after the approval\n");
  const reread = JSON.parse(invoke(f.root, ["continuity-result-bootstrap-plan"], gitDeps).out);
  assert.equal(reread.preview.requiredAuthority, "po");
  const completion = { state: "reconciliation-pending", planSha256: reread.planSha256, signatureCommand: reread.signatureCommand, reconcileCommand: reread.reconcileCommand };
  assert.equal(completion.state, "reconciliation-pending");
  const expectedSubject ={ manifest: manifestPath, planSha256: completion.planSha256, candidate };
  const expectedDigest = criticalActionSubjectSha256({ kind: "feature-package-reconcile", candidate, subject: expectedSubject });
  const signature = completion.signatureCommand;
  assert.equal(signature.kind, "feature-package-reconcile");
  assert.equal(signature.subjectSha256, expectedDigest, "the printed digest is criticalActionSubjectSha256 over the verifier's preimage");
  assert.deepEqual(signature.subject, expectedSubject); assert.deepEqual(signature.candidate, candidate);
  assert.equal(signature.executable, "node");
  const flag = (argv, name) => argv[argv.indexOf(name) + 1];
  assert.equal(argv0(signature.argv), "authorize-critical");
  assert.equal(flag(signature.argv, "--kind"), "feature-package-reconcile");
  assert.equal(flag(signature.argv, "--subject-sha256"), expectedDigest);
  assert.equal(flag(signature.argv, "--feature-id"), "feature");
  assert.equal(flag(signature.argv, "--plan"), "specs/feature/prd_feature.md");
  assert.equal(flag(signature.argv, "--spec"), "specs/feature/spec.md");
  assert.equal(flag(signature.argv, "--repo-root"), realpathSync(f.root));
  assert.equal(typeof signature.command, "string"); assert.equal(signature.requiresPoApproval, true);
  assert.equal(signature.argv.includes("--directory"), false, "the approval directory is resolved by the signing step and never printed");
  // The PO's terminal makes this proof; the test makes it the same way, for exactly the printed digest.
  const expiresAt = flag(signature.argv, "--expires-at");
  const keys = generateKeyPairSync("ed25519");
  const publicKey = keys.publicKey.export({ format: "pem", type: "spki" }).toString();
  const authority = { keyReference: "test-key", publicKeySha256: hash(publicKey) };
  const external = mkdtempSync(join(tmpdir(), "n30-external-")); roots.push(external);
  const proofFiles = (digest, name) => {
    const request = createCriticalActionApprovalRequest({ candidate, featureId: "feature", planBytes: readFileSync(join(f.root, "specs/feature/prd_feature.md")), specBytes: readFileSync(join(f.root, "specs/feature/spec.md")),
      action: { kind: "feature-package-reconcile", subjectSha256: digest, expiresAt } });
    const proof = { schema: "pipeline.po-approval-proof.v1", intentSha256: request.approvalIntent.sha256, keyReference: "test-key", publicKey,
      signatureBase64: sign(null, Buffer.from(request.approvalIntent.sha256), keys.privateKey).toString("base64") };
    const files = { request: join(external, `${name}-request.json`), authority: join(external, `${name}-authority.json`), proof: join(external, `${name}-proof.json`) };
    writeFileSync(files.request, JSON.stringify(request)); writeFileSync(files.authority, JSON.stringify(authority)); writeFileSync(files.proof, JSON.stringify(proof));
    return files;
  };
  mkdirSync(join(f.root, "project"), { recursive: true });
  writeFileSync(join(f.root, "project", "critical-human-proof.json"), JSON.stringify({ schema: "pipeline.critical-human-proof-policy.v1", requiredKinds: ["feature-package-reconcile"] }));
  // The follow-on command is printed with named placeholders for the three files the signing step writes and the actor.
  const reconcile = completion.reconcileCommand;
  assert.equal(reconcile.executable, process.execPath); assert.equal(argv0(reconcile.argv), "feature-package-reconcile");
  assert.equal(flag(reconcile.argv, "--manifest"), manifestPath); assert.equal(flag(reconcile.argv, "--plan-sha256"), completion.planSha256);
  assert.deepEqual(reconcile.placeholders.map((entry) => entry.flag).sort(), ["--by", "--proof", "--proof-authority", "--proof-request"]);
  const fill = (files) => reconcile.argv.map((entry) => {
    const hit = reconcile.placeholders.find((placeholder) => placeholder.token === entry);
    if (hit === undefined) return entry;
    return { "--by": "PO", "--proof-request": files.request, "--proof-authority": files.authority, "--proof": files.proof }[hit.flag];
  });
  // A proof made for a DIFFERENT digest is refused, so the admission below is not vacuous.
  const wrong = proofFiles("c".repeat(64), "wrong");
  const refused = invoke(f.root, fill(wrong).slice(1), gitDeps);
  assert.equal(refused.status, 2, refused.err); assert.match(refused.err, /FTP-RECONCILE-APPROVAL-REJECTED/);
  assert.equal(validateFeaturePackage(f.root, manifestPath).ok, false, "a refused reconcile leaves the package stale");
  const good = proofFiles(expectedDigest, "good");
  const admitted = invoke(f.root, fill(good).slice(1), gitDeps);
  assert.equal(admitted.status, 0, admitted.err);
  assert.equal(validateFeaturePackage(f.root, manifestPath).ok, true);
});

test("N30: without a readable candidate the completion says why it has no signing command and still names the reconcile verb", () => {
  const f = fixture("n30-nocandidate"); registerPackageWithoutResultAuthority(f);
  const p = plan(f);
  const applied = invoke(f.root, p.applyAction.argv.slice(1), { gitCandidate: () => ({ ok: false, error: "no commit" }) }); assert.equal(applied.status, 0, applied.err);
  // G20-38, restated in place: a result-only plan prints no signing route at all, so the "why there is no signing command" message is proven
  // on a plan that also changes a non-result entry (the PO route); the completion is read again after the drift.
  writeFileSync(join(f.root, "specs/feature/candidate-evidence.md"), "candidate evidence changed after the approval\n");
  const reread = JSON.parse(invoke(f.root, ["continuity-result-bootstrap-plan"], { gitCandidate: () => ({ ok: false, error: "no commit" }) }).out);
  assert.equal(reread.preview.requiredAuthority, "po");
  const completion = { state: "reconciliation-pending", signatureCommand: reread.signatureCommand, signatureUnavailable: reread.signatureUnavailable, nextAction: reread.nextAction };
  assert.equal(completion.state, "reconciliation-pending");
  assert.equal(completion.signatureCommand, null);
  assert.match(completion.signatureUnavailable, /candidate/u);
  assert.match(completion.nextAction, /feature-package-reconcile/u);
});

// ---- N31 remainder (D212): the reconcile plan and its digest can be read again after the bootstrap apply ----
// The close-feature skill says to take the signing command again from a fresh continuity-result-bootstrap-plan once a
// commit moved the candidate; that read must answer with the pending reconcile instead of refusing.

test("N31r: a read-only bootstrap plan after the apply prints the pending reconcile plan, its planSha256 and both commands, and writes nothing", () => {
  const f = fixture("n31r-reread"); const { manifestPath } = registerPackageWithoutResultAuthority(f);
  const gitDeps = { gitCandidate: () => ({ ok: true, commit: "a".repeat(40), tree: "b".repeat(40) }) };
  const p = plan(f);
  const applied = invoke(f.root, p.applyAction.argv.slice(1), gitDeps); assert.equal(applied.status, 0, applied.err);
  // G20-38, restated in place: both commands this case compares exist only for a plan that needs the PO (a result-only plan prints no
  // signing command), so the plan also changes a non-result entry and the first read of it stands in for the apply's completion.
  writeFileSync(join(f.root, "specs/feature/candidate-evidence.md"), "candidate evidence changed after the approval\n");
  const completion = JSON.parse(invoke(f.root, ["continuity-result-bootstrap-plan"], gitDeps).out);
  assert.equal(completion.preview.requiredAuthority, "po");
  const before = readFileSync(f.statePath); const manifestBefore = readFileSync(join(f.root, manifestPath));
  const reread = invoke(f.root, ["continuity-result-bootstrap-plan"], gitDeps);
  assert.equal(reread.status, 0, reread.err);
  assert.deepEqual(readFileSync(f.statePath), before, "the read writes no State");
  assert.deepEqual(readFileSync(join(f.root, manifestPath)), manifestBefore, "the read writes no manifest");
  const value = JSON.parse(reread.out);
  assert.equal(value.schema, "pipeline.continuity-result-reconcile-pending.v1");
  assert.equal(value.status, "reconcile-preview"); assert.equal(value.manifest, manifestPath);
  assert.equal(value.planSha256, completion.planSha256, "the same plan digest the apply printed");
  assert.equal(value.signatureCommand.subjectSha256, completion.signatureCommand.subjectSha256);
  assert.deepEqual(value.reconcileCommand.argv, completion.reconcileCommand.argv);
  assert.equal(value.mutated, false);
});

test("N31r: the reconcile command marks --by as the PO's own value and names where each proof path comes from", () => {
  const f = fixture("n31r-by"); registerPackageWithoutResultAuthority(f);
  const p = plan(f);
  const applied = invoke(f.root, p.applyAction.argv.slice(1), { gitCandidate: () => ({ ok: true, commit: "a".repeat(40), tree: "b".repeat(40) }) });
  assert.equal(applied.status, 0, applied.err);
  // G20-38, restated in place: the placeholders exist only on the PO route, i.e. for a plan that also changes a non-result entry.
  writeFileSync(join(f.root, "specs/feature/candidate-evidence.md"), "candidate evidence changed after the approval\n");
  const placeholders = JSON.parse(invoke(f.root, ["continuity-result-bootstrap-plan"], { gitCandidate: () => ({ ok: true, commit: "a".repeat(40), tree: "b".repeat(40) }) }).out).reconcileCommand.placeholders;
  const by = placeholders.find((entry) => entry.flag === "--by");
  assert.equal(by.token, "<po-name>");
  assert.match(by.from, /PO/u); assert.match(by.from, /never invented by the agent/u); // QG-04 restated: the label may come from this machine's operatorLabel (PO 2026-11-10)
  for (const [flag, field] of [["--proof-request", "requestPath"], ["--proof-authority", "authorityPath"], ["--proof", "proofPath"]]) {
    assert.match(placeholders.find((entry) => entry.flag === flag).from, new RegExp(field, "u"), `${flag} names the ${field} the signing terminal prints`);
  }
});

const argv0 = (argv) => argv[1];

test("N29 negatives: two Result entries, a Result at another path and a PRD without authority stay refused with a typed detail", () => {
  const refusal = (name, mutate, state = null) => {
    const f = fixture(name); registerPackageWithoutResultAuthority(f, mutate);
    if (state !== null) { const s = JSON.parse(readFileSync(f.statePath)); state(s); writeFileSync(f.statePath, JSON.stringify(s, null, 2) + "\n"); }
    const stateBytes = readFileSync(f.statePath); const resultBytes = readFileSync(f.resultPath);
    const refused = invoke(f.root, ["continuity-result-bootstrap-plan"]);
    assert.equal(refused.status, 2, name); assert.match(refused.err, /PS-RESULT-BOOTSTRAP-PACKAGE/, name); assert.match(refused.err, /zero mutation/, name);
    assert.deepEqual(readFileSync(f.statePath), stateBytes, name); assert.deepEqual(readFileSync(f.resultPath), resultBytes, name); assert.equal(existsSync(f.journalPath), false, name);
    return refused.err;
  };
  const twoResults = refusal("n29-two", (manifest, { artifact, f }) => {
    writeFileSync(join(f.root, "specs/feature/result-extra.md"), "extra\n");
    manifest.artifacts.push(artifact("result", "specs/feature/result-extra.md", false, "immutable"));
  });
  assert.match(twoResults, /condition=entry-duplicate/); assert.match(twoResults, /class=result/); assert.match(twoResults, /path=specs\/feature\/result\.md/);
  const wrongPath = refusal("n29-path", (manifest, { artifact, f }) => {
    writeFileSync(join(f.root, "specs/feature/result-copy.md"), readFileSync(f.resultPath));
    manifest.artifacts.find((entry) => entry.class === "result").path = "specs/feature/result-copy.md";
    manifest.artifacts.find((entry) => entry.class === "result").sha256 = hash(readFileSync(join(f.root, "specs/feature/result-copy.md")));
  });
  assert.match(wrongPath, /condition=path-mismatch/); assert.match(wrongPath, /class=result/);
  const staleDigest = refusal("n29-digest", (manifest) => { manifest.artifacts.find((entry) => entry.class === "result").sha256 = h("f"); });
  assert.match(staleDigest, /condition=(?:digest-mismatch|manifest-invalid)/);
  const prdNoAuthority = refusal("n29-prd", (manifest) => { manifest.artifacts.find((entry) => entry.class === "prd").authority = false; });
  assert.match(prdNoAuthority, /condition=manifest-invalid/);
  // A draft package that names the PRD without authority reaches the entry check itself.
  const draftPrd = refusal("n29-prd-draft", (manifest) => {
    manifest.state = "draft"; manifest.artifacts = manifest.artifacts.filter((entry) => entry.class === "prd"); manifest.artifacts[0].authority = false;
  });
  assert.match(draftPrd, /condition=authority-false/); assert.match(draftPrd, /class=prd/);
  const draftNoSpec = refusal("n29-spec-missing", (manifest) => {
    manifest.state = "draft"; manifest.artifacts = manifest.artifacts.filter((entry) => entry.class === "prd");
  });
  assert.match(draftNoSpec, /condition=entry-missing/); assert.match(draftNoSpec, /class=spec/);
});

// ---- D231 owner route (PO decision 2026-11-01, option A): four Close-route State entries for a project WITH a session-authority catalogue ----
// The bridge authenticates the process argv of the requester, so every positive case SPAWNS the real CLI; a function call cannot stand in.
// Named seams: (S-FIXTURE) the project is a fixture repository under scratch/test-tmp (the registry refuses an unsafe ancestor such as /tmp);
// (S-ABORT) PIPELINE_COR_TEST_ABORT_AFTER_BIND=1 makes the CLI SIGKILL itself right after the bind, the only way to leave an orphan binding
// deterministically. The seam can only kill the process: it grants no authority and skips no gate.

import * as continuityApi from "../lib/onboarding-continuity.mjs";
import { inspectSourceOwnedCurrentAuthorityContext } from "../lib/session-requester-bridge.mjs";

const OWNER_ROUTE_CLI = fileURLToPath(new URL("./continuity-owner-route.mjs", import.meta.url));
const ROUTINE_REPAIR_CLI = fileURLToPath(new URL("./routine-repair.mjs", import.meta.url));
const SAR_CLI = fileURLToPath(new URL("./session-authority-repair.mjs", import.meta.url));

function ownerRouteProject(name, { lifecycle = true, catalogue = true } = {}) {
  const parent = join(process.cwd(), "scratch", "test-tmp");
  mkdirSync(parent, { recursive: true });
  const f = fixture(name, parent);
  f.root = realpathSync(f.root);
  mkdirSync(join(f.root, "project"), { mode: 0o700 });
  const neutral = join(f.root, "project", "pipeline-state.json");
  writeFileSync(neutral, readFileSync(f.statePath), { mode: 0o600 });
  rmSync(f.statePath);
  f.statePath = neutral;
  chmodSync(neutral, 0o600);
  f.resultPath = join(f.root, "specs/feature/result.md");
  registerPackage(f);
  const repository = inspectSignedDescriptorCustodyRepository(f.root);
  if (catalogue) {
    const ports = createSessionAuthorityParticipantPorts({ repository });
    assert.equal(initializeSessionAuthorityRegistry({ repository }, ports).status, "initialized");
  }
  const lifecycleId = "close-cor";
  if (lifecycle) {
    const start = closeCli(["plan-start", "--root", f.root, "--lifecycle", lifecycleId, "--actor", "PO", "--close-intent", "durable-stop"]);
    assert.equal(closeAction(start.nextAction).status, "applied");
    const checkpoint = closeCli(["plan-transition", "--root", f.root, "--lifecycle", lifecycleId, "--actor", "PO", "--phase", "checkpointed"]);
    assert.equal(closeAction(checkpoint.nextAction).phase, "checkpointed");
  }
  return { ...f, repository, lifecycleId };
}

function spawnNode(script, args, { cwd, env = {} }) {
  const base = { ...process.env }; delete base.NODE_TEST_CONTEXT;
  return spawnSync(process.execPath, [script, ...args], { cwd, encoding: "utf8", shell: false, env: { ...base, ...env } });
}
const ownerCli = (p, argv, options = {}) => spawnNode(OWNER_ROUTE_CLI, argv, { cwd: p.root, ...options });
const ownerRun = (p, entryArgv, options = {}) => ownerCli(p, ["run", "--root", p.root, "--lifecycle", p.lifecycleId, "--", ...entryArgv], options);
const envelopeOf = (r) => JSON.parse(r.stderr.trim().split("\n").filter(Boolean).at(-1));
const onboardingInFlight = (p) => {
  const r = spawnNode(SAR_CLI, ["inspect", "--root", p.root], { cwd: p.root });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout).registry.producers.find((row) => row.producerId === "onboarding-continuity").inFlight;
};
const assertReleased = (p, label) => {
  const observed = observeSessionCleanupState(p.root);
  assert.equal(observed.sessionCleanup, null, `${label}: no session-cleanup binding remains`);
  assert.equal(observed.orphanBinding ?? null, null, label);
  assert.equal(onboardingInFlight(p), 0, `${label}: no onboarding-continuity member stays in flight`);
};

test("D231 owner route: the four Close-route entries run through the spawned CLI, reach the direct-route result and leave the binding released", () => {
  const p = ownerRouteProject("cor-walk");
  const planned = ownerRun(p, ["continuity-result-bootstrap-plan"]);
  assert.equal(planned.status, 0, planned.stderr);
  assert.equal(envelopeOf(planned).status, "completed");
  assertReleased(p, "bootstrap-plan");
  const plan = JSON.parse(planned.stdout);
  assert.equal(plan.applyAction.argv[1], "continuity-result-bootstrap-apply");
  const applied = ownerRun(p, plan.applyAction.argv.slice(1));
  assert.equal(applied.status, 0, applied.stderr);
  const receipt = JSON.parse(applied.stdout);
  assert.equal(receipt.status, "applied");
  assert.equal(receipt.completion.preview.status, "reconcile-preview");
  assert.deepEqual(readFileSync(p.resultPath).subarray(0, p.historical.length), p.historical);
  assertReleased(p, "bootstrap-apply");
  const bound = JSON.parse(readFileSync(p.statePath));
  assert.notEqual(bound.continuity.authority.result, null, "the Result is bound exactly as on the direct route");
  // C23 (Codex greenfield F25, PO decision 2026-11-09): the Close's own route is this chain. The member of bootstrap-apply wrote the State and
  // left it settled, so the close block runs next in the same project, plan and apply, each under its own member.
  const chainPlanned = ownerRun(p, ["continuity-result-close-plan", "--feature-id", "feature", "--expected-revision", String(bound.continuity.revision),
    "--result-path", bound.continuity.authority.result.path, "--result-sha256", bound.continuity.authority.result.sha256]);
  assert.equal(chainPlanned.status, 0, chainPlanned.stderr);
  assertReleased(p, "close-plan after the writer");
  const chainApplied = ownerRun(p, JSON.parse(chainPlanned.stdout).applyAction.argv.slice(1));
  assert.equal(chainApplied.status, 0, chainApplied.stderr);
  assertReleased(p, "close-apply after the writer");
  const chainEnd = JSON.parse(readFileSync(p.statePath));
  assert.equal(chainEnd.continuity.queueHead.nextAction, "close", "the chain ends where the close continues");
  assert.equal(chainEnd.continuity.revision, bound.continuity.revision + 1);
  // The close entries on a project whose Result is still unbound (the direct-route close fixture): plan, then apply under a second member.
  const c = ownerRouteProject("cor-close");
  const closePlanned = ownerRun(c, ["continuity-result-close-plan", "--feature-id", "feature", "--expected-revision", "7",
    "--result-path", "specs/feature/result.md", "--result-sha256", hash(c.historical)]);
  assert.equal(closePlanned.status, 0, closePlanned.stderr);
  const closePlan = JSON.parse(closePlanned.stdout);
  assert.equal(closePlan.schema, "pipeline.continuity-result-close-plan.v1");
  assertReleased(c, "close-plan");
  const closeApplied = ownerRun(c, closePlan.applyAction.argv.slice(1));
  assert.equal(closeApplied.status, 0, closeApplied.stderr);
  assert.equal(JSON.parse(closeApplied.stdout).status, "applied");
  const after = JSON.parse(readFileSync(c.statePath));
  assert.equal(after.continuity.queueHead.nextAction, "close");
  assert.equal(after.continuity.revision, 8);
  assertReleased(c, "close-apply");
});

test("C30G-D1: a refused owner-route entry never ends in a bare COR-ENTRY-EXIT: the envelope carries the entry's own refusal text, bounded, and nothing is written", () => {
  const c = ownerRouteProject("cor-entry-exit");
  const before = readFileSync(c.statePath);
  const refused = ownerRun(c, ["continuity-result-close-plan", "--feature-id", "feature", "--expected-revision", "7",
    "--result-path", "specs/feature/result.md", "--result-sha256", hash(Buffer.from("bytes the State never bound\n"))]);
  assert.equal(refused.status, 2, refused.stderr);
  const envelope = envelopeOf(refused);
  assert.equal(envelope.status, "refused");
  assert.equal(envelope.code, "COR-ENTRY-EXIT");
  assert.equal(envelope.exitCode, 2);
  assert.equal(typeof envelope.message, "string");
  assert.match(envelope.message, /PS-RESULT-CLOSE-RESULT: digest-changed: /u, "the entry's refusal text names the cause");
  assert.ok(envelope.message.length <= 400, "the carried text is bounded");
  assert.doesNotMatch(envelope.message, /\u001b/u, "no ANSI sequence is carried");
  assert.match(refused.stderr, /Error: Result-close plan refused \(PS-RESULT-CLOSE-RESULT: digest-changed: /u, "the entry's own stderr still passes through");
  assert.deepEqual(readFileSync(c.statePath), before, "a refused entry writes nothing");
  assertReleased(c, "refused entry");
});

test("C30G-D1 (Part D): on a real bootstrap, an edited, then committed-and-reverted Result is named digest-changed, and the Git restore the text names brings the close plan and apply back", () => {
  const p = ownerRouteProject("cor-restore");
  const relative = "specs/feature/result.md";
  const git = (...args) => execFileSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-C", p.root, ...args], { encoding: "utf8" }).trim();
  const planned = ownerRun(p, ["continuity-result-bootstrap-plan"]);
  assert.equal(planned.status, 0, planned.stderr);
  const applied = ownerRun(p, JSON.parse(planned.stdout).applyAction.argv.slice(1));
  assert.equal(applied.status, 0, applied.stderr);
  const stateOf = () => JSON.parse(readFileSync(p.statePath, "utf8"));
  const bound = stateOf().continuity.authority.result;
  assert.equal(hash(readFileSync(p.resultPath)), bound.sha256, "the bootstrap bound the appended bytes");
  git("add", "--", relative); git("commit", "-q", "-m", "bind the Result"); // the owned commit of the bootstrap
  const closeArgv = () => ["continuity-result-close-plan", "--feature-id", "feature", "--expected-revision", String(stateOf().continuity.revision), "--result-path", relative, "--result-sha256", bound.sha256];
  const stateBefore = readFileSync(p.statePath);
  // (1) an edit that was not committed: git restore -- <path>
  writeFileSync(p.resultPath, Buffer.concat([readFileSync(p.resultPath), Buffer.from("\nAn agent edit after the bootstrap.\n")]));
  const edited = ownerRun(p, closeArgv());
  assert.equal(edited.status, 2, edited.stderr);
  assert.match(edited.stderr, /PS-RESULT-CLOSE-RESULT: digest-changed: /u);
  assert.match(edited.stderr, /git restore -- specs\/feature\/result\.md/u);
  assert.equal(envelopeOf(edited).code, "COR-ENTRY-EXIT");
  git("restore", "--", relative);
  assert.equal(hash(readFileSync(p.resultPath)), bound.sha256);
  const restoredPlan = ownerRun(p, closeArgv());
  assert.equal(restoredPlan.status, 0, restoredPlan.stderr);
  // (2) the bound bytes committed, then a revert committed: git restore --source=<commit that holds the bound bytes> -- <path>
  writeFileSync(p.resultPath, p.historical); git("add", "--", relative); git("commit", "-q", "-m", "revert the Result");
  const reverted = ownerRun(p, closeArgv());
  assert.equal(reverted.status, 2, reverted.stderr);
  assert.match(reverted.stderr, /PS-RESULT-CLOSE-RESULT: digest-changed: .*bound [0-9a-f]{12}, current [0-9a-f]{12}/u);
  assert.match(reverted.stderr, /git restore --source=<commit> -- specs\/feature\/result\.md/u);
  assert.deepEqual(readFileSync(p.statePath), stateBefore, "the refused plans wrote nothing to the State");
  const holder = git("log", "--format=%h", "--", relative).split("\n").find((commit) => hash(execFileSync("git", ["-C", p.root, "show", `${commit}:${relative}`])) === bound.sha256);
  assert.ok(holder, "a commit holds the bound bytes");
  git("restore", `--source=${holder}`, "--", relative);
  assert.equal(hash(readFileSync(p.resultPath)), bound.sha256);
  const closePlan = ownerRun(p, closeArgv());
  assert.equal(closePlan.status, 0, closePlan.stderr);
  const closeApplied = ownerRun(p, JSON.parse(closePlan.stdout).applyAction.argv.slice(1));
  assert.equal(closeApplied.status, 0, closeApplied.stderr);
  assert.equal(stateOf().continuity.queueHead.nextAction, "close", "the close went past the Result close block");
  assertReleased(p, "restored close");
});

test("C23 F25: a released member counts as settled only when its facts and its release evidence name one image, and a recovered binding only when it never wrote", () => {
  const { onboardingContinuityReleasedSettledImage: settled } = continuityApi;
  const facts = (...shas) => shas.map((sha256) => ({ namespaceId: "selected-state", sha256 }));
  const [S0, S1, S2] = ["a", "b", "c"].map((c) => c.repeat(64));
  const released = { terminal: "continuity-released", boundStateSha256: S0, memberFacts: facts(S1), releaseFacts: facts(S1) };
  assert.equal(settled(released), S1, "a writer that released at the image it left");
  assert.equal(settled({ ...released, boundStateSha256: S1 }), S1, "a member that never wrote");
  assert.equal(settled({ ...released, memberFacts: facts(S0) }), null, "the image moved behind the member: its facts stayed at the old image");
  assert.equal(settled({ ...released, releaseFacts: facts(S2) }), null, "the release evidence names another image");
  assert.equal(settled({ ...released, memberFacts: facts(S1, S2) }), null, "the member's facts disagree");
  assert.equal(settled({ ...released, releaseFacts: facts(S1, S2) }), null, "the release evidence disagrees");
  assert.equal(settled({ ...released, boundStateSha256: null }), null, "no journal, no proof");
  assert.equal(settled({ ...released, memberFacts: [] }), null, "no facts, no proof");
  assert.equal(settled({ ...released, releaseFacts: [{ namespaceId: "other", sha256: S1 }] }), null, "only the selected-state evidence counts");
  for (const terminal of ["completed", "cancelled", "revoked", undefined]) assert.equal(settled({ ...released, terminal }), null, String(terminal));
  assert.equal(settled({ ...released, terminal: "lost-binding-recovered" }), null, "a recovered binding proves nothing about a write cut short");
  assert.equal(settled({ ...released, terminal: "lost-binding-recovered", boundStateSha256: S1 }), S1, "a recovered binding that never wrote");
});

test("D231 owner route: close-feature, entries outside the allowlist, foreign flags and a State before the Close lifecycle are refused with a typed code and write nothing", () => {
  const p = ownerRouteProject("cor-negatives");
  const before = readFileSync(p.statePath), resultBefore = readFileSync(p.resultPath);
  const refuse = (r, code, label) => {
    assert.notEqual(r.status, 0, label); assert.equal(envelopeOf(r).code, code, `${label}: ${r.stderr}`);
    assert.deepEqual(readFileSync(p.statePath), before, `${label}: State bytes unchanged`);
    assert.deepEqual(readFileSync(p.resultPath), resultBefore, `${label}: Result bytes unchanged`);
    assertReleased(p, label); return envelopeOf(r);
  };
  const closeFeature = refuse(ownerRun(p, ["close-feature"]), "COR-CLOSE-FEATURE-UNAVAILABLE", "close-feature");
  assert.match(closeFeature.message, /retire/i, "names the missing piece: the owner-descriptor retirement");
  assert.match(closeFeature.message, /physical-readback/, "names the retired terminal for physical-readback");
  assert.match(closeFeature.message, /direct route|attended/i, "names the route that works today");
  refuse(ownerRun(p, ["continuity-init"]), "COR-ENTRY-OUTSIDE-ALLOWLIST", "entry outside the allowlist");
  refuse(ownerRun(p, ["continuity-result-rebind-plan"]), "COR-ENTRY-OUTSIDE-ALLOWLIST", "rebind is not on the list");
  refuse(ownerCli(p, ["run", "--root", p.root, "--lifecycle", p.lifecycleId, "--force", "--", "continuity-result-bootstrap-plan"]), "COR-FOREIGN-FLAG", "foreign flag");
  const directErrors = [], originalError = console.error;
  console.error = (...parts) => directErrors.push(parts.join(" "));
  let directStatus;
  try { directStatus = run(["continuity-result-bootstrap-plan"], { dir: p.root }); } finally { console.error = originalError; }
  assert.equal(directStatus, 2, "the old direct call still refuses for a catalogue project");
  assert.match(directErrors.join("\n"), /SDC-AUTHORITY-UNAVAILABLE|companion-owning-lifecycle-context-required/);
  const early = ownerRouteProject("cor-early", { lifecycle: false });
  const earlyBefore = readFileSync(early.statePath);
  const notStarted = ownerRun({ ...early, lifecycleId: "close-never-started" }, ["continuity-result-bootstrap-plan"]);
  assert.notEqual(notStarted.status, 0); assert.equal(envelopeOf(notStarted).code, "COR-LIFECYCLE-NOT-STARTED");
  assert.deepEqual(readFileSync(early.statePath), earlyBefore); assertReleased(early, "before the Close lifecycle");
});

test("a catalogue project: close-feature takes the direct route only with a coordinator binding and never while a State operation is in flight", () => {
  const p = ownerRouteProject("close-direct");
  const before = readFileSync(p.statePath);
  const direct = (argv) => {
    const errors = [], originalError = console.error;
    console.error = (...parts) => errors.push(parts.join(" "));
    let status;
    try { status = run(argv, { dir: p.root }); } finally { console.error = originalError; }
    assert.equal(status, 2, errors.join("\n"));
    assert.deepEqual(readFileSync(p.statePath), before, "State bytes unchanged");
    return errors.join("\n");
  };
  const unbound = ["close-feature", "--by", "PO", "--architecture-impact", "no-architecture-impact"];
  const bound = [...unbound, "--coordinator-lifecycle", p.lifecycleId, "--coordinator-sha256", h("c")];
  assert.match(direct(unbound), /companion-owning-lifecycle-context-required/, "no binding: the refusal stays");
  const passed = direct(bound);
  assert.doesNotMatch(passed, /State authority route unavailable/, "with a binding the route admits it");
  assert.match(passed, /close-feature coordinator/, "and the writer still proves the binding");
  const producerPath = join(p.repository.commonDir, "agent-pipeline/session-authority/producers/onboarding-continuity.json");
  const producer = JSON.parse(readFileSync(producerPath));
  const memberLocal = "agent-pipeline/session-authority/members/onboarding-continuity/fixture-in-flight.json";
  mkdirSync(join(p.repository.commonDir, "agent-pipeline/session-authority/members/onboarding-continuity"), { recursive: true });
  writeFileSync(join(p.repository.commonDir, memberLocal), JSON.stringify({ association: { state: "bound" }, phase: "armed" }));
  writeFileSync(producerPath, JSON.stringify({ ...producer, members: [...producer.members, { memberRef: { path: `.git/${memberLocal}` } }] }));
  assert.match(direct(bound), /SDC-AUTHORITY-HELD: state-operation-in-flight/, "a State operation in flight holds the close");
});

// C30c (Codex greenfield 2026-11-16): the Critic course admission and the discard writer name `discard-feature` as the PO's own-terminal
// recovery, but a plain shell has no owning lifecycle context, so a catalogue project refused it with SDC-AUTHORITY-UNAVAILABLE and nothing
// could run. Like close-feature with a coordinator binding and the design verbs, it takes the direct (PF-54) route when no owning context
// exists; the writer still proves every one of its own gates and the hook still keeps the agent from running it.
test("C30c a catalogue project: the PO's plain terminal discard-feature takes the direct route, and never while a State operation is in flight", () => {
  const direct = (p, argv) => {
    const errors = [], originalError = console.error;
    console.error = (...parts) => errors.push(parts.join(" "));
    let status;
    try { status = run(argv, { dir: p.root }); } finally { console.error = originalError; }
    return { status, errors: errors.join("\n") };
  };
  const discard = ["discard-feature", "--by", "PO", "--reason", "abandoned; start a new feature"];
  const held = ownerRouteProject("discard-held");
  const producerPath = join(held.repository.commonDir, "agent-pipeline/session-authority/producers/onboarding-continuity.json");
  const producer = JSON.parse(readFileSync(producerPath));
  const memberLocal = "agent-pipeline/session-authority/members/onboarding-continuity/fixture-in-flight.json";
  mkdirSync(join(held.repository.commonDir, "agent-pipeline/session-authority/members/onboarding-continuity"), { recursive: true });
  writeFileSync(join(held.repository.commonDir, memberLocal), JSON.stringify({ association: { state: "bound" }, phase: "armed" }));
  writeFileSync(producerPath, JSON.stringify({ ...producer, members: [...producer.members, { memberRef: { path: `.git/${memberLocal}` } }] }));
  const heldBefore = readFileSync(held.statePath);
  const refused = direct(held, discard);
  assert.equal(refused.status, 2);
  assert.match(refused.errors, /SDC-AUTHORITY-HELD: state-operation-in-flight/u, "a State operation in flight holds the discard");
  assert.deepEqual(readFileSync(held.statePath), heldBefore, "State bytes unchanged");
  const p = ownerRouteProject("discard-direct");
  const result = direct(p, discard);
  assert.equal(result.status, 0, result.errors);
  assert.doesNotMatch(result.errors, /State authority route unavailable|companion-owning-lifecycle-context-required/u);
  const after = JSON.parse(readFileSync(p.statePath, "utf8"));
  assert.equal(Object.hasOwn(after, "activeFeature"), false, "the active feature is gone");
  assert.equal(after.discardedFeatures.at(-1).discardedBy, "PO");
  assert.equal(after.discardedFeatures.at(-1).id, "feature");
  assertReleased(p, "after the direct discard");
});

test("D231 owner route: a project without a catalogue takes the direct route unchanged and the CLI names that route", () => {
  const p = ownerRouteProject("cor-nocatalogue", { catalogue: false });
  const direct = invoke(p.root, ["continuity-result-bootstrap-plan"]);
  assert.equal(direct.status, 0, direct.err);
  assert.equal(JSON.parse(direct.out).schema.startsWith("pipeline.continuity-result-bootstrap"), true);
  const before = readFileSync(p.statePath);
  const viaCli = ownerRun(p, ["continuity-result-bootstrap-plan"]);
  assert.notEqual(viaCli.status, 0); assert.equal(envelopeOf(viaCli).code, "COR-NO-CATALOGUE");
  assert.match(envelopeOf(viaCli).message, /pipeline-state\.mjs/);
  assert.deepEqual(readFileSync(p.statePath), before);
});

test("D231 owner route: a controlled-method fixture requester is refused by the owner-route entry port and nothing is written", async () => {
  const p = ownerRouteProject("cor-fixture-requester", { lifecycle: false });
  const runtime = createControlledMethodRuntimeFixture({ repository: p.repository,
    fixtureRoot: join(p.repository.commonDir, "agent-pipeline", "controlled-method-fixtures", "cor"), sessionId: "cor-fixture" });
  await runtime.run(async () => {
    const observed = observeSessionCleanupState(p.root);
    const current = inspectSourceOwnedCurrentAuthorityContext({ repository: p.repository }).currentRequester;
    const tuple = { sessionId: current.sessionId, descriptorSha256: current.descriptorSha256 };
    continuityApi.bindOnboardingSessionCleanup({ rootDir: p.root, sessionCleanup: tuple, expectedStateSha256: observed.stateSha256, expectedRevision: observed.revision });
    const bytes = readFileSync(p.statePath);
    assert.equal(typeof continuityApi.executeOnboardingContinuityOwnerRouteEntry, "function", "the owner-route entry port exists");
    assert.throws(() => continuityApi.executeOnboardingContinuityOwnerRouteEntry({ rootDir: p.root, sessionCleanup: tuple,
      entry: "continuity-result-bootstrap-plan", argv: ["continuity-result-bootstrap-plan"], expectedStateSha256: hash(bytes) }),
    (error) => error.code === "COR-REQUESTER-NOT-OWNER-ROUTE");
    assert.deepEqual(readFileSync(p.statePath), bytes);
    const bound = observeSessionCleanupState(p.root);
    continuityApi.releaseOnboardingSessionCleanup({ rootDir: p.root, sessionCleanup: tuple, expectedStateSha256: bound.stateSha256, expectedRevision: bound.revision });
  });
  await runtime.dispose();
});

test("D231 owner route (E): a CLI call killed between bind and release blocks the next call with a typed code naming heal, heal releases it, and heal on a clean project changes nothing", () => {
  const p = ownerRouteProject("cor-heal");
  const heal = (extra = []) => spawnNode(ROUTINE_REPAIR_CLI, ["run", "heal", "--root", p.root, "--reason", "test heal", ...extra], { cwd: p.root });
  const clean = readFileSync(p.statePath);
  const noop = heal();
  assert.equal(noop.status, 0, noop.stdout + noop.stderr);
  assert.equal(JSON.parse(noop.stdout).ownerRoute.status, "none", "heal on a clean project releases nothing");
  assert.deepEqual(readFileSync(p.statePath), clean, "heal on a clean project leaves the State bytes unchanged");
  assertReleased(p, "clean project after heal");
  const killed = ownerRun(p, ["continuity-result-bootstrap-plan"], { env: { PIPELINE_COR_TEST_ABORT_AFTER_BIND: "1" } });
  assert.equal(killed.signal, "SIGKILL", `the seam killed the owner after the bind: ${killed.stderr}`);
  assert.notEqual(observeSessionCleanupState(p.root).sessionCleanup, null, "the killed call left its binding");
  assert.equal(onboardingInFlight(p), 1, "and its armed member");
  const blocked = ownerRun(p, ["continuity-result-bootstrap-plan"]);
  assert.notEqual(blocked.status, 0);
  const refusal = envelopeOf(blocked);
  assert.equal(refusal.code, "COR-BINDING-HELD");
  assert.match(refusal.message, /routine-repair\.mjs run heal --root /);
  assert.match(refusal.message, /--reason/);
  const healed = heal();
  assert.equal(healed.status, 0, healed.stdout + healed.stderr);
  assert.equal(JSON.parse(healed.stdout).ownerRoute.status, "released");
  assertReleased(p, "after heal");
  const again = ownerRun(p, ["continuity-result-bootstrap-plan"]);
  assert.equal(again.status, 0, again.stderr);
  assertReleased(p, "next call after heal");
});

test("D231 owner route (E): heal leaves the binding of an owner whose recorded process is still alive and releases it once that process is gone", { skip: process.platform === "win32" }, async () => {
  const p = ownerRouteProject("cor-heal-live");
  const heal = () => spawnNode(ROUTINE_REPAIR_CLI, ["run", "heal", "--root", p.root, "--reason", "test heal"], { cwd: p.root });
  const killed = ownerRun(p, ["continuity-result-bootstrap-plan"], { env: { PIPELINE_COR_TEST_ABORT_AFTER_BIND: "1" } });
  assert.equal(killed.signal, "SIGKILL", `the seam killed the owner after the bind: ${killed.stderr}`);
  const directory = join(p.repository.commonDir, "agent-pipeline", "run", "session-requesters", "invocations");
  const records = readdirSync(directory).filter((name) => /^owner-route-[a-f0-9]{24}\.json$/u.test(name));
  assert.equal(records.length, 1, "the killed call left exactly one owner-route invocation record");
  const recordPath = join(directory, records[0]);
  const record = JSON.parse(readFileSync(recordPath, "utf8"));
  // Stand-in for a running owner: a real live process, recorded with the identity the liveness check observes for it.
  const stand = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore" });
  try {
    await new Promise((resolve) => setTimeout(resolve, 200));
    writeFileSync(recordPath, JSON.stringify({ ...record, process: observeNativePlatformProcess(stand.pid) }));
    const held = heal();
    assert.equal(held.status, 0, held.stdout + held.stderr);
    const report = JSON.parse(held.stdout).ownerRoute;
    assert.equal(report.status, "live", "a running owner is reported and left alone");
    assert.notEqual(observeSessionCleanupState(p.root).sessionCleanup, null, "its binding is still held");
    assert.equal(onboardingInFlight(p), 1, "and its member is still in flight");
    assert.equal(envelopeOf(ownerRun(p, ["continuity-result-bootstrap-plan"])).code, "COR-BINDING-HELD", "the next call is still told to wait or heal");
  } finally {
    const gone = new Promise((resolve) => stand.once("exit", resolve));
    stand.kill("SIGKILL");
    await gone;
  }
  const released = heal();
  assert.equal(released.status, 0, released.stdout + released.stderr);
  assert.equal(JSON.parse(released.stdout).ownerRoute.status, "released", "once the recorded process is gone the same heal releases the binding");
  assertReleased(p, "after the stand-in is gone");
});

test("C23 F25: the refusal of a Result entry outside the owner route names that route, not an inspect that finds nothing; other commands keep the inspect repair", () => {
  const error = { code: "SDC-AUTHORITY-UNAVAILABLE", reason: "companion-owning-lifecycle-context-required" };
  const text = describeStateAuthorityRefusal(error, { dir: "/repo", sub: "continuity-result-bootstrap-plan" });
  assert.match(text, /continuity-owner-route\.mjs run --root \/repo --lifecycle <id> -- continuity-result-bootstrap-plan/u);
  assert.match(text, /finish-feature\.mjs/u);
  assert.doesNotMatch(text, /session-authority-repair/u);
  assert.match(describeStateAuthorityRefusal(error, { dir: "/repo", sub: "set-phase" }), /session-authority-repair\.mjs inspect/u);
});

test("C23 F25: an owner-route call removes its own per-call descriptor, and heal retires what an earlier or killed call left, but never a live owner's or a foreign one", { skip: process.platform === "win32" }, async () => {
  const p = ownerRouteProject("cor-descriptor-sweep");
  const active = () => listActiveSessionDescriptors(p.root).map((entry) => entry.sessionId);
  const finished = ownerRun(p, ["continuity-result-bootstrap-plan"]);
  assert.equal(finished.status, 0, finished.stderr);
  assert.deepEqual(active(), [], "a finished call leaves no descriptor behind");
  const directory = join(p.repository.commonDir, "agent-pipeline", "run", "session-requesters", "invocations");
  const record = JSON.parse(readFileSync(join(directory, readdirSync(directory).find((name) => /^owner-route-[a-f0-9]{24}\.json$/u.test(name))), "utf8"));
  const standIn = () => spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore" });
  const leftover = (id, processRecord) => {
    const sessionId = `controller-${id.repeat(24)}`;
    startSessionDescriptor(p.root, { sessionId });
    writeFileSync(join(directory, `owner-route-${id.repeat(24)}.json`), JSON.stringify({ ...record, sessionId, process: processRecord }), { mode: 0o600 });
    return sessionId;
  };
  const dead = standIn(); const alive = standIn();
  try {
    await new Promise((resolve) => setTimeout(resolve, 200));
    const deadRecord = observeNativePlatformProcess(dead.pid);
    const gone = new Promise((resolve) => dead.once("exit", resolve));
    dead.kill("SIGKILL");
    await gone;
    const stale = leftover("a", deadRecord);
    const running = leftover("b", observeNativePlatformProcess(alive.pid));
    const foreign = `controller-${"c".repeat(24)}`;
    startSessionDescriptor(p.root, { sessionId: foreign });
    const healed = spawnNode(ROUTINE_REPAIR_CLI, ["run", "heal", "--root", p.root, "--reason", "test heal"], { cwd: p.root });
    assert.equal(healed.status, 0, healed.stdout + healed.stderr);
    assert.deepEqual(JSON.parse(healed.stdout).ownerRoute.finishedDescriptorsRetired, [stale]);
    assert.deepEqual(active().sort(), [running, foreign].sort(), "a live owner's descriptor and one without an owner-route record stay");
  } finally {
    const gone = new Promise((resolve) => alive.once("exit", resolve));
    alive.kill("SIGKILL");
    await gone;
  }
});

test("N29: the reconcile plan lifts authority only on the Result entry Continuity binds, and the no-drift check admits nothing wider", () => {
  const before = { schema: "s", state: "implementing", artifacts: [
    { class: "prd", path: "p", sha256: h("1"), authority: true, mutability: "mutable", retention: "active" },
    { class: "result", path: "r", sha256: h("2"), authority: false, mutability: "immutable", retention: "active" },
  ] };
  const lifted = structuredClone(before); lifted.artifacts[1].authority = true; lifted.artifacts[1].sha256 = h("3");
  assert.equal(reconcileNoDriftOk(before, lifted), false, "default stays digest-only");
  assert.equal(reconcileNoDriftOk(before, lifted, { liftResultAuthorityPath: "r" }), true);
  assert.equal(reconcileNoDriftOk(before, lifted, { liftResultAuthorityPath: "other" }), false);
  const noDigest = structuredClone(lifted); noDigest.artifacts[1].sha256 = h("2");
  assert.equal(reconcileNoDriftOk(before, noDigest, { liftResultAuthorityPath: "r" }), false, "the lift rides on the fence-proven digest move only");
  const prdBefore = structuredClone(before); prdBefore.artifacts[0].authority = false;
  const prdLift = structuredClone(before); prdLift.artifacts[0].sha256 = h("9");
  assert.equal(reconcileNoDriftOk(prdBefore, prdLift, { liftResultAuthorityPath: "p" }), false, "a PRD is never lifted");
  const demoted = structuredClone(lifted); const demotedBefore = structuredClone(before); demotedBefore.artifacts[1].authority = true;
  demoted.artifacts[1].authority = false;
  assert.equal(reconcileNoDriftOk(demotedBefore, demoted, { liftResultAuthorityPath: "r" }), false, "authority is never lowered");
  const other = structuredClone(lifted); other.artifacts[1].mutability = "mutable";
  assert.equal(reconcileNoDriftOk(before, other, { liftResultAuthorityPath: "r" }), false, "no other key moves");
  const state = structuredClone(lifted); state.state = "verifying";
  assert.equal(reconcileNoDriftOk(before, state, { liftResultAuthorityPath: "r" }), false, "no manifest key moves");
});

// ---- G20-38 (PO decision 2026-11-07, "Agent bei unveraendertem Paket"): a reconcile that moves ONLY the fence-proven Result digest
// (and the N29 authority lift of the sole Result entry) leaves every other artifact at the digest the approved manifest pins, so the
// approved package is unchanged: the agent runs it, with no proof flags, and the receipt is the readback. Any other plan keeps the
// PO-signed route. "Unchanged" is decided from the recomputed plan itself, never from a flag the caller passes. ----

const AGENT_BASIS = "agent-result-only-reconcile-no-po-proof";

function bootstrappedPending(name, deps = {}) {
  const f = fixture(name); const { manifestPath } = registerPackageWithoutResultAuthority(f);
  const gitDeps = { gitCandidate: () => ({ ok: true, commit: "a".repeat(40), tree: "b".repeat(40) }), ...deps };
  const p = plan(f);
  const applied = invoke(f.root, p.applyAction.argv.slice(1), gitDeps); assert.equal(applied.status, 0, applied.err);
  return { f, manifestPath, gitDeps, completion: JSON.parse(applied.out).completion };
}

test("G20-38: a result-only preview names the agent as the authority, prints no signing route and no proof inputs", () => {
  const { completion } = bootstrappedPending("g2038-preview");
  assert.equal(completion.state, "reconciliation-pending");
  assert.equal(completion.preview.requiredAuthority, "agent");
  assert.equal(completion.signatureCommand, undefined, "no signing command is printed for an unchanged approved package");
  assert.equal(completion.signatureUnavailable, undefined);
  assert.deepEqual(completion.reconcileCommand.requiredInputs, []);
  assert.equal(completion.reconcileCommand.placeholders, undefined);
  assert.equal(completion.reconcileCommand.argv.includes("--by"), false);
  assert.equal(completion.reconcileCommand.argv.includes("--proof"), false);
  assert.match(completion.nextAction, /no PO signature/u); assert.doesNotMatch(completion.nextAction, /obtain the PO-bound/u);
});

test("G20-38: the agent runs a result-only reconcile with no proof flags; the receipt is the readback and the ledger says no PO proof backed it", () => {
  const { f, manifestPath, gitDeps, completion } = bootstrappedPending("g2038-agent-run");
  const before = JSON.parse(readFileSync(join(f.root, manifestPath)));
  const reconciled = invoke(f.root, ["feature-package-reconcile", "--root", f.root, "--manifest", manifestPath, "--plan-sha256", completion.planSha256], gitDeps);
  assert.equal(reconciled.status, 0, reconciled.err);
  const receipt = JSON.parse(reconciled.out);
  assert.equal(receipt.status, "applied"); assert.equal(receipt.planSha256, completion.planSha256);
  assert.deepEqual(receipt.approval, { basis: AGENT_BASIS, poProof: false });
  assert.equal(receipt.changes.length, 1); assert.equal(receipt.changes[0].class, "result");
  assert.equal(receipt.changes[0].from, before.artifacts.find((entry) => entry.class === "result").sha256);
  assert.equal(receipt.changes[0].to, hash(readFileSync(f.resultPath)));
  assert.equal(validateFeaturePackage(f.root, manifestPath).ok, true);
  const after = JSON.parse(readFileSync(join(f.root, manifestPath)));
  for (const entry of after.artifacts.filter((candidate) => candidate.class !== "result")) {
    assert.deepEqual(entry, before.artifacts.find((old) => old.path === entry.path), `${entry.class} keeps the digest the approved manifest pins`);
  }
  const record = readLastPrivateApproval(resolveCriticalApprovalCommonDir(f.root), "feature-package-reconcile");
  assert.equal(record.approval.criticalProof, null, "no proof backed it");
  assert.equal(record.approval.criticalProofWaiver.mode, AGENT_BASIS, "labelled on its face, the way a waived proof is");
  assert.equal(record.approval.forCommit, "a".repeat(40));
  assert.notEqual(record.approval.approvedBy, "PO", "never recorded as a PO approval");
});

test("G20-38: when a non-result entry also drifted the preview names the PO, prints the signing route, and the command without a proof is refused with zero mutation", () => {
  const { f, manifestPath, gitDeps, completion } = bootstrappedPending("g2038-non-result");
  assert.equal(completion.preview.requiredAuthority, "agent");
  writeFileSync(join(f.root, "specs/feature/candidate-evidence.md"), "candidate evidence changed after the approval\n");
  const reread = JSON.parse(invoke(f.root, ["continuity-result-bootstrap-plan"], gitDeps).out);
  assert.equal(reread.status, "reconcile-preview"); assert.equal(reread.preview.changes.length, 2, "the Result and the changed candidate evidence");
  assert.equal(reread.preview.requiredAuthority, "po");
  assert.equal(typeof reread.signatureCommand?.subjectSha256, "string", "the PO-signed route prints its signing command");
  assert.deepEqual(reread.reconcileCommand.requiredInputs, ["by", "proof-request", "proof-authority", "proof"]);
  const manifestBefore = readFileSync(join(f.root, manifestPath));
  const refused = invoke(f.root, ["feature-package-reconcile", "--root", f.root, "--manifest", manifestPath, "--plan-sha256", reread.planSha256], gitDeps);
  assert.equal(refused.status, 2, refused.err); assert.match(refused.err, /FTP-RECONCILE-APPROVAL-REJECTED/);
  assert.deepEqual(readFileSync(join(f.root, manifestPath)), manifestBefore, "zero mutation");
  assert.equal(readLastPrivateApproval(resolveCriticalApprovalCommonDir(f.root), "feature-package-reconcile"), null, "no ledger record");
});

// C33-GFS2 (greenfield blocker): the reconcile plan digest (planSha256) is printed only by continuity-result-bootstrap-plan, which on a
// catalogue project ran only on the owner route, so a down registry owner route stopped the close at the stale manifest. Once the Result
// is bound in State that entry only READS and prints reconciliation-pending (mutated: false); that answer alone now takes the direct
// lane. The plan of an UNBOUND Result and every apply stay owner-bound.
test("C33-GFS2: with the Result bound in State a catalogue project prints the reconciliation-pending plan on the direct lane, byte for byte the owner-route answer, with no owner and while a State operation is in flight", () => {
  const p = ownerRouteProject("gfs2-pending");
  const planned = ownerRun(p, ["continuity-result-bootstrap-plan"]);
  assert.equal(planned.status, 0, planned.stderr);
  const applied = ownerRun(p, JSON.parse(planned.stdout).applyAction.argv.slice(1));
  assert.equal(applied.status, 0, applied.stderr);
  assert.notEqual(JSON.parse(readFileSync(p.statePath, "utf8")).continuity.authority.result, null, "the Result is bound in State");
  const direct = () => spawnNode(fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url)), ["continuity-result-bootstrap-plan"], { cwd: p.root, env: { CLAUDE_PROJECT_DIR: "" } });
  // The PO-signed plan prints a signing command with a wall-clock expiry (`--expires-at`, `expiresAt`): two calls on the SAME route differ in
  // exactly those instants, so for that plan the comparison masks every ISO instant and compares the rest, planSha256 included, exactly.
  const masked = (text) => text.replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/gu, "<instant>");
  const compare = (label, { timed = false } = {}) => {
    const before = readFileSync(p.statePath);
    const viaOwner = ownerRun(p, ["continuity-result-bootstrap-plan"]);
    assert.equal(viaOwner.status, 0, `${label}: ${viaOwner.stderr}`);
    assert.deepEqual(readFileSync(p.statePath), before, `${label}: the owner route left the State bytes unchanged`);
    assertReleased(p, label);
    const plain = direct();
    assert.equal(plain.status, 0, `${label}: ${plain.stderr}`);
    assert.deepEqual(readFileSync(p.statePath), before, `${label}: the direct lane left the State bytes unchanged`);
    if (timed) {
      assert.equal(masked(plain.stdout), masked(viaOwner.stdout), `${label}: the direct answer equals the owner-route answer, instants masked`);
      assert.deepEqual(masked(ownerRun(p, ["continuity-result-bootstrap-plan"]).stdout), masked(viaOwner.stdout), `${label}: two owner-route calls differ in the instants alone`);
    } else assert.equal(plain.stdout, viaOwner.stdout, `${label}: the direct answer equals the owner-route answer byte for byte`);
    const value = JSON.parse(plain.stdout);
    assert.equal(value.schema, "pipeline.continuity-result-reconcile-pending.v1", label);
    assert.equal(value.mutated, false, label);
    assert.match(value.planSha256, /^[a-f0-9]{64}$/u, label);
    return value;
  };
  const agentRun = compare("result-only plan (agent-run)");
  assert.equal(agentRun.preview.requiredAuthority, "agent");
  // A plan that also moves another class keeps the PO-signed route; its answer is the same on both routes.
  writeFileSync(join(p.root, "specs/feature/candidate-evidence.md"), "candidate evidence changed after the approval\n");
  const signed = compare("plan with a second class (PO-signed)", { timed: true });
  assert.equal(signed.preview.requiredAuthority, "po");
  assert.notEqual(signed.planSha256, agentRun.planSha256);
  // The registry owner route is down: a State operation is in flight. The lane is a read and takes no in-flight refusal.
  const producerPath = join(p.repository.commonDir, "agent-pipeline/session-authority/producers/onboarding-continuity.json");
  const producer = JSON.parse(readFileSync(producerPath));
  const memberLocal = "agent-pipeline/session-authority/members/onboarding-continuity/fixture-in-flight.json";
  mkdirSync(join(p.repository.commonDir, "agent-pipeline/session-authority/members/onboarding-continuity"), { recursive: true });
  writeFileSync(join(p.repository.commonDir, memberLocal), JSON.stringify({ association: { state: "bound" }, phase: "armed" }));
  writeFileSync(producerPath, JSON.stringify({ ...producer, members: [...producer.members, { memberRef: { path: `.git/${memberLocal}` } }] }));
  const stateBefore = readFileSync(p.statePath);
  const held = direct();
  assert.equal(held.status, 0, held.stderr);
  assert.equal(masked(held.stdout), masked(`${JSON.stringify(signed, null, 2)}\n`), "the in-flight call prints the same answer");
  assert.deepEqual(readFileSync(p.statePath), stateBefore);
  // Still owner-bound: the plan of an UNBOUND Result and the apply refuse a plain call, and write nothing.
  const fresh = ownerRouteProject("gfs2-unbound");
  const freshBefore = readFileSync(fresh.statePath);
  const freshPlan = ownerRun(fresh, ["continuity-result-bootstrap-plan"]);
  assert.equal(freshPlan.status, 0, freshPlan.stderr);
  const plainFresh = (argv) => spawnNode(fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url)), argv, { cwd: fresh.root, env: { CLAUDE_PROJECT_DIR: "" } });
  const unboundPlan = plainFresh(["continuity-result-bootstrap-plan"]);
  assert.equal(unboundPlan.status, 2); assert.match(unboundPlan.stderr, /companion-owning-lifecycle-context-required/u);
  const unboundApply = plainFresh(JSON.parse(freshPlan.stdout).applyAction.argv.slice(1));
  assert.equal(unboundApply.status, 2); assert.match(unboundApply.stderr, /companion-owning-lifecycle-context-required/u);
  assert.deepEqual(readFileSync(fresh.statePath), freshBefore, "nothing was written");
  // And the apply of the bound project stays owner-bound too.
  const boundApply = spawnNode(fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url)), JSON.parse(planned.stdout).applyAction.argv.slice(1), { cwd: p.root, env: { CLAUDE_PROJECT_DIR: "" } });
  assert.equal(boundApply.status, 2); assert.doesNotMatch(boundApply.stdout, /replayed/u);
  assert.deepEqual(readFileSync(p.statePath), stateBefore, "nothing was written");
});
