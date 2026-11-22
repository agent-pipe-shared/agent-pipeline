// SPDX-License-Identifier: SUL-1.0
// Guard module "session-cleanup-recovery-support-1" (layer 0), split out of session-cleanup-recovery.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { createHash, randomBytes } from "node:crypto";
import { chmodSync, closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { isAbsolute, dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readOnboardingSessionCleanupBinding } from "./onboarding-continuity.mjs";
import { inspectSessionRetirement, listActiveSessionDescriptors, loadSessionDescriptor, retireSessionDescriptor } from "./worktree-lifecycle.mjs";
import { assessWindowsPrivatePath, hardenWindowsPrivateDirectory } from "./windows-private-state.mjs";
import { hasExpectedSpawnStatus } from "./successful-spawn.mjs";
import { parseLinuxProcessStat } from "./native-platform-process-observer.mjs";
import { canonicalJson, digest, recoveryBinding, releaseLostSessionCleanupBinding } from "./session-cleanup-lost-binding.mjs";

export const SESSION_CLEANUP_RECOVERY_PLAN_SCHEMA = "pipeline.session-cleanup-recovery-plan.v1";

export const SESSION_CLEANUP_RECOVERY_APPLY_SCHEMA = "pipeline.session-cleanup-recovery-apply.v1";

const HERE = dirname(fileURLToPath(import.meta.url));

export const DEFAULT_SCRIPT = join(HERE, "..", "scripts", "session-cleanup.mjs");

export const SHA256 = /^[a-f0-9]{64}$/u;

const COMPOSITE_JOURNAL_SCHEMA = "pipeline.session-cleanup-composite-recovery-journal.v1";

const COMPOSITE_LOCK_SCHEMA = "pipeline.session-cleanup-composite-recovery-lock.v1";

export class SessionCleanupRecoveryError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "SessionCleanupRecoveryError";
    this.code = code;
  }
}

export function fail(code, message) {
  throw new SessionCleanupRecoveryError(code, message);
}

export function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function observeWriterIdentity(scriptPath, deps) {
  if (typeof deps.observeWriterIdentityFn === "function") {
    return deps.observeWriterIdentityFn(scriptPath);
  }
  try {
    const physicalPath = realpathSync(scriptPath);
    const before = lstatSync(physicalPath);
    if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1) return null;
    const bytes = readFileSync(physicalPath);
    const after = lstatSync(physicalPath);
    if (!after.isFile() || after.isSymbolicLink() || after.nlink !== 1
      || before.dev !== after.dev || before.ino !== after.ino
      || before.mode !== after.mode || before.size !== after.size
      || before.mtimeMs !== after.mtimeMs) return null;
    const pluginRoot = realpathSync(resolve(dirname(physicalPath), ".."));
    const manifestPath = realpathSync(join(pluginRoot, ".codex-plugin", "plugin.json"));
    const manifestBefore = lstatSync(manifestPath);
    if (!manifestBefore.isFile() || manifestBefore.isSymbolicLink()
      || manifestBefore.nlink !== 1) return null;
    const manifestBytes = readFileSync(manifestPath);
    const manifestAfter = lstatSync(manifestPath);
    if (!manifestAfter.isFile() || manifestAfter.isSymbolicLink()
      || manifestAfter.nlink !== 1
      || manifestBefore.dev !== manifestAfter.dev
      || manifestBefore.ino !== manifestAfter.ino
      || manifestBefore.mode !== manifestAfter.mode
      || manifestBefore.size !== manifestAfter.size
      || manifestBefore.mtimeMs !== manifestAfter.mtimeMs) return null;
    let manifest;
    try { manifest = JSON.parse(manifestBytes); } catch { return null; }
    if (manifest?.name !== "pipeline-core" || typeof manifest.version !== "string") return null;
    return {
      path: physicalPath,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      identity: {
        dev: String(before.dev),
        ino: String(before.ino),
        mode: String(before.mode),
        size: String(before.size),
        mtimeMs: String(before.mtimeMs),
      },
      plugin: {
        root: pluginRoot,
        name: manifest.name,
        version: manifest.version,
        manifestSha256: createHash("sha256").update(manifestBytes).digest("hex"),
        identity: {
          dev: String(manifestBefore.dev),
          ino: String(manifestBefore.ino),
          mode: String(manifestBefore.mode),
          size: String(manifestBefore.size),
          mtimeMs: String(manifestBefore.mtimeMs),
        },
      },
    };
  } catch {
    return null;
  }
}

