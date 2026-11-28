// SPDX-License-Identifier: SUL-1.0
/**
 * G20-39 (candidate 20, AC-108): the PO acknowledgement of a caller-authored Critic, the bridge for a runner that issues no Source return record.
 *
 * At rigor >= 1 or high risk the close gate (scripts/close-coordinator.mjs `assertCriticIndependenceForClose`) refuses a verdict finalized as
 * `caller-authored-fallback` (C19-D2b). This kind is the one runnable repair: a PO approval, recorded through the existing human-approval route
 * (`pipeline-state.mjs approve-critic-acknowledgement`, signature or chat per `gates.human_approval`, modelled on `feature-package-reconcile`),
 * bound to exactly one consumed Critic packet and the candidate it reviewed. It is never generic and never inferred: another packet, another
 * receipt or another candidate does not match. The close record keeps the label `caller-authored-fallback` together with this reference.
 */
import { join } from "node:path";
import { canonicalJson, readConsumedCandidateReceipt, sha256 } from "./critic-packet-preflight-read.mjs";
import { readPrivateApprovals } from "./critical-action-authorization.mjs";
import { CRITIC_DISPOSITION_SCHEMA, isCriticDisposition } from "./close-critic-disposition.mjs";

// C68 D1 (PO decision 2026-11-27): no new acknowledgement of this kind is asked at the close; the acceptance signature names the Critic disposition instead
// (lib/close-critic-disposition.mjs). An acknowledgement an older run recorded stays readable here and still admits the identical close.
export const CRITIC_ACKNOWLEDGEMENT_KIND = "acknowledge-caller-authored-critic";
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** The signed / attributed subject: the packet, the digest of its consumed receipt and the label being acknowledged. */
export function criticAcknowledgementSubject({ packetId, receipt }) {
  return { packetId, criticReceiptSha256: sha256(canonicalJson(receipt)), independence: receipt?.independence ?? null };
}

/**
 * The Critic disposition of one consumed receipt: `null` for a verdict that is not reduced (a Source-issued verdict; a round skipped by a PO exception has its own approval),
 * the closed object of lib/close-critic-disposition.mjs for a verdict authored by the calling agent. Everything in it can be re-derived from the consumed receipt by the
 * acceptance request and by the close alike; stop-note text and timestamps are not part of it.
 */
export function criticDispositionOf({ packetId, receipt } = {}) {
  if (receipt?.independence !== "caller-authored-fallback" || receipt?.poException !== undefined) return null;
  const subject = criticAcknowledgementSubject({ packetId, receipt });
  const value = { schema: CRITIC_DISPOSITION_SCHEMA, packetId, criticReceiptSha256: subject.criticReceiptSha256, route: "caller-authored", independence: "caller-authored-fallback",
    reason: "no-source-return", reviewPass: receipt.reviewPass === true, openFindings: Number.isSafeInteger(receipt.findingCount) && receipt.findingCount >= 0 ? Math.min(receipt.findingCount, 9999) : 0 };
  return isCriticDisposition(value) ? Object.freeze(value) : null;
}

/** The disposition of the consumed round `packetId` in the private Critic packet store under `common`; null when the receipt is unreadable or not reduced (the close keeps its own gate). */
export function criticDispositionForPacket({ common, packetId } = {}) {
  try { return criticDispositionOf({ packetId, receipt: readConsumedCandidateReceipt({ controlRoot: join(common, "agent-pipeline", "critic-packets"), packetId }).receipt }); } catch { return null; }
}

/**
 * The acknowledgement recorded for exactly this consumed receipt, as a bounded reference, or null. The record is read from the private
 * approval store; its proof was verified and consumed when it was recorded.
 */
export function findCriticAcknowledgement({ gitCommonDir, packetId, receipt }) {
  const subject = criticAcknowledgementSubject({ packetId, receipt });
  for (const envelope of readPrivateApprovals(gitCommonDir, CRITIC_ACKNOWLEDGEMENT_KIND).reverse()) {
    const approval = envelope.approval;
    if (!object(approval) || approval.packetId !== subject.packetId || approval.criticReceiptSha256 !== subject.criticReceiptSha256
      || approval.forCommit !== receipt?.candidate?.commit || approval.forTree !== receipt?.candidate?.tree) continue;
    return Object.freeze({ kind: CRITIC_ACKNOWLEDGEMENT_KIND, packetId, criticReceiptSha256: subject.criticReceiptSha256, approvedBy: approval.approvedBy,
      approvedAt: approval.approvedAt, mode: object(approval.criticalProof) ? "signature" : "chat-attributed-unattested", proofSha256: approval.criticalProof?.proofSha256 ?? null });
  }
  return null;
}
