// SPDX-License-Identifier: SUL-1.0
// C72 W6-GS (criterion binding AC-264, closest accepted criterion): shape check of the held patch.
// The patch is a delta on top of the full C72 chain through W6-CB2, so it is NOT applied here (git apply is
// not run against the repository); this file only proves the patch exists, touches only the gate-strength
// test file, and states the documented-intent rule (no due date) with its machine proof.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PATCH = join(HERE, "c72-w6gs-the-preflight-closure-exceptions-are-a-documented-intent-rule.patch");
const ALLOWED = new Set(["plugins/pipeline-core/hooks/guard-gate-strength.test.mjs"]);

function patchText() {
  assert.ok(existsSync(PATCH), "the held patch file exists");
  return readFileSync(PATCH, "utf8");
}

function touchedPaths(text) {
  const paths = new Set();
  for (const match of text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)) { paths.add(match[1]); paths.add(match[2]); }
  return [...paths].sort();
}

test("the held patch exists and is non-empty", () => {
  assert.ok(existsSync(PATCH), "the held patch file exists");
  assert.ok(statSync(PATCH).size > 0, "the held patch file is non-empty");
});

test("the held patch touches only the gate-strength test file", () => {
  const touched = touchedPaths(patchText());
  assert.ok(touched.length > 0, "the patch names at least one file");
  for (const path of touched) assert.ok(ALLOWED.has(path), `${path} is outside the briefed scope`);
});

test("the patch drops the due dates, adds decision and intendedWrite, and keeps exactly the two exception paths", () => {
  const text = patchText();
  const removed = text.split("\n").filter((line) => /^-[^-]/u.test(line)).join("\n");
  const added = text.split("\n").filter((line) => /^\+[^+]/u.test(line)).join("\n");
  assert.match(removed, /due: "2026-11-30"/u, "the due dates are removed");
  assert.doesNotMatch(added, /due: "/u, "no due date is added back");
  assert.match(added, /decision: "D89 \+ C72 GST33b, PO 2026-11-30"/u);
  assert.match(added, /intendedWrite:/u);
  assert.match(added, /GST33_EXCEPTION_READ_ENTRY_POINTS/u, "the read-entry-point allow-list is added");
  assert.doesNotMatch(added, /^\+\s+\["lib\/(?!critic-course-admission\.mjs|dispatch-budget-launch-observation\.mjs)[^"]+", \{/mu, "no third exception path is added");
});
