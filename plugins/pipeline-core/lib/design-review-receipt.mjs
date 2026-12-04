// SPDX-License-Identifier: SUL-1.0
/**
 * ADR-0085 U2 (decisions U and Z): the design review receipt.
 *
 * A receipt is the committed, byte-identical record of one design review round:
 * which sources (PRD, Spec, companions) were reviewed, by which reviewer, against
 * which report, and with which complete set of open findings. Round 1 is an
 * `initial` receipt; every later round is a `delta` receipt chained to the round before it
 * by path and digest. Delta rounds continue until the review passes (PO decision 2026-11-13,
 * L3, amending ADR-0085); DESIGN_REVIEW_MAX_ROUNDS is only the structural bound on the chain
 * length (bounded input), not a review policy.
 *
 * The module is pure: no filesystem, no git, no clock (the caller supplies
 * `reviewedAt` and every byte). Receipt bytes are exactly `canonical(receipt)` plus
 * one LF, and the receipt digest is the sha256 of those file bytes. Every failure is
 * a typed `{ ok: false, code }` refusal; nothing here throws on caller data.
 *
 * Import rule (kernel list stays closed; pinned by test case U2-19): this module
 * imports only node:crypto and the `canonical` function of po-approval-proof.mjs.
 *
 * Contract: specs/sprint-alfred-epic/plans/adr-0085-u1-u3-api-contract.md, section 3.
 */
import { createHash } from "node:crypto";
import { canonical } from "./po-approval-proof.mjs";

export const DESIGN_REVIEW_RECEIPT_SCHEMA = "pipeline.design-review-receipt.v1";
export const DESIGN_REVIEW_MAX_ROUNDS = 64;
/**
 * C30-6 (PO 2026-11-16): the review POLICY, one full round plus two delta rounds. `createDesignReviewReceipt` refuses a fourth round
 * (`DRR-ROUND-CAP`) and `present-plan` stops refusing an open review after this round (the PO signs the open findings knowingly,
 * the binding already carries them). It is a creation and presentation rule only: `DESIGN_REVIEW_MAX_ROUNDS` stays the parse bound,
 * so a longer chain made before this rule still parses and an approval already signed keeps verifying.
 * C66-DR (PO 2026-11-25): the course also ends after a PASS unless the PRD, the Spec or a companion changed since it
 * (`DRR-COURSE-COMPLETE`); the cap stays the ceiling.
 */
export const DESIGN_REVIEW_POLICY_ROUNDS = 3;
export const DESIGN_REVIEW_RECEIPT_MAX_BYTES = 65536;

const MAX_COMPANIONS = 64;
const MAX_FINDING_IDS = 64;
const MAX_FINDING_ID_LENGTH = 80;
const MAX_PATH_LENGTH = 240;

const SHA256 = /^[a-f0-9]{64}$/u;
const FEATURE_ID = /^[a-z][a-z0-9-]{0,63}$/u;
const RUNNER = /^[a-z][a-z0-9-]{0,63}$/u;
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:\[\]-]{0,127}$/u;
const FINDING_ID = /^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+){1,7}$/u;
const QUESTION_FINDING_ID = /^(?:DESIGN-)?QUESTION[-_]/iu;
const DRIVE_PREFIX = /^[A-Za-z]:/u;

const RECEIPT_KEYS = [
  "featureId", "kind", "openFindingIds", "previousReceiptPath", "previousReceiptSha256", "report",
  "reviewedAt", "reviewer", "round", "schema", "sources", "verdict",
];
// K128 (PO decision 2026-10-23, batch 12, row 41): one OPTIONAL, closed field. It records that the review ran on the typed
// fallback-self-dispatch route instead of the native one, so a presented plan never passes a single-review route off as an
// independent review. Names come from records that already exist: `route`/`reasonCode` (canonical fallback result) and
// `requestedRoute`/`observedIdentity` (this receipt's producer). A receipt without it is valid and byte-unchanged.
// PO decision 2026-11-09: one OPTIONAL, closed field. A delta over unchanged documents is admitted only when it withdraws findings of the
// earlier round and adds none; the ids it closed stay on the receipt, so an approver sees that nothing in the documents changed.
const WITHDRAWN_KEY = "withdrawnFindingIds";
const FALLBACK_ROUTE = "fallback-self-dispatch";
const FALLBACK_KEYS = ["observedIdentity", "reasonCode", "requestedRoute", "route"];
const FALLBACK_REASON_CODE = /^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+){1,7}$/u;
const FALLBACK_REQUESTED_ROUTE = /^[\x21-\x7e]{1,128}$/u;
// L3 part 3 (PO tiles 2026-11-13, D247): one OPTIONAL, closed field. It says where the reviewer's model came from: the host's
// own record of the review dispatch (Claude: the foreground tool result's resolved model, or the background child's
// host-written transcript), or `unobserved` on a runner without a built observation route (labelled, visibly weaker, like the
// Critic's declared-unobserved record). An observation names the digest of the returned text, which must be the digest of the
// report the receipt binds (its unpublished original when sanitized). A receipt without it is valid and byte-unchanged; the
// binding summary never carries it, so approval bytes stay as they were.
const OBSERVATION_KEY = "reviewerObservation";
const OBSERVATION_KEYS = ["assurance", "modelsUsed", "resultSha256"];
export const DESIGN_REVIEW_OBSERVED_ASSURANCES = Object.freeze(["host-observed-tool-use", "host-observed-child-transcript"]);
export const DESIGN_REVIEW_UNOBSERVED_ASSURANCE = "unobserved";
/** The runners with a built observation route (lib/design-review-observation.mjs); present-plan requires the observation only there. */
export const DESIGN_REVIEW_OBSERVATION_RUNNERS = Object.freeze(["claude"]);
const MAX_MODELS_USED = 8;

