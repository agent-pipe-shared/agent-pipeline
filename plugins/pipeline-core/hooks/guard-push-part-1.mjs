// SPDX-License-Identifier: SUL-1.0
// Guard module "guard-push-part-1" (layer 0), split out of guard-push.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { authorizeRecordedPush, followUpRefusalSuffix, withPushApprovalForDestination } from "../lib/critical-action-authorization.mjs";
import { USER_SOURCE_PATH, criticalProofWaiverFor, readCriticalHumanProofPolicy } from "../lib/critical-human-proof-policy.mjs";
import { tokenizeArgv, refMatchesPattern, commandIsGitPush } from "../lib/git-cmd.mjs";
import { parseGuardCommand } from "./guard-command-grammar.mjs";
import { CLAUDE_BASH_SHELL_DIALECT_PLATFORM } from "../lib/guard/constants.mjs";
import { isReadOnlyDiagnosticCommand, splitTopLevelAndChain } from "../lib/guard/shell-grammar.mjs";
import { LEGACY_CALIBRATION, LEGACY_MANIFEST, LEGACY_STATE, NEUTRAL_CALIBRATION, NEUTRAL_MANIFEST, NEUTRAL_STATE, resolveProjectAuthorityPaths } from "../lib/project-authority.mjs";

function projectAuthorityRelPath(rootDir, key, neutralPath, legacyPath) {
  const authority = resolveProjectAuthorityPaths({ rootDir });
  if (authority.status === "ready") return authority[key];
  if (existsSync(join(rootDir, neutralPath))) return neutralPath;
  return legacyPath;
}

export function projectStateRelPath(rootDir) {
  return projectAuthorityRelPath(rootDir, "state", NEUTRAL_STATE, LEGACY_STATE);
}

export function projectManifestRelPath(rootDir) {
  return projectAuthorityRelPath(rootDir, "manifest", NEUTRAL_MANIFEST, LEGACY_MANIFEST);
}

function projectCalibrationRelPath(rootDir) {
  return projectAuthorityRelPath(rootDir, "calibration", NEUTRAL_CALIBRATION, LEGACY_CALIBRATION);
}

// The plugin root this guard is itself running from -- same self-location resolution
// guard-lifecycle-ready.mjs / guard-human-override.mjs already use (`resolve(dirname(
// fileURLToPath(import.meta.url)), "..")`), reused rather than a second mechanism, so a
// path this hook prints resolves inside a consumer's installed plugin, never a path
// that exists only in this repository's own source checkout (backlog: 2026-08-08-
// shipped-artifacts-assume-the-pipelines-own-repository.md).
const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Runnable reference to pipeline-state.mjs under the plugin actually enforcing this
 * guard. Degrades to a locate-it hint (never a broken path or an empty string) if the
 * script cannot be found under PLUGIN_ROOT.
 */
export function pipelineStateScriptRef() {
  const script = join(PLUGIN_ROOT, "scripts", "pipeline-state.mjs");
  return existsSync(script)
    ? script
    : "pipeline-state.mjs (locate it under your installed pipeline-core plugin's scripts directory)";
}

/**
 * Reduces an escaped exception to a typed, sanitized diagnostic for the terminal
 * fault boundary around the blocking evaluation (PUSHBOUND-1, issue #100 AC3).
 * Deliberately never the raw `.message` or `.stack` -- those can carry a local
 * absolute path, a credential-bearing remote URL, or other operator-supplied text
 * that reached this evaluation (SEC-01; PG17i already redacts for the identical
 * reason at the one other place raw operand text would otherwise be echoed). Only a
 * constructor-style `.name` and a well-formed Node error CODE (already a short
 * uppercase identifier, e.g. ENOENT/ERR_INVALID_ARG_TYPE -- never free text) survive.
 */
export function sanitizedFaultDiagnostic(error) {
  const name = error && typeof error === "object" && typeof error.name === "string" && error.name
    ? error.name
    : "non-Error exception";
  const code = error && typeof error === "object" && typeof error.code === "string" && /^[A-Z][A-Z0-9_]*$/.test(error.code)
    ? error.code
    : null;
  return code ? `${name} (${code})` : name;
}

/** Mirrors validate-manifest's message-first rendering for semantic policy findings. */
export function manifestFindingText(finding) {
  if (typeof finding?.message === "string") return finding.message;
  if (finding?.reason) return finding.reason;
  if (finding?.path) return finding.path;
  return "invalid manifest";
}

/**
 * `guard-git` owns validation and one-time consumption of the documented
 * override. The push gate must inspect the command the shell will execute,
 * rather than treating that valid leading environment assignment as an
 * ambiguous executable. This preserves the strict one-push grammar for every
 * host adapter that invokes both guards on the same Bash input.
 */
export function commandAfterDocumentedOverridePrefix(command) {
  const bash = command.match(/^PIPELINE_GUARD_OVERRIDE=(?:'([^']*)'|"([^"]*)"|([A-Za-z0-9_.:/-]+))\s+([\s\S]*)$/u);
  if (bash) {
    const [, singleQuoted, doubleQuoted, unquoted, remainder] = bash;
    if (singleQuoted !== undefined) return remainder;
    if (doubleQuoted !== undefined && !/[`$\\]/u.test(doubleQuoted)) return remainder;
    if (unquoted !== undefined) return remainder;
    return command;
  }
  const powerShell = command.match(/^\$env:PIPELINE_GUARD_OVERRIDE\s*=\s*(?:'([^']*)'|"([^"]*)")\s*;\s*([\s\S]*)$/iu);
  if (!powerShell) return command;
  const [, singleQuoted, doubleQuoted, remainder] = powerShell;
  if (singleQuoted !== undefined || (doubleQuoted !== undefined && !/[`$\\]/u.test(doubleQuoted))) return remainder;
  return command;
}

