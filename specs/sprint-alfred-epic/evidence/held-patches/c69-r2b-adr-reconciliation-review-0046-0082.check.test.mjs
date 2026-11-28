// Held patch check for C69 R2B: the review of ADR-0046 to ADR-0082.
// Plain node:test, no producer or product run. The patch is a delta on the C69 integration
// chain, so this check does not run git apply against the repository; it reads the patch text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const patchPath = join(here, "c69-r2b-adr-reconciliation-review-0046-0082.patch");
const ALLOWED = ["specs/sprint-alfred-epic/plans/c69/adr-reconciliation-review-0046-0082.md"];

test("the patch exists and is non-empty", () => {
  const stat = statSync(patchPath);
  assert.ok(stat.isFile(), "patch is a regular file");
  assert.ok(stat.size > 0, "patch is not empty");
});

test("the patch touches only the review file", () => {
  const text = readFileSync(patchPath, "utf8");
  const files = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gm)].flatMap((m) => [m[1], m[2]]);
  assert.ok(files.length > 0, "patch names at least one file");
  assert.deepEqual([...new Set(files)].sort(), [...ALLOWED].sort());
});
