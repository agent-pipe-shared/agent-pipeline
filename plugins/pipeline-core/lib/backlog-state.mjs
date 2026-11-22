// SPDX-License-Identifier: SUL-1.0

import { createHash } from "node:crypto";
import { AFK_REPAIR_ACTOR, AFK_REPAIR_DATE, AFK_REPAIR_ID, AFK_REPAIR_REASON, BACKLOG_STATUSES, FORWARD_TRANSITIONS, HASH, INDEX_SCHEMA, ITEM_HASH_AMENDMENT_ACTOR, ITEM_HASH_AMENDMENT_KIND, ITEM_HASH_AMENDMENT_TARGETS, ITEM_HASH_RESCOPE_SCOPES, ITEM_ID, MANAGED_ONBOARDING_REPAIR_ID, OID, PRE_PUBLIC_CORE_REACHABILITY_ACTOR, PRE_PUBLIC_CORE_REACHABILITY_KIND, PRE_PUBLIC_CORE_REACHABILITY_TARGETS, REACHABILITY_REPAIR_ACTOR, REACHABILITY_REPAIR_TARGETS, SAFE_REPOSITORY_PATH, TRANSITION_SCHEMA, asString, isPlainObject, isTriageDeferred, own, transitionHash, validDate, validateBacklogItem } from "./backlog-state-support-1.mjs";
import { validateTransitionLedger } from "./backlog-state-support-2.mjs";

export { BACKLOG_SPRINTS, BACKLOG_SPRINT_DECLARATIONS, BACKLOG_SPRINT_NONE, BACKLOG_STATUSES, BACKLOG_TYPES, EVIDENCE_AMENDMENT_SCHEMA, INDEX_SCHEMA, ITEM_HASH_AMENDMENT_KIND, ITEM_HASH_AMENDMENT_TARGETS, ITEM_HASH_RESCOPE_AMENDMENT_SCHEMA, ITEM_SCHEMA, PRE_PUBLIC_CORE_REACHABILITY_KIND, PRE_PUBLIC_CORE_REACHABILITY_TARGETS, PROJECT_CLOSURE_READBACK_SCHEMA, SENTINEL_RECOVERY_CATALOG_SCHEMA, TRANSITION_SCHEMA, TRANSITION_V2_SCHEMA, canonicalJson, isTriageDeferred, itemPreTriageContent, parseBacklogItem, parseTransitionLedger, renderBacklogItem, transitionHash, validateBacklogEvidenceAmendment, validateBacklogItem, validateProjectClosureReadback, validateSentinelRecoveryCatalog } from "./backlog-state-support-1.mjs";
export { validateTransitionLedger, validateTransitionShape } from "./backlog-state-support-2.mjs";

/**
 * QG-06 severity table (guardrails/quality-gates.md). Owner: Pipeline
 * maintainers (Elephant role, docs/operating-model.md §2); no expiry — this
 * is a permanent, structural consequence of the ledger's append-only design,
 * never a temporary exception. Introduced by NVA-LEDGER-B (2026-08-16).
 *
 * `loadBacklogState` moves the gate from "reject the past" to "reject bad
 * writes": a finding about an ALREADY-APPENDED ledger event is unfixable by
 * construction — the entry can never be edited without breaking the hash
 * chain — so re-flagging it as blocking on every Verify run only ever ends in
 * a hand-pinned exception or a proposal to weaken a mechanism (both already
 * happened once, `f3ac7cfd`). Only the two narrow patterns below are DRIFT
 * (reported, never blocking); every other finding — including one this table
 * does not recognise — is INTEGRITY (fail-closed default).
 */
export const BACKLOG_FINDING_SEVERITY = Object.freeze({ INTEGRITY: "integrity", DRIFT: "drift" });

// A ledger event's evidence.commit can fail for two reasons that depend on
// state OUTSIDE the ledger's own content, and that can drift independently
// of it: local Git object availability (gc, shallow clone, an ancestor
// pruned by a sanctioned history rewrite) and a format rule (full lowercase
// OID) that tightened after older entries were already written. Neither is
// evidence of tampering with the ledger itself, and the ledger can never be
// edited to comply after the fact — so this stays reported, never blocking.
const DRIFT_LEDGER_COMMIT_FINDING = /^ledger event \d+: evidence\.commit (?:is not a reachable local Git commit|must be a full lowercase Git commit OID)$/u;

// An item's closure_commit cross-check against its own final ledger event can
// fail for two findings that must NOT share one verdict: a forged or
// hand-edited closure_commit (real tampering, INTEGRITY) versus a mismatch
// that is the direct, structural side effect of that SAME final event's
// evidence.commit already being DRIFT above — nothing new was tampered with,
// the drifted value simply stopped matching. classifyBacklogFindings links
// the two using the ledger's own event data (which final event closed which
// item), never the finding text alone.
const CLOSURE_COMMIT_CROSSCHECK_FINDING = /^items: (.+) closure_commit must equal its final ledger evidence\.commit$/u;

// Fixed once, at the highest sequence number present in
// backlog/transitions.ndjson when NVA-LEDGERCUTOFF-2 landed (2026-08-16), and
// never moved afterward. A DRIFT_LEDGER_COMMIT_FINDING on a ledger event at or
// below this sequence keeps its DRIFT verdict — the historical admission this
// table exists for. The identical finding shape on any event ABOVE the cutoff
// classifies INTEGRITY instead: "reject the past" already moved to "reject bad
// writes" for events appended going forward, not only for the ones the
// candidate-event validator in reconcile-backlog-ledger.mjs happens to see. It
// lives here (the checking code), not in the ledger data, precisely so a
// future writer or rebuild cannot silently move it forward to re-admit a new
// integrity violation as DRIFT. See
// backlog/items/2026-08-16-ledger-drift-classification-has-no-reachability-cutoff.md
// (Triage: cutoff lives in the checking script).
export const LEDGER_DRIFT_CUTOFF_SEQUENCE = 1000;

