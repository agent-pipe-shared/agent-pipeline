// SPDX-License-Identifier: SUL-1.0
// C75 AG (closest accepted criterion AC-264; Claude 070_15 report V5): ONE counting rule for the three readers of a run: the close telemetry, `usage-ledger --run` and `usage-ledger --timeline`.
// Observed on one run: refusals 44 / 51 / 71, tool calls 737 against 627, net time 6,399 s against 90,899 s of signature wait: three tools, three truths. The rule, named `c75-ag-v1`:
//  1. A tool call is counted once by its id (Claude tool_use id; Codex call_id; an Antigravity step and its call index). A record a compaction re-emitted names an id seen before and is skipped.
//  2. A refusal is the result of a tool call (paired by the call id) and is ONE of two labelled kinds, never a third unlabelled sum: `guardRefusals` (a guard-hook denial "BLOCKED (<hook>): <CODE>") and
//     `scriptStops` (a coded non-zero script result: a typed {"status": "refused"|"blocked", "code": ...}). Only these exact forms count, so no code-shaped word of a message is ever counted. A result counts once per call id; a result
//     whose call lies outside the file read (a cut file) is still counted once by its id.
//  3. Net time is the one definition of specs/sprint-alfred-epic/evidence/runner-compare/report.md (Method, Definitions): active agent time along ONE merged timeline of the main transcript and
//     its subagent transcripts (parallel agents are not summed); every wait on the human (an agent turn end, a question or an approval prompt up to the next human message, a blocking
//     signature wait and its polling) and every gap over ten minutes is excluded. Turns are not merged: a long autonomous stretch counts as work, the wait after it as human wait.
// Pure functions over parsed records: no read, no write, no path, no message text in the result (counts, times and refusal codes only).

// The rule's name, its text and the refusal-form regexes live in usage-ledger-core.mjs (a maintenance-window kernel-closure module that must import nothing new); this module imports them and is imported only by scripts.
import { COUNTING_IDLE_GAP_MS, COUNTING_RULE, TYPED_REFUSAL_RE, hookDenialCode, isTimelineObject as isObj, timelineProofWaitMs as proofWaitPayloadMs } from "./usage-ledger-core.mjs";

const toMs = (stamp) => {
  const ms = typeof stamp === "string" ? Date.parse(stamp) : NaN;
  return Number.isFinite(ms) ? ms : null;
};

const clip = (value, size = 500) => String(value ?? "").replace(/\s+/gu, " ").trim().slice(0, size);

function textOf(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((block) => (typeof block === "string" ? block : isObj(block) && typeof block.text === "string" ? block.text : "")).join("\n");
  return isObj(content) ? (typeof content.content === "string" ? content.content : typeof content.output === "string" ? content.output : "") : "";
}

// A hook error that names its code right after the word BLOCKED without the "(<hook>)" part (an older guard text): a guard denial too, but only in a Claude error result (`loose`).
// A code anywhere else in a result (prose, a loaded document, an error message) is never a refusal, so a code-shaped word of a message cannot reach a count.
const LOOSE_HOOK_DENIAL_RE = /\bBLOCKED\s+([A-Z][A-Z0-9]*(?:-[A-Z][A-Z0-9]*)+)/;

export function classifyResult(text, loose) {
  const guard = hookDenialCode(text) ?? (loose ? LOOSE_HOOK_DENIAL_RE.exec(text)?.[1] ?? null : null);
  if (guard !== null) return { kind: "guard", code: guard };
  const typed = TYPED_REFUSAL_RE.exec(text);
  return typed ? { kind: "script", code: typed[1] } : null;
}

const newCounts = () => ({ toolCalls: 0, guardRefusals: 0, scriptStops: 0, codes: new Map() });

function countResult(counts, text, fallback) {
  const found = classifyResult(text, fallback);
  if (found === null) return;
  if (found.kind === "guard") counts.guardRefusals += 1; else counts.scriptStops += 1;
  counts.codes.set(found.code, (counts.codes.get(found.code) ?? 0) + 1);
}

const ASK_TOOL = /^(AskUserQuestion|ask_question|ExitPlanMode)$/u;
const SYSTEM_USER_TEXT = /^\s*<(system-reminder|task-notification|local-command|command-message|user-prompt-submit-hook|bash-stdout|bash-stderr)/u;

