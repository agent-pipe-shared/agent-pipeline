#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
import { readDispatchBudgetLaunchObservation } from "../lib/dispatch-budget-launch-observation.mjs";
import { readConsumedCandidateResult } from "../lib/critic-packet-preflight-read.mjs";
import { randomBytes } from "node:crypto";
import { chmodSync, closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { isPhysicalScratchTarget } from "../lib/physical-scratch-boundary.mjs";
import { criticRoundDisplay, criticRoundPassed } from "../lib/critic-round-pass.mjs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { validateAgainstSchema } from "../lib/schema-lite.mjs";
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { isSafeTaskId } from "../lib/dispatch-record.mjs";
import { isSuccessfulSpawn } from "../lib/successful-spawn.mjs";
import { reserveFeatureCriticReviewUnitOwnership, republishGenericCriticBatchIndex, inspectGenericCriticBatchRecovery, recoverGenericCriticBatchEmptyStore, inspectFeatureCourseTakeover, supersedeFeatureCourseTakeover, readCriticReviewUnit } from "../lib/critic-generic-batch.mjs";
import { admittedPacketForRange, releaseCriticPacket } from "../lib/critic-packet-release.mjs";
import { CRITIC_SPLIT_SOURCE_RETURN_SCHEMA, readAdmittedSplit, readCriticSourceReturn, readCriticSplitSourceReturns, settleSplitReturns } from "../lib/critic-source-return.mjs";
import { SPLIT_NEXT_ROUND_REPAIR, attributeVerdict, buildCriticSplit, criticSplitDigest, mergeSplitVerdicts, splitFreshCriticRoute } from "../lib/critic-split.mjs";
import { GOVERNANCE_REVIEW_SOURCE_SCHEMA, buildGovernanceReviewAction, buildGovernanceReviewRetry, preflightGovernanceReviewActionOutput, writeGovernanceReviewAction } from "../lib/governance-review-action.mjs";
import { preflightCriticDispatch } from "./critic-dispatch-preflight.mjs";
import { selectModelRoleForTask } from "./model-role-dispatch-select.mjs";
import { COURSE_EVIDENCE_GAP_CODES, courseEvidenceGapText, locateCourseEvidenceGap, resolveRegisteredCriticCourseIdentity } from "../lib/critic-course-admission.mjs";
import { addCriticReviewLineage } from "../lib/feature-package-registration.mjs";
import { createLocalDispatchEvidenceBinding, evaluateSignedQualityImportReviewAdmission } from "./check-critic-skip-coverage.mjs";
import { registerGenericCriticBatch, appendGenericCriticBatchCorrection, reserveGenericCriticBatchAdmission, readReservedGenericCriticBatchAdmission, SESSION_PACKET_BINDING_SCHEMA, canonicalJson, claimCandidatePacket, cleanupCandidatePacket, consumeCandidatePacket, inspectClaimedSessionAdmission, inspectClaimedCandidatePacket, inspectCandidatePacket, packetDigestMatches, prepareCandidatePacket, publishClaimedSessionAdmission, readConsumedCandidateReceipt, recordCandidateResult, sha256 } from "./critic-packet-preflight.mjs";
import { SESSION_CRITIC_RECEIPT_SCHEMA, SESSION_CRITIC_ASSURANCE, PACKET_ID, SHA256, OID, SAFE_ID, SessionCriticFinalizerError, fail, record, exact, validateSessionCriticReceipt, independenceFlagsConsistent, admitRequestPlaceholderPaths, describeOpenPlaceholders } from "../lib/session-critic-finalizer-read.mjs";
import { CRITIC_PO_EXCEPTION_KIND, criticPoExceptionDisplay, criticPoExceptionResultFields, runCriticPoExceptionVerb } from "../lib/critic-po-exception.mjs";
import { readCriticalHumanProofPolicy, readHumanApprovalMode } from "../lib/critical-human-proof-policy-read.mjs";
import { readPrivateApprovals, resolveCriticalApprovalCommonDir, writeCriticalApproval } from "../lib/critical-action-authorization.mjs";
export { SESSION_CRITIC_RECEIPT_SCHEMA, SESSION_CRITIC_ASSURANCE, SessionCriticFinalizerError, validateSessionCriticReceipt } from "../lib/session-critic-finalizer-read.mjs";
import { SESSION_CRITIC_RESULT_SCHEMA, assertVerdict, validateResult, receiptFor, validateSessionCriticResult, sessionCriticReceiptForResult } from "../lib/critic-session-result.mjs";
export { SESSION_CRITIC_RESULT_SCHEMA, validateSessionCriticResult, sessionCriticReceiptForResult } from "../lib/critic-session-result.mjs";
/** Durable, runner-neutral acceptance boundary for the ordinary fresh-session Critic. */



export const SESSION_CRITIC_TAKEOVER_INSPECT_REQUEST_SCHEMA = "pipeline.session-critic-course-takeover-inspect-request.v1";
export const SESSION_CRITIC_TAKEOVER_SUPERSEDE_REQUEST_SCHEMA = "pipeline.session-critic-course-takeover-supersede-request.v1";
// PF-94: the operator types only the feature id; the course key and the review unit are derived, never typed.
const TAKEOVER_REQUEST_FILE_TEXT = "the file must be a regular .json file in the repository scratch";
function takeoverRequestRepair(supersede) {
  return supersede
    ? `expected request keys: schema=${SESSION_CRITIC_TAKEOVER_SUPERSEDE_REQUEST_SCHEMA}, featureId, digestSha256, reason; ${TAKEOVER_REQUEST_FILE_TEXT}`
    : `expected request keys: schema=${SESSION_CRITIC_TAKEOVER_INSPECT_REQUEST_SCHEMA}, featureId; ${TAKEOVER_REQUEST_FILE_TEXT}`;
}
/** `<verb> --help`: the --request file shape, its keys and one example. */
export function takeoverVerbHelp(verb) {
  const supersede = verb === "supersede-course-takeover";
  const example = supersede
    ? { schema: SESSION_CRITIC_TAKEOVER_SUPERSEDE_REQUEST_SCHEMA, featureId: "<feature>", digestSha256: "<digest printed by inspect-course-takeover>", reason: "<short reason>" }
    : { schema: SESSION_CRITIC_TAKEOVER_INSPECT_REQUEST_SCHEMA, featureId: "<feature>" };
  return [
    `Usage: session-critic-finalizer.mjs ${verb} --root <repository-root> --request <repo-relative request.json>`,
    `The request file ${TAKEOVER_REQUEST_FILE_TEXT.replace(/^the file /u, "")}; the operator types only the feature id.`,
    `keys: ${Object.keys(example).join(", ")}`,
    `example: ${JSON.stringify(example)}`,
  ].join("\n");
}
/**
 * Candidate 17: the identity refusal named no cause (a consumer got a bare code after its feature was closed). The reader's own code is shown
 * and the two situations that make a course unresolvable at HEAD are named with their way out.
 */
export function takeoverIdentityDetail(featureId, code) {
  return `the Critic course of feature ${featureId} cannot be resolved at HEAD (${typeof code === "string" && code !== "" ? code : "no code"}). `
    + "The takeover verbs only work while the registered course still resolves at HEAD: the retained rounds must be readable and every commit after them must be registered evidence. "
    + "This is not the case once content commits follow the last registered round or the feature is closed and its course takes no review. "
    + "Then continue with a new feature of rigor 1 (its own PRD and Spec) and run a full Critic over those commits; do not rewrite history.";
}
function takeoverTarget(root, featureId, supersede = false) {
  if (typeof featureId !== "string" || !/^[a-z0-9][a-z0-9._-]{0,62}$/u.test(featureId)) fail("SCF-TAKEOVER-REQUEST", takeoverRequestRepair(supersede));
  const run = (args) => {
    const r = spawnSync("git", ["-C", root, ...args], { encoding: "utf8", shell: false, timeout: 5000 });
    if (!isSuccessfulSpawn(r)) fail("SCF-TAKEOVER-REPOSITORY");
    return String(r.stdout).trim();
  };
  const manifestPath = `specs/${featureId}/lifecycle.json`, unitPath = `specs/${featureId}/design/critic-review-unit.json`;
  const head = run(["rev-parse", "HEAD"]);
  const base = run(["rev-list", "--reverse", "HEAD", "--", manifestPath]).split("\n")[0];
  const introduced = run(["rev-list", "--reverse", "HEAD", "--", unitPath]).split("\n")[0];
  if (!base || !introduced) fail("SCF-TAKEOVER-REPOSITORY");
  const declaration = JSON.parse(run(["show", `${introduced}:${unitPath}`]));
  const unit = readCriticReviewUnit({ repoRoot: root, baseCommit: base, candidateCommit: head, specPath: declaration.specPath,
    logicalWorkIds: declaration.logicalWorkIds, reviewUnitPath: unitPath, ...(introduced !== base ? { declarationCommit: introduced } : {}) });
  const resolved = resolveRegisteredCriticCourseIdentity({ repoRoot: root, featureId, baseCommit: base, candidateCommit: head, registrationCommit: head, acceptedReference: null });
  // A manifest revision that names evidence its own commit lacks: name that gap and the one way on (new feature), not the two other situations.
  if (!resolved.ok && COURSE_EVIDENCE_GAP_CODES.includes(resolved.code)) {
    fail("SCF-TAKEOVER-IDENTITY", courseEvidenceGapText(resolved.code, locateCourseEvidenceGap({ repoRoot: root, featureId, commit: head })));
  }
  if (!resolved.ok) fail("SCF-TAKEOVER-IDENTITY", takeoverIdentityDetail(featureId, resolved.code));
  return { courseKey: resolved.value.courseIdentity.courseKey, logicalWorkIds: unit.declaration.logicalWorkIds,
    courseHistoryRegistered: resolved.value.registeredHistory.length > 0, registeredRounds: resolved.value.registeredHistory.length };
}

export const SESSION_CRITIC_ADMISSION_RESULT_SCHEMA = "pipeline.session-critic-prelaunch-admission.v1";
export const SESSION_CRITIC_FINALIZE_RESULT_SCHEMA = "pipeline.session-critic-finalization.v1";
export const SESSION_CRITIC_FINALIZE_REQUEST_SCHEMA = "pipeline.session-critic-finalization-request.v1";
export const SESSION_CRITIC_FINALIZE_REQUEST_V2_SCHEMA = "pipeline.session-critic-finalization-request.v2";
export const SESSION_CRITIC_FINALIZE_REQUEST_V3_SCHEMA = "pipeline.session-critic-finalization-request.v3";
export const SESSION_CRITIC_CLI_ERROR_SCHEMA = "pipeline.session-critic-finalization-error.v1";
export const SIGNED_IMPORT_REVIEW_ANCHOR_SCHEMA = "pipeline.signed-quality-import-review-anchor.v1";
export const GENERIC_BATCH_REGISTRATION_REQUEST_SCHEMA = "pipeline.critic-generic-batch-registration-request.v2";
export const GENERIC_BATCH_CORRECTION_REQUEST_SCHEMA = "pipeline.critic-generic-batch-correction-request.v2";
export const SESSION_CRITIC_RELEASE_REQUEST_SCHEMA = "pipeline.session-critic-release-request.v1";
export const SESSION_CRITIC_BATCH_RECOVERY_REQUEST_SCHEMA = "pipeline.session-critic-batch-recovery-request.v1";
export const SESSION_CRITIC_EXPORT_REQUEST_SCHEMA = "pipeline.session-critic-export-request.v1";
export const SESSION_CRITIC_EXPORT_RESULT_SCHEMA = "pipeline.session-critic-export.v1";
export const SESSION_CRITIC_EVIDENCE_INDEX_SCHEMA = "pipeline.session-critic-evidence-index.v1";
const CLI_HELP = [
  "Usage: session-critic-finalizer.mjs admit --root <repository-root> --request <repo-relative request.json>",
  "Usage: session-critic-finalizer.mjs finalize --root <repository-root> --request <repo-relative request.json> [--allow-caller-authored-fallback]",
  "       admit and finalize request (a closed JSON file; exactly these keys): schema, taskId, projectId, sessionId, packetId, trigger (T0|T1|T2|T3),",
  "         route {routeId, runner, adapter, provider, modelTier, effortTier}, review {base, candidate, specPath, guardrailPaths[], evidencePaths[],",
  "         priorCriticEvidencePath|null}, verdictPath, event (null or {eventOutPath, featureId});",
  "         schema pipeline.session-critic-finalization-request.v1 (v2 adds review.courseContext, v3 adds review.genericBatchRef)",
  "         review.courseContext keys: featureId, registrationCommit, acceptedReference, criterionLocator, deltaRequestPath, and optionally successorOf (a feature id)",
  "Usage: session-critic-finalizer.mjs register-batch --root <repository-root> --request <repo-relative scratch request.json>",
  "Usage: session-critic-finalizer.mjs append-correction --root <repository-root> --request <repo-relative scratch request.json>",
  "Usage: session-critic-finalizer.mjs export --root <repository-root> --request <repo-relative scratch request.json>",
  "Usage: session-critic-finalizer.mjs inspect-course-takeover --root <repository-root> --request <repo-relative scratch request.json>",
  "       request: {\"schema\":\"pipeline.session-critic-course-takeover-inspect-request.v1\",\"featureId\":\"<feature>\"}",
  "Usage: session-critic-finalizer.mjs supersede-course-takeover --root <repository-root> --request <repo-relative scratch request.json>",
  "       request: {\"schema\":\"pipeline.session-critic-course-takeover-supersede-request.v1\",\"featureId\":\"<feature>\",\"digestSha256\":\"<digest printed by inspect>\",\"reason\":\"<short reason>\"}",
  "       session-critic-finalizer.mjs --help",
  "",
  "Admit and claim before the fresh Critic starts; finalize only the same preclaimed packet after return.",
].join("\n");

const HERE = dirname(fileURLToPath(import.meta.url));
const ROUTE_KEYS = Object.freeze(["routeId", "runner", "adapter", "provider", "modelTier", "effortTier"]);
const REQUEST_KEYS = Object.freeze(["schema", "taskId", "projectId", "sessionId", "packetId", "trigger", "route", "review", "verdictPath", "event"]);
const REVIEW_KEYS = Object.freeze(["base", "candidate", "specPath", "guardrailPaths", "evidencePaths", "priorCriticEvidencePath"]);
const EVENT_KEYS = Object.freeze(["eventOutPath", "featureId"]);
// 17 (AGY greenfield): a bare SCF-REQUEST left the agent to read the validator to learn the closed request shape.
// The CLI error detail is cut to one line of 200 characters, so the full key list lives in --help and the detail points there.
const SCF_REQUEST_SHAPE = "the request is a closed JSON file that does not match; session-critic-finalizer.mjs --help lists its exact keys";

// Cut A: a record the Source issued when the fresh session returned upgrades the verdict to source-issued-origin.
// The Critic subagent's stop hook issues it (G20-39); where none exists (Antigravity) a missing record, since G20-24 (PO 2026-11-07), finalizes under the weaker
// caller-authored label instead of refusing, and a record that is present must still bind exactly.
const ORIGINAL_SOURCE_RETURN_SCHEMA = "pipeline.session-critic-source-return.v1";
const ORIGINAL_SOURCE_RETURN_KEYS = Object.freeze(["schema", "issuer", "packetId", "packetDigest", "claimant", "sessionId", "verdictSha256", "issuedAtMs", "expiresAtMs"]);
// G20-39: the default reader is the private control area. The Critic subagent's stop hook (hooks/native-goldfish-host.mjs ->
// lib/critic-source-return.mjs) issues the record there; a missing record reads as null, a present one is returned as stored.
// G20-72: the origin gate of a SPLIT round. Every module Critic has its own record (the nine keys plus the split digest, the entry and the child's verdict). The round is
// source-issued only when there is exactly one bound record per split entry and the finalized verdict is the merge of exactly those verdicts; the children of a split packet
// cannot be re-run inside it (a second record for an entry refuses, so a caller can never keep the better of two runs), and a record that names no entry of the split refuses too.
const SPLIT_RECORD_KEYS = Object.freeze([...ORIGINAL_SOURCE_RETURN_KEYS, "splitSha256", "entryId", "verdict"]);
/**
 * C30J-J20: the refusal for a split round with a child that has no Source return. Derived from the records alone (nothing is stored). The CLI keeps only the first line, cut to 200
 * characters, and turns anything starting with a slash into <path>, so the first line names the missing entry ids and the one step that dispatches only those children (the packet
 * of a split stays open for every child), in plain script names; the next-round alternative is the second line. Pure.
 */
export function splitChildMissingMessage(ids) {
  const head = "no Source return for split entry ";
  const tail = "; repair: dispatch ONLY those Critics (split.entries of critic-dispatch-preflight.mjs), then critic-split-merge.mjs --packet <id>, finalize";
  const room = 200 - head.length - tail.length;
  let shown = ids.length;
  const moreText = () => (shown < ids.length ? ` and ${ids.length - shown} more` : "");
  while (shown > 1 && ids.slice(0, shown).join(", ").length + moreText().length > room) shown -= 1;
  const names = `${ids.slice(0, shown).join(", ")}${moreText()}`;
  // One id longer than the room is clipped, so that the step after it is never the part the CLI cut removes.
  return `${head}${names.length > room ? `${names.slice(0, room - 3)}...` : names}${tail}\nor: ${SPLIT_NEXT_ROUND_REPAIR}`;
}
function splitOriginGate(query, context, deps, controlRoot) {
  let records = [];
  try { records = (deps.readSplitSourceReturnsFn ?? ((q) => readCriticSplitSourceReturns({ controlRoot, packetId: q.packetId })))(query) ?? []; } catch { records = []; }
  // CGR-09: a resumed child (same recorded child identity) that returned again is a resumption; only its latest return stands. Anything else stays a duplicate below.
  // C33-T29: the same shared rule as the merge script: a fresh Critic's later return also replaces earlier UNUSABLE returns of its entry (never a usable one).
  records = settleSplitReturns(records, context.split);
  if (records.length === 0) return Object.freeze({ independence: "caller-authored-fallback", origin: "caller-authored", nativeAttestation: false });
  const now = (deps.originNowMsFn ?? Date.now)();
  const byEntry = new Map();
  for (const record of records) {
    // childSha256 is optional (records of a runner that reports no child identity, and every earlier record, carry none); when present it is a digest.
    const closedShape = exact(record, SPLIT_RECORD_KEYS) || (exact(record, [...SPLIT_RECORD_KEYS, "childSha256"]) && /^[a-f0-9]{64}$/u.test(record.childSha256));
    if (!closedShape || typeof record.entryId !== "string") fail("SCF-SPLIT-RECORD-STRAY", `a Source return record names no split entry; repair: ${SPLIT_NEXT_ROUND_REPAIR}`);
    if (record.schema !== CRITIC_SPLIT_SOURCE_RETURN_SCHEMA || record.issuer !== "source" || record.packetId !== query.packetId || record.packetDigest !== query.packetDigest
      || canonicalJson(record.claimant) !== canonicalJson(query.claimant) || record.sessionId !== query.sessionId || record.splitSha256 !== context.splitSha256
      || sha256(canonicalJson(record.verdict)) !== record.verdictSha256
      || !Number.isSafeInteger(record.issuedAtMs) || !Number.isSafeInteger(record.expiresAtMs) || record.issuedAtMs > now || now >= record.expiresAtMs) fail("SCF-ORIGINAL-SOURCE-BINDING");
    if (!context.split.entries.some((entry) => entry.id === record.entryId) || attributeVerdict(context.split, record.verdict) !== record.entryId) {
      fail("SCF-SPLIT-RECORD-STRAY", `a Source return record names entry ${JSON.stringify(record.entryId.slice(0, 40))}, which is no entry of the split or does not match its verdict; repair: ${SPLIT_NEXT_ROUND_REPAIR}`);
    }
    if (byEntry.has(record.entryId)) fail("SCF-SPLIT-DUPLICATE-ENTRY", `two Source return records exist for split entry ${record.entryId}; repair: a fresh Critic replaces an earlier return only if that return is unusable; else ${SPLIT_NEXT_ROUND_REPAIR}`);
    byEntry.set(record.entryId, record.verdict);
  }
  // C33A: the entries a verified PO exception names need no return (mergeSplitVerdicts refuses a named entry that has a usable one); every other entry still does.
  const excepted = context.poExceptionEntries ?? [];
  const missing = context.split.entries.filter((entry) => !byEntry.has(entry.id) && !excepted.includes(entry.id)).map((entry) => entry.id);
  if (missing.length > 0) fail("SCF-SPLIT-CHILD-MISSING", splitChildMissingMessage(missing));
  const merged = mergeSplitVerdicts(context.split, [...byEntry].map(([entryId, verdict]) => ({ entryId, verdict })), excepted.length === 0 ? null : { entries: excepted });
  // C33-T29: an unusable child names the fresh-Critic route first (the CLI keeps only the first 200 characters of the first line); the library message follows in full.
  if (!merged.ok) fail("SCF-SPLIT-MERGE", typeof merged.entryId === "string" ? `${merged.code}; repair: ${splitFreshCriticRoute(merged.entryId)}; ${merged.message}` : `${merged.code}: ${merged.message}`);
  if (criticSplitDigest(merged.verdict) !== criticSplitDigest(context.verdict)) fail("SCF-SPLIT-MERGE-MISMATCH", "the verdict is not the merge of exactly the returned child verdicts; repair: finalize the output of critic-split-merge.mjs unchanged");
  return Object.freeze({ independence: excepted.length === 0 ? "source-issued-origin" : "po-exception", origin: excepted.length === 0 ? "source" : "po-exception", nativeAttestation: false });
}
function originGate(query, options, deps, controlRoot, splitContext = null) {
  if (splitContext !== null) return splitOriginGate(query, splitContext, deps, controlRoot);
  let record = null;
  try { record = (deps.readOriginalSourceReturnFn ?? ((q) => readCriticSourceReturn({ controlRoot, packetId: q.packetId })))(query); } catch { record = null; }
  // G20-24 (PO decision 2026-11-07): no runner issues a Source return record, so requiring one made the normal finalize path
  // unreachable (SCF-ORIGINAL-SOURCE-UNAVAILABLE on every runner). Without a record the verdict is finalized with the honest
  // caller-authored label; a record that IS present must still bind exactly (below). The option is kept for compatibility only.
  if (record === null || record === undefined) {
    return Object.freeze({ independence: "caller-authored-fallback", origin: "caller-authored", nativeAttestation: false });
  }
  const now = (deps.originNowMsFn ?? Date.now)();
  if (!exact(record, ORIGINAL_SOURCE_RETURN_KEYS) || record.schema !== ORIGINAL_SOURCE_RETURN_SCHEMA || record.issuer !== "source"
    || record.packetId !== query.packetId || record.packetDigest !== query.packetDigest
    || canonicalJson(record.claimant) !== canonicalJson(query.claimant)
    || record.sessionId !== query.sessionId || record.verdictSha256 !== query.verdictSha256
    || !Number.isSafeInteger(record.issuedAtMs) || !Number.isSafeInteger(record.expiresAtMs)
    || record.issuedAtMs > now || now >= record.expiresAtMs) fail("SCF-ORIGINAL-SOURCE-BINDING");
  return Object.freeze({ independence: "source-issued-origin", origin: "source", nativeAttestation: false });
}
function gitText(root, args) {
  const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf8", shell: false, timeout: 5_000 });
  if (!isSuccessfulSpawn(result)) fail("SCF-GIT");
  return String(result.stdout).trim();
}
function controlRootFor(repoRoot) {
  const common = realpathSync(resolve(repoRoot, gitText(repoRoot, ["rev-parse", "--git-common-dir"])));
  const parent = join(common, "agent-pipeline");
  const controlRoot = join(parent, "critic-packets");
  mkdirSync(controlRoot, { recursive: true, mode: 0o700 });
  if (process.platform !== "win32") {
    chmodSync(parent, 0o700);
    chmodSync(controlRoot, 0o700);
  }
  return controlRoot;
}
function routeFor(route, preflightSha256) {
  if (!exact(route, ROUTE_KEYS)) fail("SCF-ROUTE");
  return { ...route, assurance: SESSION_CRITIC_ASSURANCE, projectionDigest: preflightSha256 };
}
function selectedSessionCriticModelRole(root, trigger, route, deps) {
  const runner = route.runner;
  const env = deps.modelRoleEnvironment ?? process.env;
  const identityAvailable = runner === "codex"
    ? env.CODEX_SESSION_ID !== undefined || env.CODEX_THREAD_ID !== undefined
    : runner === "claude" ? env.CLAUDE_CODE_SESSION_ID !== undefined : false;
  if (!identityAvailable) return null;
  // T1 covers architecture/guardrail/security changes; T2 is the separate
  // high-risk-class row. Neither may be downgraded to the normal Critic duty.
  const taskRoute = trigger === "T1" || trigger === "T2"
    ? "duty.critic_high_risk" : "duty.critic_normal";
  let selected;
  try {
    selected = (deps.selectModelRoleForTaskFn ?? selectModelRoleForTask)({
      rootDir: root, runner, taskRoute, env });
  } catch { return null; }
  // Model-role admission is optional. Only a fully bound current-session
  // selection may replace the independently admitted V3 Critic route.
  if (!selected?.ok || selected.status !== "ready"
    || selected.runner !== runner || selected.taskRoute !== taskRoute) return null;
  if (route.effortTier !== selected.effort || typeof selected.modelId !== "string"
    || selected.modelId.trim() !== selected.modelId || selected.modelId.length === 0
    || !SHA256.test(selected.readbackSha256 ?? "")
    || !SHA256.test(selected.receiptSha256 ?? "")) return null;
  return { schema: "pipeline.session-critic-model-role.v1", runner, taskRoute,
    modelId: selected.modelId, effort: selected.effort,
    readbackSha256: selected.readbackSha256,
    receiptSha256: selected.receiptSha256 };
}
function sessionId(value) {
  if (typeof value !== "string" || !SAFE_ID.test(value)) fail("SCF-SESSION");
  return value;
}
function actionIdentity(value) {
  return (typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(value))
    || (exact(value, ["state"]) && value.state === "not-applicable");
}
function repoPath(root, value, code) {
  if (typeof value !== "string" || value.length === 0 || value.length > 256 || value.trim() !== value
    || value.includes("\\") || value.includes("\0") || isAbsolute(value) || value.startsWith("./") || value.endsWith("/")
    || value.split("/").some((part) => part === "" || part === "." || part === "..")) fail(code);
  const target = resolve(root, value);
  const rel = relative(root, target);
  if (target === root || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) fail(code);
  let cursor = root;
  for (const part of rel.split(sep)) {
    cursor = resolve(cursor, part);
    const info = lstatSync(cursor);
    if (info.isSymbolicLink()) fail(code);
  }
  const info = lstatSync(target);
  if (!info.isFile() || info.size > 1024 * 1024) fail(code);
  return target;
}
function readBoundedJson(root, path, code) {
  try { return JSON.parse(readFileSync(repoPath(root, path, code), "utf8")); }
  catch (error) {
    if (error instanceof SessionCriticFinalizerError) throw error;
    fail(code);
  }
}
function readPhysicalRequest(root, value) {
  if (!isPhysicalScratchTarget(value, { rootDir: root }) || !value.endsWith(".json")) fail("SCF-REQUEST-FILE");
  const target = repoPath(root, value, "SCF-REQUEST-FILE");
  const before = lstatSync(target);
  const same = stat => before.dev === stat.dev && before.ino === stat.ino && before.mode === stat.mode
    && before.nlink === stat.nlink && before.size === stat.size && before.mtimeMs === stat.mtimeMs && before.ctimeMs === stat.ctimeMs;
  if (before.nlink !== 1) fail("SCF-REQUEST-FILE");
  const fd = openSync(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    if (!same(fstatSync(fd))) fail("SCF-REQUEST-FILE");
    const bytes = readFileSync(fd);
    if (!same(fstatSync(fd)) || !same(lstatSync(target)) || !isPhysicalScratchTarget(value, { rootDir: root })) fail("SCF-REQUEST-FILE");
    return JSON.parse(bytes.toString("utf8"));
  } finally { closeSync(fd); }
}
function genericBatchFor(options, preflight) {
  const feature = preflight.coordinatorOnly.courseAdmission !== null && preflight.coordinatorOnly.courseAdmission !== undefined;
  if (feature) { if (options.genericBatchRef !== undefined) fail("SCF-GENERIC-BATCH-FEATURE"); return null; }
  const reference = options.genericBatchRef;
  if (!exact(reference, ["batchId", "registrationSha256", "memberSha256"])
    || !PACKET_ID.test(reference.batchId) || !SHA256.test(reference.registrationSha256) || !SHA256.test(reference.memberSha256)) fail("SCF-GENERIC-BATCH-REQUIRED");
  return { batchRef: { batchId: reference.batchId, registrationSha256: reference.registrationSha256 }, memberSha256: reference.memberSha256 };
}
function genericCourseFor(reservation) {
  return { courseSourceSha256: reservation.sourceSha256, courseDecisionSha256: reservation.decisionSha256 };
}
// C30F-G4C: the same feature-id pattern as PACKAGE_FEATURE_ID in critic-dispatch-preflight.mjs (not exported there).
const SUCCESSOR_FEATURE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u;
export function featureCourseInputFor(options,course,preflight,root) {
  const context=options.preflightInput.courseContext??{featureId:course.featureId,registrationCommit:preflight.candidate.commit,
    acceptedReference:null,criterionLocator:null,deltaRequestPath:null};
  return {repoRoot:root,featureId:context.featureId,baseCommit:course.courseBase??candidateFor(preflight).base,candidateCommit:preflight.candidate.commit,
    registrationCommit:context.registrationCommit,requestedMode:context.deltaRequestPath===null?"full":"delta",
    acceptedReference:context.acceptedReference,criterionLocator:context.criterionLocator,deltaRequestPath:context.deltaRequestPath,
    ...(Object.hasOwn(context,"successorOf")?{successorOf:context.successorOf}:{})};
}
function featureReservationFor(options,preflight,root,controlRoot,packetId,preflightSha256) {
  const course=preflight.coordinatorOnly.courseAdmission;
  const courseInput=featureCourseInputFor(options,course,preflight,root);
  return reserveFeatureCriticReviewUnitOwnership({repoRoot:root,controlRoot,packetId,preflightSha256,courseInput,
    sourceSha256:course.sourceSha256,decisionSha256:course.decisionSha256});
}
function validateCliRequest(value) {
  // G20-69: a `<FILL ...>` placeholder the preflight printed and the caller left in the file is named, not reported as a shape mismatch.
  const openPlaceholders = admitRequestPlaceholderPaths(value);
  if (openPlaceholders.length > 0) fail("SCF-REQUEST-PLACEHOLDER", `unfilled placeholders: ${describeOpenPlaceholders(openPlaceholders)}; put each real value into the request file`);
  const version3 =value?.schema === SESSION_CRITIC_FINALIZE_REQUEST_V3_SCHEMA;
  const version2 = value?.schema === SESSION_CRITIC_FINALIZE_REQUEST_V2_SCHEMA;
  const hasSignedImportAnchor = record(value) && Object.hasOwn(value, "signedQualityImportAnchor");
  if (!exact(value, hasSignedImportAnchor ? [...REQUEST_KEYS, "signedQualityImportAnchor"] : REQUEST_KEYS) || ![SESSION_CRITIC_FINALIZE_REQUEST_SCHEMA, SESSION_CRITIC_FINALIZE_REQUEST_V2_SCHEMA, SESSION_CRITIC_FINALIZE_REQUEST_V3_SCHEMA].includes(value.schema)
    || !isSafeTaskId(value.taskId) || !SAFE_ID.test(value.projectId ?? "")
    || !SAFE_ID.test(value.sessionId ?? "") || !PACKET_ID.test(value.packetId ?? "")
    || !["T0", "T1", "T2", "T3"].includes(value.trigger)
    || !exact(value.route, ROUTE_KEYS) || !exact(value.review, [...(version2 ? [...REVIEW_KEYS, "courseContext"] : version3 ? [...REVIEW_KEYS, "genericBatchRef"] : REVIEW_KEYS), ...(record(value.review) && Object.hasOwn(value.review, "correctionInputBindings") ? ["correctionInputBindings"] : [])])
    || (Object.hasOwn(value.review, "correctionInputBindings") && (typeof value.review.correctionInputBindings !== "string" || value.review.correctionInputBindings === ""))
    || typeof value.review.base !== "string" || typeof value.review.candidate !== "string"
    || typeof value.review.specPath !== "string" || !Array.isArray(value.review.guardrailPaths)
    || !Array.isArray(value.review.evidencePaths)
    || !(value.review.priorCriticEvidencePath === null || typeof value.review.priorCriticEvidencePath === "string")
    || typeof value.verdictPath !== "string"
    || !(value.event === null || (exact(value.event, EVENT_KEYS)
      && typeof value.event.eventOutPath === "string"
      && (typeof value.event.featureId === "string" || value.event.featureId === null)))) fail("SCF-REQUEST", SCF_REQUEST_SHAPE);
  if (version2 && value.review.courseContext !== null && (!exact(value.review.courseContext, ["featureId", "registrationCommit", "acceptedReference", "criterionLocator", "deltaRequestPath", ...(record(value.review.courseContext) && Object.hasOwn(value.review.courseContext, "successorOf") ? ["successorOf"] : [])])
    || (Object.hasOwn(value.review.courseContext, "successorOf") && !(typeof value.review.courseContext.successorOf === "string" && SUCCESSOR_FEATURE_ID.test(value.review.courseContext.successorOf))))) fail("SCF-REQUEST", SCF_REQUEST_SHAPE);
  if (version3 && (!exact(value.review.genericBatchRef, ["batchId", "registrationSha256", "memberSha256"])
    || !PACKET_ID.test(value.review.genericBatchRef.batchId) || !SHA256.test(value.review.genericBatchRef.registrationSha256) || !SHA256.test(value.review.genericBatchRef.memberSha256))) fail("SCF-REQUEST", SCF_REQUEST_SHAPE);
  if (hasSignedImportAnchor) {
    const anchor = value.signedQualityImportAnchor;
    if (!exact(anchor, ["schema", "intentSha256", "integrationCommit"])
      || anchor.schema !== SIGNED_IMPORT_REVIEW_ANCHOR_SCHEMA || !SHA256.test(anchor.intentSha256 ?? "")
      || !OID.test(anchor.integrationCommit ?? "")
      || value.taskId !== `signed-import-${anchor.intentSha256}`) fail("SCF-IMPORT-ANCHOR");
  }
  return value;
}
function candidateFor(preflight) {
  if (preflight.base === undefined) fail("SCF-RANGE");
  return {
    base: preflight.base?.commit ?? preflight.base?.tree,
    commit: preflight.candidate.commit,
    tree: preflight.candidate.tree,
  };
}
function referencesFor(preflight, taskId, signedQualityImportAnchor = undefined) {
  if (!isSafeTaskId(taskId)) fail("SCF-TASK");
  return [
    { kind: "spec", path: preflight.spec.path },
    ...preflight.guardrails.map(({ path }) => ({ kind: "guardrail", path })),
  ].filter((entry, index, all) => all.findIndex((candidate) => candidate.kind === entry.kind && candidate.path === entry.path) === index);
}
function signedImportAnchorFor(preflight, requestAnchor, taskId) {
  if (requestAnchor === undefined) return undefined;
  if (!exact(requestAnchor, ["schema", "intentSha256", "integrationCommit"])
    || requestAnchor.schema !== SIGNED_IMPORT_REVIEW_ANCHOR_SCHEMA || !SHA256.test(requestAnchor.intentSha256 ?? "")
    || !OID.test(requestAnchor.integrationCommit ?? "") || taskId !== `signed-import-${requestAnchor.intentSha256}`) fail("SCF-IMPORT-ANCHOR");
  const baseCommit = candidateFor(preflight).base;
  if (typeof baseCommit !== "string" || !OID.test(baseCommit) || !OID.test(preflight.candidate.commit)) fail("SCF-IMPORT-ANCHOR");
  return Object.freeze({ schema: SIGNED_IMPORT_REVIEW_ANCHOR_SCHEMA,
    intentSha256: requestAnchor.intentSha256, integrationCommit: requestAnchor.integrationCommit,
    baseCommit, candidateCommit: preflight.candidate.commit, taskId });
}
function courseDigestsFor(preflight) {
  const course = preflight.coordinatorOnly.courseAdmission;
  if (course !== null && course !== undefined) {
    if (!SHA256.test(course.sourceSha256) || !SHA256.test(course.decisionSha256)) fail("SCF-COURSE");
    return { courseSourceSha256: course.sourceSha256, courseDecisionSha256: course.decisionSha256 };
  }
  // Legacy non-feature-package reviews have no Nova A5 course authority.
  // Bind that explicit absence to this exact candidate; never call it PASS.
  const subject = { kind: "unversioned-review", candidate: preflight.candidate, base: preflight.base ?? null };
  return {
    courseSourceSha256: sha256(canonicalJson(subject)),
    courseDecisionSha256: sha256(canonicalJson({ ...subject, decision: "course-not-applicable" })),
  };
}

function admittedRouteFor(packet, requestedRoute, trigger, preflightSha256) {
  const binding = packet.request.sessionBinding;
  const role = binding?.modelRole;
  if (role === undefined) return routeFor(requestedRoute, preflightSha256);
  const taskRoute = trigger === "T1" || trigger === "T2"
    ? "duty.critic_high_risk" : "duty.critic_normal";
  if (!exact(role, ["schema", "runner", "taskRoute", "modelId", "effort", "readbackSha256", "receiptSha256"])
    || role.schema !== "pipeline.session-critic-model-role.v1"
    || role.runner !== requestedRoute.runner || role.taskRoute !== taskRoute
    || role.effort !== requestedRoute.effortTier
    || typeof role.modelId !== "string" || role.modelId.length === 0
    || !SHA256.test(role.readbackSha256) || !SHA256.test(role.receiptSha256)) fail("SCF-MODEL-ROLE");
  // The model was selected before launch and sealed in the claimed packet.
  // Finalization checks that admission; it must not reselect or compare the
  // exact admitted model with the older V3 selector in the caller's request.
  return routeFor({ ...requestedRoute, modelTier: role.modelId }, preflightSha256);
}

/**
 * D60: a packet of this exact task and candidate that an earlier failed admit left behind is resumed BEFORE the
 * preflight, because the preflight would refuse the held packet itself. Generic-batch requests only (a feature
 * request needs the preflight to know its course); anything that does not match falls through to the normal path,
 * where a different task or candidate stays refused.
 */
function resumeHeldGenericPacket(options, deps) {
  if (options?.genericBatchRef === undefined || !PACKET_ID.test(options.packetId ?? "")) return null;
  const root = realpathSync(resolve(options.preflightInput.root));
  const controlRoot = controlRootFor(root);
  if (!existsSync(join(controlRoot, options.packetId))) return null;
  const packetId = options.packetId;
  let packet;
  try { ({ packet } = inspectClaimedCandidatePacket({ controlRoot, packetId }, deps.packetDependencies)); }
  catch {
    try { ({ packet } = inspectCandidatePacket({ controlRoot, packetId }, deps.packetDependencies)); } catch { return null; }
  }
  const head = spawnSync("git", ["rev-parse", "--verify", `${options.preflightInput.candidate}^{commit}`], { cwd: root, encoding: "utf8", shell: false });
  if (!isSuccessfulSpawn(head) || head.stdout.trim() !== packet.candidate?.commit || packet.request?.taskId !== options.taskId) return null;
  const preflightSha256 = packet.request?.sessionBinding?.preflightSha256;
  if (!SHA256.test(preflightSha256 ?? "")) return null;
  const reference = options.genericBatchRef;
  if (!exact(reference, ["batchId", "registrationSha256", "memberSha256"])) return null;
  const genericBatch = { batchRef: { batchId: reference.batchId, registrationSha256: reference.registrationSha256 }, memberSha256: reference.memberSha256 };
  // D60 c3: the same-task, same-candidate packet was found by its directory above; its batch index may have been lost.
  try { republishGenericCriticBatchIndex({ controlRoot, batchRef: genericBatch.batchRef }); }
  catch (error) {
    // D60 c4: another batch owns a logical or origins entry; surface it typed instead of falling to the preflight.
    if (error?.code === "CGB-CONFLICT") throw error;
    return null;
  }
  try {
    const current = inspectClaimedSessionAdmission({ controlRoot, packetId }, deps.packetDependencies);
    const retained = readReservedGenericCriticBatchAdmission({ controlRoot, packetId, preflightSha256, ...genericBatch });
    const course = genericCourseFor(retained.reservation);
    if (current.admission.courseSourceSha256 !== course.courseSourceSha256 || current.admission.courseDecisionSha256 !== course.courseDecisionSha256) fail("SCF-PRELAUNCH-BINDING");
    return Object.freeze({ schema: SESSION_CRITIC_ADMISSION_RESULT_SCHEMA, status: "already-admitted", packetId,
      packetDigest: current.admission.packetDigest, admissionSha256: sha256(canonicalJson(current.admission)), replay: true });
  } catch (error) {
    if (error instanceof SessionCriticFinalizerError) throw error;
  }
  // Half-finished: finish what the failed attempt left (claim, reservation, admission), in the same order admit uses.
  try {
    try { inspectClaimedCandidatePacket({ controlRoot, packetId }, deps.packetDependencies); }
    catch {
      claimCandidatePacket({ controlRoot, packetId, adapter: packet.route.adapter,
        claimantNonce: (deps.randomBytesFn ?? randomBytes)(32).toString("hex") }, deps.packetDependencies);
    }
    const reservation = reserveGenericCriticBatchAdmission({ controlRoot, packetId, preflightSha256, ...genericBatch });
    const admission = (deps.publishClaimedSessionAdmissionFn ?? publishClaimedSessionAdmission)({
      controlRoot, packetId, preflightSha256, ...genericCourseFor(reservation.reservation),
    }, deps.packetDependencies);
    return Object.freeze({ schema: SESSION_CRITIC_ADMISSION_RESULT_SCHEMA, status: "admitted", packetId,
      packetDigest: sha256(canonicalJson(packet)), admissionSha256: sha256(canonicalJson(admission.admission)), resumed: true });
  } catch (error) {
    if (error instanceof SessionCriticFinalizerError) throw error;
    return null;
  }
}

/** Prepare and claim the exact session packet before any fresh Critic spawn. */
export function admitSessionCriticReview(options, deps = {}) {
  const resumed = resumeHeldGenericPacket(options, deps);
  if (resumed !== null) return resumed;
  const preflight =(deps.preflightCriticDispatchFn ?? preflightCriticDispatch)(options.preflightInput);
  if (preflight?.status !== "packet-ready" || preflight.dispatch?.requiredNextGate !== "session-critic-dispatch") fail("SCF-PREFLIGHT");
  const root = realpathSync(resolve(options.preflightInput.root));
  const id = sessionId(options.sessionId);
  if (options.eventOutPath !== undefined) {
    (deps.preflightGovernanceReviewActionOutputFn ?? preflightGovernanceReviewActionOutput)({ rootDir: root, eventOutPath: options.eventOutPath });
    if (!actionIdentity(options.featureId ?? { state: "not-applicable" })) fail("SCF-EVENT-FEATURE");
  }
  const packetId = options.packetId;
  if (!PACKET_ID.test(packetId ?? "")) fail("SCF-PACKET-ID");
  const preflightSha256 = sha256(canonicalJson(preflight));
  // G20-72: the split of a range above the bound is rebuilt here from the repository, never taken from the request, and bound into the admission.
  const split = buildCriticSplit({ root, result: preflight });
  const signedImportAnchor = signedImportAnchorFor(preflight, options.signedQualityImportAnchor, options.taskId);
  const modelRole = selectedSessionCriticModelRole(root, options.trigger ?? "T1", options.route, deps);
  const route = routeFor(modelRole === null ? options.route
    : { ...options.route, modelTier: modelRole.modelId }, preflightSha256);
  const genericBatch = genericBatchFor(options, preflight);
  const controlRoot = controlRootFor(root);
  if (existsSync(join(controlRoot, packetId))) {
    const retained = genericBatch === null ? featureReservationFor(options,preflight,root,controlRoot,packetId,preflightSha256)
      : readReservedGenericCriticBatchAdmission({ controlRoot, packetId, preflightSha256, ...genericBatch });
    const course = genericCourseFor(retained.reservation);
    let current;
    try { current = inspectClaimedSessionAdmission({ controlRoot, packetId }, deps.packetDependencies); }
    catch (error) {
      // D60 c7: a feature-request packet left claimed without admission by a failed first admit is completed here, only
      // for the same task, candidate and preflight; anything else keeps the original refusal.
      if (genericBatch !== null || error?.code !== "CPP-SESSION-ADMISSION") throw error;
      let held;
      try { ({ packet: held } = inspectClaimedCandidatePacket({ controlRoot, packetId }, deps.packetDependencies)); } catch { throw error; }
      if (held.candidate?.commit !== preflight.candidate.commit || held.request?.taskId !== options.taskId
        || held.request?.sessionBinding?.preflightSha256 !== preflightSha256) throw error;
      const admission = (deps.publishClaimedSessionAdmissionFn ?? publishClaimedSessionAdmission)({ controlRoot, packetId, preflightSha256, ...course, ...(split === null ? {} : { split }) }, deps.packetDependencies);
      return Object.freeze({ schema: SESSION_CRITIC_ADMISSION_RESULT_SCHEMA, status: "admitted", packetId,
        packetDigest: sha256(canonicalJson(held)), admissionSha256: sha256(canonicalJson(admission.admission)), resumed: true });
    }
    if (current.admission.courseSourceSha256 !== course.courseSourceSha256 || current.admission.courseDecisionSha256 !== course.courseDecisionSha256
      || (current.admission.splitSha256 ?? null) !== (split === null ? null : criticSplitDigest(split))) fail("SCF-PRELAUNCH-BINDING");
    return Object.freeze({ schema: SESSION_CRITIC_ADMISSION_RESULT_SCHEMA, status: "already-admitted", packetId,
      packetDigest: current.admission.packetDigest, admissionSha256: sha256(canonicalJson(current.admission)), replay: true });
  }
  // C33A PR-2: one full round per range. A second packet over a range an admitted packet already holds is refused before anything is written.
  const prior = admittedPacketForRange({ controlRoot, base: candidateFor(preflight).base, candidate: preflight.candidate.commit, packetId,
    courseSourceSha256: genericBatch === null ? courseDigestsFor(preflight).courseSourceSha256 ?? null : null });
  if (prior !== null) fail("SCF-RANGE-ALREADY-ADMITTED", `packet ${prior.packetId}${prior.released ? " (released)" : ""} already reviewed this exact range; one full round per range: ${prior.released ? "request the next round as a correction-diff review (register-feature-package.mjs --add-delta-request) from the last reviewed candidate" : "continue that packet: dispatch a fresh Critic only for each entry without a usable return, then merge and finalize it with its own packet id"}`);
  const prepared = (deps.prepareCandidatePacketFn ?? prepareCandidatePacket)({
    repoRoot: root,
    controlRoot,
    packetId,
    taskId: options.taskId,
    projectId: options.projectId,
    baseCommit: candidateFor(preflight).base,
    candidateCommit: preflight.candidate.commit,
    rulesetOid: preflight.dispatch.reviewerInput.rulesetSha,
    trigger: options.trigger ?? "T1",
    route,
    references: referencesFor(preflight, options.taskId, signedImportAnchor),
    ...(signedImportAnchor === undefined ? {} : { signedQualityImportAnchor: signedImportAnchor }),
    evidencePaths: options.preflightInput.evidencePaths,
    sessionBinding: {
      schema: SESSION_PACKET_BINDING_SCHEMA,
      sessionId: id,
      preflightSha256,
      assurance: SESSION_CRITIC_ASSURANCE,
      freshContext: true,
      historyInherited: false,
      mayDelegate: false,
      ...(modelRole === null ? {} : { modelRole }),
    },
  }, deps.packetDependencies);
  (deps.claimCandidatePacketFn ?? claimCandidatePacket)({
    controlRoot, packetId, adapter: prepared.packet.route.adapter,
    claimantNonce: (deps.randomBytesFn ?? randomBytes)(32).toString("hex"),
  }, deps.packetDependencies);
  const genericReservation = genericBatch === null ? null : reserveGenericCriticBatchAdmission({ controlRoot, packetId, preflightSha256, ...genericBatch });
  if(genericBatch===null)featureReservationFor(options,preflight,root,controlRoot,packetId,preflightSha256);
  const course = genericReservation === null ? courseDigestsFor(preflight) : genericCourseFor(genericReservation.reservation);
  const admission = (deps.publishClaimedSessionAdmissionFn ?? publishClaimedSessionAdmission)({
    controlRoot, packetId, preflightSha256, ...course, ...(split === null ? {} : { split }),
  }, deps.packetDependencies);
  return Object.freeze({ schema: SESSION_CRITIC_ADMISSION_RESULT_SCHEMA,
    status: "admitted", packetId, packetDigest: prepared.packetDigest,
    admissionSha256: sha256(canonicalJson(admission.admission)) });
}
function buildResult({ packet, packetDigest, session, verdict, independence, splitSha256 = undefined, poException = undefined }) {
  const fallback = independence === "caller-authored-fallback";
  return Object.freeze({
    ...(splitSha256 === undefined ? {} : { splitSha256 }),
    schema: SESSION_CRITIC_RESULT_SCHEMA,
    packetId: packet.packetId,
    packetDigest,
    session: poException === undefined ? { id: session, freshContext: !fallback, historyInherited: fallback, mayDelegate: false } : poException.session,
    independence,
    candidate: { base: packet.candidate.base, commit: packet.candidate.commit, tree: packet.candidate.tree },
    reviewRange: { base: packet.diff.base, commit: packet.diff.commit, diffSha256: packet.diff.sha256 },
    rulesetSha: packet.ruleset.oid,
    assurance: SESSION_CRITIC_ASSURANCE,
    // C33A: a round-scope PO exception has no verdict; the fragment says what it is (lib/critic-po-exception.mjs).
    ...(poException === undefined ? {} : { poException: poException.poException }),
    ...(poException?.poException.scope.kind === "round" ? {} : { verdict: assertVerdict(verdict) }),
  });
}

/**
 * D223 (slice 1): when a Critic round finishes, the lineage of that round is WRITTEN into the working tree by the very function
 * `register-feature-package.mjs --add-review-lineage --packet <id>` calls (addCriticReviewLineage; its derivation is not duplicated).
 * It writes the manifest and the lineage file; it NEVER stages and NEVER commits. It is idempotent (a second call reports
 * `already-registered` and changes nothing) and it never throws: a lineage that cannot be written (no registered feature package, not a
 * course path, a refusal of addCriticReviewLineage) comes back as `{ status: "not-written", code, detail }`, because the round evidence
 * the caller holds must never be lost over a lineage write.
 */
export function writeCriticRoundLineage({ root, packetId } = {}, deps = {}) {
  let outcome;
  try { outcome = (deps.addCriticReviewLineageFn ?? addCriticReviewLineage)({ root, packetId }); }
  catch (error) {
    const code = typeof error?.code === "string" && /^[A-Z][A-Z0-9-]{1,63}$/u.test(error.code) ? error.code : "SCF-LINEAGE-UNAVAILABLE";
    return Object.freeze({ status: "not-written", code, detail: "the lineage write failed before it produced a verdict; the round evidence is unaffected", packetId: packetId ?? null });
  }
  if (outcome?.status === "lineage-added") {
    const paths = outcome.commitPaths.join(" ");
    return Object.freeze({
      status: "written", packetId, reviewId: outcome.reviewId, manifestPath: outcome.manifestPath, lineagePath: outcome.lineagePath,
      commitPaths: Object.freeze([...outcome.commitPaths]), commitMessageHint: outcome.commitMessageHint,
      commitInstruction: `The lineage of this round was written into the working tree and nothing was staged or committed. Commit exactly these paths in one evidence-only commit BEFORE the next correction commit: git add -f -- ${paths}; then git commit (suggested subject: ${outcome.commitMessageHint}).`,
    });
  }
  if (outcome?.status === "already-registered") {
    return Object.freeze({ status: "already-registered", packetId, manifestPath: outcome.manifestPath, lineagePath: outcome.lineagePath,
      detail: "the lineage of this round is already registered in the manifest; nothing was changed. If it is not committed yet, commit the manifest and the lineage file BEFORE the next correction commit." });
  }
  const code = typeof outcome?.code === "string" && /^[A-Z][A-Z0-9-]{1,63}$/u.test(outcome.code) ? outcome.code : "SCF-LINEAGE-UNAVAILABLE";
  return Object.freeze({ status: "not-written", code, detail: String(outcome?.reason ?? "the lineage write produced no verdict").slice(0, 2000), packetId: packetId ?? null });
}

/** Complete one fresh session against its *pre-existing* prelaunch admission. */
export function finalizeSessionCriticReview(options, deps = {}) {
  const preflight = (deps.preflightCriticDispatchFn ?? preflightCriticDispatch)(options.preflightInput);
  if (preflight?.status !== "packet-ready" || preflight.dispatch?.requiredNextGate !== "session-critic-dispatch") fail("SCF-PREFLIGHT");
  const root = realpathSync(resolve(options.preflightInput.root));
  const id = sessionId(options.sessionId);
  // C33A: `options.poException` is `{ request, approval }` of a cleared PO exception (lib/critic-po-exception.mjs); a round-scope one has no verdict.
  const exception = options.poException ?? null;
  const poRound = exception?.request.scope.kind === "round";
  if (!poRound) assertVerdict(options.verdict);
  const preflightSha256 = sha256(canonicalJson(preflight));
  const packetId = options.packetId;
  if (!PACKET_ID.test(packetId)) fail("SCF-PACKET-ID");
  const eventRequested = options.eventOutPath !== undefined;
  if (eventRequested) {
    (deps.preflightGovernanceReviewActionOutputFn ?? preflightGovernanceReviewActionOutput)({ rootDir: root, eventOutPath: options.eventOutPath });
    const featureId = options.featureId ?? { state: "not-applicable" };
    if (!actionIdentity(featureId)) fail("SCF-EVENT-FEATURE");
    if (!poRound && !options.verdict.pass && options.verdict.findings.length === 0) fail("SCF-EVENT-VERDICT");
  }
  const controlRoot = controlRootFor(root);
  let admitted;
  try {
    admitted = (deps.inspectClaimedSessionAdmissionFn ?? inspectClaimedSessionAdmission)({ controlRoot, packetId }, deps.packetDependencies);
  } catch (error) {
    const cause = typeof error?.code === "string" && /^[A-Z0-9-]+$/u.test(error.code) ? error.code : undefined;
    const failure = new SessionCriticFinalizerError("SCF-PRELAUNCH-ADMISSION");
    if (cause !== undefined) { failure.cause = cause; failure.message = `Session Critic finalization is invalid (admission cause: ${cause}).`; }
    throw failure;
  }
  const packet = admitted.packet;
  const signedImportAnchor = signedImportAnchorFor(preflight, options.signedQualityImportAnchor, options.taskId);
  if (packet.candidate.base !== candidateFor(preflight).base
    || packet.candidate.commit !== preflight.candidate.commit
    || packet.candidate.tree !== preflight.candidate.tree) fail("SCF-PRELAUNCH-BINDING");
  if (signedImportAnchor !== undefined) {
    const authority = (deps.evaluateSignedQualityImportReviewAdmissionFn ?? evaluateSignedQualityImportReviewAdmission)({ root, anchor: signedImportAnchor });
    if (!authority?.ok || authority.code !== "signed-quality-import-review-admitted") fail("SCF-IMPORT-ANCHOR");
  } else {
    let currentLocalBinding;
    try {
      currentLocalBinding = (deps.createLocalDispatchEvidenceBindingFn ?? createLocalDispatchEvidenceBinding)({
        root, taskId: options.taskId, reviewCandidateCommit: preflight.candidate.commit,
      });
    } catch { fail("SCF-LOCAL-DISPATCH-EVIDENCE"); }
    if (canonicalJson(currentLocalBinding) !== canonicalJson(packet.coordinatorOnly?.localDispatchEvidence)) fail("SCF-LOCAL-DISPATCH-EVIDENCE");
  }
  const expectedReferences = referencesFor(preflight, options.taskId, signedImportAnchor).sort((left, right) => {
    const a = `${left.kind}:${left.path}`;
    const b = `${right.kind}:${right.path}`;
    return a < b ? -1 : a > b ? 1 : 0;
  });
  const actualReferences = packet.references.map(({ kind, path }) => ({ kind, path }));
  const genericBatch = genericBatchFor(options, preflight);
  const genericReservation = genericBatch === null ? null : readReservedGenericCriticBatchAdmission({ controlRoot, packetId, preflightSha256, ...genericBatch });
  if(genericBatch===null)featureReservationFor(options,preflight,root,controlRoot,packetId,preflightSha256);
  const expectedCourse = genericReservation === null ? courseDigestsFor(preflight) : genericCourseFor(genericReservation.reservation);
  if (admitted.admission.preflightSha256 !== preflightSha256
    || admitted.admission.courseSourceSha256 !== expectedCourse.courseSourceSha256
    || admitted.admission.courseDecisionSha256 !== expectedCourse.courseDecisionSha256
    || packet.request.taskId !== options.taskId || packet.request.projectId !== options.projectId
    || canonicalJson(packet.coordinatorOnly?.signedQualityImportAnchor ?? null) !== canonicalJson(signedImportAnchor ?? null)
    || packet.request.trigger !== (options.trigger ?? "T1")
    || packet.request.sessionBinding?.sessionId !== id
    || packet.candidate.base !== candidateFor(preflight).base
    || packet.candidate.commit !== preflight.candidate.commit
    || packet.candidate.tree !== preflight.candidate.tree
    || packet.ruleset.oid !== preflight.dispatch.reviewerInput.rulesetSha
    || canonicalJson(packet.route) !== canonicalJson(admittedRouteFor(packet, options.route,
      options.trigger ?? "T1", preflightSha256))
    || canonicalJson(actualReferences) !== canonicalJson(expectedReferences)) fail("SCF-PRELAUNCH-BINDING");
  // The packet view may carry a normalized legacy binding; the receipt binds the digest of the packet as it lies on disk
  // (the admission digest, already verified against the raw packet), which is what every consumed-packet reader recomputes.
  const prepared = { packet, packetDigest: admitted.admission?.packetDigest ?? sha256(canonicalJson(packet)) };

  let event = null;
  // G20-72: an admission that carries a split bound it; finalize reads exactly that split, checks it against the repository, and gates the origin over every child.
  let splitContext = null;
  if (admitted.admission.splitSha256 !== undefined) {
    const split = readAdmittedSplit(join(controlRoot, packetId), admitted.admission.splitSha256);
    const rebuilt = buildCriticSplit({ root, result: preflight });
    if (split === undefined || rebuilt === null || criticSplitDigest(rebuilt) !== admitted.admission.splitSha256) fail("SCF-PRELAUNCH-BINDING");
    splitContext = { split, splitSha256: admitted.admission.splitSha256, verdict: options.verdict, ...(exception?.request.scope.kind === "entries" ? { poExceptionEntries: exception.request.scope.entries } : {}) };
  }
  // C33A: a round exception has no Critic to attribute; an entries exception still gates every other entry's own return (splitOriginGate) and then carries the po-exception label.
  const independence = poRound ? Object.freeze({ independence: "po-exception", origin: "po-exception", nativeAttestation: false })
    : originGate({ packetId, packetDigest: prepared.packetDigest,
      claimant: { runner: options.route?.runner, adapter: options.route?.adapter },
      sessionId: id, verdictSha256: sha256(canonicalJson(assertVerdict(options.verdict))) }, options, deps, controlRoot, splitContext);
  if (exception !== null && independence.independence !== "po-exception") fail("SCF-PO-EXCEPTION-SCOPE");
  const result = buildResult({ packet: prepared.packet, packetDigest: prepared.packetDigest, session: id, verdict: options.verdict, independence: independence.independence,
    splitSha256: splitContext?.splitSha256, ...(exception === null ? {} : { poException: criticPoExceptionResultFields(exception) }) });
  validateResult(result, prepared.packet, prepared.packetDigest);
  const expectedReceipt = validateSessionCriticReceipt(receiptFor(result));
  const recorded = (deps.recordCandidateResultFn ?? recordCandidateResult)({ controlRoot: controlRootFor(root), packetId, result }, deps.packetDependencies);
  const receipt = validateSessionCriticReceipt(receiptFor(recorded.record.body));
  if (canonicalJson(receipt) !== canonicalJson(expectedReceipt)) fail("SCF-RECEIPT-BINDING");
  const display = exception === null ? criticRoundDisplay(options.verdict)
    : criticPoExceptionDisplay(receipt.poException, receipt.reviewPass, poRound ? null : criticRoundDisplay(options.verdict));
  // A PO exception round registers no course lineage (its receipt digest is the request digest, not that of a verdict).
  const lineageOf = () => (exception === null ? writeCriticRoundLineage({ root, packetId }, deps)
    : Object.freeze({ status: "not-written", code: "SCF-PO-EXCEPTION-NO-LINEAGE", detail: "a PO exception round registers no review lineage; the receipt and its approval are the record", packetId }));
  const consumed =(deps.consumeCandidatePacketFn ?? consumeCandidatePacket)({ controlRoot: controlRootFor(root), packetId, receipt }, deps.packetDependencies);
  if (consumed.replay === true) fail("SCF-FIRST-CONSUME-REPLAY");
  const readback = (deps.consumeCandidatePacketFn ?? consumeCandidatePacket)({ controlRoot: controlRootFor(root), packetId, receipt }, deps.packetDependencies);
  if (readback.replay !== true || canonicalJson(readback.record.body) !== canonicalJson(receipt)) fail("SCF-RECEIPT-READBACK");

  if (eventRequested) {
    event = (deps.buildGovernanceReviewActionFn ?? buildGovernanceReviewAction)({
      schema: GOVERNANCE_REVIEW_SOURCE_SCHEMA,
      receiptSha256: sha256(canonicalJson(readback.record.body)),
      verdictSha256: receipt.verdictSha256,
      candidate: { commit: receipt.candidate.commit, tree: receipt.candidate.tree },
      featureId: options.featureId ?? { state: "not-applicable" },
      sessionId: receipt.session.id,
      reviewPass: receipt.reviewPass,
      findingCount: receipt.findingCount,
    });
    try {
      (deps.writeGovernanceReviewActionFn ?? writeGovernanceReviewAction)({ rootDir: root, eventOutPath: options.eventOutPath, event });
    } catch (error) {
      try { (deps.cleanupCandidatePacketFn ?? cleanupCandidatePacket)({ controlRoot: controlRootFor(root), packetId, cleanupCapability: prepared.packet.cleanupCapability }, deps.packetDependencies); } catch { /* receipt and retry remain authoritative */ }
      return Object.freeze({
        schema: SESSION_CRITIC_FINALIZE_RESULT_SCHEMA,
        status: "source-complete/event-unavailable",
        receipt,
        display,
        ...independence,
        code: error?.code ?? "GRA-OUTPUT-UNAVAILABLE",
        retry: buildGovernanceReviewRetry({ eventOutPath: options.eventOutPath, event }),
        lineage: lineageOf(),
      });
    }
  }
  try {
    (deps.cleanupCandidatePacketFn ?? cleanupCandidatePacket)({ controlRoot: controlRootFor(root), packetId, cleanupCapability: prepared.packet.cleanupCapability }, deps.packetDependencies);
  } catch { fail("SCF-CLEANUP"); }
  return Object.freeze({
    schema: SESSION_CRITIC_FINALIZE_RESULT_SCHEMA,
    status: "completed",
    receipt,
    display,
    ...independence,
    ...(event === null ? {} : { event }),
    lineage: lineageOf(),
  });
}

const EXPORT_REQUEST_KEYS = Object.freeze(["schema", "packetId", "reportPath", "outDir"]);
const EXPORT_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/u;
const EXPORT_MAX_REPORT_BYTES = 1024 * 1024;

/** The git common directory read from the filesystem alone; the export route itself never needs git (the lineage write that follows it, D223, does and degrades to a typed `not-written` when git is absent). */
function commonDirWithoutGit(root) {
  try {
    const dotGit = join(root, ".git");
    const info = lstatSync(dotGit);
    if (info.isSymbolicLink()) return null;
    if (info.isDirectory()) return realpathSync(dotGit);
    if (!info.isFile() || info.size > 4096) return null;
    const pointer = /^gitdir: (.+)$/mu.exec(readFileSync(dotGit, "utf8"));
    if (pointer === null) return null;
    const gitDir = resolve(root, pointer[1].trim());
    let common = gitDir;
    try {
      const declared = readFileSync(join(gitDir, "commondir"), "utf8").trim();
      if (declared.length > 0) common = resolve(gitDir, declared);
    } catch { /* a gitdir without commondir is its own common directory */ }
    return realpathSync(common);
  } catch { return null; }
}
function exportRelative(value, code) {
  if (typeof value !== "string" || value.length === 0 || value.length > 256 || value.trim() !== value
    || value.includes("\\") || value.includes("\0") || isAbsolute(value) || value.startsWith("./") || value.endsWith("/")
    || value.split("/").some((part) => part === "" || part === "." || part === "..")) fail(code);
  return value;
}
/** `specs/<segment>/evidence/critic/<packetId>`; no existing ancestor may be a symlink. */
function exportOutDir(root, packetId, value) {
  exportRelative(value, "SCF-EXPORT-PATH");
  const parts = value.split("/");
  if (parts.length !== 5 || parts[0] !== "specs" || !EXPORT_SEGMENT.test(parts[1]) || parts[1].includes("..")
    || parts[2] !== "evidence" || parts[3] !== "critic" || parts[4] !== packetId) fail("SCF-EXPORT-PATH");
  let cursor = root;
  for (const part of parts.slice(0, 4)) {
    cursor = join(cursor, part);
    let info;
    try { info = lstatSync(cursor); }
    catch (error) { if (error?.code === "ENOENT") break; fail("SCF-EXPORT-PATH"); }
    if (info.isSymbolicLink() || !info.isDirectory()) fail("SCF-EXPORT-PATH");
  }
  return resolve(root, value);
}
function exportReportBytes(root, value) {
  exportRelative(value, "SCF-EXPORT-PATH");
  if (value.split("/")[0] === ".git") fail("SCF-EXPORT-PATH");
  let bytes;
  try {
    const fd = openSync(repoPath(root, value, "SCF-EXPORT-PATH"), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const info = fstatSync(fd);
      if (!info.isFile() || info.size > EXPORT_MAX_REPORT_BYTES) fail("SCF-EXPORT-PATH");
      bytes = readFileSync(fd);
    } finally { closeSync(fd); }
  } catch (error) {
    if (error instanceof SessionCriticFinalizerError) throw error;
    fail("SCF-EXPORT-REPORT-MISSING");
  }
  if (bytes.length === 0) fail("SCF-EXPORT-REPORT-MISSING");
  return bytes;
}

/**
 * Export one consumed session Critic review as tracked project evidence. The Critic
 * stays read-only: this reads the private journal and the report, then creates `outDir`
 * exclusively with receipt.json, report.md and index.json. It stages and commits nothing.
 */
export function exportSessionCriticEvidence({ root: rootInput, packetId, reportPath, reportBytes, skipLineage = false, outDir }, deps = {}) {
  const root = realpathSync(resolve(rootInput));
  if (!PACKET_ID.test(packetId ?? "")) fail("SCF-EXPORT-REQUEST");
  const target = exportOutDir(root, packetId, outDir);
  const report = reportBytes ?? exportReportBytes(root, reportPath);
  const common = commonDirWithoutGit(root);
  if (common === null) fail("SCF-EXPORT-UNCONSUMED");
  let consumedReview;
  try {
    consumedReview = (deps.readConsumedCandidateReceiptFn ?? readConsumedCandidateReceipt)({
      controlRoot: join(common, "agent-pipeline", "critic-packets"), packetId });
  } catch { fail("SCF-EXPORT-UNCONSUMED"); }
  const { packet, receipt } = consumedReview ?? {};
  try { validateSessionCriticReceipt(receipt); } catch { fail("SCF-EXPORT-UNCONSUMED"); }
  // Same binding the Verify lifecycle demands, minus its pass gate: a review with findings is evidence too.
  if (!record(packet) || packet.packetId !== packetId || receipt.packetId !== packetId
    || !packetDigestMatches(packet, receipt.packetDigest)
    || packet.candidate?.base !== receipt.candidate.base || packet.candidate?.commit !== receipt.candidate.commit
    || packet.candidate?.tree !== receipt.candidate.tree || packet.diff?.base !== receipt.reviewRange.base
    || packet.diff?.commit !== receipt.reviewRange.commit
    || packet.diff?.sha256 !== receipt.reviewRange.diffSha256) fail("SCF-EXPORT-UNCONSUMED");
  const receiptBytes = Buffer.from(canonicalJson(receipt), "utf8");
  const index = {
    schema: SESSION_CRITIC_EVIDENCE_INDEX_SCHEMA,
    packetId,
    candidate: { commit: receipt.candidate.commit, tree: receipt.candidate.tree },
    receiptSha256: sha256(receiptBytes),
    reportSha256: sha256(report),
    reviewPass: receipt.reviewPass,
    findingCount: receipt.findingCount,
  };
  const indexBytes = Buffer.from(canonicalJson(index), "utf8");
  const files = [["receipt.json", receiptBytes], ["report.md", report], ["index.json", indexBytes]];
  try { mkdirSync(resolve(target, ".."), { recursive: true }); } catch { fail("SCF-EXPORT-WRITE"); }
  try { mkdirSync(target); }
  catch (error) { fail(error?.code === "EEXIST" ? "SCF-EXPORT-EXISTS" : "SCF-EXPORT-WRITE"); }
  try {
    for (const [name, bytes] of files) writeFileSync(join(target, name), bytes, { flag: "wx", mode: 0o644 });
  } catch {
    try { rmSync(target, { recursive: true, force: true }); } catch { /* the directory is ours alone; best effort */ }
    fail("SCF-EXPORT-WRITE");
  }
  // The close exports a round after the package moved; its lineage was settled long before, and the close commit is the only commit that follows.
  if (skipLineage) return Object.freeze({ schema: SESSION_CRITIC_EXPORT_RESULT_SCHEMA, status: "exported", packetId, outDir, paths: files.map(([name]) => `${outDir}/${name}`), receiptSha256: index.receiptSha256, reportSha256: index.reportSha256, indexSha256: sha256(indexBytes) });
  // D223: the exported evidence is on disk first; the lineage write after it can only add to the result, never undo or alter the export.
  const lineage = writeCriticRoundLineage({ root, packetId }, deps);
  const next = lineage.status === "not-written"
    ? `The lineage of this round could not be written (${lineage.code}). If more review rounds follow, register the lineage of this round NOW, before the next correction commit: register-feature-package.mjs --root <root> --add-review-lineage --packet ${packetId}; then commit the manifest and the lineage file it names. If correction commits already follow this round, the lineage can no longer be registered: continue with session-critic-finalizer.mjs inspect-course-takeover and supersede-course-takeover and rerun round 1 on the course path (section "Continuing a Critic course" of the critic-review skill gives the full order).`
    : lineage.status === "written"
      ? `The lineage of this round is written in the working tree (${lineage.commitPaths.join(", ")}); nothing was staged or committed. Commit those paths, and the exported evidence under ${outDir}, BEFORE the next correction commit.`
      : `The lineage of this round is already registered (${lineage.lineagePath}); nothing was changed. If the manifest and the lineage file are not committed yet, commit them BEFORE the next correction commit.`;
  return Object.freeze({
    schema: SESSION_CRITIC_EXPORT_RESULT_SCHEMA,
    status: "exported",
    packetId,
    outDir,
    paths: files.map(([name]) => `${outDir}/${name}`),
    receiptSha256: index.receiptSha256,
    reportSha256: index.reportSha256,
    indexSha256: sha256(indexBytes),
    lineage,
    next,
  });
}

/** The report of a round nobody exported by hand: the verdict the journal holds, and nothing else. The Critic's working notes never enter it. */
function renderJournalCriticReport(packetId, receipt, verdict) {
  const text = (value) => String(value ?? "").replace(/\s+/gu, " ").trim();
  const findings = Array.isArray(verdict.findings) ? verdict.findings : [];
  const display = criticRoundDisplay(verdict);
  const lines = [
    `# Critic round ${packetId}`, "",
    "Generated by the close from the private Critic journal. The verdict matches the digest in `receipt.json`. The Critic's working notes are not part of this report.", "",
    `- Candidate: \`${receipt.candidate.commit}\``,
    `- Reviewed range: \`${receipt.reviewRange.base}..${receipt.reviewRange.commit}\``,
    `- Review passed: ${receipt.reviewPass ? "yes" : "no"}`,
    `- Model verdict: pass ${display.modelVerdict.pass}; policy decision: ${display.policyDecision.reviewPass ? "passed" : "did not pass"} (${display.policyDecision.reason}); findings remaining: ${display.remainingFindings.total}`,
    `- Trajectory: ${text(verdict.trajectory_verdict)}${text(verdict.trajectory_evidence) === "" ? "" : ` (${text(verdict.trajectory_evidence)})`}`,
    `- Findings: ${findings.length}`,
  ];
  findings.forEach((finding, position) => {
    lines.push("", `## Finding ${position + 1} (${text(finding.severity)})`, "", text(finding.gap), "", `- Risk: ${text(finding.risk)}`, `- Evidence: ${text(finding.evidence)}`, `- Spec reference: ${text(finding.spec_ref)}`);
  });
  return Buffer.from(`${lines.join("\n")}\n`, "utf8");
}

/**
 * The close's own export of one consumed round (PO tile 2026-11-10): the verdict comes from the private journal, is checked
 * against the digest the receipt binds, and lands as tracked evidence. The caller keeps the round named with no report when this throws.
 */
export function exportCriticRoundFromJournal({ root: rootInput, packetId, outDir }, deps = {}) {
  const root = realpathSync(resolve(rootInput));
  if (!PACKET_ID.test(packetId ?? "")) fail("SCF-EXPORT-REQUEST");
  const common = commonDirWithoutGit(root);
  if (common === null) fail("SCF-EXPORT-UNCONSUMED");
  let consumed;
  try {
    consumed = (deps.readConsumedCandidateResultFn ?? readConsumedCandidateResult)({ controlRoot: join(common, "agent-pipeline", "critic-packets"), packetId });
  } catch { fail("SCF-EXPORT-UNCONSUMED"); }
  const verdict = consumed?.result?.verdict;
  if (!record(verdict) || !record(consumed?.receipt) || sha256(canonicalJson(verdict)) !== consumed.receipt.verdictSha256) fail("SCF-EXPORT-UNCONSUMED");
  return exportSessionCriticEvidence({ root, packetId, outDir, reportBytes: renderJournalCriticReport(packetId, consumed.receipt, verdict), skipLineage: true }, deps);
}

/** The additive `export` verb: its own usage and request vocabulary, so the other verbs' dispatch stays untouched. */
function runSessionCriticExportCli(argv, deps) {
  if (argv.length !== 5 || argv[1] !== "--root" || argv[3] !== "--request") fail("SCF-EXPORT-USAGE");
  const root = realpathSync(resolve(argv[2]));
  let raw;
  try { raw = readPhysicalRequest(root, argv[4]); } catch { fail("SCF-EXPORT-REQUEST-FILE"); }
  if (!exact(raw, EXPORT_REQUEST_KEYS) || raw.schema !== SESSION_CRITIC_EXPORT_REQUEST_SCHEMA
    || !PACKET_ID.test(raw.packetId ?? "") || typeof raw.reportPath !== "string"
    || typeof raw.outDir !== "string") fail("SCF-EXPORT-REQUEST");
  return Object.freeze({ exitCode: 0, output: exportSessionCriticEvidence({
    root, packetId: raw.packetId, reportPath: raw.reportPath, outDir: raw.outDir }, deps) });
}

/**
 * `--stage` (C28c, PO decision 2026-11-11), the last argument of `export` and `finalize`: stage exactly the paths the verb prints (the exported
 * evidence and the lineage commitPaths), nothing else. The verb still never commits: the commit stays the caller's one `git commit -F`. A path that
 * cannot be staged stops the staging and is named in `stageRefused`, with the paths staged so far in `staged`.
 */
export function stageExactPaths(root, paths) {
  const run = (args) => spawnSync("git", ["-C", root, ...args], { encoding: "utf8", shell: false, timeout: 10_000 });
  const staged = [];
  for (const path of [...new Set(paths)]) {
    if (typeof path !== "string" || path === "" || isAbsolute(path) || path.split("/").includes("..")) return { staged, stageRefused: String(path) };
    const ignored = run(["check-ignore", "-q", "--", path]).status === 0;
    if (run(["add", ...(ignored ? ["-f"] : []), "--", path]).status !== 0) return { staged, stageRefused: path };
    staged.push(path);
  }
  return { staged };
}

function runStagedFinalizerCli(argv, deps) {
  const result = runSessionCriticFinalizerCli(argv, deps);
  if (result.exitCode !== 0 || result.output === null || typeof result.output !== "object") return result;
  const root = realpathSync(resolve(argv[2]));
  const paths = [...(Array.isArray(result.output.paths) ? result.output.paths : []), ...(Array.isArray(result.output.lineage?.commitPaths) ? result.output.lineage.commitPaths : [])];
  return Object.freeze({ ...result, output: Object.freeze({ ...result.output, ...stageExactPaths(root, paths) }) });
}

/** Closed CLI adapter. The request and verdict stay as bounded local files. */
export function runSessionCriticFinalizerCli(argv, deps = {}) {
  if (Array.isArray(argv) && argv.length > 1 && argv.at(-1) === "--stage" && (argv[0] === "export" || argv[0] === "finalize")) {
    return runStagedFinalizerCli(argv.slice(0, -1), deps);
  }
  try {
    // The opt-in is a sixth argv token on `finalize` only; it is never read from the request file.
    const optIn = Array.isArray(argv) && argv.length === 6 && argv[0] === "finalize" && argv[5] === "--allow-caller-authored-fallback";
    if (Array.isArray(argv) && argv.includes("--allow-caller-authored-fallback") && !optIn) fail("SCF-USAGE");
    if (Array.isArray(argv) && argv[0] === "export") return runSessionCriticExportCli(argv, deps);
    // D61: sanctioned recovery of an abandoned transaction lock over an EMPTY generic batch store. Inspect is read-only;
    // recover takes the inspected digest and still judges the recorded owner itself. A partial store is never touched.
    if (Array.isArray(argv) && argv[0] === "inspect-batch-recovery") {
      if (argv.length !== 3 || argv[1] !== "--root") fail("SCF-USAGE");
      return Object.freeze({ exitCode: 0, output: inspectGenericCriticBatchRecovery({ controlRoot: controlRootFor(realpathSync(resolve(argv[2]))) }) });
    }
    if (Array.isArray(argv) && argv[0] === "recover-batch") {
      if (argv.length !== 5 || argv[1] !== "--root" || argv[3] !== "--request") fail("SCF-USAGE");
      const recoverRoot = realpathSync(resolve(argv[2]));
      const rawRecover = readPhysicalRequest(recoverRoot, argv[4]);
      if (!exact(rawRecover, ["schema", "digestSha256"]) || rawRecover.schema !== SESSION_CRITIC_BATCH_RECOVERY_REQUEST_SCHEMA) fail("SCF-BATCH-RECOVERY-REQUEST");
      return Object.freeze({ exitCode: 0, output: recoverGenericCriticBatchEmptyStore({ controlRoot: controlRootFor(recoverRoot), digestSha256: rawRecover.digestSha256 }) });
    }
    if (Array.isArray(argv) && (argv[0] === "inspect-course-takeover" || argv[0] === "supersede-course-takeover")) {
      if (argv.length !== 5 || argv[1] !== "--root" || argv[3] !== "--request") fail("SCF-USAGE");
      const takeoverRoot = realpathSync(resolve(argv[2]));
      const rawTakeover = readPhysicalRequest(takeoverRoot, argv[4]);
      const supersede = argv[0] === "supersede-course-takeover";
      if (!exact(rawTakeover, supersede ? ["schema", "featureId", "digestSha256", "reason"] : ["schema", "featureId"])
        || rawTakeover.schema !== (supersede ? SESSION_CRITIC_TAKEOVER_SUPERSEDE_REQUEST_SCHEMA : SESSION_CRITIC_TAKEOVER_INSPECT_REQUEST_SCHEMA)) fail("SCF-TAKEOVER-REQUEST", takeoverRequestRepair(supersede));
      const target = takeoverTarget(takeoverRoot, rawTakeover.featureId, supersede);
      const common = { repoRoot: takeoverRoot, controlRoot: controlRootFor(takeoverRoot), ...target };
      return Object.freeze({ exitCode: 0, output: supersede
        ? supersedeFeatureCourseTakeover({ ...common, digestSha256: rawTakeover.digestSha256, reason: rawTakeover.reason })
        : inspectFeatureCourseTakeover(common) });
    }
    if (Array.isArray(argv) && argv[0] === "release") {
      if (argv.length !== 5 || argv[1] !== "--root" || argv[3] !== "--request") fail("SCF-USAGE");
      const releaseRoot = realpathSync(resolve(argv[2]));
      const rawRelease = readPhysicalRequest(releaseRoot, argv[4]);
      if (!exact(rawRelease, ["schema", "packetId", "reason"]) || rawRelease.schema !== SESSION_CRITIC_RELEASE_REQUEST_SCHEMA) fail("SCF-RELEASE-REQUEST");
      return Object.freeze({ exitCode: 0, output: releaseCriticPacket({ controlRoot: controlRootFor(releaseRoot), packetId: rawRelease.packetId, reason: rawRelease.reason }) });
    }
    if (!Array.isArray(argv) || (argv.length !== 5 && !optIn) || !["admit", "finalize", "register-batch", "append-correction", "po-exception-request", "po-exception-finalize"].includes(argv[0]) || argv[1] !== "--root" || argv[3] !== "--request") fail("SCF-USAGE", "usage: session-critic-finalizer.mjs <admit|finalize|register-batch|append-correction> --root <repo> --request <request file under scratch> (the export verb has its own usage)");
    const root = realpathSync(resolve(argv[2]));
    const raw = readPhysicalRequest(root, argv[4]);
    if (argv[0] === "register-batch") {
      if (!exact(raw, ["schema", "declaration"]) || raw.schema !== GENERIC_BATCH_REGISTRATION_REQUEST_SCHEMA) fail("SCF-REVIEW-UNIT-REQUEST");
      return Object.freeze({ exitCode: 0, output: registerGenericCriticBatch({ repoRoot: root, controlRoot: controlRootFor(root), declaration: raw.declaration }) });
    }
    if (argv[0] === "append-correction") {
      if (!exact(raw, ["schema", "batchRef", "parent", "correction"]) || raw.schema !== GENERIC_BATCH_CORRECTION_REQUEST_SCHEMA) fail("SCF-REVIEW-UNIT-REQUEST");
      return Object.freeze({ exitCode: 0, output: appendGenericCriticBatchCorrection({ repoRoot: root, controlRoot: controlRootFor(root), batchRef: raw.batchRef, parent: raw.parent, correction: raw.correction }) });
    }
    // C33A: the two PO exception verbs take one spec file whose `finalize` member is the ordinary finalize request (lib/critic-po-exception.mjs).
    const poSpec = argv[0].startsWith("po-exception-") ? raw : null;
    const request = validateCliRequest(poSpec === null ? raw : poSpec?.finalize);
    const common = {
      preflightInput: {
        root,
        base: request.review.base,
        candidate: request.review.candidate,
        specPath: request.review.specPath,
        guardrailPaths: request.review.guardrailPaths,
        evidencePaths: request.review.evidencePaths,
        priorCriticEvidencePath: request.review.priorCriticEvidencePath,
        ...(request.schema === SESSION_CRITIC_FINALIZE_REQUEST_V2_SCHEMA ? { courseContext: request.review.courseContext } : {}),
        ...(request.review.correctionInputBindings === undefined ? {} : { correctionInputBindings: request.review.correctionInputBindings }),
      },
      ...(request.schema === SESSION_CRITIC_FINALIZE_REQUEST_V3_SCHEMA ? { genericBatchRef: request.review.genericBatchRef } : {}),
      taskId: request.taskId,
      projectId: request.projectId,
      sessionId: request.sessionId,
      packetId: request.packetId,
      trigger: request.trigger,
      route: request.route,
      ...(request.signedQualityImportAnchor === undefined ? {} : { signedQualityImportAnchor: request.signedQualityImportAnchor }),
      ...(request.event === null ? {} : {
        eventOutPath: request.event.eventOutPath,
        featureId: request.event.featureId ?? { state: "not-applicable" },
      }),
    };
    if (argv[0] === "admit") {
      return Object.freeze({ exitCode: 0, output: admitSessionCriticReview(common, deps) });
    }
    if (poSpec !== null) {
      const admitted = inspectClaimedSessionAdmission({ controlRoot: controlRootFor(root), packetId: request.packetId }, deps.packetDependencies);
      const gitCommonDirectory = resolveCriticalApprovalCommonDir(root);
      const outcome = runCriticPoExceptionVerb({ verb: argv[0], spec: poSpec, packet: admitted.packet, admission: admitted.admission,
        mode: (deps.readApprovalModeFn ?? readHumanApprovalMode)(root, { legacyKind: "push" }).mode,
        trustAnchors: (() => { const policy = readCriticalHumanProofPolicy(root); return policy?.ok === true ? (policy.trustAnchors ?? (policy.trustAnchor ? [policy.trustAnchor] : [])) : []; })(),
        readProof: (path) => { try { return readBoundedJson(root, path, "SCF-PO-EXCEPTION-PROOF"); } catch { return undefined; } },
        writeRequestFile: (path, value) => { // exclusive under scratch/; the same bytes already there (a rerun) stay, other bytes refuse
          const target = join(root, ...path.split("/")), bytes = `${JSON.stringify(value, null, 2)}\n`;
          mkdirSync(dirname(target), { recursive: true });
          try { writeFileSync(target, bytes, { flag: "wx", mode: 0o600 }); } catch (error) { if (error?.code !== "EEXIST" || readFileSync(target, "utf8") !== bytes) throw error; }
        },
        writeApproval: (approval) => writeCriticalApproval({ gitCommonDir: gitCommonDirectory, kind: CRITIC_PO_EXCEPTION_KIND, approval }),
        readEnvelopes: () => readPrivateApprovals(gitCommonDirectory, CRITIC_PO_EXCEPTION_KIND),
        finalize: (exception) => finalizeSessionCriticReview({ ...common, ...(exception.request.scope.kind === "round" ? {} : { verdict: (() => { try { return readBoundedJson(root, request.verdictPath, "SCF-VERDICT-FILE"); } catch { fail("SCF-PO-EXCEPTION-MERGE-FIRST", "the exception is cleared and recorded; merge with critic-split-merge.mjs --packet <id> --po-exception <request file> --out <verdict file>, then run this verb again"); } })() }), poException: exception }, deps) });
      return Object.freeze({ exitCode: outcome.ok === true && (outcome.finalization === undefined || outcome.finalization.status === "completed") ? 0 : 2,
        output: outcome.ok === true ? { schema: SESSION_CRITIC_FINALIZE_RESULT_SCHEMA, ...outcome } : { schema: SESSION_CRITIC_CLI_ERROR_SCHEMA, status: "rejected", code: outcome.code, detail: outcome.message } });
    }
    const verdict = readBoundedJson(root, request.verdictPath, "SCF-VERDICT-FILE");
    const result = finalizeSessionCriticReview({ ...common, verdict, ...(optIn ? { allowCallerAuthoredFallback: true } : {}) }, deps);
    return Object.freeze({ exitCode: result.status === "completed" ? 0 : 2, output: result });
  } catch (error) {
    const typed = error instanceof SessionCriticFinalizerError || error?.name === "GenericCriticBatchError";
    const detail = describeCliError(error);
    return Object.freeze({
      exitCode: 2,
      output: Object.freeze({
        schema: SESSION_CRITIC_CLI_ERROR_SCHEMA,
        status: "rejected",
        code: typed ? error.code : "SCF-INTERNAL",
        ...(detail === null ? {} : { detail }),
      }),
    });
  }
}

const CLI_ERROR_CODE = /^[A-Z][A-Z0-9]*(-[A-Z0-9]+)+$/u;

/** Pure: a bounded, path-free cause line for a CLI rejection, or null when none is worth adding. */
export function describeCliError(error) {
  const typed = error instanceof SessionCriticFinalizerError || error?.name === "GenericCriticBatchError";
  let rawCode = null;
  let rawMessage = null;
  try {
    rawCode = error?.code;
    rawMessage = error?.message;
  } catch { /* a hostile getter yields no detail source */ }
  const message = typeof rawMessage === "string" ? rawMessage : "";
  const first = message.split(/\r?\n/u)[0]
    .replace(/(?:[A-Za-z]:\\|\/)[^\s'"`]*/gu, "<path>")
    .replace(/\s+/gu, " ").trim().slice(0, 200);
  if (typed) {
    if (first === "" || message === rawCode) return null;
    return typeof rawCode === "string" && CLI_ERROR_CODE.test(rawCode) ? `${rawCode}: ${first}` : first;
  }
  const code = typeof rawCode === "string" && CLI_ERROR_CODE.test(rawCode) ? rawCode : null;
  if (code !== null) return first === "" ? code : `${code}: ${first}`;
  if (first !== "") return first;
  let name = "unknown";
  try { name = typeof error?.constructor?.name === "string" && error.constructor.name !== "" ? error.constructor.name : "unknown"; } catch { /* keep unknown */ }
  return `untyped error: ${name}`;
}

export const __test = Object.freeze({ buildResult, receiptFor, validateResult });

if (isDirectInvocation(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (argv.length === 1 && argv[0] === "--help") {
    process.stdout.write(`${CLI_HELP}\n`);
  } else if (argv.length === 2 && argv[1] === "--help" && (argv[0] === "inspect-course-takeover" || argv[0] === "supersede-course-takeover")) {
    process.stdout.write(`${takeoverVerbHelp(argv[0])}\n`);
  } else {
    const result = runSessionCriticFinalizerCli(argv);
    process.stdout.write(`${JSON.stringify(result.output)}\n`);
    process.exitCode = result.exitCode;
  }
}

/** Source-owned fresh checks around genuine terminal journal operations. */
export function finalizeSessionCriticReviewWithLaunchContext(input, options) {
  if (options === undefined || exact(options, [])
    || (exact(options, ["hostDispatchContext"]) && options.hostDispatchContext === undefined)) {
    throw new SessionCriticFinalizerError("DBLO-CURRENT-HOST-UNAVAILABLE");
  }
  if (!exact(options, ["hostDispatchContext"])) throw new SessionCriticFinalizerError("DBLO-HANDLE-INVALID");
  const observe = () => {
    const observed = readDispatchBudgetLaunchObservation({ rootDir: input?.preflightInput?.root,
      hostDispatchContext: options.hostDispatchContext });
    if (!observed.ok) throw new SessionCriticFinalizerError(observed.code);
    if (observed.value.status !== "working" && observed.value.status !== "not-applicable") {
      throw new SessionCriticFinalizerError(observed.value.code);
    }
  };
  observe();
  return finalizeSessionCriticReview(input, {
    recordCandidateResultFn: (request) => { observe(); return recordCandidateResult(request); },
    consumeCandidatePacketFn: (request) => { observe(); return consumeCandidatePacket(request); },
  });
}
