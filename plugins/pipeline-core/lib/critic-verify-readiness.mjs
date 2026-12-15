// SPDX-License-Identifier: SUL-1.0
/** Read-only final-candidate check: diagnostic Verify never asserts a Critic. */
import { closeSync, fsyncSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, unlinkSync, writeSync } from "node:fs";
import { join } from "node:path";
import { readBoundConsumedCriticReceipt, readCriticVerifyLifecycle, verifyResidualAcceptanceOutcome } from "./critic-verify-lifecycle.mjs";
import { canonicalJson, readConsumedCandidateReceipt } from "./critic-packet-preflight-read.mjs";
import { OID, RESIDUAL_ACCEPTANCE_PRIVATE_SCHEMA, residualAcceptanceRecordPath, loadResidualAcceptanceDeps, loadResidualAcceptanceDepsForPacket } from "./critic-verify-readiness-read.mjs";
export { RESIDUAL_ACCEPTANCE_PRIVATE_SCHEMA, residualAcceptanceRecordPath, loadResidualAcceptanceDeps, loadResidualAcceptanceDepsForPacket } from "./critic-verify-readiness-read.mjs";

/**
 * C34-G1 (Codex greenfield): true only when the PO residual acceptance of a failed, consumed Critic round is on record in the private
 * approval store and verifies against that round's packet, receipt digest, reviewed candidate and exact open findings, through the same
 * bound reader Verify and the close admission use. The close's pre-check read a project-state field the writer no longer fills.
 */
export function residualAcceptanceVerifiedForPacket({ gitCommonDir, projectDir = null, criticPacketId }, deps = {}) {
  try {
    const consumed = (deps.readConsumedCandidateReceiptFn ?? readConsumedCandidateReceipt)({ controlRoot: join(gitCommonDir, "agent-pipeline", "critic-packets"), packetId: criticPacketId });
    const reviewed = consumed?.packet?.candidate;
    if (deps.expectedCandidateCommit && reviewed?.commit !== deps.expectedCandidateCommit) return false;
    const residualDeps = (deps.loadFn ?? loadResidualAcceptanceDepsForPacket)({
      gitCommonDir, projectDir, criticPacketId,
      ...(deps.readConsumedCandidateReceiptFn === undefined ? {} : { readConsumedCandidateReceiptFn: deps.readConsumedCandidateReceiptFn }),
    });
    if (!reviewed || !residualDeps) return false;
    const bound = (deps.readBoundFn ?? readBoundConsumedCriticReceipt)({ gitCommonDir, criticPacketId, candidate: { commit: reviewed.commit, tree: reviewed.tree } },
      { ...residualDeps, readConsumedCandidateReceiptFn: () => consumed });
    if (bound?.critic?.reviewPass !== true) return bound?.residual !== null && bound?.residual !== undefined;
    // C110-B1: a passed Critic round with open minor findings (feature/epic ONESHOT-CRITIC-MINORS-CLEARING-REQUIRED)
    // is cleared by a PO residual acceptance verified against the exact candidate, receipt digest, and open findings.
    const outcome = (deps.verifyPassedResidualFn ?? verifyResidualAcceptanceOutcome)(
      { gitCommonDir, criticPacketId, critic: bound.critic, criticReceiptSha256: bound.criticReceiptSha256 },
      { ...residualDeps, ...(deps.readOpenFindingsFn === undefined ? {} : { readOpenFindingsFn: deps.readOpenFindingsFn }) },
    );
    return outcome?.fragment !== null && outcome?.fragment !== undefined;
  } catch { return false; }
}

const RECEIPT = /^[a-f0-9]{64}\.json$/u;
/**
 * Persist the acceptance record together with its proof consumption entry (null in chat mode), atomically,
 * file mode 0600 inside a 0700 directory. A proof already consumed by ANY private record is refused.
 */
export function writeResidualAcceptanceRecord({ gitCommonDir, criticReceiptSha256, record, consumption = null } = {}) {
  let tmp = null;
  try {
    const target = residualAcceptanceRecordPath(gitCommonDir, criticReceiptSha256);
    if (record === null || typeof record !== "object" || record.criticReceiptSha256 !== criticReceiptSha256) {
      return { ok: false, code: "RESIDUAL-RECORD-INPUT" };
    }
    const directory = join(target, "..");
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    if (consumption !== null && consumption !== undefined) {
      if (typeof consumption.proofSha256 !== "string") return { ok: false, code: "CRITICAL-PROOF-CONSUMPTION-INVALID" };
      for (const name of readdirSync(directory).filter((entry) => RECEIPT.test(entry))) {
        let existing;
        try { existing = JSON.parse(readFileSync(join(directory, name), "utf8")); } catch { continue; }
        if (existing?.consumption?.proofSha256 === consumption.proofSha256) return { ok: false, code: "CRITICAL-PROOF-REPLAY" };
      }
    }
    const bytes = Buffer.from(`${canonicalJson({ schema: RESIDUAL_ACCEPTANCE_PRIVATE_SCHEMA, record, consumption: consumption ?? null })}\n`, "utf8");
    tmp = join(directory, `.${criticReceiptSha256}.${process.pid}.tmp`);
    const fd = openSync(tmp, "wx", 0o600);
    try { writeSync(fd, bytes); fsyncSync(fd); } finally { closeSync(fd); }
    renameSync(tmp, target);
    tmp = null;
    return { ok: true, path: target };
  } catch {
    return { ok: false, code: "RESIDUAL-RECORD-WRITE" };
  } finally {
    if (tmp !== null) { try { unlinkSync(tmp); } catch { /* nothing to remove */ } }
  }
}

