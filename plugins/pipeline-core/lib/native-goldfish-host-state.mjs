// SPDX-License-Identifier: SUL-1.0
import { nativeManagedDigest, nativeManagedFault, nativeManagedRepository, nativeManagedCurrentOwner, nativeManagedSourceRef, readNativeManagedSource, readNativeManagedInventory, nativeManagedRegistryPresent, nativeManagedAssociation } from './native-managed-authority-support.mjs';
import { createSessionAuthorityParticipantPorts } from './session-authority-observers.mjs';
import { setAdmissionDeadline, clearAdmissionDeadline } from './admission-deadline.mjs';
import { admissionProgress } from './admission-progress.mjs';
import { initializeSessionAuthorityRegistry, migrateSourceUpdatedSessionAuthorityRegistry, withSessionAuthorityBoundary, withSessionAuthorityReadScope, readSessionAuthorityGeneration, reserveSessionAuthorityMember, advanceSessionAuthorityMember, refreshSourceOwnedDispatchAuthorityMember, releaseSessionAuthorityMember, recoverSessionAuthorityMember, inspectSourceOwnedSessionAuthorityProducerRecord, inspectSourceOwnedSessionAuthorityMemberRecord, inspectSourceOwnedSessionAuthorityMemberRecords, inspectSourceOwnedNativeDispatchPendingRecord, inspectSessionAuthorityLock, healSessionAuthorityDrift } from './session-authority-registry.mjs';
import { planSettledPending } from './settled-pending-plan.mjs';
import { inspectSignedDescriptorCustodyRepository } from './worktree-lifecycle.mjs';
import { inspectNativeGoldfishAuthorityTerminal } from './native-goldfish-host-finalizer.mjs';
/** Private runner-hook correlation state for native Goldfish host commits. */
import { createHash } from "node:crypto";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { constants } from "node:fs";
import { closeSync, fstatSync, fsyncSync, linkSync, lstatSync, mkdirSync,
  openSync, readFileSync, readdirSync, realpathSync, renameSync, unlinkSync, writeSync } from "node:fs";
import { dirname, join, resolve, relative, isAbsolute } from "node:path";
import { createAgyFamilyDispatchAuthorityProducerPort, readAgyIntegratedItemDelivery } from "./agy-session-dispatch.mjs";
import { readAgyAuthorityInventory } from "./agy-host-observed-store.mjs";
import { observeGovernanceScope } from "./governance-scope.mjs";
import { resolveProjectAuthorityPaths } from "./project-authority.mjs";
import { parseStrictJson } from "./governance-event.mjs";
import { captureAgyHostCommitBaseline, captureSourceOwnedNativeHostCommitBaseline, NATIVE_CONCURRENT_HOST_COMMIT_BASELINE_SCHEMA, agyHostGitEnvironment } from "./agy-host-commit-admission.mjs";
import { resolveGitCommonDir } from "./po-key-directory.mjs";
import { observeCurrentPlanApprovalForCalibration } from "./pipeline-state-plan-approval-core.mjs";
import { resolveV3DutyRoute } from "./critic-route-v3.mjs";
import { createModelFamilyRuntimeHost } from "./model-family-runtime-host.mjs";
import { parseAcceptedCriticCriterion } from "./critic-accepted-contract.mjs";
import { isMaintenanceDelivery, itemDeliveryBindingKey, parseNativeGoldfishBriefing, validateItemDeliveryBriefing } from "./native-goldfish-host-return.mjs";
import { describeMaintenanceCheck, maintenanceAcknowledgementRepair, maintenanceCheckSha256, maintenanceCheckSpelling, maintenanceRedProof, maintenanceScopeRefusal, planApprovalCommit, readMaintenanceRedObservation } from "./maintenance-delivery.mjs";
import { parseDispatchSlice } from "./dispatch-policy.mjs";
import { readConsumerVerifyConfiguration } from "./consumer-verify.mjs";
import { sliceQueueLocation, readSliceQueueSource, readBoundedFile, writeWorkingQueue, restoreWorkingQueue, takeHandoverQueue } from "./slice-queue-location.mjs";
import { ITEM_QUEUE_SCHEMA, SLICE_QUEUE_MAX_BYTES, CANCEL_CLASSES, CANCEL_CLASS_HELP, checkCancelClass, validateSliceQueue, normalizeScope, scopesOverlap, DEFAULT_CRITICAL_PATH_PATTERNS } from "./slice-queue.mjs";
import { isSafeTaskId } from "./dispatch-record.mjs";
import { readNativeGoldfishStopOutcome } from "./native-goldfish-stop-outcome.mjs";
import { fileURLToPath } from "node:url";
/** ADR-0097: what an item delivery is bound to -- its criterion locator, or its maintenance binding with the identity of the one red check (two maintenance deliveries of different checks never compare equal). Every comparator reads it through here. */
const deliveryBinding=delivery=>isMaintenanceDelivery(delivery)?{maintenance:delivery.maintenance,checkSha256:maintenanceCheckSha256(delivery.checks?.[0])}:delivery?.criterionLocator;

// Repairs name the absolute script, so a plain terminal can run them as printed (Critic F9).
const SLICE_QUEUE_SCRIPT = fileURLToPath(new URL("../scripts/slice-queue.mjs", import.meta.url));
const ROUTINE_REPAIR_SCRIPT = fileURLToPath(new URL("../scripts/routine-repair.mjs", import.meta.url));
const MAINTENANCE_RED_CHECK_SCRIPT = fileURLToPath(new URL("../scripts/maintenance-red-check.mjs", import.meta.url));
const CODEX_PREPARE_SCRIPT = fileURLToPath(new URL("../scripts/codex-native-dispatch-prepare.mjs", import.meta.url));
/** A cancel names a slice the queue has no row for while a native dispatch state still names it (the queue file was restored or replaced
 * after the dispatch started): a cancel cannot release that reservation, so the refusal names the repair that can. */
function orphanReservationRepair(sliceId) {
  return `a native dispatch state still names slice ${sliceId} although the queue has no row for it (the queue file was restored or replaced after the dispatch started), so a plain cancel has nothing to change. If its Goldfish no longer runs: node ${SLICE_QUEUE_SCRIPT} cancel ${sliceId} --started --reason "<why>" ${cancelClassArg()} (${cancelClassTeaching()}). With --started you assert that no Goldfish runs for it; the missing queue row is then re-created as cancelled from the dispatch state, its reservation stops blocking and its write scope is no longer protected`;
}
// D75: every cancel names why the slice ends. The argument and the one-line teaching of each class are shared by all cancel repairs.
// Lazy on purpose: slice-queue.mjs and this module import each other, so the vocabulary is read at call time, never at load time.
const cancelClassArg = () => `--class <${CANCEL_CLASSES.join('|')}>`;
const cancelClassTeaching = () => `Pick the class that says why it ends: ${CANCEL_CLASSES.map(name => `${name} = ${CANCEL_CLASS_HELP[name]}`).join('; ')}`;

export const NATIVE_GOLDFISH_HOST_STATE_SCHEMA = "pipeline.native-goldfish-host-state.v1";
export const NATIVE_GOLDFISH_ITEM_HOST_STATE_SCHEMA = "pipeline.native-goldfish-host-state.v2";
export const NATIVE_GOLDFISH_CONFIGURED_HOST_STATE_SCHEMA="pipeline.native-goldfish-host-state.v3";
const nativeStateSchema = value => [NATIVE_GOLDFISH_HOST_STATE_SCHEMA, NATIVE_GOLDFISH_ITEM_HOST_STATE_SCHEMA,NATIVE_GOLDFISH_CONFIGURED_HOST_STATE_SCHEMA].includes(value);
export const NATIVE_GOLDFISH_CODEX_START_BINDING_TTL_MS = 120_000;
// G20-63: a Codex dispatch prepared by scripts/codex-native-dispatch-prepare.mjs (its tool_use_id is the prepared-dispatch token) waits for
// the Elephant to re-emit the whole briefing in spawn_agent, which takes a model turn, not a hook round trip: its bind window is longer.
// The state of a hook-admitted PreToolUse keeps the window above.
export const NATIVE_GOLDFISH_CODEX_PREPARED_START_BINDING_TTL_MS = 300_000;
const PREPARED_CODEX_TOKEN = /^prepared-codex-[a-f0-9]{64}$/u;
const codexBindWindowMs = (toolUseId) => (PREPARED_CODEX_TOKEN.test(toolUseId ?? "") ? NATIVE_GOLDFISH_CODEX_PREPARED_START_BINDING_TTL_MS : NATIVE_GOLDFISH_CODEX_START_BINDING_TTL_MS);
const RUNNERS = new Set(["claude", "codex"]);
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
const SHA = /^[a-f0-9]{64}$/u;
const OID = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/u;
const MAX_BYTES = 128 * 1024;
const SUBDIRS = ["agent-pipeline", "run", "native-goldfish-host-commit"];

function fail(code) { return { ok: false, code }; }
// Names each held dependency with the cause that actually holds it (Critic F1): only a deliverable,
// non-cancelled slice can be released by a "Dispatch: <slice> (goldfish)" commit.
export function heldDependencyRepair() {
  return `a never-started dependency is released with: node ${SLICE_QUEUE_SCRIPT} cancel <slice id> --reason "<why>" ${cancelClassArg()}. ${cancelClassTeaching()}. A started one needs its "Dispatch: <slice id> (goldfish)" commit; when its Goldfish no longer runs and the work landed another way, add --started and use --class integrated-elsewhere`;
}
// PO 2026-10-30 (D203): when the registry cannot be read (a producer refuses its reconcile), the refusal names the whole
// repair route itself: inspect, then the routine heal, and when heal did not clear it and no Goldfish runs, move-aside.
/**
 * C27 (Claude greenfield 2026-11-09: five parallel launches, read as "dependency held" and answered with serial work): a registry lock a sibling launch still held when the admission's wait ran out says nothing about the dependency.
 * It gets its own code and the one repair that applies. Every other unreadable registry keeps the dependency code and the full repair route.
 */
export function integrationReadinessRefusal(readiness) {
  // C29 K-37 follow-up: the readiness read compares an integrated dependency's check sources in the working tree with the commit. A change there
  // (an in-flight edit, or a weakened checker) is no registry fault, so it never gets the inspect/heal/move-aside route.
  if (readiness.reason === "item-check-source-not-candidate") return { ...fail("NGHS-ITEM-INTEGRATION-CHECKER-CHANGED"),
    reason: "integration readiness refused: a check source of an integrated dependency differs between the working tree and the commit",
    repair: "a dependency's check file was edited and not committed (git status names it). Wait for the dispatch that edits it to land its host commit, or commit or restore that change, then dispatch this one again; the session registry needs no repair" };
  if (readiness.code !== "SDC-LOCK-HELD") return {...fail('NGHS-ITEM-INTEGRATION-DEPENDENCY-HELD'),reason:`integration readiness ${readiness.status} (${readiness.code}): ${String(readiness.reason??'').slice(0,120)}`,repair:readinessUnavailableRepair()};
  return { ...fail("NGHS-ITEM-INTEGRATION-LOCK-HELD"), reason: `integration readiness not observed (${readiness.code}): the session registry lock was held by another launch`,
    repair: "another launch held the session registry lock until this admission's wait ran out; the dependency itself was not judged. Send this dispatch again, alone, with one Agent call per message; nothing else needs repair" };
}
export function readinessUnavailableRepair() {
  const routine = fileURLToPath(new URL("../scripts/routine-repair.mjs", import.meta.url));
  return `the session-authority registry could not be read; run node ${REPAIR_SCRIPT} inspect --root <root> to see which producer refuses, then node ${routine} run heal --root <root> --reason "<why>" and inspect again. If a producer is still reconcile-refused and no Goldfish runs, run node ${REPAIR_SCRIPT} move-aside --no-goldfish-running --root <root> --reason "<why>" (the registry is retained aside, nothing is deleted, and the next dispatch initializes it fresh), then dispatch again`;
}
// PF-85 1a: a package may name the stopped slice it continues. Only a slice cancelled for a budget stop or a
// wrong premise can be continued; anything else is refused before the queue is written.
export function continuationPredecessorRefusal(continuationOf, sliceId, slices) {
  const predecessor = continuationOf === sliceId ? undefined : (slices ?? []).find(row => row.id === continuationOf);
  const cancelClass = predecessor?.cancelClass ?? predecessor?.cancelled?.class;
  if (predecessor && predecessor.state === 'cancelled' && (cancelClass === 'budget' || cancelClass === 'wrong-premise')) return null;
  const reason = continuationOf === sliceId ? `${continuationOf} cannot continue itself`
    : !predecessor ? `${continuationOf} is absent from the slice queue`
    : predecessor.state !== 'cancelled' ? `${continuationOf} is still ${predecessor.state}, not cancelled`
    : `${continuationOf} was cancelled with class ${cancelClass}, not budget or wrong-premise`;
  return { status: 'refused', code: 'NGHS-ITEM-CONTINUATION-PREDECESSOR-INVALID', reason: `${reason}; the queue was not written`,
    repair: `cancel the predecessor first: node ${SLICE_QUEUE_SCRIPT} cancel <slice id> --class budget (or --class wrong-premise), then regenerate the binding naming it as continuationOf` };
}
export function heldDependencyReason(held, slices) {
  const why = id => {
    const row = slices.find(entry => entry.id === id);
    if (!row) return `${id} (not in the queue)`;
    if (row.state === "cancelled") return `${id} (cancelled; a dependency on a cancelled slice keeps holding)`;
    if (row.tier === "critic") return `${id} (critic slice)`;
    if (!/^[0-9a-f]{40}$/u.test(row.delivery?.baseCommit ?? "")) return `${id} (no delivery base; not deliverable by commit evidence)`;
    if (row.state !== "ready") return `${id} (state ${row.state})`;
    return `${id} (no "Dispatch: ${id} (goldfish)" commit after its base touches its write scope)`;
  };
  return `held on ${held.slice(0, 3).map(why).join("; ")}${held.length > 3 ? `; and ${held.length - 3} more` : ""}`;
}
// PF-42: a refusal names the exact line shape the briefing needs, so the caller does not have to guess it.
function itemNotReadyReason(named, item) {
  if (named.sliceId === null) return "the briefing names no single slice: field 6 (dispatch metadata) needs exactly one line `- Slice: <slice id>` and one line `- Write scope: <path>, <path>` matching the queue row";
  if (!item) return `slice ${named.sliceId} is not in the governed queue; name an existing queue row in the \`- Slice: <slice id>\` line`;
  return `slice ${item.id} is in state ${item.state}, not ready`;
}
function digest(value) { return createHash("sha256").update(value).digest("hex"); }
function exact(value, keys) { return value !== null && typeof value === "object" && !Array.isArray(value)
  && Object.keys(value).sort().join(",") === [...keys].sort().join(","); }
function safeRunner(value) { return RUNNERS.has(value); }
function safeCorrelation(value) { return typeof value === "string" && value.length > 0 && value.length <= 512; }
function key(kind, runner, value) { return `${kind}-${runner}-${digest(value)}.json`; }

function privateDirectory(commonDir, create, subdirs = SUBDIRS) {
  if (typeof commonDir !== "string" || !isAbsolute(commonDir)) throw new Error("NGHS-ROOT");
  let path = resolve(commonDir);
  const root = lstatSync(path);
  if (!root.isDirectory() || root.isSymbolicLink() || realpathSync(path) !== path) throw new Error("NGHS-ROOT");
  for (const component of subdirs) {
    path = join(path, component);
    if (create) {
      try { mkdirSync(path, { mode: 0o700 }); }
      catch (error) { if (error?.code !== "EEXIST") throw error; }
    }
    const entry = lstatSync(path);
    if (!entry.isDirectory() || entry.isSymbolicLink() || realpathSync(path) !== path) throw new Error("NGHS-DIRECTORY");
  }
  return path;
}

