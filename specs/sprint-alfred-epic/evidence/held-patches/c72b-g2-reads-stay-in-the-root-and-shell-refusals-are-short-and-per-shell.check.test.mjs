// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c72b-g2-reads-stay-in-the-root-and-shell-refusals-are-short-and-per-shell (C72b G2; AC-264 is the closest accepted criterion).
// The patch is a delta on candidate 72 applied plus the C72b guard-run fix, so this check does NOT run `git apply` against the repository: it asserts that the patch exists,
// is non-empty and touches only the briefed files. The behaviour is pinned by plugins/pipeline-core/lib/pins/reads-stay-in-the-root-and-refusals-fit-the-shell.test.mjs inside the patch.
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const patchPath = join(here, "c72b-g2-reads-stay-in-the-root-and-shell-refusals-are-short-and-per-shell.patch");

const ALLOWED = new Set([
  "plugins/pipeline-core/lib/passive-read-policy.mjs",
  "plugins/pipeline-core/lib/passive-read-policy.test.mjs",
  "plugins/pipeline-core/lib/guard/shell-grammar.mjs",
  "plugins/pipeline-core/lib/guard/shell-grammar-core-1.mjs",
  "plugins/pipeline-core/lib/guard/read-scope.mjs",
  "plugins/pipeline-core/lib/guard/powershell-dialect.mjs",
  "plugins/pipeline-core/lib/guard/read-command-diagnosis.mjs",
  "plugins/pipeline-core/lib/guard/read-command-diagnosis.test.mjs",
  "plugins/pipeline-core/lib/guard/grammar-denials.mjs",
  "plugins/pipeline-core/lib/guard/g23-cross-runner-passive-matrix.test.mjs",
  "plugins/pipeline-core/lib/pins/powershell-cmdlets-follow-the-posix-lanes.test.mjs",
  "plugins/pipeline-core/lib/pins/reads-stay-in-the-root-and-refusals-fit-the-shell.test.mjs",
]);

test("the held patch exists and is not empty", () => {
  assert.ok(statSync(patchPath).isFile(), "the patch file exists");
  assert.ok(statSync(patchPath).size > 0, "the patch file is not empty");
});

test("the held patch touches only the briefed files", () => {
  const touched = [...readFileSync(patchPath, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  assert.deepEqual([...new Set(touched)].filter((path) => !ALLOWED.has(path)), [], "no file outside the briefed list is touched");
  assert.ok(touched.includes("plugins/pipeline-core/lib/pins/reads-stay-in-the-root-and-refusals-fit-the-shell.test.mjs"), "the new pin file is part of the patch");
});
