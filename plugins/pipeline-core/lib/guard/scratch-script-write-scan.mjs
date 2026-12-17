// SPDX-License-Identifier: SUL-1.0
// C71 G (ADR-0119 addendum 2026-11-29, AC-264): the draft-phase scratch script `node scratch/<name>.mjs` (AC-207) is read before it runs.
// The shell guard cannot see what a script does; it can read the script text. A script that holds a write API (file system write, remove,
// rename, copy, mkdir, stream, `open` with a write flag, a `child_process` call) aimed at a path outside `scratch/` -- or at a path this scan
// cannot resolve to `scratch/` -- is treated as a write to that path by the same dev-plan decision the Edit tool meets. The scan is static and
// bounded. C73 S1 rule (AC-264): a write the scan sees but cannot resolve is REFUSED, not admitted. A write API aimed at a path that is not a literal (built from base64,
// `String.fromCharCode`, a call or an argument), a call hidden behind a computed key on a script that can reach `fs`, and code built from a string (`eval`,
// `new Function`, a vm compile) are refused as unscannable; so is a script the reader cannot read. A script run by an interpreter other than node never reaches this
// scan at all: the lane refuses it as an opaque execution (devplan-shell-lane.mjs). REMAINING LIMITS, left to host sandboxing (the same stated limit as
// control-plane-script-scan.mjs, whose bounded read this file reuses): the scan reads only the entry file, so a write made in a module it imports (`import "./b.mjs"`) and a module
// named by an expression (`import("node:f" + "s")`) are not seen unless the entry file also holds a write call, a child_process call or one of the constructs above.
import { homedir } from "node:os";
import { isAbsolute, posix, relative, resolve, sep } from "node:path";
import { BOUNDED_PIPELINE_ADDITIONAL_ROOTS } from "./constants.mjs";
import { gateConfig, loadManifest } from "../manifest.mjs";
import { noActiveFeatureProductEditAdvisory } from "../guard-devplan-policy.mjs";
import { readState } from "../pipeline-state-core.mjs";
import { readScriptForScan } from "./control-plane-script-scan.mjs";

export const SCRATCH_SCRIPT_PRODUCT_WRITE_CODE = "GUARD-DEVPLAN-SCRATCH-SCRIPT-PRODUCT-WRITE";
export const SCRATCH_SCRIPT_WRITE_LANE = "scratch-script-product-write";
// C72 W1-G (B31): the same scan also reads the script for READ calls aimed at a literal path outside the project root.
export const SCRATCH_SCRIPT_READ_OUTSIDE_CODE = "GUARD-DEVPLAN-SCRATCH-SCRIPT-READ-OUTSIDE-ROOT";
export const SCRATCH_SCRIPT_READ_LANE = "scratch-script-read-outside-root";
// A product path (not under any exempt prefix) standing for "a path the scan cannot resolve" in the shared dev-plan decision.
export const UNRESOLVED_WRITE_PLACEHOLDER = "src/.pipeline-opaque-script-write";