// The 2026-09-15 PO disposition admits only the first eight of these immutable ledger
// identities, and D222 (2026-10-31) the last two. Keeping them beside the severity decision, rather than moving
// the cutoff, preserves the fail-closed rule for every lookalike event.
export const PO_ACCEPTED_LOST_RECONCILIATION_EVENTS = Object.freeze([
  { sequence: 1855, id: "pipeline.a-closed-result-can-be-amended-after-close-with-no-detection-and-no-repair", from: null, to: "open", at: "2026-09-13", actor: "backlog-reconciliation", reason: "Record in the ledger the status this backlog item file already asserts. The item file is the pre-existing record; this entry claims no implementation, no review, and no closure of its own.", previousHash: "e5c5e675d4d3e2d2237829b4b86024382c82dcdd83062c25baac5e41a6f0718e", entryHash: "91f95de6d0d8984b09df595f73fc579ab3124a96ed38a33d79d2f151d490d394", evidence: { commit: "0ad46d68b277dc8dfc3c9f74bb8edabf14054c2f", kind: "item-file-reconciliation", reference: "backlog/items/2026-08-27-a-closed-result-can-be-amended-after-close-with-no-detection-and-no-repair.md" } },
  { sequence: 1856, id: "pipeline.a-fresh-clone-loses-all-machine-local-pipeline-state-with-no-provisioning-readback", from: null, to: "open", at: "2026-09-13", actor: "backlog-reconciliation", reason: "Record in the ledger the status this backlog item file already asserts. The item file is the pre-existing record; this entry claims no implementation, no review, and no closure of its own.", previousHash: "91f95de6d0d8984b09df595f73fc579ab3124a96ed38a33d79d2f151d490d394", entryHash: "cdb4c9e93b3fb35d24f934f181564277252dcf650268e5bdc43d0309243aaac6", evidence: { commit: "0ad46d68b277dc8dfc3c9f74bb8edabf14054c2f", kind: "item-file-reconciliation", reference: "backlog/items/2026-08-27-a-fresh-clone-loses-all-machine-local-pipeline-state-with-no-provisioning-readback.md" } },
  { sequence: 1857, id: "pipeline.critic-dispatches-cannot-persist-their-scratch-notes", from: null, to: "open", at: "2026-09-13", actor: "backlog-reconciliation", reason: "Record in the ledger the status this backlog item file already asserts. The item file is the pre-existing record; this entry claims no implementation, no review, and no closure of its own.", previousHash: "cdb4c9e93b3fb35d24f934f181564277252dcf650268e5bdc43d0309243aaac6", entryHash: "a45d136dfb10b48c364009de6ac260a8f6018fd38776000b94adcd1116dc6d1a", evidence: { commit: "0ad46d68b277dc8dfc3c9f74bb8edabf14054c2f", kind: "item-file-reconciliation", reference: "backlog/items/2026-08-27-critic-dispatches-cannot-persist-their-scratch-notes.md" } },
  { sequence: 1858, id: "pipeline.discard-feature-writes-a-state-the-cleanup-observer-rejects-and-strands-the-session", from: null, to: "open", at: "2026-09-13", actor: "backlog-reconciliation", reason: "Record in the ledger the status this backlog item file already asserts. The item file is the pre-existing record; this entry claims no implementation, no review, and no closure of its own.", previousHash: "a45d136dfb10b48c364009de6ac260a8f6018fd38776000b94adcd1116dc6d1a", entryHash: "544c6272e321d24a3d8c732d25712652e33b4f30c05c3bea0d2a4d0621077386", evidence: { commit: "0ad46d68b277dc8dfc3c9f74bb8edabf14054c2f", kind: "item-file-reconciliation", reference: "backlog/items/2026-08-27-discard-feature-writes-a-state-the-cleanup-observer-rejects-and-strands-the-session.md" } },
  { sequence: 1859, id: "pipeline.no-sanctioned-dispatch-trailer-form-exists-for-direct-elephant-design-commits", from: null, to: "open", at: "2026-09-13", actor: "backlog-reconciliation", reason: "Record in the ledger the status this backlog item file already asserts. The item file is the pre-existing record; this entry claims no implementation, no review, and no closure of its own.", previousHash: "544c6272e321d24a3d8c732d25712652e33b4f30c05c3bea0d2a4d0621077386", entryHash: "cce9ddba3b1d36cf18576929e552490b17d0a214abf8be0ad1e73c312526706e", evidence: { commit: "0ad46d68b277dc8dfc3c9f74bb8edabf14054c2f", kind: "item-file-reconciliation", reference: "backlog/items/2026-08-27-no-sanctioned-dispatch-trailer-form-exists-for-direct-elephant-design-commits.md" } },
  { sequence: 1860, id: "pipeline.set-feature-to-submit-plan-is-not-closed-without-a-coordinator-only-continuity-init", from: null, to: "open", at: "2026-09-13", actor: "backlog-reconciliation", reason: "Record in the ledger the status this backlog item file already asserts. The item file is the pre-existing record; this entry claims no implementation, no review, and no closure of its own.", previousHash: "cce9ddba3b1d36cf18576929e552490b17d0a214abf8be0ad1e73c312526706e", entryHash: "1663d63a4cabf1f75fad84f012936d18e3e76a5f6b4db962f581727d9c67b2ce", evidence: { commit: "0ad46d68b277dc8dfc3c9f74bb8edabf14054c2f", kind: "item-file-reconciliation", reference: "backlog/items/2026-08-27-set-feature-to-submit-plan-is-not-closed-without-a-coordinator-only-continuity-init.md" } },
  { sequence: 1861, id: "pipeline.design-phase-prd-and-spec-are-frozen-by-their-own-continuity-binding", from: null, to: "open", at: "2026-09-13", actor: "backlog-reconciliation", reason: "Record in the ledger the status this backlog item file already asserts. The item file is the pre-existing record; this entry claims no implementation, no review, and no closure of its own.", previousHash: "1663d63a4cabf1f75fad84f012936d18e3e76a5f6b4db962f581727d9c67b2ce", entryHash: "0608da8f9ca0a671a75c2a92881018b6fa27f99eb32f99b814ed3f17848b5af1", evidence: { commit: "0ad46d68b277dc8dfc3c9f74bb8edabf14054c2f", kind: "item-file-reconciliation", reference: "backlog/items/2026-08-28-a-design-phase-prd-and-spec-are-frozen-by-their-own-continuity-binding.md" } },
  { sequence: 1862, id: "pipeline.attended-po-acknowledge-gate-defaults-to-an-unsatisfiable-runner", from: null, to: "open", at: "2026-09-13", actor: "backlog-reconciliation", reason: "Record in the ledger the status this backlog item file already asserts. The item file is the pre-existing record; this entry claims no implementation, no review, and no closure of its own.", previousHash: "0608da8f9ca0a671a75c2a92881018b6fa27f99eb32f99b814ed3f17848b5af1", entryHash: "70de58bddf4bc51c7021f23e08224b3e2d8b1891920135d6faa3ba1952d30a46", evidence: { commit: "0ad46d68b277dc8dfc3c9f74bb8edabf14054c2f", kind: "item-file-reconciliation", reference: "backlog/items/2026-08-28-the-attended-po-acknowledge-gate-defaults-to-a-runner-that-cannot-satisfy-it.md" } },
  // D222 (PO, 2026-10-31): two further reconciliation events whose evidence commit is no longer reachable are accepted by exact identity.
  { sequence: 2356, id: "pipeline.codex-bootstrap-in-the-typed-next-action", from: "open", to: "in_progress", at: "2026-10-22", actor: "backlog-reconciliation", reason: "Record in the ledger the status this backlog item file already asserts. The item file is the pre-existing record; this entry claims no implementation, no review, and no closure of its own.", previousHash: "bafed581403d7ff1bf1771a0339a979b32d72c953e3544a45803d6af6292a668", entryHash: "408eee1b0b37650727aa368c159db00e114ed37270ea6dcfd21945a64ebd3eec", evidence: { commit: "26753c180ab24200205d77bf4cf4bee2f66f3eba", kind: "item-file-reconciliation", reference: "backlog/items/2026-10-08-codex-bootstrap-in-the-typed-next-action.md" } },
  { sequence: 2358, id: "pipeline.second-writer-check-skips-a-worktree-isolation-that-may-not-be-granted", from: null, to: "open", at: "2026-10-22", actor: "backlog-reconciliation", reason: "Record in the ledger the status this backlog item file already asserts. The item file is the pre-existing record; this entry claims no implementation, no review, and no closure of its own.", previousHash: "5515f6eb1522093c27466fd6d50c95c375967af5d41272a414198a3af704973b", entryHash: "996af27bd591cd493b2a65fac3c155261a4f712e3954862a57e70fdc63c90499", evidence: { commit: "26753c180ab24200205d77bf4cf4bee2f66f3eba", kind: "item-file-reconciliation", reference: "backlog/items/2026-10-22-second-writer-check-skips-a-worktree-isolation-that-may-not-be-granted.md" } },
]);

