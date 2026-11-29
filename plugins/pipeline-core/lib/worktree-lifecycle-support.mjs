// SPDX-License-Identifier: SUL-1.0
// Guard module "worktree-lifecycle-support" (layer 0), split out of worktree-lifecycle.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { closeSync, existsSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { uptime } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";
import { assessWindowsPrivatePath, hardenWindowsPrivateDirectory } from "./windows-private-state.mjs";
import { hasExpectedSpawnStatus, isSuccessfulSpawn } from "./successful-spawn.mjs";
import { GIT_NULL_DEVICE } from "./git-null-device.mjs";

export const WORKTREE_RECORD_SCHEMA = "pipeline.worktree-lifecycle.v1";

export const CLEANUP_MANIFEST_SCHEMA = "pipeline.session-cleanup-manifest.v1";

export const CLEANUP_RECEIPT_SCHEMA = "pipeline.session-cleanup-receipt.v1";

export const SESSION_DESCRIPTOR_SCHEMA = "pipeline.session-descriptor.v2";

export const LEGACY_SESSION_DESCRIPTOR_SCHEMA = "pipeline.session-descriptor.v1";

export const SESSION_OWNER_RUNTIME_SCHEMA = "pipeline.session-owner-runtime.v1";

export const SESSION_OWNER_STATUS_SCHEMA = "pipeline.session-owner-status.v1";

export const SESSION_RETIREMENT_STATUS_SCHEMA = "pipeline.session-retirement-status.v1";

export const SESSION_EXTERNAL_RETIREMENT_STATUS_SCHEMA = "pipeline.session-external-retirement-status.v1";

const SAFE_COMPONENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{2,79}$/;

const SAFE_PURPOSE = /^[a-z0-9][a-z0-9-]{1,39}$/;

const OID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

export const SHA256 = /^[0-9a-f]{64}$/;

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

