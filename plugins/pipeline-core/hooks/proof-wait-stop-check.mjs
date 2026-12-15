#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * Signature Waiter v2 Stop hook (Claude Code, Codex, Antigravity), gated by `gates.signature_wait` (`auto` default, `off` opt-out):
 *   - Priority 1 (`kind: "final-text"`, Claude and Antigravity): an alive running `proof-wait.mjs` in the current turn whose final assistant text lacks the signing command (and merged test list) blocks ONCE to demand `poNow` verbatim as final text with NO second wait.
 *   - Priority 2 (`kind: "no-wait"`, Claude, Antigravity, Codex): a signing command shown in assistant text without an active/completed wait after it blocks ONCE; BOTH `"status":"proof-present"` AND `"status":"awaiting-signature"` close the wait requirement (zero timeout loops).
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { observeGovernanceScope } from "../lib/governance-scope.mjs";
import { nativeHookSessionId } from "../lib/native-hook-failure-memory.mjs";
import {
  commandText, isProofSubjectSha256, normalizeProofReference, observeProofFile,
  PROOF_WAIT_DEFAULT_SECONDS, proofReferenceKind, proofReferenceProblem,
  proofWaitCommand, readSignatureWaitMode, signCommandForProof,
} from "../lib/signed-proof-wait.mjs";

const MAX_INPUT_BYTES = 1024 * 1024;
const MAX_TRANSCRIPT_BYTES = 4 * 1024 * 1024;
const BLOCKED_LIMIT = 50;
const SESSION_ID = /^[A-Za-z0-9._-]{1,128}$/u;
const RUNNERS = new Set(["claude", "codex", "antigravity"]);

const YIELDED_RUNNING = /\bProcess running with session ID(?:\s+(\d+))?\b|(?:\\{0,3}")chunk_id(?:\\{0,3}")\s*:[^\n]{0,160}?(?:\\{0,3}")session_id(?:\\{0,3}")\s*:\s*(\d+)/u;
const REFUSED_RESULT = /BLOCKED \(guard-|\bGUARD-[A-Z-]+\b|(?:\\{0,3}")status(?:\\{0,3}")\s*:\s*(?:\\{0,3}")refused(?:\\{0,3}")/u;
const DONE_STATUS = /(?:\\{0,3}")status(?:\\{0,3}")\s*:\s*(?:\\{0,3}")(?:proof-present|awaiting-signature)(?:\\{0,3}")/u;
const KEY_DIRECTORY_PROOF_NAME = /^proof-([a-f0-9]{64})\.json$/u;
const CRITICAL_PROOF_KIND = /^critical-([a-z0-9-]+)-proof-/u;
const MERGED_PURPOSE_PATTERN = Object.freeze({
  en: /I tested this result and accept it, and it may be pushed/iu,
  de: /Ich habe (?:dieses|das) Ergebnis getestet und nehme es ab,?\s*(?:und\s+)?es darf gepusht werden/iu,
});
const MERGED_PURPOSE_TEXT = Object.freeze({
  en: "I tested this result and accept it, and it may be pushed.",
  de: "Ich habe dieses Ergebnis getestet und nehme es ab, und es darf gepusht werden.",
});

const SIGN_REQUEST = /\bsign(?:-intent)?\b[^\n]*?--(?:proof-)?request["']?\s+(?:"([^"]+)"|'([^']+)'|(\S+))/gu;
const SIGN_DIGEST = /\bsign(?:-intent)?\b[^\n]*?--intent-sha256["']?\s+["']?([a-f0-9]{64})["']?/gu;
const CRITICAL_KIND = /\b(?:authorize|approve)-critical\b[^\n]*?--kind["']?\s+(?:"([a-z0-9-]+)"|'([a-z0-9-]+)'|([a-z0-9-]+))/gu;
const CRITICAL_PROOF_REF = /scratch[\\/](critical-[a-z0-9-]+-proof-[A-Za-z0-9._-]+\.json)/gu;

export const markerPath = (root, sessionId, runner = "claude") => (runner === "claude"
  ? join(root, ".claude", `.proof-wait-stop-${sessionId}.json`)
  : join(root, "scratch", `.proof-wait-stop-${runner}-${sessionId}.json`));

function stringsOf(value, depth = 0) {
  if (typeof value === "string") return [value];
  if (depth > 6 || value === null || typeof value !== "object") return [];
  return Object.values(value).flatMap((item) => stringsOf(item, depth + 1));
}

function toolResultText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((b) => (b && typeof b === "object" && typeof b.text === "string" ? b.text : "")).join("\n");
}

function splitShellWords(command) {
  if (typeof command !== "string") return [];
  const body = command.replace(/^\s*&\s+/u, "");
  const words = [];
  let cur = "", inTok = false, quote = null;
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (quote !== null) {
      if (quote === "'" && ch === "'" && body[i + 1] === "'") { cur += "'"; i += 1; continue; }
      if (quote === '"' && ch === "\\" && body[i + 1] === '"') { cur += '"'; i += 1; continue; }
      if (ch === quote) { quote = null; continue; }
      cur += ch;
      continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; inTok = true; continue; }
    if (/\s/u.test(ch)) { if (inTok) { words.push(cur); cur = ""; inTok = false; } continue; }
    cur += ch;
    inTok = true;
  }
  if (inTok) words.push(cur);
  return words;
}

function parseProofWaitTarget(command) {
  if (typeof command !== "string" || !command.includes("proof-wait.mjs")) return null;
  const words = splitShellWords(command);
  const idx = words.findIndex((w) => normalizeProofReference(w).split("/").pop()?.toLowerCase() === "proof-wait.mjs");
  if (idx < 0) return null;
  const args = words.slice(idx + 1);
  if (args.includes("--help") || args.includes("-h")) return null;
  let proofPath = null, subjectSha256 = null, hasRoot = false;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === "--proof" && typeof args[i + 1] === "string") { proofPath = normalizeProofReference(args[++i]); continue; }
    if (args[i] === "--subject" && typeof args[i + 1] === "string") { subjectSha256 = args[++i]; continue; }
    if (args[i] === "--root" && typeof args[i + 1] === "string") { hasRoot = true; i += 1; }
  }
  if (proofPath === null || !hasRoot || proofReferenceProblem(proofPath) !== null) return null;
  if (subjectSha256 !== null && !isProofSubjectSha256(subjectSha256)) return null;
  return { proofName: basename(proofPath), proofPath, subjectSha256 };
}

