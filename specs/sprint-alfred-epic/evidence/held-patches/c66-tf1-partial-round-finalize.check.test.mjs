// SPDX-License-Identifier: SUL-1.0
// C66 TF1 (AC-175, existing accepted criterion): check of the held patch c66-tf1-partial-round-finalize. The patch is a delta on top of the held patch c66-int (see the notes next to it), so
// this check does NOT run `git apply` against the repository; it asserts that the patch exists, is non-empty and touches only the files the briefing names.
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PATCH = join(HERE, "c66-tf1-partial-round-finalize.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/session-critic-finalizer-cli-support.mjs",
  "plugins/pipeline-core/lib/critic-session-result.mjs",
  "plugins/pipeline-core/lib/session-critic-finalizer-read.mjs",
  "plugins/pipeline-core/scripts/critic-split-merge.mjs",
  "plugins/pipeline-core/scripts/critic-split-merge.test.mjs",
  "plugins/pipeline-core/lib/critic-delta-targets.mjs",
  "plugins/pipeline-core/lib/critic-split.mjs",
  "plugins/pipeline-core/lib/critic-split.test.mjs",
  "plugins/pipeline-core/scripts/session-critic-finalizer.test.mjs",
  "plugins/pipeline-core/lib/critic-course-admission.test.mjs",
  "plugins/pipeline-core/skills/critic-review/SKILL.md",
]);

test("the held patch c66-tf1-partial-round-finalize exists and is not empty", () => {
  assert.equal(existsSync(PATCH), true);
  assert.ok(statSync(PATCH).size > 0);
});

test("the held patch touches only the files the briefing names, and the core files of the feature are among them", () => {
  const touched = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch holds no file diff");
  for (const path of touched) assert.ok(ALLOWED.has(path), `the patch touches ${path}, which is outside the briefed file list`);
  for (const core of ["plugins/pipeline-core/lib/critic-split.mjs", "plugins/pipeline-core/lib/critic-session-result.mjs", "plugins/pipeline-core/lib/session-critic-finalizer-read.mjs",
    "plugins/pipeline-core/scripts/session-critic-finalizer-cli-support.mjs", "plugins/pipeline-core/scripts/critic-split-merge.mjs", "plugins/pipeline-core/lib/critic-delta-targets.mjs"]) {
    assert.ok(touched.includes(core), `the patch does not touch ${core}`);
  }
});
