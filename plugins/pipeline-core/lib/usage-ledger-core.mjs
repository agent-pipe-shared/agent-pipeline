// SPDX-License-Identifier: SUL-1.0
// Guard module "usage-ledger-core" (layer 0), split out of usage-ledger.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { closeSync, fstatSync, lstatSync, openSync, readSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { USAGE_ATTRIBUTION_LIMITS } from "./runner-usage-v1.mjs";

// C75 AG: the one counting rule (calls by id, guard refusals and script stops apart, net time on one merged timeline). Its name and text are here so this kernel-closure module imports nothing new;
// the rule itself (`countingFacts`) is lib/usage-counting-rule.mjs, which imports this module, and its callers pass the facts in (buildTimeline) or read them from the digest (runUnitsOfDigest).
export const COUNTING_RULE = "c75-ag-v1";

export const COUNTING_IDLE_GAP_MS = 600000;

export const COUNTING_RULE_TEXT = `net time = active agent time on one merged timeline of the main and subagent transcripts; excluded: every wait on the human (a turn end, a question or an approval prompt up to the next human message, a blocking signature wait and its polling) and every gap over ${COUNTING_IDLE_GAP_MS / 60000} minutes`;

export const SESSION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Composite map-key separator: project dir names and Windows paths can never
// contain a colon (reserved char), and session UUIDs / model ids are
// alnum+dash — "::" cannot collide with any real value here.
export const KEY_SEP = "::";

export function usage(msg) {
  if (msg) console.error(msg);
  console.error(
    "Usage: node plugins/pipeline-core/scripts/usage-ledger.mjs <transcripts-root> [--session <uuid>] [--latest [projectDirName]] [--row [label]] [--prices <path>] | --metering <sanitized-bundle.json...> | --timeline <transcript-file> [--json] | --row [label] --antigravity-transcript <transcript-file> [--model <name>] | --row [label] --codex-rollout <transcript-file> | --run --root <project root> [--runner claude|codex|antigravity] [--since <ISO>] [--until <ISO>] [--session <id>...] [--json]",
  );
  console.error('Example (full table):  node plugins/pipeline-core/scripts/usage-ledger.mjs "$HOME/.claude/projects"');
  console.error(
    'Example (close row):   node plugins/pipeline-core/scripts/usage-ledger.mjs "$HOME/.claude/projects" --latest --row "S1/B2"',
  );
  process.exit(1);
}

export function readMeteringBundle(file) {
  let descriptor;
  try {
    if (!lstatSync(file).isFile()) throw new Error("not-regular-file");
    descriptor = openSync(file, "r");
    const before = fstatSync(descriptor);
    if (!before.isFile() || before.size > USAGE_ATTRIBUTION_LIMITS.maxBundleBytes) throw new Error("oversized-or-nonregular");
    const bytes = Buffer.alloc(before.size);
    if (readSync(descriptor, bytes, 0, bytes.length, 0) !== bytes.length) throw new Error("short-read");
    const after = fstatSync(descriptor);
    if (after.size !== before.size) throw new Error("file-changed-during-read");
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
}

// --- Timeline mode (`--timeline <file> [--json]`): one session's run timeline, read from ONE transcript file. ---
// Formats are detected from the file content: Claude project JSONL, Codex rollout JSONL, the Antigravity brain transcript
// (USER_INPUT / PLANNER_RESPONSE / GENERIC steps) and the older Antigravity form (`turn.started` / `turn.completed` records). Output is path-free and never carries a human message's text or a tool
// result's text; only lengths, times, token counts and refusal codes. A field the format does not carry prints as `n/a`.
const TIMELINE_SCHEMA = "pipeline.usage-timeline.v1";

export const TIMELINE_MAX_BYTES = 512 * 1024 * 1024;

// A Pipeline/Guard refusal code: known prefixes joined by hyphens, guarded against matching after an internal hyphen (so consumer codes like CM1-W-2026 never match).
export const REFUSAL_CODE_RE = /(?<![A-Z0-9-])(?:GUARD|GIT|GG|GS|TP|PB|HGO|PO|ONESHOT|CDR|FPR|SCF|BEP|TRIAGE|CRITICAL|CODEX|AGY|MANDATORY|DISPATCH|PLAN|CLOSE|VERIFY|SBOM|AB|PBE|CCA|CSM|NGHS|NGHF|NGHR|DBG|PREP|CVCT|FCA|PCI|OSV|CDP|CCI|CDI|CRL|CGB|RH|RE|PS|CAC|SEC|CAPTURE|PCR|E[0-9]+|W[0-9]+|AC)(?:-[A-Z0-9]+)+\b/;

export const isTimelineObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

const timelineMs = (timestamp) => {
  const ms = typeof timestamp === "string" ? Date.parse(timestamp) : NaN;
  return Number.isFinite(ms) ? ms : null;
};

const timelineNumber = (value) => (Number.isFinite(value) ? value : null);

const timelineChars = (text) => [...text].length;

const SAFE_ID = /^[A-Za-z0-9._-]{1,128}$/u, SAFE_OID = /^[a-f0-9]{40,64}$/u;
function recordCorrelation(r) {
  if (!isTimelineObject(r)) return {};
  const runId = r.runId ?? r.sessionId ?? r.payload?.session_id, dispatchId = r.dispatchId ?? r.metadata?.dispatchId ?? r.message?.dispatchId, cc = r.candidateCommit ?? r.metadata?.candidateCommit ?? r.message?.candidateCommit;
  return { ...(typeof runId === "string" && SAFE_ID.test(runId) ? { runId } : {}), ...(typeof dispatchId === "string" && SAFE_ID.test(dispatchId) ? { dispatchId } : {}), ...(typeof cc === "string" && SAFE_OID.test(cc) ? { candidateCommit: cc } : {}) };
}

// "main" for a top-level session file, "subagent:<basename>" for anything under a `subagents/` directory — the same
// derivation `actorOf` uses for the table/row modes. Both separators are split, so a Windows path works anywhere.
export function actorFromSegments(segments) {
  if (!segments.includes("subagents")) return "main";
  return `subagent:${segments[segments.length - 1].replace(/\.jsonl$/u, "")}`;
}

function timelineResultText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return isTimelineObject(content) && typeof content.content === "string" ? content.content : "";
  return content.map((block) => (typeof block === "string" ? block : isTimelineObject(block) && typeof block.text === "string" ? block.text : "")).join("\n");
}

