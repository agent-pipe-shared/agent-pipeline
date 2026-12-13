#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

import { createReadStream, lstatSync, readFileSync, readdirSync, statSync } from "node:fs";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { USAGE_ATTRIBUTION_LIMITS, UsageIngestionError, summarizeUsageAttribution } from "../lib/runner-usage-v1.mjs";
import { readProjectRouting } from "../lib/runner-profiles-v3.mjs";
import { countingFacts } from "../lib/usage-counting-rule.mjs";
import { KEY_SEP, SESSION_ID_RE, TIMELINE_MAX_BYTES, TIMELINE_MAX_LINES, actorFromSegments, skipInheritedCodexRecords, antigravityStepTimelineEvents, modelDriftWarning, observedModelsOfStepRecords, bucketOfAgentType, buildRoleSummary, buildRunSummary, buildTimeline, claudePhaseMarkers, codexRolloutRole, detectTimelineFormat, isTimelineObject, piiHits, readMeteringBundle, renderRunSummary, renderTimeline, rows, runUnitsOfDigest, usage } from "../lib/usage-ledger-core.mjs";
import { AUDIT_LIST_CAP } from "../lib/runner-transcript-recovery-cli-support.mjs";

// Default price file lives next to this script (repo-relative by construction,
// independent of the invoking cwd).
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));

const DEFAULT_PRICES_PATH = path.join(SCRIPT_DIR, "model-prices.json");

// The labelled list-price table of the Antigravity and Codex rows (C31-B11); the Claude path above never reads it.
const LIST_PRICES_PATH = path.join(SCRIPT_DIR, "..", "config", "model-list-prices.json");

// --- 0. Parse CLI arguments: root stays the mandatory first positional (GL-03);
//        everything else is an optional flag. ---
const argv = process.argv.slice(2);

// C32 (Codex greenfield report): a lone --help prints the usage on stdout and exits zero (usage() above is the error path and exits 1).
if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) {
  process.stdout.write([
    "Usage: usage-ledger.mjs <transcripts-root> [--session <uuid>] [--latest [projectDirName]] [--row [label]] [--prices <path>]",
    "       usage-ledger.mjs --metering <sanitized-bundle.json...>",
    "       usage-ledger.mjs --timeline <transcript-file> [--json]",
    "       usage-ledger.mjs --row [label] --antigravity-transcript <transcript-file> [--model <name>]",
    "       usage-ledger.mjs --row [label] --codex-rollout <transcript-file>",
    "       usage-ledger.mjs --run --root <project root> [--runner claude|codex|antigravity] [--since <ISO>] [--until <ISO>] [--session <id>...] [--json]",
    "Reads session transcripts and prints a usage table, a close-block cost row, a run timeline or a whole-run summary by role; it writes nothing.",
    "",
  ].join("\n"));
  process.exit(0);
}

// One transcript file read as JSONL records (a regular file, bounded size); an unreadable file prints `failMessage` (never the path) and exits 1.
// With `lineCap`, only that many non-empty lines are parsed; the rest are counted in `unreadLines` (the timeline degrades, it does not fail).
function readTranscriptRecords(file, failMessage, lineCap = Infinity) {
  let text;
  try {
    const info = lstatSync(file);
    if (!info.isFile() || info.size > TIMELINE_MAX_BYTES) throw new Error("not-readable");
    text = readFileSync(file, "utf8");
  } catch {
    console.error(failMessage);
    process.exit(1);
  }
  const records = [];
  let malformed = 0;
  let unreadLines = 0;
  let seen = 0;
  for (const line of text.split(/\r?\n/u)) {
    if (!line.trim()) continue;
    if (++seen > lineCap) { unreadLines++; continue; }
    try {
      records.push(JSON.parse(line));
    } catch {
      malformed++;
    }
  }
  return { records, malformed, unreadLines };
}

// C31-B5 (AC-112, lane L17): `--row [label] --antigravity-transcript <file>` and `--row [label] --codex-rollout <file>` print a
// token row for ONE transcript of those runners. Counts only: no path, no transcript text. C31-B11 (PO decision 2026-11-19): the dollar
// half is an ESTIMATE from the labelled list-price table (LIST_PRICES_PATH), always printed as "approx" with the table's asOf date and
// never as exact; with no usable model or no listed price it stays unavailable and says why. A file without a usable token record prints
// the same sentence as an empty `--row` and exits 0 (a missing row never fails a close).
//   antigravity  the step reader sums input, output and cache-read tokens per model step; the model is the one the steps record
//                (`model source: observed in the transcript`; several distinct models are all named and nothing is priced), and only
//                a transcript whose steps record none falls back to the `--model` argument, else the project's configured implement
//                route. A declared model of another family than the observed one prints `Warning MODEL-DRIFT`, a warning and never
//                a block. Cache-read tokens are counted IN ADDITION to input (whether input already includes them is not measured,
//                so this is an upper bound).
//   codex        the last complete cumulative `total_token_usage` of the rollout (the repository's own rule, runner-transcript-recovery
//                `codexUsage`), the model from `turn_context`; Codex defines `input_tokens` to include `cached_input_tokens`, so the
//                uncached part is input minus cached.
const TRANSCRIPT_ROW_FLAGS = ["--antigravity-transcript", "--codex-rollout"];

const ROW_MODEL_RE = /^[A-Za-z0-9._-]{1,80}$/u;

const isRowCounter = (value) => Number.isSafeInteger(value) && value >= 0;

function readListPrices() {
  try {
    const data = JSON.parse(readFileSync(LIST_PRICES_PATH, "utf8"));
    return data !== null && typeof data === "object" && typeof data.asOf === "string" && data.models !== null && typeof data.models === "object" ? data : null;
  } catch {
    return null;
  }
}

// The longest listed name that is a prefix of the model (after the tier/effort suffix is dropped), cut at a "-" boundary so that
// "gemini-3.8-flashy" never prices as "gemini-3.8-flash".
const MODEL_TIER_SUFFIX_RE = /(?:-tiered)?-(?:minimal|low|medium|high|xhigh|max)$/u;

