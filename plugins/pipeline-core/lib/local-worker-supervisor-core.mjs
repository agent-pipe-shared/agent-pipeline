// SPDX-License-Identifier: SUL-1.0
// Guard module "local-worker-supervisor-core" (layer 0), split out of local-worker-supervisor.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { uptime } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { validateLocalWorkerPool } from "./local-worker-pool.mjs";
import { localSupervisorStateDigest, resolveLocalSupervisorRoot, validateLocalSupervisorState } from "./local-supervisor-state.mjs";
import { GIT_NULL_DEVICE } from "./git-null-device.mjs";

export const LOCAL_WORKER_SUPERVISOR_REQUEST_SCHEMA = "pipeline.local-worker-supervisor-request.v1";

export const LOCAL_WORKER_SUPERVISOR_PLAN_SCHEMA = "pipeline.local-worker-supervisor-plan.v1";

export const LOCAL_WORKER_SUPERVISOR_RECORD_SCHEMA = "pipeline.local-worker-supervisor-record.v1";

export const LOCAL_WORKER_SUPERVISOR_RESULT_SCHEMA = "pipeline.local-worker-supervisor-result.v1";

export const LOCAL_WORKER_SUPERVISOR_CANCEL_SCHEMA = "pipeline.local-worker-supervisor-cancel.v1";

const LOCAL_WORKER_SUPERVISOR_SEMANTIC_RULES = Object.freeze([
  "cleanup-lease-relations",
  "cross-item-uniqueness",
  "cross-worker-timing-equality",
  "digest-equality",
  "lexical-ordering",
  "relative-timing-bounds",
]);

export const LOCAL_WORKER_SUPERVISOR_REQUEST_VALIDATION_CONTRACT = Object.freeze({
  contract: "pipeline.local-worker-supervisor-validation.v1",
  structuralSchema: "local-worker-supervisor.schema.json#/$defs/request",
  semanticValidator: "validateLocalWorkerSupervisorRequest",
  acceptance: "structural-and-semantic",
  semanticRules: LOCAL_WORKER_SUPERVISOR_SEMANTIC_RULES,
});

// Resolved lazily on first use (never realpathSync at module import) so Central Snapshot installs
// that exclude scripts/fixtures/ never crash hooks with ENOENT during top-level import.
export const FIXTURE_WORKER = fileURLToPath(new URL("../scripts/fixtures/local-worker-supervisor-worker.mjs", import.meta.url));
let fixtureWorkerMemo = null;
export const fixtureWorkerPath = () => (fixtureWorkerMemo ??= realpathSync(FIXTURE_WORKER));

// Resolved on first use, not at import: a consumer that only imports this module (for example an installed package
// read under Node's permission model with reads limited to the package) must not need read access to the Node binary.
let nodeExecutableMemo = null;

export const nodeExecutable = () => (nodeExecutableMemo ??= realpathSync(process.execPath));

const SHA256 = /^[a-f0-9]{64}$/u;

const OID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;

const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;

const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;

const SAFE_PATH = /^(?!\/)(?!.*\/\/)(?!.*\/$)(?!\.{1,2}(?:\/|$))(?!.*\/\.{1,2}(?:\/|$))[A-Za-z0-9._/-]{1,512}$/u;

const MAX_RECORD_BYTES = 65_536;

export const MAX_RESULT_FILE_BYTES = 1_048_576;

export const MAX_WORKERS = 16;

export const TERMINAL = new Set(["completed", "failed", "cancelled", "timed-out", "recovery-required"]);

const RECORD_STATES = new Set(["created", "admitting", "running", "draining", "completed", "degraded", "cancelled", "recovery-required"]);

const WORKER_STATES = new Set(["created", "running", "completed", "failed", "cancelled", "timed-out", "recovery-required"]);

const CLEANUP_STATES = new Set(["active", "cleanup-pending", "cleaned", "blocked"]);

export const exact = (value, keys) => value !== null && typeof value === "object" && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));

