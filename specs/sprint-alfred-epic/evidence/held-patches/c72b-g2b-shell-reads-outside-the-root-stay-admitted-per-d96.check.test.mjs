// SPDX-License-Identifier: SUL-1.0
/**
 * C72b G2b check (AC-264 is the closest accepted criterion): the held patch exists, is non-empty and touches only the briefed files.
 * It does NOT run `git apply` on the repository: the patch is a delta on the held patch
 * c72b-g2-reads-stay-in-the-root-and-shell-refusals-are-short-and-per-shell, which must be applied first (see the notes file).
 */
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const patchPath = fileURLToPath(new URL("./c72b-g2b-shell-reads-outside-the-root-stay-admitted-per-d96.patch", import.meta.url));
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/guard/shell-grammar-core-1.mjs",
  "plugins/pipeline-core/lib/guard/shell-grammar.mjs",
  "plugins/pipeline-core/lib/guard/g23-cross-runner-passive-matrix.test.mjs",
  "plugins/pipeline-core/lib/guard/read-command-diagnosis.test.mjs",
  "plugins/pipeline-core/lib/pins/reads-stay-in-the-root-and-refusals-fit-the-shell.test.mjs",
  "plugins/pipeline-core/lib/pins/shell-reads-and-refusals-fit-the-shell.test.mjs",
]);

test("the held patch exists and is non-empty", () => {
  assert.ok(statSync(patchPath).size > 0);
});

test("the held patch touches only the briefed files", () => {
  const text = readFileSync(patchPath, "utf8");
  const touched = new Set();
  for (const match of text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)) { touched.add(match[1]); touched.add(match[2]); }
  assert.ok(touched.size > 0, "no file header found");
  for (const file of touched) assert.ok(ALLOWED.has(file), `unexpected file in patch: ${file}`);
});