function listPriceFor(table, model) {
  if (table === null) return { reason: "list-price table unreadable: plugins/pipeline-core/config/model-list-prices.json" };
  let name = model.toLowerCase();
  while (MODEL_TIER_SUFFIX_RE.test(name)) name = name.replace(MODEL_TIER_SUFFIX_RE, "");
  const listed = Object.keys(table.models).filter((key) => name === key || name.startsWith(`${key}-`)).sort((a, b) => b.length - a.length)[0];
  if (listed === undefined) return { reason: `no list price for ${model}` };
  const rates = table.models[listed];
  const valid = rates !== null && typeof rates === "object" && [rates.input, rates.output].every((value) => Number.isFinite(value) && value >= 0)
    && (rates.cachedInput === null || (Number.isFinite(rates.cachedInput) && rates.cachedInput >= 0));
  return valid ? { rates } : { reason: `list price for ${model} is malformed in plugins/pipeline-core/config/model-list-prices.json` };
}

// The dollar half of one row: an estimate from the list price, or "$ unavailable (<reason>)". `cachedInsideInput` says whether the
// cached counter is part of the input counter (Codex) or counted in addition to it (Antigravity, upper bound).
function listPriceHalf(model, counts, cachedInsideInput) {
  const table = readListPrices();
  const found = listPriceFor(table, model);
  if (!found.rates) return { priced: false, cell: `$ unavailable (${found.reason})` };
  const { rates } = found;
  const cacheRate = rates.cachedInput ?? rates.input;
  const usd = estimateUsd(
    { input: cachedInsideInput ? Math.max(0, counts.input - counts.cached) : counts.input, output: counts.output, cacheCreate5m: 0, cacheCreateUndetermined: 0, cacheCreate1h: 0, cacheRead: counts.cached },
    { input: rates.input, output: rates.output, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: cacheRate },
  );
  const rule = `${rates.cachedInput === null ? `the input price, ${rates.input} USD per 1M (no cached price listed, upper bound)` : `${rates.cachedInput} USD per 1M (listed cached-input price)`}${cachedInsideInput ? "" : ", counted in addition to input"}`;
  return { priced: true, asOf: table.asOf, cell: `approx $${fmtUsd(usd)} (estimate from list price, ${table.asOf}; cached tokens at ${rule})`, total: `TOTAL approx $${fmtUsd(usd)} (estimate from list price, ${table.asOf})` };
}

const ESTIMATE_NOTE = (asOf) => `the dollar half is an ESTIMATE from third-party list prices (table asOf ${asOf}, not verified against the vendor page, vendor pages win), not a billed amount`;

// The model of an Antigravity row: `--model`, else the project's configured implement route for Antigravity (read from
// `pipeline.user.yaml` in the working directory through the one route reader); null when neither names a model.
function antigravityRowModel(modelArg) {
  if (modelArg) return { model: modelArg, source: "argument" };
  try {
    const read = readProjectRouting(process.cwd());
    const value = read.source === "project" ? read.routing.duties?.implement?.antigravity?.selector?.value : undefined;
    if (typeof value === "string" && ROW_MODEL_RE.test(value)) return { model: value, source: "configured route" };
  } catch {
    // an unreadable routing file is the same as none: the row then says to pass --model
  }
  return null;
}

function antigravityRowLines(records, modelArg) {
  const steps = detectTimelineFormat(records) === "antigravity-steps"
    ? antigravityStepTimelineEvents(records).filter((event) => event.kind === "response" && event.usage && [event.usage.input, event.usage.output, event.usage.cacheRead].some((value) => value !== null))
    : [];
  if (steps.length === 0) return null;
  const sum = (key) => steps.reduce((total, event) => total + (event.usage[key] ?? 0), 0);
  const counts = { input: sum("input"), output: sum("output"), cached: sum("cacheRead") };
  const head = (key) => `- ${key}: ${fmtDe(counts.input)} in / ${fmtDe(counts.output)} out / n/a cache-write / ${fmtDe(counts.cached)} cache-read -> `;
  const declared = antigravityRowModel(modelArg);
  const observed = observedModelsOfStepRecords(records);
  const drift = modelDriftWarning(declared, observed);
  if (observed.length > 1) { // C75-C (R-2): several models in one transcript, no per-model split of the steps
    return [`${head(`${observed.join(", ")} (model source: observed in the transcript)`)}$ unavailable (several models in one transcript, no per-model split)`, "TOTAL: n/a (no model with known price)", ...(drift === null ? [] : [drift]), "",
      `Notes: token row from an Antigravity transcript, ${fmtDe(steps.length)} model step(s) summed; the transcript records ${observed.length} models, so no price applies; cache-write is not recorded.`];
  }
  const resolved = observed.length === 1 ? { model: observed[0], source: "observed in the transcript" } : declared;
  if (resolved === null) {
    return [
      `${head("antigravity-unrecorded")}$ unavailable (model not recorded; pass --model <name>)`,
      "TOTAL: n/a (no model recorded in this transcript, no dollar estimate)",
      "",
      `Notes: token row from an Antigravity transcript, ${fmtDe(steps.length)} model step(s) summed; the transcript records no model and no implement route is configured for this project, so no price applies and no dollar figure is computed (pass --model <name>); cache-write is not recorded.`,
    ];
  }
  const half = listPriceHalf(resolved.model, counts, false);
  return [
    `${head(`${resolved.model} (model source: ${resolved.source})`)}${half.cell}`,
    half.priced ? half.total : "TOTAL: n/a (no model with known price)",
    ...(drift === null ? [] : [drift]),
    "",
    half.priced
      ? `Notes: token row from an Antigravity transcript, ${fmtDe(steps.length)} model step(s) summed; ${ESTIMATE_NOTE(half.asOf)}; ${observed.length === 1 ? "the model is the one the transcript records" : `the transcript records no model, so the model comes from the ${resolved.source}`}; whether input already includes cached tokens is not measured, so they are counted in addition (upper bound); cache-write is not recorded.`
      : `Notes: token row from an Antigravity transcript, ${fmtDe(steps.length)} model step(s) summed; no list price applies to the model, so no dollar figure is computed; cache-write is not recorded.`,
  ];
}

