// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c73-s4a-dispatch-preparation-names-every-gap-at-once-and-the-exact-spawn (C73 S4a; AC-264 is the closest accepted criterion, PRD and Spec unchanged).
// The patch is a delta on the applied C72b repository state (ad02876ef). It asserts that the patch exists, is non-empty, applies to the repository root with `git apply --check`
// (no producer or product run) and touches only the briefed files. The behaviour is pinned by the cases inside the patch (prepare-dispatch.test.mjs, module-slice-proposal.test.mjs,
// antigravity-native-dispatch-prepare.test.mjs, guard-dispatch-native-worker.test.mjs GDW05b, dispatch-briefing.test.mjs).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(here, "..", "..", "..", "..");
const patchPath = join(here, "c73-s4a-dispatch-preparation-names-every-gap-at-once-and-the-exact-spawn.patch");

const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/prepare-dispatch.mjs",
  "plugins/pipeline-core/scripts/prepare-dispatch.test.mjs",
  "plugins/pipeline-core/lib/dispatch-briefing-build.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing-support-2.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing.test.mjs",
  "plugins/pipeline-core/lib/module-dispatch-scope.mjs",
  "plugins/pipeline-core/lib/module-slice-proposal.test.mjs",
  "plugins/pipeline-core/scripts/codex-native-dispatch-prepare.mjs",
  "plugins/pipeline-core/scripts/antigravity-native-dispatch-prepare.mjs",
  "plugins/pipeline-core/scripts/antigravity-native-dispatch-prepare.test.mjs",
  "plugins/pipeline-core/hooks/guard-dispatch-native-worker.test.mjs",
]);

test("the held patch exists and is not empty", () => {
  assert.ok(statSync(patchPath).isFile(), "the patch file exists");
  assert.ok(statSync(patchPath).size > 0, "the patch file is not empty");
});

test("the held patch applies to the repository root", () => {
  const checked = spawnSync("git", ["apply", "--check", patchPath], { cwd: repositoryRoot, encoding: "utf8", shell: false, timeout: 30_000 });
  assert.equal(checked.status, 0, `git apply --check: ${String(checked.stderr).slice(0, 400)}`);
});

test("the held patch touches only the briefed files", () => {
  const touched = [...readFileSync(patchPath, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  assert.deepEqual([...new Set(touched)].filter((path) => !ALLOWED.has(path)), [], "no file outside the briefed list is touched");
  assert.ok(touched.includes("plugins/pipeline-core/scripts/prepare-dispatch.mjs"), "the preparation change is part of the patch");
  assert.ok(touched.includes("plugins/pipeline-core/scripts/prepare-dispatch.test.mjs"), "its regression cases are part of the patch");
});
