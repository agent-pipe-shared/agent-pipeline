// SPDX-License-Identifier: SUL-1.0
// C67 TI2 (AC-175): the held patch exists and touches only the files its delivery names. It is a delta on the held patch
// c67-ts2-signing-command-ends-the-turn (same file signed-proof-wait.mjs), so it is not applied to the repository here.
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const PATCH = join(import.meta.dirname, "c67-ti2-open-decisions-and-commit-notice.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/signed-proof-wait.mjs",
  "plugins/pipeline-core/scripts/proof-wait.mjs",
  "plugins/pipeline-core/scripts/po-human-approval.test.mjs",
  "plugins/pipeline-core/scripts/register-feature-package.mjs",
  "plugins/pipeline-core/scripts/register-feature-package-readback.test.mjs",
  "plugins/pipeline-core/scripts/commit-pipeline-owned.mjs",
]);

test("C67 TI2: the held patch exists and is not empty", () => {
  assert.equal(existsSync(PATCH), true, "the patch file exists");
  assert.ok(statSync(PATCH).size > 0, "the patch file is not empty");
});

test("C67 TI2: the held patch touches only the named files", () => {
  const touched = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch carries at least one file");
  for (const path of touched) assert.ok(ALLOWED.has(path), `${path} is outside the delivery's file list`);
  assert.ok(touched.includes("plugins/pipeline-core/lib/signed-proof-wait.mjs"), "the reader change is in the patch");
  assert.ok(touched.includes("plugins/pipeline-core/scripts/register-feature-package.mjs"), "the --commit notice change is in the patch");
});
