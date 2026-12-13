// SPDX-License-Identifier: SUL-1.0

import { spawnSyncClosed as spawnSync } from "./sync-process.mjs";
import { accessSync, constants, existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

export const NODE_SANDBOX_PROBE_SCHEMA = "pipeline.node-sandbox-probe.v1";
export const SANDBOX_EXEC_RESTRICTION_DIAGNOSTIC =
  "sandbox/host blocked subprocess or read-only .git mount (EPERM/EROFS) — NOT a project defect; rerun this exact command with host/unsandboxed permissions";
const SANDBOX_ERRNO_CODES = new Set(["EPERM", "EACCES", "EROFS"]);
const SANDBOX_STDERR_PATTERN = /read-only file system|operation not permitted/iu;

export function isSandboxExecRestriction(spawnResult) {
  if (!spawnResult || typeof spawnResult !== "object") return false;
  const errCode = spawnResult.error?.code;
  if (typeof errCode === "string" && SANDBOX_ERRNO_CODES.has(errCode)) return true;
  const stderrText = Buffer.isBuffer(spawnResult.stderr)
    ? spawnResult.stderr.toString("utf8")
    : typeof spawnResult.stderr === "string"
      ? spawnResult.stderr
      : "";
  return SANDBOX_STDERR_PATTERN.test(stderrText);
}

const NODE_SANDBOX_REMEDY =
  "One-time remedy: the resolved node lives under a version-manager path (fnm, nvm, volta, asdf, mise) that a runner's " +
  "default sandbox or background daemon often cannot reach, so hooks never start (exit 127). Install or link node at a " +
  "stable system path (for example /usr/local/bin/node, or Program Files on Windows) that is on the daemon's PATH, or allow " +
  "the version-manager directory in the runner's sandbox configuration, then restart the runner.";
const NODE_NO_STABLE_REMEDY =
  "One-time remedy: the resolved node lives under a version-manager path that a runner's default sandbox or background " +
  "daemon often cannot reach, and no stable system node was found beside it. Detect which package manager this machine uses, " +
  "propose the official install source for node, let the user run it themselves, then re-run this preflight. " +
  "Alternatively allow the version-manager directory in the runner's sandbox configuration and restart the runner.";
const POSIX_STABLE_CANDIDATES = ["/usr/bin/node", "/usr/local/bin/node", "/opt/homebrew/bin/node"];
const NODE_VERSION_MANAGER_PATTERN =
  /(?:^|\/)(?:\.?fnm(?:_multishells)?|\.nvm|nvm|\.volta|\.asdf|\.?mise|\.nodenv|\.n)(?:\/|$)/u;

/**
 * AC-108 (1): reports whether the resolved `node` sits at a path the runner's default sandbox is
 * known not to reach (a version-manager install), and names the one-time remedy. Read-only
 * (one bounded `node --version` child, no shell, no writes), runner- and platform-neutral
 * (path separators and case are normalized; no runner or OS branch). `unknown` -- an empty path
 * or a probe that failed or timed out -- is reported as unknown and is never `ready`. Never throws.
 */
export function observeNodeSandboxProbe({
  execPath = process.execPath, spawn = spawnSync, platform = process.platform, env = process.env,
  exists = existsSync, stableCandidates, rootDir, access = accessSync, stat = statSync,
} = {}) {
  const base = { schema: NODE_SANDBOX_PROBE_SCHEMA };
  const gitFields = typeof rootDir === "string" && rootDir.trim() !== ""
    ? probeGitSandbox({ rootDir, spawn, exists, access, stat })
    : {};
  const finish = (payload) => ({ ...payload, ...gitFields });
  try {
    if (typeof execPath !== "string" || execPath.trim() === "") return finish({ ...base, status: "unknown", ready: false });
    const probe = spawn(execPath, ["--version"], { encoding: "utf8", shell: false, timeout: 3_000, windowsHide: true });
    if (probe?.error || probe?.status !== 0) return finish({ ...base, status: "unknown", ready: false });
    const normalized = execPath.replaceAll("\\", "/").toLowerCase();
    if (NODE_VERSION_MANAGER_PATTERN.test(normalized)) {
      const stableNode = findStableNode({ platform, env, exists, spawn, stableCandidates });
      const resolvedVersion = versionOf(probe);
      const resolvedMajor = majorOf(resolvedVersion);
      const stableMajor = stableNode.found ? majorOf(stableNode.version) : null;
      if (resolvedMajor !== null && stableMajor !== null) {
        // A stable node of the same major is what a daemon falls back to, so a version-manager path alone is no warning.
        if (resolvedMajor === stableMajor) return finish({ ...base, status: "version-manager-path", ready: true, stableNode });
        return finish({
          ...base, status: "version-manager-path", ready: false, code: "NODE-SANDBOX-STABLE-VERSION-DIFFERS", stableNode,
          versions: { resolved: resolvedVersion, stable: stableNode.version },
          remedy: `The resolved node (${resolvedVersion}) lives under a version-manager path and the stable node at ${stableNode.path} has another major version (${stableNode.version}). A hook started by a background daemon may run the stable one. Align the two versions, then restart the runner.`,
        });
      }
      return finish({
        ...base, status: "version-manager-path", ready: false, code: "NODE-SANDBOX-UNREACHABLE", stableNode,
        remedy: stableNode.found ? NODE_SANDBOX_REMEDY : NODE_NO_STABLE_REMEDY,
      });
    }
    return finish({ ...base, status: "stable-path", ready: true });
  } catch {
    return finish({ ...base, status: "unknown", ready: false });
  }
}

function probeGitSandbox({ rootDir, spawn, exists, access, stat }) {
  let gitSpawnable = false;
  let gitDir = null;
  try {
    const versionRun = spawn("git", ["--version"], { encoding: "utf8", shell: false, timeout: 3_000, windowsHide: true });
    gitSpawnable = !versionRun?.error && versionRun?.status === 0;
  } catch { gitSpawnable = false; }
  if (gitSpawnable) {
    try {
      const dirRun = spawn("git", ["-C", rootDir, "rev-parse", "--git-dir"], { encoding: "utf8", shell: false, timeout: 3_000, windowsHide: true });
      if (!dirRun?.error && dirRun?.status === 0 && typeof dirRun.stdout === "string" && dirRun.stdout.trim() !== "") {
        gitDir = resolve(rootDir, dirRun.stdout.trim());
      }
    } catch { gitDir = null; }
  }
  if (gitDir === null) {
    try {
      const dotGit = join(rootDir, ".git");
      if (exists(dotGit) && stat(dotGit).isDirectory()) gitDir = dotGit;
    } catch { gitDir = null; }
  }
  let gitControlWritable = "not-applicable";
  if (gitDir !== null) {
    try {
      access(gitDir, constants.W_OK);
      gitControlWritable = true;
    } catch {
      gitControlWritable = false;
    }
  }
  return { gitSpawnable, gitControlWritable };
}

const versionOf = (run) => (typeof run?.stdout === "string" ? run.stdout.trim() : "");
const majorOf = (version) => /^v?(\d+)\./u.exec(version ?? "")?.[1] ?? null;

/** Wanted 3: first existing stable-path node that answers a bounded `--version`, with that version; never throws. */
function findStableNode({ platform, env, exists, spawn, stableCandidates }) {
  try {
    const candidates = Array.isArray(stableCandidates) ? stableCandidates
      : platform === "win32" ? (env?.ProgramFiles ? [`${env.ProgramFiles}\\nodejs\\node.exe`] : [])
        : POSIX_STABLE_CANDIDATES;
    for (const path of candidates) {
      try {
        if (!exists(path)) continue;
        const run = spawn(path, ["--version"], { encoding: "utf8", shell: false, timeout: 3_000, windowsHide: true });
        if (!run?.error && run?.status === 0) return { found: true, path, version: versionOf(run) };
      } catch { /* an unreadable candidate is simply not found */ }
    }
  } catch { /* fall through */ }
  return { found: false };
}
