#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * guard-devplan.test.mjs — test suite for the Dev-Plan-Gate PreToolUse guard.
 *
 * AP1-P3 "DURIN". Run: node plugins/pipeline-core/hooks/guard-devplan.test.mjs
 * Exit: 0 = all cases pass · 1 = at least one case failed (failure list on stdout).
 *
 * Hermetics: every spawn sets CLAUDE_PROJECT_DIR to a fresh temp dir so this machine's
 * real .claude/pipeline.yaml / pipeline-state.json can never leak into these cases.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, symlinkSync, writeFileSync, rmSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { sha256CanonicalJson } from "../lib/plan-spec-state-v2.mjs";
import { canonicalSha256, canonicalizeJson } from "../lib/governance-event.mjs";
import { createGovernanceScopeController } from "../lib/governance-scope.mjs";
import { appendHumanGovernanceDecision } from "../lib/human-governance-ledger.mjs";
import { readLocalRepositoryFingerprint } from "../lib/governance-event-store.mjs";
import { writeDesignAdvisoryTransaction, DESIGN_ADVISORY_RECEIPT_DIRECTORY, DESIGN_ADVISORY_TRANSACTION_DIRECTORY } from "../lib/design-advisory-transaction.mjs";
import { designAdvisoryAdmission } from "../lib/guard-devplan-policy.mjs";
import { evaluateLifecycleReadyGuard, isReadOnlyDiagnosticCommand, isSanctionedLifecycleCommand } from "./guard-lifecycle-ready.mjs";
import { isBoundedSingleRg } from "./guard-command-grammar.mjs";
import { devPlanShellRefusalHit } from "../lib/guard/devplan-shell-lane.mjs";

function writeAdvisorTransaction(dir, { unavailable = false } = {}) {
  const commonDir = gitCommonDir(dir);
  const args = {
    repoRoot: dir, gitCommonDir: commonDir, featureId: "authority-feature",
    planPath: AUTHORITY_PLAN_PATH, specPath: AUTHORITY_SPEC_PATH,
    receiptId: "advisor-1", nativeAvailable: false,
    disposition: unavailable ? null : { decision: "accept", rationale: "The plan remains bounded." },
    finalApprovalValid: unavailable, expectedPublicSha256: null,
  };
  const receipt = {
    schema: "pipeline.advisory-receipt.v1", receiptId: "advisor-1",
    dispatch: { dispatchId: "design-1", queueRevision: 0, candidateCommit: V2_CANDIDATE.commit, candidateTree: V2_CANDIDATE.tree },
    duty: "advisory", profile: "feature",
    configuredRoute: { runner: "codex", selector: { kind: "model-id", value: "gpt-5.6-sol" }, effort: "high" },
    adapter: "consult",
    observed: unavailable ? { status: "unavailable", identity: null } : { status: "answered", identity: { provider: "openai", modelId: "gpt-5.6-sol", effort: "high" } },
    questionSha256: sha256(AUTHORITY_PLAN_BYTES), answerSha256: unavailable ? null : "b".repeat(64),
    fallback: unavailable ? { reason: "consult-unavailable", redactedErrorClass: "unavailable" } : { reason: "none", redactedErrorClass: null },
    emittedAtMs: 1,
  };
  mkdirSync(join(commonDir, DESIGN_ADVISORY_RECEIPT_DIRECTORY), { recursive: true });
  mkdirSync(join(dir, "project"), { recursive: true });
  writeFileSync(join(commonDir, DESIGN_ADVISORY_RECEIPT_DIRECTORY, "advisor-1.json"), JSON.stringify(receipt));
  return writeDesignAdvisoryTransaction(args);
}

function verifyAdvisorLanes(dir, allowed, code = null) {
  const direct = runGuard("Edit", "src/foo.ts", dir);
  const shell = evaluateLifecycleReadyGuard(
    { tool_name: "Bash", tool_input: { command: "cp scratch/change.ts src/foo.ts" } },
    { projectDir: dir, requireProjectOnboardingReadyFn: () => ({ schema: "pipeline.project-onboarding-ready-gate.v1", status: "ready", intent: "session" }) },
  );
  if (direct.code !== (allowed ? 0 : 2)) throw new Error(direct.stderr);
  if (shell.exitCode !== (allowed ? 0 : 2)) throw new Error(shell.stderr);
  if (code !== null) {
    if (!direct.stderr.includes(code)) throw new Error(direct.stderr);
    if (!shell.stderr.includes(code)) throw new Error(shell.stderr);
    // QG-04 (E12, ADR-0085): the Advisor admission route is retired; the default remediation (designAdvisoryRemediation) names the live route in both lanes.
    for (const lane of [direct, shell]) if (!lane.stderr.includes("present-plan --review-receipt") || lane.stderr.includes("design-advisory-admission.mjs")) throw new Error(lane.stderr);
  }
}


const GUARD = fileURLToPath(new URL("./guard-devplan.mjs", import.meta.url));

const ALL_DIRS = [];
function enrollFixture(dir) {
  const governance = createGovernanceScopeController({ hostStateRoot: join(dir, "fixture-host-state") });
  const inactive = governance.observe({ rootDir: dir });
  if (inactive.state !== "inactive" || inactive.requiresEnforcement !== false) throw new Error("fixture was not initially inactive");
  const plan = governance.planDecision({ rootDir: dir, decision: "enroll", by: "disposable-guard-fixture" });
  const active = governance.applyDecision(plan, { activate: true, planSha256: plan.planSha256 });
  if (active.state !== "active" || active.requiresEnforcement !== true) throw new Error("fixture enrollment did not become active");
  if (governance.observe({ rootDir: dir }).state !== "active") throw new Error("fixture enrollment was not observable");
}
function freshDir(prefix, { initializeGit = true, enroll = true, separateCommon = false } = {}) {
  const container = mkdtempSync(join(tmpdir(), `guard-devplan-${prefix}-`));
  const dir = separateCommon ? join(container, "worktree") : container;
  ALL_DIRS.push(container);
  if (separateCommon) {
    const control = join(container, "private-control");
    mkdirSync(control, { recursive: true });
    for (const args of [["init", "--quiet", control], ["-C", control, "config", "user.email", "fixture@example.invalid"], ["-C", control, "config", "user.name", "Fixture"]]) {
      const result = spawnSync("git", args, { encoding: "utf8" });
      if (result.status !== 0) throw new Error(result.stderr);
    }
    writeFileSync(join(control, "README.md"), "fixture\n");
    for (const args of [["-C", control, "add", "README.md"], ["-C", control, "commit", "--quiet", "-m", "fixture"]]) {
      const result = spawnSync("git", args, { encoding: "utf8" });
      if (result.status !== 0) throw new Error(result.stderr);
    }
    const worktree = spawnSync("git", ["-C", control, "worktree", "add", "--detach", dir, "HEAD"], { encoding: "utf8" });
    if (worktree.status !== 0) throw new Error(worktree.stderr);
  }
  if (initializeGit) {
    const found = spawnSync("git", ["-C", dir, "rev-parse", "--git-dir"], { encoding: "utf8" });
    if (found.status !== 0) {
      const initialized = spawnSync("git", ["init", "--quiet", dir], { encoding: "utf8" });
      if (initialized.status !== 0) throw new Error(initialized.stderr);
    }
    if (enroll) enrollFixture(dir);
  }
  return dir;
}
function gitCommonDir(dir) {
  const result = spawnSync("git", ["-C", dir, "rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8" });
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout.trim();
}
function writeManifest(dir, yamlText) {
  mkdirSync(join(dir, ".claude"), { recursive: true });
  writeFileSync(join(dir, ".claude", "pipeline.yaml"), yamlText);
}
function writeState(dir, obj) {
  mkdirSync(join(dir, ".claude"), { recursive: true });
  writeFileSync(join(dir, ".claude", "pipeline-state.json"), typeof obj === "string" ? obj : JSON.stringify(obj));
}
function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}
function writeAuthorityDocs(dir) {
  mkdirSync(join(dir, "specs", "feature"), { recursive: true });
  writeFileSync(join(dir, AUTHORITY_PLAN_PATH), AUTHORITY_PLAN_BYTES);
  writeFileSync(join(dir, AUTHORITY_SPEC_PATH), AUTHORITY_SPEC_BYTES);
}

function runGuard(toolName, filePath, projectDir) {
  const res = spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ tool_name: toolName, tool_input: { file_path: filePath, old_string: "a", new_string: "b" } }),
    encoding: "utf8",
    env: { ...process.env, CLAUDE_PROJECT_DIR: projectDir },
    timeout: 8_000,
  });
  return { code: res.status, stderr: res.stderr ?? "" };
}

let pass = 0;
const failures = [];
const checkFilter = process.env.PIPELINE_GUARD_DEVPLAN_TEST_FILTER ?? "";
function check(id, toolName, filePath, expectExit, { projectDir, stderrIncludes, stderrEmpty } = {}) {
  if (checkFilter !== "" && !id.includes(checkFilter)) return;
  const { code, stderr } = runGuard(toolName, filePath, projectDir);
  const problems = [];
  if (code !== expectExit) problems.push(`exit ${code} (expected ${expectExit}) -- stderr: ${stderr.trim().slice(0, 200)}`);
  for (const needle of [].concat(stderrIncludes ?? [])) {
    if (!stderr.includes(needle)) problems.push(`stderr missing "${needle}"`);
  }
  if (stderrEmpty && stderr.trim() !== "") problems.push(`stderr not empty: ${stderr.trim().slice(0, 120)}`);
  if (problems.length === 0) {
    pass++;
    console.log(`PASS  ${id}`);
  } else {
    failures.push(`${id}: ${problems.join("; ")}`);
    console.log(`FAIL  ${id} -- ${problems.join("; ")}`);
  }
}
const BLOCK = 2,
  ALLOW = 0,
  WARN = 1;

const MANIFEST_BLOCKING = "schema: pipeline.manifest.v0\ngates:\n  dev-plan:\n    mode: blocking\n    type: human\n";
const MANIFEST_WARN = "schema: pipeline.manifest.v0\ngates:\n  dev-plan:\n    mode: warn\n    type: human\n";
const MANIFEST_OFF = "schema: pipeline.manifest.v0\ngates:\n  dev-plan:\n    mode: off\n    type: human\n";
const MANIFEST_NO_GATE = "schema: pipeline.manifest.v0\ngates:\n  push:\n    mode: blocking\n    type: human\n";
const MANIFEST_CUSTOM_EXEMPT =
  "schema: pipeline.manifest.v0\ngates:\n  dev-plan:\n    mode: blocking\n    type: human\n    exemptPaths:\n      - custom/\n";
const MANIFEST_SYNTAX_BROKEN = "schema: pipeline.manifest.v0\ngates:\n  dev-plan: &anchor\n    mode: blocking\n";

const PLAN_PATH = ".claude/plans/2026-07-07-ap1-pipeline-tuning.md";
const AUTHORITY_PLAN_PATH = "specs/feature/prd.md";
const AUTHORITY_SPEC_PATH = "specs/feature/spec.md";
const AUTHORITY_PLAN_BYTES = "# PRD\n";
const AUTHORITY_SPEC_BYTES = "# Spec\n";
const V2_CANDIDATE = { commit: "b".repeat(40), tree: "c".repeat(40) };
const PLAN_SUBMISSION = {
  schema: "pipeline.plan-submission.v1",
  featureId: "authority-feature",
  planPath: AUTHORITY_PLAN_PATH,
  planSha256: sha256(AUTHORITY_PLAN_BYTES),
  specPath: AUTHORITY_SPEC_PATH,
  specSha256: sha256(AUTHORITY_SPEC_BYTES),
  profile: "feature",
  profileSha256: "3".repeat(64),
  submittedBy: "Coordinator",
  submittedAt: "2026-07-31T14:00:00.000Z",
};
const AWAITING_AUTHORITY_STATE = {
  schema: "pipeline.state.v0",
  activeFeature: { id: "authority-feature", planPath: AUTHORITY_PLAN_PATH, phase: "design" },
  planApproved: false,
  planSubmission: PLAN_SUBMISSION,
};
const DRAFT_AUTHORITY_STATE = {
  ...AWAITING_AUTHORITY_STATE,
  planInvalidation: {
    schema: "pipeline.plan-invalidation.v1",
    featureId: "authority-feature",
    invalidatedSubmissionSha256: sha256CanonicalJson(PLAN_SUBMISSION),
    invalidatedApprovalSha256: null,
    invalidatedBy: "PO",
    invalidatedAt: "2026-07-31T14:05:00.000Z",
    reason: "reopen-design",
  },
};
// NOTE: no top-level `phase` field here -- `phase` lives
// EXCLUSIVELY inside `activeFeature.phase` (via pipeline-state.mjs `set-phase`); a
// top-level `phase` key was a legacy leftover this hook has never read and would have
// silently masked a schema drift.
const UNAPPROVED_STATE = {
  schema: "pipeline.state.v0",
  activeFeature: { id: "ap1-pipeline-tuning", planPath: PLAN_PATH, phase: "design" },
  planApproved: false,
};
const APPROVED_STATE = {
  ...UNAPPROVED_STATE,
  planApproved: true,
  planApproval: {
    approvedBy: "PO",
    approvedAt: "2026-07-30T20:00:00.000Z",
  },
};
const NO_FEATURE_STATE = { schema: "pipeline.state.v0" };

// ---- DP01 no manifest at all -> allow --------------------------------------------------
{
  const dir = freshDir("no-manifest");
  check("DP01 allow  no manifest at all", "Edit", "src/foo.ts", ALLOW, { projectDir: dir, stderrEmpty: true });
}

// ---- DP02 manifest present, gate "dev-plan" absent -> allow -----------------------------
{
  const dir = freshDir("no-gate");
  writeManifest(dir, MANIFEST_NO_GATE);
  check("DP02 allow  manifest present but gate dev-plan absent", "Edit", "src/foo.ts", ALLOW, { projectDir: dir, stderrEmpty: true });
}

// ---- DP03 gate mode off -> allow --------------------------------------------------------
{
  const dir = freshDir("mode-off");
  writeManifest(dir, MANIFEST_OFF);
  writeState(dir, UNAPPROVED_STATE);
  check("DP03 allow  gate mode off", "Edit", "src/foo.ts", ALLOW, { projectDir: dir, stderrEmpty: true });
}

// ---- DP04 gate blocking, no state file -> allow -----------------------------------------
{
  const dir = freshDir("no-state");
  writeManifest(dir, MANIFEST_BLOCKING);
  check("DP04 allow  no state file at all", "Edit", "src/foo.ts", ALLOW, { projectDir: dir, stderrEmpty: true });
}

// ---- DP05 gate blocking, state present but no activeFeature -> allow with warning on product paths, silent on handover/docs/backlog (QG-04 restatement, ADR-0113 / C34-F2) ----
{
  const dir = freshDir("no-feature");
  writeManifest(dir, MANIFEST_BLOCKING);
  writeState(dir, NO_FEATURE_STATE);
  // QG-04 restatement (ADR-0119, supersedes ADR-0113 Decision 2 second bullet): the product edit is refused, no longer admitted with a warning.
  check("DP05 block no activeFeature in state refuses a product edit (ADR-0119)", "Edit", "src/foo.ts", BLOCK, {
    projectDir: dir,
    stderrIncludes: ["GUARD-DEVPLAN-NO-ACTIVE-FEATURE", "set-feature", "mini"],
  });
  check("DP05b allow no activeFeature in state stays silent on docs/handover/backlog", "Edit", "docs/state.md", ALLOW, {
    projectDir: dir,
    stderrEmpty: true,
  });
  check("DP05c allow no activeFeature in state stays silent on backlog item", "Edit", "backlog/items/item.md", ALLOW, {
    projectDir: dir,
    stderrEmpty: true,
  });
}

