// SPDX-License-Identifier: SUL-1.0
import { withSourceOwnedNativeConcurrentCommit, NATIVE_GOLDFISH_SUBAGENT_STOP_COMPLETION_ROUTE, nativeGoldfishHostStateInternals } from "./native-goldfish-host-state.mjs";
import { validateNativeGoldfishFinal, NATIVE_GOLDFISH_RETURN_SCHEMA } from "./native-goldfish-host-return.mjs";
import { nativeManagedDigest, nativeManagedFault, nativeManagedRepository, nativeManagedCurrentOwner, nativeManagedSourceRef, readNativeManagedSource, readNativeManagedInventory, nativeManagedRegistryPresent, nativeManagedAssociation } from './native-managed-authority-support.mjs';
import { inspectSignedDescriptorCustodyRepository } from './worktree-lifecycle.mjs';
import { HOST_STOP_RESERVE_MS, declaredStopTimeoutMs, hostCommitLanded, completeNativeGoldfishAuthority, prepareNativeGoldfishAuthorityTerminal, retryWhileSessionAuthorityLockHeld, nativeStopWaitBudgetMs, sessionAuthorityLockFacts, withNativeStopReadMemo } from './native-goldfish-host-state.mjs';
import { admissionProgress } from './admission-progress.mjs';
import { readNativeGoldfishHostObservation } from './native-goldfish-host-observation.mjs';
import { constants, lstatSync, openSync, fstatSync, readFileSync, closeSync, writeSync, fsyncSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { parseStrictJson } from './governance-event.mjs';
/** Host-owned Claude/Codex Goldfish completion: validate, commit, receipt, then v4 record. */
import { realpathSync } from "node:fs";
import { mkdirSync as stopMkdir, writeFileSync as stopWrite, unlinkSync as stopUnlink, readdirSync as stopReaddir, readFileSync as stopRead } from "node:fs";
import { createHash as stopHash } from "node:crypto";
import { resolve, dirname, isAbsolute, join } from "node:path";
import { AGY_HOST_COMMIT_BASELINE_SCHEMA, agyHostGitEnvironment, assessAgyHostCommit, assessSourceOwnedNativeHostCommit, declaredRedEvidencePaths, NATIVE_CONCURRENT_HOST_COMMIT_BASELINE_SCHEMA, retryTransientHostCommit, sanitizeHostCommitDrift } from "./agy-host-commit-admission.mjs";
import { commitAdmittedNativeGoldfishReturn } from "./agy-host-commit-execution.mjs";
import { CRITIC_REQUIRED_SCHEMA, criticDecisionPathFinding, validateCriticDecision } from "./critic-skip-decision.mjs";
import { OUTCOME_CLASSIFICATION_SCHEMA, validateDispatchRecord } from "./dispatch-record.mjs";
import { testFirstBriefedFromBinding } from "./dispatch-briefing-build.mjs";
import { bindNativeCodexStart, readNativeCodexPending, readNativeGoldfishPending, readNativeGoldfishPrepareFailure } from "./native-goldfish-host-state.mjs";
import { draftNativeGoldfishHostObservation, nativeAuthoredRecordBytes,
  persistNativeGoldfishHostObservation } from "./native-goldfish-host-observation.mjs";
import { observeClaudeGoldfishReturn, observeCodexGoldfishReturn } from "./native-goldfish-host-return.mjs";
import { clearNativeGoldfishReleasePending, listNativeGoldfishReleasePending, lostReleaseHooks, readNativeGoldfishStopOutcome, releasePendingIsFinishable, writeNativeGoldfishReleasePending } from "./native-goldfish-stop-outcome.mjs";
import { resolveGitCommonDir } from "./po-key-directory.mjs";
import { inspectNativeGoldfishDispatchAttempt, bindNativeGoldfishDispatchAttempt, writeNativeGoldfishAttemptTerminalAssociation, writeHostObservedNativeGoldfishDispatchRecord } from "./dispatch-record-write-core.mjs";

function fail(code, status = "recovery-required") { return { status, code, commit: null, record: null }; }
// PF-70: a thrown refusal carries its slug reason (e.g. selected-state-invalid-json); only that bounded slug travels, never a message or path.
// C73 G12a (3): the registry's own reason is `<producer>:namespace-drift`, so the colon belongs to the slug alphabet (the record readers, `detailSlug`, already admit it).
function causeReason(error) { return typeof error?.reason === "string" && /^[a-z0-9][a-z0-9.:-]{0,95}$/u.test(error.reason) ? error.reason : null; }
// E5: when the cause is a held registry lock, the bounded holder facts travel with the failure (and into the stop-failure record).
function failAt(stage, error, fallback, waitedMs = null) {
  const lock = sessionAuthorityLockFacts(error, { waitedMs: waitedMs ?? error?.lock?.waitedMs ?? null });
  return { ...fail(error?.code ?? fallback), stage, causeReason: causeReason(error), ...(lock ? { lock } : {}) };
}
function physicalRoot(value) {
  try { return realpathSync(resolve(value)); } catch { return null; }
}

// C66 TM (toil T34b, PO tile 2026-11-26 "wait instead of refuse"): the time one stop has is the timeout its hook declares, read from the hook registration itself
// (hooks.json / codex-hooks.json), never copied into a second number. HOST_STOP_RESERVE_MS is kept back at the end for the stop's own failure record and message
// (the same margin as the 240 s stop-wait ceiling of native-goldfish-host-state-part-1.mjs inside the 300 s timeout, and the 30 s the hook keeps after the
// integration step). A host commit runs under HOST_COMMIT_BUDGET_SHARE of what is left when it starts; the rest is for the writes after it, which take the lock again.
// C66 TM2: HOST_STOP_RESERVE_MS and declaredStopTimeoutMs are defined once in native-goldfish-host-state-part-1.mjs (which the stop-wait bounds derive from, and which has no
// dependency on this module) and re-exported here under the names TM introduced.
export { HOST_STOP_RESERVE_MS, declaredStopTimeoutMs };
export const HOST_COMMIT_BUDGET_SHARE = 0.5;
const HOST_COMMIT_FLOOR_MS = 1_000;
const HOST_COMMIT_GRACE_MS = 5_000; // the few quick git reads that follow a timed-out call (HEAD, the index) still need to run to say what the timeout left

/** The longest one host commit can hold the registry lock: its share of a whole stop, or null when the hook declares no timeout. The briefing build waits this long. */
export function hostCommitHoldBoundMs({ runner = "claude", event = "SubagentStop", timeoutMs = declaredStopTimeoutMs(runner, event) } = {}) {
  return Number.isSafeInteger(timeoutMs) && timeoutMs > HOST_STOP_RESERVE_MS ? Math.floor((timeoutMs - HOST_STOP_RESERVE_MS) * HOST_COMMIT_BUDGET_SHARE) : null;
}

/**
 * Waits for a registry lock like retryWhileSessionAuthorityLockHeld, and for a LIVE holder (the lock refusal names the owner: usually a second stop that is
 * committing under the lock) keeps waiting after that bound for as long as the hook has left (`hookLeftMs`, null without a declared timeout). Any other
 * owner, an explicit wait budget and a refusal raised after the callback ran keep the plain bound; nothing is repeated once the callback ran.
 */
function waitForLockHolder(attempt, options, { explicitBudget, hookLeftMs }) {
  const ran = { value: false };
  const tracked = (entered) => { try { return attempt(entered); } finally { if (entered.value) ran.value = true; } };
  const cap = explicitBudget ? null : hookLeftMs();
  try { return retryWhileSessionAuthorityLockHeld(tracked, cap === null ? options : { ...options, budgetMs: Math.min(options.budgetMs, cap) }); }
  catch (error) {
    if (cap === null || ran.value || error?.code !== "SDC-LOCK-HELD" || error?.lock?.owner !== "live") throw error;
    const more = hookLeftMs();
    if (!(more > 0)) throw error;
    return retryWhileSessionAuthorityLockHeld(tracked, { ...options, budgetMs: more });
  }
}

/** A spawnSync for the host commit that ends every git call at one deadline and, past it, the git process group (a hook the commit started must not outlive it). */
function deadlineBoundSpawn(limitMs) {
  const deadline = Date.now() + limitMs, state = { timedOut: false };
  const spawn = (command, args, options = {}) => {
    const timeout = state.timedOut ? HOST_COMMIT_GRACE_MS : Math.max(1, deadline - Date.now());
    const result = spawnSync(command, args, { ...options, timeout: Math.min(options.timeout ?? timeout, timeout), ...(process.platform === "win32" ? {} : { detached: true }) });
    if (result.error?.code === "ETIMEDOUT" && !state.timedOut) {
      state.timedOut = true;
      if (process.platform !== "win32" && Number.isSafeInteger(result.pid)) { try { process.kill(-result.pid, "SIGKILL"); } catch { /* nothing of the group is left */ } }
    }
    return result;
  };
  return { spawn, state };
}

// The observation receipt is keyed by dispatchId + the NEW host commit, which a replayed stop cannot know, so "already
// committed" is a scan of the private receipts for this dispatch, candidate and launching call. An unreadable private
// directory fails closed (treated as consumed); a corrupt single entry is never a match (the HEAD == candidate admission
// remains the backstop behind this scan).
function subagentStopAlreadyObserved({ commonDir, state }) {
  let names;
  try { names = readdirSync(nativeGoldfishHostStateInternals.privateDirectory(commonDir, false)); } catch { return true; }
  for (const name of names) {
    if (!name.startsWith("observation-claude-") || !name.endsWith(".json")) continue;
    try {
      const { value } = nativeGoldfishHostStateInternals.readPrivate(commonDir, name);
      if (value?.runner === "claude" && value.dispatchId === state.binding.dispatchId
        && value.candidateCommit === state.binding.candidateCommit && value.toolUseId === state.toolUseId) return true;
    } catch { /* corrupt private evidence is never a match */ }
  }
  return false;
}

/** C73 G1: whether the stop outcome of this dispatch, written at or after `sinceMs`, already records a host commit (a replayed stop is then no second delivery). Any fault reads as "no". */
function hostCommitRecordedFor(commonDir, dispatchId, sinceMs) {
  try { const s = typeof dispatchId === "string" && readNativeGoldfishStopOutcome({ commonDir, dispatchId, after: new Date(sinceMs).toISOString() })?.status; return s === "authored-commit-recorded" || s === "no-op-recorded"; } catch { return false; }
}

// Claude SubagentStop completion of an explicit background dispatch (completionRoute "subagent-stop"). The stop input
// carries no tool_use_id, so the launching call is resolved from the child's own meta file, exactly as
// resolveParentDispatchToolUseId does in hooks/guard-dispatch-budget.mjs (re-stated here: lib never imports hooks).
const SUBAGENT_STOP_ASSURANCE = "host-observed-subagent-stop-correlation-model-not-observed";
const GOLDFISH_AGENT_TYPES = new Set(["goldfish-implementor", "goldfish-mechanic", "goldfish-deep"]);
const normalizedAgentType = (value) => typeof value !== "string" ? null
  : value.startsWith("pipeline-core:") ? value.slice("pipeline-core:".length) : value;

function resolveSubagentStopToolUseId(input) {
  const transcriptPath = input.transcript_path;
  if (typeof transcriptPath !== "string" || !isAbsolute(transcriptPath) || !transcriptPath.endsWith(".jsonl")) return null;
  const agentId = input.agent_id;
  if (typeof agentId !== "string" || agentId.trim() === "" || agentId.includes("/") || agentId.includes("\\")) return null;
  let meta;
  try { meta = JSON.parse(readFileSync(join(transcriptPath.slice(0, -".jsonl".length), "subagents", `agent-${agentId}.meta.json`), "utf8")); }
  catch { return null; }
  if (!Number.isFinite(meta?.spawnDepth) || meta.spawnDepth < 1
    || normalizedAgentType(meta.agentType) !== normalizedAgentType(input.agent_type)
    || typeof meta.toolUseId !== "string" || meta.toolUseId.trim() === "") return null;
  return meta.toolUseId;
}

/**
 * E1 (candidate 19): why the pending state could not be read at a stop. `readNativeGoldfishPending` answers every read failure with one code and the
 * underlying error as `reason`; the stop dropped that reason, so a pending state that was never written and one that exists but could not be read (a
 * private-path check, a Windows ACL fault) looked identical. The reason now travels, scrubbed of every path-like token and bounded, into the stop-failure
 * record. Diagnostic only; it changes no admission.
 * @returns {string|null}
 */
function pendingReadReason(pending) {
  const code = typeof pending?.code === "string" && /^[A-Z0-9-]{1,40}$/u.test(pending.code) ? pending.code : "NGHS-PENDING-MISSING";
  const cause = boundedErrorMessage({ message: typeof pending?.reason === "string" ? pending.reason : "" });
  return cause ? `${code}: ${cause}` : code;
}

// Any child that is not a known Goldfish role, has no usable meta file, names no pending dispatch, or belongs to a
// foreground (PostToolUse-completed) state is simply not this route's: the caller reports a silent not-applicable.
function readSubagentStopPending({ commonDir, input }) {
  const agentType = normalizedAgentType(input.agent_type);
  if (!GOLDFISH_AGENT_TYPES.has(agentType)) return { ok: false, code: "NGHF-NOT-APPLICABLE" };
  const toolUseId = resolveSubagentStopToolUseId(input);
  if (toolUseId === null) return { ok: false, code: "NGHF-STOP-UNRESOLVED" };
  const pending = readNativeGoldfishPending({ commonDir, runner: "claude", sessionId: input.session_id, correlationId: toolUseId });
  if (!pending.ok) return { ok: false, code: "NGHF-PENDING-UNAVAILABLE", reason: pendingReadReason(pending), ...(pending.lock ? { lock: pending.lock } : {}) };
  if (pending.state.completionRoute !== NATIVE_GOLDFISH_SUBAGENT_STOP_COMPLETION_ROUTE
    || pending.state.binding?.agentType !== agentType) return { ok: false, code: "NGHF-NOT-SUBAGENT-STOP-ROUTE" };
  return { ok: true, pending };
}

// PF-61: the current Claude runtime ends a background child with a tool call named SubagentHandback whose input is
// {"message": <the contract>}; SubagentStop then carries no usable last_assistant_message. The contract is read ONLY from
// the LAST SubagentHandback tool_use of the LAST assistant record of the child's own transcript, which sits beside the
// meta file this route already trusts: <transcript_path without .jsonl>/subagents/agent-<agent_id>.jsonl. The read is
// bounded, refuses a symlink and any path whose real location differs from that exact place, and fails closed on a
// corrupt line. The message is then validated by the same validator against the same binding as any other final.
const SUBAGENT_HANDBACK_TOOL = "SubagentHandback";
const SUBAGENT_HANDBACK_MAX_BYTES = 8 * 1024 * 1024;
const SUBAGENT_HANDBACK_UNSAFE = "NGHR-CLAUDE-STOP-HANDBACK-UNSAFE";
export function readSubagentHandbackMessage(input) {
  const unsafe = { ok: false, code: SUBAGENT_HANDBACK_UNSAFE };
  const none = { ok: false, code: "NGHR-CLAUDE-STOP-NO-HANDBACK" };
  const transcriptPath = input.transcript_path;
  const agentId = input.agent_id;
  if (typeof transcriptPath !== "string" || !isAbsolute(transcriptPath) || !transcriptPath.endsWith(".jsonl")
    || typeof agentId !== "string" || agentId.trim() === "" || agentId.includes("/") || agentId.includes("\\")) return unsafe;
  const sessionDir = transcriptPath.slice(0, -".jsonl".length);
  const file = join(sessionDir, "subagents", `agent-${agentId}.jsonl`);
  let text;
  try {
    if (lstatSync(file).isSymbolicLink()) return unsafe;
    if (realpathSync(file) !== join(realpathSync(sessionDir), "subagents", `agent-${agentId}.jsonl`)) return unsafe;
    const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.size > SUBAGENT_HANDBACK_MAX_BYTES) return unsafe;
      const bytes = readFileSync(fd);
      if (bytes.length > SUBAGENT_HANDBACK_MAX_BYTES) return unsafe;
      text = bytes.toString("utf8");
    } finally { closeSync(fd); }
  } catch (error) { return error?.code === "ENOENT" ? { ok: false, code: "NGHR-CLAUDE-STOP-NO-TRANSCRIPT" } : unsafe; }
  // The latest handback of the whole child transcript counts, not only one in the last assistant record: a child often writes
  // further assistant records after its handback (PF-70 root cause, 2026-10-30), and that later prose is not the contract.
  let message = null;
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    let record;
    try { record = JSON.parse(line); } catch { return unsafe; }
    if (record?.type !== "assistant" && record?.message?.role !== "assistant") continue;
    const content = record?.message?.content;
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      if (block?.type === "tool_use" && block.name === SUBAGENT_HANDBACK_TOOL && typeof block.input?.message === "string") message = block.input.message;
    }
  }
  return message === null ? none : { ok: true, message };
}

