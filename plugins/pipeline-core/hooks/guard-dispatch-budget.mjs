#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
// guard-dispatch-budget.mjs -- NVA-BUDGETGUARD-1: attended wiring route via `harness/scripts/wire-dispatch-budget-hook.mjs`, run outside the session.

import { existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { normalizeDispatchRecordPath, validateDispatchRecord, isTerminalOutcome } from "../lib/dispatch-record.mjs";
import { writeTargetPath } from "../lib/tool-write-target.mjs";
import { isDirectInvocation as isGovernanceHookEntry } from "../lib/entrypoint.mjs";
import { parallelReminderPreToolUseStdout, readParallelReminderEvery, tickParallelReminder } from "../lib/parallel-reminder.mjs";
import { bindDispatchBudget, consumePendingDispatchBudgetBinding, persistPendingDispatchBudgetBindings, readAgentMaxTurns, resolvePendingDispatchBudgetBinding } from "../lib/dispatch-budget-binding.mjs";
import { dispatchBudgetContractForRole } from "../lib/dispatch-policy.mjs";
import { criticExcludedRole } from "../lib/critic-correction-input-bindings.mjs";
import { diagnoseCriticVerdict } from "../lib/critic-verdict-diagnose.mjs";
import { CALIBRATION_PATHS } from "../lib/project-authority-read.mjs";
import { allowContextStdout, checkpointNoticeText, criticRepairCode, criticRepairText, criticResumeRefusalText, criticResumeText, grantCommandLine } from "../lib/dispatch-budget-notice.mjs";
import { CLOSING_ALLOWANCE, DENIAL_CODE, INVALID_INPUT_CODE, SAFETY_MARGIN, appendGrant, decideDispatchBudgetCall, dispatchCheckpointDecision, dispatchGrantHeadroom, dispatchWorkingCap, isValidGrantAgentId, validateGrantRecord } from "../lib/dispatch-budget-core.mjs";
import { dispatchBudgetCallerIdentity, launchActivate, launchCanonical, launchDirectoryIdentity, launchError, launchExact, launchFailure, launchHash, launchLockAbsent, launchOwners, launchPhysical, launchRead, launchSame, launchSnapshot, launchSync, readOwnedDispatchBudgetLaunchObservation, resolveGitCommonDir, resolveParentDispatchToolUseId } from "../lib/guard-dispatch-budget-core.mjs";
import { createGovernanceScopeController, observeGovernanceScope } from "../lib/governance-scope.mjs";
import { COMMIT_FLOW_PRODUCER_SCRIPT, DISPATCH_RECORD_PATTERN, DISPATCH_RECORD_WRITER_SCRIPT, NATIVE_HOST_COMMIT_MODE, WRITE_TOOLS, blocked, browserVerifierWriteConfined, comparableScriptPath, counterLockTimeoutBlocked, counterPath, criticNotesNotice, criticWriteConfined, grantNoticeContext, grantPath, grantRefused, invalidBudgetInputBlocked, isBrowserVerifierAgentType, isCommitFlowProducerCommand, isCriticAgentType, isNativeHostMode, isOwnedCriticNotesTarget, isSingleGitClosingCommand, loadCounter, modelExceptionRefused, parseClosingWriterCommand, physicalClosingWriterDirectory, prepareOwnedCriticNotesDirectory, readClosingWriterRequest, readGrantedCalls, releaseDispatchBudgetCounterLock, saveCounter, touchesGrantStore, touchesModelExceptionStore, verdict, writesOutsideBrowserVerifierReport, writesOutsideCriticNotes } from "../lib/guard-dispatch-budget-part-1.mjs";
import { acquireDispatchBudgetCounterLock } from "../lib/guard-dispatch-budget-part-2.mjs";

export { COUNTER_LOCK_TIMEOUT_CODE, CRITIC_WRITE_CONFINED_CODE, GRANT_REFUSAL_CODE, MODEL_EXCEPTION_REFUSAL_CODE, criticNotesNotice, releaseDispatchBudgetCounterLock } from "../lib/guard-dispatch-budget-part-1.mjs";
export { acquireDispatchBudgetCounterLock } from "../lib/guard-dispatch-budget-part-2.mjs";
// The identity resolver and its fixed sentinel identity live in lib/subagent-identity-core.mjs (layer order: lib never imports hooks).
export { INVALID_TRANSCRIPT_PATH_SENTINEL_AGENT_ID, INVALID_TRANSCRIPT_PATH_SENTINEL_AGENT_TYPE, subagentIdentity } from "../lib/subagent-identity-core.mjs";

// C71 R4: is this file the process entry? Node 24 answers it itself (import.meta.main); the path comparison of lib/entrypoint.mjs is the fallback only where that is
// undefined. Where neither can tell (no script path at all, or one that names no file) the hook must not exit 0 as if it had judged: the tail refuses.
const LAUNCHED_AS_HOOK = import.meta.main ?? isGovernanceHookEntry(import.meta.url);
const LAUNCH_UNDETERMINED = import.meta.main === undefined && !LAUNCHED_AS_HOOK && !(typeof process.argv[1] === "string" && process.getBuiltinModule("node:fs").existsSync(process.argv[1]));

// Opt-in diagnostic: nothing is imported or written unless PIPELINE_AUTHORITY_TRACE is exactly "1".
if (process.env.PIPELINE_AUTHORITY_TRACE === "1" && LAUNCHED_AS_HOOK) await (await import("../lib/authority-trace-hook.mjs")).installHookAuthorityTrace();

// Repository admission precedes hook input hardening and all governed effects.
if (LAUNCHED_AS_HOOK && !observeGovernanceScope({ rootDir: process.env.CLAUDE_PROJECT_DIR ?? process.cwd() }).requiresEnforcement) process.exit(0);

export { CLOSING_ALLOWANCE, DENIAL_CODE, INVALID_INPUT_CODE, SAFETY_MARGIN };

export { readOwnedDispatchBudgetLaunchObservation, resolveGitCommonDir, resolveParentDispatchToolUseId };

// The plugin this guard itself ships in (hooks/ -> plugin root). Computed defensively: a
// module-load throw here would take down every importer of the guard.
const GUARD_PLUGIN_ROOT = (() => {
  try { return fileURLToPath(new URL("..", import.meta.url)); }
  catch { return null; }
})();

/**
 * Where agent definitions are resolved from -- the ONE place the guard answers that question
 * (the maxTurns read and the budget-contract lookup both call it, so they cannot disagree).
 * Resolution order:
 *   1. `dependencies.pluginRoot`: an explicitly injected plugin root (test seam) always wins.
 *   2. The plugin this guard ships in (module-relative): the installed plugin that Claude
 *      actually dispatches with. It exists in a consumer repository, which has no
 *      `plugins/pipeline-core/` under its project root, and it cannot drift from the hook that
 *      is enforcing the cap the way a checkout's copy of the definition can.
 */
export function resolveAgentPluginRoot(rootDir, dependencies = {}) {
  const injected = dependencies?.pluginRoot;
  if (typeof injected === "string" && injected !== "") return injected;
  return GUARD_PLUGIN_ROOT;
}

/**
 * Reads `maxTurns` live from `<plugin root>/agents/<name>.md`'s own YAML frontmatter (plugin
 * root: `resolveAgentPluginRoot`), where `<name>` is `agentType` with any `<host>:` prefix
 * stripped (e.g. `pipeline-core:goldfish-deep` -> `goldfish-deep`). Returns null (never throws)
 * when the agent definition cannot be found or its `maxTurns` cannot be read as a positive
 * integer.
 */
export function resolveMaxTurns(agentType, rootDir, dependencies = {}) {
  const pluginRoot = resolveAgentPluginRoot(rootDir, dependencies);
  if (typeof pluginRoot !== "string" || pluginRoot === "") return null;
  return readAgentMaxTurns(agentType, pluginRoot, {
    existsSyncFn: dependencies.existsSyncFn,
    readFileSyncFn: dependencies.readFileSyncFn,
  });
}

/**
 * The options every budget-contract lookup in this guard passes to the policy: the SAME plugin
 * root and fs seams `resolveMaxTurns` reads with (and, when a caller injected its own
 * `resolveMaxTurnsFn`, that resolver itself). The contract's maxTurns and the guard's resolved
 * maxTurns therefore come from one source, so `budget-tier-max-turns-conflict` cannot arise from
 * two readers disagreeing; only a genuine installed-copy-vs-checkout drift
 * (`pending-binding-tier-conflict`) can still separate a binding from this guard.
 */
function budgetContractOptions(rootDir, options) {
  const contractOptions = {
    pluginRoot: resolveAgentPluginRoot(rootDir, options),
    existsSyncFn: options.existsSyncFn,
    readFileSyncFn: options.readFileSyncFn,
  };
  if (typeof options.resolveMaxTurnsFn === "function") {
    contractOptions.readMaxTurnsFn = (role) => options.resolveMaxTurnsFn(role, rootDir, options);
  }
  return contractOptions;
}

/**
 * Classifies one actual public terminal-writer invocation, never publication
 * or native authorship authority. There is no taskId in the budget identity:
 * the scope is the current physical repository, authenticated role and exact
 * validated record task-to-target path. The real writer reopens its request
 * and applies its own independent policy. The existing budget core alone
 * grants one counted closing attempt, and still stops after its five slots.
 */
export function isDispatchRecordWriterClosingCommand(command, rootDir, agentType, dependencies = {}) {
  try {
    if (typeof agentType !== "string" || agentType === "" || isCriticAgentType(agentType)) return false;
    const parsed = parseClosingWriterCommand(command);
    if (parsed === null || !isAbsolute(parsed.scriptPath) || !isAbsolute(parsed.repoRoot)) return false;
    const root = resolve(rootDir);
    if (comparableScriptPath(root) !== comparableScriptPath(rootDir)
      || comparableScriptPath(resolve(parsed.repoRoot)) !== comparableScriptPath(parsed.repoRoot)
      || comparableScriptPath(parsed.repoRoot) !== comparableScriptPath(root)) return false;
    const rootInfo = physicalClosingWriterDirectory(root, dependencies);
    const selectedInfo = physicalClosingWriterDirectory(parsed.repoRoot, dependencies);
    if (rootInfo === null || selectedInfo === null || rootInfo.dev !== selectedInfo.dev || rootInfo.ino !== selectedInfo.ino) return false;
    const pluginRoot = resolveAgentPluginRoot(root, dependencies);
    if (typeof pluginRoot !== "string" || !isAbsolute(pluginRoot)
      || physicalClosingWriterDirectory(pluginRoot, dependencies) === null) return false;
    const expectedScript = join(pluginRoot, "scripts", DISPATCH_RECORD_WRITER_SCRIPT);
    if (comparableScriptPath(parsed.scriptPath) !== comparableScriptPath(expectedScript)
      || comparableScriptPath(resolve(parsed.scriptPath)) !== comparableScriptPath(parsed.scriptPath)
      || physicalClosingWriterDirectory(dirname(expectedScript), dependencies) === null) return false;
    const scriptInfo = (dependencies.lstatSyncFn ?? lstatSync)(expectedScript);
    if (!scriptInfo.isFile() || scriptInfo.isSymbolicLink()
      || comparableScriptPath((dependencies.realpathSyncFn ?? realpathSync)(expectedScript)) !== comparableScriptPath(expectedScript)) return false;
    const request = readClosingWriterRequest(root, parsed.requestPath, dependencies);
    if (!request || typeof request !== "object" || Array.isArray(request)
      || Object.keys(request).sort().join() !== ["record", "schema", "target"].join()
      || request.schema !== "pipeline.dispatch-record-write-request.v1") return false;
    const record = validateDispatchRecord(request.record);
    const role = agentType.startsWith("pipeline-core:") ? agentType.slice("pipeline-core:".length) : agentType;
    if (record.agentType !== role || !isTerminalOutcome(record.outcome)) return false;
    const target = normalizeDispatchRecordPath(request.target, "closing writer target");
    if (target !== `evidence/dispatch-record-${record.taskId}.json`
      || physicalClosingWriterDirectory(join(root, "evidence"), dependencies) === null) return false;
    // Exclusive public writer cannot update an existing terminal record.
    try { (dependencies.lstatSyncFn ?? lstatSync)(join(root, target)); return false; }
    catch (error) { if (error?.code !== "ENOENT") return false; }
    return true;
  } catch {
    return false;
  }
}

function isClosingAct(input, rootDir, identity, dependencies = {}) {
  const agentType = identity.agentType;
  const toolName = String(input?.tool_name ?? "");
  if (WRITE_TOOLS.includes(toolName)) {
    const filePath = writeTargetPath(input?.tool_input, toolName);
    if (filePath === "") return false;
    const rel = (isAbsolute(filePath) ? relative(rootDir, filePath) : filePath).replaceAll("\\", "/");
    return DISPATCH_RECORD_PATTERN.test(rel)
      || (isCriticAgentType(agentType) && isOwnedCriticNotesTarget(input, rootDir, identity, dependencies))
      || (isBrowserVerifierAgentType(agentType) && !writesOutsideBrowserVerifierReport(input, rootDir, identity, dependencies));
  }
  if (toolName === "Bash") {
    const command = input?.tool_input?.command ?? input?.tool_input?.CommandLine;
    if (typeof command !== "string") return false;
    const trimmed = command.trim();
    return isSingleGitClosingCommand(trimmed) || isCommitFlowProducerCommand(trimmed, resolveAgentPluginRoot(rootDir, dependencies))
      || isDispatchRecordWriterClosingCommand(trimmed, rootDir, agentType, dependencies);
  }
  return false;
}

/**
 * Total wait ceiling of `acquireDispatchBudgetCounterLockWithWait` (Spec 22.11
 * R7-11d): a few seconds, a positive integer, measured on the injectable clock
 * from the first attempt.
 */
export const COUNTER_LOCK_WAIT_BOUND_MS = 3000;

const COUNTER_LOCK_BACKOFF_INITIAL_MS = 5;

const COUNTER_LOCK_BACKOFF_MAX_MS = 100;

// Outcomes the wait variant retries: a live owner or the publishing transition
// (`counter-lock-busy`) and the transient races of dead-owner recovery, produced
// when the observed holder exits or the lock is replaced under another caller's
// read, including `counter-lock-recovery-raced` (the benign race exits of dead-owner
// recovery: ENOENT/EEXIST because a winner got there first). Everything else
// (malformed, unsafe, ambiguous, recovery-changed, and recovery-failed, a genuine
// EACCES/EPERM/EIO-style failure during recovery) fails closed at once.
const COUNTER_LOCK_TRANSIENT_CODES = new Set([
  "counter-lock-busy",
  "counter-lock-changed",
  "counter-lock-recovery-busy",
  "counter-lock-recovery-raced",
]);

/** Default wait clock: monotonic (immune to wall-clock steps); the injected `dependencies.now` replaces it in tests. */
function monotonicNowMs() {
  return performance.now();
}

function synchronousSleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** The lock file's mtime in epoch ms, or null when it cannot be read (e.g. released meanwhile). */
function counterLockMtimeMs(path, dependencies) {
  try {
    const info = (dependencies.lstatSyncFn ?? lstatSync)(path);
    return Number.isFinite(info?.mtimeMs) ? info.mtimeMs : null;
  } catch { return null; }
}

/**
 * Bounded-wait variant of `acquireDispatchBudgetCounterLock` (Spec 22.11
 * R7-11): repeats the single attempt (`dependencies.acquireDispatchBudgetCounterLockFn`
 * when supplied, else the real one) while it reports `counter-lock-busy`, i.e.
 * a live owner or the retryable publishing transition, or one of the transient
 * dead-owner-recovery race outcomes `counter-lock-changed`,
 * `counter-lock-recovery-busy` and `counter-lock-recovery-raced`, sleeping with a
 * bounded backoff between attempts. Every other outcome -- acquired (including
 * dead-owner recovery), malformed, unsafe, ambiguous, and the genuine recovery
 * failure `counter-lock-recovery-failed` (EACCES/EPERM/EIO) -- is returned at once,
 * exactly as the single attempt produced it, with no sleep. Once
 * `COUNTER_LOCK_WAIT_BOUND_MS` has elapsed it returns `{ status: "rejected", code:
 * "counter-lock-timeout", holderAgeMs }`, where `holderAgeMs` is now minus the
 * lock file's mtime (omitted when no lock file exists and no live holder was seen
 * during the wait, i.e. only race outcomes occurred); a live holder's lock is
 * never taken over or deleted.
 *
 * Injectable and SYNCHRONOUS (the hook is synchronous): `dependencies.now()`
 * (ms; default the monotonic `performance.now()`, so the bound cannot be stretched
 * by a wall-clock step) and `dependencies.sleep(ms)` (default a real
 * `Atomics.wait`). The holder age compares the lock file's wall-clock mtime with
 * wall-clock `Date.now()`, or with the injected `now` reading when one is injected.
 * The hook forwards its own options object as `dependencies`.
 */
export function acquireDispatchBudgetCounterLockWithWait(path, dependencies = {}) {
  const attempt = dependencies.acquireDispatchBudgetCounterLockFn ?? acquireDispatchBudgetCounterLock;
  const injectedNow = dependencies.now ?? null;
  const nowFn = injectedNow ?? monotonicNowMs;
  const sleepFn = dependencies.sleep ?? synchronousSleep;
  const startedAt = Number(nowFn());
  let backoffMs = COUNTER_LOCK_BACKOFF_INITIAL_MS;
  let lastChance = false;
  let sawBusy = false;
  for (;;) {
    const result = attempt(path, dependencies);
    if (result?.status !== "rejected" || !COUNTER_LOCK_TRANSIENT_CODES.has(result.code)) return result;
    if (result.code === "counter-lock-busy") sawBusy = true;
    const current = Number(nowFn());
    const elapsedMs = current - startedAt;
    if (!(elapsedMs < COUNTER_LOCK_WAIT_BOUND_MS)) {
      const mtimeMs = counterLockMtimeMs(path, dependencies);
      if (mtimeMs !== null) {
        // mtime is wall-clock: age it against wall-clock `Date.now()`, never the monotonic reading (an injected `now` keeps its own reading).
        const wallNowMs = injectedNow === null ? Number(Date.now()) : current;
        return { status: "rejected", code: "counter-lock-timeout", holderAgeMs: Math.max(0, Math.floor(wallNowMs) - Math.floor(mtimeMs)) };
      }
      // The lock vanished between the last attempt and the age read: one more
      // attempt, then give up. After a live holder was seen the wait itself is the
      // best available age; after only race outcomes there is no holder to age.
      if (lastChance) {
        return sawBusy
          ? { status: "rejected", code: "counter-lock-timeout", holderAgeMs: Math.max(0, Math.floor(elapsedMs)) }
          : { status: "rejected", code: "counter-lock-timeout" };
      }
      lastChance = true;
      continue;
    }
    sleepFn(Math.max(1, Math.min(backoffMs, Math.ceil(COUNTER_LOCK_WAIT_BOUND_MS - elapsedMs))));
    backoffMs = Math.min(backoffMs * 2, COUNTER_LOCK_BACKOFF_MAX_MS);
  }
}

/** The text a refused lock acquisition shows the agent: the code, plus the holder age for a timeout (never a path). */
function counterLockRefusalReason(acquired) {
  return acquired.code === "counter-lock-timeout" && Number.isFinite(acquired.holderAgeMs)
    ? `counter-lock-timeout: lock held for ${acquired.holderAgeMs} ms by a live holder`
    : acquired.code;
}

function initializeBoundCounter(path, seed, pendingContext, dependencies) {
  const existsSyncFn = dependencies.existsSyncFn ?? existsSync;
  const readFileSyncFn = dependencies.readFileSyncFn ?? readFileSync;
  const unlinkSyncFn = dependencies.unlinkSyncFn ?? unlinkSync;
  try {
    if (existsSyncFn(path)) return { status: "prepared", counter: loadCounter(path, seed, dependencies) };
    saveCounter(path, { schema: "pipeline.dispatch-budget-counter.v1", ...seed, count: 0 }, dependencies);
    const expected = `${JSON.stringify({ schema: "pipeline.dispatch-budget-counter.v1", ...seed, count: 0 }, null, 2)}\n`;
    if (readFileSyncFn(path, "utf8") !== expected) throw new Error("counter readback mismatch");
    const consumed = (dependencies.consumePendingDispatchBudgetBindingFn ?? consumePendingDispatchBudgetBinding)(pendingContext, dependencies);
    if (consumed.status !== "consumed") {
      unlinkSyncFn(path);
      return { status: "rejected", code: consumed.code };
    }
    return { status: "prepared", counter: loadCounter(path, seed, dependencies) };
  } catch {
    try { unlinkSyncFn(path); } catch { /* no published counter */ }
    return { status: "rejected", code: "counter-binding-initialize" };
  }
}

/**
 * Small-role lane (operator hotfix, 2026-10-03): a role WITHOUT a budget contract
 * whose maxTurns leaves no working cap after the fixed closing + safety reserve
 * (dispatchWorkingCap(maxTurns) < 1, e.g. consult-advisor 10, plan-verifier 15)
 * is still counted and capped, but without the safety reserve:
 * baseCalls = maxTurns - CLOSING_ALLOWANCE, closing allowance preserved, so
 * working + closing calls never exceed maxTurns. The shared core always
 * subtracts both reserves, so the lane is evaluated against the policy tier
 * maxTurns + SAFETY_MARGIN, whose working cap is exactly that baseCalls; the
 * counter keeps the real maxTurns. maxTurns <= CLOSING_ALLOWANCE keeps the
 * existing refusal (null). Budgeted roles never take this lane.
 */
function smallRolePolicyMaxTurns(maxTurns) {
  const workingCap = dispatchWorkingCap(maxTurns);
  if (workingCap === null || workingCap >= 1 || maxTurns - CLOSING_ALLOWANCE < 1) return null;
  return maxTurns + SAFETY_MARGIN;
}

function advanceCounter({ path, counter, identity, maxTurns, baseCalls, rootDir, input, nowFn, dependencies, policyMaxTurns = maxTurns }) {
  const workingCap = Math.min(baseCalls, dispatchWorkingCap(policyMaxTurns));
  const bindingMatches = counter.agentId === identity.agentId
    && counter.agentType === identity.agentType
    && counter.maxTurns === maxTurns
    && counter.baseCalls === baseCalls
    && counter.workingCap === workingCap;
  if (!bindingMatches) {
    return invalidBudgetInputBlocked({ agentId: identity.agentId, agentType: identity.agentType, reason: "counter-binding-mismatch" });
  }
  // The small-role lane already spends maxTurns - CLOSING_ALLOWANCE, so it has no headroom to grant.
  const grant = policyMaxTurns === maxTurns ? readGrantedCalls(path, identity.agentId, dependencies) : { calls: 0, repairCalls: 0, summary: null };
  const grantedCalls = grant.calls;
  const repairCalls = grant.repairCalls; // C33A: a recorded repair resume is paid from the fixed reserve above the grant ceiling
  const preliminaryBudget = decideDispatchBudgetCall({ maxTurns: policyMaxTurns, baseCalls, currentCount: counter.count, isClosingAct: false, grantedCalls, repairCalls });
  if (preliminaryBudget.decision === "invalid-input") {
    return invalidBudgetInputBlocked({ agentId: identity.agentId, agentType: identity.agentType, reason: preliminaryBudget.reason });
  }
  const budget = preliminaryBudget.decision === "exhausted" && isClosingAct(input, rootDir, identity, dependencies)
    ? decideDispatchBudgetCall({ maxTurns: policyMaxTurns, baseCalls, currentCount: counter.count, isClosingAct: true, grantedCalls, repairCalls })
    : preliminaryBudget;
  counter.count = budget.nextCount;
  counter.updatedAt = nowFn();
  saveCounter(path, counter, dependencies);
  if (budget.allowed) {
    // CRITIC-CKPT-F2 (Rulings 157/159/161): behind the budget decision on purpose. A write after the allowance is already
    // answered by the budget's own exhaustion refusal (CRITIC-CKPT-T2 (d2)-(d4)); only a call the budget admits reaches
    // this line, and a Critic write to anything but its notes file is then refused with a typed code (CRITIC-CKPT-T3).
    if (isCriticAgentType(identity.agentType) && ["Read", "Grep", "Glob", "Bash"].includes(String(input?.tool_name ?? ""))) {
      const excludedRead = criticReadRefusal(input, rootDir, dependencies);
      if (excludedRead !== null) return excludedRead;
    }
    if (isCriticAgentType(identity.agentType) && WRITE_TOOLS.includes(String(input?.tool_name ?? ""))) {
      if (writesOutsideCriticNotes(input, rootDir, identity, dependencies)) {
        return criticWriteConfined({ agentId: identity.agentId, agentType: identity.agentType });
      }
      const prepared = prepareOwnedCriticNotesDirectory({ path, counter, identity, input, rootDir, dependencies });
      if (!prepared.ok) return verdict(2, "DISPATCH-BUDGET-CRITIC-NOTES-UNAVAILABLE: " + prepared.code + ". Return the report as text; do not retry with Bash or adopt another directory.\n");
      if (String(input?.tool_name ?? "") === "Write") {
        const content = typeof input?.tool_input?.content === "string" ? input.tool_input.content : "";
        const writePath = String(input?.tool_input?.file_path ?? input?.tool_input?.path ?? "");
        const hasVerdictFence = /^[ \t]*`{3,}(?:json)?[ \t]*$/imu.test(content) && /"(?:findings|verdict|pass)"/u.test(content);
        const isJsonTarget = writePath.toLowerCase().endsWith(".json");
        let isEmptyJsonStub = false;
        let jsonTargetError = null;
        if (isJsonTarget && !hasVerdictFence) {
          try {
            const parsed = JSON.parse(content.trim());
            if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
              if (Object.keys(parsed).length === 0) isEmptyJsonStub = true;
            } else {
              jsonTargetError = `JSON value must be a verdict object, got ${parsed === null ? "null" : Array.isArray(parsed) ? "array" : typeof parsed}`;
            }
          } catch (err) {
            jsonTargetError = `JSON parse error: ${err.message}`;
          }
        }
        if ((isJsonTarget && !isEmptyJsonStub) || hasVerdictFence) {
          const diag = diagnoseCriticVerdict(content);
          if (!diag.ok && diag.code === "CSM-CHILD-INVALID") {
            return verdict(2, `DISPATCH-BUDGET-CRITIC-VERDICT-INVALID: ${diag.errors.join("; ")}. Fix the verdict JSON fields before writing or returning.\n`);
          }
          if (jsonTargetError !== null) {
            return verdict(2, `DISPATCH-BUDGET-CRITIC-VERDICT-INVALID: ${jsonTargetError}. Fix the verdict JSON fields before writing or returning.\n`);
          }
        }
      }
    }
    // D75 B / PF-64 cause 2: the hook itself announces a verified recorded grant on the first three counted calls after it
    // (another hook's denial can drop one announcement, so it is not once-only).
    const grantNotice = grantNoticeContext({ counterFilePath: path, agentId: identity.agentId, grant, count: budget.nextCount, workingCap: budget.workingCap, baseWorkingCap: workingCap, nativeHost: isNativeHostMode(identity.agentType, counter.commitMode), dependencies });
    // P3-2 (Claude run 3): a Critic guessed a notes directory (reads refused by its binding, writes confined) because its one
    // writable path was only named in a refusal. The first two counted calls name it (another hook's denial can drop one).
    const notesNotice = criticNotesNotice(identity, budget.nextCount);
    const grantContext = [grantNotice, notesNotice].filter((text) => text !== null).join("\n") || null;
    // Checkpoint notice (PO decision 2026-10-05): only budget-bearing roles, only working calls.
    const contract = (dependencies.dispatchBudgetContractForRoleFn ?? dispatchBudgetContractForRole)(identity.agentType, budgetContractOptions(rootDir, dependencies));
    const checkpoint = contract.applicable
      ? dispatchCheckpointDecision({ workingCap: budget.workingCap, nextCount: budget.nextCount, decision: budget.decision })
      : { notice: false };
    if (!checkpoint.notice) return grantContext === null ? verdict(0) : { exitCode: 0, stderr: "", stdout: allowContextStdout(grantContext) };
    // G20-73: the notice carries the exact grant line with the headroom that is really left (the grant script's own bound),
    // so the dispatcher neither looks the script up nor has a too-large --extra refused.
    const grantHeadroom = policyMaxTurns === maxTurns ? Math.max(0, dispatchGrantHeadroom(baseCalls, maxTurns) - grantedCalls) : 0;
    const grantCommand = { headroom: grantHeadroom, line: grantCommandLine({ scriptPath: join(resolveAgentPluginRoot(rootDir, dependencies), "scripts", "dispatch-budget-grant.mjs"), rootDir, agentId: identity.agentId, headroom: grantHeadroom }) };
    const checkpointContext = checkpointNoticeText({ critic: isCriticAgentType(identity.agentType), nativeHost: isNativeHostMode(identity.agentType, counter.commitMode), count: budget.nextCount, workingCap: budget.workingCap, remaining: checkpoint.remainingWorkingCalls, grantCommand });
    // Both on one call: the grant notice comes first, in the same context.
    return { exitCode: 0, stderr: "", stdout: allowContextStdout(grantContext === null ? checkpointContext : `${grantContext}\n${checkpointContext}`) };
  }
  return blocked({
    agentId: identity.agentId, agentType: identity.agentType, maxTurns, baseCalls, grant: grant.summary,
    workingCap: budget.workingCap, count: counter.count, smallRole: policyMaxTurns !== maxTurns,
    producerPath: join(resolveAgentPluginRoot(rootDir, dependencies), "scripts", COMMIT_FLOW_PRODUCER_SCRIPT),
    commitMode: counter.commitMode,
  });
}

function digest(value) {
  return createHash("sha256").update(value).digest("hex");
}

function unresolvedObservationPath(commonDir, record) {
  const sessionId = record.sessionId;
  const sessionBucket = typeof sessionId === "string" && sessionId.trim() !== ""
    ? `session-${digest(sessionId).slice(0, 32)}`
    : "fallback-session";
  const reasonBucket = `reason-${digest(String(record.reason ?? "unknown")).slice(0, 32)}`;
  return join(commonDir, "agent-pipeline", "dispatch-budget", "unresolved-observations", sessionBucket, `${reasonBucket}.json`);
}

function recordUnresolved(commonDir, record, dependencies) {
  const existsSyncFn = dependencies.existsSyncFn ?? existsSync;
  const mkdirSyncFn = dependencies.mkdirSyncFn ?? mkdirSync;
  const writeFileSyncFn = dependencies.writeFileSyncFn ?? writeFileSync;
  const linkSyncFn = dependencies.linkSyncFn ?? linkSync;
  const unlinkSyncFn = dependencies.unlinkSyncFn ?? unlinkSync;
  let temporary = null;
  try {
    const path = unresolvedObservationPath(commonDir, record);
    const dir = dirname(path);
    if (existsSyncFn(path)) return; // cheap repeat path; link below still closes races
    mkdirSyncFn(dir, { recursive: true, mode: 0o700 });
    temporary = join(dir, `.observation-${process.pid}-${randomUUID()}.json`);
    const { sessionId, ...diagnostic } = record;
    const observation = {
      schema: "pipeline.dispatch-budget-unresolved-observation.v1",
      ...diagnostic,
      sessionBucket: basename(dirname(path)),
    };
    // The hard-link claim publishes a complete JSON diagnostic atomically. A
    // concurrent claimant gets EEXIST; a crash before the link leaves only a
    // disposable temporary file, never an empty suppressor.
    writeFileSyncFn(temporary, `${JSON.stringify(observation)}\n`, "utf8");
    try {
      linkSyncFn(temporary, path);
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
    }
  } catch {
    // best-effort observability only -- never let a logging failure change the fail-open verdict
  } finally {
    if (temporary !== null) {
      try { unlinkSyncFn(temporary); } catch { /* best-effort cleanup */ }
    }
  }
}

/** One line on the guard's own stderr -- see the Fail-open-but-visible doc block above for why this is the only channel left when `commonDir` itself could not be resolved. Never affects the exit code. */
function observationLine(record) {
  return `OBSERVE (guard-dispatch-budget): ${JSON.stringify(record)}\n`;
}

/**
 * Bounded sink for the orchestrator branch (DoD b, NVA-BUDGETROOT-1): one
 * marker file per session, keyed off the session's own transcript filename.
 * `existsSync` is checked before every write, so a session that makes 500
 * tool calls still produces exactly one file, not 500 -- the bound.
 */
function orchestratorMarkerPath(commonDir, transcriptPath) {
  const stem = typeof transcriptPath === "string" && transcriptPath.trim() !== ""
    ? basename(transcriptPath).replace(/\.jsonl$/u, "")
    : "unknown-session";
  return join(commonDir, "agent-pipeline", "dispatch-budget", "orchestrator-seen", `${stem}.json`);
}

function recordOrchestratorObservation(commonDir, record, dependencies) {
  const existsSyncFn = dependencies.existsSyncFn ?? existsSync;
  const mkdirSyncFn = dependencies.mkdirSyncFn ?? mkdirSync;
  const writeFileSyncFn = dependencies.writeFileSyncFn ?? writeFileSync;
  try {
    const path = orchestratorMarkerPath(commonDir, record.transcriptPath);
    if (existsSyncFn(path)) return; // already recorded once for this session -- the bound
    mkdirSyncFn(dirname(path), { recursive: true, mode: 0o700 });
    writeFileSyncFn(path, `${JSON.stringify(record, null, 2)}\n`, "utf8");
  } catch {
    // best-effort observability only -- never let a logging failure change the fail-open verdict
  }
}

/**
 * @param {object} input the PreToolUse hook payload (`tool_name`, `tool_input`, `transcript_path`, ...)
 * @param {object} [options]
 * @param {string} [options.rootDir] highest-precedence project-root override (tests only). Absent that,
 *   resolution mirrors the working siblings that already resolve a project root this way --
 *   `guard-lifecycle-ready.mjs` (`dependencies.projectDir ?? process.env.CLAUDE_PROJECT_DIR ?? process.cwd()`)
 *   and `guard-testpath.mjs` (`process.env.CLAUDE_PROJECT_DIR || process.cwd()`), both of which read
 *   `CLAUDE_PROJECT_DIR` -- the variable the host sets for hooks -- before falling back to the guard
 *   process's own `process.cwd()`. `guard-push.mjs`'s host-declared payload `cwd` (`declaredCwd`,
 *   `resolveShellCwd()`) is deliberately NOT part of this chain: that field answers a narrower question
 *   (the exact directory ONE push command executes in) which `guard-push.mjs`'s own
 *   `fallbackProjectDir()` -- its equivalent of a project-root resolver -- already excludes for the same
 *   reason ("never anchors the critical-proof boundary... to a declared push target"). `rootDir` here
 *   serves that same project-root role (locating the git common dir and an agent definition file), so it
 *   follows `fallbackProjectDir()`'s precedent rather than inventing a combined order no sibling uses.
 * @param {() => string} [options.nowFn] clock override (tests only)
 * @param {object} [options] also doubles as the dependency-injection bag for every helper above (tests only)
 */
/**
 * C28-CRITIC-TOIL (AC-108): a message to a running Critic is admitted only as the one generated resume text of its recorded grant. A free-text resume carried the prior round's verdict
 * to a stopped Critic (live, Codex and Claude greenfield runs) and the Critic then returned no schema verdict. Returns null (not a Critic's resume, or the exact generated text) or
 * the refusal. The recipient is a Critic only when its own counter says so; an unknown id is untouched. It runs BEFORE the orchestrator exemption, because a resume is sent by the
 * orchestrator. Claude fires this only where hooks.json matches the SendMessage tool name (the payload shape tool_input.to and message is assumed, not proven live).
 */
function criticResumeRefusal(input, commonDir, dependencies, rootDir) {
  const toolInput = input?.tool_input;
  const target = [toolInput?.to, toolInput?.agent_id, toolInput?.agentId, toolInput?.recipient].find((value) => typeof value === "string" && value !== "");
  if (!isValidGrantAgentId(target)) return null;
  const path = counterPath(commonDir, target);
  let counter;
  try {
    if (!(dependencies.existsSyncFn ?? existsSync)(path)) return null;
    counter = JSON.parse((dependencies.readFileSyncFn ?? readFileSync)(path, "utf8"));
  } catch { return null; }
  if (counter?.agentId !== target || !isCriticAgentType(counter?.agentType)) return null;
  const grant = readGrantedCalls(path, target, dependencies);
  // C33-CRR1: when the LAST recorded grant reason is exactly one code of the closed repair set, the one admitted text is the generated repair text of that grant, and only until the
  // Critic has acted on it (the `.announced` marker holds the repair digest once the notice rode a counted call); a repair grant never admits the ordinary resume text.
  const repairCode = grant.summary === null ? null : criticRepairCode(grant.summary.last.reason);
  const repairSpent = repairCode !== null && criticRepairSpent(path, target, grant.summary.digest, dependencies);
  const expected = grant.summary === null ? null
    : repairCode === null ? criticResumeText({ digest: grant.summary.digest })
      : repairSpent ? null : criticRepairText({ digest: grant.summary.digest, code: repairCode });
  const message = toolInput.message ?? toolInput.content ?? toolInput.text;
  if (expected !== null && message === expected) return null;
  // C73 G7a: the refusal prints the exact grant line (script, root, agent id, the headroom that is really left); the counter holds the cap the headroom is computed from. A counter without both caps prints none.
  const headroom = Number.isSafeInteger(counter.baseCalls) && Number.isSafeInteger(counter.maxTurns) ? Math.max(0, dispatchGrantHeadroom(counter.baseCalls, counter.maxTurns) - grant.calls) : 0;
  const grantLine = grantCommandLine({ scriptPath: join(resolveAgentPluginRoot(rootDir, dependencies), "scripts", "dispatch-budget-grant.mjs"), rootDir, agentId: target, headroom });
  return verdict(2, `BLOCKED (guard-dispatch-budget, plugin pipeline-core): ${criticResumeRefusalText({ agentId: target, expected, repairSpent, grantLine })}\n`);
}

/** C33-CRR1: whether the repair grant of this digest was already announced to the Critic (it acted on the repair), read from the `.announced` marker the grant notice writes. An unreadable marker means not spent. */
function criticRepairSpent(counterFilePath, agentId, digest, dependencies) {
  try {
    const marker = join(dirname(counterFilePath), "grants", `${agentId}.announced`);
    if (!(dependencies.existsSyncFn ?? existsSync)(marker)) return false;
    return String((dependencies.readFileSyncFn ?? readFileSync)(marker, "utf8")).trim().split(/\s+/u)[0] === digest;
  } catch { return false; }
}

/**
 * C28-CRITIC-TOIL (AC-108): a Critic never reads a path the correction-input bindings exclude (retained prior results, the project-state record, finding-disposition records; review
 * protocol 2.2). Live (Codex): a fresh Critic ran the range diff, the diff held an earlier review the bindings excluded, the Critic read it and had to abort. The refusal names the role
 * and the bindings file. Read, Grep and Glob are judged by their path, Bash by every word of the command (a `rev:path` word by its path part). Classification is the derivation's own
 * (lib/critic-correction-input-bindings.mjs), so no range lookup is needed. A command that names no excluded path is untouched: a range diff without pathspecs is a briefing matter
 * (the generated briefing carries a diff command with literal source paths).
 */
function criticReadRefusal(input, rootDir, dependencies) {
  const toolInput = input?.tool_input ?? {};
  const toolName = String(input?.tool_name ?? "");
  const words = toolName === "Bash" ? String(toolInput.command ?? toolInput.CommandLine ?? "").split(/\s+/u)
    : [toolInput.file_path, toolInput.path, toolInput.pattern].filter((value) => typeof value === "string");
  const root = String(rootDir ?? "").replaceAll("\\", "/").replace(/\/+$/u, "");
  let calibration = null;
  for (const name of CALIBRATION_PATHS) {
    try { calibration = JSON.parse((dependencies.readFileSyncFn ?? readFileSync)(join(rootDir, ...name.split("/")), "utf8")); break; } catch { /* the next calibration location, or none */ }
  }
  for (const word of words) {
    let rel = word.replace(/^["']|["']$/gu, "").replaceAll("\\", "/");
    const revision = /^[0-9A-Za-z._~^@{}-]{2,}:(?!\/)(.+)$/u.exec(rel);
    if (revision !== null) rel = revision[1];
    if (root !== "" && rel.toLowerCase().startsWith(`${root.toLowerCase()}/`)) rel = rel.slice(root.length + 1);
    rel = rel.replace(/^(?:\.\/)+/u, "");
    if (rel === "" || rel.startsWith("-") || rel.startsWith("/") || rel.split("/").includes("..")) continue;
    const role = criticExcludedRole(rel, calibration) ?? criticExcludedRole(`${rel}/`, calibration);
    if (role !== null) {
      return verdict(2, `BLOCKED (guard-dispatch-budget, plugin pipeline-core): CRITIC-READ-EXCLUDED-BY-BINDING: ${rel} is a ${role}, a path the correction-input-bindings file of a Critic range excludes. Never read it: verify its blob SHA-256 and mode from the correction-input-bindings file instead, and review only the literal source paths of your briefing.\n`);
    }
  }
  return null;
}

export function evaluateDispatchBudgetGuard(input, options = {}) {
  if (!observeGovernanceScope({ rootDir: options.rootDir ?? process.env.CLAUDE_PROJECT_DIR ?? process.cwd() }).requiresEnforcement) return verdict(0);
  const rootDir = options.rootDir ?? process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
  const nowFn = options.nowFn ?? (() => new Date().toISOString());
  const rawTranscriptPath = input?.transcript_path;

  const identity = dispatchBudgetCallerIdentity(input);
  const commonDir = (options.resolveGitCommonDirFn ?? resolveGitCommonDir)(rootDir, options);

  if (commonDir === null) {
    // No guard-owned location survives to write to -- see the Fail-open-but-visible
    // doc block above. Fail open, but say so on stderr rather than silently.
    return verdict(0, observationLine({
      branch: "common-dir-unresolved", identityKind: identity.kind,
      root: rootDir, commonDir: null, transcriptPath: rawTranscriptPath, at: nowFn(),
    }));
  }

  if (String(input?.tool_name ?? "") === "SendMessage") {
    const resumeRefusal = criticResumeRefusal(input, commonDir, options, rootDir);
    if (resumeRefusal !== null) return resumeRefusal;
  }

  if (identity.kind === "orchestrator") {
    recordOrchestratorObservation(commonDir, {
      branch: "orchestrator", root: rootDir, commonDir, transcriptPath: rawTranscriptPath, at: nowFn(),
    }, options);
    // C29e T10: every N-th orchestrator call carries the parallel reminder as context only (no permission decision).
    const every = (options.parallelReminderEveryFn ?? readParallelReminderEvery)(rootDir);
    if (tickParallelReminder({ commonDir, transcriptPath: rawTranscriptPath, every }, options)) {
      return { exitCode: 0, stderr: "", stdout: parallelReminderPreToolUseStdout() };
    }
    return verdict(0); // never limited, by construction
  }

  // Grant store: orchestrator-only. Any non-orchestrator identity (resolved subagent,
  // partial or malformed identity) touching it is refused before anything is counted.
  if (touchesGrantStore(input)) {
    return grantRefused({ agentId: identity.agentId ?? "unresolved", agentType: identity.agentType ?? "unresolved" });
  }
  if (touchesModelExceptionStore(input)) {
    return modelExceptionRefused({ agentId: identity.agentId ?? "unresolved", agentType: identity.agentType ?? "unresolved" });
  }

  // C68 D13 (A5): a write that names the browser-verifier type but carries no usable agent id cannot be tied to a briefing, so it is refused before the fail-open branches below.
  if ((identity.kind === "unresolved" || identity.kind === "invalid-identity") && isBrowserVerifierAgentType(input?.agent_type) && WRITE_TOOLS.includes(String(input?.tool_name ?? ""))) {
    return browserVerifierWriteConfined({ agentId: identity.agentId ?? "unresolved", agentType: input.agent_type });
  }

  if (identity.kind === "unresolved") {
    recordUnresolved(commonDir, {
      ...identity, branch: "unresolved-identity", root: rootDir, commonDir, transcriptPath: rawTranscriptPath, sessionId: input?.session_id, at: nowFn(),
    }, options);
    return verdict(0);
  }

  if (identity.kind === "invalid-identity") {
    // pipeline.dispatch-budget-invalid-identity-fails-closed (2026-08-29,
    // NVA-R7-INVALIDIDENTITY): before this branch existed, a present-but-
    // unusable transcript_path fell through to resolveMaxTurns() with the
    // FIXED sentinel agentType (INVALID_TRANSCRIPT_PATH_SENTINEL_AGENT_TYPE),
    // which never resolves (no agent definition file is ever named
    // "unattested-invalid-transcript-path"), routing into the SAME
    // recordUnresolved(...) call as a genuinely ambiguous identity -- kind
    // "unresolved", branch "max-turns-unresolved", reason
    // "max-turns-unresolvable". That reason is actively misleading: it reads
    // exactly like "we resolved a real subagent identity but its agentType
    // has no definition file", when what actually happened is the identity
    // itself was never resolved at all. This is the concrete shape of
    // "discards information" from the backlog finding -- not merely that the
    // call was admitted, but that the record of it actively obscured what
    // was detected.
    //
    // Chosen behaviour: keep admitting the call (exitCode 0, unchanged) but
    // record it under its OWN branch and the identity's TRUE reason, never
    // silently merged into -- or made to look like -- a resolved-but-
    // undefined agent type. "Fails closed" here closes the OBSERVABILITY
    // gap, not the gate: a budget/turn-counting guard blocking every tool
    // call outright (Read included) on an unreadable identity is a much
    // heavier, disproportionate act for a mechanism whose entire job is
    // counting turns, not gating authority -- and it would directly
    // contradict this file's own "Fail-open-but-visible" design (a guard
    // that fails closed on its own confusion halts every dispatch in the
    // repository), a design this specific identity shape does not
    // invalidate: a present-but-not-absolute transcript_path is still, from
    // THIS guard's narrow budget-counting purpose, an identity it cannot
    // attribute a working cap to, however positively detected the
    // malformation is. Unconditional denial was rejected for a second,
    // independent reason: it would strand a flagged dispatch with no route
    // left to even write its own evidence/dispatch-record-*.json, unlike the
    // sibling guard-lifecycle-ready.mjs receipt gate's unconditional
    // "deny-no-receipt" (which this guard deliberately does NOT copy) --
    // that gate's job is a binary readiness attestation with no notion of a
    // "closing act" to protect, so full denial costs it nothing equivalent.
    // Never touches the real per-agentId counter file for this identity: the
    // sentinel agentId is FIXED and shared across every invalid-identity
    // occurrence session-wide, so loading/saving a counter keyed on it would
    // create one shared, racy file across unrelated dispatches instead of
    // the one-counter-file-per-real-dispatch invariant the rest of this
    // guard relies on.
    recordUnresolved(commonDir, {
      ...identity, branch: "invalid-identity", root: rootDir, commonDir, transcriptPath: rawTranscriptPath, at: nowFn(),
    }, options);
    return verdict(0);
  }

  // C68 D13 (A5): a running browser-verifier writes only the Report path of its briefing. Ahead of the budget on purpose: the confinement does not depend on a resolvable turn limit.
  if (isBrowserVerifierAgentType(identity.agentType) && writesOutsideBrowserVerifierReport(input, rootDir, identity, options)) {
    return browserVerifierWriteConfined({ agentId: identity.agentId, agentType: identity.agentType });
  }

  const maxTurns = (options.resolveMaxTurnsFn ?? resolveMaxTurns)(identity.agentType, rootDir, options);
  if (maxTurns === null) {
    recordUnresolved(commonDir, {
      kind: "unresolved", reason: "max-turns-unresolvable", agentId: identity.agentId, agentType: identity.agentType,
      branch: "max-turns-unresolved", root: rootDir, commonDir, transcriptPath: rawTranscriptPath, sessionId: input?.session_id, at: nowFn(),
    }, options);
    return verdict(0);
  }

  const contract = (options.dispatchBudgetContractForRoleFn ?? dispatchBudgetContractForRole)(identity.agentType, budgetContractOptions(rootDir, options));
  const path = counterPath(commonDir, identity.agentId);
  const existsSyncFn = options.existsSyncFn ?? existsSync;
  let baseCalls = dispatchWorkingCap(maxTurns);
  let counter;
  if (contract.applicable) {
    if (contract.maxTurns !== maxTurns) {
      return invalidBudgetInputBlocked({ agentId: identity.agentId, agentType: identity.agentType, reason: "budget-tier-max-turns-conflict" });
    }
    const lockPath = `${path}.binding.lock`;
    // A hook-level stub short-circuits the wait; otherwise parallel tool calls of this one agent wait (bounded) for the lock.
    const acquired = (options.acquireDispatchBudgetCounterLockFn ?? acquireDispatchBudgetCounterLockWithWait)(lockPath, options);
    if (acquired.status !== "acquired") {
      const reason = counterLockRefusalReason(acquired);
      return acquired.code === "counter-lock-timeout"
        ? counterLockTimeoutBlocked({ agentId: identity.agentId, agentType: identity.agentType, reason })
        : invalidBudgetInputBlocked({ agentId: identity.agentId, agentType: identity.agentType, reason });
    }
    try {
      options.afterCounterLockAcquiredFn?.();
      if (existsSyncFn(path)) {
        counter = loadCounter(path, {}, options);
        baseCalls = counter.baseCalls;
      } else {
        const parent = (options.resolveParentDispatchToolUseIdFn ?? resolveParentDispatchToolUseId)(input, identity, options);
        if (parent.status !== "prepared") {
          return invalidBudgetInputBlocked({ agentId: identity.agentId, agentType: identity.agentType, reason: parent.code });
        }
        const pendingContext = { commonDir, toolUseId: parent.toolUseId, agentType: identity.agentType };
        const pending = (options.resolvePendingDispatchBudgetBindingFn ?? resolvePendingDispatchBudgetBinding)(pendingContext, options);
        if (pending.status !== "prepared") {
          return invalidBudgetInputBlocked({ agentId: identity.agentId, agentType: identity.agentType, reason: pending.code });
        }
        if (pending.binding.maxTurns !== maxTurns) {
          return invalidBudgetInputBlocked({ agentId: identity.agentId, agentType: identity.agentType, reason: "pending-binding-tier-conflict" });
        }
        baseCalls = pending.binding.baseCalls;
        const workingCap = Math.min(baseCalls, dispatchWorkingCap(maxTurns));
        const initialized = initializeBoundCounter(path, {
          agentId: identity.agentId, agentType: identity.agentType, maxTurns, baseCalls, workingCap,
          ...(pending.binding.commitMode === NATIVE_HOST_COMMIT_MODE ? { commitMode: NATIVE_HOST_COMMIT_MODE } : {}),
        }, { ...pendingContext, binding: pending.binding }, options);
        if (initialized.status !== "prepared") {
          return invalidBudgetInputBlocked({ agentId: identity.agentId, agentType: identity.agentType, reason: initialized.code });
        }
        counter = initialized.counter;
      }
      return advanceCounter({ path, counter, identity, maxTurns, baseCalls, rootDir, input, nowFn, dependencies: options });
    } finally {
      (options.releaseDispatchBudgetCounterLockFn ?? releaseDispatchBudgetCounterLock)(acquired.lock, options);
    }
  }
  // Non-budgeted role: small-role lane when maxTurns leaves no working cap (see smallRolePolicyMaxTurns).
  const policyMaxTurns = smallRolePolicyMaxTurns(maxTurns) ?? maxTurns;
  if (policyMaxTurns !== maxTurns) baseCalls = maxTurns - CLOSING_ALLOWANCE;
  const workingCap = Math.min(baseCalls, dispatchWorkingCap(policyMaxTurns));
  counter ??= loadCounter(path, {
    agentId: identity.agentId, agentType: identity.agentType, maxTurns, baseCalls, workingCap,
  }, options);
  return advanceCounter({ path, counter, identity, maxTurns, baseCalls, rootDir, input, nowFn, dependencies: options, policyMaxTurns });
}

if (LAUNCHED_AS_HOOK) {
  let raw = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => { raw += chunk; });
  process.stdin.on("end", () => {
    let input;
    try {
      input = JSON.parse(raw || "{}");
    } catch {
      process.exit(0); // malformed hook input is not this guard's decision to make -- fail open
      return;
    }
    const result = evaluateDispatchBudgetGuard(input);
    if (result.stderr) process.stderr.write(result.stderr);
    // Flush stdout before exiting: process.exit() can truncate a pending pipe write.
    if (result.stdout) process.stdout.write(result.stdout, () => process.exit(result.exitCode));
    else process.exit(result.exitCode);
  });
} else if (LAUNCH_UNDETERMINED) {
  process.stderr.write("BLOCKED (guard-dispatch-budget, plugin pipeline-core): GUARD-LAUNCH-UNDETERMINED: neither import.meta.main nor the script path says whether this file was started as a hook; it refuses instead of exiting 0 without judging.\n");
  process.exit(2);
}

/** The current native host has no authenticated cross-process launch carrier. */
export function withCurrentDispatchBudgetLaunchContext(callback) {
  // Unit activation deliberately cannot enter this production namespace.
  return launchFailure("DBLO-CURRENT-HOST-UNAVAILABLE", "unavailable");
}

/** A unit-only owner: all authority premises come from genuine local producers. */
export function createControlledDispatchBudgetLaunchOwner(input = {}) {
  if (!launchExact(input, ["taskRoot", "pluginRoot", "baseCalls"]) || !Number.isSafeInteger(input.baseCalls) || input.baseCalls < 1) throw launchError("DBLO-UNIT-CONSTRUCTION");
  const { taskRoot, pluginRoot, baseCalls } = input;
  let rootDir, commonDir;
  try {
    launchPhysical(taskRoot, true);
    launchPhysical(pluginRoot, true);
    if (!taskRoot.split(sep).includes("scratch") || taskRoot.split(sep).includes(".git")) throw launchError("DBLO-UNIT-CONSTRUCTION");
    const maxTurns = readAgentMaxTurns("pipeline-core:critic", pluginRoot);
    const bound = bindDispatchBudget({ prompt: `- Tool budget: ${baseCalls} tool uses`, maxTurns, applicable: dispatchBudgetContractForRole("pipeline-core:critic", { pluginRoot }).applicable });
    if (bound.status !== "prepared") throw launchError(bound.code);
    rootDir = mkdtempSync(join(taskRoot, "dispatch-owner-"));
    const git = (args) => execFileSync("git", args, { cwd: rootDir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    git(["init", "--quiet"]);
    commonDir = resolveGitCommonDir(rootDir);
    if (commonDir === null || commonDir !== join(rootDir, ".git")) throw launchError("DBLO-UNIT-CONSTRUCTION");
    const governance = createGovernanceScopeController({ hostStateRoot: join(rootDir, ".unit-governance-host") });
    const plan = governance.planDecision({ rootDir, decision: "enroll", by: "synthetic-dispatch-budget-unit" });
    const enrolled = governance.applyDecision(plan, { activate: true, planSha256: plan.planSha256 });
    if (!enrolled.requiresEnforcement || !observeGovernanceScope({ rootDir }).requiresEnforcement) throw launchError("DBLO-UNIT-CONSTRUCTION");
    const agentId = `unit-${randomUUID()}`;
    const toolUseId = `unit-dispatch-${randomUUID()}`;
    const transcript = join(rootDir, ".unit-dispatch", "session.jsonl");
    const meta = join(rootDir, ".unit-dispatch", "session", "subagents", `agent-${agentId}.meta.json`);
    mkdirSync(dirname(meta), { recursive: true, mode: 0o700 });
    writeFileSync(meta, `${JSON.stringify({ agentType: "pipeline-core:critic", description: "controlled unit owner", toolUseId, spawnDepth: 1 })}\n`, { flag: "wx", mode: 0o600 });
    const pending = persistPendingDispatchBudgetBindings({ commonDir, toolUseId, bindings: [{ agentType: "pipeline-core:critic", baseCalls, maxTurns, effectiveCap: bound.effectiveCap }] });
    if (pending.status !== "prepared") throw launchError(pending.code);
    const childInput = Object.freeze({ agent_id: agentId, agent_type: "pipeline-core:critic", transcript_path: transcript,
      session_id: "controlled-unit-session", tool_name: "Read", tool_input: Object.freeze({ file_path: join(rootDir, "unit-public.txt") }) });
    const produced = evaluateDispatchBudgetGuard(childInput, { rootDir, pluginRoot });
    const paths = Object.freeze({ counter: counterPath(commonDir, agentId), pending: pending.path, grant: grantPath(counterPath(commonDir, agentId), agentId), meta });
    const initial = launchRead(paths.counter);
    if (produced.exitCode !== 0 || initial === null || JSON.parse(initial.bytes.toString("utf8")).count !== 1 || launchRead(paths.pending) !== null) throw launchError("DBLO-UNIT-CONSTRUCTION");
    const owner = { rootDir, commonDir, pluginRoot, agentId, toolUseId, baseCalls, maxTurns, paths, childInput,
      invalid: false, active: null, interleave: null, interleaveActive: false, metaSnapshot: launchRead(meta),
      rootIdentity: launchDirectoryIdentity(launchPhysical(rootDir, true)), commonIdentity: launchDirectoryIdentity(launchPhysical(commonDir, true)) };
    // Directory entries may change as genuine fixtures are published. Device/inode/mode stay bound.
    owner.repositoryFingerprint = launchHash(launchCanonical({ root: rootDir, commonDir, rootIdentity: owner.rootIdentity, commonIdentity: owner.commonIdentity }));
    owner.dispatchBindingSha256 = launchHash(launchCanonical({ agentId, toolUseId, baseCalls, maxTurns, effectiveCap: bound.effectiveCap, metaSha256: launchHash(owner.metaSnapshot.bytes) }));
    const hostDispatchContext = Object.freeze(Object.create(null));
    const orchestrator = Object.freeze(Object.create(null));
    owner.orchestrator = orchestrator;
    launchOwners.set(hostDispatchContext, owner);
    launchOwners.set(orchestrator, owner);
    const orchestratorInput = Object.freeze({ transcript_path: transcript, session_id: "controlled-unit-session", tool_name: "Read", tool_input: {} });
    const actualOrchestrator = evaluateDispatchBudgetGuard(orchestratorInput, { rootDir, pluginRoot });
    if (dispatchBudgetCallerIdentity(orchestratorInput).kind !== "orchestrator" || actualOrchestrator.exitCode !== 0) throw launchError("DBLO-UNIT-CONSTRUCTION");
    owner.orchestratorBindingSha256 = launchHash(launchCanonical({ repositoryFingerprint: owner.repositoryFingerprint, identityKind: "orchestrator", agentIdPresent: false, agentTypePresent: false }));
    launchLockAbsent(owner);
    return Object.freeze({
      rootDir, hostDispatchContext, paths,
      advanceWorkingCalls(n) {
        if (owner.invalid) throw launchError("DBLO-HANDLE-INVALID");
        if (!Number.isSafeInteger(n) || n < 1) throw launchError("DBLO-UNIT-CONSTRUCTION");
        const results = [];
        for (let i = 0; i < n; i += 1) { const result = evaluateDispatchBudgetGuard(childInput, { rootDir, pluginRoot }); results.push(result); if (result.exitCode !== 0) break; }
        return results;
      },
      grantWorkingCalls(request) {
        if (owner.invalid) throw launchError("DBLO-HANDLE-INVALID");
        if (!launchExact(request, ["extra", "reason", "grantedAt"])) throw launchError("DBLO-UNIT-CONSTRUCTION");
        const acquired = acquireDispatchBudgetCounterLockWithWait(`${paths.counter}.binding.lock`);
        if (acquired.status !== "acquired") throw launchError(acquired.code);
        try {
          const before = launchRead(paths.grant, 32768);
          let record = null;
          if (before !== null) { try { record = JSON.parse(before.bytes.toString("utf8")); } catch { throw launchError("grant-record-shape"); } }
          const appended = appendGrant({ record, agentId, ...request });
          if (!appended.ok) throw launchError(appended.code);
          mkdirSync(dirname(paths.grant), { recursive: true, mode: 0o700 });
          const temporary = `${paths.grant}.${randomUUID()}.tmp`;
          try {
            writeFileSync(temporary, `${JSON.stringify(appended.record, null, 2)}\n`, { flag: "wx", mode: 0o600 });
            if (!launchSame(before, launchRead(paths.grant, 32768))) throw launchError("DBLO-SNAPSHOT-DRIFT");
            renameSync(temporary, paths.grant);
            const retained = JSON.parse(launchRead(paths.grant, 32768).bytes.toString("utf8"));
            if (launchCanonical(retained) !== launchCanonical(appended.record) || !validateGrantRecord(retained, agentId).ok) throw launchError("DBLO-SNAPSHOT-DRIFT");
            return retained;
          } finally { try { unlinkSync(temporary); } catch (error) { if (error?.code !== "ENOENT") throw error; } }
        } finally { releaseDispatchBudgetCounterLock(acquired.lock); }
      },
      readObservation() { return readOwnedDispatchBudgetLaunchObservation({ rootDir, hostDispatchContext }); },
      snapshot() { return launchSnapshot(owner); },
      withLaunchContext(callback) { return launchActivate(owner, hostDispatchContext, callback); },
      withOrchestratorContext(callback) { return launchActivate(owner, orchestrator, callback); },
      withOwnedSnapshotInterleave(mutate, operation) {
        if (owner.invalid) throw launchError("DBLO-HANDLE-INVALID");
        if (owner.interleaveActive || typeof mutate !== "function" || mutate.constructor?.name === "AsyncFunction") throw launchError("DBLO-UNIT-LIFETIME");
        owner.interleaveActive = true; owner.interleave = mutate;
        try { return launchSync(operation); }
        finally { owner.interleave = null; owner.interleaveActive = false; }
      },
      invalidate() { owner.invalid = true; },
    });
  } catch (error) {
    if (error?.code?.startsWith("DBLO-") || error?.code?.startsWith("DBB-")) throw error;
    throw launchError("DBLO-UNIT-CONSTRUCTION");
  }
}