export function isPoAcceptedLostReconciliationEvent(event, physicalIndex) {
  const accepted = PO_ACCEPTED_LOST_RECONCILIATION_EVENTS.find(({ sequence }) => sequence === physicalIndex + 1);
  if (accepted === undefined) return false;
  return event?.schema === "pipeline.backlog-transition.v1"
    && event.sequence === accepted.sequence
    && event.id === accepted.id
    && event.from === accepted.from
    && event.to === accepted.to
    && event.at === accepted.at
    && event.actor === accepted.actor
    && event.reason === accepted.reason
    && event.previousHash === accepted.previousHash
    && event.entryHash === accepted.entryHash
    && event.evidence?.commit === accepted.evidence.commit
    && event.evidence?.kind === accepted.evidence.kind
    && event.evidence?.reference === accepted.evidence.reference;
}

function classifyBacklogFinding(finding) {
  return DRIFT_LEDGER_COMMIT_FINDING.test(finding) ? BACKLOG_FINDING_SEVERITY.DRIFT : BACKLOG_FINDING_SEVERITY.INTEGRITY;
}

/**
 * Classify every finding `loadBacklogState` can produce into INTEGRITY
 * (blocking) or DRIFT (reported, never blocking). `events` supplies the
 * ledger context needed to (a) resolve a DRIFT-shaped finding's actual ledger
 * sequence against LEDGER_DRIFT_CUTOFF_SEQUENCE, and (b) link a closure_commit
 * cross-check finding to the drifted evidence.commit that caused it — see
 * CLOSURE_COMMIT_CROSSCHECK_FINDING. A finding this function does not
 * otherwise recognise defaults to INTEGRITY.
 */
export function classifyBacklogFindings(findings, { events = [] } = {}) {
  const driftSequences = new Set();
  const direct = findings.map((finding) => {
    let severity = classifyBacklogFinding(finding);
    if (severity === BACKLOG_FINDING_SEVERITY.DRIFT) {
      const sequenceMatch = /^ledger event (\d+):/u.exec(finding);
      const physicalIndex = sequenceMatch ? Number(sequenceMatch[1]) - 1 : -1;
      const eventSequence = events[physicalIndex]?.sequence;
      const sequence = Number.isSafeInteger(eventSequence) ? eventSequence : Number(sequenceMatch?.[1]);
      if (Number.isSafeInteger(sequence) && sequence > LEDGER_DRIFT_CUTOFF_SEQUENCE
        && !isPoAcceptedLostReconciliationEvent(events[physicalIndex], physicalIndex)) {
        severity = BACKLOG_FINDING_SEVERITY.INTEGRITY;
      } else if (Number.isSafeInteger(sequence)) {
        driftSequences.add(sequence);
      }
    }
    return { finding, severity };
  });
  // The sequence of the LAST (non reachability-amendment) event recorded for
  // each item id — the same "final event" validateTransitionLedger itself
  // binds closure_commit against above.
  const finalEventSequenceById = new Map();
  for (const event of events) {
    if (isPlainObject(event) && typeof event.id === "string"
      && event?.evidence?.kind !== "reachability-amendment" && Number.isSafeInteger(event.sequence)) {
      finalEventSequenceById.set(event.id, event.sequence);
    }
  }
  return direct.map(({ finding, severity }) => {
    if (severity === BACKLOG_FINDING_SEVERITY.DRIFT) return { finding, severity };
    const match = CLOSURE_COMMIT_CROSSCHECK_FINDING.exec(finding);
    if (!match) return { finding, severity };
    const finalSequence = finalEventSequenceById.get(match[1]);
    const causedByDrift = finalSequence !== undefined && driftSequences.has(finalSequence);
    return causedByDrift ? { finding, severity: BACKLOG_FINDING_SEVERITY.DRIFT } : { finding, severity };
  });
}

function markdownCell(value) {
  return String(value ?? "—").replaceAll("|", "\\|").replaceAll("\n", " ");
}

