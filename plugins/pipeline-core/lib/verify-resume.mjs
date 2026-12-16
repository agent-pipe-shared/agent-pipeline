#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

import { createHash } from "node:crypto";

export const VERIFY_PROGRESS_SCHEMA = "pipeline.verify-progress.v1";
export const VERIFY_SUITE_RECEIPT_SCHEMA = "pipeline.verify-suite-receipt.v2";
export const VERIFY_SUITE_RECEIPT_LEGACY_SCHEMA = "pipeline.verify-suite-receipt.v1";
export const VERIFY_RESUME_PLAN_SCHEMA = "pipeline.verify-resume-plan.v1";

const SHA256 = /^[a-f0-9]{64}$/u;
const OID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
const REASONS = new Set(["missing-receipt", "reuse-disabled", "corrupt-receipt", "not-successful", "suite-identity-drift", "candidate-drift", "suite-implementation-drift", "declared-input-drift", "environment-contract-drift", "verify-policy-drift", "case-completion-missing", "case-completion-policy-drift", "missing-log", "corrupt-log", "truncated-log", "dependency-invalidated"]);
const ROOT_RECEIPT_KEYS_V1 = ["schema", "runId", "candidate", "suite", "implementationSha256", "inputs", "environmentContractSha256", "policySha256", "status", "exitCode", "log", "startedAt", "completedAt", "receiptSha256"];
const ROOT_RECEIPT_KEYS_V2 = [...ROOT_RECEIPT_KEYS_V1, "caseCompletion"];

function object(value) { return value !== null && typeof value === "object" && !Array.isArray(value); }
function exact(value, keys) { return object(value) && Object.keys(value).length === keys.length && Object.keys(value).every((key) => keys.includes(key)); }
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (object(value)) return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}
export function digestJson(value) { return createHash("sha256").update(canonical(value)).digest("hex"); }
function candidate(value) { return exact(value, ["commit", "tree"]) && OID.test(value.commit) && OID.test(value.tree); }
function safePath(value) { return typeof value === "string" && value.length > 0 && value.length <= 512 && !value.startsWith("/") && !value.includes("\\") && !value.split("/").some((part) => part === "" || part === "." || part === ".."); }
function digestRef(value) { return exact(value, ["kind", "path", "sha256"]) && ID.test(value.kind) && value.path === null && SHA256.test(value.sha256); }
function fileRef(value) { return exact(value, ["path", "fileSha256"]) && safePath(value.path) && SHA256.test(value.fileSha256); }
function inputSet(value) {
  return exact(value, ["files", "nonFiles"])
    && Array.isArray(value.files) && value.files.length > 0 && value.files.length <= 256
    && value.files.every(fileRef) && value.files.every((ref, index) => index === 0 || value.files[index - 1].path < ref.path)
    && Array.isArray(value.nonFiles) && value.nonFiles.length > 0 && value.nonFiles.length <= 256
    && value.nonFiles.every(digestRef) && value.nonFiles.every((ref, index) => index === 0 || value.nonFiles[index - 1].kind < ref.kind);
}
function logRef(value) { return exact(value, ["path", "fileSha256", "byteLength", "truncated"]) && safePath(value.path) && SHA256.test(value.fileSha256) && Number.isSafeInteger(value.byteLength) && value.byteLength >= 0 && typeof value.truncated === "boolean"; }
function iso(value) { if (typeof value !== "string") return false; const time = Date.parse(value); return Number.isFinite(time) && new Date(time).toISOString() === value; }
function sortedUnique(values) { return Array.isArray(values) && values.length <= 256 && values.every((value, index) => ID.test(value) && (index === 0 || values[index - 1] < value)); }
function completionPolicy(value) {
  return value === null || (exact(value, ["schema", "caseIds", "maxBytes"])
    && value.schema === "pipeline.verify-case-completion-policy.v1"
    && Array.isArray(value.caseIds) && value.caseIds.length > 0 && value.caseIds.length <= 2_048
    && value.caseIds.every((id, index) => /^[A-Za-z][A-Za-z0-9._:-]{0,63}$/u.test(id) && (index === 0 || value.caseIds[index - 1] < id))
    && Number.isSafeInteger(value.maxBytes) && value.maxBytes >= 512 && value.maxBytes <= 1_048_576);
}
function completionAttestation(value) {
  return value === null || (exact(value, ["schema", "status", "policySha256", "caseSetSha256", "dispositionsSha256", "declaredCount", "disposedCount", "counts"])
    && value.schema === "pipeline.verify-case-completion-attestation.v1" && value.status === "complete"
    && [value.policySha256, value.caseSetSha256, value.dispositionsSha256].every((entry) => SHA256.test(entry))
    && Number.isSafeInteger(value.declaredCount) && value.declaredCount > 0 && value.disposedCount === value.declaredCount
    && exact(value.counts, ["pass", "fail", "skip", "todo"])
    && Object.values(value.counts).every((count) => Number.isSafeInteger(count) && count >= 0)
    && Object.values(value.counts).reduce((sum, count) => sum + count, 0) === value.declaredCount);
}
function validSuite(suite) {
  const keys = Object.keys(suite ?? {});
  const supportedShape = exact(suite, ["id", "implementationSha256", "inputs", "environmentContractSha256", "dependsOn"])
    || exact(suite, ["id", "implementationSha256", "inputs", "environmentContractSha256", "dependsOn", "caseCompletion"]);
  return supportedShape && ID.test(suite.id) && SHA256.test(suite.implementationSha256) && inputSet(suite.inputs)
    && SHA256.test(suite.environmentContractSha256) && sortedUnique(suite.dependsOn)
    && (!keys.includes("caseCompletion") || completionPolicy(suite.caseCompletion));
}