export function securePrivateDirectory(path, {
  platform = process.platform,
  assessWindowsPrivatePathFn = assessWindowsPrivatePath,
  hardenWindowsPrivateDirectoryFn = hardenWindowsPrivateDirectory,
} = {}) {
  const existed = existsSync(path);
  mkdirSync(path, { recursive: true, mode: 0o700 });
  const info = lstatSync(path);
  if (!info.isDirectory() || info.isSymbolicLink()) {
    fail("WT-SESSION-RECOVERY-JOURNAL", "composite recovery directory is unsafe");
  }
  if (platform === "win32") {
    const assurance = existed
      ? assessWindowsPrivatePathFn(path)
      : hardenWindowsPrivateDirectoryFn(path);
    if (assurance.status !== "secure") {
      fail("WT-SESSION-RECOVERY-JOURNAL", "composite recovery directory DACL is unsafe");
    }
  } else if ((info.mode & 0o077) !== 0) {
    try { chmodSync(path, 0o700); } catch {}
    if ((lstatSync(path).mode & 0o077) !== 0) {
      fail("WT-SESSION-RECOVERY-JOURNAL", "composite recovery directory permissions are unsafe");
    }
  }
}

export function safePrivateFile(path, {
  platform = process.platform,
  assessWindowsPrivatePathFn = assessWindowsPrivatePath,
} = {}) {
  const info = lstatSync(path);
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1) {
    fail("WT-SESSION-RECOVERY-JOURNAL", "composite recovery file is unsafe");
  }
  if (platform === "win32") {
    if (assessWindowsPrivatePathFn(path).status !== "secure") {
      fail("WT-SESSION-RECOVERY-JOURNAL", "composite recovery file DACL is unsafe");
    }
  } else if ((info.mode & 0o077) !== 0) {
    fail("WT-SESSION-RECOVERY-JOURNAL", "composite recovery file permissions are unsafe");
  }
  return info;
}

export function recoveryJournalPaths(root, expectedPlanSha256, deps, { create = true } = {}) {
  const spawn = deps.spawn ?? spawnSync;
  const result = spawn("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
    cwd: root,
    encoding: "utf8",
    shell: false,
    timeout: 5000,
  });
  if (!hasExpectedSpawnStatus(result, [0])) {
    fail("WT-SESSION-RECOVERY-JOURNAL", "Git common directory is unavailable");
  }
  const raw = String(result.stdout ?? "").trim();
  const common = realpathSync(isAbsolute(raw) ? raw : resolve(root, raw));
  const info = lstatSync(common);
  if (!info.isDirectory() || info.isSymbolicLink()) {
    fail("WT-SESSION-RECOVERY-JOURNAL", "Git common directory is unsafe");
  }
  const directory = join(common, "agent-pipeline", "session-cleanup-recovery");
  const security = {
    platform: deps.platform ?? process.platform,
    assessWindowsPrivatePathFn: deps.assessWindowsPrivatePathFn ?? assessWindowsPrivatePath,
    hardenWindowsPrivateDirectoryFn: deps.hardenWindowsPrivateDirectoryFn ?? hardenWindowsPrivateDirectory,
  };
  if (create) {
    securePrivateDirectory(directory, security);
  } else if (existsSync(directory)) {
    const directoryInfo = lstatSync(directory);
    if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink()) {
      fail("WT-SESSION-RECOVERY-JOURNAL", "composite recovery directory is unsafe");
    }
  }
  return {
    journal: join(directory, `${expectedPlanSha256}.json`),
    lock: join(directory, `${expectedPlanSha256}.lock`),
  };
}

function writeExclusivePrivate(path, bytes, security = {}) {
  const fd = openSync(path, "wx", 0o600);
  try { writeFileSync(fd, bytes); } finally { closeSync(fd); }
  safePrivateFile(path, security);
}

export function writeAtomicPrivate(path, bytes, security = {}) {
  const temporary = `${path}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`;
  try {
    writeExclusivePrivate(temporary, bytes, security);
    renameSync(temporary, path);
    safePrivateFile(path, security);
  } finally {
    try { unlinkSync(temporary); } catch {}
  }
}

function resolveGitCommonDirectoryForBackup(root, deps) {
  const spawn = deps.spawn ?? spawnSync;
  const result = spawn("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
    cwd: root,
    encoding: "utf8",
    shell: false,
    timeout: 5000,
  });
  if (!hasExpectedSpawnStatus(result, [0])) {
    fail("WT-SESSION-RECOVERY-BACKUP", "Git common directory is unavailable");
  }
  const raw = String(result.stdout ?? "").trim();
  const common = realpathSync(isAbsolute(raw) ? raw : resolve(root, raw));
  const info = lstatSync(common);
  if (!info.isDirectory() || info.isSymbolicLink()) {
    fail("WT-SESSION-RECOVERY-BACKUP", "Git common directory is unsafe");
  }
  return common;
}

