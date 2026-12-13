// SPDX-License-Identifier: SUL-1.0
/**
 * Names the one flag that makes a single read-family command fall outside the closed shell grammar.
 *
 * Backlog item pipeline.advertised-git-to-head-pipeline-is-refused (2026-10-18 addendum): the refusal of a single
 * read command ("a flag, a repeated option or a spelling it does not admit") did not say WHICH token it objected to,
 * so an agent re-spelled blindly and spent tool uses. This helper asks the grammar itself, never a second copy of it:
 * a flag is the culprit when removing that one token makes the grammar admit the command. It reports nothing when no single removal is enough (two bad flags, a bad operand, a pipeline) --
 * a diagnosis that may be wrong is worse than none. One named exception (C71 W14): the flag that starts an inline interpreter program (`node -e`, `python -c`) is named although
 * removing it admits nothing, because that flag IS the cause (the program is opaque to the guard); see inlineInterpreterFlag.
 *
 * Pure and read-only: it parses and re-asks `isReadOnlyDiagnosticCommand`, it grants nothing.
 */
import { lstatSync, readdirSync } from "node:fs";
import { basename, isAbsolute, join, resolve } from "node:path";
import { isBoundedFilenameFilter, parseGuardCommand } from "../guard-command-grammar-core.mjs";
import { pathInside, rawReadCandidatePath } from "./path-containment.mjs";
import { missingReadOperandIsOnlyFault, missingSingleReadTargetOperand, pluginCopyOfMissingProjectPath } from "./read-scope.mjs";
import { isReadOnlyDiagnosticCommand, qp4ReadTargetOperands } from "./shell-grammar.mjs";

const quote = (word) => `'${String(word).replaceAll("'", "'\\''")}'`;

/**
 * F9 (candidate 19): the filename-filter forms the grammar admits for `rg -g`/`--glob`, as one sentence the refusal prints. It is
 * prose only; the grammar (`isBoundedFilenameFilter`) stays the single authority, and the helper below asks it rather than copying it.
 */
export const GLOB_FORM_HINT = "a filename filter admits `*.ext`, `*.test.ext`, `**/*.ext`, a multi-dot extension such as `*.d.ts`, or a bounded stem glob such as `0*.md` "
  + "(letters, digits, `_` and `-` around one to three `*`, then an extension); "
  + "to select files by any other name, list them with `rg --files <dir>` and narrow with `| rg <name>`";

/**
 * Names an `rg` glob value that is the whole reason a single read command falls outside the grammar: the command is refused as written
 * and admitted once that one value is replaced by an admitted form. Same contract as firstUnadmittedFlag: one segment, no pipeline,
 * no redirect, nothing granted, null whenever the diagnosis could be wrong.
 * @returns {string|null} the glob value (as written), else null.
 */
export function firstUnadmittedGlobValue(command, root) {
  if (typeof command !== "string" || command.trim() === "") return null;
  let parsed;
  try { parsed = parseGuardCommand(command, root, { platform: "linux" }); } catch { return null; }
  if (parsed?.parseStatus !== "accepted" || parsed.segments.length !== 1
    || parsed.operators.length !== 0 || parsed.redirects.length !== 0) return null;
  const { executable, argv } = parsed.segments[0];
  if (String(executable).split("/").pop() !== "rg") return null;
  if (isReadOnlyDiagnosticCommand(command, root)) return null;
  const endOfOptions = argv.indexOf("--");
  const limit = endOfOptions === -1 ? argv.length : endOfOptions;
  // C72 W3-G2 (C49): every filter value the grammar does not admit is replaced at once, so a command with TWO such values (`--glob '0*.md' --glob '1*.md'`) is
  // diagnosed too; the first of them is named. The command with only admitted values is never diagnosed here (the grammar is asked, not copied).
  const unadmitted = new Set();
  for (let index = 0; index < limit - 1; index += 1) {
    if (argv[index] !== "-g" && argv[index] !== "--glob") continue;
    const value = argv[index + 1];
    if (typeof value === "string" && value !== "" && !isBoundedFilenameFilter(value)) unadmitted.add(index + 1);
  }
  if (unadmitted.size === 0) return null;
  const swapped = argv.map((token, position) => (unadmitted.has(position) ? "*.md" : token));
  return isReadOnlyDiagnosticCommand([executable, ...swapped.map(quote)].join(" "), root) ? argv[Math.min(...unadmitted)] : null;
}

