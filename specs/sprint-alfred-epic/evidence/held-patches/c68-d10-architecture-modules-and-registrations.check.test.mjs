// SPDX-License-Identifier: SUL-1.0
// Delivery check of the held patch c68-d10-architecture-modules-and-registrations (candidate 68, bundle D10, AC-239 is the closest existing accepted criterion).
// It proves the patch exists, touches only the briefed files and carries the two effects that no other test of the repository can see before the patch is applied
// (the regenerated enforcement page holds no repository link into the plugin, the baseline records the per-module counts with their digest). It does NOT run
// `git apply` against the repository: the patch is a delta on the landed held patches c68-s7+c68-s1+c68-d1+c68-d2+c68-d3+c68-d4+c68-d5+c68-d6+c68-d8+c68-d9+c68-d11
// and applies only after them (see the notes). The behaviour is pinned by the cases the patch adds to the boundary-check suite and by the new ratchet suite.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const HERE = import.meta.dirname;
const PATCH = join(HERE, "c68-d10-architecture-modules-and-registrations.patch");
const ALLOWED = new Set([
  "architecture/fitness-model.json",
  "architecture/baseline.json",
  "architecture/map/index.md",
  "architecture/map/pipeline-core-lib.md",
  "architecture/map/pipeline-core.md",
  "architecture/map/overview.html",
  "scripts/architecture-boundary-check.mjs",
  "scripts/architecture-boundary-check.test.mjs",
  "plugins/pipeline-core/scripts/architecture-boundary-check.mjs",
  "plugins/pipeline-core/scripts/architecture-boundary-check.test.mjs",
  "plugins/pipeline-core/lib/architecture-contract-bypass-ratchet.mjs",
  "plugins/pipeline-core/lib/architecture-contract-bypass-ratchet.test.mjs",
  "harness/verify-suites.json",
  "plugins/pipeline-core/reader-inputs/product-capability-inventory.json",
  "plugins/pipeline-core/lib/pins/antigravity-global-refresh-recovers-and-installs-a-runner-view.test.mjs",
  "templates/prompts/goldfish-task.md",
  "harness/scripts/generate-enforcement-doc.mjs",
  "docs/enforcement.md",
]);

const sections = () => readFileSync(PATCH, "utf8").split(/^(?=diff --git )/mu).filter((part) => part.startsWith("diff --git "));
const sectionOf = (file) => sections().find((part) => part.startsWith(`diff --git a/${file} b/${file}`)) ?? "";
const addedLines = (part) => part.split("\n").filter((line) => line.startsWith("+") && !line.startsWith("+++"));
const removedLines = (part) => part.split("\n").filter((line) => line.startsWith("-") && !line.startsWith("---"));

test("the held patch exists and is not empty", { timeout: 60000 }, () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the held patch touches only the briefed files", { timeout: 60000 }, () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  const outside = [...new Set(touched)].filter((path) => !ALLOWED.has(path));
  assert.deepEqual(outside, [], `files outside the briefed set: ${outside.join(", ")}`);
});

test("the regenerated enforcement page names plugin files as code text, never as a repository link into plugins/pipeline-core", { timeout: 60000 }, () => {
  const page = sectionOf("docs/enforcement.md");
  assert.ok(page.length > 0, "the patch regenerates docs/enforcement.md");
  assert.deepEqual(addedLines(page).filter((line) => /\]\(\.\.\/plugins\/pipeline-core/u.test(line)), []);
  assert.ok(removedLines(page).some((line) => /\]\(\.\.\/plugins\/pipeline-core\/hooks/u.test(line)), "the old repository links are removed");
  assert.ok(addedLines(page).some((line) => line.includes("`<plugin root>/hooks/hooks.json`")), "the manifest is named relative to the installed plugin");
  assert.equal(addedLines(page).filter((line) => /^\+\| (?:Claude Code|Codex|Antigravity) \| `<plugin root>\/[^`]+` \| `[0-9a-f]{64}` \|$/u.test(line)).length, 3, "the manifest hash table stays, one row per runner");
});

test("the generator is the source of that page change, and the baseline records the per-module counts with their digest", { timeout: 60000 }, () => {
  assert.ok(sectionOf("harness/scripts/generate-enforcement-doc.mjs").length > 0, "the page is not a hand edit: the generator changed with it");
  const baseline = addedLines(sectionOf("architecture/baseline.json")).join("\n");
  assert.match(baseline, /"contractBypassByModule": \{/u);
  assert.match(baseline, /"contractBypassDigest": "[0-9a-f]{64}"/u);
});
