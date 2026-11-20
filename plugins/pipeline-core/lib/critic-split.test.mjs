// SPDX-License-Identifier: SUL-1.0
// C33-FR3 (AC-108, existing accepted criterion): the Critic splitter weighs a part by the lines of its files as well as by their count. Criterion-bound cases, written before the
// implementation: a part of few files but many lines does not fit one Critic's budget (a consumer run: 28 integration test files, three fresh Critics ended at the budget
// checkpoint), so a heavy part is cut further; a light part stays exactly as the file-count bound cut it.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import * as splitLib from "./critic-split.mjs";

const { SPLIT_MAX_CHANGED_FILES, buildCriticSplit, criticSplitProblem } = splitLib;

function git(root, args) {
  const run = spawnSync("git", ["-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "-C", root, ...args], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  return run.stdout.trim();
}
const commit = (root, message) => { git(root, ["add", "-A"]); git(root, ["commit", "-q", "-m", message]); return git(root, ["rev-parse", "HEAD"]); };
const lines = (count) => `${Array.from({ length: count }, (_, index) => `export const l${index} = ${index};`).join("\n")}\n`;

/** A repository whose range adds `files` (path -> line count) and deletes `deleted` (paths that exist at the base). No architecture plan: every path is in the shared group. */
function rangeFixture(files, deleted = []) {
  const root = mkdtempSync(join(tmpdir(), "critic-split-weight-"));
  git(root, ["init", "-q"]);
  writeFileSync(join(root, "README.md"), "x\n");
  mkdirSync(join(root, "src", "a"), { recursive: true });
  for (const path of deleted) writeFileSync(join(root, path), lines(3));
  const base = commit(root, "base");
  for (const path of deleted) rmSync(join(root, path));
  for (const [path, count] of Object.entries(files)) {
    mkdirSync(join(root, path.slice(0, path.lastIndexOf("/"))), { recursive: true });
    writeFileSync(join(root, path), lines(count));
  }
  const candidate = commit(root, "candidate");
  const result = { status: "packet-ready", base: { commit: base }, candidate: { commit: candidate }, spec: { path: "specs/feat/spec.md" }, dispatch: { reviewerInput: {} } };
  return { root, result, files };
}
const many = (count, lineCount, dir = "src/a") => Object.fromEntries(Array.from({ length: count }, (_, index) => [`${dir}/f${String(index).padStart(2, "0")}.mjs`, lineCount]));
const weightOf = (fx, paths) => paths.reduce((sum, path) => sum + (fx.files[path] ?? 0), 0);

test("C33-FR3 the weight bound is one exported figure next to the file-count bound", () => {
  assert.ok(Number.isSafeInteger(splitLib.SPLIT_MAX_PART_LINES) && splitLib.SPLIT_MAX_PART_LINES > 0, `SPLIT_MAX_PART_LINES is ${splitLib.SPLIT_MAX_PART_LINES}`);
});

test("C33-FR3 a part of few files but many lines is cut further: no entry exceeds the weight bound unless it is one file, every path stays in exactly one entry, and the split is deterministic", () => {
  const files = many(40, 80);
  const fx = rangeFixture(files);
  try {
    const first = buildCriticSplit({ root: fx.root, result: fx.result });
    assert.ok(first !== null, "40 files are above the file bound");
    assert.equal(criticSplitProblem(first), null);
    const bound = splitLib.SPLIT_MAX_PART_LINES;
    assert.ok(Object.values(files).reduce((sum, count) => sum + count, 0) > 2 * bound, "the fixture is heavy enough to need several parts");
    for (const entry of first.entries) {
      assert.ok(entry.paths.length <= SPLIT_MAX_CHANGED_FILES, `${entry.id}: ${entry.paths.length} files`);
      assert.ok(entry.paths.length === 1 || weightOf(fx, entry.paths) <= bound, `${entry.id}: ${weightOf(fx, entry.paths)} lines above ${bound}`);
    }
    assert.deepEqual(first.entries.flatMap((entry) => entry.paths).sort(), Object.keys(files).sort(), "disjoint and covering");
    assert.deepEqual(buildCriticSplit({ root: fx.root, result: fx.result }), first, "admit rebuilds the identical object");
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("C33-FR3 a light range is cut exactly as the file-count bound alone cuts it", () => {
  const fx = rangeFixture(many(SPLIT_MAX_CHANGED_FILES + 12, 5));
  try {
    const split = buildCriticSplit({ root: fx.root, result: fx.result });
    assert.deepEqual(split.entries.map((entry) => entry.paths.length), [SPLIT_MAX_CHANGED_FILES, 12]);
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});

test("C33-FR3 one file above the weight bound stays alone in its own entry and nothing is dropped; a deleted path weighs nothing and stays covered", () => {
  const files = { ...many(30, 4), "src/a/huge.mjs": splitLib.SPLIT_MAX_PART_LINES + 500 };
  const fx = rangeFixture(files, ["src/a/old.mjs"]);
  try {
    const split = buildCriticSplit({ root: fx.root, result: fx.result });
    const holder = split.entries.find((entry) => entry.paths.includes("src/a/huge.mjs"));
    assert.deepEqual(holder.paths, ["src/a/huge.mjs"], "the heavy file shares its entry with nothing else");
    assert.deepEqual(split.entries.flatMap((entry) => entry.paths).sort(), [...Object.keys(files), "src/a/old.mjs"].sort());
  } finally { rmSync(fx.root, { recursive: true, force: true }); }
});
