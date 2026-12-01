// SPDX-License-Identifier: SUL-1.0
/**
 * Unit tests for the raw-push authorization decision (ADR-0056 §6): the release route and residual-finding acceptance (DPA, RA).
 *
 * Every case builds a REAL Ed25519 keypair and a real signature, because the whole
 * point of this module is that a recorded approval is not believed — it is verified.
 * A test that stubbed the crypto would prove nothing about the property being claimed.
 * C74 W8: one of three topic files split from the former critical-action-authorization.test.mjs;
 * shared fixtures live in critical-action-authorization.fixtures.mjs.
 */
import assert from "node:assert/strict";
import { createHash, sign } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { criticalActionSha256, criticalActionSubjectSha256 } from "./critical-action-approval-request.mjs";
import { createPoApprovalIntent } from "./po-approval-proof.mjs";
import { authorizeRecordedChatResidualAcceptance, authorizeRecordedDeploy, authorizeRecordedResidualAcceptance, authorizeRecordedResidualAcceptanceByMode } from "./critical-action-authorization.mjs";
import { roots, COMMIT, TREE, PLAN_SHA, SPEC_SHA, NOW, EXPIRES, keypair, fixture, machinePlaneFixture, approvalRecord, stateFor, call, RA_FINDINGS, raRecord, raState, raCall, raChatRoot, raChatRecord, raSigRoot } from "./critical-action-authorization.fixtures.mjs";

let checks = 0;
const check = (label, fn) => { fn(); checks += 1; process.stdout.write(`ok ${label}\n`); };