/**
 * Safety net paired with removing PO confirmation for the six auto-executed
 * recovery kinds (2026-08-18 PO decision, backlog item
 * pipeline.self-healing-local-cleanup-recovery): every private file a
 * recovery is about to mutate is snapshotted here FIRST, unconditionally,
 * before the underlying mutating call runs. Backups live in a directory this
 * module already owns and secures -- deliberately never inside a directory a
 * DIFFERENT module readdir-scans and fails closed on an unexpected entry
 * (e.g. worktree-lifecycle.mjs's session-descriptors/active/, which throws
 * WT-SESSION-DESCRIPTOR-DIRECTORY on any non-`.json` entry) -- and are named
 * by a caller-supplied label, one rolling backup per label: a second recovery
 * attempt overwrites the first rather than accumulating unbounded history,
 * since the backup's only job is "restore the immediately-prior state", not
 * an audit trail. Design choice, left unspecified by the PO.
 */
function recoveryBackupDirectory(root, deps) {
  const common = resolveGitCommonDirectoryForBackup(root, deps);
  const directory = join(common, "agent-pipeline", "session-cleanup-recovery", "backups");
  const security = {
    platform: deps.platform ?? process.platform,
    assessWindowsPrivatePathFn: deps.assessWindowsPrivatePathFn ?? assessWindowsPrivatePath,
    hardenWindowsPrivateDirectoryFn: deps.hardenWindowsPrivateDirectoryFn ?? hardenWindowsPrivateDirectory,
  };
  securePrivateDirectory(directory, security);
  return { directory, security };
}

/**
 * Back up exactly one file's pre-recovery bytes to `<label>.bak` under
 * recoveryBackupDirectory(). A no-op (returns null) when the source does not
 * exist yet -- nothing to preserve, and several recovery kinds legitimately
 * mutate a file that is absent going in (e.g. a fresh private binding write).
 * Fails closed (never silently skips) if the source exists but is not a
 * plain regular file, since that is exactly the shape a symlink attack or a
 * damaged private store would take.
 *
 * CORRECTED 2026-08-19 (Critic finding F3, dispatch W4-CRITIC-2C): the
 * absence check used to be `!existsSync(sourcePath)`, which FOLLOWS
 * symlinks -- a DANGLING symlink at sourcePath made existsSync() return
 * false, so the function returned null (silently "nothing to back up")
 * instead of reaching the isSymbolicLink() check below and failing closed.
 * lstatSync() never follows the link, so it succeeds on a dangling symlink
 * (reporting the link itself) and only throws ENOENT when sourcePath is
 * truly absent -- that is the one case this function still treats as
 * legitimately absent.
 */
export function backupBeforeMutation(root, deps, label, sourcePath) {
  let info;
  try {
    info = lstatSync(sourcePath);
  } catch (err) {
    if (err?.code === "ENOENT") return null;
    throw err;
  }
  if (!info.isFile() || info.isSymbolicLink()) {
    fail("WT-SESSION-RECOVERY-BACKUP", "cleanup recovery backup source is unsafe");
  }
  const bytes = readFileSync(sourcePath);
  const { directory, security } = recoveryBackupDirectory(root, deps);
  const backupPath = join(directory, `${label}.bak`);
  writeAtomicPrivate(backupPath, bytes, security);
  return backupPath;
}

/**
 * Back up every regular file currently in the private onboarding store
 * (`agent-pipeline/onboarding/`, the same directory
 * onboarding-continuity.mjs's resolvePrivate(root, "local", ...) resolves to)
 * before a recovery kind that goes on to call into that module's binding/
 * receipt writers (bind-orphan, release-lost-binding, release-closed-feature,
 * quarantine-private-receipt, and the release half of
 * retire-orphans-release-lost-binding). A directory sweep rather than named
 * basenames deliberately: the private binding/key/release-receipt basenames
 * are internal to onboarding-continuity.mjs (not exported), so backing up by
 * name here would either duplicate them as magic strings or require touching
 * that file -- both worse than backing up whatever is actually present.
 *
 * CORRECTED 2026-08-19 (still-open F3 sibling gap, disclosed in the
 * 2026-08-19 round-2 implementation status): a symlink entry (or any other
 * non-regular, non-directory entry -- a fifo, a device node) used to hit
 * `continue`, silently skipping it -- exactly the shape a symlink attack or
 * a damaged private store would take, and exactly the failure mode
 * `backupBeforeMutation` itself already fails closed on. This sweep now
 * fails closed the same way. A genuine SUBDIRECTORY (e.g.
 * `intake-checkpoint-evidence/`) is not itself unsafe and is still skipped
 * here unchanged -- only its own file entries get individually swept when
 * this same directory is that subdirectory's own onboardingDirectory in a
 * future recursive extension; this function is not itself recursive.
 */
