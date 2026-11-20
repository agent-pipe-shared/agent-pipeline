// SPDX-License-Identifier: SUL-1.0
/**
 * w392 / C33-KCL2 check: the kernel-closure violations plan (AC-108) is a document, so this plain node:test file pins
 * only its shape -- it exists and is non-empty, carries exactly the five level-2 sections of the briefing once each and in
 * order, and contains neither a machine-absolute path (a drive letter or a home directory) nor an e-mail address.
 * No product code runs here. Run: node --test specs/sprint-alfred-epic/evidence/held-patches/w392-kernel-closure-violations-plan.check.test.mjs
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// specs/sprint-alfred-epic/evidence/held-patches/ -> repository root
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const DOCUMENT = "specs/sprint-alfred-epic/plans/c33/kernel-closure-violations-plan-2026-11-20.md";
const SECTIONS = Object.freeze([
  "## A. The eight violations",
  "## B. Cascade measurement",
  "## C. Slices in order",
  "## D. Known limitations",
  "## E. Not verified",
]);

const read = () => readFileSync(join(REPO_ROOT, DOCUMENT), "utf8");

/** The level-2 headings outside fenced code blocks, trimmed of trailing whitespace. */
function level2Headings(text) {
  const found = [];
  let fenced = false;
  for (const line of text.split(/\r?\n/u)) {
    if (/^\s*(?:```|~~~)/u.test(line)) { fenced = !fenced; continue; }
    if (!fenced && /^##(?!#)\s/u.test(line)) found.push(line.trimEnd());
  }
  return found;
}

test("the plan document exists and is non-empty", () => {
  const path = join(REPO_ROOT, DOCUMENT);
  assert.ok(existsSync(path), `${DOCUMENT} exists`);
  assert.ok(statSync(path).isFile(), `${DOCUMENT} is a regular file`);
  assert.ok(statSync(path).size > 0, `${DOCUMENT} is non-empty`);
});

test("the plan document carries exactly the five level-2 sections, once each and in order", () => {
  assert.deepEqual(level2Headings(read()), [...SECTIONS]);
});

test("the plan document names no machine-absolute path and no e-mail address", () => {
  const text = read();
  assert.doesNotMatch(text, /(?<![A-Za-z0-9])[A-Za-z]:[\\/]/u, "no drive-letter path");
  assert.doesNotMatch(text, /(?:^|[\s`"'(=])\/(?:home|Users|root)\//mu, "no POSIX home-directory path");
  assert.doesNotMatch(text, /\/mnt\/[a-z]\//u, "no mounted-drive path");
  assert.doesNotMatch(text, /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/u, "no e-mail address");
});