// The guard's own denial ("BLOCKED (<hook>): <CODE>", the same on every runner) and a script's typed refusal
// ({"status": "refused" | "blocked", ..., "code": "<CODE>"}) name the code exactly. Only without either form does a Claude
// error result fall back to its first code; a Codex output without either form is not counted, because its text also carries
// success and warning codes (measured on a real rollout: GHCR-COMMITTED, DBG-BUDGET-UNENFORCED were counted as refusals).
export const HOOK_DENIAL_RE = /BLOCKED \([^)\n]*\):\s*([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+)\b/;

const HARDENING_BOOTSTRAP_RE = /BLOCKED \(Hardening Layer\):\s*Mandatory Session Bootstrap\b/u;
const HOOK_HEADER_BODY_RE = /BLOCKED \(([^)\n]*)\):([\s\S]{0,1200})/u;
const HOOK_RULE_CODE_RE = /\b(?:Rule ID|Codes?):\s*([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+)\b/u;
const HOOK_SPECIFIC_SCOPED_CODE_RE = /\b((?:GIT-\d{2}|GG|GS|TP|GUARD)-[A-Z0-9]+(?:-[A-Z0-9]+)*)\b/u;
const HOOK_SCOPED_CODE_RE = /\b((?:GIT-\d{2}(?:-[A-Z0-9]+)*|GG-\d+(?:-[A-Z0-9]+)*|(?:GS|TP|GUARD)-[A-Z0-9]+(?:-[A-Z0-9]+)*))\b/u;

export function hookDenialCode(text) {
  if (typeof text !== "string" || text === "") return null;
  if (HARDENING_BOOTSTRAP_RE.test(text)) return "MANDATORY-SESSION-BOOTSTRAP";
  const immediate = HOOK_DENIAL_RE.exec(text);
  if (immediate) return immediate[1];
  const header = HOOK_HEADER_BODY_RE.exec(text);
  if (!header) return null;
  const rule = HOOK_RULE_CODE_RE.exec(header[2])
    ?? HOOK_SPECIFIC_SCOPED_CODE_RE.exec(header[2])
    ?? HOOK_SCOPED_CODE_RE.exec(header[2])
    ?? HOOK_SCOPED_CODE_RE.exec(header[1]);
  if (rule) return rule[1];
  const hook = /\b(guard-[a-z0-9-]+)\b/iu.exec(header[1]);
  return hook ? hook[1].toUpperCase() : null;
}

export const TYPED_REFUSAL_RE = /\\?"status\\?"\s*:\s*\\?"(?:refused|blocked)\\?"[\s\S]{0,400}?\\?"code\\?"\s*:\s*\\?"([A-Z][A-Z0-9]*(?:-[A-Z][A-Z0-9]*)+)\\?"/;

function timelineRefusal(text, requireMarker) {
  const exact = hookDenialCode(text) ?? TYPED_REFUSAL_RE.exec(text)?.[1] ?? null;
  if (exact !== null) return exact;
  if (requireMarker) return null;
  const match = REFUSAL_CODE_RE.exec(text);
  return match ? match[0] : null;
}

// C31-B9 (M0): the size of a tool result is the UTF-8 byte length of its TEXT as the transcript decodes it (not tokens, not the JSONL
// record; a non-text block such as an image counts 0). A text-block list is summed block by block, so no separator byte is invented.
const timelineBytes = (text) => Buffer.byteLength(text, "utf8");

function timelineResultBytes(content) {
  if (typeof content === "string") return timelineBytes(content);
  if (!Array.isArray(content)) return timelineBytes(timelineResultText(content));
  return content.reduce((sum, block) => sum + (typeof block === "string" ? timelineBytes(block) : isTimelineObject(block) && typeof block.text === "string" ? timelineBytes(block.text) : 0), 0);
}

// A result is grouped by the repository script its call ran (`node <...>/scripts/<name>.mjs`, either path separator, optional quotes
// and node flags), else by the tool name. Only a name from the closed character class is ever printed; anything else prints `other`.
const TOOL_NAME_RE = /^[A-Za-z0-9._:-]{1,80}$/u;

const SCRIPT_RUN_RE = /\bnode\s+(?:-{1,2}[A-Za-z][\w-]*(?:=\S+)?\s+)*["']?(?:[^\s"']*[\\/])?scripts[\\/]([A-Za-z0-9._-]+)\.mjs\b/u;

function timelineToolGroup(name, command) {
  const script = typeof command === "string" ? SCRIPT_RUN_RE.exec(command) : null;
  if (script) return `script:${script[1]}`;
  return `tool:${typeof name === "string" && TOOL_NAME_RE.test(name) ? name : "other"}`;
}

const flattenCommand = (value) => (typeof value === "string" ? value : Array.isArray(value) ? value.filter((part) => typeof part === "string").join(" ") : null);

// The command text of a Codex call: `function_call` carries JSON `arguments` (`cmd` or `command`, a string or an argv list),
// `local_shell_call` an `action.command` argv, a `custom_tool_call` its raw `input` (an `apply_patch` input is a patch, never a command).
export function codexCallCommand(payload) {
  if (payload.type === "local_shell_call") return flattenCommand(payload.action?.command);
  if (payload.type === "custom_tool_call") return payload.name === "apply_patch" || typeof payload.input !== "string" ? null : payload.input;
  if (typeof payload.arguments !== "string") return null;
  try {
    const parsed = JSON.parse(payload.arguments);
    return isTimelineObject(parsed) ? flattenCommand(parsed.cmd ?? parsed.command) : null;
  } catch {
    return null;
  }
}

const CODEX_CALL_TYPES = ["function_call", "custom_tool_call", "local_shell_call"];

function summarizeToolResults(events) {
  const groups = new Map();
  const codes = new Map();
  let count = 0;
  let bytes = 0;
  const add = (map, name, size) => {
    const entry = map.get(name) ?? { count: 0, bytes: 0, largest: 0 };
    entry.count++;
    entry.bytes += size;
    entry.largest = Math.max(entry.largest, size);
    map.set(name, entry);
  };
  for (const event of events) {
    if (event.kind === "tool-result") { add(groups, event.group, event.bytes); count++; bytes += event.bytes; }
    else if (event.kind === "refusal" && Number.isSafeInteger(event.bytes)) add(codes, event.code, event.bytes);
  }
  const rows = (map) => [...map].map(([name, entry]) => ({ name, ...entry })).sort((a, b) => b.bytes - a.bytes || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { count, bytes, groups: rows(groups), refusalCodes: rows(codes) };
}

export function detectTimelineFormat(records) {
  for (const record of records.slice(0, 200)) {
    if (!isTimelineObject(record)) continue;
    if (["session_meta", "response_item", "event_msg", "turn_context"].includes(record.type)) return "codex";
    if (record.type === "turn.started" || record.type === "turn.completed") return "antigravity";
    // Candidate 29 (AGY run 3, R3): the brain transcript (.system_generated/logs/transcript.jsonl) records numbered steps.
    if (["USER_INPUT", "PLANNER_RESPONSE", "GENERIC"].includes(record.type) && Number.isInteger(record.step_index) && typeof record.created_at === "string") return "antigravity-steps";
    if ((record.type === "user" || record.type === "assistant") && isTimelineObject(record.message)) return "claude";
  }
  return null;
}

// C29 (Codex run 3, C9): a proof-wait.mjs result in a tool output carries the time it waited on a human signature, labelled po-wait.
// That time sits inside an agent turn, so without this it would count as active run time. Only the closed schema line counts.
export function timelineProofWaitMs(text, depth = 0) {
  if (typeof text !== "string" || depth > 2 || !text.includes("pipeline.signed-proof-wait.v1")) return null;
  for (const line of text.split(/\r?\n/u)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    let value; try { value = JSON.parse(trimmed); } catch { continue; }
    if (isTimelineObject(value) && value.schema === "pipeline.signed-proof-wait.v1" && value.waitClass === "po-wait" && Number.isSafeInteger(value.waitedSeconds) && value.waitedSeconds >= 0) return value.waitedSeconds * 1000;
    const inner = isTimelineObject(value) ? (typeof value.output === "string" ? value.output : isTimelineObject(value.value) && typeof value.value.output === "string" ? value.value.output : null) : null;
    if (inner !== null) { const nested = timelineProofWaitMs(inner, depth + 1); if (nested !== null) return nested; }
  }
  return null;
}

// Normalised events: {kind:"human", ms, chars} | {kind:"response", ms, listed, model, usage} | {kind:"refusal", code, bytes} | {kind:"po-wait", ms} (ms = the duration waited)
// | {kind:"tool-result", group, bytes} (every tool result, with the group of the call that made it; a refusal is one of them).
// `listed` = the response is printed in the per-response usage list; a time-only response just ends a turn.
// C66 WP-1 (S9): a wait on a human signature is the interval of the proof-wait call, not its payload (a background start never returns
// the payload as its paired result). Events: {kind:"sig-window", from, to}; {kind:"child-start"|"child-return", id} for a dispatch or
// background task of a turn (Claude only: the other formats record no child start and return, so they never produce these events).
const PROOF_WAIT_RE = /\bproof-wait\.mjs\b/u;
const QUESTION_TOOL_RE = /^(?:AskUserQuestion|ask_question)$/u;
const SIGNATURE_POLL_GAP_MS = 120000; // two proof-wait windows closer than this are one wait (a polled wait is first call to last result)
const timelineNoticeText = (content) => (typeof content === "string" ? content : Array.isArray(content) ? content.map((block) => (isTimelineObject(block) && typeof block.text === "string" ? block.text : "")).join("\n") : "");

function claudeTimelineEvents(records) {
  const events = [];
  const byId = new Map();
  const calls = new Map(); // tool_use id -> group; every raw assistant record is scanned (a streamed message repeats its blocks)
  const info = new Map(); // tool_use id -> {ms, waitCall, background, child}; the first record that names the id wins
  const openBackground = new Map(); // background proof-wait id -> start ms, until its completion notice or the next proof-wait call
  for (const record of records) {
    if (!isTimelineObject(record) || !isTimelineObject(record.message)) continue;
    const ms = timelineMs(record.timestamp);
    const message = record.message;
    if (record.type === "assistant" && Array.isArray(message.content)) {
      for (const block of message.content) {
        if (!isTimelineObject(block) || block.type !== "tool_use" || typeof block.id !== "string") continue;
        const command = isTimelineObject(block.input) ? block.input.command : null;
        calls.set(block.id, timelineToolGroup(block.name, command));
        if (info.has(block.id)) continue;
        const waitCall = typeof command === "string" && PROOF_WAIT_RE.test(command);
        const background = isTimelineObject(block.input) && block.input.run_in_background === true;
        const child = !waitCall && ((block.name === "Task" || block.name === "Agent") || (block.name === "Bash" && background));
        info.set(block.id, { ms, waitCall, background, child, question: QUESTION_TOOL_RE.test(String(block.name ?? "")) });
        if (waitCall && ms !== null) {
          for (const [id, from] of openBackground) { events.push({ kind: "sig-window", from, to: ms }); openBackground.delete(id); }
          if (background) openBackground.set(block.id, ms);
        }
        if (child && ms !== null) events.push({ kind: "child-start", id: block.id });
      }
    }
    // A background task's completion notice is a system user row, not a human turn: it closes the window or the child of the id it names.
    if (record.type === "user" && message.role === "user") {
      const notice = timelineNoticeText(message.content);
      if (notice.includes("<task-notification")) {
        for (const [id, entry] of info) {
          if (!notice.includes(id)) continue;
          if (openBackground.has(id) && ms !== null) { events.push({ kind: "sig-window", from: openBackground.get(id), to: ms }); openBackground.delete(id); }
          else if (entry.child) events.push({ kind: "child-return", id });
        }
      }
    }
    // A tool result counts wherever it sits (a subagent file marks its records as sidechain); the human-turn rules below do not apply to it.
    if (record.type === "user" && message.role === "user" && Array.isArray(message.content)) {
      for (const block of message.content) {
        if (!isTimelineObject(block) || block.type !== "tool_result") continue;
        events.push({ kind: "tool-result", group: calls.get(block.tool_use_id) ?? "tool:unknown", bytes: timelineResultBytes(block.content) });
        const entry = info.get(block.tool_use_id);
        if (entry?.child && !entry.background) events.push({ kind: "child-return", id: block.tool_use_id });
        // C68 D6 (R9): a proof-wait the guard refused (an error result, or the guard's own denial text) waited on nobody: it opens no window, and a later proof-wait call
        // no longer closes a window that started at the refused call (Claude overcounted 5551 s against about 25 minutes).
        // Only the guard's own denial or a typed refusal counts: a wait that ran out its time exits non-zero too (an error result), and a human was waited on then.
        // C71 D (W11): the interval of an AskUserQuestion call to its result is human wait (an open question can stay open overnight).
        if (entry?.question && entry.ms !== null && ms !== null && ms >= entry.ms) events.push({ kind: "question-window", from: entry.ms, to: ms });
        const refused = entry?.waitCall && timelineRefusal(timelineResultText(block.content), true) !== null;
        if (refused) openBackground.delete(block.tool_use_id);
        else if (entry?.waitCall && !entry.background && entry.ms !== null && ms !== null && ms >= entry.ms) events.push({ kind: "sig-window", from: entry.ms, to: ms, call: block.tool_use_id });
      }
    }
    if (record.type === "assistant") {
      if (message.model === "<synthetic>") continue;
      const usage = isTimelineObject(message.usage)
        ? { input: timelineNumber(message.usage.input_tokens), output: timelineNumber(message.usage.output_tokens), cacheWrite: timelineNumber(message.usage.cache_creation_input_tokens), cacheRead: timelineNumber(message.usage.cache_read_input_tokens) }
        : null;
      const response = { kind: "response", ms, listed: true, model: typeof message.model === "string" ? message.model : null, usage, ...recordCorrelation(record) };
      const id = typeof message.id === "string" && message.id ? message.id : null;
      const prior = id ? byId.get(id) : null;
      if (prior) Object.assign(prior, response); // the same message streamed again: one response, last record wins
      else {
        if (id) byId.set(id, response);
        events.push(response);
      }
    } else if (record.type === "user" && record.isSidechain !== true && record.isMeta !== true && message.role === "user"
      // A compact summary, a task notification or another system-sourced prompt is a user row but no human turn (measured on a real run).
      && record.isCompactSummary !== true && record.promptSource !== "system"
      && (!isTimelineObject(record.origin) || record.origin.kind === undefined || record.origin.kind === "human")) {
      const content = message.content;
      if (typeof content === "string") {
        if (content.trim() !== "") events.push({ kind: "human", ms, chars: timelineChars(content) });
      } else if (Array.isArray(content) && content.length > 0) {
        const results = content.filter((block) => isTimelineObject(block) && block.type === "tool_result");
        if (results.length === 0) {
          const chars = content.reduce((sum, block) => sum + (isTimelineObject(block) && block.type === "text" && typeof block.text === "string" ? timelineChars(block.text) : 0), 0);
          events.push({ kind: "human", ms, chars });
        }
        for (const block of results) {
          const waitedMs = timelineProofWaitMs(timelineResultText(block.content));
          const entry = info.get(block.tool_use_id);
          const windowed = entry?.waitCall === true && !entry.background && entry.ms !== null && ms !== null && ms >= entry.ms;
          if (waitedMs !== null && !windowed) events.push({ kind: "po-wait", ms: waitedMs }); // the interval wins; the payload is only the fallback
          if (block.is_error !== true) continue;
          const code = timelineRefusal(timelineResultText(block.content), false);
          if (code) events.push({ kind: "refusal", code, bytes: timelineResultBytes(block.content) });
        }
      }
    }
  }
  return events;
}

// A Codex rollout of 2026-11 records the human's input as a `response_item` user message whose content carries the provenance
// `user` (harness and tool inserts carry another provenance) and has no `user_message` event; an older rollout has the event.
// The provenance form wins when the file has it, so one input is never counted twice.
function codexHumanChars(payload) {
  if (payload.type !== "message" || payload.role !== "user" || !Array.isArray(payload.content)) return null;
  const meta = payload.internal_chat_message_metadata_passthrough?.content_item_metadata;
  if (!Array.isArray(meta) || !meta.some((entry) => entry?.provenance?.type === "user")) return null;
  return payload.content.reduce((sum, block) => sum + (isTimelineObject(block) && typeof block.text === "string" ? timelineChars(block.text) : 0), 0);
}

function codexTimelineEvents(records) {
  const events = [];
  const calls = new Map(); // call_id -> group of the call that the output answers
  const waitCalls = new Map(); // call_id of a proof-wait call -> its start ms
  const questionCalls = new Map(); // call_id of a question tool -> its start ms
  const pollSessions = new Map(); // call_id of a write_stdin poll -> the session id it polls (C72 W2-CL, C51)
  const openSessions = new Map(); // session id of a background proof-wait -> start ms, until a poll reports it ended
  let previousCumulativeTotal = null;
  const provenanceForm = records.some((record) => isTimelineObject(record) && record.type === "response_item" && isTimelineObject(record.payload) && codexHumanChars(record.payload) !== null);
  for (const record of records) {
    if (!isTimelineObject(record) || !isTimelineObject(record.payload)) continue;
    const payload = record.payload;
    const ms = timelineMs(record.timestamp ?? payload.timestamp);
    if (record.type === "response_item" && provenanceForm) {
      const chars = codexHumanChars(payload);
      if (chars !== null) { events.push({ kind: "human", ms, chars }); continue; }
    }
    if (record.type === "event_msg") {
      if (payload.type === "user_message" && !provenanceForm) events.push({ kind: "human", ms, chars: typeof payload.message === "string" ? timelineChars(payload.message) : null });
      else if (payload.type === "task_complete") events.push({ kind: "response", ms, listed: false, model: null, usage: null });
      else if (payload.type === "token_count" && isTimelineObject(payload.info) && isTimelineObject(payload.info.last_token_usage)) {
        // C32 (Codex greenfield report): a rollout can repeat one token_count event (same cumulative total, same last response) for the one
        // response it records; a genuine next response always grows the cumulative total, so an unchanged total is a repeat and counts once.
        const total = isTimelineObject(payload.info.total_token_usage) ? JSON.stringify(payload.info.total_token_usage) : null;
        if (total !== null && total === previousCumulativeTotal) continue;
        if (total !== null) previousCumulativeTotal = total;
        const last = payload.info.last_token_usage;
        events.push({ kind: "response", ms, listed: true, model: null, usage: { input: timelineNumber(last.input_tokens), output: timelineNumber(last.output_tokens), cacheWrite: null, cacheRead: timelineNumber(last.cached_input_tokens) }, ...recordCorrelation(record) });
      }
    } else if (record.type === "response_item") {
      if (payload.type === "message" && payload.role === "assistant") events.push({ kind: "response", ms, listed: false, model: null, usage: null });
      else if (CODEX_CALL_TYPES.includes(payload.type)) {
        if (typeof payload.call_id === "string") {
          const command = codexCallCommand(payload);
          calls.set(payload.call_id, timelineToolGroup(payload.name ?? (payload.type === "local_shell_call" ? "shell" : undefined), command));
          if (typeof command === "string" && PROOF_WAIT_RE.test(command) && ms !== null && !waitCalls.has(payload.call_id)) waitCalls.set(payload.call_id, ms);
          if ((QUESTION_TOOL_RE.test(String(payload.name ?? "")) || payload.name === "request_user_input") && ms !== null && !questionCalls.has(payload.call_id)) questionCalls.set(payload.call_id, ms);
          if (payload.name === "write_stdin" && typeof payload.arguments === "string") { try { const id = JSON.parse(payload.arguments)?.session_id; if (id !== undefined && id !== null) pollSessions.set(payload.call_id, String(id)); } catch { /* not a poll */ } }
        }
      } else if (payload.type === "function_call_output" || payload.type === "custom_tool_call_output") {
        const outputText = timelineResultText(payload.output);
        const waitedMs = timelineProofWaitMs(outputText);
        const qFrom = questionCalls.get(payload.call_id);
        if (qFrom !== undefined && ms !== null && ms >= qFrom) events.push({ kind: "question-window", from: qFrom, to: ms });
        const from = waitCalls.get(payload.call_id);
        const windowed = from !== undefined && ms !== null && ms >= from;
        // C72 W2-CL (C51): a proof-wait started in the background answers "Process running with session ID <n>"; the wait ends at the later write_stdin poll of that session that no longer says it runs.
        const running = /Process running with session ID (\d+)/u.exec(outputText)?.[1];
        const polled = pollSessions.get(payload.call_id);
        if (windowed && running !== undefined) openSessions.set(running, from);
        else if (polled !== undefined && openSessions.has(polled)) {
          if (running === undefined) { if (ms !== null && ms >= openSessions.get(polled)) events.push({ kind: "sig-window", from: openSessions.get(polled), to: ms }); openSessions.delete(polled); }
        } else if (windowed) events.push({ kind: "sig-window", from, to: ms });
        else if (waitedMs !== null) events.push({ kind: "po-wait", ms: waitedMs });
        const bytes = timelineResultBytes(payload.output);
        events.push({ kind: "tool-result", group: calls.get(payload.call_id) ?? "tool:unknown", bytes });
        const code = timelineRefusal(timelineResultText(payload.output), true);
        if (code) events.push({ kind: "refusal", code, bytes });
      }
    }
  }
  return events;
}

// The Antigravity transcript records no human message and no tool result, so turns, waits and refusals stay `n/a`.
function antigravityTimelineEvents(records) {
  const events = [];
  for (const record of records) {
    if (!isTimelineObject(record) || record.type !== "turn.completed") continue;
    const usage = isTimelineObject(record.usage)
      ? { input: timelineNumber(record.usage.input_tokens), output: timelineNumber(record.usage.output_tokens), cacheWrite: null, cacheRead: timelineNumber(record.usage.cached_tokens) }
      : null;
    events.push({ kind: "response", ms: timelineMs(record.timestamp), listed: true, model: null, usage, ...recordCorrelation(record) });
  }
  return events;
}

// Candidate 29 (AGY run 3, R3), measured on a real run: the brain transcript records the human's input as USER_INPUT (source
// USER_EXPLICIT), each model step as PLANNER_RESPONSE with input_tokens, cache_read_tokens and output_tokens, and each tool result
// as GENERIC (`content`, and `error` when it failed). Every record carries `created_at`. One refusal code per tool result at most.
export function antigravityStepTimelineEvents(records) {
  const events = [];
  // C68 D6 (R9/A8): a proof-wait is the interval from its call (the PLANNER_RESPONSE that made it) to its result, or, for a background start, to the
  // `Task id "<id>" finished` system message that names the task id the start returned (the same pairing scripts/runner-phase-timing.mjs reads). The tool
  // calls of one step are answered by the following results in order. A refused wait opens no window.
  let pending = [];
  const openBackground = new Map(); // task id -> start ms, until its finished message
  for (const record of records) {
    if (!isTimelineObject(record)) continue;
    const ms = timelineMs(record.created_at);
    if (record.type === "USER_INPUT" && record.source === "USER_EXPLICIT") {
      events.push({ kind: "human", ms, chars: typeof record.content === "string" ? timelineChars(record.content) : null });
    } else if (record.type === "SYSTEM_MESSAGE") {
      const finished = typeof record.content === "string" ? /Task id \\?"([^"\\]+)\\?" finished/u.exec(record.content)?.[1] : undefined;
      if (finished !== undefined && openBackground.has(finished)) {
        if (ms !== null && ms >= openBackground.get(finished)) events.push({ kind: "sig-window", from: openBackground.get(finished), to: ms });
        openBackground.delete(finished);
      }
    } else if (record.type === "PLANNER_RESPONSE") {
      const usage = { input: timelineNumber(record.input_tokens), output: timelineNumber(record.output_tokens), cacheWrite: null, cacheRead: timelineNumber(record.cache_read_tokens) };
      events.push({ kind: "response", ms, listed: true, model: typeof record.model === "string" && record.model !== "" ? record.model : null, usage, ...recordCorrelation(record) });
      pending = (Array.isArray(record.tool_calls) ? record.tool_calls : []).map((call) => ({
        ms,
        waitCall: isTimelineObject(call) && isTimelineObject(call.args) && [call.args.CommandLine, call.args.command].some((command) => typeof command === "string" && PROOF_WAIT_RE.test(command)),
        question: isTimelineObject(call) && QUESTION_TOOL_RE.test(String(call.name ?? "")),
      }));
    } else if (record.type === "GENERIC") {
      const call = pending.shift();
      const text = [record.error, record.content].filter((value) => typeof value === "string").join("\n");
      if (call?.question && call.ms !== null && ms !== null && ms >= call.ms) events.push({ kind: "question-window", from: call.ms, to: ms });
      let windowed = false;
      if (call?.waitCall && call.ms !== null) {
        const refused = timelineRefusal(text, true) !== null; // the guard's denial or a typed refusal; an ERROR status alone is also a timed-out wait
        const taskId = /background task with task id: (\S+)/u.exec(text)?.[1];
        if (!refused && taskId !== undefined) openBackground.set(taskId, call.ms);
        else if (!refused && ms !== null && ms >= call.ms) { events.push({ kind: "sig-window", from: call.ms, to: ms }); windowed = true; }
      }
      const waitedMs = text === "" ? null : timelineProofWaitMs(text);
      if (waitedMs !== null && !windowed) events.push({ kind: "po-wait", ms: waitedMs }); // the payload is only the fallback for a result whose call is not paired
      const code = text === "" ? null : timelineRefusal(text, true);
      // The transcript does not say which tool a GENERIC step answers (not measured), so its result cannot be grouped by script.
      const bytes = [record.error, record.content].reduce((sum, value) => sum + (typeof value === "string" ? timelineBytes(value) : 0), 0);
      if (typeof record.error === "string" || typeof record.content === "string") events.push({ kind: "tool-result", group: "tool:not-recorded", bytes });
      if (code) events.push({ kind: "refusal", code, bytes });
    }
  }
  return events;
}

// C75-C (R-2, AC-264): the OBSERVED model of an Antigravity brain transcript = the distinct `model` names its PLANNER_RESPONSE steps record (the field
// the step reader above already carries), sorted; [] when no step names a well-formed one. A name is compared by family: tier/effort suffix dropped, case folded.
const OBSERVED_MODEL_RE = /^[A-Za-z0-9._-]{1,80}$/u;
const MODEL_FAMILY_SUFFIX_RE = /(?:-tiered)?-(?:minimal|low|medium|high|xhigh|max)$/u;
export function observedModelsOfStepRecords(records) {
  const names = new Set();
  for (const event of antigravityStepTimelineEvents(records)) if (event.kind === "response" && typeof event.model === "string" && OBSERVED_MODEL_RE.test(event.model)) names.add(event.model);
  return [...names].sort();
}
export function modelFamilyKey(name) {
  let key = String(name).toLowerCase();
  while (MODEL_FAMILY_SUFFIX_RE.test(key)) key = key.replace(MODEL_FAMILY_SUFFIX_RE, "");
  return key;
}
// Declared ({model, source} or null) against observed (a list): a drift is any observed family other than the declared one. A warning text, never a refusal; null when nothing drifts.
export function modelDriftWarning(declared, observed) {
  if (declared === null || observed.length === 0) return null;
  const family = modelFamilyKey(declared.model);
  if (observed.every((name) => modelFamilyKey(name) === family)) return null;
  return `Warning MODEL-DRIFT: declared ${declared.model} (model source: ${declared.source}), observed ${observed.join(", ")} in the transcript; ${observed.length === 1 ? "the observed model is the one priced" : "no model is priced"}; a warning, never a block.`;
}

// C66 TG (T12): a very large rollout is read up to this many non-empty lines; the rest is counted, never parsed.
export const TIMELINE_MAX_LINES = 100000;

// C66 TG (T12): a Codex child rollout (its session_meta names a parent: `forked_from_id`, or a `source.subagent`) starts with the parent's
// lines. Everything before the child's OWN task_started (the first one stamped at or after the child's session start) is inherited and
// dropped; the child's session_meta stays. Without a recognisable child marker or an own task_started nothing is dropped (not guessed).
export function skipInheritedCodexRecords(records) {
  const metaIndex = records.findIndex((record) => isTimelineObject(record) && record.type === "session_meta" && isTimelineObject(record.payload)
    && (typeof record.payload.forked_from_id === "string" || (isTimelineObject(record.payload.source) && record.payload.source.subagent !== undefined)));
  if (metaIndex < 0) return { records, skipped: 0 };
  const meta = records[metaIndex];
  const startMs = timelineMs(meta.payload.timestamp ?? meta.timestamp);
  if (startMs === null) return { records, skipped: 0 };
  const ownIndex = records.findIndex((record, index) => index > metaIndex && isTimelineObject(record) && record.type === "event_msg" && isTimelineObject(record.payload)
    && record.payload.type === "task_started" && (timelineMs(record.timestamp ?? record.payload.timestamp) ?? -1) >= startMs);
  if (ownIndex < 0) return { records, skipped: 0 };
  return { records: [meta, ...records.slice(ownIndex)], skipped: ownIndex - 1 };
}

// C66 TG2 (T1/T18): role buckets and phases. A subagent is classified ONLY by an agent type its own record names (a Claude meta file, a Codex
// session_meta role field); anything else is `unclassified`, counted and named, never guessed from a file name or a prompt.
// product = the goldfish-* agent types; review = the names below; admin = the main session's own turns. The `pipeline-core:` prefix is optional.
export const REVIEW_AGENT_TYPES = ["critic", "critic-high-risk", "readiness-reviewer", "plan-verifier", "consult-advisor", "browser-verifier"];

export function bucketOfAgentType(value) {
  if (typeof value !== "string") return null;
  const name = value.replace(/^pipeline-core:/u, "");
  if (/^goldfish-[a-z0-9-]+$/u.test(name) || name === "worker") return "product";
  return REVIEW_AGENT_TYPES.includes(name) || name === "explorer" ? "review" : null;
}

// The phase markers: Bash commands of the pipeline's own phase scripts in the MAIN transcript. First matching entry wins; one list, printed in the output.
export const PHASE_MARKERS = [
  { phase: "plan-approval", re: /\b(?:submit-plan|approve-design|design-approval)\b/u },
  { phase: "dispatch-briefing", re: /\b(?:goldfish-task-briefing|briefing-generator|build-briefing|dispatch-briefing)\b/u },
  { phase: "critic-dispatch", re: /\bcritic-dispatch-(?:preflight|prepare)\b/u },
  { phase: "verify", re: /[\\/]verify\.mjs\b/u },
  { phase: "close", re: /\b(?:finish-feature|close-feature)\b/u },
  { phase: "push-gate", re: /\b(?:approve-push|push-gate)\b/u },
];

// [{ms, phase}] from the Bash tool calls of a Claude main transcript (a call without a timestamp cannot be placed and is dropped).
export function claudePhaseMarkers(records) {
  const markers = [];
  for (const record of records) {
    if (!isTimelineObject(record) || record.type !== "assistant" || !isTimelineObject(record.message) || !Array.isArray(record.message.content)) continue;
    const ms = timelineMs(record.timestamp);
    if (ms === null) continue;
    for (const block of record.message.content) {
      const command = isTimelineObject(block) && block.type === "tool_use" && block.name === "Bash" && isTimelineObject(block.input) ? block.input.command : null;
      const found = typeof command === "string" ? PHASE_MARKERS.find((marker) => marker.re.test(command)) : undefined;
      if (found) markers.push({ ms, phase: found.phase });
    }
  }
  return markers.sort((a, b) => a.ms - b.ms);
}

// The role a Codex child rollout records about itself (session_meta); `child` is false for a top-level rollout.
export function codexRolloutRole(records) {
  const meta = records.find((record) => isTimelineObject(record) && record.type === "session_meta" && isTimelineObject(record.payload));
  if (!meta) return { child: false, role: null };
  const payload = meta.payload;
  const sub = isTimelineObject(payload.source) ? payload.source.subagent : undefined;
  const isGuardian = (isTimelineObject(sub) && sub.other === "guardian") || sub === "guardian" || payload.thread_source === "guardian_review" || payload.source === "guardian";
  if (isGuardian) return { child: true, role: "host-guardian" };
  const child = typeof payload.forked_from_id === "string" || sub !== undefined;
  const found = [payload.agent_role, isTimelineObject(sub) ? sub.agent_role : undefined, isTimelineObject(sub) && isTimelineObject(sub.thread_spawn) ? sub.thread_spawn.agent_role : undefined]
    .find((value) => typeof value === "string" && TOOL_NAME_RE.test(value));
  return { child, role: found ?? null };
}

const BUCKET_ORDER = ["admin", "product", "review", "unclassified"];

// sources: [{name, bucket (null = unclassified), source, agentType, responses}] (responses as in a timeline); markers: from claudePhaseMarkers or null.
// A response belongs to the phase of the LAST marker strictly before it (a turn that issues the marker is before it).
export function buildRoleSummary(sources, markers) {
  const sum = (list) => ({ inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0, responses: 0, ...list });
  const addTo = (entry, usage) => {
    entry.inputTokens += usage.inputTokens ?? 0; entry.cacheReadTokens += usage.cacheReadTokens ?? 0;
    entry.cacheWriteTokens += usage.cacheWriteTokens ?? 0; entry.outputTokens += usage.outputTokens ?? 0; entry.responses++;
  };
  const buckets = new Map();
  const phaseRows = new Map();
  for (const entry of sources) {
    const bucket = entry.bucket ?? "unclassified";
    const source = entry.bucket === null ? "unclassified" : entry.source;
    const row = buckets.get(`${bucket}|${source}`) ?? sum({ bucket, source, sources: 0 });
    row.sources++;
    buckets.set(`${bucket}|${source}`, row);
    for (const response of entry.responses) {
      if (!response.usage) continue;
      addTo(row, response.usage);
      if (markers === null) continue;
      const ms = timelineMs(response.at);
      const before = ms === null ? undefined : markers.filter((marker) => marker.ms < ms).at(-1);
      const phase = ms === null ? "no-timestamp" : before ? before.phase : "before-first-marker";
      const prow = phaseRows.get(phase) ?? sum({ phase });
      phaseRows.set(phase, prow);
      addTo(prow, response.usage);
    }
  }
  return {
    roleBuckets: {
      buckets: [...buckets.values()].sort((a, b) => BUCKET_ORDER.indexOf(a.bucket) - BUCKET_ORDER.indexOf(b.bucket)),
      unclassified: sources.filter((entry) => entry.bucket === null).map((entry) => ({ name: entry.name, agentType: typeof entry.agentType === "string" && TOOL_NAME_RE.test(entry.agentType) ? entry.agentType : null })),
    },
    phases: markers === null ? null : { markers: PHASE_MARKERS.map((marker) => marker.phase), rows: [...phaseRows.values()] },
  };
}

function renderRoleSummary(timeline) {
  const lines = [];
  const counts = (row) => `input ${row.inputTokens} | cache-read ${row.cacheReadTokens} | cache-write ${row.cacheWriteTokens} | output ${row.outputTokens}`;
  if (timeline.roleBuckets) {
    lines.push("", "Role buckets (each number states its classification source: meta-file, rollout-field, main-session, unclassified):");
    for (const row of timeline.roleBuckets.buckets) lines.push(`- ${row.bucket} | source ${row.source} | ${counts(row)} | responses ${row.responses}`);
    if (timeline.roleBuckets.unclassified.length > 0) lines.push(`Unclassified: ${timeline.roleBuckets.unclassified.map((entry) => `${entry.name} (${entry.agentType === null ? "no agent type recorded" : `agent type ${entry.agentType}`})`).sort().join(", ")}`);
  }
  if (timeline.phases) {
    lines.push("", `Phases (markers: ${timeline.phases.markers.join(", ")}; a turn belongs to the last marker before it):`);
    for (const row of timeline.phases.rows) lines.push(`- ${row.phase} | ${counts(row)} | responses ${row.responses}`);
  }
  return lines;
}

const uncachedInputOf = (runner, input, cacheRead) => (runner === "codex" && input !== null && cacheRead !== null ? Math.max(0, input - cacheRead) : input);

export function buildTimeline(format, records, actor, malformed, partial = null, roles = null, counting = null) {
  const runner = format === "antigravity-steps" ? "antigravity" : format;
  const events = format === "claude" ? claudeTimelineEvents(records) : format === "codex" ? codexTimelineEvents(records)
    : format === "antigravity-steps" ? antigravityStepTimelineEvents(records) : antigravityTimelineEvents(records);
  const observed = format !== "antigravity"; // human messages and tool results are recorded (not in the older turn.* form)
  const stamps = records.map((record) => (isTimelineObject(record) ? timelineMs(record.timestamp ?? record.payload?.timestamp ?? record.created_at) : null)).filter((ms) => ms !== null);
  const grossMs = stamps.length > 0 ? Math.max(...stamps) - Math.min(...stamps) : null;
  const humanIndexes = events.flatMap((event, index) => (event.kind === "human" ? [index] : []));
  let waitKnown = true;
  let waitTotal = 0;
  let unattendedTotal = 0;
  const childrenRecorded = format === "claude"; // only this format records a child's start and its return
  const turnSpans = [];
  const turnQuestionSpans = [];
  const humanTurns = humanIndexes.map((from, ordinal) => {
    const human = events[from];
    const next = events[humanIndexes[ordinal + 1]];
    const inTurn = events.slice(from + 1, humanIndexes[ordinal + 1] ?? events.length);
    const answers = inTurn.filter((event) => event.kind === "response" && event.ms !== null);
    const answerMs = answers.length > 0 ? Math.max(...answers.map((event) => event.ms)) : null;
    const durationMs = human.ms !== null && answerMs !== null && answerMs >= human.ms ? answerMs - human.ms : null;
    if (durationMs !== null) turnSpans.push([human.ms, answerMs]);
    const qEnds = inTurn.filter((event) => event.kind === "question-window" && event.to !== null).map((event) => event.to);
    const qEndMs = human.ms !== null && (answerMs !== null || qEnds.length > 0) ? Math.max(answerMs ?? human.ms, ...qEnds) : null;
    turnQuestionSpans.push(qEndMs !== null && qEndMs >= human.ms ? [human.ms, qEndMs] : null);
    const returned = new Set(inTurn.filter((event) => event.kind === "child-return").map((event) => event.id));
    const openChildren = inTurn.filter((event) => event.kind === "child-start" && !returned.has(event.id)).length;
    let waitAfterMs = null;
    let unattendedAfterMs = childrenRecorded ? 0 : null;
    if (next) {
      if (answerMs !== null && next.ms !== null && next.ms >= answerMs && openChildren > 0) {
        // C66 WP-1 (S9): a child of this turn has no recorded return, so nobody is known to have waited on the human: an agent-side stall.
        unattendedAfterMs = next.ms - answerMs;
        unattendedTotal += unattendedAfterMs;
        waitAfterMs = 0;
      } else if (answerMs !== null && next.ms !== null && next.ms >= answerMs) {
        waitAfterMs = next.ms - answerMs;
        waitTotal += waitAfterMs;
      } else if (answerMs === null && next.ms !== null && human.ms !== null && next.ms >= human.ms) {
        waitAfterMs = 0; // the human wrote again before any answer (a queued or interrupting message): nobody waited on the human
      } else waitKnown = false;
    }
    return { ordinal: ordinal + 1, at: human.ms === null ? null : new Date(human.ms).toISOString(), chars: human.chars, durationMs, humanWaitAfterMs: waitAfterMs, last: !next, unattendedAfterMs, openChildren: childrenRecorded ? openChildren : null };
  });
  // C29 (C9): a wait on a human signature inside an agent turn is PO wait too; it is added to the human wait and shown on its own.
  // C66 WP-1: a proof-wait is its call interval (merged, and clipped to the agent turns so a gap already counted as human wait is not
  // counted twice); a payload's waitedSeconds is only the fallback for a result whose call is not in the file.
  const windows = events.filter((event) => event.kind === "sig-window").map((event) => [event.from, event.to]).sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const window of windows) {
    const last = merged.at(-1);
    if (last && window[0] <= last[1] + SIGNATURE_POLL_GAP_MS) last[1] = Math.max(last[1], window[1]);
    else merged.push([...window]);
  }
  const inSpans = (spans, list) => list.reduce((sum, [from, to]) => sum + (humanTurns.length === 0 ? to - from
    : spans.reduce((inside, [start, end]) => inside + Math.max(0, Math.min(to, end) - Math.max(from, start)), 0)), 0);
  const windowMs = inSpans(turnSpans, merged);
  const signatureWaitMs = windowMs + events.filter((event) => event.kind === "po-wait").reduce((sum, event) => sum + event.ms, 0);
  // C71 D (W11): question windows are merged with the signature windows, so a moment inside both is counted once (as signature wait);
  // the question wait is what the union adds to the signature windows.
  const union = [];
  for (const window of [...merged, ...events.filter((event) => event.kind === "question-window").map((event) => [event.from, event.to])].sort((a, b) => a[0] - b[0])) {
    const last = union.at(-1);
    if (last && window[0] <= last[1]) last[1] = Math.max(last[1], window[1]);
    else union.push([...window]);
  }
  const questionSpans = turnQuestionSpans.filter(Boolean);
  const questionWaitMs = inSpans(questionSpans, union) - inSpans(questionSpans, merged);
  for (let i = 0; i < humanTurns.length; i++) {
    const span = turnQuestionSpans[i];
    humanTurns[i].questionWaitMs = span ? inSpans([span], union) - inSpans([span], merged) : 0;
  }
  // C75 AG: calls, refusals (guard and script, apart) and net time are the ONE counting rule's `counting` facts (usage-counting-rule.mjs `countingFacts`, over this file and the subagent files merged into it, passed in by the caller); the turn arithmetic above stays the per-turn view.
  const refusals = counting?.refusalsByCode ?? {};
  let currentTurn = 0, responses = [];
  for (const e of events) {
    if (e.kind === "human") currentTurn += 1;
    else if (e.kind === "response" && e.listed) responses.push({ at: e.ms === null ? null : new Date(e.ms).toISOString(), actor, model: e.model, ...(e.runId ? { runId: e.runId } : {}), ...(currentTurn > 0 ? { turnIndex: currentTurn } : {}), ...(e.dispatchId ? { dispatchId: e.dispatchId } : {}), ...(e.candidateCommit ? { candidateCommit: e.candidateCommit } : {}), usage: e.usage && { inputTokens: e.usage.input, uncachedInputTokens: uncachedInputOf(runner, e.usage.input, e.usage.cacheRead), outputTokens: e.usage.output, cacheWriteTokens: e.usage.cacheWrite, cacheReadTokens: e.usage.cacheRead } });
  }
  const firstStamp = stamps.length > 0 ? Math.min(...stamps) : null;
  const lastStamp = stamps.length > 0 ? Math.max(...stamps) : null;
  const firstHumanMs = humanIndexes.length > 0 ? events[humanIndexes[0]].ms : null;
  const lastTurnStartMs = humanIndexes.length > 0 ? events[humanIndexes.at(-1)].ms : null;
  const lastTurnDurationMs = humanTurns.length > 0 ? humanTurns.at(-1).durationMs : null;
  const lastTurnEndMs = lastTurnStartMs !== null && lastTurnDurationMs !== null ? lastTurnStartMs + lastTurnDurationMs : null;
  const turnTiming = observed && humanTurns.length > 0
    ? {
      preFirstTurnMs: firstStamp !== null && firstHumanMs !== null && firstHumanMs >= firstStamp ? firstHumanMs - firstStamp : null,
      activeTurnMs: humanTurns.every((turn) => turn.durationMs !== null)
        ? Math.max(0, humanTurns.reduce((sum, turn) => sum + turn.durationMs, 0) - signatureWaitMs - questionWaitMs)
        : null,
      postLastTurnMs: lastStamp !== null && lastTurnEndMs !== null && lastStamp >= lastTurnEndMs ? lastStamp - lastTurnEndMs : null,
    }
    : null;
  return {
    schema: TIMELINE_SCHEMA, runner, countingRule: counting?.countingRule ?? null, malformedLines: malformed,
    // C66 TG (T12): null = the file was read whole; else the typed partial note (inherited child records dropped, lines beyond the cap unread).
    partial,
    // C66 TG2: null = no role source for this format (never a guess).
    roleBuckets: roles?.roleBuckets ?? null, phases: roles?.phases ?? null,
    humanTurns: observed ? humanTurns : null, responses, refusals: observed ? refusals : null,
    toolResults: observed ? summarizeToolResults(events) : null,
    turnTiming,
    questionWaitMs: observed ? questionWaitMs : null, // C71 D (W11): an added field, so `totals` and `waitClasses` keep their closed shape
    totals: {
      grossMs, humanWaitMs: counting?.humanWaitMs ?? null, signatureWaitMs: observed ? signatureWaitMs : null,
      // C75 AG: netMs and humanWaitMs are the counting rule's (active agent time on one merged timeline; every wait on the human and every gap over ten minutes excluded), the figure `--run` prints as active time.
      netMs: counting?.netMs ?? null,
      guardRefusals: counting?.guardRefusals ?? null, scriptStops: counting?.scriptStops ?? null, toolCalls: counting?.toolCalls ?? null, humanTurns: observed ? humanTurns.length : null,
    },
    // Added fields only (C66 WP-1): `totals` keeps its closed shape. null = n/a, never a guess.
    waitClasses: {
      unattendedMs: observed && childrenRecorded ? unattendedTotal : null,
      outsideTurnsMs: turnTiming !== null && turnTiming.preFirstTurnMs !== null && turnTiming.postLastTurnMs !== null ? turnTiming.preFirstTurnMs + turnTiming.postLastTurnMs : null,
      netRunMs: turnTiming !== null ? turnTiming.activeTurnMs : null,
      idleMs: counting?.idleMs ?? null,
    },
  };
}