export const sha = (value) => typeof value === "string" && SHA256.test(value);

const oid = (value) => typeof value === "string" && OID.test(value);

export const id = (value) => typeof value === "string" && ID.test(value);

export const safeInteger = (value, minimum = 0, maximum = Number.MAX_SAFE_INTEGER) =>
  Number.isSafeInteger(value) && value >= minimum && value <= maximum;

const sortedUnique = (values, predicate, maximum = 64) => Array.isArray(values)
  && values.length <= maximum
  && values.every(predicate)
  && values.every((value, index) => index === 0 || values[index - 1] < value);

export const safePath = (value) => typeof value === "string" && SAFE_PATH.test(value);

export const clone = (value) => structuredClone(value);

export const monotonicMs = () => Math.floor(uptime() * 1000);

export function canonicalLocalWorkerSupervisorJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalLocalWorkerSupervisorJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalLocalWorkerSupervisorJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function localWorkerSupervisorSha256(value) {
  return createHash("sha256").update(
    typeof value === "string" || Buffer.isBuffer(value) ? value : canonicalLocalWorkerSupervisorJson(value),
  ).digest("hex");
}

export function localWorkerSupervisorWorkerRequestSha256(worker) {
  if (!validWorkerRequest(worker)) return null;
  return localWorkerSupervisorSha256({
    taskId: worker.taskId,
    subjectSha256: worker.subjectSha256,
    leaseId: worker.leaseId,
    writePaths: worker.writePaths,
    instructionSha256: worker.instructionSha256,
    heartbeatIntervalMs: worker.heartbeatIntervalMs,
    orphanAfterMs: worker.orphanAfterMs,
  });
}

export function localWorkerSupervisorPackageSha256({ dispatchId, attempt, queueRevision, workers } = {}) {
  if (!id(dispatchId) || !safeInteger(attempt) || !safeInteger(queueRevision)
    || !Array.isArray(workers) || workers.length < 1 || workers.length > MAX_WORKERS
    || !workers.every(validWorkerRequest)
    || !workers.every((worker, index) => index === 0 || workers[index - 1].taskId < worker.taskId)) return null;
  return localWorkerSupervisorSha256({
    dispatchId,
    attempt,
    queueRevision,
    workers: workers.map((worker) => ({
      taskId: worker.taskId,
      subjectSha256: worker.subjectSha256,
      leaseId: worker.leaseId,
      writePaths: worker.writePaths,
      instructionSha256: worker.instructionSha256,
      heartbeatIntervalMs: worker.heartbeatIntervalMs,
      orphanAfterMs: worker.orphanAfterMs,
    })),
  });
}

export function unsignedDigest(value, digestField) {
  const copy = clone(value);
  delete copy[digestField];
  // `lease.lastHeartbeatMonotonicMs` is liveness, not identity or intent: the
  // heartbeat rewrites it once per `lease.heartbeatMs` while a wave runs,
  // independent of anything the record's holder has decided or requested.
  // The record is the only digested shape carrying a `lease`, so excluding
  // this one leaf field here keeps every digest that covers a record (today,
  // only `recordSha256`) a compare-and-swap over identity/intent alone,
  // instead of one a heartbeat the caller cannot pause invalidates once a
  // second. This narrows what the digest covers; the strict equality checks
  // at the cancel/cleanup routes are unchanged (NVA-B-LWSC04-1).
  if (copy.lease && typeof copy.lease === "object") delete copy.lease.lastHeartbeatMonotonicMs;
  return localWorkerSupervisorSha256(copy);
}

function regularFileSha256(path) {
  const info = lstatSync(path);
  if (!info.isFile() || info.isSymbolicLink()) throw new Error("LWS-EXECUTABLE");
  return localWorkerSupervisorSha256(readFileSync(path));
}

