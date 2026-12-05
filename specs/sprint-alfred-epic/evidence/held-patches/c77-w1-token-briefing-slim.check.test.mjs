import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "../../../..");
const PATCH_PATH = resolve(HERE, "c77-w1-token-briefing-slim.patch");
const NOTES_PATH = resolve(HERE, "c77-w1-token-briefing-slim.notes.md");
const SELF_PATH = fileURLToPath(import.meta.url);

const ALLOWED_PATCH_FILES = new Set([
  "plugins/pipeline-core/lib/critic-briefing-build.mjs",
  "plugins/pipeline-core/lib/critic-split.mjs",
  "plugins/pipeline-core/lib/critic-split.test.mjs",
  "plugins/pipeline-core/lib/dispatch-briefing-build.mjs",
  "plugins/pipeline-core/lib/module-slice-proposal.mjs",
  "plugins/pipeline-core/lib/module-slice-proposal.test.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing-support-1.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing.test.mjs",
  "plugins/pipeline-core/scripts/push-init.mjs",
  "plugins/pipeline-core/scripts/push-init.test.mjs",
]);

test("c77-w1-token-briefing-slim artefacts exist, stay within 1000 lines, and contain no consumer-unsafe paths", () => {
  for (const path of [PATCH_PATH, NOTES_PATH, SELF_PATH]) {
    assert.equal(existsSync(path), true, `missing held-patch artefact: ${path}`);
    const content = readFileSync(path, "utf8");
    assert.ok(content.trim().length > 0, `empty artefact: ${path}`);
    const lines = content.split("\n").length;
    assert.ok(lines <= 1000, `artefact exceeds 1000 lines (${lines}): ${path}`);
  }

  const patch = readFileSync(PATCH_PATH, "utf8");
  const addedLines = patch
    .split("\n")
    .filter((line) => line.startsWith("+") && !line.startsWith("+++ "));
  for (const line of addedLines) {
    assert.equal(
      /(\/home\/[A-Za-z0-9._-]+\/|\/Users\/[A-Za-z0-9._-]+\/|[A-Za-z]:\\Users\\[A-Za-z0-9._-]+\\)/u.test(line),
      false,
      `private path in added line: ${line}`,
    );
  }
});

test("c77-w1-token-briefing-slim patch touches only allowed files and applies cleanly", () => {
  const patch = readFileSync(PATCH_PATH, "utf8");
  const touched = [...patch.matchAll(/^diff --git a\/([^\s]+) b\/([^\s]+)$/gmu)].map((match) => {
    assert.equal(match[1], match[2], `unexpected rename in patch: ${match[1]} -> ${match[2]}`);
    return match[2];
  });
  assert.ok(touched.length > 0, "expected patched files");
  for (const file of touched) {
    assert.equal(ALLOWED_PATCH_FILES.has(file), true, `unexpected file in held patch: ${file}`);
  }

  const forward = spawnSync("git", ["apply", "--check", PATCH_PATH], { cwd: REPO_ROOT, encoding: "utf8" });
  if (forward.status !== 0) {
    const reverse = spawnSync("git", ["apply", "--reverse", "--check", PATCH_PATH], { cwd: REPO_ROOT, encoding: "utf8" });
    assert.equal(
      reverse.status,
      0,
      `held patch neither applies forward nor reverses cleanly: ${forward.stderr || forward.stdout}`,
    );
  }
});

test("c77-w1-token-briefing-slim patch includes all five AC-264 / ADR-0128 D3 levers and tests", () => {
  const patch = readFileSync(PATCH_PATH, "utf8");
  const requiredTokens = [
    // GF16-10 Part A
    "pipeline.native-goldfish-host-return.v1",
    "agent-obligations.md\\` §1.",
    "C77-GF16-10A",
    // GF16-10 Part B
    "DISPATCH_BRIEFING_STDOUT_THRESHOLD_BYTES = 4096",
    "formatDispatchBriefingStdout",
    "PUSH_INIT_DETAILS_PATH = \"scratch/push-init-details.json\"",
    "PUSH_INIT_STDOUT_THRESHOLD_BYTES = 4096",
    "formatPushInitStdout",
    "--full-output",
    "C77-GF16-10B",
    // GF16-27
    "findBuildArtifactScopeEntries",
    "DBG-BUILD-ARTIFACT-SCOPE",
    "MSP-BUILD-ARTIFACT-SCOPE",
    "C77-GF16-27",
    // GF16-29
    "CRITIC_MIN_TOOL_BUDGET = 40",
    "CRITIC_DIFF_SCALED_MAX_BUDGET = 80",
    "CRITIC_SEAMS_MIN_BUDGET = 60",
    "diffChangedLines",
    "budgetCapForPaths",
    "C77-GF16-29",
    // GF16-30
    "MECHANIC_TIER_CAP = 35",
    "MECHANIC_PATH_BOUND = 4",
    "DBG-MECHANIC-CAP-RISK",
    "C77-GF16-30",
  ];
  for (const token of requiredTokens) {
    assert.equal(patch.includes(token), true, `missing expected token in held patch: ${token}`);
  }
});
