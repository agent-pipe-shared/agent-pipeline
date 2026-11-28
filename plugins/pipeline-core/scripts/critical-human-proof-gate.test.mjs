// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { createCriticalActionApprovalRequest, criticalActionSubjectSha256 } from "../lib/critical-action-approval-request.mjs";
import { run } from "./pipeline-state.mjs";

// D206: the approval is read through the private-store owner. Dynamic import with an identity fallback, so that against a build
// without the store the cases still LOAD and fail on their assertions (the byte-identity / consumption checks), not at link time.
const { withPrivateCriticalApprovals = (state) => state } = await import("../lib/critical-action-authorization.mjs");

const root = mkdtempSync(join(tmpdir(), "critical-proof-gate-"));
const external = mkdtempSync(join(tmpdir(), "critical-proof-external-"));
// The fixture owns its repository, so it can never resolve an enclosing one.
const fixtureGit = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
fixtureGit("init", "-q"); fixtureGit("config", "user.name", "Fixture"); fixtureGit("config", "user.email", "fixture@example.invalid");
assert.equal(realpathSync(fixtureGit("rev-parse", "--show-toplevel").trim()), realpathSync(root), "fixture root must be its own repository, not an enclosing one");
const candidate = { commit: "a".repeat(40), tree: "b".repeat(40) };
const planSha256 = createHash("sha256").update("plan").digest("hex");
const specSha256 = createHash("sha256").update("spec").digest("hex");
const now = "2026-08-02T18:40:00.000Z";
mkdirSync(join(root, "project"), { recursive: true });
// CB-1a: approve-push resolves the threat-model artifact at the fixed
// conventional path project/push-threat-model.md -- never configurable, and
// never the Pipeline's own specs/sprint-nova-epic/ (evidence/cb-1a-measurement.md).
writeFileSync(join(root, "project", "push-threat-model.md"), "fixture threat model\n");
writeFileSync(join(root, "project", "critical-human-proof.json"), JSON.stringify({ schema: "pipeline.critical-human-proof-policy.v1", requiredKinds: ["push", "deploy", "publication"] }));
writeFileSync(join(root, "project", "pipeline-state.json"), JSON.stringify({
  schema: "pipeline.state.v0", planApproved: true,
  activeFeature: { id: "sprint-nova-epic", planPath: "specs/sprint-nova-epic/prd.md", phase: "implementation" },
  planApproval: { poGateAuthority: { planSha256, specSha256 } },
}, null, 2));
const pushTarget = { remote: "origin", destination: "refs/heads/main" };
const threatModel = { path: "project/push-threat-model.md", sha256: createHash("sha256").update("fixture threat model\n").digest("hex") };
const subjectSha256 = criticalActionSubjectSha256({ kind: "push", candidate, subject: { sourceCommit: candidate.commit, ...pushTarget, threatModel } });
const request = createCriticalActionApprovalRequest({ candidate, featureId: "sprint-nova-epic", planBytes: Buffer.from("plan"), specBytes: Buffer.from("spec"), action: { kind: "push", subjectSha256, expiresAt: "2026-08-02T18:50:00.000Z" } });
const keys = generateKeyPairSync("ed25519");
const publicKey = keys.publicKey.export({ format: "pem", type: "spki" }).toString();
const authority = { keyReference: "test-key", publicKeySha256: createHash("sha256").update(publicKey).digest("hex") };
const proof = { schema: "pipeline.po-approval-proof.v1", intentSha256: request.approvalIntent.sha256, keyReference: "test-key", publicKey, signatureBase64: sign(null, Buffer.from(request.approvalIntent.sha256), keys.privateKey).toString("base64") };
const requestPath = join(external, "request.json"); const authorityPath = join(external, "authority.json"); const proofPath = join(external, "proof.json");
writeFileSync(requestPath, JSON.stringify(request)); writeFileSync(authorityPath, JSON.stringify(authority)); writeFileSync(proofPath, JSON.stringify(proof));
const deps = { dir: root, now: () => now, gitHead: () => ({ ok: true, commit: candidate.commit }), gitCandidate: () => ({ ok: true, ...candidate }) };

