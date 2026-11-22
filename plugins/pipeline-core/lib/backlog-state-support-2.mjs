// SPDX-License-Identifier: SUL-1.0
// Guard module "backlog-state-support-2" (layer 1), split out of backlog-state.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { createHash } from "node:crypto";
import { AFK_REPAIR_EVIDENCE_KEYS, AFK_REPAIR_ID, BACKLOG_STATUSES, EVIDENCE_AMENDMENT_KEYS, FORWARD_TRANSITIONS, HASH, ITEM_HASH_AMENDMENT_ACTOR, ITEM_HASH_AMENDMENT_KEYS, ITEM_HASH_AMENDMENT_KIND, ITEM_HASH_AMENDMENT_TARGETS, ITEM_HASH_RESCOPE_AMENDMENT_KEYS, ITEM_HASH_RESCOPE_SCOPES, ITEM_ID, MANAGED_ONBOARDING_REPAIR_ID, OID, PRE_PUBLIC_CORE_REACHABILITY_ACTOR, PRE_PUBLIC_CORE_REACHABILITY_KIND, PRE_PUBLIC_CORE_REACHABILITY_TARGETS, REACHABILITY_AMENDMENT_KEYS, REACHABILITY_REPAIR_ACTOR, REACHABILITY_REPAIR_TARGETS, SAFE_REPOSITORY_PATH, TRANSITION_SCHEMA, TRANSITION_V2_SCHEMA, asString, isPlainObject, isV2EvidenceAmendment, own, projectedClosureCommit, transitionHash, typedAuthority, v2Finding, validDate, validateBacklogEvidenceAmendment, validateV2OrdinaryEvidence } from "./backlog-state-support-1.mjs";

/**
 * Validate one ledger event's own shape and evidence fields (never chain
 * continuity — that is `validateTransitionLedger`'s job). Exported so a
 * writer can validate a CANDIDATE event against the exact same rule the
 * checker will apply once it is appended, and refuse before writing rather
 * than discovering the failure after the (unfixable, append-only) fact.
 */
