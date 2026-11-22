// SPDX-License-Identifier: SUL-1.0

import { fileURLToPath as authorityFileURLToPath } from "node:url";
import { authorityOwnerFailure, actualAuthorityRepository as authorityActualRepository, authorityRepositoryFromRoot, createDomainAuthorityOwner as authorityCreateDomainOwner, scanAuthorityDomain as authorityScanDomain, classifyAuthorityLifetime as authorityClassifyLifetime, mergeAuthoritySnapshots as authorityMergeSnapshots, readAuthoritySourceFile as authorityReadSource, publishSourceOwnedAuthorityRoot as authorityPublishRoot, authorityDomainDigest as authorityDigest } from "./session-authority-domain-owner.mjs";
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, lstatSync, opendirSync, readFileSync, rmSync, unlinkSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { localWorkerPoolDigest } from "./local-worker-pool.mjs";
import { validateLocalSupervisorState } from "./local-supervisor-state.mjs";
import { FIXTURE_WORKER, fixtureWorkerPath, LOCAL_WORKER_SUPERVISOR_CANCEL_SCHEMA, LOCAL_WORKER_SUPERVISOR_PLAN_SCHEMA, LOCAL_WORKER_SUPERVISOR_RECORD_SCHEMA, LOCAL_WORKER_SUPERVISOR_RESULT_SCHEMA, MAX_RESULT_FILE_BYTES, MAX_WORKERS, TERMINAL, atomicWriteJson, canonicalLocalWorkerSupervisorJson, clone, createJsonExclusive, createWorkspace, exact, id, loadAnchor, localWorkerSupervisorSha256, localWorkerSupervisorWorkerRequestSha256, monotonicMs, nodeExecutable, observeSource, overlappingWritePaths, planDigest, readBoundedJson, readLocalWorkerProcessIdentity, readProcIdentity, runGit, safeInteger, safePath, sameProcess, sameProcessWithoutNonce, secureDirectory, securePrivateDirectory, sha, sourceGitReadback, sourceStatusDigest, syncDirectory, unsignedDigest, validProcessIdentity, validWorkerRequest, validateLocalWorkerSupervisorRecord, validateLocalWorkerSupervisorRequest, validateStateRoot } from "./local-worker-supervisor-core.mjs";

export { LOCAL_WORKER_SUPERVISOR_CANCEL_SCHEMA, LOCAL_WORKER_SUPERVISOR_PLAN_SCHEMA, LOCAL_WORKER_SUPERVISOR_RECORD_SCHEMA, LOCAL_WORKER_SUPERVISOR_REQUEST_SCHEMA, LOCAL_WORKER_SUPERVISOR_REQUEST_VALIDATION_CONTRACT, LOCAL_WORKER_SUPERVISOR_RESULT_SCHEMA, canonicalLocalWorkerSupervisorJson, localWorkerSupervisorPackageSha256, localWorkerSupervisorSha256, localWorkerSupervisorWorkerRequestSha256, readLocalWorkerProcessIdentity, validateLocalWorkerSupervisorRecord, validateLocalWorkerSupervisorRequest, validateLocalWorkerSupervisorResult } from "./local-worker-supervisor-core.mjs";

function observeRunner(request) {
  try {
    if (request.runner.kind === "fixture") return request.runner.executable === nodeExecutable();
    const version = execFileSync(request.runner.executable, ["--version"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: allowedEnvironment("runner-observation"),
      timeout: 5_000,
      maxBuffer: 16_384,
      windowsHide: true,
    }).trim();
    if (!/^codex-cli [0-9]+\.[0-9]+\.[0-9]+(?:[-+][A-Za-z0-9.-]+)?$/u.test(version)) return false;
    const help = execFileSync(request.runner.executable, [
      "--ask-for-approval", "never",
      "exec",
      "--strict-config",
      "--ignore-user-config",
      "--sandbox", "danger-full-access",
      "--ephemeral",
      "--json",
      "--help",
    ], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: allowedEnvironment("runner-observation"),
      timeout: 5_000,
      maxBuffer: 65_536,
      windowsHide: true,
    });
    return help.includes("Run Codex non-interactively");
  } catch {
    return false;
  }
}

function validatePoolBindings(request, stateRoot, now = monotonicMs()) {
  const pool = request.pool;
  if (pool.candidate.repositorySha256 !== request.repository.fingerprint
    || pool.candidate.baseCommit !== request.repository.baseCommit
    || pool.candidate.candidateCommit !== request.repository.candidateCommit
    || pool.queueRevision !== request.dispatch.queueRevision
    || pool.serialFallback
    || pool.capacity.effective.status !== "available"
    || !safeInteger(pool.capacity.effective.concurrentTasks)) return false;
  return request.workers.every((worker) => {
    const poolWorker = pool.workers.find((entry) => entry.subjectSha256 === worker.subjectSha256);
    const admission = pool.admissionSet.find((entry) => entry.taskId === worker.taskId);
    return poolWorker && admission && admission.subjectSha256 === worker.subjectSha256
      && admission.state === "admitted" && poolWorker.state === "admitted"
      && poolWorker.workspaceLease.leaseId === worker.leaseId
      && poolWorker.workspaceLease.issuedMonotonicMs <= now
      && poolWorker.workspaceLease.expiresMonotonicMs > now
      && poolWorker.workspaceLease.worktreePathSha256 === localWorkerSupervisorSha256(join(stateRoot, "workspaces", worker.leaseId))
      && admission.requestSha256 === localWorkerSupervisorWorkerRequestSha256(worker)
      && canonicalLocalWorkerSupervisorJson(admission.writePaths) === canonicalLocalWorkerSupervisorJson(worker.writePaths)
      && canonicalLocalWorkerSupervisorJson(poolWorker.workspaceLease.writePaths) === canonicalLocalWorkerSupervisorJson(worker.writePaths);
  });
}

