// SPDX-License-Identifier: SUL-1.0
// Guard module "onboarding-continuity-support" (layer 0), split out of onboarding-continuity.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { createHash, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { closeSync, constants, existsSync, fstatSync, fsyncSync, lstatSync, openSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveOnboardingPrivateState } from "./codex-onboarding-runtime.mjs";
import { LEGACY_CALIBRATION, LEGACY_STATE, NEUTRAL_CALIBRATION, NEUTRAL_STATE, resolveProjectAuthorityPaths } from "./project-authority.mjs";
import { inspectSignedDescriptorCustodyRepository } from "./worktree-lifecycle.mjs";
import { validPlanCancellation, validPlanMixedStateRecovery } from "./plan-spec-state-v2.mjs";

export const STATE_REPAIR_RECORD_SCHEMA = "pipeline.state-repair-record.v1";

export const HERE = dirname(fileURLToPath(import.meta.url));

export const SHA256_RE = /^[a-f0-9]{64}$/u;

export const SAFE_FEATURE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;

export function authorityPaths(root) {
  const authority = resolveProjectAuthorityPaths({ rootDir: root });
  if (authority.status === "ready") {
    return { state: authority.state, calibration: authority.calibration };
  }
  return {
    state: existsSync(join(root, NEUTRAL_STATE)) ? NEUTRAL_STATE : LEGACY_STATE,
    calibration: existsSync(join(root, NEUTRAL_CALIBRATION))
      ? NEUTRAL_CALIBRATION
      : LEGACY_CALIBRATION,
  };
}

export class KickoffError extends Error {
  constructor(code, message, { committed = false, reason = undefined } = {}) {
    super(message);
    this.name = "KickoffError";
    this.code = code;
    this.committed = committed;
    if (reason !== undefined) this.reason = reason;
  }
}

export function fail(code, message, options = undefined) {
  throw new KickoffError(code, message, options);
}

export function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function exactKeys(value, expected) {
  return isObject(value)
    && Object.keys(value).length === expected.size
    && Object.keys(value).every((key) => expected.has(key));
}

export function canonicalIsoTimestamp(value) {
  return typeof value === "string"
    && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString() === value;
}

const CLOSE_EVIDENCE_POINTER = /^\/closedFeatures\/(?:0|[1-9][0-9]*)\/continuityClose\/closeEvidence$/u;

function validStateRepairRecord(record) {
  if (!exactKeys(record, new Set([
    "schema", "reason", "sourceUpdatedAt", "planSha256", "stateBeforeSha256",
    "evidence", "preservedClaimant", "quarantinedAssertions", "affectedFeatureIds",
  ]))
    || record.schema !== STATE_REPAIR_RECORD_SCHEMA
    || record.reason !== "shared-close-evidence-path"
    || !canonicalIsoTimestamp(record.sourceUpdatedAt)
    || !SHA256_RE.test(record.planSha256 ?? "")
    || !SHA256_RE.test(record.stateBeforeSha256 ?? "")
    || !exactKeys(record.evidence, new Set(["artifactKind", "path", "observedSha256"]))
    || record.evidence.artifactKind !== "closeEvidence"
    || !SHA256_RE.test(record.evidence.observedSha256 ?? "")
    || !exactKeys(record.preservedClaimant, new Set(["featureId", "jsonPointer", "expectedSha256"]))
    || typeof record.preservedClaimant.featureId !== "string" || record.preservedClaimant.featureId.length === 0
    || !CLOSE_EVIDENCE_POINTER.test(record.preservedClaimant.jsonPointer ?? "")
    || !SHA256_RE.test(record.preservedClaimant.expectedSha256 ?? "")
    || !Array.isArray(record.quarantinedAssertions) || record.quarantinedAssertions.length < 1
    || !record.quarantinedAssertions.every((entry) => exactKeys(entry, new Set([
      "featureId", "jsonPointer", "formerAssertion",
    ]))
      && typeof entry.featureId === "string" && entry.featureId.length > 0
      && CLOSE_EVIDENCE_POINTER.test(entry.jsonPointer ?? "")
      && exactKeys(entry.formerAssertion, new Set(["schema", "featureId", "expectedRevision", "result", "closeEvidence"]))
      && entry.formerAssertion.schema === "pipeline.continuity-close.v0"
      && entry.formerAssertion.featureId === entry.featureId
      && Number.isSafeInteger(entry.formerAssertion.expectedRevision)
      && entry.formerAssertion.expectedRevision >= 0
      && exactKeys(entry.formerAssertion.result, new Set(["path", "sha256"]))
      && SHA256_RE.test(entry.formerAssertion.result.sha256 ?? "")
      && exactKeys(entry.formerAssertion.closeEvidence, new Set(["path", "sha256"]))
      && entry.formerAssertion.closeEvidence.path === record.evidence.path
      && SHA256_RE.test(entry.formerAssertion.closeEvidence.sha256 ?? "")
      && entry.formerAssertion.closeEvidence.sha256 !== record.evidence.observedSha256)
    || !Array.isArray(record.affectedFeatureIds)
    || record.affectedFeatureIds.length !== record.quarantinedAssertions.length + 1
    || new Set(record.affectedFeatureIds).size !== record.affectedFeatureIds.length
    || record.affectedFeatureIds[0] !== record.preservedClaimant.featureId
    || record.quarantinedAssertions.some((entry, index) => entry.featureId !== record.affectedFeatureIds[index + 1])
    || new Set([record.preservedClaimant.jsonPointer, ...record.quarantinedAssertions.map((entry) => entry.jsonPointer)]).size
      !== record.affectedFeatureIds.length) return false;
  try {
    safeRelativePath(record.evidence.path, "State repair evidence");
    for (const entry of record.quarantinedAssertions) {
      safeRelativePath(entry.formerAssertion.result.path, "quarantined Result binding");
    }
  } catch { return false; }
  return record.preservedClaimant.expectedSha256 === record.evidence.observedSha256;
}

