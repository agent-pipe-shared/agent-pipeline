// SPDX-License-Identifier: SUL-1.0
// Guard module "shell-grammar-core-1" (layer 0), split out of shell-grammar.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { homedir } from "node:os";
import { lstatSync, realpathSync, statSync } from "node:fs";
import { basename, isAbsolute, join, resolve, sep } from "node:path";
import { isAllowedPassiveReadTarget } from "../passive-read-policy.mjs";
import { expandBooleanShortClusters, gitShowObjectOperand, isBoundedFilenameFilter, isContainedGitObjectSpec, parseGuardCommand } from "../guard-command-grammar-core.mjs";
import { BOUNDED_PIPELINE_ADDITIONAL_ROOTS, CLAUDE_BASH_SHELL_DIALECT_PLATFORM } from "./constants.mjs";
import { MAX_AND_CHAIN_SEGMENTS } from "./grammar-denials.mjs";
import { commandPath, isRealpathedWithinBoundary, rawReadCandidatePath } from "./path-containment.mjs";

export function simpleWords(command, root, options = {}) {
  const parsed = parseGuardCommand(command, root, options);
  if (parsed.parseStatus !== "accepted"
    || parsed.segments.length !== 1
    || parsed.operators.length !== 0
    || parsed.redirects.length !== 0) return null;
  return [parsed.segments[0].executable, ...parsed.segments[0].argv];
}

export function exactRoot(args, root, index) {
  return args[index] === "--root" && args[index + 1] === root;
}

// NVA-BOOTADMIT-2 (backlog: onboarding/runner-profile-migration allowlist admitted a flag
// SET only in one fixed order, so a caller that wrote the same flags in a different order --
// or, for intake-consent-apply, omitted an individually-optional value flag its own library
// function never required -- fell through to refusal even though the underlying command was
// exactly as sanctioned as the canonical ordering). Matches an argv TAIL (flags only; the
// caller has already peeled off any fixed leading subcommand/positional tokens such as
// `apply` or `plan repair`) against a declared per-subcommand spec, order-insensitive on the
// flag SET while staying exact on everything else:
//   - `spec.required` / `spec.optional`: sets of bare flags (e.g. `--activate`) that consume
//     only themselves; the only difference between the two is whether the flag has to have
//     been seen by the end of the walk.
//   - `spec.requiredValue` / `spec.optionalValue`: maps from a value flag to its validator.
//     A value flag consumes itself plus exactly the next token, which the validator must
//     accept; the only difference between the two maps is whether the flag has to have been
//     seen by the end of the walk.
// An unknown flag, a duplicated flag, a value flag with a missing or failing value, or a
// leftover positional token where nothing is declared all fall through to no-match -- the
// walk only ever advances by consuming a declared token (plus its value, for a value flag),
// so anything else it encounters ends the match immediately.
//   - `spec.requiredValueOneOf`: a map from value flag to validator of which EXACTLY ONE
//     must be present (NVA-INTAKEARGV-1). It consumes its value like any other value flag;
//     the difference is only in the end-of-walk check. Zero alternatives supplied, or two,
//     both fall through to no-match -- so this never widens the admitted set beyond "one of
//     these, and only one".
export function matchFlagSpec(argsTail, spec) {
  const required = spec.required ?? {};
  const optional = spec.optional ?? {};
  const requiredValue = spec.requiredValue ?? {};
  const optionalValue = spec.optionalValue ?? {};
  const requiredValueOneOf = spec.requiredValueOneOf ?? {};
  const seen = new Set();
  let index = 0;
  while (index < argsTail.length) {
    const token = argsTail[index];
    if (Object.prototype.hasOwnProperty.call(required, token)
      || Object.prototype.hasOwnProperty.call(optional, token)) {
      if (seen.has(token)) return false;
      seen.add(token);
      index += 1;
      continue;
    }
    let validator;
    if (Object.prototype.hasOwnProperty.call(requiredValue, token)) validator = requiredValue[token];
    else if (Object.prototype.hasOwnProperty.call(requiredValueOneOf, token)) validator = requiredValueOneOf[token];
    else validator = optionalValue[token];
    if (validator !== undefined) {
      if (seen.has(token)) return false;
      const value = argsTail[index + 1];
      if (value === undefined || !validator(value)) return false;
      seen.add(token);
      index += 2;
      continue;
    }
    return false;
  }
  const oneOfFlags = Object.keys(requiredValueOneOf);
  if (oneOfFlags.length > 0 && oneOfFlags.filter((flag) => seen.has(flag)).length !== 1) return false;
  return Object.keys(required).every((flag) => seen.has(flag))
    && Object.keys(requiredValue).every((flag) => seen.has(flag));
}

// Shared by every bounded-pipeline SINK below (isBoundedGrepPipeline's own grep-to-grep leg,
// and now isBoundedCatPipeline's grep-to-grep leg too): the identical single-command grep
// argv rule (`--files-with-matches` excluded, nothing else restricted) this file already
// applies outside a pipeline (isReadOnlySimpleWords below). Factored out once so a second
// pipeline SOURCE never means a second, parallel copy of this rule -- NVA-CATPIPE-1 briefing
// field 3, "reuse the SAME argv predicates the existing grep/head sinks already use".
function isValidPipelineGrepArgs(sinkArgv) {
  const safeFlags = new Set(["-n", "--line-number", "-i", "--ignore-case", "-F", "--fixed-strings", "-E", "--extended-regexp", "-v", "--invert-match", "-c", "--count"]);
  // C22B: a cluster of flags this sink admits on their own (`-ic`) is read as those flags; the sink keeps its own, narrower set (no -o, -H, -h).
  const argv = expandBooleanShortClusters(sinkArgv, safeFlags);
  let index = 0;
  while (safeFlags.has(argv[index])) index += 1;
  const endedOptions = argv[index] === "--";
  if (endedOptions) index += 1;
  return index === argv.length - 1 && typeof argv[index] === "string" && argv[index] !== ""
    && (endedOptions || !argv[index].startsWith("-"));
}

function isValidScopedPipelineGrepSourceArgs(argv, root, extraRoots) {
  return isSafeExactGrepArgs(argv, root, extraRoots);
}

// Shared by every bounded-pipeline SINK ending in `head`: the exact two-token `-n N` shape
// (N in the same canonical 1..500 range guard-command-grammar.mjs's rg-to-head pipeline
// uses) isBoundedGrepPipeline already enforced inline.
//
// NVA-I-GRAMMAR: the combined `head -N` form (backlog: 2026-08-27-shell-grammar-reads-quoted-
// content-as-shell-syntax.md, repro 3) is now admitted here too, mirroring the identical
// `headOk` bound guard-command-grammar.mjs's own isBoundedReadOnlyPipeline (rg-to-head) has
// used since GF-078 bug 2 -- same canonical 1..500 range, same regex shape, checked both ways.
// `head -N` was previously refused for grep-to-head/cat-to-head while already admitted for
// rg-to-head: the identical bounded read, refused only because of which command sourced it.
const HEAD_PIPELINE_COUNT = /^(?:[1-9]|[1-9][0-9]|[1-4][0-9]{2}|500)$/u;

function isValidPipelineHeadArgs(argv) {
  return (argv.length === 2 && argv[0] === "-n" && HEAD_PIPELINE_COUNT.test(argv[1]))
    || (argv.length === 1 && argv[0].startsWith("-") && argv[0] !== "-"
      && HEAD_PIPELINE_COUNT.test(argv[0].slice(1)));
}

