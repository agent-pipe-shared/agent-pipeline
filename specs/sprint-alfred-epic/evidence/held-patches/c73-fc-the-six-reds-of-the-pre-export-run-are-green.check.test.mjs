// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c73-fc (the six reds of the C73 pre-export run). The patch is a delta on the c73-int2 head, so it is NOT applied to the repository here:
// the file only reads the patch and asserts that it exists, is non-empty and touches nothing outside the named files.
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";

const PATCH = fileURLToPath(new URL("./c73-fc-the-six-reds-of-the-pre-export-run-are-green.patch", import.meta.url));
const ALLOWED = new Set([
  "harness/scripts/check-reference-paths.test.mjs",
  "plugins/pipeline-core/lib/guard/devplan-shell-lane.mjs",
  "plugins/pipeline-core/lib/guard/analysis-run-command-admission.test.mjs",
  "plugins/pipeline-core/lib/c73-wiring-follow-ups.test.mjs",
  "plugins/pipeline-core/skills/pipeline-start/references/happy-path.md",
  "plugins/pipeline-core/skills/pipeline-start/references/runner-capabilities.json",
  "plugins/pipeline-core/config/runner-capabilities.json",
  "plugins/pipeline-core/lib/pins/antigravity-design-phase-scripts-refused-in-draft.test.mjs",
  "plugins/pipeline-core/lib/pins/resume-hint-inspect-is-admitted-in-every-lifecycle-state.test.mjs",
  "plugins/pipeline-core/scripts/resume-hint.mjs",
  "plugins/pipeline-core/scripts/codex-isolated-critic-protected-preimage.test.mjs",
  "plugins/pipeline-core/scripts/codex-isolated-critic-protected-preimage.v1.json",
]);

test("c73-fc: the patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("c73-fc: the patch touches only the named files", () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  const outside = [...new Set(touched)].filter((path) => !ALLOWED.has(path));
  assert.deepEqual(outside, [], `files outside the named set: ${outside.join(", ")}`);
});
