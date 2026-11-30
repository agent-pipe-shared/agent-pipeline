// SPDX-License-Identifier: SUL-1.0
// Write-free home of repository discovery (C72 W6-DC2): `discoverRepository` and the helpers only it needs, moved byte-identically out of
// lib/worktree-lifecycle-support.mjs, which re-exports every name. The inspection memo, `runGit` (which drops the memo before any git command
// that is not a known read) and the error class travel together, so there is exactly one memo and one WorktreeLifecycleError.

import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";
import { hasExpectedSpawnStatus, isSuccessfulSpawn } from "./successful-spawn.mjs";
import { GIT_NULL_DEVICE } from "./git-null-device.mjs";

const FIXED_GIT_CONFIG = [
  "-c", `core.hooksPath=${GIT_NULL_DEVICE}`,
  "-c", "commit.gpgSign=false",
  "-c", "tag.gpgSign=false",
  "-c", "core.fsmonitor=false",
  "-c", "credential.helper=",
];

export class WorktreeLifecycleError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "WorktreeLifecycleError";
    this.code = code;
  }
}

export function fail(code, message) {
  throw new WorktreeLifecycleError(code, message);
}

function gitEnvironment(env = process.env) {
  // GIT_CEILING_DIRECTORIES is forwarded when set (AC-260, PO decision D32): it is Git's own documented bound on the
  // upward repository search, so a git-less directory below a ceiling never resolves to a repository above it. It only
  // narrows discovery (Git never excludes the start directory itself); callers that do not set it get the same
  // environment as before.
  const allowed = [
    "PATH", "SystemRoot", "SYSTEMROOT", "WINDIR", "TMP", "TEMP", "TMPDIR",
    "LANG", "LC_ALL", "LC_CTYPE", "GIT_CEILING_DIRECTORIES",
  ];
  const result = {};
  for (const key of allowed) if (typeof env[key] === "string") result[key] = env[key];
  result.GIT_CONFIG_NOSYSTEM = "1";
  result.GIT_CONFIG_GLOBAL = GIT_NULL_DEVICE;
  result.GIT_TERMINAL_PROMPT = "0";
  result.GIT_ASKPASS = process.platform === "win32" ? "" : "/bin/false";
  result.GIT_PAGER = "cat";
  result.GIT_EDITOR = "true";
  result.GIT_SEQUENCE_EDITOR = "true";
  result.LC_ALL = "C";
  return result;
}

export function runGit(cwd, args, options = {}) {
  const spawn = options.spawn ?? spawnSync;
  // C71-I2: anything run here that is not a known read may change the repository; the inspection memo is dropped before it runs.
  if (!(READ_ONLY_GIT_COMMANDS.has(args[0]) || (args[0] === "worktree" && args[1] === "list"))) repositoryInspectionMemo.clear();
  const result = spawn("git", [...FIXED_GIT_CONFIG, ...args], {
    cwd,
    env: gitEnvironment(options.env),
    encoding: options.encoding ?? "utf8",
    maxBuffer: options.maxBuffer ?? 16 * 1024 * 1024,
    shell: false,
    // Forwarded so `discoverRepository(...)` callers (PHX-2, external-push-ledger.mjs's two
    // integration points) can bound their git spawns -- undefined/absent stays a no-op, so no
    // existing caller that never passed a timeout changes behavior (spawnSync's own default).
    ...(options.timeout !== undefined ? { timeout: options.timeout } : {}),
  });
  if (isSuccessfulSpawn(result)) return result;
  // `symbolic-ref -q HEAD` is the sole caller that expects a nonzero typed
  // outcome: status 1 means detached HEAD. Keep that protocol narrow rather
  // than turning every numeric Git failure into a successful observation.
  if (options.allowNonzero && hasExpectedSpawnStatus(result, [0, 1])) return result;
  if (result?.error) fail("WT-GIT-SPAWN", `git could not start: ${result.error.message}`);
  const detail = String(result.stderr || result.stdout || "").trim().slice(0, 500);
  fail("WT-GIT-FAILED", `git ${args[0] || "command"} failed (${result.status})${detail ? `: ${detail}` : ""}`);
}

