// SPDX-License-Identifier: SUL-1.0
// C73 G7d: the held patch exists, is non-empty and touches only the files of its slice. The patch is a delta on c73-int2 head 258f2f424, so it is NOT applied to the repository here.
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const patch = fileURLToPath(new URL("./c73-g7d-the-close-readback-shows-scanner-coverage-and-the-signing-card-groups-dismissals.patch", import.meta.url));
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/security-scan-cli-support.mjs",
  "plugins/pipeline-core/lib/security-close-status.mjs",
  "plugins/pipeline-core/lib/close-quality-readback.mjs",
  "plugins/pipeline-core/lib/close-quality-readback.test.mjs",
  "plugins/pipeline-core/lib/security-triage-receipt.mjs",
  "plugins/pipeline-core/lib/security-triage-receipt.test.mjs",
  "plugins/pipeline-core/skills/pipeline-start/references/happy-path.md",
  "plugins/pipeline-core/config/runner-capabilities.json",
  "plugins/pipeline-core/lib/c73-wiring-follow-ups.test.mjs",
]);

test("the patch exists and is non-empty", () => {
  assert.ok(statSync(patch).size > 0);
});

test("the patch touches only the files of the slice", () => {
  const files = [...readFileSync(patch, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(files.length > 0, "the patch names files");
  for (const file of files) assert.ok(ALLOWED.has(file), `unexpected file in the patch: ${file}`);
});
