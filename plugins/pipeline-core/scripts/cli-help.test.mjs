#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

const CASES = [
  ["verify-evidence-producer", "verify-evidence-producer.mjs"],
  ["handover-rotate", "handover-rotate.mjs"],
  ["session-critic-finalizer", "session-critic-finalizer.mjs"],
  ["close-coordinator", "close-coordinator.mjs"],
  // C32 (Codex greenfield report): the four scripts whose --help used to be a usage error.
  ["usage-ledger", "usage-ledger.mjs"],
  ["critic-split-merge", "critic-split-merge.mjs"],
  ["finish-feature", "finish-feature.mjs"],
  ["audit-bundle", "audit-bundle.mjs"],
  // C43: core security, audit, slice-queue, Codex prepare, Critic preflight, and ADR CLIs.
  ["security-scan", "security-scan.mjs"],
  ["audit-index", "audit-index.mjs"],
  ["slice-queue", "slice-queue.mjs"],
  ["codex-native-dispatch-prepare", "codex-native-dispatch-prepare.mjs"],
  ["critic-dispatch-preflight", "critic-dispatch-preflight.mjs"],
  ["create-adr", "create-adr.mjs"],
  // C45: architecture fitness/measure, ADR binding, uninstall, proof-wait, toolchain-defer, and scratch-sweep CLIs.
  ["architecture-fitness", "architecture-fitness.mjs"],
  ["architecture-measure", "architecture-measure.mjs"],
  ["bind-adr-proposals", "bind-adr-proposals.mjs"],
  ["project-uninstall", "project-uninstall.mjs"],
  ["proof-wait", "proof-wait.mjs"],
  ["toolchain-defer", "toolchain-defer.mjs"],
  ["scratch-sweep", "scratch-sweep.mjs"],
];
const SHORT_FLAG = new Set(["usage-ledger", "critic-split-merge", "finish-feature", "audit-bundle", "security-scan", "audit-index", "slice-queue", "codex-native-dispatch-prepare", "critic-dispatch-preflight", "create-adr", "architecture-fitness", "architecture-measure", "bind-adr-proposals", "project-uninstall", "proof-wait", "toolchain-defer", "scratch-sweep"]);
const childEnv = () => {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  return env;
};

for (const [name, filename] of CASES) {
  const script = fileURLToPath(new URL(`./${filename}`, import.meta.url));

  test(`${name} prints bounded help and exits zero`, () => {
    const result = spawnSync(process.execPath, [script, "--help"], { encoding: "utf8", env: childEnv() });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, "");
    assert.match(result.stdout, new RegExp(`^Usage: ${name}\\.mjs`, "u"));
    assert.ok(result.stdout.length < 4_096, "help must stay bounded");
  });

  test(`${name} answers -h like --help`, { skip: !SHORT_FLAG.has(name) && "only the four C32 scripts take -h" }, () => {
    const result = spawnSync(process.execPath, [script, "-h"], { encoding: "utf8", env: childEnv() });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, "");
    assert.match(result.stdout, new RegExp(`^Usage: ${name}\\.mjs`, "u"));
  });

  test(`${name} keeps strict grammar when --help is combined with another argument`, () => {
    const result = spawnSync(process.execPath, [script, "--help", "--root", "."], { encoding: "utf8", env: childEnv() });
    assert.notEqual(result.status, 0);
  });
}
