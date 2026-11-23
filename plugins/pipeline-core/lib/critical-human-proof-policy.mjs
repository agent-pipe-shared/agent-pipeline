// SPDX-License-Identifier: SUL-1.0
/**
 * The project's critical-human-proof policy (ADR-0055).
 *
 * Extracted so the State writer and the push guard read ONE implementation. They
 * previously could not: the reader lived inside `scripts/pipeline-state.mjs`, so the
 * guard had no way to see the policy at all and simply assumed it.
 *
 * `.v1` — `requiredKinds` only. Deleting a kind from that list does not relax the
 * gate; the writer action REJECTS instead, so nobody can quietly disarm the proof by
 * trimming a list. That stays true.
 *
 * `.v2` — adds the one thing `.v1` had no answer for: an operator who genuinely wants
 * the cryptographic proof off. A waiver must name its kind AND carry a reason, so
 * standing the gate down is a committed, diffable, attributable act. The waived kind
 * stays in `requiredKinds`: the action remains gated, only the private-key proof is
 * no longer demanded.
 */
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { USER_SOURCE_PATH, HUMAN_APPROVAL_MODE_KEY, readGateApprovalMode, readHumanApprovalMode, CRITICAL_HUMAN_PROOF_POLICY_PATH, CRITICAL_HUMAN_PROOF_POLICY_V3, SHA256, KEY_REFERENCE, anchorShapeOk, readCriticalHumanProofPolicy } from "./critical-human-proof-policy-read.mjs";
import { isWellFormedEd25519PublicKey } from "./critical-human-proof-policy-read.mjs";
import { canonical as canonicalIntentJson, createPoApprovalIntent } from "./po-approval-proof.mjs";
export { criticalProofWaiverFor, isWellFormedEd25519PublicKey, verifyAgainstTrustAnchors } from "./critical-human-proof-policy-read.mjs";
export { USER_SOURCE_PATH, DEFAULT_PUSH_APPROVAL_MODE, DEFAULT_HUMAN_APPROVAL_MODE, HUMAN_APPROVAL_MODE_KEY, DEFAULT_RECONCILE_APPROVAL_MODE, readHumanApprovalMode, CRITICAL_HUMAN_PROOF_POLICY_PATH, CRITICAL_HUMAN_PROOF_POLICY_V1, CRITICAL_HUMAN_PROOF_POLICY_V2, CRITICAL_HUMAN_PROOF_POLICY_V3, readCriticalHumanProofPolicy } from "./critical-human-proof-policy-read.mjs";


export function readPushApprovalMode(dir, opts = {}) {
  return readGateApprovalMode(dir, "push", opts);
}

/** Mirrors `readPushApprovalMode` exactly, for `gates.reconcile_approval` (ADR-0056 Follow-up). */
export function readReconcileApprovalMode(dir, opts = {}) {
  return readGateApprovalMode(dir, "feature-package-reconcile", opts);
}

/**
 * Per-key TOFU confirmation and storage of confirmed keys in `trustAnchors[]` (WP-B2-4).
 *
 * Gated by signature-or-chat confirmation before first use; confirmed keys persist in
 * `project/critical-human-proof.json` under schema v3.
 */
export function confirmTrustAnchorKey(dir, { keyReference, publicKeySha256, publicKey } = {}) {
  let resolvedSha = publicKeySha256;
  if (typeof publicKey === "string" && publicKey.trim() !== "") {
    if (!isWellFormedEd25519PublicKey(publicKey)) {
      return { ok: false, code: "PO-APPROVAL-PROOF-INVALID" };
    }
    resolvedSha = createHash("sha256").update(publicKey).digest("hex");
  }
  if (typeof keyReference !== "string" || !KEY_REFERENCE.test(keyReference)
    || typeof resolvedSha !== "string" || !SHA256.test(resolvedSha)) {
    return { ok: false, code: "CRITICAL-PROOF-POLICY-TRUST-ANCHOR-INVALID" };
  }
  const path = resolve(dir, CRITICAL_HUMAN_PROOF_POLICY_PATH);
  let doc;
  if (existsSync(path)) {
    try {
      doc = JSON.parse(readFileSync(path, "utf8"));
    } catch {
      return { ok: false, code: "CRITICAL-PROOF-POLICY-UNREADABLE" };
    }
  } else {
    doc = {
      schema: CRITICAL_HUMAN_PROOF_POLICY_V3,
      requiredKinds: ["push"],
      waivedKinds: [],
      trustAnchors: [],
    };
  }
  doc.schema = CRITICAL_HUMAN_PROOF_POLICY_V3;
  if (!Array.isArray(doc.requiredKinds)) doc.requiredKinds = ["push"];
  if (!Array.isArray(doc.waivedKinds)) doc.waivedKinds = [];
  const existingAnchors = Array.isArray(doc.trustAnchors)
    ? [...doc.trustAnchors]
    : (doc.trustAnchor && anchorShapeOk(doc.trustAnchor) ? [{ ...doc.trustAnchor }] : []);
  const alreadyPresent = existingAnchors.some((a) => a.publicKeySha256 === resolvedSha);
  if (!alreadyPresent) {
    existingAnchors.push({ keyReference, publicKeySha256: resolvedSha });
  }
  doc.trustAnchors = existingAnchors;
  delete doc.trustAnchor;
  const dirName = dirname(path);
  mkdirSync(dirName, { recursive: true });
  writeFileSync(path, `${JSON.stringify(doc, null, 2)}\n`);
  return {
    ok: true,
    confirmed: !alreadyPresent,
    alreadyPresent,
    anchor: { keyReference, publicKeySha256: resolvedSha },
    trustAnchors: doc.trustAnchors,
  };
}

