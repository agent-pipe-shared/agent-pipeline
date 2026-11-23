// SPDX-License-Identifier: SUL-1.0

/**
 * Closed command grammar for the lifecycle guard.
 *
 * This is deliberately not a shell parser. It recognizes the small direct
 * command subset used by Pipeline and one bounded read-only diagnostic
 * pipeline. Unsupported syntax returns no authoritative argv.
 */
import { existsSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { decodeBashAnsiCEscape } from "./git-cmd.mjs";
import { isAllowedPassiveReadTarget } from "./passive-read-policy.mjs";

const CONTROL = new Set([";", "&&", "||", "&", "(", ")"]);
const SEARCH_BOOLEAN = new Set([
  "-n", "--line-number", "-S", "--smart-case", "-i", "--ignore-case",
  "-s", "--case-sensitive", "-F", "--fixed-strings", "-w", "--word-regexp",
  "-x", "--line-regexp", "-l", "--files-with-matches",
  "--files-without-match", "--no-messages", "--no-heading",
  // TR-B-F (T74): match-output spellings. They change only what is printed from operands the checks below already admitted.
  // -h is NOT among them: in ripgrep it is the short help flag; the filename spellings are -I/--no-filename and -H/--with-filename.
  "-o", "--only-matching", "-c", "--count", "-I", "--no-filename", "-H", "--with-filename",
]);
const SEARCH_VALUE = new Set([
  "-A", "--after-context", "-B", "--before-context", "-C", "--context",
  "-t", "--type", "-T", "--type-not", "-e", "--regexp",
  "-m", "--max-count", "--max-depth", "-g", "--glob", "-f", "--file",
  "--max-columns", "--sort", "--sortr",
]);
// Recursive rg must use its default hidden/ignore policy. Only a basename
// extension filter is admitted below; path globs and hidden-name selectors
// stay closed so this operand cannot widen the traversal roots.
const FILE_BOOLEAN = new Set(["--no-messages"]);
const FILE_VALUE = new Set(["-t", "--type", "-T", "--type-not", "--max-depth", "-g", "--glob", "--sort", "--sortr"]);
const RG_SORT_KEYS = new Set(["none", "path", "modified", "accessed", "created"]);
const NUMERIC_VALUE = new Set([
  "-A", "--after-context", "-B", "--before-context", "-C", "--context",
  "-m", "--max-count", "--max-depth", "--max-columns",
]);
// Repeated filename filters remain bounded individually. They cannot select hidden
// names, recurse through a path pattern, or change rg's default ignore policy.
const REPEATABLE_SEARCH_VALUE = new Set(["-t", "--type", "-T", "--type-not", "-g", "--glob"]);

/**
 * C22B (AC-108, PO decision 2026-11-09): a combined short-flag cluster (`-ln`, `-in`) is read as its single flags, and only when EVERY letter is a boolean
 * flag the caller's own set admits on its own. A cluster holding a value-taking letter (`-nA`, `-ne`), a letter the command does not admit (`-r`, `-z`) or
 * a letter that is not a letter stays untouched, so the caller's one-token rules refuse it exactly as before. The members then go through the caller's
 * per-flag rules one by one, so a repeated flag is judged as if it were spelled out twice. Tokens after `--` are operands and never expanded. Pure; it
 * admits nothing by itself and widens no flag, path or command beyond what the spelled-out form already reaches.
 * @param {string[]} args
 * @param {Set<string>} booleans the single-flag spellings (`-n`) the caller admits as boolean flags
 * @returns {string[]}
 */
export function expandBooleanShortClusters(args, booleans) {
  const expanded = [];
  let afterDashDash = false;
  for (const arg of args) {
    if (afterDashDash || arg === "--") {
      afterDashDash = true;
      expanded.push(arg);
      continue;
    }
    const members = /^-[A-Za-z]{2,}$/u.test(arg) ? [...arg.slice(1)].map((letter) => `-${letter}`) : null;
    if (members !== null && !booleans.has(arg) && members.every((member) => booleans.has(member))) expanded.push(...members);
    else expanded.push(arg);
  }
  return expanded;
}

// Exported for lib/guard/shell-grammar.mjs: `grep --include=`/`--exclude=` take the same bounded filename shape as rg's `-g` (C22B, AC-108).
export function isBoundedFilenameFilter(value) {
  // Test-module suffixes are filename data too: the observed `*.test.mjs`
  // read has the same traversal boundary as `*.mjs`. Keep the extension
  // bound and optional literal test marker, rather than admitting arbitrary
  // dotted/glob/path expressions (including the existing *.tar.gz negative).
  if (typeof value !== "string") return false;
  if (/^\*\.(?:test\.)?[A-Za-z0-9][A-Za-z0-9_-]{0,15}$/u.test(value)) return true;
  // PO tile answer 2026-11-01: a POSITIVE recursive basename filter (`**/*.md`) and a multi-dot extension (`*.tar.gz`, `**/*.d.ts`) are admitted too.
  // `**/` before a bare basename pattern names the same files as the pattern alone (a basename glob already matches at any depth), and up to three
  // literal dot-separated segments stay bounded filename data. Still refused: any other path segment (`scratch/*.md`), a brace group, `[]`, `?`,
  // a leading dot or a wildcard inside an extension.
  if (/^(?:\*\*\/)?\*\.(?:[A-Za-z0-9][A-Za-z0-9_-]{0,15}\.){0,2}[A-Za-z0-9][A-Za-z0-9_-]{0,15}$/u.test(value)) return true;
  // D232 (PO instruction, 2026-11-01): a NEGATED filter only excludes. It can never add a file the unfiltered search would not
  // visit, never lifts an ignore rule (only a positive glob overrides one) and never reaches a hidden name, so it narrows the
  // traversal and is read-only. Admitted exclusions: a bounded extension (`!*.patch`, `!*.min.js`, `!**/*.log`) and a plain
  // directory or file name (`!node_modules`, `!scratch/`). The positive forms above stay exactly as they were.
  if (!value.startsWith("!")) return false;
  const excluded = value.slice(1);
  return /^(?:\*\*\/)?\*\.(?:[A-Za-z0-9][A-Za-z0-9_-]{0,15}\.){0,2}[A-Za-z0-9][A-Za-z0-9_-]{0,15}$/u.test(excluded)
    || /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}\/?$/u.test(excluded);
}

