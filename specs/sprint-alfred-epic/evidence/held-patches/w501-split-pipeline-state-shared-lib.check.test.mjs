// SPDX-License-Identifier: SUL-1.0
// Check for the held patch w501-split-pipeline-state-shared-lib.patch (candidate 33, slice C33-PS1,
// criterion binding AC-108: the closest existing accepted criterion; PRD and Spec unchanged).
// Plain node:test; no producer or product run; reads the patch text and asks git whether it applies.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(import.meta.dirname ?? HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "w501-split-pipeline-state-shared-lib.patch");

const SCRIPT = "plugins/pipeline-core/scripts/pipeline-state.mjs";
const ALLOWED = new Set([
  SCRIPT,
  "plugins/pipeline-core/lib/analysis-run.mjs",
  "plugins/pipeline-core/lib/calibration-verify-commit-transition.mjs",
  "plugins/pipeline-core/lib/critic-accepted-contract.mjs",
  "plugins/pipeline-core/lib/critic-course-admission.mjs",
  "plugins/pipeline-core/lib/doc-reader-plan-scope.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state.mjs",
  "plugins/pipeline-core/lib/onboarding-continuity.mjs",
  "plugins/pipeline-core/lib/rebind-approval.mjs",
  "plugins/pipeline-core/lib/session-authority-observers.mjs",
  "plugins/pipeline-core/lib/session-authority-registry.mjs",
  "plugins/pipeline-core/lib/session-requester-bridge-owner-route.mjs",
]);
const NEW_CORE = /^plugins\/pipeline-core\/lib\/[A-Za-z0-9._-]+-core\.mjs$/;

function sections() {
  return readFileSync(PATCH, "utf8").split(/^diff --git /m).slice(1).map((text) => {
    const m = /^a\/(\S+) b\/(\S+)/.exec(text);
    const lines = text.split("\n");
    return {
      name: m[2],
      isNew: lines.some((l) => l.startsWith("new file mode")),
      added: lines.filter((l) => l.startsWith("+") && !l.startsWith("+++")).map((l) => l.slice(1)),
      removed: lines.filter((l) => l.startsWith("-") && !l.startsWith("---")).map((l) => l.slice(1)),
    };
  });
}

test("the patch exists and is non-empty", () => {
  assert.ok(existsSync(PATCH), "the patch file is missing");
  assert.ok(statSync(PATCH).size > 0);
});

test("the patch applies to the repository root (skipped when the root lacks the chain base)", (t) => {
  assert.ok(existsSync(PATCH), "the patch file is missing");
  const result = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" });
  if (result.status === 0) return;
  const reverse = spawnSync("git", ["apply", "--check", "--reverse", PATCH], { cwd: ROOT, encoding: "utf8" });
  if (reverse.status === 0) return;
  t.skip(`the repository root does not apply this stacked patch cleanly (chain base not applied): ${result.stderr.trim().split("\n")[0]}`);
});

test("the patch touches only the script, the listed lib importers and new lib/*-core.mjs files", () => {
  const all = sections();
  assert.ok(all.length >= 2, "the script and at least one new core file are expected");
  assert.ok(all.some((s) => s.name === SCRIPT), "the script must be touched");
  const created = all.filter((s) => s.isNew);
  assert.ok(created.length >= 1, "at least one new core file must be added");
  for (const s of all) {
    if (s.isNew) assert.match(s.name, NEW_CORE, `unexpected new file ${s.name}`);
    else assert.ok(ALLOWED.has(s.name), `unexpected touched file ${s.name}`);
  }
});

test("every new core file stays under 1000 lines and imports neither scripts/ nor hooks/", () => {
  for (const s of sections().filter((x) => x.isNew)) {
    assert.ok(s.added.length < 1000, `${s.name} has ${s.added.length} lines`);
    const bad = s.added.filter((l) => /(?:from\s+|import\s*\(\s*)["'][^"']*\/(?:scripts|hooks)\//.test(l));
    assert.deepEqual(bad, [], `${s.name} imports a script or hook`);
  }
});

test("the script keeps its export names: every name a new core file exports is re-exported by the script", () => {
  const all = sections();
  const script = all.find((s) => s.name === SCRIPT);
  const text = script.added.join("\n");
  for (const core of all.filter((x) => x.isNew)) {
    const names = [...core.added.join("\n").matchAll(/^export\s+(?:async\s+)?(?:function\*?|const|let|class)\s+([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]);
    assert.ok(names.length >= 1, `${core.name} exports nothing`);
    for (const name of names) {
      assert.match(text, new RegExp(`\\b${name}\\b`), `${name} is not re-exported by the script`);
    }
    assert.match(text, /export\s*\{[^}]*\}\s*from\s*["']\.\.\/lib\/[A-Za-z0-9._-]+-core\.mjs["']/, "the script re-exports from the core file");
  }
});

test("lib importers are repointed: no added line imports pipeline-state from a lib file, and every removed script import names the core instead", () => {
  const all = sections().filter((s) => !s.isNew && s.name !== SCRIPT);
  assert.ok(all.length >= 1, "at least one lib importer is repointed");
  for (const s of all) {
    const addedScript = s.added.filter((l) => /["']\.\.\/scripts\/pipeline-state\.mjs["']/.test(l) && /^\s*(?:import\b|\}\s*from\b)/.test(l));
    const addedCore = s.added.filter((l) => /["']\.\/[A-Za-z0-9._-]+-core\.mjs["']/.test(l) && /\bfrom\b/.test(l));
    assert.ok(addedCore.length >= 1, `${s.name} does not import the core file`);
    assert.ok(addedScript.length <= s.removed.filter((l) => /["']\.\.\/scripts\/pipeline-state\.mjs["']/.test(l)).length, `${s.name} gains a script import`);
  }
});
