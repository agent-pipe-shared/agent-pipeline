// SPDX-License-Identifier: SUL-1.0
// C75 D delivery check (AC-264 closest binding): the held patch exists, is non-empty, applies to the repository root and touches only the briefed files.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(DIR, "..", "..", "..", "..");
const PATCH = join(DIR, "c75-d-signing-card-names-its-validity-and-the-wait-stops-after-one-timeout.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/signed-proof-wait.mjs",
  "plugins/pipeline-core/lib/signed-proof-wait.test.mjs",
  "plugins/pipeline-core/scripts/proof-wait.mjs",
  "plugins/pipeline-core/lib/po-human-approval-core.mjs",
  "plugins/pipeline-core/skills/pipeline-start/references/push-approval.md",
]);

test("the C75 D held patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the C75 D held patch applies to the repository root", () => {
  const result = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
});

test("the C75 D held patch touches only the briefed files", () => {
  const text = readFileSync(PATCH, "utf8");
  const files = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(files.length > 0, "the patch names files");
  for (const file of files) assert.ok(ALLOWED.has(file), `${file} is outside the briefed scope`);
});
