// SPDX-License-Identifier: SUL-1.0
/**
 * P3 (C20D-P3-ONE-SHOT-CLOSE, AC-108): reads the PUBLIC signed approval proof objects that authorized a feature candidate, for the audit
 * bundle's proofs/ directory. Read-only: it never signs, consumes or writes anything, and it never reads a private key (a proof object holds the
 * signer's public key and signature only).
 *
 * Sources, in the order the human-approval trace enumerates them:
 *   - the plan approval's signed design approval, kept in the State;
 *   - the private critical approval store (push and feature-package-reconcile envelopes) for exactly this candidate commit;
 *   - the PO's acknowledgement of gate-definition changes (ADR-0096) of the active feature.
 * A signed human guard override keeps its verified public proof in the override ledger (lib/human-approval-trace.mjs `readRetainedOverrideProofs`) and is carried; a capability without one (the trace reports it as PROOF-NOT-RETAINED-IN-CAPABILITY) is named as a typed gap, as is a chat-mode plan approval
 * (CHAT-ATTRIBUTION-ONLY) and an envelope whose proof is not a verifiable public proof object. A gap never blocks the close; `auditApprovalGaps` hands the gaps to the bundle.
 *
 * C20E-AP (AC-108): `writeAuditProofFollowUp` / `prepareAuditProofFollowUp` below are the ONE writer of this module: after the push and release
 * approvals exist they add the approved commit's public proofs to the bundle the close already committed, as NEW files only (see lib/audit-bundle.mjs).
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AUDIT_BUNDLE_FOLLOWUP_NUMBERED, AUDIT_BUNDLE_FOLLOWUP_PATH, AUDIT_BUNDLE_FOLLOWUP_SCHEMA, auditBundleProofBytes, followUpAttributionShape, isCarriableProof } from "./audit-bundle.mjs";
import { CRITICAL_APPROVAL_STORE_SCHEMA, FOLLOWUP_EVIDENCE, FOLLOWUP_EVIDENCE_MAX_BYTES, criticalApprovalStoreRoot, readLastPrivateApproval, recordedFinalEvidence } from "./critical-action-authorization.mjs";
import { canonicalizeJson, parseStrictJson } from "./governance-event.mjs";
import { readRetainedOverrideProofs } from "./human-approval-trace.mjs";

const STORE_KINDS = Object.freeze(["push", "feature-package-reconcile"]);
const MAX_OVERRIDE_PROOFS = 8;
const CRITIC_ACKNOWLEDGEMENT_KIND = "acknowledge-caller-authored-critic"; // spelled here: importing lib/critic-acknowledgement.mjs closes an import cycle through the State writer
const GATE_CHANGE_ACKNOWLEDGEMENT_KIND = "acknowledge-gate-definition-changes"; // spelled here for the same reason (lib/gate-definition-changes.mjs)
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const readJson = (path) => { try { return JSON.parse(readFileSync(path, "utf8")); } catch { return null; } };

/** @returns {{ proofs: Array<{kind: string, proof: object}>, gaps: Array<{kind: string, code: string}> }} */
export function collectAuditProofs({ common, candidate, state, criticPacketId = null } = {}) {
  const proofs = []; const gaps = []; const seen = new Set();
  const take = (kind, proof, source) => {
    if (!isCarriableProof(proof)) { gaps.push({ kind, code: `PROOF-NOT-CARRIABLE:${source}` }); return; }
    const key = `${kind}:${proof.intentSha256}`;
    if (!seen.has(key)) { seen.add(key); proofs.push({ kind, proof: { ...proof } }); }
  };
  const design = state?.planApproval?.designApproval;
  if (object(design) && design.mode === "signature") take("plan-approval", design.proof, "state:planApproval");
  else if (object(design) && design.mode === "chat") gaps.push({ kind: "plan-approval", code: "CHAT-ATTRIBUTION-ONLY" }); // C30K-K15: a chat approval is an attribution record, never a proof; only the absence is named
  else if (!object(design) && object(state?.miniPlanApproval) && state.miniPlanApproval.mode === "signature") take("plan-approval", state.miniPlanApproval.proof, "state:miniPlanApproval");
  if (typeof common === "string" && common !== "") {
    // C30K-K15: a human-guard override capability retains no proof (the trace reports it PROOF-NOT-RETAINED-IN-CAPABILITY, or attribution-only for a chat one). Only the NAME of the absence is carried, one gap for the kind; nothing of the capability is read beyond its approval mode.
    // C73 G6 AG2: a signed override whose verified PUBLIC proof the override ledger retained is carried like a plan-approval proof (the latest MAX_OVERRIDE_PROOFS of the ledger, so the
    // 16-proof bound never evicts a plan or push proof; the overflow is named). A signed capability with no retained proof stays the typed gap, which outranks a chat attribution.
    const activeId = typeof state?.activeFeature?.id === "string" ? state.activeFeature.id : null;
    const priorClosedMs = (Array.isArray(state?.closedFeatures) ? state.closedFeatures : [])
      .filter((entry) => entry?.id !== activeId)
      .map((entry) => Date.parse(entry?.closedAt))
      .filter(Number.isFinite)
      .reduce((max, ms) => (ms > max ? ms : max), 0);
    const modes = []; const signedPlans = []; const directory = join(common, "agent-pipeline", "human-guard-overrides", "capabilities");
    try {
      for (const name of readdirSync(directory).filter((entry) => entry.endsWith(".json")).sort().slice(0, 256)) {
        const capability = readJson(join(directory, name));
        const capMs = Date.parse(capability?.authorizedAt ?? capability?.issuedAt ?? capability?.createdAt ?? "");
        if (priorClosedMs > 0 && Number.isFinite(capMs) && capMs < priorClosedMs) continue;
        const mode = capability?.humanApproval?.mode;
        if (typeof mode === "string") { modes.push(mode); if (mode !== "chat-attributed-unattested") signedPlans.push(capability.planSha256); }
      }
    } catch { /* no capability store: nothing to name */ }
    const retained = readRetainedOverrideProofs(common); const retainedPlans = signedPlans.filter((plan) => retained.has(plan));
    if (modes.length > 0) {
      if (retainedPlans.length < signedPlans.length) gaps.push({ kind: "human-guard-override", code: "PROOF-NOT-RETAINED-IN-CAPABILITY" });
      else if (signedPlans.length < modes.length) gaps.push({ kind: "human-guard-override", code: "CHAT-ATTRIBUTION-ONLY" });
      const latest = [...retained.keys()].filter((plan) => retainedPlans.includes(plan)).slice(-MAX_OVERRIDE_PROOFS);
      for (const plan of latest) take("human-guard-override", retained.get(plan), `override:${plan.slice(0, 12)}`);
      if (retainedPlans.length > latest.length) gaps.push({ kind: "human-guard-override", code: "PROOF-NOT-CARRIABLE:override-limit" });
    }
  }
  if (typeof common === "string" && common !== "" && object(candidate)) {
    // C21E: the PO acknowledgement of a caller-authored Critic signs the REVIEWED candidate, which the close candidate has moved past, so it is found by its packet.
    // ADR-0096: the PO's acknowledgement of gate-definition changes signs the HEAD of its day; the close candidate may have moved past it, so it is found by its feature.
    const featureId = typeof state?.activeFeature?.id === "string" ? state.activeFeature.id : null;
    const belongs = (kind, approval) => (kind === CRITIC_ACKNOWLEDGEMENT_KIND ? approval.packetId === criticPacketId
      : kind === GATE_CHANGE_ACKNOWLEDGEMENT_KIND ? featureId !== null && approval.featureId === featureId
      : typeof candidate.commit === "string" && (kind === "push"
        ? approval.forCommit === candidate.commit || approval.deliveryTip === candidate.commit
        : approval.forCommit === candidate.commit));
    for (const kind of [...STORE_KINDS, ...(criticPacketId === null ? [] : [CRITIC_ACKNOWLEDGEMENT_KIND]), ...(featureId === null ? [] : [GATE_CHANGE_ACKNOWLEDGEMENT_KIND])]) {
      const directory = join(criticalApprovalStoreRoot(common), "approvals", kind); let names = [];
      try { names = readdirSync(directory).filter((name) => name.endsWith(".json") && !name.startsWith(".")).sort().slice(0, 256); } catch { names = []; }
      for (const name of names) {
        const envelope = readJson(join(directory, name));
        if (!object(envelope) || envelope.schema !== CRITICAL_APPROVAL_STORE_SCHEMA || envelope.kind !== kind || !object(envelope.approval) || !belongs(kind, envelope.approval)) continue;
        if (object(envelope.approval.criticalProof?.proof)) take(kind, envelope.approval.criticalProof.proof, `store:${kind}/${name}`);
      }
    }
  }
  proofs.sort((a, b) => (a.kind + a.proof.intentSha256).localeCompare(b.kind + b.proof.intentSha256));
  return { proofs: proofs.slice(0, 16), gaps };
}

