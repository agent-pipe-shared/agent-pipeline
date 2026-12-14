#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

import { lstatSync, readdirSync, realpathSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { basename, isAbsolute, join } from "node:path";
import { auditCurrentRunnerSession } from "../lib/runner-own-session-audit.mjs";
import { antigravityArtifactLayoutIsValid, artifactPathIsPhysical, consumeAntigravityHostHandoff, sweepAntigravityHostHandoffs } from "../lib/current-session-artifact-export.mjs";
import { isCredentialReadTarget } from "../lib/passive-read-policy.mjs";
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { repositoryPathIdentityOrSelf } from "../lib/repository-path-identity.mjs";
import { fileURLToPath } from "node:url";
import { codexRolloutRole } from "../lib/usage-ledger-core.mjs";
import { countingFacts } from "../lib/usage-counting-rule.mjs";
import { antigravityBrainRoots, listAntigravityBrain } from "../lib/agy-native-goldfish.mjs";
import { AUDIT_DEFAULT_LINES, AUDIT_LIST_CAP, AUDIT_MAX_LINES, READ_PAGE_BOUND_BYTES, auditCurrentSessionId, auditDigest, auditLiveSessionUnavailableRepair, auditRunnerFromEnvironment, ANTIGRAVITY_RUNNER, ANTIGRAVITY_USAGE_KEYS, CLAUDE_RUNNER, CLAUDE_USAGE_KEYS, CODEX_RUNNER, CODEX_USAGE_KEYS, EXPORT_SEGMENT_ORDER, ISO_TIMESTAMP, MAX_CANDIDATES, MAX_METADATA_LINES, MAX_NAME_INDEX_FILES, SAFE_ID, SAFE_LABEL, SCHEMA, antigravityStepToolCallCount, antigravityTurnMode, candidateMetadata, claimedSessionConflict, codexUsage, isAntigravityTurnEnd, isAntigravityTurnStart, isCounter, listRunnerTranscripts, metadataIdentity, noUsage, observedCounters, parseCodexSpawnOutput, parseJsonLines, pathInside, priorProjectMatchingCandidates, readRunnerTranscript, readRunnerTranscriptBounded, readRunnerTranscriptWindow, readTranscriptBytes, readTranscriptMetadataBytes, realDirectory, recoverRunnerTranscript, regularJsonlFiles, resolveCodexSessionsDirectory, summedUsage, unavailable } from "../lib/runner-transcript-recovery-cli-support.mjs";

export { listRunnerTranscripts, readRunnerTranscript, readRunnerTranscriptWindow, recoverRunnerTranscript } from "../lib/runner-transcript-recovery-cli-support.mjs";

/** Claude: assistant message.usage, counted once per unique message.id across merged segments (skipping synthetic/unusable rows). */
function claudeUsage(records) {
  const byMessage = new Map();
  for (const row of records) {
    const message = row?.type === "assistant" ? row.message : null;
    if (message === null || typeof message !== "object" || typeof message.id !== "string" || message.id === ""
      || message.model === "<synthetic>") continue;
    const counters = observedCounters(message.usage, CLAUDE_USAGE_KEYS);
    if (counters !== null) byMessage.set(message.id, counters);
  }
  return summedUsage("claude-assistant-message-usage", [...byMessage.values()]);
}

/** Antigravity: turn.completed usage, or PLANNER_RESPONSE step tokens when no turn.completed exists. */
function antigravityUsage(records) {
  const turns = [];
  for (const row of records) {
    if (row?.type !== "turn.completed") continue;
    const counters = observedCounters(row.usage, ANTIGRAVITY_USAGE_KEYS);
    if (counters !== null) turns.push(counters);
  }
  if (turns.length > 0) return summedUsage("antigravity-turn-completed", turns);
  const stepTurns = [];
  for (const row of records) {
    if (row?.type !== "PLANNER_RESPONSE") continue;
    const counters = observedCounters({ input_tokens: row.input_tokens ?? undefined, cached_input_tokens: row.cache_read_tokens ?? undefined, output_tokens: row.output_tokens ?? undefined }, ANTIGRAVITY_USAGE_KEYS);
    if (counters !== null) stepTurns.push(counters);
  }
  return summedUsage("antigravity-planner-response", stepTurns);
}

/** Per-runner usage over already-parsed, merged records; `{status:"unavailable"}` when the transcript carries none. */
export function extractRunnerUsage(runner, records) {
  if (!Array.isArray(records)) return noUsage();
  if (runner === CODEX_RUNNER) return codexUsage(records);
  if (runner === CLAUDE_RUNNER) return claudeUsage(records);
  if (runner === ANTIGRAVITY_RUNNER) return antigravityUsage(records);
  return noUsage();
}

function parseJsonLinesCounted(bytes) {
  const records = [];
  let unparsedLineCount = 0;
  for (const line of bytes.toString("utf8").split("\n")) {
    if (line.trim() === "") continue;
    try { records.push(JSON.parse(line)); } catch { unparsedLineCount += 1; }
  }
  return { records, unparsedLineCount };
}

function recordTimestampMs(record) {
  if (record === null || typeof record !== "object") return null;
  for (const candidate of [record.timestamp, record.payload?.timestamp, record.created_at]) {
    if (typeof candidate !== "string" || !ISO_TIMESTAMP.test(candidate)) continue;
    const ms = Date.parse(candidate);
    if (Number.isFinite(ms)) return ms;
  }
  return null;
}

const isoOrNull = (ms) => (ms === null ? null : new Date(ms).toISOString());

// CGF-14 (AC-108): observed per-PO-answer effort across runners; unobserved phase/task-class fields stay explicitly listed.
export const RUNNER_EFFORT_SCHEMA = "pipeline.runner-effort-record.v1";

const unobservedUsage = () => ({ status: "unobserved", reason: "no-per-answer-usage-recorded" });

const EFFORT_UNOBSERVED = { claude: ["phase", "task-class"], codex: ["phase", "task-class"], antigravity: ["phase", "task-class", "model", "po-prompt-time"] };

function isClaudePrompt(row) {
  if (row?.type !== "user" || row.isSidechain === true || row.isMeta === true || !isObject(row.message) || row.message.role !== "user") return false;
  const content = row.message.content;
  if (typeof content === "string") return content.trim() !== "";
  return Array.isArray(content) && content.length > 0 && !content.some((block) => block?.type === "tool_result");
}

function isEffortStart(runner, row, agyMode = "legacy") {
  if (runner === CLAUDE_RUNNER) return isClaudePrompt(row);
  if (runner === CODEX_RUNNER) return row?.type === "event_msg" && row.payload?.type === "user_message";
  return isAntigravityTurnStart(row, agyMode);
}

function effortModels(runner, slice) {
  const models = new Set();
  for (const row of slice) {
    if (runner === CLAUDE_RUNNER && row?.type === "assistant" && isObject(row.message) && typeof row.message.model === "string"
      && row.message.model !== "" && row.message.model !== "<synthetic>") models.add(row.message.model);
    if (runner === CODEX_RUNNER && row?.type === "turn_context" && typeof row.payload?.model === "string" && row.payload.model !== "") models.add(row.payload.model);
  }
  return [...models].sort();
}

function effortUsage(runner, slice) {
  let usage;
  if (runner === CLAUDE_RUNNER) usage = claudeUsage(slice);
  else if (runner === ANTIGRAVITY_RUNNER) usage = antigravityUsage(slice);
  else {
    const observations = [];
    for (const row of slice) {
      const last = row?.type === "event_msg" && row.payload?.type === "token_count" ? row.payload.info?.last_token_usage : null;
      if (isObject(last) && CODEX_USAGE_KEYS.every((key) => isCounter(last[key]))) observations.push(Object.fromEntries(CODEX_USAGE_KEYS.map((key) => [key, last[key]])));
    }
    usage = summedUsage("codex-token-count-last", observations);
  }
  return usage.status === "available" ? usage : unobservedUsage();
}

function effortEndMs(runner, slice, agyMode = "legacy") {
  let end = null, marker = null;
  for (const row of slice) {
    const ms = recordTimestampMs(row);
    if (ms === null) continue;
    const ends = runner === CLAUDE_RUNNER ? row?.type === "assistant"
      : runner === CODEX_RUNNER ? row?.type === "event_msg" && CODEX_TURN_END_MARKERS.has(row.payload?.type)
        : isAntigravityTurnEnd(row, agyMode);
    if (ends && (marker === null || ms > marker)) marker = ms;
    if (end === null || ms > end) end = ms;
  }
  return marker ?? end;
}

/** The effort record of one session: one entry per PO answer, plus the interval of each recorded child. Pure. */
export function extractRunnerEffort(runner, records, children = []) {
  const known = [CLAUDE_RUNNER, CODEX_RUNNER, ANTIGRAVITY_RUNNER].includes(runner);
  const agyMode = runner === ANTIGRAVITY_RUNNER ? antigravityTurnMode(records) : "legacy";
  const starts = known && Array.isArray(records) ? records.flatMap((row, index) => (isEffortStart(runner, row, agyMode) ? [index] : [])) : [];
  const answers = starts.slice(0, MAX_TURN_MARKERS).map((from, ordinal) => {
    const slice = records.slice(from, starts[ordinal + 1] ?? records.length);
    const startMs = recordTimestampMs(records[from]);
    const endMs = effortEndMs(runner, slice, agyMode);
    return {
      ordinal,
      startKind: runner === ANTIGRAVITY_RUNNER && agyMode !== "user-input" ? "turn-started" : "po-prompt",
      promptAt: runner === ANTIGRAVITY_RUNNER && agyMode !== "user-input" ? null : isoOrNull(startMs),
      startAt: isoOrNull(startMs),
      answerEndAt: isoOrNull(endMs),
      intervalMs: startMs !== null && endMs !== null && endMs >= startMs ? endMs - startMs : null,
      models: effortModels(runner, slice),
      usage: effortUsage(runner, slice),
    };
  });
  const childIntervals = Array.isArray(children) ? children.map((child) => {
    const first = Date.parse(child?.transcript?.firstTimestamp ?? ""), last = Date.parse(child?.transcript?.lastTimestamp ?? "");
    const observed = Number.isFinite(first) && Number.isFinite(last) && last >= first;
    return {
      childId: child.childId, agentType: child.agentType ?? null,
      firstTimestamp: child.transcript?.firstTimestamp ?? null, lastTimestamp: child.transcript?.lastTimestamp ?? null,
      intervalMs: observed ? last - first : null, usage: child.usage,
    };
  }) : [];
  return {
    schema: RUNNER_EFFORT_SCHEMA, answers, answersTruncated: starts.length > MAX_TURN_MARKERS, childIntervals,
    unobserved: EFFORT_UNOBSERVED[runner] ?? ["phase", "task-class", "model", "po-prompt-time"],
  };
}

function claudeCandidateMetadata(filePath, projectIdentity) {
  const metadataBytes = readTranscriptMetadataBytes(filePath);
  if (metadataBytes === null) return null;
  const sessionIds = [];
  const projectPaths = [];
  for (const record of parseJsonLines(metadataBytes, MAX_METADATA_LINES)) {
    if (record === null || typeof record !== "object") continue;
    if (typeof record.sessionId === "string" && record.sessionId.trim() !== "") sessionIds.push(record.sessionId);
    if (typeof record.cwd === "string" && record.cwd.trim() !== "") projectPaths.push(record.cwd);
  }
  if (sessionIds.length === 0 || projectPaths.length === 0) return null;
  const identities = projectPaths.map(metadataIdentity);
  if (identities.some((identity) => identity === null) || !identities.every((identity) => identity === projectIdentity)) return null;
  const uniqueSessionIds = [...new Set(sessionIds)];
  if (uniqueSessionIds.length !== 1) return null;
  try { return { filePath, sessionId: uniqueSessionIds[0], mtimeMs: statSync(filePath).mtimeMs }; } catch { return null; }
}

function claudeProjectCandidates({ rootDir, excludeSession, env = process.env, homedirFn = homedir, limits, includeCurrent = false } = {}) {
  const maxCandidates = limits?.maxCandidates ?? MAX_CANDIDATES;
  let boundReached = false;
  if (!includeCurrent && (typeof excludeSession !== "string" || excludeSession.trim() === "")) {
    return { unavailable: unavailable(CLAUDE_RUNNER, "current-session-identity-unavailable") };
  }
  const root = realDirectory(rootDir);
  if (root === null) return { unavailable: unavailable(CLAUDE_RUNNER, "project-root-unavailable") };
  const configured = env?.CLAUDE_CONFIG_DIR;
  const claudeHome = typeof configured === "string" && isAbsolute(configured) ? configured : join(homedirFn(), ".claude");
  const projectDirectory = realDirectory(join(claudeHome, "projects", root.replace(/[^A-Za-z0-9]/gu, "-")));
  if (projectDirectory === null) return { unavailable: unavailable(CLAUDE_RUNNER, "runner-session-storage-unavailable") };
  const projectIdentity = repositoryPathIdentityOrSelf(root);
  let entries;
  try { entries = readdirSync(projectDirectory, { withFileTypes: true }); } catch { entries = []; }
  const candidates = [];
  for (const entry of entries) {
    // Never follow a storage symlink; direct children only.
    if (entry.isSymbolicLink() || !entry.isFile() || !entry.name.endsWith(".jsonl")) continue;
    if (candidates.length >= maxCandidates) { boundReached = true; break; }
    try {
      const real = realpathSync(join(projectDirectory, entry.name));
      if (!pathInside(projectDirectory, real) || !lstatSync(real).isFile()) continue;
      const candidate = claudeCandidateMetadata(real, projectIdentity);
      if (candidate !== null && (includeCurrent || candidate.sessionId !== excludeSession)) candidates.push(candidate);
    } catch { /* An unreadable candidate is not evidence. */ }
  }
  if (candidates.length === 0) return { unavailable: unavailable(CLAUDE_RUNNER, "no-prior-project-matching-transcript") };
  return { candidates, boundReached, projectDirectory };
}

const batchCacheOf = (options) => (options?.auditBatchCache instanceof Map ? options.auditBatchCache : null);

function cachedMeta(cache, filePath, projectIdentity, cwdMatcher) {
  if (cache === null) return candidateMetadata(filePath, projectIdentity, cwdMatcher);
  let map = cache.get("meta");
  if (map === undefined) { map = new Map(); cache.set("meta", map); }
  if (!map.has(filePath)) map.set(filePath, candidateMetadata(filePath, projectIdentity, cwdMatcher));
  return map.get(filePath);
}

function exportCandidates(options, sessionId = null) {
  const cache = batchCacheOf(options);
  if (options.runner === CLAUDE_RUNNER) {
    if (cache === null) return claudeProjectCandidates(options);
    const key = `claude:${options.rootDir}:${options.includeCurrent ? 1 : 0}:${options.excludeSession ?? ""}`;
    if (!cache.has(key)) cache.set(key, claudeProjectCandidates(options));
    return cache.get(key);
  }
  let found;
  if (cache === null) found = priorProjectMatchingCandidates(sessionId === null ? options : { ...options, allowEmpty: true });
  else {
    if (!cache.has("prior")) cache.set("prior", priorProjectMatchingCandidates({ ...options, allowEmpty: true }));
    const hit = cache.get("prior");
    found = !hit.unavailable && sessionId === null && hit.candidates.length === 0 && !options.allowEmpty ? { unavailable: unavailable(options.runner, "no-prior-project-matching-transcript") } : hit;
  }
  if (sessionId === null || found.unavailable) return found;
  const indexed = withCodexNameIndex(found, options, sessionId);
  return indexed.candidates.length === 0 ? { unavailable: unavailable(options.runner, "no-prior-project-matching-transcript") } : indexed;
}

/** C29 (C1): include older segments named for `sessionId` beyond the newest-first candidate bound. */
function withCodexNameIndex(found, options, sessionId) {
  if (sessionId === options.excludeSession) return found;
  const cache = batchCacheOf(options);
  let entry = cache?.get("nameIndex");
  if (entry === undefined) {
    const sessionsDirectory = resolveCodexSessionsDirectory(options.env ?? process.env, options.homedirFn ?? homedir), root = realDirectory(options.rootDir);
    if (sessionsDirectory === null || root === null) entry = null;
    else {
      const state = {}, limit = options.limits?.maxNameIndexFiles ?? MAX_NAME_INDEX_FILES;
      entry = { nameIndex: { paths: regularJsonlFiles(sessionsDirectory, limit, state), complete: state.boundReached !== true }, projectIdentity: repositoryPathIdentityOrSelf(root) };
    }
    if (cache !== null) cache.set("nameIndex", entry);
  }
  if (entry === null) return found;
  const { nameIndex, projectIdentity } = entry;
  const known = new Set(found.candidates.map((candidate) => candidate.filePath));
  const added = namedFor(nameIndex, sessionId).filter((filePath) => !known.has(filePath))
    .map((filePath) => cachedMeta(cache, filePath, projectIdentity, found.cwdMatcher))
    .filter((candidate) => candidate !== null && candidate.sessionId === sessionId);
  const beyond = nameIndex.paths.slice(options.limits?.maxCandidates ?? MAX_CANDIDATES);
  const sessionNames = [...found.candidates.filter((candidate) => candidate.sessionId === sessionId), ...added]
    .map((candidate) => basename(candidate.filePath)).filter((name) => CODEX_ROLLOUT_NAME.test(name)).sort();
  const oldest = sessionNames[0] ?? null, addedPaths = new Set(added.map((candidate) => candidate.filePath));
  const later = oldest === null ? [] : beyond
    .filter((filePath) => !known.has(filePath) && !addedPaths.has(filePath) && CODEX_ROLLOUT_NAME.test(basename(filePath)) && basename(filePath) > oldest)
    .map((filePath) => cachedMeta(cache, filePath, projectIdentity, found.cwdMatcher))
    .filter((candidate) => candidate !== null && candidate.sessionId !== options.excludeSession);
  const resolved = nameIndex.complete && oldest !== null && beyond.every((filePath) => CODEX_ROLLOUT_NAME.test(basename(filePath)));
  return { ...found, candidates: [...found.candidates, ...added, ...later], boundReached: found.boundReached === true && !resolved, nameIndex };
}

const CODEX_ROLLOUT_NAME = /^rollout-.+-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jsonl$/iu;

/** Segment order: first timestamped record (none last), then mtime, then path. */
function compareSegments(left, right) {
  if ((left.firstMs === null) !== (right.firstMs === null)) return left.firstMs === null ? 1 : -1;
  if (left.firstMs !== right.firstMs) return left.firstMs - right.firstMs;
  return left.mtimeMs - right.mtimeMs
    || (left.filePath < right.filePath ? -1 : left.filePath > right.filePath ? 1 : 0);
}

const MAX_CHILD_SESSIONS = 256;
const MAX_TURN_MARKERS = 500;
const MAX_CHILD_META_BYTES = 64 * 1024;
const TURN_MODELS = { claude: "claude-assistant-message-id", codex: "codex-task-started", antigravity: "antigravity-turn-started" };

// CGF-02: the event a Codex rollout writes when a turn ends, as measured in real rollouts of the 2026-11-08 greenfield runs.
const CODEX_TURN_END_MARKERS = new Set(["task_complete"]);

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * Turn markers over the merged records. `turnAt[i]` is the turn in progress at record i (null before the first turn);
 * for a Claude assistant row it is the turn of its own message, so a message re-appearing in a later segment keeps its turn.
 */
function describeTurns(runner, records) {
  const markers = [];
  const turnAt = new Array(records.length).fill(null);
  let latest = null;
  if (runner === CLAUDE_RUNNER) {
    const ordinalOf = new Map();
    records.forEach((row, index) => {
      const message = row?.type === "assistant" && isObject(row.message) && row.message.model !== "<synthetic>" ? row.message : null;
      if (message !== null) {
        const id = typeof message.id === "string" && message.id !== "" ? message.id : null;
        let ordinal = id === null ? undefined : ordinalOf.get(id);
        if (ordinal === undefined) {
          ordinal = markers.length;
          if (id !== null) ordinalOf.set(id, ordinal);
          markers.push({ index: ordinal, record: index, timestamp: isoOrNull(recordTimestampMs(row)) });
          latest = ordinal;
        }
        turnAt[index] = ordinal;
      } else {
        turnAt[index] = latest;
      }
    });
  } else {
    const agyMode = runner === ANTIGRAVITY_RUNNER ? antigravityTurnMode(records) : "legacy";
    const isTurnStart = runner === CODEX_RUNNER
      ? (row) => row?.type === "event_msg" && row.payload?.type === "task_started"
      : (row) => isAntigravityTurnStart(row, agyMode);
    records.forEach((row, index) => {
      if (isTurnStart(row)) {
        latest = markers.length;
        markers.push({ index: latest, record: index, timestamp: isoOrNull(recordTimestampMs(row)) });
      }
      turnAt[index] = latest;
    });
  }
  // Per-turn counters from the records the transcript carries: the turn's end time is its last timestamped record, its
  // tool calls are the call records of the runner's own spelling. Absent timestamps stay null, never a guess.
  const counters = markers.map(() => ({ recordCount: 0, toolCallCount: 0, nestedToolCallCount: 0, endMs: null, taskEndMs: null, endMarker: null }));
  records.forEach((row, index) => {
    const turn = turnAt[index];
    if (turn === null || counters[turn] === undefined) return;
    counters[turn].recordCount += 1;
    const ms = recordTimestampMs(row);
    if (ms !== null && (counters[turn].endMs === null || ms > counters[turn].endMs)) counters[turn].endMs = ms;
    // CGF-02: the runner's own end marker wins over "the last record seen"; a later record of the turn (a late usage row) is not work.
    if (runner === CODEX_RUNNER && row?.type === "event_msg" && CODEX_TURN_END_MARKERS.has(row.payload?.type) && ms !== null) {
      counters[turn].taskEndMs = ms; counters[turn].endMarker = row.payload.type;
    }
    // CGF-02: the tools a code-mode script calls, reported beside the call records, because one `exec` can run many of them. Read from the script text, so it is a count of call sites.
    if (row?.type === "response_item" && row.payload?.type === "custom_tool_call" && typeof row.payload.input === "string") {
      counters[turn].nestedToolCallCount += (row.payload.input.match(/\btools\.[A-Za-z_][A-Za-z0-9_]*\s*\(/gu) ?? []).length;
    }
    const blocks = isObject(row?.message) && Array.isArray(row.message.content) ? row.message.content : [];
    // Codex writes its code-mode `exec` calls as custom_tool_call: one record, however many tools the script inside it calls.
    if ((row?.type === "response_item" && (row.payload?.type === "function_call" || row.payload?.type === "custom_tool_call"))
      || (runner === CLAUDE_RUNNER && row?.type === "assistant")) {
      counters[turn].toolCallCount += runner === CLAUDE_RUNNER ? blocks.filter((block) => block?.type === "tool_use").length : 1;
    }
    if (runner === ANTIGRAVITY_RUNNER) counters[turn].toolCallCount += antigravityStepToolCallCount(row);
  });
  markers.forEach((marker, ordinal) => {
    marker.endTimestamp = isoOrNull(counters[ordinal].taskEndMs ?? counters[ordinal].endMs);
    marker.recordCount = counters[ordinal].recordCount;
    marker.toolCallCount = counters[ordinal].toolCallCount;
    if (runner === CODEX_RUNNER) {
      marker.nestedToolCallCount = counters[ordinal].nestedToolCallCount;
      marker.endMarker = counters[ordinal].endMarker;
    }
  });
  return {
    turns: { model: TURN_MODELS[runner] ?? "unknown", count: markers.length, markersTruncated: markers.length > MAX_TURN_MARKERS, markers: markers.slice(0, MAX_TURN_MARKERS) },
    turnAt,
  };
}

/** One regular, single-link file read under before/after physical-identity checks; throws when it is unsafe or changed. */
function readStableFile(filePath, maximumBytes = Infinity) {
  const before = lstatSync(filePath);
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 || before.size > maximumBytes) throw new Error("file-unsafe");
  const bytes = readTranscriptBytes(filePath);
  const after = lstatSync(filePath);
  if (bytes === null || before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size
    || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs || bytes.length !== after.size
    || !after.isFile() || after.nlink !== 1) throw new Error("file-changed");
  return bytes;
}

/** The recorded fields of a child transcript; counts, digest and timestamps only. */
function childTranscriptSummary(runner, chunks) {
  const bytes = Buffer.concat(chunks);
  const { records, unparsedLineCount } = parseJsonLinesCounted(bytes);
  const stamps = records.map(recordTimestampMs).filter((ms) => ms !== null);
  return {
    records,
    transcript: {
      sha256: createHash("sha256").update(bytes).digest("hex"),
      byteLength: bytes.length,
      recordCount: records.length,
      unparsedLineCount,
      firstTimestamp: isoOrNull(stamps.length > 0 ? stamps[0] : null),
      lastTimestamp: isoOrNull(stamps.length > 0 ? stamps[stamps.length - 1] : null),
    },
    usage: extractRunnerUsage(runner, records),
  };
}

function childEntry(childId, agentType, spawnDepth, span, summary) {
  const entry = {
    childId, agentType, spawnDepth,
    startTurnIndex: span.start, endTurnIndex: span.end,
    transcript: summary.transcript, usage: summary.usage,
  };
  // C73 G7c (G9a follow-up): the parsed records travel non-enumerable, so the audit can count the child's refusals and tool calls while no export or JSON.stringify of the entry ever carries them.
  Object.defineProperty(entry, "records", { value: summary.records, enumerable: false });
  return entry;
}

function sortedChildren(children) {
  return children.sort((left, right) => {
    if ((left.startTurnIndex === null) !== (right.startTurnIndex === null)) return left.startTurnIndex === null ? 1 : -1;
    if (left.startTurnIndex !== right.startTurnIndex) return left.startTurnIndex - right.startTurnIndex;
    return left.childId < right.childId ? -1 : left.childId > right.childId ? 1 : 0;
  });
}

function childResult(children, flags) {
  const reasons = [
    ...(flags.rejected > 0 ? ["child-session-rejected"] : []),
    ...(flags.boundReached ? ["child-bound-reached"] : []),
    ...(flags.skippedRecords ? ["child-records-skipped"] : []),
    ...(flags.nested ? ["nested-workflow-children-not-listed"] : []),
    ...((flags.unknownChildren ?? 0) > 0 ? ["child-segment-not-found"] : []),
    ...((flags.outsideChildren ?? 0) > 0 ? ["child-outside-repository"] : []),
  ];
  return { value: sortedChildren(children), incompleteReasons: reasons, unknownChildren: flags.unknownChildren ?? 0, outsideChildren: flags.outsideChildren ?? 0 };
}

const typedChildren = (reason) => ({ value: reason, incompleteReasons: [], unknownChildren: 0, outsideChildren: 0 });

/**
 * Claude: the parent's own tool_use / tool_result blocks locate the child in the parent's turns through the meta toolUseId.
 * Returns where the call (`start`) and its first result (`end`) sit, by turn.
 */
function claudeToolSpans(records, turnAt) {
  const calls = new Map();
  const results = new Map();
  records.forEach((row, index) => {
    const content = isObject(row?.message) && Array.isArray(row.message.content) ? row.message.content : [];
    for (const block of content) {
      if (!isObject(block)) continue;
      if (row.type === "assistant" && block.type === "tool_use" && typeof block.id === "string" && !calls.has(block.id)) calls.set(block.id, index);
      if (row.type === "user" && block.type === "tool_result" && typeof block.tool_use_id === "string" && !results.has(block.tool_use_id)) results.set(block.tool_use_id, index);
    }
  });
  return (toolUseId) => {
    if (toolUseId === null || !calls.has(toolUseId)) return { start: null, end: null };
    return { start: turnAt[calls.get(toolUseId)], end: results.has(toolUseId) ? turnAt[results.get(toolUseId)] : null };
  };
}

function claudeChildMeta(directory, agentId) {
  const none = { agentType: null, toolUseId: null, spawnDepth: null };
  try {
    const meta = JSON.parse(readStableFile(join(directory, `agent-${agentId}.meta.json`), MAX_CHILD_META_BYTES).toString("utf8"));
    if (!isObject(meta)) return none;
    return {
      agentType: typeof meta.agentType === "string" && SAFE_LABEL.test(meta.agentType) ? meta.agentType : null,
      toolUseId: typeof meta.toolUseId === "string" && SAFE_LABEL.test(meta.toolUseId) ? meta.toolUseId : null,
      spawnDepth: Number.isSafeInteger(meta.spawnDepth) && meta.spawnDepth >= 0 ? meta.spawnDepth : null,
    };
  } catch { return none; }
}

/** Claude child sessions of `sessionId`: <project directory>/<sessionId>/subagents/agent-<id>.jsonl, never followed through a link. */
function claudeChildSessions({ projectDirectory, sessionId, records, turnView, projectIdentity }) {
  const unavailableStorage = typedChildren("child-storage-unavailable");
  if (typeof projectDirectory !== "string" || !SAFE_ID.test(sessionId)) return unavailableStorage;
  const sessionDirectory = join(projectDirectory, sessionId);
  const subagents = join(sessionDirectory, "subagents");
  let directory;
  try {
    for (const candidate of [sessionDirectory, subagents]) {
      let stat;
      try { stat = lstatSync(candidate); } catch (error) { if (error?.code === "ENOENT") return childResult([], {}); throw error; }
      if (stat.isSymbolicLink() || !stat.isDirectory()) return unavailableStorage;
    }
    directory = realpathSync(subagents);
    if (!pathInside(projectDirectory, directory) || directory === projectDirectory) return unavailableStorage;
  } catch { return unavailableStorage; }
  let entries;
  try { entries = readdirSync(directory, { withFileTypes: true }); } catch { return unavailableStorage; }
  entries.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
  const flags = { rejected: 0, boundReached: false, skippedRecords: false, nested: false };
  const spanOf = claudeToolSpans(records, turnView.turnAt);
  const children = [];
  for (const entry of entries) {
    if (entry.name === "workflows" && entry.isDirectory()) { flags.nested = true; continue; }
    const named = /^agent-([A-Za-z0-9][A-Za-z0-9_.-]{0,127})\.jsonl$/u.exec(entry.name);
    // A linked entry is skipped, never read.
    if (named === null || entry.isSymbolicLink() || !entry.isFile()) continue;
    if (children.length + flags.rejected >= MAX_CHILD_SESSIONS) { flags.boundReached = true; break; }
    const agentId = named[1];
    let bytes;
    try { bytes = readStableFile(join(directory, entry.name)); } catch { flags.rejected += 1; continue; }
    const summary = childTranscriptSummary(CLAUDE_RUNNER, [bytes]);
    const declaredSessions = summary.records.flatMap((row) => (typeof row?.sessionId === "string" ? [row.sessionId] : []));
    const declaredAgents = summary.records.flatMap((row) => (typeof row?.agentId === "string" ? [row.agentId] : []));
    const declaredPaths = summary.records.flatMap((row) => (typeof row?.cwd === "string" && row.cwd.trim() !== "" ? [row.cwd] : []));
    const authentic = declaredSessions.length > 0 && declaredSessions.every((id) => id === sessionId)
      && declaredAgents.every((id) => id === agentId)
      && declaredPaths.length > 0 && declaredPaths.map(metadataIdentity).every((identity) => identity !== null && identity === projectIdentity);
    if (!authentic) { flags.rejected += 1; continue; }
    if (summary.transcript.unparsedLineCount > 0) flags.skippedRecords = true;
    const meta = claudeChildMeta(directory, agentId);
    children.push(childEntry(agentId, meta.agentType, meta.spawnDepth, spanOf(meta.toolUseId), summary));
  }
  return childResult(children, flags);
}

/**
 * C29 (Codex run 3, C1): every `.jsonl` path of the Codex store by name only (no file is opened), so a session or a spawned child
 * beyond the newest-first candidate bound can still be found: Codex names a session file `rollout-<time>-<session id>.jsonl`
 * (observed on a live store). `complete` is false only when this name walk itself reached its own, much larger bound.
 */
const namedFor = (index, id) => (index === null || typeof id !== "string" || !SAFE_ID.test(id) ? [] : index.paths.filter((path) => basename(path).endsWith(`-${id}.jsonl`)));

const TOOL_PAYLOAD_TYPES = new Set(["function_call", "function_call_output", "custom_tool_call", "custom_tool_call_output"]);

/** Codex child sessions: project-authenticated candidates whose own session_meta names `sessionId` as the spawning parent. */
function codexChildSessions({ found, sessionId, records, turnView, projectIdentity, cache = null }) {
  const spawnedIds = new Set(), spawnedRefs = new Map(), spawnCalls = new Map(), nonSpawnCalls = new Set(), spawnOutputs = new Map();
  records.forEach((row, index) => {
    const payload = row?.type === "response_item" && isObject(row.payload) ? row.payload : null;
    if (payload === null) return;
    if (payload.type === "function_call" && typeof payload.call_id === "string") {
      if (payload.name === "spawn_agent") spawnCalls.set(payload.call_id, index);
      else nonSpawnCalls.add(payload.call_id);
    }
    if (payload.type === "function_call_output" && !(typeof payload.call_id === "string" && nonSpawnCalls.has(payload.call_id))) {
      const ref = parseCodexSpawnOutput(payload.output);
      if (ref === null) return;
      if (ref.id !== null) spawnedIds.add(ref.id);
      const key = ref.id ?? ref.agentPath;
      if (!spawnedRefs.has(key)) spawnedRefs.set(key, ref);
      if (!spawnOutputs.has(key)) spawnOutputs.set(key, { index, callId: payload.call_id });
    }
  });
  const listed = new Set((found?.candidates ?? []).map((candidate) => candidate.filePath));
  const located = [...spawnedIds].flatMap((id) => namedFor(found?.nameIndex ?? null, id)).filter((filePath) => !listed.has(filePath))
    .map((filePath) => cachedMeta(cache, filePath, projectIdentity, found?.cwdMatcher)).filter((candidate) => candidate !== null);
  const candidates = [...(found?.candidates ?? []), ...located];
  const spawned = candidates.filter((candidate) => candidate.spawn?.parentId === sessionId && candidate.sessionId !== sessionId);
  const byChild = new Map();
  for (const candidate of spawned) byChild.set(candidate.sessionId, [...(byChild.get(candidate.sessionId) ?? []), candidate]);
  const matchesRef = (candidate, ref) => (ref.id !== null && candidate.sessionId === ref.id)
    || (ref.agentPath !== null && candidate.spawn?.agentPath === ref.agentPath);
  const missing = [...spawnedRefs.values()].filter((ref) => !spawned.some((candidate) => matchesRef(candidate, ref)));
  const outsideChildren = missing.filter((ref) => ref.id !== null && namedFor(found?.nameIndex ?? null, ref.id).length > 0).length;
  const observedMissing = Math.max(0, spawnCalls.size - byChild.size - outsideChildren);
  const unknownChildren = Math.max(missing.length - outsideChildren, observedMissing);
  let toolPayloads = null;
  const getToolPayloads = () => {
    if (toolPayloads !== null) return toolPayloads;
    toolPayloads = [];
    for (let index = 0; index < records.length; index += 1) {
      const payload = records[index]?.type === "response_item" && isObject(records[index].payload) ? records[index].payload : null;
      if (payload !== null && TOOL_PAYLOAD_TYPES.has(payload.type)) toolPayloads.push({ index, text: JSON.stringify(payload) });
    }
    return toolPayloads;
  };
  const spanOf = (childId, childAgentPath) => {
    const output = spawnOutputs.get(childId) ?? (childAgentPath ? spawnOutputs.get(childAgentPath) : undefined);
    if (output === undefined) return { start: null, end: null };
    const startRecord = spawnCalls.get(output.callId) ?? output.index;
    let lastRecord = output.index;
    for (const entry of getToolPayloads()) {
      if (entry.index > lastRecord && (entry.text.includes(childId) || (childAgentPath !== null && entry.text.includes(childAgentPath)))) lastRecord = entry.index;
    }
    return { start: turnView.turnAt[startRecord], end: turnView.turnAt[lastRecord] };
  };
  const flags = { rejected: 0, boundReached: false, skippedRecords: false, nested: false, unknownChildren, outsideChildren };
  const children = [];
  for (const [childId, segments] of [...byChild.entries()].sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))) {
    if (children.length + flags.rejected >= MAX_CHILD_SESSIONS) { flags.boundReached = true; break; }
    try {
      const read = segments.map((segment) => {
        const bytes = readStableFile(segment.filePath);
        if (candidateMetadata(segment.filePath, projectIdentity, found?.cwdMatcher)?.sessionId !== childId) throw new Error("segment-identity-changed");
        const summary = childTranscriptSummary(CODEX_RUNNER, [bytes]);
        return { bytes, mtimeMs: statSync(segment.filePath).mtimeMs, filePath: segment.filePath, firstMs: recordTimestampMs(summary.records[0]), spawn: segment.spawn, summary };
      }).sort(compareSegments);
      let summary = read[0].summary;
      if (read.length > 1) {
        const chunks = [];
        for (const segment of read) {
          if (chunks.length > 0 && chunks[chunks.length - 1].at(-1) !== 10) chunks.push(Buffer.from("\n"));
          chunks.push(segment.bytes);
        }
        summary = childTranscriptSummary(CODEX_RUNNER, chunks);
      }
      if (summary.transcript.unparsedLineCount > 0) flags.skippedRecords = true;
      const childAgentPath = read.find((segment) => segment.spawn?.agentPath)?.spawn?.agentPath ?? null;
      children.push(childEntry(childId, read[0].spawn.role, read[0].spawn.depth, spanOf(childId, childAgentPath), summary));
    } catch { flags.rejected += 1; }
  }
  return childResult(children, flags);
}

