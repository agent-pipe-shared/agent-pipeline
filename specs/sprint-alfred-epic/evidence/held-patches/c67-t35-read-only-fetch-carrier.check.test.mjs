// SPDX-License-Identifier: SUL-1.0
// C67 T35 held-patch check (AC-175 closest accepted criterion): the delivered patch exists, is non-empty, applies to the repository
// root (`git apply --check`, no write) and touches only the briefed files. No producer or product run.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

const HERE = import.meta.dirname ?? dirname(new URL(import.meta.url).pathname);
const ROOT = join(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "c67-t35-read-only-fetch-carrier.patch");
const ALLOWED = Object.freeze([
  "plugins/pipeline-core/lib/dispatch-model-enforcement.mjs",
  "plugins/pipeline-core/lib/dispatch-model-enforcement.test.mjs",
  "plugins/pipeline-core/hooks/guard-dispatch-host-support.mjs",
  "plugins/pipeline-core/hooks/guard-dispatch.test.mjs",
  "plugins/pipeline-core/hooks/guard-dispatch-model.test.mjs",
  "plugins/pipeline-core/skills/pipeline-start/references/antigravity-native-dispatch.md",
  "plugins/pipeline-core/skills/pipeline-start/references/design-course.md",
]);

test("C67 T35: the held patch exists and is non-empty", () => {
  assert.equal(existsSync(PATCH), true, "the patch file is delivered next to this check");
  assert.ok(statSync(PATCH).size > 0, "the patch is not empty");
});

test("C67 T35: the patch applies to the repository root (git apply --check)", () => {
  const result = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" });
  assert.equal(result.status, 0, `git apply --check exit ${result.status}: ${(result.stderr ?? "").slice(0, 400)}`);
});

test("C67 T35: the patch touches only the briefed files, and both production files are in it", () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => (match[1] === match[2] ? [match[1]] : [match[1], match[2]]));
  assert.ok(touched.length > 0, "the patch carries at least one file diff");
  const outside = [...new Set(touched)].filter((path) => !ALLOWED.includes(path));
  assert.deepEqual(outside, [], `files outside the briefed scope: ${outside.join(", ")}`);
  for (const required of ["lib/dispatch-model-enforcement.mjs", "hooks/guard-dispatch-host-support.mjs"]) {
    assert.ok(touched.some((path) => path.endsWith(`/${required}`)), `${required} is part of the delivery`);
  }
});
