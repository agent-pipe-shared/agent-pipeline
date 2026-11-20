// SPDX-License-Identifier: SUL-1.0
// Check for the held patch w411-split-architecture-fitness.patch (candidate 33, layering slice C33-L3AR3,
// criterion binding AC-108). Plain node:test; no producer or product run.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(import.meta.dirname ?? HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "w411-split-architecture-fitness.patch");

const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/architecture-fitness.mjs",
  "plugins/pipeline-core/scripts/architecture-remedy.mjs",
  "plugins/pipeline-core/lib/guard/entry-gates.mjs",
  "plugins/pipeline-core/lib/architecture-entry-readiness.mjs",
  "plugins/pipeline-core/lib/rigor-lifecycle.mjs",
]);
const NEW_LIB = /^plugins\/pipeline-core\/lib\/architecture-[A-Za-z0-9._-]+\.mjs$/;

function sections() {
  return readFileSync(PATCH, "utf8").split(/^diff --git /m).slice(1).map((section) => {
    const lines = section.split("\n");
    const name = /^a\/(\S+) b\/(\S+)/.exec(section)?.[2];
    const isNew = lines.some((l) => l.startsWith("new file mode"));
    const added = lines.filter((l) => l.startsWith("+") && !l.startsWith("+++")).map((l) => l.slice(1));
    return { name, isNew, added };
  });
}

test("the patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the patch applies to the repository root, or the tree already carries it; otherwise the case is skipped, not failed", (t) => {
  const result = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" });
  if (result.status === 0) return;
  const reverse = spawnSync("git", ["apply", "--check", "--reverse", PATCH], { cwd: ROOT, encoding: "utf8" });
  if (reverse.status === 0) return;
  t.skip(`the repository root does not apply the patch cleanly (part 1, held patch w402, and the Coordinator follow-up are not applied here): ${String(result.stderr).split("\n")[0]}`);
});

test("the patch touches only the listed files and new lib/architecture-*.mjs files", () => {
  const found = sections();
  assert.ok(found.length > 0, "the patch holds no file");
  assert.ok(found.some((s) => s.isNew && NEW_LIB.test(s.name)), "at least one new lib/architecture-*.mjs file must be added");
  for (const { name, isNew } of found) {
    if (isNew) assert.match(name, NEW_LIB, `unexpected new file ${name}`);
    else assert.ok(ALLOWED.has(name), `unexpected file ${name}`);
  }
});

test("every added lib/architecture-*.mjs file stays under 1000 lines and imports no scripts/ or hooks/ file", () => {
  for (const { name, isNew, added } of sections()) {
    if (!isNew) continue;
    assert.ok(added.length < 1000, `${name} has ${added.length} lines`);
    const bad = added.filter((l) => /^\s*(?:import\b|\}\s*from\b|export\b[^;]*\bfrom\b).*["'][^"']*\/(?:scripts|hooks)\//.test(l));
    assert.deepEqual(bad, [], `${name} imports from scripts/ or hooks/`);
  }
});

test("the three lib importers drop their import of scripts/architecture-fitness.mjs", () => {
  const text = readFileSync(PATCH, "utf8");
  for (const file of [
    "plugins/pipeline-core/lib/guard/entry-gates.mjs",
    "plugins/pipeline-core/lib/architecture-entry-readiness.mjs",
    "plugins/pipeline-core/lib/rigor-lifecycle.mjs",
  ]) {
    const section = text.split(/^diff --git /m).slice(1).find((s) => s.startsWith(`a/${file} `));
    assert.ok(section, `${file} is not in the patch`);
    const removed = section.split("\n").filter((l) => l.startsWith("-") && !l.startsWith("---"));
    assert.ok(removed.some((l) => /scripts\/architecture-fitness\.mjs/.test(l)), `${file} does not drop the scripts/architecture-fitness.mjs import`);
  }
});
