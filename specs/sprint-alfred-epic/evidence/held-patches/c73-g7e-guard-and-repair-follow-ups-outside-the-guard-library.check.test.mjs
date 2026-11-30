// SPDX-License-Identifier: SUL-1.0
// C73 G7e: the held patch exists, is non-empty and touches only the files of its slice. The patch is a delta on c73-int2 head 50bcb6318, so it is NOT applied to the repository here.
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const patch = fileURLToPath(new URL("./c73-g7e-guard-and-repair-follow-ups-outside-the-guard-library.patch", import.meta.url));
const ALLOWED = new Set([
  "plugins/pipeline-core/hooks/codex-pretool-guard.mjs",
  "plugins/pipeline-core/hooks/guard-apply-patch.mjs",
  "plugins/pipeline-core/scripts/resume-hint.mjs",
  "plugins/pipeline-core/lib/resume-hint.mjs",
  "plugins/pipeline-core/lib/guard/command-catalogue.mjs",
  "plugins/pipeline-core/lib/guard/denial-route.mjs",
  "plugins/pipeline-core/lib/human-guard-override-c34-5-core.mjs",
  "plugins/pipeline-core/lib/guard/lifecycle-gate.mjs",
  "plugins/pipeline-core/lib/guard/powershell-dialect.mjs",
  "plugins/pipeline-core/scripts/session-authority-repair.mjs",
  "plugins/pipeline-core/lib/routine-repair.mjs",
  "plugins/pipeline-core/lib/guard/c73-guard-follow-ups.test.mjs",
  "plugins/pipeline-core/lib/routine-repair.test.mjs",
]);

test("the patch exists and is non-empty", () => {
  assert.ok(statSync(patch).size > 0);
});

test("the patch touches only the files of the slice", () => {
  const files = [...readFileSync(patch, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(files.length > 0, "the patch names files");
  for (const file of files) assert.ok(ALLOWED.has(file), `unexpected file in the patch: ${file}`);
});
