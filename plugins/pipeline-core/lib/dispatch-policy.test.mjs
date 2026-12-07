// SPDX-License-Identifier: SUL-1.0
/**
 * Dispatch preflight, unit level.
 *
 * DP1 is the actual 2026-08-06 briefing, shortened but with its real section headings. If
 * this check would not have refused that dispatch it is decoration, so that case comes
 * first and everything else is secondary.
 *
 * DP11/DP12 read the actual shipped templates rather than a hand-written stand-in. The
 * hand-written CLEAN_CRITIC/CLEAN_GOLDFISH fixtures above were what let a real adjacency bug
 * (F1, 2026-08-06 Critic round) ship green: they wrote `Model: claude-opus-5` in a shape
 * neither template uses, so a synthetic prompt passed while every real template-built
 * dispatch was refused. These two read `templates/prompts/` from disk, so a future edit to
 * either template's field wording is exactly what this suite exercises.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir, devNull } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { briefingRoutePath, evaluateBriefingRoute } from "../hooks/guard-dispatch.mjs";
import { readAgentMaxTurns } from "./dispatch-budget-binding.mjs";
import { CLOSING_ALLOWANCE } from "./dispatch-budget-core.mjs";
import { CRITIC_MAX_TURNS } from "./critic-split.mjs";
import { dispatchBudgetBinding, dispatchBudgetLineForRole, dispatchFindings } from "./dispatch-policy.mjs";
import { registerTestCaseCompletion } from "./test-case-completion.mjs";
import {
  ROLE_DISPATCH_REQUEST_SCHEMA,
  preflightRoleDispatch,
  runRoleDispatchBatch,
} from "./role-dispatch-preflight.mjs";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/** The dispatchable body of a prompt template: everything below its copy marker, with
 * placeholders filled the way a real Elephant fill would -- a concrete model identifier for
 * the two model fields, a neutral stand-in for everything else. */
function filledTemplateBody(relativePath) {
  const raw = readFileSync(join(repoRoot, relativePath), "utf8");
  const marker = "COPY EVERYTHING BELOW THIS LINE\n-->";
  const markerIndex = raw.indexOf(marker);
  assert.ok(markerIndex >= 0, `${relativePath}: copy marker not found -- template shape changed`);
  let body = raw.slice(markerIndex + marker.length);
  // AC-222 (P20-06D): Opus Critic now requires batch rationale; this examiner tests a cleanly filled template, so it uses the Sonnet default.
  body = body.replace(/\{\{MODEL_ID\}\}/g, "claude-sonnet-5");
  body = body.replace(/\{\{EFFORT\}\}/g, "max");
  body = body.replace(/\{\{MODEL_EFFORT[^{}]*\}\}/g, "claude-sonnet-5 / medium");
  body = body.replace(/\{\{TOOL_BUDGET[^{}]*\}\}/g, "≤24 tool uses");
  body = body.replace(/\{\{[^{}]*\}\}/g, "FILLED");
  return body;
}

const cases = [];
const check = (label, run) => {
  cases.push({ id: `DPT${String(cases.length + 1).padStart(2, "0")}`, name: label, run });
};
const codes = (result) => result.findings.map((f) => f.code).sort();

const REAL_BRIEFING = `Independent Critic review. Construct your own input from the refs and paths below.

CANDIDATE DIFF: git diff 754b32b..1568fe3

WHAT THE CHANGE CLAIMS (verify each against the code; treat every claim as unproven):
  1. A raw git push is authorized only by a detached Ed25519 signature.
  2. The signed subject binds candidate commit, tree, remote, destination ref.

ADVERSARIAL FOCUS (hunt first, report second):
  - Any route by which a state-file write alone yields an authorized push.
  - The relaxed main boundary, including cross-repo git -C.

EVIDENCE (reproduce, do not take on trust):
  node plugins/pipeline-core/hooks/guard-push.test.mjs

DISPATCH METADATA: model claude-opus-5, effort high.`;

// AC-222 (P20-06D): Opus Critic now requires batch rationale; this examiner tests missing-ruleset-SHA detection, so its Model line uses the Sonnet default.
const CLEAN_CRITIC = `Independent Critic review. Build your own input from the references below.

DIFF RANGE: 754b32b..1568fe3
SPEC: specs/sprint-nova-epic/spec.md
GUARDRAILS: guardrails/global.md guardrails/git.md
EVIDENCE ARTIFACTS: evidence/verify-latest.json evidence/security-latest.json
DECISION AUTHORITY: docs/adr/0056-push-approval-mode.md

TASK FRAME: project agent-pipeline; risk class high; rigor T2;
Ruleset-SHA: 0f38b425; Model: claude-sonnet-5; effort high.
- **Tool budget (hard cap, first-class field):** ≤24 tool uses.`;

const CLEAN_GOLDFISH = `## Briefing NVA-1: close the thing

### 1. Goal
The endpoint streams without OOM; AC-1..AC-3 pass.

### 2. Context files
- specs/x/spec.md

### 3. DoD checks
- Verify command: node harness/scripts/verify.mjs

### 4. Forbidden
- Do not touch unrelated files.

### 5. Stop conditions
- Tool budget reached.

### 6. Dispatch-Metadaten
Model: claude-sonnet-5; effort medium; Ruleset-SHA: 0f38b425.
- **Tool budget (TB-09, hard cap, first-class field):** ≤40 tool uses.`;

// DP1 -- the case this exists for.
check("DP1 the real 2026-08-06 briefing is refused", () => {
  const result = dispatchFindings({ subagentType: "pipeline-core:critic", prompt: REAL_BRIEFING });
  assert.equal(result.role, "critic");
  assert.deepEqual(codes(result), [
    "DBB-BASE-CAP-MISSING",
    "DISPATCH-CONTAMINATION-CLAIMS-LIST",
    "DISPATCH-CONTAMINATION-HUNT-LIST",
    "DISPATCH-CONTAMINATION-RERUN-COMMANDS",
    "DISPATCH-NO-RULESET-SHA",
  ]);
});

check("DP2 a references-only Critic dispatch passes", () => {
  assert.deepEqual(codes(dispatchFindings({ subagentType: "pipeline-core:critic", prompt: CLEAN_CRITIC })), []);
});

check("DP3 an expectation-conclusion is refused", () => {
  const prompt = `${CLEAN_CRITIC}\n\nNothing is expected here; it should pass.`;
  assert.ok(codes(dispatchFindings({ subagentType: "pipeline-core:critic", prompt })).includes("DISPATCH-CONTAMINATION-EXPECTATION"));
});

check("DP4 an implementor characterization is refused", () => {
  const prompt = `${CLEAN_CRITIC}\n\nThe deviation was flagged by the implementor already.`;
  assert.ok(codes(dispatchFindings({ subagentType: "pipeline-core:critic", prompt })).includes("DISPATCH-CONTAMINATION-IMPLEMENTOR-CHARACTERIZATION"));
});

check("DP5 a missing ruleset SHA is a finding on its own", () => {
  const prompt = CLEAN_CRITIC.replace(/Ruleset-SHA: \S+;\s*/, "");
  assert.deepEqual(codes(dispatchFindings({ subagentType: "pipeline-core:critic", prompt })), ["DISPATCH-NO-RULESET-SHA"]);
  const drResult = dispatchFindings({ subagentType: "pipeline-core:readiness-reviewer", prompt });
  assert.deepEqual(codes(drResult), ["DISPATCH-NO-RULESET-SHA"]);
  assert.match(drResult.findings[0].why, /prepare-dispatch\.mjs design-review/u);
  assert.match(drResult.findings[0].why, /never run `dispatch-briefing\.mjs binding` in draft/u);
});

