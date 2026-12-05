// SPDX-License-Identifier: SUL-1.0

import { isPhysicalScratchTarget } from "./physical-scratch-boundary.mjs";
import { basename } from "node:path";
import { classifyPowerShellCmdlets, isGitIndexOnlyInvocation, parseGuardCommand, sedWriteTargets } from "./guard-command-grammar-core.mjs";
import { scanShell } from "./git-cmd.mjs";
import { GIT_GLOBAL_OPTIONS_WITH_VALUE, GIT_NO_PATHSPEC_VERBS, GIT_NO_PATHSPEC_VERB_KNOWN_OPTIONS, GIT_SHELL_PAYLOAD_OPTIONS, GIT_TREEISH_PATHSPEC_VERBS, GIT_WRITE_VERBS, IN_PLACE_EXECUTABLES, IN_PLACE_FLAGS, OPAQUE_CODE_FLAGS, PARSED_ONLY_WRITE_EXECUTABLES, WRITE_EXECUTABLES, hit, normalizeSeparators } from "./protected-test-paths-core.mjs";

export { TESTPATH_SHELL_DENIAL_CODE, WRITER_COMMIT_SCHEMA, WRITER_COMMIT_STORE_SEGMENTS, WRITER_GATE_STRENGTH_IDS, loadProtectedTestPathRules, protectedTestPathRuleFor, resolveGuardConfigPath, stagedClosedContinuityMatchesBinding, writerCommitAdmission, writerCommitConsume, writerCommitMac, writerCommitStoreDir } from "./protected-test-paths-core.mjs";

/**
 * PowerShell cmdlets (and the shipped aliases for them) that write or delete a named path.
 * PowerShell never reaches the POSIX grammar below — `guard-lifecycle-ready.mjs` returns
 * early for it, deliberately — so this lane matches on the leading verb of the raw command
 * text instead, which is the shape `Set-Content project/guard-config.json` already proved
 * necessary for the sibling gate.
 */
const POWERSHELL_WRITE_VERBS = Object.freeze(new Set([
  "set-content", "add-content", "clear-content", "out-file", "tee-object",
  "copy-item", "move-item", "remove-item", "new-item", "rename-item", "set-item",
  "sc", "ac", "clc", "cpi", "mi", "ri", "ni", "rni", "si", "copy", "move", "del",
  "erase", "rd", "rm", "ren", "mv", "cp",
]));

/** Maximal runs of characters a filename or path can be made of. */
const PATH_TOKEN = /[A-Za-z0-9_.\-/\\~]+/gu;

/**
 * Remove every shell quote delimiter from command text, so that the path the shell would build
 * is visible to the rule match: single and double quotes, and the dollar sign of an ANSI-C or
 * locale quoted word. The shell removes quoting before it opens a redirect target, so a target
 * spelled with quotes names the same file as its unquoted spelling, and a quote must never hide
 * a protected path (PO decision 2026-10-17, G24-LIVE).
 *
 * This is a deliberate fail-closed OVER-approximation, not a shell parser: it ignores quote
 * nesting and escapes, so it may also join fragments a real shell would keep apart. A surplus
 * candidate costs a refused command at worst; a missing candidate is a protected write. The
 * parsed redirect lane tests the stripped target; the unparsed fallback appends the stripped
 * tokens after the raw ones, so every raw candidate is still tested.
 */
