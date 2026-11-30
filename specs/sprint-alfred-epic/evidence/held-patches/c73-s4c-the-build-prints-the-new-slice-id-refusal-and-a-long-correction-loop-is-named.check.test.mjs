// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c73-s4c-the-build-prints-the-new-slice-id-refusal-and-a-long-correction-loop-is-named (C73 S4c; AC-264 is the closest accepted criterion, PRD and Spec unchanged).
// The patch is a delta on the applied C72b repository state PLUS the held patches c73-s4a and c73-s4b (it edits the same files), so it does NOT apply to the repository root before those are
// applied; this check therefore runs no `git apply` and no producer or product run. It asserts that the patch exists, is non-empty and touches only the briefed files. The behaviour is pinned by
// the cases inside the patch (dispatch-briefing.test.mjs, session-critic-finalizer.test.mjs, critic-diagnostic-evidence.test.mjs, critic-delta-round.test.mjs).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const patchPath = join(here, "c73-s4c-the-build-prints-the-new-slice-id-refusal-and-a-long-correction-loop-is-named.patch");

const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/dispatch-briefing.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing-support-2.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing.test.mjs",
  "plugins/pipeline-core/scripts/session-critic-finalizer.test.mjs",
  "plugins/pipeline-core/lib/critic-diagnostic-producer.mjs",
  "plugins/pipeline-core/scripts/critic-diagnostic-evidence.mjs",
  "plugins/pipeline-core/lib/critic-diagnostic-evidence.test.mjs",
  "plugins/pipeline-core/scripts/critic-delta-round.mjs",
  "plugins/pipeline-core/scripts/critic-delta-round.test.mjs",
  "plugins/pipeline-core/scripts/critic-round-cli.mjs",
]);

test("the held patch exists and is not empty", () => {
  assert.ok(statSync(patchPath).isFile(), "the patch file exists");
  assert.ok(statSync(patchPath).size > 0, "the patch file is not empty");
});

test("the held patch touches only the briefed files", () => {
  const touched = [...readFileSync(patchPath, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  assert.deepEqual([...new Set(touched)].filter((path) => !ALLOWED.has(path)), [], "no file outside the briefed list is touched");
  assert.ok(touched.includes("plugins/pipeline-core/scripts/dispatch-briefing.mjs"), "the build change is part of the patch");
  assert.ok(touched.includes("plugins/pipeline-core/scripts/critic-delta-round.mjs"), "the convergence notice is part of the patch");
  assert.ok(touched.includes("plugins/pipeline-core/scripts/session-critic-finalizer.test.mjs"), "the adjusted finalizer cases are part of the patch");
});
