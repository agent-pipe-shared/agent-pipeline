// SPDX-License-Identifier: SUL-1.0
// C68 D6 (A14/X7), widened by C71 H (ADR-0093 addendum 2026-11-29): the triage receipt of a finding at medium or above that the feature introduced
// (Semgrep after its baseline pass, Trivy, osv-scanner; never gitleaks). C68 D6 required it only for the DOM-injection-sink class.
//
// Such a finding may stay BELOW the block threshold (`security.block_on`, default critical and high: unchanged) and used to leave no record at all. A
// receipt is an additional record, never a verdict (it never unblocks a blocking finding): it names the finding (id), the decision (`accepted-with-reason` or `fixed`) and the reason text, and
// it is written only by `recordTriageReceipt` (the sanctioned writer, reached through `security-scan.mjs --record-triage`). A finding without a valid
// receipt is an open item that the close reports (security-completeness-gate.mjs `securityTriageOpenItems`). The file is the project's own record
// under project/, not evidence the scan overwrites; the reader accepts only the closed shape this writer produces.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const SECURITY_TRIAGE_RECEIPTS_PATH = "project/security-triage-receipts.json";
export const SECURITY_TRIAGE_RECEIPT_SCHEMA = "pipeline.security-triage-receipts.v1";
export const TRIAGE_DECISIONS = Object.freeze(["accepted-with-reason", "fixed"]);
/** C71 H: the scanners and severities whose findings need a receipt (gitleaks still blocks and is never triaged; license-check is not in the list). */
export const TRIAGE_REQUIRED_TOOLS = Object.freeze(["semgrep", "trivy", "osv-scanner"]);
export const TRIAGE_REQUIRED_SEVERITIES = Object.freeze(["medium", "high", "critical"]);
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

/**
 * The findings of `findings` that need a receipt (C71 H, ADR-0093 addendum 2026-11-29): every finding at medium or above of the scanners whose
 * findings the verdict reads (an allow-list, so a new scanner or the license check is never silently pulled in; gitleaks never), except one that the
 * evidence's applied baseline record (`execution`, as the scan wrote it) names as existing before the feature. Both baselines list only the
 * blocking severities, so a medium finding is never judged existing and always needs its receipt.
 */
export function triageRequiredFindings(findings, execution = null) {
  const applied = (record) => (record?.status === "applied" && Array.isArray(record.existing) ? record.existing : []);
  const semgrepExisting = new Set(applied(execution?.semgrepBaseline).map((entry) => [entry?.rule, entry?.path, entry?.line].map((part) => String(part ?? "")).join("\0")));
  const trivyLeft = new Map();
  for (const entry of applied(execution?.trivyBaseline)) { const key = `${entry?.rule ?? ""}\0${entry?.path ?? ""}`; trivyLeft.set(key, (trivyLeft.get(key) ?? 0) + 1); }
  return (Array.isArray(findings) ? findings : []).filter((finding) => {
    if (!TRIAGE_REQUIRED_TOOLS.includes(finding?.tool) || !TRIAGE_REQUIRED_SEVERITIES.includes(finding?.severity)) return false;
    if (finding.tool === "semgrep") return !semgrepExisting.has([finding.rule, finding.path, finding.line].map((part) => String(part ?? "")).join("\0"));
    if (finding.tool === "trivy") {
      const key = `${finding.rule ?? ""}\0${finding.path ?? ""}`;
      const left = trivyLeft.get(key) ?? 0;
      if (left > 0) { trivyLeft.set(key, left - 1); return false; }
    }
    return true;
  });
}

function evidenceDocument(root) {
  try {
    const document = JSON.parse(readFileSync(join(root, EVIDENCE_PATH), "utf8"));
    return { findings: Array.isArray(document?.findings) ? document.findings : [], execution: document?.execution ?? null };
  } catch { return { findings: [], execution: null }; }
}

