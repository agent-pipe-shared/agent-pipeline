#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/** Non-blocking SessionStart projection of validated compact continuity state. */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { classifyDispatchBudgetCaller } from "../lib/dispatch-budget-core.mjs";
import {
  continuityDispatchAllowed,
  queueHeadLag,
  validateContinuityState,
} from "../lib/continuity-state.mjs";
import { buildContinuationLine } from "../lib/interaction-continuity.mjs";
import { reconcileMainSessionRoute } from "../lib/main-session-route.mjs";
import { loadProjectRoutingRegistry } from "../lib/runner-profiles-v3.mjs";
import { readModelIdentityObservation } from "../lib/main-session-route-attestation.mjs";
import {
  boundedNarrativeExcerpt,
  boundedPayload,
  measureBootstrapPayload,
} from "../lib/bootstrap-payload-budget.mjs";
import {
  LEGACY_STATE,
  NEUTRAL_STATE,
  resolveProjectAuthorityPaths,
} from "../lib/project-authority.mjs";
import { observeGovernanceScope } from "../lib/governance-scope.mjs";
import { resetDenialClassesForSession } from "../lib/guard/denial-telemetry.mjs";
import { isDirectInvocation as isGovernanceHookEntry } from "../lib/entrypoint.mjs";
// Repository admission precedes hook input hardening and all governed effects.
if (isGovernanceHookEntry(import.meta.url) && !observeGovernanceScope({ rootDir: process.env.CLAUDE_PROJECT_DIR ?? process.cwd() }).requiresEnforcement) process.exit(0);


const OUTER_SCHEMA = "pipeline.state.v0";

import { execFileSync } from "node:child_process";
import { statSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { liveSlices } from "../lib/fanout-ledger.mjs";
import { resolveFanoutConfig } from "../lib/fanout-governor.mjs";
import { loadSliceQueue, readyAndLive } from "../lib/slice-queue.mjs";
import { resolveGovernedItemQueue, inspectNativeGoldfishItemDelivery, itemDeliveryUnobservedLine } from "../lib/native-goldfish-host-state.mjs";
import { PARALLEL_REMINDER, readParallelReminderEvery } from "../lib/parallel-reminder.mjs";
import { inspectPublicHandoverDuty } from "../lib/onboarding-continuity-c34-5.mjs";

const FANOUT_MAX_RECORD_BYTES = 1024 * 1024;
const FANOUT_SLICE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;

/**
 * FANOUT S9: one read-only summary line from the slice queue, or null. Mirrors the config/ledger
 * resolution of hooks/stop-fanout.mjs (its helpers are not exported): env `PIPELINE_FANOUT_CONFIG`
 * JSON with `queuePath` (relative to rootDir). Never writes; any fault yields null (fail open).
 */
function buildFanoutSummary(input, rootDir, env) {
  try {
    const rawConfig = env?.PIPELINE_FANOUT_CONFIG;
    if (typeof rawConfig !== "string" || rawConfig === "" || !rootDir) return null;
    const config = JSON.parse(rawConfig);
    if (!isObject(config) || typeof config.queuePath !== "string" || config.queuePath === "") return null;
    const sessionId = input?.session_id;
    if (typeof sessionId !== "string" || sessionId === "") return null;
    const queue = loadSliceQueue(resolve(rootDir, config.queuePath), isObject(config.queueOptions) ? config.queueOptions : {});
    if (queue.status !== "valid" || !Array.isArray(queue.raw?.slices)) return null;
    const sliceIds = queue.raw.slices.map((slice) => slice?.id).filter((id) => typeof id === "string");
    let commonDir = config.commonDir;
    if (commonDir === undefined) {
      commonDir = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
        cwd: rootDir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000,
      }).trim();
    }
    if (typeof commonDir !== "string" || !isAbsolute(commonDir)) return null;
    const evidenceDir = join(rootDir, "evidence");
    const now = Date.now();
    const live = liveSlices({ commonDir, runner: "claude", sessionId, evidenceDir, sliceIds: sliceIds.filter((id) => FANOUT_SLICE_ID.test(id)), now });
    const records = [];
    for (const id of sliceIds) {
      try {
        const path = join(evidenceDir, `dispatch-record-${id}.json`);
        const info = statSync(path);
        if (!info.isFile() || info.size > FANOUT_MAX_RECORD_BYTES) continue;
        const parsed = JSON.parse(readFileSync(path, "utf8"));
        if (!isObject(parsed) || parsed.taskId !== id || typeof parsed.outcome !== "string") continue;
        records.push({ taskId: parsed.taskId, outcome: parsed.outcome, outcomeClassification: parsed.outcomeClassification, mtimeMs: Math.round(info.mtimeMs) });
      } catch { /* no usable record for this slice */ }
    }
    const derived = readyAndLive({ queue: queue.raw, records, live, now }, isObject(config.queueOptions) ? config.queueOptions : {});
    if (derived.valid !== true) return null;
    const { queuePath: _q, commonDir: _c, queueOptions: _o, ...governorConfig } = config;
    const target = resolveFanoutConfig(governorConfig).effectiveTarget;
    const free = Math.max(0, target - derived.live.length);
    if (![derived.ready.length, derived.live.length, target].every(Number.isSafeInteger)) return null;
    const liveIds = derived.live.map((entry) => entry?.sliceId).filter((id) => typeof id === "string" && FANOUT_SLICE_ID.test(id));
    return { line: `Fan-out: ${derived.ready.length} ready, ${derived.live.length} live, ${free} free of target ${target}.`, liveIds };
  } catch {
    return null;
  }
}

