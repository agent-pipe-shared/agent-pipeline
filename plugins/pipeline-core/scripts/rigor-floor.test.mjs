// SPDX-License-Identifier: SUL-1.0
/**
 * rigor-floor.test.mjs -- Unit tests for Minimum Rigor Floor Derivation.
 *
 * Implements the 14 fixture classes from Issue #105 / Spec §5.1 / AC-7.
 */

import { describe, it, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {
  deriveMinimumRigor,
  inferInputsFromRepo,
  normalizeInputs,
  computeInputDigest,
  canonicalJson,
  loadPolicy,
  SCHEMA_RIGOR_DERIVATION,
  DEFAULT_DERIVATION_REVISION
} from "./rigor-floor.mjs";
import { validateAgainstSchema } from "../lib/schema-lite.mjs";
import * as rigorModule from "./rigor-floor.mjs";
import { collectRigorJournalEntry, validateRigorHistory } from "../lib/rigor-lifecycle.mjs";
import { run as runPipelineState, statePath as pipelineStatePath, SCHEMA_ID as PIPELINE_STATE_SCHEMA_ID } from "./pipeline-state.mjs";
import { sha256CanonicalJson } from "../lib/plan-spec-state-v2.mjs";
import os from "node:os";

const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../../../");
const POLICY_PATH = path.join(REPO_ROOT, "policies", "rigor-derivation.v1.json");
const SCHEMA_PATH = path.join(REPO_ROOT, "schemas", "pipeline.rigor-derivation.v1.json");

const policy = JSON.parse(fs.readFileSync(POLICY_PATH, "utf8"));
const schema = JSON.parse(fs.readFileSync(SCHEMA_PATH, "utf8"));

// B1 accepted-dimension observations (D2/D3/C1). Spec 5.1: an absent or unknown observation can
// only raise the floor, so a fixture that expects a mini floor must supply them.
const H1 = "a".repeat(64), H2 = "b".repeat(64), H3 = "c".repeat(64);
const BINDINGS = {
  protectedIdentity: { value: { baselineRevision: 1, baselineDigest: H1, mergedDigest: H2 }, status: "available", sourceContract: "pipeline.protected-baseline.v1" },
  architectureProfile: { value: { id: "inherited-agent-first", source: "plugins/pipeline-core/architecture/agent-first-profile.v1.json", sha256: H1 }, status: "available", sourceContract: "pipeline.architecture-profile.v1" },
  fitnessOutcomes: { value: { sourceSha256: H3, outcomes: [{ classId: 1, propertyId: "context-locality", outcome: "pass" }] }, status: "available", sourceContract: "pipeline.rigor-fitness-projection.v1" },
  interruptionLineage: { value: { featureId: "test-feature", snapshotSha256: H2, lineageCount: 0, receiptCount: 0 }, status: "available", sourceContract: "pipeline.interruption-store-snapshot.v1" }
};

describe("WP-B1 / Issue #105: Minimum Rigor Floor Derivation", () => {
  test("Git observation failures and untracked paths cannot masquerade as an empty mini surface", () => {
    const broken = inferInputsFromRepo(REPO_ROOT, { execFileSyncFn() { throw new Error("git unavailable"); } });
    assert.equal(broken.actualPaths.status, "unknown");
    assert.equal(broken.actualPaths.value, null);
    assert.equal(broken.protectedTouches.status, "unknown");
    assert.equal(broken.contractDeltas.status, "unknown");
    assert.equal(broken.diffStats.status, "unknown");
    assert.notEqual(deriveMinimumRigor(broken, policy).minProfile, "mini");

    const calls = [];
    const observed = inferInputsFromRepo(REPO_ROOT, { execFileSyncFn(command, argv, options) {
      assert.equal(command, "git");
      assert.equal(options.encoding, null);
      calls.push(argv.slice(3).join(" "));
      if (argv[3] === "diff" && argv[4] === "--name-only") return Buffer.from("src/with space.mjs\0");
      if (argv[3] === "ls-files") return Buffer.from("src/new file.mjs\0");
      throw new Error("unexpected Git command");
    } });
    assert.deepEqual(calls, ["diff --name-only -z HEAD", "ls-files --others --exclude-standard -z"]);
    assert.deepEqual(observed.actualPaths.value, ["src/new file.mjs", "src/with space.mjs"]);
    assert.equal(observed.actualPaths.status, "available");
    assert.equal(observed.plannedPaths.status, "unknown", "actual files are not a PO-approved plan");
    assert.equal(observed.selectedProfile.status, "unknown", "the CLI cannot invent a PO selection");
    // Restated in place (QG-04, CGR-16 / w306), assertion unchanged: since w306 an untracked file that exists IS counted. This stub names
    // "src/new file.mjs", which is not on disk under REPO_ROOT, so its lines cannot be counted and the count must stay unknown. The
    // counted case is pinned in the CGR-16 block below.
    assert.equal(observed.diffStats.status, "unknown", "untracked file lines could not be counted (the file is not on disk)");

    const deletionOnly = inferInputsFromRepo(REPO_ROOT, { execFileSyncFn(_command, argv) {
      if (argv[3] === "diff" && argv[4] === "--name-only") return Buffer.from("src/deleted.mjs\0");
      if (argv[3] === "ls-files") return Buffer.alloc(0);
      if (argv[3] === "diff" && argv[4] === "--shortstat") return Buffer.from(" 1 file changed, 4 deletions(-)\n");
      throw new Error("unexpected Git command");
    } });
    assert.deepEqual(deletionOnly.diffStats, { value: { files: 1, lines: 4 }, status: "available", sourceContract: "git.diff-stat" });
  });
  test("The State writer's own continuity lock is not a rigor input, and only that exact path is exempt", () => {
    const LOCK = "project/pipeline-state.json.lock";
    const observe = (untracked, options = {}) => {
      const calls = [];
      const inputs = inferInputsFromRepo(REPO_ROOT, { ...options, execFileSyncFn(_command, argv) {
        calls.push(argv.slice(3).join(" "));
        if (argv[3] === "diff" && argv[4] === "--name-only") return Buffer.from("src/changed.mjs\0");
        if (argv[3] === "ls-files") return untracked.length === 0 ? Buffer.alloc(0) : Buffer.from(`${untracked.join("\0")}\0`);
        if (argv[3] === "diff" && argv[4] === "--shortstat") return Buffer.from(" 1 file changed, 3 insertions(+), 1 deletion(-)\n");
        throw new Error("unexpected Git command");
      } });
      return { inputs, calls };
    };
    // The lock appears between the first and the second collect of one State write
    // (it is created by the write that compares them): it must not change the inputs.
    const without = observe([], { continuityLockPath: LOCK });
    const withLock = observe([LOCK], { continuityLockPath: LOCK });
    assert.deepEqual(withLock.inputs, without.inputs, "the writer's own lock must not enter the inputs");
    assert.deepEqual(withLock.calls, without.calls, "the same Git observations are made with and without the lock");
    assert.deepEqual(withLock.inputs.actualPaths.value, ["src/changed.mjs"]);
    assert.equal(withLock.inputs.diffStats.status, "available", "the lock must not mask the line count either");
    // Anything that is not exactly that path stays an input and keeps the line count unknown.
    const lookalikes = observe([`${LOCK}.other`, "other.lock"], { continuityLockPath: LOCK });
    assert.deepEqual(lookalikes.inputs.actualPaths.value, ["other.lock", `${LOCK}.other`, "src/changed.mjs"]);
    assert.equal(lookalikes.inputs.diffStats.status, "unknown");
    // Without an explicit lock path nothing is exempt: the lock is an ordinary untracked file.
    const unnamed = observe([LOCK]);
    assert.deepEqual(unnamed.inputs.actualPaths.value, [LOCK, "src/changed.mjs"]);
    // A tracked change at that path is still a change: only the untracked listing is filtered.
    const tracked = inferInputsFromRepo(REPO_ROOT, { continuityLockPath: LOCK, execFileSyncFn(_command, argv) {
      if (argv[3] === "diff" && argv[4] === "--name-only") return Buffer.from(`${LOCK}\0`);
      if (argv[3] === "ls-files") return Buffer.alloc(0);
      if (argv[3] === "diff" && argv[4] === "--shortstat") return Buffer.from(" 1 file changed, 1 insertion(+)\n");
      throw new Error("unexpected Git command");
    } });
    assert.deepEqual(tracked.actualPaths.value, [LOCK]);
  });
  // Fixture 1: Identical normalized inputs produce identical floor & inputDigest (pinned test)
  test("1. Identical normalized inputs produce identical floor & inputDigest (pinned test)", () => {
    const inputA = {
      plannedPaths: { value: ["docs/readme.md"], status: "available", sourceContract: "pipeline.plan.v1" },
      actualPaths: { value: ["docs/readme.md"], status: "available", sourceContract: "git.diff" },
      protectedTouches: { value: false, status: "available", sourceContract: "pipeline.protected-baseline.v1" },
      contractDeltas: { value: false, status: "available", sourceContract: "pipeline.contract-freeze.v1" },
      reversibility: { value: "high", status: "available", sourceContract: "pipeline.reversibility.v1" },
      diffStats: { value: { files: 1, lines: 10 }, status: "available", sourceContract: "git.diff-stat" },
      selectedProfile: { value: "mini", status: "available", sourceContract: "human.plan" },
      ...BINDINGS
    };

    // inputB has permuted key order and permuted path arrays
    const inputB = {
      selectedProfile: { sourceContract: "human.plan", value: "mini", status: "available" },
      diffStats: { status: "available", sourceContract: "git.diff-stat", value: { lines: 10, files: 1 } },
      reversibility: { sourceContract: "pipeline.reversibility.v1", status: "available", value: "high" },
      contractDeltas: { value: false, sourceContract: "pipeline.contract-freeze.v1", status: "available" },
      protectedTouches: { sourceContract: "pipeline.protected-baseline.v1", value: false, status: "available" },
      actualPaths: { status: "available", value: ["./docs/readme.md"], sourceContract: "git.diff" },
      plannedPaths: { value: ["docs/readme.md"], sourceContract: "pipeline.plan.v1", status: "available" },
      ...BINDINGS
    };

    const resultA = deriveMinimumRigor(inputA, policy);
    const resultB = deriveMinimumRigor(inputB, policy);

    assert.equal(resultA.minProfile, "mini");
    assert.equal(resultB.minProfile, "mini");
    assert.equal(resultA.inputDigest, resultB.inputDigest);
    assert.deepEqual(resultA.requiredEvidenceClasses, resultB.requiredEvidenceClasses);
    assert.deepEqual(resultA.escalationTriggers, resultB.escalationTriggers);

    // Pinned SHA-256 digest
    const expectedDigest = computeInputDigest(normalizeInputs(inputA));
    assert.equal(resultA.inputDigest, expectedDigest);
    assert.match(resultA.inputDigest, /^[a-f0-9]{64}$/);
  });

  // Fixture 2: Unavailable / unknown inputs can only raise or keep floor, never lower
  test("2. Unavailable / unknown inputs can only raise or keep floor, never lower", () => {
    // Baseline routine change is mini
    const routineInput = {
      plannedPaths: ["docs/readme.md"],
      actualPaths: ["docs/readme.md"],
      protectedTouches: false,
      contractDeltas: false,
      reversibility: "high",
      diffStats: { files: 1, lines: 10 },
      selectedProfile: "mini",
      ...BINDINGS
    };
    const baselineResult = deriveMinimumRigor(routineInput, policy);
    assert.equal(baselineResult.minProfile, "mini");

    // Setting contractDeltas to unavailable raises floor from mini to feature
    const unavailableInput = {
      ...routineInput,
      contractDeltas: { value: null, status: "unavailable", sourceContract: "none" }
    };
    const escalatedResult = deriveMinimumRigor(unavailableInput, policy);
    assert.equal(escalatedResult.minProfile, "feature");
    assert.ok(escalatedResult.escalationTriggers.includes("UNAVAILABLE_OR_UNKNOWN_INPUT:contractDeltas"));

    // An already epic change (due to protected surface touch) cannot be lowered by unavailable inputs
    const epicWithUnavailable = {
      ...unavailableInput,
      protectedTouches: { value: true, status: "available", sourceContract: "test" }
    };
    const epicResult = deriveMinimumRigor(epicWithUnavailable, policy);
    assert.equal(epicResult.minProfile, "epic");
  });

  // Fixture 3: Touches to protected surfaces escalate to epic
  test("3. Touches to protected surfaces escalate to epic", () => {
    const input = {
      plannedPaths: ["plugins/pipeline-core/hooks/guard-git.test.mjs"],
      actualPaths: ["plugins/pipeline-core/hooks/guard-git.test.mjs"],
      protectedTouches: { value: true, status: "available", sourceContract: "pipeline.protected-baseline.v1" },
      contractDeltas: false,
      reversibility: "high",
      diffStats: { files: 1, lines: 5 },
      selectedProfile: "mini"
    };
    const result = deriveMinimumRigor(input, policy);
    assert.equal(result.minProfile, "epic");
    assert.ok(result.escalationTriggers.includes("TOUCHES_PROTECTED_BASELINE"));
    assert.ok(result.requiredEvidenceClasses.includes("security"));
    assert.ok(result.requiredEvidenceClasses.includes("critic"));
    assert.ok(result.requiredEvidenceClasses.includes("verify"));
  });

  // Fixture 4: High-risk reversibility escalates to epic
  test("4. High-risk reversibility escalates to epic", () => {
    for (const revValue of ["low", "irreversible"]) {
      const input = {
        plannedPaths: ["docs/guide.md"],
        actualPaths: ["docs/guide.md"],
        protectedTouches: false,
        contractDeltas: false,
        reversibility: { value: revValue, status: "available", sourceContract: "pipeline.reversibility.v1" },
        diffStats: { files: 1, lines: 10 },
        selectedProfile: "mini"
      };
      const result = deriveMinimumRigor(input, policy);
      assert.equal(result.minProfile, "epic");
      assert.ok(result.escalationTriggers.includes("IRREVERSIBLE_OR_LOW_REVERSIBILITY"));
      assert.ok(result.requiredEvidenceClasses.includes("security"));
    }
  });

  // Fixture 5: Public contract/schema deltas require at least feature
  test("5. Public contract/schema deltas require at least feature", () => {
    const input = {
      plannedPaths: ["schemas/pipeline.rigor-derivation.v1.json"],
      actualPaths: ["schemas/pipeline.rigor-derivation.v1.json"],
      protectedTouches: false,
      contractDeltas: { value: true, status: "available", sourceContract: "pipeline.contract-freeze.v1" },
      reversibility: "high",
      diffStats: { files: 1, lines: 20 },
      selectedProfile: "mini"
    };
    const result = deriveMinimumRigor(input, policy);
    assert.equal(result.minProfile, "feature");
    assert.ok(result.escalationTriggers.includes("CONTRACT_OR_SCHEMA_DELTA"));
    assert.ok(result.requiredEvidenceClasses.includes("critic"));
    assert.ok(result.requiredEvidenceClasses.includes("verify"));
  });

  // Fixture 6: Routine docs/internal-only change permits mini
  test("6. Routine docs/internal-only change permits mini", () => {
    const input = {
      plannedPaths: ["docs/readme.md"],
      actualPaths: ["docs/readme.md"],
      protectedTouches: false,
      contractDeltas: false,
      reversibility: "high",
      diffStats: { files: 1, lines: 15 },
      selectedProfile: "mini",
      ...BINDINGS
    };
    const result = deriveMinimumRigor(input, policy);
    assert.equal(result.minProfile, "mini");
    assert.deepEqual(result.requiredEvidenceClasses, ["verify"]);
    assert.equal(result.escalationTriggers.length, 0);
    assert.equal(result.disagreementLog, undefined);
    assert.match(result.explanation, /Routine change qualifies for mini profile/);
  });

  // Fixture 6a: the same routine change WITHOUT the four accepted-dimension observations cannot reach mini
  test("6a. Absent protectedIdentity / architectureProfile / fitnessOutcomes / interruptionLineage can only raise the floor", () => {
    const input = {
      plannedPaths: ["docs/readme.md"],
      actualPaths: ["docs/readme.md"],
      protectedTouches: false,
      contractDeltas: false,
      reversibility: "high",
      diffStats: { files: 1, lines: 15 },
      selectedProfile: "mini"
    };
    const result = deriveMinimumRigor(input, policy);
    assert.equal(result.minProfile, "feature");
    for (const dimension of ["protectedIdentity", "architectureProfile", "fitnessOutcomes", "interruptionLineage"]) {
      assert.ok(result.escalationTriggers.includes(`UNAVAILABLE_OR_UNKNOWN_INPUT:${dimension}`), dimension);
    }
  });

  // Fixture 7: Planned surface vs actual surface expansion escalates floor
  test("7. Planned surface vs actual surface expansion escalates floor", () => {
    const input = {
      plannedPaths: { value: ["docs/readme.md"], status: "available", sourceContract: "pipeline.plan.v1" },
      actualPaths: { value: ["docs/readme.md", "src/unplanned.mjs"], status: "available", sourceContract: "git.diff" },
      protectedTouches: false,
      contractDeltas: false,
      reversibility: "high",
      diffStats: { files: 2, lines: 25 },
      selectedProfile: "mini"
    };
    const result = deriveMinimumRigor(input, policy);
    assert.equal(result.minProfile, "feature");
    assert.ok(result.escalationTriggers.includes("SURFACE_EXPANSION"));
  });

  test("7-records. The design course's own records are not surface expansion", () => {
    const input = {
      plannedPaths: { value: ["src/app.mjs"], status: "available", sourceContract: "pipeline.plan.v1" },
      actualPaths: { value: ["src/app.mjs", "docs/adr/draft-store.json", "specs/one/acceptance.md"], status: "available", sourceContract: "git.diff" },
      protectedTouches: false,
      contractDeltas: false,
      reversibility: "high",
      diffStats: { files: 3, lines: 25 },
      selectedProfile: "mini"
    };
    assert.ok(!deriveMinimumRigor(input, policy).escalationTriggers.includes("SURFACE_EXPANSION"));
  });

  test("7a. A clean worktree cannot hide an over-threshold PO-bound plan surface", () => {
    const input = {
      plannedPaths: { value: ["docs/a.md", "docs/b.md", "docs/c.md", "docs/d.md", "docs/e.md", "docs/f.md"], status: "available", sourceContract: "pipeline.po-bound-plan-surface.v1" },
      actualPaths: { value: [], status: "available", sourceContract: "git.working-tree" },
      protectedTouches: false,
      contractDeltas: false,
      reversibility: "high",
      diffStats: { files: 0, lines: 0 },
      selectedProfile: "mini"
    };
    const result = deriveMinimumRigor(input, policy);
    assert.equal(result.minProfile, "feature");
    assert.ok(result.escalationTriggers.includes("PLANNED_SURFACE_EXCEEDS_THRESHOLD"));
    assert.equal(result.disagreementLog?.derived, "feature");
  });

  // Fixture 8: Higher human-selected profile is respected beside floor (not lowered to floor)
  test("8. Higher human-selected profile is respected beside floor (not lowered to floor)", () => {
    const input = {
      plannedPaths: ["docs/readme.md"],
      actualPaths: ["docs/readme.md"],
      protectedTouches: false,
      contractDeltas: false,
      reversibility: "high",
      diffStats: { files: 1, lines: 10 },
      selectedProfile: "epic",
      ...BINDINGS
    };
    const result = deriveMinimumRigor(input, policy);
    // Derived minimum floor remains mini
    assert.equal(result.minProfile, "mini");
    // No disagreement log because human may always choose higher rigor
    assert.equal(result.disagreementLog, undefined);
    assert.match(result.explanation, /Human-selected profile 'epic' is higher than derived floor 'mini'/);
  });

  // Fixture 9: Lower human-selected profile generates disagreementLog entry
  test("9. Lower human-selected profile generates disagreementLog entry", () => {
    const input = {
      plannedPaths: ["schemas/test.json"],
      actualPaths: ["schemas/test.json"],
      protectedTouches: false,
      contractDeltas: true, // triggers feature
      reversibility: "high",
      diffStats: { files: 1, lines: 10 },
      selectedProfile: "mini" // lower than feature
    };
    const result = deriveMinimumRigor(input, policy);
    assert.equal(result.minProfile, "feature");
    assert.ok(result.disagreementLog);
    assert.equal(result.disagreementLog.selected, "mini");
    assert.equal(result.disagreementLog.derived, "feature");
    assert.match(result.disagreementLog.reason, /Selected profile 'mini' is below derived minimum rigor floor 'feature'/);
  });

  // Fixture 10: Asymmetric enforcement: agent cannot lower rigor via missing planned fields
  test("10. Asymmetric enforcement: agent cannot lower rigor via missing planned fields", () => {
    const input = {
      plannedPaths: { value: [], status: "unavailable", sourceContract: "none" },
      actualPaths: ["schemas/contract.json"],
      protectedTouches: false,
      contractDeltas: true,
      reversibility: "high",
      diffStats: { files: 1, lines: 10 },
      selectedProfile: "mini"
    };
    const result = deriveMinimumRigor(input, policy);
    assert.equal(result.minProfile, "feature");
    assert.ok(result.disagreementLog);
  });

  // Fixture 11: CLI --format json emits valid schema
  test("11. CLI --format json emits valid schema", () => {
    const tmpInputsFile = path.join(REPO_ROOT, "scratch", "test-cli-inputs.json");
    const testInputs = {
      plannedPaths: ["docs/readme.md"],
      actualPaths: ["docs/readme.md"],
      protectedTouches: false,
      contractDeltas: false,
      reversibility: "high",
      diffStats: { files: 1, lines: 10 },
      selectedProfile: "mini",
      ...BINDINGS
    };
    fs.writeFileSync(tmpInputsFile, JSON.stringify(testInputs), "utf8");

    try {
      const cliPath = path.join(REPO_ROOT, "plugins", "pipeline-core", "scripts", "rigor-floor.mjs");
      const stdout = execFileSync("node", [cliPath, "--root", REPO_ROOT, "--inputs", tmpInputsFile, "--format", "json"], { encoding: "utf8" });
      const parsed = JSON.parse(stdout);
      const validation = validateAgainstSchema(parsed, schema);
      assert.equal(validation.valid, true, "CLI json output must validate against schema: " + validation.errors.join(", "));
      assert.equal(parsed.minProfile, "mini");
    } finally {
      if (fs.existsSync(tmpInputsFile)) fs.unlinkSync(tmpInputsFile);
    }
  });

  // Fixture 12: CLI --format text prints clear human explanation
  test("12. CLI --format text prints clear human explanation", () => {
    const tmpInputsFile = path.join(REPO_ROOT, "scratch", "test-cli-inputs-text.json");
    const testInputs = {
      plannedPaths: ["schemas/test.json"],
      actualPaths: ["schemas/test.json"],
      protectedTouches: false,
      contractDeltas: true,
      reversibility: "high",
      diffStats: { files: 1, lines: 10 },
      selectedProfile: "mini"
    };
    fs.writeFileSync(tmpInputsFile, JSON.stringify(testInputs), "utf8");

    try {
      const cliPath = path.join(REPO_ROOT, "plugins", "pipeline-core", "scripts", "rigor-floor.mjs");
      const stdout = execFileSync("node", [cliPath, "--root", REPO_ROOT, "--inputs", tmpInputsFile, "--format", "text"], { encoding: "utf8" });
      assert.match(stdout, /Minimum Rigor Floor Derivation/);
      assert.match(stdout, /minProfile:\s+feature/);
      assert.match(stdout, /DISAGREEMENT LOG:/);
      assert.match(stdout, /Explanation:/);
    } finally {
      if (fs.existsSync(tmpInputsFile)) fs.unlinkSync(tmpInputsFile);
    }
  });

  // Fixture 13: Validation against pipeline.rigor-derivation.v1 schema
  test("13. Validation against pipeline.rigor-derivation.v1 schema", () => {
    const testCases = [
      // Case 1: Mini
      {
        plannedPaths: ["docs/readme.md"],
        actualPaths: ["docs/readme.md"],
        protectedTouches: false,
        contractDeltas: false,
        reversibility: "high",
        diffStats: { files: 1, lines: 10 },
        selectedProfile: "mini"
      },
      // Case 2: Feature with disagreementLog
      {
        plannedPaths: ["schemas/test.json"],
        actualPaths: ["schemas/test.json"],
        protectedTouches: false,
        contractDeltas: true,
        reversibility: "high",
        diffStats: { files: 1, lines: 10 },
        selectedProfile: "mini"
      },
      // Case 3: Epic
      {
        plannedPaths: ["plugins/pipeline-core/hooks/guard-git.test.mjs"],
        actualPaths: ["plugins/pipeline-core/hooks/guard-git.test.mjs"],
        protectedTouches: true,
        contractDeltas: true,
        reversibility: "low",
        diffStats: { files: 1, lines: 10 },
        selectedProfile: "epic"
      }
    ];

    for (const tc of testCases) {
      const result = deriveMinimumRigor(tc, policy);
      const validation = validateAgainstSchema(result, schema);
      assert.equal(validation.valid, true, "Result must satisfy schema: " + validation.errors.join(", "));
    }
  });

  // Fixture 14: Edge cases: empty inputs, missing optional dimensions
  test("14. Edge cases: empty inputs, missing optional dimensions", () => {
    const emptyResult = deriveMinimumRigor({}, policy);
    assert.equal(emptyResult.schema, SCHEMA_RIGOR_DERIVATION);
    assert.ok(["mini", "feature", "epic"].includes(emptyResult.minProfile));
    assert.ok(Array.isArray(emptyResult.requiredEvidenceClasses));
    assert.ok(Array.isArray(emptyResult.escalationTriggers));
    assert.match(emptyResult.inputDigest, /^[a-f0-9]{64}$/);
    const valEmpty = validateAgainstSchema(emptyResult, schema);
    assert.equal(valEmpty.valid, true, "Empty input derivation must satisfy schema");

    const nullResult = deriveMinimumRigor(null, policy);
    assert.equal(nullResult.schema, SCHEMA_RIGOR_DERIVATION);
    const valNull = validateAgainstSchema(nullResult, schema);
    assert.equal(valNull.valid, true, "Null input derivation must satisfy schema");

    const partialResult = deriveMinimumRigor({ diffStats: { files: 20, lines: 500 } }, policy);
    assert.equal(partialResult.minProfile, "feature");
    const valPartial = validateAgainstSchema(partialResult, schema);
    assert.equal(valPartial.valid, true, "Partial input derivation must satisfy schema");
  });
});

// CGR-16 (candidate 22, w306): a greenfield floor read four of five "triggers" from ignorance. The floor itself stays fail-safe
// (an unavailable input still escalates, and the derivation bytes are unchanged); what changes is that the readout names an
// unknown input apart from a real trigger, and that the inputs the project state CAN answer are answered.
describe("CGR-16: unknown inputs are named apart from real triggers, and answerable inputs are supplied", () => {
  const HEX = "a".repeat(64);
  const emptyRepo = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "w306-rigor-"));
    const git = (...args) => execFileSync("git", ["-C", dir, ...args], { stdio: "pipe" });
    git("init", "-q");
    git("config", "user.email", "t@example.invalid");
    git("config", "user.name", "t");
    fs.writeFileSync(path.join(dir, "seed.txt"), "seed\n");
    git("add", "-A");
    git("commit", "-q", "-m", "seed");
    return dir;
  };

  test("rigorReadout separates unknown inputs from real triggers and leaves the derivation untouched", () => {
    const derived = deriveMinimumRigor({
      actualPaths: ["package.json"],
      reversibility: { value: "high", status: "available", sourceContract: "t" },
    }, policy);
    const before = JSON.stringify(derived);
    const readout = rigorModule.rigorReadout(derived);
    assert.deepEqual(readout.triggers, ["CONTRACT_OR_SCHEMA_DELTA"]);
    assert.ok(readout.unknownInputs.includes("protectedIdentity"));
    assert.ok(readout.unknownInputs.includes("diffStats"));
    assert.ok(readout.unknownInputs.every(name => !name.startsWith("UNAVAILABLE_OR_UNKNOWN_INPUT")), "names, not trigger codes");
    assert.equal(readout.unknownInputs.length + readout.triggers.length, derived.escalationTriggers.length);
    assert.equal(JSON.stringify(derived), before, "the hashed derivation is not changed by the readout");
    assert.deepEqual(rigorModule.rigorReadout(null), { unknownInputs: [], triggers: [] });
  });

  test("the command readout prints unknown inputs on their own line in text; the JSON form stays the schema-bound derivation", () => {
    const dir = emptyRepo();
    try {
      const inputs = path.join(dir, "inputs.json");
      fs.writeFileSync(inputs, JSON.stringify({ actualPaths: { value: ["package.json"], status: "available", sourceContract: "t" } }));
      const script = new URL("./rigor-floor.mjs", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/u, "$1");
      const run = format => execFileSync(process.execPath, [script, "--root", dir, "--inputs", inputs, "--format", format], { encoding: "utf8" });
      const parsed = JSON.parse(run("json"));
      assert.equal(parsed.readout, undefined, "the schema forbids extra keys");
      assert.deepEqual(rigorModule.rigorReadout(parsed).triggers, ["CONTRACT_OR_SCHEMA_DELTA"]);
      assert.deepEqual(parsed.escalationTriggers, rigorModule.deriveMinimumRigor(JSON.parse(fs.readFileSync(inputs, "utf8")), loadPolicy(dir)).escalationTriggers);
      const text = run("text").split(/\r?\n/u);
      assert.ok(text.some(line => /^triggers:\s+CONTRACT_OR_SCHEMA_DELTA$/u.test(line)), text.join("\n"));
      assert.ok(text.some(line => /^unknown inputs \(not triggers\):\s.*protectedIdentity/u.test(line)), text.join("\n"));
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  test("a new greenfield file set gets a measured line count instead of an unknown one (LF, CRLF, unterminated line)", () => {
    const dir = emptyRepo();
    try {
      fs.mkdirSync(path.join(dir, "src"));
      fs.writeFileSync(path.join(dir, "src", "a.js"), "one\ntwo\nthree\n");
      fs.writeFileSync(path.join(dir, "src", "b.js"), "one\r\ntwo\r\n");
      fs.writeFileSync(path.join(dir, "src", "c.js"), "no newline at the end");
      fs.writeFileSync(path.join(dir, "src", "empty.js"), "");
      const inputs = inferInputsFromRepo(dir);
      assert.equal(inputs.diffStats.status, "available");
      assert.deepEqual(inputs.diffStats.value, { files: 4, lines: 3 + 2 + 1 });
      // A tracked edit is added to the untracked lines, not replaced by them.
      fs.writeFileSync(path.join(dir, "seed.txt"), "seed\nmore\n");
      const mixed = inferInputsFromRepo(dir);
      assert.deepEqual(mixed.diffStats.value, { files: 5, lines: 6 + 1 });
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  test("an untracked file whose lines cannot be counted keeps the line count unknown", () => {
    const dir = emptyRepo();
    try {
      fs.writeFileSync(path.join(dir, "blob.bin"), Buffer.from([1, 2, 0, 3]));
      assert.equal(inferInputsFromRepo(dir).diffStats.status, "unknown", "a binary file");
      fs.rmSync(path.join(dir, "blob.bin"));
      fs.writeFileSync(path.join(dir, "big.txt"), "x\n".repeat(600 * 1024));
      assert.equal(inferInputsFromRepo(dir).diffStats.status, "unknown", "a file above the read bound");
      fs.rmSync(path.join(dir, "big.txt"));
      fs.writeFileSync(path.join(dir, "ok.txt"), "x\n");
      let linked = true;
      try { fs.symlinkSync("ok.txt", path.join(dir, "link.txt")); } catch { linked = false; }
      if (linked) assert.equal(inferInputsFromRepo(dir).diffStats.status, "unknown", "a symbolic link is never followed");
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  test("the protected baseline identity the resolver returns is supplied as an accepted input", () => {
    // The shipped baseline file spells baselineRevision as the string "1" (schema type string); the input envelope needs an integer.
    const resolved = revision => ({ status: "ready", dynamic: { status: "available", entries: [] }, entries: [],
      identity: { baselineRevision: revision, baselineDigest: HEX, mergedDigest: "b".repeat(64) } });
    const collect = revision => collectRigorJournalEntry({
      rootDir: REPO_ROOT, state: { activeFeature: { id: "w306-feature", planPath: "specs/w306/plan.md" }, rigorHistory: [] },
      boundary: "plan-submission", selectedProfile: "feature", observedAt: "2026-11-09T00:00:00.000Z",
    }, {
      currentCandidate: () => ({ commit: "1".repeat(40), tree: "2".repeat(40) }),
      inferInputs: () => ({ actualPaths: { value: [], status: "available", sourceContract: "t" } }),
      planningSurface: () => null, interruptionReport: () => ({ ok: false }), protectedBaseline: () => resolved(revision),
    }).body.inputs.protectedIdentity;
    const fromString = collect("1");
    assert.equal(fromString.status, "available");
    assert.equal(fromString.value.baselineRevision, 1);
    assert.equal(collect(1).status, "available");
    for (const bad of ["", "0", "01", "1.5", "x", -1, null]) assert.equal(collect(bad).status, "unknown", String(bad));
  });
});

// C78 W2-3 GF17-8: separate product, generated, and governance file counts for mini threshold evaluation.
describe("C78 W2-3 GF17-8: classifyRigorPath, countRigorPathClasses, and mini product-vs-governance split", () => {
  test("classifyRigorPath and countRigorPathClasses categorize generated, governance, and product paths", () => {
    assert.equal(typeof rigorModule.classifyRigorPath, "function");
    assert.equal(typeof rigorModule.countRigorPathClasses, "function");

    for (const p of ["dist/app.js", "build/out.mjs", "evidence/run.json", "audit-bundles/b.json", "coverage/lcov.info", "package-lock.json", "pnpm-lock.yaml", "yarn.lock"]) {
      assert.equal(rigorModule.classifyRigorPath(p), "generated", p);
    }
    for (const p of ["docs/state.md", "project/pipeline-state.json", "specs/feat/spec.md", ".claude/settings.local.json", "backlog/items/a.md", "architecture/map/index.md"]) {
      assert.equal(rigorModule.classifyRigorPath(p), "governance", p);
    }
    for (const p of ["src/app.mjs", "lib/util.mjs", "docs/guide.md", "README.md"]) {
      assert.equal(rigorModule.classifyRigorPath(p), "product", p);
    }

    assert.deepEqual(rigorModule.countRigorPathClasses([
      "src/app.mjs",
      "lib/util.mjs",
      "dist/app.js",
      "coverage/lcov.info",
      "package-lock.json",
      "docs/state.md",
      "specs/feat/spec.md",
      "backlog/items/item.md",
    ]), { product: 2, generated: 3, governance: 3, total: 8 });
  });

  test("mini file-count threshold evaluates against product count when paths are supplied, preserving line, protected, contract, and numeric fallbacks", () => {
    const mixedPaths = [
      "src/a.mjs",
      "src/b.mjs",
      "dist/a.js",
      "evidence/r.json",
      "coverage/c.json",
      "docs/state.md",
      "specs/f/spec.md",
      "backlog/items/b.md",
    ];
    // 2 product files + 6 generated/governance = 8 total (> 5), but product count is 2 (<= 5) -> mini stays mini!
    const miniResult = deriveMinimumRigor({
      plannedPaths: mixedPaths,
      actualPaths: mixedPaths,
      protectedTouches: false,
      contractDeltas: false,
      reversibility: "high",
      diffStats: { files: mixedPaths.length, lines: 40 },
      selectedProfile: "mini",
      ...BINDINGS,
    }, policy);
    assert.equal(miniResult.minProfile, "mini");
    assert.deepEqual(miniResult.escalationTriggers, []);
    assert.deepEqual(miniResult.pathBreakdown, { product: 2, generated: 3, governance: 3, total: 8 });
    assert.equal(validateAgainstSchema(miniResult, schema).valid, true);

    // 6 product files -> still escalates to feature
    const sixProduct = ["src/1.mjs", "src/2.mjs", "src/3.mjs", "src/4.mjs", "src/5.mjs", "src/6.mjs"];
    const tooManyProduct = deriveMinimumRigor({
      plannedPaths: sixProduct,
      actualPaths: sixProduct,
      protectedTouches: false,
      contractDeltas: false,
      reversibility: "high",
      diffStats: { files: 6, lines: 40 },
      selectedProfile: "mini",
      ...BINDINGS,
    }, policy);
    assert.equal(tooManyProduct.minProfile, "feature");
    assert.ok(tooManyProduct.escalationTriggers.includes("PLANNED_SURFACE_EXCEEDS_THRESHOLD"));
    assert.ok(tooManyProduct.escalationTriggers.includes("DIFF_SIZE_EXCEEDED_THRESHOLD"));

    // Lines > maxChangedLines still escalates even when product count <= 5
    const tooManyLines = deriveMinimumRigor({
      plannedPaths: mixedPaths,
      actualPaths: mixedPaths,
      protectedTouches: false,
      contractDeltas: false,
      reversibility: "high",
      diffStats: { files: mixedPaths.length, lines: 200 },
      selectedProfile: "mini",
      ...BINDINGS,
    }, policy);
    assert.equal(tooManyLines.minProfile, "feature");
    assert.ok(tooManyLines.escalationTriggers.includes("DIFF_SIZE_EXCEEDED_THRESHOLD"));

    // Protected path inside governance/still triggers epic
    const protectedHit = deriveMinimumRigor({
      plannedPaths: ["src/a.mjs", ".claude/settings.json"],
      actualPaths: ["src/a.mjs", ".claude/settings.json"],
      protectedTouches: false,
      contractDeltas: false,
      reversibility: "high",
      diffStats: { files: 2, lines: 10 },
      selectedProfile: "mini",
      ...BINDINGS,
    }, policy);
    assert.equal(protectedHit.minProfile, "epic");
    assert.ok(protectedHit.escalationTriggers.includes("TOUCHES_PROTECTED_BASELINE"));

    // Pure numeric diffStats.files without path arrays remains unchanged
    const numericOnly = deriveMinimumRigor({ diffStats: { files: 6, lines: 10 }, ...BINDINGS }, policy);
    assert.equal(numericOnly.minProfile, "feature");
    assert.ok(numericOnly.escalationTriggers.includes("DIFF_SIZE_EXCEEDED_THRESHOLD"));
  });
});

// C97-4 (AC-264): pre-C78 rigorHistory compatibility, Windows CRLF candidate parsing, and typed rigor error surfacing.
describe("C97-4: pre-C78 rigorHistory validation, CRLF currentCandidate, and typed submit-plan/close-feature errors", () => {
  const CAND = { commit: "1".repeat(40), tree: "2".repeat(40) };
  const BINDING_SNAP = {
    protected: null, architectureProfile: null, fitnessModel: null, architectureBaseline: null,
    architectureMap: null, interruptionSnapshot: null, candidateStable: false, baselineAncestry: "unavailable"
  };
  const hashCanon = (value) => createHash("sha256").update(canonicalJson(value)).digest("hex");

  function buildLegacyRow({ featureId = "legacy-feat", planPath = "specs/legacy-feat/prd.md", boundary = "plan-submission",
    observedAt = "2026-10-15T00:00:00.000Z", previousEntrySha256 = null, previousInputDigest = null,
    previousMinProfile = null, rawInputs, derivation, fitnessProjection = null }) {
    const inputs = normalizeInputs(rawInputs), ranks = { mini: 0, feature: 1, epic: 2 };
    const retainedProfile = previousMinProfile && ranks[previousMinProfile] > ranks[derivation.minProfile]
      ? previousMinProfile : derivation.minProfile;
    const selected = inputs.selectedProfile.status === "available" ? inputs.selectedProfile.value : null;
    const observation = {
      schema: "pipeline.rigor-lifecycle-observation.v1", mode: "report-only", boundary, featureId,
      candidate: { ...CAND }, derivation, retainedProfile, previousInputDigest,
      disagreement: selected === null ? null : { selected, derived: retainedProfile, agrees: ranks[selected] >= ranks[retainedProfile] },
      reauthorization: selected === null ? "selected-profile-unavailable"
        : ranks[selected] < ranks[retainedProfile] ? "existing-profile-reauthorization-required-before-enforcing-promotion" : "not-required-by-floor",
      promotionAuthority: "unavailable-no-threshold-promotion-granted",
    };
    const body = { featureId, planPath, boundary, observedAt, candidate: { ...CAND }, baselineCandidate: { ...CAND },
      inputs, observation, bindings: BINDING_SNAP, fitnessProjection };
    return { schema: "pipeline.rigor-journal-entry.v1", previousEntrySha256, entrySha256: hashCanon({ previousEntrySha256, body }), body };
  }

  function preC78Chain() {
    const makeFitness = (boundary) => {
      const projection = { schema: "pipeline.rigor-fitness-projection.v1", candidate: { ...CAND },
        model: null, baseline: null, map: null, boundary,
        outcomes: [{ classId: 1, propertyId: "context-locality", outcome: "pass" }], dispositions: [] };
      return { projection, binding: { ...BINDINGS, fitnessOutcomes: {
        value: { sourceSha256: hashCanon(projection), outcomes: projection.outcomes },
        status: "available", sourceContract: "pipeline.rigor-fitness-projection.v1" } } };
    };
    const mixedPaths = ["backlog/items/1.md", "docs/state.md", "specs/legacy-feat/a.md", "specs/legacy-feat/b.md", "src/a.mjs", "src/b.mjs"];
    const fit1 = makeFitness("plan-submission");
    const inputs1 = normalizeInputs({
      plannedPaths: mixedPaths, actualPaths: mixedPaths,
      protectedTouches: false, contractDeltas: false, reversibility: "high",
      diffStats: { files: 6, lines: 40 }, selectedProfile: "mini", ...fit1.binding,
    });
    const row1 = buildLegacyRow({
      boundary: "plan-submission",
      rawInputs: inputs1,
      fitnessProjection: fit1.projection,
      derivation: {
        schema: SCHEMA_RIGOR_DERIVATION,
        minProfile: "feature",
        requiredEvidenceClasses: ["critic", "verify"],
        escalationTriggers: ["PLANNED_SURFACE_EXCEEDS_THRESHOLD", "DIFF_SIZE_EXCEEDED_THRESHOLD"],
        derivationRevision: DEFAULT_DERIVATION_REVISION,
        inputDigest: computeInputDigest(inputs1),
        explanation: "Derived minimum rigor floor is feature due to triggers: PLANNED_SURFACE_EXCEEDS_THRESHOLD, DIFF_SIZE_EXCEEDED_THRESHOLD. Planned file count 6 exceeds mini threshold 5; Diff stats exceeded mini threshold (files: 6 > 5 or lines: 40 > 150); Actual file count 6 exceeds mini threshold 5. Disagreement detected: selected profile 'mini' is below derived floor 'feature'.",
        disagreementLog: {
          selected: "mini", derived: "feature",
          reason: "Selected profile 'mini' is below derived minimum rigor floor 'feature'. Escalation triggers: PLANNED_SURFACE_EXCEEDS_THRESHOLD, DIFF_SIZE_EXCEEDED_THRESHOLD",
        },
      },
    });
    const fit2 = makeFitness("pre-close");
    const inputs2 = normalizeInputs({
      plannedPaths: ["src/a.mjs"], actualPaths: ["specs/legacy-feat/spec.md", "src/a.mjs"],
      protectedTouches: false, contractDeltas: false, reversibility: "high",
      diffStats: { files: 2, lines: 20 }, selectedProfile: "mini", ...fit2.binding,
    });
    const row2 = buildLegacyRow({
      boundary: "pre-close",
      observedAt: "2026-10-16T00:00:00.000Z",
      previousEntrySha256: row1.entrySha256,
      previousInputDigest: row1.body.observation.derivation.inputDigest,
      previousMinProfile: row1.body.observation.retainedProfile,
      rawInputs: inputs2,
      fitnessProjection: fit2.projection,
      derivation: {
        schema: SCHEMA_RIGOR_DERIVATION,
        minProfile: "feature",
        requiredEvidenceClasses: ["critic", "verify"],
        escalationTriggers: ["SURFACE_EXPANSION"],
        derivationRevision: DEFAULT_DERIVATION_REVISION,
        inputDigest: computeInputDigest(inputs2),
        explanation: "Derived minimum rigor floor is feature due to triggers: SURFACE_EXPANSION. Actual surface expanded beyond planned paths: specs/legacy-feat/spec.md. Disagreement detected: selected profile 'mini' is below derived floor 'feature'.",
        disagreementLog: {
          selected: "mini", derived: "feature",
          reason: "Selected profile 'mini' is below derived minimum rigor floor 'feature'. Escalation triggers: SURFACE_EXPANSION",
        },
      },
    });
    return [row1, row2];
  }

  test("positive 1: authentic pre-C78 and pre-Nov-8 rigorHistory chain validates and collectRigorJournalEntry appends a C78+ row", () => {
    const chain = preC78Chain();
    assert.equal(validateRigorHistory(chain).length, 2);

    const nextRow = collectRigorJournalEntry({
      rootDir: REPO_ROOT,
      state: { activeFeature: { id: "new-c78-feat", planPath: "specs/new-c78-feat/prd.md" }, rigorHistory: chain },
      boundary: "plan-submission",
      selectedProfile: "mini",
      observedAt: "2026-12-01T00:00:00.000Z",
    }, {
      currentCandidate: () => CAND,
      inferInputs: () => ({ actualPaths: { value: ["src/one.mjs"], status: "available", sourceContract: "git" }, diffStats: { value: { files: 1, lines: 5 }, status: "available", sourceContract: "git" } }),
      planningSurface: () => ({ planPath: "specs/new-c78-feat/prd.md", paths: ["src/one.mjs"] }),
      interruptionReport: () => ({ ok: false }),
      protectedBaseline: () => ({ status: "unavailable" }),
    });
    assert.equal(nextRow.previousEntrySha256, chain[1].entrySha256);
    assert.ok(nextRow.body.observation.derivation.pathBreakdown, "new C78+ row records pathBreakdown");
    assert.equal(validateRigorHistory([...chain, nextRow]).length, 3);
  });

  test("positive 2: real submit-plan succeeds with pre-C78 rigorHistory and surfaces RIGOR-HISTORY-DERIVATION on tampered rows; close-feature surfaces typed error too", () => {
    const chain = preC78Chain();
    const setupRepo = (rigorHistory, phase = "design", planApproved = false) => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "c97-4-ps-"));
      const git = (...args) => execFileSync("git", ["-C", dir, ...args], { stdio: "pipe" });
      git("init", "-q", "-b", "main");
      git("config", "user.email", "t@example.invalid");
      git("config", "user.name", "t");
      fs.mkdirSync(path.join(dir, "project"), { recursive: true });
      fs.mkdirSync(path.join(dir, "specs", "c97-feat"), { recursive: true });
      const specBytes = Buffer.from("# Spec\nC97-4 fixture\n");
      const specSha = createHash("sha256").update(specBytes).digest("hex");
      const planPath = "specs/c97-feat/prd.md";
      const specPath = "specs/c97-feat/spec.md";
      const planBytes = Buffer.from(`<!-- po-language: en -->\n<!-- technical-spec-sha256: ${specSha} -->\n# PRD\nc97-feat\n`);
      const planSha = createHash("sha256").update(planBytes).digest("hex");
      fs.writeFileSync(path.join(dir, specPath), specBytes);
      fs.writeFileSync(path.join(dir, planPath), planBytes);
      git("add", "-A");
      git("commit", "-q", "-m", "init");
      const head = git("rev-parse", "HEAD").toString("utf8").trim();
      const tree = git("rev-parse", "HEAD^{tree}").toString("utf8").trim();
      const profile = { schema: "pipeline.po-gate-authority-evidence.v1", humanFacing: "en", sourceSha256: "1".repeat(64), runtimeSha256: "2".repeat(64), receiptSha256: "3".repeat(64), repositoryFingerprint: "4".repeat(64) };
      const continuity = {
        schema: "pipeline.continuity.v0", featureId: "c97-feat", revision: 0,
        runtime: { humanFacingLanguage: "en", activeDuty: "Coordinator", sessionCleanup: null },
        authority: { prd: { path: planPath, sha256: planSha }, spec: { path: specPath, sha256: specSha }, result: null },
        queueHead: { packageId: "initial-planning", actionId: "review-plan", nextAction: "review", productRetryCount: 0, environmentRerouteCount: 0, dispatch: null },
        blocker: null, acknowledgedFinal: null, resume: { mode: "immediate", sourceRevision: 0, reasonCode: "active-turn" }, recovery: null, decisionTxn: null,
        capacity: { concurrencyLimit: 4, reservedCriticSlots: 1, reservedRecoverySlots: 1, fallbackPolicy: "defer" },
      };
      const state = {
        schema: PIPELINE_STATE_SCHEMA_ID,
        activeFeature: { id: "c97-feat", planPath, phase },
        planApproved,
        ...(planApproved
          ? { selectedProfile: "mini", planApproval: { profile: "mini", profileSha256: sha256CanonicalJson(profile), poGateAuthority: { planPath, planSha256: planSha, specPath, specSha256: specSha } } }
          : { continuity }),
        rigorHistory,
        updatedAt: "2026-12-01T00:00:00.000Z",
      };
      fs.writeFileSync(pipelineStatePath(dir), JSON.stringify(state, null, 2) + "\n");
      const deps = {
        dir, now: () => "2026-12-01T00:01:00.000Z",
        gitCandidate: () => ({ ok: true, commit: head, tree }),
        architectureEntryReadiness: () => ({ status: "ready", code: null, nextAction: null }),
        poGateProfile: () => ({ ok: true, value: profile }),
        poGateAuthority: () => ({ ok: true, value: { ...profile, schema: "pipeline.po-gate-authority.v2", planPath, planSha256: planSha, specPath, specSha256: specSha } }),
      };
      return { dir, deps };
    };
    const captureErr = (fn) => {
      const orig = console.error;
      const lines = [];
      console.error = (...a) => lines.push(a.join(" "));
      try { return { exit: fn(), err: lines.join("\n") }; } finally { console.error = orig; }
    };

    const okRepo = setupRepo(chain);
    try {
      const res = captureErr(() => runPipelineState(["submit-plan", "--by", "coordinator", "--profile", "mini"], okRepo.deps));
      assert.equal(res.exit, 0, res.err);
      const saved = JSON.parse(fs.readFileSync(pipelineStatePath(okRepo.dir), "utf8"));
      assert.equal(saved.rigorHistory.length, 3);
      assert.ok(saved.rigorHistory[2].body.observation.derivation.pathBreakdown);
    } finally { fs.rmSync(okRepo.dir, { recursive: true, force: true }); }

    const tampered = structuredClone(chain[0]);
    tampered.body.observation.derivation.minProfile = "mini";
    tampered.entrySha256 = hashCanon({ previousEntrySha256: tampered.previousEntrySha256, body: tampered.body });
    const badSubmit = setupRepo([tampered]);
    try {
      const res = captureErr(() => runPipelineState(["submit-plan", "--by", "coordinator", "--profile", "mini"], badSubmit.deps));
      assert.equal(res.exit, 2);
      assert.match(res.err, /RIGOR-HISTORY-DERIVATION/u);
      assert.doesNotMatch(res.err, /PS-STATE-TRANSITION/u);
    } finally { fs.rmSync(badSubmit.dir, { recursive: true, force: true }); }

    const badClose = setupRepo([tampered], "implementation", true);
    try {
      const res = captureErr(() => runPipelineState(["close-feature", "--by", "PO", "--architecture-impact", "no-architecture-impact"], { ...badClose.deps, allowLegacyClose: true }));
      assert.equal(res.exit, 2);
      assert.match(res.err, /RIGOR-HISTORY-DERIVATION/u);
      assert.doesNotMatch(res.err, /RIGOR-HISTORY-INVALID/u);
    } finally { fs.rmSync(badClose.dir, { recursive: true, force: true }); }
  });

  test("negative: tampered pre-C78 rows, mutated C78+ rows with pathBreakdown, and CRLF currentCandidate output", () => {
    const [row1] = preC78Chain();
    for (const mutate of [
      (r) => { r.body.observation.derivation.minProfile = "mini"; },
      (r) => { r.body.observation.derivation.explanation += " tampered"; },
    ]) {
      const bad = structuredClone(row1);
      mutate(bad);
      bad.entrySha256 = hashCanon({ previousEntrySha256: bad.previousEntrySha256, body: bad.body });
      assert.throws(() => validateRigorHistory([bad]), /RIGOR-HISTORY-DERIVATION/u);
    }

    const c78Row = collectRigorJournalEntry({
      rootDir: REPO_ROOT,
      state: { activeFeature: { id: "c78-feat", planPath: "specs/c78-feat/prd.md" }, rigorHistory: [] },
      boundary: "plan-submission", selectedProfile: "mini", observedAt: "2026-12-01T00:00:00.000Z",
    }, {
      currentCandidate: () => CAND,
      inferInputs: () => ({ actualPaths: { value: ["src/a.mjs"], status: "available", sourceContract: "git" }, diffStats: { value: { files: 1, lines: 5 }, status: "available", sourceContract: "git" } }),
      planningSurface: () => ({ planPath: "specs/c78-feat/prd.md", paths: ["src/a.mjs"] }),
      interruptionReport: () => ({ ok: false }),
      protectedBaseline: () => ({ status: "unavailable" }),
    });
    const mutatedC78 = structuredClone(c78Row);
    mutatedC78.body.observation.derivation.pathBreakdown.product = 99;
    mutatedC78.entrySha256 = hashCanon({ previousEntrySha256: mutatedC78.previousEntrySha256, body: mutatedC78.body });
    assert.throws(() => validateRigorHistory([mutatedC78]), /RIGOR-HISTORY-DERIVATION/u);

    const crlfEntry = collectRigorJournalEntry({
      rootDir: REPO_ROOT, state: { activeFeature: { id: "crlf-feat", planPath: "specs/crlf-feat/prd.md" }, rigorHistory: [] },
      boundary: "plan-submission", selectedProfile: "mini", observedAt: "2026-12-01T00:00:00.000Z",
    }, {
      execFileSyncFn: (_cmd, args) => args.includes("rev-parse") ? Buffer.from(`${CAND.commit}\r\n${CAND.tree}\r\n`) : Buffer.alloc(0),
      planningSurface: () => null, interruptionReport: () => ({ ok: false }), protectedBaseline: () => ({ status: "unavailable" }),
    });
    assert.deepEqual(crlfEntry.body.candidate, CAND);
  });
});
