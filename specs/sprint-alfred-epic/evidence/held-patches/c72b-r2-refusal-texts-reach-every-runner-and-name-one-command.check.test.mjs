// SPDX-License-Identifier: SUL-1.0
// C72b R2: the held patch exists, is non-empty and touches only the briefed files.
// It does not run `git apply` against the repository: the patch is a delta on c72b-g2b-shell-reads-outside-the-root-stay-admitted-per-d96.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const patchPath = fileURLToPath(new URL("./c72b-r2-refusal-texts-reach-every-runner-and-name-one-command.patch", import.meta.url));
const ALLOWED = new Set([
  "plugins/pipeline-core/hooks/antigravity-pretool-guard.mjs",
  "plugins/pipeline-core/hooks/antigravity-pretool-guard-core.mjs",
  "plugins/pipeline-core/hooks/antigravity-pretool-guard.test.mjs",
  "plugins/pipeline-core/lib/guard/evaluate.mjs",
  "plugins/pipeline-core/lib/guard/read-scope.mjs",
  "plugins/pipeline-core/lib/guard/read-command-diagnosis.test.mjs",
  "plugins/pipeline-core/lib/commit-message-policy.mjs",
  "plugins/pipeline-core/lib/commit-message-policy.test.mjs",
  "plugins/pipeline-core/lib/commit-msg-hook-install-core.mjs",
  "plugins/pipeline-core/scripts/commit-msg-hook-install.test.mjs",
  "plugins/pipeline-core/lib/guard/grammar-denials.mjs",
  "plugins/pipeline-core/lib/guard/powershell-dialect.mjs",
  "plugins/pipeline-core/lib/pins/powershell-cmdlets-follow-the-posix-lanes.test.mjs",
]);

test("the C72b R2 patch exists and is non-empty", () => {
  assert.ok(readFileSync(patchPath, "utf8").length > 0);
});

test("the C72b R2 patch touches only the briefed files", () => {
  const touched = [...readFileSync(patchPath, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(touched.length > 0, "the patch names files");
  for (const file of touched) assert.ok(ALLOWED.has(file), `${file} is outside the briefed scope`);
});