function writeExclusive(commonDir, name, value, subdirs = SUBDIRS) {
  const path = privateDirectory(commonDir, true, subdirs);
  const bytes = Buffer.from(`${JSON.stringify(value, null, 2)}\n`, "utf8");
  if (bytes.length > MAX_BYTES) throw new Error("NGHS-SIZE");
  const temp = `.${name}.${randomBytes(16).toString("hex")}.tmp`;
  let tempFd; let targetFd;
  try {
    tempFd = openSync(join(path, temp), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL
      | (constants.O_NOFOLLOW ?? 0), 0o600);
    let offset = 0;
    while (offset < bytes.length) {
      const written = writeSync(tempFd, bytes, offset, bytes.length - offset, offset);
      if (!Number.isSafeInteger(written) || written <= 0) throw new Error("NGHS-WRITE");
      offset += written;
    }
    fsyncSync(tempFd);
    const source = fstatSync(tempFd);
    linkSync(join(path, temp), join(path, name));
    targetFd = openSync(join(path, name), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const published = fstatSync(targetFd);
    if (source.dev !== published.dev || source.ino !== published.ino || published.size !== bytes.length) throw new Error("NGHS-PUBLISH");
    const readback = readFileSync(targetFd);
    const after = fstatSync(targetFd);
    const target = lstatSync(join(path, name));
    if (after.dev !== published.dev || after.ino !== published.ino || after.size !== published.size
      || after.mtimeMs !== published.mtimeMs || target.isSymbolicLink()
      || target.dev !== published.dev || target.ino !== published.ino || !readback.equals(bytes)) throw new Error("NGHS-READBACK");
    return { ok: true, code: "NGHS-STORED", sha256: digest(bytes), path: join(...subdirs, name) };
  } finally {
    if (tempFd !== undefined) closeSync(tempFd);
    if (targetFd !== undefined) closeSync(targetFd);
    try { unlinkSync(join(path, temp)); } catch {}
  }
}

function readPrivate(commonDir, name, subdirs = SUBDIRS) {
  const path = privateDirectory(commonDir, false, subdirs);
  const target = join(path, name);
  const before = lstatSync(target);
  if (!before.isFile() || before.isSymbolicLink() || before.size < 1 || before.size > MAX_BYTES) throw new Error("NGHS-TARGET");
  const fd = openSync(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = fstatSync(fd);
    if (opened.dev !== before.dev || opened.ino !== before.ino || opened.size !== before.size) throw new Error("NGHS-RACE");
    const bytes = readFileSync(fd);
    const after = fstatSync(fd);
    if (after.dev !== opened.dev || after.ino !== opened.ino || after.size !== opened.size
      || after.mtimeMs !== opened.mtimeMs || after.ctimeMs !== opened.ctimeMs || bytes.length !== opened.size) throw new Error("NGHS-RACE");
    const value = parseStrictJson(bytes);
    return { value, bytes, sha256: digest(bytes) };
  } finally { closeSync(fd); }
}

function git(root, args) {
  const run = spawnSync("git", ["-C", root, ...args], {
    encoding: "utf8", shell: false, timeout: 10_000, maxBuffer: 1024 * 1024,
    env: agyHostGitEnvironment(),
  });
  return run.error || run.status !== 0 ? null : run.stdout.trim();
}

function toolFields(runner, input) {
  const tool = input?.tool_input ?? {};
  if (runner === "claude") {
    if (!["Agent", "Task"].includes(input?.tool_name)) return null;
    const role = tool.subagent_type ?? tool.subagentType ?? "";
    const prompt = tool.prompt;
    return { correlation: input.tool_use_id, sessionId: input.session_id, role, prompt,
      runInBackground: tool.run_in_background };
  }
  if (input?.tool_name !== "spawn_agent") return null;
  const role = tool.agent_type ?? tool.agentType ?? "default";
  const prompt = tool.message ?? tool.prompt;
  return { correlation: input.tool_use_id, sessionId: input.session_id, role, prompt };
}

/** Capture a closed pre-launch binding; unmarked dispatches are intentionally untouched. */
export const NATIVE_GOLDFISH_SUBAGENT_STOP_COMPLETION_ROUTE = "subagent-stop";
// `subagentStopCompletionRegistered` is the caller's explicit fact that the Claude `SubagentStop` completion route is
// registered in the running plugin's hooks. Only the strict boolean `true` is that fact: absent, `false` and every
// non-boolean value leave an explicit background launch refused exactly as before.
/** PF-55: a preparation that refuses after it wrote the queue row restores the queue as it was. */
export function prepareNativeGoldfishHostState(args = {}, dependencies = {}) {
  const written = [];
  // The process-wide deadline covers the WHOLE preparation, not only the registry publish: the queue and integration reads, the git
  // reads and the baseline capture before it ran unbounded in a measured Windows run. It only runs with the real clock (a test that
  // injects `now` keeps its own checkpoint semantics) and is cleared on every exit, so a later call in the same process is never
  // judged by an old admission's budget. An overrun before the publish becomes the same typed refusal as one inside it, and the
  // queue row it wrote is restored below like for any other refusal.
  const deadline = args?.admissionDeadline;
  const realClockDeadline = deadline && typeof deadline === "object" && typeof deadline.now !== "function";
  const windows = realClockDeadline ? admissionDeadlineWindows(deadline) : null;
  let result;
  try {
    if (realClockDeadline) setAdmissionDeadline(windows.preparation);
    result = prepareNativeGoldfishHostStateOnce(args, dependencies, written);
  } catch (error) {
    if (error?.code !== "GUARD-DISPATCH-SLOW") throw error;
    result = { ok: false, code: error.code, reason: error.reason ?? error.message ?? null, ...(typeof error.repair === "string" ? { repair: error.repair } : {}) };
  } finally { if (realClockDeadline) clearAdmissionDeadline(); }
  if (result?.ok !== true) {
    const retained = restoreWrittenQueueRows(written, windows, dependencies.rollbackGovernedItemQueueFn ?? rollbackGovernedItemQueue);
    if (retained > 0 && result && typeof result === "object") result = { ...result, reason: `${result.reason ?? result.code ?? "the admission was refused"}; ${QUEUE_ROW_RETAINED_NOTICE}` };
  }
  return result;
}
// The rollback of a refused admission enters the registry boundary like any other writer, which on a slow host is a whole registry cycle. The
// preparation therefore stops EARLIER than the hook's budget, and the rollback runs under the full budget as a second, later deadline. A
// measured Windows run (2026-11-05) let the preparation overrun, cleared the deadline in the `finally` above and then ran the rollback
// without any: a full cycle of about a hundred native process starts, and the host ended the hook before it could print the refusal.
const ROLLBACK_RESERVE_MS = 50_000;
/** The preparation window (the budget less the rollback reserve) and the rollback window (the whole budget), both from the same start. */
export function admissionDeadlineWindows({ startMs, budgetMs } = {}) {
  const reserve = Number.isFinite(budgetMs) && budgetMs > 2 * ROLLBACK_RESERVE_MS ? ROLLBACK_RESERVE_MS : 0;
  return { preparation: { startMs, budgetMs: budgetMs - reserve }, rollback: { startMs, budgetMs } };
}
const QUEUE_ROW_RETAINED_NOTICE = "the queue row it wrote could not be restored and stays; cancel the slice (slice-queue.mjs cancel), or run the routine heal, to release it";
/** Restores every queue row a refused admission wrote, newest first, under the rollback window; returns how many rows stay unrestored. */
export function restoreWrittenQueueRows(written, windows, rollbackFn) {
  if (written.length === 0) return 0;
  let retained = 0;
  try {
    if (windows) setAdmissionDeadline(windows.rollback);
    for (const row of written.reverse()) {
      const outcome = rollbackFn(row, windows?.rollback ?? null);
      // C19J-W242: every outcome that leaves the row behind is counted and named, not only the one that ran out of time (a lock that stayed held for the
      // whole window, a row somebody changed since, a queue that no longer validates without it).
      if (outcome?.status === "refused" || outcome?.code === "SQ-ROLLBACK-CHANGED" || outcome?.code === "SQ-ROLLBACK-INVALID") retained += 1;
    }
  } finally { if (windows) clearAdmissionDeadline(); }
  return retained;
}
function prepareNativeGoldfishHostStateOnce({ root, runner, input, subagentStopCompletionRegistered, admissionDeadline = null } = {}, dependencies = {}, written = []) {
  if (!safeRunner(runner)) return fail("NGHS-RUNNER");
  const fields = toolFields(runner, input);
  if (!fields || !safeCorrelation(fields.correlation) || !ID.test(fields.sessionId ?? "")) return { ok: true, code: "NGHS-NOT-APPLICABLE" };
  const hostMarkers = ["<!-- pipeline-native-goldfish-host-commit:v1", "<!-- pipeline-native-goldfish-host-commit:v2", "<!-- pipeline-native-goldfish-host-commit:v3"];
  if (typeof fields.prompt !== "string" || !hostMarkers.some((marker) => fields.prompt.includes(marker))) return { ok: true, code: "NGHS-NOT-APPLICABLE" };
  const parsed = parseNativeGoldfishBriefing(fields.prompt);
  if (!parsed.ok) return fail(parsed.code);
  // Phase marks of the whole preparation (each reaches the opt-in authority trace file at once and judges the budget): a measured
  // Windows run spent its whole hook timeout before the first mark that used to exist.
  const checkpoint = createAdmissionCheckpoint(admissionDeadline);
  checkpoint("prepare-start");
  // A background launch is admitted only when the caller states the SubagentStop completion route is registered, so a
  // pending state is never written for a dispatch nothing would complete. D19 (PF-26): the Claude host launches every
  // Agent-tool subagent asynchronously and its tool input may carry NO run_in_background key, so an ABSENT key takes the
  // same SubagentStop route as an explicit true. An explicit false keeps the foreground (PostToolUse) route; any other
  // value (null, a string, a number) and an unregistered or unreadable route keep the NGHS-CLAUDE-FOREGROUND-REQUIRED refusal.
  // SubagentStop also fires for a child that happened to run in the foreground, and a subagent-stop state answers a
  // non-async PostToolUse silently (NGHF-SUBAGENT-STOP-ROUTE-ONLY), so such a child is still committed exactly once.
  const backgroundCapable = fields.runInBackground === true || fields.runInBackground === undefined;
  const backgroundCompletion = runner === "claude" && backgroundCapable && subagentStopCompletionRegistered === true;
  if (runner === "claude" && fields.runInBackground !== false && !backgroundCompletion) return fail("NGHS-CLAUDE-FOREGROUND-REQUIRED");
  const binding = parsed.binding;
  checkpoint("queue-resolve");
  const deliveryQueue = binding.itemDelivery
    ? prepareGovernedItemQueue({root:root??input.cwd??process.cwd(),itemDelivery:binding.itemDelivery,
      candidate:{commit:binding.candidateCommit,tree:binding.candidateTree},writeScope:binding.allowedPaths,admissionDeadline,publishRetry:dependencies.publishRetry})
    : resolveGovernedItemQueue({ root: root ?? input.cwd ?? process.cwd() });
  if (deliveryQueue.written) written.push(deliveryQueue.written);
  if (deliveryQueue.status === "refused") return { ...fail(deliveryQueue.code), ...(deliveryQueue.reason ? { reason: deliveryQueue.reason } : {}), ...(deliveryQueue.repair ? { repair: deliveryQueue.repair } : {}) };
  let delivery;
  if (deliveryQueue.status === "required") {
    const named = parseDispatchSlice(fields.prompt);
    const item = deliveryQueue.normalized.slices.find(row => row.id === named.sliceId);
    if (!item || item.state !== "ready") return { ...fail("NGHS-ITEM-NOT-READY"), reason: itemNotReadyReason(named, item) };
    if((item.delivery.criterionLocator||isMaintenanceDelivery(item.delivery))&&!binding.itemDelivery)return fail("NGHS-ITEM-ORIGINAL-BRIEFING-REQUIRED");
    if(item.dependsOn.length>0){checkpoint("integration-readiness");const readiness=observeGovernedItemIntegrationReadiness({root:root??input.cwd??process.cwd(),admissionDeadline,publishRetry:dependencies.publishRetry});
      if(readiness.status!=='observed')return integrationReadinessRefusal(readiness);
      const held=item.dependsOn.filter(id=>!readiness.integrated.includes(id));
      if(held.length>0)return {...fail('NGHS-ITEM-INTEGRATION-DEPENDENCY-HELD'),reason:heldDependencyReason(held,deliveryQueue.normalized.slices),repair:heldDependencyRepair()};}
    if (item.delivery.baseCommit !== binding.candidateCommit) return fail("NGHS-ITEM-BASE-MISMATCH");
    // Native adapters currently carry literal file paths. A glob/prefix queue
    // requires a separately admitted concrete path amendment; do not guess it.
    if (!binding.allowedPaths.every(path => item.writeScope.includes(path))) return fail("NGHS-ITEM-SCOPE-UNBOUND");
    delivery = { itemId: item.delivery.itemId, sliceId: item.id,
      queuePath: deliveryQueue.path, queueSha256: deliveryQueue.sha256, writeScope:[...item.writeScope] };
  }
  if (binding.runner !== runner) return fail("NGHS-RUNNER-MISMATCH");
  const role = fields.role.startsWith("pipeline-core:") ? fields.role : `pipeline-core:${fields.role}`;
  const nativeTypeMatches = binding.adapterVersion === 2 && runner === "codex"
    ? fields.role === binding.nativeAgentType : role === binding.role;
  if (!nativeTypeMatches) return fail("NGHS-ROLE-MISMATCH");
  checkpoint("candidate-git");
  const physicalRoot = realpathSync(resolve(root ?? input.cwd ?? process.cwd()));
  const readGit = dependencies.git ?? git;
  const head = readGit(physicalRoot, ["rev-parse", "--verify", "HEAD^{commit}"]);
  const tree = readGit(physicalRoot, ["rev-parse", "--verify", "HEAD^{tree}"]);
  if (head !== binding.candidateCommit || tree !== binding.candidateTree) {
    // Candidate 23 (PO tile 2026-11-09): the same rule the queue admission applies above. An item briefing stays valid while the checkout only
    // advanced through commits outside its paths; the host commit already lands on such an advance. Any other drift, and a briefing without an item, stays refused.
    const advancedDisjointly = head !== binding.candidateCommit && Boolean(binding.itemDelivery)
      && candidateAdvancedDisjointly(physicalRoot, { commit: binding.candidateCommit }, { candidate: { commit: head } },
        [...binding.allowedPaths, ...binding.itemDelivery.checks.flatMap(check => [check.path, ...check.dependencies])]);
    if (!advancedDisjointly) return fail("NGHS-CANDIDATE-MISMATCH");
  }
  const resultPath = `scratch/.native-host-return-${binding.dispatchId}.json`;
  checkpoint("agy-baseline");
  const captured =(dependencies.captureBaseline ?? captureAgyHostCommitBaseline)({ root: physicalRoot,
    candidateCommit: head, resultPath });
  if (!captured?.ok && !binding.itemDelivery) return fail(captured?.code ?? "NGHS-BASELINE");
  const commonDir = (dependencies.resolveCommonDir ?? resolveGitCommonDir)(physicalRoot);
  if (typeof commonDir !== "string") return fail("NGHS-COMMON-DIR");
  if (runner === "codex") {
    // G20-63 (idempotent admission): the Codex prepare command and a later PreToolUse admission of the same briefing (should a future Codex
    // fire that hook) carry different tool_use_ids and would publish two unclaimed pending states, which SubagentStart then refuses as
    // ambiguous. An unclaimed state of this session with the identical binding is reused; its queue row is already the same row.
    const prior = findUnclaimedCodexPending({ commonDir, sessionId: fields.sessionId, dispatchId: binding.dispatchId, binding });
    // A state whose bind window has passed can no longer be bound by a start: it is not reused, the normal admission below decides
    // (its reservation of the slice, if still held, is refused there with the existing repair).
    if (prior.ok && (dependencies.nowEpochMs ?? Date.now)() - prior.createdAtMs <= codexBindWindowMs(prior.toolUseId)) {
      return { ok: true, code: "NGHS-ALREADY-PREPARED", sha256: prior.sha256, runner, dispatchId: binding.dispatchId };
    }
  }
  const state = {
    schema: delivery ? NATIVE_GOLDFISH_ITEM_HOST_STATE_SCHEMA : NATIVE_GOLDFISH_HOST_STATE_SCHEMA, runner, sessionId: fields.sessionId,
    toolUseId: fields.correlation, agentId: null, role: binding.role,
    binding, root: physicalRoot, commonDir, resultPath, baseline: captured?.baseline ?? null,
    createdAtMs: (dependencies.nowEpochMs ?? Date.now)(),
    ...(delivery ? { delivery } : {}),
    ...(backgroundCompletion ? { completionRoute: NATIVE_GOLDFISH_SUBAGENT_STOP_COMPLETION_ROUTE } : {}),
  };
  let stored;
  checkpoint("publish-start");
  try {
    // E4: a sibling launch in the same reply holds the registry lock for a whole cycle; one bounded 1.5 s wait refused both.
    // The publish is retried while the lock is held and nothing has been written yet, within the admission deadline.
    stored = retryPublishWhileLockHeld(entered => publishNativeAuthorityState(commonDir, key("pending", runner, `${fields.sessionId}\0${fields.correlation}`), state, admissionDeadline, entered, deliveryQueue.normalized?.slices), admissionDeadline, dependencies.publishRetry);
  }
  catch(error) { const repair=lockHeldStartRepair(error,physicalRoot)??(typeof error.repair==='string'?error.repair:null); return {ok:false,code:error.code??"NGHS-ADMISSION-UNAVAILABLE",reason:error.reason??error.message??null,...(repair?{repair}:{})}; }
  return stored.ok ? { ...stored, runner, dispatchId: binding.dispatchId } : stored;
}

// Preparation-failure sidecar (PF-26B). A marked dispatch whose preparation failed but which still continued leaves NO
// pending state, so its PostToolUse could only say "no pending state". The guard records the typed preparation code here,
// keyed by runner, session and tool_use_id, in a directory SIBLING to native-goldfish-host-commit (so the authority
// inventory of that directory never sees it); the PostToolUse hook names the code. Best effort and diagnostic only: it
// confers no authority, a failed write never changes the dispatch outcome, and the first record for a launch wins.
export const NATIVE_GOLDFISH_PREPARE_FAILURE_SCHEMA = "pipeline.native-goldfish-host-prepare-failure.v1";
const PREPARE_FAILURE_SUBDIRS = ["agent-pipeline", "run", "native-goldfish-host-prepare-failure"];
const PREPARE_FAILURE_CODE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/u;
export function recordNativeGoldfishPrepareFailure({ root, runner, input, code } = {}, dependencies = {}) {
  try {
    if (!safeRunner(runner) || typeof code !== "string" || !PREPARE_FAILURE_CODE.test(code)) return fail("NGHS-PREPARE-FAILURE-INPUT");
    const fields = toolFields(runner, input);
    if (!fields || !safeCorrelation(fields.correlation) || !ID.test(fields.sessionId ?? "")) return fail("NGHS-PREPARE-FAILURE-INPUT");
    const physicalRoot = realpathSync(resolve(root ?? input.cwd ?? process.cwd()));
    const commonDir = (dependencies.resolveCommonDir ?? resolveGitCommonDir)(physicalRoot);
    if (typeof commonDir !== "string") return fail("NGHS-COMMON-DIR");
    return writeExclusive(commonDir, key("prepare-failure", runner, `${fields.sessionId}\0${fields.correlation}`), {
      schema: NATIVE_GOLDFISH_PREPARE_FAILURE_SCHEMA, runner, sessionId: fields.sessionId, toolUseId: fields.correlation, code,
    }, PREPARE_FAILURE_SUBDIRS);
  } catch { return fail("NGHS-PREPARE-FAILURE-WRITE"); }
}
/** The recorded preparation code of one launch, or null when none was recorded or the record is not exactly this launch's. */
export function readNativeGoldfishPrepareFailure({ commonDir, runner, sessionId, correlationId } = {}) {
  try {
    if (!safeRunner(runner) || !ID.test(sessionId ?? "") || !safeCorrelation(correlationId)) return null;
    const { value } = readPrivate(commonDir, key("prepare-failure", runner, `${sessionId}\0${correlationId}`), PREPARE_FAILURE_SUBDIRS);
    return exact(value, ["schema", "runner", "sessionId", "toolUseId", "code"]) && value.schema === NATIVE_GOLDFISH_PREPARE_FAILURE_SCHEMA
      && value.runner === runner && value.sessionId === sessionId && value.toolUseId === correlationId
      && typeof value.code === "string" && PREPARE_FAILURE_CODE.test(value.code) ? value.code : null;
  } catch { return null; }
}

/** The pending files a started Codex agent of this session has already claimed (their write-once agent associations). */
function claimedCodexPendingFiles(commonDir, dir, sessionId) {
  const claimed = new Set();
  for (const filename of readdirSync(dir)) {
    if (!filename.startsWith("agent-codex-") || !filename.endsWith(".json")) continue;
    try {
      const { value } = readPrivate(commonDir, filename);
      if (exact(value, ["schema", "runner", "sessionId", "agentId", "pendingFile", "pendingSha256", "agentType", "createdAtMs"])
        && value.schema === "pipeline.native-goldfish-host-agent-binding.v1"
        && value.runner === "codex" && value.sessionId === sessionId
        && ID.test(value.agentId ?? "") && SHA.test(value.pendingSha256 ?? "")
        && typeof value.pendingFile === "string" && value.pendingFile.startsWith("pending-codex-")
        && value.pendingFile.endsWith(".json")) claimed.add(value.pendingFile);
    } catch { /* unreadable private association cannot claim a pending dispatch */ }
  }
  return claimed;
}

/**
 * G20-63: the pending Codex state of this session and dispatch that no started agent has claimed yet, or null-like `{ok:false}`.
 * `binding` (optional) must equal the stored binding byte for byte, so a changed briefing of the same dispatch id is not "the same".
 * Used by the Codex prepare command's readback and by the idempotent preparation below; it only reads private files.
 */
export function findUnclaimedCodexPending({ commonDir, sessionId, dispatchId, binding } = {}) {
  try {
    if (!ID.test(sessionId ?? "") || !ID.test(dispatchId ?? "")) return fail("NGHS-CODEX-PENDING-INPUT");
    const dir = privateDirectory(commonDir, false);
    const claimed = claimedCodexPendingFiles(commonDir, dir, sessionId);
    const found = [];
    for (const filename of readdirSync(dir)) {
      if (!filename.startsWith("pending-codex-") || !filename.endsWith(".json") || claimed.has(filename)) continue;
      try {
        const { value, sha256 } = readPrivate(commonDir, filename);
        if (nativeStateSchema(value.schema) && value.runner === "codex" && value.sessionId === sessionId && value.agentId === null
          && value.binding?.dispatchId === dispatchId && Number.isSafeInteger(value.createdAtMs)
          && (binding === undefined || JSON.stringify(value.binding) === JSON.stringify(binding))) {
          found.push({ ok: true, code: "NGHS-CODEX-PENDING-FOUND", filename, sha256, createdAtMs: value.createdAtMs, toolUseId: value.toolUseId });
        }
      } catch { /* corrupt private evidence is never a match */ }
    }
    // The newest wins: an older unclaimed state of the same dispatch (its bind window passed) is never the one a start can bind.
    return found.sort((a, b) => b.createdAtMs - a.createdAtMs)[0] ?? fail("NGHS-CODEX-PENDING-ABSENT");
  } catch { return fail("NGHS-CODEX-PENDING-ABSENT"); }
}

/** Codex's SubagentStart lacks tool_use_id: permit only one exact waiting native dispatch. */
export function bindNativeCodexStart({ commonDir, input, nowEpochMs = Date.now() } = {}) {
  if (!ID.test(input?.session_id ?? "") || !ID.test(input?.agent_id ?? "")
    || input?.hook_event_name !== "SubagentStart" || !Number.isSafeInteger(nowEpochMs) || nowEpochMs < 0) return fail("NGHS-CODEX-START-INPUT");
  // G20-63: no private directory yet means no dispatch was ever prepared in this repository: that is "unbound", not a hook exception.
  let dir;
  try { dir = privateDirectory(commonDir, false); } catch { return fail("NGHS-CODEX-START-UNBOUND"); }
  const observedAgentType = typeof input.agent_type === "string" ? input.agent_type : "";
  const expectedRole = observedAgentType.replace(/^pipeline-core:/u, "");
  const expectedModel = typeof input.model === "string" ? input.model : "";
  const claimedPendingFiles = claimedCodexPendingFiles(commonDir, dir, input.session_id);
  const candidates = [];
  for (const filename of readdirSync(dir)) {
    if (!filename.startsWith("pending-codex-") || !filename.endsWith(".json")) continue;
    if (claimedPendingFiles.has(filename)) continue;
    try {
      const { value } = readPrivate(commonDir, filename);
      if (nativeStateSchema(value.schema) && value.runner === "codex"
        && value.sessionId === input.session_id
        && (value.binding.adapterVersion === 2 ? value.binding.nativeAgentType === observedAgentType : value.binding.agentType === expectedRole)
        && value.binding.model === expectedModel && value.agentId === null
        && Number.isSafeInteger(value.createdAtMs) && nowEpochMs >= value.createdAtMs
        && nowEpochMs - value.createdAtMs <= codexBindWindowMs(value.toolUseId)) {
        candidates.push({ filename, value });
      }
    } catch { /* corrupt private evidence is never a match */ }
  }
  if (candidates.length !== 1) return fail(candidates.length === 0 ? "NGHS-CODEX-START-UNBOUND" : "NGHS-CODEX-START-AMBIGUOUS");
  const pending = candidates[0];
  const association = { schema: "pipeline.native-goldfish-host-agent-binding.v1", runner: "codex",
    sessionId: input.session_id, agentId: input.agent_id,
    pendingFile: pending.filename, pendingSha256: digest(Buffer.from(`${JSON.stringify(pending.value, null, 2)}\n`, "utf8")),
    agentType: pending.value.binding?.adapterVersion === 2 ? observedAgentType : expectedRole, createdAtMs: nowEpochMs };
  try { return publishNativeCodexAuthorityAssociation(commonDir, key("agent", "codex", `${input.session_id}\0${input.agent_id}`), association); }
  catch { return fail("NGHS-CODEX-ASSOCIATION-WRITE"); }
}

/** Read the pending Claude or Codex dispatch selected by the exact stop event. */
// A stop reads its pending state through the registry, whose lock a sibling hook of the same dispatch (the launching hook, a guard, another stop)
// may still hold: one lock cycle takes 60 to 100 s on Windows. Answering "the pending state is missing" at the first held lock (live on Windows
// with 19f: NGHF-PENDING-UNAVAILABLE, reason registry-lock-held) lost a Goldfish's delivery although the pending state existed. The read waits for
// the lock, bounded well inside the 300 s stop hook budget; only a lock still held after that is reported, with the same reason as before.
export const NATIVE_GOLDFISH_STOP_LOCK_WAIT_MS = 90_000;
/**
 * E5 (19g Windows measurement): the registry lock a stop met, as bounded facts that carry no path. `error.lock` (set by the registry's own
 * lock refusal: owner status, pid, acquiredAt, age) is preferred; a lock refusal without it (the closure walk outside a boundary) is observed
 * read-only through `inspectSessionAuthorityLock` when a root is known. `waitedMs` is the caller's own measure of the whole wait.
 * Any other error is not a lock and answers null. Diagnostic only; it never changes an admission.
 */
export function sessionAuthorityLockFacts(error, { waitedMs = null, root = null } = {}) {
  const held = error?.code === "SDC-LOCK-HELD" || (error?.code === "SDC-AUTHORITY-UNAVAILABLE" && error?.reason === "state-push-owner-unavailable");
  if (!held) return null;
  let observed = error.lock !== null && typeof error.lock === "object" ? error.lock : null;
  if (!observed && typeof root === "string") {
    try { const seen = inspectSessionAuthorityLock({ repository: inspectSignedDescriptorCustodyRepository(root) }); if (seen.status === "held") observed = seen; }
    catch { /* the holder stays unnamed */ }
  }
  const whole = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : null);
  const slug = (value) => (typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/u.test(value) ? value : null);
  const at = typeof observed?.acquiredAt === "string" && Number.isFinite(Date.parse(observed.acquiredAt)) && observed.acquiredAt.length <= 40 ? observed.acquiredAt : null;
  return { errorCode: slug(error.code), reason: slug(error.reason), waitedMs: whole(waitedMs), holderPid: whole(observed?.pid), acquiredAt: at,
    owner: ["live", "dead", "unknown"].includes(observed?.owner) ? observed.owner : null, ageSeconds: whole(observed?.ageSeconds) };
}
// w237 (O10): the read is a READ. An item-delivery state is authenticated against the registry under withSessionAuthorityReadScope (the catalogue
// generation read before and after, no exclusive lock), so a sibling hook holding the lock no longer blocks it and the stop no longer holds the lock
// across six reads. A generation that moves during the scan is repeated within the budget; a scan the read scope cannot answer (a catalogue that
// needs the entry heal, a budget spent on drift) falls back to the exclusive boundary of the E5 route below, which waits for the lock and heals.
// `generationOf` is the registry's own witness seam (withSessionAuthorityReadScope), kept so a test can move the generation deterministically.
export function readNativeGoldfishPending({ commonDir, runner, sessionId, correlationId, read = readPrivate, lockWait, generationOf = null } = {}) {
  if (!safeRunner(runner) || !ID.test(sessionId ?? "") || !safeCorrelation(correlationId)) return fail("NGHS-READ-INPUT");
  const clock = typeof lockWait?.now === "function" ? lockWait.now : Date.now, startedMs = clock();
  let stored = null, marked = false;
  admissionProgress("pending-read");
  try {
    // E5 root cause: the authenticating boundary of an item-delivery state (authenticatedNativePendingState) takes the registry lock too, and it
    // used to run AFTER this wait, so a sibling hook holding the lock turned into "pending state missing" at once. Read and authentication are
    // now one attempt inside the wait. Only a refusal raised before the boundary callback ran is retried (`entered`, set as the callback's first
    // statement): once the boundary is open its entry may have healed the catalogue, so a later lock refusal is reported, not repeated.
    return retryWhileSessionAuthorityLockHeld((entered) => {
      stored = read(commonDir, key("pending", runner, `${sessionId}\0${correlationId}`));
      const state = stored.value;
      if (!nativeStateSchema(state.schema) || state.runner !== runner
        || state.sessionId !== sessionId || state.toolUseId !== correlationId
        || !state.binding || !OID.test(state.binding.candidateCommit ?? "")) return fail("NGHS-READ-BINDING");
      return { ok: true, code: "NGHS-PENDING-READ", state: authenticatedNativePendingState(stored, entered, { readScope: true, generationOf, lockWait }), sha256: stored.sha256 };
    }, { budgetMs: nativeStopWaitBudgetMs(), ...(lockWait ?? {}), retryBindingChange: true, onWait: () => { if (!marked) { marked = true; admissionProgress("lock-wait"); } } });
  } catch(error) {
    const lock = sessionAuthorityLockFacts(error, { waitedMs: clock() - startedMs, root: stored?.value?.root });
    if (lock) admissionProgress("lock-held");
    return { ...fail("NGHS-PENDING-MISSING"), reason:error.reason??error.message, ...(lock ? { lock } : {}) };
  }
}

/** Resolve Codex's SubagentStop only through its write-once agent-start binding. */
export function readNativeCodexPending({ commonDir, input } = {}) {
  if (input?.hook_event_name !== "SubagentStop" || !ID.test(input?.session_id ?? "")
    || !ID.test(input?.agent_id ?? "")) return fail("NGHS-CODEX-READ-INPUT");
  try {
    const association = readPrivate(commonDir, key("agent", "codex", `${input.session_id}\0${input.agent_id}`)).value;
    if (!exact(association, ["schema", "runner", "sessionId", "agentId", "pendingFile", "pendingSha256", "agentType", "createdAtMs"])
      || association.schema !== "pipeline.native-goldfish-host-agent-binding.v1"
      || association.runner !== "codex" || association.sessionId !== input.session_id
      || association.agentId !== input.agent_id || !SHA.test(association.pendingSha256 ?? "")) return fail("NGHS-CODEX-ASSOCIATION");
    const pending = readPrivate(commonDir, association.pendingFile);
    if (pending.sha256 !== association.pendingSha256 || !nativeStateSchema(pending.value.schema)
      || pending.value.runner !== "codex" || pending.value.sessionId !== input.session_id
      || (pending.value.binding?.adapterVersion === 2
        ? pending.value.binding?.nativeAgentType !== association.agentType
        : pending.value.binding?.agentType !== association.agentType.replace(/^pipeline-core:/u, ""))) return fail("NGHS-CODEX-PENDING-BINDING");
    return { ok: true, code: "NGHS-CODEX-PENDING-READ", state: { ...authenticatedNativePendingState(pending), agentId: input.agent_id }, sha256: pending.sha256 };
  } catch { return fail("NGHS-CODEX-PENDING-MISSING"); }
}

export const nativeGoldfishHostStateInternals = Object.freeze({ key, privateDirectory, readPrivate, writeExclusive, toolFields, git });

// AUTH-I06: tokens are local to this owning module; wire records cannot mint them.
const nativeAuthorityPorts = new WeakMap(), nativeAuthorityOperations = new WeakMap(), nativeItemTerminals=new WeakMap();
const nativeAuthorityOwners = new Map();
function nativeAuthorityOwner(repository) {
  const repo = nativeManagedRepository(repository), identity = nativeManagedDigest({primaryRoot:repo.primaryRoot,commonDir:repo.commonDir});
  let owner = nativeAuthorityOwners.get(identity);
  if (!owner) { owner = {repository:repo,operations:new Map(),assurance:'physical-readback'}; nativeAuthorityOwners.set(identity,owner); }
  owner.repository=repo;
  return owner;
}
/** The registry binding digest of one pending state: the retained owner record's, else derived from the pending state. One home, shared by the scan and the repair inspection (C30J-J4). */
export function nativePendingBindingSha256({repository,state,retainedOwner=null}){
  return retainedOwner?.bindingSha256??nativeManagedDigest({repository:{primaryRoot:repository.primaryRoot,commonDir:repository.commonDir},runner:state.runner,sessionId:state.sessionId,correlation:state.toolUseId,dispatchId:state.binding.dispatchId,candidate:state.binding.candidateCommit});
}
function nativeAuthorityScan(owner) {
  const [read] = readNativeManagedInventory(owner.repository,'native-goldfish');
  const byName = new Map(read.entries.map(entry=>[entry.relativePath,entry]));
  const pending = read.entries.filter(entry=>entry.relativePath.startsWith('pending-'));
  for (const entry of pending) {
    const state=entry.value;
    if((state.schema===NATIVE_GOLDFISH_ITEM_HOST_STATE_SCHEMA||state.delivery)&&(!exact(state.delivery,['itemId','sliceId','queuePath','queueSha256','writeScope'])
      ||!ID.test(state.delivery.itemId??'')||!ID.test(state.delivery.sliceId??'')||!SHA.test(state.delivery.queueSha256??'')
      ||!Array.isArray(state.delivery.writeScope)||state.delivery.writeScope.some(scope=>!normalizeScope(scope).ok)))throw nativeManagedFault('native-item-delivery-shape');
    if (!safeRunner(state.runner)||!ID.test(state.sessionId??'')||!safeCorrelation(state.toolUseId)
      ||state.root!==owner.repository.primaryRoot||state.commonDir!==owner.repository.commonDir
      ||!state.binding||!OID.test(state.binding.candidateCommit??'')
      ||entry.relativePath!==key('pending',state.runner,`${state.sessionId}\0${state.toolUseId}`)) throw nativeManagedFault('native-authority-pending-binding');
    if(state.schema===NATIVE_GOLDFISH_CONFIGURED_HOST_STATE_SCHEMA)recheckConfiguredNativeRoute(state);
    let operation=owner.operations.get(entry.relativePath);
    const retainedOwner=byName.get(`authority-owner-${entry.sourceFact.sha256}.json`);
    if(retainedOwner&&(!exact(retainedOwner.value,['schema','pendingSha256','association','bindingSha256'])||retainedOwner.value.pendingSha256!==entry.sourceFact.sha256
      ||!SHA.test(retainedOwner.value.bindingSha256)))throw nativeManagedFault('native-authority-owner-binding');
    if (!operation) {
      const handle=Object.freeze({});
      operation={handle,name:entry.relativePath,association:retainedOwner?nativeManagedAssociation(retainedOwner.value.association):{state:'unbound',target:null},
        bindingSha256:nativePendingBindingSha256({repository:owner.repository,state,retainedOwner:retainedOwner?.value}),
        phase:'armed',pendingSha256:entry.sourceFact.sha256};
      nativeAuthorityOperations.set(handle,{owner,operation});owner.operations.set(entry.relativePath,operation);
    }
    if (operation.pendingSha256 && operation.pendingSha256!==entry.sourceFact.sha256) throw nativeManagedFault('native-authority-pending-drift');
  }
  // C19K-W245: every pending state owns its operation before any state is checked against another one. The receipt lineage below looks up the
  // sibling pending state a receipt names; created in file-name order inside one loop, that sibling's operation did not exist yet whenever its
  // name sorted after the receipt-bearing state, and a process with no operation from an earlier scan refused the whole registry as unowned.
  for (const entry of pending) {
    const state=entry.value,operation=owner.operations.get(entry.relativePath),retainedOwner=byName.get(`authority-owner-${entry.sourceFact.sha256}.json`);
    const scopes=nativeScopeAmendments(read,entry,operation);
    const terminal=byName.get(`authority-terminal-${entry.sourceFact.sha256}.json`);
    if(terminal){
      const value=terminal.value;
      if(!exact(value,['schema','pendingSha256','bindingSha256','terminalAssociationSha256','observationSha256','recordSha256'])
        ||value.pendingSha256!==entry.sourceFact.sha256||value.bindingSha256!==operation.bindingSha256
        ||![value.terminalAssociationSha256,value.observationSha256,value.recordSha256].every(v=>SHA.test(v)))throw nativeManagedFault('native-authority-terminal-binding');
      const receipt=read.entries.find(e=>e.relativePath.startsWith('observation-')&&e.sourceFact.sha256===value.observationSha256);
      if(!receipt||receipt.value.runner!==state.runner||receipt.value.dispatchId!==state.binding.dispatchId
        ||receipt.value.sessionId!==state.sessionId||receipt.value.toolUseId!==state.toolUseId
        ||receipt.value.candidateCommit!==state.binding.candidateCommit||receipt.value.recordSha256!==value.recordSha256)throw nativeManagedFault('native-authority-terminal-observation');
      if(receipt.value.schema==='pipeline.native-goldfish-host-observation.v3'){
        let parent=state.binding.candidateCommit;
        for(const proof of receipt.value.foreignCommits){
          const foreign=read.entries.find(row=>row.relativePath.startsWith('pending-')&&row.sourceFact.sha256===proof.pendingSha256),terminal=byName.get(`authority-terminal-${proof.pendingSha256}.json`),observed=read.entries.find(row=>row.sourceFact.sha256===proof.observationSha256);
          if(!foreign?.value.binding.itemDelivery||proof.pendingSha256===entry.sourceFact.sha256||!terminal||terminal.value.observationSha256!==proof.observationSha256||!observed||observed.value.commit!==proof.commit||observed.value.parent!==parent||git(owner.repository.primaryRoot,['rev-list','--parents','-n','1',proof.commit])!==`${proof.commit} ${parent}`||scopesOverlap(effectiveNativePendingState(read,foreign).binding.allowedPaths,state.binding.allowedPaths))throw nativeManagedFault('native-concurrent-receipt-lineage');
          parent=proof.commit;
        }
        if(parent!==receipt.value.parent)throw nativeManagedFault('native-concurrent-receipt-parent');
      }
      operation.phase='terminal-observed';
    }
    if(retainedOwner&&(JSON.stringify(retainedOwner.value.association)!==JSON.stringify(operation.association)||retainedOwner.value.bindingSha256!==operation.bindingSha256))throw nativeManagedFault('native-authority-owner-drift');
    const check=byName.get(`authority-check-${entry.sourceFact.sha256}.json`);
    if(check&&(!terminal||!exact(check.value,['schema','pendingSha256','bindingSha256','evidence'])||check.value.pendingSha256!==entry.sourceFact.sha256
      ||check.value.bindingSha256!==operation.bindingSha256||check.value.evidence?.schema!=='pipeline.item-targeted-checks.v1'))throw nativeManagedFault('native-item-check-binding');
    const rechecks=read.entries.filter(row=>row.relativePath.startsWith(`authority-recheck-${entry.sourceFact.sha256}-`)).sort((a,b)=>a.value.revision-b.value.revision);
    let qualified=check;
    for(const [index,row] of rechecks.entries()) {
      const value=row.value,briefing=state.binding.itemDelivery;
      if(!qualified||!briefing||!exact(value,['schema','pendingSha256','bindingSha256','revision','previousCheckSha256','changedPaths','impactedCheckIds','evidence'])
        ||value.pendingSha256!==entry.sourceFact.sha256||value.bindingSha256!==operation.bindingSha256||value.revision!==index+1||value.revision>64
        ||value.previousCheckSha256!==qualified.sourceFact.sha256||!exact(value.evidence,['schema','candidate','contractSha256','files','results','verdict'])
        ||value.evidence.schema!=='pipeline.item-targeted-checks.v1'||value.evidence.contractSha256!==check.value.evidence.contractSha256)throw nativeManagedFault('native-item-recheck-binding');
      const changed=changedItemDependencies(qualified.value.evidence,value.evidence);
      const impacted=briefing.checks.filter(check=>check.dependencies.some(path=>changed.includes(path))).map(check=>check.id);
      if(!impacted.length||briefing.checks.some(check=>changed.includes(check.path))||nativeManagedDigest(changed)!==nativeManagedDigest(value.changedPaths)
        ||nativeManagedDigest(impacted)!==nativeManagedDigest(value.impactedCheckIds)||value.evidence.results.length!==briefing.checks.length)throw nativeManagedFault('native-item-recheck-impact');
      for(const [i,result] of value.evidence.results.entries()) {
        const checkContract=briefing.checks[i],previous=qualified.value.evidence.results.find(result=>result.id===checkContract.id);
        if(!previous||result.id!==checkContract.id||result.path!==checkContract.path)throw nativeManagedFault('native-item-recheck-result-binding');
        if(impacted.includes(result.id)) {
          if(result.reusedFromSha256!==null||nativeManagedDigest(result.executionCandidate)!==nativeManagedDigest(value.evidence.candidate))throw nativeManagedFault('native-item-recheck-execution-binding');
        } else {
          const expected={...previous,executionCandidate:previous.executionCandidate??qualified.value.evidence.candidate,reusedFromSha256:qualified.sourceFact.sha256};
          if(nativeManagedDigest(result)!==nativeManagedDigest(expected))throw nativeManagedFault('native-item-recheck-reuse-binding');
        }
      }
      if(value.evidence.verdict!==(value.evidence.results.every(result=>result.status===0&&!result.signal&&!result.error)?'passed':'failed'))throw nativeManagedFault('native-item-recheck-verdict');
      qualified=row;
    }
    const integrated=byName.get(`authority-integration-${entry.sourceFact.sha256}.json`);
    if(integrated&&(!check||!exact(integrated.value,['schema','pendingSha256','bindingSha256','kind','itemId','sliceId','mainCandidate','checkSha256','recordSha256','files'])
      ||integrated.value.pendingSha256!==entry.sourceFact.sha256||integrated.value.bindingSha256!==operation.bindingSha256||integrated.value.kind!=='integrated'
      ||integrated.value.itemId!==state.delivery?.itemId||integrated.value.sliceId!==state.delivery?.sliceId||integrated.value.checkSha256!==qualified.sourceFact.sha256
      ||integrated.value.recordSha256!==terminal?.value.recordSha256))throw nativeManagedFault('native-item-integration-binding');
    const checkpoints=read.entries.filter(row=>row.relativePath.startsWith(`authority-checkpoint-${entry.sourceFact.sha256}-`)).sort((a,b)=>a.value.revision-b.value.revision);
    for(const [index,row] of checkpoints.entries())if(!exact(row.value,['schema','pendingSha256','bindingSha256','revision','checkpoint'])
      ||row.value.pendingSha256!==entry.sourceFact.sha256||row.value.bindingSha256!==operation.bindingSha256||row.value.revision!==index+1
      ||!validItemCheckpoint(row.value.checkpoint))throw nativeManagedFault('native-item-checkpoint-binding');
    operation.sourceFacts=[entry.sourceFact,...scopes.map(row=>row.sourceFact),...(retainedOwner?[retainedOwner.sourceFact]:[]),...(terminal?[terminal.sourceFact]:[]),...(check?[check.sourceFact]:[]),...rechecks.map(row=>row.sourceFact),...(integrated?[integrated.sourceFact]:[]),...checkpoints.map(row=>row.sourceFact)];
  }
  for(const entry of read.entries.filter(e=>e.relativePath.startsWith('agent-'))){
    const association=entry.value,selected=byName.get(association.pendingFile);
    if(!selected||association.pendingSha256!==selected.sourceFact.sha256||association.runner!=='codex'
      ||association.sessionId!==selected.value.sessionId||!ID.test(association.agentId??''))throw nativeManagedFault('native-authority-agent-unresolved');
    owner.operations.get(association.pendingFile).sourceFacts.push(entry.sourceFact);
    if(owner.operations.get(association.pendingFile).phase!=='terminal-observed')owner.operations.get(association.pendingFile).phase='running';
  }
  // C30J-J4: an operation this process (or a sibling stop of it) scanned before the integration step retired its pending state is dropped only when the
  // retained aside proves that step retired it, read from the retained files; every other missing pending state keeps the fault.
  for(const operation of [...owner.operations.values()])if(operation.pendingSha256&&!byName.has(operation.name)){
    if(retainedIntegratedAside({repository:owner.repository,pendingSha256:operation.pendingSha256})!==null){owner.operations.delete(operation.name);continue;}
    throw nativeManagedFault('native-authority-missing-pending');
  }
  const pendingHashes=new Set(pending.map(entry=>entry.sourceFact.sha256));
  for(const entry of read.entries.filter(e=>e.relativePath.startsWith('authority-')))if(!pendingHashes.has(entry.value.pendingSha256))throw nativeManagedFault('native-authority-orphan-prefix');
  return read;
}
function nativeScopeAmendments(read,entry,operation) {
  const rows=read.entries.filter(row=>row.relativePath.startsWith(`authority-scope-${entry.sourceFact.sha256}-`)).sort((a,b)=>a.value.revision-b.value.revision);
  let paths=entry.value.binding.allowedPaths,scope=entry.value.delivery?.writeScope,previous=entry.sourceFact.sha256;
  for(const [index,row] of rows.entries()) {
    const value=row.value,checks=entry.value.binding.itemDelivery?.checks;
    if(!checks||!exact(value,['schema','pendingSha256','bindingSha256','revision','previousScopeSha256','allowedPaths','writeScope','queuePreimageSha256','queuePostimageSha256'])
      ||value.pendingSha256!==entry.sourceFact.sha256||value.bindingSha256!==operation.bindingSha256||value.revision!==index+1||value.revision>64
      ||value.previousScopeSha256!==previous||![value.queuePreimageSha256,value.queuePostimageSha256].every(hash=>SHA.test(hash))
      ||!Array.isArray(value.allowedPaths)||!Array.isArray(value.writeScope)||value.allowedPaths.length>64||value.writeScope.length>64
      ||paths.some(path=>!value.allowedPaths.includes(path))||scope.some(path=>!value.writeScope.includes(path))
      ||value.allowedPaths.length!==new Set(value.allowedPaths).size||value.writeScope.length!==new Set(value.writeScope).size
      ||value.allowedPaths.some(path=>!normalizeScope(path).ok||!checks.some(check=>check.dependencies.includes(path)))
      ||value.writeScope.some(path=>!value.allowedPaths.includes(path))||value.allowedPaths.some(path=>!value.writeScope.includes(path)))throw nativeManagedFault('native-item-scope-amendment-binding');
    paths=value.allowedPaths;scope=value.writeScope;previous=row.sourceFact.sha256;
  }
  return rows;
}
function effectiveNativePendingState(read,entry) {
  const operation=[...nativeAuthorityOwners.get(nativeManagedDigest({primaryRoot:entry.value.root,commonDir:entry.value.commonDir})).operations.values()].find(row=>row.pendingSha256===entry.sourceFact.sha256);
  if(!operation)throw nativeManagedFault('native-item-scope-operation-unowned');
  const latest=nativeScopeAmendments(read,entry,operation).at(-1);
  return latest?{...entry.value,binding:{...entry.value.binding,allowedPaths:latest.value.allowedPaths},delivery:{...entry.value.delivery,writeScope:latest.value.writeScope}}:entry.value;
}
// w237: the authentication of an item-delivery pending state has two halves. The registry half (owner, native inventory scan, the Source member join,
// the scope amendments) needs a registry token: the exclusive boundary or, for a read, the read scope. The queue half (the governed queue rows and the
// plan approval, plain files) needs none, is always read fresh, and runs on the registry half's answer.
function nativePendingRegistryState(stored,repository,boundary) {
  const owner=nativeAuthorityOwner(repository),port=createNativeGoldfishAuthorityProducerPort({repository});
  const read=nativeAuthorityScan(owner),entry=read.entries.find(row=>row.sourceFact.sha256===stored.sha256&&row.relativePath.startsWith('pending-'));
  if(!entry)throw nativeManagedFault('native-item-scope-pending-unowned');
  const selected=[...owner.operations.values()].find(row=>row.pendingSha256===entry.sourceFact.sha256);
  inspectSourceOwnedNativeDispatchPendingRecord({boundary,producerPort:port,operationHandle:selected.handle});
  return effectiveNativePendingState(read,entry);
}
function nativePendingQueueJoin(state,repository) {
  const governed=resolveGovernedItemQueue({root:repository.primaryRoot});
  const item=governed.status==='required'?governed.normalized.slices.find(row=>row.id===state.delivery.sliceId):null;
  if(!item||nativeManagedDigest(item.writeScope)!==nativeManagedDigest(state.delivery.writeScope))throw nativeManagedFault('native-item-scope-queue-recovery-required');
  if(!state.binding.itemDelivery)return state; // retained basic legacy contract
  const original=state.binding.itemDelivery,approval=observeCurrentPlanApprovalForCalibration({rootDir:repository.primaryRoot});
  if(item.delivery.itemId!==original.itemId||item.delivery.baseCommit!==state.binding.candidateCommit||approval.status!=='eligible'
    ||item.delivery.approvalSha256!==approval.approvalSha256||nativeManagedDigest(deliveryBinding(item.delivery))!==nativeManagedDigest(deliveryBinding(original))
    ||nativeManagedDigest(item.delivery.checks)!==nativeManagedDigest(original.checks))throw nativeManagedFault('native-item-original-queue-binding-drift');
  // Governed runtime metadata may gain another independent item. This Source
  // member/original-approval join authorizes only its current queue bytes;
  // every other prelaunch untracked file remains immutable. The queue is
  // never thereby admitted as a product write or a completed dependency.
  // AC-108: kept for pending states bound before the queue moved under the Git common directory, whose baseline lists the tracked queue path as an untracked file that the binding itself rewrote.
  return {...state,baseline:{...state.baseline,untracked:state.baseline.untracked.map(row=>row.path===state.delivery.queuePath?{...row,sha256:governed.sha256}:row)}};
}
// w237 (O10): the stop-side registry read. withSessionAuthorityReadScope refuses a scan whose catalogue generation moved (SDC-AUTHORITY-CAS /
// read-generation-drift); that one refusal is repeated within the budget, any other error ends the attempt so the caller can fall back to the
// exclusive boundary (which also heals a catalogue the read scope must not migrate).
function withStopReadScope({repository,generationOf=null,lockWait=null},callback) {
  const now=typeof lockWait?.now==='function'?lockWait.now:()=>Date.now(),sleep=typeof lockWait?.sleep==='function'?lockWait.sleep:ms=>Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,ms);
  const deadline=now()+(Number.isSafeInteger(lockWait?.budgetMs)?lockWait.budgetMs:nativeStopWaitBudgetMs());let delay=25;
  for(;;){
    try{return withSessionAuthorityReadScope({repository,generationOf},callback);}
    catch(error){
      const drift=error?.code==='SDC-AUTHORITY-CAS'&&error?.reason==='read-generation-drift';
      if(!drift||now()+delay>deadline)throw error;
      sleep(delay);delay=Math.min(delay*2,1000);
    }
  }
}
// w237: within ONE stop the registry half of an authentication is not repeated for the same pending bytes while the catalogue generation (the digest of
// the catalogue record reference, republished by every producer or member change, this process's own advance and release included) is unchanged.
// Armed only by the SubagentStop finalizer for the duration of one stop; outside it nothing is kept. The queue half is never reused.
let stopReadMemo=null;
// w237: the waits of one stop (the read, the terminal prepare, the commit, both completion writes) each used to get their own 90 s; with the reads no
// longer waiting there are more of them after the read phase. They now share one ceiling inside the 300 s SubagentStop hook budget, counted from the
// start of the stop, so a stop that cannot complete still has time to report the holder and write its stop-failure record before the host ends it.
export const NATIVE_GOLDFISH_STOP_WAIT_CEILING_MS = 240_000;
let stopWaitDeadlineMs=null;
/** The budget one wait of the stop may use: the per-wait `requested` budget, cut to what is left of the stop's ceiling. Outside a stop it is `requested`. */
export function nativeStopWaitBudgetMs(requested=NATIVE_GOLDFISH_STOP_LOCK_WAIT_MS) {
  return stopWaitDeadlineMs===null?requested:Math.max(0,Math.min(requested,stopWaitDeadlineMs-Date.now()));
}
export function withNativeStopReadMemo(callback) {
  if(stopReadMemo!==null)return callback();
  stopReadMemo=new Map();stopWaitDeadlineMs=Date.now()+NATIVE_GOLDFISH_STOP_WAIT_CEILING_MS;
  try{return callback();}finally{stopReadMemo=null;stopWaitDeadlineMs=null;}
}
/** The registry half under the read scope, or null when the read scope could not answer (the caller then takes the exclusive boundary). */
function nativePendingStateUnderReadScope(stored,repository,{generationOf=null,lockWait=null}={}) {
  const memoKey=`${repository.commonDir}\0${stored.sha256}`,look=generationOf??(()=>readSessionAuthorityGeneration({repository}));
  try{
    const memo=stopReadMemo?.get(memoKey);
    if(memo&&look()===memo.generation)return structuredClone(memo.state);
    admissionProgress("pending-auth");
    const {result,generation}=withStopReadScope({repository,generationOf,lockWait},boundary=>nativePendingRegistryState(stored,repository,boundary));
    stopReadMemo?.set(memoKey,{generation,state:structuredClone(result)});
    return result;
  }catch{return null;}
}
function authenticatedNativePendingState(stored, entered = { value: false }, options = {}) {
  if(!stored.value.delivery)return stored.value;
  const repository=inspectSignedDescriptorCustodyRepository(stored.value.root);
  if(options.readScope===true){
    const state=nativePendingStateUnderReadScope(stored,repository,options);
    if(state!==null)return nativePendingQueueJoin(state,repository);
  }
  admissionProgress("pending-auth");
  return withSessionAuthorityBoundary({repository},boundary=>{
    entered.value=true;
    return nativePendingQueueJoin(nativePendingRegistryState(stored,repository,boundary),repository);
  });
}
/** Current reservations are read from the real Source member, including additive
 * amendments. Historical terminal prose never frees the paths. */
