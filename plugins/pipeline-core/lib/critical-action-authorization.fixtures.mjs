// SPDX-License-Identifier: SUL-1.0
/**
 * Shared fixtures for the critical-action authorization suites (C74 W8: split of the former single
 * critical-action-authorization.test.mjs under the file-size bound). Not a test file: it registers no case.
 * Every fixture builds a REAL Ed25519 keypair and a real signature, exactly as before the split.
 */
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { criticalActionSha256, criticalActionSubjectSha256 } from "./critical-action-approval-request.mjs";
import { createPoApprovalIntent } from "./po-approval-proof.mjs";
import { authorizeRecordedDeploy, authorizeRecordedPush } from "./critical-action-authorization.mjs";

export const roots = [];

export const COMMIT = "a".repeat(40);
export const TREE = "b".repeat(40);
export const PLAN_SHA = "c".repeat(64);
export const SPEC_SHA = "d".repeat(64);
export const THREAT_MODEL_PATH = "specs/demo/threat-model.md";
export const REMOTE = "upstream";
export const DESTINATION = "refs/heads/main";
export const NOW = "2026-08-06T12:00:00.000Z";
export const EXPIRES = "2026-08-07T06:00:00.000Z";

export function keypair() {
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
export function fixture({ anchor, trustAnchors, threatModelBody = "# threat model\n" } = {}) {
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
export function machinePlaneFixture(key, keyReference = "po-key-1") {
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
export function approvalRecord({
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

export function stateFor(record, { featureId = "demo-feature", planSha256 = PLAN_SHA, specSha256 = SPEC_SHA } = {}) {
  return {
    activeFeature: { id: featureId },
    planApproval: { poGateAuthority: { planSha256, specSha256 } },
    pushApproval: { lastApproved: record },
    criticalProofConsumption: [{ proofSha256: record.criticalProof.proofSha256, kind: "push", consumedAt: NOW }],
  };
}

export const call = (root, state, overrides = {}) => authorizeRecordedPush({
  projectDir: root,
  state,
  candidate: { commit: COMMIT, tree: TREE },
  remote: REMOTE,
  destination: DESTINATION,
  now: NOW,
  ...overrides,
});

// RA -- D190/D187 residual-finding acceptance: the new kind "accept-residual-critic-findings"
// binds {candidate commit, tree, Critic receipt sha256, sorted [{id, severity}]}. Signature mode
// verifies a detached proof; chat mode follows gates.push_approval alone (no per-kind project edit).
export const RA_KIND = "accept-residual-critic-findings";
export const RA_RECEIPT = "e".repeat(64);
export const RA_FINDINGS = [{ id: "1".repeat(64), severity: "minor" }, { id: "2".repeat(64), severity: "minor" }];
// D227: `reasonClass` sets both the class the subject was signed with and the class the record carries; `signedClass` /
// `recordClass` override one side to prove the binding both ways. Absent (undefined) adds no key, so every older case is unchanged.
export const raRecord = ({ key, findings = RA_FINDINGS, receipt = RA_RECEIPT, candidate = { commit: COMMIT, tree: TREE }, signWith = key.privateKey,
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
export const raState = (record) => ({
  activeFeature: { id: "demo-feature" },
  planApproval: { poGateAuthority: { planSha256: PLAN_SHA, specSha256: SPEC_SHA } },
  residualAcceptance: { lastAccepted: record },
  criticalProofConsumption: record.criticalProof === null ? [] : [{ proofSha256: record.criticalProof.proofSha256, kind: RA_KIND, consumedAt: NOW }],
});
export const raCall = (fn, root, state, overrides = {}) => fn({
  projectDir: root, state, candidate: { commit: COMMIT, tree: TREE }, criticReceiptSha256: RA_RECEIPT,
  findings: RA_FINDINGS, now: NOW, ...overrides,
});
export const raChatRoot = (mode = "chat") => {
  const { root } = fixture({ anchor: null });
  writeFileSync(join(root, "pipeline.user.yaml"), `gates:\n  push_approval: ${mode}\n`);
  const git = (...a) => execFileSync("git", ["-C", root, "-c", "user.email=t@example.invalid", "-c", "user.name=t", ...a], { stdio: "ignore" });
  git("init", "-q"); git("add", "-A"); git("commit", "-q", "-m", "fixture");
  return root;
};
export const raChatRecord = (overrides = {}) => ({
  approvedBy: "Human", approvedAt: NOW, forCommit: COMMIT, forTree: TREE, criticReceiptSha256: RA_RECEIPT, findings: RA_FINDINGS,
  criticalProof: null,
  criticalProofWaiver: { kind: RA_KIND, mode: "chat-attributed-unattested", source: "pipeline.user.yaml" },
  humanApproval: { kind: RA_KIND, mode: "chat-attributed-unattested" },
  ...overrides,
});

export const raSigRoot = () => {
  const key = keypair();
  const { root } = fixture({ anchor: { keyReference: "po-key-1", publicKeySha256: key.publicKeySha256 } });
  return { key, root };
};
