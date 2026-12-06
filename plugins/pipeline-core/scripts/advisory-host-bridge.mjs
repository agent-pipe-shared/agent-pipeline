#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

/**
 * Executable host bridge for runner-neutral advisory.
 *
 * The coordinator remains the only route/fallback authority. The host receives
 * one JSON-line adapter request at a time on stdout and returns the matching
 * adapter result on stdin. Raw question/answer content exists only on this
 * runtime transport; only the sanitized receipt is written to disk.
 */
import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync, realpathSync } from "node:fs";
import { readFile, unlink } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { createInterface } from "node:readline";

import { coordinateAdvisory } from "../lib/advisory-coordinator.mjs";
import { createAdvisoryAttemptTrail, validateAdvisoryAttemptTrail } from "../lib/advisory-attempt-trail.mjs";
import { createAdvisoryRouteSelection } from "../lib/advisory-route-selection.mjs";
import { buildAdvisoryDecisionEvent } from "../lib/advisory-decision-event.mjs";
import {
  advisorySessionRoleSelectionSha256,
  advisoryEvidenceBundleSha256,
  advisoryConsultationDisposition,
  buildAdvisoryEvidenceBundle,
  createAdvisoryDemand,
  createAdvisoryConsultationRecord,
  sameAdvisoryEvidenceRepository,
  validateAdvisoryDemand,
  validateAdvisoryEvidenceBundleForRepository,
} from "../lib/advisory-lifecycle-v2.mjs";
import { validateAdvisoryReceipt } from "../lib/advisory-receipt.mjs";
import { verifyAnsweredAdvisoryReceipt } from "../lib/advisory-answered-receipt.mjs";
import { ORDINARY_CONSULT_REPAIRS, finishAdmittedOrdinaryConsult } from "./advisory-admitted-consult.mjs";
import { AdvisoryReceiptAssuranceError, persistAdvisoryReceipt } from "../lib/advisory-receipt-assurance.mjs";
import { canonicalJson } from "../lib/codex-sandbox-compatibility.mjs";
import { canonicalSha256, parseStrictJson } from "../lib/governance-event.mjs";
import { appendPortableGovernanceEvent, readLocalRepositoryFingerprint } from "../lib/governance-event-store.mjs";
import { designAdvisoryReceiptBinding } from "../lib/design-advisory-coordinator.mjs";
import { readPublicRepositoryFile } from "../lib/threat-model-approval-request.mjs";
import { discoverRepository } from "../lib/worktree-lifecycle.mjs";
import { resolveV3DutyRoute } from "../lib/critic-route-v3.mjs";
import { CLAUDE_ADVISORY_FALLBACK_TASK_ROUTE, registeredFunctionalTaskRoutes } from "../lib/model-role-route-source.mjs";
import { selectModelRoleForTask } from "./model-role-dispatch-select.mjs";
import { ROUTES, WSL_PREFLIGHT_REPAIR, selectHostAdvisorRoute, selectHostAdvisorRouteForHost } from "./codex-host-advisor-route.mjs";
import { invokeCodexAdvisoryAppServer } from "./codex-advisory-app-server.mjs";
import { createCodexSandboxRuntimeTransport } from "./codex-sandbox-runtime.mjs";
import { sandboxSelectionDigest } from "./codex-sandbox-select.mjs";
import { executeSandboxedReadonlyDuty } from "./sandboxed-readonly-host-bridge.mjs";
import { observeHostAdvisorWorkspace } from "./host-advisor-workspace.mjs";
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { ROLE_DISPATCH_REQUEST_SCHEMA, preflightRoleDispatch } from "../lib/role-dispatch-preflight.mjs";
import { parseYaml } from "../lib/yaml-lite.mjs";
import { loadRunnerProfilesV3Registry } from "../lib/runner-profiles-v3.mjs";

const USAGE = "usage: advisory-host-bridge.mjs --input <json> --receipt <json> [--timeout-ms <1000..600000>]";

function sha256(value) { return createHash("sha256").update(value).digest("hex"); }
function jsonBytes(value) { return Buffer.from(`${JSON.stringify(value, null, 2)}\n`, "utf8"); }
function exactKeys(value, keys, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)
    || JSON.stringify(Object.keys(value).sort()) !== JSON.stringify([...keys].sort())) throw new Error(`${label} is not closed`);
}
function equal(left, right) { return canonicalJson(left) === canonicalJson(right); }
function hostRouteInput(input) {
  const advisorExport = input?.advisorExport;
  if (advisorExport !== undefined && (advisorExport === null || typeof advisorExport !== "object" || Array.isArray(advisorExport)
    || JSON.stringify(Object.keys(advisorExport).sort()) !== JSON.stringify(["consent"]))) {
    throw Object.assign(new Error("advisor export consent is invalid"), { code: "invalid-route-input" });
  }
  return { runner: input?.runner, profile: input?.profile, consent: advisorExport?.consent ?? "default" };
}

function resolvedAdvisoryRoute(input, rootDir, resolveRoute = resolveV3DutyRoute,
  selectRole = selectModelRoleForTask, env = process.env) {
  try {
    const route = resolveRoute({
      rootDir,
      dutyId: "advisory",
      runner: "codex",
      candidateCommit: input?.dispatch?.candidateCommit,
    });
    exactKeys(route, ["dutyId", "runner", "model", "effort", "state", "sourceSha256", "candidateCommit"], "resolved Codex advisory route");
    if (route.dutyId !== "advisory" || route.runner !== "codex" || route.state !== "default"
      || typeof route.model !== "string" || route.model.length === 0
      || typeof route.effort !== "string" || route.effort.length === 0
      || !/^[a-f0-9]{64}$/.test(route.sourceSha256)
      || route.candidateCommit !== input?.dispatch?.candidateCommit) return null;
    // The V3 route is the independently valid floor. A session-role receipt
    // can replace its exact model only after host readback; optional selector
    // failure must not strand an otherwise valid Advisor call.
    let selected;
    try { selected = selectRole({ rootDir, runner: "codex", taskRoute: "duty.advisory", env }); }
    catch { return Object.freeze({ ...route }); }
    if (selected?.ok !== true || selected.status !== "ready") return Object.freeze({ ...route });
    if (selected.runner !== "codex" || selected.taskRoute !== "duty.advisory"
      || selected.effort !== route.effort || typeof selected.modelId !== "string"
      || !/^[A-Za-z0-9][A-Za-z0-9._:/+-]{0,127}$/u.test(selected.modelId)
      || !/^[a-f0-9]{64}$/u.test(selected.readbackSha256 ?? "")
      || !/^[a-f0-9]{64}$/u.test(selected.receiptSha256 ?? "")) return Object.freeze({ ...route });
    return Object.freeze({ ...route, model: selected.modelId,
      sourceSha256: sha256(canonicalJson({ v3SourceSha256: route.sourceSha256,
        taskRoute: selected.taskRoute, modelId: selected.modelId, effort: selected.effort,
        readbackSha256: selected.readbackSha256, receiptSha256: selected.receiptSha256 })) });
  } catch { return null; }
}