/** Return deterministic projections from already validated item/ledger data. */
export function projectBacklog(items, events) {
  const ordered = [...items].sort((left, right) => left.metadata.id.localeCompare(right.metadata.id));
  const counts = Object.fromEntries(BACKLOG_STATUSES.map((status) => [status, 0]));
  const projectedItems = ordered.map(({ metadata, body }) => {
    counts[metadata.status] += 1;
    const output = {
      id: metadata.id,
      status: metadata.status,
      type: metadata.type,
      owner: metadata.owner,
      created: metadata.created,
      source: metadata.source,
      deferred: isTriageDeferred(body),
    };
    if (own(metadata, "tracking")) output.tracking = metadata.tracking;
    if (own(metadata, "due")) output.due = metadata.due;
    if (own(metadata, "sprint")) output.sprint = metadata.sprint;
    if (metadata.status === "closed") {
      output.closedAt = metadata.closed_at;
      output.closureRepository = metadata.closure_repository;
      output.closureCommit = metadata.closure_commit;
      output.closureEvidence = metadata.closure_evidence;
      if (own(metadata, "closure_readback")) output.closureReadback = metadata.closure_readback;
    }
    return output;
  });
  const index = {
    schema: INDEX_SCHEMA,
    generatedFrom: {
      items: "backlog/items/*.md",
      ledger: "backlog/transitions.ndjson",
      transitionHead: events.length === 0 ? null : events.at(-1).entryHash,
    },
    counts,
    items: projectedItems,
  };
  const status = [
    "# Backlog status",
    "",
    "> Generated from `backlog/items/*.md` and `backlog/transitions.ndjson`; do not edit manually.",
    "> Item status is operational work tracking, never the active feature lifecycle authority.",
    "",
    "| ID | Status | Type | Owner | Sprint | Created | Due | Tracking |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ...projectedItems.map((item) => `| ${markdownCell(item.id)} | ${markdownCell(item.status)} | ${markdownCell(item.type)} | ${markdownCell(item.owner)} | ${markdownCell(item.sprint)} | ${markdownCell(item.created)} | ${markdownCell(item.due)} | ${markdownCell(item.tracking)} |`),
    "",
    "## Counts",
    "",
    ...BACKLOG_STATUSES.map((status) => `- ${status}: ${counts[status]}`),
    "",
  ].join("\n");
  return { index, indexText: `${JSON.stringify(index, null, 2)}\n`, statusText: status };
}

/**
 * Build, but never write, one valid forward status transition.  The I/O layer
 * persists this exact plan as an all-or-nothing transaction.
 */
export function planBacklogTransition(items, events, input) {
  const errors = [];
  const { id, to, at, actor, reason, evidence, closure = null } = input ?? {};
  const index = items.findIndex((item) => item?.metadata?.id === id);
  if (index === -1) return { ok: false, errors: [`transition: unknown item id ${id}`], items, events, projection: null };
  const original = items[index];
  const from = original.metadata.status;
  if (!(FORWARD_TRANSITIONS[from] ?? []).includes(to)) errors.push(`transition: ${from} may only move to ${(FORWARD_TRANSITIONS[from] ?? []).join(" or ") || "no further status"}`);
  if (!validDate(asString(at))) errors.push("transition: at must be an ISO calendar date");
  if (!ITEM_ID.test(asString(actor))) errors.push("transition: actor must be a lowercase stable identifier");
  if (asString(reason).trim().length === 0) errors.push("transition: reason must be non-empty");
  if (!isPlainObject(evidence)) errors.push("transition: evidence must be an object");
  if (to === "closed" && !isPlainObject(closure)) errors.push("transition: closing requires closure repository, commit, and evidence");
  if (errors.length > 0) return { ok: false, errors, items, events, projection: null };

  const metadata = { ...original.metadata, status: to };
  if (to === "closed") {
    Object.assign(metadata, {
      closed_at: closure.closedAt,
      closure_repository: closure.repository,
      closure_commit: closure.commit,
      closure_evidence: closure.evidence,
    });
    if (closure.readback !== undefined && closure.readback !== null) metadata.closure_readback = closure.readback;
  }
  const updated = { ...original, metadata };
  errors.push(...validateBacklogItem(updated));
  const event = {
    schema: TRANSITION_SCHEMA,
    sequence: events.length + 1,
    id,
    from,
    to,
    at,
    actor,
    reason,
    evidence,
    previousHash: events.length === 0 ? null : events.at(-1).entryHash,
    entryHash: "",
  };
  event.entryHash = transitionHash(event);
  const nextItems = [...items];
  nextItems[index] = updated;
  const nextEvents = [...events, event];
  // The gate rejects bad WRITES, not the past: a tolerated pre-existing DRIFT
  // finding elsewhere in the ledger (see classifyBacklogFindings) must not
  // block this append. Route through the same classify-then-filter pattern
  // checkBacklogState uses instead of pushing validateTransitionLedger's raw
  // output straight into blocking errors.
  const classified = classifyBacklogFindings(validateTransitionLedger(nextEvents, nextItems), { events: nextEvents });
  errors.push(...classified.filter((entry) => entry.severity === BACKLOG_FINDING_SEVERITY.INTEGRITY).map((entry) => entry.finding));
  const projection = errors.length === 0 ? projectBacklog(nextItems, nextEvents) : null;
  return { ok: errors.length === 0, errors, items: nextItems, events: nextEvents, event, projection };
}

/** Add evidence to an already-closed item without reopening or rewriting history. */
export function planBacklogEvidenceAmendment(items, events, input) {
  const errors = [];
  const { id, at, actor, reason, evidence, closure } = input ?? {};
  const index = items.findIndex((entry) => entry?.metadata?.id === id);
  if (index === -1) return { ok: false, errors: [`evidence amendment: unknown item id ${id}`], items, events, projection: null };
  const original = items[index];
  if (id !== "pipeline.source-available-commercial-licensing") errors.push("evidence amendment: only the SNT-1 licensing item is authorized");
  if (original.metadata.status !== "closed") errors.push("evidence amendment: item must already be closed");
  if (!validDate(asString(at)) || !ITEM_ID.test(asString(actor)) || asString(reason).trim().length === 0) errors.push("evidence amendment: actor/date/reason is invalid");
  if (!isPlainObject(evidence) || evidence.kind !== "evidence-amendment") errors.push("evidence amendment: exact evidence kind is required");
  if (!isPlainObject(closure) || closure.repository !== original.metadata.closure_repository || !OID.test(asString(closure.commit)) || !SAFE_REPOSITORY_PATH.test(asString(closure.evidence))) errors.push("evidence amendment: closure binding is invalid");
  if (errors.length) return { ok: false, errors, items, events, projection: null };
  const updated = { ...original, metadata: { ...original.metadata, closure_commit: closure.commit, closure_evidence: closure.evidence } };
  errors.push(...validateBacklogItem(updated));
  const event = { schema: TRANSITION_SCHEMA, sequence: events.length + 1, id, from: "closed", to: "closed", at, actor, reason, evidence: { ...evidence, commit: closure.commit, reference: closure.evidence, previousClosureCommit: original.metadata.closure_commit }, previousHash: events.at(-1)?.entryHash ?? null, entryHash: "" };
  event.entryHash = transitionHash(event);
  const nextItems = [...items]; nextItems[index] = updated;
  const nextEvents = [...events, event];
  // The gate rejects bad WRITES, not the past: a tolerated pre-existing DRIFT
  // finding elsewhere in the ledger (see classifyBacklogFindings) must not
  // block this append. Route through the same classify-then-filter pattern
  // checkBacklogState uses instead of pushing validateTransitionLedger's raw
  // output straight into blocking errors.
  const classified = classifyBacklogFindings(validateTransitionLedger(nextEvents, nextItems), { events: nextEvents });
  errors.push(...classified.filter((entry) => entry.severity === BACKLOG_FINDING_SEVERITY.INTEGRITY).map((entry) => entry.finding));
  return { ok: errors.length === 0, errors, items: nextItems, events: nextEvents, event, projection: errors.length ? null : projectBacklog(nextItems, nextEvents) };
}