function lifecycleReceiptDigest(directory, id) {
  try { return JSON.parse(readFileSync(join(directory, `${id}.json`), "utf8"))?.critic?.receiptSha256 ?? null; }
  catch { return null; }
}

/** C72 W2-E (D-B8): the consumed Critic packet a lifecycle receipt is bound to (32 hex), or null; it keys the lineage carry when the round has no acceptance record of its own. */
function lifecycleReceiptPacketId(directory, id) {
  try { const packetId = JSON.parse(readFileSync(join(directory, `${id}.json`), "utf8"))?.critic?.packetId; return /^[a-f0-9]{32}$/u.test(packetId ?? "") ? packetId : null; }
  catch { return null; }
}

export function inspectCriticBoundVerify({ repoRoot = null, gitCommonDir, head, tree, worktreeState,
  evidencePath = "evidence/verify-latest.json", evidence, requireClean = true,
  readLifecycle = readCriticVerifyLifecycle, residualAuthorizeFn } = {}) {
  const base = { headEvidenceOk: false, currentCheckoutOk: false,
    privateLifecycleBound: false, receiptId: null };
  const candidate = { commit: head, tree };
  if (!OID.test(head ?? "") || !OID.test(tree ?? "")
    || evidence?.schema !== "pipeline.verify-evidence.v0"
    || evidence?.exitCode !== 0 || evidence?.commit !== head || evidence?.tree !== tree
    || evidence?.candidate?.commit !== head || evidence?.candidate?.tree !== tree
    || evidence?.verifyRun?.status !== "passed"
    || !/^[a-f0-9]{64}$/u.test(evidence?.verifyRun?.terminalSha256 ?? "")
    || !Array.isArray(evidence?.steps) || evidence.steps.length === 0
    || evidence.steps.some((step) => step?.exitCode !== 0)) {
    return { ...base, code: "verify-evidence-not-exact-green" };
  }
  const exact = { ...base, headEvidenceOk: true };
  // An actual push can name a commit other than checkout HEAD. Its source tree
  // is supplied explicitly; checkout cleanliness is a preparation constraint.
  if (requireClean && worktreeState !== "clean") return { ...exact, code: "checkout-not-clean" };
  if (typeof gitCommonDir !== "string" || gitCommonDir.length === 0) {
    return { ...exact, code: "git-common-dir-unavailable" };
  }
  const directory = join(gitCommonDir, "agent-pipeline", "critic-verify-lifecycle");
  let ids;
  try {
    if (!lstatSync(directory).isDirectory()) throw new Error("not-directory");
    const entries = readdirSync(directory);
    if (entries.length > 4096) return { ...exact, code: "private-receipt-inventory-too-large" };
    ids = entries.filter((name) => RECEIPT.test(name)).map((name) => name.slice(0, -5));
  } catch {
    return { ...exact, code: "private-critic-binding-unavailable" };
  }
  for (const id of ids) {
    try {
      // N22: the acceptance is read from the private record of THIS lifecycle receipt's Critic receipt.
      const digest = lifecycleReceiptDigest(directory, id);
      const residualDeps = digest === null ? null : (loadResidualAcceptanceDeps({ gitCommonDir, projectDir: repoRoot,
        criticReceiptSha256: digest, ...(residualAuthorizeFn === undefined ? {} : { authorizeFn: residualAuthorizeFn }) })
        // C72 W2-E (D-B8): a round without a record of its own may be covered by an earlier acceptance along the finding lineage.
        ?? (lifecycleReceiptPacketId(directory, id) === null ? null : loadResidualAcceptanceDepsForPacket({ gitCommonDir, projectDir: repoRoot, criticPacketId: lifecycleReceiptPacketId(directory, id),
          ...(residualAuthorizeFn === undefined ? {} : { authorizeFn: residualAuthorizeFn }) })));
      const lifecycle = residualDeps === null ? readLifecycle({ repoRoot, gitCommonDir, id, candidate, evidencePath, evidence })
        : readLifecycle({ repoRoot, gitCommonDir, id, candidate, evidencePath, evidence }, residualDeps);
      // AC-108: a Critic review carried across later commits names the original reviewed commit and the passed-over commits (readback).
      const proof = lifecycle?.receipt?.carryForward?.proof;
      return { ...exact, currentCheckoutOk: true, privateLifecycleBound: true,
        receiptId: id, code: "critic-bound-verify-valid",
        ...(proof ? { carriedForward: { reviewedCommit: proof.reviewedCandidate?.commit ?? null,
          passedOverCommits: [...(proof.evidenceOnlyCommits ?? [])], route: proof.route ?? "registered-evidence-only" } } : {}) };
    } catch { /* Other candidates and invalid private records are not admission. */ }
  }
  return { ...exact, code: "private-critic-binding-unavailable" };
}
