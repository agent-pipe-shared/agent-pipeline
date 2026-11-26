// SPDX-License-Identifier: SUL-1.0
// C66 CD1 held patch check (AC-175, existing accepted criterion): the delivered patch exists, is non-empty and touches only the briefed files.
// The patch is a delta on top of the held patch c66-wp7 and therefore does NOT apply to the repository until c66-wp7 is applied first (see the notes file); this check never runs git apply.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const PATCH = new URL("./c66-cd1-partial-round-lineage.patch", import.meta.url);
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/session-critic-finalizer.mjs",
  "plugins/pipeline-core/scripts/session-critic-finalizer.test.mjs",
  "plugins/pipeline-core/lib/critic-packet-release.mjs",
  "plugins/pipeline-core/lib/critic-packet-release.test.mjs",
  "plugins/pipeline-core/lib/critic-generic-batch.mjs",
  "plugins/pipeline-core/lib/critic-generic-batch.test.mjs",
  "plugins/pipeline-core/lib/critic-course-admission-support.mjs",
  "plugins/pipeline-core/lib/critic-course-admission.test.mjs",
  "plugins/pipeline-core/lib/critic-split.mjs",
  "plugins/pipeline-core/lib/critic-split.test.mjs",
  "plugins/pipeline-core/skills/critic-review/SKILL.md",
]);

test("the C66 CD1 patch exists and is non-empty", () => {
  const text = readFileSync(PATCH, "utf8");
  assert.ok(text.length > 0);
  assert.match(text, /^diff --git /mu);
});

test("the C66 CD1 patch touches only the briefed files", () => {
  const touched = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0);
  const stray = [...new Set(touched)].filter((path) => !ALLOWED.has(path));
  assert.deepEqual(stray, [], `files outside the briefed set: ${stray.join(", ")}`);
});
