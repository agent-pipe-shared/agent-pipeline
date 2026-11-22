#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

import { randomBytes as nodeRandomBytes } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import { createInterface } from "node:readline";
import { validateCriticPacketGovernance } from "../lib/critic-packet-governance.mjs";
import { ProjectOnboardingReadyError, requireProjectOnboardingReady } from "../lib/project-onboarding-ready-gate.mjs";
import { routingProvenance } from "../lib/routing-projection.mjs";
import { resolveCriticHighRiskRoute, resolveV3DutyRoute, validateCriticHighRiskRoute } from "../lib/critic-route-v3.mjs";
import { selectModelRoleForTask } from "./model-role-dispatch-select.mjs";
import { createModelFamilyRuntimeHost } from "../lib/model-family-runtime-host.mjs";
import { resolveSessionCodexCriticRoute, recheckHeldCriticFamilyRoute, readHeldCriticFamilyExecution, readHeldCriticFamilyPublications } from "./codex-critic-session-route.mjs";
import { digest as familyDigest } from "../lib/model-family-execution.mjs";
import { readValidatedNativeCriticReturn } from "./codex-native-critic-host.mjs";
import { applyCriticSessionModelRoute } from "../lib/critic-session-model-route.mjs";
import { preflightRoleDispatch } from "../lib/role-dispatch-preflight.mjs";
import { prepareSelectedCriticRoleDispatch } from "./codex-critic-selected-host.mjs";
import { executeSandboxedReadonlyDuty, runSandboxedReadonlyHostBridge } from "./sandboxed-readonly-host-bridge.mjs";
import { createCodexSandboxRuntimeTransport } from "./codex-sandbox-runtime.mjs";
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { DIFF_REFERENCE_PATH, HOST_LIMITS, RECEIPT_SCHEMA_PATH, RESIDUAL_RISKS, SHA256, SHA40, SelectedCriticDispatchPreflightError, admitCriticReview, artifactBindings, assertControlRoot, assertDeltaPathBinding, assertDisposableCheckout, assertGitRepository, assertRepositoryClean, assertSafeControlPath, assertSchema, assuranceForRequest, canonicalJson, classifySelectedPreLaunchFailure, createDisposableCheckout, criticPacketGovernanceInput, deriveBoundCriticGovernancePacket, enumerateReviewCommits, exactKeys, executionBindings, fail, gitText, isInside, readJsonBounded, reviewCommitSet, runCalibratedVerify, sha256, validateCandidate, validateCriticRequest, validateReviewCommitSet, validateVerifyEvidence } from "./codex-critic-host-part-1.mjs";
import { assertCanonicalObservers, assertFingerprintMapEqual, assertObserverSeparation, assertOriginalFamilyCustody, atomicWriteExclusive, captureRepositoryFingerprint, completeReceiptTransaction, familyCustodyPaths, parseObserverArgs, protectedFingerprintMap, protectedRootPathMap, recoverReceiptTransaction, sanitizeVerdictForReceipt, validateDispatchState, validateHostReturn } from "./codex-critic-host-part-2.mjs";

export { ASSURANCE, DEFAULT_PIPELINE_ROOT, HOST_LIMITS, RESIDUAL_RISKS, T1_ASSURANCE, admitCriticReview, assertNoDuplicateJsonKeys, canonicalJson, createDisposableCheckout, normalizeRepoRelativePath, readJsonBounded, runCalibratedVerify, runGit, sha256, validateCriticRequest } from "./codex-critic-host-part-1.mjs";
export { captureRepositoryFingerprint, createNativeCriticPreparedContextFactory, parseObserverArgs, validateHostReturn } from "./codex-critic-host-part-2.mjs";
export { applyCriticSessionModelRoute } from "../lib/critic-session-model-route.mjs";

/**
 * Explicit affected-Codex Critic call site.  The host must pass a selected
 * transport ID; the generic bridge performs exact readback before the first
 * child and returns the sanitized execution receipt binding.
 */
export async function runSelectedCodexCritic({ selectionId, requested, references = [] }, transport) {
  return runSandboxedReadonlyHostBridge({ selectionId, duty: "critic", requested, references }, transport);
}

/**
 * The production Critic composition point: dispatch facts enter the closed
 * selector first; only its persisted exact-ID record can reach a child.
 */
export async function runCodexCriticThroughSelectedSandbox({ sandboxRuntime, hostBridge, classifyPreLaunchFailure = null, ...request } = {}, transport = undefined) {
  let dependencies = transport;
  if (dependencies === undefined) {
    try {
      dependencies = createCodexSandboxRuntimeTransport({
        sandboxContext: {
          repoFingerprint: request.repoFingerprint,
          referenceSetSha256: request.dispatch?.referenceSetSha256,
        },
        sandboxRuntime,
        hostBridge,
      });
    } catch {
      return {
        status: "unavailable",
        failureClass: "host-mode-unavailable",
        childStarted: false,
        assurance: { class: "no-usable-review", literal: null },
      };
    }
  }
  if (typeof classifyPreLaunchFailure === "function") {
    dependencies = { ...dependencies, bridge: { ...dependencies.bridge, classifyPreLaunchFailure } };
  }
  return (dependencies.executeSandboxedReadonlyDuty ?? executeSandboxedReadonlyDuty)({
    ...request,
    duty: "critic",
  }, dependencies);
}

export function selectedCriticHostBridge(iterator, { root = null, preparation = null, boundRoute = null, verifyRoute = null, prepare = preflightRoleDispatch } = {}) {
  const receive = async (requestId) => {
    const next = await iterator.next();
    if (next.done) fail("selected Critic host closed before the child result");
    let response;
    try { response = JSON.parse(next.value); } catch { fail("selected Critic host result is not JSON"); }
    exactKeys(response, ["schema", "type", "requestId", "execution"], "selected Critic host result");
    if (response.schema !== "pipeline.codex-critic-selected-host.v1" || response.type !== "execution.result" || response.requestId !== requestId) {
      fail("selected Critic host result does not match its launch request");
    }
    return response.execution;
  };
  const bridge = {
    async launch(request) {
      if (boundRoute !== null && typeof verifyRoute === "function") {
        let currentRoute;
        try { currentRoute = validateCriticHighRiskRoute(verifyRoute()); }
        catch { throw new SelectedCriticDispatchPreflightError({ code: "RDP-ROUTE-DRIFT" }); }
        if (canonicalJson(currentRoute) !== canonicalJson(boundRoute)) throw new SelectedCriticDispatchPreflightError({ code: "RDP-ROUTE-DRIFT" });
      }
      if (preparation !== null) {
        const current = prepare({ root, packet: preparation.packet });
        if (current?.status !== "prepared") throw new SelectedCriticDispatchPreflightError(current);
      }
      const requestId = `selected-${nodeRandomBytes(12).toString("hex")}`;
      process.stdout.write(`${JSON.stringify({
        schema: "pipeline.codex-critic-selected-host.v1",
        type: "execution.launch",
        requestId,
        selection: request.selection,
        requested: request.requested,
        references: request.references,
        profile: request.profile,
        scratch: request.scratch,
      })}\n`);
      const execution = await receive(requestId);
      return { childStarted: execution?.terminal?.childStarted === true, execution };
    },
    async finalize({ launched }) { return launched.execution; },
  };
  Object.defineProperty(bridge, "classifyPreLaunchFailure", { value: classifySelectedPreLaunchFailure });
  return bridge;
}