function stripShellQuoteDelimiters(text) {
  return text.replace(/[$](?=['"])/gu, "").replace(/['"]/gu, "");
}

/**
 * Remove POSIX backslash escapes from command text: outside quotes, a backslash followed by any
 * character yields that character, so `gu\ard` opens the same file as `guard`. A lone trailing
 * backslash yields nothing. Like the quote strip above this is a fail-closed OVER-approximation,
 * not a shell parser (it also unescapes inside single quotes, where a real shell keeps the
 * backslash): the escaped spelling always stays a candidate of its own and the unescaped
 * spelling is an ADDITIONAL one, so no raw candidate is ever dropped (PO decision 2026-10-17).
 */
function stripShellBackslashEscapes(text) {
  return text.replace(/\\([\s\S]?)/gu, "$1");
}

function normalizedExecutable(word) {
  if (typeof word !== "string" || word === "") return "";
  return basename(word.replace(/\\/gu, "/")).toLowerCase().replace(/\.exe$/u, "");
}

/**
 * A protected rule's literal basename, when the pattern's last path segment is a plain
 * escaped literal. Derived, never configured separately: the rule stays the single source
 * of truth and a pattern too clever to reduce simply contributes no needle (fail-open for
 * this ONE narrower lane, while the full-path lane keeps covering it).
 */
const NEEDLE_EXPANSION_CAP = 32;

/**
 * Expand the small regex shapes this repository's own rules actually use into literal
 * alternatives: innermost non-capturing groups, with or without a trailing `?`. Bounded by
 * NEEDLE_EXPANSION_CAP and by "innermost group contains no parenthesis", so a pattern using
 * anything richer simply stops expanding and contributes no needle rather than sending this
 * function looking for a general regex engine.
 *
 * Without this, a rule written as an alternation of two directories with a nested optional
 * group -- the shape guarding the very suite the reported bypass wrote to -- reduced to a
 * segment full of metacharacters and yielded nothing.
 */
function expandPatternAlternatives(body) {
  let alternatives = [body];
  for (let round = 0; round < 8; round += 1) {
    const next = [];
    let expanded = false;
    for (const candidate of alternatives) {
      const match = /\(\?:([^()]*)\)(\??)/u.exec(candidate);
      if (match === null) { next.push(candidate); continue; }
      expanded = true;
      const branches = match[1].split("|");
      if (match[2] === "?") branches.push("");
      for (const branch of branches) {
        next.push(candidate.slice(0, match.index) + branch + candidate.slice(match.index + match[0].length));
      }
    }
    alternatives = [...new Set(next)];
    if (!expanded || alternatives.length > NEEDLE_EXPANSION_CAP) break;
  }
  return alternatives.length > NEEDLE_EXPANSION_CAP ? [] : alternatives;
}

export function protectedTestPathBasenameNeedles(rules) {
  const needles = [];
  const seen = new Set();
  for (const rule of rules) {
    for (const alternative of expandPatternAlternatives(rule.re.source.replace(/\$$/u, ""))) {
      const segment = alternative.split("/").at(-1) ?? "";
      // Test for metacharacters with every `\X` escape pair REMOVED, never on the unescaped
      // result: `guard-git\.test\.mjs` is a pure literal, but its unescaped form contains
      // three dots and a naive check rejects every real rule this repository has.
      if (/[\\^$.*+?()[\]{}|]/u.test(segment.replace(/\\./gu, ""))) continue;
      const literal = segment.replace(/\\(.)/gu, "$1");
      if (literal === "") continue;
      const needle = literal.toLowerCase();
      const key = `${rule.id} ${needle}`;
      if (seen.has(key)) continue;
      seen.add(key);
      needles.push({ rule, needle });
    }
  }
  return needles;
}

/**
 * Whole-token containment, borrowed verbatim in spirit from `matchesProtectedBasename()` in
 * guard-lifecycle-ready.mjs: `guard-git.test.mjs.bak` is a different file from
 * `guard-git.test.mjs` and a raw `.includes()` cannot tell them apart.
 */
function containsWholeToken(haystack, needle) {
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  return new RegExp(`(?<![a-z0-9._-])${escaped}(?![a-z0-9._-])`, "u").test(haystack);
}

function ruleForCandidate(rules, candidate, rootDir) {
  if (rootDir && isPhysicalScratchTarget(candidate, { rootDir })) return null;
  if (typeof candidate !== "string" || candidate === "") return null;
  const normalized = normalizeSeparators(candidate);
  return rules.find((rule) => rule.re.test(normalized)) ?? null;
}

/** Non-flag operands of a segment, `--`-aware, with `dd`'s `of=` operand folded in. */
function operands(argv) {
  const values = [];
  let afterDashDash = false;
  for (const arg of argv) {
    if (!afterDashDash && arg === "--") { afterDashDash = true; continue; }
    if (!afterDashDash && arg.startsWith("-")) continue;
    values.push(arg.startsWith("of=") ? arg.slice(3) : arg);
  }
  return values;
}

function withoutMkdirModeValues(argv) {
  const kept = [];
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--") { kept.push(...argv.slice(index)); break; }
    kept.push(argv[index]);
    if (argv[index] === "--mode" || /^-[A-Za-z]*m$/u.test(argv[index])) index += 1;
  }
  return kept;
}

/**
 * File operands a non-Git writer can actually modify.
 *
 * A generic non-flag walk is deliberately conservative for unknown writers,
 * but `cp`, `install`, and `ln` have a simple, stable exception: their final
 * operand is the destination and their earlier operands are read-only sources.
 * Treating every operand as a target made a copy of a protected suite INTO an
 * in-root scratch file look like a rewrite of that suite. `mv` is excluded on
 * purpose: moving a protected source removes it, so both source and
 * destination remain protected write candidates there.
 */
function writeTargetOperands(executable, argv) {
  // C76 FU1b: the value of `-m MODE` / `--mode MODE` (also the last letter of a `-pm MODE` cluster) is an option value, never a directory; `--mode=MODE` is one flag token.
  const values = operands(executable === "mkdir" ? withoutMkdirModeValues(argv) : argv);
  if (["cp", "install", "ln"].includes(executable)) return values.length === 0 ? [] : [values.at(-1)];
  return values;
}

/**
 * Real write-target operands for a git subcommand's OWN argv (the tokens after the
 * subcommand), per-subcommand rather than generic -- Requirement 3 of the backlog item named
 * on `GIT_NO_PATHSPEC_VERBS`/`GIT_TREEISH_PATHSPEC_VERBS` above. `verb` is never itself a
 * candidate here because it is never part of `postVerbArgv` (the caller slices it off), which
 * is what fixes the `checkout`/`rebase`-as-a-path defect for every verb, not only the two named
 * subcommands below.
 */
function gitWriteTargetOperands(verb, postVerbArgv) {
  if (GIT_NO_PATHSPEC_VERBS.has(verb)) return [];
  // C68 D2 (A15): `git checkout -b <name>` / `git switch -c <name>` with NO start point creates a branch at the current commit; the index and the working
  // tree stay as they are, so the name is not a path and no file is written. Exactly the flag and one plain branch name: a start point (which can move the
  // tree), a second operand or any other option keeps the conservative reading below.
  if ((verb === "checkout" || verb === "switch") && postVerbArgv.length === 2
    && postVerbArgv[0] === (verb === "checkout" ? "-b" : "-c")
    && /^[A-Za-z0-9][A-Za-z0-9._/-]*$/u.test(postVerbArgv[1]) && !postVerbArgv[1].includes("..") && !postVerbArgv[1].endsWith("/")) return [];
  if (GIT_TREEISH_PATHSPEC_VERBS.has(verb)) {
    const dashDashIndex = postVerbArgv.indexOf("--");
    // An explicit `--` is the unambiguous git-grammar boundary: everything at-or-after it is
    // `operands()`'s ordinary "--"-aware walk, so passing the slice STARTING AT "--" both
    // drops every pre-"--" tree-ish/revision token and keeps every post-"--" pathspec,
    // including one that happens to start with "-".
    if (dashDashIndex !== -1) return operands(postVerbArgv.slice(dashDashIndex));
    // No "--" at all: stay on the generic path (see GIT_TREEISH_PATHSPEC_VERBS' own doc
    // comment for why -- this ambiguous shape must not narrow detection).
  }
  return operands(postVerbArgv);
}

/**
 * The opaque shell payloads a git subcommand's OWN argv hands to a payload-carrying option
 * (`GIT_SHELL_PAYLOAD_OPTIONS`). Separate from `gitWriteTargetOperands()` on purpose: these are
 * not operands of the subcommand and are not pathspecs -- they are code, and the caller puts
 * their path-shaped runs on the `opaque-interpreter-code` lane.
 *
 * Three rules for long options, applied in this order, and the order is load-bearing:
 *
 *   1. A name that is a PREFIX of a payload option (`--exec` -> `--exe`, `--ex`, `--e`) carries
 *      a payload. git's `parse-options` resolves unambiguous abbreviations; so does this. The
 *      over-approximation past git's own ambiguity check (`--e` is ambiguous for git, and
 *      accepted as a payload option here) is deliberate: re-encoding git's ambiguity table
 *      would repeat the enumeration mistake one layer down, and the cost is a candidate on a
 *      command git already refuses.
 *   2. A name that is a prefix of a `GIT_NO_PATHSPEC_VERB_KNOWN_OPTIONS` entry, or any `--no-`
 *      negation, carries none.
 *   3. Anything else, on a verb whose operands yield no candidates at all, is UNRECOGNISED and
 *      its argument is treated as a payload -- the fail-closed default round-L finding F1 asks
 *      for. The spelling nobody enumerated is caught here rather than admitted in silence.
 *
 * Short options are unchanged: `-x <cmd>`, the glued `-x<cmd>` and `-x=<cmd>`. No fail-closed
 * default applies to them (see `GIT_NO_PATHSPEC_VERB_KNOWN_OPTIONS` for why).
 *
 * Both the earlier byte-identical-spelling behaviour and its docblock -- which claimed "all
 * three spellings git accepts are covered" -- were measured wrong: git executed `--exe` and
 * `--ex`, and the classifier produced no candidate at all for either.
 */
function gitShellPayloads(verb, postVerbArgv) {
  const flags = GIT_SHELL_PAYLOAD_OPTIONS.get(verb) ?? [];
  const knownOptions = GIT_NO_PATHSPEC_VERB_KNOWN_OPTIONS.get(verb);
  // The fail-closed default is scoped to verbs that have no other candidate source at all; on
  // any other verb an unrecognised option's argument is still reachable as an operand.
  const failClosed = knownOptions !== undefined && GIT_NO_PATHSPEC_VERBS.has(verb);
  if (flags.length === 0 && !failClosed) return [];
  const longFlags = flags.filter((flag) => flag.startsWith("--"));
  const shortFlags = flags.filter((flag) => !flag.startsWith("--"));

  const payloads = [];
  for (let index = 0; index < postVerbArgv.length; index += 1) {
    const arg = postVerbArgv[index];

    if (arg.startsWith("--") && arg.length > 2) {
      const equals = arg.indexOf("=");
      const name = equals === -1 ? arg : arg.slice(0, equals);
      const gluedValue = equals === -1 ? null : arg.slice(equals + 1);
      const isPayloadOption = longFlags.some((flag) => flag.startsWith(name));
      const isKnownOption = name.startsWith("--no-")
        || (knownOptions ?? []).some((flag) => flag.startsWith(name));
      if (!isPayloadOption && (isKnownOption || !failClosed)) continue;
      if (gluedValue !== null) { payloads.push(gluedValue); continue; }
      const value = postVerbArgv[index + 1];
      // A trailing flag with no value carries no payload; consume the value so it can never be
      // read a second time as a bare operand.
      if (value === undefined) continue;
      // Rule 3 only: an unrecognised option followed by another option is a boolean next to its
      // neighbour, not an option with an argument. Rule 1 consumes unconditionally, because a
      // real shell payload may legitimately begin with "-".
      if (!isPayloadOption && value.startsWith("-")) continue;
      payloads.push(value);
      index += 1;
      continue;
    }

    if (shortFlags.includes(arg)) {
      const value = postVerbArgv[index + 1];
      if (value !== undefined) { payloads.push(value); index += 1; }
      continue;
    }
    const glued = shortFlags.find((flag) => arg.startsWith(flag) && arg.length > flag.length);
    if (glued === undefined) continue;
    payloads.push(arg.slice(glued.length + (arg[glued.length] === "=" ? 1 : 0)));
  }
  return payloads;
}

/**
 * Redirect targets in PowerShell command text: `>`, `>>`, `n>`, `n>>`, `*>` and `*>>` write the
 * named file with no cmdlet at all (`'x' > path`). Each target word is tested quote-stripped
 * (PowerShell treats the typographic quotes like the ASCII ones) and again with its backtick
 * escapes removed, because a backtick is PowerShell's escape character, the analogue of the POSIX
 * backslash: guar`d names the file guard. A stream merge (`2>&1`) names no file and yields nothing.
 *
 * Fail-closed and deliberately simple: the scan does not track string literals, so a `>` inside a
 * quoted string is tested like any other. A surplus candidate costs a refused command only when it
 * also names a protected path; a missing candidate is a protected write. NOT reached: a target that
 * is computed at run time (`> (Join-Path $dir 'x')`, a variable), the same residual the other lanes
 * of this module already state.
 */
function powershellRedirectTargets(command) {
  const targets = [];
  const seen = new Set();
  const add = (candidate) => {
    if (candidate === "" || seen.has(candidate)) return;
    seen.add(candidate);
    targets.push({ candidate, lane: "powershell-redirect" });
  };
  for (const match of command.matchAll(/>{1,2}\s*([^\s;|&(){}<>,]+)/gu)) {
    const unquoted = match[1].replace(/['"\u2018\u2019\u201A\u201B\u201C\u201D\u201E]/gu, "");
    const unescaped = unquoted.replace(/`([\s\S]?)/gu, "$1");
    add(unquoted);
    add(unescaped);
    for (const token of unescaped.match(PATH_TOKEN) ?? []) add(token);
  }
  return targets;
}

/**
 * PowerShell candidates: the raw write-cmdlet operand, plus any path-shaped sub-tokens
 * embedded inside it (an operand can carry characters PATH_TOKEN would otherwise split on,
 * e.g. a quoted argument with an inner separator) — the same coverage
 * `protectedTestPathShellHit()`'s PowerShell branch always gave, now expressed as candidates
 * rather than as an inline rule check.
 */
function powershellWriteTargets(command) {
  const words = command.trim().split(/\s+/u);
  const targets = [];
  const cmdletOperands = words.length >= 2 && POWERSHELL_WRITE_VERBS.has(normalizedExecutable(words[0])) ? words.slice(1) : [];
  for (const word of cmdletOperands) {
    const stripped = word.replace(/^["']|["']$/gu, "");
    targets.push({ candidate: stripped, lane: "powershell-write-cmdlet" });
    for (const token of stripped.match(PATH_TOKEN) ?? []) {
      if (token === stripped) continue;
      targets.push({ candidate: token, lane: "powershell-write-cmdlet" });
    }
  }
  // The cmdlet candidates keep their order and lane; redirect candidates follow them.
  return [...targets, ...powershellRedirectTargets(command)];
}

/**
 * NVA-B-OPAQUELANE-1. The `opaque-interpreter-code` lane used to contribute every path-shaped
 * token anywhere in a `node -e`/`python3 -c`-style payload, so a protected path merely MENTIONED
 * in a string a write call is writing ELSEWHERE (prose into a scratch note, say) was refused
 * exactly like a real write target — contradicting this module's own denial text ("only a
 * detected write is refused"). The functions below distinguish the two for the shapes this
 * module can actually parse: a small, explicit set of known write-sink calls (JS `fs`-style
 * `writeFileSync`/`writeFile`/`appendFileSync`/`appendFile`/`unlinkSync`/`unlink`/`rmSync`/`rm`/
 * `remove`, and Python's `open(path, mode)` gated on the mode containing w/a/x/+), where the
 * FIRST argument is the write target and every later argument is content, never scanned.
 *
 * This is bounded, not a language parser: it finds top-level `name(arg0, arg1, ...)` calls,
 * quote- and nesting-aware, so a target assembled via a nested call (`join(dir, 'x.test.mjs')`,
 * the TPSHELL-1 shape) still yields its literal basename from inside that span. Anything the
 * payload's text is NOT attributable to a recognised call's own span — free-standing text
 * between/around calls, a whole payload with zero calls, or a payload with an unbalanced paren
 * or unterminated quote — falls back to the pre-fix blind scan over exactly that text, which is
 * the fail-closed half of resolution 1: a shape this lane cannot resolve into a call structure
 * stays refused if it names a protected path anywhere in that unresolved text (this is also what
 * keeps a variable-indirection bypass attempt, `var p = '<path>'; writeFileSync(p, 'x')`,
 * refused — `p` is not a literal, so the assignment statement is unresolved free text).
 *
 * NOT reached by this: a write sink whose target is its SECOND argument (`renameSync`/
 * `copyFileSync`'s destination), `pwsh`/`powershell -c` payloads (a different grammar), Perl/
 * Ruby code that omits parens, and — as already stated in this module's own header — a write
 * performed by a script the command merely names rather than embeds inline.
 */
const OPAQUE_LANGUAGE_WRITE_SINKS = Object.freeze(new Set([
  "writefilesync", "writefile", "appendfilesync", "appendfile",
  "unlinksync", "unlink", "rmsync", "rm", "remove",
]));

/** The index of `text[start]`'s matching closing quote, escape-aware, or -1 if unterminated. */
function skipQuoted(text, start) {
  const quote = text[start];
  let i = start + 1;
  while (i < text.length) {
    if (text[i] === "\\") { i += 2; continue; }
    if (text[i] === quote) return i;
    i += 1;
  }
  return -1;
}

/** The index of the `(` at `openIndex`'s matching `)`, quote- and nesting-aware, or -1. */
function findMatchingParen(text, openIndex) {
  let depth = 0;
  let i = openIndex;
  while (i < text.length) {
    const char = text[i];
    if (char === "'" || char === "\"") {
      const close = skipQuoted(text, i);
      if (close === -1) return -1;
      i = close + 1;
      continue;
    }
    if (char === "(") { depth += 1; i += 1; continue; }
    if (char === ")") {
      depth -= 1;
      if (depth === 0) return i;
      i += 1;
      continue;
    }
    i += 1;
  }
  return -1;
}

/** `inner`'s top-level comma-separated argument spans (raw text, quotes kept), or null on any
 * unbalanced paren / unterminated quote inside it. */
function splitTopLevelArgs(inner) {
  if (inner.trim() === "") return [];
  const args = [];
  let depth = 0;
  let last = 0;
  let i = 0;
  while (i < inner.length) {
    const char = inner[i];
    if (char === "'" || char === "\"") {
      const close = skipQuoted(inner, i);
      if (close === -1) return null;
      i = close + 1;
      continue;
    }
    if (char === "(") { depth += 1; i += 1; continue; }
    if (char === ")") {
      if (depth === 0) return null;
      depth -= 1;
      i += 1;
      continue;
    }
    if (char === "," && depth === 0) {
      args.push(inner.slice(last, i));
      last = i + 1;
      i += 1;
      continue;
    }
    i += 1;
  }
  args.push(inner.slice(last));
  return args;
}

/**
 * `text`'s TOP-LEVEL calls only — a call nested inside another call's own argument list (the
 * `join(...)` inside `writeFileSync(join(...), 'x')`) is never reported separately; its text is
 * part of that argument's span, which the caller scans as raw text. Returns null on any
 * unbalanced paren or unterminated quote anywhere in `text` (the whole payload is then
 * unresolved). Returns `[]`, not null, for cleanly-parsing text with no call at all.
 */
function parseTopLevelCalls(text) {
  const calls = [];
  let i = 0;
  while (i < text.length) {
    const char = text[i];
    if (char === "'" || char === "\"") {
      const close = skipQuoted(text, i);
      if (close === -1) return null;
      i = close + 1;
      continue;
    }
    if (char === "(") {
      let j = i - 1;
      while (j >= 0 && /[\w$]/u.test(text[j])) j -= 1;
      const nameStart = j + 1;
      const name = text.slice(nameStart, i);
      const close = findMatchingParen(text, i);
      if (close === -1) return null;
      if (name !== "") {
        const argSpans = splitTopLevelArgs(text.slice(i + 1, close));
        if (argSpans === null) return null;
        calls.push({ name: name.toLowerCase(), argSpans, start: nameStart, end: close + 1 });
      }
      i = close + 1;
      continue;
    }
    if (char === ")") return null; // an unmatched close paren -> the whole payload is unresolved
    i += 1;
  }
  return calls;
}

/** Whether `call` is a known write sink, and therefore whether its FIRST argument is a target. */
function isOpaqueWriteSinkCall(call) {
  if (call.name === "open") return call.argSpans.length >= 2 && /[wax+]/iu.test(call.argSpans[1]);
  return OPAQUE_LANGUAGE_WRITE_SINKS.has(call.name);
}

/** A known sink's first argument is a resolved target only when it is one literal path. */
function opaqueLiteralPathArgument(argument) {
  const match = String(argument).trim().match(/^(["'])(.*)\1$/su);
  return match !== null && /^[A-Za-z0-9_.\-/\\~]+$/u.test(match[2]);
}

/**
 * The path-relevant TEXT REGIONS of a JS/Python-shaped opaque interpreter payload — used by
 * BOTH the candidate extraction below and the basename-needle fallback in
 * `protectedTestPathShellHit()`, so a protected path excluded from one is excluded from the
 * other too (fixing both halves of the same defect with one function rather than two).
 *
 * `parsed: false` (unresolved payload: no call found at all, or an unbalanced paren/unterminated
 * quote) leaves `regions` as one conservative region containing `payload` verbatim — byte-identical
 * to this lane's pre-fix blind scan, while retaining why its candidate is not a resolved target.
 *
 * `parsed: true` narrows `regions` to: a known write sink's first-argument span (a resolved target
 * only when it is one literal path),
 * however it is itself expressed — see the nested-call note on `OPAQUE_LANGUAGE_WRITE_SINKS`
 * above); plus any text NOT attributable to any top-level call at all (glue between calls, and
 * text before/after every call) — still scanned, still fail-closed, because this function only
 * narrows what it positively resolved as a call's own argument list. A non-sink call's arguments
 * (`.write(prose)`, `console.log(prose)`, `require('fs')`) are excluded from `regions` entirely:
 * this function only ever calls SUCH a call's OWN args "unrecognised" up to a point, but a call
 * we identified and determined is NOT a write sink is a positive, not a gap — scanning its
 * content anyway would reopen the exact defect this item exists to close.
 */
function opaqueLanguagePayloadRegions(payload) {
  const calls = parseTopLevelCalls(payload);
  if (calls === null || calls.length === 0) {
    return { parsed: false, regions: [{ text: payload, classification: "conservative-possible-write" }] };
  }
  const regions = [];
  const sorted = [...calls].sort((a, b) => a.start - b.start);
  let cursor = 0;
  for (const call of sorted) {
    if (call.start > cursor) {
      regions.push({ text: payload.slice(cursor, call.start), classification: "conservative-possible-write" });
    }
    if (isOpaqueWriteSinkCall(call) && call.argSpans.length > 0) {
      const firstArgument = call.argSpans[0];
      regions.push(opaqueLiteralPathArgument(firstArgument)
        ? { text: firstArgument }
        : { text: firstArgument, classification: "conservative-possible-write" });
    }
    cursor = call.end;
  }
  if (cursor < payload.length) {
    regions.push({ text: payload.slice(cursor), classification: "conservative-possible-write" });
  }
  return { parsed: true, regions };
}

/**
 * Extract every write-target CANDIDATE a shell command's syntax shows it touching —
 * redirect targets, write-capable-executable/git-write-verb operands, and path-shaped tokens
 * inside an opaque interpreter payload or an unparseable command — unfiltered by any
 * protected-path rule set. This is the "one definition" this module's header describes:
 * `protectedTestPathShellHit()` below is a thin filter over this list, and
 * `GUARD-DEVPLAN-SHELL` (guard-lifecycle-ready.mjs) reuses this SAME extraction for the
 * dev-plan lifecycle gate's shell lane, which has no rule set of its own to filter by — which
 * is exactly why this function takes no `rules` argument.
 *
 * A raw `>` on a protected path is the textbook shape from the item's own report. It is read
 * off the parse when the grammar accepts the command, and off the raw text when it does not —
 * an unparseable command is refused by the grammar today, but that refusal is liftable by an
 * HGO grammar capability, and an authority gate built on this extraction must not evaporate
 * the moment the grammar objection is cleared.
 *
 * @returns {Array<{candidate: string, lane: string, classification?: "conservative-possible-write"}>}
 *   every candidate this command's syntax shows writing to, in the order a caller would test them
 *   against a rule set — not filtered, not deduplicated. `classification` appears only when a
 *   fail-closed fallback could not positively resolve the candidate as its write target.
 */
// Only complete, quoted data fed to a plain cat receiver is inert here.
// Use the shared shell scanner for body boundaries; all ambiguous receiver
// syntax, missing terminators and commands after the terminator stay visible.
function withoutInertCatHeredocBodies(command) {
  const scan = scanShell(command);
  if (scan.unterminated) return command;
  let text = command;
  for (const region of [...scan.regions].reverse()) {
    if (region.kind !== "heredoc-body") continue;
    const openerEnd = region.start - 1;
    const openerStart = command.lastIndexOf("\n", openerEnd - 1) + 1;
    const opener = command.slice(openerStart, openerEnd);
    if (!/^\s*cat(?:\s+>{1,2}\s*[A-Za-z0-9_./-]+)?\s+<<-?\s*(?:'[A-Za-z_][A-Za-z0-9_]*'|"[A-Za-z_][A-Za-z0-9_]*")\s*$/u.test(opener)) continue;
    text = text.slice(0, region.start) + text.slice(region.end);
  }
  return text;
}

// This parsed-argv observation classifies a check, never authorizes a patch write.
// Unknown/global configuration, index/cached/output and stdin forms stay closed.
export function readOnlyGitApplyCheckArguments(argv) {
  if (!Array.isArray(argv) || argv.some(arg => typeof arg !== "string" || /[\0\r\n]/u.test(arg))) return null;
  let index = 0, directory = null;
  const seen = new Set();
  while (index < argv.length && argv[index] !== "apply") {
    const option = argv[index++];
    if (seen.has(option)) return null;
    seen.add(option);
    if (option === "-C") {
      const value = argv[index++];
      if (!value || value.startsWith("-") || value.split(/[\\/]/u).includes("..")) return null;
      directory = value;
    } else if (!["--no-pager", "--literal-pathspecs"].includes(option)) return null;
  }
  if (argv[index++] !== "apply") return null;
  // `--check`, `--stat`, `--numstat` and `--summary` only report what a patch would do and never
  // write; `--reverse` only flips the direction of that report. Each is admitted once, in any
  // order, directly after `apply` and before every other option, and at least one reporting flag
  // must be present (`--reverse` alone still applies the patch).
  const reporting = new Set(["--check", "--stat", "--numstat", "--summary"]);
  const flags = new Set();
  while (index < argv.length && (reporting.has(argv[index]) || argv[index] === "--reverse")) {
    if (flags.has(argv[index])) return null;
    flags.add(argv[index++]);
  }
  if (![...flags].some(flag => reporting.has(flag))) return null;
  const modes = ["nowarn", "warn", "fix", "error", "error-all"];
  if (argv[index] === "--whitespace") {
    index += 1;
    if (!modes.includes(argv[index++])) return null;
  } else if (argv[index]?.startsWith("--whitespace=")) {
    if (!modes.includes(argv[index++].slice("--whitespace=".length))) return null;
  }
  if (argv[index] === "--") index += 1;
  const patches = argv.slice(index);
  if (patches.length === 0 || patches.some(path => !path || path.startsWith("-")
    || !/\.(?:diff|patch)$/iu.test(path) || path.split(/[\\/]/u).includes(".."))) return null;
  return Object.freeze({directory,patches:Object.freeze(patches)});
}

// The direct, closed stash readers (`stash list`, `stash show [N]`); every other stash form is a writer.
function isClosedStashReader(stashArgs) {
  return (stashArgs.length === 1 && stashArgs[0] === "list")
    || (stashArgs[0] === "show" && (stashArgs.length === 1
      || (stashArgs.length === 2 && /^[0-9]+$/u.test(stashArgs[1]))));
}

// Unparsed-command fallback only: a command outside the closed grammar (an `&&`/`||`/`;`/`|` chain)
// has no authoritative argv, so split the raw text at the chain operators and give every segment that
// starts with `git` the same git-working-tree-write verdict the parsed lane gives a lone invocation.
// Quoting is ignored on purpose (a quoted operator only over-splits, which can add a candidate, never
// drop one); the raw-token candidates the caller appends stay in addition to these.
function gitChainWriteTargets(command) {
  const targets = [];
  for (const piece of command.split(/&&|\|\||[;|&\n]/u)) {
    const words = piece.replace(/^[\s(){}!]+/u, "").split(/\s+/u).filter(Boolean)
      .map((word) => stripShellQuoteDelimiters(word) || word);
    if (words.length === 0 || normalizedExecutable(words[0]) !== "git") continue;
    const argv = words.slice(1);
    const verbIndex = gitVerbIndex(argv);
    const verb = argv[verbIndex] ?? null;
    if (!GIT_WRITE_VERBS.has(verb ?? "") || verb === "apply"
      || isGitIndexOnlyInvocation(verb, argv.slice(verbIndex + 1))) continue;
    if (verb === "stash" && verbIndex === 0 && isClosedStashReader(argv.slice(1))) continue;
    for (const operand of gitWriteTargetOperands(verb, argv.slice(verbIndex + 1))) {
      targets.push({ candidate: operand, lane: "git-working-tree-write", classification: "conservative-possible-write" });
    }
  }
  return targets;
}

// C68 D2 (R7): in the payload of a code-language interpreter (not a shell: `sh -c "rm Makefile"` names its files bare) a word OUTSIDE every quoted literal is code,
// never a path: `const`, `fs`, `console.log`, `1`. Inside a literal, or after an unterminated quote, every word stays a candidate (fail closed).
const CODE_LANGUAGE_EXECUTABLES = new Set(["node", "deno", "bun", "python", "python3", "py", "perl", "ruby", "php"]);
const CODE_WORD = /^(?:[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*\.?|\d+(?:\.\d+)?)$/u;
function opaquePayloadTokens(text, executable) {
  const tokens = [];
  const dropCode = CODE_LANGUAGE_EXECUTABLES.has(executable);
  let quote = null;
  let cursor = 0;
  let escaped = false;
  for (const match of text.matchAll(PATH_TOKEN)) {
    for (; cursor < match.index; cursor += 1) {
      if (escaped) { escaped = false; continue; }
      const char = text[cursor];
      if (char === "\\" && quote !== null) { cursor += 1; continue; }
      if (quote === null && (char === "'" || char === '"' || char === "`")) quote = char;
      else if (quote === char) quote = null;
    }
    if (!(dropCode && quote === null && CODE_WORD.test(match[0]))) tokens.push(match[0]);
    cursor = match.index + match[0].length;
    escaped = quote !== null && match[0].endsWith("\\");
  }
  return tokens;
}

export function extractShellWriteTargets({ command, root, toolName = "Bash", platform = process.platform } = {}) {
  if (typeof command !== "string" || command.trim() === "") return [];

  if (toolName === "PowerShell") return powershellWriteTargets(command);

  const targets = [];
  const parsed = parseGuardCommand(command, root, { platform });
  if (parsed.parseStatus === "accepted") {
    for (const redirect of parsed.redirects) {
      if (redirect.direction !== ">") continue;
      // The shell strips quoting before it opens the target: test the name it would open.
      const unquoted = stripShellQuoteDelimiters(redirect.target) || redirect.target;
      targets.push({ candidate: unquoted, lane: "redirect" });
      // ... and removes backslash escapes, so the unescaped name is a second candidate; the
      // escaped text above stays a candidate too (a backslash is a path separator on Windows).
      const unescaped = stripShellBackslashEscapes(unquoted);
      if (unescaped !== unquoted && unescaped !== "") targets.push({ candidate: unescaped, lane: "redirect" });
    }
    for (const segment of parsed.segments) {
      const executable = normalizedExecutable(segment.executable);
      const argv = [...segment.argv];

      const codeFlags = OPAQUE_CODE_FLAGS.get(executable);
      if (codeFlags !== undefined && argv.some((arg) => codeFlags.includes(arg.toLowerCase()))) {
        const payload = argv.join(" ");
        const { regions } = opaqueLanguagePayloadRegions(payload);
        for (const region of regions) {
          for (const token of opaquePayloadTokens(region.text, executable)) {
            targets.push(region.classification === undefined
              ? { candidate: token, lane: "opaque-interpreter-code" }
              : { candidate: token, lane: "opaque-interpreter-code", classification: region.classification });
          }
        }
        continue;
      }

      const sed = executable === "sed" ? sedWriteTargets(argv) : null;
      const inPlace = IN_PLACE_EXECUTABLES.has(executable) && (sed?.inPlace || argv.some((arg) => IN_PLACE_FLAGS.has(arg) || /^-[a-z]*i(?:[a-z]*|[^a-z].*)$/u.test(arg)));
      const isGit = executable === "git";
      const verbIndex = isGit ? gitVerbIndex(argv) : 0;
      const verb = isGit ? (argv[verbIndex] ?? null) : null;
      const gitWrite = isGit && GIT_WRITE_VERBS.has(verb ?? "") && !isGitIndexOnlyInvocation(verb, argv.slice(verbIndex + 1));
      if (!WRITE_EXECUTABLES.has(executable) && !PARSED_ONLY_WRITE_EXECUTABLES.has(executable) && !inPlace && !gitWrite) continue;
      // Match only the direct, closed stash readers; every other stash form stays a writer.
      if (gitWrite && verb === "stash" && verbIndex === 0) {
        if (isClosedStashReader(argv.slice(verbIndex + 1))) continue;
      }
      if (gitWrite && verb === "apply") {
        if (readOnlyGitApplyCheckArguments(argv) !== null) continue;
        // The patch file is an input, not the destination. A PreToolUse inspection of its
        // contents would race the subsequent command, so no path-only classification can
        // authorize this opaque mutation. Use the per-target Edit/Write/apply_patch tools.
        throw new Error("mutating git apply has unbound patch targets");
      }

      // Subcommand-aware for git (never the subcommand itself, never a global option's value --
      // both excluded by starting AFTER verbIndex; per-verb pathspec rules beyond that live in
      // gitWriteTargetOperands()); the prior whole-argv `operands()` walk stays exactly as
      // before for every non-git writer.
      const postVerbArgv = gitWrite ? argv.slice(verbIndex + 1) : [];
      const targetOperands = gitWrite ? gitWriteTargetOperands(verb, postVerbArgv) : (sed ? sed.targets : writeTargetOperands(executable, argv));
      for (const operand of targetOperands) {
        targets.push(executable === "mkdir"
          ? { candidate: operand, lane: "write-command", directoryCreate: true }
          : { candidate: operand, lane: gitWrite ? "git-working-tree-write" : "write-command" });
      }
      // A shell payload carried by a git option (`rebase --exec <cmd>`) is a different token
      // class from the subcommand's own operands, in the same argv: the operands are revisions
      // and stay non-candidates, while the payload is opaque interpreter code whose path-shaped
      // runs are candidates -- the same lane the `node -e`/`python3 -c` branch above uses, reused
      // rather than duplicated (round-K finding F2).
      //
      // NVA-B-OPAQUELANE-1: the payload IS a shell command in its own right (git runs it via the
      // shell after each commit), so it gets the SAME write-target extraction this function
      // itself performs -- recursion, not a second blind-scan mechanism. This is what tells
      // `node --test <suite>` (running the suite: no candidate, `node` carries no eval flag)
      // from `sed -i <suite>`/`rm <suite>` (a genuine write: still a candidate). An unparseable
      // nested payload (one this recursive call cannot classify either) still falls through to
      // ITS OWN unparsed-command fallback below, so the fail-closed default is inherited, not
      // dropped. Every resulting candidate is relabelled onto this lane regardless of what the
      // nested call itself found, because from this payload's own perspective it is still one
      // opaque interpreter payload, whatever write shape recursion found inside it.
      for (const payload of gitShellPayloads(verb, postVerbArgv)) {
        for (const nested of extractShellWriteTargets({ command: payload, root, toolName: "Bash", platform })) {
          targets.push(nested.classification === undefined
            ? { candidate: nested.candidate, lane: "opaque-interpreter-code" }
            : { candidate: nested.candidate, lane: "opaque-interpreter-code", classification: nested.classification });
        }
      }
    }
    return targets;
  }

  // Unparseable: no authoritative argv exists, so fall back to path tokens in the raw text,
  // gated on the text also naming a write-capable executable or a `>` redirect. Deliberately
  // narrower than the gate-strength lane's unconditional name match, for the reason in this
  // module's header — a protected suite is meant to be run.
  command = withoutInertCatHeredocBodies(command);
  const lowered = command.replace(/\\/gu, "/").toLowerCase();
  if (/\bgit(?:\.exe)?\b/u.test(lowered) && /\bapply\b/u.test(lowered)) {
    throw new Error("mutating git apply has unbound patch targets");
  }
  const inPlaceNamed = [...IN_PLACE_EXECUTABLES].some((name) =>
    containsWholeToken(lowered, name) && (/(?:^|\s)-(?:[a-z]*i[^\s]*|-[a-z]*in-place)(?:[\s=]|$)/u.test(lowered))
  );
  const opaqueCodeNamed = [...OPAQUE_CODE_FLAGS.entries()].some(([name, flags]) =>
    containsWholeToken(lowered, name) && flags.some((flag) => (new RegExp(`(?:^|\\s)${flag}(?:[\\s=]|$)`, "u")).test(lowered))
  );
  const writerNamed = />/u.test(command)
    || [...WRITE_EXECUTABLES].some((name) => containsWholeToken(lowered, name))
    || inPlaceNamed
    || opaqueCodeNamed;
  // A chain whose only writer is a git verb returns just its verb-derived targets, not every raw path token.
  if (!writerNamed) return gitChainWriteTargets(command);
  targets.push(...gitChainWriteTargets(command));
  const rawTokens = command.match(PATH_TOKEN) ?? [];
  for (const token of rawTokens) {
    targets.push({ candidate: token, lane: "unparsed-command", classification: "conservative-possible-write" });
  }
  // PATH_TOKEN splits at a quote character, so a partly quoted word such as plugins/"pipeline-core"/x
  // never appears whole above. Append the tokens of the quote-stripped text that the raw scan did
  // not already produce: unquoted commands add nothing, and the raw candidates stay a prefix.
  const seenTokens = new Set(rawTokens);
  for (const token of stripShellQuoteDelimiters(command).match(PATH_TOKEN) ?? []) {
    if (seenTokens.has(token)) continue;
    seenTokens.add(token);
    targets.push({ candidate: token, lane: "unparsed-command", classification: "conservative-possible-write" });
  }
  // The same for backslash escapes: `gu\ard` is `guard` to the shell. Appended after the raw and
  // quote-stripped tokens, so the earlier candidates keep their order and an unescaped command adds nothing.
  for (const token of stripShellBackslashEscapes(stripShellQuoteDelimiters(command)).match(PATH_TOKEN) ?? []) {
    if (seenTokens.has(token)) continue;
    seenTokens.add(token);
    targets.push({ candidate: token, lane: "unparsed-command", classification: "conservative-possible-write" });
  }
  return targets;
}

/**
 * Classify one shell command against the protected-test-path rules.
 *
 * @returns {{rule: {id: string, reason: string}, candidate: string, lane: string, classification?: "conservative-possible-write"}|null}
 *   the FIRST rule this command was shown to write to, or null when nothing matched. A
 *   classification is additive evidence that the fallback did not resolve a positive write target.
 */
export function protectedTestPathShellHit({ command, rules, root, toolName = "Bash", platform = process.platform } = {}) {
  if (typeof command !== "string" || command.trim() === "") return null;
  if (!Array.isArray(rules) || rules.length === 0) return null;

  for (const target of extractShellWriteTargets({ command, root, toolName, platform })) {
    const rule = ruleForCandidate(rules, target.candidate, root);
    if (rule !== null) return hit(rule, target.candidate, target.lane, target.classification);
  }

  // C72 W4-G3 (item 9b): a PowerShell write cmdlet (Set-Content, Add-Content, Out-File, New-Item, Copy-Item, Move-Item, Remove-Item and their aliases) reaches this lane through any shell tool
  // (Antigravity and Codex map theirs to `Bash`) and the POSIX extraction above does not know a cmdlet. The ONE shared classifier names every path such a cmdlet writes (Copy-Item: its
  // destination only, like `cp`), and each is judged exactly like a bash write target. A cmdlet the classifier does not place, or a text the tokenizer refuses, keeps its earlier verdict.
  for (const cmdlet of classifyPowerShellCmdlets(command, root)) {
    if (cmdlet.kind !== "write") continue;
    for (const target of cmdlet.targets) {
      const rule = ruleForCandidate(rules, target, root);
      if (rule !== null) return hit(rule, target, "powershell-write-cmdlet");
    }
  }

  // Opaque-interpreter-code basename-needle fallback: intrinsically RULE-derived (it searches
  // a payload for a protected rule's own basename LITERAL, not a candidate the command text
  // alone determines — unlike everything extractShellWriteTargets() extracts above). It has
  // no analog for GUARD-DEVPLAN-SHELL, which has no rule set to derive a needle from, so it
  // stays here rather than in the shared, rule-independent extraction function. This is what
  // catches TPSHELL-1's `join(dir,'guard-push.test.mjs')` case — the embedded-path loop above
  // sees only the bare basename token, which the full protected-path regex never matches on
  // its own.
  //
  // NVA-B-OPAQUELANE-1: the haystack is built from `opaqueLanguagePayloadRegions()`'s narrowed
  // `regions` — the SAME regions extractShellWriteTargets() itself scans above — rather than the
  // raw payload text. Building it from the raw text would silently re-widen this fallback back to
  // "any mention anywhere", defeating the write/mention distinction the extraction loop just
  // enforced: a basename sitting only in a write call's CONTENT argument must stay excluded here
  // too, not merely from the candidate list.
  if (toolName !== "PowerShell") {
    const parsed = parseGuardCommand(command, root, { platform });
    if (parsed.parseStatus === "accepted") {
      for (const segment of parsed.segments) {
        const executable = normalizedExecutable(segment.executable);
        const codeFlags = OPAQUE_CODE_FLAGS.get(executable);
        if (codeFlags === undefined) continue;
        const argv = [...segment.argv];
        if (!argv.some((arg) => codeFlags.includes(arg.toLowerCase()))) continue;
        const { regions } = opaqueLanguagePayloadRegions(argv.join(" "));
        // Preserve the original rule priority even though regions now retain their individual
        // confidence. A later region matching an earlier rule must beat an earlier region
        // matching a later rule, exactly as the former joined-haystack scan did.
        for (const { rule, needle } of protectedTestPathBasenameNeedles(rules)) {
          for (const region of regions) {
            const haystack = region.text.replace(/\\/gu, "/").toLowerCase();
            if (containsWholeToken(haystack, needle)) {
              return hit(rule, needle, "opaque-interpreter-code", region.classification);
            }
          }
        }
      }
    }
  }

  return null;
}

/**
 * The index of a `git` invocation's subcommand token in argv, skipping recognised global
 * options -- `-c`/`-C`/`--git-dir`/`--work-tree`/`--namespace` each consume their own value as
 * a SEPARATE following argv entry (also skipped); any other single dash-prefixed token
 * (including a glued form like `-ccore.editor=true`, which carries no separate value entry) is
 * skipped on its own. Returns `argv.length` when every token is a global option and no
 * subcommand token exists.
 */
function gitVerbIndex(argv) {
  let index = 0;
  while (index < argv.length && argv[index].startsWith("-")) {
    index += GIT_GLOBAL_OPTIONS_WITH_VALUE.has(argv[index]) ? 2 : 1;
  }
  return index;
}

/** The subcommand of a `git` invocation, skipping the recognised global options. */
function gitVerb(argv) {
  return argv[gitVerbIndex(argv)] ?? null;
}