/** Plan the one authorized missing-initial-event repair; never a generic initializer. */
export function planElephantAfkLedgerRepair(items, events, input) {
  const errors = [];
  const expectedKeys = ["id", "at", "actor", "evidenceCommit", "source"];
  if (!isPlainObject(input) || Object.keys(input).sort().join("\n") !== expectedKeys.sort().join("\n")) return { ok: false, errors: ["AFK ledger repair input shape is invalid"], items, events, projection: null };
  const record = items.find((entry) => entry?.metadata?.id === AFK_REPAIR_ID);
  if (input.id !== AFK_REPAIR_ID || input.at !== AFK_REPAIR_DATE || input.actor !== AFK_REPAIR_ACTOR) errors.push("AFK ledger repair authority binding is invalid");
  if (!record || record.metadata.status !== "open" || input.source !== record.metadata.source) errors.push("AFK ledger repair item/source binding is invalid");
  if (!OID.test(asString(input.evidenceCommit))) errors.push("AFK ledger repair evidence commit is invalid");
  if (events.some((event) => event?.id === AFK_REPAIR_ID)) errors.push("AFK ledger repair event already exists");
  if (errors.length) return { ok: false, errors, items, events, projection: null };
  const event = { schema: TRANSITION_SCHEMA, sequence: events.length + 1, id: AFK_REPAIR_ID, from: null, to: "open", at: input.at, actor: input.actor, reason: AFK_REPAIR_REASON, evidence: { kind: "missing-initial-ledger-repair", commit: input.evidenceCommit, reference: record.path, sourceSha256: createHash("sha256").update(record.metadata.source).digest("hex") }, previousHash: events.at(-1)?.entryHash ?? null, entryHash: "" };
  event.entryHash = transitionHash(event);
  const nextEvents = [...events, event];
  // The gate rejects bad WRITES, not the past: a tolerated pre-existing DRIFT
  // finding elsewhere in the ledger (see classifyBacklogFindings) must not
  // block this append. Route through the same classify-then-filter pattern
  // checkBacklogState uses instead of pushing validateTransitionLedger's raw
  // output straight into blocking errors.
  const classified = classifyBacklogFindings(validateTransitionLedger(nextEvents, items), { events: nextEvents });
  errors.push(...classified.filter((entry) => entry.severity === BACKLOG_FINDING_SEVERITY.INTEGRITY).map((entry) => entry.finding));
  return { ok: errors.length === 0, errors, items, events: nextEvents, event, projection: errors.length ? null : projectBacklog(items, nextEvents) };
}

/** Plan the single 0.4.7 missing initial event for the managed-onboarding item. */
export function planManagedOnboardingLedgerRepair(items, events, input) {
  const errors = [];
  const expectedKeys = ["id", "at", "actor", "evidenceCommit", "itemSha256"];
  if (!isPlainObject(input) || Object.keys(input).sort().join("\n") !== expectedKeys.sort().join("\n")) return { ok: false, errors: ["managed onboarding ledger repair input shape is invalid"], items, events, projection: null };
  const record = items.find((entry) => entry?.metadata?.id === MANAGED_ONBOARDING_REPAIR_ID);
  if (input.id !== MANAGED_ONBOARDING_REPAIR_ID || input.actor !== "hotfix-047-missing-initial-ledger-repair") errors.push("managed onboarding ledger repair authority binding is invalid");
  if (!record || record.metadata.status !== "open") errors.push("managed onboarding ledger repair item must remain open");
  if (!validDate(asString(input.at))) errors.push("managed onboarding ledger repair date is invalid");
  if (!OID.test(asString(input.evidenceCommit))) errors.push("managed onboarding ledger repair evidence commit is invalid");
  if (!HASH.test(asString(input.itemSha256))) errors.push("managed onboarding ledger repair itemSha256 is invalid");
  if (events.some((event) => event?.id === MANAGED_ONBOARDING_REPAIR_ID)) errors.push("managed onboarding ledger repair event already exists");
  if (errors.length) return { ok: false, errors, items, events, projection: null };
  const event = { schema: TRANSITION_SCHEMA, sequence: events.length + 1, id: MANAGED_ONBOARDING_REPAIR_ID, from: null, to: "open", at: input.at, actor: input.actor, reason: "Admit the existing open 0.4.7 managed-onboarding success-contract item; no implementation or closure is claimed.", evidence: { kind: "missing-initial-ledger-repair", commit: input.evidenceCommit, reference: record.path, itemSha256: input.itemSha256 }, previousHash: events.at(-1)?.entryHash ?? null, entryHash: "" };
  event.entryHash = transitionHash(event);
  const nextEvents = [...events, event];
  // The gate rejects bad WRITES, not the past: a tolerated pre-existing DRIFT
  // finding elsewhere in the ledger (see classifyBacklogFindings) must not
  // block this append. Route through the same classify-then-filter pattern
  // checkBacklogState uses instead of pushing validateTransitionLedger's raw
  // output straight into blocking errors.
  const classified = classifyBacklogFindings(validateTransitionLedger(nextEvents, items), { events: nextEvents });
  errors.push(...classified.filter((entry) => entry.severity === BACKLOG_FINDING_SEVERITY.INTEGRITY).map((entry) => entry.finding));
  return { ok: errors.length === 0, errors, items, events: nextEvents, event, projection: errors.length ? null : projectBacklog(items, nextEvents) };
}

/**
 * Narrow a missing-initial-ledger-repair byte pin to the item's pre-Triage
 * content, without mutating the amended event or the item's status. The
 * amended event stays byte-for-byte intact; `check-backlog-state.mjs` uses
 * the latest matching amendment (by `amendsSequence`) instead once one
 * exists (backlog/items/2026-08-17-managed-onboarding-repair-item-sha256-pin-blocks-its-own-triage-edits.md).
 */