export function validStateRepairRecords(state) {
  if (state.evidenceRepins !== undefined) {
    if (!Array.isArray(state.evidenceRepins) || !state.evidenceRepins.every(validEvidenceRepinEntry)) return false;
  }
  if (!validRigorHistoryField(state)) return false;
  if (state.stateRepairs === undefined) return true;
  if (!Array.isArray(state.stateRepairs) || !state.stateRepairs.every(validStateRepairRecord)) return false;
  if (state.stateRepairs.length === 0) return true;
  if (!Array.isArray(state.closedFeatures)
    || new Set(state.closedFeatures.map((entry) => entry?.id)).size !== state.closedFeatures.length) return false;

  // The record describes assertions on these exact append-only closed-feature
  // entries. An internally coherent record is insufficient: its pointers and
  // IDs must resolve to the same live entries, and another record cannot claim
  // the same preserved or removed assertion again.
  const featureIds = new Set();
  const pointers = new Set();
  for (const record of state.stateRepairs) {
    for (const claimant of [record.preservedClaimant, ...record.quarantinedAssertions]) {
      const index = Number(claimant.jsonPointer.split("/")[2]);
      if (!Number.isSafeInteger(index)
        || featureIds.has(claimant.featureId) || pointers.has(claimant.jsonPointer)) return false;
      const entry = state.closedFeatures[index];
      if (!closedEntryStaticShape(entry) || entry.id !== claimant.featureId) return false;
      featureIds.add(claimant.featureId);
      pointers.add(claimant.jsonPointer);
      if (claimant === record.preservedClaimant) {
        if (entry.continuityClose === undefined
          || entry.continuityClose.closeEvidence.path !== record.evidence.path
          || entry.continuityClose.closeEvidence.sha256 !== claimant.expectedSha256) return false;
      } else if (entry.continuityClose !== undefined) return false;
    }
  }
  return true;
}

function validClosedFeatureEntry(root, entry) {
  if (!closedEntryStaticShape(entry)) return false;
  if (entry.continuityClose !== undefined) {
    const close = entry.continuityClose;
    if (!validateClosedArtifact(root, close.result)
      || !validateClosedArtifact(root, close.closeEvidence)) return false;
  }
  return true;
}

export function validClosedTransitionState(root, state) {
  return isObject(state)
    && state.schema === "pipeline.state.v0"
    && state.activeFeature === undefined
    && state.continuity === undefined
    && state.planApproval === undefined
    && state.planRevocation === undefined
    && state.planApproved === false
    && canonicalIsoTimestamp(state.updatedAt)
    && Array.isArray(state.closedFeatures)
    && state.closedFeatures.length > 0
    && state.closedFeatures.every((entry) => validClosedFeatureEntry(root, entry))
    && validStateRepairRecords(state)
    && state.closedFeatures.at(-1).closedAt === state.updatedAt;
}

