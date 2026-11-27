// SPDX-License-Identifier: SUL-1.0
// Delivery check of the held patch c68-d14-module-split-and-production-ratchet (candidate 68, bundle D14, AC-239 is the closest existing accepted criterion).
// It proves the patch exists, touches only the briefed files and carries the effects that no other test of the repository can see before the patch is applied
// (the production-only count, the name-prefix matcher, the footer contract file, the re-recorded baseline). It does NOT run `git apply` against the repository:
// the patch is a delta on the landed held patches c68-s7+c68-s1+c68-d1..d6+c68-d8..d13+registrations and applies only after them (see the notes). The behaviour is
// pinned by the cases the patch adds to the boundary-check and module-inventory suites.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const HERE = import.meta.dirname;
const PATCH = join(HERE, "c68-d14-module-split-and-production-ratchet.patch");
const ALLOWED = new Set([
  "architecture/fitness-model.json",
  "architecture/baseline.json",
  "architecture/map/index.md",
  "architecture/map/pipeline-core-lib.md",
  "architecture/map/pipeline-core-hooks.md",
  "architecture/map/pipeline-core-scripts.md",
  "architecture/map/overview.html",
  "architecture/map/pipeline-core-lib-critic.md",
  "architecture/map/pipeline-core-lib-design.md",
  "architecture/map/pipeline-core-lib-codex.md",
  "architecture/map/pipeline-core-lib-governance.md",
  "architecture/map/pipeline-core-lib-model.md",
  "architecture/map/pipeline-core-lib-agy.md",
  "architecture/map/pipeline-core-lib-architecture.md",
  "architecture/map/pipeline-core-lib-dispatch.md",
  "architecture/map/pipeline-core-lib-session.md",
  "architecture/map/pipeline-core-lib-security.md",
  "plugins/pipeline-core/lib/architecture-module-inventory.mjs",
  "plugins/pipeline-core/lib/architecture-contract-bypass-ratchet.mjs",
  "plugins/pipeline-core/lib/architecture-contract-bypass-ratchet.test.mjs",
  "plugins/pipeline-core/scripts/architecture-boundary-check.mjs",
  "plugins/pipeline-core/scripts/architecture-boundary-check.test.mjs",
  "plugins/pipeline-core/scripts/module-inventory.mjs",
  "plugins/pipeline-core/scripts/module-inventory.test.mjs",
  "plugins/pipeline-core/scripts/architecture-fitness.test.mjs",
  "plugins/pipeline-core/hooks/antigravity-pretool-guard.mjs",
  "plugins/pipeline-core/hooks/codex-pretool-guard.mjs",
  "plugins/pipeline-core/lib/human-guard-override-denial-footer.mjs",
]);

const sections = () => readFileSync(PATCH, "utf8").split(/^(?=diff --git )/mu).filter((part) => part.startsWith("diff --git "));
const sectionOf = (file) => sections().find((part) => part.startsWith(`diff --git a/${file} b/${file}`)) ?? "";
const addedLines = (part) => part.split("\n").filter((line) => line.startsWith("+") && !line.startsWith("+++"));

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

test("the ratchet counts production imports only, by the import rule's own test-file predicate, and the report keeps counting tests", { timeout: 60000 }, () => {
  const check = addedLines(sectionOf("plugins/pipeline-core/scripts/architecture-boundary-check.mjs")).join("\n");
  assert.ok(check.includes("if (productionOnly && isTestOrSupportFile(reach.file)) continue;"), "the filter reads the existing predicate, not a second one");
  assert.ok(check.includes("contractBypassReport({ listed, modules: bundle.modules, reaches }, true)"), "the ratchet reads the production count");
  assert.ok(check.includes("contractBypassReport(observed._measured, true)"), "the record route writes the production count");
  assert.ok(!/contractBypass: contractBypassReport\([^)]*true/u.test(check), "the report-only report is not filtered");
});

test("the matcher admits a wildcard in the last path segment, and the pins live in both suites", { timeout: 60000 }, () => {
  const matcher = addedLines(sectionOf("plugins/pipeline-core/lib/architecture-module-inventory.mjs")).join("\n");
  assert.ok(matcher.includes('segment.includes("*")') && matcher.includes("[^/]*"), "a last-segment wildcard that holds no slash");
  assert.ok(addedLines(sectionOf("plugins/pipeline-core/scripts/module-inventory.test.mjs")).some((line) => line.includes("a wildcard in the last path segment")));
  assert.ok(addedLines(sectionOf("plugins/pipeline-core/scripts/architecture-boundary-check.test.mjs")).some((line) => line.includes("OWN-WC")));
});

test("the baseline is re-recorded by the route for production imports only: every recorded count fell and the digest was rewritten", { timeout: 60000 }, () => {
  const section = sectionOf("architecture/baseline.json");
  const added = addedLines(section).join("\n");
  const removed = section.split("\n").filter((line) => line.startsWith("-") && !line.startsWith("---")).join("\n");
  const counts = (text) => Object.fromEntries([...text.matchAll(/"([a-z-]+)": (\d+),?$/gmu)].map((match) => [match[1], Number(match[2])]));
  assert.deepEqual(counts(added), { harness: 73, "pipeline-core": 7, "pipeline-core-guard": 90, "pipeline-core-hooks": 269, "pipeline-core-scripts": 1447, "repo-tools": 18 });
  const before = counts(removed);
  for (const [id, now] of Object.entries(counts(added))) assert.ok(now < before[id], `${id} fell from ${before[id]} to ${now}`);
  assert.match(added, /"contractBypassDigest": "[0-9a-f]{64}"/u);
  assert.ok(!/"(?:totalAcceptedViolations|cycleCount|boundaryCrossingsCount)"/u.test(added), "the other ratchet numbers are untouched");
});

test("the Antigravity guard and the split chunk pin are not touched, and no module page of a split was written", { timeout: 60000 }, () => {
  assert.equal(sectionOf("plugins/pipeline-core/hooks/antigravity-pretool-guard.mjs"), "", "item 2 is partial: the pin at antigravity-pretool-guard.test.mjs line 474 is outside the write scope");
  assert.equal(sections().filter((part) => /^diff --git a\/architecture\/map\/pipeline-core-lib-\S+\.md /u.test(part)).length, 0, "item 4 stopped on a dependency cycle");
});

test("the Codex guard reaches the denial predicate through a published contract file, and the contract is declared by the library page", { timeout: 60000 }, () => {
  const created = sectionOf("plugins/pipeline-core/lib/human-guard-override-denial-footer.mjs");
  assert.ok(created.includes("new file mode") && created.includes('export { denialsDeclareNoOverride } from "./human-guard-override-c34-2-core.mjs";'));
  assert.ok(addedLines(sectionOf("plugins/pipeline-core/hooks/codex-pretool-guard.mjs")).some((line) => line.includes("../lib/human-guard-override-denial-footer.mjs")));
  assert.ok(addedLines(sectionOf("architecture/map/pipeline-core-lib.md")).some((line) => line.includes("lib/human-guard-override-denial-footer.mjs")));
});
