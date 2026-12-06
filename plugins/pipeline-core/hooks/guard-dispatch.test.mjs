#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * guard-dispatch.mjs — hook-level suite.
 *
 * The unit-level rules live in ../lib/dispatch-policy.test.mjs. These cases prove the hook
 * around them: that it reads the real tool-input shape, that it blocks rather than warns,
 * and that it fails open on everything it cannot parse.
 *
 * GD8/GD9 read the real shipped templates rather than a hand-written stand-in, for the same
 * reason as dispatch-policy.test.mjs DP11/DP12: a hand-written fixture is what let the F1
 * adjacency bug ship green while every real template-built dispatch was refused.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir, devNull } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  ADVISOR_PROHIBITION_AUDIT_SCHEMA,
  ADVISOR_PROHIBITION_DENIAL_CODE,
  ADVISOR_PROHIBITION_LINE,
  advisorProhibitionDisposition,
  persistAdvisorProhibitionAudit,
  persistPendingAdvisorProhibitionBindings,
  prepareAdvisorProhibitionBindings,
  resolvePendingAdvisorProhibitionBinding,
} from "../lib/advisor-prohibition-binding.mjs";
import { evaluateAdvisorProhibitionGuard } from "./guard-advisor-prohibition.mjs";
import { guardIdsReaching } from "./pretool-guard-table.mjs";
import { registerTestCaseCompletion } from "../lib/test-case-completion.mjs";
import { recordConsentGiven } from "../lib/onboarding-consent-marker.mjs";
import { observeGovernanceScope } from "../lib/governance-scope.mjs";
import { resolveGovernedItemQueue } from "../lib/native-goldfish-host-state.mjs";
import { NATIVE_GOLDFISH_HOST_DIRECTIVE, parseNativeGoldfishBriefing } from "../lib/native-goldfish-host-return.mjs";
import { nativeContractFixtureParent, prepareApprovedItemCourseFixture } from "../lib/test-item-approved-course-fixture.mjs";
import { runDispatchBriefing } from "../scripts/dispatch-briefing.mjs";
import { snapshotPhysicalPluginRoot } from "../lib/public-core-observation.mjs";
import * as criticRef from "../lib/briefing-file-reference.mjs";

// NOTE, deliberately absent: no module-scope `import { extractWorkflowDispatches } from
// "./guard-dispatch.mjs"` here. That shape was tried and removed (NVA-B-GD16HARDEN-1): if the
// entrypoint gate ever regressed to executing the hook body on import (reading stdin, calling
// process.exit), such an import would silently terminate the whole test process during module
// evaluation, before a single `check(...)` call ran -- and under `node --test`, a file with no
// `test()` calls that exits 0 is reported as ONE PASSING TEST, with none of GD1-GD19's own
// checks having run. That is the exact silent-disarm shape this hook package exists to catch,
// reproduced inside the guard's own suite. GD16 below instead spawns a CHILD process to import
// the module and call the function, so a regression of that shape makes GD16 fail loudly
// (missing success marker) rather than silently vanish the whole file's coverage.
const GUARD = fileURLToPath(new URL("./guard-dispatch.mjs", import.meta.url));
const ADVISOR_GUARD = fileURLToPath(new URL("./guard-advisor-prohibition.mjs", import.meta.url));
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", ".."); mkdirSync(join(repoRoot, "scratch"), { recursive: true }); // a fresh checkout has no scratch/
const bindingRepo = mkdtempSync(join(repoRoot, "scratch", "guard-dispatch-binding-"));
execFileSync("git", ["init", "-q"], { cwd: bindingRepo });
mkdirSync(join(bindingRepo, ".claude"), { recursive: true });
recordConsentGiven({ rootDir: bindingRepo });
// The fixture is an ENROLLED project that says so explicitly: it carries the project authority files the production
// resolver reads (resolveProjectAuthorityPaths) with no active feature and no slice queue, i.e. enrolled but NOT item
// governed. Consent alone is not enough: without these two files the resolver finds no authority and refuses every
// productive Goldfish dispatch SQ-AUTHORITY-UNAVAILABLE before the briefing is even judged (GD4 never reached
// DISPATCH-INCOMPLETE-BRIEFING and GD9 was refused as a governed-item failure). Same shape as itemBackgroundRepo(false).
writeFileSync(join(bindingRepo, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\n");
writeFileSync(join(bindingRepo, ".claude", "pipeline-state.json"), JSON.stringify({ schema: "pipeline.state.v0" }));
assert.equal(observeGovernanceScope({ rootDir: bindingRepo }).requiresEnforcement, true,
  "guard fixture must be admitted through canonical governance enrollment");
assert.equal(resolveGovernedItemQueue({ root: bindingRepo }).status, "not-applicable",
  "the shared guard fixture must be enrolled but not item-governed, or GD4/GD9 would test the governed-admission branch instead");
process.once("exit", () => rmSync(bindingRepo, { recursive: true, force: true }));

// `modelId`/`effort` default to the Design-tier values this helper always used. A Critic dispatch that selects Opus is
// admitted only with an MP-07 batch scope AND a critical-architecture/security rationale (dispatch-policy), so a case that
// fills the Critic template overrides these with the implement-tier model rather than inventing a rationale line.
function filledTemplateBody(relativePath, { modelId = "claude-opus-5", effort = "max" } = {}) {
  const raw = readFileSync(join(repoRoot, relativePath), "utf8");
  const marker = "COPY EVERYTHING BELOW THIS LINE\n-->";
  const markerIndex = raw.indexOf(marker);
  assert.ok(markerIndex >= 0, `${relativePath}: copy marker not found -- template shape changed`);
  let body = raw.slice(markerIndex + marker.length);
  body = body.replace(/\{\{MODEL_ID\}\}/g, modelId);
  body = body.replace(/\{\{EFFORT\}\}/g, effort);
  body = body.replace(/\{\{MODEL_EFFORT[^{}]*\}\}/g, "claude-sonnet-5 / medium");
  body = body.replace(/\{\{TOOL_BUDGET[^{}]*\}\}/g, "≤24 tool uses");
  body = body.replace(/\{\{[^{}]*\}\}/g, "FILLED");
  return body;
}

const cases = [];
function register(name, run) {
  const id = `GD${String(cases.length + 1).padStart(2, "0")}`;
  cases.push({ id, name, run });
}
function run(payload, projectDir = bindingRepo) {
  const res = spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify(payload), encoding: "utf8", env: { ...process.env, CLAUDE_PROJECT_DIR: projectDir },
  });
  return { code: res.status, stderr: res.stderr ?? "" };
}
function check(id, payload, expectExit, { stderrIncludes, projectDir } = {}) {
  register(id, () => {
    const { code, stderr } = run(payload, projectDir);
    assert.equal(code, expectExit, `exit ${code} (expected ${expectExit}) -- ${stderr.trim().slice(0, 200)}`);
    for (const needle of [].concat(stderrIncludes ?? [])) assert.ok(stderr.includes(needle), `stderr missing "${needle}"`);
  });
}
function manualCheck(id, fn) {
  register(id, fn);
}

const BLOCK = 2, ALLOW = 0;

const CLEAN_CRITIC = [
  "Independent Critic review. Build your own input from the references below.",
  "DIFF RANGE: 754b32b..1568fe3",
  "SPEC: specs/sprint-nova-epic/spec.md",
  "GUARDRAILS: guardrails/global.md",
  "EVIDENCE ARTIFACTS: evidence/verify-latest.json",
  "TASK FRAME: risk class high; Ruleset-SHA: 0f38b425; Model: claude-opus-5.",
  "- **Tool budget (hard cap, first-class field):** ≤24 tool uses.",
].join("\n");
function nativeCodexWorkerPrompt(extra = {}) {
  const binding = { schema: "pipeline.native-goldfish-host-briefing.v2", dispatchId: "GD-CODEX-WORKER",
    candidateCommit: "a".repeat(40), candidateTree: "b".repeat(40), runner: "codex",
    role: "pipeline-core:goldfish-implementor", nativeAgentType: "worker", model: "gpt-6-luna", effort: "high",
    rulesetSha: "c".repeat(64), allowedPaths: ["src/change.mjs"],
    criticDecision: { schema: "pipeline.critic-required-decision.v1",
      trigger: { schema: "pipeline.critic-trigger-input.v1", rigorLevel: 1, riskClass: "medium", riskFlag: false,
        diff: { mechanical: false, architecture: true, guardrails: false, security: false } }, appliedRow: "T1" }, ...extra };
  return `<!-- pipeline-native-goldfish-host-commit:v2\n${JSON.stringify(binding)}\n-->\nNATIVE HOST-COMMIT RULE: Do not run git add, git commit, or write a dispatch-record; return the exact JSON contract below and leave all changes uncommitted for the host.`;
}

// GD1 -- the failure this hook exists for, at the hook boundary.
check("GD1 block  a Critic dispatch carrying a claims list", {
  tool_name: "Task",
  tool_input: { subagent_type: "pipeline-core:critic", model: "sonnet", prompt: `${CLEAN_CRITIC}\n\nWHAT THE CHANGE CLAIMS (verify each):\n 1. x` },
}, BLOCK, { stderrIncludes: ["DISPATCH-CONTAMINATION-CLAIMS-LIST", "templates/prompts/critic-review.md"] });

check("GD2 allow  a references-only Critic dispatch", {
  tool_use_id: "gd2",
  tool_name: "Task",
  tool_input: { subagent_type: "pipeline-core:critic", model: "sonnet", prompt: CLEAN_CRITIC },
}, ALLOW);

// C23 (draft ADR "a project's pipeline.user.yaml owns its routing", decisions 5 and 6, AC-108): a Claude Agent call may carry the configured
// `effort` next to `model`. It is admitted; an effort the configuration does not name for the duty is a warning, never a refusal; the
// requirement that a dispatch names its model stays.
check("GD2-C23a allow  a Critic dispatch that carries an effort next to its model", {
  tool_use_id: "gd2-c23a",
  tool_name: "Task",
  tool_input: { subagent_type: "pipeline-core:critic", model: "sonnet", effort: "high", prompt: CLEAN_CRITIC },
}, ALLOW);
check("GD2-C23b allow  an effort the configuration does not name for the duty only warns", {
  tool_use_id: "gd2-c23b",
  tool_name: "Task",
  tool_input: { subagent_type: "pipeline-core:critic", model: "sonnet", effort: "low", prompt: CLEAN_CRITIC },
}, ALLOW, { stderrIncludes: ["DISPATCH-EFFORT-DUTY-MISMATCH"] });
check("GD2-C23c block  a dispatch that names an effort but no model still inherits the session model", {
  tool_use_id: "gd2-c23c",
  tool_name: "Task",
  tool_input: { subagent_type: "pipeline-core:critic", effort: "max", prompt: CLEAN_CRITIC },
}, BLOCK, { stderrIncludes: ["DISPATCH-MODEL-MISSING"] });

const prohibitedToolUseId = "gd2-advisor-prohibited";
check("GD2a allow and bind a policy-clean Critic dispatch carrying the exact Advisor prohibition", {
  tool_use_id: prohibitedToolUseId,
  tool_name: "Task",
  tool_input: { subagent_type: "pipeline-core:critic", model: "sonnet", prompt: `${CLEAN_CRITIC}\n- ${ADVISOR_PROHIBITION_LINE} (MP-26)` },
}, ALLOW);
manualCheck("GD2b the pre-launch carrier contains only the exact role, disposition and prompt digest", () => {
  const key = createHash("sha256").update(prohibitedToolUseId).digest("hex");
  const path = join(bindingRepo, ".git", "agent-pipeline", "advisor-prohibition", "pending", `${key}.json`);
  const problems = [];
  if (!existsSync(path)) problems.push("binding record is absent");
  else {
    const value = JSON.parse(readFileSync(path, "utf8"));
    if (value.toolUseIdSha256 !== key) problems.push("parent tool-use digest mismatch");
    if (JSON.stringify(value.bindings.map(({ agentType, disposition }) => [agentType, disposition])) !== JSON.stringify([["critic", "prohibited"]])) {
      problems.push("role/disposition binding mismatch");
    }
    if (!/^[a-f0-9]{64}$/u.test(value.bindings[0]?.promptSha256 ?? "")) problems.push("prompt digest missing");
    if (JSON.stringify(value).includes(ADVISOR_PROHIBITION_LINE)) problems.push("raw prompt escaped into the private carrier");
  }
  assert.deepEqual(problems, []);
});

check("GD2c block a prohibition-bearing child whose parent tool-use id is absent", {
  tool_name: "Task",
  tool_input: { subagent_type: "pipeline-core:critic", model: "sonnet", prompt: `${CLEAN_CRITIC}\n- ${ADVISOR_PROHIBITION_LINE} (MP-26)` },
}, BLOCK, { stderrIncludes: ["APB-PARENT-TOOL-USE-ID-MISSING"] });

check("GD2d block a same-role Workflow batch whose mixed Advisor dispositions cannot map to exact children", {
  tool_use_id: "gd2d",
  tool_name: "Workflow",
  tool_input: { script: `
    agent({ agentType: 'pipeline-core:critic', prompt: \`${CLEAN_CRITIC}\n- ${ADVISOR_PROHIBITION_LINE} (MP-26)\` })
    agent({ agentType: 'pipeline-core:critic', prompt: \`${CLEAN_CRITIC}\` })
  ` },
}, BLOCK, { stderrIncludes: ["APB-DISPATCH-IDENTITY-AMBIGUOUS"] });

manualCheck("GD2e only the exact canonical MP-26 line creates a prohibition", () => {
  const prohibited = `### 4. Forbidden\n- ${ADVISOR_PROHIBITION_LINE} (MP-26)\n`;
  assert.equal(advisorProhibitionDisposition(prohibited).disposition, "prohibited");
  assert.equal(advisorProhibitionDisposition("- Please do not use the Advisor.\n").disposition, "unrestricted");
  assert.equal(advisorProhibitionDisposition(`Narrative: ${ADVISOR_PROHIBITION_LINE}\n`).disposition, "unrestricted");
  assert.equal(advisorProhibitionDisposition(`${prohibited}- ${ADVISOR_PROHIBITION_LINE}\n`).code, "APB-PROHIBITION-AMBIGUOUS");
});

manualCheck("GD2f the portable binding preserves a prohibited child and an unrestricted sibling", () => {
  const prepared = prepareAdvisorProhibitionBindings([
    { subagentType: "pipeline-core:critic", prompt: `- ${ADVISOR_PROHIBITION_LINE}` },
    { subagentType: "pipeline-core:goldfish-deep", prompt: "ordinary child" },
  ]);
  assert.equal(prepared.status, "prepared");
  assert.deepEqual(prepared.bindings.map(({ agentType, disposition }) => [agentType, disposition]), [
    ["critic", "prohibited"], ["goldfish-deep", "unrestricted"],
  ]);
  assert.equal(prepareAdvisorProhibitionBindings([
    { subagentType: "critic", prompt: `- ${ADVISOR_PROHIBITION_LINE}` },
    { subagentType: "critic", prompt: "ordinary child" },
  ]).code, "APB-DISPATCH-IDENTITY-AMBIGUOUS");
});