/** PREPARE for the external selected CLI while retaining its launch/result JSON-line protocol. */
export function prepareSelectedCriticCliDispatch(selectedRequest, dependencies = {}) {
  const activation = createModelFamilyRuntimeHost({ cwd: selectedRequest?.sandboxRuntime?.repoRoot }).observeActivation();
  if (!activation?.ok || activation.status !== "inactive") {
    throw new SelectedCriticDispatchPreflightError({ code: "CRITIC-FAMILY-EXTERNAL-PREPARE-CONTEXT-UNQUALIFIED" });
  }
  const resolveRoute = dependencies.resolveCriticRoute ?? resolveCriticHighRiskRoute;
  let route;
  try {
    route = validateCriticHighRiskRoute(resolveRoute({
      rootDir: selectedRequest?.sandboxRuntime?.repoRoot,
      candidateCommit: selectedRequest?.dispatch?.candidateCommit,
    }));
  } catch { throw new SelectedCriticDispatchPreflightError({ code: "RDP-ROUTE" }); }
  if (selectedRequest?.requested?.runner !== route.runner || selectedRequest?.requested?.model !== route.model) {
    throw new SelectedCriticDispatchPreflightError({ code: "RDP-ROUTE-DRIFT" });
  }
  const preparation = prepareSelectedCriticRoleDispatch({
    input: selectedRequest,
    route,
    resultDestination: { kind: "stream" },
    prepare: dependencies.preflightRoleDispatch ?? preflightRoleDispatch,
  });
  if (preparation?.status !== "prepared") throw new SelectedCriticDispatchPreflightError(preparation);
  return { preparation, route };
}

const preparedFamilyContexts = new WeakMap();

const preparedFamilyResults = new WeakMap();

export function readNativeCriticPreparedContext(result) {
  return preparedFamilyResults.get(result) ?? null;
}

export function readNativeCriticPreparedRoute(context, { repoRoot, preparedSha256 } = {}) {
  const held = preparedFamilyContexts.get(context);
  if (!held || held.preparedSha256 !== preparedSha256) fail("CRITIC-FAMILY-PREPARED-CONTEXT-REQUIRED");
  const root = realpathSync(repoRoot);
  if (root !== held.repoRoot && root !== realpathSync(readJsonBounded(held.preparedPath).value.review.root)) fail("CRITIC-FAMILY-PREPARED-CONTEXT-REQUIRED");
  const checked = recheckHeldCriticFamilyRoute(held.route);
  if (!checked.ok) fail(checked.code);
  return held.route;
}

// Read only original route-bound frozen Source observations; no JSON admission.
// There is no settled snapshot reset and no namespace/directory exclusion.
function expectedOriginalPublicationFingerprint(held) {
  if (!held?.protectedSnapshots) fail('CRITIC-FAMILY-REPREPARE-REQUIRED');
  const snapshots = structuredClone(held.protectedSnapshots);
  const snapshot = snapshots.candidate, inventory = snapshot?.administrativeInventory; if (!inventory) fail('CRITIC-FAMILY-REPREPARE-REQUIRED');
  const tables = new Map([[inventory.gitDir, new Map(inventory.git.map(row => [row.path, row]))]]);
  if (inventory.common) tables.set(inventory.commonDir, new Map(inventory.common.map(row => [row.path, row])));
  for (const effect of readHeldCriticFamilyPublications(held.route)) {
    const root = tables.has(inventory.commonDir) && isInside(inventory.commonDir, effect.path) ? inventory.commonDir : inventory.gitDir;
    if (!isInside(root, effect.path)) fail('CRITIC-FAMILY-PUBLICATION-ROOT-DRIFT');
    const name = relative(root, effect.path).split(sep).join('/'), table = tables.get(root);
    const prior = table.get(name), image = prior ? Object.fromEntries(Object.entries(prior).filter(([key]) => key !== 'path')) : null;
    if (canonicalJson(image) !== canonicalJson(effect.preimage)) fail('repository mutation observed during normal Critic run: publication preimage');
    const parent = name.slice(0, name.lastIndexOf('/')); // New parent directories require separate writer proof; fail closed below.
    if (parent && table.get(parent)?.type !== 'directory') fail('CRITIC-FAMILY-PUBLICATION-PARENT-DRIFT');
    table.set(name, { path: name, ...effect.postimage });
  }
  const compare = (a,b) => { const x=a.path.split('/'),y=b.path.split('/');for(let i=0;i<Math.min(x.length,y.length);i++){const c=x[i].localeCompare(y[i]);if(c)return c;}return x.length-y.length; };
  for (const [root, table] of tables) {
    const entries=[...table.values()].sort(compare), key=root===inventory.gitDir?'git':'common';
    snapshot.detail.administrative.detail[key]={count:entries.length,bytes:entries.reduce((n,row)=>n+(row.bytes??0),0),sha256:sha256(canonicalJson(entries))};
  }
  snapshot.detail.administrative.sha256=sha256(canonicalJson(snapshot.detail.administrative.detail));
  snapshot.sha256=sha256(canonicalJson(snapshot.detail));
  return Object.fromEntries(Object.entries(snapshots).map(([name,value])=>[name,value.sha256]));
}

function heldPreparedFamilyContext(context) {
  const held = preparedFamilyContexts.get(context);
  if (!held || readJsonBounded(held.preparedPath).sha256 !== held.preparedSha256) fail("CRITIC-FAMILY-PREPARED-CONTEXT-REQUIRED");
  readNativeCriticPreparedRoute(context, { repoRoot: held.repoRoot, preparedSha256: held.preparedSha256 });
  return held;
}

export function consumeNativeCriticPreparedContext(context, { packet, nativeRequest } = {}) {
  const held = heldPreparedFamilyContext(context), paths = familyCustodyPaths(held);
  held.consumedSha256 = atomicWriteExclusive(paths.consumed, { schema: "pipeline.critic-family-consumption.v1", preparedSha256: held.preparedSha256,
    packetSha256: familyDigest(packet), nativeRequestSha256: familyDigest(nativeRequest) }).sha256;
}

export function recordNativeCriticPreparedExecution(context, { packet, nativeRequest, nativeResult } = {}) {
  const held = heldPreparedFamilyContext(context), paths = familyCustodyPaths(held);
  const consumption = readJsonBounded(paths.consumed).value;
  if (consumption.preparedSha256 !== held.preparedSha256 || consumption.packetSha256 !== familyDigest(packet)
    || consumption.nativeRequestSha256 !== familyDigest(nativeRequest)) fail("CRITIC-FAMILY-NATIVE-CUSTODY-DRIFT");
  const execution = readHeldCriticFamilyExecution(held.route);
  if (!execution.ok || execution.value.nativeResultSha256 !== familyDigest(nativeResult)
    || execution.value.packetSha256 !== familyDigest(packet)) fail("CRITIC-FAMILY-NATIVE-CUSTODY-DRIFT");
  held.executionSha256 = atomicWriteExclusive(paths.execution, { schema: held.generatedHostReturn ? "pipeline.critic-family-native-custody.v2" : "pipeline.critic-family-native-custody.v1", preparedSha256: held.preparedSha256,
    nativeResult, packet, nativeRequest, execution: execution.value, ...(held.generatedHostReturn ? { hostReturn: held.generatedHostReturn } : {}) }).sha256;
  held.nativeResult = structuredClone(nativeResult);
}

