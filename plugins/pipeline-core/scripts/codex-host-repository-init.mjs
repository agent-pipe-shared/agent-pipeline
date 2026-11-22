#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

import { closeSync, constants, existsSync, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { isSuccessfulSpawn } from "../lib/successful-spawn.mjs";
import { inspectProjectOnboardingV3 } from "../lib/project-onboarding-v3.mjs";
import { CODEX_HOST_REPOSITORY_INIT_DIRECTORY, CODEX_HOST_REPOSITORY_INIT_INTENT, CODEX_HOST_REPOSITORY_INIT_MARKER, CODEX_HOST_REPOSITORY_INIT_PENDING_DIRECTORY, CODEX_HOST_REPOSITORY_INIT_RECEIPT, codexHostRepositoryAuthoritySha256, readCodexHostRepositoryInitAdmission } from "../lib/codex-host-layout.mjs";
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { APPLY_SCHEMA, GIT_INITIALIZED_FILE, GIT_INITIALIZED_SCHEMA, GIT_RESERVATION_FILE, GIT_RESERVATION_SCHEMA, GIT_TEMPLATE_DIRECTORY, HostInitDriftError, INITIAL_GIT_PATHS, PLAN_SCHEMA, assertPhysicalDirectory, assertPhysicalParents, createPrivateDirectory, digest, drift, exactFile, fsyncDirectory, parseGitVersion, physicalIdentity, physicalTreeSnapshot, portableSnapshot, readBoundFile, readBoundFileObservation, removeCreatedDirectory, removeCreatedFile, safeRoot, samePhysicalIdentity, sha256 } from "../lib/codex-host-repository-init-cli-support.mjs";

function applyAction(root, planSha256) {
  return {
    kind: "command",
    executable: "node",
    argv: [
      fileURLToPath(import.meta.url),
      "apply",
      "--root",
      root,
      "--plan-sha256",
      planSha256,
      "--activate",
    ],
    mutation: true,
    requiresConfirmation: true,
    requiresHostBoundary: true,
    expected: {
      schema: APPLY_SCHEMA,
      statuses: ["restart-required", "host-preimage-changed", "git-unavailable", "apply-failed", "rollback-failed"],
    },
  };
}

export function planHostRepositoryInit({ rootDir = process.cwd(), deps = {} } = {}) {
  const root = safeRoot(rootDir, deps);
  // "codex" here is a fact about this path, not a default being preserved:
  // this whole file binds Codex's own sandbox-observed virtual .git/.codex
  // control mounts to one host-only Git initialization, so it is Codex-only
  // by construction and never reachable for any other runner
  // (project-onboarding-v3.mjs no longer assumes an absent runner is
  // "codex"; backlog: absent-runner-flag-silently-defaults-to-codex).
  const lifecycle = (deps.inspectProjectOnboardingV3 ?? inspectProjectOnboardingV3)({
    rootDir: root,
    intent: "bootstrap",
    runner: "codex",
    deps,
  });
  const accepted = lifecycle.status === "host-repository-init-required"
    && lifecycle.repository?.status === "host-managed"
    && lifecycle.repository?.mode === "host-managed"
    && lifecycle.repository?.gitVersion === null
    && lifecycle.runtime?.status === "plugin-managed-unattested"
    && lifecycle.runtime?.sourceSha256
    && lifecycle.runtime?.targetsSha256 === null
    && lifecycle.runtime?.barrierSha256 === null
    && lifecycle.runtime?.readbackSha256 === null
    && lifecycle.continuity?.status === "valid"
    && lifecycle.appServer?.required === false
    && lifecycle.appServer?.status === "not-requested"
    && lifecycle.appServer?.code === null
    && lifecycle.nextAction?.kind === "command"
    && lifecycle.nextAction?.executable === "node"
    && JSON.stringify(lifecycle.nextAction?.argv) === JSON.stringify([
      fileURLToPath(import.meta.url),
      "plan",
      "--root",
      root,
    ])
    && lifecycle.nextAction?.mutation === false
    && lifecycle.nextAction?.requiresConfirmation === false;
  if (!accepted) {
    return {
      schema: PLAN_SCHEMA,
      status: "not-applicable",
      root,
      planSha256: null,
      applyAction: null,
      diagnostics: [{ code: "host_managed_bootstrap_not_ready" }],
    };
  }
  const snapshot = portableSnapshot(root, deps);
  const planSha256 = digest(snapshot);
  return {
    schema: PLAN_SCHEMA,
    status: "ready",
    root,
    planSha256,
    changes: [
      ".git",
      ".git/agent-pipeline/onboarding/continuity-history.json",
      CODEX_HOST_REPOSITORY_INIT_PENDING_DIRECTORY,
      CODEX_HOST_REPOSITORY_INIT_DIRECTORY,
      CODEX_HOST_REPOSITORY_INIT_INTENT,
      CODEX_HOST_REPOSITORY_INIT_RECEIPT,
      CODEX_HOST_REPOSITORY_INIT_MARKER,
    ],
    createsCommit: false,
    applyAction: applyAction(root, planSha256),
    diagnostics: [],
  };
}

function writeDurableExclusive(path, bytes, fs = {}) {
  const open = fs.openSync ?? openSync;
  const write = fs.writeFileSync ?? writeFileSync;
  const sync = fs.fsyncSync ?? fsyncSync;
  const close = fs.closeSync ?? closeSync;
  const fstat = fs.fstatSync ?? fstatSync;
  const fsConstants = fs.constants ?? constants;
  let descriptor;
  const parent = dirname(path);
  const parentIdentity = assertPhysicalDirectory(parent, fs);
  try {
    descriptor = open(path, fsConstants.O_WRONLY | fsConstants.O_CREAT
      | fsConstants.O_EXCL | (fsConstants.O_NOFOLLOW ?? 0), 0o600);
    write(descriptor, bytes);
    sync(descriptor);
    const identity = physicalIdentity(fstat(descriptor), "file");
    if (!identity) throw new Error("published host-init file identity is unavailable");
    if (!samePhysicalIdentity(parent, parentIdentity, fs)) {
      throw new Error("host-init file parent changed during publication");
    }
    return identity;
  } finally {
    if (descriptor !== undefined) close(descriptor);
  }
}

function ensureExactDurableFile(path, bytes, fs = {}) {
  if ((fs.existsSync ?? existsSync)(path)) {
    const open = fs.openSync ?? openSync;
    const fstat = fs.fstatSync ?? fstatSync;
    const read = fs.readFileSync ?? readFileSync;
    const sync = fs.fsyncSync ?? fsyncSync;
    const close = fs.closeSync ?? closeSync;
    const fsConstants = fs.constants ?? constants;
    const parent = dirname(path);
    const parentIdentity = assertPhysicalDirectory(parent, fs);
    const before = physicalIdentity((fs.lstatSync ?? lstatSync)(path), "file");
    let descriptor;
    try {
      if (!before) throw drift("host-init transaction file drifted");
      descriptor = open(path, fsConstants.O_RDWR | (fsConstants.O_NOFOLLOW ?? 0));
      const opened = physicalIdentity(fstat(descriptor), "file");
      if (!opened || opened.dev !== before.dev || opened.ino !== before.ino
        || read(descriptor).compare(bytes) !== 0) {
        throw drift("host-init transaction file drifted");
      }
      sync(descriptor);
      const after = physicalIdentity(fstat(descriptor), "file");
      if (!after || after.dev !== opened.dev || after.ino !== opened.ino
        || !samePhysicalIdentity(path, opened, fs)
        || !samePhysicalIdentity(parent, parentIdentity, fs)) {
        throw drift("host-init transaction file changed during durability replay");
      }
      return opened;
    } finally {
      if (descriptor !== undefined) close(descriptor);
    }
  }
  const identity = writeDurableExclusive(path, bytes, fs);
  if (!samePhysicalIdentity(path, identity, fs) || !exactFile(path, bytes, fs)) {
    throw drift("host-init transaction file readback failed");
  }
  return identity;
}

function transactionIntent(root, planSha256) {
  return {
    schema: "pipeline.codex-host-repository-init-intent.v1",
    rootSha256: sha256(Buffer.from(root, "utf8")),
    planSha256,
  };
}

function prepareTransaction(root, planSha256, fs = {}) {
  const pendingPath = join(root, CODEX_HOST_REPOSITORY_INIT_PENDING_DIRECTORY);
  const parent = join(root, ".claude/.runtime/agent-pipeline/onboarding");
  const intentBytes = Buffer.from(`${JSON.stringify(transactionIntent(root, planSha256), null, 2)}\n`, "utf8");
  const exists = fs.existsSync ?? existsSync;
  assertPhysicalParents(root, ".claude/.runtime/agent-pipeline/onboarding", fs);
  const parentIdentity = assertPhysicalDirectory(parent, fs);
  let pendingIdentity;
  let intentIdentity;
  if (!exists(pendingPath)) {
    (fs.mkdirSync ?? mkdirSync)(pendingPath, { mode: 0o700 });
    pendingIdentity = physicalIdentity((fs.lstatSync ?? lstatSync)(pendingPath), "directory");
    if (!pendingIdentity) throw new Error("host-init pending transaction identity is unavailable");
    intentIdentity = ensureExactDurableFile(join(pendingPath, "intent.json"), intentBytes, fs);
  }
  pendingIdentity ??= assertPhysicalDirectory(pendingPath, fs);
  const intent = readBoundFileObservation(join(pendingPath, "intent.json"), fs);
  if (!intent || intent.bytes.compare(intentBytes) !== 0
    || !samePhysicalIdentity(pendingPath, pendingIdentity, fs)) {
    throw drift("host-init pending transaction does not match the reviewed plan");
  }
  intentIdentity = ensureExactDurableFile(
    join(pendingPath, "intent.json"),
    intentBytes,
    fs,
  );
  fsyncDirectory(pendingPath, fs);
  fsyncDirectory(parent, fs);
  if (!samePhysicalIdentity(pendingPath, pendingIdentity, fs)
    || !samePhysicalIdentity(parent, parentIdentity, fs)) {
    throw drift("host-init pending transaction changed during durability replay");
  }
  return {
    pendingPath,
    intentBytes,
    cleanup: {
      pending: { path: pendingPath, identity: pendingIdentity },
      intent: {
        path: join(pendingPath, "intent.json"),
        identity: intentIdentity,
        bytes: intentBytes,
      },
    },
  };
}

function readClosedJson(path, keys, schema, fs = {}) {
  try {
    const observed = readBoundFileObservation(path, fs);
    if (!observed) return null;
    const value = JSON.parse(observed.bytes.toString("utf8"));
    return value && typeof value === "object" && !Array.isArray(value)
      && value.schema === schema
      && JSON.stringify(Object.keys(value).sort()) === JSON.stringify([...keys].sort())
      ? { value, bytes: observed.bytes, identity: observed.identity }
      : null;
  } catch {
    return null;
  }
}

function initialGitTree(path, fs = {}) {
  let rows;
  try {
    rows = physicalTreeSnapshot(path, fs).filter(
      (row) => row.path !== "agent-pipeline" && !row.path.startsWith("agent-pipeline/"),
    );
  } catch (error) {
    if (error instanceof HostInitDriftError
      || ["ENOENT", "ENOTDIR", "ELOOP"].includes(error?.code)) {
      throw error instanceof HostInitDriftError
        ? error
        : drift("initialized Git control tree changed during observation");
    }
    throw error;
  }
  if (rows.some((row) => !INITIAL_GIT_PATHS.has(row.path))) {
    throw drift("initialized Git control tree contains an unexpected path");
  }
  if (!INITIAL_GIT_PATHS.size || rows.length !== INITIAL_GIT_PATHS.size) {
    throw drift("initialized Git control tree is incomplete");
  }
  return rows.map(({ path: relativePath, kind, sha256: digestValue = null }) => ({
    path: relativePath,
    kind,
    sha256: digestValue,
  }));
}

function prepareGitControl(root, planSha256, currentGitVersion, pendingPath, spawn, fs = {}) {
  const gitPath = join(root, ".git");
  const reservationPath = join(pendingPath, GIT_RESERVATION_FILE);
  const initializedPath = join(pendingPath, GIT_INITIALIZED_FILE);
  const templatePath = join(pendingPath, GIT_TEMPLATE_DIRECTORY);
  const exists = fs.existsSync ?? existsSync;
  const rootSha256 = sha256(Buffer.from(root, "utf8"));
  let gitIdentity;
  let reservationIdentity;
  let reservationBytes;
  if (!exists(gitPath)) {
    const rootIdentity = assertPhysicalDirectory(root, fs);
    (fs.mkdirSync ?? mkdirSync)(gitPath, { mode: 0o700 });
    gitIdentity = physicalIdentity((fs.lstatSync ?? lstatSync)(gitPath), "directory");
    if (!gitIdentity || !samePhysicalIdentity(root, rootIdentity, fs)) {
      throw drift("Git reservation identity is unavailable");
    }
    const reservation = {
      schema: GIT_RESERVATION_SCHEMA,
      rootSha256,
      planSha256,
      device: gitIdentity.dev,
      inode: gitIdentity.ino,
    };
    reservationBytes = Buffer.from(`${JSON.stringify(reservation, null, 2)}\n`, "utf8");
    reservationIdentity = ensureExactDurableFile(reservationPath, reservationBytes, fs);
    fsyncDirectory(gitPath, fs);
    fsyncDirectory(root, fs);
    fsyncDirectory(pendingPath, fs);
  } else {
    const observed = readClosedJson(
      reservationPath,
      ["device", "inode", "planSha256", "rootSha256", "schema"],
      GIT_RESERVATION_SCHEMA,
      fs,
    );
    gitIdentity = physicalIdentity((fs.lstatSync ?? lstatSync)(gitPath), "directory");
    if (!observed || !gitIdentity
      || observed.value.rootSha256 !== rootSha256
      || observed.value.planSha256 !== planSha256
      || observed.value.device !== gitIdentity.dev
      || observed.value.inode !== gitIdentity.ino) {
      throw drift("existing Git control path is not the reserved transaction path");
    }
    reservationBytes = observed.bytes;
    reservationIdentity = ensureExactDurableFile(
      reservationPath,
      reservationBytes,
      fs,
    );
  }

  const initialized = exists(initializedPath)
    ? readClosedJson(
      initializedPath,
      ["gitTreeSha256", "gitVersion", "planSha256", "rootSha256", "schema"],
      GIT_INITIALIZED_SCHEMA,
      fs,
    )
    : null;
  if (initialized) {
    const logicalTree = initialGitTree(gitPath, fs);
    if (initialized.value.rootSha256 !== rootSha256
      || initialized.value.planSha256 !== planSha256
      || parseGitVersion(`git version ${initialized.value.gitVersion}`) !== initialized.value.gitVersion
      || initialized.value.gitTreeSha256 !== sha256(Buffer.from(JSON.stringify(logicalTree), "utf8"))) {
      throw drift("initialized Git control proof drifted");
    }
    const initializedIdentity = ensureExactDurableFile(
      initializedPath,
      initialized.bytes,
      fs,
    );
    (fs.faultInjector ?? (() => {}))("before-git-control-fsync");
    fsyncDirectory(gitPath, fs);
    fsyncDirectory(pendingPath, fs);
    return {
      gitIdentity,
      gitVersion: initialized.value.gitVersion,
      gitTreeSha256: initialized.value.gitTreeSha256,
      cleanup: {
        reservation: {
          path: reservationPath,
          identity: reservationIdentity,
          bytes: reservationBytes,
        },
        initialized: {
          path: initializedPath,
          identity: initializedIdentity,
          bytes: initialized.bytes,
        },
        template: {
          path: templatePath,
          identity: assertPhysicalDirectory(templatePath, fs),
        },
      },
    };
  }
  if (exists(initializedPath)) throw drift("initialized Git control proof is invalid");

  if (!exists(templatePath)) (fs.mkdirSync ?? mkdirSync)(templatePath, { mode: 0o700 });
  const templateIdentity = assertPhysicalDirectory(templatePath, fs);
  if ((fs.readdirSync ?? readdirSync)(templatePath).length !== 0) {
    throw drift("Git initialization template is not empty");
  }
  const initializedResult = spawn(
    "git",
    ["init", "--initial-branch=main", `--template=${templatePath}`],
    { cwd: root, encoding: "utf8" },
  );
  if (!isSuccessfulSpawn(initializedResult)) {
    return { status: "git-init-failed", gitIdentity };
  }
  if (!samePhysicalIdentity(gitPath, gitIdentity, fs)) {
    throw drift("Git control identity changed during initialization");
  }
  if (!samePhysicalIdentity(templatePath, templateIdentity, fs)
    || (fs.readdirSync ?? readdirSync)(templatePath).length !== 0) {
    throw drift("Git initialization template changed during initialization");
  }
  const logicalTree = initialGitTree(gitPath, fs);
  const initializedProof = {
    schema: GIT_INITIALIZED_SCHEMA,
    rootSha256,
    planSha256,
    gitVersion: currentGitVersion,
    gitTreeSha256: sha256(Buffer.from(JSON.stringify(logicalTree), "utf8")),
  };
  const initializedBytes = Buffer.from(`${JSON.stringify(initializedProof, null, 2)}\n`, "utf8");
  const initializedIdentity = ensureExactDurableFile(initializedPath, initializedBytes, fs);
  (fs.faultInjector ?? (() => {}))("before-git-control-fsync");
  fsyncDirectory(gitPath, fs);
  fsyncDirectory(pendingPath, fs);
  return {
    gitIdentity,
    gitVersion: currentGitVersion,
    gitTreeSha256: initializedProof.gitTreeSha256,
    cleanup: {
      reservation: {
        path: reservationPath,
        identity: reservationIdentity,
        bytes: reservationBytes,
      },
      initialized: {
        path: initializedPath,
        identity: initializedIdentity,
        bytes: initializedBytes,
      },
      template: { path: templatePath, identity: templateIdentity },
    },
  };
}

function ensurePrivateDirectory(path, parent, created, fs = {}) {
  const exists = fs.existsSync ?? existsSync;
  if (exists(path)) {
    assertPhysicalDirectory(path, fs);
    return;
  }
  createPrivateDirectory(path, parent, created, fs);
}

function bindPrivateContinuity(root, {
  planSha256,
  gitVersion,
  gitIdentity,
  gitTreeSha256,
  pendingPath,
  intentBytes,
}, fs = {}, created = {}) {
  const source = join(root, ".claude/.runtime/agent-pipeline/onboarding/continuity-history.json");
  const git = join(root, ".git");
  const agentPipeline = join(git, "agent-pipeline");
  const directory = join(agentPipeline, "onboarding");
  const target = join(directory, "continuity-history.json");
  const admissionPath = join(pendingPath, "admission");
  const receiptPath = join(admissionPath, "receipt.json");
  const markerPath = join(admissionPath, "marker.json");
  const intentPath = join(admissionPath, "intent.json");
  const finalAdmissionPath = join(root, CODEX_HOST_REPOSITORY_INIT_DIRECTORY);
  const admissionParent = join(root, ".claude/.runtime/agent-pipeline/onboarding");
  const read = fs.readFileSync ?? readFileSync;
  const historyBytes = readBoundFile(source, fs);
  if (!historyBytes) throw new Error("portable continuity history changed during binding");
  if (!samePhysicalIdentity(git, gitIdentity, fs)) throw new Error("Git control identity changed before continuity binding");
  ensurePrivateDirectory(agentPipeline, git, created, fs);
  ensurePrivateDirectory(directory, agentPipeline, created, fs);
  assertPhysicalParents(root, ".git/agent-pipeline/onboarding", fs);
  created.history = {
    identity: ensureExactDurableFile(target, historyBytes, fs),
    bytes: historyBytes,
  };
  if (!created.history.identity) throw new Error("created continuity identity is unavailable");
  fsyncDirectory(directory, fs);
  const receipt = {
    schema: "pipeline.codex-host-repository-init-receipt.v2",
    planSha256,
    rootSha256: sha256(Buffer.from(root, "utf8")),
    authoritySha256: codexHostRepositoryAuthoritySha256(root, {
      lstat: fs.lstatSync ?? lstatSync,
      readFile: read,
    }),
    historySha256: sha256(historyBytes),
    gitVersion,
    gitDevice: gitIdentity.dev,
    gitInode: gitIdentity.ino,
    gitTreeSha256,
    branch: "main",
  };
  if (receipt.authoritySha256 === null) throw new Error("host-init authority is unavailable");
  const receiptBytes = Buffer.from(`${JSON.stringify(receipt, null, 2)}\n`, "utf8");
  if (!(fs.existsSync ?? existsSync)(admissionPath)) {
    (fs.mkdirSync ?? mkdirSync)(admissionPath, { mode: 0o700 });
  }
  const admissionIdentity = assertPhysicalDirectory(admissionPath, fs);
  const admissionParentIdentity = assertPhysicalDirectory(admissionParent, fs);
  created.intent = {
    identity: ensureExactDurableFile(intentPath, intentBytes, fs),
    bytes: intentBytes,
  };
  created.receipt = {
    identity: ensureExactDurableFile(receiptPath, receiptBytes, fs),
    bytes: receiptBytes,
  };
  if (!created.receipt.identity) throw new Error("created receipt identity is unavailable");
  const marker = {
    schema: "pipeline.codex-host-repository-init-marker.v1",
    rootSha256: receipt.rootSha256,
    planSha256: receipt.planSha256,
    intentSha256: sha256(intentBytes),
    receiptSha256: sha256(receiptBytes),
  };
  const markerBytes = Buffer.from(`${JSON.stringify(marker, null, 2)}\n`, "utf8");
  (fs.faultInjector ?? (() => {}))("before-host-init-marker-publication");
  created.marker = {
    identity: ensureExactDurableFile(markerPath, markerBytes, fs),
    bytes: markerBytes,
  };
  if (!created.marker.identity) throw new Error("created host-init marker identity is unavailable");
  fsyncDirectory(admissionPath, fs);
  if (sha256(Buffer.from(JSON.stringify(initialGitTree(git, fs)), "utf8")) !== gitTreeSha256) {
    throw new Error("Git control tree changed before admission publication");
  }
  if (!samePhysicalIdentity(admissionPath, admissionIdentity, fs)) {
    throw new Error("host-init admission directory changed before publication");
  }
  if ((fs.existsSync ?? existsSync)(finalAdmissionPath)) {
    throw new Error("host-init admission appeared before atomic publication");
  }
  (fs.faultInjector ?? (() => {}))("before-host-init-admission-rename");
  (fs.renameSync ?? renameSync)(admissionPath, finalAdmissionPath);
  created.admission = admissionIdentity;
  if (!samePhysicalIdentity(finalAdmissionPath, admissionIdentity, fs)) {
    throw new Error("host-init admission identity changed during publication");
  }
  if (!samePhysicalIdentity(admissionParent, admissionParentIdentity, fs)) {
    throw new Error("host-init admission parent changed during publication");
  }
  fsyncDirectory(admissionParent, fs);
  const readback = readCodexHostRepositoryInitAdmission(root, {
    lstat: fs.lstatSync ?? lstatSync,
    readFile: fs.readFileSync ?? readFileSync,
    open: fs.openSync ?? openSync,
    fstat: fs.fstatSync ?? fstatSync,
    close: fs.closeSync ?? closeSync,
    fsConstants: fs.constants ?? constants,
    platform: fs.process?.platform ?? process.platform,
  });
  if (!readback || readback.gitVersion !== gitVersion || readback.repositoryMode !== "host-managed") {
    throw new Error("host-init admission exact readback failed");
  }
  if (sha256(Buffer.from(JSON.stringify(initialGitTree(git, fs)), "utf8")) !== gitTreeSha256) {
    throw new Error("Git control tree changed during admission publication");
  }
}

export function applyHostRepositoryInit({
  rootDir = process.cwd(),
  planSha256,
  activate = false,
  deps = {},
} = {}) {
  let root;
  try {
    root = safeRoot(rootDir, deps);
    if (!activate || !/^[a-f0-9]{64}$/u.test(planSha256 ?? "")) throw new Error("activation and a plan digest are required");
    const snapshot = portableSnapshot(root, deps);
    if (digest(snapshot) !== planSha256) {
      return { schema: APPLY_SCHEMA, status: "host-preimage-changed", root, diagnostics: [{ code: "plan_digest_mismatch" }] };
    }
    const exists = deps.existsSync ?? existsSync;
    const currentAdmission = readCodexHostRepositoryInitAdmission(root, {
      lstat: deps.lstatSync ?? lstatSync,
      readFile: deps.readFileSync ?? readFileSync,
      open: deps.openSync ?? openSync,
      fstat: deps.fstatSync ?? fstatSync,
      close: deps.closeSync ?? closeSync,
      fsConstants: deps.constants ?? constants,
      platform: deps.process?.platform ?? process.platform,
    });
    const currentGitPath = join(root, ".git");
    if (currentAdmission && exists(currentGitPath)
      && !exists(join(root, ".codex")) && !exists(join(root, ".agents"))) {
      let completedPostimageCurrent = false;
      try {
        const currentGitIdentity = physicalIdentity(
          (deps.lstatSync ?? lstatSync)(currentGitPath),
          "directory",
        );
        completedPostimageCurrent = currentAdmission.planSha256 === planSha256
          && currentGitIdentity?.dev === currentAdmission.gitDevice
          && currentGitIdentity?.ino === currentAdmission.gitInode
          && sha256(Buffer.from(JSON.stringify(initialGitTree(currentGitPath, deps)), "utf8"))
            === currentAdmission.gitTreeSha256;
      } catch {
        completedPostimageCurrent = false;
      }
      if (!completedPostimageCurrent) {
        return {
          schema: APPLY_SCHEMA,
          status: "host-preimage-changed",
          root,
          diagnostics: [{ code: "completed_git_control_drift" }],
        };
      }
      return {
        schema: APPLY_SCHEMA,
        status: "restart-required",
        root,
        gitVersion: currentAdmission.gitVersion,
        branch: "main",
        createsCommit: false,
        operatorAction: "Restart the current project session once so Codex remounts the newly initialized repository.",
        diagnostics: [],
      };
    }
    const pendingPath = join(root, CODEX_HOST_REPOSITORY_INIT_PENDING_DIRECTORY);
    const resuming = exists(pendingPath);
    if (exists(join(root, ".codex")) || exists(join(root, ".agents"))
      || (exists(join(root, ".git")) && !resuming)) {
      return { schema: APPLY_SCHEMA, status: "host-preimage-changed", root, diagnostics: [{ code: "reserved_host_path_present" }] };
    }
    let transaction;
    try {
      transaction = prepareTransaction(root, planSha256, deps);
    } catch (error) {
      if (!(error instanceof HostInitDriftError)) {
        return {
          schema: APPLY_SCHEMA,
          status: "apply-failed",
          root,
          diagnostics: [{ code: "git_control_preparation_failed" }],
        };
      }
      return {
        schema: APPLY_SCHEMA,
        status: "host-preimage-changed",
        root,
        diagnostics: [{ code: "pending_git_control_drift" }],
      };
    }
    const spawn = deps.spawnSync ?? spawnSync;
    const observed = spawn("git", ["--version"], { cwd: root, encoding: "utf8" });
    const currentGitVersion = isSuccessfulSpawn(observed) ? parseGitVersion(observed.stdout) : null;
    if (!currentGitVersion) {
      return { schema: APPLY_SCHEMA, status: "git-unavailable", root, diagnostics: [{ code: "git_2_28_required" }] };
    }
    let gitControl;
    try {
      gitControl = prepareGitControl(
        root,
        planSha256,
        currentGitVersion,
        transaction.pendingPath,
        spawn,
        deps,
      );
    } catch (error) {
      if (!(error instanceof HostInitDriftError)) {
        return {
          schema: APPLY_SCHEMA,
          status: "apply-failed",
          root,
          diagnostics: [{ code: "git_control_preparation_failed" }],
        };
      }
      return {
        schema: APPLY_SCHEMA,
        status: "host-preimage-changed",
        root,
        diagnostics: [{ code: "pending_git_control_drift" }],
      };
    }
    if (gitControl.status === "git-init-failed") {
      return {
        schema: APPLY_SCHEMA,
        status: "apply-failed",
        root,
        diagnostics: [{ code: "git_init_failed_reserved_control_path_retained" }],
      };
    }
    const {
      gitIdentity,
      gitVersion,
      gitTreeSha256,
      cleanup: gitCleanup,
    } = gitControl;
    const gitTree = physicalTreeSnapshot(join(root, ".git"), deps);
    const created = {
      admission: null,
      history: null,
      intent: null,
      receipt: null,
      marker: null,
      directories: [],
    };
    const cleanupQuarantineParent = join(root, ".claude/.runtime/agent-pipeline");
    try {
      bindPrivateContinuity(root, {
        planSha256,
        gitVersion,
        gitIdentity,
        gitTreeSha256,
        pendingPath: transaction.pendingPath,
        intentBytes: transaction.intentBytes,
      }, deps, created);
    } catch (bindingError) {
      try {
        removeCreatedFile(
          join(root, CODEX_HOST_REPOSITORY_INIT_MARKER),
          created.marker?.identity,
          deps,
          created.marker?.bytes ?? null,
          cleanupQuarantineParent,
        );
        removeCreatedFile(
          join(root, CODEX_HOST_REPOSITORY_INIT_RECEIPT),
          created.receipt?.identity,
          deps,
          created.receipt?.bytes ?? null,
          cleanupQuarantineParent,
        );
        removeCreatedFile(
          join(root, CODEX_HOST_REPOSITORY_INIT_INTENT),
          created.intent?.identity,
          deps,
          created.intent?.bytes ?? null,
          cleanupQuarantineParent,
        );
        removeCreatedDirectory(
          join(root, CODEX_HOST_REPOSITORY_INIT_DIRECTORY),
          created.admission,
          deps,
          cleanupQuarantineParent,
        );
        removeCreatedFile(
          join(root, ".git/agent-pipeline/onboarding/continuity-history.json"),
          created.history?.identity,
          deps,
          created.history?.bytes ?? null,
          cleanupQuarantineParent,
        );
        for (const entry of [...created.directories].reverse()) {
          removeCreatedDirectory(
            entry.path,
            entry.identity,
            deps,
            cleanupQuarantineParent,
          );
        }
        if (!samePhysicalIdentity(join(root, ".git"), gitIdentity, deps)
          || JSON.stringify(physicalTreeSnapshot(join(root, ".git"), deps))
            !== JSON.stringify(gitTree)) {
          throw new Error("reserved Git control path changed during rollback");
        }
      } catch {
        return { schema: APPLY_SCHEMA, status: "rollback-failed", root, diagnostics: [{ code: "host_init_identity_changed" }] };
      }
      if (bindingError instanceof HostInitDriftError) {
        return {
          schema: APPLY_SCHEMA,
          status: "host-preimage-changed",
          root,
          diagnostics: [{ code: "host_init_continuity_drift" }],
        };
      }
      return { schema: APPLY_SCHEMA, status: "apply-failed", root, diagnostics: [{ code: "continuity_binding_failed" }] };
    }
    let cleanupDiagnostics = [];
    try {
      (deps.faultInjector ?? (() => {}))("before-host-init-pending-cleanup");
      removeCreatedFile(
        transaction.cleanup.intent.path,
        transaction.cleanup.intent.identity,
        deps,
        transaction.cleanup.intent.bytes,
        cleanupQuarantineParent,
      );
      removeCreatedFile(
        gitCleanup.initialized.path,
        gitCleanup.initialized.identity,
        deps,
        gitCleanup.initialized.bytes,
        cleanupQuarantineParent,
      );
      removeCreatedFile(
        gitCleanup.reservation.path,
        gitCleanup.reservation.identity,
        deps,
        gitCleanup.reservation.bytes,
        cleanupQuarantineParent,
      );
      removeCreatedDirectory(
        gitCleanup.template.path,
        gitCleanup.template.identity,
        deps,
        cleanupQuarantineParent,
      );
      removeCreatedDirectory(
        transaction.cleanup.pending.path,
        transaction.cleanup.pending.identity,
        deps,
        cleanupQuarantineParent,
      );
      fsyncDirectory(join(root, ".claude/.runtime/agent-pipeline/onboarding"), deps);
    } catch {
      // The committed admission is already exact and authoritative. A stale
      // or identity-drifted pending tree is non-authoritative and is retained
      // rather than deleting a path not bound by this invocation.
      cleanupDiagnostics = [{ code: "pending_cleanup_retained" }];
    }
    return {
      schema: APPLY_SCHEMA,
      status: "restart-required",
      root,
      gitVersion,
      branch: "main",
      createsCommit: false,
      operatorAction: "Restart the current project session once so Codex remounts the newly initialized repository.",
      diagnostics: cleanupDiagnostics,
    };
  } catch {
    return {
      schema: APPLY_SCHEMA,
      status: "apply-failed",
      root: root ?? null,
      diagnostics: [{ code: "host_repository_init_failed" }],
    };
  }
}

function valueAfter(argv, name) {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : undefined;
}

export function main(argv = process.argv.slice(2)) {
  const operation = argv[0];
  const rootDir = valueAfter(argv, "--root") ?? process.cwd();
  const result = operation === "plan"
    ? planHostRepositoryInit({ rootDir })
    : operation === "apply"
      ? applyHostRepositoryInit({
        rootDir,
        planSha256: valueAfter(argv, "--plan-sha256"),
        activate: argv.includes("--activate"),
      })
      : { schema: PLAN_SCHEMA, status: "invalid-command", root: null, diagnostics: [{ code: "invalid_command" }] };
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  return ["ready", "restart-required"].includes(result.status) ? 0 : 2;
}

const invokedDirectly = isDirectInvocation(import.meta.url);

if (invokedDirectly) process.exitCode = main();