function codexRowLines(records) {
  if (detectTimelineFormat(records) !== "codex") return null;
  let total = null;
  const models = new Set();
  for (const record of records) {
    if (!isTimelineObject(record) || !isTimelineObject(record.payload)) continue;
    if (record.type === "turn_context" && typeof record.payload.model === "string" && ROW_MODEL_RE.test(record.payload.model)) models.add(record.payload.model);
    const usageData = record.type === "event_msg" && record.payload.type === "token_count" ? record.payload.info?.total_token_usage : null;
    if (isTimelineObject(usageData) && ["input_tokens", "cached_input_tokens", "output_tokens"].every((key) => isRowCounter(usageData[key]))) total = usageData; // an invalid record never replaces a valid one
  }
  if (total === null) return null;
  const names = [...models].sort();
  const counts = { input: total.input_tokens, output: total.output_tokens, cached: total.cached_input_tokens };
  const label = names.length > 0 ? `${names.join(", ")} (model source: observed)` : "codex-unrecorded";
  const half = names.length === 1 ? listPriceHalf(names[0], counts, true)
    : { priced: false, cell: `$ unavailable (${names.length === 0 ? "model not recorded in this rollout" : "several models in one rollout, no per-model split"})` };
  return [
    `- ${label}: ${fmtDe(counts.input)} in / ${fmtDe(counts.output)} out / n/a cache-write / ${fmtDe(counts.cached)} cache-read -> ${half.cell}`,
    half.priced ? half.total : "TOTAL: n/a (no model with known price)",
    "",
    half.priced
      ? `Notes: token row from a Codex rollout, the last cumulative total of the session; ${ESTIMATE_NOTE(half.asOf)}; Codex counts cached tokens inside the input tokens, so only input minus cached is priced at the input price; output tokens include reasoning tokens as recorded; cache-write is not recorded.`
      : "Notes: token row from a Codex rollout, the last cumulative total of the session; no usable list price applies, so no dollar figure is computed; cache-write is not recorded.",
  ];
}

function runTranscriptRow(args, flag) {
  const agy = flag === "--antigravity-transcript";
  const form = `node plugins/pipeline-core/scripts/usage-ledger.mjs --row "<label>" ${flag} <transcript-file>${agy ? " [--model <name>]" : ""}`;
  const refuse = (why) => usage(`${flag} is exclusive: ${why} Runnable form: ${form}`);
  let file;
  let modelArg;
  let rowSeen = false;
  let label = "";
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--row") {
      rowSeen = true;
      if (args[i + 1] && !args[i + 1].startsWith("--")) label = args[++i];
    } else if (args[i] === flag) {
      if (file !== undefined) refuse("name the transcript once.");
      file = args[++i];
      if (!file || file.startsWith("--")) refuse("a <transcript-file> value is required.");
    } else if (args[i] === "--model") {
      if (!agy) refuse("--model names the model of an Antigravity row and is accepted only with --antigravity-transcript (a Codex rollout records its own model).");
      if (modelArg !== undefined) refuse("name --model once.");
      modelArg = args[++i];
      if (!modelArg || modelArg.startsWith("-") || !ROW_MODEL_RE.test(modelArg)) refuse("--model needs a model name of letters, digits, dot, dash or underscore (at most 80 characters).");
    } else refuse(`it accepts only --row [label] and ${flag} <file>${agy ? " [--model <name>]" : ""} (no transcripts root, no other flag).`);
  }
  if (!rowSeen) refuse("--row is required.");
  const { records } = readTranscriptRecords(file, `usage-ledger ${flag}: ${flag.slice(2)}-unreadable. Pass an existing regular transcript file: ${form}`);
  const rowLines = agy ? antigravityRowLines(records, modelArg) : codexRowLines(records);
  const fragment = label ? [`Session/Block: ${label}`] : [];
  if (rowLines === null) fragment.push("Tokens per `/usage` (collected, script): no records found for the selected session/filter.");
  else fragment.push("Tokens per `/usage` (collected, script):", ...rowLines);
  console.log(fragment.join("\n"));
  process.exit(0);
}

// C66 TG2: the agent type a Claude subagent's meta file records (`<name>.meta.json` beside `<name>.jsonl`, the file the host writes); null when absent or unreadable.
function metaAgentType(transcriptFile) {
  try {
    const meta = JSON.parse(readFileSync(`${transcriptFile.replace(/\.jsonl$/u, "")}.meta.json`, "utf8"));
    return isTimelineObject(meta) && typeof meta.agentType === "string" ? meta.agentType : null;
  } catch {
    return null;
  }
}

// The role summary of ONE timeline: Claude main = admin plus its direct `<session>/subagents/agent-*.jsonl` children (each by its meta file);
// a Claude subagent file = that one file by its meta file; Codex = main-session, or the role the child rollout records; other formats = none.
function roleSources(runner, file, actor, records) {
  const responsesOf = (recs, name) => buildTimeline("claude", recs, name, 0).responses;
  if (runner === "claude") {
    if (actor !== "main") {
      const agentType = metaAgentType(file);
      return buildRoleSummary([{ name: actor.slice("subagent:".length), bucket: bucketOfAgentType(agentType), source: "meta-file", agentType, responses: responsesOf(records, actor) }], null);
    }
    const sources = [{ name: "main", bucket: "admin", source: "main-session", agentType: null, responses: responsesOf(records, "main") }];
    let children = [];
    try {
      children = readdirSync(path.join(file.replace(/\.jsonl$/u, ""), "subagents"), { withFileTypes: true }).filter((entry) => entry.isFile() && entry.name.endsWith(".jsonl")).map((entry) => entry.name).sort();
    } catch {
      // no subagents directory: a session without children
    }
    for (const name of children) {
      const childFile = path.join(file.replace(/\.jsonl$/u, ""), "subagents", name);
      const agentType = metaAgentType(childFile);
      const childRecords = readTranscriptRecords(childFile, "usage-ledger --timeline: timeline-input-unreadable", TIMELINE_MAX_LINES).records;
      sources.push({ name: name.replace(/\.jsonl$/u, ""), bucket: bucketOfAgentType(agentType), source: "meta-file", agentType, responses: responsesOf(childRecords, name) });
    }
    return buildRoleSummary(sources, claudePhaseMarkers(records));
  }
  if (runner === "codex") {
    const { child, role } = codexRolloutRole(records);
    const responses = buildTimeline("codex", records, "main", 0).responses;
    return buildRoleSummary([child ? { name: "rollout", bucket: bucketOfAgentType(role), source: "rollout-field", agentType: role, responses } : { name: "main", bucket: "admin", source: "main-session", agentType: null, responses }], null);
  }
  return null;
}