check("DP6 a complete Goldfish briefing passes", () => {
  assert.deepEqual(codes(dispatchFindings({ subagentType: "pipeline-core:goldfish-implementor", prompt: CLEAN_GOLDFISH })), []);
});

check("DP7 an incomplete Goldfish briefing names what is missing", () => {
  const prompt = CLEAN_GOLDFISH.replace(/### 4\. Forbidden[\s\S]*?### 5\./, "### 5.");
  const result = dispatchFindings({ subagentType: "pipeline-core:goldfish-deep", prompt });
  assert.deepEqual(codes(result), ["DISPATCH-INCOMPLETE-BRIEFING"]);
  assert.match(result.findings[0].why, /FORBIDDEN/);
});

check("DP8 a Goldfish dispatch that names no model is refused", () => {
  const prompt = CLEAN_GOLDFISH.replace(/Model: \S+;\s*/, "");
  assert.ok(codes(dispatchFindings({ subagentType: "pipeline-core:goldfish-mechanic", prompt })).includes("DISPATCH-NO-MODEL"));
});

check("DP8b every budget-bearing role binds its declared cap before launch", () => {
  const fixtures = [
    ["critic", CLEAN_CRITIC],
    ["goldfish-implementor", CLEAN_GOLDFISH],
    ["goldfish-mechanic", CLEAN_GOLDFISH],
    ["goldfish-deep", CLEAN_GOLDFISH.replace("≤40 tool uses", "≤45 tool uses")],
  ];
  for (const [role, prompt] of fixtures) {
    assert.equal(codes(dispatchFindings({ subagentType: `pipeline-core:${role}`, prompt })).some((code) => code.startsWith("DBB-")), false, role);
    const rendered = prompt.replace(/^- \*\*Tool budget.*$/mu, dispatchBudgetLineForRole(role));
    assert.equal(codes(dispatchFindings({ subagentType: `pipeline-core:${role}`, prompt: rendered })).some((code) => code.startsWith("DBB-")), false, `${role} shared default`);
  }
  assert.equal(dispatchBudgetLineForRole("consult-advisor"), null);
});

check("DP8c budget-bearing roles reject missing, ambiguous and nonnumeric caps", () => {
  const noBudget = CLEAN_GOLDFISH.replace(/^- \*\*Tool budget.*\n?/mu, "");
  assert.ok(codes(dispatchFindings({ subagentType: "pipeline-core:goldfish-implementor", prompt: noBudget })).includes("DBB-BASE-CAP-MISSING"));
  assert.ok(codes(dispatchFindings({ subagentType: "pipeline-core:critic", prompt: `${CLEAN_CRITIC}\n- Tool budget: 10 tool uses.` })).includes("DBB-BASE-CAP-AMBIGUOUS"));
  assert.ok(codes(dispatchFindings({ subagentType: "pipeline-core:goldfish-deep", prompt: CLEAN_GOLDFISH.replace("≤40 tool uses", "forty tool uses") })).includes("DBB-BASE-CAP-NONNUMERIC"));
});

check("DP8d a role without an adopted budget field receives no fabricated budget finding", () => {
  const result = dispatchFindings({ subagentType: "pipeline-core:consult-advisor", prompt: "Inspect the supplied paths." });
  assert.equal(codes(result).some((code) => code.startsWith("DBB-")), false);
});

// DP9 -- roles with no template contract carry no requirement. Inventing one would refuse
// ordinary work in the name of a rule nobody wrote.
check("DP9 an unrelated subagent type is untouched", () => {
  const result = dispatchFindings({ subagentType: "general-purpose", prompt: "find where X is defined" });
  assert.equal(result.role, "other");
  assert.deepEqual(result.findings, []);
});

// DP10 -- the honest limit, asserted so the check is not read as semantic. The same steer
// in fresh prose passes. This raises the cost of the accident, not of a determined evasion.
check("DP10 a reworded steer passes -- the check is structural, not semantic", () => {
  const prompt = `${CLEAN_CRITIC}\n\nWhile reading, the boundary between repositories may repay a careful look.`;
  assert.deepEqual(codes(dispatchFindings({ subagentType: "pipeline-core:critic", prompt })), []);
});

// DP11 -- the real critic-review.md template, filled the way an Elephant fills it, must pass.
check("DP11 the real critic-review.md template, filled, passes", () => {
  const prompt = filledTemplateBody("templates/prompts/critic-review.md");
  const result = dispatchFindings({ subagentType: "pipeline-core:critic", prompt });
  assert.deepEqual(codes(result), []);
});

// DP12 -- the real goldfish-task.md template, filled, must pass.
check("DP12 the real goldfish-task.md template, filled, passes", () => {
  const prompt = filledTemplateBody("templates/prompts/goldfish-task.md");
  const result = dispatchFindings({ subagentType: "pipeline-core:goldfish-implementor", prompt });
  assert.deepEqual(codes(result), []);
});

check("DP13 every shipped role refuses an empty prompt before launch", () => {
  const roles = [
    "afk-claude-worker", "consult-advisor", "critic", "goldfish-deep",
    "goldfish-implementor", "goldfish-mechanic", "plan-verifier", "readiness-reviewer", "browser-verifier",
  ];
  for (const role of roles) {
    const result = dispatchFindings({ subagentType: `pipeline-core:${role}`, prompt: "" });
    assert.ok(codes(result).includes("DISPATCH-PROMPT-REQUIRED"), role);
  }
});

check("DP14 an unknown pipeline role is refused before launch", () => {
  const result = dispatchFindings({ subagentType: "pipeline-core:goldfish-typo", prompt: CLEAN_GOLDFISH });
  assert.deepEqual(codes(result), ["DISPATCH-ROLE-UNKNOWN"]);
});

check("DP15 Workflow requires the plugin prefix for every shipped role", () => {
  const roles = [
    "afk-claude-worker", "consult-advisor", "critic", "goldfish-deep",
    "goldfish-implementor", "goldfish-mechanic", "plan-verifier", "readiness-reviewer", "browser-verifier",
  ];
  for (const role of roles) {
    const prompt = role.includes("goldfish") ? CLEAN_GOLDFISH : role === "critic" ? CLEAN_CRITIC : "Inspect the supplied paths.";
    const result = dispatchFindings({ subagentType: role, prompt, transport: "workflow" });
    assert.ok(codes(result).includes("DISPATCH-AGENT-TYPE-PREFIX"), role);
  }
});

check("DP16 an unrelated host role remains outside the pipeline registry", () => {
  const result = dispatchFindings({ subagentType: "general-purpose", prompt: "find where X is defined", transport: "workflow" });
  assert.deepEqual(codes(result), []);
});

let dispatchFixture;
let commit;
let tree;
function ensureDispatchFixture() {
  if (dispatchFixture !== undefined) return;
  dispatchFixture = mkdtempSync(join(tmpdir(), "pipeline-role-dispatch-"));
  execFileSync("git", ["init", "-q"], { cwd: dispatchFixture });
  execFileSync("git", ["config", "user.email", "dispatch@example.invalid"], { cwd: dispatchFixture });
  execFileSync("git", ["config", "user.name", "Dispatch fixture"], { cwd: dispatchFixture });
  mkdirSync(join(dispatchFixture, "scratch"));
  writeFileSync(join(dispatchFixture, "input.txt"), "input\n");
  writeFileSync(join(dispatchFixture, "README.md"), "fixture\n");
  execFileSync("git", ["add", "input.txt", "README.md"], { cwd: dispatchFixture });
  execFileSync("git", ["commit", "-q", "-m", "fixture"], { cwd: dispatchFixture });
  commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dispatchFixture, encoding: "utf8" }).trim();
  tree = execFileSync("git", ["rev-parse", "HEAD^{tree}"], { cwd: dispatchFixture, encoding: "utf8" }).trim();
}
process.once("exit", () => {
  if (dispatchFixture !== undefined) rmSync(dispatchFixture, { recursive: true, force: true });
});
const roles = [
  "afk-claude-worker", "consult-advisor", "critic", "goldfish-deep",
  "goldfish-implementor", "goldfish-mechanic", "plan-verifier", "readiness-reviewer",
];
const promptFor = (role) => role.includes("goldfish") ? CLEAN_GOLDFISH : role === "critic" ? CLEAN_CRITIC : "Inspect input.txt with model codex; Ruleset-SHA: 0f38b425.";
const packetFor = (role, index, requiredPaths = ["input.txt"]) => {
    const requiredPathSha256 = Object.fromEntries(requiredPaths.map((path) => [
      path,
      path === "input.txt" ? createHash("sha256").update("input\n").digest("hex") : "0".repeat(64),
    ]));
    return {
      schema: ROLE_DISPATCH_REQUEST_SCHEMA,
      dispatchId: `dispatch-${index}`,
      transport: "direct",
      role: `pipeline-core:${role}`,
      prompt: promptFor(role),
      candidate: { commit, tree },
      requiredPaths,
      requiredPathSha256,
      resultPath: `scratch/result-${index}.json`,
    };
};
const fixtureCheck = (label, run) => check(label, async (t) => {
  ensureDispatchFixture();
  await run(t);
});
// Capability probe (WIN-SKIPS pattern): true only when a directory symlink is refused with EPERM,
// the native-Windows no-privilege host limitation. Any other error, or success, returns false so
// the case runs unchanged.
const SYMLINK_EPERM_SKIP_REASON = "host limitation: symlinkSync was refused with EPERM on this host (no symlink privilege); the symlink-parent replacement case was not run";
const symlinkRefusedWithEperm = () => {
  const probeRoot = mkdtempSync(join(tmpdir(), "pipeline-symlink-probe-"));
  try {
    mkdirSync(join(probeRoot, "target"));
    symlinkSync(join(probeRoot, "target"), join(probeRoot, "link"));
    return false;
  } catch (error) {
    return error?.code === "EPERM";
  } finally {
    rmSync(probeRoot, { recursive: true, force: true });
  }
};

  fixtureCheck("DP17 the common envelope rejects a stale candidate tree before launch", () => {
    const packet = packetFor("consult-advisor", 17);
    packet.candidate.tree = "0".repeat(40);
    const result = preflightRoleDispatch({ root: dispatchFixture, packet });
    assert.equal(result.code, "RDP-CANDIDATE-TREE");
    assert.equal(result.modelCalls, 0);
    assert.equal(result.launcherCalls, 0);
  });

  fixtureCheck("DP18 the common envelope rejects an unusable result destination", () => {
    const packet = packetFor("consult-advisor", 18);
    packet.resultPath = "missing-parent/result.json";
    assert.equal(preflightRoleDispatch({ root: dispatchFixture, packet }).code, "RDP-RESULT-DESTINATION");
  });

  fixtureCheck("DP18g one malformed packet reports independent static faults before launch", async () => {
    const packet = packetFor("consult-advisor", 187);
    packet.dispatchId = "INVALID ID";
    packet.candidate.tree = "not-an-oid";
    packet.requiredPathSha256["input.txt"] = "bad-digest";
    packet.resultPath = "../unsafe.json";
    let launches = 0;
    const result = await runRoleDispatchBatch({
      root: dispatchFixture,
      packets: [packet],
      launch: async () => { launches += 1; },
    });
    assert.equal(result.status, "rejected");
    assert.equal(result.preparations[0].code, "RDP-DISPATCH-ID");
    assert.deepEqual(result.preparations[0].findings, [
      { code: "RDP-DISPATCH-ID", field: "dispatchId" },
      { code: "RDP-CANDIDATE-SHAPE", field: "candidate" },
      { code: "RDP-REQUIRED-DIGESTS", field: "requiredPathSha256" },
      { code: "RDP-RESULT-PATH", field: "resultPath" },
    ]);
    assert.equal(result.modelCalls, 0);
    assert.equal(result.launcherCalls, 0);
    assert.equal(launches, 0);
  });

  fixtureCheck("DP18h independent role-policy faults are all log-safe and prelaunch", () => {
    const packet = packetFor("critic", 188);
    packet.prompt = "WHAT THE CHANGE CLAIMS\nADVERSARIAL FOCUS";
    const result = preflightRoleDispatch({ root: dispatchFixture, packet });
    assert.equal(result.status, "rejected");
    assert.equal(result.code, "DBB-BASE-CAP-MISSING");
    assert.deepEqual(result.findings.map(({ code }) => code), [
      "DBB-BASE-CAP-MISSING",
      "DISPATCH-CONTAMINATION-CLAIMS-LIST",
      "DISPATCH-CONTAMINATION-HUNT-LIST",
      "DISPATCH-NO-RULESET-SHA",
      "DISPATCH-NO-MODEL",
    ]);
    assert.ok(!JSON.stringify(result).includes(packet.prompt));
    assert.equal(result.modelCalls, 0);
    assert.equal(result.launcherCalls, 0);
  });

  fixtureCheck("DP18i independent missing candidate inputs and result destination are reported together", async () => {
    const packet = packetFor("consult-advisor", 189, ["absent-a.txt", "absent-b.txt"]);
    packet.resultPath = "missing-parent/result.json";
    let launches = 0;
    const result = await runRoleDispatchBatch({
      root: dispatchFixture,
      packets: [packet],
      launch: async () => { launches += 1; },
    });
    assert.equal(result.status, "rejected");
    assert.deepEqual(result.preparations[0].findings, [
      { code: "RDP-REQUIRED-PATH", field: "requiredPaths[0]" },
      { code: "RDP-REQUIRED-PATH", field: "requiredPaths[1]" },
      { code: "RDP-RESULT-DESTINATION", field: "resultPath" },
    ]);
    assert.equal(launches, 0);
    assert.equal(result.modelCalls, 0);
    assert.equal(result.launcherCalls, 0);
  });

  fixtureCheck("DP18j rejected candidate paths identify only a bounded index, never private names", () => {
    const privatePath = "private/customer-secret.md";
    const packet = packetFor("consult-advisor", 190, [privatePath]);
    const result = preflightRoleDispatch({ root: dispatchFixture, packet });
    assert.equal(result.status, "rejected");
    assert.equal(result.code, "RDP-REQUIRED-PATH");
    assert.equal(result.field, "requiredPaths[0]");
    assert.ok(!JSON.stringify(result).includes(privatePath));
    assert.equal(result.modelCalls, 0);
    assert.equal(result.launcherCalls, 0);
  });

  fixtureCheck("DP18b a coordinator-owned result root is validated separately from candidate inputs", () => {
    const resultRoot = mkdtempSync(join(tmpdir(), "pipeline-role-result-"));
    try {
      const packet = packetFor("consult-advisor", 182);
      packet.resultPath = "result.json";
      const prepared = preflightRoleDispatch({ root: dispatchFixture, resultRoot, packet });
      assert.equal(prepared.status, "prepared");
      writeFileSync(join(resultRoot, "occupied.json"), "occupied\n");
      packet.resultPath = "occupied.json";
      assert.equal(preflightRoleDispatch({ root: dispatchFixture, resultRoot, packet }).code, "RDP-RESULT-DESTINATION");
      assert.equal(preflightRoleDispatch({ root: dispatchFixture, resultRoot: join(resultRoot, "missing"), packet }).code, "RDP-RESULT-ROOT");
    } finally {
      rmSync(resultRoot, { recursive: true, force: true });
    }
  });

  fixtureCheck("DP18d explicit file destinations preserve the validated file contract", () => {
    const resultRoot = mkdtempSync(join(tmpdir(), "pipeline-role-explicit-result-"));
    try {
      const packet = packetFor("consult-advisor", 184);
      delete packet.resultPath;
      packet.resultDestination = { kind: "file", path: "result.json" };
      const prepared = preflightRoleDispatch({ root: dispatchFixture, resultRoot, packet });
      assert.equal(prepared.status, "prepared");
      assert.deepEqual(prepared.packet, packet);

      packet.resultDestination.path = "../result.json";
      const rejected = preflightRoleDispatch({ root: dispatchFixture, resultRoot, packet });
      assert.equal(rejected.code, "RDP-RESULT-PATH");
      assert.equal(rejected.field, "resultDestination.path");
      assert.equal(rejected.modelCalls, 0);
      assert.equal(rejected.launcherCalls, 0);
    } finally {
      rmSync(resultRoot, { recursive: true, force: true });
    }
  });

  fixtureCheck("DP18e return and stream destinations require no fabricated result path", () => {
    for (const [index, kind] of ["return", "stream"].entries()) {
      const packet = packetFor("consult-advisor", 185 + index);
      delete packet.resultPath;
      packet.resultDestination = { kind };
      const prepared = preflightRoleDispatch({
        root: dispatchFixture,
        resultRoot: join(dispatchFixture, "missing-result-root"),
        packet,
      });
      assert.equal(prepared.status, "prepared", kind);
      assert.deepEqual(prepared.packet.resultDestination, { kind });
      assert.equal("resultPath" in prepared.packet, false);
    }
  });

  fixtureCheck("DP18f malformed explicit destination forms fail closed through the batch runner", async () => {
    const malformedDestinations = [
      null,
      {},
      { kind: "file" },
      { kind: "return", path: "scratch/fake.json" },
      { kind: "stream", channel: "stdout" },
      { kind: "unknown" },
    ];
    let malformedLaunches = 0;
    const malformedResults = [];
    for (const [index, resultDestination] of malformedDestinations.entries()) {
      const packet = packetFor("consult-advisor", 190 + index);
      delete packet.resultPath;
      packet.resultDestination = resultDestination;
      malformedResults.push(await runRoleDispatchBatch({
        root: dispatchFixture,
        packets: [packet],
        launch: async () => { malformedLaunches += 1; },
      }));
    }
    for (const [index, rejectedBatch] of malformedResults.entries()) {
      const rejected = rejectedBatch.preparations[0];
      const resultDestination = malformedDestinations[index];
      assert.equal(rejectedBatch.code, "RDB-PREPARATION-FAILED", JSON.stringify(resultDestination));
      assert.equal(rejected.code, "RDP-RESULT-DESTINATION", JSON.stringify(resultDestination));
      assert.equal(rejected.field, "resultDestination");
      assert.equal(rejected.modelCalls, 0);
      assert.equal(rejected.launcherCalls, 0);
    }
    assert.equal(malformedLaunches, 0);
  });

  fixtureCheck("DP18a required source names are literal paths, never Git pathspecs", () => {
    const packet = packetFor("consult-advisor", 181, [":README.md"]);
    const result = preflightRoleDispatch({ root: dispatchFixture, packet });
    assert.equal(result.code, "RDP-REQUIRED-PATH");
    assert.equal(result.modelCalls, 0);
    assert.equal(result.launcherCalls, 0);
  });

  fixtureCheck("DP18c a modified tracked source is rejected before launch", () => {
    writeFileSync(join(dispatchFixture, "input.txt"), "modified after candidate\n");
    try {
      const result = preflightRoleDispatch({ root: dispatchFixture, packet: packetFor("consult-advisor", 183) });
      assert.equal(result.code, "RDP-REQUIRED-PATH-DRIFT");
      assert.equal(result.modelCalls, 0);
      assert.equal(result.launcherCalls, 0);
    } finally {
      writeFileSync(join(dispatchFixture, "input.txt"), "input\n");
    }
  });

  fixtureCheck("DP19 every shipped role fails in PREPARE with zero launcher calls", async () => {
    const invalidPackets = roles.map((role, index) => packetFor(role, 100 + index, ["missing.txt"]));
    let invalidLaunches = 0;
    const events = [];
    const invalidStarted = Date.now();
    const invalidBatch = await runRoleDispatchBatch({
      root: dispatchFixture,
      packets: invalidPackets,
      launch: async () => { invalidLaunches += 1; },
      onEvent: (event) => events.push(event),
    });
    assert.equal(invalidBatch.status, "rejected");
    assert.equal(invalidBatch.code, "RDB-PREPARATION-FAILED");
    assert.equal(invalidBatch.preparations.length, roles.length);
    assert.ok(invalidBatch.preparations.every((row) => row.code === "RDP-REQUIRED-PATH"));
    assert.equal(invalidLaunches, 0);
    assert.equal(invalidBatch.modelCalls, 0);
    assert.ok(Date.now() - invalidStarted < 5_000);
    assert.deepEqual(events.map(({ phase, index, dispatchId, status, code }) => ({ phase, index, dispatchId, status, code })),
      invalidPackets.map((packet, index) => ({
        phase: "PREPARE", index, dispatchId: packet.dispatchId, status: "rejected", code: "RDP-REQUIRED-PATH",
      })));
    assert.ok(events.every((event) => Object.isFrozen(event)));
    assert.ok(events.every((event) => JSON.stringify(Object.keys(event).sort())
      === JSON.stringify(["code", "dispatchId", "index", "phase", "schema", "status"])));

    let sinkFailureLaunches = 0;
    const sinkFailure = await runRoleDispatchBatch({
      root: dispatchFixture,
      packets: [packetFor("critic", 119)],
      launch: async () => { sinkFailureLaunches += 1; },
      onEvent: async () => {},
    });
    assert.equal(sinkFailure.code, "RDB-EVENT-SINK");
    assert.equal(sinkFailureLaunches, 0);
    assert.equal(sinkFailure.launcherCalls, 0);
  });

  fixtureCheck("DP20 all packets PREPARE before valid role envelopes reach the launcher unchanged", async () => {
    const validPackets = roles.map((role, index) => packetFor(role, 200 + index));
    const launched = [];
    const events = [];
    const validBatch = await runRoleDispatchBatch({
      root: dispatchFixture,
      packets: validPackets,
      launch: async (packet) => {
        assert.equal(events.at(-1)?.phase, "START");
        assert.equal(events.at(-1)?.dispatchId, packet.dispatchId);
        launched.push(packet);
        return { role: packet.role };
      },
      onEvent: (event) => events.push(event),
    });
    assert.equal(validBatch.status, "completed");
    assert.equal(validBatch.launcherCalls, roles.length);
    assert.deepEqual(launched, validPackets);
    assert.deepEqual(validBatch.results, validPackets.map(({ role }) => ({ role })));
    assert.deepEqual(events.slice(0, roles.length).map(({ phase, index, dispatchId, status, code }) => ({ phase, index, dispatchId, status, code })),
      validPackets.map((packet, index) => ({
        phase: "PREPARE", index, dispatchId: packet.dispatchId, status: "prepared", code: "RDP-PREPARED",
      })));
    assert.deepEqual(events.slice(roles.length).map(({ phase, index, dispatchId, status, code }) => ({ phase, index, dispatchId, status, code })),
      validPackets.map((packet, index) => ({
        phase: "START", index, dispatchId: packet.dispatchId, status: "starting", code: "RDB-START",
      })));
    assert.ok(events.every((event) => !Object.hasOwn(event, "packet") && !Object.hasOwn(event, "prompt")
      && !Object.hasOwn(event, "requiredPaths") && !Object.hasOwn(event, "root")));
  });

  fixtureCheck("DP21 batch execution propagates resultRoot and preserves mixed destinations", async () => {
    const batchResultRoot = mkdtempSync(join(tmpdir(), "pipeline-role-batch-result-"));
    try {
    const externalOnlyParent = `result-parent-${createHash("sha256").update(batchResultRoot).digest("hex").slice(0, 12)}`;
    mkdirSync(join(batchResultRoot, externalOnlyParent));
    const filePacket = packetFor("consult-advisor", 301);
    filePacket.resultPath = `${externalOnlyParent}/file-result.json`;
    assert.equal(
      preflightRoleDispatch({ root: dispatchFixture, packet: filePacket }).code,
      "RDP-RESULT-DESTINATION",
      "the fixture must fail if the batch forgets its coordinator-owned resultRoot",
    );
    const returnPacket = packetFor("critic", 302);
    delete returnPacket.resultPath;
    returnPacket.resultDestination = { kind: "return" };
    const streamPacket = packetFor("goldfish-implementor", 303);
    delete streamPacket.resultPath;
    streamPacket.resultDestination = { kind: "stream" };
    const packets = [filePacket, returnPacket, streamPacket];
    const received = [];
    const result = await runRoleDispatchBatch({
      root: dispatchFixture,
      resultRoot: batchResultRoot,
      packets,
      launch: async (packet) => { received.push(packet); return packet.dispatchId; },
    });
      assert.equal(result.status, "completed");
      assert.equal(result.launcherCalls, 3);
      assert.deepEqual(received, packets);
      assert.deepEqual(result.results, packets.map(({ dispatchId }) => dispatchId));
    } finally {
      rmSync(batchResultRoot, { recursive: true, force: true });
    }
  });

  fixtureCheck("DP22 legacy and explicit file destinations share one collision namespace", async () => {
    const duplicateLegacy = packetFor("consult-advisor", 304);
    duplicateLegacy.resultPath = "scratch/shared-result.json";
    const duplicateExplicit = packetFor("critic", 305);
    delete duplicateExplicit.resultPath;
    duplicateExplicit.resultDestination = { kind: "file", path: "scratch/shared-result.json" };
    let duplicateLaunches = 0;
    const duplicateBatch = await runRoleDispatchBatch({
      root: dispatchFixture,
      packets: [duplicateLegacy, duplicateExplicit],
      launch: async () => { duplicateLaunches += 1; },
    });
    assert.equal(duplicateBatch.code, "RDB-DUPLICATE-BINDING");
    assert.equal(duplicateLaunches, 0);
    assert.equal(duplicateBatch.launcherCalls, 0);
  });

  for (const mode of ["occupied", "symlink-parent"]) {
    fixtureCheck(`DP23 ${mode} replacement after PREPARE blocks the affected launcher`, async (t) => {
      if (mode === "symlink-parent" && symlinkRefusedWithEperm()) {
        t.skip(SYMLINK_EPERM_SKIP_REASON);
        return;
      }
      const resultRoot = mkdtempSync(join(tmpdir(), `pipeline-role-stale-${mode}-`));
      const outsideRoot = mkdtempSync(join(tmpdir(), "pipeline-role-stale-outside-"));
      try {
      mkdirSync(join(resultRoot, "second-parent"));
      const first = packetFor("consult-advisor", mode === "occupied" ? 306 : 308);
      first.resultPath = "first.json";
      const second = packetFor("critic", mode === "occupied" ? 307 : 309);
      second.resultPath = "second-parent/result.json";
      const launchedIds = [];
      const events = [];
      const result = await runRoleDispatchBatch({
        root: dispatchFixture,
        resultRoot,
        packets: [first, second],
        launch: async (packet) => {
          launchedIds.push(packet.dispatchId);
          if (mode === "occupied") writeFileSync(join(resultRoot, second.resultPath), "occupied\n");
          else {
            rmSync(join(resultRoot, "second-parent"), { recursive: true });
            symlinkSync(outsideRoot, join(resultRoot, "second-parent"));
          }
          return packet.dispatchId;
        },
        onEvent: (event) => events.push(event),
      });
        assert.equal(result.code, "RDB-PREPARATION-STALE");
        assert.equal(result.failedPreparation.code, "RDP-RESULT-DESTINATION");
        assert.deepEqual(launchedIds, [first.dispatchId]);
        assert.equal(result.launcherCalls, 1);
        assert.deepEqual(events.map(({ phase, dispatchId, status, code }) => ({ phase, dispatchId, status, code })), [
          { phase: "PREPARE", dispatchId: first.dispatchId, status: "prepared", code: "RDP-PREPARED" },
          { phase: "PREPARE", dispatchId: second.dispatchId, status: "prepared", code: "RDP-PREPARED" },
          { phase: "START", dispatchId: first.dispatchId, status: "starting", code: "RDB-START" },
          { phase: "REFUSE", dispatchId: second.dispatchId, status: "rejected", code: "RDP-RESULT-DESTINATION" },
        ]);
      } finally {
        rmSync(resultRoot, { recursive: true, force: true });
        rmSync(outsideRoot, { recursive: true, force: true });
      }
    });
  }

  fixtureCheck("DP24 required-input drift after PREPARE blocks the affected launcher", async () => {
    const staleInputRoot = mkdtempSync(join(tmpdir(), "pipeline-role-stale-input-result-"));
    try {
    const first = packetFor("consult-advisor", 310);
    first.resultPath = "first.json";
    const second = packetFor("critic", 311);
    second.resultPath = "second.json";
    const launchedIds = [];
    const events = [];
    const result = await runRoleDispatchBatch({
      root: dispatchFixture,
      resultRoot: staleInputRoot,
      packets: [first, second],
      launch: async (packet) => {
        launchedIds.push(packet.dispatchId);
        writeFileSync(join(dispatchFixture, "input.txt"), "mutated after PREPARE\n");
        return packet.dispatchId;
      },
      onEvent: (event) => events.push(event),
    });
      assert.equal(result.code, "RDB-PREPARATION-STALE");
      assert.equal(result.failedPreparation.code, "RDP-REQUIRED-PATH-DRIFT");
      assert.deepEqual(launchedIds, [first.dispatchId]);
      assert.equal(result.launcherCalls, 1);
      assert.deepEqual(events.map(({ phase, dispatchId, status, code }) => ({ phase, dispatchId, status, code })), [
        { phase: "PREPARE", dispatchId: first.dispatchId, status: "prepared", code: "RDP-PREPARED" },
        { phase: "PREPARE", dispatchId: second.dispatchId, status: "prepared", code: "RDP-PREPARED" },
        { phase: "START", dispatchId: first.dispatchId, status: "starting", code: "RDB-START" },
        { phase: "REFUSE", dispatchId: second.dispatchId, status: "rejected", code: "RDP-REQUIRED-PATH-DRIFT" },
      ]);
    } finally {
      writeFileSync(join(dispatchFixture, "input.txt"), "input\n");
      rmSync(staleInputRoot, { recursive: true, force: true });
    }
  });

