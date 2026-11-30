// SPDX-License-Identifier: SUL-1.0
// C74 W1 held-patch check: the patch exists, is not empty and touches only the files its slice may touch. It is a delta on the c73b-int head (169f326e5), so it is NOT applied against the
// repository here; the notes state the order (apply the c73b chain first, then this patch).
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const patch = join(import.meta.dirname, "c74-w1-agy-stop-capture-briefing-hash-and-once-per-session-texts.patch");
const ALLOWED = [
  /^plugins\/pipeline-core\/hooks\/antigravity-pretool-guard(?:-[a-z0-9-]+)?(?:\.test)?\.mjs$/u,
  /^plugins\/pipeline-core\/lib\/critic-briefing-build(?:\.test)?\.mjs$/u,
  /^plugins\/pipeline-core\/scripts\/prepare-dispatch(?:\.test)?\.mjs$/u,
  /^plugins\/pipeline-core\/scripts\/proof-wait(?:\.test)?\.mjs$/u,
  /^plugins\/pipeline-core\/lib\/signed-proof-wait(?:\.test)?\.mjs$/u,
  /^harness\/config\/verify-case-completion-augmentations\.v1\.json$/u,
];

test("the patch exists and is not empty", () => {
  assert.ok(existsSync(patch));
  assert.ok(statSync(patch).size > 0);
});

test("the patch touches only the files of its write scope", () => {
  const files = [...readFileSync(patch, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].map((match) => match[2]);
  assert.ok(files.length > 0);
  for (const file of files) assert.ok(ALLOWED.some((pattern) => pattern.test(file)), `outside the write scope: ${file}`);
  for (const file of ["plugins/pipeline-core/lib/critic-briefing-build.mjs", "plugins/pipeline-core/scripts/prepare-dispatch.mjs", "plugins/pipeline-core/scripts/proof-wait.mjs"]) assert.ok(files.includes(file), `expected ${file}`);
});