export function readNativeReservedItemScopes({repository,boundary}={}) {
  const owner=nativeAuthorityOwner(repository),port=createNativeGoldfishAuthorityProducerPort({repository});
  const producer=inspectSourceOwnedSessionAuthorityProducerRecord({boundary,producerPort:port});
  const released=new Set(inspectNativeMemberRecords({boundary,port,producer}).map(member=>member.record).filter(row=>row.phase==='released').map(row=>row.bindingSha256));
  const read=nativeAuthorityScan(owner),reservations=[],settled=readSettledItemSliceIds({repository,boundary});
  for(const entry of read.entries.filter(row=>row.relativePath.startsWith('pending-'))) {
    const operation=[...owner.operations.values()].find(row=>row.pendingSha256===entry.sourceFact.sha256);
    if(released.has(operation.bindingSha256))continue;
    const state=effectiveNativePendingState(read,entry);
    if(settled.has(state.delivery?.sliceId))continue;
    reservations.push({pendingSha256:entry.sourceFact.sha256,sliceId:state.delivery?.sliceId??null,itemId:state.delivery?.itemId??null,criterionSha256:state.binding.itemDelivery?nativeManagedDigest(deliveryBinding(state.binding.itemDelivery)):null,writeScope:state.delivery?.writeScope??state.binding.allowedPaths});
  }
  return {reservations};
}

const nativeConcurrentAuthorities=new WeakMap();
function nativeConcurrentPlan({repository,boundary,allowedPaths,baseCommit,ownPendingSha256,expectedRef,scopePaths=allowedPaths}) {
  const owner=nativeAuthorityOwner(repository),port=createNativeGoldfishAuthorityProducerPort({repository}),current=nativeManagedCurrentOwner(repository);
  if(current.association.state!=='bound')throw nativeManagedFault('native-concurrent-owner-unbound');
  const producer=inspectSourceOwnedSessionAuthorityProducerRecord({boundary,producerPort:port});
  const members=new Map(inspectNativeMemberRecords({boundary,port,producer}).map(member=>[member.record.bindingSha256,member.record]));
  const read=nativeAuthorityScan(owner),foreignPaths=new Set(),siblingScopes=new Set(),foreignCommits=[],inFlightSiblings=[],settled=readSettledItemSliceIds({repository,boundary});
  for(const entry of read.entries.filter(row=>row.relativePath.startsWith('pending-')&&row.sourceFact.sha256!==ownPendingSha256)) {
    const pending=effectiveNativePendingState(read,entry),operation=[...owner.operations.values()].find(row=>row.pendingSha256===entry.sourceFact.sha256),member=members.get(operation.bindingSha256);
    if(!member||!pending.binding.itemDelivery||!pending.delivery||operation.association.state!=='bound')continue;
    // D51 (2): an integrated or cancelled foreign slice no longer collides. Its paths and its commit stay
    // known below, so a commit it already landed is still recognised as foreign (NGHS17).
    if(!settled.has(pending.delivery.sliceId)&&scopesOverlap(pending.delivery.writeScope,allowedPaths))throw reservationFault('native-concurrent-scope-collision',pending.delivery.sliceId);
    // Literal, retained original item scopes are the only foreign dirty paths.
    // K-46 (Glossover 2026-11-14): a settled (cancelled or integrated) sibling may share paths with this slice, since the collision
    // rule above admits it. Those shared paths belong to this live slice: kept as foreign, the admission dropped them from this
    // slice's own change set (AGY-HOST-COMMIT-PATH-MISMATCH, "claimed but not changed"). Its other paths stay foreign as before.
    if(member.phase!=='released'){const settledSibling=settled.has(pending.delivery.sliceId);for(const path of pending.binding.allowedPaths){if(settledSibling&&allowedPaths.includes(path))continue;foreignPaths.add(path);siblingScopes.add(path);}inFlightSiblings.push(pending.binding.dispatchId);}
    const terminal=read.entries.find(row=>row.relativePath===`authority-terminal-${entry.sourceFact.sha256}.json`);
    if(terminal){const observed=read.entries.find(row=>row.sourceFact.sha256===terminal.value.observationSha256);
      if(!observed||!observed.value.changedPaths.every(path=>pending.binding.allowedPaths.includes(path)))throw nativeManagedFault('native-concurrent-foreign-observation');
      const associationPath=`evidence/dispatch-attempt-terminal-${pending.binding.dispatchId}.json`,associationBytes=readFileSync(join(repository.primaryRoot,associationPath));
      if(nativeManagedDigest(associationBytes)!==terminal.value.terminalAssociationSha256)throw nativeManagedFault('native-concurrent-public-terminal');
      const association=parseStrictJson(associationBytes);
      const references=[{path:associationPath,sha256:terminal.value.terminalAssociationSha256},{path:association.terminalPath,sha256:terminal.value.recordSha256},{path:association.admissionPath,sha256:association.admissionSha256},{path:`evidence/dispatch-attempt-${pending.binding.dispatchId}.json`,sha256:association.openingSha256}];
      for(const ref of references){const absolute=resolve(repository.primaryRoot,ref.path),stat=lstatSync(absolute);if(!SHA.test(ref.sha256)||relative(repository.primaryRoot,absolute).startsWith('..')||realpathSync(absolute)!==absolute||!stat.isFile()||stat.isSymbolicLink()||nativeManagedDigest(readFileSync(absolute))!==ref.sha256)throw nativeManagedFault('native-concurrent-public-source');foreignPaths.add(ref.path);}
      foreignCommits.push({pendingSha256:entry.sourceFact.sha256,observationSha256:observed.sourceFact.sha256,commit:observed.value.commit});}
  }
  const governed=resolveGovernedItemQueue({root:repository.primaryRoot});
  if(governed.status!=='required')throw nativeManagedFault('native-concurrent-governed-queue');
  if(allowedPaths.includes(governed.path))throw nativeManagedFault('native-concurrent-runtime-queue-product-scope');
  foreignPaths.add(governed.path); // exact governed writer metadata, never a product stage
  const reference=git(repository.primaryRoot,['symbolic-ref','-q','HEAD']);
  if(expectedRef!==undefined&&reference!==expectedRef)throw nativeManagedFault('native-concurrent-reference-drift');
  const head=git(repository.primaryRoot,['rev-parse','HEAD']),ancestor=spawnSync('git',['-C',repository.primaryRoot,'merge-base','--is-ancestor',baseCommit,head],{env:agyHostGitEnvironment(),shell:false,timeout:10000});
  if(ancestor.error||ancestor.status!==0)throw nativeManagedFault('native-concurrent-unowned-head');
  const commits=git(repository.primaryRoot,['rev-list','--reverse','--first-parent',`${baseCommit}..${head}`]);
  if(commits===null)throw nativeManagedFault('native-concurrent-head-unavailable');
  if(commits.split('\n').filter(Boolean).length>64)throw nativeManagedFault('native-concurrent-lineage-record-bound');
  let parent=baseCommit,unproven=false;const lineage=[],provenSteps=[];
  for(const commit of commits.split('\n').filter(Boolean)){
    const parents=git(repository.primaryRoot,['rev-list','--parents','-n','1',commit])?.split(' '),proof=foreignCommits.find(row=>row.commit===commit);
    if(parents?.length!==2||parents[1]!==parent)throw nativeManagedFault('native-concurrent-unowned-head');
    // C19K-W246: a linear commit that is no sibling's proven host commit (an ordinary commit of the orchestrator) is accepted when it touches none of this slice's
    // write scope, check or dependency paths, exactly as a disjoint advance of the briefing's base is; one that touches them is refused by name, as before.
    // It must also touch no path of a sibling still in flight: such a commit may be that sibling's host commit whose proof is not written yet, and is then
    // refused here so that the settle loop waits for the proof and the receipt keeps its sibling lineage.
    if(!proof){if(!candidateAdvancedDisjointly(repository.primaryRoot,{commit:parent},{candidate:{commit}},[...scopePaths,...siblingScopes])){
      // K-34 (Glossover, 2026-11-13): a sibling stop that made this host commit and then failed (its stop outcome names the commit and is
      // no recorded success) never writes the lineage proof, so the settle loop would wait for it until its budget ends. The commit is still
      // refused (nothing proves its lineage), but at once and by name, so the failure says which sibling to recover first.
      const failedSibling=inFlightSiblings.find(dispatchId=>{const outcome=readNativeGoldfishStopOutcome({commonDir:repository.commonDir,dispatchId,after:'1970-01-01T00:00:00.000Z'});
        return typeof outcome?.commit==='string'&&outcome.commit.length>=7&&commit.startsWith(outcome.commit)&&outcome.status!=='authored-commit-recorded';});
      if(failedSibling)throw Object.assign(nativeManagedFault('native-concurrent-sibling-commit-unrecorded'),{message:`native-concurrent-sibling-commit-unrecorded sibling ${failedSibling} commit ${commit.slice(0,12)}`,siblingDispatchId:failedSibling});
      throw nativeManagedFault('native-concurrent-unowned-head');}
      parent=commit;unproven=true;continue;}
    const observed=read.entries.find(row=>row.sourceFact.sha256===proof.observationSha256);
    if(observed.value.parent!==parent)throw nativeManagedFault('native-concurrent-parent-proof');
    lineage.push(proof);provenSteps.push({parent,commit});parent=commit;
  }
  // C28-MIXED-LINEAGE (PO tile 2026-11-11): the receipt of a commit made on a mix of ordinary and proven sibling commits takes the moved-head form that an
  // all-ordinary history already uses: no sibling lineage is claimed (shared receipts name one chain of proofs ending at the parent, which a mix cannot).
  // That is admitted only when every proven sibling commit is also disjoint from this slice's write scope, checks and dependencies (the ordinary ones were
  // checked above, against the in-flight siblings' paths as well); one that touches them is refused as before, and the settle loop still waits for a proof
  // that is not written yet because an ordinary-looking commit on a sibling's path is refused in the loop.
  if(unproven&&lineage.length){
    for(const step of provenSteps)if(!candidateAdvancedDisjointly(repository.primaryRoot,{commit:step.parent},{candidate:{commit:step.commit}},scopePaths))throw nativeManagedFault('native-concurrent-unowned-head');
    return {root:repository.primaryRoot,reference,baseCommit,parentCommit:head,foreignPaths:[...foreignPaths].sort(),foreignCommits:[]};
  }
  return {root:repository.primaryRoot,reference,baseCommit,parentCommit:head,foreignPaths:[...foreignPaths].sort(),foreignCommits:lineage};
}
function mintNativeConcurrentAuthority(input){const handle=Object.freeze({});nativeConcurrentAuthorities.set(handle,{input,plan:nativeConcurrentPlan(input)});return handle;}
/** Opaque, live Source-bound authority, consumed only during the existing mutex. */
export function inspectSourceOwnedNativeConcurrentAuthority(authority,{root}={}){
  const held=nativeConcurrentAuthorities.get(authority);
  if(!held||resolve(root)!==held.plan.root||realpathSync(resolve(root))!==held.plan.root)throw nativeManagedFault('native-concurrent-unowned-authority');
  const actual=nativeConcurrentPlan(held.input);
  if(nativeManagedDigest(actual)!==nativeManagedDigest(held.plan))throw nativeManagedFault('native-concurrent-authority-drift');
  return actual;
}
// C19J-W242: acquiring the registry lock can wait for a sibling stop, and that sibling's host commit moves HEAD while this stop waits. The repository this
// call inspected before the wait is then stale for the whole boundary it opened (the boundary re-validates it on every use), so a lock acquired after such a wait
// is released unused and the call starts over on a fresh inspection. Nothing has run in the callback yet, so the repeat is safe; it never repeats a callback that ran.
// The same sibling is also still finishing its own post-commit writes (observation, record, terminal) outside the lock when this stop gets the lock, so for a
// moment its commit has no lineage proof yet and the producer namespace is ahead of its registry baseline. With a settle budget (the stop passes one) those two
// refusals, raised before the callback ran, release the lock and are looked at again until the budget ends; without one they are raised at once, as before.
const NATIVE_BOUNDARY_REBIND_LIMIT=8;
/** C19L-W251: the refusals a sibling stop's own post-commit writes and release raise against this stop's terminal boundary. */
export const NATIVE_TERMINAL_SIBLING_RACES=Object.freeze(['domain-membership-race','domain-native-membership-race','native-authority-member-drift','reference-preimage-changed','native-managed-unknown-native-entry']);
/** C19L-W251: runs `round` (one whole write boundary) and repeats it on a fresh boundary, at most NATIVE_BOUNDARY_REBIND_LIMIT times with a growing
 * pause, while it fails with a sibling race; `refresh` re-reads this process's view between rounds. Any other refusal, or the last one, is raised. */
// C20 w252 (G20-4): under full load the eight rounds (about 2.8 s of pauses in total) ran out while a sibling stop was still writing its post-commit
// files outside the lock, and the pair ended recovery-required (NGSP7 in the 19m Full Verify). With `budgetMs` a sibling race is retried past `limit`
// for as long as that budget lasts (the stop passes what is left of its own lock-wait budget), with the pause capped at one second. Without a budget
// the count bound is unchanged. Any other refusal is still raised at once.
export function nativeBoundaryRounds(round,refresh=()=>{},{limit=NATIVE_BOUNDARY_REBIND_LIMIT,budgetMs=0,now=Date.now,pause=ms=>Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,ms)}={}){
  const start=now();
  for(let attempt=1;;attempt+=1){
    try{return round();}
    catch(error){
      if(!NATIVE_TERMINAL_SIBLING_RACES.includes(error?.reason))throw error;
      const wait=Math.min(100*attempt,1000);
      if(attempt>=limit&&now()-start+wait>budgetMs)throw error;
      pause(wait);
      try{refresh();}catch(refreshError){if(!NATIVE_TERMINAL_SIBLING_RACES.includes(refreshError?.reason))throw refreshError;}
    }
  }
}
/** Opens the registry boundary on a repository that was inspected, and is checked again, with the lock held. A lock acquired after a wait (a sibling's host commit
 * moved HEAD meanwhile) is released unused and the open starts over; the callback runs only on a repository that is current, and is never repeated. */
function withCurrentRepositoryBoundary(root,callback){
  for(let attempt=1;;attempt+=1){
    const repository=inspectSignedDescriptorCustodyRepository(root);nativeAuthorityOwner(repository);
    let stale=false;
    const result=withSessionAuthorityBoundary({repository},boundary=>{
      if(nativeManagedDigest(inspectSignedDescriptorCustodyRepository(root))!==nativeManagedDigest(repository)){stale=true;return undefined;}
      return callback(boundary,repository);
    });
    if(!stale)return result;
    if(attempt>=NATIVE_BOUNDARY_REBIND_LIMIT)throw nativeManagedFault('native-boundary-repository-rebind-exhausted');
  }
}
export function withSourceOwnedNativeConcurrentCommit({root,pendingSha256,settle=null},callback){
  const settleNow=typeof settle?.now==='function'?settle.now:()=>Date.now(),settleSleep=typeof settle?.sleep==='function'?settle.sleep:ms=>Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,ms);
  const settleDeadline=settleNow()+(Number.isFinite(settle?.budgetMs)?Math.max(0,settle.budgetMs):0);let settleDelay=50;
  for(;;){
    let entered=false,siblingInFlight=false;
    try{return withCurrentRepositoryBoundary(root,(boundary,repository)=>{
      const owner=nativeAuthorityOwner(repository);
      const read=nativeAuthorityScan(owner),entry=read.entries.find(row=>row.sourceFact.sha256===pendingSha256&&row.relativePath.startsWith('pending-'));
      if(!entry?.value.binding.itemDelivery)throw nativeManagedFault('native-concurrent-original-item-required');
      if(entry.value.baseline?.schema!==NATIVE_CONCURRENT_HOST_COMMIT_BASELINE_SCHEMA)throw nativeManagedFault('native-concurrent-legacy-baseline-rebind-required');
      siblingInFlight=read.entries.some(row=>row.relativePath.startsWith('pending-')&&row.sourceFact.sha256!==pendingSha256&&row.value.binding?.itemDelivery
        &&!read.entries.some(other=>other.relativePath===`authority-terminal-${row.sourceFact.sha256}.json`));
      const operation=[...owner.operations.values()].find(row=>row.pendingSha256===pendingSha256),current=nativeManagedCurrentOwner(repository);
      if(nativeManagedDigest(current.association)!==nativeManagedDigest(operation.association))throw ownerFault('native-concurrent-original-owner',{repository,operation,current,sliceId:entry.value.delivery?.sliceId});
      const pending=effectiveNativePendingState(read,entry);
      // An advance of HEAD that touches this slice's write scope, check or dependency paths is refused here by name, whoever made it.
      const base=pending.binding.candidateCommit;
      if(repository.candidate?.commit!==base&&nativeCommitAdvanceTouches(root,base,repository.candidate?.commit,[...pending.binding.allowedPaths,...(pending.binding.itemDelivery?.checks??[]).flatMap(check=>[check.path,...check.dependencies])]))throw nativeManagedFault('native-concurrent-advance-touches-scope');
      const authority=mintNativeConcurrentAuthority({repository,boundary,allowedPaths:pending.binding.allowedPaths,scopePaths:[...pending.binding.allowedPaths,...(pending.binding.itemDelivery?.checks??[]).flatMap(check=>[check.path,...check.dependencies])],baseCommit:base,ownPendingSha256:pendingSha256,expectedRef:pending.baseline.nativeRef});
      entered=true;
      try{return callback(authority);}finally{nativeConcurrentAuthorities.delete(authority);}
    });}catch(error){
      // Only a refusal raised before the callback ran is looked at again; once it ran, Git may have changed and nothing is repeated.
      const settling=!entered&&(error?.reason==='native-concurrent-unowned-head'&&siblingInFlight||error?.code==='SDC-AUTHORITY-CAS'&&/:namespace-drift$/u.test(String(error?.reason??'')));
      if(!settling||settleNow()+settleDelay>settleDeadline)throw error;
      settleSleep(settleDelay);settleDelay=Math.min(settleDelay*2,1000);
    }
  }
}
/** True only when `from` is an ancestor of `head` and a commit between them changed one of `paths`; any other shape is left to the lineage proof. */
function nativeCommitAdvanceTouches(root,from,head,paths){
  if(typeof from!=='string'||typeof head!=='string')return false;
  const run=args=>spawnSync('git',['-C',root,...args],{env:agyHostGitEnvironment(),shell:false,timeout:10000,maxBuffer:4*1024*1024});
  const ancestor=run(['merge-base','--is-ancestor',from,head]);
  if(ancestor.error||ancestor.status!==0)return false;
  const diff=run(['diff','--name-only','-z',from,head]);
  if(diff.error||diff.status!==0)return false;
  return Buffer.from(diff.stdout).toString('utf8').split('\0').filter(Boolean).some(file=>paths.some(path=>scopesOverlap(path,file)));
}

