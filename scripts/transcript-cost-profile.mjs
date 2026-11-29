#!/usr/bin/env node
// transcript-cost-profile.mjs -- where the time of one recorded Claude Code run went, per subagent and per role.
//
// Purpose: a greenfield report names phases and token pots; this tool answers the follow-up questions for one
// Claude Code session folder: how long each subagent ran, how much of that was model time (thinking and writing)
// against tool time (hooks plus execution), which tools it used (Bash split into browser, test, git, Pipeline
// script, read), how many calls were refused, and the median tool time of trivial native reads (Read/Grep/Glob),
// which is close to the pure hook cost of one tool call on that host.
//
// Usage (from the repository root; keep the copied transcripts under scratch/, they hold private paths):
//   node scripts/transcript-cost-profile.mjs <main-session.jsonl> [<subagents-dir>]
// The subagents directory defaults to <main-session without .jsonl>/subagents. Each subagent's role, model and
// effort come from its agent-<id>.meta.json and the first assistant line.
// Output: one row per subagent (sorted by start), then one row per role, then the main session; minutes are
// wall-clock spans of that transcript, model and tool minutes are sums of the gaps that end at an assistant line
// (model) or at a tool result (tool). Tokens are de-duplicated by message.id (the runner writes one line per
// content block with the same usage). Read-only: writes nothing.
// First used for the Claude Code Windows greenfield report of 2026-11-29
// (specs/sprint-alfred-epic/plans/c71/claude-windows-greenfield-070-12-triage-2026-11-29.md).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";

const [mainPath, subsArg] = process.argv.slice(2);
if (!mainPath) {
  console.error("usage: node scripts/transcript-cost-profile.mjs <main-session.jsonl> [<subagents-dir>]");
  process.exit(2);
}
const subsDir = subsArg ?? join(mainPath.replace(/\.jsonl$/u, ""), "subagents");

