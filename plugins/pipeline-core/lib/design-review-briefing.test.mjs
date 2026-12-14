// SPDX-License-Identifier: SUL-1.0
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildDesignReviewBriefing, verifyDesignReviewBriefing } from "./design-review-briefing.mjs";
import { createDesignReviewReceipt } from "./design-review-receipt.mjs";
import { dispatchFindings } from "./dispatch-policy.mjs";

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

function git(cwd, ...args) {
  return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" }).trim();
}

test("CX-12a: design-review-briefing uses spawnSyncClosed without raw spawnSync", () => {
  const source = readFileSync(new URL("./design-review-briefing.mjs", import.meta.url), "utf8");
  assert.equal(/\bfrom\s+["']node:child_process["']/u.test(source), false, "must not import raw spawnSync from node:child_process");
  assert.equal(/\bspawnSync\s*\(/u.test(source), false, "must not invoke raw spawnSync()");
  assert.match(source, /import\s*\{\s*spawnSyncClosed\s*\}\s*from\s*["']\.\/sync-process\.mjs["']/u);
});

test("CX-12a: initial and delta design-review briefings include PATH HYGIENE relative-path rule and verify cleanly", () => {
  const root = mkdtempSync(join(tmpdir(), "drb-hygiene-"));
  try {
    git(root, "init", "-q");
    git(root, "config", "user.name", "Test");
    git(root, "config", "user.email", "test@example.invalid");
    git(root, "config", "commit.gpgsign", "false");
    mkdirSync(join(root, "specs/feat-x/review"), { recursive: true });
    const prdPath = "specs/feat-x/prd.md";
    const specPath = "specs/feat-x/spec.md";
    const reportPath = "specs/feat-x/review/design-review-1.md";
    writeFileSync(join(root, prdPath), "# PRD\n\nInitial PRD.\n");
    writeFileSync(join(root, specPath), "# Spec\n\nInitial Spec.\n");
    writeFileSync(join(root, reportPath), "# Report\n\n- F-1: open\n");
    git(root, "add", ".");
    git(root, "commit", "-q", "-m", "initial");
    const firstCommit = git(root, "rev-parse", "HEAD");

    const initial = buildDesignReviewBriefing({
      root,
      featureId: "feat-x",
      prdPath,
      specPath,
      rulesetSha: "0f38b425",
      modelId: "claude-sonnet-5",
      effort: "high",
    });
    assert.equal(initial.ok, true, JSON.stringify(initial));
    assert.match(initial.text, /PATH HYGIENE:.*repository-relative paths only.*never absolute host paths.*file:\/\//iu);
    assert.equal(verifyDesignReviewBriefing(initial.text).ok, true);
    assert.deepEqual(dispatchFindings({ subagentType: "pipeline-core:readiness-reviewer", prompt: initial.text }).findings, []);

    const receipt = createDesignReviewReceipt({
      featureId: "feat-x",
      previous: null,
      reviewedAt: "2026-12-14T08:00:00.000Z",
      reviewer: { runner: "codex", model: "gpt-5" },
      sources: {
        prd: { path: prdPath, sha256: sha256(readFileSync(join(root, prdPath))) },
        spec: { path: specPath, sha256: sha256(readFileSync(join(root, specPath))) },
        companions: [],
      },
      report: { path: reportPath, sha256: sha256(readFileSync(join(root, reportPath))) },
      openFindingIds: ["F-1"],
    });
    assert.equal(receipt.ok, true, JSON.stringify(receipt));
    const prevPath = "specs/feat-x/review/design-review-1.receipt.json";
    writeFileSync(join(root, prevPath), receipt.bytes);

    writeFileSync(join(root, specPath), "# Spec\n\nUpdated Spec v2.\n");
    git(root, "add", specPath);
    git(root, "commit", "-q", "-m", "update spec");

    const deltaWithCommit = buildDesignReviewBriefing({
      root,
      featureId: "feat-x",
      prdPath,
      specPath,
      previousPath: prevPath,
      previousCommit: firstCommit,
      rulesetSha: "0f38b425",
      modelId: "claude-sonnet-5",
      effort: "high",
    });
    assert.equal(deltaWithCommit.ok, true, JSON.stringify(deltaWithCommit));
    assert.match(deltaWithCommit.text, /PATH HYGIENE:.*repository-relative paths only.*never absolute host paths.*file:\/\//iu);
    assert.equal(verifyDesignReviewBriefing(deltaWithCommit.text).ok, true);
    assert.deepEqual(dispatchFindings({ subagentType: "pipeline-core:readiness-reviewer", prompt: deltaWithCommit.text }).findings, []);
    assert.equal(existsSync(join(root, deltaWithCommit.deltaDiffPath)), true);
    assert.match(readFileSync(join(root, deltaWithCommit.deltaDiffPath), "utf8"), /Updated Spec v2\./u);

    const deltaFallback = buildDesignReviewBriefing({
      root,
      featureId: "feat-x",
      prdPath,
      specPath,
      previousPath: prevPath,
      rulesetSha: "0f38b425",
      modelId: "claude-sonnet-5",
      effort: "high",
    });
    assert.equal(deltaFallback.ok, true, JSON.stringify(deltaFallback));
    assert.match(readFileSync(join(root, deltaFallback.deltaDiffPath), "utf8"), /Updated Spec v2\./u);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