export const storeConfirmedTrustAnchor = confirmTrustAnchorKey;

export function isRecognizedTrustAnchorKey(dir, { publicKeySha256, publicKey } = {}) {
  let resolvedSha = publicKeySha256;
  if (typeof publicKey === "string" && isWellFormedEd25519PublicKey(publicKey)) {
    resolvedSha = createHash("sha256").update(publicKey).digest("hex");
  }
  if (!resolvedSha || typeof resolvedSha !== "string") return false;
  const policy = readCriticalHumanProofPolicy(dir);
  if (!policy.ok) return false;
  if (Array.isArray(policy.trustAnchors)) {
    return policy.trustAnchors.some((a) => a.publicKeySha256 === resolvedSha);
  }
  if (policy.trustAnchor !== null) {
    return policy.trustAnchor.publicKeySha256 === resolvedSha;
  }
  return false;
}

export const TRUST_ANCHOR_ROTATION_INTENT_SCHEMA = "pipeline.trust-anchor-rotation-intent.v1";
export const TRUST_ANCHOR_ROTATION_AUDIT_SCHEMA = "pipeline.trust-anchor-rotation-audit.v1";
export const TRUST_ANCHOR_ROTATION_AUDIT_PATH = "evidence/trust-anchor-rotations.ndjson";
export const TRUST_ANCHOR_ROTATION_KIND = "trust-anchor-rotation";

/**
 * Canonical rotation intent signed by a current trust anchor key (ADR-0117).
 * Binds previous anchors, the replacement anchor, reason, and candidate commit/tree.
 */
export function createTrustAnchorRotationIntent({ previousAnchors, newAnchor, reason, candidate } = {}) {
  if (!Array.isArray(previousAnchors) || previousAnchors.length === 0 || !previousAnchors.every(anchorShapeOk)) {
    throw new Error("TRUST-ANCHOR-ROTATE-NO-ANCHOR: no current trust anchor exists to rotate");
  }
  if (!anchorShapeOk(newAnchor)) {
    throw new Error("TRUST-ANCHOR-ROTATE-NEW-ANCHOR-INVALID: new trust anchor must provide a valid keyReference and publicKeySha256");
  }
  if (typeof reason !== "string" || reason.trim().length < 3 || reason.length > 500 || /[\u0000-\u001f\u007f]/u.test(reason)) {
    throw new Error("TRUST-ANCHOR-ROTATE-REASON-INVALID: --reason must be 3..500 single-line characters");
  }
  if (!candidate || typeof candidate.commit !== "string" || typeof candidate.tree !== "string") {
    throw new Error("TRUST-ANCHOR-ROTATE-CANDIDATE-INVALID: candidate commit and tree are required");
  }
  const sortedPrevious = [...previousAnchors]
    .map((entry) => ({ keyReference: entry.keyReference, publicKeySha256: entry.publicKeySha256 }))
    .sort((a, b) => a.publicKeySha256.localeCompare(b.publicKeySha256));
  const subject = {
    schema: TRUST_ANCHOR_ROTATION_INTENT_SCHEMA,
    previousAnchors: sortedPrevious,
    newAnchor: { keyReference: newAnchor.keyReference, publicKeySha256: newAnchor.publicKeySha256 },
    reason: reason.trim(),
  };
  const subjectSha256 = createHash("sha256").update(canonicalIntentJson(subject)).digest("hex");
  const approvalIntent = createPoApprovalIntent({
    kind: TRUST_ANCHOR_ROTATION_KIND,
    featureId: "trust-anchor-rotation",
    planSha256: subjectSha256,
    specSha256: subjectSha256,
    candidate: { commit: candidate.commit, tree: candidate.tree },
    policyRevision: "trust-anchor-rotation-1",
    subjectSha256,
    decision: "rotate-trust-anchor",
  });
  return { schema: TRUST_ANCHOR_ROTATION_INTENT_SCHEMA, subject, subjectSha256, approvalIntent, intentSha256: approvalIntent.sha256 };
}