export function validDiscardedFeatureEntry(root, entry) {
  const expectedKeys = new Set(["id", "planPath", "phaseAtDiscard", "discardedAt", "discardedBy", "reason", "forCommit"]);
  if (entry?.planCancellation !== undefined) expectedKeys.add("planCancellation");
  if (entry?.planMixedStateRecovery !== undefined) expectedKeys.add("planMixedStateRecovery");
  if (!exactKeys(entry, expectedKeys)
    || typeof entry.id !== "string" || entry.id.length === 0
    || (entry.planCancellation !== undefined && (!validPlanCancellation(entry.planCancellation) || entry.planCancellation.featureId !== entry.id))
    || (entry.planMixedStateRecovery !== undefined && (!validPlanMixedStateRecovery(entry.planMixedStateRecovery) || entry.planMixedStateRecovery.featureId !== entry.id))
    || typeof entry.planPath !== "string" || entry.planPath.length === 0
    || !(entry.phaseAtDiscard === null || typeof entry.phaseAtDiscard === "string")
    || !canonicalIsoTimestamp(entry.discardedAt)
    || typeof entry.discardedBy !== "string" || entry.discardedBy.length === 0
    || typeof entry.reason !== "string" || entry.reason.length === 0
    || !(entry.forCommit === null || /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/u.test(entry.forCommit))) return false;
  try { safeRelativePath(entry.planPath, "discarded feature plan"); } catch { return false; }
  return true;
}

// `discard-feature` (pipeline-state.mjs:5516) deliberately never writes to
// `closedFeatures` -- a discard is an honest record of abandonment, not a
// manufactured closure -- so this is a sibling of validClosedTransitionState,
// not a replacement for it. A project may carry BOTH arrays (one feature
// closed, a later one discarded, or the reverse): validity is decided by
// timestamp, not by which array happens to exist -- the last entry of
// whichever array carries `updatedAt` must be well-formed, and every entry of
// BOTH arrays must be individually well-formed.
export function validDiscardedTransitionState(root, state) {
  if (!isObject(state)
    || state.schema !== "pipeline.state.v0"
    || state.activeFeature !== undefined
    || state.continuity !== undefined
    || state.planApproval !== undefined
    || state.planRevocation !== undefined
    || state.planApproved !== false
    || !canonicalIsoTimestamp(state.updatedAt)
    || !Array.isArray(state.discardedFeatures)
    || state.discardedFeatures.length === 0
    || !state.discardedFeatures.every((entry) => validDiscardedFeatureEntry(root, entry))
    || state.discardedFeatures.at(-1).discardedAt !== state.updatedAt
    || !validStateRepairRecords(state)) return false;
  if (state.closedFeatures !== undefined
    && (!Array.isArray(state.closedFeatures)
      || !state.closedFeatures.every((entry) => validClosedFeatureEntry(root, entry)))) return false;
  return true;
}

// Rigor journal fields the State writer records on submit-plan and close-feature
// (top-level `rigorHistory`, `closedEntry.rigorObservationSha256`,
// `closedEntry.rigorVerifyRows`). The literals below deliberately mirror the
// writer's closed key sets instead of importing them: this module must not
// import the writer side. Each shape is an exact-keys gate like its neighbours;
// the journal's entrySha256 values are NOT recomputed here.
const RIGOR_OID_RE = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;

const RIGOR_FEATURE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:+-]{0,127}$/u;

const RIGOR_BOUNDARIES = new Set(["plan-submission", "pre-close"]);

const RIGOR_PROFILES = new Set(["mini", "feature", "epic"]);

const RIGOR_REAUTHORIZATIONS = new Set([
  "selected-profile-unavailable",
  "existing-profile-reauthorization-required-before-enforcing-promotion",
  "not-required-by-floor",
  "candidate-binding-unavailable",
]);

const RIGOR_VERIFY_ROW_KEYS = new Set([
  "schema", "mode", "featureId", "boundary", "candidate", "entrySha256", "inputDigest",
  "retainedProfile", "disagreement", "reauthorization", "promotionAuthority",
]);

const RIGOR_JOURNAL_ENTRY_KEYS = new Set(["schema", "previousEntrySha256", "entrySha256", "body"]);

const RIGOR_JOURNAL_BODY_KEYS = new Set([
  "featureId", "planPath", "boundary", "observedAt", "candidate", "baselineCandidate",
  "inputs", "observation", "bindings", "fitnessProjection",
]);

const RIGOR_HISTORY_MAX_ENTRIES = 256;

function validRigorCandidate(value) {
  return exactKeys(value, new Set(["commit", "tree"]))
    && typeof value.commit === "string" && RIGOR_OID_RE.test(value.commit)
    && typeof value.tree === "string" && RIGOR_OID_RE.test(value.tree)
    && value.commit.length === value.tree.length;
}

function validRigorVerifyRow(row, featureId) {
  return exactKeys(row, RIGOR_VERIFY_ROW_KEYS)
    && row.schema === "pipeline.rigor-verify-row.v1"
    && row.mode === "report-only"
    && row.featureId === featureId
    && RIGOR_BOUNDARIES.has(row.boundary)
    && (row.candidate === null || validRigorCandidate(row.candidate))
    && typeof row.entrySha256 === "string" && SHA256_RE.test(row.entrySha256)
    && typeof row.inputDigest === "string" && SHA256_RE.test(row.inputDigest)
    && RIGOR_PROFILES.has(row.retainedProfile)
    && (row.disagreement === null
      || (exactKeys(row.disagreement, new Set(["selected", "derived", "agrees"]))
        && typeof row.disagreement.agrees === "boolean"))
    && RIGOR_REAUTHORIZATIONS.has(row.reauthorization)
    && row.promotionAuthority === "unavailable-no-threshold-promotion-granted";
}

