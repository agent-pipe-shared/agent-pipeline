// SPDX-License-Identifier: SUL-1.0
// C66 TF1B (AC-175, existing accepted criterion): check of the held patch c66-tf1b-partial-round-wiring. The patch is a delta on top of the held patch c66-tf1 (which is itself a delta on c66-int; see the
// notes next to it), so this check does NOT run `git apply` against the repository; it asserts that the patch exists, is non-empty and touches only the files the briefing names.
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PATCH = join(HERE, "c66-tf1b-partial-round-wiring.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/session-critic-finalizer.mjs",
  "plugins/pipeline-core/scripts/session-critic-finalizer.test.mjs",
  "plugins/pipeline-core/lib/critic-lapsed-findings.mjs",
  "plugins/pipeline-core/lib/critic-review-lineage.test.mjs",
  "plugins/pipeline-core/lib/pins/close-coordinator-refuses-a-required-critic-without-evidence.test.mjs",
  "plugins/pipeline-core/scripts/finish-feature.mjs",
]);

test("the held patch c66-tf1b-partial-round-wiring exists and is not empty", () => {
  assert.equal(existsSync(PATCH), true);
  assert.ok(statSync(PATCH).size > 0);
});

test("the held patch touches only the files the briefing names, and the finalizer and the lapsed-findings reader are among them", () => {
  const touched = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch holds no file diff");
  for (const path of touched) assert.ok(ALLOWED.has(path), `the patch touches ${path}, which is outside the briefed file list`);
  for (const core of ["plugins/pipeline-core/scripts/session-critic-finalizer.mjs", "plugins/pipeline-core/lib/critic-lapsed-findings.mjs"]) {
    assert.ok(touched.includes(core), `the patch does not touch ${core}`);
  }
});
