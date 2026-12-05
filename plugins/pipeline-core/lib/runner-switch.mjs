// SPDX-License-Identifier: SUL-1.0
/**
 * C34-RSW (ADR-0115): sanctioned mid-flight runner handover inspection and PO-approved open Critic packet rebind.
 *
 * Classifies repository and private control-plane artifacts across `claude`, `codex`, and `antigravity` into:
 * - `carries-over`: git-committed feature state, plan/design approvals, consumed Critic receipts, lineage, and Verify runs;
 * - `rebind-with-po-approval`: open claimed session Critic packets (including split packets with settled child Source returns);
 * - `restart-on-target-runner`: runner-local session locks and unfinished in-flight subagent dispatches without a committed commit.
 *
 * `applyRunnerSwitchPacketRebind` requires a valid PO detached Ed25519 proof (in signature mode) or explicit chat attribution (in chat
 * mode), records the approval in the private critical-approvals store, and atomically updates the open packet's route, session binding,
 * claim, state, reservation digests, session admission, and settled child Source return bindings without rewriting any child verdict.
 */
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  RUNNER_SWITCH_REBIND_KIND,
  RUNNER_SWITCH_REBIND_REQUEST_SCHEMA,
  createRunnerSwitchRebindRequest,
  describeRunnerSwitchRebindRequest,
  runnerSwitchRebindSignFields,
  signaturePurposeForRepo,
} from "./po-human-approval-core.mjs";
import { readHumanApprovalMode, verifyAgainstTrustAnchors } from "./critical-human-proof-policy-read.mjs";
import { localOperatorAnchorFor, trustAnchorsFor } from "./critical-action-authorization-read.mjs";
import { readPrivateApprovals, resolveCriticalApprovalCommonDir, writeCriticalApproval } from "./critical-action-authorization.mjs";
import { PACKET_ID, RECORD_SCHEMA, SESSION_ADMISSION_SCHEMA, SESSION_PACKET_BINDING_SCHEMA, SESSION_REVIEW_TTL_SECONDS, STATE_SCHEMA, bindingsFor, canonicalJson, currentState, packetContext, recordBody, sha256 } from "./critic-packet-preflight-read.mjs";
import { CRITIC_SOURCE_RETURN_FILE, CRITIC_SPLIT_SOURCE_RETURN_SCHEMA, readAdmittedSplit, readCriticSourceReturn, readCriticSplitSourceReturns, settleSplitReturns } from "./critic-source-return.mjs";
import { supersedeEarlierAttempts } from "./critic-split.mjs";
import { resolveV3DutyRoute } from "./critic-route-v3.mjs";
import { sha256Canonical } from "./review-economy.mjs";

export { RUNNER_SWITCH_REBIND_KIND, RUNNER_SWITCH_REBIND_REQUEST_SCHEMA, createRunnerSwitchRebindRequest, describeRunnerSwitchRebindRequest };
export const RUNNER_SWITCH_INSPECTION_SCHEMA = "pipeline.runner-switch-inspection.v1";
export const RUNNER_SWITCH_PREPARE_SCHEMA = "pipeline.runner-switch-rebind-prepared.v1";
export const RUNNER_SWITCH_APPLY_SCHEMA = "pipeline.runner-switch-rebind-applied.v1";

const RUNNERS = new Set(["claude", "codex", "antigravity"]);
const ROUTE_KEYS = ["routeId", "runner", "adapter", "provider", "modelTier", "effortTier"];
const DEFAULT_ADAPTER = Object.freeze({ claude: "claude-subagent", codex: "codex-spawn-agent", antigravity: "antigravity-invoke-subagent" });
const DEFAULT_PROVIDER = Object.freeze({ claude: "anthropic", codex: "openai", antigravity: "google" });
const CHAT_ATTRIBUTION_UNATTESTED = "chat-attributed-unattested";
const SESSION_ASSURANCE = "functional-equivalent-read-only; OS isolation not asserted";

export class RunnerSwitchError extends Error {
  constructor(code, message) { super(`${code}: ${message}`); this.name = "RunnerSwitchError"; this.code = code; }
}
const fail = (code, message) => { throw new RunnerSwitchError(code, message); };
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const exactKeys = (v, keys) => isObject(v) && Object.keys(v).length === keys.length && keys.every((k) => Object.hasOwn(v, k));

