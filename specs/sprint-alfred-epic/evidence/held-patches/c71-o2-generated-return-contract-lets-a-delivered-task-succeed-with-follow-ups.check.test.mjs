// SPDX-License-Identifier: SUL-1.0
// C71 O2 delivery check: the held patch exists and touches only the briefed files. It does not apply the patch to the repository: the patch is the delta on top of candidate 70,
// the first C71 slices and ADRs, and C71-A, B2, C, F, F2, G, H, H2, I, J, K, L, M, N and O, so it applies only after those (see the notes file for the order).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const PATCH = fileURLToPath(new URL("./c71-o2-generated-return-contract-lets-a-delivered-task-succeed-with-follow-ups.patch", import.meta.url));
const ALLOWED = [
  "plugins/pipeline-core/lib/dispatch-briefing-build.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing.test.mjs",
  "plugins/pipeline-core/lib/native-goldfish-stop-outcome.mjs",
  "plugins/pipeline-core/hooks/native-goldfish-host.mjs",
  "plugins/pipeline-core/scripts/wait-host-commit.mjs",
  "plugins/pipeline-core/scripts/wait-host-commit.test.mjs",
  "plugins/pipeline-core/lib/pins/claude-background-goldfish-is-host-committed-at-subagent-stop.test.mjs",
];

test("the held patch exists and is not empty", () => {
  assert.ok(statSync(PATCH).isFile());
  assert.ok(statSync(PATCH).size > 0);
});

test("the held patch touches only the briefed files and every one of the main four is among them", () => {
  const touched = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  const outside = [...new Set(touched)].filter((path) => !ALLOWED.includes(path));
  assert.deepEqual(outside, [], `files outside the briefed list: ${outside.join(", ")}`);
  for (const required of ALLOWED.slice(0, 4)) assert.ok(touched.includes(required), `${required} is part of the change`);
});