function validRunner(value) {
  if (!exact(value, ["kind", "executable", "executableSha256", "model", "effort", "timeoutMs", "maxOutputBytes", "fixture"])) return false;
  if (!["fixture", "codex-exec"].includes(value.kind) || !isAbsolute(value.executable) || resolve(value.executable) !== value.executable || !sha(value.executableSha256)) return false;
  if (!safeInteger(value.timeoutMs, 100, 600_000) || !safeInteger(value.maxOutputBytes, 1_024, 1_048_576)) return false;
  if (value.kind === "codex-exec") {
    return basename(value.executable) === "codex"
      && typeof value.model === "string" && MODEL.test(value.model)
      && ["low", "medium", "high", "xhigh"].includes(value.effort)
      && value.fixture === null;
  }
  return value.executable === nodeExecutable()
    && value.model === null && value.effort === null
    && exact(value.fixture, ["delayMs", "exitCode", "behavior"])
    && safeInteger(value.fixture.delayMs, 100, 30_000)
    && safeInteger(value.fixture.exitCode, 0, 125)
    && ["first-authorized", "ignored-unauthorized", "none"].includes(value.fixture.behavior);
}

export function validWorkerRequest(value) {
  return exact(value, ["taskId", "subjectSha256", "leaseId", "writePaths", "instruction", "instructionSha256", "heartbeatIntervalMs", "orphanAfterMs"])
    && id(value.taskId) && sha(value.subjectSha256) && id(value.leaseId)
    && sortedUnique(value.writePaths, safePath, 32) && value.writePaths.length > 0
    && typeof value.instruction === "string" && Buffer.byteLength(value.instruction) > 0
    && Buffer.byteLength(value.instruction) <= 32_768
    && sha(value.instructionSha256) && localWorkerSupervisorSha256(value.instruction) === value.instructionSha256
    && safeInteger(value.heartbeatIntervalMs, 1_000, 60_000)
    && safeInteger(value.orphanAfterMs, value.heartbeatIntervalMs * 3, 600_000);
}

export function validateLocalWorkerSupervisorRequest(value) {
  if (!exact(value, ["schema", "repository", "dispatch", "supervisor", "git", "pool", "runner", "workers"])
    || value.schema !== LOCAL_WORKER_SUPERVISOR_REQUEST_SCHEMA
    || !exact(value.repository, ["fingerprint", "sourceRoot", "sourceRootSha256", "baseCommit", "candidateCommit", "candidateSha256"])
    || !sha(value.repository.fingerprint) || !isAbsolute(value.repository.sourceRoot)
    || resolve(value.repository.sourceRoot) !== value.repository.sourceRoot
    || !sha(value.repository.sourceRootSha256) || !oid(value.repository.baseCommit)
    || !oid(value.repository.candidateCommit) || !sha(value.repository.candidateSha256)
    || localWorkerSupervisorSha256(value.repository.candidateCommit) !== value.repository.candidateSha256
    || !exact(value.dispatch, ["dispatchId", "attempt", "queueRevision", "packageSha256"])
    || !id(value.dispatch.dispatchId) || !safeInteger(value.dispatch.attempt)
    || !safeInteger(value.dispatch.queueRevision) || !sha(value.dispatch.packageSha256)
    || !exact(value.supervisor, ["subject", "ownerNonce", "heartbeatMs", "orphanAfterMs", "cleanupLeaseMs", "recoveryReserve"])
    || !id(value.supervisor.subject) || !id(value.supervisor.ownerNonce)
    || !safeInteger(value.supervisor.heartbeatMs, 1_000, 60_000)
    || !safeInteger(value.supervisor.orphanAfterMs, value.supervisor.heartbeatMs * 3, 600_000)
    || !safeInteger(value.supervisor.cleanupLeaseMs, value.supervisor.orphanAfterMs + 1, 3_600_000)
    || !safeInteger(value.supervisor.recoveryReserve, 1, 16)
    || !exact(value.git, ["executable", "executableSha256"])
    || !isAbsolute(value.git.executable) || resolve(value.git.executable) !== value.git.executable
    || !sha(value.git.executableSha256)
    || !validateLocalWorkerPool(value.pool).ok || !validRunner(value.runner)
    || !Array.isArray(value.workers) || value.workers.length < 1 || value.workers.length > MAX_WORKERS
    || !value.workers.every(validWorkerRequest)
    || !value.workers.every((worker) => worker.heartbeatIntervalMs === value.supervisor.heartbeatMs
      && worker.orphanAfterMs === value.supervisor.orphanAfterMs)
    || value.supervisor.cleanupLeaseMs <= value.runner.timeoutMs + value.supervisor.orphanAfterMs
    || !value.workers.every((worker, index) => index === 0 || value.workers[index - 1].taskId < worker.taskId)
    || new Set(value.workers.map((entry) => entry.taskId)).size !== value.workers.length
    || new Set(value.workers.map((entry) => entry.subjectSha256)).size !== value.workers.length
    || new Set(value.workers.map((entry) => entry.leaseId)).size !== value.workers.length) {
    return { ok: false, code: "LWS-REQUEST-INVALID" };
  }
  if (localWorkerSupervisorPackageSha256({
    dispatchId: value.dispatch.dispatchId,
    attempt: value.dispatch.attempt,
    queueRevision: value.dispatch.queueRevision,
    workers: value.workers,
  }) !== value.dispatch.packageSha256) return { ok: false, code: "LWS-REQUEST-INVALID" };
  return { ok: true, code: "LWS-REQUEST-VALID" };
}