const LITERAL_FILENAME_GLOB = /^(?:\*\*\/)?([A-Za-z0-9][A-Za-z0-9._-]*)$/u;
const renderArg = (token) => (/^[A-Za-z0-9_./:@+-]+$/u.test(token) ? token : quote(token));
const RG_VALUE_FLAGS = new Set(["-g", "--glob", "-e", "--regexp", "-f", "--file", "-t", "--type", "-T", "--type-not", "-m", "--max-count", "-A", "-B", "-C", "-r", "--replace"]);

// C101 (PO decision 3A): when an `rg --files`/`-l`/`--files-with-matches` command is refused solely for one literal filename glob
// (e.g. `report.md`, `**/report.md`, `Makefile`), print the exact admitted two-stage `rg ... | rg '<escaped>$'` equivalent only when
// the grammar itself admits that command. Pure and read-only; grants nothing.
export function literalGlobReplacementHint(command, glob, root) {
  if (typeof command !== "string" || typeof glob !== "string" || command.trim() === "") return null;
  const match = LITERAL_FILENAME_GLOB.exec(glob);
  if (match === null || match[1].includes("..")) return null;
  let parsed;
  try { parsed = parseGuardCommand(command, root, { platform: "linux" }); } catch { return null; }
  if (parsed?.parseStatus !== "accepted" || parsed.segments.length !== 1
    || parsed.operators.length !== 0 || parsed.redirects.length !== 0) return null;
  const { executable, argv } = parsed.segments[0];
  const base = String(executable).split(/[\\/]/u).pop();
  if (base !== "rg" && base !== "rg.exe") return null;
  if (isReadOnlyDiagnosticCommand(command, root)) return null;
  const endOfOptions = argv.indexOf("--");
  const limit = endOfOptions === -1 ? argv.length : endOfOptions;
  let listsPaths = false;
  for (let index = 0; index < limit; index += 1) {
    const token = argv[index];
    if (RG_VALUE_FLAGS.has(token)) { index += 1; continue; }
    if (token === "--files" || token === "-l" || token === "--files-with-matches" || /^-[iInwSsHo]*l[iInwSsHo]*$/u.test(token)) listsPaths = true;
  }
  if (!listsPaths) return null;
  const dropped = new Set();
  let unadmittedCount = 0;
  for (let index = 0; index < limit - 1; index += 1) {
    if (argv[index] !== "-g" && argv[index] !== "--glob") continue;
    const value = argv[index + 1];
    if (typeof value === "string" && value !== "" && !isBoundedFilenameFilter(value)) {
      unadmittedCount += 1;
      dropped.add(index).add(index + 1);
    }
    index += 1;
  }
  if (unadmittedCount !== 1) return null;
  const rest = argv.filter((_, position) => !dropped.has(position));
  const escaped = match[1].replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const candidate = `${[executable, ...rest.map(renderArg)].join(" ")} | rg ${quote(`${escaped}$`)}`;
  return isReadOnlyDiagnosticCommand(candidate, root) ? candidate : null;
}

export const EXTERNAL_DIRECTORY_FILTER_HINT = "a filename filter is admitted for a search inside the project, not for a directory outside it; "
  + "search that directory without the filter, or name one file; to keep only some names, narrow the listing with a second rg, "
  + "the admitted spelling is `rg -l <pattern> <dir> | rg '\\.md$'` (for the names alone: `rg --files <dir> | rg '\\.md$'`)";

/**
 * Names the filename filter when it is the whole reason an `rg` search of an approved directory outside the project is refused: the same
 * command without every `-g`/`--glob` pair is admitted. The filter stays refused there; this only says so. Same contract as above.
 * @returns {string|null} the filter flag (as written), else null.
 */
