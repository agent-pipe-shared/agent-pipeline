// SPDX-License-Identifier: SUL-1.0
// Guard module "verify-journal-cli-support" (layer 0), split out of verify-journal.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { createHash, randomBytes } from "node:crypto";
import { closeSync, fstatSync, fsyncSync, ftruncateSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, writeFileSync, writeSync } from "node:fs";
import { constants as osConstants } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { VERIFY_PROGRESS_SCHEMA, digestJson, planVerifyResume } from "../lib/verify-resume.mjs";
import { readOnboardingSessionCleanupBinding } from "../lib/onboarding-continuity.mjs";
import { loadSessionDescriptor, registerTemporaryIntent } from "../lib/worktree-lifecycle.mjs";
import { assessWindowsPrivatePath, hardenWindowsPrivateDirectory } from "../lib/windows-private-state.mjs";
import { observeNativeWindowsProcess } from "../lib/windows-native-process-observer.mjs";
import { readWindowsOwnedAuthorityFile, publishWindowsOwnedAuthorityFile, createWindowsOwnedAuthorityDirectory, inspectWindowsOwnedAuthorityPath, observeWindowsAuthorityAncestor } from "../lib/windows-owned-authority-backend.mjs";
import { registerVerifyRunRecord } from "../lib/verify-run-record.mjs";
import { redactResidualHostPaths } from "./capture-evidence.mjs";

export const MAX_LOG_BYTES = 16 * 1024 * 1024;

// KEEP (C19): a red suite leaves a bounded, redacted excerpt next to its full log.
export const RED_EXCERPT_MAX_LINES = 200;

export const RED_EXCERPT_MAX_BYTES = 64 * 1024;

const SECRET_ASSIGNMENT = /\b([A-Za-z0-9_]*(?:TOKEN|SECRET|PASSWORD|PASSWD|API[_-]?KEY|PRIVATE[_-]?KEY)[A-Za-z0-9_]*)\s*[=:]\s*\S+/giu;

/** Pure: header (suite, exit code, suite file) plus the last 200 lines, at most 64 KiB, redacted. Never reads the environment. */
export function buildRedExcerpt({ suiteName, suiteFile, exitCode, logBytes }) {
  const lines = Buffer.from(logBytes).toString("utf8").split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  const tail = lines.slice(-RED_EXCERPT_MAX_LINES);
  const header = `suite: ${suiteName}\nexit: ${exitCode}\nfile: ${suiteFile}\nexcerpt: last ${tail.length} of ${lines.length} lines\n---\n`;
  let body = redactResidualHostPaths(tail.join("\n")).replace(SECRET_ASSIGNMENT, "$1=<redacted>");
  let bytes = Buffer.from(body);
  const room = Math.max(0, RED_EXCERPT_MAX_BYTES - Buffer.byteLength(header));
  if (bytes.length > room) bytes = bytes.subarray(bytes.length - room);
  body = bytes.toString("utf8");
  return Buffer.from(`${header}${body}\n`).subarray(0, RED_EXCERPT_MAX_BYTES);
}

const SHA256 = /^[a-f0-9]{64}$/u;

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;

const RUN_MANIFEST_SCHEMA = "pipeline.verify-run-manifest.v1";

export const RUN_TERMINAL_SCHEMA = "pipeline.verify-run-terminal.v1";

const CLEANUP_REGISTRATION_SCHEMA = "pipeline.verify-cleanup-registration.v1";

const RUN_LOCK_SCHEMA = "pipeline.verify-run-lock.v1";

export function sha(bytes) { return createHash("sha256").update(bytes).digest("hex"); }

export function now(clock) { return new Date(clock()).toISOString(); }

export function verifySuiteArtifactName(id) {
  if (!SAFE_ID.test(id)) throw new TypeError("VERIFY-SUITE-ID");
  return sha(id);
}

export function linuxProcessGroupIdentity(pid) {
  if (process.platform !== "linux") return null;
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    const fields = stat.slice(stat.lastIndexOf(")") + 2).trim().split(/\s+/u);
    return { pid, state: fields[0], pgrp: Number(fields[2]), session: Number(fields[3]), startId: fields[19] };
  } catch { return null; }
}

function linuxProcessGroupMembers(groupId) {
  if (process.platform !== "linux") return null;
  let names;
  try { names = readdirSync("/proc"); } catch { return null; }
  const members = [];
  for (const name of names) {
    if (!/^\d+$/u.test(name)) continue;
    const identity = linuxProcessGroupIdentity(Number(name));
    if (identity?.pgrp === groupId) members.push(identity);
  }
  return members;
}

function delay(ms) { return new Promise((resolveDelay) => setTimeout(resolveDelay, ms)); }

