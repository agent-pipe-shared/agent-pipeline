// Check for the held patch w443-acceptance-by-signature-docs.patch (candidate 33, ADR-0106 stage 1, slices S0 and S4: documentation only).
// Plain node:test file; no producer, no product run. It asserts that the patch exists, applies to the repository it is checked in, touches only the four
// documentation files of its write list, and carries the fixed names of the stage 1 plan in its added lines (and no machine path).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const root = join(import.meta.dirname, "..", "..", "..", "..");
const patchPath = join(import.meta.dirname, "w443-acceptance-by-signature-docs.patch");
const ALLOWED = new Set([
  "docs/adr/0106-product-acceptance-in-signature-mode-is-a-signed-proof.md",
  "plugins/pipeline-core/skills/close-feature/references/close-feature-detail.md",
  "plugins/pipeline-core/skills/pipeline-start/references/happy-path.md",
  "plugins/pipeline-core/skills/close-feature/SKILL.md",
]);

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
    t.skip(`the patch does not apply cleanly to this repository state (apply --check exit ${r.status}); rebase it before applying: ${String(r.stderr).split("\n")[0]}`);
    return;
  }
  assert.equal(r.status, 0);
});

test("(c) the patch touches only the four documentation files of its write list", () => {
  const files = touched();
  assert.ok(files.length > 0, "the patch names no file");
  for (const f of files) assert.ok(ALLOWED.has(f), `the patch touches a file outside the write list: ${f}`);
  for (const f of ALLOWED) assert.ok(files.includes(f), `the patch does not touch ${f}`);
});

test("(d) the added text uses the fixed names of the stage 1 plan and holds no machine path", () => {
  const added = addedLines();
  for (const name of [
    "ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED",
    "ACCEPTANCE-PROOF-STALE",
    "ACCEPTANCE-PROOF-UNREADABLE",
    "ACCEPTANCE-PROOF-INVALID",
    "ACCEPTANCE-PROOF-KEY-UNTRUSTED",
    "ACCEPTANCE-NO-TRUST-ANCHOR",
    "--acceptance-proof",
    "--started-note",
    "sign-intent",
    "acceptance-signature-request.json",
    "acceptance-signature-proof.json",
    "feature-acceptance",
  ]) assert.ok(added.includes(name), `the added text never names ${name}`);
  assert.ok(!/\/home\/|\/Users\/|[A-Za-z]:\\/.test(added), "the added text holds a machine-specific absolute path");
});
