// SPDX-License-Identifier: SUL-1.0
// The summary prints the module files and lines the boundary check measures (measurement.modules[].sourceFiles / sourceLines), never `undefined`.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const script = join(import.meta.dirname, "arch-measure-summary.mjs");

test("module rows carry the check's sourceFiles and sourceLines", () => {
  const root = mkdtempSync(join(tmpdir(), "arch-summary-"));
  try {
    mkdirSync(join(root, "plugins/pipeline-core/scripts"), { recursive: true });
    writeFileSync(join(root, "plugins/pipeline-core/scripts/architecture-boundary-check.mjs"), `
export function checkArchitectureBoundaries() { return { status: "pass", counts: {}, violations: [] }; }
export function measureArchitecture() {
  return { measurement: { modules: [{ id: "mod-a", sourceFiles: 7, sourceLines: 1234, measuredDependencies: ["mod-b"] }] } };
}
`);
    const run = spawnSync(process.execPath, [script, root], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /module mod-a files 7 lines 1234 deps \["mod-b"\]/);
    assert.doesNotMatch(run.stdout, /undefined/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
