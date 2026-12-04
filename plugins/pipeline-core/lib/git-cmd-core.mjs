// SPDX-License-Identifier: SUL-1.0
// Guard module "git-cmd-core" (layer 0), split out of git-cmd.mjs; declarations moved verbatim (s2-guard-split-plan.md).

// SPDX-License-Identifier: SUL-1.0
/**
 * git-cmd.mjs -- shared git-command normalization helpers, no library dependency.
 *
 * DEPENDENCY-FREE LIBRARY (plugins/pipeline-core/lib/): pure string-in/string-out
 * functions only, no node:fs/node:child_process/etc.
 *
 * Provenance: extracted VERBATIM from
 * plugins/pipeline-core/hooks/guard-git.mjs, which now imports these two helpers
 * instead of defining them inline -- zero behavior change (see that file's header
 * for the full QUOTE-STRIPPING / LOWERCASE NORMALIZATION / GLOBAL-OPTION
 * NORMALIZATION invariants this code implements; this module only relocates the
 * logic, it does not alter it).
 *
 * The push classifier `commandIsGitPush` below implements PO decisions B (the Q12 option-B fail-closed marker rule),
 * J (a backslash inside a path token is no marker), S (an escaped quote and a brace-expanded git word are candidates)
 * and X (a here-document is a marker only when a shell or interpreter receives it), see
 * specs/sprint-alfred-epic/plans/po-decisions-2026-10-06.md row Q12 and po-decisions-2026-10-07.md rows J, S and X.
 */

// ---- C75 M2 (R-20): the SSH identity recorded at push-init as ONE exact named form ------------------------------------------
// push-init prints this form and guard-push compares the command against it, so both derive the text here and nowhere else. A key path the form cannot carry
// (a relative path, a space, a quote, a shell character, a backslash outside a drive path) has NO named form: callers say so and never invent a quoted-around variant.
const SSH_KEY_PATH_RE = /^(?:\/|[A-Za-z]:\/)[A-Za-z0-9._/@+-]+$/u;

/** `ssh -i <path> -o IdentitiesOnly=yes` for an absolute, shell-safe key path; null otherwise. Never reads the key. */
export function sshIdentityCommand(keyPath) {
  if (typeof keyPath !== "string") return null;
  const path = /^[A-Za-z]:\\/u.test(keyPath) ? keyPath.replace(/\\/gu, "/") : keyPath;
  return SSH_KEY_PATH_RE.test(path) ? `ssh -i ${path} -o IdentitiesOnly=yes` : null;
}

/** The recorded key reference as an absolute path: `~/` resolves against `home`, a relative reference against `root`; null when it cannot be resolved. Pure: no file is touched. */
export function resolveRecordedKeyPath(reference, root, home) {
  if (typeof reference !== "string" || reference === "") return null;
  const trimmed = (value) => (typeof value === "string" && value !== "" ? value.replace(/[\\/]+$/u, "") : null);
  if (/^~[\\/]/u.test(reference)) return trimmed(home) === null ? null : `${trimmed(home)}/${reference.slice(2)}`;
  if (/^(?:\/|[A-Za-z]:[\\/]|\\\\)/u.test(reference)) return reference;
  return trimmed(root) === null ? null : `${trimmed(root)}/${reference}`;
}

/**
 * Strip quoted segments (double- and single-quoted) from a command string so a
 * commit MESSAGE that merely mentions a destructive command never trips a
 * deny-rule match (<PROJECT_A>/<PROJECT_C> heritage; see guard-git.mjs header, QUOTE-
 * STRIPPING invariant). Former guard-git.mjs inline logic (~line 210).
 */
export function stripQuotedSegments(cmd) {
  // GPGL-5: one POSIX-aware pass instead of two regex passes that ignored backslashes. An escaped
  // quote used to desynchronise the regexes, so a real command was swallowed into a "quoted span".
  let out = "";
  let i = 0;
  while (i < cmd.length) {
    const ch = cmd[i];
    if (ch === "\\") {
      // Outside quotes a backslash and the character it escapes are one literal unit: an escaped
      // quote is never a delimiter, so what follows it stays visible.
      out += cmd.slice(i, i + 2);
      i += 2;
      continue;
    }
    let span = null;
    let blank = "";
    if (ch === "$" && cmd[i + 1] === "'") {
      span = readAnsiCQuoted(cmd, i + 1);
      blank = "$''";
    } else if (ch === "'") {
      span = readSingleQuoted(cmd, i);
      blank = "''";
    } else if (ch === '"') {
      span = readDoubleQuoted(cmd, i);
      blank = '""';
    }
    if (span === null) {
      out += ch;
      i += 1;
      continue;
    }
    // An unterminated span is left exactly as written: nothing hides behind a quote that never closes.
    if (span.end === -1) return out + cmd.slice(i);
    out += blank;
    i = span.end + 1;
  }
  return out;
}

// ---- POSIX quoting primitives (GPGL-5) ---------------------------------------------------
// One quoting grammar shared by `stripQuotedSegments`, `tokenizeArgv` and the push classifier, so the three
// can never disagree about where a quoted span ends. Outside quotes a backslash escapes the next character;
// inside double quotes it escapes only `"`, `\`, `$`, a backtick and a newline (before any other character
// it is itself a literal); inside single quotes nothing is escaped; `$'...'` decodes ANSI-C escapes; adjacent
// quoted and unquoted parts of one word concatenate (`pu"sh"` is the word `push`).

