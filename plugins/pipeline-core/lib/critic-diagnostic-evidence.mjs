// SPDX-License-Identifier: SUL-1.0
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";
import { validateVerifySelection } from "./verify-selection.mjs";

export const CRITIC_DIAGNOSTIC_SCHEMA = "pipeline.critic-diagnostic-evidence.v1";
const SHA = /^[a-f0-9]{64}$/u;
const OID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
const exact = (value, keys) => value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
export const diagnosticDigest = bytes => createHash("sha256").update(bytes).digest("hex");
function fail(code, message = code) { const error = new Error(message === code ? code : `${code}: ${message}`); error.code = code; throw error; }
/** N40: the one wording for a --full-verify evidence file whose selection did not run every suite. */
export function fullVerifyExecutionRefusal(observed) {
  return `the full-Verify evidence ran as "${observed.execution}" (mode ${observed.mode}), not a full run, so it cannot be recorded as fullVerify. Produce it again with verify-evidence-producer.mjs --mode critic --commit <candidate> --base <candidate> --out <evidence path> (a base equal to the candidate makes the selection fall back to a full run; with an ordinary base the selection stays "impacted"), and pass that evidence file as --full-verify`;
}
export function diagnosticPath(path) {
  if (typeof path !== "string" || path.length > 240 || !path || isAbsolute(path) || /[\\\x00-\x1f]/u.test(path) || path.split("/").some(part => !part || part === "." || part === "..")) fail("CDI-PATH");
  return path;
}
export function readDiagnosticArtifact(root, path) {
  diagnosticPath(path);
  const realRoot = realpathSync(root), absolute = resolve(realRoot, path);
  const rel = relative(realRoot, realpathSync(absolute));
  const stat = lstatSync(absolute);
  if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel) || stat.isSymbolicLink() || !stat.isFile() || stat.size > 16 * 1024 * 1024) fail("CDI-ARTIFACT");
  return readFileSync(absolute);
}
const FEATURE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
/** Where a Critic diagnostic may live: evidence/<rest> (featureId null) or specs/<id>/evidence/<rest>. Anything else is null. */
export function diagnosticEvidenceLocation(path) {
  try { diagnosticPath(path); } catch { return null; }
  const parts = path.split("/");
  if (parts[0] === "evidence" && parts.length > 1) return { featureId: null };
  if (parts[0] === "specs" && parts.length > 3 && parts[2] === "evidence" && FEATURE_ID.test(parts[1])) return { featureId: parts[1] };
  return null;
}
export function newDiagnosticPath(root, path) {
  diagnosticPath(path);
  if (diagnosticEvidenceLocation(path) === null) fail("CDI-OUTPUT-PATH", "diagnostic evidence is written under evidence/ or specs/<feature-id>/evidence/");
  const realRoot = realpathSync(root);
  let at = realRoot;
  for (const part of path.split("/")) {
    at = resolve(at, part);
    if (existsSync(at) && lstatSync(at).isSymbolicLink()) fail("CDI-OUTPUT-PATH");
  }
  if (existsSync(at)) fail("CDI-OUTPUT-EXISTS", `${path} already exists and evidence is never overwritten; pass a new --log or --out name.`);
  return at;
}
function git(root, args) {
  const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024, timeout: 10000 });
  if (result.error || result.status !== 0) fail("CDI-GIT");
  return result.stdout;
}
function candidateBinding(root, candidate) {
  const commit = git(root, ["rev-parse", "--verify", `${candidate}^{commit}`]).trim();
  const tree = git(root, ["rev-parse", `${commit}^{tree}`]).trim();
  if (!OID.test(commit) || !OID.test(tree)) fail("CDI-CANDIDATE");
  return { commit, tree };
}
function source(root, candidate, path) {
  diagnosticPath(path);
  return { path, sha256: diagnosticDigest(git(root, ["show", `${candidate}:${path}`])) };
}
/** Critic diagnostics only. This NEVER satisfies candidate/push/release qualification. */
export function inspectCriticVerifyDiagnostic(value, candidate) {
  const s = value?.selection;
  if (value?.schema !== "pipeline.verify-evidence.v0" || value.commit !== candidate.commit || value.tree !== candidate.tree || !validateVerifySelection(s) || s.candidateCommit !== value.commit || s.mode !== "critic" || !(s.unmatchedPaths.length === 0 || (s.execution === "full" && s.omittedSuiteIds.length === 0)) || !Number.isInteger(value.exitCode) || value.exitCode < 0 || !Array.isArray(value.steps) || value.steps.length === 0 || value.steps.some(step => !step || typeof step.name !== "string" || !Number.isInteger(step.exitCode) || step.exitCode < 0)) fail("CDI-VERIFY");
  if (value.exitCode === 0 && value.steps.some(step => step.exitCode !== 0)) fail("CDI-VERIFY");
  return { kind: "verify-diagnostic", status: value.exitCode === 0 ? "passed" : "failed", exitCode: value.exitCode, mode: s.mode, execution: s.execution };
}
function validateReference(value) {
  if (!exact(value, ["path", "sha256"]) || !SHA.test(value.sha256)) fail("CDI-REFERENCE");
  diagnosticPath(value.path);
}
/**
 * C30F-G2: a capture made at a HEAD AFTER the candidate is admitted only when that HEAD's tree is the one the header names and every commit between the
 * candidate and it is evidence-only by the course classifier (the feature is named by the diagnostic's own spec path); anything else stays refused.
 * This leaf cannot import the classifier (critic-course-admission.mjs imports this file, and the graph behind it is order-sensitive), so that module
 * installs it when it loads. Where it is not loaded, or for an exact-head caller, no follower is admitted: the capture must name the candidate, as before.
 */
