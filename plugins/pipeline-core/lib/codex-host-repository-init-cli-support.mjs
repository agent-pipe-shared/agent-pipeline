// SPDX-License-Identifier: SUL-1.0
// Guard module "codex-host-repository-init-cli-support" (layer 0), split out of codex-host-repository-init.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { createHash, randomBytes } from "node:crypto";
import { closeSync, constants, existsSync, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { NEUTRAL_CALIBRATION, NEUTRAL_MANIFEST, NEUTRAL_STATE, resolveProjectAuthorityPaths } from "./project-authority.mjs";

export const PLAN_SCHEMA = "pipeline.codex-host-repository-init-plan.v1";

export const APPLY_SCHEMA = "pipeline.codex-host-repository-init-apply.v1";

export const GIT_RESERVATION_SCHEMA = "pipeline.codex-host-git-reservation.v1";

export const GIT_INITIALIZED_SCHEMA = "pipeline.codex-host-git-initialized.v1";

export const GIT_RESERVATION_FILE = "git-reservation.json";

export const GIT_INITIALIZED_FILE = "git-initialized.json";

export const GIT_TEMPLATE_DIRECTORY = "git-template";

const OPERATIONAL_FS_ERRORS = new Set([
  "EACCES", "EBUSY", "EDQUOT", "EIO", "EMFILE", "ENFILE", "ENOMEM",
  "ENOSPC", "EPERM", "EROFS",
]);

export const INITIAL_GIT_PATHS = new Set([
  "",
  "HEAD",
  "config",
  "objects",
  "objects/info",
  "objects/pack",
  "refs",
  "refs/heads",
  "refs/tags",
]);

function portableAuthorityPaths(root) {
  const authority = resolveProjectAuthorityPaths({ rootDir: root });
  return authority.status === "ready"
    ? authority
    : {
      calibration: NEUTRAL_CALIBRATION,
      manifest: NEUTRAL_MANIFEST,
      state: NEUTRAL_STATE,
    };
}

function safeProjectPath(value) {
  return typeof value === "string"
    && value.length > 0
    && !value.startsWith("/")
    && !value.includes("\\")
    && !value.split("/").some((part) => part === "" || part === "." || part === "..");
}

function requiredPortablePaths(root, read = readFileSync) {
  const authority = portableAuthorityPaths(root);
  let state;
  try { state = JSON.parse(read(join(root, authority.state)).toString("utf8")); } catch {
    throw new Error("portable continuity state is unreadable");
  }
  const prdPath = state?.continuity?.authority?.prd?.path;
  const specPath = state?.continuity?.authority?.spec?.path;
  if (!safeProjectPath(prdPath) || !safeProjectPath(specPath)) {
    throw new Error("portable continuity authority paths are unsafe");
  }
  return [
    "pipeline.user.yaml",
    authority.calibration,
    authority.manifest,
    authority.state,
    "docs/state.md",
    prdPath,
    specPath,
    ".claude/.runtime/agent-pipeline/onboarding/continuity-history.json",
  ];
}

export function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
  }
  return value;
}

export function safeRoot(rootDir, fs = {}) {
  const requested = resolve(rootDir);
  const root = (fs.realpathSync ?? realpathSync)(requested);
  if (root !== requested) throw new Error("root must be a physical non-symlink path");
  const stat = (fs.lstatSync ?? lstatSync)(root);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("root must be a physical directory");
  return root;
}

export function portableSnapshot(root, fs = {}) {
  const read = fs.readFileSync ?? readFileSync;
  const lstat = fs.lstatSync ?? lstatSync;
  const authority = portableAuthorityPaths(root);
  const files = requiredPortablePaths(root, read).map((path) => {
    const absolute = join(root, path);
    const stat = lstat(absolute);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`required portable file is unsafe: ${path}`);
    return { path, sha256: sha256(read(absolute)) };
  });
  const calibrationBytes = read(join(root, authority.calibration));
  const calibration = JSON.parse(calibrationBytes.toString("utf8"));
  if (calibration?.repositoryMode !== "host-managed") {
    throw new Error("portable calibration is not host-managed");
  }
  return {
    root,
    files,
    calibrationSha256: sha256(calibrationBytes),
  };
}

export function digest(snapshot) {
  return sha256(JSON.stringify(stable(snapshot)));
}

export function parseGitVersion(output) {
  const match = String(output ?? "").match(/^git version (\d+)\.(\d+)(?:\.(\d+))?/u);
  if (!match) return null;
  const version = match.slice(1).map((value) => Number.parseInt(value ?? "0", 10));
  return version[0] > 2 || (version[0] === 2 && version[1] >= 28) ? match[0].slice("git version ".length) : null;
}

export function physicalIdentity(info, kind) {
  const valid = kind === "directory"
    ? info && !info.isSymbolicLink() && info.isDirectory()
    : info && !info.isSymbolicLink() && info.isFile() && info.nlink === 1;
  return valid ? { dev: String(info.dev), ino: String(info.ino), kind } : null;
}

export class HostInitDriftError extends Error {}

export function drift(message) {
  return new HostInitDriftError(message);
}

