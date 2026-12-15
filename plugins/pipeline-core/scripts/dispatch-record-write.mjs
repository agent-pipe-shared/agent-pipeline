#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { ROLE_TO_AGENT } from "../lib/native-goldfish-host-return.mjs";
import { nativeModelCheck } from "../lib/agy-native-goldfish.mjs";
import { MODEL_ASSURANCE_DECLARED_UNOBSERVED, MODEL_ASSURANCE_OBSERVED, DISPATCH_RECORD_SCHEMA, PREVIOUS_DISPATCH_RECORD_SCHEMA, denyPrivateAbsolutePaths, maskPrivateAbsolutePaths, normalizeDispatchRecordPath, reportSha256, validateDispatchRecord, validatePreviousDispatchRecord } from "../lib/dispatch-record.mjs";
import { canonicalRedEvidencePath } from "../lib/critic-verify-lifecycle.mjs";
import { testFirstBriefedFromBinding } from "../lib/dispatch-briefing-build.mjs";
import { resolveGitCommonDir } from "../lib/po-key-directory.mjs";
import { criticDispositionAddendumPath, validateCriticDispositionAddendum } from "../lib/critic-disposition-addendum.mjs";
import { parseStrictJson } from "../lib/governance-event.mjs";
import { criticAddendumBindingFinding, evaluateRepositoryCriticSkipCoverage, walkDispatchRecords } from "./check-critic-skip-coverage.mjs";
import { CRITIC_REQUIRED_SCHEMA, criticDisposition } from "../lib/critic-skip-decision.mjs";
import { writeDispatchRecord, writeDispatchRecordObject, writeOrchestratorAttestedDispatchRecord, hostObservedModelOfDispatch, observedModelOfConversation, fail, exactKeys, physicalRoot, readPhysicalRequest, decodeJson, gitText, publishExclusiveBytes } from "../lib/dispatch-record-write-core.mjs";
export { canonicalRedEvidencePath };
export {
  writeDispatchRecord,
  writeDispatchRecordObject,
  writeHostObservedAgyDispatchRecord,
  writeHostObservedNativeGoldfishDispatchRecord,
  writeOrchestratorAttestedDispatchRecord,
  writeDispatchAttemptCheckpoint,
  inspectNativeGoldfishDispatchAttempt,
  bindNativeGoldfishDispatchAttempt,
  nativeAttemptTerminalParentBound,
  writeNativeGoldfishAttemptTerminalAssociation
} from "../lib/dispatch-record-write-core.mjs";

/** Host-only publication of byte-bound evidence; coverage separately verifies the consumed Critic receipt. */
export function writeCriticDispositionAddendumObject({ repoRoot, addendum }, dependencies = {}) {
  const root = physicalRoot(repoRoot);
  if (!addendum || typeof addendum !== "object") fail("addendum-shape", "critic addendum is required");
  const target = criticDispositionAddendumPath(addendum.taskId);
  const recordBytes = readPhysicalRequest(root, addendum.recordPath, dependencies);
  let record;
  try { record = parseStrictJson(recordBytes); }
  catch (error) { fail("record-json", `dispatch record is not strict JSON: ${error.message}`); }
  if (record?.schema === PREVIOUS_DISPATCH_RECORD_SCHEMA) validatePreviousDispatchRecord(record);
  else if (record?.schema === DISPATCH_RECORD_SCHEMA) validateDispatchRecord(record);
  else fail("record-schema", "critic addendum source record schema must be v3 or v4");
  validateCriticDispositionAddendum(addendum, { recordPath: addendum.recordPath, recordBytes, record });
  const evidenceBytes = readPhysicalRequest(root, addendum.criticEvidence.path, dependencies);
  if (createHash("sha256").update(evidenceBytes).digest("hex") !== addendum.criticEvidence.sha256) fail("critic-evidence", "critic evidence digest mismatch");
  if (typeof dependencies.verifyBinding === "function") {
    // The publication below is exclusive: a wrongly bound addendum could never be replaced, so the sanctioned CLI route proves the
    // consumed receipt BEFORE it writes (the object route keeps its documented behaviour: coverage verifies afterwards).
    const finding = dependencies.verifyBinding({ root, addendum, record, recordBytes });
    if (finding) fail("addendum-unbound", `the addendum is not bound by a consumed, passed Critic receipt, so it was not written: ${finding}`);
  }
  const bytes = Buffer.from(`${JSON.stringify(addendum, null, 2)}\n`, "utf8");
  const digest = publishExclusiveBytes(root, target, addendum.taskId, bytes, dependencies, "critic-addendum");
  return { schema: "pipeline.critic-disposition-addendum-write-receipt.v1", target, sha256: digest,
    bytes: bytes.length, taskId: addendum.taskId, candidateCommit: addendum.candidateCommit, recordSha256: addendum.recordSha256 };
}

