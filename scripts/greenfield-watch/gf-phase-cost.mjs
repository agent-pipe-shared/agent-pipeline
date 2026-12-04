// SPDX-License-Identifier: SUL-1.0
// Tracked source of a greenfield watch tool (docs/operating-tools.md, section "Greenfield watch"). Reads runner transcripts, never writes to a project.
// Read-only measurement of ONE greenfield run: NET working time and tokens per phase, from the runner's own transcripts.
// usage: node scripts/greenfield-watch/gf-phase-cost.mjs <antigravity|codex|claude> <project folder> [--partial] [--mode governed|native] [--sources] [--markers]
//          [--merge <raw.json>] [--render <report.md>] [--idle <minutes, default 10>]
//        node scripts/greenfield-watch/gf-phase-cost.mjs --render <report.md> --merge <raw.json>      (re-render the tables from raw.json only)
//   --partial   the run is still going: measured up to its last event, marked partial.
//   --mode      governed (Agent-Pipeline plugin active) or native; default: governed when the transcript runs Pipeline commands.
//   --sources   list the transcript files found for the run (role, size, first/last event) and stop.
//   --markers   print the phase-boundary commands found with their time and the phase they start, then the result.
//   --merge     write this run into raw.json (replacing the same runner+mode run); --render rewrites the table block of report.md from raw.json.
// Net time = active agent time: the wait on the human (agent turn end or question/approval prompt -> the next human message) and every gap over --idle minutes are excluded.
// Plain node: fs reads only, no subprocess; the only writes are the files named by --merge / --render, never a project folder.
import { existsSync, openSync, readFileSync, readSync, closeSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const PHASES = ["setup", "design", "implementation", "verify", "review", "close"];
const LABEL = { setup: "Setup / Onboarding", design: "Design / Plan", implementation: "Implementation", verify: "Verify / Test", review: "Review (Critic)", close: "Close / Release" };
const RUNNER_NAME = { antigravity: "Antigravity", codex: "Codex", claude: "Claude Code" };
const HELP = `usage: node scripts/greenfield-watch/gf-phase-cost.mjs <antigravity|codex|claude> <project folder> [--partial] [--mode governed|native] [--sources] [--markers] [--merge <raw.json>] [--render <report.md>] [--idle <minutes>]
       node scripts/greenfield-watch/gf-phase-cost.mjs --render <report.md> --merge <raw.json>
Measures NET working time and tokens per phase (setup, design, implementation, verify, review, close) of one greenfield run from the runner's own transcripts (read-only).
  --partial  run still going: measured up to its last event, marked partial
  --mode     governed | native (default: governed when the transcript runs Pipeline commands)
  --sources  list the transcript files found for the run and stop
  --markers  print the phase-boundary commands with time and the phase they start
  --merge    write the run into raw.json (replaces the same runner+mode run)
  --render   rewrite the table block of report.md from raw.json
  --idle     idle gap in minutes excluded from net time (default 10)
  --from / --to <ISO>   keep only transcript files whose first event lies in the window (a project folder reused by a later, unrelated session)
  --until <ISO>         ignore every event after this time (end of the measured window, e.g. before post-run bookkeeping)
  --find     list candidate sessions that mention the folder name (start time, first human message), then stop
  --humans   list the human messages of the run (time, first words), then stop
  --tools [--grep <regex>] [--width <n>]   event-type histogram, then the main thread's tool calls (to check the phase rules), then stop`;

// ---------- args ----------
const argv = process.argv.slice(2);
if (argv.includes("--help") || argv.includes("-h")) { console.log(HELP); process.exit(0); }
const flag = (n) => argv.includes(n);
const opt = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
const valued = new Set(["--mode", "--merge", "--render", "--idle", "--from", "--to", "--until", "--grep", "--width"]);
const positional = argv.filter((a, i) => !a.startsWith("--") && !valued.has(argv[i - 1]));
const IDLE_MS = Number(opt("--idle") ?? 10) * 60_000;

// ---------- discovery (never guessed: the folder name is matched exactly) ----------
function homes() {
  const h = [homedir()];
  try { for (const u of readdirSync("/mnt/c/Users")) if (!/^(Public|Default|All Users|Default User|desktop\.ini)/u.test(u)) h.push(join("/mnt/c/Users", u)); } catch { /* no Windows mount */ }
  return h;
}
const safeDir = (d) => { try { return readdirSync(d, { withFileTypes: true }); } catch { return []; } };
function walk(dir, re, out, depth = 0) {
  for (const e of safeDir(dir)) {
    const p = join(dir, e.name);
    if (e.isDirectory()) { if (depth < 6) walk(p, re, out, depth + 1); } else if (re.test(e.name)) out.push(p);
  }
  return out;
}
function headText(path, bytes) {
  const fd = openSync(path, "r");
  try { const b = Buffer.alloc(bytes); const n = readSync(fd, b, 0, bytes, 0); return b.toString("utf8", 0, n); } finally { closeSync(fd); }
}
// Claude Code names a project directory after the project path: every non-alphanumeric character becomes "-" (a Windows drive D:\Dev\X -> D--Dev-X).
function claudeDirName(folder) {
  const m = folder.match(/^\/mnt\/([a-z])\/(.*)$/u);
  return m ? `${m[1].toUpperCase()}--${m[2].replace(/[^A-Za-z0-9]/gu, "-")}` : folder.replace(/[^A-Za-z0-9]/gu, "-");
}
function discoverClaude(folder) {
  const files = [];
  for (const h of homes()) {
    const dir = join(h, ".claude", "projects", claudeDirName(folder));
    for (const e of safeDir(dir)) {
      if (e.isFile() && e.name.endsWith(".jsonl")) files.push({ path: join(dir, e.name), child: false });
      if (e.isDirectory()) for (const f of walk(join(dir, e.name, "subagents"), /\.jsonl$/u, [])) files.push({ path: f, child: true });
    }
  }
  return files;
}
function discoverCodex(folder) {
  const metas = [];
  for (const h of homes()) {
    for (const p of walk(join(h, ".codex", "sessions"), /^rollout-.*\.jsonl$/u, [])) {
      let line;
      try { line = headText(p, 400_000).split("\n", 1)[0]; const o = JSON.parse(line); if (o.type === "session_meta") metas.push({ path: p, cwd: o.payload?.cwd, sub: Boolean(o.payload?.source?.subagent) }); } catch { /* not a session file */ }
    }
  }
  // A rollout whose cwd is the project folder belongs to the run. Top-level sessions (source vscode / cli) carry the human; thread_spawn children (Goldfish, Critic) and
  // "guardian" sessions (Codex's own approval reviewer) are children: their usage counts, their messages are not human.
  return metas.filter((m) => m.cwd === folder).map((m) => ({ path: m.path, child: m.sub }));
}
// Antigravity: one brain per session. The main brain starts with the human's request and names the project folder as its most frequent project path;
// child brains (native subagents, Critic, Goldfish) start with a system message that names their parent brain (sender=<id> or worktrees/<id>/).
function discoverAgy(folder) {
  const name = folder.split("/").pop();
  const brains = [];
  for (const h of homes()) {
    const brain = join(h, ".gemini", "antigravity-cli", "brain");
    for (const d of safeDir(brain)) {
      if (!d.isDirectory()) continue;
      const logs = join(brain, d.name, ".system_generated", "logs");
      const p = [join(logs, "transcript_full.jsonl"), join(logs, "transcript.jsonl")].find((x) => existsSync(x));
      if (!p) continue;
      const head = headText(p, 30_000);
      brains.push({ id: d.name, path: p, userFirst: /^\{"step_index":0,"source":"USER_EXPLICIT","type":"USER_INPUT"/u.test(head), head });
    }
  }
  const mains = brains.filter((b) => {
    if (!b.userFirst) return false;
    const counts = new Map();
    for (const t of readFileSync(b.path, "utf8").match(/[A-Za-z0-9]+_(?:agy|codex|claude)_[A-Za-z0-9_]*[A-Za-z0-9]/gu) ?? []) counts.set(t, (counts.get(t) ?? 0) + 1);
    const top = [...counts.entries()].sort((a, b2) => b2[1] - a[1])[0];
    const all = [...counts.values()].reduce((a, c) => a + c, 0);
    return top?.[0] === name && top[1] >= 0.8 * all; // a session that names several runs about equally is a comparison/analysis session, not a run
  });
  const found = new Map(mains.map((b) => [b.id, { path: b.path, child: false }]));
  for (let grew = true; grew;) {
    grew = false;
    for (const b of brains) {
      if (found.has(b.id) || b.userFirst) continue;
      if ([...found.keys()].some((id) => b.head.includes(`sender=${id}`) || b.head.includes(`worktrees/${id}/`))) { found.set(b.id, { path: b.path, child: true }); grew = true; }
    }
  }
  return [...found.values()];
}

// ---------- normalised events: { t, th, human, turnEnd, askStart, askEnd, usage, tools:[{name,text}], id } ----------
const clip = (s, n = 400) => String(s ?? "").replace(/\s+/gu, " ").trim().slice(0, n);
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
function parseLines(path) {
  const out = [];
  for (const l of readFileSync(path, "utf8").split("\n")) { if (!l) continue; try { out.push(JSON.parse(l)); } catch { /* torn line */ } }
  return out;
}
const SYSTEM_USER_TEXT = /^\s*<(system-reminder|task-notification|local-command|command-message|user-prompt-submit-hook|bash-stdout|bash-stderr)/u;
function claudeEvents(file) {
  const ev = [];
  const usageById = new Map();
  const askIds = new Set();
  for (const o of parseLines(file.path)) {
    const t = Date.parse(o.timestamp ?? "");
    if (!Number.isFinite(t) || !o.message) continue;
    const th = file.child || o.isSidechain ? 1 : 0;
    const c = o.message.content;
    if (o.type === "user") {
      const blocks = Array.isArray(c) ? c : [{ type: "text", text: String(c ?? "") }];
      const results = blocks.filter((b) => b.type === "tool_result");
      const text = blocks.filter((b) => b.type === "text").map((b) => b.text).join(" ");
      const e = { t, th, human: false, askEnd: results.some((b) => askIds.has(b.tool_use_id)), tools: [], res: results.length > 0 };
      if (!results.length && !th && !o.isMeta && !o.isCompactSummary && text.trim() && !SYSTEM_USER_TEXT.test(text)) { e.human = true; e.text = clip(text, 120); }
      ev.push(e);
    } else if (o.type === "assistant") {
      const blocks = Array.isArray(c) ? c : [];
      const tools = blocks.filter((b) => b.type === "tool_use").map((b) => {
        if (/^(AskUserQuestion|ExitPlanMode)$/u.test(b.name)) askIds.add(b.id);
        const i = b.input ?? {};
        return { name: b.name, text: clip(i.command ?? i.file_path ?? i.path ?? (i.subagent_type ? `${i.subagent_type}: ${i.description ?? ""}` : (i.skill ?? i.description ?? JSON.stringify(i))), 500) };
      });
      const id = o.message.id;
      const u = o.message.usage;
      const e = { t, th, tools, turnEnd: !th && tools.length === 0 && blocks.some((b) => b.type === "text"), askStart: tools.some((x) => /^(AskUserQuestion|ExitPlanMode)$/u.test(x.name)), id, usage: null };
      if (u && id) {
        const cur = usageById.get(id);
        const nu = { in: num(u.input_tokens), cr: num(u.cache_read_input_tokens), cw: num(u.cache_creation_input_tokens), out: num(u.output_tokens) };
        if (cur) { for (const k of Object.keys(nu)) cur.usage[k] = Math.max(cur.usage[k], nu[k]); } else { e.usage = nu; usageById.set(id, e); }
      }
      ev.push(e);
    }
  }
  return ev;
}
function codexEvents(file) {
  const ev = [];
  let prev = { in: 0, cached: 0, out: 0 };
  let seen = false;
  const lines = parseLines(file.path);
  // Newer rollouts carry event_msg user_message; older ones only a response_item message with role user (environment / instruction preambles excluded).
  const hasUserMessage = lines.some((o) => o.type === "event_msg" && o.payload?.type === "user_message");
  for (const o of lines) {
    const t = Date.parse(o.timestamp ?? "");
    if (!Number.isFinite(t)) continue;
    const th = file.child ? 1 : 0;
    const p = o.payload ?? {};
    const e = { t, th, tools: [] };
    if (/^(session_meta|turn_context|world_state|token_usage_record)$/u.test(o.type) || /^(task_started|thread_settings_applied)$/u.test(p.type ?? "")) e.act = false; // turn bookkeeping, not agent work
    if (o.type === "event_msg") {
      if (p.type === "user_message") { e.human = !th && !/^\s*<hook_prompt/u.test(p.message ?? ""); e.text = clip(p.message, 120); } // a hook-injected prompt is not the human
      else if (p.type === "task_complete" || p.type === "turn_aborted") e.turnEnd = !th;
      else if (/approval_request|request_user_input|elicitation_request/u.test(p.type ?? "")) e.askStart = !th;
      else if (p.type === "token_count" && p.info?.total_token_usage) {
        // Codex reports cumulative totals, repeated on every event: use the delta of the running total (input_tokens includes the cached part).
        const u = p.info.total_token_usage;
        const cur = { in: num(u.input_tokens), cached: num(u.cached_input_tokens), out: num(u.output_tokens) };
        if (!seen || cur.in >= prev.in) { e.usage = { in: Math.max(0, cur.in - prev.in - (cur.cached - prev.cached)), cr: cur.cached - prev.cached, cw: 0, out: cur.out - prev.out }; prev = cur; seen = true; }
      }
    } else if (o.type === "response_item" && p.type === "message" && p.role === "user" && !hasUserMessage && !th) {
      const text = (p.content ?? []).map((c) => c.text ?? "").join(" ");
      if (text.trim() && !/^\s*<(environment_context|user_instructions|turn_aborted)|^\s*# AGENTS\.md/u.test(text)) { e.human = true; e.text = clip(text, 120); }
    } else if (o.type === "response_item" && (p.type === "function_call" || p.type === "custom_tool_call")) {
      let args = p.arguments ?? p.input ?? "";
      try { const a = JSON.parse(args); args = a.cmd ?? a.command ?? JSON.stringify(a); } catch { /* raw text, e.g. a patch */ }
      e.tools.push({ name: p.name, text: clip((Array.isArray(args) ? args.join(" ") : args).replace(/\\n/gu, " "), 2500) }); // a JSON-escaped newline inside a command is a separator
    }
    ev.push(e);
  }
  return ev;
}
function agyEvents(file) {
  const ev = [];
  const seenStep = new Set();
  for (const o of parseLines(file.path)) {
    if (o.step_index === undefined || seenStep.has(o.step_index)) continue;
    seenStep.add(o.step_index);
    const t = Date.parse(o.created_at ?? "");
    if (!Number.isFinite(t)) continue;
    const e = { t, th: file.child ? 1 : 0, tools: [] };
    if (o.type === "USER_INPUT") { e.human = !e.th && o.source === "USER_EXPLICIT"; e.text = clip(o.content, 120); e.act = false; }
    else if (o.type === "PLANNER_RESPONSE") {
      e.usage = { in: num(o.input_tokens), cr: num(o.cache_read_tokens), cw: 0, out: num(o.output_tokens) };
      for (const tc of o.tool_calls ?? []) { const a = tc.args ?? {}; e.tools.push({ name: tc.name, text: clip(a.CommandLine ?? a.TargetFile ?? a.Path ?? a.toolSummary ?? JSON.stringify(a), 500) }); }
      e.turnEnd = !e.th && e.tools.length === 0;
    }
    ev.push(e);
  }
  return ev;
}
const EVENTS = { claude: claudeEvents, codex: codexEvents, antigravity: agyEvents };
const DISCOVER = { claude: discoverClaude, codex: discoverCodex, antigravity: discoverAgy };

// ---------- phase classification ----------
const PIPE = /(pipeline-state|prepare-dispatch|finish-feature|push-prepare|onboarding-init|pipeline-start-preflight)\.mjs/u; // a script of the Pipeline plugin: the run is governed
const TEST_CMD = /\b(node\s+(--test|tests?\/\S+\.[cm]?js|\S+\.(test|spec)\.[cm]?js)|npm\s+(run\s+)?test|(npx|pnpm|yarn)\s+(playwright|vitest|jest)\b|pytest|verify\.mjs)\b/u;
const WRITE_TOOL = /^(Write|Edit|MultiEdit|NotebookEdit|apply_patch|write_to_file|write_file|edit_file|replace_file_content|multi_replace_file_content)$/u;
const GIT_CLOSE = /\bgit\s+(commit|push|tag)\b/u;
const POLL = /write_stdin|TaskOutput|BashOutput|proof-wait|Start-Sleep|\bsleep\b|^(schedule|wait)\b/u; // polling of a blocked wait
const HUMAN_BLOCK =/proof-wait\.mjs|pipeline-state\.mjs["']?\s+present-plan/u; // calls that block until the human has signed
// A verification action: a test/verify command, a syntax check, or a browser-automation tool call (Claude in Chrome, Playwright MCP).
const isVerify = (t) => TEST_CMD.test(t.text) || /\bnode\s+--check\b/u.test(t.text) || /^mcp__\S*(chrome|playwright|browser|puppeteer)/u.test(t.name);
function toolText(t) { return `${t.name} ${t.text}`; }
const DOC_PATH = /(^|[\\/])(docs|specs|backlog|scratch|\.claude|\.pipeline|\.agent-pipeline|evidence)[\\/]|\.(md|txt)$/u;
// A write of a source file: a native write/edit tool, or a shell write (cat > file, apply_patch, python heredoc, sed -i). Documentation, specs and scratch writes do not count.
function isSourceWrite(t) {
  if (WRITE_TOOL.test(t.name)) return !DOC_PATH.test(t.text.split(/\s/u)[0] ?? "");
  const cat = t.text.match(/\bcat\s*>>?\s*([^\s<]+)/u);
  if (cat) return !DOC_PATH.test(cat[1]) && !cat[1].startsWith("/tmp");
  return /\bapply_patch\b|\*\*\* (Add|Update) File: \S+\.(js|mjs|cjs|ts|html|css|json)\b|\bpython3?\s+-\s*<<|\bsed\s+-i\b/u.test(t.text);
}
function governedMarker(t) {
  const s = toolText(t);
  let m;
  if ((m = s.match(/pipeline-state\.mjs["']?\s+(set-feature|submit-plan|approve-plan|set-phase)(?:\s+--phase\s+(\w+))?/u))) {
    if (m[1] === "set-feature" || m[1] === "submit-plan") return "design";
    if (m[1] === "approve-plan") return "implementation";
    if (m[1] === "set-phase") return m[2] === "implementation" ? "implementation" : null;
  }
  if (/project-onboarding-v3\.mjs["']?\s+intake-generate-apply/u.test(s)) return "design"; // PRD / Spec generation starts the design work
  if (/prepare-dispatch\.mjs["']?\s+goldfish|goldfish-(implementor|deep|mechanic)/u.test(s)) return "implementation";
  if (/prepare-dispatch\.mjs["']?\s+critic-round\s+prepare|critic-dispatch|pipeline-core:critic/u.test(s)) return "review";
  if (/finish-feature\.mjs|push-prepare\.mjs|pipeline-state\.mjs["']?\s+approve-push/u.test(s)) return "close";
  return null;
}
// Phase state machine, driven by the MAIN thread only (children inherit the phase running when they act):
//   governed: setup -> design (set-feature) -> implementation (approve-plan / set-phase implementation / a Goldfish dispatch) -> verify (a test or verify run in the main thread)
//             -> review (a Critic dispatch, only after implementation started) -> implementation again for fix loops -> close (finish-feature / push). Close never reverts.
//   native:   design (everything before the first source write) -> implementation (first source write) -> verify (first test run after it) -> close (the last commit/tag/push call).
function classify(events, mode) {
  const phases = new Array(events.length).fill("setup");
  const marks = [];
  let cur = mode === "native" ? "design" : "setup";
  let wrote = false;
  let nativeVerify = false;
  let lastClose = -1;
  if (mode === "native") events.forEach((e, i) => { if (!e.th) for (const t of e.tools) if (GIT_CLOSE.test(t.text)) lastClose = i; });
  events.forEach((e, i) => {
    if (!e.th) for (const t of e.tools) {
      let to = null;
      if (mode === "governed") {
        to = governedMarker(t);
        if (!to && cur !== "setup" && cur !== "design" && isVerify(t) && !/prepare-dispatch|critic|briefing|goldfish/iu.test(t.text)) to = "verify";
        if (to === "design" && cur !== "setup" && cur !== "design") to = null;
        if (to === "review" && !["implementation", "verify", "review"].includes(cur)) to = null; // design-review rounds stay in Design
        if (cur === "close") to = null;
      } else {
        if (!wrote && isSourceWrite(t)) { wrote = true; to = "implementation"; }
        else if (wrote && !nativeVerify && isVerify(t)) { nativeVerify = true; to = "verify"; }
        if (i === lastClose && GIT_CLOSE.test(t.text)) to = "close";
      }
      if (to && to !== cur) { cur = to; marks.push({ i, t: e.t, phase: to, text: clip(toolText(t).replace(/\S*agy-runner-view\/view-[0-9a-f]+\//gu, "<view>/"), 150) }); }
    }
    phases[i] = cur;
  });
  return { phases, marks };
}

const DEFINITIONS = {
  netTime: "Active agent time. Excluded: every wait on the human (agent turn end or a question/approval prompt until the next human message) and every gap over idleMinutes with no event. Tool runs inside an agent turn count. Parallel agents are not summed: time is the union along one merged event timeline.",
  phases: PHASES,
  tokens: "input = non-cached input, cacheRead, cacheWrite, output; total = their sum. Subagent / child transcripts are counted in the phase running when they acted.",
};

// ---------- accounting ----------
let lastBigGaps = [];
function measure(events, phases, partial) {
  const order = events.map((e, i) => ({ e, i })).sort((a, b) => a.e.t - b.e.t || a.i - b.i);
  const net = Object.fromEntries(PHASES.map((p) => [p, 0]));
  const tok = Object.fromEntries(PHASES.map((p) => [p, { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, total: 0 }]));
  let humanWait = 0;
  let idle = 0;
  let awaiting = false;
  let blocked = false;
  const bigGaps = []; // active gaps over 3 minutes: where the net minutes go (printed by --markers)
  for (let k = 0; k < order.length; k += 1) {
    const { e, i } = order[k];
    const ph = phases[i];
    if (e.usage) { const t = tok[ph]; t.input += e.usage.in; t.cacheRead += e.usage.cr; t.cacheWrite += e.usage.cw; t.output += e.usage.out; }
    if (k + 1 >= order.length) break;
    const nx = order[k + 1].e;
    const gap = nx.t - e.t;
    // A main-thread call that blocks on the human's signature (proof-wait, a plan presented for approval): the whole gap until its result is wait on the human.
    // The blocked state lasts while the main thread only polls (write_stdin, sleep, TaskOutput ...) and ends at its next real tool call or the human's message.
    if (!e.th && e.tools?.length) { if (e.tools.some((t) => HUMAN_BLOCK.test(toolText(t)))) blocked = true; else if (blocked && !e.tools.every((t) => POLL.test(toolText(t)))) blocked = false; }
    if (blocked && gap > 0) { humanWait += gap; if (nx.human || nx.askEnd) blocked = false; continue; }
    if (e.turnEnd || e.askStart) awaiting = true;
    if (gap <= 0) { if (nx.human || nx.askEnd) awaiting = false; continue; }
    // While the agent waits on the human, the gap ends at the human's message or at the bookkeeping event that opens the next turn (act === false); a background agent's work does not end it.
    // The wait ends when the human writes or answers, or when the main thread acts again (woken by a hook or timer); a child agent's work does not end it.
    const resumes = nx.human || nx.askEnd || (nx.th === 0 && nx.act !== false);
    if (awaiting && (resumes || nx.act === false)) { humanWait += gap; if (resumes) awaiting = false; } else if (gap > IDLE_MS) idle += gap; else { net[phases[i]] += gap; if (gap > 180_000) bigGaps.push(`${new Date(e.t).toISOString()} ${phases[i]} active gap ${(gap / 60_000).toFixed(1)} min after ${e.tools?.[0] ? clip(toolText(e.tools[0]), 70) : e.turnEnd ? "turn end" : "event"}`); }
    if (nx.human || nx.askEnd) awaiting = false;
  }
  for (const p of PHASES) tok[p].total = tok[p].input + tok[p].cacheRead + tok[p].cacheWrite + tok[p].output;
  const min = (ms) => Math.round((ms / 60_000) * 10) / 10;
  const first = order[0]?.e.t ?? 0;
  const last = order[order.length - 1]?.e.t ?? 0;
  const run = { partial, firstEvent: new Date(first).toISOString(), lastEvent: new Date(last).toISOString(), wallClockMin: min(last - first), humanWaitMin: min(humanWait), idleExcludedMin: min(idle), netMin: 0, totalTokens: 0, phases: {} };
  for (const p of PHASES) { run.phases[p] = { netMin: min(net[p]), tokens: tok[p] }; run.netMin += run.phases[p].netMin; run.totalTokens += tok[p].total; }
  run.netMin = Math.round(run.netMin * 10) / 10;
  lastBigGaps = bigGaps; // printed by --markers, not written to raw.json
  return run;
}

// ---------- render ----------
const fmt = (n) => n.toLocaleString("en-US");
function renderTables(raw) {
  const lines = [];
  for (const runner of ["antigravity", "codex", "claude"]) {
    lines.push(`### ${RUNNER_NAME[runner]}`, "");
    for (const mode of ["governed", "native"]) {
      const r = raw.runs.find((x) => x.runner === runner && x.mode === mode);
      if (!r) continue;
      lines.push(`**${mode}${r.partial ? " (partial: measured up to its last event)" : ""}**`, "", "| Phase | Net min | Share of net time | Tokens in (non-cached) | Cache read | Cache write | Out | Total |", "|---|---:|---:|---:|---:|---:|---:|---:|");
      const cw = (n) => (r.cacheWriteReported === false ? "n/r" : fmt(n)); // n/r = the runner does not report cache writes
      for (const p of PHASES) { const x = r.phases[p]; lines.push(`| ${LABEL[p]} | ${x.netMin.toFixed(1)} | ${r.netMin ? Math.round((x.netMin / r.netMin) * 100) : 0} % | ${fmt(x.tokens.input)} | ${fmt(x.tokens.cacheRead)} | ${cw(x.tokens.cacheWrite)} | ${fmt(x.tokens.output)} | ${fmt(x.tokens.total)} |`); }
      const sum = (k) => PHASES.reduce((a, p) => a + r.phases[p].tokens[k], 0);
      lines.push(`| **All phases** | **${r.netMin.toFixed(1)}** | 100 % | ${fmt(sum("input"))} | ${fmt(sum("cacheRead"))} | ${cw(sum("cacheWrite"))} | ${fmt(sum("output"))} | ${fmt(r.totalTokens)} |`, "");
    }
  }
  lines.push("### Summary across all runs", "", "| Runner | Mode | Wall clock min | Human wait min | Idle >10 min min | Net min | Total tokens | " + PHASES.map((p) => `Net min ${LABEL[p].split(" ")[0]}`).join(" | ") + " |", "|---|---|---:|---:|---:|---:|---:|" + PHASES.map(() => "---:|").join(""));
  for (const runner of ["antigravity", "codex", "claude"]) for (const mode of ["governed", "native"]) {
    const r = raw.runs.find((x) => x.runner === runner && x.mode === mode);
    if (r) lines.push(`| ${RUNNER_NAME[runner]} | ${mode}${r.partial ? " (partial)" : ""} | ${r.wallClockMin.toFixed(1)} | ${r.humanWaitMin.toFixed(1)} | ${r.idleExcludedMin.toFixed(1)} | ${r.netMin.toFixed(1)} | ${fmt(r.totalTokens)} | ${PHASES.map((p) => r.phases[p].netMin.toFixed(1)).join(" | ")} |`);
  }
  return lines.join("\n");
}
const BEGIN = "<!-- gf-phase-cost:tables:begin -->";
const END = "<!-- gf-phase-cost:tables:end -->";
function renderInto(reportPath, raw) {
  const body = `${BEGIN}\n${renderTables(raw)}\n${END}`;
  const old = existsSync(reportPath) ? readFileSync(reportPath, "utf8") : "";
  const a = old.indexOf(BEGIN);
  const b = old.indexOf(END);
  writeFileSync(reportPath, a >= 0 && b > a ? old.slice(0, a) + body + old.slice(b + END.length) : `${old}${old && !old.endsWith("\n") ? "\n" : ""}${body}\n`);
}

// --find <runner> <substring>: list candidate sessions whose working folder / text mentions the substring (start time, first human message), to pick the right run by evidence.
function findCandidates(rn, sub) {
  const rows = [];
  if (rn === "codex") {
    for (const h of homes()) for (const p of walk(join(h, ".codex", "sessions"), /^rollout-.*\.jsonl$/u, [])) {
      try {
        const lines = headText(p, 400_000).split("\n");
        const m = JSON.parse(lines[0]);
        if (!(m.payload?.cwd ?? "").includes(sub)) continue;
        let first = "";
        for (const l of lines.slice(1)) { try { const o = JSON.parse(l); if (o.type === "event_msg" && o.payload?.type === "user_message") { first = clip(o.payload.message, 90); break; } } catch { /* cut line */ } }
        rows.push(`${m.timestamp} ${String(statSync(p).size).padStart(9)} ${m.payload.id.slice(-12)} parent=${(m.payload?.source?.subagent?.thread_spawn?.parent_thread_id ?? "-").slice(-12)} src=${clip(JSON.stringify(m.payload.source), 60)} orig=${m.payload.originator} | ${first}`);
      } catch { /* skip */ }
    }
  } else if (rn === "antigravity") {
    for (const h of homes()) for (const d of safeDir(join(h, ".gemini", "antigravity-cli", "brain"))) {
      const logs = join(h, ".gemini", "antigravity-cli", "brain", d.name, ".system_generated", "logs");
      const p = [join(logs, "transcript_full.jsonl"), join(logs, "transcript.jsonl")].find((x) => existsSync(x));
      if (!p) continue;
      const text = readFileSync(p, "utf8");
      const variants = [...new Set(text.match(new RegExp(`[\\w/.-]*${sub.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}[\\w]*`, "gu")) ?? [])].slice(0, 6);
      if (!variants.length) continue;
      const first = parseLines(p).find((o) => o.type === "USER_INPUT");
      rows.push(`${first?.created_at ?? "?"} ${String(text.length).padStart(9)} ${d.name} paths=${variants.join(",")} | ${clip(first?.content, 70)}`);
    }
  } else { for (const f of discoverClaude(sub)) rows.push(`${f.child ? "child" : "main"} ${f.path}`); }
  console.log(rows.sort().join("\n"));
}

// ---------- main ----------
const rawPath = opt("--merge");
const loadRaw = () => (rawPath && existsSync(rawPath) ? JSON.parse(readFileSync(rawPath, "utf8")) : { schema: "gf-phase-cost.v1", runs: [] });
if (!positional.length) {
  if (opt("--render") && rawPath) { renderInto(opt("--render"), loadRaw()); console.log(`rendered ${opt("--render")} from ${rawPath}`); process.exit(0); }
  console.error(HELP); process.exit(2);
}
const [runner, folderArg] = positional;
if (!EVENTS[runner] || !folderArg) { console.error(HELP); process.exit(2); }
if (flag("--find")) { findCandidates(runner, folderArg); process.exit(0); }
const folder = folderArg.replace(/[\\/]+$/u, "");
// A project folder can be reused by a later, unrelated session: --from/--to (ISO dates) keep only transcript files whose first event lies in the window.
const from = opt("--from") ? Date.parse(opt("--from")) : -Infinity;
const to = opt("--to") ? Date.parse(opt("--to")) : Infinity;
const parsed = DISCOVER[runner](folder).map((f) => ({ f, ev: EVENTS[runner](f) })).filter(({ ev }) => ev.length && Math.min(...ev.map((e) => e.t)) >= from && Math.min(...ev.map((e) => e.t)) <= to);
const files = parsed.map((x) => x.f);
if (!files.length) { console.error(`no ${runner} transcript found for ${folder}`); process.exit(3); }
const shortPath = (p) => p.replace(/^\/mnt\/c\/Users\/[^/]+/u, "/mnt/c/Users/<user>").replace(homedir(), "~").split(claudeDirName(folder)).join("<project-dir>").split(folder.split("/").pop()).join("<project>");
if (flag("--sources")) {
  for (const { f, ev } of parsed) {
    const humans = ev.filter((e) => e.human);
    console.log(`${f.child ? "child" : "main "} ${String(statSync(f.path).size).padStart(10)} ${ev.length} events ${new Date(Math.min(...ev.map((e) => e.t))).toISOString()} .. ${new Date(Math.max(...ev.map((e) => e.t))).toISOString()} humans=${humans.length}${humans[0]?.text ? ` first="${humans[0].text.slice(0, 50)}"` : ""} ${f.path}`);
  }
  process.exit(0);
}
if (flag("--tools")) { // diagnostics: the transcript's event-type histogram, then the main thread's tool calls (to check the phase rules against real commands)
  const hist = new Map();
  for (const { f } of parsed.filter((x) => !x.f.child)) for (const o of parseLines(f.path)) { const k = `${o.type ?? "?"}/${o.payload?.type ?? o.message?.role ?? ""}`; hist.set(k, (hist.get(k) ?? 0) + 1); }
  console.log([...hist.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, n]) => `${n} ${k}`).join("\n"));
  for (const e of parsed.flatMap((x) => x.ev).sort((a, b) => a.t - b.t)) if (!e.th) for (const t of e.tools) {
    const line = `${new Date(e.t).toISOString().slice(11, 19)} ${clip(toolText(t).replace(/\S*agy-runner-view\/view-[0-9a-f]+\//gu, "<view>/"), Number(opt("--width") ?? 110))}`;
    if (!opt("--grep") || new RegExp(opt("--grep"), "u").test(line)) console.log(line);
  }
  process.exit(0);
}
if (flag("--humans")) { for (const e of parsed.flatMap((x) => x.ev).filter((x) => x.human).sort((a, b) => a.t - b.t)) console.log(`${new Date(e.t).toISOString()} ${clip(e.text, 100)}`); process.exit(0); }
// --until <ISO>: ignore every event after it (a run's measured window ends there, e.g. before post-run bookkeeping such as copying the transcripts away).
const until = opt("--until") ? Date.parse(opt("--until")) : Infinity;
const events = parsed.flatMap((x) => x.ev).filter((e) => e.t <= until);
const mode = opt("--mode") ?? (events.some((e) => e.tools.some((t) => PIPE.test(toolText(t)))) ? "governed" : "native");
const sorted = events.map((e, i) => ({ e, i })).sort((a, b) => a.e.t - b.e.t || a.i - b.i).map((x) => x.e);
const { phases, marks } = classify(sorted, mode);
const options = { idleMinutes: IDLE_MS / 60_000, ...(opt("--from") ? { from: opt("--from") } : {}), ...(opt("--to") ? { to: opt("--to") } : {}), ...(opt("--until") ? { until: opt("--until") } : {}) };
// Claude reports cache writes; Codex and Antigravity report none (their 0 means "not reported", rendered n/r).
const run = { runner, mode, ...measure(sorted, phases, flag("--partial")), cacheWriteReported: runner === "claude", options, sources: files.map((f) => `${f.child ? "child" : "main"}: ${shortPath(f.path)}`) };
if (flag("--markers")) { for (const m of marks) console.log(`${new Date(m.t).toISOString()} -> ${m.phase} :: ${m.text}`); for (const g of lastBigGaps) console.log(g); }
console.log(`${RUNNER_NAME[runner]} ${mode}${run.partial ? " (partial)" : ""}: wall ${run.wallClockMin} min, human wait ${run.humanWaitMin}, idle ${run.idleExcludedMin}, net ${run.netMin}, tokens ${fmt(run.totalTokens)}, ${files.length} transcript file(s), ${sorted.filter((e) => e.human).length} human message(s)`);
for (const p of PHASES) console.log(`  ${LABEL[p].padEnd(20)} ${String(run.phases[p].netMin).padStart(7)} min  in ${fmt(run.phases[p].tokens.input)} cr ${fmt(run.phases[p].tokens.cacheRead)} cw ${fmt(run.phases[p].tokens.cacheWrite)} out ${fmt(run.phases[p].tokens.output)}`);
if (rawPath) {
  const raw = loadRaw();
  raw.definitions = DEFINITIONS;
  raw.runs = raw.runs.filter((r) => !(r.runner === runner && r.mode === mode));
  raw.runs.push(run);
  raw.runs.sort((a, b) => ["antigravity", "codex", "claude"].indexOf(a.runner) - ["antigravity", "codex", "claude"].indexOf(b.runner) || a.mode.localeCompare(b.mode));
  writeFileSync(rawPath, `${JSON.stringify(raw, null, 2)}\n`);
  if (opt("--render")) renderInto(opt("--render"), raw);
}
