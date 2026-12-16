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
import { lstatSync, mkdirSync, readFileSync, realpathSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";

export const SECURITY_TRIAGE_RECEIPTS_PATH = "project/security-triage-receipts.json";
export const SECURITY_TRIAGE_RECEIPT_SCHEMA = "pipeline.security-triage-receipts.v1";
export const TRIAGE_DECISIONS = Object.freeze(["accepted-with-reason", "fixed"]);
/** C71 H: the scanners and severities whose findings need a receipt (gitleaks still blocks and is never triaged; license-check is not in the list). */
export const TRIAGE_REQUIRED_TOOLS = Object.freeze(["semgrep", "trivy", "osv-scanner"]);
export const TRIAGE_REQUIRED_SEVERITIES = Object.freeze(["medium", "high", "critical"]);
const EVIDENCE_PATH = "evidence/security-latest.json";
const EVIDENCE_V2_PATH = "evidence/security-latest.v2.json";
const ID_RE = /^sf-[0-9a-f]{16}$/u;
const FINGERPRINT_RE = /^(?:sfc-[0-9a-f]{16})$/u;
const MAX_FINGERPRINT_FILE_BYTES = 1024 * 1024;
const MAX_REASON = 2000;

class TriageError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

/** A stable id of one finding: its tool, rule, root-relative path and line (the evidence carries no id of its own). */
export function securityFindingId(finding) {
  const parts = [finding?.tool, finding?.rule, String(finding?.path ?? "").replaceAll("\\", "/"), finding?.line ?? ""].map(String);
  return `sf-${createHash("sha256").update(parts.join("\0")).digest("hex").slice(0, 16)}`;
}

const normalizeCodeLine = (line) => line.trim().replace(/\s+/gu, " ");

/**
 * Line-shift resilient content fingerprint for one finding (`sfc-<16 hex>`), or `null` when `root`, `finding.path`, or positive integer `finding.line`
 * is missing, unreadable, out of bounds, an empty trimmed line, larger than 1 MiB, or escapes `root`. Uses normalized line text plus 1-based occurrence index.
 */
export function securityFindingContentFingerprint(root, finding) {
  if (typeof root !== "string" || root === "" || !finding || typeof finding !== "object") return null;
  if (typeof finding.path !== "string" || finding.path === "" || finding.path.includes("\0")) return null;
  if (!Number.isInteger(finding.line) || finding.line < 1) return null;
  const normPath = finding.path.replaceAll("\\", "/");
  if (isAbsolute(finding.path) || normPath.startsWith("/") || /^[A-Za-z]:/u.test(normPath)) return null;
  const resolvedRoot = resolve(root);
  const target = resolve(resolvedRoot, normPath);
  const rel = relative(resolvedRoot, target);
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) return null;
  let text;
  try {
    const stat = lstatSync(target);
    if (!stat.isFile() || stat.size > MAX_FINGERPRINT_FILE_BYTES) return null;
    const realRoot = realpathSync(resolvedRoot);
    const realTarget = realpathSync(target);
    const realRel = relative(realRoot, realTarget);
    if (realRel === "" || realRel.startsWith("..") || isAbsolute(realRel)) return null;
    text = readFileSync(realTarget, "utf8");
  } catch { return null; }
  const lines = text.split(/\r?\n/u);
  if (finding.line > lines.length) return null;
  const targetLine = normalizeCodeLine(lines[finding.line - 1]);
  if (targetLine === "") return null;
  let occurrenceIndex = 0;
  for (let index = 0; index < finding.line; index += 1) {
    if (normalizeCodeLine(lines[index]) === targetLine) occurrenceIndex += 1;
  }
  const parts = [finding?.tool, finding?.rule, normPath, targetLine, occurrenceIndex].map(String);
  return `sfc-${createHash("sha256").update(parts.join("\0")).digest("hex").slice(0, 16)}`;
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

function extractV2Findings(document) {
  if (!document || typeof document !== "object" || Array.isArray(document)) return null;
  if (Array.isArray(document.findings)) return document.findings;
  if (!Array.isArray(document.capabilities)) return null;
  const out = [];
  for (const cap of document.capabilities) {
    if (!cap || typeof cap !== "object" || !Array.isArray(cap.findings)) continue;
    const capTool = typeof cap.tool?.name === "string" ? cap.tool.name : null;
    for (const finding of cap.findings) {
      if (!finding || typeof finding !== "object") continue;
      out.push(typeof finding.tool === "string" || capTool === null ? finding : { ...finding, tool: capTool });
    }
  }
  return out;
}

function v2EvidenceFindings(root) {
  try {
    const document = JSON.parse(readFileSync(join(root, EVIDENCE_V2_PATH), "utf8"));
    return extractV2Findings(document);
  } catch { return null; }
}

function evidenceDocument(root) {
  let v1Findings = null;
  let execution = null;
  try {
    const document = JSON.parse(readFileSync(join(root, EVIDENCE_PATH), "utf8"));
    if (Array.isArray(document?.findings)) v1Findings = document.findings;
    execution = document?.execution ?? null;
  } catch { /* absent or unreadable v1 evidence */ }
  const v2Findings = v2EvidenceFindings(root);
  if (v2Findings !== null) return { findings: v2Findings, execution, hasV2Scan: true };
  return { findings: v1Findings ?? [], execution, hasV2Scan: false };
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
/**
 * C75 AB (Claude 070_15 V2; PO tile 2026-12-03): who decided a dismissal. The writer records the agent's PROPOSAL (`decidedBy: { by: "agent-proposal" }`; a row of the old shape has no decider and reads "unrecorded"). Only the PO's
 * acceptance decides: the close writes the decision beside the acceptance record, `specs/<feature>/evidence/security-triage-decisions.json` (a path the accepted-candidate follow-up rule already admits; the receipts file, a project file
 * outside it, is not touched), one entry per dismissal whose acceptance line the answered or signed open checks carry: `{ findingId, lineSha256 (the line), decidedBy: { by: "po-acceptance", basis, acceptanceSha256 } }`. A dismissal then READS as
 * decidedBy po-acceptance. The entry is only a claim: a reader counts it against an acceptance digest it verified itself (`proposedDismissalRows`), and a dismissal whose line changed since (another reason) is not covered. No second ceremony.
 */
const DIGEST_RE = /^[a-f0-9]{64}$/u;
export const DECISION_BASES = Object.freeze(["signature", "attribution"]);
export const TRIAGE_DECISIONS_SCHEMA = "pipeline.security-triage-decisions.v1";
export const triageDecisionsPath = (featureId) => `specs/${featureId}/evidence/security-triage-decisions.json`;
const exactKeys = (value, keys) => value !== null && typeof value === "object" && !Array.isArray(value) && Object.keys(value).sort().join(",") === keys;
const validDecidedBy = (value) => value === undefined || (exactKeys(value, "by") && value.by === "agent-proposal");
const validDecision = (entry) => exactKeys(entry, "decidedBy,findingId,lineSha256") && ID_RE.test(entry.findingId) && DIGEST_RE.test(entry.lineSha256) && exactKeys(entry.decidedBy, "acceptanceSha256,basis,by")
  && entry.decidedBy.by === "po-acceptance" && DECISION_BASES.includes(entry.decidedBy.basis) && DIGEST_RE.test(entry.decidedBy.acceptanceSha256);
const lineSha256 = (line) => createHash("sha256").update(String(line)).digest("hex");
const readDecisionFile = (root, featureId) => {
  try { const document = JSON.parse(readFileSync(join(root, triageDecisionsPath(featureId)), "utf8")); return document?.schema === TRIAGE_DECISIONS_SCHEMA && Array.isArray(document.decisions) ? document.decisions.filter(validDecision) : []; } catch { return []; }
};
/** The valid decisions of every feature of the project, keyed by finding id and acceptance line digest. */
function readDecisions(root) {
  const byKey = new Map(); let features = []; try { features = readdirSync(join(root, "specs")); } catch { return byKey; }
  for (const id of features) for (const entry of readDecisionFile(root, id)) byKey.set(`${entry.findingId}\0${entry.lineSha256}`, entry.decidedBy);
  return byKey;
}
const validReceipt = (entry) => entry !== null && typeof entry === "object" && ID_RE.test(entry.findingId ?? "") && TRIAGE_DECISIONS.includes(entry.decision)
  && typeof entry.reason === "string" && entry.reason.trim() !== "" && entry.reason.length <= MAX_REASON && (entry.expiresAt === undefined || isoInstant(entry.expiresAt)) && validDecidedBy(entry.decidedBy)
  && (entry.contentFingerprint === undefined || (typeof entry.contentFingerprint === "string" && FINGERPRINT_RE.test(entry.contentFingerprint)));
/** True for a dismissal whose lifetime bound has passed at `now`; a fixed row and a row without a bound never are. */
const dismissalExpired = (entry, now) => entry.decision === "accepted-with-reason" && typeof entry.expiresAt === "string" && Date.parse(entry.expiresAt) <= now.getTime();
/** The LATEST valid receipt per findingId and per contentFingerprint: the file only appends, so the last row is the standing decision. */
function latestReceiptIndex(root) {
  const byId = new Map();
  const byFingerprint = new Map();
  for (const entry of readTriageReceipts(root).receipts) {
    byId.set(entry.findingId, entry);
    if (entry.contentFingerprint) byFingerprint.set(entry.contentFingerprint, entry);
  }
  return { byId, byFingerprint };
}
/** Matches a standing non-expired receipt for `finding` by findingId first, then by contentFingerprint. */
function matchStandingReceipt(root, finding, { byId, byFingerprint }, now) {
  const id = securityFindingId(finding);
  if (byId.has(id)) {
    const entry = byId.get(id);
    return dismissalExpired(entry, now) ? null : entry;
  }
  const fingerprint = securityFindingContentFingerprint(root, finding);
  if (fingerprint === null) return null;
  const fallback = byFingerprint.get(fingerprint);
  return fallback !== undefined && !dismissalExpired(fallback, now) ? fallback : null;
}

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
  const index = latestReceiptIndex(root);
  return requiredInEvidence(root)
    .filter((finding) => matchStandingReceipt(root, finding, index, now) === null)
    .map((finding) => ({ id: securityFindingId(finding), tool: finding.tool, severity: finding.severity, rule: finding.rule, path: finding.path ?? null, line: finding.line ?? null }));
}

/** The receipts of the project joined with their finding (rule, path) from the evidence, for the acceptance card; a receipt whose finding is gone keeps null rule and path. */
export function triageReceiptRows(root, now = new Date()) {
  const { findings, execution, hasV2Scan } = evidenceDocument(root);
  const required = triageRequiredFindings(findings, execution);
  const standing = readTriageReceipts(root).receipts.filter((candidate) => !dismissalExpired(candidate, now));
  const standingIds = new Set(standing.map((entry) => entry.findingId));
  const byId = new Map(required.map((finding) => [securityFindingId(finding), finding]));
  const byFingerprint = new Map();
  for (const finding of byId.values()) {
    if (standingIds.has(securityFindingId(finding))) continue;
    const fp = securityFindingContentFingerprint(root, finding);
    if (fp !== null) byFingerprint.set(fp, finding);
  }
  // C73 G7d: the dismissals of one tool, rule and file are ONE row, like the acceptance text (G13): the count, rule, file, the distinct reasons and the digest of the sorted ids; a single dismissal, a fixed
  // receipt and a receipt whose finding left the scan stay their own row (omitted when v2 scan evidence is present so stale receipts never render as '? ?'). Every id stays in the receipt file.
  const rows = []; const groups = new Map();
  for (const entry of standing) {
    const finding = byId.get(entry.findingId) ?? (entry.contentFingerprint ? byFingerprint.get(entry.contentFingerprint) : undefined) ?? null;
    if (finding === null && hasV2Scan) continue;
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
  const index = latestReceiptIndex(root); // the file only appends, so the LAST receipt of a finding is its standing decision: a later `fixed` retires an earlier dismissal; C73 G10a: an expired dismissal is no standing dismissal
  // C72 W3-CL2 (W1-F1 follow-up): a receipt whose finding left the CURRENT scan is retired, so the list (and its bound of 8) counts this close's dismissals, not every one ever recorded.
  // Without readable scan evidence nothing can be said to have left it, so nothing is retired.
  let findings = v2EvidenceFindings(root);
  if (findings === null) {
    try { const document = JSON.parse(readFileSync(join(root, EVIDENCE_PATH), "utf8")); if (Array.isArray(document?.findings)) findings = document.findings; } catch { findings = null; }
  }
  const groups = new Map();
  if (findings === null) {
    for (const entry of index.byId.values()) {
      if (entry.decision !== "accepted-with-reason" || dismissalExpired(entry, now)) continue;
      groups.set(entry.findingId, { finding: null, members: [entry] });
    }
    return groups;
  }
  const byScanId = new Map(findings.map((finding) => [securityFindingId(finding), finding]));
  for (const finding of byScanId.values()) {
    const entry = matchStandingReceipt(root, finding, index, now);
    if (entry === null || entry.decision !== "accepted-with-reason") continue;
    const key = groupKeyOf(finding);
    if (!groups.has(key)) groups.set(key, { finding, findings: [], members: [] });
    groups.get(key).findings.push(finding);
    groups.get(key).members.push(entry);
  }
  return groups;
}
/** The rule-and-file key of an acceptance line (tool, rule, root-relative path). */
const groupKeyOf = (finding) => [finding?.tool, finding?.rule, String(finding?.path ?? "").replaceAll("\\", "/")].map(String).join("\0");
const oneLine = (text) => String(text).replace(/[\u0000-\u001f\u007f\s]+/gu, " ").trim();
const clipLine = (line) => (line.length > MAX_CHECK_LINE ? `${line.slice(0, MAX_CHECK_LINE - 3).trimEnd()}...` : line);
function groupLine({ finding, findings, members }) {
  if (members.length === 1) {
    if (finding === null) return clipLine(`${TRIAGE_DISMISSAL_PREFIX} ${members[0].findingId} (${members[0].decision}): ${oneLine(members[0].reason)}`);
    const path = oneLine(String(finding?.path ?? "an unknown file").replaceAll("\\", "/")) || "an unknown file";
    let where = path.length > 60 ? `...${path.slice(-57)}` : path;
    const lineSuffix = Number.isInteger(finding?.line) && finding.line >= 1 ? `:${finding.line}` : "";
    const rawRule = oneLine(finding?.rule ?? "unknown rule") || "unknown rule";
    let rule = rawRule.slice(0, 60);
    const reason = oneLine(members[0].reason);
    const basePrefix = `${TRIAGE_DISMISSAL_PREFIX} ${members[0].findingId} (${members[0].decision})`;
    const full = `${basePrefix} ${rule} in ${where}${lineSuffix}: ${reason}`;
    if (full.length > MAX_CHECK_LINE) {
      // C114 P1-D: preserve >= 48 chars of reason text when a long rule+path would otherwise truncate the reason down to a fragment.
      const minReason = Math.min(reason.length, 52);
      const rwBudget = MAX_CHECK_LINE - basePrefix.length - 7 - lineSuffix.length - minReason;
      if (rwBudget >= 16 && rule.length + where.length > rwBudget) {
        const ruleShort = rawRule.includes(".") ? rawRule.split(".").at(-1) : rawRule;
        if (ruleShort.length < rule.length) rule = ruleShort.slice(0, 60);
        const ruleAllow = Math.min(rule.length, Math.max(8, Math.floor(rwBudget * 0.55)));
        if (rule.length > ruleAllow) rule = `${rule.slice(0, Math.max(5, ruleAllow - 3))}...`;
        const whereAllow = Math.max(8, rwBudget - rule.length);
        if (where.length > whereAllow) where = path.length > whereAllow ? `...${path.slice(-Math.max(1, whereAllow - 3))}` : path;
      }
    }
    return clipLine(`${basePrefix} ${rule} in ${where}${lineSuffix}: ${reason}`);
  }
  const ids = members.map((entry) => entry.findingId).sort();
  const digest = idsDigest(ids);
  const path = oneLine(String(finding?.path ?? "an unknown file").replaceAll("\\", "/")) || "an unknown file";
  const lineNums = [...new Set((Array.isArray(findings) ? findings : (finding ? [finding] : [])).map((item) => item?.line).filter((line) => Number.isInteger(line) && line >= 1))].sort((a, b) => a - b);
  let linesTag = "";
  if (lineNums.length > 0) {
    const tokens = [];
    for (let i = 0; i < lineNums.length; i += 1) {
      const next = `L${lineNums[i]}`;
      const candidate = [...tokens, next].join(",");
      if (tokens.length > 0 && candidate.length > 32) { tokens.push(`+${lineNums.length - i}`); break; }
      tokens.push(next);
    }
    linesTag = `:${tokens.join(",")}`;
  }
  const prefix = `${TRIAGE_DISMISSAL_PREFIX}s (${ids.length} accepted-with-reason)`;
  const suffix = `[ids ${digest}]`;
  const midBudget = MAX_CHECK_LINE - prefix.length - suffix.length - 6; // spaces + " in "
  let rule = (oneLine(finding?.rule ?? "unknown rule") || "unknown rule").slice(0, 60);
  let where = path.length > 60 ? `...${path.slice(-57)}` : path;
  if (rule.length + where.length + linesTag.length > midBudget) {
    const lineAllow = Math.min(linesTag.length, Math.max(0, Math.floor(midBudget * 0.25)));
    if (linesTag.length > lineAllow) linesTag = "";
    const rwBudget = Math.max(8, midBudget - linesTag.length);
    if (rule.length + where.length > rwBudget) {
      const half = Math.max(4, Math.floor(rwBudget / 2));
      if (rule.length > half && where.length > rwBudget - half) {
        rule = rule.slice(0, half);
        const wLen = rwBudget - half;
        where = path.length > wLen ? `...${path.slice(-Math.max(1, wLen - 3))}` : path;
      } else if (where.length > rwBudget - rule.length) {
        const wLen = Math.max(4, rwBudget - rule.length);
        where = path.length > wLen ? `...${path.slice(-Math.max(1, wLen - 3))}` : path;
      } else {
        rule = rule.slice(0, Math.max(4, rwBudget - where.length));
      }
    }
  }
  const head = `${prefix} ${rule} in ${where}${linesTag} ${suffix}`;
  const reasons = [...new Set(members.map((entry) => oneLine(entry.reason)))].join(" | ");
  const tailBudget = MAX_CHECK_LINE - head.length - 2;
  const formatIds = (count, budget) => {
    if (count <= 0) return "";
    const shown = ids.slice(0, count).join(" ");
    if (count >= ids.length) return ` (${shown})`;
    const fullMore = ` (${shown} +${ids.length - count} more)`;
    if (fullMore.length <= budget) return fullMore;
    const shortMore = ` (${shown} +${ids.length - count})`;
    return shortMore.length <= budget ? shortMore : "";
  };
  const allIds = formatIds(ids.length, tailBudget);
  if (allIds.length + reasons.length <= tailBudget) return `${head}${allIds}: ${reasons}`;
  const reservedReason = reasons.length <= 60 ? Math.min(reasons.length, Math.max(0, tailBudget)) : Math.min(reasons.length, 24);
  const idBudget = Math.max(0, tailBudget - reservedReason);
  let idPart = "";
  for (let count = ids.length; count >= 1; count -= 1) {
    const candidate = formatIds(count, idBudget);
    if (candidate !== "" && candidate.length <= idBudget) { idPart = candidate; break; }
  }
  const reasonRoom = Math.max(0, tailBudget - idPart.length);
  if (reasonRoom <= 0) return clipLine(`${head}${idPart}`);
  const clippedReason = reasons.length > reasonRoom ? (reasonRoom > 3 ? `${reasons.slice(0, reasonRoom - 3).trimEnd()}...` : reasons.slice(0, reasonRoom)) : reasons;
  return clipLine(`${head}${idPart}: ${clippedReason}`);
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
  const ids = [...new Set(Array.isArray(findingIds) ? findingIds : [findingIds])];
  return recordTriageList({ root, entries: ids.map((id) => ({ id, decision, reason })), now });
}

/**
 * C75 K (R-13): the same writer over a LIST with one decision and one reason PER FINDING (`entries`: `{ id, decision, reason }`). Same receipt rows, schema, lifetime and checks as the batch form, one atomic write;
 * one bad entry (decision, reason, id, unknown finding, a repeated id) refuses the whole list, names the entry's finding, and writes nothing.
 */
export function recordTriageList({ root, entries, now = new Date() }) {
  if (!Array.isArray(entries) || entries.length === 0) throw new TriageError("TRIAGE-FINDING-ID", "At least one finding id is needed, as printed by the open item.");
  const named = (entry) => `${String(entry?.id).slice(0, 40)}: `;
  for (const entry of entries) {
    if (!TRIAGE_DECISIONS.includes(entry?.decision)) throw new TriageError("TRIAGE-DECISION", `${named(entry)}The decision must be one of ${TRIAGE_DECISIONS.join(" or ")}, got: ${String(entry?.decision)}.`);
    if (typeof entry.reason !== "string" || entry.reason.trim() === "" || entry.reason.length > MAX_REASON) throw new TriageError("TRIAGE-REASON", `${named(entry)}The reason text must be 1 to ${MAX_REASON} characters and not blank.`);
  }
  for (const entry of entries) if (!ID_RE.test(entry.id ?? "")) throw new TriageError("TRIAGE-FINDING-ID", `The finding id must look like sf-<16 hex digits>, as printed by the open item (got: ${String(entry.id).slice(0, 40)}).`);
  const seen = new Set();
  for (const { id } of entries) { if (seen.has(id)) throw new TriageError("TRIAGE-FINDING-ID", `${id} appears twice in the list; one finding takes one decision and reason per call.`); seen.add(id); }
  const required = requiredInEvidence(root);
  const byId = new Map(required.map((finding) => [securityFindingId(finding), finding]));
  for (const { id } of entries) if (!byId.has(id)) throw new TriageError("TRIAGE-UNKNOWN-FINDING", `${id} is not a finding of ${EVIDENCE_PATH} that needs a receipt (${byId.size === 0 ? "none does" : `known: ${[...byId.keys()].join(", ")}`}); nothing was recorded.`);
  const expiresAt = (decision) => (decision === "accepted-with-reason" ? new Date(now.getTime() + TRIAGE_DISMISSAL_LIFETIME_DAYS * DAY_MS).toISOString() : null); // C73 G10a: a dismissal carries its lifetime bound
  const receipts = entries.map(({ id, decision, reason }) => {
    const fingerprint = securityFindingContentFingerprint(root, byId.get(id));
    return {
      findingId: id,
      ...(fingerprint === null ? {} : { contentFingerprint: fingerprint }),
      decision,
      reason: reason.trim(),
      recordedAt: now.toISOString(),
      ...(expiresAt(decision) === null ? {} : { expiresAt: expiresAt(decision), decidedBy: { by: "agent-proposal" } }),
    };
  }); // C75 AB: a dismissal is the agent's proposal until the acceptance decides it
  appendReceipts(root, receipts);
  return receipts;
}
function appendReceipts(root, receipts) {
  const path = join(root, SECURITY_TRIAGE_RECEIPTS_PATH);
  mkdirSync(dirname(path), { recursive: true });
  const document = { schema: SECURITY_TRIAGE_RECEIPT_SCHEMA, receipts: [...readTriageReceipts(root).receipts, ...receipts] };
  const staged = `${path}.pending`;
  writeFileSync(staged, `${JSON.stringify(document, null, 2)}\n`);
  renameSync(staged, path);
}

/** The standing dismissals of the current scan, each with its finding (null without readable scan evidence) and the acceptance line of its group. */
const standingDismissals = (root, now) => [...dismissalGroups(root, now).values()].flatMap((group) => group.members.map((entry) => ({ entry, finding: group.finding, line: groupLine(group) })));
const verifiedClaim = (claim, acceptedDigests) => acceptedDigests.some((digest) => typeof digest === "string" && digest.length >= 16 && claim.acceptanceSha256.startsWith(digest));
/**
 * C75 AB: the standing dismissals the PO's acceptance has NOT decided, one row each (id, rule, file, reason, `decidedBy`: "agent-proposal", "unrecorded" for a row of the old shape, or "po-acceptance-unverified" for a claim that
 * names no acceptance digest of `acceptedDigests`, the full or 16-character digests the caller verified). A decided one (the claim matches a verified digest) is not listed. Same scope as the acceptance lines: expired and retired dismissals are none.
 */
export function proposedDismissalRows(root, options = {}) { return standingDismissalRows(root, options).filter((row) => row.decidedBy !== "po-acceptance"); }
/** Every standing dismissal as a row, decided ones included (`decidedBy` "po-acceptance" only for a claim that matches a digest of `acceptedDigests`). */
export function standingDismissalRows(root, { now = new Date(), acceptedDigests = [] } = {}) {
  const decisions = readDecisions(root);
  return standingDismissals(root, now).map(({ entry, finding, line }) => {
    const claim = decisions.get(`${entry.findingId}\0${lineSha256(line)}`) ?? null;
    return { findingId: entry.findingId, rule: finding?.rule ?? null, path: finding?.path ?? null, reason: oneLine(entry.reason),
      decidedBy: claim !== null ? (verifiedClaim(claim, acceptedDigests) ? "po-acceptance" : "po-acceptance-unverified") : (entry.decidedBy?.by ?? "unrecorded") };
  }).sort((a, b) => (a.findingId < b.findingId ? -1 : 1));
}
/** One proposed finding as the acceptance card and the open items name it: id, rule, file, reason. */
export const proposedFindingLine = (row) => `${row.findingId} (${row.rule ?? "unknown rule"} in ${row.path ?? "an unknown file"}): ${row.reason}`;
/** The open-item sentence for dismissals no acceptance decided (the close result and the push report), or null for none. They are named as open, never as accepted. */
export function undecidedDismissalSentence(rows, max = 5) {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  return `${rows.length} dismissal receipt${rows.length === 1 ? "" : "s"} of security findings ${rows.length === 1 ? "is" : "are"} not decided by a signed acceptance of the PO (an open item, not accepted): ${rows.slice(0, max).map(proposedFindingLine).join("; ")}${rows.length > max ? ` (+${rows.length - max} more)` : ""}`;
}
/**
 * C75 AB: the acceptance of `featureId` has been given (`basis` signature or attribution, `acceptanceSha256` its decision digest); every standing dismissal whose acceptance LINE is in `coveredLines` (the signed or answered open checks)
 * is decided by it: its entry is written to the feature's decision file (entries of the same finding and line are replaced; the receipts file is untouched). A dismissal the list does not carry stays what it was.
 * Returns the finding ids newly decided; nothing is written when there are none.
 */
export function recordPoAcceptance({ root, featureId, acceptanceSha256, basis, coveredLines, now = new Date() }) {
  if (!DIGEST_RE.test(acceptanceSha256 ?? "") || !DECISION_BASES.includes(basis) || typeof featureId !== "string" || !/^[a-z][a-z0-9-]{2,63}$/u.test(featureId)) throw new TriageError("TRIAGE-DECISION-INPUT", "A decision needs a feature id, the digest of the acceptance (64 hex digits) and its basis (signature or attribution).");
  const covered = new Set(Array.isArray(coveredLines) ? coveredLines : []);
  const decidedBy = { by: "po-acceptance", basis, acceptanceSha256 };
  const fresh = standingDismissals(root, now).filter(({ line }) => covered.has(line)).map(({ entry, line }) => ({ findingId: entry.findingId, lineSha256: lineSha256(line), decidedBy }));
  const kept = readDecisionFile(root, featureId); const known = new Map(kept.map((entry) => [`${entry.findingId}\0${entry.lineSha256}`, entry]));
  const changed = fresh.filter((entry) => JSON.stringify(known.get(`${entry.findingId}\0${entry.lineSha256}`)?.decidedBy) !== JSON.stringify(decidedBy));
  if (changed.length === 0) return [];
  for (const entry of fresh) known.set(`${entry.findingId}\0${entry.lineSha256}`, entry);
  const path = join(root, triageDecisionsPath(featureId)); mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify({ schema: TRIAGE_DECISIONS_SCHEMA, decisions: [...known.values()] }, null, 2)}\n`);
  return [...new Set(changed.map((entry) => entry.findingId))];
}

const BATCH_FILE_MAX_BYTES = 256 * 1024;
/**
 * C75 K (R-13): the list of `--record-triage-file`: an existing regular file (no link) under scratch/ of the project, named repo-relative with forward slashes and no `.`/`..` segment, holding a non-empty JSON array of
 * closed `{ id, decision, reason }` objects (strings; the writer's own checks judge the values). Typed refusal TRIAGE-BATCH-FILE otherwise; nothing is written by this reader.
 */
export function readTriageBatchFile(root, relativePath) {
  const refuse = (why) => new TriageError("TRIAGE-BATCH-FILE", `The triage list file ${String(relativePath).slice(0, 80)}: ${why}; nothing was recorded.`);
  const segments = typeof relativePath === "string" ? relativePath.split("/") : [];
  if (segments.length < 2 || segments[0] !== "scratch" || segments.some((part) => part === "" || part === "." || part === "..") || /[\\\0]/u.test(relativePath)) throw refuse("name an existing repo-relative file under scratch/ (forward slashes, no . or .. segment)");
  const full = join(root, ...segments);
  let text;
  try {
    const stat = lstatSync(full);
    if (!stat.isFile() || stat.size > BATCH_FILE_MAX_BYTES) throw new Error("not a regular file within the size bound");
    text = readFileSync(full, "utf8");
  } catch { throw refuse(`it is not a readable regular file of at most ${BATCH_FILE_MAX_BYTES} bytes`); }
  let list;
  try { list = JSON.parse(text); } catch { throw refuse("it is not valid JSON"); }
  if (!Array.isArray(list) || list.length === 0) throw refuse('it must be a non-empty JSON array of {"id","decision","reason"} objects');
  for (const [index, entry] of list.entries()) {
    const keys = entry !== null && typeof entry === "object" && !Array.isArray(entry) ? Object.keys(entry).sort().join(",") : "";
    if (keys !== "decision,id,reason" || ["id", "decision", "reason"].some((key) => typeof entry[key] !== "string")) throw refuse(`entry ${index + 1} must be exactly {"id","decision","reason"}, each a string`);
  }
  return list;
}

/** The sanctioned writer for one finding:the batch writer with one id (same checks, same row, same file). */
export function recordTriageReceipt({ root, findingId, decision, reason, now = new Date() }) {
  return recordTriageReceipts({ root, findingIds: [findingId], decision, reason, now })[0];
}
