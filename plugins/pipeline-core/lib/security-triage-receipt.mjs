// SPDX-License-Identifier: SUL-1.0
// C68 D6 (A14/X7): the triage receipt of a medium semgrep finding of the DOM-injection-sink class.
//
// Such a finding stays BELOW the block threshold (`security.block_on`, default critical and high: unchanged) and used to leave no record at all. A
// receipt is an additional record, never a verdict: it names the finding (id), the decision (`accepted-with-reason` or `fixed`) and the reason text, and
// it is written only by `recordTriageReceipt` (the sanctioned writer, reached through `security-scan.mjs --record-triage`). A finding without a valid
// receipt is an open item that the close reports (security-completeness-gate.mjs `securityTriageOpenItems`). The file is the project's own record
// under project/, not evidence the scan overwrites; the reader accepts only the closed shape this writer produces.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const SECURITY_TRIAGE_RECEIPTS_PATH = "project/security-triage-receipts.json";
export const SECURITY_TRIAGE_RECEIPT_SCHEMA = "pipeline.security-triage-receipts.v1";
export const TRIAGE_DECISIONS = Object.freeze(["accepted-with-reason", "fixed"]);
/** The rule ids (shipped semgrep rules, `shippedRuleId` form) whose MEDIUM findings need a receipt. */
export const TRIAGE_REQUIRED_RULES = Object.freeze(["pipeline-default-dom-injection-sink"]);
const EVIDENCE_PATH = "evidence/security-latest.json";
const ID_RE = /^sf-[0-9a-f]{16}$/u;
const MAX_REASON = 2000;

class TriageError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

/** A stable id of one finding: its tool, rule, root-relative path and line (the evidence carries no id of its own). */
export function securityFindingId(finding) {
  const parts = [finding?.tool, finding?.rule, String(finding?.path ?? "").replaceAll("\\", "/"), finding?.line ?? ""].map(String);
  return `sf-${createHash("sha256").update(parts.join("\0")).digest("hex").slice(0, 16)}`;
}

/** The findings of `findings` that need a receipt: a medium semgrep finding of a TRIAGE_REQUIRED_RULES rule. */
export function triageRequiredFindings(findings) {
  return (Array.isArray(findings) ? findings : []).filter((finding) => finding?.tool === "semgrep" && finding?.severity === "medium" && TRIAGE_REQUIRED_RULES.includes(finding?.rule));
}

function evidenceFindings(root) {
  try {
    const findings = JSON.parse(readFileSync(join(root, EVIDENCE_PATH), "utf8"))?.findings;
    return Array.isArray(findings) ? findings : [];
  } catch { return []; }
}

const validReceipt = (entry) => entry !== null && typeof entry === "object" && ID_RE.test(entry.findingId ?? "") && TRIAGE_DECISIONS.includes(entry.decision)
  && typeof entry.reason === "string" && entry.reason.trim() !== "" && entry.reason.length <= MAX_REASON;

/** The valid receipts of the project; anything outside the closed shape (unreadable, another schema, a bad entry) is dropped and counted in `dropped`. */
export function readTriageReceipts(root) {
  let document = null;
  try { document = JSON.parse(readFileSync(join(root, SECURITY_TRIAGE_RECEIPTS_PATH), "utf8")); } catch { return { receipts: [], dropped: 0 }; }
  if (document?.schema !== SECURITY_TRIAGE_RECEIPT_SCHEMA || !Array.isArray(document.receipts)) return { receipts: [], dropped: 0 };
  const receipts = document.receipts.filter(validReceipt);
  return { receipts, dropped: document.receipts.length - receipts.length };
}

/** The findings that need a receipt and have none. */
export function untriagedFindings(root) {
  const triaged = new Set(readTriageReceipts(root).receipts.map((entry) => entry.findingId));
  return triageRequiredFindings(evidenceFindings(root)).map((finding) => ({ id: securityFindingId(finding), rule: finding.rule, path: finding.path ?? null, line: finding.line ?? null })).filter((entry) => !triaged.has(entry.id));
}

/**
 * The sanctioned writer. Refuses (typed, nothing written) an unknown decision, an empty or oversized reason, a malformed id, or an id that is not
 * a finding of the current scan evidence that needs a receipt. Appends to the project's receipt file by an atomic replace.
 */
export function recordTriageReceipt({ root, findingId, decision, reason, now = new Date() }) {
  if (!TRIAGE_DECISIONS.includes(decision)) throw new TriageError("TRIAGE-DECISION", `The decision must be one of ${TRIAGE_DECISIONS.join(" or ")}, got: ${String(decision)}.`);
  if (typeof reason !== "string" || reason.trim() === "" || reason.length > MAX_REASON) throw new TriageError("TRIAGE-REASON", `The reason text must be 1 to ${MAX_REASON} characters and not blank.`);
  if (!ID_RE.test(findingId ?? "")) throw new TriageError("TRIAGE-FINDING-ID", "The finding id must look like sf-<16 hex digits>, as printed by the open item.");
  const known = triageRequiredFindings(evidenceFindings(root)).map(securityFindingId);
  if (!known.includes(findingId)) throw new TriageError("TRIAGE-UNKNOWN-FINDING", `${findingId} is not a finding of ${EVIDENCE_PATH} that needs a receipt (${known.length === 0 ? "none does" : `known: ${known.join(", ")}`}).`);
  const receipt = { findingId, decision, reason: reason.trim(), recordedAt: now.toISOString() };
  const path = join(root, SECURITY_TRIAGE_RECEIPTS_PATH);
  mkdirSync(dirname(path), { recursive: true });
  const document = { schema: SECURITY_TRIAGE_RECEIPT_SCHEMA, receipts: [...readTriageReceipts(root).receipts, receipt] };
  const staged = `${path}.pending`;
  writeFileSync(staged, `${JSON.stringify(document, null, 2)}\n`);
  renameSync(staged, path);
  return receipt;
}
