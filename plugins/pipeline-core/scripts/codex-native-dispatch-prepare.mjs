#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * Agent-run Codex prepare route for a governed Goldfish dispatch (candidate 20d, G20-63).
 *
 *   node <plugin-root>/scripts/codex-native-dispatch-prepare.mjs prepare --root <repository-root> --briefing scratch/<briefing>.md
 *
 * WHY. MEASURED 2026-11-08 (Codex CLI 0.167.0): Codex never runs a PreToolUse hook for the spawn_agent tool, so hooks/guard-dispatch.mjs
 * never admitted a Codex Goldfish: no briefing route record, no governed slice queue row, no native pending state. A Codex child
 * therefore was never host-committed, no slice was integrated, and the next module stayed DBG-MODULE-NOT-RUNNABLE. SubagentStart and
 * SubagentStop DO fire on Codex, and they already bind and host-commit a child that has a pending state (hooks/native-goldfish-host.mjs).
 * This command is the missing admission: the Elephant runs it ONCE per dispatch, from the generated briefing file, before spawn_agent.
 *
 * WHAT IT DOES. It builds the hook input Codex would have sent for that spawn_agent call (tool_name spawn_agent, agent_type from the
 * briefing's own binding, message = the briefing bytes, the Codex session id, a deterministic prepared-dispatch token as tool_use_id) and
 * runs hooks/guard-dispatch.mjs on it as a child process, exactly as the Antigravity adapter runs its nested guards. The admission is
 * therefore the guard's own, not a copy: the same carrier, generated-briefing, route-record, second-writer, scope, governed-queue and
 * native-pending checks, the same codes, the same repair texts, the same records, the same hook-observed session owner. A refusal is
 * the guard's refusal (exit 2, its code and text) and, like in the hook, leaves no state behind. On success it reads the pending state
 * back (an exit 0 of the guard alone does not prove one was written) and prints the spawn_agent arguments to use.
 *
 * HONEST LIMITS. (1) The session id is the one the Codex runtime exposes to its shell (CODEX_SESSION_ID or CODEX_THREAD_ID, the source
 * lib/model-role-host-identity.mjs already uses); that it equals the session_id of the later SubagentStart payload is provable only in a
 * real Codex run. (2) The SubagentStart payload has no field that could carry the prepared token, so the binding stays the existing
 * rule: exactly one unclaimed pending state of this session whose agent type and model match, inside the bind window. The token is
 * informational and names the state. (3) The prepared state is idempotent: a second prepare of the same briefing, and a later PreToolUse
 * admission of it (should a future Codex fire the hook), reuse it and write no second queue row or pending state.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { observeGovernanceScope } from "../lib/governance-scope.mjs";
import { resolveModelRoleHostSessionIdentity } from "../lib/model-role-host-identity.mjs";
import { DISPATCH_ADMISSION_BRIEFING_RUNNERS, parseNativeGoldfishBriefing } from "../lib/native-goldfish-host-return.mjs";
import { CODEX_POINTER_RECORD_SUBDIRS, loadReferencedBriefing, renderCodexPointerMessage, renderPointerPrompt } from "../lib/briefing-file-reference.mjs";
import { NATIVE_GOLDFISH_CODEX_PREPARED_START_BINDING_TTL_MS, findUnclaimedCodexPending, nativeGoldfishHostStateInternals } from "../lib/native-goldfish-host-state.mjs";
import { scopesOverlap } from "../lib/slice-queue.mjs";
import { resolveGitCommonDir } from "../lib/po-key-directory.mjs";
import { hostCommitWaitCommand } from "../lib/native-goldfish-stop-outcome.mjs";
import { coverOnboardingOutput } from "../lib/onboarding-consent-scope.mjs";
import { recordSplitWaveLaunches } from "../lib/parallel-wave-gate.mjs";

export const CODEX_PREPARE_SCHEMA = "pipeline.codex-native-dispatch-prepare.v1";
const GUARD = fileURLToPath(new URL("../hooks/guard-dispatch.mjs", import.meta.url));
const WAIT_SCRIPT = fileURLToPath(new URL("./wait-host-commit.mjs", import.meta.url));
const BRIEFING_FILE = /^scratch\/[A-Za-z0-9][A-Za-z0-9._/-]{0,200}\.md$/u;
const MAX_BRIEFING_BYTES = 1024 * 1024;
// The guard's own admission budget is 300 s (guard-dispatch ADMISSION_BUDGET_MS); the child gets a little more.
const GUARD_TIMEOUT_MS = 330_000;
const clean = (text, max) => String(text).replace(/[\u0000-\u001f\u007f]+/gu, " ").trim().slice(0, max);
// The one digest definition of the briefing text (guard-dispatch briefingSha256): CRLF normalised to LF, nothing else.
const briefingDigest = (text) => createHash("sha256").update(text.replace(/\r\n/gu, "\n"), "utf8").digest("hex");
const rejected = (code, reason, repair) => ({ schema: CODEX_PREPARE_SCHEMA, status: "rejected", code, reason, ...(repair ? { repair } : {}), modelCalls: 0 });

/** Pre-lock startup diagnostic for sandbox subprocess refusals (EPERM) and unborn HEAD repositories. */
export function diagnoseCodexStartupFailure({ root, error = null } = {}) {
  if (error?.code === "EPERM" || error?.code === "EACCES") {
    return rejected("CODEX-PREPARE-SANDBOX-EPERM",
      `sandbox refused subprocess execution (${error.code}) while preparing Codex dispatch`,
      "run outside the restrictive sandbox or inspect sandbox capability with node <plugin-root>/scripts/codex-sandbox-preflight.mjs");
  }
  if (typeof root === "string" && root !== "") {
    const head = spawnSync("git", ["-C", root, "rev-parse", "--verify", "HEAD^{commit}"], {
      encoding: "utf8", shell: false, timeout: 10_000, stdio: ["ignore", "pipe", "pipe"],
    });
    if (head.error?.code === "EPERM" || head.error?.code === "EACCES") {
      return rejected("CODEX-PREPARE-SANDBOX-EPERM",
        `sandbox refused git HEAD check (${head.error.code}) while preparing Codex dispatch`,
        "run outside the restrictive sandbox or inspect sandbox capability with node <plugin-root>/scripts/codex-sandbox-preflight.mjs");
    }
    if (head.status !== 0) {
      return rejected("CODEX-PREPARE-UNBORN-HEAD",
        "repository has no commits yet (unborn HEAD); role and baseline resolution require an initial commit before dispatching",
        "create an initial commit on a branch (e.g. git commit -m 'init') and run prepare again");
    }
  }
  return null;
}
// C66 WP-6 (S3): the spawn message may be a verified pointer to the prepared briefing file instead of the retyped briefing. No host probe of Codex start
// context has run (not probed), so the route is OFF unless this exact value is set; any other value keeps the full text. The stop hook re-checks the digest.
export const CODEX_BRIEFING_BY_REFERENCE_ENV = "PIPELINE_CODEX_BRIEFING_BY_REFERENCE";
export const CODEX_BRIEFING_BY_REFERENCE_SUPPORTED = "supported";
// C72 W1-B (B12): the one line that says why the full briefing text is delivered and how to change it; the default itself is unchanged.
const FULL_TEXT_NOTE = `full-text delivery: the by-reference route is off unless ${CODEX_BRIEFING_BY_REFERENCE_ENV}=${CODEX_BRIEFING_BY_REFERENCE_SUPPORTED} is set; set it to hand the child a verified pointer to the briefing file instead of the whole text`;
export const CODEX_POINTER_RECORD_SCHEMA = "pipeline.codex-briefing-by-reference.v1";
const rawSha256 = (text) => createHash("sha256").update(text, "utf8").digest("hex");
/** The private record of a pointer delivery, keyed by the prepared token; the SubagentStop hook compares the file with it. `false` when it cannot be kept. */
function recordPointerBriefing({ commonDir, pendingToken, sessionId, dispatchId, path, sha256 }) {
  const { key, writeExclusive, readPrivate } = nativeGoldfishHostStateInternals;
  const name = key("briefing", "codex", pendingToken);
  const subdirs = [...CODEX_POINTER_RECORD_SUBDIRS];
  try { writeExclusive(commonDir, name, { schema: CODEX_POINTER_RECORD_SCHEMA, sessionId, dispatchId, path, sha256 }, subdirs); return true; }
  catch { try { return readPrivate(commonDir, name, subdirs).value.sha256 === sha256; } catch { return false; } }
}

function readBriefing(root, relativePath) {
  const fail = (reason) => rejected("CODEX-PREPARE-BRIEFING-FILE", reason,
    "write the briefing with node <plugin-root>/scripts/dispatch-briefing.mjs build --package <package.json> --out scratch/<briefing>.md and pass that repository-relative path");
  if (typeof relativePath !== "string" || !BRIEFING_FILE.test(relativePath) || relativePath.split("/").some((part) => part === "." || part === "..")) {
    return { rejection: fail("--briefing must be a repository-relative scratch/*.md path") };
  }
  try {
    const lexical = resolve(root, relativePath);
    const rel = relative(root, lexical);
    if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return { rejection: fail("the briefing path leaves the repository") };
    const info = lstatSync(lexical);
    if (!info.isFile() || info.isSymbolicLink() || info.size < 2 || info.size > MAX_BRIEFING_BYTES || realpathSync(lexical) !== lexical) {
      return { rejection: fail("the briefing is not a regular, unlinked file of bounded size") };
    }
    return { text: readFileSync(lexical, "utf8") };
  } catch { return { rejection: fail("the briefing file cannot be read") }; }
}

const DEFAULT_WAIT_FOR_CLAIM_CLI_MS = 4_000;
const DEFAULT_POLL_INTERVAL_MS = 200;
const syncSleepMs = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * Prepares ONE governed Codex Goldfish dispatch. `spawn` and `env` are seams for tests; the defaults are the real ones.
 * Returns a closed result object: status "prepared" (use result.spawn_agent), "not-applicable" (an ungoverned repository: nothing to
 * prepare) or "rejected" (the guard's or this command's code, reason and repair; no state was left).
 */
export function prepareCodexNativeDispatch({
  root, briefing, claim = false, waveQueue = false, queueSeq = null, env = process.env, spawn = spawnSync,
  waitForClaimMs = 0, pollIntervalMs = DEFAULT_POLL_INTERVAL_MS, sleepFn = syncSleepMs,
} = {}) {
  let physicalRoot;
  try { physicalRoot = realpathSync(resolve(root)); } catch { return rejected("CODEX-PREPARE-ROOT", "--root is not a readable directory", "pass the repository root"); }
  const read = readBriefing(physicalRoot, briefing);
  if (read.rejection) return read.rejection;
  const text = read.text;
  const parsed = parseNativeGoldfishBriefing(text, { runners: DISPATCH_ADMISSION_BRIEFING_RUNNERS });
  // A briefing without a valid Codex binding names no worker type; the guard then refuses it with its own carrier or marker code.
  const agentType = parsed.ok && typeof parsed.binding.nativeAgentType === "string" ? parsed.binding.nativeAgentType : "default";
  if (!observeGovernanceScope({ rootDir: physicalRoot }).requiresEnforcement) {
    return { schema: CODEX_PREPARE_SCHEMA, status: "not-applicable", code: "CODEX-PREPARE-NOT-GOVERNED",
      reason: "this repository is not enrolled in Pipeline governance, so no admission applies and no state was written",
      briefingDelivery: "full-text", briefingDeliveryNote: FULL_TEXT_NOTE, spawn_agent: { agent_type: agentType, message: text, fork_turns: "none" }, modelCalls: 0 };
  }
  const identity = resolveModelRoleHostSessionIdentity({ runner: "codex", env });
  if (!identity.ok) {
    return rejected("CODEX-PREPARE-SESSION-UNAVAILABLE", `the Codex session id is unavailable (${identity.code})`,
      "run this command from the Codex session's own shell (it exposes CODEX_THREAD_ID); the pending state is bound to that session, and a shell outside it cannot prepare a dispatch for it");
  }
  const startupDiag = diagnoseCodexStartupFailure({ root: physicalRoot });
  if (startupDiag) return startupDiag;
  const commonDir = resolveGitCommonDir(physicalRoot);
  const dispatchId = parsed.ok ? parsed.binding.dispatchId : null;
  // C66 WP-6 (S2 change A, greenfield F4): the launch handshake is serial. A started child is matched to its prepared state by session, agent type, model and
  // age only (the start event carries no dispatch id), so a second unclaimed state of this session would leave a child unbound. Refuse BEFORE the admission
  // runs (a refusal leaves no state); the same dispatch prepared again is idempotent and never "another dispatch"; a state whose window passed does not block.
  const waitBudgetMs = Number.isFinite(waitForClaimMs) && waitForClaimMs > 0 ? Math.trunc(waitForClaimMs) : 0;
  const stepMs = Number.isFinite(pollIntervalMs) && pollIntervalMs > 0 ? Math.trunc(pollIntervalMs) : DEFAULT_POLL_INTERVAL_MS;
  const sleep = typeof sleepFn === "function" ? sleepFn : syncSleepMs;
  const waitDeadline = Date.now() + waitBudgetMs;
  let waitedMs = 0;
  let waiting = typeof commonDir === "string" && dispatchId !== null ? findUnclaimedCodexPending({ commonDir, sessionId: identity.sessionId, exceptDispatchId: dispatchId }) : null;
  const waveQueueActive = waveQueue === true;
  while (waiting?.ok && !waveQueueActive && waitedMs < waitBudgetMs) {
    const remainingWall = waitDeadline - Date.now();
    if (remainingWall <= 0) break;
    const slice = Math.min(stepMs, waitBudgetMs - waitedMs, remainingWall);
    if (slice <= 0) break;
    sleep(slice);
    waitedMs += slice;
    waiting = findUnclaimedCodexPending({ commonDir, sessionId: identity.sessionId, exceptDispatchId: dispatchId });
  }
  if (waiting?.ok && (!waveQueueActive || !/^prepared-codex-wave-/u.test(waiting.toolUseId ?? ""))) {
    return rejected("CODEX-PREPARE-UNCLAIMED-PENDING",
      `this session still holds the prepared dispatch ${waiting.dispatchId}, whose child has not started yet; a child is bound to its prepared state by session, agent type and model only, so a second prepared dispatch would leave one child unbound`,
      `spawn the prepared dispatch ${waiting.dispatchId} first (spawn_agent with the agent_type and message of its prepare answer, within its ${Math.round(NATIVE_GOLDFISH_CODEX_PREPARED_START_BINDING_TTL_MS / 1000)} second bind window), then run this prepare again; for disjoint parallel waves use prepare-wave --root <root> --briefings <b1,b2,...> so workers are queued in FIFO order. If that spawn will not happen, this refusal ends when its bind window passes`);
  }
  // C66 WP-6 (S3): the route that hands the child a pointer instead of the retyped briefing is verified BEFORE the admission too, so a pointer that does not
  // verify leaves no state. Off unless the switch above says it is supported.
  const byReference = env[CODEX_BRIEFING_BY_REFERENCE_ENV] === CODEX_BRIEFING_BY_REFERENCE_SUPPORTED;
  const pointerMessage = byReference ? renderCodexPointerMessage({ text, path: briefing }) : null;
  if (byReference) {
    const loaded = pointerMessage === null ? null : loadReferencedBriefing({ root: physicalRoot, prompt: renderPointerPrompt({ text, path: briefing }), subagentType: "worker" });
    if (!loaded?.ok || loaded.text !== text) {
      return rejected("CODEX-PREPARE-POINTER-UNVERIFIED", `the briefing file does not verify as a pointer target (${loaded?.code ?? "no generator marker line"}${loaded?.message ? `: ${clean(loaded.message, 300)}` : ""})`,
        `regenerate the briefing with node <plugin-root>/scripts/dispatch-briefing.mjs build --package <package.json> --out ${briefing} and run prepare again; without the by-reference switch the full briefing text is returned`);
    }
  }
  // Each prepare names its pending state with a fresh token (the briefing digest and the time), so a state whose bind window passed never
  // collides with the next prepare; a reused state keeps the token it was written with, and that one is reported below.
  const seqLabel = Number.isInteger(queueSeq) && queueSeq >= 1 && queueSeq <= 999 ? String(queueSeq).padStart(2, "0") : "01";
  const freshToken = `${waveQueueActive ? `prepared-codex-wave-${seqLabel}-` : "prepared-codex-"}${createHash("sha256").update(`${briefingDigest(text)}\0${Date.now()}`).digest("hex")}`;
  const hookInput = { hook_event_name: "PreToolUse", tool_name: "spawn_agent", tool_use_id: freshToken, session_id: identity.sessionId, cwd: physicalRoot,
    tool_input: { agent_type: agentType, message: text } };
  const ran = spawn(process.execPath, [GUARD], { cwd: physicalRoot, input: JSON.stringify(hookInput), encoding: "utf8", timeout: GUARD_TIMEOUT_MS,
    maxBuffer: 8 * 1024 * 1024, env: { ...env, CLAUDE_PROJECT_DIR: physicalRoot } });
  const stderr = String(ran.stderr ?? "");
  if (ran.error?.code === "EPERM" || ran.error?.code === "EACCES") {
    return diagnoseCodexStartupFailure({ error: ran.error });
  }
  if (ran.error || ran.status === null || (ran.status !== 0 && ran.status !== 1 && ran.status !== 2)) {
    return rejected("CODEX-PREPARE-GUARD-FAILED", `the dispatch admission did not complete (${clean(ran.error?.code ?? ran.error?.name ?? ran.signal ?? `exit ${ran.status}`, 60)})`,
      "run the same command again; if it repeats, inspect the session authority with node <plugin-root>/scripts/session-authority-repair.mjs inspect --root <repository-root>");
  }
  if (ran.status === 2) {
    // C66 WP-6 (S2 change B): the admission already compares the briefing's model and effort with the configured route and refuses a difference here, at
    // preparation and before any spawn, but under a generic code (SDC-AUTHORITY-UNAVAILABLE). Name it, and name the repair that fixes it.
    if (/native-configured-route-mismatch/u.test(stderr)) {
      return rejected("CODEX-PREPARE-ROUTE-MISMATCH",
        `the briefing's model or effort (${parsed.ok ? `${clean(parsed.binding.model, 60)} / ${clean(parsed.binding.effort, 20)}` : "unreadable"}) differs from the route configured for this role, or the route is not in its default state, or the checkout is not on a branch; a Codex child launched like this would be refused its host commit at the stop (${clean(stderr, 600)})`,
        "regenerate the briefing with node <plugin-root>/scripts/dispatch-briefing.mjs build (it reads the configured route), make sure the checkout is on a branch, and run prepare again; a refusal leaves no state. A route that should change is changed by the PO in pipeline.user.yaml, never in the briefing");
    }
    const code = /BLOCKED \(guard-dispatch[^)]*\): ([A-Za-z0-9][A-Za-z0-9._-]{0,63}):/u.exec(stderr)?.[1] ?? "CODEX-PREPARE-GUARD-REFUSED";
    return rejected(code, clean(stderr, 1500), "the refusal text carries its own repair; fix the briefing or the state it names, then run prepare again (a refusal leaves no state)");
  }
  // Exit 0 does not prove a pending state exists: the guard also admits a dispatch whose native preparation failed with a WARNING.
  try { recordSplitWaveLaunches({ commonDir, prompts: [text] }); } catch { /* diagnostic wave tracking */ }
  const pending = typeof commonDir === "string" && dispatchId !== null ? findUnclaimedCodexPending({ commonDir, sessionId: identity.sessionId, dispatchId }) : null;
  if (!pending?.ok) {
    return rejected("CODEX-PREPARE-NOT-PREPARED", `the admission ran but left no pending state for this session${stderr.trim() === "" ? "" : `: ${clean(stderr, 800)}`}`,
      "name the cause above, fix it and run prepare again; do not call spawn_agent without a prepared state, its work would not be host-committed");
  }
  const bindWindowSeconds = Math.round(NATIVE_GOLDFISH_CODEX_PREPARED_START_BINDING_TTL_MS / 1000);
  const warnings = stderr.trim() === "" ? [] : [clean(stderr, 1500)];
  const preparedToken = pending.toolUseId;
  // C66 WP-6 (S3): the pointer is delivered only when its private digest record is kept (the stop hook compares the file with it); otherwise the full text.
  const briefingSha256 = rawSha256(text);
  const pointer = pointerMessage !== null && recordPointerBriefing({ commonDir, pendingToken: preparedToken, sessionId: identity.sessionId, dispatchId, path: briefing, sha256: briefingSha256 });
  if (pointerMessage !== null && !pointer) warnings.push("the by-reference switch is on but the digest record of this prepared state could not be kept, so the full briefing text is returned");
  const briefingDelivery = pointer ? "pointer" : "full-text";
  // C73 S4a (Codex greenfield 2026-11-30): the run guessed the model and the reasoning effort; the exact call, from the briefing's own binding, as one copyable line.
  const spawnCall = parsed.ok && typeof parsed.binding.model === "string" && typeof parsed.binding.effort === "string"
    ? `spawn_agent(agent_type=${JSON.stringify(agentType)}, model=${JSON.stringify(parsed.binding.model)}, reasoning_effort=${JSON.stringify(parsed.binding.effort)}, fork_turns="none", message=${pointer ? JSON.stringify(pointerMessage) : `<the exact text of ${briefing}, which is spawn_agent.message of this answer>`})` : null;
  // C73 G7c (G1 follow-up): Codex has no PostToolUse hook that could print it after the spawn, so the prepare answer carries the exact wait command (`after` = this preparation).
  const waitAfter = new Date().toISOString();
  const waitCommand = dispatchId === null ? null : hostCommitWaitCommand({ root: physicalRoot, dispatchId, after: waitAfter });
  // C75 M1 (T-C9 follow-up): the same wait as a command action, so the recorded onboarding consent (step dispatch-prepare) covers it at the output edge below and prints its
  // escalation justification; the plain string above stays for every reader of it. Without a recorded yes the answer is returned unchanged.
  const waitAction = waitCommand === null ? null : { kind: "command", executable: "node", argv: [WAIT_SCRIPT, "--root", physicalRoot, "--dispatch", dispatchId, "--after", waitAfter], mutation: false, requiresConfirmation: true };
  const spawnAgent = { agent_type: agentType, message: pointer ? pointerMessage : text, fork_turns: "none" };
  const allowedPathsCount = parsed.ok && Array.isArray(parsed.binding?.allowedPaths) ? parsed.binding.allowedPaths.length : 0;
  const routeReadiness = {
    role: spawnAgent.agent_type,
    isolation: "worktree-or-disjoint-scope",
    allowedPathsCount,
    routeFilePresent: true,
    lossRecovery: "If the child loses its dispatch route or hits stage-0, stop that attempt immediately and re-run prepare + spawn_agent fresh from the same bound briefing; never hand-edit in the coordinator.",
  };
  const prepared = { schema: CODEX_PREPARE_SCHEMA, status: "prepared", dispatchId, preparedToken, bindWindowSeconds, briefingDelivery, ...(claim === true ? { claimMode: "coupled" } : {}), ...(spawnCall === null ? {} : { spawnCall }), ...(waitCommand === null ? {} : { hostCommitWaitCommand: waitCommand, hostCommitWaitAction: waitAction }),...(briefingDelivery === "full-text" && !byReference ? { briefingDeliveryNote: FULL_TEXT_NOTE } : {}), briefingSha256,
    routeReadiness,
    // C66 TA1 (T8): like the Critic path, the child starts from its briefing alone and never inherits the parent's history.
    spawn_agent: spawnAgent,
    waitContract: { minTimeoutMs: 240_000, maxIdleProbesWhileWorkerRunning: 2 },
    ...(warnings.length > 0 ? { warnings } : {}),
    next: `Call spawn_agent now with exactly spawn_agent.agent_type and spawn_agent.message (${pointer ? `the pointer to the verified briefing file ${briefing}, which must stay unchanged until the child has stopped; the SubagentStop hook refuses the host commit of a changed file` : "the verified briefing bytes"})${spawnCall === null ? "" : ", and the model and reasoning_effort that spawnCall names (the briefing's own binding)"} within ${bindWindowSeconds} seconds of this preparation; the SubagentStart hook binds the started child to the prepared state and the SubagentStop hook host-commits its work. After spawning, call wait_agent with timeout_ms >= 240000 (4 minutes) and do NOT busy-poll git status/cat/rg while the worker is running (>2 passive probes are blocked with GUARD-ORCHESTRATOR-BUSY-POLL). If the window passes first, run prepare again (it reuses the prepared state while the window is open).${waitCommand === null ? "" : " When the child has stopped, run hostCommitWaitCommand (it waits for the host commit and prints its result)."}`,
    modelCalls: 0 };
  return coverOnboardingOutput(prepared, { rootDir: physicalRoot });
}