/**
 * C72 W4-G3 (C69): true when the command STARTS with a `PIPELINE_GUARD_OVERRIDE` assignment (Bash or PowerShell spelling) that the documented-prefix reader above did not accept
 * (a value with `$`, a backtick or a backslash inside double quotes, an unquoted value with a shell metacharacter such as `|`, an unterminated quote): a forged or malformed override.
 * It used to fall through with the assignment still in front of `git`, where the push grammar refused it as "push target is not unambiguous", a reason that says nothing about the
 * override. The caller refuses it under its own code; this function only recognizes it and never admits anything.
 */
export function isForgedOverridePrefix(command) {
  if (typeof command !== "string") return false;
  if (!/^PIPELINE_GUARD_OVERRIDE=/u.test(command) && !/^\$env:PIPELINE_GUARD_OVERRIDE\s*=/iu.test(command)) return false;
  return commandAfterDocumentedOverridePrefix(command) === command;
}

// ---- Ruling 157 (GREP-PUSH-F): second-stage proof for a marker-only push candidate --------------------------
// `commandIsGitPush` stays deliberately broad (the Q12 option-B marker rule, pinned by lib/git-cmd.test.mjs): a git word next to a
// parenthesis, brace, dollar sign or backtick is a CANDIDATE, routed here. Before this proof existed the candidate fell straight
// through to `parsePushBinding`, which can only parse a push and so refused `git commit -m "... (goldfish)"` and
// `git grep -n "(a|b)"` as "only git [-C <path>] push is accepted". The proof below admits a candidate ONLY when the whole
// command is provably one plain `git <commit|grep|log|show|diff|status> ...` whose markers are all inert data. Anything not
// proven keeps today's behaviour (the candidate is refused), so an unproven shape can never become a missed push.
//   - one simple command: printable ASCII only, no backslash (decision S), no newline or here-document, no unquoted
//     parenthesis, brace, dollar sign, backtick, `; & | < > # * ? [ ] !`, no unterminated quote; words 0 and 1 are the unquoted literals `git` and one
//     of the six subcommands, so no global option (`-c`, `-C`, `--git-dir`) and no alias form is ever admitted;
//   - single quotes hold everything literally; inside double quotes `( ) { }` are literal while `$NAME`, `$( )` and a backtick
//     pair are active: `$NAME` is a plain variable, `${`, `$'`, `$((` and a bare `$` are not proven, and EVERY substitution body
//     must be a plain read (a small allow-list program or `git <read-only subcommand>`, a body charset with no quote, `$`, `;`,
//     `|`, `&`, `<` or `>`) that `commandIsGitPush` itself does not classify as a push;
//   - `git grep -O` / `--open-files-in-pager` runs a command, so it is never admitted.
// K153 / G11: the read-only object readers (`rev-parse`, `rev-list`, `cat-file`, `ls-tree`) join the set, so a braced revision
// such as `"HEAD^{tree}"` inside double quotes (literal there) is proven a plain read instead of a hidden push target. Every
// other condition above is unchanged: an unquoted brace, a chain, a pipe and a push-classified substitution body still fail.
// K-32 (Glossover, 29c): `add` joins the set, and one leading `--literal-pathspecs` is admitted before the subcommand, so the
// Goldfish commit steps for a framework route path (`'src/app/(payload)/[...slug]/route.ts'`, single-quoted) are proven non-push.
// A marker character still has to sit inside quotes; an unquoted one fails exactly as before.
const NON_PUSH_MARKER_SUBCOMMANDS = new Set(["add", "commit", "grep", "log", "show", "diff", "status", "rev-parse", "rev-list", "cat-file", "ls-tree", "diff-tree"]);

const NON_PUSH_BODY_GIT_SUBCOMMANDS = new Set(["merge-base", "rev-parse", "log", "show", "diff", "status", "rev-list", "describe", "ls-files", "symbolic-ref"]);

const NON_PUSH_BODY_PROGRAMS = new Set(["date", "pwd", "whoami", "hostname", "uname", "basename", "dirname", "id"]);

const NON_PUSH_UNQUOTED_RE = /^[A-Za-z0-9_./:@%+,=^~-]$/u;

const NON_PUSH_BODY_RE = /^[A-Za-z0-9_./:@%+,=^~ -]+$/u;

function substitutionBodyIsPlain(body) {
  if (!NON_PUSH_BODY_RE.test(body)) return false;
  const words = body.trim().split(/ +/u);
  if (words[0] === "git") {
    if (!NON_PUSH_BODY_GIT_SUBCOMMANDS.has(words[1] ?? "")) return false;
  } else if (!NON_PUSH_BODY_PROGRAMS.has(words[0])) return false;
  return !commandIsGitPush(body);
}

// PO decision 2026-11-09 (CGR-08): 29 Critic refusals in one greenfield run. Exactly this one read is admitted unquoted; the whole text must match,
// so a chain, a pipe, a substitution or another brace form still takes the strict path below. Bash and zsh leave a brace with no comma literal.
// C72 W1-H (AC-264): the same read for several operands (`rev-parse A^{tree} B~1^{tree}`): every operand is one revision word ending in exactly `^{tree}`.
const REV_PARSE_TREE_READ_RE = /^git rev-parse(?: [A-Za-z0-9_][A-Za-z0-9_./@~-]*\^\{tree\})+$/u;

