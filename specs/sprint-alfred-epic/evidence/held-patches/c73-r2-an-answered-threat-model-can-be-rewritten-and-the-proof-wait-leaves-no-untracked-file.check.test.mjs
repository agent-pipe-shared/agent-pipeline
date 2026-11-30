// SPDX-License-Identifier: SUL-1.0
// C73 R2 delivery check (AC-264 is the closest existing accepted criterion; PRD and Spec unchanged): the held patch exists and touches only the briefed files.
// It never runs `git apply`: the patch is a delta on top of the held patch c73-s3-a-shown-signing-command-is-recognised-and-the-one-shot-names-every-prerequisite.
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const PATCH = fileURLToPath(new URL("./c73-r2-an-answered-threat-model-can-be-rewritten-and-the-proof-wait-leaves-no-untracked-file.patch", import.meta.url));
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/pipeline-state-c34-15.mjs",
  "plugins/pipeline-core/scripts/pipeline-state.test.mjs",
  "plugins/pipeline-core/scripts/push-init.test.mjs",
  "plugins/pipeline-core/lib/guard/sanctioned-args-scripts.mjs",
  "plugins/pipeline-core/lib/push-threat-model-materialize.mjs",
  "plugins/pipeline-core/hooks/proof-wait-stop-check.mjs",
  "plugins/pipeline-core/hooks/proof-wait-stop-check.test.mjs",
  "plugins/pipeline-core/lib/guard/po-commands.mjs",
  "plugins/pipeline-core/hooks/antigravity-stop-hook.mjs",
]);

test("C73 R2: the held patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("C73 R2: the held patch touches only the briefed files and carries the delivered behaviour", () => {
  const text = readFileSync(PATCH, "utf8");
  const files = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(files.length > 0, "the patch holds at least one file diff");
  for (const file of files) assert.ok(ALLOWED.has(file), `${file} is inside the briefed scope`);
  assert.ok(text.includes("--rewrite-answers"), "the typed rewrite flag is in the patch");
  assert.ok(text.includes("pushThreatModelAnswerPrivateIdentifier"), "the refusal names the private-identifier rule");
  assert.ok(text.includes("pendingProofs"), "the stop check removes its marker once nothing is pending");
});
