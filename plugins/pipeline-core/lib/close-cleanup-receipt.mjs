// SPDX-License-Identifier: SUL-1.0
//
// Producer logic for `pipeline.close-cleanup-receipt.v1` (candidate 16d).
//
// The close coordinator accepts a private cleanup receipt (5 keys) but nothing produced it, so `evidenceDigest` was whatever a
// consumer chose (the hash of a stored `session-cleanup.mjs status` output). That output lists the CLOSING session's own descriptor
// as `unavailable`: a still-running session cannot answer for itself, so the hash proved nothing about cleanup.
//
// Rule built here: the closing session's own descriptor (`claude-<session id>`, derived from the runtime environment, never typed)
// is excluded and named explicitly in the observation; every OTHER active descriptor counts. `complete` only when no other active
// descriptor remains, otherwise `uncertain` (which passes `cleanup-complete` but is refused by `closed-local`, CLOSE-CLEANUP).

import { createHash } from "node:crypto";

export const CLEANUP_OBSERVATION_SCHEMA = "pipeline.close-cleanup-observation.v1";
export const CLEANUP_RECEIPT_SCHEMA = "pipeline.close-cleanup-receipt.v1";

const SHA256 = /^[0-9a-f]{64}$/u;
const OID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u;
const OWNER_STATUSES = new Set(["live", "not-live", "reused", "unavailable", "unobserved"]);

const canonical = (value) => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
};

function refuse(message) {
  const error = new Error(message);
  error.code = "CLOSE-CLEANUP-RECEIPT";
  throw error;
}

/**
 * C73 S8 (AC-264, greenfield E1): the CLOSE-CLEANUP stop as the exact ordered commands, with the plugin script path, the real root and lifecycle id and the flags
 * each script takes (the stop used to name `<repository-root>` / `<id>` and a `status` verb with no flag). `listing` is the read-only orphan-archive plan
 * (`candidates` with their digest, `refusals` with their typed code) or null when it could not be read. Only an orphan of THIS runner gets an archive line; a live
 * session of another process is named and never archived; the closing session's own descriptor is left out. `<operator>` and `<reason>` stay placeholders
 * (EL-36: --by is never filled in here). Nothing is archived and no receipt is written by this text.
 */
export function closeCleanupStopText({ scripts, root, lifecycle, status, runner, ownSessionId, listing, lead = null, then = "rerun the identical command that stopped here" }) {
  const session = `node ${scripts}/session-cleanup.mjs`;
  const statusCommand = `${session} status --repo ${root}`;
  const entries = listing === null || listing === undefined ? null : [
    ...listing.candidates.map((entry) => ({ ...entry, orphan: true })),
    ...listing.refusals.map((entry) => ({ ...entry, orphan: false })),
  ].filter((entry) => entry.sessionId !== ownSessionId && entry.code !== "WT-ORPHAN-ARCHIVE-OWN-SESSION").sort((left, right) => (left.sessionId < right.sessionId ? -1 : 1));
  const lines = [];
  if (entries === null) lines.push(`other session descriptors may remain, and the listing could not be read: list them with ${statusCommand}; an orphan of this runner is archived with ${session} plan-archive-orphan --repo ${root} and the archive-orphan line it prints (the operator and the reason are yours to state)`);
  else if (entries.length > 0) {
    lines.push("other session descriptors remain (read just now):");
    for (const entry of entries.slice(0, 12)) {
      if (entry.orphan && entry.sessionId.startsWith(`${runner}-`) && (ownSessionId ?? null) === null) lines.push(`   - ${entry.sessionId} (owner ${entry.ownerStatus}): this closing session's own descriptor could not be derived, so this may be its own and no archive line is offered; if it belongs to another session, check it with ${statusCommand} and archive it with ${session} plan-archive-orphan --repo ${root}`);
      else if (entry.orphan && entry.sessionId.startsWith(`${runner}-`)) lines.push(`   - ${entry.sessionId} (orphan of this runner, owner ${entry.ownerStatus}): ${session} archive-orphan --repo ${root} --session-descriptor ${entry.sessionId} --expected-descriptor-sha256 ${entry.descriptorSha256} --by "<operator>" --reason "<reason>" (fill the two placeholders yourself; never a made-up name)`);
      else if (entry.orphan) lines.push(`   - ${entry.sessionId} (orphan of another runner, owner ${entry.ownerStatus}): not archived from this session; name it to the person who owns that runner`);
      else if (entry.ownerStatus === "live") lines.push(`   - ${entry.sessionId} (a live session of another process): end it where it runs; it is never archived`);
      else lines.push(`   - ${entry.sessionId} (${entry.code ?? "not archivable here"}): not archivable here; check it with ${statusCommand}`);
    }
    if (entries.length > 12) lines.push(`   - and ${entries.length - 12} more: ${statusCommand}`);
  }
  const steps = [...(lines.length === 0 ? [] : [lines.join("\n")]), `node ${scripts}/close-coordinator.mjs write-cleanup-receipt --root ${root} --lifecycle ${lifecycle}`, then];
  return `${lead ?? `a clean terminal/release transition requires confirmed cleanup; the cleanup status is "${status}"`}. Run these in order:\n${steps.map((step, index) => `${index + 1}. ${step}`).join("\n")}\nThe sessions that remain are listed with ${statusCommand}`;
}