const claudeToolOf = (block) => {
  const input = isObj(block.input) ? block.input : {};
  return { name: String(block.name ?? ""), text: clip(input.command ?? input.file_path ?? input.path ?? (input.subagent_type ? `${input.subagent_type}: ${input.description ?? ""}` : (input.skill ?? input.description ?? ""))) };
};

// Normalised events: { t, th (1 = a child's thread), human, turnEnd, askStart, askEnd, act (false = turn bookkeeping), tools: [{ name, text }] }.
function claudeEvents(records, state, counts, child) {
  const events = [];
  const toolMessages = new Set(); // a streamed message is one record per content block: only a message with no tool_use block at all ends a turn
  for (const record of records) {
    const content = isObj(record) && record.type === "assistant" && isObj(record.message) ? record.message.content : null;
    if (Array.isArray(content) && typeof record.message.id === "string" && content.some((block) => isObj(block) && block.type === "tool_use")) toolMessages.add(record.message.id);
  }
  const ask = new Set();
  for (const record of records) {
    if (!isObj(record) || !isObj(record.message)) continue;
    const t = toMs(record.timestamp);
    if (t === null) continue;
    const th = child || record.isSidechain === true ? 1 : 0;
    const content = record.message.content;
    const blocks = Array.isArray(content) ? content.filter(isObj) : [];
    if (record.type === "user") {
      const results = blocks.filter((block) => block.type === "tool_result");
      const fresh = results.filter((block) => !(typeof block.tool_use_id === "string" && state.results.has(block.tool_use_id)));
      if (results.length > 0 && fresh.length === 0) continue; // a re-emitted copy of results already counted
      let waitedMs = null;
      for (const block of fresh) {
        if (typeof block.tool_use_id !== "string") continue;
        state.results.add(block.tool_use_id);
        waitedMs = (waitedMs ?? 0) + (proofWaitPayloadMs(textOf(block.content)) ?? 0);
        if (block.is_error === true) countResult(counts, textOf(block.content), true);
      }
      const text = typeof content === "string" ? content : blocks.map((block) => (block.type === "text" && typeof block.text === "string" ? block.text : "")).join(" ");
      const origin = isObj(record.origin) && record.origin.kind !== undefined && record.origin.kind !== "human";
      const human = results.length === 0 && !th && record.isMeta !== true && record.isCompactSummary !== true && record.promptSource !== "system" && !origin && text.trim() !== "" && !SYSTEM_USER_TEXT.test(text);
      events.push({ t, th, human, askEnd: results.some((block) => ask.has(block.tool_use_id)), tools: [], waitedMs });
    } else if (record.type === "assistant") {
      const uses = blocks.filter((block) => block.type === "tool_use");
      const fresh = uses.filter((block) => !(typeof block.id === "string" && state.calls.has(block.id)));
      if (uses.length > 0 && fresh.length === 0) continue; // a re-emitted copy of calls already counted
      for (const block of fresh) {
        if (typeof block.id === "string") state.calls.add(block.id);
        if (ASK_TOOL.test(String(block.name))) ask.add(block.id);
        counts.toolCalls += 1;
      }
      const grouped = typeof record.message.id === "string" && toolMessages.has(record.message.id);
      events.push({ t, th, tools: fresh.map(claudeToolOf), turnEnd: !th && !grouped && uses.length === 0 && blocks.some((block) => block.type === "text"), askStart: fresh.some((block) => ASK_TOOL.test(String(block.name))) });
    }
  }
  return events;
}

const CODEX_CALLS = ["function_call", "custom_tool_call", "local_shell_call"];
const CODEX_BOOKKEEPING_RECORD = /^(session_meta|turn_context|world_state|token_usage_record)$/u;
const CODEX_BOOKKEEPING_EVENT = /^(task_started|thread_settings_applied)$/u;

function codexCommandText(payload) {
  if (payload.type === "local_shell_call") return Array.isArray(payload.action?.command) ? payload.action.command.join(" ") : "";
  const raw = payload.arguments ?? payload.input ?? "";
  if (typeof raw !== "string") return "";
  try {
    const parsed = JSON.parse(raw);
    const command = isObj(parsed) ? (parsed.cmd ?? parsed.command) : null;
    return clip(Array.isArray(command) ? command.join(" ") : command ?? "");
  } catch { return clip(raw); }
}

const codexProvenanceUser = (payload) => payload.type === "message" && payload.role === "user" && Array.isArray(payload.internal_chat_message_metadata_passthrough?.content_item_metadata)
  && payload.internal_chat_message_metadata_passthrough.content_item_metadata.some((entry) => entry?.provenance?.type === "user");

