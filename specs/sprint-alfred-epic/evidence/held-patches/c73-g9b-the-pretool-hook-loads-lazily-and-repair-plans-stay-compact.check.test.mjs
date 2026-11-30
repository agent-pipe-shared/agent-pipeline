// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c73-g9b-the-pretool-hook-loads-lazily-and-repair-plans-stay-compact (C73 G9b; AC-264 is the closest accepted criterion, PRD and Spec unchanged).
// The patch is a delta on the c73-int2 head 0ca53a8dd, so it does NOT apply to the repository root until that head is applied first (see the notes file for the order); this check
// therefore runs no `git apply` against the repository and no producer or product run. It asserts that the patch exists, is non-empty and touches only the briefed files.
// The behaviour is pinned by the cases inside the patch (pretool-dispatch-latency.test.mjs, pretool-dispatch.parity.test.mjs PTD-59, session-power-address-repair.test.mjs).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const patchPath = join(here, "c73-g9b-the-pretool-hook-loads-lazily-and-repair-plans-stay-compact.patch");

const ALLOWED = new Set([
  "plugins/pipeline-core/hooks/pretool-dispatch.mjs",
  "plugins/pipeline-core/hooks/pretool-dispatch.parity.test.mjs",
  "plugins/pipeline-core/hooks/pretool-guard-table.mjs",
  "plugins/pipeline-core/scripts/repair-map.mjs",
  "plugins/pipeline-core/scripts/repair-map.test.mjs",
  "plugins/pipeline-core/lib/session-power-address-repair.mjs",
  "plugins/pipeline-core/lib/session-power-address-repair.test.mjs",
  "plugins/pipeline-core/scripts/session-power-address-repair.mjs",
  "plugins/pipeline-core/hooks/pretool-dispatch-latency.test.mjs",
]);

test("the held patch exists and is not empty", () => {
  assert.ok(statSync(patchPath).isFile(), "the patch file exists");
  assert.ok(statSync(patchPath).size > 0, "the patch file is not empty");
});

test("the held patch touches only the briefed files", () => {
  const touched = [...readFileSync(patchPath, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  assert.deepEqual([...new Set(touched)].filter((path) => !ALLOWED.has(path)), [], "no file outside the briefed list is touched");
  assert.ok(touched.includes("plugins/pipeline-core/hooks/pretool-guard-table.mjs"), "the lazy loading of the five static guards is part of the patch");
  assert.ok(touched.includes("plugins/pipeline-core/hooks/pretool-dispatch.mjs"), "the dispatcher side of it and the latency line are part of the patch");
  assert.ok(touched.includes("plugins/pipeline-core/hooks/pretool-dispatch-latency.test.mjs"), "the latency and load-trace cases are part of the patch");
  assert.ok(touched.includes("plugins/pipeline-core/lib/session-power-address-repair.mjs"), "the bounded repair output is part of the patch");
});
