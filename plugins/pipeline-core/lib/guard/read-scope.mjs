// SPDX-License-Identifier: SUL-1.0
// Guard module "read-scope" (layer 3), split out of guard-lifecycle-ready.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { lstatSync, readdirSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep, win32 } from "node:path";
import { isAllowedPassiveReadTarget, isCredentialReadTarget, PASSIVE_READ_CREDENTIAL_ROOTS } from "../passive-read-policy.mjs";
import { nativeReadCredentialTargetDenialText, READ_TARGET_CODE, READ_TARGET_EXACT_FILE_ADVICE } from "./grammar-denials.mjs";
import { readClaudeTaskOutputReadScope } from "../claude-task-output-read-scope.mjs";
import { isBoundedReadOnlyPipeline, parseGuardCommand } from "../guard-command-grammar-core.mjs";
import { BOUNDED_PIPELINE_ADDITIONAL_ROOTS, CLAUDE_BASH_SHELL_DIALECT_PLATFORM, MAX_CLAUDE_TASK_OUTPUT_READ_BYTES } from "./constants.mjs";
import { commandPath, isPathWithinRoot, pathInside, rawReadCandidatePath } from "./path-containment.mjs";
import { GLOB_CAUSE, isBoundedCatPipeline, isBoundedGitPipeline, isBoundedGrepPipeline, isBoundedReadOnlyAndChain, isChainSegmentAdmitted, isNullDeviceOutputRedirect, isReadOnlyDiagnosticCommand, isReadOnlySimpleWords, isSafeExactPassiveFile, passiveCandidate, qp4ReadTargetOperands, splitTopLevelAndChain } from "./shell-grammar.mjs";
import { verdict } from "./verdict.mjs";
import { claudeSessionMemoryDirectory } from "./write-scope.mjs";

/**
 * NVA-B-READCONTAIN-2 (backlog: 2026-09-01-read-containment-was-removed-a-day-after-it-was-
 * added-with-no-recorded-decision.md). The READ-side twin of `claudeSessionMemoryDirectory()`
 * just above: this session's own transcript file, exactly as the CLI's PreToolUse hook payload
 * supplies it in `input.transcript_path`, never reconstructed, guessed, or pattern-matched from
 * a sampled naming scheme. Admitted downstream as an EXACT single-file match only -- never a
 * directory-prefix admission (the per-project session directory is a root of its own, see sessionReadScopeRoots) -- so a genuine agent need (reading its own session transcript) is
 * met without reopening the boundary NVA-B-READCONTAIN-1 restored. That exact-match invariant
 * is enforced structurally at the sole downstream consumer, isApprovedSingleCommandReadArg()'s
 * extraRoots loop (NVA-B-GLRMINORS-1, Gap A) -- not merely by the ancestor-walk's own logic,
 * which alone would incidentally admit any `<this file>/<nonexistent-child>` candidate string
 * (saved only by the real OS's ENOTDIR at actual read time before that fix).
 *
 * Fails closed exactly like claudeSessionMemoryDirectory(): an absent, empty, relative, or
 * null-byte-carrying transcript_path, or one that does not realpath to an existing plain FILE,
 * returns null rather than guessing. realpathSync() resolves every symlinked ancestor (and the
 * transcript_path itself, if it is a symlink) in one step, so a symlinked session directory
 * cannot misdirect the boundary this function hands back.
 */
function claudeSessionTranscriptFilePath(input, dependencies = {}) {
  const transcriptPath = input?.transcript_path;
  if (typeof transcriptPath !== "string" || transcriptPath.trim() === ""
    || transcriptPath.includes("\0") || !isAbsolute(transcriptPath)) return null;
  const realpath = dependencies.realpathSyncFn ?? realpathSync;
  const statFn = dependencies.statSyncFn ?? statSync;
  try {
    const real = realpath(transcriptPath);
    return statFn(real).isFile() ? real : null;
  } catch {
    return null;
  }
}

/**
 * Session content can contain user data or credentials, so the guard never admits a host-wide
 * session collection. The host supplies only the current Claude transcript path; its exact file,
 * the exact derived `memory/` directory and (C73 S2, per-project Claude layout only) the one
 * directory that holds the file are the sole session-derived read roots. Another project's sessions
 * and every other runner's layout are not roots: a restart needing those must use a dedicated,
 * project-filtering reader rather than turn a shared runner storage directory into a generic
 * shell-readable boundary.
 *
 * Each entry is admitted or omitted independently. Deliberately NOT a module-level constant
 * (unlike BOUNDED_PIPELINE_ADDITIONAL_ROOTS): both roots vary per invocation with `input`.
 *
 * Deliberately excludes the `/tmp` task-output directory a dispatched subagent's own output
 * lands in: that location is not carried in any PreToolUse hook field, and admitting it would
 * mean pattern-matching Claude Code's own tmp-layout naming scheme (uid, encoded-cwd, session
 * id, `tasks/`) -- the exact "guessed rather than resolved" shape this function, and MEMPATH-1
 * before it, both refuse to do. That need stays out of scope for this function.
 */
