// C75 AB check: the held patch exists, applies and touches only the briefed files.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const root = resolve(import.meta.dirname, "..", "..", "..", "..");
const patch = join(import.meta.dirname, "c75-ab-the-po-decides-accepted-security-findings-in-the-acceptance-and-open-items-reach-the-backlog.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/security-triage-receipt.mjs",
  "plugins/pipeline-core/lib/security-triage-receipt.test.mjs",
  "plugins/pipeline-core/lib/close-acceptance-record.mjs",
  "plugins/pipeline-core/lib/close-acceptance-record.test.mjs",
  "plugins/pipeline-core/scripts/finish-feature.mjs",
  "plugins/pipeline-core/scripts/finish-feature-support.mjs",
  "plugins/pipeline-core/scripts/finish-feature.test.mjs",
  "plugins/pipeline-core/scripts/security-scan.mjs",
  "plugins/pipeline-core/scripts/security-scan.test.mjs",
  "plugins/pipeline-core/scripts/push-prepare.mjs",
  "plugins/pipeline-core/scripts/push-prepare.test.mjs",
]);
const ALLOWED_REFERENCE = /^plugins\/pipeline-core\/skills\/pipeline-start\/references\/[A-Za-z0-9._-]+\.md$/u;

test("the patch exists and is non-empty", () => {
  assert.ok(existsSync(patch));
  assert.ok(statSync(patch).size > 0);
});

// The patch is cut against the applied C75 chain (not in the real HEAD until the chain is applied): it is checked in the chain clone where that exists, else at the repository root.
const chain = join(root, "scratch", "clones", "c75b");
const target = existsSync(chain) ? chain : root;

test("git apply --check against the chain clone (repository root where absent) exits 0", () => {
  const run = spawnSync("git", ["apply", "--check", patch], { cwd: target, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
});

test("the patch touches only the briefed files", () => {
  const run = spawnSync("git", ["apply", "--numstat", patch], { cwd: root, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  const files = run.stdout.split("\n").filter(Boolean).map((line) => line.split("\t")[2]);
  assert.ok(files.length > 0);
  for (const file of files) assert.ok(ALLOWED.has(file) || ALLOWED_REFERENCE.test(file), `unexpected file in patch: ${file}`);
});