function validClosedEntryRigorFields(entry) {
  if (!isObject(entry)) return false;
  if (entry.rigorObservationSha256 !== undefined
    && !(typeof entry.rigorObservationSha256 === "string" && SHA256_RE.test(entry.rigorObservationSha256))) return false;
  if (entry.rigorVerifyRows !== undefined
    && !(Array.isArray(entry.rigorVerifyRows)
      && entry.rigorVerifyRows.every((row) => validRigorVerifyRow(row, entry.id)))) return false;
  return true;
}

function validRigorHistoryField(state) {
  if (!isObject(state)) return false;
  if (state.rigorHistory === undefined) return true;
  const history = state.rigorHistory;
  if (!Array.isArray(history) || history.length > RIGOR_HISTORY_MAX_ENTRIES) return false;
  let previous = null;
  for (const row of history) {
    if (!exactKeys(row, RIGOR_JOURNAL_ENTRY_KEYS)
      || row.schema !== "pipeline.rigor-journal-entry.v1"
      || row.previousEntrySha256 !== previous
      || typeof row.entrySha256 !== "string" || !SHA256_RE.test(row.entrySha256)
      || !exactKeys(row.body, RIGOR_JOURNAL_BODY_KEYS)) return false;
    const body = row.body;
    if (typeof body.featureId !== "string" || !RIGOR_FEATURE_ID_RE.test(body.featureId)
      || typeof body.planPath !== "string"
      || !RIGOR_BOUNDARIES.has(body.boundary)
      || typeof body.observedAt !== "string" || !Number.isFinite(Date.parse(body.observedAt))
      || !(body.candidate === null || validRigorCandidate(body.candidate))
      || !(body.baselineCandidate === null || validRigorCandidate(body.baselineCandidate))
      || !isObject(body.inputs) || !isObject(body.observation) || !isObject(body.bindings)
      || !(body.fitnessProjection === null || isObject(body.fitnessProjection))) return false;
    previous = row.entrySha256;
  }
  return true;
}

