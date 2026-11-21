// SPDX-License-Identifier: SUL-1.0
// Check file of held patch w574 (candidate 33, C33-OWNER-REPAIR, PO tile 2026-11-21 "strict + typed repair"): plain node:test, no producer or product run.
// Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.
// The patch is stacked on the candidate 33 chain, so it does not apply to a plain checkout: the apply case is SKIPPED, never failed.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

const HERE = import.meta.dirname;
const ROOT = join(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "w574-owner-claim-refusal-typed-repair.patch");
const ALLOWED = Object.freeze([
  "plugins/pipeline-core/scripts/pipeline-state.mjs",
  "plugins/pipeline-core/lib/pipeline-state-authority-core.mjs",
  "plugins/pipeline-core/scripts/architecture-boundary-check.test.mjs",
  "plugins/pipeline-core/scripts/pipeline-state.test.mjs",
  "plugins/pipeline-core/scripts/repair-map.mjs",
  "plugins/pipeline-core/scripts/repair-map.test.mjs",
  "docs/adr/0108-state-authority-write-seam-between-facade-and-cores.md",
]);
const SLOT = "plugins/pipeline-core/lib/pipeline-state-authority-owner-slot.mjs";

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
const fileOf = (name) => patchFiles().find((entry) => entry.file === name);

test("w574 (a) the patch exists and is not empty", () => {
  assert.ok(existsSync(PATCH), "the patch file exists");
  assert.ok(readFileSync(PATCH).length > 0, "the patch file is not empty");
  assert.ok(patchFiles().length > 0, "the patch names at least one file");
});

test("w574 (b) the patch touches only the files of the write list and never the owner slot", () => {
  const touched = patchFiles().map((entry) => entry.file);
  assert.deepEqual(touched.filter((file) => !ALLOWED.includes(file)), [], "no file outside the write list");
  assert.ok(!touched.includes(SLOT), "the owner slot stays a leaf and is not touched");
});

test("w574 (c) the patch adds the cause and the repair to the owner refusal print and one case per cause", () => {
  const facade = fileOf("plugins/pipeline-core/scripts/pipeline-state.mjs");
  assert.ok(facade, "the script of the State writer is edited");
  const added = facade.added.join("\n");
  for (const code of ["PS-AUTHORITY-OWNER-INVALID", "PS-AUTHORITY-OWNER-FOREIGN", "PS-AUTHORITY-OWNER-CONFLICT"]) assert.ok(added.includes(code), `the print knows the cause ${code}`);
  assert.ok(added.includes("not-loaded"), "the print knows the never-loaded cause");
  assert.ok(added.includes("claude plugin update pipeline-core@agent-pipeline-local --scope user"), "the repair names the plugin refresh command of docs/claude-local-plugin-development.md");
  assert.ok(added.includes("Nothing was written."), "the repair states that nothing was written");
  assert.ok(facade.removed.every((line) => !/claimStateAuthorityOwner|StateAuthorityOwnerError/u.test(line)), "the claim and the refusal are not rewritten");

  const core = fileOf("plugins/pipeline-core/lib/pipeline-state-authority-core.mjs");
  assert.ok(core, "the owner core is edited");
  assert.ok(core.added.join("\n").includes("(not-loaded)") && core.added.join("\n").includes("Nothing was written."), "the never-loaded push run of the owner core names its cause and the zero write");
  assert.ok(core.removed.every((line) => !/PS-AUTHORITY-OWNER-(?:INVALID|FOREIGN|CONFLICT)/u.test(line)), "no other refusal of the owner core is rewritten");

  const boundary = fileOf("plugins/pipeline-core/scripts/architecture-boundary-check.test.mjs");
  assert.ok(boundary, "the boundary suite is edited");
  const cases = boundary.added.filter((line) => /^test\("OR\d /u.test(line));
  assert.ok(cases.length >= 2, "at least the live case and the per-cause case are added");
  const body = boundary.added.join("\n");
  for (const code of ["OWNER_REFUSAL.invalid", "OWNER_REFUSAL.foreign", "OWNER_REFUSAL.conflict"]) assert.ok(body.includes(code), `a case covers ${code}`);
  assert.ok(body.includes("not-loaded"), "a case covers the never-loaded cause");
  assert.ok(/assert\.equal\(route\.returned, 2/u.test(body) && /unchanged/u.test(body), "the live case asserts exit 2 and an unchanged State file");
  assert.ok(boundary.removed.filter((line) => /assert/u.test(line)).every((line) => /PS-AUTHORITY-OWNER-UNREGISTERED: state-authority-owner-unregistered/u.test(line)), "the only assertion rewritten is the old print pin");
});

test("w574 (d) the patch applies to the real HEAD", { skip: "stacked slice, base 3e9cafea5f74fcf039b5a34b7be099871ee3b470" }, () => {
  const run = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
});
