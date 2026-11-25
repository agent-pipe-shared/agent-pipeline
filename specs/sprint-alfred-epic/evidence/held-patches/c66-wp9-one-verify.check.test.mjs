// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c66-wp9-one-verify.patch (C66 WP-9, criterion AC-175): the patch exists, is not empty and touches only the files of the WP-9 write scope.
// It does NOT run git apply against the repository: the patch is a delta on the already delivered held patch c66b (apply c66b first; see the notes).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const patchPath = fileURLToPath(new URL("./c66-wp9-one-verify.patch", import.meta.url));
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/finish-feature.mjs",
  "plugins/pipeline-core/scripts/finish-feature.test.mjs",
  "plugins/pipeline-core/scripts/verify-evidence-producer.mjs",
  "plugins/pipeline-core/scripts/verify-evidence-producer.test.mjs",
  "plugins/pipeline-core/scripts/critic-diagnostic-evidence.mjs",
  "plugins/pipeline-core/lib/critic-diagnostic-evidence.mjs",
  "plugins/pipeline-core/lib/critic-diagnostic-evidence.test.mjs",
]);

test("C66 WP-9: the patch exists and is not empty", () => {
  assert.ok(statSync(patchPath).isFile(), "the patch is a regular file");
  assert.ok(statSync(patchPath).size > 0, "the patch is not empty");
});

test("C66 WP-9: the patch touches only the files of the WP-9 write scope", () => {
  const text = readFileSync(patchPath, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  for (const path of touched) assert.ok(ALLOWED.has(path), `${path} is outside the WP-9 write scope`);
  assert.ok(touched.includes("plugins/pipeline-core/scripts/finish-feature.mjs") && touched.includes("plugins/pipeline-core/scripts/verify-evidence-producer.mjs"), "both production files of the change are in the patch");
});