export function filterRefusedOnExternalDirectory(command, root) {
  if (typeof command !== "string" || command.trim() === "") return null;
  let parsed;
  try { parsed = parseGuardCommand(command, root, { platform: "linux" }); } catch { return null; }
  if (parsed?.parseStatus !== "accepted" || parsed.segments.length !== 1
    || parsed.operators.length !== 0 || parsed.redirects.length !== 0) return null;
  const { executable, argv } = parsed.segments[0];
  if (String(executable).split("/").pop() !== "rg" || isReadOnlyDiagnosticCommand(command, root)) return null;
  const endOfOptions = argv.indexOf("--");
  const limit = endOfOptions === -1 ? argv.length : endOfOptions;
  const dropped = new Set();
  let flag = null;
  for (let index = 0; index < limit - 1; index += 1) {
    if (argv[index] !== "-g" && argv[index] !== "--glob") continue;
    flag ??= argv[index];
    dropped.add(index).add(index + 1);
    index += 1;
  }
  if (flag === null) return null;
  const rest = argv.filter((_, position) => !dropped.has(position));
  // C72 W3-G2 (C49): the text says "outside the project", so it is printed only when a read target really lies outside it.
  const outside = qp4ReadTargetOperands("rg", rest).some((operand) => {
    const candidate = rawReadCandidatePath(operand, root);
    return candidate !== null && !pathInside(resolve(root), resolve(candidate));
  });
  if (!outside) return null;
  return isReadOnlyDiagnosticCommand([executable, ...rest.map(quote)].join(" "), root) ? flag : null;
}

/**
 * F9 (candidate 19): a flag written with its value attached (`-A8`, `-m5`, `--max-count=5`) is refused by the grammar, which takes the value as a
 * separate argument. Returns one sentence naming the spelling to use, or null for any other flag. Prose only; it grants nothing.
 * @returns {string|null}
 */
export function flagSpellingHint(flag) {
  if (typeof flag !== "string") return null;
  const short = /^-([ABCm])(\d{1,4})$/u.exec(flag);
  if (short) return `an attached value is not admitted; give it as a separate argument: -${short[1]} ${short[2]}`;
  const long = /^(--[a-z][a-z-]*)=(.+)$/u.exec(flag);
  if (long) return `the "--flag=value" spelling is not admitted; give the value as a separate argument: ${long[1]} <value>`;
  return null;
}

const NODE_INLINE_FLAG = /^(--eval|--print|-pe|-ep|-e|-p)(?:=|$|[^-])/u;
const POWERSHELL_INLINE_FLAG = /^-(?:command|c|encodedcommand|ec|e)$/iu;

/**
 * C71 W14 (Claude Code Windows greenfield report): `node -e "<program that reads the state file>"` was refused as GUARD-READ-COMMAND-UNSUPPORTED with no hint why. An inline
 * interpreter program (`node -e`/`-p`/`--eval`/`--print`, `python -c`, `powershell -Command`) is opaque to the guard: it cannot read what the program does, so re-spelling it
 * does not help. Names the flag that starts the program (as written, without its value, so the program text is never echoed) for a single segment with no pipeline and no
 * redirect, else null. It only reads the command: it grants nothing, and the refusal it explains stays a refusal.
 * @returns {string|null}
 */
export function inlineInterpreterFlag(command, root, { composed = false } = {}) {
  if (typeof command !== "string" || command.trim() === "") return null;
  let parsed;
  try { parsed = parseGuardCommand(command, root, { platform: "linux" }); } catch { return null; }
  // C72 W1-G (C38): `composed` also names the program of a command with a pipeline or a redirect (its first segment); the refusal it explains is a different lane's, so the read lane keeps the strict form.
  if (parsed?.parseStatus !== "accepted" || (!composed && (parsed.segments.length !== 1
    || parsed.operators.length !== 0 || parsed.redirects.length !== 0))) return null;
  const { executable, argv } = parsed.segments[0];
  const name = basename(String(executable).replaceAll("\\", "/")).toLowerCase().replace(/\.exe$/u, "");
  if (name === "node") return NODE_INLINE_FLAG.exec(argv[0] ?? "")?.[1] ?? null;
  if (name === "python" || name === "python3") {
    for (let at = 0; at < argv.length; at += 1) {
      const word = argv[at];
      if (word === "-c") return word;
      if (word === "-W" || word === "-X") { at += 1; continue; } // python options that take the next word as their value
      if (!word.startsWith("-")) return null;
    }
    return null;
  }
  if (name === "powershell" || name === "pwsh") {
    for (const word of argv) {
      if (/^-(?:file|f)$/iu.test(word)) return null;
      if (POWERSHELL_INLINE_FLAG.test(word)) return word;
    }
  }
  return null;
}

