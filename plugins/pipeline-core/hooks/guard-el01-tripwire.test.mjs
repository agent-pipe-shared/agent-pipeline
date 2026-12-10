#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * guard-el01-tripwire.test.mjs — test suite for the EL-01 write-time tripwire.
 *
 * Run: node plugins/pipeline-core/hooks/guard-el01-tripwire.test.mjs
 * Exit: 0 = all cases pass · 1 = at least one case failed (failure list on stdout).
 *
 * Hermetics: every spawn sets CLAUDE_PROJECT_DIR to a fresh temp dir so this machine's
 * real state/specs can never leak into these cases. This suite doubles as the briefed
 * break-and-restore acceptance test: TP-01/TP-02 construct the refused scenario live
 * (orchestrator-session write, risk-flagged feature, no matching dispatch record) and
 * demonstrate the refusal; TP-03 constructs the admitted scenario (matching dispatch
 * record present) and demonstrates success; every temp dir is removed at the end
 * (restore), and no case ever touches the real repository's own state.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createGovernanceScopeController } from "../lib/governance-scope.mjs";

const GUARD = fileURLToPath(new URL("./guard-el01-tripwire.mjs", import.meta.url));

const ALL_DIRS = [];
function freshDir(prefix) {
  const dir = mkdtempSync(join(tmpdir(), `guard-el01-${prefix}-`));
  ALL_DIRS.push(dir);
  return dir;
}
function freshGovernedDir(prefix) {
  const dir = freshDir(prefix);
  const initialized = spawnSync("git", ["init", "-q"], { cwd: dir, encoding: "utf8" });
  if (initialized.status !== 0) throw new Error(`git init failed: ${initialized.stderr}`);
  const scope = createGovernanceScopeController({ hostStateRoot: join(dir, ".git", "fixture-hoststate") });
  const inactive = scope.observe({ rootDir: dir });
  if (inactive.state !== "inactive" || inactive.requiresEnforcement) throw new Error("fixture was not initially inactive");
  const plan = scope.planDecision({ rootDir: dir, decision: "enroll", by: "EL-01 test fixture" });
  const active = scope.applyDecision(plan, { activate: true, planSha256: plan.planSha256 });
  if (active.state !== "active" || !active.requiresEnforcement) throw new Error("fixture enrollment did not activate enforcement");
  return dir;
}
function writeJson(path, obj) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof obj === "string" ? obj : JSON.stringify(obj, null, 2));
}
function writeText(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

const RULESET_SHA = "a".repeat(64);

const SPEC_HIGH = [
  "# Spec: Example",
  "",
  "| Field | Value |",
  "| --- | --- |",
  "| Rigor level | 2 (core contracts) |",
  "| Risk class | high |",
  "",
].join("\n");
const SPEC_LOW = [
  "# Spec: Example",
  "",
  "| Field | Value |",
  "| --- | --- |",
  "| Rigor level | 0 |",
  "| Risk class | low |",
  "",
].join("\n");

function stateWithFeature({ specPath, planPath, viaContinuity }) {
  const base = {
    schema: "pipeline.state.v0",
    activeFeature: { id: "phx-example", planPath, phase: "implementation" },
  };
  if (viaContinuity) {
    base.continuity = {
      schema: "pipeline.continuity.v0",
      featureId: "phx-example",
      authority: { spec: { path: specPath, sha256: "b".repeat(64) } },
    };
  }
  return base;
}

function runGuard(toolName, filePath, projectDir) {
  const toolInput = toolName === "NotebookEdit"
    ? { notebook_path: filePath, cell_id: "1" }
    : { file_path: filePath, old_string: "a", new_string: "b" };
  const res = spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ tool_name: toolName, tool_input: toolInput }),
    encoding: "utf8",
    env: { ...process.env, CLAUDE_PROJECT_DIR: projectDir },
  });
  return { code: res.status, stderr: res.stderr ?? "" };
}

let pass = 0;
const failures = [];
function check(id, toolName, filePath, expectExit, { projectDir, stderrIncludes, stderrEmpty } = {}) {
  const { code, stderr } = runGuard(toolName, filePath, projectDir);
  const problems = [];
  if (code !== expectExit) problems.push(`exit ${code} (expected ${expectExit}) -- stderr: ${stderr.trim().slice(0, 300)}`);
  for (const needle of [].concat(stderrIncludes ?? [])) {
    if (!stderr.includes(needle)) problems.push(`stderr missing "${needle}"`);
  }
  if (stderrEmpty && stderr.trim() !== "") problems.push(`stderr not empty: ${stderr.trim().slice(0, 200)}`);
  if (problems.length === 0) {
    pass++;
    console.log(`PASS  ${id}`);
  } else {
    failures.push(`${id}: ${problems.join("; ")}`);
    console.log(`FAIL  ${id} -- ${problems.join("; ")}`);
  }
}
const BLOCK = 2, ALLOW = 0, WARN = 1;