/** Child provenance per runner: a list where the runner records children, otherwise a typed reason. */
function childProvenance({ runner, sessionId, found, options, records, turnView }) {
  if (runner === ANTIGRAVITY_RUNNER) return typedChildren("antigravity-child-sessions-not-recorded");
  const root = realDirectory(options.rootDir);
  if (root === null) return typedChildren("child-storage-unavailable");
  const projectIdentity = repositoryPathIdentityOrSelf(root);
  if (runner === CLAUDE_RUNNER) return claudeChildSessions({ projectDirectory: found.projectDirectory, sessionId, records, turnView, projectIdentity });
  if (runner === CODEX_RUNNER) return codexChildSessions({ found, sessionId, records, turnView, projectIdentity, cache: batchCacheOf(options) });
  return typedChildren("child-storage-unavailable");
}

/**
 * Antigravity: the CURRENT conversation only. The brain root and transcript come from the host context the pretool hook supplies
 * and from nowhere else: no directory is listed or guessed, the layout is the one shared with the artifact-copy route, and the
 * transcript must be a physical (non-symlink) regular file outside every credential root.
 */
function exportAntigravityTranscript(sessionId, options) {
  const host = options.antigravityArtifactHost;
  if (!isObject(host)) return unavailable(ANTIGRAVITY_RUNNER, "antigravity-host-context-unavailable");
  if (typeof options.excludeSession !== "string" || options.excludeSession.trim() === "") {
    return unavailable(ANTIGRAVITY_RUNNER, "current-session-identity-unavailable");
  }
  const root = realDirectory(options.rootDir);
  if (root === null) return unavailable(ANTIGRAVITY_RUNNER, "project-root-unavailable");
  const invalid = () => unavailable(ANTIGRAVITY_RUNNER, "antigravity-host-context-invalid");
  const homeDirectory = typeof options.homedirFn === "function" ? options.homedirFn : homedir;
  // The credential screen is the shared one (PASSIVE_READ_CREDENTIAL_ROOTS); only its two machine-plane lookups are seams, so a
  // test never touches a real machine plane. Any failure of the screen counts as "credential" (fail closed).
  const seams = isObject(options.credentialScreen) ? options.credentialScreen : {};
  let credential = true;
  try {
    credential = [host.transcriptPath, host.artifactDirectoryPath].some((target) => isCredentialReadTarget(target, {
      rootDir: root, homeDir: homeDirectory(),
      ...(typeof seams.machinePlaneRead === "function" ? { machinePlaneRead: seams.machinePlaneRead } : {}),
      ...(typeof seams.repoKeyDirectory === "function" ? { repoKeyDirectory: seams.repoKeyDirectory } : {}),
    }));
  } catch { credential = true; }
  if (!antigravityArtifactLayoutIsValid(host, root) || !artifactPathIsPhysical(host.transcriptPath, "file") || credential) return invalid();
  const conflict = claimedSessionConflict({ ...options, runner: ANTIGRAVITY_RUNNER, hostHookSessionId: host.conversationId });
  if (conflict !== null) return conflict;
  if (sessionId !== host.conversationId) return unavailable(ANTIGRAVITY_RUNNER, "requested-session-unavailable");
  let snapshots;
  try {
    snapshots = snapshotExportSegments({
      segments: [{ filePath: host.transcriptPath, sessionId }],
      sessionId,
      authenticate: (filePath) => (artifactPathIsPhysical(filePath, "file") ? { sessionId } : null),
      refreshedPaths: () => (artifactPathIsPhysical(host.transcriptPath, "file") ? [host.transcriptPath] : []),
    });
  } catch { return unavailable(ANTIGRAVITY_RUNNER, "requested-session-unavailable"); }
  return describeExport({ runner: ANTIGRAVITY_RUNNER, sessionId, snapshots, options, found: {} });
}

