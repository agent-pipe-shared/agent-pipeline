// Held-patch check for w339-slice-queue-wave-and-parallel-by-default.patch (AC-108).
// Plain node:test, no producer or product run, no git apply: the patch is a delta on the
// candidate 33 patch 01 (parallel-reminder texts), so it does not apply to the repository
// until that patch is applied first (see the notes). The check reads the patch text only.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const here = import.meta.dirname;
const patch = path.join(here, "w339-slice-queue-wave-and-parallel-by-default.patch");

test("the patch exists and is non-empty", () => {
  assert.ok(existsSync(patch), "patch file is missing");
  assert.ok(statSync(patch).size > 0, "patch file is empty");
});

test("the patch touches only the queue CLI, the two fan-out texts, their tests and the two references", () => {
  const files = [...readFileSync(patch, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].map((match) => {
    assert.equal(match[1], match[2], `${match[1]} is renamed`);
    return match[2];
  }).sort();
  const allowed = new Set([
    "plugins/pipeline-core/scripts/slice-queue.mjs",
    "plugins/pipeline-core/scripts/slice-queue.test.mjs",
    "plugins/pipeline-core/lib/parallel-reminder.mjs",
    "plugins/pipeline-core/lib/parallel-reminder.test.mjs",
    "plugins/pipeline-core/hooks/guard-slicing.mjs",
    "plugins/pipeline-core/hooks/guard-slicing.test.mjs",
    "plugins/pipeline-core/skills/pipeline-start/references/workflow-dispatch.md",
    "plugins/pipeline-core/skills/pipeline-start/references/implementation-continuation.md",
  ]);
  assert.ok(files.length > 0, "the patch touches no file");
  for (const file of files) assert.ok(allowed.has(file), `${file} is outside the allowed files`);
  assert.equal(new Set(files).size, files.length, "a file appears twice");
});