export const OPAQUE_INTERPRETER_HINT = "this starts an inline interpreter program, which is opaque to the guard (it cannot read what the program does), "
  + "so re-spelling it does not help; read a file with the native Read tool, and read the project state with "
  + "`node <plugin-root>/scripts/pipeline-state.mjs inspect`";

/**
 * C71 W14: the cause and the working routes of an inline interpreter program refusal, only for the flag `inlineInterpreterFlag` named for this command. Prose only; it grants nothing.
 * @returns {string|null}
 */
export function opaqueInterpreterHint(command, flag, root, options = {}) {
  return typeof flag === "string" && inlineInterpreterFlag(command, root, options) === flag ? OPAQUE_INTERPRETER_HINT : null;
}

/**
 * F9 (candidate 19): a short-flag cluster is refused where the same flags given one by one are admitted. C22B (2026-11-09): a cluster of boolean flags
 * (`rg -ln`) is now admitted by the grammar itself, so this hint fires only for a cluster that holds a flag taking a value (`rg -nA 5`, split `-n -A 5`).
 * The hint is printed only when the grammar itself admits the split spelling, so it is never a guess; it grants nothing.
 * @returns {string|null}
 */
export function clusterSpellingHint(command, flag, root) {
  // C71 W14: the refusal composer (evaluate.mjs) prints the first non-null of this hint, the `ls` hint and the repeated-option hint after the flag it names; an inline
  // interpreter program has no spelling that is admitted, so it is answered here first, with its cause and route, before the split-spelling probe below.
  const inline = opaqueInterpreterHint(command, flag, root);
  if (inline !== null) return inline;
  if (typeof command !== "string" || typeof flag !== "string" || !/^-[A-Za-z]{2,}$/u.test(flag)) return null;
  let parsed;
  try { parsed = parseGuardCommand(command, root, { platform: "linux" }); } catch { return null; }
  if (parsed?.parseStatus !== "accepted" || parsed.segments.length !== 1
    || parsed.operators.length !== 0 || parsed.redirects.length !== 0) return null;
  if (isReadOnlyDiagnosticCommand(command, root)) return null; // C22B: an admitted cluster is no refusal, so it gets no hint
  const { executable, argv } = parsed.segments[0];
  const split = [...flag.slice(1)].map((letter) => `-${letter}`);
  const expanded = argv.flatMap((token) => (token === flag ? split : [token]));
  if (!isReadOnlyDiagnosticCommand([executable, ...expanded.map(quote)].join(" "), root)) return null;
  return `a combined short-flag cluster is not admitted here; give each flag on its own: ${split.join(" ")}`;
}

// C22B (PO decision 2026-11-09): a recursive grep is admitted behind its own all-files tree screen. When the screen refuses the tree, no single flag is
// at fault, so this names ONE spelling of the same search that the grammar itself admits: the command with the missing `--exclude-dir=.git`, else the
// `rg` form (rg skips hidden entries by its own rule). A spelling is printed only after `isReadOnlyDiagnosticCommand` admitted exactly that string, so
// it is never a guess; the rg form is built only from flags rg reads the same way, and a command with a filter, `--`, -R, a pipeline or a redirect gets none.
const SHELL_SAFE_WORD = /^[A-Za-z0-9_@%+=:,./-]+$/u;
const shellWord = (word) => (SHELL_SAFE_WORD.test(word) ? word : quote(word));
const RG_SAME_MEANING_LETTERS = new Set(["n", "i", "l", "w", "F", "v", "c", "H", "o"]);

function rgSpellingOf(argv) {
  const letters = [];
  let at = 0;
  for (; at < argv.length && argv[at].startsWith("-"); at += 1) {
    if (argv[at] === "--recursive") continue;
    if (!/^-[A-Za-z]+$/u.test(argv[at])) return null;
    for (const letter of argv[at].slice(1)) {
      if (letter === "r" || letter === "E") continue; // recursion is rg's default; its patterns are regular expressions already
      if (!RG_SAME_MEANING_LETTERS.has(letter)) return null;
      if (!letters.includes(letter)) letters.push(letter);
    }
  }
  const rest = argv.slice(at);
  if (rest.length < 2 || rest.some((word) => word.startsWith("-"))) return null;
  if (!letters.some((letter) => "nlc".includes(letter))) letters.unshift("n");
  return ["rg", `-${letters.join("")}`, ...rest];
}