/**
 * C30K-K15: the gaps of one `collectAuditProofs` result in the shape the audit bundle's `evidence.approvalGaps` input takes: `{ kind, code }`, one per kind (the first wins), the code without
 * its `:source` suffix (the suffix names a private-store file and is not an admitted code character). The bundle turns each into an `approval-proofs:<kind>` gap item.
 * @returns {Array<{kind: string, code: string}>}
 */
export function auditApprovalGaps({ gaps = [] } = {}) {
  const seen = new Set(); const found = [];
  for (const gap of gaps) { if (object(gap) && !seen.has(gap.kind)) { seen.add(gap.kind); found.push({ kind: gap.kind, code: String(gap.code).split(":")[0] }); } }
  return found.slice(0, 16);
}

const BUNDLE_DIR = /^audit-bundles\/[a-z][a-z0-9-]{2,63}\/(?:[0-9a-f]{40}|[0-9a-f]{64})$/u; const FEATURE_ID = /^[a-z][a-z0-9-]{2,63}$/u;
const OID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u; const KIND = /^[a-z-]{1,40}$/u;
const sha256Hex = (bytes) => createHash("sha256").update(bytes).digest("hex");
function followUpError(code, message) { const error = new Error(message); error.code = code; return error; }

/** The follow-up lists already in a bundle, oldest first. */
function existingFollowUpLists(root, bundleDir) {
  let names = []; try { names = readdirSync(join(root, bundleDir, "proofs")); } catch { names = []; }
  const ordered = [...names.filter((name) => name === "follow-up.json"), ...names.filter((name) => AUDIT_BUNDLE_FOLLOWUP_NUMBERED.test(name)).sort()];
  return ordered.map((name) => ({ name, list: readJson(join(root, bundleDir, "proofs", name)) })).filter((entry) => object(entry.list));
}