const ATTESTED_REQUEST_SCHEMA = "pipeline.dispatch-attested-request.v1";
const BRIEFING_MARKER = /^<!-- pipeline-native-goldfish-host-commit:[^\r\n]*\r?\n([\s\S]*?)\r?\n-->/mu;
const ATTESTED_PATH_PREFIXES = ["scratch/", "evidence/", "specs/"];
const RED_HARNESS_ERROR = /\b(?:require|module|exports|__dirname|__filename) is not defined\b|\bSyntaxError\b|ERR_REQUIRE_ESM|ERR_UNKNOWN_FILE_EXTENSION/u;
const RED_BEHAVIOUR_ASSERTION = /\bAssertionError\b|ERR_ASSERTION|\bactual:|\bexpected:/u;
const RED_EVIDENCE_READ_BYTES = 1 << 20;
const FEATURE_SAFE = /^[A-Za-z0-9._-]+$/u;

/**
 * GF16-8a / GF16-8b: inspect a RED evidence file on disk (regular, non-symlink, non-empty,
 * non-zero exit marker, and classified for harness or import errors vs missing-behaviour assertion).
 */
export function classifyRedEvidenceFile(repoRoot, relativePath) {
  let normalized;
  try { normalized = normalizeDispatchRecordPath(relativePath, "RED evidence path"); }
  catch { return { ok: false, status: "unverifiable", path: String(relativePath ?? ""), cause: "invalid-path", exitCode: null }; }
  try {
    const realRoot = realpathSync(repoRoot);
    const abs = resolve(realRoot, normalized);
    const info = lstatSync(abs);
    if (!info.isFile() || info.isSymbolicLink() || info.size === 0) {
      return { ok: false, status: "unverifiable", path: normalized, cause: "not-regular-nonempty-file", exitCode: null };
    }
    if (realpathSync(abs) !== join(realRoot, normalized)) {
      return { ok: false, status: "unverifiable", path: normalized, cause: "escapes-repo-root", exitCode: null };
    }
    const text = readFileSync(abs).subarray(0, RED_EVIDENCE_READ_BYTES).toString("utf8");
    const explicitExit = /^exitCode:\s*([0-9]+)\b/mu.exec(text);
    let exitCode = null;
    if (explicitExit) {
      exitCode = Number(explicitExit[1]);
      if (exitCode === 0) {
        return { ok: false, status: "zero-exit", path: normalized, cause: "zero-exit", exitCode: 0 };
      }
    } else {
      const altExit = /\b(?:exitCode|exit code|exit)\s*[:=]\s*([1-9][0-9]*)\b/iu.exec(text);
      if (!altExit) {
        return { ok: false, status: "no-exit-marker", path: normalized, cause: "no-nonzero-exit-marker", exitCode: null };
      }
      exitCode = Number(altExit[1]);
    }
    if (RED_HARNESS_ERROR.test(text) && !RED_BEHAVIOUR_ASSERTION.test(text)) {
      return { ok: false, status: "red-harness-error", path: normalized, cause: "harness-error", exitCode };
    }
    return { ok: true, status: "attested", path: normalized, cause: RED_BEHAVIOUR_ASSERTION.test(text) ? "behaviour-assertion" : "nonzero-exit", exitCode };
  } catch (error) {
    return { ok: false, status: error?.code === "ENOENT" ? "missing" : "unverifiable", path: normalized, cause: error?.code ?? "unreadable", exitCode: null };
  }
}

function validateNoRedReason(reason, dispatchId) {
  const canonical = canonicalRedEvidencePath(dispatchId) ?? "evidence/<id>-red-evidence.txt";
  const routes = `Admitted routes for ${dispatchId}: (1) capture failing RED evidence at ${canonical} via capture-evidence.mjs (or pass --test-first-evidence / --red-evidence <path>), OR (2) pass --no-red-reason "<reason>" (minimum 8 non-space characters) for non-RED slices.`;
  if (typeof reason !== "string" || /[\0\r\n]/u.test(reason)) {
    fail("DRW-TEST-FIRST-REQUIRED", `--no-red-reason must be a single-line string with at least 8 non-space characters. ${routes}`);
  }
  const trimmed = reason.trim();
  if (trimmed.replace(/\s+/gu, "").length < 8 || trimmed.length > 240) {
    fail("DRW-TEST-FIRST-REQUIRED", `--no-red-reason must have at least 8 non-space characters (and at most 240 characters). ${routes}`);
  }
  try { denyPrivateAbsolutePaths({ reason: trimmed }, "no-red-reason"); }
  catch { fail("DRW-TEST-FIRST-REQUIRED", `--no-red-reason must not contain a private absolute path. ${routes}`); }
  return trimmed;
}