function codexEvents(records, state, counts, child) {
  const events = [];
  const th = child ? 1 : 0;
  const rows = records.filter((record) => isObj(record) && isObj(record.payload));
  const provenanceForm = rows.some((record) => record.type === "response_item" && codexProvenanceUser(record.payload));
  const hasUserMessage = rows.some((record) => record.type === "event_msg" && record.payload.type === "user_message");
  for (const record of rows) {
    const t = toMs(record.timestamp ?? record.payload.timestamp);
    if (t === null) continue;
    const payload = record.payload;
    const event = { t, th, tools: [] };
    if (CODEX_BOOKKEEPING_RECORD.test(record.type) || CODEX_BOOKKEEPING_EVENT.test(payload.type ?? "")) event.act = false;
    if (record.type === "event_msg") {
      if (payload.type === "user_message") event.human = !th && !provenanceForm && !/^\s*<hook_prompt/u.test(payload.message ?? "");
      else if (payload.type === "task_complete" || payload.type === "turn_aborted") event.turnEnd = !th;
      else if (/approval_request|request_user_input|elicitation_request/u.test(payload.type ?? "")) event.askStart = !th;
    } else if (record.type === "response_item") {
      if (payload.type === "message" && payload.role === "user" && !th) {
        const text = (Array.isArray(payload.content) ? payload.content : []).map((block) => (isObj(block) && typeof block.text === "string" ? block.text : "")).join(" ");
        event.human = provenanceForm ? codexProvenanceUser(payload) : !hasUserMessage && text.trim() !== "" && !/^\s*<(environment_context|user_instructions|turn_aborted)|^\s*# AGENTS\.md/u.test(text);
      } else if (CODEX_CALLS.includes(payload.type)) {
        const id = typeof payload.call_id === "string" ? payload.call_id : null;
        if (id !== null && state.calls.has(id)) continue; // a re-emitted copy of a call already counted
        if (id !== null) state.calls.add(id);
        counts.toolCalls += 1;
        event.tools.push({ name: String(payload.name ?? "shell"), text: codexCommandText(payload) });
      } else if (payload.type === "function_call_output" || payload.type === "custom_tool_call_output") {
        const id = typeof payload.call_id === "string" ? payload.call_id : null;
        if (id !== null && state.results.has(id)) continue;
        if (id !== null) { state.results.add(id); countResult(counts, textOf(payload.output), false); }
        event.waitedMs = proofWaitPayloadMs(textOf(payload.output));
      }
    }
    events.push(event);
  }
  return events;
}

// The Antigravity brain transcript: numbered steps (a step is read once: its id is the step index). The calls of a PLANNER_RESPONSE are its `tool_calls`; each GENERIC step is one result.
function agyEvents(records, state, counts, child) {
  const events = [];
  const seen = new Set();
  let pendingQuestions = [];
  for (const record of records) {
    if (!isObj(record) || !Number.isInteger(record.step_index) || seen.has(record.step_index)) continue;
    seen.add(record.step_index);
    const t = toMs(record.created_at);
    const th = child ? 1 : 0;
    if (record.type === "GENERIC") {
      const isAskEnd = pendingQuestions.shift() === true;
      const text = [record.error, record.content].filter((value) => typeof value === "string").join("\n");
      countResult(counts, text, false);
      if (t !== null) events.push({ t, th, tools: [], waitedMs: proofWaitPayloadMs(text), askEnd: !th && isAskEnd });
    } else if (t === null) continue;
    else if (record.type === "USER_INPUT") events.push({ t, th, human: !th && record.source === "USER_EXPLICIT", act: false, tools: [] });
    else if (record.type === "PLANNER_RESPONSE") {
      const calls = Array.isArray(record.tool_calls) ? record.tool_calls.filter(isObj) : [];
      pendingQuestions = calls.map((call) => ASK_TOOL.test(String(call.name ?? "")));
      const tools = calls.map((call) => ({ name: String(call.name ?? ""), text: clip(isObj(call.args) ? (call.args.CommandLine ?? call.args.command ?? call.args.TargetFile ?? call.args.Path ?? "") : "") }));
      counts.toolCalls += calls.length;
      events.push({ t, th, tools, turnEnd: !th && calls.length === 0, askStart: !th && pendingQuestions.some(Boolean) });
    }
  }
  return events;
}