function searchableAssistantText(raw) {
  const vars = new Map();
  for (const line of raw.split(/\r?\n/u)) {
    let m = /^\s*([A-Z][A-Z0-9_]*)='(.*)'\s*$/u.exec(line);
    if (m) { vars.set(`posix:${m[1]}`, m[2].replaceAll("'\\''", "'")); continue; }
    m = /^\s*([A-Z][A-Z0-9_]*)=\$\{([A-Z][A-Z0-9_]*)\}'(.*)'\s*$/u.exec(line);
    if (m && m[1] === m[2]) { vars.set(`posix:${m[1]}`, (vars.get(`posix:${m[1]}`) ?? "") + m[3].replaceAll("'\\''", "'")); continue; }
    m = /^\s*\$([A-Z][A-Z0-9_]*)\s*=\s*'(.*)'\s*$/u.exec(line);
    if (m) { vars.set(`ps:${m[1]}`, m[2].replaceAll("''", "'")); continue; }
    m = /^\s*\$([A-Z][A-Z0-9_]*)\s*\+=\s*'(.*)'\s*$/u.exec(line);
    if (m) { vars.set(`ps:${m[1]}`, (vars.get(`ps:${m[1]}`) ?? "") + m[2].replaceAll("''", "'")); continue; }
    m = /^\s*set\s+"([A-Z][A-Z0-9_]*)=%([A-Z][A-Z0-9_]*)%(.*)"\s*$/iu.exec(line);
    if (m && m[1].toUpperCase() === m[2].toUpperCase()) { const k = `cmd:${m[1].toUpperCase()}`; vars.set(k, (vars.get(k) ?? "") + m[3]); continue; }
    m = /^\s*set\s+"([A-Z][A-Z0-9_]*)=(.*)"\s*$/iu.exec(line);
    if (m) { vars.set(`cmd:${m[1].toUpperCase()}`, m[2]); continue; }
  }
  const joined = raw.replace(/(?:\\|`)\r?\n\s*/gu, " ");
  return vars.size === 0 ? joined : `${joined}\n${[...vars.values()].join("\n")}`;
}

function mergedTestListTokens(root, proofPath) {
  const name = basename(proofPath);
  if (!name.startsWith("acceptance-push-proof-")) return null;
  try {
    const req = JSON.parse(readFileSync(join(root, "scratch", name.replace("proof-", "request-")), "utf8"));
    const acc = req?.subject?.acceptance;
    if (req?.schema !== "pipeline.feature-acceptance-push-request.v1" || typeof acc?.start?.path !== "string" || !Array.isArray(acc?.criteria?.ids)) {
      return { start: null, ids: [], purpose: null };
    }
    return { start: acc.start.path, ids: acc.criteria.ids.filter((id) => typeof id === "string"), lang: req.language ?? null, purpose: MERGED_PURPOSE_PATTERN[req.language] ?? null };
  } catch { return { start: null, ids: [], lang: null, purpose: null }; }
}

function missingTestListItems(text, tokens) {
  if (tokens === null) return [];
  const missing = [];
  if (tokens.start && !text.includes(tokens.start)) missing.push(`start path (${tokens.start})`);
  const absentIds = tokens.ids.filter((id) => !text.includes(id));
  if (absentIds.length > 0) missing.push(`criterion id(s) (${absentIds.join(", ")})`);
  if (tokens.purpose !== null && !tokens.purpose.test(text.replace(/\s+/gu, " "))) missing.push(`purpose sentence ("${MERGED_PURPOSE_TEXT[tokens.lang] ?? MERGED_PURPOSE_TEXT.en}")`);
  return missing;
}
const testListShown = (text, tokens) => missingTestListItems(text, tokens).length === 0;

const siblingRequestName = (name) => (name.includes("proof-") ? name.replace("proof-", "request-") : (name.endsWith("-proof.json") ? name.replace(/-proof\.json$/u, "-request.json") : null));

function assistantTextShowsSigningCommand(text, proofPath, tokens = null) {
  const haystack = searchableAssistantText(text);
  if (!haystack.includes("po-human-approval.mjs")) return false;
  if (tokens !== null && !testListShown(haystack, tokens)) return false;
  const name = basename(proofPath);
  if (proofReferenceKind(proofPath) === "key-directory") {
    const intent = KEY_DIRECTORY_PROOF_NAME.exec(name)?.[1] ?? null;
    return intent !== null && /\bsign(?:-intent)?\b/u.test(haystack) && haystack.includes(intent);
  }
  if (name.startsWith("critical-")) {
    if (!/\b(?:authorize|approve)-critical\b/u.test(haystack)) return false;
    const criticalKind = CRITICAL_PROOF_KIND.exec(name)?.[1] ?? null;
    return criticalKind === null || haystack.includes(criticalKind);
  }
  if (!/\bsign(?:-intent)?\b/u.test(haystack)) return false;
  const req = siblingRequestName(name);
  return (req !== null && haystack.includes(req)) || haystack.includes(name);
}

function codexCallDetails(args) {
  if (typeof args !== "string") return { command: "", sessionId: null, isWriteStdin: false };
  try {
    const p = JSON.parse(args);
    const v = p?.command ?? p?.cmd;
    return { command: Array.isArray(v) ? v.map((x) => String(x ?? "")).join(" ") : (typeof v === "string" ? v : ""), sessionId: p?.session_id != null ? String(p.session_id) : null, isWriteStdin: false };
  } catch {
    const sid = /write_stdin\s*\(\s*\{[^}]*\bsession_id\s*:\s*["'`]?(\d+)["'`]?/u.exec(args)?.[1] ?? null;
    const cmdMatch = /\b(?:cmd|command)\s*:\s*([`"'])([^\n]*?proof-wait\.mjs[^\n]*?)\1/u.exec(args);
    return { command: cmdMatch ? cmdMatch[2] : args, sessionId: sid, isWriteStdin: sid !== null };
  }
}

function eventsFromRecord(runner, record, index) {
  if (record === null || typeof record !== "object") return [];
  if (runner === "codex") {
    const p = record.payload;
    if (record.type !== "response_item" || p === null || typeof p !== "object") return [];
    if (p.type === "message" && p.role === "user") return [{ type: "turn_start" }];
    if (p.type === "message" && p.role === "assistant") {
      return (Array.isArray(p.content) ? p.content : []).filter((part) => typeof part?.text === "string").map((part) => ({ type: "assistant_text", text: part.text }));
    }
    if (p.type === "function_call" || p.type === "custom_tool_call") {
      const { command, sessionId, isWriteStdin } = codexCallDetails(p.arguments ?? p.input);
      return [{ type: "tool_call", id: String(p.call_id ?? `cx-${index}`), name: isWriteStdin ? "write_stdin" : String(p.name ?? ""), command, sessionId }];
    }
    if (p.type === "function_call_output" || p.type === "custom_tool_call_output") {
      return [{ type: "tool_result", id: String(p.call_id ?? ""), text: typeof p.output === "string" ? p.output : toolResultText(p.output?.content ?? p.output), isError: false }];
    }
    return [];
  }
  if (runner === "antigravity") {
    if (record.type === "USER_INPUT") return [{ type: "turn_start" }];
    if (record.type === "PLANNER_RESPONSE") {
      const out = [];
      if (typeof record.content === "string" && record.content !== "") out.push({ type: "assistant_text", text: record.content });
      (Array.isArray(record.tool_calls) ? record.tool_calls : []).forEach((call, ci) => {
        if (!call || typeof call !== "object") return;
        const cmd = call.args && typeof call.args === "object" ? String(call.args.CommandLine ?? call.args.command ?? "") : "";
        out.push({ type: "tool_call", id: String(call.id ?? `ag-${index}-${ci}`), name: String(call.name ?? ""), command: cmd, agyCall: true });
      });
      return out;
    }
    if (record.type === "GENERIC") {
      const text = [record.error, record.content].filter((v) => typeof v === "string").join("\n");
      return [{ type: "tool_result", id: null, text, isError: typeof record.error === "string" && record.error.trim() !== "", agyResult: true }];
    }
    const waitText = stringsOf(record).find((v) => v.includes("proof-wait.mjs"));
    return waitText === undefined ? [] : [{ type: "tool_call", id: `ag-${index}`, name: String(record.type ?? "RUN_COMMAND"), command: waitText, agyCall: true }];
  }
  const msg = record.message;
  if (!msg || typeof msg !== "object") return [];
  if (record.type === "user") {
    const blocks = Array.isArray(msg.content) ? msg.content.filter((b) => b && typeof b === "object") : [];
    const results = blocks.filter((b) => b.type === "tool_result");
    if (record.isMeta !== true && results.length === 0 && (typeof msg.content === "string" || blocks.length > 0)) return [{ type: "turn_start" }];
    return results.map((b) => ({ type: "tool_result", id: b.tool_use_id ?? null, text: toolResultText(b.content), isError: b.is_error === true }));
  }
  if (record.type !== "assistant" || msg.model === "<synthetic>") return [];
  if (typeof msg.content === "string") return [{ type: "assistant_text", text: msg.content }];
  if (!Array.isArray(msg.content)) return [];
  return msg.content.flatMap((b) => {
    if (b?.type === "text" && typeof b.text === "string") return [{ type: "assistant_text", text: b.text }];
    if (b?.type === "tool_use") return [{ type: "tool_call", id: b.id ?? null, name: b.name ?? "", command: typeof b.input?.command === "string" ? b.input.command : "" }];
    return [];
  });
}

function readTranscriptEvents(transcriptPath, runner) {
  if (typeof transcriptPath !== "string" || transcriptPath === "" || transcriptPath.includes("\0") || !existsSync(transcriptPath)) return null;
  try {
    const raw = readFileSync(transcriptPath, "utf8");
    const sliced = raw.length > MAX_TRANSCRIPT_BYTES ? raw.slice(Math.max(0, raw.indexOf("\n", raw.length - MAX_TRANSCRIPT_BYTES) + 1)) : raw;
    const events = [];
    sliced.split(/\r?\n/u).forEach((line, index) => {
      const trimmed = line.trim();
      if (trimmed !== "") { try { events.push(...eventsFromRecord(runner, JSON.parse(trimmed), index)); } catch { /* skip */ } }
    });
    return events;
  } catch { return null; }
}

function analyzeFinalText(events, root, runner) {
  if (runner !== "claude" && runner !== "antigravity") return { runningNames: new Set(), entries: [] };
  const lastTurnStart = events.findLastIndex((ev) => ev.type === "turn_start");
  const turn = lastTurnStart >= 0 ? events.slice(lastTurnStart + 1) : events;
  const lastToolIdx = turn.findLastIndex((ev) => ev.type === "tool_call" || ev.type === "tool_result");
  const finalTexts = turn.slice(lastToolIdx + 1).filter((ev) => ev.type === "assistant_text").map((ev) => ev.text);
  const agyPaired = new Map(), agyQueue = [];
  turn.forEach((ev, idx) => { if (ev.agyCall) agyQueue.push(idx); else if (ev.agyResult && agyQueue.length > 0) agyPaired.set(agyQueue.shift(), ev); });
  const running = new Map();
  turn.forEach((ev, idx) => {
    if (ev.type !== "tool_call") return;
    const target = parseProofWaitTarget(ev.command);
    if (target === null || running.has(target.proofPath)) return;
    let alive = true;
    const ownAgy = agyPaired.get(idx);
    if (ownAgy && (ownAgy.isError || REFUSED_RESULT.test(ownAgy.text))) alive = false;
    for (const later of turn.slice(idx + 1)) {
      if (later.type !== "tool_result") continue;
      if (!later.agyResult && later.id === ev.id && (later.isError || REFUSED_RESULT.test(later.text))) alive = false;
      if (DONE_STATUS.test(later.text) && later.text.includes(target.proofName)) alive = false;
    }
    if (alive && observeProofFile(root, target.proofPath, target.subjectSha256).state !== "present") running.set(target.proofPath, target);
  });
  const runningNames = new Set([...running.values()].map((t) => t.proofName));
  const entries = [];
  for (const t of running.values()) {
    const tokens = mergedTestListTokens(root, t.proofPath);
    if (finalTexts.some((txt) => assistantTextShowsSigningCommand(txt, t.proofPath, tokens))) continue;
    const withCmd = finalTexts.find((txt) => assistantTextShowsSigningCommand(txt, t.proofPath, null));
    const missingTestList = withCmd !== undefined ? missingTestListItems(searchableAssistantText(withCmd), tokens) : null;
    entries.push({ kind: "final-text", proofName: t.proofName, proofPath: t.proofPath, blockKey: `final-text:${t.proofName}`, ...(missingTestList && missingTestList.length > 0 ? { missingTestList } : {}) });
  }
  return { runningNames, entries };
}

function pendingSigningWithoutWait(events, root, runner, runningNames) {
  const proofs = new Map(), waitIds = new Map(), preWaits = new Map(), preWaitIds = new Map(), writeStdinSessions = new Map(), yieldedSessions = new Map(), agyQueue = [];
  const completedProofs = new Set(), completedCriticalKinds = new Set();
  const markCompleted = (name, criticalKind) => {
    if (typeof name === "string" && name.endsWith(".json")) completedProofs.add(name);
    if (criticalKind !== null && criticalKind !== undefined) completedCriticalKinds.add(criticalKind);
  };
  const show = (proofName, proofPath, criticalKind = null) => {
    if (completedProofs.has(proofName)) return;
    if (proofPath === null && criticalKind !== null && completedCriticalKinds.has(criticalKind)) return;
    if (proofs.get(proofName)?.state === "waited") return;
    if (proofPath === null && criticalKind !== null && [...proofs.values()].some((e) => e.criticalKind === criticalKind && e.state === "waited")) return;
    let matchedKey = preWaits.has(proofName) ? proofName : null;
    if (matchedKey === null && proofPath === null && criticalKind !== null) {
      for (const [k, v] of preWaits.entries()) {
        if (v.criticalKind === criticalKind) { matchedKey = k; break; }
      }
    }
    const pre = matchedKey !== null ? preWaits.get(matchedKey) : undefined;
    if (pre !== undefined && pre.confirmed) {
      preWaits.delete(matchedKey);
      proofs.set(matchedKey, { proofName: matchedKey, proofPath: pre.proofPath ?? proofPath, criticalKind, state: "waited", waitId: pre.waitId });
      if (pre.waitId) waitIds.set(pre.waitId, matchedKey);
      return;
    }
    proofs.set(proofName, { proofName, proofPath, criticalKind, state: "shown", waitId: null });
  };
  for (const ev of events) {
    if (ev.type === "turn_start") {
      preWaits.clear();
      preWaitIds.clear();
      completedCriticalKinds.clear();
      continue;
    }
    if (ev.type === "assistant_text") {
      const haystack = searchableAssistantText(ev.text);
      if (!haystack.includes("po-human-approval.mjs")) continue;
      for (const m of haystack.matchAll(SIGN_REQUEST)) {
        const name = basename(normalizeProofReference(m[1] ?? m[2] ?? m[3]));
        if (/^[A-Za-z0-9._-]*request-[A-Za-z0-9._-]+\.json$/u.test(name)) { const pn = name.replace("request-", "proof-"); show(pn, `scratch/${pn}`); }
      }
      for (const m of haystack.matchAll(SIGN_DIGEST)) show(`proof-${m[1]}.json`, null);
      if (/\b(?:authorize|approve)-critical\b/u.test(haystack)) {
        const covered = new Set();
        for (const m of haystack.matchAll(CRITICAL_PROOF_REF)) {
          const kind = CRITICAL_PROOF_KIND.exec(m[1])?.[1] ?? null;
          if (kind !== null) covered.add(kind);
          show(m[1], `scratch/${m[1]}`, kind);
        }
        for (const m of haystack.matchAll(CRITICAL_KIND)) {
          const kind = m[1] ?? m[2] ?? m[3];
          if (!covered.has(kind)) show(`critical-${kind}-proof`, null, kind);
        }
      }
      continue;
    }
    if (ev.type === "tool_call") {
      if (ev.name === "write_stdin" && ev.sessionId !== null) writeStdinSessions.set(ev.id, ev.sessionId);
      const target = parseProofWaitTarget(ev.command);
      if (target !== null) {
        let entry = proofs.get(target.proofName);
        if (entry === undefined) {
          const kind = CRITICAL_PROOF_KIND.exec(target.proofName)?.[1] ?? null;
          const generic = kind !== null ? proofs.get(`critical-${kind}-proof`) : undefined;
          if (generic !== undefined) {
            proofs.delete(generic.proofName);
            entry = { proofName: target.proofName, proofPath: target.proofPath, criticalKind: kind, state: generic.state, waitId: null };
            proofs.set(target.proofName, entry);
          }
        }
        if (entry !== undefined) { entry.state = "waited"; entry.waitId = ev.id ?? null; if (ev.id) waitIds.set(ev.id, entry.proofName); }
        else {
          const kind = CRITICAL_PROOF_KIND.exec(target.proofName)?.[1] ?? null;
          preWaits.set(target.proofName, { waitId: ev.id ?? null, criticalKind: kind, proofPath: target.proofPath, confirmed: runner !== "codex" });
          if (ev.id) preWaitIds.set(ev.id, target.proofName);
        }
        if (ev.agyCall) agyQueue.push(entry?.proofName ?? target.proofName);
      } else if (ev.agyCall) agyQueue.push(null);
      continue;
    }
    if (ev.type === "tool_result") {
      if (DONE_STATUS.test(ev.text)) {
        const stdinProof = ev.id ? yieldedSessions.get(writeStdinSessions.get(ev.id)) : undefined;
        for (const [name, entry] of [...proofs.entries()]) {
          if (ev.text.includes(name) || (entry.criticalKind !== null && ev.text.includes(`critical-${entry.criticalKind}-proof-`)) || stdinProof === name) {
            proofs.delete(name);
            markCompleted(name, entry.criticalKind);
          }
        }
        for (const [name, pre] of [...preWaits.entries()]) {
          if (ev.text.includes(name) || (pre.criticalKind !== null && ev.text.includes(`critical-${pre.criticalKind}-proof-`))) {
            preWaits.delete(name);
            markCompleted(name, pre.criticalKind);
          }
        }
        if (ev.agyResult && agyQueue.length > 0) agyQueue.shift();
        continue;
      }
      const yieldMatch = runner === "codex" ? YIELDED_RUNNING.exec(ev.text) : null;
      if (yieldMatch !== null) {
        const preName = preWaitIds.get(ev.id);
        if (preName !== undefined) preWaits.delete(preName);
        const name = waitIds.get(ev.id) ?? yieldedSessions.get(writeStdinSessions.get(ev.id));
        const entry = name ? proofs.get(name) : undefined;
        if (entry !== undefined) {
          const yieldedSid = yieldMatch[1] ?? yieldMatch[2];
          if (yieldedSid) yieldedSessions.set(yieldedSid, name);
          if (entry.waitId === ev.id || writeStdinSessions.has(ev.id)) { entry.state = "shown"; entry.waitId = null; }
        }
        continue;
      }
      if (ev.agyResult) {
        const name = agyQueue.shift();
        if (name && (ev.isError || REFUSED_RESULT.test(ev.text))) preWaits.delete(name);
        const entry = name ? proofs.get(name) : undefined;
        if (entry !== undefined && (ev.isError || REFUSED_RESULT.test(ev.text))) { entry.state = "shown"; entry.waitId = null; }
        continue;
      }
      const preName = preWaitIds.get(ev.id);
      if (preName !== undefined) {
        if (ev.isError || REFUSED_RESULT.test(ev.text)) preWaits.delete(preName);
        else if (runner === "codex" && preWaits.has(preName)) preWaits.get(preName).confirmed = true;
      }
      const entry = proofs.get(waitIds.get(ev.id));
      if (entry !== undefined && entry.waitId === ev.id && (ev.isError || REFUSED_RESULT.test(ev.text))) { entry.state = "shown"; entry.waitId = null; }
    }
  }
  const runningCriticalKinds = new Set([...runningNames].map((n) => CRITICAL_PROOF_KIND.exec(n)?.[1]).filter(Boolean));
  return [...proofs.values()]
    .filter((e) => e.state === "shown" && !runningNames.has(e.proofName) && !(e.proofPath === null && e.criticalKind !== null && runningCriticalKinds.has(e.criticalKind)))
    .filter((e) => e.proofPath === null || observeProofFile(root, e.proofPath).state !== "present")
    .map((e) => ({ kind: "no-wait", proofName: e.proofName, proofPath: e.proofPath, blockKey: e.proofName }));
}

function readMarker(path) {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    return Array.isArray(parsed?.blocked) ? parsed.blocked.filter((k) => typeof k === "string").slice(-BLOCKED_LIMIT) : [];
  } catch { return []; }
}

function writeMarker(path, blocked) {
  try {
    if (!existsSync(dirname(path))) mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${JSON.stringify({ blocked: blocked.slice(-BLOCKED_LIMIT) }, null, 2)}\n`);
    return true;
  } catch { return false; }
}

export function blockReason(entry, root, runner = "claude") {
  if (entry.kind === "final-text") {
    const sign = entry.proofPath === null ? null : signCommandForProof(root, entry.proofPath);
    if (Array.isArray(entry.missingTestList) && entry.missingTestList.length > 0) {
      return `Pipeline: the wait for ${entry.proofName} is running; your final message carries the signing command, but the required merged acceptance test list is incomplete (missing: ${entry.missingTestList.join("; ")}). `
        + `Include the verbatim testList lines together with awaitSignature.poNow as the final text of your message with no tool call after it${sign === null ? "" : `: ${commandText(sign)}`}; do not start a second wait, the first keeps running. This is said once for this proof.`;
    }
    return `Pipeline: the wait for ${entry.proofName} is running, but your final message does not carry the signing command. The PO reliably sees only the final text of a turn (text before a tool call is folded or hidden), so they would not find the command. `
      + `Ending the turn now is wrong: write the poNow sentence verbatim (awaitSignature.poNow), INCLUDING its command lines, as the final text of your message with no tool call after it${sign === null ? "" : `: ${commandText(sign)}`}; do not start a second wait, the first keeps running. This is said once for this proof.`;
  }
  const wait = entry.proofPath === null
    ? `the identical wait for ${entry.proofName} that the signing step printed (awaitSignature.waitAction), with --root and --proof set as printed`
    : commandText(proofWaitCommand(root, entry.proofPath));
  const shown = `Pipeline: you showed the PO the signing command for ${entry.proofName} but started no wait for it after that, so the PO would have to come back and say "done" before anything continues. Ending the turn now is wrong: start the wait now, in this same turn, `;
  const yieldMs = (PROOF_WAIT_DEFAULT_SECONDS + 30) * 1000;
  if (runner === "codex") {
    return `${shown}as ONE foreground exec_command (Codex has no background mode) with yield_time_ms >= ${yieldMs}, or poll its session with write_stdin until the output holds status proof-present or awaiting-signature: ${wait}. A wait that only yielded dies with the turn; never end the turn while a proof is awaited. This is said once for this proof.`;
  }
  if (runner === "antigravity") {
    const sign = entry.proofPath === null ? null : signCommandForProof(root, entry.proofPath);
    const again = sign === null ? "" : ` The PO sees only your final message: once the wait has started, repeat the signing command in it, as the last text with no tool call after it: ${commandText(sign)}`;
    return `${shown}via run_command with WaitMsBeforeAsync: 500: ${wait}. Then end the turn.${again} This is said once for this proof.`;
  }
  return `${shown}as a background shell call (run_in_background: true): ${wait}. Then end the turn. This is said once for this proof.`;
}

function pendingProofs({ input, root, runner, env = process.env }) {
  if (readSignatureWaitMode(root, { env }).mode === "off") return [];
  const transcriptPath = input?.transcript_path ?? (typeof input?.artifactDirectoryPath === "string" ? join(input.artifactDirectoryPath, ".system_generated", "logs", "transcript.jsonl") : undefined);
  const events = readTranscriptEvents(transcriptPath, runner);
  if (events === null) return [];
  const { runningNames, entries } = analyzeFinalText(events, root, runner);
  return [...entries, ...pendingSigningWithoutWait(events, root, runner, runningNames)];
}

const blockKey = (entry) => entry.blockKey ?? entry.proofName;

/** Pure decision: blocks once per pending proof under `gates.signature_wait: auto`, null under `off` or `stop_hook_active`. */
export function decideStop({ input, root, blocked = [], runner = "claude", env = process.env } = {}) {
  if (input?.stop_hook_active === true) return null;
  if (readSignatureWaitMode(root, { env }).mode === "off") return null;
  const entry = pendingProofs({ input, root, runner, env }).find((candidate) => !blocked.includes(blockKey(candidate)));
  return entry === undefined ? null : { entry, reason: blockReason(entry, root, runner) };
}

async function readInput() {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > MAX_INPUT_BYTES) return {};
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return {}; }
}