// Dynamic symbol inspection is data parsing, never execution of the operand.
// Keep its complete argv closed: GNU response files can introduce loader/output
// options, so even a physically safe @file must not reach objdump's expander.
export function isSystemDiagnosticSource(segment, root, extraRoots) {
  // A project executable merely named objdump is not the diagnostic tool.
  const name = segment.executable;
  const args = segment.argv;
  if (name === "objdump" || (process.platform === "win32" && name === "objdump.exe")) {
    return args.length === 2 && ["-T", "--dynamic-syms"].includes(args[0])
      && !args[1].startsWith("-") && !args[1].startsWith("@")
      && isSafeExactPassiveFile(args[1], root, extraRoots);
  }
  return false;
}

export function isSystemDiagnosticName(name) {
  return ["objdump", "objdump.exe", "ldconfig"].includes(basename(name).toLowerCase());
}

export function isSystemDiagnosticPart(command, root) {
  const parsed = parseGuardCommand(command, root, { platform: CLAUDE_BASH_SHELL_DIALECT_PLATFORM });
  return parsed.parseStatus === "accepted"
    && parsed.segments.some((segment) => isSystemDiagnosticName(segment.executable));
}

export function isBoundedSystemDiagnosticPipeline(parsed, root, extraRoots) {
  if (parsed.parseStatus !== "accepted" || parsed.segments.length !== 2
    || parsed.operators.length !== 1 || parsed.operators[0].operator !== "|"
    || parsed.redirects.length !== 0
    || !isSystemDiagnosticSource(parsed.segments[0], root, extraRoots)) return false;
  const windows = parsed.dialect === "windows-readonly-pipeline";
  const sink = parsed.segments[1];
  const name = sink.executable;
  return name === (windows ? "grep.exe" : "grep") ? isValidPipelineGrepArgs(sink.argv)
    : name === (windows ? "head.exe" : "head") && isValidPipelineHeadArgs(sink.argv);
}

/**
 * Extends the bounded read-only pipeline family (guard-command-grammar.mjs's
 * isBoundedReadOnlyPipeline, rg-to-rg/rg-to-head only) with the "grep-to-grep"
 * and "grep-to-head" shapes: the same closed, bounded two-segment structure
 * already admitted for rg, applied to grep, because a bare `grep ... | head`
 * pipeline is the most frequent read-only diagnostic shape actually rejected
 * in practice (backlog/items/2026-07-26-readonly-command-guard-classification.md;
 * specs/sprint-phoenix-epic/RECOVERY.md R-02). Deliberately kept LOCAL to this
 * file rather than added to guard-command-grammar.mjs: this dispatch's briefed
 * scope is exactly guard-lifecycle-ready.mjs, the Dev-Plan gate file, and their
 * test files -- guard-command-grammar.mjs is a separate, unbriefed file, so this
 * duplicates only the bounded head-count/redirect shape already proven safe for
 * rg (never a general shell composer). The grep source/sink argv predicate
 * itself is identical to the already-accepted single-command grep rule below
 * (`--files-with-matches` excluded) -- this recognizes the SAME already-safe
 * command now composed via one bounded pipe, nothing more permissive.
 */
export function isBoundedGrepPipeline(parsed, root, extraRoots = BOUNDED_PIPELINE_ADDITIONAL_ROOTS) {
  if (!parsed || parsed.parseStatus !== "accepted"
    || parsed.segments.length !== 2
    || parsed.operators.length !== 1
    || parsed.operators[0].operator !== "|"
    || parsed.redirects.length > 1) return false;
  const windows = parsed.dialect === "windows-readonly-pipeline";
  const expectedGrep = windows ? "grep.exe" : "grep";
  const sourceName = basename(parsed.segments[0].executable).toLowerCase();
  if (sourceName !== expectedGrep) return false;
  if (!isValidScopedPipelineGrepSourceArgs(parsed.segments[0].argv, root, extraRoots)) return false;
  const sinkName = basename(parsed.segments[1].executable).toLowerCase();
  if (sinkName === expectedGrep) {
    return parsed.redirects.length === 0 && isValidPipelineGrepArgs(parsed.segments[1].argv);
  }
  if (sinkName !== (windows ? "head.exe" : "head")) return false;
  if (parsed.redirects.length === 1) {
    const redirect = parsed.redirects[0];
    if (redirect.segment !== 0 || redirect.fd !== 2 || redirect.direction !== ">"
      || (windows ? redirect.target.toLowerCase() !== "nul" : redirect.target !== "/dev/null")) return false;
  }
  return isValidPipelineHeadArgs(parsed.segments[1].argv);
}

// NVA-CATPIPE-1: the exact GNU/POSIX `cat` flags this predicate admits alongside one or more
// read paths, chosen deliberately narrow and as an ALLOWLIST (unlike isValidPipelineGrepArgs
// above, which is a denylist -- grep's flag surface changes WHAT matches, so excluding the one
// unsafe flag is the safe shape; cat's flags only ever change how already-read bytes are
// DISPLAYED, never which bytes are read or whether anything is written, so admitting a fixed,
// closed set and refusing everything else is both safe and simple). Every entry is a pure
// formatting toggle (numbering lines, marking line ends/tabs, showing non-printing characters,
// squeezing blank runs) or `-u` (unbuffered output, POSIX cat's only other defined flag) --
// none writes, none changes which paths are read. A flag this set does not recognise falls
// through to refusal below (fails closed), never silently ignored.
const CAT_PIPELINE_DISPLAY_FLAGS = new Set([
  "-A", "--show-all",
  "-b", "--number-nonblank",
  "-e",
  "-E", "--show-ends",
  "-n", "--number",
  "-s", "--squeeze-blank",
  "-t",
  "-T", "--show-tabs",
  "-u",
  "-v", "--show-nonprinting",
]);

// Cat source operands use the same exact-path policy as direct passive reads.
function isApprovedCatPipelineReadPath(value, root, extraRoots = []) {
  return typeof value === "string" && !value.startsWith("-")
    && isAllowedPassiveReadTarget(value, {
      rootDir: root, recursive: true, additionalRecursiveRoots: extraRoots,
    });
}

// cat's argv, source side: zero or more CAT_PIPELINE_DISPLAY_FLAGS entries (an optional `--`
// ends flag parsing, matching ordinary shell convention), then one or more read paths, each
// approved by isApprovedCatPipelineReadPath above. At least one path is required -- a `cat`
// with no path argument reads stdin only, which is not a file read this pipeline family
// exists to admit.
function isValidCatPipelineSourceArgs(argv, root, extraRoots = []) {
  let afterDashDash = false;
  const paths = [];
  for (const arg of argv) {
    if (!afterDashDash && arg === "--") { afterDashDash = true; continue; }
    if (!afterDashDash && arg.startsWith("-") && arg !== "-") {
      if (!CAT_PIPELINE_DISPLAY_FLAGS.has(arg)) return false;
      continue;
    }
    paths.push(arg);
  }
  return paths.length > 0 && paths.every((path) => isApprovedCatPipelineReadPath(path, root, extraRoots));
}

