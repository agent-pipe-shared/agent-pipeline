// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { sliceQueueLocation, readSliceQueueSource, writeWorkingQueue, takeHandoverQueue } from "./slice-queue-location.mjs";
import { createHash } from "node:crypto";
import { canonical } from "./po-approval-proof.mjs";
import { parseAcceptedCriticCriterion } from "./critic-accepted-contract.mjs";
import { tmpdir, devNull } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { registerTestCaseCompletion } from "./test-case-completion.mjs";
import { bindNativeCodexStart, findUnclaimedCodexPending, prepareNativeGoldfishHostState,
  readNativeCodexPending, readNativeGoldfishPending } from "./native-goldfish-host-state.mjs";
import { NATIVE_GOLDFISH_HOST_DIRECTIVE, validateItemDeliveryBriefing } from "./native-goldfish-host-return.mjs";
import { resolveGovernedItemQueue, executeGovernedItemDeliveryChecks, inspectGovernedItemDeliveryChecks, prepareGovernedItemQueue, checkpointNativeGoldfishItemDelivery, inspectNativeGoldfishItemDelivery, cancelNativeGoldfishItemDelivery, integrateNativeGoldfishItemDelivery, requalifyNativeGoldfishItemDelivery, amendNativeGoldfishItemWriteScope, observeGovernedItemIntegrationReadiness, readOrchestratorCommitIntegratedSlices, sessionAuthorityRegistryAbsent, createNativeGoldfishAuthorityProducerPort, heldDependencyReason, cancelUnstartedGovernedItemSlice, rollbackGovernedItemQueue } from "./native-goldfish-host-state.mjs";
import { createGovernanceScopeController } from "./governance-scope.mjs";
import { createSessionAuthorityParticipantPorts } from "./session-authority-observers.mjs";
import { prepareApprovedItemCourseFixture, nativeContractFixtureParent, nativeContractFixtureRepositoryRoot } from "./test-item-approved-course-fixture.mjs";
import { assessAgyHostCommit, assessSourceOwnedNativeHostCommit } from "./agy-host-commit-admission.mjs";
import { withSourceOwnedNativeConcurrentCommit, inspectSourceOwnedNativeConcurrentAuthority, retryPublishWhileLockHeld, integrationReadinessRefusal } from "./native-goldfish-host-state.mjs";
import { ADMISSION_DEADLINE_MARGIN_MS, admissionDeadlineActive, assertAdmissionDeadline, clearAdmissionDeadline, setAdmissionDeadline } from "./admission-deadline.mjs";
import { requiresGovernedItemAdmission } from "../hooks/guard-dispatch.mjs";
import { qualifyNativeGoldfishHookDelivery, nativeHookTimeoutMs, nativeHookIntegrationDeadlineMs, NATIVE_HOOK_AFTER_INTEGRATION_RESERVE_MS } from "../hooks/native-goldfish-host.mjs";
import { readyAndLive, SLICE_QUEUE_MAX_BYTES, validateSliceQueue } from "./slice-queue.mjs";
import { runCli, writeQueueAtomic } from "../scripts/slice-queue.mjs";
import { finalizeNativeGoldfishHostReturn } from "./native-goldfish-host-finalizer.mjs";
import { createAgyAuthorityJournalOwner } from "./agy-host-observed-store.mjs";
import { nativeManagedDigest, nativeManagedCurrentOwner } from "./native-managed-authority-support.mjs";
import { enterClaudeHookSessionOwner, leaveClaudeHookSessionOwner, readClaudeHookSessionOwner, CLAUDE_HOOK_SESSION_OWNER_SOURCE } from "./claude-hook-session-owner.mjs";
import { initializeSessionAuthorityRegistry, inspectSessionAuthorityRegistryRead, refreshSourceOwnedDispatchAuthorityMember, withSessionAuthorityBoundary, inspectSourceOwnedSessionAuthorityProducerRecord } from "./session-authority-registry.mjs";
import { inspectSignedDescriptorCustodyRepository } from "./worktree-lifecycle.mjs";
import { createControlledMethodRuntimeFixture } from "./session-requester-bridge.mjs";
import * as hostState from "./native-goldfish-host-state.mjs";

// QG-04 extension (AC-108): the governed queue's working copy lives under the Git common directory and the tracked path is only the handover copy,
// so the cases that read the queue a dispatch wrote (or tamper with it) read and write the working copy through the module. No case is removed or weakened.
const queueFile=root=>sliceQueueLocation({root,planDir:'specs/unit'}).workingPath;

function fixture(run) {
  // Authority-domain inventory refuses writable ancestors such as /tmp.
  const fixtureRoot=nativeContractFixtureParent();
  mkdirSync(fixtureRoot,{recursive:true,mode:0o700});
  const root = mkdtempSync(join(fixtureRoot, "native-goldfish-host-state-"));
  const commonDir = join(root, ".git");
  try {
    mkdirSync(join(root,"evidence"),{mode:0o700});
    assert.equal(spawnSync("git", ["init", "-q", root]).status, 0, "actual Git topology required by the Source authority observer");
    for(const [name,value] of [["user.name","Fixture"],["user.email","fixture@example.invalid"],["commit.gpgsign","false"],["core.hooksPath",devNull]]) assert.equal(spawnSync("git",["-C",root,"config",name,value]).status,0,"isolated fixture Git identity/config");
    assert.equal(spawnSync("git", ["-C", root, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", `core.hooksPath=${devNull}`, "-c", "commit.gpgsign=false", "commit", "--allow-empty", "-q", "-m", "fixture"]).status, 0);
    const commit = "a".repeat(40); const tree = "b".repeat(40);
    const dependencies = {
      git: (_root, args) => args.at(-1) === "HEAD^{commit}" ? commit : tree,
      resolveCommonDir: () => commonDir,
      captureBaseline: ({ root: candidateRoot, candidateCommit, resultPath }) => {
        if (existsSync(join(candidateRoot, "dirty-marker"))) return { ok: false, code: "AGY-HOST-BASELINE-DIRTY" };
        return { ok: true, baseline: { schema: "pipeline.agy-host-commit-baseline.v1",
          root: candidateRoot, candidateCommit, resultPath, untracked: [] } };
      },
    };
    return run({ root, commonDir, dependencies, commit, tree });
  } finally { rmSync(root, { recursive: true, force: true }); }
}

function prompt(binding) { return `Goldfish briefing\n<!-- pipeline-native-goldfish-host-commit:v1\n${JSON.stringify(binding)}\n-->\n${NATIVE_GOLDFISH_HOST_DIRECTIVE}\nReturn contract follows.`; }
function makeBinding({ dispatchId, commit, tree, runner = "claude" }) {
  return { schema: "pipeline.native-goldfish-host-briefing.v1", dispatchId,
    candidateCommit: commit, candidateTree: tree, runner, role: "pipeline-core:goldfish-implementor",
    agentType: "goldfish-implementor", model: "gpt-6-luna", effort: "high",
    rulesetSha: "c".repeat(64), allowedPaths: ["src/change.mjs"],
    criticDecision: { schema: "pipeline.critic-required-decision.v1",
      trigger: { schema: "pipeline.critic-trigger-input.v1", rigorLevel: 1, riskClass: "medium", riskFlag: false,
        diff: { mechanical: false, architecture: true, guardrails: false, security: false } }, appliedRow: "T1" } };
}
function makeCodexWorkerBinding({ dispatchId, commit, tree }) {
  const binding = makeBinding({ dispatchId, commit, tree, runner: "codex" });
  const { agentType: _legacyAgentType, ...withoutNativeAlias } = binding;
  return { ...withoutNativeAlias, schema: "pipeline.native-goldfish-host-briefing.v2", nativeAgentType: "worker" };
}
function toolInput(runner, { root, session, toolUseId, binding, toolName = "Task" }) {
  return runner === "claude"
    ? { cwd: root, session_id: session, tool_name: toolName, tool_use_id: toolUseId,
      tool_input: { subagent_type: "pipeline-core:goldfish-implementor", prompt: prompt(binding), run_in_background: false } }
    : { cwd: root, session_id: session, tool_name: "spawn_agent", tool_use_id: toolUseId,
      tool_input: { agent_type: "goldfish-implementor", message: prompt(binding) } };
}
function itemContinuity() {
  const ref=path=>({path,sha256:"a".repeat(64)});
  return {schema:"pipeline.continuity.v0",featureId:"unit",revision:0,
    runtime:{humanFacingLanguage:"en",activeDuty:"Coordinator",sessionCleanup:null},
    authority:{prd:ref("specs/unit/prd.md"),spec:ref("specs/unit/spec.md"),result:ref("specs/unit/result.md")},
    queueHead:{packageId:"unit-package",actionId:"item-admission",nextAction:"dispatch",productRetryCount:0,environmentRerouteCount:0,dispatch:null},
    blocker:null,acknowledgedFinal:null,resume:{mode:"immediate",sourceRevision:0,reasonCode:"active-turn"},recovery:null,decisionTxn:null,closeTransition:null,
    capacity:{concurrencyLimit:3,reservedCriticSlots:1,reservedRecoverySlots:1,fallbackPolicy:"defer"}};
}

function d177Item(runtime, root, original, id, path, locator, extra = {}) {
  const itemDelivery = { schema: "pipeline.item-delivery-briefing.v1", sliceId: id, itemId: id, criterionLocator: locator, checks: [{ id: "original-criterion", path: `src/${path}.test.mjs`, dependencies: [`src/${path}.mjs`, `src/${path}.test.mjs`] }] };
  const binding = { ...makeBinding({ dispatchId: id, commit: original.candidate.commit, tree: original.candidate.tree }), allowedPaths: [`src/${path}.mjs`], schema: "pipeline.native-goldfish-host-briefing.v3", model: "sonnet", effort: "medium", itemDelivery };
  const input = toolInput("claude", { root, session: `session-${id}`, toolUseId: `tool-${id}`, binding });
  input.tool_input.prompt = input.tool_input.prompt.replace("host-commit:v1", "host-commit:v3") + `\nSlice: ${id}\nWrite scope: src/${path}.mjs\n`;
  const prepared = runtime.run(() => prepareNativeGoldfishHostState({ root, runner: "claude", input, ...extra }));
  return { binding, input, prepared, path };
}
// Two admitted original items (LEFT, RIGHT) in an enrolled fixture, the NGHS17 shape. prepareBoth=false returns before preparing.
function d177Setup(root, prepareBoth = true) {
  const controller = createGovernanceScopeController({ hostStateRoot: join(root, "fixture-host") }), plan = controller.planDecision({ rootDir: root, decision: "enroll", by: "fixture explicit original course" });
  assert.equal(controller.applyDecision(plan, { activate: true, planSha256: plan.planSha256 }).state, "active");
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "src/second.mjs"), "export const value='expected';\n");
  writeFileSync(join(root, "src/second.test.mjs"), "import test from 'node:test';import assert from 'node:assert/strict';import {value} from './second.mjs';test('second original criterion',()=>assert.equal(value,'expected'));\n");
  const original = prepareApprovedItemCourseFixture({ root, additionalCriteria: [{ id: "AC-2", text: "The independent second dependency returns expected bytes." }] }), repository = inspectSignedDescriptorCustodyRepository(root);
  const runtime = createControlledMethodRuntimeFixture({ repository, fixtureRoot: join(repository.commonDir, "agent-pipeline/controlled-method-fixtures/parallel-original"), sessionId: "parallel-original-owner" });
  initializeSessionAuthorityRegistry({ repository }, createSessionAuthorityParticipantPorts({ repository }));
  const items = {};
  if (prepareBoth) for (const [id, path, locator] of [["LEFT", "change", original.criterionLocator], ["RIGHT", "second", original.criterionLocators["AC-2"]]]) {
    items[id] = d177Item(runtime, root, original, id, path, locator); assert.equal(items[id].prepared.ok, true, JSON.stringify(items[id].prepared));
  }
  return { original, repository, runtime, items };
}

const cases = [
  { id: "AC-264-colliding-check-path-in-repair", name: "AC-264 integrationReadinessRefusal includes the colliding checkPath in repair diagnostics", run: () => {
    const checkerWithPath = integrationReadinessRefusal({
      status: "refused",
      code: "SDC-AUTHORITY-UNAVAILABLE",
      reason: "item-check-source-not-candidate",
      checkPath: "plugins/pipeline-core/lib/foo.test.mjs",
    });
    assert.equal(checkerWithPath.code, "NGHS-ITEM-INTEGRATION-CHECKER-CHANGED");
    assert.match(checkerWithPath.repair, /Colliding check path: plugins\/pipeline-core\/lib\/foo\.test\.mjs\./u);
    const checkPathFault = integrationReadinessRefusal({
      status: "refused",
      code: "SDC-AUTHORITY-UNAVAILABLE",
      reason: "item-check-path",
      checkPath: "plugins/pipeline-core/lib/bar.test.mjs",
    });
    assert.equal(checkPathFault.code, "NGHS-ITEM-INTEGRATION-DEPENDENCY-HELD");
    assert.match(checkPathFault.repair, /Colliding check path: plugins\/pipeline-core\/lib\/bar\.test\.mjs\./u);
  } },
  { id: "C27-readiness-lock-is-not-a-held-dependency", name: "C27 a registry lock met by the readiness read is not reported as a held dependency", run: () => {
    const lock = integrationReadinessRefusal({ status: "refused", code: "SDC-LOCK-HELD", reason: "registry-lock-held" });
    assert.equal(lock.code, "NGHS-ITEM-INTEGRATION-LOCK-HELD");
    assert.match(lock.repair, /Send this dispatch again, alone/u);
    assert.doesNotMatch(lock.repair, /move-aside/u);
    const unreadable = integrationReadinessRefusal({ status: "refused", code: "SAR-READ", reason: "unreadable" });
    assert.equal(unreadable.code, "NGHS-ITEM-INTEGRATION-DEPENDENCY-HELD");
    assert.match(unreadable.repair, /move-aside/u);
    // C29 K-37 follow-up: a dependency's check source changed in the working tree is no registry fault.
    const checker = integrationReadinessRefusal({ status: "refused", code: "SDC-AUTHORITY-UNAVAILABLE", reason: "item-check-source-not-candidate" });
    assert.equal(checker.code, "NGHS-ITEM-INTEGRATION-CHECKER-CHANGED");
    assert.match(checker.repair, /git status/u);
    assert.doesNotMatch(checker.repair, /move-aside|heal/u);
  } },
  { id: "C73-G2-a-cx2-sandbox-blind-state-is-named", name: "C73 G2 (CX2) host state a sandboxed process cannot read is named as unreadable, with the escalated rerun, instead of a wrong module state or a lock that is not held", run: async () => {
    const blind = integrationReadinessRefusal({ status: "refused", code: "SDC-AUTHORITY-UNAVAILABLE", reason: "EPERM: operation not permitted, open '.git/agent-pipeline/session-authority/registry.lock'" });
    assert.equal(blind.code, "NGHS-ITEM-INTEGRATION-SANDBOX-BLIND");
    assert.match(blind.reason, /could not read the host integration state from this sandbox/u);
    assert.doesNotMatch(blind.reason, /dependency held|no accepted result|not runnable/u, "no module state is claimed");
    assert.match(blind.repair, /rerun the identical command outside the workspace sandbox \(escalated\)/u);
    assert.doesNotMatch(blind.repair, /move-aside|heal/u, "an unreadable view is no registry fault to repair");
    const lock = integrationReadinessRefusal({ status: "refused", code: "SDC-LOCK-HELD", reason: "registry-lock-held" });
    assert.equal(lock.code, "NGHS-ITEM-INTEGRATION-LOCK-HELD", "the code consumers key on stays");
    assert.match(lock.repair, /session-authority-repair\.mjs inspect --root <root>[^.]*shows the lock absent, the lock is not held[^.]*sandbox[^.]*escalated/u);
    assert.match(lock.repair, /Send this dispatch again, alone/u);
    const plain = integrationReadinessRefusal({ status: "refused", code: "SAR-READ", reason: "unreadable" });
    assert.doesNotMatch(`${plain.reason} ${plain.repair}`, /sandbox/u, "an ordinary unreadable registry keeps its own route");
    // The slice-queue CLI prints the same cause: sandbox-blind keeps its own code, a lock refusal keeps its code and gains the repair, anything else keeps the generic line.
    const { integrationReadinessCliRefusal } = await import("./native-goldfish-host-state.mjs");
    const cliBlind = integrationReadinessCliRefusal({ status: "refused", code: "SQ-ITEM-INTEGRATION-READBACK-UNAVAILABLE", reason: "EACCES: permission denied, scandir '.git/agent-pipeline'" });
    assert.equal(cliBlind.code, "NGHS-ITEM-INTEGRATION-SANDBOX-BLIND");
    assert.match(cliBlind.repair, /outside the workspace sandbox \(escalated\)/u);
    const cliLock = integrationReadinessCliRefusal({ status: "refused", code: "SDC-LOCK-HELD", reason: "registry-lock-held" });
    assert.equal(cliLock.code, "SDC-LOCK-HELD");
    assert.match(cliLock.repair, /shows the lock absent, the lock is not held/u);
    assert.equal(integrationReadinessCliRefusal({ status: "refused", code: "SAR-READ", reason: "unreadable" }), null);
  } },
  { id: "C73-G2-b-b16-requalify-is-named", name: "C73 G2 (B16) the main-integration refusal names the requalify verb beside the report verb", run: async () => {
    const { targetedEvidenceRequiredFault } = await import("./native-goldfish-host-state.mjs");
    const { repair } = targetedEvidenceRequiredFault();
    assert.match(repair, /slice-queue\.mjs requalify <slice id> --queue <queue path>/u);
    assert.match(repair, /slice-queue\.mjs report/u);
    assert.match(repair, /authority-check/u);
  } },
  { id: "D177-a-memo-per-admission", name: "D177 the admission memo computes once per key and boundary and does not leak across boundaries", run: async () => {
    const { memoPerAdmission } = await import("./native-goldfish-host-state.mjs");
    const first = {}, second = {}; let calls = 0;
    const compute = () => { calls += 1; return { calls }; };
    assert.equal(memoPerAdmission(first, "k1", compute), memoPerAdmission(first, "k1", compute));
    assert.equal(calls, 1, "same boundary and key: one computation");
    memoPerAdmission(first, "k2", compute); // a changed queue sha or candidate commit changes the key
    assert.equal(calls, 2, "changed key: fresh computation");
    memoPerAdmission(second, "k1", compute); // a later admission has its own boundary object
    assert.equal(calls, 3, "another boundary: no leak");
    memoPerAdmission(null, "k1", compute); memoPerAdmission(null, "k1", compute);
    assert.equal(calls, 5, "no boundary object: never memoised");
  } },
  { id: "D177-b-member-records-once-per-admission", name: "D182 the member records of one admission are inspected once per member set and boundary, and a changed member set or another boundary reads again", run: async () => {
    const { inspectNativeMemberRecords } = await import("./native-goldfish-host-state.mjs");
    const boundary = {}, other = {}, port = { name: "port" };
    const producerOf = (refs) => ({ record: { members: refs.map((memberRef) => ({ memberRef })) } });
    let reads = 0;
    const inspect = ({ producerPort, memberRefs }) => { reads += 1; assert.equal(producerPort, port); return memberRefs.map((memberRef) => ({ record: { phase: "released", bindingSha256: `h-${memberRef}` } })); };
    const refs = ["m1", "m2", "m3"];
    const first = inspectNativeMemberRecords({ boundary, port, producer: producerOf(refs), inspectMany: inspect });
    assert.equal(reads, 1, "all members come from one registry read");
    const second = inspectNativeMemberRecords({ boundary, port, producer: producerOf(refs), inspectMany: inspect });
    assert.equal(reads, 1, "the integrated-slice computation, the released-reservation read and the concurrent plan share one pass");
    assert.equal(second, first);
    assert.deepEqual(second.map((member) => member.record.bindingSha256), ["h-m1", "h-m2", "h-m3"], "order and content follow the producer record");
    inspectNativeMemberRecords({ boundary, port, producer: producerOf([...refs, "m4"]), inspectMany: inspect });
    assert.equal(reads, 2, "a changed member set is never served from the memo");
    inspectNativeMemberRecords({ boundary: other, port, producer: producerOf(refs), inspectMany: inspect });
    assert.equal(reads, 3, "a later admission has its own boundary and reads again");
    inspectNativeMemberRecords({ boundary: null, port, producer: producerOf(refs), inspectMany: inspect }); inspectNativeMemberRecords({ boundary: null, port, producer: producerOf(refs), inspectMany: inspect });
    assert.equal(reads, 5, "no boundary object: never memoised");
  } },
  { id: "D177-c-batch-member-records-equal-single", name: "D182 the batch member inspection returns exactly the rows of the single inspection in the order asked, from one read, and refuses a ref that is not current", run: async () => { const registry = await import("./session-authority-registry.mjs"); return fixture(({ root }) => {
    const { runtime } = d177Setup(root), repo = inspectSignedDescriptorCustodyRepository(root), port = createNativeGoldfishAuthorityProducerPort({ repository: repo });
    runtime.run(() => withSessionAuthorityBoundary({ repository: repo }, (boundary) => {
      const producer = inspectSourceOwnedSessionAuthorityProducerRecord({ boundary, producerPort: port });
      const refs = producer.record.members.map((row) => row.memberRef);
      assert.ok(refs.length >= 2, "the fixture dispatched two items");
      const single = refs.map((memberRef) => registry.inspectSourceOwnedSessionAuthorityMemberRecord({ boundary, producerPort: port, memberRef }));
      assert.deepEqual(registry.inspectSourceOwnedSessionAuthorityMemberRecords({ boundary, producerPort: port, memberRefs: refs }), single);
      assert.deepEqual(registry.inspectSourceOwnedSessionAuthorityMemberRecords({ boundary, producerPort: port, memberRefs: [...refs].reverse() }), [...single].reverse(), "the order asked is the order returned");
      assert.deepEqual(registry.inspectSourceOwnedSessionAuthorityMemberRecords({ boundary, producerPort: port, memberRefs: [] }), []);
      assert.throws(() => registry.inspectSourceOwnedSessionAuthorityMemberRecords({ boundary, producerPort: port, memberRefs: [{ ...refs[0], sha256: "f".repeat(64) }] }), (error) => error.code === "SDC-AUTHORITY-CAS");
      assert.throws(() => registry.inspectSourceOwnedSessionAuthorityMemberRecords({ boundary, producerPort: port, memberRefs: "not-an-array" }), (error) => error.code === "SDC-AUTHORITY-CAS");
    }));
  }); } },
  { id: "D177-differential-settled", name: "D177 the skip and the memo leave the integrated, released and settled results identical to the unfiltered computation, and a memo hit reads no repository", run: async () => { const mod = await import("./native-goldfish-host-state.mjs"); return fixture(({ root }) => {
    assert.equal(typeof mod.readNativeIntegratedSlices, "function", "the unfiltered reader is reachable for the differential");
    assert.equal(typeof mod.settledItemSlices, "function");
    const { original, repository, runtime, items } = d177Setup(root);
    const returned = (id) => { const item = items[id]; return { ...item.input, hook_event_name: "PostToolUse", tool_response: { status: "completed", resolvedModel: item.binding.model, content: [{ type: "text", text: JSON.stringify({ schema: "pipeline.native-goldfish-host-return.v1", dispatchId: id, candidateCommit: item.binding.candidateCommit, outcome: "succeeded", report: "D177 fixture return.", changedPaths: [`src/${item.path}.mjs`] }) }] } }; };
    writeFileSync(join(root, "src/change.mjs"), "export const value='expected'; // D177 LEFT\n");
    const finalized = runtime.run(() => finalizeNativeGoldfishHostReturn({ root, runner: "claude", input: returned("LEFT") }));
    assert.equal(finalized.status, "authored-commit-recorded", JSON.stringify(finalized));
    assert.equal(runtime.run(() => integrateNativeGoldfishItemDelivery({ root, pendingSha256: items.LEFT.prepared.sha256 })).status, "integrated");
    const repo = inspectSignedDescriptorCustodyRepository(root), governed = resolveGovernedItemQueue({ root });
    // integrated LEFT, open RIGHT; a second view marks RIGHT cancelled (a new queue sha256, so a fresh computation)
    const views = [governed, { ...governed, sha256: "c".repeat(64), normalized: { ...governed.normalized, slices: governed.normalized.slices.map((row) => row.id === "RIGHT" ? { ...row, state: "cancelled" } : row) } }];
    for (const view of views) {
      const got = runtime.run(() => withSessionAuthorityBoundary({ repository: repo }, (boundary) => {
        const unfiltered = mod.readNativeIntegratedSlices({ governed: view, repository: repo, boundary });
        const commit = readOrchestratorCommitIntegratedSlices({ root: repo.primaryRoot, candidateCommit: repo.candidate.commit, slices: view.normalized.slices });
        const oldSettled = mod.settledItemSlices([...unfiltered.integrated, ...commit], view);
        const fresh = mod.readSettledItemSliceIds({ repository: repo, boundary, governed: view });
        const skipped = mod.readNativeIntegratedSlices({ governed: view, repository: repo, boundary, skipCancelled: true });
        const only = mod.readNativeIntegratedSlices({ governed: view, repository: repo, boundary, only: new Set(["LEFT"]) });
        let reads = 0;
        const counted = new Proxy(repo, { get(target, key) { if (key === "primaryRoot") reads += 1; return target[key]; } });
        mod.readSettledItemSliceIds({ repository: counted, boundary, governed: view });
        return { unfiltered, oldSettled: [...oldSettled].sort(), fresh: [...fresh].sort(), skipped, only, reads };
      }));
      assert.deepEqual(got.fresh, got.oldSettled, "settled set identical to the unfiltered computation");
      assert.ok(got.unfiltered.integrated.includes("LEFT"), "the fixture has an integrated row");
      assert.deepEqual([...got.skipped.releasedPendingHashes].sort(), [...got.unfiltered.releasedPendingHashes].sort(), "releasedPendingHashes complete in every shape");
      assert.deepEqual(got.only.integrated, got.unfiltered.integrated.filter((id) => id === "LEFT"), "only: the dependency ids that were asked for");
      assert.equal(got.reads, 0, "a memo hit performs no repository-root read (no per-row git proof)");
    }
  }); } },
  { id: "D177-registry-lock-vanished-between-listing-and-stat", name: "a registry.lock that disappears between the closure walk's listing and its stat is skipped (nobody holds it any more); any other vanished entry, and any other error, stays a fault", run: async () => {
    const reg = await import("./session-authority-registry.mjs");
    const commonDir = mkdtempSync(join(nativeContractFixtureParent(), "lock-vanish-"));
    try {
      const repo = { commonDir };
      const lock = "agent-pipeline/session-authority/registry.lock", catalogue = "agent-pipeline/session-authority/catalogue.json";
      const failWith = (code) => () => { throw Object.assign(new Error(code), { code }); };
      assert.equal(reg.statListedRegistryEntry(repo, lock, failWith("ENOENT")), null, "a vanished lock is skipped");
      assert.throws(() => reg.statListedRegistryEntry(repo, catalogue, failWith("ENOENT")), (error) => error.code === "ENOENT", "any other vanished entry is a fault");
      assert.throws(() => reg.statListedRegistryEntry(repo, lock, failWith("EACCES")), (error) => error.code === "EACCES", "another error on the lock is a fault");
      mkdirSync(join(commonDir, "agent-pipeline/session-authority"), { recursive: true });
      writeFileSync(join(commonDir, lock), "x");
      assert.equal(reg.statListedRegistryEntry(repo, lock).isFile(), true, "an existing lock is statted as before");
    } finally { rmSync(commonDir, { recursive: true, force: true }); }
  } },
  { id: "D177-rollback-runs-under-its-own-later-deadline", name: "D177 the preparation stops earlier than the hook budget and the queue rollback of a refused admission runs under the full budget as a second deadline that is cleared afterwards; a rollback that overruns is counted as a retained row and named in the refusal", run: async () => {
    const mod = await import("./native-goldfish-host-state.mjs");
    const dl = await import("./admission-deadline.mjs");
    const windows = mod.admissionDeadlineWindows({ startMs: 1000, budgetMs: 300000 });
    assert.deepEqual(windows, { preparation: { startMs: 1000, budgetMs: 250000 }, rollback: { startMs: 1000, budgetMs: 300000 } });
    assert.deepEqual(mod.admissionDeadlineWindows({ startMs: 1000, budgetMs: 60000 }).preparation, { startMs: 1000, budgetMs: 60000 }, "a small budget keeps no reserve");
    assert.equal(dl.admissionDeadlineActive(), false);
    // The rollback runs with a deadline set (the second, later window), one call per row newest first, and clears it afterwards.
    const seen = [];
    const retained = mod.restoreWrittenQueueRows(["first", "second"], { rollback: { startMs: Date.now(), budgetMs: 300000 } }, (row) => { seen.push([row, dl.admissionDeadlineActive()]); return { status: "restored" }; });
    assert.deepEqual(seen, [["second", true], ["first", true]]);
    assert.equal(retained, 0);
    assert.equal(dl.admissionDeadlineActive(), false, "cleared after the rollback");
    // A rollback that runs out of its window is counted, and the next row is still tried.
    const slow = mod.restoreWrittenQueueRows(["a", "b"], { rollback: { startMs: Date.now(), budgetMs: 300000 } }, (row) => (row === "b" ? { status: "refused", code: "GUARD-DISPATCH-SLOW" } : { status: "restored" }));
    assert.equal(slow, 1);
    assert.equal(dl.admissionDeadlineActive(), false);
    // No window (an injected clock) sets nothing; no rows do nothing.
    const none = mod.restoreWrittenQueueRows(["x"], null, () => { assert.equal(dl.admissionDeadlineActive(), false); return { status: "restored" }; });
    assert.equal(none, 0);
    assert.equal(mod.restoreWrittenQueueRows([], { rollback: { startMs: Date.now(), budgetMs: 300000 } }, () => assert.fail("no row, no call")), 0);
    // An expired rollback window really stops a native observation, so the retained row is what the refusal reports.
    dl.setAdmissionDeadline({ startMs: Date.now() - 400000, budgetMs: 300000 });
    assert.throws(() => dl.assertAdmissionDeadline(), (error) => error.code === "GUARD-DISPATCH-SLOW");
    dl.clearAdmissionDeadline();
  } },
  { id: "D177-slow-phase-releases-lock", name: "D177 a stubbed clock past the budget yields GUARD-DISPATCH-SLOW naming the phase, one stderr-style line per phase, and the registry lock is free afterwards", run: () => fixture(({ root }) => {
    const { original, repository, runtime, items } = d177Setup(root, false);
    const lines = []; let calls = 0;
    const admissionDeadline = { startMs: 0, budgetMs: 100000, now: () => (calls++ < 1 ? 0 : 200000), write: (line) => lines.push(line) };
    const item = d177Item(runtime, root, original, "LEFT", "change", original.criterionLocator, { admissionDeadline });
    assert.equal(item.prepared.ok, false);
    assert.equal(item.prepared.code, "GUARD-DISPATCH-SLOW");
    // The first mark of the whole preparation is read at clock 0, the next one is already past the budget; which mark names the overrun
    // is not the point (marks cover the queue, git and baseline reads before the registry publish too), that a phase is named is.
    assert.match(String(item.prepared.reason), /^GUARD-DISPATCH-SLOW: admission phase [a-z-]+ reached 200\.0s, over the 100\.0s budget$/u);
    assert.ok(lines.length >= 1 && lines.every((line) => /^guard-dispatch: phase [a-z-]+ at \d+(\.\d+)?s\n?$/u.test(line)), JSON.stringify(lines));
    const repo = inspectSignedDescriptorCustodyRepository(root);
    assert.equal(runtime.run(() => withSessionAuthorityBoundary({ repository: repo }, () => "free")), "free", "the throw released the registry lock");
    // The process-wide deadline (real clock): an admission that is already past its budget refuses inside the registry reads, with the same
    // typed code, the lock released and the deadline cleared; a fresh budget admits as before. Win32 or not, the loops are the same.
    const stale = [];
    const slow = d177Item(runtime, root, original, "RIGHT", "second", original.criterionLocators["AC-2"], { admissionDeadline: { startMs: Date.now() - 400000, budgetMs: 300000, write: (line) => stale.push(line) } });
    assert.equal(slow.prepared.ok, false, JSON.stringify(slow.prepared));
    assert.equal(slow.prepared.code, "GUARD-DISPATCH-SLOW");
    assert.match(String(slow.prepared.reason), /GUARD-DISPATCH-SLOW: (admission phase [a-z-]+ reached|the admission was still reading the session-authority registry after)/u, "a phase checkpoint or the registry read loop names the budget");
    assert.equal(admissionDeadlineActive(), false, "the deadline is cleared after the refusal");
    // The registry reads on their own (what a phase checkpoint cannot see: the long reads before the first checkpoint): a stale deadline makes
    // the boundary refuse inside its reads with the repair text, and the finally still releases the lock.
    setAdmissionDeadline({ startMs: Date.now() - 400000, budgetMs: 300000 });
    try {
      // inspectSessionAuthorityRegistryRead reports a refusal as a value, so the typed code and reason are read from that result.
      const read = runtime.run(() => withSessionAuthorityBoundary({ repository: repo }, () => inspectSessionAuthorityRegistryRead({ repository: repo })));
      assert.equal(read.status, "refused", JSON.stringify(read));
      assert.equal(read.code, "GUARD-DISPATCH-SLOW");
      assert.match(String(read.reason), /still reading the session-authority registry after/u);
    } finally { clearAdmissionDeadline(); }
    assert.equal(runtime.run(() => withSessionAuthorityBoundary({ repository: repo }, () => "free")), "free", "the deadline refusal released the registry lock");
    const fresh = d177Item(runtime, root, original, "RIGHT", "second", original.criterionLocators["AC-2"], { admissionDeadline: { startMs: Date.now(), budgetMs: 300000, write: () => {} } });
    assert.equal(fresh.prepared.ok, true, JSON.stringify(fresh.prepared));
    assert.equal(admissionDeadlineActive(), false, "the deadline is cleared after the admission");
    // The module on its own: nothing set means no check; a set deadline throws only after its time; the margin is kept free.
    setAdmissionDeadline({ startMs: 1000, budgetMs: 10000 });
    assertAdmissionDeadline(5000);
    assert.throws(() => assertAdmissionDeadline(1000 + 10000 - ADMISSION_DEADLINE_MARGIN_MS + 1), (error) => error.code === "GUARD-DISPATCH-SLOW" && typeof error.repair === "string");
    clearAdmissionDeadline();
    assertAdmissionDeadline(10 ** 12);
    assert.equal(setAdmissionDeadline({ startMs: Number.NaN, budgetMs: 1 }), false);
    assert.equal(admissionDeadlineActive(), false);
  }) },
  { id: "D177-source-digest-read-once-per-identity", name: "D177 an installed source file is read once per file identity: a second call and a second producer sharing the file read nothing, a changed size or time reads again, and a file that is not a regular file is refused", run: async () => {
    const reg = await import("./session-authority-registry.mjs");
    const dir = mkdtempSync(join(nativeContractFixtureParent(), "source-digest-"));
    try {
      const file = join(dir, "a.mjs");
      writeFileSync(file, "export const a=1;\n");
      let reads = 0;
      const read = (path) => { reads += 1; return readFileSync(path); };
      const first = reg.installedSourceSha256(file, "one", { read });
      assert.equal(reads, 1, "the first call reads the file");
      assert.equal(reg.installedSourceSha256(file, "one", { read }), first, "the same digest");
      assert.equal(reg.installedSourceSha256(file, "two", { read }), first, "another producer sharing the file gets the same digest");
      assert.equal(reads, 1, "an unchanged file identity is not read again");
      writeFileSync(file, "export const a=22;\n");
      const changed = reg.installedSourceSha256(file, "one", { read });
      assert.equal(reads, 2, "a changed file is read again");
      assert.notEqual(changed, first, "and its digest follows its bytes");
      assert.throws(() => reg.installedSourceSha256(dir, "one", { read }), (error) => error.code === "SDC-AUTHORITY-UNAVAILABLE" && /one:source-file/.test(error.reason ?? error.message), "a directory is not a source file");
      assert.equal(reads, 2, "a refused path reads nothing");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  } },
  { id: "D177-stop-pending-read-waits-for-a-held-registry-lock", name: "a stop's read of its pending state waits for a registry lock a sibling hook still holds (bounded) instead of reporting the state missing; a lock still held after the budget is reported with its reason, and any other fault is not retried", run: async () => {
    const mod = await import("./native-goldfish-host-state.mjs");
    const value = { schema: mod.NATIVE_GOLDFISH_HOST_STATE_SCHEMA, runner: "claude", sessionId: "s1", toolUseId: "t1", binding: { candidateCommit: "a".repeat(40) } };
    const held = () => Object.assign(new Error("registry-lock-held"), { code: "SDC-LOCK-HELD", reason: "registry-lock-held" });
    const clock = (start = 0) => { let at = start; return { sleep: (ms) => { at += ms; }, now: () => at }; };
    const input = { commonDir: "unused", runner: "claude", sessionId: "s1", correlationId: "t1" };
    // The lock is held for the first two reads and free for the third.
    let calls = 0;
    const waited = mod.readNativeGoldfishPending({ ...input, read: () => { calls += 1; if (calls < 3) throw held(); return { value, sha256: "b".repeat(64) }; }, lockWait: clock() });
    assert.equal(waited.ok, true, JSON.stringify(waited));assert.equal(calls, 3, "two held reads were waited for");
    // A lock that stays held past the budget is reported exactly as before (the code the stop-failure record names), not hidden.
    calls = 0;
    const stuck = mod.readNativeGoldfishPending({ ...input, read: () => { calls += 1; throw held(); }, lockWait: clock() });
    assert.equal(stuck.ok, false);assert.equal(stuck.code, "NGHS-PENDING-MISSING");assert.equal(stuck.reason, "registry-lock-held");
    assert.ok(calls > 3, "the read was retried until the budget ended");
    // Any other fault is not waited for.
    calls = 0;
    const absent = mod.readNativeGoldfishPending({ ...input, read: () => { calls += 1; throw Object.assign(new Error("gone"), { code: "ENOENT" }); }, lockWait: clock() });
    assert.equal(absent.code, "NGHS-PENDING-MISSING");assert.equal(calls, 1, "a missing file is not retried");
    assert.ok(mod.NATIVE_GOLDFISH_STOP_LOCK_WAIT_MS >= 60_000 && mod.NATIVE_GOLDFISH_STOP_LOCK_WAIT_MS < 300_000, "the wait fits inside the 300 s stop hook");
    // C75 M1 (R-17, greenfield 070_15: three Codex stops side by side, one NGHS-CODEX-PENDING-MISSING): the Codex stop's read is the same read as the Claude stop's, so a registry
    // lock a sibling stop holds is waited for (bounded) instead of ending the stop as "pending missing"; a lock still held after the budget keeps the one code and names the lock.
    const codexInput = { hook_event_name: "SubagentStop", session_id: "s1", agent_id: "a1" };
    const association = { schema: "pipeline.native-goldfish-host-agent-binding.v1", runner: "codex", sessionId: "s1", agentId: "a1", pendingFile: "pending-codex-x.json", pendingSha256: "c".repeat(64), agentType: "goldfish-implementor", createdAtMs: 1 };
    const codexValue = { schema: mod.NATIVE_GOLDFISH_HOST_STATE_SCHEMA, runner: "codex", sessionId: "s1", toolUseId: "t1", agentId: null, binding: { agentType: "goldfish-implementor", candidateCommit: "a".repeat(40) } };
    const codexRead = (failures) => (_dir, name) => { calls += 1; if (calls <= failures) throw held(); return name.startsWith("agent-") ? { value: association, sha256: "d".repeat(64) } : { value: codexValue, sha256: "c".repeat(64) }; };
    calls = 0;
    const codexWaited = mod.readNativeCodexPending({ commonDir: "unused", input: codexInput, read: codexRead(2), lockWait: clock() });
    assert.equal(codexWaited.ok, true, JSON.stringify(codexWaited));
    assert.equal(codexWaited.state.agentId, "a1");
    calls = 0;
    const codexStuck = mod.readNativeCodexPending({ commonDir: "unused", input: codexInput, read: codexRead(Infinity), lockWait: clock() });
    assert.equal(codexStuck.code, "NGHS-CODEX-PENDING-MISSING");
    assert.match(codexStuck.reason, /SDC-LOCK-HELD|registry-lock-held/u, "the reason still names the lock");
    assert.ok(calls > 3, "the Codex read was retried until the budget ended");
    calls = 0;
    const codexAbsent = mod.readNativeCodexPending({ commonDir: "unused", input: codexInput, lockWait: clock(), read: () => { calls += 1; throw Object.assign(new Error("gone"), { code: "ENOENT" }); } });
    assert.equal(codexAbsent.code, "NGHS-CODEX-PENDING-MISSING");assert.equal(calls, 1, "a missing association is not waited for as a lock");
  } },
  { id: "D177-trace-progress-native-observation-sites", name: "D177 with the authority trace on, every native observation appends a mark with its operation, duration and the nearest callers outside the native modules (file:line only); without a writer nothing is computed", run: async () => {
    const backend = await import("./windows-owned-authority-backend.mjs");
    const writerKey = Symbol.for("pipeline.authority-trace-progress");
    const prior = globalThis[writerKey];
    try {
      const marks = [];
      delete globalThis[writerKey];
      backend.recordNativeAuthoritySpawn("read", 7, true);
      assert.deepEqual(marks, [], "no writer, no mark");
      globalThis[writerKey] = (phase) => marks.push(phase);
      backend.recordNativeAuthoritySpawn("read-source", 520, true);
      assert.equal(marks.length, 1);
      assert.match(marks[0], /^native:read-source:520ms:native-goldfish-host-state\.test\.mjs:\d+/u, marks[0]);
      assert.equal(/[\\/]|file:/u.test(marks[0]), false, "a file name and a line, never a path");
      // A throwing writer never changes the observation it describes.
      globalThis[writerKey] = () => { throw new Error("writer down"); };
      assert.doesNotThrow(() => backend.recordNativeAuthoritySpawn("inspect", 3, true));
    } finally {
      if (prior === undefined) delete globalThis[writerKey]; else globalThis[writerKey] = prior;
    }
  } },
  { id: "D177-trace-progress-survives-a-killed-hook", name: "D177 with the authority trace on, every admission phase mark reaches the trace file at once, so a hook the host ends leaves its phases; without the trace nothing is written", run: () => {
    const dir = mkdtempSync(join(nativeContractFixtureParent(), "admission-progress-"));
    try {
      const trace = join(dir, "trace.jsonl");
      const script = `const {installHookAuthorityTrace}=await import(${JSON.stringify(new URL("./authority-trace-hook.mjs", import.meta.url).href)});`
        + `const {admissionProgress}=await import(${JSON.stringify(new URL("./admission-progress.mjs", import.meta.url).href)});`
        + `await installHookAuthorityTrace({hook:"guard-dispatch.mjs"});admissionProgress("hook-entry");admissionProgress("lock-wait");process.kill(process.pid,"SIGKILL");`;
      const env = { ...process.env, PIPELINE_AUTHORITY_TRACE: "1", PIPELINE_AUTHORITY_TRACE_FILE: trace };
      const killed = spawnSync(process.execPath, ["--input-type=module", "-e", script], { env, encoding: "utf8" });
      assert.notEqual(killed.status, 0, "the child ends by a signal, like a hook the host ends");
      const rows = readFileSync(trace, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
      assert.deepEqual(rows.map((row) => [row.schema, row.hook, row.phase]), [
        ["pipeline.hook-authority-progress.v1", "guard-dispatch.mjs", "hook-entry"],
        ["pipeline.hook-authority-progress.v1", "guard-dispatch.mjs", "lock-wait"],
      ], "the phases reached before the kill are in the file and no exit trace line was written");
      assert.ok(rows.every((row) => Number.isFinite(row.atMs) && Number.isFinite(row.processMs) && Number.isInteger(row.nativeObservations.count)), JSON.stringify(rows));
      // Off by default: no trace variable, no file, no output.
      const quiet = join(dir, "quiet.jsonl");
      const off = spawnSync(process.execPath, ["--input-type=module", "-e", `const {admissionProgress}=await import(${JSON.stringify(new URL("./admission-progress.mjs", import.meta.url).href)});admissionProgress("hook-entry");`],
        { env: { ...process.env, PIPELINE_AUTHORITY_TRACE: "", PIPELINE_AUTHORITY_TRACE_FILE: quiet }, encoding: "utf8" });
      assert.equal(off.status, 0);
      assert.equal(existsSync(quiet), false);
      assert.equal(off.stdout + off.stderr, "");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  } },
  { id: "NGHS01", name: "unmarked native dispatch stays untouched", run: () => fixture(({ root, commit, tree }) => {
    const input = toolInput("claude", { root, session: "session-1", toolUseId: "tool-1", binding: makeBinding({ dispatchId: "TASK-1", commit, tree }) });
    input.tool_input.prompt = "ordinary Goldfish briefing";
    assert.equal(prepareNativeGoldfishHostState({ root, runner: "claude", input }).code, "NGHS-NOT-APPLICABLE");
  }) },
  { id: "NGHS02", name: "clean Claude preflight binds exact session and tool-use identity", run: () => fixture(({ root, commit, tree, dependencies }) => {
    const binding = makeBinding({ dispatchId: "TASK-CLAUDE-1", commit, tree });
    const input = toolInput("claude", { root, session: "session-claude", toolUseId: "tool-claude-1", binding });
    const prepared = prepareNativeGoldfishHostState({ root, runner: "claude", input }, dependencies);
    assert.equal(prepared.ok, true, prepared.code);
    const readback = readNativeGoldfishPending({ commonDir: join(root, ".git"), runner: "claude",
      sessionId: "session-claude", correlationId: "tool-claude-1" });
    assert.equal(readback.ok, true, readback.code);
    assert.equal(readback.state.binding.dispatchId, binding.dispatchId);
    assert.equal(readback.state.baseline.candidateCommit, commit);
    const agentBinding = makeBinding({ dispatchId: "TASK-CLAUDE-AGENT-1", commit, tree });
    const agentInput = toolInput("claude", { root, session: "session-agent", toolUseId: "tool-agent-1",
      binding: agentBinding, toolName: "Agent" });
    assert.equal(prepareNativeGoldfishHostState({ root, runner: "claude", input: agentInput }, dependencies).ok, true);
    const backgroundInput = toolInput("claude", { root, session: "session-bg", toolUseId: "tool-bg-1", binding: agentBinding });
    delete backgroundInput.tool_input.run_in_background;
    assert.equal(prepareNativeGoldfishHostState({ root, runner: "claude", input: backgroundInput }, dependencies).code,
      "NGHS-CLAUDE-FOREGROUND-REQUIRED");
  }) },
  { id: "NGHS03", name: "Codex start-stop association consumes resolved pending bindings and refuses true ambiguity", run: () => fixture(({ root, commit, tree, dependencies }) => {
    const first = makeBinding({ dispatchId: "TASK-CODEX-1", commit, tree, runner: "codex" });
    const initial = prepareNativeGoldfishHostState({ root, runner: "codex",
      input: toolInput("codex", { root, session: "session-codex", toolUseId: "tool-codex-1", binding: first }) }, dependencies);
    assert.equal(initial.ok, true, initial.code);
    const start = { hook_event_name: "SubagentStart", session_id: "session-codex",
      agent_id: "child-codex-1", agent_type: "goldfish-implementor", model: first.model };
    assert.equal(bindNativeCodexStart({ commonDir: join(root, ".git"), input: start }).ok, true);
    const stop = { ...start, hook_event_name: "SubagentStop" };
    const pending = readNativeCodexPending({ commonDir: join(root, ".git"), input: stop });
    assert.equal(pending.ok, true, pending.code);
    assert.equal(pending.state.agentId, start.agent_id);
    assert.equal(pending.state.binding.dispatchId, first.dispatchId);

    const second = makeBinding({ dispatchId: "TASK-CODEX-2", commit, tree, runner: "codex" });
    const another = prepareNativeGoldfishHostState({ root, runner: "codex",
      input: toolInput("codex", { root, session: "session-codex", toolUseId: "tool-codex-2", binding: second }) }, dependencies);
    assert.equal(another.ok, true, another.code);
    const secondStart = { ...start, agent_id: "child-codex-2" };
    assert.equal(bindNativeCodexStart({ commonDir: join(root, ".git"), input: secondStart }).ok, true);
    const secondStop = readNativeCodexPending({ commonDir: join(root, ".git"), input: {
      ...secondStart, hook_event_name: "SubagentStop" } });
    assert.equal(secondStop.ok, true, secondStop.code);
    assert.equal(secondStop.state.binding.dispatchId, second.dispatchId);

    for (const suffix of ["3", "4"]) {
      const next = makeBinding({ dispatchId: `TASK-CODEX-${suffix}`, commit, tree, runner: "codex" });
      const pendingNext = prepareNativeGoldfishHostState({ root, runner: "codex",
        input: toolInput("codex", { root, session: "session-codex", toolUseId: `tool-codex-${suffix}`, binding: next }) }, dependencies);
      assert.equal(pendingNext.ok, true, pendingNext.code);
    }
    assert.equal(bindNativeCodexStart({ commonDir: join(root, ".git"), input: {
      ...start, agent_id: "child-codex-3" } }).code, "NGHS-CODEX-START-AMBIGUOUS");

    // C92-E1: explicit disjoint wave-queued Codex pendings bind in deterministic FIFO queueSeq order.
    {
      const waveSession = "session-codex-wave";
      const w1 = { ...makeBinding({ dispatchId: "TASK-WAVE-1", commit, tree, runner: "codex" }), allowedPaths: ["src/a.mjs"] };
      const w2 = { ...makeBinding({ dispatchId: "TASK-WAVE-2", commit, tree, runner: "codex" }), allowedPaths: ["src/b.mjs"] };
      assert.equal(prepareNativeGoldfishHostState({ root, runner: "codex",
        input: toolInput("codex", { root, session: waveSession, toolUseId: `prepared-codex-wave-01-${"a".repeat(32)}`, binding: w1 }) }, dependencies).ok, true);
      assert.equal(prepareNativeGoldfishHostState({ root, runner: "codex",
        input: toolInput("codex", { root, session: waveSession, toolUseId: `prepared-codex-wave-02-${"b".repeat(32)}`, binding: w2 }) }, dependencies).ok, true);
      const waveStart1 = { ...start, session_id: waveSession, agent_id: "child-wave-1" };
      const waveStart2 = { ...start, session_id: waveSession, agent_id: "child-wave-2" };
      assert.equal(bindNativeCodexStart({ commonDir: join(root, ".git"), input: waveStart1 }).ok, true);
      assert.equal(bindNativeCodexStart({ commonDir: join(root, ".git"), input: waveStart2 }).ok, true);
      assert.equal(readNativeCodexPending({ commonDir: join(root, ".git"), input: { ...waveStart1, hook_event_name: "SubagentStop" } }).state.binding.dispatchId, "TASK-WAVE-1");
      assert.equal(readNativeCodexPending({ commonDir: join(root, ".git"), input: { ...waveStart2, hook_event_name: "SubagentStop" } }).state.binding.dispatchId, "TASK-WAVE-2");
    }

    // C75 M1 (R-17), item 1: the pending record is saved atomically. writeExclusive writes a dot-named temporary beside it, links it under its final name and only then removes the
    // temporary, so a scanner of `pending-codex-*` never meets a partial file: a truncated temporary left by a killed writer is invisible to the bind and the unclaimed lookup.
    const privateDir = join(root, ".git", "agent-pipeline", "run", "native-goldfish-host-commit");
    const lateSession = "session-late", lateBinding = makeBinding({ dispatchId: "TASK-CODEX-LATE", commit, tree, runner: "codex" });
    assert.equal(prepareNativeGoldfishHostState({ root, runner: "codex",
      input: toolInput("codex", { root, session: lateSession, toolUseId: "tool-late", binding: lateBinding }) }, dependencies).ok, true);
    const finalName = readdirSync(privateDir).find((name) => name.startsWith("pending-codex-") && JSON.parse(readFileSync(join(privateDir, name), "utf8")).sessionId === lateSession);
    assert.ok(finalName, "the pending record sits under its final name");
    assert.equal(readdirSync(privateDir).filter((name) => name.endsWith(".tmp")).length, 0, "no temporary survives a completed save");
    writeFileSync(join(privateDir, `.${finalName}.${"e".repeat(32)}.tmp`), readFileSync(join(privateDir, finalName), "utf8").slice(0, 40));
    assert.equal(findUnclaimedCodexPending({ commonDir: join(root, ".git"), sessionId: lateSession, dispatchId: lateBinding.dispatchId }).filename, finalName, "a truncated temporary is never seen as a pending state");

    // Item 2, the start: a registry lock a sibling holds is waited for (bounded) instead of leaving the child without its association; a lock held past the budget is reported as before.
    const lateStart = { hook_event_name: "SubagentStart", session_id: lateSession, agent_id: "child-late", agent_type: "goldfish-implementor", model: lateBinding.model };
    const held = () => Object.assign(new Error("registry-lock-held"), { code: "SDC-LOCK-HELD", reason: "registry-lock-held" });
    const clock = () => { let at = 0; return { sleep: (ms) => { at += ms; }, now: () => at }; };
    let publishes = 0;
    const stuck = bindNativeCodexStart({ commonDir: join(root, ".git"), input: lateStart, lockWait: clock(), publish: () => { publishes += 1; throw held(); } });
    assert.equal(stuck.code, "NGHS-CODEX-ASSOCIATION-WRITE");
    assert.ok(publishes > 3, "the publish was retried until the budget ended");
    publishes = 0;
    const waited = bindNativeCodexStart({ commonDir: join(root, ".git"), input: lateStart, lockWait: clock(),
      publish: (dir, name, value) => { publishes += 1; if (publishes < 3) throw held(); return hostState.nativeGoldfishHostStateInternals.writeExclusive(dir, name, value); } });
    assert.equal(waited.ok, true, waited.code);assert.equal(publishes, 3, "two held publishes were waited for");

    // Item 2, the stop: a child whose start left no association (the lock above, a hook that never ran) is resolved from its launch facts when they allow it, and only then:
    // exactly the one unclaimed pending state of this session that its own return contract names, with the same agent type (and model, when the stop carries one).
    {
    const contract = (dispatchId, candidateCommit = commit) => JSON.stringify({ schema: "pipeline.native-goldfish-host-return.v1", dispatchId, candidateCommit, outcome: "succeeded" });
    const second = makeBinding({ dispatchId: "TASK-CODEX-LATE-2", commit, tree, runner: "codex" });
    assert.equal(prepareNativeGoldfishHostState({ root, runner: "codex",
      input: toolInput("codex", { root, session: "session-late-2", toolUseId: "tool-late-2", binding: second }) }, dependencies).ok, true);
    const lateStop = { hook_event_name: "SubagentStop", session_id: "session-late-2", agent_id: "child-late-2", agent_type: "goldfish-implementor", model: second.model };
    const refused = (extra, why) => { const read = readNativeCodexPending({ commonDir: join(root, ".git"), input: { ...lateStop, ...extra } }); assert.equal(read.code, "NGHS-CODEX-PENDING-MISSING", why); assert.match(read.reason, /^the association read failed/u, why); };
    refused({}, "a stop that names no dispatch is not resolved");
    refused({ last_assistant_message: "no contract here" }, "free text is not a contract");
    refused({ last_assistant_message: contract("TASK-CODEX-OTHER") }, "a contract naming another dispatch resolves nothing");
    refused({ last_assistant_message: contract(second.dispatchId), agent_type: "goldfish-mechanic" }, "another agent type does not resolve it");
    refused({ last_assistant_message: contract(second.dispatchId), model: "another-model" }, "another model does not resolve it");
    refused({ last_assistant_message: contract(second.dispatchId), agent_type: undefined }, "a stop that carries no agent type resolves nothing (nothing is assumed)");
    refused({ last_assistant_message: contract(second.dispatchId), model: undefined }, "a stop that carries no model resolves nothing (the start rule demands it)");
    refused({ last_assistant_message: contract(second.dispatchId, "c".repeat(40)) }, "a contract naming another candidate resolves nothing");
    refused({ last_assistant_message: JSON.stringify({ schema: "pipeline.native-goldfish-host-return.v1", dispatchId: second.dispatchId }) }, "a contract without a candidate resolves nothing");
    const inspectOnly = readNativeCodexPending({ commonDir: join(root, ".git"), resolveLostAssociation: false, input: { ...lateStop, last_assistant_message: contract(second.dispatchId) } });
    assert.equal(inspectOnly.code, "NGHS-CODEX-PENDING-MISSING", "an inspect-only read never binds");
    const resolved = readNativeCodexPending({ commonDir: join(root, ".git"), input: { ...lateStop, last_assistant_message: contract(second.dispatchId) } });
    assert.equal(resolved.ok, true, resolved.code);
    assert.equal(resolved.state.binding.dispatchId, second.dispatchId);assert.equal(resolved.state.agentId, "child-late-2");
    const again = readNativeCodexPending({ commonDir: join(root, ".git"), input: { ...lateStop, last_assistant_message: contract(second.dispatchId) } });
    assert.equal(again.ok, true, "the association is written once and read again");
    const intruder = readNativeCodexPending({ commonDir: join(root, ".git"), input: { ...lateStop, agent_id: "child-intruder", last_assistant_message: contract(second.dispatchId) } });
    assert.equal(intruder.code, "NGHS-CODEX-PENDING-MISSING", "a second child cannot claim the already claimed state");
    }
  }) },
  { id: "NGHS04", name: "candidate, runner role and dirty checkout are checked before model launch", run: () => fixture(({ root, commit, tree, dependencies }) => {
    const binding = makeBinding({ dispatchId: "TASK-DRIFT-1", commit, tree });
    const wrongCandidate = toolInput("claude", { root, session: "session-drift", toolUseId: "tool-drift-1",
      binding: { ...binding, candidateCommit: "0".repeat(40) } });
    assert.equal(prepareNativeGoldfishHostState({ root, runner: "claude", input: wrongCandidate }, dependencies).code, "NGHS-CANDIDATE-MISMATCH");
    const wrongRole = toolInput("claude", { root, session: "session-drift", toolUseId: "tool-drift-2",
      binding: { ...binding, role: "pipeline-core:goldfish-mechanic", agentType: "goldfish-mechanic" } });
    assert.equal(prepareNativeGoldfishHostState({ root, runner: "claude", input: wrongRole }, dependencies).code, "NGHS-ROLE-MISMATCH");
    writeFileSync(join(root, "dirty-marker"), "dirty after candidate\n");
    const dirty = toolInput("claude", { root, session: "session-drift", toolUseId: "tool-drift-3", binding });
    assert.equal(prepareNativeGoldfishHostState({ root, runner: "claude", input: dirty }, dependencies).code, "AGY-HOST-BASELINE-DIRTY");
  }) },
  { id: "NGHS05", name: "expired unstarted Codex pending state cannot poison a later exact start", run: () => fixture(({ root, commit, tree, dependencies }) => {
    const oldBinding = makeBinding({ dispatchId: "TASK-CODEX-STALE", commit, tree, runner: "codex" });
    const oldInput = toolInput("codex", { root, session: "session-expiry", toolUseId: "tool-stale", binding: oldBinding });
    const oldPending = prepareNativeGoldfishHostState({ root, runner: "codex", input: oldInput },
      { ...dependencies, nowEpochMs: () => 1_000 });
    assert.equal(oldPending.ok, true, oldPending.code);
    const start = { hook_event_name: "SubagentStart", session_id: "session-expiry", agent_id: "child-fresh",
      agent_type: oldBinding.agentType, model: oldBinding.model };
    assert.equal(bindNativeCodexStart({ commonDir: join(root, ".git"), input: start,
      nowEpochMs: 121_001 }).code, "NGHS-CODEX-START-UNBOUND");
    const freshBinding = makeBinding({ dispatchId: "TASK-CODEX-FRESH", commit, tree, runner: "codex" });
    const freshInput = toolInput("codex", { root, session: "session-expiry", toolUseId: "tool-fresh", binding: freshBinding });
    const freshPending = prepareNativeGoldfishHostState({ root, runner: "codex", input: freshInput },
      { ...dependencies, nowEpochMs: () => 121_001 });
    assert.equal(freshPending.ok, true, freshPending.code);
    assert.equal(bindNativeCodexStart({ commonDir: join(root, ".git"), input: start,
      nowEpochMs: 121_002 }).ok, true);
  }) },
  // C66 WP-6 (S2 change A, AC-175): the question the Codex prepare handshake asks. The bind rule itself (two unclaimed states of one session and type
  // stay ambiguous, NGHS03) is unchanged; this only reads the same private states to say whether ANOTHER dispatch of this session still waits for its child.
  { id: "NGHS05B", name: "the Codex handshake question names another unclaimed dispatch of the session inside its bind window and nothing else", run: () => fixture(({ root, commit, tree, dependencies }) => {
    const commonDir = join(root, ".git");
    const a = makeBinding({ dispatchId: "TASK-CODEX-HS-A", commit, tree, runner: "codex" });
    assert.equal(prepareNativeGoldfishHostState({ root, runner: "codex",
      input: toolInput("codex", { root, session: "session-hs", toolUseId: "tool-hs-a", binding: a }) }, { ...dependencies, nowEpochMs: () => 1_000 }).ok, true);
    const ask = (extra) => findUnclaimedCodexPending({ commonDir, sessionId: "session-hs", nowEpochMs: 2_000, ...extra });
    const other = ask({ exceptDispatchId: "TASK-CODEX-HS-B" });
    assert.equal(other.ok, true, "another dispatch is waiting");
    assert.equal(other.dispatchId, "TASK-CODEX-HS-A");
    assert.equal(ask({ exceptDispatchId: "TASK-CODEX-HS-A" }).code, "NGHS-CODEX-PENDING-ABSENT", "the same dispatch is not another dispatch (an idempotent prepare is never blocked)");
    assert.equal(findUnclaimedCodexPending({ commonDir, sessionId: "session-hs-other", exceptDispatchId: "TASK-CODEX-HS-B", nowEpochMs: 2_000 }).code, "NGHS-CODEX-PENDING-ABSENT", "another session's state never blocks");
    assert.equal(ask({ exceptDispatchId: "TASK-CODEX-HS-B", nowEpochMs: 1_000 + 120_001 }).code, "NGHS-CODEX-PENDING-ABSENT", "a state whose bind window passed no longer blocks");
    assert.equal(ask({ exceptDispatchId: "TASK-CODEX-HS-B", nowEpochMs: 1_000 + 120_000 }).ok, true, "the window is inclusive, as in the bind rule");
    assert.equal(findUnclaimedCodexPending({ commonDir, sessionId: "session-hs", dispatchId: "TASK-CODEX-HS-A" }).ok, true, "the lookup by dispatch id keeps its shape");
    assert.equal(bindNativeCodexStart({ commonDir, input: { hook_event_name: "SubagentStart", session_id: "session-hs", agent_id: "child-hs-1", agent_type: a.agentType, model: a.model }, nowEpochMs: 2_000 }).ok, true);
    assert.equal(ask({ exceptDispatchId: "TASK-CODEX-HS-B" }).code, "NGHS-CODEX-PENDING-ABSENT", "once its child started the state is claimed and no longer blocks");
    const p = makeBinding({ dispatchId: "TASK-CODEX-HS-P", commit, tree, runner: "codex" });
    const prepared = prepareNativeGoldfishHostState({ root, runner: "codex",
      input: toolInput("codex", { root, session: "session-hs", toolUseId: `prepared-codex-${"a".repeat(64)}`, binding: p }) }, { ...dependencies, nowEpochMs: () => 10_000 });
    assert.equal(prepared.ok, true, prepared.code);
    assert.equal(ask({ exceptDispatchId: "TASK-CODEX-HS-B", nowEpochMs: 10_000 + 300_000 }).dispatchId, "TASK-CODEX-HS-P", "a prepared-token state keeps its longer 300 s window");
    assert.equal(ask({ exceptDispatchId: "TASK-CODEX-HS-B", nowEpochMs: 10_000 + 300_001 }).code, "NGHS-CODEX-PENDING-ABSENT");
  }) },

  {id:"NGHS06",name:"governed approved course refuses missing and legacy queue independently of fanout environment",run:()=>fixture(({root,commit,tree,dependencies})=>{
    const controller=createGovernanceScopeController({hostStateRoot:join(root,"fixture-host")});
    const plan=controller.planDecision({rootDir:root,decision:"enroll",by:"fixture explicit selection"});
    assert.equal(controller.applyDecision(plan,{activate:true,planSha256:plan.planSha256}).state,"active");
    mkdirSync(join(root,".claude"));mkdirSync(join(root,"specs/unit"),{recursive:true});
    writeFileSync(join(root,".claude/pipeline.yaml"),"schema: pipeline.manifest.v0\n");
    writeFileSync(join(root,".claude/pipeline-state.json"),JSON.stringify({schema:"pipeline.state.v0",activeFeature:{id:"unit",planPath:"specs/unit/plan.md",phase:"implementation"},planApproved:true}));
    const binding=makeBinding({dispatchId:"ITEM-A",commit,tree});
    const input=toolInput("claude",{root,session:"item-session",toolUseId:"item-tool",binding});
    assert.equal(resolveGovernedItemQueue({root}).status,"refused");
    assert.equal(prepareNativeGoldfishHostState({root,runner:"claude",input},dependencies).ok,false);
    writeFileSync(join(root,"specs/unit/slice-queue.json"),JSON.stringify({schema:"pipeline.slice-queue.v1"}));
    assert.equal(resolveGovernedItemQueue({root}).code,"SQ-DELIVERY-MIGRATION-REQUIRED");
  })},
  {id:"NGHS07",name:"actual native authority admission reserves item and scopes across sessions",run:()=>fixture(({root,commit,tree,dependencies})=>{
    const controller=createGovernanceScopeController({hostStateRoot:join(root,"fixture-host")});
    const plan=controller.planDecision({rootDir:root,decision:"enroll",by:"fixture explicit selection"});
    controller.applyDecision(plan,{activate:true,planSha256:plan.planSha256});
    mkdirSync(join(root,".claude"));mkdirSync(join(root,"specs/unit"),{recursive:true});
    writeFileSync(join(root,".claude/pipeline.yaml"),"schema: pipeline.manifest.v0\n");
    writeFileSync(join(root,".claude/pipeline-state.json"),JSON.stringify({schema:"pipeline.state.v0",activeFeature:{id:"unit",planPath:"specs/unit/plan.md",phase:"implementation"},planApproved:true}));
    const item=(id,itemId,path)=>({id,title:id,state:"ready",dependsOn:[],writeScope:[path],tier:"implementor",commitMode:"diff-only",loadClass:"light",delivery:{itemId,criteria:["CR-1"],baseCommit:commit}});
    const queue={schema:"pipeline.slice-queue.v2",feature:"unit",slices:[item("ITEM-A","AC-1","src/change.mjs"),item("ITEM-B","AC-1","src/b.mjs"),item("ITEM-C","AC-2","src/c.mjs")]};
    queue.slices[0].writeScope.push("src/shared/**");
    writeFileSync(join(root,"specs/unit/slice-queue.json"),JSON.stringify(queue));
    assert.equal(resolveGovernedItemQueue({root}).status,"required");
    const statePath=join(root,".claude/pipeline-state.json");
    writeFileSync(statePath,JSON.stringify({...JSON.parse(readFileSync(statePath,"utf8")),continuity:itemContinuity()}));
    chmodSync(statePath,0o600);
    const repository=inspectSignedDescriptorCustodyRepository(root);
    const runtime=createControlledMethodRuntimeFixture({repository,fixtureRoot:join(repository.commonDir,"agent-pipeline/controlled-method-fixtures/item-owner"),sessionId:"item-owner-unit"});
    const ports=createSessionAuthorityParticipantPorts({repository});
    for(const row of ports)assert.doesNotThrow(()=>row.port.readBaseline(),row.producerId);
    assert.equal(initializeSessionAuthorityRegistry({repository},ports).status,"initialized");
    const launch=(id,path,session)=>{
      const binding={...makeBinding({dispatchId:id,commit,tree}),allowedPaths:[path]};
      const input=toolInput("claude",{root,session,toolUseId:`tool-${id}`,binding});
      input.tool_input.prompt+=`\nSlice: ${id}\nWrite scope: ${path}\n`;
      return runtime.run(()=>prepareNativeGoldfishHostState({root,runner:"claude",input},dependencies));
    };
    const first=launch("ITEM-A","src/change.mjs","session-one");
    assert.equal(first.ok,true,JSON.stringify(first));
    // D205: disjoint scopes admitted, PO 2026-10-30. ITEM-B binds the same item as ITEM-A but its write scope is disjoint.
    const sameItemDisjoint=launch("ITEM-B","src/b.mjs","session-two");
    assert.equal(sameItemDisjoint.ok,true,JSON.stringify(sameItemDisjoint));
    const other=launch("ITEM-C","src/c.mjs","session-three");
    assert.equal(other.ok,true,JSON.stringify(other));
    // A governed queue replacement cannot hide a still-held older reservation.
    queue.slices=[item("ITEM-D","AC-3","src/shared/regression.test.mjs")];
    writeFileSync(join(root,"specs/unit/slice-queue.json"),JSON.stringify(queue));
    const overlap=launch("ITEM-D","src/shared/regression.test.mjs","session-four");
    assert.equal(overlap.ok,false);assert.equal(overlap.reason,"item-delivery-scope-collision");
  })},
  {id:"NGHS08",name:"AGY dispatch journal v2 retains stable physical identity across a real candidate advance; v1 never silently migrates",run:()=>fixture(({root,commonDir})=>{
    const repository=inspectSignedDescriptorCustodyRepository(root);
    const directory=join(commonDir,"agent-pipeline/run/agy-authority-contexts");
    mkdirSync(directory,{recursive:true,mode:0o700});
    const basis={association:{state:"unbound",target:null},candidate:repository.candidate,operationNonce:"a".repeat(64)};
    const entry={schema:"pipeline.agy-authority-lifetime.v2",producerId:"agy-family-dispatch",repositorySha256:nativeManagedDigest({primaryRoot:repository.primaryRoot,commonDir:repository.commonDir}),operationId:"a".repeat(32),basis,bindingSha256:nativeManagedDigest(basis),phase:"armed",terminal:null,terminalEvidence:null,sourcePaths:[]};
    const file=join(directory,`op.${entry.operationId}.1.json`);
    writeFileSync(file,JSON.stringify(entry),{mode:0o600});
    const owner=createAgyAuthorityJournalOwner({repository,namespaceIds:["registered-opaque-context-lifetimes"],journalNamespace:"registered-opaque-context-lifetimes",producerId:"agy-family-dispatch",kinds:["dispatch","armed-capability"],classifyLegacy:()=>null});
    const first=owner.port.readBaseline();assert.equal(first.legacyOperations.length,1);
    assert.equal(spawnSync("git",["-C",root,"-c","user.name=Fixture","-c","user.email=fixture@example.invalid","-c",`core.hooksPath=${devNull}`, "-c", "commit.gpgsign=false","commit","--allow-empty","-q","-m","actual Main candidate advance"]).status,0);
    assert.notEqual(inspectSignedDescriptorCustodyRepository(root).candidate.commit,repository.candidate.commit);
    assert.equal(owner.port.observeOperation(first.legacyOperations[0]).phase,"armed");
    entry.schema="pipeline.agy-authority-lifetime.v1";entry.repositorySha256=nativeManagedDigest(repository);
    writeFileSync(file,JSON.stringify(entry));
    assert.throws(()=>owner.port.readBaseline(),/AGY-AUTHORITY-JOURNAL/);
    assert.throws(()=>refreshSourceOwnedDispatchAuthorityMember({boundary:{},producerPort:owner.port,memberHandle:{},expectedMemberRef:{},operationHandle:{}}));
  })},
  {id:"NGHS09",name:"targeted check evidence observes real process failures and binds tests, dependencies and candidate; forged PASS is rejected",run:()=>fixture(({root})=>{
    writeFileSync(join(root,'unit.test.cjs'),"const test=require('node:test');const assert=require('node:assert/strict');test('nested recorder identity',()=>assert.equal(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD,undefined));test('actual criterion',()=>assert.equal(require('node:fs').readFileSync('dependency.txt','utf8'),'expected\\n'));\n");
    writeFileSync(join(root,'dependency.txt'),'expected\n');
    const commit=()=>{assert.equal(spawnSync('git',['-C',root,'add','unit.test.cjs','dependency.txt']).status,0);assert.equal(spawnSync('git',['-C',root,'-c','user.name=Fixture','-c','user.email=fixture@example.invalid','-c',`core.hooksPath=${devNull}`,'commit','-q','-m','targeted source']).status,0);return inspectSignedDescriptorCustodyRepository(root).candidate;};
    const candidate=commit();
    const itemDelivery={schema:'pipeline.item-delivery-briefing.v1',sliceId:'ITEM-A',itemId:'AC-1',criterionLocator:{schema:'pipeline.critic-criterion-locator.v1',sourcePath:'specs/unit/spec.md',sourceSha256:'a'.repeat(64),criterionId:'AC-1',startByte:1,endByte:20,excerptSha256:'b'.repeat(64)},checks:[{id:'unit',path:'unit.test.cjs',dependencies:['dependency.txt']}]};
    const observed=executeGovernedItemDeliveryChecks({root,itemDelivery,candidate});
    assert.equal(observed.code,'SQ-TARGETED-CHECKS-PASSED',JSON.stringify(observed));
    const evidence=inspectGovernedItemDeliveryChecks({root,handle:observed.handle,candidate,itemDelivery});
    assert.equal(evidence.files.length,2);assert.equal(evidence.results[0].status,0);
    assert.throws(()=>inspectGovernedItemDeliveryChecks({root,handle:{evidence:{verdict:'passed'}},candidate,itemDelivery}),/unowned/);
    writeFileSync(join(root,'dependency.txt'),'changed\n');
    assert.throws(()=>inspectGovernedItemDeliveryChecks({root,handle:observed.handle,candidate,itemDelivery}),/not-candidate/);
    const changed=commit();
    const failed=executeGovernedItemDeliveryChecks({root,itemDelivery,candidate:changed});
    assert.equal(failed.code,'SQ-TARGETED-CHECKS-FAILED',JSON.stringify(failed));
    assert.equal(failed.evidence.verdict,'failed');assert.notEqual(failed.evidence.results[0].status,0);
    assert.throws(()=>inspectGovernedItemDeliveryChecks({root,handle:observed.handle,candidate:changed,itemDelivery}),/stale/);
    const weakened={...itemDelivery,checks:[{id:'unit',path:'unit.test.cjs',dependencies:['unit.test.cjs']}]};
    assert.throws(()=>inspectGovernedItemDeliveryChecks({root,handle:failed.handle,candidate:changed,itemDelivery:weakened}),/stale/);
    assert.equal(prepareGovernedItemQueue({root,itemDelivery:{...itemDelivery,pass:true},candidate,writeScope:['dependency.txt']}).code,'SQ-ITEM-BINDING-INVALID');
  })},
  {id:"NGHS10",name:"same authenticated item owner checkpoints survive reconstruction without granting phase PASS or cancellation release",run:()=>fixture(({root,commit,tree,dependencies})=>{
    const controller=createGovernanceScopeController({hostStateRoot:join(root,"fixture-host")});
    const plan=controller.planDecision({rootDir:root,decision:"enroll",by:"fixture explicit selection"});
    controller.applyDecision(plan,{activate:true,planSha256:plan.planSha256});
    mkdirSync(join(root,".claude"));mkdirSync(join(root,"specs/unit"),{recursive:true});
    writeFileSync(join(root,".claude/pipeline.yaml"),"schema: pipeline.manifest.v0\n");
    writeFileSync(join(root,".claude/pipeline-state.json"),JSON.stringify({schema:"pipeline.state.v0",activeFeature:{id:"unit",planPath:"specs/unit/plan.md",phase:"implementation"},planApproved:true}));
    const item=(id,itemId,path)=>({id,title:id,state:"ready",dependsOn:[],writeScope:[path],tier:"implementor",commitMode:"diff-only",loadClass:"light",delivery:{itemId,criteria:["CR-1"],baseCommit:commit}});
    const queue={schema:"pipeline.slice-queue.v2",feature:"unit",slices:[item("ITEM-A","AC-1","src/change.mjs"),item("ITEM-B","AC-1","src/b.mjs"),item("ITEM-C","AC-2","src/c.mjs")]};
    queue.slices[0].writeScope.push("src/shared/**");
    writeFileSync(join(root,"specs/unit/slice-queue.json"),JSON.stringify(queue));
    assert.equal(resolveGovernedItemQueue({root}).status,"required");
    const statePath=join(root,".claude/pipeline-state.json");
    writeFileSync(statePath,JSON.stringify({...JSON.parse(readFileSync(statePath,"utf8")),continuity:itemContinuity()}));
    chmodSync(statePath,0o600);
    const repository=inspectSignedDescriptorCustodyRepository(root);
    const runtime=createControlledMethodRuntimeFixture({repository,fixtureRoot:join(repository.commonDir,"agent-pipeline/controlled-method-fixtures/item-owner"),sessionId:"item-owner-unit"});
    const ports=createSessionAuthorityParticipantPorts({repository});
    for(const row of ports)assert.doesNotThrow(()=>row.port.readBaseline(),row.producerId);
    assert.equal(initializeSessionAuthorityRegistry({repository},ports).status,"initialized");
    const launch=(id,path,session)=>{
      const binding={...makeBinding({dispatchId:id,commit,tree}),allowedPaths:[path]};
      const input=toolInput("claude",{root,session,toolUseId:`tool-${id}`,binding});
      input.tool_input.prompt+=`\nSlice: ${id}\nWrite scope: ${path}\n`;
      return runtime.run(()=>prepareNativeGoldfishHostState({root,runner:"claude",input},dependencies));
    };

    const first=launch('ITEM-A','src/change.mjs','session-one');assert.equal(first.ok,true,JSON.stringify(first));
    const checkpoint={schema:'pipeline.item-owned-checkpoint.v1',declaredPhase:'implementation',contextPaths:['specs/unit/plan.md','src/change.mjs'],remainingClauses:['AC-1'],summary:'Keep original item, owner and criterion context through Compact.'};
    const saved=runtime.run(()=>checkpointNativeGoldfishItemDelivery({root,pendingSha256:first.sha256,checkpoint}));
    assert.equal(saved.status,'checkpointed',JSON.stringify(saved));assert.equal(saved.revision,1);
    const second=runtime.run(()=>checkpointNativeGoldfishItemDelivery({root,pendingSha256:first.sha256,checkpoint:{...checkpoint,declaredPhase:'targeted-checks'}}));
    assert.equal(second.revision,2,JSON.stringify(second));
    const fake=runtime.run(()=>checkpointNativeGoldfishItemDelivery({root,pendingSha256:first.sha256,checkpoint:{...checkpoint,pass:true}}));assert.equal(fake.status,'refused');
    const prose=runtime.run(()=>integrateNativeGoldfishItemDelivery({root,pendingSha256:first.sha256,pass:true}));assert.equal(prose.status,'refused');
    const cancelled=runtime.run(()=>cancelNativeGoldfishItemDelivery({root,pendingSha256:first.sha256,cancelled:true}));assert.equal(cancelled.code,'NGHS-ITEM-CANCELLATION-WITNESS-UNAVAILABLE');assert.equal(cancelled.reservation,'retained');
    const ownership=runtime.run(()=>inspectNativeGoldfishItemDelivery({root}));assert.equal(ownership.status,'observed',JSON.stringify(ownership));assert.equal(ownership.items[0].itemId,'AC-1');assert.equal(ownership.items[0].checkpoint.declaredPhase,'targeted-checks');assert.deepEqual(ownership.items[0].checkpoint.remainingClauses,['AC-1']);assert.ok(ownership.items[0].checkpointRef);
    const readiness=runtime.run(()=>observeGovernedItemIntegrationReadiness({root}));assert.equal(readiness.status,'observed',JSON.stringify(readiness));assert.deepEqual(readiness.integrated,[]);
    // D205: disjoint scopes admitted, PO 2026-10-30. The item's checkpointed first slice still holds its reservation; a second slice on the same item with a disjoint scope is admitted.
    const sameItemDisjoint=launch('ITEM-B','src/b.mjs','session-two');assert.equal(sameItemDisjoint.ok,true,JSON.stringify(sameItemDisjoint));
  })},

  {id:'NGHS11',name:'actual original approval continuation automatically creates and rebinds legacy queue without promoting old completion',run:()=>fixture(({root})=>{
    const controller=createGovernanceScopeController({hostStateRoot:join(root,'fixture-host')});const plan=controller.planDecision({rootDir:root,decision:'enroll',by:'fixture explicit course'});assert.equal(controller.applyDecision(plan,{activate:true,planSha256:plan.planSha256}).state,'active');
    const original=prepareApprovedItemCourseFixture({root});
    const repository=inspectSignedDescriptorCustodyRepository(root),runtime=createControlledMethodRuntimeFixture({repository,fixtureRoot:join(repository.commonDir,'agent-pipeline/controlled-method-fixtures/original-course'),sessionId:'original-course-owner'});
    initializeSessionAuthorityRegistry({repository},createSessionAuthorityParticipantPorts({repository}));
    const itemDelivery={schema:'pipeline.item-delivery-briefing.v1',sliceId:'ITEM-AC-1',itemId:'AC-1',criterionLocator:original.criterionLocator,checks:[{id:'criterion-one',path:'src/change.test.mjs',dependencies:['src/change.mjs','src/change.test.mjs']}]};
    const prepare=()=>runtime.run(()=>prepareGovernedItemQueue({root,itemDelivery,candidate:original.candidate,writeScope:['src/change.mjs']}));
    const created=prepare();assert.equal(created.status,'required',JSON.stringify(created));assert.equal(created.queue.slices.length,1);assert.equal(created.queue.slices[0].delivery.criteria[0],'AC-1');
    const unchanged=readFileSync(queueFile(root));assert.equal(prepare().sha256,created.sha256);assert.deepEqual(readFileSync(queueFile(root)),unchanged);
    const wrong=runtime.run(()=>prepareGovernedItemQueue({root,itemDelivery:{...itemDelivery,criterionLocator:{...original.criterionLocator,sourceSha256:'f'.repeat(64)}},candidate:original.candidate,writeScope:['src/change.mjs']}));assert.equal(wrong.status,'refused');assert.deepEqual(readFileSync(queueFile(root)),unchanged);
    const basic=JSON.parse(readFileSync(queueFile(root),'utf8'));basic.slices[0].delivery={itemId:itemDelivery.itemId,criteria:['AC-1'],baseCommit:original.candidate.commit};writeFileSync(join(root,created.path),JSON.stringify(basic));
    const rebound=prepare();assert.equal(rebound.status,'required',JSON.stringify(rebound));assert.equal(nativeManagedDigest(rebound.queue.slices[0].delivery.criterionLocator),nativeManagedDigest(original.criterionLocator),'actual original criterion mapping automatically rebinds old basic v2 without accepting its completed evidence');
    const legacy={schema:'pipeline.slice-queue.v1',feature:'unit',slices:[{id:'LEGACY-A',title:'Retained prior outcome',state:'ready',dependsOn:[],writeScope:['src/legacy.mjs'],tier:'implementor',commitMode:'diff-only',loadClass:'light'}]};
    const oldBytes=JSON.stringify(legacy);writeFileSync(join(root,created.path),oldBytes);
    const migrated=prepare();assert.equal(migrated.status,'required',JSON.stringify(migrated));assert.equal(migrated.queue.slices[0].state,'deferred');assert.equal(migrated.queue.slices[0].delivery.status,'unbound-legacy');assert.equal(migrated.queue.slices[1].id,itemDelivery.sliceId);
    const retained=join(dirname(queueFile(root)),`.slice-queue-legacy-${nativeManagedDigest(oldBytes)}.json`);assert.equal(readFileSync(retained,'utf8'),oldBytes);
    const priorCwd=process.cwd();process.chdir(root);
    try {
      assert.equal(runCli(['validate']).exit,0,'governed consumer queue location is automatic');
      const unauthorized=runCli(['hold',itemDelivery.sliceId,'--external-reason','fixture hold']);assert.notEqual(unauthorized.exit,0,'unbranded caller cannot mutate productive queue');
      const held=runtime.run(()=>runCli(['hold',itemDelivery.sliceId,'--external-reason','fixture hold']));assert.equal(held.exit,0,JSON.stringify(held));
      const changed=JSON.parse(readFileSync(queueFile(root),'utf8'));changed.slices.find(row=>row.id===itemDelivery.sliceId).writeScope=['src/foreign.mjs'];
      assert.throws(()=>runtime.run(()=>writeQueueAtomic(join(root,created.path),changed)),error=>error.code==='SQ-ITEM-QUEUE-CAS'||error.code==='SQ-ITEM-BINDING-AMENDMENT-REQUIRED');
      assert.deepEqual(JSON.parse(readFileSync(queueFile(root),'utf8')).slices.find(row=>row.id===itemDelivery.sliceId).writeScope,['src/change.mjs']);
    } finally { process.chdir(priorCwd); }

  })},

  {id:'NGHS12',name:'controlled Source native return runs candidate-bound checks and only verified Main integration releases dependency readiness',run:()=>fixture(({root})=>{
    const controller=createGovernanceScopeController({hostStateRoot:join(root,'fixture-host')});const plan=controller.planDecision({rootDir:root,decision:'enroll',by:'fixture explicit course'});assert.equal(controller.applyDecision(plan,{activate:true,planSha256:plan.planSha256}).state,'active');
    const original=prepareApprovedItemCourseFixture({root});
    const repository=inspectSignedDescriptorCustodyRepository(root),runtime=createControlledMethodRuntimeFixture({repository,fixtureRoot:join(repository.commonDir,'agent-pipeline/controlled-method-fixtures/original-course'),sessionId:'original-course-owner'});
    initializeSessionAuthorityRegistry({repository},createSessionAuthorityParticipantPorts({repository}));
    const itemDelivery={schema:'pipeline.item-delivery-briefing.v1',sliceId:'ITEM-AC-1',itemId:'AC-1',criterionLocator:original.criterionLocator,checks:[{id:'criterion-one',path:'src/change.test.mjs',dependencies:['src/change.mjs','src/change.test.mjs']}]};

    const binding={...makeBinding({dispatchId:'DELIVER-AC-1',commit:original.candidate.commit,tree:original.candidate.tree}),schema:'pipeline.native-goldfish-host-briefing.v3',model:'sonnet',effort:'medium',itemDelivery};
    const input=toolInput('claude',{root,session:'native-session-one',toolUseId:'native-tool-one',binding});
    input.tool_input.prompt=input.tool_input.prompt.replace('host-commit:v1','host-commit:v3')+'\nSlice: ITEM-AC-1\nWrite scope: src/change.mjs\n';
    const prepared=runtime.run(()=>prepareNativeGoldfishHostState({root,runner:'claude',input}));assert.equal(prepared.ok,true,JSON.stringify(prepared));
    const before=runtime.run(()=>observeGovernedItemIntegrationReadiness({root}));assert.equal(before.status,'observed');assert.deepEqual(before.integrated,[]);
    writeFileSync(join(root,'src/change.mjs'),"export const value='expected'; // delivered implementation\n");
    const returned={...input,hook_event_name:'PostToolUse',tool_response:{status:'completed',resolvedModel:binding.model,content:[{type:'text',text:JSON.stringify({schema:'pipeline.native-goldfish-host-return.v1',dispatchId:binding.dispatchId,candidateCommit:binding.candidateCommit,outcome:'succeeded',report:'Implemented the original dependency behavior.',changedPaths:['src/change.mjs']})}]}};
    const finalized=runtime.run(()=>finalizeNativeGoldfishHostReturn({root,runner:'claude',input:returned}));assert.equal(finalized.status,'authored-commit-recorded',JSON.stringify(finalized));
    assert.equal(finalized.delivery?.status,'integration-pending',JSON.stringify(finalized));assert.equal(finalized.delivery?.checkStatus?.verdict,'passed',JSON.stringify(finalized));
    const queuePath=queueFile(root),queue=JSON.parse(readFileSync(queuePath,'utf8'));
    queue.slices.push({id:'DEPENDENT',title:'Waiting dependency fixture',state:'ready',dependsOn:[itemDelivery.sliceId],writeScope:['src/dependent.mjs'],tier:'implementor',commitMode:'diff-only',loadClass:'light',delivery:{itemId:'AC-2',criteria:['AC-2'],baseCommit:original.candidate.commit}});
    writeFileSync(queuePath,JSON.stringify(queue,null,2)+'\n');
    const stillHeld=runtime.run(()=>observeGovernedItemIntegrationReadiness({root}));assert.deepEqual(stillHeld.integrated,[]);
    assert.equal(readyAndLive({queue,records:[],live:[],integrationReadiness:stillHeld.handle}).ready.includes('DEPENDENT'),false,'terminal completed cannot release the dependent');
    const integrated=runtime.run(()=>qualifyNativeGoldfishHookDelivery({root,result:finalized})).integration;assert.equal(integrated.status,'integrated',JSON.stringify(integrated));
    // C30J-J4 KEEP (commit evidence): the dispatch id DELIVER-AC-1 is not the slice id ITEM-AC-1, so no commit carries `Dispatch: ITEM-AC-1 (goldfish)` and the
    // integration record stays the only record of the integration: the pending state is kept, nothing moves, and this case's later reads are unchanged.
    assert.equal(integrated.retirement?.status,'kept',JSON.stringify(integrated));assert.match(integrated.retirement.reason,/commit evidence/u);assert.match(integrated.retirement.repair,/settled-pending-aside/u);
    const observed=runtime.run(()=>observeGovernedItemIntegrationReadiness({root}));assert.equal(observed.status,'observed',JSON.stringify(observed));assert.deepEqual(observed.integrated,['ITEM-AC-1']);assert.equal(readyAndLive({queue,records:[],live:[],integrationReadiness:observed.handle}).ready.includes('DEPENDENT'),true,'genuine integrated Source evidence releases the dependent');
    const replayed=runtime.run(()=>integrateNativeGoldfishItemDelivery({root,pendingSha256:prepared.sha256}));assert.equal(replayed.status,'integrated',JSON.stringify(replayed));assert.equal(replayed.replayed,true);
    writeFileSync(join(root,'src/change.test.mjs'),"import test from 'node:test';test('weakened checker',()=>{});\n");
    const invalidated=runtime.run(()=>observeGovernedItemIntegrationReadiness({root}));assert.equal(invalidated.status,'refused',JSON.stringify(invalidated));
    // C29 K-37 follow-up: the queue's next read names the changed checker and its git-side repair, never a registry repair.
    const priorCwd=process.cwd();process.chdir(root);
    try {
      const next=runtime.run(()=>runCli(['next']));assert.notEqual(next.exit,0,JSON.stringify(next));
      assert.equal(next.output.code,'NGHS-ITEM-INTEGRATION-CHECKER-CHANGED',JSON.stringify(next));assert.match(next.output.repair,/git status/u);assert.doesNotMatch(next.output.repair,/move-aside/u);
    } finally { process.chdir(priorCwd); }
  })},

  {id:'NGHS13',name:'same retained Source item requalifies only actually impacted dependencies and rejects unchanged replay or checker weakening',run:()=>fixture(({root})=>{
    const controller=createGovernanceScopeController({hostStateRoot:join(root,'fixture-host')});const plan=controller.planDecision({rootDir:root,decision:'enroll',by:'fixture explicit course'});assert.equal(controller.applyDecision(plan,{activate:true,planSha256:plan.planSha256}).state,'active');
    mkdirSync(join(root,'src'),{recursive:true});
    writeFileSync(join(root,'src/steady.test.mjs'),"import test from 'node:test';import assert from 'node:assert/strict';import {existsSync,writeFileSync} from 'node:fs';test('unaffected check runs once',()=>{assert.equal(existsSync('.git/steady-check-ran'),false);writeFileSync('.git/steady-check-ran','actual initial check');});\n");
    const original=prepareApprovedItemCourseFixture({root});
    const repository=inspectSignedDescriptorCustodyRepository(root),runtime=createControlledMethodRuntimeFixture({repository,fixtureRoot:join(repository.commonDir,'agent-pipeline/controlled-method-fixtures/original-course'),sessionId:'original-course-owner'});
    initializeSessionAuthorityRegistry({repository},createSessionAuthorityParticipantPorts({repository}));
    const itemDelivery={schema:'pipeline.item-delivery-briefing.v1',sliceId:'ITEM-AC-1',itemId:'AC-1',criterionLocator:original.criterionLocator,checks:[{id:'criterion-one',path:'src/change.test.mjs',dependencies:['src/change.mjs','src/change.test.mjs']},{id:'unaffected',path:'src/steady.test.mjs',dependencies:['src/steady.test.mjs']}]};

    const binding={...makeBinding({dispatchId:'DELIVER-AC-1',commit:original.candidate.commit,tree:original.candidate.tree}),schema:'pipeline.native-goldfish-host-briefing.v3',model:'sonnet',effort:'medium',itemDelivery};
    const input=toolInput('claude',{root,session:'native-session-one',toolUseId:'native-tool-one',binding});
    input.tool_input.prompt=input.tool_input.prompt.replace('host-commit:v1','host-commit:v3')+'\nSlice: ITEM-AC-1\nWrite scope: src/change.mjs\n';
    const prepared=runtime.run(()=>prepareNativeGoldfishHostState({root,runner:'claude',input}));assert.equal(prepared.ok,true,JSON.stringify(prepared));
    const before=runtime.run(()=>observeGovernedItemIntegrationReadiness({root}));assert.equal(before.status,'observed');assert.deepEqual(before.integrated,[]);
    writeFileSync(join(root,'src/change.mjs'),"export const value='expected'; // delivered implementation\n");
    const returned={...input,hook_event_name:'PostToolUse',tool_response:{status:'completed',resolvedModel:binding.model,content:[{type:'text',text:JSON.stringify({schema:'pipeline.native-goldfish-host-return.v1',dispatchId:binding.dispatchId,candidateCommit:binding.candidateCommit,outcome:'succeeded',report:'Implemented the original dependency behavior.',changedPaths:['src/change.mjs']})}]}};
    const finalized=runtime.run(()=>finalizeNativeGoldfishHostReturn({root,runner:'claude',input:returned}));assert.equal(finalized.status,'authored-commit-recorded',JSON.stringify(finalized));
    assert.equal(finalized.delivery?.status,'integration-pending',JSON.stringify(finalized));assert.equal(finalized.delivery?.checkStatus?.verdict,'passed',JSON.stringify(finalized));
    const commit=message=>{assert.equal(spawnSync('git',['-C',root,'add','src/change.mjs','src/change.test.mjs']).status,0);assert.equal(spawnSync('git',['-C',root,'commit','-qm',message]).status,0);};
    const unchanged=runtime.run(()=>requalifyNativeGoldfishItemDelivery({root,pendingSha256:prepared.sha256}));assert.equal(unchanged.status,'unchanged',JSON.stringify(unchanged));assert.deepEqual(unchanged.executedCheckIds,[]);
    const forged=runtime.run(()=>requalifyNativeGoldfishItemDelivery({root,pendingSha256:prepared.sha256,evidence:{verdict:'passed'}}));assert.equal(forged.status,'refused');
    writeFileSync(join(root,'src/change.mjs'),"export const value='wrong after changed dependency';\n");commit('actual dependency change');
    const held=runtime.run(()=>integrateNativeGoldfishItemDelivery({root,pendingSha256:prepared.sha256}));assert.equal(held.status,'refused');assert.equal(held.reason,'native-item-impacted-dependency-check-required');
    const unauthorized=requalifyNativeGoldfishItemDelivery({root,pendingSha256:prepared.sha256});assert.equal(unauthorized.status,'refused');
    const failed=runtime.run(()=>requalifyNativeGoldfishItemDelivery({root,pendingSha256:prepared.sha256}));assert.equal(failed.status,'targeted-failed',JSON.stringify(failed));assert.deepEqual(failed.executedCheckIds,['criterion-one']);assert.deepEqual(failed.reusedCheckIds,['unaffected']);assert.equal(failed.revision,1);
    assert.deepEqual(runtime.run(()=>observeGovernedItemIntegrationReadiness({root})).integrated,[]);
    writeFileSync(join(root,'src/change.mjs'),"export const value='expected'; // same-owner dependency repair\n");commit('same item dependency repair');
    const repaired=runtime.run(()=>requalifyNativeGoldfishItemDelivery({root,pendingSha256:prepared.sha256}));assert.equal(repaired.status,'requalified',JSON.stringify(repaired));assert.equal(repaired.revision,2);assert.deepEqual(repaired.executedCheckIds,['criterion-one']);assert.deepEqual(repaired.reusedCheckIds,['unaffected']);
    const replay=runtime.run(()=>requalifyNativeGoldfishItemDelivery({root,pendingSha256:prepared.sha256}));assert.equal(replay.status,'unchanged');
    writeFileSync(join(root,'src/change.test.mjs'),"import test from 'node:test';test('weakened',()=>{});\n");commit('visible checker change');
    const weakened=runtime.run(()=>requalifyNativeGoldfishItemDelivery({root,pendingSha256:prepared.sha256}));assert.equal(weakened.status,'refused');assert.equal(weakened.reason,'native-item-check-source-amendment-required');
    writeFileSync(join(root,'src/change.test.mjs'),"import test from 'node:test';import assert from 'node:assert/strict';import {value} from './change.mjs';test('original criterion',()=>assert.equal(value,'expected'));\n");commit('retain original checker');
    const integrated=runtime.run(()=>integrateNativeGoldfishItemDelivery({root,pendingSha256:prepared.sha256}));assert.equal(integrated.status,'integrated',JSON.stringify(integrated));assert.deepEqual(runtime.run(()=>observeGovernedItemIntegrationReadiness({root})).integrated,['ITEM-AC-1']);
    const released=runtime.run(()=>requalifyNativeGoldfishItemDelivery({root,pendingSha256:prepared.sha256}));assert.equal(released.status,'refused');assert.equal(released.reason,'native-item-recheck-released-or-foreign');
  })},
  {id:'NGHS14',name:'same Source item extends its checked scope atomically without hiding collisions and real host adopts added paths',run:()=>fixture(({root,dependencies})=>{
    const controller=createGovernanceScopeController({hostStateRoot:join(root,'fixture-host')});const plan=controller.planDecision({rootDir:root,decision:'enroll',by:'fixture explicit course'});assert.equal(controller.applyDecision(plan,{activate:true,planSha256:plan.planSha256}).state,'active');
    mkdirSync(join(root,'src'),{recursive:true});writeFileSync(join(root,'src/additional.mjs'),"export const extra='expected';\n");writeFileSync(join(root,'src/blocked.mjs'),"export const blocked='expected';\n");
    writeFileSync(join(root,'src/additional.test.mjs'),"import test from 'node:test';import assert from 'node:assert/strict';import {extra} from './additional.mjs';test('additional checked dependency',()=>assert.equal(extra,'expected'));\n");
    const original=prepareApprovedItemCourseFixture({root}),repository=inspectSignedDescriptorCustodyRepository(root),runtime=createControlledMethodRuntimeFixture({repository,fixtureRoot:join(repository.commonDir,'agent-pipeline/controlled-method-fixtures/original-course'),sessionId:'original-course-owner'});
    initializeSessionAuthorityRegistry({repository},createSessionAuthorityParticipantPorts({repository}));
    const itemDelivery={schema:'pipeline.item-delivery-briefing.v1',sliceId:'ITEM-AC-1',itemId:'AC-1',criterionLocator:original.criterionLocator,checks:[{id:'criterion-one',path:'src/change.test.mjs',dependencies:['src/change.mjs','src/change.test.mjs']},{id:'additional',path:'src/additional.test.mjs',dependencies:['src/additional.mjs','src/additional.test.mjs','src/blocked.mjs']}]};
    const binding={...makeBinding({dispatchId:'DELIVER-AC-1',commit:original.candidate.commit,tree:original.candidate.tree}),schema:'pipeline.native-goldfish-host-briefing.v3',model:'sonnet',effort:'medium',itemDelivery};
    const input=toolInput('claude',{root,session:'native-session-one',toolUseId:'native-tool-one',binding});input.tool_input.prompt=input.tool_input.prompt.replace('host-commit:v1','host-commit:v3')+'\nSlice: ITEM-AC-1\nWrite scope: src/change.mjs\n';
    const prepared=runtime.run(()=>prepareNativeGoldfishHostState({root,runner:'claude',input}));assert.equal(prepared.ok,true,JSON.stringify(prepared));
    const queuePath=queueFile(root),queue=JSON.parse(readFileSync(queuePath,'utf8'));queue.slices.push({id:'OTHER',title:'Actual other live reservation',state:'ready',dependsOn:[],writeScope:['src/blocked.mjs'],tier:'implementor',commitMode:'diff-only',loadClass:'light',delivery:{itemId:'AC-2',criteria:['AC-2'],baseCommit:original.candidate.commit}});writeFileSync(queuePath,JSON.stringify(queue,null,2)+'\n');
    const otherBinding={...makeBinding({dispatchId:'OTHER',commit:original.candidate.commit,tree:original.candidate.tree}),allowedPaths:['src/blocked.mjs']};const otherInput=toolInput('claude',{root,session:'other-session',toolUseId:'other-tool',binding:otherBinding});otherInput.tool_input.prompt+='\nSlice: OTHER\nWrite scope: src/blocked.mjs\n';
    const otherPrepared=runtime.run(()=>prepareNativeGoldfishHostState({root,runner:'claude',input:otherInput}));assert.equal(otherPrepared.ok,true,JSON.stringify(otherPrepared));
    const prior=readFileSync(queuePath),amend=additionalPaths=>runtime.run(()=>amendNativeGoldfishItemWriteScope({root,pendingSha256:prepared.sha256,additionalPaths}));
    const unauthorized=amendNativeGoldfishItemWriteScope({root,pendingSha256:prepared.sha256,additionalPaths:['src/additional.mjs']});assert.equal(unauthorized.status,'refused');assert.deepEqual(readFileSync(queuePath),prior);
    const collision=amend(['src/blocked.mjs']);assert.equal(collision.status,'refused',JSON.stringify(collision));assert.equal(collision.reason,'item-delivery-scope-collision');assert.deepEqual(readFileSync(queuePath),prior);
    const outside=amend(['src/unexamined.mjs']);assert.equal(outside.reason,'native-item-scope-check-contract-amendment-required');
    for(const path of ['C:\\src\\additional.mjs','../additional.mjs','src/**'])assert.equal(amend([path]).status,'refused');
    const forged=runtime.run(()=>amendNativeGoldfishItemWriteScope({root,pendingSha256:prepared.sha256,additionalPaths:['src/additional.mjs'],approved:true}));assert.equal(forged.status,'refused');
    const changed=amend(['src/additional.mjs']);assert.equal(changed.status,'amended',JSON.stringify(changed));assert.equal(changed.pendingSha256,prepared.sha256);assert.equal(changed.revision,1);
    const registeredPostimage=readFileSync(queuePath);
    writeFileSync(queuePath,prior); // interruption after authenticated wider reservation, before queue publication
    assert.equal(runtime.run(()=>readNativeGoldfishPending({commonDir:repository.commonDir,runner:'claude',sessionId:'native-session-one',correlationId:'native-tool-one'})).ok,false);
    const recovered=amend(['src/additional.mjs']);assert.equal(recovered.status,'amended',JSON.stringify(recovered));assert.equal(recovered.revision,1);assert.deepEqual(readFileSync(queuePath),registeredPostimage);
    const readback=runtime.run(()=>readNativeGoldfishPending({commonDir:repository.commonDir,runner:'claude',sessionId:'native-session-one',correlationId:'native-tool-one'}));assert.equal(readback.ok,true,JSON.stringify(readback));assert.deepEqual(readback.state.binding.allowedPaths,['src/additional.mjs','src/change.mjs']);assert.equal(readback.sha256,prepared.sha256);
    assert.equal(amend(['src/additional.mjs']).status,'unchanged');
    const hidden=JSON.parse(readFileSync(queuePath,'utf8'));hidden.slices.find(row=>row.id==='ITEM-AC-1').writeScope=['src/change.mjs'];hidden.slices.push({id:'HIDDEN',title:'Cannot hide amended scope',state:'ready',dependsOn:[],writeScope:['src/additional.mjs'],tier:'implementor',commitMode:'diff-only',loadClass:'light',delivery:{itemId:'AC-3',criteria:['AC-3'],baseCommit:original.candidate.commit}});writeFileSync(queuePath,JSON.stringify(hidden,null,2)+'\n');
    const hiddenBinding={...makeBinding({dispatchId:'HIDDEN',commit:original.candidate.commit,tree:original.candidate.tree}),allowedPaths:['src/additional.mjs']},hiddenInput=toolInput('claude',{root,session:'hidden-session',toolUseId:'hidden-tool',binding:hiddenBinding});hiddenInput.tool_input.prompt+='\nSlice: HIDDEN\nWrite scope: src/additional.mjs\n';
    const denied=runtime.run(()=>prepareNativeGoldfishHostState({root,runner:'claude',input:hiddenInput}));assert.equal(denied.ok,false);assert.equal(denied.reason,'item-delivery-scope-collision',JSON.stringify(denied));hidden.slices=hidden.slices.filter(row=>row.id!=='HIDDEN');hidden.slices.find(row=>row.id==='ITEM-AC-1').writeScope=['src/additional.mjs','src/change.mjs'];writeFileSync(queuePath,JSON.stringify(hidden,null,2)+'\n');
    writeFileSync(join(root,'src/change.mjs'),"export const value='expected'; // original owner delivery\n");writeFileSync(join(root,'src/additional.mjs'),"export const extra='expected'; // genuinely amended checked path\n");
    const returned={...input,hook_event_name:'PostToolUse',tool_response:{status:'completed',resolvedModel:binding.model,content:[{type:'text',text:JSON.stringify({schema:'pipeline.native-goldfish-host-return.v1',dispatchId:binding.dispatchId,candidateCommit:binding.candidateCommit,outcome:'succeeded',report:'Original item with its authenticated expanded scope.',changedPaths:['src/additional.mjs','src/change.mjs']})}]}};
    const finalized=runtime.run(()=>finalizeNativeGoldfishHostReturn({root,runner:'claude',input:returned}));assert.equal(finalized.status,'authored-commit-recorded',JSON.stringify({finalized,readback:runtime.run(()=>readNativeGoldfishPending({commonDir:repository.commonDir,runner:'claude',sessionId:'native-session-one',correlationId:'native-tool-one'}))}));assert.equal(finalized.delivery?.checkStatus?.verdict,'passed',JSON.stringify(finalized));
    const integrated=runtime.run(()=>integrateNativeGoldfishItemDelivery({root,pendingSha256:prepared.sha256}));assert.equal(integrated.status,'integrated',JSON.stringify(integrated));assert.deepEqual(runtime.run(()=>observeGovernedItemIntegrationReadiness({root})).integrated,['ITEM-AC-1']);assert.equal(amend(['src/blocked.mjs']).status,'refused');
  })},
  {id:'NGHS15',name:'caller write-scope prose cannot exempt a writable Goldfish dispatch from governed item admission',run:()=>{
    for(const prompt of ['Write scope: none','**Write scope:** none','- Write scope: none','Write scope: src/file.mjs'])assert.equal(requiresGovernedItemAdmission({role:'goldfish',prompt}),true);
    for(const role of ['critic','advisor',null])assert.equal(requiresGovernedItemAdmission({role,prompt:'Write scope: none'}),false);
  }},
  {id:'NGHS16',name:'actual approved original criterion aliases cannot acquire another owner and independent queue preparation preserves first native return custody',run:()=>fixture(({root})=>{
    const controller=createGovernanceScopeController({hostStateRoot:join(root,'fixture-host')});const plan=controller.planDecision({rootDir:root,decision:'enroll',by:'fixture explicit course'});assert.equal(controller.applyDecision(plan,{activate:true,planSha256:plan.planSha256}).state,'active');
    mkdirSync(join(root,'src'),{recursive:true});for(const name of ['second','alias']){writeFileSync(join(root,`src/${name}.mjs`),"export const value='expected';\n");writeFileSync(join(root,`src/${name}.test.mjs`),`import test from 'node:test';import assert from 'node:assert/strict';import {value} from './${name}.mjs';test('separate examined dependency',()=>assert.equal(value,'expected'));\n`);}
    const original=prepareApprovedItemCourseFixture({root,additionalCriteria:[{id:'AC-2',text:'The separate dependency returns expected bytes.'}]}),repository=inspectSignedDescriptorCustodyRepository(root),runtime=createControlledMethodRuntimeFixture({repository,fixtureRoot:join(repository.commonDir,'agent-pipeline/controlled-method-fixtures/original-course'),sessionId:'original-course-owner'});
    initializeSessionAuthorityRegistry({repository},createSessionAuthorityParticipantPorts({repository}));
    const launch=(id,itemId,locator,path,correlation)=>{const itemDelivery={schema:'pipeline.item-delivery-briefing.v1',sliceId:id,itemId,criterionLocator:locator,checks:[{id:'original-criterion',path:`src/${path}.test.mjs`,dependencies:[`src/${path}.mjs`,`src/${path}.test.mjs`]}]};const binding={...makeBinding({dispatchId:id,commit:original.candidate.commit,tree:original.candidate.tree}),allowedPaths:[`src/${path}.mjs`],schema:'pipeline.native-goldfish-host-briefing.v3',model:'sonnet',effort:'medium',itemDelivery};const input=toolInput('claude',{root,session:`session-${id}`,toolUseId:correlation,binding});input.tool_input.prompt=input.tool_input.prompt.replace('host-commit:v1','host-commit:v3')+`\nSlice: ${id}\nWrite scope: src/${path}.mjs\n`;return {input,binding,prepared:runtime.run(()=>prepareNativeGoldfishHostState({root,runner:'claude',input}))};};
    const first=launch('FIRST','AC-1',original.criterionLocator,'change','first-tool');assert.equal(first.prepared.ok,true,JSON.stringify(first.prepared));
    // D205: disjoint scopes admitted, PO 2026-10-30. The alias binds the same criterion as FIRST under another item label; its write scope is disjoint, so it runs at the same time (PF-66 once refused it).
    const alias=launch('ALIAS','ALIAS-LABEL',original.criterionLocator,'alias','alias-tool');assert.equal(alias.prepared.ok,true,JSON.stringify(alias.prepared));
    // The same criterion with a write scope that overlaps FIRST's is still refused: the queue ordering holds it behind FIRST (NGHS07 and NGHS45 pin the scope collision at the reservation check).
    const overlapping=launch('OVERLAP','OVERLAP-LABEL',original.criterionLocator,'change','overlap-tool');assert.equal(overlapping.prepared.ok,false);assert.equal(overlapping.prepared.code,'NGHS-ITEM-INTEGRATION-DEPENDENCY-HELD',JSON.stringify(overlapping.prepared));
    const second=launch('SECOND','AC-2',original.criterionLocators['AC-2'],'second','second-tool');assert.equal(second.prepared.ok,true,JSON.stringify(second.prepared));
    const readback=runtime.run(()=>readNativeGoldfishPending({commonDir:repository.commonDir,runner:'claude',sessionId:'session-FIRST',correlationId:'first-tool'}));assert.equal(readback.ok,true,JSON.stringify(readback));assert.equal(readback.sha256,first.prepared.sha256);
    // Only runtime metadata gained rows; the first item's original approved
    // criterion/checks/scope and all other untracked baseline bytes stay bound.
    const queuePath=queueFile(root),queue=JSON.parse(readFileSync(queuePath,'utf8')),tampered=structuredClone(queue);tampered.slices.find(row=>row.id==='FIRST').delivery.checks[0].dependencies=['src/alias.mjs'];writeFileSync(queuePath,JSON.stringify(tampered,null,2)+'\n');assert.equal(runtime.run(()=>readNativeGoldfishPending({commonDir:repository.commonDir,runner:'claude',sessionId:'session-FIRST',correlationId:'first-tool'})).ok,false);writeFileSync(queuePath,JSON.stringify(queue,null,2)+'\n');
    writeFileSync(join(root,'src/change.mjs'),"export const value='expected'; // independently delivered first item\n");
    const returned={...first.input,hook_event_name:'PostToolUse',tool_response:{status:'completed',resolvedModel:first.binding.model,content:[{type:'text',text:JSON.stringify({schema:'pipeline.native-goldfish-host-return.v1',dispatchId:first.binding.dispatchId,candidateCommit:first.binding.candidateCommit,outcome:'succeeded',report:'First original outcome; second admitted separately.',changedPaths:['src/change.mjs']})}]}};
    const finalized=runtime.run(()=>finalizeNativeGoldfishHostReturn({root,runner:'claude',input:returned}));assert.equal(finalized.status,'authored-commit-recorded',JSON.stringify(finalized));assert.equal(finalized.delivery?.checkStatus?.verdict,'passed');assert.equal(runtime.run(()=>integrateNativeGoldfishItemDelivery({root,pendingSha256:first.prepared.sha256})).status,'integrated');
    const inventory=runtime.run(()=>inspectNativeGoldfishItemDelivery({root}));assert.equal(inventory.items.find(row=>row.itemId==='AC-2').phase,'active','another admitted item remains held and cannot be called completed');
  })},

  {id:'NGHS17',name:'two genuine original items author simultaneously and return in either order without admitting unowned dirty paths or HEAD advances',run:()=>{
    for(const order of [['LEFT','RIGHT'],['RIGHT','LEFT']])fixture(({root})=>{
      const controller=createGovernanceScopeController({hostStateRoot:join(root,'fixture-host')}),plan=controller.planDecision({rootDir:root,decision:'enroll',by:'fixture explicit original course'});assert.equal(controller.applyDecision(plan,{activate:true,planSha256:plan.planSha256}).state,'active');
      mkdirSync(join(root,'src'),{recursive:true});writeFileSync(join(root,'src/second.mjs'),"export const value='expected';\n");writeFileSync(join(root,'src/second.test.mjs'),"import test from 'node:test';import assert from 'node:assert/strict';import {value} from './second.mjs';test('second original criterion',()=>assert.equal(value,'expected'));\n");
      if(order[0]==='RIGHT'){mkdirSync(join(root,'specs/unit'),{recursive:true});writeFileSync(join(root,'specs/unit/slice-queue.json'),JSON.stringify({schema:'pipeline.slice-queue.v1',feature:'unit',slices:[]},null,2)+'\n');}
      const original=prepareApprovedItemCourseFixture({root,additionalCriteria:[{id:'AC-2',text:'The independent second dependency returns expected bytes.'}]}),repository=inspectSignedDescriptorCustodyRepository(root),runtime=createControlledMethodRuntimeFixture({repository,fixtureRoot:join(repository.commonDir,'agent-pipeline/controlled-method-fixtures/parallel-original'),sessionId:'parallel-original-owner'});
      initializeSessionAuthorityRegistry({repository},createSessionAuthorityParticipantPorts({repository}));
      const items={};
      for(const [id,path,locator] of [['LEFT','change',original.criterionLocator],['RIGHT','second',original.criterionLocators['AC-2']]]){
        const itemDelivery={schema:'pipeline.item-delivery-briefing.v1',sliceId:id,itemId:id,criterionLocator:locator,checks:[{id:'original-criterion',path:`src/${path}.test.mjs`,dependencies:[`src/${path}.mjs`,`src/${path}.test.mjs`]}]},binding={...makeBinding({dispatchId:id,commit:original.candidate.commit,tree:original.candidate.tree}),allowedPaths:[`src/${path}.mjs`],schema:'pipeline.native-goldfish-host-briefing.v3',model:'sonnet',effort:'medium',itemDelivery};
        const input=toolInput('claude',{root,session:`session-${id}`,toolUseId:`tool-${id}`,binding});input.tool_input.prompt=input.tool_input.prompt.replace('host-commit:v1','host-commit:v3')+`\nSlice: ${id}\nWrite scope: src/${path}.mjs\n`;
        const prepared=runtime.run(()=>prepareNativeGoldfishHostState({root,runner:'claude',input}));assert.equal(prepared.ok,true,JSON.stringify(prepared));items[id]={binding,input,prepared,path};
      }
      for(const item of Object.values(items))writeFileSync(join(root,`src/${item.path}.mjs`),`export const value='expected'; // ${item.binding.dispatchId} simultaneous author\n`);
      const returned=id=>{const item=items[id];return {...item.input,hook_event_name:'PostToolUse',tool_response:{status:'completed',resolvedModel:item.binding.model,content:[{type:'text',text:JSON.stringify({schema:'pipeline.native-goldfish-host-return.v1',dispatchId:id,candidateCommit:item.binding.candidateCommit,outcome:'succeeded',report:'Genuine independent approved item completed.',changedPaths:[`src/${item.path}.mjs`]})}]}};};
      const originalPending=runtime.run(()=>readNativeGoldfishPending({commonDir:repository.commonDir,runner:'claude',sessionId:`session-${order[0]}`,correlationId:`tool-${order[0]}`}));
      const priorStrict=assessAgyHostCommit({baseline:{...originalPending.state.baseline,schema:'pipeline.agy-host-commit-baseline.v1'},final:{changedPaths:[`src/${items[order[0]].path}.mjs`]},allowedPaths:[`src/${items[order[0]].path}.mjs`]});assert.equal(priorStrict.code,'AGY-HOST-COMMIT-PATH-MISMATCH','unchanged strict baseline examiner demonstrates the actual previously blocked simultaneous product edits');
      writeFileSync(join(root,'unowned.txt'),'not owned by any retained original item');
      const rejected=runtime.run(()=>finalizeNativeGoldfishHostReturn({root,runner:'claude',input:returned(order[0])}));assert.notEqual(rejected.status,'authored-commit-recorded');assert.equal(spawnSync('git',['-C',root,'rev-parse','HEAD'],{encoding:'utf8'}).stdout.trim(),original.candidate.commit,'unowned dirty path cannot advance HEAD');rmSync(join(root,'unowned.txt'));
      const first=runtime.run(()=>finalizeNativeGoldfishHostReturn({root,runner:'claude',input:returned(order[0])}));assert.equal(first.status,'authored-commit-recorded',JSON.stringify(first));assert.equal(first.delivery.checkStatus.verdict,'passed');
      assert.equal(readFileSync(join(root,`src/${items[order[1]].path}.mjs`),'utf8').includes('simultaneous author'),true,'other genuine owner dirty product remains untouched');
      const second=runtime.run(()=>finalizeNativeGoldfishHostReturn({root,runner:'claude',input:returned(order[1])}));assert.equal(second.status,'authored-commit-recorded',JSON.stringify(second));assert.equal(second.delivery.checkStatus.verdict,'passed');assert.equal(spawnSync('git',['-C',root,'rev-parse',`${second.commit}^`],{encoding:'utf8'}).stdout.trim(),first.commit,'second parent is actual Source-authored first return');
      for(const id of order)assert.equal(runtime.run(()=>integrateNativeGoldfishItemDelivery({root,pendingSha256:items[id].prepared.sha256})).status,'integrated');
      if(order[0]==='RIGHT'){assert.equal(JSON.parse(spawnSync('git',['-C',root,'show','HEAD:specs/unit/slice-queue.json'],{encoding:'utf8'}).stdout).schema,'pipeline.slice-queue.v1','host product commits never stage governed queue metadata');assert.equal(JSON.parse(readFileSync(queueFile(root),'utf8')).schema,'pipeline.slice-queue.v2','authenticated course writer migrated tracked runtime queue in place');}
    });
  }},

  // C72b F1 (AC-264): a sibling's host commit carries its own RED evidence file (C72 W4-S3). That commit is the sibling's own, so a later sibling's host commit, and a dispatch admitted after it,
  // are not refused native-concurrent-foreign-observation. The control assertions prove the RED file really rode in the first commit, so the case cannot pass for the wrong reason.
  { id: "NGHS17B", name: "C72b F1: the second sibling's host commit lands after the first sibling's host commit carried its own RED evidence file", run: () => fixture(({ root }) => {
    const { runtime, items } = d177Setup(root), red = (id) => `evidence/${id}-red-evidence.txt`;
    const returned = (id) => { const item = items[id]; return { ...item.input, hook_event_name: "PostToolUse", tool_response: { status: "completed", resolvedModel: item.binding.model, content: [{ type: "text", text: JSON.stringify({ schema: "pipeline.native-goldfish-host-return.v1", dispatchId: id, candidateCommit: item.binding.candidateCommit, outcome: "succeeded", report: "F1 fixture return.", changedPaths: [`src/${item.path}.mjs`] }) }] } }; };
    mkdirSync(join(root, "evidence"), { recursive: true });
    for (const id of ["LEFT", "RIGHT"]) { writeFileSync(join(root, red(id)), `RED output of ${id}\n`); writeFileSync(join(root, `src/${items[id].path}.mjs`), `export const value='expected'; // F1 ${id}\n`); }
    const files = (commit) => spawnSync("git", ["-C", root, "show", "--name-only", "--format=", commit], { encoding: "utf8" }).stdout.split("\n").filter(Boolean).sort();
    const first = runtime.run(() => finalizeNativeGoldfishHostReturn({ root, runner: "claude", input: returned("LEFT") }));
    assert.equal(first.status, "authored-commit-recorded", JSON.stringify(first));
    assert.deepEqual(files(first.commit), [red("LEFT"), "src/change.mjs"], "control: the first host commit carries its own RED evidence file");
    const second = runtime.run(() => finalizeNativeGoldfishHostReturn({ root, runner: "claude", input: returned("RIGHT") }));
    assert.equal(second.status, "authored-commit-recorded", JSON.stringify(second));
    assert.deepEqual(files(second.commit), [red("RIGHT"), "src/second.mjs"], "the second host commit carries its own RED evidence file");
    assert.equal(spawnSync("git", ["-C", root, "rev-parse", `${second.commit}^`], { encoding: "utf8" }).stdout.trim(), first.commit, "the second host commit rides on the first sibling's host commit");
  }) },
  { id: "NGHS17C", name: "C72b F1: a dispatch admitted after a sibling's host commit that carried its RED evidence file is admitted", run: () => fixture(({ root }) => {
    const { original, runtime } = d177Setup(root, false), red = "evidence/LEFT-red-evidence.txt";
    const left = d177Item(runtime, root, original, "LEFT", "change", original.criterionLocator); assert.equal(left.prepared.ok, true, JSON.stringify(left.prepared));
    mkdirSync(join(root, "evidence"), { recursive: true });
    writeFileSync(join(root, red), "RED output of LEFT\n"); writeFileSync(join(root, "src/change.mjs"), "export const value='expected'; // F1 LEFT\n");
    const stopped = runtime.run(() => finalizeNativeGoldfishHostReturn({ root, runner: "claude", input: { ...left.input, hook_event_name: "PostToolUse", tool_response: { status: "completed", resolvedModel: left.binding.model, content: [{ type: "text", text: JSON.stringify({ schema: "pipeline.native-goldfish-host-return.v1", dispatchId: "LEFT", candidateCommit: left.binding.candidateCommit, outcome: "succeeded", report: "F1 fixture return.", changedPaths: ["src/change.mjs"] }) }] } } }));
    assert.equal(stopped.status, "authored-commit-recorded", JSON.stringify(stopped));
    assert.deepEqual(spawnSync("git", ["-C", root, "show", "--name-only", "--format=", stopped.commit], { encoding: "utf8" }).stdout.split("\n").filter(Boolean).sort(), [red, "src/change.mjs"], "control: the sibling's host commit carries its own RED evidence file");
    const head = spawnSync("git", ["-C", root, "rev-parse", "HEAD^{commit}", "HEAD^{tree}"], { encoding: "utf8" }).stdout.trim().split("\n");
    const itemDelivery = { schema: "pipeline.item-delivery-briefing.v1", sliceId: "RIGHT", itemId: "RIGHT", criterionLocator: original.criterionLocators["AC-2"], checks: [{ id: "original-criterion", path: "src/second.test.mjs", dependencies: ["src/second.mjs", "src/second.test.mjs"] }] };
    const binding = { ...makeBinding({ dispatchId: "RIGHT", commit: head[0], tree: head[1] }), allowedPaths: ["src/second.mjs"], schema: "pipeline.native-goldfish-host-briefing.v3", model: "sonnet", effort: "medium", itemDelivery };
    const input = toolInput("claude", { root, session: "session-RIGHT", toolUseId: "tool-RIGHT", binding });
    input.tool_input.prompt = input.tool_input.prompt.replace("host-commit:v1", "host-commit:v3") + "\nSlice: RIGHT\nWrite scope: src/second.mjs\n";
    const prepared = runtime.run(() => prepareNativeGoldfishHostState({ root, runner: "claude", input }));
    assert.equal(prepared.ok, true, JSON.stringify(prepared));
    writeFileSync(join(root, "src/second.mjs"), "export const value='expected'; // F1 RIGHT\n");
    const second = runtime.run(() => finalizeNativeGoldfishHostReturn({ root, runner: "claude", input: { ...input, hook_event_name: "PostToolUse", tool_response: { status: "completed", resolvedModel: binding.model, content: [{ type: "text", text: JSON.stringify({ schema: "pipeline.native-goldfish-host-return.v1", dispatchId: "RIGHT", candidateCommit: binding.candidateCommit, outcome: "succeeded", report: "F1 fixture return.", changedPaths: ["src/second.mjs"] }) }] } } }));
    assert.equal(second.status, "authored-commit-recorded", JSON.stringify(second));
  }) },

  {id:'NGHS18',name:'native concurrency rejects fabricated foreign authority, expired custody, aliased roots, other repositories and unauthenticated HEAD commits',run:()=>fixture(({root})=>{
    const controller=createGovernanceScopeController({hostStateRoot:join(root,'fixture-host')}),plan=controller.planDecision({rootDir:root,decision:'enroll',by:'fixture explicit original course'});assert.equal(controller.applyDecision(plan,{activate:true,planSha256:plan.planSha256}).state,'active');
    const original=prepareApprovedItemCourseFixture({root}),repository=inspectSignedDescriptorCustodyRepository(root),runtime=createControlledMethodRuntimeFixture({repository,fixtureRoot:join(repository.commonDir,'agent-pipeline/controlled-method-fixtures/concurrent-negatives'),sessionId:'concurrent-original-owner'});initializeSessionAuthorityRegistry({repository},createSessionAuthorityParticipantPorts({repository}));
    const itemDelivery={schema:'pipeline.item-delivery-briefing.v1',sliceId:'ONLY',itemId:'ONLY',criterionLocator:original.criterionLocator,checks:[{id:'original-criterion',path:'src/change.test.mjs',dependencies:['src/change.mjs','src/change.test.mjs']}]},binding={...makeBinding({dispatchId:'ONLY',commit:original.candidate.commit,tree:original.candidate.tree}),allowedPaths:['src/change.mjs'],schema:'pipeline.native-goldfish-host-briefing.v3',model:'sonnet',effort:'medium',itemDelivery},input=toolInput('claude',{root,session:'only-session',toolUseId:'only-tool',binding});input.tool_input.prompt=input.tool_input.prompt.replace('host-commit:v1','host-commit:v3')+'\nSlice: ONLY\nWrite scope: src/change.mjs\n';
    const prepared=runtime.run(()=>prepareNativeGoldfishHostState({root,runner:'claude',input}));assert.equal(prepared.ok,true,JSON.stringify(prepared));
    const pending=runtime.run(()=>readNativeGoldfishPending({commonDir:repository.commonDir,runner:'claude',sessionId:'only-session',correlationId:'only-tool'}));
    assert.throws(()=>assessSourceOwnedNativeHostCommit({baseline:pending.state.baseline,final:{changedPaths:['src/change.mjs']},allowedPaths:['src/change.mjs'],authority:{foreignPaths:['unowned.txt'],parentCommit:original.candidate.commit}}));
    assert.throws(()=>withSourceOwnedNativeConcurrentCommit({root,pendingSha256:prepared.sha256},()=>{}),'an unauthenticated caller cannot acquire the Source mutex authority');
    let expired;const alias=join(root,'alias-root');symlinkSync(root,alias,'dir');
    runtime.run(()=>withSourceOwnedNativeConcurrentCommit({root,pendingSha256:prepared.sha256},authority=>{expired=authority;assert.throws(()=>inspectSourceOwnedNativeConcurrentAuthority(authority,{root:alias}));assert.throws(()=>inspectSourceOwnedNativeConcurrentAuthority(authority,{root:join(root,'other-repository')}));assert.equal(inspectSourceOwnedNativeConcurrentAuthority(authority,{root}).parentCommit,original.candidate.commit);}));rmSync(alias);
    assert.throws(()=>inspectSourceOwnedNativeConcurrentAuthority(expired,{root}),'the borrowed authority expires when its actual boundary returns');
    const originalRef=spawnSync('git',['-C',root,'symbolic-ref','HEAD'],{encoding:'utf8'}).stdout.trim();assert.equal(spawnSync('git',['-C',root,'update-ref','refs/heads/aliased-primary',original.candidate.commit]).status,0);assert.equal(spawnSync('git',['-C',root,'symbolic-ref','HEAD','refs/heads/aliased-primary']).status,0);
    assert.throws(()=>runtime.run(()=>withSourceOwnedNativeConcurrentCommit({root,pendingSha256:prepared.sha256},()=>{})),error=>error.reason==='native-concurrent-reference-drift','an alias branch with equal commit cannot replace the admitted primary ref');assert.equal(spawnSync('git',['-C',root,'symbolic-ref','HEAD',originalRef]).status,0);
    // C19K-W246 (QG-04, restated in place): an unproven commit on a path outside the slice's scope, checks and dependencies is now accepted
    // as a disjoint advance (NGSP9B pins that); the unauthenticated foreign change therefore touches the slice's own write scope here, which
    // must still refuse, now by the more specific reason the rebind route names (native-concurrent-advance-touches-scope).
    writeFileSync(join(root,'src','change.mjs'),'export const unauthenticated = true;\n');assert.equal(spawnSync('git',['-C',root,'add','src/change.mjs']).status,0);assert.equal(spawnSync('git',['-C',root,'commit','-qm','unauthenticated foreign change']).status,0);
    assert.throws(()=>runtime.run(()=>withSourceOwnedNativeConcurrentCommit({root,pendingSha256:prepared.sha256},()=>{})),error=>error.reason==='native-concurrent-advance-touches-scope','HEAD ancestry alone cannot substitute for a genuine Source return on the slice\'s own paths');
  })},


  {id:'NGHS19',name:'closed native v2 requires delivery even after additive v3 and canonical fixtures remain inside their actual outer Git checkout',run:()=>fixture(({root})=>{
    const parent=nativeContractFixtureParent(),outerRepository=nativeContractFixtureRepositoryRoot();assert.equal(parent,join(outerRepository,'scratch','native-goldfish-contract-fixtures'));assert.notEqual(outerRepository,root);assert.ok(root.startsWith(join(parent,'native-goldfish-host-state-')));
    const cwd=process.cwd();process.chdir(root);try{assert.equal(nativeContractFixtureParent(),parent,'fixture parent binds actual module Git checkout, not caller cwd');assert.equal(nativeContractFixtureRepositoryRoot(),outerRepository);}finally{process.chdir(cwd);}
    const controller=createGovernanceScopeController({hostStateRoot:join(root,'fixture-host')}),plan=controller.planDecision({rootDir:root,decision:'enroll',by:'fixture original selection'});assert.equal(controller.applyDecision(plan,{activate:true,planSha256:plan.planSha256}).state,'active');
    const original=prepareApprovedItemCourseFixture({root}),repository=inspectSignedDescriptorCustodyRepository(root),runtime=createControlledMethodRuntimeFixture({repository,fixtureRoot:join(repository.commonDir,'agent-pipeline/controlled-method-fixtures/closed-native-v2'),sessionId:'closed-native-v2-owner'});
    const ports=createSessionAuthorityParticipantPorts({repository});initializeSessionAuthorityRegistry({repository},ports);
    const itemDelivery={schema:'pipeline.item-delivery-briefing.v1',sliceId:'ITEM-AC-1',itemId:'AC-1',criterionLocator:original.criterionLocator,checks:[{id:'original-criterion',path:'src/change.test.mjs',dependencies:['src/change.mjs','src/change.test.mjs']}]};
    const binding={...makeBinding({dispatchId:'ITEM-AC-1',commit:original.candidate.commit,tree:original.candidate.tree}),allowedPaths:['src/change.mjs'],schema:'pipeline.native-goldfish-host-briefing.v3',model:'sonnet',effort:'medium',itemDelivery},input=toolInput('claude',{root,session:'closed-v2-session',toolUseId:'closed-v2-tool',binding});input.tool_input.prompt=input.tool_input.prompt.replace('host-commit:v1','host-commit:v3')+'\nSlice: ITEM-AC-1\nWrite scope: src/change.mjs\n';
    const prepared=runtime.run(()=>prepareNativeGoldfishHostState({root,runner:'claude',input}));assert.equal(prepared.ok,true,JSON.stringify(prepared));
    const pendingPath=join(repository.commonDir,prepared.path),originalBytes=readFileSync(pendingPath),state=JSON.parse(originalBytes);assert.equal(state.schema,'pipeline.native-goldfish-host-state.v2');assert.ok(state.delivery);
    const port=ports.find(row=>row.producerId==='native-goldfish').port;
    assert.doesNotThrow(()=>port.readBaseline());
    try {
      for(const disposition of ['missing','null']) {
        const damaged={...state};if(disposition==='missing')delete damaged.delivery;else damaged.delivery=null;
        writeFileSync(pendingPath,JSON.stringify(damaged)+'\n');
        assert.throws(()=>port.readBaseline(),error=>error.reason==='native-item-delivery-shape',`${disposition} delivery must fail the original closed v2 shape before any Source recovery`);
        writeFileSync(pendingPath,originalBytes);assert.doesNotThrow(()=>port.readBaseline(),'restoring the original authenticated bytes restores original readiness');
      }
    } finally {writeFileSync(pendingPath,originalBytes);}
  })},

  {id:'NGHS20',name:'T6-A Claude hook-observed session owner lets governed admission create the queue only inside its own entered scope',run:()=>fixture(({root})=>{
    const controller=createGovernanceScopeController({hostStateRoot:join(root,'fixture-host')});const plan=controller.planDecision({rootDir:root,decision:'enroll',by:'fixture explicit course'});assert.equal(controller.applyDecision(plan,{activate:true,planSha256:plan.planSha256}).state,'active');
    const original=prepareApprovedItemCourseFixture({root});
    const repository=inspectSignedDescriptorCustodyRepository(root);
    initializeSessionAuthorityRegistry({repository},createSessionAuthorityParticipantPorts({repository}));
    const itemDelivery={schema:'pipeline.item-delivery-briefing.v1',sliceId:'ITEM-AC-1',itemId:'AC-1',criterionLocator:original.criterionLocator,checks:[{id:'criterion-one',path:'src/change.test.mjs',dependencies:['src/change.mjs','src/change.test.mjs']}]};
    const prepare=()=>prepareGovernedItemQueue({root,itemDelivery,candidate:original.candidate,writeScope:['src/change.mjs']});
    const sessionId='0f6c2c1e-5b7a-4d1e-9a3b-7c2d1e0f9a8b',queuePath=queueFile(root);
    try {
      // Original behavior: a hook process has no in-process requester, so admission refuses.
      const unbound=prepare();assert.equal(unbound.status,'refused',JSON.stringify(unbound));assert.equal(unbound.reason,'item-course-requester-unavailable');assert.equal(existsSync(queuePath),false);
      assert.equal(nativeManagedCurrentOwner(repository).association.state,'unbound');
      // Unusable hook identity binds nothing.
      assert.equal(enterClaudeHookSessionOwner({root,input:{session_id:'../escape'}}),false);assert.equal(prepare().reason,'item-course-requester-unavailable');
      // A different repository root never binds this repository.
      const foreign=mkdtempSync(join(nativeContractFixtureParent(),'claude-hook-foreign-'));
      try { assert.equal(enterClaudeHookSessionOwner({root:foreign,input:{session_id:sessionId}}),true);assert.equal(readClaudeHookSessionOwner({repository}),null);assert.equal(nativeManagedCurrentOwner(repository).association.state,'unbound'); }
      finally { rmSync(foreign,{recursive:true,force:true}); }
      // Own entered scope: a private descriptor is created once and admission proceeds.
      assert.equal(enterClaudeHookSessionOwner({root,input:{session_id:sessionId}}),true);
      const owner=nativeManagedCurrentOwner(repository);assert.equal(owner.association.state,'bound',JSON.stringify(owner));
      assert.equal(owner.association.target.sessionId,`claude-${sessionId}`);assert.equal(owner.assurance,'physical-readback');assert.equal(owner.ownerSource,CLAUDE_HOOK_SESSION_OWNER_SOURCE);
      const descriptor=JSON.parse(readFileSync(join(repository.commonDir,'agent-pipeline/session-descriptors/active',`claude-${sessionId}.json`),'utf8'));
      assert.equal(descriptor.ownerRuntime,null,'transient hook process records no owner pid');
      assert.deepEqual(nativeManagedCurrentOwner(repository).association,owner.association,'a later read reuses the same descriptor and nonce');
      const created=prepare();assert.equal(created.status,'required',JSON.stringify(created));assert.equal(created.queue.slices[0].id,'ITEM-AC-1');assert.equal(created.queue.slices[0].delivery.criteria[0],'AC-1');
      // Approval/criterion binding is unchanged by the owner source.
      const wrong=prepareGovernedItemQueue({root,itemDelivery:{...itemDelivery,criterionLocator:{...original.criterionLocator,sourceSha256:'f'.repeat(64)}},candidate:original.candidate,writeScope:['src/change.mjs']});assert.equal(wrong.status,'refused');
      // Leaving the scope restores the original refusal.
      leaveClaudeHookSessionOwner();assert.equal(nativeManagedCurrentOwner(repository).association.state,'unbound');
    } finally { leaveClaudeHookSessionOwner(); }
  })},

  {id:'NGHS21',name:'approved feature without a slice queue reports a typed absent course naming the course writer, while an unsafe queue file still fails closed',run:()=>fixture(({root})=>{
    const controller=createGovernanceScopeController({hostStateRoot:join(root,'fixture-host')});
    const plan=controller.planDecision({rootDir:root,decision:'enroll',by:'fixture explicit selection'});
    assert.equal(controller.applyDecision(plan,{activate:true,planSha256:plan.planSha256}).state,'active');
    mkdirSync(join(root,'.claude'));mkdirSync(join(root,'specs/unit'),{recursive:true});
    writeFileSync(join(root,'.claude/pipeline.yaml'),'schema: pipeline.manifest.v0\n');
    writeFileSync(join(root,'.claude/pipeline-state.json'),JSON.stringify({schema:'pipeline.state.v0',activeFeature:{id:'unit',planPath:'specs/unit/plan.md',phase:'implementation'},planApproved:true}));
    const absent=resolveGovernedItemQueue({root});
    assert.equal(absent.status,'refused');assert.equal(absent.code,'SQ-DELIVERY-COURSE-ABSENT');
    // QG-04 restated (G20-62, Codex greenfield 2026-11-08): the repair named the internal course writer, an agent called it from
    // a script and was refused outside an admission. It now names the executable route that writes the course: build the first
    // item's briefing and dispatch it natively; the internal function name must not appear as an instruction.
    assert.match(absent.repair,/dispatch-briefing\.mjs build/u);
    assert.match(absent.repair,/dispatch admission writes it/u);
    assert.doesNotMatch(absent.repair,/prepareGovernedItemQueue/u);
    symlinkSync(join(root,'nowhere.json'),join(root,'specs/unit/slice-queue.json'));
    const unsafe=resolveGovernedItemQueue({root});
    assert.equal(unsafe.status,'refused');assert.equal(unsafe.code,'SQ-DELIVERY-STATE-UNAVAILABLE');
  })},

  {id:'NGHS22',name:'accepted criterion parser binds numbered and R-n rows of a two-column table under a German acceptance heading and keeps fail-closed boundaries',run:()=>{
    const critic='The package must receive a passing verdict from an independent critic before acceptance.';
    const locate=(text,cell)=>{
      const bytes=Buffer.from(text),start=bytes.indexOf(Buffer.from(cell));assert.ok(start>=0);
      return {bytes,locator:{schema:'pipeline.critic-criterion-locator.v1',sourcePath:'specs/unit/spec.md',sourceSha256:createHash('sha256').update(bytes).digest('hex'),
        criterionId:'',startByte:start,endByte:start+Buffer.byteLength(cell),excerptSha256:createHash('sha256').update(cell).digest('hex')}};
    };
    const parse=(text,cell,criterionId)=>{
      const {bytes,locator}=locate(text,cell);
      return parseAcceptedCriticCriterion({sourceBytes:bytes,locator:{...locator,criterionId},packageContext:{featureId:'unit',sourceBindings:[{path:'specs/unit/spec.md',sha256:locator.sourceSha256,role:'spec'}]}});
    };
    const german=`# Spezifikation\n\n## Abnahmekriterien\n\n| # | Kriterium |\n|---|---|\n| 1 | ${critic} |\n| R-2 | Die Anzeige ist lesbar. |\n`;
    const numbered=parse(german,critic,'AC-1');
    assert.equal(numbered.status,'explicit-actual-independent-pass',JSON.stringify(numbered));
    const requirement=parse(german,'Die Anzeige ist lesbar.','AC-2');
    assert.equal(requirement.status,'no-explicit-criterion',JSON.stringify(requirement));
    // A non-normative heading, a duplicate numbering and a wrong locator never bind.
    assert.equal(parse(german.replace('## Abnahmekriterien','## Beispiele'),critic,'AC-1').status,'unsupported-or-ambiguous');
    assert.equal(parse(german.replace('| R-2 |','| R-1 |'),critic,'AC-1').status,'unsupported-or-ambiguous');
    assert.equal(parse(german,critic,'AC-2').status,'unsupported-or-ambiguous');
    // The existing English three-column form keeps working.
    const english=`# Spec\n\n## Acceptance criteria\n\n| # | Criterion | Evidence |\n|---|---|---|\n| AC-1 | ${critic} | review |\n`;
    assert.equal(parse(english,critic,'AC-1').status,'explicit-actual-independent-pass');
  }},

  {id:'NGHS23',name:'a delivery course larger than 1 MiB stays readable, and one beyond the shared slice-queue bound is refused with its own typed code',run:()=>fixture(({root})=>{
    const controller=createGovernanceScopeController({hostStateRoot:join(root,'fixture-host')});
    const plan=controller.planDecision({rootDir:root,decision:'enroll',by:'fixture explicit selection'});
    assert.equal(controller.applyDecision(plan,{activate:true,planSha256:plan.planSha256}).state,'active');
    mkdirSync(join(root,'.claude'));mkdirSync(join(root,'specs/unit'),{recursive:true});
    writeFileSync(join(root,'.claude/pipeline.yaml'),'schema: pipeline.manifest.v0\n');
    writeFileSync(join(root,'.claude/pipeline-state.json'),JSON.stringify({schema:'pipeline.state.v0',activeFeature:{id:'unit',planPath:'specs/unit/plan.md',phase:'implementation'},planApproved:true}));
    // QG-04 (AC-108): this case seeds a handover-only repository, so it keeps writing the tracked handover path; the read rule reads it byte-identical.
    const queuePath=join(root,'specs/unit/slice-queue.json');
    const body=JSON.stringify({schema:'pipeline.slice-queue.v2',feature:'unit',slices:[]});
    writeFileSync(queuePath,`{${' '.repeat(1024*1024+4096)}${body.slice(1)}`,{mode:0o600});
    const large=resolveGovernedItemQueue({root});
    assert.equal(large.status,'required',JSON.stringify(large));
    writeFileSync(queuePath,`{${' '.repeat(SLICE_QUEUE_MAX_BYTES)}${body.slice(1)}`,{mode:0o600});
    const oversized=resolveGovernedItemQueue({root});
    assert.equal(oversized.status,'refused');assert.equal(oversized.code,'SQ-DELIVERY-QUEUE-TOO-LARGE');
    assert.match(oversized.repair,/slice-queue size bound/u);
  })},

  { id: "NGHS24", name: "an explicit Claude run_in_background: true is admitted only with the strictly-boolean SubagentStop completion-route fact; every other launch is unchanged", run: () => fixture(({ root, commit, tree, dependencies }) => {
    const commonDir = join(root, ".git");
    const stateDirectory = join(commonDir, "agent-pipeline", "run", "native-goldfish-host-commit");
    const pendingFiles = () => existsSync(stateDirectory) ? readdirSync(stateDirectory).filter((name) => name.startsWith("pending-")) : [];
    const deps = { ...dependencies, nowEpochMs: () => 1_700_000_000_000 };
    const binding = makeBinding({ dispatchId: "TASK-BG-1", commit, tree });
    const launch = (session, toolUseId, background) => {
      const input = toolInput("claude", { root, session, toolUseId, binding });
      if (background === undefined) delete input.tool_input.run_in_background; else input.tool_input.run_in_background = background;
      return input;
    };
    // Explicit background without the fact, or with anything but the boolean true, is refused exactly as before and writes nothing.
    const unregistered = [["absent", undefined], ["false", false], ["string true", "true"], ["number one", 1], ["null", null], ["object", {}], ["array", [true]]];
    for (const [label, fact] of unregistered) {
      const options = fact === undefined ? {} : { subagentStopCompletionRegistered: fact };
      const refused = prepareNativeGoldfishHostState({ root, runner: "claude", input: launch(`s-${label.replace(/\W+/gu, "-")}`, `t-${label.replace(/\W+/gu, "-")}`, true), ...options }, deps);
      assert.equal(refused.ok, false, `${label}: ${JSON.stringify(refused)}`);
      assert.equal(refused.code, "NGHS-CLAUDE-FOREGROUND-REQUIRED", label);
    }
    assert.deepEqual(pendingFiles(), [], "a refused background launch must leave no pending state");
    // D19 (PF-26): a missing run_in_background key is refused WITHOUT the completion-route fact (NGHS02 unchanged) ...
    const keylessRefused = prepareNativeGoldfishHostState({ root, runner: "claude", input: launch("s-keyless-refused", "t-keyless-refused", undefined) }, deps);
    assert.equal(keylessRefused.code, "NGHS-CLAUDE-FOREGROUND-REQUIRED");
    assert.deepEqual(pendingFiles(), []);
    // ... and, WITH the registered fact, takes the SubagentStop route exactly like an explicit true.
    const keyless = prepareNativeGoldfishHostState({ root, runner: "claude", input: launch("s-keyless", "t-keyless", undefined), subagentStopCompletionRegistered: true }, deps);
    assert.equal(keyless.ok, true, JSON.stringify(keyless));
    assert.equal(pendingFiles().length, 1);
    const keylessReadback = readNativeGoldfishPending({ commonDir, runner: "claude", sessionId: "s-keyless", correlationId: "t-keyless" });
    assert.equal(keylessReadback.ok, true, keylessReadback.code);
    assert.equal(keylessReadback.state.completionRoute, "subagent-stop");
    // Explicit background plus the registered fact is admitted and records the one exact discriminator.
    const admitted = prepareNativeGoldfishHostState({ root, runner: "claude", input: launch("s-bg", "t-bg", true), subagentStopCompletionRegistered: true }, deps);
    assert.equal(admitted.ok, true, JSON.stringify(admitted));
    assert.equal(pendingFiles().length, 2);
    const readback = readNativeGoldfishPending({ commonDir, runner: "claude", sessionId: "s-bg", correlationId: "t-bg" });
    assert.equal(readback.ok, true, readback.code);
    assert.equal(readback.state.completionRoute, "subagent-stop");
    assert.equal(readback.state.binding.dispatchId, binding.dispatchId);
    // Foreground pending state is byte-identical whether or not the fact is passed: no discriminator, no other drift.
    const plain = prepareNativeGoldfishHostState({ root, runner: "claude", input: launch("s-fg-a", "t-fg-a", false) }, deps);
    const withFact = prepareNativeGoldfishHostState({ root, runner: "claude", input: launch("s-fg-b", "t-fg-b", false), subagentStopCompletionRegistered: true }, deps);
    assert.equal(plain.ok, true, plain.code); assert.equal(withFact.ok, true, withFact.code);
    const read = (session, tool) => readNativeGoldfishPending({ commonDir, runner: "claude", sessionId: session, correlationId: tool }).state;
    const first = read("s-fg-a", "t-fg-a"), second = read("s-fg-b", "t-fg-b");
    assert.equal(Object.hasOwn(first, "completionRoute"), false);
    assert.equal(Object.hasOwn(second, "completionRoute"), false);
    assert.equal(JSON.stringify({ ...second, sessionId: first.sessionId, toolUseId: first.toolUseId }), JSON.stringify(first));
  }) },

  { id: "NGHS25", name: "a slice is integrated only on its own Goldfish Dispatch trailer in base..candidate touching its write scope; a stopped attempt is superseded only by an integrated same-item successor (D40, D40a, D40b)", run: () => fixture(({ root }) => {
    const git = (...args) => { const r = spawnSync("git", ["-C", root, ...args], { encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
    const commitFile = (path, body, ...paragraphs) => { mkdirSync(join(root, path, ".."), { recursive: true }); writeFileSync(join(root, path), body); git("add", path); git("commit", "-q", "-m", `fixture ${path}`, ...paragraphs.flatMap(p => ["-m", p])); return git("rev-parse", "HEAD"); };
    const base = git("rev-parse", "HEAD");
    commitFile("src/a.mjs", "a1\n", "AI-Assisted: true\nDispatch: S-A (goldfish)\nCommit-Act: orchestrator");
    commitFile("src/b.mjs", "b1\n", "AI-Assisted: true\nDispatch: S-B (goldfish)");
    commitFile("src/ele.mjs", "l1\n", "AI-Assisted: true\nDispatch: S-ELE (elephant)");
    commitFile("src/c.mjs", "c1\n", "AI-Assisted: true\nDispatch: S-OTHER (goldfish)\nCommit-Act: orchestrator");
    commitFile("src/unrelated.mjs", "u1\n", "AI-Assisted: true\nDispatch: S-D (goldfish)\nCommit-Act: orchestrator");
    commitFile("src/e.mjs", "e1\n", "AI-Assisted: true\nDispatch: S-E (goldfish)\nCommit-Act: orchestrator");
    const afterE = git("rev-parse", "HEAD");
    commitFile("src/h.mjs", "h1\n", "AI-Assisted: true\nDispatch: S-H1 (goldfish)\nDispatch: S-H2 (goldfish)\nDispatch: S-UNRELATED-BASE (goldfish)\nCommit-Act: orchestrator");
    commitFile("src/x.mjs", "x1\n", "AI-Assisted: true\nDispatch: S-CANCELLED (goldfish)\nDispatch: S-CRITIC (goldfish)\nCommit-Act: orchestrator");
    git("checkout", "-q", "-b", "unrelated", base);
    const unrelated = commitFile("src/unrelated-base.mjs", "r1\n");
    git("checkout", "-q", "-");
    git("checkout", "-q", "-b", "merged");
    commitFile("src/m-side.mjs", "m0\n");
    git("checkout", "-q", "-");
    commitFile("src/m-main.mjs", "m1\n");
    git("merge", "-q", "--no-ff", "merged", "-m", "fixture merge", "-m", "Dispatch: S-M (goldfish)\nCommit-Act: orchestrator");
    git("checkout", "-q", "-b", "side");
    commitFile("src/f.mjs", "f1\n", "AI-Assisted: true\nDispatch: S-F (goldfish)\nCommit-Act: orchestrator");
    git("checkout", "-q", "-");
    const candidate = git("rev-parse", "HEAD");
    const slice = (id, writeScope, extra = {}) => ({ id, state: "ready", dependsOn: [], writeScope, tier: "implementor", delivery: { itemId: `item-${id}`, criteria: ["AC-1"], baseCommit: base }, ...extra });
    const slices = [
      slice("S-A", ["src/a.mjs"]),
      slice("S-B", ["src/b.mjs"]),
      slice("S-C", ["src/c.mjs"]),
      slice("S-D", ["src/d.mjs"]),
      slice("S-E", ["src/e.mjs"], { delivery: { itemId: "item-S-E", criteria: ["AC-1"], baseCommit: afterE } }),
      slice("S-F", ["src/f.mjs"]),
      slice("S-G", ["src/g.mjs"], { delivery: { itemId: "item-S-G", criteria: ["AC-1"], baseCommit: "0".repeat(40) } }),
      slice("STOPPED", ["src/a.mjs"], { delivery: { itemId: "item-S-A", criteria: ["AC-1"], baseCommit: base } }),
      slice("STOPPED-OTHER-ITEM", ["src/a.mjs"]),
      slice("S-ELE", ["src/ele.mjs"]),
      slice("STOPPED-NO-SUCCESSOR", ["src/ele.mjs"], { delivery: { itemId: "item-S-ELE", criteria: ["AC-1"], baseCommit: base } }),
      slice("S-H1", ["src/h.mjs"]),
      slice("S-H2", ["src/h.mjs"]),
      slice("S-CANCELLED", ["src/x.mjs"], { state: "cancelled", holdReason: "fixture" }),
      slice("S-CRITIC", ["src/x.mjs"], { tier: "critic" }),
      slice("S-UNRELATED-BASE", ["src/h.mjs"], { delivery: { itemId: "item-S-UNRELATED-BASE", criteria: ["AC-1"], baseCommit: unrelated } }),
      slice("S-M", ["src/m-side.mjs", "src/m-main.mjs"]),
      slice("HELD-PREDECESSOR", ["src/a.mjs"], { state: "hold-po", holdReason: "fixture", delivery: { itemId: "item-S-A", criteria: ["AC-1"], baseCommit: base } }),
    ];
    slices[0].dependsOn = ["STOPPED", "STOPPED-OTHER-ITEM", "HELD-PREDECESSOR"];
    slices.find(row => row.id === "S-ELE").dependsOn = ["STOPPED-NO-SUCCESSOR"];
    const integrated = readOrchestratorCommitIntegratedSlices({ root, candidateCommit: candidate, slices });
    assert.deepEqual([...integrated].sort(), ["S-A", "S-B", "S-H1", "S-H2", "STOPPED"], JSON.stringify(integrated));
    // S-B was committed by the Goldfish itself (Dispatch, no Commit-Act) and counts (D40b);
    // S-ELE's commit carries an Elephant Dispatch trailer and does not count.
    // S-C's commit names another slice, S-D's commit misses its write scope,
    // S-E's commit is its own base (not strictly after it), S-F's commit is not reachable from the candidate,
    // S-G's base is unknown, S-UNRELATED-BASE's base is not an ancestor of the qualifying commit,
    // S-CANCELLED and S-CRITIC are never released, and the merge commit naming S-M does not count.
    // Several Dispatch trailers on one commit release each named slice (S-H1, S-H2).
    // STOPPED-OTHER-ITEM has a different item; STOPPED-NO-SUCCESSOR's same-item successor S-ELE is not integrated;
    // HELD-PREDECESSOR is not `ready`, so a same-item successor does not supersede it.
    assert.deepEqual(readOrchestratorCommitIntegratedSlices({ root, candidateCommit: base, slices }), [], "nothing after the base is visible from the base itself");
    assert.deepEqual(readOrchestratorCommitIntegratedSlices({ root, candidateCommit: "not-a-commit", slices }), [], "a malformed candidate releases nothing and does not throw");
    assert.deepEqual(readOrchestratorCommitIntegratedSlices({ root, candidateCommit: "f".repeat(40), slices }), [], "a git fault on an absent candidate releases nothing and does not throw");
  }) },

  { id: "NGHS26", name: "only the never-created session-authority catalogue counts as an absent native registry; any other fault still refuses readiness (PF-41)", run: () => fixture(({ root }) => {
    const repository = inspectSignedDescriptorCustodyRepository(root);
    let thrown = null;
    try { withSessionAuthorityBoundary({ repository }, boundary => inspectSourceOwnedSessionAuthorityProducerRecord({ boundary, producerPort: createNativeGoldfishAuthorityProducerPort({ repository }) })); }
    catch (error) { thrown = error; }
    assert.ok(thrown, "an uninitialized repository has no producer record");
    assert.equal(sessionAuthorityRegistryAbsent(thrown), true, JSON.stringify({ code: thrown.code, message: thrown.message }));
    const other = Object.assign(new Error("ENOENT"), { code: "ENOENT", path: join(root, ".git/agent-pipeline/session-authority/members/x.json") });
    assert.equal(sessionAuthorityRegistryAbsent(other), false, "a missing member record is a fault, not an absent registry");
    assert.equal(sessionAuthorityRegistryAbsent(Object.assign(new Error("EACCES"), { code: "EACCES", path: thrown.path })), false, "an unreadable catalogue is a fault");
    assert.equal(sessionAuthorityRegistryAbsent(null), false);
  }) },

  { id: "NGHS27", name: "a governed item dispatch in a repository whose session-authority registry was never created initializes it once and is admitted; readiness is then observed (D44)", run: () => fixture(({ root }) => {
    const controller=createGovernanceScopeController({hostStateRoot:join(root,'fixture-host')});const plan=controller.planDecision({rootDir:root,decision:'enroll',by:'fixture explicit course'});assert.equal(controller.applyDecision(plan,{activate:true,planSha256:plan.planSha256}).state,'active');
    const original=prepareApprovedItemCourseFixture({root});
    const repository=inspectSignedDescriptorCustodyRepository(root),runtime=createControlledMethodRuntimeFixture({repository,fixtureRoot:join(repository.commonDir,'agent-pipeline/controlled-method-fixtures/original-course'),sessionId:'original-course-owner'});
    assert.equal(existsSync(join(repository.commonDir,'agent-pipeline/session-authority/catalogue.json')),false,'the fixture starts without a registry, like a real repository');
    const itemDelivery={schema:'pipeline.item-delivery-briefing.v1',sliceId:'ITEM-AC-1',itemId:'AC-1',criterionLocator:original.criterionLocator,checks:[{id:'criterion-one',path:'src/change.test.mjs',dependencies:['src/change.mjs','src/change.test.mjs']}]};
    const binding={...makeBinding({dispatchId:'DELIVER-AC-1',commit:original.candidate.commit,tree:original.candidate.tree}),schema:'pipeline.native-goldfish-host-briefing.v3',model:'sonnet',effort:'medium',itemDelivery};
    const input=toolInput('claude',{root,session:'native-session-one',toolUseId:'native-tool-one',binding});
    input.tool_input.prompt=input.tool_input.prompt.replace('host-commit:v1','host-commit:v3')+'\nSlice: ITEM-AC-1\nWrite scope: src/change.mjs\n';
    const prepared=runtime.run(()=>prepareNativeGoldfishHostState({root,runner:'claude',input}));assert.equal(prepared.ok,true,JSON.stringify(prepared));
    assert.equal(existsSync(join(repository.commonDir,'agent-pipeline/session-authority/catalogue.json')),true,'the first governed dispatch created the registry');
    const observed=runtime.run(()=>observeGovernedItemIntegrationReadiness({root}));assert.equal(observed.status,'observed',JSON.stringify(observed));assert.equal(observed.nativeRegistry,'read');
    // PF-47: a rebinding whose write scope differs from the queue row is refused with that cause and the exact repair.
    const queuePath=queueFile(root),before=readFileSync(queuePath,'utf8');
    const drift=runtime.run(()=>prepareGovernedItemQueue({root,itemDelivery,candidate:original.candidate,writeScope:['src/change.mjs','src/change.test.mjs']}));
    assert.equal(drift.status,'refused',JSON.stringify(drift));assert.equal(drift.code,'SQ-ITEM-BINDING-DRIFT',JSON.stringify(drift));
    assert.match(drift.reason,/ITEM-AC-1 differs from its queue row in write scope/u);assert.match(drift.repair,/: src\/change\.mjs$/u);
    assert.equal(readFileSync(queuePath,'utf8'),before,'a refused rebinding leaves the queue untouched');
  })},

  { id: "NGHS28", name: "a held-dependency refusal names the actual cause per dependency (Critic F1)", run: () => {
    const base = "a".repeat(40);
    const slices = [{ id: "OPEN", state: "ready", tier: "implementor", delivery: { baseCommit: base } }, { id: "GONE", state: "cancelled", tier: "implementor", delivery: { baseCommit: base } },
      { id: "REVIEW", state: "ready", tier: "critic", delivery: {} }, { id: "WAIT", state: "hold-po", tier: "implementor", delivery: { baseCommit: base } }];
    const reason = heldDependencyReason(["OPEN", "GONE", "REVIEW"], slices);
    assert.match(reason, /OPEN \(no "Dispatch: OPEN \(goldfish\)" commit/u);
    assert.match(reason, /GONE \(cancelled/u);
    assert.match(reason, /REVIEW \(critic slice\)/u);
    assert.match(heldDependencyReason(["WAIT", "MISSING"], slices), /WAIT \(state hold-po\); MISSING \(not in the queue\)/u);
    assert.match(heldDependencyReason(["OPEN", "GONE", "REVIEW", "WAIT", "MISSING"], slices), /; and 2 more$/u);
  } },

  { id: "NGHS29", name: "a held dependency refuses before the queue is written; a never-started slice is cancelled and stops holding, a started one is refused (PF-45)", run: () => fixture(({ root }) => {
    const controller=createGovernanceScopeController({hostStateRoot:join(root,'fixture-host')});const plan=controller.planDecision({rootDir:root,decision:'enroll',by:'fixture explicit course'});assert.equal(controller.applyDecision(plan,{activate:true,planSha256:plan.planSha256}).state,'active');
    const original=prepareApprovedItemCourseFixture({root});
    const repository=inspectSignedDescriptorCustodyRepository(root),runtime=createControlledMethodRuntimeFixture({repository,fixtureRoot:join(repository.commonDir,'agent-pipeline/controlled-method-fixtures/original-course'),sessionId:'original-course-owner'});
    const delivery=sliceId=>({schema:'pipeline.item-delivery-briefing.v1',sliceId,itemId:'AC-1',criterionLocator:original.criterionLocator,checks:[{id:'criterion-one',path:'src/change.test.mjs',dependencies:['src/change.mjs','src/change.test.mjs']}]});
    const prepare=sliceId=>runtime.run(()=>prepareGovernedItemQueue({root,itemDelivery:delivery(sliceId),candidate:original.candidate,writeScope:['src/change.mjs']}));
    assert.equal(prepare('ITEM-AC-1').status,'required');
    const queuePath=queueFile(root),before=readFileSync(queuePath,'utf8');
    const held=prepare('ITEM-AC-2');
    assert.equal(held.code,'NGHS-ITEM-INTEGRATION-DEPENDENCY-HELD',JSON.stringify(held));assert.match(held.reason,/held on ITEM-AC-1 .*the queue was not written$/u);assert.match(held.repair,/slice-queue\.mjs cancel <slice id>/u);
    assert.equal(readFileSync(queuePath,'utf8'),before,'a held dependency leaves the queue untouched');
    const cancel=(sliceId,reason='never started')=>runtime.run(()=>cancelUnstartedGovernedItemSlice({root,sliceId,reason,cancelClass:'superseded'}));
    assert.equal(cancel('ITEM-AC-1','').code,'SQ-ITEM-CANCEL-INPUT');assert.equal(cancel('NOPE').code,'SQ-NOT-FOUND');
    const cancelled=cancel('ITEM-AC-1');assert.equal(cancelled.status,'cancelled',JSON.stringify(cancelled));assert.deepEqual(cancelled.released,[]);
    assert.equal(cancel('ITEM-AC-1').code,'SQ-ITEM-CANCEL-ALREADY');
    assert.equal(prepare('ITEM-AC-2').status,'required','the successor is admitted once its never-started predecessor is cancelled');
    const rows=JSON.parse(readFileSync(queuePath,'utf8')).slices;
    assert.equal(rows.find(row=>row.id==='ITEM-AC-1').state,'cancelled');assert.deepEqual(rows.find(row=>row.id==='ITEM-AC-2').dependsOn,[]);
    // A slice with a native dispatch state was started: it is not cancelled with this verb.
    const binding={...makeBinding({dispatchId:'DELIVER-AC-2',commit:original.candidate.commit,tree:original.candidate.tree}),schema:'pipeline.native-goldfish-host-briefing.v3',model:'sonnet',effort:'medium',itemDelivery:delivery('ITEM-AC-2')};
    const input=toolInput('claude',{root,session:'native-session-one',toolUseId:'native-tool-one',binding});
    input.tool_input.prompt=input.tool_input.prompt.replace('host-commit:v1','host-commit:v3')+'\nSlice: ITEM-AC-2\nWrite scope: src/change.mjs\n';
    assert.equal(runtime.run(()=>prepareNativeGoldfishHostState({root,runner:'claude',input})).ok,true);
    assert.equal(cancel('ITEM-AC-2').code,'SQ-ITEM-CANCEL-STARTED');
  })},

  { id: "NGHS30", name: "fragments of an interrupted registry initialization are moved aside and the first dispatch still initializes; every queue refusal names its cause and repair (Critic F1-F3)", run: () => fixture(({ root }) => {
    const controller=createGovernanceScopeController({hostStateRoot:join(root,'fixture-host')});const plan=controller.planDecision({rootDir:root,decision:'enroll',by:'fixture explicit course'});assert.equal(controller.applyDecision(plan,{activate:true,planSha256:plan.planSha256}).state,'active');
    const original=prepareApprovedItemCourseFixture({root});
    const repository=inspectSignedDescriptorCustodyRepository(root),runtime=createControlledMethodRuntimeFixture({repository,fixtureRoot:join(repository.commonDir,'agent-pipeline/controlled-method-fixtures/original-course'),sessionId:'original-course-owner'});
    const registry=join(repository.commonDir,'agent-pipeline/session-authority');
    mkdirSync(join(registry,'producers'),{recursive:true,mode:0o700});chmodSync(registry,0o700);writeFileSync(join(registry,'producers/stale.json'),'{}',{mode:0o600});
    const itemDelivery={schema:'pipeline.item-delivery-briefing.v1',sliceId:'ITEM-AC-1',itemId:'AC-1',criterionLocator:original.criterionLocator,checks:[{id:'criterion-one',path:'src/change.test.mjs',dependencies:['src/change.mjs','src/change.test.mjs']}]};
    const binding={...makeBinding({dispatchId:'DELIVER-AC-1',commit:original.candidate.commit,tree:original.candidate.tree}),schema:'pipeline.native-goldfish-host-briefing.v3',model:'sonnet',effort:'medium',itemDelivery};
    const input=toolInput('claude',{root,session:'native-session-one',toolUseId:'native-tool-one',binding});
    input.tool_input.prompt=input.tool_input.prompt.replace('host-commit:v1','host-commit:v3')+'\nSlice: ITEM-AC-1\nWrite scope: src/change.mjs\n';
    const prepared=runtime.run(()=>prepareNativeGoldfishHostState({root,runner:'claude',input}));assert.equal(prepared.ok,true,JSON.stringify(prepared));
    assert.equal(existsSync(join(registry,'catalogue.json')),true);assert.equal(existsSync(join(registry,'producers/stale.json')),false);
    const aside=readdirSync(join(repository.commonDir,'agent-pipeline/session-authority-abandoned'));
    assert.equal(aside.length,1);assert.equal(existsSync(join(repository.commonDir,'agent-pipeline/session-authority-abandoned',aside[0],'producers/stale.json')),true,'the fragment is retained, not deleted');
    const scope=runtime.run(()=>prepareGovernedItemQueue({root,itemDelivery,candidate:original.candidate,writeScope:['elsewhere.mjs']}));
    assert.equal(scope.code,'SQ-ITEM-SCOPE-INVALID');assert.match(scope.reason,/not a dependency of the item check/u);assert.match(scope.repair,/dispatch-briefing\.mjs binding/u);
    const invalid=runtime.run(()=>prepareGovernedItemQueue({root,itemDelivery:{...itemDelivery,pass:true},candidate:original.candidate,writeScope:['src/change.mjs']}));
    assert.equal(invalid.code,'SQ-ITEM-BINDING-INVALID');assert.match(invalid.repair,/regenerate the binding/u);
    const otherItem=runtime.run(()=>prepareGovernedItemQueue({root,itemDelivery:{...itemDelivery,itemId:'AC-OTHER'},candidate:original.candidate,writeScope:['src/change.mjs']}));
    assert.equal(otherItem.code,'SQ-ITEM-BINDING-DRIFT',JSON.stringify(otherItem));assert.match(otherItem.reason,/in item/u);assert.match(otherItem.repair,/choose a new slice id/u);
  })},

  { id: "NGHS31", name: "a dispatch whose dependency is integrated only by its Dispatch commit passes the final pre-launch publish, not just the admission (D40 at publish)", run: () => fixture(({ root }) => {
    const controller=createGovernanceScopeController({hostStateRoot:join(root,'fixture-host')});const plan=controller.planDecision({rootDir:root,decision:'enroll',by:'fixture explicit course'});assert.equal(controller.applyDecision(plan,{activate:true,planSha256:plan.planSha256}).state,'active');
    const original=prepareApprovedItemCourseFixture({root});
    const repository=inspectSignedDescriptorCustodyRepository(root),runtime=createControlledMethodRuntimeFixture({repository,fixtureRoot:join(repository.commonDir,'agent-pipeline/controlled-method-fixtures/original-course'),sessionId:'original-course-owner'});
    const git=(...args)=>{const r=spawnSync('git',['-C',root,...args],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);return r.stdout.trim();};
    const delivery=sliceId=>({schema:'pipeline.item-delivery-briefing.v1',sliceId,itemId:'AC-1',criterionLocator:original.criterionLocator,checks:[{id:'criterion-one',path:'src/change.test.mjs',dependencies:['src/change.mjs','src/change.test.mjs']}]});
    assert.equal(runtime.run(()=>prepareGovernedItemQueue({root,itemDelivery:delivery('ITEM-AC-1'),candidate:original.candidate,writeScope:['src/change.mjs']})).status,'required');
    writeFileSync(join(root,'src/change.mjs'),'delivered by ITEM-AC-1\n');git('add','src/change.mjs');git('commit','-q','-m','fixture delivery','-m','AI-Assisted: true\nDispatch: ITEM-AC-1 (goldfish)\nCommit-Act: orchestrator');
    const candidate={commit:git('rev-parse','HEAD'),tree:git('rev-parse','HEAD^{tree}')};
    const binding={...makeBinding({dispatchId:'DELIVER-AC-2',commit:candidate.commit,tree:candidate.tree}),schema:'pipeline.native-goldfish-host-briefing.v3',model:'sonnet',effort:'medium',itemDelivery:delivery('ITEM-AC-2')};
    const input=toolInput('claude',{root,session:'native-session-one',toolUseId:'native-tool-one',binding});
    input.tool_input.prompt=input.tool_input.prompt.replace('host-commit:v1','host-commit:v3')+'\nSlice: ITEM-AC-2\nWrite scope: src/change.mjs\n';
    const prepared=runtime.run(()=>prepareNativeGoldfishHostState({root,runner:'claude',input}));
    assert.equal(prepared.ok,true,JSON.stringify(prepared));
    const row=JSON.parse(readFileSync(queueFile(root),'utf8')).slices.find(entry=>entry.id==='ITEM-AC-2');
    assert.deepEqual(row.dependsOn,['ITEM-AC-1'],'the successor really depends on the commit-integrated slice');
  })},

  { id: "NGHS32", name: "an override journal grown past one MiB does not block item dispatch; an oversized non-journal file is refused naming file, size and bound (PF-51)", run: () => fixture(({ root }) => {
    const controller=createGovernanceScopeController({hostStateRoot:join(root,'fixture-host')});const plan=controller.planDecision({rootDir:root,decision:'enroll',by:'fixture explicit course'});assert.equal(controller.applyDecision(plan,{activate:true,planSha256:plan.planSha256}).state,'active');
    const original=prepareApprovedItemCourseFixture({root});
    const repository=inspectSignedDescriptorCustodyRepository(root),runtime=createControlledMethodRuntimeFixture({repository,fixtureRoot:join(repository.commonDir,'agent-pipeline/controlled-method-fixtures/original-course'),sessionId:'original-course-owner'});
    const hgo=join(repository.commonDir,'agent-pipeline/human-guard-overrides');
    mkdirSync(hgo,{recursive:true,mode:0o700});chmodSync(hgo,0o700);
    writeFileSync(join(hgo,'command-offers.jsonl'),`${JSON.stringify({schema:'fixture.offer',padding:'x'.repeat(1000)})}\n`.repeat(1600),{mode:0o600});
    const itemDelivery={schema:'pipeline.item-delivery-briefing.v1',sliceId:'ITEM-AC-1',itemId:'AC-1',criterionLocator:original.criterionLocator,checks:[{id:'criterion-one',path:'src/change.test.mjs',dependencies:['src/change.mjs','src/change.test.mjs']}]};
    const dispatch=(dispatchId,toolUseId)=>{const binding={...makeBinding({dispatchId,commit:original.candidate.commit,tree:original.candidate.tree}),schema:'pipeline.native-goldfish-host-briefing.v3',model:'sonnet',effort:'medium',itemDelivery};
      const input=toolInput('claude',{root,session:'native-session-one',toolUseId,binding});
      input.tool_input.prompt=input.tool_input.prompt.replace('host-commit:v1','host-commit:v3')+'\nSlice: ITEM-AC-1\nWrite scope: src/change.mjs\n';
      return runtime.run(()=>prepareNativeGoldfishHostState({root,runner:'claude',input}));};
    const prepared=dispatch('DELIVER-AC-1','native-tool-one');
    assert.equal(prepared.ok,true,JSON.stringify(prepared));
    mkdirSync(join(hgo,'plans'),{mode:0o700});writeFileSync(join(hgo,'plans/oversized.json'),'x'.repeat(1048577),{mode:0o600});
    const refused=dispatch('DELIVER-AC-1B','native-tool-two');
    assert.equal(refused.ok,false);assert.match(JSON.stringify(refused),/hgo:source-size-bound plans\/oversized\.json 1048577 bytes exceeds 1048576/u);
  })},

  { id: "NGHS33", name: "a catalogue written by another plugin version is migrated, and a successor of a commit-integrated slice dispatches after the update; another repository's catalogue is refused (PF-52)", run: () => fixture(({ root }) => {
    const controller=createGovernanceScopeController({hostStateRoot:join(root,'fixture-host')});const plan=controller.planDecision({rootDir:root,decision:'enroll',by:'fixture explicit course'});assert.equal(controller.applyDecision(plan,{activate:true,planSha256:plan.planSha256}).state,'active');
    const original=prepareApprovedItemCourseFixture({root});
    const repository=inspectSignedDescriptorCustodyRepository(root),runtime=createControlledMethodRuntimeFixture({repository,fixtureRoot:join(repository.commonDir,'agent-pipeline/controlled-method-fixtures/original-course'),sessionId:'original-course-owner'});
    const git=(...args)=>{const r=spawnSync('git',['-C',root,...args],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);return r.stdout.trim();};
    const delivery=sliceId=>({schema:'pipeline.item-delivery-briefing.v1',sliceId,itemId:'AC-1',criterionLocator:original.criterionLocator,checks:[{id:'criterion-one',path:'src/change.test.mjs',dependencies:['src/change.mjs','src/change.test.mjs']}]});
    const dispatch=(sliceId,dispatchId,toolUseId,candidate)=>{const binding={...makeBinding({dispatchId,commit:candidate.commit,tree:candidate.tree}),schema:'pipeline.native-goldfish-host-briefing.v3',model:'sonnet',effort:'medium',itemDelivery:delivery(sliceId)};
      const input=toolInput('claude',{root,session:'native-session-one',toolUseId,binding});
      input.tool_input.prompt=input.tool_input.prompt.replace('host-commit:v1','host-commit:v3')+`\nSlice: ${sliceId}\nWrite scope: src/change.mjs\n`;
      return runtime.run(()=>prepareNativeGoldfishHostState({root,runner:'claude',input}));};
    assert.equal(initializeSessionAuthorityRegistry({repository},createSessionAuthorityParticipantPorts({repository})).status,'initialized','the catalogue an earlier plugin version wrote');
    assert.equal(runtime.run(()=>prepareGovernedItemQueue({root,itemDelivery:delivery('ITEM-AC-1'),candidate:original.candidate,writeScope:['src/change.mjs']})).status,'required');
    writeFileSync(join(root,'src/change.mjs'),'delivered by ITEM-AC-1\n');git('add','src/change.mjs');git('commit','-q','-m','fixture delivery','-m','AI-Assisted: true\nDispatch: ITEM-AC-1 (goldfish)\nCommit-Act: orchestrator');
    const candidate={commit:git('rev-parse','HEAD'),tree:git('rev-parse','HEAD^{tree}')};
    const registry=join(repository.commonDir,'agent-pipeline/session-authority'),cataloguePath=join(registry,'catalogue.json');
    const rewrite=change=>{const value=JSON.parse(readFileSync(cataloguePath,'utf8'));change(value);writeFileSync(cataloguePath,canonical(value));};
    const sha=value=>createHash('sha256').update(canonical(value)).digest('hex');
    const update=index=>rewrite(value=>{value.participants[index]={...value.participants[index],sourceSha256:'f'.repeat(64)};value.participantSetSha256=sha(value.participants);});
    const abandoned=join(repository.commonDir,'agent-pipeline/session-authority-abandoned');
    const migrations=()=>readdirSync(abandoned).filter(name=>name.includes('-source-update-')&&!name.endsWith('-partial'));
    const members=()=>{const out={};const walk=dir=>{for(const name of readdirSync(dir,{withFileTypes:true})){const path=join(dir,name.name);if(name.isDirectory())walk(path);else out[path.slice(registry.length)]=readFileSync(path,'utf8');}};if(existsSync(join(registry,'members')))walk(join(registry,'members'));return out;};
    update(4);
    const second=dispatch('ITEM-AC-2','DELIVER-AC-2','native-tool-two',candidate);
    assert.equal(second.ok,true,JSON.stringify(second));
    assert.equal(migrations().length,1);assert.equal(existsSync(join(abandoned,migrations()[0],'catalogue.json')),true,'the old catalogue is retained, not deleted');
    const row=JSON.parse(readFileSync(queueFile(root),'utf8')).slices.find(entry=>entry.id==='ITEM-AC-2');
    assert.deepEqual(row.dependsOn,['ITEM-AC-1'],'the successor really depends on the commit-integrated slice');
    const held=members();assert.ok(Object.keys(held).length>0,'the dispatch holds a registry member');
    update(1);
    const readiness=runtime.run(()=>observeGovernedItemIntegrationReadiness({root}));
    assert.equal(readiness.status,'observed',JSON.stringify(readiness));assert.deepEqual(readiness.integrated,['ITEM-AC-1']);
    assert.equal(migrations().length,2);assert.deepEqual(members(),held,'a second update rebinds the registry; every member survives byte for byte');
    const latest=JSON.parse(readFileSync(join(abandoned,migrations().sort().at(-1),'migration.json'),'utf8'));
    assert.equal(latest.mode,'rebound',JSON.stringify(latest));
    assert.notEqual(JSON.parse(readFileSync(cataloguePath,'utf8')).participants[1].sourceSha256,'f'.repeat(64));
    rewrite(value=>{value.repositorySha256='e'.repeat(64);});
    const foreign=runtime.run(()=>observeGovernedItemIntegrationReadiness({root}));
    assert.equal(foreign.status,'refused');assert.match(JSON.stringify(foreign),/record-repository/u);
    assert.equal(migrations().length,2,'another repository\'s catalogue is never migrated');
  })},

  { id: "NGHS34", name: "a shared agent-pipeline/run directory another component created 0755 does not block the first item dispatch (PF-53)", run: () => fixture(({ root }) => {
    const controller=createGovernanceScopeController({hostStateRoot:join(root,'fixture-host')});const plan=controller.planDecision({rootDir:root,decision:'enroll',by:'fixture explicit course'});assert.equal(controller.applyDecision(plan,{activate:true,planSha256:plan.planSha256}).state,'active');
    const original=prepareApprovedItemCourseFixture({root});
    const repository=inspectSignedDescriptorCustodyRepository(root),runtime=createControlledMethodRuntimeFixture({repository,fixtureRoot:join(repository.commonDir,'agent-pipeline/controlled-method-fixtures/original-course'),sessionId:'original-course-owner'});
    const run=join(repository.commonDir,'agent-pipeline/run');mkdirSync(run,{recursive:true});chmodSync(run,0o755);
    const itemDelivery={schema:'pipeline.item-delivery-briefing.v1',sliceId:'ITEM-AC-1',itemId:'AC-1',criterionLocator:original.criterionLocator,checks:[{id:'criterion-one',path:'src/change.test.mjs',dependencies:['src/change.mjs','src/change.test.mjs']}]};
    const binding={...makeBinding({dispatchId:'DELIVER-AC-1',commit:original.candidate.commit,tree:original.candidate.tree}),schema:'pipeline.native-goldfish-host-briefing.v3',model:'sonnet',effort:'medium',itemDelivery};
    const input=toolInput('claude',{root,session:'native-session-one',toolUseId:'native-tool-one',binding});
    input.tool_input.prompt=input.tool_input.prompt.replace('host-commit:v1','host-commit:v3')+'\nSlice: ITEM-AC-1\nWrite scope: src/change.mjs\n';
    const prepared=runtime.run(()=>prepareNativeGoldfishHostState({root,runner:'claude',input}));
    assert.equal(prepared.ok,true,JSON.stringify(prepared));
    assert.equal(existsSync(join(repository.commonDir,'agent-pipeline/session-authority/catalogue.json')),true);
  })},

  { id: "NGHS35", name: "a catalogue whose producer structure changed is retained with a marker and the registry starts fresh; the dispatch still runs (PF-52, Critic F7/F9)", run: () => fixture(({ root }) => {
    const controller=createGovernanceScopeController({hostStateRoot:join(root,'fixture-host')});const plan=controller.planDecision({rootDir:root,decision:'enroll',by:'fixture explicit course'});assert.equal(controller.applyDecision(plan,{activate:true,planSha256:plan.planSha256}).state,'active');
    const original=prepareApprovedItemCourseFixture({root});
    const repository=inspectSignedDescriptorCustodyRepository(root),runtime=createControlledMethodRuntimeFixture({repository,fixtureRoot:join(repository.commonDir,'agent-pipeline/controlled-method-fixtures/original-course'),sessionId:'original-course-owner'});
    assert.equal(initializeSessionAuthorityRegistry({repository},createSessionAuthorityParticipantPorts({repository})).status,'initialized');
    const cataloguePath=join(repository.commonDir,'agent-pipeline/session-authority/catalogue.json');
    const value=JSON.parse(readFileSync(cataloguePath,'utf8'));
    value.participants[2]={...value.participants[2],namespaceIds:[...value.participants[2].namespaceIds,'a-namespace-an-older-version-had']};
    value.participantSetSha256=createHash('sha256').update(canonical(value.participants)).digest('hex');writeFileSync(cataloguePath,canonical(value));
    const itemDelivery={schema:'pipeline.item-delivery-briefing.v1',sliceId:'ITEM-AC-1',itemId:'AC-1',criterionLocator:original.criterionLocator,checks:[{id:'criterion-one',path:'src/change.test.mjs',dependencies:['src/change.mjs','src/change.test.mjs']}]};
    const binding={...makeBinding({dispatchId:'DELIVER-AC-1',commit:original.candidate.commit,tree:original.candidate.tree}),schema:'pipeline.native-goldfish-host-briefing.v3',model:'sonnet',effort:'medium',itemDelivery};
    const input=toolInput('claude',{root,session:'native-session-one',toolUseId:'native-tool-one',binding});
    input.tool_input.prompt=input.tool_input.prompt.replace('host-commit:v1','host-commit:v3')+'\nSlice: ITEM-AC-1\nWrite scope: src/change.mjs\n';
    const prepared=runtime.run(()=>prepareNativeGoldfishHostState({root,runner:'claude',input}));
    assert.equal(prepared.ok,true,JSON.stringify(prepared));
    const abandoned=join(repository.commonDir,'agent-pipeline/session-authority-abandoned');
    const migrated=readdirSync(abandoned).filter(name=>name.includes('-source-update-'));
    assert.equal(migrated.length,1);
    const marker=JSON.parse(readFileSync(join(abandoned,migrated[0],'migration.json'),'utf8'));
    assert.equal(marker.mode,'fresh');assert.equal(marker.oldParticipantSetSha256,value.participantSetSha256);assert.match(marker.cause,/structure changed/u);
    assert.equal(existsSync(join(abandoned,migrated[0],'catalogue.json')),true,'the old catalogue is retained');
    assert.notEqual(JSON.parse(readFileSync(cataloguePath,'utf8')).participantSetSha256,value.participantSetSha256,'a fresh catalogue of the installed sources');
  })},

  { id: "NGHS36", name: "a state file rewritten outside the registry, as push-prepare's fold does, is healed and the dispatch runs; a changed namespace under an armed bound member stays refused (PF-55, D51)", run: () => fixture(({ root }) => {
    const controller=createGovernanceScopeController({hostStateRoot:join(root,'fixture-host')});const plan=controller.planDecision({rootDir:root,decision:'enroll',by:'fixture explicit course'});assert.equal(controller.applyDecision(plan,{activate:true,planSha256:plan.planSha256}).state,'active');
    const original=prepareApprovedItemCourseFixture({root});
    const repository=inspectSignedDescriptorCustodyRepository(root),runtime=createControlledMethodRuntimeFixture({repository,fixtureRoot:join(repository.commonDir,'agent-pipeline/controlled-method-fixtures/original-course'),sessionId:'original-course-owner'});
    assert.equal(initializeSessionAuthorityRegistry({repository},createSessionAuthorityParticipantPorts({repository})).status,'initialized');
    // Another writer's bytes for the same state, as a fold, a git checkout or an older route leave them.
    const statePath=join(root,'.claude/pipeline-state.json'),before=readFileSync(statePath,'utf8');
    writeFileSync(statePath,`${JSON.stringify(JSON.parse(before))}\n`);assert.notEqual(readFileSync(statePath,'utf8'),before);
    const itemDelivery={schema:'pipeline.item-delivery-briefing.v1',sliceId:'ITEM-AC-1',itemId:'AC-1',criterionLocator:original.criterionLocator,checks:[{id:'criterion-one',path:'src/change.test.mjs',dependencies:['src/change.mjs','src/change.test.mjs']}]};
    const binding={...makeBinding({dispatchId:'DELIVER-AC-1',commit:original.candidate.commit,tree:original.candidate.tree}),schema:'pipeline.native-goldfish-host-briefing.v3',model:'sonnet',effort:'medium',itemDelivery};
    const input=toolInput('claude',{root,session:'native-session-one',toolUseId:'native-tool-one',binding});
    input.tool_input.prompt=input.tool_input.prompt.replace('host-commit:v1','host-commit:v3')+'\nSlice: ITEM-AC-1\nWrite scope: src/change.mjs\n';
    const prepared=runtime.run(()=>prepareNativeGoldfishHostState({root,runner:'claude',input}));
    assert.equal(prepared.ok,true,JSON.stringify(prepared));
    const abandoned=join(repository.commonDir,'agent-pipeline/session-authority-abandoned');
    const heals=()=>existsSync(abandoned)?readdirSync(abandoned).filter(name=>name.endsWith('-drift-heal')).sort():[];
    assert.equal(heals().length,1);
    const marker=JSON.parse(readFileSync(join(abandoned,heals()[0],'heal.json'),'utf8'));
    assert.ok(marker.healed.some(row=>row.producerId==='onboarding-continuity'&&row.namespaces.includes('selected-state')),JSON.stringify(marker));
    assert.equal(existsSync(join(abandoned,heals()[0],'onboarding-continuity.json')),true,'the prior producer record is retained');
    // Healing is per producer: the dispatch's armed native member does not hold back the state file's producers.
    writeFileSync(statePath,`${readFileSync(statePath,'utf8').trimEnd()}\n\n`);
    const readiness=runtime.run(()=>observeGovernedItemIntegrationReadiness({root}));
    assert.equal(readiness.status,'observed',JSON.stringify(readiness));assert.equal(heals().length,2);
    // A namespace that changed under its own armed bound member is never healed.
    const pending=[];const walk=dir=>{for(const entry of readdirSync(dir,{withFileTypes:true})){const path=join(dir,entry.name);if(entry.isDirectory())walk(path);else if(entry.name.startsWith('pending-'))pending.push(path);}};walk(join(repository.commonDir,'agent-pipeline'));
    assert.equal(pending.length,1,JSON.stringify(pending));writeFileSync(pending[0],`${readFileSync(pending[0],'utf8')} `);
    const refused=runtime.run(()=>observeGovernedItemIntegrationReadiness({root}));
    assert.equal(refused.status,'refused',JSON.stringify(refused));
    // Critic F7: the refusal names the member in flight and the inspect that names its release.
    assert.match(refused.repair??'',/native-goldfish's namespace changed outside the registry while \S+ \((armed|running)\) is in flight, so it is not healed/u,JSON.stringify(refused));
    assert.match(refused.repair,/session-authority-repair\.mjs inspect --root /u);
    assert.equal(heals().every(name=>!JSON.parse(readFileSync(join(abandoned,name,'heal.json'),'utf8')).healed.some(row=>row.producerId==='native-goldfish')),true);
  })},

  // C67-TN1B (AC-175, toil T37): the terminal routes of a native Goldfish dispatch retire that dispatch's armed registry member through the settled-member retire, in the same call.
  { id: "NGHS36TN1", name: "C67-TN1B cancel --started retires the armed member of THAT dispatch in the same call (pending state retained aside); a refused cancel, a repeat and another settled dispatch's member change nothing", run: () => fixture(({ root }) => {
    const { repository } = d177Setup(root);
    const sar = (...argv) => { const run = spawnSync(process.execPath, [fileURLToPath(new URL("../scripts/session-authority-repair.mjs", import.meta.url)), ...argv], { encoding: "utf8" }); return { code: run.status, result: JSON.parse(run.stdout.trim().split("\n").pop()) }; };
    const members = () => { const record = JSON.parse(readFileSync(join(repository.commonDir, "agent-pipeline/session-authority/producers/native-goldfish.json"), "utf8")); return record.members.map((entry) => JSON.parse(readFileSync(join(repository.commonDir, String(entry.memberRef.path).replace(/^\.git\//u, "")), "utf8"))); };
    const phases = () => members().map((member) => member.phase).sort();
    const pendingDir = join(repository.commonDir, "agent-pipeline/run/native-goldfish-host-commit"), abandoned = join(repository.commonDir, "agent-pipeline/session-authority-abandoned");
    const slicesIn = (dir) => readdirSync(dir).filter((name) => name.startsWith("pending-")).map((name) => JSON.parse(readFileSync(join(dir, name), "utf8")).delivery.sliceId).sort();
    assert.deepEqual(phases(), ["armed", "armed"]);
    // RIGHT is settled in the queue but its member was never retired (the state the verb exists for): the cancel of LEFT must not touch it.
    const governed = resolveGovernedItemQueue({ root }), raw = JSON.parse(readFileSync(governed.workingPath, "utf8")), right = raw.slices.find((row) => row.id === "RIGHT");
    right.state = "cancelled"; right.holdReason = "fixture: settled elsewhere"; right.cancelClass = "budget"; writeFileSync(governed.workingPath, `${JSON.stringify(raw, null, 2)}\n`);
    // A cancel that is refused (no --started) retires nothing, and says nothing about a member.
    // C67-TN1E: the retire is done by the CLI caller (slice-queue cancel), not by the lib; this case goes through the real CLI process.
    const sq = (...argv) => { const run = spawnSync(process.execPath, [fileURLToPath(new URL("../scripts/slice-queue.mjs", import.meta.url)), ...argv, "--root", root], { encoding: "utf8" }); return { code: run.status, output: JSON.parse(run.stdout.trim().split("\n").pop()) }; };
    const refused = sq("cancel", "LEFT", "--reason", "not yet", "--class", "budget");
    assert.equal(refused.output.code, "SQ-ITEM-CANCEL-STARTED"); assert.notEqual(refused.code, 0); assert.equal(refused.output.memberRetire, undefined); assert.deepEqual(phases(), ["armed", "armed"]);
    const done = sq("cancel", "LEFT", "--started", "--reason", "its Goldfish stopped", "--class", "budget");
    assert.equal(done.code, 0, JSON.stringify(done.output)); const cancelled = done.output;
    assert.equal(cancelled.state, "cancelled", JSON.stringify(cancelled)); assert.equal(cancelled.memberRetire?.status, "retired", JSON.stringify(cancelled));
    assert.deepEqual(phases(), ["armed", "released"], "only the member of the cancelled dispatch is released");
    assert.deepEqual(slicesIn(pendingDir), ["RIGHT"], "LEFT's pending state left the live namespace");
    const asides = readdirSync(abandoned).filter((name) => name.endsWith("-settled-pending"));
    assert.equal(asides.length, 1); assert.deepEqual(slicesIn(join(abandoned, asides[0])), ["LEFT"], "and is retained aside, never deleted");
    // A repeat is a no-op: nothing armed, nothing retired, no refusal.
    const again = sar("retire-settled-members", "--root", root, "--reason", "again", "--dispatch-id", "LEFT");
    assert.equal(again.code, 0, JSON.stringify(again.result)); assert.equal(again.result.status, "nothing-to-retire"); assert.deepEqual(phases(), ["armed", "released"]);
    // The selector works both ways: RIGHT's own dispatch retires RIGHT's member and nothing else.
    const mine = sar("retire-settled-members", "--root", root, "--reason", "settled elsewhere", "--dispatch-id", "RIGHT");
    assert.equal(mine.result.status, "members-retired", JSON.stringify(mine.result)); assert.deepEqual(mine.result.retired.map((row) => row.dispatchId), ["RIGHT"]); assert.deepEqual(phases(), ["released", "released"]);
  }) },
  // C67-TN1E: the lib cancel retires nothing itself (the kernel file imports no routine-repair); it names the dispatch ids it settled so its CLI callers retire them.
  { id: "NGHS36TN1E",name: "C67-TN1E the lib cancel --started carries the settled dispatch ids and retires no member and moves no pending state", run: () => fixture(({ root }) => {
    const { repository } = d177Setup(root);
    const phases = () => { const record = JSON.parse(readFileSync(join(repository.commonDir, "agent-pipeline/session-authority/producers/native-goldfish.json"), "utf8")); return record.members.map((entry) => JSON.parse(readFileSync(join(repository.commonDir, String(entry.memberRef.path).replace(/^\.git\//u, "")), "utf8")).phase).sort(); };
    const pendingDir = join(repository.commonDir, "agent-pipeline/run/native-goldfish-host-commit");
    const refused = cancelUnstartedGovernedItemSlice({ root, sliceId: "LEFT", reason: "not yet", cancelClass: "budget" });
    assert.equal(refused.code, "SQ-ITEM-CANCEL-STARTED"); assert.equal(refused.settledDispatches, undefined);
    const cancelled = cancelUnstartedGovernedItemSlice({ root, sliceId: "LEFT", reason: "its Goldfish stopped", started: true, cancelClass: "budget" });
    assert.equal(cancelled.status, "cancelled", JSON.stringify(cancelled)); assert.deepEqual(cancelled.settledDispatches, ["LEFT"], JSON.stringify(cancelled)); assert.equal(cancelled.memberRetire, undefined);
    assert.deepEqual(phases(), ["armed", "armed"], "the lib releases no member");
    assert.equal(readdirSync(pendingDir).filter((name) => name.startsWith("pending-")).length, 2, "and moves no pending state aside");
  }) },
  // C67-TN1B: the recovery route (goldfish-host-commit-recover apply) retires the member of the dispatch it just landed.
  { id: "NGHS36TN2", name: "C67-TN1B goldfish-host-commit-recover plan names the member retire and apply releases the landed dispatch's armed member after the commit (pending state retained aside); the commit stands", run: () => fixture(({ root }) => {
    const { original, repository, runtime } = d177Setup(root, false);
    const left = d177Item(runtime, root, original, "LEFT", "change", original.criterionLocator); assert.equal(left.prepared.ok, true, JSON.stringify(left.prepared));
    const members = () => { const record = JSON.parse(readFileSync(join(repository.commonDir, "agent-pipeline/session-authority/producers/native-goldfish.json"), "utf8")); return record.members.map((entry) => JSON.parse(readFileSync(join(repository.commonDir, String(entry.memberRef.path).replace(/^\.git\//u, "")), "utf8")).phase); };
    assert.deepEqual(members(), ["armed"]);
    const recover = (...argv) => { const run = spawnSync(process.execPath, [fileURLToPath(new URL("../scripts/goldfish-host-commit-recover.mjs", import.meta.url)), ...argv], { encoding: "utf8" }); return { code: run.status, json: JSON.parse(run.stdout) }; };
    writeFileSync(join(root, "src/change.mjs"), "export const value='recovered';\n");
    const planned = recover("plan", "--root", root, "--dispatch-id", "LEFT");
    assert.equal(planned.json.status, "ready", JSON.stringify(planned.json)); assert.match(String(planned.json.memberRetire), /retire-settled-members/u);
    assert.deepEqual(members(), ["armed"], "plan is read-only");
    const applied = recover("apply", ...planned.json.next.slice(3));
    assert.equal(applied.code, 0, JSON.stringify(applied.json)); assert.equal(applied.json.status, "committed", JSON.stringify(applied.json)); assert.equal(applied.json.memberRetire?.status, "retired", JSON.stringify(applied.json));
    assert.deepEqual(members(), ["released"]);
    assert.match(spawnSync("git", ["-C", root, "log", "-1", "--format=%B"], { encoding: "utf8" }).stdout, /Dispatch: LEFT \(goldfish\)/u, "the commit stands");
    const abandoned = join(repository.commonDir, "agent-pipeline/session-authority-abandoned");
    assert.equal(readdirSync(abandoned).filter((name) => name.endsWith("-settled-pending")).length, 1);
    // A repeat with the explicit binding (the pending state is retained aside now) is a no-op: already recovered, nothing armed, no refusal.
    const repeated = recover("apply", "--root", root, "--dispatch-id", "LEFT", "--allowed-path", "src/change.mjs", "--expect-sha256", "0".repeat(64));
    assert.notEqual(repeated.json.memberRetire?.status, "refused"); assert.deepEqual(members(), ["released"]);
  }) },
  { id: "NGHS37", name: "a refused dispatch leaves no member and no queue row and names its dirty paths; a slice integrated by its Dispatch commit or cancelled with --started stops holding its item; cancel needs no bound session (PF-55, D51)", run: () => fixture(({ root }) => {
    const controller=createGovernanceScopeController({hostStateRoot:join(root,'fixture-host')});const plan=controller.planDecision({rootDir:root,decision:'enroll',by:'fixture explicit course'});assert.equal(controller.applyDecision(plan,{activate:true,planSha256:plan.planSha256}).state,'active');
    const original=prepareApprovedItemCourseFixture({root});
    const repository=inspectSignedDescriptorCustodyRepository(root),runtime=createControlledMethodRuntimeFixture({repository,fixtureRoot:join(repository.commonDir,'agent-pipeline/controlled-method-fixtures/original-course'),sessionId:'original-course-owner'});
    const git=(...args)=>{const r=spawnSync('git',['-C',root,...args],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);return r.stdout.trim();};
    const delivery=sliceId=>({schema:'pipeline.item-delivery-briefing.v1',sliceId,itemId:'AC-1',criterionLocator:original.criterionLocator,checks:[{id:'criterion-one',path:'src/change.test.mjs',dependencies:['src/change.mjs','src/change.test.mjs']}]});
    const dispatch=(sliceId,dispatchId,toolUseId,candidate)=>{const binding={...makeBinding({dispatchId,commit:candidate.commit,tree:candidate.tree}),schema:'pipeline.native-goldfish-host-briefing.v3',model:'sonnet',effort:'medium',itemDelivery:delivery(sliceId)};
      const input=toolInput('claude',{root,session:'native-session-one',toolUseId,binding});
      input.tool_input.prompt=input.tool_input.prompt.replace('host-commit:v1','host-commit:v3')+`\nSlice: ${sliceId}\nWrite scope: src/change.mjs\n`;
      return runtime.run(()=>prepareNativeGoldfishHostState({root,runner:'claude',input}));};
    assert.equal(initializeSessionAuthorityRegistry({repository},createSessionAuthorityParticipantPorts({repository})).status,'initialized');
    const registry=join(repository.commonDir,'agent-pipeline/session-authority'),queuePath=queueFile(root);
    const members=()=>{const out={};const walk=dir=>{for(const name of readdirSync(dir,{withFileTypes:true})){const path=join(dir,name.name);if(name.isDirectory())walk(path);else out[path.slice(registry.length)]=readFileSync(path,'utf8');}};if(existsSync(join(registry,'members')))walk(join(registry,'members'));return out;};
    const row=sliceId=>JSON.parse(readFileSync(queuePath,'utf8')).slices.find(entry=>entry.id===sliceId);
    // A dirty tracked path refuses before any member is reserved, names the path, and the queue row it prepared is removed again.
    const membersBefore=members();
    writeFileSync(join(root,'.gitignore'),`${readFileSync(join(root,'.gitignore'),'utf8')}# local edit\n`);
    const dirty=dispatch('ITEM-AC-1','DELIVER-AC-1','native-tool-one',original.candidate);
    assert.equal(dirty.reason,'AGY-HOST-BASELINE-DIRTY',JSON.stringify(dirty));assert.match(dirty.repair,/commit or restore these tracked paths before dispatching: \.gitignore/u);
    assert.deepEqual(members(),membersBefore,'a refused dispatch leaves no reserved member behind');
    assert.equal(existsSync(queuePath),false,'a refused dispatch leaves no phantom queue row');
    git('checkout','-q','--','.gitignore');
    // A never-started slice is cancelled from an unbound shell (D51 (3)).
    assert.equal(runtime.run(()=>prepareGovernedItemQueue({root,itemDelivery:delivery('ITEM-AC-0'),candidate:original.candidate,writeScope:['src/change.mjs']})).status,'required');
    const unbound=cancelUnstartedGovernedItemSlice({root,sliceId:'ITEM-AC-0',reason:'not needed',cancelClass:'superseded'});
    assert.equal(unbound.status,'cancelled',JSON.stringify(unbound));
    assert.equal(dispatch('ITEM-AC-1','DELIVER-AC-1','native-tool-one',original.candidate).ok,true);
    // The Goldfish delivered and the orchestrator committed it by hand: the commit evidence releases the item (D40, D51 (2)).
    writeFileSync(join(root,'src/change.mjs'),'delivered by ITEM-AC-1\n');git('add','src/change.mjs');git('commit','-q','-m','fixture delivery','-m','AI-Assisted: true\nDispatch: ITEM-AC-1 (goldfish)\nCommit-Act: orchestrator');
    const candidate={commit:git('rev-parse','HEAD'),tree:git('rev-parse','HEAD^{tree}')};
    const second=dispatch('ITEM-AC-2','DELIVER-AC-2','native-tool-two',candidate);
    assert.equal(second.ok,true,JSON.stringify(second));
    assert.equal(runtime.run(()=>cancelUnstartedGovernedItemSlice({root,sliceId:'ITEM-AC-1',reason:'delivered',cancelClass:'integrated-elsewhere'})).code,'SQ-ITEM-CANCEL-INTEGRATED');
    // A started slice whose Goldfish no longer runs is cancelled from an unbound shell on the caller's word.
    const started=cancelUnstartedGovernedItemSlice({root,sliceId:'ITEM-AC-2',reason:'its Goldfish stopped',cancelClass:'budget'});
    assert.equal(started.code,'SQ-ITEM-CANCEL-STARTED',JSON.stringify(started));assert.match(started.repair,/slice-queue\.mjs cancel ITEM-AC-2 --started --reason "<why>" --class <budget\|wrong-premise\|review-defect\|integrated-elsewhere\|superseded>/u);
    const cancelled=cancelUnstartedGovernedItemSlice({root,sliceId:'ITEM-AC-2',reason:'its Goldfish stopped',started:true,cancelClass:'budget'});
    assert.equal(cancelled.status,'cancelled',JSON.stringify(cancelled));assert.equal(cancelled.started,true);assert.equal(row('ITEM-AC-2').state,'cancelled');
    const third=dispatch('ITEM-AC-3','DELIVER-AC-3','native-tool-three',candidate);
    assert.equal(third.ok,true,JSON.stringify(third));assert.deepEqual(row('ITEM-AC-3').dependsOn,['ITEM-AC-1']);
    // The queue file is restored or replaced after the dispatch started: its row is gone, the dispatch state remains. A cancel has nothing
    // to change, and the refusal must name a repair that can really be run (heal, then move-aside when heal defers), not only "not found".
    const queueRaw=JSON.parse(readFileSync(queuePath,'utf8'));queueRaw.slices=queueRaw.slices.filter(entry=>entry.id!=='ITEM-AC-3');
    writeFileSync(queuePath,`${JSON.stringify(queueRaw,null,2)}\n`);
    const orphan=cancelUnstartedGovernedItemSlice({root,sliceId:'ITEM-AC-3',reason:'its queue row is gone',cancelClass:'budget'});
    assert.equal(orphan.code,'SQ-NOT-FOUND',JSON.stringify(orphan));
    // The repair names the one command that can really be run: the started cancel (heal defers while the member is armed, move-aside refuses an
    // open item reservation), not the routine repairs.
    assert.match(orphan.repair,/slice-queue\.mjs cancel ITEM-AC-3 --started --reason "<why>" --class <budget\|wrong-premise\|review-defect\|integrated-elsewhere\|superseded>/u);
    assert.doesNotMatch(orphan.repair,/routine-repair\.mjs/u);
    assert.equal(cancelUnstartedGovernedItemSlice({root,sliceId:'NEVER-QUEUED',reason:'unknown',started:true,cancelClass:'budget'}).repair,undefined,'a slice no dispatch state names gets no repair text');
    assert.equal(cancelUnstartedGovernedItemSlice({root,sliceId:'NEVER-QUEUED',reason:'unknown',started:true,cancelClass:'budget'}).code,'SQ-NOT-FOUND','and nothing is re-created for it');
    // While the orphan reservation stands, a new slice over the same write scope is refused; on the caller's word (--started) the missing row is
    // re-created as a cancelled one from the dispatch state, and the reservation stops blocking.
    const blocked=dispatch('ITEM-AC-4','DELIVER-AC-4','native-tool-four',candidate);
    assert.notEqual(blocked.ok,true,JSON.stringify(blocked));
    const released=cancelUnstartedGovernedItemSlice({root,sliceId:'ITEM-AC-3',reason:'its queue row is gone',started:true,cancelClass:'budget'});
    assert.equal(released.status,'cancelled',JSON.stringify(released));assert.equal(released.orphan,true);assert.equal(released.started,true);
    assert.equal(row('ITEM-AC-3').state,'cancelled');assert.equal(row('ITEM-AC-3').cancelClass,'budget');assert.deepEqual(row('ITEM-AC-3').writeScope,['src/change.mjs']);
    assert.equal(cancelUnstartedGovernedItemSlice({root,sliceId:'ITEM-AC-3',reason:'again',started:true,cancelClass:'budget'}).code,'SQ-ITEM-CANCEL-ALREADY','a second call finds the cancelled row');
    const fourth=dispatch('ITEM-AC-4','DELIVER-AC-4','native-tool-four',candidate);
    assert.equal(fourth.ok,true,JSON.stringify(fourth));
  })},

  { id: "NGHS37K", name: "K-46 (Glossover 2026-11-14): the successor of a slice cancelled with --started hands back the paths it shares with that predecessor; the predecessor's retained scope is no foreign dirty path of its successor", run: () => fixture(({ root }) => {
    const controller=createGovernanceScopeController({hostStateRoot:join(root,'fixture-host')});const plan=controller.planDecision({rootDir:root,decision:'enroll',by:'fixture explicit course'});assert.equal(controller.applyDecision(plan,{activate:true,planSha256:plan.planSha256}).state,'active');
    const original=prepareApprovedItemCourseFixture({root});
    const repository=inspectSignedDescriptorCustodyRepository(root),runtime=createControlledMethodRuntimeFixture({repository,fixtureRoot:join(repository.commonDir,'agent-pipeline/controlled-method-fixtures/successor-course'),sessionId:'successor-course-owner'});
    assert.equal(initializeSessionAuthorityRegistry({repository},createSessionAuthorityParticipantPorts({repository})).status,'initialized');
    const item=(sliceId,scope)=>{const itemDelivery={schema:'pipeline.item-delivery-briefing.v1',sliceId,itemId:'AC-1',criterionLocator:original.criterionLocator,checks:[{id:'criterion-one',path:'src/change.test.mjs',dependencies:[...new Set(['src/change.mjs','src/change.test.mjs',...scope])]}]};
      const binding={...makeBinding({dispatchId:sliceId,commit:original.candidate.commit,tree:original.candidate.tree}),allowedPaths:scope,schema:'pipeline.native-goldfish-host-briefing.v3',model:'sonnet',effort:'medium',itemDelivery};
      const input=toolInput('claude',{root,session:`session-${sliceId}`,toolUseId:`tool-${sliceId}`,binding});input.tool_input.prompt=input.tool_input.prompt.replace('host-commit:v1','host-commit:v3')+`\nSlice: ${sliceId}\nWrite scope: ${scope.join(', ')}\n`;
      return {binding,input,prepared:runtime.run(()=>prepareNativeGoldfishHostState({root,runner:'claude',input}))};};
    // The predecessor starts on the shared path and stops without an edit; the orchestrator cancels it as started (wrong premise).
    const predecessor=item('TEXTS',['src/change.mjs']);assert.equal(predecessor.prepared.ok,true,JSON.stringify(predecessor.prepared));
    const cancelled=runtime.run(()=>cancelUnstartedGovernedItemSlice({root,sliceId:'TEXTS',reason:'scope gains one path',started:true,cancelClass:'wrong-premise'}));
    assert.equal(cancelled.status,'cancelled',JSON.stringify(cancelled));
    // The successor keeps the predecessor's path and adds one, under a new id, then delivers both.
    const successor=item('TEXTS-2',['src/change.mjs','src/extra.mjs']);assert.equal(successor.prepared.ok,true,JSON.stringify(successor.prepared));
    writeFileSync(join(root,'src/change.mjs'),"export const value='expected'; // TEXTS-2 delivery\n");writeFileSync(join(root,'src/extra.mjs'),'export const extra=1;\n');
    const returned={...successor.input,hook_event_name:'PostToolUse',tool_response:{status:'completed',resolvedModel:'sonnet',content:[{type:'text',text:JSON.stringify({schema:'pipeline.native-goldfish-host-return.v1',dispatchId:'TEXTS-2',candidateCommit:successor.binding.candidateCommit,outcome:'succeeded',report:'Successor delivery.',changedPaths:['src/change.mjs','src/extra.mjs']})}]}};
    const finished=runtime.run(()=>finalizeNativeGoldfishHostReturn({root,runner:'claude',input:returned}));
    assert.equal(finished.status,'authored-commit-recorded',JSON.stringify(finished));
    assert.deepEqual(spawnSync('git',['-C',root,'show','--name-only','--format=','HEAD'],{encoding:'utf8'}).stdout.trim().split('\n').sort(),['src/change.mjs','src/extra.mjs']);
  })},

  { id: "NGHS38", name: "a slice with an unreleased AGY reservation counts as started: its cancel needs --started, with or without a registry (Critic F2)", run: () => fixture(({ root }) => {
    const controller=createGovernanceScopeController({hostStateRoot:join(root,'fixture-host')});const plan=controller.planDecision({rootDir:root,decision:'enroll',by:'fixture explicit course'});assert.equal(controller.applyDecision(plan,{activate:true,planSha256:plan.planSha256}).state,'active');
    const original=prepareApprovedItemCourseFixture({root});
    const repository=inspectSignedDescriptorCustodyRepository(root),runtime=createControlledMethodRuntimeFixture({repository,fixtureRoot:join(repository.commonDir,'agent-pipeline/controlled-method-fixtures/original-course'),sessionId:'original-course-owner'});
    const delivery=sliceId=>({schema:'pipeline.item-delivery-briefing.v1',sliceId,itemId:'AC-1',criterionLocator:original.criterionLocator,checks:[{id:'criterion-one',path:'src/change.test.mjs',dependencies:['src/change.mjs','src/change.test.mjs']}]});
    const prepare=sliceId=>runtime.run(()=>prepareGovernedItemQueue({root,itemDelivery:delivery(sliceId),candidate:original.candidate,writeScope:['src/change.mjs']}));
    assert.equal(prepare('ITEM-AC-1').status,'required');
    // An AGY dispatch reserved ITEM-AC-1; nothing released it.
    const journal=join(repository.commonDir,'agent-pipeline/run/agy-authority-contexts');mkdirSync(journal,{recursive:true,mode:0o700});chmodSync(journal,0o700);
    const basis={association:{state:'unbound',target:null},candidate:repository.candidate,operationNonce:'a'.repeat(64),itemDelivery:{itemId:'AC-1',sliceId:'ITEM-AC-1',queuePath:'specs/unit/slice-queue.json',queueSha256:'b'.repeat(64),writeScope:['src/change.mjs']}};
    const entry={schema:'pipeline.agy-authority-lifetime.v2',producerId:'agy-family-dispatch',repositorySha256:nativeManagedDigest({primaryRoot:repository.primaryRoot,commonDir:repository.commonDir}),operationId:'a'.repeat(32),basis,bindingSha256:nativeManagedDigest(basis),phase:'armed',terminal:null,terminalEvidence:null,sourcePaths:[]};
    writeFileSync(join(journal,`op.${entry.operationId}.1.json`),JSON.stringify(entry),{mode:0o600});
    const cancel=(sliceId,started=false)=>cancelUnstartedGovernedItemSlice({root,sliceId,reason:'its AGY run stopped',started,cancelClass:'budget'});
    const absent=cancel('ITEM-AC-1');
    assert.equal(absent.code,'SQ-ITEM-CANCEL-STARTED',JSON.stringify(absent));assert.match(absent.reason,/unreleased AGY reservation/u);assert.match(absent.repair,/slice-queue\.mjs cancel ITEM-AC-1 --started/u);
    assert.equal(initializeSessionAuthorityRegistry({repository},createSessionAuthorityParticipantPorts({repository})).status,'initialized');
    const registered=cancel('ITEM-AC-1');
    assert.equal(registered.code,'SQ-ITEM-CANCEL-STARTED',`a registry whose AGY producer released nothing keeps the slice started: ${JSON.stringify(registered)}`);
    const forced=cancel('ITEM-AC-1',true);
    assert.equal(forced.status,'cancelled',JSON.stringify(forced));assert.equal(forced.started,true);
    // A slice no reservation names is still cancelled without --started.
    assert.equal(prepare('ITEM-AC-2').status,'required');assert.equal(cancel('ITEM-AC-2').status,'cancelled');
  })},

  { id: "NGHS39", name: "a cancel needs a reason class: a missing or unknown class is refused SQ-CANCEL-CLASS with a repair and leaves the queue untouched, a valid class is stored in row.cancelClass, a legacy row reads as unclassified, the repairs teach --class (D75)", run: () => fixture(({ root }) => {
    const controller=createGovernanceScopeController({hostStateRoot:join(root,'fixture-host')});const plan=controller.planDecision({rootDir:root,decision:'enroll',by:'fixture explicit course'});assert.equal(controller.applyDecision(plan,{activate:true,planSha256:plan.planSha256}).state,'active');
    const original=prepareApprovedItemCourseFixture({root});
    const repository=inspectSignedDescriptorCustodyRepository(root),runtime=createControlledMethodRuntimeFixture({repository,fixtureRoot:join(repository.commonDir,'agent-pipeline/controlled-method-fixtures/original-course'),sessionId:'original-course-owner'});
    const delivery=sliceId=>({schema:'pipeline.item-delivery-briefing.v1',sliceId,itemId:'AC-1',criterionLocator:original.criterionLocator,checks:[{id:'criterion-one',path:'src/change.test.mjs',dependencies:['src/change.mjs','src/change.test.mjs']}]});
    const prepare=sliceId=>runtime.run(()=>prepareGovernedItemQueue({root,itemDelivery:delivery(sliceId),candidate:original.candidate,writeScope:['src/change.mjs']}));
    assert.equal(prepare('ITEM-AC-1').status,'required');
    const queuePath=queueFile(root),before=readFileSync(queuePath,'utf8');
    const classes=['budget','wrong-premise','review-defect','integrated-elsewhere','superseded'];
    const held=prepare('ITEM-AC-2');
    assert.equal(held.code,'NGHS-ITEM-INTEGRATION-DEPENDENCY-HELD',JSON.stringify(held));
    assert.match(held.repair,/slice-queue\.mjs cancel <slice id> --reason "<why>" --class <budget\|wrong-premise\|review-defect\|integrated-elsewhere\|superseded>/u);
    const cancel=cancelClass=>runtime.run(()=>cancelUnstartedGovernedItemSlice({root,sliceId:'ITEM-AC-1',reason:'wrong base',...(cancelClass===undefined?{}:{cancelClass})}));
    for(const bad of [undefined,'','whatever','unclassified',7,null]){
      const refused=cancel(bad);
      assert.equal(refused.status,'refused',`${String(bad)}: ${JSON.stringify(refused)}`);assert.equal(refused.code,'SQ-CANCEL-CLASS',String(bad));
      for(const name of classes){assert.ok(refused.reason.includes(name),`reason names ${name}`);assert.ok(refused.repair.includes(name),`repair names ${name}`);}
      assert.equal(readFileSync(queuePath,'utf8'),before,'a refused class leaves the queue untouched');
    }
    const cancelled=cancel('wrong-premise');
    assert.equal(cancelled.status,'cancelled',JSON.stringify(cancelled));
    const stored=JSON.parse(readFileSync(queuePath,'utf8'));
    assert.equal(stored.slices.find(entry=>entry.id==='ITEM-AC-1').cancelClass,'wrong-premise');
    assert.equal(validateSliceQueue(stored).queue.slices.find(entry=>entry.id==='ITEM-AC-1').cancelClass,'wrong-premise');
    // A row cancelled before D75 carries no class and is reported unclassified, never as classified.
    const legacy=structuredClone(stored);delete legacy.slices.find(entry=>entry.id==='ITEM-AC-1').cancelClass;
    const legacyResult=validateSliceQueue(legacy);assert.equal(legacyResult.ok,true,JSON.stringify(legacyResult.errors));
    assert.equal(legacyResult.queue.slices.find(entry=>entry.id==='ITEM-AC-1').cancelClass,'unclassified');
  })},

  { id: "NGHS40", name: "DR1 an aggregate dispatch-readiness assessment lists every failing probe in input order, not only the first", run: async () => {
    const { assessDispatchReadiness } = await import("./dispatch-readiness.mjs");
    const result = assessDispatchReadiness({ probes: [
      { area: "host-identity", observe: () => ({ ok: true }) },
      { area: "reservation", observe: () => ({ code: "R-1", nextAction: "release the reservation" }) },
      { area: "reviewer-admission", observe: () => ({ code: "C-2", nextAction: "run the critic preflight" }) },
    ] });
    assert.equal(result.schema, "pipeline.dispatch-readiness.v1");
    assert.equal(result.status, "blocked");
    assert.deepEqual(result.blockers, [
      { area: "reservation", code: "R-1", nextAction: "release the reservation" },
      { area: "reviewer-admission", code: "C-2", nextAction: "run the critic preflight" },
    ]);
  }},

  { id: "NGHS41", name: "DR2 every blocker carries a non-empty nextAction; a probe without one yields DR-NEXT-ACTION-MISSING", run: async () => {
    const { assessDispatchReadiness } = await import("./dispatch-readiness.mjs");
    const result = assessDispatchReadiness({ probes: [
      { area: "a", observe: () => ({ code: "A-1", nextAction: "do a" }) },
      { area: "b", observe: () => ({ code: "B-1" }) },
      { area: "c", observe: () => ({ code: "C-1", nextAction: "  " }) },
    ] });
    assert.equal(result.blockers.length, 3);
    for (const blocker of result.blockers) assert.ok(typeof blocker.nextAction === "string" && blocker.nextAction.trim().length > 0, JSON.stringify(blocker));
    assert.equal(result.blockers[1].code, "DR-NEXT-ACTION-MISSING");
    assert.equal(result.blockers[2].code, "DR-NEXT-ACTION-MISSING");
    assert.equal(result.blockers[0].code, "A-1");
  }},

  { id: "NGHS42", name: "DR3 a throwing probe yields a typed DR-PROBE-THREW blocker, never an exception, and later probes still run", run: async () => {
    const { assessDispatchReadiness } = await import("./dispatch-readiness.mjs");
    let result;
    assert.doesNotThrow(() => { result = assessDispatchReadiness({ probes: [
      { area: "x", observe: () => { throw new Error("boom"); } },
      { area: "y", observe: () => ({ code: "Y-1", nextAction: "fix y" }) },
    ] }); });
    assert.equal(result.status, "blocked");
    assert.equal(result.blockers.length, 2);
    assert.equal(result.blockers[0].area, "x");
    assert.equal(result.blockers[0].code, "DR-PROBE-THREW");
    assert.ok(result.blockers[0].nextAction.trim().length > 0);
    assert.equal(result.blockers[1].code, "Y-1");
  }},

  { id: "NGHS43", name: "DR4 the assessment is ready only when blockers is empty", run: async () => {
    const { assessDispatchReadiness } = await import("./dispatch-readiness.mjs");
    const ready = assessDispatchReadiness({ probes: [{ area: "a", observe: () => ({ ok: true }) }, { area: "b", observe: () => ({ ok: true }) }] });
    assert.deepEqual(ready, { schema: "pipeline.dispatch-readiness.v1", status: "ready", blockers: [] });
    assert.equal(assessDispatchReadiness({ probes: [] }).status, "ready");
    const blocked = assessDispatchReadiness({ probes: [{ area: "a", observe: () => ({ code: "A", nextAction: "n" }) }] });
    assert.equal(blocked.status, "blocked");
    assert.ok(blocked.blockers.length > 0);
  }},
  { id: "NGHS44", name: "PF-85 1b: every item-delivery refusal names the sanctioned repair: a held-dependency admission refusal and the reservation-publish refusal carry slice-queue.mjs cancel, all five classes and the Dispatch trailer; the owner collision keeps its repair", run: async () => { const mod = await import("./native-goldfish-host-state.mjs"); return fixture(({root,commit,tree,dependencies})=>{
    const classes=['budget','wrong-premise','review-defect','integrated-elsewhere','superseded'];
    const namesRepair=(repair,label)=>{
      assert.equal(typeof repair,'string',`${label}: a non-empty repair is present`);assert.ok(repair.length>0,label);
      assert.match(repair,/slice-queue\.mjs cancel/u,label);
      for(const name of classes)assert.ok(repair.includes(name),`${label} names ${name}`);
      assert.match(repair,/Dispatch: .* \(goldfish\)/u,label);
    };
    const controller=createGovernanceScopeController({hostStateRoot:join(root,"fixture-host")});
    const plan=controller.planDecision({rootDir:root,decision:"enroll",by:"fixture explicit selection"});
    controller.applyDecision(plan,{activate:true,planSha256:plan.planSha256});
    mkdirSync(join(root,".claude"));mkdirSync(join(root,"specs/unit"),{recursive:true});
    writeFileSync(join(root,".claude/pipeline.yaml"),"schema: pipeline.manifest.v0\n");
    writeFileSync(join(root,".claude/pipeline-state.json"),JSON.stringify({schema:"pipeline.state.v0",activeFeature:{id:"unit",planPath:"specs/unit/plan.md",phase:"implementation"},planApproved:true}));
    const item=(id,itemId,path,dependsOn=[])=>({id,title:id,state:"ready",dependsOn,writeScope:[path],tier:"implementor",commitMode:"diff-only",loadClass:"light",delivery:{itemId,criteria:["CR-1"],baseCommit:commit}});
    const queue={schema:"pipeline.slice-queue.v2",feature:"unit",slices:[item("ITEM-A","AC-1","src/change.mjs"),item("ITEM-B","AC-1","src/b.mjs"),item("ITEM-D","AC-2","src/d.mjs",["ITEM-A"])]};
    writeFileSync(join(root,"specs/unit/slice-queue.json"),JSON.stringify(queue));
    assert.equal(resolveGovernedItemQueue({root}).status,"required");
    const statePath=join(root,".claude/pipeline-state.json");
    writeFileSync(statePath,JSON.stringify({...JSON.parse(readFileSync(statePath,"utf8")),continuity:itemContinuity()}));
    chmodSync(statePath,0o600);
    const repository=inspectSignedDescriptorCustodyRepository(root);
    const runtime=createControlledMethodRuntimeFixture({repository,fixtureRoot:join(repository.commonDir,"agent-pipeline/controlled-method-fixtures/item-owner"),sessionId:"item-owner-unit"});
    const ports=createSessionAuthorityParticipantPorts({repository});
    for(const row of ports)assert.doesNotThrow(()=>row.port.readBaseline(),row.producerId);
    assert.equal(initializeSessionAuthorityRegistry({repository},ports).status,"initialized");
    const launch=(id,path,session,toolUseId=`tool-${id}`)=>{
      const binding={...makeBinding({dispatchId:id,commit,tree}),allowedPaths:[path]};
      const input=toolInput("claude",{root,session,toolUseId,binding});
      input.tool_input.prompt+=`\nSlice: ${id}\nWrite scope: ${path}\n`;
      return runtime.run(()=>prepareNativeGoldfishHostState({root,runner:"claude",input},dependencies));
    };
    assert.equal(launch("ITEM-A","src/change.mjs","session-one").ok,true);
    // Pin: the owner collision already carries a repair (reservationFault). D205: it now fires for the same slice dispatched twice;
    // a second slice on the same item with a disjoint scope is admitted (PO 2026-10-30).
    const duplicate=launch("ITEM-A","src/change.mjs","session-two","tool-ITEM-A-again");
    assert.equal(duplicate.reason,"item-delivery-owner-collision");namesRepair(duplicate.repair,'owner collision');
    // C72B-X1-A: a second prepare of the SAME slice says that it was already prepared, gives the one command and the successor id; a scope collision keeps the old text.
    assert.match(duplicate.repair,/slice ITEM-A was already prepared and holds this reservation/u);
    assert.match(duplicate.repair,/worker no longer writes/u);
    assert.match(duplicate.repair,/slice-queue\.mjs cancel ITEM-A --started --reason "<why>" --class wrong-premise, then prepare it again as ITEM-A-r2/u);
    assert.doesNotMatch(duplicate.repair,/slice ITEM-A still holds this reservation/u,"the same-slice text replaces the generic one");
    assert.equal(mod.itemReservationRepair("ITEM-A","item-delivery-scope-collision"),mod.itemReservationRepair("ITEM-A"),"every other reason keeps the generic repair");
    assert.match(mod.itemReservationRepair("ITEM-A","item-delivery-owner-collision"),/ITEM-A-r2/u);
    const sameItemDisjoint=launch("ITEM-B","src/b.mjs","session-two");
    assert.equal(sameItemDisjoint.ok,true,JSON.stringify(sameItemDisjoint));
    // A successor whose dependency is held is refused at the held-dependency branch (not the readiness branch) with a repair.
    const successor=launch("ITEM-D","src/d.mjs","session-three");
    assert.equal(successor.ok,false,JSON.stringify(successor));
    assert.equal(successor.code,"NGHS-ITEM-INTEGRATION-DEPENDENCY-HELD",JSON.stringify(successor));
    assert.ok(!String(successor.reason).startsWith("integration readiness"),`reached the held branch: ${successor.reason}`);
    namesRepair(successor.repair,'held-dependency admission');
    // The reservation-publish refusal is only reachable on an admission race, so it is pinned at its source and through the one shared text.
    assert.equal(typeof mod.heldDependencyRepair,"function","heldDependencyRepair is exported");
    namesRepair(mod.heldDependencyRepair(),'heldDependencyRepair');
    // Live (candidate 23): a started slice whose host commit was lost and whose work was committed by hand has no goldfish commit to wait for.
    assert.match(mod.heldDependencyRepair(),/add --started and use --class integrated-elsewhere/u,"the repair names the route for a started slice");
    assert.match(mod.heldDependencyRepair(),/--parallel-correction\s*\(parallelCorrection:\s*true\)/u,"the repair names --parallel-correction for Critic correction slices touching an integrated slice");
    const source=readFileSync(new URL("./native-goldfish-host-state.mjs",import.meta.url),"utf8");
    assert.match(source,/item-delivery-integration-dependency-held:[^\n]*\n?[^\n]*heldDependencyRepair\(\)|heldDependencyRepair\(\)[^\n]*item-delivery-integration-dependency-held/u,"the reservation-publish throw attaches the repair");
    // PO 2026-10-30: an unreadable registry (a producer refuses its reconcile) names inspect, the routine heal and the human move-aside.
    assert.equal(typeof mod.readinessUnavailableRepair,"function","readinessUnavailableRepair is exported");
    const unavailable=mod.readinessUnavailableRepair();
    assert.match(unavailable,/session-authority-repair\.mjs inspect --root <root>/u);
    assert.match(unavailable,/routine-repair\.mjs run heal --root <root> --reason/u);
    assert.match(unavailable,/move-aside --no-goldfish-running/u);
    assert.match(unavailable,/still reconcile-refused and no Goldfish runs, run [^\n]*move-aside/u);
    assert.match(unavailable,/nothing is deleted/u);
    assert.match(source,/integration readiness \$\{readiness\.status\}[^\n]*repair:readinessUnavailableRepair\(\)/u,"the readiness-unavailable refusal attaches the repair");
  })}},

  { id: "NGHS45", name: "PF-86 (i): two admissions with disjoint scopes both succeed through the lock-free pre-scan, and a third on the first scope sees the first reservation", run: async () => { const mod = await import("./native-goldfish-host-state.mjs"); return fixture(({root,commit,tree,dependencies})=>{
    assert.equal(typeof mod.prescanCommitIntegratedSlices,"function","the pre-scan is exported");
    assert.equal(typeof mod.adoptPrescanInBoundary,"function","the compare-and-adopt step is exported");
    const controller=createGovernanceScopeController({hostStateRoot:join(root,"fixture-host")});
    const plan=controller.planDecision({rootDir:root,decision:"enroll",by:"fixture explicit selection"});
    controller.applyDecision(plan,{activate:true,planSha256:plan.planSha256});
    mkdirSync(join(root,".claude"));mkdirSync(join(root,"specs/unit"),{recursive:true});
    writeFileSync(join(root,".claude/pipeline.yaml"),"schema: pipeline.manifest.v0\n");
    writeFileSync(join(root,".claude/pipeline-state.json"),JSON.stringify({schema:"pipeline.state.v0",activeFeature:{id:"unit",planPath:"specs/unit/plan.md",phase:"implementation"},planApproved:true}));
    const item=(id,itemId,path,dependsOn=[])=>({id,title:id,state:"ready",dependsOn,writeScope:[path],tier:"implementor",commitMode:"diff-only",loadClass:"light",delivery:{itemId,criteria:["CR-1"],baseCommit:commit}});
    writeFileSync(join(root,"specs/unit/slice-queue.json"),JSON.stringify({schema:"pipeline.slice-queue.v2",feature:"unit",slices:[item("ITEM-A","AC-1","src/a.mjs"),item("ITEM-B","AC-2","src/b.mjs"),item("ITEM-C","AC-1","src/c.mjs")]}));
    const statePath=join(root,".claude/pipeline-state.json");
    writeFileSync(statePath,JSON.stringify({...JSON.parse(readFileSync(statePath,"utf8")),continuity:itemContinuity()}));
    chmodSync(statePath,0o600);
    const repository=inspectSignedDescriptorCustodyRepository(root);
    const runtime=createControlledMethodRuntimeFixture({repository,fixtureRoot:join(repository.commonDir,"agent-pipeline/controlled-method-fixtures/item-owner"),sessionId:"item-owner-unit"});
    const ports=createSessionAuthorityParticipantPorts({repository});
    assert.equal(initializeSessionAuthorityRegistry({repository},ports).status,"initialized");
    const launch=(id,path,session)=>{
      const binding={...makeBinding({dispatchId:id,commit,tree}),allowedPaths:[path]};
      const input=toolInput("claude",{root,session,toolUseId:`tool-${id}`,binding});
      input.tool_input.prompt+=`\nSlice: ${id}\nWrite scope: ${path}\n`;
      return runtime.run(()=>prepareNativeGoldfishHostState({root,runner:"claude",input},dependencies));
    };
    const firstLaunch=launch("ITEM-A","src/a.mjs","session-one");
    assert.equal(firstLaunch.ok,true,JSON.stringify(firstLaunch));
    const secondLaunch=launch("ITEM-B","src/b.mjs","session-two");
    assert.equal(secondLaunch.ok,true,JSON.stringify(secondLaunch));
    // D205: disjoint scopes admitted, PO 2026-10-30. The third slice shares ITEM-A's item and its scope (src/a.mjs); the item alone no longer
    // refuses, the overlapping write scope does, so the refusal is the scope collision.
    // A governed queue replacement cannot hide the still-held older reservation of src/a.mjs (as in NGHS07).
    writeFileSync(join(root,"specs/unit/slice-queue.json"),JSON.stringify({schema:"pipeline.slice-queue.v2",feature:"unit",slices:[item("ITEM-C","AC-1","src/a.mjs")]}));
    const third=launch("ITEM-C","src/a.mjs","session-three");
    assert.equal(third.ok,false,JSON.stringify(third));
    assert.equal(third.reason,"item-delivery-scope-collision",JSON.stringify(third));
  })}},

  { id: "NGHS46", name: "PF-86 (ii): a pre-scan is adopted only when the queue digest and the candidate commit still match; a competing change is re-read, never silently overwritten", run: async () => { const mod = await import("./native-goldfish-host-state.mjs");
    assert.equal(typeof mod.prescanCommitIntegratedSlices,"function");assert.equal(typeof mod.adoptPrescanInBoundary,"function");
    const repository={primaryRoot:"/fixture-root",candidate:{commit:"c1"}};
    const governed=(sha,ids)=>({status:"required",sha256:sha,normalized:{slices:ids.map(id=>({id}))}});
    const reads=[];
    const read=({candidateCommit,slices})=>{reads.push([candidateCommit,slices.map(row=>row.id)]);return slices.map(row=>row.id);};
    const key=(g,c)=>JSON.stringify(["commit-integrated",g.sha256,c]);
    // match: one read in total (the pre-scan), the boundary memo is seeded from it
    const g1=governed("a".repeat(64),["S1"]);
    const scan=mod.prescanCommitIntegratedSlices({repository,governed:g1,read});
    assert.equal(reads.length,1);
    const b1={};
    assert.equal(mod.adoptPrescanInBoundary({boundary:b1,repository,governed:g1,prescan:scan,read}).status,"reused");
    assert.equal(reads.length,1,"no second read under the boundary");
    assert.deepEqual(mod.memoPerAdmission(b1,key(g1,"c1"),()=>{throw new Error("memo must be seeded");}),["S1"]);
    // queue digest changed between pre-scan and publish: the delta is re-read under the boundary from the CURRENT queue
    const g2=governed("b".repeat(64),["S1","S2"]);
    const b2={};
    assert.equal(mod.adoptPrescanInBoundary({boundary:b2,repository,governed:g2,prescan:scan,read}).status,"recomputed-after-drift");
    assert.equal(reads.length,2);
    assert.deepEqual(mod.memoPerAdmission(b2,key(g2,"c1"),()=>{throw new Error("memo must be seeded");}),["S1","S2"]);
    // candidate commit changed: same refusal to adopt
    const b3={},moved={primaryRoot:"/fixture-root",candidate:{commit:"c2"}};
    assert.equal(mod.adoptPrescanInBoundary({boundary:b3,repository:moved,governed:g1,prescan:scan,read}).status,"recomputed-after-drift");
    assert.equal(reads.at(-1)[0],"c2");
  }},

  { id: "NGHS47", name: "PF-86 (iii): the pre-scanned admission yields the same integrated set as the unchanged in-boundary read, and a pre-scan fault or an absent queue falls back to it", run: async () => { const mod = await import("./native-goldfish-host-state.mjs");
    assert.equal(typeof mod.prescanCommitIntegratedSlices,"function");assert.equal(typeof mod.adoptPrescanInBoundary,"function");
    const repository={primaryRoot:"/fixture-root",candidate:{commit:"c1"}};
    const g={status:"required",sha256:"c".repeat(64),normalized:{slices:[{id:"S1"},{id:"S2"}]}};
    const read=({slices})=>slices.map(row=>row.id).filter(id=>id==="S2");
    const key=JSON.stringify(["commit-integrated",g.sha256,"c1"]);
    const direct=read({slices:g.normalized.slices});
    const withScan={};mod.adoptPrescanInBoundary({boundary:withScan,repository,governed:g,prescan:mod.prescanCommitIntegratedSlices({repository,governed:g,read}),read});
    const without={};assert.equal(mod.adoptPrescanInBoundary({boundary:without,repository,governed:g,prescan:null,read}).status,"computed");
    assert.deepEqual(mod.memoPerAdmission(withScan,key,()=>[]),direct);
    assert.deepEqual(mod.memoPerAdmission(without,key,()=>[]),direct);
    assert.equal(mod.prescanCommitIntegratedSlices({repository,governed:{status:"absent"},read}),null);
  }},

  { id: "NGHS48", name: "PF-86 c2 (i): the lock-free registry read returns the same admission facts as the in-lock path for an unchanged registry", run: async () => { const mod = await import("./native-goldfish-host-state.mjs"); const reg = await import("./session-authority-registry.mjs"); return fixture((env)=>{
    assert.equal(typeof reg.readSessionAuthorityGeneration,"function");assert.equal(typeof reg.withSessionAuthorityReadScope,"function");assert.equal(typeof mod.prescanAdmissionFacts,"function");assert.equal(typeof mod.adoptAdmissionFacts,"function");
    const {repository,governed}=governedRegistryFixture(env);
    const generation=reg.readSessionAuthorityGeneration({repository});
    assert.match(generation,/^[0-9a-f]{64}$/u);
    const facts=mod.prescanAdmissionFacts({repository,governed,dependsOn:[]});
    assert.equal(facts.generation,generation);
    const viaFacts=reg.withSessionAuthorityBoundary({repository},boundary=>{const status=mod.adoptAdmissionFacts({boundary,repository,governed,facts}).status;return {status,settled:[...mod.readSettledItemSliceIds({repository,boundary,governed})].sort(),native:mod.readNativeIntegratedSlices({governed,repository,boundary,only:new Set()}).integrated};});
    const direct=reg.withSessionAuthorityBoundary({repository},boundary=>({settled:[...mod.readSettledItemSliceIds({repository,boundary,governed})].sort(),native:mod.readNativeIntegratedSlices({governed,repository,boundary,only:new Set()}).integrated}));
    assert.equal(viaFacts.status,"reused");
    assert.deepEqual({settled:viaFacts.settled,native:viaFacts.native},direct);
  })}},

  { id: "NGHS49", name: "PF-86 c2 (ii): a registry generation, queue digest or candidate commit that moved between read and publish is detected and the facts are re-read under the boundary, never adopted", run: async () => { const mod = await import("./native-goldfish-host-state.mjs"); const reg = await import("./session-authority-registry.mjs"); return fixture((env)=>{
    const {repository,governed}=governedRegistryFixture(env);
    const facts=mod.prescanAdmissionFacts({repository,governed,dependsOn:[]});
    const direct=reg.withSessionAuthorityBoundary({repository},boundary=>[...mod.readSettledItemSliceIds({repository,boundary,governed})].sort());
    for(const forged of [{...facts,generation:"0".repeat(64)},{...facts,queueSha256:"1".repeat(64)},{...facts,candidateCommit:"2".repeat(40)}]) {
      const got=reg.withSessionAuthorityBoundary({repository},boundary=>({status:mod.adoptAdmissionFacts({boundary,repository,governed,facts:forged}).status,settled:[...mod.readSettledItemSliceIds({repository,boundary,governed})].sort()}));
      assert.equal(got.status,"recomputed-after-drift");assert.deepEqual(got.settled,direct);
    }
    assert.equal(reg.withSessionAuthorityBoundary({repository},boundary=>mod.adoptAdmissionFacts({boundary,repository,governed,facts:null}).status),"computed");
    // the read scope itself refuses a result whose generation moved while it ran
    assert.throws(()=>reg.withSessionAuthorityReadScope({repository,generationOf:(()=>{let n=0;return ()=>"g"+(n++);})()},()=>"x"),/read-generation-drift/u);
  })}},

  { id: "NGHS50", name: "PF-86 c2 (iii): a slow admission scan does not hold the registry lock, a second admission acquires it while the first scan runs", run: async () => { const mod = await import("./native-goldfish-host-state.mjs"); return fixture((env)=>{
    const {repository,governed}=governedRegistryFixture(env);
    let child=null;
    const facts=mod.prescanAdmissionFacts({repository,governed,dependsOn:[],slowScan:()=>{
      // the URLs are embedded in the script, never passed as extra args: with `-e` an extra arg becomes process.argv[1], and model-family-approval-request.mjs (imported transitively) runs realpathSync(process.argv[1]) in its main-module guard
      const script=`const {withSessionAuthorityBoundary}=await import(${JSON.stringify(new URL("./session-authority-registry.mjs",import.meta.url).href)});const {inspectSignedDescriptorCustodyRepository}=await import(${JSON.stringify(new URL("./worktree-lifecycle.mjs",import.meta.url).href)});withSessionAuthorityBoundary({repository:inspectSignedDescriptorCustodyRepository(${JSON.stringify(env.root)})},()=>{process.stdout.write('entered');});`;
      child=spawnSync(process.execPath,["--input-type=module","-e",script],{encoding:"utf8",timeout:60000});
    }});
    assert.ok(facts);assert.equal(child.stdout,"entered",child.stderr);assert.equal(child.status,0);
  })}},

  { id: "NGHS51", name: "PF-86 c2 (iv): every pre-existing registry and host-state export keeps its name and arity", run: async () => { const mod = await import("./native-goldfish-host-state.mjs"); const reg = await import("./session-authority-registry.mjs");
    for(const name of ["withSessionAuthorityBoundary","inspectSourceOwnedSessionAuthorityProducerRecord","inspectSourceOwnedSessionAuthorityMemberRecord","inspectSourceOwnedSessionAuthorityMemberRecords","initializeSessionAuthorityRegistry"])assert.equal(typeof reg[name],"function",name);
    assert.equal(reg.withSessionAuthorityBoundary.length,2);
    for(const name of ["readNativeIntegratedSlices","readSettledItemSliceIds","memoPerAdmission","prescanCommitIntegratedSlices","adoptPrescanInBoundary","inspectNativeMemberRecords"])assert.equal(typeof mod[name],"function",name);
    assert.equal(mod.memoPerAdmission.length,3);
  }},

  { id: "NGHS52", name: "PF-85 1a: continuationOf is admitted only for a budget or wrong-premise cancelled predecessor; any other predecessor is refused with the sanctioned repair", run: () => fixture(({ root }) => {
    const controller=createGovernanceScopeController({hostStateRoot:join(root,'fixture-host')});const plan=controller.planDecision({rootDir:root,decision:'enroll',by:'fixture explicit course'});assert.equal(controller.applyDecision(plan,{activate:true,planSha256:plan.planSha256}).state,'active');
    const original=prepareApprovedItemCourseFixture({root});
    const repository=inspectSignedDescriptorCustodyRepository(root),runtime=createControlledMethodRuntimeFixture({repository,fixtureRoot:join(repository.commonDir,'agent-pipeline/controlled-method-fixtures/original-course'),sessionId:'original-course-owner'});
    const delivery=(sliceId,extra={})=>({schema:'pipeline.item-delivery-briefing.v1',sliceId,itemId:'AC-1',criterionLocator:original.criterionLocator,checks:[{id:'criterion-one',path:'src/change.test.mjs',dependencies:['src/change.mjs','src/change.test.mjs']}],...extra});
    const prepare=(sliceId,extra)=>runtime.run(()=>prepareGovernedItemQueue({root,itemDelivery:delivery(sliceId,extra),candidate:original.candidate,writeScope:['src/change.mjs']}));
    const cancel=(sliceId,cancelClass)=>runtime.run(()=>cancelUnstartedGovernedItemSlice({root,sliceId,reason:'stopped',cancelClass}));
    const queuePath=queueFile(root),rowOf=id=>JSON.parse(readFileSync(queuePath,'utf8')).slices.find(entry=>entry.id===id);
    const refusedWith=(label,sliceId,predecessor,reason)=>{
      const before=readFileSync(queuePath,'utf8'),refused=prepare(sliceId,{continuationOf:predecessor});
      assert.equal(refused.status,'refused',`${label}: ${JSON.stringify(refused)}`);assert.equal(refused.code,'NGHS-ITEM-CONTINUATION-PREDECESSOR-INVALID',`${label}: ${JSON.stringify(refused)}`);
      assert.match(refused.reason,reason,label);assert.match(refused.repair,/slice-queue\.mjs cancel <slice id> --class budget/u,label);assert.match(refused.repair,/regenerate the binding/u,label);
      assert.equal(readFileSync(queuePath,'utf8'),before,`${label}: a refused continuation leaves the queue untouched`);
    };
    assert.equal(prepare('ITEM-AC-1').status,'required');
    refusedWith('ready predecessor','ITEM-AC-2','ITEM-AC-1',/ready/u);
    refusedWith('unknown predecessor','ITEM-AC-2','ITEM-NOPE',/ITEM-NOPE/u);
    assert.equal(cancel('ITEM-AC-1','budget').status,'cancelled');
    const budget=prepare('ITEM-AC-2',{continuationOf:'ITEM-AC-1'});
    assert.equal(budget.status,'required',JSON.stringify(budget));
    assert.equal(rowOf('ITEM-AC-2').continuationOf,'ITEM-AC-1');assert.deepEqual(rowOf('ITEM-AC-2').dependsOn,[]);
    const stored=JSON.parse(readFileSync(queuePath,'utf8')),validated=validateSliceQueue(stored);
    assert.equal(validated.ok,true,JSON.stringify(validated.errors));assert.equal(validated.queue.slices.find(entry=>entry.id==='ITEM-AC-2').continuationOf,'ITEM-AC-1');
    assert.equal(cancel('ITEM-AC-2','wrong-premise').status,'cancelled');
    const premise=prepare('ITEM-AC-3',{continuationOf:'ITEM-AC-2'});
    assert.equal(premise.status,'required',JSON.stringify(premise));assert.equal(rowOf('ITEM-AC-3').continuationOf,'ITEM-AC-2');
    assert.equal(cancel('ITEM-AC-3','review-defect').status,'cancelled');
    refusedWith('other-class predecessor','ITEM-AC-4','ITEM-AC-3',/review-defect/u);
    const plain=prepare('ITEM-AC-5');
    assert.equal(plain.status,'required',JSON.stringify(plain));assert.equal('continuationOf' in rowOf('ITEM-AC-5'),false,'a briefing without the field leaves the row without it');
  })},

  { id: "NGHS53", name: "PF-85 1a: validateItemDeliveryBriefing accepts an absent or safe-id continuationOf and refuses any other type or shape", run: async () => {
    const { validateItemDeliveryBriefing } = await import("./native-goldfish-host-return.mjs");
    const base={schema:'pipeline.item-delivery-briefing.v1',sliceId:'ITEM-AC-2',itemId:'AC-1',criterionLocator:{schema:'pipeline.critic-criterion-locator.v1',sourcePath:'specs/unit/spec.md',sourceSha256:'a'.repeat(64),criterionId:'AC-1',startByte:0,endByte:10,excerptSha256:'b'.repeat(64)},checks:[{id:'criterion-one',path:'src/change.test.mjs',dependencies:['src/change.mjs','src/change.test.mjs']}]};
    assert.equal(validateItemDeliveryBriefing(base).ok,true,'no field validates as before');
    assert.equal(validateItemDeliveryBriefing({...base,continuationOf:'ITEM-AC-1'}).ok,true,'a safe task id validates');
    for(const bad of [7,'',null,['ITEM-AC-1'],{},'has space','../x','x'.repeat(200),true]){
      const verdict=validateItemDeliveryBriefing({...base,continuationOf:bad});
      assert.equal(verdict.ok,false,JSON.stringify(bad));assert.equal(verdict.code,'NGHR-ITEM-DELIVERY-SHAPE',JSON.stringify(bad));
    }
  }},

  { id: "NGHS54", name: "D195: a command check runs exactly the registered command; the row records the command id and the exact command string", run: () => fixture(({root})=>{
    const h=commandCheckHarness(root),candidate=h.calibrate([{id:'make-check',command:'node check.mjs'}],0);
    const observed=executeGovernedItemDeliveryChecks({root,itemDelivery:h.delivery('make-check'),candidate});
    assert.equal(observed.code,'SQ-TARGETED-CHECKS-PASSED',JSON.stringify(observed));
    const [row]=observed.evidence.results;
    assert.equal(row.commandId,'make-check');assert.equal(row.command,'node check.mjs');assert.equal(row.status,0);assert.equal(row.args,undefined);assert.equal(row.path,'project/pipeline.json');
    assert.ok(observed.evidence.files.some(file=>file.path==='project/pipeline.json'),'the calibration digest binds the run');
    assert.equal(inspectGovernedItemDeliveryChecks({root,handle:observed.handle,candidate,itemDelivery:h.delivery('make-check')}).verdict,'passed');
  })},
  { id: "NGHS55", name: "D195: a failing registered command fails the check", run: () => fixture(({root})=>{
    const h=commandCheckHarness(root),candidate=h.calibrate([{id:'make-check',command:'node check.mjs'}],3);
    const observed=executeGovernedItemDeliveryChecks({root,itemDelivery:h.delivery('make-check'),candidate});
    assert.equal(observed.code,'SQ-TARGETED-CHECKS-FAILED',JSON.stringify(observed));
    assert.equal(observed.evidence.results[0].status,3);assert.equal(observed.evidence.verdict,'failed');
  })},
  { id: "NGHS56", name: "D195: a command id that is no longer registered is refused item-check-command-unregistered", run: () => fixture(({root})=>{
    const h=commandCheckHarness(root);h.calibrate([{id:'make-check',command:'node check.mjs'}],0);
    const candidate=h.calibrate([{id:'other-check',command:'node check.mjs'}],0);
    const refused=executeGovernedItemDeliveryChecks({root,itemDelivery:h.delivery('make-check'),candidate});
    assert.equal(refused.status,'refused',JSON.stringify(refused));assert.match(refused.reason,/item-check-command-unregistered/);
  })},
  { id: "NGHS57", name: "D195: a delivery that changes the calibration path of a command check is refused at first delivery; the .test form is not asked", run: () => fixture(({root})=>{
    const h=commandCheckHarness(root),base=h.calibrate([{id:'make-check',command:'node check.mjs'}],0);
    const candidate=h.calibrate([{id:'make-check',command:'node check.mjs'},{id:'weaker',command:'node -e 0'}],0);
    const refused=executeGovernedItemDeliveryChecks({root,itemDelivery:h.delivery('make-check'),candidate,baseCommit:base.commit});
    assert.equal(refused.status,'refused',JSON.stringify(refused));assert.match(refused.reason,/native-item-check-source-amendment-required/);
    const untouched=executeGovernedItemDeliveryChecks({root,itemDelivery:h.delivery('make-check'),candidate,baseCommit:candidate.commit});
    assert.equal(untouched.code,'SQ-TARGETED-CHECKS-PASSED',JSON.stringify(untouched));
  })},
  { id: "NGHS58", name: "D205: the one shared reservation predicate refuses only the same slice or an overlapping (or unjudgeable) write scope; the same item or criterion alone does not", run: async () => { const mod = await import("./native-goldfish-host-state.mjs");
    assert.equal(typeof mod.itemReservationCollision,"function","the shared predicate is exported (one core for the native and the Antigravity route)");
    const row=(sliceId,writeScope,itemId="AC-1",criterionSha256="c".repeat(64))=>({sliceId,itemId,criterionSha256,writeScope});
    // D205: disjoint scopes admitted, PO 2026-10-30: same item, same criterion, disjoint scopes do not collide.
    assert.equal(mod.itemReservationCollision(row("A",["src/a.mjs"]),row("B",["src/b.mjs"])),null);
    assert.equal(mod.itemReservationCollision(row("A",["src/a.mjs"]),row("B",["src/b.mjs"],"AC-2","d".repeat(64))),null);
    // The same slice is never admitted twice, whatever its scope.
    assert.equal(mod.itemReservationCollision(row("A",["src/a.mjs"]),row("A",["src/b.mjs"])),"same-slice");
    // Overlapping scopes keep the scope refusal.
    assert.equal(mod.itemReservationCollision(row("A",["src/shared/**"]),row("B",["src/shared/x.mjs"])),"scope");
    // A scope that cannot be judged overlaps (the safe direction), and a reservation that names no slice is judged by scope alone.
    assert.equal(mod.itemReservationCollision(row("A",["../outside"]),row("B",["src/b.mjs"])),"scope");
    assert.equal(mod.itemReservationCollision(row(null,["src/a.mjs"]),row("B",["src/b.mjs"])),null);
    assert.equal(mod.itemReservationCollision(row(null,["src/a.mjs"]),row("B",["src/a.mjs"])),"scope");
    assert.equal("CRITERION_OWNER_COLLISION_TEACHING" in mod,false,"the PF-66 criterion-owner teaching is unreachable under D205 and is removed");
  }},
  { id: "NGHS59", name: "D205: two slices on the same item and the same criterion with disjoint scopes are both admitted, author at the same time, land one on top of the other's delivery commit (foreignCommits) and the settled set frees both", run: () => fixture(({root})=>{
    // D205: disjoint scopes admitted, PO 2026-10-30. NGHS17 drives the concurrent lineage with two items; this drives it with the one placeholder item and criterion every maintenance package binds.
    const controller=createGovernanceScopeController({hostStateRoot:join(root,'fixture-host')}),plan=controller.planDecision({rootDir:root,decision:'enroll',by:'fixture explicit original course'});assert.equal(controller.applyDecision(plan,{activate:true,planSha256:plan.planSha256}).state,'active');
    mkdirSync(join(root,'src'),{recursive:true});writeFileSync(join(root,'src/second.mjs'),"export const value='expected';\n");writeFileSync(join(root,'src/second.test.mjs'),"import test from 'node:test';import assert from 'node:assert/strict';import {value} from './second.mjs';test('second original criterion',()=>assert.equal(value,'expected'));\n");
    const original=prepareApprovedItemCourseFixture({root}),repository=inspectSignedDescriptorCustodyRepository(root),runtime=createControlledMethodRuntimeFixture({repository,fixtureRoot:join(repository.commonDir,'agent-pipeline/controlled-method-fixtures/parallel-same-item'),sessionId:'parallel-same-item-owner'});
    initializeSessionAuthorityRegistry({repository},createSessionAuthorityParticipantPorts({repository}));
    const items={};
    for(const [id,path] of [['LEFT','change'],['RIGHT','second']]){
      const itemDelivery={schema:'pipeline.item-delivery-briefing.v1',sliceId:id,itemId:'AC-1',criterionLocator:original.criterionLocator,checks:[{id:'original-criterion',path:`src/${path}.test.mjs`,dependencies:[`src/${path}.mjs`,`src/${path}.test.mjs`]}]},binding={...makeBinding({dispatchId:id,commit:original.candidate.commit,tree:original.candidate.tree}),allowedPaths:[`src/${path}.mjs`],schema:'pipeline.native-goldfish-host-briefing.v3',model:'sonnet',effort:'medium',itemDelivery};
      const input=toolInput('claude',{root,session:`session-${id}`,toolUseId:`tool-${id}`,binding});input.tool_input.prompt=input.tool_input.prompt.replace('host-commit:v1','host-commit:v3')+`\nSlice: ${id}\nWrite scope: src/${path}.mjs\n`;
      const prepared=runtime.run(()=>prepareNativeGoldfishHostState({root,runner:'claude',input}));assert.equal(prepared.ok,true,`${id}: ${JSON.stringify(prepared)}`);items[id]={binding,input,prepared,path};
    }
    for(const item of Object.values(items))writeFileSync(join(root,`src/${item.path}.mjs`),`export const value='expected'; // ${item.binding.dispatchId} simultaneous author\n`);
    const returned=id=>{const item=items[id];return {...item.input,hook_event_name:'PostToolUse',tool_response:{status:'completed',resolvedModel:item.binding.model,content:[{type:'text',text:JSON.stringify({schema:'pipeline.native-goldfish-host-return.v1',dispatchId:id,candidateCommit:item.binding.candidateCommit,outcome:'succeeded',report:'Same item and criterion, disjoint scope, completed.',changedPaths:[`src/${item.path}.mjs`]})}]}};};
    const first=runtime.run(()=>finalizeNativeGoldfishHostReturn({root,runner:'claude',input:returned('LEFT')}));assert.equal(first.status,'authored-commit-recorded',JSON.stringify(first));assert.equal(first.delivery.checkStatus.verdict,'passed');
    const second=runtime.run(()=>finalizeNativeGoldfishHostReturn({root,runner:'claude',input:returned('RIGHT')}));assert.equal(second.status,'authored-commit-recorded',JSON.stringify(second));assert.equal(second.delivery.checkStatus.verdict,'passed');
    assert.equal(spawnSync('git',['-C',root,'rev-parse',`${second.commit}^`],{encoding:'utf8'}).stdout.trim(),first.commit,'the second slice lands on top of the first slice\'s delivery commit');
    for(const id of ['LEFT','RIGHT'])assert.equal(runtime.run(()=>integrateNativeGoldfishItemDelivery({root,pendingSha256:items[id].prepared.sha256})).status,'integrated');
    const readiness=runtime.run(()=>observeGovernedItemIntegrationReadiness({root}));assert.deepEqual([...readiness.integrated].sort(),['LEFT','RIGHT'],'the settled set frees both slices');
  })},

  // AC-108 (closest accepted criterion): the governed queue keeps its working copy under the Git common directory; the tracked file is the handover copy.
  { id: "NGHS60", name: "AC-108 queue location: a repository holding only the handover copy reads it byte-identical (the digest is of the bytes read) and a read never creates the working copy", run: () => fixture((env) => {
    const {governed}=governedRegistryFixture(env),location=sliceQueueLocation({root:env.root,planDir:'specs/unit'});
    const bytes=readFileSync(join(env.root,'specs/unit/slice-queue.json'));
    assert.equal(governed.status,'required',JSON.stringify(governed));
    assert.equal(governed.path,'specs/unit/slice-queue.json','governed.path stays the handover path, so an old pending state keeps validating');
    assert.equal(governed.workingPath,location.workingPath);
    assert.equal(governed.sha256,createHash('sha256').update(bytes).digest('hex'),'the seed is read byte-identical, never re-serialised');
    assert.equal(existsSync(location.workingPath),false,'a read never writes');
    assert.ok(location.workingPath.startsWith(realpathSync(env.commonDir)),'the working copy lives under the Git common directory');
  })},

  { id: "NGHS61", name: "AC-108 queue location: the handover copy is adopted while the working copy is unchanged since the last import, and a conflict (both changed) keeps the working copy and says so", run: () => fixture((env) => {
    const {governed:seed}=governedRegistryFixture(env),location=sliceQueueLocation({root:env.root,planDir:'specs/unit'});
    const withSlice=(queue,id)=>({...queue,slices:[...queue.slices,{id,title:id,state:'ready',dependsOn:[],writeScope:[`src/${id}.mjs`],tier:'implementor',commitMode:'diff-only',loadClass:'light',delivery:{itemId:'AC-3',criteria:['CR-1'],baseCommit:env.commit}}]});
    const bytesOf=queue=>Buffer.from(JSON.stringify(queue,null,2)+'\n'),sha=bytes=>createHash('sha256').update(bytes).digest('hex');
    const pre=readSliceQueueSource(location,{maxBytes:SLICE_QUEUE_MAX_BYTES});assert.equal(pre.source,'handover');
    const mine=bytesOf(withSlice(seed.queue,'MINE'));writeWorkingQueue(location,mine,pre);
    const afterWrite=resolveGovernedItemQueue({root:env.root});assert.equal(afterWrite.sha256,sha(mine));assert.equal(afterWrite.handoverConflict,false);
    const theirs=bytesOf(withSlice(seed.queue,'THEIRS'));writeFileSync(join(env.root,'specs/unit/slice-queue.json'),theirs);
    const adopted=resolveGovernedItemQueue({root:env.root});assert.equal(adopted.sha256,sha(theirs),'another machine pushed a newer handover copy and nothing here changed the working copy');assert.equal(adopted.handoverConflict,false);
    assert.deepEqual(readFileSync(location.workingPath),mine,'adopting is a read: the working copy is untouched');
    // both changed: this machine writes its working copy on top of the adopted one while the handover copy moves on again
    writeFileSync(join(env.root,'specs/unit/slice-queue.json'),bytesOf(withSlice(seed.queue,'ELSEWHERE')));
    writeFileSync(location.workingPath,bytesOf(withSlice(withSlice(seed.queue,'THEIRS'),'MORE')));
    const conflict=resolveGovernedItemQueue({root:env.root});assert.equal(conflict.handoverConflict,true);assert.ok(conflict.queue.slices.some(row=>row.id==='MORE'),'the working copy wins');
    const taken=takeHandoverQueue(location,{maxBytes:SLICE_QUEUE_MAX_BYTES});assert.equal(taken.status,'taken');
    const resolved=resolveGovernedItemQueue({root:env.root});assert.equal(resolved.handoverConflict,false);assert.ok(resolved.queue.slices.some(row=>row.id==='ELSEWHERE'));
  })},

  { id: "NGHS62", name: "AC-108 queue location: a dispatch binding writes the working copy only (git status unchanged, the handover path untouched), a branch switch keeps the queue, a rollback restores it, and a linked worktree resolves the same working copy", run: () => fixture(({ root }) => {
    const controller=createGovernanceScopeController({hostStateRoot:join(root,'fixture-host')});const plan=controller.planDecision({rootDir:root,decision:'enroll',by:'fixture explicit course'});assert.equal(controller.applyDecision(plan,{activate:true,planSha256:plan.planSha256}).state,'active');
    const original=prepareApprovedItemCourseFixture({root});
    const repository=inspectSignedDescriptorCustodyRepository(root),runtime=createControlledMethodRuntimeFixture({repository,fixtureRoot:join(repository.commonDir,'agent-pipeline/controlled-method-fixtures/original-course'),sessionId:'original-course-owner'});
    initializeSessionAuthorityRegistry({repository},createSessionAuthorityParticipantPorts({repository}));
    const delivery=sliceId=>({schema:'pipeline.item-delivery-briefing.v1',sliceId,itemId:'AC-1',criterionLocator:original.criterionLocator,checks:[{id:'criterion-one',path:'src/change.test.mjs',dependencies:['src/change.mjs','src/change.test.mjs']}]});
    const prepare=sliceId=>runtime.run(()=>prepareGovernedItemQueue({root,itemDelivery:delivery(sliceId),candidate:original.candidate,writeScope:['src/change.mjs']}));
    const git=(...args)=>spawnSync('git',['-C',root,'-c','user.name=Fixture','-c','user.email=fixture@example.invalid','-c',`core.hooksPath=${devNull}`,'-c','commit.gpgsign=false',...args],{encoding:'utf8'});
    const location=sliceQueueLocation({root,planDir:'specs/unit'}),statusBefore=git('status','--porcelain').stdout;
    const created=prepare('ITEM-AC-1');assert.equal(created.status,'required',JSON.stringify(created));
    assert.equal(created.path,'specs/unit/slice-queue.json');assert.equal(created.workingPath,location.workingPath);
    assert.equal(existsSync(join(root,created.path)),false,'a dispatch binding never writes the tracked handover path');
    assert.equal(git('status','--porcelain').stdout,statusBefore,'a dispatch binding leaves the working tree exactly as it was');
    assert.equal(createHash('sha256').update(readFileSync(location.workingPath)).digest('hex'),created.sha256);
    assert.equal(git('switch','-q','-c','other-branch').status,0);
    assert.equal(resolveGovernedItemQueue({root}).sha256,created.sha256,'a branch switch does not drag the queue along');
    const linked=mkdtempSync(join(nativeContractFixtureParent(),'linked-'));
    try{assert.equal(git('worktree','add','-q','--detach',linked).status,0);assert.equal(sliceQueueLocation({root:realpathSync(linked),planDir:'specs/unit'}).workingPath,location.workingPath,'a linked worktree resolves the same working copy');}finally{git('worktree','remove','--force',linked);rmSync(linked,{recursive:true,force:true});}
    const rolled=rollbackGovernedItemQueue(created.written);assert.equal(rolled.code,'SQ-ROLLBACK-REMOVED',JSON.stringify(rolled));assert.equal(existsSync(location.workingPath),false,'the rollback restores the absent queue');
  })},

  { id: "NGHS63", name: "AC-108 queue location: the first write after a fresh checkout materialises the working copy from the handover bytes and leaves the handover copy as it was", run: () => fixture(({ root }) => {
    const controller=createGovernanceScopeController({hostStateRoot:join(root,'fixture-host')});const plan=controller.planDecision({rootDir:root,decision:'enroll',by:'fixture explicit course'});assert.equal(controller.applyDecision(plan,{activate:true,planSha256:plan.planSha256}).state,'active');
    const original=prepareApprovedItemCourseFixture({root});
    const repository=inspectSignedDescriptorCustodyRepository(root),runtime=createControlledMethodRuntimeFixture({repository,fixtureRoot:join(repository.commonDir,'agent-pipeline/controlled-method-fixtures/original-course'),sessionId:'original-course-owner'});
    initializeSessionAuthorityRegistry({repository},createSessionAuthorityParticipantPorts({repository}));
    const delivery=sliceId=>({schema:'pipeline.item-delivery-briefing.v1',sliceId,itemId:'AC-1',criterionLocator:original.criterionLocator,checks:[{id:'criterion-one',path:'src/change.test.mjs',dependencies:['src/change.mjs','src/change.test.mjs']}]});
    const location=sliceQueueLocation({root,planDir:'specs/unit'});
    const created=runtime.run(()=>prepareGovernedItemQueue({root,itemDelivery:delivery('ITEM-AC-1'),candidate:original.candidate,writeScope:['src/change.mjs']}));assert.equal(created.status,'required',JSON.stringify(created));
    // a second machine's checkout: only the handover copy (the working bytes, exported) exists
    const handoverBytes=readFileSync(location.workingPath);writeFileSync(join(root,'specs/unit/slice-queue.json'),handoverBytes);rmSync(location.workingPath);rmSync(location.sidecarPath,{force:true});
    const fresh=resolveGovernedItemQueue({root});assert.equal(fresh.sha256,created.sha256,'the handover copy is read byte-identical, so a pending state bound to this digest does not drift');assert.equal(existsSync(location.workingPath),false);
    const cancelled=runtime.run(()=>cancelUnstartedGovernedItemSlice({root,sliceId:'ITEM-AC-1',reason:'never started',cancelClass:'superseded'}));assert.equal(cancelled.status,'cancelled',JSON.stringify(cancelled));
    assert.equal(JSON.parse(readFileSync(location.workingPath,'utf8')).slices[0].state,'cancelled','the write landed in the working copy');
    assert.deepEqual(readFileSync(join(root,'specs/unit/slice-queue.json')),handoverBytes,'the handover copy is not touched by a dispatch-side write');
  })},

  { id: "NGHS64", name: "AC-108 slice-queue.mjs: validate reports the source and the handover conflict, and import --take-handover replaces the working copy with the handover bytes", run: () => fixture((env) => {
    const {governed:seed}=governedRegistryFixture(env),location=sliceQueueLocation({root:env.root,planDir:'specs/unit'});
    const bytesOf=queue=>Buffer.from(JSON.stringify(queue,null,2)+'\n');
    const extra=id=>({...seed.queue,slices:[...seed.queue.slices,{id,title:id,state:'ready',dependsOn:[],writeScope:[`src/${id}.mjs`],tier:'implementor',commitMode:'diff-only',loadClass:'light',delivery:{itemId:'AC-3',criteria:['CR-1'],baseCommit:env.commit}}]});
    writeWorkingQueue(location,bytesOf(extra('MINE')),readSliceQueueSource(location,{maxBytes:SLICE_QUEUE_MAX_BYTES}));
    const theirs=bytesOf(extra('THEIRS'));writeFileSync(join(env.root,'specs/unit/slice-queue.json'),theirs);writeFileSync(location.workingPath,bytesOf(extra('MORE')));
    const priorCwd=process.cwd();process.chdir(env.root);
    try{
      const conflicted=runCli(['validate']);assert.equal(conflicted.exit,0,JSON.stringify(conflicted));assert.equal(conflicted.output.handoverConflict,true);assert.match(conflicted.output.repair,/import --take-handover/u);
      assert.equal(runCli(['import']).exit,2,'import needs --take-handover');
      const taken=runCli(['import','--take-handover']);assert.equal(taken.exit,0,JSON.stringify(taken));assert.equal(taken.output.status,'taken');
      assert.equal(runCli(['validate']).output.handoverConflict,false);
    }finally{process.chdir(priorCwd);}
    assert.deepEqual(readFileSync(location.workingPath),theirs);
  })},

  { id: "NGHS65", name: "E4: the pre-launch publish waits for a sibling launch's registry lock within the admission deadline instead of refusing at the first bounded wait; a lock met after the boundary ran is never retried", run: () => {
    const held=()=>Object.assign(new Error('registry-lock-held'),{code:'SDC-LOCK-HELD'});
    let clock=0;const sleep=ms=>{clock+=ms;},now=()=>clock;
    // Two held answers (the sibling's cycle), then the lock is free: the publish succeeds on the third attempt.
    let calls=0;
    const ok=retryPublishWhileLockHeld(()=>{calls+=1;if(calls<3)throw held();return {ok:true};},{startMs:0,budgetMs:295000,now},{sleep,now});
    assert.deepEqual([ok,calls],[{ok:true},3]);
    // G20-40 (measured 2026-11-07): a sibling launch of the same reply held the lock while this admission's own attempt spent 64 s in its
    // lock-free prescan; a retry window fixed at 60 s from the first attempt had already expired, so the launch refused SDC-LOCK-HELD
    // with 150 s of its admission budget left. The window is what remains of the admission deadline, however long one attempt takes.
    clock=0;calls=0;
    const slow=retryPublishWhileLockHeld(()=>{calls+=1;if(calls===1){clock+=64000;throw held();}return {ok:true};},{startMs:0,budgetMs:295000,now},{sleep,now});
    assert.deepEqual([slow,calls],[{ok:true},2]);
    // The budget is what remains of the admission deadline: with 100 ms left the held lock is refused, typed, after the wait.
    clock=0;calls=0;
    assert.throws(()=>retryPublishWhileLockHeld(()=>{calls+=1;throw held();},{startMs:0,budgetMs:100,now},{sleep,now}),error=>error.code==='SDC-LOCK-HELD');
    assert.ok(calls>=1&&clock<=100+1000,`bounded by the deadline: ${calls} calls, ${clock} ms`);
    // A lock refusal raised after the boundary callback entered (something may be written) is rethrown at once.
    clock=0;calls=0;
    assert.throws(()=>retryPublishWhileLockHeld(entered=>{calls+=1;entered.value=true;throw held();},{startMs:0,budgetMs:295000,now},{sleep,now}),error=>error.code==='SDC-LOCK-HELD');
    assert.equal(calls,1);
    // Any other fault is not retried.
    calls=0;
    assert.throws(()=>retryPublishWhileLockHeld(()=>{calls+=1;throw Object.assign(new Error('x'),{code:'NGHS-OTHER'});},null,{sleep,now}),error=>error.code==='NGHS-OTHER');
    assert.equal(calls,1);
  }},

  { id: "NGHS66", name: "E4 (19g Windows measurement): the governed queue preparation of a second launch waits for the first launch's registry lock within the admission deadline instead of refusing after the 10 s default", run: () => fixture(({ root }) => {
    const controller=createGovernanceScopeController({hostStateRoot:join(root,'fixture-host')});const plan=controller.planDecision({rootDir:root,decision:'enroll',by:'fixture explicit course'});assert.equal(controller.applyDecision(plan,{activate:true,planSha256:plan.planSha256}).state,'active');
    const original=prepareApprovedItemCourseFixture({root});
    const repository=inspectSignedDescriptorCustodyRepository(root),runtime=createControlledMethodRuntimeFixture({repository,fixtureRoot:join(repository.commonDir,'agent-pipeline/controlled-method-fixtures/original-course'),sessionId:'original-course-owner'});
    initializeSessionAuthorityRegistry({repository},createSessionAuthorityParticipantPorts({repository}));
    const delivery=sliceId=>({schema:'pipeline.item-delivery-briefing.v1',sliceId,itemId:'AC-1',criterionLocator:original.criterionLocator,checks:[{id:'criterion-one',path:'src/change.test.mjs',dependencies:['src/change.mjs','src/change.test.mjs']}]});
    const marker=join(root,'fixture-host','sibling-holds-lock');
    // The sibling launch: another process holds the registry boundary for 12 s (longer than the old 10 s default).
    const holder=(ms)=>{
      rmSync(marker,{force:true});
      const script=`import {inspectSignedDescriptorCustodyRepository} from ${JSON.stringify(new URL('./worktree-lifecycle.mjs',import.meta.url).href)};`
        +`import {withSessionAuthorityBoundary} from ${JSON.stringify(new URL('./session-authority-registry.mjs',import.meta.url).href)};`
        +`import {writeFileSync} from 'node:fs';const repository=inspectSignedDescriptorCustodyRepository(${JSON.stringify(root)});`
        +`withSessionAuthorityBoundary({repository},()=>{writeFileSync(${JSON.stringify(marker)},'held');Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,${ms});});`;
      const child=spawn(process.execPath,['--input-type=module','-e',script],{stdio:'ignore'});
      const until=Date.now()+20000;while(!existsSync(marker)&&Date.now()<until)Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,25);
      assert.ok(existsSync(marker),'the sibling took the lock');
      return child;
    };
    // With minutes left on the admission deadline the second launch waits the sibling out and prepares its row.
    let child=holder(12000);
    const started=Date.now();
    const waited=runtime.run(()=>prepareGovernedItemQueue({root,itemDelivery:delivery('ITEM-AC-1'),candidate:original.candidate,writeScope:['src/change.mjs'],admissionDeadline:{startMs:Date.now(),budgetMs:300000}}));
    assert.equal(waited.status,'required',JSON.stringify(waited));
    assert.ok(Date.now()-started>=10000,`it waited past the old 10 s default (${Date.now()-started} ms)`);
    child.kill();
    // With almost nothing left of the deadline it still refuses typed, and nothing is written.
    child=holder(12000);
    try{
      const refused=runtime.run(()=>prepareGovernedItemQueue({root,itemDelivery:delivery('ITEM-AC-2'),candidate:original.candidate,writeScope:['src/change.mjs'],admissionDeadline:{startMs:Date.now()-299500,budgetMs:300000}}));
      assert.equal(refused.status,'refused');assert.equal(refused.code,'SDC-LOCK-HELD',JSON.stringify(refused));
      // CGR-07 (candidate 22): a start refused at the registry lock says it was not consumed, that the same prompt is sent again once the running start has settled, and that starts go one after another.
      assert.match(refused.repair??'',/this start was not consumed/u);assert.match(refused.repair,/send the same prompt again after the running start has settled/u);assert.match(refused.repair,/one after another/u);
      assert.match(refused.repair,/session-authority-repair\.mjs inspect --root /u,'the diagnosis the guard used to print for a lock refusal is kept');
      assert.equal(resolveGovernedItemQueue({root}).queue.slices.some(row=>row.id==='ITEM-AC-2'),false,'a refused preparation writes no row');
    }finally{child.kill();}
  })},

  { id: "NGHS67", name: "E4: both admission routes hand their deadline to the governed queue preparation (guard-dispatch and the native host-state preparation)", run: () => {
    const guard=readFileSync(new URL('../hooks/guard-dispatch.mjs',import.meta.url),'utf8');
    assert.match(guard,/prepareGovernedItemQueue\(\{[^)]*admissionDeadline:\{startMs:HOOK_ENTRY_MS,budgetMs:ADMISSION_BUDGET_MS\}\}\)/su);
    const state=readFileSync(new URL('./native-goldfish-host-state.mjs',import.meta.url),'utf8');
    assert.match(state,/writeScope:binding\.allowedPaths,admissionDeadline,publishRetry:dependencies\.publishRetry\}\)/u);
    assert.match(state,/return retryPublishWhileLockHeld\(entered=>withSessionAuthorityBoundary\(\{repository\},\(\)=>\{\n\s*entered\.value=true;\n\s*const current=nativeManagedCurrentOwner/u);
  }},

  { id: "NGHS68", name: "E5: a stop's read of an item-delivery pending state waits for a registry lock a sibling holds (the authenticating boundary is inside the wait); a lock still held is reported with holder pid, acquiredAt, owner, error code, waitedMs", run: () => fixture(({ root }) => {
    const controller=createGovernanceScopeController({hostStateRoot:join(root,'fixture-host')});const plan=controller.planDecision({rootDir:root,decision:'enroll',by:'fixture explicit course'});assert.equal(controller.applyDecision(plan,{activate:true,planSha256:plan.planSha256}).state,'active');
    const original=prepareApprovedItemCourseFixture({root}),repository=inspectSignedDescriptorCustodyRepository(root),runtime=createControlledMethodRuntimeFixture({repository,fixtureRoot:join(repository.commonDir,'agent-pipeline/controlled-method-fixtures/original-course'),sessionId:'original-course-owner'});
    initializeSessionAuthorityRegistry({repository},createSessionAuthorityParticipantPorts({repository}));
    const itemDelivery={schema:'pipeline.item-delivery-briefing.v1',sliceId:'ITEM-AC-1',itemId:'AC-1',criterionLocator:original.criterionLocator,checks:[{id:'criterion-one',path:'src/change.test.mjs',dependencies:['src/change.mjs','src/change.test.mjs']}]};
    const binding={...makeBinding({dispatchId:'DELIVER-AC-1',commit:original.candidate.commit,tree:original.candidate.tree}),schema:'pipeline.native-goldfish-host-briefing.v3',model:'sonnet',effort:'medium',itemDelivery};
    const input=toolInput('claude',{root,session:'native-session-one',toolUseId:'native-tool-one',binding});input.tool_input.prompt=input.tool_input.prompt.replace('host-commit:v1','host-commit:v3')+'\nSlice: ITEM-AC-1\nWrite scope: src/change.mjs\n';
    const prepared=runtime.run(()=>prepareNativeGoldfishHostState({root,runner:'claude',input}));assert.equal(prepared.ok,true,JSON.stringify(prepared));
    const read=lockWait=>runtime.run(()=>readNativeGoldfishPending({commonDir:repository.commonDir,runner:'claude',sessionId:'native-session-one',correlationId:'native-tool-one',...(lockWait?{lockWait}:{})}));
    assert.equal(read().ok,true,'with no sibling the item-delivery pending state reads');
    const marker=join(root,'fixture-host','sibling-holds-lock-stop');
    // The sibling hook of the same dispatch: another process holds the registry boundary.
    const holder=ms=>{
      rmSync(marker,{force:true});
      const script=`import {inspectSignedDescriptorCustodyRepository} from ${JSON.stringify(new URL('./worktree-lifecycle.mjs',import.meta.url).href)};`
        +`import {withSessionAuthorityBoundary} from ${JSON.stringify(new URL('./session-authority-registry.mjs',import.meta.url).href)};`
        +`import {writeFileSync} from 'node:fs';const repository=inspectSignedDescriptorCustodyRepository(${JSON.stringify(root)});`
        +`withSessionAuthorityBoundary({repository},()=>{writeFileSync(${JSON.stringify(marker)},'held');Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,${ms});});`;
      const child=spawn(process.execPath,['--input-type=module','-e',script],{stdio:'ignore'});
      const until=Date.now()+20000;while(!existsSync(marker)&&Date.now()<until)Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,25);
      assert.ok(existsSync(marker),'the sibling took the lock');
      return child;
    };
    // w237 (O10, QG-04 extension: the two original halves below are kept, now on the exclusive route they exercise): the stop's read goes through the
    // lock-free read scope, so a sibling holding the lock does not delay it at all. The exclusive boundary (the route taken when the read scope cannot
    // answer, e.g. a catalogue that needs the entry heal) is forced by a generation witness that throws.
    const exclusive=lockWait=>runtime.run(()=>readNativeGoldfishPending({commonDir:repository.commonDir,runner:'claude',sessionId:'native-session-one',correlationId:'native-tool-one',generationOf:()=>{throw new Error('forced exclusive route');},...(lockWait?{lockWait}:{})}));
    let child=holder(5000);
    try{
      const started=Date.now(),unblocked=read();
      assert.equal(unblocked.ok,true,JSON.stringify(unblocked));
      assert.ok(Date.now()-started<2500,`the read did not wait for the sibling (${Date.now()-started} ms)`);
    }finally{child.kill();}
    // (a) On the exclusive route a lock held for a few seconds is waited out: the read succeeds instead of answering "pending state missing" at once.
    child=holder(5000);
    try{
      const started=Date.now(),waited=exclusive();
      assert.equal(waited.ok,true,JSON.stringify(waited));
      assert.ok(Date.now()-started>=2500,`the read waited for the sibling (${Date.now()-started} ms)`);
    }finally{child.kill();}
    // (b) On the exclusive route a lock still held when the budget ends is reported with the reason AND the holder facts.
    child=holder(12000);
    try{
      const stuck=exclusive({budgetMs:300});
      assert.equal(stuck.ok,false);assert.equal(stuck.code,'NGHS-PENDING-MISSING');assert.equal(stuck.reason,'registry-lock-held');
      assert.equal(stuck.lock?.errorCode,'SDC-LOCK-HELD',JSON.stringify(stuck));
      assert.equal(stuck.lock.holderPid,child.pid,'the record names the holder process');
      assert.match(stuck.lock.acquiredAt,/^\d{4}-\d{2}-\d{2}T/u);
      assert.equal(stuck.lock.owner,'live');
      assert.ok(Number.isSafeInteger(stuck.lock.waitedMs)&&stuck.lock.waitedMs>=0,'waitedMs is a measured integer');
    }finally{child.kill();}
  })},

  // G20-65 (AC-108): a documentation-only module's item check is one of its own owned documents; the host verifies it from the committed bytes.
  { id: "NGHS69", name: "G20-65: a document check passes for a changed, non-empty, committed owned document and records no process run", run: () => fixture(({root})=>{
    const h=documentCheckHarness(root),base=h.commit({'docs/manual-checklist.md':'checklist\n'}),candidate=h.commit({'app/GUIDE.txt':'The guide.\n'});
    const observed=executeGovernedItemDeliveryChecks({root,itemDelivery:h.delivery(),candidate,baseCommit:base.commit});
    assert.equal(observed.code,'SQ-TARGETED-CHECKS-PASSED',JSON.stringify(observed));
    const [row]=observed.evidence.results;
    assert.equal(row.document,'app/GUIDE.txt');assert.equal(row.status,0);assert.equal(row.executable,undefined);assert.equal(row.args,undefined);
    assert.ok(observed.evidence.files.some(file=>file.path==='app/GUIDE.txt'),'the document digest binds the verdict');
    assert.equal(inspectGovernedItemDeliveryChecks({root,handle:observed.handle,candidate,itemDelivery:h.delivery()}).verdict,'passed');
    // The recheck route (no base commit) has no delivery to compare with: it still requires the committed, non-empty regular document.
    assert.equal(executeGovernedItemDeliveryChecks({root,itemDelivery:h.delivery(),candidate}).code,'SQ-TARGETED-CHECKS-PASSED');
  })},
  { id: "NGHS70", name: "G20-65: a document check is refused with a typed reason and a repair for a missing, empty, unchanged or unlisted document", run: () => fixture(({root})=>{
    const h=documentCheckHarness(root),base=h.commit({'docs/manual-checklist.md':'checklist\n','app/KEPT.txt':'kept\n'});
    const missing=executeGovernedItemDeliveryChecks({root,itemDelivery:h.delivery(),candidate:base,baseCommit:base.commit});
    assert.equal(missing.status,'refused',JSON.stringify(missing));assert.match(missing.reason,/document-check-missing/u);assert.match(missing.repair,/commit|write/u);
    const empty=h.commit({'app/GUIDE.txt':''});
    const emptied=executeGovernedItemDeliveryChecks({root,itemDelivery:h.delivery(),candidate:empty,baseCommit:base.commit});
    assert.equal(emptied.status,'refused',JSON.stringify(emptied));assert.match(emptied.reason,/document-check-empty/u);assert.match(emptied.repair,/non-empty|content/u);
    const kept=executeGovernedItemDeliveryChecks({root,itemDelivery:h.delivery('app/KEPT.txt',['app/KEPT.txt','docs/manual-checklist.md']),candidate:empty,baseCommit:base.commit});
    assert.equal(kept.status,'refused',JSON.stringify(kept));assert.match(kept.reason,/document-check-unchanged/u);assert.match(kept.repair,/change|write/u);
    const stranger=h.delivery('app/GUIDE.txt',['docs/manual-checklist.md']);
    assert.equal(validateItemDeliveryBriefing(stranger).ok,false,'a document that is not among the dependencies (the write scope) is not a valid check');
    assert.equal(validateItemDeliveryBriefing({...h.delivery(),checks:[{...h.delivery().checks[0],document:'docs/manual-checklist.md'}]}).ok,false,'the document field must name the check path');
  })},
  { id: "NGHS71", name: "C29 K-37: the integrated-slice scan reads an earlier item's check sources from the candidate commit, so an in-flight edit of them in the working tree no longer aborts a stop; a commit that changes them still drops the item", run: async () => { const mod = await import("./native-goldfish-host-state.mjs"); return fixture(({ root }) => {
    // Glossover 2026-11-14 (29c): a fix dispatch edited, inside its own scope, the check file of an item integrated before it; its stop failed
    // before the host commit with SDC-AUTHORITY-UNAVAILABLE item-check-source-not-candidate, thrown by the working-tree snapshot of that earlier item.
    const { items, runtime } = d177Setup(root);
    const returned = (id) => { const item = items[id]; return { ...item.input, hook_event_name: "PostToolUse", tool_response: { status: "completed", resolvedModel: item.binding.model, content: [{ type: "text", text: JSON.stringify({ schema: "pipeline.native-goldfish-host-return.v1", dispatchId: id, candidateCommit: item.binding.candidateCommit, outcome: "succeeded", report: "K-37 fixture return.", changedPaths: [`src/${item.path}.mjs`] }) }] } }; };
    writeFileSync(join(root, "src/change.mjs"), "export const value='expected'; // K-37 LEFT\n");
    assert.equal(runtime.run(() => finalizeNativeGoldfishHostReturn({ root, runner: "claude", input: returned("LEFT") })).status, "authored-commit-recorded");
    assert.equal(runtime.run(() => integrateNativeGoldfishItemDelivery({ root, pendingSha256: items.LEFT.prepared.sha256 })).status, "integrated");
    const scan = () => { const repo = inspectSignedDescriptorCustodyRepository(root), governed = resolveGovernedItemQueue({ root });
      return runtime.run(() => withSessionAuthorityBoundary({ repository: repo }, (boundary) => mod.readNativeIntegratedSlices({ governed, repository: repo, boundary }).integrated)); };
    assert.deepEqual(scan(), ["LEFT"], "control: LEFT is integrated on a clean tree");
    const left = items.LEFT.binding.itemDelivery, sources = [...new Set(left.checks.flatMap((check) => [check.path, ...check.dependencies]))];
    const edited = sources.find((path) => path.endsWith(".test.mjs")) ?? sources[0];
    const committed = readFileSync(join(root, edited), "utf8");
    writeFileSync(join(root, edited), `${committed}// an in-flight dispatch adds one assertion here\n`);
    assert.deepEqual(scan(), ["LEFT"], "an uncommitted edit of an earlier item's check source neither throws nor un-integrates it");
    assert.equal(spawnSync("git", ["-C", root, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", `core.hooksPath=${devNull}`, "-c", "commit.gpgsign=false", "commit", "-q", "-m", "later change", "--", edited]).status, 0);
    assert.deepEqual(scan(), [], "a commit that changed the check source still drops the earlier item, as before");
  }); } },

  { id: "NGHS72", name: "C29 K-37 chain: a whole stop of a later dispatch reaches its host commit while an integrated earlier item's check source is edited in the working tree", run: () => fixture(({ root }) => {
    // The whole-chain proof for NGHS71: not the scan alone but the stop of a later dispatch (finalize = admission, checks, host commit) with LEFT
    // integrated, whose own write scope holds LEFT's check file and which edited it, as the live fix dispatch did. Before K-37 that stop threw
    // item-check-source-not-candidate from the integrated-slice scan.
    const { original, runtime } = d177Setup(root, false);
    const left = d177Item(runtime, root, original, "LEFT", "change", original.criterionLocator); assert.equal(left.prepared.ok, true, JSON.stringify(left.prepared));
    const returned = (item, id, changedPaths) => ({ ...item.input, hook_event_name: "PostToolUse", tool_response: { status: "completed", resolvedModel: item.binding.model, content: [{ type: "text", text: JSON.stringify({ schema: "pipeline.native-goldfish-host-return.v1", dispatchId: id, candidateCommit: item.binding.candidateCommit, outcome: "succeeded", report: "K-37 chain fixture return.", changedPaths }) }] } });
    writeFileSync(join(root, "src/change.mjs"), "export const value='expected'; // K-37 chain LEFT\n");
    const leftStop = runtime.run(() => finalizeNativeGoldfishHostReturn({ root, runner: "claude", input: returned(left, "LEFT", ["src/change.mjs"]) }));
    assert.equal(leftStop.status, "authored-commit-recorded");
    // C29 K-38: the whole stop carries the briefed slice id, which the hook writes into the stop outcome for wait-host-commit.
    assert.equal(leftStop.delivery.sliceId, "LEFT");
    assert.equal(runtime.run(() => integrateNativeGoldfishItemDelivery({ root, pendingSha256: left.prepared.sha256 })).status, "integrated");
    const head = spawnSync("git", ["-C", root, "rev-parse", "HEAD^{commit}", "HEAD^{tree}"], { encoding: "utf8" }).stdout.trim().split("\n");
    const scope = ["src/change.test.mjs", "src/second.mjs"];
    const itemDelivery = { schema: "pipeline.item-delivery-briefing.v1", sliceId: "RIGHT", itemId: "RIGHT", criterionLocator: original.criterionLocators["AC-2"], checks: [{ id: "original-criterion", path: "src/second.test.mjs", dependencies: ["src/change.test.mjs", "src/second.mjs", "src/second.test.mjs"] }] };
    const binding = { ...makeBinding({ dispatchId: "RIGHT", commit: head[0], tree: head[1] }), allowedPaths: scope, schema: "pipeline.native-goldfish-host-briefing.v3", model: "sonnet", effort: "medium", itemDelivery };
    const input = toolInput("claude", { root, session: "session-RIGHT", toolUseId: "tool-RIGHT", binding });
    input.tool_input.prompt = input.tool_input.prompt.replace("host-commit:v1", "host-commit:v3") + `\nSlice: RIGHT\nWrite scope: ${scope.join(", ")}\n`;
    const prepared = runtime.run(() => prepareNativeGoldfishHostState({ root, runner: "claude", input })); assert.equal(prepared.ok, true, JSON.stringify(prepared));
    const right = { input, binding };
    const checkFile = join(root, "src/change.test.mjs");
    writeFileSync(checkFile, `${readFileSync(checkFile, "utf8")}// the fix dispatch adds one assertion here\n`);
    writeFileSync(join(root, "src/second.mjs"), "export const value='expected'; // K-37 chain RIGHT\n");
    const stopped = runtime.run(() => finalizeNativeGoldfishHostReturn({ root, runner: "claude", input: returned(right, "RIGHT", scope) }));
    assert.equal(stopped.status, "authored-commit-recorded", JSON.stringify(stopped));
    assert.equal(stopped.delivery.sliceId, "RIGHT");
  }) },

  { id: "NGHS73", name: "C29 K-38: the stop's integration repeats a sibling race (CAS, held lock, terminal sibling race) on a fresh boundary within its budget and returns every other refusal at once", run: () => {
    // Glossover 2026-11-14: a parallel stop's integration came back SDC-AUTHORITY-CAS once and was never repeated, so a delivered item stayed unintegrated.
    const clock = () => { let t = 0; return { now: () => t, pause: (ms) => { t += ms; } }; };
    const scripted = (results) => { const calls = []; return { calls, once: (args) => { calls.push(args); return results[Math.min(calls.length - 1, results.length - 1)]; } }; };
    const cas = { status: "refused", code: "SDC-AUTHORITY-CAS", reason: "reference-preimage-changed" };
    const integrated = { status: "integrated", code: "NGHS-ITEM-INTEGRATED" };
    const twice = scripted([cas, { status: "refused", code: "SDC-LOCK-HELD", reason: "registry-lock-held" }, { status: "refused", code: "SDC-AUTHORITY-UNAVAILABLE", reason: "domain-membership-race" }, integrated]);
    assert.deepEqual(integrateNativeGoldfishItemDelivery({ root: "r", pendingSha256: "p" }, { once: twice.once, budgetMs: 10_000, ...clock() }), integrated);
    assert.equal(twice.calls.length, 4);
    assert.deepEqual(twice.calls[3], { root: "r", pendingSha256: "p" }, "every round runs the same request");
    const named = scripted([{ status: "refused", code: "NGHS-ITEM-TARGETED-EVIDENCE-REQUIRED", reason: "native-item-targeted-evidence-required" }]);
    assert.equal(integrateNativeGoldfishItemDelivery({}, { once: named.once, budgetMs: 10_000, ...clock() }).code, "NGHS-ITEM-TARGETED-EVIDENCE-REQUIRED");
    assert.equal(named.calls.length, 1, "a real refusal is never repeated");
    const stuck = scripted([cas]);
    const last = integrateNativeGoldfishItemDelivery({}, { once: stuck.once, budgetMs: 0, ...clock() });
    assert.equal(last.code, "SDC-AUTHORITY-CAS");
    assert.equal(stuck.calls.length, 8, "without budget the round bound holds");
    assert.equal(last.attempts, 8);
    const budgeted = scripted([cas]);
    integrateNativeGoldfishItemDelivery({}, { once: budgeted.once, budgetMs: 30_000, ...clock() });
    assert.ok(budgeted.calls.length > 8, "rounds continue while the budget lasts");
    // A CAS reason outside the named races gets the fixed rounds only, never the budget: a structural refusal costs seconds, not a minute.
    const structural = scripted([{ status: "refused", code: "SDC-AUTHORITY-CAS", reason: "duplicate-member" }]);
    const unclassified = integrateNativeGoldfishItemDelivery({}, { once: structural.once, budgetMs: 60_000, ...clock() });
    assert.equal(unclassified.reason, "duplicate-member");
    assert.equal(structural.calls.length, 8, "an unclassified CAS refusal stops at the round bound although budget is left");
    // Any other code is returned at once.
    const unavailable = scripted([{ status: "refused", code: "SDC-AUTHORITY-UNAVAILABLE", reason: "invalid-boundary-callback" }]);
    integrateNativeGoldfishItemDelivery({}, { once: unavailable.once, budgetMs: 60_000, ...clock() });
    assert.equal(unavailable.calls.length, 1);
    // The stop hook's hard deadline ends the rounds even before the minimum count: the host timeout wins.
    const late = scripted([cas]), lateClock = clock();
    const ended = integrateNativeGoldfishItemDelivery({}, { once: late.once, budgetMs: 30_000, deadlineMs: 350, ...lateClock });
    assert.equal(ended.code, "SDC-AUTHORITY-CAS");
    assert.equal(late.calls.length, 3, "rounds at 0, 100 and 300 ms; the next pause of 300 ms would pass the 350 ms deadline");
    assert.ok(lateClock.now() <= 350);
  } },

  { id: "NGHS74", name: "C29 K-38: the stop hook's integration deadline follows the host timeout each runner registers for the native host hook", run: () => {
    // The finalize may already use most of the window (its waits share a 240 s ceiling), so the retries end before the host ends the hook.
    const hooksDir = join(dirname(fileURLToPath(import.meta.url)), "..", "hooks");
    let registrations = 0;
    for (const file of ["hooks.json", "codex-hooks.json"]) {
      const config = JSON.parse(readFileSync(join(hooksDir, file), "utf8")).hooks;
      for (const [event, groups] of Object.entries(config)) for (const group of groups) for (const hook of group.hooks) {
        if (!String(hook.command).includes("hooks/native-goldfish-host.mjs")) continue;
        registrations += 1;
        assert.equal(hook.timeout * 1000, nativeHookTimeoutMs(event), `${file} ${event}: the hook's timeout table matches the registration`);
      }
    }
    assert.ok(registrations >= 4, "both runners register the native host hook");
    assert.equal(nativeHookIntegrationDeadlineMs({ event: "SubagentStop", startedMs: 1_000 }), 1_000 + 300_000 - NATIVE_HOOK_AFTER_INTEGRATION_RESERVE_MS);
    assert.equal(nativeHookIntegrationDeadlineMs({ event: "PreToolUse", startedMs: 0 }), 120_000 - NATIVE_HOOK_AFTER_INTEGRATION_RESERVE_MS);
  } },

  { id: "NGHS75", name: "C30J-J4 (SM-8/SM-9, AC-112): a pending state does not survive its own integration; the integration step retires it with its authority records aside, in the registry boundary, and readiness, replay and the next dispatch are unchanged", run: () => fixture(({ root }) => {
    // Written from the criterion before the production edit: after the integration step the host-commit directory holds no pending file of the
    // integrated dispatch and no authority record naming it (they are retained under session-authority-abandoned, never deleted), the registry
    // still reads strictly (no namespace drift), and what a reader derives from the integration is still derived (commit evidence).
    const { original, repository, runtime } = d177Setup(root, false);
    const left = d177Item(runtime, root, original, "LEFT", "change", original.criterionLocator); assert.equal(left.prepared.ok, true, JSON.stringify(left.prepared));
    const pendingDir = join(root, ".git/agent-pipeline/run/native-goldfish-host-commit"), abandoned = join(root, ".git/agent-pipeline/session-authority-abandoned");
    const pendingNames = () => readdirSync(pendingDir).filter((name) => name.startsWith("pending-") && createHash("sha256").update(readFileSync(join(pendingDir, name))).digest("hex") === left.prepared.sha256);
    const naming = () => readdirSync(pendingDir).filter((name) => name.includes(left.prepared.sha256));
    assert.equal(pendingNames().length, 1, "control: the pending state of LEFT is on disk before the stop");
    writeFileSync(join(root, "src/change.mjs"), "export const value='expected'; // J4 LEFT\n");
    const returned = { ...left.input, hook_event_name: "PostToolUse", tool_response: { status: "completed", resolvedModel: left.binding.model, content: [{ type: "text", text: JSON.stringify({ schema: "pipeline.native-goldfish-host-return.v1", dispatchId: "LEFT", candidateCommit: left.binding.candidateCommit, outcome: "succeeded", report: "J4 fixture return.", changedPaths: ["src/change.mjs"] }) }] } };
    assert.equal(runtime.run(() => finalizeNativeGoldfishHostReturn({ root, runner: "claude", input: returned })).status, "authored-commit-recorded");
    assert.ok(naming().some((name) => name.startsWith("authority-terminal-")), "control: the terminal record of LEFT is on disk before the integration");
    const integrated = runtime.run(() => integrateNativeGoldfishItemDelivery({ root, pendingSha256: left.prepared.sha256 }));
    assert.equal(integrated.status, "integrated", JSON.stringify(integrated));
    assert.deepEqual(pendingNames(), [], "the pending state does not survive its own integration");
    assert.deepEqual(naming(), [], "no authority record names the retired pending state (they travel with it)");
    assert.equal(integrated.retirement?.status, "retired", JSON.stringify(integrated));
    const asides = readdirSync(abandoned).filter((name) => name.endsWith(`-${left.prepared.sha256.slice(0, 12)}-integrated-pending`));
    assert.equal(asides.length, 1, "one retained aside names the integrated pending state");
    const retained = readdirSync(join(abandoned, asides[0]));
    assert.ok(retained.some((name) => name.startsWith("pending-")) && retained.includes(`authority-integration-${left.prepared.sha256}.json`) && retained.includes(`authority-terminal-${left.prepared.sha256}.json`), `retained, not deleted: ${retained.join(",")}`);
    assert.equal(inspectSessionAuthorityRegistryRead({ repository: inspectSignedDescriptorCustodyRepository(root) }).status, "readable", "the registry baseline moved in the same step: no namespace drift is left for a later heal");
    assert.deepEqual(runtime.run(() => observeGovernedItemIntegrationReadiness({ root })).integrated, ["LEFT"], "readiness still derives LEFT as integrated (commit evidence)");
    // The gate a retired record carried is derived from the retained aside: a weakened checker must still not release a dependent (the NGHS12 assertion, after retirement).
    const checkerPath = join(root, "src/change.test.mjs"), checker = readFileSync(checkerPath, "utf8");
    writeFileSync(checkerPath, "import test from 'node:test';test('weakened checker',()=>{});\n");
    const weakened = runtime.run(() => observeGovernedItemIntegrationReadiness({ root }));
    writeFileSync(checkerPath, checker);
    assert.equal(weakened.status, "refused", "a retired integration record still refuses readiness while the checker is weakened: " + JSON.stringify(weakened));
    assert.deepEqual(runtime.run(() => observeGovernedItemIntegrationReadiness({ root })).integrated, ["LEFT"], "restored checker: integrated again");
    const replayed = runtime.run(() => integrateNativeGoldfishItemDelivery({ root, pendingSha256: left.prepared.sha256 }));
    assert.equal(replayed.status, "integrated", JSON.stringify(replayed)); assert.equal(replayed.replayed, true, "a second integration of the same selector is still a replay, answered from the retained aside");
    assert.equal(runtime.run(() => integrateNativeGoldfishItemDelivery({ root, pendingSha256: "f".repeat(64) })).status, "refused", "a selector no retained aside names is still refused");
    const right = d177Item(runtime, root, original, "RIGHT", "second", original.criterionLocators["AC-2"]); assert.equal(right.prepared.ok, true, "the next dispatch is admitted on the retired namespace: " + JSON.stringify(right.prepared));
    void repository;
  }) },

  { id: "NGHS76", name: "C30J-J4 KEEP: a sibling dispatch still in flight keeps the integrated pending state where it is (a running dispatch is never proven not in flight; heal retires it later); nothing is moved and the registry reads strictly", run: () => fixture(({ root }) => {
    const { runtime, items } = d177Setup(root);
    const pendingDir = join(root, ".git/agent-pipeline/run/native-goldfish-host-commit");
    const item = items.LEFT;
    writeFileSync(join(root, "src/change.mjs"), "export const value='expected'; // J4 keep LEFT\n");
    const returned = { ...item.input, hook_event_name: "PostToolUse", tool_response: { status: "completed", resolvedModel: item.binding.model, content: [{ type: "text", text: JSON.stringify({ schema: "pipeline.native-goldfish-host-return.v1", dispatchId: "LEFT", candidateCommit: item.binding.candidateCommit, outcome: "succeeded", report: "J4 keep fixture return.", changedPaths: ["src/change.mjs"] }) }] } };
    assert.equal(runtime.run(() => finalizeNativeGoldfishHostReturn({ root, runner: "claude", input: returned })).status, "authored-commit-recorded");
    const before = readdirSync(pendingDir).sort();
    const integrated = runtime.run(() => integrateNativeGoldfishItemDelivery({ root, pendingSha256: item.prepared.sha256 }));
    assert.equal(integrated.status, "integrated", JSON.stringify(integrated));
    assert.equal(integrated.retirement?.status, "kept", "RIGHT is prepared and has no terminal record: a running dispatch is never proven not in flight");
    assert.match(integrated.retirement.reason, /in flight/u);
    assert.deepEqual(readdirSync(pendingDir).filter((name) => !before.includes(name)), [`authority-integration-${item.prepared.sha256}.json`], "only the integration record was added; the pending state and its records stay");
    assert.ok(before.every((name) => readdirSync(pendingDir).includes(name)), "nothing was moved");
    assert.equal(inspectSessionAuthorityRegistryRead({ repository: inspectSignedDescriptorCustodyRepository(root) }).status, "readable");
    const replayed = runtime.run(() => integrateNativeGoldfishItemDelivery({ root, pendingSha256: item.prepared.sha256 }));
    assert.equal(replayed.replayed, true); assert.equal(replayed.retirement?.status, "kept", "a replay asks the same question again and gets the same answer while RIGHT runs");
  }) },

  { id: "NGHS77", name: "C30J-J4 KEEP: a pending state that vanished without a retained aside still faults native-authority-missing-pending (only the aside of the integration step excuses a missing pending state)", run: () => fixture(({ root }) => {
    const { original, runtime } = d177Setup(root, false);
    const left = d177Item(runtime, root, original, "LEFT", "change", original.criterionLocator); assert.equal(left.prepared.ok, true, JSON.stringify(left.prepared));
    const pendingDir = join(root, ".git/agent-pipeline/run/native-goldfish-host-commit");
    const name = readdirSync(pendingDir).find((file) => file.startsWith("pending-"));
    renameSync(join(pendingDir, name), join(root, ".git", "moved-by-hand.json"));
    const baseline = () => createNativeGoldfishAuthorityProducerPort({ repository: inspectSignedDescriptorCustodyRepository(root) }).readBaseline();
    assert.throws(() => runtime.run(baseline), (error) => /native-authority-missing-pending/u.test(`${error.code} ${error.reason} ${error.message}`), "no retained aside names it, so the fault stays");
  }) },

  // C71-I2 (ADR-0127 Decision 1, AC-264 closest accepted criterion): the guard hands its prepared queue to the native preparation, which uses it only while it is
  // bound to the same root, candidate, item delivery briefing and write scope. A preparation that used the queue leaves the queue file untouched (a second
  // preparation publishes a fresh inode); one that did not prepares itself and the admission is the same.
  { id: "NGHSI2A", name: "C71-I2: a prepared queue bound to the same root, candidate, item delivery and write scope is used (the queue is not written again); any unbound part, or a result that is not a required queue, prepares again with the same admission", run: () => {
    const outcome = (label, mutate) => fixture(({ root }) => {
      const { original, runtime } = d177Setup(root, false);
      const itemDelivery = { schema: "pipeline.item-delivery-briefing.v1", sliceId: "LEFT", itemId: "LEFT", criterionLocator: original.criterionLocator, checks: [{ id: "original-criterion", path: "src/change.test.mjs", dependencies: ["src/change.mjs", "src/change.test.mjs"] }] };
      const result = runtime.run(() => prepareGovernedItemQueue({ root, itemDelivery, candidate: original.candidate, writeScope: ["src/change.mjs"] }));
      assert.equal(result.status, "required", JSON.stringify(result));
      const bound = { root, itemDelivery, candidate: original.candidate, writeScope: ["src/change.mjs"], result };
      const before = statSync(queueFile(root)).ino;
      const left = d177Item(runtime, root, original, "LEFT", "change", original.criterionLocator, { preparedQueue: mutate(bound) });
      assert.equal(left.prepared.ok, true, `${label}: ${JSON.stringify(left.prepared)}`);
      const directory = join(root, ".git/agent-pipeline/run/native-goldfish-host-commit"), pending = JSON.parse(readFileSync(join(directory, readdirSync(directory).find((file) => file.startsWith("pending-"))), "utf8"));
      return { reused: statSync(queueFile(root)).ino === before, sliceId: pending.delivery.sliceId, queueSha256Bound: /^[0-9a-f]{64}$/u.test(pending.delivery.queueSha256) };
    });
    const used = outcome("bound", (bound) => bound);
    assert.equal(used.reused, true, "a bound prepared queue is used: the queue file keeps its inode");
    for (const [label, mutate] of [
      ["another candidate", (bound) => ({ ...bound, candidate: { ...bound.candidate, commit: "0".repeat(40) } })],
      ["another item delivery", (bound) => ({ ...bound, itemDelivery: { ...bound.itemDelivery, sliceId: "OTHER" } })],
      ["another write scope", (bound) => ({ ...bound, writeScope: ["src/other.mjs"] })],
      ["another root", (bound) => ({ ...bound, root: join(bound.root, "src") })],
      ["not a required queue", (bound) => ({ ...bound, result: { status: "refused", code: "SQ-ITEM-BINDING-DRIFT" } })],
      ["nothing readable", () => "not a prepared queue"],
    ]) {
      const again = outcome(label, mutate);
      assert.equal(again.reused, false, `${label}: the preparation prepares the queue again`);
      assert.deepEqual([again.sliceId, again.queueSha256Bound], [used.sliceId, used.queueSha256Bound], `${label}: the admission records the same delivery`);
    }
  } },

  // C30K-K14 stage 0 (AC-112, closest accepted criterion): the dispatch reference states the Coordinator rule for a recovery commit against a running sibling,
  // the corrected premise of the clone-slice route and the overlap-rule note; the operating tools document carries the premise correction in one sentence.
  { id: "NGHSK14", name: "C30K-K14: workflow-dispatch.md names the recovery-commit rule with its inspection command, the host-commit premise correction and the isolated-call overlap note; operating-tools.md carries the premise correction", run: () => {
    const dispatch = readFileSync(new URL("../skills/pipeline-start/references/workflow-dispatch.md", import.meta.url), "utf8").replace(/\s+/gu, " ");
    assert.match(dispatch, /recovery commit[^.]*only while[^.]*session-authority-repair\.mjs inspect[^.]*in flight/iu, "the rule: land a recovery commit only while the read-only inspection shows nothing in flight");
    assert.match(dispatch, /admission[^.]*baseline-dirty[^.]*sibling-commit exception[^.]*admission budget[^.]*host[- ]commit route/iu, "the premise: these steps belong to the host-commit route");
    assert.match(dispatch, /clone-slice route adds only[^.]*patch export[^.]*chain/iu, "the clone-slice route adds only the patch export and chain steps");
    assert.match(dispatch, /skips the overlap check for an isolated call[^.]*queue reservation[^.]*governed/iu, "the overlap-rule note: the guard skips the check for an isolated call and the queue reservation covers governed items");
    const tools = readFileSync(new URL("../../../docs/operating-tools.md", import.meta.url), "utf8"), start = tools.indexOf("## Clone-slice route");
    assert.ok(start >= 0, "the Clone-slice route section exists");
    const section = tools.slice(start, tools.indexOf("\n## ", start + 1)).replace(/\s+/gu, " ");
    assert.match(section, /admission[^.]*baseline-dirty[^.]*sibling-commit exception[^.]*host[- ]commit route[^.]*not (?:of|part of) the clone-slice route/iu, "the premise correction sits in the Clone-slice route section");
  } },

  // C66 TM2 (toil T34c, AC-175 closest accepted criterion): the stop's wait bounds are derived from the timeout the native host hook declares, in one definition,
  // never copied as a second number; a stop that is handed a different timeout (an injected one, or none) derives its ceiling and per-wait bound from that.
  { id: "NGHSM01", name: "C66 TM2: the stop-wait ceiling and the per-wait lock bound derive from the declared hook timeout (one definition, no copied 240 s / 90 s literal); a stop given its own timeout uses it, and without one only the per-wait bound applies", run: async () => {
    const mod = await import("./native-goldfish-host-state.mjs");
    const declared = mod.declaredStopTimeoutMs?.("claude", "SubagentStop");
    assert.equal(typeof declared, "number", "the declared timeout reader is the one definition and is exported from the state module");
    assert.equal(mod.NATIVE_GOLDFISH_STOP_WAIT_CEILING_MS, declared - mod.HOST_STOP_RESERVE_MS, "the ceiling is the declared timeout minus the reserve");
    const source = readFileSync(new URL("./native-goldfish-host-state-part-1.mjs", import.meta.url), "utf8");
    assert.doesNotMatch(source, /\b(?:90_000|240_000|90000|240000)\b/u, "no literal copy of the numbers the declared timeout implies");
    const realNow = Date.now, started = realNow(), own = mod.HOST_STOP_RESERVE_MS + 10_000;
    try {
      mod.withNativeStopReadMemo(() => {
        const early = mod.nativeStopWaitBudgetMs();
        assert.ok(early > 0 && early <= 10_000, `a stop given a timeout of reserve + 10 s has at most 10 s for its waits (${early} ms)`);
        Date.now = () => started + 11_000;
        assert.equal(mod.nativeStopWaitBudgetMs(), 0, "past that ceiling a wait gets nothing");
      }, { timeoutMs: own });
      Date.now = realNow;
      const wide = mod.HOST_STOP_RESERVE_MS + 400_000;
      mod.withNativeStopReadMemo(() => {
        assert.equal(mod.nativeStopWaitBudgetMs(), Math.floor(wide * mod.NATIVE_GOLDFISH_STOP_LOCK_WAIT_MS / declared), "the per-wait bound scales with the declared timeout in the same proportion as for the registered one");
      }, { timeoutMs: wide });
      mod.withNativeStopReadMemo(() => {
        assert.equal(mod.nativeStopWaitBudgetMs(), mod.NATIVE_GOLDFISH_STOP_LOCK_WAIT_MS, "a stop with no declared timeout keeps the per-wait bound and has no ceiling");
        Date.now = () => started + 900_000;
        assert.equal(mod.nativeStopWaitBudgetMs(), mod.NATIVE_GOLDFISH_STOP_LOCK_WAIT_MS);
      }, { timeoutMs: null });
    } finally { Date.now = realNow; }
  } },
  { id: "NGHSM02", name: "C66 TM2: the stop's integration step takes no registry lock once the hook's deadline has passed: it returns the typed time-budget refusal without calling the integration, and before the deadline it runs as before", run: () => {
    const calls = [], once = (args) => { calls.push(args); return { status: "integrated", code: "NGHS-ITEM-INTEGRATED" }; };
    const late = integrateNativeGoldfishItemDelivery({ root: "r", pendingSha256: "p" }, { once, deadlineMs: 500, now: () => 1000 });
    assert.equal(late.status, "refused");
    assert.equal(late.code, "NGHS-STOP-TIME-BUDGET", JSON.stringify(late));
    assert.deepEqual(calls, [], "no lock was taken");
    const early = integrateNativeGoldfishItemDelivery({ root: "r", pendingSha256: "p" }, { once, deadlineMs: 5000, now: () => 1000 });
    assert.equal(early.status, "integrated");
    assert.equal(calls.length, 1);
  } },

  // C71-Q (W-T3, AC-264 closest accepted criterion): the item checks the host runs at launch can be run read-only before the dispatch, from the one implementation the host path calls.
  { id: "NGHSQ01", name: "C71-Q: a held dependency of a not yet queued slice is named read-only with the host's own code, reason and repair, and nothing is written (no queue, no pending state, no registry file)", run: () => fixture(({ root }) => {
    assert.equal(typeof hostState.inspectGovernedItemAdmission, "function", "the read-only item check is exported next to the host path");
    const q = governedItemQHarness(root);
    assert.equal(q.prepare("ITEM-AC-1").status, "required");
    const snapshot = () => [readFileSync(queueFile(root), "utf8"), q.tree()];
    const before = snapshot();
    const read = q.inspect("ITEM-AC-2");
    assert.equal(read.status, "refused", JSON.stringify(read));
    assert.equal(read.code, "NGHS-ITEM-INTEGRATION-DEPENDENCY-HELD");
    assert.deepEqual(snapshot(), before, "the read-only check wrote nothing");
    const host = q.prepare("ITEM-AC-2");
    assert.deepEqual([host.code, host.reason, host.repair], [read.code, read.reason, read.repair], "the host's preparation refuses with the same code, reason and repair");
    assert.deepEqual(snapshot(), before, "the host's refusal also wrote nothing");
  }) },

  { id: "NGHSQ02", name: "C71-Q: a queue row that is not ready is refused read-only with NGHS-ITEM-NOT-READY and the reason the host gives at launch", run: () => fixture(({ root }) => {
    assert.equal(typeof hostState.inspectGovernedItemAdmission, "function");
    const q = governedItemQHarness(root);
    assert.equal(q.prepare("ITEM-AC-1").status, "required");
    q.rewriteRow("ITEM-AC-1", (row) => ({ ...row, state: "deferred", holdReason: "held for the fixture" }));
    const read = q.inspect("ITEM-AC-1");
    assert.equal(read.status, "refused", JSON.stringify(read));
    assert.equal(read.code, "NGHS-ITEM-NOT-READY");
    const host = q.hostPrepare("ITEM-AC-1");
    assert.deepEqual([host.ok, host.code, host.reason], [false, read.code, read.reason], "the host refuses the same launch with the same code and reason");
  }) },

  { id: "NGHSQ03", name: "C71-Q: a row the host's preparation rebinds (never started, same binding, older base) and a slice not yet queued are clear read-only; the host then admits them (no false refusal)", run: () => fixture(({ root }) => {
    assert.equal(typeof hostState.inspectGovernedItemAdmission, "function");
    const q = governedItemQHarness(root);
    assert.equal(q.prepare("ITEM-AC-1").status, "required");
    q.rewriteRow("ITEM-AC-1", (row) => ({ ...row, delivery: { ...row.delivery, baseCommit: "d".repeat(40) } }));
    const stale = q.inspect("ITEM-AC-1");
    assert.equal(stale.status, "clear", JSON.stringify(stale));
    assert.equal(q.hostPrepare("ITEM-AC-1").ok, true, "the host rebinds the row to the current candidate and admits the launch");
  }) },

  { id: "NGHSQ04", name: "C71-Q: a write scope outside the queue row is NGHS-ITEM-SCOPE-UNBOUND; a repository without a governed course, an invalid delivery and an unreadable root are not judged and never throw", run: () => fixture(({ root }) => {
    assert.equal(typeof hostState.inspectGovernedItemAdmission, "function");
    const q = governedItemQHarness(root);
    assert.equal(q.prepare("ITEM-AC-1").status, "required");
    const scope = q.inspect("ITEM-AC-1", ["src/change.mjs", "src/other.mjs"]);
    assert.equal(scope.status, "refused", JSON.stringify(scope));
    assert.equal(scope.code, "NGHS-ITEM-SCOPE-UNBOUND");
    for (const [label, args] of [["no root", { itemDelivery: q.delivery("ITEM-AC-1"), candidate: q.original.candidate, writeScope: ["src/change.mjs"] }],
      ["an invalid delivery", { root, itemDelivery: { sliceId: "ITEM-AC-1" }, candidate: q.original.candidate, writeScope: ["src/change.mjs"] }],
      ["an unreadable root", { root: join(root, "missing"), itemDelivery: q.delivery("ITEM-AC-1"), candidate: q.original.candidate, writeScope: ["src/change.mjs"] }]]) {
      const answer = hostState.inspectGovernedItemAdmission(args);
      assert.equal(answer.status, "not-judged", `${label}: ${JSON.stringify(answer)}`);
    }
  }) },

  { id: "NGHSQ05", name: "C71-Q: with a populated session-authority registry (a first slice admitted and reserved) the read-only check still names the held dependency, takes no registry lock and writes nothing", run: () => fixture(({ root }) => {
    assert.equal(typeof hostState.inspectGovernedItemAdmission, "function");
    const q = governedItemQHarness(root);
    assert.equal(q.hostPrepare("ITEM-AC-1").ok, true, "the first slice is admitted: its pending state and registry member exist");
    const before = q.tree();
    const read = q.inspect("ITEM-AC-2");
    assert.equal(read.status, "refused", JSON.stringify(read));
    assert.equal(read.code, "NGHS-ITEM-INTEGRATION-DEPENDENCY-HELD");
    assert.deepEqual(q.tree(), before, "the read-only check left no file, lock or record behind");
    const host = q.hostPrepare("ITEM-AC-2");
    assert.deepEqual([host.ok, host.code, host.reason], [false, read.code, read.reason], "the launch of the same slice is refused with the same code and reason");
  }) },

  { id: "NGHSQ06", name: "C71-Q: one implementation: the five item refusals are spelled once in the library and both the host preparation and the read-only check call the shared function", run: () => {
    const sources = ["", "-part-1", "-part-2", "-part-3"].map((part) => readFileSync(new URL(`./native-goldfish-host-state${part}.mjs`, import.meta.url), "utf8"));
    for (const code of ["NGHS-ITEM-NOT-READY", "NGHS-ITEM-ORIGINAL-BRIEFING-REQUIRED", "NGHS-ITEM-BASE-MISMATCH", "NGHS-ITEM-SCOPE-UNBOUND"]) {
      assert.equal(sources.join("\n").split(`"${code}"`).length - 1, 1, `${code} is spelled in exactly one place`);
    }
    const calls = sources[0].split("governedItemAdmissionRefusal(").length - 1;
    assert.ok(calls >= 3, `the shared function is defined once and called by the host path and the read-only check (${calls} occurrences)`);
  } },

  // C75 I (T-S7, AC-264 closest accepted criterion; draft ADR "a wave status derived from commits may release dependent slices"): on a registry read fault of classes c to e the
  // queue still computes the commit evidence and counts a slice as integrated only when the checker is unchanged since the integrating commit, a terminal dispatch record covers
  // that commit, and the result is marked derived; a derived slice releases its dependents; nothing is written; a class a or b fault still waits.
  { id: "NGHSZ01", name: "C75 I (T-S7): on an unreadable registry (class c, class d) a slice meeting all three conditions is integrated, labelled derived, releases its dependent, and nothing is written", run: () => {
    for (const [label, damage] of DERIVED_REGISTRY_DAMAGE) fixture(({ root }) => {
      const wave = derivedWaveFixture(root), queuePath = queueFile(root), queue = wave.addDependent();
      damage(wave.repository);
      const treeBefore = wave.q.tree(), queueBefore = readFileSync(queuePath, "utf8");
      const observed = wave.observe();
      assert.equal(observed.status, "observed", `${label}: ${JSON.stringify(observed)}`);
      assert.equal(observed.nativeRegistry, "unreadable", label);
      assert.deepEqual(observed.integrated, ["ITEM-AC-1"], label);
      assert.deepEqual(observed.derived, ["ITEM-AC-1"], `${label}: the derived slices are named apart from the registry-proven ones`);
      assert.equal(observed.deliveryLabel, "delivered (derived from commits)", label);
      assert.equal(hostState.DERIVED_DELIVERY_LABEL, "delivered (derived from commits)", "the label is one exported definition");
      assert.deepEqual(hostState.readGovernedItemDerivedIntegration(observed.handle, queue), ["ITEM-AC-1"], `${label}: the queue projection can tell the derived slice from a registry-proven one`);
      assert.equal(typeof observed.registryFault?.code, "string", `${label}: the fault that made the read derived travels with the result`);
      assert.match(observed.registryFault.repair ?? "", /session-authority-repair\.mjs inspect --root/u, `${label}: the registry repair prompt is kept`);
      const status = readyAndLive({ queue, records: [], live: [], integrationReadiness: observed.handle });
      assert.equal(status.ready.includes("DEPENDENT"), true, `${label}: the derived slice releases its dependent`);
      assert.equal(status.slices.find((entry) => entry.id === "ITEM-AC-1")?.delivery, "delivered (derived from commits)", `${label}: the derived label reaches the queue summary end to end`);
      assert.deepEqual(wave.q.tree(), treeBefore, `${label}: the derivation only reads (no registry file, record or reservation was written or cleared)`);
      assert.equal(readFileSync(queuePath, "utf8"), queueBefore, `${label}: the queue is untouched`);
    });
  } },

  { id: "NGHSZ02", name: "C75 I (T-S7): the same wave with a readable registry is unchanged (read, no derived marker, no label)", run: () => fixture(({ root }) => {
    const wave = derivedWaveFixture(root), observed = wave.observe();
    assert.equal(observed.status, "observed", JSON.stringify(observed));
    assert.equal(observed.nativeRegistry, "read");
    assert.deepEqual(observed.integrated, ["ITEM-AC-1"]);
    assert.equal(observed.derived, undefined, "nothing is derived while the registry reads");
    assert.equal(observed.deliveryLabel, undefined);
    assert.equal(observed.registryFault, undefined);
    assert.deepEqual(hostState.readGovernedItemDerivedIntegration(observed.handle, JSON.parse(readFileSync(queueFile(root), "utf8"))), []);
    assert.equal(wave.q.inspect("ITEM-AC-2").status, "clear", "the read-only admission releases the dependent exactly as before");
  }) },

  { id: "NGHSZ03", name: "C75 I (T-S7): each of the three conditions broken alone (checker changed, record missing, unterminal, not covering, other commit, no paths, unparseable) keeps the dependent blocked", run: () => {
    const broken = [
      ["the checker changed in a commit after landing", (wave) => { writeFileSync(join(wave.root, "src/change.test.mjs"), "import test from 'node:test';test('weakened checker',()=>{});\n"); wave.git("add", "src/change.test.mjs"); wave.git("commit", "-q", "-m", "weaken the checker"); }],
      ["the checker edited in the working tree", (wave) => { writeFileSync(join(wave.root, "src/change.test.mjs"), "import test from 'node:test';test('weakened checker',()=>{});\n"); }],
      ["no dispatch record", (wave) => { rmSync(wave.recordPath); }],
      ["a record that is not terminal", (wave) => { wave.writeRecord({ ...wave.goodRecord, outcome: "in-progress" }); }],
      ["a record that does not cover the commit's paths", (wave) => { wave.writeRecord({ ...wave.goodRecord, report: { changedFiles: ["src/other.mjs - not this commit"] } }); }],
      ["a record that names another commit", (wave) => { wave.writeRecord({ ...wave.goodRecord, commits: ["0".repeat(40)] }); }],
      ["a record without a machine-readable path list", (wave) => { wave.writeRecord({ ...wave.goodRecord, report: "a bare string" }); }],
      ["an unparseable record", (wave) => { writeFileSync(wave.recordPath, "{ not json"); }],
    ];
    for (const [label, breakIt] of broken) for (const [damageLabel, damage] of DERIVED_REGISTRY_DAMAGE) fixture(({ root }) => {
      const wave = derivedWaveFixture(root), queue = wave.addDependent();
      breakIt(wave);
      damage(wave.repository);
      const observed = wave.observe(), where = `${label} (${damageLabel})`;
      assert.equal(observed.nativeRegistry === "unreadable" && observed.integrated?.includes("ITEM-AC-1"), false, `${where}: the slice must not count as integrated: ${JSON.stringify(observed)}`);
      assert.equal(observed.derived?.includes("ITEM-AC-1") ?? false, false, where);
      assert.equal(observed.status, "refused", `${where}: nothing is derived, so the registry refusal stands: ${JSON.stringify(observed)}`);
      assert.match(integrationReadinessRefusal(observed).repair, /session-authority-repair\.mjs inspect --root/u, `${where}: the registry repair prompt is kept`);
      assert.equal(observed.handle, undefined, `${where}: no readiness handle exists, so nothing can release the dependent`);
      assert.equal(readyAndLive({ queue, records: [], live: [], integrationReadiness: observed.handle }).ready.includes("DEPENDENT"), false, `${where}: the dependent is not released`);
    });
  } },

  { id: "NGHSZ04", name: "C75 I (T-S7): a lock fault (class a live holder, class b dead holder) never derives, even when the three conditions hold", run: () => {
    for (const kill of [false, true]) fixture(({ root }) => {
      const wave = derivedWaveFixture(root);
      const child = holdRegistryLock(root, 8000);
      try {
        if (kill) { child.kill("SIGKILL"); sleepMs(300); }
        const observed = wave.q.runtime.run(() => observeGovernedItemIntegrationReadiness({ root, admissionDeadline: { startMs: Date.now() - 299900, budgetMs: 300000 } }));
        const where = kill ? "class b (dead holder)" : "class a (live holder)";
        assert.notEqual(observed.nativeRegistry, "unreadable", `${where}: ${JSON.stringify(observed)}`);
        assert.equal(observed.derived, undefined, where);
        if (observed.status === "refused") assert.equal(observed.code, "SDC-LOCK-HELD", `${where}: ${JSON.stringify(observed)}`);
        if (!kill) assert.equal(observed.status, "refused", `${where}: a live holder waits and retries, it does not derive`);
      } finally { child.kill("SIGKILL"); }
    });
  } },

  { id: "NGHSZ05", name: "C75 I (T-S7): in a mixed wave only the proven slice is integrated; the fault and its repair prompt travel with the result and the unproven slice's dependent stays blocked", run: () => fixture(({ root }) => {
    const { original, repository, runtime } = d177Setup(root, false);
    const left = d177Item(runtime, root, original, "LEFT", "change", original.criterionLocator), right = d177Item(runtime, root, original, "RIGHT", "second", original.criterionLocators["AC-2"]);
    assert.equal(left.prepared.ok && right.prepared.ok, true, JSON.stringify([left.prepared, right.prepared]));
    const git = (...args) => { const r = spawnSync("git", ["-C", root, ...args], { encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
    for (const [id, file] of [["LEFT", "change"], ["RIGHT", "second"]]) { writeFileSync(join(root, `src/${file}.mjs`), `delivered by ${id}\n`); git("add", `src/${file}.mjs`); git("commit", "-q", "-m", `delivery ${id}`, "-m", `AI-Assisted: true\nDispatch: ${id} (goldfish)\nCommit-Act: orchestrator`); }
    writeFileSync(join(root, "evidence/dispatch-record-LEFT.json"), JSON.stringify({ taskId: "LEFT", outcome: "completed", model: "sonnet", rulesetSha: "c".repeat(64), report: { changedFiles: ["src/change.mjs - delivery"] } }));
    const queuePath = queueFile(root), queue = JSON.parse(readFileSync(queuePath, "utf8"));
    queue.slices.push({ id: "AFTER-RIGHT", title: "Waits for RIGHT", state: "ready", dependsOn: ["RIGHT"], writeScope: ["src/dependent.mjs"], tier: "implementor", commitMode: "diff-only", loadClass: "light", delivery: { itemId: "AC-3", criteria: ["AC-3"], baseCommit: original.candidate.commit } });
    writeFileSync(queuePath, JSON.stringify(queue, null, 2) + "\n");
    writeFileSync(join(repository.commonDir, "agent-pipeline/session-authority/catalogue.json"), "{ not json");
    const observed = runtime.run(() => observeGovernedItemIntegrationReadiness({ root }));
    assert.equal(observed.status, "observed", JSON.stringify(observed));
    assert.deepEqual([observed.nativeRegistry, observed.integrated, observed.derived], ["unreadable", ["LEFT"], ["LEFT"]]);
    assert.match(observed.registryFault.repair, /session-authority-repair\.mjs inspect --root/u);
    assert.equal(readyAndLive({ queue, records: [], live: [], integrationReadiness: observed.handle }).ready.includes("AFTER-RIGHT"), false, "RIGHT is not proven, so its dependent stays blocked");
    const after = (sliceId, itemId, locator, file) => runtime.run(() => hostState.inspectGovernedItemAdmission({ root, candidate: original.candidate, writeScope: [`src/${file}.mjs`],
      itemDelivery: { schema: "pipeline.item-delivery-briefing.v1", sliceId, itemId, criterionLocator: locator, checks: [{ id: "original-criterion", path: `src/${file}.test.mjs`, dependencies: [`src/${file}.mjs`, `src/${file}.test.mjs`] }] } }));
    assert.equal(after("LEFT-AFTER", "LEFT", original.criterionLocator, "change").status, "clear", "the read-only admission releases the dependent of the derived slice");
    const held = after("RIGHT-AFTER", "RIGHT", original.criterionLocators["AC-2"], "second");
    assert.equal(held.status, "refused", JSON.stringify(held));
    assert.equal(held.code, "NGHS-ITEM-INTEGRATION-DEPENDENCY-HELD");
    assert.match(held.repair, /session-authority-repair\.mjs inspect --root/u, "the held dependency also names the registry repair");
  }) },

  { id: "NGHSZ10", name: "C81B-W2: isDirectoryScopeRefinement validates positive refinement and rejects out-of-dir, dropped file, symlink dir, and empty dir coverage", run: () => fixture(({ root }) => {
    assert.equal(typeof hostState.isDirectoryScopeRefinement, "function", "isDirectoryScopeRefinement must be exported");
    mkdirSync(join(root, "app"), { recursive: true });
    mkdirSync(join(root, "tests"), { recursive: true });
    mkdirSync(join(root, "outside"), { recursive: true });
    writeFileSync(join(root, "app/start.html"), "<html></html>\n");
    writeFileSync(join(root, "tests/core.test.mjs"), "export {};\n");
    writeFileSync(join(root, "package.json"), "{}\n");
    symlinkSync(join(root, "outside"), join(root, "linked-dir"));

    const pos = hostState.isDirectoryScopeRefinement(
      root,
      ["app", "tests", "package.json"],
      ["app/start.html", "tests/core.test.mjs", "package.json"],
    );
    assert.equal(pos.refined, true);
    assert.deepEqual([...pos.directories].sort(), ["app", "tests"]);

    assert.equal(hostState.isDirectoryScopeRefinement(
      root,
      ["app", "tests", "package.json"],
      ["app/start.html", "tests/core.test.mjs", "package.json", "outside/file.js"],
    ).refined, false, "out-of-dir file must not refine");

    assert.equal(hostState.isDirectoryScopeRefinement(
      root,
      ["app", "tests", "package.json"],
      ["app/start.html", "tests/core.test.mjs"],
    ).refined, false, "dropped non-directory file must not refine");

    assert.equal(hostState.isDirectoryScopeRefinement(
      root,
      ["linked-dir"],
      ["linked-dir/a.js"],
    ).refined, false, "symlink directory must not refine");

    assert.equal(hostState.isDirectoryScopeRefinement(
      root,
      ["app", "tests", "package.json"],
      ["app/start.html", "package.json"],
    ).refined, false, "queued directory with zero covering files must not refine");

    assert.equal(hostState.isDirectoryScopeRefinement(
      root,
      ["app", "package.json"],
      ["app", "app/start.html", "package.json"],
    ).refined, false, "bare directory remaining in allowedPaths must not refine");
  }) },

  { id: "NGHSZ11", name: "C81B-W2: inspectGovernedItemAdmission and prepareGovernedItemQueue admit exact-file refinement of a directory-scoped ready queue row", run: () => fixture(({ root }) => {
    assert.equal(typeof hostState.isDirectoryScopeRefinement, "function", "isDirectoryScopeRefinement must be exported");
    const q = governedItemQHarness(root);
    mkdirSync(join(root, "app"), { recursive: true });
    mkdirSync(join(root, "tests"), { recursive: true });
    writeFileSync(join(root, "app/start.html"), "<html></html>\n");
    writeFileSync(join(root, "tests/core.test.mjs"), "export {};\n");
    writeFileSync(join(root, "package.json"), "{}\n");
    assert.equal(q.prepare("ITEM-AC-1").status, "required");
    q.rewriteRow("ITEM-AC-1", (row) => ({ ...row, writeScope: ["app", "tests", "package.json"] }));

    const refinedFiles = ["app/start.html", "tests/core.test.mjs", "package.json"];
    const clear = q.inspect("ITEM-AC-1", refinedFiles);
    assert.equal(clear.status, "clear", JSON.stringify(clear));

    const outside = q.inspect("ITEM-AC-1", [...refinedFiles, "other.mjs"]);
    assert.equal(outside.status, "refused", JSON.stringify(outside));
    assert.equal(outside.code, "NGHS-ITEM-SCOPE-UNBOUND");

    const prepared = q.runtime.run(() => prepareGovernedItemQueue({
      root,
      itemDelivery: { ...q.delivery("ITEM-AC-1"), checks: [{ id: "criterion-one", path: "tests/core.test.mjs", dependencies: refinedFiles }] },
      candidate: q.original.candidate,
      writeScope: refinedFiles,
    }));
    assert.equal(prepared.status, "required", JSON.stringify(prepared));
    const updatedRow = prepared.normalized.slices.find((row) => row.id === "ITEM-AC-1");
    assert.deepEqual([...updatedRow.writeScope].sort(), [...refinedFiles].sort());
  }) },

  { id: "NGHSZ12", name: "C114 P1-2: heldDependencyRefusal names require_escalated instead of session-authority-repair heal when registryFault is sandbox EPERM/EROFS", run: () => {
    const slices = [{ id: "CM-01-r6", state: "ready", writeScope: ["src/a.mjs"] }];
    const sandboxRefused = hostState.heldDependencyRefusal(["CM-01-r6"], slices, {
      queueNotWritten: true,
      readiness: {
        registryFault: {
          code: "SDC-AUTHORITY-UNAVAILABLE",
          reason: "registry-lock-create-failed: EPERM (no lock is held; read-only sandbox mount)",
          repair: hostState.readinessUnavailableRepair(),
        },
      },
    });
    assert.equal(sandboxRefused.code, "NGHS-ITEM-INTEGRATION-DEPENDENCY-HELD");
    assert.match(sandboxRefused.repair, /sandbox_permissions: "require_escalated"/u);
    assert.match(sandboxRefused.repair, /do NOT run session-authority-repair\.mjs heal/u);

    const realCorrupt = hostState.heldDependencyRefusal(["CM-01-r6"], slices, {
      queueNotWritten: true,
      readiness: {
        registryFault: {
          code: "SDC-REGISTRY-CORRUPT",
          reason: "catalogue.json is malformed",
          repair: hostState.readinessUnavailableRepair(),
        },
      },
    });
    assert.match(realCorrupt.repair, /session-authority-repair\.mjs inspect --root/u);
    assert.doesNotMatch(realCorrupt.repair, /do NOT run session-authority-repair\.mjs heal/u);
  } },

];

/** C71-Q fixture: an approved item course in a real repository; `prepare` is the host's queue preparation, `inspect` the read-only check, `hostPrepare` the whole launch admission. */
function governedItemQHarness(root) {
  const controller = createGovernanceScopeController({ hostStateRoot: join(root, "fixture-host") });
  const plan = controller.planDecision({ rootDir: root, decision: "enroll", by: "fixture explicit course" });
  assert.equal(controller.applyDecision(plan, { activate: true, planSha256: plan.planSha256 }).state, "active");
  const original = prepareApprovedItemCourseFixture({ root });
  const repository = inspectSignedDescriptorCustodyRepository(root);
  const runtime = createControlledMethodRuntimeFixture({ repository, fixtureRoot: join(repository.commonDir, "agent-pipeline/controlled-method-fixtures/original-course"), sessionId: "original-course-owner" });
  const delivery = (sliceId) => ({ schema: "pipeline.item-delivery-briefing.v1", sliceId, itemId: "AC-1", criterionLocator: original.criterionLocator, checks: [{ id: "criterion-one", path: "src/change.test.mjs", dependencies: ["src/change.mjs", "src/change.test.mjs"] }] });
  const listing = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => entry.isDirectory() ? listing(join(dir, entry.name)).map((name) => `${entry.name}/${name}`) : [`${entry.name}:${statSync(join(dir, entry.name)).size}`]).sort();
  let launches = 0;
  return { original, delivery, runtime,
    tree: () => listing(join(repository.commonDir, "agent-pipeline")),
    prepare: (sliceId, writeScope = ["src/change.mjs"]) => runtime.run(() => prepareGovernedItemQueue({ root, itemDelivery: delivery(sliceId), candidate: original.candidate, writeScope })),
    inspect: (sliceId, writeScope = ["src/change.mjs"]) => runtime.run(() => hostState.inspectGovernedItemAdmission({ root, itemDelivery: delivery(sliceId), candidate: original.candidate, writeScope })),
    rewriteRow: (sliceId, change) => {
      const location = sliceQueueLocation({ root, planDir: "specs/unit" }), source = readSliceQueueSource(location, { maxBytes: SLICE_QUEUE_MAX_BYTES });
      const queue = JSON.parse(source.bytes.toString("utf8"));
      queue.slices = queue.slices.map((row) => row.id === sliceId ? change(row) : row);
      writeWorkingQueue(location, Buffer.from(`${JSON.stringify(queue, null, 2)}\n`), source);
    },
    hostPrepare: (sliceId) => {
      launches += 1;
      const binding = { ...makeBinding({ dispatchId: `DELIVER-${sliceId}`, commit: original.candidate.commit, tree: original.candidate.tree }), schema: "pipeline.native-goldfish-host-briefing.v3", model: "sonnet", effort: "medium", itemDelivery: delivery(sliceId) };
      const input = toolInput("claude", { root, session: `native-session-q${launches}`, toolUseId: `native-tool-q${launches}`, binding });
      input.tool_input.prompt = input.tool_input.prompt.replace("host-commit:v1", "host-commit:v3") + `\nSlice: ${sliceId}\nWrite scope: src/change.mjs\n`;
      return runtime.run(() => prepareNativeGoldfishHostState({ root, runner: "claude", input }));
    } };
}

const sleepMs = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** C75 I fixture: two ways a registry stops reading (the fault classes c and d of the C73 S7 analysis), applied to the repository of a wave fixture. */
const DERIVED_REGISTRY_DAMAGE = [
  ["class c: a corrupt catalogue", (repository) => writeFileSync(join(repository.commonDir, "agent-pipeline/session-authority/catalogue.json"), "{ not json")],
  ["class d: a producer record the catalogue names is missing", (repository) => rmSync(join(repository.commonDir, "agent-pipeline/session-authority/producers/native-goldfish.json"))],
];

/** C75 I fixture: ITEM-AC-1 landed as an orchestrator commit (`Dispatch: ITEM-AC-1 (goldfish)`) with a terminal dispatch record covering its paths, in a repository whose registry exists; ITEM-AC-2 would depend on it. */
function derivedWaveFixture(root) {
  const q = governedItemQHarness(root), repository = inspectSignedDescriptorCustodyRepository(root);
  assert.equal(initializeSessionAuthorityRegistry({ repository }, createSessionAuthorityParticipantPorts({ repository })).status, "initialized");
  assert.equal(q.prepare("ITEM-AC-1").status, "required");
  const git = (...args) => { const run = spawnSync("git", ["-C", root, ...args], { encoding: "utf8" }); assert.equal(run.status, 0, run.stderr); return run.stdout.trim(); };
  writeFileSync(join(root, "src/change.mjs"), "delivered by ITEM-AC-1\n");
  git("add", "src/change.mjs"); git("commit", "-q", "-m", "fixture delivery", "-m", "AI-Assisted: true\nDispatch: ITEM-AC-1 (goldfish)\nCommit-Act: orchestrator");
  const integrating = git("rev-parse", "HEAD"), recordPath = join(root, "evidence/dispatch-record-ITEM-AC-1.json");
  const goodRecord = { taskId: "ITEM-AC-1", outcome: "completed", model: "sonnet", rulesetSha: "c".repeat(64), commits: [integrating], report: { changedFiles: ["src/change.mjs - fixture delivery"] } };
  const writeRecord = (value) => writeFileSync(recordPath, JSON.stringify(value));
  writeRecord(goodRecord);
  const addDependent = () => {
    const queuePath = queueFile(root), queue = JSON.parse(readFileSync(queuePath, "utf8"));
    queue.slices.push({ id: "DEPENDENT", title: "Waiting dependency fixture", state: "ready", dependsOn: ["ITEM-AC-1"], writeScope: ["src/dependent.mjs"], tier: "implementor", commitMode: "diff-only", loadClass: "light", delivery: { itemId: "AC-2", criteria: ["AC-2"], baseCommit: q.original.candidate.commit } });
    writeFileSync(queuePath, JSON.stringify(queue, null, 2) + "\n");
    return queue;
  };
  return { root, q, repository, git, integrating, recordPath, goodRecord, writeRecord, addDependent, observe: () => q.runtime.run(() => observeGovernedItemIntegrationReadiness({ root })) };
}

/** C75 I fixture: another process holds the registry lock for `ms` (a live holder; killed with SIGKILL it leaves a lock whose owner is dead). */
function holdRegistryLock(root, ms) {
  const marker = join(root, "fixture-host", `held-${Date.now()}`);
  mkdirSync(join(root, "fixture-host"), { recursive: true });
  const script = `import {inspectSignedDescriptorCustodyRepository} from ${JSON.stringify(new URL("./worktree-lifecycle.mjs", import.meta.url).href)};`
    + `import {withSessionAuthorityBoundary} from ${JSON.stringify(new URL("./session-authority-registry.mjs", import.meta.url).href)};`
    + `import {writeFileSync} from 'node:fs';const repository=inspectSignedDescriptorCustodyRepository(${JSON.stringify(root)});`
    + `withSessionAuthorityBoundary({repository},()=>{writeFileSync(${JSON.stringify(marker)},'held');Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,${ms});});`;
  const child = spawn(process.execPath, ["--input-type=module", "-e", script], { stdio: "ignore" });
  const until = Date.now() + 20000; while (!existsSync(marker) && Date.now() < until) sleepMs(25);
  assert.ok(existsSync(marker), "the sibling took the lock");
  return child;
}

/** G20-65 fixture: real commits of documents; the check is `{id, path, document, dependencies}` over them. */
function documentCheckHarness(root){
  const git=(...args)=>assert.equal(spawnSync('git',['-C',root,'-c','user.name=Fixture','-c','user.email=fixture@example.invalid','-c',`core.hooksPath=${devNull}`,'-c','commit.gpgsign=false',...args]).status,0,args.join(' '));
  const commit=files=>{
    for(const [path,text] of Object.entries(files)){mkdirSync(dirname(join(root,path)),{recursive:true});writeFileSync(join(root,path),text);}
    git('add',...Object.keys(files));git('commit','-q','-m','documents');
    return inspectSignedDescriptorCustodyRepository(root).candidate;
  };
  const delivery=(path='app/GUIDE.txt',dependencies=[path,'docs/manual-checklist.md'])=>({schema:'pipeline.item-delivery-briefing.v1',sliceId:'ITEM-A',itemId:'AC-1',criterionLocator:{schema:'pipeline.critic-criterion-locator.v1',sourcePath:'specs/unit/spec.md',sourceSha256:'a'.repeat(64),criterionId:'AC-1',startByte:1,endByte:20,excerptSha256:'b'.repeat(64)},
    checks:[{id:'doc',path,document:path,dependencies}]});
  return {commit,delivery};
}

/** D195 fixture: a real calibration (project name = root basename) registering verifyImpact commands over a committed check script. */
function commandCheckHarness(root){
  const name=root.split('/').pop();
  const git=(...args)=>assert.equal(spawnSync('git',['-C',root,'-c','user.name=Fixture','-c','user.email=fixture@example.invalid','-c',`core.hooksPath=${devNull}`,'-c','commit.gpgsign=false',...args]).status,0,args.join(' '));
  const calibrate=(baseline,exitCode)=>{
    mkdirSync(join(root,'project'),{recursive:true});
    writeFileSync(join(root,'project/pipeline.json'),JSON.stringify({project:name,verify:'node check.mjs',verifyImpact:{schema:'pipeline.project-verify-impact.v1',baseline,areas:[]}}));
    writeFileSync(join(root,'check.mjs'),`process.exit(${exitCode});\n`);writeFileSync(join(root,'dependency.txt'),'dependency\n');
    git('add','project/pipeline.json','check.mjs','dependency.txt');git('commit','-q','-m','calibrate');
    return inspectSignedDescriptorCustodyRepository(root).candidate;
  };
  const delivery=id=>({schema:'pipeline.item-delivery-briefing.v1',sliceId:'ITEM-A',itemId:'AC-1',criterionLocator:{schema:'pipeline.critic-criterion-locator.v1',sourcePath:'specs/unit/spec.md',sourceSha256:'a'.repeat(64),criterionId:'AC-1',startByte:1,endByte:20,excerptSha256:'b'.repeat(64)},
    checks:[{id:'unit',path:'project/pipeline.json',command:id,dependencies:['check.mjs','dependency.txt','project/pipeline.json']}]});
  return {calibrate,delivery};
}

function governedRegistryFixture({root,commit}){
  const controller=createGovernanceScopeController({hostStateRoot:join(root,"fixture-host")});
  const plan=controller.planDecision({rootDir:root,decision:"enroll",by:"fixture explicit selection"});
  controller.applyDecision(plan,{activate:true,planSha256:plan.planSha256});
  mkdirSync(join(root,".claude"));mkdirSync(join(root,"specs/unit"),{recursive:true});
  writeFileSync(join(root,".claude/pipeline.yaml"),"schema: pipeline.manifest.v0\n");
  const statePath=join(root,".claude/pipeline-state.json");
  writeFileSync(statePath,JSON.stringify({schema:"pipeline.state.v0",activeFeature:{id:"unit",planPath:"specs/unit/plan.md",phase:"implementation"},planApproved:true,continuity:itemContinuity()}));
  chmodSync(statePath,0o600);
  const item=(id,itemId,path)=>({id,title:id,state:"ready",dependsOn:[],writeScope:[path],tier:"implementor",commitMode:"diff-only",loadClass:"light",delivery:{itemId,criteria:["CR-1"],baseCommit:commit}});
  writeFileSync(join(root,"specs/unit/slice-queue.json"),JSON.stringify({schema:"pipeline.slice-queue.v2",feature:"unit",slices:[item("ITEM-A","AC-1","src/a.mjs"),item("ITEM-B","AC-2","src/b.mjs")]}));
  const repository=inspectSignedDescriptorCustodyRepository(root);
  assert.equal(initializeSessionAuthorityRegistry({repository},createSessionAuthorityParticipantPorts({repository})).status,"initialized");
  return {repository,governed:resolveGovernedItemQueue({root})};
}

const fd =process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD === undefined
  ? openSync(devNull, "w") : Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD);
registerTestCaseCompletion({ cases, fd, maxBytes: Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_MAX_BYTES ?? "65536") });