export const REGROUND_CODES = Object.freeze([
  "PCR-READY",
  "PCR-BLOCKED",
  "PCR-DECISION-PENDING",
  "PCR-OUTER-INVALID",
  "PCR-ACTIVE-FEATURE-INVALID",
  "PCR-NO-ACTIVE-FEATURE",
  "PCR-CONTINUITY-MISSING",
  "PCR-FEATURE-MISMATCH",
  "PCR-CONTINUITY-INVALID",
]);

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Activate only for the exact compact SessionStart source. */
export function shouldActivate(input) {
  return isObject(input) && input.source === "compact";
}

// C33-FR4 (AC-108; Glossover 4, T20 (4), T23 (6)): the Critic's own input is its briefing; docs/state.md and the Coordinator continuity are a bound exclusion of it.
// The runner's native subagent identity is the only marker used, the same one the other hooks trust: a usable `agent_id` (dispatch-budget-core
// `classifyDispatchBudgetCaller` kind "subagent") plus an `agent_type` of `critic` / `critic-high-risk`, with or without the `pipeline-core:` prefix
// (the same role set and prefix rule as lib/critic-source-return.mjs). Anything else -- an Elephant session (no identity keys), another role, a type without
// an agent_id, a free-text or non-native field -- is NOT identified and keeps the unchanged Coordinator re-grounding: the safe direction, because a
// mis-identified Elephant would lose its handover context while an unidentified Critic only repeats today's behaviour.
const CRITIC_AGENT_TYPES = new Set(["critic", "critic-high-risk"]);
const CRITIC_REGROUND_MESSAGE =
  "Re-grounding after /compact. This session is a Critic: your own briefing is your only input. Continue from that briefing and from the artifact paths it names; nothing else is injected here.";

/** Pure: true only for a native Critic subagent payload (see the C33-FR4 comment above). */
export function isCriticSubagentSession(input) {
  if (!isObject(input)) return false;
  const caller = classifyDispatchBudgetCaller({
    agentIdPresent: Object.hasOwn(input, "agent_id"),
    agentId: input.agent_id,
    agentTypePresent: Object.hasOwn(input, "agent_type"),
    agentType: input.agent_type,
  });
  if (caller.kind !== "subagent" || typeof caller.agentType !== "string") return false;
  const role = caller.agentType.startsWith("pipeline-core:") ? caller.agentType.slice("pipeline-core:".length) : caller.agentType;
  return CRITIC_AGENT_TYPES.has(role);
}

