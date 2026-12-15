// SPDX-License-Identifier: SUL-1.0
/**
 * Private bridge between a completed fresh Critic and a Verify run.
 *
 * The public Verify JSON deliberately remains consumable evidence, not an
 * assertion that a reviewer existed.  This module records that assertion only
 * after re-reading the consumed Critic packet from the private journal.  A
 * feature close can consequently demand this record and cannot be fooled by a
 * caller-supplied `{ status: "passed" }` object.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { canonicalJson, sha256, readConsumedCandidateReceipt } from "./critic-packet-preflight-read.mjs";
import { SHA, FEATURE_ID, candidateProductDrifted, canonicalRedEvidencePath } from "./critic-verify-lifecycle-read.mjs";
import { classifyRegisteredEvidenceOnlyCommits } from "./critic-course-admission.mjs";
import { decideCriticEvidenceCarry, featureBoundDirectoryIds } from "./critic-evidence-carry.mjs";
import { loadResidualAcceptanceDepsForPacket } from "./critic-verify-readiness-read.mjs";
import { CVL_OID as OID, PACKET, cvlFail as fail, exact, candidate, bytesSha256, residualFindingId, readBoundConsumedCriticReceipt, ROUTE_NO_OBSERVATION } from "./review-admission-read.mjs";
export { RESIDUAL_ACCEPTANCE_BASIS, RESIDUAL_ACCEPTANCE_CLASS_BASIS, residualFindingId, readBoundConsumedCriticReceipt, verifyResidualAcceptanceOutcome } from "./review-admission-read.mjs";
export { RESIDUAL_REASON_CLASS, residualReasonClassRefusal } from "./critical-action-authorization-read.mjs";


export const CRITIC_VERIFY_LIFECYCLE_RECEIPT_SCHEMA = "pipeline.critic-verify-lifecycle-receipt.v1";
export const CRITIC_VERIFY_CARRY_LIFECYCLE_RECEIPT_SCHEMA = "pipeline.critic-verify-lifecycle-receipt.v2";
export const CRITIC_VERIFY_RESIDUAL_LIFECYCLE_RECEIPT_SCHEMA = "pipeline.critic-verify-lifecycle-receipt.v3";

export function criticVerifyLifecycleId({ candidate: sourceCandidate, criticPacketId, verifyEvidenceSha256 }) {
  if (!candidate(sourceCandidate) || !PACKET.test(criticPacketId ?? "") || !SHA.test(verifyEvidenceSha256 ?? "")) fail("CVL-IDENTITY", "Lifecycle identity is invalid.");
  return sha256(canonicalJson({ candidate: sourceCandidate, criticPacketId, verifyEvidenceSha256 }));
}

function recordPath(privateRoot, id) {
  if (!SHA.test(id ?? "")) fail("CVL-IDENTITY", "Lifecycle receipt identity is invalid.");
  return join(privateRoot, "critic-verify-lifecycle", `${id}.json`);
}

/** The subject a PO residual acceptance is bound to; one definition for the signature route and the chat route. */
export function residualAcceptanceSubject({ receipt, findings, reasonClass }) {
  // D227: the reason class is an extra signed key and exists only when named; a minor-only subject keeps its exact baseline bytes.
  return { criticReceiptSha256: sha256(canonicalJson(receipt)),
    findings: findings.map(finding => ({ id: residualFindingId(finding), severity: finding.severity }))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    ...(reasonClass === undefined ? {} : { reasonClass }) };
}

const ROUTE_NOT_REGISTERED = Object.freeze({ state: "unavailable", reasonCode: "RRP-ROLE-NOT-REGISTERED", evidence: "" });

/**
 * Read-only eligibility proof for a reviewed commit followed solely by
 * immutable, feature-package-registered evidence commits. This is not itself
 * Verify admission or a persisted lifecycle receipt: the eventual consumer
 * must bind the returned digest to the target Verify evidence.
 */
