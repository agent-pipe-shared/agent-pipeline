// SPDX-License-Identifier: SUL-1.0
// C74 W8 (AC-264): the held patch splits critical-action-authorization.test.mjs under the file-size bound.
// Plain node:test file; it reads the patch text only (the patch is a delta on c74-int head f6c37c541, so it is not applied here).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const PATCH = join(dirname(fileURLToPath(import.meta.url)), "c74-w8-split-the-critical-action-authorization-suite-under-the-size-bound.patch");
const OLD = "plugins/pipeline-core/lib/critical-action-authorization.test.mjs";
const NEW_TESTS = [
  "plugins/pipeline-core/lib/critical-action-authorization.closed-feature.test.mjs",
  "plugins/pipeline-core/lib/critical-action-authorization.deploy-residual.test.mjs",
  "plugins/pipeline-core/lib/critical-action-authorization.push.test.mjs",
];
const ALLOWED = new Set([
  OLD,
  ...NEW_TESTS,
  "plugins/pipeline-core/lib/critical-action-authorization.fixtures.mjs",
  "harness/scripts/verify.mjs",
  "harness/scripts/check-verify-case-completion.test.mjs",
  "harness/config/verify-case-completion.v1.json",
  // derived registration files that must follow the Verify registration (inventory, its reader mirror, manifest and pin)
  "docs/product-capability-inventory.json",
  "plugins/pipeline-core/reader-inputs/product-capability-inventory.json",
  "plugins/pipeline-core/reader-inputs/manifest.json",
  "plugins/pipeline-core/lib/doc-reader-documentation-snapshot.mjs",
]);

test("C74W8-1 the patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

const text = () => readFileSync(PATCH, "utf8");

test("C74W8-2 the patch touches only the split suite, its helper, the registration rows and the derived registration files", () => {
  const files = [...text().matchAll(/^diff --git a\/(\S+) b\/\S+$/gmu)].map((m) => m[1]);
  assert.ok(files.length > 0);
  for (const file of files) assert.ok(ALLOWED.has(file), `unexpected file in the patch: ${file}`);
  for (const file of [OLD, ...NEW_TESTS, "harness/scripts/verify.mjs", "harness/config/verify-case-completion.v1.json"]) {
    assert.ok(files.includes(file), `expected file missing from the patch: ${file}`);
  }
});

test("C74W8-3 every case moves exactly once: removed case lines equal added case lines, and the old file is removed", () => {
  const body = text();
  const removed = (body.match(/^-  check\("/gmu) ?? []).length;
  const added = (body.match(/^\+  check\("/gmu) ?? []).length;
  assert.equal(removed, 83);
  assert.equal(added, 83);
  assert.match(body, new RegExp(`^diff --git a/${OLD.replaceAll(".", "\\.")} b/${OLD.replaceAll(".", "\\.")}\\ndeleted file mode`, "mu"));
});