export function planBacklogItemHashRescopeAmendment(items, events, input) {
  const errors = [];
  const { id, at, actor, reason, amendsSequence, scope, itemSha256, rationale } = input ?? {};
  const index = items.findIndex((entry) => entry?.metadata?.id === id);
  if (index === -1) return { ok: false, errors: [`item hash rescope amendment: unknown item id ${id}`], items, events, projection: null };
  const original = items[index];
  // ADR-0068 D6: amendsSequence still names the target against the live
  // ledger passed in here (always self-consistent at construction time), but
  // resolving by the sequence VALUE rather than a raw array index avoids
  // baking in an assumption the events array is a contiguous, gap-free
  // physical listing. The recorded evidence additionally pins
  // amendsEntryHash below, so a LATER validation of this now-immutable event
  // never has to trust a sequence number a future merge could renumber out
  // from under it.
  const target = events.find((candidate) => candidate?.sequence === amendsSequence);
  if (!isPlainObject(target) || target.id !== id || target?.evidence?.kind !== "missing-initial-ledger-repair") {
    errors.push("item hash rescope amendment: amendsSequence does not identify a missing-initial-ledger-repair event for this item");
  }
  if (!validDate(asString(at)) || !ITEM_ID.test(asString(actor)) || asString(reason).trim().length === 0) errors.push("item hash rescope amendment: actor/date/reason is invalid");
  if (!ITEM_HASH_RESCOPE_SCOPES.includes(scope)) errors.push("item hash rescope amendment: scope is not a supported value");
  if (!HASH.test(asString(itemSha256))) errors.push("item hash rescope amendment: itemSha256 must be a SHA-256 hex digest");
  if (typeof rationale !== "string" || rationale.trim().length === 0) errors.push("item hash rescope amendment: rationale must be non-empty");
  if (errors.length) return { ok: false, errors, items, events, projection: null };
  const event = {
    schema: TRANSITION_SCHEMA,
    sequence: events.length + 1,
    id,
    from: original.metadata.status,
    to: original.metadata.status,
    at,
    actor,
    reason,
    evidence: { kind: "item-hash-rescope-amendment", amendsSequence, amendsEntryHash: target.entryHash, itemId: id, scope, itemSha256, rationale },
    previousHash: events.at(-1)?.entryHash ?? null,
    entryHash: "",
  };
  event.entryHash = transitionHash(event);
  const nextEvents = [...events, event];
  // The gate rejects bad WRITES, not the past: a tolerated pre-existing DRIFT
  // finding elsewhere in the ledger (see classifyBacklogFindings) must not
  // block this append. Route through the same classify-then-filter pattern
  // checkBacklogState uses instead of pushing validateTransitionLedger's raw
  // output straight into blocking errors.
  const classified = classifyBacklogFindings(validateTransitionLedger(nextEvents, items), { events: nextEvents });
  errors.push(...classified.filter((entry) => entry.severity === BACKLOG_FINDING_SEVERITY.INTEGRITY).map((entry) => entry.finding));
  return { ok: errors.length === 0, errors, items, events: nextEvents, event, projection: errors.length ? null : projectBacklog(items, nextEvents) };
}

/**
 * Append the two narrowly authorized 0.4.7 reachability corrections. The
 * historical events remain byte-for-byte intact and item status is unchanged.
 */
export function planBacklogReachabilityRepair(items, events, input) {
  const errors = [];
  const expectedKeys = ["at", "actor", "commit", "references"];
  if (!isPlainObject(input)
    || Object.keys(input).sort().join("\n") !== expectedKeys.sort().join("\n")) {
    return { ok: false, errors: ["reachability repair input shape is invalid"], items, events, projection: null };
  }
  if (input.actor !== REACHABILITY_REPAIR_ACTOR || !validDate(asString(input.at))) {
    errors.push("reachability repair authority binding is invalid");
  }
  if (!OID.test(asString(input.commit))) errors.push("reachability repair commit is invalid");
  const expectedIds = Object.keys(REACHABILITY_REPAIR_TARGETS);
  if (!Array.isArray(input.references)
    || input.references.length !== expectedIds.length
    || input.references.map((entry) => entry?.id).join("\n") !== expectedIds.join("\n")) {
    errors.push("reachability repair references must equal the authorized ordered target set");
  }
  if (events.some((event) => event?.evidence?.kind === "reachability-amendment")) {
    errors.push("reachability repair was already appended");
  }
  for (const [index, id] of expectedIds.entries()) {
    const target = REACHABILITY_REPAIR_TARGETS[id];
    // ADR-0068 D2 point 3 / NVA-AMENDLOOKUP-1: bind by entryHash, never by
    // physical position -- mirrors the events.find(...) pattern
    // validateTransitionLedger and planPrePublicCoreReachabilityRepair
    // already use for this amendment kind; target.sequence stays
    // documentation only, never an events-array index.
    const historical = events.find((candidate) => candidate?.entryHash === target.entryHash);
    const reference = input.references?.[index];
    const item = items.find((entry) => entry?.metadata?.id === id);
    if (historical?.id !== id
      || historical?.entryHash !== target.entryHash
      || historical?.evidence?.reference !== reference?.reference) {
      errors.push(`reachability repair target ${id} does not bind canonical history`);
    }
    // ADR-0068 D2 point 4: the frozen registry status is documentation only,
    // never a precondition on the item's present state -- only existence is.
    if (!item) {
      errors.push(`reachability repair target ${id} item is missing`);
    }
    if (!isPlainObject(reference)
      || !exactReferenceKeys(reference)
      || !SAFE_REPOSITORY_PATH.test(asString(reference.reference))
      || !OID.test(asString(reference.referenceBlobOid))
      || !HASH.test(asString(reference.referenceSha256))) {
      errors.push(`reachability repair reference ${id} is invalid`);
    }
  }
  if (errors.length) return { ok: false, errors, items, events, projection: null };

  const nextEvents = [...events];
  let previousHash = nextEvents.at(-1)?.entryHash ?? null;
  for (const [index, id] of expectedIds.entries()) {
    const target = REACHABILITY_REPAIR_TARGETS[id];
    const reference = input.references[index];
    // ADR-0068 D2 point 2: from/to are the item's CURRENT status, not the
    // frozen historical one -- that is what keeps the chain check satisfiable.
    const status = items.find((entry) => entry?.metadata?.id === id).metadata.status;
    const event = {
      schema: TRANSITION_SCHEMA,
      sequence: nextEvents.length + 1,
      id,
      from: status,
      to: status,
      at: input.at,
      actor: input.actor,
      reason: `Append reachable evidence for historical event ${target.sequence} without rewriting it or changing item status.`,
      evidence: {
        kind: "reachability-amendment",
        commit: input.commit,
        reference: reference.reference,
        supersedesSequence: target.sequence,
        supersedesEntryHash: target.entryHash,
        referenceBlobOid: reference.referenceBlobOid,
        referenceSha256: reference.referenceSha256,
      },
      previousHash,
      entryHash: "",
    };
    event.entryHash = transitionHash(event);
    nextEvents.push(event);
    previousHash = event.entryHash;
  }
  // This planner deliberately receives a historical ledger prefix. Items
  // admitted by later append-only events are outside that snapshot; their
  // absence must not invalidate a replay of these two historical repairs.
  // The normal state checker still validates every current item against the
  // complete ledger.
  const snapshotIds = new Set([...events.map((event) => event?.id), ...expectedIds]);
  const snapshotItems = items.filter((item) => snapshotIds.has(item?.metadata?.id));
  errors.push(...validateTransitionLedger(nextEvents, snapshotItems));
  return {
    ok: errors.length === 0,
    errors,
    items,
    events: nextEvents,
    appended: nextEvents.slice(events.length),
    projection: errors.length ? null : projectBacklog(items, nextEvents),
  };
}