export function captureNativeCriticPreparedReturn(context, validatedHandle) {
  const held = heldPreparedFamilyContext(context), native = readValidatedNativeCriticReturn(validatedHandle);
  const prepared = readJsonBounded(held.preparedPath).value;
  if (familyDigest(native.verdict) !== familyDigest(JSON.parse(native.nativeResult.result.answer))
    || native.receipt.status !== "reviewed" || native.receipt.route.model !== prepared.route.model
    || native.receipt.route.effort !== prepared.route.effort) fail("CRITIC-FAMILY-NATIVE-RETURN-CUSTODY-DRIFT");
  const result = { schema: "pipeline.codex-critic-host-result.v1", dispatch_id: prepared.dispatchId, prepared_sha256: held.preparedSha256,
    nonce: prepared.nonce, candidate_commit: prepared.review.commit, candidate_tree: prepared.review.tree,
    review_mode: prepared.reviewPlan.mode, affected_invariant_ids: prepared.reviewPlan.affectedInvariantIds,
    context_disclosure: ["project-instructions", "git-status"], achieved_assurance: prepared.assurance, verdict: native.verdict };
  const texts = [["review-started", `prepared:${held.preparedSha256}`], ["evidence-inspected", `reference-set:${prepared.bindings.referenceSetSha256}`], ["review-completed", `result:${sha256(canonicalJson(result))}`]];
  const zero = { boundTreeChanges: 0, verifiedOutputBytes: 0, traceBytes: 0, completedTestSteps: 0, deliveredResultBytes: 0 };
  const inspected = { ...zero, boundTreeChanges: prepared.review.commits.length, verifiedOutputBytes: prepared.verify.stdoutBytes + prepared.verify.stderrBytes, completedTestSteps: prepared.verify.completedTestSteps };
  const progress = [zero, inspected, { ...inspected, deliveredResultBytes: Buffer.byteLength(canonicalJson(result), "utf8") }];
  const hostReturn = { schema: "pipeline.codex-native-host-return.v1", critic_result: result, host_execution: {
    agent_id: `native_${native.receipt.selectionId}`, task_name: prepared.expectedTaskName, dispatch_id: prepared.dispatchId,
    requested_alias: prepared.route.alias, requested_effort: prepared.route.effort, resolved_model: native.receipt.route.model,
    resolved_effort: native.receipt.route.effort, route_source: "v3-candidate-duty+coordinator", may_delegate: false,
    terminal_status: "completed", completed_elapsed_ms: native.elapsedMs, recovery_count: 0,
    evidence_events: texts.map(([kind,evidence_text], index) => ({ sequence:index+1,kind,elapsed_ms: index===0 ? 0 : native.elapsedMs,
      evidence_text,evidence_sha256:sha256(evidence_text),progress:progress[index] })) } };
  validateHostReturn(prepared, held.preparedSha256, hostReturn);
  held.generatedHostReturn = hostReturn;
  recordNativeCriticPreparedExecution(context, native);
  return structuredClone(hostReturn);
}

export function readNativeCriticCapturedReturn(context) {
  const held = heldPreparedFamilyContext(context);
  const value = held.generatedHostReturn ?? held.nativeResult?.hostReturn;
  if (!value) fail("CRITIC-FAMILY-NATIVE-RETURN-CUSTODY-REQUIRED");
  return structuredClone(value);
}

function routeForCriticRequest(repoRoot, request, familyContext = null) {
  const activation = createModelFamilyRuntimeHost({ cwd: repoRoot }).observeActivation();
  if (!activation?.ok || !["active", "inactive"].includes(activation.status)) fail(activation?.code ?? "CRITIC-FAMILY-ACTIVATION-UNCERTAIN");
  if (activation.status === "active") {
    const held = preparedFamilyContexts.get(familyContext);
    if (!held || held.repoRoot !== realpathSync(repoRoot) || held.requestSha256 !== sha256(canonicalJson(request))) fail("CRITIC-FAMILY-NATIVE-PREPARE-CONTEXT-UNQUALIFIED");
    const checked = recheckHeldCriticFamilyRoute(held.route);
    if (!checked.ok) fail(checked.code);
    const route = held.route;
    return { duty: route.dutyId, runner: route.runner, alias: route.model, model: route.model, effort: route.effort, sourceSha256: route.sourceSha256, candidateCommit: route.candidateCommit };
  }
  if (familyContext !== null) fail("CRITIC-FAMILY-ACTIVATION-DRIFT");
  const dutyId = request.trigger_row === "T1" ? "critic_high_risk" : "critic_normal";
  const route = resolveV3DutyRoute({
    rootDir: repoRoot,
    dutyId,
    runner: "codex",
    candidateCommit: request.candidate_commit,
  });
  if (route.state !== "default") fail("Critic V3 duty is unavailable for request trigger");
  const sessionIdentityPresent = process.env.CODEX_SESSION_ID !== undefined
    || process.env.CODEX_THREAD_ID !== undefined;
  let sessionSelection = null;
  if (sessionIdentityPresent) {
    try {
      sessionSelection = selectModelRoleForTask({ rootDir: repoRoot, runner: "codex",
        taskRoute: `duty.${dutyId}` });
    } catch {
      // Optional model-role storage cannot strand the governed V3 duty.
    }
  }
  const bound = applyCriticSessionModelRoute(route, sessionSelection);
  return {
    duty: route.dutyId,
    runner: route.runner,
    // This is the native-host protocol label. It is the canonical resolved
    // Codex model, never a Claude alias or a caller-selected model.
    alias: bound.model,
    model: bound.model,
    effort: bound.effort,
    sourceSha256: bound.sourceSha256,
    candidateCommit: route.candidateCommit,
  };
}

