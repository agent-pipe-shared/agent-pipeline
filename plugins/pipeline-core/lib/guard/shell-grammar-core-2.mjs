// SPDX-License-Identifier: SUL-1.0
// Guard module "shell-grammar-core-2" (layer 1), split out of shell-grammar.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { lstatSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import { parseGuardCommand } from "../guard-command-grammar-core.mjs";
import { CLAUDE_BASH_SHELL_DIALECT_PLATFORM } from "./constants.mjs";
import { MAX_AND_CHAIN_SEGMENTS } from "./grammar-denials.mjs";
import { isProjectWritePath } from "./path-containment.mjs";
import { GIT_LOG_CHAIN_ALLOWED_FLAGS, STAT_FORMAT_LONG_OPTIONS } from "./shell-grammar-core-1.mjs";

/**
 * The shared command grammar intentionally rejects physical newlines before it
 * tokenizes a shell command.  That is correct for mutations (a newline can
 * hide an additional command), but unnecessarily rejects a transcript-style
 * diagnostic block even when every line is independently admitted read-only.
 *
 * This local scanner is deliberately narrower than the existing `&&` lane:
 * it activates only when a physical line boundary is present and every part
 * must pass `isReadOnlyDiagnosticCommand` itself.  In particular it does not
 * inherit the `&&` lane's `mkdir -p` convenience exception.  Semicolons,
 * redirects, substitution, pipes, parentheses, escaped newlines, and quoted
 * newlines remain closed; each physical line is merely an alternative spelling
 * of several separate read-only tool calls.
 */
