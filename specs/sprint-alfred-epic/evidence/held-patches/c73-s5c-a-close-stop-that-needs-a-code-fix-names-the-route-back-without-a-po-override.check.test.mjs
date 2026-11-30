// SPDX-License-Identifier: SUL-1.0
// C73 S5c check: the held patch exists, is non-empty and touches only the files the slice may change. It does NOT run `git apply` against the repository:
// the patch is the delta on top of the held patch c73-s5a-the-close-shows-its-quality-gaps-before-the-signature-and-takes-one-triage-batch and applies only after it (see the .notes.md).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const PATCH = fileURLToPath(new URL("./c73-s5c-a-close-stop-that-needs-a-code-fix-names-the-route-back-without-a-po-override.patch", import.meta.url));
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/finish-feature.mjs",
  "plugins/pipeline-core/scripts/finish-feature-support.mjs",
  "plugins/pipeline-core/scripts/finish-feature.test.mjs",
  "plugins/pipeline-core/lib/finish-feature-close-messages.mjs",
  "plugins/pipeline-core/lib/feature-package-topology.mjs",
  "plugins/pipeline-core/lib/feature-package-topology.test.mjs",
  "plugins/pipeline-core/scripts/browser-evidence-preflight.mjs",
  "plugins/pipeline-core/scripts/browser-evidence-preflight.test.mjs",
  "plugins/pipeline-core/lib/browser-capability-readback.mjs",
  "plugins/pipeline-core/lib/browser-capability-readback.test.mjs",
  "plugins/pipeline-core/lib/close-quality-readback.mjs",
  "plugins/pipeline-core/lib/close-quality-readback.test.mjs",
  "plugins/pipeline-core/skills/pipeline-start/references/happy-path.md",
]);

test("C73 S5c (a): the held patch exists and is not empty", () => {
  assert.ok(statSync(PATCH).isFile(), "the patch is a regular file");
  assert.ok(statSync(PATCH).size > 0, "the patch is not empty");
});

test("C73 S5c (b): the patch touches only the files of the slice's write scope", () => {
  const touched = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  const outside = [...new Set(touched)].filter((path) => !ALLOWED.has(path));
  assert.deepEqual(outside, [], `files outside the write scope: ${outside.join(", ")}`);
});
