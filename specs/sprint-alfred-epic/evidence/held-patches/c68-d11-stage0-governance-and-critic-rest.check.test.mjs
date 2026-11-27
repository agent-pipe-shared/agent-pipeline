// SPDX-License-Identifier: SUL-1.0
// Delivery check of the held patch c68-d11-stage0-governance-and-critic-rest (candidate 68, bundle D11, AC-239 is the closest existing accepted criterion).
// It proves the patch exists and touches only the briefed files. It does NOT run `git apply` against the repository: the patch is a delta on the
// landed held patches c68-s7+c68-s1+c68-d1+c68-d2+c68-d3+c68-d4+c68-d5+c68-d6 and applies only after them (see the notes). The behaviour is pinned by the
// cases the patch adds to the commit-msg hook, tripwire, gitleaks, delta-round driver and finalizer suites.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const HERE = import.meta.dirname;
const PATCH = join(HERE, "c68-d11-stage0-governance-and-critic-rest.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/stage0-commit-footprint.mjs",
  "plugins/pipeline-core/lib/commit-msg-hook-install-core.mjs",
  "plugins/pipeline-core/scripts/commit-msg-hook-install.test.mjs",
  "plugins/pipeline-core/hooks/guard-el01-tripwire.test.mjs",
  "plugins/pipeline-core/lib/project-onboarding-v3.test.mjs",
  "plugins/pipeline-core/hooks/codex-pretool-guard.test.mjs",
  "plugins/pipeline-core/skills/pipeline-start/references/kickoff-design.md",
  "plugins/pipeline-core/lib/gitleaks-core.mjs",
  "plugins/pipeline-core/scripts/gitleaks-repair-ignore.mjs",
  "plugins/pipeline-core/scripts/gitleaks-repair-ignore.cli.test.mjs",
  "plugins/pipeline-core/scripts/security-adapters/gitleaks.test.mjs",
  "plugins/pipeline-core/scripts/critic-delta-round.mjs",
  "plugins/pipeline-core/scripts/critic-delta-round.test.mjs",
  "plugins/pipeline-core/skills/pipeline-start/references/implementation-continuation.md",
  "plugins/pipeline-core/scripts/session-critic-finalizer.mjs",
  "plugins/pipeline-core/scripts/session-critic-finalizer.test.mjs",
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