/** Read every segment under physical-identity checks, then recheck membership and identity before any output. */
function snapshotExportSegments({ segments, sessionId, authenticate, refreshedPaths }) {
  const snapshots = [];
  for (const segment of segments) {
    const before = lstatSync(segment.filePath);
    if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1) throw new Error("segment-unsafe");
    if (authenticate(segment.filePath)?.sessionId !== sessionId) throw new Error("segment-identity-changed");
    const bytes = readTranscriptBytes(segment.filePath);
    const after = lstatSync(segment.filePath);
    if (bytes === null || before.dev !== after.dev || before.ino !== after.ino
      || before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs
      || bytes.length !== after.size || !after.isFile() || after.nlink !== 1) throw new Error("segment-changed");
    snapshots.push({ segment, identity: after, bytes });
  }
  if (JSON.stringify([...refreshedPaths()].sort()) !== JSON.stringify(segments.map((segment) => segment.filePath).sort())) {
    throw new Error("segments-changed");
  }
  for (const snapshot of snapshots) {
    const after = lstatSync(snapshot.segment.filePath), before = snapshot.identity;
    if (!after.isFile() || after.nlink !== 1 || before.dev !== after.dev || before.ino !== after.ino
      || before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) throw new Error("segment-changed");
  }
  return snapshots;
}