function denied(code = "GUARD-PARSE-UNSUPPORTED") {
  return Object.freeze({
    schema: "pipeline.guard-command.v1",
    dialect: null,
    segments: Object.freeze([]),
    operators: Object.freeze([]),
    redirects: Object.freeze([]),
    parseStatus: "denied",
    denialCode: code,
  });
}

function accepted(dialect, segments, operators = [], redirects = []) {
  return Object.freeze({
    schema: "pipeline.guard-command.v1",
    dialect,
    segments: Object.freeze(segments.map((segment) => Object.freeze({
      executable: segment.executable,
      argv: Object.freeze([...segment.argv]),
    }))),
    operators: Object.freeze(operators.map((operator) => Object.freeze({ ...operator }))),
    redirects: Object.freeze(redirects.map((redirect) => Object.freeze({ ...redirect }))),
    parseStatus: "accepted",
    denialCode: null,
  });
}

function dialectFor(command, platform) {
  if (/^\s*Get-Content(?:\s|$)/iu.test(command)) return "powershell-fixed-read";
  if (platform === "win32"
    || /^\s*(?:[A-Za-z]:\\|\\\\)/u.test(command)
    || /^\s*[^\s"']+\.exe(?:\s|$)/iu.test(command)) return "windows-direct";
  return "posix-simple";
}

function finishToken(tokens, state, root) {
  if (!state.started) return true;
  if (state.expansion) {
    if (state.value === "$PWD" || state.value === "${PWD}") state.value = root;
    else return false;
  }
  if (state.value.includes("\0")) return false;
  tokens.push(state.value);
  if (state.usedAnsiC) state.ansiCTokenIndexes.push(tokens.length - 1);
  state.value = "";
  state.started = false;
  state.expansion = false;
  state.usedAnsiC = false;
  return true;
}

function tokenize(command, root, dialect) {
  const tokens = [];
  const operators = [];
  const redirects = [];
  const windows = dialect === "windows-direct";
  const state = { value: "", started: false, expansion: false, usedAnsiC: false, ansiCTokenIndexes: [] };
  let quote = null;
  let ansiC = false;
  let segment = 0;

  for (let index = 0; index < command.length; index += 1) {
    const char = command[index];
    if (ansiC) {
      if (char === "'") {
        ansiC = false;
      } else if (char === "\\") {
        const decoded = decodeBashAnsiCEscape(command, index);
        if (decoded.value.includes("\0")) return null;
        state.value += decoded.value;
        index = decoded.end;
      } else {
        state.value += char;
      }
      state.started = true;
      continue;
    }
    if (quote !== null) {
      if (char === quote) {
        quote = null;
      } else if (!windows && quote === "\"" && char === "\\") {
        index += 1;
        if (index >= command.length) return null;
        state.value += command[index];
      } else {
        if (!windows && quote === "\"" && (char === "$" || char === "`")) state.expansion = true;
        state.value += char;
      }
      state.started = true;
      continue;
    }
    if (/\s/u.test(char)) {
      if (!finishToken(tokens, state, root)) return null;
      continue;
    }
    if (char === "'" || char === "\"") {
      quote = char;
      state.started = true;
      continue;
    }
    if (!windows && char === "$" && command[index + 1] === "'") {
      ansiC = true;
      state.usedAnsiC = true;
      state.started = true;
      index += 1;
      continue;
    }
    if (char === "\0" || char === "\r" || char === "\n" || char === "`") return null;
    if (char === "$" && !windows) state.expansion = true;
    if (char === "|" || char === ";" || char === "&" || char === "(" || char === ")") {
      if (!finishToken(tokens, state, root)) return null;
      const two = command.slice(index, index + 2);
      const operator = two === "&&" || two === "||" ? two : char;
      if (CONTROL.has(operator)) return null;
      tokens.push({ operator, segment });
      operators.push({ operator, beforeSegment: segment, afterSegment: segment + 1 });
      segment += 1;
      if (operator.length === 2) index += 1;
      continue;
    }
    if ((char === ">" || char === "<") || (char === "2" && command[index + 1] === ">")) {
      if (!finishToken(tokens, state, root)) return null;
      let fd = null;
      let direction = char;
      if (char === "2") {
        fd = 2;
        direction = ">";
        index += 1;
      }
      if (command[index + 1] === direction) return null;
      let cursor = index + 1;
      while (cursor < command.length && /\s/u.test(command[cursor])) cursor += 1;
      let target = "";
      while (cursor < command.length && !/\s/u.test(command[cursor])
        && !"|;&<>()".includes(command[cursor])) {
        target += command[cursor];
        cursor += 1;
      }
      if (target === "") return null;
      index = cursor - 1;
      const redirect = { segment, fd, direction, target };
      tokens.push({ redirect });
      redirects.push(redirect);
      continue;
    }
    if (!windows && char === "\\") {
      index += 1;
      if (index >= command.length) return null;
      state.value += command[index];
      state.started = true;
      continue;
    }
    state.value += char;
    state.started = true;
  }
  if (quote !== null || ansiC || !finishToken(tokens, state, root)) return null;
  return { tokens, operators, redirects, ansiCTokenIndexes: state.ansiCTokenIndexes };
}

function segmentsFromTokens(tokens) {
  const segments = [[]];
  for (const token of tokens) {
    if (typeof token === "string") segments.at(-1).push(token);
    else if (token.operator) segments.push([]);
  }
  if (segments.some((segment) => segment.length === 0)) return null;
  return segments.map(([executable, ...argv]) => ({ executable, argv }));
}

// An ANSI-C token is normally unavailable to the lifecycle grammar because it
// can decode control bytes that are not visible in the shell source. There
// are two deliberately tiny exceptions: a git commit message (below), and a
// display-only separator inside an otherwise read-only diagnostic chain. The
// latter is the exact argv of `printf $'\\n--- LABEL ---\\n'`: one argument,
// no format directives or shell-significant characters, and only its two
// boundary newlines as control bytes. It cannot select a path, redirect data,
// or cause a write.
function isAnsiCReadOnlyPrintfLabel(segment, ansiCTokenIndexes) {
  if (segment === undefined
    || basename(segment.executable).toLowerCase() !== "printf"
    || segment.argv.length !== 1
    || ansiCTokenIndexes.length !== 1
    || ansiCTokenIndexes[0] !== 1) return false;
  return /^\n[^%$`\\\r\n\0-\x08\x0b\x0c\x0e-\x1f\x7f]+\n$/u.test(segment.argv[0]);
}

export function parseGuardCommand(command, root, { platform = process.platform } = {}) {
  if (typeof command !== "string" || command.trim() === "" || /[\0\r\n]/u.test(command)) return denied();
  const dialect = dialectFor(command, platform);
  // `$'...'` is Bash-specific syntax. A native Windows command line must not
  // reinterpret it as a partly quoted argument and thereby bypass the narrow
  // POSIX-only multiline-message rule below.
  if (dialect === "windows-direct" && command.includes("$'")) return denied();
  if (dialect === "powershell-fixed-read") {
    const parsed = tokenize(command.trim(), root, "windows-direct");
    if (!parsed || parsed.operators.length !== 0 || parsed.redirects.length !== 0) return denied();
    const segments = segmentsFromTokens(parsed.tokens);
    if (!segments || segments.length !== 1) return denied();
    return accepted(dialect, segments);
  }
  const parsed = tokenize(command.trim(), root, dialect);
  if (!parsed) return denied();
  const segments = segmentsFromTokens(parsed.tokens);
  if (!segments) return denied();
  // A Bash ANSI-C token can contain a decoded newline even though the command
  // text itself has none. It is admitted only when it is exactly a `git
  // commit` message value: the narrow ergonomic form that needs multiline
  // provenance trailers. It remains unavailable to every other executable,
  // option, path argument, composition form, and Windows shell dialect.
  if (parsed.ansiCTokenIndexes.length > 0) {
    if (dialect !== "posix-simple" || segments.length !== 1) return denied();
    if (isAnsiCReadOnlyPrintfLabel(segments[0], parsed.ansiCTokenIndexes)) {
      return accepted(dialect, segments, parsed.operators, parsed.redirects);
    }
    if (!["git", "git.exe"].includes(basename(segments[0].executable).toLowerCase())
      || segments[0].argv[0] !== "commit") return denied();
    const messageValueIndexes = new Set();
    const argv = segments[0].argv;
    for (let index = 1; index < argv.length - 1; index += 1) {
      if (argv[index] === "-m" || argv[index] === "--message") messageValueIndexes.add(index + 1);
    }
    const ansiCArgIndexes = parsed.ansiCTokenIndexes.map((index) => index - 1);
    if (ansiCArgIndexes.length === 0
      || !ansiCArgIndexes.every((index) => messageValueIndexes.has(index)
        && /[\r\n]/u.test(argv[index])
        && !/[\0-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(argv[index]))) return denied();
  }
  const pipeline = parsed.operators.length > 0;
  const finalDialect = pipeline
    ? (dialect === "windows-direct" ? "windows-readonly-pipeline" : "posix-readonly-pipeline")
    : dialect;
  return accepted(finalDialect, segments, parsed.operators, parsed.redirects);
}

function canonicalInteger(value, maximum) {
  return /^(?:0|[1-9][0-9]*)$/u.test(value ?? "") && Number(value) <= maximum;
}

function pathInside(root, target) {
  const rel = relative(root, target);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

function rawReadCandidatePath(value, root) {
  if (typeof value !== "string" || value === "" || value.startsWith("-")) return null;
  if (value.startsWith("~")) return `${sep}${value}`;
  return isAbsolute(value) ? value : `${root}${sep}${value}`;
}

export function isRealpathedWithinBoundary(resolved, boundary, dependencies = {}) {
  if (resolved === boundary) return true;
  const exists = dependencies.existsSyncFn ?? existsSync;
  const realpath = dependencies.realpathSyncFn ?? realpathSync;
  const stat = dependencies.statSyncFn ?? statSync;
  let realBoundary;
  try {
    realBoundary = realpath(boundary);
    if (!stat(realBoundary).isDirectory()) return false;
  } catch {
    return false;
  }
  if (!pathInside(realBoundary, resolved)) return false;
  let ancestor = resolved;
  try {
    while (ancestor !== boundary && !exists(ancestor)) ancestor = dirname(ancestor);
    return pathInside(realBoundary, realpath(ancestor));
  } catch {
    return false;
  }
}

/** Exact passive file reads may use host paths; recursive searches stay scoped. */
function approvedReadPath(value, root, additionalRoots = []) {
  return isAllowedPassiveReadTarget(value, { rootDir: root, recursive: true, additionalRecursiveRoots: additionalRoots });
}

function hasExternalRecursiveGlobTarget(paths, root) {
  return paths.some((value) => {
    if (typeof value !== "string") return false;
    const candidate = isAbsolute(value) ? resolve(value) : resolve(root, value);
    if (isRealpathedWithinBoundary(candidate, root)) return false;
    try { return statSync(candidate).isDirectory(); }
    catch { return false; }
  });
}

function validateRg(argv, root, windows, additionalRoots = []) {
  // The policy's recursive inventory intentionally clears this variable.
  // A real rg process inheriting a config could re-enable hidden traversal or
  // --pre, so no rg read lane is valid while the host setting is active.
  if (typeof process.env.RIPGREP_CONFIG_PATH === "string"
    && process.env.RIPGREP_CONFIG_PATH !== "") return false;
  let args = [...argv];
  const filesMode = args[0] === "--files";
  if (filesMode) args.shift();
  const booleans = filesMode ? FILE_BOOLEAN : SEARCH_BOOLEAN;
  // C22B: a cluster of flags this command admits on their own is judged flag by flag below (a repeated member is refused like a repeated flag).
  args = expandBooleanShortClusters(args, booleans);
  // C27 (Claude greenfield): the attached context spelling rg itself accepts (-A3), read as -A 3; grep already took it. Nothing after `--` is a flag.
  if (!filesMode) {
    const end = args.indexOf("--");
    args = args.flatMap((arg, index) => {
      const attached = (end === -1 || index < end) ? /^(-[ABC])([0-9]{1,3})$/u.exec(arg) : null;
      return attached === null ? [arg] : [attached[1], attached[2]];
    });
  }
  const values = filesMode ? FILE_VALUE : SEARCH_VALUE;
  const seen = new Set();
  const paths = [];
  let patternCount = 0;
  let regexpProvided = false;
  let patternFileProvided = false;
  const patternFiles = [];
  let globProvided = false;
  let afterDashDash = false;

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (!afterDashDash && arg === "--") {
      afterDashDash = true;
      continue;
    }
    if (!afterDashDash && arg.startsWith("-")) {
      if (arg.includes("=") || (!booleans.has(arg) && !values.has(arg))
        || (seen.has(arg) && !REPEATABLE_SEARCH_VALUE.has(arg))) return false;
      seen.add(arg);
      if (values.has(arg)) {
        const value = args[index + 1];
        if (typeof value !== "string" || value === "" || value.startsWith("-")) return false;
        if (NUMERIC_VALUE.has(arg) && !canonicalInteger(value, 500)) return false;
        // TR-B-F (T74): rg reads --max-columns 0 as "no limit", so only a positive bound (1..500) is admitted for it.
        if (arg === "--max-columns" && value === "0") return false;
        // C42: --sort / --sortr only order already-admitted rg output; restrict to ripgrep's closed sort keys.
        if ((arg === "--sort" || arg === "--sortr") && !RG_SORT_KEYS.has(value)) return false;
        if (["-e", "--regexp"].includes(arg)) regexpProvided = true;
        if (["-g", "--glob"].includes(arg)) {
          if (!isBoundedFilenameFilter(value)) return false;
          globProvided = true;
        }
        if (["-f", "--file"].includes(arg)) {
          if (patternFileProvided) return false;
          patternFileProvided = true;
          patternFiles.push(value);
        }
        index += 1;
      }
      continue;
    }
    if (filesMode || regexpProvided || patternFileProvided || patternCount === 1) paths.push(arg);
    else patternCount += 1;
  }
  if ((!filesMode && !regexpProvided && !patternFileProvided && patternCount !== 1)
    || (!filesMode && (regexpProvided || patternFileProvided) && patternCount !== 0)) return false;
  // Filename filters change which files a recursive search visits. They are
  // admitted for project searches, where the inventory is already bounded by
  // the project, but cannot be combined with an external approved directory:
  // that would make the directory boundary selective and could hide unsafe
  // entries from the policy's whole-tree check.
  if (globProvided && hasExternalRecursiveGlobTarget(paths, root)) return false;
  return [...(paths.length > 0 ? paths : ["." ]), ...patternFiles]
    .every((path) => approvedReadPath(path, root, additionalRoots))
    && (windows ? true : true);
}

// Reuse the pipeline's closed rg option grammar for the direct-command lane.
// In particular, --pre and output options cannot be mistaken for path data.
export function isBoundedSingleRg(argv, root, additionalRoots = []) {
  return validateRg(argv, root, false, additionalRoots);
}

// LANE (declared under backlog item pipeline.claude-windows-guard-refuses-every-in-repo-read; ALF-C-P1-10, AC-128; PO decision K3, 2026-10-14):
// contained git-show object read -- `git [--no-pager] show <HEAD|7..40-hex>:<path> | head -N`.
// Why: a `<rev>:<path>` operand names a git object, not a host path, and the generic git-pipeline lane (which judges each operand as a
// host path) refused it on Windows although the path itself is an ordinary in-repo file.
// Bounds (all must hold, anything else is not this lane): the git side is exactly `show <object>` with at most a leading `--no-pager`;
// <object> is `HEAD` or a 7..40 digit hex id (no ref name, no `~`/`^` suffix); <path> is a repository-relative slash path whose every part
// is non-empty and starts with neither `.` nor `-`, with no backslash, colon, `$`, backtick, glob or brace character; it must stay inside
// the project root after realpath and be approved by the passive-read policy (credential names stay refused). The only sink is `head`
// with the 1..500 line count of this pipeline family -- never tail, sort or rg -- and a bare `git show` is not this lane.
// Pinned by lib/pins/claude-windows-guard-refuses-every-in-repo-read.test.mjs (AP10 admitted shapes, AP11 fail-closed shapes).
function isContainedGitShowObject(argv, root) {
  const args = argv[0] === "--no-pager" ? argv.slice(1) : argv;
  if (args[0] !== "show") return false;
  const spec = gitShowObjectOperand(args.slice(1));
  return spec !== null && isContainedGitObjectSpec(spec, root);
}

// K97 (PO tile decision, row 15 of 2026-10-23, "Widen the grammar"): the operands after `show` are exactly ONE `<rev>:<path>` object
// operand plus, optionally, ONE `--format=` / `--format=<fmt>` token (before or after the object) and ONE trailing `--`. <fmt> is a
// plain token of letters, digits and `% . , : _ -` (a pretty-format placeholder string; no space, quote, `$`, backtick, `;` or
// parenthesis). The format only shapes the output of the object read and names no path or write target. Returns the object operand,
// or null when the operands are anything else (a second option, a repeated format, a `--` that is not last, an extra operand).
// Shared with lib/guard/shell-grammar.mjs (areGitObjectSpecOperandsContained) so both lanes read the same shape.
const GIT_SHOW_FORMAT_TOKEN = /^--format=[A-Za-z0-9%._,:-]*$/u;
export function gitShowObjectOperand(operands) {
  if (!Array.isArray(operands)) return null;
  const rest = operands[operands.length - 1] === "--" ? operands.slice(0, -1) : [...operands];
  const formats = rest.filter((token) => GIT_SHOW_FORMAT_TOKEN.test(token));
  if (formats.length > 1) return null;
  const objects = rest.filter((token) => !GIT_SHOW_FORMAT_TOKEN.test(token));
  return objects.length === 1 ? objects[0] : null;
}

// The `<object>` half of the lane above, exported so the generic git-to-head pipeline (lib/guard/shell-grammar.mjs,
// isBoundedGitPipeline) clears every `<rev>:<path>` operand through the SAME checks whichever lane matches (ALF-C-P1-10G, AC-128):
// `HEAD` or a 7..40 digit hex revision, and a contained, passive-read-approved path with no hidden, dash-led or empty part.
export function isContainedGitObjectSpec(spec, root) {
  const match = /^(?:HEAD|[0-9a-fA-F]{7,40}):(.+)$/u.exec(spec);
  if (!match) return false;
  const path = match[1];
  // Git object paths are repository-relative slash paths, never host paths.
  // Hidden/private roots and traversal stay closed even when a host passive
  // reader would permit an unrelated external file.
  if (path.split("/").some((part) => !part || part.startsWith(".") || part.startsWith("-"))
    || /[\\:$`*?\[\]{}]/u.test(path)) return false;
  return isRealpathedWithinBoundary(resolve(root, path), root)
    && isAllowedPassiveReadTarget(path, { rootDir: root, recursive: true });
}

/**
 * Validate the small, bounded search-pipeline family.  A second rg consumes
 * only the first rg's stdout and is still a closed, read-only diagnostic.  It
 * covers the frequent `rg --files … | rg …` narrowing pattern without
 * admitting a general shell pipeline.
 *
 * `additionalRoots` (GF-078 bug 2): zero or more extra resolved roots a read target may
 * also fall under, threaded straight through to `approvedReadPath()`. Optional and
 * additive -- every existing call site naming only `(parsed, root)` is unaffected.
 */
export function isBoundedReadOnlyPipeline(parsed, root, additionalRoots = []) {
  if (!parsed || parsed.parseStatus !== "accepted"
    || parsed.segments.length !== 2
    || parsed.operators.length !== 1
    || parsed.operators[0].operator !== "|"
    || parsed.redirects.length > 1) return false;
  const windows = parsed.dialect === "windows-readonly-pipeline";
  const rgName = basename(parsed.segments[0].executable).toLowerCase();
  const expectedRg = windows ? "rg.exe" : "rg";
  const sinkName = basename(parsed.segments[1].executable).toLowerCase();
  // Git-show lane (isContainedGitShowObject above; backlog item pipeline.claude-windows-guard-refuses-every-in-repo-read, K3): such a source takes the `head` sink only;
  // the rg-to-rg, sort and tail branches below never apply to it.
  const gitShowObject = rgName === (windows ? "git.exe" : "git")
    && isContainedGitShowObject(parsed.segments[0].argv, root);
  if (rgName !== expectedRg && !gitShowObject) return false;
  if (!gitShowObject && sinkName === expectedRg) {
    return parsed.redirects.length === 0
      && validateRg(parsed.segments[0].argv, root, windows, additionalRoots)
      && validateRg(parsed.segments[1].argv, root, windows, additionalRoots);
  }
  // A bare `sort` consumes only the already-contained stdout of the same
  // validated `rg` source.  Keep this deliberately narrower than a general
  // sort permission: no sort flags, operands, redirects, or extra pipeline
  // stages are accepted, so `sort -o <file>` cannot gain a write route.
  const expectedSort = windows ? "sort.exe" : "sort";
  if (!gitShowObject && sinkName === expectedSort) {
    return parsed.redirects.length === 0
      && parsed.segments[1].argv.length === 0
      && validateRg(parsed.segments[0].argv, root, windows, additionalRoots);
  }
  // `tail` is as read-only as `head`; retain the identical, deliberately
  // bounded 1..500 line count.  The admission stays rg-sourced only -- this
  // is not a general pipe permission or a script-indirection exception.
  const expectedHead = windows ? "head.exe" : "head";
  const expectedTail = windows ? "tail.exe" : "tail";
  if (sinkName !== expectedHead && sinkName !== expectedTail) return false;
  if (gitShowObject && sinkName !== expectedHead) return false;
  if (parsed.redirects.length === 1) {
    const redirect = parsed.redirects[0];
    if (redirect.segment !== 0 || redirect.fd !== 2 || redirect.direction !== ">"
      || (windows ? redirect.target.toLowerCase() !== "nul" : redirect.target !== "/dev/null")) return false;
  }
  // GF-078 bug 2 (head -N sub-finding): a combined `-N` flag (`head -40`) is the shape an
  // agent naturally reaches for; only the two-token `-n 40` form was ever accepted, so the
  // narrower, equally-safe combined shape was refused for no bound-related reason. Same
  // canonical numeric range both ways, checked by the identical regex.
  const sinkArgs = parsed.segments[1].argv;
  const lineCount = /^(?:[1-9]|[1-9][0-9]|[1-4][0-9]{2}|500)$/u;
  const sinkOk = (sinkArgs.length === 2 && sinkArgs[0] === "-n" && lineCount.test(sinkArgs[1]))
    || (sinkArgs.length === 1 && sinkArgs[0].startsWith("-") && lineCount.test(sinkArgs[0].slice(1)));
  if (!sinkOk) return false;
  return gitShowObject || validateRg(parsed.segments[0].argv, root, windows, additionalRoots);
}

/**
 * D64 (backlog: lifecycle-coordination-commands-refused-as-implementation-writes): index changes, working-tree
 * changes and pure observations are classified separately. Unstaging Pipeline-generated files
 * (`git restore --staged`, a soft or mixed `git reset`, `git rm --cached`) rewrites the index and never a
 * working-tree byte, so the write-target classifier does not treat it as a working-tree write. ALLOWLIST of flags
 * per verb, fail closed: any other flag (an abbreviated long option such as `--stag`, `--worktree`, `-W`, `-SW`,
 * `--hard`, `--patch`) keeps the verb a writer. Operands (revisions, pathspecs, a `--source` value) are not flags
 * and are not inspected; a staged protected path is still judged by the commit-time evaluators. `args` are the
 * tokens after the subcommand. Precedent: guard/gate-strength-lane.mjs already admits `git rm --cached`.
 */
const GIT_INDEX_ONLY_FORMS = new Map([
  ["restore", { flags: new Set(["--staged", "-S", "--source", "-s", "-q", "--quiet"]), requires: new Set(["--staged", "-S"]) }],
  ["reset", { flags: new Set(["--soft", "--mixed", "-q", "--quiet"]), requires: null }],
  ["rm", { flags: new Set(["--cached", "-r", "-q", "--quiet", "-n", "--dry-run", "-f", "--force", "--ignore-unmatch"]), requires: new Set(["--cached"]) }],
]);

export function isGitIndexOnlyInvocation(verb, args) {
  const form = GIT_INDEX_ONLY_FORMS.get(verb);
  if (form === undefined) return false;
  let seenRequired = form.requires === null;
  for (const arg of args) {
    if (arg === "--") break;
    if (!arg.startsWith("-")) continue;
    if (!(form.flags.has(arg) || (verb === "restore" && arg.startsWith("--source=")))) return false;
    if (form.requires?.has(arg)) seenRequired = true;
  }
  return seenRequired;
}

/**
 * Backlog pipeline.git-stash-list-classified-as-working-tree-write (PF-16): which operands of a `sed` invocation are
 * FILES. GNU sed takes the first non-option operand as the SCRIPT unless a script is given by `-e`/`-f`/`--expression`/
 * `--file`, in which case every non-option operand is a file; the old whole-argv walk reported the script (and the value
 * of `-e`/`-f`) as the written file, so a denial named `s/^...` instead of the real target. Options with a value are
 * consumed (`-e S`, `-eS`, `--expression=S`, `-f F`, `-l N`, `--line-length=N`, an unambiguous long-option prefix); `-i[SUFFIX]`
 * and `--in-place[=SUFFIX]` take a GLUED suffix only and end their short cluster (`-ni`, `-i.bak`, `-ie` = suffix `e`).
 * A bare `-i` followed by an empty argument is the BSD detached empty suffix and the GNU empty script at once, so both
 * readings stay candidates. An unrecognised option is a boolean. With `-i`, the filenames of `w`/`W` commands and of an
 * `s///w` flag in a script are written too and are returned as targets. `inPlace` is the parsed fact; callers OR it with
 * their own looser detection, so nothing that was refused before stops being refused.
 */
const SED_LONG_OPTIONS = new Map([
  ["expression", "script"], ["file", "script-file"], ["line-length", "value"], ["in-place", "in-place"],
  ["binary", null], ["debug", null], ["follow-symlinks", null], ["null-data", null], ["zero-terminated", null],
  ["posix", null], ["quiet", null], ["silent", null], ["regexp-extended", null], ["sandbox", null],
  ["separate", null], ["unbuffered", null], ["version", null], ["help", null],
]);

function sedScriptWriteFiles(script) {
  const files = [];
  const command = /(?:^|[;{}\n])[\s\d,$~+!]*(?:\/(?:\\.|[^/\\])*\/[\s!]*)?[wW][ \t]*([^\s;}]+)/gu;
  const flag = /(?:^|[\s;{}!])s(.)(?:\\.|(?!\1).)*?\1(?:\\.|(?!\1).)*?\1[gpiImMeE0-9]*w[ \t]*([^\s;}]+)/gu;
  for (const match of script.matchAll(command)) files.push(match[1]);
  for (const match of script.matchAll(flag)) files.push(match[2]);
  return files;
}

export function sedWriteTargets(argv) {
  let inPlace = false, scriptByOption = false, ambiguousSuffix = false, afterDashDash = false;
  const operands = [], scripts = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (afterDashDash || arg === "-" || !arg.startsWith("-")) { operands.push(arg); continue; }
    if (arg === "--") { afterDashDash = true; continue; }
    if (arg.startsWith("--")) {
      const equals = arg.indexOf("=");
      const given = arg.slice(2, equals === -1 ? undefined : equals);
      const name = SED_LONG_OPTIONS.has(given) ? given : [...SED_LONG_OPTIONS.keys()].filter((key) => key.startsWith(given)).length === 1
        ? [...SED_LONG_OPTIONS.keys()].find((key) => key.startsWith(given)) : null;
      const kind = name === null ? null : SED_LONG_OPTIONS.get(name);
      if (kind === "in-place") inPlace = true;
      if (kind === "script" || kind === "script-file" || kind === "value") {
        const value = equals === -1 ? argv[index += 1] : arg.slice(equals + 1);
        if (kind === "script") { scriptByOption = true; scripts.push(value ?? ""); }
        if (kind === "script-file") scriptByOption = true;
      }
      continue;
    }
    for (let at = 1; at < arg.length; at += 1) {
      const flag = arg[at], rest = arg.slice(at + 1);
      if (flag === "i") {
        inPlace = true;
        if (rest === "" && argv[index + 1] === "") { ambiguousSuffix = true; index += 1; }
        break;
      }
      if (flag === "e" || flag === "f" || flag === "l") {
        const value = rest !== "" ? rest : argv[index += 1];
        if (flag !== "l") scriptByOption = true;
        if (flag === "e") scripts.push(value ?? "");
        break;
      }
    }
  }
  if (!scriptByOption && operands.length > 0) scripts.push(operands[0]);
  const files = scriptByOption || ambiguousSuffix ? operands : operands.slice(1);
  return { inPlace, targets: inPlace ? [...files, ...scripts.flatMap(sedScriptWriteFiles)] : files };
}
