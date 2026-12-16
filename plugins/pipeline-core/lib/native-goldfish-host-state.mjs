// SPDX-License-Identifier: SUL-1.0

import { nativeManagedDigest, nativeManagedFault, nativeManagedCurrentOwner, readNativeManagedInventory, nativeManagedRegistryPresent } from "./native-managed-authority-support.mjs";
import { createSessionAuthorityParticipantPorts } from "./session-authority-observers.mjs";
import { setAdmissionDeadline, clearAdmissionDeadline } from "./admission-deadline.mjs";
import { initializeSessionAuthorityRegistry, migrateSourceUpdatedSessionAuthorityRegistry, withSessionAuthorityBoundary, withSessionAuthorityReadScope, readSessionAuthorityGeneration, reserveSessionAuthorityMember, advanceSessionAuthorityMember, refreshSourceOwnedDispatchAuthorityMember, releaseSessionAuthorityMember, inspectSourceOwnedSessionAuthorityProducerRecord, inspectSourceOwnedSessionAuthorityMemberRecord } from "./session-authority-registry.mjs";
import { inspectSignedDescriptorCustodyRepository } from "./worktree-lifecycle.mjs";
import { inspectNativeGoldfishAuthorityTerminal } from "./native-goldfish-host-finalizer.mjs";
import { spawnSync } from "node:child_process";
import { constants, closeSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, writeSync } from "node:fs";
import { dirname, join, resolve, relative } from "node:path";
import { createAgyFamilyDispatchAuthorityProducerPort } from "./agy-session-dispatch.mjs";
import { readAgyAuthorityInventory } from "./agy-host-observed-store.mjs";
import { observeGovernanceScope } from "./governance-scope.mjs";
import { resolveProjectAuthorityPaths } from "./project-authority.mjs";
import { parseStrictJson } from "./governance-event.mjs";
import { captureAgyHostCommitBaseline, captureSourceOwnedNativeHostCommitBaseline, agyHostGitEnvironment } from "./agy-host-commit-admission.mjs";
import { resolveGitCommonDir } from "./po-key-directory.mjs";
import { observeCurrentPlanApprovalForCalibration } from "./pipeline-state-plan-approval-core.mjs";
import { parseAcceptedCriticCriterion } from "./critic-accepted-contract.mjs";
import { isMaintenanceDelivery, itemDeliveryBindingKey, parseNativeGoldfishBriefing, validateItemDeliveryBriefing } from "./native-goldfish-host-return.mjs";
import { describeMaintenanceCheck, maintenanceAcknowledgementRepair, maintenanceCheckSpelling, maintenanceRedProof, maintenanceScopeRefusal, planApprovalCommit, readMaintenanceRedObservation } from "./maintenance-delivery.mjs";
import { parseDispatchSlice } from "./dispatch-policy.mjs";
import { readConsumerVerifyConfiguration } from "./consumer-verify.mjs";
import { sliceQueueLocation, readSliceQueueSource, restoreWorkingQueue } from "./slice-queue-location.mjs";
import { ITEM_QUEUE_SCHEMA, SLICE_QUEUE_MAX_BYTES, validateSliceQueue, normalizeScope, scopesOverlap } from "./slice-queue.mjs";
import { fileURLToPath } from "node:url";
import { ID, MAINTENANCE_RED_CHECK_SCRIPT, NATIVE_GOLDFISH_CONFIGURED_HOST_STATE_SCHEMA, NATIVE_GOLDFISH_HOST_STATE_SCHEMA, NATIVE_GOLDFISH_ITEM_HOST_STATE_SCHEMA, NATIVE_GOLDFISH_SUBAGENT_STOP_COMPLETION_ROUTE, QUEUE_ROW_RETAINED_NOTICE, SHA, SLICE_QUEUE_SCRIPT, admissionDeadlineWindows, admissionMemos, cancelClassArg, cancelClassTeaching, changedItemDependencies, codexBindWindowMs, configuredNativeCodexRoute, continuationPredecessorRefusal, createNativeGoldfishAuthorityProducerPort, deliveryBinding, digest, effectiveNativePendingState, exact, fail, findUnclaimedCodexPending, git, heldDependencyReason, itemNotReadyReason, key, nativeAuthorityOperations, nativeAuthorityOwner, nativeAuthorityScan, nativeConcurrentAuthorities, nativeItemTerminals, nativeStopTimeBudgetFault, nativeStopWaitBudgetMs, recoverNativeAuthorityOperation, resolveGovernedItemQueue, restoreWrittenQueueRows, retainedIntegratedAside, retryWhileSessionAuthorityLockHeld, safeCorrelation, safeRunner, toolFields, validItemCheckpoint, writeExclusive } from "./native-goldfish-host-state-part-1.mjs";
import { NATIVE_BOUNDARY_REBIND_LIMIT, NATIVE_INTEGRATION_RETRY_BUDGET_MS, REPAIR_SCRIPT, candidateAdvancedDisjointly, createAdmissionCheckpoint, governedCheckHandles, itemCheckSnapshot, lockHeldStartRepair, memoPerAdmission, mintNativeConcurrentAuthority, nativeAuthorityScanCurrent, nativeBoundaryRounds, nativeItemQualifications, orderAndCoverAdmittedSlice, ownerFault, queueMovedBySiblingOnly, readNativeIntegratedSlices, readOrchestratorCommitIntegratedSlices, readSettledItemSliceIds, reservationFault, rollbackOwnQueueRow, scanOrchestratorCommitIntegration, sessionAuthorityRegistryAbsent, staleApprovalRepair, withCurrentRepositoryBoundary, writeGovernedQueue } from "./native-goldfish-host-state-part-2.mjs";
import { lostReleaseHooks } from "./native-goldfish-stop-outcome.mjs";
import { DERIVED_DELIVERY_LABEL, deriveCommitIntegratedSlices, inFlightSiblingOwningPath, inspectGovernedItemDeliveryChecks, integrationRefusalRetryClass, isDirectoryScopeRefinement, isExistingRepoDirectory, retireIntegratedNativePending, scopeEntryCoversPath } from "./native-goldfish-host-state-part-3.mjs";

