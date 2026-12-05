// SPDX-License-Identifier: SUL-1.0

import { readOnlyGitApplyCheckArguments } from "../protected-test-paths.mjs";
import { existsSync, lstatSync, realpathSync, statSync } from "node:fs";
import { basename, isAbsolute, join, resolve } from "node:path";
import { isAllowedPassiveReadTarget, isCredentialReadTarget, isSafeScratchLsGlobOperand, PASSIVE_READ_CREDENTIAL_ROOTS } from "../passive-read-policy.mjs";
import { isBoundedReadOnlyPipeline, isBoundedSingleRg, parseGuardCommand } from "../guard-command-grammar-core.mjs";
import { BOUNDED_PIPELINE_ADDITIONAL_ROOTS, CLAUDE_BASH_SHELL_DIALECT_PLATFORM } from "./constants.mjs";
import { isRealpathedWithinBoundary, pathInside, rawReadCandidatePath } from "./path-containment.mjs";
import { areGitReadOperandsInsideRoot, isApprovedSingleCommandReadArg, isBoundedCatPipeline, isBoundedGitPipeline, isBoundedGrepPipeline, isBoundedSystemDiagnosticPipeline, isNumberedFileReadArgs,isReadOnlyGitSubcommand, isReadOnlyGitVerbCommand, isSafeExactGrepArgs, isSystemDiagnosticName, isSystemDiagnosticPart, isSystemDiagnosticSource, passiveCandidate, simpleWords, splitTopLevelAndChain } from "./shell-grammar-core-1.mjs";
import { STAT_METADATA_FORMATS, isChainEligibleSegment, isNullDeviceOutputRedirect, isProjectRootOperand, isResourceHeadroomReadOnlyInvocation, isStatFormatBearingArg, simpleWordsAllowingTrailingStderrDevNullRedirect, splitTopLevelReadOnlyNewlineChain } from "./shell-grammar-core-2.mjs";

export { exactRoot, isBoundedCatPipeline, isBoundedGitPipeline, isBoundedGrepPipeline, isReaderOnlyPipeline, isSafeExactPassiveFile, matchFlagSpec, passiveCandidate, simpleWords, splitTopLevelAndChain } from "./shell-grammar-core-1.mjs";
export { isNullDeviceOutputRedirect } from "./shell-grammar-core-2.mjs";

// Expose the policy-owned binding; shell decisions continue through the same policy function.
export { PASSIVE_READ_CREDENTIAL_ROOTS };

/**
 * GRAMMARHINT-1 AC-1: name the specific construct the ALREADY-COMPLETED parse rejected,
 * using only what parseGuardCommand() (guard-command-grammar.mjs, out of this dispatch's
 * scope) determined -- never a second, competing parse.
 *
 * GUARD-OPERATOR-UNAPPROVED / GUARD-REDIRECT-UNAPPROVED: the accepted() parse already
 * carries the exact operator/redirect token in parsed.operators / parsed.redirects; naming
 * those is a pure read of data the guard already holds, nothing re-derived. The redirect
 * target itself is never surfaced (AC-5: it can be an absolute, machine-specific path) --
 * only the operator/direction/fd, which is fixed vocabulary.
 *
 * GUARD-PARSE-UNSUPPORTED: parseGuardCommand()'s denied() branch does not preserve which of
 * its several rejection paths fired -- unbalanced quote, backtick, malformed redirect,
 * mismatched segment count and a raw control character are all indistinguishable once
 * denied() returns (guard-command-grammar.mjs, 5 call sites). Carrying that distinction
 * through denied() is a guard-command-grammar.mjs change and out of this dispatch's scope
 * (GRAMMARHINT-1 briefing SS4) -- reported, not made, per SS5's stop condition. The one
 * exception mirrored below is the control-character gate: parseGuardCommand()'s FIRST,
 * unconditional line (`command.trim() === "" || /[\0\r\n]/u.test(command)`) always
 * short-circuits before any tokenization runs, so if this predicate is true the real parser
 * is GUARANTEED, by that same unconditional early return, to have denied the command for
 * exactly this reason -- no other path through parseGuardCommand() can produce "denied" for
 * a command matching this test. Reading that off is not a second parser: no tokenization, no
 * admission decision, no possible drift from what the real parser already concluded.
 */
/**
 * C73 G7a (AG1): Antigravity on Windows runs its shell tool in PowerShell 5.1, where `a && b` is a parser error in the host shell itself (only PowerShell 7 has the operator), so an
 * admitted `&&` chain would fail there after the guard let it through. The hook process of that host is `guard-lifecycle-ready.mjs --runner antigravity` on win32; the
 * test seam is `options.platform` / `options.runner`. Every other host keeps the chain.
 */
function hostRefusesAndChain(options = {}) {
  const argv = options.argv ?? process.argv;
  // The guard runs either as its own process (`guard-lifecycle-ready.mjs --runner antigravity`) or in the adapter's process (`antigravity-pretool-guard.mjs`, ADR-0127 in-process evaluation).
  const runner = options.runner ?? (argv.includes("--runner") ? argv[argv.indexOf("--runner") + 1] : /(?:^|[\\/])antigravity-pretool-guard(?:-[a-z0-9-]+)?\.mjs$/u.test(String(argv[1] ?? "")) ? "antigravity" : undefined);
  return (options.platform ?? process.platform) === "win32" && runner === "antigravity";
}

export function rejectedGrammarElement(code, command, parsed, root, options = {}) {
  if (code === "GUARD-REDIRECT-UNAPPROVED" && parsed.redirects.length > 0) {
    const redirect = parsed.redirects[0];
    const token = redirect.fd === 2 ? "2>" : redirect.direction;
    return `the redirect operator "${token}"`;
  }
  if (code === "GUARD-OPERATOR-UNAPPROVED" && parsed.operators.length > 0) {
    return `the operator "${parsed.operators[0].operator}"`;
  }
  if (code === "GUARD-PARSE-UNSUPPORTED" && typeof command === "string") {
    // NVA-I-GRAMMAR DoD 4: named FIRST -- a well-formed `&&`-chain whose only fault is that
    // one segment is not independently admitted gets a specific, actionable reason instead of
    // falling through to the generic messages below (which would say nothing at all: none of
    // \n/\r/\0 need be present for this shape).
    if (hostRefusesAndChain(options) && splitTopLevelAndChain(command) !== null) {
      return "an \"&&\" chain: this Antigravity host runs PowerShell 5.1, where \"&&\" is a parser error; send each segment as its own tool call (separate calls)";
    }
    const chainFault = typeof root === "string" ? rejectedAndChainSegment(command, root) : null;
    if (chainFault) {
      return `"&&"-chain segment ${chainFault.position} of ${chainFault.total} `
        + `("${chainFault.segment}") is not independently admitted as a read-only diagnostic `
        + "or an approved always-safe write";
    }
    if (/\n/u.test(command)) return "a newline character inside the command text";
    if (/\r/u.test(command)) return "a carriage-return character inside the command text";
    if (/\0/u.test(command)) return "a NUL character inside the command text";
    return deniedParseElement(command, root);
  }
  return null;
}

const FAULT_WORD_LIMIT = 60;
const faultWord = (text) => (text.length > FAULT_WORD_LIMIT ? `${text.slice(0, FAULT_WORD_LIMIT)}...` : text);

/**
 * C72 W1-G (C23, intake row): a command the parser denied outright (`GUARD-PARSE-UNSUPPORTED`) named nothing but the generic text, so a `|` inside a quoted alternation looked like the
 * fault when the fault was the `$` beside it. This walks the text once, in the order the tokenizer of guard-command-grammar-core.mjs scans it, and names the FIRST token at which that
 * tokenizer gives up. It is prose only: it runs after the parse has already been denied, admits nothing, echoes at most FAULT_WORD_LIMIT characters of one word, and answers null
 * (the generic text stands) when it finds no such token, so a doubt never becomes a wrong claim. Only the double-quote case carries a working form, and only one the grammar admits.
 * @returns {string|null}
 */