/**
 * @param {{descriptors: Array<{sessionId: string, descriptorSha256: string, status: string}>,
 *          ownSessionId: string|null, candidateOid: string, candidateTree: string}} input
 * @returns {{observation: object, observationSha256: string, receipt: object}}
 */
export function buildCleanupReceipt({ descriptors, ownSessionId, candidateOid, candidateTree, ownSession = null }) {
  if (!Array.isArray(descriptors)) refuse("descriptor listing is invalid");
  if (!OID.test(candidateOid ?? "") || !OID.test(candidateTree ?? "")) refuse("candidate identity is invalid");
  if (ownSessionId !== null && (typeof ownSessionId !== "string" || ownSessionId === "")) refuse("own session id is invalid");
  const seen = new Set();
  for (const descriptor of descriptors) {
    if (!descriptor || typeof descriptor.sessionId !== "string" || descriptor.sessionId === ""
      || !SHA256.test(descriptor.descriptorSha256 ?? "") || !OWNER_STATUSES.has(descriptor.status)
      || seen.has(descriptor.sessionId)) refuse("descriptor entry is invalid");
    seen.add(descriptor.sessionId);
  }
  // LOOP-A2. An Antigravity close whose hook record is missing cannot name its own conversation, but the close was admitted by that
  // runner's hook, so the one Antigravity descriptor of the listing that answers `unavailable` (all a still-running session can say of
  // itself) is its own. The inference is labelled in what the digest binds. Several are never guessed between: they are named instead.
  const antigravity = ownSessionId === null && ownSession?.runner === "antigravity"
    ? descriptors.filter((descriptor) => descriptor.sessionId.startsWith("antigravity-")).map((descriptor) => descriptor.sessionId).sort()
    : [];
  if (antigravity.length === 1 && descriptors.find((descriptor) => descriptor.sessionId === antigravity[0]).status === "unavailable") {
    ownSessionId = antigravity[0];
    ownSession = { ...ownSession, derivation: "inferred-single-antigravity-descriptor", reason: "no hook record for this close; the only antigravity session descriptor, answering unavailable as a running session does for itself, is taken as the closing conversation (inferred, not observed)" };
  }
  const own = ownSessionId === null ? null : descriptors.find((descriptor) => descriptor.sessionId === ownSessionId) ?? null;
  const others = descriptors
    .filter((descriptor) => descriptor.sessionId !== ownSessionId)
    .map(({ sessionId, descriptorSha256, status }) => ({ sessionId, descriptorSha256, status }))
    .sort((left, right) => (left.sessionId < right.sessionId ? -1 : 1));
  const observation = {
    schema: CLEANUP_OBSERVATION_SCHEMA,
    candidateOid,
    candidateTree,
    // Named, never silent: the exclusion is part of what the digest binds.
    excludedOwnSession: own === null ? null : { sessionId: own.sessionId, descriptorSha256: own.descriptorSha256, status: own.status },
    ownSessionDerived: ownSessionId !== null,
    // 17: the runner that derived (or failed to derive) the own session is part of what the digest binds, so a receipt cannot be
    // re-read as if another runner's rule had produced it. Absent for a caller that does not say (the 16d callers).
    ...(ownSession === null ? {} : { runner: ownSession.runner, ownSessionDerivation: ownSession.derivation, ownSessionReason: ownSession.reason }),
    otherActiveDescriptors: others,
  };
  const observationSha256 = createHash("sha256").update(canonical(observation)).digest("hex");
  // A typed result for the case the old text got wrong: the own session could not be derived, so the closing session's own
  // descriptor (if it has one) is among the "others". That is not "other sessions remain"; the person has to know which it is.
  const ownSessionCode = ownSessionId === null && others.length > 0 && ownSession !== null ? "CLOSE-CLEANUP-OWN-SESSION-UNDERIVED" : null;
  const named = ownSessionCode !== null && antigravity.length > 0;
  return {
    observation,
    observationSha256,
    ownSessionCode,
    // The own-session record that was really used, so a caller prints the inferred derivation and not the one it passed in.
    ownSession,
    ...(!named ? {} : {
      ownSessionCandidates: antigravity,
      ownSessionHint: `${antigravity.length} active antigravity session descriptor(s) exist (${antigravity.join(", ")}) and the closing conversation could not be told among them, so none is excluded. Run write-cleanup-receipt directly as a shell command (not inside another script): the Antigravity hook records the conversation of a command that names close-coordinator.mjs or finish-feature.mjs, and the receipt then excludes exactly that one. Otherwise check them with session-cleanup.mjs status, end or clear every one that is not this conversation, and write the receipt again.`,
    }),
    receipt: {
      schema: CLEANUP_RECEIPT_SCHEMA,
      status: others.length === 0 ? "complete" : "uncertain",
      evidenceDigest: observationSha256,
      candidateOid,
      candidateTree,
    },
  };
}
