// SPDX-License-Identifier: SUL-1.0
// Delivery check of the held patch c68-d9-roles-browser-verifier-test-first-worktree (candidate 68, bundle D9, AC-146 is the closest existing accepted criterion).
// It proves the patch exists and touches only the briefed files. It does NOT run `git apply` against the repository: the patch is a delta on the
// landed held patch c68-s7+c68-s1+c68-d1+c68-d2+c68-d3+c68-d4+c68-d5+c68-d6 and applies only after it (see the notes). The behaviour is pinned by the cases
// the patch adds to the dispatch policy, dispatch hook, briefing, host finalizer and Windows worktree hardening suites.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const HERE = import.meta.dirname;
const PATCH = join(HERE, "c68-d9-roles-browser-verifier-test-first-worktree.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/agents/browser-verifier.md",
  "plugins/pipeline-core/templates/prompts/browser-verifier.md",
  "templates/prompts/browser-verifier.md",
  "plugins/pipeline-core/hooks/guard-dispatch.mjs",
  "plugins/pipeline-core/hooks/guard-dispatch-host-support.mjs",
  "plugins/pipeline-core/hooks/guard-dispatch.test.mjs",
  "plugins/pipeline-core/hooks/guard-dispatch-model.test.mjs",
  "plugins/pipeline-core/lib/dispatch-policy.mjs",
  "plugins/pipeline-core/lib/dispatch-policy.test.mjs",
  "plugins/pipeline-core/lib/dispatch-model-enforcement.mjs",
  "plugins/pipeline-core/lib/antigravity-native-dispatch-coordinator.mjs",
  "plugins/pipeline-core/lib/runtime-projection-v3.mjs",
  "plugins/pipeline-core/hooks/antigravity-pretool-guard.test.mjs",
  "plugins/pipeline-core/skills/pipeline-start/references/antigravity-native-dispatch.md",
  "plugins/pipeline-core/skills/pipeline-start/references/happy-path.md",
  "plugins/pipeline-core/lib/dispatch-briefing-build.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing.test.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-finalizer.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-finalizer.test.mjs",
  "plugins/pipeline-core/skills/critic-review/references/critic-protocol.md",
  "plugins/pipeline-core/lib/agy-session-dispatch.mjs",
  "plugins/pipeline-core/lib/agy-native-goldfish.mjs",
  "plugins/pipeline-core/lib/windows-worktree-hardening.mjs",
  "plugins/pipeline-core/lib/windows-worktree-hardening.test.mjs",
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