let followerClassifier = null;
export function installEvidenceOnlyFollowerClassifier(classify) { followerClassifier = typeof classify === "function" ? classify : null; }
function evidenceOnlyFollowerIdentity(identity, candidate, { root, followerRoot, specPath, exactCaptureHead }) {
  const featureId = /^specs\/([A-Za-z0-9][A-Za-z0-9._-]*)\//u.exec(specPath ?? "")?.[1];
  // The follower commits live in the repository the capture was made in. A caller that validates inside a disposable checkout (which holds the candidate only) names
  // that repository as `followerRoot`; the classifier and the tree check run there, everything else still runs against `root`.
  const where = followerRoot ?? root;
  if (exactCaptureHead === true || followerClassifier === null || typeof where !== "string" || featureId === undefined) return false;
  try {
    if (git(where, ["rev-parse", `${identity[1]}^{tree}`]).trim() !== identity[2]) return false;
  } catch { return false; }
  return followerClassifier({ repoRoot: where, featureId, candidateCommit: candidate.commit, headCommit: identity[1] }).ok === true;
}
/**
 * C66 TF3B (ADR-0122 Decision 3): the two assurance labels. A captured log is process output the producer observed; a derived log is built from a Verify receipt of the same commit, tree and command and is
 * never process output. The header form decides, and the JSON label must say the same: the derived header is valid only with the derived label, the old header only with the captured one.
 */