// ---- TP-01: BREAK -- refused scenario, spec.md via continuity.authority.spec.path -----
{
  const dir = freshGovernedDir("refuse-continuity");
  writeJson(join(dir, "project", "pipeline-state.json"), stateWithFeature({
    specPath: "specs/phx-example/spec.md",
    planPath: "specs/phx-example/prd_example.md",
    viaContinuity: true,
  }));
  writeText(join(dir, "specs", "phx-example", "spec.md"), SPEC_HIGH);
  check("TP-01 BLOCK: risk-flagged feature, no dispatch record, source-path Edit", "Edit", "src/foo.mjs", BLOCK, {
    projectDir: dir,
    stderrIncludes: [
      "BLOCKED (guard-el01-tripwire",
      'Feature: "phx-example" (risk class: high',
      "No active, matching, currently-open dispatch record",
    ],
  });
  check("TP-01b BLOCK: Write tool also refused", "Write", "src/bar.mjs", BLOCK, { projectDir: dir });
  check("TP-01c BLOCK: NotebookEdit also refused (notebook_path)", "NotebookEdit", "analysis/nb.ipynb", BLOCK, { projectDir: dir });
}

// ---- TP-02: BREAK -- refused via planPath-sibling spec.md fallback (no continuity) ----
{
  const dir = freshGovernedDir("refuse-fallback");
  writeJson(join(dir, "project", "pipeline-state.json"), stateWithFeature({
    specPath: "specs/phx-example/spec.md",
    planPath: "specs/phx-example/prd_example.md",
    viaContinuity: false,
  }));
  writeText(join(dir, "specs", "phx-example", "spec.md"), SPEC_HIGH);
  check("TP-02 BLOCK: fallback sibling-spec resolution still finds risk class high", "Edit", "src/foo.mjs", BLOCK, {
    projectDir: dir,
    stderrIncludes: ["risk class: high"],
  });
}

// ---- TP-03: RESTORE -- admitted scenario, a genuinely open matching dispatch record ---
{
  const dir = freshGovernedDir("admit-open-record");
  writeJson(join(dir, "project", "pipeline-state.json"), stateWithFeature({
    specPath: "specs/phx-example/spec.md",
    planPath: "specs/phx-example/prd_example.md",
    viaContinuity: true,
  }));
  writeText(join(dir, "specs", "phx-example", "spec.md"), SPEC_HIGH);
  writeJson(join(dir, "dispatch-record-PHX-EXAMPLE.json"), {
    taskId: "PHX-EXAMPLE",
    model: "claude-sonnet-5",
    rulesetSha: RULESET_SHA,
    dispatcher: "elephant",
    outcome: "in-progress",
    log: [],
  });
  check("TP-03 ALLOW: matching open dispatch record present at repo root", "Edit", "src/foo.mjs", ALLOW, {
    projectDir: dir,
    stderrEmpty: true,
  });
}

// ---- TP-04: RESTORE -- admitted scenario, open record nested deep in the tree ---------
{
  const dir = freshGovernedDir("admit-nested-record");
  writeJson(join(dir, "project", "pipeline-state.json"), stateWithFeature({
    specPath: "specs/phx-example/spec.md",
    planPath: "specs/phx-example/prd_example.md",
    viaContinuity: true,
  }));
  writeText(join(dir, "specs", "phx-example", "spec.md"), SPEC_HIGH);
  writeJson(join(dir, "plugins", "pipeline-core", "scripts", "dispatch-record.json"), {
    taskId: "PHX-NESTED",
    model: "claude-sonnet-5",
    rulesetSha: RULESET_SHA,
    dispatcher: "elephant",
    outcome: "in-progress",
    log: [{ phase: "start" }],
  });
  check("TP-04 ALLOW: matching open dispatch record nested under plugins/", "Edit", "src/foo.mjs", ALLOW, { projectDir: dir });
}