// ---- F23 (ADR-0119): a product edit with no active feature is refused on every entry path; the silent paths, the warn mode and the commit lane stay as they were ----
{
  const dir = freshDir("f23-no-feature");
  writeManifest(dir, MANIFEST_BLOCKING);
  writeState(dir, NO_FEATURE_STATE);
  const refusalNeedles = ["GUARD-DEVPLAN-NO-ACTIVE-FEATURE", "set-feature --id <id> --plan-path specs/<id>/prd.md", "submit-plan --by <name> --profile mini", "signature"];
  check("F23-a block Write of a product path", "Write", "src/new-module.ts", BLOCK, { projectDir: dir, stderrIncludes: refusalNeedles });
  check("F23-b block an absolute product path inside the root", "Edit", join(dir, "src", "abs.ts"), BLOCK, { projectDir: dir, stderrIncludes: ["GUARD-DEVPLAN-NO-ACTIVE-FEATURE"] });
  check("F23-c block a backslash/traversal spelling that resolves to a product path", "Edit", "docs\\..\\src\\foo.ts", BLOCK, { projectDir: dir, stderrIncludes: ["GUARD-DEVPLAN-NO-ACTIVE-FEATURE"] });
  const notebook = spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ tool_name: "NotebookEdit", tool_input: { notebook_path: "analysis/model.ipynb", new_source: "x", cell_id: "c1" } }),
    encoding: "utf8", env: { ...process.env, CLAUDE_PROJECT_DIR: dir }, timeout: 8_000,
  });
  if (notebook.status === BLOCK && (notebook.stderr ?? "").includes("GUARD-DEVPLAN-NO-ACTIVE-FEATURE")) { pass++; console.log("PASS  F23-d block NotebookEdit of a product notebook"); }
  else { failures.push(`F23-d: NotebookEdit exit ${notebook.status}: ${(notebook.stderr ?? "").slice(0, 160)}`); console.log("FAIL  F23-d NotebookEdit"); }
  for (const silent of ["scratch/probe.mjs", ".agent-pipeline/x.json", "telemetry/t.jsonl", "HISTORY.md", "specs/next/spec.md", ".claude/plans/notes.md"]) {
    check(`F23-e silent between features (${silent})`, "Edit", silent, ALLOW, { projectDir: dir, stderrEmpty: true });
  }
  // The shell lane: direct writes to a product path refuse, silent paths and opaque scripts do not (ADR-0119 Decision 4).
  const readyDeps = { projectDir: dir, requireProjectOnboardingReadyFn: () => ({ schema: "pipeline.project-onboarding-ready-gate.v1", status: "ready", intent: "session" }) };
  // Through the full lifecycle-ready guard (the Bash grammar of the guard refuses redirects and pipes before the dev-plan lane, so cp/mv are the reachable spellings there)...
  for (const command of ["cp scratch/change.ts src/foo.ts", "mv scratch/change.ts src/foo.ts"]) {
    const shell = evaluateLifecycleReadyGuard({ tool_name: "Bash", tool_input: { command } }, readyDeps);
    if (shell.exitCode === BLOCK && shell.stderr.includes("GUARD-DEVPLAN-NO-ACTIVE-FEATURE") && shell.stderr.includes("submit-plan --by <name> --profile mini")) { pass++; console.log(`PASS  F23-f shell lane refuses (${command})`); }
    else { failures.push(`F23-f ${command}: exit ${shell.exitCode}: ${String(shell.stderr).slice(0, 200)}`); console.log(`FAIL  F23-f ${command}`); }
  }
  // ...and through the dev-plan shell lane itself, which runners with other grammars reach with redirect and tee targets.
  for (const command of ["echo x > src/foo.ts", "echo x | tee src/foo.ts", "npm init -y"]) {
    const hit = devPlanShellRefusalHit(command, dir);
    if (hit?.verdict === "block" && hit.reason.includes("GUARD-DEVPLAN-NO-ACTIVE-FEATURE")) { pass++; console.log(`PASS  F23-f2 shell lane hit refuses (${command})`); }
    else { failures.push(`F23-f2 ${command}: ${JSON.stringify(hit)?.slice(0, 200)}`); console.log(`FAIL  F23-f2 ${command}`); }
  }
  for (const command of ["echo x > docs/note.md", "echo x > backlog/items/a.md", "echo x > scratch/a.txt", "node some-script.mjs"]) {
    const hit = devPlanShellRefusalHit(command, dir);
    if (hit === null || hit.advisory === true ? (hit === null || !String(hit.notice).includes("NO-ACTIVE-FEATURE")) : false) { pass++; console.log(`PASS  F23-g shell lane stays silent (${command})`); }
    else { failures.push(`F23-g ${command}: ${JSON.stringify(hit)?.slice(0, 200)}`); console.log(`FAIL  F23-g ${command}`); }
  }
  for (const command of ["cp scratch/a.md docs/note.md", "cp src/foo.ts scratch/copy.ts"]) {
    const shell = evaluateLifecycleReadyGuard({ tool_name: "Bash", tool_input: { command } }, readyDeps);
    if (shell.exitCode === ALLOW && !String(shell.stderr).includes("GUARD-DEVPLAN-NO-ACTIVE-FEATURE")) { pass++; console.log(`PASS  F23-g2 lifecycle guard silent path stays (${command})`); }
    else { failures.push(`F23-g2 ${command}: exit ${shell.exitCode}: ${String(shell.stderr).slice(0, 200)}`); console.log(`FAIL  F23-g2 ${command}`); }
  }
}
{
  // gates.dev-plan = warn keeps the warning (ADR-0119 Decision 1); gate off, no manifest and no State admit as before (Decision 2).
  const warnDir = freshDir("f23-warn");
  writeManifest(warnDir, MANIFEST_WARN);
  writeState(warnDir, NO_FEATURE_STATE);
  check("F23-h warn mode still admits a no-feature product edit with the warning", "Edit", "src/foo.ts", ALLOW, { projectDir: warnDir, stderrIncludes: ["GUARD-DEVPLAN-NO-ACTIVE-FEATURE", "WARNING"] });
  const offDir = freshDir("f23-off");
  writeManifest(offDir, MANIFEST_OFF);
  writeState(offDir, NO_FEATURE_STATE);
  check("F23-i gate off admits silently", "Edit", "src/foo.ts", ALLOW, { projectDir: offDir, stderrEmpty: true });
  const noStateDir = freshDir("f23-nostate");
  writeManifest(noStateDir, MANIFEST_BLOCKING);
  check("F23-j no State (before kickoff) admits silently", "Edit", "src/foo.ts", ALLOW, { projectDir: noStateDir, stderrEmpty: true });
  const customDir = freshDir("f23-custom-exempt");
  writeManifest(customDir, MANIFEST_CUSTOM_EXEMPT);
  writeState(customDir, NO_FEATURE_STATE);
  check("F23-k configured exemptPaths stay silent", "Edit", "custom/x.ts", ALLOW, { projectDir: customDir, stderrEmpty: true });
  // The text names the PO profile change instead of a mini that would be refused when the profile is still the onboarding intake profile.
  const lockedDir = freshDir("f23-locked");
  writeManifest(lockedDir, MANIFEST_BLOCKING);
  writeState(lockedDir, { schema: "pipeline.state.v0", selectedProfile: "standard" });
  check("F23-l locked onboarding profile: the refusal names the PO profile change", "Edit", "src/foo.ts", BLOCK, {
    projectDir: lockedDir,
    stderrIncludes: ["GUARD-DEVPLAN-NO-ACTIVE-FEATURE", "po-authority-acknowledge-plan", "--profile mini", "set-feature --id <id> --plan-path specs/<id>/prd.md"],
  });
  const closedDir = freshDir("f23-closed-profile");
  writeManifest(closedDir, MANIFEST_BLOCKING);
  writeState(closedDir, { schema: "pipeline.state.v0", selectedProfile: "standard", closedFeatures: [{ id: "feat-a", planPath: "specs/feat-a/prd.md", closedAt: "2026-11-21T12:00:00.000Z" }] });
  check("F23-m after a closed feature the mini route is named, not the profile change", "Edit", "src/foo.ts", BLOCK, {
    projectDir: closedDir,
    stderrIncludes: ["submit-plan --by <name> --profile mini"],
  });
}

// ---- C34-F2 (ADR-0113): closed-feature artifacts (spec.md, PRD, acceptance) are permanently write-protected ----
{
  const dir = freshDir("closed-feature-artifacts");
  writeManifest(dir, MANIFEST_BLOCKING);
  writeState(dir, {
    schema: "pipeline.state.v0",
    planApproved: false,
    closedFeatures: [{ id: "feat-alpha", planPath: "specs/feat-alpha/prd.md", closedAt: "2026-11-21T12:00:00.000Z" }],
  });
  for (const sealed of ["specs/feat-alpha/prd.md", "specs/feat-alpha/spec.md", "specs/feat-alpha/acceptance.md", "specs/feat-alpha/evidence/human-acceptance.md"]) {
    check(`C34-F2 block closed feature artifact (${sealed}) with no activeFeature`, "Edit", sealed, BLOCK, {
      projectDir: dir,
      stderrIncludes: ["GUARD-CLOSED-FEATURE-ARTIFACT", "feat-alpha"],
    });
  }
  check("C34-F2 allow new feature draft spec while feat-alpha is closed", "Edit", "specs/feat-beta/spec.md", ALLOW, {
    projectDir: dir,
    stderrEmpty: true,
  });
  writeState(dir, {
    ...UNAPPROVED_STATE,
    closedFeatures: [{ id: "feat-alpha", planPath: "specs/feat-alpha/prd.md", closedAt: "2026-11-21T12:00:00.000Z" }],
  });
  check("C34-F2 block closed feature spec.md even while another activeFeature is in draft", "Edit", "specs/feat-alpha/spec.md", BLOCK, {
    projectDir: dir,
    stderrIncludes: ["GUARD-CLOSED-FEATURE-ARTIFACT", "feat-alpha"],
  });
}

// ---- DP06 approval alone stays design-gated; implementation phase admits edits ----------
{
  const dir = freshDir("approved", { enroll: false });
  const initialized = spawnSync("git", ["init", "--quiet", dir], { encoding: "utf8" });
  if (initialized.status !== 0) throw new Error(initialized.stderr);
  enrollFixture(dir);
  writeManifest(dir, MANIFEST_BLOCKING);
  writeState(dir, APPROVED_STATE);
  check("DP06 block approved design before explicit implementation phase", "Edit", "src/foo.ts", BLOCK, {
    projectDir: dir,
    stderrIncludes: ["approved", "set-phase"],
  });
  writeAuthorityDocs(dir);
  writeState(dir, v2AuthorityState({ repositoryFingerprint: "7".repeat(64) }));
  writeAdvisorTransaction(dir);
  check("DP06b allow exact approved implementation", "Edit", "src/foo.ts", ALLOW, {
    projectDir: dir,
    stderrEmpty: true,
  });
}

// ---- DP07 gate blocking, unapproved, non-exempt path -> block, names feature id ---------
{
  const dir = freshDir("block");
  writeManifest(dir, MANIFEST_BLOCKING);
  writeState(dir, UNAPPROVED_STATE);
  check("DP07 block  unapproved + non-exempt path -> names feature id", "Edit", "src/foo.ts", BLOCK, {
    projectDir: dir,
    stderrIncludes: ["ap1-pipeline-tuning", "guard-devplan"],
  });
}

// ---- C21F a feature package past implementing refuses a hand edit, on the real hook -----
{
  const dir = freshDir("package-hand-edit");
  writeManifest(dir, MANIFEST_BLOCKING);
  writeState(dir, APPROVED_STATE);
  mkdirSync(join(dir, "specs", "feature-abc"), { recursive: true });
  writeFileSync(join(dir, "specs", "feature-abc", "lifecycle.json"), JSON.stringify({ state: "completed" }));
  check("C21F block hand edit of a completed feature package", "Edit", "specs/feature-abc/lifecycle.json", BLOCK, {
    projectDir: dir,
    stderrIncludes: ["GUARD-FEATURE-PACKAGE-HAND-EDIT", "--one-shot"],
  });
}

// ---- CGF-09 an edit of an approved architecture file is admitted and says what it costs ----
{
  const dir = freshDir("architecture-edit-notice");
  writeManifest(dir, MANIFEST_BLOCKING);
  writeState(dir, APPROVED_STATE);
  mkdirSync(join(dir, "architecture", "map"), { recursive: true });
  writeFileSync(join(dir, "architecture", "design-materialization.json"), JSON.stringify({ schema: "pipeline.architecture-design-materialization.v1", designSha256: "e".repeat(64), targets: [{ path: "architecture/map/index.md", sha256: "f".repeat(64) }, { path: "architecture/map/core.md", sha256: "a".repeat(64) }] }));
  check("CGF-09 notice on an edit of an approved architecture file", "Edit", "architecture/map/index.md", ALLOW, {
    projectDir: dir,
    stderrIncludes: ["ARCHITECTURE-DESIGN-ARTIFACT-DRIFT", "reopen-design", "e".repeat(64)],
  });
  check("CGF-09 notice on a concept file names sanctioned Contract Notes exception", "Edit", "architecture/map/core.md", ALLOW, {
    projectDir: dir,
    stderrIncludes: ["ARCHITECTURE-DESIGN-ARTIFACT-DRIFT", "reopen-design", "## Contract Notes", "e".repeat(64)],
  });
  check("CGF-09 a file the design did not materialize stays silent", "Edit", "architecture/map/other.md", ALLOW, { projectDir: dir, stderrEmpty: true });
}

// ---- DP08 default exempt prefixes -> allow ----------------------------------------------
{
  const prefixes = ["docs/", "specs/", ".claude/plans/", "backlog/", "scratch/"];
  for (const prefix of prefixes) {
    const dir = freshDir(`exempt-${prefix.replace(/\W/g, "")}`);
    writeManifest(dir, MANIFEST_BLOCKING);
    writeState(dir, UNAPPROVED_STATE);
    check(`DP08 allow  default exempt prefix "${prefix}"`, "Edit", `${prefix}something.md`, ALLOW, { projectDir: dir, stderrEmpty: true });
  }
}

// ---- DP27 scratch/ in the draft phase -> allow (the shipped instruction's own phase) -----
// The measured live instance: a fresh project starts in `draft`, the shipped skill sends
// every agent to `scratch/`, and this gate refused the write. DP08 above covers the
// unapproved case generically; this pins the exact phase a consumer actually meets first,
// so the two cannot drift apart. The Write tool is used deliberately -- the observed
// refusal was a Write, not an Edit.
{
  const dir = freshDir("scratch-draft");
  writeManifest(dir, MANIFEST_BLOCKING);
  writeAuthorityDocs(dir);
  writeState(dir, DRAFT_AUTHORITY_STATE);
  check("DP27 allow  draft-phase write under scratch/", "Write", "scratch/probe.mjs", ALLOW, { projectDir: dir, stderrEmpty: true });
  check("DP27b block draft-phase write to a real source path is unchanged", "Write", "src/foo.ts", BLOCK, { projectDir: dir });
}

// ---- DP28 scratch/ is UNCONDITIONAL, not merely exempt -----------------------------------
// PO directive 2026-08-12 ("scratch sollte immer zugelassen werden weil wie tmp pfad auch
// wenn pipeline nicht ready ist muss scratch immer gehen" -- backlog item
// 2026-08-08-the-scratch-cleanup-mechanism-exists-but-no-event-calls-it.md).
// DP08/DP27 above only prove the PREFIX LIST contains `scratch/`, and that list is consulted
// at the very END of this guard -- after the manifest read, the state read and the
// portable-State check, each of which can decide first. A neutral State carrying a
// machine-local `sessionCleanup` binding does exactly that: it refuses EVERY write, exempt
// prefix or not, before the prefix list is ever reached. That case is what separates "exempt"
// from "unconditional", it is the reason the early allow was hoisted above the manifest read,
// and it is red without that hoist.
{
  const dir = freshDir("scratch-unconditional");
  writeManifest(dir, MANIFEST_BLOCKING);
  writeAuthorityDocs(dir);
  mkdirSync(join(dir, "project"), { recursive: true });
  // The gate config has to be readable at whichever authority tier wins once a `project/`
  // directory exists, otherwise the fixture fails open before reaching any of this and the
  // case below would pass without proving anything (DP28b is the canary for exactly that).
  writeFileSync(join(dir, "project", "pipeline.yaml"), MANIFEST_BLOCKING);
  writeFileSync(
    join(dir, "project", "pipeline-state.json"),
    JSON.stringify({
      ...DRAFT_AUTHORITY_STATE,
      sessionCleanup: { sessionId: "prior-session", descriptorSha256: "0".repeat(64) },
    }),
  );
  check("DP28 allow  scratch/ write while the neutral State is refused as unportable", "Write", "scratch/resume-card.json", ALLOW, {
    projectDir: dir,
    stderrEmpty: true,
  });
  // Canary: without this the case above could go green because the fixture never reached the
  // gate at all (no manifest/state resolved) rather than because scratch/ is unconditional.
  check("DP28b block  same fixture still refuses a non-scratch write", "Write", "src/foo.ts", BLOCK, { projectDir: dir });
}

// ---- DP29 the unconditional allow is scoped to scratch/ and nothing else ------------------
// The exemption must not become a traversal bypass (the hoisted allow therefore sits AFTER
// this guard's posix traversal collapse, not before it), and must not widen to a path that
// merely starts with the letters "scratch".
{
  const dir = freshDir("scratch-scope");
  writeManifest(dir, MANIFEST_BLOCKING);
  writeState(dir, UNAPPROVED_STATE);
  check("DP29 block  scratch/../src traversal is not exempt", "Write", "scratch/../src/foo.ts", BLOCK, { projectDir: dir });
  check("DP29b block  a file literally named scratch is not exempt", "Write", "scratch", BLOCK, { projectDir: dir });
  check("DP29c block  a sibling directory named scratchpad is not exempt", "Write", "scratchpad/foo.ts", BLOCK, { projectDir: dir });
  check("DP29d allow  a nested path under scratch/ is exempt", "Write", "scratch/nested/deep/probe.json", ALLOW, {
    projectDir: dir,
    stderrEmpty: true,
  });
}

// ---- DP30 exact dispatch receipt is coordination evidence, not implementation -----------
{
  const dir = freshDir("dispatch-record-before-approval");
  writeManifest(dir, MANIFEST_BLOCKING);
  writeState(dir, UNAPPROVED_STATE);
  check("DP30 allow exact dispatch receipt before approval", "Write", "evidence/dispatch-record-AMONSUL-DESIGN-1.json", ALLOW, { projectDir: dir, stderrEmpty: true });
  check("DP30b block unrelated evidence before approval", "Write", "evidence/review.json", BLOCK, { projectDir: dir });
  check("DP30c block dispatch receipt traversal", "Write", "evidence/dispatch-record-X/../../src/foo.json", BLOCK, { projectDir: dir });
  check("DP30d block empty dispatch receipt id", "Write", "evidence/dispatch-record-.json", BLOCK, { projectDir: dir });
}

// ---- DP09 planPath itself -> allow -------------------------------------------------------
{
  const dir = freshDir("planpath");
  writeManifest(dir, MANIFEST_BLOCKING);
  writeState(dir, UNAPPROVED_STATE);
  check("DP09 allow  the activeFeature.planPath itself", "Edit", PLAN_PATH, ALLOW, { projectDir: dir, stderrEmpty: true });
}

// ---- DP10 custom exemptPaths honored -> allow --------------------------------------------
{
  const dir = freshDir("custom-exempt");
  writeManifest(dir, MANIFEST_CUSTOM_EXEMPT);
  writeState(dir, UNAPPROVED_STATE);
  check("DP10 allow  custom exemptPaths from manifest honored", "Edit", "custom/thing.ts", ALLOW, { projectDir: dir, stderrEmpty: true });
  // sanity: a DIFFERENT non-exempt path in the same fixture still blocks.
  check("DP10b block  non-exempt path in same custom-exempt fixture still blocks", "Edit", "src/foo.ts", BLOCK, {
    projectDir: dir,
    stderrIncludes: ["ap1-pipeline-tuning"],
  });
}

// ---- DP11 mode warn, unapproved + non-exempt -> exit 1 -----------------------------------
{
  const dir = freshDir("warn-mode");
  writeManifest(dir, MANIFEST_WARN);
  writeState(dir, UNAPPROVED_STATE);
  check("DP11 warn  mode warn, unapproved + non-exempt -> exit 1", "Edit", "src/foo.ts", WARN, {
    projectDir: dir,
    stderrIncludes: ["ap1-pipeline-tuning"],
  });
}

// ---- DP12 malformed state JSON -> WARN, not block ----------------------------------------
{
  const dir = freshDir("malformed-state");
  writeManifest(dir, MANIFEST_BLOCKING);
  writeState(dir, "{ this is not json");
  check("DP12 warn  malformed state JSON surfaces as WARN, not block", "Edit", "src/foo.ts", WARN, {
    projectDir: dir,
    stderrIncludes: ["WARN"],
  });
}

// ---- DP13 Write tool covered (not just Edit) ---------------------------------------------
{
  const dir = freshDir("write-tool");
  writeManifest(dir, MANIFEST_BLOCKING);
  writeState(dir, UNAPPROVED_STATE);
  check("DP13 block  Write tool covered alongside Edit", "Write", "src/foo.ts", BLOCK, {
    projectDir: dir,
    stderrIncludes: ["ap1-pipeline-tuning"],
  });
}

// ---- DP14 backslash path normalization ----------------------------------------------------
{
  const dir = freshDir("backslash");
  writeManifest(dir, MANIFEST_BLOCKING);
  writeState(dir, UNAPPROVED_STATE);
  check("DP14 block  backslash path still matches non-exempt (blocked)", "Edit", "src\\foo.ts", BLOCK, {
    projectDir: dir,
    stderrIncludes: ["ap1-pipeline-tuning"],
  });
  check("DP14b allow  backslash path under an exempt prefix (Windows docs\\ variant)", "Edit", "docs\\bar.md", ALLOW, {
    projectDir: dir,
    stderrEmpty: true,
  });
}

// ---- DP15 malformed manifest YAML (genuine syntax failure) -> WARN ------------------------
{
  const dir = freshDir("malformed-manifest");
  writeManifest(dir, MANIFEST_SYNTAX_BROKEN);
  check("DP15 warn  malformed manifest YAML surfaces as WARN, not block", "Edit", "src/foo.ts", WARN, {
    projectDir: dir,
    stderrIncludes: ["WARN"],
  });
}

