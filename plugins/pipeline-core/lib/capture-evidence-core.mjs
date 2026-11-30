// SPDX-License-Identifier: SUL-1.0
/**
 * capture-evidence-core.mjs -- host-path redaction, the residual host-path backstop, the evidence artifact writers and the evidence command launcher. Moved here byte-identically from scripts/capture-evidence.mjs (candidate 33, layering slice C33-L3PB1) so that lib files no longer import a script. The script imports from this file, re-exports every name it exported before and keeps its CLI.
 */
import { linkSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { dirname, resolve, win32 } from "node:path";
import { spawnSync } from "node:child_process";

export const REPO_ROOT_PLACEHOLDER = "<repo-root>";
export const HOME_PLACEHOLDER = "<home>";
export const HOST_PATH_PLACEHOLDER = "<host-path>";
// No default bound here: a core call without timeoutMs stays unbounded. The Goldfish-facing CLI
// (scripts/capture-evidence.mjs) applies its own 600 s default.

/** Resolve the Git repository root for `cwd` via `git rev-parse --show-toplevel`. Throws --
 * never guesses -- when `cwd` is not inside a Git working tree. */
export function findRepoRoot(cwd = process.cwd()) {
  const result = spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd, encoding: "utf8" });
  if (result.status !== 0 || !result.stdout || !result.stdout.trim()) {
    const detail = result.stderr ? result.stderr.trim() : `git exited ${result.status ?? "unknown"}`;
    throw new Error(`capture-evidence: could not determine the repository root via \`git rev-parse --show-toplevel\` (${detail}).`);
  }
  return result.stdout.trim();
}

function replaceAll(text, needle, replacement) {
  if (!needle) return text;
  return text.split(needle).join(replacement);
}

/**
 * Redact `repoRoot` (plain-path and `file://`-prefixed occurrences alike) and, separately,
 * `homeDir` occurrences that survive that first pass (i.e. outside the repository path).
 *
 * BOUNDED CLAIM, not a general one: a `file://` URL contains the repo-root string as a plain
 * substring after its scheme only when the path itself needs no percent-encoding. A path
 * containing a character a URL must encode (a space becomes `%20`, for example -- and this
 * repository is stated to run on two machines with different local paths, so this is not a
 * hypothetical) breaks that substring match, and the literal `repoRoot`/`homeDir` replace below
 * silently fails to find it. `findResidualHostPath` below exists precisely because this function
 * cannot be trusted to be complete on its own -- it is the fail-closed backstop, not this pass.
 */
export function redactText(text, repoRoot, homeDir) {
  if (typeof text !== "string" || text === "") return text;
  let result = replaceAll(text, repoRoot, REPO_ROOT_PLACEHOLDER);
  if (homeDir && homeDir !== repoRoot) {
    result = replaceAll(result, homeDir, HOME_PLACEHOLDER);
  }
  return result;
}

/**
 * Covered shapes (AC-2), each as a literal spelling and a percent-encoded-separator spelling
 * (AC-3 -- catches the case where a path was run through a generic URI-component encoder that
 * percent-encodes `/` and `\` themselves, rather than `pathToFileURL`'s narrower per-character
 * encoding that leaves ordinary separators alone). These shapes are first
 * replaced with `<host-path>` before artifact publication; this detector is
 * then rerun as the fail-closed backstop:
 *
 *   - POSIX user-home path:      /home/<name>/...
 *   - macOS user-home path:      /Users/<name>/...
 *   - WSL Windows-home path:     /mnt/<drive>/Users/<name>/...
 *   - WSL UNC path:              \\\\wsl.localhost\\<distro>\\home\\<name>\\...
 *   - Windows network UNC path:  \\\\<server>\\<share>\\...
 *   - Windows drive-letter path: C:\...  and the C:/... forward-slash spelling
 *
 * The word-boundary lookbehind on both drive-letter patterns exists to avoid a false positive on
 * the "e:/" tail of an ordinary URL scheme like `file://` (a real false positive found empirically
 * against this file's own existing test fixtures). For the percent-encoded drive-letter pattern
 * specifically (NVA-B-REDFIX-1 F4), a plain word-character lookbehind alone made a REAL shape
 * unreachable: in a fully percent-encoded file URL (`file://%2FC%3A%2F...`), the drive letter is
 * legitimately preceded by the trailing `F` of the encoded path separator `%2F`, which the plain
 * lookbehind excluded identically to an ordinary mid-word letter. The pattern below therefore also
 * permits a match immediately after `%2F`/`%5C` (the encoded `/` and `\` separators) while still
 * excluding an ordinary mid-word letter -- see `capture-evidence.test.mjs` for both the
 * false-negative repro this replaces and the false-positive guard it must not reopen.
 */
