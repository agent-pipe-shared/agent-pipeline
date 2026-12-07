// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { createThreatEntityId, discoverThreatModel, evaluateThreatBoundary as evaluateThreatBoundaryCore, evaluateThreatImpact, evaluateThreatModelApplicability, evaluateThreatTraceability, exportThreatModelView, previewThreatModelMigration, renderThreatModelView, threatModelDigest, validateSecurityRequirement, validateThreatApprovalReceipt, validateThreatModel } from "./threat-model.mjs";
import { createPoApprovalIntent, PO_APPROVAL_PROOF_SCHEMA } from "./po-approval-proof.mjs";

const candidate = { commit: "a".repeat(40), tree: "b".repeat(40) };
const evaluateThreatBoundary = (input) => evaluateThreatBoundaryCore({ deliveryCandidate: input.model?.candidate ?? candidate, ...input });
const assetId = createThreatEntityId("asset", "service:api").id;
const boundaryId = createThreatEntityId("boundary", "service:api:public").id;
const newBoundaryId = createThreatEntityId("boundary", "service:worker:public").id;
const model = { schema: "pipeline.threat-model.v1", candidate, policyRevision: "policy-v1", classification: "private", entities: [{ id: assetId, kind: "asset", label: "public-api", relationships: [boundaryId] }, { id: boundaryId, kind: "boundary", label: "public-boundary", relationships: [assetId] }], lifecycle: "proposed" };
const receiptFor = (subject, decision = "approved", authority = "human") => ({ schema: "pipeline.threat-model-approval-receipt.v1", receiptId: "receipt-one", authority, decision, candidate, policyRevision: "policy-v1", modelDigest: threatModelDigest(subject).digest });
const pair = generateKeyPairSync("ed25519"); const publicKey = pair.publicKey.export({ type: "spki", format: "pem" });
const approvalAuthority = { keyReference: "test-key", publicKeySha256: createHash("sha256").update(publicKey).digest("hex") };
const proofFor = (subject, decision = "approved") => { const intent = createPoApprovalIntent({ kind: "threat-model", featureId: "cyb-4", planSha256: "a".repeat(64), specSha256: "b".repeat(64), candidate: subject.candidate, policyRevision: subject.policyRevision, subjectSha256: threatModelDigest(subject).digest, decision }); return { intent, proof: { schema: PO_APPROVAL_PROOF_SCHEMA, intentSha256: intent.sha256, keyReference: "test-key", publicKey, signatureBase64: sign(null, Buffer.from(intent.sha256), pair.privateKey).toString("base64") } }; };
const impactFor = (subject, changedSubjects = [], links = []) => evaluateThreatImpact({ model: subject, changedSubjects, links });
const complete = { applicability: "required", riskInputs: { assurance: true, exposure: true, data: true, privilege: true, dependencies: true, architecture: true, deployment: true, agentEgress: true } };

