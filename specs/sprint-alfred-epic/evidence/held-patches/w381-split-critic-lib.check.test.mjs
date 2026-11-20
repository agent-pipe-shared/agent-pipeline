// SPDX-License-Identifier: SUL-1.0
// Check for the held patch w381-split-critic-lib.patch (candidate 33, slice C33-L3CR1, layering slice critic,
// criterion binding AC-108). Plain node:test; no producer or product run.
// The patch is a diff against the stacked candidate 33 clone (chains B, C, D, E applied), not against the repository HEAD:
// when the repository does not apply it cleanly, the apply case is skipped with the reason, not failed.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(import.meta.dirname ?? HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "w381-split-critic-lib.patch");

const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/critic-packet-preflight.mjs",
  "plugins/pipeline-core/scripts/check-critic-skip-coverage.mjs",
  "plugins/pipeline-core/scripts/session-critic-finalizer.mjs",
  "plugins/pipeline-core/scripts/critic-export-consent.mjs",
  "plugins/pipeline-core/lib/guard/constants.mjs",
  "plugins/pipeline-core/lib/close-authorship-record.mjs",
  "plugins/pipeline-core/lib/critic-verify-lifecycle.mjs",
  "plugins/pipeline-core/lib/close-quality-readback.mjs",
  "plugins/pipeline-core/lib/native-critic-export-admission.mjs",
  "plugins/pipeline-core/lib/session-critic-finalizer-read.mjs",
  "plugins/pipeline-core/lib/critic-lifecycle-admission.mjs",
  "plugins/pipeline-core/lib/critic-verify-readiness.mjs",
  "plugins/pipeline-core/lib/critic-packet-preflight-read.mjs",
  "plugins/pipeline-core/lib/critic-source-return.mjs",
  "plugins/pipeline-core/lib/critic-split.mjs",
  "plugins/pipeline-core/lib/critic-generic-batch.mjs",
  "plugins/pipeline-core/lib/runbook-paths.mjs",
  "plugins/pipeline-core/lib/feature-package-registration.mjs",
  "plugins/pipeline-core/lib/review-admission-read.mjs",
  "plugins/pipeline-core/lib/critic-course-admission.mjs",
  "plugins/pipeline-core/lib/historical-fresh-review-admission.mjs",
  "plugins/pipeline-core/lib/critic-review-lineage.mjs",
  "plugins/pipeline-core/lib/guard-maintenance-window.mjs",
]);
const NEW_LIB = /^plugins\/pipeline-core\/lib\/critic-[A-Za-z0-9._-]+\.mjs$/;
const SCRIPT_IMPORT = /^\+\s*(?:import\b[^;]*\bfrom\s*|export\b[^;]*\bfrom\s*|import\s*)["'`][^"'`]*\/(?:scripts|hooks)\/[^"'`]*["'`]/;
// The four scripts of this slice, as an import specifier in a lib file.
const FOUR_SCRIPTS = /\/scripts\/(?:critic-packet-preflight|check-critic-skip-coverage|session-critic-finalizer|critic-export-consent)\.mjs["']/;

function sections() {
  const text = readFileSync(PATCH, "utf8");
  return text.split(/^diff --git /m).slice(1).map((section) => {
    const name = /^a\/(\S+) b\/\S+/.exec(section)?.[1];
    const lines = section.split("\n");
    return {
      name,
      isNew: lines.some((l) => l.startsWith("new file mode")),
      added: lines.filter((l) => l.startsWith("+") && !l.startsWith("+++")),
      removed: lines.filter((l) => l.startsWith("-") && !l.startsWith("---")),
    };
  });
}

test("the patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the patch applies to the repository root; a clean refusal against the chain-free HEAD is reported as skipped", (t) => {
  const result = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" });
  if (result.status === 0) return;
  const reverse = spawnSync("git", ["apply", "--check", "--reverse", PATCH], { cwd: ROOT, encoding: "utf8" });
  if (reverse.status === 0) return;
  t.skip(`the repository does not apply the stacked-base patch cleanly (chain patches B to E are not applied here): ${String(result.stderr).split("\n")[0]}`);
});

test("the patch touches only the listed files and new lib/critic-*.mjs files", () => {
  const files = sections().map((s) => s.name);
  assert.ok(files.length > 0);
  for (const f of files) assert.ok(ALLOWED.has(f) || NEW_LIB.test(f), `unexpected file ${f}`);
  const added = sections().filter((s) => s.isNew).map((s) => s.name);
  assert.ok(added.length >= 1, "at least one new lib/critic-*.mjs file must be added");
  for (const f of added) assert.match(f, NEW_LIB, `a new file outside the allowed name pattern: ${f}`);
});

test("a new lib file stays under 1000 lines and imports nothing from scripts/ or hooks/", () => {
  for (const s of sections().filter((x) => x.isNew)) {
    assert.ok(s.added.length < 1000, `${s.name} has ${s.added.length} lines`);
    for (const line of s.added) assert.ok(!SCRIPT_IMPORT.test(line), `${s.name} imports a script or hook: ${line}`);
  }
});

test("no touched lib file gains an import from scripts/ or hooks/, and at least one lib import of the four scripts is removed", () => {
  const touched = sections().filter((s) => s.name.startsWith("plugins/pipeline-core/lib/"));
  let removedImports = 0;
  for (const s of touched) {
    for (const line of s.added) assert.ok(!SCRIPT_IMPORT.test(line), `${s.name} gains a script or hook import: ${line}`);
    removedImports += s.removed.filter((l) => /^-\s*import\b/.test(l) && FOUR_SCRIPTS.test(l)).length;
  }
  assert.ok(removedImports >= 1, "no lib import of the four scripts is removed");
});

test("a script keeps its export names: no export of the four scripts is removed without being re-exported", () => {
  const scripts = sections().filter((s) => s.name.startsWith("plugins/pipeline-core/scripts/"));
  for (const s of scripts) {
    const removedExports = s.removed.filter((l) => /^-export\s+(?:async\s+)?(?:function|const|class)\s/.test(l));
    for (const line of removedExports) {
      const name = /^-export\s+(?:async\s+)?(?:function\*?|const|class)\s+([A-Za-z0-9_$]+)/.exec(line)?.[1];
      assert.ok(name, `cannot read the name of ${line}`);
      const reexported = s.added.some((l) => /^\+\s*export\b/.test(l) && new RegExp(`\\b${name}\\b`).test(l));
      assert.ok(reexported, `${s.name} drops the export ${name} without re-exporting it`);
    }
  }
});
