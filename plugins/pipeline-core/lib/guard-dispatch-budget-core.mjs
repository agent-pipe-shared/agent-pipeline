// SPDX-License-Identifier: SUL-1.0
// Moved byte-identically out of hooks/guard-dispatch-budget.mjs (candidate 33, layering slice C33-L2DP1, plan B.4): the code that the
// authenticated launch-observation bridge needs (git common dir, parent dispatch tool-use id, caller identity, the owner registry and its
// snapshot reads). The hook imports from here and re-exports every name it exported before; lib code imports THIS file, never the hook.
// Only a leading `export ` was added where the hook's residue (createControlledDispatchBudgetLaunchOwner, the evaluator) uses a name.
import { constants, closeSync, existsSync, fstatSync, lstatSync, openSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { isAbsolute, join, parse, resolve, sep } from "node:path";
import { readAgentMaxTurns } from "./dispatch-budget-binding.mjs";
import { classifyDispatchBudgetCaller, decideDispatchBudgetCall, dispatchWorkingCap, effectiveDispatchWorkingCap, validateGrantRecord } from "./dispatch-budget-core.mjs";

/** `git rev-parse --path-format=absolute --git-common-dir`, or null if it cannot be resolved. */
export function resolveGitCommonDir(rootDir, dependencies = {}) {
  const execFileSyncFn = dependencies.execFileSyncFn ?? execFileSync;
  try {
    const out = execFileSyncFn("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
      cwd: rootDir,
      encoding: "utf8",
      // Discard the child's stderr. Without this it is INHERITED, and in a
      // PreToolUse hook stderr is the channel the guard speaks to the agent
      // on -- so a non-repository cwd would print `fatal: not a git
      // repository` to the agent on a branch where this function has already
      // decided to FAIL OPEN and allow the call. A guard that prints `fatal:`
      // while permitting is worse than one that says nothing: it reads as a
      // denial or a broken tool. The failure is still reported, through the
      // null return and the caller's own observation line.
      stdio: ["ignore", "pipe", "ignore"],
    });
    const trimmed = String(out).trim();
    return trimmed === "" ? null : trimmed;
  } catch {
    return null;
  }
}

/**
 * pipeline.dispatch-budget-discriminator-is-agent-id (2026-09-06, NVA-B-BUDGETGUARD-2):
 * THIS guard's own identity step -- deliberately NOT `subagentIdentity()` above, which stays
 * exported and UNCHANGED because guard-lifecycle-ready.mjs's GL-09 bootstrap-receipt gate
 * also imports and relies on it; that caller is out of this dispatch's scope and was not
 * touched or re-verified here. CORRECTION to this file's own "Identity chain" header block
 * above: measured 2026-09-06 against two live goldfish dispatches
 * (backlog/evidence/2026-09-06-dispatch-budget-guard-discriminator-measured.md), no real
 * PreToolUse payload -- subagent or orchestrator alike -- ever carries a
 * `.../subagents/agent-<id>.jsonl` transcript_path; every payload carries the PARENT
 * session's own transcript_path and session_id. `subagentIdentity()`'s discriminator was
 * therefore never true in practice, and this guard's counter never moved. The real
 * discriminator is the payload's key set: a subagent payload carries `agent_id` (and
 * `agent_type`) that an orchestrator payload does not. The orchestrator exemption stays
 * INSIDE this guard (the branch below), never folded into the matcher -- that separation is
 * what keeps the hook safe to widen.
 *
 * pipeline.dispatch-budget-partial-identity-is-visible (2026-09-07, NVA-B-BUDGETVIS-1, F1
 * backlog/evidence/2026-09-06-nva-b-guardfix-critic-round1.md): the discriminator above is a
 * two-way read (has a usable `agent_id` string, or does not) with no positive orchestrator-only
 * fact to check against -- per the same measurement, the orchestrator payload's ENTIRE
 * distinguishing fact is the clean absence of both `agent_id` and `agent_type`. A payload that
 * carries neither a usable `agent_id` nor that clean absence -- `agent_type` present with no
 * `agent_id` key at all, or an `agent_id` key present but blank or not a string -- is therefore
 * neither measured shape: it is partial or malformed dispatch-identity evidence, exactly the
 * class a host or runner variation could plausibly produce. Before this fix such a payload fell
 * straight into the orchestrator branch below, silently exempt and merged into that branch's
 * once-per-session marker with no way to tell it apart from a genuine orchestrator call
 * afterward. It now returns `kind: "unresolved"` instead, which routes through
 * `evaluateDispatchBudgetGuard`'s EXISTING `identity.kind === "unresolved"` branch into
 * `recordUnresolved()`'s bounded per-session/reason observation -- no change to the allow verdict
 * (still exit 0), and no restoration of the transcript-path-keyed reasons that branch used to carry
 * before `6372b984` (those tested a discriminator the 2026-09-06 measurement disproved; this is a
 * new reason keyed on the payload's actual key set, not a revival of the old one). The two
 * measured shapes are untouched: a payload with a usable `agent_id` is still `subagent`; a payload
 * with neither an `agent_id` key nor an `agent_type` key is still `orchestrator`, exactly as
 * before, including every legacy fixture already pinned in the test suite that never carries
 * either key. `agent_id: null` remains malformed because the measured orchestrator shape omits
 * that key; this differs from `transcript_path: null`, which the shared lifecycle resolver treats
 * as absent. The budget-local classifier does not consume transcript-path identity.
 */
