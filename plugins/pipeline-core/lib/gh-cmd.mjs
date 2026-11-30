// SPDX-License-Identifier: SUL-1.0
/**
 * gh-cmd.mjs -- the `gh` delivery classifier (PR-S1, slice 1 of pull request as a second delivery mode).
 *
 * Source: PO decision AN (specs/sprint-alfred-epic/plans/po-decisions-2026-10-07.md row AN) and the design note
 * specs/sprint-alfred-epic/design/pr-delivery-mode-2026-10-08.md, section 2 ("Common to all (slice 1)") and section 3
 * (test-first order, item 1). Under AN a pull request joins push as a second delivery mode; platform merge and
 * artifact hand-off are refused as typed "unsupported", never silently allowed. Pinned by gh-cmd.test.mjs.
 *
 * `gh release create` is NOT reclassified here: it keeps its documented separate authority (the PO approval described
 * in docs/push-release-flow.md). It is not an artifact hand-off and not read-only; as an unknown `gh` shape it falls
 * to the fail-closed DELIVERY-GH-UNCLASSIFIED refusal, which carries a `reason` naming that separate authority.
 *
 * NOT WIRED into any hook or caller. This module is a pure classifier; calling it from guard-push.mjs (and from every
 * other caller of commandIsGitPush) is a later, signed slice.
 *
 * DEPENDENCY-FREE LIBRARY: pure string-in/object-out, no node:fs or node:child_process. The only import is the shell
 * splitter of ./git-cmd.mjs, so a quote, an escape, a comment or a here-document is read exactly as the push
 * classifier reads it.
 *
 * Shape (an ALLOWLIST plus a fail-closed marker rule, in the style of commandIsGitPush in ./git-cmd.mjs):
 *   classifyGhCommand(command) -> one of
 *     { kind: "none" }                                  no `gh` invocation (a `gh` ARGUMENT, `echo gh pr merge 1`, is data)
 *     { kind: "read-only" }                             a `gh` invocation that cannot deliver or mutate
 *     { kind: "ci-rerun", action: "ci-rerun", runId, failedOnly }   D230: `gh run rerun <numeric id> [--failed]`, nothing else
 *     { kind: "delivery", action: "pr-create", ... }    the one admitted delivery action of this slice
 *     { kind: "refused", code, reason }                 code is a member of GH_DELIVERY_CODES
 * A compound command is split into simple commands and the MOST SEVERE result wins:
 * refused > delivery > ci-rerun > read-only > none.
 *
 * D230 (PO tile, 2026-11-01): `gh run rerun <numeric run id> [--failed]` executes an already pushed commit's workflow again. It
 * changes no code, no ref and no push state, so it is neither read-only nor a delivery: it is its own kind, which no guard
 * refuses. `gh run watch <numeric run id> [--exit-status] [--compact] [--interval <n>]` only waits and reads, so it is
 * read-only. Every other `gh run` shape (`cancel`, `delete`, `download`, a rerun with `--job`, `--debug`, `--repo`, no id,
 * a non-numeric id or a second id) stays DELIVERY-GH-UNCLASSIFIED; more than one rerun in one command is refused, and a
 * `GH_REPO=` / `GH_HOST=` assignment beside a rerun is DELIVERY-UNSUPPORTED-CROSS-REPO.
 *
 * The rule, in order (per reading of a backslash, see READINGS):
 *   1. GH WORD. `gh` or `gh.exe` at an executable boundary of the raw text, of the dequoted view, or of any dequoted
 *      word. No gh word, no further rule: the result is `none`.
 *   2. MARKERS (command-wide, like git-cmd.mjs): with a gh word present, any of these makes the result
 *      DELIVERY-GH-UNCLASSIFIED because the classifier cannot read what runs: `$` or a backtick outside single quotes
 *      (substitution, expansion), an unquoted `(` `)` or `{` (subshell, group, brace expansion), a here-document body
 *      holding `$` or a backtick, a non-ASCII quote character, an unterminated or escaped-quote-outside-quotes shape,
 *      a here-document fed to a shell or interpreter that carries a gh word. Quoted text is data: the GraphQL query
 *      of `gh api graphql -f query='mutation{...}'` holds braces and parentheses and is read, not refused.
 *   3. SIMPLE COMMANDS. The text is split at unquoted `;` `&` `|` and newlines (comments and here-document bodies
 *      left out, using the regions scanShell reports). The command word is found after leading `NAME=value`
 *      assignments and redirection tokens (`2>/dev/null`, `&>out`, `> out`, `</dev/null`), looking through transparent
 *      wrappers (env, sudo, time, xargs, then, do, ...). `gh` is recognised by the basename of the command word
 *      (`/usr/bin/gh`, `gh.exe`). A runner that takes a command as text (bash -c, eval, ssh, cmd /c, powershell, find,
 *      ...) with a gh word among its arguments is DELIVERY-GH-UNCLASSIFIED, and so is `env -S <string>` holding one.
 *      FAIL-CLOSED MARKER RULE: a segment whose command word is none of those (an unlisted wrapper such as `winpty`,
 *      `strace`, `flock`, `op run --`, `coproc`, or a program that takes a command in an argument, such as
 *      `git -c alias.x='!gh pr merge 1'` or `vim -c '!gh pr merge 1'`) is DELIVERY-GH-UNCLASSIFIED, never `none`, when
 *      any word of the segment, or any whitespace-separated token inside a dequoted word, is a gh word (basename `gh` or
 *      `gh.exe`, case-insensitive, optional leading `!`) immediately followed (redirection tokens between the two skipped,
 *      and a glued `-c<payload>` / `-S<payload>` option split into option and payload first) by `pr`, `api`, `release`,
 *      `repo` or
 *      `gist`. The one exemption is a command that only prints its arguments (echo, printf, write-output,
 *      write-host): its gh words are data.
 *   4. ALLOWLIST. Only the read-only subcommands in READ_ONLY_SUBCOMMANDS are `read-only`; every other `gh` shape is
 *      DELIVERY-GH-UNCLASSIFIED. ACCEPTED FALSE POSITIVES (the cost of the marker rule, same as commandIsGitPush):
 *      `gh pr view $(git branch --show-current)`, `bash -c 'gh pr view 1'` and `git commit -m "document gh pr create"`
 *      are refused as unclassified.
 *   5. COMMAND-WIDE, after the segments are classified. A `GH_REPO=` or `GH_HOST=` assignment anywhere in the command
 *      (prefix assignment, `env` argument, `export` segment) turns a delivery into DELIVERY-UNSUPPORTED-CROSS-REPO.
 *      More than one delivery action in the command is DELIVERY-PR-BINDING-INCOMPLETE: one head and base cannot be
 *      bound to it.
 *
 * `gh api`: the method comes from `-X` / `--method` and defaults to GET; any `-f` `-F` `--field` `--raw-field`
 * `--input` implies POST when no method is given. A GraphQL call (`gh api graphql`) is judged by its query text: a
 * `mergePullRequest` / `enablePullRequestAutoMerge` mutation is a platform merge, any other mutation is an API
 * mutation, a query is read-only, a query that cannot be read (`@file`, `--input`) is unclassified.
 *
 * NOT modelled: a `gh` run through a script file, an alias or a function defined elsewhere, or a program that spawns
 * gh itself. Those never put a gh word in the command text; the gate that wires this module owns that residue.
 */