/**
 * Export one prior project-matching session: counts, per-segment sha256, record counts, first/last
 * timestamps and per-runner usage; no path and no content. Segments are ordered by the timestamp of
 * their first timestamped record (a segment with none sorts last), then by mtime, then by path, so a
 * touched earlier segment does not reorder the session. Like `read`, this has no transcript size cap.
 */
export function exportRunnerTranscript({ sessionId, ...options } = {}) {
  const runner = typeof options.runner === "string" && options.runner !== "" ? options.runner : "unknown";
  if (runner === ANTIGRAVITY_RUNNER) return exportAntigravityTranscript(sessionId, options);
  const conflict = claimedSessionConflict(options);
  if (conflict !== null) return conflict;
  const taken = snapshotSession(runner, sessionId, { ...options, auditBatchCache: undefined });
  if (taken.unavailable) return taken.unavailable;
  return describeExport({ runner, sessionId, snapshots: taken.snapshots, options, found: taken.found });
}

/** The authenticated, physically checked snapshots of every project segment of one session (shared by `export` and `audit`), or `{ unavailable }`. */
function snapshotSession(runner, sessionId, options) {
  const failed = () => ({ unavailable: unavailable(runner, "requested-session-unavailable") });
  const found = exportCandidates(options, typeof sessionId === "string" && sessionId.trim() !== "" ? sessionId : null);
  if (found.unavailable) return { unavailable: found.unavailable };
  if (typeof sessionId !== "string" || sessionId.trim() === "") return failed();
  const matches = found.candidates.filter((candidate) => candidate.sessionId === sessionId);
  const currentRoot = realDirectory(options.rootDir);
  if (matches.length === 0 || currentRoot === null) return failed();
  const projectIdentity = repositoryPathIdentityOrSelf(currentRoot);
  const authenticate = (filePath) => (runner === CLAUDE_RUNNER ? claudeCandidateMetadata : (path, id) => candidateMetadata(path, id, found?.cwdMatcher))(filePath, projectIdentity);
  const useBatchCache = batchCacheOf(options) !== null;
  let snapshots;
  try {
    snapshots = snapshotExportSegments({
      segments: matches,
      sessionId,
      authenticate,
      refreshedPaths: useBatchCache
        ? () => matches.map((candidate) => candidate.filePath)
        : () => (exportCandidates(options, sessionId).candidates ?? []).filter((candidate) => candidate.sessionId === sessionId).map((candidate) => candidate.filePath),
    });
  } catch { return failed(); }
  return { snapshots, found };
}