// C75 AG: the records of the direct subagent files of a Claude main session file; the counting rule merges them into the session's net time (the files the role summary above reads).
function claudeChildRecordSets(file) {
  const directory = path.join(file.replace(/\.jsonl$/u, ""), "subagents");
  let names = [];
  try { names = readdirSync(directory, { withFileTypes: true }).filter((entry) => entry.isFile() && entry.name.endsWith(".jsonl")).map((entry) => entry.name).sort(); } catch { /* a session without children */ }
  return names.map((name) => readTranscriptRecords(path.join(directory, name), "usage-ledger --timeline: timeline-input-unreadable", TIMELINE_MAX_LINES).records);
}

function runTimeline(args) {
  if (args.includes("--row") || args.includes("--metering")) usage("--timeline is exclusive with --row and --metering.");
  let file;
  let json = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--timeline") {
      file = args[i + 1];
      if (!file || file.startsWith("--")) usage("--timeline requires a <file> value.");
      i++;
    } else if (args[i] === "--json") json = true;
    else usage("--timeline is exclusive: it accepts only one <file> and --json.");
  }
  const read = readTranscriptRecords(file, "usage-ledger --timeline: timeline-input-unreadable", TIMELINE_MAX_LINES);
  const runner = detectTimelineFormat(read.records);
  if (!runner) {
    console.error("usage-ledger --timeline: timeline-format-unknown");
    process.exit(1);
  }
  // C66 TG (T12): a Codex child rollout starts with the parent's lines; they are dropped and counted.
  const inherited = runner === "codex" ? skipInheritedCodexRecords(read.records) : { records: read.records, skipped: 0 };
  const partial = read.unreadLines > 0 || inherited.skipped > 0 ? { unreadLines: read.unreadLines, lineCap: TIMELINE_MAX_LINES, inheritedRecordsSkipped: inherited.skipped } : null;
  const actor = actorFromSegments(file.split(/[\\/]/u));
  const counting = countingFacts(runner, inherited.records, runner === "claude" && actor === "main" ? claudeChildRecordSets(file) : [], { childFile: actor !== "main" });
  const timeline = buildTimeline(runner, inherited.records, actor, read.malformed, partial, roleSources(runner, file, actor, inherited.records), counting);
  console.log(json ? JSON.stringify(timeline) : renderTimeline(timeline));
  process.exit(0);
}

const RUN_SESSION_ID_RE = /^(?!.*\.\.)[A-Za-z0-9][A-Za-z0-9._-]{1,127}$/u;
const ISO_TS_RE = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})?)?$/u;
function parseRunIsoMs(value) {
  const m = ISO_TS_RE.exec(value);
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) return null;
  if (m[4] !== undefined && (+m[4] > 23 || +m[5] > 59 || (m[6] !== undefined && +m[6] > 59))) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

// C73 G9a: `--run --root <project root> [--runner claude|codex|antigravity] [--since <ISO>] [--until <ISO>] [--session <id>...] [--json]` sums a whole run in one call.
async function runRunMode(args) {
  const form = "node plugins/pipeline-core/scripts/usage-ledger.mjs --run --root <project root> [--runner claude|codex|antigravity] [--since <ISO>] [--until <ISO>] [--session <id>...] [--json]";
  const refuse = (why) => usage(`--run is exclusive: ${why} Runnable form: ${form}`);
  const flags = new Map(), sessionIds = new Set();
  let json = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--run") continue;
    if (arg === "--json") { if (json) refuse("name --json once."); json = true; continue; }
    if (!["--root", "--runner", "--since", "--until", "--session"].includes(arg)) refuse(`it accepts only --root <dir>, --runner <name>, --since <ISO>, --until <ISO>, --session <id> and --json (not ${arg.startsWith("--") ? arg : "a bare value"}).`);
    if (arg !== "--session" && flags.has(arg)) refuse(`name ${arg} once.`);
    const value = args[++i];
    if (!value || value.startsWith("--")) refuse(`${arg} requires a value.`);
    if (arg === "--session") { if (!RUN_SESSION_ID_RE.test(value)) refuse("--session requires a valid session id."); sessionIds.add(value); }
    else flags.set(arg, value);
  }
  if (args.filter((arg) => arg === "--run").length !== 1) refuse("name --run once.");
  if (!flags.has("--root")) refuse("--root <project root> is required.");
  if (flags.has("--runner") && !["claude", "codex", "antigravity"].includes(flags.get("--runner"))) refuse("--runner is claude, codex or antigravity.");
  const sinceMs = flags.has("--since") ? parseRunIsoMs(flags.get("--since")) : null;
  if (flags.has("--since") && sinceMs === null) refuse("--since requires a valid ISO timestamp.");
  const untilMs = flags.has("--until") ? parseRunIsoMs(flags.get("--until")) : null;
  if (flags.has("--until") && untilMs === null) refuse("--until requires a valid ISO timestamp.");
  if (sinceMs !== null && untilMs !== null && sinceMs > untilMs) refuse("--since must not be after --until.");
  const { auditRunnerTranscripts } = await import("./runner-transcript-recovery.mjs");
  const base = { rootDir: flags.get("--root"), env: process.env, ...(flags.has("--runner") ? { runner: flags.get("--runner") } : {}) };
  const list = auditRunnerTranscripts(base);
  if (list.status !== "available") {
    console.error(`usage-ledger --run: ${list.reason ?? "audit-unavailable"}`);
    process.exit(1);
  }
  const selected = sessionIds.size > 0 ? list.sessions.filter((s) => sessionIds.has(s.sessionId)) : list.sessions;
  const entries = [];
  for (const session of selected) {
    const digest = auditRunnerTranscripts({ ...base, runner: list.runner, sessionId: session.sessionId, maxLines: Infinity });
    if (sinceMs !== null || untilMs !== null) {
      const ok = digest.status === "available";
      const firstMs = Date.parse((ok ? digest.summary?.firstTimestamp ?? digest.summary?.lastTimestamp : null) ?? session.lastModified ?? "");
      const lastMs = Date.parse((ok ? digest.summary?.lastTimestamp ?? digest.summary?.firstTimestamp : null) ?? session.lastModified ?? "");
      if (sinceMs !== null && (!Number.isFinite(lastMs) || lastMs < sinceMs)) continue;
      if (untilMs !== null && (!Number.isFinite(firstMs) || firstMs > untilMs)) continue;
    }
    entries.push(digest.status === "available" ? runUnitsOfDigest(list.runner, digest, AUDIT_LIST_CAP) : { unavailable: digest.reason ?? "audit-unavailable" });
  }
  const filtered = sessionIds.size > 0 || sinceMs !== null || untilMs !== null;
  const run = buildRunSummary(list.runner, filtered ? { ...list, total: entries.length } : list, entries);
  run.pii = "clean";
  const printed = json ? JSON.stringify(run) : renderRunSummary(run);
  const hits = piiHits(printed);
  if (hits.homePath + hits.userName + hits.email > 0) {
    console.error(`usage-ledger --run: pii-check-failed (home-path ${hits.homePath}, user-name ${hits.userName}, email ${hits.email}); nothing printed`);
    process.exit(1);
  }
  console.log(printed);
  process.exit(0);
}

