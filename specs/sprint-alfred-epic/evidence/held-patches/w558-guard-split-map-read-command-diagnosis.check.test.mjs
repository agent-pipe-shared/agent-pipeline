// Check for held patch w558: the guard split map and its contract test name the relocated
// read-command-diagnosis module. The patch is based on the candidate-33 stack, not on the real
// HEAD, so the apply case is skipped by design (never failed).
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const PATCH = join(import.meta.dirname, "w558-guard-split-map-read-command-diagnosis.patch");
const ALLOWED = [
  "harness/guard-split-map.json",
  "plugins/pipeline-core/lib/guard/guard-split-contract.test.mjs",
];

function patchText() {
  assert.ok(existsSync(PATCH), "the patch file exists");
  const text = readFileSync(PATCH, "utf8");
  assert.ok(text.length > 0, "the patch file is non-empty");
  return text;
}

test("W558-a the patch exists and is non-empty", () => {
  patchText();
});

test("W558-b the patch touches only the two write-list paths", () => {
  const files = [...patchText().matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gm)].map((m) => m[2]).sort();
  assert.deepEqual(files, [...ALLOWED].sort());
});

test("W558-c the patch adds the map entry and restates the module count 24 to 25", () => {
  const text = patchText();
  assert.match(text, /^\+\s*"read-command-diagnosis": \{$/m);
  assert.match(text, /^-.*assert\.equal\(moduleNames\.length, 24,/m);
  assert.match(text, /^\+.*assert\.equal\(moduleNames\.length, 25,/m);
});

test("W558-d the apply case is skipped, not failed (patch base is the stack)", { skip: "patch base is the candidate-33 stack, not the real HEAD" }, () => {});
