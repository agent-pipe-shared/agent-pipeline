// SPDX-License-Identifier: SUL-1.0
// C71-R4 (ADR-0127 Decision 2) delivery check: the held patch exists, touches only the briefed files and carries the briefed behaviour in its text.
// It does not run git apply: the patch is a delta on candidate 70, every C71 slice through R3a and AA, and the Elephant chores up to c71-int 6ed9a1f5 (the notes state the required order).

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";

const PATCH = new URL("./c71-r4-guards-read-their-context-and-the-adapters-run-all-in-process.patch", import.meta.url);
const ALLOWED = new Set([
  "plugins/pipeline-core/hooks/guard-git.mjs",
  "plugins/pipeline-core/hooks/guard-push.mjs",
  "plugins/pipeline-core/hooks/guard-dispatch.mjs",
  "plugins/pipeline-core/hooks/guard-dispatch-host-support.mjs",
  "plugins/pipeline-core/hooks/guard-gate-strength.mjs",
  "plugins/pipeline-core/hooks/guard-worktree-isolation.mjs",
  "plugins/pipeline-core/hooks/guard-dispatch-budget.mjs",
  "plugins/pipeline-core/hooks/guard-handover-size.mjs",
  "plugins/pipeline-core/hooks/guard-slicing.mjs",
  "plugins/pipeline-core/hooks/guard-advisor-prohibition.mjs",
  "plugins/pipeline-core/hooks/guard-lifecycle-ready.mjs",
  "plugins/pipeline-core/hooks/guard-evaluate-equality-launch-b.test.mjs",
  "plugins/pipeline-core/lib/adapter-guard-evaluate.mjs",
  "plugins/pipeline-core/lib/adapter-guard-evaluate.test.mjs",
  "harness/verify-suites.json",
]);

const text = () => readFileSync(PATCH, "utf8");

test("the held patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the held patch touches only the briefed files", () => {
  const touched = [...text().matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(touched.length > 0, "no diff header found");
  for (const path of touched) assert.ok(ALLOWED.has(path), `unexpected path in the patch: ${path}`);
});

test("the five remaining guards decide their launch with import.meta.main and refuse where nothing can tell, the new launch suite is registered", () => {
  const patch = text();
  assert.equal([...patch.matchAll(/^\+const LAUNCHED_AS_HOOK = import\.meta\.main \?\? /gmu)].length, 5, "dispatch-budget, handover-size, slicing, advisor-prohibition and lifecycle-ready decide with import.meta.main");
  assert.ok([...patch.matchAll(/^\+.*GUARD-LAUNCH-UNDETERMINED/gmu)].length >= 5, "each of the five refuses a launch nothing can tell");
  assert.match(patch, /^\+.*"file": "plugins\/pipeline-core\/hooks\/guard-evaluate-equality-launch-b\.test\.mjs"/mu, "the new suite is registered in harness/verify-suites.json");
});

test("the adapters' in-process table names the guards that read only their context, and the adapters themselves are untouched", () => {
  const patch = text();
  for (const file of ["guard-git.mjs", "guard-gate-strength.mjs", "guard-worktree-isolation.mjs", "guard-dispatch.mjs"]) {
    assert.match(patch, new RegExp(`^\\+\\s*"${file.replace(".", "\\.")}":`, "mu"), `IN_PROCESS carries ${file}`);
  }
  assert.doesNotMatch(patch, /^diff --git a\/\S*(?:hooks\.json|codex-pretool-guard\.mjs|antigravity-pretool-guard[^ ]*|guard-run\.mjs|pretool-guard-table\.mjs|pretool-dispatch\.mjs) /mu, "hooks.json, the table, the dispatcher and the adapters are other steps");
});