export function planLocalWorkerSupervisor({ request, stateRoot } = {}) {
  if (!validateLocalWorkerSupervisorRequest(request).ok) return { ok: false, code: "LWS-REQUEST-INVALID", plan: null };
  if (!validateStateRoot(request, stateRoot) || !observeSource(request) || !observeRunner(request) || !loadAnchor(request, stateRoot)) {
    return { ok: false, code: "LWS-AUTHORITY-UNAVAILABLE", plan: null };
  }
  if (!exact(request.git, ["executable", "executableSha256"]) || !isAbsolute(request.git.executable)
    || resolve(request.git.executable) !== request.git.executable || !sha(request.git.executableSha256)
    || !sourceGitReadback(request, request.git.executable) || !validatePoolBindings(request, stateRoot)) {
    return { ok: false, code: "LWS-BINDING-INVALID", plan: null };
  }
  const recordPath = join(stateRoot, "supervisor.json");
  const cancelPath = join(stateRoot, "supervisor-cancel.json");
  if (existsSync(recordPath)) {
    const inspected = inspectLocalWorkerSupervisor({ stateRoot });
    return { ok: false, code: inspected.code, plan: null };
  }
  if (existsSync(cancelPath)) return { ok: false, code: "LWS-RECOVERY-REQUIRED", plan: null };
  const sourceStatusSha256 = sourceStatusDigest(request);
  if (!sha(sourceStatusSha256)) return { ok: false, code: "LWS-SOURCE-UNAVAILABLE", plan: null };
  const available = request.pool.capacity.effective.concurrentTasks - request.supervisor.recoveryReserve;
  if (available < request.workers.length || available < 1 || overlappingWritePaths(request.workers)) {
    const fallback = {
      schema: LOCAL_WORKER_SUPERVISOR_PLAN_SCHEMA,
      status: "serial-fallback-required",
      requestSha256: localWorkerSupervisorSha256(request),
      poolSha256: localWorkerPoolDigest(request.pool),
      sourceStatusSha256,
      effectiveCapacity: Math.max(0, available),
      workspaces: [],
      providerExecutionRequired: request.runner.kind === "codex-exec",
      planSha256: null,
    };
    fallback.planSha256 = planDigest(fallback);
    return {
      ok: true,
      code: "LWS-SERIAL-FALLBACK-REQUIRED",
      plan: fallback,
    };
  }
  const effectiveCapacity = Math.min(MAX_WORKERS, available);
  const workspaces = request.workers.map((worker) => {
    const workspaceMember = worker.leaseId;
    const workspacePath = join(stateRoot, "workspaces", workspaceMember);
    return {
      taskId: worker.taskId,
      subjectSha256: worker.subjectSha256,
      leaseId: worker.leaseId,
      workspaceMember,
      workspacePathSha256: localWorkerSupervisorSha256(workspacePath),
    };
  });
  const plan = {
    schema: LOCAL_WORKER_SUPERVISOR_PLAN_SCHEMA,
    status: "ready",
    requestSha256: localWorkerSupervisorSha256(request),
    poolSha256: localWorkerPoolDigest(request.pool),
    sourceStatusSha256,
    effectiveCapacity,
    workspaces,
    providerExecutionRequired: request.runner.kind === "codex-exec",
    planSha256: null,
  };
  plan.planSha256 = planDigest(plan);
  return { ok: true, code: "LWS-PLAN-READY", plan };
}

function allowedEnvironment(nonce, includeCodexAuth = false) {
  const environment = { PIPELINE_LOCAL_WORKER_NONCE: nonce };
  const keys = ["PATH", "TMPDIR", "LANG", "LC_ALL", "SystemRoot"];
  if (includeCodexAuth) keys.push("HOME", "CODEX_HOME");
  for (const key of keys) {
    if (typeof process.env[key] === "string") environment[key] = process.env[key];
  }
  return environment;
}

export function buildLocalWorkerLaunch({ request, worker, workspacePath } = {}) {
  if (!validateLocalWorkerSupervisorRequest(request).ok || !validWorkerRequest(worker)
    || !isAbsolute(workspacePath) || resolve(workspacePath) !== workspacePath) {
    return { ok: false, code: "LWS-LAUNCH-INVALID", launch: null };
  }
  const nonce = randomBytes(16).toString("hex");
  if (request.runner.kind === "fixture") {
    const writePath = request.runner.fixture.behavior === "ignored-unauthorized"
      ? ".pipeline-ignored/escape.txt"
      : worker.writePaths[0];
    const write = request.runner.fixture.behavior !== "none";
    return {
      ok: true,
      code: "LWS-LAUNCH-FIXTURE",
      launch: {
        command: request.runner.executable,
        args: [
          fixtureWorkerPath(),
          "--task-id", worker.taskId,
          "--subject-sha256", worker.subjectSha256,
          "--write-path", writePath,
          "--delay-ms", String(request.runner.fixture.delayMs),
          "--exit-code", String(request.runner.fixture.exitCode),
          "--write", write ? "true" : "false",
        ],
        cwd: workspacePath,
        env: allowedEnvironment(nonce),
        nonce,
        shell: false,
        stdin: null,
      },
    };
  }
  return {
    ok: true,
    code: "LWS-LAUNCH-CODEX",
    launch: {
      command: request.runner.executable,
      args: [
        "--ask-for-approval", "never",
        "exec",
        "--strict-config",
        "--ignore-user-config",
        "--sandbox", "danger-full-access",
        "--ephemeral",
        "--json",
        "--cd", workspacePath,
        "--model", request.runner.model,
        "-c", `model_reasoning_effort=${JSON.stringify(request.runner.effort)}`,
        "-c", "web_search=\"disabled\"",
        "-c", "shell_environment_policy.inherit=\"none\"",
        "-c", "shell_environment_policy.include_only=[\"PATH\",\"LANG\",\"LC_ALL\"]",
        "-",
      ],
      cwd: workspacePath,
      env: allowedEnvironment(nonce, true),
      nonce,
      shell: false,
      stdin: request.workers.find((entry) => entry.taskId === worker.taskId).instruction,
    },
  };
}

function changedFiles(request, worker, workspacePath) {
  const head = runGit(request.git.executable, ["-C", workspacePath, "rev-parse", "HEAD"]).trim();
  if (head !== request.repository.candidateCommit) throw new Error("LWS-STALE-CANDIDATE");
  const tracked = runGit(request.git.executable, ["-C", workspacePath, "diff", "--name-only", "-z", "--no-ext-diff", "--no-textconv", "HEAD"])
    .split("\0").filter(Boolean);
  const untracked = runGit(request.git.executable, ["-C", workspacePath, "ls-files", "--others", "-z"])
    .split("\0").filter(Boolean);
  const paths = [...new Set([...tracked, ...untracked])].sort();
  if (paths.length > 64 || paths.some((path) => !safePath(path) || !worker.writePaths.includes(path))) throw new Error("LWS-WRITE-AUTHORITY");
  return paths.map((path) => {
    const absolute = join(workspacePath, path);
    if (!existsSync(absolute)) return { path, kind: "deleted", mode: null, bytes: 0, sha256: null };
    const info = lstatSync(absolute);
    if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_RESULT_FILE_BYTES) throw new Error("LWS-RESULT-FILE");
    return {
      path,
      kind: untracked.includes(path) ? "added" : "modified",
      mode: (info.mode & 0o111) === 0 ? "100644" : "100755",
      bytes: info.size,
      sha256: localWorkerSupervisorSha256(readFileSync(absolute)),
    };
  });
}