const requiredInEvidence = (root) => { const { findings, execution } = evidenceDocument(root); return triageRequiredFindings(findings, execution); };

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
  return requiredInEvidence(root).map((finding) => ({ id: securityFindingId(finding), tool: finding.tool, severity: finding.severity, rule: finding.rule, path: finding.path ?? null, line: finding.line ?? null })).filter((entry) => !triaged.has(entry.id));
}

/** The receipts of the project joined with their finding (rule, path) from the evidence, for the acceptance card; a receipt whose finding is gone keeps null rule and path. */
export function triageReceiptRows(root) {
  const byId = new Map(requiredInEvidence(root).map((finding) => [securityFindingId(finding), finding]));
  const rows = readTriageReceipts(root).receipts.map((entry) => ({ findingId: entry.findingId, rule: byId.get(entry.findingId)?.rule ?? null, path: byId.get(entry.findingId)?.path ?? null, decision: entry.decision, reason: entry.reason }));
  return rows.sort((a, b) => (a.rule === null) - (b.rule === null)); // stable: the receipts of the current scan first, so a bounded card shows them before older ones
}

/**
 * C72 W1-F1 (PO tile B30): every finding a receipt DISMISSES (`accepted-with-reason`; a `fixed` finding is no dismissal) as one line of the acceptance request's open checks, which the PO signs, so the one acceptance
 * signature covers each dismissal with its id, decision and reason. A line is at most 200 characters (the bound of an open check; a longer reason ends in "..."; the full text stays in the committed receipt file, which
 * the signed candidate tree binds), one line, whitespace-normalised. The prefix lets the close keep these lines out of the open-check backlog items.
 */
export const TRIAGE_DISMISSAL_PREFIX = "dismissed security finding";
const MAX_CHECK_LINE = 200;
export function dismissalCheckLines(root) {
  const latest = new Map(); // the file only appends, so the LAST receipt of a finding is its standing decision: a later `fixed` retires an earlier dismissal
  for (const entry of readTriageReceipts(root).receipts) latest.set(entry.findingId, entry);
  // C72 W3-CL2 (W1-F1 follow-up): a receipt whose finding left the CURRENT scan is retired, so the list (and its bound of 8) counts this close's dismissals, not every one ever recorded.
  // Without readable scan evidence nothing can be said to have left it, so nothing is retired.
  let current = null;
  try { const document = JSON.parse(readFileSync(join(root, EVIDENCE_PATH), "utf8")); if (Array.isArray(document?.findings)) current = new Set(document.findings.map(securityFindingId)); } catch { current = null; }
  const lines = [...latest.values()].filter((entry) => entry.decision === "accepted-with-reason" && (current === null || current.has(entry.findingId))).map((entry) => {
    const line = `${TRIAGE_DISMISSAL_PREFIX} ${entry.findingId} (${entry.decision}): ${entry.reason.replace(/[\u0000-\u001f\u007f\s]+/gu, " ").trim()}`;
    return line.length > MAX_CHECK_LINE ? `${line.slice(0, MAX_CHECK_LINE - 3).trimEnd()}...` : line;
  });
  return [...new Set(lines)];
}

/**
 * C73 S5a (AGY greenfield 2026-11-30): the acceptance request the PO signs lists every dismissal as one line of its open checks and holds at most this many lines besides the standing check
 * (`openChecksOf` of lib/close-acceptance-record.mjs cuts at the same number; the one-shot close's overflow stop reads this constant). The close stopped on it only AFTER eleven receipts had been recorded.
 */
export const MAX_ACCEPTED_TRIAGE_ENTRIES = 8;

/**
 * C73 S5a: the limit sentence, stated BEFORE the first receipt: null while the findings still open plus the dismissals already standing fit the limit, otherwise the count, the limit and how many findings must
 * be fixed (a finding that left the scan is no dismissal) so that at most the limit are accepted. The same text serves the scan's pending lines, the close's triage stop and the recording warning.
 */