export async function terminateOwnedGroup(child, identity, graceMs = 750) {
  if (process.platform !== "linux" || !identity || identity.pid !== child.pid
    || identity.pgrp !== child.pid || identity.session !== child.pid) {
    try { child.kill("SIGTERM"); } catch {}
    return { proven: false, identity, remaining: null, method: "direct-child-only" };
  }
  const current = linuxProcessGroupIdentity(child.pid);
  if (!current || current.startId !== identity.startId || current.pgrp !== identity.pgrp || current.session !== identity.session) {
    return { proven: false, identity, remaining: null, method: "identity-drift" };
  }
  try { process.kill(-child.pid, "SIGTERM"); } catch (error) { if (error?.code !== "ESRCH") return { proven: false, identity, remaining: null, method: "term-refused" }; }
  await Promise.race([new Promise((resolveClose) => child.once("close", resolveClose)), delay(graceMs)]);
  let remaining = linuxProcessGroupMembers(child.pid);
  if (remaining === null) return { proven: false, identity, remaining: null, method: "group-read-unavailable" };
  if (remaining.length > 0) {
    const currentLeader = linuxProcessGroupIdentity(child.pid);
    if (currentLeader && currentLeader.startId !== identity.startId) return { proven: false, identity, remaining, method: "identity-drift" };
    try { process.kill(-child.pid, "SIGKILL"); } catch (error) { if (error?.code !== "ESRCH") return { proven: false, identity, remaining, method: "kill-refused" }; }
    await Promise.race([new Promise((resolveClose) => child.once("close", resolveClose)), delay(graceMs)]);
    remaining = linuxProcessGroupMembers(child.pid);
  }
  return { proven: Array.isArray(remaining) && remaining.length === 0, identity, remaining, method: "verified-process-group" };
}

function ownerMatches(info) { return typeof process.getuid !== "function" || info.uid === process.getuid(); }

function processStartIdentity(pid) {
  if(process.platform==='win32'){const observed=observeNativeWindowsProcess({pid});if(observed.status!=='present')throw new Error('VERIFY-JOURNAL-PROCESS-UNAVAILABLE');return observed.process.start;}
  if (process.platform !== "linux") return `pid-${pid}`;
  try { return readFileSync(`/proc/${pid}/stat`, "utf8").trim().split(" ")[21] || `pid-${pid}`; }
  catch { return `pid-${pid}`; }
}

export function processIdentityAlive(pid, startId) {
  if(process.platform==='win32'){
    if(!Number.isSafeInteger(pid)||pid<1||typeof startId!=='string'||!/^\d+$/.test(startId))return true;
    const observed=observeNativeWindowsProcess({pid});if(observed.status==='absent')return false;
    return observed.status!=='present'||observed.process.start===startId;
  }
  if (!Number.isSafeInteger(pid) || pid < 1 || typeof startId !== "string") return true;
  try { process.kill(pid, 0); } catch (error) { return error?.code !== "ESRCH"; }
  return processStartIdentity(pid) === startId;
}

function verifyRunLock(runId, status, clock) {
  return {
    schema: RUN_LOCK_SCHEMA,
    runId,
    pid: process.pid,
    processStartId: processStartIdentity(process.pid),
    owner: "current-os-user",
    status,
    closedAt: status === "closed" ? now(clock) : null,
  };
}

function validRunLock(value, runId) {
  const keys = ["schema", "runId", "pid", "processStartId", "owner", "status", "closedAt"];
  return value && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).length === keys.length && Object.keys(value).every((key) => keys.includes(key))
    && value.schema === RUN_LOCK_SCHEMA && value.runId === runId
    && Number.isSafeInteger(value.pid) && value.pid > 0 && typeof value.processStartId === "string"
    && /^(?:\d+|pid-\d+)$/u.test(value.processStartId) && value.owner === "current-os-user"
    && new Set(["active", "closed"]).has(value.status)
    && (value.status === "active" ? value.closedAt === null
      : typeof value.closedAt === "string" && !Number.isNaN(Date.parse(value.closedAt)));
}

export function assertPhysicalDirectory(path, { privateState = false, created = false } = {}) {
  const absolute = resolve(path);
  const info = lstatSync(path);
  if (!info.isDirectory() || info.isSymbolicLink() || realpathSync(absolute) !== absolute || !ownerMatches(info)) throw new Error("VERIFY-JOURNAL-DIRECTORY-UNSAFE");
  if (privateState) {
    if (process.platform === "win32") {
      const assurance = created ? hardenWindowsPrivateDirectory(absolute) : assessWindowsPrivatePath(absolute);
      if (assurance.status !== "secure") throw new Error("VERIFY-JOURNAL-WINDOWS-ASSURANCE");
    } else if ((info.mode & 0o077) !== 0) throw new Error("VERIFY-JOURNAL-DIRECTORY-NOT-PRIVATE");
  }
  return absolute;
}

function ensurePrivateDirectory(path) {
  if(process.platform==='win32')return verifyWindowsDirectory(path,false);
  let created = false;
  try { mkdirSync(path, { mode: 0o700 }); created = true; } catch (error) { if (error?.code !== "EEXIST") throw error; }
  return assertPhysicalDirectory(path, { privateState: true, created });
}

export function regularPrivateFile(path) {
  try {
    const info = lstatSync(path);
    if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || !ownerMatches(info)) return false;
    if (process.platform === "win32") return assessWindowsPrivatePath(path).status === "secure" && assessWindowsPrivatePath(dirname(path)).status === "secure";
    return (info.mode & 0o077) === 0;
  } catch { return false; }
}