/**
 * Atomically replace `trustAnchors` in `project/critical-human-proof.json` with `[newAnchor]`
 * (revoking all previous keys at once) and append a durable audit record to
 * `evidence/trust-anchor-rotations.ndjson` (ADR-0117).
 */
export function rotateTrustAnchorPolicy(dir, { newAnchor, reason, mode, authorization, now = () => new Date().toISOString() } = {}) {
  if (!anchorShapeOk(newAnchor)) return { ok: false, code: "TRUST-ANCHOR-ROTATE-NEW-ANCHOR-INVALID" };
  if (typeof reason !== "string" || reason.trim().length < 3 || reason.length > 500) {
    return { ok: false, code: "TRUST-ANCHOR-ROTATE-REASON-INVALID" };
  }
  if (mode !== "signed-by-current-anchor" && mode !== "lost-key-attended-recovery") {
    return { ok: false, code: "TRUST-ANCHOR-ROTATE-MODE-INVALID" };
  }
  const current = readCriticalHumanProofPolicy(dir);
  if (!current.ok) return { ok: false, code: current.code };
  const previousAnchors = Array.isArray(current.trustAnchors) && current.trustAnchors.length > 0
    ? current.trustAnchors.map((a) => ({ keyReference: a.keyReference, publicKeySha256: a.publicKeySha256 }))
    : (current.trustAnchor !== null ? [{ keyReference: current.trustAnchor.keyReference, publicKeySha256: current.trustAnchor.publicKeySha256 }] : []);
  if (previousAnchors.length === 0) return { ok: false, code: "TRUST-ANCHOR-ROTATE-NO-ANCHOR" };
  if (previousAnchors.length === 1 && previousAnchors[0].publicKeySha256 === newAnchor.publicKeySha256 && previousAnchors[0].keyReference === newAnchor.keyReference) {
    return { ok: false, code: "TRUST-ANCHOR-ROTATE-SAME-KEY" };
  }
  const policyPath = resolve(dir, CRITICAL_HUMAN_PROOF_POLICY_PATH);
  let doc;
  try { doc = JSON.parse(readFileSync(policyPath, "utf8")); } catch { return { ok: false, code: "CRITICAL-PROOF-POLICY-UNREADABLE" }; }
  const nextDoc = {
    schema: CRITICAL_HUMAN_PROOF_POLICY_V3,
    requiredKinds: Array.isArray(doc.requiredKinds) && doc.requiredKinds.length > 0 ? [...doc.requiredKinds] : ["push"],
    waivedKinds: Array.isArray(doc.waivedKinds) ? [...doc.waivedKinds] : [],
    trustAnchors: [{ keyReference: newAnchor.keyReference, publicKeySha256: newAnchor.publicKeySha256 }],
  };
  mkdirSync(dirname(policyPath), { recursive: true });
  const tempPath = join(dirname(policyPath), `.critical-human-proof.${process.pid}.tmp`);
  writeFileSync(tempPath, `${JSON.stringify(nextDoc, null, 2)}\n`, { mode: 0o644 });
  renameSync(tempPath, policyPath);

  const auditEntry = {
    schema: TRUST_ANCHOR_ROTATION_AUDIT_SCHEMA,
    rotatedAt: now(),
    mode,
    previousAnchors,
    newAnchor: { keyReference: newAnchor.keyReference, publicKeySha256: newAnchor.publicKeySha256 },
    reason: reason.trim(),
    authorization: authorization ?? null,
  };
  const auditPath = resolve(dir, TRUST_ANCHOR_ROTATION_AUDIT_PATH);
  mkdirSync(dirname(auditPath), { recursive: true });
  appendFileSync(auditPath, `${JSON.stringify(auditEntry)}\n`, "utf8");
  return {
    ok: true,
    code: "TRUST-ANCHOR-ROTATED",
    policyPath: CRITICAL_HUMAN_PROOF_POLICY_PATH,
    auditPath: TRUST_ANCHOR_ROTATION_AUDIT_PATH,
    previousAnchors,
    newAnchor: auditEntry.newAnchor,
    auditEntry,
  };
}