/**
 * Resolve Claude's optional session-selected consult fallback from the host's
 * admitted model-role store. Native Claude Advisor remains governed by V3 and
 * is intentionally not remapped. Any optional-route defect falls back to the
 * exact V3 consult cell rather than blocking an otherwise usable call.
 */
function resolvedClaudeAdvisoryFallbackSelection(rootDir,
  selectRole = selectModelRoleForTask, env = process.env) {
  try {
    const source = registeredFunctionalTaskRoutes();
    if (!source?.ok) return null;
    const routes = source.taskRoutes.filter((route) =>
      route.runner === "claude" && route.taskRoute === CLAUDE_ADVISORY_FALLBACK_TASK_ROUTE);
    if (routes.length !== 1 || routes[0].state === "unavailable"
      || routes[0].role !== "frontier" || routes[0].selector?.kind !== "alias"
      || typeof routes[0].selector.value !== "string" || routes[0].effort !== "xhigh") return null;
    let selected;
    try {
      selected = selectRole({ rootDir, runner: "claude",
        taskRoute: CLAUDE_ADVISORY_FALLBACK_TASK_ROUTE, env });
    } catch { return null; }
    if (selected?.ok !== true || selected.status !== "ready"
      || selected.runner !== "claude" || selected.taskRoute !== CLAUDE_ADVISORY_FALLBACK_TASK_ROUTE
      || selected.role !== routes[0].role || selected.effort !== routes[0].effort
      || !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/u.test(selected.modelId ?? "")
      || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(selected.sessionId ?? "")
      || !/^[a-f0-9]{64}$/u.test(selected.readbackSha256 ?? "")
      || !/^[a-f0-9]{64}$/u.test(selected.receiptSha256 ?? "")) return null;
    const binding = {
      runner: selected.runner,
      taskRoute: selected.taskRoute,
      role: selected.role,
      effort: selected.effort,
      modelId: selected.modelId,
      sessionId: selected.sessionId,
      readbackSha256: selected.readbackSha256,
      receiptSha256: selected.receiptSha256,
    };
    return Object.freeze({ ...binding, selectionSha256: advisorySessionRoleSelectionSha256(binding) });
  } catch { return null; }
}

function receiptIdFor(input) {
  const requested = input?.receiptId;
  if (requested === undefined) return `advisory-${randomUUID()}`;
  if (typeof requested !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(requested)) {
    const error = new Error("requested advisory receipt id is invalid");
    error.code = "ADVISORY-RECEIPT-ID";
    throw error;
  }
  return requested;
}

/**
 * A design coordinator may request a deterministic receipt id, but only after
 * this bridge has recomputed it from physical package evidence.  This keeps
 * the bridge from becoming a generic "write any receipt under any id" helper.
 */
function validateDesignReceiptTarget(input, rootDir) {
  const binding = input?.designAdvisoryBinding;
  const requested = input?.receiptId;
  if (binding === undefined && requested === undefined) return;
  if (!binding || typeof binding !== "object" || Array.isArray(binding)
    || JSON.stringify(Object.keys(binding).sort()) !== JSON.stringify(["featureId", "planPath", "specPath", "planSha256", "specSha256", "packageSha256"].sort())) {
    throw Object.assign(new Error("design Advisory receipt binding is invalid"), { code: "ADVISORY-DESIGN-BINDING" });
  }
  const evidence = buildAdvisoryEvidenceBundle(rootDir, [binding.planPath, binding.specPath]);
  const derived = designAdvisoryReceiptBinding({
    root: rootDir,
    featureId: binding.featureId,
    planPath: binding.planPath,
    specPath: binding.specPath,
    planSha256: binding.planSha256,
    specSha256: binding.specSha256,
    candidateCommit: input?.dispatch?.candidateCommit,
    candidateTree: input?.dispatch?.candidateTree,
    runner: input?.runner,
  });
  if (requested !== derived.receiptId || binding.packageSha256 !== derived.packageSha256
    || evidence.references.length !== 2
    || input?.evidenceBundle?.references?.length !== 2
    || !equal(input.evidenceBundle.references, evidence.references)
    || input?.dispatch?.dispatchId !== derived.receiptId) {
    throw Object.assign(new Error("design Advisor receipt target does not bind the physical package"), { code: "ADVISORY-DESIGN-BINDING" });
  }
}

function receiptFor(input, advisoryRoute, { status, identity = null, answer = null, fallbackReason = "none" }) {
  const receipt = {
    schema: "pipeline.advisory-receipt.v1",
    receiptId: receiptIdFor(input),
    dispatch: structuredClone(input.dispatch),
    duty: "advisory",
    profile: input.profile,
    configuredRoute: { runner: "codex", selector: { kind: "model-id", value: advisoryRoute.model }, effort: advisoryRoute.effort },
    adapter: "consult",
    observed: { status, identity: identity === null ? null : structuredClone(identity) },
    questionSha256: sha256(input.question),
    answerSha256: answer === null ? null : sha256(answer),
    fallback: {
      reason: fallbackReason,
      redactedErrorClass: fallbackReason === "none" ? null
        : fallbackReason.endsWith("unavailable") ? "unavailable"
          : fallbackReason.endsWith("permission-denied") ? "permission-denied" : "failure",
    },
    emittedAtMs: Date.now(),
  };
  const checked = validateAdvisoryReceipt(receipt);
  if (!checked.ok) throw new Error(`selected advisory receipt is invalid: ${checked.reason}`);
  return receipt;
}

