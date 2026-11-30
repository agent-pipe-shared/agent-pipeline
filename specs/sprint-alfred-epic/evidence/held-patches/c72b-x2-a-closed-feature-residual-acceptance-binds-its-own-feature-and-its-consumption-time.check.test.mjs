// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c72b-x2-a-closed-feature-residual-acceptance-binds-its-own-feature-and-its-consumption-time (C72b X2; AC-264 is the closest accepted criterion).
// The patch is a delta on the repository state PLUS the held patch c72b-f1-a-sibling-host-commit-with-its-red-evidence-is-not-foreign, so this check does NOT run `git apply`
// against the repository: it asserts that the patch exists, is non-empty and touches only the briefed files. The behaviour is pinned by the cases inside the patch
// (critical-action-authorization.test.mjs X2-1..X2-6 and the adjusted CF3 expiry control).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const patchPath = join(here, "c72b-x2-a-closed-feature-residual-acceptance-binds-its-own-feature-and-its-consumption-time.patch");

const ALLOWED = new Set([
  "plugins/pipeline-core/lib/critical-action-authorization-read.mjs",
  "plugins/pipeline-core/lib/critical-action-authorization.test.mjs",
  "plugins/pipeline-core/lib/critic-verify-lifecycle.test.mjs",
]);

test("the held patch exists and is not empty", () => {
  assert.ok(statSync(patchPath).isFile(), "the patch file exists");
  assert.ok(statSync(patchPath).size > 0, "the patch file is not empty");
});

test("the held patch touches only the briefed files", () => {
  const touched = [...readFileSync(patchPath, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  assert.deepEqual([...new Set(touched)].filter((path) => !ALLOWED.has(path)), [], "no file outside the briefed list is touched");
  assert.ok(touched.includes("plugins/pipeline-core/lib/critical-action-authorization-read.mjs"), "the authority order and expiry change itself is part of the patch");
  assert.ok(touched.includes("plugins/pipeline-core/lib/critical-action-authorization.test.mjs"), "the behavioural regression cases are part of the patch");
});