export function canonicalJson(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

export function rawSha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function nowIso(now = new Date()) {
  return now.toISOString();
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

export function ensureSafeId(value, label) {
  if (typeof value !== "string" || !SAFE_ID.test(value)) fail("WT-INVALID-ID", `${label} is not a safe identifier`);
  return value;
}

function safeBranchSegments(branchOrRef) {
  if (typeof branchOrRef !== "string") fail("WT-INVALID-BRANCH", "branch must be a string");
  const branch = branchOrRef.startsWith("refs/heads/") ? branchOrRef.slice("refs/heads/".length) : branchOrRef;
  if (!branch || branch.length > 240 || branch.includes("\\") || branch.includes("\0")) {
    fail("WT-INVALID-BRANCH", "branch is not a bounded slash-separated name");
  }
  const segments = branch.split("/");
  if (segments.some((segment) => !SAFE_COMPONENT.test(segment)
    || segment === "." || segment === ".." || segment.endsWith(".") || segment.endsWith(".lock")
    || segment.includes("..") || segment.includes("@{"))) {
    fail("WT-INVALID-BRANCH", "branch contains an unsafe path component");
  }
  return { branch, fullRef: `refs/heads/${branch}`, segments };
}

function ensureSafePurpose(purpose) {
  if (typeof purpose !== "string" || !SAFE_PURPOSE.test(purpose)) {
    fail("WT-INVALID-PURPOSE", "detached purpose must be a lowercase safe label");
  }
  return purpose;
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

export function assertNoSymlinkComponents(rootPhysical, target) {
  if (!isInside(rootPhysical, target) || target === rootPhysical) fail("WT-OUTSIDE-PRIMARY", "target is outside the physical primary root");
  const rel = relative(rootPhysical, target);
  let cursor = rootPhysical;
  for (const segment of rel.split(sep)) {
    cursor = join(cursor, segment);
    if (!existsSync(cursor)) continue;
    if (lstatSync(cursor).isSymbolicLink()) fail("WT-SYMLINK-PARENT", "target crosses a symlink component");
  }
}

function assertNoCaseFoldCollision(rootPhysical, target) {
  const rel = relative(rootPhysical, target);
  let cursor = rootPhysical;
  for (const segment of rel.split(sep)) {
    if (!existsSync(cursor)) return;
    const matches = readdirSync(cursor).filter((name) => name.toLocaleLowerCase("en-US") === segment.toLocaleLowerCase("en-US"));
    if (matches.some((name) => name !== segment)) fail("WT-CASE-COLLISION", "target has a case-fold path collision");
    cursor = join(cursor, segment);
  }
}

export function makeParentsPhysical(rootPhysical, parent) {
  if (!isInside(rootPhysical, parent)) fail("WT-OUTSIDE-PRIMARY", "parent is outside the primary root");
  const rel = relative(rootPhysical, parent);
  let cursor = rootPhysical;
  for (const segment of rel.split(sep).filter(Boolean)) {
    assertNoCaseFoldCollision(rootPhysical, join(cursor, segment));
    cursor = join(cursor, segment);
    if (!existsSync(cursor)) mkdirSync(cursor, { mode: 0o700 });
    if (lstatSync(cursor).isSymbolicLink() || !lstatSync(cursor).isDirectory()) {
      fail("WT-SYMLINK-PARENT", "target parent is not a physical directory");
    }
  }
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

export function canonicalBranchTarget(primaryRoot, branchOrRef) {
  const root = assertExistingDirectoryPhysical(primaryRoot, "primary checkout");
  const parsed = safeBranchSegments(branchOrRef);
  const target = resolve(root, "branch", ...parsed.segments);
  assertNoSymlinkComponents(root, target);
  assertNoCaseFoldCollision(root, target);
  return { ...parsed, target };
}

export function canonicalDetachedTarget(primaryRoot, purpose, oid) {
  const root = assertExistingDirectoryPhysical(primaryRoot, "primary checkout");
  const label = ensureSafePurpose(purpose);
  if (!OID.test(oid)) fail("WT-INVALID-OID", "detached worktree requires a full lowercase commit OID");
  const target = resolve(root, "branch", "detached", `${label}-${oid.slice(0, 12)}`);
  assertNoSymlinkComponents(root, target);
  assertNoCaseFoldCollision(root, target);
  return { purpose: label, oid, target };
}

/**
 * Directory durability is a hard POSIX flush but is not portably available on
 * native Windows, where opening or fsync-ing a directory handle raises
 * EPERM/EINVAL. The regular-file flush that precedes every call is the hard
 * durability guarantee; parent-directory durability is therefore best-effort on
 * Windows, and its typed-unavailable outcome is not a failure.
 */
function unsupportedDirectoryDurability(error) {
  return process.platform === "win32"
    && (error?.code === "EPERM" || error?.code === "EINVAL"
      || error?.code === "EISDIR" || error?.code === "EACCES"
      || error?.code === "ENOTSUP");
}

export function fsyncDirectory(path) {
  let fd;
  try {
    fd = openSync(path, "r");
  } catch (error) {
    if (unsupportedDirectoryDurability(error)) return;
    throw error;
  }
  try {
    fsyncSync(fd);
  } catch (error) {
    if (unsupportedDirectoryDurability(error)) return;
    throw error;
  } finally {
    closeSync(fd);
  }
}

/**
 * Every component from `existing` (the nearest already-existing ancestor,
 * captured BEFORE the caller's mkdirSync) down through `parent` is covered,
 * whether or not this call created it. A directory this call created is
 * hardened outright, the same discipline as private-boundary.mjs's directory
 * chain. `existing` itself is never assumed to be ours -- it is assessed
 * first -- but unlike the earlier assess-only discipline it is now
 * auto-remediated (hardened) rather than left to fail closed forever when
 * found insecure: hardening only ever tightens an ACL to owner-only, never
 * loosens access or touches contents, so uniform remediation carries no
 * credential-exposure asymmetry between a transient and a long-lived
 * directory (2026-08-18 Triage decision on the pipeline.windows-acl-hardening
 * backlog item). This also closes the item's ancestor-skip gap: `existing` is
 * now assessed/remediated unconditionally, not only when `created.length` is
 * zero -- previously an insecure `existing` was never even looked at once a
 * new directory was created below it. `code` is the caller's own error code.
 */
export function assureWindowsLocalDirectories(existing, parent, code, {
  harden = hardenWindowsPrivateDirectory,
  assess = assessWindowsPrivatePath,
} = {}) {
  const created = [];
  for (let cursor = resolve(parent); cursor !== existing; cursor = dirname(cursor)) created.push(cursor);
  created.reverse();
  for (const directory of created) {
    if (harden(directory).status !== "secure") fail(code, "local state directory Windows assurance is unavailable or insecure");
  }
  if (assess(existing).status !== "secure" && harden(existing).status !== "secure") {
    fail(code, "local state directory Windows assurance is unavailable or insecure");
  }
}

export function writeAtomic(path, bytes, mode = 0o600, { windowsAssurance = true } = {}) {
  const parent = dirname(path);
  let existing = parent;
  while (!existsSync(existing)) existing = dirname(existing);
  if (realpathSync(existing) !== resolve(existing)) fail("WT-LOCAL-SYMLINK", "local state path crosses a symlink");
  const existingBeforeCreate = resolve(existing);
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  if (lstatSync(parent).isSymbolicLink() || realpathSync(parent) !== resolve(parent)) {
    fail("WT-LOCAL-SYMLINK", "local state directory crosses a symlink");
  }
  if (process.platform === "win32" && windowsAssurance) assureWindowsLocalDirectories(existingBeforeCreate, parent, "WT-LOCAL-WINDOWS-ASSURANCE");
  const temporary = join(parent, `.${basename(path)}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`);
  const fd = openSync(temporary, "wx", mode);
  try {
    try {
      writeFileSync(fd, bytes);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temporary, path);
    fsyncDirectory(parent);
  } catch (error) {
    try { unlinkSync(temporary); } catch {}
    throw error;
  }
}

export function ensurePrimaryBranchExclude(repository) {
  const repo = typeof repository === "string" ? discoverRepository(repository) : repository;
  if (realpathSync(join(repo.primaryRoot, ".git")) !== repo.commonDir) {
    fail("WT-PRIMARY-GITDIR", "primary .git directory does not equal the Git common directory");
  }
  const info = join(repo.commonDir, "info");
  if (!existsSync(info)) mkdirSync(info, { mode: 0o700 });
  if (lstatSync(info).isSymbolicLink() || !lstatSync(info).isDirectory()) fail("WT-EXCLUDE-SYMLINK", "Git info directory is not physical");
  const exclude = join(info, "exclude");
  if (existsSync(exclude) && lstatSync(exclude).isSymbolicLink()) fail("WT-EXCLUDE-SYMLINK", "Git exclude file is a symlink");
  const before = existsSync(exclude) ? readFileSync(exclude, "utf8") : "";
  const lines = before.split(/\r?\n/).filter((line, index, all) => !(line === "" && index === all.length - 1));
  const next = [...lines.filter((line) => line !== "/branch/"), "/branch/"];
  const rendered = `${next.join("\n")}\n`;
  // .git/info is Git's own conventional directory, not Pipeline private state; it
  // is never hardened as owned and must not be held to the private-state DACL bar.
  if (rendered !== before) writeAtomic(exclude, rendered, 0o600, { windowsAssurance: false });
  return { path: exclude, changed: rendered !== before, digest: rawSha256(rendered) };
}

export function localRoot(commonDir) {
  return join(commonDir, "agent-pipeline");
}

function worktreeRecordPath(repo, target) {
  const id = rawSha256(Buffer.from(target)).slice(0, 32);
  return join(localRoot(repo.commonDir), "worktrees", `${id}.json`);
}

export function fileIdentity(path) {
  const stat = lstatSync(path);
  return {
    dev: String(stat.dev),
    ino: String(stat.ino),
    mode: stat.mode,
    kind: stat.isDirectory() ? "directory" : stat.isFile() ? "file" : "other",
  };
}

export function sameIdentity(left, right) {
  return left && right && left.dev === right.dev && left.ino === right.ino
    && left.mode === right.mode && left.kind === right.kind;
}

export function publishWorktreeRecord(repo, record) {
  const path = worktreeRecordPath(repo, record.physicalPath);
  writeAtomic(path, canonicalJson(record));
  return { path, record };
}

export function readWorktreeRecords(repo) {
  const dir = join(localRoot(repo.commonDir), "worktrees");
  if (!existsSync(dir)) return [];
  if (lstatSync(dir).isSymbolicLink() || !lstatSync(dir).isDirectory()) fail("WT-REGISTRY-TYPE", "worktree registry is not a physical directory");
  return readdirSync(dir).filter((name) => /^[0-9a-f]{32}\.json$/.test(name)).map((name) => {
    const path = join(dir, name);
    const stat = lstatSync(path);
    const posixModeViolation = process.platform !== "win32" && (stat.mode & 0o077) !== 0;
    const windowsInsecure = process.platform === "win32" && (assessWindowsPrivatePath(path).status !== "secure" || assessWindowsPrivatePath(dir).status !== "secure");
    if (stat.isSymbolicLink() || !stat.isFile() || stat.nlink !== 1 || posixModeViolation || windowsInsecure) {
      fail("WT-REGISTRY-TYPE", "worktree record is not a private single-link regular file");
    }
    const record = JSON.parse(readFileSync(path, "utf8"));
    if (record.schema !== WORKTREE_RECORD_SCHEMA) fail("WT-REGISTRY-SCHEMA", "worktree record schema is invalid");
    return { path, record };
  });
}

export function resolveCommit(repo, value, options = {}) {
  const oid = gitText(repo.primaryRoot, ["rev-parse", "--verify", `${value}^{commit}`], options);
  if (!OID.test(oid)) fail("WT-INVALID-OID", "Git returned a noncanonical commit OID");
  return oid;
}

export function verifyReadyWorktree(repo, target, expected) {
  const physical = assertExistingDirectoryPhysical(target, "created worktree");
  if (physical !== target) fail("WT-PATH-ALIAS", "created worktree path changed physically");
  const oid = gitText(target, ["rev-parse", "HEAD"]);
  if (oid !== expected.oid) fail("WT-OID-MISMATCH", "created worktree has the wrong commit");
  const branch = gitText(target, ["symbolic-ref", "-q", "HEAD"], { allowNonzero: true });
  if ((expected.ref ?? "") !== branch) fail("WT-REF-MISMATCH", "created worktree has the wrong branch state");
  const common = realpathSync(gitText(target, ["rev-parse", "--path-format=absolute", "--git-common-dir"]));
  if (common !== repo.commonDir) fail("WT-COMMON-DIR-MISMATCH", "created worktree has a different Git common directory");
  return { physical, oid, ref: branch || null, identity: fileIdentity(physical) };
}

export function newWorktreeRecord(repo, fields, now) {
  return {
    schema: WORKTREE_RECORD_SCHEMA,
    revision: 0,
    status: "creating",
    lifecycle: fields.lifecycle,
    physicalPath: fields.physicalPath,
    primaryRoot: repo.primaryRoot,
    commonDir: repo.commonDir,
    ref: fields.ref ?? null,
    oid: fields.oid,
    purpose: fields.purpose ?? null,
    sessionId: fields.sessionId ?? null,
    sourcePath: fields.sourcePath ?? null,
    identity: null,
    createdAt: nowIso(now),
    updatedAt: nowIso(now),
    reason: null,
  };
}

export function failWorktreeRecord(repo, record, error, now) {
  const blocked = {
    ...record,
    revision: record.revision + 1,
    status: "blocked",
    updatedAt: nowIso(now),
    reason: error instanceof WorktreeLifecycleError ? error.code : "WT-INTERNAL",
  };
  try { publishWorktreeRecord(repo, blocked); } catch { /* preserve the primary failure */ }
}

export function ownerDigest(ownerNonce) {
  if (typeof ownerNonce !== "string" || ownerNonce.length < 16 || ownerNonce.length > 256) {
    fail("WT-OWNER-NONCE", "owner nonce must contain 16..256 characters");
  }
  return rawSha256(Buffer.from(ownerNonce));
}

// CSW-F (Ruling 117/157): spawn-free "probably live" evidence on native Windows, where there is no /proc.
// A win32 owner is recorded as its pid plus the host BOOT MINUTE (`now - os.uptime()`, floored to the
// minute: the Ruling 111 encoding the audit-lock owner already uses), stored in the same `processStartId`
// slot as the Linux start ticks so the closed descriptor shape (and every validator and fixture) is
// unchanged. A boot minute is not a process start time: a pid REUSED within one boot is
// indistinguishable, so the result is advisory ("probable"), never proof. The estimate wobbles by about a
// second between two reads, so a value near a minute edge can floor to adjacent minutes; adjacent minutes
// therefore count as the same boot. A reboot moves the boot time by at least the previous uptime.
// Seams (all optional): `options.platform` (default process.platform), `options.nowMs` (default
// Date.now()) and `options.uptimeSeconds` (default os.uptime()).
export const WIN32_BOOT_MINUTE_TOLERANCE = 1;

export function win32BootMinute(options = {}) {
  const nowMs = options.nowMs ?? Date.now();
  const uptimeSeconds = options.uptimeSeconds ?? uptime();
  if (!Number.isFinite(nowMs) || !Number.isFinite(uptimeSeconds) || uptimeSeconds < 0) return null;
  const minute = Math.floor((nowMs - uptimeSeconds * 1000) / 60000);
  return Number.isSafeInteger(minute) && minute > 0 ? String(minute) : null;
}

export function processExists(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function validOwnerRuntime(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).length === 3
    && value.schema === SESSION_OWNER_RUNTIME_SCHEMA
    && Number.isSafeInteger(value.pid) && value.pid > 0
    && typeof value.processStartId === "string" && /^\d+$/u.test(value.processStartId);
}

export function sessionDescriptorPath(repo, sessionId) {
  ensureSafeId(sessionId, "session ID");
  return join(localRoot(repo.commonDir), "session-descriptors", "active", `${sessionId}.json`);
}

export function assertPrivateRegularFile(path, code, label) {
  const stat = lstatSync(path);
  // POSIX mode bits express owner-only exclusivity directly; native Windows has no
  // such mode semantics (mode is a synthetic constant), so the equivalent assurance
  // there is the shared owner-DACL check on both the file and its parent directory.
  const posixModeViolation = process.platform !== "win32" && (stat.mode & 0o077) !== 0;
  const windowsInsecure = process.platform === "win32"
    && (assessWindowsPrivatePath(path).status !== "secure" || assessWindowsPrivatePath(dirname(path)).status !== "secure");
  if (stat.isSymbolicLink() || !stat.isFile() || stat.nlink !== 1 || posixModeViolation || windowsInsecure) {
    fail(code, `${label} is not a private single-link regular file`);
  }
}

/**
 * Deterministic-test seam (FLAPW): `options.descriptorStageHook(stage, path)` runs at exact points of
 * the list-then-load sequence ("listed", "before-check", "before-read") so a test can retire a
 * descriptor at the precise instant a concurrent owner would. Production callers pass no hook.
 */
function descriptorStage(options, stage, path) {
  if (typeof options?.descriptorStageHook === "function") options.descriptorStageHook(stage, path);
}

export function validSessionDescriptor(value, repo, sessionId) {
  const common = value !== null && typeof value === "object" && !Array.isArray(value)
    && value.sessionId === sessionId
    && value.primaryRoot === repo.primaryRoot
    && value.commonDir === repo.commonDir
    && typeof value.createdAt === "string"
    && typeof value.ownerNonce === "string"
    && value.ownerNonceSha256 === ownerDigest(value.ownerNonce);
  if (!common) return false;
  if (value.schema === LEGACY_SESSION_DESCRIPTOR_SCHEMA) return Object.keys(value).length === 7;
  return value.schema === SESSION_DESCRIPTOR_SCHEMA
    && Object.keys(value).length === 8
    && (value.ownerRuntime === null || validOwnerRuntime(value.ownerRuntime));
}

/** Load a descriptor only from this repository's private Git-common-dir namespace. */
export function loadSessionDescriptor(startPath, sessionId, options = {}) {
  const repo = discoverRepository(startPath, options);
  ensureSafeId(sessionId, "session ID");
  const path = sessionDescriptorPath(repo, sessionId);
  const missing = () => fail("WT-SESSION-MISSING", "session descriptor is missing");
  if (!existsSync(path)) missing();
  // A published descriptor is immutable (the writer publishes it by an atomic rename), but its owner
  // may retire it at ANY instant. Every step below can then fail only because the name is gone: that
  // is re-observed AFTER the failing step and reported as "missing", never as "malformed" or "not a
  // private single-link regular file". A descriptor that is still present keeps its fail-closed
  // verdict unchanged. The bytes are read once, so the parse and the digest describe the same file.
  descriptorStage(options, "before-check", path);
  try {
    assertPrivateRegularFile(path, "WT-SESSION-DESCRIPTOR", "session descriptor");
  } catch (error) {
    if (!existsSync(path)) missing();
    throw error;
  }
  descriptorStage(options, "before-read", path);
  let bytes;
  try { bytes = readFileSync(path); } catch {
    if (!existsSync(path)) missing();
    fail("WT-SESSION-DESCRIPTOR", "session descriptor is unreadable");
  }
  let descriptor;
  try { descriptor = JSON.parse(bytes.toString("utf8")); } catch { fail("WT-SESSION-DESCRIPTOR", "session descriptor is malformed"); }
  if (!validSessionDescriptor(descriptor, repo, sessionId)) fail("WT-SESSION-BINDING", "session descriptor binding is invalid");
  const descriptorSha256 = rawSha256(bytes);
  if (options.expectedDescriptorSha256 !== undefined) {
    if (typeof options.expectedDescriptorSha256 !== "string" || !SHA256.test(options.expectedDescriptorSha256)
      || !timingSafeEqual(Buffer.from(descriptorSha256), Buffer.from(options.expectedDescriptorSha256))) {
      fail("WT-SESSION-DIGEST", "session descriptor digest does not match the persisted handle");
    }
  }
  return {
    repo,
    path,
    sessionId,
    ownerNonce: descriptor.ownerNonce,
    descriptorSha256,
    descriptorSchema: descriptor.schema,
    ownerRuntime: descriptor.schema === SESSION_DESCRIPTOR_SCHEMA ? structuredClone(descriptor.ownerRuntime) : null,
  };
}

export function externalRetirementEligibility(repo, manifest) {
  const detachedRoot = resolve(repo.primaryRoot, "branch", "detached");
  if (manifest.resources.length === 0) return { ok: false, reason: "empty-manifest" };
  for (const resource of manifest.resources) {
    // This is deliberately narrower than normal cleanup.  The PO may attest
    // an already archived, missing *disposable control* worktree, never a
    // scratch/output path or a resource that could be the only copy.
    if (resource.type !== "disposable-worktree"
      || resource.contentClass !== "disposable-control"
      || resource.soleCopy !== false
      || resource.cleanupPolicy !== "remove-worktree"
      || !new Set(["ready", "sealed"]).has(resource.status)
      || resource.allowedRoot !== detachedRoot
      || !isInside(detachedRoot, resource.physicalPath)
      || resource.physicalPath === detachedRoot
      || existsSync(resource.physicalPath)) {
      return { ok: false, reason: "resource-not-externally-retirable" };
    }
  }
  return { ok: true };
}

/**
 * Enumerate only validated active descriptor handles. This never returns the
 * owner nonce and deliberately fails on an unexpected directory entry rather
 * than guessing whether it is safe to ignore.
 */
export function listActiveSessionDescriptors(startPath, options = {}) {
  const repo = discoverRepository(startPath, options);
  const directory = join(localRoot(repo.commonDir), "session-descriptors", "active");
  if (!existsSync(directory)) return [];
  const info = lstatSync(directory);
  if (info.isSymbolicLink() || !info.isDirectory()) {
    fail("WT-SESSION-DESCRIPTOR-DIRECTORY", "session descriptor directory is unsafe");
  }
  const entries = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => !(entry.isFile() && !entry.isSymbolicLink() && entry.name.startsWith(".") && entry.name.endsWith(".tmp")))
    .sort((left, right) => left.name.localeCompare(right.name, "en"));
  return entries.flatMap((entry) => {
    if (!entry.isFile() || entry.isSymbolicLink() || !entry.name.endsWith(".json")) {
      fail("WT-SESSION-DESCRIPTOR-DIRECTORY", "session descriptor directory contains an unexpected entry");
    }
    const sessionId = entry.name.slice(0, -".json".length);
    ensureSafeId(sessionId, "session ID");
    descriptorStage(options, "listed", join(directory, entry.name));
    const loaded = loadListedSessionDescriptor(repo.primaryRoot, sessionId, options);
    // Retired by its owner between the directory read and this load: absent, not an error.
    if (loaded === null) return [];
    if (options.excludeHookIdentity === true && isHookIdentityDescriptor(repo, loaded)) return [];
    return [{
      sessionId: loaded.sessionId,
      descriptorSha256: loaded.descriptorSha256,
    }];
  });
}

/**
 * PF-50: the identity anchor a runner hook process creates for its own session (claude-hook-session-owner.mjs,
 * id `<runner>-<session id>`, no owner process by design) is not a cleanup session: it has no cleanup manifest,
 * holds no resource and grants nothing by itself. Cleanup recovery and session start skip it instead of planning
 * a continuity bind for it that no hook-less process can ever perform. Any other descriptor is unaffected.
 * The Codex and Antigravity hooks create the same anchor; a filter limited to `claude-` made the session that had
 * just closed a feature on Codex a residue of its own close, and its re-entry after a plugin update was refused.
 */
const HOOK_IDENTITY_ID = /^(?:claude|codex|antigravity)-[A-Za-z0-9][A-Za-z0-9-]{7,71}$/u;

export function isHookIdentityDescriptor(repo, loaded) {
  return HOOK_IDENTITY_ID.test(loaded?.sessionId ?? "") && loaded.descriptorSchema === SESSION_DESCRIPTOR_SCHEMA
    && loaded.ownerRuntime === null && !existsSync(cleanupManifestPath(repo, loaded.sessionId));
}

/**
 * List-all paths ONLY (never a load of one specific, required descriptor): a descriptor whose name
 * vanished between being listed and being loaded was retired by its owner, so it is absent. Every
 * other failure -- malformed, multi-linked, binding or digest mismatch -- still throws.
 */
function loadListedSessionDescriptor(startPath, sessionId, options) {
  try {
    return (options.loadSessionDescriptorFn ?? loadSessionDescriptor)(startPath, sessionId, options);
  } catch (error) {
    if (error instanceof WorktreeLifecycleError && error.code === "WT-SESSION-MISSING") return null;
    throw error;
  }
}

/**
 * Read-only (ALFRED-RDY-20261005): split the active descriptors into the requesting session's OWN
 * descriptor(s) and FOREIGN ones. A descriptor is the requester's own only when its owner nonce
 * equals `requesterOwnerNonce` (PIPELINE_SESSION_OWNER_NONCE); with no nonce nothing is the
 * requester's own -- the same rule the zero-authority archive tier applies. Exposes no nonce.
 * Any unreadable or invalid descriptor throws its loader's typed code, so a caller fails closed.
 */
export function classifyActiveSessionDescriptors(startPath, options = {}) {
  const { requesterOwnerNonce, ...loadOptions } = options;
  const hasNonce = typeof requesterOwnerNonce === "string" && requesterOwnerNonce !== "";
  const own = [];
  const foreign = [];
  for (const entry of listActiveSessionDescriptors(startPath, loadOptions)) {
    const loaded = loadListedSessionDescriptor(startPath, entry.sessionId, {
      ...loadOptions,
      expectedDescriptorSha256: entry.descriptorSha256,
    });
    if (loaded === null) continue;
    const isOwn = hasNonce && timingSafeEqual(
      Buffer.from(rawSha256(Buffer.from(requesterOwnerNonce))),
      Buffer.from(rawSha256(Buffer.from(loaded.ownerNonce))),
    );
    (isOwn ? own : foreign).push({ sessionId: entry.sessionId, descriptorSha256: entry.descriptorSha256 });
  }
  return { own, foreign };
}

export const ORPHAN_ARCHIVE_AUDIT_SCHEMA = "pipeline.session-orphan-archive-audit.v1";

export const ORPHAN_ARCHIVE_STATUS_SCHEMA = "pipeline.session-orphan-archive-status.v1";

export const ORPHAN_ARCHIVE_RESULT_SCHEMA = "pipeline.session-orphan-archive-result.v1";

// Zero-authority archive tier (PO decision 2026-10-04): only a descriptor whose
// owner can never be observed is eligible. `not-live` is deliberately absent --
// an observable dead owner keeps the existing retirement route.
export const ORPHAN_ARCHIVE_OWNER_STATUSES = new Set(["unavailable", "unobserved"]);

export const ORPHAN_ARCHIVE_BY = /^[A-Za-z0-9][A-Za-z0-9 ._@:-]{0,79}$/u;

const ORPHAN_ARCHIVE_AUDIT_KEYS = ["archivedAt", "by", "descriptorSha256", "ownerStatus", "reason", "schema", "sessionId"];

export const SIGNED_ROUTE_HINT = "use the signed custody recovery route (PO signature, Spec 20.2) for a descriptor with an observable owner, a cleanup manifest, registered resources or any other authority";

export function orphanArchivePaths(repo, sessionId, descriptorSha256) {
  const directory = join(localRoot(repo.commonDir), "session-descriptors");
  return {
    directory,
    target: join(directory, "archived", `${sessionId}.${descriptorSha256}.json`),
    audit: join(directory, "orphan-archive-audit.jsonl"),
  };
}

/** Strictly parse the append-only archive audit log; any malformed record fails closed. */
export function parseOrphanArchiveAudit(path) {
  if (!existsSync(path)) return [];
  const info = lstatSync(path);
  if (info.isSymbolicLink() || !info.isFile()) fail("WT-ORPHAN-ARCHIVE-AUDIT", "orphan archive audit log is not a regular file");
  const entries = [];
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (line === "") continue;
    let entry;
    try { entry = JSON.parse(line); } catch { fail("WT-ORPHAN-ARCHIVE-AUDIT", "orphan archive audit log contains a malformed record"); }
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)
      || JSON.stringify(Object.keys(entry).sort()) !== JSON.stringify(ORPHAN_ARCHIVE_AUDIT_KEYS)
      || entry.schema !== ORPHAN_ARCHIVE_AUDIT_SCHEMA
      || typeof entry.sessionId !== "string" || !SAFE_ID.test(entry.sessionId)
      || typeof entry.descriptorSha256 !== "string" || !SHA256.test(entry.descriptorSha256)
      || !ORPHAN_ARCHIVE_OWNER_STATUSES.has(entry.ownerStatus)
      || typeof entry.by !== "string" || typeof entry.reason !== "string"
      || typeof entry.archivedAt !== "string" || Number.isNaN(Date.parse(entry.archivedAt))) {
      fail("WT-ORPHAN-ARCHIVE-AUDIT", "orphan archive audit log contains a record outside the closed schema");
    }
    entries.push(entry);
  }
  return entries;
}

