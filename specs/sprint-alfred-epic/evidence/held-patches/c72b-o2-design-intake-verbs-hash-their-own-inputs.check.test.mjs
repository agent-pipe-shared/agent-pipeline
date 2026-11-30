// SPDX-License-Identifier: SUL-1.0
// Delivery check of the held patch c72b-o2-design-intake-verbs-hash-their-own-inputs (C72b slice O2, AC-264 is the closest existing accepted criterion).
// It proves the patch exists, is not empty and touches only the briefed files. It does NOT run `git apply` against the repository: the patch is a delta on top of
// candidate 72 applied plus the C72b guard-run fix (the clone base commit), so it applies only after those (see the notes file for the order); the behaviour is pinned by
// plugins/pipeline-core/lib/project-onboarding-v3-answers-file.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const HERE = import.meta.dirname;
const PATCH = join(HERE, "c72b-o2-design-intake-verbs-hash-their-own-inputs.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/project-onboarding-v3.mjs",
  "plugins/pipeline-core/scripts/project-onboarding-v3-cli-support.mjs",
  "plugins/pipeline-core/lib/project-onboarding-v3-core.mjs",
  "plugins/pipeline-core/lib/project-onboarding-v3-c34-4.mjs",
  "plugins/pipeline-core/lib/project-onboarding-v3-c34-6.mjs",
  "plugins/pipeline-core/lib/onboarding-argv-shapes.mjs",
  "plugins/pipeline-core/lib/guard/sanctioned-args-onboarding.mjs",
  "plugins/pipeline-core/lib/project-onboarding-v3.test.mjs",
  "plugins/pipeline-core/lib/project-onboarding-v3-answers-file.test.mjs",
  "plugins/pipeline-core/scripts/project-onboarding-v3-argv-closure.test.mjs",
  "plugins/pipeline-core/scripts/create-adr.mjs",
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
