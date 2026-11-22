// SPDX-License-Identifier: SUL-1.0
// Guard module "wsl-ipc-compatibility-support" (layer 0), split out of wsl-ipc-compatibility.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { createHash, randomBytes } from "node:crypto";
import { chmodSync, closeSync, constants, existsSync, fsyncSync, lstatSync, mkdtempSync, openSync, readFileSync, realpathSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { tmpdir } from "node:os";
import net from "node:net";
import { spawnSync } from "node:child_process";
import { performance } from "node:perf_hooks";
import { assertPrivateRegularFile } from "./private-boundary.mjs";

export const WSL_IPC_SCHEMA = "pipeline.codex-wsl-ipc-compatibility.v1";

export const PROFILE_NAME = "pipeline-wsl-ipc-compat";

export const STATES = Object.freeze(["standard", "suspected", "probe-required", "confirmed", "remediation-available", "approval-required", "installed", "validation-required", "session-fallback-active", "not-required", "unavailable"]);

export const ELIGIBLE_CLASSES = Object.freeze(["coordinator-workspace", "implement", "mechanic", "deep", "test_author"]);

export const INELIGIBLE_CLASSES = Object.freeze(["advisory", "readiness", "critic_normal", "critic_high_risk", "review", "validation", "security", "release"]);

export const sha256 = value => createHash("sha256").update(value).digest("hex");

export const canonical = value => `${JSON.stringify(value, (key, entry) => entry && typeof entry === "object" && !Array.isArray(entry) ? Object.fromEntries(Object.keys(entry).sort().map(k => [k, entry[k]])) : entry, 2)}\n`;

export const SHA256 = /^[0-9a-f]{64}$/u;

const VALIDATOR_MAX_BYTES = 64 * 1024;

export const DEFAULT_PERMISSIONS_RE = /(?:^|\n)\s*default_permissions\s*=\s*"([^"]+)"\s*(?:\n|$)/u;

export const EXPLICIT_WORKSPACE_DEFAULT = 'default_permissions = ":workspace"\n';

export function syncFile(path) {
  const descriptor = openSync(path, "r+");
  try { fsyncSync(descriptor); } finally { closeSync(descriptor); }
}

export function syncDirectory(path) {
  let descriptor;
  try {
    descriptor = openSync(path, constants.O_RDONLY);
    fsyncSync(descriptor);
  } catch (error) {
    if (!(process.platform === "win32"
      && ["EPERM", "EINVAL", "EISDIR", "EACCES", "ENOTSUP"].includes(error?.code))) throw error;
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
}

export function physicalDirectory(path, label) {
  const absolute = resolve(path);
  const info = lstatSync(absolute);
  if (!info.isDirectory() || info.isSymbolicLink() || realpathSync(absolute) !== absolute) throw new Error(`${label} is not a physical directory`);
  return absolute;
}

export function physicalRegularFile(path, label) {
  const absolute = resolve(path);
  const info = lstatSync(absolute);
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || realpathSync(absolute) !== absolute) throw new Error(`${label} is not a physical single-link file`);
  return { path: absolute, identity: { dev: String(info.dev), ino: String(info.ino) } };
}

export function sameFileIdentity(path, expected) {
  try {
    const info = lstatSync(path);
    return info.isFile() && !info.isSymbolicLink() && info.nlink === 1
      && String(info.dev) === expected.dev && String(info.ino) === expected.ino;
  } catch { return false; }
}