// The stop carries no resolved model and no tool_response: only the final message is validated, against the binding.
// A model identity is never inferred; the receipt names its assurance as correlation-only. When last_assistant_message is
// absent or is not a valid contract (a SubagentHandback child), the child's own last handback is validated instead.
function observeClaudeSubagentStop(input, pending, mark) {
  const state = pending.state;
  if (typeof input.session_id !== "string" || input.session_id !== state.sessionId
    || state.runner !== "claude" || state.binding?.runner !== "claude") return { ok: false, code: "NGHR-CLAUDE-STOP-CORRELATION" };
  // D31: a budget-stop hand-back is a typed "checkpoint" outcome of the shared return validator; only this SubagentStop
  // route allows it, so the foreground and Codex routes keep admitting a success only.
  const bind = (text) => validateNativeGoldfishFinal(text, { binding: state.binding, allowCheckpoint: true });
  let final = typeof input.last_assistant_message === "string" ? bind(input.last_assistant_message)
    : { ok: false, code: "NGHR-CLAUDE-STOP-CORRELATION" };
  if (!final.ok) {
    const handback = readSubagentHandbackMessage(input);
    if (handback.ok || handback.code !== "NGHR-CLAUDE-STOP-NO-TRANSCRIPT") { if (mark) mark.viaHandback = true; }
    if (handback.ok) final = bind(handback.message);
    else if (handback.code === SUBAGENT_HANDBACK_UNSAFE) final = handback;
  }
  return final.ok ? { ...final, runner: "claude", assurance: SUBAGENT_STOP_ASSURANCE } : final;
}

const stopDiagnosticsDirectory = (commonDir) => join(commonDir, "agent-pipeline", "run", "native-goldfish-host-diagnostics");

/**
 * C23 (AC-108): the early check of a marked Goldfish's OWN SubagentHandback call, made at PreToolUse while the worker can still repair it.
 * At SubagentStop the Goldfish is gone and nothing reaches the Coordinator, so a return cut off or mis-keyed there is lost silently. The call
 * is correlated exactly as the stop is (the child's meta file and its pending state, `readSubagentStopPending`), the message is validated by the
 * SAME validator against the SAME binding (`allowCheckpoint: true`, as at the stop), and an invalid one is refused with the code and its bounded
 * detail. It never traps a worker: anything unmarked, unresolvable or faulty allows; after HANDBACK_REFUSAL_LIMIT refusals of one dispatch
 * (counted in a small file beside the stop-failure diagnostics, never in the host-commit private state) the next attempt is allowed and the
 * stop path records the failure as before.
 * @returns {{action:"allow"}|{action:"refuse",code:string,detail:object|null,refusal:number,limit:number}}
 */
export const HANDBACK_REFUSAL_LIMIT = 3;
export function checkSubagentHandbackBeforeStop({ root, input } = {}) {
  const allow = { action: "allow" };
  try {
    if (input?.hook_event_name !== "PreToolUse" || input.tool_name !== SUBAGENT_HANDBACK_TOOL || typeof input.tool_input?.message !== "string") return allow;
    const physical = physicalRoot(root ?? input.cwd ?? process.env.CLAUDE_PROJECT_DIR ?? process.cwd());
    if (!physical) return allow;
    const commonDir = resolveGitCommonDir(physical);
    if (typeof commonDir !== "string") return allow;
    const stop = readSubagentStopPending({ commonDir, input });
    if (!stop.ok) return allow;
    const state = stop.pending.state;
    if (state.root !== physical || state.commonDir !== commonDir || state.runner !== "claude" || state.binding?.runner !== "claude") return allow;
    const final = validateNativeGoldfishFinal(input.tool_input.message, { binding: state.binding, allowCheckpoint: true });
    let refused = final;
    if (final.ok) {
      // C66 WP-5 (S5 change A): the same read-only admission the stop runs, against the claimed paths, while the worker can still correct its claim or remove
      // a stray file. Only a succeeded return of the plain baseline route is judged, and only the path mismatch the worker can repair refuses (a claim that
      // differs from the working tree; a claim outside its consent is already refused by the shape check above); drift, a git fault or any doubt allows, and
      // the stop repeats the check. The item-governed (concurrent) route needs the registry boundary and is not read here.
      if (final.final.outcome !== "succeeded" || state.baseline?.schema !== AGY_HOST_COMMIT_BASELINE_SCHEMA) return allow;
      const admission = assessAgyHostCommit({ baseline: state.baseline, final: final.final, allowedPaths: state.binding.allowedPaths, evidencePaths: declaredRedEvidencePaths(state.binding) });
      if (admission.ok || admission.code !== "AGY-HOST-COMMIT-PATH-MISMATCH") return allow;
      refused = neutralHostCommitFailure(admission);
    }
    const directory = stopDiagnosticsDirectory(commonDir);
    const file = join(directory, `handback-refusals-${stopHash("sha256").update(`${state.sessionId}\0${state.toolUseId}`).digest("hex").slice(0, 32)}.json`);
    let refusals = 0;
    try { refusals = JSON.parse(stopRead(file, "utf8")).refusals; } catch (error) { if (error?.code !== "ENOENT") return allow; }
    if (!Number.isSafeInteger(refusals) || refusals < 0 || refusals >= HANDBACK_REFUSAL_LIMIT) return allow;
    stopMkdir(directory, { recursive: true, mode: 0o700 });
    stopWrite(file, `${JSON.stringify({ schema: "pipeline.native-goldfish-handback-refusals.v1", dispatchId: state.binding.dispatchId, refusals: refusals + 1, observedAt: new Date().toISOString() })}\n`, { mode: 0o600 });
    return { action: "refuse", code: refused.code, detail: sanitizeStopFailureDetail(refused.detail), refusal: refusals + 1, limit: HANDBACK_REFUSAL_LIMIT };
  } catch { return allow; }
}