export { HOST_STOP_RESERVE_MS, NATIVE_GOLDFISH_CODEX_PREPARED_START_BINDING_TTL_MS, NATIVE_GOLDFISH_CODEX_START_BINDING_TTL_MS, NATIVE_GOLDFISH_CONFIGURED_HOST_STATE_SCHEMA, NATIVE_GOLDFISH_HOST_STATE_SCHEMA, NATIVE_GOLDFISH_ITEM_HOST_STATE_SCHEMA, NATIVE_GOLDFISH_PREPARE_FAILURE_SCHEMA, NATIVE_GOLDFISH_STOP_LOCK_WAIT_MS, NATIVE_GOLDFISH_STOP_WAIT_CEILING_MS, NATIVE_GOLDFISH_SUBAGENT_STOP_COMPLETION_ROUTE, NATIVE_TERMINAL_SIBLING_RACES, admissionDeadlineWindows, bindNativeCodexStart, continuationPredecessorRefusal, declaredStopTimeoutMs, createNativeGoldfishAuthorityProducerPort, findUnclaimedCodexPending, heldDependencyReason, hostCommitLanded, nativeGoldfishHostStateInternals, nativePendingBindingSha256, nativeStopWaitBudgetMs, readNativeGoldfishPrepareFailure, recordNativeGoldfishPrepareFailure, resolveGovernedItemQueue, restoreWrittenQueueRows, retryWhileSessionAuthorityLockHeld, sessionAuthorityLockFacts, withNativeStopReadMemo } from "./native-goldfish-host-state-part-1.mjs";
export { NATIVE_INTEGRATION_RETRY_BUDGET_MS, candidateAdvancedDisjointly, createAdmissionCheckpoint, importGovernedHandoverQueue, inspectNativeGoldfishItemDelivery, inspectNativeMemberRecords, inspectSourceOwnedNativeConcurrentAuthority, inspectSourceOwnedNativeConfiguredObservation, inspectSourceOwnedNativeConfiguredRoute, isOwnedNativeGoldfishAuthorityProducerPort, itemDeliveryUnobservedLine, itemReservationRepair, memoPerAdmission, nativeBoundaryRounds, orderAndCoverAdmittedSlice, prepareNativeGoldfishAuthorityTerminal, readNativeCodexPending, readNativeGoldfishPending, readNativeIntegratedSlices, readNativeReleasedItemReservations, readNativeReservedItemScopes, readOrchestratorCommitIntegratedSlices, readSettledItemSliceIds, sessionAuthorityRegistryAbsent, settledItemSlices, staleApprovalRepair, withSourceOwnedNativeConcurrentCommit } from "./native-goldfish-host-state-part-2.mjs";
export { DERIVED_DELIVERY_LABEL, NATIVE_INTEGRATION_RACE_REFUSALS, amendNativeGoldfishItemWriteScope, cancelUnstartedGovernedItemSlice, inFlightSiblingOwningPath, inspectGovernedItemDeliveryChecks, integrationRefusalRetryClass, isDirectoryScopeRefinement, isExistingRepoDirectory, scopeEntryCoversPath } from "./native-goldfish-host-state-part-3.mjs";

// Names each held dependency with the cause that actually holds it (Critic F1): only a deliverable,
// non-cancelled slice can be released by a "Dispatch: <slice> (goldfish)" commit.
/** C72 W2-RT2 (B16): the refusal keeps its `reason` and names the evidence it needs and the command that shows its state, so an agent does not move on after the last slice. */
export function targetedEvidenceRequiredFault() {
  const error = nativeManagedFault('native-item-targeted-evidence-required');
  error.repair = 'main integration needs an authority-check record for this delivery with verdict passed and every briefed targeted check at status 0, taken at the delivery commit and tree that the terminal receipt names. The host writes that record when the item\'s Goldfish stops and its briefed targeted checks have run; run `node <plugin-root>/scripts/slice-queue.mjs report --queue <queue path>` to see which slice lacks it, and do not integrate main until every slice shows it (a missing or failed record means that slice needs a correction dispatch or a requalification, not a skipped step); a requalification re-runs the item qualification and is `node <plugin-root>/scripts/slice-queue.mjs requalify <slice id> --queue <queue path>`';
  return error;
}
export function heldDependencyRepair() {
  return `a never-started dependency is released with: node ${SLICE_QUEUE_SCRIPT} cancel <slice id> --reason "<why>" ${cancelClassArg()}. ${cancelClassTeaching()}. A started one needs its "Dispatch: <slice id> (goldfish)" commit; when its Goldfish no longer runs and the work landed another way, add --started and use --class integrated-elsewhere. For a Critic correction slice touching paths of an already-integrated slice, pass --parallel-correction (parallelCorrection: true) instead of cancelling an integrated slice.`;
}

// The held-dependency refusal, spelled once for the queue preparation, the launch admission and the read-only check; `queueNotWritten` is the sentence the preparation adds when it refuses before it publishes a row.
// C75 I (T-S7): `readiness.registryFault` is set when the readiness was derived from commits because the registry could not be read; a dependency still held then also names that registry repair.
export function heldDependencyRefusal(held, slices, { queueNotWritten = false, readiness = null } = {}) {
  const registry = readiness?.registryFault;
  const sandboxBlind = registry ? SANDBOX_BLIND.test(String(registry.reason ?? "")) : false;
  const registryRepair = sandboxBlind
    ? `${SANDBOX_RERUN} (on Codex: sandbox_permissions: "require_escalated"; do NOT run session-authority-repair.mjs heal because .git is read-only inside the sandbox)`
    : registry?.repair;
  return { ...fail("NGHS-ITEM-INTEGRATION-DEPENDENCY-HELD"), reason: `${heldDependencyReason(held, slices)}${queueNotWritten ? "; the queue was not written" : ""}${registry ? "; the session registry could not be read, and these dependencies were not proven from commits" : ""}`,
    repair: registry ? `${heldDependencyRepair()}. The session registry could not be read (${String(registry.code)}); to read it again: ${registryRepair}` : heldDependencyRepair() };
}

