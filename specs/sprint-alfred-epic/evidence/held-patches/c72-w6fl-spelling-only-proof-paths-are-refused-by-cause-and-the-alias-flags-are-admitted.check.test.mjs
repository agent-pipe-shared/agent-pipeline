// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c72-w6fl-spelling-only-proof-paths-are-refused-by-cause-and-the-alias-flags-are-admitted (C72 W6-FL; AC-264 is the closest accepted criterion).
// The patch is a delta on the C72 chain through W5-A, so it is NOT applied here: it applies only after that chain (the notes state the order).
// This check asserts the patch exists, is non-empty, touches only the files the briefing allows and carries the three deliveries (the ADR and the capability header have no
// in-scope test file of their own, so their truthful statement is pinned here by needle).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PATCH = join(HERE, "c72-w6fl-spelling-only-proof-paths-are-refused-by-cause-and-the-alias-flags-are-admitted.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/pipeline-state-c34-4.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-11.mjs",
  "plugins/pipeline-core/lib/pins/a-proof-path-compares-by-meaning-on-windows.test.mjs",
  "plugins/pipeline-core/lib/guard/command-catalogue-core.mjs",
  "plugins/pipeline-core/lib/guard/command-catalogue.mjs",
  "plugins/pipeline-core/lib/pins/catalogue-admit-prescribed-lifecycle-verbs.test.mjs",
  "plugins/pipeline-core/scripts/po-human-approval-part-1.mjs",
  "docs/adr/0096-a-gate-definition-change-needs-a-bound-proof-at-commit-and-at-close.md",
  "plugins/pipeline-core/lib/writer-commit-capability.mjs",
]);

test("the patch exists and is non-empty", () => {
  const text = readFileSync(PATCH, "utf8");
  assert.ok(text.length > 0);
  assert.ok(text.startsWith("diff --git "), "a git diff");
});

test("the patch touches only the allowed files, deletes nothing and renames nothing", () => {
  const text = readFileSync(PATCH, "utf8");
  const files = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)];
  assert.ok(files.length > 0);
  for (const [, from, to] of files) {
    assert.equal(from, to, `no rename or copy: ${from} -> ${to}`);
    assert.ok(ALLOWED.has(to), `${to} is outside the briefed scope`);
  }
  assert.equal([...text.matchAll(/^deleted file mode /gmu)].length, 0, "no deleted file");
  assert.equal([...text.matchAll(/^new file mode /gmu)].length, 0, "no new file: every case lives in an existing registered file");
});

test("the patch carries the spelling-only wiring, the design-review alias, the usage text and the truthful GS-16 commit statement", () => {
  const text = readFileSync(PATCH, "utf8");
  for (const needle of ["proofPathSpellingOnly", "mirrorSpellingOnlyRefusal", "cause: \"spelling-only\"", "return mirrorSpellingOnlyRefusal(flags, expected)",
    "flag === \"--feature-id\" ? \"--feature\" : flag", "(alias: --proof-request)", "--feature for --feature-id wherever --feature-id is shown",
    "Addendum 2026-11-30 (C72 W6-FL", "approve-plan", "GS-16", "same design-approval proof as the close walk", "still need the human-guard override"]) assert.ok(text.includes(needle), needle);
});

test("the ADR decision text is only appended to, never rewritten", () => {
  const text = readFileSync(PATCH, "utf8");
  const adr = text.slice(text.indexOf("diff --git a/docs/adr/0096"), text.indexOf("diff --git a/plugins/pipeline-core/lib/guard/command-catalogue.mjs"));
  const removed = adr.split("\n").filter((line) => line.startsWith("-") && !line.startsWith("---"));
  assert.deepEqual(removed, [], "no ADR line is removed or changed");
});

test("the patch weakens no existing case: every removed line of a test file is a moved or unchanged one (no removed assertion)", () => {
  const text = readFileSync(PATCH, "utf8");
  for (const name of ["a-proof-path-compares-by-meaning-on-windows.test.mjs", "catalogue-admit-prescribed-lifecycle-verbs.test.mjs"]) {
    const start = text.indexOf(`diff --git a/plugins/pipeline-core/lib/pins/${name}`);
    assert.ok(start >= 0, name);
    const next = text.indexOf("\ndiff --git ", start + 1);
    const block = text.slice(start, next < 0 ? text.length : next);
    const removed = block.split("\n").filter((line) => line.startsWith("-") && !line.startsWith("---"));
    assert.deepEqual(removed, [], `${name}: nothing removed`);
  }
});