export function validProcessIdentity(value) {
  return value === null || (exact(value, ["nonce", "pid", "processStartSha256", "bootSha256", "executableSha256"])
    && id(value.nonce) && safeInteger(value.pid, 1) && sha(value.processStartSha256)
    && sha(value.bootSha256) && sha(value.executableSha256));
}

function validResult(value) {
  if (!exact(value, ["schema", "taskId", "subjectSha256", "candidateCommit", "status", "exitCode", "signal", "changed", "changeManifestSha256", "stdoutSha256", "stderrSha256", "startedMonotonicMs", "completedMonotonicMs", "resultSha256"])
    || value.schema !== LOCAL_WORKER_SUPERVISOR_RESULT_SCHEMA || !id(value.taskId)
    || !sha(value.subjectSha256) || !oid(value.candidateCommit)
    || !["completed", "failed", "cancelled", "timed-out", "recovery-required"].includes(value.status)
    || !(value.exitCode === null || safeInteger(value.exitCode, 0, 255))
    || !(value.signal === null || ["SIGTERM", "SIGKILL", "SIGHUP", "SIGINT"].includes(value.signal))
    || !Array.isArray(value.changed) || value.changed.length > 64
    || !value.changed.every((entry) => exact(entry, ["path", "kind", "mode", "bytes", "sha256"]) && safePath(entry.path)
      && ["added", "modified", "deleted"].includes(entry.kind)
      && (entry.kind === "deleted" ? entry.mode === null : ["100644", "100755"].includes(entry.mode))
      && safeInteger(entry.bytes, 0, MAX_RESULT_FILE_BYTES)
      && (entry.kind === "deleted" ? entry.sha256 === null && entry.bytes === 0 : sha(entry.sha256)))
    || !value.changed.every((entry, index) => index === 0 || value.changed[index - 1].path < entry.path)
    || !sha(value.changeManifestSha256)
    || value.changeManifestSha256 !== localWorkerSupervisorSha256(value.changed)
    || !sha(value.stdoutSha256) || !sha(value.stderrSha256)
    || !safeInteger(value.startedMonotonicMs) || !safeInteger(value.completedMonotonicMs, value.startedMonotonicMs)
    || !sha(value.resultSha256) || unsignedDigest(value, "resultSha256") !== value.resultSha256) return false;
  if (value.status === "completed" && (value.exitCode !== 0 || value.signal !== null)) return false;
  if (value.status === "failed" && value.exitCode === 0 && value.signal === null) return false;
  return true;
}

