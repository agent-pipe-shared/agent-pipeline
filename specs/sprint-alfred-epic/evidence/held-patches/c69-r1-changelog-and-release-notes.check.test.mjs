// Check for C69-R1: the held patch exists, is non-empty and touches only the CHANGELOG and the release notes draft.
// The patch is a delta on top of the held patch c69, so this test does not run git apply against the repository.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const patchPath = join(here, "c69-r1-changelog-and-release-notes.patch");
const ALLOWED = new Set(["CHANGELOG.md", "specs/sprint-alfred-epic/plans/release-notes-0.7.0-draft.md"]);

test("the held patch exists and is non-empty", () => {
  assert.ok(existsSync(patchPath), "patch file is missing");
  assert.ok(statSync(patchPath).size > 0, "patch file is empty");
});

test("the held patch touches only the CHANGELOG and the release notes draft", () => {
  const text = readFileSync(patchPath, "utf8");
  const files = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gm)].flatMap((m) => [m[1], m[2]]);
  assert.ok(files.length > 0, "patch has no diff headers");
  for (const f of files) assert.ok(ALLOWED.has(f), `patch touches an unlisted file: ${f}`);
  assert.ok(files.includes("CHANGELOG.md"), "patch does not change CHANGELOG.md");
});