/**
 * C92-E1 (TabletApp_codex P0 #1): prepare a whole disjoint-scope Codex parallel wave in ONE call.
 * Validates every briefing file and verifies strictly disjoint allowedPaths across all slices BEFORE
 * writing any pending state, then prepares each slice in FIFO wave-queue order (`prepared-codex-wave-<seq>-<hex>`).
 */
export function prepareCodexNativeDispatchWave({ root, briefings, env = process.env, spawn = spawnSync } = {}) {
  if (!Array.isArray(briefings) || briefings.length < 1 || briefings.length > 16) {
    return rejected("CODEX-PREPARE-WAVE-ARGUMENTS", "prepare-wave requires 1 to 16 comma-separated briefing paths under scratch/*.md",
      "node <plugin-root>/scripts/codex-native-dispatch-prepare.mjs prepare-wave --root <repository-root> --briefings scratch/a.md,scratch/b.md");
  }
  let physicalRoot;
  try { physicalRoot = realpathSync(resolve(root)); } catch { return rejected("CODEX-PREPARE-ROOT", "--root is not a readable directory", "pass the repository root"); }
  const loaded = [];
  for (const briefing of briefings) {
    const read = readBriefing(physicalRoot, briefing);
    if (read.rejection) return read.rejection;
    const parsed = parseNativeGoldfishBriefing(read.text, { runners: DISPATCH_ADMISSION_BRIEFING_RUNNERS });
    if (!parsed.ok || !Array.isArray(parsed.binding?.allowedPaths) || parsed.binding.allowedPaths.length === 0) {
      return rejected("CODEX-PREPARE-WAVE-BRIEFING-INVALID", `wave briefing ${briefing} has no valid Codex binding with allowedPaths`,
        "regenerate each wave briefing with dispatch-briefing.mjs build and disjoint allowedPaths");
    }
    loaded.push({ briefing, dispatchId: parsed.binding.dispatchId, allowedPaths: parsed.binding.allowedPaths });
  }
  for (let i = 0; i < loaded.length; i += 1) {
    for (let j = i + 1; j < loaded.length; j += 1) {
      if (scopesOverlap(loaded[i].allowedPaths, loaded[j].allowedPaths)) {
        return rejected("CODEX-PREPARE-WAVE-SCOPE-OVERLAP",
          `wave briefings ${loaded[i].dispatchId} and ${loaded[j].dispatchId} have overlapping allowedPaths; parallel Codex waves require strictly disjoint scopes`,
          "split the write scopes cleanly or run overlapping slices sequentially");
      }
    }
  }
  const workers = [];
  for (let i = 0; i < loaded.length; i += 1) {
    const res = prepareCodexNativeDispatch({ root: physicalRoot, briefing: loaded[i].briefing, waveQueue: true, queueSeq: i + 1, env, spawn });
    if (res.status === "rejected") return { ...res, waveIndex: i + 1, preparedCount: workers.length };
    workers.push({ queueSeq: i + 1, ...res });
  }
  return {
    schema: CODEX_PREPARE_SCHEMA,
    status: "prepared-wave",
    waveSize: workers.length,
    workers,
    next: `Spawn each worker in queueSeq order (1..${workers.length}) using its spawn_agent fields within the bind window; SubagentStart claims each disjoint wave entry in FIFO order.`,
    modelCalls: 0,
  };
}