export function closedEntryStaticShape(entry) {
  const baseKeys = new Set(["id", "planPath", "phaseAtClose", "closedAt", "closedBy", "forCommit"]);
  const expectedKeys = new Set(baseKeys);
  if (entry?.rigorObservationSha256 !== undefined) expectedKeys.add("rigorObservationSha256");
  if (entry?.rigorVerifyRows !== undefined) expectedKeys.add("rigorVerifyRows");
  if (entry?.planCancellation !== undefined) expectedKeys.add("planCancellation");
  if (entry?.planMixedStateRecovery !== undefined) expectedKeys.add("planMixedStateRecovery");
  if (entry?.architectureImpact !== undefined) expectedKeys.add("architectureImpact");
  if (entry?.architectureFitness !== undefined) expectedKeys.add("architectureFitness");
  if (entry?.continuityClose !== undefined) expectedKeys.add("continuityClose");
  if (entry?.coordinatorClose !== undefined) expectedKeys.add("coordinatorClose");
  if (entry?.auditReference !== undefined) expectedKeys.add("auditReference");
  if (!exactKeys(entry, expectedKeys)
    || typeof entry.id !== "string" || entry.id.length === 0
    || (entry.planCancellation !== undefined && (!validPlanCancellation(entry.planCancellation) || entry.planCancellation.featureId !== entry.id))
    || (entry.planMixedStateRecovery !== undefined && (!validPlanMixedStateRecovery(entry.planMixedStateRecovery) || entry.planMixedStateRecovery.featureId !== entry.id))
    || typeof entry.planPath !== "string" || entry.planPath.length === 0
    || !(entry.phaseAtClose === null || typeof entry.phaseAtClose === "string")
    || !(entry.architectureImpact === undefined || [
      "architecture-conforms",
      "architecture-decision-added",
      "architecture-decision-superseded",
      "architecture-summary-updated",
      "no-architecture-impact",
    ].includes(entry.architectureImpact))
    || !canonicalIsoTimestamp(entry.closedAt)
    || typeof entry.closedBy !== "string" || entry.closedBy.length === 0
    || !(entry.forCommit === null || /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/u.test(entry.forCommit))) return false;
  if (!validClosedEntryRigorFields(entry)) return false;
  if (entry.architectureFitness !== undefined) {
    const fitness = entry.architectureFitness;
    if (!exactKeys(fitness, new Set(["schema", "status", "rigorObservationSha256", "fitnessProjectionSha256", "candidate", "dispositions"]))
      || fitness.schema !== "pipeline.close-architecture-fitness.v1"
      || !["unavailable", "observed-open", "observed-pass", "source-drift"].includes(fitness.status)
      || fitness.rigorObservationSha256 !== entry.rigorObservationSha256
      || !(fitness.fitnessProjectionSha256 === null || SHA256_RE.test(fitness.fitnessProjectionSha256 ?? ""))
      || !Array.isArray(fitness.dispositions)
      || (fitness.status === "unavailable" && (fitness.fitnessProjectionSha256 !== null || fitness.dispositions.length !== 10))
      || (fitness.status === "observed-open" && (fitness.fitnessProjectionSha256 === null || fitness.dispositions.length === 0))
      || (fitness.status === "observed-pass" && (fitness.fitnessProjectionSha256 === null || fitness.dispositions.length !== 0))
      || (fitness.status === "source-drift" && (fitness.fitnessProjectionSha256 === null || fitness.dispositions.length !== 10))
      || !(fitness.candidate === null || validRigorCandidate(fitness.candidate))) return false;
    for (const row of fitness.dispositions) if (!exactKeys(row, new Set(["classId", "propertyId", "observedOutcome", "disposition", "reason"]))
      || !Number.isSafeInteger(row.classId) || row.classId < 1
      || typeof row.propertyId !== "string" || row.propertyId.length === 0
      || !["pass", "finding", "unavailable", "unsupported", "unknown"].includes(row.observedOutcome)
      || (row.observedOutcome === "pass" && fitness.status !== "source-drift")
      || row.disposition !== "open" || typeof row.reason !== "string" || row.reason.length < 1 || row.reason.length > 1024) return false;
  }
  try { safeRelativePath(entry.planPath, "closed feature plan"); } catch { return false; }
  if (entry.continuityClose !== undefined) {
    const close = entry.continuityClose;
    if (!exactKeys(close, new Set(["schema", "featureId", "expectedRevision", "result", "closeEvidence"]))
      || close.schema !== "pipeline.continuity-close.v0"
      || close.featureId !== entry.id
      || !Number.isSafeInteger(close.expectedRevision) || close.expectedRevision < 0
      || !exactKeys(close.result, new Set(["path", "sha256"]))
      || !exactKeys(close.closeEvidence, new Set(["path", "sha256"]))
      || !SHA256_RE.test(close.result.sha256 ?? "")
      || !SHA256_RE.test(close.closeEvidence.sha256 ?? "")) return false;
    try {
      safeRelativePath(close.result.path, "closed Result artifact");
    } catch { return false; }
  }
  if (entry.coordinatorClose !== undefined) {
    const coordinator = entry.coordinatorClose;
    if (!exactKeys(coordinator, new Set(["schema", "lifecycleId", "stateSha256", "revision", "phase"]))
      || coordinator.schema !== "pipeline.close-coordinator-reference.v1"
      || !/^[A-Za-z0-9._-]{1,100}$/u.test(coordinator.lifecycleId ?? "")
      || !SHA256_RE.test(coordinator.stateSha256 ?? "")
      || coordinator.revision !== 2
      || coordinator.phase !== "feature-close-prepared") return false;
  }
  if (entry.auditReference !== undefined) {
    const audit = entry.auditReference;
    if (!exactKeys(audit, new Set([
      "schema", "auditPlanSha256", "auditReceiptSha256", "criticVerifyLifecycleId",
      "criticVerifyLifecycleReceiptSha256", "outputPath",
    ]))
      || audit.schema !== "pipeline.feature-close-audit-reference.v1"
      || !SHA256_RE.test(audit.auditPlanSha256 ?? "")
      || !SHA256_RE.test(audit.auditReceiptSha256 ?? "")
      || !SHA256_RE.test(audit.criticVerifyLifecycleId ?? "")
      || !SHA256_RE.test(audit.criticVerifyLifecycleReceiptSha256 ?? "")
      || typeof audit.outputPath !== "string"
      || !/^audit-bundles\/[a-z][a-z0-9-]{2,63}\/(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(audit.outputPath)) return false;
  }
  return true;
}

export function validDesignTransitionState(state) {
  const valid = isObject(state)
    && state.schema === "pipeline.state.v0"
    && exactKeys(state.activeFeature, new Set(["id", "planPath", "phase"]))
    && typeof state.activeFeature.id === "string" && state.activeFeature.id.length > 0
    && typeof state.activeFeature.planPath === "string" && state.activeFeature.planPath.length > 0
    && state.activeFeature.phase === "design"
    && state.continuity === undefined
    && state.planApproval === undefined
    && state.planRevocation === undefined
    && state.planApproved === false
    && canonicalIsoTimestamp(state.updatedAt);
  if (!valid) return false;
  try { safeRelativePath(state.activeFeature.planPath, "active feature plan"); } catch { return false; }
  return true;
}

export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (isObject(value)) {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function canonicalSha256(value) {
  return sha256(Buffer.from(canonicalJson(value), "utf8"));
}

export function physicalRoot(rootDir) {
  let info;
  const requested = resolve(rootDir);
  try {
    info = lstatSync(requested);
  } catch {
    fail("KICKOFF-ROOT-UNAVAILABLE", "project root is unavailable");
  }
  if (!info.isDirectory() || info.isSymbolicLink()) {
    fail("KICKOFF-ROOT-UNSAFE", "project root must be a physical directory");
  }
  const actual = realpathSync(requested);
  if (actual !== requested) fail("KICKOFF-ROOT-UNSAFE", "project root must not resolve through a symlink");
  return actual;
}

export function safeRelativePath(value, label) {
  if (typeof value !== "string" || value.length < 1 || value.length > 240
    || isAbsolute(value) || value.includes("\\") || value.includes("\0")) {
    fail("KICKOFF-PATH-UNSAFE", `${label} path is unsafe`);
  }
  const parts = value.split("/");
  if (parts.some((part) => part.length === 0 || part === "." || part === "..")) {
    fail("KICKOFF-PATH-UNSAFE", `${label} path is unsafe`);
  }
  return value;
}

export function absoluteProjectPath(root, relativePath, label) {
  safeRelativePath(relativePath, label);
  const path = resolve(root, relativePath);
  const rel = relative(root, path);
  if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    fail("KICKOFF-PATH-UNSAFE", `${label} path escaped the project root`);
  }
  return path;
}

export function assertPhysicalChain(root, path, { leafMayBeAbsent = true } = {}) {
  const rel = relative(root, path);
  if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    fail("KICKOFF-PATH-UNSAFE", "project target escaped its root");
  }
  let cursor = root;
  const parts = rel.split(sep);
  for (let index = 0; index < parts.length; index += 1) {
    cursor = join(cursor, parts[index]);
    if (!existsSync(cursor)) {
      if (leafMayBeAbsent) return;
      fail("KICKOFF-PATH-UNAVAILABLE", "required project path is absent");
    }
    const info = lstatSync(cursor);
    if (info.isSymbolicLink()) fail("KICKOFF-PATH-UNSAFE", "project path contains a symlink");
    if (index < parts.length - 1 && !info.isDirectory()) {
      fail("KICKOFF-PATH-UNSAFE", "project path parent is not a directory");
    }
  }
}

