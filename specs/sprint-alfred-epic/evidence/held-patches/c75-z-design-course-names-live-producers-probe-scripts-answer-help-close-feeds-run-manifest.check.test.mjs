// C75 Z check (AC-264, bounded attempt): the held patch exists, applies and touches only the files of its write scope.
// Plain node:test, no producer and no product run.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";

const HERE = import.meta.dirname;
const REPOSITORY_ROOT = resolve(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "c75-z-design-course-names-live-producers-probe-scripts-answer-help-close-feeds-run-manifest.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/design-course-coordinator.mjs",
  "plugins/pipeline-core/scripts/design-course-coordinator.test.mjs",
  "plugins/pipeline-core/scripts/design-course-session.mjs",
  "plugins/pipeline-core/scripts/design-course-session.test.mjs",
  "plugins/pipeline-core/lib/pins/claude-design-readiness-cannot-start-on-windows.test.mjs",
  "plugins/pipeline-core/lib/pins/codex-bootstrap-in-the-typed-next-action.test.mjs",
  "plugins/pipeline-core/scripts/browser-evidence-preflight.mjs",
  "plugins/pipeline-core/scripts/codex-critic-launch-route.mjs",
  "plugins/pipeline-core/scripts/codex-sandbox-preflight.mjs",
  "plugins/pipeline-core/scripts/design-size-budget.mjs",
  "plugins/pipeline-core/lib/guard/command-catalogue.mjs",
  "plugins/pipeline-core/lib/guard/g23-read-help.test.mjs",
  "plugins/pipeline-core/lib/feature-close-audit-executor.mjs",
  "plugins/pipeline-core/lib/feature-close-audit-executor.test.mjs",
  "plugins/pipeline-core/lib/writer-commit-capability.mjs",
  "plugins/pipeline-core/lib/architecture-public-greenfield-route.test.mjs",
]);

test("the held patch exists and is not empty", () => {
  assert.ok(existsSync(PATCH), "the patch file exists");
  assert.ok(statSync(PATCH).size > 0, "the patch file is not empty");
});

// The patch is cut against the applied C75 chain (command-catalogue.mjs after C75 W, writer-commit-capability.mjs and the architecture route test after C75 L2), so it applies to the
// chain clone, not to a checkout that lacks those chain commits: the real HEAD of this repository does not carry them and the check there would fail by construction.
const CHAIN = join(REPOSITORY_ROOT, "scratch", "clones", "c75b");
test("git apply --check of the patch against the chain clone exits 0", { skip: existsSync(CHAIN) ? false : "no chain clone in this checkout" }, () => {
  const result = spawnSync("git", ["apply", "--check", PATCH], { cwd: CHAIN, encoding: "utf8", shell: false, timeout: 50_000 });
  assert.equal(result.status, 0, `${result.stderr ?? ""}${result.error ?? ""}`);
});

test("the patch touches only the files of its write scope", () => {
  const result = spawnSync("git", ["apply", "--numstat", PATCH], { cwd: REPOSITORY_ROOT, encoding: "utf8", shell: false, timeout: 50_000 });
  assert.equal(result.status, 0, result.stderr);
  const touched = result.stdout.split("\n").filter(Boolean).map((line) => line.split("\t")[2]);
  assert.ok(touched.length > 0, "the patch changes at least one file");
  const outside = touched.filter((path) => !ALLOWED.has(path));
  assert.deepEqual(outside, [], `files outside the write scope: ${outside.join(", ")}`);
});
