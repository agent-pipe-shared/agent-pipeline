// SPDX-License-Identifier: SUL-1.0
import { createHash } from "node:crypto";
import { CRITIC_EVIDENCE_SCHEMA, CRITIC_REQUIRED_SCHEMA, CRITIC_SKIP_SCHEMA, validateCriticDecision } from "./critic-skip-decision.mjs";

export const DISPATCH_RECORD_SCHEMA = "pipeline.dispatch-record.v4";
export const PREVIOUS_DISPATCH_RECORD_SCHEMA = "pipeline.dispatch-record.v3";
export const CLOSING_ALLOWANCE_SCHEMA = "pipeline.dispatch-closing-allowance.v1";
export const LEGACY_DISPATCH_RECORD_SCHEMA = "pipeline.dispatch-record.v2";
export const OUTCOME_CLASSIFICATION_SCHEMA = "pipeline.dispatch-outcome-classification.v1";
export const OUTCOME_CLASSIFICATIONS = Object.freeze(["authored-commit", "read-only", "stopped-without-commit", "completed-undelivered", "orchestrator-attested"]);
// D56: the orchestrator committed the worker's delivery itself and attests it; a weaker, visibly labelled assurance than a
// host-observed authored commit. It is never a host-observation substitute (see dispatch-authorship-verify, follow-up slice).
export const ORCHESTRATOR_ATTESTATION_SCHEMA = "pipeline.dispatch-orchestrator-attestation.v1";
export const ORCHESTRATOR_ATTESTED_ASSURANCE = "orchestrator-attested";
/** 17: the label of an orchestrator-attested record whose runner has no model authority here; the declared model is the briefing's, unobserved. */
export const MODEL_ASSURANCE_DECLARED_UNOBSERVED = "declared-unobserved";
/** C72 W6-OM (C54): the second label: the Antigravity host observed the model the child resolved to, and `attestation.observedModel` carries that id. */
export const MODEL_ASSURANCE_OBSERVED = "observed";
const RESERVED_NON_AUTHORING_OUTCOMES = Object.freeze({ "read-only-completed": "read-only", "stopped-without-commit": "stopped-without-commit" });
export const NON_TERMINAL_OUTCOMES = Object.freeze(["in-progress", "in progress", "started", "pending", "running"]);
export const NO_DELIVERY_OUTCOME = "completed-no-delivery";
// The dispatch-record owner-claim schemas and the interim outcome, moved down from lib/guard/dispatch-record-lane.mjs (which re-exports them under the same
// names) so lib/dispatch-record-liveness.mjs reads them without a lib to guard import (candidate 33 layering, ADR-0107).
export const DISPATCH_RECORD_OWNER_SCHEMA = "pipeline.dispatch-record-owner.v1";
export const DISPATCH_RECORD_INTERIM_OUTCOME = "committed-pending-report";
// A source-owned METHOD creation is distinct from the native PreToolUse v1 attempt.
export const LANDED_DISPATCH_RECORD_OWNER_SCHEMA = "pipeline.dispatch-record-owner.v2";
export const SAFE_TASK_ID = /^[A-Za-z0-9._-]+$/u;
const FULL_COMMIT = /^[a-f0-9]{40}$/u;
const SAFE_TOKEN = /^[A-Za-z0-9][A-Za-z0-9._:+/@-]{0,255}$/u;
const SAFE_OBSERVATION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;
const PRIVATE_ABSOLUTE_PATH = /(?<![A-Za-z0-9_%])(?:\/(?:home|Users|mnt\/[A-Za-z]|tmp|var\/tmp|root|private\/var)(?:\/[^\s"'`<>]*)?(?=$|[\s"'`<>,;:)\]])|[A-Za-z]:[\\/][^\s"'`<>]+|\\\\(?:[?.]|[A-Za-z0-9][A-Za-z0-9._-]{0,62})\\(?!\\)[^\s"'`<>]+)/iu;
const TOP_LEVEL_KEYS = Object.freeze([
  "schema", "taskId", "agentType", "model", "effort", "rulesetSha", "dispatcher", "candidateCommit",
  "resultSha256", "outcome", "commits", "log", "report", "modelOverride", "criticSkip", "criticRequired", "criticEvidence", "orchestratorAddedFiles", "closingAllowance",
]);
const V4_TOP_LEVEL_KEYS = Object.freeze([...TOP_LEVEL_KEYS, "outcomeClassification", "observationIdentity", "runner", "attestation"]);

function fail(code, message) {
  const error = new Error(message); error.code = code; throw error;
}
function exactKeys(value, allowed, label, required = allowed) {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail("record-shape", `${label} must be an object`);
  const keys = Object.keys(value);
  const unknown = keys.filter((key) => !allowed.includes(key));
  const missing = required.filter((key) => !Object.hasOwn(value, key));
  if (unknown.length > 0 || missing.length > 0) fail("record-shape", `${label} is not closed (unknown=${unknown.join(",") || "none"}; missing=${missing.join(",") || "none"})`);
}
function nonempty(value, label) {
  if (typeof value !== "string" || value.trim() !== value || value.length === 0 || value.length > 1024 || /[\0\r\n]/u.test(value)) fail("record-field", `${label} is invalid`);
  return value;
}
function durableText(value, label) {
  nonempty(value, label);
  if (PRIVATE_ABSOLUTE_PATH.test(value)) fail("record-private-path", `${label} contains a private absolute path`);
}
/** The v4 Final Return report is bounded prose, not a one-line metadata field. */
export function validateDurableDispatchReportText(value) {
  if (typeof value !== "string" || value.trim() === "" || Buffer.byteLength(value, "utf8") > 16384
    || /[\0\r]/u.test(value)) fail("record-report", "report.text is invalid");
  if (PRIVATE_ABSOLUTE_PATH.test(value)) fail("record-private-path", "report.text contains a private absolute path");
  return value;
}
export function denyPrivateAbsolutePaths(value, label, seen = new WeakSet()) {
  if (typeof value === "string") {
    if (PRIVATE_ABSOLUTE_PATH.test(value)) fail("record-private-path", `${label} contains a private absolute path`);
    return;
  }
  if (value === null || typeof value !== "object") return;
  if (seen.has(value)) fail("record-shape", `${label} is cyclic`);
  seen.add(value);
  if (Array.isArray(value)) value.forEach((entry, index) => denyPrivateAbsolutePaths(entry, `${label}[${index}]`, seen));
  else Object.entries(value).forEach(([key, entry]) => denyPrivateAbsolutePaths(entry, `${label}.${key}`, seen));
  seen.delete(value);
}
// C28 (AC-108): the SAME rule as the denial above, applied as a mask: a projection that must keep the text around a host path replaces exactly what the denial would refuse.
const PRIVATE_ABSOLUTE_PATH_EVERYWHERE = new RegExp(PRIVATE_ABSOLUTE_PATH.source, "giu");
export function maskPrivateAbsolutePaths(text) { return String(text).replace(PRIVATE_ABSOLUTE_PATH_EVERYWHERE, "<host-path>"); }
export function isSafeTaskId(value) { return typeof value === "string" && SAFE_TASK_ID.test(value); }
/** The one pattern of a host-observed model id, shared by the child worktree record (agy-host-observed-store.mjs) and the attestation below. */
export function isObservedModelId(value) { return typeof value === "string" && SAFE_TOKEN.test(value) && !PRIVATE_ABSOLUTE_PATH.test(value); }
export function isTerminalOutcome(outcome) {
  if (typeof outcome !== "string") return false;
  const normalized = outcome.trim().toLowerCase();
  return normalized !== "" && !NON_TERMINAL_OUTCOMES.includes(normalized);
}
export function isNoDeliveryOutcome(outcome) { return outcome === NO_DELIVERY_OUTCOME; }
export function reportSha256(text) { return createHash("sha256").update(text, "utf8").digest("hex"); }
export function isCommitAuthorshipOutcome(record) { return record?.outcomeClassification?.kind === "authored-commit"; }
export function isNonEmptyValue(value) {
  if (value === null || value === undefined) return false;
  if (typeof value === "string") return value.trim() !== "";
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "object") return Object.keys(value).length > 0;
  return Boolean(value);
}
export function declaredCommits(record) {
  const raw = record?.commits ?? record?.commit;
  const list = (Array.isArray(raw) ? raw : [raw]).filter((entry) => typeof entry === "string" && entry.trim() !== "");
  return list.length > 0 ? list : null;
}
function pathText(entry) {
  const text = typeof entry === "string" ? entry : entry?.path;
  if (typeof text !== "string") return null;
  const token = text.trim().replace(/^[`'"]+/u, "").split(/[\s`'",]+/u)[0];
  return token ? token.replace(/[.,;:]+$/u, "") : null;
}
export function declaredOrchestratorPaths(record) {
  const list = record?.report?.orchestratorAddedFiles ?? record?.orchestratorAddedFiles;
  return Array.isArray(list) ? list.map(pathText).filter(Boolean) : [];
}
export function declaredPaths(record) {
  const changed = record?.report?.changedFiles ?? record?.changedFiles;
  if (!Array.isArray(changed)) return null;
  const orchestrator = record?.report?.orchestratorAddedFiles ?? record?.orchestratorAddedFiles;
  return [changed, orchestrator].filter(Array.isArray).flatMap((list) => list.map(pathText).filter(Boolean));
}
export function coveringPath(commitPath, declared) {
  const target = commitPath.replace(/^\.\//u, "");
  return declared.find((entry) => {
    const candidate = entry.replace(/^\.\//u, "").replace(/\/$/u, "");
    return candidate === target || target.startsWith(`${candidate}/`);
  }) ?? null;
}
export function missingBriefingFields(record) {
  const missing = [];
  if (typeof record?.model !== "string" || record.model.trim() === "") missing.push("model");
  if (typeof record?.rulesetSha !== "string" || record.rulesetSha.trim() === "") missing.push("rulesetSha");
  if (!isNonEmptyValue(record?.report)) missing.push("report");
  return missing;
}

// K-32 (Glossover Epic 2, 29c): `[ ] ( )` are ordinary filename characters in framework route folders (Next.js `[...slug]`,
// `(group)`), and the host commit admits them. Every git call that takes such a path runs with --literal-pathspecs, so a bracket
// is never read as a glob. `* ? { } $` and a backtick stay refused; a leading `:` is refused because git reads it as pathspec magic.
export function normalizeDispatchRecordPath(value, label = "dispatch record path") {
  if (typeof value !== "string" || value.length === 0 || value.length > 512 || value.trim() !== value
    || value.startsWith("/") || value.startsWith(":") || value.includes("\\") || /[\0\r\n`$*?{}]/u.test(value)) fail("record-path", `${label} is not a literal repository-relative path`);
  const parts = value.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) fail("record-path", `${label} is not normalized`);
  return value;
}
function strictPathEntry(entry, label) {
  if (typeof entry === "string") {
    const match = /^(\S+?)(?:\s+-\s+.+)?$/u.exec(entry);
    if (!match) fail("record-path", `${label} string is malformed`);
    normalizeDispatchRecordPath(match[1], label);
    return;
  }
  exactKeys(entry, ["path"], label);
  normalizeDispatchRecordPath(entry.path, label);
}
function strictPathList(value, label) {
  if (!Array.isArray(value) || value.length > 512) fail("record-path", `${label} must be a bounded array`);
  value.forEach((entry, index) => strictPathEntry(entry, `${label}[${index}]`));
  const paths = value.map(pathText);
  if (new Set(paths).size !== paths.length) fail("record-path", `${label} contains duplicate paths`);
}

function validateRecord(record, { legacy, v3 = false }) {
  const required = TOP_LEVEL_KEYS.slice(0, 13);
  const allowed = legacy ? TOP_LEVEL_KEYS.filter((key) => !["criticRequired", "criticEvidence"].includes(key)) : v3 ? TOP_LEVEL_KEYS : V4_TOP_LEVEL_KEYS;
  const requiredKeys = legacy || v3 ? required : [...required, "outcomeClassification"];
  exactKeys(record, allowed, "dispatch record", requiredKeys);
  // This record is durable evidence. Apply the privacy invariant to every
  // persisted string before field-specific syntax and compatibility checks so
  // no newly added or annotation-bearing string lane can bypass it.
  denyPrivateAbsolutePaths(record, "dispatch record");
  const expectedSchema = legacy ? LEGACY_DISPATCH_RECORD_SCHEMA : v3 ? PREVIOUS_DISPATCH_RECORD_SCHEMA : DISPATCH_RECORD_SCHEMA;
  if (record.schema !== expectedSchema) fail("record-schema", `dispatch record schema must be ${expectedSchema}`);
  if (!legacy && !v3 && Object.hasOwn(record, "runner") && !["claude", "codex", "antigravity"].includes(record.runner)) fail("record-runner", "runner must name a supported host");
  if (!isSafeTaskId(record.taskId)) fail("record-task-id", "dispatch record taskId is unsafe");
  for (const [key, value] of [["agentType", record.agentType], ["model", record.model], ["effort", record.effort], ["rulesetSha", record.rulesetSha], ["dispatcher", record.dispatcher]]) nonempty(value, key);
  if (!SAFE_TOKEN.test(record.agentType) || !SAFE_TOKEN.test(record.effort)) fail("record-field", "agentType or effort is invalid");
  if (!FULL_COMMIT.test(record.candidateCommit)) fail("record-commit", "candidateCommit must be a full lowercase commit SHA");
  if (record.resultSha256 !== null && (typeof record.resultSha256 !== "string" || !/^[a-f0-9]{64}$/u.test(record.resultSha256))) fail("record-result", "resultSha256 must be null or a lowercase SHA-256 digest");
  if (typeof record.outcome !== "string" || !/^[a-z][a-z0-9-]*$/u.test(record.outcome)) fail("record-outcome", "outcome must be a lowercase slug");
  if (!Array.isArray(record.commits) || record.commits.length > 256 || record.commits.some((sha) => !FULL_COMMIT.test(sha)) || new Set(record.commits).size !== record.commits.length) fail("record-commit", "commits must be unique full lowercase commit SHAs");
  if ((legacy || v3) && isNoDeliveryOutcome(record.outcome) && record.commits.length !== 0) fail("record-no-delivery", "no-delivery terminal record must not claim authored commits");
  if ((legacy || v3) && isTerminalOutcome(record.outcome) && !isNoDeliveryOutcome(record.outcome) && (record.commits.length === 0 || record.commits.at(-1) !== record.candidateCommit)) {
    fail("record-commit-binding", "terminal dispatch record requires candidateCommit as the final commits entry");
  }
  const undeliveredV4 = !legacy && !v3 && record.outcomeClassification?.kind === "completed-undelivered";
  if (isTerminalOutcome(record.outcome) && record.resultSha256 === null && !undeliveredV4) fail("record-result", "terminal dispatch record requires resultSha256");
  if (!Array.isArray(record.log) || record.log.length > 2048) fail("record-log", "log must be a bounded array");
  // completed-undelivered is a host observation of a worker that returned nothing: no report, no worker activity to log.
  // D77 (K6, AC-163): the read validator refuses an empty terminal log only for v4. Committed v3 history with an empty
  // log stays readable; a NEW terminal v3 record is refused at write (assertTerminalLogForWrite).
  if (!legacy && !v3 && isTerminalOutcome(record.outcome) && !undeliveredV4 && record.log.length === 0) fail("record-log", TERMINAL_LOG_REPAIR);
  record.log.forEach((entry, index) => {
    exactKeys(entry, ["phase", "toolUseCount", "note"], `log[${index}]`, ["phase", "toolUseCount"]);
    nonempty(entry.phase, `log[${index}].phase`);
    if (!Number.isSafeInteger(entry.toolUseCount) || entry.toolUseCount < 0) fail("record-log", `log[${index}].toolUseCount is invalid`);
    if (Object.hasOwn(entry, "note")) durableText(entry.note, `log[${index}].note`);
  });
  if (record.report !== null) {
    exactKeys(record.report, ["text", "changedFiles", "orchestratorAddedFiles"], "report", ["text", "changedFiles"]);
    if (legacy || v3) durableText(record.report.text, "report.text");
    else validateDurableDispatchReportText(record.report.text);
    strictPathList(record.report.changedFiles, "report.changedFiles");
    if (Object.hasOwn(record.report, "orchestratorAddedFiles")) strictPathList(record.report.orchestratorAddedFiles, "report.orchestratorAddedFiles");
    if ((legacy || v3) && isNoDeliveryOutcome(record.outcome)
      && (record.report.changedFiles.length !== 0
        || (Object.hasOwn(record.report, "orchestratorAddedFiles") && record.report.orchestratorAddedFiles.length !== 0))) {
      fail("record-no-delivery", "no-delivery terminal record must have empty delivered and orchestrator paths");
    }
  } else if (isTerminalOutcome(record.outcome) && !undeliveredV4) fail("record-report", "terminal dispatch record requires report");
  if (Object.hasOwn(record, "orchestratorAddedFiles")) strictPathList(record.orchestratorAddedFiles, "orchestratorAddedFiles");
  if ((legacy || v3) && isNoDeliveryOutcome(record.outcome) && (record.orchestratorAddedFiles?.length ?? 0) !== 0) fail("record-no-delivery", "no-delivery terminal record must not claim top-level orchestrator paths");
  if (!legacy && !v3) {
    exactKeys(record.outcomeClassification, ["schema", "kind"], "outcomeClassification");
    if (record.outcomeClassification.schema !== OUTCOME_CLASSIFICATION_SCHEMA || !OUTCOME_CLASSIFICATIONS.includes(record.outcomeClassification.kind)) fail("record-outcome-classification", "outcomeClassification is invalid");
    const terminal = isTerminalOutcome(record.outcome);
    const kind = record.outcomeClassification.kind;
    if (kind === "completed-undelivered") {
      if (record.outcome !== NO_DELIVERY_OUTCOME || record.commits.length !== 0 || record.resultSha256 !== null || record.report !== null
        || (record.orchestratorAddedFiles?.length ?? 0) !== 0) fail("record-no-delivery", "undelivered observation cannot claim a result, commit, report or delivery paths");
      exactKeys(record.observationIdentity, ["dispatchId", "attemptId"], "observationIdentity");
      if (![record.observationIdentity.dispatchId, record.observationIdentity.attemptId].every((value) => typeof value === "string" && SAFE_OBSERVATION_ID.test(value))) fail("record-no-delivery", "undelivered observation identity is invalid");
      if (!Object.hasOwn(record, "criticRequired") || Object.hasOwn(record, "criticSkip") || Object.hasOwn(record, "criticEvidence")) fail("record-no-delivery", "undelivered observation must remain pending independent review");
    } else if (Object.hasOwn(record, "observationIdentity")) fail("record-outcome-classification", "observationIdentity is reserved for completed-undelivered");
    if (kind === "orchestrator-attested") {
      if (!Object.hasOwn(record, "attestation")) fail("record-outcome-classification", "orchestrator-attested classification requires an attestation");
      // 17: `modelAssurance` is optional and exists only for a runner whose model nothing here can observe; it is a label, never a
      // claim: a Claude record (whose model the agent frontmatter attests) must not carry it, and no other value is accepted.
      // C72 W6-OM: a second value, `observed`, only for an Antigravity record and only with the observed model id beside it; `declared-unobserved` carries none.
      const modelAssurance = Object.hasOwn(record.attestation ?? {}, "modelAssurance");
      const observedModel = Object.hasOwn(record.attestation ?? {}, "observedModel");
      // C75-C (R-2): `observedConversationId` (optional) names the Antigravity conversation whose own brain transcript the observed model was read from; it exists only beside observedModel.
      const observedConversation = Object.hasOwn(record.attestation ?? {}, "observedConversationId");
      exactKeys(record.attestation, ["schema", "assurance", "briefingSha256", "handbackSha256", ...(modelAssurance ? ["modelAssurance"] : []), ...(observedModel ? ["observedModel"] : []), ...(observedConversation ? ["observedConversationId"] : [])], "attestation");
      if (observedConversation && (!observedModel || typeof record.attestation.observedConversationId !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(record.attestation.observedConversationId))) fail("record-attestation", "attestation observedConversationId is a conversation id and exists only beside observedModel");
      if (modelAssurance && (![MODEL_ASSURANCE_DECLARED_UNOBSERVED, MODEL_ASSURANCE_OBSERVED].includes(record.attestation.modelAssurance) || record.runner === "claude" || typeof record.runner !== "string")) fail("record-attestation", `attestation modelAssurance is only ${MODEL_ASSURANCE_DECLARED_UNOBSERVED} or ${MODEL_ASSURANCE_OBSERVED} and only for a runner other than claude`);
      if (observedModel !== (modelAssurance && record.attestation.modelAssurance === MODEL_ASSURANCE_OBSERVED)) fail("record-attestation", `attestation observedModel exists exactly when modelAssurance is ${MODEL_ASSURANCE_OBSERVED}`);
      if (observedModel && (record.runner !== "antigravity" || !isObservedModelId(record.attestation.observedModel))) fail("record-attestation", "attestation observedModel is a model id and only for an antigravity record");
      if (record.attestation.schema !== ORCHESTRATOR_ATTESTATION_SCHEMA || record.attestation.assurance !== ORCHESTRATOR_ATTESTED_ASSURANCE) fail("record-attestation", "attestation schema or assurance is invalid");
      if (![record.attestation.briefingSha256, record.attestation.handbackSha256].every((value) => typeof value === "string" && /^[a-f0-9]{64}$/u.test(value))) fail("record-attestation", "attestation digests must be lowercase SHA-256");
      if (!terminal) fail("record-outcome-classification", "orchestrator-attested record must be terminal");
      if (Object.hasOwn(record, "criticSkip")) fail("record-critic-disposition", "orchestrator-attested record cannot skip independent review");
    } else if (Object.hasOwn(record, "attestation")) fail("record-outcome-classification", "attestation is reserved for orchestrator-attested");
    if (kind === "authored-commit" || kind === "orchestrator-attested") {
      if (Object.hasOwn(RESERVED_NON_AUTHORING_OUTCOMES, record.outcome)) fail("record-outcome-classification", `authored-commit classification must not use reserved outcome ${record.outcome}`);
      if (terminal && (record.commits.length === 0 || record.commits.at(-1) !== record.candidateCommit)) fail("record-commit-binding", "authored-commit terminal record requires candidateCommit as the final commits entry");
    } else if (kind !== "completed-undelivered") {
      const expectedOutcome = Object.entries(RESERVED_NON_AUTHORING_OUTCOMES).find(([, classification]) => classification === kind)?.[0];
      if (!terminal || record.outcome !== expectedOutcome) fail("record-outcome-classification", `${kind} classification requires outcome ${expectedOutcome}`);
      if (record.commits.length !== 0) fail("record-commit-binding", `${kind} record must not declare commits`);
    }
    if (terminal && !undeliveredV4 && (record.resultSha256 === null || record.report === null)) fail("record-result", "terminal dispatch record requires resultSha256 and report");
    if (terminal && !undeliveredV4 && record.resultSha256 !== reportSha256(record.report.text)) fail("record-result-binding", "resultSha256 must bind the exact report.text UTF-8 bytes");
  }
  if (Object.hasOwn(record, "closingAllowance")) {
    if (legacy) fail("record-shape", "legacy dispatch record does not support closingAllowance");
    const ca = record.closingAllowance;
    exactKeys(ca, ["schema", "taskId", "committed", "verifiedGreen", "remainsUndone", "nextBriefingAdjustments"], "closingAllowance");
    if (ca.schema !== CLOSING_ALLOWANCE_SCHEMA) fail("record-field", "closingAllowance schema is invalid");
    if (ca.taskId !== record.taskId) fail("record-field", "closingAllowance taskId must match dispatch record taskId");
    if (!Array.isArray(ca.committed) || ca.committed.some((c) => typeof c !== "string")) fail("record-field", "closingAllowance.committed must be an array of strings");
    if (isNoDeliveryOutcome(record.outcome) && ca.committed.length !== 0) fail("record-no-delivery", "no-delivery terminal record must not claim committed work in its closing allowance");
    if (!Array.isArray(ca.verifiedGreen) || ca.verifiedGreen.some((v) => !v || typeof v !== "object" || Array.isArray(v))) fail("record-field", "closingAllowance.verifiedGreen must be an array of objects");
    if (!Array.isArray(ca.remainsUndone) || ca.remainsUndone.some((r) => typeof r !== "string")) fail("record-field", "closingAllowance.remainsUndone must be an array of strings");
    if (!Array.isArray(ca.nextBriefingAdjustments) || ca.nextBriefingAdjustments.some((a) => typeof a !== "string")) fail("record-field", "closingAllowance.nextBriefingAdjustments must be an array of strings");
  }
  if (Object.hasOwn(record, "modelOverride")) {
    exactKeys(record.modelOverride, ["model", "effort", "rationale"], "modelOverride");
    nonempty(record.modelOverride.model, "modelOverride.model"); nonempty(record.modelOverride.effort, "modelOverride.effort"); durableText(record.modelOverride.rationale, "modelOverride.rationale");
  }
  if (Object.hasOwn(record, "criticSkip")) {
    if (legacy) {
      exactKeys(record.criticSkip, ["schema", "reason"], "criticSkip", ["schema"]);
      if (record.criticSkip.schema !== CRITIC_SKIP_SCHEMA) fail("record-field", "criticSkip schema is invalid");
      if (Object.hasOwn(record.criticSkip, "reason")) nonempty(record.criticSkip.reason, "criticSkip.reason");
    } else {
      try { validateCriticDecision(record.criticSkip, { required: false }); }
      catch (error) { fail("record-critic-trigger", error.message); }
    }
  }
  if (Object.hasOwn(record, "criticRequired")) {
    if (record.criticRequired?.schema !== CRITIC_REQUIRED_SCHEMA) fail("record-field", "criticRequired schema is invalid");
    try { validateCriticDecision(record.criticRequired, { required: true }); }
    catch (error) { fail("record-critic-trigger", error.message); }
  }
  if (Object.hasOwn(record, "criticEvidence")) {
    exactKeys(record.criticEvidence, ["schema", "taskId", "candidateCommit", "path", "sha256"], "criticEvidence");
    if (record.criticEvidence.schema !== CRITIC_EVIDENCE_SCHEMA) fail("record-field", "criticEvidence schema is invalid");
    if (record.criticEvidence.taskId !== record.taskId) fail("record-critic-binding", "criticEvidence taskId must match dispatch record taskId");
    if (record.criticEvidence.candidateCommit !== record.candidateCommit) fail("record-critic-binding", "criticEvidence candidateCommit must match dispatch record candidateCommit");
    normalizeDispatchRecordPath(record.criticEvidence.path, "criticEvidence.path");
    if (!/^(?:evidence|backlog\/evidence)\//u.test(record.criticEvidence.path)) fail("record-critic-binding", "criticEvidence.path must be under evidence/ or backlog/evidence/");
    if (!/^[a-f0-9]{64}$/u.test(record.criticEvidence.sha256)) fail("record-critic-binding", "criticEvidence.sha256 must be a lowercase SHA-256 digest");
  }
  if (!legacy) {
    const dispositions = Number(Object.hasOwn(record, "criticSkip")) + Number(Object.hasOwn(record, "criticRequired")) + Number(Object.hasOwn(record, "criticEvidence"));
    if (dispositions !== 1) fail("record-critic-disposition", "dispatch record v3 requires exactly one of criticSkip, criticRequired or criticEvidence");
    if ((legacy || v3) && isNoDeliveryOutcome(record.outcome) && Object.hasOwn(record, "criticSkip")) {
      fail("record-no-delivery", "no-delivery terminal record cannot claim an automatic criticSkip");
    }
  }
  return structuredClone(record);
}

const TERMINAL_LOG_REPAIR = "terminal dispatch record requires at least one log entry; append the mandatory phase entries (phase and toolUseCount) to the record's log before the terminal write";

/**
 * Write-path half of AC-163 (D77): a NEW terminal v3 or v4 record must carry at least one log entry. The
 * completed-undelivered v4 observation is exempt exactly as at read. Call with an already validated record.
 */
export function assertTerminalLogForWrite(record) {
  const undelivered = record.schema === DISPATCH_RECORD_SCHEMA && record.outcomeClassification?.kind === "completed-undelivered";
  if (isTerminalOutcome(record.outcome) && !undelivered && record.log.length === 0) fail("record-log", TERMINAL_LOG_REPAIR);
}

export function validateDispatchRecord(record) {
  return record?.schema === PREVIOUS_DISPATCH_RECORD_SCHEMA
    ? validateRecord(record, { legacy: false, v3: true })
    : validateRecord(record, { legacy: false });
}
export function validatePreviousDispatchRecord(record) { return validateRecord(record, { legacy: false, v3: true }); }

export function validateLegacyDispatchRecord(record) {
  return validateRecord(record, { legacy: true });
}

export function dispatchRecordSha256(record) {
  const canonical = `${JSON.stringify(validateDispatchRecord(record), null, 2)}\n`;
  return createHash("sha256").update(canonical).digest("hex");
}

/** Pure redacted projection of a validated dispatch record, shared by durable-evidence and audit-bundle raw verification. */
export function projectRedactedDispatchRecord(record) {
  const kind = record.outcomeClassification?.kind ?? null;
  const fields = {
    schema: "pipeline.durable-dispatch-evidence.v1",
    taskId: record.taskId,
    recordSchema: record.schema,
    runner: record.runner ?? null,
    agentType: record.agentType,
    model: record.model,
    effort: record.effort,
    rulesetSha: record.rulesetSha,
    dispatcher: record.dispatcher,
    candidateCommit: record.candidateCommit,
    commits: [...record.commits],
    outcome: record.outcome,
    outcomeKind: kind,
    assurance: record.schema === "pipeline.dispatch-record.v4" ? (kind === "authored-commit" ? "host-observed" : kind) : "recorded-unlabelled",
    resultSha256: record.resultSha256 ?? null,
    changedFiles: [...(record.report?.changedFiles ?? [])],
    criticDisposition: record.criticRequired ? "required" : record.criticSkip ? "skipped" : null,
  };
  const maskDeep = (value) => (typeof value === "string" ? maskPrivateAbsolutePaths(value)
    : Array.isArray(value) ? value.map(maskDeep)
      : value !== null && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([k, entry]) => [k, maskDeep(entry)])) : value);
  return maskDeep(fields);
}
