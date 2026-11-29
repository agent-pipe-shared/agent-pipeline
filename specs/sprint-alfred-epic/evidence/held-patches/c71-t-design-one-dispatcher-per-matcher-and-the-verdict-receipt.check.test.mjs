// SPDX-License-Identifier: SUL-1.0
// C71-T (design, ADR-0127 Decisions 2 and 3) delivery check: the held patch exists and adds only the design document.
// It does not run git apply: the patch is a delta on candidate 70, the first C71 slices and ADRs and every C71 slice through C71-S.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";

const PATCH = new URL("./c71-t-design-one-dispatcher-per-matcher-and-the-verdict-receipt.patch", import.meta.url);
const DESIGN = "specs/sprint-alfred-epic/plans/c71/designs/design-adr-0127-d2-d3-dispatcher-and-verdict-receipt.md";

test("the held patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the held patch touches only the design document", () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(touched.length > 0, "no diff header found");
  for (const path of touched) assert.equal(path, DESIGN, `unexpected path in the patch: ${path}`);
  assert.match(text, /^new file mode /mu, "the design document must be added as a new file");
});
