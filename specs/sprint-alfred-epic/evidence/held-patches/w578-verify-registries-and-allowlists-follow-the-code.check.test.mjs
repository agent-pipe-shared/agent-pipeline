// SPDX-License-Identifier: SUL-1.0
// Check file of held patch w578 (candidate 33, C33-FV-RED-B1): plain node:test, no producer or product run.
// Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.
// The patch is stacked on the candidate 33 chain, so it does not apply to a plain checkout: the apply case is SKIPPED, never failed.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

const HERE = import.meta.dirname;
const ROOT = join(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "w578-verify-registries-and-allowlists-follow-the-code.patch");
const ALLOWED = Object.freeze([
  "harness/scripts/check-verify-suite-append.mjs",
  "harness/scripts/check-verify-suite-append.test.mjs",
  "harness/verify-suite-history-recovery.json",
  "harness/scripts/verify.mjs",
  "harness/verify-suites.json",
  "harness/config/verify-case-completion-augmentations.v1.json",
  "harness/config/verify-case-completion.v1.json",
  "harness/scripts/check-verify-case-completion.test.mjs",
  "harness/scripts/check-consumer-safe-paths.mjs",
  "harness/scripts/check-reference-paths.mjs",
  "plugins/pipeline-core/lib/gitleaks-core.mjs",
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

test("w578 (a) the patch exists and is not empty", () => {
  assert.ok(existsSync(PATCH), "the patch file exists");
  assert.ok(readFileSync(PATCH).length > 0, "the patch file is not empty");
  assert.ok(patchFiles().length > 0, "the patch names at least one file");
});

test("w578 (b) the patch touches only the files of the write list", () => {
  assert.deepEqual(patchFiles().map((entry) => entry.file).filter((file) => !ALLOWED.includes(file)), [], "no file outside the write list");
});

test("w578 (c) the patch adds the recorded test-file-move exception kind with its refusing cases and writes no real entry", () => {
  const files = patchFiles();
  const of = (name) => files.find((entry) => entry.file === name);
  const check = of("harness/scripts/check-verify-suite-append.mjs");
  assert.ok(check?.added.some((line) => line.includes("export function evaluateTestFileMove")), "the check exports the new witness");
  assert.ok(check?.added.some((line) => line.includes("pipeline.verify-suite-test-file-move-entry.v1")), "the entry kind has its own schema");
  assert.ok(check?.added.some((line) => line.includes("VSA-MOVE-ROWS")) && check.added.some((line) => line.includes("VSA-MOVE-ROW-CHANGED"))
    && check.added.some((line) => line.includes("VSA-MOVE-FILES")) && check.added.some((line) => line.includes("VSA-MOVE-AUTHORIZATION")),
  "the witness refuses two rows, a changed field or name, a wrong file state and a wrong commit or digest by name");
  assert.deepEqual(check?.removed.filter((line) => /VSA-|fail\(/u.test(line)), [], "no existing refusal line is removed");
  const test = of("harness/scripts/check-verify-suite-append.test.mjs");
  assert.deepEqual(test?.removed, [], "no existing case line is removed");
  for (const code of ["VSA-MOVE-ROW-CHANGED", "VSA-MOVE-ROWS", "VSA-MOVE-AUTHORIZATION", "VSA-MOVE-FILES", "VSA-MOVE-SHAPE", "VSA-MOVE-ENTRY"]) {
    assert.ok(test?.added.some((line) => line.includes(code)), `a refusing case asserts ${code}`);
  }
  assert.equal(of("harness/verify-suite-history-recovery.json"), undefined, "the real exception entry is written after apply, not here");
  for (const entry of files.filter((item) => item.file.endsWith(".test.mjs"))) {
    assert.deepEqual(entry.added.filter((line) => /\bskip\b|\.todo\b|assert\.ok\(true/u.test(line)), [], `${entry.file}: no case is skipped or neutralised`);
  }
});

test("w578 (d) the patch applies to the real HEAD", { skip: "stacked slice, base 3d090b8033a30b4800567da017f4c678a1acfe4b (the candidate 33 stack)" }, () => {
  const run = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
});
