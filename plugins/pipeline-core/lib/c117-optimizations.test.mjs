// SPDX-License-Identifier: SUL-1.0
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { previewPreCloseRigorEntries } from "../scripts/finish-feature-support.mjs";
import { writeTrackedCloseEvidenceSnapshot, renderAuditBundleQualitySection } from "./close-quality-readback.mjs";
import { readToolScopeVerdict } from "./guard/read-scope.mjs";

test("C117 P0-B: previewPreCloseRigorEntries supplies observedAt so collectRigorJournalEntry succeeds before close-feature and audit-bundle README never shows architecture-fitness missing", () => {
  const repoRoot = process.cwd();
  const state = {
    activeFeature: { id: "onboarding-c117", planPath: "specs/sprint-alfred-epic/prd.md" },
    planSubmission: { profile: "feature", planPath: "specs/sprint-alfred-epic/prd.md", specPath: "specs/sprint-alfred-epic/spec.md" },
    rigorHistory: [],
  };
  const entries = previewPreCloseRigorEntries(repoRoot, state, "onboarding-c117");
  assert.equal(entries.length, 1, "previewPreCloseRigorEntries must return 1 rigor entry when rigorHistory is empty (was [] before C117 due to missing observedAt)");
  assert.equal(entries[0].body.featureId, "onboarding-c117");
  assert.ok(entries[0].body.fitnessProjection != null, "returned entry must carry fitnessProjection");

  const root = mkdtempSync(join(tmpdir(), "c117-p0b-"));
  try {
    mkdirSync(join(root, "specs", "onboarding-c117", "evidence"), { recursive: true });
    writeTrackedCloseEvidenceSnapshot({
      root,
      featureId: "onboarding-c117",
      state,
      extraRigorEntries: entries,
    });
    const md = renderAuditBundleQualitySection({
      root,
      featureId: "onboarding-c117",
      manifest: { bundleId: "onboarding-c117", evidence: { items: [] } },
    });
    assert.doesNotMatch(md, /\| quality-row \| architecture-fitness \| missing \|/u, "audit-bundle README must not mark architecture-fitness missing");
    assert.match(md, /\| architecture-fitness \| present \|/u, "audit-bundle README must mark architecture-fitness present");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("C117 P0-A: prepare-mini-plan.mjs canonicalizes --root via realpathSync.native to prevent Windows drive-letter mismatch", () => {
  const src = readFileSync(new URL("../scripts/prepare-mini-plan.mjs", import.meta.url), "utf8");
  assert.match(src, /realpathSync\.native/u, "prepare-mini-plan.mjs must canonicalize --root with realpathSync.native");
});

test("C117 P1-C: Glob admits leading safe directory brace group with admitted extension while refusing credential/dot/extensionless patterns", () => {
  const root = mkdtempSync(join(tmpdir(), "c117-p1c-"));
  try {
    mkdirSync(join(root, "specs"), { recursive: true });
    mkdirSync(join(root, "docs"), { recursive: true });
    const allow1 = readToolScopeVerdict({ tool_name: "Glob", tool_input: { pattern: "{specs,docs,architecture,backlog}/**/*.md" } }, root, {});
    assert.equal(allow1.exitCode, 0, "leading safe directory brace with .md extension must be admitted");
    const allow2 = readToolScopeVerdict({ tool_name: "Glob", tool_input: { pattern: "{specs,docs}/**/*.{md,mjs}" } }, root, {});
    assert.equal(allow2.exitCode, 0, "leading safe directory brace combined with extension brace must be admitted");
    const denyNoExt = readToolScopeVerdict({ tool_name: "Glob", tool_input: { pattern: "{specs,docs}/**/*" } }, root, {});
    assert.equal(denyNoExt.exitCode, 2, "extensionless wildcard must stay refused");
    const denyDot = readToolScopeVerdict({ tool_name: "Glob", tool_input: { pattern: "{.git,docs}/**/*.md" } }, root, {});
    assert.equal(denyDot.exitCode, 2, "hidden/dot directory in leading brace must stay refused");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