export function splitTopLevelReadOnlyNewlineChain(command) {
  if (typeof command !== "string" || command.trim() === "" || /[\0`]/u.test(command)) return null;
  const parts = [];
  let quote = null;
  let escaped = false;
  let start = 0;
  let sawNewline = false;
  for (let index = 0; index < command.length; index += 1) {
    const char = command[index];
    if (escaped) {
      if (char === "\r" || char === "\n") return null;
      escaped = false;
      continue;
    }
    if (quote !== "'" && char === "\\") {
      escaped = true;
      continue;
    }
    if (quote !== null) {
      if (char === quote) quote = null;
      continue;
    }
    if (char === "'" || char === "\"") {
      quote = char;
      continue;
    }
    if (char === "\r" || char === "\n") {
      const part = command.slice(start, index).trim();
      if (part === "") return null;
      parts.push(part);
      if (char === "\r" && command[index + 1] === "\n") index += 1;
      start = index + 1;
      sawNewline = true;
      continue;
    }
    if (";&<>()|".includes(char)) return null;
  }
  if (quote !== null || escaped || !sawNewline) return null;
  const last = command.slice(start).trim();
  if (last === "") return null;
  parts.push(last);
  if (parts.length < 2 || parts.length > MAX_AND_CHAIN_SEGMENTS) return null;
  return parts;
}

function isChainEligibleGitLogArgs(argv) {
  let maxCountSeen = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (GIT_LOG_CHAIN_ALLOWED_FLAGS.has(arg)) continue;
    if (/^-[1-9][0-9]{0,2}$/u.test(arg)) {
      if (maxCountSeen) return false;
      maxCountSeen = true;
      continue;
    }
    if (arg === "-n") {
      const value = argv[index + 1];
      if (maxCountSeen || typeof value !== "string" || !/^[1-9][0-9]{0,2}$/u.test(value)) return false;
      maxCountSeen = true;
      index += 1;
      continue;
    }
    if (/^--max-count=[1-9][0-9]{0,2}$/u.test(arg)) {
      if (maxCountSeen) return false;
      maxCountSeen = true;
      continue;
    }
    return false;
  }
  return true;
}

// The backlog item's exact "restricted to paths already permitted for agent writes --
// scratch/, scratchpad, `.claude/worktrees/**`" scope, minus `scratchpad`: `scratchpad`
// names an OS-external path (this session's own scratchpad directory, outside the repo),
// never reachable from this in-repo-only classifier -- a path outside `root` can never
// pass the `isProjectWritePath` containment check below, so admitting it here would be a
// silent no-op at best. Deliberately NOT the general `isProjectWritePath` predicate (that
// admits ANY in-repo path, which is exactly the bug this narrowing fixes): a governed but
// not-yet-onboarding-ready session must not be able to create a directory anywhere in the
// repo merely by riding the `&&`-chain family, bypassing the onboarding-readiness gate
// evaluateAfterGrammarAdmission() enforces below. `.claude/worktrees` is repo-relative
// from `root`, matching this file's own path-join convention (`join`, not a raw string).
const CHAIN_ELIGIBLE_MKDIR_PREFIXES = [
  "scratch",
  join(".claude", "worktrees"),
];

/**
 * `mkdir -p` chain eligibility: `isProjectWritePath` is still required (containment / no
 * symlink-escape through an existing ancestor), but it is now an ADDITIONAL check, never
 * the only gate -- the actual restriction is the prefix allowlist above. A target must
 * resolve, relative to `root`, to exactly `scratch/...` or `.claude/worktrees/...`.
 */
function isChainEligibleMkdirTarget(target, root) {
  if (!isProjectWritePath(target, root)) return false;
  const rel = relative(root, resolve(root, target));
  return CHAIN_ELIGIBLE_MKDIR_PREFIXES.some(
    (prefix) => rel === prefix || rel.startsWith(`${prefix}${sep}`),
  );
}

/**
 * The exact small set the backlog item names: git rev-parse, git log (restricted
 * flags), git status, echo, ls, mkdir -p (restricted to scratch/ or .claude/worktrees/,
 * see isChainEligibleMkdirTarget above). `git rev-parse`/`git status`/`ls` are admitted
 * with any argv here because isReadOnlySimpleWords below already admits them
 * unconditionally as single commands -- chaining grants no new authority over what each
 * already does alone. `echo` is admitted with any argv: it has no side effects (no
 * redirect can ride along, since every chain segment below is independently required to
 * parse with zero redirects of its own). Deliberately no `-C`/`-c` support here (unlike
 * the single-command git rule's `-C` handling): keeping the chain family free of the
 * cross-repository-reaching `-C` shape is a deliberate narrowing, not an oversight -- an
 * argv beginning with `-C` or `-c` simply fails every subcommand match below and is
 * refused.
 */
/** C27: true only for an absolute operand that is physically the project root, so a `cd` to it changes nothing the other segments are judged against. */
export function isProjectRootOperand(value, root) {
  if (typeof value !== "string" || !isAbsolute(value)) return false;
  try {
    const [target, project] = [realpathSync(value), realpathSync(root)];
    return process.platform === "win32" ? target.toLowerCase() === project.toLowerCase() : target === project;
  } catch { return false; }
}

export function isChainEligibleSegment(segment, root) {
  const executable = basename(segment.executable).toLowerCase();
  const argv = segment.argv;
  if (executable === "echo") return true;
  // C27 (Claude greenfield): `cd <project root> && <admitted read>` is the most common shape dispatched agents reach for. Every other segment is judged against that root anyway.
  if (executable === "cd") return argv.length === 1 && isProjectRootOperand(argv[0], root);
  if (executable === "ls") return true;
  if (executable === "mkdir") {
    return argv.length === 2 && argv[0] === "-p" && isChainEligibleMkdirTarget(argv[1], root);
  }
  if (executable !== "git") return false;
  const subcommand = argv[0];
  if (subcommand === "rev-parse" || subcommand === "status") return true;
  if (subcommand === "log") return isChainEligibleGitLogArgs(argv.slice(1));
  return false;
}

/**
 * Admits a bare trailing `2>/dev/null` (POSIX) or `2>nul` (Windows) stderr redirect on a
 * command that is ALREADY independently classified read-only on its own, per backlog
 * Proposal point 2. Reuses parseGuardCommand's own redirect parsing (which already
 * respects quoting) rather than a raw-string scan, so a quoted argument that merely LOOKS
 * like a redirect can never be misread as one.
 *
 * `2>&1` is deliberately NOT admitted here: the shared tokenizer treats the `&` inside a
 * redirect target as a segment/operator terminator, so a bare `2>&1` never produces an
 * empty-vs-populated target it can accept -- parseGuardCommand returns parseStatus
 * "denied" for it today, exactly as it does for `&&`. Making `2>&1` parseable would mean
 * widening guard-command-grammar.mjs's tokenizer, out of this dispatch's briefed scope
 * (guard-lifecycle-ready.mjs and its test file only). Disclosed as a drawn boundary, not
 * implemented.
 */
export function isNullDeviceOutputRedirect(redirect, windows = false) {
  return Boolean(redirect)
    && (redirect.fd === 2 || redirect.fd === null)
    && redirect.direction === ">"
    && typeof redirect.target === "string"
    && (windows ? redirect.target.toLowerCase() === "nul" : redirect.target === "/dev/null");
}

export function simpleWordsAllowingTrailingStderrDevNullRedirect(command, root) {
  const parsed = parseGuardCommand(command, root, { platform: CLAUDE_BASH_SHELL_DIALECT_PLATFORM });
  if (parsed.parseStatus !== "accepted"
    || parsed.segments.length !== 1
    || parsed.operators.length !== 0
    || parsed.redirects.length < 1
    || parsed.redirects.length > 2) return null;
  const windows = parsed.dialect === "windows-direct";
  if (!parsed.redirects.every((redirect) => isNullDeviceOutputRedirect(redirect, windows))) return null;
  return [parsed.segments[0].executable, ...parsed.segments[0].argv];
}

// Report-only entry: exact bundled source and one bounded public JSON input.
// No stdin shell redirect, new lifecycle exception or general script lane.
export function isResourceHeadroomReadOnlyInvocation(args, root) {
  try {
    if (!Array.isArray(args) || args.length !== 3 || args[1] !== '--input'
      || typeof args[0] !== 'string' || typeof args[2] !== 'string') return false;
    const script = fileURLToPath(new URL('../../scripts/report-resource-headroom.mjs', import.meta.url));
    if (resolve(root, args[0]) !== script || realpathSync(script) !== script) return false;
    const scriptStat = lstatSync(script);
    if (!scriptStat.isFile() || scriptStat.isSymbolicLink() || scriptStat.nlink !== 1) return false;
    const input = args[2], parts = input.split('/');
    if (input.length === 0 || input.length > 500 || !input.endsWith('.json')
      || /[\\:\x00-\x1f\x7f]/u.test(input)
      || parts.some(part => part === '' || part === '.' || part === '..')
      || ['.git','.ssh','.aws','.codex','.agents','.claude','.pipeline'].includes(parts[0])) return false;
    const physicalRoot = resolve(root), rootStat = lstatSync(physicalRoot);
    if (!rootStat.isDirectory() || rootStat.isSymbolicLink() || realpathSync(physicalRoot) !== physicalRoot) return false;
    let current = physicalRoot;
    for (let index = 0; index < parts.length; index += 1) {
      current = join(current, parts[index]);
      const stat = lstatSync(current);
      if (stat.isSymbolicLink() || realpathSync(current) !== current) return false;
      if (index < parts.length - 1) { if (!stat.isDirectory()) return false; }
      else if (!stat.isFile() || stat.nlink !== 1 || stat.size > 65536) return false;
    }
    // The CLI independently rechecks identity and bytes before report emission.
    // Neither this grammar nor an exit0 report certifies measurement freshness.
    return true;
  } catch { return false; }
}

// LANE (declared under backlog item pipeline.claude-windows-guard-refuses-every-in-repo-read; ALF-C-P1-10, AC-128; PO decision K3, 2026-10-14):
// formatted stat metadata read -- `stat -c|--format <FORMAT> <path...>` (predicate isFormattedStatReadArgs below).
// Bounds (all must hold, anything else is not this lane): the option is the FIRST argument and a separate token, `-c` or `--format` (an
// attached value such as `--format=...` or `-c%a` is refused); <FORMAT> is exactly one of the two fixed strings below, which GNU stat
// treats as inert display data; at least one operand follows; every operand is an existing file or directory that lies inside the project
// root, is not reached through a link or alias (its realpath equals the path itself) and is approved by the passive-read policy
// (a dot-directory file such as .claude/settings.json is judged exactly as plain `stat` and `cat` judge it; credential names stay refused).
// isReadOnlySimpleWords routes every stat call that carries a format-bearing argument (predicate isStatFormatBearingArg below) into this
// lane: `--format` and `--printf` (attached `=value` or a separate value), `-c` and `-f` (also `--file-system`), a clustered short option
// that contains `c` or `f` (`-Lc`, `-cL`, `-Lc%a`) and any unambiguous long-option abbreviation of those (`--form`, `--print`). Only the two
// fixed shapes above are admitted; every other such argument is refused, so no spelling of a format option is admitted through the generic
// flag treatment.
// Pinned by lib/pins/claude-windows-guard-refuses-every-in-repo-read.test.mjs (AP12 admitted shapes, AP13 fail-closed shapes, AP14 attached spellings,
// AP15 --printf, -f, clusters and abbreviations).
export const STAT_METADATA_FORMATS = new Set(["%a %s %n", "%a %s %h %n"]);

export function isStatFormatBearingArg(arg) {
  if (typeof arg !== "string" || arg.length < 2 || arg[0] !== "-") return false;
  if (arg[1] === "-") {
    const name = arg.split("=", 1)[0];
    return name.length > 2 && STAT_FORMAT_LONG_OPTIONS.some((option) => option.startsWith(name));
  }
  return /[cf]/u.test(arg);
}