/**
 * C28-HOST-COMMIT-RECOVERY: removes every stop-failure and handback-refusal diagnostic recorded for one dispatch (whatever tool use id or route wrote it) and
 * returns how many it removed. A successful host commit calls it, and so does the recovery command once it has landed that dispatch's result, so a hint
 * never outlives the failure it described. Records of other dispatches, and unreadable ones, are left alone; any fault reads as "none removed".
 */
export function clearNativeGoldfishStopFailures({ commonDir, dispatchId } = {}) {
  let removed = 0;
  try {
    if (typeof commonDir !== "string" || typeof dispatchId !== "string" || dispatchId === "") return 0;
    const directory = stopDiagnosticsDirectory(commonDir);
    let entries = [];
    try { entries = stopReaddir(directory); } catch { /* none to remove */ }
    for (const entry of entries) {
      if (!/^(?:stop-failure|handback-refusals)-.+\.json$/u.test(entry)) continue;
      try {
        const recorded = JSON.parse(stopRead(join(directory, entry), "utf8"));
        if (typeof recorded?.dispatchId === "string" && recorded.dispatchId === dispatchId) { stopUnlink(join(directory, entry)); removed += 1; }
      } catch { /* unreadable or foreign: left alone */ }
    }
  } catch { /* diagnostic only */ }
  return removed;
}

// PF-61 visibility: SubagentStop has no channel the Coordinator reads, so a failed completion of a marked Goldfish also
// leaves a small diagnostic next to its pending state, naming the exact code. A later success removes every diagnostic
// recorded for that dispatch (whatever tool use id or route wrote it). Diagnostic only:
// any fault here is swallowed, the hook stays non-blocking.
const SUBAGENT_STOP_FAILURE_SCHEMA = "pipeline.native-goldfish-host-stop-failure.v1";
// C72 W4-S3 (item 7a): a stop that did not commit keeps the child's hand-back (its return contract text, bounded) in this same private record, so `land-wave.mjs` can land from it. No new file;
// a text over the bound is not stored (a cut-off contract would no longer be one), and the stop hint reader never shows the text.
const STOP_HANDBACK_MAX_CHARS = 16_384;
function stopHandbackText(input, dispatchId) {
  const texts = [];
  if (typeof input?.last_assistant_message === "string") texts.push(input.last_assistant_message);
  try { const handback = readSubagentHandbackMessage(input); if (handback.ok) texts.push(handback.message); } catch { /* none */ }
  for (const text of texts) {
    if (text.length === 0 || text.length > STOP_HANDBACK_MAX_CHARS || !text.includes(NATIVE_GOLDFISH_RETURN_SCHEMA)) continue;
    try { if (parseStrictJson(text)?.dispatchId === dispatchId) return text; } catch { /* not the contract */ }
  }
  return null;
}
/** The hand-back text the newest stop-failure record of `dispatchId` (written at or after `after`) holds, or null. Never throws. */
export function readNativeGoldfishStopHandback({ commonDir, dispatchId, after } = {}) {
  try {
    if (typeof commonDir !== "string" || typeof dispatchId !== "string" || dispatchId === "") return null;
    const floor = Date.parse(after);
    const directory = stopDiagnosticsDirectory(commonDir);
    let chosen = null;
    for (const name of readdirSync(directory)) {
      if (!/^stop-failure-[A-Za-z0-9_-]+\.json$/u.test(name)) continue;
      let entry;
      try { entry = JSON.parse(readFileSync(join(directory, name), "utf8")); } catch { continue; }
      if (entry?.schema !== SUBAGENT_STOP_FAILURE_SCHEMA || entry.dispatchId !== dispatchId || typeof entry.handback !== "string" || entry.handback === "" || entry.handback.length > STOP_HANDBACK_MAX_CHARS) continue;
      const at = Date.parse(entry.observedAt);
      if (Number.isFinite(at) && at >= floor && (chosen === null || at > chosen.at)) chosen = { at, text: entry.handback };
    }
    return chosen === null ? null : chosen.text;
  } catch { return null; }
}
function recordSubagentStopOutcome({ stop, dispatch, unresolved }, result, input = null) {
  if (!stop && !dispatch && !unresolved) return;
  try {
    // D180b: a sibling no authority scan inventories; inside native-goldfish-host-commit the file drifts the registry namespace.
    const commonDir = stop ? stop.commonDir : dispatch ? dispatch.commonDir : unresolved.commonDir;
    const directory = stopDiagnosticsDirectory(commonDir);
    if (!stop && !dispatch) {
      // AC-164: a marked Goldfish stop whose pending state could not be resolved still leaves its code, keyed by session and agent.
      const key = stopHash("sha256").update(`${unresolved.sessionId}\0${unresolved.agentId}`).digest("hex").slice(0, 32);
      // C73 G1 (item 8): the unresolved stop keeps the hand-back too (bounded, only a contract naming this dispatch), so the recovery needs no hand-copied file.
      const handback = typeof unresolved.dispatchId === "string" ? stopHandbackText(input, unresolved.dispatchId) : null;
      stopMkdir(directory, { recursive: true, mode: 0o700 });
      stopWrite(join(directory, `stop-failure-${key}.json`), `${JSON.stringify({ schema: SUBAGENT_STOP_FAILURE_SCHEMA,
        dispatchId: unresolved.dispatchId, toolUseId: null, status: result?.status ?? null, code: result?.code ?? null, stage: null,
        reason: typeof unresolved.reason === "string" ? unresolved.reason : null, commit: null,
        ...(sanitizeStopFailureLock(unresolved.lock) ? { lock: sanitizeStopFailureLock(unresolved.lock) } : {}), ...(handback === null ? {} : { handback }), observedAt: new Date().toISOString() })}\n`, { mode: 0o600 });
      return;
    }
    if (result?.status === "authored-commit-recorded" || result?.status === "no-op-recorded") {
      clearNativeGoldfishStopFailures({ commonDir, dispatchId: stop ? stop.state.binding.dispatchId : dispatch.dispatchId });
      return;
    }
    if (!stop) return;
    // D31: a checkpoint is not a failure; it writes no diagnostic.
    if (result?.status === "checkpoint-recorded") return;
    const name = `stop-failure-${stopHash("sha256").update(`${stop.state.sessionId}\0${stop.state.toolUseId}`).digest("hex").slice(0, 32)}.json`;
    // AC-164: a failed completion of a marked Goldfish ALWAYS leaves a record (also when the contract arrived as
    // last_assistant_message and no handback was read). It is written only in the diagnostics directory, so a stop refusal
    // still consumes and changes nothing in the host-commit private state (NGHF08 pins that directory).
    const detail = sanitizeStopFailureDetail(result?.detail);
    const handback = stopHandbackText(input, stop.state.binding.dispatchId);
    stopMkdir(directory, { recursive: true, mode: 0o700 });
    stopWrite(join(directory, name), `${JSON.stringify({ schema: SUBAGENT_STOP_FAILURE_SCHEMA,
      dispatchId: stop.state.binding.dispatchId, toolUseId: stop.state.toolUseId, status: result?.status ?? null,
      code: result?.code ?? null, stage: typeof result?.stage === "string" ? result.stage : null,
      reason: typeof result?.causeReason === "string" ? result.causeReason : null, commit: result?.commit ?? null,
      ...(detail ? { detail } : {}), ...(sanitizeStopFailureLock(result?.lock) ? { lock: sanitizeStopFailureLock(result.lock) } : {}), ...(sanitizeHostCommitDrift(result?.drift) ? { drift: sanitizeHostCommitDrift(result.drift) } : {}), ...(handback === null ? {} : { handback }),
      observedAt: new Date().toISOString() })}\n`, { mode: 0o600 });
  } catch { /* diagnostic only */ }
}

/**
 * C73 G1 (CX14d): the one writer for a stop the hook ends before the finalizer runs (the by-reference Codex briefing whose file changed): the same code-only stop-failure record an
 * unresolvable stop leaves, keyed by session and agent, with the cause as its reason and the hand-back the worker returned. Never throws.
 */
export function recordUnresolvedNativeGoldfishStop({ commonDir, input, dispatchId, result, reason } = {}) {
  recordSubagentStopOutcome({ unresolved: { commonDir, sessionId: input?.session_id, agentId: input?.agent_id, dispatchId: typeof dispatchId === "string" ? dispatchId : null,
    reason: typeof reason === "string" ? reason : null, lock: null } }, result, input);
}

// AC-164: the closed, bounded `detail` of a stop-failure result and record. Strings are short slugs (<= 200), path lists hold at
// most 5 repository-relative paths, counts are small integers; anything else is dropped, so no host path and no raw exception
// text can travel. Exported for the hook reader, which sanitizes again on read.
const DETAIL_SLUG_KEYS = ["condition", "errorName", "errorCode", "reason", "legacyCode"];
/**
 * C72 W2-S1 (B1): the host-commit admission is shared with Antigravity and names its codes `AGY-*`; a Claude or Codex stop reports the runner-neutral `NATIVE-*` name
 * (the one convention the commit execution already uses). The old code stays readable as `detail.legacyCode`, so a reader that pinned the prefix still finds it.
 * A code without the prefix is returned unchanged, with no alias.
 */
export function neutralHostCommitFailure(result) {
  const code = result?.code;
  if (typeof code !== "string" || !code.startsWith("AGY-")) return result;
  return { ...result, code: code.replace(/^AGY-/u, "NATIVE-"), detail: { ...(result.detail ?? {}), legacyCode: code } };
}
// C23: `missingKeys` / `unexpectedKeys` name the keys of a wrong-field-set return; a key that is no slug is dropped like any other entry.
const DETAIL_LIST_KEYS = ["conditions", "missingKeys", "unexpectedKeys", "siblingOwners"];
// C18-1C: the error message of a commit exception travels bounded (<= 160 chars, printable) and without any token that holds a path separator.
const detailMessage = (value) => typeof value === "string" && value.length > 0 && value.length <= 160 && !/[\\/\u0000-\u001f]/u.test(value);
export function boundedErrorMessage(error) {
  if (typeof error?.message !== "string") return undefined;
  const scrubbed = error.message.replace(/[\u0000-\u001f]+/gu, " ").replace(/\S*[\\/]\S*/gu, "<path>").trim().slice(0, 160);
  return detailMessage(scrubbed) ? scrubbed : undefined;
}
const DETAIL_PATH_KEYS = ["paths", "stagedPaths", "extraPaths", "missingPaths", "outsideAllowed", "siblingOwnedPaths"];
const DETAIL_COUNT_KEYS = ["extraCount", "missingCount"];
const detailSlug = (value) => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/u.test(value);
const detailPath = (value) => typeof value === "string" && value.length > 0 && value.length <= 200 && !/[\\\0\r\n]/u.test(value)
  && !value.startsWith("/") && !/^[A-Za-z]:/u.test(value) && value.split("/").every((part) => part !== "" && part !== "." && part !== "..");
