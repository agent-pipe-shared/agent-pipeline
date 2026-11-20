#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

/**
 * Diagnose the local Codex app-server daemon without treating it as a model,
 * worker, or background-wakeup attestation.  A stale daemon is a known local
 * cause of missing visible subagent activity; this adapter offers one bounded
 * restart and an exact re-observation, never a restart loop.
 */
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { resolveSessionCodexCriticHighRiskRoute } from "./codex-critic-session-route.mjs";
import { observeModelFamilyActivation } from "../lib/model-family-runtime-host.mjs";
import { CODEX_APP_SERVER_DOCTOR_SCHEMA, executionFailure, invoke, unavailable, stale, observeCodexAppServer } from "../lib/codex-app-server-health-core.mjs";
export { CODEX_APP_SERVER_HEALTH_SCHEMA, CODEX_APP_SERVER_DOCTOR_SCHEMA, observeCodexAppServer } from "../lib/codex-app-server-health-core.mjs";

const WSL_OPERATOR_ACTION = "Codex app-server daemon lifecycle is Unix-only; run Codex with this pipeline inside WSL (Windows Subsystem for Linux) instead of on native Windows.";

/**
 * Run at most one fixed daemon restart, then require a fresh healthy version
 * observation. It never invokes a model, starts a pipeline worker, or claims
 * that the current host exposes background wakeups.
 */
export function checkCodexAppServer({ recover = false, executable = "codex", spawn = spawnSync, requireModelReady = false, criticModel = null, platform = process.platform } = {}) {
  const first = observeCodexAppServer({ executable, spawn, requireModelReady, criticModel });
  if (first.status === "ready" || recover !== true || first.code === "CAS-CODEX-UNAVAILABLE" || first.code === "CAS-EXECUTION-UNAVAILABLE") return first;
  if (platform === "win32") {
    return {
      ...first,
      status: "unsupported",
      code: "CAS-PLATFORM-UNSUPPORTED",
      phase: "recover",
      recovery: "not-applicable",
      operatorAction: WSL_OPERATOR_ACTION,
      detail: "codex app-server daemon restart is Unix-only and cannot run on native Windows (win32); use WSL to run Codex with this pipeline.",
    };
  }
  const restart = invoke(executable, ["app-server", "daemon", "restart"], spawn);
  const failure = executionFailure(restart);
  if (failure !== null || restart.status !== 0) {
    return {
      ...first,
      status: "unavailable",
      code: "CAS-DAEMON-RECOVERY-FAILED",
      phase: "recover",
      recovery: "failed",
      detail: failure ?? (restart.stderr?.trim() || null),
    };
  }
  const after = observeCodexAppServer({ executable, spawn, requireModelReady, criticModel });
  if (after.status !== "ready") {
    return { ...after, code: "CAS-DAEMON-RECOVERY-FAILED", phase: "recover", recovery: "failed" };
  }
  return { ...after, phase: "recover", recovery: "restarted" };
}

/**
 * Run the fixed attended diagnostic once. Completion means only that `codex
 * doctor` exited successfully; it never means that App Server is ready.
 */
export function doctorCodexAppServer({ executable = "codex", spawn = spawnSync } = {}) {
  const result = invoke(executable, ["doctor"], spawn);
  const failure = executionFailure(result);
  if (failure !== null || result.status !== 0) {
    return {
      schema: CODEX_APP_SERVER_DOCTOR_SCHEMA,
      status: "failed",
      code: "CAS-DOCTOR-FAILED",
      detail: failure ?? `exit-${result.status}`,
    };
  }
  return {
    schema: CODEX_APP_SERVER_DOCTOR_SCHEMA,
    status: "completed",
    code: "CAS-DOCTOR-COMPLETED",
    detail: null,
  };
}

function parseArgs(argv) {
  if (argv.length === 0) return { mode: "health", recover: false, requireModelReady: false };
  if (argv.length === 1 && argv[0] === "--recover") return { mode: "health", recover: true, requireModelReady: false };
  if (argv[0] === "--critic-ready") {
    const options = { mode: "health", recover: false, requireModelReady: true, rootDir: resolve(process.cwd()), candidateCommit: null };
    for (let index = 1; index < argv.length; index += 2) {
      const flag = argv[index]; const value = argv[index + 1];
      if (flag === "--root" && typeof value === "string") options.rootDir = resolve(value);
      else if (flag === "--candidate-commit" && /^[a-f0-9]{40}$/u.test(value ?? "")) options.candidateCommit = value;
      else throw new Error("Usage: codex-app-server-health.mjs --critic-ready [--root <project-root>] [--candidate-commit <40-hex>]");
    }
    return options;
  }
  if (argv.length === 1 && argv[0] === "--doctor") return { mode: "doctor", recover: false };
  throw new Error("Usage: codex-app-server-health.mjs [--recover|--critic-ready [--root <project-root>] [--candidate-commit <40-hex>]|--doctor]");
}

export function run(argv = process.argv.slice(2), deps = {}) {
  const write = deps.write ?? process.stdout.write.bind(process.stdout);
  const writeError = deps.writeError ?? process.stderr.write.bind(process.stderr);
  const { write: _write, writeError: _writeError, ...operationDeps } = deps;
  try {
    const parsed = parseArgs(argv);
    const finish = () => {
      const result = parsed.mode === "doctor" ? doctorCodexAppServer(operationDeps)
        : checkCodexAppServer({ ...operationDeps, recover: parsed.recover, requireModelReady: parsed.requireModelReady, criticModel: parsed.criticModel ?? null });
      write(`${JSON.stringify(result)}\n`);
      return result.status === "ready" || result.status === "completed" ? 0 : 2;
    };
    if (parsed.requireModelReady) {
      try {
        const activation = observeModelFamilyActivation({ cwd: parsed.rootDir });
        if (!activation.ok) throw new Error(activation.code);
        const route = (activation.status === "inactive" && operationDeps.resolveCriticRoute ? operationDeps.resolveCriticRoute : resolveSessionCodexCriticHighRiskRoute)({
          ...(operationDeps.authorityDependencies ?? {}),
          rootDir: parsed.rootDir,
          candidateCommit: parsed.candidateCommit,
        });
        if (route && typeof route.then === "function") return route.then(resolved => { parsed.criticModel = resolved.model; return finish(); }).catch(() => {
          write(`${JSON.stringify(stale("CAS-MODEL-ROUTE-UNAVAILABLE", "observe"))}\n`); return 2;
        });
        parsed.criticModel = route.model;
      } catch {
        const unavailableRoute = stale("CAS-MODEL-ROUTE-UNAVAILABLE", "observe");
        write(`${JSON.stringify(unavailableRoute)}\n`);
        return 2;
      }
    }
    return finish();
  } catch (error) {
    writeError(`${error.message}\n`);
    return 64;
  }
}

if (isDirectInvocation(import.meta.url)) process.exitCode = await run();
