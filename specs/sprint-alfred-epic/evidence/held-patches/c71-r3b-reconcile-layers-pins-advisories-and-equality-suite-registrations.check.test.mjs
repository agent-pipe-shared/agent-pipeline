// SPDX-License-Identifier: SUL-1.0
// C71-R3B (AC-264) delivery check: the held patch exists and touches only the briefed files.
// It does not run git apply: the patch is a delta on candidate 70, every C71 slice through C71-Z, the ADR-0127 addendum of 2026-11-29, C71-R2 and the
// verdict-receipt kernel entry (the notes state the required order).

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";

const PATCH = new URL("./c71-r3b-reconcile-layers-pins-advisories-and-equality-suite-registrations.patch", import.meta.url);
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/guard/read-command-diagnosis.mjs",
  "plugins/pipeline-core/lib/guard/read-scope.mjs",
  "plugins/pipeline-core/lib/guard/read-operand-helpers.mjs",
  "harness/guard-split-map.json",
  "plugins/pipeline-core/lib/pins/claude-windows-greenfield-lifecycle-not-walkable.test.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-14.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-13.mjs",
  "plugins/pipeline-core/scripts/pipeline-state.test.mjs",
  "harness/verify-suites.json",
  "harness/config/verify-case-completion.v1.json",
  "architecture/map/pipeline-core-hooks.md",
  "architecture/map/pipeline-core-guard.md",
  "architecture/baseline.json",
]);

test("the held patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the held patch touches only the briefed files", () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(touched.length > 0, "no diff header found");
  for (const path of touched) assert.ok(ALLOWED.has(path), `unexpected path in the patch: ${path}`);
});

test("the patch carries the layer fix, the advisory lines, the three equality registrations and a lower baseline", () => {
  const text = readFileSync(PATCH, "utf8");
  assert.match(text, /^\+\s+"layer": 10$/mu, "read-command-diagnosis is re-layered above read-scope");
  assert.match(text, /^\+.*console\.error\(`Advisory \(/mu, "an advisory is printed as one line");
  for (const suite of ["s2b", "s4", "s5"]) {
    assert.match(text, new RegExp(`^\\+\\s+"file": "plugins/pipeline-core/hooks/guard-evaluate-equality-${suite}\\.test\\.mjs",$`, "mu"), `${suite} is registered in verify-suites.json`);
  }
  // The contract-bypass baseline only goes down: every changed count line shrinks.
  const section = /^diff --git a\/architecture\/baseline\.json b\/architecture\/baseline\.json$[\s\S]*?(?=^diff --git |(?![\s\S]))/mu.exec(text)?.[0] ?? "";
  const removed = [...section.matchAll(/^-\s+"([\w-]+)": (\d+),?$/gmu)].map((m) => [m[1], Number(m[2])]);
  const added = new Map([...section.matchAll(/^\+\s+"([\w-]+)": (\d+),?$/gmu)].map((m) => [m[1], Number(m[2])]));
  assert.ok(removed.length > 0, "the baseline counts changed");
  for (const [module, before] of removed) assert.ok(added.get(module) < before, `${module}: ${before} -> ${added.get(module)} must go down`);
});