export function backupOnboardingPrivateState(root, deps) {
  const common = resolveGitCommonDirectoryForBackup(root, deps);
  const onboardingDirectory = join(common, "agent-pipeline", "onboarding");
  if (!existsSync(onboardingDirectory)) return [];
  const info = lstatSync(onboardingDirectory);
  if (!info.isDirectory() || info.isSymbolicLink()) {
    fail("WT-SESSION-RECOVERY-BACKUP", "onboarding private state directory is unsafe");
  }
  const backedUp = [];
  for (const name of readdirSync(onboardingDirectory).sort()) {
    const path = join(onboardingDirectory, name);
    const entryInfo = lstatSync(path);
    if (entryInfo.isSymbolicLink()) {
      fail("WT-SESSION-RECOVERY-BACKUP", "onboarding private state directory contains an unsafe symlink entry");
    }
    if (entryInfo.isDirectory()) continue;
    if (!entryInfo.isFile()) {
      fail("WT-SESSION-RECOVERY-BACKUP", "onboarding private state directory contains an unsafe non-regular entry");
    }
    const backupPath = backupBeforeMutation(root, deps, `onboarding-private.${name}`, path);
    if (backupPath) backedUp.push(backupPath);
  }
  return backedUp;
}

/**
 * Back up the external-archive cleanup manifest retireExternallyArchivedSession
 * is about to delete. `session-cleanup/active/<sessionId>.json` under the Git
 * common dir is worktree-lifecycle.mjs's own un-exported cleanupManifestPath()
 * convention (confirmed by direct source read, not guessed); reconstructed
 * here rather than exported because widening that module's surface is outside
 * this change's file scope. Only reached by retire-externally-archived-orphans
 * / retire-mixed-orphans, and only for descriptors requiring external
 * retirement -- disclosed, deliberate coupling, not an oversight.
 *
 * Path construction is split into `externalRetirementManifestPath()` (below)
 * so a regression test can pin this duplicated convention against
 * worktree-lifecycle.mjs's real `cleanupManifestPath()` by comparing the two
 * routes' output for the same inputs, without exporting either module's
 * internals to the other (Critic finding F5, 2026-08-19).
 */
export function externalRetirementManifestPath(root, deps, sessionId) {
  const common = resolveGitCommonDirectoryForBackup(root, deps);
  return join(common, "agent-pipeline", "session-cleanup", "active", `${sessionId}.json`);
}

export function backupExternalRetirementManifest(root, deps, sessionId) {
  return backupBeforeMutation(
    root,
    deps,
    `external-manifest.${sessionId}`,
    externalRetirementManifestPath(root, deps, sessionId),
  );
}

function validateCompositeJournal(value, expectedPlanSha256) {
  const keys = Object.keys(value ?? {}).sort();
  const expected = [
    "binding",
    "completedSessionIds",
    "expectedPostStateSha256",
    "expectedPostRevision",
    "pendingSessionId",
    "phase",
    "planSha256",
    "revision",
    "schema",
  ].sort();
  if (!isObject(value)
    || keys.length !== expected.length
    || !keys.every((key, index) => key === expected[index])
    || value.schema !== COMPOSITE_JOURNAL_SCHEMA
    || value.planSha256 !== expectedPlanSha256
    || digest(value.binding) !== expectedPlanSha256
    || value.binding.recovery !== "retire-orphans-release-lost-binding"
    || !Number.isSafeInteger(value.revision) || value.revision < 0
    || !new Set(["prepared", "retiring", "retired", "releasing", "released"]).has(value.phase)
    || !Array.isArray(value.completedSessionIds)
    || value.completedSessionIds.some((sessionId) => typeof sessionId !== "string")
    || !(value.pendingSessionId === null || typeof value.pendingSessionId === "string")
    || value.expectedPostRevision !== value.binding.expectedPostRevision
    || !SHA256.test(value.expectedPostStateSha256 ?? "")
    || value.expectedPostStateSha256 !== value.binding.expectedPostStateSha256) {
    fail("WT-SESSION-RECOVERY-JOURNAL", "composite recovery journal is invalid");
  }
  const expectedSessions = value.binding.orphanDescriptors.map(({ sessionId }) => sessionId);
  const completed = new Set(value.completedSessionIds);
  if (completed.size !== value.completedSessionIds.length
    || value.completedSessionIds.some((sessionId) => !expectedSessions.includes(sessionId))
    || (value.pendingSessionId !== null && (!expectedSessions.includes(value.pendingSessionId)
      || completed.has(value.pendingSessionId)))) {
    fail("WT-SESSION-RECOVERY-JOURNAL", "composite recovery journal descriptor set is invalid");
  }
  return value;
}