/**
 * C71-Q (W-T3): the item checks of a launch, in ONE place. The host's admission (prepareNativeGoldfishHostStateOnce) and the read-only pre-dispatch check
 * (inspectGovernedItemAdmission) both run this, so the two can never disagree. Answers `{ item }` or `{ refusal }`. `observeReadiness` reads the dependency
 * readiness; with `unobserved: "skip"` (the read-only, advisory caller) a readiness that cannot be observed is not judged, the host judges it at launch.
 */
function governedItemAdmissionRefusal({ named, slices, binding, observeReadiness, unobserved = "refuse", queueNotWritten = false, root = null }) {
  const item = slices.find(row => row.id === named.sliceId);
  if (!item || item.state !== "ready") return { refusal: { ...fail("NGHS-ITEM-NOT-READY"), reason: itemNotReadyReason(named, item) } };
  if ((item.delivery.criterionLocator || isMaintenanceDelivery(item.delivery)) && !binding.itemDelivery) return { refusal: fail("NGHS-ITEM-ORIGINAL-BRIEFING-REQUIRED") };
  if (item.dependsOn.length > 0) {
    const readiness = observeReadiness();
    if (readiness.status === "observed") {
      const held = item.dependsOn.filter(id => !readiness.integrated.includes(id));
      if (held.length > 0) return { refusal: heldDependencyRefusal(held, slices, { queueNotWritten, readiness }) };
    } else if (unobserved === "refuse") return { refusal: integrationReadinessRefusal(readiness) };
  }
  if (item.delivery.baseCommit !== binding.candidateCommit) return { refusal: fail("NGHS-ITEM-BASE-MISMATCH") };
  // Native adapters currently carry literal file paths. A glob/prefix queue
  // requires a separately admitted concrete path amendment; do not guess it.
  if (!binding.allowedPaths.every(path => item.writeScope.includes(path) || (typeof root === "string" && scopeEntryCoversPath(root, item.writeScope, path)))) return { refusal: fail("NGHS-ITEM-SCOPE-UNBOUND") };
  return { item };
}

/** True when the queue preparation rewrites `existing` for this binding (a legacy row, a legacy-shaped row of the same criterion, or a never-started ready row of the same binding and scope) instead of comparing it. */
function itemRowRebinds(existing, itemDelivery, writeScope, root = null) {
  if (existing?.delivery?.status === "unbound-legacy") return true;
  const maintenance = isMaintenanceDelivery(itemDelivery), locator = maintenance ? null : itemDelivery.criterionLocator;
  const sameScope = nativeManagedDigest(existing.writeScope) === nativeManagedDigest(writeScope);
  const refinedScope = !sameScope && typeof root === "string" && isDirectoryScopeRefinement(root, existing.writeScope, writeScope).refined;
  const legacy = !maintenance && !existing.delivery?.criterionLocator && !isMaintenanceDelivery(existing.delivery)
    && existing.delivery.itemId === itemDelivery.itemId && nativeManagedDigest(existing.delivery.criteria) === nativeManagedDigest([locator.criterionId]) && sameScope;
  // A never-dispatched `ready` slice with the identical item, criterion (or maintenance check) and write scope rebinds to the current candidate.
  const ready = existing.state === "ready" && existing.delivery?.itemId === itemDelivery.itemId
    && itemDeliveryBindingKey(existing.delivery) === itemDeliveryBindingKey(itemDelivery) && (sameScope || refinedScope);
  return legacy || ready;
}

/** The queue row the preparation publishes for a binding: `existing` rewritten, or a new row, and the dependency order that follows from it. Works on `raw` in place. */
function placeItemRow(raw, existing, { itemDelivery, writeScope, candidate, delivery, source }) {
  const maintenance = isMaintenanceDelivery(itemDelivery), locator = maintenance ? null : itemDelivery.criterionLocator;
  if (existing) { existing.delivery = delivery; existing.state = "ready"; delete existing.holdReason; existing.writeScope = [...writeScope]; if (itemDelivery.continuationOf !== undefined) existing.continuationOf = itemDelivery.continuationOf; }
  else raw.slices.push({ id: itemDelivery.sliceId, title: maintenance ? `maintenance of ${describeMaintenanceCheck(itemDelivery.checks[0])}`.slice(0, 120) : locator.criterionId, state: "ready", ...(itemDelivery.continuationOf !== undefined ? { continuationOf: itemDelivery.continuationOf } : {}), dependsOn: [], writeScope: [...writeScope], ...(source ? { readScope: [source.path] } : {}), tier: "implementor", commitMode: "host-commit", loadClass: "light", delivery });
  orderAndCoverAdmittedSlice(raw, itemDelivery.sliceId, candidate.commit);
}

/**
 * C71-Q (W-T3, AC-264 closest accepted criterion): the item checks the host runs at launch, run READ-ONLY before the dispatch (the briefing steps call this). It writes no queue, no pending state and
 * takes no registry lock (the dependency readiness is read through the lock-free read scope), and answers `{ status: "clear" }`, `{ status: "refused", code, reason?, repair? }` with the code, reason and repair
 * the host's own check gives, or `{ status: "not-judged", code }` when the repository is not governed, the course is not readable or the readiness cannot be observed (advisory: the host still judges at launch).
 * The row the host's preparation would publish (a new row, or a rewritten rebindable one) is projected on a copy of the queue; any other existing row is judged as it is.
 */