export function validateLocalWorkerSupervisorResult(value) {
  return validResult(value) ? { ok: true, code: "LWS-RESULT-VALID" } : { ok: false, code: "LWS-RESULT-INVALID" };
}

function validRecordWorker(value) {
  return exact(value, ["taskId", "subjectSha256", "leaseId", "writePathsSha256", "workspaceMember", "workspacePathSha256", "state", "cleanupState", "process", "startedMonotonicMs", "completedMonotonicMs", "result"])
    && id(value.taskId) && sha(value.subjectSha256) && id(value.leaseId)
    && sha(value.writePathsSha256) && id(value.workspaceMember) && sha(value.workspacePathSha256)
    && WORKER_STATES.has(value.state) && CLEANUP_STATES.has(value.cleanupState)
    && validProcessIdentity(value.process)
    && (value.startedMonotonicMs === null || safeInteger(value.startedMonotonicMs))
    && (value.completedMonotonicMs === null || safeInteger(value.completedMonotonicMs))
    && (value.result === null || validResult(value.result));
}

export function validateLocalWorkerSupervisorRecord(value) {
  if (!exact(value, ["schema", "repositoryFingerprint", "sourceRootSha256", "sourceStatusSha256", "candidate", "dispatch", "requestSha256", "planSha256", "poolSha256", "status", "owner", "lease", "effectiveCapacity", "workers", "recordSha256"])
    || value.schema !== LOCAL_WORKER_SUPERVISOR_RECORD_SCHEMA
    || !sha(value.repositoryFingerprint) || !sha(value.sourceRootSha256) || !sha(value.sourceStatusSha256)
    || !exact(value.candidate, ["baseCommit", "candidateCommit", "candidateSha256"])
    || !oid(value.candidate.baseCommit) || !oid(value.candidate.candidateCommit) || !sha(value.candidate.candidateSha256)
    || !exact(value.dispatch, ["dispatchId", "attempt", "queueRevision", "packageSha256"])
    || !id(value.dispatch.dispatchId) || !safeInteger(value.dispatch.attempt)
    || !safeInteger(value.dispatch.queueRevision) || !sha(value.dispatch.packageSha256)
    || !sha(value.requestSha256) || !sha(value.planSha256) || !sha(value.poolSha256)
    || !RECORD_STATES.has(value.status) || value.owner === null || !validProcessIdentity(value.owner)
    || !exact(value.lease, ["heartbeatMs", "orphanAfterMs", "lastHeartbeatMonotonicMs", "cleanupExpiresMonotonicMs"])
    || !safeInteger(value.lease.heartbeatMs, 1_000, 60_000)
    || !safeInteger(value.lease.orphanAfterMs, value.lease.heartbeatMs * 3, 600_000)
    || !safeInteger(value.lease.lastHeartbeatMonotonicMs)
    || !safeInteger(value.lease.cleanupExpiresMonotonicMs, value.lease.lastHeartbeatMonotonicMs + 1)
    || !safeInteger(value.effectiveCapacity, 1, MAX_WORKERS)
    || !Array.isArray(value.workers) || value.workers.length < 1 || value.workers.length > value.effectiveCapacity
    || !value.workers.every(validRecordWorker)
    || new Set(value.workers.map((worker) => worker.taskId)).size !== value.workers.length
    || new Set(value.workers.map((worker) => worker.subjectSha256)).size !== value.workers.length
    || new Set(value.workers.map((worker) => worker.leaseId)).size !== value.workers.length
    || new Set(value.workers.map((worker) => worker.workspaceMember)).size !== value.workers.length
    || !value.workers.every((worker) => {
      if (worker.result !== null) {
        if (worker.result.taskId !== worker.taskId
          || worker.result.subjectSha256 !== worker.subjectSha256
          || worker.result.candidateCommit !== value.candidate.candidateCommit
          || worker.result.status !== worker.state
          || worker.startedMonotonicMs !== worker.result.startedMonotonicMs
          || worker.completedMonotonicMs !== worker.result.completedMonotonicMs) return false;
      }
      if (worker.state === "created") {
        return worker.process === null && worker.startedMonotonicMs === null
          && worker.completedMonotonicMs === null && worker.result === null
          && worker.cleanupState === "active";
      }
      if (worker.state === "running") {
        return worker.process !== null && worker.startedMonotonicMs !== null
          && worker.completedMonotonicMs === null && worker.result === null
          && worker.cleanupState === "active";
      }
      if (worker.state === "recovery-required" && worker.result === null) {
        return worker.completedMonotonicMs === null && ["active", "blocked"].includes(worker.cleanupState);
      }
      return worker.process !== null && worker.startedMonotonicMs !== null
        && worker.completedMonotonicMs !== null && worker.result !== null
        && ["cleanup-pending", "cleaned", "blocked"].includes(worker.cleanupState);
    })
    || !sha(value.recordSha256) || unsignedDigest(value, "recordSha256") !== value.recordSha256) {
    return { ok: false, code: "LWS-RECORD-INVALID" };
  }
  return { ok: true, code: "LWS-RECORD-VALID" };
}