// Strict decoding: invalid UTF-8 is not a receipt. `ignoreBOM: true` keeps a leading BOM in the
// text, so a BOM-prefixed file fails JSON parsing instead of being silently normalised.
const DECODER = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const ENCODER = new TextEncoder();

// ----------------------------------------------------------------------------- primitives

const refuse = (code) => ({ ok: false, code });
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isString = (value) => typeof value === "string";
const isSha256 = (value) => isString(value) && SHA256.test(value);
const compareUnits = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const sha256Of = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** Own enumerable keys equal the expected set exactly (a closed object). */
function hasExactKeys(value, keys) {
  const own = Object.keys(value);
  return own.length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

/** Index loop on purpose: Array.prototype.every skips holes of a sparse array. */
function allOf(list, predicate) {
  for (let index = 0; index < list.length; index += 1) if (!predicate(list[index])) return false;
  return true;
}

/** SafePath (contract section 2): 1-240 chars, no surrounding whitespace, no backslash or NUL,
 * not absolute, no drive prefix, no trailing slash, no empty, dot or dot-dot segment. */
function isSafePath(path) {
  if (!isString(path) || path.length < 1 || path.length > MAX_PATH_LENGTH || path !== path.trim()) return false;
  if (path.includes("\\") || path.includes("\0")) return false;
  if (path.startsWith("/") || path.endsWith("/") || DRIVE_PREFIX.test(path)) return false;
  return path.split("/").every((segment) => segment !== "" && segment !== "." && segment !== "..");
}

function isReviewedAt(value) {
  if (!isString(value)) return false;
  try {
    return new Date(value).toISOString() === value;
  } catch {
    return false;
  }
}

/** Equality of two source sets is equality of their canonical forms. Fails closed. */
function sameSources(a, b) {
  if (!isObject(a) || !isObject(b)) return false;
  try {
    return canonical(a) === canonical(b);
  } catch {
    return false;
  }
}

// ----------------------------------------------------------------------------- shape checks

const isFeatureId = (value) => isString(value) && FEATURE_ID.test(value);
const isRef = (value) => isObject(value) && hasExactKeys(value, ["path", "sha256"]) && isString(value.path) && isSha256(value.sha256);
/** A report reference: path and published digest, plus (D64, a sanitized report) the digest of its unpublished original. */
const isReportShape = (value) => isObject(value) && isString(value.path) && isSha256(value.sha256)
  && (hasExactKeys(value, ["path", "sha256"]) || hasExactKeys(value, ["originalSha256", "path", "sha256"]));
/** The pair is well-formed when absent, or when the original digest is a digest that differs from the published one. */
const reportPairIsValid = (report) => !Object.hasOwn(report, "originalSha256") || (isSha256(report.originalSha256) && report.originalSha256 !== report.sha256);
const isReviewer = (value) => isObject(value) && hasExactKeys(value, ["model", "runner"]) && isString(value.runner) && RUNNER.test(value.runner) && isString(value.model) && MODEL.test(value.model);
const isSourcesShape = (value) => isObject(value) && hasExactKeys(value, ["companions", "prd", "spec"]) && isRef(value.prd) && isRef(value.spec) && Array.isArray(value.companions) && allOf(value.companions, isRef);
const isStringList = (value) => Array.isArray(value) && allOf(value, isString);
/** The closed fallback record: the fallback route, a reason code, the requested route and the observed identity (or `unknown`). */
export const isDesignReviewFallback = (value) => isObject(value) && hasExactKeys(value, FALLBACK_KEYS) && value.route === FALLBACK_ROUTE
  && isString(value.reasonCode) && FALLBACK_REASON_CODE.test(value.reasonCode)
  && isString(value.requestedRoute) && FALLBACK_REQUESTED_ROUTE.test(value.requestedRoute)
  && isString(value.observedIdentity) && MODEL.test(value.observedIdentity);
/** The closed observation record (D247). Observed: 1-8 distinct model ids and the returned text's digest. Unobserved: none of either. */
export const isDesignReviewObservation = (value) => {
  if (!isObject(value) || !hasExactKeys(value, OBSERVATION_KEYS) || !Array.isArray(value.modelsUsed)) return false;
  if (value.assurance === DESIGN_REVIEW_UNOBSERVED_ASSURANCE) return value.modelsUsed.length === 0 && value.resultSha256 === null;
  return DESIGN_REVIEW_OBSERVED_ASSURANCES.includes(value.assurance) && isSha256(value.resultSha256)
    && value.modelsUsed.length >= 1 && value.modelsUsed.length <= MAX_MODELS_USED
    && allOf(value.modelsUsed, (model) => isString(model) && MODEL.test(model) && model !== "unknown")
    && new Set(value.modelsUsed).size === value.modelsUsed.length;
};
/** An observation fits its receipt: the returned text is the bound report (its original when sanitized) and the recorded model is the last one used. */
const observationFitsReceipt = (observation, reviewer, report) => observation.assurance === DESIGN_REVIEW_UNOBSERVED_ASSURANCE
  || (observation.resultSha256 === (Object.hasOwn(report, "originalSha256") ? report.originalSha256 : report.sha256)
    && reviewer.model === observation.modelsUsed[observation.modelsUsed.length - 1]);
/** True when the receipt carries a host observation of its reviewer (D247); false for unobserved and for receipts without the field. */
export function isHostObservedDesignReview(receipt) {
  return isObject(receipt) && Object.hasOwn(receipt, OBSERVATION_KEY) && isDesignReviewObservation(receipt[OBSERVATION_KEY])
    && DESIGN_REVIEW_OBSERVED_ASSURANCES.includes(receipt[OBSERVATION_KEY].assurance);
}
const isPreviousInput = (value) => isObject(value) && hasExactKeys(value, ["bytes", "path"]) && isString(value.path) && value.bytes instanceof Uint8Array;

// ----------------------------------------------------------------------------- semantic checks

/** Every bound path is a SafePath, and the report is a file of its own. */
function pathsAreAcceptable(reportPath, prdPath, specPath, companionPaths, previousPath) {
  const bound = [prdPath, specPath, ...companionPaths];
  if (previousPath !== null) bound.push(previousPath);
  if (!isSafePath(reportPath) || !allOf(bound, isSafePath)) return false;
  return !bound.includes(reportPath);
}

/** Companions are strictly ascending by code unit (so unique), at most 64, and overlap neither
 * the PRD nor the Spec; the PRD and the Spec are different files. */
function sourcesAreAcceptable(prdPath, specPath, companionPaths) {
  if (prdPath === specPath || companionPaths.length > MAX_COMPANIONS) return false;
  for (let index = 0; index < companionPaths.length; index += 1) {
    const path = companionPaths[index];
    if (path === prdPath || path === specPath) return false;
    if (index > 0 && !(companionPaths[index - 1] < path)) return false;
  }
  return true;
}

/** Finding IDs are in the ID pattern, at most 80 chars, strictly ascending by code unit, at most 64. */
function findingIdsAreAcceptable(ids) {
  if (ids.length > MAX_FINDING_IDS) return false;
  for (let index = 0; index < ids.length; index += 1) {
    const id = ids[index];
    if (id.length > MAX_FINDING_ID_LENGTH || !FINDING_ID.test(id)) return false;
    if (index > 0 && !(ids[index - 1] < id)) return false;
  }
  return true;
}

/**
 * Toolbox D23: why `findingIdsAreAcceptable` refuses, in words a caller can act on (the library answers with the code alone).
 * Returns null for an acceptable list; it never decides, the predicate above does.
 */
export function describeDesignReviewFindingIdRefusal(ids) {
  if (!Array.isArray(ids) || findingIdsAreAcceptable([...ids].sort(compareUnits))) return null;
  const rule = `an id is upper-case letters and digits, starts with a letter, has 2 to 8 parts joined by "-" (for example AC-155 or DESIGN-REVIEW-3), at most ${MAX_FINDING_ID_LENGTH} characters; at most ${MAX_FINDING_IDS} distinct ids`;
  const bad = ids.filter((id) => typeof id !== "string" || id.length > MAX_FINDING_ID_LENGTH || !FINDING_ID.test(id));
  if (bad.length > 0) return `${bad.map((id) => JSON.stringify(id)).join(", ")} ${bad.length === 1 ? "is not a valid finding id" : "are not valid finding ids"}: ${rule}`;
  if (new Set(ids).size !== ids.length) return `a finding id is given twice: ${rule}`;
  return `${ids.length} finding ids are given: ${rule}`;
}

/** C33b (AGY S2): why `sourcesAreAcceptable` refuses, naming the duplicate or overlapping path; null when acceptable. */
export function describeDesignReviewSourcesRefusal({ prdPath, specPath, companionPaths = [] } = {}) {
  if (prdPath === specPath) return `--prd and --spec name the same path (${prdPath}); pass two distinct files`;
  if (!Array.isArray(companionPaths)) return null;
  if (companionPaths.includes(prdPath)) return `--companion repeats the --prd path (${prdPath}); omit it from --companion`;
  if (companionPaths.includes(specPath)) return `--companion repeats the --spec path (${specPath}); omit it from --companion`;
  const seen = new Set(), duplicates = [];
  for (const path of companionPaths) { if (seen.has(path) && !duplicates.includes(path)) duplicates.push(path); seen.add(path); }
  if (duplicates.length > 0) return `--companion names duplicate path(s): ${duplicates.join(", ")}; pass each companion once`;
  if (companionPaths.length > MAX_COMPANIONS) return `${companionPaths.length} companions are given (at most ${MAX_COMPANIONS})`;
  return null;
}

/** First failing code of a decoded receipt value, in the contract order, or null. */
function receiptRefusal(receipt) {
  const hasFallback = isObject(receipt) && Object.hasOwn(receipt, "fallback");
  const hasWithdrawn = isObject(receipt) && Object.hasOwn(receipt, WITHDRAWN_KEY);
  const hasObservation = isObject(receipt) && Object.hasOwn(receipt, OBSERVATION_KEY);
  if (!isObject(receipt) || !hasExactKeys(receipt, [...RECEIPT_KEYS, ...(hasFallback ? ["fallback"] : []), ...(hasWithdrawn ? [WITHDRAWN_KEY] : []), ...(hasObservation ? [OBSERVATION_KEY] : [])])) return "DRR-SHAPE";
  if (hasObservation && !isDesignReviewObservation(receipt[OBSERVATION_KEY])) return "DRR-SHAPE";
  const { sources, report, previousReceiptPath, previousReceiptSha256 } = receipt;
  if (hasWithdrawn && (receipt.kind !== "delta" || !isStringList(receipt[WITHDRAWN_KEY]) || receipt[WITHDRAWN_KEY].length === 0)) return "DRR-SHAPE";
  const shapeOk = receipt.schema === DESIGN_REVIEW_RECEIPT_SCHEMA
    && (!hasFallback || isDesignReviewFallback(receipt.fallback))
    && isFeatureId(receipt.featureId)
    && (receipt.kind === "initial" || receipt.kind === "delta")
    && Number.isSafeInteger(receipt.round) && receipt.round >= 1
    && (previousReceiptPath === null || isString(previousReceiptPath))
    && (previousReceiptSha256 === null || isSha256(previousReceiptSha256))
    && isSourcesShape(sources)
    && isReviewer(receipt.reviewer)
    && isReportShape(report)
    && (receipt.verdict === "pass" || receipt.verdict === "open-findings")
    && isStringList(receipt.openFindingIds)
    && isReviewedAt(receipt.reviewedAt);
  if (!shapeOk) return "DRR-SHAPE";
  if (!reportPairIsValid(report)) return "DRR-REPORT-PAIR";
  if (hasObservation && !observationFitsReceipt(receipt[OBSERVATION_KEY], receipt.reviewer, report)) return "DRR-OBSERVATION";
  const companionPaths = sources.companions.map((companion) => companion.path);
  if (!pathsAreAcceptable(report.path, sources.prd.path, sources.spec.path, companionPaths, previousReceiptPath)) return "DRR-PATH";
  if (!sourcesAreAcceptable(sources.prd.path, sources.spec.path, companionPaths)) return "DRR-SOURCES";
  if (!findingIdsAreAcceptable(receipt.openFindingIds)) return "DRR-FINDING-IDS";
  if (hasWithdrawn && (!findingIdsAreAcceptable(receipt[WITHDRAWN_KEY]) || receipt[WITHDRAWN_KEY].some((id) => receipt.openFindingIds.includes(id)))) return "DRR-FINDING-IDS";
  if ((receipt.verdict === "pass") !== (receipt.openFindingIds.length === 0)) return "DRR-VERDICT";
  if (receipt.round > DESIGN_REVIEW_MAX_ROUNDS) return "DRR-ROUND-EXCEEDED";
  const withoutPrevious = previousReceiptPath === null && previousReceiptSha256 === null;
  const withPrevious = previousReceiptPath !== null && previousReceiptSha256 !== null;
  const consistent = receipt.kind === "initial" ? receipt.round === 1 && withoutPrevious : receipt.round >= 2 && withPrevious;
  return consistent ? null : "DRR-KIND-ROUND";
}

// ----------------------------------------------------------------------------- public API

/**
 * Parse receipt file bytes. Refusal order: SIZE, JSON, NONCANONICAL, SHAPE, PATH, SOURCES,
 * FINDING-IDS, VERDICT, ROUND-EXCEEDED (round above the structural bound), KIND-ROUND.
 * @param {Uint8Array} bytes
 * @returns {{ ok: true, receipt: object, sha256: string } | { ok: false, code: string }}
 */
export function parseDesignReviewReceipt(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0 || bytes.byteLength > DESIGN_REVIEW_RECEIPT_MAX_BYTES) return refuse("DRR-SIZE");
  let text;
  let value;
  try {
    text = DECODER.decode(bytes);
    value = JSON.parse(text);
  } catch {
    return refuse("DRR-JSON");
  }
  try {
    if (`${canonical(value)}\n` !== text) return refuse("DRR-NONCANONICAL");
  } catch {
    return refuse("DRR-NONCANONICAL");
  }
  const code = receiptRefusal(value);
  if (code !== null) return refuse(code);
  return { ok: true, receipt: value, sha256: sha256Of(bytes) };
}

