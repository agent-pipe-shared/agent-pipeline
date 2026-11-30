// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c72-w4p3-a-design-approval-proves-its-boundary-rewrite-and-the-close-retires-promoted-drafts (C72 W4-P3; AC-264 is the closest accepted criterion).
// The patch is a delta on the C72 chain through W3-R1, so it is NOT applied here: it applies only after that chain (see the notes).
// This check asserts the patch exists, is non-empty and touches only the files the briefing allows.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PATCH = join(HERE, "c72-w4p3-a-design-approval-proves-its-boundary-rewrite-and-the-close-retires-promoted-drafts.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/gate-definition-changes.mjs",
  "plugins/pipeline-core/lib/gate-definition-changes.test.mjs",
  "docs/adr/0096-a-gate-definition-change-needs-a-bound-proof-at-commit-and-at-close.md",
  "plugins/pipeline-core/scripts/pipeline-state-c34-5.mjs",
  "plugins/pipeline-core/lib/close-retires-promoted-drafts.mjs",
  "plugins/pipeline-core/lib/architecture-close-disposition.test.mjs",
  "plugins/pipeline-core/lib/architecture-prospective-materialization.fixture.mjs",
  "plugins/pipeline-core/lib/architecture-prospective-materialization.test.mjs",
  "plugins/pipeline-core/lib/pins/approve-plan-materializes-the-chosen-adrs.test.mjs",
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

test("the patch carries the design-approval proof kind, its ADR paragraph, the retirement module and the fixture fix", () => {
  const text = readFileSync(PATCH, "utf8");
  for (const needle of ["design-approval", "designApprovalDigest", "Design-approval proof kind (C72 W4-P3)", "planPromotedDraftRetirement", "CLOSE-DRAFT-ACCEPTED-ADR-MISSING", "APM021"]) {
    assert.ok(text.includes(needle), needle);
  }
});
