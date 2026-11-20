// Check for the analysis document of candidate 33 slice C33-GFB1 (AC-108).
// Plain node:test, no product run: it reads one markdown file and asserts its shape.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..", "..", "..", "..");
const DOC = join(repoRoot, "specs", "sprint-alfred-epic", "plans", "c33", "greenfield-blockers-analysis-2026-11-20.md");

const HEADINGS = [
  "## A. Status of each observation",
  "## B. Root cause of the close stop",
  "## C. Half-applied Result bootstrap",
  "## D. Fix slices in order",
  "## E. What the greenfield test needs",
  "## F. Not verified",
];
const STATUS_WORDS = ["FIXED ALREADY", "STILL OPEN", "NOT DECIDABLE HERE"];

function load() {
  return readFileSync(DOC, "utf8");
}

test("the analysis document exists and is non-empty", () => {
  assert.ok(existsSync(DOC), "document is missing");
  assert.ok(statSync(DOC).size > 0, "document is empty");
});

test("the document carries the six level-2 sections A to F once each and in order", () => {
  const lines = load().split(/\r?\n/);
  const level2 = lines.filter((l) => /^## /.test(l));
  for (const h of HEADINGS) {
    assert.equal(level2.filter((l) => l.trimEnd() === h).length, 1, `heading must appear exactly once: ${h}`);
  }
  const order = level2.filter((l) => HEADINGS.includes(l.trimEnd())).map((l) => l.trimEnd());
  assert.deepEqual(order, HEADINGS);
});

test("section A is a table with one row per observation 1 to 10 and a status word", () => {
  const text = load();
  const start = text.indexOf(HEADINGS[0]);
  const end = text.indexOf(HEADINGS[1]);
  assert.ok(start >= 0 && end > start);
  const section = text.slice(start, end);
  for (let n = 1; n <= 10; n += 1) {
    const row = section.split(/\r?\n/).find((l) => new RegExp(`^\\|\\s*${n}\\s*\\|`).test(l));
    assert.ok(row, `section A has no table row for observation ${n}`);
    assert.ok(STATUS_WORDS.some((w) => row.includes(w)), `row ${n} carries no status word`);
  }
});

test("the document holds no machine-absolute path and no e-mail address", () => {
  const text = load();
  assert.doesNotMatch(text, /\b[A-Za-z]:[\\/]/, "drive-letter path");
  assert.doesNotMatch(text, /(^|[\s("'`])\/(home|Users|mnt|root)\//m, "home or mount directory");
  assert.doesNotMatch(text, /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/, "e-mail address");
});
