// SPDX-License-Identifier: SUL-1.0
// Delivery check of the held patch c72b-r5-kernel-closure-push-prepare-and-the-foreign-observation-heal-follow-the-shared-rules (C72b slice R5, AC-264 is the closest existing accepted criterion).
// It proves the patch exists, is not empty and touches only the briefed files. It does NOT run `git apply` against the repository: the patch is a delta on top of the held patch
// c72b-r4-the-push-guard-reuses-a-docs-only-verify-and-guards-stop-at-their-budget (the clone base commit), so it applies only after that one (see the notes file for the order); the behaviour is
// pinned by plugins/pipeline-core/scripts/push-prepare.test.mjs and plugins/pipeline-core/scripts/wait-host-commit.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const HERE = import.meta.dirname;
const PATCH = join(HERE, "c72b-r5-kernel-closure-push-prepare-and-the-foreign-observation-heal-follow-the-shared-rules.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/guard-maintenance-window-core.mjs",
  "plugins/pipeline-core/lib/guard-maintenance-window-kernel-closure.test.mjs",
  "plugins/pipeline-core/scripts/push-prepare-cli-support.mjs",
  "plugins/pipeline-core/lib/push-prepare-core.mjs",
  "plugins/pipeline-core/scripts/push-prepare.mjs",
  "plugins/pipeline-core/scripts/push-prepare.test.mjs",
  "plugins/pipeline-core/scripts/pipeline-start-preflight.mjs",
  "plugins/pipeline-core/hooks/antigravity-start-hint.mjs",
  "plugins/pipeline-core/lib/agy-start-hint.mjs",
  "plugins/pipeline-core/hooks/native-goldfish-host.mjs",
  "plugins/pipeline-core/scripts/wait-host-commit.test.mjs",
]);

test("the held patch exists and is not empty", { timeout: 60000 }, () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the held patch touches only the briefed files", { timeout: 60000 }, () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  const outside = [...new Set(touched)].filter((path) => !ALLOWED.has(path));
  assert.deepEqual(outside, [], `files outside the briefed set: ${outside.join(", ")}`);
});