export function samePhysicalIdentity(path, expected, fs = {}) {
  if (!expected) return false;
  try {
    const info = (fs.lstatSync ?? lstatSync)(path);
    const actual = physicalIdentity(info, expected.kind);
    return actual?.dev === expected.dev && actual?.ino === expected.ino;
  } catch (error) {
    if (OPERATIONAL_FS_ERRORS.has(error?.code)) throw error;
    return false;
  }
}

export function physicalTreeSnapshot(path, fs = {}) {
  const lstat = fs.lstatSync ?? lstatSync;
  const readdir = fs.readdirSync ?? readdirSync;
  const rows = [];
  function visit(current, relative) {
    const before = lstat(current);
    const directoryIdentity = physicalIdentity(before, "directory");
    if (directoryIdentity) {
      const names = readdir(current).sort();
      for (const name of names) {
        visit(join(current, name), relative ? `${relative}/${name}` : name);
      }
      if (!samePhysicalIdentity(current, directoryIdentity, fs)
        || JSON.stringify(readdir(current).sort()) !== JSON.stringify(names)) {
        throw drift("Git control directory changed during tree observation");
      }
      rows.push({
        path: relative,
        kind: "directory",
        dev: directoryIdentity.dev,
        ino: directoryIdentity.ino,
      });
      return;
    }
    const observed = readBoundFileObservation(current, fs, { preserveOperationalError: true });
    if (!observed) throw drift("Git control tree contains an unsafe or raced file");
    rows.push({
      path: relative,
      kind: "file",
      dev: observed.identity.dev,
      ino: observed.identity.ino,
      sha256: sha256(observed.bytes),
    });
  }
  visit(path, "");
  return rows.sort((left, right) => left.path.localeCompare(right.path));
}

export function assertPhysicalDirectory(path, fs = {}) {
  const identity = physicalIdentity((fs.lstatSync ?? lstatSync)(path), "directory");
  if (!identity) throw new Error("host-init path contains a non-physical directory");
  return identity;
}

export function assertPhysicalParents(root, relative, fs = {}) {
  let current = root;
  for (const component of relative.split("/")) {
    current = join(current, component);
    assertPhysicalDirectory(current, fs);
  }
}

export function createPrivateDirectory(path, parent, created, fs = {}) {
  const exists = fs.existsSync ?? existsSync;
  if (exists(path)) throw new Error("host-init private directory appeared before creation");
  assertPhysicalDirectory(parent, fs);
  (fs.mkdirSync ?? mkdirSync)(path, { mode: 0o700 });
  const identity = physicalIdentity((fs.lstatSync ?? lstatSync)(path), "directory");
  if (!identity) throw new Error("created host-init directory identity is unavailable");
  created.directories.push({ path, identity });
}

function cleanupCapturePath(quarantineDirectory, fs = {}) {
  const random = fs.randomBytes ?? randomBytes;
  return join(quarantineDirectory, `captured-${random(12).toString("hex")}`);
}

function createCleanupQuarantine(parent, fs = {}) {
  const exists = fs.existsSync ?? existsSync;
  const random = fs.randomBytes ?? randomBytes;
  const parentIdentity = assertPhysicalDirectory(parent, fs);
  const path = join(parent, `.host-init-quarantine-${random(12).toString("hex")}`);
  if (exists(path)) throw new Error("host-init cleanup quarantine already exists");
  (fs.mkdirSync ?? mkdirSync)(path, { mode: 0o700 });
  const identity = physicalIdentity((fs.lstatSync ?? lstatSync)(path), "directory");
  if (!identity || !samePhysicalIdentity(parent, parentIdentity, fs)) {
    throw new Error("host-init cleanup quarantine identity is unavailable");
  }
  fsyncDirectory(parent, fs);
  return { path, identity };
}

function restoreCleanupCapture(path, capture, captured, fs = {}) {
  const exists = fs.existsSync ?? existsSync;
  if (!exists(path) && exists(capture) && samePhysicalIdentity(capture, captured, fs)) {
    (fs.renameSync ?? renameSync)(capture, path);
    fsyncDirectory(dirname(path), fs);
  }
}

export function removeCreatedFile(path, expected, fs = {}, expectedBytes = null, quarantineParent) {
  const exists = fs.existsSync ?? existsSync;
  if (!exists(path)) return;
  if (!samePhysicalIdentity(path, expected, fs)
    || (expectedBytes !== null && !exactFile(path, expectedBytes, fs))) {
    throw new Error("created host-init file changed identity before rollback");
  }
  const parent = dirname(path);
  const parentIdentity = assertPhysicalDirectory(parent, fs);
  const quarantine = createCleanupQuarantine(quarantineParent, fs);
  const capture = cleanupCapturePath(quarantine.path, fs);
  if (exists(capture)) throw new Error("host-init cleanup capture already exists");
  (fs.faultInjector ?? (() => {}))("before-host-init-cleanup-capture", {
    path,
    kind: "file",
  });
  (fs.renameSync ?? renameSync)(path, capture);
  fsyncDirectory(parent, fs);
  fsyncDirectory(quarantine.path, fs);
  const capturedIdentity = physicalIdentity((fs.lstatSync ?? lstatSync)(capture), "file");
  try {
    if (!samePhysicalIdentity(capture, expected, fs)
      || (expectedBytes !== null && !exactFile(capture, expectedBytes, fs))
      || !samePhysicalIdentity(parent, parentIdentity, fs)
      || !samePhysicalIdentity(quarantine.path, quarantine.identity, fs)) {
      throw new Error("created host-init file changed during cleanup capture");
    }
  } catch (error) {
    restoreCleanupCapture(path, capture, capturedIdentity, fs);
    throw error;
  }
}