/**
 * NVA-CATPIPE-1. Extends the same bounded pipeline family isBoundedGrepPipeline established
 * (above) with a `cat`-sourced source: `cat <paths...> | grep ...` and
 * `cat <paths...> | head -n N`. Measured 2026-08-27: `cat <repo-file> | grep -c open` was
 * refused GUARD-OPERATOR-UNAPPROVED in this repository, and in a different governed
 * repository `cat .claude/pipeline.yaml .claude/pipeline.json .claude/settings.json | grep -E
 * '...'` was refused GUARD-GATE-STRENGTH-SHELL even though that refusal's own text claims cat
 * reads are admitted -- true only for the single-command form until now.
 *
 * Sink half identical to isBoundedGrepPipeline: the same isValidPipelineGrepArgs /
 * isValidPipelineHeadArgs helpers, one sink rule shared by both sources, never a second
 * parallel copy. Source half validated by isValidCatPipelineSourceArgs above -- see that
 * function and CAT_PIPELINE_DISPLAY_FLAGS for the flag-allowlist and path-restriction
 * rationale (deliberately narrower than the existing single-command `cat` rule).
 */
// CGF-10 (PO tile 2026-11-09): `nl` numbers the lines of one contained file. Only the all-lines body style is admitted, no other option.
export function isNumberedFileReadArgs(args, root, extraRoots) {
  const flags = args[0] === "-ba" ? 1 : args[0] === "-b" && args[1] === "a" ? 2 : 0;
  const operands = args.slice(flags);
  return operands.length === 1 && !operands[0].startsWith("-") && isSafeExactPassiveFile(operands[0], root, extraRoots);
}

const READER_ONLY_PIPELINE_NAMES = new Set(["cat", "head", "tail", "wc", "stat", "file", "ls", "rg", "grep", "nl"]);
const RG_GREP_VALUE_FLAGS = new Set([
  "-e", "--regexp", "-g", "--glob", "-m", "--max-count", "-A", "-B", "-C",
  "-t", "--type", "-T", "--type-not", "--include", "--exclude", "--exclude-dir",
  "--max-depth", "--sort", "--sortr", "--color", "--colors", "--encoding",
  "-E", "--engine", "--pre", "-j", "--threads", "-M", "--max-columns",
  "--field-match-separator", "--replace", "-r",
]);

function isSafeReaderOnlySegmentArgs(execName, argv, root) {
  const isSearch = execName === "rg" || execName === "grep";
  let afterDashDash = false;
  let patternConsumed = false;
  let sawPatternFlag = false;
  let expectFlagFile = false;
  let skipNextValue = false;
  for (const arg of argv) {
    if (skipNextValue) {
      skipNextValue = false;
      if (expectFlagFile) {
        expectFlagFile = false;
        const candidate = rawReadCandidatePath(arg, root);
        if (!((candidate === null || isRealpathedWithinBoundary(candidate, root)) && isApprovedSingleCommandReadArg(arg, root, []))) return false;
      }
      continue;
    }
    if (!afterDashDash && arg === "--") { afterDashDash = true; continue; }
    if (!afterDashDash && arg.startsWith("-") && arg !== "-") {
      if (isSearch) {
        if (arg === "-e" || arg === "--regexp") { sawPatternFlag = true; skipNextValue = true; continue; }
        if (arg === "-f" || arg === "--file") { expectFlagFile = true; skipNextValue = true; continue; }
        if (RG_GREP_VALUE_FLAGS.has(arg)) { skipNextValue = true; continue; }
      }
      const candidate = rawReadCandidatePath(arg, root);
      if (!((candidate === null || isRealpathedWithinBoundary(candidate, root)) && isApprovedSingleCommandReadArg(arg, root, []))) return false;
      continue;
    }
    if (isSearch && !sawPatternFlag && !patternConsumed) {
      patternConsumed = true;
      continue;
    }
    const candidate = rawReadCandidatePath(arg, root);
    if (!((candidate === null || isRealpathedWithinBoundary(candidate, root)) && isApprovedSingleCommandReadArg(arg, root, []))) return false;
  }
  return true;
}

/**
 * CGF-10 (PO tile 2026-11-09): only plain readers joined by pipes, every operand an admitted passive target. Refused forms of this shape are a
 * spelling question and offer no signed override. A credential or outside-root operand is not harmless and keeps its existing refusal.
 */
export function isReaderOnlyPipeline(parsed, root) {
  return parsed?.parseStatus === "accepted"
    && parsed.redirects.every((redirect) => redirect.fd === 2 && redirect.direction === ">"
      && (redirect.target === "/dev/null" || redirect.target.toLowerCase() === "nul"))
    && parsed.segments.length >= 2
    && parsed.operators.every((entry) => entry.operator === "|")
    && parsed.segments.every((segment) => {
      const execName = basename(segment.executable).toLowerCase().replace(/\.exe$/u, "");
      return READER_ONLY_PIPELINE_NAMES.has(execName) && isSafeReaderOnlySegmentArgs(execName, segment.argv, root);
    });
}