if (argv.includes("--run")) await runRunMode(argv);

const transcriptRowFlag = argv.find((arg) => TRANSCRIPT_ROW_FLAGS.includes(arg));

if (transcriptRowFlag) runTranscriptRow(argv, transcriptRowFlag);

if (argv.includes("--timeline")) runTimeline(argv);

// Metering is intentionally an exclusive, selected-file mode. It never opens
// a transcript root, price table, provider endpoint, or directory tree.
if (argv[0] === "--metering") {
  const bundleFiles = argv.slice(1);
  if (bundleFiles.length === 0 || bundleFiles.length > USAGE_ATTRIBUTION_LIMITS.maxBundles || bundleFiles.some((entry) => entry.startsWith("--"))) usage("--metering requires a bounded list of sanitized bundle files and accepts no other flags.");
  try {
    const bundles = bundleFiles.map(readMeteringBundle);
    console.log(JSON.stringify(summarizeUsageAttribution(bundles)));
    process.exit(0);
  } catch (error) {
    const code = error instanceof UsageIngestionError ? error.code : "usage-attribution-input-invalid";
    console.error(`usage-ledger --metering: ${code}`);
    process.exit(1);
  }
}

const root = argv[0];

if (!root) usage("Missing required argument: transcripts root directory.");

let rootStat;

try {
  rootStat = statSync(root);
} catch {
  usage(`Transcripts root not found or unreadable: ${root}`);
}
if (!rootStat.isDirectory()) usage(`Transcripts root is not a directory: ${root}`);

let sessionFilter = null; // set directly by --session, or resolved via --latest below

let latestRequested = false;

let latestProjectDirName;

let rowMode = false;

let rowLabel = "";

let pricesPathArg;

for (let i = 1; i < argv.length; i++) {
  const arg = argv[i];
  if (arg === "--session") {
    const value = argv[++i];
    if (!value) usage("--session requires a <uuid> value.");
    sessionFilter = value;
  } else if (arg === "--latest") {
    latestRequested = true;
    if (argv[i + 1] && !argv[i + 1].startsWith("--")) latestProjectDirName = argv[++i];
  } else if (arg === "--row") {
    rowMode = true;
    if (argv[i + 1] && !argv[i + 1].startsWith("--")) rowLabel = argv[++i];
  } else if (arg === "--prices") {
    const value = argv[++i];
    if (!value) usage("--prices requires a <path> value.");
    pricesPathArg = value;
  } else {
    usage(`Unknown argument: ${arg}`);
  }
}

if (sessionFilter && latestRequested) usage("--session and --latest are mutually exclusive.");

// --- 0b. Resolve --latest to a concrete session id (self-evidence to stderr). ---
function listProjectDirs(dir) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.filter((e) => e.isDirectory()).map((e) => e.name);
}

function resolveLatestSession(transcriptsRoot, projectDirName) {
  let targetDirName = projectDirName;
  if (!targetDirName) {
    const projectDirs = listProjectDirs(transcriptsRoot);
    if (projectDirs.length === 0) usage(`--latest: no project directories found under root: ${transcriptsRoot}`);
    if (projectDirs.length > 1) {
      usage(
        `--latest: multiple project directories under root; specify one explicitly (--latest <projectDirName>). Candidates: ${projectDirs.join(", ")}`,
      );
    }
    targetDirName = projectDirs[0];
  }
  const targetDir = path.join(transcriptsRoot, targetDirName);
  let dirStat;
  try {
    dirStat = statSync(targetDir);
  } catch {
    usage(`--latest: project directory not found: ${targetDir}`);
    return;
  }
  if (!dirStat.isDirectory()) usage(`--latest: not a directory: ${targetDir}`);

  let entries;
  try {
    entries = readdirSync(targetDir, { withFileTypes: true });
  } catch {
    usage(`--latest: project directory unreadable: ${targetDir}`);
    return;
  }
  const sessionFiles = entries
    .filter((e) => e.isFile() && e.name.endsWith(".jsonl") && SESSION_ID_RE.test(path.basename(e.name, ".jsonl")))
    .map((e) => {
      const full = path.join(targetDir, e.name);
      const stat = statSync(full);
      return {
        sessionId: path.basename(e.name, ".jsonl"),
        file: full,
        mtimeMs: stat.mtimeMs,
        mtimeIso: stat.mtime.toISOString(),
      };
    });
  if (sessionFiles.length === 0) usage(`--latest: no session files found in project directory: ${targetDir}`);
  sessionFiles.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const chosen = sessionFiles[0];
  console.error(
    `--latest: project "${targetDirName}" -> selected session ${chosen.sessionId} (file: ${chosen.file}, last modified ${chosen.mtimeIso}; ${sessionFiles.length} session file(s) considered).`,
  );
  return chosen.sessionId;
}

if (latestRequested) sessionFilter = resolveLatestSession(root, latestProjectDirName);

