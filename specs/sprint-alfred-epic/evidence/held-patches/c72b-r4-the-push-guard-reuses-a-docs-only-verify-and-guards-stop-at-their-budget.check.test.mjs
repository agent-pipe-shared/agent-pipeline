// SPDX-License-Identifier: SUL-1.0
// Delivery check of the held patch c72b-r4-the-push-guard-reuses-a-docs-only-verify-and-guards-stop-at-their-budget (C72b slice R4, AC-264 is the closest existing accepted criterion).
// It proves the patch exists, is not empty and touches only the briefed files. It does NOT run `git apply` against the repository: the patch is a delta on top of the held patch
// c72b-g2b-shell-reads-outside-the-root-stay-admitted-per-d96 (the clone base commit), so it applies only after that one (see the notes file for the order); the behaviour is pinned by
// plugins/pipeline-core/lib/evidence-carry-forward.test.mjs, plugins/pipeline-core/lib/adapter-guard-evaluate.test.mjs and plugins/pipeline-core/hooks/guard-push.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const HERE = import.meta.dirname;
const PATCH = join(HERE, "c72b-r4-the-push-guard-reuses-a-docs-only-verify-and-guards-stop-at-their-budget.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/evidence-carry-forward.mjs",
  "plugins/pipeline-core/lib/evidence-carry-forward-reader.mjs",
  "plugins/pipeline-core/lib/evidence-carry-forward.test.mjs",
  "plugins/pipeline-core/hooks/guard-push-part-3.mjs",
  "plugins/pipeline-core/hooks/guard-push.test.mjs",
  "plugins/pipeline-core/lib/pre-push-hook-install-core.mjs",
  "plugins/pipeline-core/scripts/pre-push-hook-install.test.mjs",
  "plugins/pipeline-core/hooks/guard-git.mjs",
  "plugins/pipeline-core/hooks/guard-git-support.mjs",
  "plugins/pipeline-core/hooks/guard-gate-strength.mjs",
  "plugins/pipeline-core/hooks/guard-dispatch.mjs",
  "plugins/pipeline-core/lib/adapter-guard-evaluate.test.mjs",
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
