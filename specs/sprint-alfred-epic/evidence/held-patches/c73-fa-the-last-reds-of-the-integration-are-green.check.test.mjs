// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c73-fa (the last reds of the C73 integration). The patch is a delta on the c73-int2 head, so it is NOT applied to the repository here:
// the file only reads the patch and asserts that it exists, is non-empty and touches nothing outside the named files.
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";

const PATCH = fileURLToPath(new URL("./c73-fa-the-last-reds-of-the-integration-are-green.patch", import.meta.url));
const ALLOWED = new Set([
  "plugins/pipeline-core/skills/pipeline-start/references/happy-path.md",
  "plugins/pipeline-core/lib/pins/nongit-retirement-reader-calls-inaccessible-controller-helper.test.mjs",
  "harness/config/verify-case-completion.v1.json",
  "harness/config/verify-case-completion-augmentations.v1.json",
  "plugins/pipeline-core/lib/guard/write-scope.mjs",
  "plugins/pipeline-core/scripts/onboarding-consent-mark.test.mjs",
  "harness/guard-split-map.json",
  "docs/enforcement.md",
  "plugins/pipeline-core/lib/pins/bootstrap-should-refresh-hooks-when-the-plugin-updated.test.mjs",
  "plugins/pipeline-core/scripts/pipeline-start-preflight.mjs",
]);

test("c73-fa: the patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("c73-fa: the patch touches only the named files", () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  const outside = [...new Set(touched)].filter((path) => !ALLOWED.has(path));
  assert.deepEqual(outside, [], `files outside the named set: ${outside.join(", ")}`);
});