/**
 * Adds the approved commit's proofs and the final evidence records to an EXISTING bundle as new files: `proofs/NNN-<kind>.json` (numbering continues after everything
 * already in the bundle) and one new list, `proofs/follow-up.json` or, when a list exists, `proofs/follow-up-NNN.json`. manifest.json and README.md are never touched,
 * every file is written create-only (`wx`), and a commit that already has a list gets none (`already-followed-up`). `attributions` carry a chat-mode approval as kind,
 * mode and time only: an attribution record, never a proof. What an earlier list carried is not carried again.
 * @returns {{status: "written", bundleDir: string, files: Array<{path: string, sha256: string}>} | {status: "already-followed-up"|"nothing-to-carry", bundleDir: string}}
 */
export function writeAuditProofFollowUp({ root, bundleDir, approvedCommit, proofs = [], attributions = [], evidence = [] } = {}) {
  if (typeof root !== "string" || !BUNDLE_DIR.test(bundleDir ?? "") || !OID.test(approvedCommit ?? "") || !Array.isArray(proofs) || !Array.isArray(attributions) || !Array.isArray(evidence)) throw followUpError("AB-FOLLOWUP-INPUT", "The follow-up needs a repository, an existing bundle directory, the approved commit, proofs, attributions and evidence.");
  if (!proofs.every((entry) => object(entry) && KIND.test(entry.kind ?? "") && isCarriableProof(entry.proof))) throw followUpError("AB-PROOF-INVALID", "A signed proof envelope is not a verifiable public proof object.");
  if (!attributions.every(followUpAttributionShape)) throw followUpError("AB-FOLLOWUP-INPUT", "An attribution record is kind, mode and time only.");
  if (!evidence.every((entry) => object(entry) && Object.hasOwn(FOLLOWUP_EVIDENCE, entry.kind ?? "") && Buffer.isBuffer(entry.bytes))) throw followUpError("AB-FOLLOWUP-INPUT", "An evidence entry is one known record kind and its bytes.");
  let manifest; try { manifest = parseStrictJson(readFileSync(join(root, bundleDir, "manifest.json"))); } catch { throw followUpError("AB-MANIFEST", "The bundle has no readable manifest.json."); }
  const earlier = existingFollowUpLists(root, bundleDir);
  if (earlier.some((entry) => entry.list.approvedCommit === approvedCommit)) return { status: "already-followed-up", bundleDir };
  const manifestProofs = Array.isArray(manifest.proofs) ? manifest.proofs : [];
  const earlierProofs = earlier.flatMap((entry) => (Array.isArray(entry.list.proofs) ? entry.list.proofs : []));
  const earlierEvidence = earlier.flatMap((entry) => (Array.isArray(entry.list.evidence) ? entry.list.evidence : []));
  const carried = new Set([...manifestProofs, ...earlierProofs].map((entry) => entry?.intentSha256));
  const carriedEvidence = new Set(earlierEvidence.map((entry) => entry?.sha256));
  const fresh = proofs.filter((entry) => !carried.has(entry.proof.intentSha256));
  const freshEvidence = evidence.filter((entry) => !carriedEvidence.has(sha256Hex(entry.bytes)));
  if (fresh.length + attributions.length + freshEvidence.length === 0) return { status: "nothing-to-carry", bundleDir };
  const taken = [...manifestProofs, ...earlierProofs, ...earlierEvidence].map((entry) => Number(/^proofs\/([0-9]{3})-/u.exec(entry?.path ?? "")?.[1])).filter(Number.isFinite);
  let number = Math.max(manifestProofs.length, 0, ...taken);
  const nextPath = (kind) => { number += 1; return `proofs/${String(number).padStart(3, "0")}-${kind}.json`; };
  const written = fresh.map((entry) => { const path = nextPath(entry.kind); const bytes = auditBundleProofBytes(entry.proof); return { kind: entry.kind, path, bytes, sha256: sha256Hex(bytes), intentSha256: entry.proof.intentSha256 }; });
  const writtenEvidence = freshEvidence.map((entry) => ({ kind: entry.kind, path: nextPath(entry.kind), bytes: entry.bytes, sha256: sha256Hex(entry.bytes) }));
  const listPath = earlier.length === 0 ? AUDIT_BUNDLE_FOLLOWUP_PATH : `proofs/follow-up-${String(earlier.length + 1).padStart(3, "0")}.json`;
  const list = { schema: AUDIT_BUNDLE_FOLLOWUP_SCHEMA, candidate: manifest.candidate, approvedCommit, proofs: written.map(({ kind, path, sha256, intentSha256 }) => ({ kind, path, sha256, intentSha256 })), attributions: attributions.map((entry) => ({ kind: entry.kind, mode: entry.mode, approvedAt: entry.approvedAt })), ...(writtenEvidence.length === 0 ? {} : { evidence: writtenEvidence.map(({ kind, path, sha256 }) => ({ kind, path, sha256 })) }) };
  const listBytes = Buffer.from(`${canonicalizeJson(list)}\n`, "utf8");
  mkdirSync(join(root, bundleDir, "proofs"), { recursive: true });
  for (const entry of [...written, ...writtenEvidence]) writeFileSync(join(root, bundleDir, entry.path), entry.bytes, { flag: "wx", mode: 0o644 });
  writeFileSync(join(root, bundleDir, listPath), listBytes, { flag: "wx", mode: 0o644 });
  return { status: "written", bundleDir, files: [...[...written, ...writtenEvidence].map((entry) => ({ path: `${bundleDir}/${entry.path}`, sha256: entry.sha256 })), { path: `${bundleDir}/${listPath}`, sha256: sha256Hex(listBytes) }] };
}