export function readCompositeJournal(path, expectedPlanSha256, security = {}) {
  safePrivateFile(path, security);
  let value;
  try { value = JSON.parse(readFileSync(path, "utf8")); }
  catch { fail("WT-SESSION-RECOVERY-JOURNAL", "composite recovery journal is malformed"); }
  return validateCompositeJournal(value, expectedPlanSha256);
}

function persistCompositeJournal(path, journal, security = {}) {
  const validated = validateCompositeJournal(journal, journal.planSha256);
  writeAtomicPrivate(path, Buffer.from(`${JSON.stringify(validated)}\n`, "utf8"), security);
  return validated;
}

function initialCompositeJournal(plan) {
  return validateCompositeJournal({
    schema: COMPOSITE_JOURNAL_SCHEMA,
    planSha256: plan.planSha256,
    binding: recoveryBinding(plan),
    phase: "prepared",
    revision: 0,
    pendingSessionId: null,
    completedSessionIds: [],
    expectedPostRevision: plan.expectedPostRevision ?? plan.revision + 1,
    expectedPostStateSha256: plan.expectedPostStateSha256,
  }, plan.planSha256);
}

export function defaultProcessAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error?.code === "ESRCH") return false;
    if (error?.code === "EPERM") return true;
    return null;
  }
}

export function defaultProcessIdentity(pid) {
  if (process.platform !== "linux") return null;
  try {
    const bootId = readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim();
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    const closing = stat.lastIndexOf(")");
    const fields = stat.slice(closing + 2).trim().split(/\s+/u);
    const startTicks = fields[19];
    if (!/^[a-f0-9-]{36}$/iu.test(bootId) || !/^[0-9]+$/u.test(startTicks ?? "")) return null;
    return `${bootId.toLowerCase()}:${startTicks}`;
  } catch {
    return null;
  }
}

const TRANSIENT_SHELLS = new Set(["sh", "bash", "dash", "zsh", "ksh", "mksh", "fish", "busybox"]);

const TRANSIENT_WINDOWS_SHELLS = new Set(["bash.exe", "sh.exe", "zsh.exe", "dash.exe", "pwsh.exe", "powershell.exe", "cmd.exe", "conhost.exe"]);

/**
 * E2 (candidate 19): one Windows process, read through the CIM process table: `{ parentPid, name }`, or a throw when it cannot be read. The
 * stage 1 Windows probe measured a scratch binding reported `reanchored` by the preflight and `dead-anchor` seconds later: off Linux the anchor
 * was the one-shot shell that ran the call, which is gone when the call returns.
 */
function defaultReadWindowsProcess(pid, spawn = spawnSync) {
  const script = `$p = Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}'; if ($null -eq $p) { exit 3 }; Write-Output ($p.ParentProcessId.ToString() + ' ' + $p.Name)`;
  const result = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8", timeout: 5000, windowsHide: true });
  if (result.error || result.status !== 0) throw new Error("windows process unreadable");
  const match = /^(\d+) (.+)$/u.exec(String(result.stdout).trim());
  if (!match) throw new Error("windows process unreadable");
  return { parentPid: Number(match[1]), name: match[2].trim() };
}

/**
 * The long-lived runner host a scratch binding is anchored to (D54, E37 (b)). A Claude hook or
 * a Bash tool call runs under a shell started for that one call, below the runner host
 * (measured: node -> bash -> claude), so that shell is gone seconds after the bind and the next
 * sweep would retire a live session's binding. On Linux this walks up from `startPid` past
 * shell processes; on Windows it does the same through the process table (`readWindowsProcess`,
 * shells by image name); elsewhere, or when the process table cannot be read, it keeps `startPid` as before.
 */