export function readPhysicalFile(path, label) {
  const info = lstatSync(path);
  if (!info.isFile() || info.isSymbolicLink()) fail("KICKOFF-PATH-UNSAFE", `${label} is not a physical regular file`);
  if ((info.mode & 0o444) === 0) fail("KICKOFF-READ-UNAVAILABLE", `${label} is unreadable`);
  try {
    return readFileSync(path);
  } catch {
    fail("KICKOFF-READ-UNAVAILABLE", `${label} is unreadable`);
  }
}

export function observeOptionalProjectFile(root, relativePath, label) {
  const path = absoluteProjectPath(root, relativePath, label);
  assertPhysicalChain(root, path);
  if (!existsSync(path)) return { status: "absent", path, raw: null, sha256: null };
  const raw = readPhysicalFile(path, label);
  return { status: "present", path, raw, sha256: sha256(raw) };
}

// The one question this module asks over and over through the default spawn is the common directory of a root
// (`git rev-parse --path-format=absolute --git-common-dir`, twice per private-state resolution). Its answer is a pure
// function of the root's physical path and of the root's own `.git` DIRECTORY: it is replayed only while the root's
// physical path, the identity (device, inode, owner) of the root, its `.git` directory, that directory's `HEAD` and the
// ABSENCE of a `commondir` redirect are exactly those observed with the successful answer, and no GIT_* variable is
// set. Anything else -- a `.git` file or symlink, a missing entry, an injected spawn, other arguments or options --
// takes the real spawn, so every other git question is unchanged.
const COMMON_DIR_ARGV = Object.freeze(["rev-parse", "--path-format=absolute", "--git-common-dir"]);

const commonDirAnswers = new Map();

function commonDirEntryIdentity(path) {
  try {
    const info = lstatSync(path, { bigint: true });
    return `${info.dev}:${info.ino}:${info.uid}:${info.isDirectory() ? "d" : info.isFile() ? "f" : "o"}`;
  } catch { return "-"; }
}

