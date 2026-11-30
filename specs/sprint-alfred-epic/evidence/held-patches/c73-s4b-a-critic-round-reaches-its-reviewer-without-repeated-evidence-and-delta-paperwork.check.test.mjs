// SPDX-License-Identifier: SUL-1.0
/**
 * C73 S4b (criterion AC-264, closest existing accepted criterion): the held patch of this slice exists, applies to the repository it is
 * delivered into, and touches only the files the slice owns. No producer or product run: the suites the patch changes carry the behaviour.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";

const REPO = resolve(import.meta.dirname, "..", "..", "..", "..");
const PATCH = join(import.meta.dirname, "c73-s4b-a-critic-round-reaches-its-reviewer-without-repeated-evidence-and-delta-paperwork.patch");
const OWNED = [
  "plugins/pipeline-core/lib/critic-diagnostic-evidence.mjs",
  "plugins/pipeline-core/lib/critic-diagnostic-evidence.test.mjs",
  "plugins/pipeline-core/scripts/critic-dispatch-preflight.mjs",
  "plugins/pipeline-core/scripts/critic-dispatch-preflight.test.mjs",
  "plugins/pipeline-core/scripts/critic-delta-round.mjs",
  "plugins/pipeline-core/scripts/critic-delta-round.test.mjs",
  "plugins/pipeline-core/scripts/critic-round-cli.mjs",
  "plugins/pipeline-core/lib/feature-package-registration.mjs",
  "plugins/pipeline-core/lib/feature-package-registration-support.mjs",
  "plugins/pipeline-core/scripts/register-feature-package-readback.test.mjs",
  "plugins/pipeline-core/scripts/critic-split-merge.mjs",
  "plugins/pipeline-core/scripts/critic-split-merge.test.mjs",
  "plugins/pipeline-core/scripts/goldfish-host-commit-recover.mjs",
  "plugins/pipeline-core/scripts/goldfish-host-commit-recover.test.mjs",
];

test("the held patch exists and is not empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the held patch applies to the repository root (git apply --check)", () => {
  const result = spawnSync("git", ["apply", "--check", PATCH], { cwd: REPO, encoding: "utf8", shell: false });
  assert.equal(result.status, 0, `${result.stderr}`);
});

test("the held patch touches only the files the slice owns", () => {
  const touched = new Set();
  for (const line of readFileSync(PATCH, "utf8").split("\n")) {
    const match = /^diff --git a\/(.+) b\/(.+)$/u.exec(line);
    if (match) { touched.add(match[1]); touched.add(match[2]); }
  }
  assert.ok(touched.size > 0, "the patch names no file");
  const outside = [...touched].filter((path) => !OWNED.includes(path));
  assert.deepEqual(outside, [], `files outside the slice: ${outside.join(", ")}`);
});