function deniedParseElement(command, root) {
  const text = command.trim();
  const wordAround = (index) => {
    let from = index;
    let to = index;
    while (from > 0 && !/\s/u.test(text[from - 1])) from -= 1;
    while (to < text.length && !/\s/u.test(text[to])) to += 1;
    return text.slice(from, to);
  };
  let quote = null;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quote !== null) {
      if (char === quote) { quote = null; continue; }
      if (quote === "\"" && char === "\\") { index += 1; continue; }
      if (quote === "\"" && (char === "$" || char === "`")) {
        const word = wordAround(index);
        if (word === "\"$PWD\"" || word === "\"${PWD}\"") continue;
        const open = text.lastIndexOf("\"", index - 1);
        const close = text.indexOf("\"", index);
        if (close === -1) return `an unterminated double quote starting at "${faultWord(text.slice(open))}"`;
        const inner = text.slice(open + 1, close);
        const single = !/['\\]/u.test(inner) ? `${text.slice(0, open)}'${inner}'${text.slice(close + 1)}` : null;
        const form = single !== null && root !== undefined && isReadOnlyDiagnosticCommand(single, root) ? `: ${single}` : "";
        return `a "${char}" inside the double-quoted word "${faultWord(inner)}" (the shell would expand it; a pattern holding a dollar sign or a backtick stands in single quotes${form})`;
      }
      continue;
    }
    if (char === "'" || char === "\"") {
      if (text.indexOf(char, index + 1) === -1) return `an unterminated ${char === "'" ? "single" : "double"} quote starting at "${faultWord(text.slice(index))}"`;
      quote = char;
      continue;
    }
    if (char === "\\") {
      if (index + 1 >= text.length) return "a trailing backslash";
      index += 1;
      continue;
    }
    if (char === "`") return "an unquoted backtick (command substitution is not admitted)";
    if (char === "$") {
      if (text[index + 1] === "'") return "the ANSI-C quoted word $'...' (only a git commit message may use it)";
      const variable = /^\$(?:\{[^}\s]*\}|[A-Za-z_]\w*|[@*#?!$0-9-])/u.exec(text.slice(index))?.[0];
      if (variable === "$PWD" || variable === "${PWD}") continue;
      return `the variable expansion "${variable ?? "$"}" (the shell would expand it; write the value out)`;
    }
    if (char === "(" || char === ")") return `the unquoted "${char}" (a parenthesis outside quotes starts a sub-shell; quote the word that holds it)`;
    if (char === "&" || char === ";" || (char === "|" && text[index + 1] === "|")) {
      const operator = char === "&" && text[index + 1] === "&" ? "&&" : char === "|" ? "||" : char;
      return `the operator "${operator}" (not admitted; give each command its own tool call)`;
    }
    if (char === "|") {
      if (/^\s*$/u.test(text.slice(index + 1))) return "the operator \"|\" with no command after it";
      if (/^\s*$/u.test(text.slice(0, index))) return "the operator \"|\" with no command before it";
      continue;
    }
    if (char === ">" || char === "<" || (char === "2" && text[index + 1] === ">" && (index === 0 || /\s/u.test(text[index - 1])))) {
      const fd = char === "2" ? 2 : null;
      const at = fd === 2 ? index + 1 : index;
      const direction = text[at];
      if (text[at + 1] === direction) return direction === "<" ? "the here-document operator \"<<\"" : "the redirect operator \">>\" (output redirection is not admitted)";
      const target = /^\s*([^\s|;&<>()]*)/u.exec(text.slice(at + 1))?.[1] ?? "";
      if (target === "") {
        const duplication = /^\s*&\d*/u.exec(text.slice(at + 1))?.[0].trim();
        return duplication ? `the redirect "${fd === 2 ? "2" : ""}${direction}${duplication}" (file-descriptor duplication is not admitted)` : `a redirect operator "${direction}" with no file name after it`;
      }
      const rest = text.slice(at + 1);
      index = at + (rest.length - rest.trimStart().length) + target.length;
    }
  }
  return null;
}

/**
 * Extends the bounded-composition exception family (the same shape isBoundedGrepPipeline
 * above already established) to `&&`-chained read-only commands, per backlog/items/
 * 2026-08-19-closed-shell-grammar-still-rejects-common-readonly-composition.md Proposal
 * point 1, 2026-08-19-readonly-and-chain-grep-pipe-trailing-stage-not-implemented.md, and
 * (NVA-I-GRAMMAR) the PO's 2026-08-28 decision to admit `&&` generally, recorded in backlog/
 * items/2026-08-27-shell-grammar-reads-quoted-content-as-shell-syntax.md: "anything
 * expressible as `a && b` is already expressible as two tool calls, each classified exactly
 * as it would be inside the chain."
 *
 * Every segment (leading, middle, or trailing -- position no longer matters, per that same
 * no-new-authority argument) is admitted if EITHER of two independent, unioned tests passes,
 * never a verdict inherited from an earlier segment:
 *
 *   1. isReadOnlyDiagnosticCommand(part, root) -- the EXACT classifier a standalone Bash tool
 *      call carrying that same text would be judged by (evaluateLifecycleReadyGuard calls it
 *      identically, a few hundred lines below). Recursion is bounded: `part` is one segment
 *      already split on `&&`, so its own splitTopLevelAndChain() call finds none and returns
 *      null immediately, meaning isBoundedReadOnlyAndChain(part, ...) itself always resolves
 *      to false one level down -- no unbounded recursion, one extra cheap check per part.
 *   2. isChainEligibleSegment -- the small, pre-existing, explicitly-approved-even-though-not-
 *      "read-only" allowlist (echo; mkdir -p restricted to scratch/.claude/worktrees) kept
 *      unchanged so no previously-admitted chain shape regresses.
 *
 * A command failing this union is refused: it falls straight through to parseGuardCommand,
 * whose own tokenizer treats a top-level `&&` as an unconditional CONTROL rejection
 * (guard-command-grammar.mjs, out of this dispatch's scope) -- GUARD-PARSE-UNSUPPORTED, with
 * rejectedAndChainSegment() (below) naming which exact segment failed and why.
 */
export function isBoundedReadOnlyAndChain(command, root, extraRoots = [], options = {}) {
  const parts = splitTopLevelAndChain(command);
  if (!parts) return false;
  if (hostRefusesAndChain(options)) return false;
  return parts.every((part) => isChainSegmentAdmitted(part, root, extraRoots));
}

function isBoundedReadOnlyNewlineChain(command, root, extraRoots = []) {
  const parts = splitTopLevelReadOnlyNewlineChain(command);
  return parts !== null && parts.every((part) => !isSystemDiagnosticPart(part, root)
    && isReadOnlyDiagnosticCommand(part, root, extraRoots));
}

export function isChainSegmentAdmitted(part, root, extraRoots = []) {
  // This diagnostic family is qualified only alone or with its one closed
  // grep/head sink; it does not extend the existing chain source inventory.
  if (isSystemDiagnosticPart(part, root)) return false;
  if (isReadOnlyDiagnosticCommand(part, root, extraRoots)) return true;
  const parsedPart = parseGuardCommand(part, root, { platform: CLAUDE_BASH_SHELL_DIALECT_PLATFORM });
  return parsedPart.parseStatus === "accepted"
    && parsedPart.segments.length === 1
    && parsedPart.operators.length === 0
    && parsedPart.redirects.length === 0
    && isChainEligibleSegment(parsedPart.segments[0], root);
}