export function renderTimeline(timeline) {
  const na = (value) => (value === null || value === undefined ? "n/a" : String(value));
  const secs = (ms) => (ms === null ? "n/a" : `${(ms / 1000).toFixed(1)} s`);
  const lines = [`# Run timeline (${timeline.runner})`, "", "Human turns:"];
  if (timeline.humanTurns === null) lines.push("- n/a (this format records no human message)");
  else if (timeline.humanTurns.length === 0) lines.push("- none");
  else {
    for (const turn of timeline.humanTurns) {
      lines.push(`- turn ${turn.ordinal} | ${na(turn.at)} | ${na(turn.chars)} chars | duration ${secs(turn.durationMs)} | human wait after ${turn.last ? "none" : secs(turn.humanWaitAfterMs)}${turn.questionWaitMs > 0 ? ` | question wait ${secs(turn.questionWaitMs)}` : ""}`);
    }
  }
  lines.push("", "Responses:");
  if (timeline.responses.length === 0) lines.push("- none");
  for (const response of timeline.responses) {
    const usage = response.usage ?? {};
    lines.push(`- ${na(response.at)} | ${response.actor} | ${na(response.model)} | input ${na(usage.inputTokens)} | output ${na(usage.outputTokens)} | cache-write ${na(usage.cacheWriteTokens)} | cache-read ${na(usage.cacheReadTokens)}`);
  }
  lines.push("", "Refusals:");
  if (timeline.refusals === null) lines.push("- n/a (this format records no tool result)");
  else if (Object.keys(timeline.refusals).length === 0) lines.push("- none");
  else for (const [code, count] of Object.entries(timeline.refusals).sort()) lines.push(`- ${code}: ${count}`);
  if (timeline.malformedLines > 0) lines.push("", `Malformed lines skipped: ${timeline.malformedLines}`);
  if (timeline.partial) {
    if (timeline.partial.unreadLines > 0) lines.push("", `Partial result: ${timeline.partial.unreadLines} line(s) beyond the ${timeline.partial.lineCap}-line cap were not read.`);
    if (timeline.partial.inheritedRecordsSkipped > 0) lines.push("", `Inherited parent records skipped: ${timeline.partial.inheritedRecordsSkipped} (everything before the child's own task_started).`);
  }
  const totals = timeline.totals;
  lines.push("", `TOTAL: run time gross ${secs(totals.grossMs)} | human wait ${secs(totals.humanWaitMs)}${totals.signatureWaitMs ? ` (of it signature wait ${secs(totals.signatureWaitMs)})` : ""} | run time net ${secs(totals.netMs)} | guard refusals ${na(totals.guardRefusals)} | script stops ${na(totals.scriptStops)} | tool calls ${na(totals.toolCalls)} | human turns ${na(totals.humanTurns)}`);
  lines.push(timeline.countingRule === null || timeline.countingRule === undefined ? "Counting rule: n/a (this format records no tool call)" : `Counting rule: ${timeline.countingRule} (${COUNTING_RULE_TEXT}; a tool call is counted once by its id, a guard refusal and a script stop apart)`);
  if (timeline.turnTiming !== null && timeline.turnTiming !== undefined) {
    const tt = timeline.turnTiming;
    lines.push(`Turn timing: pre-first-turn ${secs(tt.preFirstTurnMs)} | active turns ${secs(tt.activeTurnMs)} | post-last-turn ${secs(tt.postLastTurnMs)}`);
  }
  // C66 WP-1 (S9): the wait classes; unattended is `n/a` where the format records no child start and return.
  const classes = timeline.waitClasses;
  if (classes) {
    const open = (timeline.humanTurns ?? []).reduce((sum, turn) => sum + (turn.openChildren ?? 0), 0);
    lines.push(`Wait classes: signature wait ${secs(totals.signatureWaitMs ?? null)} | question wait ${secs(timeline.questionWaitMs ?? null)} | unattended ${secs(classes.unattendedMs)}${classes.unattendedMs ? ` (open children ${open})` : ""} | outside turns ${secs(classes.outsideTurnsMs)} | net run (turns minus signature wait) ${secs(classes.netRunMs)}${classes.idleMs !== null && classes.idleMs !== undefined ? ` | idle (>10m) ${secs(classes.idleMs)}` : ""}`);
  }
  // C31-B9 (M0): after the existing lines, so those stay as they were.
  const tool = timeline.toolResults;
  if (tool === null) lines.push("", "Tool results: n/a (this format records no tool result)");
  else if (tool.count > 0) {
    const row = (entry) => `- ${entry.name} | count ${entry.count} | bytes ${entry.bytes} | largest ${entry.largest} | share ${tool.bytes === 0 ? "0.0" : ((entry.bytes * 100) / tool.bytes).toFixed(1)} %`;
    lines.push("", "Tool results (UTF-8 bytes of the result text):", "By script or tool:", ...tool.groups.map(row));
    if (tool.refusalCodes.length > 0) lines.push("By refusal code (a refused result is also counted above):", ...tool.refusalCodes.map(row));
    if (timeline.runner === "antigravity") lines.push("Note: this transcript layout does not record which tool produced a result, so results are not grouped by script.");
  }
  lines.push(...renderRoleSummary(timeline));
  return lines.join("\n");
}

