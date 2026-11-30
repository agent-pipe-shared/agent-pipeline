// SPDX-License-Identifier: SUL-1.0
// C73 FD (AC-264 closest): the held patch exists and touches only the module map's publicContracts list.
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import test from "node:test";

const PATCH = new URL("./c73-fd-the-architecture-ratchet-does-not-grow.patch", import.meta.url);
const ALLOWED = [/^plugins\/pipeline-core\/lib\/guard\//u, /^plugins\/pipeline-core\/hooks\//u, /^plugins\/pipeline-core\/scripts\//u, /^architecture\/map\/[^/]+\.md$/u];

test("the patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the patch touches only importing files or the module map", () => {
  const files = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\//gmu)].map((m) => m[1]);
  assert.ok(files.length > 0);
  for (const file of files) assert.ok(ALLOWED.some((re) => re.test(file)), `unexpected file ${file}`);
});

test("the patch never edits the ratchet numbers", () => {
  const files = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\//gmu)].map((m) => m[1]);
  assert.ok(!files.includes("architecture/baseline.json"));
});

test("the map change only adds publicContracts lines", () => {
  const added = readFileSync(PATCH, "utf8").split("\n").filter((l) => l.startsWith("+") && !l.startsWith("+++"));
  assert.ok(added.length > 0);
  for (const line of added) assert.match(line, /^\+  - plugins\/pipeline-core\/lib\/[a-z0-9-]+\.mjs$/u);
});