assert.deepEqual(evaluateThreatModelApplicability(complete), { state: "required", code: "THREAT-REQUIRED" });
assert.deepEqual(evaluateThreatModelApplicability({ ...complete, riskInputs: { ...complete.riskInputs, data: false } }), { state: "incomplete", code: "THREAT-RISK-INPUT-MISSING" });
assert.equal(evaluateThreatModelApplicability({ applicability: "not-applicable", riskInputs: complete.riskInputs }).state, "invalid");
assert.equal(createThreatEntityId("asset", "service:api").id, assetId);
assert.equal(assetId === createThreatEntityId("threat", "service:api").id, false);
for (const kind of ["asset", "boundary", "threat", "abuse-case", "requirement", "mitigation"]) assert.equal(createThreatEntityId(kind, "canonical:one").id, createThreatEntityId(kind, "canonical:one").id, kind);
assert.deepEqual(evaluateThreatTraceability({ requirements: ["requirement-one"], links: [{ requirement: "requirement-one", subject: "threat-one", kind: "threat" }] }), { ok: true });
assert.deepEqual(evaluateThreatImpact({ model, changedSubjects: [boundaryId], links: [{ subject: boundaryId, requirement: "requirement-one" }, { subject: assetId, requirement: "requirement-two" }] }), { state: "stale", code: "THREAT-IMPACT-REVIEW", affected: ["requirement-one"], newBoundaries: [] });
assert.deepEqual(evaluateThreatImpact({ model, changedSubjects: [newBoundaryId], links: [] }), { state: "stale", code: "THREAT-IMPACT-NEW-BOUNDARY", affected: [], newBoundaries: [newBoundaryId] });
assert.deepEqual(exportThreatModelView(model), { ok: true, authoritative: false, classification: "private", entities: [] });
assert.equal(exportThreatModelView({ ...model, entities: [{ ...model.entities[0], coordinate: "private/host" }] }).ok, false);
assert.equal(validateThreatModel({ ...model, candidate: { commit: "a", tree: "b" } }).valid, false);
assert.equal(validateThreatModel({ ...model, entities: [{ ...model.entities[0], relationships: [newBoundaryId] }, model.entities[1]] }).valid, false);
assert.equal(validateThreatModel({ ...model, entities: [{ ...model.entities[0], id: "asset-1" }, model.entities[1]] }).valid, false);
assert.deepEqual(previewThreatModelMigration({ hasCanonicalModel: false }).writes, []);
assert.equal(validateThreatModel(model).valid, true);
assert.equal(validateSecurityRequirement({ schema: "pipeline.security-requirement.v1", id: "requirement-one", candidate, policyRevision: "policy-v1", links: [{ kind: "threat", id: createThreatEntityId("threat", "service:api").id }], state: "proposed" }).valid, true);
assert.equal(validateSecurityRequirement({ schema: "pipeline.security-requirement.v1", id: "requirement-one", candidate, policyRevision: "policy-v1", links: [{ kind: "threat", id: "threat-one" }, { kind: "threat", id: "threat-one" }], state: "proposed" }).valid, false);
const approved = { ...model, lifecycle: "approved" };
const receipt = receiptFor(approved);
assert.equal(validateThreatApprovalReceipt(receipt).valid, true);
assert.equal(validateThreatApprovalReceipt({ ...receipt, approved: true }).valid, false);
assert.equal(validateThreatApprovalReceipt({ ...receipt, authority: "agent" }).valid, false);
assert.equal(validateThreatApprovalReceipt({ ...receipt, modelDigest: "not-a-digest" }).valid, false);
assert.deepEqual(renderThreatModelView(model), { ok: true, authoritative: false, text: `Threat model ${candidate.commit}\nPolicy policy-v1\nEntities\npublic-api\npublic-boundary` });
assert.deepEqual(evaluateThreatBoundary({ boundary: "release", applicability: "required", lifecycle: "approved", fresh: true }), { allowed: false, code: "THREAT-BOUNDARY-INVALID" });
assert.deepEqual(evaluateThreatBoundary({ boundary: "release", applicability: "required", model: approved, approvalReceipt: receipt, approvalProof: proofFor(approved), approvalAuthority, fresh: false, impact: impactFor(approved) }), { allowed: false, code: "THREAT-BOUNDARY-STALE" });
assert.deepEqual(evaluateThreatBoundary({ boundary: "release", applicability: "required", model: approved, approvalReceipt: receipt, approvalProof: proofFor(approved), approvalAuthority, fresh: true, impact: impactFor(approved) }), { allowed: true, code: "THREAT-BOUNDARY-ALLOWED" });
assert.equal(evaluateThreatBoundary({ boundary: "release", applicability: "required", model: approved, approvalReceipt: receipt, approvalProof: { ...proofFor(approved), trustPolicy: approvalAuthority }, approvalAuthority: { ...approvalAuthority, keyReference: "other-key" }, fresh: true, impact: impactFor(approved) }).allowed, false);
assert.deepEqual(evaluateThreatBoundary({ boundary: "release", applicability: "required", model: approved, approvalReceipt: receipt, approvalProof: proofFor(approved), approvalAuthority, fresh: true, impact: impactFor(approved, [newBoundaryId]) }), { allowed: false, code: "THREAT-BOUNDARY-IMPACT-STALE", affected: [], newBoundaries: [newBoundaryId] });
assert.deepEqual(evaluateThreatBoundary({ boundary: "release", applicability: "required", model: { ...model, lifecycle: "proposed" }, approvalReceipt: receiptFor({ ...model, lifecycle: "proposed" }), approvalProof: proofFor(model), approvalAuthority, fresh: true, impact: impactFor(model) }), { allowed: false, code: "THREAT-BOUNDARY-UNAPPROVED" });
const acceptedRisk = { ...model, lifecycle: "accepted-risk" };
assert.deepEqual(evaluateThreatBoundary({ boundary: "release", applicability: "required", model: acceptedRisk, approvalReceipt: receiptFor(acceptedRisk, "accepted-risk", "policy"), approvalProof: proofFor(acceptedRisk, "accepted-risk"), approvalAuthority, fresh: true, impact: impactFor(acceptedRisk) }), { allowed: true, code: "THREAT-BOUNDARY-ALLOWED" });
assert.deepEqual(evaluateThreatBoundary({ boundary: "release", applicability: "required", model: approved, approvalReceipt: { ...receipt, policyRevision: "policy-v2" }, approvalProof: proofFor(approved), approvalAuthority, fresh: true, impact: impactFor(approved) }), { allowed: false, code: "THREAT-BOUNDARY-RECEIPT-MISMATCH" });
const retired = { ...model, lifecycle: "retired" };
assert.deepEqual(evaluateThreatBoundary({ boundary: "release", applicability: "not-applicable", model: retired, approvalReceipt: receiptFor(retired, "not-applicable"), approvalProof: proofFor(retired, "not-applicable"), approvalAuthority, fresh: false, impact: impactFor(retired) }), { allowed: true, code: "THREAT-BOUNDARY-NOT-APPLICABLE" });
assert.deepEqual(evaluateThreatBoundary({ boundary: "release", applicability: "not-applicable", model: retired, approvalReceipt: receiptFor(retired, "not-applicable"), approvalProof: proofFor(retired, "not-applicable"), approvalAuthority, fresh: false, impact: impactFor(retired, [newBoundaryId]) }), { allowed: false, code: "THREAT-BOUNDARY-IMPACT-STALE", affected: [], newBoundaries: [newBoundaryId] });
const referenceModel = JSON.parse(readFileSync("specs/cyb-4/threat-model.json", "utf8"));
const referenceReceipt = JSON.parse(readFileSync("specs/cyb-4/threat-model-approval-receipt.json", "utf8"));
assert.equal(validateThreatModel(referenceModel).valid, true);
assert.equal(validateThreatApprovalReceipt(referenceReceipt).valid, true);
assert.equal(referenceReceipt.modelDigest, threatModelDigest(referenceModel).digest);
assert.deepEqual(discoverThreatModel(process.cwd()), { ok: true, artifact: { featureId: "cyb-4", path: "specs/cyb-4/threat-model.json", sha256: "e4dd68ea838cabd33f8e746a4805846121cce20852dea4806e5799d878d36acc" } });
assert.equal(evaluateThreatBoundary({ boundary: "release", applicability: "required", model: referenceModel, approvalReceipt: referenceReceipt, approvalProof: null, approvalAuthority, fresh: true, impact: impactFor(referenceModel) }).allowed, false);
assert.deepEqual(evaluateThreatBoundaryCore({ boundary: "release", deliveryCandidate: candidate, applicability: "required", model: referenceModel, approvalReceipt: referenceReceipt, approvalProof: null, approvalAuthority, fresh: true, impact: impactFor(referenceModel) }), { allowed: false, code: "THREAT-BOUNDARY-CANDIDATE-MISMATCH" });