// --- Run mode (`--run --root <project root> [--runner claude|codex|antigravity] [--json]`, C73 G9a): one call sums a whole run. ---
// The sessions come from the transcript-recovery audit route (the script passes its digests in; nothing here reads a file). A figure the digest does not carry is
// `null` / `n/a`, never zero: a Claude child session is known by agent type, record count and time span only, and a Codex digest names no role.
export const RUN_SCHEMA = "pipeline.usage-run.v1";

// Active time of a session = the sum of the gaps between consecutive records that are at most this long; a longer gap is idle or human wait.
export const RUN_IDLE_GAP_MS = 600000;

export const RUN_ROLES = ["main", "goldfish", "critic", "readiness", "browser-verifier", "host-guardian", "unclassified"];

// Face value only (the review bucket of the timeline is a different question): goldfish-* is goldfish, critic is critic, readiness-reviewer is readiness.
export function roleOfAgentType(value) {
  if (typeof value !== "string") return "unclassified";
  const name = value.replace(/^pipeline-core:/u, "");
  if (/^goldfish-[a-z0-9-]+$/u.test(name) || name === "worker") return "goldfish";
  if (name === "critic" || name === "critic-high-risk") return "critic";
  if (name === "browser-verifier") return "browser-verifier";
  if (name === "host-guardian" || name === "guardian" || name === "guardian_review") return "host-guardian";
  return name === "readiness-reviewer" || name === "explorer" ? "readiness" : "unclassified";
}