// ---- TP-05: a TERMINAL-outcome record does not admit the write ------------------------
{
  const dir = freshGovernedDir("refuse-terminal-record");
  writeJson(join(dir, "project", "pipeline-state.json"), stateWithFeature({
    specPath: "specs/phx-example/spec.md",
    planPath: "specs/phx-example/prd_example.md",
    viaContinuity: true,
  }));
  writeText(join(dir, "specs", "phx-example", "spec.md"), SPEC_HIGH);
  writeJson(join(dir, "dispatch-record-DONE.json"), {
    taskId: "PHX-DONE",
    model: "claude-sonnet-5",
    rulesetSha: RULESET_SHA,
    dispatcher: "goldfish",
    outcome: "passed",
    log: [],
  });
  check("TP-05 BLOCK: a closed (passed) record does not count as open", "Edit", "src/foo.mjs", BLOCK, { projectDir: dir });
}

// ---- TP-06: a malformed/incomplete record does not admit the write --------------------
{
  const dir = freshGovernedDir("refuse-malformed-record");
  writeJson(join(dir, "project", "pipeline-state.json"), stateWithFeature({
    specPath: "specs/phx-example/spec.md",
    planPath: "specs/phx-example/prd_example.md",
    viaContinuity: true,
  }));
  writeText(join(dir, "specs", "phx-example", "spec.md"), SPEC_HIGH);
  writeJson(join(dir, "dispatch-record-FAKE.json"), { outcome: "in-progress" }); // missing every other required field
  check("TP-06 BLOCK: a shape-invalid record (prompt-forgeable one-liner) does not admit", "Edit", "src/foo.mjs", BLOCK, { projectDir: dir });
}

// ---- TP-07: risk class low/absent -- EL-01 exception's own criterion holds, no block --
{
  const dir = freshGovernedDir("allow-low-risk");
  writeJson(join(dir, "project", "pipeline-state.json"), stateWithFeature({
    specPath: "specs/phx-example/spec.md",
    planPath: "specs/phx-example/prd_example.md",
    viaContinuity: true,
  }));
  writeText(join(dir, "specs", "phx-example", "spec.md"), SPEC_LOW);
  check("TP-07 ALLOW: risk class low -- no risk flag set, EL-01 fast path stays available", "Edit", "src/foo.mjs", ALLOW, {
    projectDir: dir,
    stderrEmpty: true,
  });
}

// ---- TP-08: EL-01's own permitted set is exempt regardless of risk/dispatch state -----
{
  const dir = freshGovernedDir("allow-exempt-paths");
  writeJson(join(dir, "project", "pipeline-state.json"), stateWithFeature({
    specPath: "specs/phx-example/spec.md",
    planPath: "specs/phx-example/prd_example.md",
    viaContinuity: true,
  }));
  writeText(join(dir, "specs", "phx-example", "spec.md"), SPEC_HIGH);
  check("TP-08a ALLOW: docs/ is EL-01's own permitted set", "Edit", "docs/state.md", ALLOW, { projectDir: dir });
  check("TP-08b ALLOW: specs/ is EL-01's own permitted set", "Edit", "specs/phx-example/prd_example.md", ALLOW, { projectDir: dir });
  check("TP-08c ALLOW: backlog/items/ is EL-01's own permitted set", "Write", "backlog/items/2026-01-01-x.md", ALLOW, { projectDir: dir });
  check("TP-08d ALLOW: .claude/ is EL-01's own permitted set", "Edit", ".claude/pipeline-state.json", ALLOW, { projectDir: dir });
  check("TP-08e ALLOW: writing a dispatch-record itself is the bootstrap exemption", "Write", "dispatch-record-NEW.json", ALLOW, { projectDir: dir });
  check("TP-08f BLOCK: a traversal segment does not smuggle a source path under docs/", "Edit", "docs/../src/foo.mjs", BLOCK, { projectDir: dir });
}

