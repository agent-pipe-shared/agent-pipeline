// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c73-g12a-parallel-native-stops-survive-a-held-lock-and-a-lost-release-heals-itself (C73 G12a; AC-264 is the closest accepted criterion, PRD and Spec unchanged).
// The patch is a delta on the c73-int2 head 3828df964, so it does NOT apply to the repository root until that head is applied first (see the notes file for the order); this check
// therefore runs no `git apply` against the repository and no producer or product run. It asserts that the patch exists, is non-empty and touches only the briefed files.
// The behaviour is pinned by the cases inside the patch (native-goldfish-host-parallel-stops.test.mjs, wait-host-commit.test.mjs, native-goldfish-host-finalizer.test.mjs).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const patchPath = join(here, "c73-g12a-parallel-native-stops-survive-a-held-lock-and-a-lost-release-heals-itself.patch");

const ALLOWED = new Set([
  "plugins/pipeline-core/lib/native-goldfish-host-state.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state-part-1.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state-part-2.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state-part-3.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state.test.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state-regression.test.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-finalizer.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-finalizer.test.mjs",
  "plugins/pipeline-core/lib/native-goldfish-stop-outcome.mjs",
  "plugins/pipeline-core/lib/session-authority-registry-part-1.mjs",
  "plugins/pipeline-core/scripts/wait-host-commit.mjs",
  "plugins/pipeline-core/scripts/wait-host-commit.test.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-parallel-stops.test.mjs",
]);

test("the held patch exists and is not empty", () => {
  assert.ok(statSync(patchPath).isFile(), "the patch file exists");
  assert.ok(statSync(patchPath).size > 0, "the patch file is not empty");
});

test("the held patch touches only the briefed files", () => {
  const touched = [...readFileSync(patchPath, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  assert.deepEqual([...new Set(touched)].filter((path) => !ALLOWED.has(path)), [], "no file outside the briefed list is touched");
  assert.ok(touched.includes("plugins/pipeline-core/scripts/wait-host-commit.mjs"), "the wait-host-commit Git fallback is part of the patch");
  assert.ok(touched.includes("plugins/pipeline-core/lib/native-goldfish-host-parallel-stops.test.mjs"), "the parallel-stop journey test is part of the patch");
});