function validCodexJsonl(stdout) {
  try {
    const events = stdout.toString("utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
    return events.some((event) => event?.type === "thread.started")
      && events.some((event) => event?.type === "turn.started")
      && events.some((event) => event?.type === "turn.completed")
      && !events.some((event) => event?.type === "turn.failed" || event?.type === "error");
  } catch {
    return false;
  }
}

function finishResult({ request, worker, runtime, status, exitCode, signal, stdout, stderr }) {
  let changed = [];
  let finalStatus = status;
  try { changed = changedFiles(request, worker, runtime.workspacePath); }
  catch { finalStatus = "recovery-required"; }
  if (!sourceGitReadback(request, request.git.executable)
    || sourceStatusDigest(request) !== runtime.sourceStatusSha256) finalStatus = "recovery-required";
  if (request.runner.kind === "codex-exec" && !validCodexJsonl(stdout)) finalStatus = "recovery-required";
  const result = {
    schema: LOCAL_WORKER_SUPERVISOR_RESULT_SCHEMA,
    taskId: worker.taskId,
    subjectSha256: worker.subjectSha256,
    candidateCommit: request.repository.candidateCommit,
    status: finalStatus,
    exitCode,
    signal,
    changed,
    changeManifestSha256: localWorkerSupervisorSha256(changed),
    stdoutSha256: localWorkerSupervisorSha256(stdout),
    stderrSha256: localWorkerSupervisorSha256(stderr),
    startedMonotonicMs: runtime.startedMonotonicMs,
    completedMonotonicMs: monotonicMs(),
    resultSha256: null,
  };
  result.resultSha256 = unsignedDigest(result, "resultSha256");
  return result;
}

function recordFor(request, plan, owner, now) {
  const record = {
    schema: LOCAL_WORKER_SUPERVISOR_RECORD_SCHEMA,
    repositoryFingerprint: request.repository.fingerprint,
    sourceRootSha256: request.repository.sourceRootSha256,
    sourceStatusSha256: plan.sourceStatusSha256,
    candidate: {
      baseCommit: request.repository.baseCommit,
      candidateCommit: request.repository.candidateCommit,
      candidateSha256: request.repository.candidateSha256,
    },
    dispatch: clone(request.dispatch),
    requestSha256: plan.requestSha256,
    planSha256: plan.planSha256,
    poolSha256: plan.poolSha256,
    status: "created",
    owner: { ...owner, nonce: request.supervisor.ownerNonce },
    lease: {
      heartbeatMs: request.supervisor.heartbeatMs,
      orphanAfterMs: request.supervisor.orphanAfterMs,
      lastHeartbeatMonotonicMs: now,
      cleanupExpiresMonotonicMs: now + request.supervisor.cleanupLeaseMs,
    },
    effectiveCapacity: plan.effectiveCapacity,
    workers: request.workers.map((worker) => {
      const planned = plan.workspaces.find((entry) => entry.taskId === worker.taskId);
      return {
        taskId: worker.taskId,
        subjectSha256: worker.subjectSha256,
        leaseId: worker.leaseId,
        writePathsSha256: localWorkerSupervisorSha256(worker.writePaths),
        workspaceMember: planned.workspaceMember,
        workspacePathSha256: planned.workspacePathSha256,
        state: "created",
        cleanupState: "active",
        process: null,
        startedMonotonicMs: null,
        completedMonotonicMs: null,
        result: null,
      };
    }),
    recordSha256: null,
  };
  record.recordSha256 = unsignedDigest(record, "recordSha256");
  return record;
}

function persistRecord(recordPath, record) {
  record.recordSha256 = unsignedDigest(record, "recordSha256");
  if (!validateLocalWorkerSupervisorRecord(record).ok) throw new Error("LWS-RECORD-INVALID");
  atomicWriteJson(recordPath, record);
  const readback = readBoundedJson(recordPath);
  if (!readback || !validateLocalWorkerSupervisorRecord(readback).ok || readback.recordSha256 !== record.recordSha256) {
    throw new Error("LWS-RECORD-READBACK");
  }
}

function persistNewRecord(recordPath, record) {
  record.recordSha256 = unsignedDigest(record, "recordSha256");
  if (!validateLocalWorkerSupervisorRecord(record).ok) throw new Error("LWS-RECORD-INVALID");
  createJsonExclusive(recordPath, record);
  const readback = readBoundedJson(recordPath);
  if (!readback || !validateLocalWorkerSupervisorRecord(readback).ok
    || readback.recordSha256 !== record.recordSha256) throw new Error("LWS-RECORD-READBACK");
}

function appendBounded(current, chunk, maximum) {
  const next = Buffer.concat([current, Buffer.from(chunk)]);
  if (next.length > maximum) throw new Error("LWS-OUTPUT-BOUND");
  return next;
}

function childExited(child) {
  return child.exitCode !== null || child.signalCode !== null;
}

function terminateExact(runtime, signal) {
  if (childExited(runtime.child)) return true;
  const observed = readLocalWorkerProcessIdentity(runtime.child.pid, runtime.launch.nonce);
  if (!observed.ok || !sameProcess(observed.identity, runtime.identity)) return false;
  try { return runtime.child.kill(signal); } catch { return false; }
}

function validCancelIntent(value, record = null) {
  if (!exact(value, ["schema", "requestSha256", "planSha256", "recordSha256", "owner", "issuedMonotonicMs", "cancelNonce", "cancelSha256"])
    || value.schema !== LOCAL_WORKER_SUPERVISOR_CANCEL_SCHEMA
    || !sha(value.requestSha256) || !sha(value.planSha256) || !sha(value.recordSha256)
    || !validProcessIdentity(value.owner) || value.owner === null
    || !safeInteger(value.issuedMonotonicMs) || !id(value.cancelNonce)
    || !sha(value.cancelSha256) || unsignedDigest(value, "cancelSha256") !== value.cancelSha256) return false;
  return record === null || (value.requestSha256 === record.requestSha256
    && value.planSha256 === record.planSha256
    && sameProcess(value.owner, record.owner)
    && value.issuedMonotonicMs <= record.lease.cleanupExpiresMonotonicMs);
}

export function validateLocalWorkerSupervisorCancel(value) {
  return validCancelIntent(value)
    ? { ok: true, code: "LWS-CANCEL-VALID" }
    : { ok: false, code: "LWS-CANCEL-INVALID" };
}

function readCancelIntent(path, record) {
  const intent = readBoundedJson(path);
  return intent && validCancelIntent(intent, record) ? intent : null;
}

function signalRecordedProcess(identity, signal) {
  const observed = readLocalWorkerProcessIdentity(identity.pid, identity.nonce);
  if (!observed.ok || !sameProcess(observed.identity, identity)) return false;
  try {
    process.kill(identity.pid, signal);
    return true;
  } catch {
    return false;
  }
}

async function observeSpawnedIdentity(child, nonce, executableSha256) {
  const deadline = Date.now() + 500;
  while (Date.now() <= deadline) {
    const observed = readLocalWorkerProcessIdentity(child.pid, nonce);
    if (observed.ok && observed.identity.executableSha256 === executableSha256) return observed.identity;
    if (childExited(child)) break;
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 10));
  }
  return null;
}