/**
 * DoD 4 (NVA-I-GRAMMAR): a refused `&&`-chain names WHICH segment failed, not just that the
 * whole command did -- "a chain refused as a whole teaches nothing" (backlog item, same id).
 * Returns null for anything that is not itself a syntactically well-formed `&&`-chain (so the
 * generic GUARD-PARSE-UNSUPPORTED messaging in rejectedGrammarElement is untouched for those);
 * otherwise the 1-based index, the exact segment text, and the total segment count of the
 * FIRST segment that fails the identical union isBoundedReadOnlyAndChain itself applies --
 * never a second, competing definition of "admitted".
 */
function rejectedAndChainSegment(command, root) {
  const parts = splitTopLevelAndChain(command);
  if (!parts) return null;
  const index = parts.findIndex((part) => !isChainSegmentAdmitted(part, root));
  if (index === -1) return null;
  return { position: index + 1, total: parts.length, segment: parts[index] };
}

export function isReadOnlyDiagnosticCommandWithTrailingStderrRedirect(command, root, extraRoots = []) {
  const words = simpleWordsAllowingTrailingStderrDevNullRedirect(command, root);
  return words !== null
    && isReadOnlySimpleWords(words, root, [...BOUNDED_PIPELINE_ADDITIONAL_ROOTS, ...extraRoots]);
}

// Directory enumeration may expose immediate child names only. Checking the
// physical directory again closes aliases to protected roots and ancestors.
export function isSafeNamesOnlyDirectory(raw, root, extraRoots = []) {
  if (!isAllowedPassiveReadTarget(raw, {
    rootDir: root, directoryListing: true,
    additionalRecursiveRoots: extraRoots,
  })) return false;
  const candidate = passiveCandidate(raw, root);
  try {
    const physical = realpathSync(candidate);
    return statSync(candidate).isDirectory()
      && isAllowedPassiveReadTarget(physical, {
        rootDir: physical, directoryListing: true,
        additionalRecursiveRoots: extraRoots,
      });
  } catch { return false; }
}

// C72b G2 (C10): the names-only lane (a directory the recursive screen refuses, such as a protected one, is listed as names) takes the long and the human-readable
// spellings as well: `ls -l`, `-lh`, `-la`, `-lah` show size, owner and time of the names the plain listing already shows, nothing of the contents. A flag that recurses or
// follows (-R, -L, -H) or sorts or prints elsewhere is not in the set, and a cluster is admitted only when every letter is.
const NAMES_ONLY_LS_FLAG = /^-[1aAlh]+$/u;

export function isNamesOnlyLsArgs(args, root, extraRoots = []) {
  let paths = 0;
  let afterDashDash = false;
  for (const arg of args) {
    if (!afterDashDash && arg === "--") { afterDashDash = true; continue; }
    if (!afterDashDash && arg.startsWith("-")) {
      if (!NAMES_ONLY_LS_FLAG.test(arg)) return false;
      continue;
    }
    if (!isSafeNamesOnlyDirectory(arg, root, extraRoots)) return false;
    paths += 1;
  }
  return paths > 0;
}

/**
 * Keep fail-closed lifecycle states diagnosable without turning arbitrary
 * shell syntax into a write bypass.  Only one simple command is accepted; the
 * parser already rejects control operators, redirections and command
 * substitution. The bounded rg and grep pipeline families (above) are the
 * only two-segment exceptions.
 *
 * Shared tail logic, factored out of isReadOnlyDiagnosticCommand so the trailing-redirect
 * exception above can validate an already-tokenized `[executable, ...argv]` shape without
 * re-parsing (and without duplicating this whole classifier). Behavior for every existing
 * caller of isReadOnlyDiagnosticCommand is unchanged -- this is a pure extraction.
 *
 * `extraRoots` defaults to BOUNDED_PIPELINE_ADDITIONAL_ROOTS so both existing call sites
 * (neither of which passes a third argument) keep exactly the piped shape's own allowance
 * for reading this plugin's own installed root, for free.
 */
function isStandaloneHeadTailReadArgs(args, root, extraRoots) {
  if (args.length === 0) return true; // Existing bare-command compatibility.
  let index = 0;
  let count;
  if (args[0] === "-n" || args[0] === "-c") {
    if (args.length < 2) return false;
    count = args[1];
    index = 2;
  } else if (/^-[0-9]+$/u.test(args[0])) {
    count = args[0].slice(1);
    index = 1;
  } else if (args[0].startsWith("-")) {
    return false;
  }
  if (count !== undefined && (!/^(?:[1-9]|[1-9][0-9]|[1-4][0-9]{2}|500)$/u.test(count)
    || Number(count) < 1 || Number(count) > 500)) return false;
  const paths = args.slice(index);
  if (paths.some((path) => path.startsWith("-"))) return false;
  return paths.length === 0 || paths.every((path) => isApprovedSingleCommandReadArg(path, root, extraRoots));
}