function splitReaderOnlyChainSegments(command) {
  if (typeof command !== "string" || command.trim() === "" || /[\0\r\n`]/u.test(command)) return null;
  const parts = [];
  let quote = null;
  let escaped = false;
  let start = 0;
  for (let index = 0; index < command.length; index += 1) {
    const char = command[index];
    if (escaped) { escaped = false; continue; }
    if (quote !== "'" && char === "\\") { escaped = true; continue; }
    if (quote !== null) {
      if (quote === "\"" && char === "$") return null;
      if (char === quote) quote = null;
      continue;
    }
    if (char === "'" || char === "\"") { quote = char; continue; }
    if ((char === "&" && command[index + 1] === "&") || (char === "|" && command[index + 1] === "|")) {
      parts.push(command.slice(start, index).trim());
      start = index + 2;
      index += 1;
      continue;
    }
    if ("$<>()|&".includes(char)) return null;
    if (char === ";") {
      parts.push(command.slice(start, index).trim());
      start = index + 1;
    }
  }
  if (quote !== null || escaped) return null;
  parts.push(command.slice(start).trim());
  if (parts.length < 2 || parts.some((part) => part === "")) return null;
  return parts;
}

function tokenizeSimpleChainSegment(segment) {
  const words = [];
  let current = "";
  let inWord = false;
  let quote = null;
  let escaped = false;
  for (let index = 0; index < segment.length; index += 1) {
    const char = segment[index];
    if (escaped) { current += char; escaped = false; inWord = true; continue; }
    if (quote !== "'" && char === "\\") { escaped = true; inWord = true; continue; }
    if (quote !== null) {
      if (char === quote) { quote = null; continue; }
      current += char;
      inWord = true;
      continue;
    }
    if (char === "'" || char === "\"") { quote = char; inWord = true; continue; }
    if (/\s/u.test(char)) {
      if (inWord) { words.push(current); current = ""; inWord = false; }
      continue;
    }
    current += char;
    inWord = true;
  }
  if (quote !== null || escaped) return null;
  if (inWord) words.push(current);
  return words.length > 0 ? words : null;
}

export function isReaderOnlyRejectedChain(command, root) {
  const segments = splitReaderOnlyChainSegments(command);
  if (segments === null) return false;
  return segments.every((segment) => {
    const words = tokenizeSimpleChainSegment(segment);
    if (words === null) return false;
    const execName = basename(words[0]).toLowerCase().replace(/\.exe$/u, "");
    return READER_ONLY_PIPELINE_NAMES.has(execName) && isSafeReaderOnlySegmentArgs(execName, words.slice(1), root);
  });
}

export function isBoundedCatPipeline(parsed, root, extraRoots = []) {
  if (!parsed || parsed.parseStatus !== "accepted"
    || parsed.segments.length !== 2
    || parsed.operators.length !== 1
    || parsed.operators[0].operator !== "|"
    || parsed.redirects.length > 1) return false;
  const windows = parsed.dialect === "windows-readonly-pipeline";
  const expectedCat = windows ? "cat.exe" : "cat";
  const sourceName = basename(parsed.segments[0].executable).toLowerCase();
  const numbered = sourceName === (windows ? "nl.exe" : "nl");
  if (sourceName !== expectedCat && !numbered) return false;
  if (!(numbered ? isNumberedFileReadArgs(parsed.segments[0].argv, root, extraRoots)
    : isValidCatPipelineSourceArgs(parsed.segments[0].argv, root, extraRoots))) return false;
  const sinkName = basename(parsed.segments[1].executable).toLowerCase();
  const expectedGrep = windows ? "grep.exe" : "grep";
  if (sinkName === expectedGrep) {
    return parsed.redirects.length === 0 && isValidPipelineGrepArgs(parsed.segments[1].argv);
  }
  // CGF-10: a numbered excerpt is usually the end of a file, so `nl` also takes the `tail` sink.
  const numberedTail = numbered && sinkName === (windows ? "tail.exe" : "tail");
  if (sinkName !== (windows ? "head.exe" : "head") && !numberedTail) return false;
  if (parsed.redirects.length === 1) {
    const redirect = parsed.redirects[0];
    if (redirect.segment !== 0 || redirect.fd !== 2 || redirect.direction !== ">"
      || (windows ? redirect.target.toLowerCase() !== "nul" : redirect.target !== "/dev/null")) return false;
  }
  return isValidPipelineHeadArgs(parsed.segments[1].argv);
}

/**
 * NVA-CF-GITPIPEALLOWLIST. Extends the same bounded pipeline family isBoundedGrepPipeline/
 * isBoundedCatPipeline established with a `git`-sourced source, scoped to `head` only:
 * `git <read-only-subcommand> ... | head -n N` / `git <read-only-subcommand> ... | head -N`.
 * Measured live this session: `git log | head` was refused GUARD-PARSE-UNSUPPORTED even though
 * `git log` alone is already unconditionally trusted read-only (isReadOnlySimpleWords' git
 * branch, via isReadOnlyGitSubcommand below).
 *
 * Subcommand trust is the SAME predicate the single-command git rule uses -- isReadOnlyGitSubcommand,
 * factored out of isReadOnlySimpleWords below so the two can never diverge; this pipeline family
 * never admits a git subcommand the single-command form doesn't already trust. Unlike that
 * single-command form (which applies no path restriction to git's own arguments), every non-flag
 * source argument is additionally scoped to the project root via the identical
 * isApprovedSingleCommandReadArg containment check the un-piped rg/grep/cat/head/tail/wc/stat/file
 * family already applies -- deliberately narrower than the single-command git rule, the same
 * discipline NVA-CATPIPE-1 already applied to the cat pipeline family for the same reason.
 *
 * Sink half identical to isBoundedGrepPipeline/isBoundedCatPipeline's head leg: `head` only
 * (no grep sink for git -- out of this dispatch's scope), same canonical 1..500 bound, same
 * optional trailing `2>/dev/null`.
 */
// C73 R1 (Codex Critic fa31 87-93): a reviewer compares the hash of one blob with a receipt. `sha256sum <path>` hashes only the checked-out file, never an older revision or a blob id, so the one
// bounded shape `git [--no-pager] cat-file (blob|-p) <object> | sha256sum [-]` / `| shasum -a 256 [-]` is a read: the source prints one object the repository already holds (a 7..40 digit id, or
// `<rev>:<path>` through the SAME contained-object checks as the git-show lane, so a hidden, dash-led or escaping path stays refused) and the sink prints a digest of that stdout. Exactly two
// segments, no redirect (not even 2>/dev/null), no other cat-file mode (--batch, -e, -t, --textconv ...), no git option but --no-pager, no hash flag but `-a 256` and the stdin dash (so -c / --check
// never reads a file), and exact executable names, never a project script of the same basename.
const GIT_BLOB_ID = /^[0-9a-fA-F]{7,40}$/u;
function isGitBlobHashSink({ executable, argv }) {
  if (executable === "sha256sum") return argv.length === 0 || (argv.length === 1 && argv[0] === "-");
  return executable === "shasum" && (argv.length === 2 || (argv.length === 3 && argv[2] === "-")) && argv[0] === "-a" && argv[1] === "256";
}

function isGitBlobHashPipeline(parsed, root, extraRoots = BOUNDED_PIPELINE_ADDITIONAL_ROOTS) {
  if (parsed.dialect === "windows-readonly-pipeline" || parsed.redirects.length !== 0) return false;
  const [source, sink] = parsed.segments;
  if (source.executable !== "git" || !isGitBlobHashSink(sink)) return false;
  let args = source.argv[0] === "--no-pager" ? source.argv.slice(1) : source.argv, targetRoot = root;
  if (args[0] === "-C") { targetRoot = resolveGitCPipelineTarget(args[1], root, extraRoots); if (targetRoot === null) return false; args = args.slice(2); if (args[0] === "--no-pager") args = args.slice(1); }
  return args.length === 3 && args[0] === "cat-file" && (args[1] === "blob" || args[1] === "-p")
    && (GIT_BLOB_ID.test(args[2]) || isContainedGitObjectSpec(args[2], targetRoot));
}

export function isBoundedGitPipeline(parsed, root, extraRoots = BOUNDED_PIPELINE_ADDITIONAL_ROOTS) {
  if (parsed?.parseStatus === "accepted" && parsed.segments.length === 2 && parsed.operators.length === 1
    && parsed.operators[0].operator === "|" && isGitBlobHashPipeline(parsed, root, extraRoots)) return true;
  if (!parsed || parsed.parseStatus !== "accepted"
    || parsed.segments.length !== 2
    || parsed.operators.length !== 1
    || parsed.operators[0].operator !== "|"
    || parsed.redirects.length > 1) return false;
  const windows = parsed.dialect === "windows-readonly-pipeline";
  const expectedGit = windows ? "git.exe" : "git";
  const sourceName = basename(parsed.segments[0].executable).toLowerCase();
  if (sourceName !== expectedGit) return false;
  const sourceArgv = parsed.segments[0].argv;
  if (sourceArgv.length === 0) return false;
  let index = 0;
  // D114: at most one `-C <repo>`, resolved by resolveGitCPipelineTarget below; every operand is then judged against THAT directory.
  let gitDir = null;
  for (;;) {
    const flag = sourceArgv[index];
    if (["--no-pager", "-p", "--literal-pathspecs"].includes(flag)) { index += 1; continue; }
    if (flag === "-C" && gitDir === null) {
      gitDir = resolveGitCPipelineTarget(sourceArgv[index + 1], root, extraRoots);
      if (gitDir === null) return false;
      index += 2;
      continue;
    }
    break;
  }
  const subcommand = sourceArgv[index];
  const subargs = sourceArgv.slice(index + 1);
  if (gitDir !== null) {
    if (!isGitCPipelineOperandsAdmitted(subcommand, subargs, gitDir)) return false;
  } else {
    if (!isReadOnlyGitSubcommand(subcommand, subargs)) return false;
    if (!areGitObjectSpecOperandsContained(subcommand, subargs, root)) return false;
    if (!areGitPipelineOperandsContained(subargs, root, extraRoots)) return false;
    if (!areGitReadOperandsInsideRoot(subcommand, subargs, root)) return false;
  }
  const sinkName = basename(parsed.segments[1].executable).toLowerCase();
  // D114 (PO tile decision 2026-10-22): `tail` is the second admitted sink -- same 1..500 count spellings, same optional
  // trailing 2>/dev/null, same source rules (including -C). No other sink.
  if (sinkName !== (windows ? "head.exe" : "head") && sinkName !== (windows ? "tail.exe" : "tail")) return false;
  if (parsed.redirects.length === 1) {
    const redirect = parsed.redirects[0];
    if ((redirect.segment !== 0 && redirect.segment !== 1) || redirect.fd !== 2 || redirect.direction !== ">"
      || (windows ? redirect.target.toLowerCase() !== "nul" : redirect.target !== "/dev/null")) return false;
  }
  return isValidPipelineHeadArgs(parsed.segments[1].argv);
}

// Git operand classification for the bounded git-to-head pipeline (AC-102). A git operand is
// not always a filesystem path: revisions (HEAD, HEAD~1, abbreviated SHAs, refs) and <rev>:<path>
// object names are git syntax. The existing containment check stays the first and default test;
// only a token that FAILS it may be re-admitted, and only as (a) a strictly shaped revision or
// (b) <strict-revision>:<path> whose <path> part passes the same containment check. Paths after
// `--` always keep the plain check, and a numeric value after -n/--max-count/-U/--unified is
// consumed as the flag's value instead of being treated as a path.
const GIT_VALUE_FLAGS = new Set(["-n", "--max-count", "-U", "--unified"]);

const GIT_REV_ATOM = String.raw`(?:(?:HEAD|ORIG_HEAD|FETCH_HEAD|MERGE_HEAD|CHERRY_PICK_HEAD)|[0-9a-f]{4,40}|refs/(?:heads|tags|remotes)/[A-Za-z0-9._/-]+|origin/[A-Za-z0-9._-]+(?:/[A-Za-z0-9._-]+)*)(?:[~^][0-9]*)*`;

const GIT_REV_PATTERN = new RegExp(`^${GIT_REV_ATOM}(?:\\.{2,3}${GIT_REV_ATOM})?$`, "u");

function isStrictGitRevision(token) {
  return !/(?:^|\/)\.\.(?:\/|$)/u.test(token) && GIT_REV_PATTERN.test(token);
}

function isGitRevisionOperand(arg, root, extraRoots) {
  if (isStrictGitRevision(arg)) return true;
  if (/^[A-Za-z]:[\\/]/u.test(arg)) return false;
  const colon = arg.indexOf(":");
  if (colon <= 0) return false;
  const rev = arg.slice(0, colon);
  const path = arg.slice(colon + 1);
  if (!isStrictGitRevision(rev)) return false;
  if (path === "") return true;
  if (path.startsWith("/") || path.startsWith("~") || path.includes("\\")) return false;
  return isApprovedSingleCommandReadArg(path, root, extraRoots);
}

// A `<rev>:<path>` operand names a git object, not a host path. Whichever lane matches -- the dedicated git-show lane in
// hooks/guard-command-grammar.mjs or this generic one -- it clears the same checks (ALF-C-P1-10G, AC-128, pin
// lib/pins/claude-windows-guard-refuses-every-in-repo-read.test.mjs AP11): `show` only, `HEAD` or a 7..40 digit hex revision, and a
// contained path with no hidden, dash-led or empty part. The operand check below judges the path half like a host path, which
// admitted hidden, dash-led, aliased and empty-part paths, other revisions, extra flags and other subcommands. This only adds
// refusals: every other operand shape keeps its existing verdict, and a `-U N`/`--unified N` style numeric value flag stays admitted.
function isGitObjectSpecOperand(arg) {
  return !arg.startsWith("-") && !/^[A-Za-z]:[\\/]/u.test(arg) && arg.includes(":");
}

function areGitObjectSpecOperandsContained(subcommand, subargs, root) {
  if (!subargs.some(isGitObjectSpecOperand)) return true;
  if (subcommand !== "show") return false;
  const operands = [];
  for (let i = 0; i < subargs.length; i += 1) {
    if (GIT_VALUE_FLAGS.has(subargs[i]) && /^[0-9]+$/u.test(subargs[i + 1] ?? "")) { i += 1; continue; }
    operands.push(subargs[i]);
  }
  // K97: one object operand plus at most one plain `--format=<fmt>` and one trailing `--` (the shape is defined once, in the grammar module).
  const spec = gitShowObjectOperand(operands);
  return spec !== null && isContainedGitObjectSpec(spec, root);
}

function areGitPipelineOperandsContained(subargs, root, extraRoots) {
  let afterDashDash = false;
  for (let i = 0; i < subargs.length; i += 1) {
    const arg = subargs[i];
    if (!afterDashDash && arg === "--") { afterDashDash = true; continue; }
    if (isApprovedSingleCommandReadArg(arg, root, extraRoots)) {
      if (!afterDashDash && GIT_VALUE_FLAGS.has(arg) && /^[0-9]+$/u.test(subargs[i + 1] ?? "")) i += 1;
      continue;
    }
    if (afterDashDash || arg.startsWith("-")) return false;
    if (!isGitRevisionOperand(arg, root, extraRoots)) return false;
  }
  return true;
}

// D114 (PO decision 2026-10-22): `git -C <repo> show|log|diff|ls-files|cat-file ... | head -n N`, READ forms only. The -C target is
// the SAME real, non-symlink directory inside the project/approved roots the un-piped `git -C` already requires, additionally a
// repository top level (it has a `.git` entry, so `<rev>:<path>` and pathspecs mean the same directory the screen judges) and
// cleared by the passive-read credential screen as a directory. Every operand is then judged against THAT directory with the same
// functions the plain pipeline uses, and may not leave it. Nothing else changes: a second -C, a flag-shaped, glob, expansion or
// escaping target, and every non-read subcommand are refused.
const GIT_C_PIPELINE_SUBCOMMANDS = new Set(["show", "log", "diff", "ls-files", "cat-file"]);

const GIT_CAT_FILE_MODES = new Set(["-p", "-t", "-s", "-e"]);

const GIT_LS_FILES_FLAGS = new Set(["-c", "--cached", "-d", "--deleted", "-m", "--modified", "-s", "--stage", "-u", "--unmerged",
  "-z", "--full-name", "--error-unmatch", "--exclude-standard", "--deduplicate", "--eol"]);

function resolveGitCPipelineTarget(target, root, extraRoots) {
  if (typeof target !== "string" || target === "" || target.startsWith("-") || /[\0$`*?\[\]{}~\\]/u.test(target)) return null;
  try {
    const directory = resolve(root, target);
    const facts = lstatSync(directory);
    if (!facts.isDirectory() || facts.isSymbolicLink()) return null;
    const physical = realpathSync(directory);
    if (!isApprovedSingleCommandReadArg(physical, root, extraRoots, true)) return null;
    if (!isAllowedPassiveReadTarget(physical, { rootDir: root, directoryListing: true, additionalRecursiveRoots: extraRoots })) return null;
    lstatSync(join(physical, ".git"));
    return physical;
  } catch { return null; }
}