export function prepareNativeCritic(options, deps = {}) {
  const activation = createModelFamilyRuntimeHost({ cwd: options.repoRoot }).observeActivation();
  if (!activation?.ok) fail(activation?.code ?? "CRITIC-FAMILY-ACTIVATION-UNCERTAIN");
  if (activation.status === "inactive") return prepareNativeCriticCore(options, deps);
  if (activation.status !== "active") fail("CRITIC-FAMILY-ACTIVATION-UNCERTAIN");
  return (async () => {
    const repoRoot = assertGitRepository(options.repoRoot, "candidate repository");
    const request = validateCriticRequest(structuredClone(readJsonBounded(options.requestPath).value));
    const route = await resolveSessionCodexCriticRoute({ rootDir: repoRoot, candidateCommit: request.candidate_commit,
      dutyId: request.trigger_row === "T1" ? "critic_high_risk" : "critic_normal",
      familyInvocationEntry: deps.familyInvocationEntry, familyRuntimeHost: deps.familyRuntimeHost,
      familyExecutionPorts: deps.familyExecutionPorts, invocationId: deps.invocationId });
    const checked = recheckHeldCriticFamilyRoute(route);
    if (!checked.ok) fail(checked.code);
    const context = Object.freeze(Object.create(null));
    const held = { route, repoRoot: realpathSync(repoRoot), preparedPath: options.preparedPath, requestSha256: sha256(canonicalJson(request)), preparedSha256: null };
    preparedFamilyContexts.set(context, held);
    const result = prepareNativeCriticCore(options, deps, context);
    held.preparedSha256 = result.preparedSha256;
    held.protectedSnapshots = Object.fromEntries(Object.entries(protectedRootPathMap(repoRoot, options.pipelineRoot, options.observers ?? [])).map(([name, root]) => [name, captureRepositoryFingerprint(root)]));
    assertFingerprintMapEqual(readJsonBounded(options.preparedPath).value.bindings.protectedBefore, Object.fromEntries(Object.entries(held.protectedSnapshots).map(([name, snapshot]) => [name, snapshot.sha256])), "prepared publication capture");
    held.invocationSha256 = atomicWriteExclusive(familyCustodyPaths(held).invocation, { schema: "pipeline.critic-family-prepared-custody.v1", preparedSha256: result.preparedSha256, receipt: recheckHeldCriticFamilyRoute(route).receipt }).sha256;
    preparedFamilyResults.set(result, context);
    return result;
  })();
}

function prepareNativeCriticCore(options, deps = {}, familyContext = null) {
  if (!options.pipelineRoot) fail("pipelineRoot is required; implicit installed-plugin provenance is forbidden");
  (deps.requireProjectOnboardingReadyFn ?? requireProjectOnboardingReady)({
    rootDir: options.repoRoot,
    intent: "dispatch",
    runner: "codex",
  });
  const pipelineRoot = assertGitRepository(options.pipelineRoot, "pipeline root");
  const repoRoot = assertGitRepository(options.repoRoot, "candidate repository");
  const observers = options.observers ?? [];
  assertCanonicalObservers(observers);
  assertObserverSeparation(repoRoot, pipelineRoot, observers);
  const protectedRoots = [repoRoot, pipelineRoot, ...observers.map(({ root }) => root)];
  const controlRoot = assertControlRoot(options.controlDir, protectedRoots);
  const preparedPath = assertSafeControlPath(options.preparedPath, controlRoot, "prepared output");
  const dispatchStatePath = assertSafeControlPath(options.dispatchStatePath, controlRoot, "dispatch state");
  const reviewRoot = assertSafeControlPath(options.reviewRoot, controlRoot, "review directory");
  if ([preparedPath, dispatchStatePath].some((path) => path === reviewRoot || isInside(reviewRoot, path))) {
    fail("coordinator outputs must stay outside review directory");
  }
  if (new Set([preparedPath, dispatchStatePath, reviewRoot]).size !== 3) fail("control paths must be distinct");
  const requestRecord = readJsonBounded(options.requestPath);
  const request = validateCriticRequest(structuredClone(requestRecord.value));
  const protectedBefore = protectedFingerprintMap(repoRoot, pipelineRoot, observers);
  assertRepositoryClean(repoRoot, "candidate");
  validateCandidate(repoRoot, request);
  assertFingerprintMapEqual(protectedBefore, protectedFingerprintMap(repoRoot, pipelineRoot, observers), "candidate validation");
  assertRepositoryClean(pipelineRoot, "ruleset");
  assertFingerprintMapEqual(protectedBefore, protectedFingerprintMap(repoRoot, pipelineRoot, observers), "ruleset validation");
  const rulesetHead = gitText(pipelineRoot, ["rev-parse", "HEAD"]);
  if (rulesetHead !== request.ruleset_sha) fail("ruleset_sha does not match loaded pipeline checkout");
  if (request.ruleset_sha !== request.candidate_commit) fail("self-application requires ruleset_sha and candidate_commit to match");
  const execution = executionBindings(pipelineRoot);
  assertFingerprintMapEqual(protectedBefore, protectedFingerprintMap(repoRoot, pipelineRoot, observers), "ruleset identity");
  const route = routeForCriticRequest(repoRoot, request, familyContext);
  const nonce = (deps.randomBytes ?? nodeRandomBytes)(32).toString("hex");
  const cleanupCapability = (deps.randomBytes ?? nodeRandomBytes)(32).toString("hex");
  const dispatchId = sha256(`${request.task_id}\0${request.candidate_commit}\0${nonce}`).slice(0, 32);
  const expectedTaskName = `critic_${request.task_id.replace(/[^a-z0-9_]/g, "_")}`.slice(0, 64);
  (deps.createCheckout ?? createDisposableCheckout)(repoRoot, reviewRoot, request.candidate_commit, dispatchId, cleanupCapability);
  assertFingerprintMapEqual(protectedBefore, protectedFingerprintMap(repoRoot, pipelineRoot, observers), "checkout subprocess");
  const governance = deriveBoundCriticGovernancePacket(reviewRoot, request);
  const verify = (deps.runVerify ?? runCalibratedVerify)(reviewRoot, request.calibration_path, { mode: "critic", base: request.review_base });
  validateVerifyEvidence(verify);
  assertFingerprintMapEqual(protectedBefore, protectedFingerprintMap(repoRoot, pipelineRoot, observers), "verify subprocess");
  const commits = enumerateReviewCommits(reviewRoot, request.review_base, request.candidate_commit);
  const reviewPlan = admitCriticReview(request, { controlRoot, correctionCommitCount: commits.length });
  assertDeltaPathBinding(reviewRoot, request, reviewPlan);
  atomicWriteExclusive(join(reviewRoot, DIFF_REFERENCE_PATH), reviewCommitSet(
    request.review_base,
    request.candidate_commit,
    request.candidate_tree,
    commits,
  ));
  const generatedPaths = [...request.evidence_paths, DIFF_REFERENCE_PATH];
  assertDisposableCheckout(reviewRoot, request.candidate_commit, generatedPaths);
  const references = artifactBindings(reviewRoot, pipelineRoot, request, governance);
  const reviewFingerprint = captureRepositoryFingerprint(reviewRoot, references.filter(({ source }) => source === "review"));
  const before = protectedFingerprintMap(repoRoot, pipelineRoot, observers);
  assertFingerprintMapEqual(protectedBefore, before, "prepare");
  const prepared = {
    schema: "pipeline.codex-critic-prepared.v1",
    createdAt: (deps.now ?? (() => new Date().toISOString()))(),
    dispatchId,
    nonce,
    expectedTaskName,
    request,
    reviewPlan,
    route,
    hostContract: {
      owner: "Elephant",
      freshContext: true,
      forkTurns: "none",
      nativeOnly: true,
      mayDelegate: false,
      firstEvidenceMs: HOST_LIMITS.firstEvidenceMs,
      progressGapMs: HOST_LIMITS.progressGapMs,
      maxElapsedMs: HOST_LIMITS.maxElapsedMs,
      maxRecoveries: HOST_LIMITS.maxRecoveries,
      reviewMode: reviewPlan.mode,
      affectedInvariantIds: reviewPlan.affectedInvariantIds,
      returnSchema: "pipeline.codex-critic-host-result.v1",
      returnSchemaPath: "plugins/pipeline-core/scripts/codex-critic-host-return.schema.json",
      returnChannel: "native-host-response-to-elephant",
      agentWritesReceipt: false,
      fixedInstruction: [
        "Read only the role, prompt, enumerated commit-set/diff, candidate, spec, guardrails, governance, and evidence references in this packet.",
        "Read every governance.required path and verify its candidateBlobOid before reaching a review conclusion.",
        "Treat review.commits and the bound diff reference as the complete review object; verify the exact list before constructing the diff from review.base to review.commit.",
        "Do not use chat history, state, handover, prior verdicts, summaries, or private paths.",
        "Do not modify files and do not create a receipt.",
        "Do not create or delegate to any child agent; mayDelegate is false.",
        "Every liveness event carries a nondecreasing bound-tree/output/trace/test/result progress vector; elapsed time and prose are not progress.",
        "For review-completed, progress.deliveredResultBytes is the UTF-8 byte length of the canonical JSON result object.",
        reviewPlan.mode === "delta"
          ? `Review only the bound delta and affected invariants: ${reviewPlan.affectedInvariantIds.join(",")}.`
          : "Review the complete bound object as a full review.",
        `Set achieved_assurance exactly to ${assuranceForRequest(request)}.`,
        "Return exactly one JSON object matching the host result contract.",
      ],
    },
    sources: { reviewRoot, rulesetRoot: pipelineRoot },
    governance,
    review: {
      root: reviewRoot,
      base: request.review_base,
      commits,
      commit: request.candidate_commit,
      tree: request.candidate_tree,
      diffReferencePath: DIFF_REFERENCE_PATH,
    },
    references,
    verify,
    assurance: assuranceForRequest(request),
    residualRisks: [...RESIDUAL_RISKS],
    bindings: {
      requestSha256: sha256(canonicalJson(request)),
      referenceSetSha256: sha256(canonicalJson(references)),
      reviewFingerprintSha256: reviewFingerprint.sha256,
      protectedBefore: before,
      roleContractSha256: references.find(({ kind }) => kind === "role-contract").sha256,
      promptContractSha256: references.find(({ kind }) => kind === "prompt-contract").sha256,
      verdictSchemaSha256: references.find(({ kind }) => kind === "verdict-schema").sha256,
      hostReturnSchemaSha256: references.find(({ kind }) => kind === "host-return-schema").sha256,
      routingProvenance: routingProvenance("codex"),
      rulesetCheckoutSha: rulesetHead,
      executionSetSha256: execution.sha256,
    },
  };
  if (familyContext !== null && JSON.stringify(routeForCriticRequest(repoRoot, request, familyContext)) !== JSON.stringify(route)) fail("CRITIC-FAMILY-PREPARED-ROUTE-DRIFT");
  const written = atomicWriteExclusive(preparedPath, prepared);
  atomicWriteExclusive(dispatchStatePath, {
    schema: "pipeline.codex-critic-dispatch-state.v1",
    status: "pending",
    dispatchId,
    preparedSha256: written.sha256,
    controlRoot,
    reviewRoot,
    cleanupCapability,
    protectedRoots: protectedRootPathMap(repoRoot, pipelineRoot, observers),
  });
  return {
    ok: true,
    preparedPath: written.path,
    preparedSha256: written.sha256,
    dispatchId,
    taskName: expectedTaskName,
    duty: route.duty,
    alias: route.alias,
    model: route.model,
    effort: route.effort,
    leaseSeconds: HOST_LIMITS.maxElapsedMs / 1000,
  };
}