export function sanitizeStopFailureDetail(detail) {
  if (detail === null || typeof detail !== "object" || Array.isArray(detail)) return null;
  const out = {};
  for (const key of DETAIL_SLUG_KEYS) if (detailSlug(detail[key])) out[key] = detail[key];
  if (detailMessage(detail.errorMessage)) out.errorMessage = detail.errorMessage;
  for (const key of DETAIL_LIST_KEYS) if (Array.isArray(detail[key])) { const list = detail[key].filter(detailSlug).slice(0, 5); if (list.length > 0) out[key] = list; }
  for (const key of DETAIL_PATH_KEYS) if (Array.isArray(detail[key])) { const list = detail[key].filter(detailPath).slice(0, 5); if (list.length > 0) out[key] = list; }
  for (const key of DETAIL_COUNT_KEYS) if (Number.isSafeInteger(detail[key]) && detail[key] >= 0 && detail[key] <= 1_000_000) out[key] = detail[key];
  return Object.keys(out).length > 0 ? out : null;
}
/**
 * E5: the closed, bounded `lock` of a stop-failure result and record: the error code and reason slugs, the measured wait, the holder's pid,
 * acquiredAt, owner status and age. Anything else is dropped, so no path and no raw exception text can travel. Exported for the hook reader.
 * @returns {object|null}
 */
export function sanitizeStopFailureLock(lock) {
  if (lock === null || typeof lock !== "object" || Array.isArray(lock)) return null;
  const out = {};
  for (const key of ["errorCode", "reason"]) if (detailSlug(lock[key])) out[key] = lock[key];
  for (const key of ["waitedMs", "holderPid", "ageSeconds"]) if (Number.isSafeInteger(lock[key]) && lock[key] >= 0 && lock[key] <= 2 ** 31) out[key] = lock[key];
  if (typeof lock.acquiredAt === "string" && lock.acquiredAt.length <= 40 && Number.isFinite(Date.parse(lock.acquiredAt))) out.acquiredAt = lock.acquiredAt;
  if (["live", "dead", "unknown"].includes(lock.owner)) out.owner = lock.owner;
  return Object.keys(out).length > 0 ? out : null;
}

/**
 * The stop-failure diagnostic to show (PF-61), or null. Diagnostic only: any fault reads as none. With a dispatchId the record of THAT
 * dispatch (its newest) wins over a newer record of another dispatch; without one, or without a match, the newest record wins. `others`
 * lists up to 3 further records, newest first (dispatch id, code, stage), so a second unresolved failure is never invisible.
 */
export function readNativeGoldfishStopFailure({ commonDir, dispatchId = null, strict = false } = {}) {
  try {
    if (typeof commonDir !== "string" || commonDir.length === 0) return null;
    // C28 (PO decision 2026-11-10): a hint attached to a PostToolUse is bound to its own dispatch. `strict` never falls back to the newest record of another
    // dispatch (a stale hint of one dispatch reached three unrelated read-only dispatches 1.5 hours later) and lists no other dispatch's failure.
    if (strict && (typeof dispatchId !== "string" || dispatchId === "")) return null;
    const directory = join(commonDir, "agent-pipeline", "run", "native-goldfish-host-diagnostics");
    const records = [];
    for (const name of readdirSync(directory)) {
      if (!/^stop-failure-[0-9a-f]+\.json$/u.test(name) && !/^stop-failure-[A-Za-z0-9_-]+\.json$/u.test(name)) continue;
      let entry;
      try { entry = JSON.parse(readFileSync(join(directory, name), "utf8")); } catch { continue; }
      if (entry?.schema !== SUBAGENT_STOP_FAILURE_SCHEMA || typeof entry.code !== "string") continue;
      const observedAt = typeof entry.observedAt === "string" ? entry.observedAt : "";
      {
        records.push({ code: entry.code, dispatchId: typeof entry.dispatchId === "string" ? entry.dispatchId : null, observedAt,
          commit: typeof entry.commit === "string" ? entry.commit : null,
          stage: typeof entry.stage === "string" ? entry.stage : null, reason: typeof entry.reason === "string" ? entry.reason : null,
          detail: sanitizeStopFailureDetail(entry.detail), lock: sanitizeStopFailureLock(entry.lock), ...(sanitizeHostCommitDrift(entry.drift) ? { drift: sanitizeHostCommitDrift(entry.drift) } : {}) });
      }
    }
    records.sort((a, b) => (a.observedAt < b.observedAt ? 1 : a.observedAt > b.observedAt ? -1 : 0));
    if (strict) {
      const own = records.find((r) => r.dispatchId === dispatchId) ?? null;
      if (!own) return null;
      // Bound to its status as well: once the dispatch's stop later ended with a recorded host commit, the failure is history, not a hint.
      const later = readNativeGoldfishStopOutcome({ commonDir, dispatchId, after: own.observedAt });
      return later?.status === "authored-commit-recorded" ? null : own;
    }
    const chosen = (typeof dispatchId === "string" && dispatchId !== "" ? records.find((r) => r.dispatchId === dispatchId) : null) ?? records[0] ?? null;
    if (!chosen) return null;
    const others = records.filter((r) => r !== chosen).slice(0, 3).map((r) => ({ dispatchId: r.dispatchId, code: r.code, stage: r.stage }));
    return others.length > 0 ? { ...chosen, others } : chosen;
  } catch { return null; }
}
const withDetail = (result, detail) => { const clean = sanitizeStopFailureDetail(detail); return clean ? { ...result, detail: clean } : result; };

// AC-164: a SubagentStop whose pending state cannot be resolved is a MARKED Goldfish's only when the child itself carries the
// host-return contract (in its last message or in its own SubagentHandback); an unmarked child never leaves a record.
// C73 G1: a Codex worker has no SubagentHandback transcript, so its stop reads only the last message (`viaHandback: false`).
function markedStopContract(input, { viaHandback = true } = {}) {
  const texts = [];
  if (typeof input.last_assistant_message === "string") texts.push(input.last_assistant_message);
  if (viaHandback) try { const handback = readSubagentHandbackMessage(input); if (handback.ok) texts.push(handback.message); } catch { /* none */ }
  for (const text of texts) {
    if (!text.includes(NATIVE_GOLDFISH_RETURN_SCHEMA)) continue;
    let dispatchId = null;
    try { const value = parseStrictJson(text); if (typeof value?.dispatchId === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(value.dispatchId)) dispatchId = value.dispatchId; } catch { /* id unknown */ }
    return { dispatchId };
  }
  return null;
}

/** The timeout this stop is limited by: the one injected through `dependencies.hookTimeoutMs` (null = none declared), otherwise the hook's registration. */
function stopDeclaredTimeoutMs(runner, input, dependencies) {
  return dependencies.hookTimeoutMs === undefined ? declaredStopTimeoutMs(runner, input?.hook_event_name)
    : Number.isSafeInteger(dependencies.hookTimeoutMs) && dependencies.hookTimeoutMs > 0 ? dependencies.hookTimeoutMs : null;
}

export function finalizeNativeGoldfishHostReturn(args = {}, dependencies = {}) {
  const diagnostic = {};
  let result;
  try {
    // w237: one SubagentStop authenticates the same pending bytes against the registry once per catalogue generation, not once per step.
    const stopRoute = args?.runner === "claude" && args?.input?.hook_event_name === "SubagentStop";
    result = stopRoute ? withNativeStopReadMemo(() => finalizeNativeGoldfishHostReturnInner(args, dependencies, diagnostic), { timeoutMs: stopDeclaredTimeoutMs(args.runner, args.input, dependencies) }) : finalizeNativeGoldfishHostReturnInner(args, dependencies, diagnostic);
  }
  catch (error) {
    recordSubagentStopOutcome(diagnostic, { status: "recovery-required", code: "NGHF-HOOK-EXCEPTION", commit: null, detail: exceptionDetail(error) }, args?.input);
    throw error;
  }
  recordSubagentStopOutcome(diagnostic, result, args?.input);
  // C19L-W250: a marked stop whose pending state could not be resolved returns not-applicable (the hook stays non-blocking) but has just left a
  // stop-failure record; the hook names that record at this very stop instead of only at a later PostToolUse that a background pair never has.
  if (diagnostic.unresolved && result?.status === "not-applicable" && typeof diagnostic.unresolved.dispatchId === "string")
    return { ...result, unresolvedStop: { dispatchId: diagnostic.unresolved.dispatchId }, stopDispatchId: diagnostic.unresolved.dispatchId };
  // The hook records how this stop ended under this id, as its last step, for wait-host-commit.mjs; a success result carries no id of its own.
  const stopDispatchId = args?.input?.hook_event_name === "SubagentStop" ? diagnostic.stop?.state?.binding?.dispatchId ?? diagnostic.dispatch?.dispatchId ?? null : null;
  return typeof stopDispatchId === "string" ? { ...result, stopDispatchId } : result;
}

// AC-164: of a thrown error only its name, a short `code` and a slug `reason` travel; never a message, stack or path.
function exceptionDetail(error) {
  return { errorName: error?.name, errorCode: error?.code, reason: causeReason(error) ?? undefined, errorMessage: boundedErrorMessage(error) };
}

// C71 O: the out-of-scope follow-ups of a complete return, one line each as a dispatch-record log note (a note is one trimmed line without a control character): runs of white space and
// control characters become one space, an entry left blank is dropped. The validator bounds the count and the size and refuses a private absolute path; it admits a multi-line or blank
// entry as given, because refusing it would refuse a complete return that has not committed yet.
function followUpNotes(final) {
  return Array.isArray(final?.followUps) ? final.followUps.map((text) => String(text).replace(/[\s\0]+/gu, " ").trim()).filter((text) => text !== "") : [];
}

// Only the host launch call and its correlated successful return are observed.
// This is diagnostic history; it cannot attest worker phases or tool counts.
// C71 O: a return that carried follow-ups appends one `host-follow-up` entry each (the committed record keeps them; the record schema stays closed).
function observedNativeHostProgress({ state, observation }) {
  if (!state || !["claude", "codex"].includes(state.runner)
    || typeof state.toolUseId !== "string" || state.toolUseId.length === 0
    || observation?.ok !== true || observation.runner !== state.runner
    || observation.code !== "NGHR-FINAL-VALIDATED"
    || observation.final?.outcome !== "succeeded") return [];
  // One source-bound Agent/Task/spawn_agent launch call was captured in pending
  // state. Its return is the same call, so the cumulative host-call count stays
  // one. No worker tool event was collected by these host ports.
  return [
    { phase: "host-dispatch-prepared", toolUseCount: 1,
      note: "Host launch call observed; count covers that host call only. Worker phases and worker tool count are unavailable." },
    { phase: "host-return-observed", toolUseCount: 1,
      note: "Correlated successful host return observed for the same launch call. Worker phases and worker tool count are unavailable." },
    ...followUpNotes(observation.final).map((note) => ({ phase: "host-follow-up", toolUseCount: 1, note })),
  ];
}