export function provenNonPushMarkerCandidate(text) {
  if (typeof text !== "string" || text === "" || text.length > 4096) return false;
  if (REV_PARSE_TREE_READ_RE.test(text)) return true;
  // C68 D2 (X13): a backslash is literal INSIDE single quotes (the scan below keeps those spans whole); outside them, and inside double quotes, it escapes and stays unproven.
  if (/[^\x20-\x7e\t]/u.test(text)) return false;
  const words = [];
  const bodies = [];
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
        if (c === "\\") return false;
        if (c === "`") {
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
  if (words.some((word) => word.text.startsWith("-O") || word.text.startsWith("--open-files-in-pager"))) return false;
  return bodies.every(substitutionBodyIsPlain);
}

// C23-SHELL-READ-TOIL (AC-108): a read-only search such as `rg -n "(git -C|worktree)" docs` names git next to a marker only inside its pattern,
// and was refused as a possible hidden push with advice ("use rg") that was exactly what had been run. The proof below is the second stage
// for that one shape and is made of the shared closed shell grammar alone: the whole command must be admitted by `isReadOnlyDiagnosticCommand`,
// every `&&` part must parse (`parseGuardCommand` refuses an active `$` or backtick, even inside double quotes, and a `;`, `&`, parenthesis or
// unterminated quote) into segments whose executable is rg or grep (a pipeline may end in head or tail, which take no pattern), and the first
// segment of every part is the searcher. Then no word of the command is an executable other than those four, so a `git` word anywhere in it is
// an argument -- data -- and no push can run. Anything not proven keeps the refusal below; nothing here reads a pattern for meaning.
const SEARCH_EXECUTABLES = new Set(["rg", "grep"]);

const SEARCH_SINK_EXECUTABLES = new Set(["head", "tail"]);

const searchExecutableName = (executable) => basename(String(executable)).toLowerCase().replace(/\.exe$/u, "");

export function provenReadOnlySearch(text, root) {
  if (typeof text !== "string" || text === "" || text.length > 4096 || typeof root !== "string" || root === "") return false;
  if (!isReadOnlyDiagnosticCommand(text, root)) return false;
  const parts = splitTopLevelAndChain(text) ?? [text];
  return parts.every((part) => {
    const parsed = parseGuardCommand(part, root, { platform: CLAUDE_BASH_SHELL_DIALECT_PLATFORM });
    if (parsed.parseStatus !== "accepted" || parsed.segments.length === 0) return false;
    const names = parsed.segments.map((segment) => searchExecutableName(segment.executable));
    return SEARCH_EXECUTABLES.has(names[0]) && names.every((name) => SEARCH_EXECUTABLES.has(name) || SEARCH_SINK_EXECUTABLES.has(name));
  });
}

// C73 R1 (Codex Critic fa31 87): `python -c '...git cat-file blob...'` was treated as a push candidate (a `(` or `"` beside a `git` word is a marker) and then offered the push-destination recovery
// (HGO-NARROWER-PUSH-DESTINATION-REQUIRED), for a command that holds no push at all. The proof below is the third stage for one shape: the WHOLE command is one interpreter (python, python3, node)
// with `-c`/`-e`/`-p` and ONE single-quoted program, so the shell reads the program as one inert word. A push needs the word `push` (or a git alias / config include, which names
// `alias` / `include`), and the program must carry none of them, nor a backslash (an escape could spell the word). A program that avoids the literal word `git` is not a candidate today
// either, so this adds no route a program did not already have. It admits NOTHING: the inline program itself is still judged (and refused) by the lane that judges it; this only says it is no push.
const INLINE_PROGRAM_COMMAND = /^(?:python3?|node) (?:-c|-e|-p) '([\x20-\x26\x28-\x5b\x5d-\x7e\t]*)'$/u;

export function provenInlineProgramNotPush(text) {
  if (typeof text !== "string" || text === "" || text.length > 4096) return false;
  const program = INLINE_PROGRAM_COMMAND.exec(text)?.[1];
  return program !== undefined && !/push|alias|include/iu.test(program);
}

export function splitShellSegments(rawCmd) {
  const segments = [];
  let start = 0;
  let single = false;
  let double = false;
  let escaped = false;
  for (let i = 0; i < rawCmd.length; i++) {
    const ch = rawCmd[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\" && !single) {
      escaped = true;
      continue;
    }
    if (ch === "'" && !double) {
      single = !single;
      continue;
    }
    if (ch === '"' && !single) {
      double = !double;
      continue;
    }
    if (single || double) continue;
    const two = rawCmd.slice(i, i + 2);
    if (two === "&&" || two === "||") {
      segments.push(rawCmd.slice(start, i));
      i += 1;
      start = i + 1;
    } else if (ch === ";" || ch === "|" || ch === "\n" || ch === "\r") {
      segments.push(rawCmd.slice(start, i));
      start = i + 1;
    }
  }
  segments.push(rawCmd.slice(start));
  return segments;
}

export function gitInvocationIndex(tokens) {
  return tokens.findIndex((token) => /^(?:git|git\.exe)$/i.test(token));
}

export function resolveSourceCommit(binding, procCtx) {
  const result = spawnSync("git", ["-C", binding.projectDir, "rev-parse", "--verify", "--end-of-options", `${binding.source}^{commit}`], {
    env: procCtx?.env,
    encoding: "utf8",
    timeout: 5000,
  });
  if (result.status !== 0 || !/^[0-9a-f]{40,64}$/i.test(result.stdout?.trim() ?? "")) return null;
  return result.stdout.trim();
}

// ---- specialized anonymous Shared-push calibration ----------------------------------
// Generic projects do not carry this calibration and therefore retain the normal
// evidence/approval gate unchanged.  Self-application enables it deliberately in
// .claude/pipeline.json; it is a repository-local expected identity, never a global
// git default or a private account profile.
const PUBLIC_PUSH_IDENTITY_SCHEMA = "pipeline.public-push-identity.v1";

const SSH_HOST_ALIAS = /^[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/u;

const TRAILER_DENY = /^(?:co-authored-by|signed-off-by|reviewed-by|assisted-by|provider|model|session|run|trace|private(?:-account)?|account|operator|machine|host|workspace|worktree)\s*:/im;

const EMAIL_IN_MESSAGE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;

const PRIVATE_CORRELATION_IN_MESSAGE = /\b(?:provider|model|session|account|operator|codex|claude|openai|anthropic|gpt(?:[-\s]?[a-z0-9.]+)?|gemini|machine|host|workspace|worktree|correlation|trace(?:[-\s]?id)?|run[-\s]?id)\b/i;

const PRIVATE_URL_IN_MESSAGE = /\b[a-z][a-z0-9+.-]*:\S+|\b[A-Za-z0-9._-]+@[A-Za-z0-9.-]+:[^\s]+/i;

const MACHINE_ABSOLUTE_PATH_IN_MESSAGE = /(?:^|[^A-Za-z0-9._-])(?:\/[A-Za-z0-9._-]+(?:\/|$)|[A-Za-z]:[\\/]|\\\\[^\\\s]+[\\/])/m;

const SECRET_LIKE_VALUE_IN_MESSAGE = /\b(?:gh[pousr]_[A-Za-z0-9_]{12,}|github_pat_[A-Za-z0-9_]{12,}|sk-[A-Za-z0-9_-]{12,}|AKIA[0-9A-Z]{12,})\b/;

function localGitConfig(binding, key, procCtx) {
  const result = spawnSync("git", ["-C", binding.projectDir, "config", "--local", "--get", key], {
    env: procCtx?.env,
    encoding: "utf8",
    timeout: 5000,
  });
  return result.status === 0 ? result.stdout.trim() : null;
}

function effectiveGitConfig(binding, key, procCtx) {
  const result = spawnSync("git", ["-C", binding.projectDir, "config", "--get", key], {
    env: procCtx?.env,
    encoding: "utf8",
    timeout: 5000,
  });
  return result.status === 0 ? result.stdout.trim() : null;
}

function effectivePushUrls(binding, procCtx) {
  const result = spawnSync("git", ["-C", binding.projectDir, "remote", "get-url", "--push", "--all", binding.remote], {
    env: procCtx?.env,
    encoding: "utf8",
    timeout: 5000,
  });
  return result.status === 0 ? result.stdout.split("\n").filter(Boolean) : [];
}

function readPublicPushIdentity(binding) {
  const path = join(binding.projectDir, projectCalibrationRelPath(binding.projectDir));
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return { enabled: false };
  }
  const identity = parsed?.publicPushIdentity;
  if (identity === undefined) return { enabled: false };
  if (!identity || typeof identity !== "object" || Array.isArray(identity)) return { enabled: true, error: "publicPushIdentity calibration is malformed" };
  const required = ["schema", "mode", "repositoryOwner", "repositoryName", "remoteName", "approvedFeatureBranch", "sshHostAlias", "sshAccount", "authorName", "authorEmail"];
  if (required.some((key) => typeof identity[key] !== "string" || identity[key].length === 0)) {
    return { enabled: true, error: "publicPushIdentity calibration is incomplete" };
  }
  if (identity.schema !== PUBLIC_PUSH_IDENTITY_SCHEMA || identity.mode !== "required") {
    return { enabled: true, error: "publicPushIdentity calibration is not a required v1 anonymous-public binding" };
  }
  if (!SSH_HOST_ALIAS.test(identity.sshHostAlias)) {
    return { enabled: true, error: "publicPushIdentity SSH host alias is malformed" };
  }
  return { enabled: true, identity };
}

function remoteCoordinates(remoteUrl) {
  // Self-application deliberately uses an SSH host alias.  HTTPS, a generic GitHub
  // hostname, and scp/URL variants cannot prove the selected dedicated key path.
  const match = /^git@([A-Za-z0-9.-]+):([^/\s]+)\/([^/\s]+?)(?:\.git)?$/.exec(remoteUrl ?? "");
  return match ? { host: match[1], owner: match[2], repository: match[3] } : null;
}

function anonymousRange(binding, aSrcCommit, expected, procCtx) {
  if (!binding.destination || binding.destination !== `refs/heads/${expected.approvedFeatureBranch}`) {
    return { ok: false, reason: "anonymous-public pushes require an explicit refs/heads/<feature-branch> destination" };
  }
  const branch = expected.approvedFeatureBranch;
  if (!/^[A-Za-z0-9._/-]+$/.test(branch) || branch === "main") return { ok: false, reason: "anonymous-public destination branch is malformed" };
  const trackingRef = `refs/remotes/${binding.remote}/${branch}`;
  const base = spawnSync("git", ["-C", binding.projectDir, "rev-parse", "--verify", "--end-of-options", trackingRef], {
    env: procCtx?.env,
    encoding: "utf8",
    timeout: 5000,
  });
  const baseCommit = base.status === 0 ? base.stdout.trim() : null;
  if (!baseCommit || !/^[0-9a-f]{40,64}$/i.test(baseCommit)) {
    return { ok: false, reason: "anonymous-public range lacks the fetched destination tracking ref" };
  }
  const ancestry = spawnSync("git", ["-C", binding.projectDir, "merge-base", "--is-ancestor", baseCommit, aSrcCommit], {
    env: procCtx?.env,
    encoding: "utf8",
    timeout: 5000,
  });
  if (ancestry.status !== 0) return { ok: false, reason: "anonymous-public destination is not an ancestor of the pushed source" };
  const commits = spawnSync("git", ["-C", binding.projectDir, "rev-list", "--reverse", `${baseCommit}..${aSrcCommit}`], {
    env: procCtx?.env,
    encoding: "utf8",
    timeout: 5000,
  });
  if (commits.status !== 0) return { ok: false, reason: "anonymous-public commit range cannot be read" };
  const commitIds = commits.stdout.split("\n").filter(Boolean);
  if (commitIds.length === 0) return { ok: false, reason: "anonymous-public push contains no newly reachable commit" };
  const entries = [];
  for (const commit of commitIds) {
    const object = spawnSync("git", ["-C", binding.projectDir, "cat-file", "-p", commit], { env: procCtx?.env, encoding: "utf8", timeout: 5000 });
    const signature = spawnSync("git", ["-C", binding.projectDir, "log", "-1", "--format=%G?", "--no-notes", commit], { env: procCtx?.env, encoding: "utf8", timeout: 5000 });
    if (object.status !== 0 || signature.status !== 0) return { ok: false, reason: "anonymous-public commit range cannot be decoded" };
    const bodyAt = object.stdout.indexOf("\n\n");
    const headers = bodyAt === -1 ? object.stdout : object.stdout.slice(0, bodyAt);
    const aMsg = bodyAt === -1 ? "" : object.stdout.slice(bodyAt + 2);
    const author = /^author (.*) <([^>\n]+)> \d+ [+-]\d{4}$/m.exec(headers);
    const committer = /^committer (.*) <([^>\n]+)> \d+ [+-]\d{4}$/m.exec(headers);
    if (!author || !committer) return { ok: false, reason: "anonymous-public commit identity headers cannot be decoded" };
    entries.push({
      commit,
      authorName: author[1],
      authorEmail: author[2],
      committerName: committer[1],
      committerEmail: committer[2],
      signature: signature.stdout.trim(),
      aMsg,
    });
  }
  return { ok: true, entries };
}

function authenticatedSshAccount(identity, procCtx) {
  // `ssh -T` intentionally returns exit 1 after successful GitHub public-key
  // authentication because GitHub exposes no shell.  The bounded greeting is
  // the account evidence; a configured host alias alone only proves selection.
  const result = spawnSync(
    "ssh",
    ["-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=5", identity.sshHostAlias],
    {
      env: procCtx?.env,
      encoding: "utf8",
      timeout: 7000,
      // Node does not directly execute a .cmd fixture on Windows. The host alias
      // is calibration-validated before this shell resolution is enabled.
      shell: process.platform === "win32",
    },
  );
  const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
  return output.includes(`Hi ${identity.sshAccount}!`)
    ? { ok: true }
    : { ok: false, reason: "anonymous-public SSH account evidence does not name the calibrated dedicated account" };
}

export function checkAnonymousPublicPush(binding, aSrcCommit, procCtx) {
  const calibration = readPublicPushIdentity(binding);
  if (!calibration.enabled) return [];
  if (calibration.error) return [calibration.error];
  const expected = calibration.identity;
  const aFails = [];
  const expectedConfig = {
    "user.useConfigOnly": "true",
    "commit.gpgSign": "false",
    "user.name": expected.authorName,
    "user.email": expected.authorEmail,
  };
  for (const [key, value] of Object.entries(expectedConfig)) {
    if (localGitConfig(binding, key, procCtx) !== value) aFails.push(`anonymous-public local ${key} must equal its calibrated value`);
  }
  if (binding.remote !== expected.remoteName) aFails.push("anonymous-public push must use the calibrated remote name");
  const remote = remoteCoordinates(localGitConfig(binding, `remote.${binding.remote}.url`, procCtx));
  if (!remote || remote.host !== expected.sshHostAlias || remote.owner !== expected.repositoryOwner || remote.repository !== expected.repositoryName) {
    aFails.push("anonymous-public remote must bind the calibrated SSH host alias and repository owner");
  }
  const expectedPushUrl = `git@${expected.sshHostAlias}:${expected.repositoryOwner}/${expected.repositoryName}.git`;
  const effectiveUrls = effectivePushUrls(binding, procCtx);
  if (effectiveUrls.length !== 1 || effectiveUrls[0] !== expectedPushUrl) {
    aFails.push("anonymous-public effective push URL must be exactly the calibrated SSH endpoint");
  }
  const env = procCtx?.env ?? process.env;
  if (env.GIT_SSH || env.GIT_SSH_COMMAND || effectiveGitConfig(binding, "core.sshCommand", procCtx)) {
    aFails.push("anonymous-public transport must not override the calibrated SSH host-alias path");
  }
  if (expected.sshAccount !== expected.repositoryOwner) aFails.push("anonymous-public calibration must bind the dedicated SSH account to the repository owner");
  const ssh = authenticatedSshAccount(expected, procCtx);
  if (!ssh.ok) aFails.push(ssh.reason);
  const range = anonymousRange(binding, aSrcCommit, expected, procCtx);
  if (!range.ok) return [...aFails, range.reason];
  for (const { commit, authorName, authorEmail, committerName, committerEmail, signature, aMsg } of range.entries) {
    if (authorName !== expected.authorName || authorEmail !== expected.authorEmail) aFails.push(`anonymous-public commit ${commit} has a non-neutral Author identity`);
    if (committerName !== expected.authorName || committerEmail !== expected.authorEmail) aFails.push(`anonymous-public commit ${commit} has a non-neutral Committer identity`);
    if (signature !== "N") aFails.push(`anonymous-public commit ${commit} carries a signature`);
    if (TRAILER_DENY.test(aMsg ?? "")) aFails.push(`anonymous-public commit ${commit} carries a forbidden personal/provider/private trailer`);
    if (EMAIL_IN_MESSAGE.test(aMsg ?? "")) aFails.push(`anonymous-public commit ${commit} carries an email address in its aMsg`);
    if (PRIVATE_CORRELATION_IN_MESSAGE.test(aMsg ?? "")) aFails.push(`anonymous-public commit ${commit} carries forbidden private correlation metadata`);
    if (PRIVATE_URL_IN_MESSAGE.test(aMsg ?? "")) aFails.push(`anonymous-public commit ${commit} carries a non-canonical URL`);
    if (MACHINE_ABSOLUTE_PATH_IN_MESSAGE.test(aMsg ?? "")) aFails.push(`anonymous-public commit ${commit} carries a machine-specific absolute path`);
    if (SECRET_LIKE_VALUE_IN_MESSAGE.test(aMsg ?? "")) aFails.push(`anonymous-public commit ${commit} carries a credential-shaped value`);
  }
  return aFails;
}

/**
 * Preserve the authorization primitive's primary refusal while also carrying the
 * compatibility diagnostic older operators/tests use for an unpinned v1/v2 policy.
 *
 * `*-TRUST-ANCHOR-MISSING` used to mean that this route was unavailable. Under the
 * machine-provenance TOFU contract, a registered operator key makes the route available,
 * so a proof-less action correctly fails first as `*-RECORD-INCOMPLETE`. The project still
 * has no committed anchor at that instant, though. Naming both facts is truthful provided
 * the latter is explicitly qualified as committed-project metadata rather than the primary
 * authorization verdict. A pinned policy and v3's intentional empty-set posture never get
 * this companion diagnostic.
 */
export function attestationFailureDiagnostic(code, anchorDir) {
  const missingAnchorCode = code === "PUSH-PROOF-RECORD-INCOMPLETE"
    ? "PUSH-PROOF-TRUST-ANCHOR-MISSING"
    : code === "DEPLOY-PROOF-RECORD-INCOMPLETE"
      ? "DEPLOY-PROOF-TRUST-ANCHOR-MISSING"
      : null;
  if (missingAnchorCode === null) return code;

  const policy = readCriticalHumanProofPolicy(anchorDir);
  if (!policy.ok || policy.trustAnchor !== null || policy.trustAnchors !== null) return code;
  return `${code}; ${missingAnchorCode}: no committed project trust anchor exists yet, `
    + "while machine-plane TOFU remains available for a valid first proof";
}

/**
 * A policy waiver and a state record are deliberately different evidence: the
 * former proves that the repository selected the weak global posture, while the
 * latter says which exact action was chat-attributed.  Do not infer one from the
 * other.  In particular, legacy action-local chat retains its historical record
 * shape; only the committed global selector requires this explicit marker.
 */
export function isTrustedGlobalChatWaiver(waiver, kind) {
  return waiver?.waived === true
    && waiver.waiver?.kind === kind
    && waiver.waiver?.mode === "chat-attributed-unattested"
    && waiver.waiver?.source === USER_SOURCE_PATH;
}

export function hasGlobalChatAttribution(record, kind) {
  return record?.humanApproval?.mode === "chat-attributed-unattested"
    && record.humanApproval?.kind === kind;
}

export function globalChatPushApprovalBound(approval, candidate, binding) {
  return hasGlobalChatAttribution(approval, "push")
    && approval?.criticalProofWaiver?.kind === "push"
    && approval.criticalProofWaiver?.mode === "chat-attributed-unattested"
    && approval.criticalProofWaiver?.source === USER_SOURCE_PATH
    && approval?.forCommit === candidate.commit
    && approval?.remote === binding.remote
    && approval?.destination === binding.destination;
}

/**
 * The one thing that opens the main boundary: a detached proof, verified here.
 *
 * This runs BEFORE the manifest is read, which is why it is self-contained rather than
 * reusing the later state/candidate plumbing. That eagerness is deliberate and must not
 * be traded away for tidier code: the boundary below applies even to a repository with
 * no manifest and no push gate at all, so deferring it to the gate section would hand
 * every ungoverned checkout a free push to main.
 *
 * Narrower than the boundary it excepts in exactly one respect: a destination that never
 * resolved at all stays refused here, because an attestation names a ref and a `null`
 * destination cannot be matched against it without guessing. That covers `HEAD` (a
 * symbolic ref whose target depends on the checkout) and a bare source
 * `resolveImplicitPushDestination` declined to resolve as a branch (see its own
 * docstring). It does NOT cover an ordinary `git push origin main`: since
 * PHX-WP-GUARDPUSH-REFSPEC-RESOLVE, that resolves its own destination to
 * `refs/heads/main` deterministically (no `remote.<name>.push` override, `main`
 * confirmed as a local branch, no same-named tag) before this runs, so it is admitted on
 * the same footing as the fully-qualified `git push origin main:refs/heads/main` --
 * both need a valid attestation for this exact commit, tree, remote and ref. When
 * resolution genuinely declines instead (a configured `remote.<name>.push`, a same-named
 * local tag, or a source not confirmed as a plain local branch), that stays refused here
 * too, but as a NAMED, distinct predicate (`PUSH-PROOF-DESTINATION-UNRESOLVED`) rather than
 * rendering identically to an attestation that was actually checked and failed
 * (NVA-N-PUSHDIAG) -- this boundary still does not guess at a destination it never
 * observed, it just says so plainly instead of collapsing into "no such proof verified".
 *
 * Failure of any kind — no state, no anchor, unreadable candidate — is not an exception.
 *
 * @returns {{authorized: boolean, code: string}} `code` is always a typed predicate name,
 * never free text — see the call site for how (and how NOT) it is rendered into the
 * operator-visible message. Every code below is either produced by `authorizeRecordedPush`
 * itself (`../lib/critical-action-authorization.mjs`, already documented and pinned there)
 * or, for a failure that never reached that call, one of this function's own local codes:
 * `PUSH-PROOF-BINDING-INVALID`, `PUSH-PROOF-DESTINATION-UNRESOLVED`,
 * `PUSH-PROOF-DESTINATION-MISMATCH`, `PUSH-PROOF-COMMIT-UNRESOLVED`,
 * `PUSH-PROOF-TREE-UNREADABLE`, `PUSH-PROOF-STATE-UNREADABLE`, or `PUSH-PROOF-WAIVED`
 * (the ADR-0056 §7 `chat`-mode fallback below, on success).
 */
export function attestedMainPublication(binding, procCtx) {
  if (!binding.ok || typeof binding.remote !== "string") return { authorized: false, code: "PUSH-PROOF-BINDING-INVALID" };
  if (binding.destination === null) return { authorized: false, code: "PUSH-PROOF-DESTINATION-UNRESOLVED" };
  if (binding.destination !== "refs/heads/main") return { authorized: false, code: "PUSH-PROOF-DESTINATION-MISMATCH" };
  const commit = resolveSourceCommit(binding, procCtx);
  if (commit === null) return { authorized: false, code: "PUSH-PROOF-COMMIT-UNRESOLVED" };
  const tree = spawnSync("git", ["-C", binding.projectDir, "rev-parse", `${commit}^{tree}`], { env: procCtx?.env, encoding: "utf8", timeout: 5000 });
  if (tree.status !== 0 || !/^[0-9a-f]{40,64}$/i.test(tree.stdout?.trim() ?? "")) return { authorized: false, code: "PUSH-PROOF-TREE-UNREADABLE" };
  let state;
  try {
    state = JSON.parse(readFileSync(join(binding.projectDir, projectStateRelPath(binding.projectDir)), "utf8"));
  } catch {
    return { authorized: false, code: "PUSH-PROOF-STATE-UNREADABLE" };
  }
  // D206: the approval and its consumption entry live in the private store under the git common
  // directory (the tracked record is only the legacy fallback); every approval read goes through it. ADR-0077 D2: the
  // record read is the one approved for this push's own remote and destination, not merely the newest.
  state = withPushApprovalForDestination(state, binding.projectDir, binding.remote, binding.destination);
  // The anchor comes from the GOVERNED session, never from the repository the command
  // named. T6 Critic F1: `<root>/sub/project/critical-human-proof.json` is not a
  // gate-strength path, so reading the anchor from the push target let an agent mint
  // its own. PG12s13 exited 0 before this line existed.
  const anchorDir = fallbackProjectDir(procCtx);
  const candidate = { commit, tree: tree.stdout.trim() };
  const waiver = criticalProofWaiverFor(anchorDir, "push");
  // The committed global chat selector resolves before any policy/anchor
  // verification.  Calling the signature verifier first would make this weak,
  // explicitly key-free route depend on the very anchor it is meant to bypass.
  if (isTrustedGlobalChatWaiver(waiver, "push")) {
    const approval = state?.pushApproval?.lastApproved;
    return globalChatPushApprovalBound(approval, candidate, binding)
      ? { authorized: true, code: "PUSH-PROOF-WAIVED" }
      : { authorized: false, code: "PUSH-PROOF-CHAT-ATTRIBUTION-MISSING" };
  }
  const attested = authorizeRecordedPush({
    projectDir: binding.projectDir,
    anchorDir,
    state,
    candidate,
    remote: binding.remote,
    destination: binding.destination,
    now: new Date().toISOString(),
  });
  if (attested.authorized === true) return { authorized: true, code: attested.code };
  // C70 X: a refusal of the accepted-candidate follow-up predicate keeps its typed code and says the exact-commit rule applies (chat mode below stays exact-commit).
  const refusedCode = `${attested.code}${followUpRefusalSuffix(attested)}`;

  // ADR-0056 §7: "every session must be able to push, on every branch and on main, when the
  // human clears it -- by signature or by chat, depending on the config." The Ed25519 lane
  // above is `signature` mode's clearance; `chat` mode clears the SAME boundary the same way
  // it already clears the ordinary branch route below -- a commit-bound approval record,
  // attributed rather than cryptographically proved, IF the record itself states it was
  // backed by this waiver. Before this, `chat` mode opened every branch except the one that
  // matters most (2026-08-06 Critic round, F4): this call was the only route into `main` and
  // it consulted no waiver at all.
  if (!waiver.waived) return { authorized: false, code: refusedCode };
  const approval = state?.pushApproval?.lastApproved;
  const waiverBound = approval?.forCommit === candidate.commit
    && approval?.remote === binding.remote
    && approval?.destination === binding.destination
    && approval?.criticalProofWaiver?.kind === "push";
  return waiverBound ? { authorized: true, code: "PUSH-PROOF-WAIVED" } : { authorized: false, code: refusedCode };
}

export function fallbackProjectDir(procCtx) {
  const candidate = (procCtx?.env ?? process.env).CLAUDE_PROJECT_DIR || (procCtx?.cwd ?? process.cwd());
  const result = spawnSync("git", ["-C", candidate, "rev-parse", "--show-toplevel"], {
    env: procCtx?.env,
    encoding: "utf8",
    timeout: 5000,
  });
  return result.status === 0 && result.stdout?.trim() ? result.stdout.trim() : candidate;
}

// ---- Batman E1/E3: typed local publication authority ---------------------------------
//
// This is deliberately a READ-ONLY consumer.  `pipeline-state` is the sole writer
// for the local authorization and records the compact projection below in the normal
// tracked state file.  The full channel state stays in the local State-Writer-managed
// store; this projection contains no endpoint, identity, evidence path, or secret.
//
// A present `state.publication` is an explicit publication mode marker.  It therefore
// changes the default from the ordinary Push-Gate's configurable approval (including
// standing approval) to a closed, one-shot command grammar.  A malformed marker must
// not silently downgrade a delivery attempt into an ordinary push.
const PUBLICATION_PROJECTION_SCHEMA = "pipeline.publication-projection.v1";

const PUBLICATION_AUTHORITY_REFERENCE_SCHEMA = "pipeline.publication-authority-reference.v1";

const PUBLICATION_AUTHORIZATION_SCHEMA = "pipeline.publication-authorization.v1";

const PUBLICATION_CHANNELS = new Set(["private", "neutral-public"]);

const PUBLICATION_ID = /^[A-Za-z0-9._:@/-]{1,200}$/;

const PUBLICATION_OID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

const PUBLICATION_DIGEST = /^[0-9a-f]{64}$/;

const PUBLICATION_DESTINATION = /^refs\/heads\/[A-Za-z0-9._/-]+$/;

function exactObjectKeys(value, keys) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
}

