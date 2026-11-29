// SPDX-License-Identifier: SUL-1.0
// C72 W2-CL check: the held patch exists and touches only the files this slice may change. It does NOT run git apply against the repository:
// the patch is a delta on the C72 wave-1 chain plus W2-R0 (see the notes file for the order).
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

const patchPath = fileURLToPath(new URL("./c72-w2cl-the-close-reads-the-ledger-keeps-checks-whole-and-pushes-in-one-step.patch", import.meta.url));
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/finish-feature.mjs",
  "plugins/pipeline-core/scripts/finish-feature-support.mjs",
  "plugins/pipeline-core/lib/usage-ledger-core.mjs",
  "plugins/pipeline-core/scripts/usage-ledger.mjs",
  "plugins/pipeline-core/lib/close-acceptance-record.mjs",
  "plugins/pipeline-core/lib/close-acceptance-record-read.mjs",
  "plugins/pipeline-core/scripts/push-prepare.mjs",
  "plugins/pipeline-core/scripts/push-prepare-cli-support.mjs",
  "plugins/pipeline-core/lib/push-prepare-core.mjs",
  "plugins/pipeline-core/scripts/finish-feature.test.mjs",
  "plugins/pipeline-core/scripts/usage-ledger.test.mjs",
  "plugins/pipeline-core/scripts/push-prepare.test.mjs",
  "plugins/pipeline-core/scripts/close-path-e2e.test.mjs",
]);

test("the C72 W2-CL patch exists and is not empty", () => {
  assert.ok(statSync(patchPath).size > 0);
});

test("the C72 W2-CL patch touches only the named files", () => {
  const text = readFileSync(patchPath, "utf8");
  const files = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(files.length > 0, "the patch names at least one file");
  for (const file of new Set(files)) assert.ok(ALLOWED.has(file), `${file} is outside the slice's files`);
});
