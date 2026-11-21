// SPDX-License-Identifier: SUL-1.0
/**
 * C33A (AC-108; ADR draft "a Critic round or a split entry may be skipped by a PO exception", Decisions 1 to 4 and 4a): the approval-intent kind
 * `critic-po-exception`. The PO may clear a Critic round, or named entries of one admitted split packet, instead of paying for a Critic run. This is a
 * pure leaf module: the request, the disclosure the signer sees, the clearing (a detached proof in signature mode, the chat-attributed record in chat
 * mode), the fragment of the receipt and the check of the stored approval. Reading and writing the private approval store, the packet journal and the
 * mode setting are done by the call sites, which pass their results in.
 *
 * What the exception is NOT: a Critic pass. Its receipt is the session receipt with ONE optional `poException` fragment, the independence value
 * `po-exception` (never fresh, history inherited) and the digest of this request as its verdict digest. Open findings stay open and are listed wherever
 * the receipt is reported; a blocker is never accepted (CPE-BLOCKER).
 */
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { canonical, createPoApprovalIntent, verifyPoApprovalProof } from "./po-approval-proof.mjs";
// The module stays free of every filesystem WRITE API and of the chat ceremony module (the Critic dispatch preflight imports it through the receipt readers and its closure is pinned
// read-only): the chat label and the record shape below are the ones `chatAttributionRecord` of lib/chat-gate-ceremony.mjs returns (a test pins the equality).
const CHAT_ATTRIBUTION_UNATTESTED = "chat-attributed-unattested";
const chatAttributionRecord = ({ kind, by = null }) => ({ mode: CHAT_ATTRIBUTION_UNATTESTED, kind, ...(by === null ? {} : { by }) });
import { PACKET_ID, PO_EXCEPTION_MODES, SHA256, OID, exact as closedShape, validPoExceptionFindings, validPoExceptionFragment, validPoExceptionReason, validPoExceptionScope } from "./session-critic-finalizer-read.mjs";

export const CRITIC_PO_EXCEPTION_KIND = "critic-po-exception";
export const CRITIC_PO_EXCEPTION_REQUEST_SCHEMA = "pipeline.critic-po-exception-request.v1";
export const CRITIC_PO_EXCEPTION_INDEPENDENCE = "po-exception";
const FEATURE = /^[a-z][a-z0-9-]{2,63}$/u;
const REQUEST_KEYS = ["schema", "intentSha256", "approvalIntent", "featureId", "packetId", "base", "candidate", "scope", "reason", "openFindings", "expiresAt"];
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const digestOf = (value) => createHash("sha256").update(canonical(value)).digest("hex");
const refuse = (code, message) => Object.freeze({ ok: false, code, message });
const isoInstant = (value) => typeof value === "string" && Number.isFinite(Date.parse(value)) && new Date(Date.parse(value)).toISOString() === value;

/** The digest the receipt keeps as its verdict digest: the canonical exception request. */
export const criticPoExceptionRequestSha256 = (request) => digestOf(request);
/** `po-exception-<first 16 hex of the intent>`: never the id of a fresh Critic session. */
export const criticPoExceptionSessionId = (intentSha256) => `po-exception-${String(intentSha256).slice(0, 16)}`;

/**
 * The request the PO clears. `spec` is `{ featureId, packetId, base, candidate: { commit, tree }, scope, reason, openFindings, expiresAt }` where the scope is
 * `{ kind: "round" }` or `{ kind: "entries", entries: [<entry id>...], splitSha256 }`. Returns `{ ok: true, request }` or `{ ok: false, code, message }`.
 */