/**
 * Read the minimal public-to-guard projection.  The reader never repairs, consumes,
 * or otherwise mutates state: a successful writer CAS has already consumed the
 * approval before this hook can observe `push-authorized`.
 */
export function readPublicationMode(dir) {
  const statePath = join(dir, projectStateRelPath(dir));
  let raw;
  try {
    raw = readFileSync(statePath, "utf8");
  } catch {
    return { active: false };
  }
  let state;
  try {
    state = JSON.parse(raw);
  } catch {
    // A torn/corrupt State could have lost the only parseable indication that a
    // one-shot publication authorization was live.  Falling through to standing
    // approval would turn that uncertainty into an authorization bypass.
    return { active: true, error: "pipeline State is malformed; publication authority cannot be excluded" };
  }
  if (!Object.hasOwn(state, "publication")) return { active: false };
  const authority = state.publication;
  if (!exactObjectKeys(authority, ["schema", "channels", "authorizedPushes"])
    || authority.schema !== PUBLICATION_PROJECTION_SCHEMA
    || !exactObjectKeys(authority.channels, ["private", "neutral-public"])
    || !Array.isArray(authority.authorizedPushes)) {
    return { active: true, error: "publication authority marker is malformed" };
  }
  return { active: true, channels: authority.channels, authorizations: authority.authorizedPushes };
}