import { scanShell } from "./git-cmd.mjs";

export const GH_DELIVERY_CODES = Object.freeze([
  "DELIVERY-UNSUPPORTED-PLATFORM-MERGE",
  "DELIVERY-UNSUPPORTED-ARTIFACT-HANDOFF",
  "DELIVERY-UNSUPPORTED-API-MUTATION",
  "DELIVERY-UNSUPPORTED-PR-RETARGET",
  "DELIVERY-UNSUPPORTED-CROSS-REPO",
  "DELIVERY-PR-BINDING-INCOMPLETE",
  "DELIVERY-GH-AUTH-HOST-MUTATION",
  "DELIVERY-GH-UNCLASSIFIED",
]);

const [PLATFORM_MERGE, ARTIFACT_HANDOFF, API_MUTATION, PR_RETARGET, CROSS_REPO, BINDING_INCOMPLETE, AUTH_HOST_MUTATION, UNCLASSIFIED] =
  GH_DELIVERY_CODES;

// The three readings of a backslash scanShell takes (see its header): a POSIX escape, a Windows path separator, the
// ordinary character PowerShell takes it for. Which shell a runner applies is not known, so classify under all three
// and keep the most severe result, as commandIsGitPush does.
const READING_POSIX = "posix";
const READING_WINDOWS_PATH = "windows-path";
const READING_POWERSHELL = "powershell";
const READINGS = [READING_POSIX, READING_WINDOWS_PATH, READING_POWERSHELL];

const NONE = Object.freeze({ kind: "none" });
const READ_ONLY = Object.freeze({ kind: "read-only" });
const SEVERITY = { none: 0, "read-only": 1, "ci-rerun": 2, delivery: 3, refused: 4 };

const refused = (code, reason) => ({ kind: "refused", code, reason });
const unclassified = (reason) => refused(UNCLASSIFIED, reason);
const moreSevere = (a, b) => (SEVERITY[b.kind] > SEVERITY[a.kind] ? b : a);

