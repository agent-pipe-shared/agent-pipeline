// SPDX-License-Identifier: SUL-1.0
// The size picture counts lines the way the boundary check does: a final newline ends the last line, it does not start another.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const script = join(import.meta.dirname, "arch-measure-size.mjs");

test("lines per file match the boundary check's counting", () => {
  const root = mkdtempSync(join(tmpdir(), "arch-size-"));
  try {
    mkdirSync(join(root, "scripts"), { recursive: true });
    writeFileSync(join(root, "scripts/a.mjs"), "a\nb\n");   // 2 lines, final newline
    writeFileSync(join(root, "scripts/b.mjs"), "a\nb\nc");  // 3 lines, no final newline
    writeFileSync(join(root, "scripts/c.mjs"), "");         // 0 lines
    spawnSync("git", ["init", "-q"], { cwd: root });
    spawnSync("git", ["add", "."], { cwd: root });
    const run = spawnSync(process.execPath, [script, root], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /non-test mjs files 3 lines 5 \|/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
