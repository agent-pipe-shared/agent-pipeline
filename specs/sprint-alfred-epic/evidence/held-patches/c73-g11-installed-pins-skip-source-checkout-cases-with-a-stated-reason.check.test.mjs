// SPDX-License-Identifier: SUL-1.0
// C73-G11 check (AC-264, closest existing accepted criterion): the held patch exists, is non-empty and
// touches only plugins/pipeline-core/lib/pins/. The patch is a delta on the c73-int2 head, so this check
// does not git-apply it against the repository.
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const patchPath = join(here, "c73-g11-installed-pins-skip-source-checkout-cases-with-a-stated-reason.patch");

test("the patch exists and is non-empty", () => {
  assert.ok(statSync(patchPath).size > 0);
});

test("the patch touches only plugins/pipeline-core/lib/pins/ and includes the gate and its test", () => {
  const text = readFileSync(patchPath, "utf8");
  const paths = new Set();
  for (const m of text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gm)) {
    paths.add(m[1]);
    paths.add(m[2]);
  }
  assert.ok(paths.size > 0);
  for (const p of paths) assert.ok(p.startsWith("plugins/pipeline-core/lib/pins/"), `outside lib/pins/: ${p}`);
  assert.ok(paths.has("plugins/pipeline-core/lib/pins/source-checkout-gate.mjs"));
  assert.ok(paths.has("plugins/pipeline-core/lib/pins/source-checkout-gate.test.mjs"));
});
