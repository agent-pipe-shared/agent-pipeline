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

/**
 * C73 G10a (dismissal lifetime): a dismissal (`accepted-with-reason`) is not forever. The writer gives it `expiresAt` = the recording time plus this many days, and once that instant has passed the dismissal no
 * longer closes its finding: the finding is open again (`untriagedFindings`), the dismissal line and the card row are gone, and the PO decides again. A `fixed` row has no lifetime. A row WITHOUT `expiresAt` was
 * written before the bound existed; it keeps its earlier behaviour (no expiry is invented from `recordedAt`, so no old receipt turns into a time bomb) and it is re-decided only by recording it again.
 * The bound is a per-row field, never a document key: the evidence-only follower check admits exactly the two keys of the closed document.
 */
export const TRIAGE_DISMISSAL_LIFETIME_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;
const isoInstant = (value) => typeof value === "string" && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const validReceipt = (entry) => entry !== null && typeof entry === "object" && ID_RE.test(entry.findingId ?? "") && TRIAGE_DECISIONS.includes(entry.decision)
  && typeof entry.reason === "string" && entry.reason.trim() !== "" && entry.reason.length <= MAX_REASON && (entry.expiresAt === undefined || isoInstant(entry.expiresAt));
/** True for a dismissal whose lifetime bound has passed at `now`; a fixed row and a row without a bound never are. */
const dismissalExpired = (entry, now) => entry.decision === "accepted-with-reason" && typeof entry.expiresAt === "string" && Date.parse(entry.expiresAt) <= now.getTime();
/** The LATEST valid receipt of each finding: the file only appends, so the last row is the standing decision. */
const latestReceipts = (root) => { const latest = new Map(); for (const entry of readTriageReceipts(root).receipts) latest.set(entry.findingId, entry); return latest; };

/** The valid receipts of the project; anything outside the closed shape (unreadable, another schema, a bad entry) is dropped and counted in `dropped`. */
export function readTriageReceipts(root) {
  let document = null;
  try { document = JSON.parse(readFileSync(join(root, SECURITY_TRIAGE_RECEIPTS_PATH), "utf8")); } catch { return { receipts: [], dropped: 0 }; }
  if (document?.schema !== SECURITY_TRIAGE_RECEIPT_SCHEMA || !Array.isArray(document.receipts)) return { receipts: [], dropped: 0 };
  const receipts = document.receipts.filter(validReceipt);
  return { receipts, dropped: document.receipts.length - receipts.length };
}

/** The findings that need a receipt and have none, or whose latest receipt is a dismissal that has expired (C73 G10a). */
export function untriagedFindings(root, now = new Date()) {
  const triaged = new Set([...latestReceipts(root)].filter(([, entry]) => !dismissalExpired(entry, now)).map(([findingId]) => findingId));
  return requiredInEvidence(root).map((finding) => ({ id: securityFindingId(finding), tool: finding.tool, severity: finding.severity, rule: finding.rule, path: finding.path ?? null, line: finding.line ?? null })).filter((entry) => !triaged.has(entry.id));
}

/** The receipts of the project joined with their finding (rule, path) from the evidence, for the acceptance card; a receipt whose finding is gone keeps null rule and path. */
export function triageReceiptRows(root, now = new Date()) {
  const byId = new Map(requiredInEvidence(root).map((finding) => [securityFindingId(finding), finding]));
  // C73 G7d: the dismissals of one tool, rule and file are ONE row, like the acceptance text (G13): the count, rule, file, the distinct reasons and the digest of the sorted ids; a single dismissal, a fixed
  // receipt and a receipt whose finding left the scan stay their own row. Every id stays in the receipt file.
  const rows = []; const groups = new Map();
  for (const entry of readTriageReceipts(root).receipts.filter((candidate) => !dismissalExpired(candidate, now))) {
    const finding = byId.get(entry.findingId) ?? null;
    const base = { findingId: entry.findingId, rule: finding?.rule ?? null, path: finding?.path ?? null, decision: entry.decision, reason: entry.reason };
    const key = finding !== null && entry.decision === "accepted-with-reason" ? groupKeyOf(finding) : null;
    if (key === null) { rows.push(base); continue; }
    if (!groups.has(key)) { const group = { base, members: [] }; groups.set(key, group); rows.push(group); }
    groups.get(key).members.push(entry);
  }
  const flat = rows.map((item) => {
    if (item.members === undefined) return item;
    const ids = [...new Set(item.members.map((entry) => entry.findingId))].sort();
    if (ids.length === 1) return item.base;
    const reasons = [...new Set(item.members.map((entry) => oneLine(entry.reason)))].join(" | ");
    return { ...item.base, findingId: `${ids.length}x ${idsDigest(ids)}`, count: ids.length, findingIds: ids, reason: reasons };
  });
  return flat.sort((a, b) => (a.rule === null) - (b.rule === null)); // stable: the receipts of the current scan first, so a bounded card shows them before older ones
}
const idsDigest = (sortedIds) => createHash("sha256").update(sortedIds.join("\n")).digest("hex").slice(0, 12);