// Variables that REDIRECT repository discovery make the question unanswerable from the directory alone (never replayed);
// the ones that only tune discovery or configuration are part of the witness, so a change of any of them is a new witness.
const COMMON_DIR_REDIRECTING_ENV = ["GIT_DIR", "GIT_COMMON_DIR", "GIT_WORK_TREE", "GIT_CONFIG_COUNT", "GIT_CONFIG_PARAMETERS"];

const COMMON_DIR_TUNING_ENV = ["GIT_CEILING_DIRECTORIES", "GIT_DISCOVERY_ACROSS_FILESYSTEM", "GIT_NAMESPACE", "GIT_CONFIG_GLOBAL", "GIT_CONFIG_SYSTEM", "GIT_CONFIG_NOSYSTEM", "GIT_EXEC_PATH"];

function commonDirWitness(cwd) {
  try {
    if (COMMON_DIR_REDIRECTING_ENV.some((name) => process.env[name] !== undefined)) return null;
    const root = realpathSync(cwd);
    const gitDirectory = join(root, ".git");
    const info = lstatSync(gitDirectory);
    if (!info.isDirectory() || info.isSymbolicLink() || !lstatSync(join(gitDirectory, "HEAD")).isFile()) return null;
    return [root, commonDirEntryIdentity(root), commonDirEntryIdentity(gitDirectory),
      commonDirEntryIdentity(join(gitDirectory, "HEAD")), commonDirEntryIdentity(join(gitDirectory, "commondir")),
      JSON.stringify(COMMON_DIR_TUNING_ENV.map((name) => process.env[name] ?? null))].join("|");
  } catch { return null; }
}

export function defaultGitSpawn(executable, argv, options) {
  const memoable = executable === "git" && Array.isArray(argv) && argv.length === COMMON_DIR_ARGV.length
    && argv.every((value, index) => value === COMMON_DIR_ARGV[index])
    && typeof options?.cwd === "string" && options.env === undefined;
  if (!memoable) return spawnSync(executable, argv, options);
  const witness = commonDirWitness(options.cwd);
  const key = `${options.cwd}\0${options.encoding ?? ""}`;
  if (witness !== null) {
    const hit = commonDirAnswers.get(key);
    if (hit !== undefined && hit.witness === witness) return { ...hit.result, output: [...hit.result.output] };
  }
  const result = spawnSync(executable, argv, options);
  if (witness !== null && result?.status === 0 && !result.error && typeof result.stdout === "string"
    && Array.isArray(result.output) && commonDirWitness(options.cwd) === witness) {
    if (commonDirAnswers.size >= 64) commonDirAnswers.delete(commonDirAnswers.keys().next().value);
    commonDirAnswers.set(key, { witness, result: { ...result, output: [...result.output] } });
  }
  return result;
}

export function resolvePrivate(root, repositoryCapability, {
  create = false,
  spawn = defaultGitSpawn,
  createdDirectories,
  createdDirectoryRecords,
} = {}) {
  try {
    return resolveOnboardingPrivateState(root, repositoryCapability, {
      create, spawn, createdDirectories, createdDirectoryRecords,
    });
  } catch {
    fail("KICKOFF-PRIVATE-UNAVAILABLE", "private onboarding state is unavailable");
  }
}

function validEvidenceRepinEntry(entry) {
  return isObject(entry)
    && typeof entry.featureId === "string" && entry.featureId.length > 0
    && typeof entry.artifactPath === "string" && entry.artifactPath.length > 0
    && SHA256_RE.test(entry.oldSha256 ?? "")
    && SHA256_RE.test(entry.newSha256 ?? "")
    && canonicalIsoTimestamp(entry.repinnedAt)
    && typeof entry.by === "string" && entry.by.length > 0;
}

export function validateClosedArtifact(root, binding) {
  if (!isObject(binding) || !SHA256_RE.test(binding.sha256 ?? "")) return false;
  try {
    const observed = observeOptionalProjectFile(root, binding.path, "closed continuity artifact");
    return observed.status === "present" && observed.sha256 === binding.sha256;
  } catch {
    return false;
  }
}

export function expectedStateBytes(value) {
  return Buffer.from(`${JSON.stringify(value, null, 2)}\n`, "utf8");
}