// DP25-DP27 -- the shipped Critic budget contract. DP25 keeps the default base cap 30 of Ruling 98(c)
// (specs/sprint-alfred-epic/plans/0.7-execution-order.md); DP26/DP27 follow Ruling 161 (CRITIC-CKPT-T4,
// Ruling 163): the Critic maxTurns is 65. The working cap is maxTurns - (CLOSING_ALLOWANCE +
// SAFETY_MARGIN) = maxTurns - 15, so maxTurns 65 gives a working cap of 50. The default base cap stays
// 30 (effectiveCap 30, closing end 35), which leaves 30 turns in reserve (65 - 35). History: the
// Critic shipped base cap 24 under maxTurns 40 (working cap 25, closing end 29, 11 in reserve), then
// maxTurns 50 under Ruling 98(c) (working cap 35, 15 in reserve). DP26/DP27 are RED until
// CRITIC-CKPT-F2 changes agents/critic.md to maxTurns 65. They read the plugin that ships this file
// explicitly, so no harness-side definition can stand in for the one F2 changes.
const CRITIC_BUDGET_PLUGIN_ROOT = join(repoRoot, "plugins", "pipeline-core");

check("DP25 the default Critic budget line states 30 tool uses (Ruling 98c, was 24)", () => {
  const line = dispatchBudgetLineForRole("critic");
  assert.match(line ?? "", /^- \*\*Tool budget \(hard cap, first-class field\):\*\* ≤30 tool uses\.$/u,
    `Ruling 98(c): the Critic default base cap is 30, got ${JSON.stringify(line)}`);
});