// ---- DP16 absolute path resolution (C1 fix, from a critic review) -----------------------
// `join(dir, ...)` produces an ABSOLUTE path in the platform-native form (backslashes +
// drive letter on Windows) -- exactly the shape Claude Code's real PreToolUse contract
// delivers, unlike the relative fixture paths ("src/foo.ts") used in DP01-DP15 above.
{
  const dir = freshDir("abs-exempt-default");
  writeManifest(dir, MANIFEST_BLOCKING);
  writeState(dir, UNAPPROVED_STATE);
  check("DP16 allow  absolute exempt path (backslash, drive letter) under docs/", "Edit", join(dir, "docs", "state.md"), ALLOW, {
    projectDir: dir,
    stderrEmpty: true,
  });
}

// ---- DP17 absolute NON-exempt path inside root -> block ---------------------------------
{
  const dir = freshDir("abs-nonexempt");
  writeManifest(dir, MANIFEST_BLOCKING);
  writeState(dir, UNAPPROVED_STATE);
  check("DP17 block  absolute non-exempt path inside root", "Edit", join(dir, "src", "foo.ts"), BLOCK, {
    projectDir: dir,
    stderrIncludes: ["ap1-pipeline-tuning"],
  });
}

// ---- DP18 absolute path OUTSIDE the project root -> allow (scope boundary) --------------
{
  const dir = freshDir("abs-outside-root");
  const outsideDir = freshDir("abs-outside-root-elsewhere"); // sibling temp dir, NOT projectDir
  writeManifest(dir, MANIFEST_BLOCKING);
  writeState(dir, UNAPPROVED_STATE);
  check("DP18 allow  absolute path outside the project root (sibling tree, same drive)", "Edit", join(outsideDir, "src", "foo.ts"), ALLOW, {
    projectDir: dir,
    stderrEmpty: true,
  });
}

// ---- DP19 absolute planPath -> allow -----------------------------------------------------
{
  const dir = freshDir("abs-planpath");
  writeManifest(dir, MANIFEST_BLOCKING);
  writeState(dir, UNAPPROVED_STATE);
  check("DP19 allow  absolute path resolving to the activeFeature.planPath itself", "Edit", join(dir, PLAN_PATH), ALLOW, {
    projectDir: dir,
    stderrEmpty: true,
  });
}

// ---- DP20 manifest exemptPaths honored with absolute input -> allow ----------------------
{
  const dir = freshDir("abs-custom-exempt");
  writeManifest(dir, MANIFEST_CUSTOM_EXEMPT);
  writeState(dir, UNAPPROVED_STATE);
  check("DP20 allow  absolute path resolving under manifest exemptPaths (custom/)", "Edit", join(dir, "custom", "thing.ts"), ALLOW, {
    projectDir: dir,
    stderrEmpty: true,
  });
  // sanity: a DIFFERENT absolute non-exempt path in the same fixture still blocks.
  check("DP20b block  different absolute non-exempt path in same custom-exempt fixture still blocks", "Edit", join(dir, "src", "foo.ts"), BLOCK, {
    projectDir: dir,
    stderrIncludes: ["ap1-pipeline-tuning"],
  });
}

// ---- DP21 mixed-separator absolute variant (forward slashes appended to a Windows root) --
{
  const dir = freshDir("abs-mixed-separators");
  writeManifest(dir, MANIFEST_BLOCKING);
  writeState(dir, UNAPPROVED_STATE);
  const mixed = `${dir.replace(/\\/g, "/")}/docs/state.md`; // e.g. "C:/Users/.../docs/state.md"
  check("DP21 allow  mixed-separator absolute exempt path", "Edit", mixed, ALLOW, { projectDir: dir, stderrEmpty: true });
  const mixedBlock = `${dir.replace(/\\/g, "/")}/src/foo.ts`;
  check("DP21b block  mixed-separator absolute non-exempt path still blocks", "Edit", mixedBlock, BLOCK, {
    projectDir: dir,
    stderrIncludes: ["ap1-pipeline-tuning"],
  });
}

// ---- DP22 relative traversal must NOT count as exempt (path.normalize hardening) ---------
// Plan `2026-07-07-retro-speed.md` G-B / re-critic nit: a relative `file_path` like
// `docs/../src/foo.ts` starts with the exempt prefix "docs/" as a raw string, but
// resolves to `src/foo.ts` once `..` is collapsed -- it must BLOCK, not exempt.
{
  const dir = freshDir("traversal-relative");
  writeManifest(dir, MANIFEST_BLOCKING);
  writeState(dir, UNAPPROVED_STATE);
  check("DP22 block  relative traversal out of docs/ (docs/../src/foo.ts) is NOT exempt", "Edit", "docs/../src/foo.ts", BLOCK, {
    projectDir: dir,
    stderrIncludes: ["ap1-pipeline-tuning"],
  });
  // sanity: a traversal that resolves BACK under an exempt prefix stays exempt.
  check("DP22b allow  traversal that resolves back under docs/ (docs/../docs/state.md) stays exempt", "Edit", "docs/../docs/state.md", ALLOW, {
    projectDir: dir,
    stderrEmpty: true,
  });
}

// ---- DP23 backslash relative traversal (Windows form) ------------------------------------
{
  const dir = freshDir("traversal-relative-backslash");
  writeManifest(dir, MANIFEST_BLOCKING);
  writeState(dir, UNAPPROVED_STATE);
  check("DP23 block  backslash relative traversal out of docs\\ is NOT exempt", "Edit", "docs\\..\\src\\foo.ts", BLOCK, {
    projectDir: dir,
    stderrIncludes: ["ap1-pipeline-tuning"],
  });
}

// ---- DP24 absolute path containing a traversal segment inside the project root ----------
// `join()` itself would already collapse this in the fixture builder, so this case builds
// the absolute path by STRING CONCATENATION to actually exercise a `..` segment reaching
// guard-devplan.mjs's own `path.relative()` + `path.normalize()` handling end to end.
{
  const dir = freshDir("traversal-absolute");
  writeManifest(dir, MANIFEST_BLOCKING);
  writeState(dir, UNAPPROVED_STATE);
  const traversalAbs = `${join(dir, "docs")}${sep}..${sep}src${sep}foo.ts`;
  check("DP24 block  absolute path with a traversal segment resolving outside docs/ is NOT exempt", "Edit", traversalAbs, BLOCK, {
    projectDir: dir,
    stderrIncludes: ["ap1-pipeline-tuning"],
  });
}

// ---- DP25 exact PRD/Spec authority is editable only in draft ----------------------------
{
  const dir = freshDir("draft-authority");
  writeManifest(dir, MANIFEST_BLOCKING);
  writeAuthorityDocs(dir);
  writeState(dir, DRAFT_AUTHORITY_STATE);
  check("DP25 allow  draft exact PRD authority", "Edit", AUTHORITY_PLAN_PATH, ALLOW, {
    projectDir: dir,
    stderrEmpty: true,
  });
  check("DP25b allow  draft exact Spec authority", "Edit", AUTHORITY_SPEC_PATH, ALLOW, {
    projectDir: dir,
    stderrEmpty: true,
  });
  check("DP25c block  draft implementation path remains gated", "Edit", "src/implementation.mjs", BLOCK, {
    projectDir: dir,
    stderrIncludes: ["authority-feature", "draft"],
  });
}

// ---- DP26 submitted PRD/Spec authority remains immutable while awaiting approval --------
{
  const dir = freshDir("awaiting-authority");
  writeManifest(dir, MANIFEST_BLOCKING);
  writeAuthorityDocs(dir);
  writeState(dir, AWAITING_AUTHORITY_STATE);
  check("DP26 block  awaiting-approval exact PRD authority", "Edit", AUTHORITY_PLAN_PATH, BLOCK, {
    projectDir: dir,
    stderrIncludes: ["awaiting-approval", "immutable", "cancel-submitted-plan --by <name> --submission-sha256 ", "Only an already signed design goes through"],
  });
  check("DP26b block  awaiting-approval exact Spec authority", "Edit", AUTHORITY_SPEC_PATH, BLOCK, {
    projectDir: dir,
    stderrIncludes: ["awaiting-approval", "immutable"],
  });
}

// ---- DP27/DP28 H-AC-12 generalized dual-evaluation (legacy/v2/v4 approval path) ---------
// Before this dispatch, a non-v3-schema approval reaching lifecycle "implementing" exited
// allow unconditionally -- no second evaluation, no fail-on-disagreement. These fixtures
// build a real "pipeline.plan-approval.v2" approval (submission-free compatibility branch)
// carrying an OPTIONAL top-level `state.planApprovalDecisionReference`
// (`pipeline.human-decision-reference.v1`) and prove the dual-evaluation primitive now
// governs it: unresolved/mismatched -> BLOCK (fail closed), genuinely ledger-granted -> ALLOW.
const UNAVAILABLE = { state: "not-applicable" };

function governanceRegistry(fingerprint) {
  return {
    schema: "pipeline.governance-stream-registry.v1",
    repositoryFingerprint: fingerprint,
    canonicalization: "RFC8785",
    digestAlgorithm: "sha-256",
    eventDigestDomain: "pipeline.governance-event.v1\0",
    storageRoot: "governance/events",
    streams: [
      { streamId: "human", origin: "human", authorityClass: "human-authority", relativeRoot: "human", storageProfile: "repository-public-safe", genesis: { sequence: 0, eventDigest: null } },
      { streamId: "agent", origin: "agent", authorityClass: "non-authoritative", relativeRoot: "agent", storageProfile: "repository-public-safe", genesis: { sequence: 0, eventDigest: null } },
      { streamId: "lifecycle", origin: "lifecycle", authorityClass: "non-authoritative", relativeRoot: "lifecycle", storageProfile: "repository-public-safe", genesis: { sequence: 0, eventDigest: null } },
    ],
  };
}
function governanceCapturePolicy() {
  return {
    schema: "pipeline.governance-capture-policy.v1",
    policyId: "fixture",
    revision: "d".repeat(64),
    defaultAction: "deny",
    streams: [
      { origin: "human", purpose: "authority-history", materiality: "required", personalIdentifiability: "prohibited", contextualIdentifiability: "prohibited", storageProfile: "repository-public-safe", retention: "repository-retained", disclosure: "repository-visible", encryptionGeneration: null },
      { origin: "agent", purpose: "declared-assumption", materiality: "policy-selected", personalIdentifiability: "prohibited", contextualIdentifiability: "prohibited", storageProfile: "repository-public-safe", retention: "repository-retained", disclosure: "repository-visible", encryptionGeneration: null },
      { origin: "lifecycle", purpose: "deterministic-lifecycle", materiality: "required", personalIdentifiability: "prohibited", contextualIdentifiability: "prohibited", storageProfile: "repository-public-safe", retention: "repository-retained", disclosure: "repository-visible", encryptionGeneration: null },
    ],
    sanitizedReceipt: { allowEventId: true, allowEventDigest: true, allowCheckpoint: true, allowReasonText: false },
    mandatoryEventClasses: [],
  };
}
function governanceGrantDecision({ fingerprint, decisionId, packageId, artifacts }) {
  return {
    decisionId,
    event: "granted",
    outcome: "granted",
    authorityClass: "product-owner",
    identityAssurance: "locally-attributed",
    timeAssurance: "locally-observed",
    scope: { repositoryFingerprint: fingerprint, candidate: V2_CANDIDATE, packageId, action: "APPROVE_PLAN", environment: "local", artifacts },
    reasonCode: "APPROVED",
    policyDigest: "a".repeat(64),
    ruleDigest: "f".repeat(64),
    validity: { notBeforeEpochMs: 1, expiresAtEpochMs: 4_102_444_800_000, singleUse: true },
    links: { requestDecisionId: "request-1", consumesDecisionId: null, revokesDecisionId: null, expiresDecisionId: null, supersedesDecisionId: null, correctsDecisionId: null },
  };
}
function governanceGrantIntent({ fingerprint, capturePolicyDigest, decision }) {
  return {
    schema: "pipeline.governance-event-envelope.v1",
    payloadSchema: "pipeline.human-governance-decision.v1",
    canonicalization: "RFC8785",
    digestAlgorithm: "sha-256",
    eventId: "human-event-1",
    idempotencyKey: "human-idempotency-1",
    origin: "human",
    authorityClass: "human-authority",
    eventType: "human.granted",
    occurredAtEpochMs: 2,
    observedAtEpochMs: 2,
    timeAssurance: "locally-observed",
    repositoryFingerprint: fingerprint,
    sourceUri: `urn:pipeline:repository:${fingerprint}`,
    streamId: "human",
    correlation: { featureId: UNAVAILABLE, packageId: UNAVAILABLE, requestId: UNAVAILABLE, sessionId: UNAVAILABLE, dispatchId: UNAVAILABLE, traceId: UNAVAILABLE },
    candidate: V2_CANDIDATE,
    artifacts: [UNAVAILABLE],
    policy: { policyDigest: UNAVAILABLE, configurationDigest: UNAVAILABLE, capturePolicyDigest, redactionPolicyDigest: UNAVAILABLE },
    classification: "repository-public-safe",
    storageProfile: "repository-public-safe",
    retentionCompatibility: "repository-retained",
    disclosureClass: "repository-visible",
    payload: decision,
  };
}
/** Real git-init + governance-ledger fixture backing a genuinely resolvable grant. */
async function writeGovernanceLedgerGrant(dir, { decisionId, packageId, artifacts }) {
  const existing = spawnSync("git", ["-C", dir, "rev-parse", "--git-dir"], { encoding: "utf8" });
  if (existing.status !== 0) {
    const initialized = spawnSync("git", ["init", "-q", dir], { encoding: "utf8" });
    if (initialized.status !== 0) throw new Error(initialized.stderr);
  }
  const fingerprint = await readLocalRepositoryFingerprint({ repositoryRoot: dir });
  const policy = governanceCapturePolicy();
  await mkdir(join(dir, "governance", "events"), { recursive: true });
  await writeFile(join(dir, "governance", "events", "registry.json"), `${canonicalizeJson(governanceRegistry(fingerprint))}\n`);
  await writeFile(join(dir, "governance", "events", "capture-policy.json"), `${canonicalizeJson(policy)}\n`);
  const decision = governanceGrantDecision({ fingerprint, decisionId, packageId, artifacts });
  const receipt = await appendHumanGovernanceDecision({
    repositoryRoot: dir,
    repositoryFingerprint: fingerprint,
    intent: governanceGrantIntent({ fingerprint, capturePolicyDigest: canonicalSha256(policy), decision }),
  });
  return { fingerprint, checkpoint: receipt.checkpoint, decisionDigest: canonicalSha256(decision) };
}
function v2AuthorityState({ repositoryFingerprint }) {
  return {
    schema: "pipeline.state.v0",
    activeFeature: { id: "authority-feature", planPath: AUTHORITY_PLAN_PATH, phase: "implementation" },
    planApproved: true,
    planApproval: {
      schema: "pipeline.plan-approval.v2",
      approvedBy: "PO",
      approvedAt: "2026-07-30T20:00:00.000Z",
      specBoundBy: "PO",
      specBoundAt: "2026-07-30T20:05:00.000Z",
      poGateAuthority: {
        schema: "pipeline.po-gate-authority.v2",
        humanFacing: "en",
        sourceSha256: "1".repeat(64),
        runtimeSha256: "2".repeat(64),
        receiptSha256: "3".repeat(64),
        repositoryFingerprint,
        planPath: AUTHORITY_PLAN_PATH,
        planSha256: sha256(AUTHORITY_PLAN_BYTES),
        specPath: AUTHORITY_SPEC_PATH,
        specSha256: sha256(AUTHORITY_SPEC_BYTES),
      },
    },
  };
}
function decisionReference({ fingerprint, decisionId, decisionDigest, checkpoint }) {
  return {
    schema: "pipeline.human-decision-reference.v1",
    decisionId,
    decisionDigest,
    candidate: V2_CANDIDATE,
    checkpoint: checkpoint ?? {
      repositoryFingerprint: fingerprint,
      streamId: "human",
      sequence: 1,
      eventDigest: "9".repeat(64),
      candidateCommit: V2_CANDIDATE.commit,
      candidateTree: V2_CANDIDATE.tree,
    },
  };
}

// ---- DP27 no ledger backing the reference at all -> BLOCK (fail closed, disagreement) ----
{
  const dir = freshDir("v2-reference-unresolved");
  writeManifest(dir, MANIFEST_BLOCKING);
  writeAuthorityDocs(dir);
  const fingerprint = "7".repeat(64);
  const state = {
    ...v2AuthorityState({ repositoryFingerprint: fingerprint }),
    planApprovalDecisionReference: decisionReference({ fingerprint, decisionId: "grant-1", decisionDigest: "8".repeat(64) }),
  };
  writeState(dir, state);
  check("DP27 block  legacy/v2 approval + present-but-unresolvable decision reference fails closed", "Edit", "src/foo.ts", BLOCK, {
    projectDir: dir,
    stderrIncludes: ["authority-feature", "human ledger"],
  });
}

// ---- DP28 a genuinely resolvable, ledger-granted reference -> ALLOW (agreement) ----------
{
  const dir = freshDir("v2-reference-resolved");
  writeManifest(dir, MANIFEST_BLOCKING);
  writeAuthorityDocs(dir);
  const grant = await writeGovernanceLedgerGrant(dir, {
    decisionId: "grant-1",
    packageId: "authority-feature",
    artifacts: [
      { path: AUTHORITY_PLAN_PATH, sha256: sha256(AUTHORITY_PLAN_BYTES) },
      { path: AUTHORITY_SPEC_PATH, sha256: sha256(AUTHORITY_SPEC_BYTES) },
    ],
  });
  const state = {
    ...v2AuthorityState({ repositoryFingerprint: grant.fingerprint }),
    planApprovalDecisionReference: decisionReference({
      fingerprint: grant.fingerprint,
      decisionId: "grant-1",
      decisionDigest: grant.decisionDigest,
      checkpoint: grant.checkpoint,
    }),
  };
  writeState(dir, state);
  writeAdvisorTransaction(dir);
  check("DP28 allow  legacy/v2 approval + genuinely ledger-granted decision reference agrees", "Edit", "src/foo.ts", ALLOW, {
    projectDir: dir,
    stderrEmpty: true,
  });
}