export function inspectConsumedCriticEvidenceCarryForward({ repoRoot, gitCommonDir, featureId,
  criticPacketId, targetCandidate }, deps = {}) {
  if (typeof repoRoot !== "string" || !isAbsolute(repoRoot)
    || typeof gitCommonDir !== "string" || gitCommonDir.length === 0
    || !FEATURE_ID.test(featureId ?? "") || !PACKET.test(criticPacketId ?? "")
    || !candidate(targetCandidate)) fail("CVL-CARRY-INPUT", "Critic carry-forward input is invalid.");
  let consumed;
  try {
    consumed = (deps.readConsumedCandidateReceiptFn ?? readConsumedCandidateReceipt)({
      controlRoot: join(resolve(gitCommonDir), "agent-pipeline", "critic-packets"),
      packetId: criticPacketId,
    });
  } catch { fail("CVL-CRITIC-UNAVAILABLE", "Consumed Critic packet is unavailable."); }
  const reviewedCandidate = consumed?.packet?.candidate;
  if (!reviewedCandidate || !candidate({ commit: reviewedCandidate.commit, tree: reviewedCandidate.tree })
    || reviewedCandidate.commit === targetCandidate.commit) {
    fail("CVL-CARRY-INPUT", "Carry-forward requires distinct reviewed and target commits.");
  }
  const bound = readBoundConsumedCriticReceipt({ gitCommonDir, criticPacketId,
    candidate: { commit: reviewedCandidate.commit, tree: reviewedCandidate.tree } },
  { ...deps, readConsumedCandidateReceiptFn: () => consumed });
  let range = null;
  try {
    range = (deps.classifyRegisteredEvidenceOnlyCommitsFn ?? classifyRegisteredEvidenceOnlyCommits)({
      repoRoot, featureId, baseCommit: reviewedCandidate.commit,
      candidateCommit: targetCandidate.commit, admitCriticExports: true,
      ...(deps.readConsumedCandidateReceiptFn ? { readConsumedCandidateReceiptFn: deps.readConsumedCandidateReceiptFn } : {}),
    });
  } catch { range = null; }
  const registeredEvidenceOnly = range !== null && range.candidateTree === targetCandidate.tree
    && Array.isArray(range.rangeCommits) && range.rangeCommits.length > 0
    && Array.isArray(range.evidenceOnlyCommits)
    && range.evidenceOnlyCommits.length === range.rangeCommits.length
    && range.rangeCommits.every((commit, index) => commit === range.evidenceOnlyCommits[index])
    && Array.isArray(range.correctionCommits) && range.correctionCommits.length === 0;
  // AC-108 (PO decision 2026-11-04): a range that is not registered evidence only still carries when every path changed between the
  // reviewed commit and the target lies in the administration and documentation set (lib/critic-evidence-carry.mjs). Anything else
  // refuses exactly as before: CVL-CARRY-RANGE when the registered classification itself could not be read, otherwise content changed.
  let administration = null;
  if (!registeredEvidenceOnly) {
    administration = (deps.decideCriticEvidenceCarryFn ?? decideCriticEvidenceCarry)({ repoRoot,
      reviewedCommit: reviewedCandidate.commit, candidateCommit: targetCandidate.commit,
      featureIds: featureBoundDirectoryIds(repoRoot, targetCandidate.commit, featureId) });
    if (administration.carried !== true || administration.candidateTree !== targetCandidate.tree) {
      if (range === null) fail("CVL-CARRY-RANGE", "Evidence-only Git range cannot be verified.");
      const offending = Array.isArray(administration.offendingPaths) ? administration.offendingPaths.filter((path) => typeof path === "string") : [];
      fail("CVL-CARRY-CONTENT-CHANGED", `Critic carry-forward range contains unreviewed content.${offending.length === 0 ? "" : ` Paths outside the administration and documentation set (first ${Math.min(5, offending.length)} of ${offending.length}): ${offending.slice(0, 5).map((path) => JSON.stringify(path)).join(", ")}.`}`);
    }
  }
  const proof = Object.freeze({
    schema: "pipeline.critic-evidence-carry-forward.v1", featureId,
    reviewedCandidate: { commit: reviewedCandidate.commit, tree: reviewedCandidate.tree },
    targetCandidate: { ...targetCandidate }, criticPacketId,
    criticReceiptSha256: bound.criticReceiptSha256,
    manifestSha256: administration === null ? range.manifestSha256 : (range?.manifestSha256 ?? null),
    evidenceOnlyCommits: administration === null ? [...range.evidenceOnlyCommits] : [...administration.passedOverCommits],
    ...(administration !== null || (range?.administrationDocumentationCommits?.length ?? 0) > 0 ? { route: "administration-documentation" } : {}),
  });
  return Object.freeze({ proof, proofSha256: sha256(canonicalJson(proof)) });
}