// API name (without the Sync suffix) -> the argument positions that name a path the call WRITES. `copyFile`/`cp`/`symlink`/`link` write only their destination.
const WRITE_APIS = {
  writeFile: [0], appendFile: [0], truncate: [0], mkdir: [0], mkdtemp: [0], rm: [0], rmdir: [0], unlink: [0],
  rename: [0, 1], copyFile: [1], cp: [1], symlink: [1], link: [1], createWriteStream: [0], utimes: [0], chmod: [0], chown: [0], open: [0],
};
const NAMES = Object.keys(WRITE_APIS).join("|");
const CALL = new RegExp(`(?<![\\w$])(${NAMES})(?:Sync)?\\s*\\(`, "gu");
const BRACKET_CALL = new RegExp(`\\[\\s*['"\`](${NAMES})(?:Sync)?['"\`]\\s*\\]\\s*\\(`, "gu");
// B31: API name (without the Sync suffix) -> the argument position that names a path the call READS. Only the first argument; `open` counts only without a write flag.
const READ_NAMES = ["readFile", "readdir", "opendir", "createReadStream", "stat", "lstat", "readlink", "realpath", "access", "exists", "copyFile", "cp", "open"].join("|");
const READ_CALL = new RegExp(`(?<![\\w$])(${READ_NAMES})(?:Sync)?\\s*\\(`, "gu");
const READ_BRACKET_CALL = new RegExp(`\\[\\s*['"\`](${READ_NAMES})(?:Sync)?['"\`]\\s*\\]\\s*\\(`, "gu");
const IDENT = "[A-Za-z_$][\\w$]*";
const CHILD_PROCESS = /(?<![\w$])(?:node:)?child_process(?![\w$])|(?<![\w$])(?:execSync|execFileSync|spawnSync)\s*\(/u;
const MAX_CANDIDATES = 12;
const MAX_ARG_SPAN = 4000;

// ---- a tiny lexical helper: skip quoted spans, split a call's arguments ----------------------------------------------------------------------
function skipQuoted(text, index) {
  const quote = text[index];
  for (let at = index + 1; at < text.length; at += 1) {
    if (text[at] === "\\") at += 1;
    else if (text[at] === quote) return at;
    else if (text[at] === "\n") return -1;
  }
  return -1;
}
function skipTemplate(text, index) {
  for (let at = index + 1; at < text.length; at += 1) {
    if (text[at] === "\\") at += 1;
    else if (text[at] === "`") return at;
    else if (text[at] === "$" && text[at + 1] === "{") {
      let depth = 1;
      at += 2;
      for (; at < text.length && depth > 0; at += 1) {
        const ch = text[at];
        if (ch === '"' || ch === "'") { at = skipQuoted(text, at); if (at < 0) return -1; }
        else if (ch === "`") { at = skipTemplate(text, at); if (at < 0) return -1; }
        else if (ch === "{") depth += 1;
        else if (ch === "}") depth -= 1;
      }
      if (depth > 0) return -1;
      at -= 1;
    }
  }
  return -1;
}
/** Splits a whole template literal into its literal pieces and its `${...}` expressions, in order; null when it is not one closed template. */
function splitTemplate(text) {
  if (skipTemplate(text, 0) !== text.length - 1) return null;
  const pieces = [];
  let literal = "";
  for (let at = 1; at < text.length - 1; at += 1) {
    if (text[at] === "\\") { literal += text.slice(at, at + 2); at += 1; continue; }
    if (text[at] !== "$" || text[at + 1] !== "{") { literal += text[at]; continue; }
    let depth = 1;
    const start = at + 2;
    let end = start;
    for (; end < text.length - 1 && depth > 0; end += 1) {
      const ch = text[end];
      if (ch === '"' || ch === "'") { end = skipQuoted(text, end); if (end < 0) return null; }
      else if (ch === "`") { end = skipTemplate(text, end); if (end < 0) return null; }
      else if (ch === "{") depth += 1;
      else if (ch === "}") depth -= 1;
    }
    if (depth > 0) return null;
    pieces.push({ literal }, { expression: text.slice(start, end - 1).trim(), literal: "" });
    literal = "";
    at = end - 1;
  }
  pieces.push({ literal });
  return pieces;
}
/** Splits the arguments of the call whose "(" sits at `open`: { args, end } (the first three arguments, `end` the index of the closing ")" or the cut), or null. */
function splitCallArgs(text, open, limit = 3) {
  const args = [];
  let depth = 0;
  let start = open + 1;
  for (let at = start; at < text.length && at - open < MAX_ARG_SPAN; at += 1) {
    const ch = text[at];
    if (ch === '"' || ch === "'") { at = skipQuoted(text, at); if (at < 0) return null; }
    else if (ch === "`") { at = skipTemplate(text, at); if (at < 0) return null; }
    else if (ch === "(" || ch === "[" || ch === "{") depth += 1;
    else if (ch === ")" || ch === "]" || ch === "}") {
      if (depth === 0) {
        if (ch !== ")") return null;
        const last = text.slice(start, at).trim();
        if (last !== "" || args.length > 0) args.push(last);
        return { args, end: at };
      }
      depth -= 1;
    } else if (ch === "," && depth === 0) {
      args.push(text.slice(start, at).trim());
      start = at + 1;
      if (args.length >= limit) return { args, end: at };
    }
  }
  return null;
}
/** Splits an expression at its top-level `+` operators (outside quotes and brackets). */
function splitTopLevelPlus(expression) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let at = 0; at < expression.length; at += 1) {
    const ch = expression[at];
    if (ch === '"' || ch === "'") { at = skipQuoted(expression, at); if (at < 0) return [expression]; }
    else if (ch === "`") { at = skipTemplate(expression, at); if (at < 0) return [expression]; }
    else if ("([{".includes(ch)) depth += 1;
    else if (")]}".includes(ch)) depth -= 1;
    else if (ch === "+" && depth === 0 && expression[at + 1] !== "+" && expression[at - 1] !== "+") { parts.push(expression.slice(start, at).trim()); start = at + 1; }
  }
  parts.push(expression.slice(start).trim());
  return parts;
}

// ---- name bindings: `const NAME = <expression>` declared exactly once and never reassigned ---------------------------------------------------
function readExpressionAt(text, start) {
  let depth = 0;
  for (let at = start; at < text.length && at - start < 600; at += 1) {
    const ch = text[at];
    if (ch === '"' || ch === "'") { at = skipQuoted(text, at); if (at < 0) return null; }
    else if (ch === "`") { at = skipTemplate(text, at); if (at < 0) return null; }
    else if ("([{".includes(ch)) depth += 1;
    else if (")]}".includes(ch)) { if (depth === 0) return text.slice(start, at).trim(); depth -= 1; }
    else if ((ch === ";" || ch === "\n") && depth === 0) return text.slice(start, at).trim();
  }
  return text.slice(start, start + 600).trim();
}
function collectBindings(text) {
  const bindings = new Map();
  const declared = new Map();
  for (const match of text.matchAll(new RegExp(`(?<![\\w$.])(?:const|let|var)\\s+(${IDENT})\\s*=(?![=>])\\s*`, "gu"))) {
    declared.set(match[1], (declared.get(match[1]) ?? 0) + 1);
    const expression = readExpressionAt(text, match.index + match[0].length);
    if (expression !== null && expression !== "") bindings.set(match[1], expression);
  }
  for (const name of [...bindings.keys()]) {
    const assignments = [...text.matchAll(new RegExp(`(?<![\\w$.])${name.replace(/\$/gu, "\\$")}\\s*(?:\\+|-|\\*|/|\\|\\||&&|\\?\\?)?=(?![=>])`, "gu"))].length;
    if (declared.get(name) !== 1 || assignments !== 1) bindings.delete(name);
  }
  return bindings;
}
/** Local names that stand for a write API: `import { writeFileSync as put }`, `{ rm: remove }`, `const put = fs.writeFileSync`. */
function collectAliases(text, names = NAMES) {
  const aliases = new Map();
  for (const pattern of [
    new RegExp(`(?<![\\w$])(${names})(?:Sync)?\\s+as\\s+(${IDENT})`, "gu"),
    new RegExp(`(?<![\\w$])(${names})(?:Sync)?\\s*:\\s*(${IDENT})\\s*[,}]`, "gu"),
  ]) for (const match of text.matchAll(pattern)) aliases.set(match[2], match[1]);
  for (const match of text.matchAll(new RegExp(`(?:const|let|var)\\s+(${IDENT})\\s*=\\s*(?:[\\w$]+\\s*\\.\\s*)*(${names})(?:Sync)?\\s*(?:;|\\r?\\n|$)`, "gu"))) aliases.set(match[1], match[2]);
  return aliases;
}

