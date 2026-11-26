// Check for the held patch c66-th-security-paths-and-verdict.patch (C66 TH). The patch is a delta on top of
// the c66-int chain, so it is NOT applied to the repository here; the checks read the patch text only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

const PATCH = fileURLToPath(new URL("./c66-th-security-paths-and-verdict.patch", import.meta.url));
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/security-scan.mjs",
  "plugins/pipeline-core/scripts/security-scan-cli-support.mjs",
  "plugins/pipeline-core/lib/security-close-status.mjs",
  "plugins/pipeline-core/scripts/security-scan.test.mjs",
  "plugins/pipeline-core/lib/security-scanner-diagnostics.test.mjs",
]);

test("the patch exists and is non-empty", () => {
  assert.ok(existsSync(PATCH), "patch file missing");
  assert.ok(statSync(PATCH).size > 0, "patch file empty");
});

test("the patch touches only the briefed files", () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(touched.length > 0, "no file diff in the patch");
  const outside = [...new Set(touched)].filter((p) => !ALLOWED.has(p));
  assert.deepEqual(outside, []);
});