// ----------------------------------------------------------------------------- decision continuity (AC-155)
//
// The single design review also assesses each FOUNDATIONAL decision of the Spec for significance: before a receipt
// can PASS, every declared decision carries an ADR reference, a register reference, or a recorded non-significance
// reason. The receipt schema is unchanged (its keys stay closed); the evidence lives in the Spec, whose digest the
// receipt already binds. There is no extra gate and no extra stage.
//
// Grammar (design latitude, closed): a Markdown heading of level 2-6 whose text is exactly "Foundational decisions";
// its section runs to the next heading of the same or a higher level. Each top-level list item (`- ` or `* ` in
// column 0) is one decision; indented lines continue it. The id is the first token when it has the shape
// `DEC-01`, otherwise the entry is named by position (`#1`). An entry is traced by ANY of:
//   `ADR: ADR-0007` (or `ADR: docs/adr/0007-title.md`), `Register: <id>`, or `Not significant: <reason>` where the
// reason is at least 12 characters and not a placeholder. Placeholders (TBD, TODO, n/a, none, ...) never trace.
// A Spec with no such section declares nothing and behaves exactly as before; a decision that is never declared is
// not detected here (the review report is where an undeclared one is raised).

const DECISION_HEADING = /^(#{2,6})[ \t]+foundational decisions[ \t]*#*[ \t]*$/iu;
const MARKDOWN_HEADING = /^(#{1,6})[ \t]+\S/u;
const CODE_FENCE = /^(?:```|~~~)/u;
const DECISION_ENTRY = /^[-*][ \t]+(\S.*)$/u;
const DECISION_ID = /^(?:\*\*|`)?([A-Z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)+)(?:\*\*|`)?[:.)]?(?=\s|$)/u;
const TRACE_ADR = /\bADR:[ \t]*(ADR-\d{3,4}\b|docs\/adr\/[A-Za-z0-9._-]+\.md\b)/iu;
const TRACE_REGISTER = /\bRegister:[ \t]*([A-Za-z0-9][A-Za-z0-9._#:/-]{1,119})/iu;
const TRACE_NON_SIGNIFICANT = /\bNot significant:[ \t]*(\S.*)$/iu;
const TRACE_PLACEHOLDER = /^(?:tbd|tba|todo|n\/a|na|none|pending|unknown|-+|\?+)\.?$/iu;
const MIN_NON_SIGNIFICANCE_REASON = 12;

/** The text of every declared decision entry, in document order. */
function declaredDecisionTexts(text) {
  let level = 0;
  let fenced = false;
  let current = null;
  const entries = [];
  for (const line of text.split(/\r?\n/u)) {
    if (CODE_FENCE.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    const heading = MARKDOWN_HEADING.exec(line);
    if (heading !== null) {
      current = null;
      if (DECISION_HEADING.test(line)) level = heading[1].length;
      else if (level > 0 && heading[1].length <= level) level = 0;
      continue;
    }
    if (level === 0) continue;
    const entry = DECISION_ENTRY.exec(line);
    if (entry !== null) {
      current = [entry[1].trim()];
      entries.push(current);
    } else if (current !== null && /^[ \t]+\S/u.test(line)) {
      current.push(line.trim());
    } else if (line.trim() !== "") {
      current = null;
    }
  }
  return entries.map((parts) => parts.join(" "));
}

/** The trace of one decision entry, or `{ trace: null }` when it has none that counts. */
function decisionTrace(text) {
  const adr = TRACE_ADR.exec(text);
  if (adr !== null) return { trace: "adr", ref: adr[1] };
  const register = TRACE_REGISTER.exec(text);
  if (register !== null && !TRACE_PLACEHOLDER.test(register[1])) return { trace: "register", ref: register[1] };
  const reason = TRACE_NON_SIGNIFICANT.exec(text);
  const value = reason === null ? "" : reason[1].trim();
  if (value.length >= MIN_NON_SIGNIFICANCE_REASON && !TRACE_PLACEHOLDER.test(value)) return { trace: "non-significant", ref: value };
  return { trace: null, ref: null };
}

/**
 * Assess the foundational decisions a Spec declares. `ok: true` when every declared decision is traced (also when
 * none is declared); otherwise `DRR-DECISION-TRACE` with the ids of the unresolved decisions. Bytes that are not
 * valid UTF-8 are `DRR-SPEC-BYTES`.
 * @param {Uint8Array} specBytes
 * @returns {{ ok: true, declared: number, decisions: object[] } | { ok: false, code: string, declared?: number, decisions?: object[], unresolved?: string[] }}
 */
export function assessSpecDecisionContinuity(specBytes) {
  if (!(specBytes instanceof Uint8Array)) return refuse("DRR-SPEC-BYTES");
  let text;
  try {
    text = DECODER.decode(specBytes);
  } catch {
    return refuse("DRR-SPEC-BYTES");
  }
  const decisions = declaredDecisionTexts(text).map((entry, index) => {
    const id = DECISION_ID.exec(entry);
    return { id: id === null ? `#${index + 1}` : id[1], ...decisionTrace(entry) };
  });
  const unresolved = decisions.filter((decision) => decision.trace === null).map((decision) => decision.id);
  if (unresolved.length > 0) return { ok: false, code: "DRR-DECISION-TRACE", declared: decisions.length, decisions, unresolved };
  return { ok: true, declared: decisions.length, decisions };
}

