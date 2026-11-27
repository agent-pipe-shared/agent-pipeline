// SPDX-License-Identifier: SUL-1.0
// Delivery check of the held patch c67b-ta2b-codex-user-layer-rules (candidate 67b, TA2B, AC-175; ADR-0125 amendment 2026-11-27).
// The patch is a delta on the applied candidate 67 chain. It must exist, apply to the repository HEAD and touch only the briefed files.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const HERE = import.meta.dirname;
const ROOT = resolve(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "c67b-ta2b-codex-user-layer-rules.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/installed-plugin-attestation-host-core.mjs",
  "plugins/pipeline-core/scripts/installed-plugin-attestation-host.mjs",
  "plugins/pipeline-core/scripts/installed-plugin-attestation-host.test.mjs",
]);

test("the held patch exists and is not empty", { timeout: 60000 }, () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the held patch applies to the repository HEAD", { timeout: 60000 }, () => {
  const result = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" });
  assert.equal(result.status, 0, `${result.stderr}`);
});

test("the held patch touches only the briefed files", { timeout: 60000 }, () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  const outside = [...new Set(touched)].filter((path) => !ALLOWED.has(path));
  assert.deepEqual(outside, [], `files outside the briefed set: ${outside.join(", ")}`);
});