/** The final Verify and Security records a close of this bundle recorded, as the guard will accept them: the bytes whose digest the close kept. Anything else is simply not carried. */
function collectFollowUpEvidence(root, bundleDir, approvedCommit, common) {
  const ancestor = (older, newer) => spawnSync("git", ["-C", root, "merge-base", "--is-ancestor", older, newer], { timeout: 10_000 }).status === 0;
  const bundleCommit = bundleDir.split("/").at(-1);
  const closes = recordedFinalEvidence({ common, inHistory: (candidate) => OID.test(candidate ?? "") && ancestor(bundleCommit, candidate) && ancestor(candidate, approvedCommit) });
  const read = (path) => { try { return readFileSync(path); } catch { return null; } };
  const found = [];
  for (const [kind, { source, copy, schemas }] of Object.entries(FOLLOWUP_EVIDENCE)) {
    const candidates = closes.flatMap((close) => [read(join(close.directory, copy)), read(join(root, source))].filter((bytes) => bytes !== null && sha256Hex(bytes) === close.digests[kind]));
    const bytes = candidates[0];
    if (bytes === undefined || bytes.length === 0 || bytes.length > FOLLOWUP_EVIDENCE_MAX_BYTES || /PRIVATE KEY/u.test(bytes.toString("utf8"))) continue;
    let record; try { record = JSON.parse(bytes.toString("utf8")); } catch { continue; }
    if (object(record) && schemas.includes(record.schema)) found.push({ kind, bytes });
  }
  return found;
}