async function waitForWorkers({ request, runtimes, record, recordPath, cancelPath }) {
  let persistenceFailure = null;
  let cancellationIntent = null;
  const observeCancellation = () => {
    if (persistenceFailure || cancellationIntent !== null || !existsSync(cancelPath)) return;
    const intent = readCancelIntent(cancelPath, record);
    if (intent === null) {
      persistenceFailure = new Error("LWS-CANCEL-INVALID");
      record.status = "recovery-required";
      return;
    }
    cancellationIntent = intent;
    record.status = "draining";
    for (const runtime of runtimes.filter((entry) => !entry.closed)) {
      runtime.cancelRequested = true;
      if (!childExited(runtime.child) && !terminateExact(runtime, "SIGTERM")) {
        runtime.identityLost = true;
        const target = record.workers.find((entry) => entry.taskId === runtime.worker.taskId);
        target.state = "recovery-required";
        target.cleanupState = "blocked";
        record.status = "recovery-required";
      }
    }
    try { persistRecord(recordPath, record); }
    catch (error) { persistenceFailure = error; }
  };
  const cancellationPoll = setInterval(observeCancellation, 100);
  cancellationPoll.unref();
  const heartbeatTick = () => {
    if (persistenceFailure) return;
    try {
      observeCancellation();
      const now = monotonicMs();
      for (const runtime of runtimes.filter((entry) => !entry.closed)) {
        if (childExited(runtime.child)) continue;
        const observed = readLocalWorkerProcessIdentity(runtime.child.pid, runtime.launch.nonce);
        if (observed.ok && sameProcess(observed.identity, runtime.identity)) {
          runtime.lastIdentityObservedMonotonicMs = now;
        } else if (now - runtime.lastIdentityObservedMonotonicMs >= runtime.worker.orphanAfterMs) {
          runtime.identityLost = true;
          const target = record.workers.find((entry) => entry.taskId === runtime.worker.taskId);
          target.state = "recovery-required";
          record.status = "recovery-required";
        }
      }
      record.lease.lastHeartbeatMonotonicMs = now;
      persistRecord(recordPath, record);
    } catch (error) {
      persistenceFailure = error;
    }
  };
  // Short-lived workers may all finish before the first interval fires. Publish
  // one post-launch heartbeat so the persisted lease proves that supervision
  // was live for this wave, rather than retaining its pre-launch timestamp.
  heartbeatTick();
  const heartbeat = setInterval(heartbeatTick, request.supervisor.heartbeatMs);
  heartbeat.unref();

  const promises = runtimes.map((runtime) => new Promise((resolvePromise) => {
    const timeout = setTimeout(() => {
      if (childExited(runtime.child)) return;
      runtime.timedOut = true;
      if (!terminateExact(runtime, "SIGTERM")) runtime.identityLost = true;
      const kill = setTimeout(() => {
        if (!runtime.closed && !terminateExact(runtime, "SIGKILL")) runtime.identityLost = true;
      }, 500);
      kill.unref();
    }, request.runner.timeoutMs);
    timeout.unref();
    runtime.child.once("close", (exitCode, signal) => {
      clearTimeout(timeout);
      runtime.closed = true;
      if (cancellationIntent === null && existsSync(cancelPath)) {
        cancellationIntent = readCancelIntent(cancelPath, record);
      }
      if (cancellationIntent !== null) runtime.cancelRequested = true;
      const target = record.workers.find((entry) => entry.taskId === runtime.worker.taskId);
      const status = runtime.identityLost ? "recovery-required"
        : runtime.timedOut ? "timed-out"
          : runtime.cancelRequested ? "cancelled"
          : exitCode === 0 ? "completed" : "failed";
      const result = finishResult({
        request,
        worker: runtime.worker,
        runtime,
        status,
        exitCode,
        signal,
        stdout: runtime.stdout,
        stderr: runtime.stderr,
      });
      target.state = result.status;
      target.completedMonotonicMs = result.completedMonotonicMs;
      target.result = result;
      target.cleanupState = "cleanup-pending";
      resolvePromise();
    });
    runtime.child.once("error", () => {
      runtime.identityLost = true;
    });
  }));
  await Promise.all(promises);
  clearInterval(cancellationPoll);
  clearInterval(heartbeat);
  if (persistenceFailure) throw persistenceFailure;
}