const RESIDUAL_HOST_PATH_PATTERNS = Object.freeze([
  // These must precede the shorter `/Users/` and drive-like suffix patterns. Redacting a suffix
  // first would leave a host-specific `/mnt/<drive>` or WSL distribution prefix behind.
  { name: "wsl-windows-home", regex: /\/mnt\/[A-Za-z]\/Users\/[^\s"'<>]+/gu },
  { name: "wsl-windows-home-percent-encoded", regex: /%2[fF]mnt%2[fF][A-Za-z]%2[fF]Users%2[fF][^\s"'<>]*/gu },
  { name: "wsl-unc", regex: /\\\\wsl(?:\.localhost|\$)\\[^\s\\"'<>]+(?:\\[^\s"'<>]+)?/giu },
  { name: "wsl-unc-percent-encoded", regex: /(?:%5[cC]){2}wsl(?:%2[eE]localhost|%24)%5[cC][^\s%"'<>]+(?:%5[cC][^\s"'<>]*)?/giu },
  { name: "windows-unc", regex: /\\\\[A-Za-z0-9._-]+\\[^\s\\"'<>]+(?:\\[^\s"'<>]+)?/gu },
  { name: "windows-unc-percent-encoded", regex: /(?:%5[cC]){2}[A-Za-z0-9._-]+%5[cC][^\s%"'<>]+(?:%5[cC][^\s"'<>]*)?/gu },
  { name: "posix-home", regex: /\/home\/[^\s"'<>]+/gu },
  { name: "posix-home-percent-encoded", regex: /%2[fF]home%2[fF][^\s"'<>]*/gu },
  { name: "macos-home", regex: /\/Users\/[^\s"'<>]+/gu },
  { name: "macos-home-percent-encoded", regex: /%2[fF]Users%2[fF][^\s"'<>]*/gu },
  // Excludes a drive letter immediately preceded by another letter/digit/underscore/percent so
  // this does not fire on the "e:/" tail of an ordinary URL scheme like "file://" or "https://"
  // (a real false positive found empirically against this file's own existing test fixtures).
  { name: "windows-drive-letter", regex: /(?<![A-Za-z0-9_%])[A-Za-z]:[\\/][^\s"'<>]*/gu },
  // See the doc comment above: also permits the match right after an encoded `/` or `\`
  // separator (`%2F`/`%5C`), which a plain word-character lookbehind alone silently excluded.
  { name: "windows-drive-letter-percent-encoded", regex: /(?:(?<![A-Za-z0-9_%])|(?<=%2[fF])|(?<=%5[cC]))[A-Za-z]%3[aA][%\\/][^\s"'<>]*/gu },
]);

/**
 * Scan `text` for the earliest (lowest character-offset) surviving absolute host path among the
 * covered shapes. Returns `{ name, offset }` for the first match found, or `null` when none
 * survive. Deliberately returns only the pattern's NAME and OFFSET, never the matched substring
 * itself: callers use this for a final refusal check, and a diagnostic carrying the matched path
 * would reproduce the exact defect this tool exists to prevent, one layer up.
 */
export function findResidualHostPath(text) {
  let earliest = null;
  for (const { name, regex } of RESIDUAL_HOST_PATH_PATTERNS) {
    regex.lastIndex = 0;
    const match = regex.exec(text);
    if (match && (earliest === null || match.index < earliest.offset)) {
      earliest = { name, offset: match.index };
    }
  }
  return earliest;
}

/**
 * Replace every residual host-path shape with one stable placeholder. This is
 * the safe recovery path for captured command output: a test reporter can
 * legitimately echo a synthetic Windows/POSIX fixture, while a real stack
 * trace can expose an unrelated checkout. Both are untrusted text and both are
 * made non-sensitive before any artifact write. The detector still runs after
 * this pass as a fail-closed proof that no covered shape survived.
 */
export function redactResidualHostPaths(text) {
  if (typeof text !== "string" || text === "") return text;
  let redacted = text;
  for (const { regex } of RESIDUAL_HOST_PATH_PATTERNS) {
    regex.lastIndex = 0;
    redacted = redacted.replace(regex, HOST_PATH_PLACEHOLDER);
  }
  return redacted;
}

function quoteIfNeeded(token) {
  return /\s/u.test(token) ? JSON.stringify(token) : token;
}

function readGit(cwd, args) {
  try {
    const result = spawnSync("git", args, { cwd, encoding: "utf8" });
    if (result.error || result.status !== 0 || typeof result.stdout !== "string") return null;
    return result.stdout;
  } catch {
    return null;
  }
}

/**
 * Best-effort, read-only identity of the checkout the command runs in. Never throws: any Git
 * failure (including a cwd outside a repository) yields `unavailable` for that field.
 */
export function readHeadIdentity(cwd) {
  const oid = /^[0-9a-f]{40}$/u;
  const head = (readGit(cwd, ["rev-parse", "HEAD"]) ?? "").trim();
  const tree = (readGit(cwd, ["rev-parse", "HEAD^{tree}"]) ?? "").trim();
  const porcelain = readGit(cwd, ["status", "--porcelain"]);
  return Object.freeze({
    head: oid.test(head) ? head : "unavailable",
    tree: oid.test(tree) ? tree : "unavailable",
    dirty: porcelain === null ? "unavailable" : String(porcelain !== ""),
  });
}

export function formatArtifact({ command, label, exitCode, stdout, stderr, identity = null }) {
  // The identity lines are written only when the caller supplies an identity (captureEvidence
  // always does); a direct formatArtifact call without one keeps the original three-line header.
  const identityLines = identity ? `head: ${identity.head}\ntree: ${identity.tree}\ndirty: ${identity.dirty}\n` : "";
  return `command: ${command}\nlabel: ${label}\nexitCode: ${exitCode}\n${identityLines}--- stdout ---\n${stdout ?? ""}\n--- stderr ---\n${stderr ?? ""}`;
}

/**
 * Resolve one clean Git candidate for machine-readable review evidence.  Text
 * captures deliberately remain usable outside a repository; JSON captures are
 * different: their purpose is to let a Critic bind a focused check to one
 * immutable candidate without manufacturing a broad Verify record.
 */
export function cleanCandidateIdentity(cwd) {
  const commit = spawnSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8" });
  const tree = spawnSync("git", ["rev-parse", "HEAD^{tree}"], { cwd, encoding: "utf8" });
  const porcelain = spawnSync("git", ["status", "--porcelain=v1"], { cwd, encoding: "utf8" });
  if (commit.status !== 0 || tree.status !== 0 || porcelain.status !== 0
    || !commit.stdout.trim() || !tree.stdout.trim()) {
    throw new Error("capture-evidence: JSON evidence requires a Git candidate identity.");
  }
  if (porcelain.stdout !== "") {
    throw new Error("capture-evidence: JSON evidence requires a clean worktree.");
  }
  return Object.freeze({ commit: commit.stdout.trim(), tree: tree.stdout.trim() });
}

export function formatJsonArtifact({ command, label, exitCode, stdout, stderr, candidate }) {
  return JSON.stringify({
    schema: "pipeline.command-evidence.v1",
    label,
    command,
    exitCode,
    stdout: stdout ?? "",
    stderr: stderr ?? "",
    candidate,
  }, null, 2) + "\n";
}

function existingCaptureArtifact(text, format) {
  if (format === "json") {
    try {
      const value = JSON.parse(text);
      return value?.schema === "pipeline.command-evidence.v1"
        && typeof value.command === "string" && typeof value.label === "string"
        && Number.isInteger(value.exitCode) && typeof value.stdout === "string"
        && typeof value.stderr === "string" && typeof value.candidate?.commit === "string"
        && typeof value.candidate?.tree === "string";
    } catch { return false; }
  }
  // The text format predates a schema field. Its complete fixed header and section markers
  // identify this writer. Unknown or partial bytes are retained for explicit recovery.
  return /^command: [^\n]+\nlabel: [^\n]+\nexitCode: \d+\n(?:head: (?:[0-9a-f]{40}|unavailable)\ntree: (?:[0-9a-f]{40}|unavailable)\ndirty: (?:true|false|unavailable)\n)?--- stdout ---\n[\s\S]*\n--- stderr ---\n[\s\S]*$/u.test(text);
}

function ensurePhysicalOutputDirectory(parent) {
  const paths = [];
  for (let path = parent; ; path = dirname(path)) {
    paths.push(path);
    if (dirname(path) === path) break;
  }
  for (const path of paths.reverse()) {
    let stat;
    try { stat = lstatSync(path); }
    catch (error) {
      if (error?.code !== "ENOENT") throw error;
      mkdirSync(path);
      stat = lstatSync(path);
    }
    if (!stat.isDirectory() && !stat.isSymbolicLink()) {
      const error = new Error(`ENOTDIR: not a directory, mkdir '${parent}'`);
      error.code = "ENOTDIR";
      throw error;
    }
    if (stat.isSymbolicLink() || realpathSync(path) !== path) {
      throw new Error("EVIDENCE-OUTPUT-OWNERSHIP: symlinked or non-directory output path");
    }
  }
}

/** Publish under a cooperating-writer lock. A same-writer rerun replaces one complete file
 * atomically; a first publication uses a no-clobber hard link. This cannot control other tools
 * writing the path, so it makes no global arbitrary-writer guarantee. */
function publishCaptureArtifact(out, artifactText, format) {
  const parent = dirname(out);
  ensurePhysicalOutputDirectory(parent);
  const lock = `${out}.capture-evidence.lock`;
  try { writeFileSync(lock, "capture-evidence publication\n", { flag: "wx", mode: 0o600 }); }
  catch (error) {
    if (error?.code === "EEXIST") throw new Error("EVIDENCE-OUTPUT-LOCKED: competing publication or stale lock; retain this path and choose a fresh --out path for a new immutable record");
    throw error;
  }
  const temporary = `${out}.capture-evidence-${randomUUID()}.tmp`;
  try {
    let prior = null;
    try { prior = lstatSync(out); }
    catch (error) { if (error?.code !== "ENOENT") throw error; }
    if (prior && (!prior.isFile() || prior.isSymbolicLink() || prior.nlink !== 1 || !existingCaptureArtifact(readFileSync(out, "utf8"), format))) {
      throw new Error("EVIDENCE-OUTPUT-OWNERSHIP: existing output is foreign, linked, or incomplete");
    }
    writeFileSync(temporary, artifactText, { flag: "wx", mode: 0o600 });
    if (prior) renameSync(temporary, out);
    else { linkSync(temporary, out); unlinkSync(temporary); }
  } finally {
    try { unlinkSync(temporary); } catch (error) { if (error?.code !== "ENOENT") throw error; }
    unlinkSync(lock);
  }
}

const WINDOWS_NPM_LAUNCH_PREFIX = "CAPTURE-EVIDENCE-WINDOWS-";
const WINDOWS_NPM_DEFAULT_PATHEXT = ".COM;.EXE;.BAT;.CMD";
const WINDOWS_NPM_BATCH_UNSUPPORTED = /[\0\r\n"%!^&|<>()]/u;
const WINDOWS_NPM_MAX_COMMAND_CHARS = 8191;

function windowsNpmLaunchError(suffix) {
  const code = `${WINDOWS_NPM_LAUNCH_PREFIX}${suffix}`;
  const error = new Error(code);
  error.code = code;
  return error;
}

function windowsNpmSelector(value) {
  if (typeof value !== "string") return null;
  const hasPath = /[\\/]/u.test(value);
  if (!hasPath && ["npm", "npm.cmd"].includes(value.toLowerCase())) return value.toLowerCase();
  return hasPath && win32.basename(value).toLowerCase() === "npm.cmd" ? "explicit" : null;
}

function windowsNpmEnvironmentValue(environment, name) {
  if (environment === null || typeof environment !== "object" || Array.isArray(environment)) {
    throw windowsNpmLaunchError("ENVIRONMENT-UNSUPPORTED");
  }
  const keys = Object.keys(environment).filter((key) => key.toLowerCase() === name.toLowerCase());
  if (keys.length === 0) return undefined;
  const values = keys.map((key) => environment[key]);
  if (values.some((value) => typeof value !== "string") || values.some((value) => value !== values[0])) {
    throw windowsNpmLaunchError("ENVIRONMENT-UNSUPPORTED");
  }
  return values[0];
}

function windowsNpmRegularFile(path, lstatSyncFn, missingCode) {
  let stat;
  try { stat = lstatSyncFn(path); }
  catch (error) {
    if (error?.code === "ENOENT" || error?.code === "ENOTDIR") return null;
    throw windowsNpmLaunchError(missingCode);
  }
  if (!stat.isFile() || stat.isSymbolicLink()) throw windowsNpmLaunchError("NPM-LAUNCHER-UNSUPPORTED");
  return path;
}

function windowsNpmSearchDirectories(cwd, environment) {
  const value = windowsNpmEnvironmentValue(environment, "PATH") ?? "";
  const entries = value.split(";");
  if (entries.length > 256) throw windowsNpmLaunchError("ENVIRONMENT-UNSUPPORTED");
  const result = [cwd];
  for (let entry of entries) {
    if (entry.length > 32768 || /[\0\r\n]/u.test(entry)) throw windowsNpmLaunchError("ENVIRONMENT-UNSUPPORTED");
    if (entry === "") continue;
    if (entry.startsWith('"') && entry.endsWith('"')) entry = entry.slice(1, -1);
    if (entry === "" || entry.includes('"') || /^[A-Za-z]:(?![\\/])/u.test(entry)) throw windowsNpmLaunchError("ENVIRONMENT-UNSUPPORTED");
    result.push(win32.resolve(cwd, entry));
  }
  return result;
}

/**
 * A finite Windows npm adapter, not a general batch/shell launcher. The actual
 * selected npm.cmd is retained; npm-cli.js or a different Node installation is
 * never silently substituted. Unknown interpolation/quoting shapes fail before
 * a child exists. Portable plans do not prove native cmd.exe argument behavior.
 */
export function planEvidenceCommandLaunch(command, {
  cwd = process.cwd(),
  platform = process.platform,
  environment = process.env,
  lstatSyncFn = lstatSync,
} = {}) {
  const direct = { executable: command[0], args: command.slice(1), windowsBatch: false };
  if (platform !== "win32") return direct;
  const selector = windowsNpmSelector(command[0]);
  if (selector === null) return direct;
  if (typeof cwd !== "string" || !win32.isAbsolute(cwd) || win32.parse(cwd).root.length < 2 || /[\0\r\n]/u.test(cwd)) {
    throw windowsNpmLaunchError("CWD-UNSUPPORTED");
  }
  const root = win32.resolve(cwd);
  let launcher = null;
  if (selector === "explicit") {
    if (/^[A-Za-z]:(?![\\/])/u.test(command[0])) throw windowsNpmLaunchError("NPM-LAUNCHER-UNSUPPORTED");
    launcher = windowsNpmRegularFile(win32.resolve(root, command[0]), lstatSyncFn, "NPM-LAUNCHER-UNAVAILABLE");
  } else {
    let extensions = selector === "npm.cmd" ? [""]
      : (windowsNpmEnvironmentValue(environment, "PATHEXT") ?? WINDOWS_NPM_DEFAULT_PATHEXT).split(";");
    if (extensions.length === 0 || extensions.length > 16) throw windowsNpmLaunchError("ENVIRONMENT-UNSUPPORTED");
    if (selector === "npm") {
      // A stock PATHEXT also lists script hosts (.VBS, .JS, ...): well-formed entries outside
      // the four executable extensions are ignored; a malformed entry or none of the four fails closed.
      if (extensions.some((extension) => !/^\.[^\0-\x20\\/:*?"<>|]+$/u.test(extension))) {
        throw windowsNpmLaunchError("ENVIRONMENT-UNSUPPORTED");
      }
      extensions = extensions.filter((extension) => [".COM", ".EXE", ".BAT", ".CMD"].includes(extension.toUpperCase()));
      if (extensions.length === 0) throw windowsNpmLaunchError("ENVIRONMENT-UNSUPPORTED");
    }
    for (const directory of windowsNpmSearchDirectories(root, environment)) {
      for (const extension of extensions) {
        const candidate = win32.join(directory, selector === "npm.cmd" ? "npm.cmd" : `npm${extension}`);
        launcher = windowsNpmRegularFile(candidate, lstatSyncFn, "NPM-LAUNCHER-UNAVAILABLE");
        if (launcher !== null) break;
      }
      if (launcher !== null) break;
    }
  }
  if (launcher === null) throw windowsNpmLaunchError("NPM-LAUNCHER-MISSING");
  const extension = win32.extname(launcher).toLowerCase();
  if ([".exe", ".com"].includes(extension)) return { ...direct, executable: launcher };
  if (extension !== ".cmd") throw windowsNpmLaunchError("NPM-LAUNCHER-UNSUPPORTED");
  const tokens = [launcher, ...direct.args];
  if (tokens.some((token) => typeof token !== "string" || WINDOWS_NPM_BATCH_UNSUPPORTED.test(token))
    || direct.args.some((token) => token.endsWith("\\"))) {
    throw windowsNpmLaunchError("NPM-ARGUMENT-UNSUPPORTED");
  }
  const systemRoot = windowsNpmEnvironmentValue(environment, "SystemRoot");
  if (typeof systemRoot !== "string" || !win32.isAbsolute(systemRoot) || win32.parse(systemRoot).root.length < 2 || /[\0\r\n]/u.test(systemRoot)) {
    throw windowsNpmLaunchError("CMD-UNAVAILABLE");
  }
  const cmd = win32.join(win32.resolve(systemRoot), "System32", "cmd.exe");
  let cmdStat;
  try { cmdStat = lstatSyncFn(cmd); } catch { throw windowsNpmLaunchError("CMD-UNAVAILABLE"); }
  if (!cmdStat.isFile() || cmdStat.isSymbolicLink()) throw windowsNpmLaunchError("CMD-UNAVAILABLE");
  const serialized = `"${tokens.map((token) => `"${token}"`).join(" ")}"`;
  if (serialized.length > WINDOWS_NPM_MAX_COMMAND_CHARS) throw windowsNpmLaunchError("NPM-ARGUMENT-UNSUPPORTED");
  return { executable: cmd, args: ["/d", "/s", "/v:off", "/c", serialized], windowsBatch: true };
}

/** Returns the actual spawn result unchanged; this helper never writes evidence. */
export function spawnEvidenceCommand(command, {
  cwd = process.cwd(),
  maxBuffer = 64 * 1024 * 1024,
  timeoutMs,
  platform = process.platform,
  environment,
  lstatSyncFn = lstatSync,
  spawnSyncFn = spawnSync,
} = {}) {
  if (timeoutMs !== undefined && (!Number.isFinite(timeoutMs) || timeoutMs <= 0)) {
    throw new Error("capture-evidence: timeoutMs must be a positive number");
  }
  // One snapshot is both resolver input and the actual child environment.
  // POSIX and other commands keep their historical implicit environment/options.
  const normalized = platform === "win32" && windowsNpmSelector(command[0]) !== null;
  if (normalized && environment !== undefined && (environment === null || typeof environment !== "object" || Array.isArray(environment))) {
    throw windowsNpmLaunchError("ENVIRONMENT-UNSUPPORTED");
  }
  const childEnvironment = normalized ? Object.freeze({ ...(environment ?? process.env) }) : environment;
  const plan = planEvidenceCommandLaunch(command, { cwd, platform, environment: childEnvironment, lstatSyncFn });
  const options = { cwd, encoding: "utf8", maxBuffer };
  if (timeoutMs !== undefined) {
    options.timeout = timeoutMs;
    options.killSignal = "SIGKILL";
    // Own process group on POSIX so a timeout can end the whole tree, not just the direct child.
    if (platform !== "win32") options.detached = true;
  }
  if (childEnvironment !== undefined) options.env = childEnvironment;
  if (plan.windowsBatch) { options.shell = false; options.windowsVerbatimArguments = true; }
  const result = spawnSyncFn(plan.executable, plan.args, options);
  if (timeoutMs !== undefined && result?.error?.code === "ETIMEDOUT" && Number.isInteger(result.pid) && result.pid > 0) {
    endProcessTree(result.pid, platform, spawnSyncFn);
  }
  return result;
}

/** Best-effort end of the timed-out child's whole tree: process group on POSIX, `taskkill /T /F` on
 * Windows (not proven on a native Windows host by the portable tests). Never throws. */
function endProcessTree(pid, platform, spawnSyncFn) {
  try {
    if (platform === "win32") spawnSyncFn("taskkill", ["/T", "/F", "/PID", String(pid)], { encoding: "utf8", windowsHide: true });
    else process.kill(-pid, "SIGKILL");
  } catch { /* the tree is already gone */ }
}

/**
 * C72 W4-K4 (C8): the message of a wrapped command that never ran. A spawn refused with EPERM or EACCES is the sandbox boundary of the session (it recurred in
 * several Codex workers and was reported as a home-directory problem; the escalated retry works), so it is named as such with the retry.
 */
export function wrappedCommandFailureMessage(error) {
  const base = `capture-evidence: the wrapped command did not run to completion (${error?.message}).`;
  if (error?.code !== "EPERM" && error?.code !== "EACCES") return base;
  return `${base} This is the sandbox boundary of this session, not a home-directory problem: the sandbox refused to start the command. Run the identical capture-evidence command again at the host-authorized boundary (the escalated retry; on Codex the shell call with sandbox_permissions: "require_escalated" and a one-line justification); nothing else changes.`;
}

/**
 * Run `command` (an argv array), capture and redact its stdout/stderr, and write the artifact to
 * `out`. Returns `{ exitCode, out }`; `exitCode` is always the wrapped command's own exit code
 * (0 for a signal-terminated child is never reported -- a killed child reports exit code 1, since
 * "no observed exit code" must never render as green).
 */
export function captureEvidence({
  command,
  label,
  out,
  cwd = process.cwd(),
  repoRoot,
  homeDir = homedir(),
  maxBuffer = 64 * 1024 * 1024,
  timeoutMs,
  format = "text",
}) {
  if (!Array.isArray(command) || command.length === 0) {
    throw new Error("capture-evidence: command must be a non-empty argv array");
  }
  if (!label) throw new Error("capture-evidence: label is required");
  if (!out) throw new Error("capture-evidence: out is required");
  if (!["text", "json"].includes(format)) throw new Error("capture-evidence: format must be text or json");

  const root = repoRoot ?? findRepoRoot(cwd);
  const startedCandidate = format === "json" ? cleanCandidateIdentity(cwd) : null;
  const identity = readHeadIdentity(cwd);
  const result = spawnEvidenceCommand(command, { cwd, maxBuffer, timeoutMs });
  const timedOut = result.error?.code === "ETIMEDOUT";
  if (result.error && !timedOut) {
    // The wrapped command never produced a real exit code -- a spawn failure (e.g. ENOENT), or a
    // `maxBuffer` overflow (Node reports this as an ENOBUFS-shaped `error`, with `status: null`
    // and truncated/absent `stdout`/`stderr`). Writing an artifact in either case would report a
    // plausible-looking exit code and a plausible-looking (but silently truncated) transcript for
    // a run that never actually completed -- the same "confident-wrong evidence" class this tool
    // exists to prevent, just in the other direction. Fail loudly instead: throw, write nothing.
    throw new Error(wrappedCommandFailureMessage(result.error));
  }
  const exitCode = result.status === null ? 1 : result.status;
  const stdout = redactText(result.stdout ?? "", root, homeDir);
  const timeoutNote = timedOut
    ? `\nCAPTURE-TIMEOUT: the command exceeded ${Math.max(1, Math.round(timeoutMs / 1000))}s and its process tree was ended; the output above is partial.`
    : "";
  const stderr = redactText(result.stderr ?? "", root, homeDir) + timeoutNote;
  const commandLine = redactText(command.map(quoteIfNeeded).join(" "), root, homeDir);
  const finishedCandidate = format === "json" ? cleanCandidateIdentity(cwd) : null;
  if (format === "json" && (startedCandidate.commit !== finishedCandidate.commit || startedCandidate.tree !== finishedCandidate.tree)) {
    throw new Error("capture-evidence: JSON evidence candidate changed while the command ran.");
  }
  const assembledArtifact = format === "json"
    ? formatJsonArtifact({ command: commandLine, label, exitCode, stdout, stderr, candidate: startedCandidate })
    : formatArtifact({ command: commandLine, label, exitCode, stdout, stderr, identity });
  const artifactText = redactResidualHostPaths(assembledArtifact);

  // Fail-closed backstop (sibling of the spawn-failure throw above): both exact-root redaction
  // and shape redaction are best-effort string transforms, not a proof. Refuse if a covered
  // shape somehow survives the sanitising pass.
  const residual = findResidualHostPath(artifactText);
  if (residual) {
    throw new Error(
      `capture-evidence: refused to write -- a surviving absolute host path (shape: ${residual.name}) was ` +
        `found in the assembled artifact at character offset ${residual.offset}. No file was written.`,
    );
  }

  // F-E (NVA-B-REDFIX-2): resolve `out` against the CALLER'S `cwd`, not the implicit
  // `process.cwd()` -- `cwd` is an explicit, documented parameter of this function's call shape
  // (spawnSync above already uses it), so a caller whose `cwd` differs from the running process's
  // own directory previously got a silent divergence: the wrapped command ran in `cwd`, but a
  // relative `out` landed relative to `process.cwd()` instead. `resolve(cwd, out)` is a no-op for
  // an already-absolute `out` (every existing call site, including the CLI, passes one), so this
  // only changes behavior for a relative `out` combined with a non-default `cwd`.
  const resolvedOut = resolve(cwd, out);
  publishCaptureArtifact(resolvedOut, artifactText, format);

  return timedOut ? { exitCode, out: resolvedOut, timedOut: true, timeoutMs } : { exitCode, out: resolvedOut };
}
