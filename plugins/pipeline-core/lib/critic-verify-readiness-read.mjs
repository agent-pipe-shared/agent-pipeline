// SPDX-License-Identifier: SUL-1.0
/**
 * Read half of lib/critic-verify-readiness.mjs (D216 option A, D219): the residual-acceptance record reader and dependency loader,
 * with no filesystem-write API. The old module imports and re-exports these symbols.
 */
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { authorizeRecordedResidualAcceptanceByMode, residualReasonClassRefusal } from "./critical-action-authorization-read.mjs";
import { canonicalJson, readConsumedCandidateReceipt, readConsumedCandidateResult, sha256 } from "./critic-packet-preflight-read.mjs";

export const OID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
const SHA = /^[a-f0-9]{64}$/u;
const PACKET = /^[a-f0-9]{32}$/u;

export const RESIDUAL_ACCEPTANCE_PRIVATE_SCHEMA = "pipeline.critic-residual-acceptance-record.v1";

// N22: a PO acceptance of residual minor findings is a PRIVATE record, bound to the consumed Critic receipt's
// own candidate and kept under the git common directory next to the Critic packets. The tracked project state
// file is never written, so the checkout stays clean and the acceptance survives an evidence-only commit.
export function residualAcceptanceRecordPath(gitCommonDir, criticReceiptSha256) {
  if (typeof gitCommonDir !== "string" || gitCommonDir.length === 0 || !SHA.test(criticReceiptSha256 ?? "")) {
    throw new Error("RESIDUAL-RECORD-INPUT");
  }
  return join(resolve(gitCommonDir), "agent-pipeline", "critic-residual-acceptance", `${criticReceiptSha256}.json`);
}

/**
 * The one loader: the lifecycle deps `{ residualAcceptance, verifyResidualAcceptanceFn }` for a Critic receipt
 * digest, or null when no private record exists (the passing-receipt path is then unchanged). The verifier
 * re-checks the record in the configured approval mode through a state-shaped object, so the authorizers in
 * critical-action-authorization.mjs stay as they are.
 */
export function loadResidualAcceptanceDeps({ gitCommonDir, projectDir = null, criticReceiptSha256,
  authorizeFn = authorizeRecordedResidualAcceptanceByMode, now = () => new Date().toISOString() } = {}) {
  try {
    const stored = JSON.parse(readFileSync(residualAcceptanceRecordPath(gitCommonDir, criticReceiptSha256), "utf8"));
    const record = stored?.record;
    if (stored?.schema !== RESIDUAL_ACCEPTANCE_PRIVATE_SCHEMA || record === null || typeof record !== "object"
      || record.criticReceiptSha256 !== criticReceiptSha256 || !OID.test(record.forCommit ?? "") || !OID.test(record.forTree ?? "")
      || !Array.isArray(record.findings)) return null;
    let projectState = {};
    if (typeof projectDir === "string" && projectDir.length > 0) {
      for (const rel of [join("project", "pipeline-state.json"), join(".claude", "pipeline-state.json")]) {
        try { projectState = JSON.parse(readFileSync(join(projectDir, rel), "utf8")); break; } catch { /* try next tier */ }
      }
    }
    const state = { ...projectState, residualAcceptance: { lastAccepted: record },
      criticalProofConsumption: stored.consumption === null || stored.consumption === undefined ? [] : [stored.consumption] };
    return {
      // D227: the reason class travels only when the private record carries it (a minor-only record yields the exact old shape).
      residualAcceptance: { candidate: { commit: record.forCommit, tree: record.forTree },
        criticReceiptSha256: record.criticReceiptSha256, findings: record.findings,
        ...(record.reasonClass === undefined ? {} : { reasonClass: record.reasonClass }) },
      verifyResidualAcceptanceFn: ({ candidate: bound, criticReceiptSha256: bondSha, findings, reasonClass }) =>
        authorizeFn({ projectDir, state, candidate: bound, criticReceiptSha256: bondSha, findings, now: now(),
          ...(reasonClass === undefined ? {} : { reasonClass }) }),
    };
  } catch { return null; }
}

/**
 * The same loader keyed by consumed Critic packet id (the digest is that of the packet's consumed receipt). C72 W2-E (D-B8): when this round has no acceptance of its own, an earlier round's acceptance that
 * still verifies and names every open finding of this round, with every cited code region unchanged, is carried along the finding lineage (`loadCarriedResidualAcceptanceDeps`); otherwise null, and the PO is asked.
 */
export function loadResidualAcceptanceDepsForPacket({ gitCommonDir, projectDir = null, criticPacketId,
  readConsumedCandidateReceiptFn = readConsumedCandidateReceipt, authorizeFn, now, readOpenFindingsFn, blobFn } = {}) {
  try {
    if (typeof gitCommonDir !== "string" || !PACKET.test(criticPacketId ?? "")) return null;
    const { receipt } = readConsumedCandidateReceiptFn({
      controlRoot: join(resolve(gitCommonDir), "agent-pipeline", "critic-packets"), packetId: criticPacketId });
    return loadResidualAcceptanceDeps({ gitCommonDir, projectDir, criticReceiptSha256: sha256(canonicalJson(receipt)),
      ...(authorizeFn === undefined ? {} : { authorizeFn }), ...(now === undefined ? {} : { now }) })
      ?? loadCarriedResidualAcceptanceDeps({ gitCommonDir, projectDir, criticPacketId, receipt, authorizeFn, now, readOpenFindingsFn, blobFn });
  } catch { return null; }
}