function nativeAuthorityObserve(owner,handle){
  const entry=nativeAuthorityOperations.get(handle);
  if(!entry||entry.owner!==owner)throw nativeManagedFault('native-authority-operation-unowned');
  nativeAuthorityScan(owner);const operation=entry.operation;
  return {association:operation.association,kinds:['dispatch'],phase:operation.phase,bindingSha256:operation.bindingSha256,sourceFacts:operation.sourceFacts??[]};
}
export function createNativeGoldfishAuthorityProducerPort({repository}={}){
  const owner=nativeAuthorityOwner(repository);
  if(owner.port)return owner.port;
  const port=Object.freeze({
    readBaseline(){const read=nativeAuthorityScan(owner);return {memberships:[read.membership],legacyOperations:[...owner.operations.values()].filter(o=>o.phase!=='terminal-observed').map(o=>o.handle)};},
    observeOperation:handle=>nativeAuthorityObserve(owner,handle),
    observeTerminal(handle){
      const item=nativeItemTerminals.get(handle);
      if(item){
        if(item.owner!==owner)throw nativeManagedFault('native-item-terminal-owner');
        const read=nativeAuthorityScan(owner),record=read.entries.find(row=>row.relativePath===`authority-integration-${item.pendingSha256}.json`);
        if(!record||record.sourceFact.sha256!==item.integrationSha256)throw nativeManagedFault('native-item-terminal-cas');
        const operation=[...owner.operations.values()].find(row=>row.pendingSha256===item.pendingSha256);
        return {terminal:'completed',sourceFacts:nativeAuthorityObserve(owner,operation.handle).sourceFacts};
      }
      const terminal=inspectNativeGoldfishAuthorityTerminal({repository:owner.repository,terminalHandle:handle});
      const operation=[...owner.operations.values()].find(o=>o.pendingSha256===terminal.pendingSha256);
      if(!operation||operation.phase!=='terminal-observed')throw nativeManagedFault('native-authority-terminal-unobserved');
      const observed=nativeAuthorityObserve(owner,operation.handle);return {terminal:'completed',sourceFacts:observed.sourceFacts};},
    reconcile({memberRecords}){const read=nativeAuthorityScan(owner);
      for(const operation of owner.operations.values()){
        const records=memberRecords.filter(m=>m.bindingSha256===operation.bindingSha256);
        if(records.length===0&&operation.phase==='reserved'&&!operation.pendingSha256)continue;
        if(records.length===0&&operation.phase==='terminal-observed')continue;
        if(records.length!==1)throw nativeManagedFault('native-authority-member-coverage');
        const member=records[0],observed=nativeAuthorityObserve(owner,operation.handle);
        if(nativeManagedDigest(member.association)!==nativeManagedDigest(observed.association)
          ||member.phase!=='released'&&member.phase!==observed.phase
          ||member.phase==='released'&&observed.phase!=='terminal-observed'
          ||nativeManagedDigest(member.sourceFacts)!==nativeManagedDigest(observed.sourceFacts))throw nativeManagedFault('native-authority-member-drift');
      }return [read.membership];},
    readAssurance:()=>owner.assurance,
  });nativeAuthorityPorts.set(port,owner);owner.port=port;return port;
}
export function isOwnedNativeGoldfishAuthorityProducerPort(port,{repository}={}){
  try{return nativeAuthorityPorts.get(port)===nativeAuthorityOwner(repository);}catch{return false;}
}
function configuredNativeCodexRoute(state) {
  const duties={"pipeline-core:goldfish-implementor":"implement","pipeline-core:goldfish-deep":"deep","pipeline-core:goldfish-mechanic":"mechanic"};
  const dutyId=duties[state.binding.role];
  if(state.runner!=="codex"||!dutyId)throw nativeManagedFault("native-configured-role-unavailable");
  const activation=createModelFamilyRuntimeHost({cwd:state.root,resolveCommonDir:()=>state.commonDir}).observeActivation();
  if(!activation.ok||activation.status!=="inactive")throw nativeManagedFault(activation.status==="active"?"native-configured-family-port-required":"native-configured-family-uncertain");
  const route=resolveV3DutyRoute({rootDir:state.root,dutyId,runner:"codex",candidateCommit:state.binding.candidateCommit});
  const current=resolveV3DutyRoute({rootDir:state.root,dutyId,runner:"codex"});
  const sourcePath=join(state.root,"pipeline.user.yaml"),before=lstatSync(sourcePath),bytes=readFileSync(sourcePath),after=lstatSync(sourcePath);
  if(!before.isFile()||before.isSymbolicLink()||before.nlink!==1||before.size>1024*1024||realpathSync(sourcePath)!==sourcePath||before.ino!==after.ino||before.dev!==after.dev||before.size!==after.size||before.mtimeMs!==after.mtimeMs||before.ctimeMs!==after.ctimeMs||digest(bytes)!==route.sourceSha256||current.sourceSha256!==route.sourceSha256)throw nativeManagedFault("native-configured-source-drift");
  const reference=git(state.root,["symbolic-ref","-q","HEAD"]);
  if(!reference||route.state!=="default"||route.model!==state.binding.model||route.effort!==state.binding.effort)throw nativeManagedFault("native-configured-route-mismatch");
  return {schema:"pipeline.native-goldfish-configured-route.v1",root:state.root,commonDir:state.commonDir,runner:"codex",role:state.binding.role,dutyId,candidateCommit:state.binding.candidateCommit,candidateTree:state.binding.candidateTree,reference,model:route.model,effort:route.effort,sourceSha256:route.sourceSha256};
}
function recheckConfiguredNativeRoute(state) {
  if(state.schema!==NATIVE_GOLDFISH_CONFIGURED_HOST_STATE_SCHEMA||!exact(state.configuredRoute,["schema","root","commonDir","runner","role","dutyId","candidateCommit","candidateTree","reference","model","effort","sourceSha256"]))throw nativeManagedFault("native-configured-route-required");
  const actual=configuredNativeCodexRoute(state);
  if(nativeManagedDigest(actual)!==nativeManagedDigest(state.configuredRoute))throw nativeManagedFault("native-configured-route-stale");
  return Object.freeze(actual);
}
/** Reads original retained Source member and its configured intent. Never host model proof. */
export function inspectSourceOwnedNativeConfiguredRoute(input={}) {
  if(!exact(input,["root","pendingSha256"]))throw nativeManagedFault("native-configured-input");
  const {root,pendingSha256}=input;
  const repository=inspectSignedDescriptorCustodyRepository(root),owner=nativeAuthorityOwner(repository);
  return withSessionAuthorityBoundary({repository},boundary=>{
    const read=nativeAuthorityScan(owner),entry=read.entries.find(row=>row.relativePath.startsWith("pending-")&&row.sourceFact.sha256===pendingSha256);
    if(!entry||entry.value.runner!=="codex")throw nativeManagedFault("native-configured-pending-unowned");
    const operation=[...owner.operations.values()].find(row=>row.pendingSha256===pendingSha256),current=nativeManagedCurrentOwner(repository);
    if(!operation||nativeManagedDigest(operation.association)!==nativeManagedDigest(current.association))throw nativeManagedFault("native-configured-original-owner");
    inspectSourceOwnedNativeDispatchPendingRecord({boundary,producerPort:createNativeGoldfishAuthorityProducerPort({repository}),operationHandle:operation.handle});
    return recheckConfiguredNativeRoute(entry.value);
  });
}

export function inspectSourceOwnedNativeConfiguredObservation({root,sessionId,toolUseId,model,effort,candidateCommit,candidateTree,role}={}) {
  const repository=inspectSignedDescriptorCustodyRepository(root),owner=nativeAuthorityOwner(repository);
  return withSessionAuthorityBoundary({repository},boundary=>{
    const read=nativeAuthorityScan(owner),entry=read.entries.find(row=>row.relativePath===key("pending","codex",`${sessionId}\0${toolUseId}`));
    if(!entry||entry.value.root!==repository.primaryRoot||entry.value.runner!=="codex"||entry.value.sessionId!==sessionId||entry.value.toolUseId!==toolUseId)throw nativeManagedFault("native-configured-observation-pending");
    const operation=[...owner.operations.values()].find(row=>row.pendingSha256===entry.sourceFact.sha256);
    if(!operation||operation.association.state!=="bound")throw nativeManagedFault("native-configured-observation-unowned");
    inspectSourceOwnedNativeDispatchPendingRecord({boundary,producerPort:createNativeGoldfishAuthorityProducerPort({repository}),operationHandle:operation.handle});
    const actual=recheckConfiguredNativeRoute(entry.value);
    if(actual.model!==model||actual.effort!==effort||actual.candidateCommit!==candidateCommit||actual.candidateTree!==candidateTree||actual.role!==role)throw nativeManagedFault("native-configured-observation-route");
    return {status:"observed",configuredRouteSha256:nativeManagedDigest(actual),pendingSha256:entry.sourceFact.sha256};
  });
}

// D177: a phase checkpoint, not a timer. Called at the admission's phase boundaries; one stderr line per call, and a typed
// GUARD-DISPATCH-SLOW refusal when the elapsed time already exceeds the budget. withSessionAuthorityBoundary releases the
// registry lock on the throw. Without a deadline argument it does nothing (no line, no throw).
export function createAdmissionCheckpoint(deadline){
  // Every phase mark also reaches the opt-in authority trace file at once (admissionProgress; a no-op without the trace), so a hook
  // the host ends at its timeout still leaves the phases it reached.
  if(!deadline||typeof deadline!=='object')return phase=>admissionProgress(phase);
  const now=typeof deadline.now==='function'?deadline.now:Date.now,write=typeof deadline.write==='function'?deadline.write:line=>process.stderr.write(line);
  return phase=>{
    admissionProgress(phase);
    const elapsed=now()-deadline.startMs,seconds=(elapsed/1000).toFixed(1);
    write(`guard-dispatch: phase ${phase} at ${seconds}s\n`);
    if(elapsed>deadline.budgetMs){
      // No repository fault helper carries a custom code, so the fault is an Error with the code property set.
      throw Object.assign(new Error(`GUARD-DISPATCH-SLOW: admission phase ${phase} reached ${seconds}s, over the ${(deadline.budgetMs/1000).toFixed(1)}s budget`),{code:'GUARD-DISPATCH-SLOW',reason:`GUARD-DISPATCH-SLOW: admission phase ${phase} reached ${seconds}s, over the ${(deadline.budgetMs/1000).toFixed(1)}s budget`});
    }
  };
}
/** E4: the retry budget of the pre-launch publish. With an admission deadline it is what remains of it (the deadline checkpoints
 * still refuse GUARD-DISPATCH-SLOW past it); without one, the 10 s default of the queue writers. Only a held lock met before the
 * boundary callback ran is retried, exactly as retryWhileSessionAuthorityLockHeld does.
 * G20-40: the former 60 s cap counted from the FIRST attempt, so one slow lock-free attempt (a 64 s prescan, measured) used it up and a
 * sibling launch's held lock was refused with half the admission budget left; the window is now the whole remaining admission budget. */
// CGR-07: a start refused at the registry lock (a sibling start still holds it after the bounded wait) consumed nothing. The repair says so, says to send the same
// prompt again once the running start has settled, and that starts go one after another; no queue, no change to the lock timing. A lock whose owner is gone keeps the guard's own diagnosis (heal).
function lockHeldStartRepair(error,root){
  if(error?.code!=='SDC-LOCK-HELD'||error.lock?.owner==='dead')return null;
  const diagnosis=typeof error.repair==='string'?error.repair:`node ${REPAIR_SCRIPT} inspect --root ${root} names the holder`;
  return `this start was not consumed: the registry lock is held by a start that is still running. Dispatch starts go one after another, so send the same prompt again after the running start has settled. ${diagnosis}`;
}
export function retryPublishWhileLockHeld(attempt,admissionDeadline=null,options={}){
  const now=typeof options.now==='function'?options.now:(typeof admissionDeadline?.now==='function'?admissionDeadline.now:Date.now);
  const remaining=admissionDeadline&&typeof admissionDeadline==='object'&&Number.isFinite(admissionDeadline.budgetMs)&&Number.isFinite(admissionDeadline.startMs)
    ?Math.max(0,admissionDeadline.budgetMs-(now()-admissionDeadline.startMs))
    :10000;
  return retryWhileSessionAuthorityLockHeld(attempt,{budgetMs:remaining,now,...(typeof options.sleep==='function'?{sleep:options.sleep}:{})});
}
/** C19I-W236: the queue moved after this admission prepared it (a sibling launch of the same reply admitted its own slice). The admission
 * continues on the fresh queue only when its own row is unchanged and no row new or changed since overlaps its write scope; the registry
 * collision checks under the lock then judge it against the siblings that already published. */
function queueMovedBySiblingOnly(governed,state,admittedSlices){
  if(!Array.isArray(admittedSlices))return false;
  const before=new Map(admittedSlices.map(row=>[row.id,nativeManagedDigest(row)])),own=governed.normalized.slices.find(row=>row.id===state.delivery.sliceId);
  if(!own||before.get(own.id)!==nativeManagedDigest(own))return false;
  return governed.normalized.slices.every(row=>row.id===own.id||before.get(row.id)===nativeManagedDigest(row)||!scopesOverlap(row.writeScope??[],state.delivery.writeScope));
}
function publishNativeAuthorityState(commonDir,name,state,admissionDeadline=null,entered={value:false},admittedSlices=null){
  const checkpoint=createAdmissionCheckpoint(admissionDeadline);
  checkpoint('repository-inspect');
  const repository=inspectSignedDescriptorCustodyRepository(state.root);
  if(repository.commonDir!==commonDir)throw nativeManagedFault('native-authority-common-drift');
  // PF-52: a catalogue left by another plugin version is moved aside before presence is decided.
  checkpoint('registry-migrate');
  if(nativeManagedRegistryPresent(repository))migrateSourceUpdatedSessionAuthorityRegistry({repository});
  if(!nativeManagedRegistryPresent(repository)) {
    if(!state.delivery)return writeExclusive(commonDir,name,state);
    // D44: no production route created the session-authority registry, so the first governed item
    // dispatch in a real repository creates it here (idempotent), then continues on the registry path.
    checkpoint('registry-init');
    const initialized=initializeSessionAuthorityRegistry({repository},createSessionAuthorityParticipantPorts({repository}));
    // C19I-W236: initializeSessionAuthorityRegistry turns a lock a sibling holds into status 'unavailable'; rethrown as the transient lock fault, the surrounding retry waits for it (nothing was written yet).
    if(initialized.status==='unavailable'&&initialized.reason==='SDC-LOCK-HELD: registry-lock-held')throw Object.assign(new Error('registry-lock-held'),{code:'SDC-LOCK-HELD',reason:'registry-lock-held'});
    if(!['initialized','already-initialized'].includes(initialized.status)||!nativeManagedRegistryPresent(repository))throw nativeManagedFault(`item-delivery-registry-initialization-failed (${initialized.reason??initialized.status})`);
  }
  checkpoint('owner');
  const owner=nativeAuthorityOwner(repository),current=nativeManagedCurrentOwner(repository),port=createNativeGoldfishAuthorityProducerPort({repository});
  const handle=Object.freeze({}),operation={handle,name,association:current.association,
    bindingSha256:nativeManagedDigest({repository:{primaryRoot:repository.primaryRoot,commonDir:repository.commonDir},runner:state.runner,sessionId:state.sessionId,correlation:state.toolUseId,dispatchId:state.binding.dispatchId,candidate:state.binding.candidateCommit}),phase:'reserved',sourceFacts:[],pendingSha256:null};
  if(owner.operations.has(name))throw nativeManagedFault('native-authority-duplicate-operation');
  owner.assurance=current.assurance;
  // PF-86: the boundary-independent git read runs before the registry lock; a fault falls back to the in-boundary read.
  let prescan=null;
  let facts=null;
  checkpoint('prescan');
  if(state.delivery){try{const pre=resolveGovernedItemQueue({root:state.root});prescan=prescanCommitIntegratedSlices({repository,governed:pre});facts=prescanAdmissionFacts({repository,governed:pre,dependsOn:pre.status==='required'?(pre.normalized.slices.find(row=>row.id===state.delivery.sliceId)?.dependsOn??[]):[]});}catch{facts=null;}}
  checkpoint('lock-wait');
  return withSessionAuthorityBoundary({repository},boundary=>{
    entered.value=true;
    checkpoint('lock-held');
    if(state.runner==="codex"){state.configuredRoute=configuredNativeCodexRoute(state);state.schema=NATIVE_GOLDFISH_CONFIGURED_HOST_STATE_SCHEMA;}
    if(state.delivery){
      const governed=resolveGovernedItemQueue({root:state.root});
      if(governed.status!=='required')throw nativeManagedFault('item-delivery-queue-drift');
      if(governed.sha256!==state.delivery.queueSha256){
        if(!queueMovedBySiblingOnly(governed,state,admittedSlices))throw nativeManagedFault('item-delivery-queue-drift');
        state.delivery.queueSha256=governed.sha256;
      }
      adoptPrescanInBoundary({boundary,repository,governed,prescan});
      adoptAdmissionFacts({boundary,repository,governed,facts});
      if(current.association.state!=='bound')throw nativeManagedFault('item-delivery-owner-unbound');
      const item=governed.normalized.slices.find(row=>row.id===state.delivery.sliceId);
      if(!item||item.state!=='ready')throw nativeManagedFault('item-delivery-not-ready');
      // PF-49: one integration source for every check of a dispatch — native records united with the D40 commit
      // evidence, as observeGovernedItemIntegrationReadiness reads it for the admission before this. C29 K-37: this
      // in-boundary re-check reads the integrated items' check sources from the commit; the working-tree comparison
      // (a weakened checker refuses) already ran in that observer, which every launch with a dependency passes first.
      // D177: only the item's own dependencies are proven here; the settled set below is computed once per admission.
      checkpoint('integrated-slice-read');
      const integration=readNativeIntegratedSlices({governed,repository,boundary,only:new Set(item.dependsOn)});
      const integratedIds=new Set([...integration.integrated,...memoPerAdmission(boundary,JSON.stringify(['commit-integrated',governed.sha256,repository.candidate.commit]),()=>readOrchestratorCommitIntegratedSlices({root:repository.primaryRoot,candidateCommit:repository.candidate.commit,slices:governed.normalized.slices}))]);
      const heldIds=item.dependsOn.filter(id=>!integratedIds.has(id));
      if(heldIds.length)throw Object.assign(nativeManagedFault(`item-delivery-integration-dependency-held: ${heldDependencyReason(heldIds,governed.normalized.slices)}`),{repair:heldDependencyRepair()});
      const agy=readAgyAuthorityInventory({repository,namespaceIds:['registered-opaque-context-lifetimes']});
      const agyPort=createAgyFamilyDispatchAuthorityProducerPort({repository});
      const agyProducer=inspectSourceOwnedSessionAuthorityProducerRecord({boundary,producerPort:agyPort});
      const agyReleased=new Set(agyProducer.record.members.map(row=>inspectSourceOwnedSessionAuthorityMemberRecord({boundary,producerPort:agyPort,memberRef:row.memberRef}).record).filter(row=>row.phase==='released').map(row=>row.bindingSha256));
      const rank={'reserved':0,'armed':1,'running':2,'terminal-observed':3},latest=new Map();
      for(const row of agy.entries.filter(value=>value.value?.basis?.itemDelivery)) {
        const prior=latest.get(row.value.operationId);
        if(!prior||(rank[row.value.phase]??0)>(rank[prior.value.phase]??0)||row.value.phase===prior.value.phase&&(row.value.revision??0)>(prior.value.revision??0))latest.set(row.value.operationId,row);
      }
      // D51 (2): a reservation whose slice is integrated (native record or D40/D40b commit evidence) or cancelled no longer collides.
      checkpoint('collision-check');
      const settled=readSettledItemSliceIds({repository,boundary,governed});
      // D205: the same item or criterion alone no longer refuses; only the same slice or an overlapping write scope does.
      for(const entry of [...latest.values()].filter(row=>!agyReleased.has(row.value.bindingSha256)&&!settled.has(row.value.basis.itemDelivery.sliceId))) {
        const pending=entry.value.basis.itemDelivery;
        const collision=itemReservationCollision({sliceId:pending.sliceId,writeScope:pending.writeScope},{sliceId:state.delivery.sliceId,writeScope:state.delivery.writeScope});
        if(collision)throw reservationFault(itemReservationCollisionReason(collision),pending.sliceId);
      }
      const inventory=nativeAuthorityScan(owner);
      for(const entry of inventory.entries.filter(row=>row.relativePath.startsWith('pending-'))){
        const pending=effectiveNativePendingState(inventory,entry);
        if(integration.releasedPendingHashes.includes(entry.sourceFact.sha256))continue;
        // A terminal report alone frees no item reservation; a native release, the slice's
        // integration by commit evidence, or its cancellation does (D51 (2)).
        if(settled.has(pending.delivery?.sliceId))continue;
        const collision=itemReservationCollision({sliceId:pending.delivery?.sliceId,writeScope:pending.delivery?.writeScope??pending.binding?.allowedPaths??[]},{sliceId:state.delivery.sliceId,writeScope:state.delivery.writeScope});
        if(collision)throw reservationFault(itemReservationCollisionReason(collision),pending.delivery?.sliceId);
      }
    }
    // PF-55: every check that can still refuse runs before the registry member is reserved, so a
    // refused dispatch leaves no orphaned reserved member behind.
    if(state.binding.itemDelivery){
      checkpoint('mint');
      const authority=mintNativeConcurrentAuthority({repository,boundary,allowedPaths:state.binding.allowedPaths,scopePaths:[...state.binding.allowedPaths,...(state.binding.itemDelivery?.checks??[]).flatMap(check=>[check.path,...check.dependencies])],baseCommit:state.binding.candidateCommit,ownPendingSha256:null});
      try {checkpoint('baseline-capture');const captured=captureSourceOwnedNativeHostCommitBaseline({root:state.root,candidateCommit:state.binding.candidateCommit,resultPath:state.resultPath,authority});if(!captured.ok)throw baselineFault(captured);state.baseline=captured.baseline;}
      finally{nativeConcurrentAuthorities.delete(authority);}
    }
    // Productive native delivery publishes its bounded Source-owned receipts here.
    // Prepare the empty directory before launch/authoring; no product bytes or baseline waiver.
    if(state.delivery){const evidencePath=join(repository.primaryRoot,"evidence");let present;try{present=lstatSync(evidencePath);}catch(error){if(error.code!=="ENOENT")throw error;mkdirSync(evidencePath,{mode:0o700});present=lstatSync(evidencePath);}if(!present.isDirectory()||present.isSymbolicLink()||realpathSync(evidencePath)!==evidencePath)throw nativeManagedFault("native-evidence-parent-unsafe");}
    checkpoint('reserve');
    nativeAuthorityOperations.set(handle,{owner,operation});owner.operations.set(name,operation);
    const reserved=reserveSessionAuthorityMember({boundary,producerPort:port,association:operation.association,operationHandle:handle});
    operation.memberHandle=reserved.memberHandle;operation.memberRef=reserved.memberRef;
    const stored=writeExclusive(commonDir,name,state);operation.pendingSha256=stored.sha256;operation.phase='armed';
    writeExclusive(commonDir,`authority-owner-${stored.sha256}.json`,{schema:'pipeline.native-goldfish-authority-owner.v1',pendingSha256:stored.sha256,association:operation.association,bindingSha256:operation.bindingSha256});
    const advanced=advanceSessionAuthorityMember({boundary,producerPort:port,memberHandle:operation.memberHandle,expectedMemberRef:operation.memberRef,operationHandle:handle});operation.memberRef=advanced.memberRef;
    return stored;
  });
}
function publishNativeCodexAuthorityAssociation(commonDir,name,association){
  const pending=readPrivate(commonDir,association.pendingFile),repository=inspectSignedDescriptorCustodyRepository(pending.value.root);
  if(!nativeManagedRegistryPresent(repository))return writeExclusive(commonDir,name,association);
  const owner=nativeAuthorityOwner(repository);nativeAuthorityScan(owner);const operation=owner.operations.get(association.pendingFile);
  if(!operation||operation.pendingSha256!==association.pendingSha256)throw nativeManagedFault('native-start-recovery-required');
  const port=createNativeGoldfishAuthorityProducerPort({repository});
  return withSessionAuthorityBoundary({repository},boundary=>{
    recoverNativeAuthorityOperation({repository,owner,operation,port,boundary});
    const stored=writeExclusive(commonDir,name,association);operation.phase='running';
    const advanced=advanceSessionAuthorityMember({boundary,producerPort:port,memberHandle:operation.memberHandle,expectedMemberRef:operation.memberRef,operationHandle:operation.handle});operation.memberRef=advanced.memberRef;return stored;
  });
}
function recoverNativeAuthorityOperation({repository,owner,operation,port,boundary}){
  if(operation.memberHandle)return;
  const producer=inspectSourceOwnedSessionAuthorityProducerRecord({boundary,producerPort:port});
  // w237: one stateRead for all members (D182's batched form, the same rows and the same refusal for a ref that is not current) instead of one per member.
  const matches=inspectSourceOwnedSessionAuthorityMemberRecords({boundary,producerPort:port,memberRefs:producer.record.members.map(row=>row.memberRef)})
    .filter(row=>row.record.bindingSha256===operation.bindingSha256&&row.record.phase!=='released');
  if(matches.length!==1)throw nativeManagedFault('native-authority-recovery-member');
  const recovered=recoverSessionAuthorityMember({boundary,producerPort:port,operationHandle:operation.handle,expectedMemberRef:matches[0].memberRef});
  operation.memberHandle=recovered.memberHandle;operation.memberRef=recovered.memberRef;
}
// C19K-W246: a sibling stop's host commit can move HEAD between the repository this call was handed and its first read of it (the second stop of a pair starts
// while its sibling is inside the commit). Nothing has been written then, so it is looked at again on a fresh inspection, unless the advance touches this
// slice's write scope, check or dependency paths: that is refused by name, as at the commit.
export function prepareNativeGoldfishAuthorityTerminal(input){
  let {repository}=input;
  for(let attempt=1;;attempt+=1){
    try{return prepareNativeGoldfishAuthorityTerminalOnce({...input,repository});}
    catch(error){
      if(error?.reason!=='native-managed-repository-drift'||attempt>=NATIVE_BOUNDARY_REBIND_LIMIT)throw error;
      const root=repository.primaryRoot,fresh=inspectSignedDescriptorCustodyRepository(root),read=nativeAuthorityScan(nativeAuthorityOwner(fresh));
      const entry=read.entries.find(row=>row.sourceFact.sha256===input.pendingSha256&&row.relativePath.startsWith('pending-'));
      if(entry){
        const binding=effectiveNativePendingState(read,entry).binding;
        if(nativeCommitAdvanceTouches(root,binding.candidateCommit,fresh.candidate?.commit,[...binding.allowedPaths,...(binding.itemDelivery?.checks??[]).flatMap(check=>[check.path,...check.dependencies])]))throw nativeManagedFault('native-concurrent-advance-touches-scope');
      }
      repository=fresh;
    }
  }
}
function prepareNativeGoldfishAuthorityTerminalOnce({repository,pendingSha256,generationOf=null,lockWait=null}){
  if(!nativeManagedRegistryPresent(repository))return {status:'legacy-unregistered'};
  const owner=nativeAuthorityOwner(repository);nativeAuthorityScan(owner);
  const operation=[...owner.operations.values()].find(o=>o.pendingSha256===pendingSha256);
  if(!operation)throw nativeManagedFault('native-authority-terminal-pending-missing');
  const port=createNativeGoldfishAuthorityProducerPort({repository});
  const recover=boundary=>{recoverNativeAuthorityOperation({repository,owner,operation,port,boundary});return {status:'held'};};
  // w237 (O10): the recovery only reads the registry and mints an in-process member handle (recoverSessionAuthorityMember writes nothing), so it runs
  // under the read scope. The handle carries the member ref it read; the advance and the release that use it are compare-and-swap on that ref under
  // the lock, so a registry that moved in between is refused there, as it was when this ran in its own earlier boundary. A scope that cannot answer
  // takes the exclusive boundary as before; a handle minted by an attempt that failed is forgotten first.
  const forget=()=>{operation.memberHandle=undefined;operation.memberRef=undefined;};
  try{forget();return withStopReadScope({repository,generationOf,lockWait},boundary=>{forget();return recover(boundary);}).result;}
  catch{forget();}
  return withSessionAuthorityBoundary({repository},recover);
}
/** A lock-free scan of the native namespace on the repository as it is now; a sibling stop's host commit that lands between the inspection and the scan is read again. */
function nativeAuthorityScanCurrent(root) {
  for(let attempt=1;;attempt+=1){
    const repository=inspectSignedDescriptorCustodyRepository(root),owner=nativeAuthorityOwner(repository);
    try{return {repository,owner,read:nativeAuthorityScan(owner)};}
    catch(error){if(attempt>=4||error?.reason!=='native-managed-repository-drift')throw error;}
  }
}
export function completeNativeGoldfishAuthority({repository:given,terminalHandle,lockWait=null}){
  // C19J-W242: a sibling stop of the same reply may commit while this one waits for a lock or runs its checks, so the repository this call was handed is not
  // the one it can use for long. Every boundary below is opened on a freshly inspected repository (withCurrentRepositoryBoundary), and the item checks run against
  // this stop's own delivery commit, which stays an ancestor of HEAD after the sibling's commit lands on top of it.
  const repository=inspectSignedDescriptorCustodyRepository(given.primaryRoot);
  // w237: the two write boundaries below wait for a lock a sibling holds (bounded, only a refusal before the callback ran), because the stop's
  // reads no longer do: the first lock the stop meets after its read phase is the one of its first write.
  const writeBoundary=callback=>retryWhileSessionAuthorityLockHeld(entered=>withCurrentRepositoryBoundary(repository.primaryRoot,(boundary,current)=>{entered.value=true;return callback(boundary,current);}),
    {budgetMs:nativeStopWaitBudgetMs(),...(lockWait??{})});
  const terminal=inspectNativeGoldfishAuthorityTerminal({repository,terminalHandle}),owner=nativeAuthorityOwner(repository);
  nativeAuthorityScan(owner);const operation=[...owner.operations.values()].find(o=>o.pendingSha256===terminal.pendingSha256);
  if(!nativeManagedRegistryPresent(repository))return {status:'legacy-unregistered'};
  if(!operation?.memberHandle)throw nativeManagedFault('native-authority-recovery-required');
  const port=createNativeGoldfishAuthorityProducerPort({repository});
  // C19L-W251: the in-boundary re-read (w246) repeats a call against the SAME boundary, whose snapshot a sibling's release can leave stale, so a
  // pair still ended in NGHF-AUTHORITY-TERMINAL-RELEASE-EXCEPTION (domain-membership-race, reference-preimage-changed, an unknown sibling entry)
  // after both commits had landed. The whole write boundary is now repeated a bounded number of times on a fresh boundary; what an earlier round
  // already did is not repeated (the terminal file is written once, the member is advanced once and its new reference kept).
  let terminalWritten=false,advancedRef=null;
  const completed=nativeBoundaryRounds(()=>writeBoundary((boundary,repository)=>{
    if(!terminalWritten){writeExclusive(repository.commonDir,`authority-terminal-${terminal.pendingSha256}.json`,{schema:'pipeline.native-goldfish-authority-terminal.v1',pendingSha256:terminal.pendingSha256,bindingSha256:operation.bindingSha256,
      terminalAssociationSha256:terminal.terminalAssociationSha256,observationSha256:terminal.observationSha256,recordSha256:terminal.recordSha256});terminalWritten=true;}
    // C19K-W246: a sibling stop writing its own post-commit files while this one advances or releases changes the registry domain under the read
    // (domain-membership-race) or makes this process's view of the sibling's operation stale (native-authority-member-drift). Both are refused before this
    // call commits anything, so the view is re-read and the call repeated a bounded number of times; a real conflict still ends in the same named refusal.
    const reread=call=>{for(let attempt=1;;attempt+=1){try{return call();}catch(error){
      if(attempt>=NATIVE_BOUNDARY_REBIND_LIMIT||!['native-authority-member-drift','domain-membership-race'].includes(error?.reason))throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,50*attempt);nativeAuthorityScan(owner);}}};
    if(advancedRef===null){operation.phase='terminal-observed';const advanced=reread(()=>advanceSessionAuthorityMember({boundary,producerPort:port,memberHandle:operation.memberHandle,expectedMemberRef:operation.memberRef,operationHandle:operation.handle}));operation.memberRef=advanced.memberRef;advancedRef=advanced.memberRef;}
    else operation.memberRef=advancedRef;
    const [inventory]=readNativeManagedInventory(repository,'native-goldfish');
    if(inventory.entries.find(row=>row.sourceFact.sha256===terminal.pendingSha256)?.value.delivery)
      return {status:'integration-pending',code:'NGHS-ITEM-RESERVATION-HELD',memberRef:operation.memberRef};
    return reread(()=>releaseSessionAuthorityMember({boundary,producerPort:port,memberHandle:operation.memberHandle,expectedMemberRef:operation.memberRef,terminalHandle}));
  }),()=>nativeAuthorityScan(owner),{budgetMs:nativeStopWaitBudgetMs()});
  if(completed.status!=='integration-pending')return completed;
  const inventory=nativeAuthorityScanCurrent(repository.primaryRoot).read,pending=inventory.entries.find(row=>row.sourceFact.sha256===terminal.pendingSha256)?.value;
  if(!pending?.binding.itemDelivery)return completed;
  const deliveryTree=terminal.commit?git(repository.primaryRoot,['rev-parse','--verify',`${terminal.commit}^{tree}`]):null;
  const candidate=deliveryTree?{commit:terminal.commit,tree:deliveryTree}:inspectSignedDescriptorCustodyRepository(repository.primaryRoot).candidate;
  const checks=executeGovernedItemDeliveryChecks({root:repository.primaryRoot,itemDelivery:pending.binding.itemDelivery,candidate,baseCommit:pending.binding.candidateCommit});
  if(checks.status!=='observed')return {...completed,checkStatus:checks};
  return writeBoundary((boundary,repository)=>{
    const current=nativeManagedCurrentOwner(repository);
    if(nativeManagedDigest(current.association)!==nativeManagedDigest(operation.association)||current.association.state!=='bound')throw ownerFault('native-item-check-owner',{repository,operation,current,sliceId:pending.delivery?.sliceId});
    const evidence=inspectGovernedItemDeliveryChecks({root:repository.primaryRoot,handle:checks.handle,candidate,itemDelivery:pending.binding.itemDelivery});
    writeExclusive(repository.commonDir,`authority-check-${terminal.pendingSha256}.json`,{schema:'pipeline.native-goldfish-item-check.v1',pendingSha256:terminal.pendingSha256,bindingSha256:operation.bindingSha256,evidence});
    const refreshed=refreshSourceOwnedDispatchAuthorityMember({boundary,producerPort:port,memberHandle:operation.memberHandle,expectedMemberRef:operation.memberRef,operationHandle:operation.handle});
    operation.memberRef=refreshed.memberRef;
    return {...completed,memberRef:operation.memberRef,checkStatus:{status:'observed',code:checks.code,verdict:evidence.verdict}};
  });
}

