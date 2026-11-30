// SPDX-License-Identifier: SUL-1.0
/**
 * Unit tests for the raw-push authorization decision (ADR-0056 §6).
 *
 * Every case builds a REAL Ed25519 keypair and a real signature, because the whole
 * point of this module is that a recorded approval is not believed — it is verified.
 * A test that stubbed the crypto would prove nothing about the property being claimed.
 */
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { criticalActionSha256, criticalActionSubjectSha256 } from "./critical-action-approval-request.mjs";
import { createPoApprovalIntent } from "./po-approval-proof.mjs";
import { criticalActionAuthority } from "./critical-action-authorization-read.mjs";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  authorizeAuditProofFollowUp, authorizeRecordedChatPush, authorizeRecordedChatResidualAcceptance, authorizeRecordedDeploy, authorizeRecordedPush,
  authorizeRecordedResidualAcceptance, authorizeRecordedResidualAcceptanceByMode, writeCriticalApproval,
} from "./critical-action-authorization.mjs";
import { applyAcceptanceSection, renderAcceptanceSection } from "./close-acceptance-record.mjs";
import { checkCheckpointPushApproval } from "./checkpoint-push-approval.mjs";
import { createGovernanceScopeController } from "./governance-scope.mjs";
import { attestedMainPublication, projectStateRelPath } from "../hooks/guard-push-part-1.mjs";

const roots = [];
let checks = 0;
const check = (label, fn) => { fn(); checks += 1; process.stdout.write(`ok ${label}\n`); };

const COMMIT = "a".repeat(40);
const TREE = "b".repeat(40);
const PLAN_SHA = "c".repeat(64);
const SPEC_SHA = "d".repeat(64);
const THREAT_MODEL_PATH = "specs/demo/threat-model.md";
const REMOTE = "upstream";
const DESTINATION = "refs/heads/main";
const NOW = "2026-08-06T12:00:00.000Z";
const EXPIRES = "2026-08-07T06:00:00.000Z";

function keypair() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const publicPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  return { publicPem, privateKey, publicKeySha256: createHash("sha256").update(publicPem).digest("hex") };
}

/**
 * A repository whose committed policy carries the trust anchor, plus the threat-model
 * file the subject digest binds. `anchor: null` writes the pre-anchor policy shape.
 *
 * SETUP-1: `trustAnchors` (plural, an array) switches the fixture to the v3 SET schema
 * instead of v1's single `trustAnchor` -- `[]` is the "any well-formed key" posture,
 * a populated array enforces membership. `anchor` and `trustAnchors` are mutually
 * exclusive; `trustAnchors` wins if both are given a non-undefined value.
 */
function fixture({ anchor, trustAnchors, threatModelBody = "# threat model\n" } = {}) {
  const root = mkdtempSync(join(tmpdir(), "push-proof-"));
  roots.push(root);
  mkdirSync(join(root, "project"), { recursive: true });
  mkdirSync(join(root, "specs", "demo"), { recursive: true });
  writeFileSync(join(root, THREAT_MODEL_PATH), threatModelBody);
  const policy = trustAnchors === undefined
    ? { schema: "pipeline.critical-human-proof-policy.v1", requiredKinds: ["push", "deploy", "publication"] }
    : { schema: "pipeline.critical-human-proof-policy.v3", requiredKinds: ["push", "deploy", "publication"], waivedKinds: [], trustAnchors };
  if (trustAnchors === undefined && anchor !== null) policy.trustAnchor = anchor;
  writeFileSync(join(root, "project", "critical-human-proof.json"), `${JSON.stringify(policy, null, 2)}\n`);
  return {
    root,
    threatModel: { path: THREAT_MODEL_PATH, sha256: createHash("sha256").update(threatModelBody).digest("hex") },
  };
}

/**
 * A machine plane whose `poKeyDirectory` resolves to a real `trust-policy.json` naming
 * `key` -- the fixture form of "this machine has its own registered operator key"
 * (NVA-CF-TOFUFIX: `authorizeRecordedPush`/`authorizeRecordedDeploy`'s trust-on-first-use
 * gate now requires exactly this before accepting+pinning an anchor-less policy's first
 * verifying signature). Returns `{ homedirFn }`, the one override
 * `resolveLocalOperatorKeyAnchor`'s dependency-injection shape needs -- the real
 * `existsSync`/`readFileSync` do the rest against this fixture's own temp directories.
 */