function exactReferenceKeys(value) {
  return Object.keys(value).sort().join("\n")
    === ["id", "reference", "referenceBlobOid", "referenceSha256"].sort().join("\n");
}

/**
 * Append reachable evidence for the 38 pre-public-core-foundation ledger
 * events (physical sequences 1..38), a sibling to planBacklogReachabilityRepair
 * that never touches REACHABILITY_REPAIR_TARGETS, REACHABILITY_REPAIR_ACTOR,
 * or that function. It enumerates every event it repairs and refuses if that
 * enumeration does not exactly match the events currently failing reachability
 * (when a `commitExists` probe is supplied) — mirroring the same "no broad
 * repair" principle by construction rather than by trusting the caller. The
 * historical events remain byte-for-byte intact and item status is unchanged.
 */
export function planPrePublicCoreReachabilityRepair(items, events, input, { commitExists = null } = {}) {
  const errors = [];
  const expectedKeys = ["at", "actor", "commit", "references"];
  if (!isPlainObject(input)
    || Object.keys(input).sort().join("\n") !== expectedKeys.sort().join("\n")) {
    return { ok: false, errors: ["pre-public-core reachability repair input shape is invalid"], items, events, projection: null };
  }
  if (input.actor !== PRE_PUBLIC_CORE_REACHABILITY_ACTOR || !validDate(asString(input.at))) {
    errors.push("pre-public-core reachability repair authority binding is invalid");
  }
  if (!OID.test(asString(input.commit))) errors.push("pre-public-core reachability repair commit is invalid");
  const expectedSequences = Object.keys(PRE_PUBLIC_CORE_REACHABILITY_TARGETS).map(Number).sort((left, right) => left - right);
  if (!Array.isArray(input.references)
    || input.references.length !== expectedSequences.length
    || input.references.map((entry) => entry?.sequence).join("\n") !== expectedSequences.join("\n")) {
    errors.push("pre-public-core reachability repair references must equal the authorized ordered target sequence set");
  }
  if (events.some((event) => event?.evidence?.kind === PRE_PUBLIC_CORE_REACHABILITY_KIND)) {
    errors.push("pre-public-core reachability repair was already appended");
  }
  if (typeof commitExists === "function") {
    const currentFindings = validateTransitionLedger(events, items, { commitExists });
    const expectedFindings = expectedSequences.map((sequence) => `ledger event ${sequence}: evidence.commit is not a reachable local Git commit`);
    if (currentFindings.join("\n") !== expectedFindings.join("\n")) {
      errors.push("pre-public-core reachability repair requires exactly its authorized set of currently failing events");
    }
  }
  for (const sequence of expectedSequences) {
    const target = PRE_PUBLIC_CORE_REACHABILITY_TARGETS[sequence];
    // ADR-0068 D6/D2 point 3: bind by entryHash, never by physical position --
    // the registry's own entryHash is already the authoritative pin, so this
    // mirrors the events.find(...) pattern validateTransitionLedger already
    // uses for this event kind (see :802, :824) instead of trusting that
    // `sequence` still names the same array position after a merge.
    const historical = events.find((candidate) => candidate?.entryHash === target.entryHash);
    const reference = input.references?.find((entry) => entry?.sequence === sequence);
    const item = items.find((entry) => entry?.metadata?.id === target.id);
    if (historical?.id !== target.id || historical?.entryHash !== target.entryHash) {
      errors.push(`pre-public-core reachability repair target ${sequence} does not bind canonical history`);
    }
    // ADR-0068 D2 point 4: the frozen registry status is documentation only,
    // never a precondition on the item's present state -- only existence is.
    if (!item) {
      errors.push(`pre-public-core reachability repair target ${sequence} item is missing`);
    }
    if (!isPlainObject(reference)
      || !exactPrePublicCoreReferenceKeys(reference)
      || !SAFE_REPOSITORY_PATH.test(asString(reference.reference))
      || !OID.test(asString(reference.referenceBlobOid))
      || !HASH.test(asString(reference.referenceSha256))) {
      errors.push(`pre-public-core reachability repair reference ${sequence} is invalid`);
    }
    if (isPlainObject(reference) && historical?.evidence?.reference !== undefined
      && reference.reference !== historical.evidence.reference) {
      errors.push(`pre-public-core reachability repair reference ${sequence} must match the superseded event's reference`);
    }
  }
  if (errors.length) return { ok: false, errors, items, events, projection: null };

  const nextEvents = [...events];
  let previousHash = nextEvents.at(-1)?.entryHash ?? null;
  for (const sequence of expectedSequences) {
    const target = PRE_PUBLIC_CORE_REACHABILITY_TARGETS[sequence];
    const reference = input.references.find((entry) => entry.sequence === sequence);
    // ADR-0068 D2 point 2: from/to are the item's CURRENT status, not the
    // frozen historical one -- that is what keeps the chain check satisfiable.
    const status = items.find((entry) => entry?.metadata?.id === target.id).metadata.status;
    const event = {
      schema: TRANSITION_SCHEMA,
      sequence: nextEvents.length + 1,
      id: target.id,
      from: status,
      to: status,
      at: input.at,
      actor: input.actor,
      reason: `Append reachable evidence for historical event ${sequence} without rewriting it or changing item status.`,
      evidence: {
        kind: PRE_PUBLIC_CORE_REACHABILITY_KIND,
        commit: input.commit,
        reference: reference.reference,
        supersedesSequence: sequence,
        supersedesEntryHash: target.entryHash,
        referenceBlobOid: reference.referenceBlobOid,
        referenceSha256: reference.referenceSha256,
      },
      previousHash,
      entryHash: "",
    };
    event.entryHash = transitionHash(event);
    nextEvents.push(event);
    previousHash = event.entryHash;
  }
  errors.push(...validateTransitionLedger(nextEvents, items, { commitExists }));
  return {
    ok: errors.length === 0,
    errors,
    items,
    events: nextEvents,
    appended: nextEvents.slice(events.length),
    projection: errors.length ? null : projectBacklog(items, nextEvents),
  };
}