export function dispatchBudgetCallerIdentity(input) {
  const isObjectInput = typeof input === "object" && input !== null;
  const hasAgentIdKey = isObjectInput && Object.prototype.hasOwnProperty.call(input, "agent_id");
  const hasAgentTypeKey = isObjectInput && Object.prototype.hasOwnProperty.call(input, "agent_type");
  return classifyDispatchBudgetCaller({
    agentIdPresent: hasAgentIdKey,
    agentId: hasAgentIdKey ? input.agent_id : undefined,
    agentTypePresent: hasAgentTypeKey,
    agentType: hasAgentTypeKey ? input.agent_type : undefined,
  });
}

export function normalizedAgentType(value) {
  if (typeof value !== "string") return null;
  return value.startsWith("pipeline-core:") ? value.slice("pipeline-core:".length) : value;
}

export function resolveParentDispatchToolUseId(input, identity, dependencies = {}) {
  const transcriptPath = input?.transcript_path;
  if (typeof transcriptPath !== "string" || !isAbsolute(transcriptPath) || !transcriptPath.endsWith(".jsonl")) {
    return { status: "rejected", code: "parent-transcript-path-unusable" };
  }
  const agentId = identity?.agentId;
  if (typeof agentId !== "string" || agentId.trim() === "" || agentId.includes("/") || agentId.includes("\\")) {
    return { status: "rejected", code: "agent-id-unusable" };
  }
  const sessionDir = transcriptPath.slice(0, -".jsonl".length);
  const metaPath = join(sessionDir, "subagents", `agent-${agentId}.meta.json`);
  const existsSyncFn = dependencies.existsSyncFn ?? existsSync;
  const readFileSyncFn = dependencies.readFileSyncFn ?? readFileSync;
  if (!existsSyncFn(metaPath)) return { status: "rejected", code: "agent-meta-missing", metaPath };
  let meta;
  try { meta = JSON.parse(readFileSyncFn(metaPath, "utf8")); }
  catch { return { status: "rejected", code: "agent-meta-unparseable", metaPath }; }
  if (!Number.isFinite(meta?.spawnDepth) || meta.spawnDepth < 1
    || normalizedAgentType(meta.agentType) !== normalizedAgentType(identity.agentType)
    || typeof meta.toolUseId !== "string" || meta.toolUseId.trim() === "") {
    return { status: "rejected", code: "agent-meta-binding-invalid", metaPath };
  }
  return { status: "prepared", toolUseId: meta.toolUseId, metaPath };
}

// CRT035: ownership is private to the guard; descriptive evidence cannot mint it.
export const launchOwners = new WeakMap();
let activeUnitLaunchOwner = null;