// QG-04 restated in place (candidate 28, PO decision 2026-11-10, one-time preimage re-pin): maxTurns 65 -> 100, so
// a range of 17 to 25 files fits one Critic. The working cap follows (100 - 15 = 85); the default base cap 30 and the
// closing allowance are unchanged. DP26 also pins lib/critic-split.mjs CRITIC_MAX_TURNS to the shipped value, since
// the split's part bound is derived from it.
check("DP26 the shipped Critic definition carries maxTurns 100 and critic-split mirrors it (C28, was 65, before that 50)", () => {
  assert.equal(readAgentMaxTurns("critic", CRITIC_BUDGET_PLUGIN_ROOT), 100,
    "C28: plugins/pipeline-core/agents/critic.md raises maxTurns to 100");
  assert.equal(CRITIC_MAX_TURNS, readAgentMaxTurns("critic", CRITIC_BUDGET_PLUGIN_ROOT),
    "lib/critic-split.mjs CRITIC_MAX_TURNS must equal the shipped Critic maxTurns");
});

check("DP27 the default Critic budget binds base 30 under working cap 85 with 65 turns in reserve (C28, was 30/50/35/30)", () => {
  const binding = dispatchBudgetBinding({
    subagentType: "pipeline-core:critic",
    prompt: dispatchBudgetLineForRole("critic"),
    pluginRoot: CRITIC_BUDGET_PLUGIN_ROOT,
  });
  assert.equal(binding.code, "DBB-PREPARED", JSON.stringify(binding));
  assert.equal(binding.baseCalls, 30, "default base cap");
  assert.equal(binding.maxTurns, 100, "maxTurns read from the shipped definition");
  assert.equal(binding.workingCap, 85, "maxTurns - 15");
  assert.equal(binding.effectiveCap, 30, "the tier no longer limits the default base cap");
  assert.equal(binding.tierLimited, false);
  const closingEnd = binding.baseCalls + CLOSING_ALLOWANCE;
  assert.equal(closingEnd, 35, "base cap + closing allowance (was 24 + 5 = 29)");
  assert.equal(binding.maxTurns - closingEnd, 65, "turns left in reserve below maxTurns (100 - 35; was 65 - 35 = 30)");
});