// A `gh` / `gh.exe` word at a place an executable (or a quoted command string) can start.
const GH_WORD_RE = /(?:^|[\s;&|(){}`'"\\/<>=!,:@])gh(?:\.exe)?(?![\w.-])/iu;
const hasGhWord = (text) => GH_WORD_RE.test(text);
const NON_ASCII_QUOTE_RE = new RegExp("[\\u2018-\\u201F]", "u");
const ASSIGNMENT_RE = /^[A-Za-z_][A-Za-z0-9_]*\+?=/u;
const ESCAPABLE_RE = /[\s;&|()<>`$"'\\]/u;

// Wrappers that run the rest of their argument list as a command: look through them to the next executable.
const TRANSPARENT = new Set([
  "env", "command", "builtin", "exec", "sudo", "doas", "nohup", "time", "nice", "ionice", "timeout", "stdbuf", "setsid",
  "unbuffer", "xargs", "then", "do", "else", "elif", "if", "while", "until", "!", "call",
]);
// Runners that take a command (or a script) as TEXT or hand it to another process: a gh word among their arguments
// cannot be read, so it is unclassified. Shells, interpreters, remote and process launchers, alias definers.
const OPAQUE_RE =
  /^(?:(?:ba|z|da|k|c|tc|a)?sh|fish|cmd|pwsh|powershell|eval|source|\.|ssh|wsl|busybox|node|python[\d.]*|perl|ruby|php|lua|awk|gawk|find|watch|parallel|start|start-process|invoke-expression|iex|invoke-command|icm|npx|script|su|runas|at|batch|alias|set-alias|new-alias|sal|function|doskey|trap)$/u;

const commandBase = (word) => word.split(/[\\/]/u).pop().toLowerCase().replace(/\.exe$/u, "");
const isKnownExecutable = (base) => base === "gh" || TRANSPARENT.has(base) || OPAQUE_RE.test(base);

/**
 * One pass over the raw text that knows quotes: the simple commands (split at unquoted `;` `&` `|` newline), the first
 * marker found, and whether a quote never closed. Regions (comments, here-document bodies) come from scanShell and
 * are only honoured outside quotes.
 */
function lex(cmd, regions, reading) {
  const powershell = reading === READING_POWERSHELL;
  const windowsPath = reading === READING_WINDOWS_PATH;
  const segments = [];
  let current = "";
  let quote = null;
  let marker = null;
  const mark = (reason) => {
    if (marker === null) marker = reason;
  };
  let i = 0;
  while (i < cmd.length) {
    const region = quote === null ? regions.find((r) => i >= r.start && i < r.end) : undefined;
    if (region !== undefined) {
      if (region.kind === "heredoc-body" && /[$`]/u.test(cmd.slice(region.start, region.end))) {
        mark("a substitution in a here-document body");
      }
      i = region.end;
      continue;
    }
    const ch = cmd[i];
    if (quote === "'") {
      current += ch;
      if (ch === "'") quote = null;
      i += 1;
      continue;
    }
    if (quote === '"') {
      if (!powershell && ch === "\\" && i + 1 < cmd.length && '"\\$`\n'.includes(cmd[i + 1])) {
        current += cmd.slice(i, i + 2);
        i += 2;
        continue;
      }
      if (ch === "$" || ch === "`") mark("a substitution inside a double-quoted span");
      if (ch === '"') quote = null;
      current += ch;
      i += 1;
      continue;
    }
    if (ch === "\\" && !powershell) {
      const next = cmd[i + 1];
      const width = next === undefined ? 1 : windowsPath && !ESCAPABLE_RE.test(next) ? 1 : 2;
      current += cmd.slice(i, i + width);
      i += width;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
      i += 1;
      continue;
    }
    if (ch === "$" || ch === "`") mark("a shell expansion or command substitution");
    if (ch === "(" || ch === ")" || ch === "{") mark("a subshell, group or brace expansion");
    // The `&` of `>&` / `<&` (`2>&1`, `>&2`) and of `&>` / `&>>` belongs to a redirection operator: it separates nothing, so
    // it must not cut the gh word off from the subcommand that follows the redirection (`winpty gh 2>&1 pr create`).
    // An escaped `\>` is not an operator, so there the `&` still separates.
    if (ch === "&" && (/(?:^|[^\\])[<>]$/u.test(current) || cmd[i + 1] === ">")) {
      current += ch;
      i += 1;
      continue;
    }
    if (";&|\n\r".includes(ch)) {
      segments.push(current);
      current = "";
      i += 1;
      continue;
    }
    current += ch;
    i += 1;
  }
  segments.push(current);
  return { segments, marker, unterminated: quote !== null };
}

/**
 * Flag parser for one gh subcommand. `spec` = { longValue:Set, longBool:Set, shortValue:Map(char -> long name),
 * shortBool:Map(char -> long name) }. Returns the values per long name (booleans as `true`), the positionals and
 * `unknown` when a flag is not in the spec or lacks its value (the caller then fails closed).
 */
function parseFlags(args, spec) {
  const values = new Map();
  const positionals = [];
  let unknown = false;
  const add = (name, value) => {
    if (!values.has(name)) values.set(name, []);
    values.get(name).push(value);
  };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--") {
      positionals.push(...args.slice(i + 1));
      break;
    }
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      const name = eq === -1 ? arg.slice(2) : arg.slice(2, eq);
      if (spec.longValue.has(name)) {
        if (eq !== -1) add(name, arg.slice(eq + 1));
        else if (i + 1 < args.length) {
          add(name, args[i + 1]);
          i += 1;
        } else unknown = true;
      } else if (spec.longBool.has(name) && eq === -1) add(name, true);
      else unknown = true;
      continue;
    }
    if (arg.startsWith("-") && arg.length > 1) {
      for (let k = 1; k < arg.length; k += 1) {
        const c = arg[k];
        if (spec.shortBool.has(c)) {
          add(spec.shortBool.get(c), true);
          continue;
        }
        if (spec.shortValue.has(c)) {
          const name = spec.shortValue.get(c);
          const rest = arg.slice(k + 1);
          if (rest !== "") add(name, rest.startsWith("=") ? rest.slice(1) : rest);
          else if (i + 1 < args.length) {
            add(name, args[i + 1]);
            i += 1;
          } else unknown = true;
        } else unknown = true;
        break;
      }
      continue;
    }
    positionals.push(arg);
  }
  return { values, positionals, unknown };
}

