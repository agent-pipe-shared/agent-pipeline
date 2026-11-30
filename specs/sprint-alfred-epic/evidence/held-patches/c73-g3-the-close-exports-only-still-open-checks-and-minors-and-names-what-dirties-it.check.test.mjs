// SPDX-License-Identifier: SUL-1.0
// C73 G3 held-patch check (AC-264 is the closest existing accepted criterion; PRD and Spec unchanged): the delta patch exists, is not empty and touches only the files of the slice.
// It does NOT run git apply against the repository: the patch is a delta on the c73-int2 head (see the notes for the required order).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";

const PATCH = fileURLToPath(new URL("./c73-g3-the-close-exports-only-still-open-checks-and-minors-and-names-what-dirties-it.patch", import.meta.url));
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/finish-feature.mjs", "plugins/pipeline-core/scripts/finish-feature-support.mjs", "plugins/pipeline-core/scripts/finish-feature.test.mjs",
  "plugins/pipeline-core/lib/close-acceptance-record.mjs", "plugins/pipeline-core/lib/close-own-output.mjs", "plugins/pipeline-core/lib/open-minors.mjs", "plugins/pipeline-core/lib/open-minors.test.mjs",
  "plugins/pipeline-core/lib/close-quality-readback.mjs", "plugins/pipeline-core/lib/close-quality-readback.test.mjs", "plugins/pipeline-core/lib/finish-feature-close-messages.mjs",
]);

test("the G3 patch exists and is not empty", () => {
  const text = readFileSync(PATCH, "utf8");
  assert.ok(text.length > 0 && text.includes("diff --git "), "the patch holds at least one file diff");
});

test("the G3 patch touches only the files of the slice", () => {
  const touched = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0);
  const outside = [...new Set(touched)].filter((path) => !ALLOWED.has(path));
  assert.deepEqual(outside, [], `files outside the slice: ${outside.join(", ")}`);
});