export function gitText(cwd, args, options = {}) {
  return String(runGit(cwd, args, options).stdout).trim();
}

export function isInside(root, target) {
  const rel = relative(root, target);
  return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel));
}

export function assertExistingDirectoryPhysical(path, label) {
  const entry = lstatSync(path);
  if (entry.isSymbolicLink() || !entry.isDirectory()) fail("WT-PATH-TYPE", `${label} must be a non-symlink directory`);
  const physical = realpathSync(path);
  if (physical !== resolve(path)) fail("WT-PATH-ALIAS", `${label} must be addressed by its physical path`);
  return physical;
}

export function parseWorktreePorcelain(raw) {
  const records = [];
  let current = null;
  for (const field of String(raw).split("\0")) {
    if (field === "") {
      if (current) records.push(current);
      current = null;
      continue;
    }
    const split = field.indexOf(" ");
    const key = split === -1 ? field : field.slice(0, split);
    const value = split === -1 ? true : field.slice(split + 1);
    if (key === "worktree") {
      if (current) records.push(current);
      current = { path: value };
    } else {
      if (!current) fail("WT-WORKTREE-LIST", "worktree porcelain contains a field before worktree");
      current[key] = value;
    }
  }
  if (current) records.push(current);
  return records;
}

// C71-I2 (ADR-0127 Decision 1): a hook process inspected the repository dozens of times (three git spawns each). The inspection is answered from a
// per-process memo keyed by the physical start path and the ceiling directories, and the memo is DROPPED, never served, when: (1) the caller asks
// for `options.fresh === true` or injects its own `spawn`/`env`; (2) this process runs through `runGit` a git command that is not on the read-only
// list (worktree add/remove/prune/move/repair, checkout, commit, config write: anything not shown to be a read); (3) a file git reads for the answer
// differs from what the memo saw (the HEADs and refs they name, the packed refs, the linked-worktree entries and their directory, the config, the
// identity of every listed path, the `.git`/`HEAD` entries from the start up to the primary root); a change by ANOTHER process or a registry heal
// that changed the worktree set is seen this way; (4) anything is unreadable or unexpected (fail closed: inspect again). The caller gets a copy.
const repositoryInspectionMemo = new Map(), REPOSITORY_INSPECTION_LIMIT = 64;
const READ_ONLY_GIT_COMMANDS = new Set(["rev-parse", "status", "cat-file", "show", "ls-files", "ls-tree", "diff", "log", "for-each-ref", "merge-base", "show-ref", "rev-list", "describe"]);
export function forgetRepositoryInspections() { repositoryInspectionMemo.clear(); }
function inspectionEntryIdentity(path) {
  try {
    const info = lstatSync(path, { bigint: true });
    return `${info.dev}:${info.ino}:${info.mtimeNs}:${info.size}:${info.isDirectory() ? "d" : info.isFile() ? "f" : info.isSymbolicLink() ? "l" : "o"}`;
  } catch { return "-"; }
}
const inspectionFileText = (path) => { try { return readFileSync(path, "utf8"); } catch { return null; } };

