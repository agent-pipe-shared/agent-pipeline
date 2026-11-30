// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c73-s3-a-shown-signing-command-is-recognised-and-the-one-shot-names-every-prerequisite (C73 S3; AC-264 is the closest accepted criterion, PRD and Spec unchanged).
// The patch is a delta on the repository state PLUS the held patch c72b-x2-a-closed-feature-residual-acceptance-binds-its-own-feature-and-its-consumption-time, so this check does NOT run `git apply`
// against the repository: it asserts that the patch exists, is non-empty and touches only the briefed files. The behaviour is pinned by the cases inside the patch (signed-proof-wait.test.mjs
// C73 S3-A (1..4), finish-feature.test.mjs and push-init.test.mjs C73 S3-A cases).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const patchPath = join(here, "c73-s3-a-shown-signing-command-is-recognised-and-the-one-shot-names-every-prerequisite.patch");

const ALLOWED = new Set([
  "plugins/pipeline-core/lib/guard/po-commands.mjs",
  "plugins/pipeline-core/hooks/guard-lifecycle-ready.test.mjs",
  "plugins/pipeline-core/hooks/proof-wait-stop-check.test.mjs",
  "plugins/pipeline-core/lib/signed-proof-wait.mjs",
  "plugins/pipeline-core/lib/signed-proof-wait.test.mjs",
  "plugins/pipeline-core/scripts/proof-wait.mjs",
  "plugins/pipeline-core/scripts/finish-feature.mjs",
  "plugins/pipeline-core/scripts/finish-feature-support.mjs",
  "plugins/pipeline-core/scripts/finish-feature.test.mjs",
  "plugins/pipeline-core/lib/push-threat-model-materialize.mjs",
  "plugins/pipeline-core/scripts/push-init.test.mjs",
]);

test("the held patch exists and is not empty", () => {
  assert.ok(statSync(patchPath).isFile(), "the patch file exists");
  assert.ok(statSync(patchPath).size > 0, "the patch file is not empty");
});

test("the held patch touches only the briefed files", () => {
  const touched = [...readFileSync(patchPath, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  assert.deepEqual([...new Set(touched)].filter((path) => !ALLOWED.has(path)), [], "no file outside the briefed list is touched");
  assert.ok(touched.includes("plugins/pipeline-core/lib/guard/po-commands.mjs"), "the proof-wait guard change itself is part of the patch");
  assert.ok(touched.includes("plugins/pipeline-core/lib/signed-proof-wait.test.mjs"), "the behavioural regression cases are part of the patch");
});