assert.equal(run(["approve-push", "--by", "PO"], deps), 2);
const before = readFileSync(join(root, "project", "pipeline-state.json"), "utf8");
writeFileSync(join(root, "project", "critical-human-proof.json"), JSON.stringify({ schema: "pipeline.critical-human-proof-policy.v1", requiredKinds: ["deploy", "publication"] }));
assert.equal(run(["approve-push", "--by", "PO", "--remote", pushTarget.remote, "--destination", pushTarget.destination, "--proof-request", requestPath, "--proof-authority", authorityPath, "--proof", proofPath], deps), 2);
writeFileSync(join(root, "project", "critical-human-proof.json"), JSON.stringify({ schema: "pipeline.critical-human-proof-policy.v1", requiredKinds: ["push", "deploy", "publication"] }));
assert.equal(run(["approve-push", "--by", "PO", "--remote", pushTarget.remote, "--destination", pushTarget.destination, "--proof-request", requestPath, "--proof-authority", authorityPath, "--proof", proofPath], deps), 0);
// D206 restatement. OLD intent: the approval and its single proof consumption were read from the TRACKED state file
// (pushApproval.lastApproved, criticalProofConsumption length 1) and the file had to differ from `before`.
// NEW intent (same: "the approval is recorded, bound to commit/remote/threat model, the proof is consumed once and a
// replay is refused"): the approval and the consumption are read through the private-store owner
// (withPrivateCriticalApprovals, never by opening store files), and the tracked file stays byte-identical to `before`.
const trackedAfterBytes = readFileSync(join(root, "project", "pipeline-state.json"), "utf8");
assert.equal(trackedAfterBytes, before, "D206: a signature approval must not write the tracked state file");
const after = withPrivateCriticalApprovals(JSON.parse(trackedAfterBytes), root);
assert.equal(after.pushApproval.lastApproved.forCommit, candidate.commit);
assert.equal(typeof after.pushApproval.lastApproved.criticalProof?.proofSha256, "string");
assert.equal(after.pushApproval.lastApproved.remote, pushTarget.remote);
assert.deepEqual(after.pushApproval.lastApproved.threatModel, threatModel);
assert.equal(after.criticalProofConsumption?.length, 1);
// C68B restatement at equal strictness (C68 D1 / X4, wave-1 integration base 5f60cec15; scripts/pipeline-state-c34-15.mjs, the same restatement
// pipeline-state.test.mjs and critical-action-signature-round-trip.test.mjs already carry): the SAME proof for the IDENTICAL request is the approval
// already recorded, so the re-call answers "already recorded" with exit 0 and changes nothing; it is not a replay refusal any more. What stays refused is
// the same proof for ANY OTHER request (here another destination). Both are asserted, together with: the tracked file is untouched, and the private
// store holds exactly the one approval and the one proof consumption it held before (nothing is recorded or consumed a second time).
const storeBeforeReplay = JSON.stringify(withPrivateCriticalApprovals(JSON.parse(trackedAfterBytes), root));
const replayLines = [];
const originalConsoleLog = console.log;
console.log = (...parts) => { replayLines.push(parts.join(" ")); };
let identicalReplayCode;
try {
  identicalReplayCode = run(["approve-push", "--by", "PO", "--remote", pushTarget.remote, "--destination", pushTarget.destination, "--proof-request", requestPath, "--proof-authority", authorityPath, "--proof", proofPath], deps);
} finally { console.log = originalConsoleLog; }
assert.equal(identicalReplayCode, 0, "the identical request under the consumed proof is answered, not refused");
assert.ok(replayLines.some((line) => /^push: already recorded \(approved by "PO" under this very proof for remote origin and destination refs\/heads\/main at commit a{40}\); nothing was changed\.$/u.test(line)), replayLines.join(" | "));
assert.equal(replayLines.some((line) => /^Push approved by/u.test(line)), false, "the replay does not claim a new approval");
assert.equal(readFileSync(join(root, "project", "pipeline-state.json"), "utf8"), before, "an already-recorded replay must leave the tracked file untouched too");
assert.equal(JSON.stringify(withPrivateCriticalApprovals(JSON.parse(readFileSync(join(root, "project", "pipeline-state.json"), "utf8")), root)), storeBeforeReplay, "the replay records and consumes nothing a second time");
assert.equal(run(["approve-push", "--by", "PO", "--remote", pushTarget.remote, "--destination", "refs/heads/other", "--proof-request", requestPath, "--proof-authority", authorityPath, "--proof", proofPath], deps), 2, "the same proof for another request stays refused");
assert.equal(JSON.stringify(withPrivateCriticalApprovals(JSON.parse(readFileSync(join(root, "project", "pipeline-state.json"), "utf8")), root)), storeBeforeReplay, "a refused other request consumes nothing");

