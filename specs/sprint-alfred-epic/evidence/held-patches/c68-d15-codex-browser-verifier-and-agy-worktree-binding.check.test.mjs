// SPDX-License-Identifier: SUL-1.0
// Delivery check of the held patch c68-d15-codex-browser-verifier-and-agy-worktree-binding (candidate 68, bundle D15, AC-146 is the closest existing accepted criterion).
// It proves the patch exists and touches only the briefed files. It does NOT run `git apply` against the repository: the patch is a delta on the
// landed held patch c68-s7+c68-s1+c68-d1..d6+c68-d8..d13+registrations and applies only after it (see the notes). The behaviour is pinned by the cases
// the patch adds to the runtime projection, uninstall, migration, Antigravity session-dispatch and host-observed store suites.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const HERE = import.meta.dirname;
const PATCH = join(HERE, "c68-d15-codex-browser-verifier-and-agy-worktree-binding.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/runtime-projection-v3.mjs",
  "plugins/pipeline-core/lib/codex-custom-agents.mjs",
  "plugins/pipeline-core/lib/runtime-projection-v3.test.mjs",
  "plugins/pipeline-core/config/runtime-projection-v3-owned-keys.json",
  "plugins/pipeline-core/lib/project-pipeline-footprint.mjs",
  "plugins/pipeline-core/lib/project-onboarding-v3-core.mjs",
  "plugins/pipeline-core/lib/governance-scope.mjs",
  "plugins/pipeline-core/lib/runner-profile-migration-v3-support.mjs",
  "plugins/pipeline-core/lib/codex-host-layout.mjs",
  "plugins/pipeline-core/lib/guard-devplan-policy.mjs",
  "plugins/pipeline-core/lib/project-uninstall.fixture.mjs",
  "plugins/pipeline-core/lib/project-uninstall.test.mjs",
  "plugins/pipeline-core/lib/runner-profile-migration-v3.test.mjs",
  "plugins/pipeline-core/agents/browser-verifier.md",
  "plugins/pipeline-core/templates/prompts/browser-verifier.md",
  "templates/prompts/browser-verifier.md",
  "plugins/pipeline-core/lib/agy-session-dispatch.mjs",
  "plugins/pipeline-core/lib/agy-session-dispatch.test.mjs",
  "plugins/pipeline-core/lib/agy-native-goldfish.mjs",
  "plugins/pipeline-core/lib/agy-host-observed-store.mjs",
  "plugins/pipeline-core/lib/agy-host-observed-store.test.mjs",
  "plugins/pipeline-core/lib/windows-worktree-hardening.mjs",
  "plugins/pipeline-core/lib/windows-worktree-hardening.test.mjs",
  "plugins/pipeline-core/scripts/elephant-agy-implementation-dispatch.mjs",
  "plugins/pipeline-core/scripts/goldfish-antigravity-live-host.mjs",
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