export function inspectGovernedItemAdmission({ root, itemDelivery, candidate, writeScope } = {}) {
  const notJudged = code => ({ status: "not-judged", code });
  try {
    if (typeof root !== "string" || !validateItemDeliveryBriefing(itemDelivery).ok || typeof candidate?.commit !== "string" || !Array.isArray(writeScope)) return notJudged("NGHS-ITEM-CHECK-INPUT");
    const physical = realpathSync(resolve(root)), governed = resolveGovernedItemQueue({ root: physical });
    if (governed.status !== "required") return notJudged(governed.code);
    const raw = structuredClone(governed.queue), existing = raw.slices.find(row => row.id === itemDelivery.sliceId);
    let slices = governed.normalized.slices, projected = false;
    if (!existing || itemRowRebinds(existing, itemDelivery, writeScope, physical)) {
      const maintenance = isMaintenanceDelivery(itemDelivery);
      placeItemRow(raw, existing, { itemDelivery, writeScope, candidate, source: null,
        delivery: maintenance ? { itemId: itemDelivery.itemId, baseCommit: candidate.commit, maintenance: { ...itemDelivery.maintenance }, checks: itemDelivery.checks }
          : { itemId: itemDelivery.itemId, criteria: [itemDelivery.criterionLocator.criterionId], baseCommit: candidate.commit, criterionLocator: itemDelivery.criterionLocator, checks: itemDelivery.checks } });
      // The projection is judged as it stands: the approval digest and the red proof of a published row are not read by any item check, and the preparation validates its own row at launch.
      slices = raw.slices.map(row => ({ ...row, dependsOn: row.dependsOn ?? [] })); projected = true;
    }
    const checked = governedItemAdmissionRefusal({ named: { sliceId: itemDelivery.sliceId }, slices, binding: { itemDelivery, candidateCommit: candidate.commit, allowedPaths: writeScope },
      observeReadiness: () => observeGovernedItemIntegrationReadiness({ root: physical, lockFree: true }), unobserved: "skip", queueNotWritten: projected, root: physical });
    if (!checked.refusal) return { status: "clear" };
    const { ok: _ok, ...refusal } = checked.refusal;
    return { status: "refused", ...refusal };
  } catch (error) { return notJudged(typeof error?.code === "string" ? error.code : "NGHS-ITEM-CHECK-UNAVAILABLE"); }
}

// PO 2026-10-30 (D203): when the registry cannot be read (a producer refuses its reconcile), the refusal names the whole
// repair route itself: inspect, then the routine heal, and when heal did not clear it and no Goldfish runs, move-aside.
/**
 * C27 (Claude greenfield 2026-11-09: five parallel launches, read as "dependency held" and answered with serial work): a registry lock a sibling launch still held when the admission's wait ran out says nothing about the dependency.
 * It gets its own code and the one repair that applies. Every other unreadable registry keeps the dependency code and the full repair route.
 */
export function integrationReadinessRefusal(readiness) {
  const checkNote = typeof readiness.checkPath === "string" && readiness.checkPath !== "" ? `Colliding check path: ${readiness.checkPath}. ` : "";
  // C29 K-37 follow-up: the readiness read compares an integrated dependency's check sources in the working tree with the commit. A change there
  // (an in-flight edit, or a weakened checker) is no registry fault, so it never gets the inspect/heal/move-aside route.
  // C73 G12a (5): the differing file is inside the write scope of a dispatch that is still running: name it and wait for it (it is not a changed checker, and nothing needs repair).
  if (readiness.reason === "item-check-source-not-candidate" && typeof readiness.sibling?.dispatchId === "string") return { ...fail("NGHS-ITEM-INTEGRATION-SIBLING-IN-FLIGHT"),
    reason: `integration readiness waits for the dispatch ${readiness.sibling.dispatchId} (slice ${readiness.sibling.sliceId}): a check file of an integrated dependency differs from the commit inside that dispatch's write scope, which is its own uncommitted edit`,
    repair: `${checkNote}wait for ${readiness.sibling.dispatchId} to land its host commit (node <plugin-root>/scripts/wait-host-commit.mjs --root <root> --dispatch ${readiness.sibling.dispatchId} --after <launch time>), then dispatch this one again; no checker was changed and the session registry needs no repair` };
  if (readiness.reason === "item-check-source-not-candidate") return { ...fail("NGHS-ITEM-INTEGRATION-CHECKER-CHANGED"),
    reason: "integration readiness refused: a check source of an integrated dependency differs between the working tree and the commit",
    repair: `${checkNote}a dependency's check file was edited and not committed (git status names it). Wait for the dispatch that edits it to land its host commit, or commit or restore that change, then dispatch this one again; the session registry needs no repair` };
  // C73 G2 (CX2): a workspace sandbox that cannot read the host integration state answers with an errno, never with a module state. Say that, and the rerun, instead of "no accepted result" or a dependency held.
  if (SANDBOX_BLIND.test(String(readiness.reason ?? ""))) return { ...fail("NGHS-ITEM-INTEGRATION-SANDBOX-BLIND"),
    reason: `integration readiness not observed (${readiness.code}): this process could not read the host integration state from this sandbox (${String(readiness.reason).slice(0, 80)}); no dependency or lock was judged`,
    repair: SANDBOX_RERUN };
  if (readiness.code !== "SDC-LOCK-HELD" && checkNote !== "") return {...fail('NGHS-ITEM-INTEGRATION-DEPENDENCY-HELD'),reason:`integration readiness ${readiness.status} (${readiness.code}): ${String(readiness.reason??'').slice(0,120)}`,repair:`${checkNote}${readinessUnavailableRepair()}`};
  if (readiness.code !== "SDC-LOCK-HELD") return {...fail('NGHS-ITEM-INTEGRATION-DEPENDENCY-HELD'),reason:`integration readiness ${readiness.status} (${readiness.code}): ${String(readiness.reason??'').slice(0,120)}`,repair:readinessUnavailableRepair()};
  return { ...fail("NGHS-ITEM-INTEGRATION-LOCK-HELD"), reason: `integration readiness not observed (${readiness.code}): the session registry lock was held by another launch`,
    repair: `another launch held the session registry lock until this admission's wait ran out; the dependency itself was not judged. Send this dispatch again, alone, with one Agent call per message; nothing else needs repair. If node ${REPAIR_SCRIPT} inspect --root <root> shows the lock absent, the lock is not held: this process could not create or read it from its sandbox, so ${SANDBOX_RERUN}` };
}