// Registration diagnostics. A rejected registration reaches the operator only
// as verify.mjs's `VERIFY-JOURNAL-FAILED: ${message}`, cut at 256 characters,
// so every message below stays one line and keeps its finding inside that cut:
// the id that IS the finding is quoted whole (ID bounds it at 128 characters),
// while untrusted text -- and any id sharing a message with a second one -- is
// elided at 64, so even a maximal pair still fits.
const ID_QUOTE_MAX = 128;
const TEXT_QUOTE_MAX = 64;
const SUITE_FIELDS = ["id", "implementationSha256", "inputs", "environmentContractSha256", "dependsOn", "caseCompletion"];
function asText(value) {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "bigint" || typeof value === "boolean") return String(value);
  return `<${value === null ? "null" : typeof value}>`;
}
function quoted(value, budget) { const printable = asText(value).replace(/[^ -~]/gu, "?"); return `"${printable.length > budget ? `${printable.slice(0, budget)}...` : printable}"`; }
// Diagnostic mirror of validSuite(): it gates nothing -- validSuite() alone
// decides what is accepted -- it only names which part of an already-rejected
// entry is at fault, so a gap here costs message precision, never admission.
// "has an invalid shape" is the fallback if it ever drifts behind validSuite().
function suiteDefect(suite) {
  if (!object(suite)) return "is not a registration object";
  const keys = Object.keys(suite);
  const missing = SUITE_FIELDS.slice(0, 5).find((field) => !keys.includes(field));
  if (missing !== undefined) return `is missing the ${missing} field`;
  const unexpected = keys.find((field) => !SUITE_FIELDS.includes(field));
  if (unexpected !== undefined) return `carries the unregistered field ${quoted(unexpected, TEXT_QUOTE_MAX)}`;
  if (!ID.test(suite.id)) return "has an invalid id field";
  if (!SHA256.test(suite.implementationSha256)) return "has an invalid implementationSha256 field";
  if (!inputSet(suite.inputs)) return "has an invalid inputs field";
  if (!SHA256.test(suite.environmentContractSha256)) return "has an invalid environmentContractSha256 field";
  if (!sortedUnique(suite.dependsOn)) return "has an invalid dependsOn field";
  if (Object.hasOwn(suite, "caseCompletion") && !completionPolicy(suite.caseCompletion)) return "has an invalid caseCompletion field";
  return "has an invalid shape";
}
function suiteLocation(suite, index) { return object(suite) && typeof suite.id === "string" && ID.test(suite.id) ? `suite ${quoted(suite.id, TEXT_QUOTE_MAX)} at index ${index}` : `suite at index ${index}`; }

export function verifySuiteReceiptSha256(receipt) { const { receiptSha256: omitted, ...body } = receipt ?? {}; return digestJson(body); }

