// SPDX-License-Identifier: SUL-1.0
// Delivery check of the held patch c68-d8-design-intake-readiness (candidate 68, bundle D8, AC-191 is the closest existing accepted criterion).
// It proves the patch exists and touches only the briefed files. It does NOT run `git apply` against the repository: the patch is a delta on the
// landed held patches c68-s7+c68-s1+c68-d1+c68-d2+c68-d3+c68-d4+c68-d5+c68-d6 and applies only after them (see the notes). The behaviour is pinned by the cases the patch adds to the
// push-init, pipeline-state, boundary-check and fitness suites.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const HERE = import.meta.dirname;
const PATCH = join(HERE, "c68-d8-design-intake-readiness.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/pipeline-state-plan-approval-core.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-6.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-13.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-15.mjs",
  "plugins/pipeline-core/scripts/pipeline-state.test.mjs",
  "plugins/pipeline-core/lib/design-approval-binding.test.mjs",
  "plugins/pipeline-core/scripts/architecture-boundary-check.mjs",
  "plugins/pipeline-core/scripts/architecture-boundary-check.test.mjs",
  "plugins/pipeline-core/lib/project-onboarding-v3-c34-4.mjs",
  "plugins/pipeline-core/lib/push-threat-model-gate.mjs",
  "plugins/pipeline-core/lib/push-threat-model-materialize.mjs",
  "plugins/pipeline-core/scripts/push-gate-satisfiability.test.mjs",
  "plugins/pipeline-core/scripts/push-init.mjs",
  "plugins/pipeline-core/scripts/push-init.test.mjs",
  "plugins/pipeline-core/lib/guard/po-commands.mjs",
  "plugins/pipeline-core/agents/readiness-reviewer.md",
  "plugins/pipeline-core/skills/pipeline-start/references/intake-generate-design.md",
  "roles/elephant.md",
  "plugins/pipeline-core/roles/elephant.md",
  "templates/prompts/kickoff-new-project.md",
  "plugins/pipeline-core/templates/prompts/kickoff-new-project.md",
  "plugins/pipeline-core/scripts/architecture-fitness.mjs",
  "plugins/pipeline-core/lib/architecture-fitness-core.mjs",
  "plugins/pipeline-core/scripts/architecture-fitness.test.mjs",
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
