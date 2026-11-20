// SPDX-License-Identifier: SUL-1.0
// Moved verbatim from scripts/session-power-controller.mjs (candidate 33, slice C33-L3PB2); the script re-exports it so that every export name keeps its home.
import { createHash, randomBytes } from "node:crypto";
import { isAbsolute, resolve } from "node:path";
import { SESSION_POWER_LEASE_SECONDS, SessionPowerError, readLinuxProcessIdentity, resolveSessionPowerContext } from "./session-power.mjs";

const CONFIG_SCHEMA = "pipeline.session-power-controller-config.v1";

const BOUND_CONFIG_SCHEMA = "pipeline.session-power-controller-config.v2";

export const ACK_SCHEMA = "pipeline.session-power-controller-ack.v1";

export const HEX = /^[a-f0-9]{64}$/u;

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{2,79}$/u;

const MAX_FRAME_BYTES = 16_384;

export function fail(message) { throw new SessionPowerError("SP-CONTROLLER", message); }

export function isObject(value) { return value !== null && typeof value === "object" && !Array.isArray(value); }

export function exactKeys(value, keys) { return isObject(value) && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key)); }

function absolute(path) { return typeof path === "string" && isAbsolute(path) && resolve(path) === path && !path.includes("\0"); }

export function safePid(value) { return Number.isSafeInteger(value) && value >= 1; }

function sha(value) { return createHash("sha256").update(value).digest("hex"); }

export function validateControllerConfig(value) {
  const top = ["schema", "activationNonce", "controller", "context", "nodePath", "helperPath", "controlPath", "leaseSeconds"];
  const bound = value?.schema === BOUND_CONFIG_SCHEMA;
  const contextKeys = ["repoFingerprint", "sessionId", "descriptorSha256", "directory", "recordPath", "lockPath", "controlPath"];
  if (bound) contextKeys.push("repoRoot");
  if (!exactKeys(value, top) || ![CONFIG_SCHEMA, BOUND_CONFIG_SCHEMA].includes(value.schema) || !HEX.test(value.activationNonce ?? "")
    || !exactKeys(value.controller, ["pid", "start", "executableSha256"])
    || !exactKeys(value.context, contextKeys)
    || !safePid(value.controller.pid) || typeof value.controller.start !== "string" || !HEX.test(value.controller.executableSha256 ?? "")
    || !HEX.test(value.context.repoFingerprint ?? "") || !SAFE_ID.test(value.context.sessionId ?? "") || !HEX.test(value.context.descriptorSha256 ?? "")
    || ![value.context.directory, value.context.recordPath, value.context.lockPath, value.context.controlPath, value.nodePath, value.helperPath, value.controlPath].every(absolute)
    || (bound && !absolute(value.context.repoRoot))
    || value.context.controlPath !== value.controlPath || value.leaseSeconds !== SESSION_POWER_LEASE_SECONDS) {
    fail("controller configuration is invalid");
  }
  return structuredClone(value);
}

/** Reconstruct runtime context from the actual descriptor, never a wire repo object. */
export function resolveControllerContext(configInput) {
  const config = validateControllerConfig(configInput);
  if (config.schema !== BOUND_CONFIG_SCHEMA) fail("controller configuration has no descriptor-bound repository root");
  const context = resolveSessionPowerContext(config.context.repoRoot, config.context.sessionId, config.context.descriptorSha256);
  if (context.repo.primaryRoot !== config.context.repoRoot
    || ["repoFingerprint", "sessionId", "descriptorSha256", "directory", "recordPath", "lockPath", "controlPath"].some((key) => context[key] !== config.context[key])) {
    fail("controller descriptor context changed");
  }
  return context;
}

export function startupAcknowledgement(config, child, { identityForPid = readLinuxProcessIdentity, now = new Date() } = {}) {
  const controllerIdentity = identityForPid(config.controller.pid);
  const childIdentity = identityForPid(child.pid);
  if (controllerIdentity.platform !== "linux" || controllerIdentity.start !== config.controller.start
    || controllerIdentity.executableSha256 !== config.controller.executableSha256 || childIdentity.platform !== "linux") {
    fail("controller or child identity changed before acknowledgement");
  }
  const handleId = sha(`${config.activationNonce}:${config.controller.pid}:${config.controller.start}:${child.pid}:${childIdentity.start}:${randomBytes(16).toString("hex")}`);
  return {
    schema: ACK_SCHEMA,
    type: "startup-ack",
    activationNonce: config.activationNonce,
    adapterId: "linux-systemd-inhibit-v1",
    platform: "linux",
    hostBootId: controllerIdentity.hostBootId,
    controllerPid: config.controller.pid,
    controllerStart: controllerIdentity.start,
    controllerExecutableSha256: controllerIdentity.executableSha256,
    childPid: child.pid,
    childStart: childIdentity.start,
    childExecutableSha256: childIdentity.executableSha256,
    handleId,
    startedAt: new Date(now).toISOString(),
  };
}

export function writeFrame(stream, value) {
  const bytes = JSON.stringify(value);
  if (Buffer.byteLength(bytes, "utf8") > MAX_FRAME_BYTES) fail("private frame exceeds bound");
  stream.write(`${bytes}\n`);
}

export function readFrame(stream, { timeoutMs = 5_000 } = {}) {
  return new Promise((resolveFrame, reject) => {
    let bytes = "";
    const timer = setTimeout(() => done(new SessionPowerError("SP-CONTROLLER", "private pipe timed out")), timeoutMs);
    function cleanup() {
      clearTimeout(timer);
      stream.off("data", onData); stream.off("error", onError); stream.off("end", onEnd); stream.off("close", onClose);
    }
    function done(error, value) { cleanup(); if (error) reject(error); else resolveFrame(value); }
    function onData(chunk) {
      bytes += chunk.toString("utf8");
      if (Buffer.byteLength(bytes, "utf8") > MAX_FRAME_BYTES || (bytes.match(/\n/gu) ?? []).length > 1) return done(new SessionPowerError("SP-CONTROLLER", "private frame is malformed"));
      if (!bytes.endsWith("\n")) return;
      try { done(null, JSON.parse(bytes.slice(0, -1))); } catch { done(new SessionPowerError("SP-CONTROLLER", "private frame is not JSON")); }
    }
    function onError() { done(new SessionPowerError("SP-CONTROLLER", "private pipe failed")); }
    function onEnd() { done(new SessionPowerError("SP-CONTROLLER", "private pipe closed before commit")); }
    function onClose() { done(new SessionPowerError("SP-CONTROLLER", "private pipe closed before commit")); }
    stream.on("data", onData); stream.once("error", onError); stream.once("end", onEnd); stream.once("close", onClose);
  });
}
