// SPDX-License-Identifier: SUL-1.0
// Guard module "session-critic-finalizer-cli-support" (layer 0), split out of session-critic-finalizer.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { chmodSync, closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { releaseCriticPacket } from "../lib/critic-packet-release.mjs";
import { isPhysicalScratchTarget } from "../lib/physical-scratch-boundary.mjs";
import { ensureAgentPipelineRoot, repairOwnedWindowsPrivateDirectory } from "../lib/hardened-private-directory.mjs";
import { hardenWindowsPrivateDirectory } from "../lib/windows-private-state.mjs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { isSuccessfulSpawn } from "../lib/successful-spawn.mjs";
import { reserveFeatureCriticReviewUnitOwnership, readCriticReviewUnit } from "../lib/critic-generic-batch.mjs";
import { CRITIC_SPLIT_SOURCE_RETURN_SCHEMA, readCriticSourceReturn, readCriticSplitSourceReturns, settleSplitReturns } from "../lib/critic-source-return.mjs";
import { SPLIT_NEXT_ROUND_REPAIR, attributeVerdict, criticSplitDigest, mergeSplitVerdicts, splitFreshCriticRoute, supersedeEarlierAttempts } from "../lib/critic-split.mjs";
import { selectModelRoleForTask } from "./model-role-dispatch-select.mjs";
import { COURSE_EVIDENCE_GAP_CODES, courseEvidenceGapText, locateCourseEvidenceGap, resolveRegisteredCriticCourseIdentity } from "../lib/critic-course-admission.mjs";
import { canonicalJson, inspectClaimedSessionAdmission, sha256 } from "./critic-packet-preflight.mjs";
import { SESSION_CRITIC_ASSURANCE, PACKET_ID, SHA256, SAFE_ID, SessionCriticFinalizerError, fail, record, exact } from "../lib/session-critic-finalizer-read.mjs";

/** Durable, runner-neutral acceptance boundary for the ordinary fresh-session Critic. */



export const SESSION_CRITIC_TAKEOVER_INSPECT_REQUEST_SCHEMA = "pipeline.session-critic-course-takeover-inspect-request.v1";

export const SESSION_CRITIC_TAKEOVER_SUPERSEDE_REQUEST_SCHEMA = "pipeline.session-critic-course-takeover-supersede-request.v1";

// PF-94: the operator types only the feature id; the course key and the review unit are derived, never typed.
const TAKEOVER_REQUEST_FILE_TEXT = "the file must be a regular .json file in the repository scratch";