export function publicationReferenceMatches(value, authorization) {
  if (!exactObjectKeys(value, ["schema", "transactionId", "channel", "phase", "candidateOid", "candidateTree", "destinationRef", "projectionRawSha256", "publicationStateSha256", "receiptDigest"])
    || value.schema !== PUBLICATION_AUTHORITY_REFERENCE_SCHEMA
    || value.transactionId !== authorization.transactionId
    || value.channel !== authorization.channel
    || value.phase !== "push-authorized"
    || value.publicationStateSha256 !== authorization.stateDigest
    || !PUBLICATION_OID.test(value.candidateOid ?? "")
    || !PUBLICATION_OID.test(value.candidateTree ?? "")
    || !PUBLICATION_DESTINATION.test(value.destinationRef ?? "")
    || value.destinationRef.includes("..")
    || !PUBLICATION_DIGEST.test(value.projectionRawSha256 ?? "")
    || value.receiptDigest !== null) return false;
  return authorization.command[4] === `${value.candidateOid}:${value.destinationRef}`;
}

export function validatePublicationAuthorization(value) {
  if (!exactObjectKeys(value, ["schema", "channel", "transactionId", "revision", "stateDigest", "command", "authorization", "status"])
    || value.schema !== PUBLICATION_AUTHORIZATION_SCHEMA
    || !PUBLICATION_CHANNELS.has(value.channel)
    || !PUBLICATION_ID.test(value.transactionId ?? "")
    || !Number.isInteger(value.revision) || value.revision < 2
    || !PUBLICATION_DIGEST.test(value.stateDigest ?? "")
    || value.status !== "push-authorized") {
    return { ok: false, reason: "typed authorization shape is invalid" };
  }
  if (!Array.isArray(value.command) || value.command.length !== 5
    || value.command[0] !== "git" || value.command[1] !== "push"
    || value.command[2] !== "--porcelain"
    || !PUBLICATION_ID.test(value.command[3] ?? "")) {
    return { ok: false, reason: "typed authorization command is invalid" };
  }
  const refspec = value.command[4];
  const match = /^([0-9a-f]{40}|[0-9a-f]{64}):(refs\/heads\/[A-Za-z0-9._/-]+)$/.exec(refspec ?? "");
  if (!match || !PUBLICATION_OID.test(match[1]) || !PUBLICATION_DESTINATION.test(match[2]) || match[2].includes("..")) {
    return { ok: false, reason: "typed authorization refspec is invalid" };
  }
  if (!exactObjectKeys(value.authorization, ["approvalId", "consumedAt", "tupleDigest"])
    || !PUBLICATION_ID.test(value.authorization.approvalId ?? "")
    || !Number.isSafeInteger(value.authorization.consumedAt)
    || !PUBLICATION_DIGEST.test(value.authorization.tupleDigest ?? "")) {
    return { ok: false, reason: "typed authorization consumption is invalid" };
  }
  return { ok: true };
}

