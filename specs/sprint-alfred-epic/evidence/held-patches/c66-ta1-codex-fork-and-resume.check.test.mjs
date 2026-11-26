// SPDX-License-Identifier: SUL-1.0
// C66 TA1 held-patch check: the patch exists, is non-empty and touches only the five briefed files.
// It does not run git apply against the repository: the patch is a delta on the held patch c66-int (see the notes for the order).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const PATCH = fileURLToPath(new URL("./c66-ta1-codex-fork-and-resume.patch", import.meta.url));
const ALLOWED = [
  "plugins/pipeline-core/scripts/codex-native-dispatch-prepare.mjs",
  "plugins/pipeline-core/scripts/prepare-dispatch.test.mjs",
  "plugins/pipeline-core/hooks/guard-dispatch-native-worker.test.mjs",
  "plugins/pipeline-core/scripts/resume-hint.mjs",
  "plugins/pipeline-core/scripts/resume-hint.test.mjs",
];

test("the patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the patch touches only the briefed files", () => {
  const files = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(files.length > 0, "the patch names at least one file");
  for (const file of files) assert.ok(ALLOWED.includes(file), `unexpected file in the patch: ${file}`);
  for (const file of ALLOWED) assert.ok(files.includes(file), `the patch must change ${file}`);
});
