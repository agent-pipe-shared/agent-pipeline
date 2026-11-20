// SPDX-License-Identifier: SUL-1.0
// Check for the held patch w336 (candidate 33, slice C33-AFF, AC-108): the patch exists, is non-empty and touches only its write list.
// w336 is a delta on the held patches w331 and w334 (chain slice), so it does NOT apply to a repository without them: this check runs no `git apply` against the repository. Apply w331, w334, then w336.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PATCH = join(HERE, "w336-optional-check-profile-and-dependency-edges-reports.patch");
const ALLOWED = [
  "plugins/pipeline-core/scripts/architecture-boundary-check.mjs",
  "plugins/pipeline-core/scripts/architecture-boundary-check.test.mjs",
];

test("w336 the patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("w336 the patch touches only the briefed files and carries the check and its test", () => {
  const touched = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0);
  for (const file of touched) assert.ok(ALLOWED.includes(file), `unexpected path ${file}`);
  for (const file of ALLOWED) assert.ok(touched.includes(file), `missing ${file}`);
});
