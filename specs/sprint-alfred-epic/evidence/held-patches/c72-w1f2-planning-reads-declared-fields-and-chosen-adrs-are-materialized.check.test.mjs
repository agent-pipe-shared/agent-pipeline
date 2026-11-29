// SPDX-License-Identifier: SUL-1.0
// C72 W1-F2 held-patch check: the patch exists, applies to the repository root and touches only the briefed files.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const HERE = import.meta.dirname;
const ROOT = resolve(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "c72-w1f2-planning-reads-declared-fields-and-chosen-adrs-are-materialized.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/architecture-entry-readiness.mjs",
  "plugins/pipeline-core/lib/architecture-entry-readiness.test.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-14.mjs",
  "plugins/pipeline-core/lib/architecture-effective-decisions.mjs",
  "plugins/pipeline-core/scripts/create-adr.mjs",
  "plugins/pipeline-core/scripts/create-adr.test.mjs",
  "plugins/pipeline-core/scripts/design-review-receipt.mjs",
  "plugins/pipeline-core/scripts/design-review-receipt.test.mjs",
  "plugins/pipeline-core/lib/pins/greenfield-architecture-entry-names-materialization.test.mjs",
]);

test("the patch exists and is non-empty", () => {
  assert.ok(existsSync(PATCH), PATCH);
  assert.ok(statSync(PATCH).size > 0);
});

test("git apply --check of the patch against the repository root exits 0", () => {
  const result = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
});

test("the patch touches only the briefed files", () => {
  const result = spawnSync("git", ["apply", "--numstat", PATCH], { cwd: ROOT, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  const touched = result.stdout.split("\n").filter(Boolean).map((line) => line.split("\t")[2]);
  assert.ok(touched.length > 0);
  for (const file of touched) assert.ok(ALLOWED.has(file), `outside the briefed files: ${file}`);
  assert.equal(dirname(PATCH).endsWith("held-patches"), true);
});