function resolveGoldfishTestFirst({ root, dispatchId, feature = null, explicitPath = null, noRedReason = null }) {
  const canonical = canonicalRedEvidencePath(dispatchId);
  const featurePath = typeof feature === "string" && FEATURE_SAFE.test(feature) && feature !== "." && feature !== ".." && typeof dispatchId === "string" && dispatchId !== ""
    ? `specs/${feature}/evidence/${dispatchId}-red-evidence.txt`
    : null;
  const candidates = explicitPath !== null && explicitPath !== undefined
    ? [explicitPath]
    : [canonical, featurePath].filter((p) => typeof p === "string");
  const inspections = candidates.map((path) => classifyRedEvidenceFile(root, path));
  const hit = inspections.find((entry) => entry.ok && entry.status === "attested");
  if (hit) {
    return { status: "attested", source: explicitPath ? "explicit" : "auto-bound", ...hit };
  }
  if (noRedReason !== null && noRedReason !== undefined) {
    return { status: "absent", noRedReason: validateNoRedReason(noRedReason, dispatchId) };
  }
  const harness = inspections.find((entry) => entry.status === "red-harness-error");
  const zero = inspections.find((entry) => entry.status === "zero-exit");
  const bad = inspections.find((entry) => entry.status === "unverifiable" || entry.status === "no-exit-marker");
  const prefix = harness
    ? `RED evidence at ${harness.path} is classified as red-harness-error (a harness or import or syntax error, not a missing-behaviour assertion). `
    : zero
      ? `RED evidence at ${zero.path} exited 0 (not a failing RED run). `
      : bad
        ? `RED evidence at ${bad.path} is ${bad.status} (${bad.cause}). `
        : `No valid RED evidence or --no-red-reason provided for Goldfish dispatch ${dispatchId}. `;
  const routePath = canonical ?? "evidence/<id>-red-evidence.txt";
  fail(
    "DRW-TEST-FIRST-REQUIRED",
    `${prefix}Admitted routes: (1) ${routePath} via capture-evidence.mjs (or --test-first-evidence / --red-evidence <path>) OR (2) --no-red-reason "<reason>" (min 8 non-space chars).`,
  );
}

function testFirstLogNote(tf, briefed) {
  const briefedTag = `testFirstBriefed: ${briefed ? "yes" : "no"}.`;
  if (tf.status === "attested") {
    return `testFirstEvidence: attested (${tf.source}; path: ${tf.path}; exitCode: ${tf.exitCode}). ${briefedTag}`;
  }
  return `testFirstEvidence: absent; no-RED reason: ${tf.noRedReason}. ${briefedTag}`;
}
export function attestedInputPath(value, label) {
  if (typeof value !== "string" || value === "" || value.startsWith("/") || /^[A-Za-z]:/u.test(value) || value.includes("\\")
    || value.split("/").some((part) => part === ".." || part === "." || part === "")
    || !ATTESTED_PATH_PREFIXES.some((prefix) => value.startsWith(prefix))) {
    const match = typeof value === "string" && (value.startsWith("/") || /^[A-Za-z]:/u.test(value))
      ? /(?:^|\/)((?:scratch|evidence|specs)\/.+)$/u.exec(value.replace(/\\/gu, "/"))
      : null;
    const rel = match?.[1];
    const hint = rel && !rel.split("/").some((part) => part === ".." || part === "." || part === "")
      ? `; pass the repo-relative path ${rel} instead`
      : "";
    fail("attested-request-path", `${label} must be a repository-relative path under scratch/, evidence/ or specs/${hint}`);
  }
  return value;
}
function inAllowedScope(path, allowed) { return allowed.some((entry) => (entry.endsWith("/") ? path.startsWith(entry) : path === entry)); }

/**
 * The one reader of a generated briefing's `pipeline-native-goldfish-host-commit` block, shared by the attested request and by
 * the host-commit recover helper (which plans the same record before it commits). Throws a typed `attested-briefing` error.
 */
export function readAttestedBriefingBlock(briefingBytes) {
  let text;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(briefingBytes); } catch { fail("attested-briefing", "input is not valid UTF-8"); }
  const marker = BRIEFING_MARKER.exec(text);
  if (!marker) fail("attested-briefing", "the briefing carries no pipeline-native-goldfish-host-commit block");
  let block;
  try { block = JSON.parse(marker[1]); } catch { fail("attested-briefing", "the briefing block is not JSON"); }
  if (!block || typeof block !== "object" || Array.isArray(block)) fail("attested-briefing", "the briefing block is not an object");
  // 17: a generated Codex briefing names the agent by `nativeAgentType: "worker"` plus `role` (the host derives the agent type from the
  // role, lib/native-goldfish-host-return.mjs); every generated Codex briefing used to fail here with "lacks agentType".
  if ((typeof block.agentType !== "string" || block.agentType === "") && block.runner === "codex" && block.nativeAgentType === "worker"
    && typeof block.role === "string" && Object.hasOwn(ROLE_TO_AGENT, block.role)) block.agentType = ROLE_TO_AGENT[block.role];
  for (const key of ["dispatchId", "runner", "agentType", "model", "effort", "rulesetSha", "candidateCommit"]) {
    if (typeof block[key] !== "string" || block[key] === "") fail("attested-briefing", `the briefing block lacks ${key}${key === "agentType" ? " (and no Codex role to derive it from); pass the briefing file that dispatch-briefing.mjs wrote for this dispatch: it holds the pipeline-native-goldfish-host-commit block with role, model, allowedPaths and a required-review criticDecision" : ""}`);
  }
  if (!Array.isArray(block.allowedPaths) || block.allowedPaths.length === 0 || !block.allowedPaths.every((entry) => typeof entry === "string" && entry !== "")) fail("attested-briefing", "the briefing block lacks allowedPaths");
  if (!block.criticDecision || block.criticDecision.schema !== CRITIC_REQUIRED_SCHEMA) fail("attested-briefing", "the briefing criticDecision is not a required-review decision");
  return block;
}

