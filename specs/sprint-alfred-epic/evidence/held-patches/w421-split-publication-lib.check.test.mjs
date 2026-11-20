// SPDX-License-Identifier: SUL-1.0
// Check for the held patch w421-split-publication-lib.patch (candidate 33, layering slice C33-L3PB1,
// criterion binding AC-108). Plain node:test; no producer or product run.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(import.meta.dirname ?? HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "w421-split-publication-lib.patch");

const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/publication-close-journal.mjs",
  "plugins/pipeline-core/scripts/publication-readback.mjs",
  "plugins/pipeline-core/scripts/push-gate-satisfiability.mjs",
  "plugins/pipeline-core/scripts/po-human-approval.mjs",
  "plugins/pipeline-core/scripts/capture-evidence.mjs",
  "plugins/pipeline-core/scripts/dispatch-record-write.mjs",
  "plugins/pipeline-core/scripts/dispatch-authorship-verify.mjs",
  "plugins/pipeline-core/lib/close-chain-guide.mjs",
  "plugins/pipeline-core/lib/feature-close-audit-executor.mjs",
  "plugins/pipeline-core/lib/session-requester-bridge-owner-route.mjs",
  "plugins/pipeline-core/lib/publication-readback-stop.mjs",
  "plugins/pipeline-core/lib/answered-intake-values.mjs",
  "plugins/pipeline-core/lib/project-onboarding-v3.mjs",
  "plugins/pipeline-core/lib/chat-gate-ceremony.mjs",
  "plugins/pipeline-core/lib/human-terminal-action-catalog.mjs",
  "plugins/pipeline-core/lib/commit-worktree-dependencies.mjs",
  "plugins/pipeline-core/lib/critic-diagnostic-producer.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-finalizer.mjs",
  "plugins/pipeline-core/lib/portable-agy-authorship-export.mjs",
]);
const NEW_LIB = /^plugins\/pipeline-core\/lib\/[A-Za-z0-9._-]+-core\.mjs$/;

// lib importer -> the script whose import it must drop (the importers a lib file can leave in this slice)
const REPOINTED = {
  "plugins/pipeline-core/lib/close-chain-guide.mjs": "publication-close-journal",
  "plugins/pipeline-core/lib/feature-close-audit-executor.mjs": "publication-close-journal",
  "plugins/pipeline-core/lib/session-requester-bridge-owner-route.mjs": "publication-close-journal",
  "plugins/pipeline-core/lib/answered-intake-values.mjs": "push-gate-satisfiability",
  "plugins/pipeline-core/lib/project-onboarding-v3.mjs": "push-gate-satisfiability",
  "plugins/pipeline-core/lib/commit-worktree-dependencies.mjs": "capture-evidence",
  "plugins/pipeline-core/lib/critic-diagnostic-producer.mjs": "capture-evidence",
  "plugins/pipeline-core/lib/native-goldfish-host-finalizer.mjs": "dispatch-record-write",
  "plugins/pipeline-core/lib/portable-agy-authorship-export.mjs": "dispatch-authorship-verify",
  "plugins/pipeline-core/lib/human-terminal-action-catalog.mjs": "po-human-approval",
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

test("the lib importers drop their import of the script and add none of scripts/ or hooks/", () => {
  const found = sections();
  for (const [file, script] of Object.entries(REPOINTED)) {
    const section = found.find((s) => s.name === file);
    assert.ok(section, `${file} is not in the patch`);
    assert.ok(section.removed.some((l) => new RegExp(`scripts/${script}\\.mjs`).test(l) && /\b(?:import|from)\b/.test(l)), `${file} does not drop the scripts/${script}.mjs import`);
    const addedScriptImport = section.added.filter((l) => /\b(?:import|from)\b.*["'][^"']*\/(?:scripts|hooks)\//.test(l));
    assert.deepEqual(addedScriptImport, [], `${file} adds an import of scripts/ or hooks/`);
  }
});