/**
 * C72b G2 (C10): `rg` and `grep` are not on the PATH of every Windows machine. With `{ dialect: "powershell" }` a refused recursive search of a TREE is never answered with an rg or grep
 * spelling: the PowerShell tool searches ONE literal file (Select-String, admitted by powershell-dialect.mjs), a tree has no spelling it admits, so there is no hint. The default
 * (the POSIX dialect) is unchanged.
 * @returns {string|null} one command, admitted by the grammar as written, that searches the same tree; null whenever none can be proven.
 */
export function recursiveGrepHint(command, root, { dialect } = {}) {
  if (typeof command !== "string" || command.trim() === "") return null;
  let parsed;
  try { parsed = parseGuardCommand(command, root, { platform: "linux" }); } catch { return null; }
  if (parsed?.parseStatus !== "accepted" || parsed.segments.length !== 1
    || parsed.operators.length !== 0 || parsed.redirects.length !== 0) return null;
  const { executable, argv } = parsed.segments[0];
  if (String(executable).split("/").pop() !== "grep" || argv.includes("--")) return null;
  if (!argv.some((word) => word === "--recursive" || /^-[A-Za-z]*r[A-Za-z]*$/u.test(word))) return null;
  if (isReadOnlyDiagnosticCommand(command, root)) return null;
  if (dialect === "powershell") return null;
  const admitted = (words) => isReadOnlyDiagnosticCommand(words.map(shellWord).join(" "), root);
  if (!argv.includes("--exclude-dir=.git") && argv.filter((word) => word.startsWith("--exclude-dir=")).length < 8) {
    const words = ["grep", ...argv, "--exclude-dir=.git"];
    if (admitted(words)) return words.map(shellWord).join(" ");
  }
  const rg = rgSpellingOf(argv);
  return rg !== null && admitted(rg) ? rg.map(shellWord).join(" ") : null;
}

const NAMES_ONLY_LS_FLAGS = new Set(["-1", "-a", "-A"]);

/**
 * Q2 (candidate 19): a listing of a protected directory (the control root among them) is admitted as a names-only listing, so `ls -la <dir>` is
 * refused there while `ls -la docs` is not. The refusal names the flag, and the flag alone reads as an unsafe spelling; this adds the part the
 * flag cannot say: which spellings ARE admitted and how to list the same names another way. Returns one sentence for an `ls` command, else null.
 * Prose only; it grants nothing, the grammar (`isNamesOnlyLsArgs`) stays the single authority.
 * @returns {string|null}
 */
export function lsListingHint(command, flag, root) {
  if (typeof command !== "string" || typeof flag !== "string" || NAMES_ONLY_LS_FLAGS.has(flag)) return null;
  let parsed;
  try { parsed = parseGuardCommand(command, root, { platform: "linux" }); } catch { return null; }
  if (parsed?.parseStatus !== "accepted" || parsed.segments.length !== 1) return null;
  if (String(parsed.segments[0].executable).split("/").pop() !== "ls") return null;
  return "a protected directory, such as the control root, is listed as names only: `ls <dir>`, `ls -1 <dir>`, `ls -a <dir>` or `ls -A <dir>`; "
    + "`find <dir> -maxdepth 1` lists the same names; this is an intended read limit, not a fault of the directory";
}

/**
 * R6 (2026-11 greenfield report): the refusal said "a repeated option" without naming it. One sentence when the flag firstUnadmittedFlag named occurs more than once before `--`, else null. Prose only.
 * @returns {string|null}
 */
export function repeatedFlagHint(command, flag, root) {
  if (typeof command !== "string" || typeof flag !== "string") return null;
  let parsed;
  try { parsed = parseGuardCommand(command, root, { platform: "linux" }); } catch { return null; }
  if (parsed?.parseStatus !== "accepted" || parsed.segments.length !== 1) return null;
  const { argv } = parsed.segments[0];
  const endOfOptions = argv.indexOf("--");
  const options = endOfOptions === -1 ? argv : argv.slice(0, endOfOptions);
  if (options.filter((word) => word === flag).length <= 1) return null;
  // C29 P2-2 (Claude run 3: 4 of 15 read refusals were `rg -e a -e b -e c`): several patterns fit one -e as an alternation.
  const searcher = basename(parsed.segments[0].executable).toLowerCase();
  const alternation = flag === "-e" && (searcher === "rg" || searcher === "grep")
    ? (searcher === "rg"
      ? "; for several patterns give one -e with an alternation in single quotes, e.g. -e 'one|two'"
      : "; for several patterns give one pattern with an alternation in single quotes and no -e, e.g. -E 'one|two'")
    : "";
  return `this option is given more than once and is admitted once here; keep one ${flag}${alternation}`;
}

