// Held-patch check for w332-user-docs-outside-view.patch (AC-108).
// Plain node:test, no product run: the patch exists, applies to the repository
// root and touches only docs/usage.md and README.md.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";

const here = import.meta.dirname;
const repoRoot = path.resolve(here, "..", "..", "..", "..");
const patch = path.join(here, "w332-user-docs-outside-view.patch");

test("the patch exists and is non-empty", () => {
  assert.ok(existsSync(patch), "patch file is missing");
  assert.ok(statSync(patch).size > 0, "patch file is empty");
});

test("git apply --check against the repository root exits 0", () => {
  const r = spawnSync("git", ["apply", "--check", patch], { cwd: repoRoot, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
});

test("the patch touches only docs/usage.md and README.md", () => {
  const r = spawnSync("git", ["apply", "--numstat", patch], { cwd: repoRoot, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const files = r.stdout.split("\n").filter(Boolean).map((l) => l.split("\t")[2]).sort();
  assert.deepEqual(files, ["README.md", "docs/usage.md"]);
});
