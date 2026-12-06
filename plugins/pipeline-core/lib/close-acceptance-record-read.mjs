// SPDX-License-Identifier: SUL-1.0
/**
 * C70 U (T1 S2a; AC-264, PRD and Spec unchanged): the READ-ONLY half of the human acceptance record of a feature package.
 *
 * `close-acceptance-record.mjs` writes the record (a managed section of the feature's acceptance.md or of the evidence file `human-acceptance.md`); this module
 * only reads one. It holds the two section markers, the parser and the shape rules the close writes by, moved out of the writer without a change of behaviour so that
 * a kernel path (the accepted-candidate follow-up predicate) can read the record without importing a module that writes. It imports no file system, process or
 * network module; its one first-party import (`close-critic-disposition.mjs`, pure functions) is what the parser already used.
 * `close-acceptance-record.mjs` re-exports the markers and the parser, so no caller changes.
 */
import { isCriticDisposition, orderedCriticDisposition } from "./close-critic-disposition.mjs";

export const ACCEPTANCE_BEGIN = "<!-- close-acceptance:begin -->";
export const ACCEPTANCE_END = "<!-- close-acceptance:end -->";
const lines = (text) => String(text).split(/\r?\n/u);

// The signed basis of a record. A chat record has none and renders byte-identically to what the close always wrote. A signed record adds ONE top-level line before the open checks and
// states what it is in its Record type line; Candidate, Answer and the open checks list keep their old shape, so an older parseAcceptanceRecord still reads it as an acceptance.
export const BASIS_LINE = /^- Basis: signature \(key ([^\s(),]{1,80}), intent ([0-9a-f]{16}), proof ([0-9a-f]{16})\)\s*$/u;
export const CHAT_RECORD_TYPE = "- Record type: an attribution record of the human's answer in the chat, not a signature and not proof; the performed close counts as the human acceptance of this feature package.";
export const SIGNED_RECORD_TYPE = "- Record type: a signed acceptance by the PO's key; the proof and its request are kept in this feature's evidence folder; the performed close counts as the human acceptance of this feature package.";
// C68 D1: the Critic disposition the acceptance names, one line of its closed shape (absent for a full native Critic, so such a record stays byte-identical to what the close always wrote).
export const DISPOSITION_LINE = /^- Critic disposition: (\{.*\})\s*$/u;
export const VERIFIED_SCOPE_HEADING = "## Verified scope";
export const ACCEPTED_OPEN_CHECKS_HEADING = "## Accepted open checks (informational)";
export const OPEN_CHECKS_NOTE = "- Note: accepted open checks are informational-only and never a release-blocking condition.";
export const CLOSURE_STATUS_LINE = /^- Closure status: technical-close=complete; functional-acceptance=(complete|pending-manual-checks)\s*$/u;
export const PO_TEST_NOTE_LINE = /^\*\*PO manual test confirmation \(confirmed-by-po-in-chat\):\*\* (.+) \(([0-9]{4}-[0-9]{2}-[0-9]{2}T[^)]+)\)\s*$/u;
const VERIFIED_SCOPE_LINE = /^- `([^`]+)`: (.*)$/u;
const ACCEPTED_OPEN_CHECK_LINE = /^- `([^`]+)` \(owner: `([^`]*)`, targetDate: `([^`]*)`, informationalOnly: true, releaseBlocking: false\): (.*)$/u;

/** Accepted open checks are always informational-only and never release-blocking (ADR-0128 Decision 8). */
export const isReleaseBlockingOpenCheck = () => false;

/** Normalizes verifiedScope entries (`{ id, description }`). */
export function normalizeVerifiedScope(entries = []) {
  if (!Array.isArray(entries)) return [];
  return entries.filter((entry) => entry && typeof entry.id === "string" && typeof entry.description === "string")
    .map((entry) => ({ id: entry.id, description: entry.description }));
}

/** Normalizes acceptedOpenChecks entries (`{ id, description, owner, targetDate, informationalOnly: true, releaseBlocking: false }`). */
export function normalizeAcceptedOpenChecks(entries = []) {
  if (!Array.isArray(entries)) return [];
  return entries.filter((entry) => entry && typeof entry.id === "string" && typeof entry.description === "string")
    .map((entry) => ({
      id: entry.id,
      description: entry.description,
      owner: typeof entry.owner === "string" ? entry.owner : "",
      targetDate: typeof entry.targetDate === "string" ? entry.targetDate : "",
      informationalOnly: true,
      releaseBlocking: false,
    }));
}

/** Renders the optional `## Verified scope` and `## Accepted open checks (informational)` lines inside the managed block. */
export function renderStructuredAcceptanceLines({ verifiedScope = null, acceptedOpenChecks = null } = {}) {
  const scope = normalizeVerifiedScope(verifiedScope);
  const open = normalizeAcceptedOpenChecks(acceptedOpenChecks);
  const out = [];
  if (scope.length > 0) {
    out.push(VERIFIED_SCOPE_HEADING, ...scope.map((entry) => `- \`${entry.id}\`: ${entry.description}`));
  }
  if (open.length > 0) {
    out.push(
      ACCEPTED_OPEN_CHECKS_HEADING,
      ...open.map((entry) => `- \`${entry.id}\` (owner: \`${entry.owner}\`, targetDate: \`${entry.targetDate}\`, informationalOnly: true, releaseBlocking: false): ${entry.description}`),
      OPEN_CHECKS_NOTE,
    );
  }
  return out;
}

/** The record a text carries, or null. */
export function parseAcceptanceRecord(text) {
  const all = lines(text); const from = all.findIndex((line) => line.trim() === ACCEPTANCE_BEGIN); const to = all.findIndex((line, index) => index > from && line.trim() === ACCEPTANCE_END);
  if (from < 0 || to < 0) return null;
  const block = all.slice(from, to); const candidate = /^- Candidate: `([0-9a-f]{40}|[0-9a-f]{64})`\s*$/u; const answer = /^- Answer \(literal\): (".*")\s*$/u;
  const found = block.map((line) => candidate.exec(line)).find((match) => match !== null); let literal = null;
  for (const line of block) { const match = answer.exec(line); if (match !== null) { try { literal = JSON.parse(match[1]); } catch { literal = null; } } }
  if (!found || typeof literal !== "string" || literal.trim() === "") return null;
  const checksAt = block.findIndex((line) => line.trim() === "- Open checks:");
  const openChecks = [];
  if (checksAt >= 0) {
    for (let index = checksAt + 1; index < block.length; index += 1) {
      if (/^ {2}- /u.test(block[index])) openChecks.push(block[index].slice(4).trim());
      else break;
    }
  }
  // `signature` only for a well-formed Basis line inside the managed section; every other record (chat, or written by an older plugin) is an attribution record.
  const signedAt = block.map((line) => BASIS_LINE.exec(line)).find((match) => match !== null);
  let disposition = null;
  for (const line of block) { const match = DISPOSITION_LINE.exec(line); if (match !== null) { try { const value = JSON.parse(match[1]); if (isCriticDisposition(value)) disposition = value; } catch { disposition = null; } } }
  const sliceHeading = (heading) => {
    const start = block.findIndex((line) => line.trim() === heading);
    if (start < 0) return null;
    const out = [];
    for (let index = start + 1; index < block.length; index += 1) {
      const line = block[index];
      if (line.startsWith("## ") || line === CHAT_RECORD_TYPE || line === SIGNED_RECORD_TYPE || PO_TEST_NOTE_LINE.test(line)) break;
      out.push(line);
    }
    return out;
  };
  const rawScope = sliceHeading(VERIFIED_SCOPE_HEADING);
  const rawAccepted = sliceHeading(ACCEPTED_OPEN_CHECKS_HEADING);
  const verifiedScope = rawScope === null ? null : rawScope.map((line) => VERIFIED_SCOPE_LINE.exec(line)).filter(Boolean).map((m) => ({ id: m[1], description: m[2] }));
  const acceptedOpenChecks = rawAccepted === null ? null : rawAccepted.map((line) => ACCEPTED_OPEN_CHECK_LINE.exec(line)).filter(Boolean)
    .map((m) => ({ id: m[1], description: m[4], owner: m[2], targetDate: m[3], informationalOnly: true, releaseBlocking: false }));
  const closureMatch = block.map((line) => CLOSURE_STATUS_LINE.exec(line)).find((match) => match !== null) ?? null;
  const closureStatus = closureMatch === null ? null : { technicalClose: "complete", functionalAcceptance: closureMatch[1] };
  const poTestNoteMatch = block.map((line) => PO_TEST_NOTE_LINE.exec(line)).find((match) => match !== null) ?? null;
  const poTestNote = poTestNoteMatch === null ? null : { note: poTestNoteMatch[1], recordedAt: poTestNoteMatch[2] };
  return {
    candidate: found[1],
    answer: literal,
    openChecks,
    basis: signedAt ? "signature" : "attribution",
    signature: signedAt ? { keyReference: signedAt[1], intent: signedAt[2], proof: signedAt[3] } : null,
    ...(disposition === null ? {} : { criticDisposition: disposition }),
    ...(verifiedScope === null ? {} : { verifiedScope }),
    ...(acceptedOpenChecks === null ? {} : { acceptedOpenChecks }),
    ...(closureStatus === null ? {} : { closureStatus }),
    ...(poTestNote === null ? {} : { poTestNote }),
  };
}

/**
 * The text of an acceptance file with its managed section removed, in the one line ending (`\n`) and without trailing white space: what `applyAcceptanceSection` of the writer leaves
 * untouched, so two files that differ only in their record compare equal. A text without a section is returned whole (normalised the same way).
 */
export function acceptanceTextOutsideSection(text) {
  const all = lines(text); const from = all.findIndex((line) => line.trim() === ACCEPTANCE_BEGIN); const to = all.findIndex((line, index) => index > from && line.trim() === ACCEPTANCE_END);
  const outside = from >= 0 && to >= 0 ? [...all.slice(0, from), ...all.slice(to + 1)] : all;
  return outside.join("\n").replace(/\s+$/u, "");
}

/**
 * True only when the managed section of the text is, line for line, what `renderAcceptanceSection` of the writer prints for the record the section parses to (a chat record or a signed one,
 * with or without a Critic disposition). A line the close never writes, a missing or reordered line, or a Record type line that does not fit the basis makes it false.
 */
export function isCloseWrittenAcceptanceSection(text) {
  const record = parseAcceptanceRecord(text);
  if (record === null) return false;
  const all = lines(text); const from = all.findIndex((line) => line.trim() === ACCEPTANCE_BEGIN); const to = all.findIndex((line, index) => index > from && line.trim() === ACCEPTANCE_END);
  const expected = [ACCEPTANCE_BEGIN, "## Human acceptance of this feature package", "", `- Candidate: \`${record.candidate}\``, `- Answer (literal): ${JSON.stringify(record.answer)}`,
    ...(record.signature === null ? [] : [`- Basis: signature (key ${record.signature.keyReference}, intent ${record.signature.intent}, proof ${record.signature.proof})`]),
    ...(record.criticDisposition === undefined ? [] : [`- Critic disposition: ${JSON.stringify(orderedCriticDisposition(record.criticDisposition))}`]), "- Open checks:",
    ...record.openChecks.map((check) => `  - ${check}`),
    ...renderStructuredAcceptanceLines({ verifiedScope: record.verifiedScope, acceptedOpenChecks: record.acceptedOpenChecks }),
    ...(record.closureStatus === undefined ? [] : [`- Closure status: technical-close=${record.closureStatus.technicalClose}; functional-acceptance=${record.closureStatus.functionalAcceptance}`]),
    ...(record.poTestNote === undefined ? [] : [`**PO manual test confirmation (confirmed-by-po-in-chat):** ${record.poTestNote.note} (${record.poTestNote.recordedAt})`]),
    record.signature === null ? CHAT_RECORD_TYPE : SIGNED_RECORD_TYPE, ACCEPTANCE_END];
  const actual = all.slice(from, to + 1);
  return actual.length === expected.length && expected.every((line, index) => line === actual[index]);
}
