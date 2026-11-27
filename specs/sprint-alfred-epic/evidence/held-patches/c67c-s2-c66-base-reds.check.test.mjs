// SPDX-License-Identifier: SUL-1.0
// C67C S2: the held patch for the six C66 base-red suites applies to the repository and touches only the briefed files.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";

const HERE = import.meta.dirname;
const REPO_ROOT = resolve(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "c67c-s2-c66-base-reds.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/skills/pipeline-start/SKILL.md",
  "plugins/pipeline-core/skills/pipeline-start/references/onboarding-recovery.md",
  "plugins/pipeline-core/skills/pipeline-start/references/freshness.md",
  "plugins/pipeline-core/skills/pipeline-start/references/push-approval.md",
  "plugins/pipeline-core/skills/pipeline-start/references/resume-hint.md",
  "plugins/pipeline-core/skills/pipeline-start/references/kickoff-design.md",
  "plugins/pipeline-core/skills/pipeline-start/references/architecture-orientation.md",
  "plugins/pipeline-core/lib/pins/start-skill-fits-the-reattach-window.test.mjs",
  "plugins/pipeline-core/lib/pins/denial-names-a-diagnosis-it-refuses.test.mjs",
  "plugins/pipeline-core/hooks/post-compact-reground.mjs",
  "plugins/pipeline-core/lib/pins/codex-bootstrap-in-the-typed-next-action.test.mjs",
  "plugins/pipeline-core/scripts/design-course-coordinator.mjs",
  "plugins/pipeline-core/docs/push-release-flow.md",
  "plugins/pipeline-core/docs/adr/0064-release-preflight-consent-reuses-the-uniform-approval-ceremony.md",
  "plugins/pipeline-core/scripts/codex-isolated-critic-protected-preimage.test.mjs",
  "harness/scripts/check-verify-case-completion.test.mjs",
]);

test("the patch exists and is non-empty", () => {
  assert.ok(existsSync(PATCH), "patch file missing");
  assert.ok(statSync(PATCH).size > 0, "patch file is empty");
});

test("git apply --check of the patch against the repository root exits 0", () => {
  const result = spawnSync("git", ["apply", "--check", PATCH], { cwd: REPO_ROOT, encoding: "utf8", shell: false });
  assert.equal(result.status, 0, result.stderr);
});

test("the patch touches only the briefed files", () => {
  const touched = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(touched.length > 0, "no file in the patch");
  for (const path of touched) assert.ok(ALLOWED.has(path), `patch touches a file outside the brief: ${path}`);
});
