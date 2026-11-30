// SPDX-License-Identifier: SUL-1.0
// C73 G6 (AC-264, closest existing accepted criterion; PRD and Spec unchanged): a plain node:test check of the held patch next to this file. It does not run git apply against the repository:
// the patch is a delta on the integration head c73-int2 (26d79f26d), so it applies only after that head; the notes state the order.
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const PATCH = fileURLToPath(new URL("./c73-g6-the-antigravity-adapter-keeps-its-override-proof-and-prints-windows-forms.patch", import.meta.url));
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/human-command-render.mjs",
  "plugins/pipeline-core/lib/copy-safe-command.mjs",
  "plugins/pipeline-core/lib/copy-safe-command.test.mjs",
  "plugins/pipeline-core/lib/human-approval-trace.mjs",
  "plugins/pipeline-core/lib/human-approval-trace.test.mjs",
  "plugins/pipeline-core/lib/audit-proof-collection.mjs",
  "plugins/pipeline-core/lib/audit-bundle.mjs",
  "plugins/pipeline-core/lib/audit-bundle.test.mjs",
  "plugins/pipeline-core/lib/human-guard-override-c34-6-core.mjs",
  "plugins/pipeline-core/lib/human-guard-override-c34-7-core.mjs",
  "templates/prompts/critic-review.md",
  "plugins/pipeline-core/templates/prompts/critic-review.md",
  "plugins/pipeline-core/lib/architecture-fitness-evaluators.mjs",
  "plugins/pipeline-core/scripts/architecture-fitness.test.mjs",
]);
const text = () => readFileSync(PATCH, "utf8");
const touched = () => [...text().matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].map((match) => { assert.equal(match[1], match[2], "no rename or copy"); return match[2]; });

test("the held patch exists and is not empty", () => {
  assert.ok(statSync(PATCH).size > 0);
  assert.match(text(), /^diff --git /mu);
});

test("the held patch touches only the files of the slice's write scope", () => {
  const files = touched();
  assert.ok(files.length > 0);
  assert.deepEqual(files.filter((file) => !ALLOWED.has(file)), [], "a file outside the allowed list");
  assert.equal(new Set(files).size, files.length, "each file once");
});

test("the Critic template names its verdict block in both copies, with the same added lines", () => {
  const added = (file) => {
    const start = text().indexOf(`diff --git a/${file} b/${file}`); assert.ok(start >= 0, file);
    const end = text().indexOf("\ndiff --git ", start + 1);
    return text().slice(start, end < 0 ? undefined : end).split("\n").filter((line) => line.startsWith("+") && !line.startsWith("+++")).join("\n");
  };
  const canonical = added("templates/prompts/critic-review.md"); const vendored = added("plugins/pipeline-core/templates/prompts/critic-review.md");
  assert.equal(vendored, canonical, "the vendored copy stays byte-identical to the canonical one");
  for (const key of ["findings", "deliberately_not_flagged", "trajectory_verdict", "trajectory_evidence", "briefing_violations", "pass"]) assert.ok(canonical.includes(`\`${key}\``), key);
});

test("the patch leaves the guard files and the shared record-only definition alone", () => {
  for (const file of touched()) assert.doesNotMatch(file, /lib\/guard\/|hooks\/|record-only-paths|human-guard-override-c34-[1-5]-core/u, file);
});
