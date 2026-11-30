// SPDX-License-Identifier: SUL-1.0
/**
 * Pure result and receipt layer of scripts/session-critic-finalizer.mjs (candidate 33, layering slice C33-L3CR1): the session Critic result
 * schema, the verdict gate, the result validator and the receipt projection, moved here byte-identically so that lib files no longer import
 * the script. The script imports from this file and re-exports every name it exported before.
 */
import { readFileSync } from "node:fs";
import { validateAgainstSchema } from "./schema-lite.mjs";
import { criticRoundPassed } from "./critic-round-pass.mjs";
import { SESSION_PACKET_BINDING_SCHEMA, canonicalJson, packetDigestMatches, sha256 } from "./critic-packet-preflight-read.mjs";
import { SESSION_CRITIC_RECEIPT_SCHEMA, SESSION_CRITIC_ASSURANCE, SHA256, PO_EXCEPTION_SESSION_ID, exact, fail, independenceFlagsConsistent, validPoExceptionFragment, validUnreviewedEntries } from "./session-critic-finalizer-read.mjs";

export const SESSION_CRITIC_RESULT_SCHEMA = "pipeline.session-critic-result.v1";
const VERDICT_SCHEMA = JSON.parse(readFileSync(new URL("../scripts/critic-verdict.schema.json", import.meta.url), "utf8"));
const RESULT_KEYS = Object.freeze(["schema", "packetId", "packetDigest", "session", "candidate", "reviewRange", "rulesetSha", "assurance", "verdict"]);
export function assertVerdict(verdict) {
  const result = validateAgainstSchema(verdict, VERDICT_SCHEMA);
  if (!result.valid) fail("SCF-VERDICT-SCHEMA");
  const blocking = verdict.findings.some(({ severity }) => severity === "blocker" || severity === "major");
  if (verdict.pass && (blocking || verdict.briefing_violations.length > 0 || verdict.trajectory_verdict !== "consistent")) {
    fail("SCF-VERDICT-CONTRADICTION");
  }
  return verdict;
}

export function validateResult(result, packet, packetDigest = sha256(canonicalJson(packet))) {
  const sessionBinding = packet.request.sessionBinding;
  // C33A: a PO exception result carries the optional fragment; a round-scope one has no verdict at all (no Critic ran), an entries-scope one keeps the merged verdict of the returned entries.
  const exception = result?.poException;
  const verdictless = exception?.scope?.kind === "round";
  if (!exact(result, [...(verdictless ? RESULT_KEYS.filter((key) => key !== "verdict") : RESULT_KEYS), ...["independence", "splitSha256", "poException", "unreviewedEntries", "rulesetId"].filter((key) => Object.hasOwn(result ?? {}, key))]) || !(result.splitSha256 === undefined || SHA256.test(result.splitSha256)) || result.schema !== SESSION_CRITIC_RESULT_SCHEMA
    // C66 TF1: recorded unreviewed entries belong to a split round with a verdict, are well formed and make the round a non-pass (an unreviewed entry is never treated as passed).
    || (Object.hasOwn(result, "unreviewedEntries") && (!validUnreviewedEntries(result.unreviewedEntries) || result.splitSha256 === undefined || verdictless || result.verdict?.pass !== false))
    || result.packetId !== packet.packetId || result.packetDigest !== packetDigest
    || !exact(sessionBinding, Object.hasOwn(sessionBinding ?? {}, "modelRole")
      ? ["schema", "sessionId", "preflightSha256", "assurance", "freshContext", "historyInherited", "mayDelegate", "modelRole"]
      : ["schema", "sessionId", "preflightSha256", "assurance", "freshContext", "historyInherited", "mayDelegate"])
    || sessionBinding.schema !== SESSION_PACKET_BINDING_SCHEMA
    || !exact(result.session, ["id", "freshContext", "historyInherited", "mayDelegate"])
    || (exception === undefined ? result.session.id !== sessionBinding.sessionId : !validPoExceptionFragment(exception) || !PO_EXCEPTION_SESSION_ID.test(result.session.id))
    || !independenceFlagsConsistent(result.independence, result.session, exception !== undefined)
    || result.session.mayDelegate !== false
    || packet.route.projectionDigest !== sessionBinding.preflightSha256
    || packet.route.assurance !== sessionBinding.assurance
    || canonicalJson(result.candidate) !== canonicalJson({ base: packet.candidate.base, commit: packet.candidate.commit, tree: packet.candidate.tree })
    || canonicalJson(result.reviewRange) !== canonicalJson({ base: packet.diff.base, commit: packet.diff.commit, diffSha256: packet.diff.sha256 })
    || result.rulesetSha !== packet.ruleset.oid || result.assurance !== SESSION_CRITIC_ASSURANCE
    // C72 W3-K3 (C55): the loaded ruleset id is a field of its own (never the object id above): the result carries it exactly when the packet does, and equal to it.
    || Object.hasOwn(result, "rulesetId") !== (packet.ruleset.id !== undefined) || (packet.ruleset.id !== undefined && result.rulesetId !== packet.ruleset.id)) fail("SCF-RESULT-BINDING");
  if (!verdictless) assertVerdict(result.verdict);
  return result;
}
export function receiptFor(result) {
  const exception = result.poException;
  return Object.freeze({
    schema: SESSION_CRITIC_RECEIPT_SCHEMA,
    packetId: result.packetId,
    packetDigest: result.packetDigest,
    session: result.session,
    candidate: result.candidate,
    reviewRange: result.reviewRange,
    rulesetSha: result.rulesetSha,
    ...(Object.hasOwn(result, "rulesetId") ? { rulesetId: result.rulesetId } : {}),
    assurance: result.assurance,
    // C33A: a PO exception receipt binds the digest of the exception request as its verdict digest; the exception never overrules the real verdict of the entries that did return.
    verdictSha256: exception === undefined ? sha256(canonicalJson(result.verdict)) : exception.requestSha256,
    findingCount: (result.verdict?.findings.length ?? 0) + (exception?.openFindings.length ?? 0),
    reviewPass: exception?.scope.kind === "round" ? true : Object.hasOwn(result, "unreviewedEntries") ? false : criticRoundPassed(result.verdict),
    ...(Object.hasOwn(result, "independence") ? { independence: result.independence } : {}),
    ...(Object.hasOwn(result, "splitSha256") ? { splitSha256: result.splitSha256 } : {}),
    ...(Object.hasOwn(result, "unreviewedEntries") ? { unreviewedEntries: result.unreviewedEntries } : {}),
    ...(exception === undefined ? {} : { poException: exception }),
  });
}

/** Pure validation only; this does not consume a packet or authorize review. */
export function validateSessionCriticResult(result, packet) {
  // A result of the previous build binds the normalized-view digest of a legacy packet; accept it only for the SAME packet.
  const stored = packetDigestMatches(packet, result?.packetDigest) ? result.packetDigest : undefined;
  return validateResult(result, packet, stored);
}

/** Pure receipt projection only; durable consumed readback remains required. */
export function sessionCriticReceiptForResult(result) {
  return receiptFor(result);
}
