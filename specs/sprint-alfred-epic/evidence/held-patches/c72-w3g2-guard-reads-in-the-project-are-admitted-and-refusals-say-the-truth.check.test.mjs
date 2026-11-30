// SPDX-License-Identifier: SUL-1.0
// C72 W3-G2 (criterion AC-264): the held patch exists, is non-empty and touches only the files of its write scope. It does not run `git apply`:
// the patch is a delta on the C72 wave-1 chain plus every wave-2 slice, so it applies only after those (the order is stated in the notes file).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";

const PATCH = fileURLToPath(new URL("./c72-w3g2-guard-reads-in-the-project-are-admitted-and-refusals-say-the-truth.patch", import.meta.url));
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/guard/read-scope.mjs",
  "plugins/pipeline-core/lib/guard/read-command-diagnosis.mjs",
  "plugins/pipeline-core/lib/guard/shell-grammar.mjs",
  "plugins/pipeline-core/lib/guard/shell-grammar-core-1.mjs",
  "plugins/pipeline-core/lib/guard/shell-grammar-core-2.mjs",
  "plugins/pipeline-core/lib/guard/write-scope.mjs",
  "plugins/pipeline-core/lib/guard/po-commands.mjs",
  "plugins/pipeline-core/lib/guard/gate-strength-lane.mjs",
  "plugins/pipeline-core/lib/protected-test-paths.mjs",
  "plugins/pipeline-core/lib/guard/scratch-script-write-scan.test.mjs",
  "plugins/pipeline-core/hooks/codex-pretool-guard.mjs",
  "plugins/pipeline-core/hooks/antigravity-pretool-guard.mjs",
  "plugins/pipeline-core/hooks/codex-pretool-guard.test.mjs",
  "plugins/pipeline-core/hooks/antigravity-pretool-guard.test.mjs",
  "plugins/pipeline-core/hooks/pretool-guard-table.mjs",
  "plugins/pipeline-core/lib/guard-run.mjs",
  "plugins/pipeline-core/lib/guard/evaluate.mjs",
  "plugins/pipeline-core/lib/guard/powershell-dialect.mjs",
  "plugins/pipeline-core/lib/guard/scratch-script-write-scan.mjs",
  "plugins/pipeline-core/lib/guard/denial-route.mjs",
  "plugins/pipeline-core/lib/guard/lifecycle-gate.mjs",
  "plugins/pipeline-core/lib/grammar-denials-core.mjs",
  "plugins/pipeline-core/hooks/guard-lifecycle-ready.test.mjs",
  "plugins/pipeline-core/lib/pins/read-only-git-c-on-another-repository-is-not-a-mutation.test.mjs",
  "plugins/pipeline-core/lib/pins/in-project-searches-with-file-filters-are-admitted.test.mjs",
]);

test("C72-G2 the held patch exists and is not empty", () => {
  const bytes = readFileSync(PATCH);
  assert.ok(bytes.length > 0, "the patch is empty");
  assert.match(bytes.toString("utf8"), /^diff --git /mu);
});

test("C72-G2 the held patch touches only the files of its write scope", () => {
  const touched = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0);
  const outside = [...new Set(touched)].filter((path) => !ALLOWED.has(path));
  assert.deepEqual(outside, [], `the patch touches files outside its scope: ${outside.join(", ")}`);
});

test("C72-G2 the patch carries the C49 and C30 decisions and their cases", () => {
  const text = readFileSync(PATCH, "utf8");
  for (const path of ["plugins/pipeline-core/lib/guard/read-command-diagnosis.mjs", "plugins/pipeline-core/lib/guard/po-commands.mjs",
    "plugins/pipeline-core/lib/pins/in-project-searches-with-file-filters-are-admitted.test.mjs"]) {
    assert.ok(text.includes(`diff --git a/${path} b/${path}`), `${path} is not in the patch`);
  }
  assert.match(text, /^\+test\("C49-2 /mu);
  assert.match(text, /^\+test\("G2034-6 /mu);
});