// ALFRED-QP4 (R5): Claude's Bash on native Windows is Git-Bash, which keeps the backslashes of a double-quoted word such as "D:\dir\file.md",
// while the guard's POSIX-dialect tokenizer treats every backslash in double quotes as an escape and so reads D:dirfile.md (no drive path, refused).
// For win32 ONLY, a double-quoted word that is a whole shell word and consists solely of a drive letter plus backslash-separated segments of
// letters, digits, dot, underscore, space and hyphen is shown to the grammar with forward slashes -- the same file on Windows. Anything else is
// returned untouched: any single quote or escaped double quote in the command (quote pairing would be ambiguous), an unbalanced quote, a
// word glued to other text, a backslash next to a dollar sign, backtick, backslash or quote. Targets, containment and the secret-tree screen stay
// the grammar's, unchanged: the rewritten command is judged by exactly the same predicate as its forward-slash spelling.
export function win32QuotedDrivePathCommand(command, platform = process.platform) {
  if (platform !== "win32" || typeof command !== "string") return command;
  // C72 W3-G2 (C10): Git-Bash writes the drive of a path as `/d/Dev/x`; the grammar reads it as a POSIX path outside the project. A whole word (or quoted word) that starts with
  // `/<letter>/` is shown as `<LETTER>:/...`, the same file on Windows, before the scope check. A word that merely contains it (`a/d/b`, `/dev/null`) is left alone.
  command = command.replace(/(^|[\s"'])\/([A-Za-z])\/(?=[A-Za-z0-9._ -])/gu, (_match, lead, drive) => `${lead}${drive.toUpperCase()}:/`);
  if (!command.includes("\\") || command.includes("'") || /\\"/u.test(command)) return command;
  const parts = command.split('"');
  if (parts.length % 2 === 0) return command;
  for (let index = 1; index < parts.length; index += 2) {
    if (!/(?:^|\s)$/u.test(parts[index - 1]) || !/^(?:\s|$)/u.test(parts[index + 1])) continue;
    if (/^[A-Za-z]:(?:\\[A-Za-z0-9._ -]+)+$/u.test(parts[index])) parts[index] = parts[index].replaceAll("\\", "/");
  }
  return parts.join('"');
}

// ALFRED-QP4: label selection helper (never an admission). Does ANY non-flag operand of the single rejected command lexically resolve outside the
// project root? Uses the guard's own rawReadCandidatePath() (absolute stays absolute, "~" becomes an absolute sentinel, a relative operand is joined
// onto the root so a leading "../" leaves it) and pathInside(). A protected credential read outside the root (cat ~/.ssh/id_rsa, a secret-named file
// in another tree) is refused by the secret screen even when its own path is approved as a read root, so isOutsideRootSingleCommandRead() alone
// would call it "unsupported"; this keeps the scope code truthful for those.
// R2-2: for rg and grep the PATTERN positional and the value of an option that takes a value are not read targets (a pattern such as "// TODO" or
// "~x" looks like an absolute or home path but is text). The positionals left are the read targets; the VALUE of -f/--file (a pattern file the command
// reads) stays a target. Label selection only: an unknown option is treated as taking no value, which can only make the label more conservative.
const QP4_RG_SHORT_VALUE = "efgmABCtTrjMdE";

const QP4_GREP_SHORT_VALUE = "efmABCdD";

const QP4_RG_LONG_VALUE = new Set(["regexp", "file", "glob", "iglob", "max-count", "after-context", "before-context", "context", "type", "type-not", "type-add",
  "type-clear", "replace", "threads", "max-columns", "max-depth", "maxdepth", "max-filesize", "encoding", "colors", "color", "sort", "sortr", "path-separator",
  "pre", "pre-glob", "ignore-file", "engine", "context-separator", "field-context-separator", "field-match-separator", "dfa-size-limit", "regex-size-limit",
  "hostname-bin", "hyperlink-format"]);

const QP4_GREP_LONG_VALUE = new Set(["regexp", "file", "max-count", "after-context", "before-context", "context", "directories", "devices", "include",
  "exclude", "exclude-from", "exclude-dir", "label", "binary-files", "group-separator"]);

// C28-GUARD-LANES (AC-108): the readers whose targets are their path operands, not a pattern. `find` takes the leading non-option words, `sed` the files after
// its script, the checksum readers every non-option word (`shasum -a <alg>` skips its algorithm). Label selection and the scope screen below only.
const SCOPE_SCREENED_READERS = new Set(["find", "sed", "sha256sum", "shasum"]);

function pathOperandsOfScreenedReader(name, argv) {
  const words = argv.filter((token) => typeof token === "string");
  if (name === "find") {
    const index = words.findIndex((token) => token.startsWith("-"));
    return index === -1 ? words : words.slice(0, index);
  }
  if (name === "shasum") return words.filter((token, index) => !token.startsWith("-") && !(index > 0 && ["-a", "--algorithm"].includes(words[index - 1])));
  const plain = words.filter((token) => !token.startsWith("-"));
  return name === "sed" && !words.some((token) => ["-e", "-f", "--expression", "--file"].includes(token)) ? plain.slice(1) : plain;
}

export function qp4ReadTargetOperands(name, argv) {
  if (SCOPE_SCREENED_READERS.has(name)) return pathOperandsOfScreenedReader(name, argv);
  const rg = name === "rg";
  const shortValue = rg ? QP4_RG_SHORT_VALUE : QP4_GREP_SHORT_VALUE;
  const longValue = rg ? QP4_RG_LONG_VALUE : QP4_GREP_LONG_VALUE;
  const positionals = [];
  const fileValues = [];
  let explicitPattern = false;
  let endOfOptions = false;
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (typeof token !== "string") continue;
    if (endOfOptions || !token.startsWith("-") || token === "-") { positionals.push(token); continue; }
    if (token === "--") { endOfOptions = true; continue; }
    let option = null;
    let attached = "";
    let consumesNext = false;
    if (token.startsWith("--")) {
      const equals = token.indexOf("=");
      const bare = equals === -1 ? token.slice(2) : token.slice(2, equals);
      if (rg && bare === "files") explicitPattern = true;
      if (!longValue.has(bare)) continue;
      option = bare;
      if (equals === -1) consumesNext = true; else attached = token.slice(equals + 1);
    } else {
      for (let k = 1; k < token.length; k += 1) {
        if (!shortValue.includes(token[k])) continue;
        option = token[k];
        attached = token.slice(k + 1);
        consumesNext = attached === "";
        break;
      }
      if (option === null) continue;
    }
    const patternFile = option === "f" || option === "file";
    const optionFile = patternFile || (rg ? option === "ignore-file" : option === "exclude-from");
    if (patternFile || option === "e" || option === "regexp") explicitPattern = true;
    const value = consumesNext ? argv[index + 1] : attached;
    if (consumesNext) index += 1;
    if (optionFile && typeof value === "string" && value !== "") fileValues.push(value);
  }
  return [...(explicitPattern ? positionals : positionals.slice(1)), ...fileValues];
}

export function qp4OperandResolvesOutsideRoot(parsed, root) {
  if (!parsed || parsed.parseStatus !== "accepted" || parsed.segments.length !== 1) return false;
  const rootResolved = resolve(root);
  const executable = basename(String(parsed.segments[0].executable ?? "")).toLowerCase();
  const operands = executable === "rg" || executable === "grep" || SCOPE_SCREENED_READERS.has(executable) ? qp4ReadTargetOperands(executable, parsed.segments[0].argv) : parsed.segments[0].argv;
  return operands.some((token) => {
    if (typeof token !== "string" || token.includes("\0")) return false;
    const candidate = rawReadCandidatePath(token, root);
    if (candidate === null || pathInside(rootResolved, resolve(candidate))) return false;
    // Label only. An existing file in the plugin's own approved read root is not the cause when a read of it is refused: the flag or value is,
    // and "outside the project" would send the agent looking for another path. A plugin path that does not exist keeps this label, because
    // the caller then prints the missing-plugin-file text. A dot-dot segment keeps the label too: that spelling is the refused part,
    // whatever file it lands on (C23 AC-108).
    if (/(^|[\\/])\.\.([\\/]|$)/u.test(token)) return true;
    // C75 AE (V12): an outside operand the passive read policy admits (D96: an ordinary, existing file) is not what a refusal is about; the flag or spelling is, and it gets that label.
    if (executable !== "git" && !/[$`*?\[\]{}]/u.test(token) && isAllowedPassiveReadTarget(token, { rootDir: root, recursive: true })) return false;
    return !(existsSync(candidate) && BOUNDED_PIPELINE_ADDITIONAL_ROOTS.some((approved) => isRealpathedWithinBoundary(candidate, approved)));
  });
}

// C75 AE (V12), text selection only: why a read refused for its TARGET outside the project is refused; null when every outside operand is one the policy admits (the generic text is still true then). No absence wording: GUARD-READ-TARGET-MISSING is reserved for a missing in-root path (pin P3).
export const GLOB_CAUSE = "its name holds a glob character (one of * ? [ ] { } $ or a backtick), which no read tool here accepts in a literal path";
export function outsideReadTargetCause(parsed, root) {
  if (!parsed || parsed.parseStatus !== "accepted") return null;
  for (const { executable, argv } of parsed.segments) {
    const name = basename(String(executable ?? "")).toLowerCase();
    for (const token of name === "rg" || name === "grep" || SCOPE_SCREENED_READERS.has(name) ? qp4ReadTargetOperands(name, argv) : argv) {
      if (typeof token !== "string" || token === "" || token.startsWith("-") || token.includes("\0")) continue;
      const candidate = rawReadCandidatePath(token, root);
      const glob = /[$`*?\[\]{}]/u.test(token);
      if (candidate === null || pathInside(resolve(root), resolve(candidate)) || (!glob && isAllowedPassiveReadTarget(token, { rootDir: root, recursive: true }))) continue;
      let credential = false;
      try { credential = isCredentialReadTarget(token, { rootDir: root, recursive: true }); } catch { /* the generic cause */ }
      return glob ? GLOB_CAUSE : credential ? "it is a protected credential location" : existsSync(passiveCandidate(token, root)) ? "the passive read policy refuses that location" : "no file can be read at that path";
    }
  }
  return null;
}

/**
 * K96 (PO decision 2026-10-23, rows 6/16, M7): does one of the read targets of this single rejected read-family command name a
 * CREDENTIAL location (passive-read-policy's isCredentialReadTarget, the one classification the passive-read lane uses)? Label selection
 * only, like qp4OperandResolvesOutsideRoot() above: both refuse, nothing is admitted here. The operands are the same ones that function
 * inspects (the rg/grep pattern and option values are not targets), so a credential-looking PATTERN never changes the label.
 */
export function qp4OperandIsCredentialTarget(parsed, root) {
  if (!parsed || parsed.parseStatus !== "accepted" || parsed.segments.length !== 1) return false;
  const executable = basename(String(parsed.segments[0].executable ?? "")).toLowerCase();
  const operands = executable === "rg" || executable === "grep" || SCOPE_SCREENED_READERS.has(executable) ? qp4ReadTargetOperands(executable, parsed.segments[0].argv) : parsed.segments[0].argv;
  return operands.some((token) => {
    if (typeof token !== "string" || token.includes("\0") || token.startsWith("-")) return false;
    try { return isCredentialReadTarget(token, { rootDir: root }); } catch { return false; }
  });
}

// Lane predicate: the declaration above STAT_METADATA_FORMATS is its contract (backlog item pipeline.claude-windows-guard-refuses-every-in-repo-read, K3).
export function isFormattedStatReadArgs(args, root, extraRoots = [], dependencies = {}) {
  if (!Array.isArray(args) || args.length < 3
    || !["-c", "--format"].includes(args[0])
    || !STAT_METADATA_FORMATS.has(args[1])) return false;
  const realpath = dependencies.realpath ?? realpathSync;
  const lstat = dependencies.lstat ?? lstatSync;
  const passive = dependencies.passive ?? isAllowedPassiveReadTarget;
  return args.slice(2).every((arg) => {
    const candidate = rawReadCandidatePath(arg, root);
    if (candidate === null || !pathInside(root, resolve(candidate))) return false;
    try {
      const physicalRoot = realpath(root);
      const physical = realpath(candidate);
      const observed = lstat(candidate);
      if (physicalRoot !== resolve(root) || physical !== resolve(candidate)
        || !pathInside(physicalRoot, physical)
        || (!observed.isFile() && !observed.isDirectory())) return false;
    } catch { return false; }
    return passive(arg, {
      rootDir: root, recursive: true, additionalRecursiveRoots: extraRoots,
    });
  });
}

export function isReadOnlySimpleWords(words, root, extraRoots = BOUNDED_PIPELINE_ADDITIONAL_ROOTS) {
  if (!words || words.length === 0) return false;
  const executable = basename(words[0]).toLowerCase();
  const args = words.slice(1);
  if (executable === "pwd") return args.length === 0 || (args.length === 1 && args[0] === "-P");
  // A labelled separator is the one measured friction case for a read-only
  // chain.  Keep it narrow: printf's assignment form, arbitrary formats, and
  // all echo forms stay outside this diagnostic lane.  The format is data,
  // not a shell construct, and must be exactly a visible label bracketed by
  // literal newline escapes (for example `printf '\\n--- AGENT ---\\n'`).
  if (executable === "printf") return args.length === 1
    && (/^\\n[^%$`\\r\\n]+\\n$/u.test(args[0])
      || /^\n[^%$`\\\r\n\0-\x08\x0b\x0c\x0e-\x1f\x7f]+\n$/u.test(args[0]));
  if (["node", "node.exe"].includes(executable)) {
    if (isResourceHeadroomReadOnlyInvocation(args, root)) return true;
    if (args.length === 2
      && args[0] === "--check"
      && !args[1].startsWith("-")
      && isApprovedSingleCommandReadArg(args[1], root, extraRoots, true)) {
      return true;
    }
    if (args.length >= 1 && (args[0].endsWith(".test.mjs") || args[0].endsWith(".test.js") || args[0].endsWith(".test.cjs"))
      && isApprovedSingleCommandReadArg(args[0], root, extraRoots, true)) {
      return true;
    }

    return false;
  }
  if (executable === "sha256sum") {
    // backlog: 2026-08-08-the-guard-refuses-the-recovery-the-inspection-prescribes.md
    // (C3). Several path arguments are admitted, each subject to the identical
    // containment check a single path already applies -- `.every()` refuses
    // the whole command if even one entry escapes, so a mixed list cannot be
    // admitted because most of it is fine (AC-3).
    const paths = args[0] === "--" ? args.slice(1) : args;
    return paths.length > 0
      && paths.every((path) => typeof path === "string"
        && !path.startsWith("-")
        && isApprovedSingleCommandReadArg(path, root, extraRoots));
  }
  if (executable === "shasum") {
    if (args.length < 3 || !["-a", "--algorithm"].includes(args[0]) || args[1] !== "256") return false;
    const paths = args.slice(2);
    return paths.every((path) => typeof path === "string"
      && !path.startsWith("-")
      && isApprovedSingleCommandReadArg(path, root, extraRoots));
  }
  if (["certutil", "certutil.exe"].includes(executable)) {
    return args.length === 3
      && args[0].toLowerCase() === "-hashfile"
      && !args[1].startsWith("-")
      && args[2].toUpperCase() === "SHA256"
      && isApprovedSingleCommandReadArg(args[1], root, extraRoots);
  }
  if (["ls", "rg", "grep", "cat", "head", "tail", "wc", "stat", "file"].includes(executable)) {
    // Stat lane routing (backlog item pipeline.claude-windows-guard-refuses-every-in-repo-read, K3; see isStatFormatBearingArg and isFormattedStatReadArgs; pinned by AP12-AP15):
    // route every format-bearing spelling to the closed lane, including unsupported
    // attached values, --printf, -f and clustered short options, so generic flag treatment cannot admit them indirectly.
    if (executable === "stat" && args.some((arg) => isStatFormatBearingArg(arg))) {
      return isFormattedStatReadArgs(args, root, extraRoots);
    }
    if (executable === "rg") return isBoundedSingleRg(args, root, extraRoots);
    if (executable === "grep") return isSafeExactGrepArgs(args, root, extraRoots);
    if (executable === "ls" && isNamesOnlyLsArgs(args, root, extraRoots)) return true;
    if (["head", "tail"].includes(executable)) return isStandaloneHeadTailReadArgs(args, root, extraRoots);
    if (args.some((arg) => arg === "--files-with-matches" && executable === "grep")) return false;
    // The single-command sibling of isOutsideRootBoundedDiagnosticRead's containment check --
    // see isOutsideRootSingleCommandRead() below, whose comment carries the item's done_when
    // marker.
    return args.every((arg) => isApprovedSingleCommandReadArg(arg, root, extraRoots) || (executable === "ls" && isSafeScratchLsGlobOperand(arg, { rootDir: root })));
  }
  if (executable === "nl") return isNumberedFileReadArgs(args, root, extraRoots);
  if (executable === "sed") {
    // Only numeric print programs. sed's `e` command executes shell text, and
    // `w`/`i`/`a` can write or produce effects even without -i.
    const script = args[0] === "-n" ? args[1] : args[0];
    const paths = args.slice(args[0] === "-n" ? 2 : 1);
    return /^(?:[0-9]+(?:,[0-9]+)?|\$)p$/u.test(script ?? "")
      && paths.length > 0 && paths.every((path) => !path.startsWith("-")
        && isApprovedSingleCommandReadArg(path, root, extraRoots)); // C75 AE (V12): the operand screen cat, head and tail use, so the session and plugin roots reach sed too
  }
  if (executable === "find") {
    // A closed predicate subset avoids -exec/-ok/-delete and output writers.
    let index = 0;
    while (index < args.length && !args[index].startsWith("-")) {
      if (!isAllowedPassiveReadTarget(args[index], { rootDir: root, recursive: true })) return false;
      index += 1;
    }
    if (index === 0) return false;
    // PF-60: -o/-or/-a/-and join two closed predicates; one must sit between two of them.
    let afterOperator = false;
    let afterNot = false;
    let sawPredicate = false;
    while (index < args.length) {
      const option = args[index++];
      if (["-o", "-or", "-a", "-and"].includes(option)) {
        if (!sawPredicate || afterOperator || afterNot) return false;
        afterOperator = true;
        continue;
      }
      // Gate-strength item: -not negates the next predicate only; it may not repeat or end the expression.
      if (option === "-not") {
        if (afterNot) return false;
        afterNot = true;
        continue;
      }
      sawPredicate = true;
      afterOperator = false;
      afterNot = false;
      if (option === "-print" || option === "-prune") continue;
      if (["-maxdepth", "-mindepth"].includes(option)) {
        if (!/^(?:0|[1-9][0-9]*)$/u.test(args[index++] ?? "")) return false;
      } else if (option === "-type") {
        if (!["f", "d", "l"].includes(args[index++])) return false;
      } else if (["-name", "-iname", "-path", "-ipath"].includes(option)) {
        if (typeof args[index] !== "string" || !args[index] || args[index].startsWith("-")) return false;
        index += 1;
      } else return false;
    }
    return !afterOperator && !afterNot;
  }
  if (executable === "icacls" || executable === "icacls.exe") {
    return args.length === 1 && typeof args[0] === "string" && args[0] !== ""
      && !args[0].startsWith("/") && !args[0].startsWith("-")
      && isApprovedSingleCommandReadArg(args[0], root, extraRoots, true);
  }
  if (executable !== "git") return false;
  const applyCheck = readOnlyGitApplyCheckArguments(args);
  if (applyCheck !== null) {
    const directory = applyCheck.directory === null ? root : resolve(root, applyCheck.directory);
    if (applyCheck.directory !== null) {
      try {
        const facts = lstatSync(directory);
        if (!facts.isDirectory() || facts.isSymbolicLink()
          || realpathSync(directory) !== directory
          || !isApprovedSingleCommandReadArg(directory, root, extraRoots, true)) return false;
      } catch { return false; }
    }
    return applyCheck.patches.every(path => {
      const candidate = isAbsolute(path) ? path : resolve(directory, path);
      try {
        const facts = lstatSync(candidate);
        return facts.isFile() && !facts.isSymbolicLink()
          && realpathSync(candidate) === candidate
          && isApprovedSingleCommandReadArg(candidate, root, extraRoots, true);
      } catch { return false; }
    });
  }
  let index = 0;
  let operandRoot = root;
  while (index < args.length && args[index].startsWith("-")) {
    if (args[index] === "-C") {
      // The directory must be a real (non-symlink) directory inside the project/approved roots -- or (C20 G20-34, PO decision
      // 2026-11-07) another Git repository outside them that the passive read policy admits (the same credential-root rule the
      // native Read lane applies: reading outside the project is allowed, credential roots are not). Only the read-only
      // subcommands below are admitted for it, and their path operands must stay inside THAT repository.
      const target = args[index + 1];
      if (typeof target !== "string" || target === "" || target.startsWith("-")) return false;
      const directory = resolve(root, target);
      try {
        if (!lstatSync(directory).isDirectory() || lstatSync(directory).isSymbolicLink()) return false;
        const real = realpathSync(directory);
        if (!isApprovedSingleCommandReadArg(real, root, extraRoots, true)) {
          if (!existsSync(join(real, ".git"))
            || !isAllowedPassiveReadTarget(real, { rootDir: root, recursive: true })) return false;
          operandRoot = real;
        }
      } catch { return false; }
      index += 2;
    } else if (["--no-pager", "-p", "--literal-pathspecs"].includes(args[index])) {
      index += 1;
    } else {
      break;
    }
  }
  const subcommand = args[index];
  const subargs = args.slice(index + 1);
  return isReadOnlyGitSubcommand(subcommand, subargs)
    && areGitReadOperandsInsideRoot(subcommand, subargs, operandRoot);
}

/**
 * `extraRoots` (NVA-B-READCONTAIN-2): zero or more additional, per-invocation resolved roots a
 * read target may also fall under, ADDITIVE to BOUNDED_PIPELINE_ADDITIONAL_ROOTS -- never a
 * replacement for it. Defaults to `[]` so every pre-existing call site naming only
 * `(command, root)` is unaffected. Threaded into the containment-checked lanes (the
 * single-command, git-pipeline, `&&`-chain/trailing-stderr-redirect, rg-to-rg/rg-to-head,
 * and cat-pipeline families), all backed by the shared realpath-safe containment discipline.
 */
export function isReadOnlyDiagnosticCommand(command, root, extraRoots = []) {
  command = win32QuotedDrivePathCommand(command);
  const parsed = parseGuardCommand(command, root, { platform: CLAUDE_BASH_SHELL_DIALECT_PLATFORM });
  const pipelineRoots = [...BOUNDED_PIPELINE_ADDITIONAL_ROOTS, ...extraRoots];
  // These new diagnostics have one exact shape family; do not inherit the
  // generic trailing stderr redirect or any wider pipeline source rule.
  if (parsed.parseStatus === "accepted" && isSystemDiagnosticName(parsed.segments[0].executable)) {
    return parsed.redirects.length === 0
      && ((parsed.segments.length === 1 && parsed.operators.length === 0
        && isSystemDiagnosticSource(parsed.segments[0], root, pipelineRoots))
        || isBoundedSystemDiagnosticPipeline(parsed, root, pipelineRoots));
  }
  if (isBoundedReadOnlyPipeline(parsed, root, pipelineRoots)) return true;
  if (isBoundedGrepPipeline(parsed, root, pipelineRoots)) return true;
  if (isBoundedCatPipeline(parsed, root, pipelineRoots)) return true;
  if (isBoundedGitPipeline(parsed, root, pipelineRoots)) return true;
  if (parsed.parseStatus === "accepted" && parsed.segments.length === 2 && parsed.operators[0]?.operator === "|"
    && parsed.redirects.length >= 1 && parsed.redirects.length <= 2) {
    const windows = parsed.dialect === "windows-readonly-pipeline";
    if (parsed.redirects.every((redirect) => isNullDeviceOutputRedirect(redirect, windows))) {
      const withoutNull = { ...parsed, redirects: [] };
      const isBlobHash = parsed.segments[0]?.executable === "git"
        && ["cat-file"].includes(parsed.segments[0]?.argv?.[0] === "--no-pager" ? parsed.segments[0]?.argv?.[1] : parsed.segments[0]?.argv?.[0])
        && ["sha256sum", "shasum"].includes(parsed.segments[1]?.executable);
      if (!isBlobHash && (isBoundedReadOnlyPipeline(withoutNull, root, pipelineRoots)
        || isBoundedGrepPipeline(withoutNull, root, pipelineRoots)
        || isBoundedCatPipeline(withoutNull, root, pipelineRoots)
        || isBoundedGitPipeline(withoutNull, root, pipelineRoots))) return true;
    }
  }
  if (isBoundedReadOnlyNewlineChain(command, root, extraRoots)) return true;
  if (isBoundedReadOnlyAndChain(command, root, extraRoots)) return true;
  if (isReadOnlyDiagnosticCommandWithTrailingStderrRedirect(command, root, extraRoots)) return true;
  return isReadOnlySimpleWords(simpleWords(command, root, { platform: CLAUDE_BASH_SHELL_DIALECT_PLATFORM }), root, pipelineRoots);
}

export function isRejectedReadFamilyCommand(command, root) {
  const parsed = parseGuardCommand(command, root, { platform: CLAUDE_BASH_SHELL_DIALECT_PLATFORM });
  const windows = parsed.dialect === "windows-direct";
  const redirectsAllowed = parsed.redirects.length === 0
    || (parsed.redirects.length <= 2 && parsed.redirects.every((redirect) => isNullDeviceOutputRedirect(redirect, windows)));
  if (parsed.parseStatus !== "accepted" || parsed.segments.length !== 1
    || parsed.operators.length !== 0 || !redirectsAllowed) return false;
  const { executable, argv } = parsed.segments[0];
  const name = basename(executable).toLowerCase();
  if (["cat", "rg", "grep", "head", "tail", "wc", "stat", "file", "ls", "nl"].includes(name)
    || isSystemDiagnosticName(name)) return true;
  // C28-GUARD-LANES (AC-108): find, sed and the checksum readers were in no list here, so a call the read grammar did not admit (a target the passive-read policy
  // refuses: a credential root, a system root, a directory holding a secret) fell through to the lifecycle tail and was ADMITTED while `ls`, `cat`, `rg`, `grep`,
  // `stat` and `head` on the same target were refused -- for the main session and a subagent alike (one hook path serves both). They count as read-family only
  // for that cause, never for their write or exec forms (`sed -i`, `find -delete` on an ordinary target keep the lanes that decide them today).
  if (SCOPE_SCREENED_READERS.has(name)) {
    // C75 AE (V12): the file operands of a plain `sed -n <script> <file>` are judged like `cat`'s: a glob character in one is refused by the read policy, so the command is refused too
    // instead of falling through to the lifecycle tail and being admitted (`sed -n 1p vault/id_*`, `sed -n 1p dir/we[ird]/x.md`). With -e/-f the script is an operand, so the old rule stays.
    const fileOperands = name === "sed" && !argv.some((token) => ["-e", "-f", "--expression", "--file"].includes(token) || /^(?:-[A-Za-z]*i|--in-place)/u.test(token));
    return qp4ReadTargetOperands(name, argv).some((token) => {
      if (typeof token !== "string" || token === "" || token.includes("\0")) return false;
      if (/[$`*?\[\]{}]/u.test(token)) return fileOperands;
      try { return !isAllowedPassiveReadTarget(token, { rootDir: root, recursive: true }); } catch { return false; }
    });
  }
  // C72 W3-G2 (C30): a read-only git verb aimed at ANOTHER repository (`-C <outside>`) that the read grammar did not admit is a rejected READ, decided by the read-scope
  // lane; without this it fell through to the lifecycle tail. A `-C` target inside the project keeps the lanes that decide it today.
  if (name === "git") {
    const cIndex = argv.indexOf("-C");
    const target = cIndex >= 0 ? argv[cIndex + 1] : undefined;
    const candidate = typeof target === "string" ? rawReadCandidatePath(target, root) : null;
    if (candidate !== null && !pathInside(resolve(root), resolve(candidate)) && isReadOnlyGitVerbCommand(argv, cIndex)) return true;
  }
  if (name === "git" && argv[0] === "diff"
    && argv.some((arg) => arg === "--output" || arg.startsWith("--output=")
      || arg === "--ext-diff" || arg === "--textconv")) return true;
  if (["node", "node.exe"].includes(name)
    && /^(?:--(?:eval|print)(?:=|$)|-(?:e|p|pe|ep)(?:$|[^-]))/u.test(argv[0] ?? "")) return true;
  if (["node", "node.exe"].includes(name)
    && argv.some((arg) => arg === "--test-reporter-destination"
      || arg.startsWith("--test-reporter-destination="))) return true;
  return false;
}

/**
 * GRAMMARHINT-1 AC-2 / GUARDFIX-2: the one GUARD-PARSE-UNSUPPORTED shape with a fixed, safe,
 * universally available remediation -- a `git commit ... -m <value>` (or `--message`) whose
 * message text carries a literal newline or carriage return, which the closed grammar can
 * never admit (control characters are refused unconditionally, parseGuardCommand()'s first
 * line, before any tokenization runs). Split the message into single-line -m arguments and
 * use Git's --trailer switches for the provenance block.
 *
 * It is delivered as MESSAGE TEXT, never as a typed retryAction. AC-047-140 admits an entry
 * into `pipeline.guard-retry-actions.v1` only when "every returned action is a
 * separate-tool-call, independently admitted read-only diagnostic", and `git commit -F` is a
 * mutation the closed grammar does not admit on its own -- not a borderline case but exactly
 * what that sentence excludes. Shipping it as an action also put the producer at odds with the
 * envelope's only in-repo consumer: denialRetryActions() (lib/human-guard-override.mjs) drops
 * every action whose `mutation` is not `false`, so it could never be executed through that
 * path either. Prose carries no such contract -- it can name a mutating fix without claiming
 * the envelope's read-only guarantee for it, which is why the help survives here undiminished.
 *
 * Detected narrowly, by raw text, never by re-parsing the command into the closed grammar:
 * "git commit" at the start, an -m/--message flag present, and a literal newline/CR
 * somewhere in the command. A false negative here only means no remediation line is printed
 * (never worse than the silence that preceded it); it can never print a wrong one, and
 * printing it never changes what the grammar admits (AC-3) -- the verdict is untouched, only
 * better explained. Deliberately narrow: `git -C <dir> commit` and other prefixed invocations
 * are not matched (reported as a known limitation, not silently claimed as covered).
 */
function commitMessageFileRemediation(command) {
  if (typeof command !== "string") return null;
  if (!/^\s*git\s+commit\b/u.test(command)) return null;
  if (!/(?:^|\s)-m(?:[\s"'=]|$)|(?:^|\s)--message\b/u.test(command)) return null;
  if (!/[\r\n]/u.test(command)) return null;
  return "Remediation: use separate stage and commit tool calls, naming the same exact paths in both. "
    + "Run \"git add -- <paths>\" first. For marker-free literal content, use "
    + "\"git commit -m 'docs: update guidance' -m 'Explain the change' --trailer 'AI-Assisted: true' -- <paths>\". "
    + "Keep each -m argument on one line. A quoted parenthesis in a scoped subject or required Dispatch role "
    + "is admitted by guard-push only in one plain printable-ASCII git commit on one line, with no backslash and no global option; "
    + "other fail-closed shell markers remain refused even when quoted. Preserve that exact content "
    + "and required trailers in a message file, then use \"git commit -F <msgfile> -- <paths>\". "
    + "Include Dispatch only when the repository requires it; never strip required provenance to fit the file-free form.";
}

/**
 * Recognises an actual, unquoted here-document introducer without trying to admit or fully
 * parse heredocs. This deliberately understands only the small syntax needed to avoid a
 * misleading help line for quoted text such as `printf '<<EOF'`: outside quotes, `<<` (or
 * `<<-`) must be followed by one conservative delimiter token and a later line break.
 *
 * A false negative leaves today's refusal unchanged. A false positive would suggest Write/Edit
 * for ordinary quoted content, so this scanner is intentionally narrower than shell heredoc
 * syntax (which the closed grammar continues to reject in all forms).
 */
function hasHeredocIntroducer(command) {
  if (typeof command !== "string" || !/[\r\n]/u.test(command)) return false;
  let quote = null;
  let escaped = false;
  for (let index = 0; index < command.length - 1; index += 1) {
    const char = command[index];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (char === "\\" && quote !== "'") {
      escaped = true;
      continue;
    }
    if (quote !== null) {
      if (char === quote) quote = null;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      continue;
    }
    if (char !== "<" || command[index + 1] !== "<") continue;

    let cursor = index + 2;
    if (command[cursor] === "-") cursor += 1;
    while (command[cursor] === " " || command[cursor] === "\t") cursor += 1;
    const delimiterStart = command[cursor];
    if (delimiterStart === "'" || delimiterStart === '"') {
      const delimiterEnd = command.indexOf(delimiterStart, cursor + 1);
      if (delimiterEnd > cursor + 1 && /[\r\n]/u.test(command.slice(delimiterEnd + 1))) return true;
      continue;
    }
    const delimiter = command.slice(cursor).match(/^[A-Za-z_][A-Za-z0-9_]*\b/u);
    if (delimiter !== null && /[\r\n]/u.test(command.slice(cursor + delimiter[0].length))) return true;
  }
  return false;
}

function heredocFileRemediation(command) {
  if (!hasHeredocIntroducer(command)) return null;
  return "Remediation: here-documents are not admitted by the closed shell grammar. "
    + "If the here-document was creating repository content, use Write for a new file or Edit for an existing file instead; "
    + "keep any resulting command as a separate tool call.";
}

/** P2-2: a part that is exactly `cd <absolute project root>`; every command is already judged against that root, so dropping it changes nothing. */
function isProjectRootCdPart(part, root) {
  const parsed = parseGuardCommand(part, root, { platform: CLAUDE_BASH_SHELL_DIALECT_PLATFORM });
  return parsed.parseStatus === "accepted" && parsed.segments.length === 1
    && parsed.operators.length === 0 && parsed.redirects.length === 0
    && basename(parsed.segments[0].executable).toLowerCase() === "cd"
    && parsed.segments[0].argv.length === 1 && isProjectRootOperand(parsed.segments[0].argv[0], root);
}

/**
 * P2-2 (Claude greenfield run 3): the most frequent refused shape was a `;`/newline list of reads, often led by
 * `cd <project root>` and holding an admitted pipeline such as `grep … | head -80`. retryActionsForDeniedCommand
 * types only single-segment parts (the v1 envelope has one executable and argv per action), so such a list got an
 * empty envelope and the agent guessed. This splits on top-level `;` and newlines only (quote- and escape-aware;
 * nothing with a backtick or `$(` is split), drops a `cd <project root>` part, and judges every remaining part with
 * the exact classifier a standalone call is judged by. It is message text only: it never admits anything, and a
 * part it calls admitted is admitted when run on its own because it is that same classifier's verdict.
 */
function splitTopLevelSeparatedParts(command) {
  if (typeof command !== "string" || /[\0`]/u.test(command) || /\$\s*\(/u.test(command)) return null;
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
    if (quote !== "'" && char === "\\") { escaped = true; continue; }
    if (quote !== null) { if (char === quote) quote = null; continue; }
    if (char === "'" || char === "\"") { quote = char; continue; }
    if (char === ";" || char === "\n" || char === "\r") {
      parts.push(command.slice(start, index).trim());
      start = index + 1;
    }
  }
  if (quote !== null || escaped) return null;
  parts.push(command.slice(start).trim());
  const nonEmpty = parts.filter((part) => part !== "");
  return nonEmpty.length >= 2 ? nonEmpty : null;
}

const SEPARATED_PARTS_LISTED = 8;

const SEPARATED_PART_CHARS = 160;

export function separatedPartsRemediation(command, root, extraRoots = []) {
  const parts = splitTopLevelSeparatedParts(command);
  if (parts === null) return null;
  // A part is echoed into the denial text: a quoted line break or other control character in it could start a line of its own
  // (one shaped like the retry-actions envelope, which a consumer parses line by line), so such a list gets no text at all.
  if (parts.some((part) => /[\u0000-\u001f\u007f]/u.test(part))) return null;
  const droppedCd = parts.some((part) => isProjectRootCdPart(part, root));
  const rest = parts.filter((part) => !isProjectRootCdPart(part, root));
  if (rest.length === 0) return null;
  // After a directory change to anywhere but the root, a relative operand names another file than it does from the root, so
  // "admitted exactly as written" would be a wrong claim: no verdict is given.
  if (rest.some((part) => /^(?:cd|pushd|popd)(?:\s|$)/u.test(part))) return null;
  const shown = (part) => (part.length > SEPARATED_PART_CHARS ? `${part.slice(0, SEPARATED_PART_CHARS)}…` : part);
  const admitted = [];
  const other = [];
  rest.slice(0, SEPARATED_PARTS_LISTED).forEach((part, index) => {
    (isReadOnlyDiagnosticCommand(part, root, extraRoots) ? admitted : other).push(`(${index + 1}) ${shown(part)}`);
  });
  const lines = ["Remediation: run each part as its own tool call; a ; or a line break joins commands the closed grammar does not compose."];
  if (droppedCd) lines.push("Leave out the \"cd <project root>\" part: every command is already judged against the project root.");
  if (admitted.length > 0) lines.push(`Admitted on its own, exactly as written: ${admitted.join("  ")}`);
  if (other.length > 0) lines.push(`Not an admitted read-only form on its own (re-spell it, or use the native Read, Grep or Glob tool; any other command is judged when it runs): ${other.join("  ")}`);
  if (rest.length > SEPARATED_PARTS_LISTED) lines.push(`${rest.length - SEPARATED_PARTS_LISTED} more part(s) not listed; judge them the same way.`);
  return lines.join("\n");
}

export function grammarRemediation(command) {
  if (typeof command === "string" && /^\s*node(?:\.exe)?\s+(?:-e|--eval|-p|--print)(?:\s|=|$)/u.test(command)) {
    return "Remediation: arbitrary inline Node code stays refused. Write the probe to a workspace scratch/browser-probe.mjs file with Write/Edit, then run node scratch/browser-probe.mjs as a separate tool call. Ordinary lifecycle, role and filesystem guards still apply to that script route.";
  }
  return commitMessageFileRemediation(command) ?? heredocFileRemediation(command);
}

/**
 * Recover only independent semicolon- or physical-newline-separated
 * diagnostics. This is a correction hint, never an execution bypass: each
 * returned argv must pass the same closed single-command read-only policy on
 * its own. Quoted and escaped newlines are deliberately not normalized -- a
 * newline inside quotes (the `git commit -m` case above) yields no action at
 * all, and its remediation is printed as message text instead. No caller may
 * add an entry past the per-part policy below: the returned list is the whole
 * envelope, and every element of it has passed that policy.
 */
export function retryActionsForDeniedCommand(command, root, extraRoots = []) {
  if (typeof command !== "string" || command.trim() === ""
    || /[\0`]/u.test(command) || /\$\s*\(/u.test(command)) return [];
  const parts = [];
  let quote = null;
  let escaped = false;
  let start = 0;
  for (let index = 0; index < command.length; index += 1) {
    const char = command[index];
    if (escaped) {
      if (char === "\r" || char === "\n") return [];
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
    if (char === ";" || char === "\n" || char === "\r") {
      if (char === "\r" && command[index + 1] !== "\n") return [];
      parts.push(command.slice(start, index).trim());
      start = index + (char === "\r" ? 2 : 1);
      if (char === "\r") index += 1;
      continue;
    }
    if ("|&<>()".includes(char)) return [];
  }
  if (quote !== null || escaped || parts.length === 0) return [];
  parts.push(command.slice(start).trim());
  if (parts.some((part) => part === "")) return [];
  // P2-2: a `cd <project root>` part changes nothing the other parts are judged against, so it is left out rather than emptying the envelope.
  const reads = parts.filter((part) => !isProjectRootCdPart(part, root));
  if (reads.length === 0) return [];
  const actions = [];
  for (const part of reads) {
    const parsed = parseGuardCommand(part, root, { platform: CLAUDE_BASH_SHELL_DIALECT_PLATFORM });
    if (parsed.parseStatus !== "accepted" || parsed.segments.length !== 1
      || parsed.operators.length !== 0 || parsed.redirects.length !== 0
      || !isReadOnlyDiagnosticCommand(part, root, extraRoots)) return [];
    actions.push({
      executable: parsed.segments[0].executable,
      argv: [...parsed.segments[0].argv],
      mutation: false,
      requiresConfirmation: false,
      executionBoundary: "separate-tool-call",
      expected: { exitCodes: [0, 1] },
    });
  }
  return actions;
}