if (isDirectInvocation(import.meta.url)) {
  try {
    const input = await readInput();
    const root = [input?.cwd, process.env.CLAUDE_PROJECT_DIR].find((v) => typeof v === "string" && v.trim() !== "") ?? process.cwd();
    const runnerArg = process.argv[process.argv.indexOf("--runner") + 1];
    const runner = process.argv.includes("--runner") && RUNNERS.has(runnerArg) ? runnerArg : "claude";
    const sessionVal = runner === "claude" ? input?.session_id : nativeHookSessionId(input, {});
    const sessionId = typeof sessionVal === "string" && SESSION_ID.test(sessionVal) ? sessionVal : null;
    if (sessionId !== null && observeGovernanceScope({ rootDir: root }).requiresEnforcement) {
      const marker = markerPath(root, sessionId, runner);
      const blocked = readMarker(marker);
      const decided = decideStop({ input, root, blocked, runner });
      if (decided !== null && writeMarker(marker, [...blocked, blockKey(decided.entry)])) {
        process.stdout.write(`${JSON.stringify({ decision: "block", reason: decided.reason })}\n`);
        process.exit(0);
      }
      if (decided === null && blocked.length > 0 && input?.stop_hook_active !== true && pendingProofs({ input, root, runner }).length === 0) rmSync(marker, { force: true });
    }
  } catch { /* fail-open */ }
  process.stdout.write("{}\n");
  process.exit(0);
}