/** @returns {string|null} the flag token (as written) whose removal makes the command admitted, or the flag that starts an inline interpreter program, else null. */
export function firstUnadmittedFlag(command, root) {
  if (typeof command !== "string" || command.trim() === "") return null;
  let parsed;
  try { parsed = parseGuardCommand(command, root, { platform: "linux" }); } catch { return null; }
  if (parsed?.parseStatus !== "accepted" || parsed.segments.length !== 1
    || parsed.operators.length !== 0 || parsed.redirects.length !== 0) return null;
  if (isReadOnlyDiagnosticCommand(command, root)) return null;
  // C71 W14: an inline interpreter program has no single faulty flag to remove; the flag that starts it IS the whole fault, so it is named for its cause (never admitted).
  const inline = inlineInterpreterFlag(command, root);
  if (inline !== null) return inline;
  const { executable, argv } = parsed.segments[0];
  const endOfOptions = argv.indexOf("--");
  const limit = endOfOptions === -1 ? argv.length : endOfOptions;
  for (let index = 0; index < limit; index += 1) {
    const token = argv[index];
    if (typeof token !== "string" || !token.startsWith("-") || token === "-") continue;
    // Single-token removal only. Dropping the following token as well (a flag's value) would let a bad operand or the
    // pattern itself vanish and be mistaken for a flag fault, so a bad value flag is simply not diagnosed (null).
    const rest = argv.filter((_, position) => position !== index);
    if (isReadOnlyDiagnosticCommand([executable, ...rest.map(quote)].join(" "), root)) return token;
    // R6: an option taking a value, given twice (`-A 3 -A 5`). Removing either occurrence with the word after it must admit the command: that the two probes agree is what shows the repeat is the whole fault and no second fault vanished with the dropped word.
    if (argv.slice(0, index).includes(token) && index + 1 < limit) {
      const without = (at) => argv.filter((_, position) => position !== at && position !== at + 1);
      if ([argv.indexOf(token), index].every((at) => isReadOnlyDiagnosticCommand([executable, ...without(at).map(quote)].join(" "), root))) return token;
    }
    // C22B: a short-flag cluster that holds a value-taking flag (`-nA 5`) is refused although its flags spelled out are admitted. Removing the token cannot
    // show that (the value would be left behind), so replacing it by its single flags is the one extra probe; clusterSpellingHint then prints the spelling.
    if (/^-[A-Za-z]{2,}$/u.test(token)) {
      const split = argv.flatMap((word, position) => (position === index ? [...token.slice(1)].map((letter) => `-${letter}`) : [word]));
      if (isReadOnlyDiagnosticCommand([executable, ...split.map(quote)].join(" "), root)) return token;
    }
  }
  return null;
}

// C71 K (W-T11, C70 toil T11): a refusal of a read that offers no working spelling makes the agent retry blind. Measured on the shapes of the Elephant session of
// 2026-11-29 (`find scratch -maxdepth 3 ...`, `rg --files scratch | rg jsonl`, `rg -l needle scratch --glob ...`, `rg -n "a|b" scratch | head -20`): the grammar parses every one of
// them; the refusal is the recursive TREE screen (passive-read-policy.mjs) rejecting the whole directory operand, because a fixture below it carries a secret-looking name. The screen is
// intended and stays. This asks the grammar itself, never a copy of it: a form is printed only after isReadOnlyDiagnosticCommand (or, for a missing path, the existence-probe rule) admitted
// exactly that string, so it is never a guess, and it is never built from a path outside the project, a secret name, a writer or a redirect. Pure and read-only: it grants nothing.
const READER_STAGES = new Set(["rg", "grep", "find", "ls", "cat", "head", "tail"]);
const TREE_STAGES = new Set(["rg", "grep", "find"]);
const NARROWED_TRIES = 25;
const NARROWED_BUDGET_MS = 6000;
const stageName = (stage) => basename(String(stage.executable)).toLowerCase();
const renderStage = (stage) => [stage.executable, ...stage.argv].map(shellWord).join(" ");