// C68 D5 (A9): a gitleaks false positive surfaced only at the close gate (ONESHOT-VERIFY-RED), costing a ninth slice and a Critic round. The changed paths of the slice are scanned
// at the hand-back with the same adapter the close gate uses (lib/gitleaks-core.mjs, run in a child process: the adapter is async, this hook is not) over a private copy of
// ONLY those paths plus the project's .gitleaksignore, so the reviewed suppressions apply. A record and a named finding (rule, path, line), never a gate.
const GITLEAKS_CORE_URL = new URL("./gitleaks-core.mjs", import.meta.url).href;
const GITLEAKS_SCAN_CHILD = `import { run } from ${JSON.stringify(GITLEAKS_CORE_URL)};
const result = await run({ rootDir: process.argv[1] });
process.stdout.write(JSON.stringify({ status: result.status, findings: (result.findings ?? []).map(({ rule, path, line }) => ({ rule, path, line })) }));`;
const GITLEAKS_SCAN_TIMEOUT_MS = 60_000, GITLEAKS_SCAN_MAX_FILE_BYTES = 2 * 1024 * 1024, GITLEAKS_FINDINGS_LISTED = 5;
export function scanChangedPathsWithGitleaks({ root, paths, env = process.env, timeoutMs = GITLEAKS_SCAN_TIMEOUT_MS }) {
  const directory = mkdtempSync(join(tmpdir(), "pipeline-slice-gitleaks-"));
  try {
    let copied = 0;
    for (const relative of paths) {
      let info;
      try { info = lstatSync(join(root, relative)); } catch { continue; } // a deleted path has nothing to scan
      if (!info.isFile() || info.isSymbolicLink() || info.size > GITLEAKS_SCAN_MAX_FILE_BYTES) continue;
      mkdirSync(dirname(join(directory, relative)), { recursive: true });
      copyFileSync(join(root, relative), join(directory, relative));
      copied += 1;
    }
    if (existsSync(join(root, ".gitleaksignore"))) copyFileSync(join(root, ".gitleaksignore"), join(directory, ".gitleaksignore"));
    if (copied === 0) return { status: "SKIPPED", findings: [] };
    const ran = spawnSync(process.execPath, ["--input-type=module", "-e", GITLEAKS_SCAN_CHILD, directory], { encoding: "utf8", shell: false, timeout: timeoutMs, env, maxBuffer: 1 << 20 });
    if (ran.error || ran.status !== 0) return { status: "ERROR", findings: [] };
    const value = JSON.parse(ran.stdout);
    return { status: String(value.status), findings: Array.isArray(value.findings) ? value.findings : [] };
  } finally { rmSync(directory, { recursive: true, force: true }); }
}
function gitleaksReport(scan, root, paths, left) { // `left`: what the hook has left (null without a declared timeout); the scan takes at most a fifth of it
  try {
    const value = scan({ root, paths, timeoutMs: left === null ? GITLEAKS_SCAN_TIMEOUT_MS : Math.max(2_000, Math.min(GITLEAKS_SCAN_TIMEOUT_MS, Math.floor(left / 5))) });
    const findings = (Array.isArray(value?.findings) ? value.findings : []).slice(0, GITLEAKS_FINDINGS_LISTED)
      .map((finding) => ({ rule: String(finding?.rule ?? "unknown-rule"), path: String(finding?.path ?? ""), line: Number.isSafeInteger(finding?.line) ? finding.line : null }));
    return { status: String(value?.status ?? "ERROR"), findings };
  } catch { return { status: "ERROR", findings: [] }; }
}
const gitleaksNote = (report) => (report?.findings?.length > 0
  ? ` gitleaks: ${report.findings.length} finding(s) in the slice's changed paths: ${report.findings.map((finding) => `${finding.rule} at ${finding.path}:${finding.line}`).join("; ")} (reported at the hand-back, never a gate; the close gate would refuse it).` : "");

// C18-19 (AC-239): a visible flag, never a gate. `attested` = every red evidencePath is a regular, non-empty, non-symlink file whose
// real location is inside the repository; `unverifiable` = a testFirst block was returned but a file is missing, empty or outside;
// `absent` = no block. It proves file existence only: neither the order of events nor the content is observed.
// C68 D5 (A21/X15): the same file says why the RED run failed. A harness failure (`require` in an ES module, a syntax error, a module that cannot be loaded) proves no missing
// behaviour. `red-harness-error` is the status when at least one RED file shows one and no RED file shows an assertion failure about behaviour. Still a record, never a gate.
const RED_HARNESS_ERROR = /\b(?:require|module|exports|__dirname|__filename) is not defined\b|\bSyntaxError\b|Cannot find module|ERR_MODULE_NOT_FOUND|ERR_REQUIRE_ESM|ERR_UNKNOWN_FILE_EXTENSION/u;
const RED_BEHAVIOUR_ASSERTION = /\bAssertionError\b|ERR_ASSERTION|\bactual:|\bexpected:/u;
const RED_EVIDENCE_READ_BYTES = 1 << 20;
function redCause(path) {
  let text;
  try { text = readFileSync(path).subarray(0, RED_EVIDENCE_READ_BYTES).toString("utf8"); } catch { return "unclassified"; }
  if (RED_BEHAVIOUR_ASSERTION.test(text)) return "behaviour-assertion";
  return RED_HARNESS_ERROR.test(text) ? "harness-error" : "unclassified";
}
export function testFirstEvidenceDetail(root, testFirst) {
  if (testFirst === undefined || testFirst === null) return { status: "absent", causes: [] };
  try {
    const realRoot = realpathSync(root);
    const causes = [];
    for (const entry of testFirst.red) {
      const path = resolve(realRoot, entry.evidencePath);
      const info = lstatSync(path);
      if (!info.isFile() || info.isSymbolicLink() || info.size === 0) return { status: "unverifiable", causes: [] };
      const real = realpathSync(path);
      if (real !== join(realRoot, entry.evidencePath)) return { status: "unverifiable", causes: [] };
      causes.push(redCause(path));
    }
    return { status: causes.includes("harness-error") && !causes.includes("behaviour-assertion") ? "red-harness-error" : "attested", causes };
  } catch { return { status: "unverifiable", causes: [] }; }
}
export function testFirstEvidenceStatus(root, testFirst) { return testFirstEvidenceDetail(root, testFirst).status; }
const testFirstNote = (status, causes = [], briefed = false) => (status === "absent" ? "testFirstEvidence: absent (the return carried no testFirst block)."
  : `testFirstEvidence: ${status} (self-attested; evidence file existence only, the order of events was not observed).${status === "red-harness-error"
    ? " The RED evidence shows a harness error (require in an ES module, a syntax error or a module that cannot be loaded), not a missing-behaviour assertion; it proves no missing behaviour. A record, never a gate."
    : causes.includes("behaviour-assertion") ? " RED cause: behaviour-assertion." : ""}`)
  // C68 D9 (T20): the durable marker, beside the evidence status. The Critic rubric (critic-protocol.md) reads it; nothing here refuses.
  + ` testFirstBriefed: ${briefed ? "yes" : "no"}.${briefed && status !== "attested" ? " No RED evidence attested for a briefed test-first dispatch (a Critic rubric point, never a gate)." : ""}`;

function draftRecord({ state, observation, commitReadback, testFirstEvidence = "absent", testFirstCauses = [], gitleaks = null }) {
  const binding = state.binding;
  const decision = validateCriticDecision(binding.criticDecision,
    { required: binding.criticDecision.schema === CRITIC_REQUIRED_SCHEMA });
  const isNoOp = observation.final.noOp === true && commitReadback?.noOp === true;
  const pathFinding = criticDecisionPathFinding(decision, observation.final.changedPaths);
  if (pathFinding) return { ok: false, code: "NGHF-CRITIC-PATH-DISPOSITION" };
  const report = { text: observation.final.report, changedFiles: isNoOp ? [] : [...observation.final.changedPaths].sort() };
  const record = {
    schema: "pipeline.dispatch-record.v4", runner: state.runner,
    taskId: binding.dispatchId, agentType: binding.agentType,
    model: binding.model, effort: binding.effort, rulesetSha: binding.rulesetSha,
    dispatcher: "Elephant", candidateCommit: isNoOp ? binding.candidateCommit : commitReadback.commit,
    resultSha256: observation.final.reportSha256, outcome: isNoOp ? "read-only-completed" : "completed", commits: isNoOp ? [] : [commitReadback.commit],
    log: observedNativeHostProgress({ state, observation }).map((entry) => entry.phase === "host-return-observed"
      ? { ...entry, note: `${entry.note} ${testFirstNote(testFirstEvidence, testFirstCauses, testFirstBriefedFromBinding(binding))}${gitleaksNote(gitleaks)}${observation.resolvedModelDiffers ? ` resolvedModel: ${observation.resolvedModelDiffers} (the record names the configured ${binding.model}; the tool layer carries only the family alias).` : ""}` } : entry), report,
    outcomeClassification: { schema: OUTCOME_CLASSIFICATION_SCHEMA, kind: isNoOp ? "read-only" : "authored-commit" },
    ...(decision.schema === CRITIC_REQUIRED_SCHEMA ? { criticRequired: decision } : { criticSkip: decision }),
  };
  try { validateDispatchRecord(record); }
  catch { return { ok: false, code: "NGHF-RECORD-INVALID" }; }
  return { ok: true, record };
}

/**
 * Complete an opt-in marked native return. Every error after a possible Git
 * write is recovery-required; this route never manufactures a no-commit fact.
 */
