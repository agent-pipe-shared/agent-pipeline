// SPDX-License-Identifier: SUL-1.0
// C72-W2RT1 held patch check (AC-264): the patch exists, is non-empty and touches only the briefed files. It is a delta on the C72 wave-1 chain plus W2-R0,
// so it is not applied to the real checkout here (see the notes file for the order).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const PATCH = new URL("./c72-w2rt1-batch-preparation-never-leaks-a-lock-and-children-boot-compactly.patch", import.meta.url);
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/dispatch-briefing.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing-support-2.mjs",
  "plugins/pipeline-core/scripts/prepare-dispatch.mjs",
  "plugins/pipeline-core/lib/pipeline-start-preflight-core.mjs",
  "plugins/pipeline-core/lib/pipeline-start-preflight-hooks-core.mjs",
  "plugins/pipeline-core/scripts/model-role-bootstrap.mjs",
  "plugins/pipeline-core/skills/pipeline-start/references/model-role-codex-claude.md",
  "plugins/pipeline-core/skills/pipeline-start/references/model-role-antigravity.md",
  "plugins/pipeline-core/hooks/pretool-dispatch.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing.test.mjs",
  "plugins/pipeline-core/scripts/prepare-dispatch.test.mjs",
  "plugins/pipeline-core/scripts/pipeline-start-preflight-enforcement.test.mjs",
  "plugins/pipeline-core/lib/pins/batch-dispatch-preparation-prepares-every-package.test.mjs",
]);

test("the patch exists and is non-empty", () => {
  assert.ok(readFileSync(PATCH).length > 0);
});

test("the patch touches only the briefed files", () => {
  const touched = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  for (const path of touched) assert.ok(ALLOWED.has(path), `${path} is outside the briefed files`);
});
