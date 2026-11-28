// C69 I5 held-patch check: the patch exists, is non-empty and touches only the two named files.
// It does not run git apply: the patch is a delta on top of the held patch c69b (apply c69b first).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const patch = join(here, "c69-i5-push-ledger-refusal-names-fresh-ceremony.patch");
const ALLOWED = [
  "plugins/pipeline-core/hooks/guard-push-part-3.mjs",
  "plugins/pipeline-core/hooks/guard-push-external-ledger.test.mjs",
];

test("patch exists and is non-empty", { timeout: 60000 }, () => {
  assert.ok(existsSync(patch));
  assert.ok(statSync(patch).size > 0);
});

test("patch touches only the two named files", { timeout: 60000 }, () => {
  const text = readFileSync(patch, "utf8");
  const files = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gm)].flatMap((m) => [m[1], m[2]]);
  assert.ok(files.length > 0);
  for (const f of files) assert.ok(ALLOWED.includes(f), `unexpected file in patch: ${f}`);
  for (const f of ALLOWED) assert.ok(files.includes(f), `missing file in patch: ${f}`);
});
