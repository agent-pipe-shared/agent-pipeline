// SPDX-License-Identifier: SUL-1.0
// C77 Wave 1 (AC-264): validates the held patch artifact, file boundaries, line cap, and clean git apply --check.

import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const PATCH = fileURLToPath(new URL("./c77-w1-guard-grammar-refusals.patch", import.meta.url));
const REPO_ROOT = resolve(dirname(PATCH), "../../../..");

const ALLOWED = new Set([
  "plugins/pipeline-core/hooks/guard-git.mjs",
  "plugins/pipeline-core/hooks/guard-lifecycle-ready.test.mjs",
  "plugins/pipeline-core/lib/grammar-denials-core.mjs",
  "plugins/pipeline-core/lib/guard/denial-route.mjs",
  "plugins/pipeline-core/lib/guard/denial-telemetry.test.mjs",
  "plugins/pipeline-core/lib/guard/g23-read-help.test.mjs",
  "plugins/pipeline-core/lib/guard/gate-strength-lane.mjs",
  "plugins/pipeline-core/lib/guard/grammar-denials.mjs",
  "plugins/pipeline-core/lib/guard/po-commands.mjs",
  "plugins/pipeline-core/lib/guard/po-only-discard-boundary.test.mjs",
  "plugins/pipeline-core/lib/guard/powershell-dialect.mjs",
  "plugins/pipeline-core/lib/guard/read-scope.mjs",
  "plugins/pipeline-core/lib/guard/shell-grammar-core-1.mjs",
  "plugins/pipeline-core/lib/guard/shell-grammar-core-2.mjs",
  "plugins/pipeline-core/lib/guard/shell-grammar.mjs",
  "plugins/pipeline-core/lib/pins/grammar-listing-once-per-context-window.test.mjs",
  "plugins/pipeline-core/lib/pins/shell-reads-and-refusals-fit-the-shell.test.mjs",
  "plugins/pipeline-core/lib/powershell-bash-guard-parity.test.mjs",
]);

const FORBIDDEN = new Set([
  "plugins/pipeline-core/hooks/guard-git.test.mjs",
  "plugins/pipeline-core/hooks/guard-push.test.mjs",
  "plugins/pipeline-core/hooks/guard-push-v2.test.mjs",
  "plugins/pipeline-core/hooks/guard-gate-strength.test.mjs",
]);

test("c77-w1-guard patch exists, is non-empty, and stays <= 1000 lines", () => {
  assert.ok(statSync(PATCH).size > 0);
  const lines = readFileSync(PATCH, "utf8").split("\n").length - 1;
  assert.ok(lines <= 1000, `patch must be <= 1000 lines, got ${lines}`);
});

test("c77-w1-guard patch touches only allowed slice files and zero protected test paths", () => {
  const touched = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)]
    .flatMap((m) => [m[1], m[2]]);
  assert.ok(touched.length > 0);
  for (const path of touched) {
    assert.ok(!FORBIDDEN.has(path), `forbidden protected path in patch: ${path}`);
    assert.ok(ALLOWED.has(path), `unexpected file in patch: ${path}`);
  }
  for (const required of [
    "plugins/pipeline-core/lib/guard/gate-strength-lane.mjs",
    "plugins/pipeline-core/lib/guard/shell-grammar.mjs",
    "plugins/pipeline-core/lib/guard/read-scope.mjs",
    "plugins/pipeline-core/lib/grammar-denials-core.mjs",
    "plugins/pipeline-core/hooks/guard-git.mjs",
  ]) assert.ok(touched.includes(required), `missing required file in patch: ${required}`);
});

test("c77-w1-guard patch passes git apply --check against repo root", () => {
  const res = spawnSync("git", ["apply", "--check", PATCH], { cwd: REPO_ROOT, encoding: "utf8" });
  assert.equal(res.status, 0, res.stderr || res.stdout);
});