export function resolveRunnerHostPid({
  startPid = process.ppid,
  platform = process.platform,
  readStat = (pid) => readFileSync(`/proc/${pid}/stat`, "utf8"),
  spawn = spawnSync,
  readWindowsProcess = (pid) => defaultReadWindowsProcess(pid, spawn),
} = {}) {
  if (platform === "win32") {
    if (!Number.isSafeInteger(startPid) || startPid < 5) return startPid;
    let pid = startPid;
    for (let depth = 0; depth < 8 && pid > 4; depth += 1) {
      let node;
      try { node = readWindowsProcess(pid); } catch { return startPid; }
      if (!node || !Number.isSafeInteger(node.parentPid) || typeof node.name !== "string") return startPid;
      if (!TRANSIENT_WINDOWS_SHELLS.has(node.name.toLowerCase())) return pid;
      pid = node.parentPid;
    }
    return startPid;
  }
  if (platform !== "linux" || !Number.isSafeInteger(startPid) || startPid < 2) return startPid;
  let pid = startPid;
  for (let depth = 0; depth < 8 && pid > 1; depth += 1) {
    let stat;
    try {
      const text = readStat(pid);
      stat = { ...parseLinuxProcessStat(text), comm: text.slice(text.indexOf("(") + 1, text.lastIndexOf(")")) };
    } catch {
      return startPid;
    }
    if (!TRANSIENT_SHELLS.has(stat.comm)) return pid;
    pid = stat.parentPid;
  }
  return startPid;
}

function acquireCompositeLock(paths, plan, security, deps) {
  const value = {
    schema: COMPOSITE_LOCK_SCHEMA,
    planSha256: plan.planSha256,
    pid: process.pid,
    processIdentity: (deps.processIdentityFn ?? defaultProcessIdentity)(process.pid),
    nonce: randomBytes(16).toString("hex"),
  };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      writeExclusivePrivate(paths.lock, Buffer.from(`${JSON.stringify(value)}\n`, "utf8"), security);
      return { value, identity: safePrivateFile(paths.lock, security) };
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      let prior;
      let identity;
      try {
        identity = safePrivateFile(paths.lock, security);
        prior = JSON.parse(readFileSync(paths.lock, "utf8"));
      } catch {
        fail("WT-SESSION-RECOVERY-LOCKED", "composite recovery lock is unsafe");
      }
      if (!isObject(prior)
        || prior.schema !== COMPOSITE_LOCK_SCHEMA
        || prior.planSha256 !== plan.planSha256
        || !Number.isSafeInteger(prior.pid) || prior.pid < 1
        || !(prior.processIdentity === null
          || /^[a-f0-9-]{36}:[0-9]+$/iu.test(prior.processIdentity))
        || typeof prior.nonce !== "string" || !/^[a-f0-9]{32}$/u.test(prior.nonce)) {
        fail("WT-SESSION-RECOVERY-LOCKED", "composite recovery lock is invalid");
      }
      const processIdentity = (deps.processIdentityFn ?? defaultProcessIdentity)(prior.pid);
      const reusedPid = prior.processIdentity !== null
        && processIdentity !== null
        && processIdentity !== prior.processIdentity;
      const alive = reusedPid
        ? false
        : (deps.isProcessAliveFn ?? defaultProcessAlive)(prior.pid);
      if (alive !== false) {
        fail("WT-SESSION-RECOVERY-LOCKED", "composite recovery is already active");
      }
      const readback = safePrivateFile(paths.lock, security);
      if (readback.dev !== identity.dev || readback.ino !== identity.ino) {
        fail("WT-SESSION-RECOVERY-LOCKED", "composite recovery lock identity changed");
      }
      unlinkSync(paths.lock);
    }
  }
  fail("WT-SESSION-RECOVERY-LOCKED", "composite recovery lock could not be acquired");
}

function releaseCompositeLock(paths, owned, security) {
  try {
    const observed = safePrivateFile(paths.lock, security);
    if (observed.dev !== owned.identity.dev || observed.ino !== owned.identity.ino) {
      fail("WT-SESSION-RECOVERY-LOCKED", "composite recovery lock identity changed");
    }
    const value = JSON.parse(readFileSync(paths.lock, "utf8"));
    if (canonicalJson(value) !== canonicalJson(owned.value)) {
      fail("WT-SESSION-RECOVERY-LOCKED", "composite recovery lock ownership changed");
    }
    unlinkSync(paths.lock);
  } catch (error) {
    if (error?.code === "ENOENT") return;
    throw error;
  }
}

function updateCompositeJournal(paths, journal, patch, security = {}) {
  return persistCompositeJournal(paths.journal, {
    ...journal,
    ...patch,
    revision: journal.revision + 1,
  }, security);
}

export function compositePlanFromJournal(journal) {
  return {
    ...journal.binding,
    status: "ready",
    planSha256: journal.planSha256,
  };
}