export function createCriticPoExceptionRequest(spec) {
  const { featureId, packetId, base, candidate, scope, reason, openFindings, expiresAt } = object(spec) ? spec : {};
  if (typeof featureId !== "string" || !FEATURE.test(featureId) || !PACKET_ID.test(packetId ?? "") || !OID.test(base ?? "")
    || !closedShape(candidate, ["commit", "tree"]) || !OID.test(candidate.commit ?? "") || !OID.test(candidate.tree ?? "") || candidate.commit === candidate.tree) {
    return refuse("CPE-INPUT", "a PO exception names a feature id, the admitted packet id, the review range base and the candidate commit and tree");
  }
  if (!validPoExceptionScope(scope)) return refuse("CPE-SCOPE", "the scope is the whole round, or the named entries of one admitted split packet with the split digest");
  if (!validPoExceptionReason(reason)) return refuse("CPE-REASON", "the PO's reason is required: 3 to 500 characters on one line, no control character and no path");
  if (Array.isArray(openFindings) && openFindings.some((finding) => finding?.severity === "blocker")) {
    return refuse("CPE-BLOCKER", "a blocker is never accepted by a PO exception; correct it through a dispatch and run a correction-diff Critic round");
  }
  if (!validPoExceptionFindings(openFindings)) return refuse("CPE-FINDINGS", "each open finding names its severity (major or minor), its title and its source");
  if (!isoInstant(expiresAt)) return refuse("CPE-EXPIRY", "the expiry is an ISO-8601 instant in UTC (toISOString form)");
  const subjectSha256 = digestOf({ schema: CRITIC_PO_EXCEPTION_REQUEST_SCHEMA, featureId, packetId, base, scope, reason, openFindings, expiresAt });
  const approvalIntent = createPoApprovalIntent({ kind: CRITIC_PO_EXCEPTION_KIND, featureId, planSha256: subjectSha256, specSha256: subjectSha256,
    candidate: { commit: candidate.commit, tree: candidate.tree }, policyRevision: "critic-po-exception-1", subjectSha256, decision: "skip-critic" });
  return Object.freeze({ ok: true, request: { schema: CRITIC_PO_EXCEPTION_REQUEST_SCHEMA, intentSha256: approvalIntent.sha256, approvalIntent, featureId, packetId, base,
    candidate: { commit: candidate.commit, tree: candidate.tree }, scope, reason, openFindings: openFindings.map((finding) => ({ ...finding })), expiresAt } });
}

/** The request re-derived from its own fields, or null when it is not exactly what `createCriticPoExceptionRequest` writes. */
function rederived(record) {
  if (!closedShape(record, REQUEST_KEYS) || record.schema !== CRITIC_PO_EXCEPTION_REQUEST_SCHEMA) return null;
  const built = createCriticPoExceptionRequest(record);
  return built.ok && canonical(built.request) === canonical(record) ? built.request : null;
}

/** What the signer is shown, derived from the request alone and only when it re-derives to the digest being signed; null otherwise (the signature then refuses). */
export function describeCriticPoExceptionRequest(record, intentSha256) {
  const request = rederived(record);
  if (request === null || request.intentSha256 !== intentSha256) return null;
  const scope = request.scope.kind === "round"
    ? "the whole round (no Critic review of this range was run)"
    : `entries ${request.scope.entries.join(", ")} of the admitted split ${request.scope.splitSha256} (every other entry still needs its own return)`;
  return {
    resolved: true,
    lines: [
      "action: skip a Critic review as the product owner (PO exception): there is no independent review of the skipped part",
      `feature: ${request.featureId}`,
      `Critic packet: ${request.packetId}`,
      `review range base: ${request.base}`,
      `candidate commit: ${request.candidate.commit}`,
      `candidate tree: ${request.candidate.tree}`,
      `scope: ${scope}`,
      `reason (the PO's, verbatim): ${request.reason}`,
      ...(request.openFindings.length === 0 ? ["open findings: none were read for the skipped part"]
        : [`open findings (${request.openFindings.length}, they stay open and are listed in every report):`, ...request.openFindings.map((finding) => `  ${finding.severity}: ${finding.title} (${finding.source})`)]),
      `expires at: ${request.expiresAt}`,
      "the receipt is labelled po-exception, never a Critic pass; a blocker is never accepted; this skips ONLY this scope of this packet",
    ],
  };
}