const PR_CREATE_SPEC = {
  longValue: new Set([
    "title", "body", "body-file", "assignee", "label", "milestone", "project", "reviewer", "template", "head", "base",
    "repo", "recover",
  ]),
  longBool: new Set(["draft", "fill", "fill-first", "fill-verbose", "no-maintainer-edit", "web", "dry-run"]),
  shortValue: new Map([
    ["t", "title"], ["b", "body"], ["F", "body-file"], ["a", "assignee"], ["l", "label"], ["m", "milestone"],
    ["p", "project"], ["r", "reviewer"], ["T", "template"], ["H", "head"], ["B", "base"], ["R", "repo"],
  ]),
  shortBool: new Map([["d", "draft"], ["f", "fill"], ["w", "web"]]),
};

const API_SPEC = {
  longValue: new Set(["method", "raw-field", "field", "header", "hostname", "input", "jq", "template", "cache", "preview"]),
  longBool: new Set(["include", "paginate", "silent", "slurp", "verbose"]),
  shortValue: new Map([
    ["X", "method"], ["f", "raw-field"], ["F", "field"], ["H", "header"], ["q", "jq"], ["t", "template"], ["p", "preview"],
  ]),
  shortBool: new Map([["i", "include"]]),
};

const lastValue = (values, name) => {
  const all = values.get(name);
  return all === undefined ? undefined : all[all.length - 1];
};

function classifyPrCreate(args) {
  const { values, positionals, unknown } = parseFlags(args, PR_CREATE_SPEC);
  const head = lastValue(values, "head");
  const base = lastValue(values, "base");
  if (values.has("repo")) return refused(CROSS_REPO, "gh pr create names another repository (--repo)");
  if (typeof head === "string" && head.includes(":")) {
    return refused(CROSS_REPO, "gh pr create names an owner:branch head (fork or cross-repo pull request)");
  }
  if (unknown || positionals.length > 0) return unclassified("gh pr create with a flag or argument this classifier does not know");
  if (typeof head !== "string" || head === "" || typeof base !== "string" || base === "") {
    return refused(BINDING_INCOMPLETE, "gh pr create needs an explicit --head and --base");
  }
  return { kind: "delivery", action: "pr-create", head, base, draft: values.has("draft") };
}

function classifyPr(args) {
  const [sub, ...rest] = args;
  switch (sub) {
    case "merge":
      return refused(PLATFORM_MERGE, "gh pr merge is a platform merge");
    case "create":
      return classifyPrCreate(rest);
    case "edit":
      return rest.some((a) => a === "--base" || a.startsWith("--base=") || (/^-[^-]/u.test(a) && a.includes("B")))
        ? refused(PR_RETARGET, "gh pr edit --base would move an approved pull request")
        : unclassified("gh pr edit is not an admitted gh shape");
    case "view":
    case "list":
    case "status":
    case "checks":
    case "diff":
      return READ_ONLY;
    default:
      return unclassified("a gh pr subcommand outside the allowlist");
  }
}

