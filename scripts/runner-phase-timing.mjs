// runner-phase-timing.mjs — net working time per lifecycle phase of one recorded greenfield run.
//
// Purpose: compare runners (Claude Code, Codex, Antigravity) on the same course without the PO's waiting
// time. Reads the raw session transcripts of the main session and its subagents, orders every event by
// time and classifies each gap between two events of one transcript:
//   po-wait   the gap ends at a human message or at the answer of a question tool;
//   sig-wait  the gap (> 20 s) ends at the result or background notice of a proof-wait call, or at a Codex
//             write_stdin poll of a running proof-wait session;
//   idle      a subagent gap over 15 minutes;
//   active    everything else, attributed to the step that ends the gap (model, subagent, pipeline-script,
//             test-verify-scan, git, read-search, edit-write, doc-lookup, compaction, background-notice).
// A tool result that carries a guard refusal or a non-zero exit counts as a refusal; its "refusal loop" is
// the refused step's own gap plus the model gaps up to the next successful tool result (at most 12 steps).
// Subagent time runs in parallel to the main session: it is reported separately and never added to the
// main session's active time (the main session's wait for a subagent is part of its own active time).
//
// Usage (from the repository root; the transcripts live outside the repository, a node script reads them):
//   node scripts/runner-phase-timing.mjs measure <claude|codex|agy> <spec.json>
//   node scripts/runner-phase-timing.mjs markers <claude|codex|agy> <main-transcript>   (phase boundary hints)
//   node scripts/runner-phase-timing.mjs top <claude|codex|agy> <main-transcript> [n]   (largest gaps)
// spec.json (keep it in scratch/, it names private paths):
//   { "main": [transcript...], "subs": [transcript...] | "subsDir": "<dir of *.jsonl>",
//     "guardians": [Codex approval-review rollouts, optional],
//     "phases": [{ "name": "1 Onboarding", "end": "<ISO>" }, ...] }   (the last end is the run end)
// Transcript shapes: Claude Code session .jsonl (+ <session>/subagents/*.jsonl); Codex rollout .jsonl
// (decompressed); Antigravity brain <id>/.system_generated/logs/transcript.jsonl.
// Output: a table per phase on stdout. Read-only: writes nothing.
// Measured first for the three greenfield runs of 2026-11-27
// (specs/sprint-alfred-epic/plans/c68/runner-timing-2026-11-27.md).
import { readFileSync, readdirSync } from "node:fs";

const [mode, runner, arg] = process.argv.slice(2);
const PROOF = /proof-wait|wait-for-proof|proofwait/i;
const QUESTION = /^(AskUserQuestion|request_user_input|ask_user)$/;
if (!["measure", "markers", "top"].includes(mode) || !["claude", "codex", "agy"].includes(runner) || !arg) {
  console.error("usage: node scripts/runner-phase-timing.mjs measure|markers|top <claude|codex|agy> <spec.json|transcript> [n]");
  process.exit(2);
}

function readLines(f) { return readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); }
const str = (v) => typeof v === "string" ? v : JSON.stringify(v ?? "");