export function readOrphanArchiveAudit(startPath, options = {}) {
  const repo = discoverRepository(startPath, options);
  return parseOrphanArchiveAudit(orphanArchivePaths(repo, "audit-read", "0".repeat(64)).audit);
}

/** Exclusive, atomic publish: the target either appears complete or not at all; never overwrites. */
export function publishExclusiveFile(path, bytes, mode = 0o600) {
  const parent = dirname(path);
  let existing = parent;
  while (!existsSync(existing)) existing = dirname(existing);
  if (realpathSync(existing) !== resolve(existing)) fail("WT-LOCAL-SYMLINK", "local state path crosses a symlink");
  const existingBeforeCreate = resolve(existing);
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  if (lstatSync(parent).isSymbolicLink() || realpathSync(parent) !== resolve(parent)) {
    fail("WT-LOCAL-SYMLINK", "local state directory crosses a symlink");
  }
  if (process.platform === "win32") assureWindowsLocalDirectories(existingBeforeCreate, parent, "WT-LOCAL-WINDOWS-ASSURANCE");
  const temporary = join(parent, `.${basename(path)}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`);
  const fd = openSync(temporary, "wx", mode);
  try {
    try {
      writeFileSync(fd, bytes);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    try {
      linkSync(temporary, path);
    } catch (error) {
      if (error?.code === "EEXIST") fail("WT-ORPHAN-ARCHIVE-TARGET-EXISTS", "orphan archive target already exists and was not overwritten");
      throw error;
    }
  } finally {
    try { unlinkSync(temporary); } catch {}
  }
  fsyncDirectory(parent);
}

export function appendOrphanArchiveAudit(path, entry) {
  const fd = openSync(path, "a", 0o600);
  try {
    writeFileSync(fd, `${JSON.stringify(entry)}\n`);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  fsyncDirectory(dirname(path));
}

export function cleanupManifestPath(repo, sessionId) {
  ensureSafeId(sessionId, "session ID");
  return join(localRoot(repo.commonDir), "session-cleanup", "active", `${sessionId}.json`);
}

/**
 * True when ANY cleanup manifest (or its writer lock / in-flight temp file) is
 * present for ANY session in this repository. Conservative by design (PO
 * decision 2026-10-04): the zero-authority orphan archive is offered only when
 * no cleanup authority is active repository-wide, and an unreadable or
 * unexpected directory fails closed as "active".
 */
export function repositoryHasActiveCleanupManifest(repo) {
  const directory = join(localRoot(repo.commonDir), "session-cleanup", "active");
  if (!existsSync(directory)) return false;
  try {
    const info = lstatSync(directory);
    if (info.isSymbolicLink() || !info.isDirectory()) return true;
    return readdirSync(directory).length > 0;
  } catch {
    return true;
  }
}

export function cleanupReceiptPath(repo, sessionId) {
  ensureSafeId(sessionId, "session ID");
  return join(localRoot(repo.commonDir), "session-cleanup", "receipts", `${sessionId}.json`);
}

/** Read only the closure state needed by a private, session-bound receipt owner. */
export function inspectSessionClosure(startPath, sessionId, options = {}) {
  const repo = discoverRepository(startPath, options);
  ensureSafeId(sessionId, "session ID");
  const descriptor = sessionDescriptorPath(repo, sessionId);
  if (existsSync(descriptor)) {
    loadSessionDescriptor(startPath, sessionId, {
      ...options,
      expectedDescriptorSha256: options.expectedDescriptorSha256,
    });
    return { status: "active", closedAt: null };
  }
  const receiptPath = cleanupReceiptPath(repo, sessionId);
  if (!existsSync(receiptPath)) return { status: "unknown", closedAt: null };
  assertPrivateRegularFile(receiptPath, "WT-SESSION-CLOSURE", "session cleanup receipt");
  const receiptBytes = readFileSync(receiptPath);
  let receipt;
  try { receipt = JSON.parse(receiptBytes.toString("utf8")); } catch { fail("WT-SESSION-CLOSURE", "session cleanup receipt is malformed"); }
  const expectedKeys = ["schema", "sessionSha256", "status", "counts", "outcomes", "completedAt"];
  if (!receipt || typeof receipt !== "object" || Array.isArray(receipt)
    || JSON.stringify(Object.keys(receipt).sort()) !== JSON.stringify(expectedKeys.sort())
    || receipt.schema !== CLEANUP_RECEIPT_SCHEMA
    || receipt.sessionSha256 !== rawSha256(Buffer.from(sessionId))
    || receipt.status !== "complete"
    || typeof receipt.completedAt !== "string"
    || Number.isNaN(Date.parse(receipt.completedAt))) {
    fail("WT-SESSION-CLOSURE", "session cleanup receipt is not a completed closure record");
  }
  return { status: "closed", closedAt: receipt.completedAt, receiptSha256: rawSha256(receiptBytes) };
}

function newManifest(repo, sessionId, nonce, now) {
  return {
    schema: CLEANUP_MANIFEST_SCHEMA,
    revision: 0,
    sessionId,
    ownerNonceSha256: ownerDigest(nonce),
    primaryRoot: repo.primaryRoot,
    commonDir: repo.commonDir,
    createdAt: nowIso(now),
    updatedAt: nowIso(now),
    resources: [],
  };
}

export function loadManifest(repo, sessionId, nonce, { create = false, now } = {}) {
  const path = cleanupManifestPath(repo, sessionId);
  if (!existsSync(path)) {
    if (!create) fail("WT-MANIFEST-MISSING", "session cleanup manifest is missing");
    return { path, manifest: newManifest(repo, sessionId, nonce, now) };
  }
  const stat = lstatSync(path);
  const posixModeViolation = process.platform !== "win32" && (stat.mode & 0o077) !== 0;
  const windowsInsecure = process.platform === "win32" && (assessWindowsPrivatePath(path).status !== "secure" || assessWindowsPrivatePath(dirname(path)).status !== "secure");
  if (stat.isSymbolicLink() || !stat.isFile() || stat.nlink !== 1 || posixModeViolation || windowsInsecure) {
    fail("WT-MANIFEST-TYPE", "cleanup manifest is not a private single-link regular file");
  }
  const manifest = JSON.parse(readFileSync(path, "utf8"));
  if (manifest.schema !== CLEANUP_MANIFEST_SCHEMA || manifest.sessionId !== sessionId
    || manifest.ownerNonceSha256 !== ownerDigest(nonce)
    || manifest.primaryRoot !== repo.primaryRoot || manifest.commonDir !== repo.commonDir
    || !Array.isArray(manifest.resources)) {
    fail("WT-MANIFEST-BINDING", "cleanup manifest binding is invalid");
  }
  return { path, manifest };
}

export function writeManifest(path, manifest, now) {
  const next = { ...manifest, revision: manifest.revision + 1, updatedAt: nowIso(now) };
  writeAtomic(path, canonicalJson(next));
  return next;
}