function exactPrePublicCoreReferenceKeys(value) {
  return Object.keys(value).sort().join("\n")
    === ["sequence", "reference", "referenceBlobOid", "referenceSha256"].sort().join("\n");
}

/**
 * Resolve the itemSha256 override recorded by a valid item-hash-amendment
 * event, keyed by the physical sequence of the genesis event it targets.
 * Only a structurally sound, registry-authorized amendment whose superseded
 * event still matches the frozen target (id, entryHash, reference) counts;
 * a malformed, unauthorized, or mistargeted event contributes no override,
 * so the caller's normal itemSha256 check against current item bytes still
 * applies unchanged -- an amendment can never bypass that check, only
 * supply the corrected hash it is compared against (PHX-WP-LEDGER-AMENDMENT-KIND).
 */
export function resolveItemHashAmendmentOverlay(events) {
  const overlay = new Map();
  if (!Array.isArray(events)) return overlay;
  for (const event of events) {
    if (event?.evidence?.kind !== ITEM_HASH_AMENDMENT_KIND) continue;
    const evidence = event.evidence;
    const target = Number.isSafeInteger(evidence.supersedesSequence)
      ? ITEM_HASH_AMENDMENT_TARGETS[evidence.supersedesSequence]
      : undefined;
    // ADR-0068 D2 point 3 / NVA-AMENDLOOKUP-1: bind by entryHash, never by
    // physical position -- supersedesSequence stays only the registry lookup
    // key above, never an events-array index.
    const superseded = target
      ? events.find((candidate) => candidate?.entryHash === target.entryHash)
      : undefined;
    if (!target
      || target.id !== event.id
      || event.from !== event.to
      || event.actor !== ITEM_HASH_AMENDMENT_ACTOR
      || evidence.reference !== target.reference
      || evidence.supersedesEntryHash !== target.entryHash
      || !HASH.test(asString(evidence.itemSha256))
      || superseded?.id !== event.id
      || superseded?.entryHash !== target.entryHash
      || superseded?.evidence?.reference !== evidence.reference) {
      continue;
    }
    overlay.set(evidence.supersedesSequence, evidence.itemSha256);
  }
  return overlay;
}

/**
 * Plan exactly one authorized item-hash-amendment event that supersedes a
 * genesis event's stale itemSha256 binding after a later, legitimate item
 * content edit. Mirrors planPrePublicCoreReachabilityRepair's shape: a
 * frozen per-sequence target registry (ITEM_HASH_AMENDMENT_TARGETS) is the
 * only source of authorized targets, so no caller-supplied sequence outside
 * that registry can ever be repaired. The superseded event's own bytes and
 * the hash chain are never touched; only a new, appended event carries the
 * corrected binding.
 */
export function planItemHashAmendment(items, events, input) {
  const errors = [];
  const expectedKeys = ["at", "actor", "commit", "supersedesSequence", "itemSha256"];
  if (!isPlainObject(input) || Object.keys(input).sort().join("\n") !== expectedKeys.sort().join("\n")) {
    return { ok: false, errors: ["item hash amendment input shape is invalid"], items, events, projection: null };
  }
  if (input.actor !== ITEM_HASH_AMENDMENT_ACTOR || !validDate(asString(input.at))) {
    errors.push("item hash amendment authority binding is invalid");
  }
  if (!OID.test(asString(input.commit))) errors.push("item hash amendment commit is invalid");
  if (!HASH.test(asString(input.itemSha256))) errors.push("item hash amendment itemSha256 is invalid");
  const target = Number.isSafeInteger(input.supersedesSequence) ? ITEM_HASH_AMENDMENT_TARGETS[input.supersedesSequence] : undefined;
  if (!target) errors.push("item hash amendment target is not authorized");
  if (events.some((event) => event?.evidence?.kind === ITEM_HASH_AMENDMENT_KIND && event?.evidence?.supersedesSequence === input.supersedesSequence)) {
    errors.push("item hash amendment was already appended for this target");
  }
  // ADR-0068 D2 point 3 / NVA-AMENDLOOKUP-1: bind by entryHash, never by
  // physical position -- mirrors planPrePublicCoreReachabilityRepair's
  // events.find(...) pattern for this amendment shape.
  const historical = target ? events.find((candidate) => candidate?.entryHash === target.entryHash) : undefined;
  if (target && (historical?.id !== target.id || historical?.entryHash !== target.entryHash || historical?.evidence?.reference !== target.reference)) {
    errors.push("item hash amendment target does not bind canonical history");
  }
  const record = target ? items.find((entry) => entry?.metadata?.id === target.id) : undefined;
  if (target && !record) errors.push("item hash amendment target item is missing");
  if (errors.length) return { ok: false, errors, items, events, projection: null };

  const status = record.metadata.status;
  const event = {
    schema: TRANSITION_SCHEMA,
    sequence: events.length + 1,
    id: target.id,
    from: status,
    to: status,
    at: input.at,
    actor: input.actor,
    reason: `Supersede stale itemSha256 recorded by ledger event ${input.supersedesSequence} after a later, legitimate content edit; the earlier event's own bytes and the hash chain remain untouched.`,
    evidence: {
      kind: ITEM_HASH_AMENDMENT_KIND,
      commit: input.commit,
      reference: target.reference,
      supersedesSequence: input.supersedesSequence,
      supersedesEntryHash: target.entryHash,
      itemSha256: input.itemSha256,
    },
    previousHash: events.at(-1)?.entryHash ?? null,
    entryHash: "",
  };
  event.entryHash = transitionHash(event);
  const nextEvents = [...events, event];
  errors.push(...validateTransitionLedger(nextEvents, items));
  return { ok: errors.length === 0, errors, items, events: nextEvents, event, projection: errors.length === 0 ? projectBacklog(items, nextEvents) : null };
}