// ---- TP-09: fail-open baselines -- no state, no active feature, unreadable spec -------
// NOTE: TP-09a-c use UNGOVERNED fixture directories (freshDir), so they exit 0 at the
// governance-scope admission before any state is read. They pin "an ungoverned repository is
// never touched", not the governed no-state/no-feature/no-spec paths; those governed paths
// are pinned in lib/pins/agy-el01-write-authorization-gap.test.mjs (no state and no feature
// still allow; an unresolvable or unreadable spec now fails closed, D86).
{
  const dir = freshDir("fail-open-no-state");
  check("TP-09a ALLOW: no state file at all", "Edit", "src/foo.mjs", ALLOW, { projectDir: dir, stderrEmpty: true });
}
{
  const dir = freshDir("fail-open-no-feature");
  writeJson(join(dir, "project", "pipeline-state.json"), { schema: "pipeline.state.v0" });
  check("TP-09b ALLOW: state present but no activeFeature", "Edit", "src/foo.mjs", ALLOW, { projectDir: dir, stderrEmpty: true });
}
{
  const dir = freshDir("fail-open-no-spec");
  writeJson(join(dir, "project", "pipeline-state.json"), {
    schema: "pipeline.state.v0",
    activeFeature: { id: "phx-nospec", planPath: "specs/phx-nospec/prd.md", phase: "implementation" },
  });
  // spec.md deliberately absent
  check("TP-09c ALLOW: activeFeature present but its spec.md cannot be found", "Edit", "src/foo.mjs", ALLOW, { projectDir: dir, stderrEmpty: true });
}
{
  // QG-04 restatement (PO decision D86, 2026-10-22: the EL-01 tripwire must not fail open):
  // this case used to pin the fail-open itself -- exit 1, "skipped (fail-open)", write
  // allowed -- for a governed repository whose state file is corrupt. It now pins the
  // fail-closed contract: refused, naming the cause ("invalid JSON") and a repair. The
  // governed-repository contract for the other unreadable-evidence conditions is pinned in
  // lib/pins/agy-el01-write-authorization-gap.test.mjs.
  const dir = freshGovernedDir("block-invalid-state-json");
  writeJson(join(dir, "project", "pipeline-state.json"), "{not valid json");
  check("TP-09d BLOCK: state file present but not valid JSON -- fails closed (was WARN, D86)", "Edit", "src/foo.mjs", BLOCK, {
    projectDir: dir,
    stderrIncludes: ["BLOCKED (guard-el01-tripwire", "invalid JSON", "Repair:"],
  });
}

// ---- TP-10: absolute path outside the project root is allowed unconditionally ---------
{
  const dir = freshGovernedDir("outside-root");
  writeJson(join(dir, "project", "pipeline-state.json"), stateWithFeature({
    specPath: "specs/phx-example/spec.md",
    planPath: "specs/phx-example/prd_example.md",
    viaContinuity: true,
  }));
  writeText(join(dir, "specs", "phx-example", "spec.md"), SPEC_HIGH);
  const outsideDir = freshDir("outside-root-target");
  check("TP-10 ALLOW: an absolute path outside the project root is not this project's file", "Edit", join(outsideDir, "foo.mjs"), ALLOW, {
    projectDir: dir,
    stderrEmpty: true,
  });
}

// ---- TP-11: Slice A -- scratch/ admitted only while the BOUND spec is unreadable ------------
// Half-moved feature directory: continuity.authority.spec.path points at a missing file while
// the planPath-sibling spec.md exists. scratch/ is not an EXEMPT prefix; it is admitted only for
// the duration of the unreadable bound spec (so the path rebind can be staged there).
function halfMovedDir(prefix, siblingSpec) {
  const dir = freshGovernedDir(prefix);
  writeJson(join(dir, "project", "pipeline-state.json"), stateWithFeature({
    specPath: "specs/phx-moved/spec.md",
    planPath: "specs/phx-example/prd_example.md",
    viaContinuity: true,
  }));
  if (siblingSpec) writeText(join(dir, "specs", "phx-example", "spec.md"), siblingSpec);
  return dir;
}
{
  const dir = halfMovedDir("halfmoved-high-sibling", SPEC_HIGH);
  check("TP-11a ALLOW: scratch/ write while the bound spec is missing (sibling spec is risk high)", "Write", "scratch/x.md", ALLOW, {
    projectDir: dir,
    stderrEmpty: true,
  });
  check("TP-11c BLOCK: sibling fallback is read -- source write follows the sibling's risk class high", "Edit", "src/foo.mjs", BLOCK, {
    projectDir: dir,
    stderrIncludes: ["BLOCKED (guard-el01-tripwire", "risk class: high"],
  });
  check("TP-11d BLOCK: scratch/../src traversal is normalized and not admitted", "Edit", "scratch/../src/foo.mjs", BLOCK, {
    projectDir: dir,
  });
}
{
  const dir = halfMovedDir("halfmoved-no-sibling", null);
  check("TP-11b BLOCK: bound spec and sibling both missing -- source write refused, 'cannot be read', repair names the rebind", "Edit", "src/foo.mjs", BLOCK, {
    projectDir: dir,
    stderrIncludes: ["cannot be read", "rebind"],
  });
  check("TP-11e ALLOW: scratch/ write while neither spec can be read", "Write", "scratch/x.md", ALLOW, {
    projectDir: dir,
    stderrEmpty: true,
  });
}
{
  const dir = halfMovedDir("halfmoved-low-sibling", SPEC_LOW);
  check("TP-11f ALLOW: bound spec missing, sibling spec is risk low -- verdict follows the sibling", "Edit", "src/foo.mjs", ALLOW, {
    projectDir: dir,
    stderrEmpty: true,
  });
}
{
  const dir = freshGovernedDir("readable-high-scratch");
  writeJson(join(dir, "project", "pipeline-state.json"), stateWithFeature({
    specPath: "specs/phx-example/spec.md",
    planPath: "specs/phx-example/prd_example.md",
    viaContinuity: true,
  }));
  writeText(join(dir, "specs", "phx-example", "spec.md"), SPEC_HIGH);
  check("TP-11g BLOCK: readable risk-high spec keeps the tripwire for scratch/ writes", "Write", "scratch/x.md", BLOCK, {
    projectDir: dir,
  });
}