/**
 * Clears the request. `mode` is what `readHumanApprovalMode` returned: only `chat` is chat, everything else (unset, invalid, unreadable, uncommitted, unknown) is
 * signature. Signature mode needs a detached proof by a trusted key (`trustAnchors` from the project's policy, never from the proof); chat mode records the
 * chat-attributed label and invents no `by`. Returns `{ ok: true, approval }`, the record for the private approval store, or `{ ok: false, code, message }`.
 */
export function clearCriticPoException({ request, mode, proof, trustAnchors, by = null, now = new Date() } = {}) {
  const exact = rederived(request);
  if (exact === null) return refuse("CPE-REQUEST-INVALID", "the exception request does not re-derive to its own digest");
  if (!(now instanceof Date) || !(now.getTime() < Date.parse(exact.expiresAt))) return refuse("CPE-EXPIRED", "the exception request has expired; write a new request");
  const base = { kind: CRITIC_PO_EXCEPTION_KIND, packetId: exact.packetId, featureId: exact.featureId, forCommit: exact.candidate.commit, forTree: exact.candidate.tree, base: exact.base,
    approvedAt: now.toISOString(), expiresAt: exact.expiresAt, intentSha256: exact.intentSha256, requestSha256: digestOf(exact), request: exact };
  const name = typeof by === "string" && by.trim() !== "" ? by.trim() : null;
  if (mode === "chat") {
    return Object.freeze({ ok: true, approval: { ...base, mode: CHAT_ATTRIBUTION_UNATTESTED, attribution: chatAttributionRecord({ kind: CRITIC_PO_EXCEPTION_KIND, by: name }), ...(name === null ? {} : { approvedBy: name }) } });
  }
  if (!object(proof)) return refuse("CPE-PROOF-REQUIRED", "signature mode needs the PO's detached proof over this request (po-human-approval.mjs sign-intent --request); the agent never signs");
  if (!Array.isArray(trustAnchors) || trustAnchors.length === 0) return refuse("CPE-NO-TRUST-ANCHOR", "no trust anchor is configured to verify the proof");
  const anchor = trustAnchors.find((entry) => entry?.keyReference === proof.keyReference);
  if (anchor === undefined) return refuse("CPE-PROOF-UNTRUSTED", "the proof's key is not a trusted key");
  const checked = verifyPoApprovalProof({ intent: exact.approvalIntent, trustPolicy: anchor, proof });
  if (checked.verified !== true) return refuse("CPE-PROOF-INVALID", "the proof does not verify over exactly this request");
  return Object.freeze({ ok: true, approval: { ...base, mode: "signature", criticalProof: { proofSha256: checked.proofSha256, keyReference: proof.keyReference }, ...(name === null ? {} : { approvedBy: name }) } });
}

/** The one optional fragment of the receipt (ADR 4a). */
export function poExceptionFragmentFor({ request, approval }) {
  return { approvalSha256: digestOf(approval), requestSha256: digestOf(request), mode: approval.mode, reason: request.reason, scope: request.scope, openFindings: request.openFindings };
}

/** The result fields a PO exception adds to a session result: the session, the independence value and the fragment. */
export function criticPoExceptionResultFields({ request, approval }) {
  return { session: { id: criticPoExceptionSessionId(request.intentSha256), freshContext: false, historyInherited: true, mayDelegate: false },
    independence: CRITIC_PO_EXCEPTION_INDEPENDENCE, poException: poExceptionFragmentFor({ request, approval }) };
}

/**
 * Does the stored approval bind exactly this receipt? `envelopes` are the private store's records of the kind (read by the caller), `now` the reader's clock and
 * `featureId` the feature the reader is acting for (optional). Typed refusals: CPE-APPROVAL-MISSING, -ALTERED (the record or the receipt's fragment differs from the digests
 * and from the request), -FOREIGN (a self-consistent record bound to another packet, range, tree or feature), -EXPIRED. Never throws.
 */
