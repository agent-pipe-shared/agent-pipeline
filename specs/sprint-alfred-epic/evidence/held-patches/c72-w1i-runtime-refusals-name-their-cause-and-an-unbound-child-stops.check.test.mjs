// SPDX-License-Identifier: SUL-1.0
// C72 W1-I (AC-264, closest existing accepted criterion): the held patch exists, applies to the repository root and touches only the briefed files.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";

const HERE = import.meta.dirname;
const ROOT = resolve(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "c72-w1i-runtime-refusals-name-their-cause-and-an-unbound-child-stops.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/hook-currentness.mjs",
  "plugins/pipeline-core/lib/pipeline-start-preflight-hooks-core.mjs",
  "plugins/pipeline-core/lib/pipeline-start-preflight-core.mjs",
  "plugins/pipeline-core/lib/model-role-host-identity.mjs",
  "plugins/pipeline-core/scripts/model-role-bootstrap.mjs",
  "plugins/pipeline-core/scripts/model-role-dispatch-select.mjs",
  "plugins/pipeline-core/lib/windows-owned-authority-backend.mjs",
  "plugins/pipeline-core/scripts/session-authority-repair.mjs",
  "plugins/pipeline-core/lib/session-authority-registry-part-2.mjs",
  "plugins/pipeline-core/lib/goldfish-commit-command-flow.mjs",
  "plugins/pipeline-core/lib/agy-host-commit-execution.mjs",
  "plugins/pipeline-core/lib/sandbox-failure.mjs",
  "plugins/pipeline-core/scripts/pipeline-start-preflight.test.mjs",
  "plugins/pipeline-core/scripts/model-role-bootstrap.test.mjs",
  "plugins/pipeline-core/lib/model-role-host-identity.test.mjs",
  "plugins/pipeline-core/scripts/session-authority-repair.test.mjs",
  "plugins/pipeline-core/scripts/goldfish-commit-command-flow.test.mjs",
  "plugins/pipeline-core/lib/pins/git-hook-runtime-snapshots-go-stale-after-plugin-changes.test.mjs",
]);

test("the held patch exists and is not empty", () => {
  assert.equal(existsSync(PATCH), true);
  assert.ok(statSync(PATCH).size > 0);
});

test("the held patch applies to the repository root", () => {
  const run = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8", shell: false });
  assert.equal(run.status, 0, `${run.stderr}${run.error?.message ?? ""}`);
});

test("the held patch touches only the files of this slice", () => {
  const touched = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  for (const path of touched) assert.equal(ALLOWED.has(path), true, `${path} is outside the slice`);
});