const PII_HOME_PATTERNS = [/\/home\/[^\s/"'\\]+/gu, /\/Users\/[^\s/"'\\]+/gu, /[A-Za-z]:\\+Users\\+[^\s\\/"']+/gu];

const PII_EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/gu;

// The names of the account that runs this process: the environment's and the system's, at least three characters (a shorter one would match ordinary words).
export function currentPiiIdentity() {
  let system = null;
  try { system = userInfo().username; } catch { /* no system user entry */ }
  return { homeDir: homedir(), userNames: [...new Set([process.env.USER, process.env.USERNAME, process.env.LOGNAME, system].filter((name) => typeof name === "string" && name.length >= 3))] };
}

// Counts per class in `text`: home paths (any system's, plus this account's own home directory), user names (whole words, any case) and e-mail shapes.
// A match is consumed by the first class that finds it, so one path is never also a user name. Only counts leave this function, never the matched text.
export function piiHits(text, identity = currentPiiIdentity()) {
  const hits = { homePath: 0, userName: 0, email: 0 };
  let rest = typeof text === "string" ? text : "";
  const take = (pattern, key) => { rest = rest.replace(pattern, () => { hits[key] += 1; return " "; }); };
  for (const pattern of PII_HOME_PATTERNS) take(pattern, "homePath");
  if (typeof identity.homeDir === "string" && identity.homeDir.length >= 3) take(new RegExp(identity.homeDir.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"), "gu"), "homePath");
  take(PII_EMAIL_PATTERN, "email");
  for (const name of identity.userNames ?? []) {
    if (typeof name === "string" && name !== "") take(new RegExp(`(?<![A-Za-z0-9_-])${name.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}(?![A-Za-z0-9_-])`, "giu"), "userName");
  }
  return hits;
}

function activeMsOfStamps(stamps) {
  if (stamps.length === 0) return null;
  let sum = 0;
  for (let i = 1; i < stamps.length; i++) {
    const gap = stamps[i] - stamps[i - 1];
    if (gap >= 0 && gap <= RUN_IDLE_GAP_MS) sum += gap;
  }
  return sum;
}

const spanMs = (first, last) => {
  const from = timelineMs(first);
  const to = timelineMs(last);
  return from !== null && to !== null && to >= from ? to - from : null;
};

const addNullable = (left, right) => (left === null ? right : right === null ? left : left + right);

const sumNullable = (list) => list.reduce((sum, value) => addNullable(sum, value), null);

const addTokens = (left, right) => (left === null ? right : right === null ? left
  : Object.fromEntries(["input", "output", "cacheWrite", "cacheRead"].map((key) => [key, addNullable(left[key], right[key])])));

function runTokens(runner, usageData) {
  if (!isTimelineObject(usageData) || usageData.status !== "available" || !isTimelineObject(usageData.counters)) return null;
  if (runner === "claude" && typeof usageData.source === "string" && usageData.source.startsWith("codex-")) return null;
  if (runner === "codex" && typeof usageData.source === "string" && usageData.source.startsWith("claude-")) return null;
  const counters = usageData.counters;
  const count = (key) => (Number.isSafeInteger(counters[key]) ? counters[key] : null);
  return runner === "claude"
    ? { input: count("input_tokens"), output: count("output_tokens"), cacheWrite: count("cache_creation_input_tokens"), cacheRead: count("cache_read_input_tokens") }
    : { input: count("input_tokens"), output: count("output_tokens"), cacheWrite: null, cacheRead: count("cached_input_tokens") };
}

// The units of a run: one per audited session (role `main`; Codex names no role in the digest, so `unclassified`) and one per Claude child session of it.
// `digest` is the result of the audit route's per-session call; `childCap` is the number of children after which that route stops listing.
export function runUnitsOfDigest(runner, digest, childCap) {
  const summary = digest.summary;
  const records = Array.isArray(digest.records) ? digest.records : [];
  const stamps = records.map((entry) => timelineMs(entry.at)).filter((ms) => ms !== null);
  // C75 AG: the counting facts the audit route computed from the session's raw records (the one rule `c75-ag-v1`); a digest without them (an older audit, or a hand-built one) keeps its own figures, names no rule, and has no refusal split.
  const counting = isTimelineObject(summary.counting) && summary.counting.countingRule === COUNTING_RULE ? summary.counting : null;
  // C75-C (R-22): a Codex session is classified from its own session_meta (`summary.sessionRole`): no parent = the main session, a spawned child = the role it names (face value),
  // a spawned child naming none stays unclassified. A digest without the field (an older audit) keeps the earlier reading.
  const sessionRole = runner !== "claude" && isTimelineObject(summary.sessionRole) ? summary.sessionRole : null;
  const ownRole = sessionRole === null ? null : !sessionRole.child ? { role: "main", agentType: null } : { role: roleOfAgentType(sessionRole.agentType), agentType: typeof sessionRole.agentType === "string" ? sessionRole.agentType : "no-agent-type" };
  const own = {
    id: typeof digest.sessionId === "string" ? digest.sessionId : null, own: true,
    role: ownRole?.role ?? (runner === "claude" ? "main" : "unclassified"), agentType: ownRole === null ? (runner === "claude" ? null : "role-not-in-audit-digest") : ownRole.agentType,
    records: summary.recordCount, steps: runner === "claude" && summary.usage?.status === "available" ? summary.usage.observations : null,
    toolCalls: counting ? counting.toolCalls : summary.toolCallCount, guardRefusals: counting ? counting.guardRefusals : null, scriptStops: counting ? counting.scriptStops : null, tokens: runTokens(runner, summary.usage),
    activeMs: counting ? counting.netMs : activeMsOfStamps(stamps), grossMs: spanMs(summary.firstTimestamp, summary.lastTimestamp),
  };
  const kids = Array.isArray(summary.childSessions) ? summary.childSessions : [];
  const units = [own, ...kids.map((child) => {
    const childTokens = runner === "codex" || runner === "claude" ? runTokens(runner, child.usage) : null;
    return {
      id: typeof child.childId === "string" ? child.childId : null, own: false,
      role: roleOfAgentType(child.agentType), agentType: typeof child.agentType === "string" ? child.agentType : "no-agent-type", records: child.recordCount,
      steps: runner === "claude" && childTokens !== null && Number.isSafeInteger(child.usage?.observations) ? child.usage.observations : null,
      toolCalls: null, guardRefusals: null, scriptStops: null, tokens: childTokens, activeMs: null, grossMs: spanMs(child.firstTimestamp, child.lastTimestamp),
    };
  })];
  const reasons = [...(summary.completeness === "partial" ? summary.incompleteReasons ?? [] : [])];
  if (kids.length > 0) reasons.push("child-session-details-not-in-audit");
  if (typeof summary.childSessions === "string") reasons.push(summary.childSessions);
  if (kids.length >= childCap) reasons.push("child-list-capped");
  return { units, refusalsByCode: counting ? counting.refusalsByCode : summary.refusalsByCode ?? {}, reasons, countingRule: counting ? COUNTING_RULE : null };
}

// list: the audit route's session list result; entries: [{ units, refusalsByCode, reasons } | { unavailable: <reason> }] one per read session.
export function buildRunSummary(runner, list, entries, options = {}) {
  const reasons = new Set();
  if (list.truncated === true) reasons.add("session-list-truncated");
  if (list.metadataComplete === false) reasons.add("candidate-bound-reached");
  const units = [];
  const refusalsByCode = {};
  // C75-C (R-22): a Codex child rollout is listed as a session of its own AND as a child of its parent; the session's own unit (it carries the digest) wins, the child entry of the same id is dropped.
  const ownIds = new Set(entries.flatMap((entry) => (entry.units ?? []).filter((unit) => unit.own === true && unit.id).map((unit) => unit.id)));
  for (const entry of entries) {
    if (entry.unavailable !== undefined) { reasons.add(`session-unavailable:${entry.unavailable}`); continue; }
    const kids = entry.units.filter((unit) => unit.own === false);
    const kidsCovered = (runner === "codex" || runner === "claude") && kids.length > 0 && kids.every((unit) => (unit.id && ownIds.has(unit.id)) || unit.tokens !== null);
    units.push(...entry.units.filter((unit) => !(unit.own === false && unit.id && ownIds.has(unit.id))));
    for (const reason of entry.reasons) if (!(kidsCovered && reason === "child-session-details-not-in-audit")) reasons.add(reason);
    for (const [code, count] of Object.entries(entry.refusalsByCode)) refusalsByCode[code] = (refusalsByCode[code] ?? 0) + count;
  }
  const rollup = (list) => ({
    sessions: list.length, records: list.reduce((sum, unit) => sum + unit.records, 0), steps: sumNullable(list.map((unit) => unit.steps)), toolCalls: sumNullable(list.map((unit) => unit.toolCalls)),
    guardRefusals: sumNullable(list.map((unit) => unit.guardRefusals)), scriptStops: sumNullable(list.map((unit) => unit.scriptStops)), tokens: list.map((unit) => unit.tokens).reduce(addTokens, null),
    activeMs: sumNullable(list.map((unit) => unit.activeMs)), grossMs: sumNullable(list.map((unit) => unit.grossMs)),
  });
  const sortedCodes = Object.fromEntries(Object.entries(refusalsByCode).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)));
  // C75 AG: the rule is named only when every session read was counted by it.
  const read = entries.filter((entry) => entry.unavailable === undefined);
  const countingRule = read.length > 0 && read.every((entry) => entry.countingRule === COUNTING_RULE) ? COUNTING_RULE : null;
  const childUnits = units.filter((u) => u.own === false || (u.role !== "main" && u.role !== "unclassified"));
  if (runner === "antigravity" && reasons.has("antigravity-child-sessions-not-recorded") && childUnits.some((u) => u.own === true)) {
    reasons.delete("antigravity-child-sessions-not-recorded");
  }
  const childTokenSessions = childUnits.filter((u) => u.tokens !== null).length;
  const expectChildren = list?.expectedChildRoles === true || (Array.isArray(list?.expectedChildRoles) && list.expectedChildRoles.length > 0)
    || (Number.isSafeInteger(list?.observedDispatches) && list.observedDispatches > 0) || (Array.isArray(list?.dispatches) && list.dispatches.length > 0)
    || options?.expectedChildRoles === true || (Array.isArray(options?.expectedChildRoles) && options.expectedChildRoles.length > 0)
    || (Number.isSafeInteger(options?.observedDispatches) && options.observedDispatches > 0);
  if ((childUnits.length > 0 && childUnits.some((u) => u.tokens === null)) || (expectChildren && childTokenSessions === 0)) reasons.add("child-tokens-unobserved");
  const totalRollup = rollup(units), childRollup = rollup(childUnits), tb = (r) => ({ uncachedInputTokens: uncachedInputOf(runner, r.tokens?.input ?? null, r.tokens?.cacheRead ?? null), cacheReadTokens: r.tokens?.cacheRead ?? null, cacheWriteTokens: r.tokens?.cacheWrite ?? null, outputTokens: r.tokens?.output ?? null });
  const tokenBreakdown = tb(totalRollup), parallelChildUsage = { sessions: childRollup.sessions, records: childRollup.records, steps: childRollup.steps, toolCalls: childRollup.toolCalls, ...tb(childRollup), activeMs: childRollup.activeMs, grossMs: childRollup.grossMs };
  return {
    schema: RUN_SCHEMA, runner, countingRule, sessionsListed: list.total ?? entries.length, sessionsRead: entries.filter((entry) => entry.unavailable === undefined).length,
    roles: RUN_ROLES.map((role) => ({ role, ...rollup(units.filter((unit) => unit.role === role)) })),
    total: totalRollup, tokenBreakdown, parallelChildUsage, refusalsByCode: sortedCodes,
    unclassifiedAgentTypes: [...new Set(units.filter((unit) => unit.role === "unclassified").map((unit) => unit.agentType))].sort(),
    completeness: reasons.size === 0 ? "complete" : "partial", incompleteReasons: [...reasons].sort(),
    activeTimeRule: countingRule === null ? `sum of the gaps of at most ${RUN_IDLE_GAP_MS / 1000} s between consecutive records of a session; a longer gap is idle or human wait (no counting rule: the digest carries no counting facts)` : COUNTING_RULE_TEXT,
    pii: "unchecked",
  };
}

