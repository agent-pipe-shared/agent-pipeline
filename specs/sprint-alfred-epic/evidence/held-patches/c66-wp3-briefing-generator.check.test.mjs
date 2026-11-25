// SPDX-License-Identifier: SUL-1.0
// C66 WP-3 held-patch check (AC-175 closest accepted criterion): the delivered patch exists, is non-empty and touches only the briefed files.
// It does NOT run `git apply` against the repository: the patch is a delta on top of the held patch c66b (see the notes file for the apply order).
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PATCH = join(HERE, "c66-wp3-briefing-generator.patch");
const ALLOWED = Object.freeze([
  "plugins/pipeline-core/lib/dispatch-briefing-build.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing-support-1.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing.test.mjs",
  "templates/prompts/goldfish-task.md",
  "plugins/pipeline-core/templates/prompts/goldfish-task.md",
  "plugins/pipeline-core/lib/native-goldfish-host-return.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-return.test.mjs",
]);

test("C66 WP-3: the held patch exists and is non-empty", () => {
  assert.equal(existsSync(PATCH), true, "the patch file is delivered next to this check");
  assert.ok(statSync(PATCH).size > 0, "the patch is not empty");
});

test("C66 WP-3: the patch touches only the briefed files, and every briefed code file is in it", () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => (match[1] === match[2] ? [match[1]] : [match[1], match[2]]));
  assert.ok(touched.length > 0, "the patch carries at least one file diff");
  const outside = [...new Set(touched)].filter((path) => !ALLOWED.includes(path));
  assert.deepEqual(outside, [], `files outside the briefed scope: ${outside.join(", ")}`);
  for (const required of ALLOWED.slice(0, 2)) assert.ok(touched.includes(required), `${required} is part of the delivery`);
  // the two template copies are changed together or not at all (the vendored-template sync checker pins them byte for byte)
  assert.equal(touched.includes("templates/prompts/goldfish-task.md"), touched.includes("plugins/pipeline-core/templates/prompts/goldfish-task.md"));
});