try {
  // ---- the release route ------------------------------------------------------------
  //
  // Same property, different signed subject. These exist because hardening only the push
  // would have left `checkDeployApprovals` matching on artifact/environment alone, which
  // did not read the recorded proof at all.

  const ARTIFACT = "v1.2.3";
  const ENVIRONMENT = "production";

  /** The chain approve-deploy writes: subject {artifact, environment} -> action -> proof. */
  function deployRecord({ key, candidate = { commit: COMMIT, tree: TREE }, artifact = ARTIFACT, environment = ENVIRONMENT,
    expiresAt = EXPIRES, keyReference = "po-key-1", featureId = "demo-feature",
    planSha256 = PLAN_SHA, specSha256 = SPEC_SHA } = {}) {
    const action = {
      kind: "deploy",
      subjectSha256: criticalActionSubjectSha256({ kind: "deploy", candidate, subject: { artifact, environment } }),
      expiresAt,
    };
    const intent = createPoApprovalIntent({
      kind: "critical-action", featureId, planSha256, specSha256, candidate,
      policyRevision: "critical-human-proof-v1", subjectSha256: criticalActionSha256(action), decision: "approved",
    });
    const proof = {
      schema: "pipeline.po-approval-proof.v1",
      intentSha256: intent.sha256,
      keyReference,
      publicKey: key.publicPem,
      signatureBase64: sign(null, Buffer.from(intent.sha256, "utf8"), key.privateKey).toString("base64"),
    };
    const canonical = (value) => Array.isArray(value)
      ? `[${value.map(canonical).join(",")}]`
      : value !== null && typeof value === "object"
        ? `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(",")}}`
        : JSON.stringify(value);
    return {
      forArtifact: artifact, forEnvironment: environment, approvedBy: "Human", approvedAt: NOW,
      criticalProof: {
        proofSha256: createHash("sha256").update(canonical(proof)).digest("hex"),
        intentSha256: intent.sha256, action, proof,
      },
    };
  }

  const deployState = (entries) => ({
    activeFeature: { id: "demo-feature" },
    planApproval: { poGateAuthority: { planSha256: PLAN_SHA, specSha256: SPEC_SHA } },
    deployApprovals: entries,
  });

  const callDeploy = (root, state, overrides = {}) => authorizeRecordedDeploy({
    projectDir: root, state, candidate: { commit: COMMIT, tree: TREE },
    artifact: ARTIFACT, environment: ENVIRONMENT, now: NOW, ...overrides,
  });

  // DPA1 -- the happy path on the release route.
  check("DPA1 a verifying deploy proof authorizes the deploy-triggering push", () => {
    const key = keypair();
    const { root } = fixture({ anchor: { keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 } });
    const result = callDeploy(root, deployState([deployRecord({ key })]));
    assert.equal(result.code, "DEPLOY-PROOF-VERIFIED");
    assert.equal(result.authorized, true);
  });

  // DPA2 -- the gap this closes: the OLD check accepted exactly this record, because it
  // matched on artifact/environment/!usedAt and never looked at the proof.
  check("DPA2 an approval entry carrying no proof at all is refused", () => {
    const key = keypair();
    const { root } = fixture({ anchor: { keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 } });
    const entry = deployRecord({ key });
    delete entry.criticalProof;
    assert.equal(callDeploy(root, deployState([entry])).code, "DEPLOY-PROOF-RECORD-INCOMPLETE");
  });

  // DPA3 -- an approval for one environment must not authorize another.
  check("DPA3 an approval for a different environment is refused", () => {
    const key = keypair();
    const { root } = fixture({ anchor: { keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 } });
    const entry = deployRecord({ key, environment: "staging" });
    entry.forEnvironment = ENVIRONMENT; // the lie the tuple match alone could not see
    assert.equal(callDeploy(root, deployState([entry])).code, "DEPLOY-PROOF-SUBJECT-MISMATCH");
  });

  // DPA4 -- same for the artifact.
  check("DPA4 an approval for a different artifact is refused", () => {
    const key = keypair();
    const { root } = fixture({ anchor: { keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 } });
    const entry = deployRecord({ key, artifact: "v9.9.9" });
    entry.forArtifact = ARTIFACT;
    assert.equal(callDeploy(root, deployState([entry])).code, "DEPLOY-PROOF-SUBJECT-MISMATCH");
  });

  // DPA5 -- the declared workflow tightening: the signed intent covers the candidate, so
  // an approval no longer survives arbitrary later commits.
  check("DPA5 an approval signed for another candidate does not carry to this one", () => {
    const key = keypair();
    const { root } = fixture({ anchor: { keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 } });
    const entry = deployRecord({ key, candidate: { commit: "e".repeat(40), tree: TREE } });
    assert.equal(callDeploy(root, deployState([entry])).code, "DEPLOY-PROOF-SUBJECT-MISMATCH");
  });

  // DPA6 -- a foreign key on the release route, mirroring PPA3.
  check("DPA6 a valid signature from an unanchored key is refused", () => {
    const operator = keypair();
    const attacker = keypair();
    const { root } = fixture({ anchor: { keyReference: "po-key-1", publicKeySha256: operator.publicKeySha256 } });
    assert.equal(callDeploy(root, deployState([deployRecord({ key: attacker })])).code, "DEPLOY-PROOF-TRUST-MISMATCH");
  });

  // DPA7 -- consume-deploy's single-use mark is this route's replay control, and it must
  // still hold once the proof is verified rather than being bypassed by it.
  check("DPA7 an already-used approval is not reusable", () => {
    const key = keypair();
    const { root } = fixture({ anchor: { keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 } });
    const entry = deployRecord({ key });
    entry.usedAt = NOW;
    assert.equal(callDeploy(root, deployState([entry])).code, "DEPLOY-PROOF-RECORD-INCOMPLETE");
  });

  // DPA8 -- the writer appends, so several unused entries for one tuple are ordinary. A
  // stale one must not mask a valid one.
  check("DPA8 a stale entry does not mask a valid one for the same tuple", () => {
    const key = keypair();
    const { root } = fixture({ anchor: { keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 } });
    const stale = deployRecord({ key, candidate: { commit: "e".repeat(40), tree: TREE } });
    assert.equal(callDeploy(root, deployState([stale, deployRecord({ key })])).code, "DEPLOY-PROOF-VERIFIED");
  });

  // DPA9 -- expiry applies here too.
  check("DPA9 an expired deploy proof is refused", () => {
    const key = keypair();
    const { root } = fixture({ anchor: { keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 } });
    assert.equal(callDeploy(root, deployState([deployRecord({ key })]), { now: "2026-08-08T00:00:00.000Z" }).code, "DEPLOY-PROOF-EXPIRED");
  });

  // DPA10 -- NARROWED, mirroring PPA2 on the release route: no anchor at all no longer
  // means "any verifying deploy proof authorizes and pins" -- only a key resolving to this
  // machine's own registered operator key does.
  check("DPA10 a first deploy signed by a key with no local-machine provenance is refused, not pinned", () => {
    const key = keypair();
    const { root } = fixture({ anchor: null });
    const result = callDeploy(root, deployState([deployRecord({ key })]));
    assert.equal(result.authorized, false);
    assert.equal(result.code, "DEPLOY-PROOF-TRUST-ANCHOR-MISSING");
    const written = JSON.parse(readFileSync(join(root, "project", "critical-human-proof.json"), "utf8"));
    assert.equal(written.schema, "pipeline.critical-human-proof-policy.v1", "an unauthorized signer must never be written back as a trust anchor");
  });

  // DPA10B -- the real happy path, mirroring PPA2B on the release route: the machine's own
  // resolvable operator key still authorizes and pins a first deploy.
  check("DPA10B a first deploy signed by the machine's own resolvable operator key authorizes and pins it", () => {
    const key = keypair();
    const { root } = fixture({ anchor: null });
    const machinePlaneDeps = machinePlaneFixture(key);
    const result = callDeploy(root, deployState([deployRecord({ key })]), { machinePlaneDeps });
    assert.equal(result.code, "DEPLOY-PROOF-VERIFIED");
    assert.equal(result.authorized, true);
    const written = JSON.parse(readFileSync(join(root, "project", "critical-human-proof.json"), "utf8"));
    assert.equal(written.schema, "pipeline.critical-human-proof-policy.v3");
    assert.deepEqual(written.trustAnchors, [{ keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 }]);
  });

  // DPA10A -- the pin restricts here too: a second, different key is refused once the
  // first deploy call has recorded one.
  check("DPA10A trust-on-first-use pins on the deploy route: a second call under a different key is refused after the first pins", () => {
    const first = keypair();
    const second = keypair();
    const { root } = fixture({ anchor: null });
    const machinePlaneDeps = machinePlaneFixture(first);
    const firstResult = callDeploy(root, deployState([deployRecord({ key: first })]), { machinePlaneDeps });
    assert.equal(firstResult.authorized, true);
    const secondResult = callDeploy(root, deployState([deployRecord({ key: second })]), { machinePlaneDeps });
    assert.equal(secondResult.authorized, false);
    assert.equal(secondResult.code, "DEPLOY-PROOF-TRUST-MISMATCH");
  });

  // DPA11 -- a push proof must not be spendable as a deploy proof.
  check("DPA11 a proof of another kind is refused", () => {
    const key = keypair();
    const { root, threatModel } = fixture({ anchor: { keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 } });
    const pushed = approvalRecord({ key, threatModel });
    const entry = { forArtifact: ARTIFACT, forEnvironment: ENVIRONMENT, criticalProof: pushed.criticalProof };
    assert.equal(callDeploy(root, deployState([entry])).code, "DEPLOY-PROOF-KIND");
  });

  // DPA12 -- the two routes share one policy file: a key pinned by a push authorization
  // also governs the deploy route, so a different key is refused there too. This is the
  // design decision that trust-on-first-use is one shared mechanism, not a per-kind one.
  // The provenance gate only matters for the FIRST (anchor-less) call that does the
  // pinning; once pinned, membership governs regardless of the attacker key's provenance.
  check("DPA12 a key pinned by the push route also governs the deploy route (shared policy file)", () => {
    const pushed = keypair();
    const attacker = keypair();
    const { root, threatModel } = fixture({ anchor: null });
    const machinePlaneDeps = machinePlaneFixture(pushed);
    const pushResult = call(root, stateFor(approvalRecord({ key: pushed, threatModel })), { machinePlaneDeps });
    assert.equal(pushResult.authorized, true);
    const deployResult = callDeploy(root, deployState([deployRecord({ key: attacker })]));
    assert.equal(deployResult.authorized, false);
    assert.equal(deployResult.code, "DEPLOY-PROOF-TRUST-MISMATCH");
  });



  check("RA1 signature mode: an exact binding with a verifying proof authorizes the acceptance", () => {
    const key = keypair();
    const { root } = fixture({ anchor: { keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 } });
    const result = raCall(authorizeRecordedResidualAcceptance, root, raState(raRecord({ key })));
    assert.equal(result.authorized, true);
    assert.equal(result.code, "RESIDUAL-PROOF-VERIFIED");
    assert.equal(result.mode, "signature");
  });

  check("RA2 signature mode: another commit, tree, receipt or a finding list differing by one id is refused", () => {
    const key = keypair();
    const { root } = fixture({ anchor: { keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 } });
    const state = raState(raRecord({ key }));
    for (const overrides of [
      { candidate: { commit: "c".repeat(40), tree: TREE } },
      { candidate: { commit: COMMIT, tree: "d".repeat(40) } },
      { criticReceiptSha256: "f".repeat(64) },
      { findings: [RA_FINDINGS[0], { id: "3".repeat(64), severity: "minor" }] },
      { findings: [RA_FINDINGS[0]] },
    ]) {
      const result = raCall(authorizeRecordedResidualAcceptance, root, state, overrides);
      assert.equal(result.authorized, false, JSON.stringify(overrides));
    }
  });

  check("RA3 signature mode: a tampered or missing proof is refused", () => {
    const key = keypair();
    const other = keypair();
    const { root } = fixture({ anchor: { keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 } });
    assert.equal(raCall(authorizeRecordedResidualAcceptance, root, raState(raRecord({ key, signWith: other.privateKey }))).authorized, false);
    const tampered = raRecord({ key });
    tampered.criticalProof.proof.signatureBase64 = Buffer.from("x".repeat(64)).toString("base64");
    assert.equal(raCall(authorizeRecordedResidualAcceptance, root, raState(tampered)).authorized, false);
    const missing = raRecord({ key });
    delete missing.criticalProof;
    assert.equal(raCall(authorizeRecordedResidualAcceptance, root, { ...raState(raRecord({ key })), residualAcceptance: { lastAccepted: missing } }).authorized, false);
    const unconsumed = raState(raRecord({ key }));
    unconsumed.criticalProofConsumption = [];
    assert.equal(raCall(authorizeRecordedResidualAcceptance, root, unconsumed).code, "RESIDUAL-PROOF-NOT-CONSUMED");
  });

  check("RA4 a major or blocker severity is refused at authorization time in both modes", () => {
    const key = keypair();
    const { root } = fixture({ anchor: { keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 } });
    for (const severity of ["major", "blocker"]) {
      const findings = [RA_FINDINGS[0], { id: "2".repeat(64), severity }];
      const result = raCall(authorizeRecordedResidualAcceptance, root, raState(raRecord({ key, findings })), { findings });
      assert.equal(result.authorized, false);
      assert.equal(result.code, "RESIDUAL-PROOF-SEVERITY");
      const chatRoot = raChatRoot();
      const chat = raCall(authorizeRecordedChatResidualAcceptance, chatRoot, raState(raChatRecord({ findings })), { findings });
      assert.equal(chat.authorized, false);
      assert.equal(chat.code, "RESIDUAL-PROOF-SEVERITY");
    }
  });

  check("RA5 chat mode follows gates.push_approval alone: authorized with no per-kind project configuration", () => {
    const root = raChatRoot("chat");
    const result = raCall(authorizeRecordedChatResidualAcceptance, root, raState(raChatRecord()));
    assert.equal(result.authorized, true);
    assert.equal(result.code, "RESIDUAL-PROOF-WAIVED");
    assert.equal(result.mode, "chat-attributed-unattested");
    const byMode = raCall(authorizeRecordedResidualAcceptanceByMode, root, raState(raChatRecord()));
    assert.equal(byMode.authorized, true);
    assert.equal(byMode.mode, "chat-attributed-unattested");
  });

  check("RA6 chat mode: another commit, tree, receipt or finding list, or a missing attribution, is refused", () => {
    const root = raChatRoot("chat");
    const state = raState(raChatRecord());
    for (const overrides of [
      { candidate: { commit: "c".repeat(40), tree: TREE } },
      { candidate: { commit: COMMIT, tree: "d".repeat(40) } },
      { criticReceiptSha256: "f".repeat(64) },
      { findings: [RA_FINDINGS[0], { id: "3".repeat(64), severity: "minor" }] },
    ]) {
      assert.equal(raCall(authorizeRecordedChatResidualAcceptance, root, state, overrides).authorized, false, JSON.stringify(overrides));
    }
    assert.equal(raCall(authorizeRecordedChatResidualAcceptance, root, raState(raChatRecord({ humanApproval: undefined }))).authorized, false);
  });

  check("RA7 signature configuration never authorizes through the chat route; chat configuration needs no proof", () => {
    const sigRoot = raChatRoot("signature");
    const chat = raCall(authorizeRecordedChatResidualAcceptance, sigRoot, raState(raChatRecord()));
    assert.equal(chat.authorized, false);
    assert.equal(raCall(authorizeRecordedResidualAcceptanceByMode, sigRoot, raState(raChatRecord())).authorized, false);
  });

  // D227 / N45: a MAJOR finding is acceptable only when the signed acceptance names the reason class
  // uncorrectable-past-authorship; a blocker is never acceptable; a minor-only list never carries a class.
  const RA_CLASS = "uncorrectable-past-authorship";
  const RA_MAJOR = [RA_FINDINGS[0], { id: "2".repeat(64), severity: "major" }];
  const RA_BLOCKER = [RA_FINDINGS[0], { id: "2".repeat(64), severity: "blocker" }];


  check("RA9 signature mode: a major list accepted with the signed reason class verifies; the minor-only subject carries no class key", () => {
    const { key, root } = raSigRoot();
    const ok = raCall(authorizeRecordedResidualAcceptance, root, raState(raRecord({ key, findings: RA_MAJOR, reasonClass: RA_CLASS })), { findings: RA_MAJOR });
    assert.equal(ok.authorized, true, JSON.stringify(ok));
    assert.equal(ok.code, "RESIDUAL-PROOF-VERIFIED");
    // The same major list with the input class given explicitly verifies as well (both sides agree).
    assert.equal(raCall(authorizeRecordedResidualAcceptance, root, raState(raRecord({ key, findings: RA_MAJOR, reasonClass: RA_CLASS })),
      { findings: RA_MAJOR, reasonClass: RA_CLASS }).authorized, true);
    // A minor-only list signed without any class key still verifies byte for byte as before.
    assert.equal(raCall(authorizeRecordedResidualAcceptance, root, raState(raRecord({ key }))).code, "RESIDUAL-PROOF-VERIFIED");
  });

  check("RA10 signature mode: the class binds both ways and a blocker or misplaced class is refused with typed codes", () => {
    const { key, root } = raSigRoot();
    const run = (record, overrides = {}) => raCall(authorizeRecordedResidualAcceptance, root, raState(record), { findings: RA_MAJOR, ...overrides });
    // a major without the class: SEVERITY (record has no class, proof signed without it)
    const noClass = run(raRecord({ key, findings: RA_MAJOR }));
    assert.equal(noClass.authorized, false);
    assert.equal(noClass.code, "RESIDUAL-PROOF-SEVERITY");
    // proof signed WITH the class, but the record lost it: SEVERITY, never a pass
    assert.equal(run(raRecord({ key, findings: RA_MAJOR, signedClass: RA_CLASS, recordClass: undefined })).code, "RESIDUAL-PROOF-SEVERITY");
    // record carries the class but the proof was signed WITHOUT it: the subject differs, the proof does not verify
    const unsigned = run(raRecord({ key, findings: RA_MAJOR, signedClass: undefined, recordClass: RA_CLASS }));
    assert.equal(unsigned.authorized, false);
    assert.notEqual(unsigned.code, "RESIDUAL-PROOF-VERIFIED");
    assert.notEqual(unsigned.code, "RESIDUAL-PROOF-SEVERITY");
    // proof signed with the class, record or caller names another class: CLASS
    assert.equal(run(raRecord({ key, findings: RA_MAJOR, signedClass: RA_CLASS, recordClass: "other-class" })).code, "RESIDUAL-PROOF-CLASS");
    assert.equal(run(raRecord({ key, findings: RA_MAJOR, reasonClass: RA_CLASS }), { reasonClass: "other-class" }).code, "RESIDUAL-PROOF-CLASS");
    assert.equal(run(raRecord({ key, findings: RA_MAJOR, reasonClass: "other-class" })).code, "RESIDUAL-PROOF-CLASS");
    // a blocker is refused with or without the class
    for (const record of [raRecord({ key, findings: RA_BLOCKER, reasonClass: RA_CLASS }), raRecord({ key, findings: RA_BLOCKER })]) {
      const blocker = run(record, { findings: RA_BLOCKER });
      assert.equal(blocker.authorized, false);
      assert.equal(blocker.code, "RESIDUAL-PROOF-SEVERITY");
    }
    // a class on a minor-only list is a misplaced class: CLASS
    assert.equal(raCall(authorizeRecordedResidualAcceptance, root, raState(raRecord({ key, reasonClass: RA_CLASS }))).code, "RESIDUAL-PROOF-CLASS");
    assert.equal(raCall(authorizeRecordedResidualAcceptance, root, raState(raRecord({ key })), { reasonClass: RA_CLASS }).code, "RESIDUAL-PROOF-CLASS");
  });

  check("RA11 chat mode: the same class rules hold on the chat route", () => {
    const chatRoot = raChatRoot("chat");
    const chat = (record, overrides = {}) => raCall(authorizeRecordedChatResidualAcceptance, chatRoot, raState(record), overrides);
    const ok = chat(raChatRecord({ findings: RA_MAJOR, reasonClass: RA_CLASS }), { findings: RA_MAJOR });
    assert.equal(ok.authorized, true, JSON.stringify(ok));
    assert.equal(ok.code, "RESIDUAL-PROOF-WAIVED");
    assert.equal(chat(raChatRecord({ findings: RA_MAJOR }), { findings: RA_MAJOR }).code, "RESIDUAL-PROOF-SEVERITY");
    assert.equal(chat(raChatRecord({ findings: RA_MAJOR, reasonClass: "other-class" }), { findings: RA_MAJOR }).code, "RESIDUAL-PROOF-CLASS");
    assert.equal(chat(raChatRecord({ findings: RA_MAJOR, reasonClass: RA_CLASS }), { findings: RA_MAJOR, reasonClass: "other-class" }).code, "RESIDUAL-PROOF-CLASS");
    assert.equal(chat(raChatRecord({ findings: RA_BLOCKER, reasonClass: RA_CLASS }), { findings: RA_BLOCKER }).code, "RESIDUAL-PROOF-SEVERITY");
    assert.equal(chat(raChatRecord({ reasonClass: RA_CLASS })).code, "RESIDUAL-PROOF-CLASS");
    assert.equal(chat(raChatRecord(), { reasonClass: RA_CLASS }).code, "RESIDUAL-PROOF-CLASS");
    assert.equal(chat(raChatRecord()).code, "RESIDUAL-PROOF-WAIVED");
  });

  check("RA8 the existing kinds behave as before (push still authorizes; kind list is a superset)", () => {
    const key = keypair();
    const { root, threatModel } = fixture({ anchor: { keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 } });
    assert.equal(call(root, stateFor(approvalRecord({ key, threatModel }))).code, "PUSH-PROOF-VERIFIED");
  });

  process.stdout.write(`\n${checks}/${checks} critical-action authorization checks passed\n`);
} finally {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
}