function areGitLsFilesOperandsInside(subargs, gitDir) {
  let afterDashDash = false;
  for (const arg of subargs) {
    if (!afterDashDash && arg === "--") { afterDashDash = true; continue; }
    if (!afterDashDash && arg.startsWith("-")) {
      if (!GIT_LS_FILES_FLAGS.has(arg)) return false;
      continue;
    }
    if (!isGitPathOperandInsideRoot(arg, gitDir)) return false;
  }
  return true;
}

function isGitCPipelineOperandsAdmitted(subcommand, subargs, gitDir) {
  if (!GIT_C_PIPELINE_SUBCOMMANDS.has(subcommand)) return false;
  if (subcommand === "cat-file") {
    // Closed form: exactly one of -p/-t/-s/-e and one object; no --batch*, --textconv, --filters or --follow-symlinks.
    return subargs.length === 2 && GIT_CAT_FILE_MODES.has(subargs[0])
      && (isStrictGitRevision(subargs[1]) || isContainedGitObjectSpec(subargs[1], gitDir));
  }
  if (!isReadOnlyGitSubcommand(subcommand, subargs)) return false;
  if (!areGitObjectSpecOperandsContained(subcommand, subargs, gitDir)) return false;
  if (!areGitPipelineOperandsContained(subargs, gitDir, [])) return false;
  return subcommand === "ls-files"
    ? areGitLsFilesOperandsInside(subargs, gitDir)
    : areGitReadOperandsInsideRoot(subcommand, subargs, gitDir);
}

