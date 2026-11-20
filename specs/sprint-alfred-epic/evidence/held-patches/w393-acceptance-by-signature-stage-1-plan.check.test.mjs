// SPDX-License-Identifier: SUL-1.0
// C33-ACC2 check: the stage 1 plan of ADR-0106 (product acceptance in signature mode) is one document with exactly five level-2 sections,
// in order, and it carries no machine-absolute path and no e-mail address. Plain node:test, no product run.
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const DOCUMENT = "specs/sprint-alfred-epic/plans/c33/acceptance-by-signature-stage-1-plan-2026-11-20.md";
const HEADINGS = [
  "## A. What stage 1 specifies and what exists",
  "## B. Smallest design",
  "## C. Deciding guards and protected files",
  "## D. Slices in order",
  "## E. PO decisions and not verified",
];

const read = () => readFileSync(resolve(ROOT, DOCUMENT), "utf8");
const levelTwoHeadings = (text) => {
  const found = []; let fence = false;
  for (const line of text.split(/\r?\n/u)) {
    if (/^\s*(```|~~~)/u.test(line)) { fence = !fence; continue; }
    if (!fence && /^## /u.test(line)) found.push(line.replace(/\s+$/u, ""));
  }
  return found;
};

test("the plan document exists and is not empty", () => {
  assert.ok(existsSync(resolve(ROOT, DOCUMENT)), `${DOCUMENT} must exist`);
  assert.ok(statSync(resolve(ROOT, DOCUMENT)).size > 0, `${DOCUMENT} must not be empty`);
});

test("the plan carries exactly the five level-2 sections, once each and in order", () => {
  assert.deepEqual(levelTwoHeadings(read()), HEADINGS);
});

test("the plan names no machine-absolute path and no e-mail address", () => {
  const text = read();
  assert.doesNotMatch(text, /(^|[^A-Za-z0-9_])[A-Za-z]:[\\/]/u, "a drive-letter path");
  assert.doesNotMatch(text, /(^|[\s`"'(=])\/(home|Users|root|mnt|tmp|var|usr|opt|etc)\//u, "an absolute directory path");
  assert.doesNotMatch(text, /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/u, "an e-mail address");
});
