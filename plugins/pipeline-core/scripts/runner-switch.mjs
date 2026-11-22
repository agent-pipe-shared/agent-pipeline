#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * CLI for sanctioned mid-flight runner handover (`C34-RSW`, ADR-0115).
 *
 * Usage:
 *   node runner-switch.mjs inspect --root <repo> --to <claude|codex|antigravity>
 *   node runner-switch.mjs prepare-rebind --root <repo> --packet <packetId> --to <claude|codex|antigravity> --session-id <id> --reason <text> [--route-json <file>] [--expires-at <ISO>]
 *   node runner-switch.mjs apply-rebind --root <repo> --request <scratch/runner-switch-rebind-request-*.json> [--proof <path>] [--by <name>]
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import {
  RunnerSwitchError,
  applyRunnerSwitchPacketRebind,
  inspectRunnerSwitch,
  prepareRunnerSwitchPacketRebind,
} from "../lib/runner-switch.mjs";

const USAGE = [
  "Usage: runner-switch.mjs inspect --root <repo> --to <claude|codex|antigravity>",
  "       runner-switch.mjs prepare-rebind --root <repo> --packet <32-hex> --to <claude|codex|antigravity> --session-id <id> --reason <text> [--route-json <file>] [--expires-at <ISO-8601>]",
  "       runner-switch.mjs apply-rebind --root <repo> --request <scratch/runner-switch-rebind-request-*.json> [--proof <path>] [--by <name>]",
].join("\n");

export function runRunnerSwitchCli(argv, deps = {}) {
  if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) {
    return { exitCode: 0, stdout: `${USAGE}\n`, stderr: "" };
  }
  const [verb, ...rest] = argv;
  if (!["inspect", "prepare-rebind", "apply-rebind"].includes(verb)) {
    return { exitCode: 2, stdout: "", stderr: `${JSON.stringify({ status: "rejected", code: "RSW-USAGE", message: USAGE })}\n` };
  }
  const flags = {};
  for (let i = 0; i < rest.length; i += 2) {
    const flag = rest[i], value = rest[i + 1];
    if (!flag?.startsWith("--") || value === undefined) {
      return { exitCode: 2, stdout: "", stderr: `${JSON.stringify({ status: "rejected", code: "RSW-USAGE", message: `invalid flag ${JSON.stringify(flag)}; ${USAGE}` })}\n` };
    }
    flags[flag.slice(2)] = value;
  }
  if (!flags.root) {
    return { exitCode: 2, stdout: "", stderr: `${JSON.stringify({ status: "rejected", code: "RSW-USAGE", message: "--root is required" })}\n` };
  }
  try {
    let out;
    if (verb === "inspect") {
      out = inspectRunnerSwitch({ rootDir: flags.root, toRunner: flags.to });
    } else if (verb === "prepare-rebind") {
      const explicitRoute = flags["route-json"] ? JSON.parse(readFileSync(resolve(flags.root, flags["route-json"]), "utf8")) : null;
      out = prepareRunnerSwitchPacketRebind({
        rootDir: flags.root,
        packetId: flags.packet,
        toRunner: flags.to,
        targetSessionId: flags["session-id"],
        reason: flags.reason,
        expiresAt: flags["expires-at"] ?? null,
        explicitRoute,
        ...(deps.now ? { now: deps.now } : {}),
      });
    } else {
      out = applyRunnerSwitchPacketRebind({
        rootDir: flags.root,
        requestPath: flags.request,
        proofPath: flags.proof ?? null,
        by: flags.by ?? null,
        ...(deps.now ? { now: deps.now } : {}),
        ...(deps.readApprovalModeFn ? { readApprovalModeFn: deps.readApprovalModeFn } : {}),
      });
    }
    return { exitCode: 0, stdout: `${JSON.stringify(out, null, 2)}\n`, stderr: "" };
  } catch (error) {
    const code = error instanceof RunnerSwitchError ? error.code : "RSW-INTERNAL";
    return { exitCode: 2, stdout: "", stderr: `${JSON.stringify({ status: "rejected", code, message: String(error?.message ?? error) })}\n` };
  }
}

if (isDirectInvocation(import.meta.url)) {
  const res = runRunnerSwitchCli(process.argv.slice(2));
  process.stdout.write(res.stdout);
  process.stderr.write(res.stderr);
  process.exitCode = res.exitCode;
}