// ---- TP-12: ADR-0101 Stage-0 file-count (>3 files), line-count (>60 lines), nested scratch clone, and subagent carrier ---
{
  const dir = freshGovernedDir("stage0-bounds");
  writeJson(join(dir, "project", "pipeline-state.json"), stateWithFeature({
    specPath: "specs/phx-example/spec.md",
    planPath: "specs/phx-example/prd_example.md",
    viaContinuity: true,
  }));
  writeText(join(dir, "specs", "phx-example", "spec.md"), "# Spec: No risk row\n");
  writeText(join(dir, "src", "f1.mjs"), "export const a = 1;\n");
  writeText(join(dir, "src", "f2.mjs"), "export const b = 2;\n");
  writeText(join(dir, "src", "f3.mjs"), "export const c = 3;\n");
  // 3 dirty files + editing a 4th non-exempt file -> exceeds Stage-0 3-file bound!
  check("TP-12a BLOCK: >3 non-exempt files without open dispatch record exceeds Stage-0", "Edit", "src/f4.mjs", BLOCK, {
    projectDir: dir,
    stderrIncludes: ["GUARD-EL01-STAGE0-EXCEEDED"],
  });
  // C68 D11: the commit-time governance exemption (AGENTS.md, CLAUDE.md, architecture/) does NOT widen the Edit-time tripwire:
  // three dirty governance files plus a 4th edit still count four files here.
  const dirGov = freshGovernedDir("stage0-governance-not-exempt");
  writeJson(join(dirGov, "project", "pipeline-state.json"), stateWithFeature({
    specPath: "specs/phx-example/spec.md",
    planPath: "specs/phx-example/prd_example.md",
    viaContinuity: true,
  }));
  writeText(join(dirGov, "specs", "phx-example", "spec.md"), "# Spec: No risk row\n");
  writeText(join(dirGov, "AGENTS.md"), "generated\n");
  writeText(join(dirGov, "CLAUDE.md"), "generated\n");
  writeText(join(dirGov, "architecture", "baseline.json"), "{}\n");
  check("TP-12a2 BLOCK: governance files stay counted by the Edit-time tripwire (commit-time exemption only)", "Edit", "src/f4.mjs", BLOCK, {
    projectDir: dirGov,
    stderrIncludes: ["GUARD-EL01-STAGE0-EXCEEDED"],
  });
  // Subagent carrier env admits the same write
  const subRes = spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ tool_name: "Edit", tool_input: { file_path: "src/f4.mjs", old_string: "a", new_string: "b" } }),
    encoding: "utf8",
    env: { ...process.env, CLAUDE_PROJECT_DIR: dir, PIPELINE_SUBAGENT_CALL: "1" },
  });
  if (subRes.status !== ALLOW) {
    failures.push(`TP-12b: expected subagent carrier ALLOW, got ${subRes.status}`);
  } else {
    pass++;
    console.log("PASS  TP-12b ALLOW: authenticated PIPELINE_SUBAGENT_CALL=1 bypasses Elephant tripwire");
  }
  // >60 lines Write in a fresh low-risk repo -> exceeds Stage-0 60-line bound
  const dirLines = freshGovernedDir("stage0-lines");
  writeJson(join(dirLines, "project", "pipeline-state.json"), stateWithFeature({
    specPath: "specs/phx-example/spec.md",
    planPath: "specs/phx-example/prd_example.md",
    viaContinuity: true,
  }));
  writeText(join(dirLines, "specs", "phx-example", "spec.md"), SPEC_LOW);
  const bigRes = spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ tool_name: "Write", tool_input: { file_path: "src/big.mjs", content: Array.from({ length: 65 }, (_, i) => `export const v${i} = ${i};`).join("\n") } }),
    encoding: "utf8",
    env: { ...process.env, CLAUDE_PROJECT_DIR: dirLines },
  });
  if (bigRes.status !== BLOCK || !(bigRes.stderr ?? "").includes("GUARD-EL01-STAGE0-EXCEEDED")) {
    failures.push(`TP-12c: expected >60-line Write BLOCK, got ${bigRes.status}: ${bigRes.stderr}`);
  } else {
    pass++;
    console.log("PASS  TP-12c BLOCK: >60-line Write in low-risk feature exceeds Stage-0");
  }
  // Nested git clone inside scratch/ is NOT exempt as plain scratch/
  const nestedClone = join(dirLines, "scratch", "agent-out", "slice1", "clone");
  mkdirSync(nestedClone, { recursive: true });
  spawnSync("git", ["init", "-q"], { cwd: nestedClone, encoding: "utf8" });
  writeText(join(nestedClone, "src", "c1.mjs"), "export const x1 = 1;\n");
  writeText(join(nestedClone, "src", "c2.mjs"), "export const x2 = 2;\n");
  writeText(join(nestedClone, "src", "c3.mjs"), "export const x3 = 3;\n");
  check("TP-12d BLOCK: nested git clone under scratch/ enforces Stage-0 file limit", "Write", "scratch/agent-out/slice1/clone/src/c4.mjs", BLOCK, {
    projectDir: dirLines,
    stderrIncludes: ["GUARD-EL01-STAGE0-EXCEEDED", "nested checkout"],
  });
  // Absolute path in PIPELINE_APPLY_PATCH_PATHS deduplicates with relative target and exempts project/resume-hint.json
  const dirDedup = freshGovernedDir("stage0-dedup");
  writeJson(join(dirDedup, "project", "pipeline-state.json"), stateWithFeature({
    specPath: "specs/phx-example/spec.md",
    planPath: "specs/phx-example/prd_example.md",
    viaContinuity: true,
  }));
  writeText(join(dirDedup, "specs", "phx-example", "spec.md"), SPEC_LOW);
  writeText(join(dirDedup, "project", "resume-hint.json"), Array.from({ length: 45 }, (_, i) => `{"line":${i}}`).join("\n"));
  writeText(join(dirDedup, "evidence", "dispatch-route-slice-domain.json"), '{"route":"codex"}\n');
  const absTarget = join(dirDedup, "tests", "domain", "shopping.test.mjs");
  const dedupAllow = spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ tool_name: "Edit", tool_input: { file_path: absTarget } }),
    encoding: "utf8",
    env: {
      ...process.env,
      CLAUDE_PROJECT_DIR: dirDedup,
      PIPELINE_APPLY_PATCH_PATHS: JSON.stringify([absTarget]),
      PIPELINE_APPLY_PATCH_LINES: "40",
    },
  });
  if (dedupAllow.status !== ALLOW) {
    failures.push(`TP-12e1: expected 40-line patch with untracked project/resume-hint.json to ALLOW, got ${dedupAllow.status}: ${dedupAllow.stderr}`);
  } else {
    pass++;
    console.log("PASS  TP-12e1 ALLOW: untracked project/resume-hint.json and evidence/ do not inflate Stage-0 line count");
  }
  const dedupBlock = spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ tool_name: "Edit", tool_input: { file_path: absTarget } }),
    encoding: "utf8",
    env: {
      ...process.env,
      CLAUDE_PROJECT_DIR: dirDedup,
      PIPELINE_APPLY_PATCH_PATHS: JSON.stringify([absTarget]),
      PIPELINE_APPLY_PATCH_LINES: "65",
    },
  });
  if (dedupBlock.status !== BLOCK || !(dedupBlock.stderr ?? "").includes("1 non-exempt file(s) (tests/domain/shopping.test.mjs), 65 changed line(s)")) {
    failures.push(`TP-12e2: expected deduplicated 1 non-exempt file and 65 lines, got ${dedupBlock.status}: ${dedupBlock.stderr}`);
  } else if (!(dedupBlock.stderr ?? "").includes(`File: ${absTarget}`)
    || !(dedupBlock.stderr ?? "").includes(`Current edit: ${absTarget}`)
    || !(dedupBlock.stderr ?? "").includes("Measured Stage-0 footprint:")
    || !(dedupBlock.stderr ?? "").includes("Accumulated uncommitted Stage-0 footprint (including this edit):")) {
    failures.push(`TP-12e2-G4: expected separated Current edit and Accumulated uncommitted Stage-0 footprint lines, got: ${dedupBlock.stderr}`);
  } else {
    pass++;
    console.log("PASS  TP-12e2 BLOCK: absolute PIPELINE_APPLY_PATCH_PATHS deduplicates cleanly to 1 relative path");
  }
}