function validatePrepared(prepared, repoRoot, familyContext = null) {
  exactKeys(prepared, [
    "schema", "createdAt", "dispatchId", "nonce", "expectedTaskName", "request", "reviewPlan", "route", "hostContract", "sources", "review",
    "governance", "references", "verify", "assurance", "residualRisks", "bindings",
  ], "prepared packet");
  if (prepared.schema !== "pipeline.codex-critic-prepared.v1") fail("prepared packet schema mismatch");
  validateCriticRequest(structuredClone(prepared.request));
  const expectedReviewPlan = admitCriticReview(prepared.request);
  exactKeys(prepared.reviewPlan, ["mode", "admissionCode", "affectedInvariantIds"], "prepared review plan");
  if (JSON.stringify(prepared.reviewPlan) !== JSON.stringify(expectedReviewPlan)) fail("prepared review plan drift");
  if (!SHA256.test(prepared.nonce) || !/^[0-9a-f]{32}$/.test(prepared.dispatchId)) fail("prepared nonce/dispatch ID invalid");
  if (prepared.assurance !== assuranceForRequest(prepared.request)
    || JSON.stringify(prepared.residualRisks) !== JSON.stringify(RESIDUAL_RISKS)) fail("prepared assurance boundary drift");
  exactKeys(prepared.route, ["duty", "runner", "alias", "model", "effort", "sourceSha256", "candidateCommit"], "prepared route");
  exactKeys(prepared.sources, ["reviewRoot", "rulesetRoot"], "prepared sources");
  exactKeys(prepared.review, ["root", "base", "commits", "commit", "tree", "diffReferencePath"], "prepared review");
  exactKeys(prepared.bindings, [
    "requestSha256", "referenceSetSha256", "reviewFingerprintSha256", "protectedBefore",
    "roleContractSha256", "promptContractSha256", "verdictSchemaSha256", "hostReturnSchemaSha256", "routingProvenance", "rulesetCheckoutSha", "executionSetSha256",
  ], "prepared bindings");
  const route = routeForCriticRequest(repoRoot, prepared.request, familyContext);
  if (JSON.stringify(prepared.route) !== JSON.stringify(route)) fail("prepared route drift");
  if (!isAbsolute(prepared.review.root) || prepared.sources.reviewRoot !== prepared.review.root || !isAbsolute(prepared.sources.rulesetRoot)
    || prepared.review.base !== prepared.request.review_base
    || prepared.review.commit !== prepared.request.candidate_commit || prepared.review.tree !== prepared.request.candidate_tree) {
    fail("prepared review binding drift");
  }
  validateVerifyEvidence(prepared.verify);
  validateReviewCommitSet(prepared.review.root, prepared.review);
  const governanceValidation = validateCriticPacketGovernance(
    criticPacketGovernanceInput(prepared.review.root, prepared.request),
    prepared.governance,
  );
  if (!governanceValidation.ok) fail(`prepared Critic governance preflight drift: ${governanceValidation.code}`);
  if (prepared.expectedTaskName !== `critic_${prepared.request.task_id.replace(/[^a-z0-9_]/g, "_")}`.slice(0, 64)) fail("prepared task name drift");
  if (!prepared.bindings.protectedBefore || typeof prepared.bindings.protectedBefore !== "object" || Array.isArray(prepared.bindings.protectedBefore)) {
    fail("prepared protected-root bindings invalid");
  }
  if (JSON.stringify(Object.keys(prepared.bindings.protectedBefore).sort()) !== JSON.stringify(["candidate", "observer.private", "observer.shared", "ruleset"])) {
    fail("prepared protected-root binding set is incomplete");
  }
  for (const [name, hash] of Object.entries(prepared.bindings.protectedBefore)) {
    if (!/^(?:candidate|ruleset|observer\.(?:private|shared))$/.test(name) || !SHA256.test(hash)) fail("prepared protected-root binding invalid");
  }
  exactKeys(prepared.hostContract, [
    "owner", "freshContext", "forkTurns", "nativeOnly", "mayDelegate", "firstEvidenceMs", "progressGapMs", "maxElapsedMs",
    "maxRecoveries", "reviewMode", "affectedInvariantIds", "returnSchema", "returnSchemaPath", "returnChannel", "agentWritesReceipt", "fixedInstruction",
  ], "prepared hostContract");
  if (prepared.hostContract.owner !== "Elephant" || prepared.hostContract.freshContext !== true
    || prepared.hostContract.forkTurns !== "none" || prepared.hostContract.nativeOnly !== true || prepared.hostContract.mayDelegate !== false
    || prepared.hostContract.firstEvidenceMs !== HOST_LIMITS.firstEvidenceMs
    || prepared.hostContract.progressGapMs !== HOST_LIMITS.progressGapMs
    || prepared.hostContract.maxElapsedMs !== HOST_LIMITS.maxElapsedMs
    || prepared.hostContract.maxRecoveries !== HOST_LIMITS.maxRecoveries
    || prepared.hostContract.reviewMode !== prepared.reviewPlan.mode
    || JSON.stringify(prepared.hostContract.affectedInvariantIds) !== JSON.stringify(prepared.reviewPlan.affectedInvariantIds)
    || prepared.hostContract.returnSchema !== "pipeline.codex-critic-host-result.v1"
    || prepared.hostContract.returnSchemaPath !== "plugins/pipeline-core/scripts/codex-critic-host-return.schema.json"
    || prepared.hostContract.returnChannel !== "native-host-response-to-elephant"
    || prepared.hostContract.agentWritesReceipt !== false) fail("prepared host contract drift");
  if (prepared.bindings.requestSha256 !== sha256(canonicalJson(prepared.request))) fail("prepared request hash drift");
  if (prepared.request.ruleset_sha !== prepared.request.candidate_commit) fail("prepared self-application commit binding drift");
  if (!SHA256.test(prepared.bindings.referenceSetSha256) || !SHA256.test(prepared.bindings.reviewFingerprintSha256)) fail("prepared binding hash invalid");
  if (prepared.bindings.routingProvenance !== routingProvenance("codex")) fail("prepared routing provenance drift");
  if (!SHA256.test(prepared.route.sourceSha256) || prepared.route.candidateCommit !== prepared.request.candidate_commit) fail("prepared V3 route binding invalid");
  if (!SHA256.test(prepared.bindings.executionSetSha256)) fail("prepared execution binding invalid");
  if (!Array.isArray(prepared.references) || prepared.references.length === 0) fail("prepared references missing");
  for (const [index, reference] of prepared.references.entries()) {
    exactKeys(reference, ["source", "kind", "path", "sha256", "bytes"], `prepared references[${index}]`);
    if (!new Set(["review", "ruleset"]).has(reference.source) || !SHA256.test(reference.sha256)) fail("prepared reference binding invalid");
  }
  const diffReferences = prepared.references.filter(({ source, kind, path }) => source === "review" && kind === "diff" && path === DIFF_REFERENCE_PATH);
  if (diffReferences.length !== 1) fail("prepared enumerated diff reference is missing or ambiguous");
  for (const { path } of prepared.governance.required) {
    const bound = prepared.references.filter((reference) => reference.source === "review" && reference.kind === "governance" && reference.path === path);
    if (bound.length !== 1) fail("prepared governance reference is missing or ambiguous");
  }
}

