// SPDX-License-Identifier: SUL-1.0
// Check for C73-G11B (criterion AC-264, closest existing accepted criterion): the held patch exists, is non-empty
// and touches only plugins/pipeline-core/lib/pins/. It does not apply the patch (it is a delta on c73-int2 head cf48b5087).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const patchPath = join(here, "c73-g11b-the-remaining-installed-pins-are-gated-per-case.patch");

test("the held patch exists and is non-empty", () => {
  assert.ok(existsSync(patchPath), "patch file missing");
  assert.ok(statSync(patchPath).size > 0, "patch file empty");
});

test("the patch touches only plugins/pipeline-core/lib/pins/", () => {
  const text = readFileSync(patchPath, "utf8");
  const files = new Set();
  for (const line of text.split("\n")) {
    const m = /^diff --git a\/(\S+) b\/(\S+)$/.exec(line);
    if (m) { files.add(m[1]); files.add(m[2]); }
  }
  assert.ok(files.size > 0, "no diff headers found");
  for (const f of files) {
    assert.ok(f.startsWith("plugins/pipeline-core/lib/pins/"), `path outside lib/pins/: ${f}`);
  }
});