function finalizeNativeGoldfishHostReturnInner({ runner, root, input } = {}, dependencies = {}, diagnostic = {}) {
  if (!["claude", "codex"].includes(runner) || !input || typeof input !== "object") return fail("NGHF-INPUT", "not-applicable");
  const physical = physicalRoot(root ?? input.cwd ?? process.env.CLAUDE_PROJECT_DIR ?? process.cwd());
  if (!physical) return fail("NGHF-ROOT");
  const commonDir = (dependencies.resolveCommonDir ?? resolveGitCommonDir)(physical);
  if (typeof commonDir !== "string") return fail("NGHF-COMMON-DIR");
  // C66 TM: what this stop has left of the timeout its hook declares (null: none declared, every wait and the commit keep their own bounds as before).
  const stopClock = typeof dependencies.lockWait?.now === "function" ? dependencies.lockWait.now : Date.now, stopStartedMs = stopClock();
  const declaredMs = stopDeclaredTimeoutMs(runner, input, dependencies);
  const hookLeftMs = () => (declaredMs === null ? null : Math.max(0, declaredMs - HOST_STOP_RESERVE_MS - (stopClock() - stopStartedMs)));
  const explicitBudget = Number.isSafeInteger(dependencies.lockWait?.budgetMs);
  const waitForHolder = (attempt, options) => waitForLockHolder(attempt, options, { explicitBudget, hookLeftMs });
  // C66 TM2: the writes after the commit take the registry lock again; they are limited by what the hook has left, evaluated at every acquisition (see completeNativeGoldfishAuthority).
  // An explicit wait budget (a test or tool that bounds the stop itself) and a hook with no declared timeout keep the plain bound.
  const postCommitLockWait = () => (declaredMs === null || explicitBudget ? dependencies.lockWait ?? null : { ...(dependencies.lockWait ?? {}), leftMs: hookLeftMs });

  if (runner === "codex" && input.hook_event_name === "SubagentStart") {
    const bound = bindNativeCodexStart({ commonDir, input });
    return bound.ok ? { status: "agent-bound", code: bound.code, commit: null, record: null }
      : { ...fail(bound.code, "not-finalized"), ...(Array.isArray(bound.nearMisses) ? { nearMisses: bound.nearMisses } : {}) }; // C71c: which field kept a prepared dispatch from binding
  }

  let pending;
  let observation;
  if (runner === "claude" && input.hook_event_name === "PostToolUse" && ["Agent", "Task"].includes(input.tool_name)) {
    pending = readNativeGoldfishPending({ commonDir, runner, sessionId: input.session_id,
      correlationId: input.tool_use_id });
    if (!pending.ok) {
      const marked = typeof input.tool_input?.prompt === "string"
        && /<!-- pipeline-native-goldfish-host-commit:v[123](?:\s|$)/u.test(input.tool_input.prompt);
      // The exact reason, so the hook message can name it: a background launch (async_launched or an explicit
      // run_in_background true) never reaches a final PostToolUse return, whereas every other missing-state case
      // means the pre-launch preparation did not write pending state (its PreToolUse WARNING names the code).
      const asyncLaunch = input.tool_response?.status === "async_launched" || input.tool_input?.run_in_background === true;
      // PF-26B: the typed preparation code the PreToolUse guard left for this exact launch (null when it left none).
      const preparationCode = marked ? readNativeGoldfishPrepareFailure({ commonDir, runner, sessionId: input.session_id,
        correlationId: input.tool_use_id }) : null;
      return marked ? { ...fail("NGHF-PENDING-UNAVAILABLE"), reason: asyncLaunch ? "async-launch" : "no-pending",
        ...(preparationCode ? { preparationCode } : {}) }
        : fail("NGHF-NOT-APPLICABLE", "not-applicable");
    }
    if (pending.state.completionRoute === NATIVE_GOLDFISH_SUBAGENT_STOP_COMPLETION_ROUTE) {
      // This state is completed only at SubagentStop. No PostToolUse reads a return, validates, or consumes it; the
      // async launch is acknowledged, anything else is silent.
      return input.tool_response?.status === "async_launched"
        ? { status: "awaiting-subagent-stop", code: "NGHF-AWAITING-SUBAGENT-STOP", dispatchId: pending.state.binding.dispatchId, commit: null, record: null }
        : fail("NGHF-SUBAGENT-STOP-ROUTE-ONLY", "not-applicable");
    }
    observation = observeClaudeGoldfishReturn(input, pending.state);
  } else if (runner === "claude" && input.hook_event_name === "SubagentStop") {
    const stop = readSubagentStopPending({ commonDir, input });
    if (!stop.ok) {
      // AC-164: an unresolvable marked Goldfish stop leaves a code-only record; a foreground state (NOT-SUBAGENT-STOP-ROUTE) is normal and silent.
      if (stop.code === "NGHF-STOP-UNRESOLVED" || stop.code === "NGHF-PENDING-UNAVAILABLE") {
        const marked = markedStopContract(input);
        if (marked) diagnostic.unresolved = { commonDir, sessionId: input.session_id, agentId: input.agent_id, dispatchId: marked.dispatchId,
          reason: typeof stop.reason === "string" ? stop.reason : null, lock: stop.lock ?? null };
      }
      return fail(stop.code, "not-applicable");
    }
    pending = stop.pending;
    if (pending.state.root !== physical || pending.state.commonDir !== commonDir) return fail("NGHF-STATE-ROOT-MISMATCH");
    // Consume once: any observation receipt for this dispatch and candidate means the host already committed (a
    // replayed stop must not commit again); the HEAD == candidate admission is only the backstop behind this check.
    if (subagentStopAlreadyObserved({ commonDir, state: pending.state })) return fail("NGHF-RECEIPT-EXISTS", "not-applicable");
    diagnostic.stop = { commonDir, state: pending.state, viaHandback: false };
    observation = observeClaudeSubagentStop(input, pending, diagnostic.stop);
  } else if (runner === "codex" && input.hook_event_name === "SubagentStop") {
    pending = readNativeCodexPending({ commonDir, input });
    if (!pending.ok) {
      // C73 G1 (CX14b/CX14d): the silent branch. A marked worker (its last message carries the return contract) whose pending state cannot be read leaves the same record a Claude stop
      // leaves, with the read cause; an unmarked worker, and the replay of a stop that already committed (its pending state is consumed), leave nothing.
      const marked = markedStopContract(input, { viaHandback: false });
      if (marked && !hostCommitRecordedFor(commonDir, marked.dispatchId, 0)) diagnostic.unresolved = { commonDir, sessionId: input.session_id, agentId: input.agent_id, dispatchId: marked.dispatchId, reason: pendingReadReason(pending), lock: null };
      return fail("NGHF-PENDING-UNAVAILABLE", "not-applicable");
    }
    // A replayed Codex stop (the Codex route keeps no observation receipt to scan) finds this dispatch's committed stop outcome: it is no second delivery and leaves no record.
    if (hostCommitRecordedFor(commonDir, pending.state.binding?.dispatchId, Number(pending.state.createdAtMs) || 0)) return fail("NGHF-RECEIPT-EXISTS", "not-applicable");
    // C73 G1 (CX14b): the Codex route never set `diagnostic.stop`, so no failure after a good pending read (invalid return, admission, commit exception) wrote a stop-failure record.
    diagnostic.stop = { commonDir, state: pending.state, viaHandback: false };
    observation = observeCodexGoldfishReturn(input, pending.state);
  } else return fail("NGHF-NOT-APPLICABLE", "not-applicable");

  const state = pending.state;
  // C71 O (PO 2026-11-29): a sibling's host commit that moves HEAD between this stop's repository inspection and the registry's check refuses SDC-ROOT / repository-binding-changed before
  // any boundary opened (C71-B2). Every attempt below inspects the repository afresh, so such a refusal is repeated, but only while the HEAD advance since the candidate touches none of this
  // dispatch's allowed paths or briefed check files (the same scope reading as the recover plan's `headAdvance.touchesScope`); an advance that touches the scope still refuses as before.
  // Only the two stages that inspect before their boundary opens and run before this stop's own commit opt in: after the commit every advance since the candidate touches the scope.
  const advanceLeavesScopeAlone = () => !nativeGoldfishHostStateInternals.headAdvanceTouchesScope({ root: physical, from: state.binding.candidateCommit,
    paths: [...state.binding.allowedPaths, ...(state.binding.itemDelivery?.checks ?? []).flatMap((check) => [check.path, ...(Array.isArray(check.dependencies) ? check.dependencies : [])])] });
  diagnostic.dispatch ={ commonDir, dispatchId: state.binding.dispatchId };
  if (state.root !== physical || state.commonDir !== commonDir || state.binding.runner !== runner) return fail("NGHF-STATE-ROOT-MISMATCH");
  if (!observation?.ok) return withDetail(fail(observation?.code ?? "NGHF-RETURN-INVALID", "not-finalized"), observation?.detail);
  // D31: a checkpoint is an interim hand-back of a budget stop. Nothing is consumed, committed, released or cancelled, so
  // the reservation stays live and a repeat is idempotent; the result names the continuation routes.
  // C29d T3 (PO tile 2026-11-14, K-35/K-45): a checkpoint is also where a scope decision arrives (an existing red check the child
  // must not touch, a path outside its scope). Besides resume and the budget cancel, the result names the scope-change route
  // (cancel as started with the class that fits, land the predecessor's diff with the recover command, dispatch a successor under
  // a new id) and the route for work that is complete except an out-of-scope item (land it with the recover command, no cancel).
  if (observation.final.outcome === "checkpoint") return { status: "checkpoint-recorded", code: "NGHF-CHECKPOINT-RESERVATION-LIVE",
    dispatchId: state.binding.dispatchId, commit: null, record: null, reservation: "live",
    continuation: { resume: "continuation-card-and-sendmessage", abandon: "slice-queue-cancel-class-budget",
      scopeChange: "slice-queue-cancel-started-class-wrong-premise-then-recover-then-successor-new-id",
      completeExceptOutOfScope: "goldfish-host-commit-recover-without-cancel" } };
  if (observation.final.outcome !== "succeeded") return fail("NGHF-RETURN-NOT-SUCCESS", "not-finalized");

  const concurrent=state.binding.itemDelivery&&state.baseline?.schema===NATIVE_CONCURRENT_HOST_COMMIT_BASELINE_SCHEMA;
  // C75 AM: a transient drift (an index.lock, a running sibling's staged paths) is retried briefly (3 attempts, within what the stop has left); the cause record travels with every failure below.
  const retried = (run) => retryTransientHostCommit(run, { root: physical, headExpected: state.baseline?.candidateCommit, sleep: dependencies.lockWait?.sleep, random: dependencies.lockWait?.random,
    remainingMs: () => { const left = hookLeftMs(); return left === null ? null : left - 2 * HOST_COMMIT_FLOOR_MS; } });
  let admission = concurrent ? null : retried(() => (dependencies.assess ?? assessAgyHostCommit)({ baseline: state.baseline,
    final: observation.final, allowedPaths: state.binding.allowedPaths, evidencePaths: declaredRedEvidencePaths(state.binding) }));
  if (!concurrent && !admission?.ok) { const neutral = neutralHostCommitFailure(admission ?? {}); return { ...withDetail(fail(neutral.code ?? "NGHF-COMMIT-ADMISSION"), neutral.detail), ...(neutral.drift ? { drift: neutral.drift } : {}) }; }

  // Read before committing; new public evidence is published afterwards so it
  // cannot alter the exact diff admitted for this host commit.
  let observedAttempt;
  // A SubagentStop completion has no PostToolUse of its own: the attempt/record writer reopens the pending state from a
  // PostToolUse-shaped selector, so it is handed exactly the identifiers of the launching call and nothing else.
  const attemptInput = state.completionRoute === NATIVE_GOLDFISH_SUBAGENT_STOP_COMPLETION_ROUTE && input.hook_event_name === "SubagentStop"
    ? { hook_event_name: "PostToolUse", tool_name: "Agent", session_id: state.sessionId, tool_use_id: state.toolUseId } : input;
  try { observedAttempt = (dependencies.inspectAttempt ?? inspectNativeGoldfishDispatchAttempt)({ repoRoot: physical, runner, input: attemptInput }); }
  catch (error) { return failAt("attempt-inspection", error, "NGHF-ATTEMPT-ADMISSION"); }

  // C18-1C: a registry lock held by a live sibling stop is waited for (bounded, injectable clock) before the typed refusal.
  const lockClock = typeof dependencies.lockWait?.now === "function" ? dependencies.lockWait.now : Date.now, lockStartedMs = lockClock();
  let lockWaitMarked = false;
  try { waitForHolder(() => (dependencies.prepareTerminal ?? prepareNativeGoldfishAuthorityTerminal)({repository:inspectSignedDescriptorCustodyRepository(physical),pendingSha256:pending.sha256,lockWait:dependencies.lockWait??null}), { budgetMs: nativeStopWaitBudgetMs(), ...(dependencies.lockWait ?? {}), retryBindingChange: advanceLeavesScopeAlone, onWait: () => { if (!lockWaitMarked) { lockWaitMarked = true; admissionProgress("lock-wait"); } } }); }
  catch(error) { const failed = failAt("authority-terminal-prepare", error, "NGHF-AUTHORITY-RECOVERY", lockClock() - lockStartedMs); if (failed.lock) admissionProgress("lock-held"); return failed; }
  admissionProgress("commit");

  let committed, commitEntered = !concurrent, commitWaitMarked = false;
  const commitStartedMs = lockClock();
  try {
    // C75 AM: one attempt = a fresh admission + the commit (a retry after a transient cause re-admits: the sibling's commit may have moved HEAD), so the baseline and `headBefore` are fresh too.
    const commitOnce = (nativeAuthority, attempt) => {
      if(nativeAuthority)admission=assessSourceOwnedNativeHostCommit({baseline:state.baseline,final:observation.final,allowedPaths:state.binding.allowedPaths,evidencePaths:declaredRedEvidencePaths(state.binding),authority:nativeAuthority});
      else if(attempt>1)admission=(dependencies.assess??assessAgyHostCommit)({baseline:state.baseline,final:observation.final,allowedPaths:state.binding.allowedPaths,evidencePaths:declaredRedEvidencePaths(state.binding)});
      if(!admission?.ok)return admission;
      if (admission.noOp === true) return { ok: true, code: "AGY-HOST-COMMIT-NO-OP", noOp: true, commit: null };
      // C18-1C: after a tolerated sibling commit the commit is made on the HEAD the admission was made against; the recorded pending
      // state is not rewritten, only the baseline handed to this one commit call carries that HEAD as its parent.
      const commitBaseline = admission.headMoved ? { ...state.baseline, candidateCommit: admission.candidateCommit } : state.baseline;
      // C66 TM: the commit (and the Git hooks it runs) is bounded by its share of what the hook has left, counted from the moment the lock is held. With no time
      // left the commit is refused before anything is staged; otherwise every git call ends at the deadline, so a slow commit hook ends the commit and the
      // boundary releases the lock in its normal finally path instead of the host ending the whole hook while it holds it.
      const left = hookLeftMs(), limitMs = left === null ? null : Math.floor(left * HOST_COMMIT_BUDGET_SHARE);
      if (limitMs !== null && limitMs < HOST_COMMIT_FLOOR_MS) return { ok: false, code: "NGHF-COMMIT-TIME-BUDGET" };
      const bound = limitMs === null ? null : deadlineBoundSpawn(limitMs);
      const headBefore = bound ? nativeGoldfishHostStateInternals.git(physical, ["rev-parse", "HEAD"]) : null;
      const outcome = (dependencies.commit ?? commitAdmittedNativeGoldfishReturn)({ runner,
        adapterVersion: state.binding.adapterVersion ?? 1, baseline: commitBaseline,
        final: observation.final, allowedPaths: state.binding.allowedPaths, evidencePaths: declaredRedEvidencePaths(state.binding),
        taskId: state.binding.dispatchId, priorAdmission: admission,...(nativeAuthority?{nativeAuthority}:{}) }, bound ? { spawnSync: bound.spawn } : undefined);
      if (!bound?.state.timedOut || outcome?.ok) return outcome;
      // A timed-out Git call: say whether the commit landed (HEAD moved: the recovery writes only the lost record) or not (the admitted paths are unstaged again,
      // as the whitespace refusal leaves them, because the recovery plan refuses a staged index). No lock file is removed: Git ended with the signal and cleaned its own.
      const headNow = typeof outcome?.commit === "string" ? outcome.commit : nativeGoldfishHostStateInternals.git(physical, ["rev-parse", "HEAD"]);
      const landed = typeof headNow === "string" && headNow !== "" && headNow !== headBefore;
      if (!landed) spawnSync("git", ["-C", physical, "--literal-pathspecs", "reset", "-q", "--", ...admission.paths], { env: agyHostGitEnvironment(), shell: false, timeout: HOST_COMMIT_GRACE_MS, stdio: "ignore" });
      return { ...outcome, detail: { reason: "host-commit-time-limit", condition: "git-commit-aborted-at-limit" }, commit: landed ? headNow : null, timeLimit: true };
    };
    const commit = nativeAuthority => retried((attempt) => commitOnce(nativeAuthority, attempt));
    // w237 (O10): the stop's reads no longer wait for the registry lock, so the first lock it can meet is this write's. It waits for it here (bounded, the
    // same budget and seam as the terminal prepare), and only a refusal raised before the callback ran is repeated: once the callback ran, Git may have changed.
    committed=concurrent?waitForHolder(entered=>withSourceOwnedNativeConcurrentCommit({root:physical,pendingSha256:pending.sha256,settle:{budgetMs:nativeStopWaitBudgetMs(),...(dependencies.lockWait??{})}},nativeAuthority=>{entered.value=true;commitEntered=true;return commit(nativeAuthority);}),
      { budgetMs: nativeStopWaitBudgetMs(), ...(dependencies.lockWait ?? {}), retryBindingChange: advanceLeavesScopeAlone, onWait: () => { if (!commitWaitMarked) { commitWaitMarked = true; admissionProgress("lock-wait"); } } }):commit(null);
  } catch (error) {
    if (!commitEntered) { const failed = failAt("authority-commit-lock", error, "NGHF-AUTHORITY-RECOVERY", lockClock() - commitStartedMs); if (failed.lock) { admissionProgress("lock-held"); return failed; } }
    return { ...withDetail(fail("NGHF-COMMIT-EXCEPTION"), exceptionDetail(error)), commit: "unknown" };
  }
  if (!committed?.ok) return { ...withDetail(fail(neutralHostCommitFailure(committed ?? {}).code ?? "NGHF-COMMIT-FAILED"), neutralHostCommitFailure(committed ?? {}).detail), ...(committed?.timeLimit ? { stage: "host-commit", causeReason: "host-commit-time-limit" } : {}), ...(committed?.drift ? { drift: committed.drift } : {}), commit: committed?.commit ?? null };

  let postCommitStage = "attempt-admission";
  let attempt = null, releaseMarker = null;
  try {
    if (committed.noOp === true) {
      postCommitStage = "record-draft";
      const { status: testFirstEvidence, causes: testFirstCauses } = testFirstEvidenceDetail(physical, observation.final.testFirst);
      const drafted = (dependencies.draftRecord ?? draftRecord)({ state, observation, commitReadback: committed, testFirstEvidence, testFirstCauses, gitleaks: null });
      if (!drafted.ok) return { ...fail(drafted.code), commit: null };
      postCommitStage = "v4-publication";
      const published = (dependencies.writeRecord ?? writeHostObservedNativeGoldfishDispatchRecord)({
        repoRoot: physical, target: `evidence/dispatch-record-${state.binding.dispatchId}.json`, record: drafted.record,
      });
      postCommitStage = "authority-terminal-release";
      const delivery = publishNativeAuthorityTerminal({ physical, commonDir, pending, state, stored: null, published, terminalAssociation: null, record: drafted.record, noOp: true, lockWait: postCommitLockWait() });
      const deliveryResult = state.delivery ? { ...delivery, pendingSha256: pending.sha256, ...(typeof state.delivery.sliceId === "string" ? { sliceId: state.delivery.sliceId } : {}) } : null;
      const followUps = followUpNotes(observation.final);
      return { attempt: null, terminalAssociation: null, testFirstEvidence, testFirstBriefed: testFirstBriefedFromBinding(state.binding), gitleaks: null, ...(followUps.length > 0 ? { followUps } : {}), ...(deliveryResult ? { delivery: deliveryResult } : {}), status: "no-op-recorded", code: "NGHF-NOOP-RECORDED", noOp: true, commit: null, record: { target: published.target, sha256: published.sha256, authorship: "host-observed-local" } };
    }
    attempt = bindNativeGoldfishDispatchAttempt({ repoRoot: physical, runner, input: attemptInput,
      expectedPendingSha256: observedAttempt.pendingSha256 });
    postCommitStage = "record-draft";
    const { status: testFirstEvidence, causes: testFirstCauses } = testFirstEvidenceDetail(physical, observation.final.testFirst);
    const gitleaks = gitleaksReport(dependencies.gitleaksScan ?? scanChangedPathsWithGitleaks, physical, observation.final.changedPaths, hookLeftMs());
    const drafted = (dependencies.draftRecord ?? draftRecord)({ state, observation, commitReadback: committed, testFirstEvidence, testFirstCauses, gitleaks });
    if (!drafted.ok) return { ...fail(drafted.code), commit: committed.commit };
    const recordBytes = nativeAuthoredRecordBytes(drafted.record);
    postCommitStage = "observation-draft";
    const receipt = draftNativeGoldfishHostObservation({ state, observation,
      commitReadback: committed, record: drafted.record, nativeAdmission:concurrent?admission:null, root: physical,
      ...(!concurrent && admission?.headMoved ? { movedHead: { admittedHead: admission.candidateCommit, baselineCommit: admission.baselineCommit } } : {}) });
    if (!receipt.ok) return { ...fail(receipt.code), commit: committed.commit };
    postCommitStage = "private-observation";
    const stored = persistNativeGoldfishHostObservation({ commonDir, receipt: receipt.receipt,
      record: drafted.record, recordBytes });
    if (!stored.ok) return { ...fail(stored.code), commit: committed.commit };
    // C74 W9: the private observation now sits in the native namespace beside an armed member, so a stop that fails from here on (the record write, the attempt association, the release)
    // leaves the registry drift a lost release leaves. The marker is written NOW, with the phase the stop reached; before the record exists its public references are the ones the
    // record write and the admission file already determine (the record's digest is that of its bytes, the association slot holds the admission reference until the real one exists).
    releaseMarker = { pendingSha256: pending.sha256, observationSha256: stored.sha256, dispatchId: state.binding.dispatchId, commit: committed.commit, runner: state.runner, sessionId: state.sessionId, toolUseId: state.toolUseId,
      published: { target: `evidence/dispatch-record-${state.binding.dispatchId}.json`, sha256: nativeManagedDigest(recordBytes) }, terminalAssociation: { target: attempt.target, sha256: attempt.sha256 }, phase: "observed", state: "releasing", pid: process.pid };
    writeNativeGoldfishReleasePending({ commonDir, marker: releaseMarker });
    postCommitStage = "v4-publication";
    const published = (dependencies.writeRecord ?? writeHostObservedNativeGoldfishDispatchRecord)({
      repoRoot: physical, target: `evidence/dispatch-record-${state.binding.dispatchId}.json`, record: drafted.record,
    });
    releaseMarker = { ...releaseMarker, published: { target: published.target, sha256: published.sha256 }, phase: "record-published" };
    writeNativeGoldfishReleasePending({ commonDir, marker: releaseMarker });
    postCommitStage = "attempt-terminal-association";
    const terminalAssociation = writeNativeGoldfishAttemptTerminalAssociation({ repoRoot: physical, record: drafted.record, attempt });
    postCommitStage = "authority-terminal-release";
    // C73 G12a (1): the host commit has landed; whatever stops the registry writes below (a lock held past the wait, the time budget, a hook ended by the host) must not leave the
    // namespace drifted for every sibling. The marker names what a later process needs to finish them; it is removed once they completed.
    releaseMarker = { ...releaseMarker, terminalAssociation: { target: terminalAssociation.target, sha256: terminalAssociation.sha256 }, phase: "releasing" };
    writeNativeGoldfishReleasePending({ commonDir, marker: releaseMarker });
    let delivery;
    try { delivery=publishNativeAuthorityTerminal({physical,commonDir,pending,state,stored,published,terminalAssociation,record:drafted.record,lockWait:postCommitLockWait()}); }
    catch (error) { writeNativeGoldfishReleasePending({ commonDir, marker: { ...releaseMarker, state: "lost" } }); throw error; }
    clearNativeGoldfishReleasePending({ commonDir, pendingSha256: pending.sha256 });
    // C29 K-38: the briefed slice id rides along, so the stop outcome states which slice the commit evidence releases instead of assuming it.
    const deliveryResult = state.delivery?{...delivery,pendingSha256:pending.sha256,...(typeof state.delivery.sliceId==='string'?{sliceId:state.delivery.sliceId}:{})}:null;
    let checks = null;
    if (deliveryResult?.checkStatus) {
      postCommitStage = "checks-publication";
      checks = publishNativeDispatchChecks({ physical, dispatchId: state.binding.dispatchId, commit: committed.commit, published, delivery: deliveryResult });
    }
    // C71 B2 (W6): the files of running siblings this host commit left alone (their own host commit takes them), each with its owner.
    const followUps = followUpNotes(observation.final);
    return { attempt, terminalAssociation, testFirstEvidence, testFirstBriefed: testFirstBriefedFromBinding(state.binding), gitleaks, ...(followUps.length > 0 ? { followUps } : {}), ...(!concurrent && admission?.siblingOwnedPaths ? { siblingOwnedPaths: admission.siblingOwnedPaths } : {}),...(deliveryResult?{delivery:deliveryResult}:{}), ...(checks?{checks}:{}), status: "authored-commit-recorded", code: "NGHF-AUTHORED-RECORD-VERIFIED",
      commit: committed.commit, record: { target: published.target, sha256: published.sha256,
        authorship: "host-observed-local" } };
  } catch(error) {
    // C74 W9: a stop that raised after its marker was written is over: mark it lost, so the next reader finishes it without waiting for the pid to go.
    if (releaseMarker) writeNativeGoldfishReleasePending({ commonDir, marker: { ...releaseMarker, state: "lost" } });
    return { ...fail(`NGHF-${postCommitStage.toUpperCase()}-EXCEPTION`), causeCode:error?.code??null, causeMessage:error?.message??null, stage:postCommitStage, causeReason:causeReason(error), commit: committed.commit }; }
}

