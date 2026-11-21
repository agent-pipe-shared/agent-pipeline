// SPDX-License-Identifier: SUL-1.0
// Check file of held patch w576 (candidate 33, C33-ACCEPT-HEAL2): plain node:test, no producer or product run.
// Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.
// The patch is stacked on the candidate 33 chain, so it does not apply to a plain checkout: the apply case is SKIPPED, never failed.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

const HERE = import.meta.dirname;
const ROOT = join(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "w576-acceptance-and-ceremony-refusals-name-their-heal.patch");
const ALLOWED = Object.freeze([
  "plugins/pipeline-core/scripts/finish-feature.mjs",
  "plugins/pipeline-core/scripts/finish-feature.test.mjs",
  "plugins/pipeline-core/lib/close-acceptance-record.mjs",
  "plugins/pipeline-core/scripts/po-human-approval.mjs",
  "plugins/pipeline-core/scripts/po-human-approval.test.mjs",
  "plugins/pipeline-core/lib/po-human-approval-ceremony-core.mjs",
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
const added = (name) => (patchFiles().find((entry) => entry.file === name)?.added ?? []).join("\n");

test("w576 (a) the patch exists and is not empty", () => {
  assert.ok(existsSync(PATCH), "the patch file exists");
  assert.ok(readFileSync(PATCH).length > 0, "the patch file is not empty");
  assert.ok(patchFiles().length > 0, "the patch names at least one file");
});

test("w576 (b) the patch touches only the files of the write list", () => {
  assert.deepEqual(patchFiles().map((entry) => entry.file).filter((file) => !ALLOWED.includes(file)), [], "no file outside the write list");
});

test("w576 (c) the patch adds a heal line for each of A to D and at least one case per refusal", () => {
  const finish = added("plugins/pipeline-core/scripts/finish-feature.mjs");
  assert.ok(finish.includes("set-po-key-directory --directory <directory that holds the anchored key> [--replace <current value>]"), "A: the key directory route");
  assert.ok(finish.includes("changed only by a human, as a reviewed and committed edit"), "A: the human edit for a lost or changed key");
  assert.ok(finish.includes("git rev-parse --verify HEAD^{tree}") && finish.includes("git fsck --no-dangling"), "D: the read-only diagnosis");
  const po = added("plugins/pipeline-core/scripts/po-human-approval.mjs");
  assert.ok(po.includes("claude plugin update pipeline-core@agent-pipeline-local --scope user") && po.includes("Nothing was signed or written."), "B: the plugin refresh repair");
  assert.ok(po.includes("PO-CEREMONY-EXECUTOR-(?:UNREGISTERED|INVALID|CONFLICT)"), "B: the three codes are printed typed");
  assert.ok(po.includes("delete it and rerun the identical finish-feature.mjs command, which writes a fresh request"), "C: the request heal");
  const finishTests = added("plugins/pipeline-core/scripts/finish-feature.test.mjs");
  assert.ok(/test\("C33-ACCEPT-HEAL2[^"]*untrusted signing key/u.test(finishTests), "a case for A");
  assert.ok(/test\("C33-ACCEPT-HEAL2[^"]*ONESHOT-HEAD-UNREADABLE/u.test(finishTests), "a case for D");
  const poTests = added("plugins/pipeline-core/scripts/po-human-approval.test.mjs");
  assert.ok(/test\("C33-ACCEPT-HEAL2[^"]*does not bind/u.test(poTests), "a case for C");
  assert.ok(/test\("C33-ACCEPT-HEAL2[^"]*PO-CEREMONY-EXECUTOR/u.test(poTests), "a case for B");
});

test("w576 (d) the patch applies to the real HEAD", { skip: "stacked slice, base 540413165b4d58e30036db7da2c50c140f4c0155 (the candidate 33 stack)" }, () => {
  const run = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
});
