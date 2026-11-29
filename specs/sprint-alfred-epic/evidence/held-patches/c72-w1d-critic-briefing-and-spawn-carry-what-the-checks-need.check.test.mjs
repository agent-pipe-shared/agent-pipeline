// SPDX-License-Identifier: SUL-1.0
// C72 W1-D held patch check: the patch exists, applies to the repository root, and touches only the files of its slice.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";

const HERE = import.meta.dirname;
const ROOT = resolve(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "c72-w1d-critic-briefing-and-spawn-carry-what-the-checks-need.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/critic-dispatch-preflight.mjs", "plugins/pipeline-core/scripts/critic-dispatch-preflight.test.mjs",
  "plugins/pipeline-core/scripts/critic-round-cli.mjs",
  "plugins/pipeline-core/lib/critic-briefing-build.mjs", "plugins/pipeline-core/lib/critic-briefing-build.test.mjs",
  "templates/prompts/critic-review.md", "plugins/pipeline-core/templates/prompts/critic-review.md",
  "plugins/pipeline-core/agents/critic.md", "plugins/pipeline-core/agents/critic-high-risk.md",
  "plugins/pipeline-core/skills/critic-review/SKILL.md",
  "plugins/pipeline-core/lib/dispatch-authorship-verify-core.mjs",
  "plugins/pipeline-core/scripts/dispatch-authorship-verify.mjs", "plugins/pipeline-core/scripts/dispatch-authorship-verify.test.mjs",
  "plugins/pipeline-core/lib/pins/critic-briefing-commands-are-admitted.test.mjs",
]);

test("the patch exists and is not empty", () => {
  assert.ok(existsSync(PATCH), "the patch file exists");
  assert.ok(statSync(PATCH).size > 0, "the patch file is not empty");
});

test("git apply --check of the patch against the repository root exits 0", () => {
  const run = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" });
  assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
});

test("the patch touches only the files of the slice", () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = new Set([...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]));
  assert.ok(touched.size > 0, "the patch names at least one file");
  const outside = [...touched].filter((path) => !ALLOWED.has(path));
  assert.deepEqual(outside, [], `files outside the slice: ${outside.join(", ")}`);
});