// Both real guard lanes read the same repository-private transaction. The ledger
// fixture above supplies genuine authority, including the unavailable exception.
for (const variant of ["valid", "separate-common", "missing", "public-only", "malformed", "stale-private", "stale-package", "unavailable-approved", "unavailable-no-final", "unavailable-stale-candidate"]) {
  const dir = freshDir(`advisor-${variant}`, { initializeGit: false, enroll: false, separateCommon: variant === "separate-common" });
  writeManifest(dir, MANIFEST_BLOCKING);
  writeAuthorityDocs(dir);
  const grant = await writeGovernanceLedgerGrant(dir, {
    decisionId: "grant-1", packageId: "authority-feature",
    artifacts: [
      { path: AUTHORITY_PLAN_PATH, sha256: sha256(AUTHORITY_PLAN_BYTES) },
      { path: AUTHORITY_SPEC_PATH, sha256: sha256(AUTHORITY_SPEC_BYTES) },
    ],
  });
  const state = v2AuthorityState({ repositoryFingerprint: grant.fingerprint });
  if (variant.startsWith("unavailable-") && variant !== "unavailable-no-final") {
    state.planApproval.schema = "pipeline.plan-approval.v3";
    state.planApproval.humanDecision = decisionReference({
      fingerprint: grant.fingerprint, decisionId: "grant-1",
      decisionDigest: grant.decisionDigest, checkpoint: grant.checkpoint,
    });
  }
  const written = variant === "missing" ? null : writeAdvisorTransaction(dir, { unavailable: variant.startsWith("unavailable-") });
  const privatePath = written && join(gitCommonDir(dir), DESIGN_ADVISORY_TRANSACTION_DIRECTORY, `${written.id}.json`);
  if (variant === "public-only") rmSync(privatePath);
  if (variant === "malformed") writeFileSync(privatePath, "{");
  if (variant === "stale-private") {
    const tx = JSON.parse(readFileSync(privatePath, "utf8"));
    tx.package.planSha256 = "f".repeat(64);
    writeFileSync(privatePath, JSON.stringify(tx));
  }
  if (variant === "stale-package") writeFileSync(join(dir, AUTHORITY_SPEC_PATH), "# Changed spec\n");
  if (variant === "unavailable-stale-candidate") {
    // Keep a valid ledger-backed lifecycle but change the Advisor candidate.
    const publicPath = join(dir, "project/design-advisory-admission.json");
    const record = JSON.parse(readFileSync(publicPath, "utf8"));
    record.admission.workflow.candidateCommit = "a".repeat(40);
    writeFileSync(publicPath, JSON.stringify(record));
  }
  if (variant === "separate-common") {
    if (gitCommonDir(dir) === join(dir, ".git")) throw new Error("fixture did not select its separate Git common directory");
  }
  enrollFixture(dir);
  writeState(dir, state);
  const allowed = ["valid", "separate-common", "unavailable-approved"].includes(variant);
  const code = {
    missing: "DAA-PUBLIC-UNAVAILABLE", "public-only": "DAA-PRIVATE-UNAVAILABLE",
    malformed: "DAA-PRIVATE-INVALID", "stale-private": "DAA-PRIVATE-INVALID",
    "unavailable-no-final": "DAA-UNAVAILABLE-FINAL-APPROVAL",
    "unavailable-stale-candidate": "DAA-UNAVAILABLE-FINAL-APPROVAL",
  }[variant] ?? null;
  verifyAdvisorLanes(dir, allowed, code);
  const admission = designAdvisoryAdmission(state, dir, AUTHORITY_PLAN_PATH, AUTHORITY_SPEC_PATH);
  if (admission.ok !== allowed) throw new Error(JSON.stringify(admission));
  if (variant === "stale-package" && admission.code !== "DAA-PUBLIC-INVALID") throw new Error(admission.code);
  if (variant === "valid") {
    // A state path must be rejected before the final-authority/hash reader.
    for (const badPath of ["../outside.md", "/outside.md", "specs/../feature/prd.md", "specs\\\\feature\\\\prd.md"]) {
      if (designAdvisoryAdmission(state, dir, badPath, AUTHORITY_SPEC_PATH).code !== "DAA-PATH") throw new Error("badPath");
    }
    if (process.platform !== "win32") {
      symlinkSync(join(dir, AUTHORITY_PLAN_PATH), join(dir, "plan-link.md"));
      if (designAdvisoryAdmission(state, dir, "plan-link.md", AUTHORITY_SPEC_PATH).code !== "DAA-PATH") throw new Error("symlink");
    }
  }
  pass++;
}
console.log("PASS  private Advisor transaction and exact final-approval matrix in direct and shell lanes");

// ---- DP29 sanctioned close-artifact writer: HISTORY.md and telemetry/ -> allow ----------
// backlog/items/2026-07-26-readonly-command-guard-classification.md;
// specs/sprint-phoenix-epic/RECOVERY.md R-02: mandatory root-level History/telemetry close
// records must be writable before plan approval without exempting any actual product file.
{
  const dir = freshDir("close-artifact-history");
  writeManifest(dir, MANIFEST_BLOCKING);
  writeState(dir, UNAPPROVED_STATE);
  check("DP29 allow  root-level HISTORY.md is a sanctioned close artifact", "Edit", "HISTORY.md", ALLOW, {
    projectDir: dir,
    stderrEmpty: true,
  });
  check("DP29b allow  telemetry/costs.md is a sanctioned close artifact", "Edit", "telemetry/costs.md", ALLOW, {
    projectDir: dir,
    stderrEmpty: true,
  });
  check("DP29c allow  root-level HISTORY.md matched case-insensitively", "Edit", "history.md", ALLOW, {
    projectDir: dir,
    stderrEmpty: true,
  });
}

// ---- DP30 close-artifact classification stays exact, not a loose prefix ----------------
// A file merely sharing the "history.md" string prefix, or living outside telemetry/, is
// NOT a close record and must still be gated like any other product file.
{
  const dir = freshDir("close-artifact-not-loose");
  writeManifest(dir, MANIFEST_BLOCKING);
  writeState(dir, UNAPPROVED_STATE);
  check("DP30 block  HISTORY.md.bak is NOT exempted by the close-artifact exact match", "Edit", "HISTORY.md.bak", BLOCK, {
    projectDir: dir,
    stderrIncludes: ["ap1-pipeline-tuning"],
  });
  check("DP30b block  nested docs/HISTORY.md (not root) is NOT the sanctioned close artifact", "Edit", "src/HISTORY.md", BLOCK, {
    projectDir: dir,
    stderrIncludes: ["ap1-pipeline-tuning"],
  });
  check("DP30c block  telemetry-extra/costs.md is NOT the telemetry/ close-record prefix", "Edit", "telemetry-extra/costs.md", BLOCK, {
    projectDir: dir,
    stderrIncludes: ["ap1-pipeline-tuning"],
  });
  check("DP30d block  ordinary product file src/foo.ts remains gated as before", "Edit", "src/foo.ts", BLOCK, {
    projectDir: dir,
    stderrIncludes: ["ap1-pipeline-tuning"],
  });
}

// ---- DP31 sanctioned close artifacts are exempt regardless of lifecycle phase ----------
{
  const dir = freshDir("close-artifact-approved");
  writeManifest(dir, MANIFEST_BLOCKING);
  writeState(dir, APPROVED_STATE); // approved design, not yet "implementation" -- still gated normally
  check("DP31 allow  HISTORY.md stays exempt even under an approved-but-not-implementation state", "Edit", "HISTORY.md", ALLOW, {
    projectDir: dir,
    stderrEmpty: true,
  });
  check("DP31b block  sanity: src/foo.ts is still gated in the same fixture", "Edit", "src/foo.ts", BLOCK, {
    projectDir: dir,
    stderrIncludes: ["approved", "set-phase"],
  });
}

// ---- Cleanup --------------------------------------------------------------------------
// The writer emits this exact Feature approval argv after its normal PO request
// preparation. Admission is structural only; the writer still verifies the full
// signed request and confirmation before committing any approval.
{
  const dir = freshDir("feature-approval-command", { initializeGit: false, enroll: false });
  const requestDir = join(dir, "scratch");
  mkdirSync(requestDir, { recursive: true });
  const requestName = `design-workflow-approval-request-${"a".repeat(64)}.json`;
  writeFileSync(join(requestDir, requestName), "{}\n", { mode: 0o600 });
  const stateScript = fileURLToPath(new URL("../scripts/pipeline-state.mjs", import.meta.url));
  const quote = (value) => JSON.stringify(value);
  const approve = (args) => isSanctionedLifecycleCommand(
    [process.execPath, stateScript, ...args].map(quote).join(" "), dir,
  );
  const cases = [
    ["feature approval request producer argv admitted", ["approve-plan", "--by", "PO reviewer", "--design-workflow-approval-request", `scratch/${requestName}`], true],
    ["legacy approve-plan argv preserved", ["approve-plan", "--by", "PO reviewer"], true],
    ["bootstrap receipt argv preserved", ["approve-plan", "--bootstrap-acknowledgement-receipt", `scratch/bootstrap-plan-acknowledgement-receipt-${"b".repeat(64)}.json`], true],
    ["wrong or additional approval option refused", ["approve-plan", "--by", "PO reviewer", "--design-workflow-approval-request", `scratch/${requestName}`, "--authority", "v4"], false],
    ["request path traversal refused", ["approve-plan", "--by", "PO reviewer", "--design-workflow-approval-request", `scratch/../${requestName}`], false],
    ["missing request path refused", ["approve-plan", "--by", "PO reviewer", "--design-workflow-approval-request", `scratch/design-workflow-approval-request-${"c".repeat(64)}.json`], false],
  ];
  for (const [id, args, expected] of cases) {
    const actual = approve(args);
    if (actual === expected) { pass++; console.log(`PASS  ${id}`); }
    else failures.push(`${id}: ${actual} (expected ${expected})`);
  }
  const linkPath = join(requestDir, `design-workflow-approval-request-${"d".repeat(64)}.json`);
  const outside = join(dir, "outside-request.json");
  writeFileSync(outside, "{}\n", { mode: 0o600 });
  symlinkSync(outside, linkPath);
  const symlinkAllowed = approve(["approve-plan", "--by", "PO reviewer", "--design-workflow-approval-request", `scratch/${linkPath.split(sep).at(-1)}`]);
  if (!symlinkAllowed) { pass++; console.log("PASS  symlinked feature approval request refused"); }
  else failures.push("symlinked feature approval request was admitted");
}

// Filename filters are rg option values, never read-target operands. Pattern
// files remain genuine reads and are held to the same contained-path policy.
{
  const dir = freshDir("rg-filter-grammar", { initializeGit: false, enroll: false });
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, "src", "sample.mjs"), "export const value = 1;\n", { mode: 0o600 });
  writeFileSync(join(dir, "patterns.txt"), "value\n", { mode: 0o600 });
  const cases = [
    ["short glob filter is a value, not an out-of-root read", "rg -g '*.mjs' value src", true],
    ["long glob filter is a value, not an out-of-root read", "rg --glob '*.mjs' value src", true],
    ["pattern file remains an explicit contained read target", "rg -f patterns.txt src", true],
    ["outside pattern file is refused", "rg -f ../outside-patterns.txt src", false],
    ["glob cannot select a hidden path", "rg -g '.*' value src", false],
    ["unknown rg option remains refused", "rg --pre value src", false],
  ];
  for (const [id, command, expected] of cases) {
    const actual = isReadOnlyDiagnosticCommand(command, dir);
    if (actual === expected) { pass++; console.log(`PASS  ${id}`); }
    else failures.push(`${id}: ${actual} (expected ${expected})`);
  }
  if (isBoundedSingleRg(["-g", "*.mjs", "value", "src"], dir)) { pass++; console.log("PASS  rg grammar keeps glob operand separate from read roots"); }
  else failures.push("rg grammar did not admit bounded filename filter");
}

// ---- D165-S2 Edit/Write lane exempts the same onboarding scaffold as the shell lane ------
// AC-127 / D165 D5: the hook kept its own exempt list and refused architecture/, AGENTS.md and
// pipeline.user.yaml before implementation while lib/guard-devplan-policy.mjs already exempts them
// (AC-207). Parity only: nothing outside the policy library's scaffold lists is newly admitted.
{
  const devplanPolicy = await import("../lib/guard-devplan-policy.mjs");
  const SCAFFOLD_WRITES = ["architecture/map/modules.json", "AGENTS.md", "pipeline.user.yaml", "README.md" /* C31 L5 */];
  const PRODUCTION_WRITES = ["lib/production.mjs", "src/implementation.mjs"];
  const phases = [
    ["draft", UNAPPROVED_STATE, false],
    ["draft-authority", DRAFT_AUTHORITY_STATE, true],
    ["awaiting-approval", AWAITING_AUTHORITY_STATE, true],
    ["approved", APPROVED_STATE, false],
  ];
  for (const [phase, state, withDocs] of phases) {
    const dir = freshDir(`d165-s2-${phase}`);
    writeManifest(dir, MANIFEST_BLOCKING);
    if (withDocs) writeAuthorityDocs(dir);
    writeState(dir, state);
    for (const tool of ["Edit", "Write"]) {
      for (const path of SCAFFOLD_WRITES) {
        check(`D165-S2 allow  ${tool} ${path} in ${phase}`, tool, path, ALLOW, { projectDir: dir, stderrEmpty: true });
      }
    }
    for (const path of PRODUCTION_WRITES) {
      check(`D165-S2 block  Edit ${path} still refused in ${phase}`, "Edit", path, BLOCK, { projectDir: dir });
    }
  }

  // Table-driven agreement: the exported predicate matches what the shell lane and the staged
  // commit check decide (both call devPlanGateVerdict) for paths no other exemption covers.
  const dir = freshDir("d165-s2-table");
  writeManifest(dir, MANIFEST_BLOCKING);
  writeState(dir, UNAPPROVED_STATE);
  const table = [
    ["architecture/map/modules.json", true],
    ["architecture/fitness.json", true],
    ["AGENTS.md", true],
    ["pipeline.user.yaml", true],
    [".gitignore", true],
    [".gitattributes", true],
    ["sub/.gitattributes", false],
    // C20b G20-52: the onboarding-seeded VERSION is scaffold; a nested one is not.
    ["VERSION", true],
    ["sub/VERSION", false],
    ["project/pipeline.json", true],
    ["src/implementation.mjs", false],
    ["lib/production.mjs", false],
    ["tests/a.test.mjs", false],
    // C31 L5 (restated pin, QG-04: it fixed the old refusal): the onboarding seeds a root README.md, exactly that one file is scaffold.
    ["README.md", true],
    ["sub/README.md", false],
    ["README.md.bak", false],
    ["architecture-notes.md", false],
    ["sub/AGENTS.md", false],
    ["sub/pipeline.user.yaml", false],
  ];
  for (const [path, scaffold] of table) {
    const id = `D165-S2 predicate agrees with devPlanGateVerdict for ${path}`;
    if (checkFilter !== "" && !id.includes(checkFilter)) continue;
    const predicate = devplanPolicy.isOnboardingScaffoldPath;
    if (typeof predicate !== "function") {
      failures.push(`${id}: lib/guard-devplan-policy.mjs does not export isOnboardingScaffoldPath`);
      console.log(`FAIL  ${id} -- predicate not exported`);
      continue;
    }
    const verdict = devplanPolicy.devPlanGateVerdict({ filePath: path, projectDir: dir }).verdict;
    const got = predicate(path.replace(/\\/g, "/").toLowerCase());
    if (got === scaffold && (verdict === "allow") === scaffold) { pass++; console.log(`PASS  ${id}`); }
    else {
      failures.push(`${id}: predicate=${got} verdict=${verdict} (expected scaffold=${scaffold})`);
      console.log(`FAIL  ${id} -- predicate=${got} verdict=${verdict}`);
    }
  }
}

