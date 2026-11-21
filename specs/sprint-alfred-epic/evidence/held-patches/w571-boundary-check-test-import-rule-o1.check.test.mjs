// SPDX-License-Identifier: SUL-1.0
// Check file of held patch w571 (candidate 33, C33-O1, ADR-0109 implementing ADR-0107 Decision 4): plain node:test, no product run.
// Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.
// The patch is stacked on the candidate 33 chain, so it does not apply to a plain checkout: the apply case is SKIPPED, never failed.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

const HERE = import.meta.dirname;
const ROOT = join(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "w571-boundary-check-test-import-rule-o1.patch");
const ALLOWED = Object.freeze([
  "docs/adr/0109-the-boundary-check-implements-the-test-import-rule.md",
  "docs/adr/README.md",
  "plugins/pipeline-core/scripts/architecture-boundary-check.mjs",
  "plugins/pipeline-core/scripts/architecture-boundary-check.test.mjs",
  "scripts/arch-release-numbers.mjs",
  "scripts/arch-release-numbers.test.mjs",
]);

/** The patch split per file: { file, added: [lines], removed: [lines] } from the unified diff text. */
function patchFiles() {
  const files = [];
  let current = null;
  for (const line of readFileSync(PATCH, "utf8").split("\n")) {
    const head = /^diff --git a\/(\S+) b\/(\S+)$/u.exec(line);
    if (head) { current = { file: head[2], added: [], removed: [] }; files.push(current); continue; }
    if (!current || line.startsWith("+++") || line.startsWith("---")) continue;
    if (line.startsWith("+")) current.added.push(line.slice(1));
    else if (line.startsWith("-")) current.removed.push(line.slice(1));
  }
  return files;
}
const fileOf = (name) => patchFiles().find((entry) => entry.file === name);

test("w571 (a) the patch exists and is not empty", () => {
  assert.ok(existsSync(PATCH), "the patch file exists");
  assert.ok(readFileSync(PATCH).length > 0, "the patch file is not empty");
  assert.ok(patchFiles().length > 0, "the patch names at least one file");
});

test("w571 (b) the patch touches only the files of the write list", () => {
  assert.deepEqual(patchFiles().map((entry) => entry.file).sort(), [...ALLOWED].sort());
});

test("w571 (c) the patch adds ADR-0109 and its index row, the test-support name rule and the skip of a test's dependency finding, and cases", () => {
  const adr = fileOf("docs/adr/0109-the-boundary-check-implements-the-test-import-rule.md");
  assert.ok(adr && adr.removed.length === 0, "ADR-0109 is a new file");
  const adrText = adr.added.join("\n");
  assert.match(adrText, /\*\*Status:\*\* accepted \(2026-11-21/u, "accepted, dated 2026-11-21");
  assert.match(adrText, /ADR-0107\]\(0107-[^)]*\) Decision 4/u, "it names the decision it implements");
  assert.match(adrText, /no new key/iu, "no new key");
  assert.match(adrText, /no new field/iu, "no new field");
  assert.match(adrText, /loosening only/iu, "the compatibility direction");
  assert.match(adrText, /\*\.fixture\.<ext>/u, "the test-support names");
  assert.match(adrText, /test-\*-fixture\.<ext>/u, "the test-support names");
  const index = fileOf("docs/adr/README.md");
  assert.equal(index.removed.length, 0, "the index only gains a row");
  assert.equal(index.added.length, 1, "one row");
  assert.match(index.added[0], /^\| \[0109\]\(0109-the-boundary-check-implements-the-test-import-rule\.md\) \|.*\| accepted \| 2026-11-21 \|$/u, "the ADR-0109 row");

  const check = fileOf("plugins/pipeline-core/scripts/architecture-boundary-check.mjs").added.join("\n");
  assert.match(check, /TEST_SUPPORT_NAME\s*=/u, "the test-support name rule is added");
  assert.match(check, /\\\.fixture\\\./u, "*.fixture.<ext>");
  assert.match(check, /test-\[\^\/\]\+-fixture/u, "test-*-fixture.<ext>");
  assert.match(check, /if \(isTestOrSupportFile\(file\)\) continue;/u, "a test file's import is not a forbidden-dependency finding");
  assert.match(check, /!isTestOrSupportFile\(file\)\) \{/u, "the hard line bound exempts a test-support name");
  assert.ok(!/POLICY_KEYS/u.test(check), "the closed policy key set is not touched");

  const cases = fileOf("plugins/pipeline-core/scripts/architecture-boundary-check.test.mjs").added.filter((line) => /^test\("O1-0\d /u.test(line));
  assert.equal(cases.length, 6, "six new O1 cases");
  assert.match(check, /isTestOrSupportFile/u, "a test-support name is a test only for the import rule and the line bound");
  const checkFile = fileOf("plugins/pipeline-core/scripts/architecture-boundary-check.mjs");
  assert.ok(!checkFile.removed.some((line) => /const isTestFile\b/u.test(line)) && !checkFile.added.some((line) => /const isTestFile\b/u.test(line)), "the shared isTestFile predicate is neither removed nor re-added (not widened)");
  const numbers = fileOf("scripts/arch-release-numbers.mjs").added.join("\n");
  assert.match(numbers, /isTestSupportName\(target\)/u, "row 5 leaves out the test-support names");
  assert.ok(fileOf("scripts/arch-release-numbers.test.mjs").added.some((line) => /^test\("REL1-06 /u.test(line)), "a case for row 5");
});

test("w571 (d) the patch applies to the real HEAD", { skip: "stacked slice, base a5109f79" }, () => {
  const run = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
});