// D230: the closed `gh run` class. A run id is digits only; `watch` without an id opens an interactive picker and is not admitted.
const RUN_ID_RE = /^[0-9]{1,20}$/u;
const RUN_INTERVAL_RE = /^[0-9]{1,4}$/u;
const RUN_RERUN_SPEC = { longValue: new Set(), longBool: new Set(["failed"]), shortValue: new Map(), shortBool: new Map() };
const RUN_WATCH_SPEC = {
  longValue: new Set(["interval"]),
  longBool: new Set(["exit-status", "compact"]),
  shortValue: new Map([["i", "interval"]]),
  shortBool: new Map(),
};

function classifyRun(args) {
  const [sub, ...rest] = args;
  if (sub === "view" || sub === "list") return READ_ONLY;
  if (sub !== "rerun" && sub !== "watch") return unclassified("a gh run subcommand outside the allowlist");
  const { values, positionals, unknown } = parseFlags(rest, sub === "rerun" ? RUN_RERUN_SPEC : RUN_WATCH_SPEC);
  const intervals = values.get("interval") ?? [];
  if (unknown || positionals.length !== 1 || !RUN_ID_RE.test(positionals[0]) || !intervals.every((v) => RUN_INTERVAL_RE.test(v))) {
    return unclassified(`gh run ${sub} needs exactly one numeric run id and only its admitted flags`);
  }
  if (sub === "watch") return READ_ONLY;
  return { kind: "ci-rerun", action: "ci-rerun", runId: positionals[0], failedOnly: values.has("failed") };
}

const MERGE_MUTATION_RE = /\b(?:mergePullRequest|enablePullRequestAutoMerge)\b/u;
const MERGE_ENDPOINT_RE = /(?:^|\/)pulls\/[^/]+\/merge\/*$/iu;
const UPLOADS_HOST_RE = /(?:^|\/\/|\.)uploads\.github\.com(?:[/:]|$)/iu;

function classifyApi(args) {
  const { values, positionals, unknown } = parseFlags(args, API_SPEC);
  if (unknown || positionals.length !== 1) return unclassified("gh api with a flag or endpoint this classifier does not know");
  const endpoint = positionals[0];
  const path = endpoint.replace(/^https?:\/\/[^/]+/iu, "").replace(/[?#].*$/u, "").replace(/^\/+/u, "");
  const fields = ["raw-field", "field"].flatMap((name) => values.get(name) ?? []);
  const hasBody = fields.length > 0 || values.has("input");
  const explicit = lastValue(values, "method");
  const method = (typeof explicit === "string" && explicit !== "" ? explicit : hasBody ? "POST" : "GET").toUpperCase();
  const hosts = [endpoint, ...(values.get("hostname") ?? [])];
  if (method !== "GET" && hosts.some((h) => UPLOADS_HOST_RE.test(h))) {
    return refused(ARTIFACT_HANDOFF, "gh api to uploads.github.com hands an artifact over");
  }
  if (/^graphql$/iu.test(path)) {
    const queries = fields.filter((f) => f.startsWith("query="));
    if (values.has("input") || queries.length === 0 || queries.some((q) => q.startsWith("query=@"))) {
      return unclassified("a gh api graphql call whose query text cannot be read");
    }
    const text = fields.join("\n");
    if (MERGE_MUTATION_RE.test(text)) return refused(PLATFORM_MERGE, "a GraphQL pull request merge mutation");
    if (/\bmutation\b/u.test(text)) return refused(API_MUTATION, "a GraphQL mutation");
    return READ_ONLY;
  }
  if (method === "GET") return READ_ONLY;
  return MERGE_ENDPOINT_RE.test(path)
    ? refused(PLATFORM_MERGE, "a non-GET gh api call on a pull request merge endpoint")
    : refused(API_MUTATION, `a non-GET (${method}) gh api call`);
}

const READ_ONLY_SUBCOMMANDS = {
  issue: ["view", "list", "status"],
  repo: ["view", "list"],
  workflow: ["view", "list"],
  auth: ["status"],
  label: ["list"],
  cache: ["list"],
  ruleset: ["list", "view", "check"],
  variable: ["list", "get"],
  secret: ["list"],
  search: ["repos", "issues", "prs", "code", "commits"],
};
const READ_ONLY_TOP_LEVEL = new Set(["status", "version", "help"]);

/** Classify the arguments of a gh invocation (everything after the gh word). */
function classifyGhArgs(args) {
  if (args.length === 0) return READ_ONLY;
  const [top, ...rest] = args;
  if (top.startsWith("-")) {
    return args.length === 1 && ["--version", "--help", "-h"].includes(top)
      ? READ_ONLY
      : unclassified("a gh global flag this classifier does not know");
  }
  if (top === "api") return classifyApi(rest);
  if (top === "pr") return classifyPr(rest);
  if (top === "run") return classifyRun(rest);
  const sub = rest[0];
  if (top === "auth") {
    if (sub === "status") return READ_ONLY;
    return refused(
      AUTH_HOST_MUTATION,
      "gh auth switch/login/logout mutates the host-wide GitHub CLI account state and is not run by an agent; ask the PO to switch accounts in an attended terminal (use `gh auth status` to inspect accounts read-only)",
    );
  }
  if (top === "release") {
    if (sub === "upload") return refused(ARTIFACT_HANDOFF, "gh release upload hands an artifact over");
    if (sub === "view" || sub === "list") return READ_ONLY;
    return unclassified(
      sub === "create"
        ? "gh release create keeps its separate PO-approval authority (docs/push-release-flow.md) and is not classified here"
        : "a gh release subcommand outside the allowlist",
    );
  }
  if (top === "gist") {
    if (sub === "create") return refused(ARTIFACT_HANDOFF, "gh gist create hands content over");
    if (sub === "view" || sub === "list") return READ_ONLY;
    return unclassified("a gh gist subcommand outside the allowlist");
  }
  if (READ_ONLY_TOP_LEVEL.has(top)) return READ_ONLY;
  if (READ_ONLY_SUBCOMMANDS[top]?.includes(sub)) return READ_ONLY;
  return unclassified("a gh command outside the read-only allowlist");
}