// ---- TP-13: C43 Claude Code host subagent payload (`agent_id` / `agent_type` without `/subagents/` transcript) ----
{
  const dirClaude = freshGovernedDir("tp13-claude-subagent");
  writeText(join(dirClaude, "specs/feat-1/spec.md"), SPEC_LOW);
  writeJson(join(dirClaude, ".claude/pipeline-state.json"), stateWithFeature({ specPath: "specs/feat-1/spec.md", planPath: "specs/feat-1/prd.md", viaContinuity: true }));
  const largeContent = Array.from({ length: 105 }, (_, i) => `export const line${i} = ${i};`).join("\n") + "\n";
  const baseEnv = { ...process.env, CLAUDE_PROJECT_DIR: dirClaude };
  delete baseEnv.PIPELINE_SUBAGENT_CALL;

  const claudeChild = spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({
      tool_name: "Write",
      agent_id: "agent-claude-child-01",
      agent_type: "pipeline-core:goldfish-implementor",
      transcript_path: "/tmp/claude-session-main.jsonl",
      tool_input: { file_path: "tests/features/shopping.test.mjs", content: largeContent },
    }),
    encoding: "utf8",
    env: baseEnv,
  });
  if (claudeChild.status !== ALLOW) {
    failures.push(`TP-13a: expected Claude subagent (agent_id/agent_type, no /subagents/ transcript) to ALLOW, got ${claudeChild.status}: ${claudeChild.stderr}`);
  } else {
    pass++;
    console.log("PASS  TP-13a ALLOW: Claude host subagent with agent_id/agent_type admitted without /subagents/ transcript path");
  }

  const unboundCodex = spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({
      tool_name: "Write",
      agent_id: "agent-codex-unbound-01",
      agent_type: "worker",
      tool_input: { file_path: "tests/features/shopping.test.mjs", content: largeContent },
    }),
    encoding: "utf8",
    env: { ...baseEnv, PIPELINE_SUBAGENT_CALL: "0" },
  });
  if (unboundCodex.status !== BLOCK || !(unboundCodex.stderr ?? "").includes("GUARD-EL01-STAGE0-EXCEEDED")) {
    failures.push(`TP-13b: expected PIPELINE_SUBAGENT_CALL=0 (unbound Codex worker) to BLOCK, got ${unboundCodex.status}: ${unboundCodex.stderr}`);
  } else {
    pass++;
    console.log("PASS  TP-13b BLOCK: explicit PIPELINE_SUBAGENT_CALL=0 still blocks unbound worker despite agent_id");
  }

  const orchestrator = spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({
      tool_name: "Write",
      transcript_path: "/tmp/claude-session-main.jsonl",
      tool_input: { file_path: "tests/features/shopping.test.mjs", content: largeContent },
    }),
    encoding: "utf8",
    env: baseEnv,
  });
  if (orchestrator.status !== BLOCK || !(orchestrator.stderr ?? "").includes("GUARD-EL01-STAGE0-EXCEEDED")) {
    failures.push(`TP-13c: expected orchestrator (no agent_id/agent_type) to BLOCK on 105-line write, got ${orchestrator.status}: ${orchestrator.stderr}`);
  } else {
    pass++;
    console.log("PASS  TP-13c BLOCK: parent orchestrator without agent_id/agent_type still blocked on >60-line write");
  }
}