/**
 * Revalidate a consumed Critic packet and persist an immutable Verify binding.
 * `gitCommonDir` is supplied by the caller's already-resolved repository
 * boundary; this module never discovers or follows a user-provided path.
 */
export function recordCriticVerifyLifecycle({ repoRoot = null, featureId = null, gitCommonDir,
  criticPacketId, candidate: sourceCandidate, evidencePath, evidence }, deps = {}) {
  if (typeof gitCommonDir !== "string" || gitCommonDir.length === 0 || !PACKET.test(criticPacketId ?? "") || !candidate(sourceCandidate)
    || typeof evidencePath !== "string" || evidencePath.length === 0 || !evidence || typeof evidence !== "object"
    || (featureId !== null && (typeof repoRoot !== "string" || repoRoot.length === 0))) fail("CVL-INPUT", "Critic/Verify lifecycle input is invalid.");
  if (evidence.schema !== "pipeline.verify-evidence.v0" || evidence.exitCode !== 0 || !candidate(evidence.candidate)
    || evidence.candidate.commit !== sourceCandidate.commit || evidence.candidate.tree !== sourceCandidate.tree) fail("CVL-VERIFY", "Passing Verify evidence is not bound to the current candidate.");
  const common = resolve(gitCommonDir);
  const privateRoot = join(common, "agent-pipeline");
  const carry = featureId === null ? null : inspectConsumedCriticEvidenceCarryForward({
    repoRoot, gitCommonDir: common, featureId, criticPacketId, targetCandidate: sourceCandidate,
  }, deps);
  let reviewedCandidate = carry === null ? sourceCandidate : carry.proof.reviewedCandidate;
  if (carry === null && repoRoot !== null) {
    try {
      const consumed = (deps.readConsumedCandidateReceiptFn ?? readConsumedCandidateReceipt)({
        controlRoot: join(common, "agent-pipeline", "critic-packets"), packetId: criticPacketId,
      });
      const candidateCommit = consumed?.packet?.candidate?.commit;
      const candidateTree = consumed?.packet?.candidate?.tree;
      if (candidate({ commit: candidateCommit, tree: candidateTree }) && candidateCommit !== sourceCandidate.commit) {
        const drift = candidateProductDrifted({ repoRoot, candidateCommit, headCommit: sourceCandidate.commit });
        if (!drift.drifted && drift.evidenceOnly) reviewedCandidate = { commit: candidateCommit, tree: candidateTree };
      }
    } catch { /* let readBoundConsumedCriticReceipt handle unavailable or stale receipts */ }
  }
  const bound = readBoundConsumedCriticReceipt({ gitCommonDir: common, criticPacketId,
    candidate: reviewedCandidate }, deps);
  const { critic } = bound;
  const verifyEvidenceSha256 = bytesSha256(canonicalJson(evidence));
  const criticReceiptSha256 = bound.criticReceiptSha256;
  const id = criticVerifyLifecycleId({ candidate: sourceCandidate, criticPacketId, verifyEvidenceSha256 });
  const receipt = Object.freeze({
    schema: carry !== null ? CRITIC_VERIFY_CARRY_LIFECYCLE_RECEIPT_SCHEMA
      : bound.residual !== null ? CRITIC_VERIFY_RESIDUAL_LIFECYCLE_RECEIPT_SCHEMA : CRITIC_VERIFY_LIFECYCLE_RECEIPT_SCHEMA,
    id,
    candidate: { ...sourceCandidate },
    critic: { packetId: criticPacketId, packetDigest: critic.packetDigest, receiptSha256: criticReceiptSha256, verdictSha256: critic.verdictSha256, reviewRange: { ...critic.reviewRange } },
    verify: { evidencePath, evidenceSha256: verifyEvidenceSha256, verifyRunTerminalSha256: evidence.verifyRun?.terminalSha256 ?? null },
    ...(carry === null ? {} : { carryForward: carry }),
    ...(bound.residual === null ? {} : { residualAcceptance: bound.residual }),
  });
  const target = recordPath(privateRoot, id);
  mkdirSync(join(privateRoot, "critic-verify-lifecycle"), { recursive: true, mode: 0o700 });
  const encoded = `${canonicalJson(receipt)}\n`;
  if (existsSync(target)) {
    let previous;
    try { previous = readFileSync(target, "utf8"); } catch { fail("CVL-RECEIPT-READBACK", "Existing private lifecycle receipt cannot be read."); }
    if (previous !== encoded) fail("CVL-RECEIPT-COLLISION", "Existing lifecycle receipt has a different binding.");
  } else {
    try { writeFileSync(target, encoded, { flag: "wx", mode: 0o600 }); }
    catch { fail("CVL-RECEIPT-WRITE", "Private lifecycle receipt could not be persisted."); }
  }
  const observed = readFileSync(target, "utf8");
  if (observed !== encoded) fail("CVL-RECEIPT-READBACK", "Private lifecycle receipt readback differs.");
  return Object.freeze({ receipt, receiptSha256: bytesSha256(canonicalJson(receipt)), path: target });
}