// --- 1. Collect all .jsonl files under root (manual recursive walk; no Node-version
//        dependent readdir(recursive) quirks). Read-only: only stat + readdir calls.
//        Depth-unlimited by construction (the stack loop pushes every directory it
//        finds, however deep) — this already covers arbitrary nesting under
//        `<sessionId>/subagents/**`, including `subagents/workflows/wf_*/**`
//        workflow-subagent trees (verified against a live wf_* tree): no separate
//        "subagents" or "workflows" special-casing is
//        needed or present. ---
function collectJsonlFiles(dir) {
  const out = [];
  const stack = [dir];
  while (stack.length) {
    const current = stack.pop();
    let entries;
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      continue; // unreadable directory (permissions/race) — skip, not fatal
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
        out.push(full);
      }
    }
  }
  return out;
}

// --- 2. Derive (project, sessionId) for a transcript file, independent of the
//        record content — used only as a fallback when a record lacks sessionId. ---
function deriveFromPath(filePath) {
  const rel = path.relative(root, filePath);
  const segments = rel.split(path.sep);
  const project = segments[0] || "(unknown-project)";
  // Main session file: <project>/<sessionId>.jsonl
  // Subagent transcript: <project>/<sessionId>/subagents/agent-*.jsonl
  let sessionId = path.basename(filePath, ".jsonl");
  if (!SESSION_ID_RE.test(sessionId)) {
    const sessionSeg = segments.find((s) => SESSION_ID_RE.test(s));
    sessionId = sessionSeg || sessionId;
  }
  return { project, sessionId };
}

// Derives the "actor" label for a transcript file: "main" for the top-level
// session file, "subagent:<basename>" for anything under a `subagents/`
// directory (basename only, e.g. `agent-<uuid>` — never a path). See the
// "Activity accounting" doc block above.
function actorOf(filePath) {
  return actorFromSegments(path.relative(root, filePath).split(path.sep));
}

function emptyAgg() {
  return {
    messages: 0,
    input: 0,
    output: 0,
    cacheCreate: 0,
    cacheCreate5m: 0,
    cacheCreate1h: 0,
    cacheCreateUndetermined: 0, // cache-write tokens whose TTL couldn't be read
    cacheRead: 0,
    firstTs: null,
  };
}

const files = collectJsonlFiles(root);

// key: `${project}${KEY_SEP}${sessionId}${KEY_SEP}${model}${KEY_SEP}${actor}` -> turn/tool-call agg
// (see "Activity accounting" doc block above). Scoped identically to `rows`
// (only records passing the active --session/--latest selection are added).
const activity = new Map();

let malformedLines = 0;

let assistantRecords = 0; // raw assistant-usage records seen, BEFORE message.id dedup

let unreadableFiles = 0;

let duplicateRecordsSkipped = 0; // records dropped because their message.id was already seen in this file

let idlessRecords = 0; // assistant-usage records with no message.id — dedup impossible, counted individually

let filesConsumedForSelection = 0; // only meaningful when sessionFilter is set (--session/--latest)

// Accumulates one (already deduped, or declared-fallback id-less) usage record
// into the per-(project,session,model) aggregate. Shared by both the id-based
// dedup path and the id-less per-record fallback path.
function accumulate(project, sessionId, model, usageData, timestamp) {
  const key = `${project}${KEY_SEP}${sessionId}${KEY_SEP}${model}`;
  let agg = rows.get(key);
  if (!agg) {
    agg = emptyAgg();
    rows.set(key, agg);
  }
  agg.messages++;
  agg.input += Number(usageData.input_tokens) || 0;
  agg.output += Number(usageData.output_tokens) || 0;
  const cacheCreateTotal = Number(usageData.cache_creation_input_tokens) || 0;
  agg.cacheCreate += cacheCreateTotal;
  const breakdown = usageData.cache_creation;
  const has5m = breakdown && typeof breakdown.ephemeral_5m_input_tokens === "number";
  const has1h = breakdown && typeof breakdown.ephemeral_1h_input_tokens === "number";
  if (has5m || has1h) {
    agg.cacheCreate5m += Number(breakdown.ephemeral_5m_input_tokens) || 0;
    agg.cacheCreate1h += Number(breakdown.ephemeral_1h_input_tokens) || 0;
  } else if (cacheCreateTotal > 0) {
    agg.cacheCreateUndetermined += cacheCreateTotal; // TTL not distinguishable — assumed 5m at pricing time
  }
  agg.cacheRead += Number(usageData.cache_read_input_tokens) || 0;
  if (timestamp) {
    if (!agg.firstTs || timestamp < agg.firstTs) agg.firstTs = timestamp;
  }
}

function emptyActivity() {
  return {
    turnIds: new Set(), // distinct message.id seen (a duplicate stream-update record adds nothing new)
    idlessTurns: 0, // records with no message.id — can't be deduped, counted individually (declared fallback)
    toolCallIds: new Set(), // distinct tool_use block id seen, across ALL raw records (not only the deduped-last one)
    toolCallsUnidentified: 0, // tool_use blocks with no id — can't be deduped, counted individually (defensive)
  };
}

// Records one raw assistant record's contribution to turn/tool-call counts.
// Called once per raw record (unlike `accumulate`, which runs once per
// deduped message.id) — see the "Activity accounting" doc block above for why
// tool-call dedup does not depend on message-level dedup.
function recordActivity(project, sessionId, model, actor, id, content) {
  const key = `${project}${KEY_SEP}${sessionId}${KEY_SEP}${model}${KEY_SEP}${actor}`;
  let agg = activity.get(key);
  if (!agg) {
    agg = emptyActivity();
    activity.set(key, agg);
  }
  if (id) agg.turnIds.add(id);
  else agg.idlessTurns++;
  if (Array.isArray(content)) {
    for (const block of content) {
      if (!block || block.type !== "tool_use") continue;
      if (typeof block.id === "string" && block.id) agg.toolCallIds.add(block.id);
      else agg.toolCallsUnidentified++;
    }
  }
}

if (true) {
for (const file of files) {
  const { project: pathProject, sessionId: pathSessionId } = deriveFromPath(file);
  const fileActor = actorOf(file);
  let rl;
  try {
    rl = createInterface({ input: createReadStream(file, { encoding: "utf8" }), crlfDelay: Infinity });
  } catch {
    unreadableFiles++;
    continue;
  }
  const matchedSelection = await processLines(rl, pathProject, pathSessionId, fileActor);
  if (sessionFilter && matchedSelection) filesConsumedForSelection++;
}
}

