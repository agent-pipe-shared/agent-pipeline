// SPDX-License-Identifier: SUL-1.0
/**
 * C75 E2 (R-6, GW-11, R-12, R-20, GW-9; AC-264 is the closest existing accepted criterion): check of the held patch c75-e2-design-forms-admitted-refusals-name-the-nearest-form-and-win32-without-bash-stops.patch.
 * Plain node:test, no producer or product run: the patch exists and is non-empty, it applies to the repository root (`git apply --check`), and it touches only the briefed files.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

const HERE = import.meta.dirname;
const ROOT = resolve(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "c75-e2-design-forms-admitted-refusals-name-the-nearest-form-and-win32-without-bash-stops.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/guard/devplan-shell-lane.mjs",
  "plugins/pipeline-core/lib/guard-devplan-policy.mjs",
  "plugins/pipeline-core/lib/guard-devplan-policy.test.mjs",
  "plugins/pipeline-core/hooks/guard-devplan.mjs",
  "plugins/pipeline-core/hooks/guard-devplan.test.mjs",
  "plugins/pipeline-core/lib/guard/devplan-shell-lane-recovery.test.mjs",
  "plugins/pipeline-core/lib/guard/read-scope.mjs",
  "plugins/pipeline-core/lib/guard/read-command-diagnosis.mjs",
  "plugins/pipeline-core/lib/guard/read-command-diagnosis.test.mjs",
  "plugins/pipeline-core/lib/guard/powershell-dialect.mjs",
  "plugins/pipeline-core/lib/powershell-bash-guard-parity.test.mjs",
  "plugins/pipeline-core/scripts/pipeline-start-preflight.mjs",
  "plugins/pipeline-core/scripts/pipeline-start-preflight.test.mjs",
  "plugins/pipeline-core/skills/pipeline-start/references/onboarding-recovery.md",
]);
const ALLOWED_PREFIXES = ["plugins/pipeline-core/lib/pins/"];

test("C75-E2 the held patch exists and is not empty", () => {
  assert.equal(existsSync(PATCH), true, "the patch file is missing");
  assert.ok(statSync(PATCH).size > 0, "the patch file is empty");
});

test("C75-E2 the held patch applies to the repository root (git apply --check)", () => {
  const run = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" });
  assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
});

test("C75-E2 the held patch touches only the briefed files", () => {
  const touched = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names no file");
  for (const path of new Set(touched)) {
    assert.ok(ALLOWED.has(path) || ALLOWED_PREFIXES.some((prefix) => path.startsWith(prefix)), `${path} is outside the briefed write scope`);
  }
  assert.equal(dirname(PATCH).endsWith("held-patches"), true);
});