function argvRequest(argv) {
  if (argv[0] === "prepare-wave" && argv.length === 5 && argv[1] === "--root" && argv[3] === "--briefings") {
    const briefings = argv[4].split(",").map((s) => s.trim()).filter(Boolean);
    return { mode: "wave", root: argv[2], briefings };
  }
  if ((argv.length !== 5 && !(argv.length === 6 && (argv[5] === "--claim" || argv[5] === "--wave-queue")))
    || argv[0] !== "prepare" || argv[1] !== "--root" || argv[3] !== "--briefing") return null;
  return { mode: "single", root: argv[2], briefing: argv[4], claim: argv[5] === "--claim", waveQueue: argv[5] === "--wave-queue" };
}

const CODEX_PREPARE_HELP = `Usage: codex-native-dispatch-prepare.mjs prepare --root <repository-root> --briefing scratch/<briefing>.md [--claim | --wave-queue]
       codex-native-dispatch-prepare.mjs prepare-wave --root <repository-root> --briefings scratch/<b1>.md,scratch/<b2>.md
       codex-native-dispatch-prepare.mjs --help | -h

Admits one generated Goldfish briefing (or a disjoint-scope parallel wave) on Codex through guard-dispatch.mjs,
writes its pending SubagentStart state(s), and prints the exact spawn_agent arguments and wait contract.
`;

export function runCodexNativeDispatchPrepareCli(cliArgs) {
  const request = argvRequest(cliArgs);
  const result = request === null
    ? rejected("CODEX-PREPARE-ARGUMENTS", "expected exactly: prepare --root <repository-root> --briefing scratch/<briefing>.md",
      "node <plugin-root>/scripts/codex-native-dispatch-prepare.mjs prepare --root <repository-root> --briefing scratch/<briefing>.md")
    : request.mode === "wave"
      ? prepareCodexNativeDispatchWave({ root: request.root, briefings: request.briefings })
      : prepareCodexNativeDispatch({ ...request, waitForClaimMs: DEFAULT_WAIT_FOR_CLAIM_CLI_MS });
  return { status: result.status === "rejected" ? 2 : 0, result };
}

if (isDirectInvocation(import.meta.url)) {
  const cliArgs = process.argv.slice(2);
  if (cliArgs.length === 1 && (cliArgs[0] === "--help" || cliArgs[0] === "-h")) {
    process.stdout.write(CODEX_PREPARE_HELP);
    process.exit(0);
  }
  const { status, result } = runCodexNativeDispatchPrepareCli(cliArgs);
  process.stdout.write(`${JSON.stringify(result)}\n`);
  process.exit(status);
}