export function verifyCriticPoExceptionApproval({ receipt, packetId, envelopes, now = new Date(), featureId = null } = {}) {
  const fragment = receipt?.poException;
  if (!validPoExceptionFragment(fragment) || !object(receipt?.session)) return refuse("CPE-APPROVAL-ALTERED", "the receipt carries no valid PO exception fragment");
  // A second clearing of the same request (a rerun after a failed finalize) is a second record; the one the receipt's fragment names is the one that counts.
  const matching = (Array.isArray(envelopes) ? envelopes : []).map((envelope) => envelope?.approval)
    .filter((entry) => object(entry) && typeof entry.intentSha256 === "string" && criticPoExceptionSessionId(entry.intentSha256) === receipt.session.id);
  const approval = matching.find((entry) => digestOf(entry) === fragment.approvalSha256) ?? matching.at(-1);
  if (approval === undefined) return refuse("CPE-APPROVAL-MISSING", "no PO exception approval is recorded for this receipt");
  const request = approval.request;
  const modeLabel = object(approval.criticalProof) ? "signature" : CHAT_ATTRIBUTION_UNATTESTED;
  const same = (left, right) => canonical(left) === canonical(right);
  if (digestOf(approval) !== fragment.approvalSha256 || !object(request) || rederived(request) === null || digestOf(request) !== approval.requestSha256
    || approval.requestSha256 !== fragment.requestSha256 || approval.requestSha256 !== receipt.verdictSha256 || request.intentSha256 !== approval.intentSha256
    || approval.kind !== CRITIC_PO_EXCEPTION_KIND || approval.mode !== modeLabel || approval.mode !== fragment.mode || !PO_EXCEPTION_MODES.includes(approval.mode)
    || (approval.mode === "signature" ? !SHA256.test(approval.criticalProof?.proofSha256 ?? "") : approval.attribution?.mode !== CHAT_ATTRIBUTION_UNATTESTED)
    || !same(request.scope, fragment.scope) || request.reason !== fragment.reason || !same(request.openFindings, fragment.openFindings)
    || approval.packetId !== request.packetId || approval.featureId !== request.featureId || approval.forCommit !== request.candidate.commit
    || approval.forTree !== request.candidate.tree || approval.base !== request.base || approval.expiresAt !== request.expiresAt) {
    return refuse("CPE-APPROVAL-ALTERED", "the recorded PO exception approval differs from the receipt's fragment or from its own request");
  }
  if (request.packetId !== packetId || request.candidate.commit !== receipt.candidate?.commit || request.candidate.tree !== receipt.candidate?.tree
    || request.base !== receipt.reviewRange?.base || request.base !== receipt.candidate?.base || (featureId !== null && request.featureId !== featureId)) {
    return refuse("CPE-APPROVAL-FOREIGN", "the PO exception approval is bound to another packet, range, tree or feature");
  }
  if (!(now instanceof Date) || !(now.getTime() < Date.parse(approval.expiresAt))) return refuse("CPE-APPROVAL-EXPIRED", "the PO exception approval has expired; the PO has to clear a new request");
  return Object.freeze({ ok: true, fragment, approval });
}

export const CRITIC_PO_EXCEPTION_SPEC_SCHEMA = "pipeline.critic-po-exception-spec.v1";
/**
 * The one file the agent writes for both verbs of the finalizer (`po-exception-request`, `po-exception-finalize`): the ordinary finalize request of the packet plus the
 * exception's own inputs. The range and the candidate are NOT in it: they come from the admitted packet, so an exception can never name a range the packet does not hold.
 * The scope's `splitSha256` is filled from the packet's admission. `by` is optional and never invented.
 */
export function validPoExceptionSpec(spec) {
  const keys = ["schema", "featureId", "finalize", "scope", "reason", "openFindings", "expiresAt"];
  return object(spec) && closedShape(spec, Object.hasOwn(spec, "by") ? [...keys, "by"] : keys) && spec.schema === CRITIC_PO_EXCEPTION_SPEC_SCHEMA && object(spec.finalize)
    && (spec.by === undefined || (typeof spec.by === "string" && spec.by.trim() !== "" && spec.by.length <= 80 && !/[\u0000-\u001f\u007f]/u.test(spec.by)))
    && (closedShape(spec.scope, ["kind"]) ? spec.scope.kind === "round" : closedShape(spec.scope, ["kind", "entries"]) && spec.scope.kind === "entries" && Array.isArray(spec.scope.entries));
}