check("DP28 an Opus model-selection line without a Batch-scope rationale yields DISPATCH-OPUS-NO-BATCH-RATIONALE; examples never select (AC-222)", () => {
  const NO_BATCH = "DISPATCH-OPUS-NO-BATCH-RATIONALE";
  const critic = (line) => codes(dispatchFindings({ subagentType: "pipeline-core:critic", prompt: `${CLEAN_CRITIC}\n${line}\n` }));
  assert.ok(critic("Model/effort for this run: claude-opus-5 at high").includes(NO_BATCH));
  assert.ok(!critic("Model/effort for this run: claude-sonnet-5 at high").includes(NO_BATCH));
  assert.ok(!critic('Requested route: claude-sonnet-5 at high (e.g. "claude-opus-5 at max")').includes(NO_BATCH));
  assert.ok(!critic('Requested route: claude-sonnet-5 at high e.g. "claude-opus-5 at max"').includes(NO_BATCH));
  assert.ok(critic("Requested route: claude-opus-5 at high (design tier)").includes(NO_BATCH));
});

// DP29a-DP29c -- ALF-C-P19-05E, AC-127, V-10 of pipeline.claude-windows-greenfield-lifecycle-not-walkable:
// the batch launcher wires the briefing route producer (recordDispatchBriefingRoute) for a direct packet.
const ROUTE_SLICE = "DPT-ROUTE-1";
const routePacketFor = (index, transport = "direct") => {
  const packet = packetFor("goldfish-implementor", index);
  packet.prompt = `${CLEAN_GOLDFISH}\n- **Slice:** ${ROUTE_SLICE}`;
  packet.transport = transport;
  return packet;
};