export function validateVerifySuiteReceipt(receipt) {
  const legacy = receipt?.schema === VERIFY_SUITE_RECEIPT_LEGACY_SCHEMA;
  if (!(legacy ? exact(receipt, ROOT_RECEIPT_KEYS_V1) : exact(receipt, ROOT_RECEIPT_KEYS_V2))
    || (!legacy && receipt?.schema !== VERIFY_SUITE_RECEIPT_SCHEMA)) return { ok: false, code: "VERIFY-RECEIPT-SHAPE" };
  if (!ID.test(receipt.runId) || !candidate(receipt.candidate) || !ID.test(receipt.suite)) return { ok: false, code: "VERIFY-RECEIPT-IDENTITY" };
  if (!SHA256.test(receipt.implementationSha256) || !inputSet(receipt.inputs)) return { ok: false, code: "VERIFY-RECEIPT-INPUTS" };
  if (!SHA256.test(receipt.environmentContractSha256) || !SHA256.test(receipt.policySha256)) return { ok: false, code: "VERIFY-RECEIPT-POLICY" };
  if (receipt.status !== "completed" || !Number.isSafeInteger(receipt.exitCode) || receipt.exitCode < 0 || !logRef(receipt.log)) return { ok: false, code: "VERIFY-RECEIPT-TERMINAL" };
  if (!legacy && !completionAttestation(receipt.caseCompletion)) return { ok: false, code: "VERIFY-RECEIPT-CASE-COMPLETION" };
  if (!iso(receipt.startedAt) || !iso(receipt.completedAt) || Date.parse(receipt.completedAt) < Date.parse(receipt.startedAt)) return { ok: false, code: "VERIFY-RECEIPT-TIME" };
  if (!SHA256.test(receipt.receiptSha256) || verifySuiteReceiptSha256(receipt) !== receipt.receiptSha256) return { ok: false, code: "VERIFY-RECEIPT-DIGEST" };
  return { ok: true, code: null };
}

export function sealVerifySuiteReceipt(fields) {
  const receipt = { schema: VERIFY_SUITE_RECEIPT_SCHEMA, ...structuredClone(fields), caseCompletion: fields.caseCompletion ?? null, receiptSha256: "0".repeat(64) };
  receipt.receiptSha256 = verifySuiteReceiptSha256(receipt);
  const checked = validateVerifySuiteReceipt(receipt);
  if (!checked.ok) throw new TypeError(checked.code);
  return Object.freeze(receipt);
}

// ADR-0065 coupling (1): candidate-drift is demoted from a pre-emptive check to one that no
// longer gates the content checks -- it moved below implementationSha256/inputs/
// environmentContractSha256 instead of running before all three. For a Tier-A suite (the default;
// declares "declared-tree:*" somewhere in `inputs.nonFiles", ADR-0065 Decision clarification 2),
// this is not a weakening: a candidate whose tree differs at all changes that digest inside
// `inputs`, so declared-input-drift fires first and the suite is invalidated exactly as before --
// only the *reported reason* changes, never the verdict. The one case content checks cannot catch
// on their own is a candidate whose commit differs but whose tree is byte-identical (e.g. a
// metadata-only amend); candidate-drift, still present just lower in the chain, is the fallback
// that keeps that edge case invalidated too for Tier A.
//
// For a Tier-B suite (ADR-0065 candidate (b): `inputs.nonFiles` carries no "declared-tree:*" kind,
// because its declared inputs are a specific, narrow set of files/non-files that do not depend on
// overall candidate identity -- see `isTierBRegistration` in verify-journal.mjs, whose exact test
// this mirrors without importing it, to avoid a circular dependency) the candidate-drift check
// below is skipped only when the caller has explicitly opted into cross-candidate reuse (see
// `allowCrossCandidateReuse` below): its own declared files/non-files are already the full
// statement of what it depends on, and declared-input-drift (above) already invalidates it the
// instant any of THOSE change. Gating a Tier-B suite on candidate identity too would defeat
// candidate (b)'s entire purpose -- reuse across an unrelated commit -- while declared-input-drift
// already catches every change the Node `--permission` grant mediates. That containment is real
// but bounded, not absolute: ADR-0065's own Risk paragraph names paths the permission model does
// NOT mediate -- a spawned child, a native addon, an environment variable carrying content, a
// network fetch -- as exactly why Tier B is "the new trust boundary," which is also why Tier B
// forbids `--allow-child-process` rather than merely discouraging it, rather than a claim that a
// Tier-B suite cannot reach anything outside its declaration.
//
// ADR-0081 now permits cross-candidate receipt reuse at ordinary impacted boundaries while release
// remains full. `reuseReceipts: false` is the independent explicit escape for race, flake and
// environment checks that must re-execute selected suites at an unchanged candidate.
// `allowCrossCandidateReuse` (threaded through `context` from `planVerifyResume`'s caller) is that
// switch: it defaults to false/absent, so a Tier-B suite is gated by candidate-drift exactly like
// Tier A unless a caller explicitly opts in. This flag controls reuse across candidates;
// `reuseReceipts` controls whether any receipt may be reused in the current run.
function isTierARegistration(suite) {
  return suite.inputs.nonFiles.some((entry) => entry.kind.startsWith("declared-tree:"));
}

