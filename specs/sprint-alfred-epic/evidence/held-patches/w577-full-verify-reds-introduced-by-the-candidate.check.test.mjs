// SPDX-License-Identifier: SUL-1.0
// Check file of held patch w577 (candidate 33, C33-FV-RED-A): plain node:test, no producer or product run.
// Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.
// The patch is stacked on the candidate 33 chain, so it does not apply to a plain checkout: the apply case is SKIPPED, never failed.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

const HERE = import.meta.dirname;
const ROOT = join(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "w577-full-verify-reds-introduced-by-the-candidate.patch");
const ALLOWED = Object.freeze([
  "harness/scripts/architecture-entry-required-source.test.mjs",
  "plugins/pipeline-core/lib/pins/claude-windows-greenfield-lifecycle-not-walkable.test.mjs",
  "harness/verify-suites.json",
  "harness/verify-suite-history-recovery.json",
  "backlog/items/2026-08-29-identity-attestation-fails-open-on-unresolved-transcript-path.md",
  "backlog/items/2026-08-29-dispatch-evidence-record-shape-not-enforced-beyond-taskid-and-outcome.md",
  "backlog/items/2026-08-29-prd-binding-precedes-framing-with-no-reopen-path-back.md",
  "plugins/pipeline-core/scripts/repair-map.test.mjs",
  "harness/scripts/check-dispatch-provenance.test.mjs",
  "harness/scripts/check-dispatch-provenance.mjs",
]);

/** The patch split per file: { file, added: [lines], removed: [lines] } from the unified diff text. */
function patchFiles() {
  const files = [];
  let current = null;
  for (const line of readFileSync(PATCH, "utf8").split("\n")) {
    const head = /^diff --git a\/(\S+) b\/(\S+)$/u.exec(line);
    if (head) { current = { file: head[2], added: [], removed: [] }; files.push(current); continue; }
    if (!current || line.startsWith("+++") || line.startsWith("---")) continue;
    if (line.startsWith("+")) current.added.push(line.slice(1));
    else if (line.startsWith("-")) current.removed.push(line.slice(1));
  }
  return files;
}

test("w577 (a) the patch exists and is not empty", () => {
  assert.ok(existsSync(PATCH), "the patch file exists");
  assert.ok(readFileSync(PATCH).length > 0, "the patch file is not empty");
  assert.ok(patchFiles().length > 0, "the patch names at least one file");
});

test("w577 (b) the patch touches only the files of the write list", () => {
  assert.deepEqual(patchFiles().map((entry) => entry.file).filter((file) => !ALLOWED.includes(file)), [], "no file outside the write list");
});

test("w577 (c) the patch restates the moved locations in tests and does not weaken them", () => {
  const files = patchFiles();
  const of = (name) => files.find((entry) => entry.file === name);
  const arch = of("harness/scripts/architecture-entry-required-source.test.mjs");
  assert.ok(arch?.added.some((line) => line.includes('area: "pipeline-core-lib"')), "the entry-required-source expected area is the lib area");
  const pin = of("plugins/pipeline-core/lib/pins/claude-windows-greenfield-lifecycle-not-walkable.test.mjs");
  assert.ok(pin?.added.some((line) => line.includes('"lib/guard-dispatch-core.mjs"')), "the V-10 caller set names the guard core");
  const repair = of("plugins/pipeline-core/scripts/repair-map.test.mjs");
  assert.ok(repair?.added.some((line) => line.includes("pipeline-state-accepted-contract-core.mjs")), "the repair-map test reads the accepted-contract core");
  assert.ok(repair?.added.some((line) => line.includes('code:"CAC-REGISTRATION-INVALID"')) || !repair.removed.some((line) => line.includes('code:"CAC-REGISTRATION-INVALID"')),
    "the emitted-code assertion is kept");
  for (const entry of files.filter((item) => item.file.endsWith(".test.mjs"))) {
    assert.deepEqual(entry.added.filter((line) => /\bskip\b|\.todo\b|assert\.ok\(true/u.test(line)), [], `${entry.file}: no case is skipped or neutralised`);
  }
});

test("w577 (d) the patch applies to the real HEAD", { skip: "stacked slice, base 06191d55da3b511d6940dc7f8e4225f570b25e82 (the candidate 33 stack)" }, () => {
  const run = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
});