/**
 * C72 W1-F1 (PO tile B30): every finding a receipt DISMISSES (`accepted-with-reason`; a `fixed` finding is no dismissal) as one line of the acceptance request's open checks, which the PO signs, so the one acceptance
 * signature covers each dismissal with its id, decision and reason. A line is at most 200 characters (the bound of an open check; a longer reason ends in "..."; the full text stays in the committed receipt file, which
 * the signed candidate tree binds), one line, whitespace-normalised. The prefix lets the close keep these lines out of the open-check backlog items.
 */
export const TRIAGE_DISMISSAL_PREFIX = "dismissed security finding";
const MAX_CHECK_LINE = 200;
export function dismissalCheckLines(root, now = new Date()) {
  return [...new Set([...dismissalGroups(root, now).values()].map(groupLine))];
}

/**
 * C73 G13 (AG4, AGY greenfield 2026-11-30): eleven accepted dismissals of one rule hit the cap of 8 as eleven lines. The acceptance now lists dismissals AGGREGATED per rule and file: the cap bounds lines, never findings.
 * The standing dismissals of the current scan are grouped by tool, rule and path. A group of one finding is the single-finding line of before; a larger group is ONE line that names the count, the rule, the file, the reasons and
 * a digest of the sorted finding ids (the signed list binds the exact id set: another finding of the same rule and file is another line), with as many ids as fit the line bound. Every id stays in the committed receipt file.
 * Without readable scan evidence the rule and file are unknown, so each dismissal is its own group.
 */
