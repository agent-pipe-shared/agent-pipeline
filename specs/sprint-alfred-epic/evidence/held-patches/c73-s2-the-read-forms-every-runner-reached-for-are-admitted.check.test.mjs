// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c73-s2-the-read-forms-every-runner-reached-for-are-admitted (C73 S2; AC-264 is the closest accepted criterion, PRD and Spec unchanged).
// The patch is a delta on the repository state PLUS the held patch c72b-x2-a-closed-feature-residual-acceptance-binds-its-own-feature-and-its-consumption-time, so this check does NOT run `git apply`
// against the repository: it asserts that the patch exists, is non-empty and touches only the briefed files. The behaviour is pinned by the cases inside the patch (read-command-diagnosis.test.mjs
// RCD34..RCD38 and the C73 S2 cases of g23-read-help.test.mjs and of the git grep pin).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const patchPath = join(here, "c73-s2-the-read-forms-every-runner-reached-for-are-admitted.patch");

const ALLOWED = new Set([
  "plugins/pipeline-core/lib/guard/shell-grammar.mjs",
  "plugins/pipeline-core/lib/guard/shell-grammar-core-1.mjs",
  "plugins/pipeline-core/lib/guard/shell-grammar-core-2.mjs",
  "plugins/pipeline-core/lib/guard/read-command-diagnosis.mjs",
  "plugins/pipeline-core/lib/guard/read-scope.mjs",
  "plugins/pipeline-core/lib/guard/command-catalogue.mjs",
  "plugins/pipeline-core/lib/git-cmd-core.mjs",
  "plugins/pipeline-core/lib/guard/read-command-diagnosis.test.mjs",
  "plugins/pipeline-core/lib/guard/find-or-operator-read.test.mjs",
  "plugins/pipeline-core/lib/guard/read-option-operands.test.mjs",
  "plugins/pipeline-core/lib/guard/g23-read-help.test.mjs",
  "plugins/pipeline-core/lib/pins/guard-push-refuses-a-read-only-git-grep-no-index-as-ambiguous-push-target.test.mjs",
]);

test("the held patch exists and is not empty", () => {
  assert.ok(statSync(patchPath).isFile(), "the patch file exists");
  assert.ok(statSync(patchPath).size > 0, "the patch file is not empty");
});

test("the held patch touches only the briefed files", () => {
  const touched = [...readFileSync(patchPath, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  assert.deepEqual([...new Set(touched)].filter((path) => !ALLOWED.has(path)), [], "no file outside the briefed list is touched");
  assert.ok(touched.includes("plugins/pipeline-core/lib/guard/read-scope.mjs"), "the own-session-directory read root is part of the patch");
  assert.ok(touched.includes("plugins/pipeline-core/lib/guard/read-command-diagnosis.test.mjs"), "the behavioural regression cases are part of the patch");
});