function gitCommonDirOf(root) {
  const res = spawnSync("git", ["-C", root, "rev-parse", "--git-common-dir"], { encoding: "utf8", shell: false, timeout: 5000 });
  if (res.status !== 0) fail("RSW-GIT", "repository git common directory is unavailable");
  return realpathSync(resolve(root, res.stdout.trim()));
}

function readProjectState(root) {
  for (const rel of [join("project", "pipeline-state.json"), join(".agent-pipeline", "pipeline-state.json"), join(".claude", "pipeline-state.json")]) {
    try {
      const p = join(root, rel);
      if (existsSync(p)) return { path: rel.replace(/\\/gu, "/"), state: JSON.parse(readFileSync(p, "utf8")) };
    } catch { /* try next */ }
  }
  return { path: null, state: {} };
}

function defaultTargetRoute(root, toRunner, trigger = "T1", explicitRoute = null) {
  if (!RUNNERS.has(toRunner)) fail("RSW-RUNNER", `unsupported target runner ${JSON.stringify(toRunner)}; expected claude, codex or antigravity`);
  if (explicitRoute !== null) {
    if (!exactKeys(explicitRoute, ROUTE_KEYS) || explicitRoute.runner !== toRunner) fail("RSW-ROUTE", "explicit target route must hold exact route keys for the target runner");
    return { ...explicitRoute };
  }
  const dutyId = trigger === "T1" || trigger === "T2" ? "critic_high_risk" : "critic_normal";
  let modelTier = toRunner === "antigravity" ? "gemini-4-carbon-high" : toRunner === "codex" ? "gpt-6-sol" : "opus";
  let effortTier = toRunner === "antigravity" ? "high" : "max";
  try {
    const resolved = resolveV3DutyRoute({ rootDir: root, dutyId, runner: toRunner });
    modelTier = resolved.model;
    effortTier = resolved.effort;
  } catch { /* fall back to canonical runner defaults when repository has no committed pipeline.user.yaml */ }
  return {
    routeId: `${toRunner}-${dutyId.replace(/^critic_/u, "critic-")}`,
    runner: toRunner,
    adapter: DEFAULT_ADAPTER[toRunner],
    provider: DEFAULT_PROVIDER[toRunner],
    modelTier,
    effortTier,
  };
}

function writeAtomicPrivate(path, value) {
  const tmp = `${path}.rsw-${process.pid}-${Date.now()}`;
  writeFileSync(tmp, canonicalJson(value), { mode: 0o600 });
  if (process.platform !== "win32") chmodSync(tmp, 0o600);
  renameSync(tmp, path);
}

function inspectOpenCriticPackets(controlRoot, toRunner) {
  if (!existsSync(controlRoot)) return [];
  const out = [];
  for (const packetId of readdirSync(controlRoot).filter((name) => PACKET_ID.test(name)).sort()) {
    try {
      const { packetDir, packet } = packetContext(controlRoot, packetId, { allowLegacyPreAssurance: true });
      const state = currentState(packetDir, packet);
      if (state.phase !== "claimed" || state.revision !== 2 || packet.request?.sessionBinding === undefined) continue;
      const admission = JSON.parse(readFileSync(join(packetDir, "session-admission.json"), "utf8"));
      const split = admission.splitSha256 === undefined ? null : readAdmittedSplit(packetDir, admission.splitSha256);
      const fromRunner = packet.route?.runner ?? "unknown";
      let settledEntries = [];
      let missingEntries = [];
      if (split !== null && split !== undefined) {
        const rawReturns = readCriticSplitSourceReturns({ controlRoot, packetId });
        const settled = supersedeEarlierAttempts(settleSplitReturns(rawReturns, split)).items; // C75 P R-1: a declared retry replaces its earlier attempt, the same order as the merge
        settledEntries = settled.map((r) => ({ entryId: r.entryId, verdictSha256: r.verdictSha256 })).sort((a, b) => a.entryId.localeCompare(b.entryId));
        const have = new Set(settledEntries.map((e) => e.entryId));
        missingEntries = split.entries.filter((e) => !have.has(e.id)).map((e) => e.id);
      } else {
        const single = readCriticSourceReturn({ controlRoot, packetId });
        if (single !== null) settledEntries = [{ entryId: "single", verdictSha256: single.verdictSha256 }];
        else missingEntries = ["single"];
      }
      out.push({
        packetId,
        packetDigest: sha256(canonicalJson(packet)),
        fromRunner,
        toRunner,
        candidate: { commit: packet.candidate.commit, tree: packet.candidate.tree },
        trigger: packet.request.trigger ?? "T1",
        split: split !== null && split !== undefined,
        settledEntries,
        missingEntries,
        disposition: fromRunner === toRunner ? "carries-over" : "rebind-with-po-approval",
      });
    } catch { /* skip unreadable packet */ }
  }
  return out;
}

