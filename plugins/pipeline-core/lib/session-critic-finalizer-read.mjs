// SPDX-License-Identifier: SUL-1.0
/**
 * Read half of scripts/session-critic-finalizer.mjs (D216 option A, D219): the validators of a session Critic result and receipt,
 * with no filesystem-write API. The script imports and re-exports these symbols.
 */


import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const SESSION_CRITIC_RECEIPT_SCHEMA = "pipeline.session-critic-receipt.v1";
export const SESSION_CRITIC_ASSURANCE = "functional-equivalent-read-only; OS isolation not asserted";
export const PACKET_ID = /^[a-f0-9]{32}$/u;
export const SHA256 = /^[a-f0-9]{64}$/u;
export const OID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
export const SAFE_ID = /^[a-z0-9][a-z0-9._-]{1,79}$/u;
const RECEIPT_KEYS = Object.freeze(["schema", "packetId", "packetDigest", "session", "candidate", "reviewRange", "rulesetSha", "assurance", "verdictSha256", "findingCount", "reviewPass"]);
export class SessionCriticFinalizerError extends Error {
  constructor(code, message = "Session Critic finalization is invalid.") {
    super(message);
    this.name = "SessionCriticFinalizerError";
    this.code = code;
  }
}

export function fail(code, message) { throw new SessionCriticFinalizerError(code, message); }

export function record(value) { return value !== null && typeof value === "object" && !Array.isArray(value); }
export function exact(value, keys) {
  return record(value) && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}
