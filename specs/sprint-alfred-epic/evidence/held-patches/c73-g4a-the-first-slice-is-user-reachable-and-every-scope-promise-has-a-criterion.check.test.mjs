// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c73-g4a-the-first-slice-is-user-reachable-and-every-scope-promise-has-a-criterion (C73 G4a; AC-264 is the closest accepted criterion).
// The patch is a delta on the repository state PLUS the held patch c73-int2 head 26d79f26d, so this check does NOT run `git apply` against the repository: it asserts that the
// patch exists, is non-empty and touches only the briefed files. The behaviour is pinned by the cases inside the patch (pins/acceptance-criteria-are-examined-as-whole-user-journeys.test.mjs
// J10 to J12, browser-evidence-preflight.test.mjs RC20C011).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const patchPath = join(here, "c73-g4a-the-first-slice-is-user-reachable-and-every-scope-promise-has-a-criterion.patch");

const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/dispatch-briefing.mjs",
  "plugins/pipeline-core/lib/spec-journey-coverage.mjs",
  "plugins/pipeline-core/lib/plan-handoff-readiness.mjs",
  "plugins/pipeline-core/scripts/browser-evidence-preflight.mjs",
  "plugins/pipeline-core/scripts/browser-evidence-preflight.test.mjs",
  "plugins/pipeline-core/lib/pins/acceptance-criteria-are-examined-as-whole-user-journeys.test.mjs",
]);

test("the held patch exists and is not empty", () => {
  assert.ok(statSync(patchPath).isFile(), "the patch file exists");
  assert.ok(statSync(patchPath).size > 0, "the patch file is not empty");
});

test("the held patch touches only the briefed files", () => {
  const touched = [...readFileSync(patchPath, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  assert.deepEqual([...new Set(touched)].filter((path) => !ALLOWED.has(path)), [], "no file outside the briefed list is touched");
  assert.ok(touched.includes("plugins/pipeline-core/scripts/dispatch-briefing.mjs"), "the vertical-slice gate is part of the patch");
  assert.ok(touched.includes("plugins/pipeline-core/lib/plan-handoff-readiness.mjs"), "the readiness advisories are part of the patch");
});
