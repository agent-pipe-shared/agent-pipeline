// SPDX-License-Identifier: SUL-1.0
// Pin for C72 W2-S1 (AC-264 as the closest accepted criterion; PRD and Spec unchanged), intake rows B1, C27, C34, B4, C25, C32.
//
// The host commit of parallel Goldfish slices failed in 4 of 7 (Claude) and 5 of 7 (Codex) parallel stops and never in sequential
// stops. This pin holds the parts of the repair that live in the plugin files the slice owns: an unsorted path list is sorted, not
// refused; the shared stop path names runner-neutral codes and keeps the old code as an alias in the detail; a commit made only of
// declared Pipeline writer output is outside the stage-0 bound while any product path in it keeps the whole commit bounded; the
// CVCT-FILE repair names the real State path.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import * as finalizer from "../native-goldfish-host-finalizer.mjs";
import { staleApprovalRepair } from "../native-goldfish-host-state.mjs";
import { stateRelativePath } from "../pipeline-state-plan-approval-core.mjs";
import { NATIVE_GOLDFISH_BRIEFING_SCHEMA, NATIVE_GOLDFISH_RETURN_SCHEMA, validateNativeGoldfishFinal } from "../native-goldfish-host-return.mjs";
import { STAGE0_EXCEEDS_BOUND_FINDING_CODE, stage0CommitFindings } from "../stage0-commit-footprint.mjs";

const sha = (text) => createHash("sha256").update(text).digest("hex");
const binding = { schema: NATIVE_GOLDFISH_BRIEFING_SCHEMA, dispatchId: "PAR-1", candidateCommit: "a".repeat(40), candidateTree: "b".repeat(40),
  runner: "claude", role: "pipeline-core:goldfish-implementor", agentType: "goldfish-implementor", model: "claude-sonnet-5", effort: "medium", rulesetSha: "c".repeat(64),
  allowedPaths: ["src/a.mjs", "src/b.mjs", "src/c.mjs"],
  criticDecision: { schema: "pipeline.critic-required-decision.v1", trigger: { schema: "pipeline.critic-trigger-input.v1", rigorLevel: 1, riskClass: "medium", riskFlag: false,
    diff: { mechanical: false, architecture: true, guardrails: false, security: false } }, appliedRow: "T1" } };
const returned = (changedPaths) => JSON.stringify({ schema: NATIVE_GOLDFISH_RETURN_SCHEMA, dispatchId: binding.dispatchId, candidateCommit: binding.candidateCommit,
  outcome: "succeeded", report: "done", changedPaths });

test("PHC01 (B1 sort): an unsorted changedPaths list is sorted before it is compared, not refused, and binds the same digest as its sorted twin", () => {
  const unsorted = validateNativeGoldfishFinal(returned(["src/c.mjs", "src/a.mjs", "src/b.mjs"]), { binding });
  assert.equal(unsorted.ok, true, JSON.stringify(unsorted));
  assert.deepEqual(unsorted.final.changedPaths, ["src/a.mjs", "src/b.mjs", "src/c.mjs"]);
  const sorted = validateNativeGoldfishFinal(returned(["src/a.mjs", "src/b.mjs", "src/c.mjs"]), { binding });
  assert.equal(sorted.ok, true);
  assert.equal(unsorted.final.resultSha256, sorted.final.resultSha256, "the result digest binds the sorted form, so the record and the receipt re-derive it");
  assert.equal(sha("x").length, 64);
});

test("PHC02 (B1 sort): a duplicate or an outside path in an unsorted list is still refused", () => {
  assert.equal(validateNativeGoldfishFinal(returned(["src/b.mjs", "src/a.mjs", "src/b.mjs"]), { binding }).detail?.condition, "paths-duplicate");
  assert.equal(validateNativeGoldfishFinal(returned(["src/z.mjs", "src/a.mjs"]), { binding }).detail?.condition, "path-outside-allowed");
});

test("PHC03 (B1 codes): the shared stop path names the runner-neutral code and keeps the old code as an alias in the detail", () => {
  assert.equal(typeof finalizer.neutralHostCommitFailure, "function", "the finalizer exports the one place that renames an admission code");
  const renamed = finalizer.neutralHostCommitFailure({ ok: false, code: "AGY-HOST-COMMIT-PATH-MISMATCH", detail: { extraCount: 1, extraPaths: ["src/x.mjs"] } });
  assert.equal(renamed.code, "NATIVE-HOST-COMMIT-PATH-MISMATCH");
  assert.equal(renamed.detail.legacyCode, "AGY-HOST-COMMIT-PATH-MISMATCH");
  assert.deepEqual(renamed.detail.extraPaths, ["src/x.mjs"]);
  const kept = finalizer.sanitizeStopFailureDetail(renamed.detail);
  assert.equal(kept.legacyCode, "AGY-HOST-COMMIT-PATH-MISMATCH", "the closed detail keeps the alias, so an existing pin still reads it");
  assert.equal(finalizer.neutralHostCommitFailure({ ok: false, code: "NGHF-COMMIT-FAILED" }).code, "NGHF-COMMIT-FAILED", "a code without the prefix is unchanged and has no alias");
  assert.equal(finalizer.neutralHostCommitFailure({ ok: false, code: "NGHF-COMMIT-FAILED" }).detail, undefined);
});

const numstat = (...rows) => rows.map(([added, path]) => `${added}\t0\t${path}\0`).join("");
test("PHC04 (B4): a commit made only of declared Pipeline writer output is outside the stage-0 bound", async () => {
  const result = await stage0CommitFindings({ numstat: numstat([200, "project/push-threat-model.md"], [90, "architecture/fitness-model.json"]), projectDir: "" });
  assert.deepEqual(result.findings, [], JSON.stringify(result.findings));
});

test("PHC05 (B4): one product path in the same commit keeps the whole commit bounded, the writer file counted with it", async () => {
  const result = await stage0CommitFindings({ numstat: numstat([200, "project/push-threat-model.md"], [3, "plugins/pipeline-core/lib/x.mjs"]), projectDir: "" });
  assert.equal(result.findings.length, 1);
  assert.equal(result.findings[0].code, STAGE0_EXCEEDS_BOUND_FINDING_CODE);
  const writerOnlyBeyondList = await stage0CommitFindings({ numstat: numstat([200, "project/other-writer-output.md"]), projectDir: "" });
  assert.equal(writerOnlyBeyondList.findings[0]?.code, STAGE0_EXCEEDS_BOUND_FINDING_CODE, "the list is closed: a path the table does not name is not writer output");
});

test("PHC06 (C59): the CVCT-FILE repair names the real State path and the chmod command for it, not a hard-coded path", () => {
  const root = mkdtempSync(join(tmpdir(), "phc-state-"));
  try {
    const state = stateRelativePath(root);
    assert.notEqual(state, ".claude/pipeline-state.json", "the fixture must discriminate between the real path and the hard-coded one");
    const text = staleApprovalRepair("CVCT-FILE", root);
    assert.ok(text.includes(`chmod 600 ${state}`), text);
    assert.ok(!text.includes(".claude/pipeline-state.json"), text);
    assert.match(text, /owner-only ACL/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