export function inspectRunnerSwitch({ rootDir, toRunner }) {
  const root = realpathSync(resolve(rootDir));
  if (!RUNNERS.has(toRunner)) fail("RSW-RUNNER", `unsupported target runner ${JSON.stringify(toRunner)}`);
  const commonDir = gitCommonDirOf(root);
  const { path: statePath, state } = readProjectState(root);
  const controlRoot = join(commonDir, "agent-pipeline", "critic-packets");
  const openPackets = inspectOpenCriticPackets(controlRoot, toRunner);
  const carriesOver = [];
  if (statePath !== null) carriesOver.push({ kind: "pipeline-state", path: statePath, activeFeature: state?.activeFeature?.id ?? null, planApproved: state?.planApproved === true });
  if (existsSync(join(root, "pipeline.user.yaml"))) carriesOver.push({ kind: "routing-authority", path: "pipeline.user.yaml" });
  return Object.freeze({
    schema: RUNNER_SWITCH_INSPECTION_SCHEMA,
    toRunner,
    carriesOver,
    rebindWithPoApproval: openPackets.filter((p) => p.disposition === "rebind-with-po-approval"),
    alreadyOnTargetRunner: openPackets.filter((p) => p.disposition === "carries-over"),
    restartOnTargetRunner: [
      { kind: "session-bootstrap", action: "Start a fresh session in the target runner and invoke pipeline-core:pipeline-start." },
      { kind: "in-flight-uncommitted-subagents", action: "Any uncommitted Goldfish or Critic subagent still running in the prior runner cannot migrate live; dispatch missing slices or missing Critic entries on the target runner." },
    ],
  });
}

export function prepareRunnerSwitchPacketRebind({ rootDir, packetId, toRunner, targetSessionId, reason, expiresAt = null, explicitRoute = null, now = new Date() }) {
  const root = realpathSync(resolve(rootDir));
  if (!PACKET_ID.test(packetId ?? "")) fail("RSW-PACKET", "packetId must be a 32-hex Critic packet id");
  const commonDir = gitCommonDirOf(root);
  const controlRoot = join(commonDir, "agent-pipeline", "critic-packets");
  const { packetDir, packet } = packetContext(controlRoot, packetId, { allowLegacyPreAssurance: true });
  const state = currentState(packetDir, packet);
  if (state.phase !== "claimed" || state.revision !== 2 || packet.request?.sessionBinding === undefined) {
    fail("RSW-PACKET-PHASE", `packet ${packetId} is in phase ${state.phase} (revision ${state.revision}); only an open claimed session packet can be rebound`);
  }
  const fromRunner = packet.route?.runner;
  if (!RUNNERS.has(fromRunner)) fail("RSW-PACKET-RUNNER", "packet carries no known source runner");
  if (fromRunner === toRunner) fail("RSW-SAME-RUNNER", `packet ${packetId} is already bound to runner ${toRunner}`);
  const toRoute = defaultTargetRoute(root, toRunner, packet.request.trigger ?? "T1", explicitRoute);
  const admission = JSON.parse(readFileSync(join(packetDir, "session-admission.json"), "utf8"));
  const split = admission.splitSha256 === undefined ? null : readAdmittedSplit(packetDir, admission.splitSha256);
  const settledEntries = split !== null && split !== undefined
    ? supersedeEarlierAttempts(settleSplitReturns(readCriticSplitSourceReturns({ controlRoot, packetId }), split)).items.map((r) => ({ entryId: r.entryId, verdictSha256: r.verdictSha256 }))
    : (() => { const s = readCriticSourceReturn({ controlRoot, packetId }); return s === null ? [] : [{ entryId: "single", verdictSha256: s.verdictSha256 }]; })();
  const { state: projectState } = readProjectState(root);
  const featureId = projectState?.activeFeature?.id ?? "unscoped-review";
  const expiry = expiresAt ?? new Date(now.getTime() + 3 * 60 * 60 * 1000).toISOString();
  const built = createRunnerSwitchRebindRequest({
    featureId,
    packetId,
    priorPacketDigest: sha256(canonicalJson(packet)),
    candidate: { commit: packet.candidate.commit, tree: packet.candidate.tree },
    fromRunner,
    toRoute,
    targetSessionId,
    settledEntries,
    reason,
    expiresAt: expiry,
  });
  if (!built.ok) fail(built.code, built.message);
  const requestPath = `scratch/runner-switch-rebind-request-${built.request.intentSha256.slice(0, 16)}.json`;
  const absRequest = join(root, ...requestPath.split("/"));
  mkdirSync(dirname(absRequest), { recursive: true });
  writeFileSync(absRequest, `${JSON.stringify(built.request, null, 2)}\n`, { mode: 0o600 });
  const mode = readHumanApprovalMode(root, { legacyKind: "push" }).mode;
  const signaturePurpose = signaturePurposeForRepo(root, RUNNER_SWITCH_REBIND_KIND);
  const signFields = mode === "chat" ? null : runnerSwitchRebindSignFields({ root, requestPath });
  return Object.freeze({
    schema: RUNNER_SWITCH_PREPARE_SCHEMA,
    status: "request-written",
    mode,
    packetId,
    fromRunner,
    toRunner,
    requestPath,
    intentSha256: built.request.intentSha256,
    settledEntryCount: built.request.settledEntries.length,
    ...(signFields === null ? {} : { ...signFields, signaturePurpose }),
  });
}



