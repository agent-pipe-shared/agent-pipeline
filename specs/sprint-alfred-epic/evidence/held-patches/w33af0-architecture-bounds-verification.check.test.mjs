// SPDX-License-Identifier: SUL-1.0
/**
 * C33-AF0 (AC-108): the check of the analysis document that verifies the module and file bounds the Pipeline enforces.
 *
 * A plain node:test file: it reads one tracked document and runs no product code. It asserts what the briefing binds:
 *   (a) the document exists and is non-empty;
 *   (b) it carries the seven section headings A to G as level-2 headings, each once, in order, and no other level-2
 *       heading (so `rg -c "^## "` over the document prints 7);
 *   (c) it holds neither a machine-absolute path (a drive letter or a home directory) nor an e-mail address.
 *
 * Run: node --test specs/sprint-alfred-epic/evidence/held-patches/w33af0-architecture-bounds-verification.check.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const DOCUMENT_PATH = "specs/sprint-alfred-epic/plans/architecture-bounds-verification-2026-11-19.md";
const DOCUMENT_FILE = fileURLToPath(new URL("../../plans/architecture-bounds-verification-2026-11-19.md", import.meta.url));

const REQUIRED_HEADINGS = Object.freeze([
  "## A. Evidence",
  "## B. Module cut and file-size principles",
  "## C. The product as implemented",
  "## D. Recommendation",
  "## E. CRM-scale worked example",
  "## F. Product changes and compatibility",
  "## G. Decisions and unverified items",
]);

// A drive letter followed by a path separator. The character before it must not be a letter or a digit, so the scheme of a
// URL (a word, a colon and two slashes) is not read as a drive.
const DRIVE_LETTER_PATH = /(?<![A-Za-z0-9])[A-Za-z]:[\\/]/u;
// The drive of a Windows machine as a Linux subsystem mounts it.
const MOUNTED_DRIVE_PATH = /(?<![\w.-])\/mnt\/[a-z]\//u;
// A home directory: an absolute user directory, the administrator's directory, or the shell's tilde form.
const HOME_DIRECTORY_PATH = /(?<![\w.-])\/(?:home|Users)\/[^\/\s`"')]+|(?<![\w.-])\/root\/|(?<![\w~.-])~\//u;
const EMAIL_ADDRESS = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/u;

function readDocument() {
  let size = 0;
  try { size = statSync(DOCUMENT_FILE).isFile() ? statSync(DOCUMENT_FILE).size : 0; } catch { size = 0; }
  assert.ok(size > 0, `${DOCUMENT_PATH} must exist as a non-empty file`);
  return readFileSync(DOCUMENT_FILE, "utf8");
}

const linesOf = (text) => text.split(/\r?\n/u);

/** The first line a pattern matches, as `line N`, so a failure names the place and not only the rule (the text itself is not echoed). */
function firstMatchingLine(text, pattern) {
  const index = linesOf(text).findIndex((line) => pattern.test(line));
  return index < 0 ? null : `line ${index + 1}`;
}

test("the document exists and is non-empty", { timeout: 60_000 }, () => {
  const text = readDocument();
  assert.ok(text.trim().length > 0, `${DOCUMENT_PATH} holds only white space`);
});

test("the seven section headings A to G are level-2 headings, each once and in order", { timeout: 60_000 }, () => {
  const lines = linesOf(readDocument());
  const positions = REQUIRED_HEADINGS.map((heading) => {
    const found = lines.flatMap((line, index) => (line === heading ? [index] : []));
    assert.equal(found.length, 1, `the heading line "${heading}" must appear exactly once, found ${found.length}`);
    return found[0];
  });
  assert.deepEqual([...positions].sort((a, b) => a - b), positions, "the headings A to G must stand in this order");
});

test("the document has no other level-2 heading", { timeout: 60_000 }, () => {
  const levelTwo = linesOf(readDocument()).filter((line) => line.startsWith("## "));
  assert.deepEqual(levelTwo, [...REQUIRED_HEADINGS], "every line that starts with \"## \" is one of the seven section headings");
});

test("the document holds no machine-absolute path", { timeout: 60_000 }, () => {
  const text = readDocument();
  assert.equal(firstMatchingLine(text, DRIVE_LETTER_PATH), null, "a drive-letter path is a machine path; write the path repository-relative");
  assert.equal(firstMatchingLine(text, MOUNTED_DRIVE_PATH), null, "a mounted-drive path is a machine path; write the path repository-relative");
  assert.equal(firstMatchingLine(text, HOME_DIRECTORY_PATH), null, "a home-directory path is a machine path; write the path repository-relative");
});

test("the document holds no e-mail address", { timeout: 60_000 }, () => {
  assert.equal(firstMatchingLine(readDocument(), EMAIL_ADDRESS), null, "an e-mail address does not belong in the document");
});

// The machine shapes below are assembled from parts, so this file itself holds no text that reads as a machine path.
test("the path and address patterns of this check catch what they name and leave ordinary text alone", { timeout: 60_000 }, () => {
  const slash = "/";
  const backslash = String.fromCharCode(92);
  const machineShapes = [
    [["C", ":", backslash, "work", backslash, "repo"].join(""), DRIVE_LETTER_PATH],
    [["see D", ":", slash, "work", slash, "repo for it"].join(""), DRIVE_LETTER_PATH],
    [["", "mnt", "c", "work"].join(slash), MOUNTED_DRIVE_PATH],
    [["", "home", "someone", "src"].join(slash), HOME_DIRECTORY_PATH],
    [["", "Users", "someone", "src"].join(slash), HOME_DIRECTORY_PATH],
    [["cd ~", "src"].join(slash), HOME_DIRECTORY_PATH],
    [["someone", "example.org"].join("@"), EMAIL_ADDRESS],
  ];
  for (const [shape, pattern] of machineShapes) assert.match(shape, pattern);
  const ordinary = [
    ["https:", "", "example.org", "docs", "en", "large-codebases"].join(slash),
    ["file:", "", "relative", "thing"].join(slash),
    "plugins/pipeline-core/scripts/architecture-boundary-check.mjs",
    "architecture/map/index.md",
    ["docs", "home", "page.md"].join(slash),
    ["src", "Users", "list.ts"].join(slash),
    "the package @scope/name and the version name@1.2.3",
    "about ~40 modules, a ratio of 1:2",
  ];
  for (const text of ordinary) {
    for (const pattern of [DRIVE_LETTER_PATH, MOUNTED_DRIVE_PATH, HOME_DIRECTORY_PATH, EMAIL_ADDRESS]) assert.doesNotMatch(text, pattern, text);
  }
});