function gitOut(root, args) { const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf8", timeout: 10_000 }); return result.status === 0 ? String(result.stdout).trim() : null; }
const attributionMode = (value) => (typeof value === "string" && /^[a-z-]{1,64}$/u.test(value) ? value : "unrecorded");
const attributionTime = (value) => (typeof value === "string" && value.length <= 40 ? value : null);

/** The feature's bundle for `approvedCommit`: named after the package candidate (an ancestor of the approved commit, never later), the latest one when several exist. */
function findBundleDir(root, featureId, approvedCommit) {
  const base = `audit-bundles/${featureId}`; const hasManifest = (name) => existsSync(join(root, base, name, "manifest.json"));
  if (hasManifest(approvedCommit)) return `${base}/${approvedCommit}`;
  let names = []; try { names = readdirSync(join(root, base)).filter((name) => OID.test(name) && hasManifest(name)); } catch { names = []; }
  const found = [];
  for (const name of names) {
    const manifest = readJson(join(root, base, name, "manifest.json"));
    if (manifest?.candidate?.commit !== name || spawnSync("git", ["-C", root, "merge-base", "--is-ancestor", name, approvedCommit], { timeout: 10_000 }).status !== 0) continue;
    found.push({ name, depth: Number(gitOut(root, ["rev-list", "--count", name])) || 0 });
  }
  found.sort((a, b) => b.depth - a.depth || a.name.localeCompare(b.name));
  return found.length > 0 ? `${base}/${found[0].name}` : null;
}

/**
 * The close's step (C31-B4, lane L6 stage 1): at closed-local, `approvedCommit` is HEAD. Adds the final Verify and Security records the close just recorded to the feature's bundle as the
 * typed evidence follow-up, with no proofs and no attributions (no approval exists yet). New files only; the bundle's manifest, README and artifacts stay byte for byte. Never blocking:
 * no bundle is `no-bundle`, nothing recorded or already carried is `nothing-to-carry`. The commit of the written files stays the caller's step.
 * @returns {ReturnType<typeof writeAuditProofFollowUp> | {status: "no-bundle"}}
 */
export function prepareCloseAuditFollowUp({ root, featureId, approvedCommit, common } = {}) {
  if (typeof root !== "string" || !FEATURE_ID.test(featureId ?? "") || !OID.test(approvedCommit ?? "")) return { status: "no-bundle" };
  const bundleDir = findBundleDir(root, featureId, approvedCommit);
  if (bundleDir === null) return { status: "no-bundle" };
  return writeAuditProofFollowUp({ root, bundleDir, approvedCommit, evidence: collectFollowUpEvidence(root, bundleDir, approvedCommit, common) });
}

/**
 * The release route's step (C20E-AP): collects what the push approval and the release approval of `approvedCommit` left (signed: the public proof objects;
 * chat or waiver: an attribution record) and adds it to the feature's bundle. Never blocking: no bundle is a typed notice (`no-bundle`).
 * @param {{root: string, featureId: string, approvedCommit: string, common: string, releaseProof: object|null, releaseApproval: {mode?: string, approvedAt?: string}|null}} input
 */
export function prepareAuditProofFollowUp({ root, featureId, approvedCommit, common, releaseProof = null, releaseApproval = null } = {}) {
  if (typeof root !== "string" || !FEATURE_ID.test(featureId ?? "") || !OID.test(approvedCommit ?? "")) return { status: "no-bundle" };
  const bundleDir = findBundleDir(root, featureId, approvedCommit);
  if (bundleDir === null) return { status: "no-bundle" };
  const proofs = collectAuditProofs({ common, candidate: { commit: approvedCommit } }).proofs.filter((entry) => entry.kind === "push");
  const attributions = [];
  if (proofs.length === 0) {
    const push = readLastPrivateApproval(common, "push")?.approval;
    if (object(push) && (push.forCommit === approvedCommit || push.deliveryTip === approvedCommit)) attributions.push({ kind: "push", mode: attributionMode(push.criticalProofWaiver?.mode ?? push.humanApproval?.mode), approvedAt: attributionTime(push.approvedAt) });
  }
  if (isCarriableProof(releaseProof)) proofs.push({ kind: "release-preflight", proof: { ...releaseProof } });
  else if (object(releaseApproval)) attributions.push({ kind: "release-preflight", mode: attributionMode(releaseApproval.mode), approvedAt: attributionTime(releaseApproval.approvedAt) });
  return writeAuditProofFollowUp({ root, bundleDir, approvedCommit, proofs, attributions, evidence: collectFollowUpEvidence(root, bundleDir, approvedCommit, common) });
}