function readPhysicalRepositoryConsent(root) {
  const path = resolve(root, "pipeline.user.yaml");
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink() || realpathSync(path) !== path) return "missing";
  const source = parseYaml(readPublicRepositoryFile(root, "pipeline.user.yaml").toString("utf8"));
  const consent = source?.advisor_export?.consent;
  return consent === "approved" || consent === "declined" ? consent : "missing";
}

function unavailable(input, advisoryRoute, code, execution = null) {
  return {
    advisoryResult: { ok: false, code, answer: null, receipt: receiptFor(input, advisoryRoute, { status: "unavailable", fallbackReason: "consult-unavailable" }), attempts: [] },
    execution,
    sandboxBinding: null,
  };
}

function selectedAdvisoryHostBridge(input, advisoryRoute, { invokeAppServer = invokeCodexAdvisoryAppServer, repoRoot } = {}) {
  const completed = new Map();
  const bridge = {
    async launch(request) {
      exactKeys(request, ["selectionId", "duty", "selection", "requested", "references", "profile", "scratch"], "selected advisory launch");
      const evidence = validateAdvisoryEvidenceBundleForRepository(
        request.scratch?.repoRoot,
        input.evidenceBundle,
        input.demand.evidenceSha256,
      );
      const evidencePaths = input.evidenceBundle?.references?.map(({ path }) => path);
      if (!evidence.ok || !equal(request.references, evidencePaths)
        || !sameAdvisoryEvidenceRepository(request.scratch?.repoRoot, repoRoot)
        || request.selection.dispatch.referenceSetSha256 !== evidence.bundleSha256) {
        throw new Error("selected advisory evidence binding is invalid");
      }
      const sandboxTransport = {
        selectionId: request.selectionId,
        selectionSha256: sandboxSelectionDigest(request.selection),
        repoFingerprint: request.selection.repoFingerprint,
        duty: request.duty,
        dispatch: structuredClone(request.selection.dispatch),
        requested: structuredClone(request.requested),
        toolchain: structuredClone(request.selection.toolchain),
        profile: structuredClone(request.profile),
        scratch: structuredClone(request.scratch),
      };
      const result = await invokeAppServer({ question: input.question, evidenceBundle: structuredClone(input.evidenceBundle), sandboxTransport, advisoryRoute });
      if (result?.status !== "answered" || typeof result.answer !== "string" || !result.sandboxExecution
        || result.identity?.provider !== "openai" || result.identity?.modelId !== advisoryRoute.model || result.identity?.effort !== advisoryRoute.effort
        || !matchesSelectedHostExecution(result.sandboxExecution, sandboxTransport)) {
        return { childStarted: result?.childStarted === true ? true : undefined };
      }
      completed.set(request.selectionId, { result, sandboxTransport });
      return { childStarted: result.sandboxExecution.terminal?.childStarted === true, selectionId: request.selectionId };
    },
    async finalize({ selection, launched, requested }) {
      const completedResult = completed.get(selection?.selectionId);
      if (!completedResult || launched?.selectionId !== selection.selectionId) throw new Error("selected advisory launch result is unavailable");
      const { result, sandboxTransport } = completedResult;
      if (sandboxTransport.selectionSha256 !== sandboxSelectionDigest(selection)
        || sandboxTransport.repoFingerprint !== selection.repoFingerprint
        || JSON.stringify(sandboxTransport.dispatch) !== JSON.stringify(selection.dispatch)
        || JSON.stringify(sandboxTransport.requested) !== JSON.stringify(requested)) throw new Error("selected advisory binding drifted");
      const receipt = receiptFor(input, advisoryRoute, { status: "answered", identity: result.identity, answer: result.answer });
      const hostExecution = result.sandboxExecution;
      const execution = {
        schema: "pipeline.codex-sandbox-execution-receipt.v1",
        selectionId: selection.selectionId,
        selectionSha256: sandboxSelectionDigest(selection),
        repoFingerprint: selection.repoFingerprint,
        duty: "advisory",
        dispatch: structuredClone(selection.dispatch),
        requested: structuredClone(requested),
        observed: structuredClone(hostExecution.observed),
        terminal: structuredClone(hostExecution.terminal),
        assurance: structuredClone(selection.assurance),
        dutyReceipt: { schema: "pipeline.advisory-receipt.v1", sha256: sha256(JSON.stringify(receipt)), status: "answered" },
        createdAt: new Date().toISOString(),
      };
      completed.set(selection.selectionId, { result, receipt, execution });
      return execution;
    },
    take(selectionId) {
      const result = completed.get(selectionId);
      if (!result?.receipt || !result?.execution) return null;
      return { answer: result.result.answer, receipt: structuredClone(result.receipt), execution: structuredClone(result.execution) };
    },
  };
  return { hostBridge: { launch: bridge.launch, finalize: bridge.finalize }, take: bridge.take };
}

function matchesSelectedHostExecution(value, selected) {
  try {
    exactKeys(value, ["schema", "selectionId", "selectionSha256", "repoFingerprint", "duty", "dispatch", "observed", "terminal"], "selected advisory host execution");
    return value.schema === "pipeline.codex-sandbox-host-execution.v1"
      && value.selectionId === selected.selectionId
      && value.selectionSha256 === selected.selectionSha256
      && value.repoFingerprint === selected.repoFingerprint
      && value.duty === selected.duty
      && equal(value.dispatch, selected.dispatch)
      && equal(value.observed, {
        cliSha256: selected.toolchain.cliSha256,
        profileSha256: selected.profile.sha256,
        networkEnabled: true,
        scratchRootSha256: selected.profile.scratchRootSha256,
      })
      && equal(value.terminal, { childStarted: true, exitCode: 0, stdioStatus: "complete", cleanupStatus: "complete" });
  } catch { return false; }
}

/**
 * The only Codex advisory success path. It composes the repository-private
 * selector before launch and returns an answer only when the resulting durable
 * execution receipt and its selected dispatch bind exactly to that child.
 */
