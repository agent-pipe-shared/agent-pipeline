// SPDX-License-Identifier: SUL-1.0
// C78 W3-3 (AC-264): held-patch check for Auto Delta-Critic routing (AGY17-1a), Split-Critic token economy & scope guard (AGY17-1b),
// canonical addendum disposition note (AGY17-9), and Antigravity worktree RED-log & briefing preservation (AGY17-3).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const PATCH_URL = new URL("./c78-w3-delta-critic-red-preserve.patch", import.meta.url);
const NOTES_URL = new URL("./c78-w3-delta-critic-red-preserve.notes.md", import.meta.url);
const SELF_URL = new URL("./c78-w3-delta-critic-red-preserve.check.test.mjs", import.meta.url);
const REPO = fileURLToPath(new URL("../../../../", import.meta.url));

const REQUIRED_FILES = [
  "plugins/pipeline-core/agents/critic.md",
  "plugins/pipeline-core/lib/critic-round.mjs",
  "plugins/pipeline-core/lib/critic-round.test.mjs",
  "plugins/pipeline-core/lib/critic-split.mjs",
  "plugins/pipeline-core/lib/critic-split.test.mjs",
  "plugins/pipeline-core/scripts/agy-native-integrate.mjs",
  "plugins/pipeline-core/scripts/agy-native-integrate.test.mjs",
];

const PROTECTED_PATTERNS = [
  /^plugins\/pipeline-core\/reader-inputs\//u,
  /^plugins\/pipeline-core\/lib\/doc-reader-documentation-snapshot\.mjs$/u,
  /^plugins\/pipeline-core\/hooks\/guard-(?:git|testpath|testpath-override|gate-strength|push(?:-v2)?)\.test\.mjs$/u,
  /^harness\/scripts\/(?:verify\.mjs|pipeline-state\.test\.mjs)$/u,
  /^harness\/verify-suites\.json$/u,
  /^plugins\/pipeline-core\/hooks\/hooks\.json$/u,
  /^plugins\/pipeline-core\/lib\/(?:entrypoint|critical-human-proof-policy|public-core-origin-allowlist|self-application-attestation-gate)\.test\.mjs$/u,
  /^plugins\/pipeline-core\/hooks\/notebook-write-coverage\.test\.mjs$/u,
];

function sectionsByFile(patchText) {
  const parts = patchText.split(/^diff --git /mu).slice(1);
  const map = new Map();
  for (const part of parts) {
    const m = /^a\/(\S+) b\/(\S+)/u.exec(part);
    assert.ok(m, `malformed diff header: ${part.slice(0, 80)}`);
    assert.equal(m[1], m[2], `rename not expected in held patch: ${m[1]} -> ${m[2]}`);
    map.set(m[1], part);
  }
  return map;
}

test("C78 W3-3 held patch, notes, and check test exist, are non-empty, and stay within the 1000-line bound", () => {
  for (const url of [PATCH_URL, NOTES_URL, SELF_URL]) {
    assert.equal(existsSync(url), true);
    assert.ok(statSync(url).size > 0);
    const lines = readFileSync(url, "utf8").split("\n").length;
    assert.ok(lines <= 1000, `file exceeds 1000-line bound (${lines} lines): ${url.pathname}`);
  }
});

test("C78 W3-3 held patch touches only scoped files, passes git apply --numstat, and excludes derived mirrors and protected paths", () => {
  const patchText = readFileSync(PATCH_URL, "utf8");
  const sections = sectionsByFile(patchText);
  assert.equal(sections.size, REQUIRED_FILES.length);
  for (const required of REQUIRED_FILES) {
    assert.ok(sections.has(required), `missing required file in patch: ${required}`);
  }
  for (const path of sections.keys()) {
    for (const re of PROTECTED_PATTERNS) {
      assert.equal(re.test(path), false, `forbidden/protected path in patch: ${path}`);
    }
  }
  const numstat = spawnSync("git", ["apply", "--numstat", fileURLToPath(PATCH_URL)], { cwd: REPO, encoding: "utf8" });
  assert.equal(numstat.status, 0, numstat.stderr);
  const touched = numstat.stdout.split("\n").filter(Boolean).map((line) => line.split("\t")[2]);
  assert.deepEqual(touched.sort(), [...REQUIRED_FILES].sort());
});

test("C78 W3-3 held patch implements AGY17-1a, AGY17-1b, AGY17-9, and AGY17-3", () => {
  const sections = sectionsByFile(readFileSync(PATCH_URL, "utf8"));
  assert.match(sections.get("plugins/pipeline-core/lib/critic-round.mjs") ?? "", /\+ {8}out\.autoDeltaActivated = true;/u);
  const split = sections.get("plugins/pipeline-core/lib/critic-split.mjs") ?? "";
  assert.match(split, /Scope boundary: report findings ONLY for files in this entry/u);
  assert.match(split, /Global checks owner: perform authorship/u);
  const critic = sections.get("plugins/pipeline-core/agents/critic.md") ?? "";
  assert.match(critic, /Read & output economy/u);
  assert.match(critic, /evidence\/dispatch-critic-addendum-<taskId>\.json/u);
  const agyi = sections.get("plugins/pipeline-core/scripts/agy-native-integrate.mjs") ?? "";
  assert.match(agyi, /\+export function preserveWorktreeEvidence\(/u);
  assert.match(agyi, /preservedEvidence/u);
});