const BROWSER = /playwright|chromium|chrome|msedge|headless|screenshot|puppeteer|browser-evidence|browser-verif/iu;
const TEST = /node\s+--test|npm\s+(run\s+)?test|vitest|jest|test-in\.mjs|verify\.mjs|run-verify/iu;
const GIT = /^\s*git\s/iu;
const PIPELINE = /pipeline-core[\\/]+scripts[\\/]|\bscripts[\\/][\w.-]+\.mjs/iu;
const REFUSED = /BLOCKED \(|GUARD-[A-Z-]+:|refused|DENIED/u;

function lines(path) {
  return readFileSync(path, "utf8").split("\n").filter(Boolean).map((text) => {
    try { return JSON.parse(text); } catch { return null; }
  }).filter(Boolean);
}

function bashClass(command) {
  if (BROWSER.test(command)) return "bash:browser";
  if (TEST.test(command)) return "bash:test";
  if (GIT.test(command)) return "bash:git";
  if (PIPELINE.test(command)) return "bash:pipeline";
  return "bash:other";
}

function median(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function profile(path, { sidechainOnly = null } = {}) {
  const events = lines(path).filter((event) => event.timestamp
    && (sidechainOnly === null || Boolean(event.isSidechain) === sidechainOnly));
  const seen = new Set();
  const toolStart = new Map();
  const tools = {};
  const trivialToolMs = [];
  const toolSpans = {};
  let output = 0; let cacheRead = 0; let modelMs = 0; let toolMs = 0; let refusals = 0;
  let effort = null; let model = null; let previous = null;
  for (const event of events) {
    const at = Date.parse(event.timestamp);
    const message = event.message ?? {};
    if (event.type === "assistant") {
      if (effort === null && event.effort) effort = event.effort;
      if (model === null && message.model) model = message.model;
      const id = message.id ?? event.uuid;
      if (!seen.has(id)) {
        seen.add(id);
        output += message.usage?.output_tokens ?? 0;
        cacheRead += message.usage?.cache_read_input_tokens ?? 0;
        if (previous !== null && previous.type !== "assistant") modelMs += Math.max(0, at - previous.at);
      }
      for (const block of Array.isArray(message.content) ? message.content : []) {
        if (block.type !== "tool_use") continue;
        const kind = block.name === "Bash" ? bashClass(String(block.input?.command ?? "")) : block.name;
        tools[kind] = (tools[kind] ?? 0) + 1;
        toolStart.set(block.id, { at, kind });
      }
    } else if (event.type === "user") {
      for (const block of Array.isArray(message.content) ? message.content : []) {
        if (block.type !== "tool_result") continue;
        const start = toolStart.get(block.tool_use_id);
        if (start) {
          const span = Math.max(0, at - start.at);
          toolMs += span;
          (toolSpans[start.kind] ??= []).push(span);
          if (["Read", "Grep", "Glob"].includes(start.kind)) trivialToolMs.push(span);
        }
        const text = typeof block.content === "string" ? block.content : JSON.stringify(block.content ?? "");
        if (block.is_error || REFUSED.test(text.slice(0, 400))) refusals += 1;
      }
    }
    previous = { type: event.type, at };
  }
  const first = events.length ? Date.parse(events[0].timestamp) : 0;
  const last = events.length ? Date.parse(events.at(-1).timestamp) : 0;
  return { first, last, wallMin: (last - first) / 60000, modelMin: modelMs / 60000, toolMin: toolMs / 60000,
    output, cacheRead, tools, toolSpans, refusals, effort, model, trivialMedianMs: median(trivialToolMs), trivialCount: trivialToolMs.length };
}

const fmt = (n, digits = 1) => (n === null ? "-" : Number(n).toFixed(digits));
const k = (n) => `${Math.round(n / 1000)}k`;
const toolText = (tools) => Object.entries(tools).sort((a, b) => b[1] - a[1]).map(([name, n]) => `${name} ${n}`).join(", ");

const rows = [];
if (existsSync(subsDir)) {
  for (const file of readdirSync(subsDir).filter((name) => /^agent-.*\.jsonl$/u.test(name))) {
    const id = basename(file, ".jsonl");
    const metaPath = join(subsDir, `${id}.meta.json`);
    const meta = existsSync(metaPath) ? JSON.parse(readFileSync(metaPath, "utf8")) : {};
    rows.push({ id, role: meta.agentType ?? "?", description: meta.description ?? "", ...profile(join(subsDir, file)) });
  }
}
rows.sort((a, b) => a.first - b.first);

console.log("| start (UTC) | role | description | model / effort | wall min | model min | tool min | out | cache read | tool calls | refusals | Read/Grep median ms |");
console.log("|---|---|---|---|---|---|---|---|---|---|---|---|");
for (const row of rows) {
  const calls = Object.values(row.tools).reduce((sum, n) => sum + n, 0);
  console.log(`| ${new Date(row.first).toISOString().slice(11, 16)} | ${row.role.replace("pipeline-core:", "")} | ${row.description} | ${row.model ?? "?"} / ${row.effort ?? "?"} | ${fmt(row.wallMin)} | ${fmt(row.modelMin)} | ${fmt(row.toolMin)} | ${k(row.output)} | ${k(row.cacheRead)} | ${calls} (${toolText(row.tools)}) | ${row.refusals} | ${fmt(row.trivialMedianMs, 0)} |`);
}

const byRole = new Map();
for (const row of rows) {
  const sum = byRole.get(row.role) ?? { n: 0, wallMin: 0, modelMin: 0, toolMin: 0, output: 0, calls: 0, refusals: 0, tools: {} };
  sum.n += 1; sum.wallMin += row.wallMin; sum.modelMin += row.modelMin; sum.toolMin += row.toolMin; sum.output += row.output;
  sum.refusals += row.refusals;
  for (const [name, n] of Object.entries(row.tools)) { sum.tools[name] = (sum.tools[name] ?? 0) + n; sum.calls += n; }
  byRole.set(row.role, sum);
}
console.log("\n| role | runs | wall min (sum) | model min | tool min | out | tool calls | refusals | tool mix |");
console.log("|---|---|---|---|---|---|---|---|---|");
for (const [role, sum] of byRole) {
  console.log(`| ${role.replace("pipeline-core:", "")} | ${sum.n} | ${fmt(sum.wallMin)} | ${fmt(sum.modelMin)} | ${fmt(sum.toolMin)} | ${k(sum.output)} | ${sum.calls} | ${sum.refusals} | ${toolText(sum.tools)} |`);
}

const main = profile(mainPath, { sidechainOnly: false });
const mainCalls = Object.values(main.tools).reduce((sum, n) => sum + n, 0);
console.log(`\nmain session: wall ${fmt(main.wallMin)} min (includes waits), model ${fmt(main.modelMin)} min, tool ${fmt(main.toolMin)} min (includes waiting for subagents and the PO), out ${k(main.output)}, cache read ${k(main.cacheRead)}, ${mainCalls} tool calls, ${main.refusals} refusals, Read/Grep/Glob median ${fmt(main.trivialMedianMs, 0)} ms over ${main.trivialCount}`);
console.log(`main tool mix: ${toolText(main.tools)}`);

// Tool time by kind: the median of a native Read/Grep/Glob is close to the pure hook cost per call on that host;
// Agent, TaskOutput and AskUserQuestion spans are waits, not work.
function spanTable(label, spans) {
  console.log(`\n${label}\n| tool kind | calls | sum min | median s | max s |\n|---|---|---|---|---|`);
  for (const [kind, values] of Object.entries(spans).sort((a, b) => b[1].reduce((s, v) => s + v, 0) - a[1].reduce((s, v) => s + v, 0))) {
    const sum = values.reduce((s, v) => s + v, 0);
    console.log(`| ${kind} | ${values.length} | ${fmt(sum / 60000)} | ${fmt(median(values) / 1000)} | ${fmt(Math.max(...values) / 1000)} |`);
  }
}
const roleSpans = new Map();
for (const row of rows) {
  const target = roleSpans.get(row.role) ?? {};
  for (const [kind, values] of Object.entries(row.toolSpans)) (target[kind] ??= []).push(...values);
  roleSpans.set(row.role, target);
}
spanTable("main session tool time by kind", main.toolSpans);
for (const [role, spans] of roleSpans) spanTable(`${role.replace("pipeline-core:", "")} tool time by kind`, spans);
