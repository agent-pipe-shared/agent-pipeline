// SPDX-License-Identifier: SUL-1.0
// Delivery check of the held patch c68-d3-windows-onboarding (candidate 68, bundle D3, AC-274 is the closest existing accepted criterion).
// It proves the patch exists and touches only the briefed files. It does NOT run `git apply` against the repository: the patch is a delta on the
// landed held patch c68-s7+c68-s1 and applies only after it (see the notes). The behaviour is pinned by the cases the patch adds to the Windows
// readiness, native authority backend, start preflight, onboarding driver, portable-seed pin and obligations generator suites.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const HERE = import.meta.dirname;
const PATCH = join(HERE, "c68-d3-windows-onboarding.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/windows-worktree-hardening.mjs",
  "plugins/pipeline-core/lib/windows-private-state.mjs",
  "plugins/pipeline-core/lib/windows-authority-readiness.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state-part-2.mjs",
  "plugins/pipeline-core/lib/project-onboarding-v3-c34-5.mjs",
  "plugins/pipeline-core/scripts/pipeline-start-preflight.mjs",
  "plugins/pipeline-core/lib/pipeline-start-preflight-observe-core.mjs",
  "plugins/pipeline-core/scripts/onboarding-init.mjs",
  "plugins/pipeline-core/scripts/critic-packet-preflight.mjs",
  "harness/scripts/generate-agent-obligations.mjs",
  "plugins/pipeline-core/templates/prompts/agent-obligations.md",
  "plugins/pipeline-core/skills/pipeline-start/references/onboarding-recovery.md",
  "plugins/pipeline-core/skills/pipeline-start/references/model-role-antigravity.md",
  "plugins/pipeline-core/lib/windows-owned-authority-backend.mjs",
  "plugins/pipeline-core/lib/onboarding-initial-answers-state.mjs",
  "plugins/pipeline-core/scripts/codex-critic-actual-fixture.mjs",
  "plugins/pipeline-core/hooks/guard-dispatch-budget.mjs",
  "plugins/pipeline-core/lib/windows-private-state.test.mjs",
  "plugins/pipeline-core/lib/windows-authority-readiness.test.mjs",
  "plugins/pipeline-core/scripts/win-authority-readiness-and-preflight.test.mjs",
  "plugins/pipeline-core/lib/project-onboarding-v3.test.mjs",
  "plugins/pipeline-core/scripts/pipeline-start-preflight.test.mjs",
  "plugins/pipeline-core/scripts/onboarding-init.test.mjs",
  "plugins/pipeline-core/scripts/critic-packet-preflight.test.mjs",
  "plugins/pipeline-core/lib/windows-node-authority-reads.test.mjs",
  "plugins/pipeline-core/scripts/win-authority-rest.test.mjs",
  "plugins/pipeline-core/lib/onboarding-initial-answers-state.test.mjs",
  "plugins/pipeline-core/hooks/guard-dispatch-budget.test.mjs",
  "plugins/pipeline-core/lib/pins/windows-portable-seed-rolls-back-with-hidden-worktree-error.test.mjs",
  "harness/scripts/generate-agent-obligations.test.mjs",
  // The canonical generated document: the byte-equality pin (AC-2) of the generator suite and the byte-identical vendored copy (AC-2b) need
  // both copies regenerated together. It was missing from the briefed list; recorded as a deviation in the notes.
  "templates/prompts/agent-obligations.md",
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