export function sessionReadScopeRoots(input, dependencies = {}) {
  const roots = [];
  const transcriptFile = claudeSessionTranscriptFilePath(input, dependencies);
  if (transcriptFile !== null) {
    roots.push(transcriptFile);
    // C73 S2 (P-A, Claude report): the directory that holds the host-supplied transcript file is the runner's own session directory for THIS project (its earlier sessions and the
    // sub-agent files of this one). A recursive read there was refused as a host-wide session collection (passive-read-policy SESSION_COLLECTION_HOME_PATHS), which stopped a fresh reader
    // from using the transcript-forensics route. It is derived from the host field exactly like the file above, never guessed; the credential screens of the policy still apply to it
    // as a boundary, and another project's directory, or any read without a host transcript_path, is untouched. The guard has no role signal, so it is admitted for the session, not per role.
    // Only the per-project layout of the Claude runner counts (<home>/.claude/projects/<project>/<session>.jsonl): any other layout (Codex keeps one directory per DAY for all projects) is a
    // collection of other sessions' content and is not made a root here.
    const sessionDirectory = dirname(transcriptFile);
    const projectsDirectory = dirname(sessionDirectory);
    if (!/[\0$`*?\[\]{}]/u.test(sessionDirectory) && basename(projectsDirectory) === "projects" && basename(dirname(projectsDirectory)) === ".claude") roots.push(sessionDirectory);
  }
  const memoryDir = claudeSessionMemoryDirectory(input, dependencies);
  if (memoryDir !== null) roots.push(memoryDir);
  const explicitCwd = input?.tool_input?.cwd ?? input?.tool_input?.Cwd;
  if (typeof explicitCwd === "string" && explicitCwd.trim() !== "") {
    try {
      const realpath = dependencies.realpathSyncFn ?? realpathSync;
      roots.push(realpath(resolve(explicitCwd)));
    } catch {
      roots.push(resolve(explicitCwd));
    }
  }
  return roots;
}

// Current-session background-task output is an exact-file read capability. The
// native PostToolUse recorder supplies the session/task/tool binding; this guard
// independently checks that the returned path is the physical, single-link,
// bounded task file in its authorized directory before using it as a read target.
function claudeTaskOutputReadScope(path, input, root, dependencies = {}) {
  const sessionId = input?.session_id;
  const transcriptPath = input?.transcript_path;
  if (typeof sessionId !== "string" || sessionId === ""
    || typeof transcriptPath !== "string" || transcriptPath === ""
    || typeof path !== "string" || path === "" || !isAbsolute(path) || path.includes("\0")) return null;
  const reader = dependencies.readClaudeTaskOutputReadScopeFn ?? readClaudeTaskOutputReadScope;
  let scope;
  try {
    scope = reader({ projectDir: root, sessionId, transcriptPath, requestedPath: path });
  } catch { return null; }
  if (scope?.status !== "available" || scope.sessionId !== sessionId
    || typeof scope.taskId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/u.test(scope.taskId)
    || typeof scope.toolUseId !== "string" || scope.toolUseId === ""
    || typeof scope.path !== "string" || typeof scope.authorizedTaskDirectory !== "string") return null;
  try {
    const candidate = resolve(path);
    const directory = scope.authorizedTaskDirectory;
    if (candidate !== path || candidate !== scope.path || !isAbsolute(directory)
      || resolve(directory) !== directory || dirname(candidate) !== directory
      || basename(candidate) !== `${scope.taskId}.output`
      || realpathSync(directory) !== directory || !lstatSync(directory).isDirectory()) return null;
    const leaf = lstatSync(candidate);
    const physical = realpathSync(candidate);
    if (!leaf.isFile() || leaf.isSymbolicLink() || leaf.nlink !== 1
      || leaf.size < 0 || leaf.size > MAX_CLAUDE_TASK_OUTPUT_READ_BYTES
      || physical !== candidate) return null;
    return { path: candidate, taskId: scope.taskId, sessionId, toolUseId: scope.toolUseId };
  } catch { return null; }
}

export function exactClaudeTaskOutputBashRead(command, root, input, dependencies = {}) {
  const parsed = parseGuardCommand(command, root, { platform: CLAUDE_BASH_SHELL_DIALECT_PLATFORM });
  if (parsed.parseStatus !== "accepted" || parsed.segments.length !== 1
    || parsed.operators.length !== 0 || parsed.redirects.length !== 0) return false;
  const { executable, argv } = parsed.segments[0];
  const name = basename(executable).toLowerCase();
  let requestedPath = null;
  if (["cat", "head", "tail"].includes(name)) {
    const args = argv[0] === "--" ? argv.slice(1) : argv;
    if (args.length !== 1) return false;
    requestedPath = args[0];
  } else if (["grep", "rg"].includes(name)) {
    if (argv.length !== 2) return false;
    requestedPath = argv[1];
  } else return false;
  const scope = claudeTaskOutputReadScope(requestedPath, input, root, dependencies);
  return scope !== null && isReadOnlyDiagnosticCommand(command, root, [scope.path]);
}

export function exactClaudeTaskOutputPowerShellRead(command, root, input, dependencies = {}) {
  const parsed = parseGuardCommand(command, root, { platform: "win32" });
  if (parsed.parseStatus !== "accepted" || parsed.segments.length !== 1
    || parsed.operators.length !== 0 || parsed.redirects.length !== 0) return false;
  const { executable, argv } = parsed.segments[0];
  if (basename(executable).toLowerCase() !== "get-content") return false;
  const args = argv[0]?.toLowerCase() === "-path" ? argv.slice(1) : argv;
  if (args.length !== 1) return false;
  return claudeTaskOutputReadScope(args[0], input, root, dependencies) !== null;
}

/**
 * The one redirect shape that writes nothing anywhere: stderr sent to the platform null
 * device. Shared by BOTH redirect classifiers -- the accepted-parse branch of
 * isForbiddenCrossRepositoryMutation() and the unparsed-command fallback
 * hasExternalOutputRedirect() -- so the two cannot drift apart again.
 *
 * They had drifted. The accepted-parse branch already exempted `2>/dev/null`; the fallback
 * did not, so any command the closed grammar could not parse -- `cmd 2>/dev/null; cmd2`,
 * `cmd 2>/dev/null && cmd2` -- was refused as GUARD-CROSS-REPO-MUTATION on the strength of
 * its stderr suppressor. Suppressing stderr mutates nothing, least of all another
 * repository, and what was actually wrong with those commands (composition) has its own
 * truthful code. A guard that misnames what it caught teaches operators to distrust the
 * codes it gets right. Measured 2026-08-08.
 *
 * This exempts a REASON, never a command: such commands are still refused, by the closed
 * grammar (GUARD-PARSE-UNSUPPORTED / GUARD-REDIRECT-UNAPPROVED) one screen below. Narrow by
 * construction -- file descriptor 2 only, the null device only, per redirect. `2>audit.log`,
 * `>/dev/null`, `&>/dev/null` and every stdout redirect stay outside it, and a second
 * redirect in the same command is judged on its own (`cmd 2>/dev/null > /etc/passwd` stays a
 * cross-repository mutation).
 */
export function isNullDeviceStderrRedirect(fd, target) {
  return fd === 2 && (target === "/dev/null" || target.toLowerCase() === "nul");
}

/**
 * NVA-BL-75 (backlog: guard-reclassification-changed-what-a-signature-can-lift). WHY the
 * exemption above is correct -- not merely harmless. 88d316d proved that it admits nothing;
 * the reasoning for the classification itself lived only in the backlog item that reviewed
 * it, which is exactly the kind of thing that has to be readable next to the code.
 *
 * The claim, on its own terms: `2>/dev/null` writes nothing, anywhere -- least of all into
 * another repository. It therefore never was a cross-repository mutation, and was never a
 * member of the class this function selects. Skipping it removes a FALSE POSITIVE; it does
 * not carve an exception out of a true one. What such commands are actually refused for --
 * composition the closed grammar does not accept -- is untouched and keeps its own code.
 *
 * Why that distinction is worth stating: the class this function selects is not only a
 * denial code, it is an OVERRIDE class. At 88d316d, GUARD-CROSS-REPO-MUTATION was a bare
 * refusal (ADR-0059 Decision 5) while the three grammar codes routed through the human
 * override planner (Decisions 3/4), so reclassifying looked like moving a command from
 * "never liftable" into "liftable by a signed human override" while its verdict stayed put.
 * Correctness of the classification is what settles that: a command that is not a
 * cross-repository mutation must not be held in the non-liftable class BY a cross-repository
 * label it does not deserve. A guard may refuse a command for what it is; it may not keep a
 * human from authorizing it on the strength of a fact that is untrue.
 *
 * Two things keep that from being a mere assertion:
 *   - ADR-0059 Decision 6 has since made the cross-repository class routable too, through its
 *     own narrower `cross-repository-target` class whose plan carries a scopeAttestation. So
 *     today BOTH classes route, on different terms -- which is why the difference is measured
 *     rather than argued: guard-lifecycle-ready.test.mjs's NVA-BL-75 corpus pins the pair
 *     (denial code, override class) per command, so the next reclassification that moves a
 *     command between override classes fails a test instead of needing a reviewer.
 *   - For the exact shapes 88d316d moved (`cmd 2>/dev/null; cmd2` and siblings) the measured
 *     reachability delta is zero, under either code: HGO's own eligibility()
 *     (lib/human-guard-override.mjs) refuses an unparseable command containing `>` before it
 *     can be classified, so no capability is armable for one and the guard says so
 *     ("No human override route ... status=external-operator-required"). That refusal
 *     predates the reclassification (af5826e7, 2026-07-29), so no signature gained reach.
 */
export function hasExternalOutputRedirect(command, root) {
  let quote = null;
  // C66 T13: a here-doc body is data, not shell. The opener line is still scanned (a redirect after `<<EOF` counts); from the next
  // line on, the body up to its terminator line is skipped. An unterminated body is not skipped (fail closed: it is scanned as before).
  const pending = [];
  for (let index = 0; index < command.length; index += 1) {
    const char = command[index];
    if (quote !== null) {
      if (char === quote) quote = null;
      else if (quote === "\"" && char === "\\") index += 1;
      continue;
    }
    if (char === "<" && command[index + 1] === "<" && command[index + 2] !== "<") {
      const opener = /^<<(-?)[ \t]*(?:'([A-Za-z_][A-Za-z0-9_]*)'|"([A-Za-z_][A-Za-z0-9_]*)"|([A-Za-z_][A-Za-z0-9_]*))/u.exec(command.slice(index));
      if (opener !== null) {
        pending.push({ delimiter: opener[2] ?? opener[3] ?? opener[4], stripTabs: opener[1] === "-" });
        index += opener[0].length - 1;
        continue;
      }
    }
    if (char === "\n" && pending.length > 0) {
      let cursor = index + 1;
      for (const { delimiter, stripTabs } of pending.splice(0)) {
        let found = -1;
        for (let lineStart = cursor; lineStart <= command.length;) {
          let lineEnd = command.indexOf("\n", lineStart);
          if (lineEnd === -1) lineEnd = command.length;
          const line = command.slice(lineStart, lineEnd).replace(/\r$/u, "");
          if ((stripTabs ? line.replace(/^\t+/u, "") : line) === delimiter) { found = lineEnd; break; }
          if (lineEnd >= command.length) break;
          lineStart = lineEnd + 1;
        }
        if (found === -1) break;
        cursor = found + 1;
      }
      index = cursor - 1;
      continue;
    }
    if (char === "'" || char === "\"") {
      quote = char;
      continue;
    }
    if (char !== ">") continue;
    if (command[index + 1] === ">" || command[index + 1] === "&") continue;
    // Same descriptor rule the tokenizer uses (hooks/guard-command-grammar.mjs, the
    // `char === "2" && command[index + 1] === ">"` branch): a `2` immediately before the
    // `>` names file descriptor 2. `&>` and a bare `>` are deliberately not descriptor 2.
    const fd = command[index - 1] === "2" ? 2 : null;
    let cursor = index + 1;
    while (cursor < command.length && /\s/u.test(command[cursor])) cursor += 1;
    let target = "";
    while (cursor < command.length && !/\s/u.test(command[cursor])
      && !"|;&<>()".includes(command[cursor])) {
      target += command[cursor];
      cursor += 1;
    }
    if (isNullDeviceStderrRedirect(fd, target)) continue;
    const resolved = commandPath(target, root);
    if (resolved !== null && !pathInside(root, resolved)) return true;
  }
  return false;
}

/**
 * NVA-BL-76 (restored by NVA-B-READCONTAIN-1): is this command the bounded read-only
 * diagnostic pipeline that isReadOnlyDiagnosticCommand() admits in every respect EXCEPT that
 * a read target resolves outside the project root (and outside
 * BOUNDED_PIPELINE_ADDITIONAL_ROOTS)?
 *
 * Answered by evaluating the SAME predicate twice -- never by a second, competing parse of
 * the command, and never by re-deriving which argv token is a path (the rule against a rival
 * parser that rejectedGrammarElement() states one screen up applies here verbatim). The
 * second call passes every argv token, lifted via rawReadCandidatePath() (round 2, F4 --
 * NOT `resolve(root, token)`; see isRealpathedWithinBoundary's own doc comment for why a
 * lexically-collapsed self-lift silently defeats the shortcut it exists to feed), as its own
 * approved read root; `approvedReadPath` builds a candidate the identical un-collapsed way,
 * so `isRealpathedWithinBoundary`'s `resolved === boundary` shortcut fires (byte-identical
 * strings) for precisely the path candidates, and the call returns true iff every OTHER
 * bound already holds: two segments, one `|`, rg as the producer, validateRg's flag
 * allowlist on both sides, head's canonical 1..500 count, and the single admitted
 * `2>/dev/null` suppressor. `rg … | tee out.txt`, `… | head -n 9999` and
 * `… | head -n 5 > out.txt` therefore stay false and keep their existing codes.
 *
 * This never admits anything. Its only consumer picks WHICH refusal is printed, so the
 * relaxed second evaluation cannot widen what the guard allows: the first call, with the
 * real roots, is still the one that decides admission (isReadOnlyDiagnosticCommand).
 */
export function isOutsideRootBoundedDiagnosticRead(parsed, root) {
  if (!parsed || parsed.parseStatus !== "accepted") return false;
  const windows = parsed.dialect === "windows-readonly-pipeline";
  const candidate = parsed.redirects.length >= 1 && parsed.redirects.length <= 2
    && parsed.redirects.every((redirect) => isNullDeviceOutputRedirect(redirect, windows))
    ? { ...parsed, redirects: [] }
    : parsed;
  const isBoundedRead = (roots) => isBoundedReadOnlyPipeline(candidate, root, roots)
    || isBoundedGrepPipeline(candidate, root, roots)
    || isBoundedCatPipeline(candidate, root, roots)
    || isBoundedGitPipeline(candidate, root, roots);
  if (isBoundedRead(BOUNDED_PIPELINE_ADDITIONAL_ROOTS)) return false;
  const scopeLifted = candidate.segments.flatMap((segment) => segment.argv
    .filter((token) => typeof token === "string" && token !== "" && !token.includes("\0"))
    .map((token) => {
      try { return rawReadCandidatePath(token, root); } catch { return null; }
    })
    .filter((value) => value !== null));
  return isBoundedRead([...BOUNDED_PIPELINE_ADDITIONAL_ROOTS, ...scopeLifted]);
}

/**
 * pipeline.read-scope-single-command-root-check: the single, un-piped sibling of
 * isOutsideRootBoundedDiagnosticRead() just above -- is this command the single-command
 * read-only shape isReadOnlyDiagnosticCommand() admits in every respect EXCEPT that a read
 * target resolves outside the project root (and outside BOUNDED_PIPELINE_ADDITIONAL_ROOTS)?
 * Before this check existed, isReadOnlySimpleWords() imposed no containment restriction at
 * all on the single-command shape while the piped shape was already root-checked -- so
 * protection against reading outside the project root depended on the shell shape of the
 * command (piped vs. not), not on the actual filesystem target being read (backlog:
 * 2026-08-29-read-scope-guard-admits-single-command-but-blocks-the-piped-form.md).
 *
 * Answered by the identical two-call pattern as the piped sibling: the first call, with the
 * real roots, decides whether this shape is a read-only single command AT ALL (an in-root
 * read short-circuits earlier via isReadOnlyDiagnosticCommand() and never reaches this
 * function; a command not shaped like a read-only single command -- e.g. `grep
 * --files-with-matches`, or any write/mutating command -- returns false on the first call
 * regardless of extraRoots, since none of those branches ever consult extraRoots). The
 * second call, with the read's own literal path arguments lifted via rawReadCandidatePath()
 * (round 2, F4 -- NOT `resolve(root, token)`, for the identical reason
 * isOutsideRootBoundedDiagnosticRead() above no longer uses it: a lexically-collapsed
 * self-lift stops matching isApprovedSingleCommandReadArg's own raw candidate byte-for-byte,
 * so isRealpathedWithinBoundary's `resolved === boundary` shortcut silently stops firing and
 * this function falls back to false -- letting a composed `<symlink>/../<outside>/<file>`
 * argument, in `ready` lifecycle state, fall through this whole branch to unconditional
 * admission at evaluateAfterGrammarAdmission() instead of the READ_SCOPE_DENIAL_CODE refusal
 * below; measured live this round before the fix), additionally approved as extra roots,
 * answers "was the containment check the ONLY thing blocking this command" -- exactly the
 * question isOutsideRootBoundedDiagnosticRead() answers for the piped shape. This never
 * admits anything by ITSELF widening containment; its only consumer
 * (evaluateLifecycleReadyGuard()) uses a `true` result to select the READ_SCOPE_DENIAL_CODE
 * refusal over whatever else that branch would otherwise refuse under -- but for the
 * un-piped, `ready`-lifecycle single-command shape this file admits by default, a `false`
 * result here is exactly what a wrongly-widened self-lift turns into an actual admission, not
 * merely a different denial code (the asymmetry with the piped sibling above, where every
 * path through that branch still ends in a refusal one way or another).
 *
 * NVA-B-DENIALCODE-1 (backlog: 2026-09-06-suppressed-and-chained-outside-root-reads-land-on-
 * the-wrong-denial-code.md): a bare `redirects.length !== 0` exclusion used to reject this
 * shape before it ever reached the read-scope check at all, so a single, un-piped outside-root
 * read carrying the one admitted trailing `2>/dev/null`/`2>nul` stderr suppressor -- itself
 * independently admitted for an IN-root read by
 * isReadOnlyDiagnosticCommandWithTrailingStderrRedirect() -- fell through to the caller's
 * earlier, less-specific "this command has a redirect" branch and printed
 * GUARD-REDIRECT-UNAPPROVED instead of the true reason. Now tolerates EXACTLY that one
 * redirect shape (the identical `fd === 2, direction === ">", target is the platform's null
 * device` test simpleWordsAllowingTrailingStderrDevNullRedirect() already applies for
 * admission, inlined here rather than re-parsing the command from a string -- this function is
 * only ever handed the already-`accepted` `parsed` object, never the raw text) before falling
 * through to the identical two-call scope-lift pattern below; any OTHER redirect shape (more
 * than one redirect, or a single redirect that is not this exact suppressor) still returns
 * false immediately, exactly as before.
 */
export function isOutsideRootSingleCommandRead(parsed, root) {
  if (!parsed || parsed.parseStatus !== "accepted" || parsed.segments.length !== 1
    || parsed.operators.length !== 0 || parsed.redirects.length > 2) return false;
  if (parsed.redirects.length >= 1) {
    const windows = parsed.dialect === "windows-direct";
    const isAdmittedRedirect = parsed.redirects.every((redirect) => isNullDeviceOutputRedirect(redirect, windows));
    if (!isAdmittedRedirect) return false;
  }
  const words = [parsed.segments[0].executable, ...parsed.segments[0].argv];
  if (isReadOnlySimpleWords(words, root)) return false;
  const scopeLifted = words.slice(1)
    .filter((token) => typeof token === "string" && token !== "" && !token.includes("\0"))
    .map((token) => {
      try { return rawReadCandidatePath(token, root); } catch { return null; }
    })
    .filter((value) => value !== null);
  return isReadOnlySimpleWords(words, root, [...BOUNDED_PIPELINE_ADDITIONAL_ROOTS, ...scopeLifted]);
}

/**
 * The `&&`-chain sibling of isOutsideRootSingleCommandRead() and
 * isOutsideRootBoundedDiagnosticRead() above (NVA-B-DENIALCODE-1, same backlog item as the
 * doc comment on isOutsideRootSingleCommandRead()). Is this command an `&&`-chain that
 * isBoundedReadOnlyAndChain() would admit in every respect EXCEPT that a read target in one of
 * its segments resolves outside the project root (and outside
 * BOUNDED_PIPELINE_ADDITIONAL_ROOTS)?
 *
 * Unlike both siblings above, this one cannot be handed a `parsed` object from
 * parseGuardCommand(): the shared tokenizer denies a top-level `&&` outright
 * (guard-command-grammar.mjs's CONTROL set), so an `&&`-chain never reaches parseStatus
 * "accepted" there -- the denied() object's segments/operators/redirects are always the empty,
 * frozen arrays, with nothing left to classify. This function therefore works on the raw
 * command STRING via splitTopLevelAndChain(), the identical boundary-finder
 * isBoundedReadOnlyAndChain() itself already uses -- never a second, competing definition of
 * where the chain's segments are.
 *
 * Answered by the identical two-call pattern as both siblings: the first call
 * (isBoundedReadOnlyAndChain, with no extra roots) decides whether this shape is a bounded
 * `&&`-chain AT ALL -- a chain already admitted this way returns false here and never needs
 * this reclassification. The second call, with every segment's own read-target argv token
 * lifted via rawReadCandidatePath() (round 2, F4 discipline -- see
 * isOutsideRootSingleCommandRead()'s own doc comment above for why NOT `resolve(root, token)`)
 * additionally approved as extra roots, answers "would every segment be admitted if the ONLY
 * thing standing in its way were containment". This never admits anything by itself: its only
 * consumer picks WHICH refusal is printed, never whether the command is admitted --
 * isBoundedReadOnlyAndChain(), called with the real roots, is still the one that decides that.
 */
export function isOutsideRootReadOnlyAndChain(command, root) {
  const parts = splitTopLevelAndChain(command);
  if (!parts) return false;
  if (isBoundedReadOnlyAndChain(command, root)) return false;
  const scopeLifted = parts.flatMap((part) => {
    const parsedPart = parseGuardCommand(part, root, { platform: CLAUDE_BASH_SHELL_DIALECT_PLATFORM });
    if (parsedPart.parseStatus !== "accepted" || parsedPart.segments.length !== 1) return [];
    return parsedPart.segments[0].argv
      .filter((token) => typeof token === "string" && token !== "" && !token.includes("\0"))
      .map((token) => {
        try { return rawReadCandidatePath(token, root); } catch { return null; }
      })
      .filter((value) => value !== null);
  });
  const extraRoots = [...BOUNDED_PIPELINE_ADDITIONAL_ROOTS, ...scopeLifted];
  return parts.every((part) => isChainSegmentAdmitted(part, root, extraRoots));
}

export function containedLiteralReadPath(value, root, dependencies = {}, extraRoots = []) {
  return typeof value === "string" && !/[\0$`*?\[\]{}]/u.test(value)
    && isAllowedPassiveReadTarget(value, {
      rootDir: root, recursive: true, additionalRecursiveRoots: extraRoots,
    });
}

// A wildcard Glob lists names, never contents, and the base directory is still contained separately (containedGlobBase, hidden-directory
// walk). PO decision 2026-11-01: a wildcard selector may end in ANY literal extension except a credential-shaped one. "Credential-shaped" is
// the shared credential basename regex of the passive read policy (p12, pfx, key, pem, kdbx, ppk, pgp, gpg, asc, cer, p7b, jks, keystore, ...)
// applied to a synthetic basename `x.<ext>`, plus the extensions below that the shared regex does not name by extension. `output` stays refused
// because the task-output scope pins it (guard-lifecycle-ready: the selector allowlist still refuses an *.output pattern).
const GLOB_EXTRA_DENIED_EXTENSIONS = new Set(["env", "token", "secret", "secrets", "crt", "der", "p8", "pk8", "output"]);
const GLOB_LITERAL_EXTENSION = "[A-Za-z0-9]{1,12}";
const GLOB_LISTING_EXTENSION_RE = new RegExp(`\\.(${GLOB_LITERAL_EXTENSION})$`, "u");
const GLOB_LISTING_BRACE_RE = new RegExp(`^([^{}]*)\\.\\{(${GLOB_LITERAL_EXTENSION}(?:,${GLOB_LITERAL_EXTENSION}){1,7})\\}$`, "u");

function globExtensionAdmitted(extension) {
  if (GLOB_EXTRA_DENIED_EXTENSIONS.has(extension.toLowerCase())) return false;
  const roots = PASSIVE_READ_CREDENTIAL_ROOTS;
  return !new RegExp(roots.secretBasenameRegex.source, roots.secretBasenameRegex.flags).test(`x.${extension}`);
}

function containedRelativeGlob(value) {
  // Wildcards are useful inside the project, but broad patterns and hidden selectors could enumerate private key files. A wildcard form
  // must end in one literal extension that is not credential-shaped; exact entries use the read policy.
  // One trailing brace group of such literal extensions (`*.{md,mjs}`) is the only brace form admitted; every alternative must pass the same
  // extension test, and the group is reduced to its first alternative before the checks below, so it can neither widen the extension set nor
  // reach a hidden or escaping part.
  let plain = value;
  if (typeof value === "string") {
    const braced = GLOB_LISTING_BRACE_RE.exec(value);
    if (braced !== null) {
      const alternatives = braced[2].split(",");
      if (!alternatives.every(globExtensionAdmitted)) return false;
      plain = `${braced[1]}.${alternatives[0]}`;
    }
  }
  if (typeof plain !== "string" || plain === "" || /[\0$`\[\]{}\\]/u.test(plain)
    || plain.startsWith("~") || isAbsolute(plain) || win32.isAbsolute(plain)
    || !plain.split("/").every((part) => part !== "" && !part.startsWith("."))) return false;
  if (!/[?*]/u.test(plain)) return plain === value;
  const extension = GLOB_LISTING_EXTENSION_RE.exec(plain);
  return extension !== null && globExtensionAdmitted(extension[1]);
}

function containedGlobBase(path, root, extraRoots = []) {
  const candidate = rawReadCandidatePath(path, root);
  if (candidate === null || !isAllowedPassiveReadTarget(path, {
    rootDir: root, recursive: true, directoryListing: true,
    additionalRecursiveRoots: extraRoots,
  })) return false;
  try { return statSync(candidate).isDirectory(); }
  catch { return false; }
}

function registeredPluginReadScopeRoots(dependencies = {}) {
  let supplied;
  try {
    supplied = dependencies.registeredPluginReadScopeRootsFn
      ? dependencies.registeredPluginReadScopeRootsFn()
      : BOUNDED_PIPELINE_ADDITIONAL_ROOTS;
  } catch { return []; }
  if (!Array.isArray(supplied) || supplied.length > 1) return [];
  const roots = [];
  for (const path of supplied) {
    try {
      if (typeof path !== "string" || !isAbsolute(path) || resolve(path) !== path
        || realpathSync(path) !== path || lstatSync(path).isSymbolicLink()
        || !statSync(path).isDirectory()) continue;
      roots.push(path);
    } catch {}
  }
  return roots;
}

function registeredPluginReadPathStatus(raw, projectRoot, pluginRoots) {
  let lexical;
  try { lexical = resolve(passiveCandidate(raw, projectRoot)); }
  catch { return false; }
  let matched = false;
  for (const pluginRoot of pluginRoots) {
    const lexicalInside = isPathWithinRoot(lexical, pluginRoot);
    let physical;
    try { physical = realpathSync(lexical); }
    catch { return lexicalInside ? false : matched ? true : null; }
    const physicalInside = isPathWithinRoot(physical, pluginRoot);
    if (!lexicalInside && !physicalInside) continue;
    matched = true;
    if (!lexicalInside || !physicalInside) return false;
    const excluded = new Set([".git", "auth", "credentials", "secrets", "logs", "sessions", "history"]);
    const relativeParts = [relative(pluginRoot, lexical), relative(pluginRoot, physical)];
    if (relativeParts.some(part => part.split(sep).some(segment => excluded.has(segment.toLowerCase())))) return false;
  }
  return matched ? true : null;
}

/** A Read target that lies lexically inside a registered plugin root, carries no dot-segment and does not exist: its relative path and the
 * nearest existing directory inside the plugin root (never outside it). Null for anything else, so every other refusal keeps its label. */
function missingRegisteredPluginTarget(raw, projectRoot, pluginRoots) {
  if (typeof raw !== "string" || raw === "" || raw.includes("\0")) return null;
  let lexical;
  try { lexical = resolve(passiveCandidate(raw, projectRoot)); } catch { return null; }
  for (const pluginRoot of pluginRoots) {
    if (!isPathWithinRoot(lexical, pluginRoot) || lexical === pluginRoot) continue;
    const rel = relative(pluginRoot, lexical);
    if (rel.split(sep).some((segment) => segment === "." || segment === "..")) return null;
    try { lstatSync(lexical); return null; } catch (error) { if (error?.code !== "ENOENT" && error?.code !== "ENOTDIR") return null; }
    let dir = dirname(lexical);
    while (dir !== pluginRoot && isPathWithinRoot(dir, pluginRoot)) {
      try { if (lstatSync(dir).isDirectory()) break; } catch {}
      dir = dirname(dir);
    }
    return { relative: rel.split(sep).join("/"), listDirectory: dir };
  }
  return null;
}

function isSafeRegisteredPluginDirectory(raw, root, extraRoots, pluginPathStatus) {
  if (pluginPathStatus !== true || !isAllowedPassiveReadTarget(raw, {
    rootDir: root, recursive: true, directoryListing: true, additionalRecursiveRoots: extraRoots,
  })) return false;
  try { return statSync(passiveCandidate(raw, root)).isDirectory(); }
  catch { return false; }
}

// C73 S2 (P-A): a native Grep over a directory that lies inside the runner's own session directory (the directory root sessionReadScopeRoots derived from the host transcript_path).
function isSafeOwnSessionDirectory(raw, root, sessionRoots) {
  if (typeof raw !== "string" || !isAbsolute(raw)) return false;
  try {
    if (!statSync(raw).isDirectory() || !sessionRoots.some((boundary) => isPathWithinRoot(raw, boundary) && statSync(boundary).isDirectory())) return false;
  } catch { return false; }
  return isAllowedPassiveReadTarget(raw, { rootDir: root, recursive: true, directoryListing: true, additionalRecursiveRoots: sessionRoots });
}

function passiveTargetIsFile(raw, root) {
  try { return statSync(passiveCandidate(raw, root)).isFile(); }
  catch { return false; }
}

// ALFRED-QP4 (G1, G3, G4, F1; amended R2-1). Every lane below is read-only, requires the target to be a directory (or a missing file) that is inside the
// project root BOTH lexically and physically (no link or junction escape), carries no dot-segment in the path it NAMES, and re-uses
// isAllowedPassiveReadTarget -- including its whole-tree secret screen -- unchanged. The Glob wildcard listing additionally walks the subtree below the
// named path and is admitted only when no directory there is hidden (qp4NoHiddenDirectoryAtOrBelow), so .git private state and .claude are not listed
// through a parent directory either. The Grep directory lane (grepInRootDirectory, guardrails/security.md SEC-11) uses the all-files tree screen instead.
function qp4PhysicallyInsideProject(candidate, root) {
  try {
    const lexical = resolve(candidate);
    const rootResolved = resolve(root);
    if (!isPathWithinRoot(lexical, rootResolved)) return false;
    const physical = realpathSync(lexical);
    const rootPhysical = realpathSync(rootResolved);
    if (!isPathWithinRoot(physical, rootPhysical)) return false;
    return [relative(rootResolved, lexical), relative(rootPhysical, physical)]
      .every((part) => part.split(sep).every((segment) => segment !== ".." && !segment.startsWith(".")));
  } catch { return false; }
}

function qp4InRootDirectory(raw, root, extraRoots) {
  if (typeof raw !== "string" || raw === "" || /[\0$\x60*?\[\]{}]/u.test(raw) || raw.startsWith("~")) return false;
  const candidate = passiveCandidate(raw, root);
  if (!qp4PhysicallyInsideProject(candidate, root)) return false;
  try { if (!statSync(candidate).isDirectory()) return false; } catch { return false; }
  return isAllowedPassiveReadTarget(raw, {
    rootDir: root, recursive: true, directoryListing: true, additionalRecursiveRoots: extraRoots,
  });
}

// Glob: "<literal directories>/*" lists the immediate entry names of one in-root directory whose whole tree passes the secret screen AND in which no
// directory at or below the named path is hidden (R2-1). The project root is therefore never an admitted path while it contains .git or .claude.
function qp4InRootWildcardListing(raw, selector, root, extraRoots) {
  if (typeof selector !== "string" || selector === "" || /[\0$\x60\[\]{}\\]/u.test(selector) || selector.startsWith("~")
    || isAbsolute(selector) || win32.isAbsolute(selector)) return false;
  const parts = selector.split("/");
  if (!parts.every((part) => part !== "" && !part.startsWith("."))) return false;
  // C21 (AC-108): `<literal directories>/**/*` lists the entry names of the whole subtree of one such directory. It is judged by exactly the same checks
  // (the whole-tree secret screen, the hidden-directory walk with its entry and depth bounds); the only addition is that the recursive form never names
  // the project root itself, which always holds hidden directories. `**` anywhere else, a second wildcard segment and a trailing `**` alone stay refused.
  // C27 (PO decision 2026-11-10): the final segment may also be a name filter (`*slice-ledger*`); it can only narrow the listing the two checks already admit.
  const finalSegment = parts[parts.length - 1];
  if (!qp4ListingFinalSegment(finalSegment)) return false;
  const recursive = parts.length >= 2 && parts[parts.length - 2] === "**";
  const literal = parts.slice(0, recursive ? -2 : -1);
  if (literal.some((part) => /[?*]/u.test(part))) return false;
  const directory = literal.length === 0 ? raw : join(raw, ...literal);
  if (recursive && qp4IsProjectRoot(directory, root)) return false;
  return qp4InRootDirectory(directory, root, extraRoots) && qp4NoHiddenDirectoryAtOrBelow(passiveCandidate(directory, root), root);
}

// `*`, or one bounded name filter holding a wildcard. A filter ending in a literal extension must pass the same credential-extension test as every other Glob.
function qp4ListingFinalSegment(segment) {
  if (segment === "*") return true;
  if (!/[?*]/u.test(segment) || segment.includes("**") || !/^[A-Za-z0-9_.*?-]{1,64}$/u.test(segment)) return false;
  // Whatever follows the last dot must be one literal, admitted extension (`*.m*`, `*.*` and an over-long extension stay refused, as for every other Glob).
  const lastDot = segment.lastIndexOf(".");
  if (lastDot !== -1) {
    const tail = segment.slice(lastDot + 1);
    if (!new RegExp(`^${GLOB_LITERAL_EXTENSION}$`, "u").test(tail) || !globExtensionAdmitted(tail)) return false;
  }
  // A filter that spells a secret name (`id_rsa*`) stays refused even in a tree that holds none.
  const roots = PASSIVE_READ_CREDENTIAL_ROOTS;
  return !new RegExp(roots.secretBasenameRegex.source, roots.secretBasenameRegex.flags).test(segment.replace(/[*?]/gu, ""));
}

// C27 (PO decision 2026-11-10, supersedes the 2026-10-16 refusal; SEC-11 amended): native Grep may name one non-hidden project directory, as `rg` and `grep -r`
// may. The host's Grep can read hidden and ignored files, so the directory passes the all-files screen of `grep -r`: no secret-named file and no .git anywhere
// below it, at most 10000 entries. The project root holds .git and therefore stays refused. A `glob` filter only narrows a tree that passed that screen.
const GREP_DIRECTORY_GLOB_MAX_LENGTH = 256;

function grepInRootDirectory(raw, selector, root, pluginPath) {
  if (pluginPath === false || typeof raw !== "string" || raw === "" || /[\0$\x60*?\[\]{}]/u.test(raw) || raw.startsWith("~")) return false;
  if (selector !== undefined && (typeof selector !== "string" || selector === ""
    || selector.length > GREP_DIRECTORY_GLOB_MAX_LENGTH || /[\0\r\n]/u.test(selector)
    // The filter narrows a screened tree; one that names a parent, .git or an absolute path is not a filter.
    || /^[\\/]|(?:^|[\\/])\.(?:\.|git)(?:[\\/]|$)/iu.test(selector))) return false;
  const candidate = passiveCandidate(raw, root);
  if (!qp4PhysicallyInsideProject(candidate, root) || !existsDirectory(candidate)) return false;
  return isAllowedPassiveReadTarget(raw, { rootDir: root, recursive: true, allFiles: true });
}

function qp4IsProjectRoot(raw, root) {
  try {
    const candidate = passiveCandidate(raw, root);
    return resolve(candidate) === resolve(root) || realpathSync(candidate) === realpathSync(resolve(root));
  } catch { return false; }
}

// R2-1: bounded, fail-closed subtree walk. True ONLY when no directory at or below `directory` has a name starting with "." -- every directory entry is
// resolved to its physical path (links and junctions are followed), which must stay inside the physical project root and carry no dot-named segment
// relative to it. Any read error (including a dangling or looping link), an entry that cannot be classified, more than QP4_WALK_MAX_ENTRIES entries or a
// tree deeper than QP4_WALK_MAX_DEPTH returns false. Read-only; lists names, never reads file contents.
const QP4_WALK_MAX_ENTRIES = 5000;

const QP4_WALK_MAX_DEPTH = 32;

function qp4NoHiddenDirectoryAtOrBelow(directory, root) {
  try {
    const rootPhysical = realpathSync(resolve(root));
    const pending = [{ path: realpathSync(resolve(directory)), depth: 0 }];
    const seen = new Set();
    let entries = 0;
    while (pending.length > 0) {
      const { path, depth } = pending.pop();
      if (seen.has(path)) continue;
      seen.add(path);
      if (depth > QP4_WALK_MAX_DEPTH) return false;
      if (!isPathWithinRoot(path, rootPhysical) || relative(rootPhysical, path).split(sep).some((segment) => segment.startsWith("."))) return false;
      for (const entry of readdirSync(path, { withFileTypes: true })) {
        if (++entries > QP4_WALK_MAX_ENTRIES) return false;
        const lexical = join(path, entry.name);
        let isDirectory = entry.isDirectory();
        if (entry.isSymbolicLink() || (!isDirectory && !entry.isFile())) isDirectory = statSync(lexical).isDirectory();
        if (!isDirectory) continue;
        if (entry.name.startsWith(".")) return false;
        pending.push({ path: realpathSync(lexical), depth: depth + 1 });
      }
    }
    return true;
  } catch { return false; }
}

const QP4_SECRET_NAME = /^(?:id_[^/\\]*|credentials|auth\.json|oauth_creds\.json|[^/\\]+\.(?:p12|pfx|key|pem))$/iu;

// Read: a file that does not exist, spelled as a plain in-root path whose nearest existing ancestor is a directory physically inside the project.
function qp4MissingInRootTarget(raw, root) {
  if (typeof raw !== "string" || raw === "" || /[\0$\x60*?\[\]{}]/u.test(raw) || raw.startsWith("~")) return false;
  if (raw.split(/[\\/]/u).some((segment) => segment === "." || segment === "..")) return false;
  const rootResolved = resolve(root);
  const candidate = resolve(passiveCandidate(raw, root));
  if (candidate === rootResolved || !isPathWithinRoot(candidate, rootResolved)) return false;
  if (relative(rootResolved, candidate).split(sep).some((segment) => segment === ".." || segment.startsWith("."))
    || QP4_SECRET_NAME.test(basename(candidate))) return false;
  try { lstatSync(candidate); return false; } catch (error) { if (error?.code !== "ENOENT") return false; }
  try {
    let ancestor = resolve(candidate, "..");
    for (;;) {
      try { return statSync(ancestor).isDirectory() && isPathWithinRoot(realpathSync(ancestor), realpathSync(rootResolved)); } catch (error) {
        if ((error?.code !== "ENOENT" && error?.code !== "ENOTDIR") || ancestor === rootResolved) return false;
        ancestor = resolve(ancestor, "..");
      }
    }
  } catch { return false; }
}

// A missing target is diagnosable only for these exact, option-bounded single
// reads. Keep pattern operands separate from paths and leave unfamiliar flags
// to the closed grammar's unsupported-command diagnosis.
function singleReadTargetOperand(parsed) {
  if (parsed?.parseStatus !== "accepted" || parsed.segments.length !== 1
    || parsed.operators.length !== 0 || parsed.redirects.length !== 0) return null;
  const { executable, argv } = parsed.segments[0];
  const name = basename(executable).toLowerCase();
  let target = null;
  if (["cat", "wc", "stat", "file", "head", "tail"].includes(name) && argv.length === 1) target = argv[0];
  if ((name === "head" || name === "tail") && argv.length === 3 && (argv[0] === "-n" || argv[0] === "-c")
    && /^(?:[1-9]|[1-9][0-9]|[1-4][0-9]{2}|500)$/u.test(argv[1])) target = argv[2];
  if ((name === "head" || name === "tail") && argv.length === 2 && /^-(?:[1-9]|[1-9][0-9]|[1-4][0-9]{2}|500)$/u.test(argv[0])) target = argv[1];
  if (["rg", "grep"].includes(name)) {
    const args = argv[0] === "-n" ? argv.slice(1) : argv;
    if (args.length === 2 && args[0] !== "" && !args[0].startsWith("-")) target = args[1];
  }
  return target !== null && !target.startsWith("-") ? target : null;
}
export function isMissingSingleReadTarget(parsed, root) {
  if (parsed?.parseStatus !== "accepted" || parsed.segments.length !== 1
    || parsed.operators.length !== 0 || parsed.redirects.length !== 0) return false;
  const { executable, argv } = parsed.segments[0];
  const name = basename(executable).toLowerCase();
  const target = singleReadTargetOperand(parsed);
  if (target !== null && qp4MissingInRootTarget(target, root)) return true;
  return missingOperandIsTheOnlyFault(name, executable, argv, root);
}

/**
 * C20 w252 (G20-9, Codex greenfield Goldfish children): canon pointers such as `templates/prompts/agent-obligations.md` mean the
 * repository file when it exists, else the plugin's own copy. In a consumer project every Goldfish first read the project path, was
 * refused as missing, and then went looking. When the missing project-relative path exists as a regular file under the running
 * plugin root, name that file. Label text only: the read stays refused, nothing is admitted here.
 */
export function pluginCopyOfMissingProjectPath(raw, root, pluginRoots = BOUNDED_PIPELINE_ADDITIONAL_ROOTS) {
  if (typeof raw !== "string" || raw === "" || raw.includes("\0")) return null;
  if (raw.split(/[\\/]/u).some((segment) => segment === "." || segment === "..")) return null;
  let rel;
  try { rel = relative(resolve(root), resolve(passiveCandidate(raw, root))); } catch { return null; }
  if (rel === "" || isAbsolute(rel) || rel.split(sep).some((segment) => segment === "" || segment === "." || segment === ".." || segment.startsWith("."))) return null;
  for (const pluginRoot of pluginRoots) {
    const candidate = join(pluginRoot, rel);
    try { if (lstatSync(candidate).isFile()) return candidate; } catch { /* not shipped there */ }
  }
  return null;
}

function missingPluginFileDenialText(target, listing) {
  return "BLOCKED (guard-lifecycle-ready, plugin pipeline-core): GUARD-READ-TARGET-MISSING: the file does not exist in the Pipeline plugin "
    + `(${target.relative}); nothing to read at that path. List the nearest existing plugin directory ${listing} `
    + "and read an exact file it shows; a skill names the references it uses in its own skill file.\n";
}

/**
 * C23 (PO word 2026-11-09, Codex greenfield F17): a shell read of a guessed plugin path was refused GUARD-READ-SCOPE-OUTSIDE-ROOT, which
 * reads as a permission problem although the file simply does not exist. The refusal text for a rejected single read whose every target
 * outside the project is such a missing plugin file; null otherwise (a target that exists, or lies elsewhere, keeps the scope code).
 * Label selection only: the command stays refused.
 */
export function missingPluginFileShellDenialText(parsed, root, pluginRoots = BOUNDED_PIPELINE_ADDITIONAL_ROOTS) {
  if (parsed?.parseStatus !== "accepted" || parsed.segments.length !== 1) return null;
  const { executable, argv } = parsed.segments[0];
  const name = basename(String(executable ?? "")).toLowerCase();
  const operands = name === "rg" || name === "grep" ? qp4ReadTargetOperands(name, argv) : argv;
  const rootResolved = resolve(root);
  let first = null;
  for (const token of operands) {
    if (typeof token !== "string" || token.includes("\0")) continue;
    const candidate = rawReadCandidatePath(token, root);
    if (candidate === null || pathInside(rootResolved, resolve(candidate))) continue;
    const missing = missingRegisteredPluginTarget(token, root, pluginRoots);
    if (missing === null) return null;
    first ??= missing;
  }
  if (first !== null && /[*?[\]{}]/u.test(first.relative)) {
    // C72b R2: a glob operand is not a missing file; the guard does not expand globs, so name the admitted listing form instead (still refused).
    return "BLOCKED (guard-lifecycle-ready, plugin pipeline-core): GUARD-READ-TARGET-MISSING: the operand "
      + `(${first.relative}) contains a glob character and globs are not expanded here, so no file matched it. List the directory with `
      + `\`rg --files ${first.listDirectory}\` or \`ls ${first.listDirectory}\`, then narrow the listing with \`| rg <name>\`, and read an exact file it shows.\n`;
  }
  return first === null ? null : missingPluginFileDenialText(first, `with \`ls ${first.listDirectory}\``);
}

/** The missing-project-target refusal, naming the plugin copy when there is one. */
export function missingProjectTargetDenialText(raw, root, pluginRoots = BOUNDED_PIPELINE_ADDITIONAL_ROOTS) {
  const copy = pluginCopyOfMissingProjectPath(raw, root, pluginRoots);
  return "BLOCKED (guard-lifecycle-ready, plugin pipeline-core): GUARD-READ-TARGET-MISSING: the target does not exist inside the project (nothing to read at that path); "
    + (copy
      ? `this project has no copy, but the Pipeline plugin ships this file: read ${copy} (a canon pointer such as templates/prompts/... means the plugin copy when the project has none).\n`
      : "if a step you have not run yet creates it, read it after that step; otherwise check the spelling.\n");
}

/**
 * G20-67 (Antigravity greenfield 2026-11-08 and a Claude triage run: existence probes such as `rg -n x docs/a.md` or a Read of a
 * not-yet-written file were refused GUARD-READ-TARGET-MISSING, so the agent spent turns re-spelling a harmless read). True when the
 * command's ONLY fault is a missing in-root operand: the grammar admits it with an existing in-root stand-in in place of every missing
 * operand. Such a read reads nothing; the host reports "no such file" itself.
 */
export function missingReadOperandIsOnlyFault(parsed, root) {
  if (parsed?.parseStatus !== "accepted" || parsed.segments.length !== 1
    || parsed.operators.length !== 0 || parsed.redirects.length !== 0) return false;
  const { executable, argv } = parsed.segments[0];
  return missingOperandIsTheOnlyFault(basename(executable).toLowerCase(), executable, argv, root);
}

/** The single read target of a simple command, for the missing-target text (null when the command names none). */
export function missingSingleReadTargetOperand(parsed) {
  return singleReadTargetOperand(parsed);
}

// 2026-10-30 (consumer finding): any other admitted shape (rg -l, rg -i, several paths, head -n 5 ...) with a missing
// in-root path fell through to GUARD-READ-COMMAND-UNSUPPORTED, which tells the agent to re-spell flags that were fine.
// Label selection only, by asking the grammar itself: the missing path is the fault when putting an existing in-root
// stand-in (its nearest existing directory, else a file in it) in place of every missing operand makes the grammar admit
// the command. The rg/grep pattern (the first operand) is never replaced, so a bad pattern is never reported as a path.
// C21 (AC-108): `ls` joins the set (a listing of a directory a greenfield project does not have yet read nothing and failed with a flag-or-spelling text).
const QP4_MISSING_DIAGNOSED = new Set(["rg", "grep", "cat", "wc", "stat", "file", "head", "tail", "ls"]);
const shellWord = (word) => `'${String(word).replaceAll("'", "'\\''")}'`;

function existingInRootStandIns(raw, root) {
  let ancestor = resolve(resolve(passiveCandidate(raw, root)), "..");
  while (!existsDirectory(ancestor)) ancestor = resolve(ancestor, "..");
  const standIns = [relative(resolve(root), ancestor) || "."];
  try {
    const file = readdirSync(ancestor, { withFileTypes: true }).filter((entry) => entry.isFile() && !entry.name.startsWith("."))
      .map((entry) => entry.name).sort()[0];
    if (file !== undefined) standIns.push(relative(resolve(root), join(ancestor, file)));
  } catch { /* the directory stand-in alone */ }
  return standIns;
}

function existsDirectory(path) {
  try { return statSync(path).isDirectory(); } catch { return false; }
}

function missingOperandIsTheOnlyFault(name, executable, argv, root) {
  if (!QP4_MISSING_DIAGNOSED.has(name)) return false;
  const endOfOptions = argv.indexOf("--");
  // C21: `rg --files` takes no pattern, so its first operand is a path (it was skipped as the pattern, and a missing first directory stayed refused).
  const listsFiles = name === "rg" && (endOfOptions === -1 ? argv : argv.slice(0, endOfOptions)).includes("--files");
  let patternSeen = !["rg", "grep"].includes(name) || listsFiles;
  const missing = [];
  argv.forEach((token, index) => {
    if (typeof token !== "string" || ((endOfOptions === -1 || index < endOfOptions) && token.startsWith("-"))) return;
    if (!patternSeen) { patternSeen = true; return; }
    if (qp4MissingInRootTarget(token, root)) missing.push(index);
  });
  // An option's value (head -n 5) is no path: also try with every word that directly follows an option left as written.
  const afterOption = missing.filter((index) => !(index > 0 && /^-[^-]/u.test(argv[index - 1]) && (endOfOptions === -1 || index - 1 < endOfOptions)));
  // C21E: the value of a long option (rg ... --max-columns 300) is no path either; it was replaced by the stand-in, the grammar refused that, and a missing path kept the flag-or-spelling text.
  const afterAnyOption = missing.filter((index) => !(index > 0 && /^--?[^-]/u.test(argv[index - 1]) && (endOfOptions === -1 || index - 1 < endOfOptions)));
  for (const set of [missing, afterOption, afterAnyOption]) {
    if (set.length === 0) continue;
    const choices = set.map((index) => existingInRootStandIns(argv[index], root));
    for (let pick = 0; pick < 2; pick += 1) {
      const words = argv.map((token, index) => {
        const at = set.indexOf(index);
        return at === -1 ? token : choices[at][Math.min(pick, choices[at].length - 1)];
      });
      if (isReadOnlyDiagnosticCommand([executable, ...words.map(shellWord)].join(" "), root)) return true;
    }
  }
  return false;
}

// ALF-C-P15-01C (AC-239, PO decision U3): native Read of ONE exact file under a WSL UNC share
// (\\wsl.localhost\<distro>\... or \\wsl$\<distro>\...) on a Windows host. Lexical only (no stat: a stopped distro must
// not hang the guard). Wildcards, dot segments, alternate data streams, credential roots (home-relative and system
// pseudo roots inside the distro) and secret basenames stay denied; Grep/Glob/Bash get no UNC lane.
function wslUncExactFile(raw) {
  if (process.platform !== "win32" || typeof raw !== "string") return false;
  const match = /^[\\/]{2}(?:wsl\.localhost|wsl\$)[\\/]([^\\/:*?"<>|\0]+)[\\/](.+)$/iu.exec(raw);
  if (match === null || /[\0$\x60*?\[\]{}"<>|:~]/u.test(match[2])) return false;
  const segments = match[2].split(/[\\/]+/u);
  if (segments.some((segment) => segment === "" || segment === "." || segment === ".." || /[. ]$/u.test(segment))) return false;
  const lowered = `/${segments.join("/").toLowerCase()}/`;
  const roots = PASSIVE_READ_CREDENTIAL_ROOTS;
  if ([...roots.homeRelativePaths, ...roots.posixAbsolutePaths.map((path) => path.slice(1)),
    ...roots.systemPseudoRoots.map((path) => path.slice(1))].some((path) => lowered.includes(`/${path.toLowerCase()}/`))) return false;
  return !new RegExp(roots.secretBasenameRegex.source, roots.secretBasenameRegex.flags).test(segments[segments.length - 1]);
}

export function readToolScopeVerdict(input, root, dependencies) {
  const toolName = String(input.tool_name);
  const params = input.tool_input ?? {};
  if (toolName === "Read" && wslUncExactFile(params.file_path)) return verdict(0);
  const pluginRoots = registeredPluginReadScopeRoots(dependencies);
  const sessionRoots = [...sessionReadScopeRoots(input, dependencies), ...pluginRoots];
  const path = toolName === "Read" ? params.file_path : params.path ?? ".";
  const selector = toolName === "Glob" ? params.pattern : params.glob;
  const pluginPath = registeredPluginReadPathStatus(path, root, pluginRoots);
  const taskOutput = toolName === "Read" || toolName === "Grep"
    ? claudeTaskOutputReadScope(path, input, root, dependencies)
    : null;
  // ALF-C-P15-01B (AC-239): a glob filter on native Grep can only narrow, never widen, a search that names one
  // exact, admitted file, so it is admitted for that shape here; a named directory has its own lane below.
  // ALF-C-P15-01D: the glob lane additionally requires the resolved, physical target to be inside the project root
  // (qp4PhysicallyInsideProject: lexical + realpath containment, fails closed on escape, missing or unresolvable path).
  const grepExactFile = toolName === "Grep" && pluginPath !== false
    && (taskOutput !== null || isSafeExactPassiveFile(path, root, sessionRoots))
    && typeof path === "string" && qp4PhysicallyInsideProject(passiveCandidate(path, root), root);
  const targetSafe = (toolName === "Read"
    ? pluginPath !== false && (taskOutput !== null
      || isAllowedPassiveReadTarget(path, { rootDir: root, recursive: true, additionalRecursiveRoots: sessionRoots }))
      && (pluginPath !== true || passiveTargetIsFile(path, root))
    : toolName === "Grep" ? pluginPath !== false && (taskOutput !== null
      || isSafeExactPassiveFile(path, root, sessionRoots)
      || isSafeRegisteredPluginDirectory(path, root, sessionRoots, pluginPath)
      || (pluginPath !== true && isSafeOwnSessionDirectory(path, root, sessionRoots)))
    : containedLiteralReadPath(path, root, dependencies, sessionRoots));
  const selectorSafe = toolName === "Glob"
    ? pluginPath !== false && containedRelativeGlob(selector)
      && (/[?*]/u.test(selector)
        ? containedGlobBase(path, root, sessionRoots)
        : isAllowedPassiveReadTarget(join(path, selector), {
          rootDir: root, recursive: true, additionalRecursiveRoots: sessionRoots,
        }))
    : selector === undefined
      || (grepExactFile && typeof selector === "string" && selector !== "" && !selector.includes("\0"));
  const scoped = targetSafe && selectorSafe;
  if (scoped) return verdict(0);
  if (toolName === "Glob" && qp4InRootWildcardListing(path, selector, root, sessionRoots)) return verdict(0);
  if (toolName === "Grep" && grepInRootDirectory(path, selector, root, pluginPath)) return verdict(0);
  if (toolName === "Read" && qp4MissingInRootTarget(path, root)) {
    // G20-67: a Read of a missing in-root file is an existence probe; it reads nothing and the host reports the missing file. Only a canon
    // pointer the plugin ships keeps the refusal, because its text names the plugin copy to read instead (G20-9).
    if (pluginCopyOfMissingProjectPath(path, root, pluginRoots) === null) return verdict(0);
    return verdict(2, missingProjectTargetDenialText(path, root, pluginRoots));
  }
  // K105 (PO decision 2026-10-23, asked after K96): a credential TARGET is refused with the typed code and repair the shell lane and the
  // Antigravity native tools print (one builder, grammar-denials.mjs; one classifier, passive-read-policy.mjs). Label selection only: the
  // read was already refused above, this decides the text. Every other refusal keeps GUARD-READ-TARGET.
  if (nativeReadTargetIsCredential(toolName, path, selector, root)) return verdict(2, nativeReadCredentialTargetDenialText());
  // C20 w252 (greenfield G20-3, Antigravity): a Read of a file that does not exist inside the registered plugin root used to fall through to
  // the generic "outside protected credential roots" refusal, which sent the agent looking for a credential problem while it had only
  // guessed a plugin path (seven times in one run). Name the real cause and the nearest existing plugin directory to list instead.
  const pluginMissing = toolName === "Read" ? missingRegisteredPluginTarget(path, root, pluginRoots) : null;
  if (pluginMissing !== null) {
    return verdict(2, missingPluginFileDenialText(pluginMissing, `with Glob (path ${pluginMissing.listDirectory}, pattern *)`));
  }
  // C75 AE V12: a refused exact file whose NAME holds a glob character states that cause, not the advice it just followed (the shell readers refuse the same name).
  if ((toolName === "Read" || toolName === "Grep") && typeof path === "string" && selector === undefined && /[$`*?\[\]{}]/u.test(path)) return verdict(2, `BLOCKED (guard-lifecycle-ready, plugin pipeline-core): ${READ_TARGET_CODE}: use an exact passive path outside protected credential roots.\nThe call already names one exact file; it is refused because ${GLOB_CAUSE}, and the shell readers refuse the same name. No read route is offered for this exact path.\n`);
  // C68 D2 (A16): a wildcard over the Pipeline's own per-session model-identity file sits in the hidden .claude directory and was refused with no word on what to do instead.
  const identityHint = [path, selector].some((operand) => typeof operand === "string" && operand.includes(".main-session-model-identity"))
    ? "The Pipeline's model-identity file is one exact file per session, .claude/.main-session-model-identity-<session id>.json: list the names with the shell (ls -la .claude is admitted inside the project), then read the one file with the native Read tool, file_path set to its exact path.\n"
    : "";
  // GF16-36: direct reads of Pipeline State hit GUARD-READ-TARGET; point straight to pipeline-state.mjs inspect.
  const stateTargets = [path, selector, ...(toolName === "Glob" && typeof path === "string" && typeof selector === "string" ? [join(path, selector)] : [])];
  const stateInspectHint = stateTargets.some((operand) => typeof operand === "string"
    && /(?:^|\/)(?:\.claude|project)\/pipeline-state\.json$/u.test(operand.replaceAll("\\", "/")))
    ? "Repair: read Pipeline state with `node <plugin-root>/scripts/pipeline-state.mjs inspect --root <project root> --intent session` instead of reading pipeline-state.json directly.\n"
    : "";
  return verdict(2, `BLOCKED (guard-lifecycle-ready, plugin pipeline-core): ${READ_TARGET_CODE}: use an exact passive path outside protected credential roots.\n`
    + identityHint
    + stateInspectHint
    + `${READ_TARGET_EXACT_FILE_ADVICE}\n${readTargetProtectedRootsAdvice()}\n`
    + (toolName === "Glob"
      ? "A Glob pattern is admitted when it ends in one literal non-credential extension (*.md, **/*.mjs, *.{md,mjs}) or lists one non-hidden project directory: <directory>/* or <directory>/**/* (a subtree), also with a name filter as the last part (<directory>/**/*ledger*), either with path set to that directory and the pattern * or **/*, or with the directory inside the pattern; a bare ** or * over the project root is not, because the root holds hidden directories.\n"
      : ""));
}

// C19C-W169 (W5): a project directory that is not a credential root was refused with a text that spoke only of plugin files and named no protected
// root. The text says which roots are protected, that a plain project directory is not one of them, and which spelling is admitted instead (SEC-11,
// amended C27: native Grep names one exact file or one non-hidden project directory). Also printed by the PowerShell dialect's read refusal.
export function readTargetProtectedRootsAdvice() {
  const stores = PASSIVE_READ_CREDENTIAL_ROOTS.homeRelativePaths.slice(0, 6).join(", ");
  return `Protected roots: credential stores under the home directory (${stores}, ...), the machine and repository PO key-directory pointers, system pseudo-files, and secret-named files (id_*, credentials, *.pem, *.key, ...). `
    + "A project directory that is not a protected root is not what was refused: native Grep takes one exact file, or one non-hidden project directory whose tree holds no secret-named file and no .git (guardrail SEC-11), so the project root itself is out; name a subdirectory, or list the directory with Glob "
    + "(path = the directory, pattern * or *.ext) and then Grep or Read the exact file you need; where the runner offers a Bash tool, rg -n <pattern> <dir> is admitted inside the project, the root included.";
}

// The operand(s) of a native Read/Grep/Glob that name the path itself: the file or search path, plus the joined path of a Glob with a literal
// (wildcard-free) selector. A directory that merely contains a credential is not a credential target.
function nativeReadTargetIsCredential(toolName, path, selector, root) {
  const operands = [path];
  if (toolName === "Glob" && typeof selector === "string" && selector !== "" && !/[?*]/u.test(selector)) {
    operands.push(join(typeof path === "string" && path !== "" ? path : ".", selector));
  }
  return operands.some((operand) => typeof operand === "string" && isCredentialReadTarget(operand, { rootDir: root, recursive: true }));
}