export function launchError(code) { const error = new Error(code); error.code = code; return error; }
export function launchFailure(code, status = "refused") { return { ok: false, status, code }; }
export function launchHash(bytes) { return createHash("sha256").update(bytes).digest("hex"); }
export function launchCanonical(value) {
  if (Array.isArray(value)) return `[${value.map(launchCanonical).join(",")}]`;
  if (value !== null && typeof value === "object") return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${launchCanonical(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}
export function launchExact(value, keys) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).sort().join(",") === [...keys].sort().join(",");
}
export function launchPhysical(path, directory = false) {
  if (typeof path !== "string" || !isAbsolute(path) || resolve(path) !== path) throw launchError("DBLO-ROOT-BINDING");
  let cursor = parse(path).root;
  for (const name of path.slice(cursor.length).split(sep).filter(Boolean)) {
    cursor = join(cursor, name);
    const stat = lstatSync(cursor);
    if (stat.isSymbolicLink() || (cursor !== path && !stat.isDirectory())) throw launchError("DBLO-ROOT-BINDING");
  }
  const stat = lstatSync(path);
  if (directory ? !stat.isDirectory() : !stat.isFile()) throw launchError("DBLO-ROOT-BINDING");
  return stat;
}
function launchIdentity(stat) {
  return { dev: stat.dev, ino: stat.ino, mode: stat.mode, size: stat.size, nlink: stat.nlink, mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs };
}
export function launchDirectoryIdentity(stat) { return { dev: stat.dev, ino: stat.ino, mode: stat.mode }; }
export function launchSame(a, b) {
  return a === null || b === null ? a === b : launchCanonical(a.identity) === launchCanonical(b.identity) && a.bytes.equals(b.bytes);
}
export function launchRead(path, limit = 65536) {
  let before;
  try { before = launchPhysical(path); }
  catch (error) { if (error?.code === "ENOENT") return null; throw error; }
  if (before.nlink !== 1 || before.size > limit || before.size < 0) throw launchError("DBLO-SNAPSHOT-DRIFT");
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = fstatSync(fd);
    if (!opened.isFile() || launchCanonical(launchIdentity(before)) !== launchCanonical(launchIdentity(opened))) throw launchError("DBLO-SNAPSHOT-DRIFT");
    const bytes = readFileSync(fd);
    const after = launchPhysical(path);
    if (bytes.length !== before.size || launchCanonical(launchIdentity(before)) !== launchCanonical(launchIdentity(after))) throw launchError("DBLO-SNAPSHOT-DRIFT");
    return { bytes, identity: launchIdentity(after) };
  } finally { closeSync(fd); }
}
export function launchLockAbsent(owner) {
  for (const path of [`${owner.paths.counter}.binding.lock`, `${owner.paths.counter}.binding.lock.recovery`, `${owner.paths.pending}.lock`]) {
    try { lstatSync(path); throw launchError("DBLO-SNAPSHOT-BUSY"); }
    catch (error) { if (error?.code !== "ENOENT") throw error; }
  }
}
export function launchSnapshot(owner) {
  return {
    counter: launchRead(owner.paths.counter), pending: launchRead(owner.paths.pending),
    grant: launchRead(owner.paths.grant, 32768),
    lock: launchRead(`${owner.paths.counter}.binding.lock`), meta: launchRead(owner.paths.meta, 16384),
  };
}
function launchCurrent(owner, handle) {
  return owner !== undefined && !owner.invalid && owner.active === handle && activeUnitLaunchOwner === owner;
}