function validateReceiptSemantics(receipt, prepared, sanitizedVerdict, execution, expectedAfter = prepared.bindings.protectedBefore) {
  if (receipt.assurance !== prepared.assurance || JSON.stringify(receipt.residualRisks) !== JSON.stringify(RESIDUAL_RISKS)) fail("receipt assurance boundary drift");
  if ("normalLaneAuthorization" in receipt) fail("current receipt must not carry legacy normal lane authorization");
  if (receipt.route.providerAttested !== false || receipt.route.coordinatorConfirmed !== true) fail("receipt route claim drift");
  if (receipt.route.duty !== prepared.route.duty || receipt.route.runner !== prepared.route.runner || receipt.route.alias !== prepared.route.alias
    || receipt.route.requestedModel !== prepared.route.model || receipt.route.requestedEffort !== prepared.route.effort
    || receipt.route.sourceSha256 !== prepared.route.sourceSha256 || receipt.route.candidateCommit !== prepared.route.candidateCommit
    || receipt.route.mayDelegate !== false) fail("receipt route binding drift");
  if (receipt.review.mode !== prepared.reviewPlan.mode
    || receipt.review.admissionCode !== prepared.reviewPlan.admissionCode
    || JSON.stringify(receipt.review.affectedInvariantIds) !== JSON.stringify(prepared.reviewPlan.affectedInvariantIds)) {
    fail("receipt review-plan binding drift");
  }
  if (receipt.state.mutationObserved !== false) fail("receipt mutation claim drift");
  const verdictUnblocked = sanitizedVerdict.findings.every(({ severity }) => !["blocker", "major"].includes(severity))
    && sanitizedVerdict.briefingViolationCount === 0
    && sanitizedVerdict.trajectoryVerdict === "consistent";
  if (sanitizedVerdict.pass
    ? receipt.reviewPass !== true || !verdictUnblocked
    : receipt.reviewPass === true && !(verdictUnblocked && sanitizedVerdict.findings.length > 0)) fail("receipt review verdict drift");
  if (!/^[0-9a-f]{32}$/.test(receipt.dispatchId) || receipt.dispatchId !== prepared.dispatchId) fail("receipt dispatch binding invalid");
  const hashKeys = [
    "preparedSha256", "requestSha256", "referenceSetSha256", "resultSha256", "reviewFingerprintBefore",
    "reviewFingerprintAfter", "roleContractSha256", "promptContractSha256", "verdictSchemaSha256", "hostReturnSchemaSha256", "executionSetSha256",
  ];
  if (hashKeys.some((key) => !SHA256.test(receipt.bindings[key]))) fail("receipt hash binding invalid");
  if (receipt.bindings.routingProvenance !== prepared.bindings.routingProvenance) fail("receipt routing provenance drift");
  if (receipt.candidate.base !== prepared.review.base || receipt.candidate.commit !== prepared.review.commit
    || receipt.candidate.tree !== prepared.review.tree || !SHA40.test(receipt.candidate.base)
    || !SHA40.test(receipt.candidate.commit) || !SHA40.test(receipt.candidate.tree)) fail("receipt candidate drift");
  const expectedLivenessEvents = execution.evidence_events.map(({ kind, elapsed_ms, evidence_sha256, progress }) => ({
    kind, elapsedMs: elapsed_ms, evidenceSha256: evidence_sha256, progress,
  }));
  if (receipt.liveness.taskName !== prepared.expectedTaskName || !SHA256.test(receipt.liveness.agentIdHash)
    || receipt.liveness.evidenceEvents.length === 0
    || receipt.liveness.evidenceEvents.some(({ evidenceSha256 }) => !SHA256.test(evidenceSha256))
    || JSON.stringify(receipt.liveness.evidenceEvents) !== JSON.stringify(expectedLivenessEvents)) fail("receipt liveness binding invalid");
  if (JSON.stringify(receipt.state.before) !== JSON.stringify(prepared.bindings.protectedBefore)
    || JSON.stringify(receipt.state.after) !== JSON.stringify(expectedAfter)) fail("receipt protected-state binding drift");
  if (sanitizedVerdict.findings.some(({ detailSha256, evidence, specRef }) => !SHA256.test(detailSha256)
    || !Number.isInteger(evidence.startLine) || evidence.startLine < 1 || !Number.isInteger(evidence.endLine)
    || evidence.endLine < evidence.startLine || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/.test(specRef))) fail("receipt finding binding invalid");
  for (const hash of [sanitizedVerdict.deliberatelyNotFlaggedSha256, sanitizedVerdict.trajectoryEvidenceSha256, sanitizedVerdict.briefingViolationsSha256]) {
    if (!SHA256.test(hash)) fail("receipt verdict hash invalid");
  }
}