/** C75-C (R-3): the project's Antigravity conversations from the per-user brain (`options.antigravityBrainRoot` is the test seam), or `{ unavailable }`. */
function antigravityListing(options) {
  const root = realDirectory(options.rootDir);
  if (root === null) return { unavailable: unavailable(ANTIGRAVITY_RUNNER, "project-root-unavailable") };
  const home = typeof options.homedirFn === "function" ? options.homedirFn()
    : typeof options.env?.HOME === "string" && options.env.HOME !== "" ? options.env.HOME
      : typeof options.env?.USERPROFILE === "string" && options.env.USERPROFILE !== "" ? options.env.USERPROFILE : homedir();
  const brainInput = typeof options.antigravityBrainRoot === "string" && options.antigravityBrainRoot !== ""
    ? { brainRoot: options.antigravityBrainRoot }
    : { brainRoots: antigravityBrainRoots(home) };
  const listed = listAntigravityBrain({ ...brainInput, projectRoots: [root, options.rootDir] });
  if (listed.status !== "available") return { unavailable: unavailable(ANTIGRAVITY_RUNNER, listed.reason) };
  if (listed.conversations.length === 0) return { unavailable: unavailable(ANTIGRAVITY_RUNNER, "no-project-matching-transcript") };
  return { ...listed, conversations: [...listed.conversations].sort((left, right) => right.mtimeMs - left.mtimeMs || (left.conversationId < right.conversationId ? -1 : 1)) };
}

