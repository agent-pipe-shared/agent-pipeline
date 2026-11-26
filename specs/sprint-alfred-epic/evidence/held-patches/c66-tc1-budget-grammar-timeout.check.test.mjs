// SPDX-License-Identifier: SUL-1.0
// c66 TC1 (AC-175) delivery check: the held patch exists, is non-empty, and touches only files of the briefed write scope.
// No product run and no `git apply` against the repository: the patch is a delta on the already delivered c66-int patch chain, so it applies only
// after c66-int (see the notes file for the order). The cases of the change itself live in the patch (scripts/dispatch-briefing.test.mjs,
// lib/dispatch-budget-core.test.mjs, lib/powershell-bash-guard-parity.test.mjs).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const patchPath = fileURLToPath(new URL("./c66-tc1-budget-grammar-timeout.patch", import.meta.url));
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/dispatch-briefing-support-1.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing-support-2.mjs",
  "plugins/pipeline-core/lib/dispatch-briefing-build.mjs",
  "plugins/pipeline-core/lib/dispatch-policy.mjs",
  "plugins/pipeline-core/lib/dispatch-budget-core.mjs",
  "plugins/pipeline-core/lib/dispatch-budget-core.test.mjs",
  "plugins/pipeline-core/scripts/dispatch-budget-grant.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing.test.mjs",
  "plugins/pipeline-core/hooks/guard-dispatch-budget.test.mjs",
  "plugins/pipeline-core/lib/grammar-denials-core.mjs",
  "plugins/pipeline-core/lib/powershell-bash-guard-parity.test.mjs",
  "templates/prompts/goldfish-task.md",
  "plugins/pipeline-core/templates/prompts/goldfish-task.md",
]);
// What this delivery changes; the two other allowed files of the scope (dispatch-policy.mjs, guard-dispatch-budget.test.mjs) and the grant script
// (closed to a dispatched agent by the budget guard) are deliberately untouched, see the notes.
const DELIVERED = [
  "plugins/pipeline-core/scripts/dispatch-briefing-support-1.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing-support-2.mjs",
  "plugins/pipeline-core/lib/dispatch-briefing-build.mjs",
  "plugins/pipeline-core/lib/dispatch-budget-core.mjs",
  "plugins/pipeline-core/lib/dispatch-budget-core.test.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing.test.mjs",
  "plugins/pipeline-core/lib/grammar-denials-core.mjs",
  "plugins/pipeline-core/lib/powershell-bash-guard-parity.test.mjs",
  "templates/prompts/goldfish-task.md",
  "plugins/pipeline-core/templates/prompts/goldfish-task.md",
];

test("the c66 TC1 patch exists and is a non-empty regular file", () => {
  const info = statSync(patchPath);
  assert.equal(info.isFile(), true);
  assert.ok(info.size > 0);
});

test("the c66 TC1 patch touches only files of its write scope and carries every delivered file", () => {
  const text = readFileSync(patchPath, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  for (const path of touched) assert.ok(ALLOWED.has(path), `outside the write scope: ${path}`);
  for (const path of DELIVERED) assert.ok(touched.includes(path), `a delivered file is missing from the patch: ${path}`);
});
