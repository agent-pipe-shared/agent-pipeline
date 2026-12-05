// SPDX-License-Identifier: SUL-1.0
// Delivery check for held patch c77-w3-g23-help (register critic-round-cli.mjs in SCRIPTS_ANSWERING_HELP, <= 1000 lines).
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const HERE = import.meta.dirname;
const REPO = resolve(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "c77-w3-g23-help.patch");
const NOTES = join(HERE, "c77-w3-g23-help.notes.md");
const CHECK = join(HERE, "c77-w3-g23-help.check.test.mjs");
const CANDIDATE_COMMIT = "e96c2e0058295a379e5629d5dceea952344940e8";
const PREREQUISITE_PATCHES = [
  ["c77-w1-ci-win-macos.patch"],
  ["c77-w1-drop-proof-wait.patch"],
  ["c77-w1-p0-bugs-audit.patch"],
  ["c77-w1-token-briefing-slim.patch"],
  ["c77-w1-guard-grammar-refusals.patch"],
  ["c77-w2-tdd-red-binding.patch"],
  ["c77-w2-arch-enter-impl.patch"],
  ["c77-w2-self-healing-close.patch"],
  ["c77-w2-design-critic-auto.patch"],
  ["c77-w2-parallel-noop-codex.patch", "--exclude=plugins/pipeline-core/lib/windows-private-state.mjs"],
  ["c77-w2-agy-witness-polish.patch"],
  ["c77-w3-integration-polish.patch"],
];
const ALLOWED = new Set(["plugins/pipeline-core/lib/guard/command-catalogue.mjs"]);

function lineCount(text) {
  if (text.length === 0) return 0;
  const breaks = text.split("\n").length - 1;
  return text.endsWith("\n") ? breaks : breaks + 1;
}

function git(cwd, args) {
  return spawnSync("git", args, { cwd, encoding: "utf8", shell: false, stdio: ["ignore", "pipe", "pipe"] });
}

test("c77-w3-g23-help: deliverables exist, are non-empty, and stay within 1000 lines", { timeout: 60000 }, () => {
  for (const file of [PATCH, NOTES, CHECK]) {
    assert.ok(existsSync(file), `${file} must exist`);
    assert.ok(statSync(file).size > 0, `${file} must be non-empty`);
    const lines = lineCount(readFileSync(file, "utf8"));
    assert.ok(lines <= 1000, `${file} exceeds 1000-line bound (${lines} lines)`);
  }
});

test("c77-w3-g23-help: held patch touches only allowed files", { timeout: 60000 }, () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "patch must touch at least one file");
  const outside = [...new Set(touched)].filter((file) => !ALLOWED.has(file));
  assert.deepEqual(outside, [], `unexpected files in patch: ${outside.join(", ")}`);
});

test("c77-w3-g23-help: git apply --check, <= 1000 lines, and SCRIPTS_ANSWERING_HELP registration succeed on top of the 12 C77 patches", { timeout: 120000 }, async () => {
  const tmp = mkdtempSync(join(tmpdir(), "c77-w3-g23-help-check-"));
  try {
    const cloned = git(REPO, ["clone", "--shared", "--no-checkout", REPO, tmp]);
    assert.equal(cloned.status, 0, cloned.stderr);
    const checkedOut = git(tmp, ["checkout", "--detach", CANDIDATE_COMMIT]);
    assert.equal(checkedOut.status, 0, checkedOut.stderr);
    for (const [patch, ...flags] of PREREQUISITE_PATCHES) {
      const applied = git(tmp, ["apply", ...flags, join(HERE, patch)]);
      assert.equal(applied.status, 0, `${patch}: ${applied.stderr}`);
    }
    const checked = git(tmp, ["apply", "--check", PATCH]);
    assert.equal(checked.status, 0, checked.stderr);
    const appliedHelp = git(tmp, ["apply", PATCH]);
    assert.equal(appliedHelp.status, 0, appliedHelp.stderr);
    const catalogueRel = "plugins/pipeline-core/lib/guard/command-catalogue.mjs";
    const catalogueLines = lineCount(readFileSync(join(tmp, catalogueRel), "utf8"));
    assert.ok(catalogueLines <= 1000, `${catalogueRel} exceeds 1000 lines (${catalogueLines})`);
    const { SCRIPTS_ANSWERING_HELP } = await import(pathToFileURL(join(tmp, catalogueRel)).href);
    assert.deepEqual(SCRIPTS_ANSWERING_HELP.get("critic-round-cli.mjs"), ["--help", "-h"]);
  } finally {
    rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
  }
});