fixtureCheck("DP29a a direct packet writes the briefing route record before the launcher runs", async () => {
  const packet = routePacketFor(320);
  const seen = [];
  try {
    const result = await runRoleDispatchBatch({
      root: dispatchFixture,
      packets: [packet],
      launch: async (sent) => {
        seen.push(evaluateBriefingRoute({ prompt: sent.prompt, root: dispatchFixture }).status);
        return sent.dispatchId;
      },
    });
    assert.equal(result.status, "completed", JSON.stringify(result));
    assert.equal(result.launcherCalls, 1);
    assert.deepEqual(seen, ["match"], "the record must already bind the sent text when the launcher runs");
    assert.equal(existsSync(briefingRoutePath(dispatchFixture, ROUTE_SLICE)), true);
  } finally {
    rmSync(join(dispatchFixture, "evidence"), { recursive: true, force: true });
  }
});

fixtureCheck("DP29b a refused route record stops before any launch with RDB-ROUTE-RECORD", async () => {
  const packet = routePacketFor(321);
  writeFileSync(join(dispatchFixture, "evidence"), "not a directory"); // a non-directory where the evidence directory belongs
  let launches = 0;
  try {
    const result = await runRoleDispatchBatch({
      root: dispatchFixture,
      packets: [packet],
      launch: async () => { launches += 1; },
    });
    assert.equal(result.status, "rejected");
    assert.equal(result.code, "RDB-ROUTE-RECORD");
    assert.equal(result.failedRoute.status, "refused");
    assert.equal(result.failedRoute.code, "DBRR-EVIDENCE-DIR");
    assert.equal(launches, 0);
    assert.equal(result.launcherCalls, 0);
    assert.equal(readFileSync(join(dispatchFixture, "evidence"), "utf8"), "not a directory");
  } finally {
    rmSync(join(dispatchFixture, "evidence"), { recursive: true, force: true });
  }
});

