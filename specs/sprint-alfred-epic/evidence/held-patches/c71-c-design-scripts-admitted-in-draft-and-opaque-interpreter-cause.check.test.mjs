// SPDX-License-Identifier: SUL-1.0
// C71 C (W8, W14): the held patch exists, is non-empty and touches only the guard files named for this slice. It does NOT run `git apply` against the repository:
// the patch is a delta on the applied and stamped candidate 70 (see the notes file for the order).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const PATCH = fileURLToPath(new URL("./c71-c-design-scripts-admitted-in-draft-and-opaque-interpreter-cause.patch", import.meta.url));

const ALLOWED = new Set([
  "plugins/pipeline-core/lib/guard/command-catalogue.mjs",
  "plugins/pipeline-core/lib/guard/sanctioned-args-scripts.mjs",
  "plugins/pipeline-core/lib/guard/devplan-shell-lane.mjs",
  "plugins/pipeline-core/lib/guard/read-command-diagnosis.mjs",
  "plugins/pipeline-core/lib/guard/read-command-diagnosis.test.mjs",
  "plugins/pipeline-core/hooks/guard-devplan.test.mjs",
]);

function touchedFiles(text) {
  const files = new Set();
  for (const match of text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)) {
    files.add(match[1]);
    files.add(match[2]);
  }
  return files;
}

test("C71-C-1: the held patch exists and is not empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("C71-C-2: the patch touches only the files this slice may change, and carries the two behaviours", () => {
  const text = readFileSync(PATCH, "utf8");
  const files = touchedFiles(text);
  assert.ok(files.size > 0, "the patch names at least one file");
  for (const file of files) assert.ok(ALLOWED.has(file), `unexpected file in the patch: ${file}`);
  assert.ok(files.has("plugins/pipeline-core/lib/guard/read-command-diagnosis.mjs"), "W14: the opaque-interpreter cause lives in the read-command diagnosis");
  assert.ok(files.has("plugins/pipeline-core/lib/guard/command-catalogue.mjs"), "W8: the design-review-receipt --stage admission lives in the command catalogue");
  assert.match(text, /opaque to the guard/u);
  assert.match(text, /sanctionedDesignReviewReceiptArgsWithStage/u);
});
