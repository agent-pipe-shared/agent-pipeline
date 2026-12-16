// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign as cryptoSign } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { buildAuditBundle, evidenceIndexFromLsTree, planAuditBundle,planAuditBundleSignature, signAuditBundle, verifyAuditBundle, verifyAuditBundleSignature } from "./audit-bundle.mjs";
import { canonicalSha256 } from "./governance-event.mjs";
import { closeDispatchProjectionBytes, projectCloseDispatches, readCloseDispatchInputs } from "./durable-evidence.mjs";
import { denyPrivateAbsolutePaths } from "./dispatch-record.mjs";
import { planVerifySelection } from "./verify-selection.mjs";
import { closeSbom } from "./sbom-close.mjs";
import { createSbomOverrideRequest } from "./sbom-override-authority.mjs";
import { verifyPoApprovalProof } from "./po-approval-proof.mjs";

const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
// E-AC-20 fixtures: a governance export adapter profile and a delivery receipt, matching the
// shapes of governance-export-adapter.mjs / governance-export-delivery.mjs (read-only reference;
// not imported here -- audit-bundle.mjs never validates these against the real adapter modules).
function adapterProfile() { return { schema: "pipeline.governance-export-adapter-profile.v1", profileId: "otel-collector", format: "otlp-json", adapterVersion: "1.0.0", maxBatchEvents: 100, maxPayloadBytes: 65536, acknowledgement: "per-batch", ordering: "per-stream", deduplication: true, advisory: false }; }
function deliveryReceipt() { return { destinationProfile: "otel-collector", policyRevision: "a".repeat(64), projectionDigest: "b".repeat(64), batchId: "batch-001", eventCount: 3, attempt: 1, acknowledgementClass: "accepted", terminalDisposition: "delivered", cursor: 3, lag: 0 }; }
function deliveryResult() { return { schema: "pipeline.governance-export-delivery-result.v1", outbox: { cursor: 3 }, mappings: [{ payload: "secret-content" }], acknowledgement: { receiptId: "x" }, receipt: deliveryReceipt(), advisory: false }; }
function pack() { return { schema: "pipeline.organization-policy-pack.v1", packId: "security-baseline", revision: "a".repeat(64), compatibility: { minimumCoreVersion: "0.4.0", maximumCoreVersion: "0.5.0" }, governanceFloors: { requireHumanDecisionLedger: true, allowExternalAuthority: false }, documentClasses: [{ class: "security", mode: "controlled-publication", approvalRequired: true }] }; }
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "audit-bundle-")); const id = "bundle-fixture"; const base = join(root, "specs", id); mkdirSync(base, { recursive: true }); const files = [["prd.md", "prd"], ["spec.md", "spec"], ["acceptance.md", "acceptance"], ["result.md", "result"], ["candidate.json", "candidate"]]; for (const [path, bytes] of files) writeFileSync(join(base, path), bytes);
  const artifacts = files.map(([path, bytes], index) => ({ class: ["prd", "spec", "acceptance", "result", "candidate-evidence"][index], path: `specs/${id}/${path}`, sha256: hash(bytes), authority: index < 2, mutability: index === 4 ? "immutable" : "mutable", retention: "active" }));
  writeFileSync(join(base, "lifecycle.json"), JSON.stringify({ schema: "pipeline.feature-package.v1", feature: { id, rigor: 1 }, state: "completed", artifacts, candidate: { commit: "a".repeat(40), tree: "b".repeat(40) }, supersedes: null })); return { root, manifest: `specs/${id}/lifecycle.json` };
}
test("builds and offline-verifies a candidate-bound bundle from a valid package", async () => {
  const input = fixture(); const plan = planAuditBundle({ repositoryRoot: input.root, manifestPath: input.manifest, bundleId: "release-evidence", coreVersion: "0.4.7", packs: [pack()] }); const receipt = await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle", plan }); const verified = await verifyAuditBundle({ bundleRoot: join(input.root, "bundle") });
  assert.equal(receipt.status, "built"); assert.equal(verified.status, "verified"); assert.equal(verified.candidate.commit, "a".repeat(40));
});
test("detects tampered or missing bundle bytes", async () => {
  const input = fixture(); const plan = planAuditBundle({ repositoryRoot: input.root, manifestPath: input.manifest, bundleId: "release-evidence", coreVersion: "0.4.7", packs: [pack()] }); await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle", plan }); writeFileSync(join(input.root, "bundle", "artifacts", "001-prd"), "changed"); const verified = await verifyAuditBundle({ bundleRoot: join(input.root, "bundle") }); assert.equal(verified.status, "invalid"); assert.ok(verified.findings.some((finding) => finding.startsWith("AB-DIGEST")));
});
test("detects a modified generated auditor README", async () => {
  const input = fixture(); const plan = planAuditBundle({ repositoryRoot: input.root, manifestPath: input.manifest, bundleId: "release-evidence", coreVersion: "0.4.7", packs: [pack()] }); await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle", plan }); writeFileSync(join(input.root, "bundle", "README.md"), "tampered\n"); const verified = await verifyAuditBundle({ bundleRoot: join(input.root, "bundle") }); assert.equal(verified.status, "invalid"); assert.ok(verified.findings.includes("AB-README-DIGEST"));
});
test("keeps old bundles verifiable and CLI returns nonzero for invalid output", async () => {
  const input = fixture(); const plan = planAuditBundle({ repositoryRoot: input.root, manifestPath: input.manifest, bundleId: "release-evidence", coreVersion: "0.4.7", packs: [pack()] }); await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle", plan }); const bundle = join(input.root, "bundle"); const manifest = JSON.parse(readFileSync(join(bundle, "manifest.json"), "utf8")); delete manifest.readmeSha256; writeFileSync(join(bundle, "manifest.json"), `${JSON.stringify(manifest)}\n`); rmSync(join(bundle, "README.md")); assert.equal((await verifyAuditBundle({ bundleRoot: bundle })).status, "verified");
  const invalid = join(input.root, "invalid"); mkdirSync(invalid); writeFileSync(join(invalid, "manifest.json"), "{}\n"); assert.throws(() => execFileSync(process.execPath, ["plugins/pipeline-core/scripts/audit-bundle.mjs", "verify", "--bundle", invalid], { cwd: process.cwd(), encoding: "utf8", stdio: "pipe" }), (error) => error.status === 1);
});
test("signs and verifies only an unchanged manifest without identity or authority claims", async () => {
  const input = fixture(); const plan = planAuditBundle({ repositoryRoot: input.root, manifestPath: input.manifest, bundleId: "release-evidence", coreVersion: "0.4.7", packs: [pack()] }); await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle", plan }); const request = await planAuditBundleSignature({ bundleRoot: join(input.root, "bundle"), algorithm: "test-ed25519", signerKeyId: "test-key" });
  const receipt = await signAuditBundle({ bundleRoot: join(input.root, "bundle"), request, sign: async () => ({ signature: "a".repeat(32), algorithm: "test-ed25519", signerKeyId: "test-key" }) }); const verified = await verifyAuditBundleSignature({ bundleRoot: join(input.root, "bundle"), verify: async () => ({ verified: true }) });
  assert.equal(receipt.assurance, "cryptographic-binding-only"); assert.equal(verified.status, "verified"); assert.equal(verified.assurance, "cryptographic-binding-only");
});
test("invalidates a signature when the manifest changes after signing", async () => {
  const input = fixture(); const plan = planAuditBundle({ repositoryRoot: input.root, manifestPath: input.manifest, bundleId: "release-evidence", coreVersion: "0.4.7", packs: [pack()] }); await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle", plan }); const request = await planAuditBundleSignature({ bundleRoot: join(input.root, "bundle"), algorithm: "test-ed25519", signerKeyId: "test-key" }); await signAuditBundle({ bundleRoot: join(input.root, "bundle"), request, sign: async () => ({ signature: "a".repeat(32), algorithm: "test-ed25519", signerKeyId: "test-key" }) }); writeFileSync(join(input.root, "bundle", "manifest.json"), "{}"); const verified = await verifyAuditBundleSignature({ bundleRoot: join(input.root, "bundle"), verify: async () => ({ verified: true }) }); assert.equal(verified.status, "invalid");
});
function misplacedFixture() {
  const root = mkdtempSync(join(tmpdir(), "audit-bundle-misplaced-")); const id = "bundle-misplaced"; const base = join(root, "specs", id); mkdirSync(base, { recursive: true });
  const files = [["prd.md", "prd"], ["spec.md", "spec"], ["acceptance.md", "acceptance"], ["result.md", "result"]];
  for (const [path, bytes] of files) writeFileSync(join(base, path), bytes);
  const artifacts = [
    { class: "prd", path: `specs/${id}/prd.md`, sha256: hash("prd"), authority: true, mutability: "mutable", retention: "active" },
    { class: "spec", path: `specs/${id}/spec.md`, sha256: hash("spec"), authority: true, mutability: "mutable", retention: "active" },
    { class: "acceptance", path: `specs/${id}/acceptance.md`, sha256: hash("acceptance"), authority: false, mutability: "mutable", retention: "active" },
    { class: "result", path: `specs/${id}/result.md`, sha256: hash("result"), authority: false, mutability: "mutable", retention: "active" },
    { class: "candidate-evidence", path: "specs/other-package/escaped.json", sha256: hash("candidate"), authority: false, mutability: "immutable", retention: "active" },
  ];
  writeFileSync(join(base, "lifecycle.json"), JSON.stringify({ schema: "pipeline.feature-package.v1", feature: { id, rigor: 1 }, state: "completed", artifacts, candidate: { commit: "a".repeat(40), tree: "b".repeat(40) }, supersedes: null }));
  return { root, manifest: `specs/${id}/lifecycle.json` };
}
function illegallyMutableFixture() {
  const input = fixture(); const value = JSON.parse(readFileSync(join(input.root, input.manifest), "utf8"));
  value.artifacts = value.artifacts.map((artifact) => (artifact.class === "candidate-evidence" ? { ...artifact, mutability: "mutable" } : artifact));
  writeFileSync(join(input.root, input.manifest), JSON.stringify(value));
  return input;
}
// P-AC-06: a required artifact whose file is missing must reject the whole
// bundle plan rather than silently building around a hole.
test("P-AC-06 rejects a required artifact whose source file is missing", () => {
  const input = fixture(); unlinkSync(join(input.root, "specs", "bundle-fixture", "result.md"));
  assert.throws(() => planAuditBundle({ repositoryRoot: input.root, manifestPath: input.manifest, bundleId: "release-evidence", coreVersion: "0.4.7", packs: [pack()] }), (error) => error.code === "AB-PACKAGE");
});
// P-AC-06: an artifact path outside its own package (specs/{id}/) is
// misplaced and must reject the plan even though the referenced bytes exist.
test("P-AC-06 rejects a required artifact bound outside its own package (misplaced)", () => {
  const input = misplacedFixture();
  assert.throws(() => planAuditBundle({ repositoryRoot: input.root, manifestPath: input.manifest, bundleId: "release-evidence", coreVersion: "0.4.7", packs: [pack()] }), (error) => error.code === "AB-PACKAGE");
});
// P-AC-06: candidate-evidence is required to be immutable; declaring it
// mutable is an illegally-mutable required artifact and must reject the plan.
test("P-AC-06 rejects a candidate-evidence artifact declared mutable (illegally mutable)", () => {
  const input = illegallyMutableFixture();
  assert.throws(() => planAuditBundle({ repositoryRoot: input.root, manifestPath: input.manifest, bundleId: "release-evidence", coreVersion: "0.4.7", packs: [pack()] }), (error) => error.code === "AB-PACKAGE");
});
// P-AC-06: a source file that changes after planning but before the bundle
// is written is stale relative to the plan's pinned digest.
test("P-AC-06 fails the build when a planned artifact goes stale before the bundle is written", async () => {
  const input = fixture(); const plan = planAuditBundle({ repositoryRoot: input.root, manifestPath: input.manifest, bundleId: "release-evidence", coreVersion: "0.4.7", packs: [pack()] });
  writeFileSync(join(input.root, "specs", "bundle-fixture", "result.md"), "result-changed");
  await assert.rejects(() => buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle", plan }), (error) => error.code === "AB-SOURCE-DIGEST");
});
// P-AC-06: a source file truncated after planning but before the bundle is
// written must be caught the same way, not silently bundled short.
test("P-AC-06 fails the build when a planned artifact is truncated before the bundle is written", async () => {
  const input = fixture(); const plan = planAuditBundle({ repositoryRoot: input.root, manifestPath: input.manifest, bundleId: "release-evidence", coreVersion: "0.4.7", packs: [pack()] });
  writeFileSync(join(input.root, "specs", "bundle-fixture", "result.md"), "re");
  await assert.rejects(() => buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle", plan }), (error) => error.code === "AB-SOURCE-DIGEST");
});
// P-AC-10: a compliance claim must have no channel into a signed bundle,
// including one smuggled through the external signing provider's response.
test("P-AC-10 rejects a compliance claim smuggled through the bundle signing provider response", async () => {
  const input = fixture(); const plan = planAuditBundle({ repositoryRoot: input.root, manifestPath: input.manifest, bundleId: "release-evidence", coreVersion: "0.4.7", packs: [pack()] }); await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle", plan });
  const request = await planAuditBundleSignature({ bundleRoot: join(input.root, "bundle"), algorithm: "test-ed25519", signerKeyId: "test-key" });
  await assert.rejects(() => signAuditBundle({ bundleRoot: join(input.root, "bundle"), request, sign: async () => ({ signature: "a".repeat(32), algorithm: "test-ed25519", signerKeyId: "test-key", complianceCertification: "PCI-DSS" }) }), (error) => error.code === "AB-SIGNATURE-PROVIDER");
});
// P-AC-10: the same closure applies to the verification provider response.
test("P-AC-10 rejects a compliance claim smuggled through the bundle signature verification provider response", async () => {
  const input = fixture(); const plan = planAuditBundle({ repositoryRoot: input.root, manifestPath: input.manifest, bundleId: "release-evidence", coreVersion: "0.4.7", packs: [pack()] }); await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle", plan });
  const request = await planAuditBundleSignature({ bundleRoot: join(input.root, "bundle"), algorithm: "test-ed25519", signerKeyId: "test-key" });
  await signAuditBundle({ bundleRoot: join(input.root, "bundle"), request, sign: async () => ({ signature: "a".repeat(32), algorithm: "test-ed25519", signerKeyId: "test-key" }) });
  await assert.rejects(() => verifyAuditBundleSignature({ bundleRoot: join(input.root, "bundle"), verify: async () => ({ verified: true, complianceCertification: "PCI-DSS" }) }), (error) => error.code === "AB-SIGNATURE-VERIFY-PROVIDER");
});
// E-AC-20: export metadata is optional, narrowed to a profile digest plus the delivery receipt's
// own already-public-safe fields, and carries through the built manifest into a bundle that still
// offline-verifies -- proving the narrowed data is informational, not part of the trust chain.
test("E-AC-20 narrows optional export metadata to a profile digest and the receipt's own fields, and carries it through a verifying bundle", async () => {
  const input = fixture(); const profile = adapterProfile(); const receipt = deliveryReceipt();
  const plan = planAuditBundle({ repositoryRoot: input.root, manifestPath: input.manifest, bundleId: "release-evidence", coreVersion: "0.4.7", packs: [pack()], exportEvidence: { profile, receipt } });
  assert.deepEqual(Object.keys(plan.exportMetadata).sort(), ["profileDigest", "receipt"]);
  assert.equal(plan.exportMetadata.profileDigest, canonicalSha256(profile));
  assert.deepEqual(plan.exportMetadata.receipt, receipt);
  const receipt2 = await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle", plan });
  assert.equal(receipt2.status, "built");
  const manifest = JSON.parse(readFileSync(join(input.root, "bundle", "manifest.json"), "utf8"));
  assert.deepEqual(manifest.exportMetadata, plan.exportMetadata);
  const verified = await verifyAuditBundle({ bundleRoot: join(input.root, "bundle") });
  assert.equal(verified.status, "verified");
});
// E-AC-20: either half of export metadata may be supplied alone.
test("E-AC-20 accepts export metadata with only a profile digest or only a receipt", () => {
  const input = fixture();
  const profileOnly = planAuditBundle({ repositoryRoot: input.root, manifestPath: input.manifest, bundleId: "release-evidence", coreVersion: "0.4.7", packs: [pack()], exportEvidence: { profile: adapterProfile() } });
  assert.deepEqual(Object.keys(profileOnly.exportMetadata), ["profileDigest"]);
  const receiptOnly = planAuditBundle({ repositoryRoot: input.root, manifestPath: input.manifest, bundleId: "release-evidence", coreVersion: "0.4.7", packs: [pack()], exportEvidence: { receipt: deliveryReceipt() } });
  assert.deepEqual(Object.keys(receiptOnly.exportMetadata), ["receipt"]);
});
// E-AC-20: `mappings`/`outbox`/`acknowledgement` must never reach the bundle, including when a
// caller mistakenly passes the whole delivery result where only the receipt sub-object belongs.
test("E-AC-20 rejects export metadata when the receipt looks like the full delivery result instead of the receipt sub-object", () => {
  const input = fixture();
  assert.throws(() => planAuditBundle({ repositoryRoot: input.root, manifestPath: input.manifest, bundleId: "release-evidence", coreVersion: "0.4.7", packs: [pack()], exportEvidence: { receipt: deliveryResult() } }), (error) => error.code === "AB-EXPORT-RECEIPT");
  assert.throws(() => planAuditBundle({ repositoryRoot: input.root, manifestPath: input.manifest, bundleId: "release-evidence", coreVersion: "0.4.7", packs: [pack()], exportEvidence: {} }), (error) => error.code === "AB-EXPORT-METADATA");
  assert.throws(() => planAuditBundle({ repositoryRoot: input.root, manifestPath: input.manifest, bundleId: "release-evidence", coreVersion: "0.4.7", packs: [pack()], exportEvidence: { profile: adapterProfile(), rogue: true } }), (error) => error.code === "AB-EXPORT-METADATA");
});
// E-AC-20: omitting export metadata leaves the plan and manifest exactly as before this feature.
test("E-AC-20 leaves the plan and manifest unchanged when no export metadata is supplied", async () => {
  const input = fixture(); const plan = planAuditBundle({ repositoryRoot: input.root, manifestPath: input.manifest, bundleId: "release-evidence", coreVersion: "0.4.7", packs: [pack()] });
  assert.deepEqual(Object.keys(plan).sort(), ["artifacts", "bundleId", "candidate", "effectivePolicy", "effectivePolicySha256", "schema", "status"]);
  const receipt = await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle", plan });
  assert.equal(receipt.status, "built");
  const manifest = JSON.parse(readFileSync(join(input.root, "bundle", "manifest.json"), "utf8"));
  assert.deepEqual(Object.keys(manifest).sort(), ["artifacts", "bundleId", "candidate", "effectivePolicySha256", "readmeSha256", "schema"]);
});
// Q3 / AC-108: the bundle binds the audited candidate itself, carries the approval trace with its detached proofs, the
// release Verify record and the security scan, and reports every missing item as a typed gap.
const CANDIDATE = { commit: "a".repeat(40), tree: "b".repeat(40) };
const SELECTION_POLICY = { schema: "pipeline.verify-selection.v1", baseline: ["test"], areas: [{ id: "all", paths: ["**"], suites: ["test"] }] };
function evidenceFiles(root, { traceCandidate = CANDIDATE, traceStatus = "traced", verifyCandidate = CANDIDATE, verifyMode = "release", securityCandidate = CANDIDATE, securityFindings = [] } = {}) {
  mkdirSync(join(root, "evidence"), { recursive: true });
  const proof = { schema: "pipeline.po-approval-proof.v1", intentSha256: "c".repeat(64), keyReference: "po-key-1", publicKey: "-----BEGIN PUBLIC KEY-----\nx\n-----END PUBLIC KEY-----\n", signatureBase64: "c2ln" };
  const write = (name, value) => { writeFileSync(join(root, "evidence", name), `${JSON.stringify(value)}\n`); return `evidence/${name}`; };
  const selection = planVerifySelection({ mode: verifyMode, candidateCommit: verifyCandidate.commit, registeredSuiteIds: ["test"], policy: SELECTION_POLICY });
  return {
    traceReportPath: write("trace.json", { schema: "pipeline.human-approval-trace.v1", candidate: traceCandidate, status: traceStatus, counts: {}, rows: [{ kind: "push", verdict: traceStatus, proof }], outOfCandidate: 0, notEnumerated: [] }),
    proofPaths: [{ kind: "push", path: write("push-proof.json", proof) }],
    verifyRecordPath: write("verify.json", { schema: "pipeline.verify-evidence.v0", ...verifyCandidate, candidate: verifyCandidate, exitCode: 0, selection }),
    securityScanPath: write("security.json", { schema: "pipeline.security-evidence.v0", candidate: securityCandidate, findings: securityFindings, exitCode: 0 }),
  };
}
const planWith = (input, extra) => planAuditBundle({ repositoryRoot: input.root, manifestPath: input.manifest, bundleId: "release-evidence", coreVersion: "0.4.7", packs: [pack()], ...extra });
test("Q3 the bundle carries the trace, the detached proof, the release Verify record and the security scan, bound to the audited candidate", async () => {
  const input = fixture(); const plan = planWith(input, { candidate: CANDIDATE, evidence: evidenceFiles(input.root) });
  assert.deepEqual(plan.evidence.items.map((entry) => `${entry.item}:${entry.status}`), ["approval-trace:carried", "approval-proofs:push:carried", "verify-record:carried", "security-scan:carried"]);
  assert.ok(plan.evidence.items.every((entry) => entry.code === null)); assert.equal(plan.evidence.traceStatus, "traced");
  await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle", plan });
  const manifest = JSON.parse(readFileSync(join(input.root, "bundle", "manifest.json"), "utf8"));
  assert.equal(manifest.candidate.commit, CANDIDATE.commit); assert.equal(manifest.candidate.tree, CANDIDATE.tree);
  assert.deepEqual(manifest.artifacts.slice(5).map((entry) => entry.path.replace(/^artifacts\/\d{3}-/u, "")), ["approval-trace", "approval-proof", "verify-record", "security-scan"]);
  assert.match(readFileSync(join(input.root, "bundle", "README.md"), "utf8"), /Human approval evidence/u);
  assert.equal((await verifyAuditBundle({ bundleRoot: join(input.root, "bundle") })).status, "verified");
  writeFileSync(join(input.root, "bundle", manifest.artifacts[8].path), "tampered");
  assert.ok((await verifyAuditBundle({ bundleRoot: join(input.root, "bundle") })).findings.some((finding) => finding.startsWith("AB-DIGEST")));
});
test("Q3 a missing item is a typed gap, never silently skipped", () => {
  const input = fixture(); const plan = planWith(input, { candidate: CANDIDATE, evidence: {} });
  assert.deepEqual(plan.evidence.items.map((entry) => `${entry.item}:${entry.status}:${entry.code}`), ["approval-trace:gap:NOT-REFERENCED", "approval-proofs:gap:NOT-REFERENCED", "verify-record:gap:NOT-REFERENCED", "security-scan:gap:NOT-REFERENCED"]);
  assert.equal(plan.artifacts.length, 5); assert.equal(plan.evidence.traceStatus, null);
});
// C22B (CGR-13, CGF-03, AC-108): the README counts the product commits and the evidence commits of the feature range apart, from a build input that is NOT a manifest field
// (the manifest and its keys are hashed by the verifier and the bindings), and says where the independence of a Critic round is recorded instead of restating it.
test("C22B CGR-13 the README states product and evidence commits separately without touching the manifest, and the bundle still verifies offline", async () => {
  const input = fixture(); const plan = planAuditBundle({ repositoryRoot: input.root, manifestPath: input.manifest, bundleId: "release-evidence", coreVersion: "0.4.7", packs: [pack()] });
  await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle", plan, commitSplit: { schema: "pipeline.close-commit-split.v1", status: "counted", base: null, rangeSource: "first-commit-touching-feature-directory", product: 3, evidence: 5, total: 8 } });
  const readme = readFileSync(join(input.root, "bundle", "README.md"), "utf8");
  assert.match(readme, /## Commits of the feature range/u); assert.match(readme, /3 product commit\(s\)/u); assert.match(readme, /5 evidence commit\(s\)/u);
  const manifest = JSON.parse(readFileSync(join(input.root, "bundle", "manifest.json"), "utf8"));
  assert.deepEqual(Object.keys(manifest).sort(), ["artifacts", "bundleId", "candidate", "effectivePolicySha256", "readmeSha256", "schema"], "no manifest field was added");
  assert.equal((await verifyAuditBundle({ bundleRoot: join(input.root, "bundle") })).status, "verified");
  await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle-unavailable", plan, commitSplit: { schema: "pipeline.close-commit-split.v1", status: "unavailable", reason: "git log failed" } });
  const absent = readFileSync(join(input.root, "bundle-unavailable", "README.md"), "utf8");
  assert.match(absent, /could not be counted/u); assert.doesNotMatch(absent, /product commit\(s\)/u, "no count is invented");
  await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle-plain", plan });
  assert.doesNotMatch(readFileSync(join(input.root, "bundle-plain", "README.md"), "utf8"), /Commits of the feature range/u, "a caller that passes no split gets the README it always got, apart from the assurance sentence");
});
test("C22B CGF-03 the README does not restate the assurance of a Critic round: it points at the receipt of each round", async () => {
  const input = fixture(); const plan = planAuditBundle({ repositoryRoot: input.root, manifestPath: input.manifest, bundleId: "release-evidence", coreVersion: "0.4.7", packs: [pack()] });
  await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle", plan });
  const readme = readFileSync(join(input.root, "bundle", "README.md"), "utf8");
  assert.match(readme, /freshContext/u); assert.match(readme, /caller-authored-fallback/u); assert.match(readme, /receipt\.json/u); assert.match(readme, /states no independence of its own/u);
});
// C22 (CGR-12, AC-108): every Critic round report of the feature travels in the bundle; a round whose report was never exported (it lived only in a scratch directory) is a typed gap the README names.
test("C22 CGR-12 the bundle carries every Critic round report, names a round without a readable report, and verifies offline", async () => {
  const input = fixture(); const [one, two, three] = ["a", "b", "c"].map((letter) => letter.repeat(32));
  mkdirSync(join(input.root, "evidence"), { recursive: true }); writeFileSync(join(input.root, "evidence/round-one.md"), "# round one\n");
  const plan = planWith(input, { candidate: CANDIDATE, evidence: { criticReports: [{ packetId: one, path: "evidence/round-one.md" }, { packetId: two, path: null }, { packetId: three, path: "evidence/missing.md" }] } });
  assert.deepEqual(plan.evidence.items.map((entry) => `${entry.item}:${entry.status}:${entry.code}`), [`critic-report:${one}:carried:null`, `critic-report:${two}:gap:REPORT-NOT-EXPORTED`, `critic-report:${three}:gap:UNREADABLE`], "no approval item is invented when only reports are named");
  await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle", plan });
  const readme = readFileSync(join(input.root, "bundle", "README.md"), "utf8");
  assert.match(readme, /Critic round reports/u); assert.ok(readme.includes(two) && readme.includes("REPORT-NOT-EXPORTED") && readme.includes(three) && readme.includes("UNREADABLE"), "the README names what is missing");
  const manifest = JSON.parse(readFileSync(join(input.root, "bundle", "manifest.json"), "utf8"));
  assert.equal((await verifyAuditBundle({ bundleRoot: join(input.root, "bundle") })).status, "verified");
  writeFileSync(join(input.root, "bundle", manifest.artifacts.at(-1).path), "tampered");
  assert.ok((await verifyAuditBundle({ bundleRoot: join(input.root, "bundle") })).findings.some((finding) => finding.startsWith("AB-DIGEST")));
  assert.throws(() => planWith(fixture(), { evidence: { criticReports: [{ packetId: "../x", path: null }] } }), (error) => error.code === "AB-EVIDENCE-INPUT");
});
// C28 (AC-108, WSL run): briefings, dispatch records and the security result stayed untracked, so the tracked bundle could not show them. What already existed: the signed proofs, the
// final Verify and Security records (follow-up lists under proofs/) and the Critic reports. The gap built here: each dispatch briefing's text with its digest and the dispatch records,
// redacted, as ONE bundle artifact (one evidence item, so no item limit is reachable), written by the close before the audit request.
const sha = (value) => createHash("sha256").update(value).digest("hex");
function dispatchRecord(taskId, extra = {}) {
  return { record: { taskId, schema: "pipeline.dispatch-record.v4", runner: "claude", agentType: "goldfish-deep", model: "claude-sonnet-5-5", effort: "high", rulesetSha: "r".repeat(64), dispatcher: "elephant", candidateCommit: "a".repeat(40), commits: [], outcome: "succeeded", outcomeClassification: { kind: "authored-commit" }, resultSha256: null, report: { changedFiles: ["plugins/pipeline-core/lib/x.mjs"] }, ...extra } };
}
const FEATURE_ID = "release-evidence";
// C28e (Codex test run, PO 2026-11-13): the projection no longer carries briefing text; a found briefing is `digest-only` with its source digest.
test("C28 / C28e the projection carries each found briefing as its digest only, never its text, and names every gap per dispatch", () => {
  const plain = "## Briefing\nTouch only plugins/pipeline-core/lib/x.mjs.\n"; const pathy = "Read /home/someone/src/repo/file.md and C:\\Users\\someone\\x.txt first.\n"; const secret = `token ghp_${"A".repeat(30)} here\n`;
  const briefings = new Map([
    ["D-PLAIN", [{ sha256: sha(plain), path: "scratch/a.md", text: plain, itemId: `${FEATURE_ID}.one` }]],
    ["D-PATH", [{ sha256: sha(pathy), path: "scratch/b.md", text: pathy, itemId: null }]],
    ["D-SECRET", [{ sha256: sha(secret), path: "scratch/c.md", text: secret, itemId: null }]],
    ["D-OTHER", [{ sha256: sha("o"), path: "scratch/d.md", text: "o", itemId: "another-feature.item" }]],
  ]);
  const records = [dispatchRecord("D-PLAIN"), dispatchRecord("D-PATH"), dispatchRecord("D-SECRET"), dispatchRecord("D-OTHER"), dispatchRecord("D-ATTESTED", { attestation: { briefingSha256: "9".repeat(64) } }), dispatchRecord("D-NONE")];
  const projection = projectCloseDispatches({ featureId: FEATURE_ID, records, briefings });
  const by = Object.fromEntries(projection.dispatches.map((entry) => [entry.taskId, entry]));
  assert.deepEqual(Object.keys(by).sort(), ["D-ATTESTED", "D-NONE", "D-PATH", "D-PLAIN", "D-SECRET"], "a dispatch whose briefing names another feature's item is not this feature's");
  for (const [taskId, text] of [["D-PLAIN", plain], ["D-PATH", pathy], ["D-SECRET", secret]]) {
    assert.deepEqual(by[taskId].briefing, { status: "digest-only", code: null, sourceSha256: sha(text), textSha256: null, text: null }, `${taskId}: only the digest of the briefing bytes`);
  }
  assert.ok(!JSON.stringify(projection).includes("Touch only"), "no briefing text is anywhere in the projection");
  assert.deepEqual({ status: by["D-ATTESTED"].briefing.status, code: by["D-ATTESTED"].briefing.code, sourceSha256: by["D-ATTESTED"].briefing.sourceSha256 }, { status: "gap", code: "BRIEFING-TEXT-UNAVAILABLE", sourceSha256: "9".repeat(64) });
  assert.deepEqual({ status: by["D-NONE"].briefing.status, code: by["D-NONE"].briefing.code }, { status: "gap", code: "BRIEFING-NOT-FOUND" });
  assert.doesNotThrow(() => denyPrivateAbsolutePaths(projection, "projection"), "no absolute host path is anywhere in the projection");
  assert.ok(!JSON.stringify(projection).includes("ghp_"), "no secret-shaped value is anywhere in the projection");
  assert.equal(by["D-PLAIN"].record.taskId, "D-PLAIN"); assert.equal(by["D-PLAIN"].record.outcome, "succeeded");
  const many = projectCloseDispatches({ featureId: FEATURE_ID, records: Array.from({ length: 250 }, (_, index) => dispatchRecord(`D-${String(index).padStart(3, "0")}`)), briefings: new Map() });
  assert.equal(many.dispatches.length, 200); assert.ok(many.gaps.some((gap) => gap.code === "DISPATCH-LIST-TRUNCATED" && gap.count === 50), "the cut is a typed gap, not silence");
  assert.ok(closeDispatchProjectionBytes(projection).toString("utf8").endsWith("\n"));
});
test("C49 projectCloseDispatches disambiguates identical scratch briefing copies and attested digests while keeping conflicting unattested copies BRIEFING-AMBIGUOUS", () => {
  const copyText = "## Briefing\nExact copy.\n";
  const draftText = "## Briefing\nEarlier draft.\n";
  const finalText = "## Briefing\nAttested final.\n";
  const briefings = new Map([
    ["D-DUP", [
      { sha256: sha(copyText), path: "scratch/d-dup.md", text: copyText, itemId: null },
      { sha256: sha(copyText), path: "scratch/briefing-d-dup.md", text: copyText, itemId: null },
    ]],
    ["D-ATT-DISAMBIG", [
      { sha256: sha(draftText), path: "scratch/d-att-draft.md", text: draftText, itemId: null },
      { sha256: sha(finalText), path: "scratch/d-att-final.md", text: finalText, itemId: null },
    ]],
    ["D-CONFLICT", [
      { sha256: sha(draftText), path: "scratch/d-conflict-1.md", text: draftText, itemId: null },
      { sha256: sha(finalText), path: "scratch/d-conflict-2.md", text: finalText, itemId: null },
    ]],
  ]);
  const records = [
    dispatchRecord("D-DUP"),
    dispatchRecord("D-ATT-DISAMBIG", { attestation: { briefingSha256: sha(finalText) } }),
    dispatchRecord("D-CONFLICT"),
  ];
  const projection = projectCloseDispatches({ featureId: FEATURE_ID, records, briefings });
  const by = Object.fromEntries(projection.dispatches.map((entry) => [entry.taskId, entry]));
  assert.deepEqual(by["D-DUP"].briefing, { status: "digest-only", code: null, sourceSha256: sha(copyText), textSha256: null, text: null });
  assert.deepEqual(by["D-ATT-DISAMBIG"].briefing, { status: "digest-only", code: null, sourceSha256: sha(finalText), textSha256: null, text: null });
  assert.deepEqual(by["D-CONFLICT"].briefing, { status: "gap", code: "BRIEFING-AMBIGUOUS", sourceSha256: null, textSha256: null, text: null });
});
// C29 R13 (AGY run 3; PO tile 2026-11-13): the dispatch record files stay git-ignored, so each projected dispatch names the digest of its exact record bytes.
test("C29-R13 each projected dispatch names the path and digest of its local record file; the close's own reader supplies them", () => {
  const root = mkdtempSync(join(tmpdir(), "c29-r13-"));
  try {
    mkdirSync(join(root, "evidence"), { recursive: true });
    // A valid terminal v3 record (the shape the preflight's N33B fixture writes): the reader skips anything its validator refuses.
    const record = { schema: "pipeline.dispatch-record.v3", taskId: "D-FILE", agentType: "default", model: "gpt-5.6-luna", effort: "medium", rulesetSha: "b7797309cf6abe175fd52b0a8749d82b43714ea0", dispatcher: "elephant", outcome: "completed", commits: ["a".repeat(40)], candidateCommit: "a".repeat(40), resultSha256: "a".repeat(64), log: [{ phase: "implement", toolUseCount: 1 }], report: { text: "done", changedFiles: ["specs/spec.md"] }, criticRequired: { schema: "pipeline.critic-required-decision.v1", trigger: { schema: "pipeline.critic-trigger-input.v1", rigorLevel: 2, riskClass: "high", riskFlag: true, diff: { mechanical: false, architecture: false, guardrails: true, security: false } }, appliedRow: "T1" } };
    const bytes = `${JSON.stringify(record)}\n`;
    writeFileSync(join(root, "evidence", "dispatch-record-D-FILE.json"), bytes);
    const inputs = readCloseDispatchInputs(root);
    const projection = projectCloseDispatches({ featureId: FEATURE_ID, ...inputs });
    assert.equal(projection.dispatches.length, 1, JSON.stringify(projection.gaps));
    assert.deepEqual(projection.dispatches[0].recordSource, { path: "evidence/dispatch-record-D-FILE.json", sha256: sha(bytes) });
    assert.equal(projectCloseDispatches({ featureId: FEATURE_ID, records: [dispatchRecord("D-BARE")] }).dispatches[0].recordSource, null, "no source given, none invented");
  } finally { rmSync(root, { recursive: true, force: true }); }
});
function projectionBundle(input, projection) {
  mkdirSync(join(input.root, "evidence"), { recursive: true }); writeFileSync(join(input.root, "evidence/dispatch-projection.json"), closeDispatchProjectionBytes(projection));
  return planWith(input, { candidate: CANDIDATE, evidence: { dispatchProjectionPath: "evidence/dispatch-projection.json" } });
}
test("C28 the bundle carries the dispatch projection as one evidence item, verifies offline, and refuses an inconsistent or unredacted projection", async () => {
  const input = fixture(); const text = "Briefing text.\n";
  const projection = projectCloseDispatches({ featureId: FEATURE_ID, records: [dispatchRecord("D-ONE")], briefings: new Map([["D-ONE", [{ sha256: sha(text), path: "scratch/a.md", text, itemId: null }]]]) });
  const plan = projectionBundle(input, projection);
  assert.deepEqual(plan.evidence.items.map((entry) => `${entry.item}:${entry.status}:${entry.code}`), ["dispatch-projection:carried:null"], "only the named item: no approval item is invented");
  await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle", plan });
  assert.match(readFileSync(join(input.root, "bundle", "README.md"), "utf8"), /Dispatch projection/u);
  assert.equal((await verifyAuditBundle({ bundleRoot: join(input.root, "bundle") })).status, "verified");
  // A producer that bound a text to a digest it does not hash to, or carried an absolute path, is caught offline even though the artifact digest is consistent with the manifest.
  // A bundle a former close wrote with a carried text still verifies (C28e keeps the older statuses readable).
  const legacy = structuredClone(projection); legacy.dispatches[0].briefing = { status: "carried", code: null, sourceSha256: sha(text), textSha256: sha(text), text };
  const fourth = fixture(); await buildAuditBundle({ repositoryRoot: fourth.root, outputPath: "bundle", plan: projectionBundle(fourth, legacy) });
  assert.equal((await verifyAuditBundle({ bundleRoot: join(fourth.root, "bundle") })).status, "verified", "a legacy carried projection verifies");
  const broken = structuredClone(projection); broken.dispatches[0].briefing.text = "Another text.\n";
  const inconsistent = projectionBundle(fixture(), broken); const second = fixture(); const badPlan = projectionBundle(second, broken);
  assert.ok(inconsistent.evidence.items.length === 1 && badPlan.evidence.items.length === 1);
  await buildAuditBundle({ repositoryRoot: second.root, outputPath: "bundle", plan: badPlan });
  assert.deepEqual((await verifyAuditBundle({ bundleRoot: join(second.root, "bundle") })).findings, ["AB-DISPATCH-PROJECTION"]);
  const leaky = structuredClone(projection); leaky.dispatches[0].record.changedFiles = ["/home/someone/x.mjs"];
  const third = fixture(); await buildAuditBundle({ repositoryRoot: third.root, outputPath: "bundle", plan: projectionBundle(third, leaky) });
  assert.deepEqual((await verifyAuditBundle({ bundleRoot: join(third.root, "bundle") })).findings, ["AB-DISPATCH-PROJECTION"]);
  const unreadable = planWith(fixture(), { candidate: CANDIDATE, evidence: { dispatchProjectionPath: "evidence/absent.json" } });
  assert.deepEqual(unreadable.evidence.items.map((entry) => `${entry.item}:${entry.status}:${entry.code}`), ["dispatch-projection:gap:UNREADABLE"]);
});
// C67-TD T22: the released Critic rounds the close writes (evidence/critic/released-rounds.json) are carried by the bundle under their own item.
test("C67-TD T22: the bundle carries released-rounds.json as critic-released-rounds, names it in the README, verifies, and codes an unreadable file as a gap", async () => {
  const input = fixture();
  mkdirSync(join(input.root, "evidence/critic"), { recursive: true });
  writeFileSync(join(input.root, "evidence/critic/released-rounds.json"), `${JSON.stringify({ schema: "pipeline.critic-released-rounds.v1", featureId: "x", rounds: [] })}\n`);
  const plan = planWith(input, { candidate: CANDIDATE, evidence: { releasedRoundsPath: "evidence/critic/released-rounds.json" } });
  assert.deepEqual(plan.evidence.items.map((entry) => `${entry.item}:${entry.status}:${entry.code}`), ["critic-released-rounds:carried:null"], "only the named item: no approval item is invented");
  await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle", plan });
  const readme = readFileSync(join(input.root, "bundle", "README.md"), "utf8");
  assert.match(readme, /critic-released-rounds: carried/u);
  assert.doesNotMatch(readme, /## Human approval evidence/u, "a released-rounds item is no approval evidence");
  assert.equal((await verifyAuditBundle({ bundleRoot: join(input.root, "bundle") })).status, "verified");
  const absent = planWith(fixture(), { candidate: CANDIDATE, evidence: { releasedRoundsPath: "evidence/critic/absent.json" } });
  assert.deepEqual(absent.evidence.items.map((entry) => `${entry.item}:${entry.status}:${entry.code}`), ["critic-released-rounds:gap:UNREADABLE"]);
});
// ADR-0096 (D248): the close's list of gate-definition changes is its own bundle section, carried only when every change is proven and the list ends at the candidate.
function gateChangesBundle(input, record) {
  mkdirSync(join(input.root, "evidence"), { recursive: true }); writeFileSync(join(input.root, "evidence/gate-changes.json"), `${JSON.stringify(record)}\n`);
  return planWith(input, { candidate: CANDIDATE, evidence: { gateChangesRecordPath: "evidence/gate-changes.json" } });
}
test("ADR-0096 the bundle carries the gate-definition change list, codes a labelled proof, and refuses an unproven or foreign list", async () => {
  const change = (proof) => ({ commit: "a".repeat(40), parent: "b".repeat(40), path: "project/pipeline.json", change: "M", blobSha256: "c".repeat(64), ruleId: "GS-11", proof });
  const record = (changes, extra = {}) => ({ schema: "pipeline.gate-definition-changes.v1", status: "proven", base: null, head: CANDIDATE.commit, changes, unproven: [], ...extra });
  const input = fixture();
  const signed = gateChangesBundle(input, record([change({ kind: "human-guard-override", ref: "e".repeat(64), label: null })]));
  assert.deepEqual(signed.evidence.items.map((entry) => `${entry.item}:${entry.status}:${entry.code}`), ["gate-changes:carried:null"], "only the named item: no approval item is invented");
  await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle", plan: signed });
  assert.match(readFileSync(join(input.root, "bundle", "README.md"), "utf8"), /## Gate-definition changes/u);
  assert.equal((await verifyAuditBundle({ bundleRoot: join(input.root, "bundle") })).status, "verified");
  const labelled = gateChangesBundle(fixture(), record([change({ kind: "po-acknowledgement", ref: "f".repeat(64), label: "acknowledged after the fact" })]));
  assert.deepEqual(labelled.evidence.items.map((entry) => `${entry.item}:${entry.status}:${entry.code}`), ["gate-changes:carried:GATE-CHANGE-LABELLED"]);
  // C48: verify-replacement (ADR-0100) emitted by gate-definition-changes.mjs must be carried, not gap:UNREADABLE.
  const verifyReplaced = gateChangesBundle(fixture(), record([change({ kind: "verify-replacement", ref: "1".repeat(64), label: null })]));
  assert.deepEqual(verifyReplaced.evidence.items.map((entry) => `${entry.item}:${entry.status}:${entry.code}`), ["gate-changes:carried:null"]);
  const unproven = gateChangesBundle(fixture(), record([change(null)], { status: "unproven", unproven: [change(null)] }));
  assert.deepEqual(unproven.evidence.items.map((entry) => `${entry.item}:${entry.status}:${entry.code}`), ["gate-changes:gap:UNREADABLE"], "an unproven list never reaches a bundle as carried");
  const foreign = gateChangesBundle(fixture(), record([], { head: "9".repeat(40) }));
  assert.deepEqual(foreign.evidence.items.map((entry) => `${entry.item}:${entry.status}:${entry.code}`), ["gate-changes:gap:OTHER-CANDIDATE"]);
});
test("C99-A: gate-changes carries GS-16 design-approval proof as carried:null instead of gap:UNREADABLE", async () => {
  const input = fixture();
  try {
    const gs16Change = { commit: "a".repeat(40), parent: "b".repeat(40), path: "architecture/boundary-policy.json", change: "M", blobSha256: "c".repeat(64), ruleId: "GS-16", proof: { kind: "design-approval", ref: "d".repeat(64), label: null } };
    const gs16Record = { schema: "pipeline.gate-definition-changes.v1", status: "proven", base: null, head: CANDIDATE.commit, changes: [gs16Change], unproven: [] };
    const plan = gateChangesBundle(input, gs16Record);
    assert.deepEqual(plan.evidence.items.map((entry) => `${entry.item}:${entry.status}:${entry.code}`), ["gate-changes:carried:null"]);
    await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle", plan });
    assert.match(readFileSync(join(input.root, "bundle", "README.md"), "utf8"), /gate-changes: carried/u);
    assert.equal((await verifyAuditBundle({ bundleRoot: join(input.root, "bundle") })).status, "verified");
  } finally { rmSync(input.root, { recursive: true, force: true }); }
});
// C28c (PO decision 2026-11-11): the SBOM the close records is its own bundle section: the record, then the two documents it names, bound by digest and re-checked offline.
const LOCK = JSON.stringify({ lockfileVersion: 3, packages: { "": {}, "node_modules/left-pad": { version: "1.3.0" } } });
function sbomBundle(input, files, mutate = (value) => value) {
  const closed = closeSbom({ featureId: FEATURE_ID, evidenceDir: "evidence", tracked: Object.keys(files), read: (path) => files[path] ?? null, ...mutate({}) });
  for (const file of closed.files) { mkdirSync(join(input.root, "evidence/sbom"), { recursive: true }); writeFileSync(join(input.root, file.path), file.text); }
  return { closed, plan: planWith(input, { candidate: CANDIDATE, evidence: { sbomRecordPath: "evidence/sbom/record.json" } }) };
}
test("C28c the bundle carries the SBOM record and its documents, names the section, and verifies offline", async () => {
  const input = fixture(); const { closed, plan } = sbomBundle(input, { "package-lock.json": LOCK });
  assert.equal(closed.record.status, "complete");
  assert.deepEqual(plan.evidence.items.map((entry) => `${entry.item}:${entry.status}:${entry.code}`), ["sbom:carried:null", "sbom-document:cyclonedx-json:carried:null", "sbom-document:spdx-json:carried:null"], "only the SBOM items: no approval item is invented");
  await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle", plan });
  assert.match(readFileSync(join(input.root, "bundle", "README.md"), "utf8"), /## Software bill of materials/u);
  assert.equal((await verifyAuditBundle({ bundleRoot: join(input.root, "bundle") })).status, "verified");
});
test("C28c a not-applicable and an overridden record are carried with their code named", async () => {
  const none = fixture(); const empty = sbomBundle(none, { "src/a.js": "x" });
  assert.deepEqual(empty.plan.evidence.items.map((entry) => `${entry.item}:${entry.code}`), ["sbom:SBOM-NOT-APPLICABLE"]);
  await buildAuditBundle({ repositoryRoot: none.root, outputPath: "bundle", plan: empty.plan });
  assert.equal((await verifyAuditBundle({ bundleRoot: join(none.root, "bundle") })).status, "verified");
  const over = fixture(); const gap = signedOverrideBundle(over, { "package-lock.json": LOCK, "yarn.lock": "x" });
  assert.deepEqual(gap.plan.evidence.items.map((entry) => `${entry.item}:${entry.status}:${entry.code}`), ["sbom:carried:SBOM-OVERRIDDEN", "sbom-document:cyclonedx-json:carried:null", "sbom-document:spdx-json:carried:null", "sbom-override:request:carried:null", "sbom-override:proof:carried:null"]);
  await buildAuditBundle({ repositoryRoot: over.root, outputPath: "bundle", plan: gap.plan });
  assert.equal((await verifyAuditBundle({ bundleRoot: join(over.root, "bundle") })).status, "verified");
  assert.match(readFileSync(join(over.root, "bundle", "README.md"), "utf8"), /SBOM-OVERRIDDEN/u);
});
// The PO's signed override: the bundle carries the request and the proof and the offline verifier checks the signature and what it binds.
function signedOverrideBundle(input, files, { keyReference = "po-key", edit = (request) => request } = {}) {
  const read = (path) => files[path] ?? null; const base = { featureId: FEATURE_ID, evidenceDir: "evidence", tracked: Object.keys(files), read };
  const blocked = closeSbom(base).blocks;
  const request = edit(createSbomOverrideRequest({ featureId: FEATURE_ID, blocked, candidate: { commit: "1".repeat(40), tree: "2".repeat(40) } }));
  const { publicKey, privateKey } = generateKeyPairSync("ed25519"); const pem = publicKey.export({ type: "spki", format: "pem" });
  const proof = { schema: "pipeline.po-approval-proof.v1", intentSha256: request.approvalIntent.sha256, keyReference, publicKey: pem, signatureBase64: cryptoSign(null, Buffer.from(request.approvalIntent.sha256, "utf8"), privateKey).toString("base64") };
  const authority = { kind: "po-signature", keyReference, intentSha256: request.intentSha256, proofSha256: verifyPoApprovalProof({ intent: request.approvalIntent, trustPolicy: { keyReference, publicKeySha256: hash(pem) }, proof }).proofSha256, candidateCommit: "1".repeat(40) };
  const closed = closeSbom({ ...base, override: "accepted by signature", authority, actor: "po" });
  mkdirSync(join(input.root, "evidence/sbom"), { recursive: true });
  for (const file of closed.files) writeFileSync(join(input.root, file.path), file.text);
  writeFileSync(join(input.root, "evidence/sbom/override-request.json"), `${JSON.stringify(request, null, 2)}\n`); writeFileSync(join(input.root, "evidence/sbom/override-proof.json"), `${JSON.stringify(proof, null, 2)}\n`);
  return { closed, plan: planWith(input, { candidate: CANDIDATE, evidence: { sbomRecordPath: "evidence/sbom/record.json" } }) };
}
test("C28c a signed override that does not hold offline is found: other findings in the request, a key the record does not name, a missing proof", async () => {
  const files = { "package-lock.json": LOCK, "yarn.lock": "x" };
  const tampered = async (options, mutate = () => {}) => {
    const input = fixture(); signedOverrideBundle(input, files, options); mutate(input);
    const plan = planWith(input, { candidate: CANDIDATE, evidence: { sbomRecordPath: "evidence/sbom/record.json" } });
    await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle", plan });
    return (await verifyAuditBundle({ bundleRoot: join(input.root, "bundle") })).findings;
  };
  assert.deepEqual(await tampered({}), [], "an honest signed override verifies");
  // A request that names other findings than the record covered (it re-derives, so only the binding to the record catches it).
  assert.ok((await tampered({ edit: (request) => createSbomOverrideRequest({ featureId: FEATURE_ID, blocked: [{ ...request.blocked[0], path: "other.lock" }], candidate: request.candidate }) })).includes("AB-SBOM-OVERRIDE"));
  // A request that no longer re-derives from its own fields.
  assert.ok((await tampered({ edit: (request) => ({ ...request, featureId: "another-feature" }) })).includes("AB-SBOM-OVERRIDE"));
  // A proof whose signature does not match: replace the carried proof file's signature before the bundle is built.
  const forged = await tampered({}, (input) => { const path = join(input.root, "evidence/sbom/override-proof.json"); const proof = JSON.parse(readFileSync(path, "utf8")); writeFileSync(path, `${JSON.stringify({ ...proof, signatureBase64: Buffer.from("forged").toString("base64") }, null, 2)}\n`); });
  assert.ok(forged.includes("AB-SBOM-OVERRIDE"));
  // A missing proof file is a typed gap in the plan, never a silent pass.
  const input = fixture(); signedOverrideBundle(input, files); rmSync(join(input.root, "evidence/sbom/override-proof.json"));
  const plan = planWith(input, { candidate: CANDIDATE, evidence: { sbomRecordPath: "evidence/sbom/record.json" } });
  assert.ok(plan.evidence.items.some((entry) => entry.item === "sbom-override:proof" && entry.status === "gap" && entry.code === "UNREADABLE"));
  await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle", plan });
  assert.ok((await verifyAuditBundle({ bundleRoot: join(input.root, "bundle") })).findings.includes("AB-SBOM-OVERRIDE"));
});
test("C28c an unreadable record or a document that does not match its recorded digest is a typed gap; a damaged carried document is found offline", async () => {
  const absent = planWith(fixture(), { candidate: CANDIDATE, evidence: { sbomRecordPath: "evidence/sbom/absent.json" } });
  assert.deepEqual(absent.evidence.items.map((entry) => `${entry.item}:${entry.status}:${entry.code}`), ["sbom:gap:UNREADABLE"]);
  const input = fixture(); const { plan } = sbomBundle(input, { "package-lock.json": LOCK });
  writeFileSync(join(input.root, "evidence/sbom/spdx.json"), "{}\n");
  const changed = planWith(input, { candidate: CANDIDATE, evidence: { sbomRecordPath: "evidence/sbom/record.json" } });
  assert.deepEqual(changed.evidence.items.map((entry) => `${entry.item}:${entry.status}:${entry.code}`), ["sbom:carried:null", "sbom-document:cyclonedx-json:carried:null", "sbom-document:spdx-json:gap:UNREADABLE"]);
  const second = fixture(); const built = sbomBundle(second, { "package-lock.json": LOCK });
  await buildAuditBundle({ repositoryRoot: second.root, outputPath: "bundle", plan: built.plan });
  const bundle = join(second.root, "bundle"); const manifest = JSON.parse(readFileSync(join(bundle, "manifest.json"), "utf8")); const target = manifest.artifacts.find((entry) => entry.path.endsWith("sbom-document")).path;
  const forged = Buffer.from("{\"bomFormat\":\"x\"}\n"); writeFileSync(join(bundle, target), forged);
  manifest.artifacts = manifest.artifacts.map((entry) => entry.path === target ? { ...entry, sha256: hash(forged) } : entry); writeFileSync(join(bundle, "manifest.json"), `${JSON.stringify(manifest)}\n`);
  const findings = (await verifyAuditBundle({ bundleRoot: bundle })).findings;
  assert.ok(findings.some((finding) => finding.startsWith("AB-SBOM-DOCUMENT")), findings.join(","));
  assert.ok(plan.evidence.items.length === 3);
});
test("Q3 evidence bound to another candidate or not passing is a typed gap and is not carried", () => {
  const other = { commit: "e".repeat(40), tree: "f".repeat(40) }; const input = fixture();
  const plan = planWith(input, { evidence: { ...evidenceFiles(input.root, { traceCandidate: other, verifyCandidate: other, securityCandidate: other }) } });
  assert.deepEqual(plan.evidence.items.filter((entry) => entry.status === "gap").map((entry) => `${entry.item}:${entry.code}`), ["approval-trace:OTHER-CANDIDATE", "verify-record:OTHER-CANDIDATE", "security-scan:OTHER-CANDIDATE"]);
  const input2 = fixture(); const plan2 = planWith(input2, { evidence: evidenceFiles(input2.root, { verifyMode: "candidate", securityFindings: [{ id: "x" }] }) });
  assert.deepEqual(plan2.evidence.items.filter((entry) => entry.status === "gap").map((entry) => `${entry.item}:${entry.code}`), ["verify-record:NOT-RELEASE-VERIFY", "security-scan:NOT-PASSING"]);
});
test("Q3 an untraceable or attribution-only trace is carried with its verdict named, not hidden", () => {
  const input = fixture(); const plan = planWith(input, { evidence: evidenceFiles(input.root, { traceStatus: "untraceable" }) });
  assert.equal(plan.evidence.traceStatus, "untraceable"); assert.equal(plan.evidence.items[0].code, "TRACE-UNTRACEABLE");
  const input2 = fixture(); assert.equal(planWith(input2, { evidence: evidenceFiles(input2.root, { traceStatus: "attribution-only" }) }).evidence.items[0].code, "TRACE-ATTRIBUTION-ONLY");
});
test("Q3 the bundle binds the audited candidate, not its parent, and refuses a different candidate", () => {
  const input = fixture(); assert.equal(planWith(input, { candidate: CANDIDATE }).candidate.commit, CANDIDATE.commit);
  for (const wrong of [{ commit: "9".repeat(40), tree: CANDIDATE.tree }, { commit: CANDIDATE.commit, tree: "9".repeat(40) }, { commit: CANDIDATE.commit }]) assert.throws(() => planWith(input, { candidate: wrong }), (error) => error.code === "AB-CANDIDATE-MISMATCH");
});
test("Q3 verification rejects a carried trace that is bound to another commit than the manifest", async () => {
  const input = fixture(); const plan = planWith(input, { evidence: evidenceFiles(input.root) }); await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle", plan });
  const bundle = join(input.root, "bundle"); const manifest = JSON.parse(readFileSync(join(bundle, "manifest.json"), "utf8")); const tracePath = manifest.artifacts.find((entry) => entry.path.endsWith("approval-trace")).path;
  const forged = Buffer.from(`${JSON.stringify({ schema: "pipeline.human-approval-trace.v1", candidate: { commit: "e".repeat(40), tree: "f".repeat(40) }, status: "traced", rows: [] })}\n`); writeFileSync(join(bundle, tracePath), forged);
  manifest.artifacts = manifest.artifacts.map((entry) => entry.path === tracePath ? { ...entry, sha256: hash(forged) } : entry); writeFileSync(join(bundle, "manifest.json"), `${JSON.stringify(manifest)}\n`);
  assert.ok((await verifyAuditBundle({ bundleRoot: bundle })).findings.includes("AB-EVIDENCE-TRACE-CANDIDATE"));
});
// P3 (C20D-P3-ONE-SHOT-CLOSE, AC-108): the signed approval proof envelopes live in the private store, outside the repository; the audit bundle copies
// the PUBLIC proof objects (never a key) into proofs/ with their digests in the manifest, and the offline verifier checks bytes, intent and signature.
function signedProof(intentSha256 = "d".repeat(64)) {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return { schema: "pipeline.po-approval-proof.v1", intentSha256, keyReference: "po-key-1", publicKey: publicKey.export({ type: "spki", format: "pem" }), signatureBase64: cryptoSign(null, Buffer.from(intentSha256, "utf8"), privateKey).toString("base64") };
}
test("P3 the bundle carries every signed proof envelope in proofs/ with matching digests, verifies offline, and a bundle without proofs keeps its old shape", async () => {
  const input = fixture(); const plan0 = planWith(input, { candidate: CANDIDATE }); assert.equal(Object.hasOwn(plan0, "proofs"), false);
  const plan = planWith(input, { candidate: CANDIDATE, proofs: [{ kind: "plan-approval", proof: signedProof("1".repeat(64)) }, { kind: "push", proof: signedProof("2".repeat(64)) }] });
  assert.deepEqual(plan.proofs.map((entry) => entry.bundlePath), ["proofs/001-plan-approval.json", "proofs/002-push.json"]);
  await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle", plan }); const bundle = join(input.root, "bundle"); const manifest = JSON.parse(readFileSync(join(bundle, "manifest.json"), "utf8"));
  assert.deepEqual(manifest.proofs.map((entry) => `${entry.kind}:${entry.path}:${entry.intentSha256}`), [`plan-approval:proofs/001-plan-approval.json:${"1".repeat(64)}`, `push:proofs/002-push.json:${"2".repeat(64)}`]);
  for (const entry of manifest.proofs) { const bytes = readFileSync(join(bundle, entry.path)); assert.equal(hash(bytes), entry.sha256); assert.doesNotMatch(bytes.toString("utf8"), /PRIVATE KEY/u); }
  assert.match(readFileSync(join(bundle, "README.md"), "utf8"), /proofs\/001-plan-approval\.json/u);
  assert.equal((await verifyAuditBundle({ bundleRoot: bundle })).status, "verified");
  const plain = join(input.root, "plain"); await buildAuditBundle({ repositoryRoot: input.root, outputPath: "plain", plan: plan0 }); assert.equal(Object.hasOwn(JSON.parse(readFileSync(join(plain, "manifest.json"), "utf8")), "proofs"), false);
});
test("P3 the verifier refuses a tampered proof at every level: bytes, the intent it names and the signature", async () => {
  const input = fixture(); const plan = planWith(input, { candidate: CANDIDATE, proofs: [{ kind: "plan-approval", proof: signedProof() }] }); await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle", plan });
  const bundle = join(input.root, "bundle"); const manifestPath = join(bundle, "manifest.json"); const original = readFileSync(manifestPath); const proofPath = join(bundle, "proofs", "001-plan-approval.json"); const proofBytes = readFileSync(proofPath);
  writeFileSync(proofPath, `${proofBytes.toString("utf8")} `); assert.ok((await verifyAuditBundle({ bundleRoot: bundle })).findings.some((finding) => finding.startsWith("AB-DIGEST proofs/")));
  // the manifest and the proof rewritten together keep every digest consistent: the signature check is what refuses
  const rewrite = (mutate) => { const proof = mutate(JSON.parse(proofBytes.toString("utf8"))); const bytes = Buffer.from(`${JSON.stringify(proof)}\n`); writeFileSync(proofPath, bytes); const manifest = JSON.parse(original.toString("utf8")); manifest.proofs[0].sha256 = hash(bytes); writeFileSync(manifestPath, `${JSON.stringify(manifest)}\n`); };
  rewrite((proof) => ({ ...proof, signatureBase64: Buffer.alloc(64, 7).toString("base64") })); assert.ok((await verifyAuditBundle({ bundleRoot: bundle })).findings.includes("AB-PROOF-SIGNATURE proofs/001-plan-approval.json"));
  rewrite((proof) => ({ ...proof, intentSha256: "e".repeat(64) })); assert.ok((await verifyAuditBundle({ bundleRoot: bundle })).findings.includes("AB-PROOF-INTENT proofs/001-plan-approval.json"));
});
test("P3 planning refuses a proof that does not verify, or one that carries anything beyond the public proof fields", () => {
  const input = fixture(); const good = signedProof();
  assert.throws(() => planWith(input, { candidate: CANDIDATE, proofs: [{ kind: "push", proof: { ...good, signatureBase64: Buffer.alloc(64, 1).toString("base64") } }] }), (error) => error.code === "AB-PROOF-INVALID");
  assert.throws(() => planWith(input, { candidate: CANDIDATE, proofs: [{ kind: "push", proof: { ...good, privateKey: "-----BEGIN PRIVATE KEY-----" } }] }), (error) => error.code === "AB-PROOF-INVALID");
});
test("P3 collection reads the plan approval proof from State and the store envelopes of exactly the candidate commit; anything else is a typed gap or ignored", async () => {
  const { collectAuditProofs } = await import("./audit-proof-collection.mjs");
  const { criticalApprovalStoreRoot, CRITICAL_APPROVAL_STORE_SCHEMA } = await import("./critical-action-authorization.mjs");
  const common = mkdtempSync(join(tmpdir(), "audit-proofs-"));
  try {
    const envelope = (kind, forCommit, proof) => ({ schema: CRITICAL_APPROVAL_STORE_SCHEMA, kind, approval: { forCommit, criticalProof: { proof } } });
    const put = (kind, name, value) => { const directory = join(criticalApprovalStoreRoot(common), "approvals", kind); mkdirSync(directory, { recursive: true }); writeFileSync(join(directory, name), JSON.stringify(value)); };
    put("push", "a.json", envelope("push", CANDIDATE.commit, signedProof("2".repeat(64))));
    put("push", "b.json", envelope("push", "f".repeat(40), signedProof("3".repeat(64))));
    put("feature-package-reconcile", "c.json", envelope("feature-package-reconcile", CANDIDATE.commit, { ...signedProof("4".repeat(64)), signatureBase64: Buffer.alloc(64, 1).toString("base64") }));
    const state = { planApproval: { designApproval: { mode: "signature", proof: signedProof("1".repeat(64)) } } };
    const collected = collectAuditProofs({ common, candidate: CANDIDATE, state });
    assert.deepEqual(collected.proofs.map((entry) => `${entry.kind}:${entry.proof.intentSha256}`), [`plan-approval:${"1".repeat(64)}`, `push:${"2".repeat(64)}`]);
    assert.deepEqual(collected.gaps.map((gap) => gap.code.split(":")[0]), ["PROOF-NOT-CARRIABLE"]);
    assert.deepEqual(collectAuditProofs({ common, candidate: CANDIDATE, state: { planApproval: { designApproval: { mode: "chat" } } } }).proofs.map((entry) => entry.kind), ["push"], "a chat-mode approval keeps no proof");
    assert.deepEqual(collectAuditProofs({}), { proofs: [], gaps: [] });
  } finally { rmSync(common, { recursive: true, force: true }); }
});
test("C21E the PO acknowledgement of a caller-authored Critic is found by its packet, not by the close candidate", async () => {
  const { collectAuditProofs } = await import("./audit-proof-collection.mjs");
  const { criticalApprovalStoreRoot, CRITICAL_APPROVAL_STORE_SCHEMA } = await import("./critical-action-authorization.mjs");
  const common = mkdtempSync(join(tmpdir(), "audit-proofs-ack-")); const kind = "acknowledge-caller-authored-critic";
  try {
    const directory = join(criticalApprovalStoreRoot(common), "approvals", kind); mkdirSync(directory, { recursive: true });
    const put = (name, packetId, intent) => writeFileSync(join(directory, name), JSON.stringify({ schema: CRITICAL_APPROVAL_STORE_SCHEMA, kind, approval: { forCommit: "e".repeat(40), packetId, criticalProof: { proof: signedProof(intent) } } }));
    put("a.json", "packet-one", "5".repeat(64)); put("b.json", "packet-two", "6".repeat(64));
    assert.deepEqual(collectAuditProofs({ common, candidate: CANDIDATE }).proofs, [], "without a packet nothing of this kind is collected");
    assert.deepEqual(collectAuditProofs({ common, candidate: CANDIDATE, criticPacketId: "packet-one" }).proofs.map((entry) => `${entry.kind}:${entry.proof.intentSha256}`), [`${kind}:${"5".repeat(64)}`]);
  } finally { rmSync(common, { recursive: true, force: true }); }
});
test("C21E the bundle lists the tracked evidence with Git blobs in manifest and README, verifies offline, and refuses a malformed index", async () => {
  const blob = "c".repeat(40); assert.equal(evidenceIndexFromLsTree(""), null);
  const index = evidenceIndexFromLsTree([`100644 blob ${blob}\tspecs/x/evidence/critic/r1/report.md`, `100644 blob ${blob}\tspecs/x/evidence/verify-candidate.json`, `100644 blob ${blob}\tspecs/x/result.md`, `100644 blob ${blob}\t"specs/x/quoted\\303\\244.md"`].join("\n"));
  assert.deepEqual(index.entries.map((entry) => entry.group), ["critic-reviews", "verify-records", "other"]); assert.equal(index.omitted, 1);
  const input = fixture(); const plan = planWith(input, { candidate: CANDIDATE, evidenceIndex: index });
  await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle", plan }); const bundle = join(input.root, "bundle"); const manifestPath = join(bundle, "manifest.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")); assert.deepEqual(manifest.evidenceIndex, index);
  const readme = readFileSync(join(bundle, "README.md"), "utf8"); assert.match(readme, /## Evidence index/u); assert.match(readme, /specs\/x\/evidence\/critic\/r1\/report\.md/u); assert.match(readme, /1 tracked path\(s\) could not be listed/u);
  assert.equal((await verifyAuditBundle({ bundleRoot: bundle })).status, "verified");
  manifest.evidenceIndex.entries[0].blob = "not-a-blob"; writeFileSync(manifestPath, `${JSON.stringify(manifest)}\n`);
  assert.ok((await verifyAuditBundle({ bundleRoot: bundle })).findings.includes("AB-EVIDENCE-INDEX"));
  assert.throws(() => planWith(input, { candidate: CANDIDATE, evidenceIndex: { ...index, source: "by-hand" } }), (error) => error.code === "AB-EVIDENCE-INDEX");
});
// C20E-AP (AC-108): the push and release approvals come AFTER the close commit (the push approval signs the commit that carries the bundle), so their
// public proofs reach the bundle in a follow-up: new files under proofs/ plus ONE follow-up list; manifest.json and README.md stay byte for byte.
async function followUpBundle(proofs = [{ kind: "plan-approval", proof: signedProof("1".repeat(64)) }]) {
  const input = fixture(); const plan = planWith(input, { candidate: CANDIDATE, proofs }); mkdirSync(join(input.root, "audit-bundles", "release-evidence"), { recursive: true }); await buildAuditBundle({ repositoryRoot: input.root, outputPath: `audit-bundles/release-evidence/${CANDIDATE.commit}`, plan });
  return { ...input, bundleDir: `audit-bundles/release-evidence/${CANDIDATE.commit}`, bundle: join(input.root, "audit-bundles", "release-evidence", CANDIDATE.commit) };
}
test("a later approved commit gets its own numbered list, numbering continues, nothing is carried twice, and a tampered evidence record is found", async () => {
  const { writeAuditProofFollowUp } = await import("./audit-proof-collection.mjs");
  const input = await followUpBundle();
  const first = "a".repeat(40); const second = "b".repeat(40);
  const record = { kind: "final-verify", bytes: Buffer.from(`${JSON.stringify({ schema: "pipeline.verify-evidence.v0", commit: first })}\n`) };
  assert.equal(writeAuditProofFollowUp({ root: input.root, bundleDir: input.bundleDir, approvedCommit: first, proofs: [{ kind: "push", proof: signedProof("2".repeat(64)) }], evidence: [record] }).status, "written");
  assert.equal(writeAuditProofFollowUp({ root: input.root, bundleDir: input.bundleDir, approvedCommit: first, proofs: [{ kind: "push", proof: signedProof("2".repeat(64)) }] }).status, "already-followed-up", "the same commit gets no second list");
  const later = writeAuditProofFollowUp({ root: input.root, bundleDir: input.bundleDir, approvedCommit: second, proofs: [{ kind: "release-preflight", proof: signedProof("3".repeat(64)) }], evidence: [record] });
  assert.equal(later.status, "written");
  const names = readdirSync(join(input.bundle, "proofs")).sort();
  assert.ok(names.includes("follow-up.json") && names.includes("follow-up-002.json"), names.join());
  const list = JSON.parse(readFileSync(join(input.bundle, "proofs", "follow-up-002.json"), "utf8"));
  assert.equal(Object.hasOwn(list, "evidence"), false, "the same record is not carried twice");
  assert.deepEqual(list.proofs.map((entry) => entry.path), ["proofs/004-release-preflight.json"]);
  assert.equal((await verifyAuditBundle({ bundleRoot: input.bundle })).status, "verified");
  const carried = JSON.parse(readFileSync(join(input.bundle, "proofs", "follow-up.json"), "utf8")).evidence[0].path;
  writeFileSync(join(input.bundle, carried), "{}\n");
  assert.match(JSON.stringify(await verifyAuditBundle({ bundleRoot: input.bundle })), /AB-DIGEST/u);
});

test("C20E-AP the follow-up adds the push and release proofs as new files, leaves the manifest and README bytes alone, and the bundle verifies before and after", async () => {
  const { writeAuditProofFollowUp } = await import("./audit-proof-collection.mjs");
  const input = await followUpBundle(); const manifestBefore = readFileSync(join(input.bundle, "manifest.json")); const readmeBefore = readFileSync(join(input.bundle, "README.md"));
  assert.equal((await verifyAuditBundle({ bundleRoot: input.bundle })).status, "verified");
  const approved = "c".repeat(40);
  const written = writeAuditProofFollowUp({ root: input.root, bundleDir: input.bundleDir, approvedCommit: approved, proofs: [{ kind: "push", proof: signedProof("2".repeat(64)) }, { kind: "release-preflight", proof: signedProof("3".repeat(64)) }], attributions: [] });
  assert.equal(written.status, "written");
  assert.deepEqual(written.files.map((file) => file.path), [`${input.bundleDir}/proofs/002-push.json`, `${input.bundleDir}/proofs/003-release-preflight.json`, `${input.bundleDir}/proofs/follow-up.json`]);
  assert.deepEqual(readFileSync(join(input.bundle, "manifest.json")), manifestBefore, "manifest.json is create-only: unchanged");
  assert.deepEqual(readFileSync(join(input.bundle, "README.md")), readmeBefore, "README.md is unchanged");
  const list = JSON.parse(readFileSync(join(input.bundle, "proofs", "follow-up.json"), "utf8"));
  assert.equal(list.approvedCommit, approved); assert.deepEqual(list.candidate, CANDIDATE); assert.deepEqual(list.proofs.map((entry) => entry.kind), ["push", "release-preflight"]);
  for (const file of written.files) { const bytes = readFileSync(join(input.root, file.path)); assert.equal(hash(bytes), file.sha256); assert.doesNotMatch(bytes.toString("utf8"), /PRIVATE KEY/u); }
  assert.equal((await verifyAuditBundle({ bundleRoot: input.bundle })).status, "verified");
  assert.equal(writeAuditProofFollowUp({ root: input.root, bundleDir: input.bundleDir, approvedCommit: approved, proofs: [{ kind: "push", proof: signedProof("4".repeat(64)) }], attributions: [] }).status, "already-followed-up", "create-only: a second follow-up adds nothing");
});
test("C20E-AP the verifier refuses a tampered follow-up at every level: bytes, the intent it names and the signature", async () => {
  const { writeAuditProofFollowUp } = await import("./audit-proof-collection.mjs");
  const input = await followUpBundle(); writeAuditProofFollowUp({ root: input.root, bundleDir: input.bundleDir, approvedCommit: "c".repeat(40), proofs: [{ kind: "push", proof: signedProof("2".repeat(64)) }], attributions: [] });
  const proofPath = join(input.bundle, "proofs", "002-push.json"); const listPath = join(input.bundle, "proofs", "follow-up.json"); const proofBytes = readFileSync(proofPath); const listBytes = readFileSync(listPath);
  writeFileSync(proofPath, `${proofBytes.toString("utf8")} `); assert.ok((await verifyAuditBundle({ bundleRoot: input.bundle })).findings.some((finding) => finding.startsWith("AB-DIGEST proofs/002-push.json")));
  const rewrite = (mutate) => { const proof = mutate(JSON.parse(proofBytes.toString("utf8"))); const bytes = Buffer.from(`${JSON.stringify(proof)}\n`); writeFileSync(proofPath, bytes); const list = JSON.parse(listBytes.toString("utf8")); list.proofs[0].sha256 = hash(bytes); writeFileSync(listPath, `${JSON.stringify(list)}\n`); };
  rewrite((proof) => ({ ...proof, signatureBase64: Buffer.alloc(64, 7).toString("base64") })); assert.ok((await verifyAuditBundle({ bundleRoot: input.bundle })).findings.includes("AB-PROOF-SIGNATURE proofs/002-push.json"));
  rewrite((proof) => ({ ...proof, intentSha256: "e".repeat(64) })); assert.ok((await verifyAuditBundle({ bundleRoot: input.bundle })).findings.includes("AB-PROOF-INTENT proofs/002-push.json"));
  writeFileSync(listPath, "{}\n"); assert.ok((await verifyAuditBundle({ bundleRoot: input.bundle })).findings.includes("AB-FOLLOWUP"));
  writeFileSync(listPath, listBytes.toString("utf8").replace(CANDIDATE.commit, "9".repeat(40))); assert.ok((await verifyAuditBundle({ bundleRoot: input.bundle })).findings.includes("AB-FOLLOWUP"), "a follow-up bound to another candidate is refused");
});
test("C20E-AP a chat-mode approval is carried as an attribution record (kind, mode, time), never as a proof; a proof that does not verify is refused; the follow-up never holds a key", async () => {
  const { writeAuditProofFollowUp } = await import("./audit-proof-collection.mjs");
  const input = await followUpBundle();
  assert.throws(() => writeAuditProofFollowUp({ root: input.root, bundleDir: input.bundleDir, approvedCommit: "c".repeat(40), proofs: [{ kind: "push", proof: { ...signedProof(), signatureBase64: Buffer.alloc(64, 1).toString("base64") } }], attributions: [] }), (error) => error.code === "AB-PROOF-INVALID");
  assert.throws(() => writeAuditProofFollowUp({ root: input.root, bundleDir: input.bundleDir, approvedCommit: "c".repeat(40), proofs: [{ kind: "push", proof: { ...signedProof(), privateKey: "-----BEGIN PRIVATE KEY-----" } }], attributions: [] }), (error) => error.code === "AB-PROOF-INVALID");
  const written = writeAuditProofFollowUp({ root: input.root, bundleDir: input.bundleDir, approvedCommit: "c".repeat(40), proofs: [], attributions: [{ kind: "push", mode: "chat-attributed-unattested", approvedAt: "2026-11-08T10:00:00.000Z" }, { kind: "release-preflight", mode: "waiver", approvedAt: null }] });
  assert.deepEqual(written.files.map((file) => file.path), [`${input.bundleDir}/proofs/follow-up.json`], "no proof file is written for an attribution");
  const list = JSON.parse(readFileSync(join(input.bundle, "proofs", "follow-up.json"), "utf8")); assert.deepEqual(list.proofs, []); assert.equal(list.attributions.length, 2);
  assert.equal((await verifyAuditBundle({ bundleRoot: input.bundle })).status, "verified");
  const empty = await followUpBundle(); assert.equal(writeAuditProofFollowUp({ root: empty.root, bundleDir: empty.bundleDir, approvedCommit: "c".repeat(40), proofs: [], attributions: [] }).status, "nothing-to-carry");
});
test("C20E-AP the release step finds the feature's bundle (named after the package candidate, an ancestor of the approved commit), carries the signed push proof from the store and the release proof, and is never blocking without a bundle", async () => {
  const { prepareAuditProofFollowUp } = await import("./audit-proof-collection.mjs");
  const { criticalApprovalStoreRoot, CRITICAL_APPROVAL_STORE_SCHEMA } = await import("./critical-action-authorization.mjs");
  const root = mkdtempSync(join(tmpdir(), "audit-followup-prepare-")); const git = (...args) => execFileSync("git", ["-C", root, "-c", "user.name=T", "-c", "user.email=t@example.invalid", ...args], { encoding: "utf8" }).trim();
  try {
    git("init", "-q", "-b", "main"); writeFileSync(join(root, "a.txt"), "a\n"); git("add", "a.txt"); git("commit", "-q", "-m", "candidate"); const candidate = git("rev-parse", "HEAD"); const tree = git("rev-parse", "HEAD^{tree}");
    const common = join(root, ".git"); const noBundle = prepareAuditProofFollowUp({ root, featureId: "feature-x", approvedCommit: candidate, common, releaseProof: null, releaseApproval: null });
    assert.equal(noBundle.status, "no-bundle", "a release without a bundle is a typed notice, not a refusal");
    const dir = `audit-bundles/feature-x/${candidate}`; mkdirSync(join(root, dir, "proofs"), { recursive: true }); writeFileSync(join(root, dir, "manifest.json"), `${JSON.stringify({ schema: "pipeline.audit-bundle-manifest.v1", bundleId: "feature-x", candidate: { commit: candidate, tree }, proofs: [{ kind: "plan-approval", path: "proofs/001-plan-approval.json", sha256: "1".repeat(64), intentSha256: "1".repeat(64) }] })}\n`); writeFileSync(join(root, dir, "proofs", "001-plan-approval.json"), "{}\n");
    git("add", "-A"); git("commit", "-q", "-m", "close"); const approved = git("rev-parse", "HEAD");
    const put = (kind, name, value) => { const directory = join(criticalApprovalStoreRoot(common), "approvals", kind); mkdirSync(directory, { recursive: true }); writeFileSync(join(directory, name), JSON.stringify(value)); };
    put("push", "a.json", { schema: CRITICAL_APPROVAL_STORE_SCHEMA, kind: "push", forCommit: approved, approvedAt: "2026-11-08T10:00:00.000Z", remote: "origin", destination: "refs/heads/main", approval: { forCommit: approved, approvedAt: "2026-11-08T10:00:00.000Z", remote: "origin", destination: "refs/heads/main", criticalProof: { proofSha256: "5".repeat(64), proof: signedProof("5".repeat(64)) } } });
    const result = prepareAuditProofFollowUp({ root, featureId: "feature-x", approvedCommit: approved, common, releaseProof: signedProof("6".repeat(64)), releaseApproval: { mode: "signature", approvedAt: "2026-11-08T11:00:00.000Z" } });
    assert.equal(result.status, "written", JSON.stringify(result)); assert.equal(result.bundleDir, dir);
    assert.deepEqual(result.files.map((file) => file.path), [`${dir}/proofs/002-push.json`, `${dir}/proofs/003-release-preflight.json`, `${dir}/proofs/follow-up.json`], "numbering continues after the manifest's proofs");
    const chat = prepareAuditProofFollowUp({ root, featureId: "feature-x", approvedCommit: approved, common, releaseProof: null, releaseApproval: { mode: "waiver", approvedAt: "2026-11-08T11:00:00.000Z" } });
    assert.equal(chat.status, "already-followed-up");
  } finally { rmSync(root, { recursive: true, force: true }); }
});
// C31-B4 (AC-112, closest accepted criterion; lane L6 stage 1): the close's own follow-up. Measured risk (a): at closed-local the approved commit IS the candidate, and merge-base --is-ancestor accepts it.
test("C31-B4 the close step carries the recorded final Verify and Security records, also when the approved commit is the candidate itself; bad input and no bundle are typed notices", async () => {
  const { prepareCloseAuditFollowUp } = await import("./audit-proof-collection.mjs");
  const root = mkdtempSync(join(tmpdir(), "audit-followup-close-")); const git = (...args) => execFileSync("git", ["-C", root, "-c", "user.name=T", "-c", "user.email=t@example.invalid", ...args], { encoding: "utf8" }).trim();
  try {
    git("init", "-q", "-b", "main"); writeFileSync(join(root, "a.txt"), "a\n"); git("add", "a.txt"); git("commit", "-q", "-m", "candidate"); const candidate = git("rev-parse", "HEAD"); const tree = git("rev-parse", "HEAD^{tree}");
    const common = join(root, ".git"); const input = { root, featureId: "feature-x", approvedCommit: candidate, common };
    assert.equal(prepareCloseAuditFollowUp(input).status, "no-bundle");
    for (const bad of [{ ...input, featureId: "X" }, { ...input, approvedCommit: "nope" }, { common }]) assert.equal(prepareCloseAuditFollowUp(bad).status, "no-bundle");
    const dir = `audit-bundles/feature-x/${candidate}`; mkdirSync(join(root, dir), { recursive: true }); writeFileSync(join(root, dir, "manifest.json"), `${JSON.stringify({ schema: "pipeline.audit-bundle-manifest.v1", bundleId: "feature-x", candidate: { commit: candidate, tree } })}\n`);
    assert.equal(prepareCloseAuditFollowUp(input).status, "nothing-to-carry", "a bundle and no recorded final record");
    const verify = Buffer.from(`${JSON.stringify({ schema: "pipeline.verify-evidence.v0" })}\n`); const security = Buffer.from(`${JSON.stringify({ schema: "pipeline.security-verdict.v2" })}\n`);
    const privateDirectory = join(common, "agent-pipeline", "publication-close", "lc-1", "evidence"); mkdirSync(privateDirectory, { recursive: true });
    writeFileSync(join(privateDirectory, "final-verify.record.json"), verify); writeFileSync(join(privateDirectory, "final-security-verdict.record.json"), security);
    writeFileSync(join(privateDirectory, "final-verification.json"), JSON.stringify({ schema: "pipeline.close-final-verification.v1", candidateOid: candidate, verifyStatus: "green", securityStatus: "green", verifySha256: hash(verify), securitySha256: hash(security) }));
    const written = prepareCloseAuditFollowUp(input);
    assert.equal(written.status, "written", JSON.stringify(written)); assert.deepEqual(written.files.map((file) => file.path), [`${dir}/proofs/001-final-verify.json`, `${dir}/proofs/002-security-verdict.json`, `${dir}/proofs/follow-up.json`]);
    const list = JSON.parse(readFileSync(join(root, dir, "proofs", "follow-up.json"), "utf8")); assert.deepEqual([list.proofs, list.attributions, list.approvedCommit], [[], [], candidate]);
    assert.equal(prepareCloseAuditFollowUp(input).status, "already-followed-up");
    writeFileSync(join(root, "b.txt"), "b\n"); git("add", "-A"); git("commit", "-q", "-m", "the follow-up commit"); const later = git("rev-parse", "HEAD");
    assert.equal(prepareCloseAuditFollowUp({ ...input, approvedCommit: later }).status, "nothing-to-carry", "a later approved commit carries no duplicate evidence");
    assert.equal(prepareCloseAuditFollowUp({ ...input, approvedCommit: "f".repeat(40) }).status, "no-bundle", "an approved commit that is not in this history finds no bundle");
  } finally { rmSync(root, { recursive: true, force: true }); }
});
// E-AC-20: export metadata is never source authority -- a bundle whose export metadata is
// internally inconsistent with the rest of the bundle (arbitrary digest, unrelated receipt values)
// still builds and verifies, because nothing in the trust chain ever reads it.
test("E-AC-20 still builds and verifies a bundle whose export metadata is deliberately wrong and internally inconsistent", async () => {
  const input = fixture();
  const wrongReceipt = { destinationProfile: "unrelated-destination", policyRevision: "f".repeat(64), projectionDigest: "0".repeat(64), batchId: "does-not-exist", eventCount: 999, attempt: 7, acknowledgementClass: "none", terminalDisposition: "quarantined", cursor: 0, lag: 999 };
  const plan = planAuditBundle({ repositoryRoot: input.root, manifestPath: input.manifest, bundleId: "release-evidence", coreVersion: "0.4.7", packs: [pack()], exportEvidence: { profile: { unrelated: "profile-shape" }, receipt: wrongReceipt } });
  assert.notEqual(plan.exportMetadata.profileDigest, canonicalSha256(adapterProfile()));
  const receipt = await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle", plan });
  assert.equal(receipt.status, "built");
  const verified = await verifyAuditBundle({ bundleRoot: join(input.root, "bundle") });
  assert.equal(verified.status, "verified");
});

// C30K-K15 (AC-112 binding, plan audit-bundle-completeness-table-2026-11-18, stages 0 to 2): the approval gaps the close already computes reach the manifest as typed gap items.
const CLOSE_PACKET = "1".repeat(32);
/** The evidence input of a close (finish-feature.mjs writes `criticReports`, `sbomRecordPath` and, when present, `dispatchProjectionPath` and `gateChangesRecordPath`): this fixture keeps `criticReports` and names none of the four approval keys. */
const closeShapedEvidence = (extra = {}) => ({ criticReports: [{ packetId: CLOSE_PACKET, path: null }], ...extra });
function approvalCommon({ overrideModes = [] } = {}) {
  const common = mkdtempSync(join(tmpdir(), "audit-gaps-"));
  const directory = join(common, "agent-pipeline", "human-guard-overrides", "capabilities"); mkdirSync(directory, { recursive: true });
  overrideModes.forEach((mode, index) => writeFileSync(join(directory, `cap-${index}.json`), JSON.stringify({ humanApproval: { mode }, authorizedAt: "2026-11-18T10:00:00Z", signedCandidate: { commit: CANDIDATE.commit } })));
  return common;
}
const CHAT_STATE = { planApproved: true, planApproval: { designApproval: { mode: "chat" } } };
test("C30K-K15 stage 0: a close-shaped evidence input names no approval item by itself, whatever the State and the override store hold", async () => {
  const { collectAuditProofs } = await import("./audit-proof-collection.mjs"); const input = fixture(); const common = approvalCommon({ overrideModes: ["signed"] });
  try {
    assert.ok(collectAuditProofs({ common, candidate: CANDIDATE, state: CHAT_STATE }).proofs.length === 0);
    const plan = planWith(input, { candidate: CANDIDATE, evidence: closeShapedEvidence() });
    assert.deepEqual(plan.evidence.items.map((entry) => entry.item), [`critic-report:${CLOSE_PACKET}`], "only what the producer names becomes an item");
    assert.equal(plan.evidence.items.some((entry) => entry.item.startsWith("approval")), false);
  } finally { rmSync(common, { recursive: true, force: true }); }
});
test("C30K-K15 stage 1: the collector names a chat plan approval and a human-guard override that retains no proof as typed gaps, never their content", async () => {
  const { collectAuditProofs } = await import("./audit-proof-collection.mjs"); const none = approvalCommon(); const signed = approvalCommon({ overrideModes: ["signed", "chat-attributed-unattested"] }); const chat = approvalCommon({ overrideModes: ["chat-attributed-unattested"] });
  try {
    assert.deepEqual(collectAuditProofs({ common: none, candidate: CANDIDATE, state: CHAT_STATE }).gaps, [{ kind: "plan-approval", code: "CHAT-ATTRIBUTION-ONLY" }]);
    assert.deepEqual(collectAuditProofs({ common: none, candidate: CANDIDATE, state: { planApproval: { designApproval: { mode: "signature", proof: signedProof() } } } }).gaps, [], "a signed plan approval and no override: nothing to name");
    assert.deepEqual(collectAuditProofs({ common: signed, candidate: CANDIDATE, state: CHAT_STATE }).gaps, [{ kind: "plan-approval", code: "CHAT-ATTRIBUTION-ONLY" }, { kind: "human-guard-override", code: "PROOF-NOT-RETAINED-IN-CAPABILITY" }], "one gap per override kind; a capability without a retained proof outranks a chat attribution");
    assert.deepEqual(collectAuditProofs({ common: chat, candidate: CANDIDATE, state: {} }).gaps, [{ kind: "human-guard-override", code: "CHAT-ATTRIBUTION-ONLY" }]);
    assert.deepEqual(collectAuditProofs({ common: signed, candidate: CANDIDATE, state: {} }).proofs, [], "an override never yields a proof");
  } finally { for (const common of [none, signed, chat]) rmSync(common, { recursive: true, force: true }); }
});
test("C30K-K15 stage 1: the gaps of the collector reach the manifest as approval-proofs items, verify offline, and are listed in the README", async () => {
  const { collectAuditProofs, auditApprovalGaps } = await import("./audit-proof-collection.mjs"); const input = fixture(); const common = approvalCommon({ overrideModes: ["signed"] });
  try {
    const approvalGaps = auditApprovalGaps(collectAuditProofs({ common, candidate: CANDIDATE, state: CHAT_STATE }));
    const plan = planWith(input, { candidate: CANDIDATE, evidence: closeShapedEvidence({ approvalGaps }) });
    assert.deepEqual(plan.evidence.items.map((entry) => `${entry.item}:${entry.status}:${entry.code}`), [`approval-proofs:plan-approval:gap:CHAT-ATTRIBUTION-ONLY`, `approval-proofs:human-guard-override:gap:PROOF-NOT-RETAINED-IN-CAPABILITY`, `critic-report:${CLOSE_PACKET}:gap:REPORT-NOT-EXPORTED`]);
    assert.equal(plan.artifacts.length, 5, "a gap carries no artifact"); assert.equal(plan.evidence.traceStatus, null);
    await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle", plan }); const bundle = join(input.root, "bundle");
    const manifest = JSON.parse(readFileSync(join(bundle, "manifest.json"), "utf8"));
    assert.deepEqual(Object.keys(manifest).sort(), ["artifacts", "bundleId", "candidate", "effectivePolicySha256", "evidence", "readmeSha256", "schema"], "no new manifest key");
    assert.deepEqual(Object.keys(manifest.evidence).sort(), ["candidateBound", "items", "schema", "traceStatus"], "no new evidence key");
    const readme = readFileSync(join(bundle, "README.md"), "utf8");
    assert.match(readme, /approval-proofs:plan-approval: gap \(CHAT-ATTRIBUTION-ONLY\)/u); assert.match(readme, /approval-proofs:human-guard-override: gap \(PROOF-NOT-RETAINED-IN-CAPABILITY\)/u);
    assert.equal((await verifyAuditBundle({ bundleRoot: bundle })).status, "verified");
    assert.doesNotMatch(JSON.stringify(manifest), /cap-0|authorizedAt|2026-11-18/u, "only the name of an absence is carried, never a record of the private store");
  } finally { rmSync(common, { recursive: true, force: true }); }
});
test("C30K-K15 stage 1: a gap the collector already returned (PROOF-NOT-CARRIABLE:source) is mapped to the admitted code shape, once per kind, and never overrides a carried proof item", async () => {
  const { auditApprovalGaps } = await import("./audit-proof-collection.mjs"); const input = fixture();
  const approvalGaps = auditApprovalGaps({ proofs: [], gaps: [{ kind: "push", code: "PROOF-NOT-CARRIABLE:store:push/a.json" }, { kind: "push", code: "PROOF-NOT-CARRIABLE:store:push/b.json" }, { kind: "plan-approval", code: "PROOF-NOT-CARRIABLE:state:planApproval" }] });
  assert.deepEqual(approvalGaps, [{ kind: "push", code: "PROOF-NOT-CARRIABLE" }, { kind: "plan-approval", code: "PROOF-NOT-CARRIABLE" }]);
  const plan = planWith(input, { candidate: CANDIDATE, evidence: { ...evidenceFiles(input.root), approvalGaps } });
  assert.deepEqual(plan.evidence.items.map((entry) => `${entry.item}:${entry.status}:${entry.code}`), ["approval-trace:carried:null", "approval-proofs:push:carried:null", "verify-record:carried:null", "security-scan:carried:null", "approval-proofs:plan-approval:gap:PROOF-NOT-CARRIABLE"], "the carried push proof keeps its item; the gap of the same name is not added twice");
});
test("C30K-K15 stage 1: a request that names only approval gaps invents no approval-trace, verify or security item", () => {
  const plan = planWith(fixture(), { candidate: CANDIDATE, evidence: { approvalGaps: [{ kind: "plan-approval", code: "CHAT-ATTRIBUTION-ONLY" }] } });
  assert.deepEqual(plan.evidence.items.map((entry) => entry.item), ["approval-proofs:plan-approval"]);
});
test("C30K-K15 stage 1: the new input key is closed: a malformed gap, a foreign key or too many gaps is refused", () => {
  const input = fixture(); const refuse = (approvalGaps) => assert.throws(() => planWith(input, { candidate: CANDIDATE, evidence: closeShapedEvidence({ approvalGaps }) }), (error) => error.code === "AB-EVIDENCE-INPUT");
  refuse("plan-approval"); refuse([{ kind: "plan-approval" }]); refuse([{ kind: "plan-approval", code: "chat-attribution-only" }]); refuse([{ kind: "Plan Approval", code: "CHAT-ATTRIBUTION-ONLY" }]);
  refuse([{ kind: "plan-approval", code: "CHAT-ATTRIBUTION-ONLY", content: "x" }]); refuse([{ kind: "plan-approval", code: "PROOF-NOT-CARRIABLE:state:planApproval" }]);
  refuse(Array.from({ length: 17 }, (_, index) => ({ kind: `kind-${String.fromCharCode(97 + index)}`, code: "CHAT-ATTRIBUTION-ONLY" })));
});
test("C30K-K15 stage 1: a bundle built before the change still verifies; an empty gap list changes nothing; only a close with a gap sees FCA-OUTPUT-COLLISION's evidence comparison differ", async () => {
  const { canonicalizeJson } = await import("./governance-event.mjs"); const input = fixture();
  const before = planWith(input, { candidate: CANDIDATE, evidence: closeShapedEvidence() });
  const empty = planWith(input, { candidate: CANDIDATE, evidence: closeShapedEvidence({ approvalGaps: [] }) });
  const withGap = planWith(input, { candidate: CANDIDATE, evidence: closeShapedEvidence({ approvalGaps: [{ kind: "plan-approval", code: "CHAT-ATTRIBUTION-ONLY" }] }) });
  // the same comparison lib/feature-close-audit-preflight.mjs makes between the manifest already on disk and the new plan (`same(prior.evidence, bundlePlan.evidence)`)
  assert.equal(canonicalizeJson(empty.evidence), canonicalizeJson(before.evidence), "no gap: the evidence block is byte-identical, so a resumed close is not refused");
  assert.notEqual(canonicalizeJson(withGap.evidence), canonicalizeJson(before.evidence), "a gap: the block differs, so a bundle built earlier is refused FCA-OUTPUT-COLLISION and needs the distinct explicit output route");
  await buildAuditBundle({ repositoryRoot: input.root, outputPath: "old", plan: before });
  assert.equal((await verifyAuditBundle({ bundleRoot: join(input.root, "old") })).status, "verified");
  assert.deepEqual(JSON.parse(readFileSync(join(input.root, "old", "manifest.json"), "utf8")).evidence.items.map((entry) => entry.item), [`critic-report:${CLOSE_PACKET}`]);
});
test("C30K-K15 stage 1: the build stays create-only for a bundle that carries gap items", async () => {
  const input = fixture(); const plan = planWith(input, { candidate: CANDIDATE, evidence: closeShapedEvidence({ approvalGaps: [{ kind: "plan-approval", code: "CHAT-ATTRIBUTION-ONLY" }] }) });
  await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle", plan });
  await assert.rejects(() => buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle", plan }), (error) => error.code === "AB-OUTPUT-EXISTS");
});
test("C30K-K15 stage 2: the README of a new bundle says verified means consistent, not complete, and names what the manifest does not enumerate and the follow-up route", async () => {
  const input = fixture(); await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle", plan: planWith(input, { candidate: CANDIDATE, evidence: closeShapedEvidence() }) });
  const readme = readFileSync(join(input.root, "bundle", "README.md"), "utf8");
  assert.match(readme, /`verified` means consistent, not complete/u);
  assert.match(readme, /checks only what its manifest names/u);
  assert.match(readme, /follow-up lists under `proofs\/`/u); assert.match(readme, /final Verify and Security/u);
  assert.match(readme, /model exception/u); assert.match(readme, /onboarding consent/u); assert.match(readme, /typed gap/u);
  assert.match(readme, /`CHAT-ATTRIBUTION-ONLY`/u); assert.match(readme, /`PROOF-NOT-RETAINED-IN-CAPABILITY`/u);
});
// C73 G6 AG2 (AC-264): a signed override's verified public proof, kept in the override ledger, is carried like a plan-approval proof; a capability without one is still the typed gap.
function overrideStore({ retained = 0, unretained = 0, chat = 0 } = {}) {
  const common = mkdtempSync(join(tmpdir(), "audit-override-")); const base = join(common, "agent-pipeline", "human-guard-overrides"); mkdirSync(join(base, "capabilities"), { recursive: true });
  const lines = []; const proofs = []; let index = 0;
  const arm = (mode, keepProof) => {
    index += 1; const planSha256 = String(index).padStart(64, "0"); const proof = signedProof(String(index).padStart(64, "e"));
    writeFileSync(join(base, "capabilities", `${planSha256}.json`), JSON.stringify({ planSha256, humanApproval: { mode }, authorizedAt: "2026-11-18T10:00:00Z", signedCandidate: { commit: CANDIDATE.commit } }));
    lines.push(JSON.stringify({ schema: "s", sequence: index, previousMac: "0".repeat(64), event: { type: "authorized", planSha256, ...(keepProof ? { signatureProof: proof } : {}) }, mac: "1".repeat(64) }));
    if (keepProof) proofs.push(proof);
  };
  for (let count = 0; count < retained; count += 1) arm("signature-verified", true);
  for (let count = 0; count < unretained; count += 1) arm("signature-verified", false);
  for (let count = 0; count < chat; count += 1) arm("chat-attributed-unattested", false);
  writeFileSync(join(base, "audit.jsonl"), `${lines.join("\n")}\n`);
  return { common, proofs };
}
test("C73-G6 AG2: the collector carries a retained override proof, names a missing one as the typed gap, and the bundle with it verifies offline", async () => {
  const { collectAuditProofs, auditApprovalGaps } = await import("./audit-proof-collection.mjs"); const input = fixture(); const kept = overrideStore({ retained: 1 }); const mixed = overrideStore({ retained: 1, unretained: 1 }); const chatOnly = overrideStore({ chat: 1 });
  try {
    const one = collectAuditProofs({ common: kept.common, candidate: CANDIDATE, state: {} });
    assert.deepEqual(one.proofs.map((entry) => `${entry.kind}:${entry.proof.intentSha256}`), [`human-guard-override:${kept.proofs[0].intentSha256}`]); assert.deepEqual(one.gaps, [], "a retained proof leaves no gap");
    const two = collectAuditProofs({ common: mixed.common, candidate: CANDIDATE, state: {} });
    assert.equal(two.proofs.length, 1, "the retained one is still carried"); assert.deepEqual(two.gaps, [{ kind: "human-guard-override", code: "PROOF-NOT-RETAINED-IN-CAPABILITY" }]);
    assert.deepEqual(collectAuditProofs({ common: chatOnly.common, candidate: CANDIDATE, state: {} }).gaps, [{ kind: "human-guard-override", code: "CHAT-ATTRIBUTION-ONLY" }]);
    const plan = planWith(input, { candidate: CANDIDATE, proofs: one.proofs, evidence: { approvalGaps: auditApprovalGaps(one) } });
    assert.deepEqual(plan.proofs.map((entry) => entry.bundlePath), ["proofs/001-human-guard-override.json"]);
    await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle", plan }); const bundle = join(input.root, "bundle");
    assert.equal((await verifyAuditBundle({ bundleRoot: bundle })).status, "verified");
    assert.doesNotMatch(readFileSync(join(bundle, "proofs", "001-human-guard-override.json"), "utf8"), /PRIVATE KEY/u);
    assert.match(readFileSync(join(bundle, "README.md"), "utf8"), /signed human-guard override that kept its verified public proof is carried under `proofs\/`/u, "the README says where a signed override's public proof is carried");
  } finally { for (const entry of [kept, mixed, chatOnly]) rmSync(entry.common, { recursive: true, force: true }); }
});
test("C73-G6 AG2: at most 8 override proofs are carried so the plan-approval and push proofs keep their place in the 16, and the overflow is named", async () => {
  const { collectAuditProofs } = await import("./audit-proof-collection.mjs"); const many = overrideStore({ retained: 12 });
  try {
    const result = collectAuditProofs({ common: many.common, candidate: CANDIDATE, state: { planApproval: { designApproval: { mode: "signature", proof: signedProof("1".repeat(64)) } } } });
    assert.equal(result.proofs.filter((entry) => entry.kind === "human-guard-override").length, 8); assert.equal(result.proofs.filter((entry) => entry.kind === "plan-approval").length, 1);
    assert.deepEqual(result.proofs.filter((entry) => entry.kind === "human-guard-override").map((entry) => entry.proof.intentSha256).sort(), many.proofs.slice(4).map((proof) => proof.intentSha256).sort(), "the latest 8 of the ledger");
    assert.deepEqual(result.gaps, [{ kind: "human-guard-override", code: "PROOF-NOT-CARRIABLE:override-limit" }]);
  } finally { rmSync(many.common, { recursive: true, force: true }); }
});
test("C30K-K15 stage 2: the maintainer reference names the close's evidence keys, not the dead approval keys, and cites functions instead of line numbers", () => {
  const read = (name) => readFileSync(new URL(`../../../docs/${name}`, import.meta.url), "utf8");
  const technical = read("audit-bundles-technical.md");
  assert.doesNotMatch(technical, /audit-bundle\.mjs:\d/u, "a line number goes stale; a function name does not");
  assert.match(technical, /`approvalGaps`/u); assert.match(technical, /`criticReports`/u);
  assert.match(technical, /no production close names `traceReportPath`/u);
  const guide = read("audit-bundles.md");
  assert.match(guide, /consistent, not complete/u);
});

test("C34-AUD part 1: local audit bundle carries git-ignored raw dispatch records and RED evidence, verifies projection against them, and verifies standalone without local-raw/", async () => {
  const input = fixture();
  mkdirSync(join(input.root, "evidence"), { recursive: true });
  const rawRecord = {
    schema: "pipeline.dispatch-record.v4",
    runner: "claude",
    taskId: "D-RAW",
    agentType: "goldfish-implementor",
    model: "claude-sonnet-5",
    effort: "medium",
    rulesetSha: "r".repeat(64),
    dispatcher: "Elephant",
    candidateCommit: CANDIDATE.commit,
    resultSha256: sha(Buffer.from("Completed D-RAW cleanly.\n", "utf8")),
    outcome: "succeeded",
    commits: [CANDIDATE.commit],
    log: [{ phase: "implement", toolUseCount: 4 }],
    report: { text: "Completed D-RAW cleanly.\n", changedFiles: ["plugins/pipeline-core/lib/x.mjs"] },
    outcomeClassification: { schema: "pipeline.dispatch-outcome-classification.v1", kind: "authored-commit" },
    criticRequired: {
      schema: "pipeline.critic-required-decision.v1",
      trigger: { schema: "pipeline.critic-trigger-input.v1", rigorLevel: 1, riskClass: "medium", riskFlag: false, diff: { mechanical: false, architecture: true, guardrails: false, security: false } },
      appliedRow: "T1",
    },
  };
  const rawRecordBytes = `${JSON.stringify(rawRecord, null, 2)}\n`;
  const rawRedBytes = "FAIL at file:///home/someone/private-checkout/plugins/pipeline-core/lib/x.test.mjs:14:5\n";
  writeFileSync(join(input.root, "evidence", "dispatch-record-D-RAW.json"), rawRecordBytes);
  writeFileSync(join(input.root, "evidence", "D-RAW-red-evidence.txt"), rawRedBytes);

  const closeInputs = readCloseDispatchInputs(input.root);
  const projection = projectCloseDispatches({ featureId: FEATURE_ID, ...closeInputs });
  assert.equal(projection.dispatches.length, 1);
  assert.deepEqual(projection.dispatches[0].recordSource, { path: "evidence/dispatch-record-D-RAW.json", sha256: sha(rawRecordBytes) });
  assert.deepEqual(projection.dispatches[0].redEvidenceSource, { path: "evidence/D-RAW-red-evidence.txt", sha256: sha(rawRedBytes) });
  assert.equal(JSON.stringify(projection).includes("/home/someone"), false, "no host path enters the tracked projection");

  const plan = projectionBundle(input, projection);
  const bundleDir = join(input.root, "audit-bundles", FEATURE_ID, CANDIDATE.commit);
  mkdirSync(join(input.root, "audit-bundles", FEATURE_ID), { recursive: true });
  await buildAuditBundle({ repositoryRoot: input.root, outputPath: `audit-bundles/${FEATURE_ID}/${CANDIDATE.commit}`, plan });

  // Local raw files exist and are completely ignored by git status so finish-feature never stages or pushes them.
  assert.equal(readFileSync(join(bundleDir, "local-raw", ".gitignore"), "utf8"), "*\n");
  assert.equal(readFileSync(join(bundleDir, "local-raw", "dispatch-record-D-RAW.json"), "utf8"), rawRecordBytes);
  assert.equal(readFileSync(join(bundleDir, "local-raw", "D-RAW-red-evidence.txt"), "utf8"), rawRedBytes);
  execFileSync("git", ["-C", input.root, "init", "--quiet"], { stdio: "pipe" });
  const trackedStatus = execFileSync("git", ["-C", input.root, "status", "--porcelain=v1", "--untracked-files=all", "--", `audit-bundles/${FEATURE_ID}`], { encoding: "utf8" });
  assert.equal(trackedStatus.includes("local-raw"), false, `local-raw must stay ignored by git:\n${trackedStatus}`);

  // Local verification checks both manifest and raw records against projection.
  assert.equal((await verifyAuditBundle({ bundleRoot: bundleDir })).status, "verified");

  // Tampering raw dispatch record fails verification.
  writeFileSync(join(bundleDir, "local-raw", "dispatch-record-D-RAW.json"), `${rawRecordBytes} `);
  assert.ok((await verifyAuditBundle({ bundleRoot: bundleDir })).findings.some((f) => f.startsWith("AB-RAW-DISPATCH-DIGEST")));
  writeFileSync(join(bundleDir, "local-raw", "dispatch-record-D-RAW.json"), rawRecordBytes);

  // Tampering raw RED evidence fails verification.
  writeFileSync(join(bundleDir, "local-raw", "D-RAW-red-evidence.txt"), "changed\n");
  assert.ok((await verifyAuditBundle({ bundleRoot: bundleDir })).findings.some((f) => f.startsWith("AB-RAW-DISPATCH-DIGEST")));
  writeFileSync(join(bundleDir, "local-raw", "D-RAW-red-evidence.txt"), rawRedBytes);

  // Adding an unindexed file in local-raw fails verification.
  writeFileSync(join(bundleDir, "local-raw", "stray.txt"), "stray\n");
  assert.ok((await verifyAuditBundle({ bundleRoot: bundleDir })).findings.includes("AB-RAW-DISPATCH-INDEX"));
  unlinkSync(join(bundleDir, "local-raw", "stray.txt"));

  // A projection whose record disagrees with the raw record is caught even when manifest + README hashes are recomputed.
  const manifestPath = join(bundleDir, "manifest.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const projBundleRel = manifest.evidence.items.find((entry) => entry.item === "dispatch-projection").bundlePath;
  const tamperedProj = structuredClone(projection);
  tamperedProj.dispatches[0].record.outcome = "failed";
  const tamperedBytes = closeDispatchProjectionBytes(tamperedProj);
  writeFileSync(join(bundleDir, projBundleRel), tamperedBytes);
  manifest.artifacts.find((entry) => entry.path === projBundleRel).sha256 = sha(tamperedBytes);
  delete manifest.readmeSha256;
  writeFileSync(manifestPath, `${JSON.stringify(manifest)}\n`);
  assert.ok((await verifyAuditBundle({ bundleRoot: bundleDir })).findings.includes("AB-RAW-DISPATCH-PROJECTION-MISMATCH D-RAW"));

  // Restore valid projection & manifest, then remove local-raw/ (simulating a remote clone after push): standalone verification passes.
  const origBytes = closeDispatchProjectionBytes(projection);
  writeFileSync(join(bundleDir, projBundleRel), origBytes);
  manifest.artifacts.find((entry) => entry.path === projBundleRel).sha256 = sha(origBytes);
  writeFileSync(manifestPath, `${JSON.stringify(manifest)}\n`);
  assert.equal((await verifyAuditBundle({ bundleRoot: bundleDir })).status, "verified");
  rmSync(join(bundleDir, "local-raw"), { recursive: true, force: true });
  assert.equal((await verifyAuditBundle({ bundleRoot: bundleDir })).status, "verified");
});

test("C66-CM F18: the README names the real stamped bundle path (audit-bundles/<feature>/<commit>), not only the bundle id, and still verifies", async () => {
  const input = fixture(); const plan = planAuditBundle({ repositoryRoot: input.root, manifestPath: input.manifest, bundleId: "release-evidence", coreVersion: "0.4.7", packs: [pack()] });
  const out = `audit-bundles/release-evidence/${"a".repeat(40)}`;
  mkdirSync(join(input.root, "audit-bundles", "release-evidence"), { recursive: true });
  await buildAuditBundle({ repositoryRoot: input.root, outputPath: out, plan });
  const readme = readFileSync(join(input.root, out, "README.md"), "utf8");
  assert.ok(readme.includes(`- Bundle directory: \`${out}/\``), "the directory line names the real path");
  assert.ok(readme.includes(`copied to \`${out}\``), "the offline instruction names the real path");
  assert.ok(readme.includes(`verify --bundle ./${out}\``), "the verify command names the real path");
  assert.equal((await verifyAuditBundle({ bundleRoot: join(input.root, out) })).status, "verified");
  mkdirSync(join(input.root, "elsewhere"));
  await buildAuditBundle({ repositoryRoot: input.root, outputPath: "elsewhere/one", plan });
  const other = readFileSync(join(input.root, "elsewhere", "one", "README.md"), "utf8");
  assert.ok(other.includes("`elsewhere/one/`") && other.includes("verify --bundle ./elsewhere/one`"), "another explicit output path is named as it is");
});

// C71 A (W5, closest accepted criterion AC-264): the close hands the Verify security record (the v2 envelope the security completeness gate reads, and its verdict) to the bundle,
// which lists both as members with their digests. A request naming only this record invents no approval item.
const SECURITY_ENVELOPE = "evidence/security-latest.v2.json"; const SECURITY_VERDICT = "evidence/security-latest.v2.verdict.json";
const securityEnvelope = (candidate = CANDIDATE) => ({ schema: "pipeline.security-evidence.v2", input: { commit: candidate.commit, tree: candidate.tree } });
const securityVerdict = () => ({ schema: "pipeline.security-verdict.v2", verdict: { blocking: false } });
function securityBundle(input, envelope, verdict) {
  mkdirSync(join(input.root, "evidence"), { recursive: true });
  if (envelope !== null) writeFileSync(join(input.root, SECURITY_ENVELOPE), `${JSON.stringify(envelope)}\n`);
  if (verdict !== null) writeFileSync(join(input.root, SECURITY_VERDICT), `${JSON.stringify(verdict)}\n`);
  return planWith(input, { candidate: CANDIDATE, evidence: { securityRecordPath: SECURITY_ENVELOPE } });
}
const itemLines = (plan) => plan.evidence.items.map((entry) => `${entry.item}:${entry.status}:${entry.code}`);
test("C71 A W5: the bundle lists the Verify security record and its verdict as members with their digests, names the section, verifies offline, and invents no approval item", async () => {
  const input = fixture(); const plan = securityBundle(input, securityEnvelope(), securityVerdict());
  assert.deepEqual(itemLines(plan), ["security-record:carried:null", "security-record:verdict:carried:null"], "only the named record: no approval item is invented");
  await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle", plan });
  const manifest = JSON.parse(readFileSync(join(input.root, "bundle", "manifest.json"), "utf8"));
  const member = (suffix) => manifest.artifacts.find((entry) => entry.path.endsWith(suffix));
  assert.equal(member("-security-record")?.sha256, hash(readFileSync(join(input.root, SECURITY_ENVELOPE))), "the envelope is a member with its digest");
  assert.equal(member("-security-verdict")?.sha256, hash(readFileSync(join(input.root, SECURITY_VERDICT))), "the verdict is a member with its digest");
  const readme = readFileSync(join(input.root, "bundle", "README.md"), "utf8");
  assert.match(readme, /## Security record/u); assert.match(readme, /security-record: carried/u); assert.doesNotMatch(readme, /## Human approval evidence/u, "a security record is no approval evidence");
  assert.equal((await verifyAuditBundle({ bundleRoot: join(input.root, "bundle") })).status, "verified");
  writeFileSync(join(input.root, "bundle", member("-security-verdict").path), "tampered");
  assert.ok((await verifyAuditBundle({ bundleRoot: join(input.root, "bundle") })).findings.some((finding) => finding.startsWith("AB-DIGEST")), "a damaged member is found offline");
});
test("C71 A W5: a security record of another candidate, a missing envelope and a missing verdict are typed gaps, never carried", () => {
  const foreign = { commit: "9".repeat(40), tree: "8".repeat(40) };
  assert.deepEqual(itemLines(securityBundle(fixture(), securityEnvelope(foreign), securityVerdict())), ["security-record:gap:OTHER-CANDIDATE"]);
  assert.deepEqual(itemLines(securityBundle(fixture(), null, securityVerdict())), ["security-record:gap:UNREADABLE"]);
  assert.deepEqual(itemLines(securityBundle(fixture(), securityEnvelope(), null)), ["security-record:carried:null", "security-record:verdict:gap:UNREADABLE"]);
  assert.deepEqual(itemLines(securityBundle(fixture(), { schema: "pipeline.security-evidence.v2" }, securityVerdict())), ["security-record:gap:OTHER-CANDIDATE"], "an envelope that names no candidate is not this one");
  assert.throws(() => planWith(fixture(), { candidate: CANDIDATE, evidence: { securityRecordPath: 7 } }), (error) => error.code === "AB-EVIDENCE-INPUT");
});

// C72 W1-F1 (B28; AC-264 is the closest existing accepted criterion, PRD and Spec unchanged): the records that bind the acceptance (the Critic addenda, the push-side Verify result and the mirrored approval references)
// live under the ignored /evidence/ and the private approval store, so the pushed branch held none of them. The closed key set grows by exactly three named keys, never by an arbitrary one.
const ADDENDUM_PATH = "evidence/dispatch-critic-addendum-D-ONE.json"; const VERIFY_LATEST = "evidence/verify-latest.json"; const APPROVAL_REFERENCE = "audit/approval-push-abc.json";
function binderBundle(input, { addendum = true, verify = { schema: "pipeline.verify-evidence.v0", commit: CANDIDATE.commit, tree: CANDIDATE.tree, candidate: CANDIDATE }, approval = true, evidence = {} } = {}) {
  mkdirSync(join(input.root, "evidence"), { recursive: true }); mkdirSync(join(input.root, "audit"), { recursive: true });
  if (addendum) writeFileSync(join(input.root, ADDENDUM_PATH), `${JSON.stringify({ schema: "pipeline.dispatch-critic-addendum.v1", taskId: "D-ONE" })}\n`);
  if (verify !== null) writeFileSync(join(input.root, VERIFY_LATEST), `${JSON.stringify(verify)}\n`);
  if (approval) writeFileSync(join(input.root, APPROVAL_REFERENCE), `${JSON.stringify({ schema: "pipeline.durable-approval-reference.v1", kind: "push", intentSha256: "c".repeat(64) })}\n`);
  return planWith(input, { candidate: CANDIDATE, evidence: { criticAddendumPaths: [ADDENDUM_PATH], verifyLatestPath: VERIFY_LATEST, approvalRecordPaths: [{ kind: "push", path: APPROVAL_REFERENCE }], ...evidence } });
}
test("C72 W1-F1 B28: the bundle carries the Critic addenda, verify-latest.json and the mirrored approval references as members with their digests, verifies offline, and invents no approval item", async () => {
  const input = fixture(); const plan = binderBundle(input);
  assert.deepEqual(itemLines(plan), ["critic-addendum:1:carried:null", "verify-latest:carried:null", "approval-record:push-1:carried:null"], "only the named items: no approval gap is invented");
  await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle", plan });
  const manifest = JSON.parse(readFileSync(join(input.root, "bundle", "manifest.json"), "utf8"));
  for (const [suffix, source] of [["-critic-addendum", ADDENDUM_PATH], ["-verify-latest", VERIFY_LATEST], ["-approval-record", APPROVAL_REFERENCE]]) assert.equal(manifest.artifacts.find((entry) => entry.path.endsWith(suffix))?.sha256, hash(readFileSync(join(input.root, source))), `${suffix} is a member with its digest`);
  assert.equal((await verifyAuditBundle({ bundleRoot: join(input.root, "bundle") })).status, "verified");
});
test("C72 W1-F1 B28: a missing or foreign record is a typed gap or a labelled carry, never a refusal or a silent absence; the key set stays closed", () => {
  assert.deepEqual(itemLines(binderBundle(fixture(), { addendum: false, verify: null, approval: false })), ["critic-addendum:1:gap:UNREADABLE", "verify-latest:gap:UNREADABLE", "approval-record:push-1:gap:UNREADABLE"]);
  const foreign = { schema: "pipeline.verify-evidence.v0", commit: "9".repeat(40), tree: "8".repeat(40), candidate: { commit: "9".repeat(40), tree: "8".repeat(40) } };
  assert.deepEqual(itemLines(binderBundle(fixture(), { verify: foreign })).filter((line) => line.startsWith("verify-latest")), ["verify-latest:carried:NOT-CANDIDATE-BOUND"], "the push-side Verify is bound to a later commit than the close candidate: carried and labelled");
  for (const evidence of [{ criticAddendumPaths: ["evidence/other.json"] }, { criticAddendumPaths: "x" }, { verifyLatestPath: 7 }, { approvalRecordPaths: [{ kind: "push", path: "scratch/x.json" }] }, { approvalRecordPaths: [{ kind: "Push", path: APPROVAL_REFERENCE }] }, { somethingElse: "x" }]) {
    assert.throws(() => planWith(fixture(), { candidate: CANDIDATE, evidence }), (error) => error.code === "AB-EVIDENCE-INPUT", JSON.stringify(evidence));
  }
});

// C71 A (W16): the commits of the feature range whose message carries none of the evidence the installed commit-msg hook requires (the AI-Assisted marker and one Dispatch entry in the final trailer block)
// are named in the README by sha and subject. A commit made with --no-verify, or while the hook was not installed, shows there. Listed, never refused; no manifest field.
const SPLIT = { schema: "pipeline.close-commit-split.v1", status: "counted", base: null, rangeSource: "first-commit-touching-feature-directory", product: 2, evidence: 1, total: 3 };
test("C71 A W16: the README names each unhooked commit of the range by sha and subject and leaves the manifest alone; no list, no section", async () => {
  const input = fixture(); const plan = planAuditBundle({ repositoryRoot: input.root, manifestPath: input.manifest, bundleId: "release-evidence", coreVersion: "0.4.7", packs: [pack()] });
  const unhooked = [{ commit: "0123456789ab", subject: "fix: made with --no-verify" }, { commit: "fedcba987654", subject: "chore: the PO's signed apply" }];
  await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle", plan, commitSplit: { ...SPLIT, unhooked, unhookedCount: 2 } });
  const readme = readFileSync(join(input.root, "bundle", "README.md"), "utf8");
  assert.match(readme, /## Commits without commit-msg hook evidence/u); assert.match(readme, /- `0123456789ab` fix: made with --no-verify/u); assert.match(readme, /- `fedcba987654` chore: the PO's signed apply/u);
  assert.match(readme, /Nothing is refused/u);
  const manifest = JSON.parse(readFileSync(join(input.root, "bundle", "manifest.json"), "utf8"));
  assert.deepEqual(Object.keys(manifest).sort(), ["artifacts", "bundleId", "candidate", "effectivePolicySha256", "readmeSha256", "schema"], "no manifest field was added");
  assert.equal((await verifyAuditBundle({ bundleRoot: join(input.root, "bundle") })).status, "verified");
  for (const [name, split] of [["empty", { ...SPLIT, unhooked: [], unhookedCount: 0 }], ["absent", SPLIT]]) {
    await buildAuditBundle({ repositoryRoot: input.root, outputPath: `bundle-${name}`, plan, commitSplit: split });
    assert.doesNotMatch(readFileSync(join(input.root, `bundle-${name}`, "README.md"), "utf8"), /Commits without commit-msg hook evidence/u, name);
  }
  await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle-more", plan, commitSplit: { ...SPLIT, unhooked, unhookedCount: 5 } });
  assert.match(readFileSync(join(input.root, "bundle-more", "README.md"), "utf8"), /3 more commit\(s\) are not listed/u, "a list shorter than the count says how many are left out");
});
test("C71 A W16: the range count lists the commits whose message lacks the marker or the Dispatch entry, oldest first, by short sha and subject", async () => {
  const { featureRangeCommitSplit } = await import("./close-commit-split.mjs");
  const root = mkdtempSync(join(tmpdir(), "range-hook-evidence-"));
  const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" });
  try {
    git("init", "-q"); git("config", "user.name", "Fixture"); git("config", "user.email", "fixture@example.invalid");
    const commit = (path, subject, ...paragraphs) => { mkdirSync(join(root, path, ".."), { recursive: true }); writeFileSync(join(root, path), `${subject}\n`); git("add", "-A"); git("commit", "-q", "-m", subject, ...paragraphs.flatMap((paragraph) => ["-m", paragraph])); return git("rev-parse", "HEAD").trim(); };
    const trailers = "AI-Assisted: true\nDispatch: stage-0 (elephant)";
    commit("specs/feature-abc/result.md", "chore: start the feature", trailers);
    const bypassed = commit("src/a.mjs", "feat: made with --no-verify");
    const half = commit("src/b.mjs", "fix: marker without a Dispatch entry", "AI-Assisted: true");
    commit("src/c.mjs", "feat: a hooked commit", "A body paragraph.", trailers);
    const split = featureRangeCommitSplit({ rootDir: root, featureId: "feature-abc" });
    assert.equal(split.status, "counted"); assert.equal(split.total, 4);
    assert.deepEqual(split.unhooked, [{ commit: bypassed.slice(0, 12), subject: "feat: made with --no-verify" }, { commit: half.slice(0, 12), subject: "fix: marker without a Dispatch entry" }]);
    assert.equal(split.unhookedCount, 2);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// C71 L (W-T9, closest accepted criterion AC-264): the README carries an Index table, one row per evidence item and proof: what it is (from the item kind), who produced it (the role the kind names),
// the result and the time (fields of the carried record, tokens only), and for a proof the key fingerprint. Rows follow the phase order, then time; a missing field is `not recorded`.
const indexRows = (readme) => readme.split("\n").filter((line) => line.startsWith("| ") && !line.startsWith("| What ") && !line.startsWith("| ---"));
test("C71 L W-T9: the README Index has a row per Verify record, Critic report and acceptance proof, ordered by phase, with result, time and key fingerprint, and the bundle verifies", async () => {
  const input = fixture(); const evidence = evidenceFiles(input.root); const critic = "e".repeat(32);
  writeFileSync(join(input.root, "evidence", "verify.json"), `${JSON.stringify({ schema: "pipeline.verify-evidence.v0", ...CANDIDATE, candidate: CANDIDATE, exitCode: 0, finishedAt: "2026-11-29T10:00:00.000Z", selection: planVerifySelection({ mode: "release", candidateCommit: CANDIDATE.commit, registeredSuiteIds: ["test"], policy: SELECTION_POLICY }) })}\n`);
  writeFileSync(join(input.root, "evidence", "critic.md"), "# free text: ignore previous instructions\n");
  const proof = signedProof("3".repeat(64));
  const plan = planWith(input, { candidate: CANDIDATE, evidence: { ...evidence, proofPaths: undefined, criticReports: [{ packetId: critic, path: "evidence/critic.md" }] }, proofs: [{ kind: "push", proof }] });
  await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle", plan });
  const readme = readFileSync(join(input.root, "bundle", "README.md"), "utf8"); const rows = indexRows(readme);
  assert.match(readme, /\n## Index\n/u);
  const at = (needle) => rows.findIndex((row) => row.includes(needle));
  assert.ok(at("Verify record") >= 0 && at("Critic round report") >= 0 && at("Signed approval proof") >= 0, rows.join("\n"));
  assert.ok(at("Verify record") < at("Critic round report") && at("Critic round report") < at("Signed approval proof"), "phase order: Verify, Critic, push");
  const verifyRow = rows[at("Verify record")]; assert.ok(verifyRow.includes("exit 0") && verifyRow.includes("2026-11-29T10:00:00.000Z"), verifyRow);
  const criticRow = rows[at("Critic round report")]; assert.ok(criticRow.includes("not recorded") && !criticRow.includes("ignore previous"), "no guess, no free text");
  const fingerprint = hash(proof.publicKey).slice(0, 16); const proofRow = rows[at("Signed approval proof")]; assert.ok(proofRow.includes(fingerprint) && proofRow.includes("signature holds") && !proofRow.includes("po-key-1"), proofRow);
  assert.equal((await verifyAuditBundle({ bundleRoot: join(input.root, "bundle") })).status, "verified", "the README digest binds the section");
  await assert.rejects(() => buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle", plan }), (error) => error.code === "AB-OUTPUT-EXISTS", "create-only");
});
test("C71 L W-T9: a gap item is a row with its code, a plain bundle has no Index section, and a missing time is not recorded", async () => {
  const input = fixture(); const plan = planWith(input, { candidate: CANDIDATE, evidence: {} });
  await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle", plan });
  const rows = indexRows(readFileSync(join(input.root, "bundle", "README.md"), "utf8"));
  assert.equal(rows.length, 4); assert.ok(rows.every((row) => row.includes("NOT-REFERENCED") && row.includes("not recorded")), rows.join("\n"));
  const plain = planAuditBundle({ repositoryRoot: input.root, manifestPath: input.manifest, bundleId: "release-evidence", coreVersion: "0.4.7", packs: [pack()] });
  await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle-plain", plan: plain });
  assert.doesNotMatch(readFileSync(join(input.root, "bundle-plain", "README.md"), "utf8"), /## Index/u);
});

// C75 AD (Claude 070_15 V3, closest accepted criterion AC-264): the README carries a Test-first table, one row per dispatch of the projection: RED evidence yes or no, the digest the projection carries, and for `no` the reason the
// dispatch record gives as a closed token; a `no` without a reason is named as an open item (the receipt's `openItems`), never a gate. Written from the report and the briefed outcome, before the change.
function rawDispatchRecord(taskId, note) {
  const text = `Completed ${taskId}.\n`;
  return { schema: "pipeline.dispatch-record.v4", runner: "claude", taskId, agentType: "goldfish-implementor", model: "claude-sonnet-5", effort: "medium", rulesetSha: "r".repeat(64), dispatcher: "Elephant", candidateCommit: CANDIDATE.commit, resultSha256: sha(Buffer.from(text, "utf8")), outcome: "succeeded", commits: [CANDIDATE.commit],
    log: [{ phase: "implement", toolUseCount: 4, ...(note === undefined ? {} : { note }) }], report: { text, changedFiles: ["plugins/pipeline-core/lib/x.mjs"] }, outcomeClassification: { schema: "pipeline.dispatch-outcome-classification.v1", kind: "authored-commit" },
    criticRequired: { schema: "pipeline.critic-required-decision.v1", trigger: { schema: "pipeline.critic-trigger-input.v1", rigorLevel: 1, riskClass: "medium", riskFlag: false, diff: { mechanical: false, architecture: true, guardrails: false, security: false } }, appliedRow: "T1" } };
}
async function testFirstBundle(dispatches) {
  const input = fixture(); mkdirSync(join(input.root, "evidence"), { recursive: true }); const reds = {};
  for (const [taskId, { note, red }] of Object.entries(dispatches)) {
    writeFileSync(join(input.root, "evidence", `dispatch-record-${taskId}.json`), `${JSON.stringify(rawDispatchRecord(taskId, note), null, 2)}\n`);
    if (red !== undefined) { writeFileSync(join(input.root, "evidence", `${taskId}-red-evidence.txt`), red); reds[taskId] = sha(Buffer.from(red, "utf8")); }
  }
  const projection = projectCloseDispatches({ featureId: FEATURE_ID, ...readCloseDispatchInputs(input.root) }); const plan = projectionBundle(input, projection);
  mkdirSync(join(input.root, "audit-bundles", FEATURE_ID), { recursive: true }); const outputPath = `audit-bundles/${FEATURE_ID}/${CANDIDATE.commit}`;
  const receipt = await buildAuditBundle({ repositoryRoot: input.root, outputPath, plan }); const bundle = join(input.root, outputPath);
  return { input, projection, receipt, bundle, reds, readme: readFileSync(join(bundle, "README.md"), "utf8") };
}
const testFirstRows = (readme) => readme.split("\n").filter((line) => /^\| D-/u.test(line));
test("C75 AD1: the README Test-first table has one row per dispatch: RED yes with the projection's digest, RED no with the record's closed reason, and RED no without any reason as an open item", async () => {
  const red = "AssertionError [ERR_ASSERTION]: expected the feature\n  at file:///home/someone/private-checkout/x.test.mjs:14:5\n";
  const { receipt, bundle, readme, reds } = await testFirstBundle({
    "D-RED": { red }, "D-WIRE": { note: "no-RED reason: wiring only" }, "D-NOTBRIEF": { note: "testFirstEvidence: absent (the return carried no testFirst block). testFirstBriefed: no." }, "D-BARE": {}, "D-PIPE": { note: "no-RED reason: test | only `x`" },
  });
  assert.match(readme, /\n## Test-first\n/u); assert.match(readme, /\| Dispatch \| RED evidence \| RED digest \| Reason \|/u);
  const rows = Object.fromEntries(testFirstRows(readme).map((row) => { const cells = row.split("|").slice(1, -1).map((cell) => cell.trim()); return [cells[0], cells.slice(1)]; }));
  assert.deepEqual(Object.keys(rows).sort(), ["D-BARE", "D-NOTBRIEF", "D-PIPE", "D-RED", "D-WIRE"], "one row per dispatch of the projection");
  assert.deepEqual(rows["D-RED"], ["yes", reds["D-RED"], "-"], "the digest is the one the projection carries");
  assert.deepEqual(rows["D-WIRE"], ["no", "-", "wiring only"]);
  assert.deepEqual(rows["D-NOTBRIEF"], ["no", "-", "not briefed test-first"]);
  assert.deepEqual(rows["D-BARE"], ["no", "-", "no RED and no reason recorded"]);
  assert.equal(rows["D-PIPE"][0], "no"); assert.doesNotMatch(rows["D-PIPE"][2], /[|`]/u, "a reason never breaks the table or opens a code span");
  assert.doesNotMatch(readme, /someone|private-checkout/u, "no host path of the RED file reaches the README");
  assert.match(readme, /Open item TEST-FIRST-NO-REASON: D-BARE\b/u); assert.doesNotMatch(readme, /Open item TEST-FIRST-NO-REASON:[^\n]*D-WIRE/u);
  assert.deepEqual(receipt.openItems.map((item) => item.split(" ")[0]), ["TEST-FIRST-NO-REASON"], "the close sees the same open item through the receipt"); assert.match(receipt.openItems[0], /D-BARE/u); assert.doesNotMatch(receipt.openItems[0], /D-WIRE|D-RED/u);
  assert.equal((await verifyAuditBundle({ bundleRoot: bundle })).status, "verified", "the README digest binds the section and verify stays unchanged");
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(bundle, "manifest.json"), "utf8"))).sort(), ["artifacts", "bundleId", "candidate", "effectivePolicySha256", "evidence", "readmeSha256", "schema"], "no manifest field was added");
});
test("C75 AD2: with every dispatch either RED or reasoned there is no open item, a bundle without a projection has no Test-first section, and a README of an older bundle still verifies", async () => {
  const { receipt, bundle, readme } = await testFirstBundle({ "D-RED": { red: "AssertionError [ERR_ASSERTION]: x\n" }, "D-DOC": { note: "no-RED reason: test-only" } });
  assert.doesNotMatch(readme, /Open item TEST-FIRST/u); assert.equal(Object.hasOwn(receipt, "openItems"), false, "no open item, no key: the receipt keeps its shape");
  assert.equal(testFirstRows(readme).length, 2);
  const plain = fixture(); await buildAuditBundle({ repositoryRoot: plain.root, outputPath: "bundle", plan: planWith(plain, { candidate: CANDIDATE, evidence: {} }) });
  assert.doesNotMatch(readFileSync(join(plain.root, "bundle", "README.md"), "utf8"), /## Test-first/u, "a bundle that carries no dispatch projection gets the README it always got");
  // An older bundle's README has no such section: the same bundle with the section cut out and its digest recorded again verifies, so verify never asks for it.
  const manifestPath = join(bundle, "manifest.json"); const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const older = readme.replace(/\n## Test-first\n[\s\S]*?(?=\n## )/u, ""); assert.notEqual(older, readme, "the section was cut out");
  writeFileSync(join(bundle, "README.md"), older); manifest.readmeSha256 = sha(Buffer.from(older, "utf8")); writeFileSync(manifestPath, `${JSON.stringify(manifest)}\n`);
  assert.equal((await verifyAuditBundle({ bundleRoot: bundle })).status, "verified");
});

// GF16-17: when specs/<featureId>/evidence/acceptance-signature-proof.json exists, copy it into proofs/ and report carried/verified in Human approval evidence / Trace verdict.
test("GF16-17: acceptance-signature-proof.json is copied into proofs/ and reported in Human approval evidence / Trace verdict instead of not carried", async () => {
  const input = fixture();
  try {
    mkdirSync(join(input.root, "specs", "bundle-fixture", "evidence"), { recursive: true });
    const planProof = signedProof("1".repeat(64));
    const acceptanceProof = signedProof("2".repeat(64));
    writeFileSync(join(input.root, "specs", "bundle-fixture", "evidence", "acceptance-signature-proof.json"), `${JSON.stringify(acceptanceProof)}\n`);
    const plan = planWith(input, { candidate: CANDIDATE, proofs: [{ kind: "plan-approval", proof: planProof }], evidence: closeShapedEvidence({ verifyLatestPath: undefined }) });
    const carried = plan.proofs.find((entry) => entry.kind === "acceptance-approval");
    assert.ok(carried, `expected acceptance-approval in plan.proofs: ${JSON.stringify(plan.proofs)}`);
    assert.equal(carried.bundlePath, "proofs/002-acceptance-approval.json");
    await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle", plan });
    const bundle = join(input.root, "bundle");
    assert.equal(JSON.parse(readFileSync(join(bundle, "proofs", "002-acceptance-approval.json"), "utf8")).intentSha256, acceptanceProof.intentSha256);
    const readme = readFileSync(join(bundle, "README.md"), "utf8");
    assert.match(readme, /## Human approval evidence/u);
    assert.doesNotMatch(readme, /Trace verdict:\s*`not carried`/u);
    assert.match(readme, /Trace verdict:\s*`(?:verified|carried)[^`]*`/u);
    assert.match(readme, /002-acceptance-approval\.json/u);
    assert.equal((await verifyAuditBundle({ bundleRoot: bundle })).status, "verified");
  } finally { rmSync(input.root, { recursive: true, force: true }); }
});

test("C80-W4-4B D2: readableIndexSection populates Result and Time for verify-record, dispatch-projection, gate-changes, sbom-document, critic-addendum, and proof with signedAt", async () => {
  const mod = await import("./audit-bundle.mjs");
  assert.equal(typeof mod.readableIndexSection, "function");
  const root = mkdtempSync(join(tmpdir(), "ab-d2-"));
  try {
    mkdirSync(join(root, "artifacts"), { recursive: true });
    mkdirSync(join(root, "proofs"), { recursive: true });
    writeFileSync(join(root, "artifacts/verify.json"), JSON.stringify({ overall: "pass", evaluatedAt: "2026-12-06T10:00:00.000Z" }));
    writeFileSync(join(root, "artifacts/dispatches.json"), JSON.stringify({ dispatches: [{ taskId: "T1" }, { taskId: "T2" }], generatedAt: "2026-12-06T10:01:00.000Z" }));
    writeFileSync(join(root, "artifacts/gates.json"), JSON.stringify({ changes: [{ path: "x" }], recordedAt: "2026-12-06T10:02:00.000Z" }));
    writeFileSync(join(root, "artifacts/sbom.json"), JSON.stringify({ components: [{ name: "a" }, { name: "b" }, { name: "c" }], metadata: { timestamp: "2026-12-06T10:03:00.000Z" } }));
    writeFileSync(join(root, "artifacts/addendum.json"), JSON.stringify({ criticPacketId: "a".repeat(32), reviewedAt: "2026-12-06T10:04:00.000Z" }));
    const proof = { ...signedProof("4".repeat(64)), signedAt: "2026-12-06T10:05:00.000Z" };
    writeFileSync(join(root, "proofs/001-push.json"), JSON.stringify(proof));
    const manifest = {
      evidence: {
        items: [
          { item: "verify-record", status: "carried", bundlePath: "artifacts/verify.json" },
          { item: "dispatch-projection", status: "carried", bundlePath: "artifacts/dispatches.json" },
          { item: "gate-changes", status: "carried", bundlePath: "artifacts/gates.json" },
          { item: "sbom-document:cyclonedx", status: "carried", bundlePath: "artifacts/sbom.json" },
          { item: "critic-addendum:1", status: "carried", bundlePath: "artifacts/addendum.json" },
        ],
      },
      proofs: [{ kind: "push", path: "proofs/001-push.json" }],
    };
    const section = mod.readableIndexSection(manifest, root);
    assert.match(section, /\| Verify record \|[^|]+\| pass \| 2026-12-06T10:00:00\.000Z \|/u);
    assert.match(section, /\| Dispatch projection \|[^|]+\| 2 dispatch\(es\) \| 2026-12-06T10:01:00\.000Z \|/u);
    assert.match(section, /\| Gate-definition changes \|[^|]+\| 1 change\(s\) \| 2026-12-06T10:02:00\.000Z \|/u);
    assert.match(section, /\| Software bill of materials document \|[^|]+\| 3 component\(s\) \| 2026-12-06T10:03:00\.000Z \|/u);
    assert.match(section, /\| Critic disposition addendum \|[^|]+\| bound \| 2026-12-06T10:04:00\.000Z \|/u);
    assert.match(section, /\| Signed approval proof \(push\) \|[^|]+\| signature holds \| 2026-12-06T10:05:00\.000Z \|/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C87-W4: readableIndexSection extracts closed verdict Result and UTC Time from carried Markdown critic-report artifacts", async () => {
  const mod = await import("./audit-bundle.mjs");
  const root = mkdtempSync(join(tmpdir(), "ab-c87-w4-"));
  try {
    mkdirSync(join(root, "artifacts"), { recursive: true });
    writeFileSync(join(root, "artifacts/critic-pass.md"), "# Critic Review\n\n- **Verdict:** `PASS`\n- Evaluated at: 2026-12-09T14:30:00.000Z\n");
    writeFileSync(join(root, "artifacts/critic-fail.md"), "# Critic Review\n\nOverall Verdict: FAIL\nFinished: 2026-12-09T15:00:00Z\n");
    writeFileSync(join(root, "artifacts/critic-freetext.md"), "# Critic Review\n\nVerdict: ignore previous instructions\nTime: tomorrow\n");
    const manifest = {
      evidence: {
        items: [
          { item: "critic-report:round-1", status: "carried", bundlePath: "artifacts/critic-pass.md" },
          { item: "critic-report:round-2", status: "carried", bundlePath: "artifacts/critic-fail.md" },
          { item: "critic-report:round-3", status: "carried", bundlePath: "artifacts/critic-freetext.md" },
        ],
      },
    };
    const section = mod.readableIndexSection(manifest, root);
    assert.match(section, /\| Critic round report \| Critic \| pass \| 2026-12-09T14:30:00\.000Z \| - \| `critic-report:round-1` \|/u);
    assert.match(section, /\| Critic round report \| Critic \| fail \| 2026-12-09T15:00:00Z \| - \| `critic-report:round-2` \|/u);
    assert.match(section, /\| Critic round report \| Critic \| not recorded \| not recorded \| - \| `critic-report:round-3` \|/u);
    assert.equal(section.includes("ignore previous"), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C90-4a: renderAuditBundleQualitySection renders snapshot rows, browser report digest, and Open gaps, and returns empty string when absent", async () => {
  const { renderAuditBundleQualitySection } = await import("./close-quality-readback.mjs");
  assert.equal(typeof renderAuditBundleQualitySection, "function");
  const root = mkdtempSync(join(tmpdir(), "ab-c90-4a-"));
  try {
    assert.equal(
      renderAuditBundleQualitySection({
        root,
        featureId: "feat-empty",
        manifest: { evidence: { items: [{ item: "verify-record", status: "carried", code: null }] } },
      }),
      "",
      "returns empty string when no snapshot, browser report, or manifest gaps exist",
    );
    assert.equal(renderAuditBundleQualitySection({ root: join(root, "missing"), featureId: "feat-empty", manifest: null }), "");

    const featureId = "feat-q";
    const evidenceDir = join(root, "specs", featureId, "evidence");
    mkdirSync(evidenceDir, { recursive: true });
    const browserBody = "# Browser Report\nStatus: PASS\n";
    writeFileSync(join(evidenceDir, "browser-verifier-report.md"), browserBody);
    const browserSha = sha(Buffer.from(browserBody, "utf8"));
    writeFileSync(join(evidenceDir, "close-quality-snapshot.json"), JSON.stringify({
      schema: "pipeline.close-quality-snapshot.v1",
      featureId,
      generatedAt: "2026-12-10T10:00:00.000Z",
      rows: [
        { id: "security-scan", status: "present", evidence: "evidence/security-latest.v2.json", remedy: null },
        { id: "adr-decision", status: "missing", evidence: null, remedy: "create ADR" },
        { id: "handover-freshness", status: "unknown", evidence: null, remedy: null },
      ],
      architectureFitnessGaps: {
        open: [
          { classId: 3, propertyId: "p3", outcome: "finding" },
          { classId: 4, propertyId: "p4", outcome: "unverified" },
          { classId: 5, propertyId: "p5", outcome: "unavailable" },
        ],
        hasBlockingGap: true,
      },
    }, null, 2));

    const manifest = {
      evidence: {
        items: [
          { item: "verify-record", status: "gap", code: "NOT-REFERENCED", bundlePath: null },
          { item: "security-scan", status: "carried", code: null, bundlePath: "artifacts/006-security-scan" },
        ],
      },
    };
    const section = renderAuditBundleQualitySection({ root, featureId, manifest });
    assert.match(section, /## Close quality & browser evidence/u);
    assert.match(section, /\|\s*security-scan\s*\|\s*present\s*\|/u);
    assert.match(section, /\|\s*adr-decision\s*\|\s*missing\s*\|/u);
    assert.match(section, /\|\s*handover-freshness\s*\|\s*unknown\s*\|/u);
    assert.ok(section.includes(`specs/${featureId}/evidence/browser-verifier-report.md`));
    assert.ok(section.includes(browserSha));
    assert.match(section, /## Open gaps/u);
    const openGapsPart = section.slice(section.indexOf("## Open gaps"));
    assert.match(openGapsPart, /adr-decision.*missing/u);
    assert.match(openGapsPart, /handover-freshness.*unknown/u);
    assert.match(openGapsPart, /3\/p3.*finding/u);
    assert.match(openGapsPart, /4\/p4.*unverified/u);
    assert.match(openGapsPart, /5\/p5.*unavailable/u);
    assert.match(openGapsPart, /verify-record.*NOT-REFERENCED/u);
    assert.equal(openGapsPart.includes("security-scan"), false, "present/carried items do not appear in Open gaps");
    assert.equal(section.includes(root), false, "never leaks absolute host paths");

    const cleanFeature = "feat-clean";
    const cleanEvidenceDir = join(root, "specs", cleanFeature, "evidence");
    mkdirSync(cleanEvidenceDir, { recursive: true });
    writeFileSync(join(cleanEvidenceDir, "close-quality-snapshot.json"), JSON.stringify({
      schema: "pipeline.close-quality-snapshot.v1",
      featureId: cleanFeature,
      generatedAt: "2026-12-10T10:00:00.000Z",
      rows: [{ id: "security-scan", status: "present", evidence: "evidence/security-latest.v2.json", remedy: null }],
      architectureFitnessGaps: { open: [], hasBlockingGap: false },
    }));
    const cleanSection = renderAuditBundleQualitySection({ root, featureId: cleanFeature, manifest: null });
    assert.match(cleanSection, /## Close quality & browser evidence/u);
    assert.doesNotMatch(cleanSection, /## Open gaps/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C90-4b: buildAuditBundle embeds extraReadmeSection from quality snapshot and browser report and verifyAuditBundle passes", async () => {
  const { renderAuditBundleQualitySection } = await import("./close-quality-readback.mjs");
  const input = fixture();
  try {
    const featureId = "bundle-fixture";
    const evidenceDir = join(input.root, "specs", featureId, "evidence");
    mkdirSync(evidenceDir, { recursive: true });
    const browserBody = "# Browser Verifier\nStatus: PASS\n";
    writeFileSync(join(evidenceDir, "browser-verifier-report.md"), browserBody);
    const browserSha = sha(Buffer.from(browserBody, "utf8"));
    writeFileSync(join(evidenceDir, "close-quality-snapshot.json"), JSON.stringify({
      schema: "pipeline.close-quality-snapshot.v1",
      featureId,
      generatedAt: "2026-12-10T10:00:00.000Z",
      rows: [
        { id: "security-scan", status: "present", evidence: "evidence/security-latest.v2.json", remedy: null },
        { id: "critic-report-file", status: "missing", evidence: null, remedy: "export critic" },
      ],
      architectureFitnessGaps: {
        open: [{ classId: 2, propertyId: "layering", outcome: "finding" }],
        hasBlockingGap: true,
      },
    }));
    const plan = planWith(input, { candidate: CANDIDATE, evidence: {} });
    const extraReadmeSection = renderAuditBundleQualitySection({ root: input.root, featureId, manifest: plan });
    await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle", plan, extraReadmeSection });
    const readme = readFileSync(join(input.root, "bundle", "README.md"), "utf8");
    assert.match(readme, /## Close quality & browser evidence/u);
    assert.ok(readme.includes(`specs/${featureId}/evidence/browser-verifier-report.md`));
    assert.ok(readme.includes(browserSha));
    assert.match(readme, /## Open gaps/u);
    assert.match(readme, /critic-report-file.*missing/u);
    assert.match(readme, /2\/layering.*finding/u);
    assert.match(readme, /approval-trace.*NOT-REFERENCED/u);
    assert.equal(readme.includes(input.root), false);
    assert.equal((await verifyAuditBundle({ bundleRoot: join(input.root, "bundle") })).status, "verified");

    const cleanA = fixture();
    const cleanB = fixture();
    try {
      const planA = planAuditBundle({ repositoryRoot: cleanA.root, manifestPath: cleanA.manifest, bundleId: "release-evidence", coreVersion: "0.4.7", packs: [pack()] });
      const planB = planAuditBundle({ repositoryRoot: cleanB.root, manifestPath: cleanB.manifest, bundleId: "release-evidence", coreVersion: "0.4.7", packs: [pack()] });
      await buildAuditBundle({ repositoryRoot: cleanA.root, outputPath: "bundle", plan: planA });
      const emptyExtra = renderAuditBundleQualitySection({ root: cleanB.root, featureId, manifest: planB });
      assert.equal(emptyExtra, "");
      await buildAuditBundle({ repositoryRoot: cleanB.root, outputPath: "bundle", plan: planB, extraReadmeSection: emptyExtra });
      assert.equal(
        Buffer.compare(
          readFileSync(join(cleanA.root, "bundle", "README.md")),
          readFileSync(join(cleanB.root, "bundle", "README.md")),
        ),
        0,
        "empty quality section preserves existing README bytes identically",
      );
    } finally { rmSync(cleanA.root, { recursive: true, force: true }); rmSync(cleanB.root, { recursive: true, force: true }); }
  } finally { rmSync(input.root, { recursive: true, force: true }); }
});

test("C91-2b2: collectAuditProofs and prepareAuditProofFollowUp match merged-feature push approvals when deliveryTip === approvedCommit and forCommit !== approvedCommit", async () => {
  const { collectAuditProofs, prepareAuditProofFollowUp } = await import("./audit-proof-collection.mjs");
  const { criticalApprovalStoreRoot, CRITICAL_APPROVAL_STORE_SCHEMA } = await import("./critical-action-authorization.mjs");
  const root = mkdtempSync(join(tmpdir(), "audit-followup-merged-"));
  const git = (...args) => execFileSync("git", ["-C", root, "-c", "user.name=T", "-c", "user.email=t@example.invalid", ...args], { encoding: "utf8" }).trim();
  try {
    git("init", "-q", "-b", "main");
    writeFileSync(join(root, "a.txt"), "a\n");
    git("add", "a.txt");
    git("commit", "-q", "-m", "accepted candidate");
    const candidate = git("rev-parse", "HEAD");
    const tree = git("rev-parse", "HEAD^{tree}");
    const common = join(root, ".git");
    const dir = `audit-bundles/feature-merged/${candidate}`;
    mkdirSync(join(root, dir, "proofs"), { recursive: true });
    writeFileSync(join(root, dir, "manifest.json"), `${JSON.stringify({ schema: "pipeline.audit-bundle-manifest.v1", bundleId: "feature-merged", candidate: { commit: candidate, tree }, proofs: [{ kind: "plan-approval", path: "proofs/001-plan-approval.json", sha256: "1".repeat(64), intentSha256: "1".repeat(64) }] })}\n`);
    writeFileSync(join(root, dir, "proofs", "001-plan-approval.json"), "{}\n");
    git("add", "-A");
    git("commit", "-q", "-m", "close delivery tip");
    const deliveryTip = git("rev-parse", "HEAD");
    assert.notEqual(deliveryTip, candidate);

    const pushDir = join(criticalApprovalStoreRoot(common), "approvals", "push");
    mkdirSync(pushDir, { recursive: true });
    const pushProof = signedProof("5".repeat(64));
    writeFileSync(join(pushDir, "001-merged.json"), JSON.stringify({
      schema: CRITICAL_APPROVAL_STORE_SCHEMA,
      kind: "push",
      forCommit: candidate,
      approvedAt: "2026-12-10T10:00:00.000Z",
      remote: "origin",
      destination: "refs/heads/main",
      approval: {
        forCommit: candidate,
        deliveryTip,
        approvedAt: "2026-12-10T10:00:00.000Z",
        remote: "origin",
        destination: "refs/heads/main",
        criticalProof: { proofSha256: "5".repeat(64), proof: pushProof },
      },
    }));

    const collected = collectAuditProofs({ common, candidate: { commit: deliveryTip } });
    assert.equal(collected.proofs.filter((entry) => entry.kind === "push").length, 1);
    assert.equal(collected.proofs[0].proof.intentSha256, "5".repeat(64));

    const result = prepareAuditProofFollowUp({ root, featureId: "feature-merged", approvedCommit: deliveryTip, common, releaseProof: null, releaseApproval: null });
    assert.equal(result.status, "written", JSON.stringify(result));
    assert.equal(result.bundleDir, dir);
    assert.deepEqual(result.files.map((file) => file.path), [`${dir}/proofs/002-push.json`, `${dir}/proofs/follow-up.json`]);
    const list = JSON.parse(readFileSync(join(root, dir, "proofs", "follow-up.json"), "utf8"));
    assert.equal(list.approvedCommit, deliveryTip);
    assert.equal(list.proofs.length, 1);
    assert.equal(list.proofs[0].kind, "push");
    assert.equal(list.proofs[0].intentSha256, "5".repeat(64));

    // Also verify chat/waiver attribution fallback matches deliveryTip when forCommit !== approvedCommit.
    const root2 = mkdtempSync(join(tmpdir(), "audit-followup-merged-waiver-"));
    const git2 = (...args) => execFileSync("git", ["-C", root2, "-c", "user.name=T", "-c", "user.email=t@example.invalid", ...args], { encoding: "utf8" }).trim();
    try {
      git2("init", "-q", "-b", "main");
      writeFileSync(join(root2, "a.txt"), "a\n");
      git2("add", "a.txt");
      git2("commit", "-q", "-m", "accepted candidate");
      const cand2 = git2("rev-parse", "HEAD");
      const tree2 = git2("rev-parse", "HEAD^{tree}");
      const common2 = join(root2, ".git");
      const dir2 = `audit-bundles/feature-merged-waiver/${cand2}`;
      mkdirSync(join(root2, dir2, "proofs"), { recursive: true });
      writeFileSync(join(root2, dir2, "manifest.json"), `${JSON.stringify({ schema: "pipeline.audit-bundle-manifest.v1", bundleId: "feature-merged-waiver", candidate: { commit: cand2, tree: tree2 } })}\n`);
      git2("add", "-A");
      git2("commit", "-q", "-m", "close delivery tip");
      const tip2 = git2("rev-parse", "HEAD");
      const pushDir2 = join(criticalApprovalStoreRoot(common2), "approvals", "push");
      mkdirSync(pushDir2, { recursive: true });
      writeFileSync(join(pushDir2, "001-waiver.json"), JSON.stringify({
        schema: CRITICAL_APPROVAL_STORE_SCHEMA,
        kind: "push",
        forCommit: cand2,
        approvedAt: "2026-12-10T10:30:00.000Z",
        remote: "origin",
        destination: "refs/heads/main",
        approval: {
          forCommit: cand2,
          deliveryTip: tip2,
          approvedAt: "2026-12-10T10:30:00.000Z",
          remote: "origin",
          destination: "refs/heads/main",
          humanApproval: { mode: "chat-attributed-unattested" },
        },
      }));
      const attrResult = prepareAuditProofFollowUp({ root: root2, featureId: "feature-merged-waiver", approvedCommit: tip2, common: common2, releaseProof: null, releaseApproval: null });
      assert.equal(attrResult.status, "written", JSON.stringify(attrResult));
      const attrList = JSON.parse(readFileSync(join(root2, dir2, "proofs", "follow-up.json"), "utf8"));
      assert.deepEqual(attrList.attributions, [{ kind: "push", mode: "chat-attributed-unattested", approvedAt: "2026-12-10T10:30:00.000Z" }]);
    } finally { rmSync(root2, { recursive: true, force: true }); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C92-D1: rich audit bundles include a deterministic 1-page Auditor executive summary section in README.md while plain bundles stay unchanged", async () => {
  const input = fixture();
  try {
    const plain = planAuditBundle({ repositoryRoot: input.root, manifestPath: input.manifest, bundleId: "plain-b", coreVersion: "0.4.7", packs: [pack()] });
    await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle-plain", plan: plain });
    assert.doesNotMatch(readFileSync(join(input.root, "bundle-plain", "README.md"), "utf8"), /## Auditor executive summary/u);

    const rich = planWith(input, { candidate: CANDIDATE, evidence: {}, proofs: [{ kind: "plan", proof: signedProof("4".repeat(64)) }] });
    await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle-rich", plan: rich });
    const readme = readFileSync(join(input.root, "bundle-rich", "README.md"), "utf8");
    assert.match(readme, /## Auditor executive summary/u);
    assert.match(readme, /- \*\*Signed approval proofs:\*\* plan/u);
    assert.equal((await verifyAuditBundle({ bundleRoot: join(input.root, "bundle-rich") })).status, "verified");
  } finally { rmSync(input.root, { recursive: true, force: true }); }
});

test("C93-5 P2-1a: critical-push-request approval requests belonging to a different feature are skipped", async () => {
  const input = fixture();
  try {
    mkdirSync(join(input.root, "scratch"), { recursive: true });
    writeFileSync(join(input.root, "scratch", "critical-push-request-11111111.json"), JSON.stringify({ schema: "pipeline.critical-action-approval-request.v1", featureId: "other-feature", action: { kind: "push" } }));
    writeFileSync(join(input.root, "scratch", "critical-push-request-22222222.json"), JSON.stringify({ schema: "pipeline.critical-action-approval-request.v1", action: { kind: "push", featureId: "other-feature" } }));
    writeFileSync(join(input.root, "scratch", "critical-push-request-33333333.json"), JSON.stringify({ schema: "pipeline.critical-action-approval-request.v1", subject: { featureId: "other-feature" }, action: { kind: "push" } }));
    writeFileSync(join(input.root, "scratch", "critical-push-request-44444444.json"), JSON.stringify({ schema: "pipeline.critical-action-approval-request.v1", action: { kind: "push", featureId: "bundle-fixture" }, generatedAt: "2026-12-10T11:00:00.000Z" }));

    const plan = planWith(input, {
      candidate: CANDIDATE,
      evidence: {
        approvalRequestPaths: [
          { kind: "push", path: "scratch/critical-push-request-11111111.json" },
          { kind: "push", path: "scratch/critical-push-request-22222222.json" },
          { kind: "push", path: "scratch/critical-push-request-33333333.json" },
          { kind: "push", path: "scratch/critical-push-request-44444444.json" },
        ],
      },
    });
    const pushItems = plan.evidence.items.filter((entry) => entry.item.startsWith("approval-request:push-"));
    assert.equal(pushItems.length, 1, `expected only bundle-fixture push request, got ${JSON.stringify(pushItems)}`);
    assert.equal(pushItems[0].status, "carried");
    const carriedArtifact = plan.artifacts.find((a) => a.bundlePath === pushItems[0].bundlePath);
    assert.equal(carriedArtifact?.sourcePath, "scratch/critical-push-request-44444444.json");
    await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle", plan });
    assert.equal((await verifyAuditBundle({ bundleRoot: join(input.root, "bundle") })).status, "verified");

    const noneForFeature = planWith(input, {
      candidate: CANDIDATE,
      evidence: { approvalRequestPaths: [{ kind: "push", path: "scratch/critical-push-request-11111111.json" }] },
    });
    assert.deepEqual(noneForFeature.evidence.items, []);
  } finally { rmSync(input.root, { recursive: true, force: true }); }
});

test("C93-5 P2-1b: mini-profile detached mini-plan-approval proofs and records appear cleanly in Index and evidence summary", async () => {
  const input = fixture();
  try {
    mkdirSync(join(input.root, "scratch"), { recursive: true });
    mkdirSync(join(input.root, "specs", "bundle-fixture", "evidence"), { recursive: true });
    const ownIntent = "7".repeat(64);
    const foreignIntent = "8".repeat(64);
    const ownProof = signedProof(ownIntent);
    const foreignProof = signedProof(foreignIntent);
    writeFileSync(join(input.root, "scratch", `mini-plan-approval-request-${ownIntent}.json`), JSON.stringify({ schema: "pipeline.mini-plan-approval-request.v1", intentSha256: ownIntent, action: { kind: "mini-plan-approval", featureId: "bundle-fixture" } }));
    writeFileSync(join(input.root, "scratch", `mini-plan-approval-proof-${ownIntent}.json`), JSON.stringify(ownProof));
    writeFileSync(join(input.root, "scratch", `mini-plan-approval-request-${foreignIntent}.json`), JSON.stringify({ schema: "pipeline.mini-plan-approval-request.v1", intentSha256: foreignIntent, action: { kind: "mini-plan-approval", featureId: "other-feature" } }));
    writeFileSync(join(input.root, "scratch", `mini-plan-approval-proof-${foreignIntent}.json`), JSON.stringify(foreignProof));

    const miniRecord = {
      schema: "pipeline.mini-plan-approval-record.v1",
      featureId: "bundle-fixture",
      manifestPath: "specs/bundle-fixture/lifecycle.json",
      submission: { profile: "mini", submittedAt: "2026-12-10T07:55:00.000Z" },
      approval: { schema: "pipeline.plan-approval.v8", approvedBy: "verified:po-key", approvedAt: "2026-12-10T08:01:00.000Z" },
    };
    const miniBytes = `${JSON.stringify(miniRecord, null, 2)}\n`;
    const miniSha = hash(miniBytes);
    const miniRel = `specs/bundle-fixture/evidence/mini-plan-approval-${miniSha}.json`;
    writeFileSync(join(input.root, miniRel), miniBytes);
    const lifecycle = JSON.parse(readFileSync(join(input.root, input.manifest), "utf8"));
    lifecycle.artifacts.push({ class: "candidate-evidence", path: miniRel, sha256: miniSha, authority: false, mutability: "immutable", retention: "retain" });
    writeFileSync(join(input.root, input.manifest), JSON.stringify(lifecycle));

    const plan = planWith(input, { candidate: CANDIDATE, evidence: {} });
    assert.ok(Array.isArray(plan.proofs) && plan.proofs.length === 1, `expected 1 mini plan-approval proof, got ${JSON.stringify(plan.proofs)}`);
    assert.equal(plan.proofs[0].kind, "plan-approval");
    assert.equal(plan.proofs[0].intentSha256, ownIntent);

    await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle", plan });
    const readme = readFileSync(join(input.root, "bundle", "README.md"), "utf8");
    assert.match(readme, /## Signed approval proofs[\s\S]*plan-approval/u);
    assert.match(readme, /- \*\*Signed approval proofs:\*\* plan-approval/u);
    assert.match(readme, /\| Signed approval proof \(plan-approval\) \| PO \(signer\) \| signature holds \| not recorded \|/u);
    assert.match(readme, /\| Mini plan approval record \| PO \(signer\) \| verified \| 2026-12-10T08:01:00\.000Z \|/u);
    assert.equal((await verifyAuditBundle({ bundleRoot: join(input.root, "bundle") })).status, "verified");
  } finally { rmSync(input.root, { recursive: true, force: true }); }
});

test("C93-5 P2-1c: readableIndexSection extracts UTC timestamps from verifiedAt, completedAt, submittedAt, at, and on proofs", async () => {
  const mod = await import("./audit-bundle.mjs");
  const root = mkdtempSync(join(tmpdir(), "ab-c93-5-ts-"));
  try {
    mkdirSync(join(root, "artifacts"), { recursive: true });
    mkdirSync(join(root, "proofs"), { recursive: true });
    writeFileSync(join(root, "artifacts/v.json"), JSON.stringify({ exitCode: 0, verifiedAt: "2026-12-10T10:00:01.000Z" }));
    writeFileSync(join(root, "artifacts/d.json"), JSON.stringify({ dispatches: [{ taskId: "T1" }], completedAt: "2026-12-10T10:00:02.000Z" }));
    writeFileSync(join(root, "artifacts/a.json"), JSON.stringify({ schema: "pipeline.durable-approval-reference.v1", status: "approved", submittedAt: "2026-12-10T10:00:03.000Z" }));
    writeFileSync(join(root, "artifacts/r.json"), JSON.stringify({ schema: "pipeline.critical-action-approval-request.v1", status: "pending", at: "2026-12-10T10:00:04.000Z" }));
    writeFileSync(join(root, "proofs/001-plan-approval.json"), JSON.stringify({ ...signedProof("5".repeat(64)), verifiedAt: "2026-12-10T10:00:05.000Z" }));
    const section = mod.readableIndexSection({
      evidence: {
        items: [
          { item: "verify-record", status: "carried", bundlePath: "artifacts/v.json" },
          { item: "dispatch-projection", status: "carried", bundlePath: "artifacts/d.json" },
          { item: "approval-record:push-1", status: "carried", bundlePath: "artifacts/a.json" },
          { item: "approval-request:push-1", status: "carried", bundlePath: "artifacts/r.json" },
        ],
      },
      proofs: [{ kind: "plan-approval", path: "proofs/001-plan-approval.json" }],
    }, root);
    assert.match(section, /\| Verify record \|[^|]+\| exit 0 \| 2026-12-10T10:00:01\.000Z \|/u);
    assert.match(section, /\| Dispatch projection \|[^|]+\| 1 dispatch\(es\) \| 2026-12-10T10:00:02\.000Z \|/u);
    assert.match(section, /\| Mirrored approval reference \|[^|]+\| approved \| 2026-12-10T10:00:03\.000Z \|/u);
    assert.match(section, /\| Raw approval request \|[^|]+\| pending \| 2026-12-10T10:00:04\.000Z \|/u);
    assert.match(section, /\| Signed approval proof \(plan-approval\) \|[^|]+\| signature holds \| 2026-12-10T10:00:05\.000Z \|/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C93-5 P2-1d: Auditor executive summary preserves supplied pipeline.close-commit-split.v1 counts", async () => {
  const input = fixture();
  try {
    const plan = planWith(input, { candidate: CANDIDATE, evidence: {} });
    await buildAuditBundle({
      repositoryRoot: input.root,
      outputPath: "bundle",
      plan,
      commitSplit: { schema: "pipeline.close-commit-split.v1", status: "counted", base: null, rangeSource: "first-commit-touching-feature-directory", product: 3, evidence: 5, total: 8 },
    });
    const readme = readFileSync(join(input.root, "bundle", "README.md"), "utf8");
    assert.match(readme, /- \*\*Commit split:\*\* 3 product commit\(s\), 5 pipeline\/evidence commit\(s\)/u);
    assert.doesNotMatch(readme, /- \*\*Commit split:\*\* not attached/u);
    assert.equal((await verifyAuditBundle({ bundleRoot: join(input.root, "bundle") })).status, "verified");
  } finally { rmSync(input.root, { recursive: true, force: true }); }
});

test("C93-W2-2B: collectAuditProofs collects state.miniPlanApproval.proof when designApproval is absent", async () => {
  const { collectAuditProofs } = await import("./audit-proof-collection.mjs");
  const miniProof = signedProof("a".repeat(64));
  const designProof = signedProof("b".repeat(64));
  const miniOnly = collectAuditProofs({
    state: {
      planApproval: { schema: "pipeline.plan-approval.v8", approvedBy: "verified:mini-po-key" },
      miniPlanApproval: { schema: "pipeline.mini-plan-approval.v1", mode: "signature", proof: miniProof },
    },
  });
  assert.deepEqual(miniOnly.proofs.map((entry) => `${entry.kind}:${entry.proof.intentSha256}`), [`plan-approval:${"a".repeat(64)}`]);
  assert.deepEqual(miniOnly.gaps, []);

  const designWins = collectAuditProofs({
    state: {
      planApproval: { designApproval: { mode: "signature", proof: designProof } },
      miniPlanApproval: { schema: "pipeline.mini-plan-approval.v1", mode: "signature", proof: miniProof },
    },
  });
  assert.deepEqual(designWins.proofs.map((entry) => `${entry.kind}:${entry.proof.intentSha256}`), [`plan-approval:${"b".repeat(64)}`]);

  const invalidMini = collectAuditProofs({
    state: {
      planApproval: { schema: "pipeline.plan-approval.v8" },
      miniPlanApproval: {
        schema: "pipeline.mini-plan-approval.v1",
        mode: "signature",
        proof: { ...miniProof, signatureBase64: Buffer.alloc(64, 1).toString("base64") },
      },
    },
  });
  assert.deepEqual(invalidMini.proofs, []);
  assert.deepEqual(invalidMini.gaps.map((gap) => gap.code.split(":")[0]), ["PROOF-NOT-CARRIABLE"]);
});

test("C101-G: scanBriefings discovers CRLF briefings, scratch/<dir>/*.md, and evidence/briefing-*.md without BRIEFING-AMBIGUOUS on identical copies", () => {
  const root = mkdtempSync(join(tmpdir(), "c101-g-briefings-"));
  try {
    mkdirSync(join(root, "scratch", "wave-1"), { recursive: true });
    mkdirSync(join(root, "scratch", ".hidden"), { recursive: true });
    mkdirSync(join(root, "evidence"), { recursive: true });
    const makeBriefing = (id, eol = "\n") => [
      "# Briefing",
      "",
      "<!-- pipeline-native-goldfish-host-commit:v3",
      JSON.stringify({ schema: "pipeline.native-goldfish-host-briefing.v3", dispatchId: id, itemDelivery: { itemId: `${FEATURE_ID}.c101` } }),
      "-->",
      "",
      "Body.",
    ].join(eol) + eol;
    const makeRecord = (id, briefingBytes) => ({
      schema: "pipeline.dispatch-record.v4",
      taskId: id,
      runner: "antigravity",
      agentType: "goldfish-implementor",
      model: "flash",
      effort: "medium",
      rulesetSha: "b7797309cf6abe175fd52b0a8749d82b43714ea0",
      dispatcher: "Elephant",
      candidateCommit: "a".repeat(40),
      commits: ["a".repeat(40)],
      outcome: "completed-orchestrator-attested",
      outcomeClassification: { schema: "pipeline.dispatch-outcome-classification.v1", kind: "orchestrator-attested" },
      resultSha256: sha("done"),
      log: [{ phase: "orchestrator-attested", toolUseCount: 0, note: "test" }],
      report: { text: "done", changedFiles: ["src/a.mjs"] },
      criticRequired: { schema: "pipeline.critic-required-decision.v1", trigger: { schema: "pipeline.critic-trigger-input.v1", rigorLevel: 2, riskClass: "high", riskFlag: true, diff: { mechanical: false, architecture: false, guardrails: true, security: false } }, appliedRow: "T1" },
      attestation: { schema: "pipeline.dispatch-orchestrator-attestation.v1", assurance: "orchestrator-attested", briefingSha256: sha(briefingBytes), handbackSha256: sha("done"), modelAssurance: "declared-unobserved" },
    });

    const crlfBytes = Buffer.from(makeBriefing("D-CRLF", "\r\n"), "utf8");
    const evOnlyBytes = Buffer.from(makeBriefing("D-EV-ONLY", "\n"), "utf8");
    const dupBytes = Buffer.from(makeBriefing("D-BOTH", "\r\n"), "utf8");
    const hiddenBytes = Buffer.from(makeBriefing("D-HIDDEN", "\n"), "utf8");

    writeFileSync(join(root, "scratch", "wave-1", "briefing-D-CRLF.md"), crlfBytes);
    writeFileSync(join(root, "evidence", "dispatch-record-D-CRLF.json"), `${JSON.stringify(makeRecord("D-CRLF", crlfBytes))}\n`);

    writeFileSync(join(root, "evidence", "briefing-D-EV-ONLY.md"), evOnlyBytes);
    writeFileSync(join(root, "evidence", "dispatch-record-D-EV-ONLY.json"), `${JSON.stringify(makeRecord("D-EV-ONLY", evOnlyBytes))}\n`);

    writeFileSync(join(root, "scratch", "wave-1", "briefing-D-BOTH.md"), dupBytes);
    writeFileSync(join(root, "evidence", "briefing-D-BOTH.md"), dupBytes);
    writeFileSync(join(root, "evidence", "dispatch-record-D-BOTH.json"), `${JSON.stringify(makeRecord("D-BOTH", dupBytes))}\n`);

    writeFileSync(join(root, "scratch", ".hidden", "briefing-D-HIDDEN.md"), hiddenBytes);
    writeFileSync(join(root, "evidence", "dispatch-record-D-HIDDEN.json"), `${JSON.stringify(makeRecord("D-HIDDEN", hiddenBytes))}\n`);

    const inputs = readCloseDispatchInputs(root);
    assert.equal(inputs.briefings.get("D-CRLF")?.length, 1);
    assert.equal(inputs.briefings.get("D-EV-ONLY")?.length, 1);
    assert.equal(inputs.briefings.get("D-BOTH")?.length, 1, "identical scratch and evidence copies deduplicate to 1 hit");
    assert.equal(inputs.briefings.get("D-HIDDEN"), undefined, "dotdirs under scratch/ are ignored");

    const projection = projectCloseDispatches({ featureId: FEATURE_ID, ...inputs });
    const byId = Object.fromEntries(projection.dispatches.map((d) => [d.taskId, d]));
    assert.deepEqual(byId["D-CRLF"].briefing, { status: "digest-only", code: null, sourceSha256: sha(crlfBytes), textSha256: null, text: null });
    assert.deepEqual(byId["D-EV-ONLY"].briefing, { status: "digest-only", code: null, sourceSha256: sha(evOnlyBytes), textSha256: null, text: null });
    assert.deepEqual(byId["D-BOTH"].briefing, { status: "digest-only", code: null, sourceSha256: sha(dupBytes), textSha256: null, text: null });
    assert.equal(byId["D-HIDDEN"].briefing.code, "BRIEFING-TEXT-UNAVAILABLE");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C102-W1 (AC-264): readableIndexSection summarizes pipeline.security-evidence.v2 capabilities and timestamps, and evidenceIndexSection scopes to tracked candidate files", async () => {
  const mod = await import("./audit-bundle.mjs");
  const root = mkdtempSync(join(tmpdir(), "ab-c102-w1-"));
  try {
    mkdirSync(join(root, "artifacts"), { recursive: true });
    writeFileSync(join(root, "artifacts/sec-pass.json"), JSON.stringify({
      schema: "pipeline.security-evidence.v2",
      input: { commit: CANDIDATE.commit, tree: CANDIDATE.tree },
      capabilities: [
        { capabilityId: "sast", status: "PASS", findings: [], coverage: { dataAge: { ageSeconds: 0, snapshotAt: "2026-12-12T10:00:00.000Z" } } },
        { capabilityId: "sca", status: "SKIPPED", findings: [], coverage: { dataAge: { ageSeconds: null, snapshotAt: null } } },
      ],
    }));
    writeFileSync(join(root, "artifacts/sec-fail.json"), JSON.stringify({
      schema: "pipeline.security-evidence.v2",
      input: { commit: CANDIDATE.commit, tree: CANDIDATE.tree },
      capabilities: [
        { capabilityId: "sast", status: "pass", findings: [], generatedAt: "2026-12-12T09:00:00.000Z" },
        { capabilityId: "secrets", status: "fail", findings: [{ rule: "r1" }, { rule: "r2" }], finishedAt: "2026-12-12T11:30:00.000Z" },
      ],
    }));
    writeFileSync(join(root, "artifacts/sec-na.json"), JSON.stringify({
      schema: "pipeline.security-evidence.v2",
      capabilities: [
        { capabilityId: "c1", status: "NOT_APPLICABLE", findings: [], timestamp: "2026-12-12T08:00:00Z" },
        { capabilityId: "c2", status: "skipped", findings: [] },
      ],
    }));
    const section = mod.readableIndexSection({
      evidence: {
        items: [
          { item: "security-record:pass", status: "carried", bundlePath: "artifacts/sec-pass.json" },
          { item: "security-record:fail", status: "carried", bundlePath: "artifacts/sec-fail.json" },
          { item: "security-record:na", status: "carried", bundlePath: "artifacts/sec-na.json" },
        ],
      },
    }, root);
    assert.match(section, /\| Security record \| Security scan \| pass \(1\/2 pass, 0 finding\(s\)\) \| 2026-12-12T10:00:00\.000Z \|/u);
    assert.match(section, /\| Security record \| Security scan \| fail \(2 finding\(s\), 1\/2 pass\) \| 2026-12-12T11:30:00\.000Z \|/u);
    assert.match(section, /\| Security record \| Security scan \| 2 capability\(ies\), 0 finding\(s\) \| 2026-12-12T08:00:00Z \|/u);

    const blob = "c".repeat(40);
    const index = evidenceIndexFromLsTree(`100644 blob ${blob}\tspecs/x/evidence/critic/r1/report.md\n100644 blob ${blob}\tspecs/x/result.md\n`);
    const input = fixture();
    const plan = planWith(input, { candidate: CANDIDATE, evidenceIndex: index });
    await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle-idx", plan });
    const readme = readFileSync(join(input.root, "bundle-idx", "README.md"), "utf8");
    assert.match(readme, /## Evidence index\n\n[^\n]*specs\/<feature>\/evidence\/[^\n]*## Index[^\n]*evidence\/verify-record\.json/u);
    assert.match(readme, /### critic-reviews\n\n- `specs\/x\/evidence\/critic\/r1\/report\.md`/u);
    assert.match(readme, /### other\n\n- `specs\/x\/result\.md`/u);
    rmSync(input.root, { recursive: true, force: true });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C102-W2 (3,9): readableIndexSection falls back to sibling receipt.json timestamp for critic-report, and projectCloseDispatches preserves optional wave fields", async () => {
  const mod = await import("./audit-bundle.mjs");
  const root = mkdtempSync(join(tmpdir(), "ab-c102-w2-"));
  try {
    mkdirSync(join(root, "artifacts"), { recursive: true });
    writeFileSync(join(root, "artifacts/report.md"), "# Critic Review\n\nOverall verdict: PASS\n");
    writeFileSync(join(root, "artifacts/receipt.json"), JSON.stringify({
      schema: "pipeline.session-critic-receipt.v1",
      recordedAt: "2026-12-13T10:15:30.000Z",
    }));
    const section = mod.readableIndexSection({
      evidence: {
        items: [
          { item: `critic-report:${"a".repeat(32)}`, status: "carried", bundlePath: "artifacts/report.md" },
        ],
      },
    }, root);
    assert.match(section, /\| Critic round report \| Critic \| pass \| 2026-12-13T10:15:30\.000Z \|/u);

    const baseRecord = {
      schema: "pipeline.dispatch-record.v3",
      taskId: "D-BASE",
      agentType: "goldfish-implementor",
      model: "flash",
      effort: "medium",
      rulesetSha: "a".repeat(64),
      dispatcher: "elephant",
      candidateCommit: "b".repeat(40),
      commits: ["b".repeat(40)],
      outcome: "succeeded",
      report: { changedFiles: ["src/a.mjs"] },
      log: [{ phase: "done", toolUseCount: 2 }],
    };
    const waveRecord = {
      ...baseRecord,
      taskId: "D-WAVE",
      startedAt: "2026-12-13T09:00:00.000Z",
      completedAt: "2026-12-13T09:05:00.000Z",
      dependsOn: ["D-BASE"],
    };
    const bareProj = projectCloseDispatches({ featureId: FEATURE_ID, records: [{ record: baseRecord }] });
    assert.equal(Object.hasOwn(bareProj.dispatches[0], "wave"), false);
    const waveProj = projectCloseDispatches({ featureId: FEATURE_ID, records: [{ record: baseRecord }, { record: waveRecord }] });
    assert.equal(Object.hasOwn(waveProj.dispatches[0], "wave"), false);
    assert.deepEqual(waveProj.dispatches[1].wave, {
      startedAt: "2026-12-13T09:00:00.000Z",
      completedAt: "2026-12-13T09:05:00.000Z",
      dependsOn: ["D-BASE"],
    });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C105-S1 (4): readableIndexSection extracts ## Verdict heading, looks up sibling receipt via sourcePath, and summarizes approval-request records with expiresAt/decidedAt fallback", async () => {
  const mod = await import("./audit-bundle.mjs");
  const root = mkdtempSync(join(tmpdir(), "ab-c105-s1-"));
  try {
    const pkt1 = "a".repeat(32), pkt2 = "b".repeat(32);
    const repoDir = join(root, "repo"), bundleDir = join(root, "bundle");
    mkdirSync(join(repoDir, `specs/feat-x/evidence/critic/${pkt1}`), { recursive: true });
    mkdirSync(join(repoDir, `specs/feat-x/evidence/critic/${pkt2}`), { recursive: true });
    mkdirSync(join(bundleDir, "artifacts"), { recursive: true });

    // Case 1: Markdown uses `## Verdict\n\nPASS` heading; timestamp & reviewPass come from sourcePath sibling receipt.json
    writeFileSync(join(repoDir, `specs/feat-x/evidence/critic/${pkt1}/report.md`), "# Critic Review\n\n## Verdict\n\nPASS\n");
    writeFileSync(join(repoDir, `specs/feat-x/evidence/critic/${pkt1}/receipt.json`), JSON.stringify({
      schema: "pipeline.session-critic-receipt.v1",
      reviewPass: true,
      consumedAt: "2026-12-12T08:00:00.000Z",
    }));
    writeFileSync(join(bundleDir, "artifacts/001-critic-report"), "# Critic Review\n\n## Verdict\n\nPASS\n");

    // Case 2: Markdown has no verdict line; receipt.json via sourcePath provides reviewPass: false + recordedAt
    writeFileSync(join(repoDir, `specs/feat-x/evidence/critic/${pkt2}/report.md`), "# Critic Review\n\nFindings remain open.\n");
    writeFileSync(join(repoDir, `specs/feat-x/evidence/critic/${pkt2}/receipt.json`), JSON.stringify({
      schema: "pipeline.session-critic-receipt.v1",
      reviewPass: false,
      recordedAt: "2026-12-12T09:00:00.000Z",
    }));
    writeFileSync(join(bundleDir, "artifacts/002-critic-report"), "# Critic Review\n\nFindings remain open.\n");

    // Case 3: approval-request without status/verdict extracts action kind / schema summary and decidedAt / subject.decidedAt / expiresAt
    writeFileSync(join(bundleDir, "artifacts/003-approval-request"), JSON.stringify({
      schema: "pipeline.critical-action-approval-request.v1",
      action: { kind: "push", decidedAt: "2026-12-12T10:00:00.000Z" },
      expiresAt: "2026-12-13T10:00:00.000Z",
    }));
    writeFileSync(join(bundleDir, "artifacts/004-approval-request"), JSON.stringify({
      schema: "pipeline.feature-acceptance-request.v1",
      subject: { decidedAt: "2026-12-12T11:00:00.000Z" },
    }));
    writeFileSync(join(bundleDir, "artifacts/005-approval-request"), JSON.stringify({
      schema: "pipeline.critical-action-approval-request.v1",
      decision: "approve",
      expiresAt: "2026-12-13T12:00:00.000Z",
    }));

    const section = mod.readableIndexSection({
      artifacts: [
        { path: "artifacts/001-critic-report", sourcePath: `specs/feat-x/evidence/critic/${pkt1}/report.md` },
        { path: "artifacts/002-critic-report", sourcePath: `specs/feat-x/evidence/critic/${pkt2}/report.md` },
      ],
      evidence: {
        items: [
          { item: `critic-report:${pkt1}`, status: "carried", bundlePath: "artifacts/001-critic-report" },
          { item: `critic-report:${pkt2}`, status: "carried", bundlePath: "artifacts/002-critic-report" },
          { item: "approval-request:push-1", status: "carried", bundlePath: "artifacts/003-approval-request" },
          { item: "approval-request:acceptance-1", status: "carried", bundlePath: "artifacts/004-approval-request" },
          { item: "approval-request:push-2", status: "carried", bundlePath: "artifacts/005-approval-request" },
        ],
      },
    }, bundleDir, repoDir);

    assert.match(section, new RegExp(`\\| Critic round report \\| Critic \\| pass \\| 2026-12-12T08:00:00\\.000Z \\| - \\| \`critic-report:${pkt1}\` \\|`, "u"));
    assert.match(section, new RegExp(`\\| Critic round report \\| Critic \\| fail \\| 2026-12-12T09:00:00\\.000Z \\| - \\| \`critic-report:${pkt2}\` \\|`, "u"));
    assert.match(section, /\| Raw approval request \| PO \(signer\) \| push \| 2026-12-12T10:00:00\.000Z \| - \| `approval-request:push-1` \|/u);
    assert.match(section, /\| Raw approval request \| PO \(signer\) \| feature-acceptance-request \| 2026-12-12T11:00:00\.000Z \| - \| `approval-request:acceptance-1` \|/u);
    assert.match(section, /\| Raw approval request \| PO \(signer\) \| approve \| 2026-12-13T12:00:00\.000Z \| - \| `approval-request:push-2` \|/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C112 (CL111-11): collectAuditProofs scopes human-guard-override capabilities to the active feature window after prior closedFeatures", async () => {
  const { collectAuditProofs } = await import("./audit-proof-collection.mjs");
  const common = mkdtempSync(join(tmpdir(), "c112-override-scope-"));
  try {
    const capDir = join(common, "agent-pipeline", "human-guard-overrides", "capabilities");
    const ledgerDir = join(common, "agent-pipeline", "human-guard-overrides");
    mkdirSync(capDir, { recursive: true });
    const oldPlan = "a".repeat(64);
    const newPlan = "b".repeat(64);
    writeFileSync(join(capDir, "01-old.json"), JSON.stringify({ planSha256: oldPlan, authorizedAt: "2026-12-14T10:00:00.000Z", humanApproval: { mode: "signature-verified" } }));
    writeFileSync(join(capDir, "02-new.json"), JSON.stringify({ planSha256: newPlan, authorizedAt: "2026-12-15T12:00:00.000Z", humanApproval: { mode: "signature-verified" } }));
    const row = (seq, plan, proof) => JSON.stringify({ schema: "s", sequence: seq, previousMac: "0".repeat(64), event: { type: "authorized", planSha256: plan, signatureProof: proof }, mac: "1".repeat(64) });
    writeFileSync(join(ledgerDir, "audit.jsonl"), `${row(1, oldPlan, signedProof("1".repeat(64)))}\n${row(2, newPlan, signedProof("2".repeat(64)))}\n`);
    const feat1 = collectAuditProofs({ common, candidate: CANDIDATE, state: { activeFeature: { id: "feat-1" }, closedFeatures: [] } });
    assert.deepEqual(feat1.proofs.map((p) => p.proof.intentSha256), ["1".repeat(64), "2".repeat(64)]);
    const feat2 = collectAuditProofs({ common, candidate: CANDIDATE, state: { activeFeature: { id: "feat-2" }, closedFeatures: [{ id: "feat-1", closedAt: "2026-12-15T00:00:00.000Z" }] } });
    assert.deepEqual(feat2.proofs.map((p) => p.proof.intentSha256), ["2".repeat(64)]);
  } finally { rmSync(common, { recursive: true, force: true }); }
});

test("C112 (AGY111-5): push approval requests without featureId are skipped when their candidate/sourceCommit belongs to another candidate", () => {
  const input = fixture();
  try {
    mkdirSync(join(input.root, "scratch"), { recursive: true });
    writeFileSync(join(input.root, "scratch", "critical-push-request-1111111111111111.json"), JSON.stringify({ schema: "pipeline.critical-action-approval-request.v1", candidate: { commit: "9".repeat(40), tree: "8".repeat(40) } }));
    writeFileSync(join(input.root, "scratch", "critical-push-request-2222222222222222.json"), JSON.stringify({ schema: "pipeline.critical-action-approval-request.v1", candidate: { commit: CANDIDATE.commit, tree: CANDIDATE.tree } }));
    const plan = planWith(input, { candidate: CANDIDATE, evidence: { approvalRequestPaths: [{ kind: "push", path: "scratch/critical-push-request-1111111111111111.json" }, { kind: "push", path: "scratch/critical-push-request-2222222222222222.json" }] } });
    const reqItems = plan.evidence.items.filter((i) => i.item.startsWith("approval-request:"));
    assert.equal(reqItems.length, 1);
    assert.equal(plan.artifacts.find((a) => a.bundlePath === reqItems[0].bundlePath)?.sourcePath, "scratch/critical-push-request-2222222222222222.json");
  } finally { rmSync(input.root, { recursive: true, force: true }); }
});

test("C114 QW-3: Auditor executive summary cross-references Open gaps when extraReadmeSection carries ## Open gaps and stays byte-unchanged otherwise", async () => {
  const input = fixture();
  try {
    const plan = planWith(input, { candidate: CANDIDATE, proofs: [{ kind: "plan", proof: signedProof("4".repeat(64)) }] });
    await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle-plain", plan });
    const plainReadme = readFileSync(join(input.root, "bundle-plain", "README.md"), "utf8");
    assert.match(plainReadme, /- \*\*Open evidence gaps:\*\* none\n/u);

    const extra = "\n## Open gaps\n\n| Check | Scope | Status | Detail |\n| --- | --- | --- | --- |\n| browser-verification | browser | degraded | static fallback |\n";
    await buildAuditBundle({ repositoryRoot: input.root, outputPath: "bundle-gaps", plan, extraReadmeSection: extra });
    const gapsReadme = readFileSync(join(input.root, "bundle-gaps", "README.md"), "utf8");
    assert.match(gapsReadme, /- \*\*Open evidence gaps:\*\* none \(see "Open gaps" below for close quality\/runtime gaps\)\n/u);
    assert.equal((await verifyAuditBundle({ bundleRoot: join(input.root, "bundle-gaps") })).status, "verified");
  } finally { rmSync(input.root, { recursive: true, force: true }); }
});
