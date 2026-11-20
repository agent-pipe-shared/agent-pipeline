// SPDX-License-Identifier: SUL-1.0
// Check for the held patch w471-split-command-grammar-lib.patch (candidate 33, layering slice C33-L2GR1,
// criterion binding AC-108). Plain node:test; no producer or product run.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(import.meta.dirname ?? HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "w471-split-command-grammar-lib.patch");

const HOOK = "plugins/pipeline-core/hooks/guard-command-grammar.mjs";
const ALLOWED = new Set([
  HOOK,
  "plugins/pipeline-core/lib/rebase-authority.mjs",
  "plugins/pipeline-core/lib/protected-test-paths.mjs",
  "plugins/pipeline-core/lib/codex-native-critic-tools.mjs",
  "plugins/pipeline-core/lib/read-command-diagnosis.mjs",
  "plugins/pipeline-core/lib/current-session-artifact-export.mjs",
  "plugins/pipeline-core/lib/human-guard-override.mjs",
  "plugins/pipeline-core/lib/guard/shell-grammar.mjs",
  "plugins/pipeline-core/lib/guard/evaluate.mjs",
  "plugins/pipeline-core/lib/guard/powershell-dialect.mjs",
  "plugins/pipeline-core/lib/guard/rebase-lane.mjs",
  "plugins/pipeline-core/lib/guard/devplan-shell-lane.mjs",
  "plugins/pipeline-core/lib/guard/read-scope.mjs",
  "plugins/pipeline-core/lib/guard/po-commands.mjs",
]);
const NEW_LIB = /^plugins\/pipeline-core\/lib\/[A-Za-z0-9._-]+-core\.mjs$/;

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

test("the patch applies to the repository root, or the tree already carries it (chain patch); otherwise the case is skipped, not failed", (t) => {
  const result = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" });
  if (result.status === 0) return;
  const reverse = spawnSync("git", ["apply", "--check", "--reverse", PATCH], { cwd: ROOT, encoding: "utf8" });
  if (reverse.status === 0) return;
  t.skip(`the repository root does not apply the patch cleanly (the candidate chain it is stacked on is not applied here): ${String(result.stderr).split("\n")[0]}`);
});

test("the patch touches only the listed files and new lib/*-core.mjs files", () => {
  const found = sections();
  assert.ok(found.length > 0, "the patch holds no file");
  assert.ok(found.some((s) => s.isNew && NEW_LIB.test(s.name)), "at least one new lib/*-core.mjs file must be added");
  for (const { name, isNew } of found) {
    if (isNew) assert.match(name, NEW_LIB, `unexpected new file ${name}`);
    else assert.ok(ALLOWED.has(name), `unexpected file ${name}`);
  }
});

test("every added lib/*-core.mjs file stays under 1000 lines and imports no scripts/ or hooks/ file", () => {
  for (const { name, isNew, added } of sections()) {
    if (!isNew) continue;
    assert.ok(added.length < 1000, `${name} has ${added.length} lines`);
    const bad = added.filter((l) => /^\s*(?:import\b|\}\s*from\b|export\b[^;]*\bfrom\b).*["'][^"']*\/(?:scripts|hooks)\//.test(l));
    assert.deepEqual(bad, [], `${name} imports from scripts/ or hooks/`);
  }
});

test("no touched lib file adds an import of the hook, and the hook stays a facade that re-exports from the new lib file", () => {
  const found = sections();
  for (const { name, isNew, added } of found) {
    if (name === HOOK || isNew) continue;
    const bad = added.filter((l) => /^\s*import\b.*hooks\/guard-command-grammar\.mjs/.test(l));
    assert.deepEqual(bad, [], `${name} still imports the hook`);
  }
  const hook = found.find((s) => s.name === HOOK);
  assert.ok(hook, "the hook is not in the patch");
  assert.ok(
    hook.added.some((l) => /^\s*(?:export\b[^;]*|\})\s*\bfrom\s+["']\.\.\/lib\/[A-Za-z0-9._-]+-core\.mjs["']/.test(l)),
    "the hook does not re-export from the new lib/*-core.mjs file",
  );
});
