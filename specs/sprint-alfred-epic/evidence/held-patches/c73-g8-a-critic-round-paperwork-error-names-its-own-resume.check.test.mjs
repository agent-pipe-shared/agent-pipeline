// SPDX-License-Identifier: SUL-1.0
// C73 G8 check: the held patch exists and touches only the files this slice owns. It runs no `git apply` against the repository: the patch is the delta on the applied C73 integration head 0ca53a8dd
// (c73-int2) and applies only after that patch; the order is stated in the notes file next to it.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const NAME = "c73-g8-a-critic-round-paperwork-error-names-its-own-resume";
const PATCH = join(import.meta.dirname, `${NAME}.patch`);
const ALLOWED = [
  "plugins/pipeline-core/lib/critic-round.mjs",
  "plugins/pipeline-core/lib/critic-round.test.mjs",
  "plugins/pipeline-core/lib/critic-round-pass.mjs",
  "plugins/pipeline-core/lib/critic-round-pass.test.mjs",
  "plugins/pipeline-core/scripts/critic-round-cli.mjs",
  "plugins/pipeline-core/scripts/critic-split-merge.mjs",
  "plugins/pipeline-core/scripts/critic-split-merge.test.mjs",
  "plugins/pipeline-core/lib/critic-split.mjs",
  "plugins/pipeline-core/lib/critic-split.test.mjs",
  "plugins/pipeline-core/lib/dispatch-budget-notice.mjs",
  "plugins/pipeline-core/lib/human-guard-override-c34-4-core.mjs",
  "plugins/pipeline-core/lib/pins/critic-round-recovery-walks-the-real-chain.test.mjs",
];

test("C73-G8 the held patch exists and is not empty", () => {
  assert.equal(existsSync(PATCH), true, "the patch file is missing");
  assert.ok(statSync(PATCH).size > 0, "the patch file is empty");
});

test("C73-G8 the held patch touches only the files of this slice", () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names no file");
  const outside = [...new Set(touched)].filter((path) => !ALLOWED.includes(path));
  assert.deepEqual(outside, [], `files outside the slice: ${outside.join(", ")}`);
});
