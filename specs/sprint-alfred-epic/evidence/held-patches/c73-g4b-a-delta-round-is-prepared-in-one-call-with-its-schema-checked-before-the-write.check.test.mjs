// SPDX-License-Identifier: SUL-1.0
// C73 G4b check: the held patch exists and touches only the files this slice owns. It runs no `git apply` against the repository: the patch is the delta on the applied C73 integration head 26d79f26d
// (c73-int2) and applies only after that patch; the order is stated in the notes file next to it.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const NAME = "c73-g4b-a-delta-round-is-prepared-in-one-call-with-its-schema-checked-before-the-write";
const PATCH = join(import.meta.dirname, `${NAME}.patch`);
const ALLOWED = [
  "plugins/pipeline-core/lib/feature-package-registration.mjs",
  "plugins/pipeline-core/lib/feature-package-registration-support.mjs",
  "plugins/pipeline-core/scripts/register-feature-package-readback.test.mjs",
  "plugins/pipeline-core/lib/review-economy.mjs",
  "plugins/pipeline-core/lib/review-economy.test.mjs",
  "plugins/pipeline-core/scripts/critic-delta-round.mjs",
  "plugins/pipeline-core/scripts/critic-delta-round.test.mjs",
  "plugins/pipeline-core/scripts/critic-dispatch-preflight.mjs",
  "plugins/pipeline-core/scripts/critic-dispatch-preflight.test.mjs",
  "plugins/pipeline-core/scripts/design-review-receipt.mjs",
  "plugins/pipeline-core/scripts/design-review-receipt.test.mjs",
  "plugins/pipeline-core/lib/design-review-receipt.test.mjs",
  "plugins/pipeline-core/lib/design-review-report-sections.mjs",
];

test("C73-G4b the held patch exists and is not empty", () => {
  assert.equal(existsSync(PATCH), true, "the patch file is missing");
  assert.ok(statSync(PATCH).size > 0, "the patch file is empty");
});

test("C73-G4b the held patch touches only the files of this slice", () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names no file");
  const outside = [...new Set(touched)].filter((path) => !ALLOWED.includes(path));
  assert.deepEqual(outside, [], `files outside the slice: ${outside.join(", ")}`);
});
