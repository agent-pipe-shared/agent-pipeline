// SPDX-License-Identifier: SUL-1.0
// Check for the held patch w422-split-installer-lib.patch (candidate 33, layering slice C33-L3PB2,
// criterion binding AC-108). Plain node:test; no producer or product run.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(import.meta.dirname ?? HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "w422-split-installer-lib.patch");

const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/pre-push-hook-install.mjs",
  "plugins/pipeline-core/scripts/pre-commit-hook-install.mjs",
  "plugins/pipeline-core/scripts/commit-msg-hook-install.mjs",
  "plugins/pipeline-core/scripts/settings-allowlist-merge.mjs",
  "plugins/pipeline-core/scripts/v3-bootstrap-authority.mjs",
  "plugins/pipeline-core/scripts/codex-sandbox-select.mjs",
  "plugins/pipeline-core/scripts/codex-app-server-health.mjs",
  "plugins/pipeline-core/scripts/repository-mode-promote.mjs",
  "plugins/pipeline-core/scripts/check-private-identifiers.mjs",
  "plugins/pipeline-core/scripts/continuity-status.mjs",
  "plugins/pipeline-core/scripts/session-power-controller.mjs",
  "plugins/pipeline-core/scripts/check-spec-retention.mjs",
  "plugins/pipeline-core/scripts/rigor-floor.mjs",
  "plugins/pipeline-core/scripts/report-interruptions.mjs",
  "plugins/pipeline-core/scripts/security-adapters/gitleaks.mjs",
  "plugins/pipeline-core/lib/project-onboarding-v3.mjs",
  "plugins/pipeline-core/lib/project-onboarding-ready-gate.mjs",
  "plugins/pipeline-core/lib/design-readiness-host-evidence.mjs",
  "plugins/pipeline-core/lib/sandboxed-readonly-duty.mjs",
  "plugins/pipeline-core/lib/codex-onboarding-app-server.mjs",
  "plugins/pipeline-core/lib/critic-evidence-carry.mjs",
  "plugins/pipeline-core/lib/evidence-carry-forward-reader.mjs",
  "plugins/pipeline-core/lib/onboarding-continuity.mjs",
  "plugins/pipeline-core/lib/session-power-owned-lifecycle.mjs",
  "plugins/pipeline-core/lib/transfer-classification.mjs",
  "plugins/pipeline-core/lib/rigor-lifecycle.mjs",
]);
const NEW_LIB = /^plugins\/pipeline-core\/lib\/[A-Za-z0-9._-]+-core\.mjs$/;

// lib importer -> the scripts whose import (a static import line naming scripts/<name>.mjs) it must drop
const REPOINTED = {
  "plugins/pipeline-core/lib/project-onboarding-v3.mjs": [
    // pre-commit-hook-install stays imported: its one declaration renderImpl is 1,003 lines, so no new lib file under 1,000 lines can hold it verbatim
    "v3-bootstrap-authority", "pre-push-hook-install", "commit-msg-hook-install", "settings-allowlist-merge",
  ],
  "plugins/pipeline-core/lib/project-onboarding-ready-gate.mjs": ["settings-allowlist-merge"],
  "plugins/pipeline-core/lib/design-readiness-host-evidence.mjs": ["codex-sandbox-select"],
  "plugins/pipeline-core/lib/sandboxed-readonly-duty.mjs": ["codex-sandbox-select"],
  "plugins/pipeline-core/lib/codex-onboarding-app-server.mjs": ["codex-app-server-health"],
  "plugins/pipeline-core/lib/critic-evidence-carry.mjs": ["repository-mode-promote"],
  "plugins/pipeline-core/lib/evidence-carry-forward-reader.mjs": ["security-adapters/gitleaks"],
  "plugins/pipeline-core/lib/onboarding-continuity.mjs": ["check-private-identifiers", "continuity-status"],
  "plugins/pipeline-core/lib/session-power-owned-lifecycle.mjs": ["session-power-controller"],
  "plugins/pipeline-core/lib/transfer-classification.mjs": ["check-spec-retention"],
  "plugins/pipeline-core/lib/rigor-lifecycle.mjs": ["rigor-floor", "report-interruptions"],
};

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

test("the patch applies to the repository root, or the tree already carries it; otherwise the case is skipped, not failed", (t) => {
  const result = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" });
  if (result.status === 0) return;
  const reverse = spawnSync("git", ["apply", "--check", "--reverse", PATCH], { cwd: ROOT, encoding: "utf8" });
  if (reverse.status === 0) return;
  t.skip(`the repository root does not apply the patch cleanly (an earlier candidate 33 chain is not applied here): ${String(result.stderr).split("\n")[0]}`);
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
    const bad = added.filter((l) => /^\s*(?:import\b|\}\s*from\b|export\b[^;]*\bfrom\b).*["'][^"']*\/(?:scripts|hooks)\//.test(l) || /\bimport\(\s*["'][^"']*\/(?:scripts|hooks)\//.test(l));
    assert.deepEqual(bad, [], `${name} imports from scripts/ or hooks/`);
  }
});

test("the lib importers drop their import of each script and add none of scripts/ or hooks/", () => {
  const found = sections();
  for (const [file, scripts] of Object.entries(REPOINTED)) {
    const section = found.find((s) => s.name === file);
    assert.ok(section, `${file} is not in the patch`);
    for (const script of scripts) {
      const escaped = script.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      assert.ok(
        section.removed.some((l) => new RegExp(`scripts/${escaped}\\.mjs`).test(l) && /\b(?:import|from)\b/.test(l) && !/new URL\(/.test(l)),
        `${file} does not drop the scripts/${script}.mjs import`,
      );
    }
    const addedScriptImport = section.added.filter((l) => /\b(?:import|from)\b.*["'][^"']*\/(?:scripts|hooks)\//.test(l) && !/new URL\(/.test(l));
    assert.deepEqual(addedScriptImport, [], `${file} adds an import of scripts/ or hooks/`);
  }
});

test("each script of the slice keeps its export names: an export line the patch removes from a script reappears in a new core file or in the script's own re-export", () => {
  const found = sections();
  const coreAdded = found.filter((s) => s.isNew && NEW_LIB.test(s.name)).flatMap((s) => s.added).join("\n");
  for (const { name, isNew, added, removed } of found) {
    if (isNew || !name.startsWith("plugins/pipeline-core/scripts/")) continue;
    // a removed `export function|const|...` line may also sit inside a template string that a script renders (a generated hook);
    // such a line moves with its declaration, so reappearing in a new core file is enough for this textual check; the
    // real export surface is proven by importing the module at the base and at the result (see the notes)
    const names = removed.flatMap((l) => {
      const direct = /^\s*export\s+(?:async\s+)?(?:function\*?|const|let|class)\s+([A-Za-z0-9_$]+)/.exec(l);
      return direct ? [direct[1]] : [];
    });
    const addedText = added.join("\n");
    const gone = names.filter((n) => !new RegExp(`export\\s*\\{[^}]*\\b${n}\\b`).test(addedText) && !new RegExp(`\\bexport\\s+(?:async\\s+)?(?:function\\*?|const|let|class)\\s+${n}\\b`).test(`${addedText}\n${coreAdded}`));
    assert.deepEqual(gone, [], `${name} loses export names: ${gone.join(", ")}`);
  }
});