export async function runSelectedAdvisoryHost(input, transport = undefined) {
  const demand = validateAdvisoryDemand(input?.demand, {
    runner: input?.runner,
    profile: input?.profile,
    question: input?.question,
    dispatch: input?.dispatch,
  });
  if (!demand.ok) return demandRejected(demand.code);
  const evidenceRoot = transport?.repoRoot ?? input?.sandboxRuntime?.repoRoot;
  const evidence = validateAdvisoryEvidenceBundleForRepository(
    evidenceRoot,
    input?.evidenceBundle,
    input?.demand?.evidenceSha256 ?? null,
  );
  const evidencePaths = input?.evidenceBundle?.references?.map(({ path }) => path);
  if (!evidence.ok || !equal(input?.references, evidencePaths)
    || input?.sandboxContext?.referenceSetSha256 !== evidence.bundleSha256
    || advisoryEvidenceBundleSha256(input.evidenceBundle) !== input.demand.evidenceSha256) {
    return demandRejected("advisory_evidence_binding_mismatch");
  }
  const disposition = advisoryConsultationDisposition(input.demand, input.priorConsultation);
  if (!disposition.ok) return demandRejected(disposition.code);
  if (disposition.disposition === "reuse-no-repeat") {
    return {
      advisoryResult: {
        ok: true,
        code: "advisory_reused_no_repeat",
        answer: null,
        receipt: null,
        consultationRecord: structuredClone(input.priorConsultation),
        attempts: [],
      },
      execution: null,
      sandboxBinding: null,
    };
  }
  const advisoryRoute = resolvedAdvisoryRoute(
    input,
    evidenceRoot,
    transport?.resolveAdvisoryRoute ?? resolveV3DutyRoute,
    transport?.selectModelRoleForTaskFn ?? selectModelRoleForTask,
    transport?.modelRoleEnvironment ?? process.env,
  );
  if (advisoryRoute === null) return demandRejected("advisory_route_unavailable");
  const selectedHost = selectedAdvisoryHostBridge(input, advisoryRoute, {
    invokeAppServer: transport?.invokeCodexAdvisoryAppServer ?? invokeCodexAdvisoryAppServer,
    repoRoot: evidenceRoot,
  });
  let dependencies = transport?.dependencies;
  if (dependencies !== undefined) {
    dependencies = {
      ...dependencies,
      bridge: { ...dependencies.bridge, ...selectedHost.hostBridge },
    };
  }
  if (dependencies === undefined) {
    try {
      dependencies = createCodexSandboxRuntimeTransport({
        sandboxContext: structuredClone(input.sandboxContext),
        sandboxRuntime: input.sandboxRuntime,
        hostBridge: selectedHost.hostBridge,
      });
    } catch {
      return unavailable(input, advisoryRoute, "selected-sandbox-required");
    }
  }
  let selected;
  try {
    selected = await (dependencies.executeSandboxedReadonlyDuty ?? executeSandboxedReadonlyDuty)({
      duty: "advisory",
      repoFingerprint: input.sandboxContext.repoFingerprint,
      dispatch: {
        queueRevision: input.dispatch.queueRevision,
        candidateCommit: input.dispatch.candidateCommit,
        candidateTree: input.dispatch.candidateTree,
        referenceSetSha256: input.sandboxContext.referenceSetSha256,
      },
      requested: { runner: "codex", model: advisoryRoute.model },
      references: input.references ?? [],
    }, dependencies);
  } catch {
    return unavailable(input, advisoryRoute, "selected-sandbox-required");
  }
  if (selected?.status !== "answered" || selected.childStarted !== true || typeof selected.selectionId !== "string") {
    return unavailable(input, advisoryRoute, "selected-sandbox-required");
  }
  const completed = selectedHost.take(selected.selectionId);
  if (!completed || completed.execution.selectionId !== selected.selectionId
    || completed.execution.selectionSha256 !== selected.selectionSha256
    || completed.execution.dutyReceipt.sha256 !== selected.dutyReceiptSha256) return unavailable(input, advisoryRoute, "selected-sandbox-required");
  // An answer needs the receipt bound to candidate, route, question, evidence, host result and answer digest.
  const bound = verifyAnsweredAdvisoryReceipt({ receipt: completed.receipt, execution: completed.execution, answer: completed.answer,
    demand: input.demand, route: advisoryRoute, dispatch: input.dispatch, evidenceSha256: input.demand.evidenceSha256, selection: selected });
  if (!bound.ok) {
    const refused = unavailable(input, advisoryRoute, bound.code);
    refused.advisoryResult.repair = bound.repair;
    return refused;
  }
  return {
    advisoryResult: { ok: true, code: "answered", answer: completed.answer, receipt: completed.receipt, attempts: [{ adapter: "host-consult", kind: "consult", runner: "codex", status: "answered" }] },
    execution: completed.execution,
    sandboxBinding: {
      selectionId: selected.selectionId,
      selectionSha256: selected.selectionSha256,
      executionReceiptSha256: selected.executionReceiptSha256,
      dutyReceiptSha256: selected.dutyReceiptSha256,
      assurance: structuredClone(selected.assurance),
    },
  };
}
function disabledHostAdvisory(route) {
  return {
    advisoryResult: {
      ok: false,
      code: route === ROUTES.NO_CONSENT
        ? "advisory_disabled_no_consent"
        : route === ROUTES.WSL_UNAVAILABLE
          ? "advisory_unavailable_wsl_native_deferred"
          : "advisory_disabled",
      answer: null, ...(route === ROUTES.WSL_UNAVAILABLE ? { repair: WSL_PREFLIGHT_REPAIR } : {}),
      receipt: null,
      attempts: [],
    },
    execution: null,
  };
}

function demandRejected(code) {
  return {
    advisoryResult: { ok: false, code, answer: null, receipt: null, consultationRecord: null, attempts: [] },
    execution: null,
    sandboxBinding: null,
  };
}

function bindConsultationRecord(input, outcome) {
  const result = outcome.advisoryResult;
  if (result.consultationRecord || !result.receipt) return outcome;
  const record = createAdvisoryConsultationRecord({
    demand: input.demand,
    receipt: result.receipt,
    outcome: result.receipt.observed.status,
    completedAtMs: Date.now(),
  });
  return record.ok
    ? { ...outcome, advisoryResult: { ...result, consultationRecord: record.record } }
    : demandRejected(record.code);
}