export function triageLimitSentence(root) {
  const open = untriagedFindings(root).length;
  const standing = dismissalCheckLines(root).length;
  if (open + standing <= MAX_ACCEPTED_TRIAGE_ENTRIES) return null;
  return `${open} findings need triage; acceptance admits at most ${MAX_ACCEPTED_TRIAGE_ENTRIES} accepted-with-reason entries${standing > 0 ? ` (${standing} already recorded)` : ""}: fix at least ${open + standing - MAX_ACCEPTED_TRIAGE_ENTRIES} of them, or the acceptance cannot list every dismissal`;
}

/** C73 S5a: the sentence for a receipt that has just been recorded past the limit (null while the dismissals standing in the current scan fit): the receipt stays recorded, the acceptance cannot list it. */
export function triageLimitExceededSentence(root) {
  const standing = dismissalCheckLines(root).length;
  if (standing <= MAX_ACCEPTED_TRIAGE_ENTRIES) return null;
  return `${standing} accepted-with-reason entries are recorded, but acceptance admits at most ${MAX_ACCEPTED_TRIAGE_ENTRIES}: fix at least ${standing - MAX_ACCEPTED_TRIAGE_ENTRIES} of those findings (a finding that left the scan is no dismissal), or the close stops with ONESHOT-TRIAGE-RECEIPTS-OVERFLOW`;
}

/**
 * The sanctioned writer for one or several findings (C73 S5a: ONE decision and reason for the batch, each finding its own receipt row, written by one atomic replace). Refuses (typed, nothing written) an unknown decision,
 * an empty or oversized reason, no id, a malformed id, or an id that is not a finding of the current scan evidence that needs a receipt: one bad id refuses the whole batch and is named. Appends to the project's receipt file.
 */
export function recordTriageReceipts({ root, findingIds, decision, reason, now = new Date() }) {
  if (!TRIAGE_DECISIONS.includes(decision)) throw new TriageError("TRIAGE-DECISION", `The decision must be one of ${TRIAGE_DECISIONS.join(" or ")}, got: ${String(decision)}.`);
  if (typeof reason !== "string" || reason.trim() === "" || reason.length > MAX_REASON) throw new TriageError("TRIAGE-REASON", `The reason text must be 1 to ${MAX_REASON} characters and not blank.`);
  const ids = [...new Set(Array.isArray(findingIds) ? findingIds : [findingIds])];
  if (ids.length === 0) throw new TriageError("TRIAGE-FINDING-ID", "At least one finding id is needed, as printed by the open item.");
  for (const findingId of ids) if (!ID_RE.test(findingId ?? "")) throw new TriageError("TRIAGE-FINDING-ID", `The finding id must look like sf-<16 hex digits>, as printed by the open item (got: ${String(findingId).slice(0, 40)}).`);
  const known = requiredInEvidence(root).map(securityFindingId);
  for (const findingId of ids) if (!known.includes(findingId)) throw new TriageError("TRIAGE-UNKNOWN-FINDING", `${findingId} is not a finding of ${EVIDENCE_PATH} that needs a receipt (${known.length === 0 ? "none does" : `known: ${known.join(", ")}`}); nothing was recorded.`);
  const receipts = ids.map((findingId) => ({ findingId, decision, reason: reason.trim(), recordedAt: now.toISOString() }));
  const path = join(root, SECURITY_TRIAGE_RECEIPTS_PATH);
  mkdirSync(dirname(path), { recursive: true });
  const document = { schema: SECURITY_TRIAGE_RECEIPT_SCHEMA, receipts: [...readTriageReceipts(root).receipts, ...receipts] };
  const staged = `${path}.pending`;
  writeFileSync(staged, `${JSON.stringify(document, null, 2)}\n`);
  renameSync(staged, path);
  return receipts;
}

/** The sanctioned writer for one finding: the batch writer with one id (same checks, same row, same file). */
export function recordTriageReceipt({ root, findingId, decision, reason, now = new Date() }) {
  return recordTriageReceipts({ root, findingIds: [findingId], decision, reason, now })[0];
}