export function secureDirectory(path) {
  if (!isAbsolute(path) || resolve(path) !== path) return false;
  try {
    const info = lstatSync(path);
    return info.isDirectory() && !info.isSymbolicLink() && realpathSync(path) === path;
  } catch {
    return false;
  }
}

function ownedByCurrentUser(info) {
  return process.platform === "win32"
    || typeof process.getuid !== "function"
    || info.uid === process.getuid();
}

export function securePrivateDirectory(path) {
  if (!secureDirectory(path)) return false;
  try {
    const info = lstatSync(path);
    return ownedByCurrentUser(info)
      && (process.platform === "win32" || (info.mode & 0o077) === 0);
  } catch {
    return false;
  }
}

function secureRegularFile(path, maximum = MAX_RECORD_BYTES) {
  try {
    const info = lstatSync(path);
    return info.isFile() && !info.isSymbolicLink() && info.size <= maximum
      && ownedByCurrentUser(info)
      && (process.platform === "win32" || (info.mode & 0o177) === 0);
  } catch {
    return false;
  }
}

export function syncDirectory(path) {
  const descriptor = openSync(path, "r");
  try { fsyncSync(descriptor); } finally { closeSync(descriptor); }
}

export function atomicWriteJson(path, value) {
  const bytes = `${JSON.stringify(value)}\n`;
  if (Buffer.byteLength(bytes) > MAX_RECORD_BYTES) throw new Error("LWS-RECORD-SIZE");
  const temporary = `${path}.tmp-${randomBytes(12).toString("hex")}`;
  const descriptor = openSync(temporary, "wx", 0o600);
  try {
    writeFileSync(descriptor, bytes, { encoding: "utf8" });
    fsyncSync(descriptor);
  } finally {
    closeSync(descriptor);
  }
  renameSync(temporary, path);
  syncDirectory(dirname(path));
}

export function createJsonExclusive(path, value) {
  const bytes = `${JSON.stringify(value)}\n`;
  if (Buffer.byteLength(bytes) > MAX_RECORD_BYTES) throw new Error("LWS-RECORD-SIZE");
  const descriptor = openSync(path, "wx", 0o600);
  try {
    writeFileSync(descriptor, bytes, { encoding: "utf8" });
    fsyncSync(descriptor);
  } finally {
    closeSync(descriptor);
  }
  syncDirectory(dirname(path));
}

export function readBoundedJson(path) {
  if (!secureRegularFile(path)) return null;
  try { return JSON.parse(readFileSync(path, "utf8")); } catch { return null; }
}

function gitEnvironment() {
  return {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: GIT_NULL_DEVICE,
    GIT_TERMINAL_PROMPT: "0",
    GIT_PAGER: "cat",
    GIT_OPTIONAL_LOCKS: "0",
  };
}