function readAgyBranchIntegrationLog(root, dispatchId, commits) {
  try {
    const commonDir = resolveGitCommonDir(root);
    if (!commonDir) return null;
    const dir = join(commonDir, "agent-pipeline", "run", "agy-native-integrated");
    for (const name of readdirSync(dir).filter((entry) => /^[a-f0-9]{40,64}\.json$/u.test(entry)).sort()) {
      let rec;
      try { rec = JSON.parse(readFileSync(join(dir, name), "utf8")); } catch { continue; }
      if (rec?.schema !== "pipeline.agy-native-integrated.v1") continue;
      if (Array.isArray(rec.landedCommits) && JSON.stringify(rec.landedCommits) === JSON.stringify(commits)) {
        return { phase: "branch-integration", toolUseCount: 0, note: `worker branch commit metadata preserved (${rec.landedMode === "fast-forward" ? "fast-forward" : "rebased-commits"})` };
      }
      if (rec.landedMode === "patch" && rec.dispatchId === dispatchId) {
        const clean = maskPrivateAbsolutePaths(String(rec.authorshipFallbackReason ?? "branch metadata could not be kept")).replace(/[\u0000-\u001f\u007f]/gu, " ").trim().slice(0, 200);
        return { phase: "branch-integration", toolUseCount: 0, note: `orchestrator-committed fallback: ${clean}` };
      }
    }
  } catch { /* absent integration directory: no branch-integration note */ }
  return null;
}

/**
 * D56 Elephant-side CLI mode. Reconstructs the full orchestrator-attested v4 record from three inputs only: the generated
 * Goldfish briefing, the hand-back text the Elephant received, and the commit chain. Every other field is refused, never defaulted.
 */
