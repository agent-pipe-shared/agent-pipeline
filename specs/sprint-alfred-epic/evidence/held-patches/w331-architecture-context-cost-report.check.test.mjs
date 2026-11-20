// SPDX-License-Identifier: SUL-1.0
// Check for the held patch w331 (candidate 33, slice C33-AFA, AC-108): the patch exists, is non-empty, applies to the repository root it was cut for and touches only its write list.
// `git apply --check` writes nothing. Once the chain is applied the patch no longer applies forward, so the check accepts the reverse direction as well (the patch is then already part of the tree).
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "w331-architecture-context-cost-report.patch");
const ALLOWED = [
  "plugins/pipeline-core/scripts/architecture-boundary-check.mjs",
  "plugins/pipeline-core/scripts/architecture-boundary-check.test.mjs",
  "plugins/pipeline-core/lib/architecture-verdict-label.mjs",
  "plugins/pipeline-core/lib/architecture-verdict-label.test.mjs",
];

test("w331 the patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("w331 the patch applies to the repository root (git apply --check, nothing is written)", () => {
  const forward = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" });
  if (forward.status === 0) return;
  // Already part of the tree (later chain commits may have changed the same files, so a reverse check is not reliable): every touched file carries a line this patch added.
  const sections = readFileSync(PATCH, "utf8").split(/^diff --git /mu).slice(1);
  assert.ok(sections.length > 0, `${forward.stderr}`);
  for (const section of sections) {
    const file = /^a\/(\S+) b\//u.exec(section)?.[1];
    const added = section.split("\n").filter((line) => line.startsWith("+") && !line.startsWith("+++")).map((line) => line.slice(1).trim()).filter((line) => line.length >= 30);
    const current = readFileSync(join(ROOT, file), "utf8");
    assert.ok(added.some((line) => current.includes(line)), `${file} neither takes the patch nor carries a line it added: ${forward.stderr}`);
  }
});

test("w331 the patch touches only the briefed files and carries the check and its test", () => {
  const touched = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0);
  for (const file of touched) assert.ok(ALLOWED.includes(file), `unexpected path ${file}`);
  for (const file of ["plugins/pipeline-core/scripts/architecture-boundary-check.mjs", "plugins/pipeline-core/scripts/architecture-boundary-check.test.mjs"]) assert.ok(touched.includes(file), `missing ${file}`);
});