function firstDrift(suite, receipt, context) {
  const valid = validateVerifySuiteReceipt(receipt);
  if (!valid.ok) return "corrupt-receipt";
  if (receipt.exitCode !== 0) return "not-successful";
  if (receipt.suite !== suite.id) return "suite-identity-drift";
  if (receipt.implementationSha256 !== suite.implementationSha256) return "suite-implementation-drift";
  const ancestorList = Array.isArray(context.triageOnlyReuseAncestor)
    ? context.triageOnlyReuseAncestor
    : (context.triageOnlyReuseAncestor !== null && typeof context.triageOnlyReuseAncestor === "object" ? [context.triageOnlyReuseAncestor] : []);
  const ancestor = suite.id === "baseline-security" || suite.id === "baseline-manifest"
    ? null
    : (ancestorList.find((entry) => entry !== null && typeof entry === "object"
        && OID.test(entry.commit ?? "") && OID.test(entry.tree ?? "")
        && receipt.candidate?.commit === entry.commit
        && receipt.candidate?.tree === entry.tree) ?? null);
  const ancestorMatch = ancestor !== null;
  let effectiveInputs = suite.inputs;
  if (ancestorMatch && digestJson(receipt.inputs) !== digestJson(suite.inputs)) {
    const currentTreeSha = createHash("sha256").update(context.candidate.tree).digest("hex");
    const ancestorTreeSha = createHash("sha256").update(ancestor.tree).digest("hex");
    if (suite.inputs.nonFiles.some((entry) => entry.kind === "declared-tree:root" && entry.sha256 === currentTreeSha)) {
      effectiveInputs = {
        ...suite.inputs,
        nonFiles: suite.inputs.nonFiles.map((entry) => (entry.kind === "declared-tree:root" ? { ...entry, sha256: ancestorTreeSha } : entry)),
      };
    }
  }
  if (digestJson(receipt.inputs) !== digestJson(effectiveInputs)) return "declared-input-drift";
  if (receipt.environmentContractSha256 !== suite.environmentContractSha256) return "environment-contract-drift";
  if (!ancestorMatch && (isTierARegistration(suite) || !context.allowCrossCandidateReuse) && (receipt.candidate.commit !== context.candidate.commit || receipt.candidate.tree !== context.candidate.tree)) return "candidate-drift";
  const ancestorPolicies = !ancestorMatch ? [] : [
    ...(typeof ancestor.policySha256 === "string" && ancestor.policySha256.length > 0 ? [ancestor.policySha256] : []),
    ...(Array.isArray(ancestor.policySha256List) ? ancestor.policySha256List.filter((v) => typeof v === "string" && v.length > 0) : []),
  ];
  const policyMatch = receipt.policySha256 === context.policySha256 || ancestorPolicies.includes(receipt.policySha256);
  if (!policyMatch) return "verify-policy-drift";
  const requiredCompletion = suite.caseCompletion ?? null;
  if (requiredCompletion !== null) {
    if (receipt.schema !== VERIFY_SUITE_RECEIPT_SCHEMA || receipt.caseCompletion === null) return "case-completion-missing";
    if (receipt.caseCompletion.policySha256 !== digestJson(requiredCompletion)) return "case-completion-policy-drift";
  }
  const log = context.logs?.[suite.id];
  if (!logRef(log)) return "missing-log";
  if (receipt.log.truncated || log.truncated) return "truncated-log";
  if (digestJson(log) !== digestJson(receipt.log)) return "corrupt-log";
  return null;
}

function assertAcyclic(suites) {
  const byId = new Map(suites.map((suite) => [suite.id, suite]));
  const visiting = new Set();
  const visited = new Set();
  function visit(id) {
    if (visiting.has(id)) throw new TypeError(`Verify dependency cycle is invalid: suite ${quoted(id, ID_QUOTE_MAX)} is part of a dependency cycle`);
    if (visited.has(id)) return;
    visiting.add(id);
    for (const dependency of byId.get(id).dependsOn) visit(dependency);
    visiting.delete(id);
    visited.add(id);
  }
  for (const suite of suites) visit(suite.id);
}

