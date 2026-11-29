#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

import { createHash } from "node:crypto";
import { lstatSync, readFileSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { persistPendingAdvisorProhibitionBindings, prepareAdvisorProhibitionBindings } from "../lib/advisor-prohibition-binding.mjs";
import { persistPendingDispatchBudgetBindings } from "../lib/dispatch-budget-binding.mjs";
import { designReviewRoundFinding, dispatchBudgetBinding, dispatchFindings, fanoutDispatchFindings, parseDispatchSlice } from "../lib/dispatch-policy.mjs";
import { listUnreceiptedDesignReviewRounds } from "../lib/design-review-observation.mjs";
import { recordDispatchBriefingRoute } from "../lib/dispatch-briefing-route-record.mjs";
import { isDirectInvocation, isDirectInvocation as isGovernanceHookEntry } from "../lib/entrypoint.mjs";
import { appendEvent, liveSlices } from "../lib/fanout-ledger.mjs";
import { loadSliceQueue, normalizeScope, readyAndLive, scopesOverlap } from "../lib/slice-queue.mjs";
import { prepareNativeGoldfishHostState, recordNativeGoldfishPrepareFailure, resolveGovernedItemQueue, prepareGovernedItemQueue, rollbackGovernedItemQueue } from "../lib/native-goldfish-host-state.mjs";
import { parseNativeGoldfishBriefing } from "../lib/native-goldfish-host-return.mjs";
import { generatedBriefingAdmission } from "../lib/dispatch-briefing-build.mjs";
import { carriesBriefingFilePointer, loadReferencedBriefing } from "../lib/briefing-file-reference.mjs";
import { dispatchModelRefusalText, dispatchModelWarningText, evaluateDispatchModel } from "../lib/dispatch-model-enforcement.mjs";
import { consumeModelException } from "../lib/dispatch-model-exception.mjs";
import { isOpusModel, readSignedSpecZones, zonesTouched } from "../lib/critic-zone.mjs";
import { candidateBytes, gitOrNull } from "../lib/critic-dispatch-preflight-cli-support.mjs";
import { resolveAuthorityArtifactPath } from "../lib/project-authority-read.mjs";
import { enterAntigravityHookSessionOwner, enterClaudeHookSessionOwner, enterCodexHookSessionOwner } from "../lib/claude-hook-session-owner.mjs";
import { resolveGitCommonDir } from "./guard-dispatch-budget.mjs";
import { evaluateForegroundSplitShard, recordSplitWaveLaunches } from "../lib/parallel-wave-gate.mjs";
import { evaluateCorrectionWavePolicy } from "../lib/correction-wave-policy.mjs";
import { hasPriorDesignReviewReceipt, verifyDesignReviewBriefing } from "../lib/design-review-briefing.mjs";
import { observeGovernanceScope } from "../lib/governance-scope.mjs";
import { describeWindowsAuthorityRefusal, prepareWithWindowsContentionRetry } from "../lib/windows-authority-readiness.mjs";
import { lastWindowsAuthorityFailedPath } from "../lib/windows-owned-authority-backend.mjs";
import { admissionProgress } from "../lib/admission-progress.mjs";
import { BRIEFING_ROUTE_MAX_BYTES, BRIEFING_ROUTE_ORIGIN_ADMISSION, briefingRoutePath, evaluateBriefingRoute } from "../lib/guard-dispatch-core.mjs";
import { BRIEFING_GENERATOR_SCRIPT, HOOK_ENTRY_MS, REFUSED_RETRY_POINTER, briefingRouteRefusal, briefingRouteWriteFault, extractAntigravityDispatches, extractWorkflowDispatches, findUnresolvedWorkflowGoldfishPrompts, parseAdmissionBriefing, planAdmittedBriefingRoutes, precheckAdmittedBriefingRouteTargets, promptTemplateShapeWarning, queueRowKeptWarning, refusedDispatchRetrySeen, requiresGovernedItemAdmission, sessionAuthorityRepair, sha256Hex, shownRoutePath, startLivenessCheck, workflowPromptUnresolvedNotice, writeCapableCarrierAdmission } from "./guard-dispatch-host-support.mjs";

export { extractAntigravityDispatches, extractWorkflowDispatches, findUnresolvedWorkflowGoldfishPrompts, planAdmittedBriefingRoutes, precheckAdmittedBriefingRouteTargets, promptTemplateShapeWarning, queueRowKeptWarning, refusedDispatchRetrySeen, requiresGovernedItemAdmission, workflowPromptUnresolvedNotice, writeCapableCarrierAdmission } from "./guard-dispatch-host-support.mjs";
export {
  BRIEFING_ROUTE_ORIGIN_ADMISSION, BRIEFING_ROUTE_SCHEMA, briefingRoutePath, briefingSha256, buildBriefingRoute, canonicalBriefing, evaluateBriefingRoute,
} from "../lib/guard-dispatch-core.mjs";

// GD73: the one admission budget of this hook (the queue preparation and the host-state preparation share it).
const ADMISSION_BUDGET_MS = 300000;

// Opt-in diagnostic: nothing is imported or written unless PIPELINE_AUTHORITY_TRACE is exactly "1".
if (process.env.PIPELINE_AUTHORITY_TRACE === "1" && isGovernanceHookEntry(import.meta.url)) await (await import("../lib/authority-trace-hook.mjs")).installHookAuthorityTrace();

admissionProgress("hook-entry");

const LIVENESS_SCRIPT = fileURLToPath(new URL("../scripts/dispatch-record-liveness.mjs", import.meta.url));

// Repository admission precedes hook input hardening and all governed effects.
if (isGovernanceHookEntry(import.meta.url) && !observeGovernanceScope({ rootDir: process.env.CLAUDE_PROJECT_DIR ?? process.cwd() }).requiresEnforcement) process.exit(0);

// ---------------------------------------------------------------------------------------------
// Completion-route registration fact for a background Claude Goldfish launch (ALF-G2C2A-BACKGROUND-PENDING-GATE).
// A background pending state is only worth writing while something will complete it, and that is the Claude
// `SubagentStop` hook running `hooks/native-goldfish-host.mjs --runner claude`. The fact is read from the hooks.json
// that sits beside THIS module (never cwd, the project or an environment switch), so it describes the plugin code that is
// actually running. Any read or parse failure, or any other shape, is `false`: the gate then behaves as it always did.
// Exported without side effects (importing this module never runs the hook body; isDirectInvocation gate below).
export function claudeSubagentStopCompletionRegistered({
  hooksJsonPath = fileURLToPath(new URL("./hooks.json", import.meta.url)),
  readText = (path) => readFileSync(path, "utf8"),
} = {}) {
  try {
    const groups = JSON.parse(readText(hooksJsonPath))?.hooks?.SubagentStop;
    if (!Array.isArray(groups)) return false;
    return groups.some((group) => Array.isArray(group?.hooks) && group.hooks.some((hook) => {
      if (hook?.type !== "command" || typeof hook.command !== "string") return false;
      const tokens = hook.command.split(/\s+/u).map((token) => token.replace(/^["']+|["']+$/gu, ""));
      const script = tokens.findIndex((token) => token === "hooks/native-goldfish-host.mjs" || token.endsWith("/hooks/native-goldfish-host.mjs"));
      const runnerFlag = tokens.indexOf("--runner", script + 1);
      return script >= 0 && runnerFlag > script && tokens[runnerFlag + 1] === "claude";
    }));
  } catch {
    return false;
  }
}

/**
 * Records the route of each distinct slice the call admits, with origin "admission". Every slice is judged first
 * (nothing is written for a call any slice of which is refused); the writes then snapshot the prior bytes and restore
 * them if a later slice cannot be written. `{ ok: true, recorded, undo }` or `{ ok: false, route }` (a typed
 * mismatch/invalid result, ready for briefingRouteRefusal). A slice already bound to exactly this text is left untouched.
 */
export function recordAdmittedBriefingRoutes({ dispatches, root, record = recordDispatchBriefingRoute } = {}) {
  // `record` is the per-slice writer. It defaults to the production writer; it is a parameter only so the multi-slice
  // rollback below (a LATER slice failing after an earlier one was written) can be driven by a test: no filesystem
  // state lets a slice pass the judgement above and then fail its write portably.
  const planned = planAdmittedBriefingRoutes({ dispatches });
  if (!planned.ok) return planned;
  const writes = [];
  for (const entry of planned.plan) {
    const existing = evaluateBriefingRoute({ prompt: entry.prompt, root });
    if (existing.status === "invalid" || (existing.status === "mismatch" && existing.origin !== BRIEFING_ROUTE_ORIGIN_ADMISSION)) return { ok: false, route: existing };
    if (existing.status !== "match") writes.push(entry);
  }
  const done = [];
  const undo = () => {
    for (const { target, previous } of done.reverse()) {
      try {
        if (previous === null) rmSync(target, { force: true });
        else writeFileSync(target, previous);
      } catch { /* best effort: the refusal below is the signal */ }
    }
  };
  for (const entry of writes) {
    const target = briefingRoutePath(root, entry.sliceId);
    let previous = null;
    try {
      const info = lstatSync(target);
      if (info.isFile() && info.size <= BRIEFING_ROUTE_MAX_BYTES) previous = readFileSync(target);
    } catch { /* no record yet */ }
    done.push({ target, previous });
    const recorded = record({ root, prompt: entry.prompt, origin: BRIEFING_ROUTE_ORIGIN_ADMISSION });
    if (recorded.status === "refused") {
      undo();
      // `fault` marks a record-WRITE fault (not an unverifiable existing record): the caller words it as such.
      return { ok: false, fault: { code: recorded.code, sliceId: entry.sliceId, path: shownRoutePath(entry.sliceId) },
        route: { status: "invalid", sliceId: entry.sliceId, path: shownRoutePath(entry.sliceId), reason: `the route record could not be written (${recorded.code})` } };
    }
  }
  // `undo` restores the prior records, for a refusal of the same dispatch after they were written (Critic F4).
  return { ok: true, recorded: writes.map((entry) => entry.sliceId), undo };
}

// FANOUT slice S7: the dispatch-time slice-scope check (design:
// specs/sprint-alfred-epic/design/fanout-enforcement-design.md 3.4), SHADOW by default.
//
// Strictly additive. It runs only after every existing check admitted the packet, it is inactive
// unless `PIPELINE_FANOUT_CONFIG` carries a `queuePath` and a mode other than `off`, and it blocks
// ONLY in mode `enforce`, on ANY of its findings (FANOUT-NO-SLICE, -SLICE-NOT-READY, -DEP-BLOCKED,
// -SCOPE-NOT-CONTAINED, -SCOPE-UNDECLARED, -SCOPE-OVERLAP). Every fault inside it (config, queue,
// ledger, git) fails open to an inactive plan: a broken fan-out check must not stop a dispatch.
// A fault in the derived slice status alone (`readyAndLive`) leaves `sliceStatus` undefined, so the
// state/dependency checks fall back to the declared queue state and the live set.
//
// Config, cwd and common-dir resolution mirror stop-fanout.mjs (which does not export its
// resolvers), so the Stop adapter and this hook read the same queue and the same session ledger.
//
// RECORDING CHANNEL. A dispatch-time finding is appended as a `stop-eval` event whose `reason` is
// the FANOUT-* code, never as a `block` event: the governor's anti-loop counters read `launch` and
// `block` events only (lib/fanout-governor.mjs), and a dispatch refusal must not feed the Stop
// hook's own block budget. `ready` is 0 (nothing is evaluated for readiness here) and `target` is
// the configured target when it is a valid count, else 0 (not evaluated at dispatch time).
//
// LAUNCH. A `launch` event is appended for every dispatch that names a queue slice, but only at
// process exit with code 0 (see the call site), so a dispatch that any later existing check
// refused never occupies a slot.
const FANOUT_MODES = ["off", "shadow", "advisory", "enforce"];

const FANOUT_SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;

const FANOUT_TOKEN = /^[A-Za-z0-9][A-Za-z0-9._:+@-]{0,127}$/u;

const FANOUT_MODEL = /\b(?:claude|gpt|o[0-9]|gemini|sonnet|opus|haiku|fable|codex)[-a-z0-9.]*/i;

const FANOUT_MAX_RECORD_BYTES = 1024 * 1024;

const FANOUT_GLOB = /[*?[\]{}]/u;

const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

const fanoutToken = (value) => (typeof value === "string" && FANOUT_TOKEN.test(value) && !/^[A-Za-z]:/u.test(value) && !value.includes("..") ? value : "unknown");

const inactiveFanoutPlan = () => ({ active: false, mode: "off", findings: [], block: false, findingEvents: [], launchEvents: [] });

// The private state root, for the failure description only. In a Git worktree `.git` is a pointer file: the private state lives under
// the Git common directory (C68 S1). Unresolvable: the working-tree join, as before.
function privateStateRoot(rootDir) {
  const dotGit = join(resolve(rootDir), ".git");
  return join(lstatSync(dotGit, { throwIfNoEntry: false })?.isFile() ? (resolveGitCommonDir(rootDir) ?? dotGit) : dotGit, "agent-pipeline");
}

function fanoutModelOf(prompt) {
  const text = typeof prompt === "string" ? prompt : "";
  const line = /^.*\bModel\/effort\b.*$/imu.exec(text)?.[0] ?? "";
  return fanoutToken(FANOUT_MODEL.exec(line)?.[0] ?? FANOUT_MODEL.exec(text)?.[0]);
}

/**
 * Dispatch records of the queue's slices, in the shape `readyAndLive` consumes. Mirrors
 * `readRecords` in stop-fanout.mjs (which does not export it). `sliceIds` must already be safe ids.
 * Unreadable, oversized or mismatching records are skipped.
 */
function readFanoutRecords(evidenceDir, sliceIds) {
  const records = [];
  for (const id of sliceIds) {
    try {
      const path = join(evidenceDir, `dispatch-record-${id}.json`);
      const info = statSync(path);
      if (!info.isFile() || info.size > FANOUT_MAX_RECORD_BYTES) continue;
      const parsed = JSON.parse(readFileSync(path, "utf8"));
      if (!isPlainObject(parsed) || parsed.taskId !== id || typeof parsed.outcome !== "string") continue;
      records.push({ taskId: parsed.taskId, outcome: parsed.outcome, outcomeClassification: parsed.outcomeClassification, mtimeMs: Math.round(info.mtimeMs) });
    } catch { /* no usable record for this slice */ }
  }
  return records;
}

// Shape of ONE canonical scope alternative (the output of `normalizeScope`): its path segments, and
// whether it names a directory subtree (trailing `/`, trailing `/**`, the root `./`, or a name with no
// glob character and no extension: the same rule slice-queue.mjs compiles with) or a single file/pattern.
function fanoutScopeShape(canonical) {
  if (canonical === "./") return { segs: [], dir: true, literalFile: false };
  const segs = canonical.split("/").filter((segment) => segment !== "");
  let dir = canonical.endsWith("/");
  if (segs[segs.length - 1] === "**") {
    segs.pop();
    dir = true;
  }
  const last = segs[segs.length - 1] ?? "";
  if (!dir && !FANOUT_GLOB.test(last) && last.indexOf(".", 1) === -1) dir = true;
  return { segs, dir, literalFile: !dir && !FANOUT_GLOB.test(canonical) };
}

// Structural cover: does queued shape `q` contain every path of declared shape `d`? A queued file or
// pattern covers only an identical one; a queued directory covers any shape whose leading segments it
// matches one-for-one (a queued `*` segment covers any single, non-`**` segment). Anything else is "no".
function fanoutShapeCovers(q, d) {
  if (!q.dir) return !d.dir && q.segs.length === d.segs.length && q.segs.every((seg, index) => seg === d.segs[index]);
  if (q.segs.length > d.segs.length) return false;
  if (!d.dir && q.segs.length === d.segs.length) return false; // a file is never the directory itself
  return q.segs.every((seg, index) => seg === d.segs[index] || (seg === "*" && d.segs[index] !== "**"));
}

/**
 * Is every declared scope path inside the queue entry's `writeScope`? Both sides go through
 * `normalizeScope`; a scope it cannot normalise (escape, drive letter, empty, ...) is NOT contained,
 * and so is an empty list on either side. A queued directory contains what lies under it (exact
 * match, `./` prefix, directory prefix, `/**` suffix); a declared literal file is also judged against
 * glob entries by `scopesOverlap` (a single file overlaps a pattern exactly when the pattern matches
 * it). A declared directory or glob that no queued entry structurally covers is NOT contained: this
 * errs towards refusing what it cannot judge. Never throws.
 */
export function scopeWithin(declared, queued) {
  try {
    const declaredList = Array.isArray(declared) ? declared : [];
    const queuedList = Array.isArray(queued) ? queued : [];
    if (declaredList.length === 0 || queuedList.length === 0) return false;
    const queuedCanonical = [];
    for (const raw of queuedList) {
      const normalized = normalizeScope(raw);
      if (!normalized.ok) return false;
      queuedCanonical.push(...normalized.alternatives);
    }
    const queuedShapes = queuedCanonical.map(fanoutScopeShape);
    for (const raw of declaredList) {
      const normalized = normalizeScope(raw);
      if (!normalized.ok) return false;
      for (const alternative of normalized.alternatives) {
        const shape = fanoutScopeShape(alternative);
        const inside = queuedShapes.some((queuedShape) => fanoutShapeCovers(queuedShape, shape))
          || (shape.literalFile && scopesOverlap([alternative], queuedCanonical));
        if (!inside) return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Plans the fan-out recording and the (enforce-only) block for ONE hook call. Never throws.
 * `entries` is `[{ dispatch: { subagentType, prompt, transport }, role }]` (role from
 * `dispatchFindings`). A call carrying several dispatches is evaluated pairwise: entry N sees the
 * ledger's live slices plus the slices named by entries 0..N-1 of the same call.
 * @returns {{active: boolean, mode: string, findings: object[], block: boolean,
 *   findingEvents: object[], launchEvents: object[], commonDir?: string, runner?: string, sessionId?: string}}
 */
export function observeFanoutDispatches({ input, entries, env = process.env, now } = {}) {
  try {
    const raw = env?.PIPELINE_FANOUT_CONFIG;
    if (typeof raw !== "string" || raw === "") return inactiveFanoutPlan();
    const config = JSON.parse(raw);
    if (!isPlainObject(config) || typeof config.queuePath !== "string" || config.queuePath === "") return inactiveFanoutPlan();
    const mode = FANOUT_MODES.includes(config.mode) ? config.mode : "shadow";
    if (mode === "off") return inactiveFanoutPlan();
    const sessionId = input?.session_id;
    if (typeof sessionId !== "string" || sessionId === "" || !Array.isArray(entries) || entries.length === 0) return inactiveFanoutPlan();

    const cwd = typeof input.cwd === "string" && isAbsolute(input.cwd) ? input.cwd : (env.CLAUDE_PROJECT_DIR || process.cwd());
    let commonDir;
    if (config.commonDir !== undefined) {
      if (typeof config.commonDir !== "string" || !isAbsolute(config.commonDir)) throw new Error("commonDir");
      commonDir = config.commonDir;
    } else {
      commonDir = resolveGitCommonDir(cwd);
      if (typeof commonDir !== "string" || !isAbsolute(commonDir)) throw new Error("commonDir");
    }
    const transport = entries[0]?.dispatch?.transport;
    const runner = transport === "codex" ? "codex" : transport === "antigravity" ? "antigravity" : "claude";

    const queueOptions = isPlainObject(config.queueOptions) ? config.queueOptions : {};
    const loaded = loadSliceQueue(resolve(cwd, config.queuePath), queueOptions);
    if (loaded.status !== "valid" || !Array.isArray(loaded.queue?.slices)) return inactiveFanoutPlan();
    const sliceIds = loaded.queue.slices.map((slice) => slice?.id).filter((id) => typeof id === "string" && FANOUT_SAFE_ID.test(id));
    const evidenceDir = join(cwd, "evidence");
    const ledgerEntries = liveSlices({ commonDir, runner, sessionId, evidenceDir, sliceIds, now });
    const ledgerLive = ledgerEntries.map((entry) => entry.sliceId);
    // Derived status per slice (done / cancelled / held / live / blocked-with-reasons / ready). Any fault
    // here leaves `sliceStatus` undefined: the checks that need it are skipped, the rest still run.
    let sliceStatus;
    try {
      const derived = readyAndLive({ queue: loaded.raw, records: readFanoutRecords(evidenceDir, sliceIds), live: ledgerEntries, now: now ?? Date.now() }, queueOptions);
      if (derived?.valid === true && Array.isArray(derived.slices)) {
        sliceStatus = Object.fromEntries(derived.slices.map((slice) => [slice.id, { status: slice.status, reasons: slice.reasons }]));
      }
    } catch {
      sliceStatus = undefined;
    }
    const target = Number.isSafeInteger(config.target) && config.target >= 0 && config.target <= 1_000_000 ? config.target : 0;

    const findings = [];
    const findingEvents = [];
    const launchEvents = [];
    const inCall = [];
    entries.forEach((entry, index) => {
      const dispatch = entry?.dispatch;
      if (!isPlainObject(dispatch)) return;
      const liveSliceIds = [...new Set([...ledgerLive, ...inCall])];
      const result = fanoutDispatchFindings({
        role: entry.role, prompt: dispatch.prompt, queue: loaded.queue, liveSliceIds, overlaps: scopesOverlap, contains: scopeWithin, sliceStatus, mode,
      });
      for (const finding of result.findings) {
        findings.push({ ...finding, index });
        findingEvents.push({
          type: "stop-eval",
          live: liveSliceIds.length,
          target,
          ready: 0,
          decision: mode === "enforce" ? "block" : "allow",
          reason: finding.code,
          mode,
        });
      }
      if (result.sliceId === null) return;
      inCall.push(result.sliceId);
      const slice = loaded.queue.slices.find((candidate) => candidate?.id === result.sliceId);
      launchEvents.push({
        type: "launch",
        sliceId: result.sliceId,
        agentType: fanoutToken(dispatch.subagentType),
        model: fanoutModelOf(dispatch.prompt),
        writeScopeHash: createHash("sha256").update(JSON.stringify([...result.writeScope].sort())).digest("hex"),
        commitMode: slice?.commitMode,
      });
    });
    return {
      active: true,
      mode,
      findings,
      block: mode === "enforce" && findings.length > 0,
      findingEvents,
      launchEvents,
      commonDir,
      runner,
      sessionId,
    };
  } catch {
    return inactiveFanoutPlan();
  }
}

/** Appends each event on its own; one that cannot be written never stops a dispatch. Returns the count written. */
export function recordFanoutEvents(plan, events, now) {
  let recorded = 0;
  for (const event of Array.isArray(events) ? events : []) {
    try {
      appendEvent(plan.commonDir, plan.runner, plan.sessionId, event, { now });
      recorded += 1;
    } catch { /* a ledger that cannot be written never blocks a dispatch */ }
  }
  return recorded;
}

// K93/K104: the id and write scope one dispatch prompt declares (a generated briefing's allowed paths, else the `Slice:` and
// `Write scope:` lines; scope is a path list, "none" or null). The overlap judgement itself runs in the spawned
// scripts/dispatch-record-liveness.mjs --scope-overlap (a spawn, not an import: this hook sits in an import cycle through
// project-onboarding-v3, and a static import of dispatch-record-liveness.mjs here changed its initialisation order, K104).
export function dispatchWriteScope(prompt) {
  try {
    const bound = parseAdmissionBriefing(prompt);
    if (bound.ok && bound.binding.allowedPaths?.length > 0) return { id: bound.binding.dispatchId, scope: [...bound.binding.allowedPaths] };
    const named = parseDispatchSlice(prompt);
    return { id: named.sliceId, scope: named.writeScope };
  } catch { return { id: null, scope: null }; }
}

// C71-I (ADR-0127 Decision 1): the git common dir is a fact of the checkout, so one `git rev-parse` answers every consumer of this hook process
// (the correction-wave policy, the wave gate, the Advisor and budget bindings each spawned their own). Only a found directory is remembered:
// a failed read is asked again, as before. The key is the resolved path, the same one `resolveGitCommonDir` itself resolves first.
const commonDirMemo = new Map();
function commonDirOnce(root) {
  const key = resolve(root);
  if (commonDirMemo.has(key)) return commonDirMemo.get(key);
  const found = resolveGitCommonDir(root);
  if (typeof found === "string" && found !== "") commonDirMemo.set(key, found);
  return found;
}

// C30G-M16: the dispatch id a PO model exception is keyed by. The model check runs before the briefing pointer is expanded, so a pointer prompt is
// read here through the same verified loader (read-only); a prompt that declares no id gives null and the exception is then keyed by the call itself.
let modelExceptionIdCache;

function modelExceptionDispatchId(toolInput, root, subagentType) {
  if (modelExceptionIdCache !== undefined) return modelExceptionIdCache;
  let id = null;
  try {
    let prompt = typeof toolInput.prompt === "string" ? toolInput.prompt : typeof toolInput.message === "string" ? toolInput.message : "";
    if (carriesBriefingFilePointer(prompt)) {
      const loaded = loadReferencedBriefing({ root, prompt, subagentType });
      if (loaded?.ok) prompt = loaded.text;
    }
    const named = dispatchWriteScope(prompt).id;
    id = typeof named === "string" && named !== "" ? named : null;
  } catch { id = null; }
  modelExceptionIdCache = id;
  return id;
}

// C71 F3 (ADR-0024 addendum 2026-11-29): the `criticZone` observation of an Opus Critic dispatch. `{ touched: true }` only when the plan approval of the project state binds a Spec whose
// candidate-commit bytes carry the signed digest, that Spec declares a `## Critical zones` zone, and the reviewed range the briefing names (its `Re-critic (MP-07)` line, else the
// `Batch scope (MP-07)` range) changes a path of that zone: the same reading as the preflight's `criticZoneSelection`. Every fault (no approval, drift, no or unresolvable range,
// an unreadable repository) is `{ touched: false }`; a dispatch of any other model or type gets no observation (the decision needs none).
const CRITIC_ZONE_TYPES = new Set(["pipeline-core:critic", "pipeline-core:critic-high-risk"]);
const CRITIC_RANGE_LINES = [/Re-critic \(MP-07\):\s*([0-9a-f]{7,40})\.\.([0-9a-f]{7,40})(?![0-9a-f])/u, /Batch scope \(MP-07\):[^\n]*?reviewed range\s+([0-9a-f]{7,40})\.\.([0-9a-f]{7,40})(?![0-9a-f])/u];

function criticZoneObservation({ toolInput, root, subagentType }) {
  if (!CRITIC_ZONE_TYPES.has(subagentType) || !isOpusModel(toolInput.model)) return undefined;
  try {
    let prompt = typeof toolInput.prompt === "string" ? toolInput.prompt : typeof toolInput.message === "string" ? toolInput.message : "";
    if (carriesBriefingFilePointer(prompt)) {
      const loaded = loadReferencedBriefing({ root, prompt, subagentType });
      if (!loaded?.ok) return { touched: false };
      prompt = loaded.text;
    }
    const range = CRITIC_RANGE_LINES.map((line) => line.exec(prompt)).find((found) => found !== null);
    if (range === undefined) return { touched: false };
    const [base, head] = [range[1], range[2]].map((id) => gitOrNull(root, ["rev-parse", "--verify", "--quiet", `${id}^{commit}`]));
    const names = base && head ? gitOrNull(root, ["diff", "--name-only", base, head]) : null;
    if (names === null) return { touched: false };
    const specPath = /^[-*\s]*Spec \(the contract\):\s*(\S+)/mu.exec(prompt)?.[1] ?? null;
    let state = null;
    try { state = JSON.parse(readFileSync(resolve(root, resolveAuthorityArtifactPath("state", { rootDir: root }).relPath), "utf8")); } catch { state = null; }
    const signed = readSignedSpecZones({ state, readBlob: (path) => candidateBytes(root, head, path), fallbackSpecPath: specPath });
    return { touched: zonesTouched(signed.zones, names.split("\n").filter((line) => line !== "")).length > 0 };
  } catch { return { touched: false }; }
}

// Gate the entire hook body on being the process entrypoint (matching
// guard-dispatch-budget.mjs's shape). Importing this module for `extractWorkflowDispatches`
// must never itself read stdin, parse it, or call `process.exit` -- see `../lib/entrypoint.mjs`'s
// header for the 2026-08-06 incident (a naive entrypoint check left six hooks dead through a
// symlinked marketplace root) this gate must not reproduce.
if (isDirectInvocation(import.meta.url)) {
  let input;
  try {
    input = JSON.parse(readFileSync(0, "utf8"));
  } catch {
    process.exit(0); // unreadable input -> no opinion; a broken hook must not stop work
  }

  const toolInput = input?.tool_input;
  if (!toolInput || typeof toolInput !== "object") process.exit(0);
  // T6-A: a Claude Task/Agent call binds this hook process to its own hook-observed session owner.
  if (["Task", "Agent"].includes(input?.tool_name) && Array.isArray(toolInput.Subagents)) {
    // G20-49: an adapted Antigravity invoke_subagent binds the host conversation as its hook-observed owner.
    enterAntigravityHookSessionOwner({ root: input.cwd ?? process.env.CLAUDE_PROJECT_DIR ?? process.cwd(), input });
  } else if (["Task", "Agent"].includes(input?.tool_name)) {
    enterClaudeHookSessionOwner({ root: input.cwd ?? process.env.CLAUDE_PROJECT_DIR ?? process.cwd(), input });
  } else if (input?.tool_name === "spawn_agent") {
    // GDW01: a Codex governed item dispatch binds its hook-observed owner the same way (runner-neutral).
    enterCodexHookSessionOwner({ root: input.cwd ?? process.cwd(), input });
  }

  // The subagent tool is `Task` in Claude Code and `Agent` in some runners; both are accepted
  // rather than guessing one, because a matcher that names the wrong tool is a silent no-op —
  // the failure class this repository already paid for with NotebookEdit.
  const codexDispatch = input?.tool_name === "spawn_agent";
  const subagentType = toolInput.subagent_type ?? toolInput.subagentType ?? toolInput.agent_type ?? (codexDispatch ? "default" : "");
  const prompt = toolInput.prompt ?? toolInput.message ?? "";

  // D84: Claude's direct model parameter is checked here. K152B checks each native
  // Antigravity Subagents[].Model separately below, before any child is launched.
  if (["Task", "Agent"].includes(input?.tool_name)) {
    // The route is the PROJECT's own routing (draft ADR "a project's pipeline.user.yaml owns its routing"), read from the project root.
    const modelRoot = resolve(process.env.CLAUDE_PROJECT_DIR || (typeof input.cwd === "string" && isAbsolute(input.cwd) ? input.cwd : process.cwd()));
    const modelCheck = Array.isArray(toolInput.Subagents)
      ? toolInput.Subagents.map((entry) => evaluateDispatchModel({ runner: "antigravity", subagentType: entry?.TypeName, model: entry?.Model, root: modelRoot }))
      : [evaluateDispatchModel({ runner: "claude", subagentType: typeof subagentType === "string" ? subagentType : "", model: toolInput.model, effort: toolInput.effort, root: modelRoot,
        // C71 F3: the signed-zone observation of an Opus Critic dispatch (undefined for every other dispatch).
        criticZone: criticZoneObservation({ toolInput, root: modelRoot, subagentType }),
        // C30G-M16: the id the briefing declares (read from the pointed-at briefing when the prompt is a pointer) keys a PO model exception; without one the call itself does.
        dispatchId: () => modelExceptionDispatchId(toolInput, modelRoot, subagentType),
        dispatchKey: () => modelExceptionDispatchId(toolInput, modelRoot, subagentType) ?? `call-${sha256Hex(JSON.stringify([subagentType, toolInput.model ?? null, toolInput.effort ?? null, toolInput.prompt ?? toolInput.message ?? ""]))}` })];
    for (const check of modelCheck) {
      const modelWarnings = dispatchModelWarningText(check);
      if (modelWarnings !== "") process.stderr.write(modelWarnings);
      if (!check.ok) {
        process.stderr.write(dispatchModelRefusalText(check));
        process.exit(2);
      }
    }
    // C30G-M16: a dispatch admitted under a PO model exception consumes it now, and puts it back if any later guard refuses the dispatch
    // (the same undo-on-refusal shape as the briefing route record below), so a refused dispatch never burns an exception.
    for (const check of modelCheck) {
      if (!check.exceptionUse) continue;
      const consumed = consumeModelException({ root: modelRoot, use: check.exceptionUse });
      if (!consumed.ok) {
        process.stderr.write(`BLOCKED (guard-dispatch): DISPATCH-MODEL-EXCEPTION-NOT-CONSUMED: the PO model exception ${check.exceptionUse.id} could not be consumed for this dispatch (${consumed.code}), so the dispatch is refused and nothing was consumed. Repair: run \`node "${fileURLToPath(new URL("../scripts/dispatch-model-exception.mjs", import.meta.url))}" list --root "${modelRoot}"\` to see the exception and its state, then re-issue the dispatch.\n`);
        process.exit(2);
      }
      process.once("exit", (code) => { if (code !== 0) consumed.undo(); });
    }
  }

  let dispatches;
  if (Array.isArray(toolInput.Subagents)) {
    // Antigravity runner's native invoke_subagent shape: capitalized, array-wrapped.
    const malformed = toolInput.Subagents.length === 0 || toolInput.Subagents.some((entry) => !entry || typeof entry !== "object"
      || typeof entry.TypeName !== "string" || entry.TypeName.trim() === ""
      || typeof entry.Prompt !== "string" || entry.Prompt.trim() === "");
    dispatches = malformed
      ? [{ subagentType: "", prompt: "", transport: "antigravity" }]
      : extractAntigravityDispatches(toolInput.Subagents).map((dispatch) => ({ ...dispatch, transport: "antigravity" }));
    if (dispatches.length === 0) process.exit(0);
  } else if (typeof subagentType === "string" && subagentType !== "" && typeof prompt === "string") {
    dispatches = [{ subagentType, prompt, transport: codexDispatch ? "codex" : "direct" }];
  } else if (["Task", "Agent"].includes(input?.tool_name)) {
    dispatches = [{ subagentType, prompt, transport: "direct" }];
  } else if (typeof toolInput.script === "string" && toolInput.script !== "") {
    // Workflow-tool call: no discrete subagent_type/prompt field, but the script may carry
    // one or more embedded agent()/parallel()/pipeline() dispatches worth checking the same way.
    dispatches = extractWorkflowDispatches(toolInput.script).map((dispatch) => ({ ...dispatch, transport: "workflow" }));
    // ALF-K35: an unresolvable Goldfish prompt stays admitted (fail-open) but is announced, never silent.
    const unresolvedWorkflow = findUnresolvedWorkflowGoldfishPrompts(toolInput.script);
    if (unresolvedWorkflow.length > 0) process.stderr.write(workflowPromptUnresolvedNotice(unresolvedWorkflow));
    if (dispatches.length === 0) process.exit(0);
  } else {
    process.exit(0);
  }

  // D183: a Claude Agent/Task prompt may be the generator marker line plus one pipeline-briefing-file pointer.
  // Expand it here, before every later consumer, so they judge the real briefing; the child receives the verified file bytes.
  // C30D-G3: a pipeline-core:critic dispatch may carry the Critic generator marker; the child then receives the filled body (no marker line),
  // the exact text an inline paste carries, so the contamination, policy, shape and binding checks below judge it unchanged.
  let expandedInput = null;
  {
    const pointerRoot = resolve(process.env.CLAUDE_PROJECT_DIR || (typeof input.cwd === "string" && isAbsolute(input.cwd) ? input.cwd : process.cwd()));
    const directTool = ["Task", "Agent"].includes(input?.tool_name);
    const workflowCarries = typeof toolInput.script === "string" && /pipeline-briefing-file: \S+ sha256=/u.test(toolInput.script);
    for (const dispatch of dispatches) {
      if (!carriesBriefingFilePointer(dispatch.prompt) && !workflowCarries) continue;
      if (dispatch.transport !== "direct" || !directTool || workflowCarries) {
        process.stderr.write("BLOCKED (guard-dispatch): DBG-REF-CARRIER: a pipeline-briefing-file pointer is admitted only in the prompt of a direct Claude Task/Agent call; Workflow, Codex and Antigravity dispatches must carry the full generated briefing text.\n");
        process.exit(2);
      }
      const loaded = loadReferencedBriefing({ root: pointerRoot, prompt: dispatch.prompt, subagentType: dispatch.subagentType });
      if (loaded === null) continue;
      if (!loaded.ok) {
        process.stderr.write(`BLOCKED (guard-dispatch): ${loaded.code}: ${loaded.message}\n`);
        process.exit(2);
      }
      dispatch.prompt = loaded.text;
      toolInput.prompt = loaded.text;
      expandedInput = { ...toolInput };
    }
  }

  const codexV2Marker = "<!-- pipeline-native-goldfish-host-commit:v2";
  const itemV3Marker = "<!-- pipeline-native-goldfish-host-commit:v3";
  const markedV2 = dispatches.filter((dispatch) => dispatch.prompt.includes(codexV2Marker) || input?.tool_name === "spawn_agent" && dispatch.prompt.includes(itemV3Marker));
  let policyDispatches = dispatches;
  if (markedV2.length > 0) {
    const parsed = markedV2.length === 1 && dispatches.length === 1 && input?.tool_name === "spawn_agent"
      ? parseNativeGoldfishBriefing(markedV2[0].prompt) : { ok: false, code: "NGHR-BRIEFING-TRANSPORT" };
    if (!parsed.ok || toolInput.agent_type !== parsed.binding?.nativeAgentType || Object.hasOwn(toolInput, "agentType")
      || typeof toolInput.message !== "string" || Object.hasOwn(toolInput, "prompt")) {
      const code = !parsed.ok ? parsed.code : "NGHR-NATIVE-AGENT-TYPE";
      process.stderr.write(`BLOCKED (guard-dispatch): ${code}: the version 2 native Goldfish binding requires one Codex worker packet and a valid functional Pipeline role.\n`);
      process.exit(2);
    }
    policyDispatches = [{ ...markedV2[0], subagentType: parsed.binding.role }];
  }

  const evaluated = policyDispatches.map((dispatch) => ({
    dispatch,
    policy: dispatchFindings(dispatch),
    budget: dispatchBudgetBinding(dispatch),
  }));
  // C30-6: a readiness-reviewer dispatch is refused while an earlier observed review round has no receipt (a delta needs one to chain to).
  // Claude's observation store only; another runner has no records, so nothing is invented. A store that cannot be read admits.
  for (const entry of evaluated) {
    if (!/readiness-reviewer/u.test(String(entry.dispatch.subagentType ?? ""))) continue;
    const reviewRoot = resolve(process.env.CLAUDE_PROJECT_DIR || (typeof input.cwd === "string" && isAbsolute(input.cwd) ? input.cwd : process.cwd()));
    const reviewCommonDir = commonDirOnce(reviewRoot);
    if (typeof reviewCommonDir === "string" && reviewCommonDir !== "") {
      const finding = designReviewRoundFinding({ subagentType: entry.dispatch.subagentType, unreceiptedRounds: listUnreceiptedDesignReviewRounds({ commonDir: reviewCommonDir }) });
      if (finding !== null) entry.policy.findings.push(finding);
    }
    const priorReceipt = hasPriorDesignReviewReceipt(reviewRoot);
    if (priorReceipt !== null && !verifyDesignReviewBriefing(entry.dispatch.prompt).ok
      && !entry.policy.findings.some((f) => f.code === "DBG-DESIGN-REVIEW-NOT-GENERATED")) {
      entry.policy.findings.push({
        code: "DBG-DESIGN-REVIEW-NOT-GENERATED",
        why: `prior receipt ${priorReceipt} already exists for the active feature, so the next readiness-reviewer round is a delta and MUST use a generator-stamped diff briefing; repair: run \`node <plugin-root>/scripts/prepare-dispatch.mjs design-review --root <repo> --feature <id> --prd <prd> --spec <spec> --previous ${priorReceipt}\` and dispatch the generated briefing intact`,
      });
    }
  }
  // W7 A: a pipeline-core Goldfish or Critic dispatch whose prompt is not template-shaped is announced, never refused for it.
  for (const { dispatch } of evaluated) {
    const shape = promptTemplateShapeWarning(dispatch);
    if (shape) process.stderr.write(shape);
  }
  for (const { dispatch } of evaluated) {
    const carrier = writeCapableCarrierAdmission(dispatch);
    if (carrier) {
      // W7 B: name the single admitted route for Explore/Plan, and stop an unchanged retry in the same session with a pointer.
      const retryRoot = resolve(process.env.CLAUDE_PROJECT_DIR || (typeof input.cwd === "string" && isAbsolute(input.cwd) ? input.cwd : process.cwd()));
      if (refusedDispatchRetrySeen({ sessionId: input?.session_id, dispatch, rootDir: retryRoot })) {
        process.stderr.write(`BLOCKED (guard-dispatch): GUARD-DISPATCH-REFUSED-RETRY: this exact dispatch was already refused in this session (${carrier.code}); retrying it unchanged cannot succeed. See ${REFUSED_RETRY_POINTER}\n`);
        process.exit(2);
      }
      const route = ["Explore", "Plan"].includes(dispatch.subagentType) ? ` admitted route: Explore through a direct Agent call (read-only research); anything that writes goes through a pipeline-core:goldfish-* role.` : "";
      process.stderr.write(`BLOCKED (guard-dispatch): ${carrier.code}: ${carrier.message}${route}\n`);
      process.exit(2);
    }
  }
  const blocked = evaluated.map(({ policy }) => policy).filter((result) => result.findings.length > 0);
  const routeRoot = resolve(process.env.CLAUDE_PROJECT_DIR || (typeof input.cwd === "string" && isAbsolute(input.cwd) ? input.cwd : process.cwd()));
  if (blocked.length === 0) {
    // V-10: bind the route digest to the briefing actually received. It runs before any admission
    // effect (item reservation, budget/prohibition binding, fan-out launch), so a refused briefing
    // leaves nothing behind. No route record for the named slice: nothing changes.
    for (const { dispatch, policy } of evaluated) {
      const route = evaluateBriefingRoute({ prompt: dispatch.prompt, root: routeRoot });
      // A mismatch against the guard's own admission record is not a refusal for a Goldfish briefing: it is the
      // latest admission and supersedes the record at the end of this hook. A producer record (no origin) and
      // every dispatch that is not itself recorded keep the typed refusal.
      const supersedes = route.status === "mismatch" && route.origin === BRIEFING_ROUTE_ORIGIN_ADMISSION
        && requiresGovernedItemAdmission(policy);
      if ((route.status === "mismatch" && !supersedes) || route.status === "invalid") {
        process.stderr.write(briefingRouteRefusal(route));
        process.exit(2);
      }
    }
    // Two different briefings of one slice in one call: refused here, before any effect.
    const conflict = planAdmittedBriefingRoutes({
      dispatches: evaluated.filter(({ policy }) => requiresGovernedItemAdmission(policy)).map(({ dispatch }) => ({ prompt: dispatch.prompt })),
    });
    if (!conflict.ok) {
      process.stderr.write(briefingRouteRefusal(conflict.route));
      process.exit(2);
    }
    // The record is written last, so a structurally unwritable evidence target is refused HERE, before any effect.
    const writable = precheckAdmittedBriefingRouteTargets({
      dispatches: evaluated.filter(({ policy }) => requiresGovernedItemAdmission(policy)).map(({ dispatch }) => ({ prompt: dispatch.prompt })),
      root: routeRoot,
    });
    if (!writable.ok) {
      process.stderr.write(briefingRouteWriteFault(writable.fault, { admitted: false }));
      process.exit(2);
    }
  }
  const productive = evaluated.filter(({ policy }) => requiresGovernedItemAdmission(policy));
  const isolatedCall = toolInput.isolation === "worktree" || toolInput.workspace === "branch" || (Array.isArray(toolInput.Subagents) && toolInput.Subagents.length > 0 && toolInput.Subagents.every((e) => e?.Workspace === "branch")) || /isolation\s*:\s*['"`]worktree/u.test(String(toolInput.script ?? ""));
  // C71-I: both liveness checks are read-only and independent, so they start together (one process start and module load each, side by side
  // instead of in a row); their verdicts are applied in the same order as before: the second-writer output and refusal first, then the scope-overlap's.
  const livenessCall = blocked.length === 0 && productive.length > 0 && !isolatedCall;
  const secondRun = livenessCall ? startLivenessCheck(LIVENESS_SCRIPT, ["--root", routeRoot, "--second-writer", productive.map(({ dispatch }) => parseDispatchSlice(dispatch.prompt).sliceId).filter(Boolean).join(",") || "-"]) : null;
  // K93: write scopes of one call and of the open dispatch records must be disjoint, queue or not (enforce by default).
  const scopesRun = livenessCall ? startLivenessCheck(LIVENESS_SCRIPT, ["--root", routeRoot, "--scope-overlap", "stdin"], { input: JSON.stringify(productive.map(({ dispatch }) => dispatchWriteScope(dispatch.prompt))) }) : null;
  if (secondRun) {
    const second = await secondRun.done;
    process.stderr.write(second.stderr || (second.status === 0 ? "" : "WARNING (guard-dispatch): GUARD-DISPATCH-SECOND-WRITER-UNJUDGED: the second-writer check could not run; this dispatch is admitted without it (ALF-K39, D110).\n"));
    if (second.status === 2) { scopesRun.kill(); process.exit(2); }
  }
  if (scopesRun) {
    const scopes = await scopesRun.done;
    process.stderr.write(scopes.stderr || (scopes.status === 0 ? "" : "WARNING (guard-dispatch): GUARD-DISPATCH-SCOPE-UNJUDGED: the write-scope overlap check could not run; this call is admitted without it.\n"));
    if (scopes.status === 2) process.exit(2);
  }
  // D78/K146: enforce generated Goldfish briefings before queue and native pending effects.
  for (const { dispatch } of productive) {
    const finding = generatedBriefingAdmission(dispatch.prompt, `node ${BRIEFING_GENERATOR_SCRIPT}`, { requireGenerated: true, root: routeRoot });
    if (finding) {
      process.stderr.write(`BLOCKED (guard-dispatch): ${finding.code}: ${finding.message}\n`);
      process.exit(2);
    }
    const parsedCorrection = parseAdmissionBriefing(dispatch.prompt);
    if (parsedCorrection.ok) {
      const hasMp05 = /\bMP-05\b/u.test(dispatch.prompt);
      const isParallelCorrection = /Parallel module correction \(ADR-0114\)/u.test(dispatch.prompt);
      const corrVerdict = evaluateCorrectionWavePolicy({
        root: routeRoot,
        commonDir: commonDirOnce(routeRoot),
        dispatchId: parsedCorrection.binding.dispatchId,
        agentType: dispatch.subagentType,
        effortEscalation: hasMp05 ? "MP-05" : undefined,
        parallelCorrection: isParallelCorrection,
        allowedPaths: parsedCorrection.binding.allowedPaths ?? [],
      });
      if (!corrVerdict.ok) {
        process.stderr.write(`BLOCKED (guard-dispatch): ${corrVerdict.code}: ${corrVerdict.message}\n`);
        process.exit(2);
      }
    }
  }
  let itemGovernanceRequired = false;
  // Once a native pending state names the queue row, a later refusal keeps the row with it.
  let nativePendingPrepared = false;
  if (productive.length > 0) {
    const courseRoot=input.cwd??process.env.CLAUDE_PROJECT_DIR??process.cwd();
    // C71-I: the read-only resolve is the answer only when no preparation follows; a briefing that carries an item delivery is prepared
    // (which resolves the same queue itself), so reading it first was a whole queue read whose result was always replaced.
    const parsed=productive.length===1?parseAdmissionBriefing(productive[0].dispatch.prompt):null;
    let governed=parsed?.ok&&parsed.binding.itemDelivery?undefined:resolveGovernedItemQueue({root:courseRoot});
    if(productive.length===1) {
      if(parsed.ok&&parsed.binding.itemDelivery)governed=prepareGovernedItemQueue({root:courseRoot,itemDelivery:parsed.binding.itemDelivery,
        candidate:{commit:parsed.binding.candidateCommit,tree:parsed.binding.candidateTree},writeScope:parsed.binding.allowedPaths,
        // E4: the queue preparation waits for a sibling launch's registry lock within this hook's admission deadline.
        admissionDeadline:{startMs:HOOK_ENTRY_MS,budgetMs:ADMISSION_BUDGET_MS}});
      // PF-55: a dispatch refused by any later check leaves the queue as it was, never a phantom row.
      if(governed.written){
        const written=governed.written,sliceId=parsed.binding.itemDelivery.sliceId;
        process.once("exit",(code)=>{
          if(code===0)return;
          // Nothing refuses once the native pending state is written (Critic F4); a non-zero exit after it is a crash,
          // and then row and state stay together, released by one cancel.
          const rolled=nativePendingPrepared?{status:"refused",code:"native-pending-prepared"}:rollbackGovernedItemQueue(written);
          if(rolled.status==="refused")process.stderr.write(queueRowKeptWarning({sliceId,code:rolled.code}));
        });
      }
    }
    itemGovernanceRequired=governed.status==='required';
    const unsupported = governed.status === "required" && productive.some(({ dispatch }) =>
      !["direct", "codex", "antigravity"].includes(dispatch.transport)
      || !parseAdmissionBriefing(dispatch.prompt).ok);
    if (governed.status === "refused" || unsupported) {
      // PF-47: a queue-preparation refusal carries its own reason (and, where one exists, an exact repair);
      // the generic transport text applies only to the unsupported-transport case.
      const clean = (text) => String(text).replace(/[\u0000-\u001f\u007f]+/gu, " ").trim().slice(0, 600);
      const repair = governed.repair ?? sessionAuthorityRepair(governed.code, courseRoot);
      const detail = unsupported
        ? "Use the authenticated native item admission; this transport has no qualified item reservation adapter."
        : [governed.reason ? `Reason: ${clean(governed.reason)}.` : "", repair ? `Repair: ${clean(repair)}` : ""].filter(Boolean).join(" ")
          // Critic F1: a refused queue never evaluated the transport, so it is never blamed for it.
          || `Reason: the governed item queue refused the preparation (${governed.code}); no further cause was reported.`;
      process.stderr.write(`BLOCKED (guard-dispatch): ${unsupported ? "SQ-NATIVE-ITEM-ADMISSION-REQUIRED" : governed.code}: ${detail}\n`);
      process.exit(2);
    }
  }
  if (blocked.length === 0) {
    // C37-ENFORCE-PARALLEL-FULL-SPLIT: refuse an explicit foreground single-shard Critic launch on a multi-shard split packet,
    // and record launched `scope:<entryId>` shards once all checks pass so wait/poll gates enforce full parallel wave launch.
    const criticPrompts = evaluated.filter(({ policy }) => policy.role === "critic").map(({ dispatch }) => dispatch.prompt);
    if (criticPrompts.length > 0) {
      const waveCommonDir = commonDirOnce(routeRoot);
      if (["Task", "Agent"].includes(input?.tool_name) && dispatches.length === 1) {
        const fgVerdict = evaluateForegroundSplitShard({ commonDir: waveCommonDir, prompts: criticPrompts, runInBackground: toolInput?.run_in_background });
        if (!fgVerdict.ok) {
          process.stderr.write(`BLOCKED (guard-dispatch, plugin pipeline-core): ${fgVerdict.reason}\n`);
          process.exit(2);
        }
      }
      process.once("exit", (code) => {
        if (code === 0) recordSplitWaveLaunches({ commonDir: waveCommonDir, prompts: criticPrompts });
      });
    }
    // FANOUT slice S7: shadow by default; inactive without PIPELINE_FANOUT_CONFIG. Findings are
    // recorded now; the `launch` events only if every later existing check also admits the dispatch.
    const fanout = observeFanoutDispatches({
      input,
      entries: evaluated.map(({ dispatch, policy }) => ({ dispatch, role: policy.role })),
      env: process.env,
    });
    if (fanout.active) {
      recordFanoutEvents(fanout, fanout.findingEvents);
      if (fanout.block) {
        process.stderr.write([
          "BLOCKED (guard-dispatch, plugin pipeline-core): this dispatch failed the fan-out slice check before launch (mode enforce).",
          "",
          ...fanout.findings.map((f, i) => `  ${i + 1}. ${f.code}\n     ${f.why}`),
          "",
          "Wait for the live slice(s) to finish, order the slices with dependsOn, or correct the `Slice:` and `Write scope:` lines of the dispatch metadata, then dispatch again.",
          "",
        ].join("\n"));
        process.exit(2);
      }
      process.once("exit", (code) => {
        if (code === 0) recordFanoutEvents(fanout, fanout.launchEvents);
      });
    }
    const toolUseId = input?.tool_use_id ?? input?.toolUseId;
    const bindingCapableTool = ["Task", "Agent", "Workflow"].includes(input?.tool_name)
      && !dispatches.some((dispatch) => dispatch.transport === "antigravity");
    const advisorBinding = bindingCapableTool
      ? prepareAdvisorProhibitionBindings(dispatches)
      : { status: "not-applicable" };
    if (advisorBinding.status === "rejected") {
      process.stderr.write(`BLOCKED (guard-dispatch, plugin pipeline-core): ${advisorBinding.code}: ${advisorBinding.message ?? "the Advisor prohibition cannot be assigned to one exact child before launch."}\n`);
      process.exit(2);
    }
    if (advisorBinding.status === "prepared") {
      if (typeof toolUseId !== "string" || toolUseId.trim() === "") {
        process.stderr.write("BLOCKED (guard-dispatch, plugin pipeline-core): APB-PARENT-TOOL-USE-ID-MISSING: a prohibition-bearing dispatch requires the host tool-use id before launch.\n");
        process.exit(2);
      }
      const rootDir = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
      const commonDir = commonDirOnce(rootDir);
      const persisted = commonDir === null
        ? { status: "rejected", code: "APB-PENDING-WRITE" }
        : persistPendingAdvisorProhibitionBindings({ commonDir, toolUseId, bindings: advisorBinding.bindings });
      if (persisted.status !== "prepared") {
        process.stderr.write(`BLOCKED (guard-dispatch, plugin pipeline-core): ${persisted.code}: the Advisor prohibition could not be bound to this dispatch before launch.\n`);
        process.exit(2);
      }
    }
    // The v1 marker (moved above the budget binding; value unchanged). codexV2Marker and itemV3Marker are defined above.
    const nativeMarker = "<!-- pipeline-native-goldfish-host-commit:v1";
    const carriesHostCommitBinding = (dispatch) => dispatch.prompt.includes(nativeMarker) || dispatch.prompt.includes(codexV2Marker) || dispatch.prompt.includes(itemV3Marker);
    const budgetBindings = evaluated
      .filter(({ budget }) => budget.status === "prepared")
      .map(({ dispatch, budget, policy }) => ({
        agentType: dispatch.subagentType,
        baseCalls: budget.baseCalls,
        maxTurns: budget.maxTurns,
        effectiveCap: budget.effectiveCap,
        // A host-committed Goldfish must be told to leave its changes uncommitted, not to commit and write a record.
        // Text mode only (never a cap or admission input); a Critic keeps its own notes-file hand-back.
        ...(policy.role !== "critic" && carriesHostCommitBinding(dispatch) ? { commitMode: "native-host" } : {}),
      }));
    if (bindingCapableTool && budgetBindings.length > 0) {
      if (typeof toolUseId !== "string" || toolUseId.trim() === "") {
        process.stderr.write("BLOCKED (guard-dispatch, plugin pipeline-core): DBB-PARENT-TOOL-USE-ID-MISSING: a budget-bearing dispatch requires the host tool-use id before launch.\n");
        process.exit(2);
      }
      const rootDir = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
      const commonDir = commonDirOnce(rootDir);
      const persisted = commonDir === null
        ? { status: "rejected", code: "DBB-PENDING-BINDING-WRITE" }
        : persistPendingDispatchBudgetBindings({ commonDir, toolUseId, bindings: budgetBindings });
      if (persisted.status !== "prepared") {
        process.stderr.write(`BLOCKED (guard-dispatch, plugin pipeline-core): ${persisted.code}: the validated tool budget could not be bound to this dispatch before launch.\n`);
        process.exit(2);
      }
    }
    // V-10: record the route digest of every Goldfish briefing this call admits (origin "admission"; the latest
    // admission of a slice wins); a conflict inside the call was refused in the route check. Critic F4: it runs before
    // the native host state, which is the last admission effect, so nothing refuses once a pending state and its
    // registry member exist. A refusal of the native preparation restores the prior records, so a refused briefing
    // leaves no record.
    const admitted = recordAdmittedBriefingRoutes({
      dispatches: evaluated.filter(({ policy }) => requiresGovernedItemAdmission(policy)).map(({ dispatch }) => ({ prompt: dispatch.prompt })),
      root: routeRoot,
    });
    if (!admitted.ok && admitted.fault) {
      // A record-write fault the precheck could not see (a transient write/readback error) arrives after the budget
      // and Advisor bindings persisted, and no route rolls those back: refusing now would leave them behind, so the
      // dispatch is admitted with a typed warning.
      process.stderr.write(briefingRouteWriteFault(admitted.fault, { admitted: true }));
    } else if (!admitted.ok) {
      process.stderr.write(briefingRouteRefusal(admitted.route));
      process.exit(2);
    } else {
      process.once("exit", (code) => { if (code !== 0) admitted.undo(); });
    }
    const markedNative = dispatches.filter(carriesHostCommitBinding);
    if (markedNative.length > 0) {
      const nativeRunner = ["Task", "Agent"].includes(input?.tool_name) ? "claude"
        : input?.tool_name === "spawn_agent" ? "codex" : null;
      if (!nativeRunner || dispatches.length !== 1) {
        process.stderr.write("WARNING (guard-dispatch): marked native host-commit route is not a single direct Claude Task or Codex spawn_agent; child changes will not be host-committed.\n");
      } else {
        const rootDir = process.env.CLAUDE_PROJECT_DIR ?? input.cwd ?? process.cwd();
        // E4: a second concurrent launch on Windows meets a registry file the first launch holds; that is contention, not a
        // permission fault, so the preparation is retried and then refused with the sequential rule (never icacls advice).
        // Q10: the path the failed native open reported is read right after each preparation, before the readiness probe the
        // retry wrapper runs can make its own native calls (every native failure replaces the remembered path).
        let envelopeFailedPath = null;
        admissionProgress("dispatch-checks-done");
        const prepared = prepareWithWindowsContentionRetry({
          prepare: () => {
            admissionProgress("prepare-attempt");
            const attempt = prepareNativeGoldfishHostState({
              root: rootDir, runner: nativeRunner, input,
              admissionDeadline: { startMs: HOOK_ENTRY_MS, budgetMs: ADMISSION_BUDGET_MS },
              subagentStopCompletionRegistered: nativeRunner === "claude" && claudeSubagentStopCompletionRegistered(),
            });
            envelopeFailedPath = lastWindowsAuthorityFailedPath();
            return attempt;
          },
          projectRoot: resolve(rootDir), pluginRoot: resolve(fileURLToPath(new URL("..", import.meta.url))), privateRoot: privateStateRoot(rootDir),
          waitCommand: `node ${fileURLToPath(new URL("../scripts/session-authority-repair.mjs", import.meta.url))} wait --root ${rootDir} --timeout 120`,
        });
        admissionProgress("prepare-done");
        if (prepared.ok) nativePendingPrepared = true;
        if (!prepared.ok) {
          // Claude runtimes without a run_in_background parameter cannot launch in the foreground;
          // item admission and the budget binding already ran, so fall back to an uncommitted child.
          // That fallback is for a runtime that carries NO such key at all. An explicit run_in_background: true is a
          // runtime that does have the parameter and chose to launch in the background: it is admitted only while
          // the Claude SubagentStop completion route is registered (claudeSubagentStopCompletionRegistered, read from
          // the hooks.json beside this module). Unregistered (or unreadable), NGHS-CLAUDE-FOREGROUND-REQUIRED
          // also fires for it, and that stays BLOCKED for an item-governed dispatch and warns otherwise.
          // D19 (PF-26): with the route REGISTERED a launch with NO run_in_background key is admitted exactly like an
          // explicit true (it takes the SubagentStop completion route), so this fallback now only fires for a keyless
          // launch while the route is unregistered or unreadable. A preparation failure for any other reason stays BLOCKED
          // for an item-governed dispatch, as before.
          const claudeBackgroundOnly = nativeRunner === "claude" && prepared.code === "NGHS-CLAUDE-FOREGROUND-REQUIRED"
            && !Object.hasOwn(toolInput, "run_in_background");
          if (markedV2.length > 0 || (itemGovernanceRequired && !claudeBackgroundOnly)) {
            // The typed reason (when the refusal carries one) names the cause behind a code such as SDC-AUTHORITY-UNAVAILABLE,
            // which the code alone leaves invisible. The pinned prefix "BLOCKED (guard-dispatch): <code>" is unchanged.
            const reasonText = typeof prepared.reason === "string" && prepared.reason.trim() !== ""
              ? ` Reason: ${prepared.reason.replace(/[\u0000-\u001f\u007f]+/gu, " ").trim().slice(0, 240)}`
              : "";
            const repair = typeof prepared.repair === "string" && prepared.repair.trim() !== "" ? prepared.repair : sessionAuthorityRepair(prepared.code, rootDir);
            const repairText = repair ? ` Repair: ${repair.replace(/[\u0000-\u001f\u007f]+/gu, " ").trim().slice(0, 800)}` : "";
            // Q10: a native Windows authority reason (WIN-AUTH-OPEN and siblings) also names the folder, the preview and the apply command.
            let windowsAuthorityText = "";
            try {
              windowsAuthorityText = prepared.contention === true ? "" : describeWindowsAuthorityRefusal({ reason: prepared.reason, projectRoot: resolve(rootDir),
                pluginRoot: resolve(fileURLToPath(new URL("..", import.meta.url))), privateRoot: privateStateRoot(rootDir), failedPath: envelopeFailedPath ?? undefined })
                .replace(/[\u0000-\u001f\u007f]+/gu, " ").slice(0, 900);
            } catch { windowsAuthorityText = ""; }
            process.stderr.write(`BLOCKED (guard-dispatch): ${prepared.code}: version 2 native host binding failed before launch.${reasonText}${windowsAuthorityText}${repairText}\n`);
            process.exit(2);
          }
          // The dispatch continues with no pending state: leave the typed code where this launch's PostToolUse can name it
          // (PF-26B; best effort, diagnostic only -- a failed write never changes the outcome).
          recordNativeGoldfishPrepareFailure({ root: rootDir, runner: nativeRunner, input, code: prepared.code });
          process.stderr.write(`WARNING (guard-dispatch): native host-commit preparation failed (${prepared.code}); dispatch continues, the child must leave changes uncommitted, and no authorship record will be claimed.\n`);
        }
      }
    }
    if (expandedInput !== null) {
      writeSync(1, JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow", updatedInput: expandedInput } }));
    }
    process.exit(0);
  }

  const { role, findings } = blocked[0];
  const template = role === "critic" ? "templates/prompts/critic-review.md"
    : role === "goldfish" ? "templates/prompts/goldfish-task.md"
      : "the shipped role registry";
  const guidance = role === "critic" || role === "goldfish"
    ? [
        `Correct the packet using ${template} and dispatch that. The template already forbids`,
        "every pattern listed above, in those words. A review steered by the dispatcher's own",
        "hypotheses is not an independent review, and an incomplete briefing is not dispatchable.",
        "",
        "This check is structural. It cannot see a steer written in fresh prose — read the template.",
      ]
    : [
        "Correct the role and prompt fields using the shipped role registry, then dispatch again.",
      ];
  const receipt = {
    schema: "pipeline.role-dispatch-preflight.v1",
    status: "rejected",
    phase: "packet",
    findings: findings.map(({ code }) => code),
    modelCalls: 0,
  };
  process.stderr.write([
    `BLOCKED (guard-dispatch, plugin pipeline-core): this ${role} dispatch failed before launch against ${template}.`,
    JSON.stringify(receipt),
    "",
    ...findings.map((f, i) => `  ${i + 1}. ${f.code}\n     ${f.why}`),
    "",
    ...guidance,
    "",
  ].join("\n"));
  process.exit(2);
}
