// SPDX-License-Identifier: SUL-1.0
// C66 G1B check: the held patch exists and touches only the eight files of the briefed scope. It does not run `git apply` against the repository:
// the patch is a delta on the held patch c66b (see the notes file for the required apply order).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const patchPath = fileURLToPath(new URL("./c66-g1b-guard-fixes.patch", import.meta.url));
const ALLOWED = new Set([
  "plugins/pipeline-core/hooks/git-dangerous-policy.mjs",
  "plugins/pipeline-core/hooks/guard-git.test.mjs",
  "guardrails/git.md",
  "plugins/pipeline-core/guardrails/git.md",
  "plugins/pipeline-core/lib/guard/po-commands.mjs",
  "plugins/pipeline-core/lib/pins/three-runner-happy-path-with-two-po-approvals.test.mjs",
  "plugins/pipeline-core/lib/guard/powershell-dialect.mjs",
  "plugins/pipeline-core/lib/guard/g23-read-help.test.mjs",
]);

test("c66-g1b: the patch exists and is non-empty", () => {
  assert.ok(statSync(patchPath).size > 0);
});

test("c66-g1b: the patch touches only the briefed files", () => {
  const text = readFileSync(patchPath, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch carries at least one file diff");
  assert.deepEqual([...new Set(touched)].filter((path) => !ALLOWED.has(path)), [], "no file outside the briefed scope");
  // g23-read-help.test.mjs is in scope but deliberately untouched: its case count and assertion count are pinned by harness files outside the scope.
  for (const path of ALLOWED) if (!path.endsWith("g23-read-help.test.mjs")) assert.ok(touched.includes(path), `${path} is part of the patch`);
});