/**
 * The private approval store's records of this kind, oldest first, read with read-only calls (the writer and the store's own reader live in lib/critical-action-authorization.mjs; this is
 * the same layout and the same envelope check, so the receipt readers need no write module). An absent or unreadable store reads as none.
 */
export function readCriticPoExceptionEnvelopes(gitCommonDir) {
  const found = [];
  try {
    if (typeof gitCommonDir !== "string" || gitCommonDir === "") return found;
    const dir = join(resolve(gitCommonDir), "agent-pipeline", "critical-approvals", "approvals", CRITIC_PO_EXCEPTION_KIND);
    for (const name of readdirSync(dir).filter((entry) => entry.endsWith(".json") && !entry.startsWith(".")).sort()) {
      let envelope = null;
      try { envelope = JSON.parse(readFileSync(join(dir, name), "utf8")); } catch { envelope = null; }
      const approval = envelope?.approval;
      if (envelope?.schema === "pipeline.critical-approval-record.v1" && envelope.kind === CRITIC_PO_EXCEPTION_KIND && object(approval)
        && typeof approval.forCommit === "string" && approval.forCommit === envelope.forCommit && approval.approvedAt === envelope.approvedAt) found.push(envelope);
    }
  } catch { /* an absent or unreadable store is "nothing recorded" */ }
  return found;
}

/** What the finalizer prints for a round with the fragment: the report lines, and a policy decision that says what it is. Never a Critic pass. */
export function criticPoExceptionDisplay(fragment, reviewPass, roundDisplay = null) {
  return { ...(roundDisplay === null ? {} : roundDisplay), poException: { report: criticPoExceptionReportLines(fragment) },
    policyDecision: { reviewPass, reason: "the part covered by the PO exception was not reviewed by a Critic; its open findings stay open and it is not a Critic pass" } };
}

/**
 * Both verbs of the finalizer, with every effect passed in (the module stays a leaf): `packet` and `admission` are the admitted packet, `mode` what
 * `readHumanApprovalMode` returned, `readProof(path)`, `writeRequestFile(path, request)`, `writeApproval(approval)` and `finalize({ request, approval })` the call site's
 * file, store and finalizer effects. `po-exception-request` writes the request the PO clears; `po-exception-finalize` clears it (proof or chat record), stores the approval
 * and finalizes the packet with the exception. Returns `{ ok: true, status, ... }` or `{ ok: false, code, message }`.
 */
