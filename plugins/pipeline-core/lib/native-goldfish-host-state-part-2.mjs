// SPDX-License-Identifier: SUL-1.0
// Guard module "native-goldfish-host-state-part-2" (layer 1), split out of native-goldfish-host-state.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { nativeManagedDigest, nativeManagedFault, nativeManagedCurrentOwner, readNativeManagedInventory, nativeManagedRegistryPresent } from "./native-managed-authority-support.mjs";
import { lostReleaseHooks } from "./native-goldfish-stop-outcome.mjs";
import { admissionProgress } from "./admission-progress.mjs";
import { withSessionAuthorityBoundary, inspectSourceOwnedSessionAuthorityProducerRecord, inspectSourceOwnedSessionAuthorityMemberRecord, inspectSourceOwnedSessionAuthorityMemberRecords, inspectSourceOwnedNativeDispatchPendingRecord } from "./session-authority-registry.mjs";
import { inspectSignedDescriptorCustodyRepository } from "./worktree-lifecycle.mjs";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { constants, closeSync, fstatSync, lstatSync, openSync, readFileSync, readSync, readdirSync, realpathSync } from "node:fs";
import { dirname, join, resolve, relative } from "node:path";
import { createAgyFamilyDispatchAuthorityProducerPort, readAgyIntegratedItemDelivery } from "./agy-session-dispatch.mjs";
import { readAgyAuthorityInventory } from "./agy-host-observed-store.mjs";
import { parseStrictJson } from "./governance-event.mjs";
import { NATIVE_CONCURRENT_HOST_COMMIT_BASELINE_SCHEMA, agyHostGitEnvironment, declaredRedEvidencePaths, undeclaredObservedPaths } from "./agy-host-commit-admission.mjs";
import { observeCurrentPlanApprovalForCalibration, stateRelativePath } from "./pipeline-state-plan-approval-core.mjs";
import { NATIVE_GOLDFISH_RETURN_SCHEMA, isMaintenanceDelivery, validateItemDeliveryBriefing } from "./native-goldfish-host-return.mjs";
import { sliceQueueLocation, readSliceQueueSource, readBoundedFile, writeWorkingQueue, takeHandoverQueue } from "./slice-queue-location.mjs";
import { ITEM_QUEUE_SCHEMA, SLICE_QUEUE_MAX_BYTES, validateSliceQueue, scopesOverlap, DEFAULT_CRITICAL_PATH_PATTERNS } from "./slice-queue.mjs";
import { isSafeTaskId } from "./dispatch-record.mjs";
import { readNativeGoldfishStopOutcome } from "./native-goldfish-stop-outcome.mjs";
import { fileURLToPath } from "node:url";
import { bindNativeCodexLate, ID, INTEGRATED_ASIDE_SUFFIX, NATIVE_TERMINAL_SIBLING_RACES, OID, SHA, SLICE_QUEUE_SCRIPT, admissionMemos, cancelClassArg, cancelClassTeaching, createNativeGoldfishAuthorityProducerPort, deliveryBinding, digest, effectiveNativePendingState, exact, fail, git, integratedAsideDirectory, key, nativeAuthorityOwner, nativeAuthorityPorts, nativeAuthorityScan, nativeConcurrentAuthorities, nativePendingRegistryState, nativePendingStateUnderReadScope, nativeScopeAmendments, nativeStateSchema, nativeStopWaitBudgetMs, readPrivate, recheckConfiguredNativeRoute, recoverNativeAuthorityOperation, resolveGovernedItemQueue, retryWhileSessionAuthorityLockHeld, safeCorrelation, safeRunner, sessionAuthorityLockFacts, withStopReadScope } from "./native-goldfish-host-state-part-1.mjs";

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
// C75 M1 (R-17, greenfield 070_15: three Codex stops side by side, one NGHS-CODEX-PENDING-MISSING although the child ran cleanly). The ways this read ends as "missing", from the code:
// (1) the child's start left no association (its launch publish met a registry lock past the budget, or the start hook never ran); (2) the pending file is gone (a settled-pending
// heal moved it aside, an operator removed it); (3) a read fault (NGHS-RACE while a sibling's save links the file, EROFS, a corrupt record); (4) the registry lock a SIBLING STOP holds:
// the authentication of an item-delivery state enters the registry boundary, and this read, unlike the Claude stop's (D177, E5), did not wait for it, so the second and third of three
// parallel stops ended here. The pending save itself is atomic already (writeExclusive: a dot-named temporary, fsync, link, unlink), so no reader meets a partial file.
// Now (4) is waited for exactly like the Claude read (same read scope, same bounded wait, `lock` named when it outlasts the budget), (1) is resolved from the child's own return
// contract (bindNativeCodexLate), and (2) and (3) keep the typed refusal and the commit-recovery route: nothing is reconstructed, the launch baseline lives only in that file.
function stopContractFacts(input) {
  const text = input?.last_assistant_message;
  if (typeof text !== "string" || !text.includes(NATIVE_GOLDFISH_RETURN_SCHEMA)) return null;
  try { const value = parseStrictJson(text); return value?.schema === NATIVE_GOLDFISH_RETURN_SCHEMA && ID.test(value.dispatchId ?? "") && OID.test(value.candidateCommit ?? "") ? { dispatchId: value.dispatchId, candidateCommit: value.candidateCommit } : null; } catch { return null; }
}