function machinePlaneFixture(key, keyReference = "po-key-1") {
  const home = mkdtempSync(join(tmpdir(), "machine-home-"));
  roots.push(home);
  const keyDirectory = mkdtempSync(join(tmpdir(), "po-key-dir-"));
  roots.push(keyDirectory);
  writeFileSync(join(keyDirectory, "trust-policy.json"), `${JSON.stringify({ keyReference, publicKeySha256: key.publicKeySha256 }, null, 2)}\n`);
  mkdirSync(join(home, ".agent-pipeline"), { recursive: true });
  writeFileSync(join(home, ".agent-pipeline", "machine.json"), `${JSON.stringify({
    schema: "pipeline.machine-plane.v1",
    poKeyDirectory: keyDirectory,
    pushApprovalDefault: "signature",
    routing: null, language: null, session: null, usage: null,
    updatedAt: NOW,
  }, null, 2)}\n`);
  return { homedirFn: () => home };
}

/** The exact chain approve-push writes: subject -> action -> intent -> detached proof. */
function approvalRecord({
  key, threatModel, candidate = { commit: COMMIT, tree: TREE },
  remote = REMOTE, destination = DESTINATION, expiresAt = EXPIRES,
  keyReference = "po-key-1", featureId = "demo-feature",
  planSha256 = PLAN_SHA, specSha256 = SPEC_SHA, signWith = key.privateKey, extraSubject = {},
}) {
  const action = {
    kind: "push",
    subjectSha256: criticalActionSubjectSha256({
      kind: "push",
      candidate,
      subject: { sourceCommit: candidate.commit, remote, destination, threatModel, ...extraSubject },
    }),
    expiresAt,
  };
  const intent = createPoApprovalIntent({
    kind: "critical-action", featureId, planSha256, specSha256, candidate,
    policyRevision: "critical-human-proof-v1", subjectSha256: criticalActionSha256(action), decision: "approved",
  });
  const signature = sign(null, Buffer.from(intent.sha256, "utf8"), signWith);
  const proof = {
    schema: "pipeline.po-approval-proof.v1",
    intentSha256: intent.sha256,
    keyReference,
    publicKey: key.publicPem,
    signatureBase64: signature.toString("base64"),
  };
  const canonical = (value) => Array.isArray(value)
    ? `[${value.map(canonical).join(",")}]`
    : value !== null && typeof value === "object"
      ? `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(",")}}`
      : JSON.stringify(value);
  const proofSha256 = createHash("sha256").update(canonical(proof)).digest("hex");
  return {
    approvedBy: "Human", approvedAt: NOW, forCommit: candidate.commit,
    criticalProof: { proofSha256, intentSha256: intent.sha256, action, proof },
    remote, destination, threatModel,
  };
}

function stateFor(record, { featureId = "demo-feature", planSha256 = PLAN_SHA, specSha256 = SPEC_SHA } = {}) {
  return {
    activeFeature: { id: featureId },
    planApproval: { poGateAuthority: { planSha256, specSha256 } },
    pushApproval: { lastApproved: record },
    criticalProofConsumption: [{ proofSha256: record.criticalProof.proofSha256, kind: "push", consumedAt: NOW }],
  };
}

const call = (root, state, overrides = {}) => authorizeRecordedPush({
  projectDir: root,
  state,
  candidate: { commit: COMMIT, tree: TREE },
  remote: REMOTE,
  destination: DESTINATION,
  now: NOW,
  ...overrides,
});

