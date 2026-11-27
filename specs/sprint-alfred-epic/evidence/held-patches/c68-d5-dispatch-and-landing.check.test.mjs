// SPDX-License-Identifier: SUL-1.0
// Delivery check of the held patch c68-d5-dispatch-and-landing (candidate 68, bundle D5, AC-224 is the closest existing accepted criterion).
// It proves the patch exists and touches only the briefed files. It does NOT run `git apply` against the repository: the patch is a delta on the
// landed held patches c68-s7+c68-s1+c68-d1+c68-d2+c68-d3 and applies only after them (see the notes). The behaviour is pinned by the cases the patch adds
// to the host commit admission, recovery, finalizer, waiter, briefing, prepare-dispatch, commit-flow, commit-message policy, Codex pretool guard,
// native return and pipeline-state suites.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const HERE = import.meta.dirname;
const PATCH = join(HERE, "c68-d5-dispatch-and-landing.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/agy-host-commit-admission.mjs",
  "plugins/pipeline-core/scripts/goldfish-host-commit-recover.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state-part-2.mjs",
  "plugins/pipeline-core/scripts/wait-host-commit.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-finalizer.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing-support-1.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing-support-2.mjs",
  "plugins/pipeline-core/scripts/prepare-dispatch.mjs",
  "plugins/pipeline-core/lib/goldfish-commit-command-flow.mjs",
  "plugins/pipeline-core/scripts/goldfish-commit-command-flow.mjs",
  "plugins/pipeline-core/lib/commit-message-policy.mjs",
  "plugins/pipeline-core/hooks/codex-pretool-guard.mjs",
  "plugins/pipeline-core/lib/dispatch-briefing-build.mjs",
  "plugins/pipeline-core/templates/prompts/goldfish-task.md",
  "plugins/pipeline-core/lib/native-goldfish-host-return.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-13.mjs",
  "plugins/pipeline-core/lib/agy-host-commit-admission.test.mjs",
  "plugins/pipeline-core/scripts/goldfish-host-commit-recover.test.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-finalizer.test.mjs",
  "plugins/pipeline-core/scripts/wait-host-commit.test.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing.test.mjs",
  "plugins/pipeline-core/scripts/prepare-dispatch.test.mjs",
  "plugins/pipeline-core/scripts/goldfish-commit-command-flow.test.mjs",
  "plugins/pipeline-core/lib/commit-message-policy.test.mjs",
  "plugins/pipeline-core/hooks/codex-pretool-guard.test.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-return.test.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state.test.mjs",
  "plugins/pipeline-core/scripts/pipeline-state.test.mjs",
]);

test("the held patch exists and is not empty", { timeout: 60000 }, () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the held patch touches only the briefed files", { timeout: 60000 }, () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  const outside = [...new Set(touched)].filter((path) => !ALLOWED.has(path));
  assert.deepEqual(outside, [], `files outside the briefed set: ${outside.join(", ")}`);
});