/** The physically checked snapshot of one listed Antigravity conversation (one transcript file), or `{ unavailable }`; a conversation the listing does not hold is never read. */
function snapshotAntigravityConversation(sessionId, conversations) {
  const match = conversations.find((entry) => entry.conversationId === sessionId);
  if (match === undefined) return { unavailable: unavailable(ANTIGRAVITY_RUNNER, "requested-session-unavailable") };
  try {
    const snapshots = snapshotExportSegments({ segments: [{ filePath: match.filePath, sessionId }], sessionId,
      authenticate: (filePath) => (artifactPathIsPhysical(filePath, "file") ? { sessionId } : null), refreshedPaths: () => [match.filePath] });
    return { snapshots, found: {} };
  } catch { return { unavailable: unavailable(ANTIGRAVITY_RUNNER, "requested-session-unavailable") }; }
}

/**
 * C73 S7: the one read-only audit route over the transcripts of THIS project on the current runner (Claude: the per-project directory of the config dir; Codex: the sessions whose
 * session_meta names this working directory). No claimed session, no identity bound, nothing written, no handoff consumed; the current session is listed and marked. Without `sessionId`
 * it lists the project's sessions (newest first, bounded); with one it returns a bounded digest of that session (whole-session counts plus one window of records). Antigravity has no
 * listable store: its brain is reached only through the single-use host handoff of `export`, which consumes and sweeps state, so the audit types it unavailable.
 */
