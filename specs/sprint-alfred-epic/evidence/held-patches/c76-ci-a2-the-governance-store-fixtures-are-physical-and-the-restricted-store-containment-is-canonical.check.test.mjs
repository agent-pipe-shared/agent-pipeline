// SPDX-License-Identifier: SUL-1.0
// C76 CI-A2 held patch check (AC-264, existing accepted criterion): the delivered patch exists, is non-empty, applies, and touches only the briefed files.
// No producer or product run: this only reads the patch and runs `git apply --check` (no write).
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";

const PATCH = resolve(import.meta.dirname, "c76-ci-a2-the-governance-store-fixtures-are-physical-and-the-restricted-store-containment-is-canonical.patch");
const REPOSITORY_ROOT = resolve(import.meta.dirname, "../../../..");
// The patch is held against the chain clone of the applied C75 chain; the repository root is the check target only where that clone is absent.
const CHAIN_CLONE = resolve(REPOSITORY_ROOT, "scratch/clones/c76");
const CHECK_ROOT = existsSync(CHAIN_CLONE) ? CHAIN_CLONE : REPOSITORY_ROOT;
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/governance-event-store.test.mjs",
  "plugins/pipeline-core/lib/governance-event-store-support-1.mjs",
]);

test("the C76 CI-A2 patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
  assert.match(readFileSync(PATCH, "utf8"), /^diff --git /mu);
});

test("the C76 CI-A2 patch applies (git apply --check)", () => {
  const result = spawnSync("git", ["apply", "--check", PATCH], { cwd: CHECK_ROOT, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
});

test("the C76 CI-A2 patch touches only the briefed files", () => {
  const touched = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0);
  const stray = [...new Set(touched)].filter((file) => !ALLOWED.has(file));
  assert.deepEqual(stray, [], `files outside the briefed set: ${stray.join(", ")}`);
});
