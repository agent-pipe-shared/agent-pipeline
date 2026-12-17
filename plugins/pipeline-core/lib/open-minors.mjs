// SPDX-License-Identifier: SUL-1.0
/**
 * open-minors.mjs -- where minor Critic findings that a round or a close leaves open are written down (CGR-22, candidate 22).
 *
 * Measured places: the Critic lineage record carries only digests of a finding (no text), the PO residual acceptance is private
 * (git common directory, never readable from a fresh clone), and a project without a backlog has no other tracked list. The one
 * place every project has, tracked and human-readable, is its handover (`project/pipeline.json` `handover`, default
 * `docs/state.md`). The minors go into one managed block under "## Open minor findings" there. No new store, no new gate.
 *
 * Accepted minors stay listed (status `accepted`), so they remain readable after the close; an accepted entry is never turned back
 * to open. Pure text functions first, then two thin file wrappers. Platform neutral: the file's own line ending is kept (LF or
 * CRLF), paths are repository-relative with `/`.
 *
 * Wiring (done by the close, not here): a Critic round or the close calls `recordOpenMinors` with the minors of the consumed
 * verdict; the close summary prints `openMinorsCloseLine(...)` (its value comes from `summarizeOpenMinors`).
 */
import { lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, isAbsolute, join } from "node:path";

export const OPEN_MINORS_HEADING = "## Open minor findings";
export const OPEN_MINORS_BEGIN = "<!-- open-minors:begin -->";
export const OPEN_MINORS_END = "<!-- open-minors:end -->";
const MAX_SUMMARY = 240;
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
const ENTRY_LINE = /^- \[(open|accepted)(?: by ([^\],]{1,80}), ([0-9T:.Z-]{10,32}))?\] (\S+) \(([^)]*)\): (.*)$/u;

const oneLine = (value, max = MAX_SUMMARY) => {
  const clean = String(value ?? "").replace(/<!--|-->/gu, "").replace(/\s+/gu, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, Math.max(1, max - 3));
  const space = cut.lastIndexOf(" ");
  return `${(space >= Math.floor(max * 0.5) ? cut.slice(0, space) : cut).trimEnd()}...`;
};

/** The minor findings of one consumed verdict as entries. Ids follow `projectConsumedCriticFindings` (`CRF-<packet>-<index + 1>`). */
export function minorsFromVerdictFindings({ featureId, packetId, findings }) {
  if (!Array.isArray(findings) || !ID.test(packetId ?? "")) throw new TypeError("OPEN-MINORS-INPUT");
  return findings.flatMap((finding, index) => finding?.severity === "minor"
    ? [{
        id: `CRF-${packetId}-${index + 1}`, status: "open", scope: oneLine(`feature ${featureId ?? "unknown"}`),
        summary: oneLine(finding.gap || finding.risk || "(no text)"),
        ...(finding.gap || finding.risk ? { detail: oneLine(finding.gap || finding.risk, 2000) } : {}),
        ...(typeof finding.risk === "string" && finding.risk.trim() ? { risk: oneLine(finding.risk, 600) } : {}),
        ...(typeof finding.evidence === "string" && finding.evidence.trim() ? { evidence: oneLine(finding.evidence, 400) } : {}),
        ...(typeof finding.spec_ref === "string" && finding.spec_ref.trim() ? { specRef: oneLine(finding.spec_ref, 200) } : {}),
      }]
    : []);
}

/**
 * C67-TD T29: the pending manual checks a close was given (`--open-checks`) as open entries, so they survive the close as tracked items and not only as a line.
 * The id is `OCHK-<feature>-<first 8 hex of the sha256 of the whitespace-normalised text>`: stable across reruns, one entry per distinct text.
 */