// Reads one transcript file end-to-end, dedupes assistant-usage records by
// `message.id` WITHIN this file ("last record per id wins" — duplicates
// are proven byte-identical re-emissions, see schema notes above), and only then
// accumulates the deduped set into the shared `rows` map. Records without a
// `message.id` cannot be deduped and are accumulated immediately, individually
// (declared fallback). Returns whether this file contributed at least one
// record matching `sessionFilter` (undefined/ignored when no filter is active).
async function processLines(rl, pathProject, pathSessionId, fileActor) {
  const lastById = new Map(); // message.id -> latest {sessionId, model, usageData, timestamp} seen in this file
  let matchedSelection = false;

  for await (const line of rl) {
    if (!line.trim()) continue;
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      malformedLines++;
      continue;
    }
    if (!record || record.type !== "assistant") continue;
    const message = record.message;
    const usageData = message && message.usage;
    const model = message && message.model;
    if (!usageData || !model || model === "<synthetic>") continue;

    assistantRecords++;
    const sessionId = typeof record.sessionId === "string" && record.sessionId ? record.sessionId : pathSessionId;
    const id = message.id;

    const inSelection = !sessionFilter || sessionId === sessionFilter; // --session / --latest scoping

    if (inSelection) recordActivity(pathProject, sessionId, model, fileActor, id, message.content);

    if (!id) {
      if (inSelection) idlessRecords++; // diagnostic scoped to the active selection, not the whole root
      if (!inSelection) continue;
      accumulate(pathProject, sessionId, model, usageData, record.timestamp);
      if (sessionFilter) matchedSelection = true;
      continue;
    }

    if (lastById.has(id) && inSelection) duplicateRecordsSkipped++; // diagnostic scoped to the active selection
    lastById.set(id, { sessionId, model, usageData, timestamp: record.timestamp }); // last write wins
  }

  for (const { sessionId, model, usageData, timestamp } of lastById.values()) {
    if (sessionFilter && sessionId !== sessionFilter) continue; // --session / --latest scoping
    accumulate(pathProject, sessionId, model, usageData, timestamp);
    if (sessionFilter) matchedSelection = true;
  }

  return matchedSelection;
}

// --- 1b. Dedup/coverage self-evidence (stderr) — printed for
//         BOTH output modes, independent of --row vs. default table. ---
if (sessionFilter) {
  console.error(
    `Session filter ${sessionFilter}: ${filesConsumedForSelection} of ${files.length} transcript file(s) under root contained matching records (recursive discovery under every subdirectory, incl. subagents/** and workflows/wf_* trees).`,
  );
}

if (idlessRecords > 0) {
  console.error(
    `Warning: ${idlessRecords} assistant-usage record(s) had no message.id — counted individually (dedup fallback), no de-duplication possible for these.`,
  );
}

if (duplicateRecordsSkipped > 0) {
  console.error(
    `Dedup: ${duplicateRecordsSkipped} duplicate usage record(s) skipped (same message.id repeated within one transcript file; last record kept — duplicates proven byte-identical, see schema notes).`,
  );
}

// --- 3. Build the per-(project,session,model) entries — shared by both output modes. ---
function fmt(n) {
  return n.toLocaleString("en-US");
}

const entries = [...rows.entries()].map(([key, agg]) => {
  const [project, sessionId, model] = key.split(KEY_SEP);
  const total = agg.input + agg.output + agg.cacheCreate + agg.cacheRead;
  return { project, sessionId, model, total, ...agg };
});

entries.sort((a, b) => b.total - a.total);

if (rowMode) {
  renderRow();
} else {
  renderTable();
}

// --- 4a. Default output: full markdown table (unchanged since the initial implementation). ---
function renderTable() {
  const grand = entries.reduce(
    (acc, e) => {
      acc.messages += e.messages;
      acc.input += e.input;
      acc.output += e.output;
      acc.cacheCreate += e.cacheCreate;
      acc.cacheRead += e.cacheRead;
      acc.total += e.total;
      return acc;
    },
    { messages: 0, input: 0, output: 0, cacheCreate: 0, cacheRead: 0, total: 0 },
  );

  const lines = [];
  lines.push(`# Usage Ledger — token aggregation (${new Date().toISOString().slice(0, 10)})`);
  lines.push("");
  lines.push(
    `Root: \`${root}\` · Files scanned: ${files.length} (${unreadableFiles} unreadable) · Assistant records: ${assistantRecords} · Malformed lines skipped: ${malformedLines}`,
  );
  lines.push("");
  lines.push("| Project | Session | Model | Msgs | Input | Output | Cache-Create | Cache-Read | Total | First seen |");
  lines.push("|---|---|---|---|---|---|---|---|---|---|");
  for (const e of entries) {
    const firstSeen = e.firstTs ? e.firstTs.slice(0, 10) : "n/a";
    lines.push(
      `| ${e.project} | ${e.sessionId} | ${e.model} | ${fmt(e.messages)} | ${fmt(e.input)} | ${fmt(e.output)} | ${fmt(e.cacheCreate)} | ${fmt(e.cacheRead)} | ${fmt(e.total)} | ${firstSeen} |`,
    );
  }
  lines.push(
    `| **TOTAL** | | | ${fmt(grand.messages)} | ${fmt(grand.input)} | ${fmt(grand.output)} | ${fmt(grand.cacheCreate)} | ${fmt(grand.cacheRead)} | ${fmt(grand.total)} | |`,
  );

  console.log(lines.join("\n"));
  process.exit(0);
}

// --- 4b. `--row` output: ONE MP-20-compatible, path-free, English-language fragment. ---
function familyOf(model) {
  const m = model.toLowerCase();
  if (m.includes("fable")) return "fable";
  if (m.includes("opus")) return "opus";
  if (m.includes("sonnet")) return "sonnet";
  if (m.includes("haiku")) return "haiku";
  return null;
}

function loadPrices(pricesPath) {
  let raw;
  try {
    raw = readFileSync(pricesPath, "utf8");
  } catch {
    usage(`--row: price file not found or unreadable: ${pricesPath}`);
    return;
  }
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    usage(`--row: price file is not valid JSON: ${pricesPath}`);
    return;
  }
  if (!data || !data.families) usage(`--row: price file missing "families" object: ${pricesPath}`);
  return data;
}

function fmtDe(n) {
  return n.toLocaleString("de-DE");
}