/**
 * C73 G2 (CX2): the refusal the slice-queue CLI prints for a readiness it could not observe: the checker-changed and sandbox-blind causes keep their own code, reason and repair; a lock refusal keeps its code and reason and gains the repair
 * (a lock that inspect shows absent was never held); any other refusal is null and keeps the CLI's generic line.
 */
export function integrationReadinessCliRefusal(readiness) {
  if (readiness?.reason === "item-check-source-not-candidate" || SANDBOX_BLIND.test(String(readiness?.reason ?? ""))) return integrationReadinessRefusal(readiness);
  return readiness?.code === "SDC-LOCK-HELD" ? { code: readiness.code, reason: "Source integration readiness is unavailable.", repair: integrationReadinessRefusal(readiness).repair } : null;
}

/** C73 G2 (CX2): the errno spellings a workspace sandbox answers a read of the host's integration state with. */
const SANDBOX_BLIND = /\b(?:EPERM|EACCES|EROFS)\b|operation not permitted|permission denied|read-only file system/iu;
const SANDBOX_RERUN = "rerun the identical command outside the workspace sandbox (escalated); the host state is unreadable from here, not wrong";

export function readinessUnavailableRepair() {
  const routine = fileURLToPath(new URL("../scripts/routine-repair.mjs", import.meta.url));
  return `the session-authority registry could not be read; run node ${REPAIR_SCRIPT} inspect --root <root> to see which producer refuses, then node ${routine} run heal --root <root> --reason "<why>" and inspect again. If a producer is still reconcile-refused and no Goldfish runs, run node ${REPAIR_SCRIPT} move-aside --no-goldfish-running --root <root> --reason "<why>" (the registry is retained aside, nothing is deleted, and the next dispatch initializes it fresh), then dispatch again`;
}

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

// C71-I2 (ADR-0127 Decision 1): the dispatch guard prepares the governed item queue (prepareGovernedItemQueue) before it calls this preparation, which
// prepared it a second time (54 git calls, a second write of the same row). The guard hands its result over as `preparedQueue` ({ root, itemDelivery,
// candidate, writeScope, result }); it is used only while every part of the binding is the one this preparation parsed from the prompt (the same
// physical root, candidate commit and tree, item delivery briefing and write scope) and the result is a `required` queue. Anything else, or anything
// unreadable, prepares again. The prepared row's restore belongs to the caller that wrote it (the guard's exit hook), so the reused result carries no `written`.
function reusablePreparedQueue(prepared, root, binding) {
  try {
    if (!prepared || prepared.result?.status !== "required" || !binding.itemDelivery) return null;
    if (realpathSync(resolve(prepared.root)) !== realpathSync(resolve(root))) return null;
    if (nativeManagedDigest(prepared.candidate) !== nativeManagedDigest({ commit: binding.candidateCommit, tree: binding.candidateTree })) return null;
    if (nativeManagedDigest(prepared.itemDelivery) !== nativeManagedDigest(binding.itemDelivery)) return null;
    if (nativeManagedDigest(prepared.writeScope) !== nativeManagedDigest(binding.allowedPaths)) return null;
    const { written: _ownedByTheCaller, ...reusable } = prepared.result;
    return reusable;
  } catch { return null; }
}

