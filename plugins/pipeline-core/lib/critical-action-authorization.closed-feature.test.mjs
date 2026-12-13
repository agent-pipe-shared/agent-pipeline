// SPDX-License-Identifier: SUL-1.0
/**
 * Unit tests for the raw-push authorization decision (ADR-0056 §6): closed-feature authority, per-destination approvals and merged delivery (CF, X2, I6, MG).
 *
 * Every case builds a REAL Ed25519 keypair and a real signature, because the whole
 * point of this module is that a recorded approval is not believed — it is verified.
 * A test that stubbed the crypto would prove nothing about the property being claimed.
 * C74 W8: one of three topic files split from the former critical-action-authorization.test.mjs;
 * shared fixtures live in critical-action-authorization.fixtures.mjs.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { criticalActionAuthority } from "./critical-action-authorization-read.mjs";
import { authorizeAuditProofFollowUp, authorizeRecordedChatPush, authorizeRecordedPush, authorizeRecordedResidualAcceptance, writeCriticalApproval } from "./critical-action-authorization.mjs";
import { applyAcceptanceSection, renderAcceptanceSection } from "./close-acceptance-record.mjs";
import { checkCheckpointPushApproval } from "./checkpoint-push-approval.mjs";
import { createGovernanceScopeController } from "./governance-scope.mjs";
import { attestedMainPublication, projectStateRelPath } from "../hooks/guard-push-part-1.mjs";
import { roots, COMMIT, TREE, PLAN_SHA, SPEC_SHA, REMOTE, NOW, EXPIRES, keypair, fixture, approvalRecord, stateFor, call, RA_KIND, raRecord, raState, raCall, raSigRoot } from "./critical-action-authorization.fixtures.mjs";

let checks = 0;
const check = (label, fn) => { fn(); checks += 1; process.stdout.write(`ok ${label}\n`); };

try {
  // Candidate 16d (PO decision 2026-11-01): a push after the feature close has no active feature and no plan authority in State. The push
  // is then bound to the most recently closed feature, with the plan and spec digests taken from the PUSH CANDIDATE's own tree.
  const sha256Of = (text) => createHash("sha256").update(text).digest("hex");
  const closedFixture = ({ key }) => {
    const { root, threatModel } = fixture({ anchor: { keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 } });
    const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    git("init", "--quiet");
    const prd = "# PRD of the closed feature\n";
    const spec = "# Spec of the closed feature\n";
    writeFileSync(join(root, "specs", "demo", "prd.md"), prd);
    writeFileSync(join(root, "specs", "demo", "spec.md"), spec);
    git("add", "-A");
    git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "--quiet", "-m", "close commit");
    const forCommit = git("rev-parse", "HEAD");
    mkdirSync(join(root, "docs"), { recursive: true });
    writeFileSync(join(root, "docs", "state.md"), "# handover after the close\n");
    git("add", "-A");
    git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "--quiet", "-m", "handover");
    const candidate = { commit: git("rev-parse", "HEAD"), tree: git("rev-parse", "HEAD^{tree}") };
    return { root, git, threatModel, forCommit, candidate, planSha256: sha256Of(prd), specSha256: sha256Of(spec) };
  };
  const closedState = (record, closedFeatures) => ({
    closedFeatures,
    pushApproval: { lastApproved: record },
    criticalProofConsumption: [{ proofSha256: record.criticalProof.proofSha256, kind: "push", consumedAt: NOW }],
  });
  const closedEntry = (f, over = {}) => ({ id: "demo-feature", planPath: "specs/demo/prd.md", phaseAtClose: null,
    architectureImpact: "no-architecture-impact", closedAt: "2026-11-01T10:00:00.000Z", closedBy: "PO", forCommit: f.forCommit, ...over });

  check("CF1 a push after the close is authorized against the closed feature, with plan and spec digests from the candidate's tree", () => {
    const key = keypair();
    const f = closedFixture({ key });
    const record = approvalRecord({ key, threatModel: f.threatModel, candidate: f.candidate, planSha256: f.planSha256, specSha256: f.specSha256 });
    const result = call(f.root, closedState(record, [closedEntry(f)]), { candidate: f.candidate });
    assert.equal(result.code, "PUSH-PROOF-VERIFIED", JSON.stringify(result));
    assert.equal(result.authorized, true);
  });

  check("CF2 the closed path is closed: other digests, another feature id, a foreign ancestor, an active feature, an ambiguous latest, a missing spec and any other kind are refused", () => {
    const key = keypair();
    const f = closedFixture({ key });
    const good = () => approvalRecord({ key, threatModel: f.threatModel, candidate: f.candidate, planSha256: f.planSha256, specSha256: f.specSha256 });
    const run = (record, closedFeatures, extra = {}, state = {}) => call(f.root, { ...closedState(record, closedFeatures), ...state }, { candidate: f.candidate, ...extra });
    assert.equal(run(good(), [closedEntry(f)]).authorized, true, "control: the same inputs authorize");
    assert.notEqual(run(approvalRecord({ key, threatModel: f.threatModel, candidate: f.candidate }), [closedEntry(f)]).authorized, true, "a proof over other plan/spec digests (State-style constants)");
    assert.notEqual(run(approvalRecord({ key, threatModel: f.threatModel, candidate: f.candidate, featureId: "another-feature", planSha256: f.planSha256, specSha256: f.specSha256 }), [closedEntry(f)]).authorized, true, "a proof for another feature id");
    assert.notEqual(run(good(), [closedEntry(f, { forCommit: f.candidate.commit.replace(/.$/u, f.candidate.commit.endsWith("0") ? "1" : "0") })]).authorized, true, "a forCommit that is not in the history");
    assert.notEqual(run(good(), [closedEntry(f, { planPath: "specs/demo/../demo/prd.md" })]).authorized, true, "an unsafe plan path");
    assert.notEqual(run(good(), [closedEntry(f, { planPath: "specs/demo/missing.md" })]).authorized, true, "a plan that is not in the candidate tree");
    assert.notEqual(run(good(), [closedEntry(f), closedEntry(f, { id: "other-feature" })]).authorized, true, "two entries with the same latest closedAt are ambiguous");
    assert.equal(run(good(), [closedEntry(f, { id: "older-feature", closedAt: "2026-10-01T10:00:00.000Z", planPath: "specs/older/prd.md" }), closedEntry(f)]).authorized, true, "the latest closedAt wins");
    assert.notEqual(run(good(), [closedEntry(f)], {}, { activeFeature: { id: "active-feature" } }).authorized, true, "an active feature takes precedence; the closed path is not used");
    f.git("rm", "--quiet", "specs/demo/spec.md");
    f.git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "--quiet", "-m", "spec removed");
    const later = { commit: f.git("rev-parse", "HEAD"), tree: f.git("rev-parse", "HEAD^{tree}") };
    const laterRecord = approvalRecord({ key, threatModel: f.threatModel, candidate: later, planSha256: f.planSha256, specSha256: f.specSha256 });
    assert.notEqual(call(f.root, closedState(laterRecord, [closedEntry(f)]), { candidate: later }).authorized, true, "a spec that is not in the candidate tree");
    assert.equal(criticalActionAuthority({ state: { closedFeatures: [closedEntry(f)] }, kind: "deploy", candidate: f.candidate, projectDir: f.root }).source, "none", "only push and residual acceptance use a closed feature");
  });

  // C34-RES: post-close verification of an already-signed residual Critic acceptance (`accept-residual-critic-findings`).
  // After `close-feature` clears `activeFeature` and `planApproval`, release/push Verify re-verifies the private residual record
  // bound to the reviewed commit R (`R` is an ancestor of `forCommit`). Authority resolves from the closed feature that owned `R`.
  check("CF3 post-close signed residual acceptance verifies against the closed feature that owned the reviewed commit without re-signing", () => {
    const { key, root } = raSigRoot();
    const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    git("init", "--quiet");
    mkdirSync(join(root, "specs", "prior"), { recursive: true });
    writeFileSync(join(root, "specs", "prior", "prd.md"), "# Prior PRD\n");
    writeFileSync(join(root, "specs", "prior", "spec.md"), "# Prior Spec\n");
    git("add", "-A");
    git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "--quiet", "-m", "close prior feature");
    const priorCloseCommit = git("rev-parse", "HEAD");

    const prd = "# Onboarding PRD\n";
    const spec = "# Onboarding Spec\n";
    mkdirSync(join(root, "specs", "onboarding"), { recursive: true });
    writeFileSync(join(root, "specs", "onboarding", "prd.md"), prd);
    writeFileSync(join(root, "specs", "onboarding", "spec.md"), spec);
    writeFileSync(join(root, "app.mjs"), "export const v = 1;\n");
    git("add", "-A");
    git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "--quiet", "-m", "reviewed candidate R");
    const reviewed = { commit: git("rev-parse", "HEAD"), tree: git("rev-parse", "HEAD^{tree}") };
    const planSha256 = sha256Of(prd);
    const specSha256 = sha256Of(spec);

    // Signed while onboarding-f1 was active, over its exact planSha256 + specSha256 + reviewed candidate R.
    const record = raRecord({ key, candidate: reviewed, featureId: "onboarding-f1", planSha256, specSha256 });

    // Feature closes at descendant commit C, then a post-close handover commit D follows, then a later feature F2 opens and closes at E.
    mkdirSync(join(root, "docs"), { recursive: true });
    writeFileSync(join(root, "docs", "close.md"), "closed\n");
    git("add", "-A");
    git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "--quiet", "-m", "close onboarding-f1");
    const onboardingCloseCommit = git("rev-parse", "HEAD");

    mkdirSync(join(root, "specs", "later"), { recursive: true });
    writeFileSync(join(root, "specs", "later", "prd.md"), "# Later PRD\n");
    writeFileSync(join(root, "specs", "later", "spec.md"), "# Later Spec\n");
    git("add", "-A");
    git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "--quiet", "-m", "close later feature");
    const laterCloseCommit = git("rev-parse", "HEAD");

    const postCloseState = {
      closedFeatures: [
        { id: "prior-f0", planPath: "specs/prior/prd.md", closedAt: "2026-10-01T10:00:00.000Z", closedBy: "PO", forCommit: priorCloseCommit },
        { id: "onboarding-f1", planPath: "specs/onboarding/prd.md", closedAt: "2026-11-21T20:00:00.000Z", closedBy: "PO", forCommit: onboardingCloseCommit },
        { id: "later-f2", planPath: "specs/later/prd.md", closedAt: "2026-11-21T22:00:00.000Z", closedBy: "PO", forCommit: laterCloseCommit },
      ],
      residualAcceptance: { lastAccepted: record },
      criticalProofConsumption: [{ proofSha256: record.criticalProof.proofSha256, kind: "accept-residual-critic-findings", consumedAt: NOW }],
    };

    const verified = raCall(authorizeRecordedResidualAcceptance, root, postCloseState, { candidate: reviewed });
    assert.equal(verified.code, "RESIDUAL-PROOF-VERIFIED", JSON.stringify(verified));
    assert.equal(verified.authorized, true);

    // Negative controls: expired, tampered finding, unconsumed proof, untrusted key, non-ancestor forCommit, or ambiguous closedAt all fail closed.
    // C72B-X2: expiry of a closed acceptance is measured at its consumption, so the expired control is a proof consumed AFTER expiresAt (a proof consumed inside the window stays valid: X2-2).
    const consumedLate = [{ proofSha256: record.criticalProof.proofSha256, kind: "accept-residual-critic-findings", consumedAt: "2026-08-08T00:00:00.000Z" }];
    assert.equal(raCall(authorizeRecordedResidualAcceptance, root, { ...postCloseState, criticalProofConsumption: consumedLate }, { candidate: reviewed, now: "2099-01-01T00:00:00.000Z" }).code, "RESIDUAL-PROOF-EXPIRED");
    assert.equal(raCall(authorizeRecordedResidualAcceptance, root, { ...postCloseState, criticalProofConsumption: [] }, { candidate: reviewed }).code, "RESIDUAL-PROOF-NOT-CONSUMED");
    assert.equal(raCall(authorizeRecordedResidualAcceptance, root, postCloseState, { candidate: reviewed, findings: [{ id: "f".repeat(64), severity: "minor" }] }).code, "RESIDUAL-PROOF-BINDING-MISMATCH");
    const nonAncestorState = {
      ...postCloseState,
      closedFeatures: [{ id: "onboarding-f1", planPath: "specs/onboarding/prd.md", closedAt: "2026-11-21T20:00:00.000Z", closedBy: "PO", forCommit: priorCloseCommit }],
    };
    assert.equal(raCall(authorizeRecordedResidualAcceptance, root, nonAncestorState, { candidate: reviewed }).code, "RESIDUAL-PROOF-STATE-AUTHORITY");
    const ambiguousState = {
      ...postCloseState,
      closedFeatures: [
        { id: "onboarding-f1", planPath: "specs/onboarding/prd.md", closedAt: "2026-11-21T20:00:00.000Z", closedBy: "PO", forCommit: onboardingCloseCommit },
        { id: "duplicate-f1", planPath: "specs/onboarding/prd.md", closedAt: "2026-11-21T20:00:00.000Z", closedBy: "PO", forCommit: onboardingCloseCommit },
      ],
    };
    assert.equal(raCall(authorizeRecordedResidualAcceptance, root, ambiguousState, { candidate: reviewed }).code, "RESIDUAL-PROOF-STATE-AUTHORITY");
  });

  // C72B-X2 (AC-264): a recorded residual acceptance of a CLOSED feature A is re-verified against A while a follow-up feature B is
  // active, and its expiry is measured at its consumption (consumedAt <= expiresAt), not at now. Push and other kinds are unchanged.
  const X2_LATER = "2026-12-02T00:00:00.000Z";
  const x2Fixture = () => {
    const { key, root } = raSigRoot();
    const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    const put = (rel, text) => { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), text); };
    const commit = (message) => {
      git("add", "-A");
      git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "--quiet", "-m", message);
      return { commit: git("rev-parse", "HEAD"), tree: git("rev-parse", "HEAD^{tree}") };
    };
    git("init", "--quiet");
    put("specs/a/prd.md", "# A PRD\n"); put("specs/a/spec.md", "# A Spec\n"); put("app.mjs", "export const v = 1;\n");
    const reviewed = commit("reviewed candidate R of feature A");
    put("docs/close.md", "closed\n");
    const closeA = commit("close feature A");
    put("specs/b/prd.md", "# B PRD\n"); put("specs/b/spec.md", "# B Spec\n");
    const afterClose = commit("feature B work after the close");
    const a = { featureId: "feature-a", planSha256: sha256Of("# A PRD\n"), specSha256: sha256Of("# A Spec\n") };
    const b = { featureId: "feature-b", planSha256: sha256Of("# B PRD\n"), specSha256: sha256Of("# B Spec\n") };
    // Feature A is closed (its close commit is `closeA`); feature B is the ACTIVE feature.
    const stateB = (record, consumedAt = NOW) => ({
      activeFeature: { id: b.featureId },
      planApproval: { poGateAuthority: { planSha256: b.planSha256, specSha256: b.specSha256 } },
      closedFeatures: [{ id: a.featureId, planPath: "specs/a/prd.md", closedAt: "2026-08-06T13:00:00.000Z", closedBy: "PO", forCommit: closeA.commit }],
      residualAcceptance: { lastAccepted: record },
      criticalProofConsumption: consumedAt === null ? [] : [{ proofSha256: record.criticalProof.proofSha256, kind: RA_KIND, consumedAt }],
    });
    return { key, root, reviewed, closeA, afterClose, a, b, stateB };
  };

  check("X2-1 a closed feature's consumed residual acceptance verifies against that closed feature while another feature is active", () => {
    const f = x2Fixture();
    const record = raRecord({ key: f.key, candidate: f.reviewed, ...f.a });
    const result = raCall(authorizeRecordedResidualAcceptance, f.root, f.stateB(record), { candidate: f.reviewed });
    assert.equal(result.code, "RESIDUAL-PROOF-VERIFIED", JSON.stringify(result));
    assert.equal(criticalActionAuthority({ state: f.stateB(record), kind: RA_KIND, candidate: f.reviewed, projectDir: f.root }).source, "closed");
    // The same record signed under the ACTIVE feature's identity does not verify at a candidate that belongs to the closed feature.
    const foreign = raRecord({ key: f.key, candidate: f.reviewed, ...f.b });
    assert.equal(raCall(authorizeRecordedResidualAcceptance, f.root, f.stateB(foreign), { candidate: f.reviewed }).code, "RESIDUAL-PROOF-INTENT-MISMATCH");
  });

  check("X2-2 a closed, consumed residual acceptance stays valid after expiresAt when it was consumed inside its window", () => {
    const f = x2Fixture();
    const record = raRecord({ key: f.key, candidate: f.reviewed, ...f.a });
    const result = raCall(authorizeRecordedResidualAcceptance, f.root, f.stateB(record, NOW), { candidate: f.reviewed, now: X2_LATER });
    assert.equal(result.code, "RESIDUAL-PROOF-VERIFIED", JSON.stringify(result));
    const atEdge = raCall(authorizeRecordedResidualAcceptance, f.root, f.stateB(record, EXPIRES), { candidate: f.reviewed, now: X2_LATER });
    assert.equal(atEdge.code, "RESIDUAL-PROOF-VERIFIED", "consumedAt equal to expiresAt is inside the window");
  });

  check("X2-3 a proof consumed after its expiresAt, or with no usable consumption time, is EXPIRED once now is past expiresAt", () => {
    const f = x2Fixture();
    const record = raRecord({ key: f.key, candidate: f.reviewed, ...f.a });
    const expired = (consumedAt) => raCall(authorizeRecordedResidualAcceptance, f.root, f.stateB(record, consumedAt), { candidate: f.reviewed, now: X2_LATER }).code;
    assert.equal(expired("2026-08-08T00:00:00.000Z"), "RESIDUAL-PROOF-EXPIRED", "consumed after expiresAt");
    assert.equal(expired(null), "RESIDUAL-PROOF-EXPIRED", "not consumed: unchanged");
    assert.equal(expired("not-a-date"), "RESIDUAL-PROOF-EXPIRED", "an unparsable consumedAt keeps the now-based check");
    const other = f.stateB(record, NOW);
    other.criticalProofConsumption[0].kind = "push";
    assert.equal(raCall(authorizeRecordedResidualAcceptance, f.root, other, { candidate: f.reviewed, now: X2_LATER }).code, "RESIDUAL-PROOF-EXPIRED", "a consumption entry of another kind does not count");
    other.criticalProofConsumption[0] = { proofSha256: "9".repeat(64), kind: RA_KIND, consumedAt: NOW };
    assert.equal(raCall(authorizeRecordedResidualAcceptance, f.root, other, { candidate: f.reviewed, now: X2_LATER }).code, "RESIDUAL-PROOF-EXPIRED", "an entry for another proof does not count");
  });

  check("X2-4 an active-feature acceptance past expiresAt is EXPIRED even when consumed inside its window", () => {
    const key = keypair();
    const { root } = fixture({ anchor: { keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 } });
    const state = raState(raRecord({ key }));
    assert.equal(raCall(authorizeRecordedResidualAcceptance, root, state, { now: X2_LATER }).code, "RESIDUAL-PROOF-EXPIRED");
    assert.equal(criticalActionAuthority({ state, kind: RA_KIND, candidate: { commit: COMMIT, tree: TREE }, projectDir: root }).source, "active");
  });

  check("X2-5 a candidate that is not an ancestor of the closed forCommit stays on the active feature; a candidate equal to forCommit stays active", () => {
    const f = x2Fixture();
    const onB = raRecord({ key: f.key, candidate: f.afterClose, ...f.b });
    assert.equal(raCall(authorizeRecordedResidualAcceptance, f.root, f.stateB(onB), { candidate: f.afterClose }).code, "RESIDUAL-PROOF-VERIFIED");
    assert.equal(criticalActionAuthority({ state: f.stateB(onB), kind: RA_KIND, candidate: f.afterClose, projectDir: f.root }).featureId, "feature-b");
    const onA = raRecord({ key: f.key, candidate: f.afterClose, ...f.a });
    assert.equal(raCall(authorizeRecordedResidualAcceptance, f.root, f.stateB(onA), { candidate: f.afterClose }).code, "RESIDUAL-PROOF-INTENT-MISMATCH", "a commit after the close is never closed authority");
    // No new commit since the close: the candidate IS forCommit, also the active feature's own review candidate. The active feature wins (as before).
    const atClose = raRecord({ key: f.key, candidate: f.closeA, ...f.b });
    assert.equal(raCall(authorizeRecordedResidualAcceptance, f.root, f.stateB(atClose), { candidate: f.closeA }).code, "RESIDUAL-PROOF-VERIFIED");
    assert.equal(criticalActionAuthority({ state: f.stateB(atClose), kind: RA_KIND, candidate: f.closeA, projectDir: f.root }).source, "active");
    // Without an active feature the same candidate still resolves to the closed feature (the C34-RES rule).
    const { activeFeature, planApproval, ...closedOnly } = f.stateB(atClose);
    assert.equal(criticalActionAuthority({ state: closedOnly, kind: RA_KIND, candidate: f.closeA, projectDir: f.root }).source, "closed");
  });

  check("X2-6 push and other kinds keep the active feature first, and a push consumed in its window is still EXPIRED past expiresAt", () => {
    const f = x2Fixture();
    const record = raRecord({ key: f.key, candidate: f.reviewed, ...f.a });
    for (const kind of ["push", "deploy"]) {
      const authority = criticalActionAuthority({ state: f.stateB(record), kind, candidate: f.reviewed, projectDir: f.root });
      assert.equal(authority.source, "active", kind);
      assert.equal(authority.featureId, "feature-b", kind);
    }
    const key = keypair();
    const p = closedFixture({ key });
    const pushRecord = approvalRecord({ key, threatModel: p.threatModel, candidate: p.candidate, planSha256: p.planSha256, specSha256: p.specSha256 });
    assert.equal(call(p.root, closedState(pushRecord, [closedEntry(p)]), { candidate: p.candidate }).code, "PUSH-PROOF-VERIFIED");
    assert.equal(call(p.root, closedState(pushRecord, [closedEntry(p)]), { candidate: p.candidate, now: X2_LATER }).code, "PUSH-PROOF-EXPIRED");
  });

  // C69-I6 (ADR-0077 D2/D4): the push-time readers resolve the approval recorded for the push's OWN {remote, destination};
  // approving destination B must leave destination A's approval usable. The private store holds one immutable record per
  // approval; each case below writes real records through the store's writer and drives the real readers.
  const DEST_A = "refs/heads/feat/a";
  const DEST_B = "refs/heads/feat/b";
  const DEST_C = "refs/heads/feat/c";
  const stamp = (seconds) => new Date(Date.parse(NOW) + seconds * 1000).toISOString();
  const noPushState = () => ({
    activeFeature: { id: "demo-feature" },
    planApproval: { poGateAuthority: { planSha256: PLAN_SHA, specSha256: SPEC_SHA } },
  });
  function repoFixture(options) {
    const made = fixture(options);
    execFileSync("git", ["-C", made.root, "init", "--quiet"], { stdio: ["ignore", "pipe", "pipe"] });
    return made;
  }
  const store = (root, record) => {
    const written = writeCriticalApproval({ gitCommonDir: join(root, ".git"), kind: "push", approval: record });
    assert.equal(written.ok, true, JSON.stringify(written));
  };
  const anchorFor = (key) => ({ keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 });

  check("I6-1 two stored approvals for one candidate: a push to either destination resolves its own record, a third is refused", () => {
    const key = keypair();
    const { root, threatModel } = repoFixture({ anchor: anchorFor(key) });
    store(root, { ...approvalRecord({ key, threatModel, destination: DEST_A }), approvedAt: stamp(0) });
    store(root, { ...approvalRecord({ key, threatModel, destination: DEST_B }), approvedAt: stamp(1) });
    assert.equal(call(root, noPushState(), { destination: DEST_A }).code, "PUSH-PROOF-VERIFIED", "A was approved first and B second: A stays usable");
    assert.equal(call(root, noPushState(), { destination: DEST_B }).code, "PUSH-PROOF-VERIFIED");
    assert.equal(call(root, noPushState(), { destination: DEST_C }).code, "PUSH-PROOF-BINDING-MISMATCH", "the newest record does not authorize a destination it does not name (D4)");
    assert.equal(call(root, noPushState(), { destination: DEST_A, remote: "origin" }).code, "PUSH-PROOF-BINDING-MISMATCH", "the remote is part of the key");
  });

  check("I6-2 the resolution does not depend on the write order of the two approvals", () => {
    const key = keypair();
    const { root, threatModel } = repoFixture({ anchor: anchorFor(key) });
    store(root, { ...approvalRecord({ key, threatModel, destination: DEST_B }), approvedAt: stamp(0) });
    store(root, { ...approvalRecord({ key, threatModel, destination: DEST_A }), approvedAt: stamp(1) });
    assert.equal(call(root, noPushState(), { destination: DEST_A }).code, "PUSH-PROOF-VERIFIED");
    assert.equal(call(root, noPushState(), { destination: DEST_B }).code, "PUSH-PROOF-VERIFIED", "the older record of the pair is the one named");
  });

  check("I6-3 a store with one record behaves exactly as before", () => {
    const key = keypair();
    const { root, threatModel } = repoFixture({ anchor: anchorFor(key) });
    store(root, { ...approvalRecord({ key, threatModel, destination: DEST_A }), approvedAt: stamp(0) });
    assert.equal(call(root, noPushState(), { destination: DEST_A }).code, "PUSH-PROOF-VERIFIED");
    assert.equal(call(root, noPushState(), { destination: DEST_B }).code, "PUSH-PROOF-BINDING-MISMATCH");
    assert.equal(call(root, noPushState(), { destination: DEST_A, remote: "origin" }).code, "PUSH-PROOF-BINDING-MISMATCH");
  });

  check("I6-4 a legacy tracked pushApproval.lastApproved with no private store behaves exactly as before", () => {
    const key = keypair();
    const { root, threatModel } = repoFixture({ anchor: anchorFor(key) });
    const legacy = approvalRecord({ key, threatModel, destination: DEST_A });
    assert.equal(call(root, stateFor(legacy), { destination: DEST_A }).code, "PUSH-PROOF-VERIFIED");
    assert.equal(call(root, stateFor(legacy), { destination: DEST_B }).code, "PUSH-PROOF-BINDING-MISMATCH");
  });

  check("I6-5 no record is read against another record: B's own commit binding is not rescued by A's", () => {
    const key = keypair();
    const { root, threatModel } = repoFixture({ anchor: anchorFor(key) });
    const other = { commit: "e".repeat(40), tree: "f".repeat(40) };
    store(root, { ...approvalRecord({ key, threatModel, destination: DEST_A }), approvedAt: stamp(0) });
    store(root, { ...approvalRecord({ key, threatModel, destination: DEST_B, candidate: other }), approvedAt: stamp(1) });
    assert.equal(call(root, noPushState(), { destination: DEST_A }).code, "PUSH-PROOF-VERIFIED");
    assert.equal(call(root, noPushState(), { destination: DEST_B }).code, "PUSH-PROOF-COMMIT-MISMATCH", "B was approved for another commit: A matching this commit does not authorize B");
  });

  check("I6-6 no record is read against another record: a forged older record for A is refused although B verifies", () => {
    const operator = keypair();
    const attacker = keypair();
    const { root, threatModel } = repoFixture({ anchor: anchorFor(operator) });
    store(root, { ...approvalRecord({ key: attacker, threatModel, destination: DEST_A }), approvedAt: stamp(0) });
    store(root, { ...approvalRecord({ key: operator, threatModel, destination: DEST_B }), approvedAt: stamp(1) });
    assert.equal(call(root, noPushState(), { destination: DEST_B }).code, "PUSH-PROOF-VERIFIED");
    assert.equal(call(root, noPushState(), { destination: DEST_A }).code, "PUSH-PROOF-TRUST-MISMATCH", "A's own proof is verified, never B's");
  });

  const chatRecord = (threatModel, destination, approvedAt) => ({
    approvedBy: "Human", approvedAt, forCommit: COMMIT, remote: REMOTE, destination, criticalProof: null, threatModel,
    criticalProofWaiver: { kind: "push", mode: "chat-attributed-unattested", source: "pipeline.user.yaml", reason: "gates.human_approval: chat (pipeline.user.yaml)" },
    humanApproval: { kind: "push", mode: "chat-attributed-unattested" },
  });
  const chatCall = (root, destination) => authorizeRecordedChatPush({
    projectDir: root, anchorDir: root, state: noPushState(), candidate: { commit: COMMIT, tree: TREE }, remote: REMOTE, destination,
  });

  check("I6-7 the chat lane resolves the record of the push's own destination as well", () => {
    const { root, threatModel } = repoFixture({ anchor: null });
    writeFileSync(join(root, "pipeline.user.yaml"), "schema: \"pipeline.user.v3\"\ngates:\n  human_approval: chat\n");
    writeFileSync(join(root, "project", "critical-human-proof.json"), `${JSON.stringify({
      schema: "pipeline.critical-human-proof-policy.v3", requiredKinds: ["push"], waivedKinds: [], trustAnchors: [],
    })}\n`);
    const git = (...args) => execFileSync("git", ["-C", root, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args], { stdio: ["ignore", "pipe", "pipe"] });
    git("add", "--", ".");
    git("commit", "--quiet", "-m", "fixture");
    store(root, chatRecord(threatModel, DEST_A, stamp(0)));
    store(root, chatRecord(threatModel, DEST_B, stamp(1)));
    assert.equal(chatCall(root, DEST_A).code, "PUSH-PROOF-WAIVED", "A was approved first and B second: A stays usable");
    assert.equal(chatCall(root, DEST_B).code, "PUSH-PROOF-WAIVED");
    assert.equal(chatCall(root, DEST_C).code, "PUSH-PROOF-BINDING-MISMATCH");
  });

  check("I6-8 the checkpoint-branch reader resolves the record of the push's own destination", () => {
    const key = keypair();
    const { root, threatModel } = repoFixture({ anchor: anchorFor(key) });
    store(root, { ...approvalRecord({ key, threatModel, destination: DEST_A }), approvedAt: stamp(0) });
    store(root, { ...approvalRecord({ key, threatModel, destination: DEST_B }), approvedAt: stamp(1) });
    const checkpoint = (destination) => checkCheckpointPushApproval({
      projectDir: root, state: noPushState(), candidate: { commit: COMMIT, tree: TREE }, remote: REMOTE, destination, now: NOW,
    });
    assert.equal(checkpoint(DEST_A).ok, true, JSON.stringify(checkpoint(DEST_A)));
    assert.equal(checkpoint(DEST_B).ok, true);
    assert.equal(checkpoint(DEST_C).code, "CHECKPOINT-APPROVAL-BINDING");
    assert.equal(checkpoint(DEST_A).proofSha256, approvalRecord({ key, threatModel, destination: DEST_A }).criticalProof.proofSha256, "the audited proof is A's own");
  });

  check("I6-9 the real guard-push hook reads the record of the push's own destination in the general (non-checkpoint) route", () => {
    const key = keypair();
    const { root, threatModel } = repoFixture({ anchor: anchorFor(key) });
    // The hook enforces only in an enrolled governance scope (same enrollment as guard-push-checkpoint-approval.test.mjs).
    const governance = createGovernanceScopeController({ hostStateRoot: join(root, ".git", "fixture-hoststate") });
    governance.observe({ rootDir: root });
    const enrollment = governance.planDecision({ rootDir: root, decision: "enroll", by: "disposable-guard-fixture" });
    assert.equal(governance.applyDecision(enrollment, { activate: true, planSha256: enrollment.planSha256 }).requiresEnforcement, true);
    mkdirSync(join(root, ".claude"), { recursive: true });
    writeFileSync(join(root, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\ngates:\n  push:\n    mode: blocking\n    type: human\n    approval: required\n");
    writeFileSync(join(root, ".claude", "pipeline-state.json"), JSON.stringify({ schema: "pipeline.state.v0", ...noPushState() }));
    const git = (...args) => execFileSync("git", ["-C", root, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    git("add", "--", ".");
    git("commit", "--quiet", "-m", "fixture");
    const candidate = { commit: git("rev-parse", "HEAD"), tree: git("rev-parse", "HEAD^{tree}") };
    const signed = (destination, seconds) => ({ ...approvalRecord({ key, threatModel, destination, candidate, remote: "origin", expiresAt: "2099-01-01T00:00:00.000Z" }), approvedAt: stamp(seconds) });
    store(root, signed(DEST_A, 0));
    store(root, signed(DEST_B, 1));
    const guard = (destination) => spawnSync(process.execPath, [fileURLToPath(new URL("../hooks/guard-push.mjs", import.meta.url))], {
      input: JSON.stringify({ tool_name: "Bash", tool_input: { command: `git push origin HEAD:${destination}` } }),
      encoding: "utf8", cwd: root, env: { ...process.env, CLAUDE_PROJECT_DIR: root }, timeout: 30000,
    }).stderr ?? "";
    const approvalComplaints = (stderr) => ["bound to a different remote or destination", "Push approval missing or stale", "not externally attested"].filter((needle) => stderr.includes(needle));
    const refusedA = guard(DEST_A);
    assert.ok(refusedA.includes("Push-Gate check failed"), "the hook is live: the missing Verify evidence is still reported");
    assert.deepEqual(approvalComplaints(refusedA), [], "A was approved first and B second: the hook finds A's record");
    assert.deepEqual(approvalComplaints(guard(DEST_B)), []);
    assert.deepEqual(approvalComplaints(guard(DEST_C)), ["bound to a different remote or destination", "not externally attested"], "a destination without a record of its own is still refused");
  });

  check("I6-10 the main-publication reader resolves the record of the push's own remote when two remotes were approved for main", () => {
    const key = keypair();
    const { root, threatModel } = repoFixture({ anchor: anchorFor(key) });
    const git = (...args) => execFileSync("git", ["-C", root, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    const stateRel = projectStateRelPath(root);
    mkdirSync(dirname(join(root, stateRel)), { recursive: true });
    writeFileSync(join(root, stateRel), JSON.stringify({ schema: "pipeline.state.v0", ...noPushState() }));
    git("add", "--", ".");
    git("commit", "--quiet", "-m", "fixture");
    const candidate = { commit: git("rev-parse", "HEAD"), tree: git("rev-parse", "HEAD^{tree}") };
    const signed = (remote, seconds) => ({ ...approvalRecord({ key, threatModel, destination: "refs/heads/main", candidate, remote, expiresAt: "2099-01-01T00:00:00.000Z" }), approvedAt: stamp(seconds) });
    store(root, signed("upstream", 0));
    store(root, signed("origin", 1));
    const before = process.env.CLAUDE_PROJECT_DIR;
    process.env.CLAUDE_PROJECT_DIR = root;
    try {
      const publish = (remote) => attestedMainPublication({ ok: true, projectDir: root, remote, destination: "refs/heads/main", source: "HEAD" });
      assert.equal(publish("upstream").code, "PUSH-PROOF-VERIFIED", "upstream was approved first and origin second: upstream stays usable");
      assert.equal(publish("origin").code, "PUSH-PROOF-VERIFIED");
      assert.equal(publish("elsewhere").authorized, false, "a remote without a record of its own is still refused");
    } finally {
      if (before === undefined) delete process.env.CLAUDE_PROJECT_DIR; else process.env.CLAUDE_PROJECT_DIR = before;
    }
  });

  // C70 X (T1 S2; AC-264, PRD and Spec unchanged): ONE signature taken at the acceptance stop over the accepted candidate A (subject v2: acceptance + followUp "close-own-paths.v1")
  // also authorizes the push of the close's own delivery commit H. Every case builds a real repository (A, then H), a real signature over {A, tree of A} and the private final-verification record.
  const MF = "demo-feature";
  const MERGED_EXPIRES = "2026-08-06T22:00:00.000Z"; // NOW + 10 h
  const mergedGit = (root, ...args) => execFileSync("git", ["-C", root, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const putFile = (root, path, text) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };
  const commitAll = (root, message) => { mergedGit(root, "add", "--", "."); mergedGit(root, "commit", "--quiet", "--allow-empty", "-m", message); return mergedGit(root, "rev-parse", "HEAD"); };
  const writeFinal = (root, oid, over = {}) => {
    const directory = join(root, ".git", "agent-pipeline", "publication-close", "L1", "evidence");
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, "final-verification.json"), JSON.stringify({ schema: "pipeline.close-final-verification.v1", candidateOid: oid, candidateTree: TREE, verifyStatus: "green", verifySha256: "1".repeat(64), securityStatus: "green", securitySha256: "2".repeat(64), ...over }));
  };
  function mergedRepo({ closePaths = { [`specs/${MF}/evidence/close.json`]: "{}\n" }, final = true } = {}) {
    const key = keypair();
    const { root, threatModel } = repoFixture({ anchor: anchorFor(key) });
    putFile(root, `specs/${MF}/spec.md`, "spec\n");
    putFile(root, `specs/${MF}/lifecycle.json`, JSON.stringify({ feature: { id: MF } }));
    putFile(root, `specs/${MF}/evidence/seed.json`, "{}\n");
    putFile(root, "src/app.mjs", "export const a = 1;\n");
    const A = commitAll(root, "candidate");
    const tree = mergedGit(root, "rev-parse", "HEAD^{tree}");
    for (const [path, text] of Object.entries(closePaths)) putFile(root, path, text);
    const H = commitAll(root, "close");
    const treeH = mergedGit(root, "rev-parse", "HEAD^{tree}");
    if (final) writeFinal(root, H);
    return { root, key, threatModel, A, tree, H, treeH };
  }
  /** The record the ceremony slice writes: forCommit A, deliveryTip H, the signed subject fields `acceptance` and `followUp`. */
  const mergedRecord = ({ key, threatModel, A, tree, H }, over = {}) => {
    const followUp = over.followUp ?? { rule: "close-own-paths.v1", featureId: MF, maxCommits: 3 };
    const acceptance = over.acceptance ?? { featureId: MF, openChecks: ["manual check"], startedNote: "started", criticDisposition: null, criteria: { specSha256: SPEC_SHA, ids: ["AC-264"] }, start: { path: "README.md", sha256: PLAN_SHA } };
    const signed = approvalRecord({ key, threatModel, candidate: { commit: A, tree }, expiresAt: over.expiresAt ?? MERGED_EXPIRES, remote: over.remote ?? REMOTE, destination: over.destination ?? DEST_MAIN, extraSubject: { acceptance: over.signedAcceptance ?? acceptance, followUp: over.signedFollowUp ?? followUp } });
    return { ...signed, acceptance, followUp, deliveryTip: over.deliveryTip ?? H };
  };
  const DEST_MAIN = "refs/heads/main";
  const mergedCall = (ctx, record, over = {}) => authorizeRecordedPush({ projectDir: ctx.root, state: stateFor(record), candidate: { commit: ctx.H, tree: ctx.treeH }, remote: REMOTE, destination: DEST_MAIN, now: NOW, ...over });
  const refusedWith = (result, followUpCode) => {
    assert.equal(result.authorized, false, JSON.stringify(result));
    assert.equal(result.code, "PUSH-PROOF-COMMIT-MISMATCH", JSON.stringify(result));
    assert.equal(result.followUp?.code, followUpCode, JSON.stringify(result));
    assert.equal(typeof result.followUp.reason, "string");
  };

  check("MG1 a push approval signed over the accepted candidate admits the close's own delivery commit", () => {
    const ctx = mergedRepo();
    const result = mergedCall(ctx, mergedRecord(ctx));
    assert.equal(result.authorized, true, JSON.stringify(result));
    assert.equal(result.code, "PUSH-PROOF-VERIFIED");
    assert.deepEqual(result.merged, { acceptedCommit: ctx.A, deliveryTip: ctx.H, featureId: MF });
  });

  check("MG2 any other approval keeps the exact-commit rule unchanged (no new key in the refusal)", () => {
    const ctx = mergedRepo();
    const plain = approvalRecord({ key: ctx.key, threatModel: ctx.threatModel, candidate: { commit: ctx.A, tree: ctx.tree }, expiresAt: MERGED_EXPIRES, destination: DEST_MAIN });
    assert.deepEqual(mergedCall(ctx, plain), { authorized: false, code: "PUSH-PROOF-COMMIT-MISMATCH" });
    const exact = approvalRecord({ key: ctx.key, threatModel: ctx.threatModel, candidate: { commit: ctx.H, tree: ctx.treeH }, expiresAt: MERGED_EXPIRES, destination: DEST_MAIN });
    const admitted = mergedCall(ctx, exact);
    assert.deepEqual(Object.keys(admitted).sort(), ["authorized", "code", "keyReference", "publicKeySha256"]);
  });

  check("MG3 a refusal of the predicate surfaces its typed code and falls back to the exact-commit rule", () => {
    const ctx = mergedRepo({ closePaths: { "src/app.mjs": "export const a = 2;\n" } });
    refusedWith(mergedCall(ctx, mergedRecord(ctx)), "ACCEPTED-FOLLOWUP-PATH-NOT-CLOSE-OWN");
    const tip = mergedRepo();
    refusedWith(mergedCall(tip, mergedRecord(tip, { deliveryTip: tip.A })), "ACCEPTED-FOLLOWUP-TIP-MISMATCH");
  });

  check("MG4 the signed fields are rebuilt, never believed: a followUp or acceptance that the signature does not cover is refused", () => {
    const ctx = mergedRepo();
    const unsigned = approvalRecord({ key: ctx.key, threatModel: ctx.threatModel, candidate: { commit: ctx.A, tree: ctx.tree }, expiresAt: MERGED_EXPIRES, destination: DEST_MAIN });
    const attached = { ...unsigned, followUp: { rule: "close-own-paths.v1", featureId: MF, maxCommits: 3 }, acceptance: { featureId: MF }, deliveryTip: ctx.H };
    assert.equal(mergedCall(ctx, attached).code, "PUSH-PROOF-SUBJECT-MISMATCH");
    const swapped = mergedRecord(ctx);
    assert.equal(mergedCall(ctx, { ...swapped, acceptance: { ...swapped.acceptance, openChecks: [] } }).code, "PUSH-PROOF-SUBJECT-MISMATCH");
    assert.equal(mergedCall(ctx, { ...swapped, followUp: { ...swapped.followUp, featureId: "other" } }).code, "PUSH-PROOF-COMMIT-MISMATCH", "a followUp feature that is not the acceptance feature is not the merged mode");
    assert.equal(mergedCall(ctx, { ...swapped, followUp: { ...swapped.followUp, maxCommits: 9 } }).followUp, undefined);
  });

  check("MG5 the expiry is fixed: longer than 12 hours from now is not the merged mode, an expired one is refused", () => {
    const ctx = mergedRepo();
    const long = mergedRecord(ctx, { expiresAt: "2026-08-07T06:00:00.000Z" });
    assert.deepEqual(mergedCall(ctx, long), { authorized: false, code: "PUSH-PROOF-COMMIT-MISMATCH" });
    assert.equal(mergedCall(ctx, mergedRecord(ctx), { now: "2026-08-07T00:00:00.000Z" }).code, "PUSH-PROOF-EXPIRED");
  });

  check("MG6 the final verification and the secret scan of the close must name a commit in A..H, otherwise the exact-commit rule applies", () => {
    const missing = mergedRepo({ final: false });
    refusedWith(mergedCall(missing, mergedRecord(missing)), "ACCEPTED-FOLLOWUP-FINAL-VERIFICATION");
    const outside = mergedRepo({ final: false });
    writeFinal(outside.root, outside.A);
    refusedWith(mergedCall(outside, mergedRecord(outside)), "ACCEPTED-FOLLOWUP-FINAL-VERIFICATION");
    const red = mergedRepo({ final: false });
    writeFinal(red.root, red.H, { securityStatus: "red" });
    refusedWith(mergedCall(red, mergedRecord(red)), "ACCEPTED-FOLLOWUP-FINAL-VERIFICATION");
  });

  check("MG7 the remote tip is observed: a second push after the delivery, or a remote that moved ahead, is refused", () => {
    const ctx = mergedRepo();
    const record = mergedRecord(ctx);
    mergedGit(ctx.root, "update-ref", "refs/remotes/upstream/main", ctx.A);
    assert.equal(mergedCall(ctx, record).authorized, true, "a remote tip at the accepted candidate is admitted");
    assert.equal(mergedCall(ctx, record, { remoteTip: null }).authorized, true);
    mergedGit(ctx.root, "update-ref", "refs/remotes/upstream/main", ctx.H);
    refusedWith(mergedCall(ctx, record), "ACCEPTED-FOLLOWUP-REMOTE-NOT-ANCESTOR");
    mergedGit(ctx.root, "update-ref", "-d", "refs/remotes/upstream/main");
    refusedWith(mergedCall(ctx, record, { remoteTip: ctx.H }), "ACCEPTED-FOLLOWUP-REMOTE-NOT-ANCESTOR");
  });

  check("MG8 chat mode (a waived push) stays exact-commit; an unreadable repository falls back to the exact-commit rule", () => {
    const ctx = mergedRepo();
    const record = mergedRecord(ctx);
    assert.equal(mergedCall(ctx, record).authorized, true);
    const policyPath = join(ctx.root, "project", "critical-human-proof.json");
    const policy = JSON.parse(readFileSync(policyPath, "utf8"));
    writeFileSync(policyPath, `${JSON.stringify({ schema: "pipeline.critical-human-proof-policy.v3", requiredKinds: ["push", "deploy", "publication"], waivedKinds: [{ kind: "push", reason: "operator decision recorded for this fixture" }], trustAnchors: policy.trustAnchor === undefined ? [] : [policy.trustAnchor] }, null, 2)}\n`);
    assert.deepEqual(mergedCall(ctx, record), { authorized: false, code: "PUSH-PROOF-COMMIT-MISMATCH" });
    const lost = mergedRepo();
    const lostRecord = mergedRecord(lost);
    rmSync(join(lost.root, ".git"), { recursive: true, force: true });
    assert.deepEqual(mergedCall(lost, lostRecord), { authorized: false, code: "PUSH-PROOF-COMMIT-MISMATCH" });
  });

  check("MG9 the acceptance record at H is admitted only when it names A and the signed intent", () => {
    const ctx = mergedRepo({ closePaths: {} });
    const record = mergedRecord(ctx);
    const intent = record.criticalProof.intentSha256;
    const recordText = (intentSha256) => applyAcceptanceSection(undefined, renderAcceptanceSection({ candidate: ctx.A, answer: "yes, I accept", openChecks: ["manual check"], basis: "signature", authority: { keyReference: "po-key-1", intentSha256, proofSha256: "8".repeat(64) }, criticDisposition: null }));
    const path = `specs/${MF}/evidence/human-acceptance.md`;
    putFile(ctx.root, path, recordText(intent));
    const H2 = commitAll(ctx.root, "close with acceptance record");
    const tree2 = mergedGit(ctx.root, "rev-parse", "HEAD^{tree}");
    writeFinal(ctx.root, H2);
    const withTip = { ...record, deliveryTip: H2 };
    const result = mergedCall(ctx, withTip, { candidate: { commit: H2, tree: tree2 } });
    assert.equal(result.authorized, true, JSON.stringify(result));
    const other = mergedRepo({ closePaths: {} });
    const otherRecord = mergedRecord(other);
    putFile(other.root, path, applyAcceptanceSection(undefined, renderAcceptanceSection({ candidate: other.A, answer: "yes, I accept", openChecks: ["manual check"], basis: "signature", authority: { keyReference: "po-key-1", intentSha256: "7".repeat(64), proofSha256: "8".repeat(64) }, criticDisposition: null })));
    const H3 = commitAll(other.root, "close with another intent");
    writeFinal(other.root, H3);
    refusedWith(mergedCall(other, { ...otherRecord, deliveryTip: H3 }, { candidate: { commit: H3, tree: mergedGit(other.root, "rev-parse", "HEAD^{tree}") } }), "ACCEPTED-FOLLOWUP-ACCEPTANCE-RECORD-INTENT-MISMATCH");
  });

  check("MG10 the main-publication reader (guard-push part 1) admits the delivery commit and names the refused rule", () => {
    const ctx = mergedRepo();
    const expiresAt = new Date(Date.now() + 36e5).toISOString();
    const stateRel = projectStateRelPath(ctx.root);
    putFile(ctx.root, stateRel, JSON.stringify({ schema: "pipeline.state.v0", ...noPushState() }));
    store(ctx.root, { ...mergedRecord(ctx, { expiresAt, remote: "upstream" }), approvedAt: stamp(0) });
    const before = process.env.CLAUDE_PROJECT_DIR;
    process.env.CLAUDE_PROJECT_DIR = ctx.root;
    try {
      const publish = () => attestedMainPublication({ ok: true, projectDir: ctx.root, remote: "upstream", destination: DEST_MAIN, source: "HEAD" });
      assert.equal(publish().code, "PUSH-PROOF-VERIFIED", JSON.stringify(publish()));
      putFile(ctx.root, "src/app.mjs", "export const a = 3;\n");
      commitAll(ctx.root, "source change after the close");
      const refused = publish();
      assert.equal(refused.authorized, false);
      assert.match(refused.code, /^PUSH-PROOF-COMMIT-MISMATCH; ACCEPTED-FOLLOWUP-[A-Z-]+: .*exact-commit rule applies/u, refused.code);
    } finally {
      if (before === undefined) delete process.env.CLAUDE_PROJECT_DIR; else process.env.CLAUDE_PROJECT_DIR = before;
    }
  });

  check("MG12 the real push guard (part 3) admits the delivery commit under the merged approval and names the refused rule", () => {
    const ctx = mergedRepo();
    const { root } = ctx;
    const governance = createGovernanceScopeController({ hostStateRoot: join(root, ".git", "fixture-hoststate") });
    governance.observe({ rootDir: root });
    const enrollment = governance.planDecision({ rootDir: root, decision: "enroll", by: "disposable-guard-fixture" });
    assert.equal(governance.applyDecision(enrollment, { activate: true, planSha256: enrollment.planSha256 }).requiresEnforcement, true);
    putFile(root, ".claude/pipeline.yaml", "schema: pipeline.manifest.v0\ngates:\n  push:\n    mode: blocking\n    type: human\n    approval: required\n");
    putFile(root, ".claude/pipeline-state.json", JSON.stringify({ schema: "pipeline.state.v0", ...noPushState() }));
    store(root, { ...mergedRecord(ctx, { expiresAt: new Date(Date.now() + 36e5).toISOString(), remote: "origin", destination: DEST_A }), approvedAt: stamp(0) });
    const guard = (destination) => spawnSync(process.execPath, [fileURLToPath(new URL("../hooks/guard-push.mjs", import.meta.url))], {
      input: JSON.stringify({ tool_name: "Bash", tool_input: { command: `git push origin HEAD:${destination}` } }),
      encoding: "utf8", cwd: root, env: { ...process.env, CLAUDE_PROJECT_DIR: root }, timeout: 30000,
    }).stderr ?? "";
    const complaints = (stderr) => ["bound to a different remote or destination", "Push approval missing or stale", "not externally attested"].filter((needle) => stderr.includes(needle));
    const admitted = guard(DEST_A);
    assert.ok(admitted.includes("Push-Gate check failed"), "the guard is live: the missing Verify evidence is still reported");
    assert.deepEqual(complaints(admitted), [], admitted);
    assert.deepEqual(complaints(guard(DEST_B)), ["bound to a different remote or destination", "not externally attested"], "another destination keeps the exact-commit refusals");
    putFile(root, "src/app.mjs", "export const a = 4;\n");
    commitAll(root, "source change after the close");
    const refused = guard(DEST_A);
    assert.ok(refused.includes("not externally attested") && /ACCEPTED-FOLLOWUP-[A-Z-]+: .*exact-commit rule applies/u.test(refused), refused);
  });

  check("MG12b (C91-G3) greenfield manifest without gates.push.approval treats push approval as required and admits merged delivery tip", () => {
    const ctx = mergedRepo();
    const { root } = ctx;
    const governance = createGovernanceScopeController({ hostStateRoot: join(root, ".git", "fixture-hoststate") });
    governance.observe({ rootDir: root });
    const enrollment = governance.planDecision({ rootDir: root, decision: "enroll", by: "disposable-guard-fixture" });
    assert.equal(governance.applyDecision(enrollment, { activate: true, planSha256: enrollment.planSha256 }).requiresEnforcement, true);
    // Exact greenfield manifest shape: gates.push has mode: blocking, type: human and omits approval (defaults to required).
    putFile(root, "project/pipeline.yaml", "schema: pipeline.manifest.v0\ngates:\n  push:\n    mode: blocking\n    type: human\n");
    putFile(root, "project/pipeline-state.json", JSON.stringify({ schema: "pipeline.state.v0", ...noPushState() }));
    store(root, { ...mergedRecord(ctx, { expiresAt: new Date(Date.now() + 36e5).toISOString(), remote: "origin", destination: DEST_A }), approvedAt: stamp(0) });
    const guard = (destination) => spawnSync(process.execPath, [fileURLToPath(new URL("../hooks/guard-push.mjs", import.meta.url))], {
      input: JSON.stringify({ tool_name: "Bash", tool_input: { command: `git push origin HEAD:${destination}` } }),
      encoding: "utf8", cwd: root, env: { ...process.env, CLAUDE_PROJECT_DIR: root }, timeout: 30000,
    }).stderr ?? "";
    const complaints = (stderr) => ["bound to a different remote or destination", "Push approval missing or stale", "not externally attested"].filter((needle) => stderr.includes(needle));
    const admitted = guard(DEST_A);
    assert.ok(admitted.includes("Push-Gate check failed"), admitted);
    assert.deepEqual(complaints(admitted), [], `greenfield merged-feature push must not raise stale approval: ${admitted}`);
    assert.deepEqual(complaints(guard(DEST_B)), ["bound to a different remote or destination", "not externally attested"], "wrong destination stays refused");
    putFile(root, "src/app.mjs", "export const a = 4;\n");
    commitAll(root, "source change after the close");
    const refused = guard(DEST_A);
    assert.ok(refused.includes("not externally attested") && /ACCEPTED-FOLLOWUP-[A-Z-]+: .*exact-commit rule applies/u.test(refused), refused);
  });

  check("MG11 the evidence-only follow-up after the delivery push accepts a parent that is the recorded delivery tip", () => {
    const ctx = mergedRepo();
    const bundle = `audit-bundles/${MF}/${ctx.A}`;
    // The bundle of the accepted candidate lives in the delivery commit's tree; the proofs commit adds only the list of one bundle.
    putFile(ctx.root, `${bundle}/manifest.json`, JSON.stringify({ bundleId: MF, candidate: { commit: ctx.A, tree: ctx.tree } }));
    const tip = commitAll(ctx.root, "delivery tip with the bundle");
    const merged = { ...mergedRecord(ctx, { remote: "origin", deliveryTip: tip }), approvedAt: stamp(1) };
    store(ctx.root, merged);
    mergedGit(ctx.root, "update-ref", "refs/remotes/origin/main", tip);
    putFile(ctx.root, `${bundle}/proofs/follow-up.json`, JSON.stringify({ schema: "pipeline.audit-bundle-followup.v1", candidate: { commit: ctx.A }, approvedCommit: tip, proofs: [], attributions: [{ kind: "push", mode: "signature", approvedAt: null }] }));
    commitAll(ctx.root, "audit proofs");
    const head = mergedGit(ctx.root, "rev-parse", "HEAD");
    const result = authorizeAuditProofFollowUp({ projectDir: ctx.root, anchorDir: ctx.root, commit: head, remote: "origin", destination: DEST_MAIN });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.approvedCommit, tip);
    mergedGit(ctx.root, "update-ref", "refs/remotes/origin/main", ctx.H);
    assert.equal(authorizeAuditProofFollowUp({ projectDir: ctx.root, anchorDir: ctx.root, commit: head, remote: "origin", destination: DEST_MAIN }).code, "AUDIT-FOLLOWUP-PARENT-NOT-PUBLISHED");
  });

  check("MG13 (C102-W1) merged acceptance+push authorizes mini close delivery tip carrying README.md without manifest.json", () => {
    for (const disposition of ["skipped-mini-low-risk", "waived-by-po-mini"]) {
      const ctx = mergedRepo({ closePaths: {} });
      const readmePath = `audit-bundles/${MF}/${ctx.A}/README.md`;
      putFile(ctx.root, readmePath, [
        `# Mini Close Summary: ${MF}`,
        "",
        `- Feature ID: \`${MF}\``,
        "- Profile: `mini`",
        `- Candidate commit: \`${ctx.A}\``,
        `- Critic disposition: \`${disposition}\``,
        "",
      ].join("\n"));
      const tip = commitAll(ctx.root, "mini close without manifest");
      const tipTree = mergedGit(ctx.root, "rev-parse", "HEAD^{tree}");
      writeFinal(ctx.root, tip);
      const record = mergedRecord(ctx, { deliveryTip: tip });
      const res = mergedCall(ctx, record, { candidate: { commit: tip, tree: tipTree } });
      assert.equal(res.authorized, true, JSON.stringify(res));
      assert.equal(res.code, "PUSH-PROOF-VERIFIED");
    }
    const extraCtx = mergedRepo({ closePaths: {} });
    putFile(extraCtx.root, `audit-bundles/${MF}/${extraCtx.A}/README.md`, `# Mini Close Summary: ${MF}\n- Feature ID: \`${MF}\`\n- Profile: \`mini\`\n- Candidate commit: \`${extraCtx.A}\`\n- Critic disposition: \`skipped-mini-low-risk\`\n`);
    putFile(extraCtx.root, `audit-bundles/${MF}/${extraCtx.A}/extra.json`, "{}\n");
    const extraTip = commitAll(extraCtx.root, "mini close with unapproved extra file");
    const extraTree = mergedGit(extraCtx.root, "rev-parse", "HEAD^{tree}");
    writeFinal(extraCtx.root, extraTip);
    refusedWith(mergedCall(extraCtx, mergedRecord(extraCtx, { deliveryTip: extraTip }), { candidate: { commit: extraTip, tree: extraTree } }), "ACCEPTED-FOLLOWUP-BUNDLE-NOT-ACCEPTED-CANDIDATE");
  });

  process.stdout.write(`\n${checks}/${checks} critical-action authorization checks passed\n`);
} finally {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
}
