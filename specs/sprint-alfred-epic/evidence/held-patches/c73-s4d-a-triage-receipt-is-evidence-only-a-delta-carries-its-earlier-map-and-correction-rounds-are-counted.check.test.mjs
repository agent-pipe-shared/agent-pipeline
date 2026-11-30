// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c73-s4d-a-triage-receipt-is-evidence-only-a-delta-carries-its-earlier-map-and-correction-rounds-are-counted (C73 S4d; AC-264 is the closest accepted criterion, PRD and Spec unchanged).
// The patch is a delta on the applied C72b repository state PLUS the held patches c73-s4a, c73-s4b and c73-s4c (it edits the same files), so it does NOT apply to the repository root before those
// are applied; this check therefore runs no `git apply` and no producer or product run. It asserts that the patch exists, is non-empty and touches only the briefed files. The behaviour is pinned by
// the cases inside the patch (critic-diagnostic-evidence.test.mjs, register-feature-package-readback.test.mjs, critic-delta-round.test.mjs, module-slice-proposal.test.mjs, prepare-dispatch.test.mjs).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const patchPath = join(here, "c73-s4d-a-triage-receipt-is-evidence-only-a-delta-carries-its-earlier-map-and-correction-rounds-are-counted.patch");

const ALLOWED = new Set([
  "plugins/pipeline-core/lib/critic-diagnostic-producer.mjs",
  "plugins/pipeline-core/lib/critic-diagnostic-evidence.test.mjs",
  "plugins/pipeline-core/lib/critic-course-admission-support.mjs",
  "plugins/pipeline-core/lib/critic-evidence-carry.mjs",
  "plugins/pipeline-core/lib/feature-package-registration-support.mjs",
  "plugins/pipeline-core/scripts/register-feature-package-readback.test.mjs",
  "plugins/pipeline-core/scripts/critic-delta-round.mjs",
  "plugins/pipeline-core/scripts/critic-delta-round.test.mjs",
  "plugins/pipeline-core/scripts/prepare-dispatch.mjs",
  "plugins/pipeline-core/scripts/prepare-dispatch.test.mjs",
  "plugins/pipeline-core/lib/module-dispatch-scope.mjs",
  "plugins/pipeline-core/lib/module-slice-proposal.test.mjs",
]);

test("the held patch exists and is not empty", () => {
  assert.ok(statSync(patchPath).isFile(), "the patch file exists");
  assert.ok(statSync(patchPath).size > 0, "the patch file is not empty");
});

test("the held patch touches only the briefed files", () => {
  const touched = [...readFileSync(patchPath, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  assert.deepEqual([...new Set(touched)].filter((path) => !ALLOWED.has(path)), [], "no file outside the briefed list is touched");
  assert.ok(touched.includes("plugins/pipeline-core/lib/critic-evidence-carry.mjs"), "the triage-receipt commit rule is part of the patch");
  assert.ok(touched.includes("plugins/pipeline-core/lib/feature-package-registration-support.mjs"), "the skeleton provenance is part of the patch");
  assert.ok(touched.includes("plugins/pipeline-core/lib/module-dispatch-scope.mjs"), "the correction-round notice is part of the patch");
});