try {
  // PPA1 -- the happy path. Everything the guard can observe about the push matches
  // what the key holder signed, so the raw push is authorized.
  check("PPA1 exact binding with a verifying signature authorizes the push", () => {
    const key = keypair();
    const { root, threatModel } = fixture({ anchor: { keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 } });
    const record = approvalRecord({ key, threatModel });
    const result = call(root, stateFor(record));
    assert.equal(result.code, "PUSH-PROOF-VERIFIED");
    assert.equal(result.authorized, true);
  });

  // PPA2 -- trust-on-first-use (PO decision, 2026-08-29; backlog:
  // 2026-08-28-a-v1-trust-anchor-makes-the-signature-push-route-functionless.md), NARROWED
  // the same day (NVA-CF-TOFUFIX, "TOFU-Fix" -> "A: Provenienz verlangen"): a policy with
  // genuinely no trust anchor recorded no longer accepts+pins ANY well-formed key -- only a
  // key that resolves to THIS machine's own registered operator key
  // (`resolveLocalOperatorKeyAnchor`, `lib/machine-plane.mjs`). A throwaway key with no
  // relationship to any machine the PO operates -- the exact shape a self-fabricated proof
  // or a nested repository's own committed key takes (SIG-11/PG12s13/PG12s14) -- is refused
  // outright, never pinned.
  check("PPA2 a first use signed by a key with no local-machine provenance is refused, not pinned", () => {
    const key = keypair();
    const { root, threatModel } = fixture({ anchor: null });
    const record = approvalRecord({ key, threatModel });
    const result = call(root, stateFor(record));
    assert.equal(result.authorized, false);
    assert.equal(result.code, "PUSH-PROOF-TRUST-ANCHOR-MISSING");
    const written = JSON.parse(readFileSync(join(root, "project", "critical-human-proof.json"), "utf8"));
    assert.equal(written.schema, "pipeline.critical-human-proof-policy.v1", "an unauthorized signer must never be written back as a trust anchor");
    assert.ok(!Object.hasOwn(written, "trustAnchor"), "no anchor is pinned when provenance was never established");
  });

  // PPA2B -- the real happy path this narrowing exists to keep working: a key that DOES
  // resolve to this machine's own registered operator key still authorizes and pins on
  // first use, exactly as PPA2 asserted before the narrowing.
  check("PPA2B a first use signed by the machine's own resolvable operator key authorizes and pins it", () => {
    const key = keypair();
    const { root, threatModel } = fixture({ anchor: null });
    const machinePlaneDeps = machinePlaneFixture(key);
    const record = approvalRecord({ key, threatModel });
    const result = call(root, stateFor(record), { machinePlaneDeps });
    assert.equal(result.code, "PUSH-PROOF-VERIFIED");
    assert.equal(result.authorized, true);
    const written = JSON.parse(readFileSync(join(root, "project", "critical-human-proof.json"), "utf8"));
    assert.equal(written.schema, "pipeline.critical-human-proof-policy.v3");
    assert.deepEqual(written.requiredKinds, ["push", "deploy", "publication"]);
    assert.deepEqual(written.waivedKinds, []);
    assert.deepEqual(written.trustAnchors, [{ keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 }]);
  });

  // PPA2A -- the pin actually restricts: once the first call has recorded a key, a second,
  // genuinely different key is refused rather than being accepted under the same open
  // posture PPA2B relied on for the first call. The second key needs no local provenance of
  // its own to demonstrate this -- membership against the now-populated set is what refuses
  // it, the same TRUST-MISMATCH path PPA3/PPA23 already exercise, independent of this gate.
  check("PPA2A trust-on-first-use pins: a second call under a different key is refused after the first pins", () => {
    const first = keypair();
    const second = keypair();
    const { root, threatModel } = fixture({ anchor: null });
    const machinePlaneDeps = machinePlaneFixture(first);
    const firstResult = call(root, stateFor(approvalRecord({ key: first, threatModel })), { machinePlaneDeps });
    assert.equal(firstResult.authorized, true);
    const secondResult = call(root, stateFor(approvalRecord({ key: second, threatModel })), { machinePlaneDeps });
    assert.equal(secondResult.authorized, false);
    assert.equal(secondResult.code, "PUSH-PROOF-TRUST-MISMATCH");
  });

  // PPA3 -- the attack the anchor exists for: a forged record signed by a key the
  // operator never installed. The signature is perfectly valid; it is simply not theirs.
  check("PPA3 a valid signature from an unanchored key is refused", () => {
    const operator = keypair();
    const attacker = keypair();
    const { root, threatModel } = fixture({ anchor: { keyReference: "po-key-1", publicKeySha256: operator.publicKeySha256 } });
    const record = approvalRecord({ key: attacker, threatModel });
    assert.equal(call(root, stateFor(record)).code, "PUSH-PROOF-TRUST-MISMATCH");
  });

  // PPA4/PPA5 -- the binding half. The approval was signed for one destination; the
  // push must not be able to redirect it to another remote or another ref.
  check("PPA4 a different remote is refused", () => {
    const key = keypair();
    const { root, threatModel } = fixture({ anchor: { keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 } });
    const record = approvalRecord({ key, threatModel });
    assert.equal(call(root, stateFor(record), { remote: "origin" }).code, "PUSH-PROOF-BINDING-MISMATCH");
  });

  check("PPA5 a different destination ref is refused", () => {
    const key = keypair();
    const { root, threatModel } = fixture({ anchor: { keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 } });
    const record = approvalRecord({ key, threatModel });
    assert.equal(call(root, stateFor(record), { destination: "refs/heads/other" }).code, "PUSH-PROOF-BINDING-MISMATCH");
  });

  // PPA6 -- a record that merely CLAIMS this remote while the signed subject says
  // otherwise. PPA4/PPA5 catch the honest mismatch; this catches the edited record.
  check("PPA6 a record whose stated binding contradicts the signed subject is refused", () => {
    const key = keypair();
    const { root, threatModel } = fixture({ anchor: { keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 } });
    const record = approvalRecord({ key, threatModel, destination: "refs/heads/other" });
    record.destination = DESTINATION; // the lie: the guard-visible field is rewritten
    assert.equal(call(root, stateFor(record)).code, "PUSH-PROOF-SUBJECT-MISMATCH");
  });

  // PPA7 -- the commit half of the candidate.
  check("PPA7 an approval bound to another commit is refused", () => {
    const key = keypair();
    const { root, threatModel } = fixture({ anchor: { keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 } });
    const record = approvalRecord({ key, threatModel, candidate: { commit: "e".repeat(40), tree: TREE } });
    assert.equal(call(root, stateFor(record)).code, "PUSH-PROOF-COMMIT-MISMATCH");
  });

  // PPA8 -- the tree half. Same commit, different content: only reachable by a state
  // edit, and refused because the intent digest covers the tree.
  check("PPA8 a candidate tree that differs from the signed one is refused", () => {
    const key = keypair();
    const { root, threatModel } = fixture({ anchor: { keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 } });
    const record = approvalRecord({ key, threatModel });
    assert.equal(call(root, stateFor(record), { candidate: { commit: COMMIT, tree: "f".repeat(40) } }).code, "PUSH-PROOF-SUBJECT-MISMATCH");
  });

  // PPA9 -- expiry is part of the signed action, and time is checked against the push,
  // not against the approval.
  check("PPA9 an expired proof is refused", () => {
    const key = keypair();
    const { root, threatModel } = fixture({ anchor: { keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 } });
    const record = approvalRecord({ key, threatModel });
    assert.equal(call(root, stateFor(record), { now: "2026-08-08T00:00:00.000Z" }).code, "PUSH-PROOF-EXPIRED");
  });

  // PPA10 -- the threat model is part of the signed subject, so changing the file after
  // approval invalidates the authorization rather than silently carrying it forward.
  check("PPA10 a threat model whose bytes changed after approval is refused", () => {
    const key = keypair();
    const { root, threatModel } = fixture({ anchor: { keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 } });
    const record = approvalRecord({ key, threatModel });
    writeFileSync(join(root, THREAT_MODEL_PATH), "# tampered\n");
    assert.equal(call(root, stateFor(record)).code, "PUSH-PROOF-THREAT-MODEL");
  });

  // PPA11 -- a record written before this contract existed carries no proof object.
  // It must not authorize a raw push; it can still clear the old executor route.
  check("PPA11 a legacy record without the proof object is refused", () => {
    const key = keypair();
    const { root, threatModel } = fixture({ anchor: { keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 } });
    const record = approvalRecord({ key, threatModel });
    delete record.criticalProof.proof;
    assert.equal(call(root, stateFor(record)).code, "PUSH-PROOF-RECORD-INCOMPLETE");
  });

  // PPA12 -- the plan/spec authority is inside the signed intent. An approval issued
  // under a different plan cannot be replayed under this one.
  check("PPA12 an approval issued under a different plan authority is refused", () => {
    const key = keypair();
    const { root, threatModel } = fixture({ anchor: { keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 } });
    const record = approvalRecord({ key, threatModel, planSha256: "1".repeat(64) });
    assert.equal(call(root, stateFor(record)).code, "PUSH-PROOF-INTENT-MISMATCH");
  });

  // PPA13 -- the anchor names WHICH key, not just any key the operator ever held.
  check("PPA13 a proof under a different key reference is refused", () => {
    const key = keypair();
    const { root, threatModel } = fixture({ anchor: { keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 } });
    const record = approvalRecord({ key, threatModel, keyReference: "po-key-2" });
    assert.equal(call(root, stateFor(record)).code, "PUSH-PROOF-INVALID");
  });

  // PPA14 -- the recorded digest must be the digest of the recorded proof, so the
  // consumption ledger below cannot be pointed at a different object.
  check("PPA14 a recorded proof digest that does not match the proof is refused", () => {
    const key = keypair();
    const { root, threatModel } = fixture({ anchor: { keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 } });
    const record = approvalRecord({ key, threatModel });
    record.criticalProof.proofSha256 = "9".repeat(64);
    assert.equal(call(root, stateFor(record)).code, "PUSH-PROOF-DIGEST-MISMATCH");
  });

  // PPA15 -- approve-push writes the consumption entry in the same transaction. A
  // record without one was not produced by the writer.
  check("PPA15 a proof with no consumption entry is refused", () => {
    const key = keypair();
    const { root, threatModel } = fixture({ anchor: { keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 } });
    const record = approvalRecord({ key, threatModel });
    const state = stateFor(record);
    state.criticalProofConsumption = [];
    assert.equal(call(root, state).code, "PUSH-PROOF-NOT-CONSUMED");
  });

  // PPA16 -- an anchor is a key identity, and a malformed one is a broken gate, not a
  // permissive one.
  check("PPA16 a malformed trust anchor fails closed", () => {
    const key = keypair();
    const { root, threatModel } = fixture({ anchor: { keyReference: "po-key-1", publicKeySha256: "not-a-digest" } });
    const record = approvalRecord({ key, threatModel });
    assert.equal(call(root, stateFor(record)).code, "CRITICAL-PROOF-POLICY-TRUST-ANCHOR-INVALID");
  });

  // PPA17 -- the threat-model path travels in the record, so it is an attacker-chosen
  // string. It must stay inside the repository.
  check("PPA17 a threat model path escaping the repository is refused", () => {
    const key = keypair();
    const { root, threatModel } = fixture({ anchor: { keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 } });
    const record = approvalRecord({ key, threatModel });
    record.threatModel = { path: "../outside.md", sha256: threatModel.sha256 };
    assert.equal(call(root, stateFor(record)).code, "PUSH-PROOF-THREAT-MODEL");
  });

  // PPA18 -- no approval at all. The guard's own commit check runs earlier, but this
  // module must never answer "authorized" on a missing record.
  check("PPA18 a missing approval record is refused", () => {
    const key = keypair();
    const { root } = fixture({ anchor: { keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 } });
    assert.equal(call(root, { activeFeature: { id: "demo-feature" } }).code, "PUSH-PROOF-RECORD-INCOMPLETE");
  });

  // PPA19 -- T6 Critic F4. `readCriticalHumanProofPolicy` admits `trustAnchor` on BOTH
  // schema versions, but every fixture in every suite wrote `.v1`, so the `.v2` arm of that
  // shape check had never executed anywhere. A project that uses an ADR-0055 waiver is
  // necessarily on `.v2`, so this is the shape a proof-waiving project actually ships.
  //
  // Placed here rather than in the reader's own CHP suite deliberately: this exercises the
  // branch end-to-end through the consumer that depends on it, and the reader's suite is
  // TP-9 protected, so a lift would have been the only other route to the same coverage.
  check("PPA19 a v2 policy carrying both a waiver and an anchor still authorizes", () => {
    const key = keypair();
    const { root, threatModel } = fixture({ anchor: { keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 } });
    writeFileSync(join(root, "project", "critical-human-proof.json"), `${JSON.stringify({
      schema: "pipeline.critical-human-proof-policy.v2",
      requiredKinds: ["push", "deploy", "publication"],
      waivedKinds: [{ kind: "deploy", reason: "operator decision recorded for this fixture" }],
      trustAnchor: { keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 },
    }, null, 2)}\n`);
    const result = call(root, stateFor(approvalRecord({ key, threatModel })));
    assert.equal(result.code, "PUSH-PROOF-VERIFIED");
  });

  // PPA20 -- the same v2 shape with a malformed anchor must still fail closed; an added
  // optional key must not become a hole in the version that carries waivers.
  check("PPA20 a v2 policy with a malformed anchor fails closed", () => {
    const key = keypair();
    const { root, threatModel } = fixture({ anchor: { keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 } });
    writeFileSync(join(root, "project", "critical-human-proof.json"), `${JSON.stringify({
      schema: "pipeline.critical-human-proof-policy.v2",
      requiredKinds: ["push", "deploy", "publication"],
      waivedKinds: [],
      trustAnchor: { keyReference: "po-key-1", publicKeySha256: "nope" },
    }, null, 2)}\n`);
    assert.equal(call(root, stateFor(approvalRecord({ key, threatModel }))).code, "CRITICAL-PROOF-POLICY-TRUST-ANCHOR-INVALID");
  });

  // ---- SETUP-1: the v3 trust-anchor SET, exercised end-to-end through the real guard-time
  // authorization decision (nova-setup-bootstrap.md Sec5a). Every posture below builds a REAL
  // Ed25519 keypair and a real signature, same discipline as the rest of this file.

  // PPA21 -- posture 1: no set configured (v3, empty trustAnchors) accepts a brand-new key
  // that never appeared in any committed document.
  check("PPA21 an empty v3 trust-anchor set authorizes a brand-new key (any-key posture)", () => {
    const key = keypair();
    const { root, threatModel } = fixture({ trustAnchors: [] });
    const result = call(root, stateFor(approvalRecord({ key, threatModel })));
    assert.equal(result.code, "PUSH-PROOF-VERIFIED");
    assert.equal(result.authorized, true);
    // SETUP-1: the signer is recorded in this accepting case too, though nothing gated on it.
    assert.equal(result.keyReference, "po-key-1");
    assert.equal(result.publicKeySha256, key.publicKeySha256);
  });

  // PPA22 -- posture 2: a populated v3 set with the signing key as a member.
  check("PPA22 a populated v3 trust-anchor set authorizes a member key", () => {
    const key = keypair();
    const { root, threatModel } = fixture({ trustAnchors: [{ keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 }] });
    const result = call(root, stateFor(approvalRecord({ key, threatModel })));
    assert.equal(result.authorized, true);
    assert.equal(result.keyReference, "po-key-1");
    assert.equal(result.publicKeySha256, key.publicKeySha256);
  });

  // PPA23 -- posture 3: a populated v3 set that does NOT include the signing key (same
  // claimed keyReference as PPA3's single-anchor case, so this exercises membership on the
  // actual key content, not merely on the label).
  check("PPA23 a populated v3 trust-anchor set refuses a non-member key", () => {
    const key = keypair();
    const other = keypair();
    const { root, threatModel } = fixture({ trustAnchors: [{ keyReference: "po-key-1", publicKeySha256: other.publicKeySha256 }] });
    const result = call(root, stateFor(approvalRecord({ key, threatModel })));
    assert.equal(result.authorized, false);
    assert.equal(result.code, "PUSH-PROOF-TRUST-MISMATCH");
  });

  // PPA24 -- posture 4: a malformed key is refused in BOTH postures (any-key and set).
  check("PPA24 a malformed public key is refused whether or not a trust-anchor set is configured", () => {
    const key = keypair();
    const { root: anyRoot, threatModel: anyThreatModel } = fixture({ trustAnchors: [] });
    const anyRecord = approvalRecord({ key, threatModel: anyThreatModel });
    anyRecord.criticalProof.proof.publicKey = "not a real key";
    assert.equal(call(anyRoot, stateFor(anyRecord)).authorized, false);

    const { root: setRoot, threatModel: setThreatModel } = fixture({ trustAnchors: [{ keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 }] });
    const setRecord = approvalRecord({ key, threatModel: setThreatModel });
    setRecord.criticalProof.proof.publicKey = "not a real key";
    assert.equal(call(setRoot, stateFor(setRecord)).authorized, false);
  });

  // PPA25 -- an empty v3 set does not bypass EXPIRY or BINDING: any-key relaxes WHICH key,
  // nothing else the signed subject already governs.
  check("PPA25 the any-key posture still enforces the signed binding and expiry", () => {
    const key = keypair();
    const { root, threatModel } = fixture({ trustAnchors: [] });
    const record = approvalRecord({ key, threatModel });
    assert.equal(call(root, stateFor(record), { remote: "origin" }).code, "PUSH-PROOF-BINDING-MISMATCH");
  });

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

  // RA -- D190/D187 residual-finding acceptance: the new kind "accept-residual-critic-findings"
  // binds {candidate commit, tree, Critic receipt sha256, sorted [{id, severity}]}. Signature mode
  // verifies a detached proof; chat mode follows gates.push_approval alone (no per-kind project edit).
  const RA_KIND = "accept-residual-critic-findings";
  const RA_RECEIPT = "e".repeat(64);
  const RA_FINDINGS = [{ id: "1".repeat(64), severity: "minor" }, { id: "2".repeat(64), severity: "minor" }];
  // D227: `reasonClass` sets both the class the subject was signed with and the class the record carries; `signedClass` /
  // `recordClass` override one side to prove the binding both ways. Absent (undefined) adds no key, so every older case is unchanged.
  const raRecord = ({ key, findings = RA_FINDINGS, receipt = RA_RECEIPT, candidate = { commit: COMMIT, tree: TREE }, signWith = key.privateKey,
    featureId = "demo-feature", planSha256 = PLAN_SHA, specSha256 = SPEC_SHA,
    reasonClass, signedClass = reasonClass, recordClass = reasonClass }) => {
    const action = {
      kind: RA_KIND,
      subjectSha256: criticalActionSubjectSha256({ kind: RA_KIND, candidate, subject: { criticReceiptSha256: receipt, findings, ...(signedClass === undefined ? {} : { reasonClass: signedClass }) } }),
      expiresAt: EXPIRES,
    };
    const intent = createPoApprovalIntent({
      kind: "critical-action", featureId, planSha256, specSha256, candidate,
      policyRevision: "critical-human-proof-v1", subjectSha256: criticalActionSha256(action), decision: "approved",
    });
    const proof = {
      schema: "pipeline.po-approval-proof.v1", intentSha256: intent.sha256, keyReference: "po-key-1",
      publicKey: key.publicPem, signatureBase64: sign(null, Buffer.from(intent.sha256, "utf8"), signWith).toString("base64"),
    };
    const canon = (v) => Array.isArray(v) ? `[${v.map(canon).join(",")}]`
      : v !== null && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(",")}}` : JSON.stringify(v);
    const proofSha256 = createHash("sha256").update(canon(proof)).digest("hex");
    return {
      approvedBy: "Human", approvedAt: NOW, forCommit: candidate.commit, forTree: candidate.tree,
      criticReceiptSha256: receipt, findings, ...(recordClass === undefined ? {} : { reasonClass: recordClass }),
      criticalProof: { proofSha256, intentSha256: intent.sha256, action, proof },
    };
  };
  const raState = (record) => ({
    activeFeature: { id: "demo-feature" },
    planApproval: { poGateAuthority: { planSha256: PLAN_SHA, specSha256: SPEC_SHA } },
    residualAcceptance: { lastAccepted: record },
    criticalProofConsumption: record.criticalProof === null ? [] : [{ proofSha256: record.criticalProof.proofSha256, kind: RA_KIND, consumedAt: NOW }],
  });
  const raCall = (fn, root, state, overrides = {}) => fn({
    projectDir: root, state, candidate: { commit: COMMIT, tree: TREE }, criticReceiptSha256: RA_RECEIPT,
    findings: RA_FINDINGS, now: NOW, ...overrides,
  });
  const raChatRoot = (mode = "chat") => {
    const { root } = fixture({ anchor: null });
    writeFileSync(join(root, "pipeline.user.yaml"), `gates:\n  push_approval: ${mode}\n`);
    const git = (...a) => execFileSync("git", ["-C", root, "-c", "user.email=t@example.invalid", "-c", "user.name=t", ...a], { stdio: "ignore" });
    git("init", "-q"); git("add", "-A"); git("commit", "-q", "-m", "fixture");
    return root;
  };
  const raChatRecord = (overrides = {}) => ({
    approvedBy: "Human", approvedAt: NOW, forCommit: COMMIT, forTree: TREE, criticReceiptSha256: RA_RECEIPT, findings: RA_FINDINGS,
    criticalProof: null,
    criticalProofWaiver: { kind: RA_KIND, mode: "chat-attributed-unattested", source: "pipeline.user.yaml" },
    humanApproval: { kind: RA_KIND, mode: "chat-attributed-unattested" },
    ...overrides,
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
  const raSigRoot = () => {
    const key = keypair();
    const { root } = fixture({ anchor: { keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 } });
    return { key, root };
  };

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

  process.stdout.write(`\n${checks}/${checks} critical-action authorization checks passed\n`);
} finally {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
}