fixtureCheck("DP29c a non-direct transport neither records a route nor is blocked by a refusing record", async () => {
  const packet = routePacketFor(322, "workflow");
  writeFileSync(join(dispatchFixture, "evidence"), "not a directory");
  let launches = 0;
  try {
    const result = await runRoleDispatchBatch({
      root: dispatchFixture,
      packets: [packet],
      launch: async (sent) => { launches += 1; return sent.dispatchId; },
    });
    assert.equal(result.status, "completed", JSON.stringify(result));
    assert.equal(result.code, "RDB-COMPLETED");
    assert.equal(launches, 1);
    assert.equal(readFileSync(join(dispatchFixture, "evidence"), "utf8"), "not a directory", "the evidence entry is untouched");
  } finally {
    rmSync(join(dispatchFixture, "evidence"), { recursive: true, force: true });
  }
});

// AC-222 -- the template's optional re-critic lines must be whole-line placeholders, so a
// generic fill of a full review never leaves a declared re-critic behind; a real declaration
// is still judged.
check("DP30 the filled full-review template declares no re-critic; a declared one needs its delta range", () => {
  const raw = readFileSync(join(repoRoot, "templates/prompts/critic-review.md"), "utf8");
  assert.equal(/^- Re-critic \(MP-07\)/m.test(raw), false, "template must not carry a literal Re-critic declaration line");
  const full = filledTemplateBody("templates/prompts/critic-review.md");
  assert.deepEqual(codes(dispatchFindings({ subagentType: "pipeline-core:critic", prompt: full })), []);
  const noRange = `${full}\n- Re-critic (MP-07): FILLED\n`;
  assert.ok(codes(dispatchFindings({ subagentType: "pipeline-core:critic", prompt: noRange })).includes("DISPATCH-RECRITIC-NO-DELTA-RANGE"));
  const ranged = `${full}\n- Re-critic (MP-07): 1234567..89abcde\n- Review ordinal: 2\n`;
  assert.equal(codes(dispatchFindings({ subagentType: "pipeline-core:critic", prompt: ranged })).includes("DISPATCH-RECRITIC-NO-DELTA-RANGE"), false);
});

// C68 D9 (A5; draft ADR "a write-free browser-verifier role checks the built product in Verify"): the role is a read-only carrier whose only write is its
// report under the evidence path its briefing names. Dispatch-time judgement only (the prompt's declared write target); the per-call confinement (the
// Critic's is lib/guard-dispatch-budget-part-1.mjs criticWriteConfined) does not exist for this role yet, so that half is a gap named in the notes, not tested here.
const BV_REPORT = "evidence/browser-verify-report.md";
const bvPrompt = (lines = {}) => [
  "Browser check of the built product. Paths only.",
  "- Product entry: index.html",
  "- Spec: specs/feat-1/spec.md",
  ...(lines.report === null ? [] : [`- Report path: ${lines.report ?? BV_REPORT}`]),
  ...(lines.scope === null ? [] : [`- Write scope: ${lines.scope ?? BV_REPORT}`]),
  "- Model/effort for this run: claude-sonnet-5 / medium",
  ...(lines.extra ?? []),
].join("\n");
const bvCodes = (prompt, subagentType = "pipeline-core:browser-verifier") => codes(dispatchFindings({ subagentType, prompt }));

check("BV1 the real browser-verifier.md template, filled with an evidence report path, passes, and both copies are byte-identical", () => {
  const root = readFileSync(join(repoRoot, "templates/prompts/browser-verifier.md"), "utf8");
  assert.equal(readFileSync(join(repoRoot, "plugins/pipeline-core/templates/prompts/browser-verifier.md"), "utf8"), root);
  const body = filledTemplateBody("templates/prompts/browser-verifier.md");
  assert.ok(/Report path:\s*\S+/u.test(body), "the template names a Report path line");
  const filled = body.replace(/(Report path:\s*)\S+/u, `$1${BV_REPORT}`).replace(/(Write scope:\s*)\S+/u, `$1${BV_REPORT}`);
  assert.deepEqual(bvCodes(filled), []);
});

check("BV2 a browser-verifier briefing is judged: the one report path under evidence/ passes; a missing, outside, escaping or absolute report path is refused", () => {
  assert.deepEqual(bvCodes(bvPrompt()), []);
  assert.deepEqual(bvCodes(bvPrompt({ report: "specs/feat-1/evidence/browser.md", scope: "specs/feat-1/evidence/browser.md" })), []);
  assert.deepEqual(bvCodes(bvPrompt({ report: null, scope: null })), ["DISPATCH-BROWSER-VERIFIER-NO-REPORT-PATH"]);
  for (const bad of ["src/report.md", "evidence/../src/app.js", "../evidence/r.md", "/evidence/r.md", "C:/evidence/r.md", "evidence\\..\\src\\a.js", "evidence/", "docs/state.md"]) {
    const found = bvCodes(bvPrompt({ report: bad, scope: bad }));
    assert.ok(found.includes("DISPATCH-BROWSER-VERIFIER-NO-REPORT-PATH"), `${bad}: ${found}`);
  }
});

check("BV3 a browser-verifier that declares any write other than its own report is refused: product, test, state and plan paths, a second path, a directory, none-with-extra", () => {
  for (const scope of ["src/app.js", "src/app.test.mjs", "docs/state.md", "specs/feat-1/plan.md", `${BV_REPORT}, src/app.js`, "evidence/", "evidence/other.md", ".", "specs/", "**"]) {
    const found = bvCodes(bvPrompt({ scope }));
    assert.ok(found.includes("DISPATCH-BROWSER-VERIFIER-WRITE-SCOPE"), `${scope}: ${found}`);
  }
  assert.ok(bvCodes(bvPrompt({ extra: ["- Write scope: src/app.js"] })).includes("DISPATCH-BROWSER-VERIFIER-WRITE-SCOPE"), "a second Write scope line cannot declare the write the first one hides");
  assert.ok(bvCodes(bvPrompt({ scope: "none", extra: ["Write scope: docs/state.md"] })).includes("DISPATCH-BROWSER-VERIFIER-WRITE-SCOPE"), "none first, a path second");
  assert.deepEqual(bvCodes(bvPrompt({ scope: "none" })), [], "a report returned in the final message writes nothing");
  assert.deepEqual(bvCodes(bvPrompt({ scope: null })), [], "no Write scope line: the Report path alone is the declared write");
});

check("BV4 a browser-verifier briefing is a paths-only briefing: a claims list, a hunt list, an expectation or no model is refused like a Critic's", () => {
  assert.ok(bvCodes(bvPrompt({ extra: ["Claims to verify: the form saves."] })).includes("DISPATCH-CONTAMINATION-CLAIMS-LIST"));
  assert.ok(bvCodes(bvPrompt({ extra: ["Pay special attention to the date picker."] })).includes("DISPATCH-CONTAMINATION-HUNT-LIST"));
  assert.ok(bvCodes(bvPrompt({ extra: ["Expected outcome: pass."] })).includes("DISPATCH-CONTAMINATION-EXPECTATION"));
  assert.ok(bvCodes(bvPrompt().replace(/^- Model.*$/mu, "")).includes("DISPATCH-NO-MODEL"));
  assert.ok(bvCodes("", "pipeline-core:browser-verifier").includes("DISPATCH-PROMPT-REQUIRED"));
  assert.ok(bvCodes(bvPrompt(), "browser-verifier").length === 0, "the bare Antigravity spelling is the same role");
});