// Characters that give a word structure when unquoted. A quoted part holding one of them is data (an
// argument such as `ssh -i key`), never command text, so the detection view blanks it.
const SHELL_STRUCTURAL_RE = /[\s;&|()<>`$"'\\]/u;

/** A single-quoted span whose opening quote is at `open`. `end` is the closing quote's index, -1 when unterminated. */
export function readSingleQuoted(cmd, open) {
  const end = cmd.indexOf("'", open + 1);
  return end === -1 ? { end: -1, content: cmd.slice(open + 1) } : { end, content: cmd.slice(open + 1, end) };
}

/** An ANSI-C span; `open` is the index of the quote that follows the `$`. */
export function readAnsiCQuoted(cmd, open) {
  let content = "";
  for (let i = open + 1; i < cmd.length; i += 1) {
    const ch = cmd[i];
    if (ch === "'") return { end: i, content };
    if (ch === "\\") {
      const decoded = decodeBashAnsiCEscape(cmd, i);
      content += decoded.value;
      i = decoded.end;
    } else content += ch;
  }
  return { end: -1, content };
}

/**
 * A double-quoted span whose opening quote is at `open`. One deliberate tolerance: a `\"` that is the last
 * non-blank text of the whole command (a Windows path such as `"C:\repo\"`) closes the span with the backslash
 * kept literal. POSIX would call that span unterminated, but nothing follows it, so no command can hide behind
 * it under either reading and the command is not routed to the push gate for it.
 * The PowerShell reading does not use this function: it reads every span through `readPowerShellQuoted`.
 */
export function readDoubleQuoted(cmd, open) {
  let content = "";
  for (let i = open + 1; i < cmd.length; i += 1) {
    const ch = cmd[i];
    if (ch === '"') return { end: i, content };
    if (ch !== "\\") {
      content += ch;
      continue;
    }
    const next = cmd[i + 1];
    if (next === undefined) {
      content += ch;
      break;
    }
    if (next === '"' && /^\s*$/u.test(cmd.slice(i + 2))) return { end: i + 1, content: `${content}\\` };
    if (next === "\n") i += 1;
    else if (next === '"' || next === "\\" || next === "$" || next === "`") {
      content += next;
      i += 1;
    } else content += ch;
  }
  return { end: -1, content };
}

/**
 * scanShell(cmd, reading) -- one shell pass over `cmd` that returns what the classifier needs:
 *   words: the argv-style words (split on unquoted whitespace only, operators stay glued), dequoted;
 *   view: the command text for regex detection -- structure (whitespace, operators, newlines) kept as
 *     written, every quoted or escaped part replaced by its dequoted content (`pu"sh"` reads `push`), except
 *     a part that holds structural characters, which is blanked to `''` exactly like `stripQuotedSegments`
 *     blanks quoted prose, so `echo "git push"` is not a push;
 *   unterminated: an unclosed quote or a trailing lone backslash -- the text cannot be parsed with certainty;
 *   escapedQuoteOutsideQuotes: a backslash-escaped quote outside every quote, the shape that used to fake a span;
 *   regions: the comments and here-document bodies found, as `{ kind, start, end }` raw index ranges of the text.
 * Comments and here-document bodies (Q12-F7): a `#` that starts a word (start of the text, after whitespace or after an
 * unquoted `;` `&` `|` `(` `)`) opens a comment that runs to the end of its line; it adds nothing to `words` or `view`, so a
 * quote character in it opens no quote and the git word it may spell is no command. The lines after a `<<` / `<<-` opener up
 * to a line that is exactly its delimiter (`<<-`: after leading tabs) are the body: they are scanned as a text of their own,
 * so a quote that never closes inside the body (`don't`) ends with it and hides nothing after the terminator; a body is kept in
 * `words` and `view` as before, quoting balanced inside it still being read. An opener with no terminator line opens no body
 * (the arithmetic shift `1 << 2` is not a here-document). Not modelled: `<#` `#>` PowerShell block comments.
 * `reading` picks how a backslash is read (three readings, GPGL-7):
 *   READING_POSIX (default): an unquoted backslash escapes the next character; inside double quotes it escapes
 *     only `"`, `\`, `$`, a backtick and a newline.
 *   READING_WINDOWS_PATH: as POSIX, except an unquoted backslash before an ORDINARY character is a Windows path
 *     separator (`C:\Git\bin\git.exe`) kept literally; before a structural character it still escapes.
 *   READING_POWERSHELL: a backslash is ALWAYS an ordinary character -- unquoted and inside double quotes alike
 *     (PowerShell escapes with the backtick, not the backslash), so `\<space>` ends the word and `\"` closes a
 *     double-quoted span. `$'` is not ANSI-C quoting there: the `$` is literal and `'` opens a plain single-quoted
 *     span. Typographic quotes are string delimiters there (GPGL-8): any of the double class (U+0022, U+201C,
 *     U+201D, U+201E) opens a span that any other of that class closes, likewise for the single class (U+0027,
 *     U+2018, U+2019, U+201A, U+201B); the two classes never close each other. The detection view renders its
 *     backslash as `/` (a path separator, accepted at every boundary the classifier tests) so the option-value
 *     token of `normalizeGlobalGitOptions`, which reads `\<space>` as ONE escaped space, cannot swallow the push
 *     word that follows a drive path ending in a backslash. Not modelled (see `commandIsGitPush`): the backtick
 *     escape inside double quotes; a here-string is a marker only when executed through iex / Invoke-Expression.
 */
export const READING_POSIX = "posix";

export const READING_WINDOWS_PATH = "windows-path";

export const READING_POWERSHELL = "powershell";

// The typographic quote characters PowerShell accepts as string delimiters, written as escapes so this file
// stays ASCII (GPGL-8). Each class contains its ASCII member.
const POWERSHELL_DOUBLE_QUOTES = new Set(['"', "“", "”", "„"]);

const POWERSHELL_SINGLE_QUOTES = new Set(["'", "‘", "’", "‚", "‛"]);

/** A PowerShell span whose opening quote is at `open`: it ends at the next character of the same quote class. */
function readPowerShellQuoted(cmd, open, closers) {
  for (let i = open + 1; i < cmd.length; i += 1) {
    if (closers.has(cmd[i])) return { end: i, content: cmd.slice(open + 1, i) };
  }
  return { end: -1, content: cmd.slice(open + 1) };
}

// `keepQuotedPaths` (decision X, receiver detection only): a quoted part that holds structural characters is not blanked
// to `''` but kept with every structural character except the backslash replaced by `_`, so a quoted path that names a
// shell (`"/c/Program Files/git/bin/bash"`) stays ONE word whose basename can be read. The default view is unchanged.
const RECEIVER_SPAN_BLANK_RE = /[\s;&|()<>`$"']/gu;

/**
 * The delimiter word of a here-document opener, quotes and escapes removed (`<<'EOF'`, `<<E"O"F` and `<<\EOF` all name
 * `EOF`); `from` is the index just after `<<` or `<<-`. Null when no usable word follows.
 */
function readHeredocDelimiter(cmd, from) {
  let i = from;
  while (cmd[i] === " " || cmd[i] === "\t") i += 1;
  let delimiter = "";
  while (i < cmd.length && !/[\s;&|<>()]/u.test(cmd[i])) {
    const ch = cmd[i];
    if (ch === "\\") {
      if (i + 1 >= cmd.length) return null;
      if (cmd[i + 1] !== "\n") delimiter += cmd[i + 1];
      i += 2;
      continue;
    }
    const open = ch === "$" && cmd[i + 1] === "'" ? i + 1 : i;
    if (cmd[open] === "'" || cmd[open] === '"') {
      const end = cmd.indexOf(cmd[open], open + 1);
      if (end === -1) return null;
      delimiter += cmd.slice(open + 1, end);
      i = end + 1;
      continue;
    }
    delimiter += ch;
    i += 1;
  }
  return delimiter === "" ? null : delimiter;
}

/**
 * The index where the here-document body that starts at `from` ends: the end of its terminator line, the newline after it
 * excluded. The terminator is a line that is exactly the delimiter (`<<-` strips leading tabs first). -1 when no terminator
 * line exists: the text is then not a here-document (the arithmetic shift `1 << 2` is no opener), see `classifyPush`.
 */
function findHeredocBodyEnd(cmd, from, heredoc) {
  let lineStart = from;
  while (lineStart <= cmd.length) {
    const newline = cmd.indexOf("\n", lineStart);
    const lineEnd = newline === -1 ? cmd.length : newline;
    const line = cmd.slice(lineStart, lineEnd);
    if ((heredoc.strip ? line.replace(/^\t+/u, "") : line) === heredoc.delimiter) return lineEnd;
    if (newline === -1) return -1;
    lineStart = newline + 1;
  }
  return -1;
}

export function scanShell(cmd, reading = READING_POSIX, keepQuotedPaths = false) {
  const pathBackslash = reading === READING_WINDOWS_PATH;
  const powershell = reading === READING_POWERSHELL;
  const words = [];
  const regions = [];
  const pendingHeredocs = [];
  let view = "";
  let word = "";
  let sawAny = false;
  let unterminated = false;
  let escapedQuoteOutsideQuotes = false;
  // True while the next character would START a word: at the start of the text, after whitespace and after an unquoted
  // `;` `&` `|` `(` `)`. A `#` there opens a comment; anywhere else (`a#b`, `$#`, `${#x}`, a quoted or escaped `#`) it is
  // an ordinary character.
  let atWordStart = true;

  const endWord = () => {
    if (!sawAny) return;
    words.push(word);
    // A word made only of empty quotes (`''`) adds nothing to the view yet still occupies an argument slot.
    if (word === "") view += '""';
    word = "";
    sawAny = false;
  };

  let i = 0;
  while (i < cmd.length) {
    const ch = cmd[i];
    if (/\s/u.test(ch)) {
      endWord();
      view += ch;
      i += 1;
      atWordStart = true;
      if (ch === "\n" && pendingHeredocs.length > 0) {
        // The body of the next here-document opened on the line that just ended. Its quote characters have no quoting
        // function for the text around it, so it is scanned as a text of its own: a quote that never closes inside the
        // body ends with the body instead of swallowing the lines after the terminator.
        const bodyEnd = findHeredocBodyEnd(cmd, i, pendingHeredocs.shift());
        if (bodyEnd === -1) pendingHeredocs.length = 0;
        else {
          regions.push({ kind: "heredoc-body", start: i, end: bodyEnd });
          const body = scanShell(cmd.slice(i, bodyEnd), reading, keepQuotedPaths);
          for (const bodyWord of body.words) words.push(bodyWord);
          view += body.view;
          if (body.escapedQuoteOutsideQuotes) escapedQuoteOutsideQuotes = true;
          i = bodyEnd;
        }
      }
      continue;
    }
    if (ch === "#" && atWordStart) {
      // A comment runs to the end of its line and is neither a word nor part of the view: the quote characters in it
      // open no quote, and what it says is not a command. The newline that ends it is read as usual.
      let end = cmd.indexOf("\n", i);
      if (end === -1) end = cmd.length;
      regions.push({ kind: "comment", start: i, end });
      i = end;
      continue;
    }
    if (ch === "\\" && powershell) {
      // PowerShell: an ordinary character. The next character is NOT consumed -- a space ends the word, a quote
      // opens a span, `;` separates commands. The view shows `/` (see `scanShell`'s header for why).
      word += ch;
      view += "/";
      sawAny = true;
      atWordStart = false;
      i += 1;
      continue;
    }
    if (ch === "\\") {
      const next = cmd[i + 1];
      if (next === undefined) {
        // A trailing lone backslash escapes nothing: the command is incomplete.
        word += ch;
        view += ch;
        sawAny = true;
        atWordStart = false;
        unterminated = true;
        i += 1;
        continue;
      }
      i += 2;
      if (next === "\n") continue; // line continuation: the shell drops both characters and the word goes on
      if (next === "'" || next === '"') escapedQuoteOutsideQuotes = true;
      sawAny = true;
      atWordStart = false;
      if (SHELL_STRUCTURAL_RE.test(next)) {
        word += next;
        view += `\\${next}`;
      } else if (pathBackslash) {
        word += `\\${next}`;
        view += `\\${next}`;
      } else {
        word += next;
        view += next;
      }
      continue;
    }
    let span = null;
    if (powershell && POWERSHELL_DOUBLE_QUOTES.has(ch)) span = readPowerShellQuoted(cmd, i, POWERSHELL_DOUBLE_QUOTES);
    else if (powershell && POWERSHELL_SINGLE_QUOTES.has(ch)) span = readPowerShellQuoted(cmd, i, POWERSHELL_SINGLE_QUOTES);
    else if (ch === "$" && cmd[i + 1] === "'" && !powershell) span = readAnsiCQuoted(cmd, i + 1);
    else if (ch === "'") span = readSingleQuoted(cmd, i);
    else if (ch === '"') span = readDoubleQuoted(cmd, i);
    if (span !== null) {
      sawAny = true;
      atWordStart = false;
      word += span.content;
      if (span.end === -1) {
        unterminated = true;
        view += cmd.slice(i);
        i = cmd.length;
      } else {
        if (!SHELL_STRUCTURAL_RE.test(span.content)) view += span.content;
        else view += keepQuotedPaths ? span.content.replace(RECEIVER_SPAN_BLANK_RE, "_") : "''";
        i = span.end + 1;
      }
      continue;
    }
    if (ch === "<" && cmd[i + 1] === "<") {
      // `<<` opens a here-document (`<<<` is a here-string and opens none). Its delimiter is read here only to find the body
      // at the next newline; the delimiter word itself is scanned as usual below.
      const hereString = cmd[i + 2] === "<";
      if (!hereString) {
        const strip = cmd[i + 2] === "-";
        const delimiter = readHeredocDelimiter(cmd, i + (strip ? 3 : 2));
        if (delimiter !== null) pendingHeredocs.push({ delimiter, strip });
      }
      const operator = hereString ? "<<<" : "<<";
      word += operator;
      view += operator;
      sawAny = true;
      atWordStart = false;
      i += operator.length;
      continue;
    }
    word += ch;
    view += ch;
    sawAny = true;
    atWordStart = ch === ";" || ch === "&" || ch === "|" || ch === "(" || ch === ")";
    i += 1;
  }
  endWord();
  return { words, view, unterminated, escapedQuoteOutsideQuotes, regions };
}

// ---- global git option recognition ----------------------------------------------------
// Normative recognized-options list -- former guard-git.mjs module-level
// constants (~lines 216-233), relocated verbatim.
const GIT_GLOBAL_OPT_SPACE_ARG = "-C|-c"; // mandatory space-separated arg only (no `=` form)

const GIT_GLOBAL_OPT_EQ_OR_SPACE_ARG = "--git-dir|--work-tree|--namespace"; // `--opt=<arg>` or `--opt <arg>`

const GIT_GLOBAL_OPT_EQ_ONLY_ARG = "--exec-path"; // `--opt` or `--opt=<arg>`, no space form

// TR-C-F (toil T85): `--version` and `--help` are the top-level information flags. Collapsing them like any other global
// option leaves `git --version` as a bare git word (fail-closed check #2 no longer routes it to the push gate), while
// `git --version push origin main` still collapses to `git push origin main` and stays a candidate. `--exec-path` without
// a value is already recognised by GIT_GLOBAL_OPT_EQ_ONLY_ARG above.
const GIT_GLOBAL_OPT_FLAG =
  "--no-pager|--paginate|-p|-P|--literal-pathspecs|--no-optional-locks|" +
  "--icase-pathspecs|--glob-pathspecs|--noglob-pathspecs|--bare|--no-replace-objects|" +
  "--no-lazy-fetch|--no-advice|--version|--help";

// A single global-option VALUE token: ordinarily a run of non-whitespace characters
// (`\S+`), but a backslash immediately followed by whitespace is now consumed as part
// of the SAME token instead of ending it -- in an unquoted shell argument `\ ` is an
// escaped space (still one shell word, exactly like the quoted equivalent `' '`), and
// treating the bare `\S+` as a hard stop let a value such as `-c
// core.sshCommand=ssh\ -i\ /path\ -o\ IdentitiesOnly=yes` fracture into an accepted
// prefix plus an unrecognized leftover, which is how that exact form previously
// escaped push classification (NVA-PUSHCLASS-1). String.raw so the intended
// backslash count is what is actually typed, not derived by counting escapes.
const GIT_OPT_VALUE_TOKEN = String.raw`(?:\\\s|\S)+`;

const GIT_GLOBAL_OPT_ALT =
  `(?:${GIT_GLOBAL_OPT_SPACE_ARG})(?![\\w-])\\s+${GIT_OPT_VALUE_TOKEN}` +
  `|(?:${GIT_GLOBAL_OPT_EQ_OR_SPACE_ARG})(?:=${GIT_OPT_VALUE_TOKEN}|\\s+${GIT_OPT_VALUE_TOKEN})` +
  `|(?:${GIT_GLOBAL_OPT_EQ_ONLY_ARG})(?![\\w-])(?:=${GIT_OPT_VALUE_TOKEN})?` +
  `|(?:${GIT_GLOBAL_OPT_FLAG})(?![\\w-])`;

// Repeats the recognized-option group directly after `git` so a whole run (`-C x -c
// a=b`) collapses in one pass, independently for every `git` invocation in the string
// (chained commands). An unrecognized token stops the repetition immediately, leaving
// it -- and the guard's rule-adjacency requirement -- exactly as before (tripwire
// honesty, never silently claimed covered).
const GIT_GLOBAL_OPT_PREFIX_RE = new RegExp(`\\bgit\\b(?:\\s+(?:${GIT_GLOBAL_OPT_ALT}))*`, "gi");

/**
 * Collapse recognized global git options away so union/extra rules see `git
 * <subcommand>` exactly as if the options were absent. Case-insensitive regardless of
 * the input's own case -- used on both the lowercased union string and the
 * original-case extra-blocker string. Former guard-git.mjs inline function
 * (~line 241).
 */
export function normalizeGlobalGitOptions(str) {
  return str.replace(GIT_GLOBAL_OPT_PREFIX_RE, "git");
}

const GIT_EXE_GLOBAL_OPT_PREFIX_RE = new RegExp(`\\bgit\\.exe\\b(?:\\s+(?:${GIT_GLOBAL_OPT_ALT}))*`, "gi");

/** Same collapse as `normalizeGlobalGitOptions`, for the `git.exe` spelling (classifier-local, additive use only). */
export function normalizeGlobalGitExeOptions(str) {
  return str.replace(GIT_EXE_GLOBAL_OPT_PREFIX_RE, "git.exe");
}

// ---- quote-aware argv tokenizer + ref-glob matcher ------------------------------------

/**
 * Decode one escape after a backslash in Bash's ANSI-C `$'...'` string form.
 *
 * The command-time Git policy and the lifecycle grammar must observe the same
 * argv that Bash passes to Git. Keep the decoder here, as the dependency-free
 * owner of the Git argv representation, rather than letting either caller
 * implement a subtly different escape dialect.
 */
export function decodeBashAnsiCEscape(source, index) {
  const next = source[index + 1];
  const simple = Object.freeze({
    a: "\u0007", b: "\b", e: "\u001b", f: "\f", n: "\n", r: "\r", t: "\t", v: "\v",
    "\\": "\\", "'": "'", '"': '"', "?": "?",
  });
  if (next === undefined) return { value: "\\", end: index };
  if (Object.hasOwn(simple, next)) return { value: simple[next], end: index + 1 };
  if (/[0-7]/u.test(next)) {
    let digits = next;
    let end = index + 1;
    while (digits.length < 3 && /[0-7]/u.test(source[end + 1] ?? "")) {
      end += 1;
      digits += source[end];
    }
    return { value: String.fromCodePoint(Number.parseInt(digits, 8)), end };
  }
  const hexLength = next === "u" ? 4 : next === "U" ? 8 : next === "x" ? 2 : 0;
  if (hexLength > 0) {
    const digits = source.slice(index + 2, index + 2 + hexLength);
    if (digits.length === hexLength && /^[0-9a-f]+$/iu.test(digits)) {
      const codePoint = Number.parseInt(digits, 16);
      if (codePoint <= 0x10ffff) return { value: String.fromCodePoint(codePoint), end: index + 1 + hexLength };
    }
  }
  return { value: `\\${next}`, end: index + 1 };
}

/**
 * tokenizeArgv(cmd) -- quote-aware argv tokenizer for push refspec EXTRACTION.
 *
 * Distinct from `stripQuotedSegments` (above): that helper DESTROYS quoted content
 * (`"v1.2.3"` -> `""`) which is correct for DETECTION (a commit message merely
 * mentioning a destructive command must not trip a rule) but unusable for EXTRACTION
 * (it would turn `git push origin "v1.2.3"` into an empty ref). This helper is the
 * extraction-safe counterpart: it splits `cmd` into argv tokens on UNQUOTED
 * whitespace, and for each token unwraps quote pairs (single or double) while
 * PRESERVING the inner content verbatim -- `"v1.2.3"` -> `v1.2.3`, `'refs/tags/v*'`
 * -> `refs/tags/v*`, a bare `v1.2.3` -> `v1.2.3` unchanged. A quote appearing anywhere
 * INSIDE a token (not just at its edges) also collapses to its content (`a"b"c` ->
 * `abc`). Since GPGL-5 the tokenizer follows POSIX QUOTING (`scanShell`): inside double
 * quotes a backslash escapes only `"`, `\`, `$`, a backtick and a newline; inside single
 * quotes nothing is escaped; `$'...'` decodes ANSI-C escapes; a backslash-newline pair is
 * removed.
 *
 * ONE deliberate exception (GPGL-6): an UNQUOTED backslash before an ordinary character is
 * kept LITERALLY, the Windows-path-separator reading of `scanShell` (`READING_WINDOWS_PATH`), so
 * `git -C C:\Users\x\repo push origin main` yields the path `C:\Users\x\repo` and `p\ush`
 * stays `p\ush`. guard-push parses push targets and refspecs from this function's tokens
 * on native Windows, where those backslashes are separators; the POSIX reading (GPGL-5)
 * ate them and every push from a Windows path was refused as "not unambiguous". This is the
 * EXTRACTION view only. `commandIsGitPush` classifies under BOTH readings on its own, so
 * `git p\ush origin main` still fails closed as a push and an escaped-quote attack string
 * is still routed to the gate -- the classifier never depends on what this function does
 * with an unquoted backslash. An unquoted backslash before a structural character (a space,
 * a quote, another backslash, an operator) still escapes it in both readings.
 *
 * Tokenizes ONE command segment -- it does NOT split on `&&`/`;`/`|`; the caller
 * (guard-push.mjs's deploy branch) isolates the push segment first. NO new regex is
 * layered on top of this by the guard for extraction purposes -- see that file's own
 * header for how segment isolation and refspec/option identification build on the
 * plain token list this function returns.
 */
export function tokenizeArgv(cmd) {
  return scanShell(cmd, READING_WINDOWS_PATH).words;
}

const REGEX_SPECIAL_CHAR_RE = /[.*+?^${}()|[\]\\]/;

/** Escapes ONE character for literal inclusion in a RegExp source string. */
function escapeRegexChar(ch) {
  return REGEX_SPECIAL_CHAR_RE.test(ch) ? `\\${ch}` : ch;
}

/**
 * refMatchesPattern(ref, pattern) -- pure glob matcher deciding whether a
 * fully-qualified git ref matches ONE manifest release-adapter trigger pattern (e.g.
 * `refs/tags/v*`). Fixed, security-appropriate semantics -- err toward MORE matches
 * (fail-toward-the-gate, same posture as the rest of this guard family): `*` matches
 * any run of characters INCLUDING `/` (greedy); no other wildcard syntax (`?`, `[...]`
 * are literal characters, not glob metacharacters); case-sensitive (git refs are); the
 * pattern must match the FULL ref string (anchored both ends). Implementation:
 * translate the pattern into an anchored RegExp with every non-`*` character
 * regex-escaped and each `*` -> `.*`.
 *
 * This lives here (pure string logic, this module's remit) rather than inline in the
 * deploy branch -- the guard calls this, never re-implementing ref-glob matching.
 */
export function refMatchesPattern(ref, pattern) {
  if (typeof ref !== "string" || typeof pattern !== "string") return false;
  let source = "^";
  for (const ch of pattern) {
    source += ch === "*" ? ".*" : escapeRegexChar(ch);
  }
  source += "$";
  let re;
  try {
    re = new RegExp(source);
  } catch {
    return false;
  }
  return re.test(ref);
}

// ---- shared push-command detection --------------------------------------------------

// A `git`/`git.exe` word anywhere in the text: an unparseable quoting state only matters for a command that
// can carry a git invocation at all.
export const GIT_WORD_RE = /\bgit(?:\.exe)?\b/iu;

// A `git`/`git.exe` word at a position an executable can occupy (see the boundary rule of
// GIT_EXECUTABLE_THEN_OPTION_RE below), without requiring a following option. This is the "git word" of the
// fail-closed marker rule (`commandIsGitPush`): start of text, whitespace, `;` `&` `|` `(`, a backtick, a quote, a
// path separator, and -- because bash brace expansion can spell the git word (PO decision S: `{git,push}`) -- `{`
// and `,`.
export const GIT_WORD_AT_EXECUTABLE_BOUNDARY_RE = /(?:^|[\s;&|(`'"/\\{,])git(?:\.exe)?\b/iu;

// A quoted executable name: a quote, an optional path ending in a separator, `git`/`git.exe`,
// then a quote (`"git"`, `'git.exe'`, `"/usr/bin/git"`, `"C:\Git Tools\cmd\git.exe"`).
const QUOTED_GIT_WORD_RE = /["'](?:[^"']*[/\\])?git(?:\.exe)?["']/iu;

// A tokenizeArgv token that IS a git executable: the whole token, or its tail after a path
// separator or a shell operator that was glued to it (`x;"git"` unwraps to `x;git`).
const GIT_EXECUTABLE_TOKEN_RE = /(?:^|[;&|(`/\\])git(?:\.exe)?$/iu;

// A tokenizeArgv token that IS the push word, allowing shell operators glued to it
// (`push;`, `&&push`) but not a longer word (`push.txt`, `--no-push`) or a message token.
const PUSH_WORD_TOKEN_RE = /(?:^|[;&|(`])push(?:$|[;&|)`])/iu;

/**
 * hasQuotedGitWordBeforePushWord(cmd) -- true when `cmd` names git as a QUOTED executable
 * (`"git"`, `'git.exe'`, a quoted path ending in git) and a push word follows it later
 * (GPGL-3). `stripQuotedSegments` blanks `"git"` to `""`, so neither the whole-string
 * branch nor the global-option collapse ever sees the executable; the positional branch
 * only recognises `push` or `-C <dir> push` directly after it, so `"git" --unknown-opt push`
 * and `"git" -c a=b push` evade classification. Fail closed on the quoted-executable shape
 * instead of guessing what sits between the executable and the push word.
 */
export function hasQuotedGitWordBeforePushWord(cmd, tokens) {
  if (!QUOTED_GIT_WORD_RE.test(cmd)) return false;
  const gitIndex = tokens.findIndex((token) => GIT_EXECUTABLE_TOKEN_RE.test(token));
  return gitIndex !== -1 && tokens.slice(gitIndex + 1).some((token) => PUSH_WORD_TOKEN_RE.test(token));
}

// ---- Ruling 157 (GREP-PUSH-F): the proof that a marker-only push candidate is a plain non-push read or commit -------------
// Moved here from hooks/guard-push-part-1.mjs by C75 E1 (T-PUSHB, PO tile 2026-12-02) so that `commandIsGitPush` itself (lib/git-cmd.mjs), and with it the Codex and Antigravity prefilters and the
// override planner, stop counting a proven plain command as a push candidate. guard-push keeps calling it through the same name. The proof admits a candidate ONLY when the whole
// command is provably one plain `git <commit|grep|log|show|diff|status|...> ...` whose markers are all inert data. Anything not proven keeps the candidate verdict, so an unproven shape can never become a missed push.
//   - one simple command: printable ASCII only, no newline or here-document, no unquoted parenthesis, brace, dollar sign, backtick, `; & | < > # * ? [ ] !`, no unterminated quote; a backslash is data only
//     inside single quotes, and (C75 E1 T-GREP) inside double quotes of `git grep` before a character other than `"`, `\`, `$` or a backtick; words 0 and 1 are the unquoted literals `git` and one
//     of the subcommands, so no global option (`-c`, `--git-dir`) and no alias form is ever admitted;
//   - single quotes hold everything literally; inside double quotes `( ) { }` are literal while `$NAME`, `$( )` and a backtick
//     pair are active: `$NAME` is a plain variable, `${`, `$'`, `$((` and a bare `$` are not proven, and EVERY substitution body
//     must be a plain read (a small allow-list program or `git <read-only subcommand>`, a body charset with no quote, `$`, `;`,
//     `|`, `&`, `<` or `>`) that the classifier (`isPush`, `commandIsGitPush`) does not classify as a push;
//   - `git grep -O` / `--open-files-in-pager` runs a command, so it is never admitted.
// K153 / G11: the read-only object readers (`rev-parse`, `rev-list`, `cat-file`, `ls-tree`) join the set, so a braced revision
// such as `"HEAD^{tree}"` inside double quotes (literal there) is proven a plain read instead of a hidden push target. An unquoted brace, a chain, a pipe and a
// push-classified substitution body still fail. K-32: `add` joins the set, and one leading `--literal-pathspecs` is admitted before the subcommand.
const NON_PUSH_MARKER_SUBCOMMANDS = new Set(["add", "commit", "grep", "log", "show", "diff", "status", "rev-parse", "rev-list", "cat-file", "ls-tree", "diff-tree"]);

const NON_PUSH_BODY_GIT_SUBCOMMANDS = new Set(["merge-base", "rev-parse", "log", "show", "diff", "status", "rev-list", "describe", "ls-files", "symbolic-ref"]);

const NON_PUSH_BODY_PROGRAMS = new Set(["date", "pwd", "whoami", "hostname", "uname", "basename", "dirname", "id"]);

const NON_PUSH_UNQUOTED_RE = /^[A-Za-z0-9_./:@%+,=^~-]$/u;

const NON_PUSH_BODY_RE = /^[A-Za-z0-9_./:@%+,=^~ -]+$/u;

// C75 E1 T-GREP: the revision word (a hex id, `HEAD`, `HEAD~1`, a ref name) an unquoted `^{tree}` may follow.
const GREP_TREE_REVISION_RE = /^[A-Za-z0-9_][A-Za-z0-9_./@~-]*$/u;

function substitutionBodyIsPlain(body, isPush) {
  if (!NON_PUSH_BODY_RE.test(body)) return false;
  const words = body.trim().split(/ +/u);
  if (words[0] === "git") {
    if (!NON_PUSH_BODY_GIT_SUBCOMMANDS.has(words[1] ?? "")) return false;
  } else if (!NON_PUSH_BODY_PROGRAMS.has(words[0])) return false;
  return !isPush(body);
}

// PO decision 2026-11-09 (CGR-08): 29 Critic refusals in one greenfield run. Exactly this one read is admitted unquoted; the whole text must match,
// so a chain, a pipe, a substitution or another brace form still takes the strict path below. Bash and zsh leave a brace with no comma literal.
// C72 W1-H (AC-264): the same read for several operands (`rev-parse A^{tree} B~1^{tree}`): every operand is one revision word ending in exactly `^{tree}`.
const REV_PARSE_TREE_READ_RE = /^git rev-parse(?: [A-Za-z0-9_][A-Za-z0-9_./@~-]*\^\{tree\})+$/u;

/** True when `text` is provably one plain non-push git command whose marker characters are inert; `isPush` is the push classifier applied to substitution bodies. */
export function provenNonPushMarkerCandidate(text, isPush) {
  if (typeof text !== "string" || text === "" || text.length > 4096) return false;
  if (REV_PARSE_TREE_READ_RE.test(text)) return true;
  // C68 D2 (X13): a backslash is literal INSIDE single quotes (the scan below keeps those spans whole); outside them it escapes and stays unproven.
  if (/[^\x20-\x7e\t]/u.test(text)) return false;
  const words = [];
  const bodies = [];
  let literalBackslash = false;
  let treeBrace = false;
  let cur = null;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === " " || ch === "\t") {
      if (cur !== null) words.push(cur);
      cur = null;
      i += 1;
      continue;
    }
    cur ??= { text: "", quoted: false };
    if (ch === "'") {
      const close = text.indexOf("'", i + 1);
      if (close === -1) return false;
      cur.text += text.slice(i + 1, close);
      cur.quoted = true;
      i = close + 1;
    } else if (ch === '"') {
      cur.quoted = true;
      i += 1;
      for (;;) {
        if (i >= text.length) return false;
        const c = text[i];
        if (c === '"') { i += 1; break; }
        if (c === "\\") {
          // C75 E1 T-GREP: in double quotes bash keeps a backslash as a literal character unless it precedes `"`, `\`, `$`, a backtick or a newline; those stay unproven. Admitted for `git grep` only (checked below).
          if (text[i + 1] === undefined || /["\\$`]/u.test(text[i + 1])) return false;
          literalBackslash = true;
          cur.text += c;
          i += 1;
        } else if (c === "`") {
          const close = text.indexOf("`", i + 1);
          if (close === -1) return false;
          bodies.push(text.slice(i + 1, close));
          i = close + 1;
        } else if (c === "$") {
          if (text[i + 1] === "(") {
            const close = text.indexOf(")", i + 2);
            if (close === -1) return false;
            bodies.push(text.slice(i + 2, close));
            i = close + 1;
          } else {
            const name = /^[A-Za-z_][A-Za-z0-9_]*/u.exec(text.slice(i + 1));
            // C72 W1-H (AC-264): a `$` that starts no expansion is data inside double quotes: before a space or the closing quote, or as `$5`, `$?`, `$$`,
            // `$#`, `$@`, `$*`, `$!`, `$-` (a positional or special parameter runs no command). `${`, `$((`, `$'` and every other follower stay unproven.
            const special = /^[0-9?#@*!$-]/u.test(text[i + 1] ?? "");
            if (name === null && !special && text[i + 1] !== " " && text[i + 1] !== '"') return false;
            cur.text += "$";
            i += 1 + (name === null ? (special ? 1 : 0) : name[0].length);
          }
        } else {
          cur.text += c;
          i += 1;
        }
      }
    } else if (ch === "^" && !cur.quoted && GREP_TREE_REVISION_RE.test(cur.text) && /^\^\{tree\}(?:[ \t]|$)/u.test(text.slice(i, i + 8))) {
      // C75 E1 T-GREP: an unquoted `<revision>^{tree}` (bash leaves a brace with no comma literal); admitted for `git grep` only (checked below).
      treeBrace = true;
      cur.text += "^{tree}";
      i += 7;
    } else if (NON_PUSH_UNQUOTED_RE.test(ch)) {
      cur.text += ch;
      i += 1;
    } else return false;
  }
  if (cur !== null) words.push(cur);
  if (words.length < 2 || words[0].quoted || words[0].text !== "git") return false;
  // C68 D2 (X13): one optional `-C <path>` and one optional `--literal-pathspecs` may precede the subcommand, in either order.
  let at = 1;
  for (let step = 0; step < 2; step += 1) {
    const word = words[at];
    if (word === undefined || word.quoted) break;
    if (word.text === "--literal-pathspecs") at += 1;
    else if (word.text === "-C" && words[at + 1] !== undefined && !words[at + 1].text.startsWith("-")) at += 2;
    else break;
  }
  const subcommand = words[at];
  if (subcommand === undefined || subcommand.quoted || !NON_PUSH_MARKER_SUBCOMMANDS.has(subcommand.text)) return false;
  if ((literalBackslash || treeBrace) && subcommand.text !== "grep") return false; // C75 E1 T-GREP: decision S (a backslash in a commit message) and PG-K153-07b/07c (`^{tree}` after another subcommand) are unchanged
  if (words.some((word) => word.text.startsWith("-O") || word.text.startsWith("--open-files-in-pager"))) return false;
  return bodies.every((body) => substitutionBodyIsPlain(body, isPush));
}