function resealBatchReservationsForPacket(controlRoot, packetId, newPacketDigest, newClaimSha256) {
  const batchesRoot = join(controlRoot, "generic-batches");
  let updatedGenericSourceSha256 = null;
  if (!existsSync(batchesRoot)) return updatedGenericSourceSha256;
  for (const batchId of readdirSync(batchesRoot)) {
    const batchDir = join(batchesRoot, batchId);
    const regPath = join(batchDir, "registration.json");
    if (!existsSync(regPath)) continue;
    let registration;
    try { registration = JSON.parse(readFileSync(regPath, "utf8")); } catch { continue; }
    for (const file of readdirSync(batchDir).filter((f) => f.endsWith("-admission.json") && !f.startsWith("released-"))) {
      const p = join(batchDir, file);
      const r = JSON.parse(readFileSync(p, "utf8"));
      if (r.packetId === packetId) {
        r.packetDigest = newPacketDigest;
        r.claimSha256 = newClaimSha256;
        writeAtomicPrivate(p, r);
      }
    }
    const membersDir = join(batchDir, "members");
    if (!existsSync(membersDir)) continue;
    for (const memberSha of readdirSync(membersDir)) {
      const mDir = join(membersDir, memberSha);
      const mJsonPath = join(mDir, "member.json");
      let memberVal = null;
      if (existsSync(mJsonPath)) { try { memberVal = JSON.parse(readFileSync(mJsonPath, "utf8")); } catch { memberVal = null; } }
      else { try { memberVal = JSON.parse(readFileSync(join(batchDir, "members", `${memberSha}.json`), "utf8")); } catch { memberVal = null; } }
      if (!existsSync(mDir) || memberVal === null) continue;
    }
    for (const entry of readdirSync(membersDir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith(".json")) {
        const memberSha = entry.name.slice(0, -5);
        const memberVal = JSON.parse(readFileSync(join(membersDir, entry.name), "utf8"));
        for (const file of readdirSync(batchDir).filter((f) => f.endsWith("-admission.json") && !f.startsWith("released-"))) {
          const p = join(batchDir, file);
          const r = JSON.parse(readFileSync(p, "utf8"));
          if (r.packetId === packetId && r.memberSha256 === memberSha) {
            const full = r.mode === "delta" ? JSON.parse(readFileSync(join(batchDir, "full-admission.json"), "utf8")) : null;
            r.packetDigest = newPacketDigest;
            r.claimSha256 = newClaimSha256;
            r.sourceSha256 = sha256Canonical({ registration: (() => { const { registrationSha256: _s, ...rest } = registration; return registration; })(), member: memberVal, full, parent: r.parent ?? null, packetDigest: newPacketDigest });
            writeAtomicPrivate(p, r);
            updatedGenericSourceSha256 = r.sourceSha256;
          }
        }
      } else if (entry.isDirectory()) {
        const mDir = join(membersDir, entry.name);
        const mFile = join(mDir, "member.json");
        if (!existsSync(mFile)) continue;
        const memberVal = JSON.parse(readFileSync(mFile, "utf8"));
        for (const file of readdirSync(mDir).filter((f) => f.endsWith("-admission.json") && !f.startsWith("released-"))) {
          const p = join(mDir, file);
          const r = JSON.parse(readFileSync(p, "utf8"));
          if (r.packetId === packetId) {
            const full = r.mode === "delta" ? JSON.parse(readFileSync(join(mDir, "full-admission.json"), "utf8")) : null;
            r.packetDigest = newPacketDigest;
            r.claimSha256 = newClaimSha256;
            r.sourceSha256 = sha256Canonical({ registration, member: memberVal, full, parent: r.parent ?? null, packetDigest: newPacketDigest });
            writeAtomicPrivate(p, r);
            updatedGenericSourceSha256 = r.sourceSha256;
          }
        }
      }
    }
  }
  return updatedGenericSourceSha256;
}