export function auditRunnerTranscripts({ sessionId, fromLine = 1, maxLines = AUDIT_DEFAULT_LINES, ...options } = {}) {
  const env = options.env ?? process.env;
  let runner = typeof options.runner === "string" && options.runner !== "" ? options.runner : auditRunnerFromEnvironment(env);
  let agy = null;
  const cache = batchCacheOf(options);
  const getAgy = () => {
    if (cache === null) return antigravityListing({ ...options, env });
    if (!cache.has("agy")) cache.set("agy", antigravityListing({ ...options, env }));
    return cache.get("agy");
  };
  if (runner === null) {
    // GF16-7: auto-resolve antigravity when an Antigravity brain directory has matching sessions for this project.
    const probe = getAgy();
    if (!probe?.unavailable) { runner = ANTIGRAVITY_RUNNER; agy = probe; }
    else return unavailable("unknown", "runner-not-resolvable");
  } else if (runner === ANTIGRAVITY_RUNNER) {
    agy = getAgy();
  }
  if (agy?.unavailable) return agy.unavailable;
  if (agy === null && runner !== CLAUDE_RUNNER && runner !== CODEX_RUNNER) return unavailable(runner, "runner-transcript-source-unavailable");
  const scoped = { ...options, runner, env, includeCurrent: true, excludeSession: undefined };
  const current = agy === null ? auditCurrentSessionId(runner, env) : null;
  const markCurrent = (id) => (current === null ? null : id === current);
  if (sessionId === undefined && agy !== null) {
    return { schema: SCHEMA, status: "available", runner, metadataComplete: agy.boundReached !== true, total: agy.conversations.length, truncated: agy.conversations.length > AUDIT_LIST_CAP,
      sessions: agy.conversations.slice(0, AUDIT_LIST_CAP).map((entry) => ({ sessionId: entry.conversationId, current: null, segmentCount: 1, lastModified: isoOrNull(entry.mtimeMs) })) };
  }
  if (sessionId === undefined) {
    const found = exportCandidates(scoped);
    if (found.unavailable) return found.unavailable.reason === "no-prior-project-matching-transcript" ? unavailable(runner, "no-project-matching-transcript") : found.unavailable;
    const bySession = new Map();
    for (const candidate of found.candidates) {
      const seen = bySession.get(candidate.sessionId) ?? { sessionId: candidate.sessionId, segmentCount: 0, lastMs: 0 };
      bySession.set(candidate.sessionId, { ...seen, segmentCount: seen.segmentCount + 1, lastMs: Math.max(seen.lastMs, candidate.mtimeMs) });
    }
    const sessions = [...bySession.values()].sort((left, right) => right.lastMs - left.lastMs || (left.sessionId < right.sessionId ? -1 : 1));
    return {
      schema: SCHEMA, status: "available", runner, metadataComplete: found.boundReached !== true, total: sessions.length, truncated: sessions.length > AUDIT_LIST_CAP,
      sessions: sessions.slice(0, AUDIT_LIST_CAP).map(({ sessionId: id, segmentCount, lastMs }) => ({ sessionId: id, current: markCurrent(id), segmentCount, lastModified: isoOrNull(lastMs) })),
    };
  }
  const taken = agy === null ? snapshotSession(runner, sessionId, scoped) : snapshotAntigravityConversation(sessionId, agy.conversations);
  if (taken.unavailable) return auditLiveSessionUnavailableRepair(taken.unavailable, { runner, sessionId, current, rootDir: options.rootDir });
  const parsedOut = {};
  const described = describeExport({ runner, sessionId, snapshots: taken.snapshots, options: scoped, found: taken.found, out: parsedOut });
  const mergedRecords = parsedOut.records ?? taken.snapshots.map((snapshot) => {
    const { records } = parseJsonLinesCounted(snapshot.bytes);
    const stamps = records.map(recordTimestampMs).filter((ms) => ms !== null);
    return { records, firstMs: stamps.length > 0 ? stamps[0] : null, mtimeMs: snapshot.identity.mtimeMs, filePath: snapshot.segment.filePath };
  }).sort(compareSegments).flatMap((segment) => segment.records);
  const childRecords = Array.isArray(described.childSessions) ? described.childSessions.map((child) => child.records) : [];
  const digest = auditDigest(runner, mergedRecords, { fromLine, maxLines }, childRecords);
  // C75 AG: the one counting rule (calls by id, guard refusals and script stops apart, net time on the merged main and child timeline), computed from the raw records here, where the child records are in hand.
  digest.summary.counting = countingFacts(runner, mergedRecords, childRecords);
  const children = Array.isArray(described.childSessions) ? described.childSessions.slice(0, AUDIT_LIST_CAP)
    .map((child) => ({ childId: child.childId, agentType: child.agentType, recordCount: child.transcript.recordCount, firstTimestamp: child.transcript.firstTimestamp, lastTimestamp: child.transcript.lastTimestamp, usage: child.usage })) : described.childSessions;
  return {
    schema: SCHEMA, status: "available", runner, sessionId, current: markCurrent(sessionId),
    summary: { ...digest.summary, segmentCount: described.segmentCount, turnCount: described.turns.count, firstTimestamp: described.firstTimestamp, lastTimestamp: described.lastTimestamp,
      completeness: described.completeness, incompleteReasons: described.incompleteReasons, unparsedLineCount: described.unparsedLineCount, usage: described.usage, childSessions: children,
      // C75-C (R-22): what the rollout's own session_meta records about this session (a child, and the agent role it names); only for Codex, whose digest records no role otherwise.
      // Antigravity: the same two facts from the listing (the descriptor of the parent that spawned it).
      ...(runner === CODEX_RUNNER ? { sessionRole: (({ child, role }) => ({ child, agentType: role }))(codexRolloutRole(mergedRecords)) }
        : agy === null ? {} : { sessionRole: agy.conversations.find((entry) => entry.conversationId === sessionId).role }) },
    window: digest.window, records: digest.records,
  };
}

/** The data-minimised description of one authenticated session: merged-segment counts, turns, child provenance and usage. */
function describeExport({ runner, sessionId, snapshots, options, found, out = null }) {
  const parsed = snapshots.map((snapshot) => {
    const ceiling = options.limits?.maxSegmentBytes;
    const overCeiling = Number.isSafeInteger(ceiling) && ceiling >= 0 && snapshot.bytes.length > ceiling;
    const described = overCeiling ? snapshot.bytes.subarray(0, snapshot.bytes.subarray(0, ceiling).lastIndexOf(10) + 1) : snapshot.bytes;
    const { records, unparsedLineCount } = parseJsonLinesCounted(described);
    const stamps = records.map(recordTimestampMs).filter((ms) => ms !== null);
    return {
      records, unparsedLineCount, overCeiling, filePath: snapshot.segment.filePath, mtimeMs: snapshot.identity.mtimeMs,
      sha256: createHash("sha256").update(snapshot.bytes).digest("hex"), byteLength: snapshot.bytes.length,
      firstMs: stamps.length > 0 ? stamps[0] : null, lastMs: stamps.length > 0 ? stamps[stamps.length - 1] : null,
    };
  });
  parsed.sort(compareSegments);
  const firsts = parsed.map((segment) => segment.firstMs).filter((ms) => ms !== null);
  const lasts = parsed.map((segment) => segment.lastMs).filter((ms) => ms !== null);
  const mergedRecords = parsed.flatMap((segment) => segment.records);
  if (out !== null && !parsed.some((segment) => segment.overCeiling)) out.records = mergedRecords;
  const turnView = describeTurns(runner, mergedRecords);
  const children = childProvenance({ runner, sessionId, found, options, records: mergedRecords, turnView });
  const incompleteReasons = [
    ...(parsed.some((segment) => segment.unparsedLineCount > 0) ? ["records-skipped"] : []),
    ...(found.boundReached === true ? ["candidate-bound-reached"] : []),
    ...(parsed.some((segment) => segment.overCeiling) ? ["byte-ceiling"] : []),
    ...children.incompleteReasons,
  ];
  return {
    schema: SCHEMA, status: "available", runner, sessionId,
    completeness: incompleteReasons.length === 0 ? "complete" : "partial", incompleteReasons,
    metadataComplete: !incompleteReasons.some((reason) => reason === "candidate-bound-reached" || children.incompleteReasons.includes(reason)),
    eventsComplete: !incompleteReasons.some((reason) => reason === "records-skipped" || reason === "byte-ceiling"),
    childSessions: children.value, unknownChildren: children.unknownChildren ?? 0, outsideChildren: children.outsideChildren ?? 0,
    turns: turnView.turns, effort: extractRunnerEffort(runner, mergedRecords, children.value),
    segmentCount: parsed.length, segmentOrder: EXPORT_SEGMENT_ORDER,
    recordCount: parsed.reduce((total, segment) => total + segment.records.length, 0),
    unparsedLineCount: parsed.reduce((total, segment) => total + segment.unparsedLineCount, 0),
    firstTimestamp: isoOrNull(firsts.length > 0 ? Math.min(...firsts) : null),
    lastTimestamp: isoOrNull(lasts.length > 0 ? Math.max(...lasts) : null),
    segments: parsed.map((segment, ordinal) => ({
      ordinal, sha256: segment.sha256, byteLength: segment.byteLength, recordCount: segment.records.length,
      unparsedLineCount: segment.unparsedLineCount, firstTimestamp: isoOrNull(segment.firstMs), lastTimestamp: isoOrNull(segment.lastMs),
    })),
    usage: extractRunnerUsage(runner, mergedRecords),
  };
}

