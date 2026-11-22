// SPDX-License-Identifier: SUL-1.0
// Guard module "session-critic-finalizer-cli-support" (layer 0), split out of session-critic-finalizer.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { chmodSync, closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync } from "node:fs";
import { isPhysicalScratchTarget } from "./physical-scratch-boundary.mjs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";
import { isSafeTaskId } from "./dispatch-record.mjs";
import { isSuccessfulSpawn } from "./successful-spawn.mjs";
import { reserveFeatureCriticReviewUnitOwnership } from "./critic-generic-batch.mjs";
import { CRITIC_SPLIT_SOURCE_RETURN_SCHEMA, readCriticSourceReturn, readCriticSplitSourceReturns, settleSplitReturns } from "./critic-source-return.mjs";
import { SPLIT_NEXT_ROUND_REPAIR, attributeVerdict, criticSplitDigest, mergeSplitVerdicts, splitFreshCriticRoute } from "./critic-split.mjs";
import { selectModelRoleForTask } from "../scripts/model-role-dispatch-select.mjs";
import { canonicalJson, sha256 } from "../scripts/critic-packet-preflight.mjs";
import { SESSION_CRITIC_ASSURANCE, PACKET_ID, SHA256, OID, SAFE_ID, SessionCriticFinalizerError, fail, record, exact, admitRequestPlaceholderPaths, describeOpenPlaceholders } from "./session-critic-finalizer-read.mjs";

/** Durable, runner-neutral acceptance boundary for the ordinary fresh-session Critic. */



export const SESSION_CRITIC_TAKEOVER_INSPECT_REQUEST_SCHEMA = "pipeline.session-critic-course-takeover-inspect-request.v1";

export const SESSION_CRITIC_TAKEOVER_SUPERSEDE_REQUEST_SCHEMA = "pipeline.session-critic-course-takeover-supersede-request.v1";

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

export const CLI_HELP = [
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

export function originGate(query, options, deps, controlRoot, splitContext = null) {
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

export function controlRootFor(repoRoot) {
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

export function routeFor(route, preflightSha256) {
  if (!exact(route, ROUTE_KEYS)) fail("SCF-ROUTE");
  return { ...route, assurance: SESSION_CRITIC_ASSURANCE, projectionDigest: preflightSha256 };
}

export function selectedSessionCriticModelRole(root, trigger, route, deps) {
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

export function sessionId(value) {
  if (typeof value !== "string" || !SAFE_ID.test(value)) fail("SCF-SESSION");
  return value;
}

export function actionIdentity(value) {
  return (typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(value))
    || (exact(value, ["state"]) && value.state === "not-applicable");
}

export function repoPath(root, value, code) {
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

export function readBoundedJson(root, path, code) {
  try { return JSON.parse(readFileSync(repoPath(root, path, code), "utf8")); }
  catch (error) {
    if (error instanceof SessionCriticFinalizerError) throw error;
    fail(code);
  }
}

export function readPhysicalRequest(root, value) {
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

export function genericBatchFor(options, preflight) {
  const feature = preflight.coordinatorOnly.courseAdmission !== null && preflight.coordinatorOnly.courseAdmission !== undefined;
  if (feature) { if (options.genericBatchRef !== undefined) fail("SCF-GENERIC-BATCH-FEATURE"); return null; }
  const reference = options.genericBatchRef;
  if (!exact(reference, ["batchId", "registrationSha256", "memberSha256"])
    || !PACKET_ID.test(reference.batchId) || !SHA256.test(reference.registrationSha256) || !SHA256.test(reference.memberSha256)) fail("SCF-GENERIC-BATCH-REQUIRED");
  return { batchRef: { batchId: reference.batchId, registrationSha256: reference.registrationSha256 }, memberSha256: reference.memberSha256 };
}

export function genericCourseFor(reservation) {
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

export function featureReservationFor(options,preflight,root,controlRoot,packetId,preflightSha256) {
  const course=preflight.coordinatorOnly.courseAdmission;
  const courseInput=featureCourseInputFor(options,course,preflight,root);
  return reserveFeatureCriticReviewUnitOwnership({repoRoot:root,controlRoot,packetId,preflightSha256,courseInput,
    sourceSha256:course.sourceSha256,decisionSha256:course.decisionSha256});
}

export function validateCliRequest(value) {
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

export function candidateFor(preflight) {
  if (preflight.base === undefined) fail("SCF-RANGE");
  return {
    base: preflight.base?.commit ?? preflight.base?.tree,
    commit: preflight.candidate.commit,
    tree: preflight.candidate.tree,
  };
}

export function referencesFor(preflight, taskId, signedQualityImportAnchor = undefined) {
  if (!isSafeTaskId(taskId)) fail("SCF-TASK");
  return [
    { kind: "spec", path: preflight.spec.path },
    ...preflight.guardrails.map(({ path }) => ({ kind: "guardrail", path })),
  ].filter((entry, index, all) => all.findIndex((candidate) => candidate.kind === entry.kind && candidate.path === entry.path) === index);
}

export function signedImportAnchorFor(preflight, requestAnchor, taskId) {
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