/** The re-grounding line for a readback that observed no owners. The first governed dispatch creates the registry (D44), and a plugin update or a repair moves it aside, so its absence blocks nothing. */
export function itemDeliveryUnobservedLine(code){
  return code==='SQ-ITEM-REGISTRY-UNAVAILABLE'
    ?'Item delivery: no session-authority registry exists yet, so no owner is recorded. The next governed dispatch creates it; nothing is blocked.'
    :`Item delivery: ${code}; ownership readback required before productive admission.`;
}

/** Bounded readback; producer references come from the actual authority owner. */
export function inspectNativeGoldfishItemDelivery({root}={}) {
  try {
    const governed=resolveGovernedItemQueue({root});
    if(governed.status!=='required')return governed;
    const repository=inspectSignedDescriptorCustodyRepository(root);
    if(!nativeManagedRegistryPresent(repository))return {status:'refused',code:'SQ-ITEM-REGISTRY-UNAVAILABLE'};
    const port=createNativeGoldfishAuthorityProducerPort({repository});
    return withSessionAuthorityBoundary({repository},boundary=>{
      const producer=inspectSourceOwnedSessionAuthorityProducerRecord({boundary,producerPort:port});
      const [inventory]=readNativeManagedInventory(repository,'native-goldfish');
      const members=producer.record.members.map(row=>inspectSourceOwnedSessionAuthorityMemberRecord({boundary,producerPort:port,memberRef:row.memberRef}));
      const items=inventory.entries.filter(row=>row.relativePath.startsWith('pending-')&&row.value.delivery).map(row=>{
        const pendingSha256=row.sourceFact.sha256,operation=[...nativeAuthorityOwner(repository).operations.values()].find(value=>value.pendingSha256===pendingSha256);
        const member=members.find(value=>value.record.bindingSha256===operation?.bindingSha256);
        const terminal=inventory.entries.find(value=>value.relativePath===`authority-terminal-${pendingSha256}.json`);
        const check=nativeItemQualifications(inventory,pendingSha256).latest;
        const integration=inventory.entries.find(value=>value.relativePath===`authority-integration-${pendingSha256}.json`);
        const checkpoints=inventory.entries.filter(value=>value.relativePath.startsWith(`authority-checkpoint-${pendingSha256}-`)).sort((a,b)=>b.value.revision-a.value.revision);
        return {itemId:row.value.delivery.itemId,dispatchId:row.value.binding.dispatchId,pendingSha256,
          phase:integration&&member?.record.phase==='released'?'integrated':check?`integration-pending-${check.value.evidence.verdict}`:terminal?'integration-pending-unqualified':'active',
          memberRef:member?.memberRef??member?.record.memberRef??operation?.memberRef??null,
          checkRef:check?.sourceFact??null,integrationRef:integration?.sourceFact??null,
          writeScope:effectiveNativePendingState(inventory,row).delivery.writeScope,scopeRef:nativeScopeAmendments(inventory,row,operation).at(-1)?.sourceFact??null,
          checkpoint:checkpoints[0]?.value.checkpoint??null,checkpointRef:checkpoints[0]?.sourceFact??null};
      });
      return {status:'observed',producerRef:producer.producerRef??producer.ref??null,items};
    });
  } catch {return {status:'refused',code:'SQ-ITEM-OWNER-READBACK-UNAVAILABLE'};}
}

/** Shipped productive-course default. Environment config cannot disable it. */
export function resolveGovernedItemQueue({ root } = {}) {
  const refused = code => ({ status: "refused", code,
    repair: "Restore the approved feature's valid v2 slice-queue.json through the governed course writer; legacy delivery evidence requires explicit migration." });
  try {
    const physical = realpathSync(resolve(root));
    if (!observeGovernanceScope({ rootDir: physical }).requiresEnforcement) return { status: "not-applicable", code: "SQ-NO-GOVERNANCE" };
    const authority = resolveProjectAuthorityPaths({ rootDir: physical });
    if (authority.status !== "ready") return refused("SQ-AUTHORITY-UNAVAILABLE");
    const readBounded = path => {
      const info = lstatSync(path);
      if (info.isFile() && !info.isSymbolicLink() && info.size > SLICE_QUEUE_MAX_BYTES)
        throw Object.assign(new Error("too large"), { code: "SQ-DELIVERY-QUEUE-TOO-LARGE" });
      if (!info.isFile() || info.isSymbolicLink() || realpathSync(path) !== path) throw new Error("unsafe");
      const fd=openSync(path,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
      try {
        const opened=fstatSync(fd),bytes=readFileSync(fd),after=fstatSync(fd),current=lstatSync(path);
        for(const key of ['dev','ino','mode','nlink','size','mtimeMs','ctimeMs'])
          if(opened[key]!==info[key]||after[key]!==opened[key]||current[key]!==opened[key])throw new Error("drift");
        if(bytes.length!==opened.size)throw new Error("size");
        return bytes.toString('utf8');
      }finally{closeSync(fd);}
    };
    const state = parseStrictJson(readBounded(join(physical, authority.state)));
    if (state.schema !== "pipeline.state.v0") return refused("SQ-STATE-INVALID");
    if (!state.activeFeature) return { status: "not-applicable", code: "SQ-NO-APPROVED-COURSE" };
    if(typeof state.planApproved!=='boolean')return refused('SQ-STATE-INVALID');
    if(state.planApproved!==true)return {status:'not-applicable',code:'SQ-NO-APPROVED-COURSE'};
    const plan = state.activeFeature.planPath;
    if (typeof plan !== "string" || !normalizeScope(plan).ok || plan.startsWith("/")) return refused("SQ-PLAN-PATH-INVALID");
    const location = sliceQueueLocation({ root: physical, planDir: dirname(plan) }), path = location.handoverAbs;
    if (relative(physical, path).startsWith("..")) return refused("SQ-PLAN-PATH-INVALID");
    let bytes, source;
    // AC-108: the working copy under the Git common directory, else the handover copy byte-identical; a read never writes.
    try { source = readSliceQueueSource(location, { maxBytes: SLICE_QUEUE_MAX_BYTES }); bytes = source.bytes; }
    catch (error) {
      // Only a missing file is an absent course. An unsafe, drifting or unreadable file keeps failing closed below.
      if (error?.code === "ENOENT") return { status: "refused", code: "SQ-DELIVERY-COURSE-ABSENT",
        // G20-62: the repair named the internal writer function; a Codex session imported it into a scratch script, which the
        // writer refuses outside a dispatch admission (SDC-AUTHORITY-UNAVAILABLE), and stayed stuck for hours.
        repair: "The approved feature has no delivery course (slice-queue.json) yet. The dispatch admission writes it from the first item: build that item's briefing with dispatch-briefing.mjs build (its binding carries the item delivery: criterion locator and check paths) and dispatch it through the runner's native route (Claude Agent; Antigravity prepare then invoke_subagent; Codex prepare then spawn_agent). On Codex no hook admits spawn_agent (Codex runs no PreToolUse hook for it), so the admission is run by hand before it: write the briefing with dispatch-briefing.mjs build --out scratch/<briefing>.md, then node " + CODEX_PREPARE_SCRIPT + " prepare --root <repository-root> --briefing scratch/<briefing>.md (it writes the course, the route record and the pending state, or refuses with the guard's code and repair), then spawn_agent with exactly the arguments it prints. The course writer runs only inside that admission; never call it from a script." };
      throw error;
    }
    const queue = parseStrictJson(bytes.toString("utf8"));
    if (queue.schema !== ITEM_QUEUE_SCHEMA) return refused("SQ-DELIVERY-MIGRATION-REQUIRED");
    const validated = validateSliceQueue(queue);
    if (!validated.ok || queue.feature !== state.activeFeature.id) return refused("SQ-DELIVERY-QUEUE-INVALID");
    return { status: "required", code: "SQ-DELIVERY-REQUIRED", path: relative(physical, path).replaceAll("\\", "/"), workingPath: location.workingPath,
      source: source.source, handoverConflict: source.handoverConflict,
      sha256: source.sha256, queue, normalized: validated.queue };
  } catch (error) {
    if (error?.code === "SQ-DELIVERY-QUEUE-TOO-LARGE") return { status: "refused", code: error.code,
      repair: "The delivery course or State file exceeds the slice-queue size bound; it is not truncated or edited by hand. Report it to the PO for a governed compaction." };
    return refused("SQ-DELIVERY-STATE-UNAVAILABLE");
  }
}


/** Bounded retry for a transiently held Session Authority lock (SDC-LOCK-HELD is thrown, not returned).
 * Only a refusal raised before the callback ran is retried; the same code is rethrown when the budget ends. */
const WINDOWS_AUTHORITY_RACE_RETRIES=4;
export function retryWhileSessionAuthorityLockHeld(attempt,{budgetMs=10000,sleep=ms=>Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,ms),now=()=>Date.now(),onWait=null,retryBindingChange=false}={}) {
  const deadline=now()+budgetMs;let delay=25,windowsRaces=0;
  for(;;){
    const entered={value:false};
    try{return attempt(entered);}
    catch(error){
      // C18-1C: a sibling stop holding the registry also surfaces as SDC-AUTHORITY-UNAVAILABLE / state-push-owner-unavailable.
      // C19L-W250: a sibling's host commit that moves HEAD between this attempt's repository inspection and its boundary entry makes the registry
      // refuse SDC-ROOT repository-binding-changed before the boundary opened. Opted in by the stop's pending read only: every attempt inspects the
      // repository afresh, so the retry binds the moved HEAD; a refusal after the boundary opened (`entered`) is still reported, not repeated.
      const transient=error?.code==='SDC-LOCK-HELD'||(error?.code==='SDC-AUTHORITY-UNAVAILABLE'&&error?.reason==='state-push-owner-unavailable')
        ||(retryBindingChange===true&&error?.code==='SDC-ROOT'&&error?.reason==='repository-binding-changed');
      // Live 2026-11-08 (native Windows, five starts in one reply): two launches were refused WIN-AUTH-CAS / WIN-AUTH-OPEN before their boundary opened, while a
      // sibling rewrote the registry. Seen from outside the lock that is a concurrent replace, so a few retries bind the new file; a lasting cause still surfaces.
      const windowsRace=error?.code==='SDC-AUTHORITY-UNAVAILABLE'&&(error?.reason==='WIN-AUTH-CAS'||error?.reason==='WIN-AUTH-OPEN')&&windowsRaces<WINDOWS_AUTHORITY_RACE_RETRIES;
      if(!(transient||windowsRace)||entered.value||now()+delay>deadline)throw error;
      if(!transient)windowsRaces+=1;
      if(typeof onWait==='function'){try{onWait(error,delay);}catch{/* a diagnostic never changes the wait */}}
      sleep(delay);delay=Math.min(delay*2,1000);
    }
  }
}

/** A briefing candidate older than the current checkout still admits when the checkout only advanced
 * through commits that touch none of the item's scope, check or dependency paths. */
export function candidateAdvancedDisjointly(physical,candidate,repository,paths) {
  try{
    const from=candidate?.commit,head=repository.candidate?.commit;
    if(typeof from!=='string'||!/^[0-9a-f]{40,64}$/u.test(from)||typeof head!=='string')return false;
    const git=args=>spawnSync('git',['-C',physical,...args],{env:agyHostGitEnvironment(),shell:false,timeout:10000,maxBuffer:4*1024*1024});
    const ancestor=git(['merge-base','--is-ancestor',from,head]);
    if(ancestor.error||ancestor.status!==0)return false;
    const diff=git(['diff','--name-only','-z',from,head]);
    if(diff.error||diff.status!==0)return false;
    const changed=Buffer.from(diff.stdout).toString('utf8').split('\0').filter(Boolean);
    return changed.every(file=>paths.every(path=>!scopesOverlap(path,file)));
  }catch{return false;}
}

const SHARED_CRITIC_ID='BATCH-CRITIC';
const CRITIC_DELIVERY_KEYS='baseCommit,criteria,itemId';
/** An item-owned queue (lib/slice-queue.mjs) gives every slice a v2 delivery binding, the shared critic included.
 * The critic is not an item, so it carries the basic shape {itemId,baseCommit,criteria}: the de-duplicated
 * criteria of the slices it covers (the validator allows 1..64 unique safe ids). */
function criticDeliveryCriteria(covered,known,fallback) {
  const ids=[];
  // ADR-0097: a maintenance slice has no criterion; it contributes its slice id, never a Spec criterion.
  for(const list of [...known,...covered.map(row=>isMaintenanceDelivery(row.delivery)?[row.id]:row.delivery?.criteria)])
    for(const id of Array.isArray(list)?list:[])if(typeof id==='string'&&isSafeTaskId(id)&&!ids.includes(id))ids.push(id);
  return (ids.length?ids:fallback).slice(0,64);
}

/** Orders a slice after every other live slice it overlaps (only the slice being admitted is edited)
 * and keeps one shared critic slice covering every critical-path slice. The shared critic gets a valid
 * basic delivery bound to the admitting candidate; an existing critic keeps its own shape and base
 * commit, gains the basic binding only when it has none, and has its criteria extended. */
export function orderAndCoverAdmittedSlice(raw,sliceId,baseCommit) {
  const slices=raw.slices,mine=slices.find(row=>row.id===sliceId);
  const reaches=(from,to,seen=new Set())=>{if(from===to)return true;if(seen.has(from))return false;seen.add(from);return (slices.find(row=>row.id===from)?.dependsOn??[]).some(dep=>reaches(dep,to,seen));};
  for(const other of slices){
    if(other===mine||other.state==='cancelled'||other.tier==='critic'||(mine.dependsOn??[]).includes(other.id))continue;
    if(!scopesOverlap(mine.writeScope,other.writeScope)||reaches(other.id,mine.id))continue;
    mine.dependsOn=[...(mine.dependsOn??[]),other.id];
  }
  const critical=slices.filter(row=>row.state!=='cancelled'&&row.tier!=='critic'&&(row.writeScope??[]).some(path=>typeof path==='string'
    &&DEFAULT_CRITICAL_PATH_PATTERNS.some(source=>new RegExp(source,'iu').test(path.trim().replaceAll('\\','/')))));
  if(!critical.length)return;
  const critic=slices.find(row=>row.tier==='critic'&&row.state!=='cancelled'&&row.id===SHARED_CRITIC_ID)??slices.find(row=>row.tier==='critic'&&row.state!=='cancelled');
  const fallback=Array.isArray(mine.delivery?.criteria)&&mine.delivery.criteria.length?mine.delivery.criteria:[sliceId];
  if(critic){
    critic.dependsOn=[...new Set([...(critic.dependsOn??[]),...critical.filter(row=>!reaches(row.id,critic.id)).map(row=>row.id)])];
    const held=critic.delivery;
    if(held===undefined)critic.delivery={itemId:SHARED_CRITIC_ID,baseCommit,criteria:criticDeliveryCriteria(critical,[],fallback)};
    else if(held!==null&&typeof held==='object'&&!Array.isArray(held)&&Object.keys(held).sort().join(',')===CRITIC_DELIVERY_KEYS)
      critic.delivery={...held,criteria:criticDeliveryCriteria(critical,[held.criteria],fallback)};
    return;
  }
  slices.push({id:SHARED_CRITIC_ID,title:'Shared batch Critic review',state:'ready',dependsOn:critical.map(row=>row.id),writeScope:[],tier:'critic',
    tierReason:'Critical-path write scope in this batch needs one shared independent Critic review.',commitMode:'diff-only',loadClass:'light',
    delivery:{itemId:SHARED_CRITIC_ID,baseCommit,criteria:criticDeliveryCriteria(critical,[],fallback)}});
}

/** Automatic approved-course continuation. Selection metadata cannot approve a
 * plan or mint a requester; the Source observers and original bytes do both
 * checks before any lifecycle write under the existing authority lock. */
export function prepareGovernedItemQueue({root,itemDelivery,candidate,writeScope,admissionDeadline=null,publishRetry}={}) {
  try {
    // Critic F1 (PF-47): every refusal names its cause and the repair, so the guard never falls back to a transport text.
    const regenerate='regenerate the binding at the current HEAD with dispatch-briefing.mjs binding and paste its block unchanged';
    if(!validateItemDeliveryBriefing(itemDelivery).ok)return {status:'refused',code:'SQ-ITEM-BINDING-INVALID',reason:'the binding block carries no valid item delivery briefing',repair:regenerate};
    const physical=realpathSync(resolve(root));
    if(!observeGovernanceScope({rootDir:physical}).requiresEnforcement)return {status:'not-applicable',code:'SQ-NO-GOVERNANCE'};
    const repository=inspectSignedDescriptorCustodyRepository(physical);
    if(nativeManagedDigest(candidate)!==nativeManagedDigest(repository.candidate)
      &&!candidateAdvancedDisjointly(physical,candidate,repository,[...(Array.isArray(writeScope)?writeScope:[]),...itemDelivery.checks.flatMap(check=>[check.path,...check.dependencies])]))
      return {status:'refused',code:'SQ-ITEM-CANDIDATE-DRIFT',reason:`the binding names candidate ${String(candidate?.commit).slice(0,12)}, HEAD is ${String(repository.candidate?.commit).slice(0,12)}, and the commits between touch its paths`,repair:regenerate};
    if(!Array.isArray(writeScope)||!writeScope.length||writeScope.some(path=>!normalizeScope(path).ok||!itemDelivery.checks.some(check=>check.dependencies.includes(path))))
      return {status:'refused',code:'SQ-ITEM-SCOPE-INVALID',reason:'an allowed path is missing, not repository-relative, or not a dependency of the item check',repair:regenerate};
    // E4 (Windows 19g measurement): a second launch in the same reply met the first launch's lock here and gave up after the 10 s default,
    // although the admission deadline had minutes left. With an admission deadline the wait is what remains of it (retryPublishWhileLockHeld).
    return retryPublishWhileLockHeld(entered=>withSessionAuthorityBoundary({repository},()=>{
      entered.value=true;
      const current=nativeManagedCurrentOwner(repository);
      if(current.association.state!=='bound')throw nativeManagedFault('item-course-requester-unavailable');
      const approval=observeCurrentPlanApprovalForCalibration({rootDir:physical});
      if(approval.status!=='eligible')return {status:'refused',code:approval.code,reason:`the current plan approval is ${approval.status} (${approval.code}${approval.detail?`: ${approval.detail}`:''})`,
        repair:approval.repair??staleApprovalRepair(approval.code)};
      const paths=resolveProjectAuthorityPaths({rootDir:physical});
      if(paths.status!=='ready')throw nativeManagedFault('item-course-authority-unavailable');
      const stateBytes=readFileSync(join(physical,paths.state)),state=parseStrictJson(stateBytes);
      if(digest(stateBytes)!==approval.stateSha256||!state.activeFeature?.id||!state.planSubmission?.specPath)throw nativeManagedFault('item-course-state-drift');
      const maintenance=isMaintenanceDelivery(itemDelivery);
      const locator=maintenance?null:itemDelivery.criterionLocator;
      const bindingKey=itemDeliveryBindingKey(itemDelivery);
      let source=null,redProof=null;
      if(maintenance){
        // ADR-0097 (D249): no criterion. The scope is narrow, the check was observed red at this candidate, and it was red before the feature
        // (a pre-approval red Verify receipt, else the PO's acknowledgement). Every proof is derived here, never taken from the briefing.
        const check=itemDelivery.checks[0];
        const scope=maintenanceScopeRefusal(writeScope);
        if(scope)return {status:'refused',code:scope.code,reason:scope.reason,repair:scope.repair};
        const observation=readMaintenanceRedObservation({commonDir:repository.commonDir,check,candidate});
        if(observation===null||!observation.red||observation.featureId!==state.activeFeature.id)return {status:'refused',code:'SQ-MAINTENANCE-RED-UNOBSERVED',
          reason:`no red observation of ${describeMaintenanceCheck(check)} exists at candidate ${String(candidate.commit).slice(0,12)}`,repair:`observe the check at the clean HEAD first: node ${MAINTENANCE_RED_CHECK_SCRIPT} observe --root <repo> --check ${maintenanceCheckSpelling(check)} (it runs the check and records the result), then ${regenerate}`};
        redProof=maintenanceRedProof({commonDir:repository.commonDir,root:physical,featureId:state.activeFeature.id,approvalSha256:approval.approvalSha256,
          approvalCommit:planApprovalCommit({root:physical,state}),check});
        if(redProof===null)return {status:'refused',code:'SQ-MAINTENANCE-RED-UNPROVEN',reason:`nothing proves that ${describeMaintenanceCheck(check)} was red before the feature`,repair:maintenanceAcknowledgementRepair()};
        redProof=redProof.kind==='verify-receipt'?{kind:'verify-receipt',ref:redProof.ref}:{kind:'po-acknowledgement',ref:redProof.ref,mode:redProof.mode,label:redProof.label};
      } else {
        source=approval.sourceRefs.find(ref=>ref.path===locator.sourcePath&&ref.sha256===locator.sourceSha256);
        if(!source||locator.sourcePath!==state.planSubmission.specPath)throw nativeManagedFault('item-course-original-unbound');
        const sourcePath=join(physical,source.path),sourceInfo=lstatSync(sourcePath);
        if(sourceInfo.isSymbolicLink()||!sourceInfo.isFile()||realpathSync(sourcePath)!==sourcePath)throw nativeManagedFault('item-course-original-unsafe');
        const sourceBytes=readFileSync(sourcePath);
        const criterion=parseAcceptedCriticCriterion({sourceBytes,locator,packageContext:{featureId:state.activeFeature.id,sourceBindings:[{path:source.path,sha256:source.sha256,role:'spec'}]}});
        if(!['explicit-actual-independent-pass','no-explicit-criterion'].includes(criterion.status))throw nativeManagedFault('item-course-criterion-unbound');
      }
      // AC-108: the queue is read and written at its working copy under the Git common directory (the handover copy is only read, byte-identical, while no working copy exists).
      const location=sliceQueueLocation({root:physical,planDir:dirname(state.activeFeature.planPath)}),path=location.workingPath;
      if(relative(physical,location.handoverAbs).startsWith('..')||realpathSync(dirname(location.handoverAbs))!==dirname(location.handoverAbs))throw nativeManagedFault('item-course-queue-path');
      let preimage=null,queueSource=null,raw;
      try{queueSource=readSliceQueueSource(location,{maxBytes:SLICE_QUEUE_MAX_BYTES});preimage=queueSource.bytes;raw=parseStrictJson(preimage.toString('utf8'));}catch(error){if(error.code==='SQ-DELIVERY-QUEUE-TOO-LARGE'||error.message==='unsafe')throw nativeManagedFault('item-course-queue-unsafe');if(error.code!=='ENOENT')throw error;raw={schema:ITEM_QUEUE_SCHEMA,feature:state.activeFeature.id,slices:[]};}
      if(!validateSliceQueue(raw).ok||raw.feature!==state.activeFeature.id)throw nativeManagedFault('item-course-queue-invalid');
      const legacy=raw.schema==='pipeline.slice-queue.v1';
      if(legacy){
        // The legacy backup lands beside the working copy.
        const legacyHash=digest(preimage),backup=join(dirname(path),`.slice-queue-legacy-${legacyHash}.json`);
        mkdirSync(dirname(path),{recursive:true,mode:0o700});
        let backupFd;
        try{backupFd=openSync(backup,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|(constants.O_NOFOLLOW??0),0o600);let offset=0;while(offset<preimage.length){const written=writeSync(backupFd,preimage,offset,preimage.length-offset);if(written<=0)throw nativeManagedFault('item-course-legacy-backup-write');offset+=written;}fsyncSync(backupFd);}
        catch(error){if(error.code!=='EEXIST'||lstatSync(backup).isSymbolicLink()||digest(readFileSync(backup))!==legacyHash)throw error;}
        finally{if(backupFd!==undefined)closeSync(backupFd);}
        raw.schema=ITEM_QUEUE_SCHEMA;
        raw.slices=raw.slices.map(row=>({...row,state:'deferred',holdReason:'Original item binding is required; legacy completion is retained evidence only.',delivery:{status:'unbound-legacy',itemId:row.id,legacyQueueSha256:legacyHash}}));
      }
      const existing=raw.slices.find(row=>row.id===itemDelivery.sliceId);
      if(itemDelivery.continuationOf!==undefined){const refusal=continuationPredecessorRefusal(itemDelivery.continuationOf,itemDelivery.sliceId,raw.slices);if(refusal)return refusal;}
      const delivery=maintenance
        ?{itemId:itemDelivery.itemId,baseCommit:candidate.commit,maintenance:{...itemDelivery.maintenance},checks:itemDelivery.checks,approvalSha256:approval.approvalSha256,redProof}
        :{itemId:itemDelivery.itemId,criteria:[locator.criterionId],baseCommit:candidate.commit,
          criterionLocator:locator,checks:itemDelivery.checks,approvalSha256:approval.approvalSha256};
      const sameBinding=row=>itemDeliveryBindingKey(row?.delivery)===bindingKey;
      const canRebindLegacy=!maintenance&&existing&&existing.delivery?.status!=='unbound-legacy'&&!existing.delivery?.criterionLocator&&!isMaintenanceDelivery(existing.delivery)
        &&existing.delivery.itemId===itemDelivery.itemId&&nativeManagedDigest(existing.delivery.criteria)===nativeManagedDigest([locator.criterionId])
        &&nativeManagedDigest(existing.writeScope)===nativeManagedDigest(writeScope);
      // A never-dispatched `ready` slice with the identical item, criterion (or maintenance check) and write scope rebinds to the current candidate.
      const canRebindReady=existing&&existing.state==='ready'&&existing.delivery?.status!=='unbound-legacy'&&existing.delivery?.itemId===itemDelivery.itemId
        &&sameBinding(existing)&&nativeManagedDigest(existing.writeScope)===nativeManagedDigest(writeScope);
      if(existing?.delivery?.status!=='unbound-legacy'&&existing&&!canRebindLegacy&&!canRebindReady){
        if(nativeManagedDigest(existing.delivery)!==nativeManagedDigest(delivery)||nativeManagedDigest(existing.writeScope)!==nativeManagedDigest(writeScope)){
          // PF-47: nothing was written; name the queue row the binding must match instead of a generic authority fault.
          const differs=[existing.state!=='ready'?`state ${existing.state}`:null,nativeManagedDigest(existing.writeScope)!==nativeManagedDigest(writeScope)?'write scope':null,
            existing.delivery?.itemId!==itemDelivery.itemId?'item':null,!sameBinding(existing)?'criterion':null].filter(Boolean);
          return {status:'refused',code:'SQ-ITEM-BINDING-DRIFT',reason:`the binding for ${existing.id} differs from its queue row in ${differs.join(', ')||'its delivery binding'}`,
            repair:existing.state!=='ready'?`slice ${existing.id} is ${existing.state}; it cannot be rebound: choose a new slice id`
              :differs.includes('item')||differs.includes('criterion')?`slice ${existing.id} belongs to another item or criterion; choose a new slice id (--dispatch-id)`
              :`rebind with exactly the queue row's write scope (one --path each): ${(existing.writeScope??[]).join(', ')}`};
        }
        return resolveGovernedItemQueue({root:physical});
      }
      if(existing){existing.delivery=delivery;existing.state='ready';delete existing.holdReason;existing.writeScope=[...writeScope];if(itemDelivery.continuationOf!==undefined)existing.continuationOf=itemDelivery.continuationOf;}
      else raw.slices.push({id:itemDelivery.sliceId,title:maintenance?`maintenance of ${describeMaintenanceCheck(itemDelivery.checks[0])}`.slice(0,120):locator.criterionId,state:'ready',...(itemDelivery.continuationOf!==undefined?{continuationOf:itemDelivery.continuationOf}:{}),dependsOn:[],writeScope:[...writeScope],...(source?{readScope:[source.path]}:{}),tier:'implementor',commitMode:'host-commit',loadClass:'light',delivery});
      orderAndCoverAdmittedSlice(raw,itemDelivery.sliceId,candidate.commit);
      if(!validateSliceQueue(raw).ok)throw nativeManagedFault('item-course-prepared-queue-invalid');
      // A held dependency refuses before the queue is written, so a refused dispatch leaves the tree as it was.
      // Readiness is read only when there is a dependency (as the admission does); when it is not observable,
      // the later admission check decides exactly as before.
      const dependsOn=raw.slices.find(row=>row.id===itemDelivery.sliceId).dependsOn??[];
      const readiness=dependsOn.length?observeGovernedItemIntegrationReadiness({root:physical}):null;
      const held=readiness?.status==='observed'?dependsOn.filter(id=>!readiness.integrated.includes(id)):[];
      if(held.length>0)return {status:'refused',code:'NGHS-ITEM-INTEGRATION-DEPENDENCY-HELD',reason:`${heldDependencyReason(held,raw.slices)}; the queue was not written`,
        repair:heldDependencyRepair()};
      // Approval, requester, candidate and preimage are checked again immediately
      // before publishing a fresh inode. Existing linked bytes remain unchanged.
      const after=observeCurrentPlanApprovalForCalibration({rootDir:physical});
      if(after.status!=='eligible'||after.approvalSha256!==approval.approvalSha256||after.stateSha256!==approval.stateSha256
        ||nativeManagedDigest(nativeManagedCurrentOwner(repository).association)!==nativeManagedDigest(current.association))throw nativeManagedFault('item-course-approval-cas');
      const postimageSha256=writeGovernedQueue(location,queueSource,raw);
      // PF-55: what a later refusal of the same dispatch needs to restore the queue exactly (rollbackGovernedItemQueue). A working copy that did not exist before is restored as absent.
      const workingBefore=preimage&&!(queueSource.source==='handover'&&queueSource.workingSha256===null);
      // C19J-W242: the row this admission wrote, so a queue a sibling admission has written since can still be restored row by row.
      return {...resolveGovernedItemQueue({root:physical}),written:{root:physical,path,sidecarPath:location.sidecarPath,preimage:workingBefore?preimage.toString('base64'):null,postimageSha256,
        planDir:dirname(state.activeFeature.planPath),rowId:itemDelivery.sliceId,rowSha256:nativeManagedDigest(raw.slices.find(row=>row.id===itemDelivery.sliceId))}};
    }),admissionDeadline,publishRetry);
  }catch(error){const repair=lockHeldStartRepair(error,root);return {status:'refused',code:error.code??'SQ-ITEM-COURSE-UNAVAILABLE',reason:error.reason??error.message,...(repair?{repair}:{})};}
}