const POLL = /write_stdin|TaskOutput|BashOutput|proof-wait|Start-Sleep|\bsleep\b|^(schedule|wait)\b/u; // polling of a blocked wait
const HUMAN_BLOCK = /proof-wait\.mjs|pipeline-state\.mjs["']?\s+present-plan/u; // calls that block until the human has signed
const toolText = (tool) => `${tool.name} ${tool.text}`;

// Net time of ONE merged event list (see the head of this file). Events without a time are never in the list.
function measure(events, idleMs) {
  const order = events.map((event, index) => ({ event, index })).sort((a, b) => a.event.t - b.event.t || a.index - b.index).map((entry) => entry.event);
  let net = 0, humanWait = 0, idle = 0, awaiting = false, blocked = false;
  for (let k = 0; k + 1 < order.length; k += 1) {
    const e = order[k];
    const nx = order[k + 1];
    let gap = nx.t - e.t;
    // A main-thread call that blocks on the human's signature (proof-wait, a plan presented for approval): the whole gap until its result is wait on the human; the polling that follows
    // (write_stdin, sleep, TaskOutput ...) keeps it blocked until the main thread's next real tool call or the human's message.
    if (!e.th && e.tools.length > 0) { if (e.tools.some((tool) => HUMAN_BLOCK.test(toolText(tool)))) blocked = true; else if (blocked && !e.tools.every((tool) => POLL.test(toolText(tool)))) blocked = false; }
    if (blocked && gap > 0) { humanWait += gap; if (nx.human || nx.askEnd) blocked = false; continue; }
    // A proof-wait result whose call is not recorded as the blocking call names the time it waited on a human signature: that part of the gap before it is wait on the human too (C29 C9).
    if (typeof nx.waitedMs === "number" && gap > 0) { const waited = Math.min(gap, nx.waitedMs); humanWait += waited; gap -= waited; if (gap <= 0 && nx.th === 0 && nx.act !== false) awaiting = false; }
    if (e.turnEnd || e.askStart) awaiting = true;
    if (gap <= 0) { if (nx.human || nx.askEnd) awaiting = false; continue; }
    // The wait ends when the human writes or answers, or when the main thread acts again (woken by a hook or a timer); a child agent's work does not end it.
    const resumes = nx.human || nx.askEnd || (nx.th === 0 && nx.act !== false);
    if (awaiting && (resumes || nx.act === false)) { humanWait += gap; if (resumes) awaiting = false; } else if (gap > idleMs) idle += gap; else net += gap;
    if (nx.human || nx.askEnd) awaiting = false;
  }
  return { netMs: net, humanWaitMs: humanWait, idleMs: idle, wallMs: order.length > 0 ? order[order.length - 1].t - order[0].t : 0 };
}

const READERS = { claude: claudeEvents, codex: codexEvents, antigravity: agyEvents };

const sortedCodes = (map) => Object.fromEntries([...map].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)));

const publicCounts = ({ toolCalls, guardRefusals, scriptStops }) => ({ toolCalls, guardRefusals, scriptStops });

/**
 * The counting facts of one session: `format` is claude, codex or antigravity (steps form); `mainRecords` the parsed records of the main transcript and `childRecordSets` one record list per
 * subagent transcript, merged into the net time. `childFile` marks `mainRecords` as a subagent's own file. Answers null for a format that records no tool call (the older Antigravity turn form).
 * `toolCalls`, `guardRefusals`, `scriptStops` and `refusalsByCode` are the main transcript's own; `children` carries the same three counts of the subagent transcripts.
 */
export function countingFacts(format, mainRecords, childRecordSets = [], { childFile = false } = {}) {
  const kind = format === "claude" || format === "codex" ? format : (format === "antigravity" || format === "antigravity-steps") && Array.isArray(mainRecords) && mainRecords.some((record) => isObj(record) && Number.isInteger(record.step_index)) ? "antigravity" : null;
  if (kind === null || !Array.isArray(mainRecords)) return null;
  const state = { calls: new Set(), results: new Set() };
  const own = newCounts();
  const kids = newCounts();
  const events = [...READERS[kind](mainRecords, state, own, childFile)];
  for (const set of childRecordSets) if (Array.isArray(set)) events.push(...READERS[kind](set, state, kids, true));
  return { countingRule: COUNTING_RULE, ...publicCounts(own), refusalsByCode: sortedCodes(own.codes), ...measure(events, COUNTING_IDLE_GAP_MS), children: publicCounts(kids) };
}
