// SPDX-License-Identifier: SUL-1.0

import { GIT_WORD_AT_EXECUTABLE_BOUNDARY_RE, GIT_WORD_RE, READING_POSIX, READING_POWERSHELL, READING_WINDOWS_PATH, hasQuotedGitWordBeforePushWord, normalizeGlobalGitExeOptions, normalizeGlobalGitOptions, provenNonPushMarkerCandidate as provenNonPushMarkerCandidateWith, readAnsiCQuoted, readDoubleQuoted, readSingleQuoted, scanShell } from "./git-cmd-core.mjs";

export { decodeBashAnsiCEscape, normalizeGlobalGitOptions, refMatchesPattern, scanShell, stripQuotedSegments, tokenizeArgv } from "./git-cmd-core.mjs";

// Fail-closed check #2's pattern (GPGL-2): `git`/`git.exe` followed by whitespace and a
// `-`-prefixed token, where the `git` word only counts at a position an executable can
// occupy -- start of the command, or directly after whitespace, a shell operator (`;`,
// `&`, `|`, `(` which also covers `$(`, or a backtick), a quote, or a path separator
// (`/`, `\`). A bare `\b` boundary is not enough: it also holds between `-` and `g`, so
// the `git` inside `--no-git` (or `.git`, `=git`, `xgit`) read as an executable and a
// `gitleaks detect --no-git --redact` call was routed to the push gate as ambiguous.
const GIT_EXECUTABLE_THEN_OPTION_RE = /(?:^|[\s;&|(`'"/\\])git(?:\.exe)?\b\s+-\S/iu;

// ---- the fail-closed marker rule (PO decision Q12 option B, narrowed by decisions J and X, extended by S) ---------
//
// Why a rule on markers and not a model of what the shell will run: every shape-specific check this file used to
// carry (a `$(` here, a quoted substitution there, an escaped terminator, a brace list) was a deny-list entry for one
// way a shell can spell the push word, and the list never converged -- each Critic round found the next spelling.
// The marker rule inverts it: a text is plain until proven otherwise.

// Marker characters. `$` (every expansion form, PowerShell variables, `$"..."` locale quoting), a backtick
// (substitution, the PowerShell escape), `{` (parameter and brace expansion) and `(` `)` (substitution, subshell,
// PowerShell grouping) each let a shell spell the push word at run time. A non-ASCII quote character (U+2018 to
// U+201F) is a string delimiter to PowerShell and an ordinary character to every other reading, so what it encloses
// cannot be located with certainty. Written as escapes so this file stays ASCII. `<<` (here-document, `<<-`, the
// `<<<` here-string) is NOT in this list: since decision X it is a marker only when a shell or interpreter receives
// it (`hasShellHeredocReceiver`).
const FAIL_CLOSED_MARKER_RE = /[$`{()]|[\u2018-\u201F]/u;

// A nested shell invocation: the quoted string after the flag is a whole second command line that this file's view
// blanks as quoted prose (`bash -c 'git --no-pager push'`). `bash|sh|dash|zsh|ksh|csh|tcsh|fish|ash` with a `-c`
// flag word (`-c`, `-lc`, `-ic`), `cmd`/`cmd.exe` with `/c` or `/k`, `pwsh|powershell` with `-c`/`-Command`. Up to eight
// words, none of them a command separator, may sit between the shell word and the flag. `ssh` is not a shell word here
// (it is routed by the wrapper branch of `classifyPush`).
const NESTED_POSIX_SHELL_RE =
  /(?:^|[\s;&|(`'"/\\])(?:ba|z|da|k|c|fi|tc|a)?sh(?:\.exe)?(?:\s+[^\s;&|]+){0,8}?\s+-[A-Za-z]*c[A-Za-z]*(?![\w-])/iu;

const NESTED_WINDOWS_SHELL_RE =
  /(?:^|[\s;&|(`'"/\\])(?:cmd(?:\.exe)?(?:\s+[^\s;&|]+){0,8}?\s+\/[ck]|(?:pwsh|powershell)(?:\.exe)?(?:\s+[^\s;&|]+){0,8}?\s+-c[A-Za-z]*)(?![\w-])/iu;

// Decision J: a backslash is NOT a marker when it only occurs inside a path token, where it separates path segments and
// has no quoting or escape function. A path token is a WHOLE word (preceded by whitespace or the start of the text,
// followed by whitespace, `;` `&` `|` or the end), and only made of segment characters, so nothing that could act as an
// escape or a quote hides inside it:
//   - a drive path `X:\seg\seg`, unquoted, single-quoted or double-quoted (a quoted one may hold spaces);
//   - a relative path `seg\seg\seg`, unquoted, single-quoted or double-quoted;
//   - a drive path ending in a backslash: unquoted when whitespace or the end follows (`-C C:\repo\ status`), single-quoted
//     always (`'C:\repo\'`), double-quoted only when the closing quote is the last non-blank text of the command (`"C:\repo\"`
//     -- a shell may read that `\"` as an escaped quote, which is harmless only when nothing follows it; the tolerance of
//     `readDoubleQuoted`).
// Anything else with a backslash -- an escaped letter in a word (`pu\sh`), a backslash next to a quote, a doubled backslash,
// a backslash before a newline, a path glued to a quote or an operator -- stays a marker. A path-shaped word such as `pu\sh`
// is exempt from the MARKER, not from detection: the unmarked classification below reads it under all three readings and
// still sees `push`. Decision S: a backslash adjacent to a quote inside a double-quoted span that is not a path token
// (`"say \"hi\""`) is a marker, an accepted false positive; write commit messages with single quotes.
const PATH_SEGMENT = String.raw`[A-Za-z0-9_.@+~-]+`;

const PATH_SEGMENT_QUOTED = String.raw`[A-Za-z0-9_.@+~ -]+`;

const DRIVE_ROOT = String.raw`[A-Za-z]:\\`;

const PATH_TOKEN_END = String.raw`(?=[\s;&|]|$)`;

const PATH_TOKEN_RE = new RegExp(
  [
    // unquoted drive path, last character a path character
    String.raw`(?<!\S)${DRIVE_ROOT}(?:${PATH_SEGMENT}\\)*${PATH_SEGMENT}${PATH_TOKEN_END}`,
    // unquoted drive path ending in a backslash, a space or tab (or the end) after it
    String.raw`(?<!\S)${DRIVE_ROOT}(?:${PATH_SEGMENT}\\)*(?=[ \t]|$)`,
    // unquoted relative path
    String.raw`(?<!\S)${PATH_SEGMENT}(?:\\${PATH_SEGMENT})+${PATH_TOKEN_END}`,
    // single-quoted drive path (a trailing backslash is literal in every shell) or relative path
    String.raw`(?<!\S)'(?:${DRIVE_ROOT}(?:${PATH_SEGMENT_QUOTED}\\)*(?:${PATH_SEGMENT_QUOTED})?|${PATH_SEGMENT_QUOTED}(?:\\${PATH_SEGMENT_QUOTED})+)'${PATH_TOKEN_END}`,
    // double-quoted drive path or relative path, last character a path character
    String.raw`(?<!\S)"(?:${DRIVE_ROOT}(?:${PATH_SEGMENT_QUOTED}\\)*${PATH_SEGMENT_QUOTED}|${PATH_SEGMENT_QUOTED}(?:\\${PATH_SEGMENT_QUOTED})+)"${PATH_TOKEN_END}`,
    // double-quoted drive path ending in a backslash, the closing quote the last non-blank text of the command
    String.raw`(?<!\S)"${DRIVE_ROOT}(?:${PATH_SEGMENT_QUOTED}\\)*"(?=\s*$)`,
  ].join("|"),
  "gu",
);

/** True when `cmd` still holds a backslash after every path token (decision J) is taken out of it. */
function hasBackslashOutsidePathTokens(cmd) {
  return cmd.includes("\\") && cmd.replace(PATH_TOKEN_RE, " ").includes("\\");
}

// ---- brace expansion (PO decision S: a git word formed by brace expansion counts) ----------------------------------
// Bash expands an unquoted `{a,b}` list or `{x..y}` sequence before every other expansion, so `{git,push}` and `g{i..i}t`
// spell the git word without it ever appearing as a token. Only what the git-word test needs is modelled: comma lists
// (nested ones too) and single-character `{a..z}` sequences. A word that would expand to more than
// BRACE_EXPANSION_CAP alternatives, or that is longer than BRACE_WORD_MAX_LENGTH, is treated as if it spelled the git
// word: the safe direction.
const BRACE_EXPANSION_CAP = 256;

const BRACE_WORD_MAX_LENGTH = 4096;

/** The characters of a single-character range such as `a..e`, ascending or descending. */
function singleCharacterRange(from, to) {
  const first = from.codePointAt(0);
  const last = to.codePointAt(0);
  const step = first <= last ? 1 : -1;
  const characters = [];
  for (let code = first; ; code += step) {
    characters.push(String.fromCodePoint(code));
    if (code === last) return characters;
  }
}

/** The first expandable brace group of `text` (a comma list or a single-character range), or null. */
function findBraceGroup(text) {
  for (let open = text.indexOf("{"); open !== -1; open = text.indexOf("{", open + 1)) {
    let depth = 0;
    let close = -1;
    const commas = [];
    for (let i = open; i < text.length; i += 1) {
      const ch = text[i];
      if (ch === "{") depth += 1;
      else if (ch === "}") {
        depth -= 1;
        if (depth === 0) {
          close = i;
          break;
        }
      } else if (ch === "," && depth === 1) commas.push(i);
    }
    if (close === -1) continue;
    let alternatives = null;
    if (commas.length > 0) {
      alternatives = [];
      let from = open + 1;
      for (const comma of commas) {
        alternatives.push(text.slice(from, comma));
        from = comma + 1;
      }
      alternatives.push(text.slice(from, close));
    } else {
      const range = /^([A-Za-z0-9])\.\.([A-Za-z0-9])$/u.exec(text.slice(open + 1, close));
      if (range !== null) alternatives = singleCharacterRange(range[1], range[2]);
    }
    if (alternatives !== null) return { open, close, alternatives };
  }
  return null;
}

/** Every brace expansion of one word, or null when there would be more than BRACE_EXPANSION_CAP. */
function expandBraceWord(word) {
  const done = [];
  const pending = [word];
  while (pending.length > 0) {
    const text = pending.pop();
    const group = findBraceGroup(text);
    if (group === null) done.push(text);
    else {
      for (const alternative of group.alternatives) {
        pending.push(`${text.slice(0, group.open)}${alternative}${text.slice(group.close + 1)}`);
      }
    }
    if (done.length + pending.length > BRACE_EXPANSION_CAP) return null;
  }
  return done;
}

/**
 * True when `text` spells a git word, as written or once the shell has removed its quotes and escapes (F1: `g"i"t`,
 * `g''it` and `g\it` are the word `git`). The dequoted view is read under all three readings of a backslash; a quoted part
 * that holds structural characters is blanked in it, so prose such as `echo "git push"` still names no git word through it.
 */
function spellsGitWord(text) {
  if (GIT_WORD_AT_EXECUTABLE_BOUNDARY_RE.test(text)) return true;
  return [READING_POSIX, READING_WINDOWS_PATH, READING_POWERSHELL].some((reading) =>
    GIT_WORD_AT_EXECUTABLE_BOUNDARY_RE.test(scanShell(text, reading).view),
  );
}

/**
 * The words of `cmd` split at unquoted whitespace and `;` `&` `|` `(` `)` `<` `>`, each kept as WRITTEN (quotes and
 * backslashes included): bash performs brace expansion before it removes quotes, so the alternatives of a brace group
 * have to be read from the raw word. A quoted part is skipped as a whole, so `{g"i"t," -c x",push}` stays one word; an
 * unterminated quote runs to the end of the text. A comment is no word and holds no quote, and the body of a here-document is a
 * text of its own (its words are split apart from the text around it), the regions `scanShell` reports.
 */
function splitRawWords(cmd) {
  const { regions } = scanShell(cmd);
  const words = [];
  let word = "";
  let i = 0;
  let nextRegion = 0;
  while (i < cmd.length) {
    const ch = cmd[i];
    while (nextRegion < regions.length && regions[nextRegion].end <= i) nextRegion += 1;
    const region = regions[nextRegion];
    if (region !== undefined && region.start === i) {
      if (word !== "") words.push(word);
      word = "";
      if (region.kind === "heredoc-body") for (const bodyWord of splitRawWords(cmd.slice(region.start, region.end))) words.push(bodyWord);
      i = region.end;
      continue;
    }
    if (/[\s;&|()<>]/u.test(ch)) {
      if (word !== "") words.push(word);
      word = "";
      i += 1;
      continue;
    }
    let span = null;
    let open = i;
    if (ch === "\\") {
      word += cmd.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (ch === "$" && cmd[i + 1] === "'") {
      open = i + 1;
      span = readAnsiCQuoted(cmd, open);
    } else if (ch === "'") span = readSingleQuoted(cmd, i);
    else if (ch === '"') span = readDoubleQuoted(cmd, i);
    if (span === null) {
      word += ch;
      i += 1;
      continue;
    }
    const stop = span.end === -1 ? cmd.length : span.end + 1;
    word += cmd.slice(i, stop);
    i = stop;
  }
  if (word !== "") words.push(word);
  return words;
}

/**
 * True when `cmd` holds a git word: `git`/`git.exe` at an executable boundary (GIT_WORD_AT_EXECUTABLE_BOUNDARY_RE),
 * written out, spelled with quotes or escapes that the shell removes (F1), or formed by brace expansion of one word of the
 * text, where every alternative is read as written and after quote removal (F2: `{g"i"t,push}`, `{"g"it,push}`).
 */
function hasGitWord(cmd) {
  if (spellsGitWord(cmd)) return true;
  // PowerShell reads a backtick before a word character as that character (g`it is git): drop it, then test again.
  if (cmd.includes("`") && spellsGitWord(cmd.replace(/`(?=\w)/gu, ""))) return true;
  if (!cmd.includes("{")) return false;
  for (const word of splitRawWords(cmd)) {
    if (!word.includes("{")) continue;
    if (word.length > BRACE_WORD_MAX_LENGTH) return true;
    const expansions = expandBraceWord(word);
    if (expansions === null || expansions.some(spellsGitWord)) return true;
  }
  return false;
}

// ---- here-document receivers (PO decision X) ---------------------------------------------------------------------
// `<<` (a here-document, `<<-`, the `<<<` here-string) hands text to a command. When that command is a shell or
// interpreter the text is a program it runs, so the operator is a fail-closed marker; when it is anything else
// (`git commit -F - <<EOF`, `cat <<EOF > notes.txt`) the text is data and the operator marks nothing. Every other marker
// still decides on the whole text, a here-document body included (an unquoted delimiter is expanded by the shell).
//
// The receiver is read from the detection view of `scanShell` (structure kept, quoted prose blanked), under all three
// readings of a backslash. The view is cut into units at a newline, `;`, `&&`, `||` and a lone `&`, but NOT at a pipe:
// a unit is a whole pipeline, so `cat <<EOF | sh` (the body is forwarded to a shell) is a shell receiver. A unit that
// holds `<<` is a shell receiver when ANY of its words names a shell or interpreter, so the receiver is found through a
// path, a `.exe` or version suffix and a wrapper word (`/usr/bin/env bash`, `sudo python3.11`, `exec sh`); a word with a
// glob character that could expand to such a name (`/bin/ba?h`) counts as well. Two more shapes forward the text to a
// command this view cannot name and fail closed: a compound command's closer (`... done <<EOF` feeds every command in
// the loop) and the `.` builtin in command position. The price is a spurious gate run for a data here-document in a unit
// that also names such a word (`git add -- node <<EOF`) or whose body holds a `<<` line next to a shell word: the safe
// direction. Decision AF extends the list with command RUNNERS (`hasRunnerHeredocReceiver`, below): xargs, at, batch, ed,
// ex, sqlite3, php, lua and `awk -f -`. Still NOT covered, because the decisions list receivers and do not model every
// command that runs text from standard input: see the header of `commandIsGitPush`.
const HEREDOC_RECEIVER_NAMES = new Set([
  "sh", "bash", "zsh", "ksh", "dash", "ash", "fish", "csh", "tcsh",
  "node", "nodejs", "python", "py", "perl", "ruby",
  "pwsh", "powershell", "cmd", "eval", "ssh",
  "source", "exec",
]);

const HEREDOC_COMPOUND_CLOSERS = new Set(["done", "fi", "esac"]);

// Decision AF: command RUNNERS, commands that execute their standard input as commands or as a program that can run
// commands. xargs appends the words it reads to its own argv and runs the result; at and batch hand the text to a shell as a
// job script; ed and ex run `!command`; sqlite3 runs `.shell`; php and lua read a program that shells out. `luajit` is lua
// under its other name. awk is a runner only when its PROGRAM comes from standard input (`awk -f -`): see `unitHasAwkStdinProgram`.
const HEREDOC_RUNNER_NAMES = new Set(["xargs", "at", "batch", "ed", "ex", "sqlite3", "php", "lua", "luajit"]);

const HEREDOC_AWK_NAMES = new Set(["awk", "gawk", "mawk", "nawk"]);

// The program-file options of awk (`-f`, and gawk's `-E` / `--exec` / `--file`) and the words that name standard input.
const AWK_PROGRAM_FILE_OPTIONS = new Set(["-f", "-E", "--file", "--exec"]);

const STDIN_FILE_WORD_RE = /^(?:-|\/dev\/stdin|\/dev\/fd\/0|\/proc\/self\/fd\/0)$/u;

const AWK_STDIN_PROGRAM_OPTION_RE = /^(?:-[fE]|--file=|--exec=)(?:-|\/dev\/stdin|\/dev\/fd\/0|\/proc\/self\/fd\/0)$/u;

// Probes a glob word is tested against: every receiver name, its `.exe` spelling, and a versioned python.
const HEREDOC_GLOB_PROBES = [...HEREDOC_RECEIVER_NAMES, "python3"].flatMap((name) => [name, `${name}.exe`]);

const HEREDOC_RUNNER_GLOB_PROBES = [...HEREDOC_RUNNER_NAMES, ...HEREDOC_AWK_NAMES].flatMap((name) => [name, `${name}.exe`]);

const HEREDOC_UNIT_SEPARATOR_RE = /\n|;|&&|\|\||(?<![<>|&])&(?!>)/u;

const HEREDOC_WORD_SPLIT_RE = /[\s|<>&]+/u;

/** True when a glob word (`*`, `?`, `[...]`) could expand to one of `probes`; unreadable globs answer true. */
function globCouldName(base, probes) {
  const source = base
    .replace(/[.+^${}()|\\]/gu, "\\$&")
    .replace(/\[[^\]]*\]/gu, ".")
    .replace(/[[\]]/gu, "\\$&")
    .replace(/\*/gu, ".*")
    .replace(/\?/gu, ".");
  try {
    const re = new RegExp(`^${source}$`, "u");
    return probes.some((probe) => re.test(probe));
  } catch {
    return true;
  }
}

/** The lowercase basename of one word of a command, quotes removed and a `.exe` suffix dropped (a quoted path stays one word). */
function heredocWordBase(word) {
  const unquoted = word.replace(/['"‘-‟]/gu, "");
  return unquoted.slice(Math.max(unquoted.lastIndexOf("/"), unquoted.lastIndexOf("\\")) + 1).toLowerCase().replace(/\.exe$/u, "");
}

/** True when `base` is in `names`, also without a trailing version (`python3.11`, `lua5.4`, `php8.2`). */
function baseIsNamed(base, names) {
  return names.has(base) || names.has(base.replace(/[0-9][0-9.]*$/u, ""));
}

/** True when one word of a command names a shell or interpreter (see the block comment above). */
function isHeredocReceiverWord(word) {
  const base = heredocWordBase(word);
  if (base === "") return false;
  if (baseIsNamed(base, HEREDOC_RECEIVER_NAMES)) return true;
  return /[*?[]/u.test(base) && globCouldName(base, HEREDOC_GLOB_PROBES);
}

/** True when one word of a command names a command runner of decision AF (xargs, at, ed, sqlite3, ...). */
function isHeredocRunnerWord(word) {
  const base = heredocWordBase(word);
  if (base === "") return false;
  if (baseIsNamed(base, HEREDOC_RUNNER_NAMES)) return true;
  return /[*?[]/u.test(base) && globCouldName(base, HEREDOC_RUNNER_GLOB_PROBES);
}

/** True when one word of a command names awk (or a glob that could): decision AF reads its program from `-f -` only. */
function isHeredocAwkWord(word) {
  const base = heredocWordBase(word);
  if (base === "") return false;
  if (baseIsNamed(base, HEREDOC_AWK_NAMES)) return true;
  return /[*?[]/u.test(base) && globCouldName(base, HEREDOC_RUNNER_GLOB_PROBES);
}

/** True when the words of a unit pass awk its PROGRAM on standard input: `-f -`, `-f /dev/stdin`, `-f-`, `--file=-`, ... */
function unitHasAwkStdinProgram(words) {
  const plain = words.map((word) => word.replace(/['"‘-‟]/gu, ""));
  return plain.some(
    (word, index) =>
      AWK_STDIN_PROGRAM_OPTION_RE.test(word) ||
      (AWK_PROGRAM_FILE_OPTIONS.has(word) && STDIN_FILE_WORD_RE.test(plain[index + 1] ?? "")),
  );
}

// F3: a pipe at the end of a line continues the pipeline on the next command line, and a here-document body is read right
// after the line that opened it. So in `cat <<EOF |` / body / `EOF` / `sh` the receiver stands AFTER the body. The bodies
// of the closed here-documents are therefore folded out of a second reading of the view, and a newline that follows a
// trailing pipe is not a cut. (A newline after a trailing `&&` or `||` needs no such rule: those operators are cuts of the
// unit on their own, and what follows them is not fed by the here-document.) The unfolded view is still read as before,
// so the folded reading only ever ADDS a receiver. A here-document whose terminator line cannot be found, opened on a
// line that ends in a pipe, takes the whole remaining text into its unit: the safe direction.
const HEREDOC_OPENER_RE = /(?<!<)<<(?!<)-?[ \t]*([^\s;&|<>()]+)/gu;

const TRAILING_PIPE_RE = /\|&?[ \t]*$/u;

const PIPE_LINE_CONTINUATION_RE = /(\|&?)[ \t]*(?:\n[ \t]*)+/gu;

/** `text` without the bodies (and terminator lines) of its here-documents; the opener lines stay. */
function foldHeredocBodies(text) {
  const lines = text.split("\n");
  const kept = [];
  for (let i = 0; i < lines.length; i += 1) {
    kept.push(lines[i]);
    for (const opener of lines[i].matchAll(HEREDOC_OPENER_RE)) {
      const terminator = lines.findIndex((line, index) => index > i && line.trim() === opener[1]);
      if (terminator === -1) {
        if (TRAILING_PIPE_RE.test(lines[i])) {
          kept[kept.length - 1] = `${lines[i]} ${lines.slice(i + 1).join(" ")}`;
          i = lines.length;
        }
        break;
      }
      i = terminator;
    }
  }
  return kept.join("\n");
}

/** True when one unit of the view (see the block comment above) hands a `<<` text to a shell or interpreter. */
function unitHasShellHeredocReceiver(unit) {
  if (!unit.includes("<<")) return false;
  const words = unit.split(HEREDOC_WORD_SPLIT_RE).filter((word) => word !== "");
  if (words.length > 0 && (words[0] === "." || HEREDOC_COMPOUND_CLOSERS.has(words[0]))) return true;
  return words.some(isHeredocReceiverWord);
}

// vi and vim run as the line editor `ex` (they read ex commands, `!command` included, from standard input) when an ex-mode
// option stands among their leading options: `-e`, `-E`, or a cluster holding one (`-es`, `-Es`); `-e`/`-E` with a separate `-s`
// is the same thing. Without it (`vim <<EOF`) they are not receivers.
const HEREDOC_VI_NAMES = new Set(["vi", "vim"]);

const VI_EX_MODE_OPTION_RE = /^-[a-zA-Z]*[eE][a-zA-Z]*$/u;

/** True when a word of the unit names vi or vim and an ex-mode option follows it among its leading options. */
function unitHasViExModeReceiver(words) {
  for (let i = 0; i < words.length; i += 1) {
    if (!baseIsNamed(heredocWordBase(words[i]), HEREDOC_VI_NAMES)) continue;
    for (let j = i + 1; j < words.length; j += 1) {
      const option = words[j].replace(/['"‘-‟]/gu, "");
      if (!option.startsWith("-")) break;
      if (VI_EX_MODE_OPTION_RE.test(option)) return true;
    }
  }
  return false;
}

/**
 * True when one unit of the view hands a `<<` text to a command runner (PO decision AF): a word naming xargs, at, batch, ed,
 * ex, sqlite3, php or lua, vi or vim with an ex-mode option (`-e`, `-E`, `-es`, `-Es`, see `unitHasViExModeReceiver`), or awk with its program on standard input (`awk -f -`). Like the shell test, ANY word of the unit
 * counts, so a path, a `.exe` or version suffix, a wrapper word (`sudo xargs`) and a glob that could expand to a runner are
 * found as well; `awk NF <<EOF` (the here-document is awk's INPUT) is not a runner.
 */
function unitHasRunnerHeredocReceiver(unit) {
  if (!unit.includes("<<")) return false;
  const words = unit.split(HEREDOC_WORD_SPLIT_RE).filter((word) => word !== "");
  if (words.some(isHeredocRunnerWord)) return true;
  if (unitHasViExModeReceiver(words)) return true;
  return words.some(isHeredocAwkWord) && unitHasAwkStdinProgram(words);
}

/** True when some unit of `cmd`, in the plain view or with its closed here-document bodies folded out, passes `unitTest`. */
function hasHeredocReceiver(cmd, unitTest) {
  if (!cmd.includes("<<")) return false;
  for (const reading of [READING_POSIX, READING_WINDOWS_PATH, READING_POWERSHELL]) {
    // F4: the receiver view keeps a quoted path (`"/c/Program Files/git/bin/bash"`) as one readable word.
    const view = scanShell(cmd, reading, true).view;
    const folded = foldHeredocBodies(view).replace(PIPE_LINE_CONTINUATION_RE, "$1 ");
    for (const text of [view, folded]) {
      if (text.split(HEREDOC_UNIT_SEPARATOR_RE).some(unitTest)) return true;
    }
  }
  return false;
}

/** True when `cmd` hands a `<<` text to a shell or interpreter (PO decision X). */
function hasShellHeredocReceiver(cmd) {
  return hasHeredocReceiver(cmd, unitHasShellHeredocReceiver);
}

/** True when `cmd` hands a `<<` text to a command runner (PO decision AF; see `unitHasRunnerHeredocReceiver`). */
function hasRunnerHeredocReceiver(cmd) {
  return hasHeredocReceiver(cmd, unitHasRunnerHeredocReceiver);
}

/**
 * True when `cmd` holds a `git` word a command runner could execute (decision AF). The body of a runner's here-document is
 * a program in a language of its own (`ed`: `!git push`, sqlite3: `.shell git push`, lua: `os.execute"git push"`), so the
 * word is not required to stand at a shell executable boundary: it is `git` as a word anywhere, written out or once the
 * shell has removed quotes and escapes (`!g''it`), or the boundary-anchored git word of the marker rule (`hasGitWord`: a
 * brace-expanded `{git,push}`).
 */
function hasRunnerGitWord(cmd) {
  if (GIT_WORD_RE.test(cmd) || hasGitWord(cmd)) return true;
  return [READING_POSIX, READING_WINDOWS_PATH, READING_POWERSHELL].some((reading) => GIT_WORD_RE.test(scanShell(cmd, reading).view));
}

/** True when `cmd` carries a fail-closed marker (see `commandIsGitPush`). */
export function hasFailClosedMarker(cmd) {
  return (
    FAIL_CLOSED_MARKER_RE.test(cmd) ||
    NESTED_POSIX_SHELL_RE.test(cmd) ||
    NESTED_WINDOWS_SHELL_RE.test(cmd) ||
    hasBackslashOutsidePathTokens(cmd) ||
    hasShellHeredocReceiver(cmd) ||
    hasExecutedPowerShellHereString(cmd)
  );
}

// A PowerShell here-string opener (`@"` or `@'` ending its line) in a text that also names Invoke-Expression / iex: the body
// is a program that is executed. A here-string used as data (`| Set-Content a.txt`) names no executor and stays plain.
const POWERSHELL_HERE_STRING_OPENER_RE = /@["'][ \t]*\r?\n/u;

const POWERSHELL_EXPRESSION_EXECUTOR_RE = /(?:^|[\s;&|(`'"])(?:iex|Invoke-Expression)(?![\w-])/iu;

function hasExecutedPowerShellHereString(cmd) {
  return POWERSHELL_HERE_STRING_OPENER_RE.test(cmd) && POWERSHELL_EXPRESSION_EXECUTOR_RE.test(cmd);
}

// ---- M6A: narrow literal/data routing proof; reader admission remains separate --------
// Rejected Ruling 157 grants no quoted-substitution exemption. Prove raw lexical
// boundaries and operand roles here, never caller argv or stripped quoted spans.
const LITERAL_READ_MAX_LENGTH = 4096;

const LITERAL_PATTERN_MAX_LENGTH = 2048;

const LITERAL_RG_FLAGS = new Set([
  "-n", "--line-number", "-S", "--smart-case", "-i", "--ignore-case",
  "-s", "--case-sensitive", "-F", "--fixed-strings", "-w", "--word-regexp",
  "-x", "--line-regexp", "-l", "--files-with-matches", "-L",
  "--files-without-match", "--no-messages", "-o", "--only-matching",
]);

/** Only complete ordinary single-quoted patterns may contain marker data. */
function literalReadMarkersAreData(cmd) {
  if (cmd.length > LITERAL_READ_MAX_LENGTH || /[^\x20-\x7e\t]/u.test(cmd)) return false;
  if (/^[ \t]*git[ \t]+rev-parse[ \t]+HEAD[ \t]+HEAD\^\{tree\}[ \t]*$/u.test(cmd)) return true;
  const tokens = [];
  for (let index = 0; index < cmd.length;) {
    if (cmd[index] === " " || cmd[index] === "\t") { index += 1; continue; }
    const quoted = cmd[index] === "'";
    let value;
    if (quoted) {
      const close = cmd.indexOf("'", index + 1);
      if (close === -1) return false;
      value = cmd.slice(index + 1, close);
      if (!value || value.length > LITERAL_PATTERN_MAX_LENGTH || value.includes("\\")) return false;
      index = close + 1;
      // Adjacent quoted/unquoted fragments and escaped delimiters are unproven.
      if (index < cmd.length && cmd[index] !== " " && cmd[index] !== "\t") return false;
    } else {
      const begin = index;
      while (index < cmd.length && cmd[index] !== " " && cmd[index] !== "\t") index += 1;
      value = cmd.slice(begin, index);
      if (!/^[A-Za-z0-9_./:@%+,=^~-]+$/u.test(value)) return false;
    }
    tokens.push({ value, quoted });
  }
  if (tokens.length < 2 || tokens[0].quoted || tokens[0].value !== "rg") return false;
  let patternSeen = false;
  let paths = 0;
  let afterDashDash = false;
  const seen = new Set();
  for (let index = 1; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (!afterDashDash && !token.quoted && token.value === "--") {
      if (!patternSeen) return false;
      afterDashDash = true;
      continue;
    }
    if (!afterDashDash && !token.quoted && token.value.startsWith("-")) {
      if (seen.has(token.value)) return false;
      seen.add(token.value);
      if (LITERAL_RG_FLAGS.has(token.value)) continue;
      if (token.value !== "-e" && token.value !== "--regexp") return false;
      if (patternSeen || !tokens[index + 1]?.quoted) return false;
      patternSeen = true;
      index += 1;
      continue;
    }
    if (!patternSeen) {
      if (!token.quoted || token.value.startsWith("-")) return false;
      patternSeen = true;
    } else {
      // Quotes in options, executables and paths never earn the pattern exemption.
      if (token.quoted || token.value.startsWith("-")) return false;
      paths += 1;
    }
  }
  // The existing read grammar independently checks these physical public paths,
  // host rg configuration, readiness and scope. This is routing proof only.
  return patternSeen && paths > 0;
}

const READ_ONLY_GH_API_BOOL_FLAGS = new Set(["-i", "--include", "--paginate", "--silent", "--slurp", "--verbose"]);
const READ_ONLY_GH_API_VALUE_FLAGS = new Set(["-q", "--jq", "-t", "--template", "-H", "--header", "--hostname", "--cache", "-p", "--preview", "-X", "--method"]);

/** C110-CX109-4: single plain read-only `gh api` (GET only, no body/mutation flags, no backslash/substitution/shell operator) whose single-quoted `--jq`/`--template` holds inert markers beside a `/git/` API path. */
function provenReadOnlyGhApi(cmd) {
  if (typeof cmd !== "string" || cmd === "" || cmd.length > LITERAL_READ_MAX_LENGTH || /[^\x20-\x7e\t]/u.test(cmd) || cmd.includes("\\")) return false;
  const tokens = [];
  for (let index = 0; index < cmd.length;) {
    if (cmd[index] === " " || cmd[index] === "\t") { index += 1; continue; }
    const quoted = cmd[index] === "'";
    let value;
    if (quoted) {
      const close = cmd.indexOf("'", index + 1);
      if (close === -1) return false;
      value = cmd.slice(index + 1, close);
      if (value.length > LITERAL_PATTERN_MAX_LENGTH) return false;
      index = close + 1;
      if (index < cmd.length && cmd[index] !== " " && cmd[index] !== "\t") return false;
    } else {
      const begin = index;
      while (index < cmd.length && cmd[index] !== " " && cmd[index] !== "\t") index += 1;
      value = cmd.slice(begin, index);
      if (!/^[A-Za-z0-9_./:@%+,=^~-]+$/u.test(value)) return false;
    }
    tokens.push({ value, quoted });
  }
  if (tokens.length < 3 || tokens[0].quoted || !/^(?:gh|gh\.exe)$/iu.test(tokens[0].value) || tokens[1].quoted || tokens[1].value !== "api") return false;
  let endpoints = 0;
  for (let index = 2; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (!token.quoted && token.value.startsWith("-")) {
      if (READ_ONLY_GH_API_BOOL_FLAGS.has(token.value)) continue;
      if (READ_ONLY_GH_API_VALUE_FLAGS.has(token.value)) {
        const next = tokens[index + 1];
        if (next === undefined) return false;
        if ((token.value === "-X" || token.value === "--method") && next.value.toUpperCase() !== "GET") return false;
        index += 1;
        continue;
      }
      return false;
    }
    if (token.value.startsWith("-") || token.value.startsWith("@") || /^\/?graphql(?:[?#]|$)/iu.test(token.value)) return false;
    if (token.quoted && !/^[A-Za-z0-9_./:@%+,=?&~-]+$/u.test(token.value)) return false;
    endpoints += 1;
  }
  return endpoints === 1;
}

// ---- GITCLS-F: a command line handed to a shell by `env -S` or by the ex bang of an editor --------------------------
// Two shapes run a command that is a QUOTED word of the text, so the detection view blanks it as prose (`env -S ''`) and no
// rule above sees a push spelled inside it:
//   - `env -S <string>`, `env -S<string>`, `env -iS <string>`, `env --split-string[=]<string>` (and every unambiguous
//     abbreviation of the long option): env splits its single argument into the argv of the command it runs;
//   - `vi|vim|nvim|view|ex` with `-c <cmd>`, `-c<cmd>`, a cluster ending in `c` (`-nc <cmd>`), `--cmd <cmd>` or `+<cmd>`: the
//     editor runs `<cmd>` as an ex command, and a `!` in it hands the rest to the shell (`:!git push`, `:silent !git push`).
// The payload (for the editor: the text after the first `!`, which for a payload that starts with `!` or `:!` is the shell
// command and for `:set x | !git push` or `:r !git push` still holds it) is classified by this file's own rule, recursively,
// so it keeps every marker and fail-closed check: a payload with an unterminated quote, a `$`, a backslash or a nested
// `bash -c` next to a git word is a candidate. A payload nested deeper than INNER_COMMAND_MAX_DEPTH is a candidate too.
// The `env` and editor words are found at ANY word position (a wrapper word such as `sudo` may stand before them), and
// every option-looking word after an `env` word is read, not only the options env itself knows: stopping at a guessed end
// of env's options would turn a wrong guess into a missed push, whereas reading on only costs a spurious classification
// of a word that follows an `-S` of some other command (`env git log -S 'git push'`), the safe direction.
const INNER_COMMAND_MAX_DEPTH = 8;

const BANG_EDITOR_NAMES = new Set(["vi", "vim", "nvim", "view", "ex"]);

const ENV_SPLIT_STRING_OPTION = "--split-string";

// A short option word of env holding `S`: `-S`, `-iS`, `-S<string>`; group 1 is the text after the first `S`.
const ENV_SPLIT_SHORT_RE = /^-[A-Za-z0-9]*?S([\s\S]*)$/u;

const BANG_EDITOR_CMD_CLUSTER_RE = /^-[A-Za-z]*c$/u;

const BANG_EDITOR_CMD_ATTACHED_RE = /^-c([\s\S]+)$/u;

/** A word of `scanShell` with a glued leading command (`echo;vim`, `x&&env`) cut off: operators stay glued to words there. */
function wordAfterOperator(word) {
  return word.replace(/^[\s\S]*[;&|(`]/u, "");
}

/**
 * The command lines handed to a shell by every `env -S` / `--split-string` found among `words` (see the block comment above).
 * For each string two texts are returned: the string alone, and the string followed by the words that come after it (GITCLS-F2,
 * ruling 48): `env` runs the tokens of the string and then the operands after it as the rest of one argv, so
 * `env -Sgit push origin main` runs `git push origin main` although the string alone is `git`. The operand words are read to the
 * end of `words`, not up to a guessed end of env's own command (the same safe direction as the option reading above); the texts
 * are de-duplicated so that two `env` words reading the same string cost one classification, not two.
 */
function envSplitStringPayloads(words) {
  const payloads = new Set();
  const add = (text, operandsFrom) => {
    payloads.add(text);
    if (operandsFrom < words.length) payloads.add([text, ...words.slice(operandsFrom)].join(" "));
  };
  for (let i = 0; i < words.length; i += 1) {
    if (heredocWordBase(wordAfterOperator(words[i])) !== "env") continue;
    for (let j = i + 1; j < words.length; j += 1) {
      const word = words[j];
      if (word.startsWith("--")) {
        const equals = word.indexOf("=");
        const name = equals === -1 ? word : word.slice(0, equals);
        if (name.length < 3 || !ENV_SPLIT_STRING_OPTION.startsWith(name)) continue;
        if (equals !== -1) add(word.slice(equals + 1), j + 1);
        else if (j + 1 < words.length) add(words[j + 1], j + 2);
        continue;
      }
      const cluster = ENV_SPLIT_SHORT_RE.exec(word);
      if (cluster === null) continue;
      if (cluster[1] !== "") add(cluster[1], j + 1);
      else if (j + 1 < words.length) add(words[j + 1], j + 2);
    }
  }
  return [...payloads];
}

/** The ex command of every `-c` / `--cmd` / `+` argument that follows a vi-family editor word among `words`. */
function bangEditorPayloads(words) {
  const payloads = [];
  for (let i = 0; i < words.length; i += 1) {
    if (!baseIsNamed(heredocWordBase(wordAfterOperator(words[i])), BANG_EDITOR_NAMES)) continue;
    for (let j = i + 1; j < words.length; j += 1) {
      const word = words[j];
      if (word.startsWith("+")) payloads.push(word.slice(1));
      else if (word === "--cmd" || BANG_EDITOR_CMD_CLUSTER_RE.test(word)) {
        if (j + 1 < words.length) payloads.push(words[j + 1]);
      } else if (word.startsWith("--cmd=")) payloads.push(word.slice("--cmd=".length));
      else {
        const attached = BANG_EDITOR_CMD_ATTACHED_RE.exec(word);
        if (attached !== null) payloads.push(attached[1]);
      }
    }
  }
  return payloads;
}

/** The shell command an ex command hands over: the text after its first `!`, or null when it holds no `!`. */
function exBangCommand(exCommand) {
  const bang = exCommand.indexOf("!");
  return bang === -1 ? null : exCommand.slice(bang + 1);
}

/** True when a command line handed to a shell by `env -S` or by an editor's ex bang (see the block comment above) is a push candidate. */
function innerCommandIsPush(cmd, depth) {
  for (const reading of [READING_POSIX, READING_WINDOWS_PATH, READING_POWERSHELL]) {
    const { words } = scanShell(cmd, reading);
    const inner = [
      ...envSplitStringPayloads(words),
      ...bangEditorPayloads(words).map(exBangCommand).filter((text) => text !== null),
    ];
    for (const text of inner) {
      if (depth >= INNER_COMMAND_MAX_DEPTH || commandIsGitPushAt(text, depth + 1)) return true;
    }
  }
  return false;
}

/**
 * commandIsGitPush(cmd) -- the ONE source of truth for "is this command a git push CANDIDATE", the question every
 * caller needs answered before it decides whether guard-push.mjs runs at all (codex-pretool-guard.mjs's prefilter;
 * guard-push.mjs's own `if (!isPush) process.exit(0)` fast path). At those call sites returning `false` and returning
 * "I cannot tell" have the EXACT SAME effect -- the push gate never runs -- so for this classifier "not a push" is the
 * unsafe answer, and the function is an ALLOWLIST of plain commands, not a deny-list of push spellings (PO decision Q12,
 * option B, "fail-closed marker", 2026-10-06; narrowed by decisions J and X and extended by decision S, 2026-10-07;
 * recorded in specs/sprint-alfred-epic/plans/po-decisions-2026-10-06.md row Q12 and po-decisions-2026-10-07.md rows J, S
 * and X). Every
 * caller MUST call this function instead of hand-maintaining a partial reimplementation of it (NVA-A7FIX-1/2, Critic
 * F-1). `cmd` is the ALREADY-PREPARED command string a caller hands in -- for guard-push.mjs its own
 * `commandAfterDocumentedOverridePrefix` output; this function performs no guard-specific pre-processing.
 *
 * The rule, in order:
 *   1. GIT WORD. `git` or `git.exe` at an executable boundary of the raw text: the start, after whitespace, `;` `&` `|`
 *      `(`, a backtick, a quote, a path separator (`/` `\`), or -- decision S, bash brace expansion -- after `{` or
 *      `,`. A git word formed by brace expansion (`{git,push}`, `g{i..i}t`) counts: brace groups of a word (comma
 *      lists, nested ones too, and single-character `{a..z}` ranges) are expanded to their alternatives before the
 *      test. The word is also read AFTER the shell removes quotes and escapes (F1: `g"i"t`, `g''it`, `g\it`), and every
 *      alternative of a brace group is read as written and after quote removal (F2: `{g"i"t,push}`, `{"g"it,push}`).
 *      No git word, no marker rule (an unrelated command is never a candidate on the marker rule's account).
 *   2. MARKERS. With a git word present, the text is a push CANDIDATE (`true`) when it holds ANY of:
 *        - `$`, a backtick, `{`, `(` or `)`;
 *        - `<<` (also `<<-` and the `<<<` here-string) when a shell or interpreter receives it (decision X): sh, bash,
 *          zsh, ksh, dash, ash, fish, csh, tcsh, node, python, perl, ruby, pwsh, powershell, cmd, eval, ssh -- named
 *          through a path, a `.exe` or version suffix, a wrapper word or a glob, and including a here-document piped
 *          into one (`cat <<EOF | sh`), also when the pipe ends its line and the shell stands after the body
 *          (F3: `cat <<EOF |` / body / `EOF` / `sh`), and a receiver named by a quoted path that holds whitespace
 *          (F4: `"/c/Program Files/git/bin/bash" <<EOF`; quoted prose that ends in such a path, `-m "see docs/bash"`, is
 *          the same accepted false positive); `source`, `exec`, the `.` builtin and a compound command's closer
 *          (`done <<EOF`) fail closed as well. A here-document fed to any other command (`git commit -F - <<EOF`,
 *          `cat <<EOF > notes.txt`) is data and is no marker by itself; see `hasShellHeredocReceiver`;
 *        - a non-ASCII quote character (U+2018 to U+201F);
 *        - a nested shell invocation: `bash|sh|dash|zsh|ksh|csh|tcsh|fish|ash` with `-c` (also `-lc`), `cmd|cmd.exe` with
 *          `/c` or `/k`, `pwsh|powershell` with `-c`/`-Command`;
 *        - a backslash, EXCEPT inside a path token (decision J, see PATH_TOKEN_RE): a drive path `X:\...` (a quoted one,
 *          and one ending in a backslash before its closing quote, included) or a relative path whose backslashes only
 *          separate segments. Decision S: a backslash adjacent to a quote inside a double-quoted span that is not a
 *          path token (`git commit -m "say \"hi\""`) IS a marker.
 *      A candidate is routed to guard-push.mjs, which does the real evaluation and refuses every non-exact push; a
 *      spurious run costs nothing a missed push does not.
 *   3. NO MARKER: the exact `push` subcommand detection, `classifyPush`, applies. It is run under all three readings of
 *      a backslash (a POSIX escape, a Windows path separator, the ordinary character PowerShell takes it for; ANY
 *      reading classifying as a push is enough, GPGL-5/6/7) and keeps its own fail-closed checks: #1 an unterminated
 *      quote anywhere in a command that mentions git; #2 a git word followed by an option the global-option whitelist
 *      does not know (so `git --totally-unknown-flag status` is a candidate, while `gitleaks detect --no-git --redact`
 *      is not: the git word only counts where an executable can stand, GPGL-2; a whitespace-separated literal `git`
 *      ARGUMENT such as `gitleaks git --redact` is indistinguishable from the executable and stays a candidate); #3 a
 *      backslash-escaped quote outside every quote beside a git word; #4 a QUOTED git executable name with a push word
 *      later in the command (GPGL-3). Checks #5 and #6 of earlier revisions (a shell expansion after a git word, a
 *      double-quoted substitution holding a git word) were shape-specific deny-list entries and are replaced by the
 *      marker rule; their shapes are all markers.
 *
 * ACCEPTED FALSE POSITIVES (the cost of option B, pinned by tests on purpose; fixing one by exempting an expansion
 * reopens the bypass class and needs a new PO decision, not a test edit): `git diff $(git merge-base HEAD main)` (an UNQUOTED `$`),
 * any commit message with an escaped quote (`git commit -m "say \"hi\""`,
 * decision S -- use single quotes in commit messages), a `{`, `(` or `)` anywhere in an UNPROVEN command that mentions git
 * (a here-document commit message whose body holds a parenthesis), a `-c` after a shell word
 * (`bash -lc 'git status'`), a data here-document in a unit that also names a shell word (`git add -- node <<EOF`).
 * C75 E1 (T-PUSHB, PO tile 2026-12-02) lifts the marker reason for a command that `provenNonPushMarkerCandidate` proves to be ONE plain
 * `git <commit|add|grep|log|show|diff|status|rev-parse|rev-list|cat-file|ls-tree|diff-tree>` call whose markers sit in quotes as data
 * (`git commit -m "$(date)"`, `git commit -m '{"a":1}'`, a quoted message that names push): it is no candidate. Nothing else changes.
 *
 * M6A lifts the marker reason only for the exact direct literal object reader
 * and complete ordinary single-quoted rg pattern/regexp operands proven above.
 * Active quoted substitution retains Q12 fallback; reader admission is separate.
 *
 * Without a marker the three branches of `classifyPush` apply (extracted VERBATIM from guard-push.mjs's own `isPush`
 * computation): branch 1 tests `/\bgit\s+push\b/` against the quote-stripped, lowercased, global-option-normalized view
 * with here-document bodies removed (so `git --git-dir=<path> push` and repeated `-C` overrides fold away); branch 2
 * (`directPush`) matches `git`/`git.exe` directly followed by `push` or `-C <dir> push` after a leading run of
 * `NAME=value` assignments and an optional `env`; branch 3 (`shellWrapperPush`) matches a
 * `sh|bash|zsh|dash|pwsh|powershell|cmd|ssh` wrapper whose argument contains `git ... push`.
 *
 * PowerShell (backlog/items/2026-10-06-push-classifier-does-not-model-powershell-backtick-escapes.md): a here-string opener
 * (`@"` / `@'` ending its line) in a text that also names `iex` / `Invoke-Expression` is a marker (`hasExecutedPowerShellHereString`),
 * because the body is then executed; a here-string used as data stays plain. A backtick before a word character is dropped when
 * testing for the git word (`hasGitWord`), so `g`it` counts as `git`. NOT modelled, still open: a here-string body executed through
 * some other route than iex / Invoke-Expression. Likewise, the receiver lists of decisions X and AF do not model every
 * command that runs text from standard input (`busybox` applets, ...): a here-document fed to one of those is
 * data to this rule (an extension of the receiver list is a new PO decision, not a test edit).
 *
 * DECISION AF (command runners, a rule after the marker rule, see `hasRunnerHeredocReceiver`): a here-document or here-string
 * received by xargs, at, batch, ed, ex, sqlite3, php, lua (and luajit) or by awk with its program on standard input
 * (`awk -f -`, `-f /dev/stdin`, `-f-`, `--file=-`, gawk `-E -`) is treated like one received by a shell: the command is a
 * candidate when the text holds a `git` word anywhere (`hasRunnerGitWord`: `!git` for ed and ex, `.shell git` for sqlite3, a
 * word inside a program string), whether or not a push word is spelled out. The receiver is found like a shell receiver
 * (any word of the unit, path, `.exe`/version suffix, wrapper word, glob, quoted path, here-document piped into it, a
 * receiver after the body). perl, python, ruby and node reading `-` or stdin were receivers already. `awk NF <<EOF` (the
 * here-document is awk's input) and any other command stay data. ACCEPTED FALSE POSITIVES of this rule: a runner
 * here-document in a text that merely mentions git, for example `xargs echo <<EOF` with a body line `git status`, and a
 * data here-document whose opener line holds a word that is also a runner name (`git add -- ed <<EOF`).
 *
 * HERE-DOCUMENT OPENER LINE: only the body (the lines after the opener line up to the terminator) is data. The rest of the
 * opener line is command text, so `cat <<EOF && git push origin main` / body / `EOF` is a candidate (`classifyPush` keeps
 * that rest when it removes the body).
 *
 * GITCLS-F (a rule after the marker rule, see `innerCommandIsPush`): the string of `env -S` / `--split-string` and the ex
 * command of a vi-family editor's `-c` / `--cmd` / `+` argument that holds a `!` are command lines in a quoted word, which the
 * view blanks. Each is classified by this function recursively (so its own markers and fail-closed checks apply), and the text
 * is a candidate when ANY of them is. GITCLS-F2 (ruling 48): an `env -S` string is classified twice, alone and followed by the
 * operands after it on the line, because `env` runs the string's tokens and those operands as ONE argv (`env -Sgit push origin
 * main` is a push although the string alone is `git`; `env -S 'git log' --oneline` stays plain). The operand words run to the
 * end of the text, not to a guessed end of env's command: more candidates, never fewer. The depth cap is unchanged; a chain of
 * more than INNER_COMMAND_MAX_DEPTH `env -S` words reaches it at once and is a candidate, while a chain of exactly that many
 * costs about a second of classification. A nested `bash -c` is not re-tokenized anywhere in this file: it is a marker, so the
 * unparseable and the nested direction is always the candidate (`true`), and the payload rule above chooses the same direction.
 *
 * Returns `true` for a candidate, `false` for a command the rule proves plain.
 */
export function commandIsGitPush(cmd) {
  return commandIsGitPushAt(cmd, 0);
}

/**
 * True when `text` is provably ONE plain non-push git command (`git commit -m "..."`, `git grep ...`, `git log ...`, ...) whose marker characters are all inert data (git-cmd-core.mjs,
 * `provenNonPushMarkerCandidate`; guard-push re-exports it). C75 E1 (T-PUSHB, PO tile 2026-12-02): the marker rule of `commandIsGitPush` lifts its candidate verdict for exactly these commands, so
 * `git commit -m "$(date)"` and a message that merely names push are no push for every caller (guard-push, the Codex and Antigravity prefilters, the override planner). Only the marker
 * rule is lifted: the alias, pipe-into-shell, runner here-document, `env -S` and `classifyPush` rules below still run on the same text.
 */
export function provenNonPushMarkerCandidate(text) {
  return provenNonPushMarkerCandidateWith(text, commandIsGitPush);
}

// C72 W2-G1 (C52): two ways to run a push that no `git push` word at the executable position names. (1) A git alias defined on the command line: `git -c alias.x='!git push origin main' x`
// runs the alias value as a shell line, `git -c alias.p=push p origin main` as a git command; the same alias can be passed as `-calias.x=...`, `--config-env=alias.x=VAR` or the
// GIT_CONFIG_KEY_n / GIT_CONFIG_PARAMETERS environment. (2) Text piped into a shell (`git log --format=%H | sh`, `printf 'git push origin main' | sh`): the shell runs whatever the text
// says. Both are push CANDIDATES, like every other shape this rule cannot prove plain; the push binding of guard-push then refuses them (it accepts only `git [-C <path>] push`).
// `include.path` / `includeIf.*.path` reads a config FILE that can define an alias, so it is treated like an alias key.
const GIT_ALIAS_KEY = String.raw`(?:alias\.|include(?:if\.[^=]*)?\.path)`;
const GIT_ALIAS_WORD = new RegExp(`^(?:-c\\s*${GIT_ALIAS_KEY}|--config-env=${GIT_ALIAS_KEY}|GIT_CONFIG_(?:KEY_\\d+|PARAMETERS)=.*${GIT_ALIAS_KEY})`, "iu");
const GIT_ALIAS_KEY_WORD = new RegExp(`^${GIT_ALIAS_KEY}`, "iu");
function definesGitAlias(cmd) {
  const words = scanShell(cmd, READING_WINDOWS_PATH).words;
  return words.some((word, index) => GIT_ALIAS_WORD.test(word)
    || (GIT_ALIAS_KEY_WORD.test(word) && (words[index - 1] === "-c" || words[index - 1] === "--config-env")));
}
const SHELL_AFTER_PIPE = /\|&?\s*(?:[^\s|;&()]*[\\/])?(?:(?:ba|z|da|k|c|tc|fi|a)?sh|pwsh|powershell|cmd)(?:\.exe)?(?![\w.-])/iu;
function pipesIntoShell(cmd) {
  return [READING_POSIX, READING_WINDOWS_PATH, READING_POWERSHELL].some((reading) => SHELL_AFTER_PIPE.test(scanShell(cmd, reading).view));
}

/** `commandIsGitPush` at a recursion `depth` (0 for the caller's text, +1 per `env -S` string or ex bang payload). */
function commandIsGitPushAt(cmd, depth) {
  if (typeof cmd !== "string" || cmd === "") return false;
  if (hasGitWord(cmd) && (definesGitAlias(cmd) || pipesIntoShell(cmd))) return true;
  // C75 E1 T-PUSHB: a command the proof admits is no candidate on the marker rule's account. A backslash anywhere keeps decision S (pinned): guard-push proves those shapes in its own second stage.
  if (hasGitWord(cmd) && hasFailClosedMarker(cmd) && !literalReadMarkersAreData(cmd) && !provenReadOnlyGhApi(cmd) && (cmd.includes("\\") || !provenNonPushMarkerCandidate(cmd))) return true;
  // Decision AF: a here-document fed to a command runner is a program the runner executes, so it is treated like one fed to a
  // shell. The git word it needs is read more loosely than the marker rule's (see `hasRunnerGitWord`): `ed` runs `!git push`.
  if (hasRunnerHeredocReceiver(cmd) && hasRunnerGitWord(cmd)) return true;
  // GITCLS-F: the command line that `env -S` or an editor's ex bang hands to a shell is a quoted word of this text.
  if (innerCommandIsPush(cmd, depth)) return true;
  // No marker. A backslash has three readings: a POSIX escape (`p\ush` is `push`), a Windows path separator
  // (`C:\Git\bin\git.exe push`) and the ordinary character PowerShell takes it for (`\"` closes a double-quoted span,
  // `\ ` ends a word). Which shell a runner applies is not known here, so classify under all three and fail closed
  // when ANY reading is a push (GPGL-5, GPGL-7).
  return (
    classifyPush(cmd, READING_POSIX) || classifyPush(cmd, READING_WINDOWS_PATH) || classifyPush(cmd, READING_POWERSHELL)
  );
}

/** One reading of `cmd` (see `scanShell` for `reading`); detection runs on the dequoted view and words. */
function classifyPush(cmd, reading) {
  const scan = scanShell(cmd, reading);
  const view = scan.view;
  // Fail-closed checks #1 and #3 (NVA-PUSHCLASS-1, GPGL-3, GPGL-5) and #4 (GPGL-3), independent of the branches below.
  if (scan.unterminated && (GIT_WORD_RE.test(cmd) || GIT_WORD_RE.test(view))) return true;
  if (
    scan.escapedQuoteOutsideQuotes &&
    (GIT_WORD_AT_EXECUTABLE_BOUNDARY_RE.test(cmd) || GIT_WORD_AT_EXECUTABLE_BOUNDARY_RE.test(view))
  ) return true;
  if (hasQuotedGitWordBeforePushWord(cmd, scan.words)) return true;
  const normalized = normalizeGlobalGitOptions(view.toLowerCase());
  // `source` with here-document BODIES removed (data, never command text); pathological input degrades to the
  // unstripped text. Only the body (the lines after the opener line, up to the terminator) is data: the rest of the OPENER
  // line is command text and is kept (`cat <<EOF && git push origin main` runs the push as its own command).
  const withoutHeredocBodies = (source) => {
    const opener = /(^|\s)<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\2/u;
    let text = source;
    for (let pass = 0; pass < 64; pass += 1) {
      const match = opener.exec(text);
      if (match === null) return text;
      const openerStart = match.index + match[1].length;
      const afterOpener = match.index + match[0].length;
      const bodyStart = text.indexOf("\n", afterOpener);
      if (bodyStart === -1) {
        // An opener with no body: drop the opener token only.
        text = `${text.slice(0, openerStart)}\n${text.slice(afterOpener)}`;
        continue;
      }
      const terminator = new RegExp(`\\n[ \\t]*${match[3]}[ \\t]*(?=\\n|$)`, "u");
      const rest = text.slice(bodyStart);
      const found = rest.match(terminator);
      // No terminator line: this is not a here-document. Treating it as one would let
      // any `<<` delete the remainder of the command -- the arithmetic-shift fail-open.
      // Strip nothing and detect against the whole command instead.
      if (found === null) return source;
      const restOfOpenerLine = text.slice(afterOpener, bodyStart);
      text = `${text.slice(0, openerStart)}${restOfOpenerLine}\n${text.slice(bodyStart + found.index + found[0].length)}`;
    }
    // Bounded-scan exhaustion: fall back to the unstripped command. Over-detection is
    // the safe direction; this is the branch that must never silently open the gate.
    return source;
  };
  const commandRegion = withoutHeredocBodies(normalized);
  // Fail-closed check #2 (see `commandIsGitPush`): every RECOGNIZED global option has already been collapsed away by
  // normalizeGlobalGitOptions above, so a `git`/`git.exe` still immediately followed by a `-`-prefixed token here names
  // an option this file does not know how to consume. Do not guess "not a push".
  if (GIT_EXECUTABLE_THEN_OPTION_RE.test(commandRegion)) return true;
  // A redirection (`2>&1`, `2> file`, `>out`, `>>out`, `<in`, `&>out`) sits between the git word, its options and the
  // subcommand without changing which command runs; skip the operator and its target so the subcommand word is found.
  const rawDetectionTokens = (() => {
    const kept = [];
    const redirectionRe = /^(?:\d*|&)(?:>>?|<)(?:&(?:\d+-?|-)?)?/u;
    for (let index = 0; index < scan.words.length; index += 1) {
      const word = scan.words[index];
      const match = redirectionRe.exec(word);
      if (match === null) {
        kept.push(word);
        continue;
      }
      // The target is attached (`>out`, `2>&1`) or is the next word (`2> file`, `>&` then a fd/file).
      if (match[0].length === word.length && !/&(?:\d+-?|-)$/u.test(match[0])) index += 1;
    }
    return kept;
  })();
  // Skip a leading `NAME=value` run and an optional `env`, so `FOO=bar git push` and
  // `env git push` are still detected POSITIONALLY.
  const detectionTokens = (() => {
    let index = 0;
    while (/^[A-Za-z_][A-Za-z0-9_]*=/u.test(rawDetectionTokens[index] ?? "")) index += 1;
    if (/^env(?:\.exe)?$/i.test(rawDetectionTokens[index] ?? "")) {
      index += 1;
      while (/^[A-Za-z_][A-Za-z0-9_]*=/u.test(rawDetectionTokens[index] ?? "")) index += 1;
    }
    return index === 0 ? rawDetectionTokens : rawDetectionTokens.slice(index);
  })();
  const executableToken = (detectionTokens[0] ?? "").split(/[\/\\]/).pop();
  const directExecutable = /^(?:git|git\.exe)$/i.test(executableToken);
  const directPush =
    directExecutable &&
    (detectionTokens[1]?.toLowerCase() === "push" ||
      (detectionTokens[1] === "-C" && detectionTokens[2] && detectionTokens[3]?.toLowerCase() === "push"));
  const shellWrapperPush = /^(?:(?:ba|z|da)?sh|pwsh|powershell|cmd|ssh)(?:\.exe)?$/i.test(executableToken) &&
    detectionTokens.some((token) => /\bgit(?:\.exe)?(?:\s+-C\s+\S+)?\s+push\b/i.test(token));
  // A bare `git.exe` (any letter case) after a separator: same word as `git`, at an executable boundary only
  // (`xgit.exe`, `git.exe.bak` and `gitk` stay non-git).
  const nonLeadingGitExePush = /(?:^|[\s;&|(`'"/\\])git\.exe\s+push\b/iu.test(commandRegion);
  // Redirections between `git`, its global options and the subcommand do not change which command runs. Drop each
  // operator (`>`, `>>`, `>|`, `<`, `<>`, `<<<`, `&>`, `N>`, `>&N`) and its target BEFORE global-option normalization, so
  // `git -c k=v 2>&1 push` and `git 2>&1 --no-pager push` collapse to `git push`. Additive only: it can add a push
  // classification, never remove one.
  // The operator alphabet is at least as wide as the word-path pattern above: a `N`/`&`/PowerShell `*` prefix, `>&`
  // with any target (`>&2`, `>&out`, `>& out`), and operators glued to the previous word (`git>out`, `--no-pager>&2`).
  const redirectFreeRegion = normalizeGlobalGitExeOptions(
    normalizeGlobalGitOptions(
      commandRegion.replace(/(?:\d*|[&*])(?:>>?\|?|<<<|<>|<)(?:&[ \t]*)?[ \t]*[^\s;&|()<>]*/gu, ""),
    ),
  );
  // Fail-closed check #2 again, on the redirect-free copy: an unrecognized option after the git word that a redirect
  // used to separate from it (`git 2>&1 --config-env=x push`) must fail closed exactly like its redirect-free twin.
  if (GIT_EXECUTABLE_THEN_OPTION_RE.test(redirectFreeRegion)) return true;
  const redirectedPush =
    /\bgit\s+push\b/.test(redirectFreeRegion) || /(?:^|[\s;&|(`'"/\\])git\.exe\s+push\b/iu.test(redirectFreeRegion);
  return /\bgit\s+push\b/.test(commandRegion) || directPush || shellWrapperPush || nonLeadingGitExePush || redirectedPush;
}