// --- normalize: [{t(ms), kind: human|model|result|system|call, text, callId, name, bg, err}]
function claudeEvents(file) {
  const ev = [];
  for (const o of readLines(file)) {
    const t = Date.parse(o.timestamp ?? ""); if (!t) continue;
    const c = o.message?.content;
    if (o.type === "queue-operation" && o.operation === "enqueue") {
      const link = str(o.content).match(/<tool-use-id>([^<]+)<\/tool-use-id>/)?.[1];
      if (link) ev.push({ t, kind: "system", text: "background notice", link });
      continue;
    }
    if (o.type === "assistant") {
      for (const b of Array.isArray(c) ? c : []) {
        if (b.type === "tool_use") ev.push({ t, kind: "call", name: b.name, text: b.name + " " + str(b.input?.command ?? b.input?.description ?? b.input?.subagent_type ?? b.input?.file_path ?? b.input?.pattern ?? ""), callId: b.id, bg: !!b.input?.run_in_background });
        else ev.push({ t, kind: "model", text: "" });
      }
    } else if (o.type === "user") {
      if (Array.isArray(c) && c.some((b) => b.type === "tool_result")) {
        for (const b of c.filter((x) => x.type === "tool_result")) ev.push({ t, kind: "result", callId: b.tool_use_id, text: str(b.content).slice(0, 4000), err: !!b.is_error });
      } else {
        const text = typeof c === "string" ? c : (Array.isArray(c) ? c.map((b) => b.text ?? "").join(" ") : "");
        if (/^\s*<task-notification>/.test(text)) continue;
        const human = !o.isMeta && !/^\s*</.test(text) && !/^This session is being continued/.test(text) && !/^\s*\[Request interrupted/.test(text) && text.trim().length > 0 && !o.isSidechain;
        ev.push({ t, kind: human ? "human" : "system", text: text.slice(0, 4000) });
      }
    }
  }
  return ev;
}
function codexEvents(file) {
  const ev = [];
  for (const o of readLines(file)) {
    const t = Date.parse(o.timestamp ?? ""); if (!t) continue;
    const p = o.payload ?? {};
    if (o.type === "response_item" && p.type === "message" && p.role === "user") {
      const text = (p.content ?? []).map((c) => c.text ?? "").join(" ");
      ev.push({ t, kind: /^\s*(<|#|pipeline-core:)/.test(text) ? "system" : "human", text: text.slice(0, 2000) });
    }
    else if (o.type === "response_item" && (p.type === "function_call" || p.type === "custom_tool_call")) {
      let a = p.arguments ?? p.input; try { a = JSON.parse(a); } catch {}
      const cmd = str(a?.cmd ?? a?.command ?? a?.message ?? a);
      ev.push({ t, kind: "call", name: p.name, text: p.name + " " + cmd, callId: p.call_id, session: a?.session_id });
    } else if (o.type === "response_item" && (p.type === "function_call_output" || p.type === "custom_tool_call_output")) {
      const out = str(p.output);
      ev.push({ t, kind: "result", callId: p.call_id, text: out.slice(0, 4000), err: /exited with code [1-9]|Exit code: [1-9]|"exit_code":\s*[1-9]/.test(out) });
    } else if (o.type === "response_item" && (p.type === "message" && p.role === "assistant" || p.type === "reasoning")) ev.push({ t, kind: "model", text: "" });
  }
  return ev;
}
function agyEvents(file) {
  const ev = []; let pending = []; const bg2call = new Map();
  for (const o of readLines(file)) {
    const t = Date.parse(o.created_at ?? ""); if (!t) continue;
    if (o.type === "USER_INPUT") { ev.push({ t, kind: o.source === "USER_EXPLICIT" ? "human" : "system", text: str(o.content).slice(0, 2000) }); continue; }
    if (o.type === "PLANNER_RESPONSE") {
      ev.push({ t, kind: "model", text: "" });
      pending = (o.tool_calls ?? []).map((c, i) => { const id = `${o.step_index}:${i}`; const text = c.name + " " + str(c.args?.CommandLine ?? c.args?.command ?? c.args?.TargetFile ?? c.args?.AbsolutePath ?? c.args?.Path ?? c.args ?? "").slice(0, 600); ev.push({ t, kind: "call", name: c.name, text, callId: id }); return id; });
      continue;
    }
    if (o.type === "SYSTEM_MESSAGE") {
      const text = str(o.content);
      if (/injected by a PreInvocation hook|Reminder: work efficiently/.test(text.slice(0, 400))) continue;
      const done = text.match(/Task id \\?"([^"\\]+)\\?" finished/)?.[1];
      ev.push({ t, kind: "system", text: text.slice(0, 3000), link: done ? bg2call.get(done) : undefined });
      continue;
    }
    const content = str(o.content);
    const m = content.match(/Completed At: (\S+)/);
    const tc = m ? Date.parse(m[1]) || t : t;
    const bgId = content.match(/background task with task id: (\S+)/)?.[1];
    const callId = pending.shift();
    if (bgId && callId) bg2call.set(bgId, callId);
    ev.push({ t: tc, kind: "result", callId, text: content.slice(0, 4000), err: o.status === "ERROR" || /BLOCKED|GUARD-[A-Z]/.test(content.slice(0, 1500)), bgId });
  }
  return ev.sort((a, b) => a.t - b.t);
}
const reader = { claude: claudeEvents, codex: codexEvents, agy: agyEvents }[runner];

function category(text = "") {
  if (/^(Agent|Task|TaskOutput|SendMessage|spawn_agent|wait_agent|wait|send_input|close_agent|invoke_subagent|send_message|resume_agent)\b/.test(text) || /wait-host-commit|antigravity-native-dispatch|native-goldfish/.test(text)) return "subagent";
  if (PROOF.test(text)) return "signature-wait";
  if (/--help\b|[\\/](skills|references|templates|docs)[\\/][^\s"]*\.md|SKILL\.md|^Skill\b|^ToolSearch\b/.test(text)) return "doc-lookup";
  if (/node --test|run-parallel|test-in\.mjs|verify-evidence-producer|security-scan|gitleaks|semgrep|npm (run )?test|playwright|vitest|build-offline/.test(text)) return "test-verify-scan";
  const s = text.match(/([A-Za-z0-9._-]+)\.mjs/);
  if (s && /pipeline-core|agy-runner-view|plugin|\.agent-pipeline|scripts[\\/]/.test(text)) return "pipeline-script";
  if (/^(run_command|exec_command|Bash|shell)\s+\W*git\b|\bgit (commit|add|status|log|diff|rev-parse|show|push|worktree|checkout)/.test(text)) return "git";
  if (/^(Read|Grep|Glob|view_file|read_file|grep_search|find_by_name|list_dir|view_file_outline|codebase_search|read_url)\b/.test(text) || /^(run_command|exec_command|Bash|shell)\s+\W*(rg|cat|ls|sed|head|tail|find|wc)\b/.test(text)) return "read-search";
  if (/^(Edit|Write|MultiEdit|write_to_file|replace_file_content|multi_replace_file_content|apply_patch|edit_file|write_file)\b/.test(text)) return "edit-write";
  if (s) return "other-script";
  return "other";
}
function scriptName(text = "") {
  const m = text.match(/([A-Za-z0-9._-]+)\.mjs["']?\s+([a-z][a-z-]{2,40})?/);
  return m ? m[1] + (m[2] && !m[2].startsWith("-") ? " " + m[2] : "") : (text.split(/\s+/).slice(0, 2).join(" ").slice(0, 40));
}

function gaps(ev, isMain) {
  ev.sort((a, b) => a.t - b.t);
  const calls = new Map();
  const REFUSAL = /BLOCKED \(|\bGUARD-[A-Z][A-Z0-9-]+|"ok":\s*false|"status":\s*"(refused|blocked|failed|error)"|exited with code [1-9]|Exit code:? [1-9]|<tool_use_error>/;
  const out = [];
  for (let i = 0; i < ev.length; i++) {
    const e = ev[i];
    if (e.kind === "call") calls.set(e.callId, e);
    if (e.kind === "result") {
      const c = calls.get(e.callId);
      const sid = e.text.match(/session ID (\d+)/)?.[1]; if (sid && c) c.sessionOut = Number(sid);
      if (c && /^write_stdin/.test(c.text) && c.session) { const owner = [...calls.values()].find((x) => x.sessionOut === c.session); if (owner && PROOF.test(owner.text)) e.proofPoll = true; }
      if (!e.err && REFUSAL.test(e.text.slice(0, 2500))) e.err = true;
    }
    if (i === 0) continue;
    const p = ev[i - 1]; const g = e.t - p.t; if (g <= 0) continue;
    const c = e.kind === "result" ? calls.get(e.callId) : e.kind === "system" && e.link ? calls.get(e.link) : null;
    const bgResultOnly = e.kind === "result" && c && /running in background|background task with task id/i.test(e.text);
    let cls;
    if (e.kind === "human") cls = "po-wait";
    else if (c && QUESTION.test(c.name ?? "")) cls = "po-wait";
    else if (c && !bgResultOnly && (PROOF.test(c.text) || e.proofPoll) && g > 20000) cls = "sig-wait";
    else if (!isMain && g > 15 * 60000) cls = "idle";
    else cls = "active";
    const cat = cls !== "active" ? cls : e.kind === "system" && /^This session is being continued/.test(e.text) ? "compaction" : e.kind === "model" || e.kind === "call" ? "model" : e.kind === "system" && /Subagent hand-back|agent-message from|sender=[0-9a-f]{8}-[0-9a-f-]{27}\s/.test(e.text) ? "subagent (bg)" : c ? category(c.text) + (e.kind === "system" ? " (bg)" : "") : e.kind === "system" ? "background-notice" : "other";
    const code = e.err ? (e.text.match(/\b(GUARD-[A-Z0-9-]+|[A-Z]{2,8}-[A-Z0-9]+(?:-[A-Z0-9]+){0,5})\b/)?.[0] ?? "error") : "";
    out.push({ t0: p.t, t1: e.t, ms: g, cls, cat, script: c ? scriptName(c.text) : "", err: !!e.err, code });
  }
  return out;
}

const clip = (s) => String(s).replace(/\s+/g, " ").replace(/\/(home|Users|mnt)\/[^\s"']+/g, "<path>").replace(/[A-Za-z]:\\+[^\s"']+/g, "<path>").slice(0, 150);
if (mode === "top") {
  const ev = reader(arg).sort((a, b) => a.t - b.t);
  const byEnd = new Map(gaps(ev, true).map((g) => [g.t1, g]));
  const list = ev.map((e, i) => i ? { e, g: e.t - ev[i - 1].t } : null).filter(Boolean).sort((a, b) => b.g - a.g).slice(0, Number(process.argv[5] ?? 25));
  for (const { e, g } of list) { const x = byEnd.get(e.t); console.log(`${(g / 60000).toFixed(1)}m end ${new Date(e.t).toISOString().slice(11, 19)} ${e.kind} cls=${x?.cls} cat=${x?.cat} ${clip(e.text)}`); }
} else if (mode === "markers") {
  const ev = reader(arg);
  const pats = [["human", null], ["specs-write", /^(Write|Edit|write_to_file|replace_file_content|apply_patch|write_file|edit_file).*specs[\\/]/], ["submit-plan", /submit-plan|present-plan/], ["approve/sign", /sign-intent|approve-plan|authorize-by-signature|po-human-approval/],
    ["goldfish", /goldfish|prepare-dispatch|spawn_agent|invoke_subagent/], ["critic", /critic-dispatch-preflight|critic-review|critic/], ["finish", /finish-feature|acceptance/], ["close", /close-feature|close-coordinator|closed-local/], ["push", /push-init|approve-push|git push|authorize-critical/]];
  for (const [name, re] of pats) {
    const hits = ev.filter((e) => name === "human" ? e.kind === "human" : e.kind === "call" && re.test(e.text)).slice(0, name === "human" ? 30 : 6);
    for (const h of hits) console.log(`${name}\t${new Date(h.t).toISOString().slice(11, 19)}\t${clip(h.text)}`);
  }
} else {
  const spec = JSON.parse(readFileSync(arg, "utf8"));
  if (spec.subsDir) spec.subs = readdirSync(spec.subsDir).filter((f) => f.endsWith(".jsonl")).map((f) => spec.subsDir + "/" + f);
  if (spec.guardians) {
    let g = 0, n = 0; for (const f of spec.guardians) { const e = reader(f); n += e.filter((x) => x.kind === "human" || x.kind === "system").length; g += gaps(e, false).filter((x) => x.cls === "active").reduce((s, x) => s + x.ms, 0); }
    console.log(`guardian approval reviews: ${spec.guardians.length} sessions, ${n} review requests, ${(g / 60000).toFixed(1)} min active (runs inside main tool calls)`);
  }
  const phases = spec.phases.map((p) => ({ ...p, endMs: Date.parse(p.end) }));
  const phaseOf = (t) => phases.findIndex((p) => t <= p.endMs);
  const rows = phases.map((p) => ({ name: p.name, gross: 0, active: 0, po: 0, sig: 0, cats: {}, scripts: {}, calls: 0, errs: 0, codes: {}, humans: 0, sub: 0, subN: new Set(), subCalls: 0, subErr: 0, subCodes: {}, loop: 0 }));
  const mainEv = spec.main.flatMap((f) => reader(f));
  const start = Math.min(...mainEv.map((e) => e.t));
  for (const f of spec.main) {
    const gl = gaps(reader(f), true);
    for (const g of gl) {
      const i = phaseOf(g.t1); if (i < 0) continue; const r = rows[i];
      if (g.cls === "po-wait") r.po += g.ms; else if (g.cls === "sig-wait") r.sig += g.ms; else { r.active += g.ms; r.cats[g.cat] = (r.cats[g.cat] ?? 0) + g.ms; if (g.script) r.scripts[g.script] = (r.scripts[g.script] ?? 0) + g.ms; }
      if (g.err) { r.errs++; r.codes[g.code] = (r.codes[g.code] ?? 0) + 1; }
    }
    for (let k = 0; k < gl.length; k++) {
      if (!gl[k].err || gl[k].cls !== "active") continue;
      const i = phaseOf(gl[k].t1); if (i < 0) continue;
      let ms = gl[k].ms; let j = k + 1;
      while (j < gl.length && gl[j].cls === "active" && (gl[j].cat === "model" || gl[j].err) && j - k < 12) { if (!gl[j].err) ms += gl[j].ms; j++; }
      rows[i].loop += ms;
    }
  }
  for (const e of mainEv) { const i = phaseOf(e.t); if (i < 0) continue; if (e.kind === "call") rows[i].calls++; if (e.kind === "human") rows[i].humans++; }
  for (const f of spec.subs ?? []) {
    const sl = gaps(reader(f), false);
    for (const g of sl) { const i = phaseOf(g.t1); if (i < 0 || g.cls !== "active") continue; const r = rows[i]; r.sub += g.ms; r.subN.add(f); if (g.err) { r.subErr++; r.subCodes[g.code] = (r.subCodes[g.code] ?? 0) + 1; } }
    // subagent refusal loop; a failing test run counts apart (test-first RED and intermediate states are expected)
    for (let k = 0; k < sl.length; k++) {
      if (!sl[k].err || sl[k].cls !== "active") continue;
      const i = phaseOf(sl[k].t1); if (i < 0) continue;
      if (sl[k].cat.startsWith("test-verify-scan")) { rows[i].subRed = (rows[i].subRed ?? 0) + 1; continue; }
      let ms = sl[k].ms; let j = k + 1;
      while (j < sl.length && sl[j].cls === "active" && (sl[j].cat === "model" || sl[j].err) && j - k < 12) { if (!sl[j].err) ms += sl[j].ms; j++; }
      rows[i].subLoop = (rows[i].subLoop ?? 0) + ms;
    }
    for (const e of reader(f)) { const i = phaseOf(e.t); if (i >= 0 && e.kind === "call") rows[i].subCalls++; }
  }
  let prev = start; for (const r of rows) { const p = phases.find((x) => x.name === r.name); r.gross = p.endMs - prev; prev = p.endMs; }
  const m = (ms) => (ms / 60000).toFixed(1);
  console.log(`runner=${runner} start=${new Date(start).toISOString()}`);
  console.log("phase | gross | ACTIVE | po-wait | sig-wait | PO msgs | main calls | refusals | refusal-loop | subagents (n / active min / calls / refusals)");
  const tot = { gross: 0, active: 0, po: 0, sig: 0, humans: 0, calls: 0, errs: 0, loop: 0, sub: 0, subCalls: 0, subErr: 0 };
  for (const r of rows) { for (const k of Object.keys(tot)) tot[k] += r[k]; console.log(`${r.name} | ${m(r.gross)} | ${m(r.active)} | ${m(r.po)} | ${m(r.sig)} | ${r.humans} | ${r.calls} | ${r.errs} | ${m(r.loop)} | ${r.subN.size} / ${m(r.sub)} / ${r.subCalls} / ${r.subErr}`); }
  const sumOf = (k) => rows.reduce((s, r) => s + (r[k] ?? 0), 0);
  console.log(`subagents: refusal-loop ${m(sumOf("subLoop"))} min (non-test refusals), failing test runs ${sumOf("subRed")} (RED or intermediate, counted apart)`);
  console.log(`TOTAL | ${m(tot.gross)} | ${m(tot.active)} | ${m(tot.po)} | ${m(tot.sig)} | ${tot.humans} | ${tot.calls} | ${tot.errs} | ${m(tot.loop)} | ${new Set(spec.subs).size} / ${m(tot.sub)} / ${tot.subCalls} / ${tot.subErr}`);
  for (const r of rows) {
    const cats = Object.entries(r.cats).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${m(v)}`).join(", ");
    const scr = Object.entries(r.scripts).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => `${clip(k)} ${m(v)}`).join(", ");
    const codes = Object.entries(r.codes).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, v]) => `${k}x${v}`).join(" ");
    const sc = Object.entries(r.subCodes).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, v]) => `${k}x${v}`).join(" ");
    console.log(`\n[${r.name}] by category: ${cats}\n  top calls: ${scr}\n  main refusals: ${codes}\n  subagent refusals: ${sc}`);
  }
}
