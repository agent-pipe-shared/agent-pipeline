// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c73-g5-prepare-dispatch-knows-its-runner-prepares-a-wave-and-wires-the-critic-flags (C73 G5; AC-264 is the closest accepted criterion, PRD and Spec unchanged).
// The patch is a delta on the c73-int2 head 26d79f26d, so it does NOT apply to the repository until that head is applied first: this check therefore never runs `git apply` and runs no producer
// or product code. It asserts that the patch exists, is non-empty and touches only the briefed files. The behaviour is pinned by the cases inside the patch (prepare-dispatch.test.mjs and
// the strengthened CGB-CONFLICT case of critic-generic-batch.test.mjs).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const patchPath = join(here, "c73-g5-prepare-dispatch-knows-its-runner-prepares-a-wave-and-wires-the-critic-flags.patch");

const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/prepare-dispatch.mjs",
  "plugins/pipeline-core/scripts/prepare-dispatch.test.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing-support-2.mjs",
  "plugins/pipeline-core/scripts/critic-round-cli.mjs",
  "plugins/pipeline-core/lib/critic-generic-batch.mjs",
  "plugins/pipeline-core/lib/critic-generic-batch.test.mjs",
]);

test("the held patch exists and is not empty", () => {
  assert.ok(statSync(patchPath).isFile(), "the patch file exists");
  assert.ok(statSync(patchPath).size > 0, "the patch file is not empty");
});

test("the held patch touches only the briefed files", () => {
  const touched = [...readFileSync(patchPath, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  assert.deepEqual([...new Set(touched)].filter((path) => !ALLOWED.has(path)), [], "no file outside the briefed list is touched");
  assert.ok(touched.includes("plugins/pipeline-core/scripts/prepare-dispatch.mjs"), "the preparation change is part of the patch");
  assert.ok(touched.includes("plugins/pipeline-core/scripts/prepare-dispatch.test.mjs"), "its regression cases are part of the patch");
  assert.ok(touched.includes("plugins/pipeline-core/scripts/critic-round-cli.mjs"), "the delta round wiring is part of the patch");
});