check("BV5 browser-verifier is a shipped role with a duty route on Claude and Antigravity, and a carrier the dispatch guard admits as read-only", async () => {
  const { isShippedPipelineAgentType } = await import("./dispatch-policy.mjs");
  const { writeCapableCarrierAdmission } = await import("../hooks/guard-dispatch-host-support.mjs");
  const { evaluateDispatchModel } = await import("./dispatch-model-enforcement.mjs");
  const { registeredFunctionalTaskRoutes } = await import("./model-role-route-source.mjs");
  assert.equal(isShippedPipelineAgentType("browser-verifier"), true);
  assert.equal(isShippedPipelineAgentType("pipeline-core:browser-verifier"), true);
  for (const lookalike of ["browser", "pipeline-core:browser", "browser-verifier-2", "Browser-Verifier", "browser_verifier"]) {
    assert.equal(isShippedPipelineAgentType(lookalike), false, lookalike);
    assert.equal(writeCapableCarrierAdmission({ subagentType: lookalike, transport: "antigravity" })?.code, "DISPATCH-WRITE-CARRIER-REQUIRED", lookalike);
  }
  for (const transport of ["direct", "workflow", "codex", "antigravity"]) {
    assert.equal(writeCapableCarrierAdmission({ subagentType: "pipeline-core:browser-verifier", transport }), null, transport);
  }
  assert.equal(writeCapableCarrierAdmission({ subagentType: "browser-verifier", transport: "antigravity" }), null);
  const refusal = writeCapableCarrierAdmission({ subagentType: "browser", transport: "antigravity" });
  assert.match(refusal.message, /pipeline-core:critic, readiness-reviewer, plan-verifier or consult-advisor/u, "the pinned wording stays");
  assert.match(refusal.message, /browser-verifier/u, "the refusal now names the routed role");
  const routeSource = registeredFunctionalTaskRoutes();
  const antigravityMissing = evaluateDispatchModel({ runner: "antigravity", subagentType: "browser-verifier", model: undefined, routeSource });
  assert.equal(antigravityMissing.findings[0]?.code, "DISPATCH-MODEL-MISSING", "a duty route exists: the missing Model is named, never ROUTE-UNAVAILABLE");
  assert.equal(evaluateDispatchModel({ runner: "antigravity", subagentType: "browser-verifier", model: "flash", routeSource }).ok, true);
  const claudeMissing = evaluateDispatchModel({ runner: "claude", subagentType: "pipeline-core:browser-verifier", model: undefined, routeSource });
  assert.equal(claudeMissing.findings[0]?.code, "DISPATCH-MODEL-MISSING");
  assert.equal(evaluateDispatchModel({ runner: "claude", subagentType: "pipeline-core:browser-verifier", model: "sonnet", routeSource }).ok, true);
});

// C71 F2 (ADR-0024 addendum 2026-11-29, AC-264): the high-risk Critic is its own agent type, registered wherever the normal Critic is, with the same budget contract and review rules.
check("C71F2-DP1 pipeline-core:critic-high-risk is a shipped, budgeted Critic role with the Critic's contamination rules", async () => {
  const { isShippedPipelineAgentType } = await import("./dispatch-policy.mjs");
  for (const type of ["critic-high-risk", "pipeline-core:critic-high-risk"]) assert.equal(isShippedPipelineAgentType(type), true, type);
  for (const lookalike of ["critic-high", "critic-highrisk", "pipeline-core:critic-high-risk-2", "Critic-High-Risk"]) assert.equal(isShippedPipelineAgentType(lookalike), false, lookalike);
  assert.notEqual(dispatchBudgetLineForRole("critic-high-risk"), null);
  assert.equal(dispatchBudgetLineForRole("critic-high-risk"), dispatchBudgetLineForRole("critic"), "the same base cap as the normal Critic");
  const binding = dispatchBudgetBinding({ subagentType: "pipeline-core:critic-high-risk", prompt: dispatchBudgetLineForRole("critic-high-risk"), pluginRoot: CRITIC_BUDGET_PLUGIN_ROOT });
  assert.equal(binding.code, "DBB-PREPARED", JSON.stringify(binding));
  assert.equal(binding.baseCalls, 30);
  assert.equal(binding.maxTurns, readAgentMaxTurns("critic-high-risk", CRITIC_BUDGET_PLUGIN_ROOT), "maxTurns read from agents/critic-high-risk.md");
  const found = dispatchFindings({ subagentType: "pipeline-core:critic-high-risk", prompt: "Claims to verify: the form saves.\n" });
  assert.equal(found.role, "critic");
  const codes = found.findings.map((finding) => finding.code);
  assert.ok(codes.includes("DISPATCH-CONTAMINATION-CLAIMS-LIST"), codes.join(","));
  assert.equal(codes.includes("DISPATCH-ROLE-UNKNOWN"), false);
});

check("C71F2-DP2 the routing authority registers the high-risk Critic agent as dispatch-bound to the design capability at xhigh and the normal Critic assignment at the route cell's effort", () => {
  const authority = JSON.parse(readFileSync(join(CRITIC_BUDGET_PLUGIN_ROOT, "config", "routing-authority.json"), "utf8"));
  assert.deepEqual(authority.dispatchBoundAgents["plugins/pipeline-core/agents/critic-high-risk.md"], { capability: "design", effort: "xhigh" });
  assert.equal(authority.agentAssignments["plugins/pipeline-core/agents/critic-high-risk.md"], undefined, "an Opus pin is not a capability projection (the review capability projects to sonnet)");
  assert.deepEqual(authority.agentAssignments["plugins/pipeline-core/agents/critic.md"], { capability: "review", effort: "high" }, "the normal Critic runs at the effort of its critic_normal cell");
  const definition = readFileSync(join(CRITIC_BUDGET_PLUGIN_ROOT, "agents", "critic-high-risk.md"), "utf8").split(/\r?\n---/u)[0];
  assert.match(definition, /^model: opus$/mu);
  assert.match(definition, /^effort: xhigh$/mu);
});

assert.equal(cases.length, 53,"the complete dispatch-policy corpus must be registered before execution begins");
const completionFd = process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD === undefined
  ? openSync(devNull, "w")
  : Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD);
registerTestCaseCompletion({
  cases: cases,
  fd: completionFd,
  maxBytes: Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_MAX_BYTES ?? "65536"),
});

test("LAT4 dispatch-policy imports only stdlib-only design-review-briefing-verify leaf", async () => {
  const libDir = dirname(fileURLToPath(import.meta.url));
  const leafSource = readFileSync(join(libDir, "design-review-briefing-verify.mjs"), "utf8");
  const imports = [...leafSource.matchAll(/^\s*import\b[^;]+;/gmu)].map((m) => m[0]);
  assert.deepEqual(imports, ['import { createHash } from "node:crypto";']);
  const leaf = await import("./design-review-briefing-verify.mjs");
  const full = await import("./design-review-briefing.mjs");
  for (const name of ["DESIGN_REVIEW_BRIEFING_MARKER", "stampDesignReviewBriefing", "verifyDesignReviewBriefing", "claimsDeltaDesignReview"]) {
    assert.equal(full[name], leaf[name], `design-review-briefing.mjs re-exports ${name}`);
  }
  assert.equal(leaf.verifyDesignReviewBriefing(leaf.stampDesignReviewBriefing("Body", { featureId: "lat4" })).ok, true);
  const policySource = readFileSync(join(libDir, "dispatch-policy.mjs"), "utf8");
  assert.match(policySource, /from\s+"\.\/design-review-briefing-verify\.mjs"/u);
  assert.doesNotMatch(policySource, /design-review-briefing\.mjs/u);
});