export function runCriticPoExceptionVerb({ verb, spec, packet, admission, mode, trustAnchors, readProof, writeRequestFile, writeApproval, readEnvelopes = () => [], finalize, now = new Date() } = {}) {
  if (!validPoExceptionSpec(spec)) return refuse("CPE-SPEC", "the PO exception spec is not the closed file (schema, featureId, finalize, scope, reason, openFindings, expiresAt and optionally by)");
  if (spec.scope.kind === "entries" && !SHA256.test(admission?.splitSha256 ?? "")) return refuse("CPE-SCOPE", "the scope entries needs a packet admitted with a split; use the scope round otherwise");
  const built = createCriticPoExceptionRequest({ featureId: spec.featureId, packetId: packet.packetId, base: packet.candidate.base,
    candidate: { commit: packet.candidate.commit, tree: packet.candidate.tree },
    scope: spec.scope.kind === "entries" ? { ...spec.scope, splitSha256: admission.splitSha256 } : spec.scope, reason: spec.reason, openFindings: spec.openFindings, expiresAt: spec.expiresAt });
  if (!built.ok) return built;
  const intent16 = built.request.intentSha256.slice(0, 16);
  const requestPath = `scratch/critic-po-exception-request-${intent16}.json`;
  const proofPath = `scratch/critic-po-exception-proof-${intent16}.json`;
  const readMode = mode === "chat" ? "chat" : "signature";
  if (verb === "po-exception-request") {
    writeRequestFile(requestPath, built.request);
    return { ok: true, status: "request-written", mode: readMode, requestPath, proofPath, intentSha256: built.request.intentSha256,
      next: readMode === "chat" ? "after the PO has said yes in the chat, run po-exception-finalize with the same spec file; it records the chat-attributed approval"
        : "hand the PO exactly this one line for their own terminal: po-human-approval.mjs sign-intent --repo-root <repo> --request <requestPath>; then run po-exception-finalize with the same spec file; do not change the tree in between" };
  }
  // A request cleared by an earlier run (an entries exception is cleared first, then merged, then finalized by a second run) is reused, never cleared twice: a consumed proof is single use.
  const existing = verifyClearedCriticPoException({ intentSha256: built.request.intentSha256, packetId: packet.packetId, envelopes: readEnvelopes(), now });
  let approval = existing.ok === true ? existing.approval : null;
  if (approval === null) {
    const cleared = clearCriticPoException({ request: built.request, mode: readMode, proof: readMode === "chat" ? undefined : readProof(proofPath), trustAnchors, by: spec.by ?? null, now });
    if (!cleared.ok) return cleared;
    const written = writeApproval(cleared.approval);
    if (written?.ok !== true) return refuse("CPE-APPROVAL-WRITE", `the approval could not be recorded (${written?.code ?? "unknown"}); a consumed proof is never reused, so a signature needs a fresh request`);
    approval = cleared.approval;
  }
  return { ok: true, status: "cleared", mode: approval.mode, finalization: finalize({ request: built.request, approval }) };
}

/**
 * The cleared exception of a request, before any receipt exists (the split merge takes it in place of the missing child verdicts): the stored approval of this intent must be
 * present, unaltered, bound to this packet and unexpired. Returns `{ ok: true, request, approval }` or the typed refusal of `verifyCriticPoExceptionApproval`.
 */
export function verifyClearedCriticPoException({ intentSha256, packetId, envelopes, now = new Date() } = {}) {
  const approval = (Array.isArray(envelopes) ? envelopes : []).map((envelope) => envelope?.approval).filter((entry) => object(entry) && entry.intentSha256 === intentSha256).at(-1);
  if (approval === undefined) return refuse("CPE-APPROVAL-MISSING", "no PO exception approval is recorded for this request");
  const request = approval.request;
  if (!object(request) || rederived(request) === null) return refuse("CPE-APPROVAL-ALTERED", "the recorded PO exception approval does not carry its own request");
  const receipt = { session: { id: criticPoExceptionSessionId(intentSha256) }, verdictSha256: digestOf(request), poException: poExceptionFragmentFor({ request, approval }),
    candidate: { base: request.base, commit: request.candidate.commit, tree: request.candidate.tree }, reviewRange: { base: request.base } };
  const checked = verifyCriticPoExceptionApproval({ receipt, packetId, envelopes: [{ approval }], now });
  return checked.ok === true ? Object.freeze({ ok: true, request, approval }) : checked;
}

/** The throwing form for the receipt readers (`CVL-CPE-APPROVAL-*` codes of the Critic/Verify lifecycle); returns the verified fragment. */
export function requireCriticPoException(input) {
  const checked = verifyCriticPoExceptionApproval(input);
  if (checked.ok !== true) { const error = new Error(checked.message); error.code = `CVL-${checked.code}`; throw error; }
  return checked.fragment;
}

/** The report line and the open findings every reader that prints the Critic result says for a receipt with the fragment (never "Critic pass"). */
export function criticPoExceptionReportLines(fragment) {
  const count = fragment.openFindings.length;
  const scope = fragment.scope.kind === "round" ? "scope: the whole round, no Critic review of this range was run" : `scope: entries ${fragment.scope.entries.join(", ")} of the admitted split (every other entry was reviewed by its own Critic)`;
  return [`Critic skipped by PO exception (${fragment.mode}): ${count} open findings`, scope, ...fragment.openFindings.map((finding) => `  ${finding.severity}: ${finding.title} (${finding.source}) - open`)];
}
