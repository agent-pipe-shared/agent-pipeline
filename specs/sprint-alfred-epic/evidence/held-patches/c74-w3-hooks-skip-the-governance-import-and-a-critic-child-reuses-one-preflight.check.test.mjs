// SPDX-License-Identifier: SUL-1.0
// C74 W3 delivery check (AC-264 closest binding): the held patch exists, is non-empty, and touches only the files the briefing names.
// It does not run git apply against the repository: the patch is a delta on c73b-int head 169f326e5 (see the notes for the order).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PATCH = join(HERE, "c74-w3-hooks-skip-the-governance-import-and-a-critic-child-reuses-one-preflight.patch");

const ALLOWED = [
  /^plugins\/pipeline-core\/hooks\/pretool-dispatch(?:-[a-z0-9-]+)?(?:\.test)?\.mjs$/u,
  /^plugins\/pipeline-core\/hooks\/pretool-guard-table(?:\.test)?\.mjs$/u,
  /^plugins\/pipeline-core\/lib\/governance-scope\.mjs$/u,
  /^plugins\/pipeline-core\/hooks\/[a-z0-9-]+\.mjs$/u,
  /^plugins\/pipeline-core\/lib\/pipeline-start-preflight-observe-core(?:[a-z0-9-]*)(?:\.test)?\.mjs$/u,
  /^plugins\/pipeline-core\/scripts\/pipeline-start-preflight(?:[a-z0-9-]*)(?:\.test)?\.mjs$/u,
  /^harness\/config\/verify-case-completion-augmentations\.v1\.json$/u,
];

test("C74W3-CHK-1 the patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).isFile());
  assert.ok(statSync(PATCH).size > 0);
});

test("C74W3-CHK-2 the patch touches only the files the briefing names", () => {
  const files = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(files.length > 0, "the patch names at least one file");
  const outside = [...new Set(files)].filter((file) => !ALLOWED.some((pattern) => pattern.test(file)));
  assert.deepEqual(outside, [], "files outside the briefed scope");
});

test("C74W3-CHK-3 the patch carries the lazy enrollment import and its latency case", () => {
  const text = readFileSync(PATCH, "utf8");
  assert.match(text, /plugins\/pipeline-core\/lib\/governance-scope\.mjs/u);
  assert.match(text, /LAT-4/u);
});