/** Return the semantic argv of the sole accepted publication push grammar. */
export function publicationCommandFromInvocation(rawCmd, binding) {
  if (!binding?.ok) return { ok: false, reason: binding?.reason ?? "push target is not unambiguous" };
  const tokens = tokenizeArgv(rawCmd);
  let index = 1;
  if (tokens[0] !== "git") return { ok: false, reason: "publication push must invoke lowercase git directly" };
  if (tokens[index] === "-C") {
    if (!tokens[index + 1]) return { ok: false, reason: "publication git -C lacks its bound root" };
    index += 2;
  }
  const actual = [tokens[0], ...tokens.slice(index)];
  if (actual.length !== 5 || actual[1] !== "push" || actual[2] !== "--porcelain") {
    return { ok: false, reason: "publication push must be exactly git [-C <bound-root>] push --porcelain <remote> <candidate>:<full-ref>" };
  }
  if (actual[3] !== binding.remote || actual[4] !== binding.refspec) {
    return { ok: false, reason: "publication push parser binding drift" };
  }
  return { ok: true, command: actual };
}

// =====================================================================================
// DEPLOY BRANCH helpers. Pure/defensive helpers first, `runDeployBranch` (the entry
// point) last -- all `function` declarations, hoisted, order-independent.
// =====================================================================================