// The text a repository inspection depends on, or null when it cannot be witnessed (nothing is memoized then).
function repositoryInspectionWitness(start, repo) {
  if (!isInside(repo.primaryRoot, start)) return null;
  const rows = [];
  for (let directory = start; ; directory = dirname(directory)) {
    rows.push(`${inspectionEntryIdentity(directory)}|${inspectionEntryIdentity(join(directory, ".git"))}|${inspectionEntryIdentity(join(directory, "HEAD"))}`);
    if (directory === repo.primaryRoot || dirname(directory) === directory) break;
  }
  const headFiles = [join(repo.commonDir, "HEAD")], linkedDirectory = join(repo.commonDir, "worktrees");
  rows.push(...["config", "packed-refs", "worktrees"].map((name) => `${name}:${inspectionEntryIdentity(join(repo.commonDir, name))}`));
  let linked = [];
  try { linked = readdirSync(linkedDirectory).sort(); } catch (error) { if (error?.code !== "ENOENT") return null; }
  for (const name of linked) {
    headFiles.push(join(linkedDirectory, name, "HEAD"));
    for (const file of ["gitdir", "commondir", "locked"]) rows.push(`${name}/${file}:${inspectionFileText(join(linkedDirectory, name, file)) ?? "-"}`);
  }
  for (const file of headFiles) {
    const text = inspectionFileText(file), named = /^ref: (refs\/[^\r\n]+)\s*$/u.exec(text ?? "");
    if (text === null) return null;
    rows.push(`${file}:${text}`);
    if (named) rows.push(`${named[1]}:${inspectionFileText(join(repo.commonDir, named[1])) ?? "-"}`);
  }
  for (const entry of repo.worktrees) rows.push(`path:${entry.path}:${inspectionEntryIdentity(entry.path)}`);
  return rows.join("\n");
}

const copyRepositoryInspection = (repo) => ({ ...repo, worktrees: repo.worktrees.map((entry) => ({ ...entry })) });

function memoizedRepositoryInspection(key, start) {
  const memo = repositoryInspectionMemo.get(key);
  if (!memo) return null;
  try {
    assertExistingDirectoryPhysical(memo.repo.commonDir, "git common directory");
    assertExistingDirectoryPhysical(memo.repo.primaryRoot, "primary checkout");
    if (repositoryInspectionWitness(start, memo.repo) === memo.witness) return copyRepositoryInspection(memo.repo);
  } catch { /* dropped below; the full inspection decides */ }
  repositoryInspectionMemo.delete(key);
  return null;
}

export function discoverRepository(startPath, options = {}) {
  const start = assertExistingDirectoryPhysical(startPath, "repository path");
  const memoizable = options.spawn === undefined && options.env === undefined, key = `${start}\0${process.env.GIT_CEILING_DIRECTORIES ?? ""}`;
  if (memoizable && options.fresh !== true) { const known = memoizedRepositoryInspection(key, start); if (known) return known; }
  const repo = inspectRepository(start, options);
  if (memoizable) {
    let witness = null;
    try { witness = repositoryInspectionWitness(start, repo); } catch { witness = null; }
    if (witness === null) repositoryInspectionMemo.delete(key);
    else {
      if (repositoryInspectionMemo.size >= REPOSITORY_INSPECTION_LIMIT) repositoryInspectionMemo.delete(repositoryInspectionMemo.keys().next().value);
      repositoryInspectionMemo.set(key, { repo: copyRepositoryInspection(repo), witness });
    }
  }
  return repo;
}

function inspectRepository(start, options) {
  const commonRaw = gitText(start, ["rev-parse", "--path-format=absolute", "--git-common-dir"], options);
  const commonDir = realpathSync(commonRaw);
  if (basename(commonDir) !== ".git") fail("WT-GIT-COMMON-DIR", "primary checkout must have a physical .git common directory");
  const primaryRoot = assertExistingDirectoryPhysical(dirname(commonDir), "primary checkout");
  // Git for Windows emits forward slashes in porcelain even when Node's
  // resolved/physical paths use backslashes. Canonicalize every row at this
  // boundary so all consumers compare paths in the host's native form.
  const records = parseWorktreePorcelain(runGit(start, ["worktree", "list", "--porcelain", "-z"], options).stdout)
    .map((entry) => {
      const nativePath = resolve(entry.path);
      return { ...entry, path: existsSync(nativePath) ? realpathSync(nativePath) : nativePath };
    });
  const primaryRecord = records.find((entry) => {
    try { return realpathSync(entry.path) === primaryRoot; } catch { return false; }
  });
  if (!primaryRecord) fail("WT-PRIMARY-MISSING", "Git did not report the physical primary checkout");
  return {
    start,
    primaryRoot,
    commonDir,
    objectFormat: gitText(start, ["rev-parse", "--show-object-format"], options),
    worktrees: records,
  };
}
