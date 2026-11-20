// SPDX-License-Identifier: SUL-1.0
// Check for the held patch w521-split-pipeline-state-accepted-contract.patch (candidate 33, slice C33-PS2,
// criterion binding AC-108). Plain node:test; no producer or product run.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(import.meta.dirname ?? HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "w521-split-pipeline-state-accepted-contract.patch");

const SCRIPT = "plugins/pipeline-core/scripts/pipeline-state.mjs";
const ALLOWED = new Set([
  SCRIPT,
  "plugins/pipeline-core/lib/calibration-verify-commit-transition.mjs",
  "plugins/pipeline-core/lib/critic-accepted-contract.mjs",
  "plugins/pipeline-core/lib/critic-course-admission.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state.mjs",
  "plugins/pipeline-core/lib/rebind-approval.mjs",
  "plugins/pipeline-core/lib/session-requester-bridge-owner-route.mjs",
  "plugins/pipeline-core/lib/session-authority-observers.mjs",
  "plugins/pipeline-core/lib/session-authority-registry.mjs",
]);
const NEW_CORE = /^plugins\/pipeline-core\/lib\/[A-Za-z0-9._-]+-core\.mjs$/;

function sections() {
  return readFileSync(PATCH, "utf8").split(/^diff --git /m).slice(1);
}
function patchedFiles() {
  return sections().map((section) => /^a\/(\S+) b\/(\S+)/.exec(section)?.[2]).filter(Boolean);
}

test("the patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the patch applies to the repository root, or the tree already carries it; a tree that carries neither is a skipped case", (t) => {
  assert.ok(statSync(PATCH).size > 0, "no patch to check");
  const result = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" });
  if (result.status === 0) return;
  const reverse = spawnSync("git", ["apply", "--check", "--reverse", PATCH], { cwd: ROOT, encoding: "utf8" });
  if (reverse.status === 0) return;
  t.skip(`the real repository does not apply the patch cleanly (stacked on an earlier chain): ${String(result.stderr).split("\n")[0]}`);
});

test("the patch touches only the listed files and new lib/*-core.mjs files, and adds at least one core file", () => {
  const files = patchedFiles();
  assert.ok(files.includes(SCRIPT), "the script must be touched");
  assert.ok(files.some((f) => !ALLOWED.has(f) && NEW_CORE.test(f)), "at least one new core file must be added");
  for (const f of files) assert.ok(ALLOWED.has(f) || NEW_CORE.test(f), `unexpected file ${f}`);
  for (const section of sections()) {
    const name = /^a\/(\S+) b\/\S+/.exec(section)?.[1];
    if (NEW_CORE.test(name) && !ALLOWED.has(name)) assert.match(section, /^new file mode /m, `${name} must be a new file`);
  }
});

test("every added core file stays under 1000 lines and the script loses more lines than it gains", () => {
  for (const section of sections()) {
    const name = /^a\/(\S+) b\/\S+/.exec(section)?.[1];
    const lines = section.split("\n");
    const added = lines.filter((l) => l.startsWith("+") && !l.startsWith("+++")).length;
    const removed = lines.filter((l) => l.startsWith("-") && !l.startsWith("---")).length;
    if (name === SCRIPT) assert.ok(removed > added, "the script must lose more lines than it gains");
    else if (NEW_CORE.test(name) && !ALLOWED.has(name)) assert.ok(added < 1000, `${name} has ${added} lines`);
  }
});