async function runLocalWorkerSupervisorUnregistered({
  request,
  stateRoot,
  expectedPlanSha256,
  activate = false,
  allowProviderExecution = false,
} = {}) {
  const planned = planLocalWorkerSupervisor({ request, stateRoot });
  if (!planned.ok || planned.plan?.status !== "ready") return planned;
  if (!activate || !sha(expectedPlanSha256) || planned.plan.planSha256 !== expectedPlanSha256) {
    return { ok: false, code: "LWS-ACTIVATION-REQUIRED", plan: planned.plan, record: null };
  }
  if (request.runner.kind === "codex-exec" && !allowProviderExecution) {
    return { ok: false, code: "LWS-PROVIDER-ACTIVATION-REQUIRED", plan: planned.plan, record: null };
  }
  const recordPath = join(stateRoot, "supervisor.json");
  const cancelPath = join(stateRoot, "supervisor-cancel.json");
  if (existsSync(recordPath)) return { ok: false, code: "LWS-RECORD-EXISTS", plan: planned.plan, record: null };
  if (existsSync(cancelPath)) return { ok: false, code: "LWS-RECOVERY-REQUIRED", plan: planned.plan, record: null };

  const runtimes = [];
  let record = null;
  let recordOwned = false;
  try {
    const observed = readLocalWorkerProcessIdentity(process.pid);
    if (!observed.ok) throw new Error("LWS-OWNER");
    const now = monotonicMs();
    record = recordFor(request, planned.plan, observed.identity, now);
    record.status = "admitting";
    persistNewRecord(recordPath, record);
    recordOwned = true;
    for (const worker of request.workers) {
      const workspacePath = createWorkspace(request, worker, stateRoot);
      const launch = buildLocalWorkerLaunch({ request, worker, workspacePath });
      if (!launch.ok || launch.launch.shell !== false) throw new Error("LWS-LAUNCH");
      const child = spawn(launch.launch.command, launch.launch.args, {
        cwd: launch.launch.cwd,
        env: launch.launch.env,
        shell: false,
        stdio: [launch.launch.stdin === null ? "ignore" : "pipe", "pipe", "pipe"],
        windowsHide: true,
      });
      const runtime = {
        worker,
        workspacePath,
        launch: launch.launch,
        child,
        identity: null,
        sourceStatusSha256: planned.plan.sourceStatusSha256,
        startedMonotonicMs: monotonicMs(),
        lastIdentityObservedMonotonicMs: monotonicMs(),
        stdout: Buffer.alloc(0),
        stderr: Buffer.alloc(0),
        closed: false,
        timedOut: false,
        cancelRequested: false,
        identityLost: false,
      };
      runtimes.push(runtime);
      child.stdout.on("data", (chunk) => {
        try { runtime.stdout = appendBounded(runtime.stdout, chunk, request.runner.maxOutputBytes); }
        catch { runtime.identityLost = true; terminateExact(runtime, "SIGTERM"); }
      });
      child.stderr.on("data", (chunk) => {
        try { runtime.stderr = appendBounded(runtime.stderr, chunk, request.runner.maxOutputBytes); }
        catch { runtime.identityLost = true; terminateExact(runtime, "SIGTERM"); }
      });
      if (launch.launch.stdin !== null) {
        child.stdin.on("error", () => { runtime.identityLost = true; });
        child.stdin.end(launch.launch.stdin, "utf8");
      }
      const observedChild = await observeSpawnedIdentity(child, launch.launch.nonce, request.runner.executableSha256);
      if (observedChild === null) {
        throw new Error("LWS-CHILD-IDENTITY");
      }
      runtime.identity = observedChild;
      const target = record.workers.find((entry) => entry.taskId === worker.taskId);
      target.state = "running";
      target.process = observedChild;
      target.startedMonotonicMs = runtime.startedMonotonicMs;
      persistRecord(recordPath, record);
    }
    record.status = "running";
    persistRecord(recordPath, record);
    await waitForWorkers({ request, runtimes, record, recordPath, cancelPath });
    record.status = record.workers.some((entry) => entry.state === "recovery-required")
      ? "recovery-required"
      : record.workers.every((entry) => entry.state === "completed") ? "completed"
        : record.workers.every((entry) => entry.state === "cancelled" || entry.state === "timed-out") ? "cancelled" : "degraded";
    persistRecord(recordPath, record);
    return { ok: record.status === "completed", code: `LWS-${record.status.toUpperCase()}`, plan: planned.plan, record: clone(record) };
  } catch {
    for (const runtime of runtimes.filter((entry) => !entry.closed && entry.identity !== null)) {
      if (!terminateExact(runtime, "SIGTERM")) runtime.identityLost = true;
    }
    await Promise.all(runtimes.filter((entry) => !entry.closed && entry.identity !== null).map(async (runtime) => {
      const closed = await Promise.race([
        new Promise((resolvePromise) => runtime.child.once("close", () => resolvePromise(true))),
        new Promise((resolvePromise) => setTimeout(() => resolvePromise(false), 500)),
      ]);
      if (!closed && !terminateExact(runtime, "SIGKILL")) runtime.identityLost = true;
    }));
    if (record !== null && recordOwned) {
      record.status = "recovery-required";
      for (const target of record.workers.filter((entry) => entry.state === "running")) {
        target.state = "recovery-required";
        target.cleanupState = "blocked";
      }
      try { persistRecord(recordPath, record); } catch {}
    }
    return {
      ok: false,
      code: recordOwned ? "LWS-EXECUTION-UNAVAILABLE" : "LWS-BUSY",
      plan: planned.plan,
      record: readBoundedJson(recordPath),
    };
  }
}

function inspectProcess(identity, verifyNonce = true) {
  if (identity === null) return "absent";
  try {
    const observed = readProcIdentity(identity.pid, verifyNonce ? identity.nonce : null);
    return (verifyNonce ? sameProcess(identity, observed) : sameProcessWithoutNonce(identity, observed))
      ? "owned-live" : "mismatch-live";
  } catch (error) {
    return ["ENOENT", "ESRCH"].includes(error?.code) ? "dead" : "unavailable";
  }
}

function cancelLocalWorkerSupervisorUnregistered({
  stateRoot,
  expectedRecordSha256,
  activate = false,
  nowMonotonicMs = monotonicMs(),
} = {}) {
  if (!activate || !sha(expectedRecordSha256) || !securePrivateDirectory(stateRoot)
    || !safeInteger(nowMonotonicMs)) {
    return { ok: false, code: "LWS-CANCEL-ACTIVATION-REQUIRED", record: null, intent: null };
  }
  const recordPath = join(stateRoot, "supervisor.json");
  const cancelPath = join(stateRoot, "supervisor-cancel.json");
  const record = readBoundedJson(recordPath);
  if (!record || !validateLocalWorkerSupervisorRecord(record).ok
    || record.recordSha256 !== expectedRecordSha256
    || record.status !== "running"
    || record.lease.cleanupExpiresMonotonicMs <= nowMonotonicMs
    || inspectProcess(record.owner, false) !== "owned-live"
    || existsSync(cancelPath)) {
    return { ok: false, code: "LWS-CANCEL-DENIED", record, intent: null };
  }
  const intent = {
    schema: LOCAL_WORKER_SUPERVISOR_CANCEL_SCHEMA,
    requestSha256: record.requestSha256,
    planSha256: record.planSha256,
    recordSha256: record.recordSha256,
    owner: clone(record.owner),
    issuedMonotonicMs: nowMonotonicMs,
    cancelNonce: randomBytes(16).toString("hex"),
    cancelSha256: null,
  };
  intent.cancelSha256 = unsignedDigest(intent, "cancelSha256");
  try {
    createJsonExclusive(cancelPath, intent);
    const readback = readCancelIntent(cancelPath, record);
    if (readback === null || readback.cancelSha256 !== intent.cancelSha256) throw new Error("LWS-CANCEL-READBACK");
  } catch {
    return { ok: false, code: "LWS-CANCEL-DENIED", record, intent: null };
  }
  let signalled = 0;
  for (const worker of record.workers.filter((entry) => entry.state === "running" && entry.process !== null)) {
    if (signalRecordedProcess(worker.process, "SIGTERM")) signalled += 1;
  }
  return {
    ok: true,
    code: "LWS-CANCEL-REQUESTED",
    signalled,
    record: clone(record),
    intent: clone(intent),
  };
}

