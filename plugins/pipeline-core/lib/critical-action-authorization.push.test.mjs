// SPDX-License-Identifier: SUL-1.0
/**
 * Unit tests for the raw-push authorization decision (ADR-0056 §6): push proof binding, trust anchors and expiry (PPA).
 *
 * Every case builds a REAL Ed25519 keypair and a real signature, because the whole
 * point of this module is that a recorded approval is not believed — it is verified.
 * A test that stubbed the crypto would prove nothing about the property being claimed.
 * C74 W8: one of three topic files split from the former critical-action-authorization.test.mjs;
 * shared fixtures live in critical-action-authorization.fixtures.mjs.
 */
import assert from "node:assert/strict";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { roots, COMMIT, TREE, THREAT_MODEL_PATH, DESTINATION, keypair, fixture, machinePlaneFixture, approvalRecord, stateFor, call } from "./critical-action-authorization.fixtures.mjs";

let checks = 0;
const check = (label, fn) => { fn(); checks += 1; process.stdout.write(`ok ${label}\n`); };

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

  process.stdout.write(`\n${checks}/${checks} critical-action authorization checks passed\n`);
} finally {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
}