manualCheck("GD2g the private carrier resolves only the exact parent and role", () => {
  const root = mkdtempSync(join(tmpdir(), "advisor-prohibition-binding-"));
  try {
    const prepared = prepareAdvisorProhibitionBindings([
      { subagentType: "critic", prompt: `- ${ADVISOR_PROHIBITION_LINE}` },
      { subagentType: "goldfish-deep", prompt: "ordinary child" },
    ]);
    assert.equal(persistPendingAdvisorProhibitionBindings({ commonDir: root, toolUseId: "parent-1", bindings: prepared.bindings }).status, "prepared");
    assert.equal(resolvePendingAdvisorProhibitionBinding({ commonDir: root, toolUseId: "parent-1", agentType: "pipeline-core:critic" }).binding.disposition, "prohibited");
    assert.equal(resolvePendingAdvisorProhibitionBinding({ commonDir: root, toolUseId: "parent-1", agentType: "goldfish-deep" }).binding.disposition, "unrestricted");
    assert.equal(resolvePendingAdvisorProhibitionBinding({ commonDir: root, toolUseId: "other", agentType: "critic" }).status, "not-bound");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

manualCheck("GD2h a private denial audit is content-free and digest-bound", () => {
  const root = mkdtempSync(join(tmpdir(), "advisor-prohibition-audit-"));
  try {
    const result = persistAdvisorProhibitionAudit({
      commonDir: root, agentId: "child-secret-identity", agentType: "pipeline-core:critic",
      parentToolUseId: "parent-secret-identity", callToolUseId: "call-secret-identity",
      promptSha256: "a".repeat(64), occurredAt: "2026-09-12T12:00:00.000Z",
    });
    assert.equal(result.status, "recorded");
    assert.doesNotMatch(readFileSync(result.path, "utf8"), /secret-identity/u);
    assert.equal(result.record.schema, ADVISOR_PROHIBITION_AUDIT_SCHEMA);
    assert.equal(result.record.code, ADVISOR_PROHIBITION_DENIAL_CODE);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// Host built-in agent types (Explore/Plan/general-purpose) must not be refused by the Advisor binding.
// QG-04 justification: writeCapableCarrierAdmission (guard-dispatch.mjs) deliberately admits only the shipped pipeline-core
// read-only roles, Codex explorer, a DIRECT-transport Explore and the pipeline-core goldfish roles; GD72/GD73 (W7 B-i/B-ii)
// pin that a Plan dispatch is refused with DISPATCH-WRITE-CARRIER-REQUIRED. Plan and general-purpose can write, so the old
// allow expectation was stale: they now expect the refusal; Explore (direct call) stays ALLOW, the property this case proves.
for (const builtIn of ["Explore", "Plan", "general-purpose"]) {
  const admitted = builtIn === "Explore";
  check(`GD2i ${admitted ? "allow" : "block"} a ${builtIn} dispatch without a prohibition line (exact live tool_input shape)`, {
    tool_use_id: `gd2i-${builtIn}`,
    tool_name: "Agent",
    tool_input: { subagent_type: builtIn, model: "sonnet", description: "read-only research", prompt: "Read the repository and report where X is defined." },
  }, admitted ? ALLOW : BLOCK, admitted ? {} : { stderrIncludes: ["DISPATCH-WRITE-CARRIER-REQUIRED", `"${builtIn}" is not a shipped Pipeline role`, "pipeline-core:critic, readiness-reviewer, plan-verifier or consult-advisor"] });
}
// C72 W2-P (C2): a hand-written delta readiness-reviewer briefing is a readiness dispatch, not a critic dispatch, and the refusal names its cause and its generator.
check("GD2j block a hand-written delta readiness-reviewer briefing, name it a readiness-reviewer dispatch and name the missing stamp", {
  tool_use_id: "gd2j-readiness",
  tool_name: "Agent",
  tool_input: { subagent_type: "pipeline-core:readiness-reviewer", model: "sonnet", description: "delta readiness review",
    prompt: "Delta readiness review after specs/x/review/design-review-1.receipt.json.\nRuleset-SHA: 0f38b425; Model: claude-sonnet-5; effort high." },
}, BLOCK, { stderrIncludes: ["this readiness-reviewer dispatch failed before launch", "prepare-dispatch.mjs design-review", "DBG-DESIGN-REVIEW-NOT-GENERATED", "no generator stamp line"] });
check("GD2i-prepare block a Plan dispatch and print the Antigravity prepare command in the repair", {
  tool_use_id: "gd2i-prepare",
  tool_name: "Agent",
  tool_input: { subagent_type: "Plan", model: "sonnet", description: "read-only research", prompt: "Read the repository and report where X is defined." },
}, BLOCK, { stderrIncludes: ["DISPATCH-WRITE-CARRIER-REQUIRED", "antigravity-native-dispatch-prepare.mjs prepare --root <repo> --request <file>"] });
// QG-04 justification: a Workflow agent() Explore has transport `workflow`, and the carrier policy admits Explore only over a
// direct call (guard-dispatch.mjs writeCapableCarrierAdmission); the direct-call Explore stays ALLOW in GD2i above.
check("GD2j block a batch of two Explore dispatches through a Workflow script (carrier policy: direct transport only)", {
  tool_use_id: "gd2j",
  tool_name: "Workflow",
  tool_input: { script: `
    agent({ agentType: 'Explore', prompt: 'Read a and report.' })
    agent({ agentType: 'Explore', prompt: 'Read b and report.' })
  ` },
  // QG-04: c1 renamed this case to "block" but left the expectation at ALLOW, so the check contradicted its own name.
}, BLOCK, { stderrIncludes: ["DISPATCH-WRITE-CARRIER-REQUIRED"] });

manualCheck("GD2k built-in role spellings bind case-preservingly when the prohibition line is present", () => {
  const root = mkdtempSync(join(tmpdir(), "advisor-prohibition-builtin-"));
  try {
    const prepared = prepareAdvisorProhibitionBindings([
      { subagentType: "Explore", prompt: `- ${ADVISOR_PROHIBITION_LINE} (MP-26)` },
      { subagentType: "pipeline-core:goldfish-implementor", prompt: "ordinary child" },
    ]);
    assert.equal(prepared.status, "prepared");
    assert.deepEqual(prepared.bindings.map(({ agentType, disposition }) => [agentType, disposition]), [
      ["Explore", "prohibited"], ["goldfish-implementor", "unrestricted"],
    ]);
    assert.equal(persistPendingAdvisorProhibitionBindings({ commonDir: root, toolUseId: "parent-b", bindings: prepared.bindings }).status, "prepared");
    assert.equal(resolvePendingAdvisorProhibitionBinding({ commonDir: root, toolUseId: "parent-b", agentType: "Explore" }).binding.disposition, "prohibited");
    assert.equal(resolvePendingAdvisorProhibitionBinding({ commonDir: root, toolUseId: "parent-b", agentType: "explore" }).status, "not-bound");
    const plan = prepareAdvisorProhibitionBindings([{ subagentType: "Plan", prompt: `${ADVISOR_PROHIBITION_LINE}` }]);
    assert.deepEqual(plan.bindings.map(({ agentType, disposition }) => [agentType, disposition]), [["Plan", "prohibited"]]);
    assert.equal(prepareAdvisorProhibitionBindings([
      { subagentType: "Explore", prompt: "a" }, { subagentType: "Explore", prompt: "b" },
    ]).code, "APB-NO-PROHIBITION");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

manualCheck("GD2l an unparseable role gets its own code naming the value", () => {
  for (const bad of ["", "  ", "bad role", "Exp\u0007lore", 42, undefined]) {
    const prepared = prepareAdvisorProhibitionBindings([{ subagentType: bad, prompt: `- ${ADVISOR_PROHIBITION_LINE}` }]);
    assert.equal(prepared.status, "rejected");
    assert.equal(prepared.code, "APB-ROLE-UNPARSEABLE");
    assert.doesNotMatch(prepared.message, /\u0007/u);
  }
  const long = prepareAdvisorProhibitionBindings([{ subagentType: `x y${"z".repeat(500)}`, prompt: `- ${ADVISOR_PROHIBITION_LINE}` }]);
  assert.ok(long.message.length < 300);
  assert.match(prepareAdvisorProhibitionBindings([{ subagentType: "bad role", prompt: `- ${ADVISOR_PROHIBITION_LINE}` }]).message, /"bad role"/u);
  // Without a prohibition line the same role is not this guard's business.
  assert.equal(prepareAdvisorProhibitionBindings([{ subagentType: "bad role", prompt: "x" }]).status, "not-applicable");
});

const advisorChild = {
  tool_name: "advisor", tool_use_id: "advisor-call-1", agent_id: "child-1",
  agent_type: "pipeline-core:critic", transcript_path: "/measured/session.jsonl",
  tool_input: { question: "PRIVATE QUESTION MUST NOT ESCAPE" },
};
manualCheck("GD2i an unbound child and an orchestrator are not blanket-blocked", () => {
  assert.equal(evaluateAdvisorProhibitionGuard({ tool_name: "advisor", tool_input: { question: "ordinary" } }).exitCode, 0);
  assert.equal(evaluateAdvisorProhibitionGuard(advisorChild, {
    resolveGitCommonDirFn: () => "/private/git-common",
    resolveParentDispatchToolUseIdFn: () => ({ status: "prepared", toolUseId: "parent-1" }),
    resolvePendingAdvisorProhibitionBindingFn: () => ({ status: "not-bound" }),
  }).exitCode, 0);
});

manualCheck("GD2j an exactly bound prohibited child is content-free audited and blocked", () => {
  let auditInput;
  const result = evaluateAdvisorProhibitionGuard(advisorChild, {
    resolveGitCommonDirFn: () => "/private/git-common",
    resolveParentDispatchToolUseIdFn: () => ({ status: "prepared", toolUseId: "parent-1" }),
    resolvePendingAdvisorProhibitionBindingFn: () => ({ status: "bound", binding: { disposition: "prohibited", promptSha256: "a".repeat(64) } }),
    persistAdvisorProhibitionAuditFn: (input) => { auditInput = input; return { status: "recorded" }; },
    nowFn: () => "2026-09-12T12:00:00.000Z",
  });
  assert.equal(result.exitCode, 2);
  assert.match(result.stderr, new RegExp(ADVISOR_PROHIBITION_DENIAL_CODE, "u"));
  assert.doesNotMatch(JSON.stringify(auditInput), /PRIVATE QUESTION/u);
});

manualCheck("GD2k audit failure remains blocked before a model call", () => {
  const result = evaluateAdvisorProhibitionGuard(advisorChild, {
    resolveGitCommonDirFn: () => "/private/git-common",
    resolveParentDispatchToolUseIdFn: () => ({ status: "prepared", toolUseId: "parent-1" }),
    resolvePendingAdvisorProhibitionBindingFn: () => ({ status: "bound", binding: { disposition: "prohibited", promptSha256: "a".repeat(64) } }),
    persistAdvisorProhibitionAuditFn: () => ({ status: "rejected", code: "APB-AUDIT-WRITE" }),
  });
  assert.equal(result.exitCode, 2);
  assert.match(result.stderr, /APB-AUDIT-WRITE/u);
});

manualCheck("GD2l the real Claude hook path resolves the dispatch carrier, denies, and emits a content-free audit", () => {
  const transcriptPath = join(bindingRepo, "session.jsonl");
  const metaDir = join(bindingRepo, "session", "subagents");
  mkdirSync(metaDir, { recursive: true });
  writeFileSync(transcriptPath, "");
  writeFileSync(join(metaDir, "agent-child-1.meta.json"), JSON.stringify({
    agentType: "pipeline-core:critic", description: "fixture", toolUseId: prohibitedToolUseId, spawnDepth: 1,
  }));
  const secret = "PRIVATE-ADVISOR-QUESTION-DO-NOT-PERSIST";
  const res = spawnSync(process.execPath, [ADVISOR_GUARD], {
    input: JSON.stringify({ ...advisorChild, transcript_path: transcriptPath, tool_input: { question: secret } }),
    encoding: "utf8",
    env: { ...process.env, CLAUDE_PROJECT_DIR: bindingRepo },
  });
  assert.equal(res.status, 2, res.stderr);
  assert.match(res.stderr, new RegExp(ADVISOR_PROHIBITION_DENIAL_CODE, "u"));
  const auditDir = join(bindingRepo, ".git", "agent-pipeline", "advisor-prohibition", "audit");
  const audits = readdirSync(auditDir).map((name) => readFileSync(join(auditDir, name), "utf8"));
  assert.equal(audits.length, 1);
  assert.doesNotMatch(audits[0], new RegExp(secret, "u"));
});

// GD3 -- the `subagentType` spelling, so a runner that uses camelCase is not a silent no-op.
check("GD3 block  the camelCase subagentType field is read too", {
  tool_name: "Agent",
  tool_input: { subagentType: "pipeline-core:critic", model: "sonnet", prompt: `${CLEAN_CRITIC}\n\nADVERSARIAL FOCUS: look here.` },
}, BLOCK, { stderrIncludes: ["DISPATCH-CONTAMINATION-HUNT-LIST"] });

check("GD4 block  an incomplete Goldfish briefing", {
  tool_name: "Task",
  tool_input: { subagent_type: "pipeline-core:goldfish-implementor", model: "sonnet", prompt: "Please fix the thing. Model: claude-sonnet-5." },
}, BLOCK, { stderrIncludes: ["DBG-GENERATED-BRIEFING-REQUIRED"] });
// QG-04 justification (PO decision D185, 2026-10-29: the guard order stays, the tests follow): a Goldfish briefing assembled by
// hand is refused DBG-GENERATED-BRIEFING-REQUIRED before its completeness is judged, so GD4 pins that refusal; the
// DISPATCH-INCOMPLETE-BRIEFING code with its missing-field list stays pinned in lib/dispatch-policy.test.mjs.

// GD5 -- roles with no template contract are not this hook's business.
// QG-04 justification: general-purpose can write and is refused by the carrier policy (GD72/GD73 pin it for Plan). This case
// proves "a role with no template contract is not this hook's business", so its fixture swaps to a carrier-admitted
// read-only type (a direct Explore) instead of flipping the expectation; the refusal of general-purpose is pinned in GD2i.
check("GD5 allow  an unrelated subagent type", {
  tool_name: "Task",
  tool_input: { subagent_type: "Explore", model: "sonnet", prompt: "find where X is defined" },
}, ALLOW);

// GD6/GD7 -- fail-open. A guard that cannot read its input has no opinion, and a broken
// hook must never become a work stoppage.
check("GD6 allow  a payload with no tool_input", { tool_name: "Task" }, ALLOW);
check("GD7 allow  a dispatch with no subagent type", { tool_input: { prompt: "anything" } }, ALLOW);

// GD8/GD9 -- the real templates, filled, must be dispatchable at the hook boundary too.
check("GD8 the real critic-review.md template, filled, is dispatchable", {
  tool_use_id: "gd8",
  tool_name: "Task",
  // Mirrors dispatch-policy.test.mjs DP11: a filled Critic template at the implement-tier model needs no Opus rationale.
  tool_input: { subagent_type: "pipeline-core:critic", model: "sonnet", prompt: filledTemplateBody("templates/prompts/critic-review.md", { modelId: "claude-sonnet-5", effort: "max" }) },
}, ALLOW);

// QG-04 justification (D185): the template filled BY HAND is no longer dispatchable -- the briefing generator is the only
// admitted route -- so the case that proved "the real template is dispatchable" now pins the refusal of the hand-filled one.
// The positive case, a generator-built briefing admitted at this boundary, is pinned by the generated-briefing cases below.
check("GD9 block  the real goldfish-task.md template, filled by hand, is refused: the briefing must come from the generator", {
  tool_use_id: "gd9",
  tool_name: "Task",
  tool_input: { subagent_type: "pipeline-core:goldfish-implementor", model: "sonnet", prompt: filledTemplateBody("templates/prompts/goldfish-task.md") },
}, BLOCK, { stderrIncludes: ["DBG-GENERATED-BRIEFING-REQUIRED"] });

// GD10/GD11 -- Workflow-tool awareness (backlog 2026-08-18-guard-dispatch-has-no-workflow-tool-awareness):
// an `agent()` call embedded in a Workflow `script` string is checked the same way a direct
// Task/Agent dispatch is, without needing a discrete subagent_type/prompt tool_input field.
const WORKFLOW_SCRIPT_CONTAMINATED = `
async function main() {
  const result = await agent({
    agentType: 'pipeline-core:critic',
    prompt: \`${CLEAN_CRITIC}\n\nWHAT THE CHANGE CLAIMS (verify each):\n 1. x\`,
    isolation: 'worktree',
  });
  return result;
}
`;
check("GD10 block  a Workflow-embedded agent() call carrying a claims list", {
  tool_name: "Workflow",
  tool_input: { script: WORKFLOW_SCRIPT_CONTAMINATED },
}, BLOCK, { stderrIncludes: ["DISPATCH-CONTAMINATION-CLAIMS-LIST", "templates/prompts/critic-review.md"] });

const WORKFLOW_SCRIPT_CLEAN = `
async function main() {
  const result = await agent({
    agentType: 'pipeline-core:critic',
    prompt: \`${CLEAN_CRITIC}\`,
    isolation: 'worktree',
  });
  return result;
}
`;
check("GD11 allow  a Workflow-embedded agent() call with a clean references-only prompt", {
  tool_use_id: "gd11",
  tool_name: "Workflow",
  tool_input: { script: WORKFLOW_SCRIPT_CLEAN },
}, ALLOW);

// GD12-GD15 -- the Antigravity runner's native invoke_subagent payload shape (backlog
// 2026-08-25-guard-dispatch-fails-open-on-the-antigravity-subagents-payload-shape.md): the
// ACTUAL shape reported by the source session, capitalization included -- not a paraphrased
// stand-in ("fixture-blindness" lesson, goldfish-task.md's DoD note).
check("GD12 block  an Antigravity Subagents-array dispatch carrying a claims list", {
  tool_name: "invoke_subagent",
  tool_input: { Subagents: [{ TypeName: "critic", Prompt: `${CLEAN_CRITIC}\n\nWHAT THE CHANGE CLAIMS (verify each):\n 1. x` }] },
}, BLOCK, { stderrIncludes: ["DISPATCH-CONTAMINATION-CLAIMS-LIST", "templates/prompts/critic-review.md"] });

check("GD13 allow  an Antigravity Subagents-array dispatch with a clean references-only prompt", {
  tool_name: "invoke_subagent",
  tool_input: { Subagents: [{ TypeName: "critic", Prompt: CLEAN_CRITIC }] },
}, ALLOW);

check("GD14 block  a freehand prose Antigravity Critic dispatch (the reproduced source-session bypass)", {
  tool_name: "invoke_subagent",
  tool_input: {
    Subagents: [{
      TypeName: "critic",
      Prompt: "please review this code. I think the bug is in line 42 because I changed the array map.",
    }],
  },
}, BLOCK, { stderrIncludes: ["DISPATCH-NO-RULESET-SHA"] });

// QG-04 justification: carrier policy refuses a general-purpose (write-capable) type on every runner (see GD2i, GD72/GD73).
check("GD15 block  an Antigravity dispatch of a write-capable general-purpose subagent type", {
  tool_name: "invoke_subagent",
  tool_input: { Subagents: [{ TypeName: "general-purpose", Prompt: "find where X is defined" }] },
}, BLOCK, { stderrIncludes: ["DISPATCH-WRITE-CARRIER-REQUIRED"] });

// QG-04 justification (PO decision D185, 2026-10-29: the guard order stays, the tests follow): the write-carrier check runs
// before the role and prompt packet checks, so a packet with no role, an unknown role, a malformed or empty Antigravity entry
// or a Codex worker without a message is refused DISPATCH-WRITE-CARRIER-REQUIRED -- still before any model call. The role and
// prompt codes themselves stay pinned in lib/dispatch-policy.test.mjs and in GD15b/GD15d.
check("GD15a block a direct Agent packet with no role before launch", {
  tool_name: "Agent",
  tool_input: { model: "sonnet", prompt: "do work" },
}, BLOCK, { stderrIncludes: ["DISPATCH-WRITE-CARRIER-REQUIRED"] });

check("GD15b block a shipped direct role with no prompt before launch", {
  tool_name: "Agent",
  tool_input: { subagent_type: "pipeline-core:consult-advisor", model: "sonnet", prompt: "" },
}, BLOCK, { stderrIncludes: ["DISPATCH-PROMPT-REQUIRED", '"phase":"packet"'] });

check("GD15c block an unknown namespaced role before launch", {
  tool_name: "Task",
  tool_input: { subagent_type: "pipeline-core:critic-typo", model: "sonnet", prompt: CLEAN_CRITIC },
}, BLOCK, { stderrIncludes: ["DISPATCH-WRITE-CARRIER-REQUIRED"] }); // QG-04: see GD15a (D185)

check("GD15d block a statically visible Workflow role without the plugin prefix", {
  tool_name: "Workflow",
  tool_input: { script: "agent({ agentType: 'consult-advisor', prompt: 'inspect the supplied paths' })" },
}, BLOCK, { stderrIncludes: ["DISPATCH-AGENT-TYPE-PREFIX", "pipeline-core:consult-advisor"] });

check("GD15e block malformed Antigravity entries before launch", {
  tool_name: "invoke_subagent",
  tool_input: { Subagents: [{ TypeName: "critic" }] },
}, BLOCK, { stderrIncludes: ["DISPATCH-WRITE-CARRIER-REQUIRED"] }); // QG-04: see GD15a (D185)

check("GD15f block an empty Antigravity batch before launch", {
  tool_name: "invoke_subagent",
  tool_input: { Subagents: [] },
}, BLOCK, { stderrIncludes: ["DISPATCH-WRITE-CARRIER-REQUIRED"] }); // QG-04: see GD15a (D185)

check("GD15g block a Codex critic packet carrying a claims list", {
  tool_name: "spawn_agent",
  tool_input: { agent_type: "critic", message: `${CLEAN_CRITIC}\n\nWHAT THE CHANGE CLAIMS (verify each):\n 1. x`, task_name: "review" },
}, BLOCK, { stderrIncludes: ["DISPATCH-CONTAMINATION-CLAIMS-LIST", '"modelCalls":0'] });

// QG-04 justification: writeCapableCarrierAdmission admits only Codex `explorer` (not `worker`, not an omitted type).
// NEEDS POLICY OWNER: whether refusing Codex worker / omitted agent_type is intended; read here by the same policy as GD72/GD73.
check("GD15h block an ordinary Codex worker packet (write-capable carrier)", {
  tool_name: "spawn_agent",
  tool_input: { agent_type: "worker", message: "Implement the bounded task.", task_name: "implementation" },
}, BLOCK, { stderrIncludes: ["DISPATCH-WRITE-CARRIER-REQUIRED"] });
check("GD15i block Codex default role when agent_type is omitted (write-capable carrier)", {
  tool_name: "spawn_agent",
  tool_input: { message: "Inspect the bounded question.", task_name: "inspection" },
}, BLOCK, { stderrIncludes: ["DISPATCH-WRITE-CARRIER-REQUIRED"] });

check("GD15j block a Codex packet with no message before launch", {
  tool_name: "spawn_agent",
  tool_input: { agent_type: "worker", task_name: "missing-message" },
}, BLOCK, { stderrIncludes: ["DISPATCH-WRITE-CARRIER-REQUIRED"] }); // QG-04: see GD15a (D185)

// GD16-GD19 -- NVA-B-DISPATCHEXPORT-1: extractWorkflowDispatches is now exported and the hook
// body only runs when this module is the process entrypoint (isDirectInvocation, matching
// guard-dispatch-budget.mjs), so it can be imported without disarming it. GD16 proves the
// import half; GD17/GD18 prove the hook still fires via its own real path after the gate was
// added; GD19 proves it still fires reached through a symlink -- the exact 2026-08-06 failure
// shape entrypoint.mjs's header documents (a naive entrypoint check left six hooks dead when
// reached through a symlinked marketplace root).
//
// GD16 -- NVA-B-GD16HARDEN-1: proves the same thing the original GD16 proved (the export exists,
// is callable, and returns the correct recovery), but via a CHILD process rather than a
// module-scope import in THIS file. A module-scope `import { extractWorkflowDispatches } from
// "./guard-dispatch.mjs"` at the top of this test file would be safe today only because the
// entrypoint gate happens to be in place; if a future edit ever removed that gate (top-level
// stdin read plus an unconditional process.exit, no isDirectInvocation check), that import would
// silently terminate this whole test file during module evaluation, and `node --test` would
// still report it as one passing test with none of GD1-GD19 having run. Spawning a child process
// removes that risk: a regression of that shape makes the CHILD exit with no success marker in
// its stdout, which the assertions below treat as an explicit failure, not a silent pass.
manualCheck("GD16 extractWorkflowDispatches is importable and callable directly, via a subprocess, with no in-process import of the hook module", () => {
  const expected = [{ subagentType: "pipeline-core:critic", prompt: "hello world" }];
  const successMarker = "GD16-IMPORT-OK";
  const runnerDir = mkdtempSync(join(tmpdir(), "guard-dispatch-import-check-"));
  try {
    const runnerPath = join(runnerDir, "import-check.mjs");
    // The runner does the importing and calling; THIS file never imports guard-dispatch.mjs at
    // its own module scope. Any stdin the runner's import might touch is fed explicitly via
    // spawnSync's `input` option below -- never a shell redirect.
    writeFileSync(runnerPath, [
      "const mod = await import(process.argv[2]);",
      "if (typeof mod.extractWorkflowDispatches !== 'function') {",
      "  console.log('GD16-IMPORT-FAIL: extractWorkflowDispatches is not a function');",
      "  process.exit(1);",
      "}",
      "const result = mod.extractWorkflowDispatches(\"agentType: 'pipeline-core:critic', prompt: `hello world`\");",
      `console.log('${successMarker}');`,
      "console.log('GD16-RESULT: ' + JSON.stringify(result));",
    ].join("\n"));
    const res = spawnSync(process.execPath, [runnerPath, GUARD], { input: "", encoding: "utf8", timeout: 10000 });
    const stdout = res.stdout ?? "";
    const stderr = res.stderr ?? "";
    const problems = [];
    if (res.status !== 0) problems.push(`child exited ${res.status} (expected 0) -- ${stderr.trim().slice(0, 200)}`);
    // Fails loudly on ABSENCE of success, not merely on an error: a child that exits 0 having
    // printed nothing (exactly what the pre-adc165bb regression shape produces) must fail here,
    // because the success marker is what is actually asserted, not just the exit code.
    if (!stdout.includes(successMarker)) problems.push(`child stdout missing success marker "${successMarker}" -- got ${JSON.stringify(stdout)}`);
    // Exact-line match, not a substring: `includes` would still pass if a regression made the
    // recovery return extra, unexpected entries alongside the correct one (e.g. `[expected,
    // extra]`), which is exactly the kind of change the ORIGINAL GD16's strict
    // `JSON.stringify(result) === JSON.stringify(expected)` equality caught. Matching a whole
    // stdout line keeps that same strength under the new subprocess shape.
    const expectedLine = `GD16-RESULT: ${JSON.stringify(expected)}`;
    if (!stdout.split("\n").includes(expectedLine)) problems.push(`child stdout missing the exact line "${expectedLine}" -- got ${JSON.stringify(stdout)}`);
    assert.deepEqual(problems, []);
  } finally {
    rmSync(runnerDir, { recursive: true, force: true });
  }
});

check("GD17 block  via the real path, a refusable dispatch still refuses after the entrypoint gate", {
  tool_name: "Task",
  tool_input: { subagent_type: "pipeline-core:critic", model: "sonnet", prompt: `${CLEAN_CRITIC}\n\nWHAT THE CHANGE CLAIMS (verify each):\n 1. x` },
}, BLOCK, { stderrIncludes: ["DISPATCH-CONTAMINATION-CLAIMS-LIST", "templates/prompts/critic-review.md"] });

check("GD18 allow  via the real path, an admissible dispatch still admits after the entrypoint gate", {
  tool_use_id: "gd18",
  tool_name: "Task",
  tool_input: { subagent_type: "pipeline-core:critic", model: "sonnet", prompt: CLEAN_CRITIC },
}, ALLOW);

check("GD18a block a budget-bearing Claude dispatch without its parent tool-use id before launch", {
  tool_name: "Task",
  tool_input: { subagent_type: "pipeline-core:critic", model: "sonnet", prompt: CLEAN_CRITIC },
}, BLOCK, { stderrIncludes: ["DBB-PARENT-TOOL-USE-ID-MISSING"] });

manualCheck("GD19 block  invoked through a symlink to the module, the hook still refuses (the 2026-08-06 failure shape)", () => {
  const linkDir = mkdtempSync(join(tmpdir(), "guard-dispatch-link-"));
  try {
    const linked = join(linkDir, "guard-dispatch.mjs");
    symlinkSync(GUARD, linked);
    const payload = {
      tool_name: "Task",
      tool_input: { subagent_type: "pipeline-core:critic", model: "sonnet", prompt: `${CLEAN_CRITIC}\n\nWHAT THE CHANGE CLAIMS (verify each):\n 1. x` },
    };
    const res = spawnSync(process.execPath, [linked], { input: JSON.stringify(payload), encoding: "utf8" });
    const stderr = res.stderr ?? "";
    const problems = [];
    if (res.status !== BLOCK) problems.push(`exit ${res.status} (expected ${BLOCK}) through the symlink -- ${stderr.trim().slice(0, 200)}`);
    if (!stderr.includes("DISPATCH-CONTAMINATION-CLAIMS-LIST")) problems.push("stderr missing DISPATCH-CONTAMINATION-CLAIMS-LIST through the symlink");
    if (res.status === 0 && stderr === "") problems.push("silent no-op through the symlink -- exit 0 means ALLOW");
    assert.deepEqual(problems, []);
  } finally {
    rmSync(linkDir, { recursive: true, force: true });
  }
});

// GD20 -- NVA-B-SLICINGRUNNER-1: extractAntigravityDispatches is now exported the same way
// extractWorkflowDispatches was (adc165bb/GD16 above) -- same subprocess-only proof, for the same
// reason documented at the top of this file: a module-scope import here would be safe only as
// long as the entrypoint gate stays in place, and a regression of that gate must fail this case
// loudly (missing success marker) rather than silently vanish this whole file's coverage.
manualCheck("GD20 extractAntigravityDispatches is importable and callable directly, via a subprocess, with no in-process import of the hook module", () => {
  const expected = [{ subagentType: "pipeline-core:critic", prompt: "hello world" }];
  const successMarker = "GD20-IMPORT-OK";
  const runnerDir = mkdtempSync(join(tmpdir(), "guard-dispatch-antigravity-import-check-"));
  try {
    const runnerPath = join(runnerDir, "import-check.mjs");
    // The runner does the importing and calling; THIS file never imports guard-dispatch.mjs at
    // its own module scope. Any stdin the runner's import might touch is fed explicitly via
    // spawnSync's `input` option below -- never a shell redirect.
    writeFileSync(runnerPath, [
      "const mod = await import(process.argv[2]);",
      "if (typeof mod.extractAntigravityDispatches !== 'function') {",
      "  console.log('GD20-IMPORT-FAIL: extractAntigravityDispatches is not a function');",
      "  process.exit(1);",
      "}",
      "const result = mod.extractAntigravityDispatches([{ TypeName: 'pipeline-core:critic', Prompt: 'hello world' }]);",
      `console.log('${successMarker}');`,
      "console.log('GD20-RESULT: ' + JSON.stringify(result));",
    ].join("\n"));
    const res = spawnSync(process.execPath, [runnerPath, GUARD], { input: "", encoding: "utf8", timeout: 10000 });
    const stdout = res.stdout ?? "";
    const stderr = res.stderr ?? "";
    const problems = [];
    if (res.status !== 0) problems.push(`child exited ${res.status} (expected 0) -- ${stderr.trim().slice(0, 200)}`);
    // Fails loudly on ABSENCE of success, not merely on an error -- same rationale as GD16.
    if (!stdout.includes(successMarker)) problems.push(`child stdout missing success marker "${successMarker}" -- got ${JSON.stringify(stdout)}`);
    const expectedLine = `GD20-RESULT: ${JSON.stringify(expected)}`;
    if (!stdout.split("\n").includes(expectedLine)) problems.push(`child stdout missing the exact line "${expectedLine}" -- got ${JSON.stringify(stdout)}`);
    assert.deepEqual(problems, []);
  } finally {
    rmSync(runnerDir, { recursive: true, force: true });
  }
});

// GD20b -- C20 G20-47 (live Antigravity greenfield 2026-11-07): the Antigravity host refuses a colon in an agent name, so a
// native Goldfish can only be named bare; the carrier rule refused the bare name and left no runnable name. Pinned: on the
// antigravity transport the three bare Goldfish names are carriers; on direct and codex transport a bare name stays refused
// (it may be a project's own agent), and the namespaced names stay carriers everywhere.
manualCheck("GD20b the bare Goldfish names are write carriers on the Antigravity transport only (G20-47)", () => {
  const runnerDir = mkdtempSync(join(tmpdir(), "guard-dispatch-g2047-"));
  try {
    const runnerPath = join(runnerDir, "carrier-check.mjs");
    writeFileSync(runnerPath, [
      "const { writeCapableCarrierAdmission: admit } = await import(process.argv[2]);",
      "const rows = [];",
      "for (const name of ['goldfish-implementor', 'goldfish-mechanic', 'goldfish-deep']) {",
      "  for (const transport of ['antigravity', 'direct', 'codex']) rows.push([name, transport, admit({ subagentType: name, transport })?.code ?? 'ADMITTED']);",
      "  rows.push(['pipeline-core:' + name, 'direct', admit({ subagentType: 'pipeline-core:' + name, transport: 'direct' })?.code ?? 'ADMITTED']);",
      "}",
      "rows.push(['general-purpose', 'antigravity', admit({ subagentType: 'general-purpose', transport: 'antigravity' })?.code ?? 'ADMITTED']);",
      "console.log('G20-47 ' + JSON.stringify(rows));",
    ].join("\n"));
    const res = spawnSync(process.execPath, [runnerPath, GUARD], { input: "", encoding: "utf8", timeout: 10000 });
    assert.equal(res.status, 0, res.stderr);
    const line = (res.stdout ?? "").split("\n").find((entry) => entry.startsWith("G20-47 "));
    assert.ok(line, res.stdout);
    const rows = JSON.parse(line.slice("G20-47 ".length));
    for (const [name, transport, code] of rows) {
      const expected = name === "general-purpose" ? "DISPATCH-WRITE-CARRIER-REQUIRED"
        : name.startsWith("pipeline-core:") || transport === "antigravity" ? "ADMITTED" : "DISPATCH-WRITE-CARRIER-REQUIRED";
      assert.equal(code, expected, `${name} over ${transport}`);
    }
  } finally {
    rmSync(runnerDir, { recursive: true, force: true });
  }
});

// GD21-GD27 -- ALF-C-P19-05C / V-10: the route digest is bound to the briefing INLINE in the dispatch. A route
// record `evidence/dispatch-route-<sliceId>.json` carries the digest; the guard hashes the canonical inline
// briefing (CRLF -> LF, nothing else) and refuses a mismatch typed. The expected digests below are computed
// here with createHash directly, so the cases do not depend on the guard's own digest function being right.
const routeSha = (text) => createHash("sha256").update(text.replace(/\r\n/g, "\n"), "utf8").digest("hex");
const routePrompt = (sliceId) => `${CLEAN_CRITIC}\n- **Slice:** ${sliceId}`;
function writeRoute(sliceId, record) {
  mkdirSync(join(bindingRepo, "evidence"), { recursive: true });
  writeFileSync(join(bindingRepo, "evidence", `dispatch-route-${sliceId}.json`),
    typeof record === "string" ? record : `${JSON.stringify(record)}\n`);
}
const routeRecord = (sliceId, text) => ({ schema: "pipeline.dispatch-briefing-route.v1", sliceId, briefingSha256: routeSha(text) });
const routeDispatch = (toolUseId, prompt) => ({
  tool_use_id: toolUseId, tool_name: "Task", tool_input: { subagent_type: "pipeline-core:critic", model: "sonnet", prompt },
});

manualCheck("GD21 allow  the inline briefing hashes to the digest its route record carries", () => {
  const prompt = routePrompt("GD-ROUTE-MATCH");
  writeRoute("GD-ROUTE-MATCH", routeRecord("GD-ROUTE-MATCH", prompt));
  const { code, stderr } = run(routeDispatch("gd21", prompt));
  assert.equal(code, ALLOW, stderr.slice(0, 300));
});

manualCheck("GD22 block  a one-byte-changed inline briefing, typed, naming the expected and the observed digest", () => {
  const prompt = routePrompt("GD-ROUTE-BYTE");
  writeRoute("GD-ROUTE-BYTE", routeRecord("GD-ROUTE-BYTE", prompt));
  const changed = prompt.replace("risk class high", "risk class hugh");
  assert.equal(changed.length, prompt.length);
  const { code, stderr } = run(routeDispatch("gd22", changed));
  assert.equal(code, BLOCK, stderr.slice(0, 300));
  for (const needle of ["DISPATCH-BRIEFING-DIGEST-MISMATCH", routeSha(prompt), routeSha(changed), "evidence/dispatch-route-GD-ROUTE-BYTE.json"]) {
    assert.ok(stderr.includes(needle), `stderr missing "${needle}"`);
  }
});

manualCheck("GD23 allow  a CRLF copy of the routed briefing (the canonical form is LF; nothing else is normalised)", () => {
  const prompt = routePrompt("GD-ROUTE-CRLF");
  writeRoute("GD-ROUTE-CRLF", routeRecord("GD-ROUTE-CRLF", prompt));
  const crlf = run(routeDispatch("gd23", prompt.replace(/\n/g, "\r\n")));
  assert.equal(crlf.code, ALLOW, crlf.stderr.slice(0, 300));
  const trailing = run(routeDispatch("gd23b", `${prompt}\n`)); // a trailing newline IS a different briefing
  assert.equal(trailing.code, BLOCK, trailing.stderr.slice(0, 300));
  assert.ok(trailing.stderr.includes("DISPATCH-BRIEFING-DIGEST-MISMATCH"));
  // C23 F15: a routed briefing that lost only its final newline passes; losing anything more is still refused.
  const ending = `${routePrompt("GD-ROUTE-NL").replace(/\n+$/u, "")}\nlast line\n`;
  writeRoute("GD-ROUTE-NL", routeRecord("GD-ROUTE-NL", ending));
  const lost = run(routeDispatch("gd23c", ending.slice(0, -1)));
  assert.equal(lost.code, ALLOW, lost.stderr.slice(0, 300));
  const shortened = run(routeDispatch("gd23d", ending.slice(0, -2)));
  assert.equal(shortened.code, BLOCK, shortened.stderr.slice(0, 300));
  assert.ok(shortened.stderr.includes("DISPATCH-BRIEFING-DIGEST-MISMATCH"));
});

manualCheck("GD24 allow  no route digest: a slice without a record, or a briefing without a Slice line, is unchanged", () => {
  writeRoute("GD-ROUTE-OTHER", routeRecord("GD-ROUTE-OTHER", routePrompt("GD-ROUTE-OTHER")));
  const unrouted = run(routeDispatch("gd24", routePrompt("GD-ROUTE-NONE").replace("risk class high", "risk class hugh")));
  assert.equal(unrouted.code, ALLOW, unrouted.stderr.slice(0, 300));
  const sliceless = run(routeDispatch("gd24b", CLEAN_CRITIC));
  assert.equal(sliceless.code, ALLOW, sliceless.stderr.slice(0, 300));
});

manualCheck("GD25 block  a route record that exists but cannot be verified refuses typed, never reads as no route", () => {
  const prompt = routePrompt("GD-ROUTE-BAD");
  const good = routeRecord("GD-ROUTE-BAD", prompt);
  const variants = {
    "not JSON": "{ not json\n",
    "another slice's record": { ...good, sliceId: "GD-ROUTE-ELSE" },
    "an extra key": { ...good, note: "x" },
    "a short digest": { ...good, briefingSha256: good.briefingSha256.slice(0, 63) },
    "an upper-case digest": { ...good, briefingSha256: good.briefingSha256.toUpperCase() },
    "another schema": { ...good, schema: "pipeline.dispatch-briefing-route.v0" },
    "an array": [good],
  };
  let n = 0;
  for (const [label, record] of Object.entries(variants)) {
    writeRoute("GD-ROUTE-BAD", record);
    n += 1;
    const { code, stderr } = run(routeDispatch(`gd25-${n}`, prompt));
    assert.equal(code, BLOCK, `${label}: ${stderr.slice(0, 200)}`);
    assert.ok(stderr.includes("DISPATCH-BRIEFING-ROUTE-INVALID"), `${label}: ${stderr.slice(0, 200)}`);
  }
});

manualCheck("GD26 block  the existing contamination finding still wins over the route check", () => {
  const prompt = `${routePrompt("GD-ROUTE-POLICY")}\n\nWHAT THE CHANGE CLAIMS (verify each):\n 1. x`;
  writeRoute("GD-ROUTE-POLICY", routeRecord("GD-ROUTE-POLICY", "a different briefing"));
  const { code, stderr } = run(routeDispatch("gd26", prompt));
  assert.equal(code, BLOCK);
  assert.ok(stderr.includes("DISPATCH-CONTAMINATION-CLAIMS-LIST") && !stderr.includes("DISPATCH-BRIEFING-DIGEST-MISMATCH"), stderr.slice(0, 300));
});

// GD28 -- ALF-C-V10-WIRE3: the guard's own admission record carries ONE optional extra key, origin "admission". It is
// accepted by the route check and read back with its provenance; any other origin value stays unverifiable (GD25 keeps
// every other extra key invalid). A dispatch that is not itself recorded (a Critic) cannot supersede such a record: its
// mismatch is refused typed, exactly as against a producer record.
manualCheck("GD28 allow/block  an origin-admission route record binds a non-recorded dispatch; another origin value is unverifiable", () => {
  const prompt = routePrompt("GD-ROUTE-ADMISSION");
  const admission = { ...routeRecord("GD-ROUTE-ADMISSION", prompt), origin: "admission" };
  writeRoute("GD-ROUTE-ADMISSION", admission);
  const matched = run(routeDispatch("gd28a", prompt));
  assert.equal(matched.code, ALLOW, matched.stderr.slice(0, 300));
  const changed = prompt.replace("risk class high", "risk class hugh");
  const refused = run(routeDispatch("gd28b", changed));
  assert.equal(refused.code, BLOCK, refused.stderr.slice(0, 300));
  for (const needle of ["DISPATCH-BRIEFING-DIGEST-MISMATCH", routeSha(prompt), routeSha(changed)]) {
    assert.ok(refused.stderr.includes(needle), `stderr missing "${needle}"`);
  }
  writeRoute("GD-ROUTE-ADMISSION", { ...admission, origin: "preflight" });
  const other = run(routeDispatch("gd28c", prompt));
  assert.equal(other.code, BLOCK, other.stderr.slice(0, 300));
  assert.ok(other.stderr.includes("DISPATCH-BRIEFING-ROUTE-INVALID"), other.stderr.slice(0, 300));
});

// GD27 -- the digest definition is exported ONCE and reused: subprocess-only, same hardening as GD16/GD20.
manualCheck("GD27 briefingSha256 / buildBriefingRoute are importable, share one canonical form, and refuse unusable input", () => {
  const successMarker = "GD27-IMPORT-OK";
  const runnerDir = mkdtempSync(join(tmpdir(), "guard-dispatch-route-export-check-"));
  try {
    const runnerPath = join(runnerDir, "import-check.mjs");
    writeFileSync(runnerPath, [
      "const mod = await import(process.argv[2]);",
      "const lf = 'a\\nb\\n', crlf = 'a\\r\\nb\\r\\n';",
      "const route = mod.buildBriefingRoute({ sliceId: 'S-1', briefing: crlf });",
      "const refusals = [];",
      "for (const bad of [{ sliceId: '../x', briefing: lf }, { sliceId: 'S-1', briefing: '' }, {}]) {",
      "  try { mod.buildBriefingRoute(bad); refusals.push('admitted'); } catch { refusals.push('refused'); }",
      "}",
      "const none = mod.evaluateBriefingRoute({ prompt: 'no slice line here', root: process.argv[3] });",
      "console.log('GD27-RESULT: ' + JSON.stringify({ same: mod.briefingSha256(lf) === mod.briefingSha256(crlf), digest: mod.briefingSha256(lf), route, refusals, none: none.status }));",
      `console.log('${successMarker}');`,
    ].join("\n"));
    const res = spawnSync(process.execPath, [runnerPath, pathToFileURL(GUARD).href, bindingRepo], { input: "", encoding: "utf8", timeout: 10000 });
    const stdout = res.stdout ?? "";
    const problems = [];
    if (res.status !== 0) problems.push(`child exited ${res.status} (expected 0) -- ${(res.stderr ?? "").trim().slice(0, 200)}`);
    if (!stdout.includes(successMarker)) problems.push(`child stdout missing success marker "${successMarker}" -- got ${JSON.stringify(stdout)}`);
    const expectedLine = `GD27-RESULT: ${JSON.stringify({ same: true, digest: routeSha("a\nb\n"),
      route: { schema: "pipeline.dispatch-briefing-route.v1", sliceId: "S-1", briefingSha256: routeSha("a\nb\n") },
      refusals: ["refused", "refused", "refused"], none: "none" })}`;
    if (!stdout.split("\n").includes(expectedLine)) problems.push(`child stdout missing the exact line "${expectedLine}" -- got ${JSON.stringify(stdout)}`);
    assert.deepEqual(problems, []);
  } finally {
    rmSync(runnerDir, { recursive: true, force: true });
  }
});

// GD57-GD60 -- ALF-C-C6G2-CORR-A / Critic C6g2 finding F1: the background-only fallback of an item-governed
// marked Claude dispatch is for a runtime that carries NO `run_in_background` key at all. The host-state code
// NGHS-CLAUDE-FOREGROUND-REQUIRED fires for ANY value that is not exactly `false` (absent OR true), so the code alone
// cannot tell "this runtime has no such parameter" from "the caller explicitly asked for a background launch".
// The item-governed fixture is its own scratch repository (the shared bindingRepo above must stay un-governed);
// every git call it makes sets GIT_CEILING_DIRECTORIES to the fixture parent and the repo owns its own `git init`.
const ITEM_BACKGROUND_SLICE = "GD-ITEM-BG";
const ITEM_BACKGROUND_CANDIDATE = "a".repeat(40);
const FOREGROUND_CODE = "NGHS-CLAUDE-FOREGROUND-REQUIRED";
const backgroundFixtures = new Map();
// `itemGoverned: true` is an enrolled project with an approved course and a v2 delivery queue (the guard resolves it as
// a required item queue); `false` is the same enrolled project with no active feature (no approved course, no queue).
function itemBackgroundRepo(itemGoverned = true) {
  if (backgroundFixtures.has(itemGoverned)) return backgroundFixtures.get(itemGoverned);
  const parent = join(repoRoot, "scratch");
  mkdirSync(parent, { recursive: true });
  const root = realpathSync(mkdtempSync(join(parent, "guard-dispatch-item-")));
  process.once("exit", () => rmSync(root, { recursive: true, force: true }));
  const env = { ...process.env, GIT_CEILING_DIRECTORIES: parent };
  execFileSync("git", ["init", "-q"], { cwd: root, env });
  mkdirSync(join(root, ".claude"), { recursive: true });
  recordConsentGiven({ rootDir: root });
  writeFileSync(join(root, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\n");
  writeFileSync(join(root, ".claude", "pipeline-state.json"), JSON.stringify(itemGoverned ? {
    schema: "pipeline.state.v0",
    activeFeature: { id: "unit", planPath: "specs/unit/plan.md", phase: "implementation" },
    planApproved: true,
  } : { schema: "pipeline.state.v0" }));
  if (itemGoverned) {
    mkdirSync(join(root, "specs", "unit"), { recursive: true });
    writeFileSync(join(root, "specs", "unit", "slice-queue.json"), JSON.stringify({
      schema: "pipeline.slice-queue.v2", feature: "unit",
      slices: [{ id: ITEM_BACKGROUND_SLICE, title: ITEM_BACKGROUND_SLICE, state: "ready", dependsOn: [], writeScope: ["src/change.mjs"],
        tier: "implementor", commitMode: "diff-only", loadClass: "light",
        delivery: { itemId: "AC-1", criteria: ["CR-1"], baseCommit: ITEM_BACKGROUND_CANDIDATE } }],
    }));
  }
  // The fixture must really be (or not be) item-governed, or the cases below would prove nothing about the branch.
  assert.equal(resolveGovernedItemQueue({ root }).status, itemGoverned ? "required" : "not-applicable",
    `the ${itemGoverned ? "item-governed" : "non-item-governed"} fixture must resolve accordingly`);
  const fixture = { root, parent };
  backgroundFixtures.set(itemGoverned, fixture);
  return fixture;
}
function markedGoldfishPrompt() {
  const binding = { schema: "pipeline.native-goldfish-host-briefing.v1", dispatchId: ITEM_BACKGROUND_SLICE,
    candidateCommit: ITEM_BACKGROUND_CANDIDATE, candidateTree: "b".repeat(40), runner: "claude",
    role: "pipeline-core:goldfish-implementor", agentType: "goldfish-implementor", model: "claude-sonnet-5", effort: "medium",
    rulesetSha: "c".repeat(64), allowedPaths: ["src/change.mjs"],
    criticDecision: { schema: "pipeline.critic-required-decision.v1",
      trigger: { schema: "pipeline.critic-trigger-input.v1", rigorLevel: 1, riskClass: "medium", riskFlag: false,
        diff: { mechanical: false, architecture: false, guardrails: false, security: false } }, appliedRow: "T4" } };
  // The filled goldfish-task body already carries the exact directive once; the parser demands exactly one.
  const body = filledTemplateBody("templates/prompts/goldfish-task.md");
  const prompt = [
    `<!-- pipeline-native-goldfish-host-commit:v1\n${JSON.stringify(binding)}\n-->`,
    body.includes(NATIVE_GOLDFISH_HOST_DIRECTIVE) ? body : `${NATIVE_GOLDFISH_HOST_DIRECTIVE}\n${body}`,
    `Slice: ${ITEM_BACKGROUND_SLICE}`,
    "Write scope: src/change.mjs",
    "",
  ].join("\n");
  assert.equal(parseNativeGoldfishBriefing(prompt).ok, true, "the marked briefing must parse, or the cases never reach the background branch");
  return prompt;
}
// `background` is spread into tool_input: `{}` carries no run_in_background key at all.
function markedGoldfishDispatch(root, toolUseId, background) {
  return { cwd: root, session_id: "gd-item-session", tool_name: "Agent", tool_use_id: toolUseId,
    tool_input: { subagent_type: "pipeline-core:goldfish-implementor", model: "sonnet", prompt: markedGoldfishPrompt(), ...background } };
}
function runAt(payload, root, env = {}) {
  const res = spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify(payload), encoding: "utf8", env: { ...process.env, ...env, CLAUDE_PROJECT_DIR: root },
  });
  return { code: res.status, stderr: res.stderr ?? "" };
}
function pendingNativeStates(root) {
  const directory = join(root, ".git", "agent-pipeline", "run", "native-goldfish-host-commit");
  return existsSync(directory) ? readdirSync(directory).filter((name) => name.startsWith("pending-")) : [];
}
const FOREGROUND_WARNING = `WARNING (guard-dispatch): native host-commit preparation failed (${FOREGROUND_CODE}); dispatch continues, the child must leave changes uncommitted, and no authorship record will be claimed.`;

// D185 (2026-10-29): a productive Goldfish dispatch is admitted only with a briefing from the generator, and a generated one
// carries an item-delivery binding that the guard resolves against an approved course. The item-governed cases below therefore
// use the production fixture of an approved course (test-item-approved-course-fixture.mjs: real commit, real plan approval) and
// the real generator, run in process with an injected ruleset identity and route (no real plugin registry). A dispatch that is
// ADMITTED reserves the slice and its write scope, so every admitted case builds its own fixture; a refused one releases its
// reservation and may share one.
const generatedFixtureRoots = [];
process.once("exit", () => { for (const root of generatedFixtureRoots) rmSync(root, { recursive: true, force: true }); });
function generatedItemFixture() {
  const root = realpathSync(mkdtempSync(join(nativeContractFixtureParent(), "guard-dispatch-generated-")));
  generatedFixtureRoots.push(root);
  prepareApprovedItemCourseFixture({ root, calibrationExtra: { handover: "docs/state.md" } });
  recordConsentGiven({ rootDir: root });
  mkdirSync(join(root, "scratch"), { recursive: true });
  writeFileSync(join(root, "scratch", "pkg.json"), JSON.stringify({
    id: ITEM_BACKGROUND_SLICE, item: "unit-item", criterion: "AC-1", agentType: "goldfish-implementor", modelId: "claude-sonnet-5-5", modelWhy: "role default",
    check: "src/change.test.mjs", paths: ["src/change.mjs"], spec: "specs/unit/spec.md", title: "Fixture title", ac: "AC-1", goal: "Fixture goal text.",
    context: ["`src/change.mjs` -- the module."], targeted: ["`node --test src/change.test.mjs` (green)"], forbidden: ["Fixture forbidden rule."], stops: ["Fixture stop rule."],
  }));
  const built = runDispatchBriefing(["build", "--root", root, "--package", "scratch/pkg.json"], {
    observePreflight: () => ({ rulesetSource: { selectedPlugin: { id: "pipeline-core", version: "9.9.9+test" }, loadedIdentity: { status: "available", algorithm: "content-sha256", value: "c".repeat(64) } } }),
    resolveBaseline: () => ({ status: "ready", entries: [] }),
    claudeRoute: (taskRoute) => ({ taskRoute, runner: "claude", role: "worker", state: "default", selector: { kind: "alias", value: "sonnet" }, effort: "medium" }),
  });
  assert.equal(built.ok, true, `the generator must build the fixture briefing, or the cases never reach the background branch -- ${JSON.stringify(built).slice(0, 300)}`);
  assert.equal(parseNativeGoldfishBriefing(built.text).ok, true, "the generated briefing must parse");
  return { root, text: built.text };
}
// `background` is spread into tool_input: `{}` carries no run_in_background key at all.
function generatedDispatch({ root, text }, toolUseId, background) {
  return { cwd: root, session_id: "gd-item-session", tool_name: "Agent", tool_use_id: toolUseId,
    tool_input: { subagent_type: "pipeline-core:goldfish-implementor", model: "sonnet", prompt: text, ...background } };
}
let refusalFixture = null; // shared by the cases that are all refused, which leave no reservation behind
const sharedRefusalFixture = () => (refusalFixture ??= generatedItemFixture());

// D19 (PF-26) re-pin of the ALF-G2C2A keyless refusal: with the SubagentStop route REGISTERED (the shipped hooks.json this
// real guard reads) a keyless item-governed dispatch takes the SubagentStop route like an explicit true and is ADMITTED with a
// pending native state; with the route UNREGISTERED it keeps the WARNING and claims no authorship. (D185: the dispatch used to
// stop at the candidate check because its hand-assembled fixture had no commit; a generated briefing on an approved course
// passes every later check, so admission is now the observable next step.)
manualCheck("GD57 allow  D19: an item-governed generated Claude dispatch with NO run_in_background key passes the foreground check and is admitted with a pending state while the route is registered; UNREGISTERED it continues with the WARNING and claims no authorship", () => {
  const governed = generatedItemFixture();
  const registered = runAt(generatedDispatch(governed, "gd57", {}), governed.root);
  assert.ok(!registered.stderr.includes(FOREGROUND_CODE), `a registered completion route must not refuse the keyless launch -- got ${JSON.stringify(registered.stderr.slice(0, 300))}`);
  assert.equal(registered.code, ALLOW, `exit ${registered.code} (expected ${ALLOW}) -- ${registered.stderr.trim().slice(0, 300)}`);
  assert.equal(pendingNativeStates(governed.root).length, 1, "a registered keyless dispatch must leave exactly one native host pending state");
  const other = generatedItemFixture();
  const { code, stderr } = runAtGuard(guardCopyWithHooks("unregistered-pinned", UNREGISTERED_HOOKS), generatedDispatch(other, "gd57-unregistered", {}), other.root);
  assert.equal(code, ALLOW, stderr.trim().slice(0, 300));
  assert.ok(stderr.includes(FOREGROUND_WARNING), `stderr missing the background-only WARNING -- got ${JSON.stringify(stderr.slice(0, 300))}`);
  assert.ok(!stderr.includes("BLOCKED"), stderr.slice(0, 300));
  assert.deepEqual(pendingNativeStates(other.root), [], "a continued background-only dispatch must leave no native host pending state (no authorship claim)");
});

manualCheck("GD58 block  an item-governed generated Claude dispatch with an EXPLICIT run_in_background: true stays blocked while the route is unregistered (typed, no WARNING fallback), and the earlier route record is restored", () => {
  const governed = sharedRefusalFixture();
  // Critic F4: an earlier admission's route record, which this briefing supersedes, is written over before the native
  // preparation and restored byte for byte when that preparation refuses.
  const routeFile = join(governed.root, "evidence", `dispatch-route-${ITEM_BACKGROUND_SLICE}.json`);
  const routeBefore = existsSync(routeFile) ? readFileSync(routeFile) : null;
  const earlier = `${JSON.stringify({ schema: "pipeline.dispatch-briefing-route.v1", sliceId: ITEM_BACKGROUND_SLICE, briefingSha256: "0".repeat(64), origin: "admission" })}\n`;
  mkdirSync(join(governed.root, "evidence"), { recursive: true }); writeFileSync(routeFile, earlier);
  try {
    const { code, stderr } = runAtGuard(guardCopyWithHooks("unregistered-pinned", UNREGISTERED_HOOKS), generatedDispatch(governed, "gd58", { run_in_background: true }), governed.root);
    assert.equal(code, BLOCK, `exit ${code} (expected ${BLOCK}) -- ${stderr.trim().slice(0, 300)}`);
    assert.ok(stderr.includes(`BLOCKED (guard-dispatch): ${FOREGROUND_CODE}`), `stderr missing the typed BLOCKED code -- got ${JSON.stringify(stderr.slice(0, 300))}`);
    assert.ok(!stderr.includes("WARNING (guard-dispatch): native host-commit preparation failed"), stderr.slice(0, 300));
    assert.deepEqual(pendingNativeStates(governed.root), []);
    assert.equal(readFileSync(routeFile, "utf8"), earlier, "the refused dispatch leaves the earlier route record as it was");
  } finally {
    if (routeBefore === null) rmSync(routeFile, { force: true }); else writeFileSync(routeFile, routeBefore);
  }
});

manualCheck("GD59 allow  an item-governed generated Claude dispatch with an explicit run_in_background: false does not fail with NGHS-CLAUDE-FOREGROUND-REQUIRED and is admitted", () => {
  const governed = generatedItemFixture();
  const { code, stderr } = runAt(generatedDispatch(governed, "gd59", { run_in_background: false }), governed.root);
  assert.ok(!stderr.includes(FOREGROUND_CODE), `the foreground launch must not be refused as background -- got ${JSON.stringify(stderr.slice(0, 300))}`);
  assert.equal(code, ALLOW, `exit ${code} (expected ${ALLOW}) -- ${stderr.trim().slice(0, 300)}`);
  assert.equal(pendingNativeStates(governed.root).length, 1, "the admitted foreground dispatch must leave exactly one native host pending state");
});

// D185: the "marked Claude dispatch that is NOT item-governed" of GD60/GD62/GD64 no longer exists as an admitted shape -- every
// productive Goldfish dispatch needs the generator, whose briefing always carries an item-delivery binding -- so these cases pin
// what the guard does with the old shape: a hand-assembled marked briefing in a project that is not item-governed is refused
// DBG-GENERATED-BRIEFING-REQUIRED, with the route unregistered or registered, key absent or explicit true.
manualCheck("GD60 block  a hand-assembled marked Claude dispatch in a project that is NOT item-governed is refused DBG-GENERATED-BRIEFING-REQUIRED (route unregistered): key absent and explicit true", () => {
  const { root, parent } = itemBackgroundRepo(false);
  for (const [label, background] of [["key absent", {}], ["explicit true", { run_in_background: true }]]) {
    const { code, stderr } = runAtGuard(guardCopyWithHooks("unregistered-pinned", UNREGISTERED_HOOKS), markedGoldfishDispatch(root, `gd60-${label.replace(/\W+/gu, "-")}`, background), root, { GIT_CEILING_DIRECTORIES: parent });
    assert.equal(code, BLOCK, `${label}: ${stderr.trim().slice(0, 300)}`);
    assert.ok(stderr.includes("BLOCKED (guard-dispatch): DBG-GENERATED-BRIEFING-REQUIRED"), `${label}: stderr missing the typed BLOCKED code -- got ${JSON.stringify(stderr.slice(0, 300))}`);
  }
});

// GD61-GD65 -- ALF-G2C2A-BACKGROUND-PENDING-GATE: an explicit `run_in_background: true` is admitted past the foreground
// check ONLY while the Claude SubagentStop completion route is registered. The guard derives that fact from the
// hooks/hooks.json that sits beside the running module (never from cwd, the project or an environment switch). GD58/GD60
// above assert the UNREGISTERED behaviour of an explicit run_in_background: true, so they run a guard copy beside a
// hooks.json with no SubagentStop entry (UNREGISTERED_HOOKS): the shipped hooks.json registers the route, and these two
// must not depend on whether it does. (Their runtime ids are GD59/GD61: ids are positional, the labels are not.)
const UNREGISTERED_HOOKS = "{}";
// The seam for the registered/unregistered variants is the module-location rule itself: a throwaway plugin-shaped
// directory holding a COPY of the guard (its `./` sibling and `../lib` symlinked, so every import still resolves to the real
// code), so the copy's import.meta.url -- and therefore the hooks.json it reads -- is the only thing that differs.
const SUBAGENT_STOP_COMMAND = 'node "${CLAUDE_PLUGIN_ROOT}/hooks/native-goldfish-host.mjs" --runner claude';
const hooksWith = (event, command, type = "command") => JSON.stringify({ hooks: { [event]: [{ hooks: [{ type, command, timeout: 300 }] }] } });
const REGISTERED_HOOKS = hooksWith("SubagentStop", SUBAGENT_STOP_COMMAND);
const guardCopies = new Map();
function guardCopyWithHooks(label, hooksJsonText) {
  if (guardCopies.has(label)) return guardCopies.get(label);
  const parent = join(repoRoot, "scratch");
  mkdirSync(parent, { recursive: true });
  const dir = realpathSync(mkdtempSync(join(parent, "guard-dispatch-copy-")));
  process.once("exit", () => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "hooks"));
  copyFileSync(GUARD, join(dir, "hooks", "guard-dispatch.mjs"));
  symlinkSync(join(dirname(GUARD), "guard-dispatch-budget.mjs"), join(dir, "hooks", "guard-dispatch-budget.mjs"));
  symlinkSync(join(dirname(GUARD), "guard-dispatch-host-support.mjs"), join(dir, "hooks", "guard-dispatch-host-support.mjs"));
  symlinkSync(join(dirname(GUARD), "..", "lib"), join(dir, "lib"));
  // The guard resolves ../scripts/{slice-queue,dispatch-record-liveness,dispatch-briefing}.mjs relative to its own location.
  symlinkSync(join(dirname(GUARD), "..", "scripts"), join(dir, "scripts"));
  if (hooksJsonText !== null) writeFileSync(join(dir, "hooks", "hooks.json"), hooksJsonText);
  const guard = join(dir, "hooks", "guard-dispatch.mjs");
  guardCopies.set(label, guard);
  return guard;
}
function runAtGuard(guard, payload, root, env = {}) {
  const res = spawnSync(process.execPath, [guard], {
    input: JSON.stringify(payload), encoding: "utf8", env: { ...process.env, ...env, CLAUDE_PROJECT_DIR: root },
  });
  return { code: res.status, stderr: res.stderr ?? "" };
}

manualCheck("GD61 allow  REGISTERED: an item-governed generated Claude dispatch with an explicit run_in_background: true passes the foreground check and is admitted with a pending state", () => {
  const governed = generatedItemFixture();
  const { code, stderr } = runAtGuard(guardCopyWithHooks("registered", REGISTERED_HOOKS), generatedDispatch(governed, "gd61", { run_in_background: true }), governed.root);
  assert.ok(!stderr.includes(FOREGROUND_CODE), `a registered completion route must not refuse the background launch -- got ${JSON.stringify(stderr.slice(0, 300))}`);
  assert.equal(code, ALLOW, `exit ${code} (expected ${ALLOW}) -- ${stderr.trim().slice(0, 300)}`);
  assert.equal(pendingNativeStates(governed.root).length, 1);
});

manualCheck("GD62 block  REGISTERED: a hand-assembled marked Claude dispatch in a project that is NOT item-governed is still refused DBG-GENERATED-BRIEFING-REQUIRED for an explicit run_in_background: true", () => {
  const { root, parent } = itemBackgroundRepo(false);
  const { code, stderr } = runAtGuard(guardCopyWithHooks("registered", REGISTERED_HOOKS), markedGoldfishDispatch(root, "gd62", { run_in_background: true }), root, { GIT_CEILING_DIRECTORIES: parent });
  assert.equal(code, BLOCK, stderr.trim().slice(0, 300));
  assert.ok(stderr.includes("BLOCKED (guard-dispatch): DBG-GENERATED-BRIEFING-REQUIRED"), `stderr missing the typed BLOCKED code -- got ${JSON.stringify(stderr.slice(0, 300))}`);
  assert.ok(!stderr.includes(FOREGROUND_CODE), `stderr must not carry the foreground code -- got ${JSON.stringify(stderr.slice(0, 300))}`);
});

manualCheck("GD63 allow  D19 REGISTERED: a MISSING run_in_background key takes the same route as an explicit true (passes the foreground check and is admitted with a pending state)", () => {
  const governed = generatedItemFixture();
  const { code, stderr } = runAtGuard(guardCopyWithHooks("registered", REGISTERED_HOOKS), generatedDispatch(governed, "gd63", {}), governed.root);
  assert.ok(!stderr.includes(FOREGROUND_CODE), `a registered completion route must not refuse the keyless launch -- got ${JSON.stringify(stderr.slice(0, 300))}`);
  assert.equal(code, ALLOW, `exit ${code} (expected ${ALLOW}) -- ${stderr.trim().slice(0, 300)}`);
  assert.equal(pendingNativeStates(governed.root).length, 1);
});

manualCheck("GD64 an unreadable, malformed or non-matching hooks.json fails closed to today's behaviour for an explicit run_in_background: true", () => {
  const variants = [
    ["malformed JSON", "{not json"],
    ["no hooks.json beside the module", null],
    ["SubagentStop registered for the codex runner only", hooksWith("SubagentStop", SUBAGENT_STOP_COMMAND.replace("claude", "codex"))],
    ["completion route registered under PostToolUse only", hooksWith("PostToolUse", SUBAGENT_STOP_COMMAND)],
  ];
  for (const [label, text] of variants) {
    const guard = guardCopyWithHooks(`unregistered-${label}`, text);
    const governed = sharedRefusalFixture();
    const blocked = runAtGuard(guard, generatedDispatch(governed, `gd64-item-${label.replace(/\W+/gu, "-")}`, { run_in_background: true }), governed.root);
    assert.equal(blocked.code, BLOCK, `${label} (item-governed): ${blocked.stderr.trim().slice(0, 300)}`);
    assert.ok(blocked.stderr.includes(`BLOCKED (guard-dispatch): ${FOREGROUND_CODE}`), `${label} (item-governed): stderr missing the typed BLOCKED code -- got ${JSON.stringify(blocked.stderr.slice(0, 300))}`);
  }
});

manualCheck("GD65 the registration fact is one exported function: the real hooks/hooks.json reads to a boolean and fixture files are judged exactly", () => {
  const dir = realpathSync(mkdtempSync(join(repoRoot, "scratch", "guard-dispatch-registration-")));
  try {
    const otherGroup = { hooks: [{ type: "command", command: "node other.mjs" }] };
    const fixtures = [
      ["registered", REGISTERED_HOOKS, true],
      ["registered beside an unrelated group", JSON.stringify({ hooks: { SubagentStop: [otherGroup, { hooks: [{ type: "command", command: SUBAGENT_STOP_COMMAND }] }] } }), true],
      ["malformed", "{not json", false],
      ["empty object", "{}", false],
      ["array root", "[]", false],
      ["codex runner only", hooksWith("SubagentStop", SUBAGENT_STOP_COMMAND.replace("claude", "codex")), false],
      ["runner value only starts with claude", hooksWith("SubagentStop", `${SUBAGENT_STOP_COMMAND}-extra`), false],
      ["other script", hooksWith("SubagentStop", 'node "${CLAUDE_PLUGIN_ROOT}/hooks/guard-dispatch.mjs" --runner claude'), false],
      ["PostToolUse only", hooksWith("PostToolUse", SUBAGENT_STOP_COMMAND), false],
      ["non-command hook type", hooksWith("SubagentStop", SUBAGENT_STOP_COMMAND, "prompt"), false],
    ];
    const files = fixtures.map(([, text], index) => { const file = join(dir, `fixture-${index}.json`); writeFileSync(file, text); return file; });
    files.push(join(dir, "does-not-exist.json"));
    const realHooks = join(dirname(GUARD), "hooks.json");
    assert.ok(existsSync(realHooks), "the real hooks/hooks.json must exist beside the guard");
    const runnerPath = join(dir, "registration-check.mjs");
    writeFileSync(runnerPath, [
      "const [guardHref, realHooks, ...files] = process.argv.slice(2);",
      "const { claudeSubagentStopCompletionRegistered: registered } = await import(guardHref);",
      "process.stdout.write(JSON.stringify({ byDefault: registered(), real: registered({ hooksJsonPath: realHooks }), files: files.map((hooksJsonPath) => registered({ hooksJsonPath })) }));",
    ].join("\n"));
    const res = spawnSync(process.execPath, [runnerPath, pathToFileURL(GUARD).href, realHooks, ...files], { input: "", encoding: "utf8", timeout: 10000 });
    assert.equal(res.status, 0, `runner exit ${res.status} -- ${(res.stderr ?? "").trim().slice(0, 300)}`);
    const out = JSON.parse(res.stdout);
    assert.equal(typeof out.byDefault, "boolean", "the default read of the real hooks/hooks.json must yield a boolean");
    assert.equal(out.real, out.byDefault, "the default read and an explicit read of the real hooks/hooks.json must agree");
    assert.deepEqual(out.files, [...fixtures.map(([, , expected]) => expected), false],
      `fixture verdicts differ -- ${JSON.stringify(fixtures.map(([label], index) => [label, out.files[index]]))}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// D75 S5 -- the warning a kept queue row prints names its release as a cancel WITH the class argument and teaches every class.
// Subprocess import for the same reason as GD16: this file never imports the hook module at its own module scope.
manualCheck("GD66 the kept-queue-row warning names the cancel with --class and one teaching line per class (D75 S5)", () => {
  const dir = realpathSync(mkdtempSync(join(repoRoot, "scratch", "guard-dispatch-kept-row-")));
  try {
    const runnerPath = join(dir, "kept-row-check.mjs");
    writeFileSync(runnerPath, [
      "const mod = await import(process.argv[2]);",
      "const { CANCEL_CLASSES, CANCEL_CLASS_HELP } = await import(process.argv[3]);",
      "process.stdout.write(JSON.stringify({ text: mod.queueRowKeptWarning({ sliceId: 'ITEM-AC-9', code: 'native-pending-prepared' }), classes: CANCEL_CLASSES, help: CANCEL_CLASS_HELP }));",
    ].join("\n"));
    const res = spawnSync(process.execPath, [runnerPath, pathToFileURL(GUARD).href, pathToFileURL(join(dirname(GUARD), "..", "lib", "slice-queue.mjs")).href], { input: "", encoding: "utf8", timeout: 10000 });
    assert.equal(res.status, 0, `runner exit ${res.status} -- ${(res.stderr ?? "").trim().slice(0, 300)}`);
    const { text, classes, help } = JSON.parse(res.stdout);
    assert.ok(text.startsWith("WARNING (guard-dispatch): the queue row this refused dispatch prepared for ITEM-AC-9 is kept (native-pending-prepared);"), text);
    assert.match(text, /slice-queue\.mjs cancel ITEM-AC-9 --started --reason "<why>" --class <budget\|wrong-premise\|review-defect\|integrated-elsewhere\|superseded>\./u, text);
    for (const name of classes) assert.ok(text.includes(`${name} = ${help[name]}`), `${name} is taught: ${text}`);
    assert.ok(text.endsWith("\n"), "one stderr line");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// W7 slice A -- a Goldfish or Critic dispatch whose prompt is not template-shaped is WARNED about, never refused for the shape.
const SHAPE_WARNING_CODE = "GUARD-DISPATCH-PROMPT-NOT-TEMPLATE-SHAPED";
const shapeWarningLine = (stderr) => stderr.split("\n").find((line) => line.includes(SHAPE_WARNING_CODE)) ?? "";
manualCheck("GD67 a pipeline-core goldfish dispatch without the six template headings is warned about, naming goldfish-task.md (W7 A-i)", () => {
  const { stderr } = run({ tool_use_id: "gd67", tool_name: "Agent", tool_input: { subagent_type: "pipeline-core:goldfish-implementor", model: "sonnet", prompt: "Please implement the feature quickly, details are in my head." } });
  const line = shapeWarningLine(stderr);
  assert.ok(line.startsWith("WARNING (guard-dispatch):"), `a WARNING line is expected -- got ${JSON.stringify(stderr.slice(0, 300))}`);
  assert.ok(line.includes("templates/prompts/goldfish-task.md"), line);
  assert.ok(!line.includes("BLOCKED"), line);
});
manualCheck("GD68 a template-shaped goldfish or critic prompt emits no shape warning (W7 A-ii)", () => {
  const goldfish = run({ tool_use_id: "gd68a", tool_name: "Agent", tool_input: { subagent_type: "pipeline-core:goldfish-implementor", model: "sonnet", prompt: filledTemplateBody("templates/prompts/goldfish-task.md") } });
  assert.equal(shapeWarningLine(goldfish.stderr), "", goldfish.stderr.slice(0, 300));
  const critic = run({ tool_use_id: "gd68b", tool_name: "Agent", tool_input: { subagent_type: "pipeline-core:critic", model: "sonnet", prompt: filledTemplateBody("templates/prompts/critic-review.md", { modelId: "claude-sonnet-5", effort: "max" }) } });
  assert.equal(shapeWarningLine(critic.stderr), "", critic.stderr.slice(0, 300));
});
manualCheck("GD69 a pipeline-core critic dispatch without the review-template headings is warned about and still admitted (W7 A-iii)", () => {
  const { code, stderr } = run({ tool_use_id: "gd69", tool_name: "Agent", tool_input: { subagent_type: "pipeline-core:critic", model: "sonnet", prompt: CLEAN_CRITIC } });
  const line = shapeWarningLine(stderr);
  assert.equal(code, ALLOW, `the shape warning must never refuse -- ${stderr.trim().slice(0, 300)}`);
  assert.ok(line.startsWith("WARNING (guard-dispatch):") && line.includes("templates/prompts/critic-review.md"), `got ${JSON.stringify(stderr.slice(0, 300))}`);
  assert.ok(line.includes("does not stop this dispatch by itself; later checks still can") && !line.includes("Admitted anyway"), line);
});
manualCheck("GD70 a non-pipeline agent type with a free prompt emits no shape warning (W7 A-iv)", () => {
  for (const builtIn of ["Explore", "general-purpose"]) {
    const { stderr } = run({ tool_use_id: `gd70-${builtIn}`, tool_name: "Agent", tool_input: { subagent_type: builtIn, model: "sonnet", description: "research", prompt: "Read the repository and report where X is defined." } });
    assert.equal(shapeWarningLine(stderr), "", `${builtIn}: ${stderr.slice(0, 300)}`);
  }
});

// W7 slice B -- a refused Plan dispatch names the admitted route; an unchanged retry in the same session is stopped with a pointer.
const planPayload = (id, prompt = "Plan the refactor of module X and list the steps.") => ({ session_id: `gd71-session-${process.pid}`, tool_use_id: id, tool_name: "Agent", tool_input: { subagent_type: "Plan", model: "sonnet", description: "plan", prompt } });
manualCheck("GD71 a refused Plan dispatch names the single admitted route in its message (W7 B-i)", () => {
  const { code, stderr } = run({ ...planPayload("gd71"), session_id: `gd71-first-${process.pid}` });
  assert.equal(code, BLOCK, stderr.slice(0, 300));
  assert.ok(stderr.includes("DISPATCH-WRITE-CARRIER-REQUIRED"), stderr.slice(0, 300));
  assert.match(stderr, /admitted route: [^\n]*Explore/u, stderr.slice(0, 400));
});
manualCheck("GD72 an unchanged retry of a refused Plan dispatch in the same session is refused with a pointer instead of the full text; a changed prompt or another session gets the full text (W7 B-ii)", () => {
  const first = run(planPayload("gd72a"));
  assert.equal(first.code, BLOCK, first.stderr.slice(0, 300));
  assert.ok(first.stderr.includes("a write-capable dispatch requires"), first.stderr.slice(0, 300));
  const retry = run(planPayload("gd72b"));
  assert.equal(retry.code, BLOCK, retry.stderr.slice(0, 300));
  assert.ok(retry.stderr.includes("GUARD-DISPATCH-REFUSED-RETRY"), retry.stderr.slice(0, 300));
  assert.ok(retry.stderr.includes("backlog/items/2026-10-05-elephant-main-context-spent-on-wake-ups-and-inline-reads.md"), retry.stderr.slice(0, 300));
  assert.ok(!retry.stderr.includes("a write-capable dispatch requires"), "the retry must not repeat the full text");
  const changed = run(planPayload("gd72c", "A different planning prompt."));
  assert.ok(changed.stderr.includes("a write-capable dispatch requires") && !changed.stderr.includes("GUARD-DISPATCH-REFUSED-RETRY"), changed.stderr.slice(0, 300));
  const other = run({ ...planPayload("gd72d"), session_id: `gd72-other-${process.pid}` });
  assert.ok(other.stderr.includes("a write-capable dispatch requires") && !other.stderr.includes("GUARD-DISPATCH-REFUSED-RETRY"), other.stderr.slice(0, 300));
});

// Admission budget (PO direction 2026-10-27): a dispatch admission was measured at 102 to 112 s and was refused by its own
// 100 s budget (GUARD-DISPATCH-SLOW). The budget handed to the host-state preparation is 300 s, and the hook timeout in the
// shipped hooks.json leaves a margin of at least 20 s above it so the runtime never kills the hook before its own budget.
const ADMISSION_BUDGET_MS = 300000;
manualCheck("GD73 the admission deadline handed to the host-state preparation is 300000 ms (one literal in the guard)", () => {
  const source = readFileSync(GUARD, "utf8");
  // E4 (19g): the queue preparation shares the deadline, so the one literal is a named constant both sites read.
  const literals = [...source.matchAll(/const ADMISSION_BUDGET_MS = (\d+);/gu)].map((match) => Number(match[1]));
  assert.deepEqual(literals, [ADMISSION_BUDGET_MS], `admission budget constants: ${JSON.stringify(literals)}`);
  assert.equal([...source.matchAll(/budgetMs:\s*\d+/gu)].length, 0, "no admission deadline carries its own literal");
  const sites = [...source.matchAll(/admissionDeadline:\s*\{\s*startMs:\s*HOOK_ENTRY_MS,\s*budgetMs:\s*ADMISSION_BUDGET_MS\s*\}/gu)].length;
  assert.equal(sites, 2, `the queue preparation and the host-state preparation both read the constant (${sites} sites)`);
});
manualCheck("GD74 the shipped hooks.json timeout of the dispatch guard is at least the admission budget plus 20 s", () => {
  // C71-S3: the dispatch guard runs inside the PreToolUse dispatcher family, so the host timeout that bounds it is the timeout of every
  // entry that reaches it (read through the table), and it is reached exactly once per subagent tool.
  const preToolUse = JSON.parse(readFileSync(join(dirname(GUARD), "hooks.json"), "utf8")).hooks?.PreToolUse ?? [];
  for (const tool of ["Task", "Agent", "Workflow"]) {
    const reaching = preToolUse.filter((entry) => guardIdsReaching([entry], tool).includes("dispatch"));
    assert.equal(reaching.length, 1, `${tool}: entries reaching guard-dispatch: ${reaching.length}`);
    assert.equal(guardIdsReaching(preToolUse, tool).filter((id) => id === "dispatch").length, 1, `${tool}: guard-dispatch runs once`);
    for (const hook of reaching[0].hooks) {
      assert.ok(hook.timeout >= ADMISSION_BUDGET_MS / 1000 + 20, `${tool}: hook timeout ${hook.timeout}s is below the admission budget plus 20 s`);
    }
  }
});

// D183 (PO 2026-10-29, option a): a Claude Agent prompt may carry the generator marker line and ONE pointer line to the generated
// briefing file; the guard verifies the file and answers the PreToolUse event with updatedInput.prompt = the file text.
// Briefings come from the real generator (generatedItemFixture); no test forges a marker.
function runAtOut(payload, root) {
  const res = spawnSync(process.execPath, [GUARD], { input: JSON.stringify(payload), encoding: "utf8", env: { ...process.env, CLAUDE_PROJECT_DIR: root } });
  return { code: res.status, stderr: res.stderr ?? "", stdout: res.stdout ?? "" };
}
const sha256Of = (text) => createHash("sha256").update(text, "utf8").digest("hex");
const markerLineOf = (text) => text.split("\n").find((line) => line.startsWith("<!-- pipeline-briefing-generator:v1 sha256="));
function pointerFixture(governed, { path = "scratch/briefing-d183.md", digest } = {}) {
  writeFileSync(join(governed.root, "scratch", "briefing-d183.md"), governed.text);
  return `${markerLineOf(governed.text)}\npipeline-briefing-file: ${path} sha256=${digest ?? sha256Of(governed.text)}\n`;
}
const pointerDispatch = (governed, prompt, toolUseId) => { const dispatch = generatedDispatch(governed, toolUseId, {}); dispatch.tool_input.prompt = prompt; return dispatch; };

manualCheck("GD75 allow  D183: a pointer prompt (marker line + pipeline-briefing-file line) is admitted and the PreToolUse answer carries updatedInput.prompt equal to the verified file text, every other tool input field kept", () => {
  const governed = generatedItemFixture();
  const payload = pointerDispatch(governed, pointerFixture(governed), "gd75");
  const { code, stderr, stdout } = runAtOut(payload, governed.root);
  assert.equal(code, ALLOW, `exit ${code} -- ${stderr.trim().slice(0, 300)}`);
  const answer = JSON.parse(stdout);
  assert.equal(answer.hookSpecificOutput.hookEventName, "PreToolUse");
  assert.equal(answer.hookSpecificOutput.permissionDecision, "allow");
  assert.equal(answer.hookSpecificOutput.updatedInput.prompt, governed.text, "the child must receive exactly the file bytes");
  assert.equal(answer.hookSpecificOutput.updatedInput.subagent_type, "pipeline-core:goldfish-implementor");
  assert.equal(answer.hookSpecificOutput.updatedInput.model, "sonnet");
});

manualCheck("GD75b allow  D183 x E1: an admitted pointer prompt leaves the same pending host-commit state as the inline briefing (the child's stop finds it)", () => {
  const inline = generatedItemFixture();
  const inlineRun = runAtOut(generatedDispatch(inline, "gd75b-inline", {}), inline.root);
  assert.equal(inlineRun.code, ALLOW, `inline exit ${inlineRun.code} -- ${inlineRun.stderr.trim().slice(0, 300)}`);
  const pointed = generatedItemFixture();
  const pointerRun = runAtOut(pointerDispatch(pointed, pointerFixture(pointed), "gd75b-pointer"), pointed.root);
  assert.equal(pointerRun.code, ALLOW, `pointer exit ${pointerRun.code} -- ${pointerRun.stderr.trim().slice(0, 300)}`);
  assert.equal(pendingNativeStates(inline.root).length, 1, `inline leaves one pending state: ${inlineRun.stderr.slice(0, 300)}`);
  assert.equal(pendingNativeStates(pointed.root).length, 1, `a pointer prompt must leave one pending state too: ${pointerRun.stderr.slice(0, 400)}`);
});

manualCheck("GD76 block  D183: a pointer with a wrong digest is refused DBG-REF-DIGEST, and a file modified after generation is refused DBG-REF-DIGEST", () => {
  const governed = sharedRefusalFixture();
  const wrong = runAtOut(pointerDispatch(governed, pointerFixture(governed, { digest: "0".repeat(64) }), "gd76a"), governed.root);
  assert.equal(wrong.code, BLOCK, wrong.stderr.slice(0, 300));
  assert.ok(wrong.stderr.includes("DBG-REF-DIGEST"), wrong.stderr.slice(0, 300));
  const prompt = pointerFixture(governed);
  writeFileSync(join(governed.root, "scratch", "briefing-d183.md"), `${governed.text}\nAn extra line added after generation.\n`);
  const changed = runAtOut(pointerDispatch(governed, prompt, "gd76b"), governed.root);
  assert.equal(changed.code, BLOCK, changed.stderr.slice(0, 300));
  assert.ok(changed.stderr.includes("DBG-REF-DIGEST"), changed.stderr.slice(0, 300));
});

manualCheck("GD77 block  D183: a pointer path outside scratch/ or with a .. segment, or a missing file, is refused DBG-REF-PATH", () => {
  const governed = sharedRefusalFixture();
  for (const path of ["docs/briefing-d183.md", "scratch/../docs/briefing-d183.md", "/etc/hosts", "scratch/missing-d183.md"]) {
    const { code, stderr } = runAtOut(pointerDispatch(governed, pointerFixture(governed, { path }), "gd77"), governed.root);
    assert.equal(code, BLOCK, `${path}: ${stderr.slice(0, 300)}`);
    assert.ok(stderr.includes("DBG-REF-PATH"), `${path}: ${stderr.slice(0, 300)}`);
  }
});

manualCheck("GD78 block  D183: a pointer plus inline briefing text in one prompt is refused DBG-REF-AMBIGUOUS", () => {
  const governed = sharedRefusalFixture();
  const { code, stderr } = runAtOut(pointerDispatch(governed, `${pointerFixture(governed)}${governed.text}`, "gd78"), governed.root);
  assert.equal(code, BLOCK, stderr.slice(0, 300));
  assert.ok(stderr.includes("DBG-REF-AMBIGUOUS"), stderr.slice(0, 300));
});

manualCheck("GD79 allow  D183: an inline full-text generated prompt behaves as before (admitted, no updatedInput answer)", () => {
  const governed = generatedItemFixture();
  const { code, stderr, stdout } = runAtOut(generatedDispatch(governed, "gd79", {}), governed.root);
  assert.equal(code, ALLOW, stderr.slice(0, 300));
  assert.equal(stdout, "", "an inline prompt gets no PreToolUse answer");
});

manualCheck("GD80 block  D183: a pointer carried by a Workflow script, a Codex spawn_agent message or an Antigravity Subagents prompt is refused DBG-REF-CARRIER", () => {
  const governed = sharedRefusalFixture();
  const pointer = pointerFixture(governed);
  const workflow = runAtOut({ cwd: governed.root, session_id: "gd80", tool_name: "Workflow", tool_input: { script: `agent({ agentType: "pipeline-core:goldfish-implementor", prompt: ${JSON.stringify(pointer)} })` } }, governed.root);
  const codex = runAtOut({ cwd: governed.root, session_id: "gd80", tool_name: "spawn_agent", tool_input: { agent_type: "pipeline-core:goldfish-implementor", message: pointer } }, governed.root);
  const anti = runAtOut({ cwd: governed.root, session_id: "gd80", tool_name: "Agent", tool_input: { Subagents: [{ TypeName: "pipeline-core:goldfish-implementor", Model: "flash", Prompt: pointer }] } }, governed.root);
  for (const [name, result] of [["workflow", workflow], ["codex", codex], ["antigravity", anti]]) {
    assert.equal(result.code, BLOCK, `${name}: ${result.stderr.slice(0, 300)}`);
    assert.ok(result.stderr.includes("DBG-REF-CARRIER"), `${name}: ${result.stderr.slice(0, 300)}`);
  }
});

// C31-M10 (L13): a retyped briefing that differs by one character is still refused DBG-GENERATED-DIGEST-MISMATCH (no pointer route for a non-Claude
// carrier, no loosening), but the refusal now names the first differing line and column and orders the generated file to be copied verbatim.
manualCheck("GD80b block  C31-M10: a one-character edit of a generated briefing names the first differing line and column and the file to copy; the unedited text is admitted", () => {
  const governed = generatedItemFixture();
  writeFileSync(join(governed.root, "scratch", "briefing-m10.md"), governed.text);
  const lines = governed.text.split("\n");
  const lineIndex = lines.findIndex((line) => line.includes("Fixture goal text."));
  const column = lines[lineIndex].indexOf("Fixture goal text.") + "Fixture goal text".length + 1;
  const edited = runAtOut(generatedDispatch({ root: governed.root, text: governed.text.replace("Fixture goal text.", "Fixture goal text!") }, "gd80b-edit", {}), governed.root);
  assert.equal(edited.code, BLOCK, edited.stderr.slice(0, 400));
  assert.ok(edited.stderr.includes("DBG-GENERATED-DIGEST-MISMATCH"), edited.stderr.slice(0, 400));
  assert.ok(edited.stderr.includes(`first difference at line ${lineIndex + 1}, column ${column}:`), edited.stderr.slice(0, 600));
  assert.ok(edited.stderr.includes("copy the briefing from scratch/briefing-m10.md verbatim instead of retyping it"), edited.stderr.slice(0, 600));
  assert.equal(edited.stderr.includes(governed.root), false, "the refusal names no absolute path");
  // A lost final newline alone stays admitted; the same text with the file present is admitted unchanged.
  const exact = runAtOut(generatedDispatch(governed, "gd80b-exact", {}), governed.root);
  assert.equal(exact.code, ALLOW, exact.stderr.slice(0, 400));
});
manualCheck("GD80c block  C31-M10: an edited generated briefing with no file under scratch/ keeps the old refusal and names the generate command to rerun", () => {
  const governed = generatedItemFixture();
  const edited = runAtOut(generatedDispatch({ root: governed.root, text: governed.text.replace("Fixture goal text.", "Fixture goal text!") }, "gd80c", {}), governed.root);
  assert.equal(edited.code, BLOCK, edited.stderr.slice(0, 400));
  assert.ok(edited.stderr.includes("DBG-GENERATED-DIGEST-MISMATCH"), edited.stderr.slice(0, 400));
  assert.ok(edited.stderr.includes("the Goldfish briefing was changed after the generator rendered it;"), edited.stderr.slice(0, 400));
  assert.ok(/no generated briefing file under scratch\/ carries this marker; rerun `node [^`]*dispatch-briefing\.mjs build --package <package\.json> --out scratch\/briefing-<dispatch-id>\.md`/u.test(edited.stderr), edited.stderr.slice(0, 600));
  assert.equal(edited.stderr.includes("first difference"), false);
});

// G20-48 (live Antigravity greenfield 2026-11-07): a briefing the generator built with --runner antigravity was refused
// DBG-GENERATED-BINDING-REQUIRED by every consumer, because the binding parser admitted only the claude and codex runners. No
// admit case existed for an Antigravity Goldfish; this one walks the whole guard with the real generator and the host's own
// spelling (bare TypeName, Model "flash", Workspace "branch") and must be ADMITTED.
function generatedAntigravityItemFixture() {
  const root = realpathSync(mkdtempSync(join(nativeContractFixtureParent(), "guard-dispatch-agy-generated-")));
  generatedFixtureRoots.push(root);
  prepareApprovedItemCourseFixture({ root, calibrationExtra: { handover: "docs/state.md" } });
  recordConsentGiven({ rootDir: root });
  mkdirSync(join(root, "scratch"), { recursive: true });
  writeFileSync(join(root, "scratch", "pkg.json"), JSON.stringify({
    id: ITEM_BACKGROUND_SLICE, item: "unit-item", criterion: "AC-1", agentType: "goldfish-implementor", runner: "antigravity", modelId: "flash", modelWhy: "role default",
    check: "src/change.test.mjs", paths: ["src/change.mjs"], spec: "specs/unit/spec.md", title: "Fixture title", ac: "AC-1", goal: "Fixture goal text.",
    context: ["`src/change.mjs` -- the module."], targeted: ["`node --test src/change.test.mjs` (green)"], forbidden: ["Fixture forbidden rule."], stops: ["Fixture stop rule."],
  }));
  const built = runDispatchBriefing(["build", "--root", root, "--package", "scratch/pkg.json"], {
    observePreflight: () => ({ rulesetSource: { selectedPlugin: { id: "pipeline-core", version: "9.9.9+test" }, loadedIdentity: { status: "available", algorithm: "content-sha256", value: "c".repeat(64) } } }),
    resolveBaseline: () => ({ status: "ready", entries: [] }),
    antigravityRoute: () => "flash",
  });
  assert.equal(built.ok, true, `the generator must build the Antigravity fixture briefing -- ${JSON.stringify(built).slice(0, 400)}`);
  return { root, text: built.text };
}
manualCheck("GD20c allow  G20-48: an item-governed generated ANTIGRAVITY Goldfish dispatch (bare TypeName, Model flash, Workspace branch) is admitted", () => {
  const governed = generatedAntigravityItemFixture();
  // The default (host-commit) parser keeps refusing it (A18-M1C); the admission opts in (G20-48).
  assert.equal(parseNativeGoldfishBriefing(governed.text).ok, false, "the default host parser still refuses an Antigravity binding");
  assert.equal(parseNativeGoldfishBriefing(governed.text, { runners: ["claude", "codex", "antigravity"] }).ok, true, "the admission runner set parses it");
  // The adapted payload of antigravity-pretool-guard: no session_id, the host conversation as antigravity_conversation_id (G20-49).
  const result = runAtOut({ cwd: governed.root, antigravity_conversation_id: "32f30ca6-8c1e-47dc-876e-00dec48d273d", tool_name: "Agent",
    tool_input: { Subagents: [{ TypeName: "goldfish-implementor", Role: "Goldfish Implementor", Model: "flash", Workspace: "branch", Prompt: governed.text }] } }, governed.root);
  assert.equal(result.code, ALLOW, `exit ${result.code} (expected ${ALLOW}) -- ${result.stderr.trim().slice(0, 600)}`);
  assert.ok(!result.stderr.includes("BLOCKED"), result.stderr.slice(0, 600));
});

// C30D-G3 (AC-108): a Critic briefing is handed over as a verified pointer. The Critic's own file (fill step output) carries the Critic
// generator marker; the guard expands it BEFORE every consumer, so each later check judges exactly the text an inline paste would carry.
const CRITIC_FINAL_DIR = "scratch/critic-briefing/aaaaaaaaaaaa-bbbbbbbbbbbb";
function criticBodyText(extra = "") {
  const filled = filledTemplateBody("templates/prompts/critic-review.md", { modelId: "claude-sonnet-5", effort: "max" });
  return `${filled.endsWith("\n") ? filled : `${filled}\n`}${extra}`;
}
function criticPointerFixture(body, { dir = CRITIC_FINAL_DIR, name = "critic.final.md", path } = {}) {
  const text = criticRef.stampCriticBriefing(body);
  mkdirSync(join(bindingRepo, dir), { recursive: true });
  writeFileSync(join(bindingRepo, dir, name), text);
  return { text, prompt: criticRef.renderPointerPrompt({ text, path: path ?? `${dir}/${name}` }) };
}
const criticCall = (id, prompt, subagentType = "pipeline-core:critic") => ({ tool_use_id: id, tool_name: "Agent", tool_input: { subagent_type: subagentType, model: "sonnet", prompt } });

manualCheck("GD81 allow  C30D-G3: a Critic pointer prompt is admitted and the PreToolUse answer carries updatedInput.prompt equal to the filled body (no marker line), every other field kept", () => {
  const body = criticBodyText();
  const { prompt } = criticPointerFixture(body);
  const { code, stderr, stdout } = runAtOut(criticCall("gd81", prompt), bindingRepo);
  assert.equal(code, ALLOW, `exit ${code} -- ${stderr.trim().slice(0, 300)}`);
  const answer = JSON.parse(stdout);
  assert.equal(answer.hookSpecificOutput.permissionDecision, "allow");
  assert.equal(answer.hookSpecificOutput.updatedInput.prompt, body, "the Critic receives the filled briefing exactly, the way an inline paste would carry it");
  assert.equal(answer.hookSpecificOutput.updatedInput.subagent_type, "pipeline-core:critic");
  assert.equal(answer.hookSpecificOutput.updatedInput.model, "sonnet");
});

manualCheck("GD82 differential  C30D-G3: the same Critic text by pointer and inline gives the same exit, the same findings text and the same advisor-prohibition binding digest; a claims list is refused by pointer with the inline code", () => {
  const body = criticBodyText(`- ${ADVISOR_PROHIBITION_LINE} (MP-26)\n`);
  const inline = runAtOut(criticCall("gd82-inline", body), bindingRepo);
  const pointed = runAtOut(criticCall("gd82-pointer", criticPointerFixture(body).prompt), bindingRepo);
  assert.equal(inline.code, ALLOW, inline.stderr.slice(0, 300));
  assert.equal(pointed.code, inline.code, pointed.stderr.slice(0, 300));
  assert.equal(pointed.stderr, inline.stderr, "no check sees a different text");
  const digestOf = (id) => JSON.parse(readFileSync(join(bindingRepo, ".git", "agent-pipeline", "advisor-prohibition", "pending", `${createHash("sha256").update(id).digest("hex")}.json`), "utf8")).bindings[0].promptSha256;
  assert.equal(digestOf("gd82-pointer"), digestOf("gd82-inline"), "the binding digest is taken over the expanded text");
  const contaminated = criticBodyText("\nWHAT THE CHANGE CLAIMS (verify each):\n 1. x\n");
  const inlineBlocked = runAtOut(criticCall("gd82c-inline", contaminated), bindingRepo);
  const pointerBlocked = runAtOut(criticCall("gd82c-pointer", criticPointerFixture(contaminated).prompt), bindingRepo);
  assert.equal(inlineBlocked.code, BLOCK, inlineBlocked.stderr.slice(0, 300));
  assert.equal(pointerBlocked.code, BLOCK, pointerBlocked.stderr.slice(0, 300));
  assert.ok(pointerBlocked.stderr.includes("DISPATCH-CONTAMINATION-CLAIMS-LIST") && inlineBlocked.stderr.includes("DISPATCH-CONTAMINATION-CLAIMS-LIST"), pointerBlocked.stderr.slice(0, 300));
});

manualCheck("GD83 block  C30D-G3: an edited Critic file, an open <FILL> slot, a file outside scratch/critic-briefing/ and a .. segment keep DBG-REF-DIGEST / DBG-REF-PATH", () => {
  const body = criticBodyText();
  const edited = criticPointerFixture(body, { name: "critic-edited.final.md" });
  writeFileSync(join(bindingRepo, CRITIC_FINAL_DIR, "critic-edited.final.md"), `${edited.text}An extra line added after the fill step.\n`);
  const open = criticPointerFixture(`${body}- model: <FILL MODEL_ID: the concrete model id the dispatch call passes as model>\n`, { name: "critic-open.final.md" });
  const outside = criticPointerFixture(body, { dir: "scratch", name: "critic-outside.final.md" });
  const dotdot = criticPointerFixture(body, { name: "critic-dotdot.final.md", path: `${CRITIC_FINAL_DIR}/../critic-briefing/aaaaaaaaaaaa-bbbbbbbbbbbb/critic-dotdot.final.md` });
  for (const [label, prompt, expected] of [["edited", edited.prompt, "DBG-REF-DIGEST"], ["open slot", open.prompt, "DBG-REF-DIGEST"], ["outside", outside.prompt, "DBG-REF-PATH"], ["dotdot", dotdot.prompt, "DBG-REF-PATH"]]) {
    const { code, stderr } = runAtOut(criticCall(`gd83-${label}`, prompt), bindingRepo);
    assert.equal(code, BLOCK, `${label}: ${stderr.slice(0, 300)}`);
    assert.ok(stderr.includes(expected), `${label}: ${stderr.slice(0, 300)}`);
  }
});

manualCheck("GD84 block  C30D-G3: a Critic marker on a Goldfish role and a Critic pointer plus inline text are refused DBG-REF-AMBIGUOUS", () => {
  const { prompt } = criticPointerFixture(criticBodyText(), { name: "critic-role.final.md" });
  const wrongRole = runAtOut(criticCall("gd84-role", prompt, "pipeline-core:goldfish-implementor"), bindingRepo);
  assert.equal(wrongRole.code, BLOCK, wrongRole.stderr.slice(0, 300));
  assert.ok(wrongRole.stderr.includes("DBG-REF-AMBIGUOUS"), wrongRole.stderr.slice(0, 300));
  const mixed = runAtOut(criticCall("gd84-mixed", `${prompt}${criticBodyText()}`), bindingRepo);
  assert.equal(mixed.code, BLOCK, mixed.stderr.slice(0, 300));
  assert.ok(mixed.stderr.includes("DBG-REF-AMBIGUOUS"), mixed.stderr.slice(0, 300));
});

manualCheck("GD85 block  C30D-G3: a Critic pointer carried by a Workflow script, a Codex spawn_agent message or an Antigravity Subagents prompt is refused DBG-REF-CARRIER", () => {
  const { prompt } = criticPointerFixture(criticBodyText(), { name: "critic-carrier.final.md" });
  const workflow = runAtOut({ cwd: bindingRepo, session_id: "gd85", tool_name: "Workflow", tool_input: { script: `agent({ agentType: "pipeline-core:critic", prompt: ${JSON.stringify(prompt)} })` } }, bindingRepo);
  const codex = runAtOut({ cwd: bindingRepo, session_id: "gd85", tool_name: "spawn_agent", tool_input: { agent_type: "pipeline-core:critic", message: prompt } }, bindingRepo);
  const anti = runAtOut({ cwd: bindingRepo, session_id: "gd85", tool_name: "Agent", tool_input: { Subagents: [{ TypeName: "pipeline-core:critic", Prompt: prompt }] } }, bindingRepo);
  for (const [name, result] of [["workflow", workflow], ["codex", codex], ["antigravity", anti]]) {
    assert.equal(result.code, BLOCK, `${name}: ${result.stderr.slice(0, 300)}`);
    assert.ok(result.stderr.includes("DBG-REF-CARRIER"), `${name}: ${result.stderr.slice(0, 300)}`);
  }
});

// C71 F4 (ADR-0024 addendum 2026-11-29, AC-264): the high-risk Critic is dispatched over the same Critic pointer route as the normal Critic, and
// no other agent type is admitted for a Critic marker. The pointer is the documented Claude route, so a high-risk Critic that needed the
// full briefing text inline could not be dispatched the way every Critic is.
manualCheck("GD86 allow/block  C71-F4/R: a Critic pointer is admitted for critic-high-risk as for critic; the hook ALLOWS it for a touched signed zone, refuses an untouched range; other types keep DBG-REF-AMBIGUOUS", () => {
  const body = criticBodyText();
  const { prompt } = criticPointerFixture(body, { name: "critic-high-risk.final.md" });
  for (const type of ["pipeline-core:critic", "pipeline-core:critic-high-risk"]) {
    const loaded = criticRef.loadReferencedBriefing({ root: bindingRepo, prompt, subagentType: type });
    assert.equal(loaded.ok, true, `${type}: ${JSON.stringify(loaded)}`);
    assert.equal(loaded.text, body, `${type}: the loader hands back the filled body without its marker line`);
  }
  for (const type of ["pipeline-core:critic-high-risk-2", "pipeline-core:critic-x", "pipeline-core:goldfish-implementor", "critic-high-risk", "pipeline-core:Critic-High-Risk", undefined, null]) {
    const loaded = criticRef.loadReferencedBriefing({ root: bindingRepo, prompt, subagentType: type });
    assert.equal(loaded.ok, false, `${String(type)} must not be admitted`);
    assert.equal(loaded.code, "DBG-REF-AMBIGUOUS", `${String(type)}: ${JSON.stringify(loaded)}`);
  }
  // C71 R (follow-up 1 of C71-F4): the carrier admission now names pipeline-core:critic-high-risk, so a high-risk Critic POINTER dispatch whose reviewed range
  // touches a zone of the signed Spec is ALLOWED end to end (the Opus route: model opus, effort xhigh) and the Critic receives the expanded briefing.
  const zone = mkdtempSync(join(repoRoot, "scratch", "guard-dispatch-zone-"));
  process.once("exit", () => rmSync(zone, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", ...args], { cwd: zone, encoding: "utf8" }).trim();
  git("init", "-q");
  mkdirSync(join(zone, ".claude"), { recursive: true });
  recordConsentGiven({ rootDir: zone });
  writeFileSync(join(zone, ".claude", "pipeline.yaml"), "schema: pipeline.manifest.v0\n");
  const zoneSpec = "# Spec\n\n## Critical zones\n\n- `plugins/**` — the guard code of the plugin\n\n## Other\n\ntext\n";
  mkdirSync(join(zone, "specs", "f"), { recursive: true });
  mkdirSync(join(zone, "plugins", "x"), { recursive: true });
  writeFileSync(join(zone, "specs", "f", "spec.md"), zoneSpec);
  writeFileSync(join(zone, "README.md"), "one\n");
  git("add", "--", "."); git("commit", "-q", "-m", "base");
  const zoneBase = git("rev-parse", "--short=12", "HEAD");
  writeFileSync(join(zone, ".claude", "pipeline-state.json"), JSON.stringify({ schema: "pipeline.state.v0", planApproved: true, planApproval: { schema: "pipeline.plan-approval.v9", designApprovalBinding: { sources: { spec: { path: "specs/f/spec.md", sha256: sha256Of(zoneSpec) } } } } }));
  writeFileSync(join(zone, "plugins", "x", "hook.mjs"), "export {};\n");
  git("add", "--", "plugins"); git("commit", "-q", "-m", "touch the zone");
  const zoneTouched = git("rev-parse", "--short=12", "HEAD");
  writeFileSync(join(zone, "README.md"), "two\n");
  git("add", "--", "README.md"); git("commit", "-q", "-m", "docs only");
  const zoneDocs = git("rev-parse", "--short=12", "HEAD");
  const zoneBody = (range) => {
    const text = body.replace(/Batch scope \(MP-07\): FILLED/u, `Batch scope (MP-07): the reviewed range ${range}, one batch.`).replace(/Spec \(the contract\): FILLED/u, "Spec (the contract): specs/f/spec.md");
    assert.notEqual(text, body, "the template's Batch scope and Spec lines were not filled with FILLED -- the fixture is stale");
    return text;
  };
  const zonePointer = (range, name) => {
    const text = criticRef.stampCriticBriefing(zoneBody(range));
    mkdirSync(join(zone, CRITIC_FINAL_DIR), { recursive: true });
    writeFileSync(join(zone, CRITIC_FINAL_DIR, name), text);
    return criticRef.renderPointerPrompt({ text, path: `${CRITIC_FINAL_DIR}/${name}` });
  };
  const opusCall = (id, range, name) => ({ tool_use_id: id, tool_name: "Agent", tool_input: { subagent_type: "pipeline-core:critic-high-risk", model: "opus", effort: "xhigh", prompt: zonePointer(range, name) } });
  const allowed = runAtOut(opusCall("gd86-zone", `${zoneBase}..${zoneTouched}`, "critic-zone-touched.final.md"), zone);
  assert.equal(allowed.code, ALLOW, `a high-risk Critic with a touched signed zone is admitted -- ${allowed.stderr.trim().slice(-700)}`);
  const answer = JSON.parse(allowed.stdout).hookSpecificOutput;
  assert.equal(answer.permissionDecision, "allow");
  assert.equal(answer.updatedInput.prompt, zoneBody(`${zoneBase}..${zoneTouched}`), "the Critic receives the expanded briefing, not the pointer");
  assert.equal(answer.updatedInput.subagent_type, "pipeline-core:critic-high-risk");
  assert.equal(answer.updatedInput.model, "opus");
  // The carrier admission is no bypass of the zone rule: the same type over a range that touches no zone is still refused.
  const untouched = runAtOut(opusCall("gd86-docs", `${zoneTouched}..${zoneDocs}`, "critic-zone-docs.final.md"), zone);
  assert.equal(untouched.code, BLOCK, untouched.stderr.slice(0, 300));
  assert.ok(untouched.stderr.includes("DISPATCH-CRITIC-HIGH-RISK-NO-ZONE"), untouched.stderr.slice(0, 300));
  // The high-risk Critic is judged like the normal Critic everywhere else too: a freehand prompt gets the template-shape warning and a claims list is refused with the same code.
  const freehand = runAtOut(criticCall("gd86-freehand", "Review the change and tell me what you think.", "pipeline-core:critic-high-risk"), bindingRepo);
  assert.ok(freehand.stderr.includes("GUARD-DISPATCH-PROMPT-NOT-TEMPLATE-SHAPED"), freehand.stderr.slice(0, 400));
  const claims = runAtOut(criticCall("gd86-claims", criticBodyText("\nWHAT THE CHANGE CLAIMS (verify each):\n 1. x\n"), "pipeline-core:critic-high-risk"), bindingRepo);
  assert.equal(claims.code, BLOCK, claims.stderr.slice(0, 300));
  assert.ok(claims.stderr.includes("DISPATCH-CONTAMINATION-CLAIMS-LIST"), claims.stderr.slice(0, 300));
  const lookalike = runAtOut(criticCall("gd86-lookalike", prompt, "pipeline-core:critic-high-risk-2"), bindingRepo);
  assert.equal(lookalike.code, BLOCK, lookalike.stderr.slice(0, 300));
  assert.ok(lookalike.stderr.includes("DBG-REF-AMBIGUOUS"), lookalike.stderr.slice(0, 300));
});

// C75 L1 (T-B27, AC-264 closest accepted criterion, PRD and Spec unchanged): the Antigravity Critic envelope carries `plugin-view: <12 character id>` (lib/critic-briefing-build.mjs);
// the dispatch gate compares it with the content id of the plugin root this hook runs from and refuses a different view, naming the refresh and the rebuild.
manualCheck("GD87 block  C75 L1 T-B27: an Antigravity dispatch whose plugin-view row differs from the installed plugin is refused DISPATCH-PLUGIN-VIEW-STALE naming the refresh and the rebuild; the matching row, no row and a Claude dispatch are not", () => {
  const installed = snapshotPhysicalPluginRoot(join(dirname(fileURLToPath(import.meta.url)), "..")).contentSha256;
  const same = installed.slice(0, 12);
  const other = `${same.startsWith("0") ? "1" : "0"}${same.slice(1)}`;
  const agy = (prompt) => ({ tool_name: "invoke_subagent", tool_input: { Subagents: [{ TypeName: "critic", Prompt: prompt }] } });
  const matching = runAtOut(agy(`${CLEAN_CRITIC}\nplugin-view: ${same}`), bindingRepo);
  assert.equal(matching.code, ALLOW, matching.stderr.slice(0, 300));
  const stale = runAtOut(agy(`${CLEAN_CRITIC}\nplugin-view: ${other}`), bindingRepo);
  assert.equal(stale.code, BLOCK, stale.stderr.slice(0, 300));
  for (const needle of ["DISPATCH-PLUGIN-VIEW-STALE", other, same, "install-agy.mjs", "--refresh", "pipeline-start-preflight.mjs", "prepare-dispatch.mjs"]) assert.ok(stale.stderr.includes(needle), `stderr missing "${needle}": ${stale.stderr.slice(0, 500)}`);
  const none = runAtOut(agy(CLEAN_CRITIC), bindingRepo);
  assert.equal(none.code, ALLOW, "a briefing without a plugin-view row (the envelope of another runner) is unaffected");
  const claude = runAtOut({ tool_name: "Task", tool_input: { subagent_type: "pipeline-core:critic", model: "sonnet", prompt: `${CLEAN_CRITIC}\nplugin-view: ${other}` } }, bindingRepo);
  assert.equal(claude.stderr.includes("DISPATCH-PLUGIN-VIEW-STALE"), false, "a Claude dispatch is never refused for a plugin view");
});

// C79 W1-2 (MAC18-4, QG-04 restated in place): 98 -> 99, GD88 for Antigravity research refusal guidance and reader-review carrier docs.
// C75 L1 (QG-04, restated in place): 97 -> 98, the one GD87 case for the plugin-view gate (T-B27).
// C72 W2-P (QG-04, restated in place): 96 -> 97, the one GD2j case for a hand-written delta readiness-reviewer briefing (C2).
// C71 F4 (QG-04, restated in place): 95 -> 96, the one GD86 case for the high-risk Critic pointer.
// QG-04 restatement (candidate 20b, G20-47/G20-48): the corpus grew by the Antigravity bare-name and generated-briefing cases.
// C23 (QG-04, restated in place): 85 -> 88, the three GD2-C23 cases for a call that carries an effort.
// C30D-G3 (QG-04, restated in place): 88 -> 93, the five GD81-GD85 cases for a Critic briefing handed over as a pointer.
// C31-M10 (QG-04, restated in place): 93 -> 95, the two GD80b/GD80c cases for the digest-mismatch refusal that names the first differing line.
manualCheck("GD88 block  MAC18-4: Antigravity runner-native research stays refused DISPATCH-WRITE-CARRIER-REQUIRED with readiness-reviewer guidance and reader-review SKILL names per-runner carriers", () => {
  const agyResearch = runAtOut({ tool_name: "invoke_subagent", tool_input: { Subagents: [{ TypeName: "research", Role: "Researcher", Model: "flash", Prompt: "Review docs." }] } }, bindingRepo);
  assert.equal(agyResearch.code, BLOCK, agyResearch.stderr.slice(0, 300));
  for (const needle of ["DISPATCH-WRITE-CARRIER-REQUIRED", "readiness-reviewer", "antigravity-native-dispatch-prepare.mjs", "reader-review"]) {
    assert.ok(agyResearch.stderr.includes(needle), `stderr missing "${needle}": ${agyResearch.stderr.slice(0, 500)}`);
  }
  const directResearch = runAtOut({ tool_name: "Agent", tool_input: { subagent_type: "research", model: "sonnet", prompt: "Review docs." } }, bindingRepo);
  assert.equal(directResearch.code, BLOCK, directResearch.stderr.slice(0, 300));
  assert.ok(directResearch.stderr.includes("DISPATCH-WRITE-CARRIER-REQUIRED"));
  assert.equal(directResearch.stderr.includes("reader-review"), false, "non-antigravity transport must not receive the Antigravity research note");
  const agyUnknown = runAtOut({ tool_name: "invoke_subagent", tool_input: { Subagents: [{ TypeName: "other-unknown", Role: "Other", Model: "flash", Prompt: "Review docs." }] } }, bindingRepo);
  assert.equal(agyUnknown.code, BLOCK, agyUnknown.stderr.slice(0, 300));
  assert.ok(agyUnknown.stderr.includes("DISPATCH-WRITE-CARRIER-REQUIRED"));
  assert.equal(agyUnknown.stderr.includes("reader-review"), false, "other unknown Antigravity types must not receive the research-specific note");
  const skill = readFileSync(join(repoRoot, "plugins", "pipeline-core", "skills", "reader-review", "SKILL.md"), "utf8");
  for (const needle of ["readiness-reviewer", "antigravity-native-dispatch-prepare.mjs", "DISPATCH-WRITE-CARRIER-REQUIRED", "Explore", "explorer"]) {
    assert.ok(skill.includes(needle), `reader-review/SKILL.md missing "${needle}"`);
  }
});

assert.equal(cases.length, 99,"the complete dispatch guard corpus must register before execution");
const completionFd = process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD === undefined
  ? openSync(devNull, "w")
  : Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD);
registerTestCaseCompletion({ cases: cases, fd: completionFd, maxBytes: Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_MAX_BYTES ?? "65536") });