export function takeoverRequestRepair(supersede) {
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

export function takeoverTarget(root, featureId, supersede = false) {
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

const HERE = dirname(fileURLToPath(import.meta.url));

export const ROUTE_KEYS = Object.freeze(["routeId", "runner", "adapter", "provider", "modelTier", "effortTier"]);

/**
 * C72 W2-K1 (B21): the fields of the route the packet was ADMITTED with that differ from the route a request now names, as `[{ field, requested, admitted }]`; empty when they are the same
 * (assurance and projection digest are derived values, not fields a request chooses).
 */
export function routeDifferences(admittedRoute, requestedRoute) {
  return ROUTE_KEYS.filter((field) => admittedRoute?.[field] !== requestedRoute?.[field]).map((field) => ({ field, requested: requestedRoute?.[field] ?? null, admitted: admittedRoute?.[field] ?? null }));
}
const routeGapText = (differences) => differences.map(({ field, requested, admitted }) => `${field} request ${JSON.stringify(requested)} admitted ${JSON.stringify(admitted)}`).join("; ");
/** The SCF-PRELAUNCH-BINDING text of a route that differs from the admitted one: the field, both values and the repair route (the code alone said only "invalid"). Short on purpose: the CLI prints the first 200 characters. */
export const routeBindingMessage = (differences, repair) => `Session Critic route binding differs: ${routeGapText(differences)}; repair: ${repair}`;
/** Any file a launched Critic leaves in the packet directory: its record, a send-back marker, a capture of its final message, or the reason of a return without a record. */
const LAUNCH_TRACE = /^(?:source-return(?:-[a-f0-9]{64})?|verdict-requested-[a-f0-9]{64}|critic-return-capture-[a-f0-9]{64}|return-problem-(?:[a-f0-9]{64}|unknown)|verdict-stop-block-[a-f0-9]{64})\.json$/u;

/**
 * C72 W2-K1 (B21): `admit` on a packet that already exists answers already-admitted ONLY for the same route. A different route re-binds when nothing was launched: the unlaunched packet is released
 * (its audit line names both values) and the caller admits afresh with the new route under the same packet id. When anything shows that a Critic ran, or the packet cannot be read, it refuses
 * SCF-PRELAUNCH-BINDING naming both values and the repair. Returns true when the packet was released (the caller then admits afresh), false when the route is the same.
 */
export function rebindStaleRoute({ controlRoot, packetId, route, deps = {} }) {
  let current;
  try { current = inspectClaimedSessionAdmission({ controlRoot, packetId }, deps.packetDependencies); } catch { return false; }
  const differences = routeDifferences(current.packet.route, route);
  if (differences.length === 0) return false;
  const text = routeGapText(differences);
  const launched = readdirSync(join(controlRoot, packetId)).some((name) => LAUNCH_TRACE.test(name));
  if (launched) fail("SCF-PRELAUNCH-BINDING", routeBindingMessage(differences, "a Critic returned, run critic-round close (recovery re-binds)"));
  try { releaseCriticPacket({ controlRoot, packetId, reason: `route-rebind before launch: ${text}`.slice(0, 160).replace(/[^A-Za-z0-9 :,._-]/gu, "-") }); } catch (error) {
    fail("SCF-PRELAUNCH-BINDING", `Session Critic finalization is invalid (route binding): ${text}. The unlaunched packet could not be re-bound (${error?.code ?? "release failed"}); repair: session-critic-finalizer.mjs release this packet, then prepare the round again`);
  }
  return true;
}

export const REQUEST_KEYS = Object.freeze(["schema", "taskId", "projectId", "sessionId", "packetId", "trigger", "route", "review", "verdictPath", "event"]);

export const REVIEW_KEYS = Object.freeze(["base", "candidate", "specPath", "guardrailPaths", "evidencePaths", "priorCriticEvidencePath"]);

export const EVENT_KEYS = Object.freeze(["eventOutPath", "featureId"]);

// 17 (AGY greenfield): a bare SCF-REQUEST left the agent to read the validator to learn the closed request shape.
// The CLI error detail is cut to one line of 200 characters, so the full key list lives in --help and the detail points there.
export const SCF_REQUEST_SHAPE = "the request is a closed JSON file that does not match; session-critic-finalizer.mjs --help lists its exact keys";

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
  return `${head}${names.length > room ? `${names.slice(0, room - 3)}...` : names}${tail}\nor: ${SPLIT_NEXT_ROUND_REPAIR}; or, when at least one entry has a usable return, merge only those with critic-split-merge.mjs --partial and finalize with acceptPartial: true (the round is never a pass)`;
}

function splitOriginGate(query, context, deps, controlRoot) {
  let records = [];
  try { records = (deps.readSplitSourceReturnsFn ?? ((q) => readCriticSplitSourceReturns({ controlRoot, packetId: q.packetId })))(query) ?? []; } catch { records = []; }
  // CGR-09: a resumed child (same recorded child identity) that returned again is a resumption; only its latest return stands. Anything else stays a duplicate below.
  // C33-T29: the same shared rule as the merge script: a fresh Critic's later return also replaces earlier UNUSABLE returns of its entry (never a usable one).
  records = settleSplitReturns(records, context.split);
  // C75 P R-1: a declared retry (`attempt:N`) replaces its earlier attempt before the duplicate check below, the same order as the merge script (idempotent after the finalizer's own wrapping).
  records = supersedeEarlierAttempts(records).items;
  // C67 TF1C: acceptPartial with no usable return at all is no partial round (TF1: at least one usable child); it must not slip through the fallback below.
  if (records.length === 0 && context.acceptPartial === true) {
    fail("SCF-SPLIT-CHILD-MISSING", splitChildMissingMessage(context.split.entries.filter((entry) => !(context.poExceptionEntries ?? []).includes(entry.id)).map((entry) => entry.id)));
  }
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
  // C66 TF1 (1): a split round with at least one usable child return finalizes as a partly finalized round only when the caller states it in the context (`acceptPartial: true`, set by the
  // finalizer): every entry without a usable return is then handed back in `unreviewedEntries` (entry id and paths) for the finalizer to record, and the verdict must be the partial merge,
  // which is never a pass. Without the input a missing entry refuses exactly as before, so no round with an unreviewed entry can finalize without that record.
  const partial = context.acceptPartial === true;
  const missing = context.split.entries.filter((entry) => !byEntry.has(entry.id) && !excepted.includes(entry.id)).map((entry) => entry.id);
  if (missing.length > 0 && !partial) fail("SCF-SPLIT-CHILD-MISSING", splitChildMissingMessage(missing));
  const merged = mergeSplitVerdicts(context.split, [...byEntry].map(([entryId, verdict]) => ({ entryId, verdict })), excepted.length === 0 ? null : { entries: excepted }, partial ? { partial: true } : null);
  // C33-T29: an unusable child names the fresh-Critic route first (the CLI keeps only the first 200 characters of the first line); the library message follows in full.
  if (!merged.ok) fail("SCF-SPLIT-MERGE", typeof merged.entryId === "string" ? `${merged.code}; repair: ${splitFreshCriticRoute(merged.entryId)}; ${merged.message}` : `${merged.code}: ${merged.message}`);
  if (criticSplitDigest(merged.verdict) !== criticSplitDigest(context.verdict)) fail("SCF-SPLIT-MERGE-MISMATCH", `not the merge of the returned verdicts; repair: critic-split-merge.mjs --root <repo> --packet ${query.packetId}, never --child; finalize its output as is`);
  return Object.freeze({ independence: excepted.length === 0 ? "source-issued-origin" : "po-exception", origin: excepted.length === 0 ? "source" : "po-exception", nativeAttestation: false,
    ...(merged.unreviewed === undefined ? {} : { unreviewedEntries: Object.freeze(merged.unreviewed) }) });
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
  if (process.platform === "win32") {
    ensureAgentPipelineRoot(common);
    if (!existsSync(controlRoot)) {
      mkdirSync(controlRoot, { mode: 0o700 });
      hardenWindowsPrivateDirectory(controlRoot);
    } else {
      repairOwnedWindowsPrivateDirectory(controlRoot);
    }
  } else {
    mkdirSync(controlRoot, { recursive: true, mode: 0o700 });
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
  const backfill = preflight.coordinatorOnly.rangeGapBackfill !== null && preflight.coordinatorOnly.rangeGapBackfill !== undefined;
  if (feature || backfill) { if (options.genericBatchRef !== undefined) fail("SCF-GENERIC-BATCH-FEATURE"); return null; }
  const reference = options.genericBatchRef;
  if (!exact(reference, ["batchId", "registrationSha256", "memberSha256"])
    || !PACKET_ID.test(reference.batchId) || !SHA256.test(reference.registrationSha256) || !SHA256.test(reference.memberSha256)) fail("SCF-GENERIC-BATCH-REQUIRED");
  return { batchRef: { batchId: reference.batchId, registrationSha256: reference.registrationSha256 }, memberSha256: reference.memberSha256 };
}

export function genericCourseFor(reservation) {
  return { courseSourceSha256: reservation.sourceSha256, courseDecisionSha256: reservation.decisionSha256 };
}

// C30F-G4C: the same feature-id pattern as PACKAGE_FEATURE_ID in critic-dispatch-preflight.mjs (not exported there).
export const SUCCESSOR_FEATURE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u;

export function featureCourseInputFor(options,course,preflight,root) {
  const context=options.preflightInput.courseContext??{featureId:course.featureId,registrationCommit:preflight.candidate.commit,
    acceptedReference:null,criterionLocator:null,deltaRequestPath:null};
  return {repoRoot:root,featureId:context.featureId,baseCommit:course.courseBase??candidateFor(preflight).base,candidateCommit:preflight.candidate.commit,
    registrationCommit:context.registrationCommit,requestedMode:context.deltaRequestPath===null?"full":"delta",
    acceptedReference:context.acceptedReference,criterionLocator:context.criterionLocator,deltaRequestPath:context.deltaRequestPath,
    ...(Object.hasOwn(context,"successorOf")?{successorOf:context.successorOf}:{})};
}

export function featureReservationFor(options,preflight,root,controlRoot,packetId,preflightSha256) {
  if (preflight.coordinatorOnly?.rangeGapBackfill != null) return null;
  const course=preflight.coordinatorOnly.courseAdmission;
  const courseInput=featureCourseInputFor(options,course,preflight,root);
  return reserveFeatureCriticReviewUnitOwnership({repoRoot:root,controlRoot,packetId,preflightSha256,courseInput,
    sourceSha256:course.sourceSha256,decisionSha256:course.decisionSha256});
}

export function candidateFor(preflight) {
  if (preflight.base === undefined) fail("SCF-RANGE");
  return {
    base: preflight.base?.commit ?? preflight.base?.tree,
    commit: preflight.candidate.commit,
    tree: preflight.candidate.tree,
  };
}
