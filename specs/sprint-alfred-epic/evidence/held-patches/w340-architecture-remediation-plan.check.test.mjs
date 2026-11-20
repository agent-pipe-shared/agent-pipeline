// SPDX-License-Identifier: SUL-1.0
// Purpose: the check of slice C33-AFR (AC-108): the architecture remediation plan document exists, carries the six required
//          level-2 sections in order, and holds no machine-absolute path and no e-mail address. Plain node:test, no product run.
// Usage:   node --test specs/sprint-alfred-epic/evidence/held-patches/w340-architecture-remediation-plan.check.test.mjs
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { test } from "node:test";

const DOCUMENT = new URL("../../plans/architecture-remediation-plan-2026-11-20.md", import.meta.url);
const HEADINGS = [
  "## A. Measurements",
  "## B. Target architecture",
  "## C. Drift-safety analysis",
  "## D. Staged plan",
  "## E. User-repository compatibility",
  "## F. Decisions and unverified items",
];

const read = () => readFileSync(DOCUMENT, "utf8");

test("the plan document exists and is non-empty", () => {
  assert.ok(statSync(DOCUMENT).isFile(), "the plan document is a regular file");
  assert.ok(read().trim().length > 0, "the plan document is not empty");
});

test("the plan document carries the six level-2 sections A to F, each once, in order", () => {
  const lines = read().split(/\r?\n/u);
  let previous = -1;
  for (const heading of HEADINGS) {
    const at = lines.reduce((found, line, index) => (line === heading ? [...found, index] : found), []);
    assert.equal(at.length, 1, `exactly one level-2 heading line "${heading}"`);
    assert.ok(at[0] > previous, `"${heading}" comes after the previous section`);
    previous = at[0];
  }
});

test("the plan document names no machine-absolute path and no e-mail address", () => {
  const text = read();
  assert.doesNotMatch(text, /(?<![A-Za-z0-9])[A-Za-z]:[\\/]/u, "no drive-letter path");
  assert.doesNotMatch(text, /(?:^|[\s"'`(=])\/(?:home|Users|root)\//mu, "no home-directory path");
  assert.doesNotMatch(text, /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/u, "no e-mail address");
});