function readerStages(command, root) {
  let parsed;
  try { parsed = parseGuardCommand(command, root, { platform: "linux" }); } catch { return null; }
  if (parsed?.parseStatus !== "accepted" || parsed.redirects.length !== 0 || parsed.segments.length < 1 || parsed.segments.length > 3
    || !parsed.operators.every((entry) => entry.operator === "|") || !parsed.segments.every((stage) => READER_STAGES.has(stageName(stage)))) return null;
  return parsed.segments;
}

const actionOf = (stage) => ({ executable: stage.executable, argv: [...stage.argv], mutation: false, requiresConfirmation: false, executionBoundary: "separate-tool-call", expected: { exitCodes: [0, 1] } });

/** The subdirectories of a project-relative directory operand, most recently changed first; nothing for any other operand (a path outside the project, a link, a file, a flag). */
function childDirectories(operand, root) {
  if (typeof operand !== "string" || operand === "" || operand.startsWith("-") || isAbsolute(operand) || operand.split(/[\\/]/u).includes("..")) return [];
  try {
    const base = resolve(root, operand);
    if (!lstatSync(base).isDirectory()) return [];
    return readdirSync(base, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
      .map((entry) => ({ name: entry.name, changed: lstatSync(join(base, entry.name)).mtimeMs }))
      .sort((left, right) => right.changed - left.changed || left.name.localeCompare(right.name))
      .slice(0, NARROWED_TRIES)
      .map((entry) => (operand === "." || operand === "./" ? entry.name : `${operand.replace(/[\\/]+$/u, "")}/${entry.name}`));
  } catch { return []; }
}

function firstStageAction(stages, root, extraRoots) {
  return isReadOnlyDiagnosticCommand(renderStage(stages[0]), root, extraRoots) ? [actionOf(stages[0])] : [];
}

function narrowedTreeForm(stages, root, extraRoots) {
  const started = Date.now();
  for (let at = 0; at < stages.length; at += 1) {
    if (!TREE_STAGES.has(stageName(stages[at]))) continue;
    for (let index = 0; index < stages[at].argv.length; index += 1) {
      const operand = stages[at].argv[index];
      for (const child of childDirectories(operand, root)) {
        if (Date.now() - started > NARROWED_BUDGET_MS) return null;
        const swapped = stages.map((stage, position) => (position === at
          ? { ...stage, argv: stage.argv.map((word, place) => (place === index ? child : word)) } : stage));
        const form = swapped.map(renderStage).join(" | ");
        if (!isReadOnlyDiagnosticCommand(form, root, extraRoots)) continue;
        return {
          cause: `the directory "${operand}" is refused as a whole tree (it holds a secret-named file, a protected location or too many entries somewhere below it, and this read walks all of it); `
            + `the same read over "${child}" is admitted: \`${form}\``
            + `${swapped.length > 1 ? ` (run its first stage on its own, then filter the output with the rest)` : ""}`,
          form, actions: firstStageAction(swapped, root, extraRoots),
        };
      }
    }
  }
  return null;
}

function missingOperandForm(stages, root) {
  let single;
  try { single = parseGuardCommand(renderStage(stages[0]), root, { platform: "linux" }); } catch { return null; }
  if (stages.length < 2 || !missingReadOperandIsOnlyFault(single, root)) return null;
  const operand = missingSingleReadTargetOperand(single);
  if (typeof operand !== "string" || pluginCopyOfMissingProjectPath(operand, root) !== null) return null;
  const form = renderStage(stages[0]);
  return { cause: `the path "${operand}" does not exist, and a pipeline over a missing path is not admitted; read it on its own (that is admitted, and reports the missing file): \`${form}\``, form, actions: [actionOf(stages[0])] };
}

// C75 E2 R-12 (greenfield 070_15, Antigravity): `wc -l <dir>/*.js` is a shell wildcard in a project path. This guard expands no wildcard, so the whole command is refused although its flags are
// admitted, and the generic "a flag, a repeated option or a spelling" text named nothing. The intent of a wildcard is "these files": list them with `rg --files <dir>` (narrowed with a second `rg` when
// the wildcard has a name pattern), then read the explicit paths. A form is printed only after the grammar itself admitted exactly that string; the wildcard command stays refused.
const GLOB_READERS = new Set(["wc", "cat", "head", "tail", "stat", "file", "ls", "rg", "grep"]);
const GLOB_CHARACTER = /[*?[]/u;
function globNameRegex(segment) {
  if (typeof segment !== "string" || segment === "" || segment.includes("[") || !GLOB_CHARACTER.test(segment)) return null;
  const literal = (text) => text.replace(/[.+^${}()|\\]/gu, "\\$&");
  if (/^\*[^*?[]+$/u.test(segment)) return `${literal(segment.slice(1))}$`; // `*.js` is the names that end in `.js`
  return `(^|/)${segment.split("").map((char) => (char === "*" ? ".*" : char === "?" ? "." : literal(char))).join("")}$`;
}
function globOperandDiagnosis(command, root, extraRoots) {
  let parsed;
  try { parsed = parseGuardCommand(command, root, { platform: "linux" }); } catch { return null; }
  if (parsed?.parseStatus !== "accepted" || parsed.segments.length !== 1 || parsed.operators.length !== 0 || parsed.redirects.length !== 0) return null;
  const { executable, argv } = parsed.segments[0];
  const name = basename(String(executable));
  if (!GLOB_READERS.has(name) || isReadOnlyDiagnosticCommand(command, root, extraRoots)) return null;
  const operands = name === "rg" || name === "grep" ? qp4ReadTargetOperands(name, argv) : argv.filter((word) => !word.startsWith("-"));
  const glob = operands.find((word) => typeof word === "string" && GLOB_CHARACTER.test(word));
  if (glob === undefined) return null;
  const segments = glob.split("/");
  const at = segments.findIndex((segment) => GLOB_CHARACTER.test(segment));
  const directory = at === 0 ? "." : segments.slice(0, at).join("/") || "/";
  const candidate = rawReadCandidatePath(directory, root);
  if (candidate === null || !pathInside(resolve(root), resolve(candidate))) return null;
  const regex = at === segments.length - 1 ? globNameRegex(segments[at]) : null;
  const listing = `rg --files ${shellWord(directory)}`;
  const narrowed = regex === null ? null : `${listing} | rg ${quote(regex)}`;
  const form = [narrowed, listing].find((text) => text !== null && isReadOnlyDiagnosticCommand(text, root, extraRoots));
  if (form === undefined) return null;
  const stage = readerStages(listing, root)?.[0];
  return {
    cause: `the operand "${glob}" is a shell wildcard, and wildcards are not expanded here, so ${name} is refused as a whole although its flags are admitted; `
      + `list the files with \`${form}\`${form === listing ? "" : " (run the first stage on its own, then filter the output with the second)"} and read the explicit paths it shows`,
    form, actions: stage === undefined ? [] : [actionOf(stage)],
  };
}

/**
 * C71 K: for a refused read built only from reader commands (one command or a `|` pipeline of up to three, no redirect), the cause the refusal can state truthfully and the one admitted
 * form of the same read, as text and as the single action `retryActions` carries (the first stage for a pipeline: an action is one command). Null whenever nothing can be proven.
 * @returns {{cause: string, form: string, actions: object[]}|null}
 */
export function refusedReadDiagnosis(command, root, extraRoots = []) {
  if (typeof command !== "string" || command.trim() === "") return null;
  const globbed = globOperandDiagnosis(command, root, extraRoots);
  if (globbed !== null) return globbed;
  const stages = readerStages(command, root);
  if (stages === null || isReadOnlyDiagnosticCommand(command, root, extraRoots)) return null;
  const last = stages[stages.length - 1];
  if (stages.length === 3 && ["head", "tail"].includes(stageName(last))) {
    const prefix = stages.slice(0, 2).map(renderStage).join(" | ");
    if (isReadOnlyDiagnosticCommand(prefix, root, extraRoots)) {
      return { cause: `a pipeline of three stages is not admitted (two are); the leading two stages are: \`${prefix}\``, form: prefix, actions: firstStageAction(stages, root, extraRoots) };
    }
  }
  return narrowedTreeForm(stages, root, extraRoots) ?? missingOperandForm(stages, root);
}

/** @returns {{cause: string, form: string, actions: object[]}|null} the diagnosis only when it carries a form. */
export function admittedReadForm(command, root, extraRoots = []) {
  const found = refusedReadDiagnosis(command, root, extraRoots);
  return found?.form ? found : null;
}