export function applyCompositeSessionCleanupRecovery({
  plan,
  expectedPlanSha256,
  scriptPath,
  deps,
}) {
  const paths = recoveryJournalPaths(plan.root, expectedPlanSha256, deps);
  const journalSecurity = {
    platform: deps.platform ?? process.platform,
    assessWindowsPrivatePathFn: deps.assessWindowsPrivatePathFn ?? assessWindowsPrivatePath,
    hardenWindowsPrivateDirectoryFn: deps.hardenWindowsPrivateDirectoryFn ?? hardenWindowsPrivateDirectory,
  };
  const ownedLock = acquireCompositeLock(paths, plan, journalSecurity, deps);
  try {
    let journal;
    if (existsSync(paths.journal)) {
      journal = readCompositeJournal(paths.journal, expectedPlanSha256, journalSecurity);
      if (canonicalJson(journal.binding) !== canonicalJson(recoveryBinding(plan))) {
        fail("WT-SESSION-RECOVERY-JOURNAL", "composite recovery journal plan binding changed");
      }
    } else {
      journal = initialCompositeJournal(plan);
      writeExclusivePrivate(
        paths.journal,
        Buffer.from(`${JSON.stringify(journal)}\n`, "utf8"),
        journalSecurity,
      );
    }
    const beganReleased = journal.phase === "released";
    const writerIdentity = observeWriterIdentity(scriptPath, deps);
    if (writerIdentity === null
      || canonicalJson(writerIdentity) !== canonicalJson(plan.writerIdentity)) {
      fail("WT-SESSION-RECOVERY-PLAN", "composite recovery writer identity changed");
    }
    const readBinding = deps.readOnboardingSessionCleanupBindingFn
      ?? readOnboardingSessionCleanupBinding;
    const listDescriptors = deps.listActiveSessionDescriptorsFn
      ?? listActiveSessionDescriptors;
    const inspectRetirement = deps.inspectSessionRetirementFn
      ?? inspectSessionRetirement;
    const loadDescriptor = deps.loadSessionDescriptorFn ?? loadSessionDescriptor;
    const retireDescriptor = deps.retireSessionDescriptorFn
      ?? retireSessionDescriptor;
    const expectedById = new Map(plan.orphanDescriptors.map((entry) => [entry.sessionId, entry]));
    const completed = new Set(journal.completedSessionIds);
    const initialBinding = readBinding({ rootDir: plan.root });
    const atPreimage = initialBinding.status === "bound"
      && initialBinding.stateSha256 === plan.stateSha256
      && initialBinding.revision === plan.revision
      && canonicalJson(initialBinding.sessionCleanup) === canonicalJson(plan.sessionCleanup);
    const atPostimage = initialBinding.sessionCleanup === null
      && initialBinding.revision === journal.expectedPostRevision
      && initialBinding.stateSha256 === journal.expectedPostStateSha256;
    if (!atPreimage && !(new Set(["releasing", "released"]).has(journal.phase) && atPostimage)) {
      fail("WT-SESSION-RECOVERY-READBACK", "composite cleanup recovery State preimage changed");
    }
    if (atPreimage) {
      for (const expected of plan.orphanDescriptors) {
        if (completed.has(expected.sessionId)) continue;
        let active = listDescriptors(plan.root);
        const activeById = new Map(active.map((entry) => [entry.sessionId, entry]));
        for (const observed of active) {
          if (!expectedById.has(observed.sessionId) || completed.has(observed.sessionId)) {
            fail("WT-SESSION-RECOVERY-PLAN", "active orphan descriptor set changed");
          }
        }
        const observedActive = activeById.get(expected.sessionId);
        if (journal.pendingSessionId === null) {
          if (!observedActive
            || observedActive.descriptorSha256 !== expected.descriptorSha256) {
            fail("WT-SESSION-RECOVERY-PLAN", "orphan descriptor disappeared before write-ahead retirement");
          }
          journal = updateCompositeJournal(paths, journal, {
            phase: "retiring",
            pendingSessionId: expected.sessionId,
          }, journalSecurity);
        } else if (journal.pendingSessionId !== expected.sessionId) {
          fail("WT-SESSION-RECOVERY-JOURNAL", "composite recovery pending descriptor changed");
        }
        active = listDescriptors(plan.root);
        const current = active.find((entry) => entry.sessionId === expected.sessionId);
        if (current) {
          if (current.descriptorSha256 !== expected.descriptorSha256) {
            fail("WT-SESSION-RECOVERY-PLAN", "orphan descriptor digest changed");
          }
          const retirement = inspectRetirement(plan.root, expected.sessionId, {
            expectedDescriptorSha256: expected.descriptorSha256,
          });
          if (retirement.status !== "retirable"
            || retirement.ownerStatus !== expected.ownerStatus
            || retirement.descriptorSha256 !== expected.descriptorSha256) {
            fail("WT-SESSION-RECOVERY-PLAN", "orphan descriptor retirement binding changed");
          }
          const descriptor = loadDescriptor(plan.root, expected.sessionId, {
            expectedDescriptorSha256: expected.descriptorSha256,
          });
          backupBeforeMutation(plan.root, deps, `session-descriptor.${descriptor.sessionId}`, descriptor.path);
          retireDescriptor(plan.root, {
            sessionId: descriptor.sessionId,
            descriptorSha256: descriptor.descriptorSha256,
            ownerNonce: descriptor.ownerNonce,
          });
          deps.compositeCrashFn?.("after-retire-before-journal", {
            sessionId: expected.sessionId,
            planSha256: plan.planSha256,
          });
        }
        completed.add(expected.sessionId);
        journal = updateCompositeJournal(paths, journal, {
          phase: "prepared",
          pendingSessionId: null,
          completedSessionIds: [...completed].sort(),
        }, journalSecurity);
      }
      if (listDescriptors(plan.root).length !== 0
        || completed.size !== plan.orphanDescriptors.length) {
        fail("WT-SESSION-RECOVERY-READBACK", "composite retirement did not clear the exact orphan set");
      }
      if (journal.phase !== "retired") {
        journal = updateCompositeJournal(paths, journal, {
          phase: "retired",
          pendingSessionId: null,
          completedSessionIds: [...completed].sort(),
        }, journalSecurity);
      }
    }
    let currentBinding = readBinding({ rootDir: plan.root });
    if (currentBinding.status === "bound") {
      if (currentBinding.stateSha256 !== plan.stateSha256
        || currentBinding.revision !== plan.revision
        || canonicalJson(currentBinding.sessionCleanup) !== canonicalJson(plan.sessionCleanup)
        || listDescriptors(plan.root).length !== 0) {
        fail("WT-SESSION-RECOVERY-READBACK", "composite release preimage changed");
      }
      journal = updateCompositeJournal(paths, journal, { phase: "releasing" }, journalSecurity);
      backupOnboardingPrivateState(plan.root, deps);
      const released = deps.releaseOnboardingSessionCleanupFn ? deps.releaseOnboardingSessionCleanupFn({
        rootDir: plan.root,
        expectedStateSha256: plan.stateSha256,
        expectedRevision: plan.revision,
        sessionCleanup: plan.sessionCleanup,
      }) : releaseLostSessionCleanupBinding({ plan, expectedPlanSha256, activate: true, scriptPath, deps });
      if (released.status !== "released" || released.sessionCleanup !== null
        || released.revision !== journal.expectedPostRevision
        || released.stateSha256 !== journal.expectedPostStateSha256) {
        fail("WT-SESSION-RECOVERY-READBACK", "composite cleanup recovery did not release the exact lost State handle");
      }
      deps.compositeCrashFn?.("after-release-before-journal", {
        planSha256: plan.planSha256,
        stateSha256: released.stateSha256,
      });
      journal = updateCompositeJournal(paths, journal, {
        phase: "released",
      }, journalSecurity);
      currentBinding = readBinding({ rootDir: plan.root });
    } else if (journal.phase === "releasing"
      && currentBinding.sessionCleanup === null
      && currentBinding.revision === journal.expectedPostRevision
      && currentBinding.stateSha256 === journal.expectedPostStateSha256) {
      journal = updateCompositeJournal(paths, journal, {
        phase: "released",
      }, journalSecurity);
    }
    if (journal.phase !== "released"
      || currentBinding.sessionCleanup !== null
      || currentBinding.revision !== journal.expectedPostRevision
      || currentBinding.stateSha256 !== journal.expectedPostStateSha256
      || listDescriptors(plan.root).length !== 0) {
      fail("WT-SESSION-RECOVERY-READBACK", "composite cleanup recovery final readback is invalid");
    }
    return {
      schema: SESSION_CLEANUP_RECOVERY_APPLY_SCHEMA,
      status: "recovered",
      root: plan.root,
      planSha256: plan.planSha256,
      stateSha256: currentBinding.stateSha256,
      revision: currentBinding.revision,
      retiredDescriptorCount: plan.orphanDescriptors.length,
      mutated: !beganReleased,
    };
  } finally {
    releaseCompositeLock(paths, ownedLock, journalSecurity);
  }
}

export function descriptorRecoveryBinding(descriptor) {
  return {
    sessionId: descriptor.sessionId,
    descriptorSha256: descriptor.descriptorSha256,
    ownerStatus: descriptor.ownerStatus,
  };
}

export const ORPHAN_ARCHIVE_PLAN_SCHEMA = "pipeline.session-orphan-archive-plan.v1";

export const ORPHAN_ARCHIVE_APPLY_SCHEMA = "pipeline.session-orphan-archive-apply.v1";