export function verifyResumePlanSha256(plan) { const { planSha256: omitted, ...body } = plan ?? {}; return digestJson(body); }

export function createPublicVerifyRunEvidence({ runId, policySha256, resumePlanSha256, terminalSha256, registeredSuiteCount, terminalReceiptCount, terminalStatus, receiptReuse }) {
  if (!ID.test(runId) || ![policySha256, resumePlanSha256, terminalSha256].every((value) => SHA256.test(value))
    || !Number.isSafeInteger(registeredSuiteCount) || registeredSuiteCount < 1
    || !Number.isSafeInteger(terminalReceiptCount) || terminalReceiptCount < 0 || terminalReceiptCount > registeredSuiteCount
    || !["passed", "failed"].includes(terminalStatus)
    || !["allowed", "disabled"].includes(receiptReuse)) throw new TypeError("Verify run evidence is invalid");
  return Object.freeze({
    runId,
    policySha256,
    resumePlanSha256,
    terminalSha256,
    registeredSuiteCount,
    terminalReceiptCount,
    receiptReuse,
    status: terminalStatus === "passed" && terminalReceiptCount === registeredSuiteCount ? "passed" : "failed",
  });
}

export function planVerifyResume({ runId, candidate: currentCandidate, suites, receipts = {}, logs = {}, policySha256, allowCrossCandidateReuse = false, reuseReceipts = true, triageOnlyReuseAncestor = null }) {
  if (!ID.test(runId) || !candidate(currentCandidate) || !Array.isArray(suites) || suites.length === 0 || !SHA256.test(policySha256) || typeof reuseReceipts !== "boolean") throw new TypeError("Verify registration is invalid");
  const ids = new Set();
  for (const [index, suite] of suites.entries()) {
    if (!validSuite(suite)) throw new TypeError(`Verify suite registration is invalid: ${suiteLocation(suite, index)} ${suiteDefect(suite)}`);
    if (ids.has(suite.id)) throw new TypeError(`Verify suite registration is invalid: duplicate suite id ${quoted(suite.id, ID_QUOTE_MAX)}, registered again at index ${index}`);
    ids.add(suite.id);
  }
  for (const suite of suites) {
    const offender = suite.dependsOn.findIndex((id) => !ids.has(id) || id === suite.id);
    if (offender >= 0) throw new TypeError(`Verify dependency registration is invalid: suite ${quoted(suite.id, TEXT_QUOTE_MAX)} depends on ${suite.dependsOn[offender] === suite.id ? "itself" : `unregistered suite id ${quoted(suite.dependsOn[offender], TEXT_QUOTE_MAX)}`}`);
  }
  assertAcyclic(suites);

  const reasons = new Map();
  for (const suite of suites) reasons.set(suite.id, receipts[suite.id] === undefined
    ? { code: "missing-receipt", dependency: null }
    : !reuseReceipts
      ? { code: "reuse-disabled", dependency: null }
      : { code: firstDrift(suite, receipts[suite.id], { candidate: currentCandidate, logs, policySha256, allowCrossCandidateReuse, triageOnlyReuseAncestor }), dependency: null });
  let changed = true;
  while (changed) {
    changed = false;
    for (const suite of suites) {
      if (reasons.get(suite.id).code !== null) continue;
      const dependency = suite.dependsOn.find((id) => reasons.get(id).code !== null);
      if (dependency) { reasons.set(suite.id, { code: "dependency-invalidated", dependency }); changed = true; }
    }
  }

  const reusable = [];
  const rerun = [];
  const invalidated = [];
  const reasonList = [];
  for (const suite of suites) {
    const reason = reasons.get(suite.id);
    if (reason.code === null) reusable.push(suite.id);
    else {
      if (!REASONS.has(reason.code)) throw new TypeError("Verify invalidation reason is not registered");
      rerun.push(suite.id);
      reasonList.push({ suite: suite.id, code: reason.code, dependency: reason.dependency });
      if (reason.code !== "missing-receipt") invalidated.push(suite.id);
    }
  }
  const plan = { schema: VERIFY_RESUME_PLAN_SCHEMA, runId, candidate: { commit: currentCandidate.commit, tree: currentCandidate.tree }, policySha256, reusable: reusable.sort(), rerun: rerun.sort(), invalidated: invalidated.sort(), reasons: reasonList.sort((a, b) => a.suite.localeCompare(b.suite)), planSha256: "0".repeat(64) };
  plan.planSha256 = verifyResumePlanSha256(plan);
  return Object.freeze(plan);
}
