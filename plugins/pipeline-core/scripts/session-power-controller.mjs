#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

/**
 * Linux-only owner of HAW-B's fixed inhibitor child and authenticated endpoint.
 *
 * It receives its complete startup configuration on inherited FD 3.  Nothing
 * mutable is accepted through argv or environment.  The actual transported controller owns
 * the original Power member and every settled record phase until terminal.
 * FD4 requester admission precedes FD3 configuration and all native effects.
 */
import { chmodSync, existsSync, lstatSync } from "node:fs";
import net, { Socket } from "node:net";

import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { authorityRepositoryFromRoot } from "../lib/session-authority-domain-owner.mjs";
import { createSourceOwnedChildRuntimePort, readRequesterTransport, withSourceOwnedAuthorityContext } from "../lib/session-requester-bridge.mjs";
import { runOwnedSessionPowerController } from "../lib/session-power-owned-lifecycle.mjs";
import { ACK_SCHEMA, HEX, fail, isObject, exactKeys, safePid, validateControllerConfig, readFrame } from "../lib/session-power-controller-core.mjs";
export { validateControllerConfig, resolveControllerContext, startupAcknowledgement, writeFrame, readFrame } from "../lib/session-power-controller-core.mjs";

function assertRegular(path, label) {
  const info = lstatSync(path);
  if (!info.isFile() || info.isSymbolicLink()) fail(`${label} is not a regular file`);
}

export function validateStartupAcknowledgement(value, config) {
  const keys = ["schema", "type", "activationNonce", "adapterId", "platform", "hostBootId", "controllerPid", "controllerStart", "controllerExecutableSha256", "childPid", "childStart", "childExecutableSha256", "handleId", "startedAt"];
  if (!exactKeys(value, keys) || value.schema !== ACK_SCHEMA || value.type !== "startup-ack"
    || value.activationNonce !== config.activationNonce || value.adapterId !== "linux-systemd-inhibit-v1" || value.platform !== "linux"
    || value.controllerPid !== config.controller.pid || value.controllerStart !== config.controller.start
    || value.controllerExecutableSha256 !== config.controller.executableSha256
    || !safePid(value.childPid) || typeof value.childStart !== "string" || !HEX.test(value.childExecutableSha256 ?? "")
    || !HEX.test(value.handleId ?? "") || typeof value.hostBootId !== "string" || !/^\d{4}-\d{2}-\d{2}T/u.test(value.startedAt ?? "")) fail("startup acknowledgement is invalid");
  return structuredClone(value);
}

function exactProof(ack) {
  return Object.fromEntries(["activationNonce", "controllerPid", "controllerStart", "controllerExecutableSha256", "childPid", "childStart", "childExecutableSha256", "handleId"].map((key) => [key, ack[key]]));
}
function equalProof(left, right) {
  return isObject(left) && Object.entries(exactProof(right)).every(([key, value]) => left[key] === value);
}

async function listenEndpoint(path, handler) {
  if (existsSync(path)) fail("control endpoint already exists");
  const server = net.createServer((socket) => {
    readFrame(socket, { timeoutMs: 2_000 }).then((request) => handler(request, socket)).catch(() => socket.destroy());
  });
  await new Promise((resolveListen, reject) => { server.once("error", reject); server.listen(path, resolveListen); });
  try { chmodSync(path, 0o600); } catch { await new Promise((resolveClose) => server.close(resolveClose)); fail("control endpoint mode could not be set"); }
  return server;
}

/** The actual child requester scope owns the whole controller lifetime. */
export async function runController(configInput, pipe, deps = {}) {
  if (!isObject(deps) || Object.keys(deps).length !== 0) fail("controller runtime dependency overrides are unavailable");
  return runOwnedSessionPowerController(configInput, pipe);
}

async function direct() {
  const repository = authorityRepositoryFromRoot(process.cwd());
  const runtimePort = createSourceOwnedChildRuntimePort({ repository });
  const requester = readRequesterTransport({ repository, fd: 4 }, runtimePort);
  if (requester.status !== "bound") fail("controller requester transport is unavailable");
  await withSourceOwnedAuthorityContext({ requesterHandle: requester.requesterHandle, runtimePort }, async () => {
    const pipe = new Socket({ fd: 3, readable: true, writable: true, allowHalfOpen: true });
    const config = validateControllerConfig(await readFrame(pipe));
    const controller = await runController(config, pipe);
    await controller.terminal;
  });
}

if (isDirectInvocation(import.meta.url)) {
  direct().catch(() => { process.exitCode = 3; });
}