export const CAPTURED_ASSURANCE = "captured-process-output-not-host-attested";
export const DERIVED_ASSURANCE = "verify-receipt-derived";
function validateCaptureHeader(text, label, exitCode, candidate, followerContext, assurance) {
  const prefix = /^command: ([^\r\n]+)\nlabel: ([a-z0-9][a-z0-9-]{0,63})\nexitCode: (0|[1-9][0-9]*)\n/u.exec(text);
  if (!prefix || prefix[2] !== label || Number(prefix[3]) !== exitCode) return false;
  let body = text.slice(prefix[0].length);
  let derived = false;
  if (!body.startsWith("--- stdout ---\n")) {
    const identity = /^head: ([a-f0-9]{40})\ntree: ([a-f0-9]{40})\ndirty: (true|false)\n/u.exec(body);
    if (!identity || (identity[1] !== candidate.commit || identity[2] !== candidate.tree) && !evidenceOnlyFollowerIdentity(identity, candidate, followerContext)) return false;
    body = body.slice(identity[0].length);
    const candLine = /^candidate: ([a-f0-9]{40}) \(tree ([a-f0-9]{40})\)\n/u.exec(body);
    if (candLine) {
      if (candLine[1] !== candidate.commit || candLine[2] !== candidate.tree) return false;
      body = body.slice(candLine[0].length);
    }
    const marker = /^assurance: verify-receipt-derived\nreceiptSha256: [a-f0-9]{64}\n/u.exec(body);
    if (marker) {
      // A derived log names exactly the candidate (no follower HEAD), a clean tree and exit code 0: only a passing receipt is ever derived from.
      if (exitCode !== 0 || identity[1] !== candidate.commit || identity[2] !== candidate.tree || identity[3] !== "false") return false;
      derived = true;
      body = body.slice(marker[0].length);
    }
  }
  if ((assurance === DERIVED_ASSURANCE) !== derived) return false;
  if (!body.startsWith("--- stdout ---\n")) return false;
  const stderrMarker = "\n--- stderr ---\n";
  const separator = body.indexOf(stderrMarker, "--- stdout ---\n".length);
  return separator >= 0;
}
export function validateCriticDiagnostic(value, { root, candidate, spec = null, guardrails = null, readArtifact = path => readDiagnosticArtifact(root, path), exactCaptureHead = false, followerRoot } = {}) {
  if (!exact(value, ["schema", "producer", "assurance", "candidate", "spec", "guardrails", "fullVerify", "targeted", "pending"]) || value.schema !== CRITIC_DIAGNOSTIC_SCHEMA || value.producer !== "critic-diagnostic-evidence" || ![CAPTURED_ASSURANCE, DERIVED_ASSURANCE].includes(value.assurance) || !exact(value.candidate, ["commit", "tree"]) || !OID.test(value.candidate.commit) || !OID.test(value.candidate.tree) || value.candidate.commit !== candidate.commit || value.candidate.tree !== candidate.tree) fail("CDI-BINDING");
  validateReference(value.spec);
  if (!Array.isArray(value.guardrails) || value.guardrails.length > 128 || new Set(value.guardrails.map(row => row?.path)).size !== value.guardrails.length) fail("CDI-GUARDRAILS");
  value.guardrails.forEach(validateReference);
  for (const row of [value.spec, ...value.guardrails]) if (source(root, candidate.commit, row.path).sha256 !== row.sha256) fail("CDI-SOURCE-DIGEST");
  if (spec && (spec.path !== value.spec.path || spec.sha256 !== value.spec.sha256)) fail("CDI-SPEC");
  if (guardrails) {
    // C73 S4b (1): the refusal names exactly the required guardrails the diagnostic lacks (absent, or held with another digest) and the ones it does hold, so the repair is never a guess.
    const missingPaths = guardrails.filter(row => !value.guardrails.some(saved => saved.path === row.path && saved.sha256 === row.sha256)).map(row => row.path);
    if (missingPaths.length > 0) {
      const error = new Error(`CDI-GUARDRAILS: the diagnostic lacks required guardrails: ${missingPaths.join(", ")}`);
      error.code = "CDI-GUARDRAILS"; error.missingPaths = missingPaths; error.heldPaths = value.guardrails.map(row => row.path);
      throw error;
    }
  }
  if (!exact(value.fullVerify, ["status", "evidence"]) || !["not-run", "passed", "failed"].includes(value.fullVerify.status)) fail("CDI-FULL-VERIFY", "the fullVerify record must have exactly the keys status and evidence, and its status must be not-run, passed or failed");
  if (value.fullVerify.status === "not-run") { if (value.fullVerify.evidence !== null) fail("CDI-FULL-VERIFY", "the fullVerify record says not-run but carries evidence; a not-run record must have evidence null (pass --full-verify to the producer to record a run instead)"); }
  else {
    validateReference(value.fullVerify.evidence);
    const bytes = readArtifact(value.fullVerify.evidence.path);
    if (diagnosticDigest(bytes) !== value.fullVerify.evidence.sha256) fail("CDI-DIGEST");
    const observed = inspectCriticVerifyDiagnostic(JSON.parse(bytes), candidate);
    if (observed.execution !== "full") fail("CDI-FULL-VERIFY", fullVerifyExecutionRefusal(observed));
    if (observed.status !== value.fullVerify.status) fail("CDI-FULL-VERIFY", `the fullVerify record records "${value.fullVerify.status}" but the evidence file says "${observed.status}"; produce the diagnostic again from that evidence file instead of editing the record`);
  }
  const t = value.targeted;
  if (!exact(t, ["label", "status", "exitCode", "log"]) || typeof t.label !== "string" || !/^[a-z0-9][a-z0-9-]{0,63}$/u.test(t.label) || !Number.isInteger(t.exitCode) || t.exitCode < 0 || t.status !== (t.exitCode === 0 ? "passed" : "failed")) fail("CDI-TARGETED");
  validateReference(t.log);
  const log = readArtifact(t.log.path);
  const logText = log.toString("utf8");
  if (diagnosticDigest(log) !== t.log.sha256 || !validateCaptureHeader(logText, t.label, t.exitCode, candidate, { root, followerRoot, specPath: value.spec.path, exactCaptureHead }, value.assurance)) fail("CDI-DIGEST");
  if (!Array.isArray(value.pending) || value.pending.some(id => typeof id !== "string" || !/^[a-z0-9][a-z0-9-]{0,63}$/u.test(id)) || new Set(value.pending).size !== value.pending.length || (value.fullVerify.status === "not-run" && !value.pending.includes("full-verify"))) fail("CDI-PENDING");
  return { kind: "critic-diagnostic", fullVerify: value.fullVerify.status, targeted: { status: t.status, exitCode: t.exitCode, log: t.log }, pending: value.pending };
}
