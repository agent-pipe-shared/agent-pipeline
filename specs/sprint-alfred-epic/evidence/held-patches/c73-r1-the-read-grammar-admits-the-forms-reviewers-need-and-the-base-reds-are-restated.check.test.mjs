// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c73-r1-the-read-grammar-admits-the-forms-reviewers-need-and-the-base-reds-are-restated (C73 R1; AC-264 is the closest accepted criterion, PRD and Spec unchanged).
// The patch is a delta on the repository state PLUS the held patch c73-s2-the-read-forms-every-runner-reached-for-are-admitted (itself a delta on c72b-x2-...), so this check does NOT run
// `git apply` against the repository: it asserts that the patch exists, is non-empty and touches only the briefed files. The behaviour is pinned by the cases inside the patch
// (read-command-diagnosis.test.mjs RCD36 restated and RCD39..RCD41, read-option-operands.test.mjs ROPT021 flipped and ROPT022, the restated G23C001 and OBLIGROUTE-1, and the cases of the
// push, Codex and Antigravity suites).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const patchPath = join(here, "c73-r1-the-read-grammar-admits-the-forms-reviewers-need-and-the-base-reds-are-restated.patch");

const ALLOWED = new Set([
  "plugins/pipeline-core/lib/guard-command-grammar-core.mjs",
  "plugins/pipeline-core/lib/guard/shell-grammar.mjs",
  "plugins/pipeline-core/lib/guard/shell-grammar-core-1.mjs",
  "plugins/pipeline-core/lib/guard/read-command-diagnosis.mjs",
  "plugins/pipeline-core/lib/guard/read-command-diagnosis.test.mjs",
  "plugins/pipeline-core/lib/guard/read-option-operands.test.mjs",
  "plugins/pipeline-core/lib/guard/g23-read-help.test.mjs",
  "plugins/pipeline-core/lib/guard/lifecycle-gate.mjs",
  "plugins/pipeline-core/lib/guard/denial-route.mjs",
  "plugins/pipeline-core/hooks/guard-lifecycle-ready.test.mjs",
  "plugins/pipeline-core/hooks/guard-push.mjs",
  "plugins/pipeline-core/hooks/guard-push-part-1.mjs",
  "plugins/pipeline-core/hooks/guard-push-part-2.mjs",
  "plugins/pipeline-core/hooks/guard-push-part-3.mjs",
  "plugins/pipeline-core/hooks/guard-push.test.mjs",
  "plugins/pipeline-core/hooks/guard-push-read-search.test.mjs",
  "plugins/pipeline-core/hooks/codex-pretool-guard.mjs",
  "plugins/pipeline-core/hooks/codex-pretool-guard.test.mjs",
  "plugins/pipeline-core/hooks/antigravity-pretool-guard.mjs",
  "plugins/pipeline-core/hooks/antigravity-pretool-guard.test.mjs",
]);

test("the held patch exists and is not empty", () => {
  assert.ok(statSync(patchPath).isFile(), "the patch file exists");
  assert.ok(statSync(patchPath).size > 0, "the patch file is not empty");
});

test("the held patch touches only the briefed files", () => {
  const touched = [...readFileSync(patchPath, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  assert.deepEqual([...new Set(touched)].filter((path) => !ALLOWED.has(path)), [], "no file outside the briefed list is touched");
  assert.ok(touched.includes("plugins/pipeline-core/lib/guard-command-grammar-core.mjs"), "the rg flag table change is part of the patch");
  assert.ok(touched.includes("plugins/pipeline-core/lib/guard/shell-grammar-core-1.mjs"), "the blob-hash pipeline shape is part of the patch");
  assert.ok(touched.includes("plugins/pipeline-core/lib/guard/read-command-diagnosis.test.mjs"), "the behavioural regression cases are part of the patch");
});
