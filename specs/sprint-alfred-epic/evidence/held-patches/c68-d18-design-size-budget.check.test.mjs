// SPDX-License-Identifier: SUL-1.0
// C68 D18 (AC-191): the held patch exists and touches only the six briefed plugin files. It is a delta on the c68 chain, so it is NOT applied to the repository here
// (apply it after c68-s7 + c68-s1 + c68-d1..d6 + c68-d8..d16 + the integration commits; see the notes).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const patchPath = join(here, "c68-d18-design-size-budget.patch");
const ALLOWED = [
  "plugins/pipeline-core/lib/design-size-budget.mjs",
  "plugins/pipeline-core/lib/design-size-budget.test.mjs",
  "plugins/pipeline-core/scripts/design-size-budget.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-13.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-inspect.test.mjs",
  "plugins/pipeline-core/skills/pipeline-start/references/kickoff-design.md",
];

test("C68-D18 the held patch exists and is non-empty", () => {
  assert.ok(statSync(patchPath).isFile());
  assert.ok(statSync(patchPath).size > 0);
});

test("C68-D18 the held patch touches only the briefed files, and the new library, CLI and its test are among them", () => {
  const touched = [...readFileSync(patchPath, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names its files");
  for (const path of touched) assert.ok(ALLOWED.includes(path), `${path} is outside the briefed files`);
  for (const path of ["plugins/pipeline-core/lib/design-size-budget.mjs", "plugins/pipeline-core/lib/design-size-budget.test.mjs", "plugins/pipeline-core/scripts/design-size-budget.mjs", "plugins/pipeline-core/scripts/pipeline-state-c34-13.mjs", "plugins/pipeline-core/skills/pipeline-start/references/kickoff-design.md"]) {
    assert.ok(touched.includes(path), `${path} is part of the patch`);
  }
});