function fmtUsd(n) {
  return n.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// Groups the already (optionally session-)filtered entries by model only —
// `--row` reports one estimate per model, not per project/session.
function groupByModel(list) {
  const map = new Map();
  for (const e of list) {
    let agg = map.get(e.model);
    if (!agg) {
      agg = emptyAgg();
      map.set(e.model, agg);
    }
    agg.messages += e.messages;
    agg.input += e.input;
    agg.output += e.output;
    agg.cacheCreate += e.cacheCreate;
    agg.cacheCreate5m += e.cacheCreate5m;
    agg.cacheCreate1h += e.cacheCreate1h;
    agg.cacheCreateUndetermined += e.cacheCreateUndetermined;
    agg.cacheRead += e.cacheRead;
  }
  return map;
}

function estimateUsd(agg, rates) {
  if (!rates) return null; // unknown model id — never guessed
  const cacheWrite5mBillable = agg.cacheCreate5m + agg.cacheCreateUndetermined; // declared 5m assumption
  const cacheWrite1hBillable = agg.cacheCreate1h;
  return (
    (agg.input * rates.input +
      agg.output * rates.output +
      cacheWrite5mBillable * rates.cacheWrite5m +
      cacheWrite1hBillable * rates.cacheWrite1h +
      agg.cacheRead * rates.cacheRead) /
    1_000_000
  );
}

// Aggregates the `activity` map (keyed per project/session/model/actor) down
// to per-(model, actor) totals — same granularity drop as `groupByModel`
// already applies to tokens (session identity is scoping-only, never shown).
function summarizeActivity() {
  const byModelActor = new Map(); // `${model}${KEY_SEP}${actor}` -> {model, actor, turns, toolCalls, toolCallsUnidentified}
  for (const [key, agg] of activity.entries()) {
    const parts = key.split(KEY_SEP);
    const model = parts[2];
    const actor = parts[3];
    const groupKey = `${model}${KEY_SEP}${actor}`;
    let entry = byModelActor.get(groupKey);
    if (!entry) {
      entry = { model, actor, turns: 0, toolCalls: 0, toolCallsUnidentified: 0 };
      byModelActor.set(groupKey, entry);
    }
    entry.turns += agg.turnIds.size + agg.idlessTurns;
    entry.toolCalls += agg.toolCallIds.size;
    entry.toolCallsUnidentified += agg.toolCallsUnidentified;
  }
  return [...byModelActor.values()].sort((a, b) => b.turns - a.turns);
}

function renderRow() {
  const pricesPath = pricesPathArg || DEFAULT_PRICES_PATH;
  const prices = loadPrices(pricesPath);
  const byModel = groupByModel(entries);

  const fragment = [];
  if (rowLabel) fragment.push(`Session/Block: ${rowLabel}`);

  if (byModel.size === 0) {
    fragment.push("Tokens per `/usage` (collected, script): no records found for the selected session/filter.");
    console.log(fragment.join("\n"));
    process.exit(0);
    return;
  }

  const modelRows = [...byModel.entries()]
    .map(([model, agg]) => ({ model, agg, total: agg.input + agg.output + agg.cacheCreate + agg.cacheRead }))
    .sort((a, b) => b.total - a.total);

  let totalUsd = 0;
  let anyKnown = false;
  let anyUnknown = false;
  let undeterminedTotal = 0;
  const perModelLines = modelRows.map(({ model, agg }) => {
    const rates = prices.families[familyOf(model) ?? ""];
    const usd = estimateUsd(agg, rates);
    let dollarLabel;
    if (usd === null) {
      // Unpriced/unknown model: no $ estimate is computed for it, so its
      // TTL-undetermined cache-write tokens never fed a "5m-Satz angenommen" price
      // calculation either — excluded from undeterminedTotal (the footnote must
      // only count tokens that actually fed a computed estimate).
      anyUnknown = true;
      dollarLabel = "n/a (price unknown)";
    } else {
      anyKnown = true;
      totalUsd += usd;
      undeterminedTotal += agg.cacheCreateUndetermined;
      dollarLabel = `$${fmtUsd(usd)} (estimated)`;
    }
    return `- ${model}: ${fmtDe(agg.input)} in / ${fmtDe(agg.output)} out / ${fmtDe(agg.cacheCreate)} cache-write / ${fmtDe(agg.cacheRead)} cache-read -> ${dollarLabel}`;
  });

  fragment.push("Tokens per `/usage` (collected, script):");
  fragment.push(...perModelLines);
  if (anyKnown) {
    const suffix = anyUnknown ? " — excludes models with unknown price (see above)" : "";
    fragment.push(`TOTAL ≈ $${fmtUsd(totalUsd)} (estimated)${suffix}`);
  } else {
    fragment.push("TOTAL: n/a (no model with known price)");
  }
  fragment.push("");
  fragment.push(
    `Notes: $ values estimated, price table asOf ${prices.asOf ?? "n/a"} (${path.basename(pricesPath)}); cache TTL per model taken from the transcript (ephemeral_5m/1h) where present, otherwise 5m rate assumed (declared assumption${undeterminedTotal > 0 ? `, ${fmtDe(undeterminedTotal)} cache-write tokens without TTL data` : ""}).`,
  );

  const activitySummary = summarizeActivity();
  if (activitySummary.length > 0) {
    let totalTurns = 0;
    let totalToolCalls = 0;
    let totalUnidentified = 0;
    const activityLines = activitySummary.map((e) => {
      totalTurns += e.turns;
      totalToolCalls += e.toolCalls;
      totalUnidentified += e.toolCallsUnidentified;
      return `- ${e.model} / ${e.actor}: ${fmtDe(e.turns)} turn(s) / ${fmtDe(e.toolCalls)} tool call(s)`;
    });
    fragment.push("");
    fragment.push("Turns / tool calls per `/usage` (collected, script):");
    fragment.push(...activityLines);
    fragment.push(
      `TOTAL: ${fmtDe(totalTurns)} turn(s) / ${fmtDe(totalToolCalls)} tool call(s)` +
        (totalUnidentified > 0
          ? ` (+ ${fmtDe(totalUnidentified)} tool-use block(s) without an id, counted individually — dedup not possible)`
          : ""),
    );
  }

  console.log(fragment.join("\n"));
  process.exit(0);
}
