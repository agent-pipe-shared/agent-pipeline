// SPDX-License-Identifier: SUL-1.0
// Tests for scripts/disk-footprint.mjs: the read-only footprint report adds up exactly, never follows a link, finds named
// directories and refuses malformed arguments.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { human, main, measure, occupiedBytes, parseArgs } from "./disk-footprint.mjs";

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "disk-footprint-"));
  mkdirSync(join(root, "big", "_archive"), { recursive: true });
  mkdirSync(join(root, "small"));
  writeFileSync(join(root, "big", "a.bin"), Buffer.alloc(64 * 1024, 1));
  writeFileSync(join(root, "big", "_archive", "b.bin"), Buffer.alloc(32 * 1024, 1));
  writeFileSync(join(root, "small", "c.txt"), "c");
  writeFileSync(join(root, "top.txt"), "top");
  return root;
}

function captureLog(fn) {
  const lines = []; const prior = console.log;
  console.log = (...args) => lines.push(args.join(" "));
  try { return { code: fn(), lines }; } finally { console.log = prior; }
}

test("the children of a root add up to its total, files counted once, the largest directory first", () => {
  const root = fixture();
  try {
    const measured = measure(root, { wantChildren: true });
    const names = measured.children.map((child) => child.path.slice(root.length + 1));
    assert.equal(names[0], "big", "the largest child is listed first");
    assert.deepEqual([...names].sort(), ["big", "small", "top.txt"]);
    assert.equal(measured.children.reduce((sum, child) => sum + child.files, 0), 4);
    const whole = measure(root);
    assert.equal(whole.files, 4);
    assert.equal(measured.children.reduce((sum, child) => sum + child.bytes, 0), whole.bytes, "no byte is counted twice");
    assert.ok(measured.children[0].bytes >= 96 * 1024);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("a symbolic link is never followed, so a link to a large tree adds nothing", () => {
  const root = fixture();
  const outside = mkdtempSync(join(tmpdir(), "disk-footprint-outside-"));
  try {
    writeFileSync(join(outside, "huge.bin"), Buffer.alloc(256 * 1024, 1));
    try { symlinkSync(outside, join(root, "link"), "dir"); } catch { return; }
    const before = measure(join(root, "big")).bytes + measure(join(root, "small")).bytes;
    const measured = measure(root, { wantChildren: true });
    assert.ok(!measured.children.some((child) => child.path.endsWith("link")));
    assert.ok(measured.children.reduce((sum, child) => sum + child.bytes, 0) < before + 64 * 1024);
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(outside, { recursive: true, force: true }); }
});

test("the report names the root total, its children and every directory found by name, and changes nothing", () => {
  const root = fixture();
  try {
    const before = readdirSync(root).sort();
    const { code, lines } = captureLog(() => main([root, "--top", "5", "--find", "_archive"]));
    assert.equal(code, 0);
    assert.match(lines[0], new RegExp(`${root.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}$`, "u"));
    assert.ok(lines.some((line) => line.endsWith(join(root, "big"))));
    assert.ok(lines.some((line) => /found 1 directory named _archive/u.test(line)));
    assert.ok(lines.some((line) => line.endsWith(join(root, "big", "_archive"))));
    assert.deepEqual(readdirSync(root).sort(), before, "read-only: the tree is unchanged");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("malformed arguments are refused with exit 2 and a reason", () => {
  assert.throws(() => parseArgs([]), /at least one directory/u);
  assert.throws(() => parseArgs(["/x", "--top"]), /--top needs a value/u);
  assert.throws(() => parseArgs(["/x", "--top", "-1"]), /non-negative integer/u);
  assert.throws(() => parseArgs(["/x", "--wipe"]), /unknown flag --wipe/u);
  const errors = []; const prior = console.error;
  console.error = (...args) => errors.push(args.join(" "));
  try { assert.equal(main(["--depth", "x", "/x"]), 2); } finally { console.error = prior; }
  assert.match(errors[0], /^disk-footprint: /u);
});

test("a block count is trusted only below the apparent size: sparse files count as stored, drvfs placeholders never exceed their size", () => {
  assert.equal(occupiedBytes({ size: 1000, blocks: 8 }), 1000, "normal slack: the apparent size");
  assert.equal(occupiedBytes({ size: 10 * 1024 ** 2, blocks: 16 }), 16 * 512, "sparse: the allocated blocks");
  assert.equal(occupiedBytes({ size: 2048, blocks: 2 ** 52 }), 2048, "an absurd block count (OneDrive placeholder via drvfs) is ignored");
  assert.equal(occupiedBytes({ size: 77 }), 77, "no block count: the apparent size");
});

test("--skip leaves every entry with that name out of the walk", () => {
  const root = fixture();
  try {
    const measured = measure(root, { wantChildren: true, skip: ["big"] });
    assert.deepEqual(measured.children.map((child) => child.path.slice(root.length + 1)).sort(), ["small", "top.txt"]);
    assert.deepEqual(parseArgs([root, "--skip", "OneDrive", "--skip", "big"]).skip, ["OneDrive", "big"]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("sizes print in binary units", () => {
  assert.match(human(0), /^\s*0 B\s*$/u);
  assert.match(human(1536), /1\.5 KB/u);
  assert.match(human(5 * 1024 ** 3), /5\.0 GB/u);
});