// The published dispatch record is immutable and carries no item-check verdict, so the verdict is published beside it as
// its own public file, bound to the record by sha. Exclusive create, no symlink follow, physical in-repo parent only.
const NATIVE_DISPATCH_CHECKS_SCHEMA = "pipeline.native-goldfish-dispatch-checks.v1";
function publishNativeDispatchChecks({ physical, dispatchId, commit, published, delivery }) {
  const target = `evidence/dispatch-checks-${dispatchId}.json`;
  if (!/^evidence\/[A-Za-z0-9._:-]+\.json$/u.test(target)) throw nativeManagedFault("native-checks-target");
  const path = resolve(physical, target), parent = dirname(path), info = lstatSync(parent);
  if (!info.isDirectory() || info.isSymbolicLink() || realpathSync(parent) !== parent) throw nativeManagedFault("native-checks-parent");
  const bytes = Buffer.from(`${JSON.stringify({ schema: NATIVE_DISPATCH_CHECKS_SCHEMA, dispatchId, commit, recordTarget: published.target,
    recordSha256: published.sha256, pendingSha256: delivery.pendingSha256, checkStatus: delivery.checkStatus }, null, 2)}\n`, "utf8");
  const fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), 0o644);
  try {
    let offset = 0;
    while (offset < bytes.length) { const count = writeSync(fd, bytes, offset, bytes.length - offset, offset); if (!(count > 0)) throw nativeManagedFault("native-checks-write"); offset += count; }
    fsyncSync(fd);
  } finally { closeSync(fd); }
  return { target, sha256: nativeManagedDigest(bytes) };
}