/**
 * C74 W4b (C47): the whole-run sum of `usage-ledger --run` as one call with the audit route injected (`audit` is auditRunnerTranscripts; `base` its project options), so the close reads the same ledger without a subprocess.
 * Answers `{ status: "available", run }` (PII-checked) or `{ status: "unavailable", reason }`; never throws and never prints.
 */
export function runSummaryOfAudit(audit, base, childCap) {
  try {
    const batchBase = base !== null && typeof base === "object" ? { ...base, auditBatchCache: new Map() } : base;
    const list = audit(batchBase);
    if (list.status !== "available") return { status: "unavailable", reason: list.reason ?? "audit-unavailable" };
    // One digest per session, folded to its units at once so a long run never holds every record list at the same time.
    const entries = list.sessions.map((session) => {
      const digest = audit({ ...batchBase, runner: list.runner, sessionId: session.sessionId, maxLines: Infinity });
      return digest.status === "available" ? runUnitsOfDigest(list.runner, digest, childCap) : { unavailable: digest.reason ?? "audit-unavailable" };
    });
    const run = buildRunSummary(list.runner, list, entries);
    run.pii = "clean";
    const hits = piiHits(JSON.stringify(run));
    if (hits.homePath + hits.userName + hits.email > 0) return { status: "unavailable", reason: "pii-check-failed" };
    return { status: "available", run };
  } catch { return { status: "unavailable", reason: "audit-unavailable" }; }
}