export const TAG_REF_PREFIX = "refs/tags/";

export const HEAD_REF_PREFIX = "refs/heads/";

/** A trigger pattern counts as a "tag pattern" iff it targets refs/tags/ (bare-push rule). Every other pattern is treated as a "branch pattern" (conservative: the manifest allows arbitrary strings). */
export function isTagPattern(pattern) {
  return typeof pattern === "string" && pattern.startsWith(TAG_REF_PREFIX);
}

/** Dual tag/head expansion for a bare name or an unqualified `src:dst` destination. */
export function dualExpansion(name) {
  return [`${TAG_REF_PREFIX}${name}`, `${HEAD_REF_PREFIX}${name}`];
}

/** Strips a known ref-type prefix for the BARE artifact-identity comparison (exact-string match against `deployApprovals[].forArtifact`). */
export function bareArtifactName(qualifiedOrBare) {
  if (qualifiedOrBare.startsWith(TAG_REF_PREFIX)) return qualifiedOrBare.slice(TAG_REF_PREFIX.length);
  if (qualifiedOrBare.startsWith(HEAD_REF_PREFIX)) return qualifiedOrBare.slice(HEAD_REF_PREFIX.length);
  return qualifiedOrBare;
}

/** Adapter names whose trigger patterns match ANY of a candidate's expansion forms. */
export function matchAdapters(expansions, byAdapter) {
  const matched = [];
  for (const [name, patterns] of byAdapter) {
    if (patterns.some((p) => expansions.some((e) => refMatchesPattern(e, p)))) matched.push(name);
  }
  return matched;
}

export const WHY_NESTED_POSIX_SHELL_RE =
  /(?:^|[\s;&|(`'"/\\])(?:ba|z|da|k|c|fi|tc|a)?sh(?:\.exe)?(?:\s+[^\s;&|]+){0,8}?\s+-[A-Za-z]*c[A-Za-z]*(?![\w-])/iu;

export const WHY_NESTED_WINDOWS_SHELL_RE =
  /(?:^|[\s;&|(`'"/\\])(?:cmd(?:\.exe)?(?:\s+[^\s;&|]+){0,8}?\s+\/[ck]|(?:pwsh|powershell)(?:\.exe)?(?:\s+[^\s;&|]+){0,8}?\s+-c[A-Za-z]*)(?![\w-])/iu;