export function minorsFromOpenChecks({ featureId, checks }) {
  const slug = String(featureId ?? "unknown").toLowerCase().replace(/[^a-z0-9]+/gu, "-").replace(/^-|-$/gu, "").slice(0, 60) || "unknown";
  const seen = new Map();
  for (const check of Array.isArray(checks) ? checks : []) {
    const text = String(check ?? "").replace(/\s+/gu, " ").trim();
    if (text === "") continue;
    const id = `OCHK-${slug}-${createHash("sha256").update(text).digest("hex").slice(0, 8)}`;
    if (!seen.has(id)) seen.set(id, { id, status: "open", scope: oneLine(`feature ${featureId ?? "unknown"} open check`), summary: oneLine(text) });
  }
  return [...seen.values()];
}

function evidencePathOf(entry) {
  const raw = typeof entry?.evidence === "string" ? entry.evidence.trim() : "";
  if (raw === "") return null;
  const normalized = raw.replace(/\\/gu, "/");
  const token = normalized.split(/[\s,;()]+/u)[0] ?? "";
  const stripped = token.replace(/^`+|`+$/gu, "").replace(/:[0-9]+(?:-[0-9]+)?$/u, "").replace(/^\.\//u, "");
  return stripped.includes("/") || /\.[A-Za-z0-9]{1,8}$/u.test(stripped) ? stripped : null;
}

/**
 * C73 G3 (AG3) + C116 P0-3: the finding ids a REVIEWED round of the retained Critic course (oldest first; verdict `no-findings` or `findings`) marked `fixed`.
 * On a passing DELTA round (`request.mode === "delta"` with `diff.changedPaths`), only minors whose cited evidence path was actually touched in that delta round
 * (or minors with no file citation) are reconciled as fixed; untouched minors from earlier rounds remain open so they are never silently lost across rounds.
 */
export function resolvedMinorIdsOf(history, entries = null) {
  const ids = new Set();
  const entryById = Array.isArray(entries) ? new Map(entries.map((entry) => [entry?.id, entry])) : null;
  for (const record of Array.isArray(history) ? history : []) {
    if (!["no-findings", "findings"].includes(record?.verdict?.status) || !Array.isArray(record?.findings)) continue;
    const isDelta = record?.request?.mode === "delta" && Array.isArray(record?.diff?.changedPaths);
    const deltaPaths = isDelta ? new Set(record.diff.changedPaths.map((p) => String(p).replace(/\\/gu, "/").replace(/^\.\//u, ""))) : null;
    for (const finding of record.findings) {
      if (finding?.status !== "fixed" || typeof finding.id !== "string") continue;
      if (isDelta && entryById !== null) {
        const entry = entryById.get(finding.id);
        const cited = evidencePathOf(entry);
        if (cited !== null && !deltaPaths.has(cited)) continue;
      }
      ids.add(finding.id);
    }
  }
  return ids;
}
/** Splits entries into those a passing later round resolved and the ones still open; an entry no passing round resolved is never dropped. */
export function reconcileMinors(entries, resolvedIds) {
  const resolved = entries.filter((entry) => resolvedIds.has(entry.id));
  return { open: entries.filter((entry) => !resolvedIds.has(entry.id)), resolved };
}

function parseBlock(text) {
  const begin = text.indexOf(OPEN_MINORS_BEGIN);
  const end = begin < 0 ? -1 : text.indexOf(OPEN_MINORS_END, begin);
  if (begin < 0 || end < 0) return { begin: -1, end: -1, entries: [] };
  const entries = [];
  for (const line of text.slice(begin + OPEN_MINORS_BEGIN.length, end).split(/\r?\n/u)) {
    const match = ENTRY_LINE.exec(line);
    if (match) entries.push({ id: match[4], status: match[1], ...(match[2] === undefined ? {} : { acceptedBy: match[2], acceptedAt: match[3] }), scope: match[5], summary: match[6] });
  }
  return { begin, end: end + OPEN_MINORS_END.length, entries };
}

/** Counts and entries of the managed block in a handover text; zero everything when the block does not exist. */
export function readOpenMinors(text) {
  const { entries } = parseBlock(String(text ?? ""));
  return { open: entries.filter((entry) => entry.status === "open").length, accepted: entries.filter((entry) => entry.status === "accepted").length, entries };
}

const entryLine = (entry) => `- [${entry.status}${entry.status === "accepted" ? ` by ${oneLine(entry.acceptedBy ?? "PO").replace(/[\],]/gu, " ")}, ${entry.acceptedAt}` : ""}] ${entry.id} (${oneLine(entry.scope).replace(/[()]/gu, " ")}): ${oneLine(entry.summary)}`;

/**
 * The handover text with `entries` merged into the managed block (by id; an accepted entry is never reopened), the block created
 * at the end of the text when it does not exist yet. A second call with the same entries returns the same text.
 */
export function upsertOpenMinors(handoverText, entries) {
  const text = String(handoverText ?? "");
  if (!Array.isArray(entries) || entries.some((entry) => !ID.test(entry?.id ?? "") || !["open", "accepted"].includes(entry?.status)
    || (entry.status === "accepted" && !/^[0-9T:.Z-]{10,32}$/u.test(entry.acceptedAt ?? "")))) throw new TypeError("OPEN-MINORS-ENTRY");
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const block = parseBlock(text);
  const merged = new Map(block.entries.map((entry) => [entry.id, entry]));
  for (const entry of entries) {
    const previous = merged.get(entry.id);
    merged.set(entry.id, previous?.status === "accepted" && entry.status === "open" ? previous : { ...previous, ...entry });
  }
  const lines = [OPEN_MINORS_BEGIN, "Managed list: minor Critic findings a round or the close left open; accepted ones stay listed. Do not edit between the markers.",
    ...[...merged.values()].map(entryLine), OPEN_MINORS_END];
  const rendered = lines.join(eol);
  if (block.begin >= 0) return text.slice(0, block.begin) + rendered + text.slice(block.end);
  const body = text.length === 0 || text.endsWith("\n") ? text : text + eol;
  return `${body}${body.length === 0 ? "" : eol}${OPEN_MINORS_HEADING}${eol}${eol}${rendered}${eol}`;
}

/** The close-summary line: how many minors are open, how many accepted, and where they are. */
export function openMinorsCloseLine({ open, accepted }, handoverPath, resolved = 0) {
  const line = open === 0 && accepted === 0
    ? "Open minor findings: none recorded."
    : `Open minor findings: ${open} open, ${accepted} accepted; listed in ${handoverPath} under "${OPEN_MINORS_HEADING.slice(3)}".`;
  return resolved > 0 ? `${line} ${resolved} resolved by a later passing Critic round, not listed.` : line; // C73 G3 (AG3): said, so a reader knows why a round's minor is absent
}

function handoverFile(root, handoverPath) {
  if (typeof handoverPath !== "string" || handoverPath === "" || isAbsolute(handoverPath) || handoverPath.includes("\\") || handoverPath.includes("\0")
    || handoverPath.split("/").some((part) => part === "" || part === "." || part === "..")) throw new TypeError("OPEN-MINORS-PATH");
  const file = join(root, ...handoverPath.split("/"));
  if (lstatSync(file).isSymbolicLink()) throw new TypeError("OPEN-MINORS-PATH");
  return file;
}

/** Read the counts from the handover file; `{open: 0, accepted: 0}` and `readable: false` when the file cannot be read. */
export function summarizeOpenMinors({ root, handoverPath }) {
  try {
    return { ...readOpenMinors(readFileSync(handoverFile(root, handoverPath), "utf8")), readable: true, handoverPath };
  } catch { return { open: 0, accepted: 0, entries: [], readable: false, handoverPath }; }
}

/**
 * C66-CM F28 (PO decision 2026-11-25): every open minor ALSO becomes one backlog item (backlog/items/<created>-open-minor-<slug>.md, the shape of
 * backlog/items/TEMPLATE.md). The directory is created when the project has none. An entry whose item already exists (any date) is skipped, so a
 * rerun adds nothing. Returns the repository-relative paths written.
 */
export function writeMinorBacklogItems({ root, entries, reportPath, created = new Date().toISOString().slice(0, 10) }) {
  if (!Array.isArray(entries) || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/u.test(created)) throw new TypeError("OPEN-MINORS-BACKLOG-INPUT");
  const dir = join(root, "backlog", "items");
  mkdirSync(dir, { recursive: true });
  const existing = readdirSync(dir);
  const written = [];
  for (const entry of entries) {
    if (!ID.test(entry?.id ?? "")) throw new TypeError("OPEN-MINORS-ENTRY");
    const slug = entry.id.toLowerCase().replace(/[^a-z0-9]+/gu, "-").replace(/^-|-$/gu, "");
    if (existing.some((name) => name.endsWith(`-open-minor-${slug}.md`))) continue;
    const name = `${created}-open-minor-${slug}.md`;
    const text0 = oneLine(entry.detail ?? entry.summary, 2000) || "(no text)";
    const report = typeof reportPath === "string" && reportPath !== "" ? reportPath : "the Critic report of the closed round";
    const isCheck = entry.id.startsWith("OCHK-"); // C67-TD T29: a pending manual check named at the close, not a Critic finding
    const artifactExtra = isCheck ? "" : [entry.evidence ? `Evidence: ${oneLine(entry.evidence, 400)}.` : "", entry.specRef ? `Spec ref: ${oneLine(entry.specRef, 200)}.` : ""].filter(Boolean).join(" ");
    const proposal = !isCheck && typeof entry.risk === "string" && entry.risk.trim() ? `Address the risk noted by the Critic: ${oneLine(entry.risk, 600)}` : "None yet.";
    // C72 W1-F1 (C35): the title is the kind and the id only; the finding's or check's own text (free text that may name a person) stays in the description.
    const title = `${isCheck ? "Pending manual check" : "Open minor Critic finding"} ${entry.id}`;
    const text = `---\nschema: pipeline.backlog-item.v1\nid: pipeline.open-minor-${slug}\ntype: defect\nowner: pipeline\nstatus: open\ncreated: ${created}\n`
      + `source: "${isCheck ? `manual check ${entry.id} still pending at the close` : `minor Critic finding ${entry.id} left open by the close; report ${report}`}"\nsprint: none\ndone_when: manual\n---\n\n# ${title}\n\n`
      + `## Description\n\n${text0}\n\n## Triggering situation\n\n${isCheck ? `Manual check ${entry.id} (${entry.scope}) was named as still pending when the close ran.` : `Minor finding ${entry.id} (${entry.scope}) of the Critic round whose report is ${report}.`} The close left it open and also listed it under "${OPEN_MINORS_HEADING.slice(3)}" in the handover.\n\n`
      + `## Affected artifact\n\n${isCheck ? "The delivered result of the closed feature." : `${artifactExtra ? `${artifactExtra} ` : ""}See the finding in ${report}.`}\n\n## Proposal\n\n${proposal}\n\n## Triage (filled in by the Elephant of the next Pipeline session)\n\n- **Decision:**\n- **Rationale:**\n- **Assignment (if accepted):**\n- **Date:**\n`;
    writeFileSync(join(dir, name), text, { encoding: "utf8", flag: "wx" });
    written.push(`backlog/items/${name}`);
  }
  return written;
}

/** Merge `entries` into the handover file (temp file, then rename in the same directory). Returns the new counts. */
export function recordOpenMinors({ root, handoverPath, entries }) {
  const file = handoverFile(root, handoverPath);
  const next = upsertOpenMinors(readFileSync(file, "utf8"), entries);
  const temp = join(dirname(file), `.open-minors-${process.pid}.tmp`);
  writeFileSync(temp, next, "utf8");
  renameSync(temp, file);
  return { ...readOpenMinors(next), readable: true, handoverPath };
}