// ---- TP-14 (C89-3): untracked node_modules/ ignored in Stage-0 footprint, while direct writes & tracked node_modules/ stay counted ----
{
  const dirNm = freshGovernedDir("c89-3-node-modules");
  writeJson(join(dirNm, "project", "pipeline-state.json"), stateWithFeature({
    specPath: "specs/phx-example/spec.md",
    planPath: "specs/phx-example/prd_example.md",
    viaContinuity: true,
  }));
  writeText(join(dirNm, "specs", "phx-example", "spec.md"), SPEC_LOW);
  for (let i = 0; i < 10; i++) {
    writeText(join(dirNm, "node_modules", "pkg", `mod-${i}.js`), `export const m${i} = ${i};\n`.repeat(10));
  }
  const smallEdit = spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({
      tool_name: "Edit",
      tool_input: {
        file_path: "src/app.mjs",
        old_string: "export const a = 1;",
        new_string: "export const a = 1;\nexport const b = 2;\nexport const c = 3;\nexport const d = 4;\nexport const e = 5;",
      },
    }),
    encoding: "utf8",
    env: { ...process.env, CLAUDE_PROJECT_DIR: dirNm },
  });
  if (smallEdit.status !== ALLOW) {
    failures.push(`C89-3a: expected 1-file/5-line Edit to src/app.mjs with 10 untracked node_modules files to ALLOW, got ${smallEdit.status}: ${smallEdit.stderr}`);
  } else {
    pass++;
    console.log("PASS  C89-3a ALLOW: 10 untracked node_modules/pkg/ files do not block small Stage-0 Edit to src/app.mjs");
  }

  const directLargeNm = spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({
      tool_name: "Write",
      tool_input: {
        file_path: "node_modules/pkg/evil.js",
        content: Array.from({ length: 65 }, (_, i) => `export const e${i} = ${i};`).join("\n"),
      },
    }),
    encoding: "utf8",
    env: { ...process.env, CLAUDE_PROJECT_DIR: dirNm },
  });
  if (directLargeNm.status !== BLOCK || !(directLargeNm.stderr ?? "").includes("GUARD-EL01-STAGE0-EXCEEDED") || !(directLargeNm.stderr ?? "").includes("node_modules/pkg/evil.js")) {
    failures.push(`C89-3b: expected direct >60-line Write to node_modules/pkg/evil.js to BLOCK, got ${directLargeNm.status}: ${directLargeNm.stderr}`);
  } else {
    pass++;
    console.log("PASS  C89-3b BLOCK: direct Write targeting node_modules/pkg/evil.js is still counted/blocked");
  }

  writeText(join(dirNm, "src", "p1.mjs"), "export const p1 = 1;\n");
  writeText(join(dirNm, "src", "p2.mjs"), "export const p2 = 2;\n");
  writeText(join(dirNm, "src", "p3.mjs"), "export const p3 = 3;\n");
  check("C89-3c BLOCK: direct Write targeting node_modules/pkg/evil.js as 4th file is counted/blocked", "Write", "node_modules/pkg/evil.js", BLOCK, {
    projectDir: dirNm,
    stderrIncludes: ["GUARD-EL01-STAGE0-EXCEEDED", "node_modules/pkg/evil.js"],
  });
  check("C89-3d BLOCK: 4 real product files still blocked when untracked node_modules present", "Edit", "src/p4.mjs", BLOCK, {
    projectDir: dirNm,
    stderrIncludes: ["GUARD-EL01-STAGE0-EXCEEDED"],
  });

  const dirTrackedNm = freshGovernedDir("c89-3-tracked-nm");
  writeJson(join(dirTrackedNm, "project", "pipeline-state.json"), stateWithFeature({
    specPath: "specs/phx-example/spec.md",
    planPath: "specs/phx-example/prd_example.md",
    viaContinuity: true,
  }));
  writeText(join(dirTrackedNm, "specs", "phx-example", "spec.md"), SPEC_LOW);
  writeText(join(dirTrackedNm, "node_modules", "pkg", "tracked.js"), "export const t = 1;\n");
  spawnSync("git", ["config", "user.name", "Fixture"], { cwd: dirTrackedNm, encoding: "utf8" });
  spawnSync("git", ["config", "user.email", "fixture@example.invalid"], { cwd: dirTrackedNm, encoding: "utf8" });
  spawnSync("git", ["add", "node_modules/pkg/tracked.js"], { cwd: dirTrackedNm, encoding: "utf8" });
  spawnSync("git", ["commit", "-q", "-m", "track node_modules file"], { cwd: dirTrackedNm, encoding: "utf8" });
  writeText(join(dirTrackedNm, "node_modules", "pkg", "tracked.js"), "export const t = 2;\n");
  writeText(join(dirTrackedNm, "src", "r1.mjs"), "export const r1 = 1;\n");
  writeText(join(dirTrackedNm, "src", "r2.mjs"), "export const r2 = 2;\n");
  check("C89-3e BLOCK: tracked modified node_modules/pkg/tracked.js stays counted in Stage-0 footprint", "Edit", "src/r3.mjs", BLOCK, {
    projectDir: dirTrackedNm,
    stderrIncludes: ["GUARD-EL01-STAGE0-EXCEEDED", "node_modules/pkg/tracked.js"],
  });
}

// ---- Cleanup (restore) -----------------------------------------------------------------
for (const dir of ALL_DIRS) {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    /* temp cleanup is best-effort */
  }
}

// ---- Summary -----------------------------------------------------------------------------
const total = pass + failures.length;
console.log(`\n${pass}/${total} cases passed.`);
if (failures.length > 0) {
  console.log("Failures:");
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
process.exit(0);