/**
 * Splits a command string on top-level `&&` occurrences only, mirroring
 * retryActionsForDeniedCommand's own quote- and escape-aware local scanner below (same
 * file) but for `&&` instead of `;`/newline. Deliberately NOT delegated to
 * guard-command-grammar.mjs's shared tokenizer: that tokenizer treats `&&` -- together
 * with `;`, `||`, bare `&`, `(`, `)` -- as an unconditional CONTROL rejection
 * (parseGuardCommand returns parseStatus "denied", segments/operators empty) for every
 * OTHER caller across the Pipeline, and this dispatch's briefed scope is
 * guard-lifecycle-ready.mjs only -- widening the SHARED tokenizer would touch every
 * consumer of parseGuardCommand, far outside it. So this file grows its own narrow
 * `&&`-only splitter, the same local-scanner shape already established here.
 *
 * ANY other control character (|, ;, bare &, <, >, (, )) at the top level aborts the
 * split entirely (returns null): admitting an `&&`-chain must never become a side door
 * for a DIFFERENT, still-unapproved operator riding along inside it -- in particular, a
 * chain ending in a pipe (e.g. `git log | head`) is deliberately NOT admitted by this
 * function. This is NOT an unbriefed shape: backlog/items/2026-08-19-closed-shell-
 * grammar-still-rejects-common-readonly-composition.md Proposal point 1 explicitly names
 * "the existing grep-to-grep/grep-to-head pipeline shape as a trailing stage" as accepted
 * scope, and the PO accepted it -- it is simply NOT YET implemented here, deliberately
 * deferred to a dedicated follow-up tracked separately from this dispatch. Each returned
 * part is re-validated independently through parseGuardCommand by the caller -- this
 * function only locates boundaries, it grants no authority on its own.
 */
