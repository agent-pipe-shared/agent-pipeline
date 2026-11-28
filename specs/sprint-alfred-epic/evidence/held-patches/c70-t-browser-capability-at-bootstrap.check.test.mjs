// SPDX-License-Identifier: SUL-1.0
// C70 T (X2, G9): the delivered held patch exists and touches only the briefed files. It does not run `git apply`
// against the repository: the patch is a delta on C70 waves 1 to 7 and the ADR-0056 T1 addendum (see the notes).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const patchPath = fileURLToPath(new URL("./c70-t-browser-capability-at-bootstrap.patch", import.meta.url));

const ALLOWED = new Set([
  "plugins/pipeline-core/lib/browser-capability-readback.mjs",
  "plugins/pipeline-core/lib/browser-capability-readback.test.mjs",
  "plugins/pipeline-core/scripts/pipeline-start-preflight.mjs",
  "plugins/pipeline-core/lib/pipeline-start-preflight-observe-core.mjs",
  "plugins/pipeline-core/scripts/pipeline-start-preflight.test.mjs",
  "plugins/pipeline-core/lib/guard-maintenance-window-kernel-paths-b.mjs",
  "docs/guard-maintenance-window-threat-model.md",
]);

test("the patch exists and is non-empty", () => {
  assert.ok(statSync(patchPath).size > 0);
});

test("the patch touches only the briefed files", () => {
  const text = readFileSync(patchPath, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  assert.deepEqual([...new Set(touched)].filter((path) => !ALLOWED.has(path)), []);
  assert.ok(touched.includes("plugins/pipeline-core/lib/browser-capability-readback.mjs"), "the new module is in the patch");
});