/**
 * Build a receipt and its canonical bytes. Sorts finding IDs and companions (code-unit order),
 * rejects duplicates, derives the verdict. `previous: null` makes an initial receipt;
 * `previous: { path, bytes }` makes the next delta receipt (previous round plus one) chained to it.
 * @returns {{ ok: true, receipt: object, bytes: Uint8Array, sha256: string } | { ok: false, code: string }}
 */
export function createDesignReviewReceipt(input) {
  if (!isObject(input)) return refuse("DRR-SHAPE");
  const { featureId, previous, sources, reviewer, report, openFindingIds, reviewedAt } = input;
  // `fallback` is optional; present (even null) it must be the closed fallback record.
  const hasFallback = input.fallback !== undefined;
  // D247: `reviewerObservation` is optional; present it must be the closed observation record and fit the reviewer and report.
  const hasObservation = input.reviewerObservation !== undefined;
  const shapeOk = isFeatureId(featureId)
    && (!hasFallback || isDesignReviewFallback(input.fallback))
    && (!hasObservation || isDesignReviewObservation(input.reviewerObservation))
    && (previous === null || isPreviousInput(previous))
    && isSourcesShape(sources)
    && isReviewer(reviewer)
    && isReportShape(report)
    && isStringList(openFindingIds)
    && isReviewedAt(reviewedAt);
  if (!shapeOk) return refuse("DRR-SHAPE");
  if (!reportPairIsValid(report)) return refuse("DRR-REPORT-PAIR");
  if (hasObservation && !observationFitsReceipt(input.reviewerObservation, reviewer, report)) return refuse("DRR-OBSERVATION");

  const companions = sources.companions.map(({ path, sha256 }) => ({ path, sha256 })).sort((a, b) => compareUnits(a.path, b.path));
  const normalized = {
    prd: { path: sources.prd.path, sha256: sources.prd.sha256 },
    spec: { path: sources.spec.path, sha256: sources.spec.sha256 },
    companions,
  };
  const companionPaths = companions.map((companion) => companion.path);
  const previousPath = previous === null ? null : previous.path;
  if (!pathsAreAcceptable(report.path, normalized.prd.path, normalized.spec.path, companionPaths, previousPath)) return refuse("DRR-PATH");
  if (!sourcesAreAcceptable(normalized.prd.path, normalized.spec.path, companionPaths)) return refuse("DRR-SOURCES");
  const ids = [...openFindingIds].sort(compareUnits);
  if (!findingIdsAreAcceptable(ids)) return refuse("DRR-FINDING-IDS");
  if (ids.some((id) => QUESTION_FINDING_ID.test(id))) return refuse("DRR-QUESTION-NOT-BLOCKING");

  let kind = "initial";
  let round = 1;
  let previousReceiptPath = null;
  let previousReceiptSha256 = null;
  let withdrawnFindingIds = null;
  if (previous !== null) {
    const parsed = parseDesignReviewReceipt(previous.bytes);
    if (!parsed.ok) return refuse("DRR-DELTA-CHAIN");
    const earlier = parsed.receipt;
    if (earlier.round >= DESIGN_REVIEW_MAX_ROUNDS) return refuse("DRR-ROUND-EXCEEDED");
    if (earlier.round >= DESIGN_REVIEW_POLICY_ROUNDS) return refuse("DRR-ROUND-CAP");
    if (earlier.featureId !== featureId || earlier.sources.prd.path !== normalized.prd.path || earlier.sources.spec.path !== normalized.spec.path) return refuse("DRR-DELTA-CHAIN");
    if (sameSources(earlier.sources, normalized)) {
      // C66-DR (PO 2026-11-25): a pass over these very documents completes the course; only a changed document reopens a delta.
      if (earlier.verdict === "pass") return refuse("DRR-COURSE-COMPLETE");
      const withdrawn = earlier.openFindingIds.filter((id) => !ids.includes(id));
      if (withdrawn.length === 0 || !ids.every((id) => earlier.openFindingIds.includes(id))) return refuse("DRR-DELTA-UNCHANGED");
      withdrawnFindingIds = withdrawn;
    } else if (input.reportBytes instanceof Uint8Array) {
      const newIds = ids.filter((id) => !earlier.openFindingIds.includes(id));
      if (newIds.length > 0) {
        let reportText = null;
        try { reportText = DECODER.decode(input.reportBytes); } catch { reportText = null; }
        if (reportText !== null) {
          const prevDigests = new Map([
            [earlier.sources.prd.path, earlier.sources.prd.sha256],
            [earlier.sources.spec.path, earlier.sources.spec.sha256],
            ...earlier.sources.companions.map((c) => [c.path, c.sha256]),
          ]);
          const allSourceRefs = [normalized.prd, normalized.spec, ...normalized.companions];
          const unchangedPaths = allSourceRefs.filter((ref) => prevDigests.get(ref.path) === ref.sha256).map((ref) => ref.path);
          const changedPaths = allSourceRefs.filter((ref) => prevDigests.get(ref.path) !== ref.sha256).map((ref) => ref.path);
          const basenameCounts = new Map();
          for (const ref of allSourceRefs) {
            const base = ref.path.split("/").pop();
            basenameCounts.set(base, (basenameCounts.get(base) ?? 0) + 1);
          }
          const citesPath = (blockText, relPath) => {
            if (blockText.includes(relPath)) return true;
            const base = relPath.split("/").pop();
            if (basenameCounts.get(base) === 1) {
              const escaped = base.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
              return new RegExp(`(?<![A-Za-z0-9_/-])${escaped}(?![A-Za-z0-9_.-])`, "u").test(blockText);
            }
            return false;
          };
          const lines = reportText.split(/\r?\n/u);
          const itemLead = /^\s*(?:[-*+]|\d+[.)])?\s*(?:\*\*|__)?\[?([A-Z][A-Z0-9]*(?:-[A-Z0-9]+){1,7})\]?(?:\*\*|__)?(?=[\s:.)\-—–]|$)/u;
          for (const newId of newIds) {
            const blockLines = [];
            let capturing = false;
            for (const line of lines) {
              const m = itemLead.exec(line);
              if (m !== null) {
                if (m[1] === newId) { capturing = true; blockLines.push(line); continue; }
                if (capturing) break;
              } else if (capturing) {
                if (/^\s*#{1,6}\s+\S/u.test(line)) break;
                blockLines.push(line);
              }
            }
            const block = blockLines.join("\n");
            if (block !== "") {
              const hitUnchanged = unchangedPaths.filter((p) => citesPath(block, p));
              const hitChanged = changedPaths.filter((p) => citesPath(block, p));
              if (hitUnchanged.length > 0 && hitChanged.length === 0) {
                return { ok: false, code: "DRR-DELTA-FINDING-OUTSIDE-DIFF", findingId: newId, unchangedPaths: hitUnchanged };
              }
            }
          }
        }
      }
    }
    kind = "delta";
    round = earlier.round + 1;
    previousReceiptPath = previous.path;
    previousReceiptSha256 = parsed.sha256;
  }

  // AC-155: when the caller supplies the Spec bytes (the producer always does), a PASS needs every declared
  // foundational decision traced. A receipt that records open findings is still produced, so the gap can be a finding.
  const specBytes = input.specBytes;
  if (specBytes !== undefined) {
    if (!(specBytes instanceof Uint8Array) || sha256Of(specBytes) !== normalized.spec.sha256) return refuse("DRR-SPEC-BYTES");
    if (ids.length === 0) {
      const continuity = assessSpecDecisionContinuity(specBytes);
      if (!continuity.ok) return continuity.code === "DRR-DECISION-TRACE" ? { ok: false, code: continuity.code, unresolved: continuity.unresolved } : refuse(continuity.code);
    }
  }

  const receipt = {
    schema: DESIGN_REVIEW_RECEIPT_SCHEMA,
    featureId,
    kind,
    round,
    previousReceiptPath,
    previousReceiptSha256,
    sources: normalized,
    reviewer: { runner: reviewer.runner, model: reviewer.model },
    report: Object.hasOwn(report, "originalSha256") ? { path: report.path, sha256: report.sha256, originalSha256: report.originalSha256 } : { path: report.path, sha256: report.sha256 },
    verdict: ids.length === 0 ? "pass" : "open-findings",
    openFindingIds: ids,
    reviewedAt,
    ...(withdrawnFindingIds === null ? {} : { [WITHDRAWN_KEY]: withdrawnFindingIds }),
    ...(hasFallback ? { fallback: Object.fromEntries(FALLBACK_KEYS.map((key) => [key, input.fallback[key]])) } : {}),
    ...(hasObservation ? { [OBSERVATION_KEY]: { assurance: input.reviewerObservation.assurance, modelsUsed: [...input.reviewerObservation.modelsUsed], resultSha256: input.reviewerObservation.resultSha256 } } : {}),
  };
  const bytes = ENCODER.encode(`${canonical(receipt)}\n`);
  // Self-check: what is returned is exactly what parse accepts from these bytes.
  const reparsed = parseDesignReviewReceipt(bytes);
  if (!reparsed.ok) return refuse(reparsed.code);
  return { ok: true, receipt: reparsed.receipt, bytes, sha256: reparsed.sha256 };
}