export function removeCreatedDirectory(path, expected, fs = {}, quarantineParent) {
  const exists = fs.existsSync ?? existsSync;
  const readdir = fs.readdirSync ?? readdirSync;
  if (!exists(path)) return;
  if (!samePhysicalIdentity(path, expected, fs) || readdir(path).length !== 0) {
    throw new Error("created host-init directory changed identity before rollback");
  }
  const parent = dirname(path);
  const parentIdentity = assertPhysicalDirectory(parent, fs);
  const quarantine = createCleanupQuarantine(quarantineParent, fs);
  const capture = cleanupCapturePath(quarantine.path, fs);
  if (exists(capture)) throw new Error("host-init cleanup capture already exists");
  (fs.faultInjector ?? (() => {}))("before-host-init-cleanup-capture", {
    path,
    kind: "directory",
  });
  (fs.renameSync ?? renameSync)(path, capture);
  fsyncDirectory(parent, fs);
  fsyncDirectory(quarantine.path, fs);
  const capturedIdentity = physicalIdentity((fs.lstatSync ?? lstatSync)(capture), "directory");
  try {
    if (!samePhysicalIdentity(capture, expected, fs)
      || readdir(capture).length !== 0
      || !samePhysicalIdentity(parent, parentIdentity, fs)
      || !samePhysicalIdentity(quarantine.path, quarantine.identity, fs)) {
      throw new Error("created host-init directory changed during cleanup capture");
    }
  } catch (error) {
    restoreCleanupCapture(path, capture, capturedIdentity, fs);
    throw error;
  }
}

export function fsyncDirectory(path, fs = {}) {
  if ((fs.process?.platform ?? process.platform) === "win32") return;
  const open = fs.openSync ?? openSync;
  const fstat = fs.fstatSync ?? fstatSync;
  const sync = fs.fsyncSync ?? fsyncSync;
  const close = fs.closeSync ?? closeSync;
  const fsConstants = fs.constants ?? constants;
  const before = physicalIdentity((fs.lstatSync ?? lstatSync)(path), "directory");
  if (!before) throw drift("host-init durability path is not a physical directory");
  const descriptor = open(
    path,
    fsConstants.O_RDONLY
      | (fsConstants.O_DIRECTORY ?? 0)
      | (fsConstants.O_NOFOLLOW ?? 0),
  );
  try {
    const opened = physicalIdentity(fstat(descriptor), "directory");
    if (!opened || opened.dev !== before.dev || opened.ino !== before.ino) {
      throw drift("host-init durability directory changed before fsync");
    }
    sync(descriptor);
    const after = physicalIdentity(fstat(descriptor), "directory");
    if (!after || after.dev !== opened.dev || after.ino !== opened.ino
      || !samePhysicalIdentity(path, opened, fs)) {
      throw drift("host-init durability directory changed during fsync");
    }
  } finally {
    close(descriptor);
  }
}

export function readBoundFileObservation(path, fs = {}, { preserveOperationalError = false } = {}) {
  const lstat = fs.lstatSync ?? lstatSync;
  const open = fs.openSync ?? openSync;
  const fstat = fs.fstatSync ?? fstatSync;
  const read = fs.readFileSync ?? readFileSync;
  const close = fs.closeSync ?? closeSync;
  const fsConstants = fs.constants ?? constants;
  let descriptor;
  try {
    const parent = dirname(path);
    const parentIdentity = assertPhysicalDirectory(parent, fs);
    const before = physicalIdentity(lstat(path), "file");
    if (!before) return null;
    descriptor = open(path, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
    const opened = physicalIdentity(fstat(descriptor), "file");
    if (opened?.dev !== before.dev || opened?.ino !== before.ino) return null;
    const bytes = read(descriptor);
    const after = physicalIdentity(fstat(descriptor), "file");
    return after?.dev === opened.dev && after?.ino === opened.ino
      && samePhysicalIdentity(path, opened, fs)
      && samePhysicalIdentity(parent, parentIdentity, fs)
      ? { bytes, identity: opened }
      : null;
  } catch (error) {
    if (preserveOperationalError && OPERATIONAL_FS_ERRORS.has(error?.code)) throw error;
    return null;
  } finally {
    if (descriptor !== undefined) {
      try { close(descriptor); } catch {}
    }
  }
}

export function readBoundFile(path, fs = {}) {
  return readBoundFileObservation(path, fs)?.bytes ?? null;
}

export function exactFile(path, bytes, fs = {}) {
  return readBoundFile(path, fs)?.compare(bytes) === 0;
}