/**
 * Production Codex advisory call path. The coordinator cannot see an adapter
 * until an exact selector record has been read back by the generic bridge.
 */
export async function runCodexAdvisoryThroughSelectedSandbox(input, adapter, transport = {}) {
  const demand = validateAdvisoryDemand(input?.demand, {
    runner: input?.runner,
    profile: input?.profile,
    question: input?.question,
    dispatch: input?.dispatch,
  });
  if (!demand.ok) return demandRejected(demand.code);
  const disposition = advisoryConsultationDisposition(input.demand, input.priorConsultation);
  if (!disposition.ok) return demandRejected(disposition.code);
  if (disposition.disposition === "reuse-no-repeat") {
    return {
      advisoryResult: {
        ok: true,
        code: "advisory_reused_no_repeat",
        answer: null,
        receipt: null,
        consultationRecord: structuredClone(input.priorConsultation),
        attempts: [],
      },
      execution: null,
      sandboxBinding: null,
    };
  }
  const routeInput = hostRouteInput(input);
  const route = transport.hostObservation === undefined
    ? selectHostAdvisorRoute(routeInput, transport.sandboxPreflight ?? null)
    : selectHostAdvisorRouteForHost(routeInput, transport.hostObservation, transport.sandboxPreflight ?? null);
  if (route !== ROUTES.HOST) return disabledHostAdvisory(route);
  const root = transport.repoRoot ?? process.cwd();
  const advisoryRoute = resolvedAdvisoryRoute(
    input,
    root,
    transport.resolveAdvisoryRoute ?? resolveV3DutyRoute,
    transport.selectModelRoleForTaskFn ?? selectModelRoleForTask,
    transport.modelRoleEnvironment ?? process.env,
  );
  if (advisoryRoute === null) return demandRejected("advisory_route_unavailable");
  const observe = transport.observeWorkspace ?? observeHostAdvisorWorkspace;
  let before;
  try { before = observe(root); } catch { return bindConsultationRecord(input, unavailable(input, advisoryRoute, "host-observation-unavailable")); }
  // A JSON reply from a host adapter carries neither an exact sandbox selection
  // nor a child/identity attestation. It is intentionally ignored.
  void adapter;
  const outcome = await runSelectedAdvisoryHost(input, transport);
  let after;
  try { after = observe(root); } catch { return bindConsultationRecord(input, unavailable(input, advisoryRoute, "host-observation-unavailable", outcome.execution)); }
  if (before.workspaceSha256 !== after.workspaceSha256) {
    return bindConsultationRecord(input, unavailable(input, advisoryRoute, "workspace-drift-unavailable", outcome.execution));
  }
  return bindConsultationRecord(input, outcome);
}

/** Compatibility export retained for callers of the former composition seam. */
export async function runCodexAdvisoryWithHostFallback(input, adapter, transport = {}) {
  return runCodexAdvisoryThroughSelectedSandbox(input, adapter, transport);
}

function parseArgs(argv) {
  // Native advisory turns can legitimately spend longer in startup and
  // reasoning than the adapter protocol itself. This remains one attempt.
  const parsed = { timeoutMs: 180_000 };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "--input") parsed.input = argv[++index];
    else if (token === "--receipt") parsed.receipt = argv[++index];
    else if (token === "--timeout-ms") parsed.timeoutMs = Number(argv[++index]);
    else throw new Error(USAGE);
  }
  if (!parsed.input || !parsed.receipt || !Number.isSafeInteger(parsed.timeoutMs)
    || parsed.timeoutMs < 1_000 || parsed.timeoutMs > 600_000) throw new Error(USAGE);
  return parsed;
}

function emit(event) {
  process.stdout.write(`${JSON.stringify(event)}\n`);
}

function advisoryDispatchPreparation(input, args, root, prepare = preflightRoleDispatch) {
  const demand = validateAdvisoryDemand(input?.demand, {
    runner: input?.runner,
    profile: input?.profile,
    question: input?.question,
    dispatch: input?.dispatch,
  });
  const disposition = demand.ok ? advisoryConsultationDisposition(input.demand, input.priorConsultation) : null;
  const consentDeclined = input?.advisorExport?.consent === "declined";
  if (!demand.ok || !disposition?.ok || disposition.disposition === "reuse-no-repeat"
    || input?.profile === "mini" || consentDeclined) return null;
  const requiredPaths = input?.evidenceBundle?.references?.map(({ path }) => path);
  const evidence = validateAdvisoryEvidenceBundleForRepository(
    root,
    input?.evidenceBundle,
    input?.demand?.evidenceSha256 ?? null,
  );
  if (!evidence.ok || !equal(input?.references, requiredPaths)
    || advisoryEvidenceBundleSha256(input?.evidenceBundle) !== input?.demand?.evidenceSha256) {
    return {
      schema: "pipeline.role-dispatch-preflight.v1",
      status: "rejected",
      code: "RDP-EVIDENCE-BINDING",
      field: "evidenceBundle",
      modelCalls: 0,
      launcherCalls: 0,
    };
  }
  const receipt = resolve(args.receipt);
  const packet = {
    schema: ROLE_DISPATCH_REQUEST_SCHEMA,
    dispatchId: input.dispatch.dispatchId,
    transport: input.runner === "codex" ? "codex" : input.runner === "antigravity" ? "antigravity" : "direct",
    role: "pipeline-core:consult-advisor",
    prompt: input.question,
    candidate: { commit: input.dispatch.candidateCommit, tree: input.dispatch.candidateTree },
    requiredPaths,
    requiredPathSha256: Object.fromEntries(input.evidenceBundle.references.map(({ path, sha256: digest }) => [path, digest])),
    resultPath: basename(receipt),
  };
  return prepare({ root, resultRoot: dirname(receipt), packet });
}

