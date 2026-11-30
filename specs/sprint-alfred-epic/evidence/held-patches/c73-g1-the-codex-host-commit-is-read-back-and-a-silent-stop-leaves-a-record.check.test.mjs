// SPDX-License-Identifier: SUL-1.0
/**
 * C73 G1 (criterion AC-264, closest existing accepted criterion): the held patch of this slice exists and touches only the files the slice owns.
 * It does NOT run `git apply` against the repository: the patch is a delta on top of the integration clone head 26d79f26d (the c73-int2 patch),
 * so it applies only after that patch is applied. No producer or product run: the suites the patch changes carry the behaviour.
 */
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const PATCH = join(import.meta.dirname, "c73-g1-the-codex-host-commit-is-read-back-and-a-silent-stop-leaves-a-record.patch");
const OWNED = [
  "plugins/pipeline-core/scripts/wait-host-commit.mjs",
  "plugins/pipeline-core/scripts/wait-host-commit.test.mjs",
  "plugins/pipeline-core/hooks/native-goldfish-host.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-finalizer.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-finalizer.test.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-finalizer-regression.test.mjs",
  "plugins/pipeline-core/lib/native-goldfish-stop-outcome.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-stop-pair.test.mjs",
  "plugins/pipeline-core/scripts/goldfish-host-commit-recover.mjs",
  "plugins/pipeline-core/scripts/goldfish-host-commit-recover.test.mjs",
  "plugins/pipeline-core/lib/pipeline-start-preflight-core.mjs",
  "plugins/pipeline-core/scripts/pipeline-start-preflight.test.mjs",
  "plugins/pipeline-core/scripts/model-role-bootstrap.mjs",
  "plugins/pipeline-core/scripts/model-role-bootstrap.test.mjs",
  "plugins/pipeline-core/lib/pins/model-role-confirmation-prompt-obscures-required-digest.test.mjs",
  "plugins/pipeline-core/lib/architecture-decision-continuity.mjs",
  "plugins/pipeline-core/lib/architecture-decision-continuity.test.mjs",
];

test("the held patch exists and is not empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the held patch touches only the files the slice owns", () => {
  const touched = new Set();
  for (const line of readFileSync(PATCH, "utf8").split("\n")) {
    const match = /^diff --git a\/(.+) b\/(.+)$/u.exec(line);
    if (match) { touched.add(match[1]); touched.add(match[2]); }
  }
  assert.ok(touched.size > 0, "the patch names no file");
  const outside = [...touched].filter((path) => !OWNED.includes(path));
  assert.deepEqual(outside, [], `files outside the slice: ${outside.join(", ")}`);
});
