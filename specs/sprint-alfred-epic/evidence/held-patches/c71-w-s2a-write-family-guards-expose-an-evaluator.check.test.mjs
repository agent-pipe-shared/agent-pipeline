// SPDX-License-Identifier: SUL-1.0
// C71-W-S2A (ADR-0127 Decision 2, design slice S2a) delivery check: the held patch exists and touches only the briefed files.
// It does not run git apply: the patch is a delta on candidate 70, the first C71 slices and ADRs, every C71 slice through C71-T, the
// ADR-0127 addendum of 2026-11-29 and C71-U (the notes state the required order).

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";

const PATCH = new URL("./c71-w-s2a-write-family-guards-expose-an-evaluator.patch", import.meta.url);
const ALLOWED = new Set([
  "plugins/pipeline-core/hooks/guard-testpath.mjs",
  "plugins/pipeline-core/hooks/guard-devplan.mjs",
  "plugins/pipeline-core/hooks/guard-onboarding-consent-lock.mjs",
  "plugins/pipeline-core/hooks/guard-el01-tripwire.mjs",
  "plugins/pipeline-core/hooks/pretool-guard-table.mjs",
  "plugins/pipeline-core/hooks/pretool-dispatch.mjs",
  "plugins/pipeline-core/hooks/pretool-dispatch.parity.test.mjs",
  "plugins/pipeline-core/lib/guard-maintenance-window-kernel-closure.test.mjs",
  "plugins/pipeline-core/lib/guard-maintenance-window-kernel-paths-a.mjs",
  "docs/guard-maintenance-window-threat-model.md",
]);
const GUARDS = [
  "plugins/pipeline-core/hooks/guard-testpath.mjs",
  "plugins/pipeline-core/hooks/guard-devplan.mjs",
  "plugins/pipeline-core/hooks/guard-onboarding-consent-lock.mjs",
  "plugins/pipeline-core/hooks/guard-el01-tripwire.mjs",
];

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

test("the four guards each gain an exported evaluator and the patch creates no file and does not edit hooks.json", () => {
  const text = readFileSync(PATCH, "utf8");
  for (const path of GUARDS) assert.match(text, new RegExp(`^diff --git a/${escapeRegExp(path)} b/`, "mu"), `${path} must be in the patch`);
  assert.equal([...text.matchAll(/^\+export function evaluatePreToolUse\(input, ctx = \{\}\) \{$/gmu)].length, GUARDS.length, "one evaluator per guard");
  assert.doesNotMatch(text, /^diff --git a\/\S*hooks\.json /mu, "hooks.json is wired by a later slice, never by this one");
  assert.doesNotMatch(text, /^new file mode /mu, "no file is created: the evaluators live in the guards' own files");
});
