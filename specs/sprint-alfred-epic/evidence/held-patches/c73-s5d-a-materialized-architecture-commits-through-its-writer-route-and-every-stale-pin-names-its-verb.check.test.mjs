// SPDX-License-Identifier: SUL-1.0
// C73 S5d check: the held patch exists, is non-empty and touches only the files the slice may change. It does NOT run `git apply` against the repository:
// the patch is the delta on top of the held patch c73-s5b-onboarding-stops-name-their-own-repair-and-a-missing-commit-is-not-missing-git and applies only after it (see the .notes.md).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const PATCH = fileURLToPath(new URL("./c73-s5d-a-materialized-architecture-commits-through-its-writer-route-and-every-stale-pin-names-its-verb.patch", import.meta.url));
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/pipeline-start-preflight-enforcement.test.mjs",
  "plugins/pipeline-core/lib/po-gate-authority-read.mjs",
  "plugins/pipeline-core/lib/po-gate-authority.test.mjs",
  "plugins/pipeline-core/scripts/pipeline-state.mjs",
  "plugins/pipeline-core/lib/architecture-design.mjs",
  "plugins/pipeline-core/lib/writer-commit-capability.mjs",
  "plugins/pipeline-core/lib/architecture-public-greenfield-route.test.mjs",
  "plugins/pipeline-core/scripts/commit-pipeline-owned.mjs",
  "plugins/pipeline-core/scripts/commit-pipeline-owned.test.mjs",
]);

test("C73 S5d (a): the held patch exists and is not empty", () => {
  assert.ok(statSync(PATCH).isFile(), "the patch is a regular file");
  assert.ok(statSync(PATCH).size > 0, "the patch is not empty");
});

test("C73 S5d (b): the patch touches only the files of the slice's write scope", () => {
  const touched = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  const outside = [...new Set(touched)].filter((path) => !ALLOWED.has(path));
  assert.deepEqual(outside, [], `files outside the write scope: ${outside.join(", ")}`);
});
