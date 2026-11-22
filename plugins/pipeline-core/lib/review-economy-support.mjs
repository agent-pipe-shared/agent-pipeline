// SPDX-License-Identifier: SUL-1.0
// Guard module "review-economy-support" (layer 0), split out of review-economy.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { createHash } from "node:crypto";

export const REVIEW_ECONOMY_SCHEMA = "pipeline.review-economy.v1";

export const COURSE_CATALOG_VERSION = "pipeline-course-catalog.v1";

export const COURSE_KINDS = Object.freeze([
  "bounded-diagnosis",
  "scope-split",
  "authority-rebaseline",
  "preauthorized-route-change",
  "defer",
  "stop",
]);

export const COURSE_ELIMINATION_REASONS = Object.freeze([
  "not-applicable",
  "authority-missing",
  "budget-exhausted",
  "evidence-missing",
  "invariant-weakened",
  "route-unavailable",
  "trust-boundary-expansion",
  "materially-equivalent",
]);

export const TRUSTED_ENVIRONMENT_CODES = Object.freeze([
  "host-sandbox-bootstrap-rejected",
  "host-sandbox-capability-unsupported",
  "host-sandbox-broker-disconnected",
  "host-sandbox-calibrated-transport-failure",
]);

export const DIAGNOSTIC_TAIL_MAX_UTF8_BYTES = 4096;

export const REVIEW_LIMITS = Object.freeze({
  criticRounds: 4,
  correctionCommits: 3,
  productRetries: 1,
  environmentReroutes: 1,
});

// Historical lineage/projection records keep REVIEW_LIMITS unchanged. New
// dispatch admission follows D190: one full review, then correction-DIFF reviews until PASS or a PO decision. These limits gate only a
// FULL request after round 1; no round or correction-commit count refuses a diff round (see admitReviewAttempt).
export const CRITIC_DISPATCH_LIMITS = Object.freeze({
  criticRounds: 4,
  correctionCommits: REVIEW_LIMITS.correctionCommits,
});

export const CRITIC_REVIEW_ECONOMY_PROJECTION_SCHEMA = "pipeline.critic-review-economy-projection.v1";

export const CRITIC_REVIEW_FAILURE_CLASSES = Object.freeze([
  "no-result",
  "empty",
  "timeout",
  "child",
  "malformed",
  "incomplete",
  "drift",
  "internal",
]);

export const PROGRESS_COMPONENTS = Object.freeze([
  "boundTreeChanges",
  "verifiedOutputBytes",
  "traceBytes",
  "completedTestSteps",
  "deliveredResultBytes",
]);

export const SHA256 = /^[a-f0-9]{64}$/;

export const SHA40 = /^[a-f0-9]{40}$/;

export const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

// Any legitimate file name character; refuses C0/DEL/C1 controls (line breaks and NUL included) and the backslash anywhere.
export const PATH_FORBIDDEN_ANYWHERE = "(?![^]*[\\u0000-\\u001f\\u007f-\\u009f\\\\])";

const SAFE_PATH = new RegExp(`^(?!/)${PATH_FORBIDDEN_ANYWHERE}[^]{1,240}$`);

const FAULT_DOMAINS = new Set(["product", "execution-environment", "unknown"]);

const SIGNALS = new Set(["SIGABRT", "SIGBUS", "SIGFPE", "SIGHUP", "SIGILL", "SIGINT", "SIGKILL", "SIGPIPE", "SIGQUIT", "SIGSEGV", "SIGTERM", "SIGTRAP"]);

export function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function exactKeys(value, keys) {
  return isObject(value)
    && Object.keys(value).length === keys.length
    && keys.every((key) => Object.hasOwn(value, key));
}

export function safeInteger(value, maximum = Number.MAX_SAFE_INTEGER) {
  return Number.isSafeInteger(value) && value >= 0 && value <= maximum;
}

export function validRepoPath(value) {
  return typeof value === "string" && SAFE_PATH.test(value)
    && value.split("/").every((segment) => segment !== "" && segment !== "." && segment !== "..");
}

export function sortedUnique(values) {
  return [...new Set(values)].sort((left, right) => left < right ? -1 : left > right ? 1 : 0);
}