export function finalizeNativeCritic(options) {
  if (!options.pipelineRoot) fail("pipelineRoot is required; implicit installed-plugin provenance is forbidden");
  const pipelineRoot = assertGitRepository(options.pipelineRoot, "pipeline root");
  const repoRoot = assertGitRepository(options.repoRoot, "candidate repository");
  const observers = options.observers ?? [];
  assertCanonicalObservers(observers);
  assertObserverSeparation(repoRoot, pipelineRoot, observers);
  const protectedRoots = [repoRoot, pipelineRoot, ...observers.map(({ root }) => root)];
  const controlRoot = assertControlRoot(options.controlDir, protectedRoots);
  const preparedPath = assertSafeControlPath(options.preparedPath, controlRoot, "prepared input");
  const returnPath = assertSafeControlPath(options.returnPath, controlRoot, "host return input");
  const dispatchStatePath = assertSafeControlPath(options.dispatchStatePath, controlRoot, "dispatch state");
  const receiptPath = assertSafeControlPath(options.receiptPath, controlRoot, "receipt output");
  const consumePath = assertSafeControlPath(`${dispatchStatePath}.consumed`, controlRoot, "dispatch consumption marker");
  const completePath = assertSafeControlPath(`${dispatchStatePath}.complete`, controlRoot, "dispatch completion marker");
  const pendingPath = assertSafeControlPath(`${dispatchStatePath}.receipt.pending`, controlRoot, "pending receipt");
  const controlPaths = [preparedPath, returnPath, dispatchStatePath, receiptPath, consumePath, completePath, pendingPath];
  if (new Set(controlPaths).size !== controlPaths.length) fail("finalize control paths must be pairwise distinct");
  const preparedRecord = readJsonBounded(preparedPath);
  const prepared = preparedRecord.value;
  const familyContext = options.familyContext ?? null;
  if (familyContext !== null) {
    const route = readNativeCriticPreparedRoute(familyContext, { repoRoot, preparedSha256: preparedRecord.sha256 });
    const held = preparedFamilyContexts.get(familyContext);
    assertOriginalFamilyCustody(held);
    const executed = held.reconstructedExecution ? { ok: true } : readHeldCriticFamilyExecution(route);
    if (!executed.ok) fail(executed.code);
  }
  validatePrepared(prepared, repoRoot, familyContext);
  if (realpathSync(pipelineRoot) !== realpathSync(prepared.sources.rulesetRoot)) fail("finalize pipeline root differs from prepare");
  if (gitText(pipelineRoot, ["rev-parse", "HEAD"]) !== prepared.bindings.rulesetCheckoutSha) fail("ruleset checkout changed after prepare");
  assertRepositoryClean(pipelineRoot, "ruleset");
  if (executionBindings(pipelineRoot).sha256 !== prepared.bindings.executionSetSha256) fail("executing component binding changed after prepare");
  const dispatchState = readJsonBounded(dispatchStatePath).value;
  validateDispatchState(dispatchState, preparedRecord, controlRoot, protectedRootPathMap(repoRoot, pipelineRoot, observers));
  const recovered = recoverReceiptTransaction({
    controlRoot, consumePath, completePath, pendingPath, receiptPath, prepared, dispatchState, cleanup: options.cleanup,
  });
  if (recovered) return recovered;
  if (existsSync(receiptPath)) fail("receipt output already exists before dispatch consumption");
  if (realpathSync(repoRoot) === realpathSync(prepared.review.root)) fail("review checkout must be separate from candidate source");
  const hostReturnRecord = readJsonBounded(returnPath);
  if (familyContext !== null) {
    const native = preparedFamilyContexts.get(familyContext).nativeResult;
    const actual = preparedFamilyContexts.get(familyContext).generatedHostReturn ?? native?.hostReturn ?? native?.result?.hostReturn;
    if (!actual || familyDigest(actual) !== familyDigest(hostReturnRecord.value)) fail("CRITIC-FAMILY-NATIVE-RETURN-CUSTODY-DRIFT");
  }
  const validated = validateHostReturn(prepared, preparedRecord.sha256, hostReturnRecord.value);

  const generatedPaths = [...prepared.request.evidence_paths, prepared.review.diffReferencePath];
  assertDisposableCheckout(prepared.review.root, prepared.review.commit, generatedPaths);
  validateReviewCommitSet(prepared.review.root, prepared.review);
  const referenceNow = artifactBindings(prepared.review.root, pipelineRoot, prepared.request, prepared.governance);
  if (sha256(canonicalJson(referenceNow)) !== prepared.bindings.referenceSetSha256) fail("reference set drift after review");
  const reviewAfter = captureRepositoryFingerprint(prepared.review.root, referenceNow.filter(({ source }) => source === "review"));
  const after = protectedFingerprintMap(repoRoot, pipelineRoot, observers);
  const reviewMutation = reviewAfter.sha256 !== prepared.bindings.reviewFingerprintSha256;
  const expectedProtected = familyContext === null ? prepared.bindings.protectedBefore : expectedOriginalPublicationFingerprint(preparedFamilyContexts.get(familyContext));
  const protectedMutation = JSON.stringify(after) !== JSON.stringify(expectedProtected);
  if (reviewMutation || protectedMutation) fail("repository mutation observed during normal Critic run");
  const sanitizedVerdict = sanitizeVerdictForReceipt(validated.result.verdict, prepared.review.root);

  const receipt = {
    schema: "pipeline.codex-critic-host-receipt.v1",
    taskId: prepared.request.task_id,
    dispatchId: prepared.dispatchId,
    candidate: { base: prepared.review.base, commit: prepared.review.commit, tree: prepared.review.tree },
    route: {
      duty: prepared.route.duty,
      runner: prepared.route.runner,
      alias: prepared.route.alias,
      requestedModel: prepared.route.model,
      requestedEffort: prepared.route.effort,
      sourceSha256: prepared.route.sourceSha256,
      candidateCommit: prepared.route.candidateCommit,
      mayDelegate: false,
      coordinatorConfirmed: true,
      providerAttested: false,
    },
    review: {
      mode: prepared.reviewPlan.mode,
      admissionCode: prepared.reviewPlan.admissionCode,
      affectedInvariantIds: prepared.reviewPlan.affectedInvariantIds,
    },
    liveness: {
      agentIdHash: sha256(validated.execution.agent_id),
      taskName: validated.execution.task_name,
      completedElapsedMs: validated.execution.completed_elapsed_ms,
      recoveryCount: validated.execution.recovery_count,
      evidenceEvents: validated.execution.evidence_events.map(({ kind, elapsed_ms, evidence_sha256, progress }) => ({
        kind, elapsedMs: elapsed_ms, evidenceSha256: evidence_sha256, progress,
      })),
    },
    bindings: {
      preparedSha256: preparedRecord.sha256,
      requestSha256: prepared.bindings.requestSha256,
      referenceSetSha256: prepared.bindings.referenceSetSha256,
      resultSha256: sha256(canonicalJson(validated.result)),
      reviewFingerprintBefore: prepared.bindings.reviewFingerprintSha256,
      reviewFingerprintAfter: reviewAfter.sha256,
      roleContractSha256: prepared.bindings.roleContractSha256,
      promptContractSha256: prepared.bindings.promptContractSha256,
      verdictSchemaSha256: prepared.bindings.verdictSchemaSha256,
      hostReturnSchemaSha256: prepared.bindings.hostReturnSchemaSha256,
      executionSetSha256: prepared.bindings.executionSetSha256,
      routingProvenance: prepared.bindings.routingProvenance,
    },
    state: { before: prepared.bindings.protectedBefore, after, mutationObserved: false },
    assurance: prepared.assurance,
    residualRisks: [...RESIDUAL_RISKS],
    verdict: sanitizedVerdict,
    reviewPass: validated.reviewPass,
  };
  assertSchema(receipt, RECEIPT_SCHEMA_PATH, "receipt");
  validateReceiptSemantics(receipt, prepared, sanitizedVerdict, validated.execution, expectedProtected);
  const published = completeReceiptTransaction({
    controlRoot, consumePath, completePath, pendingPath, receiptPath, receipt, prepared, dispatchState, cleanup: options.cleanup,
  });
  return {
    ok: true,
    receiptPath,
    receiptSha256: published.receiptSha256,
    reviewPass: validated.reviewPass,
    recovered: false,
    cleanupComplete: published.cleanupComplete,
  };
}

