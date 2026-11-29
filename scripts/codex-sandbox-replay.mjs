#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
// Purpose: replay one node command inside the Codex sandbox and compare it with the same command in a network-on profile.
//          Under the default profile `:workspace` (network off) a synchronous spawn with a stdin pipe misbehaves (EPERM, or a
//          stdin that never closes), so the bootstrap preflight misreports fields. The two profiles run the same tree; every JSON
//          field of the command's output that differs between them is a place where the sandbox changes the answer. No model, no
//          tokens, no network, a run time of seconds. Measurement: specs/sprint-alfred-epic/plans/c70/codex-sandbox-measurement-2026-11-28.md
// Usage:   node scripts/codex-sandbox-replay.mjs [--root <dir>] [--ignore <field prefix>]... -- <node arguments>
//          e.g. node scripts/codex-sandbox-replay.mjs --ignore git. -- plugins/pipeline-core/scripts/pipeline-start-preflight.mjs
//          --root <dir>      working directory of both runs (`codex sandbox -C`), default the current directory
//          --ignore <prefix> a dotted field path (prefix match) that legitimately differs by sandbox and is left out; repeatable.
//                            Known legitimate differences: `.git` writes are EROFS inside the sandbox by design, and the system
//                            temporary area may differ.
//          The command is `node <node arguments>`; its stdout must be one JSON document.
// Output:  one line per differing field `<path>: workspace=<json> | network-on=<json>`, then a summary line.
// Exit:    0 no differing field, 1 at least one differing field, 2 `codex` is not on the PATH, 3 usage error or an output that is not JSON.
// Writes:  per run one private temporary directory under the OS temporary area (stdout and stderr files, mode 0600), removed
//          afterwards; the child runs write what the command itself writes. Nothing is written to the repository by this script.
import { spawnSync } from "node:child_process";
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const NETWORK_PROFILE = "pipeline-replay-network-on";
const RUN_TIMEOUT_MS = 300_000;

/** Flatten a JSON value to `{ "a.b.0": leaf }`; empty containers are leaves. */
export function flatten(value, prefix = "", out = {}) {
  if (value !== null && typeof value === "object" && Object.keys(value).length > 0) {
    for (const [key, child] of Object.entries(value)) flatten(child, prefix === "" ? key : `${prefix}.${key}`, out);
  } else {
    out[prefix] = value;
  }
  return out;
}

/** The fields whose value differs between two flattened documents (a missing field differs from a present one). */
export function differingFields(left, right, ignore = []) {
  const keys = [...new Set([...Object.keys(left), ...Object.keys(right)])].sort();
  return keys
    .filter((key) => !ignore.some((prefix) => key === prefix || key.startsWith(prefix)))
    .filter((key) => JSON.stringify(left[key]) !== JSON.stringify(right[key]))
    .map((key) => ({ path: key, workspace: left[key], networkOn: right[key] }));
}

export function parseArgs(argv) {
  const out = { root: process.cwd(), ignore: [], command: [] };
  let i = 0;
  for (; i < argv.length && argv[i] !== "--"; i += 1) {
    const value = () => { const v = argv[i + 1]; if (v === undefined) throw new Error(`${argv[i]} needs a value`); i += 1; return v; };
    if (argv[i] === "--root") out.root = resolve(value());
    else if (argv[i] === "--ignore") out.ignore.push(value());
    else throw new Error(`unknown argument ${argv[i]}`);
  }
  out.command = argv.slice(i + 1);
  if (out.command.length === 0) throw new Error("no command: give `-- <node arguments>`");
  return out;
}

export function codexOnPath(spawn = spawnSync) {
  return spawn("codex", ["--version"], { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8", timeout: 20_000 }).status === 0;
}

/**
 * Output goes to files, not pipes: measured under `codex sandbox`, a node child writing to a stdout PIPE of the calling
 * process delivered 0 bytes (100 bytes and 20000 bytes alike) although it exited 0; the same child writing to a file
 * delivers everything. Stdin is `ignore`.
 */
function runProfile(label, codexArgs, root, command, spawn) {
  const dir = mkdtempSync(join(tmpdir(), "codex-replay-"));
  const outPath = join(dir, "stdout.txt");
  const errPath = join(dir, "stderr.txt");
  const outFd = openSync(outPath, "w", 0o600);
  const errFd = openSync(errPath, "w", 0o600);
  try {
    const run = spawn("codex", [...codexArgs, "-C", root, "--", "node", ...command], { stdio: ["ignore", outFd, errFd], timeout: RUN_TIMEOUT_MS });
    try {
      return { label, document: JSON.parse(readFileSync(outPath, "utf8")) };
    } catch {
      return { label, failure: `${label}: output is not one JSON document (status ${run.status}, stderr: ${readFileSync(errPath, "utf8").slice(0, 300)})` };
    }
  } finally {
    closeSync(outFd);
    closeSync(errFd);
    rmSync(dir, { recursive: true, force: true });
  }
}

export function replay({ root, ignore, command }, spawn = spawnSync) {
  const workspace = runProfile("workspace", ["sandbox", "-P", ":workspace"], root, command, spawn);
  const networkOn = runProfile("network-on", [
    "-c", `permissions.${NETWORK_PROFILE}.extends=":workspace"`, "-c", `permissions.${NETWORK_PROFILE}.network.enabled=true`,
    "sandbox", "--permission-profile", NETWORK_PROFILE,
  ], root, command, spawn);
  const failure = workspace.failure ?? networkOn.failure;
  if (failure !== undefined) return { failure };
  return { differing: differingFields(flatten(workspace.document), flatten(networkOn.document), ignore) };
}

function main(argv) {
  let args;
  try { args = parseArgs(argv); } catch (error) { process.stderr.write(`${error.message}\n`); return 3; }
  if (!codexOnPath()) { process.stderr.write("codex is not on the PATH: the sandbox replay cannot run here\n"); return 2; }
  const result = replay(args);
  if (result.failure !== undefined) { process.stderr.write(`${result.failure}\n`); return 3; }
  for (const field of result.differing) {
    process.stdout.write(`${field.path}: workspace=${JSON.stringify(field.workspace)} | network-on=${JSON.stringify(field.networkOn)}\n`);
  }
  process.stdout.write(`differing fields: ${result.differing.length}\n`);
  return result.differing.length === 0 ? 0 : 1;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) process.exitCode = main(process.argv.slice(2));