// GF16-19: prefill 3 fact-derived push threat model answers from repository facts with PO confirm/edit tag.
{
  const { mkdtempSync, mkdirSync, rmSync, writeFileSync } = await import("node:fs"), { tmpdir } = await import("node:os"), { join } = await import("node:path"), tm = await import("./push-threat-model-materialize.mjs"), root = mkdtempSync(join(tmpdir(), "gf16-19-tm-"));
  try {
    mkdirSync(join(root, ".github", "workflows"), { recursive: true }); writeFileSync(join(root, ".github", "workflows", "ci.yml"), "name: CI\n"); writeFileSync(join(root, "package.json"), JSON.stringify({ name: "demo", private: true }));
    const facts = { project: "demo", stakes: "high", repositoryMode: "remote-tracked", pushApproval: "signature", approvalMode: "signature", checkpointNamespace: null, branch: "main", remotes: ["origin"] }, p = tm.prefillPushThreatModelAnswers(root, facts), rendered = tm.renderPushThreatModel("# Threat Model\n", facts, null, { rootDir: root });
    assert.ok(p.prefilledIndices.join() === "0,1,2" && p.answers[3] === null && [0, 1, 2].every((i) => p.answers[i].startsWith(tm.PUSH_THREAT_MODEL_PREFILL_TAG)) && /main.*origin.*private/u.test(p.answers[0]) && /ci\.yml/u.test(p.answers[1]) && /revert/iu.test(p.answers[2]));
    assert.ok(tm.isPushThreatModelTemplateUnchanged(rendered, "# Threat Model\n") && !tm.isPushThreatModelTemplateUnchanged(tm.completePushThreatModelAnswers(rendered, [p.answers[0], p.answers[1], p.answers[2], "No extra residual risk."]), "# Threat Model\n"));
  } finally { rmSync(root, { recursive: true, force: true }); }
}