const deploySubject = { artifact: "v0.5.1-rc.1", environment: "production" };
const deployRequest = createCriticalActionApprovalRequest({
  candidate, featureId: "sprint-nova-epic", planBytes: Buffer.from("plan"), specBytes: Buffer.from("spec"),
  action: {
    kind: "deploy",
    subjectSha256: criticalActionSubjectSha256({ kind: "deploy", candidate, subject: deploySubject }),
    expiresAt: "2026-08-02T18:50:00.000Z",
  },
});
const deployProof = {
  schema: "pipeline.po-approval-proof.v1", intentSha256: deployRequest.approvalIntent.sha256, keyReference: "test-key", publicKey,
  signatureBase64: sign(null, Buffer.from(deployRequest.approvalIntent.sha256), keys.privateKey).toString("base64"),
};
const deployRequestPath = join(external, "deploy-request.json");
const deployProofPath = join(external, "deploy-proof.json");
writeFileSync(deployRequestPath, JSON.stringify(deployRequest)); writeFileSync(deployProofPath, JSON.stringify(deployProof));
assert.equal(run(["approve-deploy", "--env", deploySubject.environment, "--artifact", deploySubject.artifact, "--by", "PO"], deps), 2);
// C19-G1 (AC-140): a deploy refused for its proof prints the plugin-built signing line for the SUBJECT that was asked for
// (here an artifact the signed request does not cover), so the agent relays it instead of hand-assembling the command.
const wrongDeploySubject = { artifact: "v0.5.1-rc.2", environment: deploySubject.environment };
const capturedErrors = [];
const originalConsoleError = console.error;
console.error = (...parts) => { capturedErrors.push(parts.join(" ")); };
try {
  assert.equal(run(["approve-deploy", "--env", wrongDeploySubject.environment, "--artifact", wrongDeploySubject.artifact, "--by", "PO", "--proof-request", deployRequestPath, "--proof-authority", authorityPath, "--proof", deployProofPath], deps), 2);
} finally { console.error = originalConsoleError; }
const signingLine = capturedErrors.find((line) => line.includes("Signing line for the PO"));
assert.ok(signingLine, `a refused deploy proof must print the signing line: ${capturedErrors.join(" | ")}`);
assert.ok(signingLine.includes("authorize-critical"), signingLine);
assert.ok(signingLine.includes(criticalActionSubjectSha256({ kind: "deploy", candidate, subject: wrongDeploySubject })), "the line carries the digest of the subject that was asked for");
assert.equal(run(["approve-deploy", "--env", deploySubject.environment, "--artifact", deploySubject.artifact, "--by", "PO", "--proof-request", deployRequestPath, "--proof-authority", authorityPath, "--proof", deployProofPath], deps), 0);
const deployed = JSON.parse(readFileSync(join(root, "project", "pipeline-state.json"), "utf8"));
assert.equal(deployed.deployApprovals.at(-1).forArtifact, deploySubject.artifact);
assert.equal(typeof deployed.deployApprovals.at(-1).criticalProof?.proofSha256, "string");

