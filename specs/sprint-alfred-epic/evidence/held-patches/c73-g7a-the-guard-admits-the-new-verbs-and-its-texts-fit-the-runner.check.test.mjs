// SPDX-License-Identifier: SUL-1.0
// C73 G7a check: the held patch exists and touches only the files this slice owns. It runs no `git apply` against the repository: the patch is the delta on the applied C73 integration head e2d2cf092
// (c73-int2) and applies only after that patch; the order is stated in the notes file next to it.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const NAME = "c73-g7a-the-guard-admits-the-new-verbs-and-its-texts-fit-the-runner";
const PATCH = join(import.meta.dirname, `${NAME}.patch`);
const ALLOWED = [
  "plugins/pipeline-core/lib/guard/command-catalogue.mjs",
  "plugins/pipeline-core/lib/guard/command-catalogue-core.mjs",
  "plugins/pipeline-core/lib/guard/shell-grammar.mjs",
  "plugins/pipeline-core/lib/guard/shell-grammar-core-1.mjs",
  "plugins/pipeline-core/lib/guard/shell-grammar-core-2.mjs",
  "plugins/pipeline-core/lib/guard/grammar-denials.mjs",
  "plugins/pipeline-core/lib/guard/denial-route.mjs",
  "plugins/pipeline-core/lib/guard/po-commands.mjs",
  "plugins/pipeline-core/lib/guard/g23-read-help.test.mjs",
  "plugins/pipeline-core/lib/guard/guard-split-contract.test.mjs",
  "plugins/pipeline-core/lib/powershell-bash-guard-parity.test.mjs",
  "plugins/pipeline-core/lib/guard-maintenance-window-kernel-closure.test.mjs",
  "plugins/pipeline-core/hooks/guard-dispatch-budget.mjs",
  "plugins/pipeline-core/lib/guard/c73-guard-follow-ups.test.mjs",
];

test("C73-G7A the held patch exists and is not empty", () => {
  assert.equal(existsSync(PATCH), true, "the patch file is missing");
  assert.ok(statSync(PATCH).size > 0, "the patch file is empty");
});

test("C73-G7A the held patch touches only the files of this slice", () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names no file");
  const outside = [...new Set(touched)].filter((path) => !ALLOWED.includes(path));
  assert.deepEqual(outside, [], `files outside the slice: ${outside.join(", ")}`);
});