export function canonicalJson(value) {
  if (value === null || typeof value === "boolean" || typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) throw new TypeError("canonical JSON accepts safe integers only");
    return String(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (!isObject(value)) throw new TypeError("canonical JSON accepts plain JSON values only");
  const keys = Object.keys(value).sort((left, right) => left < right ? -1 : left > right ? 1 : 0);
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
}

export function sha256Canonical(value) {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

export const COURSE_CATALOG_SHA256 = sha256Canonical({
  version: COURSE_CATALOG_VERSION,
  kinds: COURSE_KINDS,
  eliminationReasons: COURSE_ELIMINATION_REASONS,
});

function validNullableExit(value) {
  return value === null || (Number.isInteger(value) && value >= 0 && value <= 255);
}

function validNullableSignal(value) {
  return value === null || SIGNALS.has(value);
}

/** Stable failure signature. Raw tails, elapsed time, paths and free text have no input channel. */
export function failureSignature(failure) {
  const keys = ["faultDomain", "capabilityId", "stage", "runner", "stableErrorCode", "exitCode", "signal", "boundedTailSha256"];
  if (!exactKeys(failure, keys)
    || !FAULT_DOMAINS.has(failure.faultDomain)
    || ![failure.capabilityId, failure.stage, failure.runner, failure.stableErrorCode].every((value) => typeof value === "string" && SAFE_ID.test(value))
    || !validNullableExit(failure.exitCode)
    || !validNullableSignal(failure.signal)
    || !SHA256.test(failure.boundedTailSha256)) {
    throw new TypeError("invalid closed failure signature input");
  }
  return sha256Canonical(failure);
}

/**
 * Classify only structured evidence. Timeout/nonzero/empty output/free prose do
 * not occur in the positive predicate and therefore remain unknown.
 */
export function classifyFailureEvidence(evidence) {
  const keys = ["productVerdict", "host"];
  if (!exactKeys(evidence, keys)) return { faultDomain: "unknown", code: "RE-CLASSIFIER-SHAPE" };
  if (isObject(evidence.productVerdict)
    && exactKeys(evidence.productVerdict, ["schemaValid", "outcome"])
    && evidence.productVerdict.schemaValid === true) {
    return evidence.productVerdict.outcome === "failed"
      ? { faultDomain: "product", code: "RE-PRODUCT-VERDICT" }
      : { faultDomain: "unknown", code: "RE-SCHEMA-VALID-NONFAILURE" };
  }
  const host = evidence.host;
  if (!isObject(host)
    || !exactKeys(host, ["structured", "code", "beforeProductStart", "evidenceSha256", "diagnostic", "calibration"])
    || host.structured !== true
    || host.beforeProductStart !== true
    || !TRUSTED_ENVIRONMENT_CODES.includes(host.code)
    || !SHA256.test(host.evidenceSha256)
    || host.diagnostic === null || !validDiagnostic(host.diagnostic)) {
    return { faultDomain: "unknown", code: "RE-NO-TRUSTED-HOST-PREDICATE" };
  }
  if (host.code !== "host-sandbox-calibrated-transport-failure") {
    if (host.calibration !== null) return { faultDomain: "unknown", code: "RE-UNEXPECTED-CALIBRATION" };
    return { faultDomain: "execution-environment", code: host.code, evidenceSha256: host.evidenceSha256 };
  }
  const calibration = host.calibration;
  if (!isObject(calibration)
    || !exactKeys(calibration, ["fresh", "exactHostCliVersionPrimitive", "identicalControlDigests", "liveSignatureMatched", "receiptSha256"])
    || calibration.fresh !== true
    || calibration.exactHostCliVersionPrimitive !== true
    || calibration.identicalControlDigests !== true
    || calibration.liveSignatureMatched !== true
    || !SHA256.test(calibration.receiptSha256)) {
    return { faultDomain: "unknown", code: "RE-CALIBRATION-INCOMPLETE" };
  }
  return { faultDomain: "execution-environment", code: host.code, evidenceSha256: host.evidenceSha256 };
}

export function validDiagnostic(diagnostic) {
  return diagnostic === null || (exactKeys(diagnostic, ["exitCode", "signal", "stdoutBytes", "stderrBytes", "stdoutOverflow", "stderrOverflow", "tailSha256", "capturedTailBytes"])
    && validNullableExit(diagnostic.exitCode)
    && validNullableSignal(diagnostic.signal)
    && safeInteger(diagnostic.stdoutBytes)
    && safeInteger(diagnostic.stderrBytes)
    && typeof diagnostic.stdoutOverflow === "boolean"
    && typeof diagnostic.stderrOverflow === "boolean"
    && SHA256.test(diagnostic.tailSha256)
    && safeInteger(diagnostic.capturedTailBytes, DIAGNOSTIC_TAIL_MAX_UTF8_BYTES));
}