/**
 * Parse a receipt read from `path` and return the closed summary U1 and U3 consume:
 * the path and file digest plus every receipt field except schema, reviewer and reviewedAt.
 * @returns {{ ok: true, summary: object } | { ok: false, code: string }}
 */
export function summarizeDesignReviewReceipt(input) {
  if (!isObject(input)) return refuse("DRR-SHAPE");
  const { path, bytes } = input;
  const parsed = parseDesignReviewReceipt(bytes);
  if (!parsed.ok) return refuse(parsed.code);
  if (!isSafePath(path)) return refuse("DRR-PATH");
  const receipt = parsed.receipt;
  return {
    ok: true,
    summary: {
      path,
      sha256: parsed.sha256,
      featureId: receipt.featureId,
      kind: receipt.kind,
      round: receipt.round,
      previousReceiptPath: receipt.previousReceiptPath,
      previousReceiptSha256: receipt.previousReceiptSha256,
      sources: receipt.sources,
      report: receipt.report,
      verdict: receipt.verdict,
      openFindingIds: receipt.openFindingIds,
      ...(Object.hasOwn(receipt, WITHDRAWN_KEY) ? { [WITHDRAWN_KEY]: receipt[WITHDRAWN_KEY] } : {}),
      // K128: present only when the review ran on the typed fallback route; a native receipt's summary is unchanged.
      ...(Object.hasOwn(receipt, "fallback") ? { fallback: receipt.fallback } : {}),
    },
  };
}

