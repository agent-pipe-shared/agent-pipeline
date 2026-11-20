// Check for the held patch w451-acceptance-close-route.patch (candidate 33, ADR-0106 stage 1, slice S3: the one-shot close in signature mode).
// Plain node:test file; no producer, no product run. It asserts that the patch exists and is non-empty, applies to the repository it is checked in (the patch is stacked on
// slices S2 and S1, so a repository without them reports a skipped case, not a failure), touches only the two finish-feature files, adds the C33-ACC-S3 cases and holds no machine path.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const root = join(import.meta.dirname, "..", "..", "..", "..");
const patchPath = join(import.meta.dirname, "w451-acceptance-close-route.patch");
const ALLOWED = new Set(["plugins/pipeline-core/scripts/finish-feature.mjs", "plugins/pipeline-core/scripts/finish-feature.test.mjs"]);

const patchText = () => readFileSync(patchPath, "utf8");
const touched = () => [...patchText().matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gm)].flatMap((m) => [m[1], m[2]]);
const addedLines = () => patchText().split("\n").filter((l) => l.startsWith("+") && !l.startsWith("+++")).join("\n");

test("(a) the patch file exists and is non-empty", () => {
  assert.ok(existsSync(patchPath), "the .patch file is missing");
  assert.ok(statSync(patchPath).size > 0, "the .patch file is empty");
});

test("(b) the patch applies to the repository root (git apply --check exits 0)", (t) => {
  assert.ok(existsSync(patchPath), "the .patch file is missing");
  const r = spawnSync("git", ["apply", "--check", patchPath], { cwd: root, encoding: "utf8" });
  if (r.status !== 0) {
    t.skip(`the patch does not apply cleanly to this repository state (apply --check exit ${r.status}); it is stacked on slices S2 (w441) and S1 (w442), apply them first: ${String(r.stderr).split("\n")[0]}`);
    return;
  }
  assert.equal(r.status, 0);
});

test("(c) the patch touches only finish-feature.mjs and finish-feature.test.mjs", () => {
  const files = touched();
  assert.ok(files.length > 0, "the patch names no file");
  for (const f of files) assert.ok(ALLOWED.has(f), `the patch touches a file outside the write list: ${f}`);
  for (const f of ALLOWED) assert.ok(files.includes(f), `the patch does not touch ${f}`);
});

test("(d) the patch adds the signature route and its C33-ACC-S3 cases, and holds no machine path", () => {
  const added = addedLines();
  for (const needle of ["ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED", "ACCEPTANCE-PROOF-STALE", "--acceptance-proof", "--started-note", "acceptance-signature-request.json", "acceptance-signature-proof.json", "function acceptanceBasis"]) assert.ok(added.includes(needle), `the patch does not add ${needle}`);
  assert.equal((added.match(/^\+test\("C33-ACC-S3:/gm) ?? []).length, 15, "expected exactly fifteen new C33-ACC-S3 cases");
  assert.ok(!/\/home\/|\/Users\/|[A-Za-z]:\\\\/.test(added), "the added text holds a machine-specific absolute path");
});
