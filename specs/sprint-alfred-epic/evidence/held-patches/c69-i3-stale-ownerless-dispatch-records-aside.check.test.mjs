// SPDX-License-Identifier: SUL-1.0
// C69 I3 (AC-239 binding): the held patch exists, is not empty and touches only files of its write scope.
// It does not run `git apply` against the repository: the patch is the delta on top of the held patch c69b (see the notes for the order).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import test from "node:test";

const PATCH = new URL("./c69-i3-stale-ownerless-dispatch-records-aside.patch", import.meta.url);
const ALLOWED = [
  "plugins/pipeline-core/lib/routine-repair.mjs",
  "plugins/pipeline-core/lib/routine-repair.test.mjs",
  "plugins/pipeline-core/lib/stale-dispatch-record-aside.mjs",
  "plugins/pipeline-core/lib/stale-dispatch-record-aside.test.mjs",
  "plugins/pipeline-core/scripts/routine-repair.mjs",
];
// The change lives in these three; the two stale-dispatch-record-aside files are admitted by the write scope but were not needed
// (the selection and the move fit in routine-repair.mjs, which stays under 1000 lines).
const REQUIRED = [
  "plugins/pipeline-core/lib/routine-repair.mjs",
  "plugins/pipeline-core/lib/routine-repair.test.mjs",
  "plugins/pipeline-core/scripts/routine-repair.mjs",
];

const touchedFiles = () => {
  const touched = new Set();
  for (const line of readFileSync(PATCH, "utf8").split("\n")) {
    const header = /^diff --git a\/(.+) b\/(.+)$/u.exec(line);
    if (header !== null) { touched.add(header[1]); touched.add(header[2]); }
  }
  return [...touched].sort();
};

test("C69 I3 the patch exists and is not empty", () => {
  assert.ok(statSync(PATCH).isFile());
  assert.ok(statSync(PATCH).size > 0);
});

test("C69 I3 the patch touches only files of its write scope, and the three that carry the change", () => {
  const touched = touchedFiles();
  assert.deepEqual(touched.filter((file) => !ALLOWED.includes(file)), [], "a file outside the write scope");
  assert.deepEqual(REQUIRED.filter((file) => !touched.includes(file)), [], "a file that carries the change is missing from the patch");
});