const nativeAuthorityTerminals=new WeakMap();
function nativeTerminalPublicRead(root,ref){
  if(!ref||typeof ref.target!=='string'||!/^evidence\/[A-Za-z0-9._:-]+\.json$/.test(ref.target))throw nativeManagedFault('native-terminal-public-reference');
  const path=resolve(root,ref.target),before=lstatSync(path);
  if(!before.isFile()||before.isSymbolicLink()||before.nlink!==1||before.size>1024*1024||realpathSync(path)!==path)throw nativeManagedFault('native-terminal-public-file');
  const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);
  try{const opened=fstatSync(fd),bytes=readFileSync(fd),after=lstatSync(path);
    if(before.dev!==opened.dev||before.ino!==opened.ino||after.dev!==opened.dev||after.ino!==opened.ino||before.mode!==after.mode
      ||before.mtimeMs!==after.mtimeMs||before.ctimeMs!==after.ctimeMs||bytes.length!==before.size||nativeManagedDigest(bytes)!==ref.sha256)throw nativeManagedFault('native-terminal-public-cas');
    return parseStrictJson(bytes);
  }finally{closeSync(fd);}
}
function publishNativeAuthorityTerminal({physical,commonDir,pending,state,stored,published,terminalAssociation,record,noOp=false,lockWait=null}){
  const repository=inspectSignedDescriptorCustodyRepository(physical);
  if(repository.commonDir!==commonDir)throw nativeManagedFault('native-terminal-repository');
  const terminalHandle=Object.freeze({});nativeAuthorityTerminals.set(terminalHandle,{repository,pendingSha256:pending.sha256,state,stored,published,terminalAssociation,record,noOp:noOp===true});
  // w237: no inspection here. completeNativeGoldfishAuthority makes the identical first call on the same handle with nothing written in between.
  return completeNativeGoldfishAuthority({repository,terminalHandle,lockWait});
}
export function inspectNativeGoldfishAuthorityTerminal({repository,terminalHandle}){
  const entry=nativeAuthorityTerminals.get(terminalHandle);
  if(!entry||entry.repository.primaryRoot!==repository.primaryRoot||entry.repository.commonDir!==repository.commonDir)throw nativeManagedFault('native-terminal-unowned');
  nativeManagedRepository(repository);
  const record=nativeTerminalPublicRead(repository.primaryRoot,entry.published);
  validateDispatchRecord(record);
  if(entry.noOp===true){
    if(record.taskId!==entry.state.binding.dispatchId||record.outcome!=='read-only-completed'||record.outcomeClassification?.kind!=='read-only'||record.commits.length!==0||(record.report?.changedFiles?.length??-1)!==0)throw nativeManagedFault('native-terminal-linkage');
    let currentPendingSha256=null;
    try{const internals=nativeGoldfishHostStateInternals;currentPendingSha256=internals.readPrivate(repository.commonDir,internals.key('pending',entry.state.runner,`${entry.state.sessionId}\0${entry.state.toolUseId}`)).sha256;}catch{currentPendingSha256=null;}
    if(currentPendingSha256!==entry.pendingSha256)throw nativeManagedFault('native-terminal-pending-cas');
    return Object.freeze({pendingSha256:entry.pendingSha256,noOp:true,recordSha256:entry.published.sha256,commit:null});
  }
  const association=nativeTerminalPublicRead(repository.primaryRoot,entry.terminalAssociation);
  if(nativeManagedDigest(nativeAuthoredRecordBytes(record))!==entry.published.sha256||record.taskId!==entry.state.binding.dispatchId
    ||record.outcome!=='completed'||record.outcomeClassification?.kind!=='authored-commit'
    ||association.schema!=='pipeline.dispatch-attempt-terminal.v1'||association.taskId!==record.taskId
    ||association.terminalSha256!==entry.published.sha256||association.terminalPath!==entry.published.target)throw nativeManagedFault('native-terminal-linkage');
  const observed=readNativeGoldfishHostObservation({commonDir:repository.commonDir,taskId:record.taskId,candidateCommit:record.candidateCommit,record,recordBytes:nativeAuthoredRecordBytes(record)});
  if(!observed.ok||observed.sha256!==entry.stored.sha256)throw nativeManagedFault('native-terminal-observation-cas');
  // w237: a compare-and-swap on the pending file's bytes. The stop authenticated exactly these bytes against the registry when it read them; asking the
  // registry again here (a lock cycle on Windows) added nothing to a digest comparison, and the lock-held writes that follow re-scan the registry.
  let currentPendingSha256=null;
  try{const internals=nativeGoldfishHostStateInternals;currentPendingSha256=internals.readPrivate(repository.commonDir,internals.key('pending',entry.state.runner,`${entry.state.sessionId}\0${entry.state.toolUseId}`)).sha256;}catch{currentPendingSha256=null;}
  if(currentPendingSha256!==entry.pendingSha256)throw nativeManagedFault('native-terminal-pending-cas');
  return Object.freeze({pendingSha256:entry.pendingSha256,terminalAssociationSha256:entry.terminalAssociation.sha256,observationSha256:observed.sha256,recordSha256:entry.published.sha256,
    commit:Array.isArray(record.commits)&&record.commits.length===1&&typeof record.commits[0]==='string'?record.commits[0]:null});
}

// C73 G12a (1)/(2): finishes the post-commit registry writes of a stop that landed its host commit and lost them (see writeNativeGoldfishReleasePending). Called by the next stop's terminal prepare
// and by a commit that meets the drift this leaves; never throws, and a marker it cannot finish stays for the next reader. The same inspection and the same writes as the stop's own release run, on a
// terminal handle rebuilt from the marker's public references (re-read and re-verified there); only a dispatch whose host commit is on HEAD is finished, and the item checks are left to their owner.
export function finishLostNativeAuthorityReleases({repository,lockWait=null,exceptPendingSha256=null}){
  const finished=[],left=[];finished.left=left;
  for(const marker of listNativeGoldfishReleasePending({commonDir:repository.commonDir})){
    if(marker.pendingSha256===exceptPendingSha256)continue;
    try{
      if(!releasePendingIsFinishable(marker)||!hostCommitLanded(repository.primaryRoot,marker.dispatchId,marker.commit))continue;
      const internals=nativeGoldfishHostStateInternals;
      let pending=null;try{pending=internals.readPrivate(repository.commonDir,internals.key('pending',marker.runner,`${marker.sessionId}\0${marker.toolUseId}`));}catch{pending=null;}
      const [inventory]=readNativeManagedInventory(repository,'native-goldfish');
      if(pending===null||pending.sha256!==marker.pendingSha256||inventory.entries.some(row=>row.relativePath===`authority-terminal-${marker.pendingSha256}.json`)){clearNativeGoldfishReleasePending({commonDir:repository.commonDir,pendingSha256:marker.pendingSha256});continue;}
      // C74 W9: a marker of an early phase (the stop failed before its release stage) can name no association yet: its slot holds the admission reference. What the finisher can prove it finishes:
      // the record is re-read by the digest the marker holds, and the association is written exactly as the stop would have; with no record there is nothing to prove and the marker stays.
      let terminalAssociation=marker.terminalAssociation;
      if(marker.phase!==undefined&&marker.phase!=='releasing'){
        let record=null;try{record=validateDispatchRecord(nativeTerminalPublicRead(repository.primaryRoot,marker.published));}catch{record=null;}
        if(record===null){left.push({dispatchId:marker.dispatchId,reason:'record-not-published'});continue;}
        try{terminalAssociation=writeNativeGoldfishAttemptTerminalAssociation({repoRoot:repository.primaryRoot,record,attempt:marker.terminalAssociation});}
        catch{left.push({dispatchId:marker.dispatchId,reason:'association-not-provable'});continue;}
      }
      const terminalHandle=Object.freeze({});
      nativeAuthorityTerminals.set(terminalHandle,{repository,pendingSha256:marker.pendingSha256,state:pending.value,stored:{sha256:marker.observationSha256},published:marker.published,terminalAssociation:{target:terminalAssociation.target,sha256:terminalAssociation.sha256}});
      prepareNativeGoldfishAuthorityTerminal({repository,pendingSha256:marker.pendingSha256,lockWait,finishLost:false});
      completeNativeGoldfishAuthority({repository,terminalHandle,lockWait,skipChecks:true});
      clearNativeGoldfishReleasePending({commonDir:repository.commonDir,pendingSha256:marker.pendingSha256});
      finished.push(marker.dispatchId);
    }catch{/* the marker stays for the next reader */}
  }
  return finished;
}
lostReleaseHooks.finish=finishLostNativeAuthorityReleases;
