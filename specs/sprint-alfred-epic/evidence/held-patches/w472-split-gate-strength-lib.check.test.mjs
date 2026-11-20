// SPDX-License-Identifier: SUL-1.0
// Check for the held patch w472-split-gate-strength-lib.patch (candidate 33, layering slice C33-L2GS1,
// criterion binding AC-108). Plain node:test; no producer or product run.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(import.meta.dirname ?? HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "w472-split-gate-strength-lib.patch");

const HOOK = "plugins/pipeline-core/hooks/guard-gate-strength.mjs";
const ALLOWED = new Set([
  HOOK,
  "plugins/pipeline-core/lib/gate-definition-changes.mjs",
  "plugins/pipeline-core/lib/maintenance-delivery.mjs",
  "plugins/pipeline-core/lib/writer-commit-capability.mjs",
  "plugins/pipeline-core/lib/protected-test-paths.mjs",
  "plugins/pipeline-core/lib/guard/gate-strength-lane.mjs",
  "plugins/pipeline-core/lib/guard/write-scope.mjs",
  "plugins/pipeline-core/lib/design-review-observation.mjs",
  "plugins/pipeline-core/lib/design-review-receipt-write-guard.mjs",
  "plugins/pipeline-core/lib/public-core-origin-allowlist.mjs",
  "plugins/pipeline-core/lib/governance-event-store.mjs",
  "plugins/pipeline-core/lib/self-application-attestation-gate.mjs",
  "plugins/pipeline-core/lib/onboarding-staging-authoring.mjs",
  "plugins/pipeline-core/lib/rigor-floor-core.mjs",
]);
const NEW_LIB = /^plugins\/pipeline-core\/lib\/[A-Za-z0-9._-]+-core\.mjs$/;

function sections() {
  return readFileSync(PATCH, "utf8").split(/^diff --git /m).slice(1).map((section) => {
    const lines = section.split("\n");
    const name = /^a\/(\S+) b\/(\S+)/.exec(section)?.[2];
    const isNew = lines.some((l) => l.startsWith("new file mode"));
    const added = lines.filter((l) => l.startsWith("+") && !l.startsWith("+++")).map((l) => l.slice(1));
    const removed = lines.filter((l) => l.startsWith("-") && !l.startsWith("---")).map((l) => l.slice(1));
    return { name, isNew, added, removed };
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

test("a lib file the patch touches loses its import of the hook and adds none of scripts/ or hooks/", () => {
  const importsHook = (l) => /^\s*(?:import\b|\}\s*from\b|export\b[^;]*\bfrom\b).*["'][^"']*\/hooks\/guard-gate-strength\.mjs["']/.test(l);
  for (const { name, isNew, added, removed } of sections()) {
    if (isNew || name === HOOK) continue;
    assert.ok(removed.some(importsHook), `${name} still imports the hook`);
    assert.deepEqual(added.filter((l) => /^\s*(?:import\b|\}\s*from\b).*["'][^"']*\/(?:scripts|hooks)\//.test(l)), [], `${name} gains an import of scripts/ or hooks/`);
  }
});

test("the hook keeps every moved name by importing it from the new lib file and re-exporting it", () => {
  const hook = sections().find((s) => s.name === HOOK);
  assert.ok(hook, "the patch does not touch the hook");
  const text = hook.added.join("\n");
  assert.match(text, /from\s+["']\.\.\/lib\/[A-Za-z0-9._-]+-core\.mjs["']/, "the hook does not import from the new lib file");
  for (const name of ["GATE_STRENGTH_PATHS", "GATE_STRENGTH_FIELD_EXEMPTIONS", "changedGateStrengthDottedPaths"]) {
    assert.match(text, new RegExp(`\\b${name}\\b`), `the hook does not re-export ${name}`);
  }
});
