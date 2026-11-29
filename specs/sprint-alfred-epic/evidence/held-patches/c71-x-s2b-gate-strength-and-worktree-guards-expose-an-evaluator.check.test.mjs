// SPDX-License-Identifier: SUL-1.0
// C71-X-S2B (ADR-0127 Decision 2, design slice S2b) delivery check: the held patch exists and touches only the briefed files.
// It does not run git apply: the patch is a delta on candidate 70, the first C71 slices and ADRs, every C71 slice through C71-T, the
// ADR-0127 addendum of 2026-11-29, C71-U and C71-V (the notes state the required order).

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";

const PATCH = new URL("./c71-x-s2b-gate-strength-and-worktree-guards-expose-an-evaluator.patch", import.meta.url);
const GATE = "plugins/pipeline-core/hooks/guard-gate-strength.mjs";
const WORKTREE = "plugins/pipeline-core/hooks/guard-worktree-isolation.mjs";
const SUITE = "plugins/pipeline-core/hooks/guard-evaluate-equality-s2b.test.mjs";
const ALLOWED = new Set([GATE, WORKTREE, SUITE]);

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\/]/gu, "\\$&");

test("the held patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the held patch touches only the briefed files", () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(touched.length > 0, "no diff header found");
  for (const path of touched) assert.ok(ALLOWED.has(path), `unexpected path in the patch: ${path}`);
});

test("both guards gain an exported evaluator, the equality suite is the only new file, and hooks.json is not edited", () => {
  const text = readFileSync(PATCH, "utf8");
  for (const path of [GATE, WORKTREE, SUITE]) assert.match(text, new RegExp(`^diff --git a/${escapeRegExp(path)} b/`, "mu"), `${path} must be in the patch`);
  assert.equal([...text.matchAll(/^\+export async function evaluatePreToolUse\(input, ctx = \{\}\) \{$/gmu)].length, 2, "one evaluator per guard");
  assert.doesNotMatch(text, /^diff --git a\/\S*hooks\.json /mu, "hooks.json is wired by a later slice, never by this one");
  assert.equal([...text.matchAll(/^new file mode /gmu)].length, 1, "exactly one file is created: the equality suite");
});
