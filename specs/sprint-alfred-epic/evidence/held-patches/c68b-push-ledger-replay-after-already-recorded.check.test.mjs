// SPDX-License-Identifier: SUL-1.0
// C68C (AC-239): shape check of the held patch c68b-push-ledger-replay-after-already-recorded.patch. It runs no product code and does not apply the patch: the
// patch is a delta on the already delivered held patch c68b (and its follow-up), so it applies only after those (see the notes file for the order).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const PATCH = fileURLToPath(new URL("./c68b-push-ledger-replay-after-already-recorded.patch", import.meta.url));

const ALLOWED = Object.freeze([
  "plugins/pipeline-core/scripts/pipeline-state-c34-15.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-12.mjs",
  "harness/scripts/pipeline-state-external-push-ledger.test.mjs",
  "plugins/pipeline-core/scripts/critical-human-proof-gate.test.mjs",
]);

function patchText() { return readFileSync(PATCH, "utf8"); }

function touchedFiles(text) {
  const files = new Set();
  for (const match of text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)) { files.add(match[1]); files.add(match[2]); }
  return [...files].sort();
}

test("the held patch exists and is not empty", () => {
  const stat = statSync(PATCH);
  assert.equal(stat.isFile(), true);
  assert.ok(stat.size > 0, "the patch is empty");
  assert.match(patchText(), /^diff --git /mu);
});

test("the held patch touches only the named files, and the fix and its cases are in it", () => {
  const touched = touchedFiles(patchText());
  assert.ok(touched.length > 0);
  for (const file of touched) assert.ok(ALLOWED.includes(file), `${file} is outside the briefed file set`);
  for (const file of ["plugins/pipeline-core/scripts/pipeline-state-c34-15.mjs", "harness/scripts/pipeline-state-external-push-ledger.test.mjs"]) {
    assert.ok(touched.includes(file), `${file} is missing from the patch`);
  }
});

test("the patch adds the ledger-backed already-recorded rule and never touches the push guard or the ledger library", () => {
  const text = patchText();
  const added = text.split("\n").filter((line) => line.startsWith("+") && !line.startsWith("+++")).join("\n");
  assert.match(added, /externalLedgerHoldsProof/u, "the shared ledger read is missing");
  assert.match(added, /PSXL06/u, "the half-written-state case is missing");
  assert.equal(/guard-push|external-push-ledger\.mjs/u.test(touchedFiles(text).join("\n")), false, "the push guard or the ledger library was touched");
});