export function fsyncDirectory(path) {
  let fd;
  try {
    fd = openSync(path, "r");
    fsyncSync(fd);
  } catch (error) {
    if (!(process.platform === "win32"
      && ["EPERM", "EINVAL", "EISDIR", "ENOTSUP", "EBADF"].includes(error?.code))) {
      throw error;
    }
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function sameFileIdentity(record) {
  try {
    const info = lstatSync(record.path);
    return info.isFile() && !info.isSymbolicLink()
      && String(info.dev) === record.dev && String(info.ino) === record.ino
      && sha256(readFileSync(record.path)) === record.sha256;
  } catch { return false; }
}

export function writeExclusiveSynced(path, bytes, mode) {
  let fd;
  let identity;
  try {
    fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL
      | (constants.O_NOFOLLOW ?? 0), mode);
    const opened = fstatSync(fd);
    identity = { path, dev: String(opened.dev), ino: String(opened.ino), sha256: sha256(bytes) };
    writeFileSync(fd, bytes);
    fsyncSync(fd);
    return identity;
  } catch (error) {
    if (identity && existsSync(path) && sameFileIdentity(identity)) {
      try { unlinkSync(path); fsyncDirectory(dirname(path)); } catch {}
    }
    throw error;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export function unlinkOwned(record) {
  if (!record || !existsSync(record.path)) return;
  if (!sameFileIdentity(record)) throw new Error("kickoff artifact identity changed before cleanup");
  unlinkSync(record.path);
  fsyncDirectory(dirname(record.path));
}

function lockRecord(schema, token, ownerNonce, acquiredAtMs) {
  return {
    schema,
    token,
    ownerNonce,
    acquiredAtMs,
  };
}

function parseLock(path, schema) {
  try {
    const value = JSON.parse(readPhysicalFile(path, "kickoff writer lock").toString("utf8"));
    if (!exactKeys(value, new Set(["schema", "token", "ownerNonce", "acquiredAtMs"]))
      || value.schema !== schema
      || typeof value.token !== "string"
      || typeof value.ownerNonce !== "string"
      || !Number.isSafeInteger(value.acquiredAtMs)
      || value.acquiredAtMs < 0) return null;
    return value;
  } catch {
    return null;
  }
}

function publishLock(path, record) {
  writeExclusiveSynced(path, Buffer.from(`${JSON.stringify(record)}\n`, "utf8"), 0o600);
  fsyncDirectory(dirname(path));
}

export function acquireLock(path, schema, token, { nowMs = Date.now, lockStaleMs = 30_000 } = {}) {
  const clock = typeof nowMs === "function" ? nowMs : () => nowMs;
  const acquiredAtMs = clock();
  if (!Number.isSafeInteger(acquiredAtMs) || acquiredAtMs < 0
    || !Number.isSafeInteger(lockStaleMs) || lockStaleMs < 0) {
    fail("KICKOFF-LOCKED", "kickoff lock clock is invalid");
  }
  const ownerNonce = randomUUID();
  const record = lockRecord(schema, token, ownerNonce, acquiredAtMs);
  try {
    publishLock(path, record);
    return { path, record, recovered: false };
  } catch (error) {
    if (error?.code !== "EEXIST") fail("KICKOFF-LOCKED", "kickoff writer lock is unavailable");
  }

  const observed = parseLock(path, schema);
  if (observed === null
    || observed.token !== token
    || acquiredAtMs - observed.acquiredAtMs < lockStaleMs) {
    fail("KICKOFF-LOCKED", "kickoff writer lock is unavailable");
  }
  const recoveryPath = `${path}.recover`;
  try {
    publishLock(recoveryPath, record);
  } catch {
    fail("KICKOFF-LOCKED", "kickoff lock recovery is unavailable");
  }
  let recovered = false;
  try {
    const current = parseLock(path, schema);
    if (current === null
      || canonicalJson(current) !== canonicalJson(observed)
      || acquiredAtMs - current.acquiredAtMs < lockStaleMs) {
      fail("KICKOFF-LOCKED", "kickoff lock changed during recovery");
    }
    unlinkSync(path);
    fsyncDirectory(dirname(path));
    publishLock(path, record);
    recovered = true;
    unlinkSync(recoveryPath);
    fsyncDirectory(dirname(path));
    return { path, record, recovered: true };
  } finally {
    if (!recovered) {
      // A recovery guard with uncertain disposition deliberately remains. It
      // prevents either writer from claiming a second owner.
    }
  }
}

export function releaseLock(lock) {
  let current;
  try {
    current = JSON.parse(readPhysicalFile(lock.path, "kickoff writer lock").toString("utf8"));
  } catch {
    return false;
  }
  if (canonicalJson(current) !== canonicalJson(lock.record)) return false;
  try {
    unlinkSync(lock.path);
    fsyncDirectory(dirname(lock.path));
    return true;
  } catch {
    return false;
  }
}

export function continuityAuthorityEqual(a,b) { return canonicalJson(a) === canonicalJson(b); }

export function continuityAuthorityRepository(repository) {
  const actual = inspectSignedDescriptorCustodyRepository(repository?.primaryRoot);
  if (!continuityAuthorityEqual(actual,repository))
    fail('SDC-ROOT','continuity authority repository changed');
  return actual;
}