export function runGit(gitExecutable, args, options = {}) {
  return execFileSync(gitExecutable, args, {
    cwd: options.cwd,
    encoding: options.encoding ?? "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: gitEnvironment(),
    timeout: options.timeout ?? 30_000,
    maxBuffer: 2 * 1024 * 1024,
    windowsHide: true,
  });
}

export function observeSource(request) {
  let sourceRoot;
  try {
    sourceRoot = realpathSync(request.repository.sourceRoot);
    if (sourceRoot !== request.repository.sourceRoot || !secureDirectory(sourceRoot)
      || localWorkerSupervisorSha256(sourceRoot) !== request.repository.sourceRootSha256
      || regularFileSha256(request.runner.executable) !== request.runner.executableSha256) return false;
  } catch {
    return false;
  }
  return true;
}

export function validateStateRoot(request, stateRoot) {
  const resolved = resolveLocalSupervisorRoot({ repositoryFingerprint: request.repository.fingerprint });
  return resolved.ok && resolved.root === stateRoot && securePrivateDirectory(stateRoot);
}

export function loadAnchor(request, stateRoot) {
  const value = readBoundedJson(join(stateRoot, "state.json"));
  return value && validateLocalSupervisorState(value).ok
    && value.repositoryFingerprint === request.repository.fingerprint
    && value.candidate === request.repository.candidateSha256
    && value.subject === request.supervisor.subject
    && value.status === "ready"
    && value.owner === null
    && localSupervisorStateDigest(value) === value.recordSha256 ? value : null;
}

export function sourceGitReadback(request, gitExecutable) {
  try {
    if (!isAbsolute(gitExecutable) || resolve(gitExecutable) !== gitExecutable
      || regularFileSha256(gitExecutable) !== request.git.executableSha256) return false;
    const top = runGit(gitExecutable, ["-C", request.repository.sourceRoot, "rev-parse", "--show-toplevel"]).trim();
    const candidate = runGit(gitExecutable, ["-C", request.repository.sourceRoot, "rev-parse", "--verify", `${request.repository.candidateCommit}^{commit}`]).trim();
    const base = runGit(gitExecutable, ["-C", request.repository.sourceRoot, "rev-parse", "--verify", `${request.repository.baseCommit}^{commit}`]).trim();
    const head = runGit(gitExecutable, ["-C", request.repository.sourceRoot, "rev-parse", "HEAD"]).trim();
    return realpathSync(top) === request.repository.sourceRoot
      && candidate === request.repository.candidateCommit && base === request.repository.baseCommit
      && head === request.repository.candidateCommit;
  } catch {
    return false;
  }
}

export function sourceStatusDigest(request) {
  try {
    const status = runGit(request.git.executable, [
      "-C", request.repository.sourceRoot,
      "status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignored=matching",
    ], { encoding: "buffer" });
    return localWorkerSupervisorSha256(status);
  } catch {
    return null;
  }
}

export function overlappingWritePaths(workers) {
  const seen = new Set();
  for (const worker of workers) {
    for (const path of worker.writePaths) {
      if (seen.has(path)) return true;
      seen.add(path);
    }
  }
  return false;
}

export function planDigest(value) {
  return unsignedDigest(value, "planSha256");
}