/**
 * C75 G (GW-12): is there a design review of THIS feature's current PRD and Spec, for `submit-plan`? Definition of "current": a receipt of the
 * feature whose recorded PRD digest and Spec digest equal the digests of the files as they are now (companions are not compared here: a change to
 * one is carried into the approval by the binding, decision Z). The path is not compared, so a feature folder moved after the review still counts.
 * `candidates` are `{ path, bytes }` of any files that may be receipts; those that do not parse, or belong to another feature, are ignored.
 * Never a dead end: when receipts exist but none is current, the verdict names the next round, and once the last policy round has been made
 * (nothing more can be reviewed) the plan is admitted, the PO signs the open state knowingly (the binding carries it).
 * @returns {{ ok: true, path: string, current: boolean } | { ok: false, code: "DRR-NONE" } | { ok: false, code: "DRR-STALE", latestPath: string, nextRound: number }}
 */
export function assessSubmissionDesignReview(input) {
  const candidates = isObject(input) && Array.isArray(input.candidates) ? input.candidates : [];
  const mine = [];
  for (const candidate of candidates) {
    const parsed = isObject(candidate) ? parseDesignReviewReceipt(candidate.bytes) : refuse("DRR-SHAPE");
    if (parsed.ok && parsed.receipt.featureId === input?.featureId) mine.push({ path: candidate.path, receipt: parsed.receipt });
  }
  if (mine.length === 0) return refuse("DRR-NONE");
  const current = mine.find((entry) => isObject(input.prd) && isObject(input.spec)
    && entry.receipt.sources.prd.sha256 === input.prd.sha256 && entry.receipt.sources.spec.sha256 === input.spec.sha256);
  if (current) return { ok: true, path: current.path, current: true };
  const latest = mine.reduce((best, entry) => (entry.receipt.round > best.receipt.round ? entry : best));
  if (latest.receipt.round >= DESIGN_REVIEW_POLICY_ROUNDS) return { ok: true, path: latest.path, current: false };
  return { ok: false, code: "DRR-STALE", latestPath: latest.path, nextRound: latest.receipt.round + 1 };
}