// A redirection operator at the start of a dequoted word: `>` `>>` `>|` `>&` `<` `<&` `<>` `<<` `<<-` `<<<`, with an
// optional file descriptor number or a leading `&` (`2>`, `&>`). A word that IS the operator takes the next word as its
// target (`> out`); otherwise the target is glued on (`2>/dev/null`).
const REDIRECTION_RE = /^(?:[0-9]*|&)(?:<<<|<<-|<<|<>|<&|>&|>\||>>|>|<)/u;
// Commands that only print their arguments: a gh word among them is data (`echo gh pr merge 1`), so the marker rule
// does not apply to them.
const DATA_PRINTERS = new Set(["echo", "printf", "write-output", "write-host"]);
// The marker rule: a gh word (basename gh or gh.exe, optional leading `!`, also glued to a delimiter such as
// `alias.x=!gh`) immediately followed by a subcommand that can deliver, publish or call the API.
const GH_TOKEN_RE = /(?:^|[;&|(){}`'"\\/<>=!,:@])gh(?:\.exe)?$/iu;
const GH_SUBCOMMAND_RE = /^(?:pr|api|release|repo|gist)(?![\w.-])/iu;
// `env -S <string>` (also `-iS`, `--split-string=<string>`) runs a command held in a string.
const ENV_SPLIT_RE = /^(?:--split-string(?:=|$)|-[A-Za-z]*S)/u;
// GH_REPO / GH_HOST assignment (prefix, `env` argument, `export`): the pull request would not target this repository.
const CROSS_REPO_ASSIGNMENT_RE = /(?:^|[^A-Za-z0-9_])GH_(?:REPO|HOST)\+?=/iu;

const wordTokens = (words) => words.flatMap((word) => word.split(/\s+/u)).filter((token) => token !== "");

// A short option of a command-string wrapper glued to its value: `flock /tmp/l -c'gh pr merge 1'` and `env -S'gh pr merge 1'`
// read as ONE word (`-cgh pr merge 1`), so no token is a gh word. Split the option (`-c`, `-S`, also inside a cluster such
// as `-iS`) from its payload, so the payload is scanned exactly like the spaced `-c 'gh pr merge 1'`. Lazy: the first
// `c` / `S` of the cluster is the option.
const GLUED_COMMAND_OPTION_RE = /^-[A-Za-z]*?[cS]/u;
const splitGluedCommandOption = (word) => {
  const glued = GLUED_COMMAND_OPTION_RE.exec(word);
  return glued !== null && glued[0].length < word.length ? [glued[0], word.slice(glued[0].length)] : [word];
};

/** Index of the first token at or after `from` that is not part of a redirection (same operator rule as skipPrefix). */
function skipRedirections(tokens, from) {
  let index = from;
  while (index < tokens.length) {
    const redirection = REDIRECTION_RE.exec(tokens[index]);
    if (redirection === null) break;
    index += redirection[0].length === tokens[index].length ? 2 : 1;
  }
  return index;
}

/**
 * True when any word, or any whitespace-separated token inside a word, is a gh word followed by pr/api/release/repo/gist,
 * redirections (`2>/dev/null`, `2>&1`, `>out`, `&>out`, `< in` and the like) between the two skipped as they are when the
 * command word is located, and a glued `-c<payload>` / `-S<payload>` option split first.
 */
function hasGhMarker(words) {
  const tokens = wordTokens(words.flatMap(splitGluedCommandOption));
  return tokens.some((token, k) => {
    if (!GH_TOKEN_RE.test(token)) return false;
    const next = skipRedirections(tokens, k + 1);
    return next < tokens.length && GH_SUBCOMMAND_RE.test(tokens[next]);
  });
}

const hasCrossRepoAssignment = (words) => wordTokens(words).some((token) => CROSS_REPO_ASSIGNMENT_RE.test(token));

/** Index of the first word at or after `from` that is neither a `NAME=value` assignment nor part of a redirection; -1 if none. */
function skipPrefix(words, from) {
  let index = from;
  while (index < words.length) {
    const word = words[index];
    const redirection = REDIRECTION_RE.exec(word);
    if (redirection !== null) index += redirection[0].length === word.length ? 2 : 1;
    else if (ASSIGNMENT_RE.test(word)) index += 1;
    else return index;
  }
  return -1;
}

/** Index of the next word at or after `from` that is a known executable (gh, wrapper, runner), redirections skipped; -1 if none. */
function nextExecutable(words, from) {
  for (let k = from; k < words.length; k += 1) {
    const redirection = REDIRECTION_RE.exec(words[k]);
    if (redirection !== null) {
      if (redirection[0].length === words[k].length) k += 1;
      continue;
    }
    if (isKnownExecutable(commandBase(words[k]))) return k;
  }
  return -1;
}

/** One simple command (dequoted words): find the command word and classify it. */
function classifySimple(words) {
  let index = 0;
  for (let hops = 0; hops < 16; hops += 1) {
    index = skipPrefix(words, index);
    if (index === -1) return NONE;
    const base = commandBase(words[index]);
    if (base === "gh") return classifyGhArgs(words.slice(index + 1));
    if (TRANSPARENT.has(base)) {
      const next = nextExecutable(words, index + 1);
      const rest = words.slice(index + 1);
      // `env -S <string>` is opaque: the string is a command the classifier cannot read, so the marker rule scans it.
      const envSplit = base === "env" && words.slice(index + 1, next === -1 ? words.length : next).some((w) => ENV_SPLIT_RE.test(w));
      if (envSplit && hasGhMarker(rest)) return unclassified("a gh word inside an env -S string");
      if (next === -1) return hasGhMarker(rest) ? unclassified("a gh word handed to a wrapper this classifier cannot read through") : NONE;
      index = next;
      continue;
    }
    if (OPAQUE_RE.test(base)) {
      // Candidate 29 (Codex greenfield run 3, C5): `node <script>.mjs ... --transport-reference gh` passes `gh` as a data value to a
      // script file, it runs nothing. For node with a script file as its first argument (no -e/-p/--eval/--print or other option
      // before it) the arguments are data, so only the fail-closed marker rule applies (a gh word followed by pr/api/release/...).
      const scriptFile = base === "node" && typeof words[index + 1] === "string" && /^[^-].*\.(?:mjs|cjs|js)$/u.test(words[index + 1]);
      if (scriptFile) return hasGhMarker(words.slice(index + 2)) ? unclassified("a gh word followed by a subcommand among a node script's arguments") : NONE;
      return words.slice(index + 1).some(hasGhWord) ? unclassified("a gh word handed to a shell, interpreter or launcher") : NONE;
    }
    if (DATA_PRINTERS.has(base)) return NONE;
    // Fail closed: a command word this classifier does not know, with a gh word and a delivering subcommand among its words.
    return hasGhMarker(words) ? unclassified("a gh word followed by a subcommand beside a command this classifier does not read") : NONE;
  }
  return unclassified("a wrapper chain too deep to read");
}

function classifyUnderReading(command, reading) {
  const scan = scanShell(command, reading);
  const ghWordPresent = hasGhWord(command) || hasGhWord(scan.view) || scan.words.some(hasGhWord);
  if (!ghWordPresent) return NONE;
  if (scan.unterminated || scan.escapedQuoteOutsideQuotes) {
    return unclassified("an unterminated quote or an escaped quote outside quotes beside a gh word");
  }
  if (NON_ASCII_QUOTE_RE.test(command)) return unclassified("a non-ASCII quote character beside a gh word");
  const lexed = lex(command, scan.regions, reading);
  if (lexed.marker !== null) return unclassified(`${lexed.marker} beside a gh word`);
  if (lexed.unterminated) return unclassified("an unterminated quote beside a gh word");
  // A here-document body is data unless a shell or interpreter receives it.
  const bodies = scan.regions.filter((r) => r.kind === "heredoc-body").map((r) => command.slice(r.start, r.end));
  if (bodies.some(hasGhWord) && scan.words.some((w) => OPAQUE_RE.test(commandBase(w)) || TRANSPARENT.has(commandBase(w)))) {
    return unclassified("a here-document with a gh word beside a shell, interpreter or wrapper");
  }
  let result = NONE;
  let deliveries = 0;
  let reruns = 0;
  for (const segment of lexed.segments) {
    const simple = classifySimple(scanShell(segment, reading).words);
    if (simple.kind === "delivery") deliveries += 1;
    if (simple.kind === "ci-rerun") reruns += 1;
    result = moreSevere(result, simple);
    if (result.kind === "refused") break;
  }
  if (result.kind === "ci-rerun" && hasCrossRepoAssignment(scan.words)) {
    return refused(CROSS_REPO, "GH_REPO or GH_HOST is assigned in the command, so the rerun would not target this repository");
  }
  if (reruns > 1) return unclassified("more than one gh run rerun in one command");
  if (result.kind === "delivery" && hasCrossRepoAssignment(scan.words)) {
    return refused(CROSS_REPO, "GH_REPO or GH_HOST is assigned in the command, so the pull request would not target this repository");
  }
  if (result.kind === "delivery" && deliveries > 1) {
    return refused(BINDING_INCOMPLETE, "more than one delivery action in one command cannot be bound to one head and base");
  }
  return result;
}

// C73 S8 (AC-264, E3): `node <dir>/push-init.mjs ... --transport-reference "!gh auth git-credential"` hands a gh word to the script as the VALUE of its own
// flag (a Git credential helper reference: data, never run here). The absolute-root spelling already classifies `none`; `--root "$PWD"` put a
// substitution beside that word and was refused. The exemption is this one shape and nothing wider: one line, `node` plus a script named
// push-init.mjs, plain words, single quotes and double-quoted spans holding only a plain `$NAME` / `${NAME}`, exactly one spaced
// --transport-reference whose value has no `$` and no gh marker. The value is then replaced by a neutral word and the rest classified as always,
// so any other gh word beside a substitution (and any second command) still refuses.
const PUSH_INIT_HEAD = /^[ \t]*node(?:\.exe)?[ \t]+(?:"(?:[^"\\`$\s]*\/)?push-init\.mjs"|(?:[^\s"'`$\\;&|<>(){}]*\/)?push-init\.mjs)(?=[ \t])/u;
const PUSH_INIT_ARG = /[ \t]+("(?:[^"\\`$]|\$[A-Za-z_]\w*|\$\{[A-Za-z_]\w*\})*"|'[^']*'|[^\s"'`$\\;&|<>(){}]+)/uy;
function withoutPushInitTransportReference(command) {
  const head = PUSH_INIT_HEAD.exec(command);
  if (head === null) return command;
  const args = [];
  let end = head[0].length;
  for (;;) {
    PUSH_INIT_ARG.lastIndex = end;
    const match = PUSH_INIT_ARG.exec(command);
    if (match === null) break;
    args.push(match[1]);
    end = PUSH_INIT_ARG.lastIndex;
  }
  if (command.slice(end).trim() !== "" || /\n/u.test(command.trim())) return command;
  const at = args.indexOf("--transport-reference");
  if (at === -1 || args.indexOf("--transport-reference", at + 1) !== -1 || at + 1 >= args.length) return command;
  const plain = args.map((word) => word.replace(/^(["'])(.*)\1$/su, "$2"));
  const value = plain[at + 1];
  // The marker rule runs over EVERY argument, so a gh word handed over by the value and a subcommand in the next word (`--transport-reference gh pr merge 1`) stays refused.
  if (value.includes("$") || value.startsWith("-") || hasGhMarker(plain)) return command;
  return `${head[0]} ${args.map((word, k) => (k === at + 1 ? "ref" : word)).join(" ")}`;
}

/**
 * classifyGhCommand(command) -- see the header. Total: any non-string or empty input is `none`.
 */
export function classifyGhCommand(command) {
  if (typeof command !== "string" || command === "") return NONE;
  command = withoutPushInitTransportReference(command);
  let result = NONE;
  for (const reading of READINGS) result = moreSevere(result, classifyUnderReading(command, reading));
  return result;
}