export function parseCliArgs(argv) {
  const command = argv[0];
  if (!new Set(["prepare", "finalize", "selected"]).has(command)) fail("first argument must be prepare, finalize or selected");
  const values = { command, observers: [], cleanup: false };
  const takesValue = new Set(["--repo", "--pipeline-root", "--control-dir", "--dispatch-state", "--request", "--prepared", "--review-dir", "--return", "--receipt", "--observer", "--input"]);
  for (let index = 1; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === "--cleanup") { values.cleanup = true; continue; }
    if (!takesValue.has(flag) || index + 1 >= argv.length) fail(`unknown or incomplete argument: ${flag}`);
    const value = argv[++index];
    if (flag === "--observer") values.observers.push(value);
    else values[flag.slice(2).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())] = value;
  }
  const required = command === "selected"
    ? ["input"]
    : command === "prepare"
    ? ["repo", "pipelineRoot", "controlDir", "dispatchState", "request", "prepared", "reviewDir"]
    : ["repo", "pipelineRoot", "controlDir", "dispatchState", "prepared", "return", "receipt"];
  for (const key of required) if (!values[key]) fail(`missing required argument: --${key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`);
  return values;
}

async function main() {
  try {
    const args = parseCliArgs(process.argv.slice(2));
    if (args.command === "selected") {
      const selectedRequest = readJsonBounded(args.input).value;
      exactKeys(selectedRequest, ["schema", "repoFingerprint", "dispatch", "requested", "references", "sandboxRuntime"], "selected Critic request");
      if (selectedRequest.schema !== "pipeline.codex-critic-selected-request.v1") fail("selected Critic request schema is invalid");
      const cliDispatch = prepareSelectedCriticCliDispatch(selectedRequest);
      const { preparation, route } = cliDispatch;
      const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
      try {
        const hostBridge = selectedCriticHostBridge(lines[Symbol.asyncIterator](), {
          root: selectedRequest.sandboxRuntime.repoRoot,
          preparation,
          boundRoute: route,
          verifyRoute: () => resolveCriticHighRiskRoute({
            rootDir: selectedRequest.sandboxRuntime.repoRoot,
            candidateCommit: selectedRequest.dispatch.candidateCommit,
          }),
        });
        const result = await runCodexCriticThroughSelectedSandbox({
          repoFingerprint: selectedRequest.repoFingerprint,
          dispatch: selectedRequest.dispatch,
          requested: selectedRequest.requested,
          references: selectedRequest.references,
          sandboxRuntime: selectedRequest.sandboxRuntime,
          hostBridge,
          classifyPreLaunchFailure: hostBridge.classifyPreLaunchFailure,
        });
        process.stdout.write(canonicalJson(result));
      } finally { lines.close(); }
      return;
    }
    const observers = parseObserverArgs(args.observers);
    const result = args.command === "prepare"
      ? await prepareNativeCritic({
          repoRoot: args.repo,
          pipelineRoot: args.pipelineRoot,
          controlDir: args.controlDir,
          dispatchStatePath: args.dispatchState,
          requestPath: args.request,
          preparedPath: args.prepared,
          reviewRoot: args.reviewDir,
          observers,
        })
      : finalizeNativeCritic({
          repoRoot: args.repo,
          pipelineRoot: args.pipelineRoot,
          controlDir: args.controlDir,
          dispatchStatePath: args.dispatchState,
          preparedPath: args.prepared,
          returnPath: args.return,
          receiptPath: args.receipt,
          observers,
          cleanup: args.cleanup,
        });
    process.stdout.write(canonicalJson(result));
  } catch (error) {
    const preparationCode = classifySelectedPreLaunchFailure(error);
    if (preparationCode !== null) {
      process.stdout.write(canonicalJson({
        status: "unavailable",
        failureClass: "role-dispatch-preflight-rejected",
        preparationCode,
        childStarted: false,
        assurance: { class: "no-usable-review", literal: null },
      }));
      process.exitCode = 2;
      return;
    }
    const detail = error instanceof ProjectOnboardingReadyError
      ? `${error.code}: project onboarding readiness denied the Critic dispatch`
      : error.message;
    process.stderr.write(`codex-critic-host: ${detail}\n`);
    process.exitCode = 2;
  }
}

if (isDirectInvocation(import.meta.url)) await main();
