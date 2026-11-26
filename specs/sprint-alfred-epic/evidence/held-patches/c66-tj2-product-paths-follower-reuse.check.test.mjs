// SPDX-License-Identifier: SUL-1.0
// C66 TJ2 held-patch check (AC-175 closest accepted criterion): the delivered patch exists, is non-empty and touches only the briefed files.
// It does NOT run `git apply` against the repository: the patch is a delta on top of the held patch c66-int (see the notes file for the apply order).
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PATCH = join(HERE, "c66-tj2-product-paths-follower-reuse.patch");
const ALLOWED = Object.freeze([
  "plugins/pipeline-core/lib/evidence-carry-forward.mjs",
  "plugins/pipeline-core/lib/evidence-carry-forward.test.mjs",
  "plugins/pipeline-core/lib/evidence-carry-forward-reader.mjs",
  "plugins/pipeline-core/lib/evidence-freshness-codes.mjs",
  "plugins/pipeline-core/scripts/push-prepare-cli-support.mjs",
  "plugins/pipeline-core/scripts/push-prepare.test.mjs",
  "templates/pipeline.json.example",
  "project/pipeline.json",
  "harness/scripts/setup-support-part-1.mjs",
  "plugins/pipeline-core/lib/manifest.mjs",
]);

test("C66 TJ2: the held patch exists and is non-empty", () => {
  assert.equal(existsSync(PATCH), true, "the patch file is delivered next to this check");
  assert.ok(statSync(PATCH).size > 0, "the patch is not empty");
});

test("C66 TJ2: the patch touches only the briefed files, and the carry, the reader, the push-prepare wiring and the calibration are in it", () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => (match[1] === match[2] ? [match[1]] : [match[1], match[2]]));
  assert.ok(touched.length > 0, "the patch carries at least one file diff");
  const outside = [...new Set(touched)].filter((path) => !ALLOWED.includes(path));
  assert.deepEqual(outside, [], `files outside the briefed scope: ${outside.join(", ")}`);
  for (const required of ["lib/evidence-carry-forward.mjs", "lib/evidence-carry-forward-reader.mjs", "scripts/push-prepare-cli-support.mjs", "project/pipeline.json", "templates/pipeline.json.example"]) {
    assert.ok(touched.some((path) => path.endsWith(required)), `${required} is part of the delivery`);
  }
});