/** Parse a state file without mutating it; callers decide the fail-closed disposition. */
export function loadStateSafe(stateFilePath) {
  try {
    const parsed = JSON.parse(readFileSync(stateFilePath, "utf8"));
    return isObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

// docs/state.md's own convention (the sentence next to this heading: "this
// paragraph is deliberately NOT yet archived since it is the live open
// state") treats everything from the top of the file up to this exact
// heading as current, unarchived narrative -- never inside the heading text
// itself, so a match only ever fires at a genuine section boundary.
const ARCHIVED_HISTORY_HEADING = /^## Archived history\s*$/m;

/**
 * Pure: extract docs/state.md's free-text "live open state" section -- the
 * top of the file up to (not including) the `## Archived history` heading.
 * Never reads a file itself, never mutates its input. Returns null for
 * anything that is not a non-empty string, or that trims down to nothing
 * (e.g. a `docs/state.md` with only a heading and no narrative above it).
 * When no `## Archived history` heading is present at all, the whole
 * content is treated as the live section -- a file with nothing archived
 * yet is still a valid "live open state" by this same convention.
 */
export function extractLiveStateNarrative(stateMdContent) {
  if (typeof stateMdContent !== "string") return null;
  const match = ARCHIVED_HISTORY_HEADING.exec(stateMdContent);
  const narrative = match ? stateMdContent.slice(0, match.index) : stateMdContent;
  const trimmed = narrative.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Read docs/state.md and produce its bounded, verbatim live-open-state
 * excerpt in one fail-closed step -- mirrors `loadStateSafe`'s own
 * try/catch-to-null pattern exactly. A missing file, an unreadable file, a
 * file with no live narrative, or any other read failure all resolve to
 * `null` (no excerpt, no crash), never a thrown error.
 */
export function loadStateNarrativeExcerptSafe(stateMdPath, options = {}) {
  try {
    const raw = readFileSync(stateMdPath, "utf8");
    const narrative = extractLiveStateNarrative(raw);
    if (narrative === null) return null;
    return boundedNarrativeExcerpt(narrative, options);
  } catch {
    return null;
  }
}

function stoppedProjection(code, featureId = null) {
  return {
    code,
    workResumptionAllowed: false,
    featureId,
    phase: null,
    revision: null,
    runtime: null,
    authority: null,
    queueHead: null,
    blocker: null,
    nextAction: null,
    resume: null,
    dispatchEligibility: { allowed: false, code: "CS-INVALID", scope: "continuity-only" },
    decisionTxn: null,
    recovery: null,
  };
}

function phaseRouteId(phase) {
  return phase === "design" ? "design_phase" : "execution_phase";
}

/*
 * SessionStart input is not a model attestation by itself.  A host adapter may
 * provide one separately under pipelineMainSessionRoute; the reconciliation
 * kernel rejects any observation that is not explicitly main-session and
 * host-introspection sourced.  This hook never writes a switchback or infers
 * identity from a dispatched child.
 */
function mainSessionRouteProjection(input, phase, rootDir = null) {
  const context = isObject(input?.pipelineMainSessionRoute) ? input.pipelineMainSessionRoute : {};
  const route = reconcileMainSessionRoute({
    profile: context.profile,
    phase: phaseRouteId(phase),
    runner: context.runner,
    observed: context.observed ?? null,
    reportedEventIds: context.reportedEventIds ?? [],
    poException: context.poException ?? null,
    // C23: the desired route is the PROJECT's own (its pipeline.user.yaml); without a root the registry seed answers.
    registry: rootDir ? loadProjectRoutingRegistry(rootDir) : undefined,
  });
  const sessionId = typeof input?.session_id === "string"
    ? input.session_id
    : typeof context.sessionId === "string" ? context.sessionId : null;
  return {
    ...route,
    modelIdentity: rootDir ? readModelIdentityObservation(rootDir, sessionId) : null,
  };
}

/**
 * Produce the complete deterministic post-compact projection. This projection
 * never attests authority freshness, provider identity, or OS isolation.
 */
export function resolveRegroundProjection(state, input = null, { rootDir = null } = {}) {
  if (!isObject(state) || state.schema !== OUTER_SCHEMA) {
    return stoppedProjection("PCR-OUTER-INVALID");
  }
  // A closed feature clears activeFeature: that is a clean state with nothing to resume, and it must not read like a damaged one (Claude greenfield report).
  if ((state.activeFeature === null || state.activeFeature === undefined)
    && Array.isArray(state.closedFeatures) && state.closedFeatures.length > 0) {
    return stoppedProjection("PCR-NO-ACTIVE-FEATURE");
  }
  const featureId = state.activeFeature?.id;
  const phase = state.activeFeature?.phase;
  if (typeof featureId !== "string" || featureId.length === 0
    || typeof phase !== "string" || phase.length === 0) {
    return stoppedProjection("PCR-ACTIVE-FEATURE-INVALID");
  }
  if (!Object.prototype.hasOwnProperty.call(state, "continuity")) {
    return stoppedProjection("PCR-CONTINUITY-MISSING", featureId);
  }
  if (!isObject(state.continuity) || state.continuity.featureId !== featureId) {
    return stoppedProjection("PCR-FEATURE-MISMATCH", featureId);
  }
  const validated = validateContinuityState(state.continuity, featureId);
  if (!validated.ok) return stoppedProjection("PCR-CONTINUITY-INVALID", featureId);

  const continuity = state.continuity;
  const dispatch = continuityDispatchAllowed(continuity, featureId);
  const code = continuity.decisionTxn !== null
    ? "PCR-DECISION-PENDING"
    : continuity.blocker !== null ? "PCR-BLOCKED" : "PCR-READY";
  // C28: a head that names a planning entry after the feature left design is printed as lagging, and is not offered as the next action.
  const lag = queueHeadLag(continuity, phase);
  return {
    code,
    workResumptionAllowed: code === "PCR-READY",
    featureId,
    phase,
    revision: continuity.revision,
    runtime: structuredClone(continuity.runtime),
    authority: structuredClone(continuity.authority),
    queueHead: structuredClone(continuity.queueHead),
    queueHeadStatus: lag ?? { status: "current" },
    blocker: structuredClone(continuity.blocker),
    nextAction: lag === null ? continuity.queueHead?.nextAction ?? null : null,
    resume: structuredClone(continuity.resume),
    dispatchEligibility: { allowed: dispatch.allowed, code: dispatch.code, scope: "continuity-only" },
    decisionTxn: structuredClone(continuity.decisionTxn),
    recovery: structuredClone(continuity.recovery),
    mainSessionRoute: mainSessionRouteProjection(input, phase, rootDir),
  };
}

const STATE_MD_READ_INSTRUCTION_EN =
  "If anything above is unclear or looks incomplete, read docs/state.md directly before risking duplicate work.";
const STATE_MD_READ_INSTRUCTION_DE =
  "Falls hier etwas unklar ist oder unvollständig wirkt, lies docs/state.md direkt, bevor du doppelte Arbeit riskierst.";

/**
 * Render the docs/state.md excerpt block (or its absence) plus the always-on
 * "read docs/state.md directly if in doubt" instruction, in the caller's
 * language. `stateNarrative` is the `loadStateNarrativeExcerptSafe`/
 * `boundedNarrativeExcerpt` result shape, or null (no excerpt available).
 */
function buildStateNarrativeLines(stateNarrative, language, handoverStale = false) {
  const instruction = language === "de" ? STATE_MD_READ_INSTRUCTION_DE : STATE_MD_READ_INSTRUCTION_EN;
  if (!stateNarrative || typeof stateNarrative.value !== "string" || stateNarrative.value.length === 0) {
    return [instruction];
  }
  const label = language === "de"
    ? "docs/state.md (aktueller offener Stand, wörtlich):"
    : "docs/state.md (current live open state, verbatim):";
  const stale = language === "de" ? HANDOVER_STALE_LINE_DE : HANDOVER_STALE_LINE_EN;
  return handoverStale ? [label, stateNarrative.value, stale, instruction] : [label, stateNarrative.value, instruction];
}

const HANDOVER_STALE_LINE_EN =
  "The public handover above may be stale: its duty is not current. Run `pipeline-state.mjs update-public-handover` to refresh it (this hook never writes it).";
const HANDOVER_STALE_LINE_DE =
  "Das öffentliche Handover oben kann veraltet sein: seine Pflicht ist nicht aktuell. Führe `pipeline-state.mjs update-public-handover` aus, um es zu erneuern (dieser Hook schreibt es nie).";

/** True when the public handover duty (the one `pipeline-state.mjs inspect` reports) is anything but `current`; read-only, never throws. */
function publicHandoverIsStale(state, rootDir) {
  if (!rootDir || !state) return false;
  try { return inspectPublicHandoverDuty(rootDir, state).status !== "current"; } catch { return false; }
}

/** Render only validated runtime language; invalid projections use a code-only stop. */
export function buildRegroundMessage(stateOrProjection, { stateNarrative = null, handoverStale = false } = {}) {
  const projection = REGROUND_CODES.includes(stateOrProjection?.code)
    ? stateOrProjection
    : resolveRegroundProjection(stateOrProjection);
  const canonical = JSON.stringify(projection);
  const lagging = projection.queueHeadStatus?.status === "lagging" ? projection.queueHeadStatus : null;
  const language0 = projection.runtime?.humanFacingLanguage ?? "en";
  const continuation = lagging !== null
    ? `QUEUE-HEAD-LAGGING feature=${JSON.stringify(projection.featureId)} phase=${JSON.stringify(projection.phase)} head=${JSON.stringify(`${lagging.packageId}/${lagging.actionId}`)} · ${language0 === "de"
      ? "Dieser Queue-Kopf ist ein Planungseintrag, der nach dem Design nie weitergesetzt wurde: er ist nicht die nächste Aktion. Nimm die nächste Aktion aus docs/state.md und aus pipeline-state.mjs inspect."
      : "This queue head is a planning entry that was never advanced after design: it is not the next action. Take the next action from docs/state.md and from pipeline-state.mjs inspect."}`
    : projection.workResumptionAllowed
      ? buildContinuationLine({
        featureId: projection.featureId,
        phase: projection.phase,
        queueRevision: projection.revision,
        nextAction: projection.nextAction,
      })
      : null;
  if (!projection.workResumptionAllowed && projection.runtime === null) {
    return `POST_COMPACT_REGROUND ${canonical}`;
  }
  const language = projection.runtime?.humanFacingLanguage ?? "en";
  const activeDuty = projection.runtime?.activeDuty ?? null;
  const narrativeLines = buildStateNarrativeLines(stateNarrative, language, handoverStale);
  if (language === "de") {
    return [
      "Re-Grounding nach /compact.",
      `Aktive Duty: ${JSON.stringify(activeDuty)}.`,
      `Validierte Continuity-Projektion: ${canonical}`,
      continuation,
      ...narrativeLines,
    ].join("\n");
  }
  return [
    "Re-grounding after /compact.",
    `Active duty: ${JSON.stringify(activeDuty)}.`,
    `Validated continuity projection: ${canonical}`,
    continuation,
    ...narrativeLines,
  ].join("\n");
}

/**
 * Build host JSON for compact; all other sources remain silent. `rootDir`
 * is optional and additive: when supplied, docs/state.md is read from under
 * it for the narrative excerpt; when omitted (existing callers), behavior
 * is unchanged -- no excerpt is attempted, matching prior output exactly.
 */
export function decideOutput(input, state, { rootDir = null, env = process.env } = {}) {
  if (!shouldActivate(input)) return { stdout: "", json: false };
  if (isCriticSubagentSession(input)) {
    // No state read, no continuity projection, no active duty, no docs/state.md excerpt, no fan-out, item-delivery or parallel line: only the neutral line.
    const measurement = measureBootstrapPayload(CRITIC_REGROUND_MESSAGE, { mode: "compact" });
    const payload = {
      systemMessage: CRITIC_REGROUND_MESSAGE,
      hookSpecificOutput: {
        hookEventName: "SessionStart",
        additionalContext: CRITIC_REGROUND_MESSAGE,
        bootstrapPayloadMeasurement: measurement,
        originalBootstrapPayloadMeasurement: measurement,
        bootstrapPayloadTruncated: false,
        bootstrapPayloadOverBudget: false,
      },
    };
    return { stdout: `${JSON.stringify(payload)}\n`, json: true, payload, projection: null, measurement };
  }
  const projection = resolveRegroundProjection(state, input, { rootDir });
  const bounded = boundedPayload(projection, { mode: "compact" });
  const stateNarrative = rootDir
    ? loadStateNarrativeExcerptSafe(join(rootDir, "docs", "state.md"))
    : null;
  const baseMessage = buildRegroundMessage(bounded.value, {
    stateNarrative, handoverStale: stateNarrative ? publicHandoverIsStale(state, rootDir) : false,
  });
  const fanout = projection.runtime === null ? null : buildFanoutSummary(input, rootDir, env);
  let message = fanout === null ? baseMessage : `${baseMessage}\n${fanout.line}`;
  // C70-V (X8): beside a stale planning head the running slices are named; counts alone left the work in progress nowhere in the message.
  if (fanout !== null && fanout.liveIds.length > 0 && projection.queueHeadStatus?.status === "lagging") {
    const shown = fanout.liveIds.slice(0, 10).join(", ");
    message += `\nLive slices: ${shown}${fanout.liveIds.length > 10 ? ", ..." : ""} (running implementation work; the queue head above is a stale planning entry, not the next action).`;
  }
  if(rootDir){
    const governed=resolveGovernedItemQueue({root:rootDir});
    if(governed.status==='refused')message+=`\nItem delivery: ${governed.code}; productive admission remains refused until governed recovery.`;
    if(governed.status==='required'){
      const ownership=inspectNativeGoldfishItemDelivery({root:rootDir});
      message+=ownership.status==='observed'
        ? `\nItem delivery: ${ownership.items.slice(0,10).map(item=>`${item.itemId} owner ${item.dispatchId} ${item.phase} pending ${item.pendingSha256}${item.checkpoint?` declared ${item.checkpoint.declaredPhase}; remaining ${item.checkpoint.remainingClauses.join(",")||"none declared"}; context ${item.checkpoint.contextPaths.join(",")||"none declared"}`:""}`).join('; ')||'no active owners'}${ownership.items.length>10?' (additional owners retained)':''}. Resume these owners; terminal returns do not authorize a replacement.`
        : `\n${itemDeliveryUnobservedLine(ownership.code)}`;
    }
  }
  // C29e T10: the re-grounding repeats the parallel reminder (off with `session.parallel_reminder_every: 0`).
  if (rootDir && readParallelReminderEvery(rootDir) > 0) message += `\n${PARALLEL_REMINDER}`;
  const measurement = measureBootstrapPayload(message, { mode: "compact" });
  const payload = {
    systemMessage: message,
    hookSpecificOutput: {
      hookEventName: "SessionStart",
      additionalContext: message,
      bootstrapPayloadMeasurement: measurement,
      originalBootstrapPayloadMeasurement: bounded.originalMeasurement,
      bootstrapPayloadTruncated: bounded.truncated === true,
      bootstrapPayloadOverBudget: bounded.overBudget === true,
    },
  };
  return { stdout: `${JSON.stringify(payload)}\n`, json: true, payload, projection, measurement };
}

/**
 * Real hook boundary. It always exits zero and never writes repository state. Its one write is private:
 * it clears the session's guard denial-trim marker under `<git-common-dir>/agent-pipeline/` (candidate
 * 28c), so the first grammar denial of the new context window prints the full grammar once again.
 */
export function run() {
  if (!observeGovernanceScope({ rootDir: process.env.CLAUDE_PROJECT_DIR ?? process.cwd() }).requiresEnforcement) return;
  const rootDir = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  let input;
  try {
    input = JSON.parse(readFileSync(0, "utf8"));
  } catch {
    process.exit(0);
  }
  if (!shouldActivate(input)) process.exit(0);
  resetDenialClassesForSession(input?.session_id, rootDir);

  const authority = resolveProjectAuthorityPaths({ rootDir });
  const statePath = authority.status === "ready"
    ? authority.state
    : (existsSync(join(rootDir, NEUTRAL_STATE)) ? NEUTRAL_STATE : LEGACY_STATE);
  const state = loadStateSafe(join(rootDir, statePath));
  const { stdout } = decideOutput(input, state, { rootDir });
  if (stdout) process.stdout.write(stdout);
  process.exit(0);
}

if (isDirectInvocation(import.meta.url)) run();