export function runAttestedRequest({ repoRoot, attestedRequestPath, dispatchId, testFirstEvidencePath, redEvidencePath, noRedReason, feature }, dependencies = {}) {
  const root = physicalRoot(repoRoot);
  let request;
  try { request = decodeJson(readPhysicalRequest(root, attestedRequestPath, dependencies)); } catch (error) { if (error?.code) throw error; fail("attested-request-shape", "attested request is not JSON"); }
  // C75-C (R-2): `childConversationId` (optional, an Antigravity child's conversation id) lets the writer read the model the child's own brain transcript records.
  const optionalKeys = ["childConversationId", "noRedReason", "redEvidencePath"].filter((key) => Object.hasOwn(request ?? {}, key));
  try { exactKeys(request, ["schema", "briefingPath", "handbackPath", "commits", ...optionalKeys], "attested request"); } catch { fail("attested-request-shape", "attested request is not a closed object"); }
  if (request.schema !== ATTESTED_REQUEST_SCHEMA) fail("attested-request-shape", `attested request schema must be ${ATTESTED_REQUEST_SCHEMA}`);
  const briefingPath = attestedInputPath(request.briefingPath, "briefingPath");
  const handbackPath = attestedInputPath(request.handbackPath, "handbackPath");
  if (!Array.isArray(request.commits) || request.commits.length === 0 || !request.commits.every((commit) => typeof commit === "string" && /^[a-f0-9]{40}$/u.test(commit))
    || new Set(request.commits).size !== request.commits.length) fail("attested-request-shape", "commits must be a non-empty list of distinct full 40-hex shas in chain order");
  const briefingBytes = readPhysicalRequest(root, briefingPath, dependencies);
  const handbackBytes = readPhysicalRequest(root, handbackPath, dependencies);
  const decode = (bytes, code) => { try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { fail(code, "input is not valid UTF-8"); } };
  const block = readAttestedBriefingBlock(briefingBytes);
  if (dispatchId !== undefined && dispatchId !== block.dispatchId) {
    fail("attested-dispatch-id", `--dispatch-id (${dispatchId}) does not match briefing dispatchId (${block.dispatchId})`);
  }
  const handbackText = decode(handbackBytes, "attested-handback");
  let text = handbackText;
  if (handbackText.trimStart().startsWith("{")) {
    let parsed = null;
    try { parsed = JSON.parse(handbackText); } catch { /* plain text that merely starts with a brace */ }
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && Object.hasOwn(parsed, "report")) {
      if (typeof parsed.report !== "string") fail("attested-handback", "the JSON hand-back report is not a string");
      text = parsed.report;
    }
  }
  if (text.trim() === "") fail("attested-handback", "the hand-back text is empty");
  const readChangedPaths = dependencies.readChangedPaths ?? ((commit) => gitText(root, ["diff-tree", "--no-commit-id", "--name-only", "-r", "--root", commit]).split("\n").filter(Boolean));
  const changed = new Set();
  for (const commit of request.commits) {
    let paths;
    try { paths = readChangedPaths(commit); } catch { fail("record-attestation-git", "an attested commit is not readable in this repository"); }
    for (const path of paths) changed.add(path);
  }
  const outside = [...changed].filter((path) => !inAllowedScope(path, block.allowedPaths));
  if (outside.length !== 0) fail("attested-scope", `commit paths outside the briefed allowedPaths: ${outside.join(", ")}. allowedPaths holds exact files (a directory is resolved to the files it held when the briefing was generated, so a file created later is outside). repair: generate a new briefing whose --path list names every one of these files (node <plugin-root>/scripts/dispatch-briefing.mjs binding ... --path <file>), then pass that briefing in the attested request`);
  const resolvedFeature = feature ?? (/^specs\/([A-Za-z0-9._-]+)\//u.exec(block.itemDelivery?.criterionLocator?.sourcePath ?? "")?.[1] ?? null);
  const tf = resolveGoldfishTestFirst({
    root,
    dispatchId: block.dispatchId,
    feature: resolvedFeature,
    explicitPath: testFirstEvidencePath ?? redEvidencePath ?? request.redEvidencePath ?? null,
    noRedReason: noRedReason ?? request.noRedReason ?? null,
  });
  const briefed = testFirstBriefedFromBinding(block);
  const tfNote = testFirstLogNote(tf, briefed);
  const report = { text, changedFiles: [...changed].sort() };
  const branchLog = block.runner === "antigravity" ? readAgyBranchIntegrationLog(root, block.dispatchId, request.commits) : null;
  // C72 W6-OM (C54): only an Antigravity record can say `observed`, and only from the host-owned child worktree record of THIS dispatch (never read for another runner); a mismatch with the
  // declared model is recorded as-is with a typed note, never corrected and never refused. Any read problem leaves the declared-unobserved label.
  // C75-C (R-2): without a host record, the child's own brain transcript (the conversation id the request names) is the observation; both routes say `observed`, the transcript one names its conversation.
  const hostSeen = block.runner === "antigravity" ? hostObservedModelOfDispatch(root, block.dispatchId, dependencies) : { status: "none" };
  if (Object.hasOwn(request, "childConversationId") && (block.runner !== "antigravity" || typeof request.childConversationId !== "string")) fail("attested-request-shape", "childConversationId is a conversation id string and only for an antigravity briefing");
  const transcriptSeen = hostSeen.status !== "observed" && Object.hasOwn(request, "childConversationId") ? observedModelOfConversation(request.childConversationId, dependencies) : { status: "none" };
  const seen = hostSeen.status === "observed" ? hostSeen : transcriptSeen;
  const observedModel = seen.status === "observed" ? seen.model : null;
  const observedConversationId = transcriptSeen.status === "observed" ? request.childConversationId : null;
  const mismatch = observedModel !== null && nativeModelCheck(observedModel, { value: block.model }).status === "mismatch";
  const baseNote = block.runner === "claude"
    ? "tool-use count and worker model not observed"
    : observedModel !== null
      ? "tool-use count not observed; the worker model is the one observed for the child, from the Antigravity host record or the child's own brain transcript (attestation.observedModel); model and effort in the record are the briefing's declaration"
      : "tool-use count and worker model not observed; model and effort are the briefing's declaration, not an observation";
  const record = {
    schema: DISPATCH_RECORD_SCHEMA, runner: block.runner, taskId: block.dispatchId, agentType: block.agentType, model: block.model, effort: block.effort,
    rulesetSha: block.rulesetSha, dispatcher: "Elephant", candidateCommit: request.commits[request.commits.length - 1], resultSha256: reportSha256(text),
    outcome: "completed-orchestrator-attested", commits: [...request.commits],
    log: [
      { phase: "orchestrator-attested", toolUseCount: 0, note: `${baseNote} ${tfNote}` },
      ...(mismatch ? [{ phase: "model-observation", toolUseCount: 0, note: `model-mismatch;declared:${block.model};observed:${observedModel}` }] : []),
      ...(branchLog === null ? [] : [branchLog]),
    ], report,
    criticRequired: block.criticDecision,
    outcomeClassification: { schema: "pipeline.dispatch-outcome-classification.v1", kind: "orchestrator-attested" },
    // 17 (PO 2026-11-01): for a runner whose model nothing in this repository can observe (only Claude agent frontmatter attests a
    // model), the record says so in its own attestation instead of being refused; it never claims a host observation.
    attestation: { schema: "pipeline.dispatch-orchestrator-attestation.v1", assurance: "orchestrator-attested",
      briefingSha256: createHash("sha256").update(briefingBytes).digest("hex"), handbackSha256: createHash("sha256").update(handbackBytes).digest("hex"),
      ...(block.runner === "claude" ? {} : observedModel !== null ? { modelAssurance: MODEL_ASSURANCE_OBSERVED, observedModel, ...(observedConversationId === null ? {} : { observedConversationId }) } : { modelAssurance: MODEL_ASSURANCE_DECLARED_UNOBSERVED }) },
  };
  const receipt = writeOrchestratorAttestedDispatchRecord({ repoRoot: root, target: `evidence/dispatch-record-${record.taskId}.json`, record }, dependencies);
  if (typeof dependencies.writeFileSync !== "function" && briefingBytes.length <= 2 * 1024 * 1024) {
    try {
      const safeId = /^[A-Za-z0-9._-]+$/u.test(record.taskId) && record.taskId !== "." && record.taskId !== ".." ? record.taskId : null;
      if (safeId !== null) {
        const evidenceDir = join(root, "evidence");
        mkdirSync(evidenceDir, { recursive: true });
        const dirInfo = lstatSync(evidenceDir);
        if (dirInfo.isDirectory() && !dirInfo.isSymbolicLink() && realpathSync(evidenceDir) === evidenceDir) {
          writeFileSync(join(evidenceDir, `briefing-${safeId}.md`), briefingBytes, { flag: "wx" });
        }
      }
    } catch { /* fail-open: briefing persistence never fails attested record publication */ }
  }
  // D212 (N33 D) early detection, AFTER the write and never instead of it: every attested record is Critic-required, so name the
  // missing coverage and the next command now rather than first at the feature close. Advisory only; it cannot refuse or throw.
  const advisory = criticCoverageAdvisory(listUncoveredCriticRecords({ root, taskIds: [record.taskId], coverageOptions: dependencies.coverageOptions ?? {} }));
  // C75-C (R-2): a drift between the declared and the observed model is a visible warning on the receipt (the record already carries the `model-observation` log note); never a refusal.
  const drift = mismatch ? { schema: MODEL_DRIFT_WARNING_SCHEMA, blocking: false, declared: block.model, observed: observedModel, text: `MODEL-DRIFT: declared ${block.model}, observed ${observedModel}; the record keeps the declaration and names the observation; a warning, never a block.` } : null;
  return {
    ...receipt,
    testFirstEvidence: tf.status,
    ...(tf.path ? { testFirstEvidencePath: tf.path } : {}),
    ...(tf.noRedReason ? { noRedReason: tf.noRedReason } : {}),
    ...(drift === null ? {} : { modelDrift: drift }),
    ...(advisory === null ? {} : { criticCoverageAdvisory: advisory }),
  };
}

