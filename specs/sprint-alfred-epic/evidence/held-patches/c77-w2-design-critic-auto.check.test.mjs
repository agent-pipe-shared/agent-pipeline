// SPDX-License-Identifier: SUL-1.0
// Check for held patch c77-w2-design-critic-auto (GF16-12, GF16-13, GF16-20, GF16-34; AC-264).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const PATCH_NAME = "c77-w2-design-critic-auto.patch";
const NOTES_NAME = "c77-w2-design-critic-auto.notes.md";
const PATCH = resolve(here, PATCH_NAME);
const NOTES = resolve(here, NOTES_NAME);
const ROOT = resolve(here, "..", "..", "..", "..");

const ALLOWED = new Set([
  "plugins/pipeline-core/lib/critic-round.mjs",
  "plugins/pipeline-core/lib/critic-round.test.mjs",
  "plugins/pipeline-core/lib/design-size-budget.mjs",
  "plugins/pipeline-core/lib/dispatch-model-enforcement.mjs",
  "plugins/pipeline-core/lib/dispatch-model-enforcement.test.mjs",
  "plugins/pipeline-core/scripts/critic-round-cli.mjs",
  "plugins/pipeline-core/scripts/design-course-coordinator.mjs",
  "plugins/pipeline-core/scripts/design-course-coordinator.test.mjs",
  "plugins/pipeline-core/scripts/design-review-receipt.mjs",
  "plugins/pipeline-core/scripts/design-review-receipt.test.mjs",
  "plugins/pipeline-core/scripts/design-size-budget.mjs",
]);

test("the held patch and notes exist and are non-empty", () => {
  assert.ok(statSync(PATCH).isFile(), "the patch file exists");
  assert.ok(statSync(PATCH).size > 0, "the patch file is non-empty");
  assert.ok(statSync(NOTES).isFile(), "the notes file exists");
  assert.ok(statSync(NOTES).size > 0, "the notes file is non-empty");
});

test("the held patch applies to the repository HEAD (git apply --check)", () => {
  const result = spawnSync("git", ["apply", "--check", PATCH], {
    cwd: ROOT,
    encoding: "utf8",
    shell: false,
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 30_000,
  });
  assert.equal(result.status, 0, String(result.stderr));
});

test("the held patch touches only the allowed slice files and excludes prepare-dispatch.mjs", () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  const unique = [...new Set(touched)];
  assert.ok(unique.length > 0, "the patch touches at least one file");
  assert.deepEqual(unique.filter((p) => !ALLOWED.has(p)), [], "unexpected file in patch");
  assert.equal(unique.includes("plugins/pipeline-core/scripts/prepare-dispatch.mjs"), false, "prepare-dispatch.mjs is out of scope");
});
