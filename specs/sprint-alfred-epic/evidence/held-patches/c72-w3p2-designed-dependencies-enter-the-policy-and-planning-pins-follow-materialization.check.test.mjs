// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c72-w3p2-designed-dependencies-enter-the-policy-and-planning-pins-follow-materialization (C72 W3-P2; AC-264 is the closest accepted criterion).
// The patch is a delta on the C72 wave-1 chain plus every wave-2 slice, so it is NOT applied here: it applies only after them (see the notes).
// This check asserts the patch exists, is non-empty and touches only the files the briefing allows.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PATCH = join(HERE, "c72-w3p2-designed-dependencies-enter-the-policy-and-planning-pins-follow-materialization.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/pipeline-state-c34-14.mjs",
  "plugins/pipeline-core/scripts/pipeline-state.mjs",
  "plugins/pipeline-core/scripts/architecture-boundary-check.mjs",
  "plugins/pipeline-core/scripts/architecture-boundary-check.test.mjs",
  "plugins/pipeline-core/lib/architecture-boundary-module-pairs.mjs",
  "plugins/pipeline-core/lib/architecture-prospective-companion.test.mjs",
  "plugins/pipeline-core/lib/architecture-prospective-materialization.test.mjs",
  "plugins/pipeline-core/lib/signed-spec-descriptor.test.mjs",
  "plugins/pipeline-core/lib/architecture-public-greenfield-route.test.mjs",
  "plugins/pipeline-core/scripts/architecture-baseline.test.mjs",
  "plugins/pipeline-core/scripts/architecture-design.mjs",
  "plugins/pipeline-core/lib/architecture-design.test.mjs",
  "plugins/pipeline-core/lib/pins/approve-plan-materializes-the-chosen-adrs.test.mjs",
  "plugins/pipeline-core/lib/pins/a-designed-dependency-is-admitted-by-module.test.mjs",
  "docs/adr/0096-a-gate-definition-change-needs-a-bound-proof-at-commit-and-at-close.md",
]);

test("the patch exists and is non-empty", () => {
  const text = readFileSync(PATCH, "utf8");
  assert.ok(text.length > 0);
  assert.ok(text.startsWith("diff --git "), "a git diff");
});

test("the patch touches only the allowed files", () => {
  const files = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)];
  assert.ok(files.length > 0);
  for (const [, from, to] of files) {
    assert.equal(from, to, `no rename or copy: ${from} -> ${to}`);
    assert.ok(ALLOWED.has(to), `${to} is outside the briefed scope`);
  }
});

test("the patch carries the module-pair library, the approval-time policy target, the pin and the lockfile warning", () => {
  const text = readFileSync(PATCH, "utf8");
  for (const needle of ["architecture-boundary-module-pairs.mjs", "designApprovalPolicyTarget", "admittedModulePairs", "a-designed-dependency-is-admitted-by-module.test.mjs", "ignoredLockfileWarning"]) {
    assert.ok(text.includes(needle), needle);
  }
});