/**
 * Compare the sources a receipt was written against with the current sources. Equal canonical
 * forms pass. Any difference (digest, path, added, removed or absent companion) is
 * DRR-SOURCE-DRIFT; `nextRound` is the receipt's round plus one (L3: a delta may follow any
 * round), null for a malformed summary or at the structural bound. Malformed input drifts
 * rather than passes.
 *
 * Purpose: a strict "does this receipt still describe the current sources" check. It is NOT
 * what `present-plan` uses: after a delta receipt, `createDesignApprovalBinding`
 * (design-approval-binding.mjs) carries a later source change into the approval as
 * `unreviewedSourceDelta` for the PO to sign knowingly (decision Z, kept by L3).
 * @returns {{ ok: true } | { ok: false, code: "DRR-SOURCE-DRIFT", nextRound: number | null }}
 */
export function checkDesignReviewReceiptSources(input) {
  const summary = isObject(input) ? input.summary : undefined;
  const currentSources = isObject(input) ? input.currentSources : undefined;
  if (isObject(summary) && sameSources(summary.sources, currentSources)) return { ok: true };
  const round = isObject(summary) && Number.isSafeInteger(summary.round) && summary.round >= 1 ? summary.round : null;
  return { ok: false, code: "DRR-SOURCE-DRIFT", nextRound: round !== null && round < DESIGN_REVIEW_POLICY_ROUNDS ? round + 1 : null };
}