export function regularPhysicalFile(path) {
  try { const info = lstatSync(path); return info.isFile() && !info.isSymbolicLink() && info.nlink === 1 && ownerMatches(info) && realpathSync(path) === resolve(path); } catch { return false; }
}

export function writeDurable(path, bytes, flag) {
  if(process.platform==='win32'){verifyWindowsWrite(path,bytes,flag);return;}
  const fd = openSync(path, flag, 0o600);
  try { writeFileSync(fd, bytes); fsyncSync(fd); } finally { closeSync(fd); }
  if (!regularPrivateFile(path)) throw new Error("VERIFY-JOURNAL-FILE-NOT-PRIVATE");
}

function directoryDurability(path) {
  if(process.platform==='win32')return verifyWindowsDirectoryDurability(path);
  let fd = null;
  try {
    fd = openSync(path, "r");
    fsyncSync(fd);
    return "fsync-confirmed";
  } catch {
    return "directory-handle-unavailable";
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

export function atomicJson(path, value) {
  if(process.platform==='win32'){verifyWindowsWrite(path,Buffer.from(JSON.stringify(value)+'\n'),'replace');return directoryDurability(dirname(path));}
  const temp = join(dirname(path), `.${basename(path)}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`);
  writeDurable(temp, Buffer.from(`${JSON.stringify(value)}\n`), "wx");
  renameSync(temp, path);
  return directoryDurability(dirname(path));
}

function resolveRunsRoot(gitCommonDir) {
  if (!isAbsolute(gitCommonDir)) throw new Error("VERIFY-JOURNAL-GIT-COMMON");
  const common = realpathSync(gitCommonDir);
  if (common !== resolve(gitCommonDir)) throw new Error("VERIFY-JOURNAL-GIT-COMMON");
  assertPhysicalDirectory(common);
  verifyWindowsRegisterCommon(common);
  const pipeline = join(common, "agent-pipeline");
  const verify = join(pipeline, "verify");
  const runs = join(verify, "runs");
  for (const path of [pipeline, verify, runs]) ensurePrivateDirectory(path);
  return runs;
}

function cleanupReceiptSha256(receipt) { const { receiptSha256: omitted, ...body } = receipt ?? {}; return digestJson(body); }

export function sealVerifyCleanupRegistration(fields) {
  const receipt = { schema: CLEANUP_REGISTRATION_SCHEMA, ...structuredClone(fields), receiptSha256: "0".repeat(64) };
  receipt.receiptSha256 = cleanupReceiptSha256(receipt);
  const keys = ["schema", "status", "runId", "runPath", "sessionId", "descriptorSha256", "resourceId", "registeredAt", "receiptSha256"];
  if (!receipt || Object.keys(receipt).length !== keys.length || Object.keys(receipt).some((key) => !keys.includes(key))
    || receipt.schema !== CLEANUP_REGISTRATION_SCHEMA || receipt.status !== "registered" || !SAFE_ID.test(receipt.runId)
    || !isAbsolute(receipt.runPath) || !SAFE_ID.test(receipt.sessionId) || !SHA256.test(receipt.descriptorSha256)
    || !SAFE_ID.test(receipt.resourceId) || new Date(receipt.registeredAt).toISOString() !== receipt.registeredAt
    || receipt.receiptSha256 !== cleanupReceiptSha256(receipt)) throw new TypeError("VERIFY-CLEANUP-REGISTRATION-INVALID");
  return Object.freeze(receipt);
}

export function validateCleanupRegistration(receipt, { runId, runPath }) {
  try {
    const checked = sealVerifyCleanupRegistration({ status: receipt.status, runId: receipt.runId, runPath: receipt.runPath, sessionId: receipt.sessionId, descriptorSha256: receipt.descriptorSha256, resourceId: receipt.resourceId, registeredAt: receipt.registeredAt });
    return checked.receiptSha256 === receipt.receiptSha256 && checked.runId === runId && checked.runPath === runPath;
  } catch { return false; }
}

// ALFRED-RDY-20261005 (PO decision "Readiness root fix", 2026-10-05): Verify is a tool run, not a
// session. A session-less checkout (no bound session cleanup to borrow -- a CI runner, or a repository
// whose session never bound one) no longer starts a session descriptor or a cleanup binding for the
// run. The run records its own cleanup duty ("remove the unsealed run directory") in a separate private
// run record (lib/verify-run-record.mjs) with PID and process start evidence. A killed run leaves a
// STALE record that the next Verify (or a typed sweep) settles without a signature, and no run record
// is ever visible to session readiness. An existing bound session cleanup is still BORROWED for the
// run directory intent exactly as before and is never released here.
export function ensureVerifyRunRecordsDirectory(directory) {
  for (const path of [dirname(dirname(directory)), dirname(directory), directory]) ensurePrivateDirectory(path);
}

export const VERIFY_PRIVATE_DIRECTORY_HINT = "HINT: this filesystem reports permissive modes for every path (a WSL /mnt/<drive> DrvFs checkout is the known case), so the private journal directory cannot be created here; clone the repository into the Linux home and run Verify there.";

// The outer code stays VERIFY-CLEANUP-REGISTRATION-REQUIRED (callers match on it); the original
// failure is preserved as `cause` and named in the message, with a typed hint for the not-private case.
export function registerRunRecordOwner({ gitCommonDir, runId, runPath, registerRecord = registerVerifyRunRecord }) {
  verifyWindowsRegisterCommon(gitCommonDir);
  let written;
  try {
    written = registerRecord({
      gitCommonDir,
      runId,
      runPath,
      processStartId: processStartIdentity(process.pid),
      ensureDirectory: ensureVerifyRunRecordsDirectory,
    });
  } catch (cause) {
    const original = typeof cause?.message === "string" && cause.message !== "" ? cause.message : String(cause?.code ?? "unknown");
    const hint = original.includes("VERIFY-JOURNAL-DIRECTORY-NOT-PRIVATE") ? ` ${VERIFY_PRIVATE_DIRECTORY_HINT}` : "";
    throw new Error(`VERIFY-CLEANUP-REGISTRATION-REQUIRED (cause: ${original})${hint}`, { cause });
  }
  return {
    descriptor: null,
    owner: null,
    runRecord: { gitCommonDir, runId },
    receipt: sealVerifyCleanupRegistration({
      status: "registered",
      runId,
      runPath,
      sessionId: `verify-run-${sha(runId).slice(0, 32)}`,
      descriptorSha256: written.recordSha256,
      resourceId: `verify-${sha(runId).slice(0, 32)}`,
      registeredAt: new Date().toISOString(),
    }),
  };
}

export function registerBoundVerifyRun({ repoRoot, gitCommonDir, runId, runPath }) {
  let binding;
  try { binding = readOnboardingSessionCleanupBinding({ rootDir: repoRoot }); }
  catch { throw new Error("VERIFY-CLEANUP-REGISTRATION-REQUIRED"); }
  if (binding.status !== "bound" || binding.sessionCleanup === null) {
    return registerRunRecordOwner({ gitCommonDir, runId, runPath });
  }
  const descriptor = loadSessionDescriptor(repoRoot, binding.sessionCleanup.sessionId, {
    expectedDescriptorSha256: binding.sessionCleanup.descriptorSha256,
  });
  const resourceId = `verify-${sha(runId).slice(0, 32)}`;
  registerTemporaryIntent(repoRoot, {
    sessionId: descriptor.sessionId,
    ownerNonce: descriptor.ownerNonce,
    resourceId,
    type: "verify-run-directory",
    path: runPath,
    contentClass: "verify-recovery",
    soleCopy: false,
    cleanupPolicy: "remove-directory",
  });
  return {
    descriptor,
    owner: null,
    runRecord: null,
    receipt: sealVerifyCleanupRegistration({
      status: "registered",
      runId,
      runPath,
      sessionId: descriptor.sessionId,
      descriptorSha256: descriptor.descriptorSha256,
      resourceId,
      registeredAt: new Date().toISOString(),
    }),
  };
}

export function pathPresent(path) {
  try { lstatSync(path); return true; } catch (error) { return error?.code !== "ENOENT"; }
}

// Idempotent close of the run lock; a lock still marked active by a live writer (this very process)
// would otherwise make the registered run directory un-drainable.
export function closeRunLock(run, runId, clock) {
  if (run.lockClosed === true) return;
  if(process.platform!=='win32')run.lockClosed = true;
  const closed = Buffer.from(`${JSON.stringify(verifyRunLock(runId, "closed", clock))}\n`);
  if(process.platform==='win32'){verifyWindowsWrite(run.lockPath,closed,'replace');run.lockClosed=true;return;}
  try { ftruncateSync(run.lockFd, 0); writeSync(run.lockFd, closed, 0, closed.length, 0); fsyncSync(run.lockFd); } finally { closeSync(run.lockFd); }
}

const OWNER_EXIT_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"].filter((name) => name in osConstants.signals);

// While this invocation owns a session descriptor + binding it also owns the way the process can
// end around it. The FIRST termination signal asks the run to wind down gracefully (the child
// group is stopped and the interruption sealed by the normal path) and, unless the caller's own
// `signal` already handles that delivery, the process then exits with the conventional 128+signo
// code once the owner is retired. A SECOND signal forces the exit immediately; the `exit` listener
// -- which also covers an uncaught exception and any process.exit() -- retires the owner
// synchronously on the way out. Native Windows cannot deliver SIGINT/SIGTERM to a handler via
// kill(), but console Ctrl+C, Ctrl+Break (SIGBREAK) and console close (SIGHUP) do reach it.
export function guardInvocationOwnerExit({ callerSignal, cancellation, retire }) {
  let deliveries = 0;
  let exitSignal = null;
  const onExit = () => {
    try { retire(); } catch (error) {
      try { process.stderr.write(`VERIFY-OWNER-CLEANUP-REQUIRED: ${error?.message ?? error}\n`); } catch { /* nothing left to report to */ }
    }
  };
  const listeners = OWNER_EXIT_SIGNALS.map((name) => {
    const listener = () => {
      deliveries += 1;
      if (deliveries > 1) process.exit(128 + osConstants.signals[name]);
      if (callerSignal?.aborted !== true) exitSignal = name;
      cancellation.abort(name);
    };
    process.on(name, listener);
    return [name, listener];
  });
  process.on("exit", onExit);
  return {
    exitCode: () => (exitSignal === null ? null : 128 + osConstants.signals[exitSignal]),
    dispose() {
      for (const [name, listener] of listeners) process.removeListener(name, listener);
      process.removeListener("exit", onExit);
    },
  };
}

export function createVerifyRun({ gitCommonDir, runId, candidate, policySha256, suites, cleanupRegistration, clock = Date.now }) {
  if (!SAFE_ID.test(runId) || !SHA256.test(policySha256) || !Array.isArray(suites) || suites.length === 0) throw new TypeError("VERIFY-JOURNAL-INPUT");
  planVerifyResume({ runId, candidate, suites, policySha256 });
  const common = assertPhysicalDirectory(realpathSync(gitCommonDir));
  verifyWindowsRegisterCommon(common);
  const runDir = join(common, "agent-pipeline", "verify", "runs", runId);
  if (!validateCleanupRegistration(cleanupRegistration, { runId, runPath: runDir })) throw new Error("VERIFY-CLEANUP-REGISTRATION-REQUIRED");
  const runsRoot = resolveRunsRoot(gitCommonDir);
  if(process.platform==='win32')verifyWindowsDirectory(runDir,true);else{mkdirSync(runDir, { mode: 0o700 });
  assertPhysicalDirectory(runDir, { privateState: true, created: true });}
  const logsDir = join(runDir, "logs");
  const receiptsDir = join(runDir, "receipts");
  ensurePrivateDirectory(logsDir);
  ensurePrivateDirectory(receiptsDir);
  const lockPath = join(runDir, "run.lock");
  const lockFd = process.platform==='win32'?null:openSync(lockPath, "wx", 0o600);
  if(process.platform==='win32')verifyWindowsWrite(lockPath,Buffer.from(JSON.stringify(verifyRunLock(runId,"active",clock))+"\n"),"wx");
  else{writeFileSync(lockFd, `${JSON.stringify(verifyRunLock(runId, "active", clock))}\n`);
  fsyncSync(lockFd);}
  if (!regularPrivateFile(lockPath)) throw new Error("VERIFY-JOURNAL-LOCK-NOT-PRIVATE");
  const durability = { regularFiles: process.platform==='win32'?"native-flush-confirmed":"fsync-confirmed", directoryEntries: directoryDurability(runDir) };
  const manifest = {
    schema: RUN_MANIFEST_SCHEMA,
    runId,
    candidate,
    policySha256,
    suites: suites.map((suite) => ({ id: suite.id, implementationSha256: suite.implementationSha256, inputs: suite.inputs, environmentContractSha256: suite.environmentContractSha256, dependsOn: suite.dependsOn, caseCompletion: suite.caseCompletion ?? null })),
    cleanupRegistration,
    durability,
    startedAt: now(clock),
    manifestSha256: null,
  };
  const { manifestSha256: omittedManifestSha256, ...manifestBody } = manifest;
  manifest.manifestSha256 = digestJson(manifestBody);
  atomicJson(join(runDir, "manifest.json"), manifest);
  return { runsRoot, runDir, logsDir, receiptsDir, journalPath: join(runDir, "progress.jsonl"), lockPath, lockFd, manifest };
}

export function readPrivateBytes(path) {
  if(process.platform==='win32'){try{return verifyWindowsRead(path).bytes;}catch{return null;}}
  try {
    assertPhysicalDirectory(dirname(path), { privateState: true });
    if (!regularPrivateFile(path) || realpathSync(path) !== resolve(path)) return null;
    const before = lstatSync(path);
    const fd = openSync(path, "r");
    try {
      const opened = fstatSync(fd);
      if (opened.dev !== before.dev || opened.ino !== before.ino || opened.size !== before.size || !opened.isFile() || opened.nlink !== 1 || !ownerMatches(opened)) return null;
      return readFileSync(fd);
    } finally { closeSync(fd); }
  } catch { return null; }
}

function readJson(path) {
  const bytes = readPrivateBytes(path);
  if (bytes === null) return null;
  try { return JSON.parse(bytes.toString("utf8")); } catch { return null; }
}

function validManifest(value, directory) {
  if (!value || value.schema !== RUN_MANIFEST_SCHEMA || value.runId !== basename(directory) || !Array.isArray(value.suites) || !SHA256.test(value.policySha256) || !SHA256.test(value.manifestSha256)) return false;
  const { manifestSha256, ...body } = value;
  return digestJson(body) === manifestSha256
    && validateCleanupRegistration(value.cleanupRegistration, { runId: value.runId, runPath: directory });
}

function reusableRunLock(directory) {
  const lock = readJson(join(directory, "run.lock"));
  if (!validRunLock(lock, basename(directory))) return false;
  return lock.status === "closed" || !processIdentityAlive(lock.pid, lock.processStartId);
}

export function loadVerifyResumeArtifacts({ runsRoot, currentRunId, suites }) {
  const receipts = {};
  const logs = {};
  let directories = [];
  try {
    assertPhysicalDirectory(runsRoot, { privateState: true });
    directories = readdirSync(runsRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.isSymbolicLink() && entry.name !== currentRunId && SAFE_ID.test(entry.name))
      .map((entry) => {
        const path = join(runsRoot, entry.name);
        assertPhysicalDirectory(path, { privateState: true });
        return { path, mtimeMs: lstatSync(path).mtimeMs };
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs || b.path.localeCompare(a.path))
      .map((entry) => entry.path);
  } catch { return { receipts, logs }; }
  for (const suite of suites) {
    for (const directory of directories) {
      try {
        assertPhysicalDirectory(directory, { privateState: true });
        assertPhysicalDirectory(join(directory, "receipts"), { privateState: true });
        assertPhysicalDirectory(join(directory, "logs"), { privateState: true });
      } catch { continue; }
      const manifest = readJson(join(directory, "manifest.json"));
      if (!validManifest(manifest, directory) || !reusableRunLock(directory)
        || !manifest.suites.some((entry) => entry?.id === suite.id)) continue;
      const receipt = readJson(join(directory, "receipts", `${verifySuiteArtifactName(suite.id)}.json`));
      if (!receipt) continue;
      if (receipt.runId !== basename(directory)) {
        receipts[suite.id] = { ...receipt, receiptSha256: "0".repeat(64) };
        break;
      }
      receipts[suite.id] = receipt;
      const logPath = join(directory, "logs", `${verifySuiteArtifactName(suite.id)}.log`);
      const bytes = readPrivateBytes(logPath);
      if (bytes !== null) {
        const relativePath = relative(directory, logPath).split(sep).join("/");
        logs[suite.id] = { path: relativePath, fileSha256: sha(bytes), byteLength: bytes.length, truncated: receipt.log?.truncated === true };
      }
      break;
    }
  }
  return { receipts, logs };
}

// RESUME (C19): load an explicitly named earlier run of the SAME clone as the source of already-completed suites.
// Keys on suite name + candidate commit + tree + a `completed`/`resumed` journal entry whose receipt exits 0 and whose
// log is intact. A suite whose last entry is `started` (the interruption point) is simply absent from the result and re-runs.
// A source run of a different candidate is refused with a typed error and nothing is skipped.
export function loadVerifyResumeSource({ runsRoot, sourceRunId, currentRunId, candidate, registrations }) {
  if (typeof sourceRunId !== "string" || !SAFE_ID.test(sourceRunId) || sourceRunId === currentRunId) throw new Error("VERIFY-RESUME-SOURCE-INVALID");
  const directory = join(runsRoot, sourceRunId);
  try {
    assertPhysicalDirectory(directory, { privateState: true });
  } catch { throw new Error(`VERIFY-RESUME-SOURCE-MISSING:${sourceRunId}`); }
  const manifest = readJson(join(directory, "manifest.json"));
  if (!validManifest(manifest, directory)) throw new Error(`VERIFY-RESUME-SOURCE-INVALID:${sourceRunId}`);
  if (manifest.candidate?.commit !== candidate.commit || manifest.candidate?.tree !== candidate.tree) throw new Error(`VERIFY-RESUME-CANDIDATE-MISMATCH:${sourceRunId}`);
  if (!reusableRunLock(directory)) throw new Error(`VERIFY-RESUME-SOURCE-ACTIVE:${sourceRunId}`);
  const journal = readPrivateBytes(join(directory, "progress.jsonl"));
  const last = new Map();
  for (const line of (journal === null ? "" : journal.toString("utf8")).split("\n")) {
    if (line.trim() === "") continue;
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    if (event?.schema === VERIFY_PROGRESS_SCHEMA && event.candidate?.commit === candidate.commit && event.candidate?.tree === candidate.tree) last.set(event.suite, event);
  }
  const resumable = new Map();
  for (const registration of registrations) {
    const event = last.get(registration.id);
    if (!event || (event.state !== "completed" && event.state !== "resumed")) continue;
    const artifactName = verifySuiteArtifactName(registration.id);
    const receipt = readJson(join(directory, "receipts", `${artifactName}.json`));
    if (!receipt || receipt.status !== "completed" || receipt.exitCode !== 0 || receipt.runId !== sourceRunId
      || receipt.receiptSha256 !== event.receiptSha256
      || receipt.candidate?.commit !== candidate.commit || receipt.candidate?.tree !== candidate.tree
      || receipt.implementationSha256 !== registration.implementationSha256
      || receipt.environmentContractSha256 !== registration.environmentContractSha256
      || digestJson(receipt.inputs) !== digestJson(registration.inputs)) continue;
    const logPath = join(directory, "logs", `${artifactName}.log`);
    const bytes = readPrivateBytes(logPath);
    if (bytes === null || sha(bytes) !== receipt.log?.fileSha256 || bytes.length !== receipt.log?.byteLength || receipt.log?.truncated === true) continue;
    resumable.set(registration.id, { receipt, log: { path: relative(directory, logPath).split(sep).join("/"), fileSha256: sha(bytes), byteLength: bytes.length, truncated: false } });
  }
  return resumable;
}

// ADR-0065 candidate (b): Tier-B narrowing is a lookup keyed by suite name/id, not a suite
// registration field -- so opting a suite in never needs an edit to the top-level Verify entry
// point (TP-3-protected, no active Guard Maintenance Window this session; its own TP-3 guard
// pattern matches only that one file, so this file and its own test are unaffected). A suite
// absent from this table stays Tier A. The default table is overridable via
// compileVerifySuites/runVerifyJournal's `tierBDeclarations` parameter purely so tests can
// exercise the mechanism against a synthetic suite without ever touching this production table.
export const TIER_B_DECLARATIONS = Object.freeze({
  // Confirmed live before this dispatch: this suite performs zero filesystem/child-process I/O
  // beyond importing its one dependency, and needs no --allow-fs-write at all.
  "human-role-label-tests": Object.freeze({
    reads: Object.freeze([
      "plugins/pipeline-core/lib/human-role-labels.mjs",
      "plugins/pipeline-core/lib/human-role-labels.test.mjs",
    ]),
  }),
  // ADR-0065 candidate (c): same shape as human-role-label-tests above. Confirmed live before
  // this dispatch: recovery-preview-attestation.mjs has zero imports of its own (pure module,
  // no fs/child_process), so its test's entire real input is these two files; no --allow-fs-write
  // needed.
  "recovery-preview-attestation-tests": Object.freeze({
    reads: Object.freeze([
      "plugins/pipeline-core/lib/recovery-preview-attestation.mjs",
      "plugins/pipeline-core/lib/recovery-preview-attestation.test.mjs",
    ]),
  }),
  // ADR-0065 candidate (c), continuation (AGY-SWEEP-every-gate-binds-whole-tree). Same shape,
  // one of the eight candidates the 2026-08-19 progress note left for "the next dispatch in this
  // series" -- two of the eight (check-ownership-tests, sdlc-efficiency-metrics-tests) were
  // rejected this dispatch: their source pair lives outside the plugin tree, in a source-only
  // top-level script directory this table (itself inside the plugin tree) must not reference --
  // the repo's consumer-safe-paths check correctly flags that. This table stays self-referencing.
  // Confirmed live before this dispatch: control-catalog-migration.mjs has zero imports of its
  // own, and its test file imports only "node:assert/strict" plus this one module -- no fs, no
  // child_process, no os.tmpdir -- so its entire real input is these two files; confirmed by a
  // real `node --permission --allow-fs-read=<src> --allow-fs-read=<test> <test>` run (exit 0, no
  // other grant).
  "control-catalog-migration-tests": Object.freeze({
    reads: Object.freeze([
      "plugins/pipeline-core/lib/control-catalog-migration.mjs",
      "plugins/pipeline-core/lib/control-catalog-migration.test.mjs",
    ]),
  }),
  // Same dispatch, same shape. Confirmed live before this dispatch: critic-packet-governance.mjs
  // has zero imports of its own, and its test file imports only "node:assert/strict" plus this
  // one module -- no fs, no child_process, no os.tmpdir -- so its entire real input is these two
  // files; confirmed by a real `node --permission --allow-fs-read=<src> --allow-fs-read=<test>
  // <test>` run (7/7 checks passed, no other grant).
  "critic-packet-governance-tests": Object.freeze({
    reads: Object.freeze([
      "plugins/pipeline-core/lib/critic-packet-governance.mjs",
      "plugins/pipeline-core/lib/critic-packet-governance.test.mjs",
    ]),
  }),
  // ADR-0065 candidate (c), continuation (NVA-W2-TIERBDECL). Same shape, one of the two
  // remaining named candidates from the 2026-08-25 progress note that were audited but not yet
  // live-permission-tested. Confirmed live before this dispatch: parallel-dispatch-planner.mjs
  // has zero imports of its own, and its test file imports only "node:assert/strict" plus this
  // one module -- no fs, no child_process, no os.tmpdir -- so its entire real input is these two
  // files; confirmed by a real `node --permission --allow-fs-read=<src> --allow-fs-read=<test>
  // <test>` run (10/10 checks passed, no other grant).
  "parallel-dispatch-planner-tests": Object.freeze({
    reads: Object.freeze([
      "plugins/pipeline-core/lib/parallel-dispatch-planner.mjs",
      "plugins/pipeline-core/lib/parallel-dispatch-planner.test.mjs",
    ]),
  }),
  // ADR-0065 candidate (c), continuation (NVA-CF-BL11-TIERB). Same shape again. Confirmed live
  // before this dispatch: backlog-dispatch-reference.mjs has zero imports of its own, and its
  // test file imports only "node:assert/strict" and "node:test" plus this one module -- no fs,
  // no child_process, no os.tmpdir -- so its entire real input is these two files; confirmed by
  // a real `node --permission --allow-fs-read=<src> --allow-fs-read=<test> <test>` run (12/12
  // checks passed, no other grant).
  "backlog-dispatch-reference-tests": Object.freeze({
    reads: Object.freeze([
      "plugins/pipeline-core/lib/backlog-dispatch-reference.mjs",
      "plugins/pipeline-core/lib/backlog-dispatch-reference.test.mjs",
    ]),
  }),
});

// Native private journal custody; these facts do not issue authority or a cleanup proof.
const verifyWindowsFiles=new Map(),verifyWindowsFlushedDirectories=new Set();

function verifyWindowsFault(){throw new Error('VERIFY-JOURNAL-WINDOWS-ASSURANCE');}

// A git common directory a caller supplied is registered once; its parent is the repository root. Ancestors strictly above that
// root are human-controlled: still observed and bound into the facts, never refused for a foreign owner or write grant. The root
// and everything below it, and any path outside a registered common directory, keep the strict walk.
const verifyWindowsCommonDirs=new Set();

export function verifyWindowsRegisterCommon(common){if(process.platform==='win32'&&typeof common==='string'&&isAbsolute(common)&&resolve(common)===common)verifyWindowsCommonDirs.add(common);}

function verifyWindowsBoundary(path){const lower=path.toLowerCase();let best=null;for(const common of verifyWindowsCommonDirs){const c=common.toLowerCase();if((lower===c||lower.startsWith(c.endsWith('\\')?c:c+'\\'))&&(best===null||common.length>best.length))best=common;}return best===null?null:dirname(best);}

function verifyWindowsAncestors(path){const boundaryRoot=verifyWindowsBoundary(path),rows=[];let cursor=dirname(path);while(true){const row=observeWindowsAuthorityAncestor(boundaryRoot===null?{path:cursor}:{path:cursor,boundaryRoot});rows.push({path:cursor,...row});const parent=dirname(cursor);if(parent===cursor)break;cursor=parent;}return rows;}

function verifyWindowsSame(a,b){return JSON.stringify(a)===JSON.stringify(b);}

function verifyWindowsDirectory(path,exclusive){
  const absolute=resolve(path),before=verifyWindowsAncestors(absolute);let exists=true;
  try{lstatSync(absolute);}catch(error){if(error.code!=='ENOENT')throw error;exists=false;}
  if(exclusive&&exists)verifyWindowsFault();
  if(!exists){const created=createWindowsOwnedAuthorityDirectory({path:absolute});if(created.committed!==true)verifyWindowsFault();verifyWindowsFlushedDirectories.add(dirname(absolute));}
  inspectWindowsOwnedAuthorityPath({path:absolute,directory:true});
  if(!verifyWindowsSame(before,verifyWindowsAncestors(absolute)))verifyWindowsFault();return absolute;
}

function verifyWindowsRead(path){
  const before=verifyWindowsAncestors(path),read=readWindowsOwnedAuthorityFile({path,maxBytes:1048576});
  if(!verifyWindowsSame(before,verifyWindowsAncestors(path)))verifyWindowsFault();
  const previous=verifyWindowsFiles.get(path),fact={sha256:sha(read.bytes),nativeFacts:read.nativeFacts,nativeFactsSha256:read.nativeFactsSha256,helperSha256:read.helperSha256,size:read.bytes.length};
  if(previous&&!verifyWindowsSame(previous,fact))verifyWindowsFault();
  return {...read,fact};
}

function verifyWindowsWrite(path,bytes,flag){
  if(!Buffer.isBuffer(bytes)||!['wx','a','replace'].includes(flag))verifyWindowsFault();
  const before=verifyWindowsAncestors(path);let exists=true;
  try{lstatSync(path);}catch(error){if(error.code!=='ENOENT')throw error;exists=false;}
  if(flag==='wx'&&exists)verifyWindowsFault();
  let previous=null;
  if(exists){previous=verifyWindowsRead(path);if(!verifyWindowsFiles.has(path))verifyWindowsFault();}
  const output=flag==='a'&&previous?Buffer.concat([previous.bytes,bytes]):bytes;
  if(output.length>1048576)throw new Error('VERIFY-JOURNAL-WINDOWS-ARTIFACT-BOUND');
  const published=publishWindowsOwnedAuthorityFile({path,bytes:output,expectedSha256:previous?.fact.sha256??null,expectedFacts:previous?.nativeFacts??null});
  if(published.committed!==true)verifyWindowsFault();
  // A committed write whose readback fails remains a genuine partial effect.
  const read=readWindowsOwnedAuthorityFile({path,maxBytes:1048576});
  if(!read.bytes.equals(output)||read.nativeFacts!==published.nativeFacts||read.helperSha256!==published.helperSha256
    ||!verifyWindowsSame(before,verifyWindowsAncestors(path)))verifyWindowsFault();
  verifyWindowsFiles.set(path,{sha256:sha(read.bytes),nativeFacts:read.nativeFacts,nativeFactsSha256:read.nativeFactsSha256,helperSha256:read.helperSha256,size:read.bytes.length});
  verifyWindowsFlushedDirectories.add(dirname(path));
}

function verifyWindowsDirectoryDurability(path){return verifyWindowsFlushedDirectories.has(path)?'native-flush-confirmed':'directory-handle-unavailable';}