export const MODEL_DRIFT_WARNING_SCHEMA = "pipeline.model-drift-warning.v1";
export const CRITIC_COVERAGE_ADVISORY_SCHEMA = "pipeline.critic-coverage-advisory.v1";
/** The one spelling of the command that publishes the addendum; the feature close (close-coordinator.mjs) and the close-feature skill name the same command. */
export const CRITIC_ADDENDUM_COMMAND = "node <plugin-root>/scripts/dispatch-record-write.mjs --repo-root <repo-root> --critic-addendum <request.json>";
const COVERAGE_LISTING_CAP = 25;

function reachableCommits(root, range) {
  if (range === null) return null;
  const base = range.base ?? null;
  for (const ref of [base, range.head]) {
    if (ref !== null && (typeof ref !== "string" || ref === "" || ref.startsWith("-") || /[\s\0]/u.test(ref))) throw new Error("the review range must name plain git refs");
  }
  const output = execFileSync("git", ["-C", root, "rev-list", base === null ? range.head : `${base}..${range.head}`], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
  return new Set(output.split("\n").filter(Boolean));
}

/**
 * D212 (N33 D): the Critic-required v3/v4 dispatch records that the shared coverage evaluation (check-critic-skip-coverage.mjs
 * `evaluateRepositoryCriticSkipCoverage`, scoped by task id exactly as the feature close scopes it) reports without covering Critic
 * evidence. This function only chooses WHICH records to ask about (optionally those whose candidate commit lies in `range`, the git
 * half-open set (base, head], or the whole history up to head when base is null); the coverage rule itself is not reimplemented.
 * Never throws: a failure is returned as `unavailable`. `coverageOptions` is the injection seam the coverage evaluation already has.
 */
export function listUncoveredCriticRecords({ root, range = null, taskIds, coverageOptions = {} } = {}) {
  try {
    const physical = physicalRoot(root);
    const members = reachableCommits(physical, range);
    const candidates = walkDispatchRecords(physical).records.filter(({ record }) => (record?.schema === DISPATCH_RECORD_SCHEMA || record?.schema === PREVIOUS_DISPATCH_RECORD_SCHEMA)
      && criticDisposition(record) === "required"
      && (taskIds === undefined || taskIds.includes(record.taskId))
      && (members === null || (typeof record.candidateCommit === "string" && members.has(record.candidateCommit))));
    if (candidates.length === 0) return { records: [], totalCount: 0, unavailable: null };
    const owners = [...new Set(candidates.map(({ record }) => (typeof record.sliceId === "string" ? record.sliceId : record.taskId)))];
    const open = new Set(evaluateRepositoryCriticSkipCoverage({ ...coverageOptions, root: physical, taskIds: owners }).requiredTaskIds);
    const uncovered = candidates.filter(({ record }) => open.has(record.taskId))
      .map(({ path, sha256, record }) => ({ taskId: record.taskId, recordPath: path, recordSha256: sha256, candidateCommit: record.candidateCommit, appliedRow: record.criticRequired?.appliedRow ?? null }))
      .sort((left, right) => (left.recordPath < right.recordPath ? -1 : left.recordPath > right.recordPath ? 1 : 0));
    return { records: uncovered.slice(0, COVERAGE_LISTING_CAP), totalCount: uncovered.length, unavailable: null };
  } catch (error) {
    return { records: [], totalCount: 0, unavailable: `the Critic coverage evaluation could not run (${String(error?.message ?? error).split("\n")[0].slice(0, 200)})` };
  }
}

/**
 * The typed, plain-JSON advisory every runner reads the same way (writer result, Critic preflight output, push-init result), or null
 * when there is nothing to say. Advisory by construction: it carries no refusal, and the feature close
 * (CLOSE-CRITIC-EVIDENCE-MISSING) stays the one refusing gate.
 */
export function criticCoverageAdvisory({ records = [], totalCount = records.length, unavailable = null } = {}) {
  if (typeof unavailable === "string") {
    return { schema: CRITIC_COVERAGE_ADVISORY_SCHEMA, code: "CRITIC-COVERAGE-UNAVAILABLE", severity: "advisory", message: unavailable,
      line: `Critic coverage could not be checked early: ${unavailable}; the feature close still refuses a Critic-required record without covering evidence (CLOSE-CRITIC-EVIDENCE-MISSING).` };
  }
  if (!Array.isArray(records) || records.length === 0) return null;
  const nextStep = `a passed, consumed Critic receipt must cover each record (the receipt of its own task id, or a Critic course whose reviewed range contains its commit, or the last round of a registered Critic course whose rounds together contain its commit; a failed receipt never binds without a PO residual acceptance, which a course closed that way carries; run the Critic dispatch when none does). Do not build the addenda by hand now: the feature close writes the byte-bound addendum of every record exactly one consumed receipt covers and stops once with CLOSE-CRITIC-ADDENDA-WRITTEN, naming the one evidence-only commit. Only a record it cannot derive stays refused with CLOSE-CRITIC-EVIDENCE-MISSING; for that record write it with ${CRITIC_ADDENDUM_COMMAND} (the request file is the pipeline.critic-disposition-addendum.v1 object; see the close-feature skill). This notice itself refuses nothing`;
  const named = records.map((entry) => `${entry.recordPath} (${entry.appliedRow ?? "Critic required"}, commit ${String(entry.candidateCommit).slice(0, 12)})`).join(", ");
  const omitted = totalCount > records.length ? ` and ${totalCount - records.length} more` : "";
  return { schema: CRITIC_COVERAGE_ADVISORY_SCHEMA, code: "CRITIC-COVERAGE-PENDING", severity: "advisory", totalCount, records, command: CRITIC_ADDENDUM_COMMAND, nextStep,
    line: `Critic evidence is still missing for ${totalCount} Critic-required dispatch record(s): ${named}${omitted}. Next: ${nextStep}.` };
}

/**
 * D212 (N33 C) Elephant-side CLI mode: publish the byte-bound Critic addendum for a Critic-required record. The request file IS the
 * `pipeline.critic-disposition-addendum.v1` object (recordPath, recordSha256, taskId, candidateCommit, reviewCandidateCommit,
 * criticPacketId, criticReceiptSha256, criticEvidence). It is written only when the consumed Critic receipt binds it, either by the
 * record's own task id or as a course receipt whose reviewed range contains the record's commit (check-critic-skip-coverage.mjs).
 */
export function runCriticAddendumRequest({ repoRoot, criticAddendumPath }, dependencies = {}) {
  const root = physicalRoot(repoRoot);
  const path = attestedInputPath(criticAddendumPath, "criticAddendumPath");
  const bytes = readPhysicalRequest(root, path, dependencies);
  let addendum;
  try { addendum = parseStrictJson(bytes); } catch (error) { fail("addendum-shape", `critic addendum request is not strict JSON: ${error.message}`); }
  const verifyBinding = dependencies.verifyBinding
    ?? ((input) => criticAddendumBindingFinding({ ...input, options: dependencies.coverageOptions ?? {} }));
  return writeCriticDispositionAddendumObject({ repoRoot: root, addendum }, { ...dependencies, verifyBinding });
}

function writeDispatchRequestWithTestFirst(args, dependencies = {}) {
  const { repoRoot, requestPath, dispatchId, testFirstEvidencePath, redEvidencePath, noRedReason, feature } = args;
  const hasTestFirstOption = [dispatchId, testFirstEvidencePath, redEvidencePath, noRedReason, feature].some((value) => value !== undefined);
  if (!hasTestFirstOption) return writeDispatchRecord({ repoRoot, requestPath }, dependencies);
  const root = physicalRoot(repoRoot);
  const raw = readPhysicalRequest(root, requestPath, dependencies);
  let request;
  try { request = decodeJson(raw); } catch (error) { if (error?.code === "request-json") throw error; fail("request-json", "dispatch record request is not JSON"); }
  exactKeys(request, ["schema", "target", "record"], "dispatch record write request");
  const id = dispatchId ?? request.record?.taskId;
  if (dispatchId !== undefined && request.record?.taskId !== undefined && dispatchId !== request.record.taskId) {
    fail("DRW-DISPATCH-ID-MISMATCH", `--dispatch-id (${dispatchId}) does not match request record.taskId (${request.record.taskId})`);
  }
  const existingNotes = (Array.isArray(request.record?.log) ? request.record.log : []).map((entry) => entry?.note ?? "").join("\n");
  if (/\btestFirstEvidence:\s*attested\b/u.test(existingNotes) || /\bno[- ]RED(?: reason)?\s*:/u.test(existingNotes)) {
    return writeDispatchRecordObject({ repoRoot: root, target: request.target, record: request.record }, dependencies);
  }
  const tf = resolveGoldfishTestFirst({
    root,
    dispatchId: id,
    feature: feature ?? null,
    explicitPath: testFirstEvidencePath ?? redEvidencePath ?? null,
    noRedReason: noRedReason ?? null,
  });
  const nextRecord = structuredClone(request.record);
  const tfNote = testFirstLogNote(tf, false);
  if (Array.isArray(nextRecord?.log) && nextRecord.log.length > 0) {
    nextRecord.log[0] = { ...nextRecord.log[0], note: nextRecord.log[0].note ? `${nextRecord.log[0].note} ${tfNote}` : tfNote };
  }
  const receipt = writeDispatchRecordObject({ repoRoot: root, target: request.target, record: nextRecord }, dependencies);
  return {
    ...receipt,
    testFirstEvidence: tf.status,
    ...(tf.path ? { testFirstEvidencePath: tf.path } : {}),
    ...(tf.noRedReason ? { noRedReason: tf.noRedReason } : {}),
  };
}

const USAGE = "usage: dispatch-record-write.mjs --root <path> (--request <repo-relative-json> | --attested-request <repo-relative-json> | --critic-addendum <repo-relative-json>) [--dispatch-id <id>] [--test-first-evidence <path> | --red-evidence <path>] [--no-red-reason <text>] [--feature <id>]; --repo-root is the same flag";
const OPTIONAL_FLAGS = new Set(["--dispatch-id", "--test-first-evidence", "--red-evidence", "--no-red-reason", "--feature"]);
export function parseArgs(argv) {
  const values = {}; const rootSpellings = new Set();
  for (let index = 0; index < argv.length; index += 2) {
    // C70-S2: --root is an exact alias of --repo-root (every other Pipeline script spells it --root); both spellings together only with one value.
    const given = argv[index]; const key = given === "--root" ? "--repo-root" : given; const value = argv[index + 1];
    if ((!["--repo-root", "--request", "--attested-request", "--critic-addendum"].includes(key) && !OPTIONAL_FLAGS.has(key)) || !value) fail("usage", USAGE);
    if (key === "--repo-root") {
      if (rootSpellings.has(given) || (Object.hasOwn(values, key) && values[key] !== value)) fail("usage", USAGE);
      rootSpellings.add(given);
    } else if (Object.hasOwn(values, key)) fail("usage", USAGE);
    values[key] = value;
  }
  const modes = ["--request", "--attested-request", "--critic-addendum"].filter((key) => values[key] !== undefined);
  if (!values["--repo-root"] || modes.length !== 1) fail("usage", USAGE);
  if (values["--test-first-evidence"] !== undefined && values["--red-evidence"] !== undefined) fail("usage", USAGE);
  const extra = {
    ...(values["--dispatch-id"] !== undefined ? { dispatchId: values["--dispatch-id"] } : {}),
    ...(values["--test-first-evidence"] !== undefined ? { testFirstEvidencePath: values["--test-first-evidence"] } : {}),
    ...(values["--red-evidence"] !== undefined ? { redEvidencePath: values["--red-evidence"] } : {}),
    ...(values["--no-red-reason"] !== undefined ? { noRedReason: values["--no-red-reason"] } : {}),
    ...(values["--feature"] !== undefined ? { feature: values["--feature"] } : {}),
  };
  if (modes[0] === "--request") return { repoRoot: values["--repo-root"], requestPath: values["--request"], ...extra };
  if (modes[0] === "--critic-addendum") return { repoRoot: values["--repo-root"], criticAddendumPath: values["--critic-addendum"], ...extra };
  return { repoRoot: values["--repo-root"], attestedRequestPath: values["--attested-request"], ...extra };
}
const HELP_SCHEMAS = [
  "  --attested-request JSON: {\"schema\":\"pipeline.dispatch-attested-request.v1\",\"briefingPath\":\"scratch/...\",\"handbackPath\":\"scratch/...\",\"commits\":[\"<40-hex>\"]} (optional: childConversationId, noRedReason, redEvidencePath)",
  "  --critic-addendum JSON:  {\"schema\":\"pipeline.critic-disposition-addendum.v1\",\"taskId\":\"<id>\",\"recordPath\":\"evidence/dispatch-record-<id>.json\",\"recordSha256\":\"<64-hex>\",\"candidateCommit\":\"<40-hex>\",\"reviewCandidateCommit\":\"<40-hex>\",\"criticPacketId\":\"<32-hex>\",\"criticReceiptSha256\":\"<64-hex>\",\"criticEvidence\":{\"path\":\"...\",\"sha256\":\"<64-hex>\"}}",
].join("\n");
if (isDirectInvocation(import.meta.url)) {
  const rawArgv = process.argv.slice(2);
  if (rawArgv.includes("--help") || rawArgv.includes("-h")) { process.stdout.write(`${USAGE}\n${HELP_SCHEMAS}\n`); }
  else {
    try {
      const args = parseArgs(rawArgv);
      process.stdout.write(`${JSON.stringify(args.criticAddendumPath !== undefined ? runCriticAddendumRequest(args) : args.attestedRequestPath !== undefined ? runAttestedRequest(args) : writeDispatchRequestWithTestFirst(args))}\n`);
    }
    catch (error) { process.stderr.write(`DISPATCH-RECORD-WRITE-FAILED: ${error.code ?? "error"}: ${error.message}\n`); process.exitCode = 2; }
  }
}

// Source-private METHOD observation; never admitted by public/native record writers.
export { writeSourceOwnedControlledMethodDispatchObservation } from "../lib/controlled-method-dispatch-observation.mjs";