// G20-69: the Critic preflight prints the complete admit request; a value only the caller can supply is an explicit typed placeholder
// `<FILL path: hint>`. Both the printer and the admit/finalize validation read this one definition, so a placeholder left in the file is refused
// BY NAME instead of failing the generic closed-key-set check.
export const ADMIT_REQUEST_PLACEHOLDER = /^<FILL [^>]+>$/u;
export function admitRequestPlaceholderPaths(value, prefix = "", depth = 0) {
  if (typeof value === "string") return ADMIT_REQUEST_PLACEHOLDER.test(value) ? [prefix] : [];
  if (depth > 6 || value === null || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, item]) => admitRequestPlaceholderPaths(item, prefix === "" ? key : `${prefix}.${key}`, depth + 1));
}
/** The open placeholder paths as one short line (the CLI cuts a detail at 200 characters): siblings under one parent are written `parent.*`. */
export function describeOpenPlaceholders(paths) {
  const groups = new Map();
  for (const path of paths) {
    const parent = path.includes(".") ? path.slice(0, path.lastIndexOf(".")) : null;
    const key = parent ?? path;
    groups.set(key, [...(groups.get(key) ?? []), path]);
  }
  return [...groups].map(([key, members]) => (members.length > 1 ? `${key}.*` : members[0])).join(", ");
}
// D2a: the session flags of a result/receipt must agree with its independence label; no label is the legacy true/false pair.
// C33A (PO exception, ADR 4a): `po-exception` is never fresh and always inherits history, and it is admitted only together with the `poException` fragment.
export function independenceFlagsConsistent(independence, session, hasPoException = false) {
  if (independence === "po-exception") return hasPoException === true && session.freshContext === false && session.historyInherited === true;
  if (hasPoException === true) return false;
  if (independence === "caller-authored-fallback") return session.freshContext === false && session.historyInherited === true;
  if (independence === undefined || independence === "source-issued-origin") return session.freshContext === true && session.historyInherited === false;
  return false;
}
export const PO_EXCEPTION_SESSION_ID = /^po-exception-[a-f0-9]{16}$/u;
export const PO_EXCEPTION_MODES = Object.freeze(["signature", "chat-attributed-unattested"]);
const PO_EXCEPTION_ENTRY_ID = /^[a-z][a-z0-9-]*$/u;
// At most 500 characters, one line, no control character, no path: the reason is shown to the signer and kept in the record.
const PO_EXCEPTION_PATH = /(?:^|[\s"'(=])(?:\/[^\s/]+\/|~\/|[A-Za-z]:[\\/]|\\\\)/u;
export const validPoExceptionReason = (reason) => typeof reason === "string" && reason.length >= 3 && reason.length <= 500 && reason === reason.trim()
  && !/[\u0000-\u001f\u007f]/u.test(reason) && !PO_EXCEPTION_PATH.test(reason);
export function validPoExceptionScope(scope) {
  if (exact(scope, ["kind"])) return scope.kind === "round";
  return exact(scope, ["kind", "entries", "splitSha256"]) && scope.kind === "entries" && SHA256.test(scope.splitSha256)
    && Array.isArray(scope.entries) && scope.entries.length >= 1 && scope.entries.length <= 256
    && scope.entries.every((id) => typeof id === "string" && PO_EXCEPTION_ENTRY_ID.test(id)) && new Set(scope.entries).size === scope.entries.length;
}
const shortText = (value) => typeof value === "string" && value.length >= 1 && value.length <= 200 && value === value.trim() && !/[\u0000-\u001f\u007f]/u.test(value);
/** The open findings of a skipped part: severity, title and source each. A blocker is never part of an exception (CPE-BLOCKER at the request). */
export const validPoExceptionFindings = (findings) => Array.isArray(findings) && findings.length <= 64
  && findings.every((finding) => exact(finding, ["severity", "title", "source"]) && (finding.severity === "major" || finding.severity === "minor") && shortText(finding.title) && shortText(finding.source));
/** The one optional fragment of a PO-exception receipt (ADR 4a): the approval digest, the request digest, the mode, the reason, the scope and the open findings. */
export function validPoExceptionFragment(fragment) {
  return exact(fragment, ["approvalSha256", "requestSha256", "mode", "reason", "scope", "openFindings"])
    && SHA256.test(fragment.approvalSha256) && SHA256.test(fragment.requestSha256) && PO_EXCEPTION_MODES.includes(fragment.mode)
    && validPoExceptionReason(fragment.reason) && validPoExceptionScope(fragment.scope) && validPoExceptionFindings(fragment.openFindings);
}
/**
 * C66 TF1 (1): the optional `unreviewedEntries` of a result and receipt: the split entries of a partly finalized round that had no usable child return, each as `{ entryId, paths }`.
 * One to 256 entries with unique ids, each with one to 4096 unique non-empty one-line paths. The binding rules (split round, never a pass) are checked by the two callers.
 */
export function validUnreviewedEntries(entries) {
  return Array.isArray(entries) && entries.length >= 1 && entries.length <= 256
    && entries.every((entry) => exact(entry, ["entryId", "paths"]) && typeof entry.entryId === "string" && PO_EXCEPTION_ENTRY_ID.test(entry.entryId)
      && Array.isArray(entry.paths) && entry.paths.length >= 1 && entry.paths.length <= 4096 && new Set(entry.paths).size === entry.paths.length
      && entry.paths.every((path) => typeof path === "string" && path.length >= 1 && path.length <= 500 && !/[\u0000-\u001f\u007f]/u.test(path)))
    && new Set(entries.map((entry) => entry.entryId)).size === entries.length;
}
export function validateSessionCriticReceipt(receipt) {
  // G20-72: a split round's receipt also carries the digest of the split its admission bound; a receipt without it verifies exactly as before.
  // C72 W4-K4 (C55): `rulesetId` is the loaded ruleset's content identity (64 hex), optional so that a receipt of an earlier build stays readable.
  const optionalKeys = ["independence", "splitSha256", "poException", "unreviewedEntries", "rulesetId"].filter((key) => Object.hasOwn(receipt ?? {}, key));
  const exception = receipt?.poException;
  if (!exact(receipt, [...RECEIPT_KEYS, ...optionalKeys]) || receipt.schema !== SESSION_CRITIC_RECEIPT_SCHEMA
    || !(receipt.splitSha256 === undefined || SHA256.test(receipt.splitSha256))
    || !(!Object.hasOwn(receipt, "rulesetId") || (typeof receipt.rulesetId === "string" && SHA256.test(receipt.rulesetId)))
    // C66 TF1: recorded unreviewed entries belong to a split round, are well formed and make the round a non-pass.
    || (Object.hasOwn(receipt, "unreviewedEntries") && (!validUnreviewedEntries(receipt.unreviewedEntries) || receipt.splitSha256 === undefined || receipt.reviewPass !== false || exception?.scope?.kind === "round"))
    // C33A: the fragment, the independence value and the session id come together; a round-scope exception is graded PASS and counts its open findings, no more.
    || (exception !== undefined && (!validPoExceptionFragment(exception) || !PO_EXCEPTION_SESSION_ID.test(receipt.session?.id ?? "")
      || receipt.verdictSha256 !== exception.requestSha256 || !Number.isSafeInteger(receipt.findingCount) || receipt.findingCount < exception.openFindings.length
      || (exception.scope.kind === "round" && (receipt.reviewPass !== true || receipt.findingCount !== exception.openFindings.length))))
    || (exception === undefined && receipt.independence === "po-exception")
    || !PACKET_ID.test(receipt.packetId) || !SHA256.test(receipt.packetDigest)
    || !exact(receipt.session, ["id", "freshContext", "historyInherited", "mayDelegate"])
    || !SAFE_ID.test(receipt.session.id) || !independenceFlagsConsistent(receipt.independence, receipt.session, exception !== undefined)
    || receipt.session.mayDelegate !== false
    || !OID.test(receipt.rulesetSha)
    || receipt.assurance !== SESSION_CRITIC_ASSURANCE || !SHA256.test(receipt.verdictSha256)
    || !Number.isSafeInteger(receipt.findingCount) || receipt.findingCount < 0
    || typeof receipt.reviewPass !== "boolean"
    || !exact(receipt.candidate, ["base", "commit", "tree"])
    || !exact(receipt.reviewRange, ["base", "commit", "diffSha256"])
    || receipt.candidate.base !== receipt.reviewRange.base || receipt.candidate.commit !== receipt.reviewRange.commit
    || !OID.test(receipt.candidate.base) || !OID.test(receipt.candidate.commit) || !OID.test(receipt.candidate.tree)
    || !SHA256.test(receipt.reviewRange.diffSha256)) fail("SCF-RECEIPT");
  return receipt;
}

const AGY_WITNESS_ID = /^[A-Za-z0-9._-]{1,128}$/u;
/** GF16-18: Read Antigravity child-write-witness records from `<commonDir>/agent-pipeline/agy-child-writes/<childId>.jsonl`. */
export function readAntigravityChildWriteWitness({ commonDir, childId } = {}) {
  if (typeof commonDir !== "string" || !commonDir.trim() || typeof childId !== "string" || !AGY_WITNESS_ID.test(childId)) return { status: "absent", childId: childId ?? null, entries: [], paths: [] };
  const fp = join(commonDir, "agent-pipeline", "agy-child-writes", `${childId}.jsonl`);
  if (!existsSync(fp)) return { status: "absent", childId, entries: [], paths: [] };
  try { const entries = readFileSync(fp, "utf8").split(/\r?\n/u).map((l) => l.trim()).filter(Boolean).map((l) => JSON.parse(l)).filter((p) => p && typeof p === "object" && p.childId === childId && (p.tool === "Edit" || p.tool === "Write") && p.outcome === "admitted" && typeof p.repoRelativePath === "string" && p.repoRelativePath).map((p) => ({ ts: typeof p.ts === "string" ? p.ts : null, childId: p.childId, tool: p.tool, repoRelativePath: p.repoRelativePath.replaceAll("\\", "/"), outcome: p.outcome })); return { status: entries.length > 0 ? "available" : "absent", childId, entries, paths: [...new Set(entries.map((e) => e.repoRelativePath))].sort() }; } catch { return { status: "invalid", childId, entries: [], paths: [] }; }
}
/** GF16-18: Upgrade Antigravity Critic/audit reports to `host-witnessed` when corroborated by the child-write-witness journal. */
export function evaluateAntigravityCriticAssurance({ commonDir, childId, expectedPaths = null } = {}) {
  const w = readAntigravityChildWriteWitness({ commonDir, childId });
  if (w.status !== "available" || !w.entries.length) return { assurance: "orchestrator-attested", source: w.status === "invalid" ? "witness-invalid" : "fallback", childId: childId ?? null, entryCount: 0, witnessedPaths: [] };
  return Array.isArray(expectedPaths) && expectedPaths.length > 0 && !expectedPaths.every((p) => w.paths.includes(String(p).replaceAll("\\", "/").replace(/^\.\//u, ""))) ? { assurance: "orchestrator-attested", source: "uncorroborated", childId, entryCount: w.entries.length, witnessedPaths: w.paths } : { assurance: "host-witnessed", source: "agy-child-writes", childId, entryCount: w.entries.length, witnessedPaths: w.paths };
}