// ---- resolving an argument expression to a path -----------------------------------------------------------------------------------------------
function unescapeLiteral(raw) {
  return raw.replace(/\\(["'`\\/])/gu, "$1");
}
/** @returns {string|null} the path the expression stands for (relative to the project root, or absolute), or null when it cannot be resolved statically. */
function resolveExpression(expression, context, depth = 0) {
  if (depth > 6 || typeof expression !== "string") return null;
  let text = expression.trim();
  if (text === "") return null;
  for (let unwrap = 0; unwrap < 3 && text.startsWith("(") && text.endsWith(")"); unwrap += 1) {
    const inner = splitCallArgs(`(${text.slice(1)}`, 0);
    if (inner === null || inner.end !== text.length - 1 || inner.args.length !== 1) break;
    text = inner.args[0];
  }
  const parts = splitTopLevelPlus(text);
  if (parts.length > 1) {
    const values = parts.map((part) => resolveExpression(part, context, depth + 1));
    return values.every((value) => value !== null) ? values.join("") : null;
  }
  const quoted = /^(["'])((?:\\.|(?!\1)[^\\\n])*)\1$/u.exec(text);
  if (quoted) return unescapeLiteral(quoted[2]);
  const template = /^`((?:\\.|[^`\\$]|\$(?!\{))*)`$/u.exec(text);
  if (template) return unescapeLiteral(template[1]);
  // C72 W3-G2 (C7): a template literal whose every `${...}` resolves to a known path (a name bound once to a literal, a join of literals, `${folder}/a.json` under scratch/) is that
  // path. One piece that cannot be resolved (a name taken from an argument, a call) keeps the whole expression unresolved, which the scan refuses fail-closed.
  if (text.startsWith("`") && text.endsWith("`")) {
    const pieces = splitTemplate(text);
    if (pieces === null) return null;
    const values = pieces.map((piece) => (piece.expression === undefined ? unescapeLiteral(piece.literal) : resolveExpression(piece.expression, context, depth + 1)));
    return values.every((value) => value !== null) ? values.join("") : null;
  }
  if (text === "process.cwd()") return ".";
  if (text === "__dirname" || text === "import.meta.dirname") return context.scriptDir;
  // B31: the home directory is a known literal for a READ. It is deliberately not resolved for a write, where it stays unresolved and is refused as before.
  if (context.readMode && /^(?:(?:os\s*\.\s*)?homedir\s*\(\s*\)|process\s*\.\s*env\s*\.\s*(?:HOME|USERPROFILE))$/u.test(text)) return homedir().replace(/\\/gu, "/");
  if (new RegExp(`^${IDENT}$`, "u").test(text)) {
    const bound = context.bindings.get(text);
    return bound === undefined ? null : resolveExpression(bound, context, depth + 1);
  }
  const call = /^(?:(?:path|posix|win32)\s*\.\s*)*(join|resolve|normalize)\s*\(/u.exec(text);
  if (call) {
    const open = call[0].length - 1;
    const split = splitCallArgs(text, open, 16);
    if (split === null || split.end !== text.length - 1) return null;
    const values = split.args.map((arg) => resolveExpression(arg, context, depth + 1));
    if (values.length === 0 || values.some((value) => value === null)) return null;
    const slashed = values.map((value) => value.replace(/\\/gu, "/"));
    // A later absolute segment restarts a `resolve`; a `join` keeps it as a plain segment. Both are folded to the last absolute one (fail-safe: it can only name a different path).
    const lastAbsolute = call[1] === "resolve" ? slashed.map((value) => value.startsWith("/") || /^[A-Za-z]:\//u.test(value)).lastIndexOf(true) : -1;
    return posix.join(...(lastAbsolute > 0 ? slashed.slice(lastAbsolute) : slashed));
  }
  return null;
}

/** @returns {{kind:"scratch"|"elsewhere"}|{kind:"product",rel:string}} where it lands: inside scratch/, outside the project root, or a product path. */
function classifyPath(value, root) {
  let slashed = value.replace(/\\/gu, "/");
  if (isAbsolute(value) || slashed.startsWith("/")) {
    const rel = relative(resolve(root), resolve(value));
    if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return { kind: "elsewhere" };
    slashed = rel.split(sep).join("/");
  }
  const normal = posix.normalize(slashed === "" ? "." : slashed);
  return normal === "scratch" || normal.startsWith("scratch/") ? { kind: "scratch" } : { kind: "product", rel: normal };
}

function opensForWriting(flagExpression, context) {
  if (flagExpression === undefined) return false;
  if (/=>|(?<![\w$])function(?![\w$])/u.test(flagExpression)) return false;
  if (/(?<![\w$])O_(?:WRONLY|RDWR|APPEND|CREAT|TRUNC|EXCL)(?![\w$])/u.test(flagExpression)) return true;
  if (/^\d+$/u.test(flagExpression.trim())) return Number(flagExpression.trim()) !== 0;
  const literal = resolveExpression(flagExpression, { ...context }, 0);
  // A flag the scan cannot read is treated as a write: fail-closed.
  return literal === null ? true : /[wa+]/u.test(literal);
}

const snippet = (text) => String(text).replace(/\s+/gu, " ").slice(0, 60);

const NON_FS_OPEN_RECEIVER = /(?:^|[^\w$])(?:indexedDB|window|self|globalThis|caches|document|xhr|XMLHttpRequest|db|database|req|request|socket|ws|WebSocket|port|dialog|modal|menu|drawer|panel)\s*\.\s*$/u;
function isNonFsOpenCall(text, match, api, fsReachable) {
  if (api !== "open") return false;
  const rawName = match[0].replace(/\s*\($/u, "");
  if (rawName !== "open") return false;
  const prefix = text.slice(Math.max(0, match.index - 64), match.index);
  if (NON_FS_OPEN_RECEIVER.test(prefix)) return true;
  return !fsReachable && /\.\s*$/u.test(prefix);
}

/**
 * Scans a script text. @returns {{candidates:string[], notes:string[]}} the product paths (relative to the root) and the unresolved-path placeholder the script
 * would write, with one short note per finding. Empty when the text holds no write API aimed outside scratch/.
 */
export function scanScratchScriptText(text, root, scriptRel = "scratch/x.mjs") {
  const candidates = [];
  const notes = [];
  const add = (candidate, note) => {
    if (!candidates.includes(candidate) && candidates.length < MAX_CANDIDATES) candidates.push(candidate);
    if (notes.length < 4 && !notes.includes(note)) notes.push(note);
  };
  const context = { bindings: collectBindings(text), scriptDir: posix.dirname(scriptRel) };
  const fsReachable = FS_REACHABLE.test(text);
  const aliases = collectAliases(text);
  const sites = [];
  for (const match of text.matchAll(CALL)) {
    if (isNonFsOpenCall(text, match, match[1], fsReachable)) continue;
    sites.push({ api: match[1], open: match.index + match[0].length - 1 });
  }
  for (const match of text.matchAll(BRACKET_CALL)) sites.push({ api: match[1], open: match.index + match[0].length - 1 });
  if (aliases.size > 0) {
    const names = [...aliases.keys()].map((name) => name.replace(/\$/gu, "\\$")).join("|");
    for (const match of text.matchAll(new RegExp(`(?<![\\w$.])(${names})\\s*\\(`, "gu"))) sites.push({ api: aliases.get(match[1]), open: match.index + match[0].length - 1 });
  }
  for (const { api, open } of sites) {
    const split = splitCallArgs(text, open);
    const args = split?.args ?? null;
    if (api === "open" && args !== null && !opensForWriting(args[1], context)) continue;
    for (const position of WRITE_APIS[api]) {
      const expression = args?.[position];
      const value = expression === undefined ? null : resolveExpression(expression, context);
      if (value === null) { add(UNRESOLVED_WRITE_PLACEHOLDER, `${api}(${snippet(expression ?? text.slice(open, open + 40))}) names a path the scan cannot resolve to scratch/ (unscannable)`); continue; }
      const landed = classifyPath(value, root);
      if (landed.kind === "product") add(landed.rel, `${api} writes "${landed.rel}", outside scratch/`);
    }
  }
  if (CHILD_PROCESS.test(text)) add(UNRESOLVED_WRITE_PLACEHOLDER, "it runs a child_process command, whose effect the scan cannot see");
  const hidden = unscannableCallSurface(text);
  if (hidden !== null) add(UNRESOLVED_WRITE_PLACEHOLDER, `${hidden}, so the scan cannot read what it writes (unscannable)`);
  return { candidates, notes };
}

// C73 S1 (Claude greenfield 2026-11-30, P1 G-1; AC-264): the rule for what the scan cannot see. A write API aimed at a path that is not a literal (assembled from base64,
// `String.fromCharCode`, a call, an argument) is already an unresolved write above. The same holds for a script that HIDES the call itself: code built from a string
// (`eval`, `new Function`, `vm` compile/run) or a member called through a computed key on a script that can reach `fs` (`fs["write" + "FileSync"](...)`). Such a script is
// refused as unscannable, whatever it writes; a literal key (`fs["writeFileSync"](...)`) is read as the call it names. A computed-key call in a script that cannot reach `fs`
// (a dispatch table) is not touched. The scan stays static and bounded: it does not run the script.
const DYNAMIC_CODE = /(?<![\w$.])eval\s*\(|(?<![\w$])new\s+Function\s*\(|(?<![\w$.])Function\s*\(|(?<![\w$])(?:runInThisContext|runInNewContext|runInContext|compileFunction)\s*\(/u;
const FS_REACHABLE = /['"`](?:node:)?fs(?:\/promises)?['"`]|(?<![\w$])(?:import|require)\s*\(\s*(?!['"`])|(?<![\w$])process\s*\.\s*(?:binding|getBuiltinModule)\s*\(/u;
// C115 F-05: lexical scan for computed-key calls skips comments, string/template static text, and regex literals
// (tracking expression-prefix vs value position so division `a / b` never masks a following `fs[k]()`), while still
// recursing into template `${...}` expressions and failing closed on unterminated strings, block comments, or brackets.
const EXPR_PREFIX_KEYWORDS = new Set([
  "return", "throw", "case", "in", "instanceof", "typeof", "void", "delete",
  "yield", "await", "of", "new", "do", "else", "export", "default", "const", "let", "var", "function", "class",
]);
function skipRegexLiteral(text, index) {
  let inClass = false;
  for (let at = index + 1; at < text.length; at += 1) {
    const ch = text[at];
    if (ch === "\n" || ch === "\r" || ch === "\u2028" || ch === "\u2029") return -1;
    if (ch === "\\") {
      if (at + 1 >= text.length || text[at + 1] === "\n" || text[at + 1] === "\r") return -1;
      at += 1;
    } else if (ch === "[" && !inClass) inClass = true;
    else if (ch === "]" && inClass) inClass = false;
    else if (ch === "/" && !inClass) {
      let end = at;
      while (end + 1 < text.length && /[a-z]/iu.test(text[end + 1])) end += 1;
      return end;
    }
  }
  return -1;
}
function findMatchingBracket(text, open) {
  let depth = 0;
  let prev = "expr-prefix";
  for (let at = open; at < text.length && at - open < MAX_ARG_SPAN; at += 1) {
    const ch = text[at];
    if (/\s/u.test(ch)) continue;
    if (ch === "/" && text[at + 1] === "/") { const nl = text.indexOf("\n", at + 2); at = nl < 0 ? text.length : nl; continue; }
    if (ch === "/" && text[at + 1] === "*") { const close = text.indexOf("*/", at + 2); if (close < 0) return -1; at = close + 1; continue; }
    if (ch === '"' || ch === "'") { at = skipQuoted(text, at); if (at < 0) return -1; prev = "value"; continue; }
    if (ch === "`") { at = skipTemplate(text, at); if (at < 0) return -1; prev = "value"; continue; }
    if (ch === "/" && prev === "expr-prefix") {
      const close = skipRegexLiteral(text, at);
      if (close >= 0) { at = close; prev = "value"; continue; }
      prev = "expr-prefix"; continue;
    }
    if (ch === "[") { depth += 1; prev = "expr-prefix"; continue; }
    if (ch === "]") { depth -= 1; if (depth === 0) return at; prev = "value"; continue; }
    if (ch === ")") { prev = "value"; continue; }
    if (ch === ".") { prev = "dot"; continue; }
    if ((ch === "+" && text[at + 1] === "+") || (ch === "-" && text[at + 1] === "-")) { at += 1; prev = "value"; continue; }
    if (/[A-Za-z_$]/u.test(ch)) {
      let cur = at + 1;
      while (cur < text.length && /[\w$]/u.test(text[cur])) cur += 1;
      const word = text.slice(at, cur);
      prev = prev !== "dot" && EXPR_PREFIX_KEYWORDS.has(word) ? "expr-prefix" : "value";
      at = cur - 1; continue;
    }
    if (/\d/u.test(ch)) {
      let cur = at + 1;
      while (cur < text.length && /[\w.]/u.test(text[cur])) cur += 1;
      prev = "value"; at = cur - 1; continue;
    }
    prev = "expr-prefix";
  }
  return -1;
}
function scanComputedKeyCode(text, start, end, stopAtBrace = false) {
  let prev = "expr-prefix";
  let braceDepth = 0;
  for (let at = start; at < end; at += 1) {
    const ch = text[at];
    if (/\s/u.test(ch)) continue;
    if (ch === "/" && text[at + 1] === "/") {
      const nl = text.indexOf("\n", at + 2);
      at = nl < 0 || nl >= end ? end : nl;
      continue;
    }
    if (ch === "/" && text[at + 1] === "*") {
      const close = text.indexOf("*/", at + 2);
      if (close < 0 || close + 1 >= end) return { hit: true, end };
      at = close + 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const close = skipQuoted(text, at);
      if (close < 0 || close >= end) return { hit: true, end };
      at = close; prev = "value"; continue;
    }
    if (ch === "`") {
      let cur = at + 1;
      let closed = false;
      while (cur < end) {
        if (text[cur] === "\\") { cur += 2; continue; }
        if (text[cur] === "`") { closed = true; break; }
        if (text[cur] === "$" && text[cur + 1] === "{") {
          const inner = scanComputedKeyCode(text, cur + 2, end, true);
          if (inner.hit || inner.end < 0) return { hit: true, end };
          cur = inner.end + 1; continue;
        }
        cur += 1;
      }
      if (!closed) return { hit: true, end };
      at = cur; prev = "value"; continue;
    }
    if (ch === "/" && prev === "expr-prefix") {
      const close = skipRegexLiteral(text, at);
      if (close >= 0 && close < end) { at = close; prev = "value"; continue; }
      prev = "expr-prefix"; continue;
    }
    if (ch === "{") { braceDepth += 1; prev = "expr-prefix"; continue; }
    if (ch === "}") {
      if (stopAtBrace && braceDepth === 0) return { hit: false, end: at };
      if (braceDepth > 0) braceDepth -= 1;
      prev = "value"; continue;
    }
    if (ch === "[") {
      if (prev === "value" || prev === "chain") {
        const close = findMatchingBracket(text, at);
        if (close < 0) return { hit: true, end };
        const key = text.slice(at + 1, close).trim();
        const literal = /^(?:(["'`])[^"'`\\$]*\1|\d+)$/u.test(key);
        if (!literal && /^\s*(?:\?\.\s*)?\(/u.test(text.slice(close + 1, close + 40))) return { hit: true, end };
      }
      prev = "expr-prefix"; continue;
    }
    if (ch === "]" || ch === ")") { prev = "value"; continue; }
    if (ch === "?" && text[at + 1] === "." && !/\d/u.test(text[at + 2] ?? "")) {
      at += 1; prev = "chain"; continue;
    }
    if (ch === ".") { prev = "dot"; continue; }
    if ((ch === "+" && text[at + 1] === "+") || (ch === "-" && text[at + 1] === "-")) {
      at += 1; prev = "value"; continue;
    }
    if (/[A-Za-z_$]/u.test(ch)) {
      let cur = at + 1;
      while (cur < end && /[\w$]/u.test(text[cur])) cur += 1;
      const word = text.slice(at, cur);
      prev = prev !== "dot" && prev !== "chain" && EXPR_PREFIX_KEYWORDS.has(word) ? "expr-prefix" : "value";
      at = cur - 1; continue;
    }
    if (/\d/u.test(ch)) {
      let cur = at + 1;
      while (cur < end && /[\w.]/u.test(text[cur])) cur += 1;
      prev = "value"; at = cur - 1; continue;
    }
    prev = "expr-prefix";
  }
  return { hit: false, end: stopAtBrace ? -1 : end };
}
function computedKeyCall(text) {
  return scanComputedKeyCode(text, 0, text.length, false).hit;
}
function unscannableCallSurface(text) {
  if (DYNAMIC_CODE.test(text)) return "it builds code from a string (eval, Function or a vm compile)";
  if (FS_REACHABLE.test(text) && computedKeyCall(text)) return "it calls a member through a computed key";
  return null;
}

/** @returns {string|null} the path as the script names it when it lies outside the project root (and outside the Pipeline plugin's own files), else null. */
function outsideRootReadPath(value, root) {
  const slashed = value.replace(/\\/gu, "/");
  if (isAbsolute(value) || slashed.startsWith("/") || /^[A-Za-z]:\//u.test(slashed)) {
    const absolute = resolve(value);
    const within = (base) => { const rel = relative(resolve(base), absolute); return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)); };
    return within(root) || BOUNDED_PIPELINE_ADDITIONAL_ROOTS.some(within) ? null : posix.normalize(slashed);
  }
  const normal = posix.normalize(slashed === "" ? "." : slashed);
  return normal === ".." || normal.startsWith("../") ? normal : null;
}

/**
 * C72 W1-G (B31): the read side of the same bounded static scan. A shell read outside the project root is refused (GUARD-READ-SCOPE-OUTSIDE-ROOT), so the admitted
 * `node scratch/<name>.mjs` must not be the way around it. Only a path the scan can resolve statically counts (a literal, a once-bound name, `join`/`resolve` of those,
 * the script's own directory, the home directory); a path taken from an argument or computed at run time is not covered, the same stated limit as the write scan.
 * @returns {{reads:{api:string,path:string}[], notes:string[]}} one entry per distinct call and path (bounded), with one short note per finding.
 */
export function scanScratchScriptReads(text, root, scriptRel = "scratch/x.mjs") {
  const reads = [];
  const notes = [];
  const context = { bindings: collectBindings(text), scriptDir: posix.dirname(scriptRel), readMode: true };
  const fsReachable = FS_REACHABLE.test(text);
  const sites = [];
  for (const match of text.matchAll(READ_CALL)) {
    if (isNonFsOpenCall(text, match, match[1], fsReachable)) continue;
    sites.push({ api: match[1], open: match.index + match[0].length - 1 });
  }
  for (const match of text.matchAll(READ_BRACKET_CALL)) sites.push({ api: match[1], open: match.index + match[0].length - 1 });
  const aliases = collectAliases(text, READ_NAMES);
  if (aliases.size > 0) {
    const names = [...aliases.keys()].map((name) => name.replace(/\$/gu, "\\$")).join("|");
    for (const match of text.matchAll(new RegExp(`(?<![\\w$.])(${names})\\s*\\(`, "gu"))) sites.push({ api: aliases.get(match[1]), open: match.index + match[0].length - 1 });
  }
  for (const { api, open } of sites) {
    const args = splitCallArgs(text, open)?.args;
    if (!args || args[0] === undefined || (api === "open" && opensForWriting(args[1], context))) continue;
    const value = resolveExpression(args[0], context);
    const path = value === null ? null : outsideRootReadPath(value, root);
    if (path === null || reads.some((read) => read.api === api && read.path === path) || reads.length >= MAX_CANDIDATES) continue;
    reads.push({ api, path });
    if (notes.length < 4) notes.push(`${api}(${JSON.stringify(path)}) reads "${path}", outside the project root`);
  }
  return { reads, notes };
}

// C116 P0-1 (Claude Red-Team G4b/G4c): transitively follow relative local imports/requires (depth <= 3, max 16 files, cycle-safe).
const MAX_IMPORT_DEPTH = 3;
const MAX_IMPORT_FILES = 16;
const STATIC_REL_IMPORT = /(?:\b(?:import|export)\s+(?:[^"'`\n;]*?\s+from\s+)?|\bimport\s*\(\s*|\brequire\s*\(\s*)["'](\.{1,2}\/[^"'\n]+)["']/gu;
const DYNAMIC_IMPORT_OR_REQUIRE = /(?<![\w$.])(?:import|require)\s*\(\s*(?!["'][^"'\n]+["']\s*\))/gu;

function extractLocalImports(text) {
  const specifiers = new Set();
  for (const match of text.matchAll(STATIC_REL_IMPORT)) specifiers.add(match[1]);
  const hasDynamic = DYNAMIC_IMPORT_OR_REQUIRE.test(text);
  DYNAMIC_IMPORT_OR_REQUIRE.lastIndex = 0;
  return { specifiers: [...specifiers], hasDynamic };
}

function resolveLocalImportRel(fromRel, specifier) {
  const dir = posix.dirname(String(fromRel).replace(/\\/gu, "/"));
  const joined = posix.normalize(posix.join(dir, specifier.replace(/\\/gu, "/")));
  if (joined === ".." || joined.startsWith("../") || joined.startsWith("/")) return null;
  return joined;
}

function collectTransitiveScripts(entryRel, root) {
  const entry = readScriptForScan(entryRel, root);
  if (entry.status === "exempt" || entry.status === "missing") return { status: entry.status, files: [], opaqueNotes: [] };
  if (entry.status === "unreadable") return { status: "unreadable", reason: entry.reason, files: [], opaqueNotes: [] };
  const files = [{ rel: entryRel, text: entry.text }];
  const opaqueNotes = [];
  const visited = new Set([posix.normalize(String(entryRel).replace(/\\/gu, "/"))]);
  const queue = [{ rel: entryRel, text: entry.text, depth: 0 }];
  while (queue.length > 0) {
    const cur = queue.shift();
    const { specifiers, hasDynamic } = extractLocalImports(cur.text);
    if (hasDynamic) opaqueNotes.push(`"${cur.rel}" uses a dynamic import/require expression that cannot be statically scanned (fail-closed)`);
    for (const spec of specifiers) {
      const targetRel = resolveLocalImportRel(cur.rel, spec);
      if (targetRel === null) { opaqueNotes.push(`"${cur.rel}" imports "${spec}" outside the project root (fail-closed)`); continue; }
      if (visited.has(targetRel)) continue;
      if (cur.depth + 1 > MAX_IMPORT_DEPTH || files.length >= MAX_IMPORT_FILES) { opaqueNotes.push(`"${cur.rel}" exceeds the transitive local-import scan bound at "${spec}" (fail-closed)`); continue; }
      visited.add(targetRel);
      const imp = readScriptForScan(targetRel, root);
      if (imp.status !== "ok") { opaqueNotes.push(`"${cur.rel}" imports "${spec}" which could not be safely read (${imp.reason ?? imp.status}; fail-closed)`); continue; }
      files.push({ rel: targetRel, text: imp.text });
      queue.push({ rel: targetRel, text: imp.text, depth: cur.depth + 1 });
    }
  }
  return { status: "ok", files, opaqueNotes };
}

/** Reads the script through the bounded shared reader and scans it for reads outside the root. @returns {null|{script:string,reads:object[],notes:string[]}} null when there is none (an unreadable script is the write scan's case). */
export function scratchScriptReadOutsideRoot(scriptRel, root) {
  const bundle = collectTransitiveScripts(scriptRel, root);
  if (bundle.status !== "ok") return null;
  const reads = []; const notes = [];
  for (const file of bundle.files) {
    const found = scanScratchScriptReads(file.text, root, file.rel);
    for (const read of found.reads) if (reads.length < MAX_CANDIDATES && !reads.some((r) => r.api === read.api && r.path === read.path)) reads.push(read);
    for (const note of found.notes) if (notes.length < 4) notes.push(file.rel === scriptRel ? note : `via ${file.rel}: ${note}`);
  }
  return reads.length === 0 ? null : { script: scriptRel, reads, notes };
}

/**
 * The lane's use of the read scan: a block verdict carried as a READ refusal (`helpHint`, so no signature route is planned or offered), whatever the dev-plan gate says,
 * or null. It never admits anything the lane refuses today.
 */
export function scratchScriptReadRefusal(scriptRel, root) {
  const found = scratchScriptReadOutsideRoot(scriptRel, root);
  if (found === null) return null;
  const text = `${SCRATCH_SCRIPT_READ_OUTSIDE_CODE}: The admitted scratch script "${found.script}" ${found.notes.join("; ")}. `
    + "A script run as `node scratch/<name>.mjs` reads inside the project root only, the boundary a shell read has (GUARD-READ-SCOPE-OUTSIDE-ROOT). "
    + "Read one exact file outside it with the native Read tool, or have a copy placed under docs/ or scratch/ and read that; a read needs no human override and none is offered.";
  return { verdict: "block", reason: text, helpHint: text, feature: null, candidate: found.reads[0].path, lane: SCRATCH_SCRIPT_READ_LANE };
}

/** Reads the script through the bounded shared reader and scans it. @returns {null|{script:string,candidates:string[],notes:string[]}} null when nothing is to refuse. */
export function scratchScriptProductWrite(scriptRel, root) {
  const bundle = collectTransitiveScripts(scriptRel, root);
  // `exempt` cannot occur for scratch/; a missing script runs nothing (node itself fails on it).
  if (bundle.status === "exempt" || bundle.status === "missing") return null;
  if (bundle.status === "unreadable") {
    return { script: scriptRel, candidates: [UNRESOLVED_WRITE_PLACEHOLDER], notes: [`the guard could not read it (${bundle.reason}) and so refuses it (fail-closed)`] };
  }
  const candidates = []; const notes = [];
  for (const file of bundle.files) {
    const found = scanScratchScriptText(file.text, root, file.rel);
    for (const candidate of found.candidates) if (candidates.length < MAX_CANDIDATES && !candidates.includes(candidate)) candidates.push(candidate);
    for (const note of found.notes) if (notes.length < 4) notes.push(file.rel === scriptRel ? note : `via ${file.rel}: ${note}`);
  }
  if (bundle.opaqueNotes.length > 0) {
    if (!candidates.includes(UNRESOLVED_WRITE_PLACEHOLDER) && candidates.length < MAX_CANDIDATES) candidates.push(UNRESOLVED_WRITE_PLACEHOLDER);
    for (const note of bundle.opaqueNotes) if (notes.length < 4) notes.push(note);
  }
  return candidates.length === 0 ? null : { script: scriptRel, candidates, notes };
}

function devPlanGateOf(root) {
  const loaded = loadManifest(root);
  if (loaded.status === "absent" || loaded.manifest === undefined) return null;
  const gate = gateConfig(loaded.manifest, "dev-plan");
  if (!gate || gate.mode === "off") return null;
  const state = readState(root);
  const id = state.status === "ok" ? state.state?.activeFeature?.id : undefined;
  return { gate, stateOk: state.status === "ok", feature: typeof id === "string" && id !== "" ? id : null };
}

// C111-W2-2 (Claude P1-3 / Codex G4): Pipeline trust, governance, ADR, state and evidence paths are never writable from an orchestrator scratch script in any lifecycle state.
const SCRATCH_SCRIPT_PROTECTED_TRUST_PATH = /^(?:\.git|\.claude|\.agent-pipeline|project|evidence|audit-bundles|docs\/adr)(?:\/|$)|^docs\/state\.md$|^specs\/[^/]+\/(?:evidence(?:\/|$)|(?:lifecycle\.json|acceptance\.md|result\.md)$)/iu;
export function isScratchScriptProtectedTrustPath(rel) {
  return typeof rel === "string" && SCRATCH_SCRIPT_PROTECTED_TRUST_PATH.test(rel.replace(/\\/gu, "/").replace(/^\.\//u, ""));
}

/**
 * The shell lane's use of the scan. With the dev-plan gate off or no manifest the lane admits as before. With no active feature (or in warn mode) the
 * candidates go through the SAME decision the Edit tool meets (`devPlanGateVerdict`, run by the lane's own loop), so the refusal is
 * GUARD-DEVPLAN-NO-ACTIVE-FEATURE and a path the gate exempts (docs/, specs/, ...) stays admitted. Inside an active feature in blocking mode a candidate that is
 * not such an exempt path is refused here with its own code, naming the Goldfish dispatch route.
 * @returns {{block:null|object, targets:object[]}}
 */
export function scratchScriptWriteOutcome(scriptRel, root) {
  const none = { block: null, targets: [] };
  const found = scratchScriptProductWrite(scriptRel, root);
  if (found === null) return none;
  const gateState = devPlanGateOf(root);
  if (gateState === null) return none;
  const note = `The admitted scratch script "${found.script}" ${found.notes.join("; ")}.`;
  const trustTargets = found.candidates.filter((candidate) => isScratchScriptProtectedTrustPath(candidate));
  if (trustTargets.length > 0 && gateState.stateOk && gateState.gate.mode !== "warn") {
    return {
      block: {
        verdict: "block",
        reason: [
          `${SCRATCH_SCRIPT_PRODUCT_WRITE_CODE}: ${note}`,
          `\`node scratch/<name>.mjs\` may not write Pipeline governance, ADR, state, or evidence path "${trustTargets[0]}".`,
          "Route: use the sanctioned Pipeline CLI writer (create-adr.mjs, pipeline-state.mjs, capture-evidence.mjs, or finish-feature.mjs) or write only literal paths under scratch/.",
        ].join("\n"),
        feature: gateState.feature,
        candidate: trustTargets[0],
        lane: SCRATCH_SCRIPT_WRITE_LANE,
      },
      targets: [],
    };
  }
  if (gateState.feature !== null && gateState.gate.mode !== "warn") {
    const product = found.candidates.filter((candidate) => noActiveFeatureProductEditAdvisory(candidate, candidate.toLowerCase(), gateState.gate) !== null);
    if (product.length === 0) return none;
    const copyHint = found.notes.some((entry) => /^(?:copyFile|cp) writes "/u.test(entry))
      ? " (Inside an authorized Goldfish dispatch, copy generated binary/static assets directly with `cp scratch/<src> <dst>` rather than a `node scratch/<name>.mjs` copy script.)"
      : "";
    return {
      block: {
        verdict: "block",
        reason: [
          `${SCRATCH_SCRIPT_PRODUCT_WRITE_CODE}: ${note}`,
          `Feature "${gateState.feature}" is active, and \`node scratch/<name>.mjs\` is admitted for scratch/ output only (ADR-0119 addendum 2026-11-29). Product code is written by a dispatched Goldfish, not by a script the orchestrator runs.`,
          `Route: build the briefing with \`node <plugin-root>/scripts/prepare-dispatch.mjs goldfish --root <repo> --package <package.json>\` and dispatch it, or make the script write only literal paths under scratch/ (a target or call the scan cannot read, such as a path built from base64 or a computed key, is refused as unscannable).${copyHint}`,
        ].join("\n"),
        feature: gateState.feature,
        candidate: product[0],
        lane: SCRATCH_SCRIPT_WRITE_LANE,
      },
      targets: [],
    };
  }
  return { block: null, targets: found.candidates.map((candidate) => ({ candidate, lane: SCRATCH_SCRIPT_WRITE_LANE, note })) };
}