export function readProcIdentity(pid, expectedNonce = null) {
  if (process.platform !== "linux" || !safeInteger(pid, 1)) throw new Error("LWS-IDENTITY-UNAVAILABLE");
  const bootId = readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim().toLowerCase();
  const stat = readFileSync(`/proc/${pid}/stat`, "utf8").trim();
  const close = stat.lastIndexOf(")");
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u.test(bootId) || close < 3) throw new Error("LWS-IDENTITY-UNAVAILABLE");
  const fields = stat.slice(close + 2).trim().split(/\s+/u);
  const startTicks = fields[19];
  if (!/^[0-9]+$/u.test(startTicks)) throw new Error("LWS-IDENTITY-UNAVAILABLE");
  if (expectedNonce !== null) {
    const environment = readFileSync(`/proc/${pid}/environ`).toString("utf8").split("\0");
    if (!environment.includes(`PIPELINE_LOCAL_WORKER_NONCE=${expectedNonce}`)) throw new Error("LWS-IDENTITY-NONCE");
  }
  const executable = realpathSync(`/proc/${pid}/exe`);
  return {
    nonce: expectedNonce ?? "supervisor-owner",
    pid,
    processStartSha256: localWorkerSupervisorSha256(`linux:${bootId}:${startTicks}`),
    bootSha256: localWorkerSupervisorSha256(`linux:${bootId}`),
    executableSha256: regularFileSha256(executable),
  };
}

export function readLocalWorkerProcessIdentity(pid, expectedNonce = null) {
  try {
    return { ok: true, code: "LWS-IDENTITY", identity: readProcIdentity(pid, expectedNonce) };
  } catch {
    return { ok: false, code: "LWS-IDENTITY-UNAVAILABLE", identity: null };
  }
}

export function sameProcess(left, right) {
  return left !== null && right !== null
    && left.nonce === right.nonce && left.pid === right.pid
    && left.processStartSha256 === right.processStartSha256
    && left.bootSha256 === right.bootSha256
    && left.executableSha256 === right.executableSha256;
}

export function sameProcessWithoutNonce(left, right) {
  return left !== null && right !== null
    && left.pid === right.pid
    && left.processStartSha256 === right.processStartSha256
    && left.bootSha256 === right.bootSha256
    && left.executableSha256 === right.executableSha256;
}

function workspaceMarker(request, worker, workspacePath) {
  const value = {
    schema: "pipeline.local-worker-workspace-owner.v1",
    requestSha256: localWorkerSupervisorSha256(request),
    leaseId: worker.leaseId,
    ownerNonce: request.supervisor.ownerNonce,
    workspacePathSha256: localWorkerSupervisorSha256(workspacePath),
    markerSha256: null,
  };
  value.markerSha256 = unsignedDigest(value, "markerSha256");
  return value;
}

export function createWorkspace(request, worker, stateRoot) {
  const workspacesRoot = join(stateRoot, "workspaces");
  if (!existsSync(workspacesRoot)) {
    mkdirSync(workspacesRoot, { mode: 0o700 });
    syncDirectory(stateRoot);
  }
  if (!securePrivateDirectory(workspacesRoot)) throw new Error("LWS-WORKSPACE-ROOT");
  const workspacePath = join(workspacesRoot, worker.leaseId);
  if (relative(workspacesRoot, workspacePath).split(sep).includes("..") || existsSync(workspacePath)) throw new Error("LWS-WORKSPACE-EXISTS");
  runGit(request.git.executable, [
    "-c", `core.hooksPath=${GIT_NULL_DEVICE}`,
    "-c", "protocol.file.allow=always",
    "clone", "--local", "--no-hardlinks", "--no-checkout", "--",
    request.repository.sourceRoot, workspacePath,
  ]);
  chmodSync(workspacePath, 0o700);
  if (!securePrivateDirectory(workspacePath)) throw new Error("LWS-WORKSPACE-PRIVATE");
  runGit(request.git.executable, [
    "-C", workspacePath, "-c", `core.hooksPath=${GIT_NULL_DEVICE}`,
    "checkout", "--detach", request.repository.candidateCommit,
  ]);
  const head = runGit(request.git.executable, ["-C", workspacePath, "rev-parse", "HEAD"]).trim();
  if (head !== request.repository.candidateCommit) throw new Error("LWS-CANDIDATE");
  if (!secureDirectory(join(workspacePath, ".git"))) throw new Error("LWS-WORKSPACE-GIT");
  const marker = workspaceMarker(request, worker, workspacePath);
  atomicWriteJson(join(workspacePath, ".git", "pipeline-local-worker-owner.json"), marker);
  return workspacePath;
}
