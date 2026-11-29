#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * check-sync-spawn-stdin.mjs -- the ratchet that keeps synchronous spawns with a stdin pipe from growing (C70 R, intake X3, AC-264).
 *
 * Why: under the default Codex sandbox profile a synchronous spawn with a stdin pipe reports EPERM or hangs, and a Node child on a stdout pipe
 * delivers 0 bytes (specs/sprint-alfred-epic/plans/c70/codex-sandbox-measurement-2026-11-28.md). plugins/pipeline-core/lib/sync-process.mjs is the
 * working route; the calls that still bypass it stay for now and must not grow.
 *
 * Two classes are counted per production file and ratcheted separately in harness/config/sync-spawn-stdin-baseline.json:
 *   stdinPipe       calls of spawnSync / execFileSync / execSync from node:child_process whose stdin can be a pipe: no options, no `stdio`, `stdio`
 *                   'pipe' (or 'overlapped'), `stdio[0]` 'pipe' or absent, an `input` option, or a shape that is not statically readable (an
 *                   options variable, a spread, a non-literal stdio): the check stays conservative. stdin 'ignore', 'inherit' or a number does not count.
 *   nodeStdoutPipe  synchronous spawns (the three above AND the sync-process helper) whose command is process.execPath or `node` and whose stdout can
 *                   be a pipe, without the helper's `outputThroughFiles: true`.
 * Calls through lib/sync-process.mjs never count in the first class; the helper file itself is not scanned.
 *
 * File rule (taken from plugins/pipeline-core/scripts/architecture-boundary-check.mjs `isTestOrSupportFile`, the production-only rule of its
 * contract-bypass ratchet): production files under plugins/pipeline-core/{lib,scripts,hooks}, harness and scripts (.mjs, .cjs, .js), without a
 * test file (`.test.`/`.spec.` infix, `_test` suffix, `test_` prefix, a test/tests/__tests__/spec directory), a test-support file
 * (`*.fixture.*`, `test-*-fixture.*`) or a `fixtures` directory.
 *
 * Usage: node harness/scripts/check-sync-spawn-stdin.mjs [--root <dir>] [--baseline <file>] [--write-baseline]
 *   exit 0 pass; 1 growth or a new file (or a refused write); 2 usage or an unreadable baseline.
 *   --write-baseline records the current counts on the first run and afterwards only LOWERS recorded counts; it never raises one and never adds a file.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const BASELINE_PATH = "harness/config/sync-spawn-stdin-baseline.json";
export const HELPER_PATH = "plugins/pipeline-core/lib/sync-process.mjs";
const SCAN_ROOTS = ["plugins/pipeline-core/lib", "plugins/pipeline-core/scripts", "plugins/pipeline-core/hooks", "harness", "scripts"];
const CLASSES = ["stdinPipe", "nodeStdoutPipe"];
const SPELLING = {
  stdinPipe: "use lib/sync-process.mjs (spawnSyncClosed / execFileSyncClosed), or pass stdin 'ignore' (stdio: ['ignore', ...])",
  nodeStdoutPipe: "use lib/sync-process.mjs with outputThroughFiles: true, or pass stdout 'inherit'/'ignore' (a Node child on a stdout pipe delivers 0 bytes in the sandbox)",
};
const LABEL = { stdinPipe: "synchronous spawn with a stdin pipe", nodeStdoutPipe: "synchronous Node spawn on a stdout pipe" };

// --- the file rule (copied from architecture-boundary-check.mjs) ---
const TEST_DIRECTORIES = new Set(["test", "tests", "__tests__", "spec"]);
const isTestFile = (file) => /\.(?:test|spec)\.[^./]+$/u.test(file) || /_test\.[^./]+$/u.test(file) || /(?:^|\/)test_[^/]+$/u.test(file)
  || file.split("/").slice(0, -1).some((segment) => TEST_DIRECTORIES.has(segment));
const TEST_SUPPORT_NAME = /\.fixture\.[^./]+$|(?:^|\/)test-[^/]+-fixture\.[^./]+$/u;
const isExcluded = (file) => isTestFile(file) || TEST_SUPPORT_NAME.test(file) || file.split("/").includes("fixtures") || file === HELPER_PATH;