function makeHostAdapter(iterator, timeoutMs) {
  return async (payload) => {
    const requestId = `host-${randomUUID()}`;
    emit({ schema: "pipeline.advisory-host.v1", type: "adapter.request", requestId, payload });
    let timer;
    try {
      const next = await Promise.race([
        iterator.next(),
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            const error = new Error("host adapter response timed out");
            error.code = "ETIMEDOUT";
            reject(error);
          }, timeoutMs);
        }),
      ]);
      if (next.done) {
        const error = new Error("host adapter response stream closed");
        error.code = "EUNAVAILABLE";
        throw error;
      }
      let response;
      try {
        response = JSON.parse(next.value);
      } catch {
        const error = new Error("host adapter response is not JSON");
        error.code = "EPROTOCOL";
        throw error;
      }
      if (response?.schema !== "pipeline.advisory-host.v1"
        || response.type !== "adapter.result" || response.requestId !== requestId
        || !response.result || typeof response.result !== "object") {
        const error = new Error("host adapter response does not match the request");
        error.code = "EPROTOCOL";
        throw error;
      }
      return response.result;
    } finally {
      clearTimeout(timer);
    }
  };
}

function writeJsonAtomic(path, value) {
  const target = resolve(path);
  const temporaryName = `.${basename(target)}.tmp-${process.pid}-${randomUUID()}`;
  return persistAdvisoryReceipt({ target, bytes: jsonBytes(value), temporaryName });
}

/** No key on this envelope has anything to report at this call site; the same typed-state marker names that honestly, once, for every one of them. */
const AGENT_DECISION_UNAVAILABLE = Object.freeze({ state: "unavailable" });

/** Mirrors human-authority-grant.mjs's capturePolicyDigestFor: the exact digest governance-event-store.mjs's own agent-origin binding check requires. */
function capturePolicyDigestFor(primaryRoot) {
  return canonicalSha256(parseStrictJson(readPublicRepositoryFile(primaryRoot, "governance/events/capture-policy.json")));
}

/**
 * A-AC-05: translate an answered advisory receipt into a validated
 * agent-decision event and durably append it to the portable "agent"
 * governance stream (governance-event-store.mjs). Deliberately fail-open:
 * this event's represented classes are exactly `candidate`/`privacy`
 * (agent-decision-journal.mjs's `representedEventClasses`, for a `selection`/
 * `fallback` kind), both `fail-open` in `JOURNALING_UNAVAILABLE_DISPOSITIONS`
 * (A-AC-10). A translation or append failure is therefore reported back as a
 * typed gap marker -- never thrown past this function, and never allowed to
 * withhold the advisory answer itself, which is the caller's actual duty.
 */
async function recordAdvisoryDecisionEvent(receipt, { repoRoot }) {
  try {
    const event = buildAdvisoryDecisionEvent({ receipt });
    const repo = discoverRepository(repoRoot);
    const fingerprint = await readLocalRepositoryFingerprint({ repositoryRoot: repo.primaryRoot });
    const intent = {
      schema: "pipeline.governance-event-envelope.v1",
      payloadSchema: "pipeline.agent-decision-event.v1",
      canonicalization: "RFC8785",
      digestAlgorithm: "sha-256",
      eventId: event.eventId,
      idempotencyKey: event.eventId,
      origin: "agent",
      authorityClass: "non-authoritative",
      eventType: `agent.${event.kind}`,
      occurredAtEpochMs: receipt.emittedAtMs,
      observedAtEpochMs: Date.now(),
      timeAssurance: "locally-observed",
      repositoryFingerprint: fingerprint,
      sourceUri: `urn:pipeline:repository:${fingerprint}`,
      streamId: "agent",
      correlation: {
        featureId: AGENT_DECISION_UNAVAILABLE,
        packageId: AGENT_DECISION_UNAVAILABLE,
        requestId: AGENT_DECISION_UNAVAILABLE,
        sessionId: AGENT_DECISION_UNAVAILABLE,
        dispatchId: receipt.dispatch.dispatchId,
        traceId: AGENT_DECISION_UNAVAILABLE,
      },
      candidate: { commit: receipt.dispatch.candidateCommit, tree: receipt.dispatch.candidateTree },
      // No artifact is bound to an advisory decision: the module header states
      // raw question/answer content never reaches disk, so there is nothing
      // here for an artifact reference to point at -- an honest empty list,
      // not an omitted/unavailable placeholder for something that could exist.
      artifacts: [],
      policy: {
        policyDigest: AGENT_DECISION_UNAVAILABLE,
        configurationDigest: AGENT_DECISION_UNAVAILABLE,
        capturePolicyDigest: capturePolicyDigestFor(repo.primaryRoot),
        redactionPolicyDigest: AGENT_DECISION_UNAVAILABLE,
      },
      classification: "repository-public-safe",
      storageProfile: "repository-public-safe",
      retentionCompatibility: "repository-retained",
      disclosureClass: "repository-visible",
      payload: event,
    };
    const receipted = await appendPortableGovernanceEvent({ repositoryRoot: repo.primaryRoot, repositoryFingerprint: fingerprint, intent });
    return { appended: true, eventId: event.eventId, eventPath: receipted.eventPath, outcome: receipted.outcome };
  } catch (error) {
    return { appended: false, code: error?.code ?? "AGENT_DECISION_EVENT_UNAVAILABLE" };
  }
}

