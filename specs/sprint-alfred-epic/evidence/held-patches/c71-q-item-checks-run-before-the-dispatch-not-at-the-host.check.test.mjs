// SPDX-License-Identifier: SUL-1.0
// C71 Q delivery check: the held patch exists and touches only the briefed files. It does not apply the patch to the repository: the patch is the delta on top of candidate 70,
// the first C71 slices and ADRs, and every C71 slice through C71-P and C71-I2, so it applies only after those (see the notes file for the order).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const PATCH = fileURLToPath(new URL("./c71-q-item-checks-run-before-the-dispatch-not-at-the-host.patch", import.meta.url));
const ALLOWED = [
  "plugins/pipeline-core/lib/native-goldfish-host-state.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state.test.mjs",
  "plugins/pipeline-core/scripts/prepare-dispatch.mjs",
  "plugins/pipeline-core/scripts/prepare-dispatch.test.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing-support-2.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing.test.mjs",
];

test("the held patch exists and is not empty", () => {
  assert.ok(statSync(PATCH).isFile());
  assert.ok(statSync(PATCH).size > 0);
});

test("the held patch touches only the briefed files and the shared host-state implementation is among them", () => {
  const touched = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  const outside = [...new Set(touched)].filter((path) => !ALLOWED.includes(path));
  assert.deepEqual(outside, [], `files outside the briefed list: ${outside.join(", ")}`);
  assert.ok(touched.includes(ALLOWED[0]), `${ALLOWED[0]} is part of the change`);
});