/** `clean`: comments blanked; `code`: comments blanked and string/template contents blanked. Same length and offsets as the source. */
function mask(text) {
  const clean = text.split("");
  const code = text.split("");
  const blank = (arr, from, to) => { for (let k = from; k < to; k++) if (arr[k] !== "\n") arr[k] = " "; };
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === "/" && text[i + 1] === "/") {
      let end = text.indexOf("\n", i); if (end < 0) end = text.length;
      blank(clean, i, end); blank(code, i, end); i = end;
    } else if (c === "/" && text[i + 1] === "*") {
      let end = text.indexOf("*/", i + 2); end = end < 0 ? text.length : end + 2;
      blank(clean, i, end); blank(code, i, end); i = end;
    } else if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < text.length && text[j] !== c && (c === "`" || text[j] !== "\n")) j += text[j] === "\\" ? 2 : 1;
      for (let k = i + 1; k < Math.min(j, text.length); k++) if (code[k] !== "\n") code[k] = "_";
      i = j + 1;
    } else i++;
  }
  return { clean: clean.join(""), code: code.join("") };
}

function splitTop(code, clean, from, to) {
  const parts = [];
  let depth = 0; let start = from;
  for (let k = from; k < to; k++) {
    const c = code[k];
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") depth--;
    else if (c === "," && depth === 0) { parts.push(clean.slice(start, k).trim()); start = k + 1; }
  }
  const last = clean.slice(start, to).trim();
  if (last !== "" || parts.length > 0) parts.push(last);
  return parts;
}

function callArgs(code, clean, open) {
  let depth = 0;
  for (let k = open; k < code.length; k++) {
    const c = code[k];
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") { depth--; if (depth === 0) return splitTop(code, clean, open + 1, k).filter((arg) => arg !== ""); }
  }
  return null; // unbalanced: not statically readable
}

const FUNCTIONS = new Set(["spawnSync", "execFileSync", "execSync"]);
const CP = String.raw`["'](?:node:)?child_process["']`;

function nameList(list) {
  return list.split(",").map((part) => part.trim()).filter(Boolean).map((part) => {
    const m = /^(\w+)\s*(?:(?:as|:)\s*(\w+))?$/u.exec(part);
    return m ? { imported: m[1], local: m[2] ?? m[1] } : null;
  }).filter(Boolean);
}

function bindings(clean) {
  const named = []; const spaces = [];
  for (const m of clean.matchAll(new RegExp(String.raw`import\s*\{([^}]*)\}\s*from\s*${CP}`, "gu"))) for (const n of nameList(m[1])) if (FUNCTIONS.has(n.imported)) named.push({ ...n, helper: false });
  for (const m of clean.matchAll(new RegExp(String.raw`(?:const|let|var)\s*\{([^}]*)\}\s*=\s*require\(\s*${CP}\s*\)`, "gu"))) for (const n of nameList(m[1])) if (FUNCTIONS.has(n.imported)) named.push({ ...n, helper: false });
  for (const m of clean.matchAll(new RegExp(String.raw`import\s+(?:\*\s+as\s+)?(\w+)\s+from\s*${CP}`, "gu"))) spaces.push(m[1]);
  for (const m of clean.matchAll(new RegExp(String.raw`(?:const|let|var)\s+(\w+)\s*=\s*require\(\s*${CP}\s*\)`, "gu"))) spaces.push(m[1]);
  for (const m of clean.matchAll(/import\s*\{([^}]*)\}\s*from\s*["'][^"']*sync-process\.mjs["']/gu)) {
    for (const n of nameList(m[1])) if (n.imported === "spawnSyncClosed") named.push({ ...n, imported: "spawnSync", helper: true }); else if (n.imported === "execFileSyncClosed") named.push({ ...n, imported: "execFileSync", helper: true });
  }
  return { named, spaces };
}

const UNREADABLE = Symbol("unreadable");