// `resolveLostAssociation: false` keeps the read strictly read-only (no late bind): for a reader that only inspects, e.g. dispatch-record-write-core.mjs (its two calls pass the
// default today; in the finalizer's flow the association exists by then because the stop's own read ran first).
export function readNativeCodexPending({ commonDir, input, read = readPrivate, lockWait, generationOf = null, resolveLostAssociation = true } = {}) {
  if (input?.hook_event_name !== "SubagentStop" || !ID.test(input?.session_id ?? "")
    || !ID.test(input?.agent_id ?? "")) return fail("NGHS-CODEX-READ-INPUT");
  const clock = typeof lockWait?.now === "function" ? lockWait.now : Date.now, startedMs = clock();
  let marked = false, stored = null;
  // C75 GW-10 (greenfield 070_15, Codex, three parallel stops): every failed read used to end as one bare NGHS-CODEX-PENDING-MISSING, so a run could
  // not tell a missing association from a missing pending file or a lock/EROFS read error. The code is unchanged; the reason names the read and its error.
  let step = "association";
  const associationName = key("agent", "codex", `${input.session_id}\0${input.agent_id}`);
  const readAssociation = () => {
    try { return read(commonDir, associationName).value; }
    catch (error) {
      const facts = error?.code === "ENOENT" && resolveLostAssociation !== false ? stopContractFacts(input) : null;
      if (facts === null || !bindNativeCodexLate({ commonDir, input, ...facts, lockWait }).ok) throw error;
      return read(commonDir, associationName).value;
    }
  };
  try {
    return retryWhileSessionAuthorityLockHeld((entered) => {
      step = "association";
      const association = readAssociation();
      step = "pending";
      if (!exact(association, ["schema", "runner", "sessionId", "agentId", "pendingFile", "pendingSha256", "agentType", "createdAtMs"])
        || association.schema !== "pipeline.native-goldfish-host-agent-binding.v1"
        || association.runner !== "codex" || association.sessionId !== input.session_id
        || association.agentId !== input.agent_id || !SHA.test(association.pendingSha256 ?? "")) return fail("NGHS-CODEX-ASSOCIATION");
      const pending = stored = read(commonDir, association.pendingFile);
      if (pending.sha256 !== association.pendingSha256 || !nativeStateSchema(pending.value.schema)
        || pending.value.runner !== "codex" || pending.value.sessionId !== input.session_id
        || (pending.value.binding?.adapterVersion === 2
          ? pending.value.binding?.nativeAgentType !== association.agentType
          : pending.value.binding?.agentType !== association.agentType.replace(/^pipeline-core:/u, ""))) return fail("NGHS-CODEX-PENDING-BINDING");
      step = "pending-state";
      return { ok: true, code: "NGHS-CODEX-PENDING-READ", state: { ...authenticatedNativePendingState(pending, entered, { readScope: true, generationOf, lockWait }), agentId: input.agent_id }, sha256: pending.sha256 };
    }, { budgetMs: nativeStopWaitBudgetMs(), ...(lockWait ?? {}), retryBindingChange: true, onWait: () => { if (!marked) { marked = true; admissionProgress("lock-wait"); } } });
  } catch (error) {
    const lock = sessionAuthorityLockFacts(error, { waitedMs: clock() - startedMs, root: stored?.value?.root });
    if (lock) admissionProgress("lock-held");
    const text = typeof (error?.reason ?? error?.message) === "string" ? (error.reason ?? error.message) : "";
    const cause = (typeof error?.code === "string" && !text.startsWith(error.code) ? `${error.code}: ${text}` : text).slice(0, 300);
    return { ...fail("NGHS-CODEX-PENDING-MISSING"), reason: `the ${step} read failed${cause === "" ? "" : ` (${cause})`}`, ...(lock ? { lock } : {}) };
  }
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

const RECOVER_SCRIPT=fileURLToPath(new URL('../scripts/goldfish-host-commit-recover.mjs',import.meta.url));
/** C72 W4-RT3: the targeted repair of a refusal by the host commit of a sibling: the retire of every settled sibling whose member is still armed (it releases only that dispatch's
 * member, and only when the retire route itself finds its reservation settled), and, for a failed sibling that is NOT settled, the recovery command that lands or confirms its commit. A live lane
 * (unsettled, no failure) is never named. `undefined` when no sibling qualifies, so the caller keeps the refusal's own text. */
function siblingCommitRepair(root,armedSettled,failedSibling){
  const retire=[...new Set(armedSettled)].filter(id=>ID.test(id)).map(id=>`node ${REPAIR_SCRIPT} retire-settled-members --root ${root} --reason "<why>" --dispatch-id ${id}`);
  const recover=typeof failedSibling==='string'&&ID.test(failedSibling)&&!armedSettled.includes(failedSibling)
    ?[`node ${RECOVER_SCRIPT} plan --root ${root} --dispatch-id ${failedSibling} --briefing scratch/briefing-${failedSibling}.md --handback scratch/handback-${failedSibling}.txt (then apply with the digest it prints)`]:[];
  const steps=[...retire,...recover];
  return steps.length?`${steps.join(' ; ')} -- each command targets one dispatch: the retire releases only that dispatch's armed member and only when its reservation is settled (integrated, integrated by commit or cancelled; it refuses anything else by name), the recovery lands or confirms its commit; no other Goldfish is touched, so no other dispatch has to stop first`:undefined;
}

/** C72b F1: the refusal of a sibling whose recorded host commit carries a path that is neither its write scope nor its declared RED evidence file names the sibling and the offending path(s)
 * (bounded), instead of leaving the operator with the registry-wide inspect. `reason` stays the closed slug callers match on. */
function foreignObservationFault(siblingId,paths,commit){
  const shown=paths.slice(0,8).map(path=>String(path).slice(0,160)),more=paths.length>shown.length?` and ${paths.length-shown.length} more`:'',where=typeof commit==='string'&&OID.test(commit)?` (host commit ${commit.slice(0,12)})`:'';
  const what=shown.length?`path(s) ${shown.join(', ')}${more}`:'no readable observation record';
  return Object.assign(nativeManagedFault('native-concurrent-foreign-observation'),{message:`native-concurrent-foreign-observation sibling ${siblingId} ${what}`,siblingDispatchId:siblingId,offendingPaths:shown,
    repair:`the recorded host commit of sibling dispatch ${siblingId}${where} carries ${what}, which is neither that dispatch's write scope nor its own RED evidence file, so this dispatch cannot treat that commit as the sibling's own. Read git show --stat of that commit and the dispatch record of ${siblingId}; admit nothing by hand and heal nothing until the path is explained, then dispatch again`});
}

function nativeConcurrentPlan({repository,boundary,allowedPaths,baseCommit,ownPendingSha256,expectedRef,scopePaths=allowedPaths}) {
  const owner=nativeAuthorityOwner(repository),port=createNativeGoldfishAuthorityProducerPort({repository}),current=nativeManagedCurrentOwner(repository);
  if(current.association.state!=='bound')throw nativeManagedFault('native-concurrent-owner-unbound');
  const producer=inspectSourceOwnedSessionAuthorityProducerRecord({boundary,producerPort:port});
  const members=new Map(inspectNativeMemberRecords({boundary,port,producer}).map(member=>[member.record.bindingSha256,member.record]));
  const read=nativeAuthorityScan(owner),foreignPaths=new Set(),siblingScopes=new Set(),foreignCommits=[],inFlightSiblings=[],armedSettled=[],settled=readSettledItemSliceIds({repository,boundary});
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
    if(member.phase!=='released'){const settledSibling=settled.has(pending.delivery.sliceId);for(const path of pending.binding.allowedPaths){if(settledSibling&&allowedPaths.includes(path))continue;foreignPaths.add(path);siblingScopes.add(path);}
      // C66 WP-5: the literal RED evidence file(s) an in-flight sibling declares sit untracked in the shared tree beside its work; they are the sibling's, not this slice's change. A released sibling's are not kept foreign.
      for(const path of declaredRedEvidencePaths(pending.binding))foreignPaths.add(path);inFlightSiblings.push(pending.binding.dispatchId);
      // C72 W4-RT3: a settled sibling whose member is still armed lost its terminal release; a refusal below names the targeted retire for exactly that dispatch.
      if(settledSibling)armedSettled.push(pending.binding.dispatchId);}
    const terminal=read.entries.find(row=>row.relativePath===`authority-terminal-${entry.sourceFact.sha256}.json`);
    if(terminal){const observed=read.entries.find(row=>row.sourceFact.sha256===terminal.value.observationSha256);
      if(!observed)throw foreignObservationFault(pending.binding.dispatchId,[],null);
      // C72b F1: the sibling's host commit carries its declared RED evidence file beside its claimed paths (C72 W4-S3); only a path that is neither is foreign.
      const undeclared=undeclaredObservedPaths(pending.binding,observed.value.changedPaths);
      if(undeclared.length)throw foreignObservationFault(pending.binding.dispatchId,undeclared,observed.value.commit);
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
  const siblingOutcomes=new Map();
  const readSiblingOutcome=dispatchId=>{
    if(!siblingOutcomes.has(dispatchId))siblingOutcomes.set(dispatchId,readNativeGoldfishStopOutcome({commonDir:repository.commonDir,dispatchId,after:'1970-01-01T00:00:00.000Z'}));
    return siblingOutcomes.get(dispatchId);
  };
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
      const failedSibling=inFlightSiblings.find(dispatchId=>{const outcome=readSiblingOutcome(dispatchId);
        return typeof outcome?.commit==='string'&&outcome.commit.length>=7&&commit.startsWith(outcome.commit)&&outcome.status!=='authored-commit-recorded';});
      // C72 W4-RT3: both refusals name the targeted repair of the dispatch they found (the guard prints it), not only the registry-wide heal.
      const targeted=siblingCommitRepair(repository.primaryRoot,armedSettled,failedSibling??null);
      if(failedSibling)throw Object.assign(nativeManagedFault('native-concurrent-sibling-commit-unrecorded'),{message:`native-concurrent-sibling-commit-unrecorded sibling ${failedSibling} commit ${commit.slice(0,12)}`,siblingDispatchId:failedSibling,...(targeted?{repair:targeted}:{})});
      throw Object.assign(nativeManagedFault('native-concurrent-unowned-head'),targeted?{repair:targeted}:{});}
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

export function mintNativeConcurrentAuthority(input){const handle=Object.freeze({});nativeConcurrentAuthorities.set(handle,{input,plan:nativeConcurrentPlan(input)});return handle;}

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
export const NATIVE_BOUNDARY_REBIND_LIMIT=8;

/** C19L-W251: runs `round` (one whole write boundary) and repeats it on a fresh boundary, at most NATIVE_BOUNDARY_REBIND_LIMIT times with a growing
 * pause, while it fails with a sibling race; `refresh` re-reads this process's view between rounds. Any other refusal, or the last one, is raised. */
// C20 w252 (G20-4): under full load the eight rounds (about 2.8 s of pauses in total) ran out while a sibling stop was still writing its post-commit
// files outside the lock, and the pair ended recovery-required (NGSP7 in the 19m Full Verify). With `budgetMs` a sibling race is retried past `limit`
// for as long as that budget lasts (the stop passes what is left of its own lock-wait budget), with the pause capped at one second. Without a budget
// the count bound is unchanged. Any other refusal is still raised at once.
export function nativeBoundaryRounds(round,refresh=()=>{},{limit=NATIVE_BOUNDARY_REBIND_LIMIT,budgetMs=0,now=Date.now,pause=ms=>Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,ms+(process.pid%7)*19)}={}){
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
export function withCurrentRepositoryBoundary(root,callback){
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
  const settleNow=typeof settle?.now==='function'?settle.now:()=>Date.now(),settleSleep=typeof settle?.sleep==='function'?settle.sleep:ms=>Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,ms+(process.pid%7)*19);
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
      const settling=!entered&&(error?.reason==='native-concurrent-unowned-head'&&siblingInFlight||error?.code==='SDC-AUTHORITY-CAS'&&/:namespace-drift$/u.test(String(error?.reason??''))
        ||error?.code==='SDC-AUTHORITY-UNAVAILABLE'&&error?.reason==='domain-membership-race');
      if(!settling||settleNow()+settleDelay>settleDeadline)throw error;
      // C73 G12a (1): a sibling that landed its host commit and lost its registry release is the one cause no wait clears; it is finished here, then the commit looks again.
      if(typeof lostReleaseHooks.finish==='function')try{lostReleaseHooks.finish({repository:inspectSignedDescriptorCustodyRepository(root),lockWait:null,exceptPendingSha256:pendingSha256});}catch{/* the settle loop goes on */}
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

export function isOwnedNativeGoldfishAuthorityProducerPort(port,{repository}={}){
  try{return nativeAuthorityPorts.get(port)===nativeAuthorityOwner(repository);}catch{return false;}
}

/** Reads original retained Source member and its configured intent. Never host model proof. */
export function inspectSourceOwnedNativeConfiguredRoute(input={}) {
  if(!exact(input,["root","pendingSha256"]))throw nativeManagedFault("native-configured-input");
  const {root,pendingSha256}=input;
  let rebinds=0;
  return retryWhileSessionAuthorityLockHeld(entered=>{
    for(;;){
      const repository=inspectSignedDescriptorCustodyRepository(root),owner=nativeAuthorityOwner(repository);
      try{
        return withSessionAuthorityBoundary({repository},boundary=>{
          entered.value=true;
          const read=nativeAuthorityScan(owner),entry=read.entries.find(row=>row.relativePath.startsWith("pending-")&&row.sourceFact.sha256===pendingSha256);
          if(!entry||entry.value.runner!=="codex")throw nativeManagedFault("native-configured-pending-unowned");
          const operation=[...owner.operations.values()].find(row=>row.pendingSha256===pendingSha256),current=nativeManagedCurrentOwner(repository);
          if(!operation||nativeManagedDigest(operation.association)!==nativeManagedDigest(current.association))throw nativeManagedFault("native-configured-original-owner");
          inspectSourceOwnedNativeDispatchPendingRecord({boundary,producerPort:createNativeGoldfishAuthorityProducerPort({repository}),operationHandle:operation.handle});
          return recheckConfiguredNativeRoute(entry.value);
        });
      }catch(error){
        if(error?.reason!=="native-managed-repository-drift"||rebinds>=NATIVE_BOUNDARY_REBIND_LIMIT)throw error;
        rebinds+=1;entered.value=false;
        const fresh=inspectSignedDescriptorCustodyRepository(root);
        let read;try{read=nativeAuthorityScan(nativeAuthorityOwner(fresh));}catch{continue;}
        const entry=read.entries.find(row=>row.relativePath.startsWith("pending-")&&row.sourceFact.sha256===pendingSha256);
        if(entry){const b=effectiveNativePendingState(read,entry).binding;if(nativeCommitAdvanceTouches(fresh.primaryRoot,b.candidateCommit,fresh.candidate?.commit,[...b.allowedPaths,...(b.itemDelivery?.checks??[]).flatMap(c=>[c.path,...c.dependencies])]))throw nativeManagedFault("native-concurrent-advance-touches-scope");}
      }
    }
  },{budgetMs:nativeStopWaitBudgetMs(),retryBindingChange:true});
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
export function lockHeldStartRepair(error,root){
  if(error?.code!=='SDC-LOCK-HELD'||error.lock?.owner==='dead')return null;
  const diagnosis=typeof error.repair==='string'?error.repair:`node ${REPAIR_SCRIPT} inspect --root ${root} names the holder`;
  return `this start was not consumed: the registry lock is held by a start that is still running. Dispatch starts go one after another, so send the same prompt again after the running start has settled. ${diagnosis}`;
}

/** C19I-W236: the queue moved after this admission prepared it (a sibling launch of the same reply admitted its own slice). The admission
 * continues on the fresh queue only when its own row is unchanged and no row new or changed since overlaps its write scope; the registry
 * collision checks under the lock then judge it against the siblings that already published. */
export function queueMovedBySiblingOnly(governed,state,admittedSlices){
  if(!Array.isArray(admittedSlices))return false;
  const before=new Map(admittedSlices.map(row=>[row.id,nativeManagedDigest(row)])),own=governed.normalized.slices.find(row=>row.id===state.delivery.sliceId);
  if(!own||before.get(own.id)!==nativeManagedDigest(own))return false;
  return governed.normalized.slices.every(row=>row.id===own.id||before.get(row.id)===nativeManagedDigest(row)||!scopesOverlap(row.writeScope??[],state.delivery.writeScope));
}

// C19K-W246: a sibling stop's host commit can move HEAD between the repository this call was handed and its first read of it (the second stop of a pair starts
// while its sibling is inside the commit). Nothing has been written then, so it is looked at again on a fresh inspection, unless the advance touches this
// slice's write scope, check or dependency paths: that is refused by name, as at the commit.
//
// C73 G12a (2): a CAS miss is looked at again on a fresh read as well (a sibling's write moved the catalogue generation or the producer namespace between this stop's read and its recovery),
// bounded by the stop's wait budget and by NATIVE_CAS_RETRY_LIMIT rounds; before each repeat, and once before the first attempt, a post-commit release a sibling lost is finished
// (lostReleaseHooks), because that lost release is the one cause of a namespace drift that no wait clears. Only a namespace or read-generation CAS reason is repeated: an integrity
// fault (producer-source-binding, a record preimage) is never looked at again. `attemptOnce`, `freshRepository` and `casRetry` ({sleep, now, budgetMs}) are test seams.
export const NATIVE_CAS_RETRY_LIMIT=64;
const nativeCasMiss=error=>error?.code==='SDC-AUTHORITY-CAS'&&(/:namespace-drift$/u.test(String(error.reason??''))||['read-generation-drift','recovery-namespace-drift'].includes(error.reason));
export function prepareNativeGoldfishAuthorityTerminal(input){
  let {repository}=input;
  const once=typeof input.attemptOnce==='function'?input.attemptOnce:prepareNativeGoldfishAuthorityTerminalOnce;
  const retry=input.casRetry??{},now=typeof retry.now==='function'?retry.now:()=>Date.now(),sleep=typeof retry.sleep==='function'?retry.sleep:ms=>Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,ms);
  const deadline=now()+(Number.isSafeInteger(retry.budgetMs)?retry.budgetMs:nativeStopWaitBudgetMs());let casRounds=0,delay=25;
  const finishLost=()=>{if(input.finishLost===false||typeof lostReleaseHooks.finish!=='function')return;try{lostReleaseHooks.finish({repository,lockWait:input.lockWait??null,exceptPendingSha256:input.pendingSha256});}catch{/* a refused finish leaves the original refusal */}};
  finishLost();
  for(let attempt=1;;attempt+=1){
    try{return once({...input,repository});}
    catch(error){
      if(nativeCasMiss(error)&&casRounds<NATIVE_CAS_RETRY_LIMIT&&now()+delay<=deadline){
        casRounds+=1;attempt-=1;
        finishLost();sleep(delay);delay=Math.min(delay*2,1000);
        try{repository=(input.freshRepository??(()=>inspectSignedDescriptorCustodyRepository(repository.primaryRoot)))(repository);}catch{/* the next attempt reports what is wrong */}
        continue;
      }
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
export function nativeAuthorityScanCurrent(root) {
  for(let attempt=1;;attempt+=1){
    const repository=inspectSignedDescriptorCustodyRepository(root),owner=nativeAuthorityOwner(repository);
    try{return {repository,owner,read:nativeAuthorityScan(owner)};}
    catch(error){if(attempt>=4||error?.reason!=='native-managed-repository-drift')throw error;}
  }
}

/** The re-grounding line for a readback that observed no owners. The first governed dispatch creates the registry (D44), and a plugin update or a repair moves it aside, so its absence blocks nothing. */
export function itemDeliveryUnobservedLine(code){
  return code==='SQ-ITEM-REGISTRY-UNAVAILABLE'
    ?'Item delivery: no session-authority registry exists yet, so no owner is recorded. The next governed dispatch creates it; nothing is blocked.'
    :`Item delivery: ${code}; ownership readback required before productive admission.`;
}

/** Bounded readback; producer references come from the actual authority owner. */
// C72 W4-RT3: `lockFree` is the read-only snapshot of the readback verbs (slice-queue progress): the registry is read under the read scope (no lock taken, nothing written,
// the catalogue generation compared before and after), so a sibling holding the lock no longer blocks it. A scan that races a write for as long as the budget lasts is a typed
// refusal with a note (SQ-ITEM-READ-RACED), never an exception. `generationOf` and `lockWait` are the read scope's own test seams.
export function inspectNativeGoldfishItemDelivery({root,lockFree=false,generationOf=null,lockWait=null}={}) {
  try {
    const governed=resolveGovernedItemQueue({root});
    if(governed.status!=='required')return governed;
    const repository=inspectSignedDescriptorCustodyRepository(root);
    if(!nativeManagedRegistryPresent(repository))return {status:'refused',code:'SQ-ITEM-REGISTRY-UNAVAILABLE'};
    const port=createNativeGoldfishAuthorityProducerPort({repository});
    const enter=callback=>lockFree?withStopReadScope({repository,generationOf,lockWait:{budgetMs:2000,...(lockWait??{})}},callback).result:withSessionAuthorityBoundary({repository},callback);
    return enter(boundary=>{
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
  } catch(error) {
    if(lockFree&&error?.code==='SDC-AUTHORITY-CAS'&&error?.reason==='read-generation-drift')return {status:'refused',code:'SQ-ITEM-READ-RACED',note:'the registry changed while it was read (a write raced this lock-free read); nothing was waited for and nothing was changed: ask again'};
    return {status:'refused',code:'SQ-ITEM-OWNER-READBACK-UNAVAILABLE'};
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

/** C19J-W242: a sibling admission wrote the queue after this one, so the whole file is no longer what this admission published. Only this admission's own row
 * (and the edges and the shared critic row it added for it) is taken out again; every row the sibling wrote stays. A row somebody changed since stays as it is. */
export function rollbackOwnQueueRow(written,target) {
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
export function writeGovernedQueue(location,source,raw) {
  const bytes=Buffer.from(JSON.stringify(raw,null,2)+'\n');
  // Never publish a course that its own readers would refuse.
  if(bytes.length>SLICE_QUEUE_MAX_BYTES)throw Object.assign(new Error('prepared delivery course exceeds the slice-queue size bound'),{code:'SQ-DELIVERY-QUEUE-TOO-LARGE'});
  return writeWorkingQueue(location,bytes,source,{maxBytes:SLICE_QUEUE_MAX_BYTES,casError:()=>nativeManagedFault('item-course-queue-cas')}).sha256;
}

/** PF-33 (D56 (3)): the plan approval binds the PO-gate authority (manifest, PRD) and the PO profile, so a later
 * change to either, such as the checkpoint policy opt-in, makes it stale. The repair names the route that exists. */
const STATE_SCRIPT=fileURLToPath(new URL('../scripts/pipeline-state.mjs',import.meta.url));

const PROFILE_REPAIR_SCRIPT=fileURLToPath(new URL('../scripts/po-gate-profile-repair.mjs',import.meta.url));

const REGISTER_SCRIPT=fileURLToPath(new URL('../scripts/register-feature-package.mjs',import.meta.url));

export function staleApprovalRepair(code, root = process.cwd()) {
  if(code==='CVCT-AUTHORITY-STALE'||code==='CVCT-PROFILE-STALE')
    return `the ${code==='CVCT-PROFILE-STALE'?'PO profile':'project manifest or PRD'} no longer matches what the plan approval binds. If this checkout is a clone or a transfer of the approving one and the approved bytes are unchanged, only its device-local values differ, or only the model routing in the PO profile source changed: run node ${STATE_SCRIPT} rebind-approval (it re-checks every bound digest, takes no argument and asks for no new approval), then retry. If the approved bytes themselves changed, submit the plan again (node ${STATE_SCRIPT} submit-plan --by <PO name> --profile <profile>) and have the PO approve it again, then retry. When rebind-approval itself refuses DWP-REBIND-AUTHORITY-UNAVAILABLE the cause is a missing or stale local PO profile receipt: run node ${PROFILE_REPAIR_SCRIPT} plan --root ${root}, then the apply action that plan prints (node ${PROFILE_REPAIR_SCRIPT} apply --root ${root} --plan-sha256 <planSha256> --activate, where <planSha256> is the digest the plan printed; a step that runs at the host boundary and asks for confirmation), then run rebind-approval again`;
  // A transferred or copied clone arrives with the State file at mode 0644; name that repair, not the generic inspect.
  if(code==='CVCT-FILE') {
    // C72 W2-S1 (C59): the State file is wherever this project's authority puts it (project/ or the legacy .claude/), so the repair names that path, not a fixed one.
    let state='.claude/pipeline-state.json';
    try{state=stateRelativePath(root);}catch{/* the legacy name stays the fallback */}
    return `the State file ${state} is not a private regular file of its owner (a transferred or copied clone often arrives with mode 0644): on POSIX run chmod 600 ${state} in the repository root, on Windows give it an owner-only ACL, then retry; the plan approval itself stays valid`;
  }
  if(code==='CAC-REGISTRATION-INVALID')
    return `the accepted-contract envelope of the plan approval is not registered in the feature manifest as the reader requires (the reason names the failing field); run node ${REGISTER_SCRIPT} --root <repository root> (it registers the envelope and prints the paths to commit), commit those paths, then retry`;
  return `the item course needs an eligible PO plan approval of the current PRD and spec; read node ${STATE_SCRIPT} inspect`;
}

/** D52 (2), Critic F1: an item operation that another session owns is refused naming that session and the route
 * that frees its reservation. No session takes over another's operation (Q13). */
export const REPAIR_SCRIPT=fileURLToPath(new URL('../scripts/session-authority-repair.mjs',import.meta.url));

export function ownerFault(reason,{repository,operation,current,sliceId}) {
  const fault=nativeManagedFault(reason);
  if(!operation||!current||(current.association.state==='bound'&&nativeManagedDigest(current.association)===nativeManagedDigest(operation.association)))return fault;
  const owner=operation.association.state==='bound'?`session ${operation.association.target.sessionId}`:'no bound session';
  const here=current.association.state==='bound'?`this session (${current.association.target.sessionId})`:'this process, which has no bound session';
  fault.repair=`the item operation belongs to ${owner}, not to ${here}. Finish it from that session if it still runs. If it no longer runs: node ${SLICE_QUEUE_SCRIPT} cancel ${typeof sliceId==='string'?sliceId:'<slice>'} --started --reason "<why>" ${cancelClassArg()} (${cancelClassTeaching()}), then dispatch the slice again from this session; node ${REPAIR_SCRIPT} inspect --root ${repository.primaryRoot} lists every reservation`;
  return fault;
}

/** Critic F2: an AGY reservation that names the slice and is not released marks it started, as a native
 * pending state does. A never-created registry has released nothing, so every such reservation counts. */
export function agyReservationNamesSlice({repository,boundary,sliceId}) {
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

export const governedCheckHandles=new WeakMap();

// C115 (F-01): <=4 MiB uses inline git show; 4..64 MiB streams O_NOFOLLOW fd into SHA-256 + Git blob OID vs ls-tree.
const ITEM_CHECK_INLINE_MAX_BYTES=4*1024*1024,ITEM_CHECK_SOURCE_MAX_BYTES=64*1024*1024,ITEM_CHECK_STREAM_CHUNK_BYTES=256*1024;
function streamCheckSourceAndCompareBlob({fd,expectedSize,physical,commit,path}) {
  const listed=spawnSync('git',['-C',physical,'ls-tree','-z',commit,'--',path],{env:agyHostGitEnvironment(),shell:false,timeout:10000,maxBuffer:1024*1024,stdio:['ignore','pipe','pipe']});
  const [metaText,listedPath]=(listed.error||listed.status!==0?'':String(listed.stdout).split('\0')[0]).split('\t');
  const meta=metaText?metaText.split(' '):null,expectedOid=meta?.[2]??'';
  if(listedPath!==path||!meta||meta[1]!=='blob'||(meta[0]!=='100644'&&meta[0]!=='100755')||!/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/u.test(expectedOid))throw Object.assign(nativeManagedFault('item-check-source-not-candidate'),{checkPath:path});
  const sized=spawnSync('git',['-C',physical,'cat-file','-s',`${commit}:${path}`],{env:agyHostGitEnvironment(),shell:false,timeout:10000,maxBuffer:1024*1024,stdio:['ignore','pipe','pipe']});
  if(sized.error||sized.status!==0||Number(String(sized.stdout).trim())!==expectedSize)throw Object.assign(nativeManagedFault('item-check-source-not-candidate'),{checkPath:path});
  const sha256=createHash('sha256'),gitHash=createHash(expectedOid.length===64?'sha256':'sha1').update(`blob ${expectedSize}\0`),chunk=Buffer.allocUnsafe(ITEM_CHECK_STREAM_CHUNK_BYTES);
  let totalRead=0;
  for(;;){const n=readSync(fd,chunk,0,chunk.length,totalRead);if(n===0)break;const s=n===chunk.length?chunk:chunk.subarray(0,n);sha256.update(s);gitHash.update(s);totalRead+=n;if(totalRead>expectedSize)throw Object.assign(nativeManagedFault('item-check-source-cas'),{checkPath:path});}
  if(totalRead!==expectedSize)throw Object.assign(nativeManagedFault('item-check-source-cas'),{checkPath:path});
  if(gitHash.digest('hex')!==expectedOid)throw Object.assign(nativeManagedFault('item-check-source-not-candidate'),{checkPath:path});
  return {sha256:sha256.digest('hex'),size:totalRead};
}

export function itemCheckSnapshot(root,itemDelivery,candidate) {
  const physical=realpathSync(resolve(root)),repository=inspectSignedDescriptorCustodyRepository(physical);
  // C19J-W242: candidate is HEAD or an ancestor whose tree still matches; every check path is compared with that commit's bytes.
  const atHead=nativeManagedDigest(repository.candidate)===nativeManagedDigest(candidate);
  const behindHead=!atHead&&typeof candidate?.commit==='string'&&/^[0-9a-f]{40,64}$/u.test(candidate.commit)&&git(physical,['rev-parse','--verify',`${candidate.commit}^{tree}`])===candidate.tree
    &&spawnSync('git',['-C',physical,'merge-base','--is-ancestor',candidate.commit,repository.candidate.commit],{env:agyHostGitEnvironment(),shell:false,timeout:10000}).status===0;
  if(!(atHead||behindHead)||!validateItemDeliveryBriefing(itemDelivery).ok)throw nativeManagedFault('item-check-candidate-or-contract');
  const paths=[...new Set(itemDelivery.checks.flatMap(check=>[check.path,...check.dependencies]))].sort(),casKeys=['dev','ino','mode','size','mtimeMs','ctimeMs'];
  const files=paths.map(path=>{
    const absolute=resolve(physical,path);
    if(relative(physical,absolute).startsWith('..')||realpathSync(absolute)!==absolute)throw Object.assign(nativeManagedFault('item-check-path'),{checkPath:path});
    const before=lstatSync(absolute);
    if(!before.isFile()||before.isSymbolicLink()||before.size>ITEM_CHECK_SOURCE_MAX_BYTES)throw Object.assign(nativeManagedFault('item-check-source'),{checkPath:path});
    const fd=openSync(absolute,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
    try {
      const opened=fstatSync(fd);
      if(casKeys.some(k=>opened[k]!==before[k]))throw Object.assign(nativeManagedFault('item-check-source-cas'),{checkPath:path});
      let out;
      if(opened.size<=ITEM_CHECK_INLINE_MAX_BYTES){
        const bytes=readFileSync(fd),after=fstatSync(fd),now=lstatSync(absolute);
        if(casKeys.some(k=>after[k]!==opened[k]||now[k]!==opened[k]))throw Object.assign(nativeManagedFault('item-check-source-cas'),{checkPath:path});
        const committed=spawnSync('git',['-C',physical,'show',`${candidate.commit}:${path}`],{env:agyHostGitEnvironment(),shell:false,timeout:10000,maxBuffer:ITEM_CHECK_INLINE_MAX_BYTES});
        if(committed.error||committed.status!==0||!Buffer.from(committed.stdout).equals(bytes))throw Object.assign(nativeManagedFault('item-check-source-not-candidate'),{checkPath:path});
        out={sha256:digest(bytes),size:bytes.length};
      }else{
        out=streamCheckSourceAndCompareBlob({fd,expectedSize:opened.size,physical,commit:candidate.commit,path});
        const after=fstatSync(fd),now=lstatSync(absolute);
        if(casKeys.some(k=>after[k]!==opened[k]||now[k]!==opened[k]))throw Object.assign(nativeManagedFault('item-check-source-cas'),{checkPath:path});
      }
      return {path,...out};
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
    const sized=spawnSync('git',['-C',physical,'cat-file','-s',`${candidate.commit}:${path}`],{env:agyHostGitEnvironment(),shell:false,timeout:10000,maxBuffer:1024*1024,stdio:['ignore','pipe','pipe']});
    const blobSize=sized.error||sized.status!==0?NaN:Number(String(sized.stdout).trim());
    if(!Number.isSafeInteger(blobSize)||blobSize<0||blobSize>ITEM_CHECK_SOURCE_MAX_BYTES)return null;
    const committed=spawnSync('git',['-C',physical,'show',`${candidate.commit}:${path}`],{env:agyHostGitEnvironment(),shell:false,timeout:20000,maxBuffer:Math.max(ITEM_CHECK_INLINE_MAX_BYTES,blobSize+64*1024)});
    if(committed.error||committed.status!==0)return null;
    const bytes=Buffer.from(committed.stdout);
    files.push({path,sha256:digest(bytes),size:bytes.length});
  }
  return files;
}

export function nativeItemQualifications(read,pendingSha256) {
  const original=read.entries.find(row=>row.relativePath===`authority-check-${pendingSha256}.json`);
  const amendments=read.entries.filter(row=>row.relativePath.startsWith(`authority-recheck-${pendingSha256}-`)).sort((a,b)=>a.value.revision-b.value.revision);
  return {original,amendments,latest:amendments.at(-1)??original};
}

export const NATIVE_INTEGRATION_RETRY_BUDGET_MS=60_000;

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

export function scanOrchestratorCommitIntegration({root,candidateCommit,slices}) {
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

/** A released reservation is distinct from delivery readiness. Only actual
 * Source member release permits collision reuse; old generic records cannot. */
export function readNativeReleasedItemReservations({repository,boundary}) {
  const port=createNativeGoldfishAuthorityProducerPort({repository});
  const producer=inspectSourceOwnedSessionAuthorityProducerRecord({boundary,producerPort:port});
  const released=new Set(inspectNativeMemberRecords({boundary,port,producer}).map(member=>member.record).filter(row=>row.phase==='released').map(row=>row.bindingSha256));
  const owner=nativeAuthorityOwner(repository);nativeAuthorityScan(owner);
  return {releasedPendingHashes:[...owner.operations.values()].filter(row=>released.has(row.bindingSha256)).map(row=>row.pendingSha256)};
}

export function memoPerAdmission(boundary,key,compute){
  if(!boundary||typeof boundary!=='object')return compute();
  let memo=admissionMemos.get(boundary);if(!memo){memo=new Map();admissionMemos.set(boundary,memo);}
  if(!memo.has(key))memo.set(key,compute());
  return memo.get(key);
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

/** The repair a reservation collision names: the slice that still holds it and the commands that release it.
 * C72B-X1-A: for the same-slice refusal (`item-delivery-owner-collision`) the slice itself was already prepared, so the one command and the successor id are named. */
export function itemReservationRepair(sliceId,reason) {
  if(typeof sliceId==='string'&&reason==='item-delivery-owner-collision')return `slice ${sliceId} was already prepared and holds this reservation; a slice is never admitted twice. If its worker no longer writes (it stopped, or finished without its result landing), the one repair is: node ${SLICE_QUEUE_SCRIPT} cancel ${sliceId} --started --reason "<why>" --class wrong-premise, then prepare it again as ${sliceId}-r2 (${cancelClassTeaching()}; a slice whose result landed as an orchestrator commit carrying "Dispatch: ${sliceId} (goldfish)" and "Commit-Act: orchestrator" is already released)`;
  return typeof sliceId==='string'
    ?`slice ${sliceId} still holds this reservation. A Goldfish with a recorded terminal outcome (its "Dispatch: ${sliceId} (goldfish)" host commit) does not release it: the slice is released only when it is integrated (its result landed as an orchestrator commit carrying "Dispatch: ${sliceId} (goldfish)" and "Commit-Act: orchestrator") or cancelled. If its Goldfish no longer runs: node ${SLICE_QUEUE_SCRIPT} cancel ${sliceId} --started --reason "<why>" ${cancelClassArg()} (${cancelClassTeaching()})`
    :'a reservation that names no slice holds this item; report it to the PO with the refusal';
}

export function reservationFault(reason,sliceId){return Object.assign(nativeManagedFault(reason),{repair:itemReservationRepair(sliceId,reason)});}