export function inspectLocalWorkerSupervisor({ stateRoot } = {}) {
  if (!securePrivateDirectory(stateRoot)) return { ok: false, code: "LWS-STATE-ROOT", disposition: "unavailable", record: null };
  const recordPath = join(stateRoot, "supervisor.json");
  const cancelPath = join(stateRoot, "supervisor-cancel.json");
  if (!existsSync(recordPath)) {
    return existsSync(cancelPath)
      ? { ok: false, code: "LWS-RECOVERY-REQUIRED", disposition: "recovery-required", record: null }
      : { ok: true, code: "LWS-IDLE", disposition: "idle", record: null };
  }
  const record = readBoundedJson(recordPath);
  if (!record || !validateLocalWorkerSupervisorRecord(record).ok) {
    return { ok: false, code: "LWS-RECORD-INVALID", disposition: "recovery-required", record: null };
  }
  const ownerState = inspectProcess(record.owner, false);
  const workerStates = record.workers.map((worker) => ({ taskId: worker.taskId, process: inspectProcess(worker.process) }));
  if (ownerState === "owned-live" && !TERMINAL.has(record.status)) {
    return { ok: true, code: "LWS-BUSY", disposition: "busy", record, ownerState, workerStates };
  }
  if (record.status === "completed" && workerStates.every((entry) => ["dead", "mismatch-live"].includes(entry.process))) {
    return { ok: true, code: "LWS-CLEANUP-PENDING", disposition: "cleanup-pending", record, ownerState, workerStates };
  }
  if (["degraded", "cancelled"].includes(record.status)
    && workerStates.every((entry) => ["dead", "mismatch-live"].includes(entry.process))) {
    return { ok: true, code: "LWS-CLEANUP-PENDING", disposition: "cleanup-pending", record, ownerState, workerStates };
  }
  return { ok: false, code: "LWS-RECOVERY-REQUIRED", disposition: "recovery-required", record, ownerState, workerStates };
}

function validMarker(marker, record, worker, workspacePath) {
  return exact(marker, ["schema", "requestSha256", "leaseId", "ownerNonce", "workspacePathSha256", "markerSha256"])
    && marker.schema === "pipeline.local-worker-workspace-owner.v1"
    && marker.requestSha256 === record.requestSha256 && marker.leaseId === worker.leaseId
    && marker.ownerNonce === record.owner.nonce
    && marker.workspacePathSha256 === localWorkerSupervisorSha256(workspacePath)
    && marker.workspacePathSha256 === worker.workspacePathSha256
    && sha(marker.markerSha256) && unsignedDigest(marker, "markerSha256") === marker.markerSha256;
}

function cleanupLocalWorkerSupervisorUnregistered({
  stateRoot,
  expectedRecordSha256,
  activate = false,
  nowMonotonicMs = monotonicMs(),
} = {}) {
  if (!activate || !sha(expectedRecordSha256) || !securePrivateDirectory(stateRoot)) {
    return { ok: false, code: "LWS-CLEANUP-ACTIVATION-REQUIRED", record: null };
  }
  const recordPath = join(stateRoot, "supervisor.json");
  const cancelPath = join(stateRoot, "supervisor-cancel.json");
  const record = readBoundedJson(recordPath);
  if (!record || !validateLocalWorkerSupervisorRecord(record).ok || record.recordSha256 !== expectedRecordSha256
    || !safeInteger(nowMonotonicMs) || record.lease.cleanupExpiresMonotonicMs <= nowMonotonicMs
    || !["completed", "degraded", "cancelled"].includes(record.status)) {
    return { ok: false, code: "LWS-CLEANUP-DENIED", record };
  }
  const workspacesRoot = join(stateRoot, "workspaces");
  if (!securePrivateDirectory(workspacesRoot)) return { ok: false, code: "LWS-CLEANUP-DENIED", record };
  try {
    if (existsSync(cancelPath) && readCancelIntent(cancelPath, record) === null) throw new Error("LWS-CANCEL-INVALID");
    for (const worker of record.workers) {
      const processState = inspectProcess(worker.process);
      if (!TERMINAL.has(worker.state) || !["dead", "mismatch-live"].includes(processState)) throw new Error("LWS-PROCESS-UNPROVEN");
      const workspacePath = join(workspacesRoot, worker.workspaceMember);
      if (relative(workspacesRoot, workspacePath).split(sep).includes("..") || !securePrivateDirectory(workspacePath)) throw new Error("LWS-WORKSPACE");
      if (!secureDirectory(join(workspacePath, ".git"))) throw new Error("LWS-WORKSPACE-GIT");
      const marker = readBoundedJson(join(workspacePath, ".git", "pipeline-local-worker-owner.json"));
      if (!validMarker(marker, record, worker, workspacePath)) throw new Error("LWS-MARKER");
    }
    for (const worker of record.workers) {
      const workspacePath = join(workspacesRoot, worker.workspaceMember);
      rmSync(workspacePath, { recursive: true, force: false });
      worker.cleanupState = "cleaned";
    }
    syncDirectory(workspacesRoot);
    persistRecord(recordPath, record);
    const closedRecord = clone(record);
    if (existsSync(cancelPath)) unlinkSync(cancelPath);
    unlinkSync(recordPath);
    syncDirectory(stateRoot);
    return { ok: true, code: "LWS-CLEANED", record: closedRecord };
  } catch {
    for (const worker of record.workers) {
      if (worker.cleanupState !== "cleaned") worker.cleanupState = "blocked";
    }
    try { persistRecord(recordPath, record); } catch {}
    return { ok: false, code: "LWS-CLEANUP-DENIED", record: clone(record) };
  }
}

export function localWorkerSupervisorFixturePath() {
  return fixtureWorkerPath();
}

const workerAuthorityOwners=new Map(),workerAuthorityPorts=new WeakMap(),workerAuthorityReposByRoot=new Map();