/** `audit --root <root> [--runner claude|codex|antigravity] [--session <id> [--from-line N] [--max-lines M]]`: no `--exclude-session` (the audit binds no identity). Null for anything else. */
function parseAuditArgs(values) {
  if (values.length % 2 !== 0) return null;
  const fields = new Map();
  for (let index = 0; index < values.length; index += 2) {
    const flag = values[index], value = values[index + 1];
    if (!["--root", "--runner", "--session", "--from-line", "--max-lines"].includes(flag) || typeof value !== "string" || !value || value.startsWith("-") || fields.has(flag)) return null;
    fields.set(flag, value);
  }
  const bounded = (flag, fallback, max) => {
    if (!fields.has(flag)) return fallback;
    const value = fields.get(flag);
    return /^\d{1,9}$/u.test(value) && Number(value) >= 1 && Number(value) <= max ? Number(value) : null;
  };
  const fromLine = bounded("--from-line", 1, 999_999_999), maxLines = bounded("--max-lines", AUDIT_DEFAULT_LINES, AUDIT_MAX_LINES);
  if (!fields.has("--root") || fromLine === null || maxLines === null || ((fields.has("--from-line") || fields.has("--max-lines")) && !fields.has("--session"))
    || (fields.has("--runner") && ![CLAUDE_RUNNER, CODEX_RUNNER, ANTIGRAVITY_RUNNER].includes(fields.get("--runner")))) return null;
  return { operation: "audit", rootDir: fields.get("--root"), fromLine, maxLines, ...(fields.has("--runner") ? { runner: fields.get("--runner") } : {}), ...(fields.has("--session") ? { sessionId: fields.get("--session") } : {}) };
}

function parseArgs(argv) {
  if (argv[0] === "audit") return parseAuditArgs(argv.slice(1));
  if (argv[0] === "audit-current") {
    if (argv.length !== 7) return null;
    const fields = new Map();
    for (let index = 1; index < argv.length; index += 2) {
      const flag = argv[index], value = argv[index + 1];
      if (!["--root", "--runner", "--metadata-consent"].includes(flag)
        || typeof value !== "string" || !value || value.startsWith("-") || fields.has(flag)) return null;
      fields.set(flag, value);
    }
    return { operation: "audit-current", rootDir: fields.get("--root"), runner: fields.get("--runner"), metadataConsent: fields.get("--metadata-consent") };
  }
  const operation = argv[0] === "list" || argv[0] === "read" || argv[0] === "export" ? argv[0] : "legacy";
  const values = operation === "legacy" ? argv : argv.slice(1);
  const takesSessionId = operation === "read" || operation === "export";
  // G20-31: `list` may add --page-size [--cursor]; `read` may add --window-bytes [--cursor]. A cursor without its size flag is
  // refused (the size is part of the next call it names). Every other shape keeps its original exact length.
  const requiredLength = takesSessionId ? 8 : 6;
  const extra = operation === "list" ? ["--page-size", "--cursor"] : operation === "read" ? ["--window-bytes", "--cursor"] : [];
  if (values.length < requiredLength || values.length > requiredLength + 2 * extra.length || values.length % 2 !== 0) return null;
  const fields = new Map();
  const permitted = [...(takesSessionId ? ["--root", "--runner", "--exclude-session", "--session-id"] : ["--root", "--runner", "--exclude-session"]), ...extra];
  for (let index = 0; index < values.length; index += 2) {
    const flag = values[index];
    const value = values[index + 1];
    if (!permitted.includes(flag) || typeof value !== "string" || value === "" || value.startsWith("-") || fields.has(flag)) return null;
    fields.set(flag, value);
  }
  // The four mandatory flags must all be present (a length check alone would let an optional flag stand in for one).
  const mandatory = takesSessionId ? ["--root", "--runner", "--exclude-session", "--session-id"] : ["--root", "--runner", "--exclude-session"];
  if (!mandatory.every((flag) => fields.has(flag))) return null;
  const sizeFlag = operation === "list" ? "--page-size" : "--window-bytes";
  if (fields.has("--cursor") && !fields.has(sizeFlag)) return null;
  const size = fields.has(sizeFlag) ? Number(fields.get(sizeFlag)) : undefined;
  if (size !== undefined && !(/^\d{1,9}$/u.test(fields.get(sizeFlag)))) return null;
  return {
    operation,
    rootDir: fields.get("--root"),
    runner: fields.get("--runner"),
    excludeSession: fields.get("--exclude-session"),
    sessionId: fields.get("--session-id"),
    ...(operation === "list" && size !== undefined ? { pageSize: size } : {}),
    ...(operation === "read" && size !== undefined ? { windowBytes: size } : {}),
    ...(fields.has("--cursor") ? { cursor: fields.get("--cursor") } : {}),
  };
}

/** AC-175C: Antigravity CLI export reads host context solely from the single-use handoff written by the pretool hook. */
function exportFromCommandLine(args, argv, seams) {
  if (args.runner !== ANTIGRAVITY_RUNNER) return exportRunnerTranscript(args);
  sweepAntigravityHostHandoffs({ root: args.rootDir });
  const handed = consumeAntigravityHostHandoff({ root: args.rootDir, sessionId: args.sessionId, args: argv });
  if (handed.status === "invalid") return unavailable(ANTIGRAVITY_RUNNER, "antigravity-host-context-invalid");
  return exportRunnerTranscript({
    ...args,
    // The only seams: the two machine-plane lookups a test stubs. Nothing here can carry a host context.
    ...(typeof seams.homedirFn === "function" ? { homedirFn: seams.homedirFn } : {}),
    ...(isObject(seams.credentialScreen) ? { credentialScreen: seams.credentialScreen } : {}),
    ...(handed.status === "consumed" ? { antigravityArtifactHost: handed.host } : {}),
  });
}

export function main(argv = process.argv.slice(2), seams = {}) {
  const args = parseArgs(argv);
  const result = args === null ? unavailable("unknown", "invalid-invocation") : (() => {
    if (args.operation === "audit-current") return auditCurrentRunnerSession(args);
    if (args.operation === "audit") return auditRunnerTranscripts(args);
    if (args.operation === "list") return listRunnerTranscripts(args);
    if (args.operation === "read") return args.windowBytes === undefined ? readRunnerTranscriptBounded(args) : readRunnerTranscriptWindow(args);
    if (args.operation === "export") return exportFromCommandLine(args, argv, seams);
    return recoverRunnerTranscript(args);
  })();
  if (args?.operation === "read" && (args.windowBytes !== undefined || result.paged === true) && result.status === "available") {
    const { bytes, paged, ...window } = result;
    // C73 S7b (CX15): every page names the exact command that prints the next one (the explicit window route the guard already admits) and the line it starts at.
    // A word with a character outside the plain set (a space in a path, a quote) is single-quoted, so the command can be run as printed.
    const word = (value) => (/^[\w@%+=:,./-]+$/u.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`);
    const nextCommand = window.nextCursor === null ? null : ["node", fileURLToPath(import.meta.url), "read", "--root", args.rootDir, "--runner", args.runner, "--exclude-session", args.excludeSession,
      "--session-id", args.sessionId, "--window-bytes", String(window.nextCall.windowBytes), "--cursor", window.nextCursor].map(word).join(" ");
    const page = { ...window, text: bytes.toString("utf8"), nextCommand };
    // One record longer than the bound cannot be cut without losing its middle: it is printed whole and the page says so.
    const lineExceedsBound = window.lineCount === 1 && Buffer.byteLength(JSON.stringify(page)) > READ_PAGE_BOUND_BYTES;
    process.stdout.write(`${JSON.stringify(lineExceedsBound ? { ...page, lineExceedsBound } : page)}\n`);
  } else if (args?.operation === "read" && result.status === "available") process.stdout.write(result.bytes);
  else process.stdout.write(`${JSON.stringify(result)}\n`);
  return result;
}

if (isDirectInvocation(import.meta.url)) main();