const transactionId = "critical-publication-proof";
const evidence = (name) => ({ path: `evidence/${name}.json`, rawDigest: createHash("sha256").update(name).digest("hex"), commit: candidate.commit, tree: candidate.tree });
const publicationInput = {
  channel: "private", transactionId, repositoryFingerprint: "c".repeat(64), sourceCommit: candidate.commit, sourceTree: candidate.tree,
  remoteFingerprint: "d".repeat(64), remoteName: "origin", destinationRef: "refs/heads/main", remotePreimageOid: "e".repeat(40),
  candidateOid: candidate.commit, candidateTree: candidate.tree,
  ancestry: { baseOid: "e".repeat(40), candidateOid: candidate.commit, descends: true },
  identityProbe: evidence("identity"), verifyEvidence: evidence("verify"), securityEvidence: evidence("security"),
};
const publicationRequest = (expectedRevision, expectedStateSha256, input) => ({
  schema: "pipeline.publication-command.v1", transactionId, expectedRevision, expectedStateSha256, input,
});
const publicationRequestPath = join(root, "publication-request.json");
writeFileSync(publicationRequestPath, JSON.stringify(publicationRequest("absent", null, publicationInput)));
assert.equal(run(["publication-prepare", "--request-file", "publication-request.json"], { ...deps, gitCommonDir: () => ({ ok: true, path: root }) }), 0);
const prepared = JSON.parse(readFileSync(join(root, "project", "pipeline-state.json"), "utf8")).publication.channels.private;
const approvalInput = { approvalId: "po-publication", attribution: "PO", approvedAt: Date.now(), expiresAt: Date.now() + 60_000 };
const publicationSubject = {
  transactionId, channel: prepared.channel, expectedRevision: 0,
  expectedStateSha256: prepared.publicationStateSha256, input: approvalInput,
};
const publicationProofRequest = createCriticalActionApprovalRequest({
  candidate, featureId: "sprint-nova-epic", planBytes: Buffer.from("plan"), specBytes: Buffer.from("spec"),
  action: {
    kind: "publication",
    subjectSha256: criticalActionSubjectSha256({ kind: "publication", candidate, subject: publicationSubject }),
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  },
});
const publicationProof = {
  schema: "pipeline.po-approval-proof.v1", intentSha256: publicationProofRequest.approvalIntent.sha256, keyReference: "test-key", publicKey,
  signatureBase64: sign(null, Buffer.from(publicationProofRequest.approvalIntent.sha256), keys.privateKey).toString("base64"),
};
const publicationProofRequestPath = join(external, "publication-request.json");
const publicationProofPath = join(external, "publication-proof.json");
writeFileSync(publicationProofRequestPath, JSON.stringify(publicationProofRequest)); writeFileSync(publicationProofPath, JSON.stringify(publicationProof));
writeFileSync(publicationRequestPath, JSON.stringify(publicationRequest(0, prepared.publicationStateSha256, approvalInput)));
const publicationErrors = [];
console.error = (...parts) => { publicationErrors.push(parts.join(" ")); };
try {
  assert.equal(run(["publication-approve", "--request-file", "publication-request.json"], { ...deps, gitCommonDir: () => ({ ok: true, path: root }) }), 2);
} finally { console.error = originalConsoleError; }
// C19-G1 (AC-140): the refused publication prints the plugin-built signing line, not a hand-assembled one.
assert.ok(publicationErrors.some((line) => line.includes("Signing line for the PO") && line.includes("--kind publication") && line.includes("authorize-critical")), publicationErrors.join(" | "));
assert.equal(run(["publication-approve", "--request-file", "publication-request.json", "--proof-request", publicationProofRequestPath, "--proof-authority", authorityPath, "--proof", publicationProofPath], { ...deps, gitCommonDir: () => ({ ok: true, path: root }) }), 0);
const published = JSON.parse(readFileSync(join(root, "project", "pipeline-state.json"), "utf8"));
assert.equal(typeof published.publicationCriticalProofs[transactionId]?.proofSha256, "string");
// Candidate 16d (PO decision 2026-11-01): after the feature close there is no active feature and no plan authority in State. approve-push
// then binds the push to the most recently closed feature, with the PRD and spec digests taken from the push candidate's own tree.
{
  const closedRoot = mkdtempSync(join(tmpdir(), "critical-proof-closed-"));
  const closedExternal = mkdtempSync(join(tmpdir(), "critical-proof-closed-external-"));
  const g = (...args) => execFileSync("git", ["-C", closedRoot, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  g("init", "-q"); g("config", "user.name", "Fixture"); g("config", "user.email", "fixture@example.invalid");
  mkdirSync(join(closedRoot, "project"), { recursive: true });
  mkdirSync(join(closedRoot, "specs", "closed-demo"), { recursive: true });
  writeFileSync(join(closedRoot, "project", "push-threat-model.md"), "fixture threat model\n");
  writeFileSync(join(closedRoot, "project", "critical-human-proof.json"), JSON.stringify({ schema: "pipeline.critical-human-proof-policy.v1", requiredKinds: ["push", "deploy", "publication"] }));
  writeFileSync(join(closedRoot, "specs", "closed-demo", "prd.md"), "closed prd\n");
  writeFileSync(join(closedRoot, "specs", "closed-demo", "spec.md"), "closed spec\n");
  g("add", "-A"); g("commit", "-q", "-m", "close commit");
  const forCommit = g("rev-parse", "HEAD");
  writeFileSync(join(closedRoot, "docs-after-close.md"), "handover\n");
  g("add", "-A"); g("commit", "-q", "-m", "handover");
  const closedCandidate = { commit: g("rev-parse", "HEAD"), tree: g("rev-parse", "HEAD^{tree}") };
  const stateFor = (closedFeatures) => JSON.stringify({ schema: "pipeline.state.v0", closedFeatures }, null, 2);
  const entry = (over = {}) => ({ id: "closed-demo", planPath: "specs/closed-demo/prd.md", phaseAtClose: null, architectureImpact: "no-architecture-impact", closedAt: "2026-08-02T10:00:00.000Z", closedBy: "PO", forCommit, ...over });
  writeFileSync(join(closedRoot, "project", "pipeline-state.json"), stateFor([entry()]));
  const closedSubject = criticalActionSubjectSha256({ kind: "push", candidate: closedCandidate, subject: { sourceCommit: closedCandidate.commit, ...pushTarget, threatModel } });
  const closedRequest = (featureId, planBytes = Buffer.from("closed prd\n"), specBytes = Buffer.from("closed spec\n")) => createCriticalActionApprovalRequest({
    candidate: closedCandidate, featureId, planBytes, specBytes, action: { kind: "push", subjectSha256: closedSubject, expiresAt: "2026-08-02T18:50:00.000Z" },
  });
  const files = (name, req) => {
    const prf = { schema: "pipeline.po-approval-proof.v1", intentSha256: req.approvalIntent.sha256, keyReference: "test-key", publicKey,
      signatureBase64: sign(null, Buffer.from(req.approvalIntent.sha256), keys.privateKey).toString("base64") };
    const r = join(closedExternal, `${name}-request.json`), p = join(closedExternal, `${name}-proof.json`), a = join(closedExternal, "authority.json");
    writeFileSync(r, JSON.stringify(req)); writeFileSync(p, JSON.stringify(prf)); writeFileSync(a, JSON.stringify(authority));
    return ["--proof-request", r, "--proof-authority", a, "--proof", p];
  };
  const closedDeps = { dir: closedRoot, now: () => now, gitHead: () => ({ ok: true, commit: closedCandidate.commit }), gitCandidate: () => ({ ok: true, ...closedCandidate }) };
  const approve = (proofArgs, depsOverride = closedDeps) => run(["approve-push", "--by", "PO", "--remote", pushTarget.remote, "--destination", pushTarget.destination, ...proofArgs], depsOverride);
  assert.equal(approve(files("wrong-plan", closedRequest("closed-demo", Buffer.from("other prd\n")))), 2, "a proof over other plan bytes is refused");
  assert.equal(approve(files("wrong-feature", closedRequest("another-feature"))), 2, "a proof for another feature id is refused");
  writeFileSync(join(closedRoot, "project", "pipeline-state.json"), stateFor([entry({ forCommit: "0".repeat(40) })]));
  assert.equal(approve(files("foreign-ancestor", closedRequest("closed-demo"))), 2, "a close commit that is not in the candidate's history is refused");
  writeFileSync(join(closedRoot, "project", "pipeline-state.json"), stateFor([]));
  assert.equal(approve(files("no-closed-feature", closedRequest("closed-demo"))), 2, "no closed feature and no active feature is refused");
  writeFileSync(join(closedRoot, "project", "pipeline-state.json"), stateFor([entry()]));
  assert.equal(approve(files("closed-ok", closedRequest("closed-demo"))), 0, "the closed feature carries the push with digests from the candidate tree");
  const closedAfter = withPrivateCriticalApprovals(JSON.parse(readFileSync(join(closedRoot, "project", "pipeline-state.json"), "utf8")), closedRoot);
  assert.equal(closedAfter.pushApproval.lastApproved.forCommit, closedCandidate.commit);
  assert.equal(closedAfter.criticalProofConsumption?.length, 1);
}

console.log("critical-human-proof-gate: 20 assertions passed");