export function splitTopLevelAndChain(command) {
  if (typeof command !== "string" || command.trim() === "" || /[\0`]/u.test(command)) return null;
  const parts = [];
  let quote = null;
  let escaped = false;
  let start = 0;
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
    if (char === "\r" || char === "\n") return null;
    if (char === "&" && command[index + 1] === "&") {
      parts.push(command.slice(start, index).trim());
      start = index + 2;
      index += 1;
      continue;
    }
    if (";&<>()".includes(char)) return null;
  }
  if (quote !== null || escaped) return null;
  parts.push(command.slice(start).trim());
  if (parts.length < 2 || parts.length > MAX_AND_CHAIN_SEGMENTS) return null;
  if (parts.some((part) => part === "")) return null;
  return parts;
}

// Narrow, explicit allowlist of safe `git log` display flags for the `&&`-chain family.
// A WHITELIST, not a denylist of known-bad flags -- so an unrecognized flag fails closed
// by construction ("if genuinely unsure whether a specific flag is safe, exclude it and
// disclose the exclusion rather than guessing it's fine"). `--all` is deliberately
// EXCLUDED (it reaches refs beyond the working branch); nothing resembling `-c`,
// `--exec`, a pager-invoking flag, or a credential-touching flag is in this set, and
// nothing outside this set is admitted regardless of how safe it looks.
export const GIT_LOG_CHAIN_ALLOWED_FLAGS = new Set([
  "--oneline", "--stat", "--name-only", "--name-status", "--graph",
  "--no-merges", "--merges", "--reverse", "--abbrev-commit",
]);

/** Passive operands use the shared path policy (D96: an ordinary host-visible file is readable, credentials are not); executable inputs stay contained. */
export function isApprovedSingleCommandReadArg(arg, root, extraRoots, executableInput = false) {
  if (commandPath(arg, root) === null) return true;
  if (!executableInput) return isAllowedPassiveReadTarget(arg, {
    rootDir: root, recursive: true, additionalRecursiveRoots: extraRoots,
  });
  const candidate = rawReadCandidatePath(arg, root);
  return candidate !== null
    && [root, ...extraRoots].some((boundary) => typeof boundary === "string"
      && boundary !== ""
      && isRealpathedWithinBoundary(candidate, boundary));
}

export function passiveCandidate(raw, root) {
  if (raw === "~") return homedir();
  if (raw.startsWith("~/") || (process.platform === "win32" && raw.startsWith("~\\"))) {
    return join(homedir(), raw.slice(2));
  }
  return isAbsolute(raw) ? raw : join(root, raw);
}

export function isSafeExactPassiveFile(raw, root, extraRoots = []) {
  if (typeof raw !== "string" || !raw || !isAllowedPassiveReadTarget(raw, {
    rootDir: root, recursive: true, additionalRecursiveRoots: extraRoots,
  })) return false;
  try { return statSync(passiveCandidate(raw, root)).isFile(); }
  catch { return false; }
}

const GREP_CONTEXT_FLAG = /^-([ABC])([0-9]{1,3})?$/u;

// C22B (AC-108, PO decision 2026-11-09): the narrowing filters of a recursive grep. `--include`/`--exclude` take the bounded filename shape rg's `-g` has;
// `--exclude-dir` takes one plain directory name (no slash, no glob). Each kind may appear at most 8 times. Only `--exclude-dir` changes what the tree
// screen visits (it prunes exactly that name); `--include` and `--exclude` only narrow what grep prints and relax nothing.
const GREP_FILTER_LIMIT = 8;

const GREP_EXCLUDE_DIR_NAME = /^[A-Za-z0-9._][A-Za-z0-9._-]{0,63}$/u;

/** @returns {{kind: string, value: string|undefined, used: number}|null} the filter spelled at `at` (`--include=G`, `--include G`, `--exclude=G`, `--exclude-dir=N`), else null. Pure. */
function parseGrepFilter(list, at) {
  const token = list[at];
  if (typeof token !== "string") return null;
  const attached = /^--(include|exclude|exclude-dir)=(.*)$/su.exec(token);
  if (attached !== null) return { kind: attached[1], value: attached[2], used: 1 };
  return token === "--include" ? { kind: "include", value: list[at + 1], used: 2 } : null;
}

/** True when the filter has a valid value and the kind is still within its limit; records it. */
function acceptGrepFilter(filter, filters) {
  const { kind, value } = filter;
  if (typeof value !== "string") return false;
  if (kind === "exclude-dir") {
    if (value === "." || value === ".." || !GREP_EXCLUDE_DIR_NAME.test(value)) return false;
    filters.excludeDirs.push(value);
  } else if (!isBoundedFilenameFilter(value)) return false;
  filters.count[kind] = (filters.count[kind] ?? 0) + 1;
  return filters.count[kind] <= GREP_FILTER_LIMIT;
}

// `grep -r` operand: a file or a directory; a directory goes through the all-files tree screen, which prunes exactly the --exclude-dir names.
function isSafeRecursiveGrepOperand(raw, root, extraRoots, excludeDirs) {
  if (typeof raw !== "string" || !raw || !isAllowedPassiveReadTarget(raw, {
    rootDir: root, recursive: true, allFiles: true, excludeDirs, additionalRecursiveRoots: extraRoots,
  })) return false;
  try {
    const observed = statSync(passiveCandidate(raw, root));
    return observed.isFile() || observed.isDirectory();
  } catch { return false; }
}

export function isSafeExactGrepArgs(grepArgs, root, extraRoots = []) {
  const flags = new Set(["-n", "--line-number", "-i", "--ignore-case", "-F", "--fixed-strings", "-E", "--extended-regexp", "-v", "--invert-match", "-c", "--count", "-H", "--with-filename", "-h", "--no-filename", "-o", "--only-matching", // TR-B-F (T74): match-output spellings; the operand loop below is unchanged.
    "-r", "--recursive", "-l", "--files-with-matches", "-w", "--word-regexp", "-s", "--no-messages"]); // C22B (PO decision 2026-11-09): -r only widens the operand rule below; -R, -f, -P and -z stay refused.
  // C22B: a cluster of boolean flags admitted above on their own (`-in`) is read as those flags; a cluster holding -A/-B/-C/-m or any other letter stays refused.
  const args = expandBooleanShortClusters(grepArgs, flags);
  let index = 0;
  let maxCountSeen = false;
  let recursive = false;
  const filters = { excludeDirs: [], count: {} };
  const contextSeen = new Set();
  while (flags.has(args[index]) || args[index] === "-m" || args[index] === "--max-count" || GREP_CONTEXT_FLAG.test(args[index] ?? "")
    || parseGrepFilter(args, index) !== null) {
    const filter = parseGrepFilter(args, index);
    if (filter !== null) {
      if (!acceptGrepFilter(filter, filters)) return false;
      index += filter.used;
      continue;
    }
    if (flags.has(args[index])) { recursive ||= args[index] === "-r" || args[index] === "--recursive"; index += 1; continue; }
    // C21 (AC-108): -A, -B and -C only print neighbouring lines of an operand the checks below already admit. One bounded value (1..3 digits) each, in the
    // separate (`-C 5`) or the attached (`-C5`) spelling; a repeated letter, a cluster holding a context flag (`-nC5`) and the long spellings stay refused. A cluster of plain boolean flags (`-in`) is admitted (C22B).
    const context = GREP_CONTEXT_FLAG.exec(args[index] ?? "");
    if (context !== null) {
      const value = context[2] ?? args[index + 1];
      if (contextSeen.has(context[1]) || !/^[0-9]{1,3}$/u.test(value ?? "")) return false;
      contextSeen.add(context[1]);
      index += context[2] === undefined ? 2 : 1;
      continue;
    }
    if (maxCountSeen || !/^[1-9][0-9]{0,2}$/u.test(args[index + 1] ?? "")
      || Number(args[index + 1]) > 500) return false;
    maxCountSeen = true;
    index += 2;
  }
  const endedOptions = args[index] === "--";
  if (endedOptions) index += 1;
  const pattern = args[index++];
  if (typeof pattern !== "string" || !pattern || (!endedOptions && pattern.startsWith("-"))) return false;
  // C22B: the filters may also follow the operands (`grep -rn x . --exclude-dir=.git`), as GNU grep reads them; every other dash-led word is still refused below.
  const paths = [];
  while (index < args.length) {
    const filter = endedOptions ? null : parseGrepFilter(args, index);
    if (filter === null) { paths.push(args[index]); index += 1; continue; }
    if (!acceptGrepFilter(filter, filters)) return false;
    index += filter.used;
  }
  // With -r, and only with -r, an operand may be a directory (screened by its own all-files rule); otherwise the exact-file rule is unchanged.
  return paths.length > 0 && paths.every((path) => !path.startsWith("-")
    && (recursive ? isSafeRecursiveGrepOperand(path, root, extraRoots, filters.excludeDirs) : isSafeExactPassiveFile(path, root, extraRoots)));
}

// Routing predicate of the stat lane above (backlog item pipeline.claude-windows-guard-refuses-every-in-repo-read, K3): true for every argument
// that bears a stat format or format-like mode, so isReadOnlySimpleWords hands the whole call to isFormattedStatReadArgs. GNU getopt_long also
// accepts any unambiguous prefix of a long option (`--form`, `--print`), so a long argument counts when its name part (before any `=`) is a
// prefix of `--format`, `--printf` or `--file-system`. A short argument counts when it contains `c` or `f` anywhere, so clusters such as
// `-Lc`, `-cL`, `-Lf` and attached values such as `-Lc%a` are covered. Over-matching only narrows: the lane refuses everything but the two fixed shapes.
export const STAT_FORMAT_LONG_OPTIONS = ["--format", "--printf", "--file-system"];

// C6g1 F3 (ALF-C-C6G1-CORR-A, refined by ALF-C-C6G1-CORR-A2 under the PO decision of 2026-10-17): the output/execution denylist
// refuses every prefix of a denied name together with the glued `=value` forms, because git parses an unambiguous abbreviation of
// a long option as the option itself in several subcommands and versions (an ambiguous prefix is a git error, which is no reason
// to admit it); `-o` keeps its original spelling check. An EXACT, complete option name always wins over an abbreviation, so an
// exact harmless option that is itself a prefix of a denied name is admitted through the closed list below, and only without a
// glued `=value`. The list is measured, not guessed: it is every long option of an admitted subcommand
// (`git <subcommand> --git-completion-helper`) that is a strict prefix of a denied name; `--text` (`-a`, treat all files as text)
// is the one collision, with `--textconv`.
const GIT_DENIED_LONG_OPTIONS = Object.freeze(["--output", "--ext-diff", "--textconv", "--no-index"]);

const GIT_EXACT_HARMLESS_LONG_OPTIONS = Object.freeze(["--text"]);

// C72 W3-G2 (C30): the git verbs that only read. A `git -C <another repository>` with one of them is a READ, even where the read lane does not admit it (a
// target that is not a repository, an escaping pathspec, `grep`, `blame`): the read-scope lane then refuses it with its own code, and `GUARD-CROSS-REPO-MUTATION`
// stays for a command that writes. A word that could write or run a program (`--output`, `--ext-diff`, `--textconv`, `-O`/`--open-files-in-pager`, a global
// option such as `-c`) is no read: the judgement is closed, an unknown shape fails closed. Judges names and flags only; it admits nothing.
const READ_ONLY_GIT_VERBS = new Set(["rev-parse", "cat-file", "log", "show", "diff", "diff-tree", "grep", "ls-tree", "ls-files", "status", "describe",
  "rev-list", "merge-base", "show-ref", "for-each-ref", "blame", "name-rev", "shortlog"]);
/** @param {string[]} args the words after `git`; `cIndex` is where its `-C` sits. */
export function isReadOnlyGitVerbCommand(args, cIndex) {
  let at = 0;
  while (at < args.length && args[at].startsWith("-")) {
    if (at === cIndex) { at += 2; continue; }
    if (!["--no-pager", "-p", "--literal-pathspecs"].includes(args[at])) return false;
    at += 1;
  }
  const verb = args[at];
  if (!READ_ONLY_GIT_VERBS.has(verb)) return false;
  return !args.slice(at + 1).some((arg) => isDeniedGitReadOption(arg) || (verb === "grep" && /^(?:-O|--o)/u.test(arg)));
}

export function isDeniedGitReadOption(arg) {
  if (/^-o(?:$|[^-])/u.test(arg)) return true;
  if (!arg.startsWith("--")) return false;
  const equals = arg.indexOf("=");
  const name = equals < 0 ? arg : arg.slice(0, equals);
  if (equals < 0 && GIT_EXACT_HARMLESS_LONG_OPTIONS.includes(name)) return false;
  return name.length > 2 && GIT_DENIED_LONG_OPTIONS.some((denied) => denied.startsWith(name));
}

// C6g1 F3: `git diff <path> <path>` behaves as `git diff --no-index` when a path lies outside the repository, so a
// diff/log/show operand that is not a revision must resolve inside the project root (lexically AND physically); an
// operand that cannot be resolved is refused. A project-relative ref or pathspec resolves inside and stays admitted.
export function areGitReadOperandsInsideRoot(subcommand, subargs, root) {
  if (!["diff", "log", "show", "hash-object"].includes(subcommand)) return true;
  let afterDashDash = false;
  for (let i = 0; i < subargs.length; i += 1) {
    const arg = subargs[i];
    if (!afterDashDash && arg === "--") { afterDashDash = true; continue; }
    if (!afterDashDash && arg.startsWith("-")) {
      if ((GIT_VALUE_FLAGS.has(arg) && /^[0-9]+$/u.test(subargs[i + 1] ?? "")) || (subcommand === "hash-object" && arg === "-t" && GIT_HASH_OBJECT_TYPES.has(subargs[i + 1] ?? ""))) i += 1;
      continue;
    }
    if (!afterDashDash && subcommand !== "hash-object" && isGitRevisionOperand(arg, root, [])) continue;
    if (!isGitPathOperandInsideRoot(arg, root) || (subcommand === "hash-object" && !isAllowedPassiveReadTarget(arg, { rootDir: root, recursive: true }))) return false;
  }
  return true;
}
const GIT_HASH_OBJECT_TYPES = new Set(["blob", "tree", "commit", "tag"]);
function isReadOnlyGitHashObjectArgs(subargs) {
  let after = false, operands = 0;
  for (let i = 0; i < subargs.length; i += 1) {
    const arg = subargs[i];
    if (!after && arg === "--") after = true;
    else if (!after && arg.startsWith("-")) { if (arg === "-t" && GIT_HASH_OBJECT_TYPES.has(subargs[i + 1] ?? "")) i += 1; else if (arg !== "--no-filters" && !(arg.startsWith("--type=") && GIT_HASH_OBJECT_TYPES.has(arg.slice(7)))) return false; }
    else operands += 1;
  }
  return operands > 0;
}

function isGitPathOperandInsideRoot(arg, root) {
  if (typeof arg !== "string" || arg === "" || /[\0`$]/u.test(arg)) return false;
  if (process.platform === "win32" && /^[A-Za-z]:(?![\\/])/u.test(arg)) return false;
  const candidate = arg.startsWith("-") ? `${root}${sep}${arg}` : rawReadCandidatePath(arg, root);
  return candidate !== null && isRealpathedWithinBoundary(candidate, root);
}

