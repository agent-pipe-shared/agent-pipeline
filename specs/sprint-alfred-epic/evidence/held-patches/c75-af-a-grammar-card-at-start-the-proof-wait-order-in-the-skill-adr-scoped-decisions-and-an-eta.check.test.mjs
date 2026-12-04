// C75 AF check (AC-264, bounded attempt): the held patch exists, applies and touches only the files of its write scope.
// Plain node:test, no producer and no product run.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";

const HERE = import.meta.dirname;
const REPOSITORY_ROOT = resolve(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "c75-af-a-grammar-card-at-start-the-proof-wait-order-in-the-skill-adr-scoped-decisions-and-an-eta.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/grammar-denials-core.mjs",
  "plugins/pipeline-core/lib/grammar-denials-core.test.mjs",
  "plugins/pipeline-core/lib/dispatch-briefing-build.mjs",
  "plugins/pipeline-core/lib/critic-briefing-build.mjs",
  "plugins/pipeline-core/lib/critic-briefing-build.test.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing.test.mjs",
  "plugins/pipeline-core/scripts/pipeline-start-preflight.mjs",
  "plugins/pipeline-core/scripts/pipeline-start-preflight.test.mjs",
  "plugins/pipeline-core/skills/pipeline-start/references/push-approval.md",
  "plugins/pipeline-core/skills/pipeline-start/references/happy-path.md",
  "plugins/pipeline-core/skills/pipeline-start/references/implementation-continuation.md",
  "roles/elephant.md",
  "plugins/pipeline-core/roles/elephant.md",
  "plugins/pipeline-core/lib/slice-queue.mjs",
  "plugins/pipeline-core/scripts/slice-queue.mjs",
  "plugins/pipeline-core/lib/pins/c75-af-wait-order-adr-decisions-and-status-line-eta.test.mjs",
]);

test("the held patch exists and is not empty", () => {
  assert.ok(existsSync(PATCH), "the patch file exists");
  assert.ok(statSync(PATCH).size > 0, "the patch file is not empty");
});

// The patch is cut against the applied C75 chain (the briefing builders and the guard grammar module carry chain changes the real HEAD of this repository does not have yet), so it applies to the
// chain clone, not to a checkout that lacks those chain commits: the check there would fail by construction.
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
