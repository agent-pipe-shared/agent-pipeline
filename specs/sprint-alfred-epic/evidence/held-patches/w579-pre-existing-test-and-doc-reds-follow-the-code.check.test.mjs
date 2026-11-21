// SPDX-License-Identifier: SUL-1.0
// Check file of held patch w579 (candidate 33, C33-FV-RED-B2): plain node:test, no producer or product run.
// Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.
// The patch is stacked on the candidate 33 chain, so it does not apply to a plain checkout: the apply case is SKIPPED, never failed.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

const HERE = import.meta.dirname;
const ROOT = join(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "w579-pre-existing-test-and-doc-reds-follow-the-code.patch");
const ALLOWED = Object.freeze([
  "plugins/pipeline-core/hooks/guard-lifecycle-ready.test.mjs",
  "plugins/pipeline-core/lib/critic-lane-fallback.test.mjs",
  "plugins/pipeline-core/lib/pins/signed-quality-package-route-is-not-agent-operable-on-windows.test.mjs",
  "docs/admin-steps-inventory.md",
  "README.md",
  "plugins/pipeline-core/hooks/notebook-write-coverage.test.mjs",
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

test("w579 (a) the patch exists and is not empty", () => {
  assert.ok(existsSync(PATCH), "the patch file exists");
  assert.ok(readFileSync(PATCH).length > 0, "the patch file is not empty");
  assert.ok(patchFiles().length > 0, "the patch names at least one file");
});

test("w579 (b) the patch touches only the files of the write list", () => {
  assert.deepEqual(patchFiles().map((entry) => entry.file).filter((file) => !ALLOWED.includes(file)), [], "no file outside the write list");
});

test("w579 (c) the patch restates moved locations and does not weaken or skip a case", () => {
  const files = patchFiles();
  const of = (name) => files.find((entry) => entry.file === name);
  const guard = of("plugins/pipeline-core/hooks/guard-lifecycle-ready.test.mjs");
  assert.ok(guard?.added.some((line) => line.includes("critic-split-merge.mjs --help") && line.includes("project-reset.mjs --help")), "the help flag of critic-split-merge is asserted admitted");
  assert.ok(guard?.added.some((line) => line.includes("audit-index.mjs --help")), "the refusal half uses a script without a help branch");
  const fallback = of("plugins/pipeline-core/lib/critic-lane-fallback.test.mjs");
  assert.ok(fallback?.added.some((line) => line.includes("codex-sandbox-select-core.mjs")), "AL-13 reads the core that now holds the failure classes");
  const pin = of("plugins/pipeline-core/lib/pins/signed-quality-package-route-is-not-agent-operable-on-windows.test.mjs");
  assert.ok(pin?.added.some((line) => line.includes("commit-msg-hook-install-core.mjs") && line.includes("guard-git.mjs")), "P5 keeps both halves, repointed to the installer core");
  const readme = of("README.md");
  assert.ok(readme?.added.some((line) => line.includes("Sustainable Use License 1.0 (SUL-1.0) mit der Agent-Pipeline Additional Permission")), "the existing German wording stays on one line");
  for (const entry of files.filter((item) => item.file.endsWith(".test.mjs"))) {
    assert.deepEqual(entry.added.filter((line) => /\bskip\b|\.todo\b|assert\.ok\(true/u.test(line)), [], `${entry.file}: no case is skipped or neutralised`);
  }
});

test("w579 (d) the patch applies to the real HEAD", { skip: "stacked slice, base 3d090b8033a30b4800567da017f4c678a1acfe4b (the candidate 33 stack)" }, () => {
  const run = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
});