export function renderRunSummary(run) {
  const secs = (ms) => (ms === null ? "n/a" : `${(ms / 1000).toFixed(1)} s`);
  const na = (value) => (value === null ? "n/a" : String(value));
  const tokens = (value) => (value === null ? "n/a" : `in ${na(value.input)} / out ${na(value.output)} / cache-write ${na(value.cacheWrite)} / cache-read ${na(value.cacheRead)}`);
  const row = (name, entry) => `- ${name} | sessions ${entry.sessions} | steps ${na(entry.steps)} | tool calls ${na(entry.toolCalls)} | guard refusals ${na(entry.guardRefusals)} | script stops ${na(entry.scriptStops)} | tokens ${tokens(entry.tokens)} | active ${secs(entry.activeMs)} | records ${entry.records} | gross ${secs(entry.grossMs)}`;
  const lines = [`# Run summary (${run.runner})`, "", `Sessions listed ${run.sessionsListed}, read ${run.sessionsRead} | completeness ${run.completeness}${run.incompleteReasons.length > 0 ? ` (${run.incompleteReasons.join(", ")})` : ""}`, "", "Roles:"];
  for (const entry of run.roles) lines.push(row(entry.role, entry));
  lines.push(row("total", run.total), "", "Refusals by code:");
  const codes = Object.entries(run.refusalsByCode);
  if (codes.length === 0) lines.push("- none");
  for (const [code, count] of codes) lines.push(`- ${code}: ${count}`);
  if (run.unclassifiedAgentTypes.length > 0) lines.push("", `Unclassified agent types: ${run.unclassifiedAgentTypes.join(", ")}`);
  lines.push("", `Counting rule: ${run.countingRule ?? "n/a"}`, `Active time: ${run.activeTimeRule}. A figure the audit digest does not carry is n/a, never zero.`, `PII check: ${run.pii}`);
  return lines.join("\n");
}

export const rows = new Map(); // key: `${project}${KEY_SEP}${sessionId}${KEY_SEP}${model}` -> agg