function workerAuthorityOwner(repository){
  const repo=authorityActualRepository(repository),key=JSON.stringify(repo);if(workerAuthorityOwners.has(key))return workerAuthorityOwners.get(key);
  const namespaces=['registered-external-state-roots','supervisor-state','supervisor-lifecycle'];
  const scan=()=>{
    // External-root absence cannot establish legacy completeness. Owner registration
    // is required; no home glob or reconstructed path grants negative authority.
    const roots=[];
    const registered=authorityScanDomain({rootPath:join(repo.commonDir,'agent-pipeline','local-worker-supervisor'),namespaceIds:namespaces,classifyEntry(entry){if(/^authority-lifetimes\/[a-f0-9]{64}\.json$/.test(entry.relativePath))return authorityClassifyLifetime(entry,'local-worker-supervisor',namespaces[2],repo);const value=entry.value;if(/^external-roots\/[a-f0-9]{64}\.json$/.test(entry.relativePath)&&value?.schema==='pipeline.source-owned-authority-root.v1'&&Object.keys(value).sort().join(',')===['schema','repositorySha256','rootPath','rootPathSha256','rootRecordSha256'].sort().join(',')&&value.repositorySha256===authorityDigest({primaryRoot:repo.primaryRoot,commonDir:repo.commonDir})&&value.rootPathSha256===authorityDigest(value.rootPath)&&entry.relativePath==='external-roots/'+value.rootPathSha256+'.json'){roots.push(value);return {namespaceId:namespaces[0],active:false,semantic:value};}authorityOwnerFailure('local-worker-supervisor:unregistered-external-root');}});
    if(!roots.length){
      const namespaceRoot=join(repo.commonDir,'agent-pipeline','local-worker-supervisor');
      if(registered.entries.length===0&&registered.memberships.every(m=>m.entryCount===0)){
        // Empty greenfield is a physical baseline, not external-root authority.
        // Even a nested empty legacy directory is an artifact and stays held.
        let directory;
        try{directory=opendirSync(namespaceRoot,{bufferSize:1});if(directory.readSync()!==null)authorityOwnerFailure('local-worker-supervisor:external-root-migration-required');}
        catch(error){if(error.code!=='ENOENT')throw error;}
        finally{if(directory)directory.closeSync();}
        const fresh=authorityScanDomain({rootPath:namespaceRoot,namespaceIds:namespaces,classifyEntry(){authorityOwnerFailure('local-worker-supervisor:empty-baseline-changed');}});
        if(authorityDigest(fresh)!==authorityDigest(registered))authorityOwnerFailure('local-worker-supervisor:empty-baseline-CAS');
      }else{
        // The first real reservation publishes its lifetime before registry
        // advance. Only this owner's current private reservation/execution can
        // observe it; a well-shaped, parked, copied or foreign row is insufficient.
        if(typeof owner.readCurrentInitialLifetime!=='function')authorityOwnerFailure('local-worker-supervisor:initial-lifetime-owner-unavailable');
        const initial=owner.readCurrentInitialLifetime();
        if(!exact(initial,['identity','bindingSha256','sourceFact'])||!exact(initial.identity,['enrollment','requestSha256','stateRoot'])||initial.identity.enrollment!==true||!sha(initial.identity.requestSha256)||!sha(initial.bindingSha256)||typeof initial.identity.stateRoot!=='string'||!isAbsolute(initial.identity.stateRoot)||resolve(initial.identity.stateRoot)!==initial.identity.stateRoot||registered.entries.length!==1)authorityOwnerFailure('local-worker-supervisor:external-root-migration-required');
        const lifetimeRelative='authority-lifetimes/'+initial.bindingSha256+'.json',entry=registered.entries[0];
        if(entry.relativePath!==lifetimeRelative||entry.path!==join(namespaceRoot,lifetimeRelative)||entry.value.phase!=='armed'||entry.value.bindingSha256!==initial.bindingSha256||entry.value.identitySha256!==authorityDigest(initial.identity)||authorityDigest(entry.sourceFact)!==authorityDigest(initial.sourceFact))authorityOwnerFailure('local-worker-supervisor:initial-lifetime-CAS');
        const anchorBefore=workerExternalSnapshot(repo,initial.identity.stateRoot,namespaces);
        if(!anchorBefore.entries.some(row=>row.relativePath==='state.json'&&validateLocalSupervisorState(row.value).ok))authorityOwnerFailure('local-worker-supervisor:anchor-unavailable');
        const exactNames=(directoryPath,expected)=>{
          let directory;
          try{
            const identity=lstatSync(directoryPath);if(!identity.isDirectory()||identity.isSymbolicLink())authorityOwnerFailure('local-worker-supervisor:initial-directory-identity');
            directory=opendirSync(directoryPath,{bufferSize:1});const names=[];
            for(let i=0;i<=expected.length;i++){const next=directory.readSync();if(next===null)break;names.push(next.name);}
            if(authorityDigest(names.sort())!==authorityDigest([...expected].sort()))authorityOwnerFailure('local-worker-supervisor:external-root-migration-required');
          }finally{if(directory)directory.closeSync();}
        };
        // Full directory inventory matters even when an unknown directory is empty.
        exactNames(namespaceRoot,['authority-lifetimes']);
        exactNames(join(namespaceRoot,'authority-lifetimes'),[initial.bindingSha256+'.json']);
        const fresh=authorityScanDomain({rootPath:namespaceRoot,namespaceIds:namespaces,classifyEntry(row){if(row.relativePath!==lifetimeRelative)authorityOwnerFailure('local-worker-supervisor:initial-baseline-changed');return authorityClassifyLifetime(row,'local-worker-supervisor',namespaces[2],repo);}});
        const current=owner.readCurrentInitialLifetime(),anchorAfter=workerExternalSnapshot(repo,initial.identity.stateRoot,namespaces);
        if(current===null||authorityDigest(current)!==authorityDigest(initial)||authorityDigest(fresh)!==authorityDigest(registered)||authorityDigest(anchorAfter)!==authorityDigest(anchorBefore))authorityOwnerFailure('local-worker-supervisor:initial-baseline-CAS');
      }
    }
    const snapshots=[registered];for(const root of roots){const state=authorityReadSource({namespaceId:namespaces[1],filePath:join(root.rootPath,'state.json'),semantic:({value})=>{if(!validateLocalSupervisorState(value).ok||authorityDigest(value)!==root.rootRecordSha256)authorityOwnerFailure('local-worker-supervisor:external-anchor-drift');return value;}});workerAuthorityReposByRoot.set(root.rootPath,repo);snapshots.push(authorityScanDomain({rootPath:root.rootPath,namespaceIds:namespaces,classifyEntry(entry){const {relativePath:p,value}=entry;if(p==='state.json'&&validateLocalSupervisorState(value).ok)return {namespaceId:namespaces[1],active:value.owner!==null||value.status!=='ready',semantic:value};if(p==='supervisor.json'&&validateLocalWorkerSupervisorRecord(value).ok)return {namespaceId:namespaces[2],active:value.workers.some(w=>w.cleanupState!=='cleaned'),semantic:value};if(p==='supervisor-cancel.json'&&validateLocalWorkerSupervisorCancel(value).ok)return {namespaceId:namespaces[2],active:true,semantic:value};authorityOwnerFailure('local-worker-supervisor:retained-or-unknown-external-entry');}}));}
    return authorityMergeSnapshots(snapshots,namespaces);
  };
  const owner=authorityCreateDomainOwner({repository:repo,producerId:'local-worker-supervisor',kinds:['dispatch','armed-capability'],namespaceIds:namespaces,scan,transitionScope(identity){const rootPath=identity?.stateRoot;if(typeof rootPath!=='string')authorityOwnerFailure('local-worker-supervisor:owning-root-required');const spec={mutablePaths:['supervisor.json','supervisor-cancel.json'].map(p=>join(rootPath,p)),creations:[{rootPath,relativePattern:'^supervisor(?:-cancel)?\\.json$'}]};if(identity.enrollment){const snapshot=workerExternalSnapshot(repo,rootPath,namespaces),anchor=snapshot.entries.find(e=>e.relativePath==='state.json');if(!anchor)authorityOwnerFailure('local-worker-supervisor:anchor-unavailable');const registrationPath=join(repo.commonDir,'agent-pipeline','local-worker-supervisor','external-roots',authorityDigest(rootPath)+'.json');if(!existsSync(registrationPath))spec.enrollment={rootPath,registrationPath,snapshot,anchorSourceFact:anchor.sourceFact};}return spec;},sourceModulePaths:[import.meta.url,...['local-supervisor-state.mjs','session-authority-domain-owner.mjs','session-authority-registry.mjs'].map(p=>new URL(p,import.meta.url).href)].map(authorityFileURLToPath),terminalObservation(result,identity){const enrollment=workerEnrollmentTerminals.get(result);if(enrollment){if(enrollment.stateRoot!==identity?.stateRoot||JSON.stringify(enrollment.repository)!==JSON.stringify(repo))return null;const registration=authorityReadSource({namespaceId:'registered-external-state-roots',filePath:enrollment.registrationPath,semantic:({value})=>value}),anchor=authorityReadSource({namespaceId:'supervisor-state',filePath:join(enrollment.stateRoot,'state.json'),semantic:({value})=>value});if(authorityDigest(registration.sourceFact)!==authorityDigest(enrollment.registration)||authorityDigest(anchor.sourceFact)!==authorityDigest(enrollment.anchor))return null;return {terminal:'completed',sourceFacts:[registration.sourceFact,anchor.sourceFact]};}const snapshot=scan();const supervisor=snapshot.entries.filter(e=>e.value?.schema===LOCAL_WORKER_SUPERVISOR_RECORD_SCHEMA);if(!supervisor.length||supervisor.some(e=>e.value.workers.some(w=>w.cleanupState!=='cleaned'))||snapshot.activeFacts.some(f=>f.namespaceId!==namespaces[2]))return null;return {terminal:'completed',sourceFacts:supervisor.map(e=>e.sourceFact)};}});
  workerAuthorityOwners.set(key,owner);workerAuthorityPorts.set(owner.port,repo);return owner;
}

