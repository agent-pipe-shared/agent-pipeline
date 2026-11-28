// SPDX-License-Identifier: SUL-1.0
// Held-patch check for C70 A3 (the resume receipt reader joins the kernel read-only, AC-264): the patch exists and
// touches only the six named files. No producer or product run, and no `git apply` against the repository: the patch is a
// delta on C70 waves 1 and 2 so far and applies only after those are applied (see the notes file).
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const patch = join(import.meta.dirname, "c70-a3-resume-receipt-reader-joins-the-kernel-read-only.patch");
const ALLOWED = [
  "plugins/pipeline-core/lib/resume-hint-receipt.mjs",
  "plugins/pipeline-core/lib/resume-hint.mjs",
  "plugins/pipeline-core/lib/resume-hint.test.mjs",
  "plugins/pipeline-core/lib/pipeline-owned-files.mjs",
  "plugins/pipeline-core/lib/guard-maintenance-window-kernel-paths-b.mjs",
  "docs/guard-maintenance-window-threat-model.md",
];

test("the c70-a3 patch exists and is non-empty", () => {
  assert.equal(existsSync(patch), true);
  assert.ok(statSync(patch).size > 0);
});

test("the c70-a3 patch touches only the six named files, and every one of them", () => {
  const touched = [...readFileSync(patch, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0);
  assert.deepEqual([...new Set(touched)].filter((path) => !ALLOWED.includes(path)), []);
  assert.deepEqual([...new Set(touched)].sort(), [...ALLOWED].sort());
});