export async function runAdvisoryHostBridge(argv = process.argv.slice(2), dependencies = {}) {
  const args = parseArgs(argv);
  const inputPath = resolve(args.input);
  const rawInput = await readFile(inputPath, "utf8");
  // Consume raw content before an adapter can run so ordinary failures,
  // timeouts and host-protocol errors cannot strand the question on disk.
  await unlink(inputPath);
  const input = JSON.parse(rawInput);
  const consultationRecordPath = resolve(`${args.receipt}.consultation-v2.json`);
  if (input.priorConsultation === undefined) {
    try {
      input.priorConsultation = JSON.parse(await readFile(consultationRecordPath, "utf8"));
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
  }
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const iterator = lines[Symbol.asyncIterator]();
  try {
    const configuredRepositoryRoot = dependencies.repoRoot ?? process.cwd();
    let repositoryRoot = configuredRepositoryRoot;
    try { repositoryRoot = realpathSync(configuredRepositoryRoot); } catch { /* shared preflight returns RDP-ROOT */ }
    validateDesignReceiptTarget(input, repositoryRoot);
    let claudeFallbackSelection = null;
    if (input.runner === "claude") {
      const incomingDemand = validateAdvisoryDemand(input?.demand, {
        runner: input?.runner,
        profile: input?.profile,
        question: input?.question,
        dispatch: input?.dispatch,
      });
      if (incomingDemand.ok) {
        claudeFallbackSelection = resolvedClaudeAdvisoryFallbackSelection(
          repositoryRoot,
          dependencies.selectModelRoleForTaskFn ?? selectModelRoleForTask,
          dependencies.modelRoleEnvironment ?? process.env,
        );
        // Reconstruct the demand at the trusted host boundary. A caller-supplied
        // v3 route binding is never authority: only the current private-store
        // read can produce it, and missing optional selection rebuilds ordinary
        // V2 demand so the registered V3 route remains usable.
        const reboundDemand = createAdvisoryDemand({
          runner: input.runner,
          profile: input.profile,
          reason: input.demand.reason,
          question: input.question,
          evidenceSha256: input.demand.evidenceSha256,
          dispatch: input.dispatch,
          ...(claudeFallbackSelection === null ? {} : { sessionRoleSelection: claudeFallbackSelection }),
        });
        if (reboundDemand.ok) input.demand = reboundDemand.demand;
        else claudeFallbackSelection = null;
      }
    }
    if (input.runner === "codex") {
      // Admission precedes any prompt-bearing dispatch packet. The CLI has no
      // trusted ordinary-consult host callback today; a JSON reply on stdin
      // is deliberately insufficient to claim a child or model observation.
      const demand = validateAdvisoryDemand(input?.demand, {
        runner: input?.runner, profile: input?.profile,
        question: input?.question, dispatch: input?.dispatch,
      });
      if (!demand.ok) {
        emit({ schema: "pipeline.advisory-host.v1", type: "advisory.completed",
          ok: false, code: demand.code, answer: null, receiptPath: null,
          attempts: [], attemptTrailPath: null, routeSelectionPath: null,
          modelCalls: 0, launcherCalls: 0 });
        return 2;
      }
      const disposition = advisoryConsultationDisposition(input.demand, input.priorConsultation);
      if (!disposition.ok) {
        emit({ schema: "pipeline.advisory-host.v1", type: "advisory.completed",
          ok: false, code: disposition.code, answer: null, receiptPath: null,
          attempts: [], attemptTrailPath: null, routeSelectionPath: null,
          modelCalls: 0, launcherCalls: 0 });
        return 2;
      }
      if (disposition.disposition === "reuse-no-repeat") {
        emit({ schema: "pipeline.advisory-host.v1", type: "advisory.completed",
          ok: true, code: "advisory_reused_no_repeat", answer: null, receiptPath: null,
          attempts: [], attemptTrailPath: null, routeSelectionPath: null,
          consultationRecord: input.priorConsultation, consultationRecordPath,
          modelCalls: 0, launcherCalls: 0 });
        return 0;
      }
      const evidence = validateAdvisoryEvidenceBundleForRepository(repositoryRoot,
        input.evidenceBundle, input.demand.evidenceSha256);
      if (!evidence.ok || !equal(input.references,
        input.evidenceBundle?.references?.map(({ path }) => path))) {
        emit({ schema: "pipeline.advisory-host.v1", type: "advisory.completed",
          ok: false, code: "advisory_evidence_binding_mismatch", answer: null,
          receiptPath: null, attempts: [], attemptTrailPath: null,
          routeSelectionPath: null, modelCalls: 0, launcherCalls: 0 });
        return 2;
      }
      let repositoryConsent;
      try { repositoryConsent = (dependencies.readRepositoryConsent ?? readPhysicalRepositoryConsent)(repositoryRoot); }
      catch { repositoryConsent = "missing"; }
      let code = repositoryConsent === "declined" ? "advisor-repository-export-declined"
        : repositoryConsent !== "approved" ? "ordinary-consult-host-route-unavailable" : null;
      if (code === null) {
        const admission = typeof dependencies.admitOrdinaryConsult === "function"
          ? await dependencies.admitOrdinaryConsult({ repoRoot: repositoryRoot,
            dispatch: structuredClone(input.dispatch), profile: input.profile,
            questionSha256: sha256(input.question), evidenceSha256: input.demand.evidenceSha256 })
          : null;
        if (admission?.status === "admitted" && typeof dependencies.executeAdmittedConsult === "function") return await finishAdmittedOrdinaryConsult({ input, args, repositoryRoot, dependencies, consultationRecordPath, host: { resolveRoute: () => resolvedAdvisoryRoute(input, repositoryRoot, dependencies.resolveAdvisoryRoute ?? resolveV3DutyRoute, dependencies.selectModelRoleForTaskFn ?? selectModelRoleForTask, dependencies.modelRoleEnvironment ?? process.env), receiptFor, writeJsonAtomic, emit, resolvePath: resolve, recordAdvisoryDecisionEvent } });
        code = admission?.status === "denied" ? "advisor-host-export-denied"
          : admission?.status === "unavailable" ? "ordinary-consult-host-route-unavailable"
            : "ordinary-consult-host-callback-unavailable";
      }
      const registered = loadRunnerProfilesV3Registry().duties.advisory.codex;
      const denied = code === "advisor-repository-export-declined" || code === "advisor-host-export-denied";
      const receipt = receiptFor(input, { model: registered.selector.value, effort: registered.effort }, {
        status: denied ? "permission-denied" : "unavailable",
        fallbackReason: denied ? "consult-permission-denied" : "consult-unavailable",
      });
      const receiptBytes = jsonBytes(receipt);
      const persisted = writeJsonAtomic(args.receipt, receipt);
      const selection = createAdvisoryRouteSelection({ receipt, receiptBytes,
        code, evidenceSha256: input?.demand?.evidenceSha256 ?? null });
      const routeSelectionPath = resolve(`${args.receipt}.route-v1.json`);
      writeJsonAtomic(routeSelectionPath, selection);
      const record = createAdvisoryConsultationRecord({ demand: input.demand,
        receipt, outcome: receipt.observed.status, completedAtMs: Date.now() });
      if (!record.ok) throw new Error(record.code);
      writeJsonAtomic(consultationRecordPath, record.record);
      emit({ schema: "pipeline.advisory-host.v1", type: "advisory.completed",
        ok: false, code, repair: ORDINARY_CONSULT_REPAIRS[code], answer: null, receiptPath: resolve(args.receipt),
        directoryDurability: persisted?.directoryDurability ?? null,
        attempts: [], attemptTrailPath: null, routeSelectionPath,
        consultationRecord: record.record, consultationRecordPath,
        sandboxBinding: null, agentDecisionEvent: null,
        modelCalls: 0, launcherCalls: 0 });
      return 2;
    }
    const preparation = advisoryDispatchPreparation(
      input,
      args,
      repositoryRoot,
      dependencies.preflightRoleDispatch ?? preflightRoleDispatch,
    );
    if (preparation !== null) {
      emit({ schema: "pipeline.advisory-host.v1", type: "dispatch.prepare", preparation });
      if (preparation.status !== "prepared") {
        emit({
          schema: "pipeline.advisory-host.v1",
          type: "advisory.completed",
          ok: false,
          code: "role_dispatch_preflight_rejected",
          answer: null,
          receiptPath: null,
          directoryDurability: null,
          attempts: [],
          consultationRecord: null,
          consultationRecordPath: null,
          sandboxBinding: null,
          agentDecisionEvent: null,
        });
        return 2;
      }
    }
    let result;
    let execution = null;
    let agentDecisionEvent = null;
    const advisorExport = input?.advisorExport;
    if (input.runner === "codex") {
      const invokeCodex = dependencies.runCodexAdvisoryWithHostFallback ?? runCodexAdvisoryWithHostFallback;
      const outcome = await invokeCodex(input, null, {
        repoRoot: repositoryRoot,
        ...(dependencies.hostObservation === undefined ? {} : { hostObservation: dependencies.hostObservation }),
      });
      result = outcome.advisoryResult;
      execution = outcome.execution;
      var sandboxBinding = outcome.sandboxBinding;
    } else {
      const adapter = dependencies.makeHostAdapter?.(iterator, args.timeoutMs) ?? makeHostAdapter(iterator, args.timeoutMs);
      result = await coordinateAdvisory(input, {
        invokeNative: adapter,
        invokeConsult: adapter,
        claudeFallbackSelection,
        advisorExport,
        makeReceiptId: () => receiptIdFor(input),
      });
      // A-AC-05: only a coordinateAdvisory outcome that actually observed an
      // identity is translatable (buildAdvisoryDecisionEvent's own
      // ADE-RECEIPT-UNANSWERED refusal); every other outcome (disabled,
      // reuse-no-repeat, exhausted route) leaves agentDecisionEvent at its
      // honest default of null rather than reporting a gap for a decision
      // that was never actually made.
      if (result.ok === true && result.receipt?.observed?.status === "answered") {
        agentDecisionEvent = await recordAdvisoryDecisionEvent(result.receipt, { repoRoot: repositoryRoot });
      }
    }
    let reported = result;
    let receiptPath = null;
    let directoryDurability = null;
    if (execution?.schema === "pipeline.host-advisor-status.v1") {
      const persisted = writeJsonAtomic(args.receipt, execution);
      receiptPath = resolve(args.receipt);
      directoryDurability = persisted?.directoryDurability ?? null;
    } else if (result.receipt) {
      try {
        const persisted = writeJsonAtomic(args.receipt, result.receipt);
        receiptPath = resolve(args.receipt);
        directoryDurability = persisted?.directoryDurability ?? null;
      } catch (error) {
        if (!(error instanceof AdvisoryReceiptAssuranceError)) throw error;
        reported = {
          ...result,
          ok: false,
          code: `advisory_receipt_${error.status}`,
          answer: null,
          receipt: null,
          consultationRecord: null,
        };
      }
    }
    let persistedConsultationRecordPath = null;
    let attemptTrailPath = null;
    if (input.designAdvisoryBinding && reported.receipt && receiptPath) {
      const trail = createAdvisoryAttemptTrail({
        receipt: reported.receipt,
        receiptBytes: jsonBytes(reported.receipt),
        attempts: reported.attempts,
      });
      const checked = validateAdvisoryAttemptTrail({ trail, receipt: reported.receipt,
        receiptBytes: jsonBytes(reported.receipt),
        requireNativeThenConsult: input.runner === "claude" && reported.receipt.adapter === "consult"
          && reported.receipt.fallback.reason.startsWith("native-") });
      if (!checked.ok) throw Object.assign(new Error("Advisor attempt trail does not bind its host result"), { code: checked.code });
      attemptTrailPath = resolve(`${args.receipt}.attempts-v1.json`);
      if (existsSync(attemptTrailPath)) throw Object.assign(new Error("Advisor attempt trail already exists"), { code: "advisor-attempt-trail-exists" });
      writeJsonAtomic(attemptTrailPath, trail);
    }
    if (reported.consultationRecord && reported.code !== "advisory_reused_no_repeat") {
      writeJsonAtomic(consultationRecordPath, reported.consultationRecord);
      persistedConsultationRecordPath = consultationRecordPath;
    } else if (reported.consultationRecord) {
      persistedConsultationRecordPath = consultationRecordPath;
    }
    emit({
      schema: "pipeline.advisory-host.v1",
      type: "advisory.completed",
      ok: reported.ok,
      code: reported.code,
      answer: execution?.schema === "pipeline.host-advisor-status.v1" ? null : reported.answer,
      receiptPath,
      directoryDurability,
      attempts: reported.attempts,
      consultationRecord: reported.consultationRecord ?? null,
      consultationRecordPath: persistedConsultationRecordPath,
      attemptTrailPath,
      sandboxBinding: sandboxBinding ?? null,
      agentDecisionEvent,
    });
    return reported.ok ? 0 : 2;
  } finally {
    lines.close();
  }
}

if (isDirectInvocation(import.meta.url)) {
  runAdvisoryHostBridge().then(
    (code) => { process.exitCode = code; },
    (error) => {
      process.stderr.write(`${error.message}\n`);
      process.exitCode = error.message === USAGE ? 64 : 70;
    },
  );
}
