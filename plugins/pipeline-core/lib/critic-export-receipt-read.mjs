// SPDX-License-Identifier: SUL-1.0
/**
 * C70 U (T1 S2a; AC-264, PRD and Spec unchanged): the READ-ONLY receipt check of tracked Critic exports, split out of critic-course-admission-support.mjs.
 *
 * `criticExportDirectoriesBound` is the check the close commit and the export-only commit use; the accepted-candidate follow-up predicate (a kernel path) needs the same
 * check. The support module is in an import cycle with critic-course-admission.mjs and so loads modules that write; this module holds the check and exactly what it needs
 * (the Git readers, the error they throw, two small grammars), imports only node builtins and the read half of the packet preflight, and is imported by no module of that
 * cycle's writers. The support module re-exports every name below unchanged (the same bindings, so the error class keeps its identity), so no caller changes.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { canonicalJson as packetCanonicalJson } from "./critic-packet-preflight-read.mjs";

export const OID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;

// Exported for the registration writer of `supersedes` (C30I-S3): one feature id grammar, never a second copy of it.
export const FEATURE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u;

export const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

export class CriticCourseAdmissionError extends Error {
  constructor(code, detail = null) {
    super("Critic course admission is invalid.");
    this.name = "CriticCourseAdmissionError";
    this.code = code;
    // Where an evidence read failed ({ commit, path }), so a refusal can name the gap instead of only its code.
    if (detail !== null) this.detail = detail;
  }
}

export const fail = (code, detail = null) => { throw new CriticCourseAdmissionError(code, detail); };

export const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

export function gitBytes(root, args, code, detail = null) {
  try {
    return execFileSync("git", ["-C", root, ...args], {
      encoding: "buffer", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 1024 * 1024,
    });
  } catch { fail(code, detail); }
}

export function regularBlobAt(root, commit, path) {
  const row = gitBytes(root, ["ls-tree", "-z", commit, "--", path], "CCA-EVIDENCE-READ", { commit, path }).toString("utf8");
  if (!/^100644 blob [a-f0-9]{40,64}\t[^\0]+\0$/u.test(row)
    || !row.endsWith(`\t${path}\0`)) fail("CCA-EVIDENCE-MODE", { commit, path });
}

// The tracked export of one consumed session Critic review (session-critic-finalizer export): exactly these files under
// specs/<feature>/evidence/critic/<packetId>/; the index schema mirrors SESSION_CRITIC_EVIDENCE_INDEX_SCHEMA there.
export const CRITIC_EXPORT_FILES = ["index.json", "receipt.json", "report.md"];

const CRITIC_EXPORT_INDEX_SCHEMA = "pipeline.session-critic-evidence-index.v1";

/**
 * The receipt binding of added Critic export directories (`exports`: dir -> { packetId, files }), shared by the export-only commit and
 * the close commit: each directory holds exactly the three export files, its index binds the receipt and report digests, and the receipt
 * bytes are the canonical consumed receipt of that packet in this repository's private packet store. Throws on a read failure.
 */
export function criticExportDirectoriesBound(root, commit, exports, readReceipt) {
  const commonDir = gitBytes(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"], "CCA-RANGE-READ").toString("utf8").trim();
  for (const [dir, { packetId, files }] of exports) {
    if (files.length !== CRITIC_EXPORT_FILES.length || !CRITIC_EXPORT_FILES.every((name) => files.includes(name))) return false;
    const blob = (name) => { regularBlobAt(root, commit, `${dir}/${name}`); return gitBytes(root, ["show", `${commit}:${dir}/${name}`], "CCA-EVIDENCE-READ"); };
    const receiptBytes = blob("receipt.json"), report = blob("report.md"), index = JSON.parse(blob("index.json").toString("utf8"));
    const { receipt } = readReceipt({ controlRoot: join(commonDir, "agent-pipeline", "critic-packets"), packetId });
    if (!object(index) || index.schema !== CRITIC_EXPORT_INDEX_SCHEMA || index.packetId !== packetId || report.length === 0
      || index.receiptSha256 !== digest(receiptBytes) || index.reportSha256 !== digest(report)
      || !receiptBytes.equals(Buffer.from(packetCanonicalJson(receipt), "utf8")) || receipt.packetId !== packetId
      || index.candidate?.commit !== receipt.candidate?.commit || index.candidate?.tree !== receipt.candidate?.tree
      || index.reviewPass !== receipt.reviewPass || index.findingCount !== receipt.findingCount) return false;
  }
  return true;
}