// C85-W2: extract verbatim agent-proposed risk acceptances and format EN/DE confirmation lines.
{
  const { mkdtempSync, mkdirSync, readFileSync: readFs, rmSync, symlinkSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const gate = await import("./push-threat-model-gate.mjs");
  const tm = await import("./push-threat-model-materialize.mjs");
  assert.equal(typeof gate.extractThreatModelRiskAcceptances, "function");
  assert.equal(typeof gate.pushThreatModelRiskConfirmationLines, "function");

  const shipped = readFs("plugins/pipeline-core/docs/default-push-threat-model.md", "utf8");
  assert.deepEqual(gate.extractThreatModelRiskAcceptances(shipped), []);

  const longRisk = `Accepted risk: ${"x".repeat(240)}`;
  const doc = [
    "# Push Threat Model",
    "",
    "## Residual risks",
    "<!-- ignore html comment -->",
    "",
    "- None",
    "- N/A",
    "- Keine",
    "- **Allow direct push to main without PR review**\x07",
    "* Second residual item",
    "",
    "## Other Section",
    "This unrelated line is not extracted.",
    "- **Residual risk:** Duplicate residual item",
    "- **Residual risk:** Duplicate residual item",
    "Restrisiko: Force-push nur auf privaten Branch",
    "We proceed because this risk is accepted for a private mirror.",
    `4. ${longRisk}`,
    "",
    "#### Akzeptierte Risiken",
    "Seventh item should be capped at 5",
  ].join("\n");
  const extracted = gate.extractThreatModelRiskAcceptances(doc);
  assert.equal(extracted.length, 5);
  assert.deepEqual(extracted.slice(0, 4), [
    "Allow direct push to main without PR review",
    "Second residual item",
    "Residual risk: Duplicate residual item",
    "Restrisiko: Force-push nur auf privaten Branch",
  ]);
  assert.equal(extracted[4], "We proceed because this risk is accepted for a private mirror.");
  assert.equal(gate.extractThreatModelRiskAcceptances(`- ${longRisk}`)[0].length, 220);

  const root = mkdtempSync(join(tmpdir(), "c85-w2-gate-"));
  try {
    assert.deepEqual(gate.pushThreatModelRiskConfirmationLines(root), []);
    mkdirSync(join(root, "project"), { recursive: true });
    writeFileSync(join(root, "project", "push-threat-model.md"), `${shipped}\n${tm.PUSH_THREAT_MODEL_UNCHANGED_MARKER}\n## Residual risks\n- Should stay hidden while template-unchanged\n`);
    assert.deepEqual(gate.pushThreatModelRiskConfirmationLines(root), []);

    writeFileSync(join(root, "project", "push-threat-model.md"), "# Threat Model\n\n## Residual risks\n- None\n");
    assert.deepEqual(gate.pushThreatModelRiskConfirmationLines(root), []);

    writeFileSync(join(root, "project", "push-threat-model.md"), "# Threat Model\n\n- **Accepted risk:** Skip staging soak for hotfix\n");
    assert.deepEqual(gate.pushThreatModelRiskConfirmationLines(root, { language: "en" }), [
      'agent-proposed push risk acceptance (signing decides this): "Accepted risk: Skip staging soak for hotfix"',
    ]);
    assert.deepEqual(gate.pushThreatModelRiskConfirmationLines(root, { language: "de" }), [
      'vom Agenten vorgeschlagene Push-Risikoakzeptanz (Ihre Signatur entscheidet): "Accepted risk: Skip staging soak for hotfix"',
    ]);

    assert.deepEqual(gate.pushThreatModelRiskConfirmationLines(root, { threatModelPath: "../outside.md" }), []);
    writeFileSync(join(root, "project", "real.md"), "# Threat Model\n\n- **Accepted risk:** Outside link\n");
    symlinkSync(join(root, "project", "real.md"), join(root, "project", "link.md"));
    assert.deepEqual(gate.pushThreatModelRiskConfirmationLines(root, { threatModelPath: "project/link.md" }), []);
  } finally { rmSync(root, { recursive: true, force: true }); }
}
console.log("40 threat-model checks passed");