export function validateTransitionShape(event, label, { readDispositionBytes = null, authorizeAmendment = null, authorizeOrdinaryEvidence = null } = {}) {
  const errors = [];
  const allowed = new Set(["schema", "sequence", "id", "from", "to", "at", "actor", "reason", "evidence", "previousHash", "entryHash"]);
  if (!isPlainObject(event)) return [`${label}: event must be an object`];
  for (const key of ["schema", "sequence", "id", "from", "to", "at", "actor", "reason", "evidence", "previousHash", "entryHash"]) {
    if (!own(event, key)) errors.push(`${label}: missing ${key}`);
  }
  for (const key of Object.keys(event)) if (!allowed.has(key)) errors.push(`${label}: unsupported field ${key}`);
  const isV2 = event.schema === TRANSITION_V2_SCHEMA;
  if (event.schema !== TRANSITION_SCHEMA && !isV2) errors.push(`${label}: schema must equal ${TRANSITION_SCHEMA}`);
  if (!Number.isSafeInteger(event.sequence) || event.sequence < 1) errors.push(`${label}: sequence must be a positive integer`);
  if (!ITEM_ID.test(asString(event.id))) errors.push(`${label}: id must be a lowercase stable identifier`);
  if (!(event.from === null || BACKLOG_STATUSES.includes(event.from))) errors.push(`${label}: from must be null or a canonical status`);
  if (!BACKLOG_STATUSES.includes(event.to)) errors.push(`${label}: to must be a canonical status`);
  const amendment = event.from === "closed" && event.to === "closed" && event?.evidence?.kind === "evidence-amendment";
  const reachabilityAmendment = event.from === event.to
    && event?.evidence?.kind === "reachability-amendment";
  const prePublicCoreReachability = event.from === event.to
    && event?.evidence?.kind === PRE_PUBLIC_CORE_REACHABILITY_KIND;
  const itemHashAmendment = event.from === event.to
    && event?.evidence?.kind === ITEM_HASH_AMENDMENT_KIND;
  const v2Amendment = isV2EvidenceAmendment(event);
  const afkRepair = event.id === AFK_REPAIR_ID && event.from === null && event.to === "open" && event?.evidence?.kind === "missing-initial-ledger-repair";
  const managedRepair = event.id === MANAGED_ONBOARDING_REPAIR_ID && event.from === null && event.to === "open" && event?.evidence?.kind === "missing-initial-ledger-repair";
  const hashRescopeAmendment = event.from === event.to && event?.evidence?.kind === "item-hash-rescope-amendment";
  if (event.from === event.to && !amendment && !reachabilityAmendment && !prePublicCoreReachability && !itemHashAmendment && !hashRescopeAmendment) errors.push(`${label}: transition must change status`);
  if (!validDate(asString(event.at))) errors.push(`${label}: at must be an ISO calendar date`);
  if (!ITEM_ID.test(asString(event.actor))) errors.push(`${label}: actor must be a lowercase stable identifier`);
  if (asString(event.reason).trim().length === 0) errors.push(`${label}: reason must be non-empty`);
  if (isV2 && asString(event.id).length > 128) errors.push(`${label}: id must be at most 128 characters`);
  if (isV2 && asString(event.actor).length > 128) errors.push(`${label}: actor must be at most 128 characters`);
  if (isV2 && asString(event.reason).length > 512) errors.push(`${label}: reason must be at most 512 characters`);
  if (!isPlainObject(event.evidence)) errors.push(`${label}: evidence must be an object`);
  else if (v2Amendment) {
    errors.push(...validateBacklogEvidenceAmendment(event.evidence, { label: `${label}: evidence`, readDispositionBytes, authorizeAmendment }));
  }
  else if (isV2) {
    errors.push(...validateV2OrdinaryEvidence(event.evidence, `${label}: evidence`));
    if (errors.length === 0) {
      if (typeof authorizeOrdinaryEvidence !== "function") errors.push(v2Finding("AUTHORITY", `${label}: ordinary evidence authority is required`));
      else {
        try {
          if (!typedAuthority(authorizeOrdinaryEvidence({ event, evidence: event.evidence }))) errors.push(v2Finding("AUTHORITY", `${label}: ordinary evidence authority is not the exact typed approval`));
        } catch {
          errors.push(v2Finding("UNAVAILABLE", `${label}: ordinary evidence authority is unavailable`));
        }
      }
    }
  }
  else {
    const evidenceKeys = amendment
      ? EVIDENCE_AMENDMENT_KEYS
      : reachabilityAmendment
        ? REACHABILITY_AMENDMENT_KEYS
        : prePublicCoreReachability
          ? REACHABILITY_AMENDMENT_KEYS
          : itemHashAmendment
            ? ITEM_HASH_AMENDMENT_KEYS
            : afkRepair
          ? AFK_REPAIR_EVIDENCE_KEYS
          : managedRepair
            ? new Set(["kind", "commit", "reference", "itemSha256"])
            : hashRescopeAmendment
              ? ITEM_HASH_RESCOPE_AMENDMENT_KEYS
              : new Set(["kind", "commit", "legacyStatus", "reference"]);
    for (const key of Object.keys(event.evidence)) if (!evidenceKeys.has(key)) errors.push(`${label}: evidence has unsupported field ${key}`);
    if (typeof event.evidence.kind !== "string" || event.evidence.kind.length === 0) errors.push(`${label}: evidence.kind must be non-empty`);
    if (!hashRescopeAmendment && !OID.test(asString(event.evidence.commit))) errors.push(`${label}: evidence.commit must be a full lowercase Git commit OID`);
    if (own(event.evidence, "legacyStatus") && typeof event.evidence.legacyStatus !== "string") errors.push(`${label}: evidence.legacyStatus must be a string`);
    if (own(event.evidence, "reference") && !SAFE_REPOSITORY_PATH.test(asString(event.evidence.reference))) errors.push(`${label}: evidence.reference must be a safe repository-relative path`);
    if (amendment) {
      for (const key of ["previousClosureCommit", "resultSha256", "privateLicenseGateSha256", "neutralPublicLicenseGateSha256"]) if (!own(event.evidence, key)) errors.push(`${label}: evidence-amendment is missing ${key}`);
      if (!OID.test(asString(event.evidence.previousClosureCommit))) errors.push(`${label}: previousClosureCommit must be a full lowercase Git commit OID`);
      for (const key of ["resultSha256", "privateLicenseGateSha256", "neutralPublicLicenseGateSha256"]) if (!HASH.test(asString(event.evidence[key]))) errors.push(`${label}: ${key} must be a SHA-256 hex digest`);
    }
    if (reachabilityAmendment) {
      const target = REACHABILITY_REPAIR_TARGETS[event.id];
      // ADR-0068 D2 point 1: an amendment is status-neutral by construction;
      // this no longer compares against the frozen historical status.
      if (!target
        || event.actor !== REACHABILITY_REPAIR_ACTOR
        || event.from !== event.to) {
        errors.push(`${label}: reachability amendment is not an authorized 0.4.7 target`);
      }
      for (const key of ["supersedesSequence", "supersedesEntryHash", "referenceBlobOid", "referenceSha256"]) {
        if (!own(event.evidence, key)) errors.push(`${label}: reachability-amendment is missing ${key}`);
      }
      if (!Number.isSafeInteger(event.evidence.supersedesSequence) || event.evidence.supersedesSequence < 1) {
        errors.push(`${label}: supersedesSequence must be a positive integer`);
      }
      if (!HASH.test(asString(event.evidence.supersedesEntryHash))) errors.push(`${label}: supersedesEntryHash must be a SHA-256 hex digest`);
      if (!OID.test(asString(event.evidence.referenceBlobOid))) errors.push(`${label}: referenceBlobOid must be a full lowercase Git blob OID`);
      if (!HASH.test(asString(event.evidence.referenceSha256))) errors.push(`${label}: referenceSha256 must be a SHA-256 hex digest`);
      if (target && (event.evidence.supersedesSequence !== target.sequence
        || event.evidence.supersedesEntryHash !== target.entryHash)) {
        errors.push(`${label}: reachability amendment does not bind the authorized historical event`);
      }
    }
    if (prePublicCoreReachability) {
      for (const key of ["supersedesSequence", "supersedesEntryHash", "referenceBlobOid", "referenceSha256"]) {
        if (!own(event.evidence, key)) errors.push(`${label}: reachability-amendment is missing ${key}`);
      }
      if (!Number.isSafeInteger(event.evidence.supersedesSequence) || event.evidence.supersedesSequence < 1) {
        errors.push(`${label}: supersedesSequence must be a positive integer`);
      }
      if (!HASH.test(asString(event.evidence.supersedesEntryHash))) errors.push(`${label}: supersedesEntryHash must be a SHA-256 hex digest`);
      if (!OID.test(asString(event.evidence.referenceBlobOid))) errors.push(`${label}: referenceBlobOid must be a full lowercase Git blob OID`);
      if (!HASH.test(asString(event.evidence.referenceSha256))) errors.push(`${label}: referenceSha256 must be a SHA-256 hex digest`);
      const target2 = Number.isSafeInteger(event.evidence.supersedesSequence)
        ? PRE_PUBLIC_CORE_REACHABILITY_TARGETS[event.evidence.supersedesSequence]
        : undefined;
      // ADR-0068 D2 point 1: an amendment is status-neutral by construction;
      // this no longer compares against the frozen historical status.
      if (!target2
        || target2.id !== event.id
        || event.actor !== PRE_PUBLIC_CORE_REACHABILITY_ACTOR
        || event.from !== event.to) {
        errors.push(`${label}: reachability amendment is not an authorized PHX-LEDGER-REACH target`);
      }
      if (target2 && event.evidence.supersedesEntryHash !== target2.entryHash) {
        errors.push(`${label}: reachability amendment does not bind the authorized historical event`);
      }
    }
    if (itemHashAmendment) {
      for (const key of ["supersedesSequence", "supersedesEntryHash", "itemSha256"]) {
        if (!own(event.evidence, key)) errors.push(`${label}: item-hash-amendment is missing ${key}`);
      }
      if (!Number.isSafeInteger(event.evidence.supersedesSequence) || event.evidence.supersedesSequence < 1) {
        errors.push(`${label}: supersedesSequence must be a positive integer`);
      }
      if (!HASH.test(asString(event.evidence.supersedesEntryHash))) errors.push(`${label}: supersedesEntryHash must be a SHA-256 hex digest`);
      if (!HASH.test(asString(event.evidence.itemSha256))) errors.push(`${label}: itemSha256 must be a SHA-256 hex digest`);
      const itemHashTarget = Number.isSafeInteger(event.evidence.supersedesSequence)
        ? ITEM_HASH_AMENDMENT_TARGETS[event.evidence.supersedesSequence]
        : undefined;
      if (!itemHashTarget
        || itemHashTarget.id !== event.id
        || event.actor !== ITEM_HASH_AMENDMENT_ACTOR
        || event.evidence.reference !== itemHashTarget.reference) {
        errors.push(`${label}: item hash amendment is not an authorized target`);
      }
      if (itemHashTarget && event.evidence.supersedesEntryHash !== itemHashTarget.entryHash) {
        errors.push(`${label}: item hash amendment does not bind the authorized historical event`);
      }
    }
    if (afkRepair && !HASH.test(asString(event.evidence.sourceSha256))) errors.push(`${label}: sourceSha256 must be a SHA-256 hex digest`);
    if (managedRepair && !HASH.test(asString(event.evidence.itemSha256))) errors.push(`${label}: itemSha256 must be a SHA-256 hex digest`);
    if (hashRescopeAmendment) {
      if (!Number.isSafeInteger(event.evidence.amendsSequence) || event.evidence.amendsSequence < 1) errors.push(`${label}: amendsSequence must be a positive integer`);
      // ADR-0068 D6: amendsEntryHash is optional (additive) so a legacy event
      // without it still validates; when present it must be a real hash.
      if (own(event.evidence, "amendsEntryHash") && !HASH.test(asString(event.evidence.amendsEntryHash))) errors.push(`${label}: amendsEntryHash must be a SHA-256 hex digest`);
      if (event.evidence.itemId !== event.id) errors.push(`${label}: itemId must match the event id`);
      if (!ITEM_HASH_RESCOPE_SCOPES.includes(event.evidence.scope)) errors.push(`${label}: scope must be a supported item-hash-rescope-amendment scope`);
      if (!HASH.test(asString(event.evidence.itemSha256))) errors.push(`${label}: itemSha256 must be a SHA-256 hex digest`);
      if (typeof event.evidence.rationale !== "string" || event.evidence.rationale.trim().length === 0 || event.evidence.rationale.length > 512) errors.push(`${label}: rationale must be a non-empty string of at most 512 characters`);
    }
  }
  if (!(event.previousHash === null || HASH.test(asString(event.previousHash)))) errors.push(`${label}: previousHash must be null or a SHA-256 hex digest`);
  if (!HASH.test(asString(event.entryHash))) errors.push(`${label}: entryHash must be a SHA-256 hex digest`);
  else if (event.entryHash !== transitionHash(event)) errors.push(`${label}: entryHash does not match canonical event content`);
  return isV2 ? errors.map((error) => /^(?:SHAPE|SCHEMA|BOUND|AUTHORITY|CAS|STALE|REPLAY|CONFLICT|UNAVAILABLE|DURABILITY|READBACK|INTERNAL):/u.test(error) ? error : v2Finding("SHAPE", error)) : errors;
}

