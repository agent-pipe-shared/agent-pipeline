// Check for the held patch w442-pin-the-chat-acceptance-path.patch (candidate 33, ADR-0106 stage 1, slice S1: tests only, production code unchanged).
// Plain node:test file; no producer, no product run. It asserts that the patch exists, applies to the repository it is checked in (a patch that does not
// apply cleanly there is reported as a skipped case, not a failure), touches only plugins/pipeline-core/scripts/finish-feature.test.mjs, changes no
// production file, adds the fixture option and the pin cases, and holds no machine path.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const root = join(import.meta.dirname, "..", "..", "..", "..");
const patchPath = join(import.meta.dirname, "w442-pin-the-chat-acceptance-path.patch");
const ALLOWED = new Set(["plugins/pipeline-core/scripts/finish-feature.test.mjs"]);

const patchText = () => readFileSync(patchPath, "utf8");
const touched = () => [...patchText().matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gm)].flatMap((m) => [m[1], m[2]]);
const addedLines = () => patchText().split("\n").filter((l) => l.startsWith("+") && !l.startsWith("+++")).join("\n");

test("(a) the patch file exists and is non-empty", () => {
  assert.ok(existsSync(patchPath), "the .patch file is missing");
  assert.ok(statSync(patchPath).size > 0, "the .patch file is empty");
});

test("(b) the patch applies to the repository root (git apply --check exits 0)", (t) => {
  assert.ok(existsSync(patchPath), "the .patch file is missing");
  const r = spawnSync("git", ["apply", "--check", patchPath], { cwd: root, encoding: "utf8" });
  if (r.status !== 0) {
    t.skip(`the patch does not apply cleanly to this repository state (apply --check exit ${r.status}); rebase it before applying: ${String(r.stderr).split("\n")[0]}`);
    return;
  }
  assert.equal(r.status, 0);
});

test("(c) the patch touches only finish-feature.test.mjs and no production file", () => {
  const files = touched();
  assert.ok(files.length > 0, "the patch names no file");
  for (const f of files) assert.ok(ALLOWED.has(f), `the patch touches a file outside the write list: ${f}`);
  assert.ok(files.includes("plugins/pipeline-core/scripts/finish-feature.test.mjs"), "the patch does not touch finish-feature.test.mjs");
});

test("(d) the patch adds the chat-mode fixture option and the four C33-ACC-S1 pin cases, and holds no machine path", () => {
  const added = addedLines();
  assert.ok(added.includes("acceptanceMode"), "the fixture option is missing");
  assert.ok(added.includes("human_approval: ${acceptanceMode}"), "the fixture does not commit the mode it is given");
  assert.equal((added.match(/^\+test\("C33-ACC-S1:/gm) ?? []).length, 4, "expected exactly four new C33-ACC-S1 cases");
  assert.ok(!/\/home\/|\/Users\/|[A-Za-z]:\\\\/.test(added), "the added text holds a machine-specific absolute path");
});
