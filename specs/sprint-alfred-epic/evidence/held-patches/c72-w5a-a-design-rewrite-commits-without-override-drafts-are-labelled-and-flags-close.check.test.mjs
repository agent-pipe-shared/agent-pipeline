// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c72-w5a-a-design-rewrite-commits-without-override-drafts-are-labelled-and-flags-close (C72 W5-A; AC-264 is the closest accepted criterion).
// The patch is a delta on the C72 chain through W4-K4, so it is NOT applied here: it applies only after that chain (the notes state the order).
// This check asserts the patch exists, is non-empty and touches only the files the briefing allows.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PATCH = join(HERE, "c72-w5a-a-design-rewrite-commits-without-override-drafts-are-labelled-and-flags-close.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/protected-test-paths-core.mjs",
  "plugins/pipeline-core/lib/gate-definition-changes.mjs",
  "plugins/pipeline-core/lib/gate-definition-changes.test.mjs",
  "plugins/pipeline-core/lib/close-retires-promoted-drafts.mjs",
  "plugins/pipeline-core/lib/architecture-close-disposition.test.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-14.mjs",
  "plugins/pipeline-core/lib/pins/approve-plan-materializes-the-chosen-adrs.test.mjs",
  "harness/scripts/check-adr-consistency.mjs",
  "harness/scripts/check-adr-consistency.test.mjs",
  "plugins/pipeline-core/scripts/po-human-approval-part-2.mjs",
  "plugins/pipeline-core/scripts/po-human-approval.test.mjs",
  "plugins/pipeline-core/scripts/prepare-dispatch.mjs",
  "plugins/pipeline-core/scripts/prepare-dispatch.test.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-11.mjs",
  "plugins/pipeline-core/lib/pins/a-proof-path-compares-by-meaning-on-windows.test.mjs",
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

test("the patch carries the GS-16 commit admission, the retained-draft rule, the flag aliases and the spelling-only hint", () => {
  const text = readFileSync(PATCH, "utf8");
  for (const needle of ["pipeline-state.mjs approve-plan", "designApprovalPolicyDigest", "stagedPolicyIsDesignApproved", "listAdrDrafts", "retained ADR draft(s) listed apart",
    "FLAG_ALIASES", "--feature-id is read as --feature", "spelling-only"]) assert.ok(text.includes(needle), needle);
});

test("the patch deletes the unused retirement module and nothing else", () => {
  const text = readFileSync(PATCH, "utf8");
  const deleted = [...text.matchAll(/^deleted file mode \d+\n/gmu)].length;
  assert.equal(deleted, 1, "exactly one deleted file");
  assert.ok(/^diff --git a\/plugins\/pipeline-core\/lib\/close-retires-promoted-drafts\.mjs b\/[^\n]+\ndeleted file mode/mu.test(text));
});