export function createLocalWorkerSupervisorAuthorityProducerPort({repository}){return workerAuthorityOwner(repository).port;}

export function isOwnedLocalWorkerSupervisorAuthorityProducerPort(port,{repository}){try{return JSON.stringify(workerAuthorityPorts.get(port))===JSON.stringify(authorityActualRepository(repository));}catch{return false;}}

function workerExternalSnapshot(repo,rootPath,namespaces){return authorityScanDomain({rootPath,namespaceIds:namespaces,classifyEntry(entry){const {relativePath:p,value}=entry;if(p==='state.json'&&validateLocalSupervisorState(value).ok)return {namespaceId:namespaces[1],active:value.owner!==null||value.status!=='ready',semantic:value};if(p==='supervisor.json'&&validateLocalWorkerSupervisorRecord(value).ok)return {namespaceId:namespaces[2],active:value.workers.some(w=>w.cleanupState!=='cleaned'),semantic:value};if(p==='supervisor-cancel.json'&&validateLocalWorkerSupervisorCancel(value).ok)return {namespaceId:namespaces[2],active:true,semantic:value};authorityOwnerFailure('local-worker-supervisor:retained-or-unknown-external-entry');}});}

function withWorkerAuthority(request,stateRoot,operation){enrollLocalWorkerSupervisorAuthorityRoot({request,stateRoot});authorityOwnerFailure('local-worker-supervisor:async-native-journal-phase-unavailable');}

const workerEnrollmentTerminals=new WeakMap();

export function enrollLocalWorkerSupervisorAuthorityRoot({request,stateRoot}){const repo=authorityRepositoryFromRoot(request.repository.sourceRoot),anchor=readBoundedJson(join(stateRoot,'state.json'));if(!validateStateRoot(request,stateRoot)||!validateLocalSupervisorState(anchor).ok)authorityOwnerFailure('local-worker-supervisor:actual-root-required');const registrationPath=join(repo.commonDir,'agent-pipeline','local-worker-supervisor','external-roots',authorityDigest(stateRoot)+'.json'),owner=workerAuthorityOwner(repo);if(existsSync(registrationPath)){const current=authorityReadSource({namespaceId:'registered-external-state-roots',filePath:registrationPath,semantic:({value})=>value});if(current.value?.rootRecordSha256!==authorityDigest(anchor)||current.value.rootPath!==stateRoot)authorityOwnerFailure('local-worker-supervisor:registration-drift');workerAuthorityReposByRoot.set(stateRoot,repo);return {ok:true,code:'LWS-AUTHORITY-ROOT-ALREADY-ENROLLED'};}const token=Object.freeze({});return owner.run({requestSha256:localWorkerSupervisorSha256(request),stateRoot,enrollment:true},()=>{authorityPublishRoot({repository:repo,producerId:'local-worker-supervisor',rootPath:stateRoot,rootRecord:anchor});const registration=authorityReadSource({namespaceId:'registered-external-state-roots',filePath:registrationPath,semantic:({value})=>value}).sourceFact;const actual=authorityReadSource({namespaceId:'supervisor-state',filePath:join(stateRoot,'state.json'),semantic:({value})=>value});if(actual.sourceFact.semanticSha256!==authorityDigest(anchor))authorityOwnerFailure('local-worker-supervisor:enrollment-anchor-drift');workerEnrollmentTerminals.set(token,{repository:repo,stateRoot,registrationPath,registration,anchor:actual.sourceFact});workerAuthorityReposByRoot.set(stateRoot,repo);return {ok:true,code:'LWS-AUTHORITY-ROOT-ENROLLED'};},()=>token);}

function withExistingWorkerAuthority(stateRoot,operation){const repo=workerAuthorityReposByRoot.get(stateRoot);if(!repo)authorityOwnerFailure('local-worker-supervisor:owning-root-entry-required');return workerAuthorityOwner(repo).run({stateRoot},operation);}

export async function runLocalWorkerSupervisor(input){const planned=planLocalWorkerSupervisor(input);if(!planned.ok||planned.plan?.status!=='ready'||input.activate!==true)return runLocalWorkerSupervisorUnregistered(input);return withWorkerAuthority(input.request,input.stateRoot,async()=>runLocalWorkerSupervisorUnregistered(input));}

export function cancelLocalWorkerSupervisor(input){return withExistingWorkerAuthority(input?.stateRoot,()=>cancelLocalWorkerSupervisorUnregistered(input));}

export function cleanupLocalWorkerSupervisor(input){return withExistingWorkerAuthority(input?.stateRoot,()=>cleanupLocalWorkerSupervisorUnregistered(input));}