/**
 * Validate the globally chained append-only ledger and reconcile each item's
 * current status with its final event.  `commitExists` is optional so pure
 * callers can validate shape without a Git repository.
 */
export function validateTransitionLedger(events, items, { commitExists = null, readDispositionBytes = null, authorizeAmendment = null, authorizeOrdinaryEvidence = null } = {}) {
  const errors = [];
  const eventValidity = Array.from({ length: events.length }, () => true);
  const mark = (index, message) => {
    const isV2 = events[index]?.schema === TRANSITION_V2_SCHEMA;
    errors.push(isV2 && !/^(?:SHAPE|SCHEMA|BOUND|AUTHORITY|CAS|STALE|REPLAY|CONFLICT|UNAVAILABLE|DURABILITY|READBACK|INTERNAL):/u.test(message)
      ? v2Finding("BOUND", message)
      : message);
    if (index >= 0 && index < eventValidity.length) eventValidity[index] = false;
  };
  const itemById = new Map();
  for (const item of items) {
    const id = item?.metadata?.id;
    if (typeof id === "string") {
      if (itemById.has(id)) errors.push(`items: duplicate id ${id}`);
      itemById.set(id, item);
    }
  }
  const stateById = new Map();
  const closureCommitById = new Map();
  const localEvidenceCommits = [];
  const reachabilitySupersessions = new Set();
  for (const event of events) {
    if (event?.evidence?.kind !== "reachability-amendment") continue;
    const target = REACHABILITY_REPAIR_TARGETS[event.id];
    // ADR-0068 D2 point 3: bind by entryHash, never by physical position --
    // supersedesSequence stays as historical documentation only.
    const superseded = events.find((candidate) => candidate?.entryHash === event.evidence.supersedesEntryHash);
    if (target
      && event.actor === REACHABILITY_REPAIR_ACTOR
      // ADR-0068 D2 point 1: an amendment is status-neutral by construction;
      // this no longer compares against the frozen historical status.
      && event.from === event.to
      && event.evidence.supersedesSequence === target.sequence
      && event.evidence.supersedesEntryHash === target.entryHash
      && superseded?.id === event.id
      && superseded?.entryHash === target.entryHash
      && superseded?.evidence?.reference === event.evidence.reference
      && OID.test(asString(event.evidence.commit))
      && (typeof commitExists !== "function" || commitExists(event.evidence.commit))) {
      reachabilitySupersessions.add(target.sequence);
    }
  }
  const prePublicCoreReachabilitySupersessions = new Set();
  for (const event of events) {
    if (event?.evidence?.kind !== PRE_PUBLIC_CORE_REACHABILITY_KIND) continue;
    const target = PRE_PUBLIC_CORE_REACHABILITY_TARGETS[event.evidence.supersedesSequence];
    // ADR-0068 D2 point 3: bind by entryHash, never by physical position --
    // supersedesSequence stays as historical documentation only.
    const superseded = events.find((candidate) => candidate?.entryHash === event.evidence.supersedesEntryHash);
    if (target
      && target.id === event.id
      && event.actor === PRE_PUBLIC_CORE_REACHABILITY_ACTOR
      // ADR-0068 D2 point 1: an amendment is status-neutral by construction;
      // this no longer compares against the frozen historical status.
      && event.from === event.to
      && event.evidence.supersedesEntryHash === target.entryHash
      && superseded?.id === event.id
      && superseded?.entryHash === target.entryHash
      && superseded?.evidence?.reference === event.evidence.reference
      && OID.test(asString(event.evidence.commit))
      && (typeof commitExists !== "function" || commitExists(event.evidence.commit))) {
      prePublicCoreReachabilitySupersessions.add(event.evidence.supersedesSequence);
    }
  }
  let previousHash = null;
  let seenV2 = false;
  for (const [index, event] of events.entries()) {
    const label = `ledger event ${index + 1}`;
    const shapeErrors = validateTransitionShape(event, label, { readDispositionBytes, authorizeAmendment, authorizeOrdinaryEvidence });
    for (const error of shapeErrors) mark(index, error);
    if (!isPlainObject(event)) continue;
    if (event.schema === TRANSITION_V2_SCHEMA) seenV2 = true;
    else if (seenV2 && event.schema === TRANSITION_SCHEMA) mark(index, `${label}: v1 transition must not follow a v2 transition`);
    if (event.sequence !== index + 1) mark(index, `${label}: sequence must equal physical ledger order`);
    if (event.previousHash !== previousHash) mark(index, `${label}: previousHash does not bind the preceding ledger event`);
    if (!itemById.has(event.id)) mark(index, `${label}: id does not name a current backlog item`);
    const item = itemById.get(event.id);
    if (event?.evidence?.kind === "missing-initial-ledger-repair" && event.evidence.sourceSha256 && event.evidence.sourceSha256 !== createHash("sha256").update(asString(item?.metadata?.source)).digest("hex")) errors.push(`${label}: sourceSha256 does not bind the current item source`);
    if (event?.evidence?.kind === "item-hash-rescope-amendment") {
      // ADR-0068 D6: bind by amendsEntryHash (immutable, position-independent)
      // when the event carries one -- amendsSequence then stays as
      // documentation only, mirroring D2 point 3/4 for the other amendment
      // kinds. A legacy event recorded before amendsEntryHash existed carries
      // no such field (every event in the live ledger today), so it falls
      // back to the amendsSequence-positional lookup it has always used.
      if (own(event.evidence, "amendsEntryHash")) {
        const rescopeTarget = events.find((candidate) => candidate?.entryHash === event.evidence.amendsEntryHash);
        if (!isPlainObject(rescopeTarget) || rescopeTarget.id !== event.id || rescopeTarget?.evidence?.kind !== "missing-initial-ledger-repair") {
          errors.push(`${label}: item-hash-rescope-amendment amendsEntryHash does not identify a missing-initial-ledger-repair event for this item`);
        }
      } else {
        const rescopeTarget = events[event.evidence.amendsSequence - 1];
        if (!isPlainObject(rescopeTarget) || rescopeTarget.id !== event.id || rescopeTarget.sequence !== event.evidence.amendsSequence || rescopeTarget?.evidence?.kind !== "missing-initial-ledger-repair") {
          errors.push(`${label}: item-hash-rescope-amendment amendsSequence does not identify a missing-initial-ledger-repair event for this item`);
        }
      }
    }
    const prior = stateById.get(event.id);
    const v2Amendment = isV2EvidenceAmendment(event);
    if (prior === undefined) {
      if (event.from !== null) mark(index, `${label}: an item's first ledger event must start from null`);
      else if (event.to !== "open" && event.to !== "in_progress" && !(event.to === "closed" && item?.metadata?.owner === "pipeline" && item.metadata.closure_repository === "self")) {
        mark(index, `${label}: first ledger event may only initialize open or in-progress work, or record a self closure`);
      }
    } else {
      if (event.from !== prior) mark(index, `${label}: from does not match that item's prior ledger status`);
      if (prior === "closed") {
        const closureAmendment = event.from === "closed" && event.to === "closed" && event?.evidence?.kind === "evidence-amendment";
        const reachabilityAmendment = event.from === "closed" && event.to === "closed" && event?.evidence?.kind === "reachability-amendment";
        const hashRescopeAmendmentClosed = event.from === "closed" && event.to === "closed" && event?.evidence?.kind === "item-hash-rescope-amendment";
        const prePublicCoreReachability = event.from === "closed" && event.to === "closed" && event?.evidence?.kind === PRE_PUBLIC_CORE_REACHABILITY_KIND;
        if (v2Amendment) {
          if (event.to !== "closed") mark(index, `${label}: evidence amendment must preserve closed status`);
        } else if (!closureAmendment && !reachabilityAmendment && !prePublicCoreReachability && !hashRescopeAmendmentClosed) errors.push(`${label}: closed must never transition to another status`);
        else if (closureAmendment && event.evidence.previousClosureCommit !== closureCommitById.get(event.id)) errors.push(`${label}: previousClosureCommit does not bind the prior closure`);
      } else if (v2Amendment) {
        if (event.to !== prior) mark(index, `${label}: evidence amendment must not mutate status`);
      } else if (event?.evidence?.kind === "reachability-amendment") {
        if (event.to !== prior) errors.push(`${label}: reachability amendment must preserve status`);
      } else if (event?.evidence?.kind === "item-hash-rescope-amendment") {
        if (event.to !== prior) errors.push(`${label}: item hash rescope amendment must preserve status`);
      } else if (event?.evidence?.kind === PRE_PUBLIC_CORE_REACHABILITY_KIND) {
        if (event.to !== prior) errors.push(`${label}: reachability amendment must preserve status`);
      } else if (event?.evidence?.kind === ITEM_HASH_AMENDMENT_KIND) {
        if (event.to !== prior) errors.push(`${label}: item hash amendment must preserve status`);
      } else if (!(FORWARD_TRANSITIONS[prior] ?? []).includes(event.to)) errors.push(`${label}: ${prior} may only move to ${(FORWARD_TRANSITIONS[prior] ?? []).join(" or ") || "no further status"}`);
    }
    if (BACKLOG_STATUSES.includes(event.to)) stateById.set(event.id, event.to);
    const projectedCommit = projectedClosureCommit(event);
    if (event.to === "closed" && event?.evidence?.kind !== "reachability-amendment" && event?.evidence?.kind !== PRE_PUBLIC_CORE_REACHABILITY_KIND && OID.test(asString(projectedCommit))) closureCommitById.set(event.id, projectedCommit);
    const externalProjectClosure = item?.metadata?.closure_repository?.startsWith("project:") && event.to === "closed";
    if (!externalProjectClosure && OID.test(asString(event?.evidence?.commit))) localEvidenceCommits.push({ index, commit: event.evidence.commit });
    previousHash = typeof event.entryHash === "string" ? event.entryHash : previousHash;
  }

  const amendments = [];
  for (const [index, event] of events.entries()) {
    if (!isV2EvidenceAmendment(event)) continue;
    const label = `ledger event ${index + 1}`;
    const evidence = event.evidence;
    const amendment = { index, targetIndex: -1, relationValid: true };
    if (!Number.isSafeInteger(evidence.targetSequence) || evidence.targetSequence >= index + 1) {
      mark(index, `${label}: evidence amendment must target an earlier physical event`);
      amendment.relationValid = false;
    } else {
      amendment.targetIndex = evidence.targetSequence - 1;
      const target = events[amendment.targetIndex];
      if (!isPlainObject(target) || target.sequence !== evidence.targetSequence) {
        mark(index, `${label}: targetSequence does not identify its physical target event`);
        amendment.relationValid = false;
      } else {
        if (target.entryHash !== evidence.targetEntryHash) {
          mark(index, `${label}: targetEntryHash does not bind the target event`);
          amendment.relationValid = false;
        }
        if (target?.evidence?.commit !== evidence.targetCommit) {
          mark(index, `${label}: targetCommit does not bind the target event evidence`);
          amendment.relationValid = false;
        }
        if (target.id !== event.id) {
          mark(index, `${label}: evidence amendment id does not match the target event id`);
          amendment.relationValid = false;
        }
      }
    }
    amendments.push(amendment);
  }

  const amendmentsByTarget = new Map();
  const amendmentsByIdempotency = new Map();
  for (const amendment of amendments) {
    const event = events[amendment.index];
    const targetKey = event?.evidence?.targetSequence;
    if (Number.isSafeInteger(targetKey)) {
      const prior = amendmentsByTarget.get(targetKey);
      if (prior !== undefined) {
        mark(prior, `ledger event ${prior + 1}: duplicate or conflicting evidence amendment for target sequence ${targetKey}`);
        mark(amendment.index, `ledger event ${amendment.index + 1}: duplicate or conflicting evidence amendment for target sequence ${targetKey}`);
      } else {
        amendmentsByTarget.set(targetKey, amendment.index);
      }
    }
    const idempotencyKey = event?.evidence?.idempotencyKey;
    if (HASH.test(asString(idempotencyKey))) {
      const prior = amendmentsByIdempotency.get(idempotencyKey);
      if (prior !== undefined) {
        mark(prior, `ledger event ${prior + 1}: evidence amendment idempotencyKey is duplicated`);
        mark(amendment.index, `ledger event ${amendment.index + 1}: evidence amendment idempotencyKey is duplicated`);
      } else {
        amendmentsByIdempotency.set(idempotencyKey, amendment.index);
      }
    }
  }

  if (typeof commitExists === "function") {
    const reachability = new Map();
    const reachable = (oid) => {
      if (!reachability.has(oid)) reachability.set(oid, Boolean(commitExists(oid)));
      return reachability.get(oid);
    };
    const acceptedByTarget = new Map();
    for (const amendment of amendments) {
      const event = events[amendment.index];
      const evidence = event.evidence;
      const targetValid = amendment.targetIndex >= 0 && eventValidity[amendment.targetIndex];
      const uniqueTarget = amendmentsByTarget.get(evidence.targetSequence) === amendment.index;
      const uniqueIdempotency = amendmentsByIdempotency.get(evidence.idempotencyKey) === amendment.index;
      if (!amendment.relationValid || !eventValidity[amendment.index] || !targetValid || !uniqueTarget || !uniqueIdempotency) continue;
      if (reachable(evidence.targetCommit)) {
        mark(amendment.index, `ledger event ${amendment.index + 1}: evidence amendment targetCommit is already reachable`);
        continue;
      }
      if (!reachable(evidence.replacementCommit)) {
        mark(amendment.index, `ledger event ${amendment.index + 1}: evidence amendment replacementCommit is not a reachable local Git commit`);
        continue;
      }
      acceptedByTarget.set(evidence.targetSequence, amendment.index);
    }
    for (const record of localEvidenceCommits) {
      if (reachabilitySupersessions.has(record.index + 1)) continue;
      if (prePublicCoreReachabilitySupersessions.has(record.index + 1)) continue;
      if (reachable(record.commit)) continue;
      if (acceptedByTarget.has(record.index + 1)) continue;
      mark(record.index, `ledger event ${record.index + 1}: evidence.commit is not a reachable local Git commit`);
    }
  }

  for (const [id, item] of itemById) {
    const current = stateById.get(id);
    if (current === undefined) errors.push(`items: ${id} has no transition-ledger entry`);
    else if (current !== item.metadata.status) errors.push(`items: ${id} status does not match its final ledger transition`);
    if (item.metadata.status === "closed" && current === "closed") {
      const latest = [...events].reverse().find((event) => event?.id === id);
      const reachabilitySuperseded = (latest?.evidence?.kind === "reachability-amendment"
        && reachabilitySupersessions.has(latest.evidence.supersedesSequence))
        || (latest?.evidence?.kind === PRE_PUBLIC_CORE_REACHABILITY_KIND
        && prePublicCoreReachabilitySupersessions.has(latest.evidence.supersedesSequence));
      const final = [...events].reverse().find((event) => event?.id === id
        && event?.evidence?.kind !== "reachability-amendment"
        && event?.evidence?.kind !== PRE_PUBLIC_CORE_REACHABILITY_KIND);
      if (!reachabilitySuperseded && projectedClosureCommit(final) !== item.metadata.closure_commit) {
        const finding = isV2EvidenceAmendment(final)
          ? `items: ${id} closure_commit must equal its final ledger evidence.replacementCommit`
          : `items: ${id} closure_commit must equal its final ledger evidence.commit`;
        errors.push(isV2EvidenceAmendment(final) ? v2Finding("BOUND", finding) : finding);
      }
      if (isV2EvidenceAmendment(final) && item.metadata.closure_evidence !== final.evidence.reference) {
        errors.push(v2Finding("BOUND", `items: ${id} closure_evidence must equal its final ledger evidence.reference`));
      }
    }
  }
  return errors;
}
