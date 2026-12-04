import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = join(here, "..", "..", "..", "..");
const patchPath = join(here, "c75-h-the-lifecycle-gate-trusts-a-bound-onboarding-readiness-receipt-for-15-minutes.patch");
const ALLOWED = [
  "plugins/pipeline-core/lib/verdict-receipt.mjs",
  "plugins/pipeline-core/lib/verdict-receipt.test.mjs",
  "plugins/pipeline-core/lib/guard/lifecycle-gate.mjs",
  "docs/adr/0127-hook-cost-on-windows-one-process-per-tool-call-and-a-bounded-verdict-receipt.md",
];
const ALLOWED_PREFIXES = ["plugins/pipeline-core/lib/pins/"];

test("the held patch exists and is non-empty", () => {
  assert.ok(statSync(patchPath).size > 0);
});

test("the held patch applies to the repository root (git apply --check exits 0)", () => {
  const result = spawnSync("git", ["apply", "--check", patchPath], { cwd: repositoryRoot, encoding: "utf8" });
  assert.equal(result.status, 0, `${result.stdout}${result.stderr}`);
});

test("the held patch touches only the briefed receipt, gate, ADR-0127 and restated pin files", () => {
  const files = [...readFileSync(patchPath, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(files.length > 0);
  for (const file of files) {
    assert.ok(ALLOWED.includes(file) || ALLOWED_PREFIXES.some((prefix) => file.startsWith(prefix)), `unexpected file in patch: ${file}`);
  }
});