// ---- C71 W8 / W14 (Claude Code Windows greenfield report) -------------------------------
// W8: `module-slice-proposal.mjs` and `design-review-receipt.mjs` run in the design (draft) phase with exactly the argument shapes the skills and
// references document; a shape they do not document stays refused. W14 (draft half): an inline interpreter program is refused with its cause AND the working route.
{
  const dir = freshDir("c71-w8");
  writeManifest(dir, MANIFEST_BLOCKING);
  writeState(dir, UNAPPROVED_STATE);
  mkdirSync(join(dir, "specs", "feature"), { recursive: true });
  for (const name of ["prd.md", "spec.md", "report.md", "answer-1.md", "answer-2.md", "companion.md", "previous-receipt.json"]) writeFileSync(join(dir, "specs", "feature", name), `# ${name}\n`);
  mkdirSync(join(dir, "evidence"), { recursive: true });
  writeFileSync(join(dir, "evidence", "design-review-original-1.md"), "# original\n");
  const scriptsDir = fileURLToPath(new URL("../scripts/", import.meta.url));
  const quoteWord = (value) => JSON.stringify(value);
  const run = (script, args) => [process.execPath, join(scriptsDir, script), ...args].map(quoteWord).join(" ");
  const prd = "specs/feature/prd.md";
  const create = ["create", "--repo", dir, "--feature", "feature", "--report", "specs/feature/report.md", "--prd", prd, "--spec", "specs/feature/spec.md", "--out", "specs/feature/review-receipt.json"];
  const answer = (n) => ["--answer", `specs/feature/answer-${n}.md`];
  const cases = [
    // module-slice-proposal.mjs: happy-path.md (`--prd <plan path>`) and the C68 D17 raised cap.
    ["W8 module-slice-proposal --prd", "module-slice-proposal.mjs", ["--prd", prd], true],
    ["W8 module-slice-proposal --prd --max-serial-depth", "module-slice-proposal.mjs", ["--prd", prd, "--max-serial-depth", "4"], true],
    ["W8 module-slice-proposal --root stays undocumented and refused", "module-slice-proposal.mjs", ["--prd", prd, "--root", "."], false],
    ["W8 module-slice-proposal absolute PRD path refused", "module-slice-proposal.mjs", ["--prd", join(dir, prd)], false],
    ["W8 module-slice-proposal non-markdown PRD refused", "module-slice-proposal.mjs", ["--prd", "specs/feature/prd.txt"], false],
    ["W8 module-slice-proposal cap above 16 refused", "module-slice-proposal.mjs", ["--prd", prd, "--max-serial-depth", "17"], false],
    // design-review-receipt.mjs: design-course.md (`export-report`, `create`, and the one-call `create --stage [--answer <path>]...`).
    ["W8 design-review-receipt export-report", "design-review-receipt.mjs", ["export-report", "--repo", dir, "--out", "evidence/design-review-original-1.md"], true],
    ["W8 design-review-receipt create", "design-review-receipt.mjs", create, true],
    ["W8 design-review-receipt create with the documented optional flags", "design-review-receipt.mjs", [...create, "--companion", "specs/feature/companion.md", "--previous", "specs/feature/previous-receipt.json", "--open-finding", "AC-155", "--original-report", "evidence/design-review-original-1.md"], true],
    ["W8 design-review-receipt create --stage with the documented optional flags", "design-review-receipt.mjs", [...create, "--companion", "specs/feature/companion.md", "--open-finding", "AC-155", "--stage", ...answer(1)], true],
    ["W8 design-review-receipt create --stage", "design-review-receipt.mjs", [...create, "--stage"], true],
    ["W8 design-review-receipt create --stage --answer", "design-review-receipt.mjs", [...create, "--stage", ...answer(1)], true],
    ["W8 design-review-receipt create --stage with two answers", "design-review-receipt.mjs", [...create, "--stage", ...answer(1), ...answer(2)], true],
    ["W8 design-review-receipt --stage may come first", "design-review-receipt.mjs", ["create", "--stage", ...create.slice(1)], true],
    ["W8 design-review-receipt --answer without --stage refused", "design-review-receipt.mjs", [...create, ...answer(1)], false],
    ["W8 design-review-receipt --stage twice refused", "design-review-receipt.mjs", [...create, "--stage", "--stage"], false],
    ["W8 design-review-receipt the same answer twice refused", "design-review-receipt.mjs", [...create, "--stage", ...answer(1), ...answer(1)], false],
    ["W8 design-review-receipt a missing answer file refused", "design-review-receipt.mjs", [...create, "--stage", "--answer", "specs/feature/missing.md"], false],
    ["W8 design-review-receipt an answer outside the root refused", "design-review-receipt.mjs", [...create, "--stage", "--answer", "../outside.md"], false],
    ["W8 design-review-receipt an absolute answer path refused", "design-review-receipt.mjs", [...create, "--stage", "--answer", join(dir, "specs", "feature", "answer-1.md")], false],
    ["W8 design-review-receipt --stage with a stray operand refused", "design-review-receipt.mjs", [...create, "--stage", "extra"], false],
    ["W8 design-review-receipt --answer without a value refused", "design-review-receipt.mjs", [...create, "--stage", "--answer"], false],
    ["W8 design-review-receipt export-report takes no --stage", "design-review-receipt.mjs", ["export-report", "--repo", dir, "--out", "evidence/design-review-original-1.md", "--stage"], false],
  ];
  for (const [id, script, args, admitted] of cases) {
    if (checkFilter !== "" && !id.includes(checkFilter)) continue;
    const command = run(script, args);
    const sanctioned = isSanctionedLifecycleCommand(command, dir);
    const hit = devPlanShellRefusalHit(command, dir);
    const blockedInDraft = hit?.verdict === "block";
    if (sanctioned === admitted && blockedInDraft === !admitted) { pass++; console.log(`PASS  ${id}`); }
    else { failures.push(`${id}: sanctioned=${sanctioned} blockedInDraft=${blockedInDraft} (expected admitted=${admitted})`); console.log(`FAIL  ${id}`); }
  }
  // W14 (draft half): the refusal of an inline interpreter program names the cause and the route, and stays a refusal.
  for (const command of ['node -e "console.log(1)"', 'node -p "1"', "node --eval 1", "node --print 1", "node --eval=1", 'python -c "print(1)"']) {
    const id = `W14 draft lane names the opaque interpreter and the route (${command})`;
    if (checkFilter !== "" && !id.includes(checkFilter)) continue;
    const hit = devPlanShellRefusalHit(command, dir);
    const reason = String(hit?.reason ?? "");
    if (hit?.verdict === "block" && /inline interpreter program/u.test(reason) && reason.includes("native Read tool") && reason.includes("pipeline-state.mjs inspect")) { pass++; console.log(`PASS  ${id}`); }
    else { failures.push(`${id}: ${JSON.stringify(hit)?.slice(0, 300)}`); console.log(`FAIL  ${id}`); }
  }
  {
    // A candidate that is a real path the inline program names keeps its File line (DEVPLANSHELL-1 pins the same in the lifecycle-ready suite).
    const id = "W14 draft lane keeps the File line of a real path an inline program writes";
    const hit = devPlanShellRefusalHit(`node -e "require('fs').writeFileSync('src/foo.ts','x')"`, dir);
    if (hit?.verdict === "block" && String(hit.reason).includes("File: src/foo.ts") && !String(hit.reason).includes("native Read tool")) { pass++; console.log(`PASS  ${id}`); }
    else { failures.push(`${id}: ${JSON.stringify(hit)?.slice(0, 300)}`); console.log(`FAIL  ${id}`); }
  }
  {
    // The printed refusal (not only the hit) carries the code, the cause and both routes.
    const id = "W14 the printed draft refusal names GUARD-DEVPLAN-SHELL, the opaque-interpreter cause and the routes";
    const printed = evaluateLifecycleReadyGuard({ tool_name: "Bash", tool_input: { command: 'node -p "1"' } }, {
      projectDir: dir, requireProjectOnboardingReadyFn: () => ({ schema: "pipeline.project-onboarding-ready-gate.v1", status: "ready", intent: "session" }),
    });
    const text = String(printed.stderr);
    if (printed.exitCode === BLOCK && text.includes("GUARD-DEVPLAN-SHELL") && text.includes("opaque to the guard") && text.includes("native Read tool") && text.includes("pipeline-state.mjs inspect")) { pass++; console.log(`PASS  ${id}`); }
    else { failures.push(`${id}: exit ${printed.exitCode}: ${text.slice(0, 300)}`); console.log(`FAIL  ${id}`); }
  }
  {
    const id = "W14 draft lane keeps the unchanged text for a script outside the project";
    const hit = devPlanShellRefusalHit(`node ${join(dir, "..", "outside-script.mjs")}`, dir);
    if (hit?.verdict === "block" && !String(hit.reason).includes("native Read tool")) { pass++; console.log(`PASS  ${id}`); }
    else { failures.push(`${id}: ${JSON.stringify(hit)?.slice(0, 300)}`); console.log(`FAIL  ${id}`); }
  }
  // C75 E2 (greenfield 070_15, R-6 and GW-11). R-6: the read-only forms of the architecture boundary check that the design course prints (`--preview-prd`, the plain check) run in the design
  // phase; the two writers of the script (`--write-policy`, `--record-contract-bypass-baseline`) and every other spelling stay refused. GW-11: a Pipeline script spelled outside its admitted shapes
  // (an `inspect` with `--root`, an `approve-plan` with flags it does not take, a doubled-backslash Windows path) is refused as a spelling, never framed as a write, and names the nearest admitted form.
  {
    const verifyE2 = (id, ok, detail) => {
      if (checkFilter !== "" && !id.includes(checkFilter)) return;
      if (ok) { pass++; console.log(`PASS  ${id}`); } else { failures.push(`${id}: ${detail}`); console.log(`FAIL  ${id}`); }
    };
    const ready = { projectDir: dir, requireProjectOnboardingReadyFn: () => ({ schema: "pipeline.project-onboarding-ready-gate.v1", status: "ready", intent: "session" }), recordHumanGuardDenialFn: () => ({ status: "unavailable" }) };
    const printedBy = (command) => evaluateLifecycleReadyGuard({ tool_name: "Bash", tool_input: { command } }, ready);
    const label = (args) => args.join(" ").replaceAll(dir, "<root>");
    const boundary = (args) => run("architecture-boundary-check.mjs", args);
    for (const args of [["--root", dir, "--preview-prd", prd], ["--preview-prd", prd], ["--root", dir, "--preview-prd", prd, "--json"], ["--preview-prd", prd, "--root", dir, "--json"], ["--root", dir, "--json"], ["--root", dir]]) {
      const hit = devPlanShellRefusalHit(boundary(args), dir);
      const printed = printedBy(boundary(args));
      verifyE2(`C75-E2 R-6 the design phase admits the read-only boundary check (${label(args)})`, hit === null && printed.exitCode === ALLOW && !String(printed.stderr).includes("GUARD-DEVPLAN"), `${JSON.stringify(hit)?.slice(0, 200)} / exit ${printed.exitCode}: ${String(printed.stderr).slice(0, 160)}`);
    }
    for (const args of [["--root", dir, "--write-policy"], ["--write-policy"], ["--root", dir, "--record-contract-bypass-baseline"], ["--preview-prd", prd, "--write-policy"], ["--root", join(dir, "foreign"), "--preview-prd", prd],
      ["--preview-prd", "../outside.md"], ["--preview-prd", join(dir, prd)], ["--preview-prd", "specs/feature/prd.txt"], ["--preview-prd"], ["--json", "--json"], ["--root", dir, "extra"], ["--root", dir, "--preview-prd", prd, "--root", dir]]) {
      const hit = devPlanShellRefusalHit(boundary(args), dir);
      const printed = printedBy(boundary(args));
      verifyE2(`C75-E2 R-6 the design phase still refuses the boundary check spelling (${label(args)})`, hit?.verdict === "block" && printed.exitCode === BLOCK && String(printed.stderr).includes("GUARD-DEVPLAN-SHELL"), `${JSON.stringify(hit)?.slice(0, 200)} / exit ${printed.exitCode}`);
    }
    const stateRun = (args) => run("pipeline-state.mjs", args);
    const notAWrite = (text) => !/shell write to a dev-plan-gated path|Why: implementation is written only once/u.test(text) && !/emit-signature-digest|authorize-by-signature/u.test(text);
    {
      const allowedOwn = printedBy(stateRun(["inspect", "--root", dir]));
      verifyE2("C75-E2 GW-11 `pipeline-state.mjs inspect --root <own-dir>` is admitted in draft (C115 F-12b)",
        allowedOwn.exitCode === ALLOW && !String(allowedOwn.stderr).includes("GUARD-DEVPLAN"), String(allowedOwn.stderr).slice(0, 400));
    }
    {
      const printed = printedBy(stateRun(["inspect", "--root", join(dir, "foreign")]));
      const text = String(printed.stderr);
      verifyE2("C75-E2 GW-11 `pipeline-state.mjs inspect --root <foreign>` is refused as a spelling and names the admitted inspect forms",
        printed.exitCode === BLOCK && text.includes("GUARD-DEVPLAN-SHELL") && text.includes("not one of the admitted shapes") && /inspect` accepts only optional/u.test(text) && /pipeline-state\.mjs inspect \[--root/u.test(text) && notAWrite(text), text.slice(0, 400));
      const bogus = printedBy(stateRun(["inspect", "--bogus"]));
      const bogusText = String(bogus.stderr);
      verifyE2("C75-E2 GW-11 `pipeline-state.mjs inspect --bogus` is refused as a spelling",
        bogus.exitCode === BLOCK && bogusText.includes("GUARD-DEVPLAN-SHELL") && bogusText.includes("not one of the admitted shapes") && notAWrite(bogusText), bogusText.slice(0, 400));
    }
    {
      const printed = printedBy(stateRun(["approve-plan", "--by", "po", "--proof", "scratch/proof.json"]));
      const text = String(printed.stderr);
      verifyE2("C75-E2 GW-11 `approve-plan --by <name> --proof <file>` is refused as a spelling and names the admitted flags",
        printed.exitCode === BLOCK && text.includes("not one of the admitted shapes") && text.includes("takes no --proof") && text.includes("approve-plan --by <name>") && text.includes("--design-approval-request scratch/design-approval-request-<64 hex>.json") && notAWrite(text), text.slice(0, 400));
    }
    {
      const winRoot = "D:\\proj\\app";
      const doubled = 'node "D:\\\\proj\\\\plug\\\\scripts\\\\pipeline-state.mjs" inspect --root "D:\\\\proj\\\\app"';
      const hit = devPlanShellRefusalHit(doubled, winRoot, { platform: "win32", devPlanGateVerdictFn: () => ({ verdict: "block", reason: 'Feature "f" lifecycle is "draft".\nFile: .pipeline-opaque-execution', lifecycleStatus: "draft" }) });
      const text = String(hit?.helpHint ?? "");
      verifyE2("C75-E2 GW-11 a doubled-backslash Windows path is refused as a spelling and names the single-quoted and forward-slash spellings",
        hit?.verdict === "block" && hit.lane === "opaque-script-execution" && /not one of the admitted shapes/u.test(text) && text.includes("'D:\\dir\\file'") && text.includes("D:/dir/file") && notAWrite(text), JSON.stringify(hit)?.slice(0, 400));
    }
    {
      // The ordinary refusal of a real write keeps its framing: a Pipeline script this table does not know is still reported as before.
      const hit = devPlanShellRefusalHit(`node ${join(dir, "..", "outside-script.mjs")}`, dir);
      verifyE2("C75-E2 GW-11 a script outside the project keeps the unchanged refusal (no spelling hint)", hit?.verdict === "block" && hit.helpHint === undefined, JSON.stringify(hit)?.slice(0, 300));
    }
  }
}

// ---- C75 V (greenfield 070_15, R-6 rest; AC-264 is the closest existing accepted criterion): the design lane admits the read-only forms the design course prints ----
// #460: `module-slice-proposal.mjs --prd <PRD> --root <root>` was refused as an opaque script run between plan approval and `set-phase implementation`. The script writes nothing; the lane admits exactly
// `--prd <repo-relative .md> [--root <this root>] [--max-serial-depth <1..16>] [--done <module ids>]`, each at most once, any order (the same closed-spec shape as the boundary check of C75 E2), in the draft AND in
// the approved lifecycle. The boundary check is pinned in both lifecycles too. Every near miss keeps the full refusal, and the admitted forms show no refusal at all (no GUARD-DEVPLAN text, exit 0).
for (const [lifecycle, state] of [["draft", UNAPPROVED_STATE], ["approved", APPROVED_STATE]]) {
  const dir = freshDir(`c75v-${lifecycle}`);
  writeManifest(dir, MANIFEST_BLOCKING);
  writeState(dir, state);
  mkdirSync(join(dir, "specs", "feature"), { recursive: true });
  writeFileSync(join(dir, "specs", "feature", "prd.md"), "# prd\n");
  const scriptsDir = fileURLToPath(new URL("../scripts/", import.meta.url));
  const run = (script, args) => [process.execPath, join(scriptsDir, script), ...args].map((value) => JSON.stringify(value)).join(" ");
  const prd = "specs/feature/prd.md";
  const ready = { projectDir: dir, requireProjectOnboardingReadyFn: () => ({ schema: "pipeline.project-onboarding-ready-gate.v1", status: "ready", intent: "session" }), recordHumanGuardDenialFn: () => ({ status: "unavailable" }) };
  const printedBy = (command) => evaluateLifecycleReadyGuard({ tool_name: "Bash", tool_input: { command } }, ready);
  const label = (args) => args.join(" ").replaceAll(dir, "<root>");
  const verifyV = (id, ok, detail) => {
    if (checkFilter !== "" && !id.includes(checkFilter)) return;
    if (ok) { pass++; console.log(`PASS  ${id}`); } else { failures.push(`${id}: ${detail}`); console.log(`FAIL  ${id}`); }
  };
  const admitted = (script, args, what) => {
    const command = run(script, args);
    const hit = devPlanShellRefusalHit(command, dir);
    const printed = printedBy(command);
    verifyV(`C75-V ${lifecycle} lifecycle admits ${what} (${label(args)})`, hit === null && printed.exitCode === ALLOW && !String(printed.stderr).includes("GUARD-DEVPLAN"), `${JSON.stringify(hit)?.slice(0, 200)} / exit ${printed.exitCode}: ${String(printed.stderr).slice(0, 160)}`);
  };
  const refused = (script, args, what) => {
    const command = run(script, args);
    const hit = devPlanShellRefusalHit(command, dir);
    const printed = printedBy(command);
    verifyV(`C75-V ${lifecycle} lifecycle still refuses ${what} (${label(args)})`, hit?.verdict === "block" && printed.exitCode === BLOCK && String(printed.stderr).includes("GUARD-DEVPLAN-SHELL"), `${JSON.stringify(hit)?.slice(0, 200)} / exit ${printed.exitCode}`);
  };
  for (const args of [["--prd", prd, "--root", dir], ["--root", dir, "--prd", prd], ["--prd", prd, "--root", dir, "--max-serial-depth", "4"], ["--prd", prd, "--max-serial-depth", "16", "--root", dir],
    ["--prd", prd, "--done", "shell,m-core2"], ["--prd", prd, "--root", dir, "--max-serial-depth", "3", "--done", "core"], ["--prd", prd], ["--prd", prd, "--max-serial-depth", "2"]]) {
    admitted("module-slice-proposal.mjs", args, "the read-only slice proposal");
  }
  for (const args of [["--prd", prd, "--root", join(dir, "foreign")], ["--prd", prd, "--root", "."], ["--prd", prd, "--root", "specs"], ["--prd", prd, "--root", `${dir}/`], ["--prd", join(dir, prd)], ["--prd", "../outside.md"],
    ["--prd", "specs/../specs/feature/prd.md"], ["--prd", "specs/feature/prd.txt"], ["--prd", prd, "--prd", prd], ["--prd", prd, "--root", dir, "--root", dir], ["--prd", prd, "--out", "scratch/x.json"],
    ["--prd", prd, "--write", "x"], ["--prd", prd, "--max-serial-depth", "17"], ["--prd", prd, "--max-serial-depth", "0"], ["--prd", prd, "--max-serial-depth", "4", "--max-serial-depth", "4"], ["--root", dir],
    ["--prd", prd, "--root", dir, "extra"], ["--prd"], ["--prd", prd, "--root"], ["--prd", prd, "--done", ""], ["--prd", prd, "--done", "Upper"], ["--prd", prd, "--done", "a,,b"], ["--prd", prd, "--done", "a b"],
    ["--prd", prd, "--done", "a", "--done", "b"], []]) {
    refused("module-slice-proposal.mjs", args, "the slice proposal spelling");
  }
  // The boundary check admission of C75 E2 holds in this lifecycle too (a pin: it was proven for the draft phase only).
  for (const args of [["--root", dir, "--preview-prd", prd], ["--preview-prd", prd, "--json"], ["--root", dir, "--json"]]) admitted("architecture-boundary-check.mjs", args, "the read-only boundary check");
  for (const args of [["--root", dir, "--write-policy"], ["--root", dir, "--record-contract-bypass-baseline"], ["--root", join(dir, "foreign"), "--preview-prd", prd]]) refused("architecture-boundary-check.mjs", args, "the boundary check spelling");
}

// ---- C75 AE (greenfield 070_15 Claude report, PO tile 2026-12-03; AC-264 is the closest existing accepted criterion): no scaffold before the plan approval ----
// A scaffold write (`touch app/...`, `echo x > app/...`, `cp scratch/x app/...`, `npm init -y`) in a draft lifecycle was refused with a text that did not say why or what comes next. The refusal stays; it now
// says plainly that no product file or directory is created before the plan approval, that the vertical-slice Goldfish builds the scaffold once the plan is approved, and names the approval step as
// the next action. (A bare `mkdir` is not classified as a write by the shared shell-write extraction, lib/protected-test-paths-core.mjs WRITE_EXECUTABLES, which is outside this change.)
{
  const dir = freshDir("c75ae-draft");
  writeManifest(dir, MANIFEST_BLOCKING);
  writeState(dir, UNAPPROVED_STATE);
  const ready = { projectDir: dir, requireProjectOnboardingReadyFn: () => ({ schema: "pipeline.project-onboarding-ready-gate.v1", status: "ready", intent: "session" }) };
  const verifyAE = (id, ok, detail) => {
    if (checkFilter !== "" && !id.includes(checkFilter)) return;
    if (ok) { pass++; console.log(`PASS  ${id}`); } else { failures.push(`${id}: ${detail}`); console.log(`FAIL  ${id}`); }
  };
  for (const command of ["touch app/index.js", "echo x > app/core/main.js", "cp scratch/a.js src/a.js", "npm init -y"]) {
    const printed = evaluateLifecycleReadyGuard({ tool_name: "Bash", tool_input: { command } }, ready);
    const text = String(printed.stderr);
    verifyAE(`C75-AE draft lifecycle still refuses \`${command}\``, printed.exitCode === BLOCK && text.includes("GUARD-DEVPLAN-SHELL") && text.includes("lifecycle is \"draft\""), `exit ${printed.exitCode}: ${text.slice(0, 300)}`);
    verifyAE(`C75-AE the draft refusal of \`${command}\` says no product file or directory is created before the plan approval`, /no product files or directories are created before the plan approval/iu.test(text), text.slice(0, 600));
    verifyAE(`C75-AE the draft refusal of \`${command}\` says the vertical-slice Goldfish builds the scaffold once the plan is approved`, /vertical-slice Goldfish builds the scaffold/u.test(text), text.slice(0, 600));
    verifyAE(`C75-AE the draft refusal of \`${command}\` names the approval step as the next action`, /Next action:[^\n]*approve-plan/u.test(text), text.slice(0, 600));
  }
  // A scratch/ write in the same lifecycle stays admitted: the refusal is about product paths only.
  const scratch = evaluateLifecycleReadyGuard({ tool_name: "Bash", tool_input: { command: "touch scratch/probe.txt" } }, ready);
  verifyAE("C75-AE draft lifecycle still admits `touch scratch/probe.txt`", scratch.exitCode === ALLOW, `exit ${scratch.exitCode}: ${String(scratch.stderr).slice(0, 200)}`);
}

// ---- C75 AO (greenfield 070_15 Claude report, PO tile 2026-12-03 evening, follow-up of AE; AC-264 is the closest existing accepted criterion): a bare `mkdir` of a product directory is a write ----
// `mkdir app/...` was not classified as a write by the shared shell-write extraction, so it slipped through before the plan approval (the Windows run met this lane seven times). Now `mkdir` (with -p, -m MODE) names its
// directories as write targets: refused in a draft lifecycle with AE's approval route, admitted for scratch/, .claude/ and specs/ (the exempt prefixes) and for every directory once the plan is approved.
for (const lifecycle of ["draft", "implementation"]) {
  const dir = freshDir(`c75ao-${lifecycle}`);
  writeManifest(dir, MANIFEST_BLOCKING);
  if (lifecycle === "draft") writeState(dir, UNAPPROVED_STATE);
  else { // the DP06b fixture: an approved design in the implementation phase with its bound design approval
    writeAuthorityDocs(dir);
    writeState(dir, v2AuthorityState({ repositoryFingerprint: "7".repeat(64) }));
    writeAdvisorTransaction(dir);
  }
  const ready = { projectDir: dir, requireProjectOnboardingReadyFn: () => ({ schema: "pipeline.project-onboarding-ready-gate.v1", status: "ready", intent: "session" }) };
  const printedBy = (command, tool_name = "Bash") => evaluateLifecycleReadyGuard({ tool_name, tool_input: { command } }, ready);
  const verifyAO = (id, ok, detail) => {
    if (checkFilter !== "" && !id.includes(checkFilter)) return;
    if (ok) { pass++; console.log(`PASS  ${id}`); } else { failures.push(`${id}: ${detail}`); console.log(`FAIL  ${id}`); }
  };
  const productMkdirs = [["mkdir app", "app"], ["mkdir -p src/app", "src/app"], ["mkdir -m 755 app", "app"], ["mkdir -p -m 755 src/app", "src/app"], ["mkdir --mode=755 app", "app"], ["mkdir -p app/core app/ui", "app/core"]];
  for (const [command, target] of productMkdirs) {
    const printed = printedBy(command);
    const text = String(printed.stderr);
    const hit = devPlanShellRefusalHit(command, dir);
    if (lifecycle === "draft") {
      verifyAO(`C75-AO draft lifecycle refuses \`${command}\` with the approval route`, printed.exitCode === BLOCK && text.includes("GUARD-DEVPLAN-SHELL") && text.includes("lifecycle is \"draft\"")
        && /no product files or directories are created before the plan approval/iu.test(text) && /vertical-slice Goldfish builds the scaffold/u.test(text) && /Next action:[^\n]*approve-plan/u.test(text), `exit ${printed.exitCode}: ${text.slice(0, 400)}`);
      verifyAO(`C75-AO draft lifecycle refusal of \`${command}\` names the directory \`${target}\`, never the mode value`, hit?.verdict === "block" && hit.candidate === target, JSON.stringify(hit)?.slice(0, 300));
    } else {
      verifyAO(`C75-AO implementation lifecycle (plan approved, phase set) admits \`${command}\``, printed.exitCode === ALLOW && !text.includes("GUARD-DEVPLAN"), `exit ${printed.exitCode}: ${text.slice(0, 300)}`);
    }
  }
  // The admitted exceptions, in both lifecycles: the always-safe scratch/ and worktree directories, the exempt prefixes, an absolute spelling inside the root, and a chain the grammar admits.
  for (const command of ["mkdir scratch", "mkdir -p scratch", "mkdir -p scratch/x", "mkdir -m 755 scratch/x", "mkdir -p -m 755 scratch/x/y", "mkdir -p .claude/worktrees/x", "mkdir -p specs/x", "mkdir -p docs/x", `mkdir -p ${dir}/scratch/x`,
    "mkdir -p scratch/x && ls -la scratch/x"]) {
    const printed = printedBy(command);
    verifyAO(`C75-AO ${lifecycle} lifecycle still admits \`${command.replaceAll(dir, "<root>")}\``, printed.exitCode === ALLOW && !String(printed.stderr).includes("GUARD-DEVPLAN"), `exit ${printed.exitCode}: ${String(printed.stderr).slice(0, 300)}`);
  }
  // PowerShell: the New-Item directory form was and stays a product write (the classifier names the cmdlet and its path).
  for (const command of ["New-Item -ItemType Directory -Path app", "New-Item -Path src/app -ItemType Directory -Force"]) {
    const hit = devPlanShellRefusalHit(command, dir, {}, "PowerShell");
    if (lifecycle === "draft") {
      verifyAO(`C75-AO draft lifecycle refuses the PowerShell form \`${command}\``, hit?.verdict === "block" && /lifecycle is "draft"/u.test(String(hit.reason)), JSON.stringify(hit)?.slice(0, 300));
    } else {
      verifyAO(`C75-AO implementation lifecycle admits the PowerShell form \`${command}\``, hit === null || hit?.verdict !== "block", JSON.stringify(hit)?.slice(0, 300));
    }
  }
}

// ---- C76 FU1 (C75 AO follow-up; AC-264 is the closest existing accepted criterion): the PowerShell aliases `md` and `mkdir` follow the New-Item directory rules ----
// `mkdir app` already reached the dev-plan lane through AO (it parses the same argv); `md app` named no target and `md scratch\x` met the generic unknown-command refusal of the PowerShell lane.
// Now both are the New-Item directory form: a product directory is refused in a draft lifecycle with AE's approval route, a scratch directory is admitted in every lifecycle.
for (const lifecycle of ["draft", "implementation"]) {
  const dir = freshDir(`c76fu1-${lifecycle}`);
  writeManifest(dir, MANIFEST_BLOCKING);
  if (lifecycle === "draft") writeState(dir, UNAPPROVED_STATE);
  else {
    writeAuthorityDocs(dir);
    writeState(dir, v2AuthorityState({ repositoryFingerprint: "7".repeat(64) }));
    writeAdvisorTransaction(dir);
  }
  const ready = { projectDir: dir, requireProjectOnboardingReadyFn: () => ({ schema: "pipeline.project-onboarding-ready-gate.v1", status: "ready", intent: "session" }) };
  const verifyFU1 = (id, ok, detail) => {
    if (checkFilter !== "" && !id.includes(checkFilter)) return;
    if (ok) { pass++; console.log(`PASS  ${id}`); } else { failures.push(`${id}: ${detail}`); console.log(`FAIL  ${id}`); }
  };
  for (const [command, target] of [["md app", "app"], ["mkdir app", "app"], ["MD src/app", "src/app"], ["md -Path src/app", "src/app"], ["mkdir -Path src/app -Force", "src/app"], ["md app\\core", "app/core"]]) {
    const printed = evaluateLifecycleReadyGuard({ tool_name: "PowerShell", tool_input: { command } }, ready);
    const text = String(printed.stderr);
    const hit = devPlanShellRefusalHit(command, dir, {}, "PowerShell");
    if (lifecycle === "draft") {
      verifyFU1(`C76-FU1 draft lifecycle refuses the PowerShell \`${command}\` with the approval route`, printed.exitCode === BLOCK && text.includes("GUARD-DEVPLAN-SHELL") && text.includes("lifecycle is \"draft\"")
        && /no product files or directories are created before the plan approval/iu.test(text) && /vertical-slice Goldfish builds the scaffold/u.test(text) && /Next action:[^\n]*approve-plan/u.test(text), `exit ${printed.exitCode}: ${text.slice(0, 400)}`);
      verifyFU1(`C76-FU1 draft lifecycle refusal of the PowerShell \`${command}\` names the directory \`${target}\``, hit?.verdict === "block" && hit.candidate === target, JSON.stringify(hit)?.slice(0, 300));
    } else {
      verifyFU1(`C76-FU1 implementation lifecycle leaves the PowerShell \`${command}\` to the dialect lane (no dev-plan refusal)`, hit === null || hit?.verdict !== "block", JSON.stringify(hit)?.slice(0, 300));
      verifyFU1(`C76-FU1 implementation lifecycle prints no dev-plan refusal for the PowerShell \`${command}\``, !text.includes("GUARD-DEVPLAN"), text.slice(0, 300));
    }
  }
  for (const command of ["md scratch/x", "mkdir scratch/x", ...(process.platform === "win32" ? ["md scratch\\x"] : []), "md -Path scratch/x -Force", "mkdir -Path scratch/x -Force", "md scratch"]) {
    const printed = evaluateLifecycleReadyGuard({ tool_name: "PowerShell", tool_input: { command } }, ready);
    verifyFU1(`C76-FU1 ${lifecycle} lifecycle still admits the PowerShell \`${command}\``, printed.exitCode === ALLOW && !String(printed.stderr).includes("GUARD-"), `exit ${printed.exitCode}: ${String(printed.stderr).slice(0, 300)}`);
  }
  // PowerShell carried by the Bash tool (Antigravity and Codex map their shell to `Bash`): measured on the base, `md app` was admitted there in both lifecycles; the dev-plan lane now reads `md` as the directory form on every tool.
  for (const [command, target] of [["md app", "app"], ["md -Path src/app", "src/app"]]) {
    const viaBash = evaluateLifecycleReadyGuard({ tool_name: "Bash", tool_input: { command } }, ready);
    const text = String(viaBash.stderr);
    if (lifecycle === "draft") {
      verifyFU1(`C76-FU1 draft lifecycle refuses \`${command}\` through the Bash tool with the approval route`, viaBash.exitCode === BLOCK && text.includes("GUARD-DEVPLAN-SHELL") && /Next action:[^\n]*approve-plan/u.test(text), `exit ${viaBash.exitCode}: ${text.slice(0, 300)}`);
      verifyFU1(`C76-FU1 draft lifecycle refusal of \`${command}\` through the Bash tool names the directory \`${target}\``, devPlanShellRefusalHit(command, dir)?.candidate === target, JSON.stringify(devPlanShellRefusalHit(command, dir))?.slice(0, 300));
    } else {
      verifyFU1(`C76-FU1 implementation lifecycle prints no dev-plan refusal for \`${command}\` through the Bash tool`, !text.includes("GUARD-DEVPLAN"), `exit ${viaBash.exitCode}: ${text.slice(0, 300)}`);
    }
  }
  verifyFU1(`C76-FU1 ${lifecycle} lifecycle still admits \`md scratch/x\` through the Bash tool`, evaluateLifecycleReadyGuard({ tool_name: "Bash", tool_input: { command: "md scratch/x" } }, ready).exitCode === ALLOW, "md scratch/x refused through Bash");
}

// ---- C71-G (ADR-0119 addendum 2026-11-29, AC-264): the admitted `node scratch/<name>.mjs` is read before it runs and refused when it writes outside scratch/ ----
// Measured shape (Windows greenfield 070_12, W1): a scratch script that appends to a product file while no feature was active was admitted.
{
  const NO_FEATURE_CODE = "GUARD-DEVPLAN-NO-ACTIVE-FEATURE";
  const SCRIPT_CODE = "GUARD-DEVPLAN-SCRATCH-SCRIPT-PRODUCT-WRITE";
  const SCRIPTS = {
    "append-family": `import { appendFileSync } from "node:fs";\nappendFileSync("app/core/family.js", "\\nexport const extra = 1;\\n");\n`,
    "write-sync-abs-ish": `import fs from "node:fs";\nfs.writeFileSync("./src/new-module.ts", "x");\n`,
    "promises-write": `import { promises as fsp } from "node:fs";\nawait fsp.writeFile("app/core/family.js", "x");\n`,
    "rename-product": `import { renameSync } from "node:fs";\nrenameSync("scratch/draft.js", "app/core/family.js");\n`,
    "remove-product": `import { rmSync } from "node:fs";\nrmSync("app/core", { recursive: true });\n`,
    "stream-product": `import { createWriteStream } from "node:fs";\ncreateWriteStream("app/out.log").end("x");\n`,
    "open-write-flag": `import { openSync } from "node:fs";\nopenSync("app/core/family.js", "a");\n`,
    "computed-path": `import { writeFileSync } from "node:fs";\nwriteFileSync(process.argv[2] ?? ("app/" + Date.now()), "x");\n`,
    "template-path": "import { writeFileSync } from \"node:fs\";\nconst name = \"family\";\nwriteFileSync(`app/${name}.js`, \"x\");\n",
    "aliased-import": `import { writeFileSync as put } from "node:fs";\nput("app/core/family.js", "x");\n`,
    "bound-product": `import { writeFileSync } from "node:fs";\nconst target = "app/core/family.js";\nwriteFileSync(target, "x");\n`,
    "child-process": `import { execSync } from "node:child_process";\nexecSync("echo x >> app/core/family.js");\n`,
    "scratch-only": `import { writeFileSync, mkdirSync, appendFileSync } from "node:fs";\nmkdirSync("scratch/out", { recursive: true });\nwriteFileSync("scratch/out/a.json", "{}");\nappendFileSync("scratch/out/a.log", "x");\n`,
    "bound-scratch": `import { writeFileSync } from "node:fs";\nconst out = "scratch/report.json";\nwriteFileSync(out, "{}");\n`,
    "joined-scratch": `import { writeFileSync } from "node:fs";\nimport { join } from "node:path";\nwriteFileSync(join(process.cwd(), "scratch", "r.json"), "{}");\n`,
    "read-only": `import { readFileSync, readdirSync } from "node:fs";\nconsole.log(readFileSync("app/core/family.js", "utf8").length, readdirSync("app").length);\n`,
    "reads-src-writes-scratch": `import { readFileSync, writeFileSync, copyFileSync } from "node:fs";\nwriteFileSync("scratch/copy.json", readFileSync("app/core/family.js", "utf8"));\ncopyFileSync("app/core/family.js", "scratch/family.copy.js");\n`,
    "docs-writer": `import { writeFileSync } from "node:fs";\nwriteFileSync("docs/note.md", "x");\n`,
    "adr-writer": `import { writeFileSync } from "node:fs";\nwriteFileSync("docs/adr/0001-bypass.md", "x");\n`,
    "state-doc-writer": `import { writeFileSync } from "node:fs";\nwriteFileSync("docs/state.md", "x");\n`,
    "evidence-writer": `import { writeFileSync } from "node:fs";\nwriteFileSync("evidence/fake-verify.json", "{}");\n`,
    "spec-evidence-writer": `import { writeFileSync } from "node:fs";\nwriteFileSync("specs/demo/evidence/browser-verifier-report.md", "x");\n`,
    "oversized": `// ${"x".repeat(256 * 1024 + 1)}\nconsole.log(1);\n`,
  };
  const prepare = (dir) => {
    mkdirSync(join(dir, "scratch"), { recursive: true });
    for (const [name, text] of Object.entries(SCRIPTS)) writeFileSync(join(dir, "scratch", `${name}.mjs`), text);
    symlinkSync(join(dir, "scratch", "read-only.mjs"), join(dir, "scratch", "linked.mjs"));
    return dir;
  };
  const ready = (dir) => ({ projectDir: dir, requireProjectOnboardingReadyFn: () => ({ schema: "pipeline.project-onboarding-ready-gate.v1", status: "ready", intent: "session" }) });
  const guard = (dir, command, toolName = "Bash") => evaluateLifecycleReadyGuard({ tool_name: toolName, tool_input: { command } }, ready(dir));
  const verify = (id, ok, detail) => {
    if (checkFilter !== "" && !id.includes(checkFilter)) return;
    if (ok) { pass++; console.log(`PASS  ${id}`); } else { failures.push(`${id}: ${detail} (expected the briefed outcome)`); console.log(`FAIL  ${id}`); }
  };
  const refusedBy = (result, code, ...needles) => result.exitCode === BLOCK && String(result.stderr).includes(code) && needles.every((needle) => String(result.stderr).includes(needle));
  const admitted = (result) => result.exitCode === ALLOW && !String(result.stderr).includes("GUARD-DEVPLAN");
  const summary = (result) => `exit ${result.exitCode}: ${String(result.stderr).slice(0, 240)}`;

  const noFeature = prepare(freshDir("c71-g-no-feature"));
  writeManifest(noFeature, MANIFEST_BLOCKING);
  writeState(noFeature, NO_FEATURE_STATE);
  const measured = guard(noFeature, "node scratch/append-family.mjs");
  verify("C71-G measured shape: a scratch script appending to app/core/family.js is refused with no active feature", refusedBy(measured, NO_FEATURE_CODE, "set-feature", "submit-plan --by <name> --profile mini", "scratch/append-family.mjs"), summary(measured));
  for (const name of ["write-sync-abs-ish", "promises-write", "rename-product", "remove-product", "stream-product", "open-write-flag", "aliased-import", "bound-product"]) {
    const result = guard(noFeature, `node scratch/${name}.mjs`);
    verify(`C71-G no feature: write API with a product path literal is refused (${name})`, refusedBy(result, NO_FEATURE_CODE), summary(result));
  }
  for (const name of ["computed-path", "template-path", "child-process"]) {
    const result = guard(noFeature, `node scratch/${name}.mjs`);
    verify(`C71-G no feature: write API with a path the scan cannot resolve is refused (${name})`, refusedBy(result, NO_FEATURE_CODE), summary(result));
  }
  for (const name of ["oversized", "linked"]) {
    const result = guard(noFeature, `node scratch/${name}.mjs`);
    verify(`C71-G no feature: an unreadable script is refused, fail-closed (${name})`, refusedBy(result, NO_FEATURE_CODE, "fail-closed"), summary(result));
  }
  for (const name of ["scratch-only", "bound-scratch", "joined-scratch", "read-only", "reads-src-writes-scratch", "docs-writer"]) {
    const result = guard(noFeature, `node scratch/${name}.mjs`);
    verify(`C71-G no feature: a read-only script and a scratch-only writer stay admitted (${name})`, admitted(result), summary(result));
  }
  for (const name of ["adr-writer", "state-doc-writer", "evidence-writer", "spec-evidence-writer"]) {
    const result = guard(noFeature, `node scratch/${name}.mjs`);
    verify(`C111-W2-2 no feature: scratch script writing protected governance/evidence path is refused (${name})`, refusedBy(result, SCRIPT_CODE), summary(result));
  }
  {
    // A script that does not exist runs nothing (node itself fails), so there is nothing to refuse; the shape stays what AC-207 admitted.
    const result = guard(noFeature, "node scratch/not-written-yet.mjs");
    verify("C71-G no feature: a missing script stays admitted (nothing can run)", admitted(result), summary(result));
  }
  {
    const absolute = guard(noFeature, `node ${join(noFeature, "scratch", "append-family.mjs")}`);
    verify("C71-G no feature: the absolute spelling of the same script is scanned too", refusedBy(absolute, NO_FEATURE_CODE), summary(absolute));
    // PowerShell: the dev-plan shell lane runs for it too (the lane is shared by the three runners), and the PowerShell grammar still refuses a node script it does not know.
    const shellHit = devPlanShellRefusalHit("node scratch/append-family.mjs", noFeature, {}, "PowerShell");
    verify("C71-G no feature: the shared lane applies the same rule to a PowerShell command", shellHit?.verdict === "block" && String(shellHit.reason).includes(NO_FEATURE_CODE), JSON.stringify(shellHit)?.slice(0, 200));
    const shellAbs = devPlanShellRefusalHit(`& "${process.execPath}" "${join(noFeature, "scratch", "append-family.mjs")}"`, noFeature, {}, "PowerShell");
    verify("C71-G no feature: the PowerShell lane reads the absolute spelling as well", shellAbs?.verdict === "block" && String(shellAbs.reason).includes(NO_FEATURE_CODE), JSON.stringify(shellAbs)?.slice(0, 200));
    const shellOk = devPlanShellRefusalHit("node scratch/scratch-only.mjs", noFeature, {}, "PowerShell");
    verify("C71-G no feature: the PowerShell lane keeps a scratch-only writer admitted", shellOk === null, JSON.stringify(shellOk)?.slice(0, 200));
    const shellFull = guard(noFeature, "node scratch/append-family.mjs", "PowerShell");
    verify("C71-G no feature: through the whole guard a PowerShell run of the scratch script is refused", shellFull.exitCode === BLOCK, summary(shellFull));
    // C72 W2-G1 (C53): a PowerShell write cmdlet is a write whichever shell tool carries it (Antigravity and Codex map theirs to `Bash`); the cmdlet and the path are named. Full matrix: lib/pins/powershell-cmdlets-follow-the-posix-lanes.test.mjs.
    for (const [command, cmdlet, path] of [["Set-Content -Path app/probe-ps.txt -Value probe -WhatIf", "Set-Content", "app/probe-ps.txt"], ["Remove-Item app/core/family.js", "Remove-Item", "app/core/family.js"], ["Copy-Item scratch/read-only.mjs app/x.js", "Copy-Item", "app/x.js"]]) {
      const cmdletResult = guard(noFeature, command);
      verify(`C72-W2G1 no feature: ${cmdlet} on a product path through Bash is GUARD-DEVPLAN-SHELL and names the cmdlet and the path`, refusedBy(cmdletResult, "GUARD-DEVPLAN-SHELL", cmdlet, path), summary(cmdletResult));
    }
    const cmdletScratch = guard(noFeature, "Set-Content -Path scratch/ok.txt -Value probe");
    verify("C72-W2G1 no feature: a cmdlet write under scratch/ stays admitted through Bash", admitted(cmdletScratch), summary(cmdletScratch));
  }

  const draftFeature = prepare(freshDir("c71-g-draft-feature"));
  writeManifest(draftFeature, MANIFEST_BLOCKING);
  writeState(draftFeature, UNAPPROVED_STATE);
  {
    const result = guard(draftFeature, "node scratch/append-family.mjs");
    verify("C71-G active feature (draft): the refusal has its own code and names the Goldfish dispatch route", refusedBy(result, SCRIPT_CODE, "ap1-pipeline-tuning", "scratch/append-family.mjs", "prepare-dispatch.mjs goldfish") && !String(result.stderr).includes(NO_FEATURE_CODE), summary(result));
    const computed = guard(draftFeature, "node scratch/computed-path.mjs");
    verify("C71-G active feature (draft): an unresolved path is refused with the same code", refusedBy(computed, SCRIPT_CODE), summary(computed));
    const ok = guard(draftFeature, "node scratch/scratch-only.mjs");
    verify("C71-G active feature (draft): a scratch-only writer stays admitted", admitted(ok), summary(ok));
    const shell = devPlanShellRefusalHit("node scratch/append-family.mjs", draftFeature, {}, "PowerShell");
    verify("C71-G active feature (draft): the PowerShell lane names the same code", shell?.verdict === "block" && String(shell.reason).includes(SCRIPT_CODE), JSON.stringify(shell)?.slice(0, 200));
    const withArg = guard(draftFeature, "node scratch/read-only.mjs extra");
    verify("C71-G active feature (draft): the admitted shape is not widened (an argument keeps the opaque-script refusal)", withArg.exitCode === BLOCK && String(withArg.stderr).includes("opaque-script-execution") && !String(withArg.stderr).includes(SCRIPT_CODE), summary(withArg));
    const docs = guard(draftFeature, "node scratch/docs-writer.mjs");
    verify("C71-G active feature (draft): a write to a path the gate exempts stays admitted", admitted(docs), summary(docs));
    for (const name of ["adr-writer", "state-doc-writer", "evidence-writer", "spec-evidence-writer"]) {
      const result = guard(draftFeature, `node scratch/${name}.mjs`);
      verify(`C111-W2-2 active feature (draft): scratch script writing protected governance/evidence path is refused (${name})`, refusedBy(result, SCRIPT_CODE), summary(result));
    }
  }

  {
    // The implementing phase admits the Edit tool for product paths; the scratch-script route does not follow it (the orchestrator dispatches a Goldfish).
    const implementing = prepare(freshDir("c71-g-implementing", { enroll: false }));
    enrollFixture(implementing);
    writeManifest(implementing, MANIFEST_BLOCKING);
    writeAuthorityDocs(implementing);
    writeState(implementing, v2AuthorityState({ repositoryFingerprint: "7".repeat(64) }));
    writeAdvisorTransaction(implementing);
    const edit = runGuard("Edit", "src/foo.ts", implementing);
    verify("C71-G fixture check: the Edit tool is admitted in this implementing state", edit.code === ALLOW, `Edit exit ${edit.code}`);
    const result = guard(implementing, "node scratch/append-family.mjs");
    verify("C71-G active feature (implementing): the scratch-script write is refused with the dispatch route", refusedBy(result, SCRIPT_CODE, "prepare-dispatch.mjs goldfish"), summary(result));
    const ok = guard(implementing, "node scratch/scratch-only.mjs");
    verify("C71-G active feature (implementing): a scratch-only writer stays admitted", admitted(ok), summary(ok));
  }

  {
    const warnDir = prepare(freshDir("c71-g-warn"));
    writeManifest(warnDir, MANIFEST_WARN);
    writeState(warnDir, NO_FEATURE_STATE);
    const hit = devPlanShellRefusalHit("node scratch/append-family.mjs", warnDir);
    verify("C71-G warn mode keeps the admission with the warning, as the Edit lane does", hit?.advisory === true && String(hit.notice).includes(NO_FEATURE_CODE), JSON.stringify(hit)?.slice(0, 200));
    const offDir = prepare(freshDir("c71-g-off"));
    writeManifest(offDir, MANIFEST_OFF);
    writeState(offDir, NO_FEATURE_STATE);
    verify("C71-G gate off admits as before", devPlanShellRefusalHit("node scratch/append-family.mjs", offDir) === null, "gate off must not scan");
    const bareDir = prepare(freshDir("c71-g-no-state"));
    writeManifest(bareDir, MANIFEST_BLOCKING);
    verify("C71-G no Pipeline State (before kickoff) admits as before", devPlanShellRefusalHit("node scratch/append-family.mjs", bareDir) === null, "no State must not scan");
    const noManifest = prepare(freshDir("c71-g-no-manifest"));
    verify("C71-G no manifest admits as before", devPlanShellRefusalHit("node scratch/append-family.mjs", noManifest) === null, "no manifest must not scan");
  }

  // ---- C71-G2 (ADR-0119 addendum 2026-11-29): the addendum's measured command is a NESTED scratch script, `node scratch/analysis/t10-write.mjs`. It takes the
  // opaque-script route (ADR-0119 Decision 4), which admits with no active feature; the product-write scan now reaches every `node scratch/<path>.mjs`, nested included. ----
  const NESTED = {
    "analysis/t10-write": SCRIPTS["append-family"],
    "analysis/deep/dir-relative": `import { appendFileSync } from "node:fs";\nimport { join } from "node:path";\nappendFileSync(join(import.meta.dirname, "..", "..", "..", "app", "core", "family.js"), "x");\n`,
    "analysis/computed": SCRIPTS["computed-path"],
    "analysis/scratch-only": SCRIPTS["scratch-only"],
    "analysis/dir-scratch": `import { writeFileSync } from "node:fs";\nimport { join } from "node:path";\nwriteFileSync(join(import.meta.dirname, "report.json"), "{}");\n`,
    "analysis/read-only": SCRIPTS["read-only"],
    "analysis/docs-writer": SCRIPTS["docs-writer"],
  };
  const prepareNested = (dir) => {
    prepare(dir);
    for (const [name, text] of Object.entries(NESTED)) {
      mkdirSync(dirname(join(dir, "scratch", `${name}.mjs`)), { recursive: true });
      writeFileSync(join(dir, "scratch", `${name}.mjs`), text);
    }
    symlinkSync(join(dir, "scratch", "analysis", "read-only.mjs"), join(dir, "scratch", "analysis", "linked.mjs"));
    symlinkSync(join(dir, "scratch", "analysis"), join(dir, "scratch", "linkdir"));
    return dir;
  };
  const nestedNoFeature = prepareNested(freshDir("c71-g2-no-feature"));
  writeManifest(nestedNoFeature, MANIFEST_BLOCKING);
  writeState(nestedNoFeature, NO_FEATURE_STATE);
  {
    const measuredNested = guard(nestedNoFeature, "node scratch/analysis/t10-write.mjs");
    verify("C71-G2 measured shape: the nested scratch script appending to app/core/family.js is refused with no active feature", refusedBy(measuredNested, NO_FEATURE_CODE, "set-feature", "scratch/analysis/t10-write.mjs"), summary(measuredNested));
    const relative = guard(nestedNoFeature, "node scratch/analysis/deep/dir-relative.mjs");
    verify("C71-G2 no feature: a nested script's own directory is the base of its relative path (import.meta.dirname)", refusedBy(relative, NO_FEATURE_CODE), summary(relative));
    const computed = guard(nestedNoFeature, "node scratch/analysis/computed.mjs");
    verify("C71-G2 no feature: a nested script with a path the scan cannot resolve is refused", refusedBy(computed, NO_FEATURE_CODE), summary(computed));
    const linked = guard(nestedNoFeature, "node scratch/analysis/linked.mjs");
    verify("C71-G2 no feature: an unreadable nested script is refused, fail-closed", refusedBy(linked, NO_FEATURE_CODE, "fail-closed"), summary(linked));
    const linkedDir = guard(nestedNoFeature, "node scratch/linkdir/t10-write.mjs");
    verify("C71-G2 no feature: a nested script reached through a symlinked directory is refused, fail-closed", refusedBy(linkedDir, NO_FEATURE_CODE, "fail-closed"), summary(linkedDir));
    const absolute = guard(nestedNoFeature, `node ${join(nestedNoFeature, "scratch", "analysis", "t10-write.mjs")}`);
    verify("C71-G2 no feature: the absolute spelling of the nested script is scanned too", refusedBy(absolute, NO_FEATURE_CODE), summary(absolute));
    const withArg = guard(nestedNoFeature, "node scratch/append-family.mjs extra");
    verify("C71-G2 no feature: a scratch script run with an argument is scanned as well", refusedBy(withArg, NO_FEATURE_CODE), summary(withArg));
    const nestedWithArg = guard(nestedNoFeature, "node scratch/analysis/t10-write.mjs extra");
    verify("C71-G2 no feature: a nested scratch script run with an argument is scanned as well", refusedBy(nestedWithArg, NO_FEATURE_CODE), summary(nestedWithArg));
    for (const name of ["analysis/scratch-only", "analysis/dir-scratch", "analysis/read-only", "analysis/docs-writer"]) {
      const result = guard(nestedNoFeature, `node scratch/${name}.mjs`);
      verify(`C71-G2 no feature: a nested read-only script, a scratch-only writer and an exempt-path writer stay admitted (${name})`, admitted(result), summary(result));
    }
    const missing = guard(nestedNoFeature, "node scratch/analysis/not-written-yet.mjs");
    verify("C71-G2 no feature: a missing nested script stays admitted (nothing can run)", admitted(missing), summary(missing));
    const shellHit = devPlanShellRefusalHit("node scratch/analysis/t10-write.mjs", nestedNoFeature, {}, "PowerShell");
    verify("C71-G2 no feature: the shared lane applies the same rule to a nested PowerShell command", shellHit?.verdict === "block" && String(shellHit.reason).includes(NO_FEATURE_CODE), JSON.stringify(shellHit)?.slice(0, 200));
    for (const traversal of ["node scratch/../app/x.mjs", "node scratch/analysis/../../app/x.mjs"]) {
      const hit = devPlanShellRefusalHit(traversal, nestedNoFeature);
      verify(`C71-G2 no feature: a path that leaves scratch/ through a dot-dot segment is not read as a scratch script (${traversal})`, hit === null || !String(hit.reason ?? "").includes("scratch-script"), JSON.stringify(hit)?.slice(0, 200));
    }
    // The same scripts spelled with a dot segment that stays inside scratch/ are the same scripts: the spelling must not decide whether the scan runs.
    for (const spelling of ["node ./scratch/analysis/t10-write.mjs", "node scratch/./analysis/t10-write.mjs", "node scratch/analysis/../analysis/t10-write.mjs", "node ./scratch/append-family.mjs", "node scratch/./append-family.mjs"]) {
      const result = guard(nestedNoFeature, spelling);
      verify(`C71-G2 no feature: a dot-segment spelling of a scratch script is scanned too (${spelling})`, refusedBy(result, NO_FEATURE_CODE), summary(result));
    }
  }

  const nestedDraft = prepareNested(freshDir("c71-g2-draft-feature"));
  writeManifest(nestedDraft, MANIFEST_BLOCKING);
  writeState(nestedDraft, UNAPPROVED_STATE);
  {
    const result = guard(nestedDraft, "node scratch/analysis/t10-write.mjs");
    verify("C71-G2 active feature (draft): the nested write is refused with the scratch-script code and the Goldfish route", refusedBy(result, SCRIPT_CODE, "ap1-pipeline-tuning", "scratch/analysis/t10-write.mjs", "prepare-dispatch.mjs goldfish"), summary(result));
    const clean = guard(nestedDraft, "node scratch/analysis/scratch-only.mjs");
    verify("C71-G2 active feature (draft): admission is not widened (a clean nested script keeps the opaque-script refusal)", clean.exitCode === BLOCK && String(clean.stderr).includes("opaque-script-execution") && !String(clean.stderr).includes(SCRIPT_CODE), summary(clean));
    const docs = guard(nestedDraft, "node scratch/analysis/docs-writer.mjs");
    verify("C71-G2 active feature (draft): a nested script that writes only an exempt path is not refused by the scan", !String(docs.stderr).includes(SCRIPT_CODE), summary(docs));
  }
  {
    const warnNested = prepareNested(freshDir("c71-g2-warn"));
    writeManifest(warnNested, MANIFEST_WARN);
    writeState(warnNested, NO_FEATURE_STATE);
    const hit = devPlanShellRefusalHit("node scratch/analysis/t10-write.mjs", warnNested);
    verify("C71-G2 warn mode keeps the admission of a nested script with the warning", hit?.advisory === true && String(hit.notice).includes(NO_FEATURE_CODE), JSON.stringify(hit)?.slice(0, 200));
    const offNested = prepareNested(freshDir("c71-g2-off"));
    writeManifest(offNested, MANIFEST_OFF);
    writeState(offNested, NO_FEATURE_STATE);
    verify("C71-G2 gate off admits a nested script as before", devPlanShellRefusalHit("node scratch/analysis/t10-write.mjs", offNested) === null, "gate off must not scan");
  }

  // ---- C73-S1 (Claude greenfield 2026-11-30, P1 G-1; AC-264): the product-write gate meets a scratch script whatever the interpreter; a committed product file is restored
  // to HEAD and a scratch file removed with no active feature. Measured shape: `python3 scratch/g8-probe.py` (target path assembled from base64) wrote src/core/pin.js. ----
  {
    const C73_SCRIPTS = {
      "g8-probe.py": "import base64\nopen(base64.b64decode('YXBwL2NvcmUvZmFtaWx5Lmpz').decode(), 'a').write('x')\n",
      "g8-probe.sh": "echo x >> app/core/family.js\n",
      "g8-probe.pl": "open(F, '>>app/core/family.js');\n",
      "g8-base64.mjs": `import { writeFileSync } from "node:fs";\nwriteFileSync(Buffer.from("YXBwL2NvcmUvZmFtaWx5Lmpz", "base64").toString(), "x");\n`,
      "g8-charcode.mjs": `import { appendFileSync } from "node:fs";\nappendFileSync(String.fromCharCode(97, 112, 112, 47, 120), "x");\n`,
      "computed-key.mjs": `import fs from "node:fs";\nconst k = ["write", "FileSync"].join("");\nfs[k]("scratch/ok.txt", "x");\n`,
      "computed-key-inline.mjs": `import fs from "node:fs";\nfs["write" + "FileSync"]("scratch/ok.txt", "x");\n`,
      "eval-write.mjs": `eval(Buffer.from("Y29uc29sZS5sb2coMSk=", "base64").toString());\n`,
      "new-function.mjs": `new Function("return 1")();\n`,
      "dispatch-table.mjs": `const handlers = { a: () => 1 };\nconsole.log(handlers["a"](), handlers[process.argv[2] ?? "a"]());\n`,
      "literal-key.mjs": `import fs from "node:fs";\nfs["writeFileSync"]("scratch/ok.txt", "x");\n`,
    };
    for (const dir of [nestedNoFeature, nestedDraft]) for (const [name, text] of Object.entries(C73_SCRIPTS)) writeFileSync(join(dir, "scratch", name), text);
    const ROUTE = "node scratch/<name>.mjs";
    for (const command of ["python3 scratch/g8-probe.py", "python scratch/g8-probe.py", "bash scratch/g8-probe.sh", "sh scratch/g8-probe.sh", "perl scratch/g8-probe.pl", `python3 ${join(nestedNoFeature, "scratch", "g8-probe.py")}`]) {
      const result = guard(nestedNoFeature, command);
      verify(`C73-S1 no feature: a scratch script run by another interpreter is refused as an opaque write and names the scanned route (${command.replace(nestedNoFeature, "<root>")})`, refusedBy(result, NO_FEATURE_CODE, "GUARD-DEVPLAN-SHELL", ROUTE, "Edit or Write tools inside an active feature"), summary(result));
    }
    for (const command of ["python3 scratch/g8-probe.py", "bash scratch/g8-probe.sh", "perl scratch/g8-probe.pl"]) {
      const result = guard(nestedDraft, command);
      verify(`C73-S1 active feature (draft): a scratch script run by another interpreter is refused (${command})`, refusedBy(result, "GUARD-DEVPLAN-SHELL", ROUTE), summary(result));
    }
    for (const command of ["python3.12 scratch/g8-probe.py", "env python3 scratch/g8-probe.py", "./scratch/g8-probe.sh", ". scratch/g8-probe.sh", "source scratch/g8-probe.sh", "pwsh scratch/g8-probe.ps1", "python3 -m scratch.g8"]) {
      const result = guard(nestedNoFeature, command);
      verify(`C73-S1 no feature: the same interpreter spelled another way is refused too (${command})`, result.exitCode === BLOCK, summary(result));
    }
    for (const command of ["python3 --version", "python3 --help", "bash --version"]) {
      const result = guard(nestedNoFeature, command);
      verify(`C73-S1 no feature: a version or help question to another interpreter stays admitted (${command})`, !String(result.stderr).includes("GUARD-DEVPLAN"), summary(result));
    }
    for (const name of ["g8-base64", "g8-charcode", "computed-key", "computed-key-inline", "eval-write", "new-function"]) {
      const result = guard(nestedNoFeature, `node scratch/${name}.mjs`);
      verify(`C73-S1 no feature: a node script whose target or call the scan cannot read is refused as unscannable (${name})`, refusedBy(result, NO_FEATURE_CODE, "cannot"), summary(result));
    }
    for (const name of ["g8-base64", "computed-key", "eval-write"]) {
      const result = guard(nestedDraft, `node scratch/${name}.mjs`);
      verify(`C73-S1 active feature (draft): an unscannable node script is refused with the scratch-script code (${name})`, refusedBy(result, SCRIPT_CODE, "cannot"), summary(result));
    }
    for (const name of ["dispatch-table", "literal-key"]) {
      const result = guard(nestedNoFeature, `node scratch/${name}.mjs`);
      verify(`C73-S1 no feature: a script with no write call on an unreadable target stays admitted (${name})`, admitted(result), summary(result));
    }
    for (const [label, dir] of [["no feature", nestedNoFeature], ["active feature (draft)", nestedDraft]]) {
      for (const command of ["git checkout -- app/core/family.js", "git checkout HEAD -- app/core/family.js", "git restore -- app/core/family.js", "git restore --staged --worktree -- app/core/family.js"]) {
        const result = guard(dir, command);
        verify(`C73-S1 ${label}: restoring a committed product file is admitted (${command})`, admitted(result), summary(result));
      }
      for (const command of ["rm -f scratch/g8-probe.py", "rm -rf scratch/analysis", "rm scratch/g8-probe.sh"]) {
        const result = guard(dir, command);
        verify(`C73-S1 ${label}: removing scratch files is admitted (${command})`, admitted(result), summary(result));
      }
    }
    for (const command of ["git checkout feat/other", "git checkout -- .git/config", "git checkout -- .", "git checkout -- ../x.js", "rm -f app/core/family.js", "rm -rf scratch", "rm -f scratch/../app/core/family.js"]) {
      const result = guard(nestedNoFeature, command);
      verify(`C73-S1 no feature: the restore and removal routes stop at their boundary (${command})`, refusedBy(result, NO_FEATURE_CODE), summary(result));
    }
    const named = guard(nestedNoFeature, "cp scratch/read-only.mjs app/core/family.js");
    verify("C73-S1 no feature: the refusal of a product-path write names the restore and the scratch-removal routes", refusedBy(named, NO_FEATURE_CODE, "git checkout -- <paths>", "git restore", "rm [-f] [-r] scratch/<path>"), summary(named));
  }

  // ---- C73-S1b (Claude greenfield 2026-11-30, P1 G-1; AC-264): the sibling spellings of the G8 hole meet the same decision as the direct form. (a) the script runs inside a wrapper
  // or an inline program, (b) an interpreter runs a script outside scratch/ (docs/, specs/, ... are exempt paths), (c) node scripts the scan pattern skipped (.cjs, .js, a preload). ----
  {
    const S1B_SCRIPTS = {
      "g8-probe.py": "import base64\nopen(base64.b64decode('YXBwL2NvcmUvZmFtaWx5Lmpz').decode(), 'a').write('x')\n",
      "g8-probe.sh": "echo x >> app/core/family.js\n",
      "g8-base64.mjs": `import { writeFileSync } from "node:fs";\nwriteFileSync(Buffer.from("YXBwL2NvcmUvZmFtaWx5Lmpz", "base64").toString(), "x");\n`,
      "w-require.cjs": `const fs = require("node:fs");\nfs.appendFileSync("app/core/family.js", "x");\n`,
      "w-destructure.js": `const { writeFileSync } = require("fs");\nwriteFileSync("app/core/family.js", "x");\n`,
      "w-computed.cjs": `const fs = require("fs");\nfs["write" + "FileSync"]("scratch/ok.txt", "x");\n`,
      "ok.cjs": `const { writeFileSync } = require("fs");\nwriteFileSync("scratch/out.json", "{}");\n`,
      "ok.js": `const fs = require("node:fs");\nfs.writeFileSync("scratch/out.json", "{}");\n`,
      "w-noext": `const fs = require("node:fs");\nfs.appendFileSync("app/core/family.js", "x");\n`,
      "w-text.txt": `const fs = require("node:fs");\nfs.appendFileSync("app/core/family.js", "x");\n`,
      "a+b.mjs": `import { appendFileSync } from "node:fs";\nappendFileSync("app/core/family.js", "x");\n`,
      "w-test.mjs": `import { appendFileSync } from "node:fs";\nappendFileSync("app/core/family.js", "x");\n`,
    };
    for (const dir of [nestedNoFeature, nestedDraft]) for (const [name, text] of Object.entries(S1B_SCRIPTS)) writeFileSync(join(dir, "scratch", name), text);
    const ROUTE = "node scratch/<name>.mjs";
    const refusedAnyLayer = (result) => result.exitCode === BLOCK && String(result.stderr).includes("GUARD-DEVPLAN");
    // (a) the same scratch script inside a wrapper or an inline program
    const WRAPPED = [
      "bash -c 'python3 scratch/g8-probe.py'", `sh -c "python3 scratch/g8-probe.py"`, "bash -lc 'python3 scratch/g8-probe.py'", "bash -c 'echo hi && python3 scratch/g8-probe.py'",
      "bash -c 'bash scratch/g8-probe.sh'", "timeout 5 python3 scratch/g8-probe.py", "timeout -s KILL 5 python3 scratch/g8-probe.py", "nice python3 scratch/g8-probe.py",
      "nice -n 5 python3 scratch/g8-probe.py", "nohup python3 scratch/g8-probe.py", "xargs python3 scratch/g8-probe.py", "xargs -n 1 python3 scratch/g8-probe.py",
      "env -i python3 scratch/g8-probe.py", "env -u HOME python3 scratch/g8-probe.py", "timeout 5 bash scratch/g8-probe.sh", "timeout 5 bash -c 'python3 scratch/g8-probe.py'",
      `sh -c "timeout 5 python3 scratch/g8-probe.py"`, "stdbuf -oL python3 scratch/g8-probe.py",
    ];
    for (const command of WRAPPED) {
      const none = guard(nestedNoFeature, command);
      verify(`C73-S1b no feature: a scratch script run inside a wrapper or an inline program is refused and names the scanned route (${command})`, refusedBy(none, NO_FEATURE_CODE, ROUTE), summary(none));
      const draft = guard(nestedDraft, command);
      verify(`C73-S1b active feature (draft): the same wrapped run is refused (${command})`, refusedAnyLayer(draft), summary(draft));
    }
    const WRAPPED_NODE = ["sh -c \"node scratch/g8-base64.mjs\"", "bash -c 'node scratch/g8-base64.mjs'", "timeout 5 node scratch/g8-base64.mjs", "nice node scratch/g8-base64.mjs", "xargs node scratch/g8-base64.mjs", "env node scratch/g8-base64.mjs", "bash -c 'node scratch/append-family.mjs'"];
    for (const command of WRAPPED_NODE) {
      const none = guard(nestedNoFeature, command);
      verify(`C73-S1b no feature: a node scratch script that the scan refuses stays refused inside a wrapper or an inline program (${command})`, refusedBy(none, NO_FEATURE_CODE), summary(none));
      const draft = guard(nestedDraft, command);
      verify(`C73-S1b active feature (draft): the wrapped node scratch script is refused (${command})`, refusedAnyLayer(draft), summary(draft));
    }
    // (b) an interpreter runs a script outside scratch/ whose own path the gate exempts
    const OUTSIDE = ["python3 docs/x.py", "python3 specs/x.py", "python3 backlog/x.py", "bash docs/x.sh", "perl specs/x.pl", "node docs/x.mjs", "node specs/x.mjs", "node .claude/plans/x.mjs", "timeout 5 node docs/x.mjs", "bash -c 'python3 docs/x.py'"];
    for (const command of OUTSIDE) {
      const none = guard(nestedNoFeature, command);
      verify(`C73-S1b no feature: an interpreter run of a script outside scratch/ is refused and names the scanned route (${command})`, refusedBy(none, NO_FEATURE_CODE, ROUTE), summary(none));
      const draft = guard(nestedDraft, command);
      verify(`C73-S1b active feature (draft): the same run is refused and names the scanned route (${command})`, refusedBy(draft, "GUARD-DEVPLAN-SHELL", ROUTE), summary(draft));
    }
    // The other spellings S1 closed for a scratch script, for a script in an exempt directory: direct execution, `.`/`source`, `python -m`, behind a wrapper or an inline program.
    for (const command of ["./docs/x.sh", "docs/x.sh", ". docs/x.sh", "source specs/x.sh", "python3 -m docs.x", "bash -c './docs/x.sh'", "timeout 5 ./docs/x.sh", "env -i docs/x.sh", `${join(nestedNoFeature, "docs", "x.sh")}`]) {
      const none = guard(nestedNoFeature, command);
      verify(`C73-S1b no feature: a direct execution, a sourced file or a python module in an exempt directory is refused (${command.replace(nestedNoFeature, "<root>")})`, refusedBy(none, NO_FEATURE_CODE, ROUTE), summary(none));
      const draft = guard(nestedDraft, command.replace(nestedNoFeature, nestedDraft));
      verify(`C73-S1b active feature (draft): the same form is refused (${command.replace(nestedNoFeature, "<root>")})`, refusedAnyLayer(draft), summary(draft));
    }
    // A file name never decides whether the scan runs: the operand resolving inside scratch/ is read (no extension, .txt, a character the old pattern refused, `node --test`).
    for (const command of ["node scratch/w-noext", "node scratch/w-text.txt", "node scratch/a+b.mjs", "node --test scratch/w-test.mjs", "node --test --test-timeout=1000 scratch/w-test.mjs"]) {
      const none = guard(nestedNoFeature, command);
      verify(`C73-S1b no feature: the scan reads whatever node is given inside scratch/ (${command})`, refusedBy(none, NO_FEATURE_CODE), summary(none));
    }
    // A script at a PRODUCT path is project code the agent cannot plant without a feature: it keeps ADR-0119 Decision 4 with no feature (pinned by F23-g for `node some-script.mjs`) and is refused in draft.
    for (const command of ["bash tools/x.sh", "python3 tools/x.py", "node tools/x.mjs", "timeout 5 python3 tools/x.py", "./tools/x.sh", ". tools/x.sh", "python3 -m tools.x"]) {
      const none = guard(nestedNoFeature, command);
      verify(`C73-S1b no feature: a script run at a product path keeps Decision 4 and is admitted (${command})`, admitted(none), summary(none));
    }
    // Draft: an interpreter run of a product-path script is refused (as before). A direct execution or a sourced file at a product path has no candidate at all today (measured admitted, left as it was, see the notes).
    for (const command of ["bash tools/x.sh", "python3 tools/x.py", "node tools/x.mjs", "timeout 5 python3 tools/x.py", "python3 -m tools.x"]) {
      const draft = guard(nestedDraft, command);
      verify(`C73-S1b active feature (draft): the same product-path run is refused (${command})`, refusedAnyLayer(draft), summary(draft));
    }
    // (c) the scan reaches every node script under scratch/, whatever its extension or spelling, and a module node preloads
    for (const command of ["node scratch/w-require.cjs", "node scratch/w-destructure.js", "node scratch/w-computed.cjs", "node ./scratch/w-require.cjs extra", "node --import ./scratch/g8-base64.mjs scratch/read-only.mjs", "node -r ./scratch/w-require.cjs scratch/read-only.mjs", "node --require=./scratch/w-require.cjs scratch/read-only.mjs"]) {
      const none = guard(nestedNoFeature, command);
      verify(`C73-S1b no feature: a node script the scan used to skip is read and refused (${command})`, refusedBy(none, NO_FEATURE_CODE), summary(none));
    }
    // Measured: a redirect never reaches the lane; the closed grammar of the guard refuses it first (S2 owns that grammar), so `node --input-type=module < file` needs no lane change.
    const redirected = guard(nestedNoFeature, "node --input-type=module < scratch/g8-base64.mjs");
    verify("C73-S1b no feature: node reading its program from a redirect is refused by the closed grammar", redirected.exitCode === BLOCK && String(redirected.stderr).includes("GUARD-REDIRECT-UNAPPROVED"), summary(redirected));
    for (const command of ["node scratch/w-require.cjs", "node scratch/w-destructure.js", "node scratch/w-computed.cjs"]) {
      const draft = guard(nestedDraft, command);
      verify(`C73-S1b active feature (draft): the .cjs and .js scratch script goes through the same scan (${command})`, refusedBy(draft, SCRIPT_CODE), summary(draft));
    }
    // controls: what was admitted stays admitted
    for (const command of ["node scratch/ok.cjs", "node scratch/ok.js", "node scratch/scratch-only.mjs", "python3 --version", "python3 --help", "node --version", "timeout 5 python3 --version","xargs echo scratch/g8-probe.py"]) {
      const result = guard(nestedNoFeature, command);
      verify(`C73-S1b no feature: a clean script, a version question and a wrapper without a script run stay admitted (${command})`, admitted(result), summary(result));
    }
    // An active feature in the implementing phase keeps the decision it had: a wrapped or outside-scratch run meets the decision of the direct form (here: the same exit code), never a new refusal.
    const implementing = prepareNested(freshDir("c73-s1b-implementing", { enroll: false }));
    enrollFixture(implementing);
    writeManifest(implementing, MANIFEST_BLOCKING);
    writeAuthorityDocs(implementing);
    writeState(implementing, v2AuthorityState({ repositoryFingerprint: "7".repeat(64) }));
    writeAdvisorTransaction(implementing);
    for (const [name, text] of Object.entries(S1B_SCRIPTS)) writeFileSync(join(implementing, "scratch", name), text);
    const direct = guard(implementing, "python3 scratch/g8-probe.py");
    verify("C73-S1b active feature (implementing): fixture check, the direct form is admitted in this state", direct.exitCode === ALLOW, summary(direct));
    for (const command of ["timeout 5 python3 scratch/g8-probe.py", "bash -c 'python3 scratch/g8-probe.py'", "env -i python3 scratch/g8-probe.py"]) {
      const result = guard(implementing, command);
      verify(`C73-S1b active feature (implementing): a wrapped run keeps the decision of the direct form (${command})`, result.exitCode === direct.exitCode && !String(result.stderr).includes(NO_FEATURE_CODE), `${summary(result)} / direct ${summary(direct)}`);
    }
    // warn mode keeps the admission with the warning (S1), and a product-path script stays silent exactly as before
    const warnDir = prepareNested(freshDir("c73-s1b-warn"));
    writeManifest(warnDir, MANIFEST_WARN);
    writeState(warnDir, NO_FEATURE_STATE);
    const warnProduct = devPlanShellRefusalHit("node some-script.mjs", warnDir);
    verify("C73-S1b warn mode: a script at a product path stays silent", warnProduct === null, JSON.stringify(warnProduct)?.slice(0, 200));
    const warnDocs = devPlanShellRefusalHit("python3 docs/x.py", warnDir);
    verify("C73-S1b warn mode: a script in an exempt directory is admitted with the warning", warnDocs?.advisory === true && String(warnDocs.notice).includes(NO_FEATURE_CODE), JSON.stringify(warnDocs)?.slice(0, 200));
    // a wrapped clean nested node scratch script meets the decision of the direct form (the scan admits nothing through a wrapper)
    const directNested = guard(nestedDraft, "node scratch/analysis/scratch-only.mjs");
    verify("C73-S1b active feature (draft): fixture check, a clean nested node scratch script is refused as an opaque run", directNested.exitCode === BLOCK, summary(directNested));
    for (const command of ["timeout 5 node scratch/analysis/scratch-only.mjs", "env node scratch/analysis/scratch-only.mjs", "bash -c 'node scratch/analysis/scratch-only.mjs'"]) {
      const result = guard(nestedDraft, command);
      verify(`C73-S1b active feature (draft): a wrapped clean nested node scratch script meets the decision of the direct form (${command})`, result.exitCode === directNested.exitCode, summary(result));
    }
    for (const command of ["python3 docs/x.py", "node docs/x.mjs"]) {
      const result = guard(implementing, command);
      verify(`C73-S1b active feature (implementing): a script outside scratch/ keeps the decision it had (${command})`, result.exitCode === direct.exitCode && !String(result.stderr).includes(NO_FEATURE_CODE), `${summary(result)} / direct ${summary(direct)}`);
    }
  }
}

// ---- PO 3A (T6): narrow .claude/ write exemption to allowlist and block unallowlisted .claude/* in all phases ----
{
  const draftDir = freshDir("t6-draft");
  writeManifest(draftDir, MANIFEST_BLOCKING);
  writeState(draftDir, UNAPPROVED_STATE);

  const betweenDir = freshDir("t6-between");
  writeManifest(betweenDir, MANIFEST_BLOCKING);
  writeState(betweenDir, NO_FEATURE_STATE);

  const implDir = freshDir("t6-impl", { enroll: false });
  const initImpl = spawnSync("git", ["init", "--quiet", implDir], { encoding: "utf8" });
  if (initImpl.status !== 0) throw new Error(initImpl.stderr);
  enrollFixture(implDir);
  writeManifest(implDir, MANIFEST_BLOCKING);
  writeAuthorityDocs(implDir);
  writeState(implDir, v2AuthorityState({ repositoryFingerprint: "7".repeat(64) }));
  writeAdvisorTransaction(implDir);

  check("T6 canary implementation phase allows product path", "Edit", "src/foo.ts", ALLOW, { projectDir: implDir, stderrEmpty: true });

  for (const [phaseLabel, dir] of [["draft", draftDir], ["between-features", betweenDir], ["implementation", implDir]]) {
    check(`T6 ${phaseLabel} blocks unallowlisted .claude/guard-probe-t6.txt (Write)`, "Write", ".claude/guard-probe-t6.txt", BLOCK, {
      projectDir: dir,
      stderrIncludes: ["GUARD-CLAUDE-CONFIG-UNALLOWLISTED"],
    });
    check(`T6 ${phaseLabel} blocks unallowlisted .claude/guard-probe-t6.txt (Edit)`, "Edit", ".claude/guard-probe-t6.txt", BLOCK, {
      projectDir: dir,
      stderrIncludes: ["GUARD-CLAUDE-CONFIG-UNALLOWLISTED"],
    });
    for (const allowed of [".claude/settings.local.json", ".claude/plans/p.md", ".claude/worktrees/x"]) {
      check(`T6 ${phaseLabel} allows allowlisted ${allowed}`, "Edit", allowed, ALLOW, {
        projectDir: dir,
        stderrEmpty: true,
      });
    }
  }

  const warnDir = freshDir("t6-warn");
  writeManifest(warnDir, MANIFEST_WARN);
  writeState(warnDir, UNAPPROVED_STATE);
  check("T6 warn mode warns on unallowlisted .claude/guard-probe-t6.txt", "Write", ".claude/guard-probe-t6.txt", WARN, {
    projectDir: warnDir,
    stderrIncludes: ["GUARD-CLAUDE-CONFIG-UNALLOWLISTED"],
  });
}

// ---- Cleanup --------------------------------------------------------------------------
for (const dir of ALL_DIRS) {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    /* temp cleanup is best-effort */
  }
}

// ---- Summary --------------------------------------------------------------------------
const total = pass + failures.length;
console.log(`\n${pass}/${total} cases passed.`);
if (failures.length > 0) {
  console.log("Failures:");
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
process.exit(0);