function prepareNativeGoldfishHostStateOnce({ root, runner, input, subagentStopCompletionRegistered, admissionDeadline = null, preparedQueue = null } = {}, dependencies = {}, written = []) {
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
    ? reusablePreparedQueue(preparedQueue,root??input.cwd??process.cwd(),binding)??prepareGovernedItemQueue({root:root??input.cwd??process.cwd(),itemDelivery:binding.itemDelivery,
      candidate:{commit:binding.candidateCommit,tree:binding.candidateTree},writeScope:binding.allowedPaths,admissionDeadline,publishRetry:dependencies.publishRetry})
    : resolveGovernedItemQueue({ root: root ?? input.cwd ?? process.cwd() });
  if (deliveryQueue.written) written.push(deliveryQueue.written);
  if (deliveryQueue.status === "refused") return { ...fail(deliveryQueue.code), ...(deliveryQueue.reason ? { reason: deliveryQueue.reason } : {}), ...(deliveryQueue.repair ? { repair: deliveryQueue.repair } : {}) };
  let delivery;
  if (deliveryQueue.status === "required") {
    // C71-Q: these item checks are run by governedItemAdmissionRefusal, the one implementation the read-only pre-dispatch check (inspectGovernedItemAdmission) calls too.
    const admitted = governedItemAdmissionRefusal({ named: parseDispatchSlice(fields.prompt), slices: deliveryQueue.normalized.slices, binding, root: root ?? input.cwd ?? process.cwd(),
      observeReadiness: () => { checkpoint("integration-readiness"); return observeGovernedItemIntegrationReadiness({ root: root ?? input.cwd ?? process.cwd(), admissionDeadline, publishRetry: dependencies.publishRetry }); } });
    if (admitted.refusal) return admitted.refusal;
    const item = admitted.item;
    delivery ={ itemId: item.delivery.itemId, sliceId: item.id,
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
    candidateCommit: head, resultPath, ...(binding.generatedPaths === undefined ? {} : { generatedPaths: binding.generatedPaths }) });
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

export function retryPublishWhileLockHeld(attempt,admissionDeadline=null,options={}){
  const now=typeof options.now==='function'?options.now:(typeof admissionDeadline?.now==='function'?admissionDeadline.now:Date.now);
  const remaining=admissionDeadline&&typeof admissionDeadline==='object'&&Number.isFinite(admissionDeadline.budgetMs)&&Number.isFinite(admissionDeadline.startMs)
    ?Math.max(0,admissionDeadline.budgetMs-(now()-admissionDeadline.startMs))
    :10000;
  return retryWhileSessionAuthorityLockHeld(attempt,{budgetMs:remaining,now,...(typeof options.sleep==='function'?{sleep:options.sleep}:{})});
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
  // C73 G12a (1): a stop that landed its host commit and lost its registry release leaves HEAD with no owner and the namespace drifted, so every new admission was refused; it is finished here, before this admission
  // looks at HEAD (a no-op unless a release-pending marker exists; never throws, and a refusal it cannot clear is reported by the admission as before).
  if(typeof lostReleaseHooks.finish==='function')try{lostReleaseHooks.finish({repository,lockWait:null,exceptPendingSha256:null});}catch{/* the admission reports what is still wrong */}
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
      try {checkpoint('baseline-capture');const captured=captureSourceOwnedNativeHostCommitBaseline({root:state.root,candidateCommit:state.binding.candidateCommit,resultPath:state.resultPath,authority,...(state.binding.generatedPaths===undefined?{}:{generatedPaths:state.binding.generatedPaths})});if(!captured.ok)throw baselineFault(captured);state.baseline=captured.baseline;}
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

// C73 G12a (1): `skipChecks` is the finisher of a lost release (another stop's prepare, which must not run this slice's item checks for it): it stops after the registry writes.
export function completeNativeGoldfishAuthority({repository:given,terminalHandle,lockWait=null,skipChecks=false}){
  // C19J-W242: a sibling stop of the same reply may commit while this one waits for a lock or runs its checks, so the repository this call was handed is not
  // the one it can use for long. Every boundary below is opened on a freshly inspected repository (withCurrentRepositoryBoundary), and the item checks run against
  // this stop's own delivery commit, which stays an ancestor of HEAD after the sibling's commit lands on top of it.
  const repository=inspectSignedDescriptorCustodyRepository(given.primaryRoot);
  // w237: the two write boundaries below wait for a lock a sibling holds (bounded, only a refusal before the callback ran), because the stop's
  // reads no longer do: the first lock the stop meets after its read phase is the one of its first write.
  // C66 TM2 (toil T34c): these are the writes AFTER the host commit, so they are limited by what the hook has left (`lockWait.leftMs`, handed by the finalizer when the hook
  // declares a timeout and no explicit wait budget was given), evaluated at EVERY acquisition: the second boundary opens after the item checks, which may have used most of the time.
  // A lock acquired when nothing is left is released unused: the refusal is raised inside the boundary before anything is written, so the boundary's normal path releases it.
  const stopLeftMs=()=>typeof lockWait?.leftMs==='function'?lockWait.leftMs():null;
  const waitBudgetMs=()=>{const left=stopLeftMs();return left===null?nativeStopWaitBudgetMs():Math.min(nativeStopWaitBudgetMs(),left);};
  const writeBoundary=callback=>retryWhileSessionAuthorityLockHeld(entered=>withCurrentRepositoryBoundary(repository.primaryRoot,(boundary,current)=>{entered.value=true;if(stopLeftMs()===0)throw nativeStopTimeBudgetFault();return callback(boundary,current);}),
    {budgetMs:waitBudgetMs(),...(lockWait??{})});
  const terminal=inspectNativeGoldfishAuthorityTerminal({repository,terminalHandle}),owner=nativeAuthorityOwner(repository);
  nativeAuthorityScan(owner);const operation=[...owner.operations.values()].find(o=>o.pendingSha256===terminal.pendingSha256);
  if(!nativeManagedRegistryPresent(repository))return {status:'legacy-unregistered'};
  if(!operation?.memberHandle)throw nativeManagedFault('native-authority-recovery-required');
  const port=createNativeGoldfishAuthorityProducerPort({repository});
  // C19L-W251: the in-boundary re-read (w246) repeats a call against the SAME boundary, whose snapshot a sibling's release can leave stale, so a
  // pair still ended in NGHF-AUTHORITY-TERMINAL-RELEASE-EXCEPTION (domain-membership-race, reference-preimage-changed, an unknown sibling entry)
  // after both commits had landed. The whole write boundary is now repeated a bounded number of times on a fresh boundary; what an earlier round
  // already did is not repeated (the terminal file is written once, the member is advanced once and its new reference kept).
  let terminalWritten=false,advancedRef=null,checkWritten=false;
  const reread=call=>{for(let attempt=1;;attempt+=1){try{return call();}catch(error){
    if(attempt>=NATIVE_BOUNDARY_REBIND_LIMIT||!['native-authority-member-drift','domain-membership-race'].includes(error?.reason))throw error;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,50*attempt);nativeAuthorityScan(owner);}}};
  const completed=nativeBoundaryRounds(()=>writeBoundary((boundary,repository)=>{
    if(!terminalWritten){writeExclusive(repository.commonDir,`authority-terminal-${terminal.pendingSha256}.json`,terminal.noOp===true?{schema:'pipeline.native-goldfish-authority-terminal.v1',pendingSha256:terminal.pendingSha256,bindingSha256:operation.bindingSha256,recordSha256:terminal.recordSha256,noOp:true}:{schema:'pipeline.native-goldfish-authority-terminal.v1',pendingSha256:terminal.pendingSha256,bindingSha256:operation.bindingSha256,
      terminalAssociationSha256:terminal.terminalAssociationSha256,observationSha256:terminal.observationSha256,recordSha256:terminal.recordSha256});terminalWritten=true;}
    if(advancedRef===null){operation.phase='terminal-observed';const advanced=reread(()=>advanceSessionAuthorityMember({boundary,producerPort:port,memberHandle:operation.memberHandle,expectedMemberRef:operation.memberRef,operationHandle:operation.handle}));operation.memberRef=advanced.memberRef;advancedRef=advanced.memberRef;}
    else operation.memberRef=advancedRef;
    const [inventory]=readNativeManagedInventory(repository,'native-goldfish');
    if(!terminal.noOp&&inventory.entries.find(row=>row.sourceFact.sha256===terminal.pendingSha256)?.value.delivery)
      return {status:'integration-pending',code:'NGHS-ITEM-RESERVATION-HELD',memberRef:operation.memberRef};
    return reread(()=>releaseSessionAuthorityMember({boundary,producerPort:port,memberHandle:operation.memberHandle,expectedMemberRef:operation.memberRef,terminalHandle}));
  }),()=>nativeAuthorityScan(owner),{budgetMs:waitBudgetMs()});
  if(completed.status!=='integration-pending'||skipChecks)return completed;
  const inventory=nativeAuthorityScanCurrent(repository.primaryRoot).read,pending=inventory.entries.find(row=>row.sourceFact.sha256===terminal.pendingSha256)?.value;
  if(!pending?.binding.itemDelivery)return completed;
  const deliveryTree=terminal.commit?git(repository.primaryRoot,['rev-parse','--verify',`${terminal.commit}^{tree}`]):null;
  const candidate=deliveryTree?{commit:terminal.commit,tree:deliveryTree}:inspectSignedDescriptorCustodyRepository(repository.primaryRoot).candidate;
  const checks=executeGovernedItemDeliveryChecks({root:repository.primaryRoot,itemDelivery:pending.binding.itemDelivery,candidate,baseCommit:pending.binding.candidateCommit});
  if(checks.status!=='observed')return {...completed,checkStatus:checks};
  return nativeBoundaryRounds(()=>writeBoundary((boundary,repository)=>{
    const current=nativeManagedCurrentOwner(repository);
    if(nativeManagedDigest(current.association)!==nativeManagedDigest(operation.association)||current.association.state!=='bound')throw ownerFault('native-item-check-owner',{repository,operation,current,sliceId:pending.delivery?.sliceId});
    const evidence=inspectGovernedItemDeliveryChecks({root:repository.primaryRoot,handle:checks.handle,candidate,itemDelivery:pending.binding.itemDelivery});
    if(!checkWritten){writeExclusive(repository.commonDir,`authority-check-${terminal.pendingSha256}.json`,{schema:'pipeline.native-goldfish-item-check.v1',pendingSha256:terminal.pendingSha256,bindingSha256:operation.bindingSha256,evidence});checkWritten=true;}
    const refreshed=reread(()=>refreshSourceOwnedDispatchAuthorityMember({boundary,producerPort:port,memberHandle:operation.memberHandle,expectedMemberRef:operation.memberRef,operationHandle:operation.handle}));
    operation.memberRef=refreshed.memberRef;
    return {...completed,memberRef:operation.memberRef,checkStatus:{status:'observed',code:checks.code,verdict:evidence.verdict}};
  }),()=>nativeAuthorityScan(owner),{budgetMs:waitBudgetMs()});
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
        repair:approval.repair??staleApprovalRepair(approval.code,physical)};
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
      if(existing&&!itemRowRebinds(existing,itemDelivery,writeScope,physical)){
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
      placeItemRow(raw,existing,{itemDelivery,writeScope,candidate,delivery,source});
      if(!validateSliceQueue(raw).ok)throw nativeManagedFault('item-course-prepared-queue-invalid');
      // A held dependency refuses before the queue is written, so a refused dispatch leaves the tree as it was.
      // Readiness is read only when there is a dependency (as the admission does); when it is not observable,
      // the later admission check decides exactly as before.
      const dependsOn=raw.slices.find(row=>row.id===itemDelivery.sliceId).dependsOn??[];
      const readiness=dependsOn.length?observeGovernedItemIntegrationReadiness({root:physical}):null;
      const held=readiness?.status==='observed'?dependsOn.filter(id=>!readiness.integrated.includes(id)):[];
      if(held.length>0){const refusal=heldDependencyRefusal(held,raw.slices,{queueNotWritten:true,readiness});return {status:'refused',code:refusal.code,reason:refusal.reason,repair:refusal.repair};}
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
  }catch(error){return {status:'refused',code:error.code??'SQ-TARGETED-CHECKS-UNAVAILABLE',reason:error.reason??error.message,...(typeof error.checkPath==='string'?{checkPath:error.checkPath}:{}),...(typeof error.repair==='string'?{repair:error.repair}:{})};}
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
  if(!original||!latest)throw targetedEvidenceRequiredFault();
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

export function integrateNativeGoldfishItemDelivery(args={},{once=integrateNativeGoldfishItemDeliveryOnce,budgetMs=NATIVE_INTEGRATION_RETRY_BUDGET_MS,deadlineMs=null,now=Date.now,pause=ms=>Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,ms)}={}) {
  const start=now();
  for(let attempt=1;;attempt+=1){
    // C66 TM2: the integration takes the registry lock, so with the hook's deadline already passed it is not started: the typed refusal says so (the item stays delivered and
    // unintegrated; the integration is repeated by the Coordinator, as after any other refusal). Later rounds keep returning the refusal the previous one met.
    if(attempt===1&&Number.isFinite(deadlineMs)&&now()>=deadlineMs)return {status:'refused',code:'NGHS-STOP-TIME-BUDGET',reason:'stop-time-budget-exhausted',attempts:0};
    const result=once(args),retry=integrationRefusalRetryClass(result);
    if(retry===null)return result;
    const wait=Math.min(100*attempt,1000);
    const pastDeadline=Number.isFinite(deadlineMs)&&now()+wait>deadlineMs;
    const roundsDone=attempt>=NATIVE_BOUNDARY_REBIND_LIMIT;
    if(pastDeadline||(roundsDone&&(retry==='unclassified-cas'||now()-start+wait>budgetMs)))return {...result,attempts:attempt};
    pause(wait);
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
        ||originalCheck?.value.evidence.candidate.commit!==receipt.value.commit||originalCheck?.value.evidence.candidate.tree!==receipt.value.tree)throw targetedEvidenceRequiredFault();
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
export function observeGovernedItemIntegrationReadiness({root,admissionDeadline=null,publishRetry,lockFree=false}={}) {
  try {
    const governed=resolveGovernedItemQueue({root});if(governed.status!=='required')return governed;
    const repository=inspectSignedDescriptorCustodyRepository(root);
    // PF-41: a repository whose session-authority registry was never created holds no native
    // integration record, so commit evidence alone decides; every other registry fault still refuses.
    let native,nativeRegistry='read',registryFault=null;
    // C19I-W236: the admission's readiness read waits for a sibling launch's registry lock within the admission deadline (only a lock met before the read ran is retried).
    // C71-Q: the read-only pre-dispatch check (`lockFree`) reads the registry through the lock-free read scope and takes no lock.
    try{native=lockFree?withSessionAuthorityReadScope({repository},boundary=>readNativeIntegratedSlices({governed,repository,boundary,checkSource:'worktree'}).integrated).result
      :retryPublishWhileLockHeld(entered=>withSessionAuthorityBoundary({repository},boundary=>{entered.value=true;return readNativeIntegratedSlices({governed,repository,boundary,checkSource:'worktree'}).integrated;}),admissionDeadline,publishRetry);}
    catch(error){
      if(sessionAuthorityRegistryAbsent(error)){native=[];nativeRegistry='absent';}
      // C75 I (T-S7): a registry that cannot be read (fault classes c to e; never the lock faults a and b, which wait and retry) is derived from commits under three conditions
      // (deriveCommitIntegratedSlices). When nothing is proven the original refusal stands unchanged, so the registry repair prompt is kept.
      else if(derivableRegistryFault(error)){nativeRegistry='unreadable';registryFault=error;}
      else throw error;
    }
    const derived=nativeRegistry==='unreadable'?deriveCommitIntegratedSlices({repository,governed}):[];
    if(nativeRegistry==='unreadable'&&derived.length===0)throw registryFault;
    const integrated=nativeRegistry==='unreadable'?[...derived]:[...new Set([...native,...readOrchestratorCommitIntegratedSlices({root:repository.primaryRoot,candidateCommit:repository.candidate.commit,slices:governed.normalized.slices})])];
    const handle=Object.freeze({});itemReadinessHandles.set(handle,{queueSha256:nativeManagedDigest(governed.queue),integrated,derived,observedAt:Date.now()});
    return {status:'observed',code:'SQ-ITEM-INTEGRATION-READBACK',handle,integrated:[...integrated],nativeRegistry,
      ...(derived.length>0?{derived:[...derived],deliveryLabel:DERIVED_DELIVERY_LABEL,registryFault:{code:registryFault.code??'SQ-ITEM-INTEGRATION-READBACK-UNAVAILABLE',reason:registryFault.reason??registryFault.message,repair:typeof registryFault.repair==='string'?registryFault.repair:readinessUnavailableRepair()}}:{})};
  }catch(error){
    // C73 G12a (5): a check file that differs from the commit inside the write scope of a dispatch that is still running is that dispatch's own edit, not a weakened checker: name the sibling.
    const checkPath=typeof error?.checkPath==='string'&&error.checkPath!==''?error.checkPath:null;
    const sibling=error?.reason==='item-check-source-not-candidate'&&checkPath!==null?inFlightSiblingOwningPath(root,checkPath):null;
    const repair=typeof error?.repair==='string'?error.repair:checkPath!==null?`Colliding check path: ${checkPath}.`:null;
    return {status:'refused',code:error.code??'SQ-ITEM-INTEGRATION-READBACK-UNAVAILABLE',reason:error.reason??error.message,...(sibling!==null?{sibling}:{}),...(checkPath!==null?{checkPath}:{}),...(repair!==null?{repair}:{})};}
}

/** The integrating commit per slice that the same scan found by direct evidence (a superseded stopped attempt has none). */
export function readOrchestratorCommitIntegratedCommits(args) { return new Map(scanOrchestratorCommitIntegration(args).commits); }

export function readGovernedItemIntegrationReadiness(handle,queue) {
  const held=itemReadinessHandles.get(handle);
  return held&&Date.now()-held.observedAt<10000&&held.queueSha256===nativeManagedDigest(queue)?[...held.integrated]:[];
}

/** C75 I (T-S7): the slices of that same observation that count as integrated only because they were derived from commits (label DERIVED_DELIVERY_LABEL), under the same freshness rule. */
export function readGovernedItemDerivedIntegration(handle,queue) {
  const held=itemReadinessHandles.get(handle);
  return held&&Date.now()-held.observedAt<10000&&held.queueSha256===nativeManagedDigest(queue)?[...held.derived]:[];
}

/** C75 I (T-S7): a registry read fault the queue may derive from commits: fault classes c to e of the C73 S7 analysis. A held or dead-owner lock (a, b) waits and retries; the checker-changed, sandbox-blind and admission-deadline refusals keep their own meaning. */
function derivableRegistryFault(error) {
  if(error?.code==='SDC-LOCK-HELD'||(error?.code==='SDC-AUTHORITY-UNAVAILABLE'&&error?.reason==='state-push-owner-unavailable'))return false;
  const text=`${error?.code??''} ${error?.reason??''} ${error?.message??''}`;
  return !(/item-check|GUARD-DISPATCH-SLOW|admission-deadline/iu.test(text)||SANDBOX_BLIND.test(text));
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
