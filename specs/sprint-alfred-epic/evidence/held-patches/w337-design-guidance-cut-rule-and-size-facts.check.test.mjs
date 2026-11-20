// Held-patch check for w337-design-guidance-cut-rule-and-size-facts.patch (AC-108).
// Plain node:test, no producer or product run: the patch exists, applies to the
// repository root (or is already part of the tree) and touches only the design
// course, the PRD template and the skeleton comment with its test.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";

const here = import.meta.dirname;
const repoRoot = path.resolve(here, "..", "..", "..", "..");
const patch = path.join(here, "w337-design-guidance-cut-rule-and-size-facts.patch");

test("the patch exists and is non-empty", () => {
  assert.ok(existsSync(patch), "patch file is missing");
  assert.ok(statSync(patch).size > 0, "patch file is empty");
});

test("git apply --check against the repository root exits 0 (or the patch is already part of the tree)", () => {
  const forward = spawnSync("git", ["apply", "--check", patch], { cwd: repoRoot, encoding: "utf8" });
  if (forward.status === 0) return;
  // Already part of the tree (later chain commits may have changed the same files, so a reverse check is not reliable): every touched file carries a line this patch added.
  const sections = readFileSync(patch, "utf8").split(/^diff --git /mu).slice(1);
  assert.ok(sections.length > 0, forward.stderr);
  for (const section of sections) {
    const file = /^a\/(\S+) b\//u.exec(section)?.[1];
    const added = section.split("\n").filter((line) => line.startsWith("+") && !line.startsWith("+++")).map((line) => line.slice(1).trim()).filter((line) => line.length >= 30);
    assert.ok(added.some((line) => readFileSync(path.join(repoRoot, file), "utf8").includes(line)), `${file} neither takes the patch nor carries a line it added: ${forward.stderr}`);
  }
});

test("the patch touches only the named guidance files and the skeleton test", () => {
  const r = spawnSync("git", ["apply", "--numstat", patch], { cwd: repoRoot, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const files = r.stdout.split("\n").filter(Boolean).map((l) => l.split("\t")[2]).sort();
  const allowed = new Set([
    "plugins/pipeline-core/skills/pipeline-start/references/design-course.md",
    "plugins/pipeline-core/lib/design-authoring.mjs",
    "plugins/pipeline-core/lib/design-authoring.test.mjs",
    "templates/prd.md",
    "plugins/pipeline-core/templates/prd.md",
  ]);
  assert.ok(files.length > 0, "the patch touches no file");
  for (const file of files) assert.ok(allowed.has(file), `${file} is outside the allowed files`);
});
