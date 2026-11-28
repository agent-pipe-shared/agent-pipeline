// Check for the held patch c69-r2a (ADR-0001..0045 reconciliation review, AC-175).
// The patch is a delta on the applied c69 patch, so it is NOT applied to the repository here.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const patchPath = join(here, "c69-r2a-adr-reconciliation-review-0001-0045.patch");
const ALLOWED = ["specs/sprint-alfred-epic/plans/c69/adr-reconciliation-review-0001-0045.md"];

test("the patch exists and is non-empty", () => {
  assert.ok(existsSync(patchPath), "patch file is missing");
  assert.ok(statSync(patchPath).size > 0, "patch file is empty");
});

test("the patch touches only the review file", () => {
  const text = readFileSync(patchPath, "utf8");
  const files = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gm)].flatMap((m) => [m[1], m[2]]);
  assert.ok(files.length > 0, "no file in the patch");
  for (const f of files) assert.ok(ALLOWED.includes(f), `unexpected file in patch: ${f}`);
});