/** Re-read a receipt by its opaque ID and bind it to the expected candidate/evidence. */
export function readCriticVerifyLifecycle({ repoRoot = null, gitCommonDir, id,
  candidate: sourceCandidate, evidencePath = null, evidence }, deps = {}) {
  if (typeof gitCommonDir !== "string" || !SHA.test(id ?? "") || !candidate(sourceCandidate) || (evidencePath !== null && typeof evidencePath !== "string")) fail("CVL-INPUT", "Lifecycle read input is invalid.");
  const target = recordPath(join(resolve(gitCommonDir), "agent-pipeline"), id);
  let receipt;
  try { receipt = JSON.parse(readFileSync(target, "utf8")); } catch { fail("CVL-RECEIPT-UNAVAILABLE", "Private Critic/Verify lifecycle receipt is unavailable."); }
  const carrying = receipt?.schema === CRITIC_VERIFY_CARRY_LIFECYCLE_RECEIPT_SCHEMA;
  // N22: a carry-forward receipt (v2) over a residual-accepted Critic receipt also carries `residualAcceptance`.
  const residualRecord = receipt?.schema === CRITIC_VERIFY_RESIDUAL_LIFECYCLE_RECEIPT_SCHEMA
    || (carrying && receipt?.residualAcceptance !== undefined);
  const keys = ["schema", "id", "candidate", "critic", "verify", ...(carrying ? ["carryForward"] : []), ...(residualRecord ? ["residualAcceptance"] : [])];
  if (!exact(receipt, keys) || (![CRITIC_VERIFY_LIFECYCLE_RECEIPT_SCHEMA,
    CRITIC_VERIFY_CARRY_LIFECYCLE_RECEIPT_SCHEMA, CRITIC_VERIFY_RESIDUAL_LIFECYCLE_RECEIPT_SCHEMA].includes(receipt.schema))
    || receipt.id !== id || !candidate(receipt.candidate)
    || receipt.candidate.commit !== sourceCandidate.commit || receipt.candidate.tree !== sourceCandidate.tree
    || !exact(receipt.critic, ["packetId", "packetDigest", "receiptSha256", "verdictSha256", "reviewRange"])
    || !PACKET.test(receipt.critic.packetId ?? "") || !SHA.test(receipt.critic.packetDigest ?? "")
    || !SHA.test(receipt.critic.receiptSha256 ?? "") || !SHA.test(receipt.critic.verdictSha256 ?? "")
    || !exact(receipt.critic.reviewRange, ["base", "commit", "diffSha256"])
    || !OID.test(receipt.critic.reviewRange.base ?? "")
    || (!carrying && receipt.critic.reviewRange.commit !== sourceCandidate.commit
      && (typeof repoRoot !== "string" || !isAbsolute(repoRoot) || candidateProductDrifted({ repoRoot, candidateCommit: receipt.critic.reviewRange.commit, headCommit: sourceCandidate.commit }).drifted))
    || (carrying && !OID.test(receipt.critic.reviewRange.commit ?? ""))
    || !SHA.test(receipt.critic.reviewRange.diffSha256 ?? "")
    || !exact(receipt.verify, ["evidencePath", "evidenceSha256", "verifyRunTerminalSha256"])
    || (evidencePath !== null && receipt.verify.evidencePath !== evidencePath) || !SHA.test(receipt.verify.evidenceSha256 ?? "")
    || (receipt.verify.verifyRunTerminalSha256 !== null && !SHA.test(receipt.verify.verifyRunTerminalSha256 ?? ""))) {
    fail("CVL-RECEIPT-INVALID", "Private lifecycle receipt is malformed or stale.");
  }
  if (criticVerifyLifecycleId({ candidate: sourceCandidate, criticPacketId: receipt.critic.packetId,
    verifyEvidenceSha256: receipt.verify.evidenceSha256 }) !== id) {
    fail("CVL-RECEIPT-IDENTITY", "Private lifecycle identity differs from its candidate and Verify binding.");
  }
  // The close-side readers pass no residual deps. A receipt that records a PO residual acceptance would then always read as an
  // unresolved failed Critic receipt, although the acceptance sits in the private record next to the packet. Load it for that
  // receipt only (a passing receipt is untouched); the loader still re-verifies the acceptance now, so an expired or revoked one refuses.
  let readDeps = deps;
  if (residualRecord && (deps.residualAcceptance === undefined || deps.residualAcceptance === null)) {
    const loaded = loadResidualAcceptanceDepsForPacket({ gitCommonDir, projectDir: typeof repoRoot === "string" ? repoRoot : null,
      criticPacketId: receipt.critic.packetId, readConsumedCandidateReceiptFn: deps.readConsumedCandidateReceiptFn,
      authorizeFn: deps.residualAuthorizeFn });
    if (loaded !== null) readDeps = { ...loaded, ...deps };
  }
  let carry = null;
  if (carrying) {
    if (typeof repoRoot !== "string" || !isAbsolute(repoRoot)
      || !exact(receipt.carryForward, ["proof", "proofSha256"])
      || !SHA.test(receipt.carryForward.proofSha256 ?? "")
      || !FEATURE_ID.test(receipt.carryForward.proof?.featureId ?? "")) {
      fail("CVL-CARRY-INVALID", "Private evidence-only carry binding is invalid.");
    }
    carry = inspectConsumedCriticEvidenceCarryForward({ repoRoot, gitCommonDir,
      featureId: receipt.carryForward.proof.featureId,
      criticPacketId: receipt.critic.packetId, targetCandidate: sourceCandidate }, readDeps);
    if (carry.proofSha256 !== receipt.carryForward.proofSha256
      || canonicalJson(carry.proof) !== canonicalJson(receipt.carryForward.proof)
      || receipt.critic.reviewRange.commit !== carry.proof.reviewedCandidate.commit) {
      fail("CVL-CARRY-DRIFT", "Private evidence-only carry proof differs from Git or the consumed review.");
    }
  }
  const reviewedForRead = carry !== null
    ? carry.proof.reviewedCandidate
    : (receipt.critic.reviewRange.commit !== sourceCandidate.commit && typeof repoRoot === "string" && isAbsolute(repoRoot)
      ? (() => {
        try {
          const consumed = (readDeps.readConsumedCandidateReceiptFn ?? readConsumedCandidateReceipt)({
            controlRoot: join(resolve(gitCommonDir), "agent-pipeline", "critic-packets"), packetId: receipt.critic.packetId,
          });
          return candidate(consumed?.packet?.candidate) ? consumed.packet.candidate : sourceCandidate;
        } catch { return sourceCandidate; }
      })()
      : sourceCandidate);
  const bound = readBoundConsumedCriticReceipt({ gitCommonDir, criticPacketId: receipt.critic.packetId,
    candidate: reviewedForRead }, readDeps);
  if ((bound.residual === null) !== !residualRecord
    || (residualRecord && canonicalJson(receipt.residualAcceptance) !== canonicalJson(bound.residual))) {
    fail("CVL-CRITIC-DRIFT", "Private lifecycle residual acceptance differs from the consumed review and acceptance.");
  }
  if (receipt.critic.packetDigest !== bound.critic.packetDigest
    || receipt.critic.receiptSha256 !== bound.criticReceiptSha256
    || receipt.critic.verdictSha256 !== bound.critic.verdictSha256
    || canonicalJson(receipt.critic.reviewRange) !== canonicalJson(bound.critic.reviewRange)) {
    fail("CVL-CRITIC-DRIFT", "Private lifecycle Critic binding differs from the consumed packet.");
  }
  if (evidence !== undefined) {
    if (evidence?.schema !== "pipeline.verify-evidence.v0" || evidence.exitCode !== 0
      || !candidate(evidence.candidate) || evidence.candidate.commit !== sourceCandidate.commit
      || evidence.candidate.tree !== sourceCandidate.tree) {
      fail("CVL-VERIFY", "Passing Verify evidence is not bound to the current candidate.");
    }
    if (bytesSha256(canonicalJson(evidence)) !== receipt.verify.evidenceSha256) {
      fail("CVL-VERIFY-DRIFT", "Verify evidence differs from the private lifecycle binding.");
    }
    if (receipt.verify.verifyRunTerminalSha256 !== (evidence.verifyRun?.terminalSha256 ?? null)) {
      fail("CVL-VERIFY-DRIFT", "Verify terminal receipt differs from the private lifecycle binding.");
    }
  }
  // Report-only role-route verdicts (R4-12, PO decision BD). Not part of `receipt`, so `receiptSha256` is unchanged.
  // plan-verifier has no lifecycle slot; readiness has no observation seam in this reader.
  const roleRoutes = Object.freeze({ critic: bound.roleRoute, "plan-verifier": ROUTE_NOT_REGISTERED, readiness: ROUTE_NO_OBSERVATION });
  return Object.freeze({ receipt, receiptSha256: bytesSha256(canonicalJson(receipt)), path: target, roleRoutes });
}

// The consumed-course readers live in critic-verify-lifecycle-read.mjs (write-free home); re-exported unchanged so every importer keeps this path.
export { canonicalRedEvidencePath, isEvidenceOrStateOnlyPath, candidateProductDrifted, projectConsumedCriticFindings, courseGitBytes, readConsumedCriticCourseResult, readConsumedCourseClaimBinding } from "./critic-verify-lifecycle-read.mjs";