function dismissalGroups(root, now) {
  const latest = latestReceipts(root); // the file only appends, so the LAST receipt of a finding is its standing decision: a later `fixed` retires an earlier dismissal; C73 G10a: an expired dismissal is no standing dismissal
  // C72 W3-CL2 (W1-F1 follow-up): a receipt whose finding left the CURRENT scan is retired, so the list (and its bound of 8) counts this close's dismissals, not every one ever recorded.
  // Without readable scan evidence nothing can be said to have left it, so nothing is retired.
  let byId = null;
  try { const document = JSON.parse(readFileSync(join(root, EVIDENCE_PATH), "utf8")); if (Array.isArray(document?.findings)) byId = new Map(document.findings.map((finding) => [securityFindingId(finding), finding])); } catch { byId = null; }
  const groups = new Map();
  for (const entry of latest.values()) {
    if (entry.decision !== "accepted-with-reason" || dismissalExpired(entry, now) || (byId !== null && !byId.has(entry.findingId))) continue;
    const finding = byId?.get(entry.findingId) ?? null;
    const key = finding === null ? entry.findingId : groupKeyOf(finding);
    if (!groups.has(key)) groups.set(key, { finding, members: [] });
    groups.get(key).members.push(entry);
  }
  return groups;
}
/** The rule-and-file key of an acceptance line (tool, rule, root-relative path). */
const groupKeyOf = (finding) => [finding?.tool, finding?.rule, String(finding?.path ?? "").replaceAll("\\", "/")].map(String).join("\0");
const oneLine = (text) => String(text).replace(/[\u0000-\u001f\u007f\s]+/gu, " ").trim();
const clipLine = (line) => (line.length > MAX_CHECK_LINE ? `${line.slice(0, MAX_CHECK_LINE - 3).trimEnd()}...` : line);
function groupLine({ finding, members }) {
  if (members.length === 1) return clipLine(`${TRIAGE_DISMISSAL_PREFIX} ${members[0].findingId} (${members[0].decision}): ${oneLine(members[0].reason)}`);
  const ids = members.map((entry) => entry.findingId).sort();
  const digest = idsDigest(ids);
  const path = oneLine(String(finding?.path ?? "an unknown file").replaceAll("\\", "/"));
  const where = path.length > 60 ? `...${path.slice(-57)}` : path;
  const head = clipLine([`${TRIAGE_DISMISSAL_PREFIX}s (${ids.length} accepted-with-reason)`, oneLine(finding?.rule ?? "unknown rule").slice(0, 60), "in", where, `[ids ${digest}]`].join(" "));
  const reasons = [...new Set(members.map((entry) => oneLine(entry.reason)))].join(" | ");
  const withReasons = clipLine(`${head}: ${reasons.length > 70 ? `${reasons.slice(0, 67).trimEnd()}...` : reasons}`);
  const room = MAX_CHECK_LINE - withReasons.length - 8;
  const fit = Math.max(0, Math.min(ids.length, Math.floor((room - 12) / 20)));
  return fit === 0 ? withReasons : clipLine(`${withReasons} (${ids.slice(0, fit).join(" ")}${fit < ids.length ? ` +${ids.length - fit} more` : ""})`);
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
export function triageLimitSentence(root, now = new Date(), otherEntries = 0) {
  // C73 G13: the limit bounds acceptance LINES, which are one per rule and file, so the open findings are counted by the group they would join or open.
  const open = untriagedFindings(root, now);
  const groups = dismissalGroups(root, now);
  const standing = [...groups.values()].reduce((sum, group) => sum + group.members.length, 0);
  // C74 W7b (c73-s5a notes:36): the other `--open-check` entries and the earlier-accepted Critic lines hold lines of the same list; the caller names their number, anything but a non-negative integer counts as none.
  const others = Number.isInteger(otherEntries) && otherEntries > 0 ? otherEntries : 0;
  const lines = new Set([...groups.keys(), ...open.map(groupKeyOf)]).size + others;
  if (lines <= MAX_ACCEPTED_TRIAGE_ENTRIES) return null;
  const shared = lines === open.length + standing + others ? "" : `; dismissals of one rule in one file share one acceptance line, so ${lines} lines would result and fixing every finding of a rule-and-file group removes its line`;
  const alongside = others > 0 ? `, besides ${others} other open check${others === 1 ? "" : "s"}` : "";
  return `${open.length} findings need triage; acceptance admits at most ${MAX_ACCEPTED_TRIAGE_ENTRIES} accepted-with-reason entries${standing > 0 ? ` (${standing} already recorded)` : ""}${alongside}: fix at least ${lines - MAX_ACCEPTED_TRIAGE_ENTRIES} of them, or the acceptance cannot list every dismissal${shared}`;
}

/** C73 S5a: the sentence for a receipt that has just been recorded past the limit (null while the dismissals standing in the current scan fit): the receipt stays recorded, the acceptance cannot list it. C73 G13: it counts aggregated lines. */
export function triageLimitExceededSentence(root, now = new Date()) {
  const groups = dismissalGroups(root, now);
  const standing = [...groups.values()].reduce((sum, group) => sum + group.members.length, 0);
  const lines = groups.size;
  if (lines <= MAX_ACCEPTED_TRIAGE_ENTRIES) return null;
  const shared = lines === standing ? "" : ` (${standing} dismissed findings make ${lines} acceptance lines, one per rule and file; fixing every finding of a rule-and-file group removes its line)`;
  return `${lines} accepted-with-reason entries are recorded, but acceptance admits at most ${MAX_ACCEPTED_TRIAGE_ENTRIES}${shared}: fix at least ${lines - MAX_ACCEPTED_TRIAGE_ENTRIES} of those findings (a finding that left the scan is no dismissal), or the close stops with ONESHOT-TRIAGE-RECEIPTS-OVERFLOW`;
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
  const expiresAt = decision === "accepted-with-reason" ? new Date(now.getTime() + TRIAGE_DISMISSAL_LIFETIME_DAYS * DAY_MS).toISOString() : null; // C73 G10a: a dismissal carries its lifetime bound
  const receipts = ids.map((findingId) => ({ findingId, decision, reason: reason.trim(), recordedAt: now.toISOString(), ...(expiresAt === null ? {} : { expiresAt }) }));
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