const RECORD_FILE = /^[a-f0-9]{64}\.json$/u;
const MAX_RECORDS_READ = 512;
const byFindingId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * C72 W2-E (D-B8): the git blob of `path` in `tree`, the digest of the code region a finding points at; null when it cannot be read (fail closed: no region, no carry).
 * A path is judged as a plain relative path inside the tree: no dot segment, no option-looking start.
 */
export function regionBlobAt(projectDir, tree, path) {
  if (typeof projectDir !== "string" || projectDir === "" || !OID.test(tree ?? "") || typeof path !== "string" || path === "" || path.includes("\0")
    || path.startsWith("-") || path.startsWith("/") || path.split("/").some((part) => part === "" || part === "." || part === "..")) return null;
  // C72 W6-RC2: stdin is closed (`ignore`) without importing lib/sync-process.mjs, whose closure holds filesystem-write APIs (this module has none, see the header); a native git needs no output files.
  const run = spawnSync("git", ["-C", projectDir, "rev-parse", "--verify", "--quiet", `${tree}:${path}`], { encoding: "utf8", shell: false, stdio: ["ignore", "pipe", "pipe"], timeout: 10_000 });
  const blob = run.status === 0 ? String(run.stdout).trim() : "";
  return OID.test(blob) ? blob : null;
}

/**
 * C72 W2-E (D-B8): an accepted residual is bound to the finding lineage, not to one packet. The lineage identity of a finding is the digest of the raw finding the acceptance already names (the id in its signed finding
 * list); its region is the blob of the path the finding cites, in the tree the PO accepted and in this round's tree. This round is covered by an EARLIER acceptance when
 *   - every open finding of this round is an accepted finding of that record, at the same severity (an extra finding is new: asked again);
 *   - every cited region is unchanged between the accepted tree and this round's tree (a changed region is asked again; an unreadable one too);
 *   - a major is covered only when the record carries the reason class that accepts a major (never a blocker);
 *   - and the ORIGINAL record still verifies, with its ORIGINAL candidate, receipt, findings and class: the signed bytes are untouched, so an expired original carries nothing.
 * The returned deps present the carried acceptance in this round's terms (its candidate, receipt digest and findings) for the admission's own comparison, and verify the original on demand.
 */
export function loadCarriedResidualAcceptanceDeps({ gitCommonDir, projectDir = null, criticPacketId, receipt, authorizeFn, now,
  readOpenFindingsFn, blobFn = regionBlobAt } = {}) {
  try {
    if (typeof projectDir !== "string" || projectDir === "" || typeof gitCommonDir !== "string" || !PACKET.test(criticPacketId ?? "")) return null;
    const controlRoot = join(resolve(gitCommonDir), "agent-pipeline", "critic-packets");
    const open = (readOpenFindingsFn ?? (({ controlRoot: root, packetId }) => readConsumedCandidateResult({ controlRoot: root, packetId }).result.verdict.findings))({ controlRoot, packetId: criticPacketId });
    if (!Array.isArray(open) || open.length === 0 || !OID.test(receipt?.candidate?.commit ?? "") || !OID.test(receipt?.candidate?.tree ?? "")
      || !open.every((finding) => finding !== null && typeof finding === "object" && (finding.severity === "minor" || finding.severity === "major") && typeof finding.path === "string")) return null;
    const expected = open.map((finding) => ({ id: sha256(canonicalJson(finding)), severity: finding.severity })).sort(byFindingId);
    const directory = join(resolve(gitCommonDir), "agent-pipeline", "critic-residual-acceptance");
    for (const name of readdirSync(directory).filter((entry) => RECORD_FILE.test(entry)).slice(0, MAX_RECORDS_READ)) {
      let record;
      try { record = JSON.parse(readFileSync(join(directory, name), "utf8"))?.record; } catch { continue; }
      if (record === null || typeof record !== "object" || record.criticReceiptSha256 !== name.slice(0, -5) || !OID.test(record.forCommit ?? "") || !OID.test(record.forTree ?? "") || !Array.isArray(record.findings)) continue;
      const accepted = new Map(record.findings.map((row) => [row?.id, row?.severity]));
      if (!expected.every((row) => accepted.get(row.id) === row.severity)) continue;
      if (residualReasonClassRefusal(open, record.reasonClass) !== null) continue;
      if (!open.every((finding) => { const was = blobFn(projectDir, record.forTree, finding.path); return was !== null && was === blobFn(projectDir, receipt.candidate.tree, finding.path); })) continue;
      const original = loadResidualAcceptanceDeps({ gitCommonDir, projectDir, criticReceiptSha256: record.criticReceiptSha256,
        ...(authorizeFn === undefined ? {} : { authorizeFn }), ...(now === undefined ? {} : { now }) });
      if (original === null) continue;
      return {
        residualAcceptance: { candidate: { commit: receipt.candidate.commit, tree: receipt.candidate.tree }, criticReceiptSha256: sha256(canonicalJson(receipt)), findings: expected,
          ...(record.reasonClass === undefined ? {} : { reasonClass: record.reasonClass }), carriedFrom: record.criticReceiptSha256 },
        // The signature is checked for what it signed, never for this round's candidate or receipt.
        verifyResidualAcceptanceFn: () => original.verifyResidualAcceptanceFn({ candidate: original.residualAcceptance.candidate, criticReceiptSha256: original.residualAcceptance.criticReceiptSha256,
          findings: original.residualAcceptance.findings, ...(original.residualAcceptance.reasonClass === undefined ? {} : { reasonClass: original.residualAcceptance.reasonClass }) }),
      };
    }
    return null;
  } catch { return null; }
}

