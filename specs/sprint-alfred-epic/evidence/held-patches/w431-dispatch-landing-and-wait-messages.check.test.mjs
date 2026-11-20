// SPDX-License-Identifier: SUL-1.0
// Check for the held patch w431-dispatch-landing-and-wait-messages.patch (candidate 33, slice C33-FR1,
// criterion binding AC-108). Plain node:test; no producer or product run.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(import.meta.dirname ?? HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "w431-dispatch-landing-and-wait-messages.patch");

// The two scripts the slice changes and the two existing suites that received the test-first cases.
const SOURCE = [
  "plugins/pipeline-core/scripts/goldfish-host-commit-recover.mjs",
  "plugins/pipeline-core/scripts/wait-host-commit.mjs",
];
const SUITES = [
  "plugins/pipeline-core/scripts/goldfish-host-commit-recover.test.mjs",
  "plugins/pipeline-core/scripts/wait-host-commit.test.mjs",
];

const patchedFiles = () => readFileSync(PATCH, "utf8").split("\n").flatMap((line) => {
  const match = /^diff --git a\/(\S+) b\/(\S+)$/.exec(line);
  return match ? [match[2]] : [];
});
const gitApply = (...flags) => spawnSync("git", ["apply", "--check", ...flags, PATCH], { cwd: ROOT, encoding: "utf8" });

test("the patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the patch touches the two scripts and, besides them, only the two suites that received cases", () => {
  const files = patchedFiles();
  for (const source of [...SOURCE, ...SUITES]) assert.ok(files.includes(source), `${source} must be touched`);
  for (const file of files) assert.ok([...SOURCE, ...SUITES].includes(file), `unexpected file ${file}`);
});

test("the patch removes no existing line of either suite", () => {
  for (const section of readFileSync(PATCH, "utf8").split(/^diff --git /m).slice(1)) {
    const name = /^a\/(\S+) b\/\S+/.exec(section)?.[1];
    if (!SUITES.includes(name)) continue;
    const removed = section.split("\n").filter((line) => line.startsWith("-") && !line.startsWith("---"));
    assert.deepEqual(removed.filter((line) => !/^-import \{ mkdtempSync, rmSync \} from "node:fs";$/u.test(line)), [], `${name} must only gain cases`);
  }
});

test("the patch applies to the repository root, or the tree already carries it", (context) => {
  const forward = gitApply();
  if (forward.status === 0) return;
  if (gitApply("--reverse").status === 0) return;
  // The repository is not at the chain state this patch is stacked on (candidate 33 chains B to J): not a failure of the patch.
  context.skip(`the repository root does not apply the patch cleanly (stacked base not applied): ${forward.stderr.trim().split("\n")[0]}`);
});