export function contained(root, candidate) {
  const rel = relative(root, candidate);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

export function strictValidateCodexConfig({ codexPath, codexDigest = null, configBytes, tempHome, spawn = spawnSync, timeoutMs = 5000 }) {
  if (!codexPath || !tempHome || typeof configBytes !== "string") return { ok: false, status: "validation-required", code: "validator-input-invalid" };
  try {
    const executable = physicalRegularFile(codexPath, "Codex executable");
    const actual = sha256(readFileSync(executable.path));
    if (codexDigest && codexDigest !== actual) return { ok: false, status: "digest-drift", code: "validator-executable-drift" };
    const home = physicalDirectory(tempHome, "validator CODEX_HOME");
    const config = join(home, "config.toml");
    writeFileSync(config, configBytes, { mode: 0o600, flag: "wx" });
    const child = spawn(executable.path, ["--strict-config", "doctor", "--json"], {
      env: { PATH: process.env.PATH ?? "", CODEX_HOME: home },
      timeout: timeoutMs,
      encoding: "utf8",
      maxBuffer: VALIDATOR_MAX_BYTES,
      shell: false,
      windowsHide: true,
    });
    if (child.error?.code === "ETIMEDOUT" || child.signal) return { ok: false, status: "validation-required", code: "validator-timeout" };
    if (child.error?.code === "ENOBUFS"
      || Buffer.byteLength(child.stdout ?? "", "utf8") >= VALIDATOR_MAX_BYTES
      || Buffer.byteLength(child.stderr ?? "", "utf8") >= VALIDATOR_MAX_BYTES) {
      return { ok: false, status: "validation-required", code: "validator-output-truncated" };
    }
    if (child.error) return { ok: false, status: "validation-required", code: "validator-spawn-failed" };
    let parsed;
    try { parsed = JSON.parse(child.stdout || ""); }
    catch { return { ok: false, status: "validation-required", code: "validator-output-malformed" }; }
    const load = parsed?.checks?.["config.load"]?.status;
    return {
      ok: load === "ok",
      status: load === "ok" ? "validated" : "validation-required",
      code: load === "ok" ? "validator-config-load-ok" : "validator-config-load-failed",
      exitCode: child.status,
      configLoad: load,
    };
  } catch {
    return { ok: false, status: "validation-required", code: "validator-boundary-invalid" };
  }
}

function parseDoctorConfigLoad(child) {
  if (child?.error?.code === "ETIMEDOUT" || child?.signal) return { ok: false, status: "validation-required", code: "validator-timeout" };
  if (child?.error?.code === "ENOBUFS"
    || Buffer.byteLength(child?.stdout ?? "", "utf8") >= VALIDATOR_MAX_BYTES
    || Buffer.byteLength(child?.stderr ?? "", "utf8") >= VALIDATOR_MAX_BYTES) {
    return { ok: false, status: "validation-required", code: "validator-output-truncated" };
  }
  if (child?.error) return { ok: false, status: "validation-required", code: "validator-spawn-failed" };
  let parsed;
  try { parsed = JSON.parse(child?.stdout || ""); }
  catch { return { ok: false, status: "validation-required", code: "validator-output-malformed" }; }
  const load = parsed?.checks?.["config.load"]?.status;
  return {
    ok: load === "ok",
    status: load === "ok" ? "validated" : "validation-required",
    code: load === "ok" ? "validator-config-load-ok" : "validator-config-load-failed",
    exitCode: child.status,
    configLoad: load,
  };
}

/** Validate the exact fixed profile delta against the active config stack without writing it. */
export function strictValidateProfileOverlay({
  codexPath,
  codexDigest,
  codexHome,
  spawn = spawnSync,
  timeoutMs = 5000,
} = {}) {
  try {
    const executable = physicalRegularFile(codexPath, "Codex executable");
    const home = physicalDirectory(codexHome, "CODEX_HOME");
    if (sha256(readFileSync(executable.path)) !== codexDigest) return { ok: false, status: "digest-drift", code: "validator-executable-drift" };
    const child = spawn(executable.path, [
      "-c", `permissions.${PROFILE_NAME}.extends=":workspace"`,
      "-c", `permissions.${PROFILE_NAME}.network.enabled=true`,
      "-c", `permissions.${PROFILE_NAME}.network.dangerously_allow_all_unix_sockets=true`,
      "sandbox",
      "--permission-profile", PROFILE_NAME,
      "--cd", home,
      "--",
      process.execPath,
      "-e",
      "process.exit(0)",
    ], {
      env: { PATH: process.env.PATH ?? "", CODEX_HOME: home },
      timeout: timeoutMs,
      encoding: "utf8",
      maxBuffer: VALIDATOR_MAX_BYTES,
      shell: false,
      windowsHide: true,
    });
    if (child?.error?.code === "ETIMEDOUT" || child?.signal) return { ok: false, status: "validation-required", code: "validator-timeout" };
    if (child?.error) return { ok: false, status: "validation-required", code: "validator-spawn-failed" };
    return child.status === 0
      ? { ok: true, status: "validated", code: "validator-profile-overlay-ok" }
      : { ok: false, status: "validation-required", code: "validator-profile-overlay-failed" };
  } catch {
    return { ok: false, status: "validation-required", code: "validator-boundary-invalid" };
  }
}

/** Validate the actually published active config through Codex's strict loader. */
export function strictValidateActiveCodexConfig({
  codexPath,
  codexDigest,
  codexHome,
  expectedConfigSha256 = null,
  spawn = spawnSync,
  timeoutMs = 15_000,
} = {}) {
  let validationHome = null;
  try {
    const executable = physicalRegularFile(codexPath, "Codex executable");
    const home = physicalDirectory(codexHome, "CODEX_HOME");
    const config = physicalRegularFile(join(home, "config.toml"), "active Codex config");
    assertPrivateRegularFile(config.path, "active Codex config");
    if (sha256(readFileSync(executable.path)) !== codexDigest) return { ok: false, status: "digest-drift", code: "validator-executable-drift" };
    const configBytes = readFileSync(config.path, "utf8");
    if (expectedConfigSha256 && sha256(configBytes) !== expectedConfigSha256) {
      return { ok: false, status: "digest-drift", code: "validator-config-drift" };
    }
    validationHome = mkdtempSync(join(tmpdir(), "pipeline-wsl-ipc-validator-"));
    chmodSync(validationHome, 0o700);
    const strict = strictValidateCodexConfig({
      codexPath: executable.path,
      codexDigest,
      configBytes,
      tempHome: validationHome,
      spawn,
      timeoutMs,
    });
    if (!strict.ok) return strict;

    const child = spawn(executable.path, [
      "sandbox",
      "--permission-profile", PROFILE_NAME,
      "--cd", home,
      "--",
      process.execPath,
      "-e",
      "process.exit(0)",
    ], {
      env: { PATH: process.env.PATH ?? "", CODEX_HOME: home },
      timeout: timeoutMs,
      encoding: "utf8",
      maxBuffer: VALIDATOR_MAX_BYTES,
      shell: false,
      windowsHide: true,
      cwd: home,
    });
    if (child?.error?.code === "ETIMEDOUT" || child?.signal) return { ok: false, status: "validation-required", code: "validator-timeout" };
    if (child?.error?.code === "ENOBUFS"
      || Buffer.byteLength(child?.stdout ?? "", "utf8") >= VALIDATOR_MAX_BYTES
      || Buffer.byteLength(child?.stderr ?? "", "utf8") >= VALIDATOR_MAX_BYTES) {
      return { ok: false, status: "validation-required", code: "validator-output-truncated" };
    }
    if (child?.error) return { ok: false, status: "validation-required", code: "validator-spawn-failed" };
    return child.status === 0
      ? { ok: true, status: "validated", code: "validator-active-profile-ok", exitCode: 0 }
      : { ok: false, status: "validation-required", code: "validator-active-profile-failed", exitCode: child.status };
  } catch {
    return { ok: false, status: "validation-required", code: "validator-boundary-invalid" };
  } finally {
    try { if (validationHome) rmSync(validationHome, { recursive: true, force: true }); } catch {}
  }
}

/** Validate exact planned config bytes with Codex's strict loader in a private empty home. */
export function strictValidateProfilePostimage({
  codexPath,
  codexDigest,
  configBytes,
  spawn = spawnSync,
  timeoutMs = 15_000,
} = {}) {
  let validationHome = null;
  try {
    validationHome = mkdtempSync(join(tmpdir(), "pipeline-wsl-ipc-plan-validator-"));
    chmodSync(validationHome, 0o700);
    return strictValidateCodexConfig({
      codexPath,
      codexDigest,
      configBytes,
      tempHome: validationHome,
      spawn,
      timeoutMs,
    });
  } catch {
    return { ok: false, status: "validation-required", code: "validator-boundary-invalid" };
  } finally {
    try { if (validationHome) rmSync(validationHome, { recursive: true, force: true }); } catch {}
  }
}

export async function runFixedIpcProbe({
  scratchRoot = null,
  deadlineMs = 1000,
  canaryPath = null,
  identity = null,
} = {}) {
  const identityKeys = [
    "codexSha256", "configSha256", "filesystemClass", "platform",
    "selectedProfile", "selectedProfileSha256", "sessionSha256",
    "standardProfileSha256", "workspaceClass",
  ];
  const identityValid = identity && typeof identity === "object" && !Array.isArray(identity)
    && Object.keys(identity).sort().join("\0") === identityKeys.sort().join("\0")
    && ["sessionSha256", "codexSha256", "configSha256", "selectedProfileSha256", "standardProfileSha256"].every((key) => SHA256.test(identity[key] ?? ""))
    && [":workspace", PROFILE_NAME].includes(identity.selectedProfile)
    && [identity.workspaceClass, identity.filesystemClass, identity.platform].every((value) => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u.test(value));
  if (!scratchRoot || !canaryPath || !identityValid) return { schema: "pipeline.codex-wsl-ipc-probe.v1", status: "unavailable", reason: "approved-probe-input-required" };
  let dir; let canary;
  try {
    dir = physicalDirectory(scratchRoot, "approved probe scratch");
    const canaryFile = physicalRegularFile(canaryPath, "probe canary");
    if (contained(dir, canaryFile.path)) throw new Error("canary must be outside probe scratch");
    canary = sha256(readFileSync(canaryFile.path));
  } catch {
    return { schema: "pipeline.codex-wsl-ipc-probe.v1", status: "unavailable", reason: "probe-boundary-invalid" };
  }
  const started = performance.now(); const nonce = randomBytes(8).toString("hex");
  const temp = join(dir, `.pipeline-ipc-probe-${nonce}.tmp`); const socket = join(dir, `.pipeline-ipc-probe-${nonce}.sock`);
  if (Buffer.byteLength(socket, "utf8") > 96) return { schema: "pipeline.codex-wsl-ipc-probe.v1", status: "unavailable", reason: "probe-socket-path-too-long" };
  const probeInputSha256 = sha256(canonical({ probeVersion: "1", identity, scratchClass: "approved-workspace-scratch", canary }));
  const result = {
    schema: "pipeline.codex-wsl-ipc-probe.v1",
    probeVersion: "1",
    probeInputSha256,
    identity: structuredClone(identity),
    tempFile: "unavailable",
    afUnix: "unavailable",
    canaryPreSha256: canary,
    canaryPostSha256: null,
    canarySha256: canary,
    cleanup: "passed",
    receipt: null,
  };
  try { writeFileSync(temp, nonce, { flag: "wx", mode: 0o600 }); result.tempFile = "success"; }
  catch { result.tempFile = "failure"; }
  try {
    await new Promise((resolvePromise) => {
      const server = net.createServer(); let settled = false; let timer;
      const done = (status, error) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        result.afUnix = status;
        if (error) result.error = { capability: "local-ipc", operation: "listen", syscall: error.syscall || "listen", resourceClass: "af-unix-socket", osCode: error.code || "unknown" };
        try { server.close(); } catch {}
        resolvePromise();
      };
      server.once("error", error => done("denied", error));
      server.listen(socket, () => done("success"));
      timer = setTimeout(() => done("timeout"), Math.max(1, deadlineMs - (performance.now() - started)));
    });
  } catch { result.afUnix = "unavailable"; }
  for (const path of [temp, socket]) { try { if (existsSync(path)) unlinkSync(path); } catch { result.cleanup = "failure"; } }
  try { result.canaryPostSha256 = sha256(readFileSync(physicalRegularFile(canaryPath, "probe canary").path)); }
  catch { result.canaryPostSha256 = null; }
  const withinDeadline = performance.now() - started <= deadlineMs;
  const integrityPassed = result.tempFile === "success" && result.cleanup === "passed"
    && result.canaryPreSha256 === result.canaryPostSha256 && withinDeadline;
  result.status = integrityPassed && result.afUnix === "denied" && result.error?.osCode === "EPERM"
    && ["listen", "bind"].includes(result.error?.syscall)
    ? "confirmed"
    : integrityPassed && result.afUnix === "success"
      ? "compatible"
      : "unavailable";
  result.receipt = {
    schema: "pipeline.codex-wsl-ipc-probe-receipt.v1",
    status: result.status,
    probeVersion: result.probeVersion,
    probeInputSha256,
    identity: structuredClone(identity),
    tempFile: result.tempFile,
    afUnix: result.afUnix,
    error: result.error ?? null,
    canaryPreSha256: result.canaryPreSha256,
    canaryPostSha256: result.canaryPostSha256,
    cleanup: result.cleanup,
    withinDeadline,
  };
  result.receiptSha256 = sha256(canonical(result.receipt));
  return result;
}