export function applyRunnerSwitchPacketRebind({ rootDir, requestPath, proofPath = null, by = null, now = new Date(), readApprovalModeFn = readHumanApprovalMode }) {
  const root = realpathSync(resolve(rootDir));
  const absReq = resolve(root, requestPath);
  if (!existsSync(absReq)) fail("RSW-REQUEST-MISSING", `rebind request ${requestPath} does not exist`);
  const rawReq = JSON.parse(readFileSync(absReq, "utf8"));
  const described = describeRunnerSwitchRebindRequest(rawReq, rawReq?.intentSha256);
  if (described === null) fail("RSW-REQUEST-INVALID", "rebind request does not validate or re-derive to its intent digest");
  if (!(now instanceof Date) || !(now.getTime() < Date.parse(rawReq.expiresAt))) fail("RSW-EXPIRED", "rebind request has expired; prepare a fresh request");

  const mode = readApprovalModeFn(root, { legacyKind: "push" }).mode;
  let approvalRecord;
  if (mode === "chat") {
    const actor = typeof by === "string" && by.trim() !== "" ? by.trim() : null;
    approvalRecord = { kind: RUNNER_SWITCH_REBIND_KIND, mode: CHAT_ATTRIBUTION_UNATTESTED, forCommit: rawReq.candidate.commit, packetId: rawReq.packetId, intentSha256: rawReq.intentSha256, approvedAt: now.toISOString(), expiresAt: rawReq.expiresAt, request: rawReq, ...(actor === null ? {} : { approvedBy: actor }) };
  } else {
    const derivedProof = proofPath === null ? absReq.replace(/-request-([a-f0-9]{16}\.json)$/u, "-proof-$1") : resolve(root, proofPath);
    if (!existsSync(derivedProof)) fail("RSW-PROOF-REQUIRED", "signature mode requires the PO's detached proof from po-human-approval.mjs sign-intent --request");
    const proof = JSON.parse(readFileSync(derivedProof, "utf8"));
    const trust = trustAnchorsFor(root, "RSW-PROOF");
    if (!trust.ok) fail(trust.code ?? "RSW-PROOF-POLICY", "critical-human-proof policy is invalid");
    const localAnchor = localOperatorAnchorFor(trust, {});
    if (trust.pinOnSuccess && localAnchor === null) fail("RSW-PROOF-UNTRUSTED", "no committed trust anchor or local operator key is configured");
    const verified = verifyAgainstTrustAnchors({ intent: rawReq.approvalIntent, anchors: trust.anchors, proof });
    if (verified.verified !== true) fail(verified.code === "PO-APPROVAL-TRUST-MISMATCH" ? "RSW-PROOF-UNTRUSTED" : "RSW-PROOF-INVALID", "the PO proof does not verify over this exact runner-switch rebind request");
    if (trust.pinOnSuccess && verified.signer?.publicKeySha256 !== localAnchor.publicKeySha256) fail("RSW-PROOF-UNTRUSTED", "the signer does not match this machine's operator key");
    approvalRecord = { kind: RUNNER_SWITCH_REBIND_KIND, mode: "signature", forCommit: rawReq.candidate.commit, packetId: rawReq.packetId, intentSha256: rawReq.intentSha256, approvedAt: now.toISOString(), expiresAt: rawReq.expiresAt, criticalProof: { proofSha256: verified.proofSha256, keyReference: proof.keyReference }, request: rawReq };
  }

  const commonDir = gitCommonDirOf(root);
  const controlRoot = join(commonDir, "agent-pipeline", "critic-packets");
  const { packetDir, packet } = packetContext(controlRoot, rawReq.packetId, { allowLegacyPreAssurance: true });
  const state = currentState(packetDir, packet);
  if (state.phase !== "claimed" || state.revision !== 2) fail("RSW-PACKET-PHASE", "packet is no longer an open claimed packet");
  if (sha256(canonicalJson(packet)) !== rawReq.priorPacketDigest) fail("RSW-PACKET-DRIFT", "packet changed after prepare-rebind; prepare and sign a fresh rebind request");

  const storedApproval = writeCriticalApproval({ gitCommonDir: resolveCriticalApprovalCommonDir(root), kind: RUNNER_SWITCH_REBIND_KIND, approval: approvalRecord });
  if (!storedApproval.ok) fail(storedApproval.code ?? "RSW-APPROVAL-STORE", "failed to record runner-switch approval (or proof was replayed)");

  const preflightSha256 = packet.request.sessionBinding.preflightSha256;
  const nextBinding = {
    schema: SESSION_PACKET_BINDING_SCHEMA,
    sessionId: rawReq.targetSessionId,
    preflightSha256,
    assurance: SESSION_ASSURANCE,
    freshContext: true,
    historyInherited: false,
    mayDelegate: false,
  };
  const nextPacket = {
    ...packet,
    route: { ...rawReq.toRoute, assurance: SESSION_ASSURANCE, projectionDigest: preflightSha256 },
    request: { ...packet.request, sessionBinding: nextBinding },
  };
  nextPacket.bindings = bindingsFor(nextPacket);
  const newPacketDigest = sha256(canonicalJson(nextPacket));

  const claimTs = now.toISOString();
  const preparedState = recordBody(nextPacket, 1, null, "prepared", { code: "CPP-PREPARED" }, nextPacket.createdAt);
  const oldClaim = JSON.parse(readFileSync(join(packetDir, "claim.json"), "utf8"));
  const nextClaimBody = { ...oldClaim.body, adapter: rawReq.toRoute.adapter };
  const nextClaim = {
    schema: RECORD_SCHEMA,
    packetId: rawReq.packetId,
    packetDigest: newPacketDigest,
    revision: 2,
    priorStateDigest: sha256(canonicalJson(preparedState)),
    timestamp: claimTs,
    phase: "claimed",
    body: nextClaimBody,
  };
  const nextState = recordBody(nextPacket, 2, nextClaim.priorStateDigest, "claimed", nextClaimBody, claimTs);
  const newClaimSha256 = sha256(canonicalJson(nextClaim));
  const updatedGenericSource = resealBatchReservationsForPacket(controlRoot, rawReq.packetId, newPacketDigest, newClaimSha256);

  const oldAdmission = JSON.parse(readFileSync(join(packetDir, "session-admission.json"), "utf8"));
  const nextAdmission = {
    schema: SESSION_ADMISSION_SCHEMA,
    packetId: rawReq.packetId,
    packetDigest: newPacketDigest,
    claimSha256: newClaimSha256,
    sessionId: rawReq.targetSessionId,
    preflightSha256,
    courseSourceSha256: updatedGenericSource ?? oldAdmission.courseSourceSha256,
    courseDecisionSha256: oldAdmission.courseDecisionSha256,
    ...(oldAdmission.splitSha256 === undefined ? {} : { splitSha256: oldAdmission.splitSha256 }),
    createdAt: claimTs,
  };

  writeAtomicPrivate(join(packetDir, "packet.json"), nextPacket);
  writeAtomicPrivate(join(packetDir, "claim.json"), nextClaim);
  writeAtomicPrivate(join(packetDir, "state.json"), nextState);
  writeAtomicPrivate(join(packetDir, "session-admission.json"), nextAdmission);

  const expiresAtMs = Date.parse(claimTs) + SESSION_REVIEW_TTL_SECONDS * 1000;
  const claimant = { runner: rawReq.toRoute.runner, adapter: rawReq.toRoute.adapter };
  let reboundReturnCount = 0;
  if (oldAdmission.splitSha256 !== undefined) {
    const split = readAdmittedSplit(packetDir, oldAdmission.splitSha256);
    const existingFiles = readdirSync(packetDir).filter((f) => /^source-return-[a-f0-9]{64}\.json$/u.test(f));
    const rawRecords = existingFiles.map((f) => ({ file: f, record: JSON.parse(readFileSync(join(packetDir, f), "utf8")) }));
    // Settle only (C75 P R-1): the rebind keeps every record this loop does not drop, so the superseded attempt stays in the packet as evidence; the merge and the finalizer supersede it.
    const settled = settleSplitReturns(rawRecords.map((x) => x.record), split);
    const keepSha = new Set(settled.map((r) => r.verdictSha256));
    for (const { file, record } of rawRecords) {
      if (!keepSha.has(record.verdictSha256)) { rmSync(join(packetDir, file), { force: true }); continue; }
      const updated = {
        schema: CRITIC_SPLIT_SOURCE_RETURN_SCHEMA,
        issuer: "source",
        packetId: rawReq.packetId,
        packetDigest: newPacketDigest,
        claimant,
        sessionId: rawReq.targetSessionId,
        verdictSha256: record.verdictSha256,
        issuedAtMs: Math.min(record.issuedAtMs, now.getTime()),
        expiresAtMs,
        splitSha256: record.splitSha256,
        entryId: record.entryId,
        verdict: record.verdict,
        ...(record.childSha256 === undefined ? {} : { childSha256: record.childSha256 }),
      };
      writeAtomicPrivate(join(packetDir, file), updated);
      reboundReturnCount += 1;
    }
  } else if (existsSync(join(packetDir, CRITIC_SOURCE_RETURN_FILE))) {
    const single = JSON.parse(readFileSync(join(packetDir, CRITIC_SOURCE_RETURN_FILE), "utf8"));
    writeAtomicPrivate(join(packetDir, CRITIC_SOURCE_RETURN_FILE), {
      ...single,
      packetDigest: newPacketDigest,
      claimant,
      sessionId: rawReq.targetSessionId,
      issuedAtMs: Math.min(single.issuedAtMs, now.getTime()),
      expiresAtMs,
    });
    reboundReturnCount = 1;
  }

  let finalizeRequestUpdated = false;
  for (const reqRel of ["critic-admit-request.json", "session-critic-finalization-request.json"]) {
    const admitReqPath = join(root, "scratch", reqRel);
    if (!existsSync(admitReqPath)) continue;
    try {
      const admitReq = JSON.parse(readFileSync(admitReqPath, "utf8"));
      if (admitReq?.packetId === rawReq.packetId) {
        admitReq.route = { ...rawReq.toRoute };
        admitReq.sessionId = rawReq.targetSessionId;
        writeFileSync(admitReqPath, `${JSON.stringify(admitReq, null, 2)}\n`, "utf8");
        finalizeRequestUpdated = true;
      }
    } catch { /* best-effort scratch request sync */ }
  }

  return Object.freeze({
    schema: RUNNER_SWITCH_APPLY_SCHEMA,
    status: "rebound",
    mode,
    packetId: rawReq.packetId,
    fromRunner: rawReq.fromRunner,
    toRunner: rawReq.toRoute.runner,
    targetRoute: rawReq.toRoute,
    targetSessionId: rawReq.targetSessionId,
    packetDigest: newPacketDigest,
    reboundReturnCount,
    finalizeRequestUpdated,
    recordedApprovals: readPrivateApprovals(resolveCriticalApprovalCommonDir(root), RUNNER_SWITCH_REBIND_KIND).length,
  });
}