// NVA-CF-GITPIPEALLOWLIST: factored out of isReadOnlySimpleWords' git branch (pure extraction,
// behavior for the existing single-command caller unchanged) so isBoundedGitPipeline above can
// reuse the EXACT read-only-subcommand determination rather than a second, drift-prone copy.
// `-C <dir>` handling stays in the caller (isReadOnlySimpleWords) deliberately -- neither this
// function nor isBoundedGitPipeline support it, keeping both callers free of the
// cross-repository-reaching `-C` shape.
export function isReadOnlyGitSubcommand(subcommand, subargs) {
  if (subargs.some(isDeniedGitReadOption)) return false;
  if (["status", "diff", "log", "show", "rev-parse", "ls-files", "ls-tree", "for-each-ref", "describe"].includes(subcommand)) {
    return true;
  }
  // C27 (Claude greenfield: every Critic's first chain stopped on this): the closed form the `git -C` pipeline lane already admits, exactly one mode and one revision. `git show` of the same object is admitted.
  if (subcommand === "cat-file") return subargs.length === 2 && GIT_CAT_FILE_MODES.has(subargs[0]) && isStrictGitRevision(subargs[1]);
  if (subcommand === "hash-object") return isReadOnlyGitHashObjectArgs(subargs);
  // Closed stash readers only: no options, output, extra refs or mutating verbs.
  if (subcommand === "stash") {
    if (subargs.length === 1 && subargs[0] === "list") return true;
    return subargs[0] === "show" && (subargs.length === 1
      || (subargs.length === 2 && /^[0-9]+$/u.test(subargs[1])));
  }
  // Apply checks require the shared closed parser and physical input containment
  // in isReadOnlySimpleWords; this context-free subcommand reader grants none.
  if (subcommand === "apply") return false;
  if (subcommand === "tag") {
    return subargs.length === 0 || subargs.every((arg) =>
      arg === "-l" || arg === "--list" || arg.startsWith("--format="));
  }
  if (subcommand === "branch") {
    return subargs.length === 0 || subargs.every((arg) =>
      arg === "-a" || arg === "-r" || arg === "-v" || arg === "-vv" || arg === "--list" || arg === "--show-current" || arg === "--contains" || arg.startsWith("--format="));
  }
  if (subcommand === "remote") return subargs.length === 0 || (subargs.length === 1 && subargs[0] === "-v");
  if (subcommand === "worktree") {
    return subargs.length >= 1 && subargs[0] === "list"
      && subargs.slice(1).every((arg) => arg === "--porcelain" || arg === "-v" || arg === "--verbose" || arg === "-z");
  }
  // AC-123 / PO decision Q18: fetch writes remote-tracking refs, FETCH_HEAD and the object database, so it is
  // a write, not a passive read.  It is deliberately NOT admitted here: before a ready bootstrap the pre-ready
  // lane must refuse it (with the typed bootstrap recovery), and after readiness it follows the ordinary lifecycle gate.
  if (subcommand !== "config") return false;
  const isListMode = subargs.includes("--list") || subargs.includes("-l");
  // C75 GW-1 (greenfield 070_15): `git config --local --get user.name` was refused because the get flag had to come first. Scope and display flags
  // that the pure-flag set below already admits may stand before it; every other argument is still judged by that same loop.
  const leadingFlags = new Set(["--local", "--global", "--system", "--worktree", "--show-origin", "--show-scope", "--name-only", "--null", "-z"]);
  let getAt = 0;
  while (getAt < subargs.length && (leadingFlags.has(subargs[getAt]) || /^--type=[a-z-]+$/u.test(subargs[getAt]))) getAt += 1;
  const isGetMode = subargs.length - getAt >= 2 && ["--get", "--get-all", "--get-regexp"].includes(subargs[getAt]);
  if (!isListMode && !isGetMode) return false;
  const pureFlags = new Set(["--list", "-l", "--get", "--get-all", "--get-regexp", "--show-origin",
    "--show-scope", "--name-only", "--null", "-z", "--local", "--global", "--system", "--worktree"]);
  for (let i = 0; i < subargs.length; i += 1) {
    const arg = subargs[i];
    if (!arg.startsWith("-")) continue;
    if (pureFlags.has(arg)) continue;
    if (/^--type=[a-z-]+$/u.test(arg)) continue;
    if (arg === "--type" && /^[a-z-]+$/u.test(subargs[i + 1] ?? "")) { i += 1; continue; }
    return false;
  }
  return true;
}
