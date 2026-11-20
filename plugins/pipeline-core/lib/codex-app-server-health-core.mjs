// SPDX-License-Identifier: SUL-1.0
// Moved verbatim from scripts/codex-app-server-health.mjs (candidate 33, slice C33-L3PB2); the script re-exports it so that every export name keeps its home.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const CODEX_APP_SERVER_HEALTH_SCHEMA = "pipeline.codex-app-server-health.v1";

export const CODEX_APP_SERVER_DOCTOR_SCHEMA = "pipeline.codex-app-server-doctor.v1";

const VERSION_KEYS = ["status", "backend", "managedCodexPath", "managedCodexVersion", "socketPath", "cliVersion", "appServerVersion"];

const OPERATOR_ACTION = "codex app-server daemon restart && codex doctor";

const MODEL_PROBE = fileURLToPath(new URL("../scripts/codex-app-server-model-probe.mjs", import.meta.url));

function isObject(value) { return value !== null && typeof value === "object" && !Array.isArray(value); }

function isNonEmptyString(value) { return typeof value === "string" && value.length > 0; }

function parseVersionObservation(stdout) {
  if (!isNonEmptyString(stdout)) return null;
  let parsed;
  try { parsed = JSON.parse(stdout); } catch { return null; }
  if (!isObject(parsed) || Object.keys(parsed).length !== VERSION_KEYS.length || !VERSION_KEYS.every((key) => Object.hasOwn(parsed, key))) return null;
  if (parsed.status !== "running" || !isNonEmptyString(parsed.backend) || !isNonEmptyString(parsed.managedCodexPath)
    || !isNonEmptyString(parsed.managedCodexVersion) || !isNonEmptyString(parsed.socketPath)
    || !isNonEmptyString(parsed.cliVersion) || !isNonEmptyString(parsed.appServerVersion)) return null;
  return parsed;
}

export function executionFailure(result) {
  if (result?.error?.code === "ENOENT") return "CAS-CODEX-UNAVAILABLE";
  if (result?.error !== undefined || result?.status === null || result?.status === undefined) return "CAS-EXECUTION-UNAVAILABLE";
  return null;
}

export function invoke(executable, args, spawn = spawnSync) {
  return spawn(executable, args, {
    encoding: "utf8",
    shell: false,
    timeout: 15_000,
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot },
  });
}

function observeModelReadiness(daemon, model, spawn = spawnSync) {
  if (typeof model !== "string" || model.length === 0) return false;
  const result = spawn(process.execPath, [MODEL_PROBE, daemon.managedCodexPath, model], {
    encoding: "utf8",
    shell: false,
    timeout: 65_000,
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot },
  });
  if (result?.status !== 0) return false;
  try {
    const value = JSON.parse(String(result.stdout ?? ""));
    return value?.schema === "pipeline.codex-app-server-model-probe.v1" && value.status === "ready" && value.code === "CAS-MODEL-READY";
  } catch { return false; }
}

export function unavailable(code, phase, detail = null) {
  return {
    schema: CODEX_APP_SERVER_HEALTH_SCHEMA,
    status: "unavailable",
    code,
    phase,
    daemon: null,
    recovery: "not-attempted",
    operatorAction: code === "CAS-CODEX-UNAVAILABLE" || code === "CAS-EXECUTION-UNAVAILABLE" ? "Run Codex Doctor in an attended local Codex session." : OPERATOR_ACTION,
    detail,
  };
}

export function stale(code, phase, detail = null) {
  return {
    schema: CODEX_APP_SERVER_HEALTH_SCHEMA,
    status: "stale",
    code,
    phase,
    daemon: null,
    recovery: "not-attempted",
    operatorAction: OPERATOR_ACTION,
    detail,
  };
}

/** The single read-only daemon version observation. */
export function observeCodexAppServer({ executable = "codex", spawn = spawnSync, requireModelReady = false, criticModel = null } = {}) {
  const result = invoke(executable, ["app-server", "daemon", "version"], spawn);
  const failure = executionFailure(result);
  if (failure !== null) return unavailable(failure, "observe", result?.error?.code ?? null);
  if (result.status !== 0) return stale("CAS-DAEMON-UNREACHABLE", "observe", result.stderr?.trim() || null);
  const daemon = parseVersionObservation(result.stdout);
  if (daemon === null) return stale("CAS-DAEMON-INVALID-OBSERVATION", "observe");
  if (daemon.cliVersion !== daemon.appServerVersion || daemon.managedCodexVersion !== daemon.appServerVersion) {
    return stale("CAS-DAEMON-VERSION-DRIFT", "observe", daemon);
  }
  if (requireModelReady && !observeModelReadiness(daemon, criticModel, spawn)) {
    return stale("CAS-MODEL-UNAVAILABLE", "observe", daemon);
  }
  return {
    schema: CODEX_APP_SERVER_HEALTH_SCHEMA,
    status: "ready",
    code: "CAS-READY",
    phase: "observe",
    daemon,
    recovery: "not-needed",
    operatorAction: null,
    detail: null,
  };
}