/** Authenticated internal bridge. No serialized descriptor or supplied reader authorizes it. */
export function readOwnedDispatchBudgetLaunchObservation(input = {}) {
  if (!launchExact(input, ["rootDir", "hostDispatchContext"])) return launchFailure("DBLO-HANDLE-INVALID");
  const { rootDir, hostDispatchContext } = input;
  if (hostDispatchContext === null || hostDispatchContext === undefined) return launchFailure("DBLO-CURRENT-HOST-UNAVAILABLE", "unavailable");
  const owner = launchOwners.get(hostDispatchContext);
  if (!launchCurrent(owner, hostDispatchContext)) return launchFailure("DBLO-HANDLE-INVALID");
  try {
    launchPhysical(rootDir, true);
    if (rootDir !== owner.rootDir || resolveGitCommonDir(rootDir) !== owner.commonDir
      || launchCanonical(launchDirectoryIdentity(launchPhysical(rootDir, true))) !== launchCanonical(owner.rootIdentity)
      || launchCanonical(launchDirectoryIdentity(launchPhysical(owner.commonDir, true))) !== launchCanonical(owner.commonIdentity)) {
      return launchFailure("DBLO-ROOT-BINDING");
    }
    if (hostDispatchContext === owner.orchestrator) {
      const evidence = { schema: "pipeline.dispatch-budget-launch-observation.v1", repositoryFingerprint: owner.repositoryFingerprint,
        dispatchBindingSha256: owner.orchestratorBindingSha256, counterSha256: null, grantSha256: null,
        maxTurns: null, baseCalls: null, count: null, effectiveWorkingCap: null, decision: "not-applicable" };
      return { ok: true, value: { status: "not-applicable", code: "DBLO-HOST-ROUTE-NOT-APPLICABLE", evidenceSha256: launchHash(launchCanonical(evidence)) } };
    }
    launchLockAbsent(owner);
    const first = launchSnapshot(owner);
    if (owner.interleave !== null) {
      const interleave = owner.interleave;
      owner.interleave = null;
      const returned = interleave(owner.paths);
      if (returned !== null && (typeof returned === "object" || typeof returned === "function") && typeof returned.then === "function") throw launchError("DBLO-UNIT-LIFETIME");
    }
    const second = launchSnapshot(owner);
    launchLockAbsent(owner);
    if (!launchCurrent(owner, hostDispatchContext)) return launchFailure("DBLO-HANDLE-INVALID");
    if (!Object.keys(first).every((key) => launchSame(first[key], second[key]))) return launchFailure("DBLO-SNAPSHOT-DRIFT");
    if (second.counter === null) return launchFailure("DBLO-COUNTER-UNAVAILABLE", "unavailable");
    if (second.pending !== null) return launchFailure("DBLO-BINDING-UNAVAILABLE", "unavailable");
    if (!launchSame(second.meta, owner.metaSnapshot)) return launchFailure("DBLO-BINDING-UNAVAILABLE", "unavailable");
    const parent = resolveParentDispatchToolUseId(owner.childInput, dispatchBudgetCallerIdentity(owner.childInput));
    if (parent.status !== "prepared" || parent.toolUseId !== owner.toolUseId || parent.metaPath !== owner.paths.meta) return launchFailure("DBLO-BINDING-UNAVAILABLE", "unavailable");
    const maxTurns = readAgentMaxTurns("pipeline-core:critic", owner.pluginRoot);
    if (maxTurns !== owner.maxTurns) return launchFailure("DBLO-TIER-DRIFT");
    let counter;
    try { counter = JSON.parse(second.counter.bytes.toString("utf8")); } catch { return launchFailure("DBLO-COUNTER-INVALID"); }
    const keys = ["schema", "agentId", "agentType", "maxTurns", "baseCalls", "workingCap", "count"];
    if (!launchExact(counter, counter?.updatedAt === undefined ? keys : [...keys, "updatedAt"])
      || counter.schema !== "pipeline.dispatch-budget-counter.v1"
      || !Number.isSafeInteger(counter.count) || counter.count < 0 || counter.count >= Number.MAX_SAFE_INTEGER
      || (counter.updatedAt !== undefined && (typeof counter.updatedAt !== "string" || !Number.isFinite(Date.parse(counter.updatedAt))))) return launchFailure("DBLO-COUNTER-INVALID");
    if (counter.agentId !== owner.agentId || counter.agentType !== "pipeline-core:critic" || counter.maxTurns !== maxTurns
      || counter.baseCalls !== owner.baseCalls || counter.workingCap !== Math.min(owner.baseCalls, dispatchWorkingCap(maxTurns))) return launchFailure("DBLO-COUNTER-BINDING");
    let grantedCalls = 0;
    let repairCalls = 0;
    let grantSha256 = null;
    if (second.grant !== null) {
      try {
        const grant = JSON.parse(second.grant.bytes.toString("utf8"));
        const valid = validateGrantRecord(grant, owner.agentId);
        if (valid.ok) { grantedCalls = grant.totalExtra; repairCalls = valid.repairExtra ?? 0; grantSha256 = launchHash(second.grant.bytes); }
      } catch { /* Invalid grants contribute zero; they never widen the base cap. */ }
    }
    const decision = decideDispatchBudgetCall({ maxTurns, baseCalls: owner.baseCalls, currentCount: counter.count, grantedCalls, repairCalls, isClosingAct: false });
    if (decision.decision === "invalid-input") return launchFailure("DBLO-COUNTER-INVALID");
    const stopped = !decision.allowed;
    const evidence = { schema: "pipeline.dispatch-budget-launch-observation.v1", repositoryFingerprint: owner.repositoryFingerprint,
      dispatchBindingSha256: owner.dispatchBindingSha256, counterSha256: launchHash(second.counter.bytes), grantSha256,
      maxTurns, baseCalls: owner.baseCalls, count: counter.count,
      effectiveWorkingCap: effectiveDispatchWorkingCap(owner.baseCalls, maxTurns, grantedCalls, repairCalls), decision: decision.decision };
    return { ok: true, value: { status: stopped ? "stopped-budget" : "working", code: stopped ? "DISPATCH-BUDGET-EXHAUSTED" : "DBLO-WORKING", evidenceSha256: launchHash(launchCanonical(evidence)) } };
  } catch (error) {
    if (error?.code === "DBLO-UNIT-LIFETIME") throw error;
    return launchFailure(typeof error?.code === "string" && error.code.startsWith("DBLO-") ? error.code : "DBLO-SNAPSHOT-DRIFT");
  }
}

export function launchSync(callback, argument) {
  if (typeof callback !== "function" || callback.constructor?.name === "AsyncFunction") throw launchError("DBLO-UNIT-LIFETIME");
  const value = callback(argument);
  if (value !== null && (typeof value === "object" || typeof value === "function") && typeof value.then === "function") throw launchError("DBLO-UNIT-LIFETIME");
  return value;
}
export function launchActivate(owner, handle, callback) {
  if (owner.invalid) throw launchError("DBLO-HANDLE-INVALID");
  if (owner.active !== null || activeUnitLaunchOwner !== null) throw launchError("DBLO-UNIT-LIFETIME");
  owner.active = handle;
  activeUnitLaunchOwner = owner;
  try { return launchSync(callback, handle); }
  finally { owner.active = null; activeUnitLaunchOwner = null; }
}