/** PF-55: a dispatch refused after its queue was prepared leaves the queue as it was. The prepared
 * bytes are restored only while nothing else has changed the queue since (compare and swap on them). */
export function rollbackGovernedItemQueue(written,admissionDeadline=null) {
  try {
    if(!written||typeof written.root!=='string'||typeof written.path!=='string'||!SHA.test(written.postimageSha256??'')||!(written.preimage===null||typeof written.preimage==='string'))
      return {status:'refused',code:'SQ-ROLLBACK-INPUT'};
    const root=realpathSync(written.root);
    // C19J-W242: the wait for a lock a sibling admission holds is what remains of the rollback window (like the admission's own publish), not the 10 s default.
    return retryPublishWhileLockHeld(entered=>withCurrentRepositoryBoundary(root,()=>{
      entered.value=true;
      let current;
      try{current=readFileSync(written.path);}catch(error){if(error.code==='ENOENT')return {status:'unchanged',code:'SQ-ROLLBACK-ABSENT'};throw error;}
      const target={workingPath:written.path,sidecarPath:typeof written.sidecarPath==='string'?written.sidecarPath:null};
      if(digest(current)!==written.postimageSha256)return rollbackOwnQueueRow(written,target);
      if(written.preimage===null){restoreWorkingQueue(target,null);return {status:'restored',code:'SQ-ROLLBACK-REMOVED'};}
      restoreWorkingQueue(target,Buffer.from(written.preimage,'base64'));
      return {status:'restored',code:'SQ-ROLLBACK-RESTORED'};
    }),admissionDeadline);
  }catch(error){return {status:'refused',code:error.code??'SQ-ROLLBACK-UNAVAILABLE',reason:error.reason??error.message};}
}
/** C19J-W242: a sibling admission wrote the queue after this one, so the whole file is no longer what this admission published. Only this admission's own row
 * (and the edges and the shared critic row it added for it) is taken out again; every row the sibling wrote stays. A row somebody changed since stays as it is. */
function rollbackOwnQueueRow(written,target) {
  if(typeof written.rowId!=='string'||!SHA.test(written.rowSha256??'')||typeof written.planDir!=='string')return {status:'unchanged',code:'SQ-ROLLBACK-CHANGED'};
  const location=sliceQueueLocation({root:written.root,planDir:written.planDir});
  if(location.workingPath!==target.workingPath)return {status:'unchanged',code:'SQ-ROLLBACK-CHANGED'};
  const source=readSliceQueueSource(location,{maxBytes:SLICE_QUEUE_MAX_BYTES}),queue=parseStrictJson(source.bytes.toString('utf8'));
  const row=queue.slices.find(entry=>entry.id===written.rowId);
  if(!row)return {status:'unchanged',code:'SQ-ROLLBACK-ROW-ABSENT'};
  if(nativeManagedDigest(row)!==written.rowSha256)return {status:'unchanged',code:'SQ-ROLLBACK-CHANGED'};
  const before=written.preimage===null?null:parseStrictJson(Buffer.from(written.preimage,'base64').toString('utf8')),priorIds=new Set((before?.slices??[]).map(entry=>entry.id)),priorRow=(before?.slices??[]).find(entry=>entry.id===written.rowId);
  const next=structuredClone(queue);
  next.slices=next.slices.flatMap(entry=>{
    if(entry.id===written.rowId)return priorRow?[structuredClone(priorRow)]:[];
    const edges=(entry.dependsOn??[]).filter(id=>id!==written.rowId),dropped=edges.length!==(entry.dependsOn??[]).length;
    if(!dropped)return [entry];
    // The shared critic row this admission created for itself goes with it; a critic that existed before (or covers another slice) only loses the edge.
    return entry.tier==='critic'&&!priorIds.has(entry.id)&&edges.length===0?[]:[{...entry,dependsOn:edges}];
  });
  if(!validateSliceQueue(next).ok)return {status:'unchanged',code:'SQ-ROLLBACK-INVALID'};
  writeWorkingQueue(location,Buffer.from(JSON.stringify(next,null,2)+'\n'),source,{maxBytes:SLICE_QUEUE_MAX_BYTES,casError:()=>nativeManagedFault('item-course-queue-cas')});
  return {status:'restored',code:'SQ-ROLLBACK-ROW-RESTORED'};
}

/** Publishes a governed item queue as a fresh inode by rename at its working copy, after the compare-and-swap on the bytes `source` was read from
 * (null when neither copy existed). Returns the digest of the published bytes. */
function writeGovernedQueue(location,source,raw) {
  const bytes=Buffer.from(JSON.stringify(raw,null,2)+'\n');
  // Never publish a course that its own readers would refuse.
  if(bytes.length>SLICE_QUEUE_MAX_BYTES)throw Object.assign(new Error('prepared delivery course exceeds the slice-queue size bound'),{code:'SQ-DELIVERY-QUEUE-TOO-LARGE'});
  return writeWorkingQueue(location,bytes,source,{maxBytes:SLICE_QUEUE_MAX_BYTES,casError:()=>nativeManagedFault('item-course-queue-cas')}).sha256;
}

/** PF-33 (D56 (3)): the plan approval binds the PO-gate authority (manifest, PRD) and the PO profile, so a later
 * change to either, such as the checkpoint policy opt-in, makes it stale. The repair names the route that exists. */
const STATE_SCRIPT=fileURLToPath(new URL('../scripts/pipeline-state.mjs',import.meta.url));
const REGISTER_SCRIPT=fileURLToPath(new URL('../scripts/register-feature-package.mjs',import.meta.url));
export function staleApprovalRepair(code) {
  if(code==='CVCT-AUTHORITY-STALE'||code==='CVCT-PROFILE-STALE')
    return `the ${code==='CVCT-PROFILE-STALE'?'PO profile':'project manifest or PRD'} no longer matches what the plan approval binds. If this checkout is a clone or a transfer of the approving one and the approved bytes are unchanged, only its device-local values differ, or only the model routing in the PO profile source changed: run node ${STATE_SCRIPT} rebind-approval (it re-checks every bound digest, takes no argument and asks for no new approval), then retry. If the approved bytes themselves changed, submit the plan again (node ${STATE_SCRIPT} submit-plan --by <PO name> --profile <profile>) and have the PO approve it again, then retry`;
  // A transferred or copied clone arrives with the State file at mode 0644; name that repair, not the generic inspect.
  if(code==='CVCT-FILE')
    return `the State file .claude/pipeline-state.json is not a private regular file of its owner (a transferred or copied clone often arrives with mode 0644): on POSIX run chmod 600 .claude/pipeline-state.json in the repository root, on Windows give it an owner-only ACL, then retry; the plan approval itself stays valid`;
  if(code==='CAC-REGISTRATION-INVALID')
    return `the accepted-contract envelope of the plan approval is not registered in the feature manifest as the reader requires (the reason names the failing field); run node ${REGISTER_SCRIPT} --root <repository root> (it registers the envelope and prints the paths to commit), commit those paths, then retry`;
  return `the item course needs an eligible PO plan approval of the current PRD and spec; read node ${STATE_SCRIPT} inspect`;
}
/** D52 (2), Critic F1: an item operation that another session owns is refused naming that session and the route
 * that frees its reservation. No session takes over another's operation (Q13). */
const REPAIR_SCRIPT=fileURLToPath(new URL('../scripts/session-authority-repair.mjs',import.meta.url));
function ownerFault(reason,{repository,operation,current,sliceId}) {
  const fault=nativeManagedFault(reason);
  if(!operation||!current||(current.association.state==='bound'&&nativeManagedDigest(current.association)===nativeManagedDigest(operation.association)))return fault;
  const owner=operation.association.state==='bound'?`session ${operation.association.target.sessionId}`:'no bound session';
  const here=current.association.state==='bound'?`this session (${current.association.target.sessionId})`:'this process, which has no bound session';
  fault.repair=`the item operation belongs to ${owner}, not to ${here}. Finish it from that session if it still runs. If it no longer runs: node ${SLICE_QUEUE_SCRIPT} cancel ${typeof sliceId==='string'?sliceId:'<slice>'} --started --reason "<why>" ${cancelClassArg()} (${cancelClassTeaching()}), then dispatch the slice again from this session; node ${REPAIR_SCRIPT} inspect --root ${repository.primaryRoot} lists every reservation`;
  return fault;
}

/** Critic F2: an AGY reservation that names the slice and is not released marks it started, as a native
 * pending state does. A never-created registry has released nothing, so every such reservation counts. */
function agyReservationNamesSlice({repository,boundary,sliceId}) {
  const rank={reserved:0,armed:1,running:2,'terminal-observed':3},latest=new Map();
  for(const row of readAgyAuthorityInventory({repository,namespaceIds:['registered-opaque-context-lifetimes']}).entries.filter(row=>row.value?.basis?.itemDelivery?.sliceId===sliceId)){
    const prior=latest.get(row.value.operationId);
    if(!prior||(rank[row.value.phase]??0)>(rank[prior.value.phase]??0)||row.value.phase===prior.value.phase&&(row.value.revision??0)>(prior.value.revision??0))latest.set(row.value.operationId,row);
  }
  if(!latest.size)return false;
  let released=new Set();
  try{
    const port=createAgyFamilyDispatchAuthorityProducerPort({repository}),producer=inspectSourceOwnedSessionAuthorityProducerRecord({boundary,producerPort:port});
    released=new Set(producer.record.members.map(row=>inspectSourceOwnedSessionAuthorityMemberRecord({boundary,producerPort:port,memberRef:row.memberRef}).record).filter(row=>row.phase==='released').map(row=>row.bindingSha256));
  }catch(error){if(!sessionAuthorityRegistryAbsent(error))throw error;}
  return [...latest.values()].some(row=>!released.has(row.value.bindingSha256));
}

/** PF-45: cancels a never-started slice of the governed item queue and releases the slices that wait on it.
 * Never started means no native dispatch state and no unreleased AGY reservation names the slice, and no
 * "Dispatch: <slice> (goldfish)" commit after its base touches its write scope. Its id is removed from every
 * dependsOn: nothing of it will be delivered, so nothing may wait on it. The shared critic and an already
 * cancelled slice are refused. */
export function cancelUnstartedGovernedItemSlice({root,sliceId,reason,started=false,cancelClass}={}) {
  try {
    if(typeof sliceId!=='string'||!ID.test(sliceId))return {status:'refused',code:'SQ-ITEM-CANCEL-INPUT',reason:'the slice id is not a queue slice id'};
    if(typeof reason!=='string'||!reason.trim()||reason.length>500||/[\u0000-\u001f\u007f]/u.test(reason))return {status:'refused',code:'SQ-ITEM-CANCEL-INPUT',reason:'--reason needs one line of at most 500 characters'};
    // D75: a cancel names its class; a later re-dispatch is decided from the class, not from the free-text reason. Refused before any queue read, so nothing is written.
    const classVerdict=checkCancelClass(cancelClass);
    if(!classVerdict.ok)return {status:'refused',code:classVerdict.code,reason:classVerdict.reason,repair:classVerdict.repair};
    const physical=realpathSync(resolve(root));
    const governed=resolveGovernedItemQueue({root:physical});
    if(governed.status!=='required')return governed.status==='refused'?governed:{status:'refused',code:'SQ-ITEM-CANCEL-NO-COURSE',reason:'no governed item queue exists for the approved feature'};
    const repository=inspectSignedDescriptorCustodyRepository(physical),location=sliceQueueLocation({root:physical,planDir:dirname(governed.path)});
    return retryWhileSessionAuthorityLockHeld(entered=>withSessionAuthorityBoundary({repository},boundary=>{
      entered.value=true;
      // D51 (3): no bound session is required. Cancelling only releases (nothing of the slice is
      // delivered), and neither the agent's shell nor the PO's terminal ever carries a session binding.
      const source=readSliceQueueSource(location,{maxBytes:SLICE_QUEUE_MAX_BYTES}),raw=parseStrictJson(source.bytes.toString('utf8'));
      if(!validateSliceQueue(raw).ok)throw nativeManagedFault('item-course-queue-invalid');
      const row=raw.slices.find(entry=>entry.id===sliceId);
      if(!row){
        let named=null;
        try{named=readNativeManagedInventory(repository,'native-goldfish')[0].entries.find(entry=>entry.relativePath.startsWith('pending-')&&entry.value?.delivery?.sliceId===sliceId)??null;}
        catch(error){if(error?.code!=='ENOENT'&&!sessionAuthorityRegistryAbsent(error))throw error;}
        if(named===null||started!==true)return {status:'refused',code:'SQ-NOT-FOUND',reason:`no slice ${sliceId} in ${governed.path}`,...(named!==null?{repair:orphanReservationRepair(sliceId)}:{})};
        // The queue file was restored or replaced after the dispatch started: its row is gone, the dispatch state still reserves the slice, and no
        // cancel, heal or move-aside could release that. On the caller's word that no Goldfish runs for it (--started) the missing row is
        // re-created as a CANCELLED one from the dispatch state alone (never from the current plan approval, which may be stale), so the one
        // settlement definition (a cancelled row of the governed queue) releases the reservation, and the trace stays in the tracked queue file.
        const state=named.value,scope=Array.isArray(state.delivery?.writeScope)&&state.delivery.writeScope.length?state.delivery.writeScope:(state.binding?.allowedPaths??[]);
        const criterionId=state.binding?.itemDelivery?.criterionLocator?.criterionId;
        const orphanRow={id:sliceId,title:`orphan reservation of ${isSafeTaskId(criterionId)?criterionId:sliceId}`.slice(0,120),state:'cancelled',holdReason:reason.trim(),cancelClass:classVerdict.cancelClass,dependsOn:[],
          writeScope:[...scope],tier:'implementor',commitMode:'host-commit',loadClass:'light',
          delivery:{itemId:state.delivery.itemId,criteria:[isSafeTaskId(criterionId)?criterionId:sliceId],baseCommit:state.binding?.candidateCommit}};
        raw.slices.push(orphanRow);
        if(!validateSliceQueue(raw).ok)throw nativeManagedFault('item-course-orphan-row-invalid');
        writeGovernedQueue(location,source,raw);
        return {status:'cancelled',code:'SQ-ITEM-CANCELLED',sliceId,cancelClass:classVerdict.cancelClass,released:[],queuePath:governed.path,started:true,orphan:true,
          note:'the queue had no row for this started slice; it was re-created as cancelled from the dispatch state on the caller\'s word that no Goldfish runs for it, so its reservation no longer blocks and its write scope is no longer protected'};
      }
      if(row.state==='cancelled')return {status:'refused',code:'SQ-ITEM-CANCEL-ALREADY',reason:`slice ${sliceId} is already cancelled`};
      if(row.tier==='critic')return {status:'refused',code:'SQ-ITEM-CANCEL-CRITIC',reason:`slice ${sliceId} is the shared critic slice; it is not cancelled with this verb`};
      let native=[];
      try{native=readNativeManagedInventory(repository,'native-goldfish')[0].entries;}catch(error){if(error?.code!=='ENOENT'&&!sessionAuthorityRegistryAbsent(error))throw error;}
      if(readOrchestratorCommitIntegratedSlices({root:repository.primaryRoot,candidateCommit:repository.candidate.commit,slices:[row]}).includes(sliceId))
        return {status:'refused',code:'SQ-ITEM-CANCEL-INTEGRATED',reason:`slice ${sliceId} already has a "Dispatch: ${sliceId} (goldfish)" commit; it counts as integrated, its reservation no longer blocks, and it needs no cancel`};
      const hasNativeState=native.some(entry=>entry.relativePath.startsWith('pending-')&&entry.value?.delivery?.sliceId===sliceId);
      const hasAgyState=!hasNativeState&&agyReservationNamesSlice({repository,boundary,sliceId});
      if((hasNativeState||hasAgyState)&&started!==true)
        return {status:'refused',code:'SQ-ITEM-CANCEL-STARTED',reason:`slice ${sliceId} has ${hasNativeState?'a native dispatch state':'an unreleased AGY reservation'}, so it was started`,
          repair:`if its Goldfish still runs, let it finish through its own delivery. If it no longer runs: node ${SLICE_QUEUE_SCRIPT} cancel ${sliceId} --started --reason "<why>" ${cancelClassArg()}. ${cancelClassTeaching()}. With --started you assert that no Goldfish runs for it; its reservation then stops blocking and its write scope is no longer protected`};
      row.state='cancelled';row.holdReason=reason.trim();row.cancelClass=classVerdict.cancelClass;
      const released=[];
      for(const other of raw.slices)if((other.dependsOn??[]).includes(sliceId)){other.dependsOn=other.dependsOn.filter(id=>id!==sliceId);released.push(other.id);}
      if(!validateSliceQueue(raw).ok)throw nativeManagedFault('item-course-cancelled-queue-invalid');
      writeGovernedQueue(location,source,raw);
      return {status:'cancelled',code:'SQ-ITEM-CANCELLED',sliceId,cancelClass:classVerdict.cancelClass,released,queuePath:governed.path,
        ...(hasNativeState||hasAgyState?{started:true,note:'a started slice was cancelled on the caller\'s word that no Goldfish runs for it; its reservation no longer blocks and its write scope is no longer protected'}:{})};
    }));
  }catch(error){return {status:'refused',code:error.code??'SQ-ITEM-CANCEL-UNAVAILABLE',reason:error.reason??error.message,...(typeof error.repair==='string'?{repair:error.repair}:{})};}
}

/** AC-108: `slice-queue.mjs import --take-handover`. The working copy is replaced by the handover copy (another machine's push, or a conflict that
 * should be resolved their way). Refused, with the command that releases it, when a live reservation names a slice the handover copy does not contain. */
