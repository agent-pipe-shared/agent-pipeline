// SPDX-License-Identifier: SUL-1.0
/**
 * C73 G2 (criterion AC-264, closest existing accepted criterion): the held patch of this slice exists, is not empty and touches only the files the slice may change.
 * No producer or product run, and no `git apply` against the repository: the patch is a delta on the C73 integration head (c73-int2, 26d79f26d) and applies only after that
 * head is applied (see the notes file). The suites the patch changes carry the behaviour.
 */
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const PATCH = join(import.meta.dirname, "c73-g2-a-codex-wait-keeps-the-turn-open-and-sandbox-blind-state-is-named.patch");
const MAY_TOUCH = [
  "plugins/pipeline-core/hooks/proof-wait-stop-check.mjs",
  "plugins/pipeline-core/hooks/proof-wait-stop-check.test.mjs",
  "plugins/pipeline-core/lib/signed-proof-wait.mjs",
  "plugins/pipeline-core/lib/signed-proof-wait.test.mjs",
  "plugins/pipeline-core/lib/pins/three-runner-happy-path-with-two-po-approvals.test.mjs",
  "plugins/pipeline-core/hooks/codex-pretool-guard.mjs",
  "plugins/pipeline-core/hooks/codex-pretool-guard.test.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state.test.mjs",
  "plugins/pipeline-core/scripts/slice-queue.mjs",
  "plugins/pipeline-core/scripts/slice-queue.test.mjs",
  "plugins/pipeline-core/scripts/push-init.mjs",
  "plugins/pipeline-core/scripts/push-init.test.mjs",
  "plugins/pipeline-core/skills/pipeline-start/references/model-role-codex-claude.md",
];

test("the held patch exists and is not empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the held patch touches only the files the slice may change (a subset of the briefed list)", () => {
  const touched = new Set();
  for (const line of readFileSync(PATCH, "utf8").split("\n")) {
    const match = /^diff --git a\/(.+) b\/(.+)$/u.exec(line);
    if (match) { touched.add(match[1]); touched.add(match[2]); }
  }
  assert.ok(touched.size > 0, "the patch names no file");
  const outside = [...touched].filter((path) => !MAY_TOUCH.includes(path));
  assert.deepEqual(outside, [], `files outside the slice: ${outside.join(", ")}`);
});