/** The options of a call as `{ readable, input, outputThroughFiles, stdio }` where stdio is the source text or undefined. */
function readOptions(kind, args) {
  if (args.some((arg) => arg.startsWith("..."))) return { readable: false };
  let text;
  if (kind === "execSync") text = args[1];
  else if (args.length >= 3) text = args[2];
  else if (args.length === 2 && args[1].startsWith("{")) text = args[1];
  if (text === undefined) return { readable: true, input: false, outputThroughFiles: false, stdio: undefined };
  if (!text.startsWith("{")) return { readable: false };
  const props = new Map(); let readable = true;
  for (const prop of splitTop(maskBrackets(text), text, 1, text.length - 1)) {
    if (prop === "") continue;
    if (prop.startsWith("...")) { readable = false; continue; }
    const m = /^["']?([\w$]+)["']?\s*(?::([\s\S]*))?$/u.exec(prop);
    if (!m) { readable = false; continue; }
    props.set(m[1], m[2] === undefined ? UNREADABLE : m[2].trim());
  }
  return { readable, input: props.has("input"), outputThroughFiles: props.has("outputThroughFiles") && props.get("outputThroughFiles") !== "false", stdio: props.get("stdio") };
}

function maskBrackets(text) { return mask(text).code; }

/** `pipe`, `closed` or `unknown` for stdio descriptor `index` (0 stdin, 1 stdout). */
function descriptor(options, index) {
  const value = options.stdio;
  if (value === undefined) return "pipe";
  if (value === UNREADABLE) return "unknown";
  const word = (v) => (v === "ignore" || v === "inherit" || /^\d+$/u.test(v) ? "closed" : v === "pipe" || v === "overlapped" || v === "undefined" || v === "null" || v === "" ? "pipe" : "unknown");
  const literal = /^["'](\w+)["']$/u.exec(value);
  if (literal) return word(literal[1]);
  if (value.startsWith("[") && value.endsWith("]")) {
    const inner = value.slice(1, -1);
    const elements = splitTop(maskBrackets(inner), inner, 0, inner.length);
    const element = (elements[index] ?? "").trim();
    const lit = /^["'](\w+)["']$/u.exec(element);
    return word(lit ? lit[1] : element);
  }
  return "unknown";
}

const NODE_COMMAND = /^(?:process\.execPath|process\.argv\[0\])$|^["'`]node(?:\.exe)?(?:["'`]|\s)|^[`"']?\\?"?\$\{process\.execPath\}/u;

/** The counted call sites of one source text: `{ stdinPipe: [{ line, name }], nodeStdoutPipe: [...] }`. */
export function scanSource(text) {
  const { clean, code } = mask(text);
  const { named, spaces } = bindings(clean);
  const sites = [];
  const find = (re, resolve) => { for (const m of code.matchAll(re)) sites.push({ index: m.index + m[0].length - 1, ...resolve(m) }); };
  for (const b of named) find(new RegExp(String.raw`(?<![\w$.])${b.local}\s*\(`, "gu"), () => ({ kind: b.imported, helper: b.helper, name: b.local }));
  for (const ns of spaces) find(new RegExp(String.raw`(?<![\w$.])${ns}\s*\.\s*(spawnSync|execFileSync|execSync)\s*\(`, "gu"), (m) => ({ kind: m[1], helper: false, name: `${ns}.${m[1]}` }));
  const result = { stdinPipe: [], nodeStdoutPipe: [] };
  for (const site of sites.sort((a, b) => a.index - b.index)) {
    const args = callArgs(code, clean, site.index) ?? [];
    const options = readOptions(site.kind, args);
    const line = clean.slice(0, site.index).split("\n").length;
    const mark = { line, name: site.name };
    if (!site.helper) {
      const stdinOpen = !options.readable || options.input || descriptor(options, 0) !== "closed";
      if (stdinOpen) result.stdinPipe.push(mark);
    }
    const isNode = NODE_COMMAND.test(args[0] ?? "");
    if (isNode && (!options.readable || (!options.outputThroughFiles && descriptor(options, 1) !== "closed"))) result.nodeStdoutPipe.push(mark);
  }
  return result;
}

function listFiles(root, rel, found) {
  let entries;
  try { entries = readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    const next = `${rel}/${entry.name}`;
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name.startsWith(".") || TEST_DIRECTORIES.has(entry.name) || entry.name === "fixtures") continue;
      listFiles(root, next, found);
    } else if (/\.(?:mjs|cjs|js)$/u.test(entry.name) && !isExcluded(next)) found.push(next);
  }
}

/** The counted line numbers per file and class over the production tree of `root`. Files with nothing counted are left out. */
export function scanRoot(root) {
  const files = [];
  for (const rel of SCAN_ROOTS) listFiles(root, rel, files);
  const result = { stdinPipe: {}, nodeStdoutPipe: {} };
  for (const file of files.sort()) {
    const found = scanSource(readFileSync(path.join(root, file), "utf8"));
    for (const cls of CLASSES) if (found[cls].length > 0) result[cls][file] = found[cls].map((site) => site.line);
  }
  return result;
}

/** `{ findings: [{ class, file, count, baseline, message }], lower: [{ class, file, recorded, current }] }`. */
export function evaluate(current, baseline) {
  const findings = []; const lower = [];
  for (const cls of CLASSES) {
    const counts = baseline?.[cls] ?? {};
    for (const file of new Set([...Object.keys(counts), ...Object.keys(current[cls] ?? {})])) {
      const lines = current[cls]?.[file] ?? [];
      const recorded = counts[file] ?? 0;
      if (lines.length > recorded) {
        findings.push({ class: cls, file, count: lines.length, baseline: recorded,
          message: `${file}:${lines.join(",")}: ${lines.length} ${LABEL[cls]} call(s), baseline ${recorded}${recorded === 0 && !(file in counts) ? " (file not in the baseline)" : ""}; ${SPELLING[cls]}` });
      } else if (lines.length < recorded) lower.push({ class: cls, file, recorded, current: lines.length });
    }
  }
  return { findings, lower };
}

/** The baseline with every recorded count lowered to the current one; never raised, no file added. `refused` names each growth or new file left out. */
export function lowerBaseline(current, baseline) {
  const next = { ...baseline }; const refused = [];
  for (const cls of CLASSES) {
    const counts = baseline?.[cls] ?? {};
    next[cls] = {};
    for (const [file, recorded] of Object.entries(counts)) {
      const now = current[cls]?.[file]?.length ?? 0;
      if (now > recorded) refused.push({ class: cls, file, recorded, current: now });
      if (Math.min(now, recorded) > 0) next[cls][file] = Math.min(now, recorded);
    }
    for (const [file, lines] of Object.entries(current[cls] ?? {})) if (!(file in counts) && lines.length > 0) refused.push({ class: cls, file, recorded: 0, current: lines.length });
  }
  return { baseline: next, refused };
}

const sortedCounts = (counts) => Object.fromEntries(Object.entries(counts).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
const render = (baseline) => `${JSON.stringify({ schema: "pipeline.sync-spawn-stdin-baseline.v1", stdinPipe: sortedCounts(baseline.stdinPipe), nodeStdoutPipe: sortedCounts(baseline.nodeStdoutPipe) }, null, 2)}\n`;

/** The command line; returns the exit code. */
export function main(argv, { cwd = process.cwd(), out = (line) => console.log(line) } = {}) {
  let rootArg = "."; let baselineArg = BASELINE_PATH; let write = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--write-baseline") write = true;
    else if (argv[i] === "--root" && argv[i + 1]) rootArg = argv[++i];
    else if (argv[i] === "--baseline" && argv[i + 1]) baselineArg = argv[++i];
    else { out(`usage: check-sync-spawn-stdin.mjs [--root <dir>] [--baseline <file>] [--write-baseline] (unknown: ${argv[i]})`); return 2; }
  }
  const root = path.resolve(cwd, rootArg);
  const file = path.resolve(root, baselineArg);
  const current = scanRoot(root);
  let baseline = null;
  if (existsSync(file)) {
    try {
      baseline = JSON.parse(readFileSync(file, "utf8"));
      for (const cls of CLASSES) if (baseline[cls] === null || typeof baseline[cls] !== "object" || !Object.values(baseline[cls]).every((n) => Number.isInteger(n) && n > 0)) throw new Error(`${cls} must map files to positive whole numbers`);
    } catch (error) { out(`${baselineArg}: unreadable baseline (${error.message})`); return 2; }
  }
  if (write) {
    if (baseline === null) {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, render({ stdinPipe: Object.fromEntries(Object.entries(current.stdinPipe).map(([f, l]) => [f, l.length])), nodeStdoutPipe: Object.fromEntries(Object.entries(current.nodeStdoutPipe).map(([f, l]) => [f, l.length])) }));
      out(`${baselineArg}: baseline recorded`);
      return 0;
    }
    const { baseline: lowered, refused } = lowerBaseline(current, baseline);
    const text = render(lowered);
    if (text !== readFileSync(file, "utf8")) { writeFileSync(file, text); out(`${baselineArg}: baseline lowered`); }
    for (const r of refused) out(`refused: ${r.file} (${r.class}) has ${r.current}, baseline ${r.recorded}; a baseline is never raised`);
    return refused.length > 0 ? 1 : 0;
  }
  if (baseline === null) { out(`${baselineArg}: no baseline; record one with --write-baseline`); return 2; }
  const { findings, lower } = evaluate(current, baseline);
  for (const finding of findings) out(`FAIL ${finding.message}`);
  for (const l of lower) out(`note: ${l.file} (${l.class}) fell from ${l.recorded} to ${l.current}; lower the baseline with --write-baseline`);
  if (findings.length === 0) out("check-sync-spawn-stdin: pass");
  return findings.length > 0 ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