export function importGovernedHandoverQueue({root}={}) {
  try {
    const physical=realpathSync(resolve(root)),governed=resolveGovernedItemQueue({root:physical});
    if(governed.status!=='required')return governed.status==='refused'?governed:{status:'refused',code:'SQ-ITEM-IMPORT-NO-COURSE',reason:'no governed item queue exists for the approved feature'};
    const repository=inspectSignedDescriptorCustodyRepository(physical),location=sliceQueueLocation({root:physical,planDir:dirname(governed.path)});
    return retryWhileSessionAuthorityLockHeld(entered=>withSessionAuthorityBoundary({repository},boundary=>{
      entered.value=true;
      let handover=null;
      try{handover=parseStrictJson(readBoundedFile(location.handoverAbs,SLICE_QUEUE_MAX_BYTES).toString('utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
      if(handover===null)return takeHandoverQueue(location,{maxBytes:SLICE_QUEUE_MAX_BYTES});
      if(handover.schema!==ITEM_QUEUE_SCHEMA||handover.feature!==governed.queue.feature||!validateSliceQueue(handover).ok)
        return {status:'refused',code:'SQ-IMPORT-HANDOVER-INVALID',reason:`the handover copy ${governed.path} is not a valid v2 queue of this feature`,repair:`fix or restore ${governed.path} (git checkout -- ${governed.path} on the branch that carries it), then run the import again`};
      const ids=new Set(handover.slices.map(row=>row.id));let reservations=[];
      try{reservations=readNativeReservedItemScopes({repository,boundary}).reservations;}catch(error){if(error?.code!=='ENOENT'&&!sessionAuthorityRegistryAbsent(error))throw error;}
      const lost=reservations.filter(row=>row.sliceId!==null&&!ids.has(row.sliceId)).map(row=>row.sliceId);
      if(lost.length)return {status:'refused',code:'SQ-IMPORT-LIVE-RESERVATION',reason:`the handover copy does not contain ${lost.join(', ')}, which still hold a live reservation; importing it would lose them`,
        repair:`let each finish through its own delivery, or, when its Goldfish no longer runs, release it first: node ${SLICE_QUEUE_SCRIPT} cancel ${lost[0]} --started --reason "<why>" ${cancelClassArg()}; then run the import again`};
      return {...takeHandoverQueue(location,{maxBytes:SLICE_QUEUE_MAX_BYTES}),queuePath:governed.path};
    }));
  }catch(error){return {status:'refused',code:error.code??'SQ-ITEM-IMPORT-UNAVAILABLE',reason:error.reason??error.message};}
}

const governedCheckHandles=new WeakMap();
function itemCheckSnapshot(root,itemDelivery,candidate) {
  const physical=realpathSync(resolve(root)),repository=inspectSignedDescriptorCustodyRepository(physical);
  // C19J-W242: the candidate is HEAD, or a commit HEAD has since moved past (a sibling stop's host commit landed on top of it) whose tree it still names; the
  // bytes of every check path are compared with that commit's own bytes below, so a later commit that touched one of them is still refused.
  const atHead=nativeManagedDigest(repository.candidate)===nativeManagedDigest(candidate);
  const behindHead=!atHead&&typeof candidate?.commit==='string'&&/^[0-9a-f]{40,64}$/u.test(candidate.commit)&&git(physical,['rev-parse','--verify',`${candidate.commit}^{tree}`])===candidate.tree
    &&spawnSync('git',['-C',physical,'merge-base','--is-ancestor',candidate.commit,repository.candidate.commit],{env:agyHostGitEnvironment(),shell:false,timeout:10000}).status===0;
  if(!(atHead||behindHead)||!validateItemDeliveryBriefing(itemDelivery).ok)throw nativeManagedFault('item-check-candidate-or-contract');
  const paths=[...new Set(itemDelivery.checks.flatMap(check=>[check.path,...check.dependencies]))].sort();
  const files=paths.map(path=>{
    const absolute=resolve(physical,path);
    if(relative(physical,absolute).startsWith('..')||realpathSync(absolute)!==absolute)throw nativeManagedFault('item-check-path');
    const before=lstatSync(absolute);
    if(!before.isFile()||before.isSymbolicLink()||before.size>4*1024*1024)throw nativeManagedFault('item-check-source');
    const fd=openSync(absolute,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
    try {
      const opened=fstatSync(fd),bytes=readFileSync(fd),after=fstatSync(fd),now=lstatSync(absolute);
      for(const key of ['dev','ino','mode','size','mtimeMs','ctimeMs'])if(opened[key]!==before[key]||after[key]!==opened[key]||now[key]!==opened[key])throw nativeManagedFault('item-check-source-cas');
      const committed=spawnSync('git',['-C',physical,'show',`${candidate.commit}:${path}`],{env:agyHostGitEnvironment(),shell:false,timeout:10000,maxBuffer:4*1024*1024});
      if(committed.error||committed.status!==0||!Buffer.from(committed.stdout).equals(bytes))throw nativeManagedFault('item-check-source-not-candidate');
      return {path,sha256:digest(bytes),size:bytes.length};
    }finally{closeSync(fd);}
  });
  return {repository,files,contractSha256:nativeManagedDigest(itemDelivery)};
}
/** C29 K-37: the check-source files of an item as the candidate COMMIT holds them (same {path,sha256,size} rows as itemCheckSnapshot), never
 * the working tree; null when the contract is invalid or a path is not a regular blob there. Read-only, for the integrated-slice computation. */
function itemCheckCommittedFiles(root,itemDelivery,candidate) {
  if(!validateItemDeliveryBriefing(itemDelivery).ok||typeof candidate?.commit!=='string'||!/^[0-9a-f]{40,64}$/u.test(candidate.commit))return null;
  const physical=realpathSync(resolve(root));
  const paths=[...new Set(itemDelivery.checks.flatMap(check=>[check.path,...check.dependencies]))].sort();
  const files=[];
  for(const path of paths) {
    const listed=spawnSync('git',['-C',physical,'ls-tree','-z',candidate.commit,'--',path],{env:agyHostGitEnvironment(),shell:false,timeout:10000,maxBuffer:1024*1024});
    const meta=listed.error||listed.status!==0?null:String(listed.stdout).split('\0')[0].split('\t')[0].split(' ');
    if(!meta||meta[1]!=='blob'||(meta[0]!=='100644'&&meta[0]!=='100755'))return null;
    const committed=spawnSync('git',['-C',physical,'show',`${candidate.commit}:${path}`],{env:agyHostGitEnvironment(),shell:false,timeout:10000,maxBuffer:4*1024*1024});
    if(committed.error||committed.status!==0)return null;
    const bytes=Buffer.from(committed.stdout);
    files.push({path,sha256:digest(bytes),size:bytes.length});
  }
  return files;
}
/** Actual bounded targeted execution. Raw caller results cannot construct the
 * opaque observation handle consumed by either real delivery adapter. */
export function executeGovernedItemDeliveryChecks({root,itemDelivery,candidate,baseCommit}={}) {
  try {
    // G20-65: a documentation-only module's check is one of its owned documents. It is verified from the COMMITTED bytes of the delivery commit
    // (never from the Goldfish's report) before the usual snapshot: a regular file, non-empty, and (first delivery: the base commit is given) changed by the delivery.
    const documentChecks=Array.isArray(itemDelivery?.checks)?itemDelivery.checks.filter(check=>check.document!==undefined):[];
    if(documentChecks.length&&validateItemDeliveryBriefing(itemDelivery).ok&&typeof candidate?.commit==='string'&&/^[0-9a-f]{40,64}$/u.test(candidate.commit)) {
      const physical=realpathSync(resolve(root)),gitRun=args=>spawnSync('git',['-C',physical,...args],{env:agyHostGitEnvironment(),shell:false,timeout:10000,maxBuffer:4*1024*1024});
      let delivered=null;
      if(baseCommit!==undefined) {
        const diff=gitRun(['diff','--name-only','-z',baseCommit,candidate.commit]);
        if(diff.error||diff.status!==0)throw nativeManagedFault('item-check-delivery-diff-unavailable');
        delivered=String(diff.stdout).split('\0');
      }
      for(const check of documentChecks) {
        const listed=gitRun(['ls-tree','-z',candidate.commit,'--',check.document]);
        if(listed.error||listed.status!==0)throw nativeManagedFault('item-check-document-unreadable');
        const [meta,name]=String(listed.stdout).split('\0')[0].split('\t');
        if(name!==check.document||!/^100(?:644|755) blob /u.test(meta??''))throw Object.assign(nativeManagedFault(`document-check-missing: ${check.document} is not a regular file of the delivery commit`),{repair:`write ${check.document} (the document the check names) and commit it as a regular file, then finish the delivery again`});
        const size=gitRun(['cat-file','-s',`${candidate.commit}:${check.document}`]);
        if(size.error||size.status!==0)throw nativeManagedFault('item-check-document-unreadable');
        if(Number(String(size.stdout).trim())===0)throw Object.assign(nativeManagedFault(`document-check-empty: ${check.document} has no content in the delivery commit`),{repair:`give ${check.document} real, non-empty content, commit it, then finish the delivery again`});
        if(delivered!==null&&!delivered.includes(check.document))throw Object.assign(nativeManagedFault(`document-check-unchanged: the delivery did not change ${check.document}`),{repair:`write or change ${check.document} in this delivery (a document the delivery leaves untouched proves nothing), commit it, then finish the delivery again`});
      }
    }
    const before=itemCheckSnapshot(root,itemDelivery,candidate),results=[];
    // D195: a command check is registered in the calibration (its path). First delivery (baseCommit given) refuses a delivery that changed it,
    // the recheck route refuses the same through native-item-check-source-amendment-required; the registry is re-read at execution time.
    const commandChecks=itemDelivery.checks.filter(check=>check.command!==undefined);
    if(commandChecks.length&&baseCommit!==undefined) {
      const diff=spawnSync('git',['-C',before.repository.primaryRoot,'diff','--name-only','-z',baseCommit,candidate.commit],{env:agyHostGitEnvironment(),shell:false,timeout:10000,maxBuffer:4*1024*1024});
      if(diff.error||diff.status!==0)throw nativeManagedFault('item-check-delivery-diff-unavailable');
      const delivered=String(diff.stdout).split('\0');
      if(commandChecks.some(check=>delivered.includes(check.path)))throw nativeManagedFault('native-item-check-source-amendment-required');
    }
    const registry=commandChecks.length?readConsumerVerifyConfiguration(before.repository.primaryRoot):null;
    const checkEnv=agyHostGitEnvironment();
    // The outer Verify recorder fd belongs to its direct suite, not a nested
    // child. No inherited descriptor is advertised when it is not passed.
    delete checkEnv.PIPELINE_VERIFY_CASE_COMPLETION_FD;
    delete checkEnv.PIPELINE_VERIFY_CASE_COMPLETION_MAX_BYTES;
    // An inherited outer test-runner context makes a nested `node --test` exit 0 with empty output even when its
    // test fails; the verdict of a check must not depend on the runner that happens to host this process.
    delete checkEnv.NODE_TEST_CONTEXT;
    for(const check of itemDelivery.checks) {
      if(check.verify==='configured') {
        // ADR-0097: the full configured Verify of a maintenance delivery can outlast a hook, so it is not run here. The row says so
        // (deferredTo), and green is the feature's own close Verify, which the close requires anyway (configured-verify suite).
        results.push({id:check.id,path:check.path,verify:'configured',deferredTo:'close-verify',status:0,signal:null,error:null,stdoutSha256:digest(Buffer.alloc(0)),stderrSha256:digest(Buffer.alloc(0))});
        continue;
      }
      if(check.document!==undefined) {
        // G20-65: verified above from the committed bytes; no process runs, the row records the document and its passing status.
        results.push({id:check.id,path:check.path,document:check.document,status:0,signal:null,error:null,stdoutSha256:digest(Buffer.alloc(0)),stderrSha256:digest(Buffer.alloc(0))});
        continue;
      }
      if(check.command!==undefined) {
        const entry=[...registry.baseline,...registry.areas.flatMap(area=>area.commands)].find(row=>row.id===check.command);
        if(!entry)throw nativeManagedFault('item-check-command-unregistered');
        const ran=spawnSync(entry.command,{cwd:before.repository.primaryRoot,env:checkEnv,shell:true,timeout:60000,maxBuffer:1024*1024});
        results.push({id:check.id,path:check.path,commandId:check.command,command:entry.command,status:ran.status,signal:ran.signal,error:ran.error?.code??null,
          stdoutSha256:digest(ran.stdout??Buffer.alloc(0)),stderrSha256:digest(ran.stderr??Buffer.alloc(0))});
        continue;
      }
      const run=spawnSync(process.execPath,['--test',resolve(root,check.path)],{cwd:before.repository.primaryRoot,env:checkEnv,shell:false,timeout:60000,maxBuffer:1024*1024});
      results.push({id:check.id,path:check.path,executable:process.execPath,args:['--test',check.path],status:run.status,signal:run.signal,error:run.error?.code??null,
        stdoutSha256:digest(run.stdout??Buffer.alloc(0)),stderrSha256:digest(run.stderr??Buffer.alloc(0))});
    }
    const after=itemCheckSnapshot(root,itemDelivery,candidate);
    if(nativeManagedDigest(before)!==nativeManagedDigest(after))throw nativeManagedFault('item-check-post-execution-drift');
    const evidence={schema:'pipeline.item-targeted-checks.v1',candidate,contractSha256:before.contractSha256,files:before.files,results,
      verdict:results.every(row=>row.status===0&&!row.signal&&!row.error)?'passed':'failed'};
    const handle=Object.freeze({});governedCheckHandles.set(handle,{root:before.repository.primaryRoot,evidence});
    return {status:'observed',code:evidence.verdict==='passed'?'SQ-TARGETED-CHECKS-PASSED':'SQ-TARGETED-CHECKS-FAILED',handle,evidence:structuredClone(evidence)};
  }catch(error){return {status:'refused',code:error.code??'SQ-TARGETED-CHECKS-UNAVAILABLE',reason:error.reason??error.message,...(typeof error.repair==='string'?{repair:error.repair}:{})};}
}
export function inspectGovernedItemDeliveryChecks({root,handle,candidate,itemDelivery}={}) {
  const held=governedCheckHandles.get(handle);
  if(!held||held.root!==realpathSync(resolve(root)))throw nativeManagedFault('item-check-handle-unowned');
  const current=itemCheckSnapshot(root,itemDelivery,candidate);
  if(nativeManagedDigest(held.evidence.candidate)!==nativeManagedDigest(candidate)||held.evidence.contractSha256!==current.contractSha256
    ||nativeManagedDigest(held.evidence.files)!==nativeManagedDigest(current.files))throw nativeManagedFault('item-check-evidence-stale');
  return structuredClone(held.evidence);
}

/** Add only original check-covered paths to the same retained item. Scope
 * publication precedes queue repair: any interrupted update holds the wider
 * reservation and requires this authenticated same-owner replay. */
export function amendNativeGoldfishItemWriteScope(input={}) {
  try {
    if(!exact(input,['root','pendingSha256','additionalPaths'])||!SHA.test(input.pendingSha256??'')||!Array.isArray(input.additionalPaths)
      ||!input.additionalPaths.length||input.additionalPaths.length>64||input.additionalPaths.some(path=>typeof path!=='string'||!normalizeScope(path).ok||/[?*{}]/u.test(path)))throw nativeManagedFault('native-item-scope-input');
    const {root,pendingSha256}=input,repository=inspectSignedDescriptorCustodyRepository(root),owner=nativeAuthorityOwner(repository),port=createNativeGoldfishAuthorityProducerPort({repository});
    return withSessionAuthorityBoundary({repository},boundary=>{
      const producer=inspectSourceOwnedSessionAuthorityProducerRecord({boundary,producerPort:port}),read=nativeAuthorityScan(owner);
      const entry=read.entries.find(row=>row.relativePath.startsWith('pending-')&&row.sourceFact.sha256===pendingSha256),operation=[...owner.operations.values()].find(row=>row.pendingSha256===pendingSha256);
      const current=nativeManagedCurrentOwner(repository);
      if(!entry?.value.binding.itemDelivery||!operation||!['armed','running'].includes(operation.phase)||current.association.state!=='bound'
        ||nativeManagedDigest(current.association)!==nativeManagedDigest(operation.association))throw ownerFault('native-item-scope-owner',{repository,operation:entry?.value.binding.itemDelivery&&['armed','running'].includes(operation?.phase)?operation:null,current,sliceId:entry?.value.delivery?.sliceId});
      const members=producer.record.members.map(row=>inspectSourceOwnedSessionAuthorityMemberRecord({boundary,producerPort:port,memberRef:row.memberRef})).filter(row=>row.record.bindingSha256===operation.bindingSha256);
      if(members.length!==1||!['armed','running'].includes(members[0].record.phase))throw nativeManagedFault('native-item-scope-released-or-foreign');
      const original=entry.value.binding.itemDelivery,checks=original.checks;
      if(input.additionalPaths.some(path=>!checks.some(check=>check.dependencies.includes(path))))throw nativeManagedFault('native-item-scope-check-contract-amendment-required');
      const governed=resolveGovernedItemQueue({root:repository.primaryRoot}),approval=observeCurrentPlanApprovalForCalibration({rootDir:repository.primaryRoot});
      const item=governed.status==='required'?governed.normalized.slices.find(row=>row.id===original.sliceId):null;
      if(!item||item.delivery.itemId!==original.itemId||approval.status!=='eligible'||item.delivery.approvalSha256!==approval.approvalSha256
        ||nativeManagedDigest(deliveryBinding(item.delivery))!==nativeManagedDigest(deliveryBinding(original))||nativeManagedDigest(item.delivery.checks)!==nativeManagedDigest(checks))throw nativeManagedFault('native-item-scope-approved-course-unavailable');
      const amendments=nativeScopeAmendments(read,entry,operation),latest=amendments.at(-1),effective=effectiveNativePendingState(read,entry);
      const allowedPaths=[...new Set([...effective.binding.allowedPaths,...effective.delivery.writeScope,...input.additionalPaths])].sort(),writeScope=[...new Set([...effective.delivery.writeScope,...input.additionalPaths])].sort();
      if(allowedPaths.length>64||writeScope.length>64)throw nativeManagedFault('native-item-scope-record-bound');
      // ADR-0097: an amendment never widens a maintenance delivery past its narrow scope.
      if(isMaintenanceDelivery(item.delivery)){const refusal=maintenanceScopeRefusal(writeScope);if(refusal)throw Object.assign(nativeManagedFault(refusal.reason),{code:refusal.code,repair:refusal.repair});}
      const unchanged=nativeManagedDigest(allowedPaths)===nativeManagedDigest([...effective.binding.allowedPaths].sort());
      const raw=structuredClone(governed.queue),rawItem=raw.slices.find(row=>row.id===original.sliceId);
      if(!unchanged&&nativeManagedDigest(item.writeScope)!==nativeManagedDigest(effective.delivery.writeScope))throw nativeManagedFault('native-item-scope-queue-recovery-required');
      const {reservations}=readNativeReservedItemScopes({repository,boundary});
      const blocking=reservations.find(row=>row.pendingSha256!==pendingSha256&&scopesOverlap(row.writeScope,writeScope));
      if(blocking)throw reservationFault('item-delivery-scope-collision',blocking.sliceId);
      const agyPort=createAgyFamilyDispatchAuthorityProducerPort({repository}),agyProducer=inspectSourceOwnedSessionAuthorityProducerRecord({boundary,producerPort:agyPort});
      const released=new Set(agyProducer.record.members.map(row=>inspectSourceOwnedSessionAuthorityMemberRecord({boundary,producerPort:agyPort,memberRef:row.memberRef}).record).filter(row=>row.phase==='released').map(row=>row.bindingSha256));
      const agy=readAgyAuthorityInventory({repository,namespaceIds:['registered-opaque-context-lifetimes']}),rank={reserved:0,armed:1,running:2,'terminal-observed':3},latestAgy=new Map();
      for(const row of agy.entries.filter(row=>row.value?.basis?.itemDelivery)){const prior=latestAgy.get(row.value.operationId);if(!prior||(rank[row.value.phase]??0)>(rank[prior.value.phase]??0)||row.value.phase===prior.value.phase&&(row.value.revision??0)>(prior.value.revision??0))latestAgy.set(row.value.operationId,row);}
      const settled=readSettledItemSliceIds({repository,boundary,governed});
      const agyBlocking=[...latestAgy.values()].find(row=>!released.has(row.value.bindingSha256)&&!settled.has(row.value.basis.itemDelivery.sliceId)&&scopesOverlap(row.value.basis.itemDelivery.writeScope,writeScope));
      if(agyBlocking)throw reservationFault('item-delivery-scope-collision',agyBlocking.value.basis.itemDelivery.sliceId);
      const location=sliceQueueLocation({root:repository.primaryRoot,planDir:dirname(governed.path)}),queueSource=readSliceQueueSource(location,{maxBytes:SLICE_QUEUE_MAX_BYTES}),queueBytes=queueSource.bytes;
      if(digest(queueBytes)!==governed.sha256)throw nativeManagedFault('native-item-scope-queue-cas');
      rawItem.writeScope=writeScope;
      if(!validateSliceQueue(raw).ok)throw nativeManagedFault('native-item-scope-queue-invalid');
      const postBytes=Buffer.from(JSON.stringify(raw,null,2)+'\n');
      if(unchanged&&nativeManagedDigest(item.writeScope)===nativeManagedDigest(effective.delivery.writeScope))return {status:'unchanged',code:'NGHS-ITEM-SCOPE-UNCHANGED',pendingSha256,memberRef:members[0].memberRef};
      // A replay may complete only the exact queued postimage already registered
      // by this original Source owner. Other queue edits require recovery.
      if(unchanged&&(!latest||digest(queueBytes)!==latest.value.queuePreimageSha256||digest(postBytes)!==latest.value.queuePostimageSha256))throw nativeManagedFault('native-item-scope-recovery-cas');
      const after=observeCurrentPlanApprovalForCalibration({rootDir:repository.primaryRoot});
      if(after.status!=='eligible'||after.stateSha256!==approval.stateSha256||after.approvalSha256!==approval.approvalSha256)throw nativeManagedFault('native-item-scope-approval-cas');
      recoverNativeAuthorityOperation({repository,owner,operation,port,boundary});
      let scopeRef=latest?.sourceFact,revision=amendments.length;
      if(!unchanged){
        revision++;
        if(revision>64)throw nativeManagedFault('native-item-scope-record-bound');
        const value={schema:'pipeline.native-goldfish-item-scope.v1',pendingSha256,bindingSha256:operation.bindingSha256,revision,previousScopeSha256:latest?.sourceFact.sha256??pendingSha256,
          allowedPaths,writeScope,queuePreimageSha256:digest(queueBytes),queuePostimageSha256:digest(postBytes)};
        scopeRef=writeExclusive(repository.commonDir,`authority-scope-${pendingSha256}-${revision}.json`,value);
        const refreshed=refreshSourceOwnedDispatchAuthorityMember({boundary,producerPort:port,memberHandle:operation.memberHandle,expectedMemberRef:operation.memberRef,operationHandle:operation.handle});operation.memberRef=refreshed.memberRef;
      }
      writeWorkingQueue(location,postBytes,queueSource,{maxBytes:SLICE_QUEUE_MAX_BYTES,casError:()=>nativeManagedFault('native-item-scope-queue-cas')});
      return {status:'amended',code:'NGHS-ITEM-SCOPE-AMENDED',pendingSha256,revision,scopeRef,memberRef:operation.memberRef,allowedPaths,writeScope};
    });
  }catch(error){return {status:'refused',code:error.code??'NGHS-ITEM-SCOPE-UNAVAILABLE',reason:error.reason??error.message,reservation:'retained',...(typeof error.repair==='string'?{repair:error.repair}:{})};}
}

function nativeItemQualifications(read,pendingSha256) {
  const original=read.entries.find(row=>row.relativePath===`authority-check-${pendingSha256}.json`);
  const amendments=read.entries.filter(row=>row.relativePath.startsWith(`authority-recheck-${pendingSha256}-`)).sort((a,b)=>a.value.revision-b.value.revision);
  return {original,amendments,latest:amendments.at(-1)??original};
}
function changedItemDependencies(before,after) {
  const previous=new Map(before.files.map(row=>[row.path,row]));
  if(previous.size!==after.files.length||after.files.some(row=>!previous.has(row.path)))throw nativeManagedFault('native-item-check-manifest-amendment-required');
  return after.files.filter(row=>nativeManagedDigest(row)!==nativeManagedDigest(previous.get(row.path))).map(row=>row.path).sort();
}
function nativeItemRecheckPlan({repository,boundary,pendingSha256}) {
  const owner=nativeAuthorityOwner(repository),port=createNativeGoldfishAuthorityProducerPort({repository}),read=nativeAuthorityScan(owner);
  const pending=read.entries.find(row=>row.relativePath.startsWith('pending-')&&row.sourceFact.sha256===pendingSha256);
  const operation=[...owner.operations.values()].find(row=>row.pendingSha256===pendingSha256);
  if(!pending?.value.binding.itemDelivery||!operation||operation.phase!=='terminal-observed')throw nativeManagedFault('native-item-not-delivered');
  const current=nativeManagedCurrentOwner(repository);
  if(current.association.state!=='bound'||nativeManagedDigest(current.association)!==nativeManagedDigest(operation.association))throw ownerFault('native-item-recheck-owner',{repository,operation,current,sliceId:pending.value.delivery?.sliceId});
  const producer=inspectSourceOwnedSessionAuthorityProducerRecord({boundary,producerPort:port});
  const members=producer.record.members.map(row=>inspectSourceOwnedSessionAuthorityMemberRecord({boundary,producerPort:port,memberRef:row.memberRef})).filter(row=>row.record.bindingSha256===operation.bindingSha256);
  if(members.length!==1||members[0].record.phase!=='terminal-observed')throw nativeManagedFault('native-item-recheck-released-or-foreign');
  const governed=resolveGovernedItemQueue({root:repository.primaryRoot});
  const item=governed.status==='required'?governed.normalized.slices.find(row=>row.id===pending.value.delivery.sliceId):null;
  const approval=observeCurrentPlanApprovalForCalibration({rootDir:repository.primaryRoot});
  if(!item||item.delivery.itemId!==pending.value.delivery.itemId||approval.status!=='eligible'||item.delivery.approvalSha256!==approval.approvalSha256
    ||nativeManagedDigest(deliveryBinding(item.delivery))!==nativeManagedDigest(deliveryBinding(pending.value.binding.itemDelivery))
    ||nativeManagedDigest(item.delivery.checks)!==nativeManagedDigest(pending.value.binding.itemDelivery.checks))throw nativeManagedFault('native-item-recheck-approved-course-unavailable');
  const {original,amendments,latest}=nativeItemQualifications(read,pendingSha256);
  if(!original||!latest)throw nativeManagedFault('native-item-targeted-evidence-required');
  const itemDelivery=pending.value.binding.itemDelivery,snapshot=itemCheckSnapshot(repository.primaryRoot,itemDelivery,repository.candidate);
  if(snapshot.contractSha256!==original.value.evidence.contractSha256)throw nativeManagedFault('native-item-check-contract-amendment-required');
  const changedPaths=changedItemDependencies(latest.value.evidence,snapshot);
  if(itemDelivery.checks.some(check=>changedPaths.includes(check.path)))throw nativeManagedFault('native-item-check-source-amendment-required');
  const impacted=itemDelivery.checks.filter(check=>check.dependencies.some(path=>changedPaths.includes(path)));
  const terminal=read.entries.find(row=>row.relativePath===`authority-terminal-${pendingSha256}.json`),receipt=read.entries.find(row=>row.sourceFact.sha256===terminal?.value.observationSha256);
  if(!receipt)throw nativeManagedFault('native-item-return-receipt-required');
  const ancestor=spawnSync('git',['-C',repository.primaryRoot,'merge-base','--is-ancestor',receipt.value.commit,repository.candidate.commit],{env:agyHostGitEnvironment(),shell:false,timeout:10000,maxBuffer:1024*1024});
  if(ancestor.error||ancestor.status!==0)throw nativeManagedFault('native-item-not-integrated-into-main');
  recoverNativeAuthorityOperation({repository,owner,operation,port,boundary});
  return {owner,port,operation,pending,itemDelivery,snapshot,changedPaths,impacted,latest,revision:amendments.length+1};
}
/** Requalify changed dependencies for the original retained item. Selection is
 * computed from real committed files; caller PASS, a new dispatch identity, or
 * unchanged inputs cannot request an ordinary test replay. */
export function requalifyNativeGoldfishItemDelivery(input={}) {
  try {
    if(!exact(input,['root','pendingSha256'])||!SHA.test(input.pendingSha256??''))throw nativeManagedFault('native-item-recheck-input');
    const {root,pendingSha256}=input,repository=inspectSignedDescriptorCustodyRepository(root);
    const before=withSessionAuthorityBoundary({repository},boundary=>nativeItemRecheckPlan({repository,boundary,pendingSha256}));
    if(!before.impacted.length)return {status:'unchanged',code:'NGHS-ITEM-NO-IMPACTED-CHECKS',executedCheckIds:[],reservation:'retained'};
    if(before.revision>64)throw nativeManagedFault('native-item-recheck-record-bound');
    const selected={...before.itemDelivery,checks:before.impacted};
    const observed=executeGovernedItemDeliveryChecks({root:repository.primaryRoot,itemDelivery:selected,candidate:repository.candidate});
    if(observed.status!=='observed')return {...observed,reservation:'retained'};
    const actual=inspectGovernedItemDeliveryChecks({root:repository.primaryRoot,handle:observed.handle,candidate:repository.candidate,itemDelivery:selected});
    return withSessionAuthorityBoundary({repository},boundary=>{
      const after=nativeItemRecheckPlan({repository,boundary,pendingSha256});
      if(after.latest.sourceFact.sha256!==before.latest.sourceFact.sha256||nativeManagedDigest(after.snapshot)!==nativeManagedDigest(before.snapshot))throw nativeManagedFault('native-item-recheck-cas');
      const results=after.itemDelivery.checks.map(check=>{
        const executed=actual.results.find(row=>row.id===check.id);
        if(executed)return {...executed,executionCandidate:repository.candidate,reusedFromSha256:null};
        const retained=after.latest.value.evidence.results.find(row=>row.id===check.id);
        if(!retained)throw nativeManagedFault('native-item-check-result-missing');
        return {...retained,executionCandidate:retained.executionCandidate??after.latest.value.evidence.candidate,reusedFromSha256:after.latest.sourceFact.sha256};
      });
      const evidence={schema:'pipeline.item-targeted-checks.v1',candidate:repository.candidate,contractSha256:after.snapshot.contractSha256,files:after.snapshot.files,results,
        verdict:results.every(row=>row.status===0&&!row.signal&&!row.error)?'passed':'failed'};
      const value={schema:'pipeline.native-goldfish-item-recheck.v1',pendingSha256,bindingSha256:after.operation.bindingSha256,revision:after.revision,
        previousCheckSha256:after.latest.sourceFact.sha256,changedPaths:after.changedPaths,impactedCheckIds:after.impacted.map(check=>check.id),evidence};
      const stored=writeExclusive(repository.commonDir,`authority-recheck-${pendingSha256}-${after.revision}.json`,value);
      const refreshed=refreshSourceOwnedDispatchAuthorityMember({boundary,producerPort:after.port,memberHandle:after.operation.memberHandle,expectedMemberRef:after.operation.memberRef,operationHandle:after.operation.handle});after.operation.memberRef=refreshed.memberRef;
      return {status:evidence.verdict==='passed'?'requalified':'targeted-failed',code:evidence.verdict==='passed'?'NGHS-ITEM-REQUALIFIED':'NGHS-ITEM-REQUALIFICATION-FAILED',revision:after.revision,
        executedCheckIds:value.impactedCheckIds,reusedCheckIds:after.itemDelivery.checks.filter(check=>!value.impactedCheckIds.includes(check.id)).map(check=>check.id),checkRef:stored,memberRef:refreshed.memberRef,reservation:'retained'};
    });
  }catch(error){return {status:'refused',code:error.code??'NGHS-ITEM-REQUALIFICATION-UNAVAILABLE',reason:error.reason??error.message,reservation:'retained',...(typeof error.repair==='string'?{repair:error.repair}:{})};}
}

/** C29 K-38 (Glossover, parallel run 2026-11-14): the stop's integration ran once, so a sibling stop writing the registry at the same moment
 * (SDC-AUTHORITY-CAS, a held lock, or one of the sibling races the terminal release already retries) left a delivered item "integration refused".
 * Those refusals are now repeated on a fresh boundary, as the terminal release does: at least NATIVE_BOUNDARY_REBIND_LIMIT rounds and further
 * rounds while the retry budget lasts, with a growing pause capped at one second. Every other refusal, and the last one, is returned.
 * SDC-AUTHORITY-CAS also carries structural refusals (a broken binding, a duplicate member, a drifted namespace) that a fresh boundary cannot
 * cure, and which of its reasons a sibling stop can cause on this path is not measured (the live K-38 refusal recorded no reason). So the named
 * race reasons get the whole budget, while any other SDC-AUTHORITY-CAS gets only the fixed NATIVE_BOUNDARY_REBIND_LIMIT rounds (a few seconds)
 * and is then returned. `deadlineMs` is a hard end the caller owns (the stop hook passes what is left of its own host timeout); no round starts
 * after it, the minimum round count included. */
export const NATIVE_INTEGRATION_RACE_REFUSALS=Object.freeze({
  'SDC-LOCK-HELD':Object.freeze(['registry-lock-held']),
  'SDC-AUTHORITY-CAS':Object.freeze(['reference-preimage-changed','publication-preimage-changed','read-generation-drift','release-prefix-changed','member-record-not-current','domain-transition-registry-concurrent-writer']),
});
export const NATIVE_INTEGRATION_RETRY_BUDGET_MS=60_000;
/** 'race' (a named sibling race: whole budget), 'unclassified-cas' (any other SDC-AUTHORITY-CAS: fixed rounds only) or null (returned at once). */
export function integrationRefusalRetryClass(result){
  if(result?.status!=='refused')return null;
  if((NATIVE_INTEGRATION_RACE_REFUSALS[result.code]??[]).includes(result.reason)||NATIVE_TERMINAL_SIBLING_RACES.includes(result.reason))return 'race';
  return result.code==='SDC-AUTHORITY-CAS'?'unclassified-cas':null;
}
export function integrateNativeGoldfishItemDelivery(args={},{once=integrateNativeGoldfishItemDeliveryOnce,budgetMs=NATIVE_INTEGRATION_RETRY_BUDGET_MS,deadlineMs=null,now=Date.now,pause=ms=>Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,ms)}={}) {
  const start=now();
  for(let attempt=1;;attempt+=1){
    const result=once(args),retry=integrationRefusalRetryClass(result);
    if(retry===null)return result;
    const wait=Math.min(100*attempt,1000);
    const pastDeadline=Number.isFinite(deadlineMs)&&now()+wait>deadlineMs;
    const roundsDone=attempt>=NATIVE_BOUNDARY_REBIND_LIMIT;
    if(pastDeadline||(roundsDone&&(retry==='unclassified-cas'||now()-start+wait>budgetMs)))return {...result,attempts:attempt};
    pause(wait);
  }
}
// C30J-J4 (SM-9, AC-112): the step that writes the integration record also retires the pending state it settles. Only `integrated` has such a step;
// `integrated-by-commit` and `cancelled` stay derived on read and retired by heal. The retirement is derived, never stored: it runs only while every
// fact it needs is read from the files in this boundary, and any doubt leaves the pending state where it is (heal retires it later, as before).
const INTEGRATED_ASIDE_SUFFIX='-integrated-pending';
const integratedAsideDirectory=repository=>join(repository.commonDir,'agent-pipeline/session-authority-abandoned');
/** The retained aside of a pending state this step retired, found from the retained files themselves (never from a stored status): the answer of a replay. */
function retainedIntegratedAside({repository,pendingSha256}){
  const base=integratedAsideDirectory(repository);
  let names;try{names=readdirSync(base);}catch{return null;}
  for(const name of names.filter(row=>row.endsWith(`-${pendingSha256.slice(0,12)}${INTEGRATED_ASIDE_SUFFIX}`))){
    try{
      const files=readdirSync(join(base,name));
      if(files.includes(`authority-integration-${pendingSha256}.json`)&&files.some(file=>file.startsWith('pending-')&&digest(readFileSync(join(base,name,file)))===pendingSha256))return name;
    }catch{/* an unreadable aside proves nothing */}
  }
  return null;
}
/** The integration records (with their pending state and latest scope amendment) of every retained aside this step wrote; an unreadable aside yields nothing. */
function readRetainedIntegratedRows(repository){
  const base=integratedAsideDirectory(repository),rows=[];
  let names;try{names=readdirSync(base);}catch{return rows;}
  for(const name of names.filter(row=>row.endsWith(INTEGRATED_ASIDE_SUFFIX)).sort()){
    try{
      const dir=join(base,name),files=readdirSync(dir),json=file=>JSON.parse(readFileSync(join(dir,file),'utf8'));
      const pendingFile=files.find(file=>file.startsWith('pending-')),integrationFile=files.find(file=>/^authority-integration-[a-f0-9]{64}\.json$/u.test(file));
      if(!pendingFile||!integrationFile)continue;
      const sha=integrationFile.slice('authority-integration-'.length,-'.json'.length);
      if(digest(readFileSync(join(dir,pendingFile)))!==sha)continue;
      const value=json(integrationFile),pending=json(pendingFile);
      if(value?.schema!=='pipeline.native-goldfish-item-integration.v1'||value.pendingSha256!==sha)continue;
      const scopes=files.filter(file=>file.startsWith(`authority-scope-${sha}-`)).map(json).sort((a,b)=>a.revision-b.revision);
      rows.push({value,pending,writeScope:scopes.at(-1)?.writeScope??pending.delivery?.writeScope});
    }catch{/* an unreadable aside proves nothing: it releases nothing */}
  }
  return rows;
}
/** Retires the integrated pending state with its authority records and agent association (moved aside and retained, never deleted) and moves the
 * registry baseline in the same boundary. Kept, with the reason and the repair, whenever a sibling could still need the files or a reader would lose a fact. */
function retireIntegratedNativePending({repository,owner,boundary,operation,pendingSha256}){
  const repair=`node ${fileURLToPath(new URL('../scripts/routine-repair.mjs',import.meta.url))} run settled-pending-aside --root ${repository.primaryRoot} --reason "<why>"`;
  const kept=reason=>({status:'kept',reason,repair});
  const dir=join(repository.commonDir,'agent-pipeline/run/native-goldfish-host-commit');
  const moved=[];let aside=null;
  const putBack=()=>{for(const file of moved.splice(0).reverse()){try{renameSync(join(aside,file),join(dir,file));}catch{/* the retained copy is intact; heal names the rest */}}};
  try{
    const read=nativeAuthorityScan(owner),entry=read.entries.find(row=>row.relativePath.startsWith('pending-')&&row.sourceFact.sha256===pendingSha256);
    if(!entry)return kept('the pending state is not on disk');
    const terminalOf=row=>read.entries.find(other=>other.relativePath===`authority-terminal-${row.sourceFact.sha256}.json`);
    const others=read.entries.filter(row=>row.relativePath.startsWith('pending-')&&row!==entry);
    // A dispatch that is not terminal is in flight, and a sibling's lineage proof (terminal record, receipt, public terminal files) may name this one.
    const open=others.filter(row=>!terminalOf(row));
    if(open.length)return kept(`${open.length} other dispatch(es) are still in flight (a pending state without a terminal record), so this pending state is kept for their lineage and their registry baseline`);
    // Only a receipt that a sibling still on disk names as its terminal observation counts (the receipt of a retired sibling stays behind and proves nothing).
    if(others.some(row=>{const receipt=read.entries.find(other=>other.sourceFact.sha256===terminalOf(row).value.observationSha256);return Array.isArray(receipt?.value?.foreignCommits)&&receipt.value.foreignCommits.some(proof=>proof?.pendingSha256===pendingSha256);}))return kept('a sibling receipt names this pending state as its lineage proof');
    // The integration record is read by dependency admission; it leaves only when commit evidence derives the same fact (Dispatch: <slice> (goldfish)).
    const governed=resolveGovernedItemQueue({root:repository.primaryRoot}),sliceId=entry.value.delivery?.sliceId;
    if(governed.status!=='required'||!readOrchestratorCommitIntegratedSlices({root:repository.primaryRoot,candidateCommit:repository.candidate.commit,slices:governed.normalized.slices}).includes(sliceId))return kept('commit evidence (a commit with the trailer Dispatch: <slice> (goldfish)) does not prove the slice integrated, so the integration record stays the only record of it');
    const plan=planSettledPending({pendingDir:dir,reservations:[{pending:entry.relativePath,status:'ok',settled:'integrated',dispatchId:entry.value.binding?.dispatchId??null,sliceId,commit:null}]});
    if(plan.kept.length||plan.retire.length!==1)return kept(plan.kept[0]?.reason??'the pending state could not be planned for retirement');
    const files=[plan.retire[0].name,...plan.retire[0].siblings,...read.entries.filter(row=>row.relativePath.startsWith('agent-')&&row.value?.pendingFile===entry.relativePath).map(row=>row.relativePath)];
    const name=`${new Date().toISOString().replace(/[^0-9]/gu,'')}-${pendingSha256.slice(0,12)}${INTEGRATED_ASIDE_SUFFIX}`;
    aside=join(integratedAsideDirectory(repository),name);
    mkdirSync(aside,{recursive:true,mode:0o700});
    for(const file of files){renameSync(join(dir,file),join(aside,file));moved.push(file);}
    // The registry baseline moves in this same boundary: nothing of this producer is in flight (checked above), so the heal re-anchors exactly this retirement.
    // The scan inside it drops the operation of the retired pending state, because the retained aside proves the retirement.
    const healed=healSessionAuthorityDrift({boundary});
    if(healed.status!=='readable'){putBack();return kept(`the registry baseline could not be moved with the retirement (${healed.code??healed.status}); the files were put back`);}
    return {status:'retired',aside:name,files:files.length};
  }catch(error){
    putBack();
    return kept(`the retirement was not completed (${String(error?.reason??error?.message??error).slice(0,160)}); files moved so far were put back`);
  }
}
/** Elephant integration acknowledgement only after Source-bound targeted
 * delivery and Main ancestry/content readback. It never executes ordinary tests. */
function integrateNativeGoldfishItemDeliveryOnce({root,pendingSha256}={}) {
  try {
    if(!SHA.test(pendingSha256??''))throw nativeManagedFault('native-item-pending-selector');
    const repository=inspectSignedDescriptorCustodyRepository(root),owner=nativeAuthorityOwner(repository),port=createNativeGoldfishAuthorityProducerPort({repository});
    return withSessionAuthorityBoundary({repository},boundary=>{
      const read=nativeAuthorityScan(owner),entry=read.entries.find(row=>row.relativePath.startsWith('pending-')&&row.sourceFact.sha256===pendingSha256);
      if(!entry){const retained=retainedIntegratedAside({repository,pendingSha256});if(retained!==null)return {status:'integrated',code:'NGHS-ITEM-INTEGRATED',replayed:true,retirement:{status:'retired',aside:retained}};}
      const operation=[...owner.operations.values()].find(row=>row.pendingSha256===pendingSha256);
      if(!entry?.value.delivery||!entry.value.binding.itemDelivery||!operation||operation.phase!=='terminal-observed')throw nativeManagedFault('native-item-not-delivered');
      const current=nativeManagedCurrentOwner(repository);
      if(current.association.state!=='bound'||nativeManagedDigest(current.association)!==nativeManagedDigest(operation.association))throw ownerFault('native-item-integration-owner',{repository,operation,current,sliceId:entry.value.delivery?.sliceId});
      const producer=inspectSourceOwnedSessionAuthorityProducerRecord({boundary,producerPort:port});
      const members=producer.record.members.map(row=>inspectSourceOwnedSessionAuthorityMemberRecord({boundary,producerPort:port,memberRef:row.memberRef})).filter(row=>row.record.bindingSha256===operation.bindingSha256);
      if(members.length!==1)throw nativeManagedFault('native-item-integration-member');
      const terminal=read.entries.find(row=>row.relativePath===`authority-terminal-${pendingSha256}.json`);
      const qualifications=nativeItemQualifications(read,pendingSha256),check=qualifications.latest,originalCheck=qualifications.original;
      const receipt=read.entries.find(row=>row.sourceFact.sha256===terminal?.value.observationSha256);
      const evidence=check?.value.evidence;
      if(!terminal||!check||!receipt||evidence?.verdict!=='passed'||evidence.results.some(row=>row.status!==0||row.signal||row.error)
        ||originalCheck?.value.evidence.candidate.commit!==receipt.value.commit||originalCheck?.value.evidence.candidate.tree!==receipt.value.tree)throw nativeManagedFault('native-item-targeted-evidence-required');
      const ancestor=spawnSync('git',['-C',repository.primaryRoot,'merge-base','--is-ancestor',receipt.value.commit,repository.candidate.commit],{env:agyHostGitEnvironment(),shell:false,timeout:10000,maxBuffer:1024*1024});
      if(ancestor.error||ancestor.status!==0)throw nativeManagedFault('native-item-not-integrated-into-main');
      const snapshot=itemCheckSnapshot(repository.primaryRoot,entry.value.binding.itemDelivery,repository.candidate);
      if(snapshot.contractSha256!==evidence.contractSha256||nativeManagedDigest(snapshot.files)!==nativeManagedDigest(evidence.files))throw nativeManagedFault('native-item-impacted-dependency-check-required');
      const prior=read.entries.find(row=>row.relativePath===`authority-integration-${pendingSha256}.json`);
      if(members[0].record.phase==='released'){
        if(!prior)throw nativeManagedFault('native-item-release-without-integration');
        return {status:'integrated',code:'NGHS-ITEM-INTEGRATED',memberRef:members[0].memberRef,replayed:true,retirement:retireIntegratedNativePending({repository,owner,boundary,operation,pendingSha256})};
      }
      recoverNativeAuthorityOperation({repository,owner,operation,port,boundary});
      const value={schema:'pipeline.native-goldfish-item-integration.v1',pendingSha256,bindingSha256:operation.bindingSha256,kind:'integrated',
        itemId:entry.value.delivery.itemId,sliceId:entry.value.delivery.sliceId,mainCandidate:repository.candidate,checkSha256:check.sourceFact.sha256,
        recordSha256:terminal.value.recordSha256,files:snapshot.files};
      const stored=prior?{sha256:prior.sourceFact.sha256}:writeExclusive(repository.commonDir,`authority-integration-${pendingSha256}.json`,value);
      if(prior&&nativeManagedDigest(prior.value)!==nativeManagedDigest(value))throw nativeManagedFault('native-item-integration-replay-drift');
      const refreshed=refreshSourceOwnedDispatchAuthorityMember({boundary,producerPort:port,memberHandle:operation.memberHandle,expectedMemberRef:operation.memberRef,operationHandle:operation.handle});operation.memberRef=refreshed.memberRef;
      const terminalHandle=Object.freeze({});nativeItemTerminals.set(terminalHandle,{owner,pendingSha256,integrationSha256:stored.sha256});
      const released=releaseSessionAuthorityMember({boundary,producerPort:port,memberHandle:operation.memberHandle,expectedMemberRef:operation.memberRef,terminalHandle});
      return {status:'integrated',code:'NGHS-ITEM-INTEGRATED',releaseRef:released.releaseRef,memberRef:released.memberRef,retirement:retireIntegratedNativePending({repository,owner,boundary,operation,pendingSha256})};
    });
  }catch(error){return {status:'refused',code:error.code??'NGHS-ITEM-INTEGRATION-UNAVAILABLE',reason:error.reason??error.message,...(typeof error.repair==='string'?{repair:error.repair}:{})};}
}

const itemReadinessHandles=new WeakMap();
/** Opaque readiness observation consumed by the pure queue projection. A
 * serialized integratedIds/PASS object cannot promote v2 dependencies. */
export function observeGovernedItemIntegrationReadiness({root,admissionDeadline=null,publishRetry}={}) {
  try {
    const governed=resolveGovernedItemQueue({root});if(governed.status!=='required')return governed;
    const repository=inspectSignedDescriptorCustodyRepository(root);
    // PF-41: a repository whose session-authority registry was never created holds no native
    // integration record, so commit evidence alone decides; every other registry fault still refuses.
    let native,nativeRegistry='read';
    // C19I-W236: the admission's readiness read waits for a sibling launch's registry lock within the admission deadline (only a lock met before the read ran is retried).
    try{native=retryPublishWhileLockHeld(entered=>withSessionAuthorityBoundary({repository},boundary=>{entered.value=true;return readNativeIntegratedSlices({governed,repository,boundary,checkSource:'worktree'}).integrated;}),admissionDeadline,publishRetry);}
    catch(error){if(!sessionAuthorityRegistryAbsent(error))throw error;native=[];nativeRegistry='absent';}
    const integrated=[...new Set([...native,...readOrchestratorCommitIntegratedSlices({root:repository.primaryRoot,candidateCommit:repository.candidate.commit,slices:governed.normalized.slices})])];
    const handle=Object.freeze({});itemReadinessHandles.set(handle,{queueSha256:nativeManagedDigest(governed.queue),integrated,observedAt:Date.now()});
    return {status:'observed',code:'SQ-ITEM-INTEGRATION-READBACK',handle,integrated:[...integrated],nativeRegistry};
  }catch(error){return {status:'refused',code:error.code??'SQ-ITEM-INTEGRATION-READBACK-UNAVAILABLE',reason:error.reason??error.message,...(typeof error.repair==='string'?{repair:error.repair}:{})};}
}
/** D40: an orchestrator-committed slice is integrated for dependency admission only on commit
 * evidence — a non-merge commit reachable from the candidate, strictly after the slice's base,
 * whose trailers carry exactly `Dispatch: <slice> (goldfish)`, and which touches the slice's write
 * scope. D40b: the commit may be the orchestrator's (`Commit-Act: orchestrator`) or the Goldfish's
 * own. D40a: a stopped attempt is superseded when a same-item
 * slice that depends on it is integrated by that evidence. A git fault releases nothing. */
// PF-55: the result is a pure function of the candidate's immutable history and the slice rows, so a process
// reads it once per (root, candidate, rows) instead of once per collision check.
const commitIntegrationMemo=new Map();
export function readOrchestratorCommitIntegratedSlices(args) { return [...scanOrchestratorCommitIntegration(args).result]; }
/** The integrating commit per slice that the same scan found by direct evidence (a superseded stopped attempt has none). */
export function readOrchestratorCommitIntegratedCommits(args) { return new Map(scanOrchestratorCommitIntegration(args).commits); }
function scanOrchestratorCommitIntegration({root,candidateCommit,slices}) {
  const run=args=>spawnSync('git',['-C',root,...args],{env:agyHostGitEnvironment(),shell:false,timeout:30000,maxBuffer:64*1024*1024,encoding:'utf8'});
  const live=(slices??[]).filter(row=>row&&row.state!=='cancelled'&&row.tier!=='critic'&&Array.isArray(row.writeScope)&&row.writeScope.length>0
    &&row.writeScope.every(path=>typeof path==='string')&&typeof row.delivery?.baseCommit==='string'&&/^[0-9a-f]{40}$/u.test(row.delivery.baseCommit));
  const none={result:[],commits:new Map()};
  if(!live.length||typeof candidateCommit!=='string'||!/^[0-9a-f]{40}$/u.test(candidateCommit))return none;
  const memoKey=`${root}\0${candidateCommit}\0${nativeManagedDigest(live)}`;
  if(commitIntegrationMemo.has(memoKey))return commitIntegrationMemo.get(memoKey);
  const log=run(['log','--no-merges','--fixed-strings','--grep=(goldfish)','--name-only',
    '--format=%x1e%H%x00%(trailers:key=Dispatch,valueonly,separator=%x1f)%x00',candidateCommit,'--']);
  if(log.status!==0)return none;
  const byId=new Map(live.map(row=>[row.id,row])),direct=new Set(),commits=new Map();
  for(const record of log.stdout.split('\x1e')){
    const [sha,dispatch='',names='']=record.split('\x00');
    if(!/^[0-9a-f]{40}$/u.test(sha?.trim()??''))continue;
    const touched=names.split('\n').map(path=>path.trim()).filter(Boolean);
    for(const value of dispatch.split('\x1f').map(entry=>entry.trim())){
      const match=/^(\S+) \(goldfish\)$/u.exec(value),slice=match&&byId.get(match[1]);
      if(!slice||direct.has(slice.id)||sha.trim()===slice.delivery.baseCommit||!touched.some(path=>scopesOverlap([path],slice.writeScope)))continue;
      if(run(['merge-base','--is-ancestor',slice.delivery.baseCommit,sha.trim()]).status===0){direct.add(slice.id);commits.set(slice.id,sha.trim());}
    }
  }
  // Only a `ready` predecessor can be a stopped attempt; held, deferred or blocked slices keep their hold.
  const superseded=live.filter(row=>!direct.has(row.id)&&row.state==='ready'&&live.some(next=>next.id!==row.id&&direct.has(next.id)&&(next.dependsOn??[]).includes(row.id)
    &&typeof row.delivery.itemId==='string'&&next.delivery.itemId===row.delivery.itemId)).map(row=>row.id);
  const result=[...direct,...superseded];
  if(commitIntegrationMemo.size>=64)commitIntegrationMemo.delete(commitIntegrationMemo.keys().next().value);
  const scan={result,commits};
  commitIntegrationMemo.set(memoKey,scan);
  return scan;
}
/** Only the never-created registry catalogue counts as absent; a missing member or any other fault does not. */
export function sessionAuthorityRegistryAbsent(error) {
  return error?.code==='ENOENT'&&typeof error.path==='string'&&/[\\/]session-authority[\\/]catalogue\.json$/u.test(error.path);
}
export function readGovernedItemIntegrationReadiness(handle,queue) {
  const held=itemReadinessHandles.get(handle);
  return held&&Date.now()-held.observedAt<10000&&held.queueSha256===nativeManagedDigest(queue)?[...held.integrated]:[];
}

/** A released reservation is distinct from delivery readiness. Only actual
 * Source member release permits collision reuse; old generic records cannot. */
export function readNativeReleasedItemReservations({repository,boundary}) {
  const port=createNativeGoldfishAuthorityProducerPort({repository});
  const producer=inspectSourceOwnedSessionAuthorityProducerRecord({boundary,producerPort:port});
  const released=new Set(inspectNativeMemberRecords({boundary,port,producer}).map(member=>member.record).filter(row=>row.phase==='released').map(row=>row.bindingSha256));
  const owner=nativeAuthorityOwner(repository);nativeAuthorityScan(owner);
  return {releasedPendingHashes:[...owner.operations.values()].filter(row=>released.has(row.bindingSha256)).map(row=>row.pendingSha256)};
}

// D177: one computation per (boundary, governed queue sha256, candidate commit, shape) within ONE admission. The memo lives on a
// WeakMap keyed by the boundary object, so it dies with the admission and is never module-global state that survives one.
const admissionMemos=new WeakMap();
export function memoPerAdmission(boundary,key,compute){
  if(!boundary||typeof boundary!=='object')return compute();
  let memo=admissionMemos.get(boundary);if(!memo){memo=new Map();admissionMemos.set(boundary,memo);}
  if(!memo.has(key))memo.set(key,compute());
  return memo.get(key);
}
// PF-86: the commit-evidence git read needs no registry boundary, so it runs BEFORE the lock and is adopted inside the boundary
// only when the queue digest and the candidate commit still match (its validity key); otherwise it is re-read under the boundary.
export function prescanCommitIntegratedSlices({repository,governed,read=readOrchestratorCommitIntegratedSlices}){
  if(governed?.status!=='required')return null;
  return {queueSha256:governed.sha256,candidateCommit:repository.candidate.commit,integrated:read({root:repository.primaryRoot,candidateCommit:repository.candidate.commit,slices:governed.normalized.slices})};
}
export function adoptPrescanInBoundary({boundary,repository,governed,prescan,read=readOrchestratorCommitIntegratedSlices}){
  const key=JSON.stringify(['commit-integrated',governed.sha256,repository.candidate.commit]);
  if(prescan&&prescan.queueSha256===governed.sha256&&prescan.candidateCommit===repository.candidate.commit){
    memoPerAdmission(boundary,key,()=>prescan.integrated);return {status:'reused'};
  }
  memoPerAdmission(boundary,key,()=>read({root:repository.primaryRoot,candidateCommit:repository.candidate.commit,slices:governed.normalized.slices}));
  return {status:prescan?'recomputed-after-drift':'computed'};
}
// PF-86 c2: the registry-dependent admission facts (integrated slices for the item's dependencies, the settled set, the member records
// they read) are computed through the lock-free registry read scope and carried with the registry generation, the queue digest and the
// candidate commit. They are adopted into the per-admission memo under the real boundary only when all three still match; otherwise the
// ordinary in-boundary reads run (one bounded re-read, never an adoption of stale facts). A fault in the scan returns null: same fallback.
export function prescanAdmissionFacts({repository,governed,dependsOn=[],slowScan=null}){
  if(governed?.status!=='required')return null;
  const {result,generation}=withSessionAuthorityReadScope({repository},boundary=>{
    if(typeof slowScan==='function')slowScan();
    readNativeIntegratedSlices({governed,repository,boundary,only:new Set(dependsOn)});
    readSettledItemSliceIds({repository,boundary,governed});
    return [...(admissionMemos.get(boundary)??new Map())];
  });
  return {generation,queueSha256:governed.sha256,candidateCommit:repository.candidate.commit,entries:result};
}
export function adoptAdmissionFacts({boundary,repository,governed,facts}){
  if(!facts)return {status:'computed'};
  let current=null;try{current=readSessionAuthorityGeneration({repository});}catch{current=null;}
  if(current!==null&&facts.generation===current&&facts.queueSha256===governed.sha256&&facts.candidateCommit===repository.candidate.commit){
    for(const [key,value] of facts.entries)memoPerAdmission(boundary,key,()=>value);
    return {status:'reused'};
  }
  return {status:'recomputed-after-drift'};
}
// D182: every member record is a full registry read (about 0.8 s each with 25 members). The integrated-slice computation and the
// released-reservation read both walked all members, and the computation itself ran once per (skipCancelled, only) shape, so one
// admission read every member four times. The records are read ONCE per admission and member set; the memo lives on the boundary.
export function inspectNativeMemberRecords({boundary,port,producer,inspectMany=inspectSourceOwnedSessionAuthorityMemberRecords}) {
  const refs=producer.record.members.map(row=>row.memberRef);
  return memoPerAdmission(boundary,JSON.stringify(['native-member-records',refs]),()=>inspectMany({boundary,producerPort:port,memberRefs:refs}));
}
// C29 K-37 follow-up: checkSource 'commit' (default) reads an integrated item's check sources from the candidate commit, so an in-flight
// edit never aborts a stop; 'worktree' is the dependency-readiness read of observeGovernedItemIntegrationReadiness, which still refuses
// while an integrated item's checker differs in the working tree (a weakened checker must not release a dependent, NGHS12).
export function readNativeIntegratedSlices({governed,repository,boundary,skipCancelled=false,only=null,checkSource='commit'}) {
  if(checkSource!=='commit'&&checkSource!=='worktree')throw new TypeError('checkSource must be commit or worktree');
  const key=JSON.stringify(['native-integrated',governed.sha256,repository.candidate.commit,skipCancelled,only?[...only].sort():null,checkSource]);
  const memo=memoPerAdmission(boundary,key,()=>computeNativeIntegratedSlices({governed,repository,boundary,skipCancelled,only,checkSource}));
  return {integrated:[...memo.integrated],releasedPendingHashes:[...memo.releasedPendingHashes]};
}
function computeNativeIntegratedSlices({governed,repository,boundary,skipCancelled,only,checkSource}) {
  const cancelled=new Set(skipCancelled?governed.normalized.slices.filter(row=>row.state==='cancelled').map(row=>row.id):[]);
  const port=createNativeGoldfishAuthorityProducerPort({repository});
      const producer=inspectSourceOwnedSessionAuthorityProducerRecord({boundary,producerPort:port}),read=readNativeManagedInventory(repository,'native-goldfish')[0];
      const members=inspectNativeMemberRecords({boundary,port,producer});
      const integrated=[],{releasedPendingHashes}=readNativeReleasedItemReservations({repository,boundary});
      // C30J-J4: the integration records of retired pending states are read from their retained asides, so the checker-snapshot gate below (a weakened
      // checker must not release a dependent, NGHS12) is the same whether the record is still in the namespace or was retired by its own integration step.
      const liveRows=read.entries.filter(entry=>entry.relativePath.startsWith('authority-integration-')).map(row=>{
        const found=read.entries.find(entry=>entry.relativePath.startsWith('pending-')&&entry.sourceFact.sha256===row.value.pendingSha256);
        return {value:row.value,pending:found?.value,writeScope:()=>effectiveNativePendingState(read,found).delivery.writeScope,live:true};
      });
      for(const row of [...liveRows,...readRetainedIntegratedRows(repository).map(retained=>({value:retained.value,pending:retained.pending,writeScope:()=>retained.writeScope,live:false}))]) {
        if(!members.some(member=>member.record.phase==='released'&&member.record.bindingSha256===row.value.bindingSha256))continue;
        if(row.live)releasedPendingHashes.push(row.value.pendingSha256);
        // D177: the per-row proof (a git read per row) runs only for rows the caller can still use. A settled-set caller
        // unions the cancelled slices anyway, and a dependency caller needs only its own dependsOn ids; releasedPendingHashes
        // above stays complete in every shape.
        if(only&&!only.has(row.value.sliceId))continue;
        if(cancelled.has(row.value.sliceId))continue;
        const pending={value:row.pending};
        const item=governed.normalized.slices.find(item=>item.id===row.value.sliceId&&item.delivery.itemId===row.value.itemId);
        if(!pending.value?.binding?.itemDelivery||!item)continue;
        const briefing=pending.value.binding.itemDelivery;
        if(item.delivery.baseCommit!==pending.value.binding.candidateCommit||nativeManagedDigest(item.writeScope)!==nativeManagedDigest(row.writeScope())
          ||nativeManagedDigest(deliveryBinding(item.delivery))!==nativeManagedDigest(deliveryBinding(briefing))||nativeManagedDigest(item.delivery.checks)!==nativeManagedDigest(briefing.checks))continue;
        // C29 K-37 (Glossover): integration is a fact about commits. The working-tree snapshot threw item-check-source-not-candidate whenever an
        // in-flight dispatch had edited an earlier item's check file in its own scope, and that aborted the whole stop of the dispatch before its
        // host commit. The earlier item's check sources are read from the candidate commit itself; a later commit that changed them still drops it.
        const current=checkSource==='worktree'
          ?itemCheckSnapshot(repository.primaryRoot,pending.value.binding.itemDelivery,repository.candidate).files
          :itemCheckCommittedFiles(repository.primaryRoot,pending.value.binding.itemDelivery,repository.candidate);
        if(current===null||nativeManagedDigest(current)!==nativeManagedDigest(row.value.files))continue;
        integrated.push(item.id);
      }
  const agy=readAgyIntegratedItemDelivery({repository,boundary,governed});
  return {integrated:[...new Set([...integrated,...agy.integratedSliceIds])],releasedPendingHashes};
}

/** D51 (2): the slices whose item reservations no longer block an owner, criterion or write-scope check:
 * integrated by a native record or by D40/D40b commit evidence, or cancelled in the governed queue.
 * Every native and AGY collision check reads this one definition. */
export function settledItemSlices(integratedIds,governed){
  return new Set([...integratedIds,...(governed?.status==='required'?governed.normalized.slices.filter(row=>row.state==='cancelled').map(row=>row.id):[])]);
}
export function readSettledItemSliceIds({repository,boundary,governed=resolveGovernedItemQueue({root:repository.primaryRoot})}={}) {
  if(governed?.status!=='required')return new Set();
  const {integrated}=readNativeIntegratedSlices({governed,repository,boundary,skipCancelled:true});
  return settledItemSlices([...integrated,...memoPerAdmission(boundary,JSON.stringify(['commit-integrated',governed.sha256,repository.candidate.commit]),()=>readOrchestratorCommitIntegratedSlices({root:repository.primaryRoot,candidateCommit:repository.candidate.commit,slices:governed.normalized.slices}))],governed);
}
/** The repair a reservation collision names: the slice that still holds it and the commands that release it. */
export function itemReservationRepair(sliceId) {
  return typeof sliceId==='string'
    ?`slice ${sliceId} still holds this reservation. If it delivered, its "Dispatch: ${sliceId} (goldfish)" commit releases it. If its Goldfish no longer runs: node ${SLICE_QUEUE_SCRIPT} cancel ${sliceId} --started --reason "<why>" ${cancelClassArg()} (${cancelClassTeaching()})`
    :'a reservation that names no slice holds this item; report it to the PO with the refusal';
}
function reservationFault(reason,sliceId){return Object.assign(nativeManagedFault(reason),{repair:itemReservationRepair(sliceId)});}
/** D205 (PO, 2026-10-30): the one reservation predicate of the native and the Antigravity route. A held reservation blocks a new slice only
 * when it is the same slice (a slice is never admitted twice) or its write scope overlaps the new slice's scope. Binding the same item or the
 * same criterion no longer refuses by itself: every maintenance package binds one placeholder item and criterion, so that rule (PF-66)
 * serialised every dispatch. An unjudgeable scope overlaps (scopesOverlap answers true), the safe direction.
 * Both arguments are `{sliceId, writeScope}`; the answer is `'same-slice'`, `'scope'` or `null`. */
export function itemReservationCollision(pending,next) {
  if(typeof pending?.sliceId==='string'&&pending.sliceId===next?.sliceId)return 'same-slice';
  return scopesOverlap(pending?.writeScope,next?.writeScope)?'scope':null;
}
/** The native refusal reason for an itemReservationCollision answer. */
export function itemReservationCollisionReason(collision) {
  return collision==='same-slice'?'item-delivery-owner-collision':'item-delivery-scope-collision';
}
/** D52 (2): a dirty host baseline names its paths and the repair, not only its code. */
function baselineFault(captured) {
  const fault=nativeManagedFault(captured.code);
  if(captured.code!=='AGY-HOST-BASELINE-DIRTY')return fault;
  if(captured.headMatches===false)return Object.assign(fault,{repair:'HEAD is no longer the binding\'s candidate: regenerate the binding at the current HEAD (dispatch-briefing.mjs binding) and dispatch again'});
  const paths=captured.dirtyPaths??[],state=paths.filter(path=>/(^|\/)pipeline-state\.json$/u.test(path));
  return Object.assign(fault,{repair:`commit or restore these tracked paths before dispatching: ${paths.join(', ')||'(none named)'}${state.length?`; the push-approval record approve-push leaves in ${state.join(', ')} is committed once its approved push has landed: write the subject "chore(pipeline-state): fold pending push-approval record" to a message file, then git commit -F <message file> -- ${state.join(' ')}`:''}`});
}

function validItemCheckpoint(value) {
  return exact(value,['schema','declaredPhase','contextPaths','remainingClauses','summary'])&&value.schema==='pipeline.item-owned-checkpoint.v1'
    &&['analysis','design','implementation','targeted-checks','integration-pending','blocked'].includes(value.declaredPhase)
    &&Array.isArray(value.contextPaths)&&value.contextPaths.length<=64&&value.contextPaths.every(path=>normalizeScope(path).ok)
    &&Array.isArray(value.remainingClauses)&&value.remainingClauses.length<=64&&value.remainingClauses.every(id=>ID.test(id))
    &&typeof value.summary==='string'&&Buffer.byteLength(value.summary)<=4096&&!value.summary.includes('\0');
}
/** Durable owner-declared context, explicitly distinct from host-observed tools
 * or tests. Forged phase/prose cannot produce delivery or acceptance. */
export function checkpointNativeGoldfishItemDelivery({root,pendingSha256,checkpoint}={}) {
  try {
    if(!SHA.test(pendingSha256??'')||!validItemCheckpoint(checkpoint))throw nativeManagedFault('native-item-checkpoint-input');
    const repository=inspectSignedDescriptorCustodyRepository(root),owner=nativeAuthorityOwner(repository),port=createNativeGoldfishAuthorityProducerPort({repository});
    return withSessionAuthorityBoundary({repository},boundary=>{
      const read=nativeAuthorityScan(owner),pending=read.entries.find(row=>row.relativePath.startsWith('pending-')&&row.sourceFact.sha256===pendingSha256);
      const operation=[...owner.operations.values()].find(row=>row.pendingSha256===pendingSha256),current=nativeManagedCurrentOwner(repository);
      if(!pending?.value.delivery||!operation||current.association.state!=='bound'||nativeManagedDigest(current.association)!==nativeManagedDigest(operation.association))throw ownerFault('native-item-checkpoint-owner',{repository,operation:pending?.value.delivery?operation:null,current,sliceId:pending?.value.delivery?.sliceId});
      recoverNativeAuthorityOperation({repository,owner,operation,port,boundary});
      const revision=read.entries.filter(row=>row.relativePath.startsWith(`authority-checkpoint-${pendingSha256}-`)).length+1;
      if(revision>64)throw nativeManagedFault('native-item-checkpoint-limit');
      const stored=writeExclusive(repository.commonDir,`authority-checkpoint-${pendingSha256}-${revision}.json`,{schema:'pipeline.native-goldfish-item-checkpoint.v1',pendingSha256,bindingSha256:operation.bindingSha256,revision,checkpoint});
      const refreshed=refreshSourceOwnedDispatchAuthorityMember({boundary,producerPort:port,memberHandle:operation.memberHandle,expectedMemberRef:operation.memberRef,operationHandle:operation.handle});operation.memberRef=refreshed.memberRef;
      return {status:'checkpointed',code:'NGHS-ITEM-CHECKPOINTED',revision,checkpointRef:stored,memberRef:operation.memberRef};
    });
  }catch(error){return {status:'refused',code:error.code??'NGHS-ITEM-CHECKPOINT-UNAVAILABLE',reason:error.reason??error.message,...(typeof error.repair==='string'?{repair:error.repair}:{})};}
}
export function cancelNativeGoldfishItemDelivery({root,pendingSha256}={}) {
  try {
    const repository=inspectSignedDescriptorCustodyRepository(root),owner=nativeAuthorityOwner(repository);
    const read=nativeAuthorityScan(owner),pending=read.entries.find(row=>row.relativePath.startsWith('pending-')&&row.sourceFact.sha256===pendingSha256);
    const current=nativeManagedCurrentOwner(repository),operation=[...owner.operations.values()].find(row=>row.pendingSha256===pendingSha256);
    if(!pending?.value.delivery||current.association.state!=='bound'||!operation||nativeManagedDigest(current.association)!==nativeManagedDigest(operation.association))throw ownerFault('native-item-cancel-owner',{repository,operation:pending?.value.delivery?operation:null,current,sliceId:pending?.value.delivery?.sliceId});
    return {status:'refused',code:'NGHS-ITEM-CANCELLATION-WITNESS-UNAVAILABLE',reservation:'retained',
      repair:'The native host must provide an authenticated opaque child-disposal witness resolving this pending hash and logical agent identity; parent-process exit or caller hook prose is insufficient.'};
  }catch(error){return {status:'refused',code:error.code??'NGHS-ITEM-CANCELLATION-UNAVAILABLE',reason:error.reason??error.message,reservation:'retained',...(typeof error.repair==='string'?{repair:error.repair}:{})};}
}
